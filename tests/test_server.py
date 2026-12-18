import asyncio
import base64
import json
import os
import struct
import unittest

from openvts.server import OpenVTSServer, _encode_ws_text, _read_ws_frame


def _free_port() -> int:
    import socket
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class ServerTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        self.port = _free_port()
        # Use port 0 for trackers so tests never collide with a running app.
        self.server = OpenVTSServer(
            http_port=self.port, vts_udp_port=0, ifm_udp_port=0,
            osf_udp_port=0, vmc_udp_port=0, livelink_udp_port=0,
        )
        await self.server.start()

    async def asyncTearDown(self) -> None:
        await self.server.stop()

    async def _request(self, raw: bytes) -> bytes:
        r, w = await asyncio.open_connection("127.0.0.1", self.port)
        w.write(raw)
        await w.drain()
        data = await asyncio.wait_for(r.read(65536), 3)
        w.close()
        return data

    async def test_serves_index(self) -> None:
        data = await self._request(b"GET / HTTP/1.1\r\nHost: x\r\n\r\n")
        self.assertTrue(data.startswith(b"HTTP/1.1 200"))

    async def test_blocks_path_traversal(self) -> None:
        for path in (b"/../server.py", b"/%2e%2e/server.py"):
            data = await self._request(b"GET " + path + b" HTTP/1.1\r\n\r\n")
            self.assertTrue(data.startswith(b"HTTP/1.1 404"), path)

    async def test_vendor_libraries_present(self) -> None:
        for path in (b"/vendor/three/three.module.js", b"/vendor/three-vrm/three-vrm.module.min.js",
                     b"/vendor/pixi/pixi.min.js", b"/vendor/pixi-live2d-display/cubism4.min.js"):
            r, w = await asyncio.open_connection("127.0.0.1", self.port)
            w.write(b"GET " + path + b" HTTP/1.1\r\n\r\n")
            await w.drain()
            status = await asyncio.wait_for(r.readline(), 3)
            w.close()
            self.assertIn(b"200", status, path)

    def _ws_req(self, origin: str | None) -> bytes:
        key = base64.b64encode(os.urandom(16)).decode()
        hdr = f"GET /ws HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n"
        if origin:
            hdr += f"Origin: {origin}\r\n"
        return (hdr + "\r\n").encode()

    async def test_websocket_streams_from_own_origin(self) -> None:
        r, w = await asyncio.open_connection("127.0.0.1", self.port)
        w.write(self._ws_req(f"http://127.0.0.1:{self.port}"))
        await w.drain()
        head = await asyncio.wait_for(r.readuntil(b"\r\n\r\n"), 3)
        self.assertIn(b"101", head)
        types = set()
        for _ in range(3):
            frame = await asyncio.wait_for(_read_ws_frame(r), 3)
            types.add(json.loads(frame[1])["type"])
        self.assertIn("tracking", types)
        w.close()

    async def test_websocket_rejects_foreign_origin(self) -> None:
        data = await self._request(self._ws_req("https://evil.example"))
        self.assertTrue(data.startswith(b"HTTP/1.1 403"))


class FrameTests(unittest.IsolatedAsyncioTestCase):
    async def _parse(self, raw: bytes):
        reader = asyncio.StreamReader()
        reader.feed_data(raw)
        reader.feed_eof()
        return await _read_ws_frame(reader)

    async def test_roundtrip_unmasked(self) -> None:
        self.assertEqual(await self._parse(_encode_ws_text("hi")), (1, b"hi"))

    async def test_masked_frame(self) -> None:
        mask = b"\x01\x02\x03\x04"
        payload = bytes(b ^ mask[i % 4] for i, b in enumerate(b"hello"))
        self.assertEqual(await self._parse(b"\x81\x85" + mask + payload), (1, b"hello"))

    async def test_oversized_frame_rejected(self) -> None:
        self.assertIsNone(await self._parse(b"\x81\x7f" + struct.pack("!Q", 1 << 40)))


if __name__ == "__main__":
    unittest.main()
