/* ==========================================================
   Client-Side Static Engine for GitHub Pages Deployment
   Automatically activates when FastAPI backend (/api/meta) is
   unavailable, providing 100% browser-side search, spatial map
   queries, Direct + 1-Transfer Jeju transit pathfinding, and
   instant pre-parsed JSON timetables.
   ========================================================== */

// 국토교통부 TAGO 전국 대중교통 API (제주도 cityCode=39, HTTPS+CORS 공식 지원)
const DEFAULT_TAGO_KEY = "XlyI1ZUorKJlvqxJzC2Tx29BByhZ4nJmLsYIp%2B7ssbtqCsnmXoOXBULTaypZ10C%2FmFx5FWCYWESSmUtyx2NaDQ%3D%3D";
const TAGO_CITY_CODE = "39";

const CLIENT_ENGINE = {
  ready: false,
  loadingPromise: null,
  isStatic: false,
  proxyBase: (localStorage.getItem("jejubus_proxy_url") || "").replace(/\/+$/, ""),
  tagoKey: (localStorage.getItem("jejubus_tago_key") || DEFAULT_TAGO_KEY).trim(),
  polylineCache: {},
  polylinesEncoded: null,
  polylinesPromise: null,
  meta: null,
  stations: {},
  stationsList: [],
  routes: {},
  routesList: [],
  routeStations: {},
  scheduleGroups: [],
  guide: null,
  stationToRoutes: {},
  routeStopIndex: {},
  routeCompanyMap: {},
  routeScheduleMap: {},
  spatialGrid: {},
  hasLiveRealtime() {
    return !this.isStatic || Boolean(this.tagoKey) || Boolean(this.proxyBase);
  },
};

// Allow passing ?key=... or ?api=... in URL
(() => {
  const sp = new URLSearchParams(window.location.search);
  const keyParam = sp.get("key") || sp.get("tagoKey");
  if (keyParam) {
    CLIENT_ENGINE.tagoKey = keyParam.trim();
    localStorage.setItem("jejubus_tago_key", CLIENT_ENGINE.tagoKey);
  }
  const apiParam = sp.get("api");
  if (apiParam) {
    CLIENT_ENGINE.proxyBase = apiParam.replace(/\/+$/, "");
    localStorage.setItem("jejubus_proxy_url", CLIENT_ENGINE.proxyBase);
  }
})();

function _encodeTagoKey(k) {
  // If already URL-encoded (contains %2B, %2F, %3D), keep as-is; else encodeURIComponent
  return /%[0-9A-Fa-f]{2}/.test(k) ? k : encodeURIComponent(k);
}

function _asList(item) {
  if (!item) return [];
  return Array.isArray(item) ? item : [item];
}

async function _fetchTago(servicePath, params) {
  if (!CLIENT_ENGINE.tagoKey) return null;
  const encKey = _encodeTagoKey(CLIENT_ENGINE.tagoKey);
  const extra = new URLSearchParams({ cityCode: TAGO_CITY_CODE, numOfRows: "60", _type: "json", ...params }).toString();
  const url = `https://apis.data.go.kr/1613000/${servicePath}?serviceKey=${encKey}&${extra}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`TAGO HTTP ${res.status}`);
  const data = await res.json();
  const header = data?.response?.header;
  if (header && header.resultCode !== "00") {
    throw new Error(header.resultMsg || `TAGO error ${header.resultCode}`);
  }
  return _asList(data?.response?.body?.items?.item);
}

function _haversineM(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dp = toRad(lat2 - lat1);
  const dl = toRad(lng2 - lng1);
  const a =
    Math.sin(dp / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dl / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function detectAndInitBackend() {
  // If user configured a custom live backend URL, test it first
  if (CLIENT_ENGINE.proxyBase) {
    try {
      const r = await fetch(`${CLIENT_ENGINE.proxyBase}/api/meta`, { signal: AbortSignal.timeout(4000) });
      if (r.ok) {
        CLIENT_ENGINE.isStatic = false;
        return;
      }
    } catch (_) {}
  }

  // Test same-origin FastAPI backend (localhost:8090 / Render / etc.)
  if (!window.location.hostname.endsWith("github.io")) {
    try {
      const r = await fetch("/api/meta", { signal: AbortSignal.timeout(2500) });
      if (r.ok) {
        const ct = r.headers.get("content-type") || "";
        if (ct.includes("application/json")) {
          CLIENT_ENGINE.isStatic = false;
          return;
        }
      }
    } catch (_) {}
  }

  // Otherwise run in ultra-fast GitHub Pages static mode!
  CLIENT_ENGINE.isStatic = true;
  await loadStaticDatasets();
}

async function loadStaticDatasets() {
  if (CLIENT_ENGINE.ready) return;
  if (CLIENT_ENGINE.loadingPromise) return CLIENT_ENGINE.loadingPromise;

  CLIENT_ENGINE.loadingPromise = (async () => {
    const [meta, stations, routes, routeStations, scheduleGroups, guide] = await Promise.all([
      fetch("./data/meta.json").then((r) => r.json()),
      fetch("./data/stations.json").then((r) => r.json()),
      fetch("./data/routes.json").then((r) => r.json()),
      fetch("./data/route_stations.json").then((r) => r.json()),
      fetch("./data/schedule_groups.json").then((r) => r.json()),
      fetch("./data/guide_catalog.json").then((r) => r.json()),
    ]);

    CLIENT_ENGINE.meta = meta;
    CLIENT_ENGINE.stations = stations;
    CLIENT_ENGINE.routes = routes;
    CLIENT_ENGINE.routeStations = routeStations;
    CLIENT_ENGINE.scheduleGroups = scheduleGroups;
    CLIENT_ENGINE.guide = guide;

    // Company map
    const compMap = {};
    for (const comp of guide.companies || []) {
      const info = { name: comp.name, phones: comp.phones || [] };
      for (const rno of comp.expressRoutes || []) {
        if (!compMap[rno]) compMap[rno] = info;
      }
      for (const grp of comp.groups || []) {
        for (const rno of grp.routes || []) {
          if (!compMap[rno]) compMap[rno] = info;
        }
      }
    }
    CLIENT_ENGINE.routeCompanyMap = compMap;

    // Schedule map
    const schedMap = {};
    for (const sg of scheduleGroups) {
      const toks = sg.name.match(/\d{2,4}(?:-\d+)?/g) || [];
      for (const tok of toks) {
        (schedMap[tok] = schedMap[tok] || []).push(sg);
        const base = tok.split("-")[0];
        if (base !== tok) (schedMap[base] = schedMap[base] || []).push(sg);
      }
    }
    CLIENT_ENGINE.routeScheduleMap = schedMap;

    // Station <-> Route indexes
    const s2r = {};
    const rIdx = {};
    for (const [rid, stops] of Object.entries(routeStations)) {
      const imap = {};
      for (let i = 0; i < stops.length; i++) {
        const sid = stops[i][0];
        if (imap[sid] === undefined) imap[sid] = i;
        (s2r[sid] = s2r[sid] || []).push(rid);
      }
      rIdx[rid] = imap;
    }
    for (const sid of Object.keys(s2r)) {
      s2r[sid] = Array.from(new Set(s2r[sid]));
    }
    CLIENT_ENGINE.stationToRoutes = s2r;
    CLIENT_ENGINE.routeStopIndex = rIdx;

    // Routes list sorted naturally
    const rList = [];
    for (const r of Object.values(routes)) {
      const comp = compMap[r.name] || compMap[r.num];
      const scheds = schedMap[r.name] || schedMap[r.num] || [];
      r.company = comp ? comp.name : "";
      r.companyPhone = comp && comp.phones.length ? comp.phones[0] : "";
      r.scheduleId = scheds.length ? scheds[0].gscheduleId : "";
      r.scheduleName = scheds.length ? scheds[0].name : "";
      rList.push(r);
    }
    rList.sort((a, b) => {
      const na = parseInt((a.num || "99999").match(/^\d+/)?.[0] || "99999", 10);
      const nb = parseInt((b.num || "99999").match(/^\d+/)?.[0] || "99999", 10);
      if (na !== nb) return na - nb;
      return (a.name || "").localeCompare(b.name || "");
    });
    CLIENT_ENGINE.routesList = rList;

    // Stations list + spatial grid
    const sList = [];
    const grid = {};
    for (const st of Object.values(stations)) {
      st.routeCount = (s2r[st.id] || []).length;
      sList.push(st);
      if (st.lat > 32.5 && st.lng > 125.5) {
        const key = `${Math.floor(st.lat * 100)},${Math.floor(st.lng * 100)}`;
        (grid[key] = grid[key] || []).push(st);
      }
    }
    CLIENT_ENGINE.stationsList = sList;
    CLIENT_ENGINE.spatialGrid = grid;
    CLIENT_ENGINE.ready = true;
  })();

  return CLIENT_ENGINE.loadingPromise;
}

function _nearbyStatic(lat, lng, radiusM = 500, limit = 20) {
  const cx = Math.floor(lat * 100);
  const cy = Math.floor(lng * 100);
  const span = Math.max(1, Math.ceil(radiusM / 900));
  const found = [];
  for (let dx = -span; dx <= span; dx++) {
    for (let dy = -span; dy <= span; dy++) {
      const bucket = CLIENT_ENGINE.spatialGrid[`${cx + dx},${cy + dy}`];
      if (!bucket) continue;
      for (const st of bucket) {
        const d = _haversineM(lat, lng, st.lat, st.lng);
        if (d <= radiusM) found.push([d, st]);
      }
    }
  }
  found.sort((a, b) => a[0] - b[0]);
  return found.slice(0, limit);
}

function _categoryCountsStatic() {
  const order = [
    ["급행버스", "#E53935"],
    ["일반간선", "#1E88E5"],
    ["제주간선", "#2563EB"],
    ["제주지선", "#16A34A"],
    ["서귀포간선", "#0284C7"],
    ["서귀포지선", "#22C55E"],
    ["읍면지선", "#15803D"],
    ["관광지순환", "#EA580C"],
    ["공항리무진", "#D97706"],
    ["심야버스", "#7C3AED"],
    ["마을/특수", "#0D9488"],
    ["자율주행/특수", "#0891B2"],
  ];
  const counts = {};
  for (const r of CLIENT_ENGINE.routesList) {
    counts[r.category] = (counts[r.category] || 0) + 1;
  }
  return order
    .filter(([cat]) => counts[cat] > 0)
    .map(([category, color]) => ({ category, color, count: counts[category] }));
}

async function staticApiRouter(urlStr) {
  await loadStaticDatasets();
  const u = new URL(urlStr, window.location.origin);
  const path = u.pathname;
  const sp = u.searchParams;

  // 1) /api/meta
  if (path === "/api/meta") {
    return {
      ...CLIENT_ENGINE.meta,
      mode: "static",
      categories: _categoryCountsStatic(),
    };
  }

  // 2) /api/guide
  if (path === "/api/guide") {
    return CLIENT_ENGINE.guide;
  }

  // 3) /api/schedules
  if (path === "/api/schedules") {
    const ql = (sp.get("q") || "").trim().toLowerCase();
    const gt = sp.get("grouteType") || "";
    const items = CLIENT_ENGINE.scheduleGroups.filter((sg) => {
      if (gt && sg.grouteType !== gt) return false;
      if (ql && !sg.name.toLowerCase().includes(ql) && !sg.category.toLowerCase().includes(ql)) return false;
      return true;
    });
    return { total: items.length, items };
  }

  // 4) /api/schedules/{id}
  let m = path.match(/^\/api\/schedules\/([^/]+)$/);
  if (m) {
    const gid = m[1];
    const resp = await fetch(`./data/schedules/${gid}.json`);
    if (!resp.ok) throw new Error("해당 노선의 시간표 데이터가 없습니다.");
    return resp.json();
  }

  // 5) /api/routes
  if (path === "/api/routes") {
    const ql = (sp.get("q") || "").trim().toLowerCase();
    const cat = sp.get("category") || "";
    const comp = sp.get("company") || "";
    const limit = parseInt(sp.get("limit") || "150", 10);

    const stMatched = new Set();
    if (ql && !/^\d[\d-]*$/.test(ql)) {
      const iMap = typeof I18N !== "undefined" ? I18N.stationMap : null;
      for (const st of CLIENT_ENGINE.stationsList) {
        let hitSt = st.name.toLowerCase().includes(ql);
        if (!hitSt && iMap && iMap[st.id]) {
          hitSt = iMap[st.id].some((nm) => nm && nm.toLowerCase().includes(ql));
        }
        if (hitSt) {
          for (const rid of CLIENT_ENGINE.stationToRoutes[st.id] || []) stMatched.add(rid);
        }
      }
    }

    const out = CLIENT_ENGINE.routesList.filter((r) => {
      if (cat && r.category !== cat) return false;
      if (comp && !(r.company || "").includes(comp)) return false;
      if (ql) {
        return (
          (r.num || "").toLowerCase().includes(ql) ||
          (r.name || "").toLowerCase().includes(ql) ||
          (r.orgtNm || "").toLowerCase().includes(ql) ||
          (r.dstNm || "").toLowerCase().includes(ql) ||
          (r.subNm || "").toLowerCase().includes(ql) ||
          (r.company || "").toLowerCase().includes(ql) ||
          stMatched.has(r.id)
        );
      }
      return true;
    });

    if (ql) {
      const rank = (r) => {
        const nm = (r.name || "").toLowerCase();
        const num = (r.num || "").toLowerCase();
        if (nm === ql || num === ql) return 0;
        if (num.startsWith(ql) || nm.startsWith(ql)) return 1;
        if (nm.includes(ql) || num.includes(ql)) return 2;
        return 3;
      };
      out.sort((a, b) => rank(a) - rank(b) || a.name.length - b.name.length);
    }

    return { total: out.length, items: out.slice(0, limit) };
  }

function _decodePolyline(str) {
  let index = 0, lat = 0, lng = 0;
  const coords = [];
  const len = str.length;
  while (index < len) {
    let b, shift = 0, result = 0;
    do {
      b = str.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    lat += (result & 1) ? ~(result >> 1) : (result >> 1);

    shift = 0; result = 0;
    do {
      b = str.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    lng += (result & 1) ? ~(result >> 1) : (result >> 1);

    coords.push([lat / 1e5, lng / 1e5]);
  }
  return coords;
}

async function _ensurePolylinesLoaded() {
  if (CLIENT_ENGINE.polylinesEncoded) return CLIENT_ENGINE.polylinesEncoded;
  if (!CLIENT_ENGINE.polylinesPromise) {
    CLIENT_ENGINE.polylinesPromise = fetch("./data/polylines.json")
      .then((r) => (r.ok ? r.json() : {}))
      .catch(() => ({}))
      .then((data) => {
        CLIENT_ENGINE.polylinesEncoded = data || {};
        return CLIENT_ENGINE.polylinesEncoded;
      });
  }
  return CLIENT_ENGINE.polylinesPromise;
}

async function _getRoadPolylinePoints(rid) {
  if (CLIENT_ENGINE.polylineCache[rid]) return CLIENT_ENGINE.polylineCache[rid].points;
  const mapEnc = await _ensurePolylinesLoaded();
  const enc = mapEnc[rid];
  if (enc) {
    const pts = _decodePolyline(enc);
    if (pts.length >= 2) {
      CLIENT_ENGINE.polylineCache[rid] = { routeId: rid, source: "jeju_road_links", count: pts.length, points: pts };
      return pts;
    }
  }
  return null;
}

function _sliceRoadSegment(roadPts, fromSt, toSt) {
  if (!roadPts || roadPts.length < 2) return null;
  let bestFrom = 0, bestFromD = Infinity;
  for (let i = 0; i < roadPts.length; i++) {
    const d = (roadPts[i][0] - fromSt.lat) ** 2 + (roadPts[i][1] - fromSt.lng) ** 2;
    if (d < bestFromD) { bestFromD = d; bestFrom = i; }
  }
  let bestTo = roadPts.length - 1, bestToD = Infinity;
  for (let i = bestFrom; i < roadPts.length; i++) {
    const d = (roadPts[i][0] - toSt.lat) ** 2 + (roadPts[i][1] - toSt.lng) ** 2;
    if (d < bestToD) { bestToD = d; bestTo = i; }
  }
  if (bestTo <= bestFrom) return null;
  return roadPts.slice(bestFrom, bestTo + 1);
}

  // 6) /api/routes/{id}/polyline
  m = path.match(/^\/api\/routes\/([^/]+)\/polyline$/);
  if (m) {
    const rid = m[1];
    if (CLIENT_ENGINE.polylineCache[rid]) return CLIENT_ENGINE.polylineCache[rid];
    const roadPts = await _getRoadPolylinePoints(rid);
    if (roadPts && roadPts.length >= 2) {
      return CLIENT_ENGINE.polylineCache[rid];
    }
    if (CLIENT_ENGINE.proxyBase) {
      try {
        const r = await fetch(`${CLIENT_ENGINE.proxyBase}/api/routes/${rid}/polyline`);
        if (r.ok) return r.json();
      } catch (_) {}
    }
    const stops = CLIENT_ENGINE.routeStations[rid] || [];
    const points = stops
      .map((s) => CLIENT_ENGINE.stations[s[0]])
      .filter((st) => st && st.lat > 32.5)
      .map((st) => [st.lat, st.lng]);
    return { routeId: rid, source: "static_stops", count: points.length, points };
  }

  // 7) /api/routes/{id}/realtime (Direct TAGO HTTPS+CORS live GPS!)
  m = path.match(/^\/api\/routes\/([^/]+)\/realtime$/);
  if (m) {
    const rid = m[1];
    if (CLIENT_ENGINE.tagoKey) {
      try {
        const tagoRid = rid.startsWith("JEB") ? rid : `JEB${rid}`;
        const items = await _fetchTago("BusLcInfoInqireService/getRouteAcctoBusLcList", { routeId: tagoRid });
        const stopIdxMap = CLIENT_ENGINE.routeStopIndex[rid] || {};
        const totalStops = (CLIENT_ENGINE.routeStations[rid] || []).length;
        const buses = (items || []).map((b) => {
          const currSid = String(b.nodeid || "").replace(/^JEB/, "");
          const stInfo = CLIENT_ENGINE.stations[currSid] || {};
          const lat = parseFloat(b.gpslati || stInfo.lat || 0) || 0;
          const lng = parseFloat(b.gpslong || stInfo.lng || 0) || 0;
          const ordIdx = stopIdxMap[currSid] !== undefined ? stopIdxMap[currSid] : Math.max(0, (parseInt(b.nodeord || 1, 10) || 1) - 1);
          return {
            plateNo: b.vehicleno || "",
            vhId: b.vehicleno || "",
            lowPlate: String(b.vehicletp || "").includes("저상"),
            currStationId: currSid,
            currStationNm: b.nodenm || stInfo.name || "",
            stopIndex: ordIdx,
            totalStops,
            lat: Math.round(lat * 1e6) / 1e6,
            lng: Math.round(lng * 1e6) / 1e6,
          };
        }).sort((a, b) => a.stopIndex - b.stopIndex);
        return {
          routeId: rid,
          updatedAt: new Date().toTimeString().slice(0, 8),
          source: "tago_live",
          staticMode: false,
          count: buses.length,
          buses,
        };
      } catch (err) {
        console.warn("TAGO realtime error:", err);
      }
    }
    if (CLIENT_ENGINE.proxyBase) {
      try {
        const r = await fetch(`${CLIENT_ENGINE.proxyBase}/api/routes/${rid}/realtime`);
        if (r.ok) return r.json();
      } catch (_) {}
    }
    return {
      routeId: rid,
      updatedAt: new Date().toTimeString().slice(0, 8),
      source: "static_web",
      staticMode: true,
      count: 0,
      buses: [],
    };
  }

  // 8) /api/routes/{id}
  m = path.match(/^\/api\/routes\/([^/]+)$/);
  if (m) {
    const rid = m[1];
    const r = CLIENT_ENGINE.routes[rid];
    if (!r) throw new Error("노선을 찾을 수 없습니다.");
    const rawStops = CLIENT_ENGINE.routeStations[rid] || [];
    const stops = rawStops
      .map(([sid, ord, dist, updnDir]) => {
        const st = CLIENT_ENGINE.stations[sid];
        if (!st) return null;
        return { id: sid, name: st.name, lat: st.lat, lng: st.lng, mobiNum: st.mobiNum, ord, dist, updnDir };
      })
      .filter(Boolean);
    const siblings = CLIENT_ENGINE.routesList
      .filter((sr) => sr.num === r.num)
      .map((sr) => ({ id: sr.id, name: sr.name, orgtNm: sr.orgtNm, dstNm: sr.dstNm, subNm: sr.subNm, stationCnt: sr.stationCnt }));
    const schedsRaw = CLIENT_ENGINE.routeScheduleMap[r.name] || CLIENT_ENGINE.routeScheduleMap[r.num] || [];
    const seen = new Set();
    const schedules = schedsRaw.filter((s) => (seen.has(s.gscheduleId) ? false : seen.add(s.gscheduleId)));
    return { route: r, stops, siblings, schedules };
  }

  // 9) /api/stations/search
  if (path === "/api/stations/search") {
    const ql = (sp.get("q") || "").trim().toLowerCase();
    const limit = parseInt(sp.get("limit") || "50", 10);
    if (!ql) {
      const hubs = [...CLIENT_ENGINE.stationsList].sort((a, b) => (b.routeCount || 0) - (a.routeCount || 0));
      return { total: hubs.length, items: hubs.slice(0, limit) };
    }
    const iMap = typeof I18N !== "undefined" ? I18N.stationMap : null;
    const matched = CLIENT_ENGINE.stationsList.filter((st) => {
      if (st.name.toLowerCase().includes(ql) || (st.mobiNum && st.mobiNum.includes(ql)) || st.id === ql) return true;
      if (iMap && iMap[st.id]) {
        return iMap[st.id].some((nm) => nm && nm.toLowerCase().includes(ql));
      }
      return false;
    });
    matched.sort((a, b) => {
      const aName = (typeof trStation === "function" ? trStation(a.id, a.name) : a.name).toLowerCase();
      const bName = (typeof trStation === "function" ? trStation(b.id, b.name) : b.name).toLowerCase();
      const ra = aName === ql || a.name.toLowerCase() === ql ? 0 : aName.startsWith(ql) || a.name.toLowerCase().startsWith(ql) ? 1 : 2;
      const rb = bName === ql || b.name.toLowerCase() === ql ? 0 : bName.startsWith(ql) || b.name.toLowerCase().startsWith(ql) ? 1 : 2;
      return ra - rb || (b.routeCount || 0) - (a.routeCount || 0);
    });
    return { total: matched.length, items: matched.slice(0, limit) };
  }

  // 10) /api/stations/bounds
  if (path === "/api/stations/bounds") {
    const swLat = parseFloat(sp.get("swLat"));
    const swLng = parseFloat(sp.get("swLng"));
    const neLat = parseFloat(sp.get("neLat"));
    const neLng = parseFloat(sp.get("neLng"));
    const limit = parseInt(sp.get("limit") || "300", 10);
    let found = CLIENT_ENGINE.stationsList.filter(
      (st) => st.lat >= swLat && st.lat <= neLat && st.lng >= swLng && st.lng <= neLng
    );
    if (found.length > limit) {
      found.sort((a, b) => (b.routeCount || 0) - (a.routeCount || 0));
      found = found.slice(0, limit);
    }
    return { total: found.length, items: found };
  }

  // 11) /api/stations/nearby
  if (path === "/api/stations/nearby") {
    const lat = parseFloat(sp.get("lat"));
    const lng = parseFloat(sp.get("lng"));
    const radius = parseFloat(sp.get("radius") || "800");
    const limit = parseInt(sp.get("limit") || "25", 10);
    const near = _nearbyStatic(lat, lng, radius, limit);
    return { items: near.map(([d, st]) => ({ ...st, distanceM: Math.round(d) })) };
  }

  // 12) /api/stations/{id}/arrivals (Direct TAGO HTTPS+CORS live arrivals!)
  m = path.match(/^\/api\/stations\/([^/]+)\/arrivals$/);
  if (m) {
    const sid = m[1];
    const st = CLIENT_ENGINE.stations[sid];
    if (!st) throw new Error("정류소를 찾을 수 없습니다.");

    if (CLIENT_ENGINE.tagoKey) {
      try {
        const tagoNid = sid.startsWith("JEB") ? sid : `JEB${sid}`;
        const items = await _fetchTago("ArvlInfoInqireService/getSttnAcctoArvlPrearngeInfoList", { nodeId: tagoNid });
        const arrivals = [];
        const seen = new Set();
        // Keep soonest approaching bus per routeId
        const bestByRoute = new Map();
        for (const it of items || []) {
          const rid = String(it.routeid || "").replace(/^JEB/, "");
          const sec = parseInt(it.arrtime || 0, 10) || 0;
          const prev = bestByRoute.get(rid);
          if (!prev || sec < prev._sec) {
            bestByRoute.set(rid, { ...it, _rid: rid, _sec: sec });
          }
        }
        for (const it of bestByRoute.values()) {
          const rid = it._rid;
          const rl = CLIENT_ENGINE.routes[rid] || {};
          const predMin = Math.max(1, Math.round(it._sec / 60));
          const remSt = parseInt(it.arrprevstationcnt || 0, 10) || 0;
          seen.add(rid);
          arrivals.push({
            routeId: rid,
            routeNum: String(it.routeno || rl.num || ""),
            routeNm: String(rl.name || it.routeno || ""),
            category: rl.category || it.routetp || "버스",
            color: rl.color || "#2563EB",
            dstNm: rl.dstNm || rl.subNm || "",
            orgtNm: rl.orgtNm || "",
            predictMin: predMin,
            remainStation: remSt,
            currStationNm: remSt > 0 ? `${remSt}정류장 전 접근 중` : "곧 도착",
            lowPlate: String(it.vehicletp || "").includes("저상"),
            hasEta: true,
            scheduleId: rl.scheduleId || "",
          });
        }
        for (const rid of CLIENT_ENGINE.stationToRoutes[sid] || []) {
          if (seen.has(rid)) continue;
          const rl = CLIENT_ENGINE.routes[rid];
          if (!rl) continue;
          arrivals.push({
            routeId: rl.id, routeNum: rl.num, routeNm: rl.name,
            category: rl.category, color: rl.color, dstNm: rl.dstNm, orgtNm: rl.orgtNm,
            predictMin: 0, remainStation: 0, currStationNm: "", lowPlate: false, hasEta: false,
            scheduleId: rl.scheduleId || "",
          });
        }
        arrivals.sort((a, b) => (a.hasEta ? 0 : 1) - (b.hasEta ? 0 : 1) || (a.hasEta ? a.predictMin : 9999) - (b.hasEta ? b.predictMin : 9999) || a.routeNm.localeCompare(b.routeNm));
        return {
          station: st,
          live: true,
          staticMode: false,
          updatedAt: new Date().toTimeString().slice(0, 8),
          arrivals,
        };
      } catch (err) {
        console.warn("TAGO arrivals error:", err);
      }
    }

    if (CLIENT_ENGINE.proxyBase) {
      try {
        const r = await fetch(`${CLIENT_ENGINE.proxyBase}/api/stations/${sid}/arrivals`);
        if (r.ok) return r.json();
      } catch (_) {}
    }
    const arrivals = (CLIENT_ENGINE.stationToRoutes[sid] || [])
      .map((rid) => CLIENT_ENGINE.routes[rid])
      .filter(Boolean)
      .map((r) => ({
        routeId: r.id,
        routeNum: r.num,
        routeNm: r.name,
        category: r.category,
        color: r.color,
        dstNm: r.dstNm,
        orgtNm: r.orgtNm,
        predictMin: 0,
        remainStation: 0,
        currStationNm: "",
        lowPlate: false,
        hasEta: false,
        scheduleId: r.scheduleId || "",
      }))
      .sort((a, b) => a.routeNm.localeCompare(b.routeNm));

    return {
      station: st,
      live: false,
      staticMode: true,
      updatedAt: new Date().toTimeString().slice(0, 8),
      arrivals,
    };
  }

  // 13) /api/trip/search (Full Direct + 1-Transfer Client Pathfinder with Road Polylines!)
  if (path === "/api/trip/search") {
    const res = _searchTripStatic(sp.get("fromId") || "", sp.get("toId") || "");
    // Upgrade leg polylines to road-following curves asynchronously
    await _ensurePolylinesLoaded();
    for (const opt of [...res.direct, ...res.transfers]) {
      for (const leg of opt.legs) {
        const roadPts = await _getRoadPolylinePoints(leg.routeId);
        const seg = _sliceRoadSegment(roadPts, leg.fromStation, leg.toStation);
        if (seg && seg.length >= 2) {
          leg.coords = seg;
        }
      }
    }
    return res;
  }

  throw new Error(`알 수 없는 경로: ${path}`);
}

function _searchTripStatic(fromId, toId) {
  const st0 = CLIENT_ENGINE.stations[fromId];
  const st1 = CLIENT_ENGINE.stations[toId];
  if (!st0 || !st1) return { direct: [], transfers: [] };

  let originCands = _nearbyStatic(st0.lat, st0.lng, 350, 10);
  if (!originCands.some(([, s]) => s.id === fromId)) originCands.unshift([0, st0]);
  let destCands = _nearbyStatic(st1.lat, st1.lng, 350, 10);
  if (!destCands.some(([, s]) => s.id === toId)) destCands.unshift([0, st1]);

  const originMap = new Map(originCands.map(([d, s]) => [s.id, [d, s]]));
  const destMap = new Map(destCands.map(([d, s]) => [s.id, [d, s]]));

  // 1) Direct routes
  const directBest = new Map();
  for (const [oSid, [oWalk, oSt]] of originMap.entries()) {
    for (const rid of CLIENT_ENGINE.stationToRoutes[oSid] || []) {
      const stops = CLIENT_ENGINE.routeStations[rid] || [];
      const imap = CLIENT_ENGINE.routeStopIndex[rid] || {};
      const oPos = imap[oSid];
      if (oPos === undefined) continue;
      for (const [dSid, [dWalk, dSt]] of destMap.entries()) {
        const dPos = imap[dSid];
        if (dPos !== undefined && dPos > oPos) {
          const stopCnt = dPos - oPos;
          const distM = Math.max(0, (stops[dPos][2] || 0) - (stops[oPos][2] || 0));
          const r = CLIENT_ENGINE.routes[rid];
          const speed = r.category === "급행버스" ? 580 : 400;
          const busMin = distM > 0 ? Math.max(3, Math.round(distM / speed + stopCnt * 0.45)) : Math.max(3, Math.round(stopCnt * 1.8));
          const totalMin = busMin + Math.round((oWalk + dWalk) / 70);
          const fare = r.category === "급행버스" || r.category === "공항리무진" ? 2000 : 1150;
          const coords = [];
          for (let i = oPos; i <= dPos; i++) {
            const sObj = CLIENT_ENGINE.stations[stops[i][0]];
            if (sObj) coords.push([sObj.lat, sObj.lng]);
          }
          const cand = {
            type: "direct",
            totalMin,
            walkM: Math.round(oWalk + dWalk),
            transfers: 0,
            fare,
            legs: [{
              routeId: rid,
              routeNum: r.num,
              routeNm: r.name,
              category: r.category,
              color: r.color,
              scheduleId: r.scheduleId || "",
              fromStation: { id: oSt.id, name: oSt.name, lat: oSt.lat, lng: oSt.lng },
              toStation: { id: dSt.id, name: dSt.name, lat: dSt.lat, lng: dSt.lng },
              stopCount: stopCnt,
              distM,
              estMin: busMin,
              coords,
            }],
          };
          const prev = directBest.get(r.num);
          if (!prev || totalMin < prev.totalMin) directBest.set(r.num, cand);
        }
      }
    }
  }

  const directList = Array.from(directBest.values())
    .sort((a, b) => a.totalMin - b.totalMin || a.legs[0].stopCount - b.legs[0].stopCount)
    .slice(0, 12);

  // 2) 1-Transfer routes
  const firstReach = new Map();
  for (const [oWalk, oSt] of originCands.slice(0, 6)) {
    const oSid = oSt.id;
    for (const rid1 of CLIENT_ENGINE.stationToRoutes[oSid] || []) {
      const stops1 = CLIENT_ENGINE.routeStations[rid1] || [];
      const oPos = (CLIENT_ENGINE.routeStopIndex[rid1] || {})[oSid];
      if (oPos === undefined) continue;
      const r1 = CLIENT_ENGINE.routes[rid1];
      const speed1 = r1.category === "급행버스" ? 580 : 400;
      const maxP = Math.min(stops1.length, oPos + 60);
      for (let mPos = oPos + 1; mPos < maxP; mPos++) {
        const mSid = stops1[mPos][0];
        if (destMap.has(mSid)) continue;
        const dist1 = Math.max(0, (stops1[mPos][2] || 0) - (stops1[oPos][2] || 0));
        const min1 = dist1 > 0 ? Math.max(2, Math.round(dist1 / speed1 + (mPos - oPos) * 0.45)) : Math.round((mPos - oPos) * 1.8);
        const prev = firstReach.get(mSid);
        if (!prev || min1 < prev[0]) firstReach.set(mSid, [min1, rid1, oSid, oPos, mPos, oWalk]);
      }
    }
  }

  const transferBest = new Map();
  for (const [dWalk, dSt] of destCands.slice(0, 6)) {
    const dSid = dSt.id;
    for (const rid2 of CLIENT_ENGINE.stationToRoutes[dSid] || []) {
      const stops2 = CLIENT_ENGINE.routeStations[rid2] || [];
      const dPos = (CLIENT_ENGINE.routeStopIndex[rid2] || {})[dSid];
      if (!dPos) continue;
      const r2 = CLIENT_ENGINE.routes[rid2];
      const speed2 = r2.category === "급행버스" ? 580 : 400;
      const minP = Math.max(0, dPos - 60);
      for (let tPos = minP; tPos < dPos; tPos++) {
        const tSid = stops2[tPos][0];
        let hit = firstReach.get(tSid);
        let xferWalk = 0;
        let mSidUsed = tSid;
        if (!hit) {
          const tStObj = CLIENT_ENGINE.stations[tSid];
          if (tStObj) {
            for (const [wd, nst] of _nearbyStatic(tStObj.lat, tStObj.lng, 160, 3)) {
              if (firstReach.has(nst.id)) {
                hit = firstReach.get(nst.id);
                xferWalk = wd;
                mSidUsed = nst.id;
                break;
              }
            }
          }
        }
        if (!hit) continue;
        const [min1, rid1, oSid, oPos, mPos, oWalk] = hit;
        const r1 = CLIENT_ENGINE.routes[rid1];
        if (r1.num === r2.num) continue;
        const dist2 = Math.max(0, (stops2[dPos][2] || 0) - (stops2[tPos][2] || 0));
        const min2 = dist2 > 0 ? Math.max(2, Math.round(dist2 / speed2 + (dPos - tPos) * 0.45)) : Math.round((dPos - tPos) * 1.8);
        const totalWalk = oWalk + xferWalk + dWalk;
        const totalMin = min1 + min2 + 6 + Math.round(totalWalk / 70);
        const key = `${r1.num}|${r2.num}`;
        const prev = transferBest.get(key);
        if (prev && totalMin >= prev.totalMin) continue;

        const stops1 = CLIENT_ENGINE.routeStations[rid1];
        const oSt = CLIENT_ENGINE.stations[oSid];
        const mSt = CLIENT_ENGINE.stations[mSidUsed];
        const tSt = CLIENT_ENGINE.stations[tSid];
        const fare = Math.max(
          r1.category === "급행버스" || r1.category === "공항리무진" ? 2000 : 1150,
          r2.category === "급행버스" || r2.category === "공항리무진" ? 2000 : 1150
        );
        const coords1 = [];
        for (let i = oPos; i <= mPos; i++) {
          const sObj = CLIENT_ENGINE.stations[stops1[i][0]];
          if (sObj) coords1.push([sObj.lat, sObj.lng]);
        }
        const coords2 = [];
        for (let i = tPos; i <= dPos; i++) {
          const sObj = CLIENT_ENGINE.stations[stops2[i][0]];
          if (sObj) coords2.push([sObj.lat, sObj.lng]);
        }

        transferBest.set(key, {
          type: "transfer",
          totalMin,
          walkM: Math.round(totalWalk),
          transferWalkM: Math.round(xferWalk),
          transfers: 1,
          fare,
          transferStation: mSt.name,
          legs: [
            {
              routeId: rid1, routeNum: r1.num, routeNm: r1.name, category: r1.category, color: r1.color,
              scheduleId: r1.scheduleId || "",
              fromStation: { id: oSt.id, name: oSt.name, lat: oSt.lat, lng: oSt.lng },
              toStation: { id: mSt.id, name: mSt.name, lat: mSt.lat, lng: mSt.lng },
              stopCount: mPos - oPos, distM: Math.max(0, (stops1[mPos][2] || 0) - (stops1[oPos][2] || 0)),
              estMin: min1, coords: coords1,
            },
            {
              routeId: rid2, routeNum: r2.num, routeNm: r2.name, category: r2.category, color: r2.color,
              scheduleId: r2.scheduleId || "",
              fromStation: { id: tSt.id, name: tSt.name, lat: tSt.lat, lng: tSt.lng },
              toStation: { id: dSt.id, name: dSt.name, lat: dSt.lat, lng: dSt.lng },
              stopCount: dPos - tPos, distM: dist2,
              estMin: min2, coords: coords2,
            },
          ],
        });
      }
    }
  }

  const transferList = Array.from(transferBest.values())
    .sort((a, b) => a.totalMin - b.totalMin || a.walkM - b.walkM)
    .slice(0, 10);

  return { direct: directList, transfers: transferList };
}
