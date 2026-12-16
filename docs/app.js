/* ==========================================================
   제주버스 스마트 통합안내 v2.0 — KakaoMap / Google Maps UX
   Map-First · Unified Search · 3-State Bottom Sheet · iOS PWA
   ========================================================== */

const STATE = {
  view: "map",          // map | trip | timetable | hub
  panelMode: "search",  // search | route | station | trip
  sheetState: "peek",   // peek | half | full (mobile)
  hubTab: "favorites",  // favorites | routes | fares | companies
  meta: null,
  guide: null,
  schedules: [],
  // Unified search
  searchQuery: "",
  exploreCat: "",
  // Hub routes sub-filter
  routesCat: "",
  routesQuery: "",
  routesSubView: "bis", // bis | booklet
  // Route detail & live GPS
  selectedRouteId: null,
  selectedRouteData: null,
  realtimeAuto: true,
  realtimeTimer: null,
  realtimeData: null,
  // Station detail & live arrivals
  selectedStationId: null,
  selectedStationMeta: null,
  stationArrivalsTimer: null,
  // Trip planner
  tripFrom: null,
  tripTo: null,
  tripPickMode: null,
  tripResults: null,
  tripSelectedIdx: null,
  // Timetable
  ttCat: "",
  ttSelectedId: null,
  ttData: null,
  ttSheetIdx: 0,
  ttViewMode: "stop",
  ttSelectedStopCol: null,
  // Map toggles
  showStopsLayer: true,
  // Local device storage
  favRoutes: JSON.parse(localStorage.getItem("jejubus_fav_routes") || "[]"),
  favStations: JSON.parse(localStorage.getItem("jejubus_fav_stations") || "[]"),
  recentItems: JSON.parse(localStorage.getItem("jejubus_recent") || "[]"),
};

let map = null;
let stopsLayer = null;
let routeLayer = null;
let busLayer = null;
let tripLayer = null;
let selectedStopLayer = null;
let userLocLayer = null;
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

const isMobile = () => window.innerWidth <= 900;

/* ===== INIT ===== */
document.addEventListener("DOMContentLoaded", async () => {
  syncMobileHeaderMode();
  initMap();
  initSearchInputs();
  initBottomSheetGestures();
  updateClock();
  setInterval(updateClock, 15000);

  if (typeof detectAndInitBackend === "function") {
    await detectAndInitBackend();
  }
  await ensureStationI18n();
  applyStaticI18n();
  await Promise.all([loadMeta(), loadGuide(), loadSchedulesList()]);

  syncMobileHeaderMode();
  renderCurrentPanel();
  renderTimetableCategoryChips();
  renderTimetableSidebar();
  renderHubView();

  window.addEventListener("resize", () => {
    syncMobileHeaderMode();
    if (map) map.invalidateSize();
  });
});

function syncMobileHeaderMode() {
  const onMapWorkspace = STATE.view === "map" || STATE.view === "trip";
  document.body.classList.toggle("mobile-map-mode", isMobile() && onMapWorkspace);
  document.body.classList.toggle("mobile-trip-mode", isMobile() && STATE.view === "trip");
}

/* ===== LANGUAGE ===== */
async function setLanguage(lang) {
  if (!["ko", "en", "zh", "ja"].includes(lang)) return;
  I18N.lang = lang;
  localStorage.setItem("jejubus_lang", lang);
  await ensureStationI18n();
  applyStaticI18n();
  loadMeta();
  renderCurrentPanel();
  renderTimetableCategoryChips();
  renderTimetableSidebar();
  if (STATE.ttData) renderTimetableContent();
  renderHubView();
  if (STATE.showStopsLayer) refreshViewportStops();
  if (STATE.selectedRouteData && STATE.realtimeData) {
    drawLiveBusesOnMap(STATE.realtimeData, STATE.selectedRouteData.route);
  }
  if (lastUserPos) {
    renderUserLocationOnMap(lastUserPos.lat, lastUserPos.lng, lastUserPos.accuracy);
  }
}

function applyStaticI18n() {
  document.documentElement.lang = I18N.lang;
  document.title = t("pageTitle");
  const s1 = document.getElementById("langSelect");
  const s2 = document.getElementById("mobileLangSelect");
  if (s1) s1.value = I18N.lang;
  if (s2) s2.value = I18N.lang;

  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.getAttribute("data-i18n");
    if (key) el.textContent = t(key);
  });

  const ph = t("unifiedSearchPh");
  const dIn = document.getElementById("unifiedSearchInput");
  const mIn = document.getElementById("mobileSearchInput");
  if (dIn) dIn.placeholder = ph;
  if (mIn) mIn.placeholder = ph;

  const ttIn = document.getElementById("ttSearchInput");
  if (ttIn) ttIn.placeholder = t("searchTtPh");

  const pFooter = document.getElementById("panelSourceFooter");
  if (pFooter) {
    pFooter.innerHTML = `
      <strong>${t("sourceLabel")}</strong>
      <a href="https://bus.jeju.go.kr" target="_blank" rel="noopener">${t("sourceJejuBis")}</a> ·
      <a href="https://www.data.go.kr" target="_blank" rel="noopener">${t("sourceTago")}</a> ·
      <a href="https://www.openstreetmap.org" target="_blank" rel="noopener">OSM</a>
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
  if (el) el.textContent = new Date().toTimeString().slice(0, 5);
}

/* ===== API ===== */
async function apiGet(url) {
  if (typeof CLIENT_ENGINE !== "undefined" && CLIENT_ENGINE.isStatic) {
    return staticApiRouter(url);
  }
  const base = (typeof CLIENT_ENGINE !== "undefined" && CLIENT_ENGINE.proxyBase) ? CLIENT_ENGINE.proxyBase : "";
  const res = await fetch(base + url);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `API Error (${res.status})`);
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
    const sumEl = document.getElementById("metaSummary");
    if (sumEl) {
      sumEl.textContent = t("metaFmt", {
        routes: m.routeCount.toLocaleString(),
        stations: m.stationCount.toLocaleString(),
        mode: modeLabel,
      });
    }
  } catch (_) {}
}

async function loadGuide() {
  try {
    STATE.guide = await apiGet("/api/guide");
  } catch (_) {}
}

async function loadSchedulesList() {
  try {
    const res = await apiGet("/api/schedules");
    STATE.schedules = res.items || [];
  } catch (_) {
    STATE.schedules = [];
  }
}

/* ===== TOP / BOTTOM NAVIGATION ===== */
function switchView(viewName) {
  STATE.view = viewName;
  const onMapWorkspace = viewName === "map" || viewName === "trip";

  document.querySelectorAll(".view-section").forEach((s) => s.classList.remove("active"));
  document.getElementById(onMapWorkspace ? "view-map" : `view-${viewName}`)?.classList.add("active");

  document.querySelectorAll(".nav-btn, .m-nav-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.view === viewName);
  });

  syncMobileHeaderMode();

  if (viewName === "trip") {
    STATE.panelMode = "trip";
    stopRealtimePolling();
    stopStationPolling();
    renderCurrentPanel();
    if (isMobile()) setSheetState(STATE.tripResults ? "half" : "full");
  } else if (viewName === "map") {
    if (STATE.panelMode === "trip") STATE.panelMode = "search";
    renderCurrentPanel();
    if (isMobile() && STATE.panelMode === "search" && !STATE.searchQuery) {
      setSheetState("peek");
    }
  } else if (viewName === "hub") {
    renderHubView();
  }

  if (onMapWorkspace && map) {
    setTimeout(() => map.invalidateSize(), 80);
  }
}

function showToast(msg, ms = 2500) {
  const el = document.getElementById("mapToast");
  if (!el) return;
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), ms);
}

/* ===== MOBILE 3-STATE BOTTOM SHEET (KakaoMap / Google Maps style) ===== */
function setSheetState(nextState) {
  STATE.sheetState = nextState;
  const panel = document.getElementById("sidePanel");
  const ws = document.getElementById("view-map");
  if (!panel) return;
  panel.classList.remove("sheet-peek", "sheet-half", "sheet-full");
  panel.classList.add(`sheet-${nextState}`);
  ws?.classList.toggle("sheet-expanded", nextState === "half");
  updateSheetPeekHeader();
}

function cycleSheetState() {
  if (STATE.sheetState === "peek") {
    setSheetState(STATE.panelMode === "trip" && !STATE.tripResults ? "full" : "half");
  } else {
    setSheetState("peek");
  }
}

function updateSheetPeekHeader() {
  const el = document.getElementById("sheetPeekHeader");
  if (!el) return;
  let title = t("peekExploreHint");
  if (STATE.panelMode === "route" && STATE.selectedRouteData?.route) {
    const r = STATE.selectedRouteData.route;
    const cnt = STATE.realtimeData?.count ?? 0;
    title = `🚌 ${r.name} · ${t("liveRunning", { n: cnt })}`;
  } else if (STATE.panelMode === "station" && STATE.selectedStationMeta) {
    title = `🚏 ${trStation(STATE.selectedStationMeta.id, STATE.selectedStationMeta.name)}`;
  } else if (STATE.panelMode === "trip") {
    title = t("navTrip");
  } else if (STATE.searchQuery) {
    title = `🔍 "${STATE.searchQuery}"`;
  }
  const actionLbl = STATE.sheetState === "peek" ? t("peekExpand") : t("peekCollapse");
  el.innerHTML = `
    <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(title)}</span>
    <span style="font-size:11.5px;color:var(--accent);flex-shrink:0;">${actionLbl}</span>
  `;
}

function initBottomSheetGestures() {
  const handle = document.getElementById("sheetHandleArea");
  if (!handle) return;
  let startY = 0;
  let moved = false;
  let lastTouchEndTs = 0;

  handle.addEventListener("touchstart", (e) => {
    startY = e.touches[0].clientY;
    moved = false;
  }, { passive: true });

  handle.addEventListener("touchmove", (e) => {
    if (Math.abs(e.touches[0].clientY - startY) > 18) moved = true;
  }, { passive: true });

  handle.addEventListener("touchend", (e) => {
    lastTouchEndTs = Date.now();
    const dy = e.changedTouches[0].clientY - startY;
    if (!moved) {
      cycleSheetState();
      return;
    }
    if (dy < -35) {
      // Swipe up
      setSheetState(STATE.sheetState === "peek" ? "half" : "full");
    } else if (dy > 35) {
      // Swipe down
      setSheetState(STATE.sheetState === "full" ? "half" : "peek");
    }
  });

  handle.addEventListener("click", () => {
    if (!isMobile()) return;
    if (Date.now() - lastTouchEndTs < 450) return;
    cycleSheetState();
  });
}

/* ===== UNIFIED SEARCH INPUTS SYNC ===== */
function initSearchInputs() {
  const dIn = document.getElementById("unifiedSearchInput");
  const mIn = document.getElementById("mobileSearchInput");
  let deb;

  const onInput = (src) => {
    const val = src.value;
    STATE.searchQuery = val;
    STATE.exploreCat = "";
    if (dIn && dIn !== src) dIn.value = val;
    if (mIn && mIn !== src) mIn.value = val;
    syncClearBtns();

    if (STATE.view !== "map" || STATE.panelMode !== "search") {
      STATE.view = "map";
      STATE.panelMode = "search";
      stopRealtimePolling();
      stopStationPolling();
      document.querySelectorAll(".nav-btn, .m-nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.view === "map"));
      syncMobileHeaderMode();
    }
    if (isMobile()) setSheetState("full");
    clearTimeout(deb);
    deb = setTimeout(() => renderUnifiedPanel(), 160);
  };

  if (dIn) dIn.addEventListener("input", () => onInput(dIn));
  if (mIn) {
    mIn.addEventListener("focus", () => {
      if (STATE.panelMode !== "search") {
        STATE.panelMode = "search";
        renderUnifiedPanel();
      }
      if (isMobile()) setSheetState("full");
    });
    mIn.addEventListener("input", () => onInput(mIn));
  }
}

function syncClearBtns() {
  const has = Boolean(STATE.searchQuery);
  document.getElementById("unifiedSearchClear")?.classList.toggle("visible", has);
  document.getElementById("mobileSearchClear")?.classList.toggle("visible", has);
}

function clearUnifiedSearch() {
  STATE.searchQuery = "";
  STATE.exploreCat = "";
  const dIn = document.getElementById("unifiedSearchInput");
  const mIn = document.getElementById("mobileSearchInput");
  if (dIn) dIn.value = "";
  if (mIn) mIn.value = "";
  syncClearBtns();
  STATE.panelMode = "search";
  renderUnifiedPanel();
}

function setUnifiedSearchText(txt) {
  STATE.searchQuery = txt;
  STATE.exploreCat = "";
  const dIn = document.getElementById("unifiedSearchInput");
  const mIn = document.getElementById("mobileSearchInput");
  if (dIn) dIn.value = txt;
  if (mIn) mIn.value = txt;
  syncClearBtns();
  STATE.panelMode = "search";
  renderUnifiedPanel();
  if (isMobile()) setSheetState("half");
}

/* ===== RECENT HISTORY ===== */
function pushRecent(item) {
  STATE.recentItems = STATE.recentItems.filter((x) => !(x.type === item.type && x.id === item.id));
  STATE.recentItems.unshift(item);
  STATE.recentItems = STATE.recentItems.slice(0, 8);
  localStorage.setItem("jejubus_recent", JSON.stringify(STATE.recentItems));
}

function clearRecent() {
  STATE.recentItems = [];
  localStorage.removeItem("jejubus_recent");
  renderUnifiedPanel();
}

/* ===== LEAFLET MAP ===== */
function initMap() {
  map = L.map("map", {
    center: [33.385, 126.55],
    zoom: 11,
    zoomControl: true,
  });

  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: "&copy; OpenStreetMap · 제주 BIS · 국토교통부 TAGO",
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
          showToast(trStation(st.id, st.name));
          renderTripPanel();
          if (STATE.tripFrom && STATE.tripTo) runTripSearch();
          else if (isMobile()) setSheetState("half");
        } else {
          showToast(t("noStations"));
        }
      } catch (_) {}
      return;
    }
    // On mobile, tapping empty map collapses bottom sheet cleanly so map is unobstructed
    if (isMobile() && STATE.sheetState !== "peek") {
      setSheetState("peek");
    }
  });

  refreshViewportStops();
}

function resetJejuView() {
  map.setView([33.385, 126.55], 10, { animate: true });
}

function toggleMapStops() {
  STATE.showStopsLayer = !STATE.showStopsLayer;
  document.getElementById("btnToggleStops")?.classList.toggle("active", STATE.showStopsLayer);
  if (STATE.showStopsLayer) refreshViewportStops();
  else stopsLayer.clearLayers();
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
          renderTripPanel();
          if (STATE.tripFrom && STATE.tripTo) runTripSearch();
          return;
        }
        // Keep exact user zoom on desktop & mobile!
        openStationDetail(st.id, true);
      });
      stopsLayer.addLayer(marker);
    });
  } catch (_) {}
}

/* ===== USER GPS BLUE DOT ===== */
function renderUserLocationOnMap(lat, lng, accuracy = 35) {
  if (!userLocLayer) return;
  lastUserPos = { lat, lng, accuracy: Math.round(accuracy || 35) };
  userLocLayer.clearLayers();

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
    (pos) => renderUserLocationOnMap(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy),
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
      map.setView([latitude, longitude], 16, { animate: true });
      if (STATE.showStopsLayer) refreshViewportStops();

      try {
        const res = await apiGet(`/api/stations/nearby?lat=${latitude}&lng=${longitude}&radius=1200&limit=15`);
        const items = res.items || [];
        showToast(t("myLocFound", { n: items.length }));
        if (items.length > 0) {
          STATE.panelMode = "search";
          renderNearbyStationsInPanel(items);
          if (isMobile()) setSheetState(fromMapBtn ? "peek" : "half");
        }
      } catch (_) {
        showToast(t("myLocFound", { n: 0 }));
      }
    },
    () => {
      map.setView([33.4996, 126.5312], 15, { animate: true });
      showToast(t("myLocDenied"));
    },
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 5000 }
  );
}

/* ===== PANEL DISPATCHER ===== */
function renderCurrentPanel() {
  if (STATE.panelMode === "route" && STATE.selectedRouteData) {
    renderRouteDetailPanel();
  } else if (STATE.panelMode === "station" && STATE.selectedStationId) {
    loadStationArrivalsView(STATE.selectedStationId, false);
  } else if (STATE.panelMode === "trip") {
    renderTripPanel();
  } else {
    renderUnifiedPanel();
  }
  updateSheetPeekHeader();
}

/* ==========================================================
   1) UNIFIED SEARCH & EXPLORE PANEL (Routes + Stops Together!)
   ========================================================== */
async function renderUnifiedPanel() {
  const body = document.getElementById("mapPanelBody");
  if (!body) return;
  const q = STATE.searchQuery.trim();
  const cats = STATE.meta?.categories || [];

  // A. Empty query + no category -> KakaoMap-style Explore Home (Recent + Hubs + Popular + Categories)
  if (!q && !STATE.exploreCat) {
    const hubs = I18N_DICT[I18N.lang]?.quickHubs || I18N_DICT.ko.quickHubs;
    const popularNums = ["101", "102", "181", "201", "202", "360", "600", "810"];
    body.innerHTML = `
      ${STATE.recentItems.length ? `
        <div class="section-label">
          <span>🕘 ${t("recentSearches")}</span>
          <button class="icon-btn" style="padding:2px 8px;font-size:11px;" onclick="clearRecent()">${t("clearAll")}</button>
        </div>
        <div class="chip-row wrap">
          ${STATE.recentItems.map((it) =>
            it.type === "route"
              ? `<button class="pill" onclick="openRouteDetail('${it.id}')"><span class="pill-dot" style="background:${it.color || "#2563EB"}"></span>${escapeHtml(it.label)}</button>`
              : `<button class="pill" onclick="openStationDetail('${it.id}', false)">🚏 ${escapeHtml(trStation(it.id, it.label))}</button>`
          ).join("")}
        </div>
      ` : ""}

      <div class="section-label"><span>📍 ${t("majorHubs")}</span></div>
      <div class="chip-row wrap">
        ${hubs.map(([lbl, kw]) => `<button class="pill" onclick="setUnifiedSearchText('${kw}')">${escapeHtml(lbl)}</button>`).join("")}
      </div>

      <div class="section-label"><span>🚌 ${t("popularRoutes")}</span></div>
      <div class="chip-row wrap">
        ${popularNums.map((num) => `<button class="pill" onclick="setUnifiedSearchText('${num}')">🚌 ${num}</button>`).join("")}
      </div>

      <div class="section-label"><span>🎨 ${t("browseByType")}</span></div>
      <div class="chip-row wrap">
        ${cats.map((c) => `
          <button class="pill" onclick="STATE.exploreCat='${c.category}';renderUnifiedPanel()">
            <span class="pill-dot" style="background:${c.color}"></span>${escapeHtml(trCat(c.category))} (${c.count})
          </button>`).join("")}
      </div>
    `;
    updateSheetPeekHeader();
    return;
  }

  // B. Category browse mode
  if (!q && STATE.exploreCat) {
    body.innerHTML = `
      <div class="chip-row">
        <button class="pill" onclick="STATE.exploreCat='';renderUnifiedPanel()">← ${t("all")}</button>
        ${cats.map((c) => `
          <button class="pill ${STATE.exploreCat === c.category ? "active" : ""}" onclick="STATE.exploreCat='${c.category}';renderUnifiedPanel()">
            <span class="pill-dot" style="background:${c.color}"></span>${escapeHtml(trCat(c.category))}
          </button>`).join("")}
      </div>
      <div id="unifiedResultArea"><div class="empty-state">...</div></div>
    `;
    try {
      const res = await apiGet(`/api/routes?category=${encodeURIComponent(STATE.exploreCat)}&limit=80`);
      const area = document.getElementById("unifiedResultArea");
      if (area) {
        area.innerHTML = res.items.map((r) => renderRouteCardHtml(r, false)).join("") || `<div class="empty-state">${t("noRoutes")}</div>`;
      }
    } catch (_) {}
    updateSheetPeekHeader();
    return;
  }

  // C. Unified live search (Routes + Stations simultaneously!)
  body.innerHTML = `<div class="empty-state">...</div>`;
  try {
    const isNumeric = /^\d[\d-]*$/.test(q);
    const [routeRes, stationRes] = await Promise.all([
      apiGet(`/api/routes?q=${encodeURIComponent(q)}&limit=${isNumeric ? 40 : 18}`),
      apiGet(`/api/stations/search?q=${encodeURIComponent(q)}&limit=${isNumeric ? 8 : 25}`),
    ]);

    const routesHtml = routeRes.items.length
      ? `<div class="section-label"><span>${t("sectionRoutes")} (${routeRes.total})</span></div>` +
        routeRes.items.map((r) => renderRouteCardHtml(r, false)).join("")
      : "";

    const stationsHtml = stationRes.items.length
      ? `<div class="section-label"><span>${t("sectionStations")} (${stationRes.total})</span></div>` +
        stationRes.items.map((st) => renderStationCardHtml(st)).join("")
      : "";

    if (!routesHtml && !stationsHtml) {
      body.innerHTML = `<div class="empty-state"><div class="emoji">🔍</div>${t("noRoutes")}</div>`;
    } else {
      // Numbers -> Routes first; Place names -> Stops first, then passing routes!
      body.innerHTML = isNumeric ? (routesHtml + stationsHtml) : (stationsHtml + routesHtml);
    }
  } catch (_) {
    body.innerHTML = `<div class="empty-state">${t("noRoutes")}</div>`;
  }
  updateSheetPeekHeader();
}

function renderNearbyStationsInPanel(items) {
  const body = document.getElementById("mapPanelBody");
  if (!body) return;
  body.innerHTML = `
    <button class="back-btn" onclick="clearUnifiedSearch()">${t("backToList")}</button>
    <div class="section-label"><span>📍 ${t("nearbyStationsTitle")} (${items.length})</span></div>
    ${items.map((st) => renderStationCardHtml(st)).join("")}
  `;
  updateSheetPeekHeader();
}

function renderRouteCardHtml(r, showActions = false) {
  const isFav = STATE.favRoutes.some((f) => f.id === r.id);
  const km = r.lenM ? `${(r.lenM / 1000).toFixed(1)}km` : "";
  const orgtDisp = trStation(r.orgtId, r.orgtNm) || t("originStop");
  const dstDisp = trStation(r.dstId, r.dstNm || r.subNm) || t("destStop");
  return `
    <div class="card clickable" onclick="openRouteDetail('${r.id}')">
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
      ${showActions ? `
        <div class="btn-row">
          <button class="icon-btn primary" onclick="event.stopPropagation();openRouteDetail('${r.id}')">${t("btnRealtime")}</button>
          ${r.scheduleId ? `<button class="icon-btn" onclick="event.stopPropagation();openScheduleById('${r.scheduleId}')">${t("btnTimetable")}</button>` : ""}
        </div>
      ` : ""}
    </div>
  `;
}

function renderStationCardHtml(st) {
  const isFav = STATE.favStations.some((f) => f.id === st.id);
  const dispNm = trStation(st.id, st.name);
  return `
    <div class="card clickable" onclick="openStationDetail('${st.id}', false)">
      <div class="route-item-top">
        <div style="width:36px;height:36px;border-radius:10px;background:var(--ocean-soft);color:var(--ocean);display:flex;align-items:center;justify-content:center;font-size:17px;flex-shrink:0;">🚏</div>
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
}

/* ==========================================================
   2) ROUTE DETAIL + LIVE GPS BUSES + ROAD POLYLINE
   ========================================================== */
async function openRouteDetail(routeId) {
  if (STATE.view !== "map") switchView("map");
  STATE.panelMode = "route";
  STATE.selectedRouteId = routeId;
  stopStationPolling();

  const body = document.getElementById("mapPanelBody");
  body.innerHTML = `<div class="empty-state">...</div>`;
  if (isMobile()) setSheetState("half");

  try {
    const [detail, poly, rt] = await Promise.all([
      apiGet(`/api/routes/${routeId}`),
      apiGet(`/api/routes/${routeId}/polyline`),
      apiGet(`/api/routes/${routeId}/realtime`),
    ]);
    STATE.selectedRouteData = detail;
    STATE.realtimeData = rt;
    pushRecent({ type: "route", id: detail.route.id, label: detail.route.name, color: detail.route.color });

    drawRouteOnMap(detail, poly, rt);
    renderRouteDetailPanel();
    startRealtimePolling(routeId);
    updateSheetPeekHeader();
    showToast(`🚌 ${detail.route.name} · ${t("liveRunning", { n: rt.count })}`);
  } catch (_) {
    body.innerHTML = `<div class="empty-state">${t("noRoutes")}</div>`;
  }
}

function drawRouteOnMap(detail, poly, rt) {
  routeLayer.clearLayers();
  busLayer.clearLayers();
  tripLayer.clearLayers();
  selectedStopLayer?.clearLayers();

  const color = detail.route.color || "#2563EB";
  const pts = poly?.points || [];
  if (pts.length >= 2) {
    const line = L.polyline(pts, { color, weight: 5, opacity: 0.9, lineJoin: "round" }).addTo(routeLayer);
    const padBottom = isMobile() ? Math.round(window.innerHeight * 0.42) : 36;
    map.fitBounds(line.getBounds(), { paddingTopLeft: [32, isMobile() ? 76 : 32], paddingBottomRight: [32, padBottom] });
  }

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

function renderRouteDetailPanel() {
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
        <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;">
          <span class="bus-badge lg" style="background:${r.color}">${escapeHtml(r.name)}</span>
          <span class="tag">${escapeHtml(trCat(r.category))}</span>
          ${r.company ? `<span class="tag blue">${escapeHtml(trCompany(r.company))}</span>` : ""}
        </div>
        <div style="font-weight:700;margin-top:7px;font-size:13.5px;">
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
    </div>

    ${d.siblings.length > 1 ? `
      <div class="section-label" style="margin-top:4px;"><span>${t("directionSwitch", { n: d.siblings.length })}</span></div>
      <div class="chip-row" style="margin-bottom:8px;">
        ${d.siblings.map((s) => {
          const sDstRaw = trPhrase(s.dstNm || s.subNm || "");
          const shortDst = sDstRaw.replace(/\(.*$/, "").trim().slice(0, 11);
          return `
          <button class="pill ${s.id === r.id ? "active" : ""}" onclick="openRouteDetail('${s.id}')" title="${escapeHtml(sDstRaw)}">
            ${escapeHtml(s.name)}${shortDst ? ` (${escapeHtml(shortDst)})` : ""}
          </button>`;
        }).join("")}
      </div>
    ` : ""}

    ${d.schedules.length ? `
      <div class="btn-row" style="margin-top:0;margin-bottom:10px;">
        <button class="icon-btn primary" onclick="openScheduleById('${d.schedules[0].gscheduleId}')">${t("openTimetable")}</button>
      </div>
    ` : ""}

    ${rt.buses.length ? `
      <div class="section-label"><span>${t("activeBusesTitle")}</span></div>
      <div class="chip-row wrap" style="margin-bottom:10px;">
        ${rt.buses.map((b) => `
          <button class="pill" style="border-color:#fdba74;background:#fff7ed;color:#c2410c;"
            onclick="focusBusOnMap(${b.lat}, ${b.lng}, '${escapeHtml(b.plateNo)}')">
            🚌 ${escapeHtml(b.plateNo || "BUS")} · ${escapeHtml(trStation(b.currStationId, b.currStationNm))} ${b.lowPlate ? "♿" : ""}
          </button>`).join("")}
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
  STATE.panelMode = "search";
  routeLayer.clearLayers();
  busLayer.clearLayers();
  renderUnifiedPanel();
  if (isMobile()) setSheetState(STATE.searchQuery ? "full" : "peek");
}

function focusBusOnMap(lat, lng, plate) {
  if (!lat || !lng) return;
  if (map.getZoom() >= 15) map.panTo([lat, lng], { animate: true });
  else map.setView([lat, lng], 15, { animate: true });
  showToast(`🚌 ${plate}`);
  if (isMobile()) setSheetState("peek");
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
    radius: 13, color: "#ff6b00", weight: 3, fillColor: "#ff6b00", fillOpacity: 0.2, interactive: false,
  }).addTo(selectedStopLayer);
  L.circleMarker([st.lat, st.lng], {
    radius: 6, color: "#ffffff", weight: 2.5, fillColor: "#ff6b00", fillOpacity: 1, interactive: false,
  }).addTo(selectedStopLayer);
}

function startRealtimePolling(routeId) {
  stopRealtimePolling();
  if (!STATE.realtimeAuto) return;
  STATE.realtimeTimer = setInterval(async () => {
    if (STATE.selectedRouteId !== routeId) return;
    await refreshRealtimeNow();
  }, 15000);
}

function stopRealtimePolling() {
  if (STATE.realtimeTimer) {
    clearInterval(STATE.realtimeTimer);
    STATE.realtimeTimer = null;
  }
}

async function refreshRealtimeNow() {
  if (!STATE.selectedRouteId || !STATE.selectedRouteData) return;
  try {
    const rt = await apiGet(`/api/routes/${STATE.selectedRouteId}/realtime`);
    STATE.realtimeData = rt;
    drawLiveBusesOnMap(rt, STATE.selectedRouteData.route);
    if (STATE.panelMode === "route") {
      renderRouteDetailPanel();
      updateSheetPeekHeader();
    }
  } catch (_) {}
}

function toggleRealtimeAuto() {
  STATE.realtimeAuto = !STATE.realtimeAuto;
  if (STATE.realtimeAuto && STATE.selectedRouteId) startRealtimePolling(STATE.selectedRouteId);
  else stopRealtimePolling();
  renderRouteDetailPanel();
}

/* ==========================================================
   3) STATION LIVE ARRIVALS DETAIL
   ========================================================== */
async function openStationDetail(stationId, skipMapMove = false) {
  if (STATE.view !== "map") switchView("map");
  STATE.panelMode = "station";
  STATE.selectedStationId = stationId;
  stopRealtimePolling();

  const body = document.getElementById("mapPanelBody");
  body.innerHTML = `<div class="empty-state">...</div>`;
  if (isMobile()) setSheetState("half");

  await loadStationArrivalsView(stationId, !skipMapMove);
  stopStationPolling();
  STATE.stationArrivalsTimer = setInterval(() => {
    if (STATE.panelMode === "station" && STATE.selectedStationId === stationId) {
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
    STATE.selectedStationMeta = st;
    pushRecent({ type: "station", id: st.id, label: st.name });
    highlightSelectedStop(st);

    if (moveMap && st.lat && st.lng) {
      if (map.getZoom() >= 15) map.panTo([st.lat, st.lng], { animate: true });
      else map.setView([st.lat, st.lng], 15, { animate: true });
    }

    const isFav = STATE.favStations.some((f) => f.id === st.id);
    const liveArr = data.arrivals.filter((a) => a.hasEta);
    const otherArr = data.arrivals.filter((a) => !a.hasEta);
    const stDisp = trStation(st.id, st.name);

    const renderArrRow = (a) => `
      <div class="arrival-card ${a.hasEta && a.predictMin <= 5 ? "imminent" : ""}" onclick="openRouteDetail('${a.routeId}')">
        <div style="display:flex;align-items:center;gap:10px;min-width:0;">
          <span class="bus-badge" style="background:${a.color}">${escapeHtml(a.routeNm)}</span>
          <div style="min-width:0;">
            <div style="font-weight:700;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
              ${escapeHtml(t("boundFor", { dst: trPhrase(a.dstNm || "") }))} ${a.lowPlate ? `<span class="tag green">${t("lowFloor")}</span>` : ""}
            </div>
            <div style="font-size:11.5px;color:var(--text-muted);">${escapeHtml(trCat(a.category))}</div>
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
    `;

    body.innerHTML = `
      <button class="back-btn" onclick="STATE.selectedStationId=null;STATE.panelMode='search';stopStationPolling();selectedStopLayer?.clearLayers();renderUnifiedPanel()">${t("backToList")}</button>

      <div class="detail-header">
        <div>
          <div style="font-size:16.5px;font-weight:800;">🚏 ${escapeHtml(stDisp)}</div>
          <div style="font-size:12px;color:var(--text-muted);margin-top:2px;">
            ${escapeHtml(trPhrase(st.gov || "제주시"))} ${st.mobiNum && st.mobiNum !== "0" ? `· #${st.mobiNum}` : ""} · ${t("passingRoutes", { n: data.arrivals.length })}
          </div>
        </div>
        <button class="icon-btn fav ${isFav ? "active" : ""}" onclick="toggleFavStation('${st.id}', '${escapeHtml(st.name)}')">${isFav ? "★" : "☆"}</button>
      </div>

      <div class="btn-row" style="margin-top:0;margin-bottom:10px;">
        <button class="icon-btn" onclick="setTripPoint('from', '${st.id}', '${escapeHtml(st.name)}', ${st.lat}, ${st.lng})">${t("setOrigin")}</button>
        <button class="icon-btn" onclick="setTripPoint('to', '${st.id}', '${escapeHtml(st.name)}', ${st.lat}, ${st.lng})">${t("setDest")}</button>
        <button class="icon-btn" onclick="loadStationArrivalsView('${st.id}', false)">${t("refresh")}</button>
      </div>

      <div class="live-banner">
        <div class="live-banner-left">
          <span class="pulse-dot" style="background:${liveArr.length > 0 ? "#22c55e" : "#94a3b8"}"></span>
          <div>
            <strong>${t("arrivingCount", { n: liveArr.length })}</strong>
            <div style="font-size:11px;opacity:0.8;">${t("arrivingSub", { time: data.updatedAt })}</div>
          </div>
        </div>
      </div>

      ${liveArr.length ? `<div class="section-label"><span>🟢 ${t("imminentArrivals")} (${liveArr.length})</span></div>` + liveArr.map(renderArrRow).join("") : ""}
      ${otherArr.length ? `<div class="section-label"><span>🚌 ${t("otherRoutes")} (${otherArr.length})</span></div>` + otherArr.map(renderArrRow).join("") : ""}
      ${!data.arrivals.length ? `<div class="empty-state">${t("noRoutes")}</div>` : ""}
    `;
    updateSheetPeekHeader();
  } catch (_) {
    body.innerHTML = `<div class="empty-state">${t("noStations")}</div>`;
  }
}

/* ==========================================================
   4) TRIP PLANNER (DIRECT + 1-TRANSFER ROAD ROUTING)
   ========================================================== */
function setTripPoint(which, id, name, lat, lng) {
  const st = { id, name, lat, lng };
  if (which === "from") STATE.tripFrom = st;
  else STATE.tripTo = st;
  switchView("trip");
  if (STATE.tripFrom && STATE.tripTo) runTripSearch();
}

function renderTripPanel() {
  const body = document.getElementById("mapPanelBody");
  const presets = I18N_DICT[I18N.lang]?.presets || I18N_DICT.ko.presets;
  const fromDisp = STATE.tripFrom ? trStation(STATE.tripFrom.id, STATE.tripFrom.name) : "";
  const toDisp = STATE.tripTo ? trStation(STATE.tripTo.id, STATE.tripTo.name) : "";

  body.innerHTML = `
    <div class="trip-form">
      <div class="trip-input-row">
        <span class="trip-dot origin"></span>
        <input type="text" class="search-input" id="tripFromInput" placeholder="${escapeHtml(t("tripFromPh"))}" value="${escapeHtml(fromDisp)}" />
        <button class="icon-btn" onclick="locateOriginForTrip()" title="${escapeHtml(t("mapNearby"))}">${t("myLocShortBtn")}</button>
        <button class="icon-btn" onclick="startTripMapPick('from')">📍</button>
      </div>
      <div class="trip-input-row">
        <span class="trip-dot dest"></span>
        <input type="text" class="search-input" id="tripToInput" placeholder="${escapeHtml(t("tripToPh"))}" value="${escapeHtml(toDisp)}" />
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

    <div class="section-label"><span>${t("tripPopular")}</span></div>
    <div class="chip-row wrap" style="margin-bottom:10px;">
      ${presets.map(([lbl, fk, tk]) => `<button class="pill" onclick="runTripPreset('${fk}', '${tk}')">${escapeHtml(lbl)}</button>`).join("")}
    </div>

    <div id="tripResultsBox"></div>
  `;

  bindTripAutocomplete("tripFromInput", "from");
  bindTripAutocomplete("tripToInput", "to");
  if (STATE.tripResults) renderTripResults();
  updateSheetPeekHeader();
}

function startTripMapPick(which) {
  STATE.tripPickMode = which;
  renderTripPanel();
  showToast(t("tripPickHint", { which: which === "from" ? t("tripOriginLabel") : t("tripDestLabel") }));
  if (isMobile()) setSheetState("peek");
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
      map.setView([pos.coords.latitude, pos.coords.longitude], 15, { animate: true });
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
  renderTripPanel();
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
            renderTripPanel();
            if (STATE.tripFrom && STATE.tripTo) runTripSearch();
          });
        });
      } catch (_) {}
    }, 180);
  });
}

async function runTripPreset(fromKw, toKw) {
  const box = document.getElementById("tripResultsBox");
  if (box) box.innerHTML = `<div class="empty-state">...</div>`;
  try {
    const [r1, r2] = await Promise.all([
      apiGet(`/api/stations/search?q=${encodeURIComponent(fromKw)}&limit=1`),
      apiGet(`/api/stations/search?q=${encodeURIComponent(toKw)}&limit=1`),
    ]);
    if (r1.items[0] && r2.items[0]) {
      STATE.tripFrom = r1.items[0];
      STATE.tripTo = r2.items[0];
      renderTripPanel();
      await runTripSearch();
    }
  } catch (_) {}
}

async function runTripSearch() {
  const box = document.getElementById("tripResultsBox");
  if (!STATE.tripFrom || !STATE.tripTo) {
    const fq = document.getElementById("tripFromInput")?.value.trim();
    const tq = document.getElementById("tripToInput")?.value.trim();
    if (fq && tq) {
      await runTripPreset(fq, tq);
      return;
    }
    showToast(t("tripFromPh"));
    return;
  }
  if (box) box.innerHTML = `<div class="empty-state">...</div>`;
  try {
    const data = await apiGet(`/api/trip/search?fromId=${STATE.tripFrom.id}&toId=${STATE.tripTo.id}`);
    STATE.tripResults = data;
    STATE.tripSelectedIdx = null;
    renderTripResults();
    const all = [...(data.direct || []), ...(data.transfers || [])];
    if (all.length > 0) {
      selectTripOption(0);
      if (isMobile()) setSheetState("half");
    }
  } catch (_) {
    if (box) box.innerHTML = `<div class="empty-state">${t("noRoutes")}</div>`;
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
            onclick="event.stopPropagation();openRouteDetail('${leg.routeId}')">📡</button>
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
  selectedStopLayer?.clearLayers();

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
    const padBottom = isMobile() ? Math.round(window.innerHeight * 0.45) : 44;
    map.fitBounds(bounds, { paddingTopLeft: [40, isMobile() ? 76 : 40], paddingBottomRight: [40, padBottom] });
  }
  showToast(`${t("tripApproxMin", { n: opt.totalMin })} (${opt.transfers === 0 ? t("tripDirect") : t("tripTransferLabel")})`);
}

/* ==========================================================
   5) SMART NO-EXCEL TIMETABLE VIEWER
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
    listEl.innerHTML = `<div style="grid-column:1/-1;text-align:center;padding:20px;color:var(--text-muted);">${t("noRoutes")}</div>`;
    return;
  }

  listEl.innerHTML = filtered.map((sg) => `
    <button class="tt-route-btn ${STATE.ttSelectedId === sg.gscheduleId ? "active" : ""}"
      onclick="loadTimetable('${sg.gscheduleId}')" title="${escapeHtml(sg.name)}">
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
  viewer.innerHTML = `<div class="empty-state"><div class="emoji">⏳</div>...</div>`;
  if (isMobile()) viewer.scrollIntoView({ behavior: "smooth", block: "start" });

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
  if (!sheet) return;

  const nowMin = getCurrentMinutes();
  const primaryTable = sheet.tables[0];
  const stopCols = primaryTable ? primaryTable.timeCols : [];
  if (STATE.ttSelectedStopCol === null || !stopCols.includes(STATE.ttSelectedStopCol)) {
    STATE.ttSelectedStopCol = stopCols.length ? stopCols[0] : 0;
  }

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
    <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:12px;">
      <div>
        <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;">
          <span class="bus-badge lg" style="background:${d.color}">${escapeHtml(d.name)}</span>
          <span class="tag">${escapeHtml(trCat(d.category))}</span>
          ${sheet.effectiveDate ? `<span class="tag blue">${escapeHtml(sheet.effectiveDate)}</span>` : ""}
        </div>
        <div style="font-weight:700;margin-top:7px;font-size:14px;">${escapeHtml(trPhrase(sheet.direction))}</div>
        ${sheet.summaryInfo ? `<div style="font-size:12.5px;color:var(--text-sub);margin-top:2px;">${escapeHtml(trPhrase(sheet.summaryInfo))}</div>` : ""}
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;">
        ${d.matchingRoutes?.length ? `<button class="icon-btn primary" onclick="openRouteDetail('${d.matchingRoutes[0].id}')">${t("ttLiveBtn")}</button>` : ""}
        <a class="icon-btn" href="${d.excelUrl}" target="_blank" rel="noopener" style="text-decoration:none;">${t("ttOrigExcel")}</a>
      </div>
    </div>

    ${sheet.courseStops ? `
      <details style="background:var(--surface-soft);border:1px solid var(--border);border-radius:10px;padding:9px 12px;margin-bottom:10px;">
        <summary style="cursor:pointer;font-weight:700;font-size:12.5px;color:var(--text-sub);">${t("ttStopToggle")}</summary>
        <div style="font-size:12.5px;color:var(--text);margin-top:6px;line-height:1.6;">${escapeHtml(trPhrase(sheet.courseStops))}</div>
      </details>
    ` : ""}

    <div class="chip-row wrap" style="margin-bottom:10px;">
      ${d.sheets.map((sh, idx) => `
        <button class="pill ${idx === STATE.ttSheetIdx ? "active" : ""}" onclick="STATE.ttSheetIdx=${idx};STATE.ttSelectedStopCol=null;renderTimetableContent()">
          ${escapeHtml(trPhrase(sh.sheetName))}
        </button>
      `).join("")}
    </div>

    ${nextInfoHtml}

    <div class="chip-row wrap" style="margin-bottom:10px;">
      <button class="pill ${STATE.ttViewMode === "stop" ? "active" : ""}" onclick="STATE.ttViewMode='stop';renderTimetableContent()">${t("ttModeStop")}</button>
      <button class="pill ${STATE.ttViewMode === "table" ? "active" : ""}" onclick="STATE.ttViewMode='table';renderTimetableContent()">${t("ttModeTable")}</button>
    </div>

    ${STATE.ttViewMode === "stop" ? renderStopCardTimetable(sheet, nowMin) : renderFullTableTimetable(sheet, nowMin)}

    ${sheet.notes?.length ? `
      <div style="margin-top:12px;padding:10px 12px;background:var(--surface-soft);border-radius:10px;font-size:12px;color:var(--text-sub);">
        ${sheet.notes.map((n) => `<div>• ${escapeHtml(trPhrase(n))}</div>`).join("")}
      </div>
    ` : ""}
  `;
}

function renderStopCardTimetable(sheet, nowMin) {
  return sheet.tables.map((tb, tbIdx) => {
    const colIdx = tbIdx === 0 && tb.timeCols.includes(STATE.ttSelectedStopCol) ? STATE.ttSelectedStopCol : (tb.timeCols[0] ?? 0);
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
      <div style="margin-bottom:14px;">
        ${tb.title ? `<div style="font-weight:800;font-size:14px;margin-bottom:7px;color:var(--ocean);">📌 ${escapeHtml(trPhrase(tb.title))}</div>` : ""}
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
      <div style="margin-bottom:14px;">
        ${tb.title ? `<div style="font-weight:800;font-size:14px;margin-bottom:6px;color:var(--ocean);">📌 ${escapeHtml(trPhrase(tb.title))}</div>` : ""}
        <div class="table-scroll" style="max-height:500px;">
          <table class="data-table">
            <thead><tr>${tb.headers.map((h) => `<th>${escapeHtml(trPhrase(h))}</th>`).join("")}</tr></thead>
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
   6) SAVED & INFO HUB (Favorites / All Routes / Fares / Companies)
   ========================================================== */
function switchHubTab(tab) {
  STATE.hubTab = tab;
  document.querySelectorAll(".hub-seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.hub === tab));
  renderHubView();
}

function renderHubView() {
  const box = document.getElementById("hubContent");
  if (!box) return;
  if (STATE.hubTab === "favorites") renderFavoritesInto(box);
  else if (STATE.hubTab === "routes") renderHubRoutesInto(box);
  else if (STATE.hubTab === "fares") renderFareGuideInto(box);
  else renderCompaniesInto(box);
}

function renderFavoritesInto(box) {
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
        <h3 style="margin:0 0 10px;font-size:15.5px;">${t("favRoutesTitle", { n: STATE.favRoutes.length })}</h3>
        ${STATE.favRoutes.length ? STATE.favRoutes.map((r) => `
          <div class="arrival-card" onclick="openRouteDetail('${r.id}')">
            <div style="display:flex;align-items:center;gap:10px;min-width:0;">
              <span class="bus-badge" style="background:${r.color}">${escapeHtml(r.name)}</span>
              <div style="font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(trPhrase(r.course || t("btnRealtime")))}</div>
            </div>
            <button class="icon-btn" onclick="event.stopPropagation();toggleFavRoute('${r.id}')">${t("deleteBtn")}</button>
          </div>
        `).join("") : `<div style="color:var(--text-muted);font-size:13px;">${t("favEmptyTitle")}</div>`}
      </div>

      <div class="card">
        <h3 style="margin:0 0 10px;font-size:15.5px;">${t("favStationsTitle", { n: STATE.favStations.length })}</h3>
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

function renderHubRoutesInto(box) {
  const cats = STATE.meta?.categories || [];
  const pdfUrl = STATE.guide?.bookletUrl || "https://bus.jeju.go.kr/publicTrafficInformation/downloadBook/line";
  box.innerHTML = `
    <div class="chip-row wrap" style="margin-bottom:10px;">
      <button class="pill ${STATE.routesSubView === "bis" ? "active" : ""}" onclick="STATE.routesSubView='bis';renderHubView()">${t("modeBisRoutes")}</button>
      <button class="pill ${STATE.routesSubView === "booklet" ? "active" : ""}" onclick="STATE.routesSubView='booklet';renderHubView()">${t("modeBooklet")}</button>
      <a class="pill" href="${pdfUrl}" target="_blank" rel="noopener" style="text-decoration:none;border-color:var(--accent);color:var(--accent-dark);">${t("officialPdf")}</a>
    </div>
    <div id="hubRoutesArea"></div>
  `;

  const area = document.getElementById("hubRoutesArea");
  if (STATE.routesSubView === "booklet") {
    renderBookletSectionsInto(area);
    return;
  }

  area.innerHTML = `
    <div class="search-box" style="max-width:480px;">
      <input type="text" class="search-input" id="fullRouteSearch" placeholder="${escapeHtml(t("searchFullRoutePh"))}" value="${escapeHtml(STATE.routesQuery)}" />
    </div>
    <div class="chip-row wrap" style="margin-bottom:12px;">
      <button class="pill ${!STATE.routesCat ? "active" : ""}" onclick="STATE.routesCat='';renderHubView()">${t("all")} (${STATE.meta?.routeCount || 0})</button>
      ${cats.map((c) => `
        <button class="pill ${STATE.routesCat === c.category ? "active" : ""}" onclick="STATE.routesCat='${c.category}';renderHubView()">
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
}

async function fetchFullRoutesGrid() {
  const grid = document.getElementById("fullRoutesGrid");
  if (!grid) return;
  try {
    const params = new URLSearchParams({ q: STATE.routesQuery, category: STATE.routesCat, limit: "160" });
    const res = await apiGet(`/api/routes?${params}`);
    grid.innerHTML = res.items.length
      ? res.items.map((r) => renderRouteCardHtml(r, true)).join("")
      : `<div class="empty-state">${t("noRoutes")}</div>`;
  } catch (_) {}
}

function renderBookletSectionsInto(container) {
  const sections = STATE.guide?.routeSections || [];
  container.innerHTML = `
    <div class="card" style="margin-bottom:12px;">
      <div style="font-weight:800;font-size:14.5px;margin-bottom:8px;">${t("bookletColorTitle")}</div>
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
      <div class="card" style="margin-bottom:12px;">
        <div style="font-weight:800;font-size:14.5px;margin-bottom:8px;">${escapeHtml(trPhrase(sec.title))} (${sec.routes.length})</div>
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
                    <td style="text-align:left;white-space:normal;min-width:200px;">${escapeHtml(trPhrase(row.course))}</td>
                    <td style="text-align:left;white-space:normal;color:var(--text-muted);">${escapeHtml(trPhrase(row.note))}</td>
                    <td>${tok ? `<button class="icon-btn" style="padding:3px 8px;font-size:11.5px;" onclick="jumpToRouteByNum('${tok}')">${t("btnRealtime")}</button>` : ""}</td>
                  </tr>`;
              }).join("")}
            </tbody>
          </table>
        </div>
      </div>
    `).join("")}
  `;
}

function renderFareGuideInto(container) {
  const trRules = I18N_DICT[I18N.lang]?.transferRules || I18N_DICT.ko.transferRules;
  const wfRules = I18N_DICT[I18N.lang]?.welfareRules || I18N_DICT.ko.welfareRules;
  container.innerHTML = `
    <div class="fare-grid">
      <div class="card">
        <h3 style="margin:0 0 10px;font-size:15.5px;">${t("fareTitle")}</h3>
        <div class="table-scroll">
          <table class="data-table">
            <thead><tr><th>${t("fareColType")}</th><th>${t("fareColAdult")}</th><th>${t("fareColYouth")}</th><th>${t("fareColChild")}</th></tr></thead>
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
        <h3 style="margin:0 0 10px;font-size:15.5px;">${t("transferTitle")}</h3>
        <ul style="padding-left:18px;margin:0;color:var(--text-sub);line-height:1.7;">
          ${trRules.map((r) => `<li>${r}</li>`).join("")}
        </ul>
      </div>

      <div class="card">
        <h3 style="margin:0 0 10px;font-size:15.5px;">${t("welfareTitle")}</h3>
        <ul style="padding-left:18px;margin:0;color:var(--text-sub);line-height:1.7;">
          ${wfRules.map((r) => `<li>${r}</li>`).join("")}
        </ul>
      </div>
    </div>
  `;
}

function renderCompaniesInto(box) {
  box.innerHTML = `
    <div class="search-box" style="max-width:440px;margin-bottom:12px;">
      <input type="text" class="search-input" id="compSearchInput" placeholder="${escapeHtml(t("searchCompPh"))}" oninput="renderCompaniesGrid()" />
    </div>
    <div class="grid-cards" id="companiesGrid"></div>
  `;
  renderCompaniesGrid();
}

function renderCompaniesGrid() {
  const grid = document.getElementById("companiesGrid");
  if (!grid || !STATE.guide) return;
  const q = (document.getElementById("compSearchInput")?.value || "").trim().toLowerCase();
  const comps = (STATE.guide.companies || []).filter((c) => {
    if (!q) return true;
    const allTokens = [
      c.name, trCompany(c.name), c.sub || "",
      ...(c.expressRoutes || []),
      ...(c.groups || []).flatMap((g) => [g.region, ...(g.routes || [])]),
    ].join(" ").toLowerCase();
    return allTokens.includes(q);
  });

  grid.innerHTML = comps.length ? comps.map((c) => `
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
            ${c.expressRoutes.map((rno) => `<button class="route-chip" style="background:${guessRouteColor(rno)}" onclick="jumpToRouteByNum('${rno}')">${rno}</button>`).join("")}
          </div>
        </div>
      ` : ""}

      ${(c.groups || []).map((g) => `
        <div>
          <div style="font-size:11.5px;font-weight:700;color:var(--text-muted);margin-bottom:5px;">${escapeHtml(trPhrase(g.region || ""))}</div>
          <div class="route-chip-wrap">
            ${g.routes.map((rno) => `<button class="route-chip" style="background:${guessRouteColor(rno)}" onclick="jumpToRouteByNum('${rno}')">${rno}</button>`).join("")}
          </div>
        </div>
      `).join("")}
    </div>
  `).join("") : `<div class="empty-state">${t("noRoutes")}</div>`;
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
    if (res.items && res.items.length > 0) openRouteDetail(res.items[0].id);
    else {
      const sc = STATE.schedules.find((s) => s.name.includes(routeNo));
      if (sc) openScheduleById(sc.gscheduleId);
    }
  } catch (_) {}
}

/* ==========================================================
   7) FAVORITES (Device-local localStorage)
   ========================================================== */
function toggleFavRoute(routeId) {
  const idx = STATE.favRoutes.findIndex((f) => f.id === routeId);
  if (idx >= 0) {
    STATE.favRoutes.splice(idx, 1);
  } else {
    const r = STATE.selectedRouteData?.route?.id === routeId ? STATE.selectedRouteData.route : null;
    STATE.favRoutes.push({
      id: routeId,
      name: r?.name || routeId,
      color: r?.color || "#2563EB",
      course: r ? `${r.orgtNm} → ${r.dstNm}` : "",
    });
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
  }
  localStorage.setItem("jejubus_fav_routes", JSON.stringify(STATE.favRoutes));
  if (STATE.view === "map") renderCurrentPanel();
  else if (STATE.view === "hub") renderHubView();
}

function toggleFavStation(stationId, stationName) {
  const idx = STATE.favStations.findIndex((f) => f.id === stationId);
  if (idx >= 0) STATE.favStations.splice(idx, 1);
  else STATE.favStations.push({ id: stationId, name: stationName });
  localStorage.setItem("jejubus_fav_stations", JSON.stringify(STATE.favStations));
  if (STATE.view === "map") renderCurrentPanel();
  else if (STATE.view === "hub") renderHubView();
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
