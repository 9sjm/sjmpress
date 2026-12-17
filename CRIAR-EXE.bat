@echo off
chcp 65001 >nul
title SJMpress - criando o aplicativo
cd /d "%~dp0"
echo.
echo  ==============================================
echo    SJMpress - gerando o SJMpress.exe
echo  ==============================================
echo.
where node >nul 2>nul
if errorlevel 1 (
  echo  Voce precisa instalar o Node.js primeiro ^(e gratis^):
  echo  https://nodejs.org  ^(baixe a versao LTS e instale^)
  echo  Depois de instalar, de dois cliques neste arquivo de novo.
  echo.
  start https://nodejs.org
  pause
  exit /b 1
)
echo  [1/3] Baixando componentes ^(so na primeira vez, pode demorar uns minutos^)...
call npm install
if errorlevel 1 goto erro
echo.
echo  [2/3] Preparando o FFmpeg...
call npm run setup
if errorlevel 1 goto erro
echo.
echo  [3/3] Criando o aplicativo...
call npm run pack
if errorlevel 1 goto erro
echo.
echo  Pronto! Abrindo a pasta com o SJMpress.exe...
start "" "%~dp0release\SJMpress-win32-x64"
pause
exit /b 0
:erro
echo.
echo  Algo deu errado. Confira sua internet e tente de novo.
pause
exit /b 1
