@echo off
setlocal EnableExtensions
cd /d "%~dp0"
title ERP Workforce API - local

if not exist ".env" goto no_env

echo [1/5] Checking Docker Desktop...
docker info >nul 2>&1
if not errorlevel 1 goto docker_ok
echo       Docker is not running. Starting Docker Desktop...
start "" "%ProgramFiles%\Docker\Docker\Docker Desktop.exe"
set /a tries=0
:wait_docker
timeout /t 5 /nobreak >nul
docker info >nul 2>&1
if not errorlevel 1 goto docker_ok
set /a tries+=1
if %tries% geq 36 goto docker_failed
goto wait_docker
:docker_ok
echo       Docker is running.

echo [2/5] Starting the MySQL container...
docker compose up -d
if errorlevel 1 goto failed

echo [3/5] Waiting for MySQL to accept connections (first run takes about 30 seconds)...
set /a tries=0
:wait_mysql
set "health="
for /f "delims=" %%s in ('docker inspect -f "{{.State.Health.Status}}" erp-mysql 2^>nul') do set "health=%%s"
if "%health%"=="healthy" goto mysql_ok
set /a tries+=1
if %tries% geq 60 goto mysql_failed
timeout /t 3 /nobreak >nul
goto wait_mysql
:mysql_ok
echo       MySQL is ready.

if exist "node_modules" goto deps_ok
echo       Installing npm packages...
call npm install
if errorlevel 1 goto failed
:deps_ok

echo [4/5] Creating tables and demo users...
call npm run migrate
if errorlevel 1 goto failed
call npm run seed
if errorlevel 1 goto failed

echo [5/5] Starting the API. Open http://localhost:3000  (press Ctrl+C to stop)
start "" cmd /c "timeout /t 4 /nobreak >nul & start "" http://localhost:3000"
call npm start
goto end

:no_env
echo .env was not found. Copy .env.example to .env and fill it in first.
goto end

:docker_failed
echo Docker Desktop did not start within 3 minutes. Open it manually and run this file again.
goto end

:mysql_failed
echo MySQL did not become ready. Check the logs with:  docker compose logs mysql
goto end

:failed
echo.
echo Something failed above. Copy the error message and ask for help.

:end
echo.
pause
