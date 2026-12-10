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
let userLocLayer = null;
let selectedStopLayer = null;
let userWatchId = null;
let lastUserPos = null;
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
  await ensureStationI18n();
  applyStaticI18n();
  await Promise.all([loadMeta(), loadGuide(), loadSchedulesList()]);
  renderMapTab();
  renderTimetableCategoryChips();
  renderTimetableSidebar();
  renderCompaniesView();
  renderRoutesPage();
  renderFavoritesView();
});

async function setLanguage(lang) {
  if (!["ko", "en", "zh", "ja"].includes(lang)) return;
  I18N.lang = lang;
  localStorage.setItem("jejubus_lang", lang);
  await ensureStationI18n();
  applyStaticI18n();
  loadMeta();
  renderMapTab();
  renderTimetableCategoryChips();
  renderTimetableSidebar();
  if (STATE.ttData) renderTimetableContent();
  renderCompaniesView();
  renderRoutesPage();
  renderFavoritesView();
  if (STATE.showStopsLayer) refreshViewportStops();
  if (STATE.selectedRouteData && STATE.realtimeData) {
    drawLiveBusesOnMap(STATE.realtimeData, STATE.selectedRouteData.route);
  }
}

function applyStaticI18n() {
  document.documentElement.lang = I18N.lang;
  document.title = t("pageTitle");
  const sel = document.getElementById("langSelect");
  if (sel) sel.value = I18N.lang;

  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.getAttribute("data-i18n");
    if (key) el.textContent = t(key);
  });

  const ttIn = document.getElementById("ttSearchInput");
  if (ttIn) ttIn.placeholder = t("searchTtPh");
  const compIn = document.getElementById("compSearchInput");
  if (compIn) compIn.placeholder = t("searchCompPh");

  const mobBtn = document.getElementById("mobileMapToggle");
  if (mobBtn) mobBtn.textContent = STATE.mobileMapOpen ? t("mobileShowList") : t("mobileShowMap");

  // Source footers
  const pFooter = document.getElementById("panelSourceFooter");
  if (pFooter) {
    pFooter.innerHTML = `
      <strong>${t("sourceLabel")}</strong>
      <a href="https://bus.jeju.go.kr" target="_blank" rel="noopener">${t("sourceJejuBis")}</a> ·
      <a href="https://www.data.go.kr" target="_blank" rel="noopener">${t("sourceTago")}</a> ·
      <a href="https://www.openstreetmap.org" target="_blank" rel="noopener">OpenStreetMap</a>
    `;
  }
  document.querySelectorAll("[data-source-footer]").forEach((el) => {
    if (el.getAttribute("data-source-footer") === "full") {
      el.innerHTML = `
        <strong>${t("sourceFullTitle")}</strong><br/>
        · ${t("sourceJejuDesc")}: <a href="https://bus.jeju.go.kr" target="_blank" rel="noopener">${t("sourceJejuBis")}</a><br/>
        · ${t("sourceTagoDesc")}: <a href="https://www.data.go.kr" target="_blank" rel="noopener">${t("sourceTago")}</a><br/>
        · ${t("sourceMapDesc")}: <a href="https://www.openstreetmap.org" target="_blank" rel="noopener">OpenStreetMap</a>
      `;
    } else {
      el.innerHTML = `
        <strong>${t("sourceLabel")}</strong>
        <a href="https://bus.jeju.go.kr" target="_blank" rel="noopener">${t("sourceJejuBis")}</a> ·
        <a href="https://www.data.go.kr" target="_blank" rel="noopener">${t("sourceTago")}</a> ·
        <a href="https://www.openstreetmap.org" target="_blank" rel="noopener">OpenStreetMap</a>
      `;
    }
  });
}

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
    const hasLive = typeof CLIENT_ENGINE !== "undefined" && CLIENT_ENGINE.hasLiveRealtime();
    const modeLabel = !isStatic ? t("modeLiveBis") : hasLive ? t("modeLiveTago") : t("modeStatic");
    document.getElementById("metaSummary").textContent = t("metaFmt", {
      routes: m.routeCount.toLocaleString(),
      stations: m.stationCount.toLocaleString(),
      mode: modeLabel,
    });
    document.getElementById("ttGroupCount").textContent = m.scheduleGroupCount || 220;
    const btn = document.getElementById("btnSync");
    if (btn) {
      if (isStatic) {
        btn.innerHTML = hasLive
          ? `<span class="sync-dot" style="background:#16a34a"></span><span class="sync-label">${t("syncLiveConnected")}</span>`
          : `<span class="sync-dot" style="background:#0284c7"></span><span class="sync-label">${t("syncLiveSetup")}</span>`;
      } else {
        btn.innerHTML = `<span class="sync-dot"></span><span class="sync-label">${t("syncBisBtn")}</span>`;
      }
    }
  } catch (e) {
    document.getElementById("metaSummary").textContent = "Connection error";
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
  btn.textContent = STATE.mobileMapOpen ? t("mobileShowList") : t("mobileShowMap");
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
    attribution: "&copy; OpenStreetMap · 제주특별자치도 BIS · 국토교통부 TAGO(공공데이터포털)",
    maxZoom: 19,
  }).addTo(map);

  stopsLayer = L.layerGroup().addTo(map);
  routeLayer = L.layerGroup().addTo(map);
  busLayer = L.layerGroup().addTo(map);
  tripLayer = L.layerGroup().addTo(map);
  selectedStopLayer = L.layerGroup().addTo(map);
  userLocLayer = L.layerGroup().addTo(map);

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
      marker.bindTooltip(`${trStation(st.id, st.name)} (${t("passingRoutes", { n: st.routeCount })})`, { direction: "top", offset: [0, -6] });
      marker.on("click", () => {
        if (STATE.tripPickMode) {
          if (STATE.tripPickMode === "from") STATE.tripFrom = st;
          else STATE.tripTo = st;
          STATE.tripPickMode = null;
          renderTripTab();
          if (STATE.tripFrom && STATE.tripTo) runTripSearch();
          return;
        }
        openStationDetail(st.id, true);
      });
      stopsLayer.addLayer(marker);
    });
  } catch (e) {
    // ignore transient pan errors
  }
}

function renderUserLocationOnMap(lat, lng, accuracy = 35) {
  if (!userLocLayer) return;
  lastUserPos = { lat, lng, accuracy: Math.round(accuracy || 35) };
  userLocLayer.clearLayers();

  // Translucent blue GPS accuracy halo ring
  const radius = Math.min(Math.max(accuracy || 35, 18), 260);
  L.circle([lat, lng], {
    radius,
    color: "#3b82f6",
    weight: 1.5,
    opacity: 0.55,
    fillColor: "#3b82f6",
    fillOpacity: 0.14,
    interactive: false,
  }).addTo(userLocLayer);

  // Glowing pulsing blue "My Location" dot
  const icon = L.divIcon({
    className: "",
    html: `<div class="user-loc-wrap"><div class="user-loc-pulse"></div><div class="user-loc-dot"></div></div>`,
    iconSize: [22, 22],
    iconAnchor: [11, 11],
  });
  const marker = L.marker([lat, lng], { icon, zIndexOffset: 1200 }).addTo(userLocLayer);
  marker.bindPopup(`
    <div style="min-width:165px;">
      <strong>${t("myLocTitle")}</strong><br/>
      <small style="color:#64748b;">${t("myLocAcc", { m: lastUserPos.accuracy })}</small>
      <div style="margin-top:8px;">
        <button class="icon-btn primary" style="width:100%;justify-content:center;font-size:11.5px;padding:5px 8px;"
          onclick="useMyLocationAsTripOrigin()">${t("myLocSetOrigin")}</button>
      </div>
    </div>
  `);

  document.getElementById("btnLocateUser")?.classList.add("loc-active");
}

function startUserLocationWatch() {
  if (!navigator.geolocation || userWatchId !== null) return;
  userWatchId = navigator.geolocation.watchPosition(
    (pos) => {
      renderUserLocationOnMap(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy);
    },
    () => {},
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }
  );
}

async function useMyLocationAsTripOrigin() {
  if (!lastUserPos) {
    locateUser(false);
    return;
  }
  try {
    const res = await apiGet(`/api/stations/nearby?lat=${lastUserPos.lat}&lng=${lastUserPos.lng}&radius=1500&limit=1`);
    if (res.items && res.items.length > 0) {
      const st = res.items[0];
      setTripPoint("from", st.id, st.name, st.lat, st.lng);
      showToast(`${t("tripOriginLabel")}: ${trStation(st.id, st.name)} (${st.distanceM}m)`);
    } else {
      showToast(t("noStations"));
    }
  } catch (_) {}
}

function locateUser(fromMapBtn = false) {
  if (!navigator.geolocation) {
    showToast(t("myLocUnsupported"));
    return;
  }
  showToast(t("myLocChecking"));
  navigator.geolocation.getCurrentPosition(
    async (pos) => {
      const { latitude, longitude, accuracy } = pos.coords;
      renderUserLocationOnMap(latitude, longitude, accuracy);
      startUserLocationWatch();
      map.setView([latitude, longitude], 16);
      if (STATE.showStopsLayer) refreshViewportStops();

      try {
        const res = await apiGet(`/api/stations/nearby?lat=${latitude}&lng=${longitude}&radius=1200&limit=15`);
        const items = res.items || [];
        if (!fromMapBtn || window.innerWidth > 900) {
          STATE.mapTab = "station";
          STATE.selectedStationId = null;
          document.querySelectorAll(".sub-tab").forEach((b) => b.classList.toggle("active", b.dataset.sub === "station"));
          renderStationListCustom(items, t("nearbyStationsTitle"));
        }
        showToast(t("myLocFound", { n: items.length }));
      } catch (e) {
        showToast(t("myLocFound", { n: 0 }));
      }
    },
    () => {
      map.setView([33.4996, 126.5312], 15);
      showToast(t("myLocDenied"));
    },
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 5000 }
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
        placeholder="${escapeHtml(t("searchLinePh"))}"
        value="${escapeHtml(STATE.lineQuery)}" />
      <button class="search-clear ${STATE.lineQuery ? "visible" : ""}" id="lineSearchClear">✕</button>
    </div>
    <div class="chip-row" id="lineCatRow">
      <button class="pill ${!STATE.lineCat ? "active" : ""}" onclick="setLineCat('')">${t("all")}</button>
      ${cats.map((c) => `
        <button class="pill ${STATE.lineCat === c.category ? "active" : ""}" onclick="setLineCat('${c.category}')">
          <span class="pill-dot" style="background:${c.color}"></span>${escapeHtml(trCat(c.category))}
        </button>`).join("")}
    </div>
    <div id="lineSearchResults"><div class="empty-state">...</div></div>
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
      box.innerHTML = `<div class="empty-state"><div class="emoji">🔍</div>${t("noRoutes")}</div>`;
      return;
    }
    box.innerHTML =
      `<div style="font-size:12px;color:var(--text-muted);margin-bottom:8px;"><strong>${t("totalRoutes", { n: res.total })}</strong> ${res.total > 80 ? t("topShown", { n: 80 }) : ""}</div>` +
      res.items.map((r) => renderRouteCardHtml(r, false)).join("");
  } catch (e) {
    box.innerHTML = `<div class="empty-state">${t("noRoutes")}</div>`;
  }
}

function renderRouteCardHtml(r, isFullPage = false) {
  const isFav = STATE.favRoutes.some((f) => f.id === r.id);
  const km = r.lenM ? `${(r.lenM / 1000).toFixed(1)}km` : "";
  const orgtDisp = trStation(r.orgtId, r.orgtNm) || t("originStop");
  const dstDisp = trStation(r.dstId, r.dstNm || r.subNm) || t("destStop");
  return `
    <div class="card clickable" onclick="openRouteDetail('${r.id}', false)">
      <div class="route-item-top">
        <span class="bus-badge" style="background:${r.color}">${escapeHtml(r.name)}</span>
        <div class="route-item-info">
          <div class="route-item-title">
            <span class="tag">${escapeHtml(trCat(r.category))}</span>
            ${r.company ? `<span class="tag blue">${escapeHtml(trCompany(r.company))}</span>` : ""}
          </div>
          <div class="route-item-course" title="${escapeHtml(orgtDisp)} → ${escapeHtml(dstDisp)}">
            ${escapeHtml(orgtDisp)} → ${escapeHtml(dstDisp)}
          </div>
          <div class="route-item-meta">
            <span>${t("stopsCount", { n: r.stationCnt || 0 })}</span>
            ${km ? `<span>${km}</span>` : ""}
          </div>
        </div>
        <button class="icon-btn fav ${isFav ? "active" : ""}" onclick="event.stopPropagation();toggleFavRoute('${r.id}')">
          ${isFav ? "★" : "☆"}
        </button>
      </div>
      ${isFullPage ? `
        <div class="btn-row">
          <button class="icon-btn" onclick="event.stopPropagation();openRouteDetail('${r.id}', false)">${t("btnRouteStops")}</button>
          <button class="icon-btn primary" onclick="event.stopPropagation();openRouteDetail('${r.id}', true)">${t("btnRealtime")}</button>
          ${r.scheduleId ? `<button class="icon-btn" onclick="event.stopPropagation();openScheduleById('${r.scheduleId}')">${t("btnTimetable")}</button>` : ""}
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
    cm.bindTooltip(`${idx + 1}. ${trStation(st.id, st.name)}`, { direction: "top" });
    cm.on("click", () => openStationDetail(st.id, true));
    routeLayer.addLayer(cm);
  });

  drawLiveBusesOnMap(rt, detail.route);
}

function drawLiveBusesOnMap(rt, route) {
  busLayer.clearLayers();
  (rt?.buses || []).forEach((b) => {
    if (!b.lat || !b.lng) return;
    const low = b.lowPlate ? " ♿" : "";
    const shortPlate = (b.plateNo || "").slice(-4) || "BUS";
    const curStopDisp = trStation(b.currStationId, b.currStationNm);
    const icon = L.divIcon({
      className: "",
      html: `<div class="bus-marker-pin" style="background:${route?.color || "#ff6b00"}">🚌 ${shortPlate}${low}</div>`,
      iconSize: [74, 24],
      iconAnchor: [37, 12],
    });
    const m = L.marker([b.lat, b.lng], { icon, zIndexOffset: 900 });
    m.bindPopup(`
      <strong>#${escapeHtml(route?.name || "")}</strong><br/>
      <b>${escapeHtml(b.plateNo || "-")}</b>${b.lowPlate ? ` (${t("lowFloor")})` : ""}<br/>
      📍 ${escapeHtml(curStopDisp)}<br/>
      <small>${rt.updatedAt}</small>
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
  const orgtDisp = trStation(r.orgtId, r.orgtNm);
  const dstDisp = trStation(r.dstId, r.dstNm || r.subNm);

  body.innerHTML = `
    <button class="back-btn" onclick="closeRouteDetail()">${t("backToList")}</button>

    <div class="detail-header">
      <div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <span class="bus-badge lg" style="background:${r.color}">${escapeHtml(r.name)}</span>
          <span class="tag">${escapeHtml(trCat(r.category))}</span>
          ${r.company ? `<span class="tag blue">${escapeHtml(trCompany(r.company))}</span>` : ""}
        </div>
        <div style="font-weight:700;margin-top:8px;font-size:13.5px;">
          ${escapeHtml(orgtDisp)} → ${escapeHtml(dstDisp)}
        </div>
        <div style="font-size:12px;color:var(--text-muted);margin-top:2px;">
          ${t("stopsCount", { n: d.stops.length })} · ${(r.lenM / 1000).toFixed(1)}km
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
            <strong>${t("modeStatic")}</strong>
          </div>
        </div>
        <div style="display:flex;gap:5px;flex-shrink:0;">
          <button class="icon-btn primary" style="padding:4px 8px;font-size:11px;" onclick="openGasModal()">${t("syncLiveSetup")}</button>
        </div>
      ` : `
        <div class="live-banner-left">
          <span class="pulse-dot" style="background:${rt.count > 0 ? "#22c55e" : "#94a3b8"}"></span>
          <div>
            <strong>${t("liveRunning", { n: rt.count })}</strong>
            <div style="font-size:11px;opacity:0.8;">${STATE.realtimeAuto ? t("updatedAutoOn", { time: rt.updatedAt }) : t("updatedAutoOff", { time: rt.updatedAt })}</div>
          </div>
        </div>
        <div style="display:flex;gap:5px;">
          <button class="icon-btn" style="padding:4px 8px;font-size:11px;" onclick="refreshRealtimeNow()">${t("refresh")}</button>
          <button class="icon-btn" style="padding:4px 8px;font-size:11px;" onclick="toggleRealtimeAuto()">${STATE.realtimeAuto ? "⏸" : "▶"}</button>
        </div>
      `}
    </div>

    ${d.siblings.length > 1 ? `
      <div style="font-size:11.5px;font-weight:700;color:var(--text-muted);margin-bottom:5px;">${t("directionSwitch", { n: d.siblings.length })}</div>
      <div class="chip-row" style="margin-bottom:10px;">
        ${d.siblings.map((s) => {
          const sDstRaw = trPhrase(s.dstNm || s.subNm || "");
          const shortDst = sDstRaw.replace(/\(.*$/, "").trim().slice(0, 12);
          return `
          <button class="pill ${s.id === r.id ? "active" : ""}" onclick="openRouteDetail('${s.id}', ${isRealtimeFocus})" title="${escapeHtml(sDstRaw)}">
            ${escapeHtml(s.name)}${shortDst ? ` (${escapeHtml(shortDst)})` : ""}
          </button>`;
        }).join("")}
      </div>
    ` : ""}

    <div class="btn-row" style="margin-top:0;margin-bottom:12px;">
      ${d.schedules.length ? `<button class="icon-btn primary" onclick="openScheduleById('${d.schedules[0].gscheduleId}')">${t("openTimetable")}</button>` : ""}
      <button class="icon-btn" onclick="toggleMobileMap(true)">${t("viewOnMap")}</button>
    </div>

    ${rt.buses.length ? `
      <div style="margin-bottom:12px;">
        <div style="font-size:12px;font-weight:700;color:var(--text-sub);margin-bottom:6px;">${t("activeBusesTitle")}</div>
        <div class="chip-row wrap" style="margin-bottom:0;">
          ${rt.buses.map((b) => `
            <button class="pill" style="border-color:#fdba74;background:#fff7ed;color:#c2410c;"
              onclick="focusBusOnMap(${b.lat}, ${b.lng}, '${escapeHtml(b.plateNo)}')">
              🚌 ${escapeHtml(b.plateNo || "BUS")} · ${escapeHtml(trStation(b.currStationId, b.currStationNm))} ${b.lowPlate ? "♿" : ""}
            </button>`).join("")}
        </div>
      </div>
    ` : ""}

    <div class="stop-timeline" style="--line-color:${r.color}">
      ${d.stops.map((st, idx) => {
        const busesHere = busByStopId[st.id] || [];
        return `
          <div class="stop-node ${busesHere.length ? "has-bus" : ""}" onclick="focusStopAndArrivals('${st.id}', ${st.lat}, ${st.lng})">
            <div class="stop-node-name">${idx + 1}. ${escapeHtml(trStation(st.id, st.name))}</div>
            <div class="stop-node-sub">
              ${st.mobiNum && st.mobiNum !== "0" ? `<span>${t("stopNo")} ${st.mobiNum}</span>` : ""}
              <span>${st.dist ? `${(st.dist / 1000).toFixed(1)}km` : t("originStop")}</span>
            </div>
            ${busesHere.map((b) => `
              <div class="bus-chip-live">
                🚌 ${escapeHtml(b.plateNo || "BUS")} ${b.lowPlate ? `· ${t("lowFloor")}` : ""} (${t("passingStop")})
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
  if (map.getZoom() >= 15) map.panTo([lat, lng], { animate: true });
  else map.setView([lat, lng], 15, { animate: true });
  showToast(`🚌 ${plate}`);
  if (window.innerWidth <= 900) toggleMobileMap(true);
}

function focusStopAndArrivals(stationId, lat, lng) {
  if (lat && lng) {
    if (map.getZoom() >= 15) map.panTo([lat, lng], { animate: true });
    else map.setView([lat, lng], 15, { animate: true });
  }
  openStationDetail(stationId, true);
}

function highlightSelectedStop(st) {
  if (!selectedStopLayer) return;
  selectedStopLayer.clearLayers();
  if (!st || !st.lat || !st.lng) return;
  L.circleMarker([st.lat, st.lng], {
    radius: 13,
    color: "#ff6b00",
    weight: 3,
    fillColor: "#ff6b00",
    fillOpacity: 0.2,
    interactive: false,
  }).addTo(selectedStopLayer);
  L.circleMarker([st.lat, st.lng], {
    radius: 6,
    color: "#ffffff",
    weight: 2.5,
    fillColor: "#ff6b00",
    fillOpacity: 1,
    interactive: false,
  }).addTo(selectedStopLayer);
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
        <span class="pulse-dot"></span> ${t("rtHeroTitle")}
      </div>
      <div style="font-size:12px;opacity:0.85;margin-top:4px;">
        ${t("rtHeroDesc")}
      </div>
    </div>

    <div class="search-box">
      <input type="text" class="search-input" id="rtSearchInput"
        placeholder="${escapeHtml(t("searchRtPh"))}" />
    </div>

    <div style="font-size:12px;font-weight:700;color:var(--text-muted);margin-bottom:6px;">${t("popularRoutes")}</div>
    <div class="chip-row wrap" style="margin-bottom:12px;">
      ${popular.map((num) => `<button class="pill" onclick="quickSearchRealtime('${num}')">🚌 ${num}</button>`).join("")}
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
            <div class="route-item-title">${escapeHtml(trStation(r.orgtId, r.orgtNm))} → ${escapeHtml(trStation(r.dstId, r.dstNm || r.subNm))}</div>
            <div class="route-item-meta"><span>${escapeHtml(trCat(r.category))}</span><span>${t("stopsCount", { n: r.stationCnt })}</span></div>
          </div>
          <span class="tag orange">${t("trackBadge")}</span>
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
  const quickHubs = I18N_DICT[I18N.lang]?.quickHubs || I18N_DICT.ko.quickHubs;
  body.innerHTML = `
    <div class="search-box">
      <input type="text" class="search-input" id="stationSearchInput"
        placeholder="${escapeHtml(t("searchStationPh"))}"
        value="${escapeHtml(STATE.stationQuery)}" />
      <button class="search-clear ${STATE.stationQuery ? "visible" : ""}" id="stationSearchClear">✕</button>
    </div>

    <div class="chip-row" style="margin-bottom:10px;">
      <button class="pill" style="border-color:var(--accent);color:var(--accent);" onclick="locateUser()">${t("mapNearby")}</button>
      ${quickHubs.map(([lbl, kw]) => `<button class="pill" onclick="quickStationSearch('${kw}')">${escapeHtml(lbl)}</button>`).join("")}
    </div>

    <div id="stationSearchResults"><div class="empty-state">...</div></div>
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
    const title = STATE.stationQuery ? `${res.total}` : t("majorHubs");
    renderStationListInto(box, res.items || [], title);
  } catch (e) {
    box.innerHTML = `<div class="empty-state">${t("noStations")}</div>`;
  }
}

function renderStationListCustom(items, title) {
  const body = document.getElementById("mapPanelBody");
  body.innerHTML = `
    <button class="back-btn" onclick="STATE.selectedStationId=null;renderStationTab()">${t("backToStations")}</button>
    <div id="stationSearchResults"></div>
  `;
  renderStationListInto(document.getElementById("stationSearchResults"), items, title);
}

function renderStationListInto(box, items, title) {
  if (!items.length) {
    box.innerHTML = `<div class="empty-state"><div class="emoji">🚏</div>${t("noStations")}</div>`;
    return;
  }
  box.innerHTML =
    `<div style="font-size:12px;color:var(--text-muted);margin-bottom:8px;"><strong>${escapeHtml(title)}</strong></div>` +
    items.map((st) => {
      const isFav = STATE.favStations.some((f) => f.id === st.id);
      const dispNm = trStation(st.id, st.name);
      return `
        <div class="card clickable" onclick="openStationDetail('${st.id}', false)">
          <div class="route-item-top">
            <div style="width:36px;height:36px;border-radius:10px;background:var(--ocean-soft);color:var(--ocean);display:flex;align-items:center;justify-content:center;font-size:18px;flex-shrink:0;">🚏</div>
            <div class="route-item-info">
              <div class="route-item-title">${escapeHtml(dispNm)}</div>
              <div class="route-item-meta">
                <span>${escapeHtml(trPhrase(st.gov || "제주시"))}</span>
                <span>${t("passingRoutes", { n: st.routeCount || 0 })}</span>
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
    highlightSelectedStop(st);
    if (moveMap && st.lat && st.lng) {
      if (map.getZoom() >= 15) map.panTo([st.lat, st.lng], { animate: true });
      else map.setView([st.lat, st.lng], 15, { animate: true });
    }

    const isFav = STATE.favStations.some((f) => f.id === st.id);
    const liveCount = data.arrivals.filter((a) => a.hasEta).length;
    const stDisp = trStation(st.id, st.name);

    body.innerHTML = `
      <button class="back-btn" onclick="STATE.selectedStationId=null;stopStationPolling();renderStationTab()">${t("backToStations")}</button>

      <div class="detail-header">
        <div>
          <div style="font-size:17px;font-weight:800;">🚏 ${escapeHtml(stDisp)}</div>
          <div style="font-size:12px;color:var(--text-muted);margin-top:3px;">
            ${escapeHtml(trPhrase(st.gov || "제주시"))} ${st.mobiNum && st.mobiNum !== "0" ? `· #${st.mobiNum}` : ""} · ${t("passingRoutes", { n: data.arrivals.length })}
          </div>
        </div>
        <button class="icon-btn fav ${isFav ? "active" : ""}" onclick="toggleFavStation('${st.id}', '${escapeHtml(st.name)}')">${isFav ? "★" : "☆"}</button>
      </div>

      <div class="btn-row" style="margin-top:0;margin-bottom:12px;">
        <button class="icon-btn" onclick="setTripPoint('from', '${st.id}', '${escapeHtml(st.name)}', ${st.lat}, ${st.lng})">${t("setOrigin")}</button>
        <button class="icon-btn" onclick="setTripPoint('to', '${st.id}', '${escapeHtml(st.name)}', ${st.lat}, ${st.lng})">${t("setDest")}</button>
        <button class="icon-btn" onclick="loadStationArrivalsView('${st.id}', false)">${t("refresh")}</button>
      </div>

      <div class="live-banner">
        ${data.staticMode ? `
          <div class="live-banner-left">
            <span class="pulse-dot" style="background:#38bdf8"></span>
            <div><strong>${t("passingRoutes", { n: data.arrivals.length })}</strong></div>
          </div>
          <button class="icon-btn primary" style="padding:4px 8px;font-size:11px;flex-shrink:0;" onclick="openGasModal()">${t("syncLiveSetup")}</button>
        ` : `
          <div class="live-banner-left">
            <span class="pulse-dot" style="background:${liveCount > 0 ? "#22c55e" : "#94a3b8"}"></span>
            <div>
              <strong>${t("arrivingCount", { n: liveCount })}</strong>
              <div style="font-size:11px;opacity:0.8;">${t("arrivingSub", { time: data.updatedAt })}</div>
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
                ${escapeHtml(t("boundFor", { dst: trPhrase(a.dstNm || "") }))} ${a.lowPlate ? `<span class="tag green">${t("lowFloor")}</span>` : ""}
              </div>
              <div style="font-size:11.5px;color:var(--text-muted);">
                ${escapeHtml(trCat(a.category))}
              </div>
            </div>
          </div>
          <div class="arrival-eta">
            ${a.hasEta
              ? `<div class="eta-min ${a.predictMin <= 5 ? "" : "soon"}">${a.predictMin > 0 ? t("minLater", { n: a.predictMin }) : t("arrivingSoon")}</div>
                 <div class="eta-sub">${a.remainStation > 0 ? t("stopsAway", { n: a.remainStation }) : t("approaching")}</div>`
              : `<div class="eta-min none">${t("waitingEta")}</div>
                 <div class="eta-sub">${t("viewLiveLoc")}</div>`
            }
          </div>
        </div>
      `).join("") : `<div class="empty-state">${t("noRoutes")}</div>`}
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
  const presets = I18N_DICT[I18N.lang]?.presets || I18N_DICT.ko.presets;
  const fromDisp = STATE.tripFrom ? trStation(STATE.tripFrom.id, STATE.tripFrom.name) : "";
  const toDisp = STATE.tripTo ? trStation(STATE.tripTo.id, STATE.tripTo.name) : "";
  body.innerHTML = `
    <div class="trip-form">
      <div class="trip-input-row">
        <span class="trip-dot origin"></span>
        <input type="text" class="search-input" id="tripFromInput" placeholder="${escapeHtml(t("tripFromPh"))}"
          value="${escapeHtml(fromDisp)}" />
        <button class="icon-btn" onclick="locateOriginForTrip()" title="${escapeHtml(t("mapNearby"))}">${t("myLocShortBtn")}</button>
        <button class="icon-btn" onclick="startTripMapPick('from')">📍</button>
      </div>
      <div class="trip-input-row">
        <span class="trip-dot dest"></span>
        <input type="text" class="search-input" id="tripToInput" placeholder="${escapeHtml(t("tripToPh"))}"
          value="${escapeHtml(toDisp)}" />
        <button class="icon-btn" onclick="startTripMapPick('to')">📍</button>
      </div>
      <div class="btn-row" style="margin-top:8px;">
        <button class="icon-btn primary" style="flex:1;justify-content:center;" onclick="runTripSearch()">${t("tripSearchBtn")}</button>
        <button class="icon-btn" onclick="swapTripPoints()">${t("tripSwap")}</button>
      </div>
    </div>

    ${STATE.tripPickMode ? `
      <div class="card" style="background:#fff7ed;border-color:#fdba74;font-size:12.5px;">
        ${escapeHtml(t("tripPickHint", { which: STATE.tripPickMode === "from" ? t("tripOriginLabel") : t("tripDestLabel") }))}
      </div>
    ` : ""}

    <div id="tripSuggestBox"></div>

    <div style="font-size:12px;font-weight:700;color:var(--text-muted);margin-bottom:6px;">${t("tripPopular")}</div>
    <div class="chip-row wrap" style="margin-bottom:12px;">
      ${presets.map(([lbl, fk, tk]) => `<button class="pill" onclick="runTripPreset('${fk}', '${tk}')">${escapeHtml(lbl)}</button>`).join("")}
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
  showToast(t("tripPickHint", { which: which === "from" ? t("tripOriginLabel") : t("tripDestLabel") }));
  if (window.innerWidth <= 900) toggleMobileMap(true);
}

function locateOriginForTrip() {
  if (!navigator.geolocation) {
    showToast(t("myLocUnsupported"));
    return;
  }
  showToast(t("myLocChecking"));
  navigator.geolocation.getCurrentPosition(
    async (pos) => {
      renderUserLocationOnMap(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy);
      startUserLocationWatch();
      map.setView([pos.coords.latitude, pos.coords.longitude], 15);
      await useMyLocationAsTripOrigin();
    },
    () => showToast(t("myLocDenied")),
    { enableHighAccuracy: true, timeout: 10000 }
  );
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
            <strong>${escapeHtml(trStation(st.id, st.name))}</strong>
            <span style="font-size:11px;color:var(--text-muted);margin-left:6px;">${escapeHtml(trPhrase(st.gov || ""))} · ${t("passingRoutes", { n: st.routeCount })}</span>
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
    box.innerHTML = `<div class="empty-state"><div class="emoji">🧭</div>${escapeHtml(t("tripNoResult")).replaceAll("\n", "<br/>")}</div>`;
    return;
  }

  box.innerHTML = all.map((opt, idx) => `
    <div class="trip-card ${STATE.tripSelectedIdx === idx ? "active" : ""}" onclick="selectTripOption(${idx})">
      <div class="trip-summary-bar">
        <div>
          <span class="trip-time">${t("tripApproxMin", { n: opt.totalMin })}</span>
          <span class="tag ${opt.transfers === 0 ? "green" : "orange"}" style="margin-left:6px;">
            ${opt.transfers === 0 ? t("tripDirect") : t("tripTransfer", { st: trStation(opt.legs[0]?.toStation?.id, opt.transferStation) })}
          </span>
        </div>
        <span style="font-size:12.5px;font-weight:700;color:var(--text-sub);">${t("tripCardFare", { n: opt.fare.toLocaleString() })}</span>
      </div>
      <div style="font-size:11.5px;color:var(--text-muted);margin-bottom:6px;">
        ${t("tripWalkTotal", { n: opt.walkM })}
      </div>
      ${opt.legs.map((leg) => `
        <div class="trip-leg">
          <span class="bus-badge sm" style="background:${leg.color}">${escapeHtml(leg.routeNm)}</span>
          <div style="flex:1;min-width:0;">
            <div><strong>${escapeHtml(trStation(leg.fromStation.id, leg.fromStation.name))}</strong> → <strong>${escapeHtml(trStation(leg.toStation.id, leg.toStation.name))}</strong></div>
            <div style="font-size:11px;color:var(--text-muted);">${t("stopsCount", { n: leg.stopCount })} · ${t("tripApproxMin", { n: leg.estMin })}</div>
          </div>
          <button class="icon-btn" style="padding:3px 7px;font-size:11px;"
            onclick="event.stopPropagation();openRouteDetail('${leg.routeId}', true)">${t("subRealtime")}</button>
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
      }).bindTooltip(`${t("tripOriginLabel")}: ${trStation(leg.fromStation.id, leg.fromStation.name)}`, { permanent: true, direction: "top" }).addTo(tripLayer);
    }
    if (opt.legs.length > 1 && li === 0) {
      L.circleMarker([leg.toStation.lat, leg.toStation.lng], {
        radius: 8, color: "#fff", weight: 3, fillColor: "#ff6b00", fillOpacity: 1,
      }).bindTooltip(`${t("tripTransferLabel")}: ${trStation(leg.toStation.id, leg.toStation.name)}`, { permanent: true, direction: "right" }).addTo(tripLayer);
    }
    if (li === opt.legs.length - 1) {
      L.circleMarker([leg.toStation.lat, leg.toStation.lng], {
        radius: 9, color: "#fff", weight: 3, fillColor: "#e53935", fillOpacity: 1,
      }).bindTooltip(`${t("tripDestLabel")}: ${trStation(leg.toStation.id, leg.toStation.name)}`, { permanent: true, direction: "top" }).addTo(tripLayer);
    }
  });

  if (bounds.length >= 2) {
    map.fitBounds(bounds, { padding: [44, 44] });
  }
  showToast(`${t("tripApproxMin", { n: opt.totalMin })} (${opt.transfers === 0 ? t("tripDirect") : t("tripTransferLabel")})`);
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
      <div class="stat-badge"><strong>${STATE.meta.routeCount}</strong><span>${t("statRoutes")}</span></div>
      <div class="stat-badge"><strong>${STATE.meta.stationCount.toLocaleString()}</strong><span>${t("statStations")}</span></div>
      <div class="stat-badge"><strong>${STATE.meta.scheduleGroupCount}</strong><span>${t("statTimetables")}</span></div>
    `;
  }

  const container = document.getElementById("routesPageContent");
  if (!container) return;

  if (STATE.routesMode === "bis") {
    const cats = STATE.meta?.categories || [];
    container.innerHTML = `
      <div class="search-box" style="max-width:520px;">
        <input type="text" class="search-input" id="fullRouteSearch"
          placeholder="${escapeHtml(t("searchFullRoutePh"))}"
          value="${escapeHtml(STATE.routesQuery)}" />
      </div>
      <div class="chip-row wrap" style="margin-bottom:14px;">
        <button class="pill ${!STATE.routesCat ? "active" : ""}" onclick="STATE.routesCat='';renderRoutesPage()">${t("all")} (${STATE.meta?.routeCount || 0})</button>
        ${cats.map((c) => `
          <button class="pill ${STATE.routesCat === c.category ? "active" : ""}" onclick="STATE.routesCat='${c.category}';renderRoutesPage()">
            <span class="pill-dot" style="background:${c.color}"></span>${escapeHtml(trCat(c.category))} (${c.count})
          </button>`).join("")}
      </div>
      <div class="grid-cards" id="fullRoutesGrid"><div class="empty-state">...</div></div>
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
      <div style="font-weight:800;font-size:15px;margin-bottom:8px;">${t("bookletColorTitle")}</div>
      <div class="chip-row wrap" style="margin-bottom:0;">
        <span class="bus-badge sm" style="background:#E53935">1XX ${trCat("급행버스")}</span>
        <span class="bus-badge sm" style="background:#1E88E5">2XX ${trCat("일반간선")}</span>
        <span class="bus-badge sm" style="background:#2563EB">3XX ${trCat("제주간선")}</span>
        <span class="bus-badge sm" style="background:#16A34A">4XX ${trCat("제주지선")}</span>
        <span class="bus-badge sm" style="background:#0284C7">5XX ${trCat("서귀포간선")}</span>
        <span class="bus-badge sm" style="background:#22C55E">6XX ${trCat("서귀포지선")}</span>
        <span class="bus-badge sm" style="background:#15803D">7XX ${trCat("읍면지선")}</span>
        <span class="bus-badge sm" style="background:#EA580C">810·820 ${trCat("관광지순환")}</span>
        <span class="bus-badge sm" style="background:#D97706">600·800 ${trCat("공항리무진")}</span>
        <span class="bus-badge sm" style="background:#7C3AED">3000·5000 ${trCat("심야버스")}</span>
      </div>
    </div>

    ${sections.map((sec) => `
      <div class="card" style="margin-bottom:14px;">
        <div style="font-weight:800;font-size:15px;margin-bottom:10px;">${escapeHtml(trPhrase(sec.title))} (${sec.routes.length})</div>
        <div class="table-scroll">
          <table class="data-table">
            <thead>
              <tr>
                <th style="text-align:left;">${t("colRouteNo")}</th>
                <th style="text-align:left;">${t("colCourse")}</th>
                <th style="text-align:left;">${t("colNote")}</th>
                <th>${t("colGo")}</th>
              </tr>
            </thead>
            <tbody>
              ${sec.routes.map((row) => {
                const tok = (row.routeNo.match(/\d{2,4}(?:-\d+)?/) || [""])[0];
                return `
                  <tr>
                    <td style="text-align:left;font-weight:800;">${escapeHtml(row.routeNo)}</td>
                    <td style="text-align:left;white-space:normal;min-width:220px;">${escapeHtml(trPhrase(row.course))}</td>
                    <td style="text-align:left;white-space:normal;color:var(--text-muted);">${escapeHtml(trPhrase(row.note))}</td>
                    <td>
                      ${tok ? `<button class="icon-btn" style="padding:3px 8px;font-size:11.5px;" onclick="jumpToRouteByNum('${tok}')">${t("btnRealtime")}</button>` : ""}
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
  const trRules = I18N_DICT[I18N.lang]?.transferRules || I18N_DICT.ko.transferRules;
  const wfRules = I18N_DICT[I18N.lang]?.welfareRules || I18N_DICT.ko.welfareRules;
  container.innerHTML = `
    <div class="fare-grid">
      <div class="card">
        <h3 style="margin:0 0 10px;font-size:16px;">${t("fareTitle")}</h3>
        <div class="table-scroll">
          <table class="data-table">
            <thead>
              <tr><th>${t("fareColType")}</th><th>${t("fareColAdult")}</th><th>${t("fareColYouth")}</th><th>${t("fareColChild")}</th></tr>
            </thead>
            <tbody>
              <tr><td><strong>${t("fareRow1")}</strong></td><td>1,150 / 1,200</td><td>850 / 900</td><td>350 / 400</td></tr>
              <tr><td><strong>${t("fareRow2")}</strong></td><td>2,000 / 3,000</td><td>1,600 / 2,400</td><td>1,000 / 1,500</td></tr>
              <tr><td><strong>${t("fareRow3")}</strong></td><td>3,000 / 3,000</td><td>2,400 / 2,400</td><td>1,500 / 1,500</td></tr>
              <tr><td><strong>${t("fareRow4")}</strong></td><td>950 / 1,000</td><td>750 / 800</td><td>350 / 400</td></tr>
              <tr><td><strong>${t("fareRow5")}</strong></td><td>950 / 1,000</td><td>550 / 600</td><td>350 / 400</td></tr>
              <tr><td><strong>${t("fareRow6")}</strong></td><td colspan="3">${t("fareRow6Val")}</td></tr>
            </tbody>
          </table>
        </div>
        <div class="btn-row">
          <a class="icon-btn" href="https://bus.jeju.go.kr/publicTrafficInformation/download/fast/fee" target="_blank" style="text-decoration:none;">${trCat("급행버스")} PDF</a>
          <a class="icon-btn" href="https://bus.jeju.go.kr/publicTrafficInformation/download/600/fee" target="_blank" style="text-decoration:none;">600 PDF</a>
          <a class="icon-btn" href="https://bus.jeju.go.kr/publicTrafficInformation/download/800/fee" target="_blank" style="text-decoration:none;">800 PDF</a>
        </div>
      </div>

      <div class="card">
        <h3 style="margin:0 0 10px;font-size:16px;">${t("transferTitle")}</h3>
        <ul style="padding-left:18px;margin:0;color:var(--text-sub);line-height:1.7;">
          ${trRules.map((r) => `<li>${r}</li>`).join("")}
        </ul>
      </div>

      <div class="card">
        <h3 style="margin:0 0 10px;font-size:16px;">${t("welfareTitle")}</h3>
        <ul style="padding-left:18px;margin:0;color:var(--text-sub);line-height:1.7;">
          ${wfRules.map((r) => `<li>${r}</li>`).join("")}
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
  row.innerHTML = GROUTE_TABS.map((gt) => `
    <button class="pill ${STATE.ttCat === gt.code ? "active" : ""}" onclick="setTimetableCat('${gt.code}')">
      <span class="pill-dot" style="background:${gt.color}"></span>${gt.code === "" ? t("all") : escapeHtml(trCat(gt.label))}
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
  if (window.innerWidth <= 900) {
    viewer.scrollIntoView({ behavior: "smooth", block: "start" });
  }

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
    const stopName = trPhrase(primaryTable.headers[colIdx] || t("originStop"));
    const times = primaryTable.rows
      .map((r, ri) => ({ time: r[colIdx], rowIdx: ri, min: parseTimeToMin(r[colIdx]) }))
      .filter((x) => x.min !== null);
    const nextItem = times.find((x) => x.min >= nowMin);
    if (nextItem) {
      const diff = nextItem.min - nowMin;
      const diffTxt = diff === 0 ? t("ttDepartSoon") : diff >= 60 ? t("ttHrMinLater", { h: Math.floor(diff / 60), m: diff % 60 }) : t("ttMinLater", { n: diff });
      nextInfoHtml = `
        <div class="next-bus-box">
          <div>
            <div style="font-size:12px;font-weight:700;color:var(--accent-dark);">${escapeHtml(t("ttNextBusLabel", { stop: stopName }))}</div>
            <div class="next-bus-time">${nextItem.time} <span style="font-size:14px;font-weight:700;">(${diffTxt})</span></div>
          </div>
          <div style="font-size:12px;color:var(--text-sub);text-align:right;">
            <div><strong>${t("ttFirstLast", { first: times[0]?.time || "-", last: times[times.length - 1]?.time || "-" })}</strong></div>
            <div>${t("ttDailyTrips", { n: times.length })}</div>
          </div>
        </div>
      `;
    } else if (times.length) {
      nextInfoHtml = `
        <div class="next-bus-box" style="background:#f1f5f9;border-color:#cbd5e1;">
          <div>
            <div style="font-size:12px;font-weight:700;color:var(--text-sub);">${escapeHtml(t("ttEndedLabel", { stop: stopName }))}</div>
            <div style="font-size:16px;font-weight:800;">${t("ttTomorrowFirst", { time: times[0].time })}</div>
          </div>
          <div style="font-size:12px;color:var(--text-muted);">${t("ttDailyTrips", { n: times.length })}</div>
        </div>
      `;
    }
  }

  viewer.innerHTML = `
    <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:12px;">
      <div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <span class="bus-badge lg" style="background:${d.color}">${escapeHtml(d.name)}</span>
          <span class="tag">${escapeHtml(trCat(d.category))}</span>
          ${sheet.effectiveDate ? `<span class="tag blue">${escapeHtml(sheet.effectiveDate)}</span>` : ""}
        </div>
        <div style="font-weight:700;margin-top:8px;font-size:14px;">${escapeHtml(trPhrase(sheet.direction))}</div>
        ${sheet.summaryInfo ? `<div style="font-size:12.5px;color:var(--text-sub);margin-top:3px;">${escapeHtml(trPhrase(sheet.summaryInfo))}</div>` : ""}
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;">
        ${d.matchingRoutes?.length ? `<button class="icon-btn primary" onclick="openRouteDetail('${d.matchingRoutes[0].id}', true)">${t("ttLiveBtn")}</button>` : ""}
        <a class="icon-btn" href="${d.excelUrl}" target="_blank" rel="noopener" style="text-decoration:none;">${t("ttOrigExcel")}</a>
        <button class="icon-btn" onclick="loadTimetable('${d.gscheduleId}', true)">↻</button>
      </div>
    </div>

    ${sheet.courseStops ? `
      <details style="background:var(--surface-soft);border:1px solid var(--border);border-radius:10px;padding:9px 12px;margin-bottom:12px;">
        <summary style="cursor:pointer;font-weight:700;font-size:12.5px;color:var(--text-sub);">${t("ttStopToggle")}</summary>
        <div style="font-size:12.5px;color:var(--text);margin-top:6px;line-height:1.6;">${escapeHtml(trPhrase(sheet.courseStops))}</div>
      </details>
    ` : ""}

    <!-- Direction / Day Sheet Tabs -->
    <div class="chip-row wrap" style="margin-bottom:12px;">
      ${d.sheets.map((sh, idx) => `
        <button class="pill ${idx === STATE.ttSheetIdx ? "active" : ""}" onclick="STATE.ttSheetIdx=${idx};STATE.ttSelectedStopCol=null;renderTimetableContent()">
          ${escapeHtml(trPhrase(sh.sheetName))}
        </button>
      `).join("")}
    </div>

    ${nextInfoHtml}

    <!-- View Mode Switch -->
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
      <div class="chip-row wrap" style="margin:0;">
        <button class="pill ${STATE.ttViewMode === "stop" ? "active" : ""}" onclick="STATE.ttViewMode='stop';renderTimetableContent()">${t("ttModeStop")}</button>
        <button class="pill ${STATE.ttViewMode === "table" ? "active" : ""}" onclick="STATE.ttViewMode='table';renderTimetableContent()">${t("ttModeTable")}</button>
      </div>
    </div>

    ${STATE.ttViewMode === "stop" ? renderStopCardTimetable(sheet, nowMin) : renderFullTableTimetable(sheet, nowMin)}

    ${sheet.notes?.length ? `
      <div style="margin-top:14px;padding:10px 12px;background:var(--surface-soft);border-radius:10px;font-size:12px;color:var(--text-sub);">
        ${sheet.notes.map((n) => `<div>• ${escapeHtml(trPhrase(n))}</div>`).join("")}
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
        ${tb.title ? `<div style="font-weight:800;font-size:14px;margin-bottom:8px;color:var(--ocean);">📌 ${escapeHtml(trPhrase(tb.title))}</div>` : ""}
        ${tbIdx === 0 && tb.timeCols.length > 1 ? `
          <div style="font-size:12px;font-weight:700;color:var(--text-muted);margin-bottom:6px;">${t("ttSelectStop")}</div>
          <div class="chip-row wrap" style="margin-bottom:8px;">
            ${tb.timeCols.map((ci) => `
              <button class="pill ${ci === colIdx ? "active" : ""}" onclick="STATE.ttSelectedStopCol=${ci};renderTimetableContent()">
                ${escapeHtml(trPhrase(tb.headers[ci]))}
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
              <div class="time-chip ${cls}" title="${it.tripNo} ${escapeHtml(it.note)}">
                ${it.time}
                ${it.note ? `<small>${escapeHtml(trPhrase(it.note).slice(0, 8))}</small>` : (cls === "next" ? `<small>${t("ttNextChip")}</small>` : "")}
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
        ${tb.title ? `<div style="font-weight:800;font-size:14px;margin-bottom:6px;color:var(--ocean);">📌 ${escapeHtml(trPhrase(tb.title))}</div>` : ""}
        <div class="table-scroll" style="max-height:520px;">
          <table class="data-table">
            <thead>
              <tr>${tb.headers.map((h) => `<th>${escapeHtml(trPhrase(h))}</th>`).join("")}</tr>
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
          <h3 class="company-name">${escapeHtml(trCompany(c.name))}</h3>
          ${c.sub ? `<div style="font-size:12px;color:var(--text-muted);">${escapeHtml(trPhrase(c.sub))}</div>` : ""}
        </div>
        <div style="display:flex;flex-direction:column;gap:4px;align-items:flex-end;">
          ${(c.phones || []).map((p) => `<a class="phone-link" href="tel:${p.split("~")[0]}">📞 ${p}</a>`).join("")}
        </div>
      </div>

      ${c.expressRoutes?.length ? `
        <div>
          <div style="font-size:11.5px;font-weight:700;color:var(--text-muted);margin-bottom:5px;">${t("compExpressLbl")}</div>
          <div class="route-chip-wrap">
            ${c.expressRoutes.map((rno) => `
              <button class="route-chip" style="background:${guessRouteColor(rno)}" onclick="jumpToRouteByNum('${rno}')">${rno}</button>
            `).join("")}
          </div>
        </div>
      ` : ""}

      ${(c.groups || []).map((g) => `
        <div>
          <div style="font-size:11.5px;font-weight:700;color:var(--text-muted);margin-bottom:5px;">${escapeHtml(trPhrase(g.region || ""))}</div>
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
        <strong>${t("favEmptyTitle")}</strong>
        <p>${t("favEmptySub")}</p>
      </div>
    `;
    return;
  }

  box.innerHTML = `
    <div class="fare-grid">
      <div class="card">
        <h3 style="margin:0 0 12px;font-size:16px;">${t("favRoutesTitle", { n: STATE.favRoutes.length })}</h3>
        ${STATE.favRoutes.length ? STATE.favRoutes.map((r) => `
          <div class="arrival-card" onclick="openRouteDetail('${r.id}', true)">
            <div style="display:flex;align-items:center;gap:10px;min-width:0;">
              <span class="bus-badge" style="background:${r.color}">${escapeHtml(r.name)}</span>
              <div style="font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(trPhrase(r.course || t("btnRealtime")))}</div>
            </div>
            <button class="icon-btn" onclick="event.stopPropagation();toggleFavRoute('${r.id}')">${t("deleteBtn")}</button>
          </div>
        `).join("") : `<div style="color:var(--text-muted);font-size:13px;">${t("favEmptyTitle")}</div>`}
      </div>

      <div class="card">
        <h3 style="margin:0 0 12px;font-size:16px;">${t("favStationsTitle", { n: STATE.favStations.length })}</h3>
        ${STATE.favStations.length ? STATE.favStations.map((s) => `
          <div class="arrival-card" onclick="openStationDetail('${s.id}', false)">
            <div style="font-weight:700;font-size:14px;">🚏 ${escapeHtml(trStation(s.id, s.name))}</div>
            <button class="icon-btn" onclick="event.stopPropagation();toggleFavStation('${s.id}', '${escapeHtml(s.name)}')">${t("deleteBtn")}</button>
          </div>
        `).join("") : `<div style="color:var(--text-muted);font-size:13px;">${t("favEmptyTitle")}</div>`}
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
  input.value = localStorage.getItem("jejubus_tago_key") || "";
  status.textContent = CLIENT_ENGINE.tagoKey
    ? "✅ 국토교통부 TAGO 제주 실시간 버스위치·도착 API가 활성화되어 있습니다."
    : "";
  status.style.color = "#15803d";
  modal.classList.add("open");
}

function closeGasModal() {
  document.getElementById("gasModalBackdrop")?.classList.remove("open");
}

async function saveAndTestTagoKey() {
  const input = document.getElementById("gasUrlInput");
  const st = document.getElementById("gasStatusMsg");
  const entered = (input?.value || "").trim();
  const keyToUse = entered || DEFAULT_TAGO_KEY;
  st.textContent = "⏳ TAGO 제주 실시간 API 연결 확인 중...";
  st.style.color = "#475569";
  try {
    const prev = CLIENT_ENGINE.tagoKey;
    CLIENT_ENGINE.tagoKey = keyToUse;
    await _fetchTago("BusLcInfoInqireService/getRouteAcctoBusLcList", { routeId: "JEB405410111" });
    if (entered) localStorage.setItem("jejubus_tago_key", entered);
    else localStorage.removeItem("jejubus_tago_key");
    st.textContent = "✅ TAGO 제주 실시간 버스 API 정상 연결 확인!";
    st.style.color = "#15803d";
    await loadMeta();
    if (STATE.selectedRouteId) openRouteDetail(STATE.selectedRouteId, STATE.mapTab === "realtime");
    else if (STATE.selectedStationId) openStationDetail(STATE.selectedStationId, true);
    showToast("실시간 TAGO API 연결 확인!");
    setTimeout(closeGasModal, 900);
  } catch (e) {
    st.textContent = `❌ 연결 실패: ${e.message}`;
    st.style.color = "#dc2626";
  }
}

function resetTagoKey() {
  localStorage.removeItem("jejubus_tago_key");
  CLIENT_ENGINE.tagoKey = DEFAULT_TAGO_KEY;
  document.getElementById("gasUrlInput").value = "";
  const st = document.getElementById("gasStatusMsg");
  if (st) {
    st.textContent = "✅ 기본 TAGO 실시간 API로 복원되었습니다.";
    st.style.color = "#15803d";
  }
  loadMeta();
}
