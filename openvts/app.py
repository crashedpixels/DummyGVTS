"""PySide6 + QtWebEngine native desktop window for OpenVTS on Arch Linux."""

from __future__ import annotations

import asyncio
import sys
import threading

from .server import OpenVTSServer


def _start_backend_thread(server: OpenVTSServer) -> threading.Thread:
    def _run() -> None:
        loop = asyncio.new_event_loop()
        asyncio.set_event_loop(loop)
        loop.run_until_complete(server.start())
        try:
            loop.run_forever()
        finally:
            loop.run_until_complete(server.stop())
            loop.close()

    t = threading.Thread(target=_run, name="openvts-backend", daemon=True)
    t.start()
    return t


def launch_desktop(
    http_port: int = 8766,
    vts_udp_port: int = 21412,
    ifm_udp_port: int = 49983,
    demo_mode: bool = True,
    browser_only: bool = False,
) -> int:
    """Launch OpenVTS either as a native PySide6 QtWebEngine app or headless browser server."""
    server = OpenVTSServer(
        host="127.0.0.1",
        http_port=http_port,
        vts_udp_port=vts_udp_port,
        ifm_udp_port=ifm_udp_port,
        demo_mode=demo_mode,
    )

    if browser_only:
        async def _main() -> None:
            await server.start()
            print(f"[OpenVTS] Open http://127.0.0.1:{http_port}/ in your browser. Press Ctrl+C to quit.")
            try:
                while True:
                    await asyncio.sleep(3600)
            except (KeyboardInterrupt, asyncio.CancelledError):
                await server.stop()

        try:
            asyncio.run(_main())
        except KeyboardInterrupt:
            pass
        return 0

    try:
        from PySide6.QtCore import QUrl
        from PySide6.QtGui import QColor, QKeySequence, QShortcut
        from PySide6.QtWebEngineWidgets import QWebEngineView
        from PySide6.QtWidgets import QApplication, QMainWindow
    except ImportError as exc:
        print(
            "[OpenVTS] PySide6 / QtWebEngine not found. Falling back to browser server mode.\n"
            f"Install on Arch Linux with: sudo pacman -S pyside6 qt6-webengine\n({exc})"
        )
        return launch_desktop(
            http_port=http_port,
            vts_udp_port=vts_udp_port,
            ifm_udp_port=ifm_udp_port,
            demo_mode=demo_mode,
            browser_only=True,
        )

    _start_backend_thread(server)

    app = QApplication(sys.argv)
    app.setApplicationName("OpenVTS")
    app.setOrganizationName("OpenVTS")

    window = QMainWindow()
    window.setWindowTitle("OpenVTS — Open-Source VTubing Studio")
    window.resize(1380, 860)
    window.setMinimumSize(960, 620)

    view = QWebEngineView(window)
    view.page().setBackgroundColor(QColor("#0b0d14"))
    view.load(QUrl(f"http://127.0.0.1:{http_port}/"))
    window.setCentralWidget(view)

    # F11 toggles fullscreen for clean capture
    fs_shortcut = QShortcut(QKeySequence("F11"), window)
    fs_shortcut.activated.connect(
        lambda: window.showNormal() if window.isFullScreen() else window.showFullScreen()
    )

    window.show()
    return app.exec()
