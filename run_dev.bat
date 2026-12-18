@echo off
chcp 65001 >nul
title Neuro-DnD Backend Server

if not exist .venv (
    echo [!] Virtual environment .venv not found. Please run setup.bat first.
    pause
    exit /b 1
)

call .venv\Scripts\activate

REM Ensure service folders exist
if not exist "data" mkdir "data"
if not exist "data\images" mkdir "data\images"
if not exist "data\cache" mkdir "data\cache"
if not exist "data\logs" mkdir "data\logs"

echo ==============================================================
echo   NEURO-DND: Backend Server ^& Local AI Inference Engine
echo ==============================================================
echo   Web UI:        http://localhost:8000/
echo   API Docs:      http://localhost:8000/docs
echo   AI Status:     http://localhost:8000/api/ai/status
echo   System Health: http://localhost:8000/api/health
echo   Client Tests:  http://localhost:8000/tests/test.html
echo ==============================================================
echo.

uvicorn server.main:app --host 0.0.0.0 --port 8000 --reload --timeout-keep-alive 120 --limit-concurrency 50

