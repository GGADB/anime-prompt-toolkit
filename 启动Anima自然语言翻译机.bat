@echo off
title Anima Translator
set "PY=%ANIMA_PYTHON%"
if not defined PY set "PY=python"
"%PY%" "%~dp0Anima·­Òë»ú\server.py" %*
pause
