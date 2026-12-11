@echo off
rem Abre o Leitor de Documentos RH (web) neste computador. Deixe esta janela aberta enquanto usa.
title Leitor de Documentos RH
cd /d "%~dp0"
set PY=python
where python >nul 2>nul || set PY=py -3
start "" http://localhost:5050
%PY% -m http.server 5050 --bind 127.0.0.1
if errorlevel 1 (
  echo.
  echo Nao foi possivel abrir. Causas comuns:
  echo   1. O sistema ja esta aberto em outra janela. Use o navegador em http://localhost:5050
  echo   2. O Python nao esta instalado: https://www.python.org/downloads/
  pause
)
