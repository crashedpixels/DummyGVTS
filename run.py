#!/usr/bin/env python3
"""OpenVTS CLI launcher."""

import argparse
from openvts.app import launch_desktop


def main() -> int:
    parser = argparse.ArgumentParser(description="OpenVTS — Cross-Platform VTubing Studio (Linux, Windows, macOS)")
    parser.add_argument("--port", type=int, default=8766, help="HTTP/WebSocket port (default: 8766)")
    parser.add_argument("--vts-port", type=int, default=21412, help="VTube Studio iOS UDP port (default: 21412)")
    parser.add_argument("--ifm-port", type=int, default=49983, help="iFacialMocap UDP port (default: 49983)")
    parser.add_argument("--no-demo", action="store_true", help="Disable built-in face simulator on startup")
    parser.add_argument("--browser", action="store_true", help="Run headless server only (open in browser/OBS)")
    args = parser.parse_args()

    return launch_desktop(
        http_port=args.port,
        vts_udp_port=args.vts_port,
        ifm_udp_port=args.ifm_port,
        demo_mode=not args.no_demo,
        browser_only=args.browser,
    )


if __name__ == "__main__":
    raise SystemExit(main())
