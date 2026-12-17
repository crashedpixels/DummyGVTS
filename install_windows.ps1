$ErrorActionPreference = "Stop"

Write-Host "==> Creating Python virtual environment for OpenVTS..."
python -m venv .venv
& .\.venv\Scripts\python.exe -m pip install --upgrade pip
& .\.venv\Scripts\pip.exe install PySide6 PySide6-Addons

Write-Host ""
Write-Host "OpenVTS installed! Launch with:"
Write-Host "  .\.venv\Scripts\python.exe run.py"
Write-Host "Allow UDP ports 21412 and 49983 in Windows Defender Firewall when prompted."
