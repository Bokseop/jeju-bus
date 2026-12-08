"""
Jeju Bus Smart Portal — FastAPI Backend Server.
Provides:
- Complete Jeju BIS routes, stations, topology & company directory (synced from official APIs)
- Real-time bus GPS positions & stop arrivals (proxied live from bus.jeju.go.kr & busopen.jeju.go.kr)
- Exact road-following route polylines (cached from /data/search/getLinkInfoByLineId)
- Instant Excel-to-JSON interactive bus timetables (cached from /data/schedule/downScheduleExcel)
- Built-in Jeju public transit pathfinder (Direct + 1-Transfer with walking transfers)
"""

from __future__ import annotations

import json
import math
import re
import time
import xml.etree.ElementTree as ET
from datetime import datetime
from pathlib import Path
from typing import Any

import requests
import urllib3
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from sync_jeju_data import BIS_OPEN_API, JEJU_WEB, classify_route, sync_all
from timetable_parser import parse_excel_bytes

urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
CACHE_DIR = BASE_DIR / "cache"
SCHED_CACHE_DIR = CACHE_DIR / "schedules"
POLY_CACHE_DIR = CACHE_DIR / "polylines"
STATIC_DIR = BASE_DIR / "static"

for d in (DATA_DIR, SCHED_CACHE_DIR, POLY_CACHE_DIR, STATIC_DIR):
    d.mkdir(parents=True, exist_ok=True)

HTTP = requests.Session()
HTTP.headers.update({
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
    "Referer": "https://bus.jeju.go.kr/",
})


class JejuBusStore:
    def __init__(self) -> None:
        self.meta: dict[str, Any] = {}
        self.stations: dict[str, dict[str, Any]] = {}
        self.routes: dict[str, dict[str, Any]] = {}
        self.route_stations: dict[str, list[list[Any]]] = {}
        self.schedule_groups: list[dict[str, Any]] = []
        self.guide: dict[str, Any] = {}
        # Derived fast lookup indexes
        self.station_to_routes: dict[str, list[str]] = {}
        self.route_stop_index: dict[str, dict[str, int]] = {}
        self.stations_list: list[dict[str, Any]] = []
        self.routes_list: list[dict[str, Any]] = []
        self.route_company_map: dict[str, dict[str, Any]] = {}
        self.route_schedule_map: dict[str, list[dict[str, Any]]] = {}
        # Spatial grid (~1km cells) for fast nearby-station & walking-transfer queries
        self.spatial_grid: dict[tuple[int, int], list[dict[str, Any]]] = {}
        self.load()

    def load(self) -> None:
        if not (DATA_DIR / "routes.json").exists():
            sync_all()

        self.meta = json.loads((DATA_DIR / "meta.json").read_text(encoding="utf-8"))
        self.stations = json.loads((DATA_DIR / "stations.json").read_text(encoding="utf-8"))
        self.routes = json.loads((DATA_DIR / "routes.json").read_text(encoding="utf-8"))
        self.route_stations = json.loads((DATA_DIR / "route_stations.json").read_text(encoding="utf-8"))
        self.schedule_groups = json.loads((DATA_DIR / "schedule_groups.json").read_text(encoding="utf-8"))
        self.guide = json.loads((DATA_DIR / "guide_catalog.json").read_text(encoding="utf-8"))

        # Build company map by base route number
        self.route_company_map = {}
        for comp in self.guide.get("companies", []):
            info = {"name": comp["name"], "phones": comp.get("phones", [])}
            for rno in comp.get("expressRoutes", []):
                self.route_company_map.setdefault(rno, info)
            for grp in comp.get("groups", []):
                for rno in grp.get("routes", []):
                    self.route_company_map.setdefault(rno, info)

        # Build schedule map by base route number
        self.route_schedule_map = {}
        for sg in self.schedule_groups:
            nm = sg["name"]
            # Extract all route tokens in group name e.g. "211, 212" or "101(새벽심야)" or "701-1"
            tokens = re.findall(r"\d{2,4}(?:-\d+)?", nm)
            for tok in tokens:
                self.route_schedule_map.setdefault(tok, []).append(sg)
                base = tok.split("-")[0]
                if base != tok:
                    self.route_schedule_map.setdefault(base, []).append(sg)

        # Build station -> routes & route -> stop index
        self.station_to_routes = {}
        self.route_stop_index = {}
        for rid, stops in self.route_stations.items():
            idx_map: dict[str, int] = {}
            for pos, st in enumerate(stops):
                sid = st[0]
                if sid not in idx_map:
                    idx_map[sid] = pos
                self.station_to_routes.setdefault(sid, []).append(rid)
            self.route_stop_index[rid] = idx_map

        # Deduplicate station_to_routes
        for sid, rids in self.station_to_routes.items():
            self.station_to_routes[sid] = list(dict.fromkeys(rids))

        # Enrich route list and sort naturally by route number
        self.routes_list = []
        for rid, r in self.routes.items():
            base_num = (r.get("num") or "").strip()
            comp = self.route_company_map.get(r.get("name", "")) or self.route_company_map.get(base_num)
            scheds = self.route_schedule_map.get(r.get("name", "")) or self.route_schedule_map.get(base_num) or []
            r["company"] = comp["name"] if comp else ""
            r["companyPhone"] = comp["phones"][0] if comp and comp.get("phones") else ""
            r["scheduleId"] = scheds[0]["gscheduleId"] if scheds else ""
            r["scheduleName"] = scheds[0]["name"] if scheds else ""
            self.routes_list.append(r)

        def _route_sort_key(r: dict[str, Any]) -> tuple[int, str, str]:
            m = re.match(r"^(\d+)", r.get("num") or "99999")
            return (int(m.group(1)) if m else 99999, r.get("name", ""), r.get("id", ""))

        self.routes_list.sort(key=_route_sort_key)

        # Spatial grid (~0.01 deg ≈ 1.1km lat / 0.9km lng)
        self.spatial_grid = {}
        self.stations_list = []
        for sid, st in self.stations.items():
            st["routeCount"] = len(self.station_to_routes.get(sid, []))
            self.stations_list.append(st)
            lat, lng = st["lat"], st["lng"]
            if lat > 32.5 and lng > 125.5:
                cell = (int(lat * 100), int(lng * 100))
                self.spatial_grid.setdefault(cell, []).append(st)

    def nearby_stations(self, lat: float, lng: float, radius_m: float = 500.0, limit: int = 20) -> list[tuple[float, dict[str, Any]]]:
        cx, cy = int(lat * 100), int(lng * 100)
        span = max(1, int(math.ceil(radius_m / 900.0)))
        found: list[tuple[float, dict[str, Any]]] = []
        for dx in range(-span, span + 1):
            for dy in range(-span, span + 1):
                for st in self.spatial_grid.get((cx + dx, cy + dy), ()):
                    d = haversine_m(lat, lng, st["lat"], st["lng"])
                    if d <= radius_m:
                        found.append((d, st))
        found.sort(key=lambda x: x[0])
        return found[:limit]


def haversine_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))


STORE = JejuBusStore()

app = FastAPI(title="제주버스 통합 안내 API", version="2.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/meta")
def get_meta() -> dict[str, Any]:
    return {
        **STORE.meta,
        "categories": _route_category_counts(),
    }


def _route_category_counts() -> list[dict[str, Any]]:
    order = [
        ("급행버스", "#E53935"),
        ("일반간선", "#1E88E5"),
        ("제주간선", "#2563EB"),
        ("제주지선", "#16A34A"),
        ("서귀포간선", "#0284C7"),
        ("서귀포지선", "#22C55E"),
        ("읍면지선", "#15803D"),
        ("관광지순환", "#EA580C"),
        ("공항리무진", "#D97706"),
        ("심야버스", "#7C3AED"),
        ("마을/특수", "#0D9488"),
        ("자율주행/특수", "#0891B2"),
    ]
    counts: dict[str, int] = {}
    for r in STORE.routes_list:
        c = r.get("category", "기타노선")
        counts[c] = counts.get(c, 0) + 1
    result = []
    for cat, color in order:
        if counts.get(cat, 0) > 0:
            result.append({"category": cat, "color": color, "count": counts[cat]})
    return result


@app.post("/api/sync")
def trigger_sync() -> dict[str, Any]:
    meta = sync_all()
    STORE.load()
    return {"status": "ok", "meta": meta}


@app.get("/api/routes")
def list_routes(
    q: str = Query("", description="Search route number, name, origin, destination, or stop"),
    category: str = Query("", description="Filter by category"),
    company: str = Query("", description="Filter by bus company"),
    limit: int = Query(150, ge=1, le=1200),
) -> dict[str, Any]:
    ql = q.strip().lower()
    out = []
    # Also find routes passing matching station name if query is non-numeric Korean
    station_matched_rids: set[str] = set()
    if ql and not ql.replace("-", "").isdigit():
        for st in STORE.stations_list:
            if ql in st["name"].lower():
                station_matched_rids.update(STORE.station_to_routes.get(st["id"], ()))

    for r in STORE.routes_list:
        if category and r.get("category") != category:
            continue
        if company and company not in (r.get("company") or ""):
            continue
        if ql:
            hit = (
                ql in (r.get("num") or "").lower()
                or ql in (r.get("name") or "").lower()
                or ql in (r.get("orgtNm") or "").lower()
                or ql in (r.get("dstNm") or "").lower()
                or ql in (r.get("subNm") or "").lower()
                or ql in (r.get("company") or "").lower()
                or r["id"] in station_matched_rids
            )
            if not hit:
                continue
        out.append(r)

    # Prioritize exact route number matches when searching
    if ql:
        def _rank(r: dict[str, Any]) -> tuple[int, int, str]:
            nm = (r.get("name") or "").lower()
            num = (r.get("num") or "").lower()
            if nm == ql or num == ql:
                return (0, len(nm), nm)
            if num.startswith(ql) or nm.startswith(ql):
                return (1, len(nm), nm)
            if ql in nm or ql in num:
                return (2, len(nm), nm)
            return (3, len(nm), nm)
        out.sort(key=_rank)

    return {"total": len(out), "items": out[:limit]}


@app.get("/api/routes/{route_id}")
def get_route_detail(route_id: str) -> dict[str, Any]:
    r = STORE.routes.get(route_id)
    if not r:
        raise HTTPException(status_code=404, detail="노선을 찾을 수 없습니다.")
    raw_stops = STORE.route_stations.get(route_id, [])
    stops = []
    for sid, ord_num, dist, updn in raw_stops:
        st = STORE.stations.get(sid)
        if not st:
            continue
        stops.append({
            "id": sid,
            "name": st["name"],
            "lat": st["lat"],
            "lng": st["lng"],
            "mobiNum": st["mobiNum"],
            "ord": ord_num,
            "dist": dist,
            "updnDir": updn,
        })
    # Sibling routes sharing same routeNum (e.g. 101-1, 101-2, reverse directions)
    siblings = [
        {
            "id": sr["id"],
            "name": sr["name"],
            "orgtNm": sr["orgtNm"],
            "dstNm": sr["dstNm"],
            "subNm": sr["subNm"],
            "stationCnt": sr["stationCnt"],
        }
        for sr in STORE.routes_list
        if sr["num"] == r["num"]
    ]
    # Matching schedules
    scheds = STORE.route_schedule_map.get(r["name"]) or STORE.route_schedule_map.get(r["num"]) or []
    # Deduplicate schedules
    seen_sid = set()
    uniq_scheds = []
    for sc in scheds:
        if sc["gscheduleId"] not in seen_sid:
            seen_sid.add(sc["gscheduleId"])
            uniq_scheds.append(sc)

    return {
        "route": r,
        "stops": stops,
        "siblings": siblings,
        "schedules": uniq_scheds,
    }


@app.get("/api/routes/{route_id}/polyline")
def get_route_polyline(route_id: str) -> dict[str, Any]:
    cache_file = POLY_CACHE_DIR / f"{route_id}.json"
    if cache_file.exists():
        try:
            cached = json.loads(cache_file.read_text(encoding="utf-8"))
            if cached.get("points"):
                return cached
        except Exception:
            pass

    points: list[list[float]] = []
    source = "bus.jeju.go.kr"
    try:
        resp = HTTP.post(
            f"{JEJU_WEB}/data/search/getLinkInfoByLineId",
            data={"lineId": route_id},
            verify=False,
            timeout=12,
        )
        if resp.ok and resp.text.strip():
            data = resp.json()
            # Downsample slightly if > 1500 points for smooth mobile rendering
            step = max(1, len(data) // 900)
            for i, pt in enumerate(data):
                if i % step != 0 and i != len(data) - 1:
                    continue
                try:
                    lat = float(pt.get("localY", 0))
                    lng = float(pt.get("localX", 0))
                    if lat > 32.5 and lng > 125.5:
                        points.append([round(lat, 6), round(lng, 6)])
                except (TypeError, ValueError):
                    continue
    except Exception:
        points = []

    # Fallback to stop coordinates if link polyline unavailable
    if len(points) < 2:
        source = "station_fallback"
        for sid, *_ in STORE.route_stations.get(route_id, []):
            st = STORE.stations.get(sid)
            if st and st["lat"] > 32.5:
                points.append([st["lat"], st["lng"]])

    result = {"routeId": route_id, "source": source, "count": len(points), "points": points}
    if points and source == "bus.jeju.go.kr":
        cache_file.write_text(json.dumps(result), encoding="utf-8")
    return result


@app.get("/api/routes/{route_id}/realtime")
def get_route_realtime(route_id: str) -> dict[str, Any]:
    """Fetch live real-time GPS positions of buses currently operating on this route."""
    buses: list[dict[str, Any]] = []
    source = "bus.jeju.go.kr/data/search/getRealTimeBusPositionByLineId"
    stop_index = STORE.route_stop_index.get(route_id, {})
    total_stops = len(STORE.route_stations.get(route_id, []))

    try:
        resp = HTTP.post(
            f"{JEJU_WEB}/data/search/getRealTimeBusPositionByLineId",
            data={"lineId": route_id},
            verify=False,
            timeout=10,
        )
        if resp.ok and resp.text.strip():
            raw = resp.json()
            if isinstance(raw, list):
                for b in raw:
                    curr_sid = str(b.get("currStationId", ""))
                    st_info = STORE.stations.get(curr_sid, {})
                    try:
                        lat = float(b.get("localY") or st_info.get("lat") or 0)
                        lng = float(b.get("localX") or st_info.get("lng") or 0)
                    except (TypeError, ValueError):
                        lat, lng = 0.0, 0.0
                    idx = stop_index.get(curr_sid, -1)
                    buses.append({
                        "plateNo": b.get("plateNo") or "",
                        "vhId": b.get("vhId") or "",
                        "lowPlate": str(b.get("lowPlateTp", "")).upper() in ("Y", "1", "TRUE"),
                        "currStationId": curr_sid,
                        "currStationNm": b.get("currStationNm") or st_info.get("name", ""),
                        "stopIndex": idx,
                        "totalStops": total_stops,
                        "lat": round(lat, 6),
                        "lng": round(lng, 6),
                    })
    except Exception:
        # Fallback to BIS OpenAPI BusLocation
        source = "busopen.jeju.go.kr/OpenAPI/service/bis/BusLocation"
        try:
            r2 = HTTP.get(f"{BIS_OPEN_API}/BusLocation", params={"route": route_id}, timeout=10)
            if r2.ok:
                root = ET.fromstring(r2.content)
                for item in root.findall(".//item"):
                    plate = (item.findtext("plateNo") or "").strip()
                    if not plate or plate.lower() == "null":
                        continue
                    curr_sid = (item.findtext("stationId") or "").strip()
                    lat = float(item.findtext("localY") or 0)
                    lng = float(item.findtext("localX") or 0)
                    buses.append({
                        "plateNo": plate,
                        "vhId": "",
                        "lowPlate": (item.findtext("lowPlateTp") or "").upper() in ("Y", "1"),
                        "currStationId": curr_sid,
                        "currStationNm": (item.findtext("stationNm") or "").strip(),
                        "stopIndex": stop_index.get(curr_sid, -1),
                        "totalStops": total_stops,
                        "lat": round(lat, 6),
                        "lng": round(lng, 6),
                    })
        except Exception:
            pass

    buses.sort(key=lambda x: x["stopIndex"])
    return {
        "routeId": route_id,
        "updatedAt": datetime.now().strftime("%H:%M:%S"),
        "source": source,
        "count": len(buses),
        "buses": buses,
    }


@app.get("/api/stations/search")
def search_stations(
    q: str = Query("", description="Station name or mobile number"),
    limit: int = Query(50, ge=1, le=200),
) -> dict[str, Any]:
    ql = q.strip().lower()
    if not ql:
        # Return major hubs (highest routeCount)
        hubs = sorted(STORE.stations_list, key=lambda s: -s.get("routeCount", 0))[:limit]
        return {"total": len(STORE.stations_list), "items": hubs}

    matched = []
    for st in STORE.stations_list:
        name_l = st["name"].lower()
        mobi = st.get("mobiNum", "")
        if ql in name_l or (mobi and ql in mobi) or ql == st["id"]:
            matched.append(st)

    def _st_rank(st: dict[str, Any]) -> tuple[int, int, str]:
        nl = st["name"].lower()
        if nl == ql:
            return (0, -st.get("routeCount", 0), nl)
        if nl.startswith(ql):
            return (1, -st.get("routeCount", 0), nl)
        return (2, -st.get("routeCount", 0), nl)

    matched.sort(key=_st_rank)
    return {"total": len(matched), "items": matched[:limit]}


@app.get("/api/stations/bounds")
def stations_in_bounds(
    swLat: float = Query(...),
    swLng: float = Query(...),
    neLat: float = Query(...),
    neLng: float = Query(...),
    limit: int = Query(300, ge=10, le=800),
) -> dict[str, Any]:
    found = []
    for st in STORE.stations_list:
        if swLat <= st["lat"] <= neLat and swLng <= st["lng"] <= neLng:
            found.append(st)
    # Prioritize major transfer hubs if many stations in wide zoom view
    if len(found) > limit:
        found.sort(key=lambda s: -s.get("routeCount", 0))
        found = found[:limit]
    return {"total": len(found), "items": found}


@app.get("/api/stations/nearby")
def stations_nearby(
    lat: float = Query(...),
    lng: float = Query(...),
    radius: float = Query(800.0, ge=100, le=5000),
    limit: int = Query(25, ge=1, le=60),
) -> dict[str, Any]:
    near = STORE.nearby_stations(lat, lng, radius_m=radius, limit=limit)
    return {
        "items": [{**st, "distanceM": round(dist)} for dist, st in near]
    }


@app.get("/api/stations/{station_id}/arrivals")
def get_station_arrivals(station_id: str) -> dict[str, Any]:
    st = STORE.stations.get(station_id)
    if not st:
        raise HTTPException(status_code=404, detail="정류소를 찾을 수 없습니다.")

    arrivals: list[dict[str, Any]] = []
    seen_route_ids: set[str] = set()
    live_ok = False

    try:
        resp = HTTP.post(
            f"{JEJU_WEB}/data/search/arriveScheduleAndTransitLineByStationId",
            data={"stationId": station_id, "type": "1"},
            verify=False,
            timeout=10,
        )
        if resp.ok and resp.text.strip():
            data = resp.json()
            live_ok = True
            for r in data.get("routeInfoList") or []:
                rid = str(r.get("routeId", ""))
                r_local = STORE.routes.get(rid, {})
                num = str(r.get("routeNum") or r_local.get("num") or "")
                nm = str(r.get("routeNm") or r_local.get("name") or "")
                cat, color = classify_route(num, "", nm)
                pred_min = int(r.get("predictTravTm") or 0)
                rem_st = int(r.get("remainStation") or 0)
                curr_nm = r.get("currStationNm") or ""
                has_eta = pred_min > 0 or rem_st > 0 or bool(curr_nm)
                seen_route_ids.add(rid)
                arrivals.append({
                    "routeId": rid,
                    "routeNum": num,
                    "routeNm": nm,
                    "category": r_local.get("category") or cat,
                    "color": r_local.get("color") or color,
                    "dstNm": r.get("dstNm") or r_local.get("dstNm") or r.get("routeSubNm") or "",
                    "orgtNm": r.get("orgtNm") or r_local.get("orgtNm") or "",
                    "predictMin": pred_min,
                    "remainStation": rem_st,
                    "currStationNm": curr_nm,
                    "lowPlate": str(r.get("lowPlateTp", "")).upper() in ("Y", "1"),
                    "hasEta": has_eta,
                    "scheduleId": r_local.get("scheduleId", ""),
                })
    except Exception:
        pass

    # Merge any local passing routes not returned by the live arrival call
    for rid in STORE.station_to_routes.get(station_id, []):
        if rid in seen_route_ids:
            continue
        r_local = STORE.routes.get(rid)
        if not r_local:
            continue
        arrivals.append({
            "routeId": rid,
            "routeNum": r_local["num"],
            "routeNm": r_local["name"],
            "category": r_local["category"],
            "color": r_local["color"],
            "dstNm": r_local["dstNm"],
            "orgtNm": r_local["orgtNm"],
            "predictMin": 0,
            "remainStation": 0,
            "currStationNm": "",
            "lowPlate": False,
            "hasEta": False,
            "scheduleId": r_local.get("scheduleId", ""),
        })

    # Sort: imminent arriving buses first (by predictMin), then other passing routes by number
    arrivals.sort(key=lambda a: (0 if a["hasEta"] else 1, a["predictMin"] if a["hasEta"] else 9999, a["routeNm"]))

    return {
        "station": st,
        "live": live_ok,
        "updatedAt": datetime.now().strftime("%H:%M:%S"),
        "arrivals": arrivals,
    }


@app.get("/api/schedules")
def list_schedules(
    q: str = Query(""),
    grouteType: str = Query(""),
) -> dict[str, Any]:
    ql = q.strip().lower()
    items = []
    for sg in STORE.schedule_groups:
        if grouteType and sg["grouteType"] != grouteType:
            continue
        if ql and ql not in sg["name"].lower() and ql not in sg["category"].lower():
            continue
        items.append(sg)
    return {"total": len(items), "items": items}


@app.get("/api/schedules/{gschedule_id}")
def get_parsed_schedule(gschedule_id: str, refresh: bool = Query(False)) -> dict[str, Any]:
    """Download official Jeju BIS Excel timetable and return clean parsed JSON (cached 24h)."""
    cache_json = SCHED_CACHE_DIR / f"{gschedule_id}.json"
    if cache_json.exists() and not refresh:
        age = time.time() - cache_json.stat().st_mtime
        if age < 86400:
            return json.loads(cache_json.read_text(encoding="utf-8"))

    # Find group metadata
    meta_sg = next((g for g in STORE.schedule_groups if g["gscheduleId"] == gschedule_id), None)

    excel_url = f"{JEJU_WEB}/data/schedule/downScheduleExcel?gscheduleId={gschedule_id}"
    try:
        resp = HTTP.get(excel_url, verify=False, timeout=25)
        resp.raise_for_status()
        if len(resp.content) < 500 or resp.content[:2] != b"PK":
            raise HTTPException(status_code=404, detail="해당 노선의 엑셀 시간표 데이터가 없습니다.")
        parsed = parse_excel_bytes(resp.content)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"시간표 파싱 오류: {exc}")

    # Match active BIS routeIds so user can jump directly to live bus map
    matching_routes = []
    if meta_sg:
        tokens = re.findall(r"\d{2,4}(?:-\d+)?", meta_sg["name"])
        for r in STORE.routes_list:
            if r["num"] in tokens or r["name"] in tokens:
                matching_routes.append({
                    "id": r["id"],
                    "name": r["name"],
                    "orgtNm": r["orgtNm"],
                    "dstNm": r["dstNm"],
                    "color": r["color"],
                })
                if len(matching_routes) >= 12:
                    break

    payload = {
        "gscheduleId": gschedule_id,
        "name": meta_sg["name"] if meta_sg else gschedule_id,
        "category": meta_sg["category"] if meta_sg else "",
        "color": meta_sg["color"] if meta_sg else "#2563EB",
        "excelUrl": excel_url,
        "parsedAt": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "matchingRoutes": matching_routes,
        **parsed,
    }
    cache_json.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    return payload


@app.get("/api/guide")
def get_guide() -> dict[str, Any]:
    return STORE.guide


@app.get("/api/station-i18n")
def get_station_i18n() -> Any:
    p = DATA_DIR / "station_i18n.json"
    if not p.exists():
        return {}
    return FileResponse(str(p), media_type="application/json")


@app.get("/api/trip/search")
def search_trip(
    fromId: str = Query(""),
    toId: str = Query(""),
    fromLat: float | None = Query(None),
    fromLng: float | None = Query(None),
    toLat: float | None = Query(None),
    toLng: float | None = Query(None),
) -> dict[str, Any]:
    """
    Jeju Transit Pathfinder (Direct + 1-Transfer with walking transfer support).
    Accepts either station IDs or GPS coordinates.
    """
    origin_candidates: list[tuple[float, dict[str, Any]]] = []
    dest_candidates: list[tuple[float, dict[str, Any]]] = []

    if fromId and fromId in STORE.stations:
        st0 = STORE.stations[fromId]
        # Include the chosen station + nearby opposite-side stops within 350m
        origin_candidates = STORE.nearby_stations(st0["lat"], st0["lng"], radius_m=350, limit=10)
        if not any(s["id"] == fromId for _, s in origin_candidates):
            origin_candidates.insert(0, (0.0, st0))
    elif fromLat is not None and fromLng is not None:
        origin_candidates = STORE.nearby_stations(fromLat, fromLng, radius_m=700, limit=12)

    if toId and toId in STORE.stations:
        st1 = STORE.stations[toId]
        dest_candidates = STORE.nearby_stations(st1["lat"], st1["lng"], radius_m=350, limit=10)
        if not any(s["id"] == toId for _, s in dest_candidates):
            dest_candidates.insert(0, (0.0, st1))
    elif toLat is not None and toLng is not None:
        dest_candidates = STORE.nearby_stations(toLat, toLng, radius_m=700, limit=12)

    if not origin_candidates or not dest_candidates:
        return {"direct": [], "transfers": [], "message": "출발지 또는 도착지 반경 내 정류소를 찾을 수 없습니다."}

    dest_map = {st["id"]: (d, st) for d, st in dest_candidates}
    origin_map = {st["id"]: (d, st) for d, st in origin_candidates}

    # --- 1) DIRECT ROUTES ---
    direct_best: dict[str, dict[str, Any]] = {}
    for o_sid, (o_walk, o_st) in origin_map.items():
        for rid in STORE.station_to_routes.get(o_sid, ()):
            stops = STORE.route_stations.get(rid, [])
            idx_map = STORE.route_stop_index.get(rid, {})
            o_pos = idx_map.get(o_sid)
            if o_pos is None:
                continue
            for d_sid, (d_walk, d_st) in dest_map.items():
                d_pos = idx_map.get(d_sid)
                if d_pos is not None and d_pos > o_pos:
                    stop_cnt = d_pos - o_pos
                    dist_m = max(0, stops[d_pos][2] - stops[o_pos][2])
                    r_info = STORE.routes[rid]
                    # Estimate travel time (express ~35km/h, general ~24km/h + 25s/stop)
                    speed_mpm = 580 if r_info["category"] == "급행버스" else 400
                    bus_min = max(3, round((dist_m / speed_mpm) + stop_cnt * 0.45)) if dist_m > 0 else max(3, round(stop_cnt * 1.8))
                    walk_min = round((o_walk + d_walk) / 70.0)
                    total_min = bus_min + walk_min
                    fare = 2000 if r_info["category"] in ("급행버스", "공항리무진") else 1150
                    key = r_info["num"]
                    cand = {
                        "type": "direct",
                        "totalMin": total_min,
                        "walkM": round(o_walk + d_walk),
                        "transfers": 0,
                        "fare": fare,
                        "legs": [{
                            "routeId": rid,
                            "routeNum": r_info["num"],
                            "routeNm": r_info["name"],
                            "category": r_info["category"],
                            "color": r_info["color"],
                            "scheduleId": r_info.get("scheduleId", ""),
                            "fromStation": {"id": o_st["id"], "name": o_st["name"], "lat": o_st["lat"], "lng": o_st["lng"]},
                            "toStation": {"id": d_st["id"], "name": d_st["name"], "lat": d_st["lat"], "lng": d_st["lng"]},
                            "stopCount": stop_cnt,
                            "distM": dist_m,
                            "estMin": bus_min,
                            "coords": [
                                [STORE.stations[stops[i][0]]["lat"], STORE.stations[stops[i][0]]["lng"]]
                                for i in range(o_pos, d_pos + 1)
                                if stops[i][0] in STORE.stations
                            ],
                        }],
                    }
                    if key not in direct_best or total_min < direct_best[key]["totalMin"]:
                        direct_best[key] = cand

    direct_list = sorted(direct_best.values(), key=lambda x: (x["totalMin"], x["legs"][0]["stopCount"]))[:12]

    # --- 2) 1-TRANSFER ROUTES ---
    # Collect all reachable stops from origin routes (first leg)
    first_leg_reach: dict[str, tuple[int, str, str, int, int, float]] = {}
    # stop_id -> (score_min, rid1, o_sid, o_pos, m_pos, o_walk)
    for o_walk, o_st in origin_candidates[:6]:
        o_sid = o_st["id"]
        for rid1 in STORE.station_to_routes.get(o_sid, ()):
            stops1 = STORE.route_stations.get(rid1, [])
            o_pos = STORE.route_stop_index.get(rid1, {}).get(o_sid)
            if o_pos is None:
                continue
            r1 = STORE.routes[rid1]
            speed1 = 580 if r1["category"] == "급행버스" else 400
            for m_pos in range(o_pos + 1, min(len(stops1), o_pos + 60)):
                m_sid = stops1[m_pos][0]
                if m_sid in dest_map:
                    continue
                dist1 = max(0, stops1[m_pos][2] - stops1[o_pos][2])
                min1 = max(2, round((dist1 / speed1) + (m_pos - o_pos) * 0.45)) if dist1 > 0 else round((m_pos - o_pos) * 1.8)
                prev = first_leg_reach.get(m_sid)
                if prev is None or min1 < prev[0]:
                    first_leg_reach[m_sid] = (min1, rid1, o_sid, o_pos, m_pos, o_walk)

    # Match backwards from destination routes (second leg)
    transfer_best: dict[tuple[str, str], dict[str, Any]] = {}
    for d_walk, d_st in dest_candidates[:6]:
        d_sid = d_st["id"]
        for rid2 in STORE.station_to_routes.get(d_sid, ()):
            stops2 = STORE.route_stations.get(rid2, [])
            d_pos = STORE.route_stop_index.get(rid2, {}).get(d_sid)
            if d_pos is None or d_pos == 0:
                continue
            r2 = STORE.routes[rid2]
            speed2 = 580 if r2["category"] == "급행버스" else 400
            for t_pos in range(max(0, d_pos - 60), d_pos):
                t_sid = stops2[t_pos][0]
                # Direct same-station transfer OR nearby opposite-side stop within 180m
                hit = first_leg_reach.get(t_sid)
                xfer_walk = 0.0
                m_sid_used = t_sid
                if hit is None:
                    t_st = STORE.stations.get(t_sid)
                    if t_st:
                        for wd, nst in STORE.nearby_stations(t_st["lat"], t_st["lng"], radius_m=160, limit=3):
                            if nst["id"] in first_leg_reach:
                                hit = first_leg_reach[nst["id"]]
                                xfer_walk = wd
                                m_sid_used = nst["id"]
                                break
                if hit is None:
                    continue
                min1, rid1, o_sid, o_pos, m_pos, o_walk = hit
                r1 = STORE.routes[rid1]
                if r1["num"] == r2["num"]:
                    continue
                dist2 = max(0, stops2[d_pos][2] - stops2[t_pos][2])
                min2 = max(2, round((dist2 / speed2) + (d_pos - t_pos) * 0.45)) if dist2 > 0 else round((d_pos - t_pos) * 1.8)
                total_walk = o_walk + xfer_walk + d_walk
                total_min = min1 + min2 + 6 + round(total_walk / 70.0)  # +6 min average transfer wait
                key = (r1["num"], r2["num"])
                if key in transfer_best and total_min >= transfer_best[key]["totalMin"]:
                    continue

                stops1 = STORE.route_stations[rid1]
                o_st = STORE.stations[o_sid]
                m_st = STORE.stations[m_sid_used]
                t_st = STORE.stations[t_sid]
                fare = max(
                    2000 if r1["category"] in ("급행버스", "공항리무진") else 1150,
                    2000 if r2["category"] in ("급행버스", "공항리무진") else 1150,
                )
                transfer_best[key] = {
                    "type": "transfer",
                    "totalMin": total_min,
                    "walkM": round(total_walk),
                    "transferWalkM": round(xfer_walk),
                    "transfers": 1,
                    "fare": fare,
                    "transferStation": m_st["name"],
                    "legs": [
                        {
                            "routeId": rid1,
                            "routeNum": r1["num"],
                            "routeNm": r1["name"],
                            "category": r1["category"],
                            "color": r1["color"],
                            "scheduleId": r1.get("scheduleId", ""),
                            "fromStation": {"id": o_st["id"], "name": o_st["name"], "lat": o_st["lat"], "lng": o_st["lng"]},
                            "toStation": {"id": m_st["id"], "name": m_st["name"], "lat": m_st["lat"], "lng": m_st["lng"]},
                            "stopCount": m_pos - o_pos,
                            "distM": max(0, stops1[m_pos][2] - stops1[o_pos][2]),
                            "estMin": min1,
                            "coords": [
                                [STORE.stations[stops1[i][0]]["lat"], STORE.stations[stops1[i][0]]["lng"]]
                                for i in range(o_pos, m_pos + 1)
                                if stops1[i][0] in STORE.stations
                            ],
                        },
                        {
                            "routeId": rid2,
                            "routeNum": r2["num"],
                            "routeNm": r2["name"],
                            "category": r2["category"],
                            "color": r2["color"],
                            "scheduleId": r2.get("scheduleId", ""),
                            "fromStation": {"id": t_st["id"], "name": t_st["name"], "lat": t_st["lat"], "lng": t_st["lng"]},
                            "toStation": {"id": d_st["id"], "name": d_st["name"], "lat": d_st["lat"], "lng": d_st["lng"]},
                            "stopCount": d_pos - t_pos,
                            "distM": dist2,
                            "estMin": min2,
                            "coords": [
                                [STORE.stations[stops2[i][0]]["lat"], STORE.stations[stops2[i][0]]["lng"]]
                                for i in range(t_pos, d_pos + 1)
                                if stops2[i][0] in STORE.stations
                            ],
                        },
                    ],
                }

    transfer_list = sorted(transfer_best.values(), key=lambda x: (x["totalMin"], x["walkM"]))[:10]

    return {
        "direct": direct_list,
        "transfers": transfer_list,
    }


# Serve static frontend
app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


@app.get("/")
def serve_index() -> FileResponse:
    return FileResponse(str(STATIC_DIR / "index.html"))


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("server:app", host="0.0.0.0", port=8090, reload=False)
