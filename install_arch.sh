#!/usr/bin/env bash
set -euo pipefail

echo "==> Installing Arch Linux dependencies (PySide6 + Qt6 WebEngine)..."
sudo pacman -S --needed python pyside6 qt6-webengine

INSTALL_DIR="$HOME/.local/share/openvts"
BIN_DIR="$HOME/.local/bin"
APP_DIR="$HOME/.local/share/applications"

mkdir -p "$INSTALL_DIR" "$BIN_DIR" "$APP_DIR"
cp -r openvts run.py "$INSTALL_DIR/"

cat << EOF > "$BIN_DIR/openvts"
#!/bin/sh
exec python3 "$INSTALL_DIR/run.py" "\$@"
EOF
chmod +x "$BIN_DIR/openvts"

sed "s|Exec=openvts|Exec=$BIN_DIR/openvts|" openvts.desktop > "$APP_DIR/openvts.desktop"

echo ""
echo "OpenVTS installed!"
echo "Run 'openvts' (ensure ~/.local/bin is in your PATH) or launch 'OpenVTS' from your app menu."
echo "If you use ufw, allow iPhone UDP tracking:"
echo "  sudo ufw allow 21412/udp && sudo ufw allow 49983/udp"
