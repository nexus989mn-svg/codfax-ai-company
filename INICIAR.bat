@echo off
chcp 65001 >nul
cd /d "%~dp0"
title CODFAX
where node >nul 2>nul || (echo Instale o Node.js 22 ou mais novo em https://nodejs.org e abra de novo. & pause & exit /b 1)
if not exist node_modules (echo Instalando, so na primeira vez... & call npm ci || (pause & exit /b 1))
set CODFAX_OPEN=1
node scripts\local.mjs
pause
