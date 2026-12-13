@echo off
rem Desktop Snow launcher: installs PySide6 if missing, then starts the snow.
cd /d "%~dp0"
python -c "import PySide6" 2>nul || python -m pip install -r requirements.txt
for %%I in (pythonw.exe) do set "PYW=%%~$PATH:I"
if defined PYW (
    start "" "%PYW%" "%~dp0snow_desktop.py" %*
) else (
    start "" python "%~dp0snow_desktop.py" %*
)
