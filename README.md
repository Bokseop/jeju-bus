# 🚌 제주버스 스마트 통합안내 (Jeju Bus Smart Portal)

> 🌐 **웹 바로 접속 (모바일·PC 지원):** **https://bokseop.github.io/jeju-bus/**

제주특별자치도 버스정보시스템(`bus.jeju.go.kr` / `busopen.jeju.go.kr`)의 **공식 API를 전면 연동**하여, 불편한 엑셀 시간표 다운로드와 노선 PDF 조회를 **모바일·PC 반응형 웹 UI**로 전면 개편한 통합 대중교통 안내 웹앱입니다.

---

## ✨ 주요 기능

### 1. 🗺️ 지도·검색 (노선 · 정류소 · 출도착 · 실시간 버스위치)
- **노선 검색:** 전체 **986개** 제주 버스 노선(급행·일반간선·제주/서귀포 간지선·읍면지선·관광지순환·공항리무진·심야·마을)을 번호·기종점·경유지로 즉시 검색하고, 도로를 따라가는 정밀 노선선(Polyline)과 정류장 타임라인 표시
- **정류소 검색 & 실시간 도착:** 전체 **4,352개** 제주 정류소 GPS 매핑, `내 주변 정류소(GPS)` 찾기, 정류소별 실시간 버스 도착 예정 시간·남은 정류장 수·저상버스 여부 **15초 자동 갱신**
- **출도착 경로 검색 (자체 길찾기 엔진):** 제주 전 노선망(50,257개 정류장 구간) 기반 **직통 + 1회 환승(도보 환승 포함)** 최적 경로 계산 및 지도 경로 시각화
- **실시간 버스위치 추적:** 공식 BIS GPS API 연동으로 현재 운행 중인 차량의 **실시간 지도 마커 + 차량번호 + 저상버스(`♿`) + 세로 노선도 위치**를 15초마다 자동 갱신

### 2. 🕒 엑셀 없는 스마트 버스 시간표
- 공식 사이트의 **220개 노선군 엑셀 시간표**를 서버가 실시간 자동 파싱하여 웹 화면으로 즉시 렌더링
- 방향·평일/주말 시트 탭 전환, **현재 제주 시각 기준 다음 출발 버스 카운트다운**, 모바일 최적화 **정류장별 빠른보기 카드** & **전체 시간표 표 보기** 지원 (필요 시 원본 엑셀 다운로드 가능)

### 3. 📖 전체노선 · 디지털 노선책자 & 요금·환승 안내
- 앞자리 번호별 색상 필터, 공식 노선책자 분류표, 기본요금·급행 거리비례 요금·40분 2회 환승할인 규칙·제주 교통복지카드 100% 면제 대상 안내 및 2026년 공식 노선책자 PDF 연결

### 4. 🏢 운수업체별 버스노선 현황 & ⭐ 즐겨찾기
- 제주도 내 **11개 운수업체·공영버스** 연락처(모바일 원터치 전화 `tel:`) 및 클릭 가능한 노선 칩 제공 (클릭 시 해당 노선 실시간 위치·지도 즉시 이동)
- 브라우저 `localStorage` 기반 출퇴근·통학 노선/정류소 즐겨찾기

---

## 🔌 데이터 출처 및 연동된 공식 API
- **제주특별자치도 버스정보시스템 (BIS):** https://bus.jeju.go.kr (`busopen.jeju.go.kr`) — 전체 노선·정류소·도로 형상·운행시간표·요금·운수업체 현황
- **국토교통부 국가대중교통정보센터 (TAGO) · 공공데이터포털:** https://www.data.go.kr — 실시간 버스 GPS 위치정보(`BusLcInfoInqireService`) · 정류소 실시간 도착예정정보(`ArvlInfoInqireService`, 제주도 `cityCode=39`)
- **OpenStreetMap:** https://www.openstreetmap.org — 배경 지도 타일

| 데이터 | 공식 엔드포인트 |
| :--- | :--- |
| 전체 정류소 + GPS | `http://busopen.jeju.go.kr/OpenAPI/service/bis/Station` |
| 전체 버스 노선 | `http://busopen.jeju.go.kr/OpenAPI/service/bis/Bus` |
| 노선-정류소 순서·거리 | `http://busopen.jeju.go.kr/OpenAPI/service/bis/StationRoute` |
| 정밀 도로 폴리라인 | `https://bus.jeju.go.kr/data/search/getLinkInfoByLineId` |
| 실시간 버스 GPS 위치 | `https://bus.jeju.go.kr/data/search/getRealTimeBusPositionByLineId` (+ `BusLocation` 백업) |
| 정류소 실시간 도착예정 | `https://bus.jeju.go.kr/data/search/arriveScheduleAndTransitLineByStationId` |
| 운행 시간표 (엑셀 파싱) | `https://bus.jeju.go.kr/publicTrafficInformation/getBusRouteNum` + `/data/schedule/downScheduleExcel` |
| 노선책자 · 요금 · 운수업체 | `https://bus.jeju.go.kr/publicTrafficInformation/generalBusSchedule` |

---

## 🚀 빠른 시작

### 1. 패키지 설치
```bash
pip install -r requirements.txt
```

### 2. 서버 실행
```bash
python server.py
```
또는 Windows에서 `start_jeju_bus.bat` 더블클릭 후 브라우저에서 `http://localhost:8090` 접속

### 3. 최신 BIS 데이터 재동기화 (선택)
기본 동기화 데이터(`data/*.json`)가 포함되어 있어 즉시 실행 가능합니다. 최신 노선 개편을 반영하려면 웹 화면 우측 상단의 **`BIS 동기화`** 버튼을 누르거나 아래 명령어를 실행하세요.
```bash
python sync_jeju_data.py
```

---

## 📁 프로젝트 구조
```text
jeju-bus/
├── server.py              # FastAPI 백엔드 · 실시간 BIS 프록시 · 출도착 경로 탐색기
├── sync_jeju_data.py      # 제주 BIS 공식 OpenAPI 전체 데이터 동기화 스크립트
├── timetable_parser.py    # 공식 시간표 엑셀(.xlsx) -> 스마트 웹 JSON 자동 변환기
├── start_jeju_bus.bat     # Windows 원클릭 실행기
├── requirements.txt       # Python 의존성
├── data/                  # 동기화된 정류소(4,352)·노선(986)·노선망·시간표 목록·운수업체 데이터
└── static/
    ├── index.html         # 반응형 웹 UI (PC + 모바일 하단 탭바)
    ├── styles.css         # 제주 감귤·오션 테마 모바일 퍼스트 스타일
    └── app.js             # Leaflet 지도·실시간 추적·시간표·길찾기 프론트엔드
```
