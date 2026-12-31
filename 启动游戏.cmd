@echo off
chcp 65001 >nul
setlocal EnableExtensions
cd /d "%~dp0"

if "%PORT%"=="" set "PORT=3000"
if not "%DABAO_PORT%"=="" set "PORT=%DABAO_PORT%"

set "NODE_EXE="
for %%I in (node.exe) do if not "%%~$PATH:I"=="" set "NODE_EXE=%%~$PATH:I"
if not defined NODE_EXE (
  for /d %%D in ("%USERPROFILE%\.dsh\dsh-runtimes\*") do (
    if exist "%%~fD\dependencies\node\bin\node.exe" set "NODE_EXE=%%~fD\dependencies\node\bin\node.exe"
  )
)
if not defined NODE_EXE (
  echo.
  echo 打堡需要 Node.js 20 或更高版本。
  echo 请先安装 Node.js：https://nodejs.org/ 然后重新双击本文件。
  echo.
  pause
  exit /b 1
)

echo 正在启动打堡... 浏览器会自动打开 http://localhost:%PORT%/
if not defined DABAO_NO_OPEN start "" /b powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Milliseconds 1300; Start-Process 'http://localhost:%PORT%/'"
"%NODE_EXE%" server.js
if errorlevel 1 (
  echo.
  echo 服务器未能正常启动，请查看上面的提示。常见原因：端口 %PORT% 已被占用。
  pause
)
endlocal
