"""
Jeju Bus Information System (BIS) Official Data Synchronizer.
Fetches live route, station, route-station topology, schedule index,
and route/company guide data from Jeju BIS Open API & bus.jeju.go.kr.
"""

from __future__ import annotations

import json
import re
import time
import xml.etree.ElementTree as ET
from datetime import datetime
from pathlib import Path
from typing import Any

import requests
import urllib3

urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
DATA_DIR.mkdir(parents=True, exist_ok=True)

BIS_OPEN_API = "http://busopen.jeju.go.kr/OpenAPI/service/bis"
JEJU_WEB = "https://bus.jeju.go.kr"

SESSION = requests.Session()
SESSION.headers.update({
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
})

GROUTE_CATEGORIES = [
    ("4", "급행버스", "#E53935"),
    ("3", "일반간선버스", "#1E88E5"),
    ("1", "제주·서귀포 간선", "#2563EB"),
    ("2", "제주·서귀포 지선", "#16A34A"),
    ("5", "읍면지선버스", "#15803D"),
    ("8", "관광지순환버스", "#EA580C"),
    ("6", "공항리무진", "#D97706"),
    ("9", "심야버스", "#7C3AED"),
    ("0", "마을버스", "#0D9488"),
    ("7", "시티투어", "#DB2777"),
]


def classify_route(route_num: str, route_tp: str = "", route_nm: str = "") -> tuple[str, str]:
    """Return (category_label, hex_color) matching Jeju BIS official color coding."""
    num_str = (route_num or "").strip()
    m = re.match(r"^(\d+)", num_str)
    n = int(m.group(1)) if m else -1

    if n in (600, 601, 800, 801) or "리무진" in (route_nm or ""):
        return ("공항리무진", "#D97706")
    if 3000 <= n < 4000 or 5000 <= n < 6000:
        return ("심야버스", "#7C3AED")
    if 810 <= n <= 829:
        return ("관광지순환", "#EA580C")
    if 100 <= n < 200 or route_tp in ("11", "41"):
        return ("급행버스", "#E53935")
    if 200 <= n < 300:
        return ("일반간선", "#1E88E5")
    if 300 <= n < 400:
        return ("제주간선", "#2563EB")
    if 400 <= n < 500:
        return ("제주지선", "#16A34A")
    if 500 <= n < 600:
        return ("서귀포간선", "#0284C7")
    if 600 <= n < 700:
        return ("서귀포지선", "#22C55E")
    if 700 <= n < 800:
        return ("읍면지선", "#15803D")
    if 800 <= n < 900:
        return ("관광/순환", "#EA580C")
    if 900 <= n < 1000:
        return ("자율주행/특수", "#0891B2")
    if 1 <= n < 100:
        return ("마을/특수", "#0D9488")
    return ("기타노선", "#475569")


def _text(elem: ET.Element, tag: str) -> str:
    child = elem.find(tag)
    if child is None or child.text is None:
        return ""
    val = child.text.strip()
    return "" if val.lower() == "null" else val


def fetch_stations() -> dict[str, dict[str, Any]]:
    print("[1/5] Fetching all Jeju bus stations from BIS OpenAPI...")
    resp = SESSION.get(f"{BIS_OPEN_API}/Station", timeout=45)
    resp.raise_for_status()
    root = ET.fromstring(resp.content)
    stations: dict[str, dict[str, Any]] = {}
    total_raw = 0
    for item in root.findall(".//item"):
        total_raw += 1
        use_yn = _text(item, "useYn")
        sid = _text(item, "stationId")
        if not sid or use_yn != "Y":
            continue
        try:
            lng = float(_text(item, "localX") or 0)
            lat = float(_text(item, "localY") or 0)
        except ValueError:
            lng, lat = 0.0, 0.0
        stations[sid] = {
            "id": sid,
            "name": _text(item, "stationNm"),
            "lat": round(lat, 6),
            "lng": round(lng, 6),
            "mobiNum": _text(item, "mobiNum"),
            "dirTp": _text(item, "dirTp"),
            "gov": "제주시" if _text(item, "govNm") == "405" else ("서귀포시" if _text(item, "govNm") == "406" else _text(item, "govNm")),
            "upd": _text(item, "upd"),
        }
    print(f"    -> Active stations: {len(stations)} (out of {total_raw} raw)")
    return stations


def fetch_routes(stations: dict[str, dict[str, Any]]) -> dict[str, dict[str, Any]]:
    print("[2/5] Fetching all Jeju bus routes from BIS OpenAPI...")
    resp = SESSION.get(f"{BIS_OPEN_API}/Bus", timeout=45)
    resp.raise_for_status()
    root = ET.fromstring(resp.content)
    routes: dict[str, dict[str, Any]] = {}
    total_raw = 0
    for item in root.findall(".//item"):
        total_raw += 1
        use_yn = _text(item, "useYn")
        rid = _text(item, "routeId")
        if not rid or use_yn != "Y":
            continue
        route_num = _text(item, "routeNum")
        route_nm = _text(item, "routeNm")
        route_tp = _text(item, "routeTp")
        orgt_id = _text(item, "orgtStationId")
        dst_id = _text(item, "dstStationId")
        cat, color = classify_route(route_num, route_tp, route_nm)
        try:
            route_len = int(float(_text(item, "routeLen") or 0))
        except ValueError:
            route_len = 0
        try:
            station_cnt = int(float(_text(item, "stationCnt") or 0))
        except ValueError:
            station_cnt = 0

        routes[rid] = {
            "id": rid,
            "num": route_num,
            "name": route_nm,
            "subNm": _text(item, "routeSubNm"),
            "tp": route_tp,
            "category": cat,
            "color": color,
            "lenM": route_len,
            "stationCnt": station_cnt,
            "orgtId": orgt_id,
            "dstId": dst_id,
            "orgtNm": stations.get(orgt_id, {}).get("name", ""),
            "dstNm": stations.get(dst_id, {}).get("name", ""),
            "upd": _text(item, "upd"),
        }
    print(f"    -> Active routes: {len(routes)} (out of {total_raw} raw)")
    return routes


def fetch_route_stations(active_route_ids: set[str], active_station_ids: set[str]) -> dict[str, list[list[Any]]]:
    print("[3/5] Fetching full route-station topology from BIS OpenAPI (~40MB)...")
    t0 = time.time()
    resp = SESSION.get(f"{BIS_OPEN_API}/StationRoute", timeout=120)
    resp.raise_for_status()
    print(f"    -> Downloaded {len(resp.content)/1024/1024:.1f} MB in {time.time()-t0:.1f}s, parsing XML...")

    root = ET.fromstring(resp.content)
    mapping: dict[str, list[tuple[int, str, int, str]]] = {}
    count = 0
    for item in root.findall(".//item"):
        if _text(item, "useYn") != "Y":
            continue
        rid = _text(item, "routeId")
        sid = _text(item, "stationId")
        if rid not in active_route_ids or sid not in active_station_ids:
            continue
        try:
            ord_num = int(_text(item, "stationOrd") or 0)
        except ValueError:
            ord_num = 0
        try:
            dist = int(float(_text(item, "routeDist") or 0))
        except ValueError:
            dist = 0
        updn = _text(item, "updnDir")
        mapping.setdefault(rid, []).append((ord_num, sid, dist, updn))
        count += 1

    compact: dict[str, list[list[Any]]] = {}
    for rid, stops in mapping.items():
        stops.sort(key=lambda x: x[0])
        compact[rid] = [[sid, ord_num, dist, updn] for (ord_num, sid, dist, updn) in stops]

    print(f"    -> Mapped {count} active stop-links across {len(compact)} routes")
    return compact


def fetch_schedule_groups() -> list[dict[str, Any]]:
    print("[4/5] Fetching all timetable schedule groups from bus.jeju.go.kr...")
    groups: list[dict[str, Any]] = []
    for code, label, color in GROUTE_CATEGORIES:
        try:
            resp = SESSION.post(
                f"{JEJU_WEB}/publicTrafficInformation/getBusRouteNum",
                data={"GROUTE_TYPE": code},
                verify=False,
                timeout=20,
            )
            resp.raise_for_status()
            items = resp.json()
            seen: set[str] = set()
            for it in items:
                nm = str(it.get("GSCHEDULE_NM", "")).strip()
                key = re.sub(r"\s+", "", nm)
                if not nm or key in seen:
                    continue
                seen.add(key)
                groups.append({
                    "gscheduleId": str(it.get("GSCHEDULE_ID", "")),
                    "name": nm,
                    "grouteType": code,
                    "category": label,
                    "color": color,
                    "ord": it.get("GSCHEDULE_ORD", 0),
                })
        except Exception as exc:
            print(f"    ! Warning: failed GROUTE_TYPE={code} ({label}): {exc}")
    print(f"    -> Collected {len(groups)} unique timetable groups")
    return groups


def _clean_html_text(s: str) -> str:
    s = re.sub(r"<br\s*/?>", "\n", s, flags=re.I)
    s = re.sub(r"<[^>]+>", "", s)
    s = s.replace("&nbsp;", " ").replace("&harr;", "↔").replace("&rarr;", "→").replace("&amp;", "&").replace("&middot;", "·")
    lines = [re.sub(r"\s+", " ", ln).strip() for ln in s.split("\n")]
    return "\n".join(ln for ln in lines if ln)


def fetch_guide_catalog() -> dict[str, Any]:
    print("[5/5] Parsing official route guide, booklet & bus companies from generalBusSchedule...")
    resp = SESSION.get(f"{JEJU_WEB}/publicTrafficInformation/generalBusSchedule", verify=False, timeout=25)
    resp.raise_for_status()
    html = resp.text

    # 1) Parse page1 route summary sections
    page1_m = re.search(r'<div id="page1">(.*?)<div id="page2"', html, re.S)
    route_sections: list[dict[str, Any]] = []
    if page1_m:
        p1 = page1_m.group(1)
        for tbl_m in re.finditer(r'<table[^>]*summary="([^"]+)"[^>]*>(.*?)</table>', p1, re.S):
            title = tbl_m.group(1).strip()
            body = tbl_m.group(2)
            if "분류" in title:
                continue
            rows_data = []
            tbody_m = re.search(r"<tbody>(.*?)</tbody>", body, re.S)
            if not tbody_m:
                continue
            for tr_m in re.finditer(r"<tr[^>]*>(.*?)</tr>", tbody_m.group(1), re.S):
                tds = [_clean_html_text(td) for td in re.findall(r"<td[^>]*>(.*?)</td>", tr_m.group(1), re.S)]
                if len(tds) >= 2 and tds[0]:
                    rows_data.append({
                        "routeNo": tds[0],
                        "course": tds[1],
                        "note": tds[2] if len(tds) > 2 else "",
                    })
            if rows_data:
                route_sections.append({"title": title, "routes": rows_data})

    # 2) Parse page3 booklet date
    booklet_date_m = re.search(r"id=\"linebook\".*?\(([^)]+)\)", html, re.S)
    booklet_date = booklet_date_m.group(1).strip() if booklet_date_m else "최신 기준"

    # 3) Parse page4 bus companies cleanly
    page4_m = re.search(r'<div id="page4"[^>]*>(.*?)<div class="footer"', html, re.S)
    companies: list[dict[str, Any]] = []
    if page4_m:
        p4 = page4_m.group(1)
        tbody_m = re.search(r"<tbody>(.*?)</tbody>", p4, re.S)
        if tbody_m:
            # Handle unclosed <tr> tags in official Jeju HTML (e.g. before 금남여객)
            tr_list = [chunk for chunk in re.split(r"<tr[^>]*>", tbody_m.group(1), flags=re.I) if "<td" in chunk.lower()]
            current: dict[str, Any] | None = None
            for tr in tr_list:
                tr = re.sub(r"</tr>.*$", "", tr, flags=re.I | re.S)
                raw_tds = re.findall(r"<td([^>]*)>(.*?)</td>", tr, re.S)
                if len(raw_tds) >= 4:
                    comp_text = _clean_html_text(raw_tds[0][1])
                    lines = comp_text.split("\n")
                    name = lines[0]
                    phones = re.findall(r"064-\d{3,4}-\d{4}(?:~\d+)?", comp_text)
                    extra = [ln for ln in lines[1:] if not ln.startswith("☏") and "064-" not in ln]
                    express_text = _clean_html_text(raw_tds[1][1])
                    region = _clean_html_text(raw_tds[2][1])
                    local_text = _clean_html_text(raw_tds[3][1])
                    current = {
                        "name": name,
                        "sub": " ".join(extra),
                        "phones": phones,
                        "expressRoutes": _extract_route_tokens(express_text),
                        "expressRaw": express_text,
                        "groups": [],
                    }
                    if local_text:
                        current["groups"].append({
                            "region": region,
                            "routes": _extract_route_tokens(local_text),
                            "raw": local_text,
                        })
                    companies.append(current)
                elif len(raw_tds) == 2 and current is not None:
                    region = _clean_html_text(raw_tds[0][1])
                    local_text = _clean_html_text(raw_tds[1][1])
                    if local_text:
                        current["groups"].append({
                            "region": region,
                            "routes": _extract_route_tokens(local_text),
                            "raw": local_text,
                        })

    print(f"    -> Guide sections: {len(route_sections)}, Bus companies: {len(companies)}")
    return {
        "bookletUrl": f"{JEJU_WEB}/publicTrafficInformation/downloadBook/line",
        "bookletDate": booklet_date,
        "fareLinks": {
            "fast": f"{JEJU_WEB}/publicTrafficInformation/download/fast/fee",
            "600": f"{JEJU_WEB}/publicTrafficInformation/download/600/fee",
            "800": f"{JEJU_WEB}/publicTrafficInformation/download/800/fee",
        },
        "routeSections": route_sections,
        "companies": companies,
    }


def fetch_station_i18n() -> dict[str, list[str]]:
    print("[6/6] Fetching official EN/ZH/JA station names from bus.jeju.go.kr...")
    resp = SESSION.post(
        f"{JEJU_WEB}/data/search/stationListByBounds",
        data={
            "southWestLat": "33.0",
            "southWestLng": "126.0",
            "northEastLat": "34.1",
            "northEastLng": "127.1",
        },
        verify=False,
        timeout=30,
    )
    resp.raise_for_status()
    items = resp.json()
    i18n: dict[str, list[str]] = {}
    for it in items:
        sid = str(it.get("stationId") or "").strip()
        if not sid:
            continue
        en = (it.get("stationEngNm") or "").strip()
        zh = (it.get("stationChnNm") or "").strip()
        ja = (it.get("stationJpnNm") or "").strip()
        if en or zh or ja:
            i18n[sid] = [en, zh, ja]
    print(f"    -> Multilingual station names: {len(i18n)}")
    return i18n


def _extract_route_tokens(text: str) -> list[str]:
    if not text:
        return []
    # Extract route numbers like 101, 251-1, 43-1, 3001, 704-4
    cleaned = re.sub(r"\*[^\n,]+", "", text)
    tokens = re.findall(r"\b\d{2,4}(?:-\d+)?\b", cleaned)
    seen = set()
    out = []
    for t in tokens:
        if t not in seen:
            seen.add(t)
            out.append(t)
    return out


def sync_all() -> dict[str, Any]:
    t_start = time.time()
    stations = fetch_stations()
    routes = fetch_routes(stations)
    route_stations = fetch_route_stations(set(routes.keys()), set(stations.keys()))
    schedule_groups = fetch_schedule_groups()
    guide = fetch_guide_catalog()
    station_i18n = fetch_station_i18n()

    # Enrich routes with actual first/last station names if missing
    for rid, r in routes.items():
        stops = route_stations.get(rid, [])
        if stops:
            r["stationCnt"] = len(stops)
            if not r["orgtNm"]:
                r["orgtNm"] = stations.get(stops[0][0], {}).get("name", "")
            if not r["dstNm"]:
                r["dstNm"] = stations.get(stops[-1][0], {}).get("name", "")

    meta = {
        "syncedAt": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "stationCount": len(stations),
        "routeCount": len(routes),
        "mappedRouteCount": len(route_stations),
        "scheduleGroupCount": len(schedule_groups),
        "companyCount": len(guide.get("companies", [])),
        "elapsedSec": round(time.time() - t_start, 2),
    }

    (DATA_DIR / "stations.json").write_text(json.dumps(stations, ensure_ascii=False), encoding="utf-8")
    (DATA_DIR / "routes.json").write_text(json.dumps(routes, ensure_ascii=False), encoding="utf-8")
    (DATA_DIR / "route_stations.json").write_text(json.dumps(route_stations, ensure_ascii=False), encoding="utf-8")
    (DATA_DIR / "schedule_groups.json").write_text(json.dumps(schedule_groups, ensure_ascii=False), encoding="utf-8")
    (DATA_DIR / "guide_catalog.json").write_text(json.dumps(guide, ensure_ascii=False, indent=2), encoding="utf-8")
    (DATA_DIR / "station_i18n.json").write_text(json.dumps(station_i18n, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (DATA_DIR / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")

    print("\n=== SYNC COMPLETE ===")
    print(json.dumps(meta, ensure_ascii=False, indent=2))
    return meta


if __name__ == "__main__":
    sync_all()
