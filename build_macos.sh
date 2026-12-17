#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

echo "==> Setting up macOS build environment..."
python3 -m venv .build-venv
.build-venv/bin/python -m pip install --upgrade pip
.build-venv/bin/pip install pyinstaller PySide6 PySide6-Addons

echo "==> Building OpenVTS.app bundle..."
.build-venv/bin/pyinstaller --noconfirm --clean --windowed openvts.spec

if command -v hdiutil >/dev/null 2>&1; then
  echo "==> Creating OpenVTS-macOS.dmg..."
  hdiutil create -volname "OpenVTS" -srcfolder "dist/openvts.app" -ov -format UDZO "OpenVTS-macOS.dmg"
  echo "Built: OpenVTS-macOS.dmg"
else
  echo "Built: dist/openvts.app"
fi
