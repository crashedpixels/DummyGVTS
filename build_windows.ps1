$ErrorActionPreference = "Stop"

Write-Host "==> Setting up Windows build environment..."
python -m venv .build-venv
& .\.build-venv\Scripts\python.exe -m pip install --upgrade pip
& .\.build-venv\Scripts\pip.exe install pyinstaller PySide6 PySide6-Addons

Write-Host "==> Building native Windows OpenVTS executable..."
& .\.build-venv\Scripts\pyinstaller.exe --noconfirm --clean openvts.spec

Write-Host ""
Write-Host "Built: dist\openvts\openvts.exe"
