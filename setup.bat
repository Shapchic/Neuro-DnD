@echo off
chcp 65001 >nul
title Neuro-DnD Infrastructure Setup

echo ============================================================
echo   Neuro-DnD: Infrastructure ^& Local AI Setup
echo ============================================================
echo.

REM 1. Virtual Environment
if not exist .venv (
    echo [*] Creating virtual environment...
    python -m venv .venv
) else (
    echo [+] Virtual environment already exists (.venv)
)

echo [*] Activating virtual environment...
call .venv\Scripts\activate

REM 2. Dependencies
echo [*] Upgrading pip...
python -m pip install --upgrade pip --quiet
echo [*] Installing dependencies from requirements.txt...
pip install -r requirements.txt --quiet
if %ERRORLEVEL% NEQ 0 (
    echo [!] ERROR: Failed to install dependencies from requirements.txt.
    echo     Please verify Python version, network access, and pip configuration.
    pause
    exit /b 1
)

REM 3. Configuration file
if not exist .env (
    echo [*] Creating .env file from .env.example...
    copy .env.example .env >nul
) else (
    echo [+] Configuration file (.env) detected.
)

REM 4. Service and Cache Directories
echo [*] Initializing infrastructure directories...
if not exist "data" mkdir "data"
if not exist "data\images" mkdir "data\images"
if not exist "data\cache" mkdir "data\cache"
if not exist "data\logs" mkdir "data\logs"
echo [+] Directories ready: data/images, data/cache, data/logs

REM 5. Network & Inference Services Connectivity Check
echo.
echo ============================================================
echo   Checking AI Inference Services (from .env)
echo ============================================================
python -c "from server.core import config; import httpx; u=config.QWEN_API_URL.rsplit('/',2)[0]+'/api/tags'; r=httpx.get(u, timeout=3.0); print('  [+] Ollama Text Service:', u, 'ONLINE (HTTP', r.status_code, ')') if r.status_code==200 else print('  [-] Ollama returned:', r.status_code)" 2>nul || echo   [-] Ollama Text Service: OFFLINE or UNREACHABLE (start Ollama or check QWEN_API_URL in .env)
python -c "from server.core import config; import httpx; u=config.COMFYUI_API_URL.rstrip('/')+'/system_stats'; r=httpx.get(u, timeout=3.0, verify=False); print('  [+] ComfyUI Image Service:', u, 'ONLINE (HTTP', r.status_code, ')') if r.status_code==200 else print('  [-] ComfyUI returned:', r.status_code)" 2>nul || echo   [-] ComfyUI Image Service: OFFLINE or UNREACHABLE (optional; start ComfyUI or check COMFYUI_API_URL in .env)

echo.
echo ============================================================
echo   Infrastructure setup complete!
echo   To launch the server, run: run_dev.bat
echo ============================================================
pause

