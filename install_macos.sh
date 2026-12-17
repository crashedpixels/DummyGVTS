#!/usr/bin/env bash
set -euo pipefail

echo "==> Creating Python virtual environment for OpenVTS on macOS..."
python3 -m venv .venv
.venv/bin/python -m pip install --upgrade pip
.venv/bin/pip install PySide6 PySide6-Addons

echo ""
echo "OpenVTS installed! Launch with:"
echo "  .venv/bin/python run.py"
