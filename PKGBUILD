# Maintainer: OpenVTS Contributors
pkgname=openvts
pkgver=1.0.0
pkgrel=1
pkgdesc="Open-source VTubing Studio for Arch Linux with iPhone ARKit face tracking"
arch=('any')
url="https://github.com/openvts/openvts"
license=('GPL-3.0-or-later')
depends=('python' 'pyside6' 'qt6-webengine')
makedepends=('python-build' 'python-installer' 'python-wheel' 'python-setuptools')
source=()

package() {
  cd "$startdir"
  install -dm755 "$pkgdir/opt/openvts"
  cp -r openvts run.py "$pkgdir/opt/openvts/"

  install -dm755 "$pkgdir/usr/bin"
  cat << 'EOF' > "$pkgdir/usr/bin/openvts"
#!/bin/sh
exec python3 /opt/openvts/run.py "$@"
EOF
  chmod 755 "$pkgdir/usr/bin/openvts"

  install -Dm644 openvts.desktop "$pkgdir/usr/share/applications/openvts.desktop"
}
