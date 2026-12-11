@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Configurar CODFAX
where node >nul 2>nul || (echo Instale o Node.js 22 ou mais novo em https://nodejs.org e abra de novo. & pause & exit /b 1)
node scripts\configurar.mjs
pause
