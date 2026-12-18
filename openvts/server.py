"""Pure-stdlib asyncio HTTP + RFC 6455 WebSocket server and multi-tracker hub."""

from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import mimetypes
import struct
import time
from pathlib import Path
from typing import Any, Dict, Set
from urllib.parse import unquote

from .tracking.receiver import TrackingReceiver, get_local_lan_ip
from .tracking.simulator import FaceSimulator

_WS_MAGIC = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
_WEB_DIR = Path(__file__).resolve().parent / "web"
_MAX_WS_FRAME = 1 << 20  # 1 MiB: commands are small JSON messages
_LAN_IP_TTL = 10.0


def _encode_ws_text(text: str) -> bytes:
    payload = text.encode("utf-8")
    length = len(payload)
    header = bytearray([0x81])  # FIN + text frame
    if length < 126:
        header.append(length)
    elif length < 65536:
        header.append(126)
        header.extend(struct.pack("!H", length))
    else:
        header.append(127)
        header.extend(struct.pack("!Q", length))
    return bytes(header) + payload


async def _read_ws_frame(reader: asyncio.StreamReader) -> tuple[int, bytes] | None:
    try:
        hdr = await reader.readexactly(2)
    except (asyncio.IncompleteReadError, ConnectionError):
        return None

    opcode = hdr[0] & 0x0F
    masked = bool(hdr[1] & 0x80)
    length = hdr[1] & 0x7F

    if length == 126:
        length = struct.unpack("!H", await reader.readexactly(2))[0]
    elif length == 127:
        length = struct.unpack("!Q", await reader.readexactly(8))[0]

    if length > _MAX_WS_FRAME:
        return None
    mask_key = await reader.readexactly(4) if masked else b""
    data = bytearray(await reader.readexactly(length))
    if masked:
        for i in range(length):
            data[i] ^= mask_key[i % 4]
    return opcode, bytes(data)


class OpenVTSServer:
    """Serves the web UI/OBS renderer and streams 60Hz multi-tracker data over WebSockets."""

    def __init__(
        self,
        host: str = "127.0.0.1",
        http_port: int = 8766,
        vts_udp_port: int = 21412,
        ifm_udp_port: int = 49983,
        osf_udp_port: int = 11573,
        vmc_udp_port: int = 39539,
        livelink_udp_port: int = 11111,
        demo_mode: bool = True,
    ) -> None:
        self.host = host
        self.http_port = http_port
        self.receiver = TrackingReceiver(
            vts_port=vts_udp_port,
            ifm_port=ifm_udp_port,
            osf_port=osf_udp_port,
            vmc_port=vmc_udp_port,
            livelink_port=livelink_udp_port,
        )
        self.simulator = FaceSimulator()
        self.simulator_enabled = demo_mode
        self._clients: Set[asyncio.StreamWriter] = set()
        self._server: asyncio.AbstractServer | None = None
        self._loop_task: asyncio.Task | None = None
        self._running = False
        self._lan_ip = "127.0.0.1"
        self._lan_ip_at = 0.0
        self.shared_state: Dict[str, Any] = {
            "activeExpression": "neutral",
            "smoothing": 0.35,
            "sensitivity": 1.0,
        }

    async def start(self) -> None:
        self._running = True
        await self.receiver.start()
        self._server = await asyncio.start_server(
            self._handle_connection, self.host, self.http_port
        )
        self._loop_task = asyncio.create_task(self._broadcast_loop())
        lan_ip = get_local_lan_ip()
        print(f"[OpenVTS] UI & OBS Browser Source: http://{self.host}:{self.http_port}/")
        for name, port in self.receiver.ports.items():
            status = "listening" if self.receiver.bound_ports.get(name) else "unavailable"
            print(f"[OpenVTS] Tracker {name:14s} UDP {lan_ip}:{port} ({status})")

    async def stop(self) -> None:
        self._running = False
        if self._loop_task:
            self._loop_task.cancel()
        self.receiver.stop()
        for writer in list(self._clients):
            writer.close()
        self._clients.clear()
        if self._server:
            self._server.close()
            await self._server.wait_closed()

    def _cached_lan_ip(self) -> str:
        now = time.monotonic()
        if now - self._lan_ip_at > _LAN_IP_TTL:
            self._lan_ip = get_local_lan_ip()
            self._lan_ip_at = now
        return self._lan_ip

    async def _broadcast_loop(self) -> None:
        interval = 1.0 / 60.0
        while self._running:
            t0 = time.monotonic()
            now_wall = time.time()
            tracker_active = (now_wall - self.receiver.last_packet_time) < 1.5

            if tracker_active:
                frame = self.receiver.last_frame
            elif self.simulator_enabled:
                frame = self.simulator.next_frame()
            else:
                frame = self.receiver.last_frame

            trackers_info = {
                name: {
                    "port": port,
                    "bound": self.receiver.bound_ports.get(name, False),
                    "enabled": self.receiver.enabled_trackers.get(name, True),
                    "packets": self.receiver.per_source_packets.get(name, 0),
                    "active": (now_wall - self.receiver.per_source_last_time.get(name, 0.0)) < 1.5,
                }
                for name, port in self.receiver.ports.items()
            }

            payload = json.dumps(
                {
                    "type": "tracking",
                    "frame": frame.to_dict(),
                    "status": {
                        "lanIp": self._cached_lan_ip(),
                        "vtsPort": self.receiver.vts_port,
                        "ifmPort": self.receiver.ifm_port,
                        "iphoneConnected": tracker_active,
                        "trackerActive": tracker_active,
                        "activeSource": frame.source,
                        "senderIp": self.receiver.last_sender_ip,
                        "hz": self.receiver.current_hz,
                        "packets": self.receiver.packets_received,
                        "simulatorEnabled": self.simulator_enabled,
                        "smoothing": self.receiver.smoother.smoothing,
                        "trackers": trackers_info,
                    },
                }
            )
            await self._broadcast_text(payload)
            elapsed = time.monotonic() - t0
            await asyncio.sleep(max(0.002, interval - elapsed))

    async def _broadcast_text(self, text: str) -> None:
        if not self._clients:
            return
        packet = _encode_ws_text(text)
        writers = list(self._clients)

        async def _send(writer: asyncio.StreamWriter) -> bool:
            try:
                writer.write(packet)
                await asyncio.wait_for(writer.drain(), timeout=1.0)
                return True
            except (ConnectionError, RuntimeError, asyncio.TimeoutError):
                return False

        # Send to all clients concurrently so one slow client (e.g. a hidden
        # OBS source) cannot stall the others; drop clients that time out.
        results = await asyncio.gather(*(_send(w) for w in writers))
        for writer, ok in zip(writers, results):
            if not ok:
                self._clients.discard(writer)
                writer.close()

    async def _handle_connection(
        self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter
    ) -> None:
        try:
            raw_head = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), timeout=5.0)
        except Exception:
            writer.close()
            return

        lines = raw_head.decode("utf-8", errors="ignore").split("\r\n")
        if not lines:
            writer.close()
            return

        request_line = lines[0].split(" ")
        if len(request_line) < 2:
            writer.close()
            return

        path = request_line[1].split("?")[0]
        headers: Dict[str, str] = {}
        for line in lines[1:]:
            if ":" in line:
                k, v = line.split(":", 1)
                headers[k.strip().lower()] = v.strip()

        if path == "/ws" and headers.get("upgrade", "").lower() == "websocket":
            if not self._origin_allowed(headers.get("origin")):
                writer.write(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                await writer.drain()
                writer.close()
                return
            await self._handle_websocket(reader, writer, headers)
        else:
            await self._handle_http(writer, path)

    def _origin_allowed(self, origin: str | None) -> bool:
        """Block other websites from driving the local server via WebSocket.

        Requests without an Origin (Qt WebEngine, OBS, native tools) and
        requests from this server's own page are allowed.
        """
        if not origin:
            return True
        return origin in (
            f"http://127.0.0.1:{self.http_port}",
            f"http://localhost:{self.http_port}",
        )

    async def _handle_http(self, writer: asyncio.StreamWriter, path: str) -> None:
        path = unquote(path)
        rel = "index.html" if path in ("/", "") else path.lstrip("/")
        target = (_WEB_DIR / rel).resolve()
        if not target.is_relative_to(_WEB_DIR.resolve()) or not target.is_file():
            resp = b"HTTP/1.1 404 Not Found\r\nContent-Length: 9\r\nConnection: close\r\n\r\nNot Found"
            writer.write(resp)
            await writer.drain()
            writer.close()
            return

        mime, _ = mimetypes.guess_type(str(target))
        mime = mime or "application/octet-stream"
        body = target.read_bytes()
        header = (
            f"HTTP/1.1 200 OK\r\n"
            f"Content-Type: {mime}; charset=utf-8\r\n"
            f"Content-Length: {len(body)}\r\n"
            f"Cache-Control: no-cache\r\n"
            f"Connection: close\r\n\r\n"
        ).encode("utf-8")
        writer.write(header + body)
        await writer.drain()
        writer.close()

    async def _handle_websocket(
        self,
        reader: asyncio.StreamReader,
        writer: asyncio.StreamWriter,
        headers: Dict[str, str],
    ) -> None:
        key = headers.get("sec-websocket-key", "")
        accept = base64.b64encode(
            hashlib.sha1((key + _WS_MAGIC).encode("utf-8")).digest()
        ).decode("ascii")
        handshake = (
            "HTTP/1.1 101 Switching Protocols\r\n"
            "Upgrade: websocket\r\n"
            "Connection: Upgrade\r\n"
            f"Sec-WebSocket-Accept: {accept}\r\n\r\n"
        ).encode("utf-8")
        writer.write(handshake)
        await writer.drain()

        self._clients.add(writer)
        try:
            writer.write(_encode_ws_text(json.dumps({"type": "state", "state": self.shared_state})))
            await writer.drain()
            while self._running:
                frame = await _read_ws_frame(reader)
                if frame is None:
                    break
                opcode, data = frame
                if opcode == 0x8:
                    break
                if opcode == 0x9:
                    writer.write(b"\x8A\x00")
                    await writer.drain()
                elif opcode == 0x1:
                    await self._handle_ws_command(data.decode("utf-8", errors="ignore"))
        except Exception:
            pass
        finally:
            self._clients.discard(writer)
            writer.close()

    async def _handle_ws_command(self, raw: str) -> None:
        try:
            msg = json.loads(raw)
        except json.JSONDecodeError:
            return
        cmd = msg.get("type")
        if cmd == "set_smoothing":
            val = float(msg.get("value", 0.35))
            self.receiver.smoother.smoothing = val
            self.shared_state["smoothing"] = val
        elif cmd == "set_simulator":
            self.simulator_enabled = bool(msg.get("enabled", True))
        elif cmd == "set_tracker_enabled":
            name = str(msg.get("name", ""))
            if name in self.receiver.enabled_trackers:
                self.receiver.enabled_trackers[name] = bool(msg.get("enabled", True))
        elif cmd == "sync_state":
            patch = msg.get("state") or {}
            if isinstance(patch, dict):
                self.shared_state.update(patch)
                await self._broadcast_text(
                    json.dumps({"type": "state", "state": self.shared_state})
                )
