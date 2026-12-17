#!/usr/bin/env bash
set -euo pipefail

# Builds a portable OpenVTS-x86_64.AppImage for Arch, Ubuntu, Fedora, SteamOS, etc.
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

BUILD_VENV="$ROOT_DIR/.build-venv"
APPDIR="$ROOT_DIR/OpenVTS.AppDir"
OUT_APPIMAGE="$ROOT_DIR/OpenVTS-x86_64.AppImage"

echo "==> Setting up isolated build environment..."
python3 -m venv "$BUILD_VENV"
"$BUILD_VENV/bin/pip" install --upgrade pip
"$BUILD_VENV/bin/pip" install pyinstaller PySide6 PySide6-Addons

echo "==> Freezing native OpenVTS binary with PyInstaller..."
"$BUILD_VENV/bin/pyinstaller" --noconfirm --clean openvts.spec

echo "==> Assembling OpenVTS.AppDir..."
rm -rf "$APPDIR"
mkdir -p "$APPDIR/usr/bin" "$APPDIR/usr/share/applications" "$APPDIR/usr/share/icons/hicolor/scalable/apps"

cp -r dist/openvts/* "$APPDIR/usr/bin/"
cp openvts.desktop "$APPDIR/openvts.desktop"
cp openvts.desktop "$APPDIR/usr/share/applications/openvts.desktop"
cp openvts.svg "$APPDIR/openvts.svg"
cp openvts.svg "$APPDIR/usr/share/icons/hicolor/scalable/apps/openvts.svg"

cat << 'EOF' > "$APPDIR/AppRun"
#!/usr/bin/env bash
HERE="$(dirname "$(readlink -f "${0}")")"
export QTWEBENGINE_DISABLE_SANDBOX="${QTWEBENGINE_DISABLE_SANDBOX:-1}"
exec "$HERE/usr/bin/openvts" "$@"
EOF
chmod +x "$APPDIR/AppRun"

APPIMAGETOOL="$(command -v appimagetool || true)"
if [[ -z "$APPIMAGETOOL" ]]; then
  APPIMAGETOOL="$ROOT_DIR/.appimagetool-x86_64.AppImage"
  if [[ ! -f "$APPIMAGETOOL" ]]; then
    echo "==> Downloading appimagetool..."
    curl -fL "https://github.com/AppImage/appimagetool/releases/download/continuous/appimagetool-x86_64.AppImage" -o "$APPIMAGETOOL"
    chmod +x "$APPIMAGETOOL"
  fi
fi

echo "==> Packaging $OUT_APPIMAGE..."
ARCH=x86_64 "$APPIMAGETOOL" --appimage-extract-and-run "$APPDIR" "$OUT_APPIMAGE"
chmod +x "$OUT_APPIMAGE"

echo ""
echo "Built: $OUT_APPIMAGE"
echo "Run on any x86_64 Linux distro with: ./OpenVTS-x86_64.AppImage"
