# OpenVTS — Cross-Platform Open-Source VTubing Studio (Linux, Windows, macOS)

OpenVTS is an open-source native desktop VTubing application with a VTube Studio-inspired glassmorphic UI, a **Live In-App 2D Model & Rig Editor**, 3D VRM support, **iPhone ARKit face tracking**, and native **OBS Studio** integration.

## Features
- **Live 2D Model & Rig Editor (Zero Export/Reload)**:
  - Edit part dimensions (`Scale X`, `Scale Y`, `Offset X/Y`, `Rotation`, `Opacity`, `Parallax Depth`) live while tracking.
  - Add built-in accessories (`Halo`, `Glasses`, `Horns`, `Headset`, `Bow`) or upload custom `PNG/SVG/WebP` layers anchored to `head` or `body` so they move with your face.
  - Export and import `.ovts` rig presets anytime.
- **iPhone Face Tracking (52 ARKit Blendshapes)**:
  - **VTube Studio (iOS)** UDP protocol on port `21412`
  - **iFacialMocap** UDP protocol on port `49983`
  - Also accepts **OpenSeeFace** (UDP `11573`), **VMC protocol** (UDP `39539`) and **Live Link Face** (UDP `11111`)
  - Adaptive **One-Euro Filter** for smooth, low-latency head & facial motion
- **3D VRM + 2D Rigged Pipeline**:
  - Built-in **2D Rigged Kitsune Avatar** with spring-damper hair/ear physics (works offline)
  - Three.js, three-vrm and the Live2D renderer are bundled in `openvts/web/vendor/` (MIT), so 3D and Live2D work offline. Webcam (MediaPipe) tracking still downloads its model on first use.
  - Custom **2D PNG Puppet** loader & **3D VRM** loader (`Three.js` + `@pixiv/three-vrm`)
- **Cross-Platform Native + OBS Browser Source**:
  - Native desktop builds for **Linux (AppImage / Arch `makepkg`)**, **Windows (`.exe`)**, and **macOS (`.app` / `.dmg`)**
  - Built-in **OBS Browser Source** endpoint (`http://127.0.0.1:8766/?obs=1`) with true alpha transparency

## Quick Start by Platform

### Linux (Portable AppImage or Arch Linux)
```bash
# Portable AppImage (Arch, Ubuntu, Fedora, SteamOS)
chmod +x build_appimage.sh && ./build_appimage.sh
./OpenVTS-x86_64.AppImage

# Or native Arch Linux install / package
./install_arch.sh   # or: makepkg -si
```

### Windows (PowerShell)
```powershell
.\install_windows.ps1
.\.venv\Scripts\python.exe run.py
# Or build standalone dist\openvts\openvts.exe:
.\build_windows.ps1
```

### macOS
```bash
chmod +x install_macos.sh build_macos.sh
./install_macos.sh
.venv/bin/python run.py
# Or build OpenVTS.app / OpenVTS-macOS.dmg:
./build_macos.sh
```

## Connecting Your iPhone
1. Ensure your iPhone and PC/Mac are on the same Wi-Fi/LAN.
2. Allow UDP ports `21412` and `49983` through your firewall.
3. Open **VTube Studio** (iOS) or **iFacialMocap** on your iPhone, enter the IP shown in OpenVTS's **iPhone** tab, and enable streaming.
