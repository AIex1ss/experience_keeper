@echo off
rem Запуск приложения без командной строки: двойной щёлчок по этому файлу.
cd /d "%~dp0"
start "" "node_modules\electron\dist\electron.exe" .
