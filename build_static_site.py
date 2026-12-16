"""
Static Site Builder for GitHub Pages (https://bokseop.github.io/jeju-bus/).
Downloads and parses ALL 220 official Jeju BIS Excel timetables into compact JSON
and copies all synced BIS datasets + static frontend assets into /docs.
"""

from __future__ import annotations

import concurrent.futures
import json
import re
import shutil
import time
from datetime import datetime
from pathlib import Path
from typing import Any

import requests
import urllib3

from timetable_parser import parse_excel_bytes

urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
STATIC_DIR = BASE_DIR / "static"
DOCS_DIR = BASE_DIR / "docs"
DOCS_DATA_DIR = DOCS_DIR / "data"
DOCS_SCHED_DIR = DOCS_DATA_DIR / "schedules"
CACHE_SCHED_DIR = BASE_DIR / "cache" / "schedules"

JEJU_WEB = "https://bus.jeju.go.kr"


def fetch_and_parse_one(sg: dict[str, Any], routes_list: list[dict[str, Any]]) -> tuple[str, bool, str]:
    gid = sg["gscheduleId"]
    out_file = DOCS_SCHED_DIR / f"{gid}.json"
    cache_file = CACHE_SCHED_DIR / f"{gid}.json"

    # Reuse recent local cache if valid
    if cache_file.exists():
        try:
            cached = json.loads(cache_file.read_text(encoding="utf-8"))
            if cached.get("sheets"):
                out_file.write_text(json.dumps(cached, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
                return (gid, True, "cached")
        except Exception:
            pass

    excel_url = f"{JEJU_WEB}/data/schedule/downScheduleExcel?gscheduleId={gid}"
    try:
        resp = requests.get(
            excel_url,
            verify=False,
            timeout=20,
            headers={"User-Agent": "Mozilla/5.0", "Referer": "https://bus.jeju.go.kr/"},
        )
        if not resp.ok or len(resp.content) < 500 or resp.content[:2] != b"PK":
            return (gid, False, f"empty/status={resp.status_code}")
        parsed = parse_excel_bytes(resp.content)
        tokens = re.findall(r"\d{2,4}(?:-\d+)?", sg["name"])
        matching_routes = []
        for r in routes_list:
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
            "gscheduleId": gid,
            "name": sg["name"],
            "category": sg["category"],
            "color": sg["color"],
            "excelUrl": excel_url,
            "parsedAt": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            "matchingRoutes": matching_routes,
            **parsed,
        }
        compact_str = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
        out_file.write_text(compact_str, encoding="utf-8")
        cache_file.parent.mkdir(parents=True, exist_ok=True)
        cache_file.write_text(compact_str, encoding="utf-8")
        return (gid, True, f"sheets={parsed['sheetCount']}")
    except Exception as exc:
        return (gid, False, str(exc)[:60])


def build_docs() -> None:
    t0 = time.time()
    DOCS_DIR.mkdir(parents=True, exist_ok=True)
    DOCS_DATA_DIR.mkdir(parents=True, exist_ok=True)
    DOCS_SCHED_DIR.mkdir(parents=True, exist_ok=True)

    # 1. Copy base data files (compact JSON)
    for fname in ("meta.json", "stations.json", "routes.json", "route_stations.json", "schedule_groups.json", "guide_catalog.json", "polylines.json", "station_i18n.json"):
        src = DATA_DIR / fname
        if src.exists():
            if fname in ("polylines.json", "station_i18n.json"):
                shutil.copy2(src, DOCS_DATA_DIR / fname)
            else:
                obj = json.loads(src.read_text(encoding="utf-8"))
                (DOCS_DATA_DIR / fname).write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    routes_dict = json.loads((DATA_DIR / "routes.json").read_text(encoding="utf-8"))
    routes_list = list(routes_dict.values())
    schedule_groups = json.loads((DATA_DIR / "schedule_groups.json").read_text(encoding="utf-8"))

    # 2. Download & parse all 220 timetables in parallel
    print(f"Parsing all {len(schedule_groups)} official Jeju bus timetables into docs/data/schedules/...")
    ok_cnt = 0
    fail_list = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=10) as ex:
        futs = [ex.submit(fetch_and_parse_one, sg, routes_list) for sg in schedule_groups]
        for i, fut in enumerate(concurrent.futures.as_completed(futs), 1):
            gid, ok, msg = fut.result()
            if ok:
                ok_cnt += 1
            else:
                fail_list.append((gid, msg))
            if i % 40 == 0 or i == len(schedule_groups):
                print(f"  progress: {i}/{len(schedule_groups)} (ok={ok_cnt}, fail={len(fail_list)})")

    # 3. Copy frontend files into docs/ with relative paths + cache-busting version
    ver = datetime.now().strftime("%Y%m%d%H%M%S")
    html = (STATIC_DIR / "index.html").read_text(encoding="utf-8")
    html = html.replace('href="/static/manifest.json"', 'href="./manifest.json"')
    html = html.replace('href="/static/apple-touch-icon.png"', 'href="./apple-touch-icon.png"')
    html = html.replace('href="/static/icon-192.png"', 'href="./icon-192.png"')
    html = html.replace('href="/static/styles.css"', f'href="./styles.css?v={ver}"')
    html = html.replace('src="/static/i18n.js"', f'src="./i18n.js?v={ver}"')
    html = html.replace('src="/static/client_engine.js"', f'src="./client_engine.js?v={ver}"')
    html = html.replace('src="/static/app.js"', f'src="./app.js?v={ver}"')
    (DOCS_DIR / "index.html").write_text(html, encoding="utf-8")
    for asset in ("styles.css", "i18n.js", "client_engine.js", "app.js", "manifest.json", "icon-192.png", "icon-512.png", "apple-touch-icon.png"):
        src_a = STATIC_DIR / asset
        if src_a.exists():
            shutil.copy2(src_a, DOCS_DIR / asset)
    # Prevent GitHub Pages Jekyll from ignoring files
    (DOCS_DIR / ".nojekyll").write_text("", encoding="utf-8")

    total_kb = sum(p.stat().st_size for p in DOCS_DIR.rglob("*") if p.is_file()) / 1024
    print(f"\n=== STATIC SITE BUILD COMPLETE in {time.time()-t0:.1f}s ===")
    print(f"Timetables parsed: {ok_cnt}/{len(schedule_groups)} | Total docs/ size: {total_kb/1024:.2f} MB")
    if fail_list:
        print("Skipped/empty schedules:", fail_list[:10])


if __name__ == "__main__":
    build_docs()
