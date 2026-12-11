@echo off
chcp 65001 >nul
title Neuro-DnD Infrastructure Setup

echo ============================================================
echo   Neuro-DnD: Infrastructure & Local AI Setup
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
if not exist "data\users" mkdir "data\users"
if not exist "data\logs" mkdir "data\logs"
echo [+] Directories ready: data/images, data/cache, data/users, data/logs

REM 5. Network & Inference Services Connectivity Check
echo.
echo ============================================================
echo   Checking AI Inference Services (Tailscale: 100.126.92.69)
echo ============================================================
ping -n 1 -w 1500 100.126.92.69 >nul 2>&1
if %ERRORLEVEL% EQU 0 (
    echo [+] Tailscale node 100.126.92.69 is REACHABLE (Ping OK).
) else (
    echo [!] WARNING: Tailscale node 100.126.92.69 is NOT REACHABLE via ping.
    echo     Please verify Tailscale VPN connection.
)

echo [*] Running detailed services diagnostic...
python -c "import httpx; r=httpx.get('http://100.126.92.69:11434/api/tags', timeout=3.0); print('  [+] Ollama Text Service (Qwen): ONLINE (HTTP', r.status_code, ')') if r.status_code==200 else print('  [-] Ollama returned:', r.status_code)" 2>nul || echo   [-] Ollama Text Service: OFFLINE or UNREACHABLE
python -c "import httpx; r=httpx.get('https://mrskele.tail5c1221.ts.net/system_stats', timeout=3.0, verify=False); print('  [+] ComfyUI Image Service: ONLINE (HTTP', r.status_code, ')') if r.status_code==200 else print('  [-] ComfyUI returned:', r.status_code)" 2>nul || echo   [-] ComfyUI Image Service: OFFLINE or UNREACHABLE

echo.
echo ============================================================
echo   Infrastructure setup complete!
echo   To launch the server, run: run_dev.bat
echo ============================================================
pause

