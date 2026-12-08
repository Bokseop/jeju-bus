"""
Fetches exact road-following polylines for ALL active Jeju bus routes
from https://bus.jeju.go.kr/data/search/getLinkInfoByLineId,
applies Ramer-Douglas-Peucker simplification (~7m tolerance, preserves every corner),
and stores them compactly as Google Encoded Polylines in data/polylines.json.
"""

from __future__ import annotations

import concurrent.futures
import json
import math
import time
from pathlib import Path

import requests
import urllib3

urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
JEJU_WEB = "https://bus.jeju.go.kr"


def _perp_dist(pt: tuple[float, float], a: tuple[float, float], b: tuple[float, float]) -> float:
    x, y = pt
    x1, y1 = a
    x2, y2 = b
    dx, dy = x2 - x1, y2 - y1
    if dx == 0 and dy == 0:
        return math.hypot(x - x1, y - y1)
    t = max(0.0, min(1.0, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy)))
    return math.hypot(x - (x1 + t * dx), y - (y1 + t * dy))


def rdp_simplify(pts: list[tuple[float, float]], eps: float = 0.00006) -> list[tuple[float, float]]:
    """Iterative Ramer-Douglas-Peucker simplification (~6.5m accuracy, keeps all road corners)."""
    n = len(pts)
    if n <= 2:
        return pts
    keep = [False] * n
    keep[0] = True
    keep[-1] = True
    stack = [(0, n - 1)]
    while stack:
        s, e = stack.pop()
        if e - s <= 1:
            continue
        max_d = -1.0
        max_i = -1
        a, b = pts[s], pts[e]
        for i in range(s + 1, e):
            d = _perp_dist(pts[i], a, b)
            if d > max_d:
                max_d = d
                max_i = i
        if max_d > eps and max_i != -1:
            keep[max_i] = True
            stack.append((s, max_i))
            stack.append((max_i, e))
    return [pts[i] for i in range(n) if keep[i]]


def encode_polyline(pts: list[tuple[float, float]]) -> str:
    """Standard Google Encoded Polyline (precision 1e5 ≈ 1.1m)."""
    out: list[str] = []
    prev_lat = 0
    prev_lng = 0
    for lat, lng in pts:
        ilat = round(lat * 1e5)
        ilng = round(lng * 1e5)
        for v in (ilat - prev_lat, ilng - prev_lng):
            v = ~(v << 1) if v < 0 else (v << 1)
            while v >= 0x20:
                out.append(chr((0x20 | (v & 0x1F)) + 63))
                v >>= 5
            out.append(chr(v + 63))
        prev_lat, prev_lng = ilat, ilng
    return "".join(out)


def fetch_one(route_id: str) -> tuple[str, str]:
    try:
        resp = requests.post(
            f"{JEJU_WEB}/data/search/getLinkInfoByLineId",
            data={"lineId": route_id},
            headers={"User-Agent": "Mozilla/5.0", "Referer": "https://bus.jeju.go.kr/"},
            verify=False,
            timeout=20,
        )
        if not resp.ok or not resp.text.strip():
            return (route_id, "")
        raw = resp.json()
        pts: list[tuple[float, float]] = []
        last = None
        for it in raw:
            try:
                lat = float(it.get("localY", 0))
                lng = float(it.get("localX", 0))
            except (TypeError, ValueError):
                continue
            if lat > 32.5 and lng > 125.5:
                cur = (lat, lng)
                if cur != last:
                    pts.append(cur)
                    last = cur
        if len(pts) < 2:
            return (route_id, "")
        simplified = rdp_simplify(pts, eps=0.00006)
        return (route_id, encode_polyline(simplified))
    except Exception:
        return (route_id, "")


def sync_polylines() -> dict[str, str]:
    routes = json.loads((DATA_DIR / "routes.json").read_text(encoding="utf-8"))
    route_ids = list(routes.keys())
    out_path = DATA_DIR / "polylines.json"
    existing: dict[str, str] = {}
    if out_path.exists():
        try:
            existing = json.loads(out_path.read_text(encoding="utf-8"))
        except Exception:
            existing = {}

    todo = [rid for rid in route_ids if not existing.get(rid)]
    print(f"Fetching exact road polylines for {len(todo)}/{len(route_ids)} Jeju routes...")
    t0 = time.time()
    ok = len(route_ids) - len(todo)
    fail = 0

    with concurrent.futures.ThreadPoolExecutor(max_workers=16) as ex:
        futs = [ex.submit(fetch_one, rid) for rid in todo]
        for idx, fut in enumerate(concurrent.futures.as_completed(futs), 1):
            rid, enc = fut.result()
            if enc:
                existing[rid] = enc
                ok += 1
            else:
                fail += 1
            if idx % 100 == 0 or idx == len(todo):
                print(f"  progress: {idx}/{len(todo)} (total ok={ok}, empty={fail}, {time.time()-t0:.1f}s)")

    out_path.write_text(json.dumps(existing, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    size_mb = out_path.stat().st_size / 1024 / 1024
    print(f"=== POLYLINES SAVED: {len(existing)} routes, {size_mb:.2f} MB in {time.time()-t0:.1f}s ===")
    return existing


if __name__ == "__main__":
    sync_polylines()
