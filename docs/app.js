/* ==========================================================
   제주버스 스마트 통합안내 Frontend Application
   ========================================================== */

const STATE = {
  view: "map",
  mapTab: "line", // line | station | trip | realtime
  mobileMapOpen: false,
  meta: null,
  guide: null,
  schedules: [],
  routesMode: "bis", // bis | booklet | fares
  routesCat: "",
  routesQuery: "",
  // Map tab states
  lineQuery: "",
  lineCat: "",
  selectedRouteId: null,
  selectedRouteData: null,
  realtimeAuto: true,
  realtimeTimer: null,
  realtimeData: null,
  // Station tab states
  stationQuery: "",
  selectedStationId: null,
  stationArrivalsTimer: null,
  // Trip pathfinder states
  tripFrom: null,
  tripTo: null,
  tripPickMode: null, // 'from' | 'to' | null
  tripResults: null,
  tripSelectedIdx: null,
  // Timetable states
  ttCat: "",
  ttSelectedId: null,
  ttData: null,
  ttSheetIdx: 0,
  ttViewMode: "stop", // stop | table
  ttSelectedStopCol: null,
  // Map layers
  showStopsLayer: true,
  // Favorites
  favRoutes: JSON.parse(localStorage.getItem("jejubus_fav_routes") || "[]"),
  favStations: JSON.parse(localStorage.getItem("jejubus_fav_stations") || "[]"),
};

let map = null;
let stopsLayer = null;
let routeLayer = null;
let busLayer = null;
let tripLayer = null;
let toastTimer = null;

const GROUTE_TABS = [
  { code: "", label: "전체", color: "#0f172a" },
  { code: "4", label: "급행", color: "#E53935" },
  { code: "3", label: "일반간선", color: "#1E88E5" },
  { code: "1", label: "시내간선", color: "#2563EB" },
  { code: "2", label: "시내지선", color: "#16A34A" },
  { code: "5", label: "읍면지선", color: "#15803D" },
  { code: "8", label: "관광지순환", color: "#EA580C" },
  { code: "6", label: "공항리무진", color: "#D97706" },
  { code: "9", label: "심야버스", color: "#7C3AED" },
  { code: "0", label: "마을버스", color: "#0D9488" },
  { code: "7", label: "시티투어", color: "#DB2777" },
];

/* ===== INIT ===== */
document.addEventListener("DOMContentLoaded", async () => {
  initMap();
  updateClock();
  setInterval(updateClock, 15000);

  if (typeof detectAndInitBackend === "function") {
    await detectAndInitBackend();
  }
  await Promise.all([loadMeta(), loadGuide(), loadSchedulesList()]);
  renderMapTab();
  renderTimetableCategoryChips();
  renderTimetableSidebar();
  renderCompaniesView();
  renderRoutesPage();
  renderFavoritesView();
});

function updateClock() {
  const el = document.getElementById("liveClock");
  if (!el) return;
  const now = new Date();
  el.textContent = now.toTimeString().slice(0, 5);
}

async function apiGet(url) {
  if (typeof CLIENT_ENGINE !== "undefined" && CLIENT_ENGINE.isStatic) {
    return staticApiRouter(url);
  }
  const base = (typeof CLIENT_ENGINE !== "undefined" && CLIENT_ENGINE.proxyBase) ? CLIENT_ENGINE.proxyBase : "";
  const res = await fetch(base + url);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `API 오류 (${res.status})`);
  }
  return res.json();
}

async function loadMeta() {
  try {
    STATE.meta = await apiGet("/api/meta");
    const m = STATE.meta;
    const isStatic = typeof CLIENT_ENGINE !== "undefined" && CLIENT_ENGINE.isStatic;
    const hasGas = typeof CLIENT_ENGINE !== "undefined" && Boolean(CLIENT_ENGINE.gasUrl);
    const modeLabel = !isStatic ? "실시간 API 연동" : hasGas ? "실시간 GAS 연동됨" : "웹 배포 모드";
    document.getElementById("metaSummary").textContent =
      `노선 ${m.routeCount.toLocaleString()}개 · 정류장 ${m.stationCount.toLocaleString()}개 · ${modeLabel}`;
    document.getElementById("ttGroupCount").textContent = m.scheduleGroupCount || 220;
    if (isStatic) {
      const btn = document.getElementById("btnSync");
      if (btn) {
        btn.title = "Google Apps Script 실시간 버스 GPS 연결 설정";
        btn.innerHTML = hasGas
          ? `<span class="sync-dot" style="background:#16a34a"></span><span class="sync-label">실시간 연결됨</span>`
          : `<span class="sync-dot" style="background:#0284c7"></span><span class="sync-label">⚡ 실시간 연결</span>`;
      }
    }
  } catch (e) {
    document.getElementById("metaSummary").textContent = "데이터 연결 확인 필요";
  }
}

async function loadGuide() {
  try {
    STATE.guide = await apiGet("/api/guide");
    if (STATE.guide.bookletUrl) {
      const link = document.getElementById("officialBookletLink");
      if (link) {
        link.href = STATE.guide.bookletUrl;
        link.textContent = `⬇️ 공식 노선책자 PDF (${STATE.guide.bookletDate || "최신"})`;
      }
    }
    const cEl = document.getElementById("compCountBadge");
    if (cEl && STATE.guide.companies) cEl.textContent = STATE.guide.companies.length;
  } catch (e) {
    console.warn("Guide load error", e);
  }
}

async function loadSchedulesList() {
  try {
    const res = await apiGet("/api/schedules");
    STATE.schedules = res.items || [];
  } catch (e) {
    STATE.schedules = [];
  }
}

async function syncBisData() {
  if (typeof CLIENT_ENGINE !== "undefined" && CLIENT_ENGINE.isStatic) {
    openGasModal();
    return;
  }
  const btn = document.getElementById("btnSync");
  const orig = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = `<span class="sync-dot" style="background:#f59e0b"></span><span>동기화 중...</span>`;
  showToast("제주 BIS 공식 API에서 전체 노선·정류장을 재동기화하고 있습니다...");
  try {
    const res = await fetch("/api/sync", { method: "POST" });
    const data = await res.json();
    await Promise.all([loadMeta(), loadGuide(), loadSchedulesList()]);
    renderRoutesPage();
    renderTimetableSidebar();
    renderCompaniesView();
    showToast(`동기화 완료! 노선 ${data.meta.routeCount}개 · 정류장 ${data.meta.stationCount}개`);
  } catch (e) {
    showToast("동기화 중 오류가 발생했습니다.");
  } finally {
    btn.disabled = false;
    btn.innerHTML = orig;
  }
}

/* ===== NAVIGATION ===== */
function switchView(viewName) {
  STATE.view = viewName;
  document.querySelectorAll(".view-section").forEach((s) => s.classList.remove("active"));
  document.getElementById(`view-${viewName}`)?.classList.add("active");

  document.querySelectorAll(".nav-btn, .m-nav-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.view === viewName);
  });

  if (viewName === "map" && map) {
    setTimeout(() => map.invalidateSize(), 60);
  }
  if (viewName === "favorites") {
    renderFavoritesView();
  }
}

function switchMapTab(tabName) {
  STATE.mapTab = tabName;
  STATE.tripPickMode = null;
  document.querySelectorAll(".sub-tab").forEach((b) => {
    b.classList.toggle("active", b.dataset.sub === tabName);
  });
  if (tabName !== "realtime" && tabName !== "line") {
    stopRealtimePolling();
  }
  if (tabName !== "station") {
    stopStationPolling();
  }
  renderMapTab();
}

function toggleMobileMap(forceOpen) {
  const ws = document.getElementById("view-map");
  const btn = document.getElementById("mobileMapToggle");
  STATE.mobileMapOpen = typeof forceOpen === "boolean" ? forceOpen : !STATE.mobileMapOpen;
  ws.classList.toggle("map-focus", STATE.mobileMapOpen);
  btn.textContent = STATE.mobileMapOpen ? "📋 목록 보기" : "🗺️ 지도 보기";
  if (STATE.mobileMapOpen && map) {
    setTimeout(() => map.invalidateSize(), 180);
  }
}

function showToast(msg, ms = 2800) {
  const el = document.getElementById("mapToast");
  if (!el) return;
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), ms);
}

/* ===== LEAFLET MAP ===== */
function initMap() {
  map = L.map("map", {
    center: [33.385, 126.55],
    zoom: 11,
    zoomControl: true,
  });

  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: "&copy; OpenStreetMap · 제주특별자치도 BIS",
    maxZoom: 19,
  }).addTo(map);

  stopsLayer = L.layerGroup().addTo(map);
  routeLayer = L.layerGroup().addTo(map);
  busLayer = L.layerGroup().addTo(map);
  tripLayer = L.layerGroup().addTo(map);

  map.on("moveend", () => {
    if (STATE.showStopsLayer) refreshViewportStops();
  });

  map.on("click", async (e) => {
    if (STATE.tripPickMode) {
      const { lat, lng } = e.latlng;
      try {
        const res = await apiGet(`/api/stations/nearby?lat=${lat}&lng=${lng}&radius=1200&limit=1`);
        if (res.items && res.items.length > 0) {
          const st = res.items[0];
          if (STATE.tripPickMode === "from") STATE.tripFrom = st;
          else STATE.tripTo = st;
          STATE.tripPickMode = null;
          showToast(`선택됨: ${st.name}`);
          renderTripTab();
          if (STATE.tripFrom && STATE.tripTo) runTripSearch();
        } else {
          showToast("주변 1.2km 내 정류소가 없습니다. 다른 위치를 눌러주세요.");
        }
      } catch (err) {
        showToast("정류소 검색 실패");
      }
    }
  });

  refreshViewportStops();
}

function resetJejuView() {
  map.setView([33.385, 126.55], 10);
}

function toggleMapStops() {
  STATE.showStopsLayer = !STATE.showStopsLayer;
  document.getElementById("btnToggleStops").classList.toggle("active", STATE.showStopsLayer);
  if (STATE.showStopsLayer) {
    refreshViewportStops();
  } else {
    stopsLayer.clearLayers();
  }
}

async function refreshViewportStops() {
  if (!map || !STATE.showStopsLayer) return;
  const z = map.getZoom();
  if (z < 12) {
    stopsLayer.clearLayers();
    return;
  }
  const b = map.getBounds();
  const limit = z >= 15 ? 320 : z >= 14 ? 200 : 90;
  try {
    const res = await apiGet(
      `/api/stations/bounds?swLat=${b.getSouth()}&swLng=${b.getWest()}&neLat=${b.getNorth()}&neLng=${b.getEast()}&limit=${limit}`
    );
    stopsLayer.clearLayers();
    (res.items || []).forEach((st) => {
      const isHub = (st.routeCount || 0) >= 12;
      const icon = L.divIcon({
        className: "",
        html: `<div class="stop-marker-dot ${isHub ? "hub" : ""}" title="${escapeHtml(st.name)}"></div>`,
        iconSize: isHub ? [15, 15] : [12, 12],
        iconAnchor: isHub ? [7, 7] : [6, 6],
      });
      const marker = L.marker([st.lat, st.lng], { icon });
      marker.bindTooltip(`${st.name} (노선 ${st.routeCount}개)`, { direction: "top", offset: [0, -6] });
      marker.on("click", () => {
        if (STATE.tripPickMode) {
          if (STATE.tripPickMode === "from") STATE.tripFrom = st;
          else STATE.tripTo = st;
          STATE.tripPickMode = null;
          renderTripTab();
          if (STATE.tripFrom && STATE.tripTo) runTripSearch();
          return;
        }
        openStationDetail(st.id, false);
      });
      stopsLayer.addLayer(marker);
    });
  } catch (e) {
    // ignore transient pan errors
  }
}

function locateUser() {
  if (!navigator.geolocation) {
    showToast("이 브라우저는 GPS 위치 기능을 지원하지 않습니다.");
    return;
  }
  showToast("현재 위치를 확인하는 중...");
  navigator.geolocation.getCurrentPosition(
    async (pos) => {
      const { latitude, longitude } = pos.coords;
      map.setView([latitude, longitude], 15);
      try {
        const res = await apiGet(`/api/stations/nearby?lat=${latitude}&lng=${longitude}&radius=1200&limit=12`);
        STATE.mapTab = "station";
        STATE.selectedStationId = null;
        document.querySelectorAll(".sub-tab").forEach((b) => b.classList.toggle("active", b.dataset.sub === "station"));
        renderStationListCustom(res.items || [], "내 주변 정류소");
        showToast(`주변 정류소 ${(res.items || []).length}개를 찾았습니다.`);
      } catch (e) {
        showToast("주변 정류소를 불러오지 못했습니다.");
      }
    },
    () => {
      // Default to Jeju City Hall if GPS denied
      map.setView([33.4996, 126.5312], 15);
      showToast("위치 권한이 없어 제주시청 중심으로 이동했습니다.");
    },
    { timeout: 8000 }
  );
}

/* ===== MAP PANEL DISPATCHER ===== */
function renderMapTab() {
  if (STATE.mapTab === "line") renderLineTab();
  else if (STATE.mapTab === "station") renderStationTab();
  else if (STATE.mapTab === "trip") renderTripTab();
  else if (STATE.mapTab === "realtime") renderRealtimeTab();
}

/* ==========================================================
   1) LINE SEARCH & ROUTE DETAIL TAB
   ========================================================== */
async function renderLineTab() {
  const body = document.getElementById("mapPanelBody");
  if (STATE.selectedRouteId && STATE.selectedRouteData) {
    renderRouteDetailPanel(false);
    return;
  }

  const cats = (STATE.meta?.categories || []);
  body.innerHTML = `
    <div class="search-box">
      <input type="text" class="search-input" id="lineSearchInput"
        placeholder="노선번호, 출발·도착지, 경유 정류장 검색 (예: 101, 함덕)"
        value="${escapeHtml(STATE.lineQuery)}" />
      <button class="search-clear ${STATE.lineQuery ? "visible" : ""}" id="lineSearchClear">✕</button>
    </div>
    <div class="chip-row" id="lineCatRow">
      <button class="pill ${!STATE.lineCat ? "active" : ""}" onclick="setLineCat('')">전체</button>
      ${cats.map((c) => `
        <button class="pill ${STATE.lineCat === c.category ? "active" : ""}" onclick="setLineCat('${c.category}')">
          <span class="pill-dot" style="background:${c.color}"></span>${c.category}
        </button>`).join("")}
    </div>
    <div id="lineSearchResults"><div class="empty-state">노선 불러오는 중...</div></div>
  `;

  const input = document.getElementById("lineSearchInput");
  const clearBtn = document.getElementById("lineSearchClear");
  let debounce;
  input.addEventListener("input", () => {
    STATE.lineQuery = input.value;
    clearBtn.classList.toggle("visible", !!input.value);
    clearTimeout(debounce);
    debounce = setTimeout(fetchLineResults, 180);
  });
  clearBtn.addEventListener("click", () => {
    STATE.lineQuery = "";
    input.value = "";
    clearBtn.classList.remove("visible");
    fetchLineResults();
  });

  fetchLineResults();
}

function setLineCat(cat) {
  STATE.lineCat = cat;
  renderLineTab();
}

async function fetchLineResults() {
  const box = document.getElementById("lineSearchResults");
  if (!box) return;
  try {
    const params = new URLSearchParams({
      q: STATE.lineQuery,
      category: STATE.lineCat,
      limit: "80",
    });
    const res = await apiGet(`/api/routes?${params}`);
    if (!res.items.length) {
      box.innerHTML = `<div class="empty-state"><div class="emoji">🔍</div>검색된 노선이 없습니다.</div>`;
      return;
    }
    box.innerHTML =
      `<div style="font-size:12px;color:var(--text-muted);margin-bottom:8px;">총 <strong>${res.total}</strong>개 노선 ${res.total > 80 ? "(상위 80개 표시)" : ""}</div>` +
      res.items.map((r) => renderRouteCardHtml(r, false)).join("");
  } catch (e) {
    box.innerHTML = `<div class="empty-state">노선 목록을 불러오지 못했습니다.</div>`;
  }
}

function renderRouteCardHtml(r, isFullPage = false) {
  const isFav = STATE.favRoutes.some((f) => f.id === r.id);
  const km = r.lenM ? `${(r.lenM / 1000).toFixed(1)}km` : "";
  return `
    <div class="card clickable" onclick="openRouteDetail('${r.id}', false)">
      <div class="route-item-top">
        <span class="bus-badge" style="background:${r.color}">${escapeHtml(r.name)}</span>
        <div class="route-item-info">
          <div class="route-item-title">
            <span class="tag">${escapeHtml(r.category)}</span>
            ${r.company ? `<span class="tag blue">${escapeHtml(r.company)}</span>` : ""}
          </div>
          <div class="route-item-course" title="${escapeHtml(r.orgtNm)} → ${escapeHtml(r.dstNm)}">
            ${escapeHtml(r.orgtNm || "기점")} → ${escapeHtml(r.dstNm || r.subNm || "종점")}
          </div>
          <div class="route-item-meta">
            <span>정류장 ${r.stationCnt || 0}개</span>
            ${km ? `<span>${km}</span>` : ""}
          </div>
        </div>
        <button class="icon-btn fav ${isFav ? "active" : ""}" onclick="event.stopPropagation();toggleFavRoute('${r.id}')" title="즐겨찾기">
          ${isFav ? "★" : "☆"}
        </button>
      </div>
      ${isFullPage ? `
        <div class="btn-row">
          <button class="icon-btn" onclick="event.stopPropagation();openRouteDetail('${r.id}', false)">🗺️ 노선·정류장</button>
          <button class="icon-btn primary" onclick="event.stopPropagation();openRouteDetail('${r.id}', true)">📡 실시간 위치</button>
          ${r.scheduleId ? `<button class="icon-btn" onclick="event.stopPropagation();openScheduleById('${r.scheduleId}')">🕒 시간표</button>` : ""}
        </div>
      ` : ""}
    </div>
  `;
}

async function openRouteDetail(routeId, realtimeMode = false) {
  switchView("map");
  STATE.mapTab = realtimeMode ? "realtime" : "line";
  document.querySelectorAll(".sub-tab").forEach((b) => b.classList.toggle("active", b.dataset.sub === STATE.mapTab));
  STATE.selectedRouteId = routeId;

  const body = document.getElementById("mapPanelBody");
  body.innerHTML = `<div class="empty-state">노선 상세 및 실시간 버스 정보를 불러오는 중...</div>`;

  try {
    const [detail, poly, rt] = await Promise.all([
      apiGet(`/api/routes/${routeId}`),
      apiGet(`/api/routes/${routeId}/polyline`),
      apiGet(`/api/routes/${routeId}/realtime`),
    ]);
    STATE.selectedRouteData = detail;
    STATE.realtimeData = rt;

    drawRouteOnMap(detail, poly, rt);
    renderRouteDetailPanel(realtimeMode);
    startRealtimePolling(routeId, realtimeMode);
    showToast(`${detail.route.name}번 · 현재 운행 버스 ${rt.count}대`);
  } catch (e) {
    body.innerHTML = `<div class="empty-state">노선 정보를 불러오지 못했습니다.</div>`;
  }
}

function drawRouteOnMap(detail, poly, rt) {
  routeLayer.clearLayers();
  busLayer.clearLayers();
  tripLayer.clearLayers();

  const color = detail.route.color || "#2563EB";
  const pts = poly?.points || [];
  if (pts.length >= 2) {
    const line = L.polyline(pts, {
      color,
      weight: 5,
      opacity: 0.88,
      lineJoin: "round",
    }).addTo(routeLayer);
    map.fitBounds(line.getBounds(), { padding: [36, 36] });
  }

  // Draw stop markers along the selected route
  (detail.stops || []).forEach((st, idx) => {
    const isEnd = idx === 0 || idx === detail.stops.length - 1;
    const cm = L.circleMarker([st.lat, st.lng], {
      radius: isEnd ? 7 : 4.5,
      color: isEnd ? "#0f172a" : color,
      weight: isEnd ? 3 : 2,
      fillColor: isEnd ? "#ff6b00" : "#ffffff",
      fillOpacity: 1,
    });
    cm.bindTooltip(`${idx + 1}. ${st.name}`, { direction: "top" });
    cm.on("click", () => openStationDetail(st.id, false));
    routeLayer.addLayer(cm);
  });

  drawLiveBusesOnMap(rt, detail.route);
}

function drawLiveBusesOnMap(rt, route) {
  busLayer.clearLayers();
  (rt?.buses || []).forEach((b) => {
    if (!b.lat || !b.lng) return;
    const low = b.lowPlate ? " ♿" : "";
    const shortPlate = (b.plateNo || "").slice(-4) || "운행중";
    const icon = L.divIcon({
      className: "",
      html: `<div class="bus-marker-pin" style="background:${route?.color || "#ff6b00"}">🚌 ${shortPlate}${low}</div>`,
      iconSize: [74, 24],
      iconAnchor: [37, 12],
    });
    const m = L.marker([b.lat, b.lng], { icon, zIndexOffset: 900 });
    m.bindPopup(`
      <strong>${escapeHtml(route?.name || "")}번 실시간 버스</strong><br/>
      차량번호: <b>${escapeHtml(b.plateNo || "정보없음")}</b>${b.lowPlate ? " (저상버스 ♿)" : ""}<br/>
      현재위치: ${escapeHtml(b.currStationNm)}<br/>
      <small>갱신: ${rt.updatedAt}</small>
    `);
    busLayer.addLayer(m);
  });
}

function renderRouteDetailPanel(isRealtimeFocus) {
  const body = document.getElementById("mapPanelBody");
  const d = STATE.selectedRouteData;
  const rt = STATE.realtimeData || { count: 0, buses: [], updatedAt: "--:--" };
  if (!d) return;

  const r = d.route;
  const isFav = STATE.favRoutes.some((f) => f.id === r.id);
  const busByStopId = {};
  (rt.buses || []).forEach((b) => {
    busByStopId[b.currStationId] = busByStopId[b.currStationId] || [];
    busByStopId[b.currStationId].push(b);
  });

  body.innerHTML = `
    <button class="back-btn" onclick="closeRouteDetail()">← 목록으로 돌아가기</button>

    <div class="detail-header">
      <div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <span class="bus-badge lg" style="background:${r.color}">${escapeHtml(r.name)}</span>
          <span class="tag">${escapeHtml(r.category)}</span>
          ${r.company ? `<span class="tag blue">${escapeHtml(r.company)}</span>` : ""}
        </div>
        <div style="font-weight:700;margin-top:8px;font-size:13.5px;">
          ${escapeHtml(r.orgtNm)} → ${escapeHtml(r.dstNm || r.subNm)}
        </div>
        <div style="font-size:12px;color:var(--text-muted);margin-top:2px;">
          정류장 ${d.stops.length}개 · 거리 ${(r.lenM / 1000).toFixed(1)}km
          ${r.companyPhone ? ` · <a href="tel:${r.companyPhone}" style="color:var(--ocean);text-decoration:none;">☏ ${r.companyPhone}</a>` : ""}
        </div>
      </div>
      <button class="icon-btn fav ${isFav ? "active" : ""}" onclick="toggleFavRoute('${r.id}')">${isFav ? "★" : "☆"}</button>
    </div>

    <div class="live-banner">
      ${rt.staticMode ? `
        <div class="live-banner-left">
          <span class="pulse-dot" style="background:#38bdf8"></span>
          <div>
            <strong>정적 웹 모드 (실시간 미연결)</strong>
            <div style="font-size:11px;opacity:0.85;">Google Apps Script 1분 연결로 무료 실시간 GPS 활성화</div>
          </div>
        </div>
        <div style="display:flex;gap:5px;flex-shrink:0;">
          <button class="icon-btn primary" style="padding:4px 8px;font-size:11px;" onclick="openGasModal()">⚡ 실시간 연결</button>
          <a class="icon-btn" style="padding:4px 8px;font-size:11px;text-decoration:none;" href="https://bus.jeju.go.kr/search/realTimeBusLocation" target="_blank" rel="noopener">공식↗</a>
        </div>
      ` : `
        <div class="live-banner-left">
          <span class="pulse-dot" style="background:${rt.count > 0 ? "#22c55e" : "#94a3b8"}"></span>
          <div>
            <strong>실시간 운행 ${rt.count}대</strong>
            <div style="font-size:11px;opacity:0.8;">${rt.updatedAt} 갱신 · ${STATE.realtimeAuto ? "15초 자동갱신 ON" : "자동갱신 OFF"}</div>
          </div>
        </div>
        <div style="display:flex;gap:5px;">
          <button class="icon-btn" style="padding:4px 8px;font-size:11px;" onclick="refreshRealtimeNow()">↻ 새로고침</button>
          <button class="icon-btn" style="padding:4px 8px;font-size:11px;" onclick="toggleRealtimeAuto()">${STATE.realtimeAuto ? "⏸" : "▶"}</button>
        </div>
      `}
    </div>

    ${d.siblings.length > 1 ? `
      <div style="font-size:11.5px;font-weight:700;color:var(--text-muted);margin-bottom:5px;">방면 · 세부노선 전환 (${d.siblings.length}개)</div>
      <div class="chip-row" style="margin-bottom:10px;">
        ${d.siblings.map((s) => {
          const shortDst = (s.dstNm || s.subNm || "").replace(/\(.*$/, "").trim().slice(0, 9);
          return `
          <button class="pill ${s.id === r.id ? "active" : ""}" onclick="openRouteDetail('${s.id}', ${isRealtimeFocus})" title="${escapeHtml(s.orgtNm)} → ${escapeHtml(s.dstNm)}">
            ${escapeHtml(s.name)}${shortDst ? ` (${escapeHtml(shortDst)})` : ""}
          </button>`;
        }).join("")}
      </div>
    ` : ""}

    <div class="btn-row" style="margin-top:0;margin-bottom:12px;">
      ${d.schedules.length ? `<button class="icon-btn primary" onclick="openScheduleById('${d.schedules[0].gscheduleId}')">🕒 시간표 바로보기</button>` : ""}
      <button class="icon-btn" onclick="toggleMobileMap(true)">🗺️ 지도에서 보기</button>
    </div>

    ${rt.buses.length ? `
      <div style="margin-bottom:12px;">
        <div style="font-size:12px;font-weight:700;color:var(--text-sub);margin-bottom:6px;">현재 운행 중인 버스 (클릭 시 지도 이동)</div>
        <div class="chip-row wrap" style="margin-bottom:0;">
          ${rt.buses.map((b) => `
            <button class="pill" style="border-color:#fdba74;background:#fff7ed;color:#c2410c;"
              onclick="focusBusOnMap(${b.lat}, ${b.lng}, '${escapeHtml(b.plateNo)}')">
              🚌 ${escapeHtml(b.plateNo || "차량")} · ${escapeHtml(b.currStationNm)} ${b.lowPlate ? "♿" : ""}
            </button>`).join("")}
        </div>
      </div>
    ` : ""}

    <div class="stop-timeline" style="--line-color:${r.color}">
      ${d.stops.map((st, idx) => {
        const busesHere = busByStopId[st.id] || [];
        return `
          <div class="stop-node ${busesHere.length ? "has-bus" : ""}" onclick="focusStopAndArrivals('${st.id}', ${st.lat}, ${st.lng})">
            <div class="stop-node-name">${idx + 1}. ${escapeHtml(st.name)}</div>
            <div class="stop-node-sub">
              ${st.mobiNum && st.mobiNum !== "0" ? `<span>정류소번호 ${st.mobiNum}</span>` : ""}
              <span>${st.dist ? `${(st.dist / 1000).toFixed(1)}km` : "기점"}</span>
            </div>
            ${busesHere.map((b) => `
              <div class="bus-chip-live">
                🚌 ${escapeHtml(b.plateNo || "운행중")} ${b.lowPlate ? "· 저상♿" : ""} (통과/정차)
              </div>`).join("")}
          </div>
        `;
      }).join("")}
    </div>
  `;
}

function closeRouteDetail() {
  stopRealtimePolling();
  STATE.selectedRouteId = null;
  STATE.selectedRouteData = null;
  routeLayer.clearLayers();
  busLayer.clearLayers();
  renderMapTab();
}

function focusBusOnMap(lat, lng, plate) {
  if (!lat || !lng) return;
  map.setView([lat, lng], 15);
  showToast(`🚌 ${plate} 위치로 이동`);
  if (window.innerWidth <= 900) toggleMobileMap(true);
}

function focusStopAndArrivals(stationId, lat, lng) {
  map.setView([lat, lng], 15);
  openStationDetail(stationId, false);
}

function startRealtimePolling(routeId, isRealtimeFocus) {
  stopRealtimePolling();
  if (!STATE.realtimeAuto) return;
  STATE.realtimeTimer = setInterval(async () => {
    if (STATE.selectedRouteId !== routeId) return;
    await refreshRealtimeNow(isRealtimeFocus);
  }, 15000);
}

function stopRealtimePolling() {
  if (STATE.realtimeTimer) {
    clearInterval(STATE.realtimeTimer);
    STATE.realtimeTimer = null;
  }
}

async function refreshRealtimeNow(isRealtimeFocus = false) {
  if (!STATE.selectedRouteId || !STATE.selectedRouteData) return;
  try {
    const rt = await apiGet(`/api/routes/${STATE.selectedRouteId}/realtime`);
    STATE.realtimeData = rt;
    drawLiveBusesOnMap(rt, STATE.selectedRouteData.route);
    if (STATE.mapTab === "line" || STATE.mapTab === "realtime") {
      renderRouteDetailPanel(isRealtimeFocus || STATE.mapTab === "realtime");
    }
  } catch (e) {
    // ignore transient errors
  }
}

function toggleRealtimeAuto() {
  STATE.realtimeAuto = !STATE.realtimeAuto;
  if (STATE.realtimeAuto && STATE.selectedRouteId) {
    startRealtimePolling(STATE.selectedRouteId, STATE.mapTab === "realtime");
  } else {
    stopRealtimePolling();
  }
  renderRouteDetailPanel(STATE.mapTab === "realtime");
}

/* ==========================================================
   2) REALTIME BUS TRACKER DEDICATED TAB
   ========================================================== */
async function renderRealtimeTab() {
  if (STATE.selectedRouteId && STATE.selectedRouteData) {
    renderRouteDetailPanel(true);
    return;
  }
  const body = document.getElementById("mapPanelBody");
  const popular = ["101", "102", "181", "182", "201", "202", "281", "360", "365", "600", "810"];
  body.innerHTML = `
    <div style="background:linear-gradient(135deg,#0f172a,#1e3a5f);color:#fff;padding:13px 14px;border-radius:14px;margin-bottom:12px;">
      <div style="display:flex;align-items:center;gap:8px;font-weight:800;font-size:14px;">
        <span class="pulse-dot"></span> 실시간 버스위치 추적 (공식 BIS GPS)
      </div>
      <div style="font-size:12px;opacity:0.85;margin-top:4px;">
        노선을 선택하면 지도 위 실시간 GPS 버스 위치와 차량번호·저상버스 여부가 15초마다 자동 갱신됩니다.
      </div>
    </div>

    <div class="search-box">
      <input type="text" class="search-input" id="rtSearchInput"
        placeholder="실시간 추적할 버스 노선 입력 (예: 101, 201, 360)" />
    </div>

    <div style="font-size:12px;font-weight:700;color:var(--text-muted);margin-bottom:6px;">주요 인기 노선 바로 추적</div>
    <div class="chip-row wrap" style="margin-bottom:12px;">
      ${popular.map((num) => `<button class="pill" onclick="quickSearchRealtime('${num}')">🚌 ${num}번</button>`).join("")}
    </div>

    <div id="rtSearchResults"></div>
  `;

  const input = document.getElementById("rtSearchInput");
  let deb;
  input.addEventListener("input", () => {
    clearTimeout(deb);
    deb = setTimeout(() => fetchRealtimeCandidates(input.value), 180);
  });
  fetchRealtimeCandidates("");
}

function quickSearchRealtime(num) {
  const input = document.getElementById("rtSearchInput");
  if (input) input.value = num;
  fetchRealtimeCandidates(num);
}

async function fetchRealtimeCandidates(q) {
  const box = document.getElementById("rtSearchResults");
  if (!box) return;
  try {
    const res = await apiGet(`/api/routes?q=${encodeURIComponent(q)}&limit=30`);
    box.innerHTML = res.items.map((r) => `
      <div class="card clickable" onclick="openRouteDetail('${r.id}', true)">
        <div class="route-item-top">
          <span class="bus-badge" style="background:${r.color}">${escapeHtml(r.name)}</span>
          <div class="route-item-info">
            <div class="route-item-title">${escapeHtml(r.orgtNm)} → ${escapeHtml(r.dstNm || r.subNm)}</div>
            <div class="route-item-meta"><span>${escapeHtml(r.category)}</span><span>정류장 ${r.stationCnt}개</span></div>
          </div>
          <span class="tag orange">📡 추적</span>
        </div>
      </div>
    `).join("");
  } catch (e) {
    box.innerHTML = `<div class="empty-state">노선 조회 실패</div>`;
  }
}

/* ==========================================================
   3) STATION SEARCH & LIVE ARRIVALS TAB
   ========================================================== */
async function renderStationTab() {
  if (STATE.selectedStationId) {
    openStationDetail(STATE.selectedStationId, true);
    return;
  }
  const body = document.getElementById("mapPanelBody");
  const quickHubs = ["제주국제공항", "제주버스터미널", "제주시청", "서귀포터미널", "함덕", "성산일출봉", "중문"];
  body.innerHTML = `
    <div class="search-box">
      <input type="text" class="search-input" id="stationSearchInput"
        placeholder="정류소명 또는 모바일 정류소번호 검색"
        value="${escapeHtml(STATE.stationQuery)}" />
      <button class="search-clear ${STATE.stationQuery ? "visible" : ""}" id="stationSearchClear">✕</button>
    </div>

    <div class="chip-row" style="margin-bottom:10px;">
      <button class="pill" style="border-color:var(--accent);color:var(--accent);" onclick="locateUser()">📍 내 주변</button>
      ${quickHubs.map((h) => `<button class="pill" onclick="quickStationSearch('${h}')">${h}</button>`).join("")}
    </div>

    <div id="stationSearchResults"><div class="empty-state">주요 정류소 불러오는 중...</div></div>
  `;

  const input = document.getElementById("stationSearchInput");
  const clearBtn = document.getElementById("stationSearchClear");
  let deb;
  input.addEventListener("input", () => {
    STATE.stationQuery = input.value;
    clearBtn.classList.toggle("visible", !!input.value);
    clearTimeout(deb);
    deb = setTimeout(fetchStationResults, 180);
  });
  clearBtn.addEventListener("click", () => {
    STATE.stationQuery = "";
    input.value = "";
    clearBtn.classList.remove("visible");
    fetchStationResults();
  });

  fetchStationResults();
}

function quickStationSearch(kw) {
  STATE.stationQuery = kw;
  const input = document.getElementById("stationSearchInput");
  if (input) input.value = kw;
  fetchStationResults();
}

async function fetchStationResults() {
  const box = document.getElementById("stationSearchResults");
  if (!box) return;
  try {
    const res = await apiGet(`/api/stations/search?q=${encodeURIComponent(STATE.stationQuery)}&limit=50`);
    const title = STATE.stationQuery ? `검색 결과 ${res.total}개` : "제주 주요 환승 정류소";
    renderStationListInto(box, res.items || [], title);
  } catch (e) {
    box.innerHTML = `<div class="empty-state">정류소 검색 오류</div>`;
  }
}

function renderStationListCustom(items, title) {
  const body = document.getElementById("mapPanelBody");
  body.innerHTML = `
    <button class="back-btn" onclick="STATE.selectedStationId=null;renderStationTab()">← 정류소 검색으로</button>
    <div id="stationSearchResults"></div>
  `;
  renderStationListInto(document.getElementById("stationSearchResults"), items, title);
}

function renderStationListInto(box, items, title) {
  if (!items.length) {
    box.innerHTML = `<div class="empty-state"><div class="emoji">🚏</div>일치하는 정류소가 없습니다.</div>`;
    return;
  }
  box.innerHTML =
    `<div style="font-size:12px;color:var(--text-muted);margin-bottom:8px;"><strong>${escapeHtml(title)}</strong></div>` +
    items.map((st) => {
      const isFav = STATE.favStations.some((f) => f.id === st.id);
      return `
        <div class="card clickable" onclick="openStationDetail('${st.id}', false)">
          <div class="route-item-top">
            <div style="width:36px;height:36px;border-radius:10px;background:var(--ocean-soft);color:var(--ocean);display:flex;align-items:center;justify-content:center;font-size:18px;flex-shrink:0;">🚏</div>
            <div class="route-item-info">
              <div class="route-item-title">${escapeHtml(st.name)}</div>
              <div class="route-item-meta">
                <span>${escapeHtml(st.gov || "제주")}</span>
                <span>경유 노선 ${st.routeCount || 0}개</span>
                ${st.mobiNum && st.mobiNum !== "0" ? `<span>#${st.mobiNum}</span>` : ""}
                ${st.distanceM !== undefined ? `<span class="tag orange">${st.distanceM}m</span>` : ""}
              </div>
            </div>
            <button class="icon-btn fav ${isFav ? "active" : ""}" onclick="event.stopPropagation();toggleFavStation('${st.id}', '${escapeHtml(st.name)}')">
              ${isFav ? "★" : "☆"}
            </button>
          </div>
        </div>
      `;
    }).join("");
}

async function openStationDetail(stationId, skipMapMove = false) {
  switchView("map");
  STATE.mapTab = "station";
  STATE.selectedStationId = stationId;
  document.querySelectorAll(".sub-tab").forEach((b) => b.classList.toggle("active", b.dataset.sub === "station"));

  const body = document.getElementById("mapPanelBody");
  body.innerHTML = `<div class="empty-state">정류소 실시간 도착 정보를 조회하고 있습니다...</div>`;

  await loadStationArrivalsView(stationId, !skipMapMove);
  stopStationPolling();
  STATE.stationArrivalsTimer = setInterval(() => {
    if (STATE.mapTab === "station" && STATE.selectedStationId === stationId) {
      loadStationArrivalsView(stationId, false);
    }
  }, 15000);
}

function stopStationPolling() {
  if (STATE.stationArrivalsTimer) {
    clearInterval(STATE.stationArrivalsTimer);
    STATE.stationArrivalsTimer = null;
  }
}

async function loadStationArrivalsView(stationId, moveMap) {
  const body = document.getElementById("mapPanelBody");
  try {
    const data = await apiGet(`/api/stations/${stationId}/arrivals`);
    const st = data.station;
    if (moveMap && st.lat && st.lng) {
      map.setView([st.lat, st.lng], 15);
    }

    const isFav = STATE.favStations.some((f) => f.id === st.id);
    const liveCount = data.arrivals.filter((a) => a.hasEta).length;

    body.innerHTML = `
      <button class="back-btn" onclick="STATE.selectedStationId=null;stopStationPolling();renderStationTab()">← 정류소 목록</button>

      <div class="detail-header">
        <div>
          <div style="font-size:17px;font-weight:800;">🚏 ${escapeHtml(st.name)}</div>
          <div style="font-size:12px;color:var(--text-muted);margin-top:3px;">
            ${escapeHtml(st.gov || "제주")} ${st.mobiNum && st.mobiNum !== "0" ? `· 정류소번호 ${st.mobiNum}` : ""} · 경유 노선 ${data.arrivals.length}개
          </div>
        </div>
        <button class="icon-btn fav ${isFav ? "active" : ""}" onclick="toggleFavStation('${st.id}', '${escapeHtml(st.name)}')">${isFav ? "★" : "☆"}</button>
      </div>

      <div class="btn-row" style="margin-top:0;margin-bottom:12px;">
        <button class="icon-btn" onclick="setTripPoint('from', '${st.id}', '${escapeHtml(st.name)}', ${st.lat}, ${st.lng})">🟢 출발지 설정</button>
        <button class="icon-btn" onclick="setTripPoint('to', '${st.id}', '${escapeHtml(st.name)}', ${st.lat}, ${st.lng})">🔴 도착지 설정</button>
        <button class="icon-btn" onclick="loadStationArrivalsView('${st.id}', false)">↻ 새로고침</button>
      </div>

      <div class="live-banner">
        ${data.staticMode ? `
          <div class="live-banner-left">
            <span class="pulse-dot" style="background:#38bdf8"></span>
            <div>
              <strong>경유 노선 ${data.arrivals.length}개 (실시간 미연결)</strong>
              <div style="font-size:11px;opacity:0.85;">Google Apps Script 연결 시 실시간 도착예정 표시</div>
            </div>
          </div>
          <button class="icon-btn primary" style="padding:4px 8px;font-size:11px;flex-shrink:0;" onclick="openGasModal()">⚡ 연결</button>
        ` : `
          <div class="live-banner-left">
            <span class="pulse-dot" style="background:${liveCount > 0 ? "#22c55e" : "#94a3b8"}"></span>
            <div>
              <strong>도착 예정 버스 ${liveCount}대</strong>
              <div style="font-size:11px;opacity:0.8;">${data.updatedAt} 기준 · 15초마다 자동 갱신</div>
            </div>
          </div>
        `}
      </div>

      ${data.arrivals.length ? data.arrivals.map((a) => `
        <div class="arrival-card" onclick="openRouteDetail('${a.routeId}', true)">
          <div style="display:flex;align-items:center;gap:10px;min-width:0;">
            <span class="bus-badge" style="background:${a.color}">${escapeHtml(a.routeNm)}</span>
            <div style="min-width:0;">
              <div style="font-weight:700;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                ${escapeHtml(a.dstNm || "방면")} 방면 ${a.lowPlate ? '<span class="tag green">저상♿</span>' : ""}
              </div>
              <div style="font-size:11.5px;color:var(--text-muted);">
                ${a.currStationNm ? `현재: ${escapeHtml(a.currStationNm)}` : escapeHtml(a.category)}
              </div>
            </div>
          </div>
          <div class="arrival-eta">
            ${a.hasEta
              ? `<div class="eta-min ${a.predictMin <= 5 ? "" : "soon"}">${a.predictMin > 0 ? `${a.predictMin}분 후` : "곧 도착"}</div>
                 <div class="eta-sub">${a.remainStation > 0 ? `${a.remainStation}정류장 전` : "진입 중"}</div>`
              : `<div class="eta-min none">도착 정보 대기</div>
                 <div class="eta-sub">실시간 위치 보기 →</div>`
            }
          </div>
        </div>
      `).join("") : `<div class="empty-state">경유 노선 정보가 없습니다.</div>`}
    `;
  } catch (e) {
    body.innerHTML = `<div class="empty-state">도착 정보를 불러오지 못했습니다.</div>`;
  }
}

/* ==========================================================
   4) ORIGIN-DESTINATION TRIP PATHFINDER TAB
   ========================================================== */
function setTripPoint(which, id, name, lat, lng) {
  const st = { id, name, lat, lng };
  if (which === "from") STATE.tripFrom = st;
  else STATE.tripTo = st;
  switchMapTab("trip");
  if (STATE.tripFrom && STATE.tripTo) runTripSearch();
}

function renderTripTab() {
  const body = document.getElementById("mapPanelBody");
  body.innerHTML = `
    <div class="trip-form">
      <div class="trip-input-row">
        <span class="trip-dot origin"></span>
        <input type="text" class="search-input" id="tripFromInput" placeholder="출발 정류소 검색 (예: 제주국제공항)"
          value="${escapeHtml(STATE.tripFrom?.name || "")}" />
        <button class="icon-btn" onclick="startTripMapPick('from')" title="지도에서 선택">📍</button>
      </div>
      <div class="trip-input-row">
        <span class="trip-dot dest"></span>
        <input type="text" class="search-input" id="tripToInput" placeholder="도착 정류소 검색 (예: 성산일출봉)"
          value="${escapeHtml(STATE.tripTo?.name || "")}" />
        <button class="icon-btn" onclick="startTripMapPick('to')" title="지도에서 선택">📍</button>
      </div>
      <div class="btn-row" style="margin-top:8px;">
        <button class="icon-btn primary" style="flex:1;justify-content:center;" onclick="runTripSearch()">🧭 최적 버스경로 검색</button>
        <button class="icon-btn" onclick="swapTripPoints()" title="출발·도착 바꾸기">⇅ 전환</button>
      </div>
    </div>

    ${STATE.tripPickMode ? `
      <div class="card" style="background:#fff7ed;border-color:#fdba74;font-size:12.5px;">
        📍 <strong>지도 위 원하는 위치나 정류소</strong>를 클릭하면 ${STATE.tripPickMode === "from" ? "출발지" : "도착지"}로 설정됩니다.
      </div>
    ` : ""}

    <div id="tripSuggestBox"></div>

    <div style="font-size:12px;font-weight:700;color:var(--text-muted);margin-bottom:6px;">제주 인기 구간 빠른 검색</div>
    <div class="chip-row wrap" style="margin-bottom:12px;">
      <button class="pill" onclick="runTripPreset('제주국제공항', '성산일출봉')">✈️ 공항 → 성산일출봉</button>
      <button class="pill" onclick="runTripPreset('제주국제공항', '중문관광단지')">✈️ 공항 → 중문관광단지</button>
      <button class="pill" onclick="runTripPreset('제주시청', '함덕해수욕장')">🏖️ 제주시청 → 함덕</button>
      <button class="pill" onclick="runTripPreset('제주버스터미널', '서귀포중앙로터리')">🚌 터미널 → 서귀포</button>
    </div>

    <div id="tripResultsBox"></div>
  `;

  bindTripAutocomplete("tripFromInput", "from");
  bindTripAutocomplete("tripToInput", "to");

  if (STATE.tripResults) {
    renderTripResults();
  }
}

function startTripMapPick(which) {
  STATE.tripPickMode = which;
  renderTripTab();
  showToast(`지도에서 ${which === "from" ? "출발지" : "도착지"}를 클릭하세요.`);
  if (window.innerWidth <= 900) toggleMobileMap(true);
}

function swapTripPoints() {
  const tmp = STATE.tripFrom;
  STATE.tripFrom = STATE.tripTo;
  STATE.tripTo = tmp;
  renderTripTab();
  if (STATE.tripFrom && STATE.tripTo) runTripSearch();
}

function bindTripAutocomplete(inputId, which) {
  const input = document.getElementById(inputId);
  const suggestBox = document.getElementById("tripSuggestBox");
  if (!input || !suggestBox) return;
  let deb;
  input.addEventListener("input", () => {
    clearTimeout(deb);
    const q = input.value.trim();
    if (!q) {
      suggestBox.innerHTML = "";
      return;
    }
    deb = setTimeout(async () => {
      try {
        const res = await apiGet(`/api/stations/search?q=${encodeURIComponent(q)}&limit=8`);
        if (!res.items.length) {
          suggestBox.innerHTML = "";
          return;
        }
        suggestBox.innerHTML = `<div class="trip-suggest">${res.items.map((st) => `
          <div class="trip-suggest-item" data-id="${st.id}">
            <strong>${escapeHtml(st.name)}</strong>
            <span style="font-size:11px;color:var(--text-muted);margin-left:6px;">${escapeHtml(st.gov || "")} · 노선 ${st.routeCount}개</span>
          </div>
        `).join("")}</div>`;
        suggestBox.querySelectorAll(".trip-suggest-item").forEach((el, i) => {
          el.addEventListener("click", () => {
            const picked = res.items[i];
            if (which === "from") STATE.tripFrom = picked;
            else STATE.tripTo = picked;
            suggestBox.innerHTML = "";
            renderTripTab();
            if (STATE.tripFrom && STATE.tripTo) runTripSearch();
          });
        });
      } catch (e) {}
    }, 180);
  });
}

async function runTripPreset(fromKw, toKw) {
  const box = document.getElementById("tripResultsBox");
  if (box) box.innerHTML = `<div class="empty-state">인기 구간 경로 탐색 중...</div>`;
  try {
    const [r1, r2] = await Promise.all([
      apiGet(`/api/stations/search?q=${encodeURIComponent(fromKw)}&limit=1`),
      apiGet(`/api/stations/search?q=${encodeURIComponent(toKw)}&limit=1`),
    ]);
    if (r1.items[0] && r2.items[0]) {
      STATE.tripFrom = r1.items[0];
      STATE.tripTo = r2.items[0];
      renderTripTab();
      await runTripSearch();
    }
  } catch (e) {
    showToast("프리셋 검색 실패");
  }
}

async function runTripSearch() {
  const box = document.getElementById("tripResultsBox");
  if (!STATE.tripFrom || !STATE.tripTo) {
    // Try resolving raw text inputs if user typed without clicking suggestion
    const fq = document.getElementById("tripFromInput")?.value.trim();
    const tq = document.getElementById("tripToInput")?.value.trim();
    if (fq && tq) {
      await runTripPreset(fq, tq);
      return;
    }
    showToast("출발지와 도착지 정류소를 모두 선택해 주세요.");
    return;
  }

  if (box) box.innerHTML = `<div class="empty-state">제주 전체 노선망에서 최적 직통·환승 경로를 계산 중...</div>`;
  try {
    const data = await apiGet(`/api/trip/search?fromId=${STATE.tripFrom.id}&toId=${STATE.tripTo.id}`);
    STATE.tripResults = data;
    STATE.tripSelectedIdx = null;
    renderTripResults();
    const all = [...(data.direct || []), ...(data.transfers || [])];
    if (all.length > 0) {
      selectTripOption(0);
    }
  } catch (e) {
    if (box) box.innerHTML = `<div class="empty-state">경로 탐색 중 오류가 발생했습니다.</div>`;
  }
}

function renderTripResults() {
  const box = document.getElementById("tripResultsBox");
  if (!box || !STATE.tripResults) return;
  const all = [...(STATE.tripResults.direct || []), ...(STATE.tripResults.transfers || [])];
  if (!all.length) {
    box.innerHTML = `<div class="empty-state"><div class="emoji">🧭</div>직통 또는 1회 환승 경로를 찾지 못했습니다.<br/>가까운 주요 정류소로 다시 검색해 보세요.</div>`;
    return;
  }

  box.innerHTML = all.map((opt, idx) => `
    <div class="trip-card ${STATE.tripSelectedIdx === idx ? "active" : ""}" onclick="selectTripOption(${idx})">
      <div class="trip-summary-bar">
        <div>
          <span class="trip-time">약 ${opt.totalMin}분</span>
          <span class="tag ${opt.transfers === 0 ? "green" : "orange"}" style="margin-left:6px;">
            ${opt.transfers === 0 ? "직통" : `환승 1회 (${escapeHtml(opt.transferStation)})`}
          </span>
        </div>
        <span style="font-size:12.5px;font-weight:700;color:var(--text-sub);">카드 ${opt.fare.toLocaleString()}원</span>
      </div>
      <div style="font-size:11.5px;color:var(--text-muted);margin-bottom:6px;">
        도보 총 ${opt.walkM}m · 클릭 시 지도에 경로 표시
      </div>
      ${opt.legs.map((leg) => `
        <div class="trip-leg">
          <span class="bus-badge sm" style="background:${leg.color}">${escapeHtml(leg.routeNm)}</span>
          <div style="flex:1;min-width:0;">
            <div><strong>${escapeHtml(leg.fromStation.name)}</strong> → <strong>${escapeHtml(leg.toStation.name)}</strong></div>
            <div style="font-size:11px;color:var(--text-muted);">${leg.stopCount}개 정류장 · 약 ${leg.estMin}분</div>
          </div>
          <button class="icon-btn" style="padding:3px 7px;font-size:11px;"
            onclick="event.stopPropagation();openRouteDetail('${leg.routeId}', true)">📡 실시간</button>
        </div>
      `).join("")}
    </div>
  `).join("");
}

function selectTripOption(idx) {
  const all = [...(STATE.tripResults?.direct || []), ...(STATE.tripResults?.transfers || [])];
  const opt = all[idx];
  if (!opt) return;
  STATE.tripSelectedIdx = idx;
  renderTripResults();

  routeLayer.clearLayers();
  busLayer.clearLayers();
  tripLayer.clearLayers();

  const bounds = [];
  opt.legs.forEach((leg, li) => {
    if (leg.coords && leg.coords.length >= 2) {
      L.polyline(leg.coords, {
        color: leg.color || "#2563EB",
        weight: 6,
        opacity: 0.9,
        dashArray: li === 1 ? "8, 6" : null,
      }).addTo(tripLayer);
      leg.coords.forEach((c) => bounds.push(c));
    }
    if (li === 0) {
      L.circleMarker([leg.fromStation.lat, leg.fromStation.lng], {
        radius: 9, color: "#fff", weight: 3, fillColor: "#16a34a", fillOpacity: 1,
      }).bindTooltip(`출발: ${leg.fromStation.name}`, { permanent: true, direction: "top" }).addTo(tripLayer);
    }
    if (opt.legs.length > 1 && li === 0) {
      L.circleMarker([leg.toStation.lat, leg.toStation.lng], {
        radius: 8, color: "#fff", weight: 3, fillColor: "#ff6b00", fillOpacity: 1,
      }).bindTooltip(`환승: ${leg.toStation.name}`, { permanent: true, direction: "right" }).addTo(tripLayer);
    }
    if (li === opt.legs.length - 1) {
      L.circleMarker([leg.toStation.lat, leg.toStation.lng], {
        radius: 9, color: "#fff", weight: 3, fillColor: "#e53935", fillOpacity: 1,
      }).bindTooltip(`도착: ${leg.toStation.name}`, { permanent: true, direction: "top" }).addTo(tripLayer);
    }
  });

  if (bounds.length >= 2) {
    map.fitBounds(bounds, { padding: [44, 44] });
  }
  showToast(`경로 표시: 약 ${opt.totalMin}분 (${opt.transfers === 0 ? "직통" : "1회 환승"})`);
}

/* ==========================================================
   5) FULL ROUTES & DIGITAL BOOKLET VIEW
   ========================================================== */
function setRoutesMode(mode) {
  STATE.routesMode = mode;
  document.querySelectorAll("[data-rmode]").forEach((b) => b.classList.toggle("active", b.dataset.rmode === mode));
  renderRoutesPage();
}

async function renderRoutesPage() {
  const statsBox = document.getElementById("routesHeroStats");
  if (statsBox && STATE.meta) {
    statsBox.innerHTML = `
      <div class="stat-badge"><strong>${STATE.meta.routeCount}</strong><span>운행 노선</span></div>
      <div class="stat-badge"><strong>${STATE.meta.stationCount.toLocaleString()}</strong><span>정류장</span></div>
      <div class="stat-badge"><strong>${STATE.meta.scheduleGroupCount}</strong><span>웹 시간표</span></div>
    `;
  }

  const container = document.getElementById("routesPageContent");
  if (!container) return;

  if (STATE.routesMode === "bis") {
    const cats = STATE.meta?.categories || [];
    container.innerHTML = `
      <div class="search-box" style="max-width:520px;">
        <input type="text" class="search-input" id="fullRouteSearch"
          placeholder="노선번호, 출발지, 도착지, 경유지 검색 (예: 101, 애월, 성산, 공항)"
          value="${escapeHtml(STATE.routesQuery)}" />
      </div>
      <div class="chip-row wrap" style="margin-bottom:14px;">
        <button class="pill ${!STATE.routesCat ? "active" : ""}" onclick="STATE.routesCat='';renderRoutesPage()">전체 (${STATE.meta?.routeCount || 0})</button>
        ${cats.map((c) => `
          <button class="pill ${STATE.routesCat === c.category ? "active" : ""}" onclick="STATE.routesCat='${c.category}';renderRoutesPage()">
            <span class="pill-dot" style="background:${c.color}"></span>${c.category} (${c.count})
          </button>`).join("")}
      </div>
      <div class="grid-cards" id="fullRoutesGrid"><div class="empty-state">노선 목록 불러오는 중...</div></div>
    `;

    const input = document.getElementById("fullRouteSearch");
    let deb;
    input.addEventListener("input", () => {
      STATE.routesQuery = input.value;
      clearTimeout(deb);
      deb = setTimeout(fetchFullRoutesGrid, 180);
    });
    fetchFullRoutesGrid();
  } else if (STATE.routesMode === "booklet") {
    renderBookletSections(container);
  } else {
    renderFareGuide(container);
  }
}

async function fetchFullRoutesGrid() {
  const grid = document.getElementById("fullRoutesGrid");
  if (!grid) return;
  try {
    const params = new URLSearchParams({
      q: STATE.routesQuery,
      category: STATE.routesCat,
      limit: "180",
    });
    const res = await apiGet(`/api/routes?${params}`);
    if (!res.items.length) {
      grid.innerHTML = `<div class="empty-state">일치하는 노선이 없습니다.</div>`;
      return;
    }
    grid.innerHTML = res.items.map((r) => renderRouteCardHtml(r, true)).join("");
  } catch (e) {
    grid.innerHTML = `<div class="empty-state">불러오기 실패</div>`;
  }
}

function renderBookletSections(container) {
  const sections = STATE.guide?.routeSections || [];
  container.innerHTML = `
    <div class="card" style="margin-bottom:14px;">
      <div style="font-weight:800;font-size:15px;margin-bottom:8px;">🎨 제주버스 앞자리 노선 색상 분류</div>
      <div class="chip-row wrap" style="margin-bottom:0;">
        <span class="bus-badge sm" style="background:#E53935">1XX 급행버스</span>
        <span class="bus-badge sm" style="background:#1E88E5">2XX 일반간선</span>
        <span class="bus-badge sm" style="background:#2563EB">3XX 제주간선</span>
        <span class="bus-badge sm" style="background:#16A34A">4XX 제주지선</span>
        <span class="bus-badge sm" style="background:#0284C7">5XX 서귀포간선</span>
        <span class="bus-badge sm" style="background:#22C55E">6XX 서귀포지선</span>
        <span class="bus-badge sm" style="background:#15803D">7XX 읍면지선</span>
        <span class="bus-badge sm" style="background:#EA580C">810·820 관광지순환</span>
        <span class="bus-badge sm" style="background:#D97706">600·800 공항리무진</span>
        <span class="bus-badge sm" style="background:#7C3AED">3000·5000 심야버스</span>
      </div>
    </div>

    ${sections.map((sec) => `
      <div class="card" style="margin-bottom:14px;">
        <div style="font-weight:800;font-size:15px;margin-bottom:10px;">${escapeHtml(sec.title)} (${sec.routes.length}개)</div>
        <div class="table-scroll">
          <table class="data-table">
            <thead>
              <tr>
                <th style="text-align:left;">노선번호</th>
                <th style="text-align:left;">운행 구간 (출발지 ↔ 도착지)</th>
                <th style="text-align:left;">비고</th>
                <th>바로가기</th>
              </tr>
            </thead>
            <tbody>
              ${sec.routes.map((row) => {
                const tok = (row.routeNo.match(/\d{2,4}(?:-\d+)?/) || [""])[0];
                return `
                  <tr>
                    <td style="text-align:left;font-weight:800;">${escapeHtml(row.routeNo)}</td>
                    <td style="text-align:left;white-space:normal;min-width:220px;">${escapeHtml(row.course)}</td>
                    <td style="text-align:left;white-space:normal;color:var(--text-muted);">${escapeHtml(row.note)}</td>
                    <td>
                      ${tok ? `<button class="icon-btn" style="padding:3px 8px;font-size:11.5px;" onclick="jumpToRouteByNum('${tok}')">지도·실시간</button>` : ""}
                    </td>
                  </tr>
                `;
              }).join("")}
            </tbody>
          </table>
        </div>
      </div>
    `).join("")}
  `;
}

function renderFareGuide(container) {
  container.innerHTML = `
    <div class="fare-grid">
      <div class="card">
        <h3 style="margin:0 0 10px;font-size:16px;">💳 제주버스 기본 이용요금</h3>
        <div class="table-scroll">
          <table class="data-table">
            <thead>
              <tr><th>유형</th><th>일반 (카드/현금)</th><th>청소년</th><th>어린이</th></tr>
            </thead>
            <tbody>
              <tr><td><strong>간·지선 / 관광순환</strong></td><td>1,150 / 1,200원</td><td>850 / 900원</td><td>350 / 400원</td></tr>
              <tr><td><strong>급행버스 (20km 기본)</strong></td><td>2,000 / 3,000원</td><td>1,600 / 2,400원</td><td>1,000 / 1,500원</td></tr>
              <tr><td><strong>급행버스 (최대 40km↑)</strong></td><td>3,000 / 3,000원</td><td>2,400 / 2,400원</td><td>1,500 / 1,500원</td></tr>
              <tr><td><strong>마을버스 (동복리)</strong></td><td>950 / 1,000원</td><td>750 / 800원</td><td>350 / 400원</td></tr>
              <tr><td><strong>마을버스 (추자/우도)</strong></td><td>950 / 1,000원</td><td>550 / 600원</td><td>350 / 400원</td></tr>
              <tr><td><strong>공항리무진 (600/800)</strong></td><td colspan="3">구간별 1,300원 ~ 5,500원 (일반 기준)</td></tr>
            </tbody>
          </table>
        </div>
        <div class="btn-row">
          <a class="icon-btn" href="https://bus.jeju.go.kr/publicTrafficInformation/download/fast/fee" target="_blank" style="text-decoration:none;">급행 요금표</a>
          <a class="icon-btn" href="https://bus.jeju.go.kr/publicTrafficInformation/download/600/fee" target="_blank" style="text-decoration:none;">600번 요금표</a>
          <a class="icon-btn" href="https://bus.jeju.go.kr/publicTrafficInformation/download/800/fee" target="_blank" style="text-decoration:none;">800번 요금표</a>
        </div>
      </div>

      <div class="card">
        <h3 style="margin:0 0 10px;font-size:16px;">🔄 교통카드 환승할인 핵심규칙</h3>
        <ul style="padding-left:18px;margin:0;color:var(--text-sub);line-height:1.7;">
          <li><strong>하차 태그 후 40분 이내, 최대 2회</strong> 무료·차액 환승 적용</li>
          <li>간·지선 ↔ 간·지선 환승: <strong>무료 (1,150원 할인)</strong></li>
          <li>간·지선 → 급행/리무진 환승: <strong>차액 850원만 결제</strong></li>
          <li>급행/리무진 ↔ 급행/리무진: 성인 1,150원 할인 (추가 거리요금 별도)</li>
          <li>동일 노선번호 왕복 환승 불가 (읍면지선 702-1/-2, 관광순환 810-1/-2 등 주번호 동일 시 환승 불가)</li>
        </ul>
      </div>

      <div class="card">
        <h3 style="margin:0 0 10px;font-size:16px;">🪪 제주 교통복지카드 100% 면제 대상</h3>
        <ul style="padding-left:18px;margin:0;color:var(--text-sub);line-height:1.7;">
          <li><strong>어르신</strong>: 제주도 주민등록 만 65세 이상</li>
          <li><strong>어린이</strong>: 제주도 주민등록 만 6세 ~ 만 12세</li>
          <li><strong>장애인</strong>: 심한 장애인(보호자 1인 포함) / 심하지 않은 장애인(본인)</li>
          <li><strong>국가유공자·5·18민주유공자·독립유공자·참전유공자</strong></li>
          <li>적용노선: 간선·지선·관광지순환·마을버스 (급행·리무진 제외)</li>
        </ul>
      </div>
    </div>
  `;
}

/* ==========================================================
   6) SMART NO-EXCEL TIMETABLE VIEWER
   ========================================================== */
function renderTimetableCategoryChips() {
  const row = document.getElementById("ttCategoryChips");
  if (!row) return;
  row.innerHTML = GROUTE_TABS.map((t) => `
    <button class="pill ${STATE.ttCat === t.code ? "active" : ""}" onclick="setTimetableCat('${t.code}')">
      <span class="pill-dot" style="background:${t.color}"></span>${t.label}
    </button>
  `).join("");
}

function setTimetableCat(code) {
  STATE.ttCat = code;
  renderTimetableCategoryChips();
  renderTimetableSidebar();
}

function renderTimetableSidebar() {
  const listEl = document.getElementById("ttRouteList");
  if (!listEl) return;
  const q = (document.getElementById("ttSearchInput")?.value || "").trim().toLowerCase();
  const filtered = STATE.schedules.filter((sg) => {
    if (STATE.ttCat && sg.grouteType !== STATE.ttCat) return false;
    if (q && !sg.name.toLowerCase().includes(q) && !sg.category.toLowerCase().includes(q)) return false;
    return true;
  });

  if (!filtered.length) {
    listEl.innerHTML = `<div style="grid-column:1/-1;text-align:center;padding:20px;color:var(--text-muted);">검색된 시간표가 없습니다.</div>`;
    return;
  }

  listEl.innerHTML = filtered.map((sg) => `
    <button class="tt-route-btn ${STATE.ttSelectedId === sg.gscheduleId ? "active" : ""}"
      onclick="loadTimetable('${sg.gscheduleId}')" title="${escapeHtml(sg.name)} (${escapeHtml(sg.category)})">
      <span class="pill-dot" style="background:${sg.color};flex-shrink:0;"></span>
      <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(sg.name)}</span>
    </button>
  `).join("");
}

async function openScheduleById(gscheduleId) {
  switchView("timetable");
  await loadTimetable(gscheduleId);
}

async function loadTimetable(gscheduleId, forceRefresh = false) {
  STATE.ttSelectedId = gscheduleId;
  STATE.ttSheetIdx = 0;
  STATE.ttSelectedStopCol = null;
  renderTimetableSidebar();

  const viewer = document.getElementById("ttViewer");
  viewer.innerHTML = `<div class="empty-state"><div class="emoji">⏳</div>공식 시간표 엑셀을 웹 화면으로 자동 변환하고 있습니다...</div>`;

  try {
    const data = await apiGet(`/api/schedules/${gscheduleId}${forceRefresh ? "?refresh=true" : ""}`);
    STATE.ttData = data;
    renderTimetableContent();
  } catch (e) {
    viewer.innerHTML = `<div class="empty-state"><div class="emoji">⚠️</div>${escapeHtml(e.message)}</div>`;
  }
}

function renderTimetableContent() {
  const viewer = document.getElementById("ttViewer");
  const d = STATE.ttData;
  if (!viewer || !d) return;

  const sheet = d.sheets[STATE.ttSheetIdx] || d.sheets[0];
  if (!sheet) {
    viewer.innerHTML = `<div class="empty-state">표시할 시간표 시트가 없습니다.</div>`;
    return;
  }

  const nowMin = getCurrentMinutes();
  const primaryTable = sheet.tables[0];
  const stopCols = primaryTable ? primaryTable.timeCols : [];
  if (STATE.ttSelectedStopCol === null || !stopCols.includes(STATE.ttSelectedStopCol)) {
    STATE.ttSelectedStopCol = stopCols.length ? stopCols[0] : 0;
  }

  // Compute next departure for selected stop column
  let nextInfoHtml = "";
  if (primaryTable && stopCols.length) {
    const colIdx = STATE.ttSelectedStopCol;
    const stopName = primaryTable.headers[colIdx] || "출발";
    const times = primaryTable.rows
      .map((r, ri) => ({ time: r[colIdx], rowIdx: ri, min: parseTimeToMin(r[colIdx]) }))
      .filter((x) => x.min !== null);
    const nextItem = times.find((x) => x.min >= nowMin);
    if (nextItem) {
      const diff = nextItem.min - nowMin;
      const diffTxt = diff === 0 ? "곧 출발" : diff >= 60 ? `${Math.floor(diff / 60)}시간 ${diff % 60}분 후` : `${diff}분 후 출발`;
      nextInfoHtml = `
        <div class="next-bus-box">
          <div>
            <div style="font-size:12px;font-weight:700;color:var(--accent-dark);">📍 ${escapeHtml(stopName)} 기준 다음 출발 버스</div>
            <div class="next-bus-time">${nextItem.time} <span style="font-size:14px;font-weight:700;">(${diffTxt})</span></div>
          </div>
          <div style="font-size:12px;color:var(--text-sub);text-align:right;">
            <div>첫차 <strong>${times[0]?.time || "-"}</strong> · 막차 <strong>${times[times.length - 1]?.time || "-"}</strong></div>
            <div>일 총 <strong>${times.length}회</strong> 운행</div>
          </div>
        </div>
      `;
    } else if (times.length) {
      nextInfoHtml = `
        <div class="next-bus-box" style="background:#f1f5f9;border-color:#cbd5e1;">
          <div>
            <div style="font-size:12px;font-weight:700;color:var(--text-sub);">📍 ${escapeHtml(stopName)} 기준 오늘 운행 종료</div>
            <div style="font-size:16px;font-weight:800;">내일 첫차 ${times[0].time} 출발</div>
          </div>
          <div style="font-size:12px;color:var(--text-muted);">막차 ${times[times.length - 1].time} · 일 ${times.length}회</div>
        </div>
      `;
    }
  }

  viewer.innerHTML = `
    <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:12px;">
      <div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <span class="bus-badge lg" style="background:${d.color}">${escapeHtml(d.name)}</span>
          <span class="tag">${escapeHtml(d.category)}</span>
          ${sheet.effectiveDate ? `<span class="tag blue">${escapeHtml(sheet.effectiveDate)}</span>` : ""}
        </div>
        <div style="font-weight:700;margin-top:8px;font-size:14px;">${escapeHtml(sheet.direction)}</div>
        ${sheet.summaryInfo ? `<div style="font-size:12.5px;color:var(--text-sub);margin-top:3px;">${escapeHtml(sheet.summaryInfo)}</div>` : ""}
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;">
        ${d.matchingRoutes?.length ? `<button class="icon-btn primary" onclick="openRouteDetail('${d.matchingRoutes[0].id}', true)">📡 실시간 버스위치</button>` : ""}
        <a class="icon-btn" href="${d.excelUrl}" target="_blank" rel="noopener" style="text-decoration:none;">📥 원본 엑셀</a>
        <button class="icon-btn" onclick="loadTimetable('${d.gscheduleId}', true)" title="최신 시간표 다시 불러오기">↻</button>
      </div>
    </div>

    ${sheet.courseStops ? `
      <details style="background:var(--surface-soft);border:1px solid var(--border);border-radius:10px;padding:9px 12px;margin-bottom:12px;">
        <summary style="cursor:pointer;font-weight:700;font-size:12.5px;color:var(--text-sub);">🚏 전체 주요 경유 정류장 펼치기</summary>
        <div style="font-size:12.5px;color:var(--text);margin-top:6px;line-height:1.6;">${escapeHtml(sheet.courseStops)}</div>
      </details>
    ` : ""}

    <!-- Direction / Day Sheet Tabs -->
    <div class="chip-row wrap" style="margin-bottom:12px;">
      ${d.sheets.map((sh, idx) => `
        <button class="pill ${idx === STATE.ttSheetIdx ? "active" : ""}" onclick="STATE.ttSheetIdx=${idx};STATE.ttSelectedStopCol=null;renderTimetableContent()">
          ${escapeHtml(sh.sheetName)}
        </button>
      `).join("")}
    </div>

    ${nextInfoHtml}

    <!-- View Mode Switch -->
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
      <div class="chip-row wrap" style="margin:0;">
        <button class="pill ${STATE.ttViewMode === "stop" ? "active" : ""}" onclick="STATE.ttViewMode='stop';renderTimetableContent()">📱 정류장별 빠른보기</button>
        <button class="pill ${STATE.ttViewMode === "table" ? "active" : ""}" onclick="STATE.ttViewMode='table';renderTimetableContent()">📊 전체 시간표 표 보기</button>
      </div>
    </div>

    ${STATE.ttViewMode === "stop" ? renderStopCardTimetable(sheet, nowMin) : renderFullTableTimetable(sheet, nowMin)}

    ${sheet.notes?.length ? `
      <div style="margin-top:14px;padding:10px 12px;background:var(--surface-soft);border-radius:10px;font-size:12px;color:var(--text-sub);">
        ${sheet.notes.map((n) => `<div>• ${escapeHtml(n)}</div>`).join("")}
      </div>
    ` : ""}
  `;
}

function renderStopCardTimetable(sheet, nowMin) {
  return sheet.tables.map((tb, tbIdx) => {
    const colIdx = tbIdx === 0 && tb.timeCols.includes(STATE.ttSelectedStopCol)
      ? STATE.ttSelectedStopCol
      : (tb.timeCols[0] ?? 0);
    const items = tb.rows
      .map((r) => ({
        tripNo: r[0] || "",
        time: r[colIdx] || "",
        min: parseTimeToMin(r[colIdx] || ""),
        note: tb.headers.length > 2 && !tb.timeCols.includes(tb.headers.length - 1) ? r[tb.headers.length - 1] : "",
      }))
      .filter((x) => x.min !== null);

    let markedNext = false;
    return `
      <div style="margin-bottom:16px;">
        ${tb.title ? `<div style="font-weight:800;font-size:14px;margin-bottom:8px;color:var(--ocean);">📌 ${escapeHtml(tb.title)}</div>` : ""}
        ${tbIdx === 0 && tb.timeCols.length > 1 ? `
          <div style="font-size:12px;font-weight:700;color:var(--text-muted);margin-bottom:6px;">탑승할 정류장을 선택하세요:</div>
          <div class="chip-row wrap" style="margin-bottom:8px;">
            ${tb.timeCols.map((ci) => `
              <button class="pill ${ci === colIdx ? "active" : ""}" onclick="STATE.ttSelectedStopCol=${ci};renderTimetableContent()">
                ${escapeHtml(tb.headers[ci])}
              </button>
            `).join("")}
          </div>
        ` : ""}
        <div class="time-chip-grid">
          ${items.map((it) => {
            let cls = "";
            if (it.min < nowMin) cls = "past";
            else if (!markedNext) {
              cls = "next";
              markedNext = true;
            }
            return `
              <div class="time-chip ${cls}" title="${it.tripNo ? `${it.tripNo}회차` : ""} ${escapeHtml(it.note)}">
                ${it.time}
                ${it.note ? `<small>${escapeHtml(it.note.slice(0, 6))}</small>` : (cls === "next" ? "<small>다음차</small>" : "")}
              </div>
            `;
          }).join("")}
        </div>
      </div>
    `;
  }).join("");
}

function renderFullTableTimetable(sheet, nowMin) {
  return sheet.tables.map((tb) => {
    const firstTimeCol = tb.timeCols[0] ?? 1;
    let nextRowMarked = false;
    return `
      <div style="margin-bottom:16px;">
        ${tb.title ? `<div style="font-weight:800;font-size:14px;margin-bottom:6px;color:var(--ocean);">📌 ${escapeHtml(tb.title)}</div>` : ""}
        <div class="table-scroll" style="max-height:520px;">
          <table class="data-table">
            <thead>
              <tr>${tb.headers.map((h) => `<th>${escapeHtml(h)}</th>`).join("")}</tr>
            </thead>
            <tbody>
              ${tb.rows.map((r) => {
                const m = parseTimeToMin(r[firstTimeCol] || "");
                let isNext = false;
                if (!nextRowMarked && m !== null && m >= nowMin) {
                  isNext = true;
                  nextRowMarked = true;
                }
                return `<tr class="${isNext ? "next-row" : ""}">
                  ${r.map((cell) => {
                    const isX = cell === "X" || cell === "x" || cell === "-";
                    return `<td class="${isX ? "cell-x" : ""}">${escapeHtml(cell || "-")}</td>`;
                  }).join("")}
                </tr>`;
              }).join("")}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }).join("");
}

function getCurrentMinutes() {
  const now = new Date();
  return now.getHours() * 60 + now.getMinutes();
}

function parseTimeToMin(str) {
  const m = /^(\d{1,2}):(\d{2})$/.exec((str || "").trim());
  if (!m) return null;
  return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
}

/* ==========================================================
   7) BUS COMPANIES DIRECTORY VIEW
   ========================================================== */
function renderCompaniesView() {
  const grid = document.getElementById("companiesGrid");
  if (!grid || !STATE.guide) return;
  const q = (document.getElementById("compSearchInput")?.value || "").trim().toLowerCase();

  const comps = (STATE.guide.companies || []).filter((c) => {
    if (!q) return true;
    const allTokens = [
      c.name,
      c.sub || "",
      ...(c.expressRoutes || []),
      ...(c.groups || []).flatMap((g) => [g.region, ...(g.routes || [])]),
    ].join(" ").toLowerCase();
    return allTokens.includes(q);
  });

  if (!comps.length) {
    grid.innerHTML = `<div class="empty-state">검색된 운수업체가 없습니다.</div>`;
    return;
  }

  grid.innerHTML = comps.map((c) => `
    <div class="company-card">
      <div class="company-header">
        <div>
          <h3 class="company-name">${escapeHtml(c.name)}</h3>
          ${c.sub ? `<div style="font-size:12px;color:var(--text-muted);">${escapeHtml(c.sub)}</div>` : ""}
        </div>
        <div style="display:flex;flex-direction:column;gap:4px;align-items:flex-end;">
          ${(c.phones || []).map((p) => `<a class="phone-link" href="tel:${p.split("~")[0]}">📞 ${p}</a>`).join("")}
        </div>
      </div>

      ${c.expressRoutes?.length ? `
        <div>
          <div style="font-size:11.5px;font-weight:700;color:var(--text-muted);margin-bottom:5px;">급행 · 일반간선 · 관광지순환</div>
          <div class="route-chip-wrap">
            ${c.expressRoutes.map((rno) => `
              <button class="route-chip" style="background:${guessRouteColor(rno)}" onclick="jumpToRouteByNum('${rno}')">${rno}</button>
            `).join("")}
          </div>
        </div>
      ` : ""}

      ${(c.groups || []).map((g) => `
        <div>
          <div style="font-size:11.5px;font-weight:700;color:var(--text-muted);margin-bottom:5px;">${escapeHtml(g.region || "시내·읍면 노선")}</div>
          <div class="route-chip-wrap">
            ${g.routes.map((rno) => `
              <button class="route-chip" style="background:${guessRouteColor(rno)}" onclick="jumpToRouteByNum('${rno}')">${rno}</button>
            `).join("")}
          </div>
        </div>
      `).join("")}
    </div>
  `).join("");
}

function guessRouteColor(rno) {
  const n = parseInt((rno.match(/^\d+/) || ["0"])[0], 10);
  if ([600, 601, 800, 801].includes(n)) return "#D97706";
  if (n >= 3000) return "#7C3AED";
  if (n >= 810 && n <= 829) return "#EA580C";
  if (n >= 100 && n < 200) return "#E53935";
  if (n >= 200 && n < 300) return "#1E88E5";
  if (n >= 300 && n < 400) return "#2563EB";
  if (n >= 400 && n < 500) return "#16A34A";
  if (n >= 500 && n < 600) return "#0284C7";
  if (n >= 600 && n < 700) return "#22C55E";
  if (n >= 700 && n < 800) return "#15803D";
  return "#0D9488";
}

async function jumpToRouteByNum(routeNo) {
  try {
    const res = await apiGet(`/api/routes?q=${encodeURIComponent(routeNo)}&limit=10`);
    if (res.items && res.items.length > 0) {
      openRouteDetail(res.items[0].id, true);
    } else {
      // Fallback: open timetable matching that number
      const sc = STATE.schedules.find((s) => s.name.includes(routeNo));
      if (sc) openScheduleById(sc.gscheduleId);
      else showToast(`${routeNo}번 노선 정보를 찾을 수 없습니다.`);
    }
  } catch (e) {
    showToast("노선 이동 실패");
  }
}

/* ==========================================================
   8) FAVORITES
   ========================================================== */
function toggleFavRoute(routeId) {
  const idx = STATE.favRoutes.findIndex((f) => f.id === routeId);
  if (idx >= 0) {
    STATE.favRoutes.splice(idx, 1);
    showToast("즐겨찾기에서 제거했습니다.");
  } else {
    const r = STATE.selectedRouteData?.route?.id === routeId ? STATE.selectedRouteData.route : null;
    STATE.favRoutes.push({
      id: routeId,
      name: r?.name || routeId,
      color: r?.color || "#2563EB",
      course: r ? `${r.orgtNm} → ${r.dstNm}` : "",
    });
    // Hydrate details if added from list
    if (!r) {
      apiGet(`/api/routes/${routeId}`).then((d) => {
        const item = STATE.favRoutes.find((f) => f.id === routeId);
        if (item && d.route) {
          item.name = d.route.name;
          item.color = d.route.color;
          item.course = `${d.route.orgtNm} → ${d.route.dstNm}`;
          localStorage.setItem("jejubus_fav_routes", JSON.stringify(STATE.favRoutes));
        }
      }).catch(() => {});
    }
    showToast("즐겨찾기 노선에 추가했습니다.");
  }
  localStorage.setItem("jejubus_fav_routes", JSON.stringify(STATE.favRoutes));
  if (STATE.view === "map" && STATE.selectedRouteId === routeId) {
    renderRouteDetailPanel(STATE.mapTab === "realtime");
  } else if (STATE.view === "map" && STATE.mapTab === "line") {
    fetchLineResults();
  } else if (STATE.view === "routes") {
    fetchFullRoutesGrid();
  } else if (STATE.view === "favorites") {
    renderFavoritesView();
  }
}

function toggleFavStation(stationId, stationName) {
  const idx = STATE.favStations.findIndex((f) => f.id === stationId);
  if (idx >= 0) {
    STATE.favStations.splice(idx, 1);
    showToast("정류소 즐겨찾기를 해제했습니다.");
  } else {
    STATE.favStations.push({ id: stationId, name: stationName });
    showToast("정류소 즐겨찾기에 추가했습니다.");
  }
  localStorage.setItem("jejubus_fav_stations", JSON.stringify(STATE.favStations));
  if (STATE.view === "favorites") renderFavoritesView();
  else if (STATE.mapTab === "station" && STATE.selectedStationId === stationId) {
    loadStationArrivalsView(stationId, false);
  } else if (STATE.mapTab === "station") {
    fetchStationResults();
  }
}

function renderFavoritesView() {
  const box = document.getElementById("favoritesContent");
  if (!box) return;
  if (!STATE.favRoutes.length && !STATE.favStations.length) {
    box.innerHTML = `
      <div class="card empty-state">
        <div class="emoji">⭐</div>
        <strong>저장된 즐겨찾기가 없습니다</strong>
        <p>노선이나 정류소 옆의 ☆ 버튼을 누르면 여기에 저장되어 실시간 도착과 위치를 바로 확인할 수 있습니다.</p>
      </div>
    `;
    return;
  }

  box.innerHTML = `
    <div class="fare-grid">
      <div class="card">
        <h3 style="margin:0 0 12px;font-size:16px;">🚌 즐겨찾기 노선 (${STATE.favRoutes.length})</h3>
        ${STATE.favRoutes.length ? STATE.favRoutes.map((r) => `
          <div class="arrival-card" onclick="openRouteDetail('${r.id}', true)">
            <div style="display:flex;align-items:center;gap:10px;min-width:0;">
              <span class="bus-badge" style="background:${r.color}">${escapeHtml(r.name)}</span>
              <div style="font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(r.course || "실시간 위치 보기")}</div>
            </div>
            <button class="icon-btn" onclick="event.stopPropagation();toggleFavRoute('${r.id}')">삭제</button>
          </div>
        `).join("") : `<div style="color:var(--text-muted);font-size:13px;">저장된 노선이 없습니다.</div>`}
      </div>

      <div class="card">
        <h3 style="margin:0 0 12px;font-size:16px;">🚏 즐겨찾기 정류소 (${STATE.favStations.length})</h3>
        ${STATE.favStations.length ? STATE.favStations.map((s) => `
          <div class="arrival-card" onclick="openStationDetail('${s.id}', false)">
            <div style="font-weight:700;font-size:14px;">🚏 ${escapeHtml(s.name)}</div>
            <button class="icon-btn" onclick="event.stopPropagation();toggleFavStation('${s.id}', '${escapeHtml(s.name)}')">삭제</button>
          </div>
        `).join("") : `<div style="color:var(--text-muted);font-size:13px;">저장된 정류소가 없습니다.</div>`}
      </div>
    </div>
  `;
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/* ==========================================================
   9) GOOGLE APPS SCRIPT REALTIME PROXY MODAL
   ========================================================== */
const GAS_CODE_TEMPLATE = `const JEJU_WEB = "https://bus.jeju.go.kr";

function doGet(e) {
  const p = (e && e.parameter) || {};
  const action = String(p.action || "ping");
  try {
    if (action === "ping") {
      return jsonOut({ ok: true, service: "jeju-bus-gas", time: new Date().toISOString() });
    }
    if (action === "realtime") {
      const lineId = String(p.lineId || "").trim();
      if (!lineId) return jsonOut({ ok: false, error: "lineId required" });
      const res = postJeju("/data/search/getRealTimeBusPositionByLineId", { lineId: lineId });
      return jsonOut({ ok: true, updatedAt: kstTime(), buses: Array.isArray(res) ? res : [] });
    }
    if (action === "arrivals") {
      const stationId = String(p.stationId || "").trim();
      if (!stationId) return jsonOut({ ok: false, error: "stationId required" });
      const res = postJeju("/data/search/arriveScheduleAndTransitLineByStationId", { stationId: stationId, type: "1" });
      return jsonOut({ ok: true, updatedAt: kstTime(), routeInfoList: (res && res.routeInfoList) || [] });
    }
    if (action === "polyline") {
      const lineId = String(p.lineId || "").trim();
      if (!lineId) return jsonOut({ ok: false, error: "lineId required" });
      const raw = postJeju("/data/search/getLinkInfoByLineId", { lineId: lineId });
      const pts = [];
      if (Array.isArray(raw) && raw.length > 0) {
        const step = Math.max(1, Math.floor(raw.length / 800));
        for (let i = 0; i < raw.length; i++) {
          if (i % step !== 0 && i !== raw.length - 1) continue;
          const lat = parseFloat(raw[i].localY), lng = parseFloat(raw[i].localX);
          if (lat > 32.5 && lng > 125.5) pts.push([Math.round(lat * 1e6) / 1e6, Math.round(lng * 1e6) / 1e6]);
        }
      }
      return jsonOut({ ok: true, points: pts });
    }
    return jsonOut({ ok: false, error: "unknown action" });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err) });
  }
}

function postJeju(path, payload) {
  const resp = UrlFetchApp.fetch(JEJU_WEB + path, {
    method: "post",
    payload: payload,
    headers: { "User-Agent": "Mozilla/5.0", "Referer": "https://bus.jeju.go.kr/" },
    validateHttpsCertificates: false,
    muteHttpExceptions: true
  });
  const txt = resp.getContentText("UTF-8");
  return txt && txt.trim() ? JSON.parse(txt) : [];
}

function kstTime() {
  return Utilities.formatDate(new Date(), "Asia/Seoul", "HH:mm:ss");
}

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}`;

function openGasModal() {
  const modal = document.getElementById("gasModalBackdrop");
  const input = document.getElementById("gasUrlInput");
  const status = document.getElementById("gasStatusMsg");
  if (!modal) return;
  input.value = (typeof CLIENT_ENGINE !== "undefined" && CLIENT_ENGINE.gasUrl) ? CLIENT_ENGINE.gasUrl : "";
  status.textContent = input.value ? "✅ 현재 Google Apps Script 실시간 프록시가 연결되어 있습니다." : "";
  status.style.color = "#15803d";
  modal.classList.add("open");
}

function closeGasModal() {
  document.getElementById("gasModalBackdrop")?.classList.remove("open");
}

async function copyGasScriptCode() {
  try {
    await navigator.clipboard.writeText(GAS_CODE_TEMPLATE);
    const st = document.getElementById("gasStatusMsg");
    if (st) {
      st.textContent = "📋 Code.gs 전체 코드가 복사되었습니다! script.google.com에 붙여넣어 배포하세요.";
      st.style.color = "#0284c7";
    }
    showToast("Code.gs 복사 완료!");
  } catch (_) {
    window.prompt("아래 코드를 복사하세요:", GAS_CODE_TEMPLATE);
  }
}

async function saveAndTestGasUrl() {
  const input = document.getElementById("gasUrlInput");
  const st = document.getElementById("gasStatusMsg");
  const url = (input?.value || "").trim();
  if (!url || !url.startsWith("https://script.google.com/macros/s/")) {
    st.textContent = "⚠️ https://script.google.com/macros/s/.../exec 형식의 웹 앱 URL을 입력해 주세요.";
    st.style.color = "#dc2626";
    return;
  }
  st.textContent = "⏳ Google Apps Script 연결 테스트 중...";
  st.style.color = "#475569";
  try {
    const sep = url.includes("?") ? "&" : "?";
    const res = await fetch(`${url}${sep}action=ping`, { redirect: "follow" });
    const data = await res.json();
    if (!data || !data.ok) throw new Error("응답 오류");
    CLIENT_ENGINE.gasUrl = url;
    localStorage.setItem("jejubus_gas_url", url);
    st.textContent = "✅ 연결 성공! 실시간 버스 GPS와 정류소 도착정보가 활성화되었습니다.";
    st.style.color = "#15803d";
    await loadMeta();
    if (STATE.selectedRouteId) openRouteDetail(STATE.selectedRouteId, STATE.mapTab === "realtime");
    else if (STATE.selectedStationId) openStationDetail(STATE.selectedStationId, true);
    showToast("실시간 버스 GPS가 연결되었습니다!");
    setTimeout(closeGasModal, 1000);
  } catch (e) {
    st.textContent = "❌ 연결 실패: 배포 시 '액세스 권한이 있는 사용자: 모든 사용자'로 설정했는지 확인해 주세요.";
    st.style.color = "#dc2626";
  }
}

async function copyShareableGasLink() {
  const url = (document.getElementById("gasUrlInput")?.value || CLIENT_ENGINE.gasUrl || "").trim();
  if (!url) {
    showToast("먼저 웹 앱 URL을 입력해 주세요.");
    return;
  }
  const shareUrl = `${window.location.origin}${window.location.pathname}?gas=${encodeURIComponent(url)}`;
  try {
    await navigator.clipboard.writeText(shareUrl);
    const st = document.getElementById("gasStatusMsg");
    if (st) {
      st.textContent = "📱 모바일 공유 링크가 복사되었습니다! 이 링크로 접속하면 설정 없이 바로 실시간 연동됩니다.";
      st.style.color = "#0284c7";
    }
    showToast("공유 링크 복사 완료!");
  } catch (_) {
    window.prompt("공유 링크:", shareUrl);
  }
}

function clearGasUrl() {
  CLIENT_ENGINE.gasUrl = "";
  localStorage.removeItem("jejubus_gas_url");
  document.getElementById("gasUrlInput").value = "";
  const st = document.getElementById("gasStatusMsg");
  if (st) {
    st.textContent = "연결이 해제되었습니다.";
    st.style.color = "#64748b";
  }
  loadMeta();
}
