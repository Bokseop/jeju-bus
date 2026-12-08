@echo off
chcp 65001 > nul
cd /d "%~dp0"
echo ============================================
echo   제주버스 스마트 통합안내 서버 시작
echo   접속 주소: http://localhost:8090
echo ============================================
start "" http://localhost:8090
python server.py
pause
