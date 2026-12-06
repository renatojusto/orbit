@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js nao encontrado. Instale Node.js 22.13 ou superior e abra novamente.
  pause
  exit /b 1
)
echo Iniciando Orbit. Abra http://127.0.0.1:4310 no navegador.
echo Mantenha esta janela aberta. Para encerrar, pressione Ctrl+C.
node scripts\start.mjs
if errorlevel 1 pause
