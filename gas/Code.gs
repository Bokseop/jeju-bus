/**
 * 제주버스 스마트 통합안내 — Google Apps Script 실시간 중계 프록시
 * 사용법:
 * 1. https://script.google.com 접속 → [새 프로젝트]
 * 2. 이 코드 전체를 Code.gs에 붙여넣고 저장(Ctrl+S)
 * 3. 우측 상단 [배포] → [새 배포] → 유형: [웹 앱]
 *    - 다음 사용자 권한으로 실행: 나
 *    - 액세스 권한이 있는 사용자: 모든 사용자
 * 4. 생성된 웹 앱 URL (https://script.google.com/macros/s/.../exec) 복사
 * 5. https://bokseop.github.io/jeju-bus/ 우측 상단 [실시간 연결]에 붙여넣기!
 */

const JEJU_WEB = "https://bus.jeju.go.kr";
const BIS_OPEN = "http://busopen.jeju.go.kr/OpenAPI/service/bis";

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
      const res = postJeju("/data/search/arriveScheduleAndTransitLineByStationId", {
        stationId: stationId,
        type: "1",
      });
      return jsonOut({
        ok: true,
        updatedAt: kstTime(),
        routeInfoList: (res && res.routeInfoList) || [],
      });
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
          const lat = parseFloat(raw[i].localY);
          const lng = parseFloat(raw[i].localX);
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
    headers: {
      "User-Agent": "Mozilla/5.0",
      "Referer": "https://bus.jeju.go.kr/",
    },
    validateHttpsCertificates: false,
    muteHttpExceptions: true,
  });
  const txt = resp.getContentText("UTF-8");
  if (!txt || !txt.trim()) return [];
  return JSON.parse(txt);
}

function kstTime() {
  return Utilities.formatDate(new Date(), "Asia/Seoul", "HH:mm:ss");
}

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}
