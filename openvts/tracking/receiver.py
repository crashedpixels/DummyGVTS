"""Multi-protocol VTubing face & motion tracking receiver for OpenVTS.

Supports pure-stdlib reception of:
- VTube Studio iOS / MeowFace (UDP 21412, JSON)
- iFacialMocap / Facemotion3D (UDP 49983, pipe-delimited text)
- OpenSeeFace (UDP 11573, binary float/int struct)
- VMC Protocol / OSC (UDP 39539, /VMC/Ext/Blend/Val & /VMC/Ext/Bone/Pos)
- Unreal Live Link Face (UDP 11111, binary ARKit packet)
"""

from __future__ import annotations

import asyncio
import json
import math
import socket
import struct
import time
from dataclasses import asdict, dataclass, field
from typing import Callable, Dict, List, Optional, Tuple

from .smoothing import TrackingSmoother

ARKIT_BLENDSHAPES = (
    "browDownLeft", "browDownRight", "browInnerUp", "browOuterUpLeft", "browOuterUpRight",
    "cheekPuff", "cheekSquintLeft", "cheekSquintRight",
    "eyeBlinkLeft", "eyeBlinkRight", "eyeLookDownLeft", "eyeLookDownRight",
    "eyeLookInLeft", "eyeLookInRight", "eyeLookOutLeft", "eyeLookOutRight",
    "eyeLookUpLeft", "eyeLookUpRight", "eyeSquintLeft", "eyeSquintRight",
    "eyeWideLeft", "eyeWideRight",
    "jawForward", "jawLeft", "jawOpen", "jawRight",
    "mouthClose", "mouthDimpleLeft", "mouthDimpleRight", "mouthFrownLeft", "mouthFrownRight",
    "mouthFunnel", "mouthLeft", "mouthLowerDownLeft", "mouthLowerDownRight",
    "mouthPressLeft", "mouthPressRight", "mouthPucker", "mouthRight",
    "mouthRollLower", "mouthRollUpper", "mouthShrugLower", "mouthShrugUpper",
    "mouthSmileLeft", "mouthSmileRight", "mouthStretchLeft", "mouthStretchRight",
    "mouthUpperUpLeft", "mouthUpperUpRight",
    "noseSneerLeft", "noseSneerRight", "tongueOut",
)

# Canonical camelCase lookup for case-insensitive VTS/iFacialMocap/VMC keys
_CANONICAL_BS: Dict[str, str] = {name.lower(): name for name in ARKIT_BLENDSHAPES}

# VMC / VRM common blendshape aliases mapped to ARKit names
_VMC_ALIASES: Dict[str, str] = {
    "blink": "eyeBlinkLeft",
    "blink_l": "eyeBlinkLeft",
    "blink_r": "eyeBlinkRight",
    "blinkleft": "eyeBlinkLeft",
    "blinkright": "eyeBlinkRight",
    "a": "jawOpen",
    "aa": "jawOpen",
    "o": "mouthFunnel",
    "ou": "mouthPucker",
    "u": "mouthPucker",
    "joy": "mouthSmileLeft",
    "fun": "mouthSmileLeft",
    "happy": "mouthSmileLeft",
    "angry": "browDownLeft",
    "sorrow": "mouthFrownLeft",
    "sad": "mouthFrownLeft",
    "surprised": "eyeWideLeft",
}


@dataclass
class Vec3:
    x: float = 0.0
    y: float = 0.0
    z: float = 0.0


@dataclass
class TrackingFrame:
    timestamp: float = field(default_factory=time.time)
    source: str = "none"  # "vts_ios", "ifacialmocap", "openseeface", "vmc", "livelink", "webcam", "mic", "simulator"
    face_found: bool = False
    head_rot: Vec3 = field(default_factory=Vec3)   # pitch (x), yaw (y), roll (z) in degrees
    head_pos: Vec3 = field(default_factory=Vec3)   # x, y, z in meters/normalized
    eye_left: Vec3 = field(default_factory=Vec3)
    eye_right: Vec3 = field(default_factory=Vec3)
    blendshapes: Dict[str, float] = field(default_factory=dict)

    def to_dict(self) -> dict:
        return {
            "timestamp": self.timestamp,
            "source": self.source,
            "faceFound": self.face_found,
            "headRot": asdict(self.head_rot),
            "headPos": asdict(self.head_pos),
            "eyeLeft": asdict(self.eye_left),
            "eyeRight": asdict(self.eye_right),
            "blendshapes": self.blendshapes,
        }


def _normalize_bs_name(raw_key: str) -> str:
    cleaned = raw_key.strip()
    if cleaned.endswith("_L"):
        cleaned = cleaned[:-2] + "Left"
    elif cleaned.endswith("_R"):
        cleaned = cleaned[:-2] + "Right"
    low = cleaned.lower()
    if low in _CANONICAL_BS:
        return _CANONICAL_BS[low]
    if low in _VMC_ALIASES:
        return _VMC_ALIASES[low]
    return cleaned[0].lower() + cleaned[1:] if cleaned else cleaned


def _quat_to_euler_deg(qx: float, qy: float, qz: float, qw: float) -> Tuple[float, float, float]:
    """Convert quaternion (x, y, z, w) to Euler degrees (pitch, yaw, roll)."""
    sinr_cosp = 2.0 * (qw * qx + qy * qz)
    cosr_cosp = 1.0 - 2.0 * (qx * qx + qy * qy)
    pitch = math.atan2(sinr_cosp, cosr_cosp)

    sinp = 2.0 * (qw * qy - qz * qx)
    if abs(sinp) >= 1.0:
        yaw = math.copysign(math.pi / 2.0, sinp)
    else:
        yaw = math.asin(sinp)

    siny_cosp = 2.0 * (qw * qz + qx * qy)
    cosy_cosp = 1.0 - 2.0 * (qy * qy + qz * qz)
    roll = math.atan2(siny_cosp, cosy_cosp)

    return math.degrees(pitch), math.degrees(yaw), math.degrees(roll)


def parse_vts_ios_packet(payload: bytes) -> Optional[TrackingFrame]:
    """Parse a VTube Studio iOS / MeowFace UDP JSON packet (port 21412)."""
    try:
        data = json.loads(payload.decode("utf-8", errors="ignore"))
    except (json.JSONDecodeError, UnicodeDecodeError):
        return None

    if not isinstance(data, dict) or ("BlendShapes" not in data and "FaceFound" not in data):
        return None

    rot = data.get("Rotation") or {}
    pos = data.get("Position") or {}
    eye_l = data.get("EyeLeft") or {}
    eye_r = data.get("EyeRight") or {}

    blendshapes: Dict[str, float] = {}
    for item in data.get("BlendShapes") or []:
        if isinstance(item, dict) and "k" in item and "v" in item:
            key = _normalize_bs_name(str(item["k"]))
            try:
                blendshapes[key] = max(0.0, min(1.0, float(item["v"])))
            except (TypeError, ValueError):
                pass

    return TrackingFrame(
        timestamp=time.time(),
        source="vts_ios",
        face_found=bool(data.get("FaceFound", True)),
        head_rot=Vec3(float(rot.get("x", 0.0)), float(rot.get("y", 0.0)), float(rot.get("z", 0.0))),
        head_pos=Vec3(float(pos.get("x", 0.0)), float(pos.get("y", 0.0)), float(pos.get("z", 0.0))),
        eye_left=Vec3(float(eye_l.get("x", 0.0)), float(eye_l.get("y", 0.0)), float(eye_l.get("z", 0.0))),
        eye_right=Vec3(float(eye_r.get("x", 0.0)), float(eye_r.get("y", 0.0)), float(eye_r.get("z", 0.0))),
        blendshapes=blendshapes,
    )


def parse_ifacialmocap_packet(payload: bytes) -> Optional[TrackingFrame]:
    """Parse an iFacialMocap / Facemotion3D UDP packet (port 49983)."""
    text = payload.decode("utf-8", errors="ignore").strip()
    if not text or ("|" not in text and "=" not in text):
        return None

    blendshapes: Dict[str, float] = {}
    head_rot = Vec3()
    head_pos = Vec3()
    eye_left = Vec3()
    eye_right = Vec3()

    for part in text.split("|"):
        part = part.strip()
        if not part:
            continue
        if part.startswith("=head#"):
            vals = part[len("=head#"):].split(",")
            if len(vals) >= 3:
                try:
                    head_rot = Vec3(float(vals[0]), float(vals[1]), float(vals[2]))
                    if len(vals) >= 6:
                        head_pos = Vec3(float(vals[3]), float(vals[4]), float(vals[5]))
                except ValueError:
                    pass
        elif part.startswith("leftEye#"):
            vals = part[len("leftEye#"):].split(",")
            if len(vals) >= 3:
                try:
                    eye_left = Vec3(float(vals[0]), float(vals[1]), float(vals[2]))
                except ValueError:
                    pass
        elif part.startswith("rightEye#"):
            vals = part[len("rightEye#"):].split(",")
            if len(vals) >= 3:
                try:
                    eye_right = Vec3(float(vals[0]), float(vals[1]), float(vals[2]))
                except ValueError:
                    pass
        elif "-" in part:
            k, _, v_str = part.rpartition("-")
            if k:
                try:
                    val = float(v_str)
                    if val > 1.0:
                        val /= 100.0
                    blendshapes[_normalize_bs_name(k)] = max(0.0, min(1.0, val))
                except ValueError:
                    pass

    if not blendshapes:
        return None

    return TrackingFrame(
        timestamp=time.time(),
        source="ifacialmocap",
        face_found=True,
        head_rot=head_rot,
        head_pos=head_pos,
        eye_left=eye_left,
        eye_right=eye_right,
        blendshapes=blendshapes,
    )


def parse_openseeface_packet(payload: bytes) -> Optional[TrackingFrame]:
    """Parse an OpenSeeFace UDP binary packet (port 11573).

    Header layout (little-endian):
      double time (8), int32 id (4), float w (4), float h (4),
      float right_eye_open (4), float left_eye_open (4),
      byte got_3d_points (1), float fit_3d_error (4),
      float qx,qy,qz,qw (16), float euler_x,euler_y,euler_z (12),
      float tx,ty,tz (12)  => 73 bytes minimum.
    """
    if len(payload) < 73:
        return None
    try:
        offset = 0
        _ts, _face_id, _w, _h, eye_r_open, eye_l_open = struct.unpack_from("<dIffff", payload, offset)
        offset += 28
        got_3d = struct.unpack_from("<B", payload, offset)[0]
        offset += 1
        _fit_err = struct.unpack_from("<f", payload, offset)[0]
        offset += 4
        qx, qy, qz, qw = struct.unpack_from("<ffff", payload, offset)
        offset += 16
        ex, ey, ez = struct.unpack_from("<fff", payload, offset)
        offset += 12
        tx, ty, tz = struct.unpack_from("<fff", payload, offset)
    except struct.error:
        return None

    # Sanity check values to avoid misidentifying other UDP binary packets
    if not (-1.1 <= qw <= 1.1 and -1.1 <= qx <= 1.1):
        return None

    # Use Euler if finite, otherwise derive from quaternion
    if math.isfinite(ex) and math.isfinite(ey) and math.isfinite(ez) and (abs(ex) + abs(ey) + abs(ez) < 180):
        rx, ry, rz = ex, ey, ez
    else:
        rx, ry, rz = _quat_to_euler_deg(qx, qy, qz, qw)

    bs: Dict[str, float] = {
        "eyeBlinkLeft": max(0.0, min(1.0, 1.0 - eye_l_open)),
        "eyeBlinkRight": max(0.0, min(1.0, 1.0 - eye_r_open)),
    }

    return TrackingFrame(
        timestamp=time.time(),
        source="openseeface",
        face_found=bool(got_3d or eye_l_open >= 0.0),
        head_rot=Vec3(rx, ry, rz),
        head_pos=Vec3(tx, ty, tz),
        blendshapes=bs,
    )


def _read_osc_string(buf: bytes, offset: int) -> Tuple[str, int]:
    end = buf.index(b"\x00", offset)
    s = buf[offset:end].decode("utf-8", errors="ignore")
    next_off = (end + 4) & ~3
    return s, next_off


def _parse_single_osc_message(buf: bytes) -> Optional[Tuple[str, List]]:
    if not buf.startswith(b"/"):
        return None
    try:
        address, off = _read_osc_string(buf, 0)
        if off >= len(buf) or buf[off:off + 1] != b",":
            return address, []
        typetags, off = _read_osc_string(buf, off)
        args: List = []
        for tag in typetags[1:]:
            if tag == "f" and off + 4 <= len(buf):
                args.append(struct.unpack_from(">f", buf, off)[0])
                off += 4
            elif tag == "i" and off + 4 <= len(buf):
                args.append(struct.unpack_from(">i", buf, off)[0])
                off += 4
            elif tag == "s":
                s, off = _read_osc_string(buf, off)
                args.append(s)
            elif tag == "T":
                args.append(True)
            elif tag == "F":
                args.append(False)
        return address, args
    except (ValueError, struct.error):
        return None


def parse_osc_messages(payload: bytes) -> List[Tuple[str, List]]:
    """Parse an OSC message or #bundle packet using only Python stdlib."""
    if payload.startswith(b"#bundle\x00"):
        messages: List[Tuple[str, List]] = []
        off = 16  # skip '#bundle\0' + 8-byte timetag
        while off + 4 <= len(payload):
            size = struct.unpack_from(">I", payload, off)[0]
            off += 4
            if size <= 0 or off + size > len(payload):
                break
            chunk = payload[off:off + size]
            off += size
            if chunk.startswith(b"#bundle\x00"):
                messages.extend(parse_osc_messages(chunk))
            else:
                msg = _parse_single_osc_message(chunk)
                if msg:
                    messages.append(msg)
        return messages

    msg = _parse_single_osc_message(payload)
    return [msg] if msg else []


def parse_vmc_packet(payload: bytes, state: Optional[TrackingFrame] = None) -> Optional[TrackingFrame]:
    """Parse VMC Protocol OSC packets (port 39539) into a TrackingFrame."""
    messages = parse_osc_messages(payload)
    if not messages:
        return None

    frame = TrackingFrame(
        timestamp=time.time(),
        source="vmc",
        face_found=True,
        head_rot=Vec3(state.head_rot.x, state.head_rot.y, state.head_rot.z) if state else Vec3(),
        head_pos=Vec3(state.head_pos.x, state.head_pos.y, state.head_pos.z) if state else Vec3(),
        blendshapes=dict(state.blendshapes) if state else {},
    )
    updated = False

    for address, args in messages:
        if address == "/VMC/Ext/Blend/Val" and len(args) >= 2:
            key = _normalize_bs_name(str(args[0]))
            try:
                val = max(0.0, min(1.0, float(args[1])))
                frame.blendshapes[key] = val
                if str(args[0]).lower() == "blink":
                    frame.blendshapes["eyeBlinkRight"] = val
                if str(args[0]).lower() in ("joy", "fun", "happy"):
                    frame.blendshapes["mouthSmileRight"] = val
                updated = True
            except (TypeError, ValueError):
                pass
        elif address == "/VMC/Ext/Bone/Pos" and len(args) >= 8:
            bone = str(args[0]).lower()
            if bone in ("head", "neck"):
                try:
                    px, py, pz, qx, qy, qz, qw = [float(a) for a in args[1:8]]
                    rx, ry, rz = _quat_to_euler_deg(qx, qy, qz, qw)
                    frame.head_rot = Vec3(rx, ry, rz)
                    frame.head_pos = Vec3(px, py, pz)
                    updated = True
                except (TypeError, ValueError):
                    pass

    return frame if updated else None


def get_local_lan_ip() -> str:
    """Return the primary LAN IPv4 address of this host."""
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("8.8.8.8", 80))
            return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"


class _UDPProtocol(asyncio.DatagramProtocol):
    def __init__(self, protocol_name: str, handler: Callable[[str, bytes, tuple], None]) -> None:
        self._name = protocol_name
        self._handler = handler

    def datagram_received(self, data: bytes, addr: tuple) -> None:
        self._handler(self._name, data, addr)


class TrackingReceiver:
    """Listens simultaneously on VTube Studio iOS, iFacialMocap, OpenSeeFace, VMC/OSC, and Live Link UDP ports."""

    DEFAULT_PORTS: Dict[str, int] = {
        "vts_ios": 21412,
        "ifacialmocap": 49983,
        "openseeface": 11573,
        "vmc": 39539,
        "livelink": 11111,
    }

    def __init__(
        self,
        vts_port: int = 21412,
        ifm_port: int = 49983,
        osf_port: int = 11573,
        vmc_port: int = 39539,
        livelink_port: int = 11111,
        smoothing: float = 0.35,
    ) -> None:
        self.ports: Dict[str, int] = {
            "vts_ios": vts_port,
            "ifacialmocap": ifm_port,
            "openseeface": osf_port,
            "vmc": vmc_port,
            "livelink": livelink_port,
        }
        self.vts_port = vts_port
        self.ifm_port = ifm_port
        self.enabled_trackers: Dict[str, bool] = {k: True for k in self.ports}
        self.smoother = TrackingSmoother(smoothing=smoothing)
        self.last_frame: TrackingFrame = TrackingFrame()
        self.last_packet_time: float = 0.0
        self.last_sender_ip: Optional[str] = None
        self.packets_received: int = 0
        self.per_source_packets: Dict[str, int] = {k: 0 for k in self.ports}
        self.per_source_last_time: Dict[str, float] = {k: 0.0 for k in self.ports}
        self.bound_ports: Dict[str, bool] = {k: False for k in self.ports}
        self._vmc_state: Optional[TrackingFrame] = None
        self._hz_counter: int = 0
        self._hz_window_start: float = time.monotonic()
        self.current_hz: float = 0.0
        self._transports: list[asyncio.DatagramTransport] = []
        self._on_frame: Optional[Callable[[TrackingFrame], None]] = None

    def set_callback(self, callback: Callable[[TrackingFrame], None]) -> None:
        self._on_frame = callback

    async def start(self) -> None:
        loop = asyncio.get_running_loop()
        for name, port in self.ports.items():
            try:
                transport, _ = await loop.create_datagram_endpoint(
                    lambda n=name: _UDPProtocol(n, self._handle_packet),
                    local_addr=("0.0.0.0", port),
                )
                self._transports.append(transport)
                self.bound_ports[name] = True
            except OSError as exc:
                self.bound_ports[name] = False
                print(f"[OpenVTS] Warning: Could not bind {name} UDP port {port}: {exc}")

    def stop(self) -> None:
        for t in self._transports:
            t.close()
        self._transports.clear()

    def _parse_by_protocol(self, proto: str, data: bytes) -> Optional[TrackingFrame]:
        if proto == "vts_ios":
            return parse_vts_ios_packet(data) or parse_ifacialmocap_packet(data)
        if proto == "ifacialmocap":
            return parse_ifacialmocap_packet(data) or parse_vts_ios_packet(data)
        if proto == "openseeface":
            return parse_openseeface_packet(data)
        if proto == "vmc":
            frame = parse_vmc_packet(data, self._vmc_state)
            if frame:
                self._vmc_state = frame
            return frame
        if proto == "livelink":
            return parse_ifacialmocap_packet(data) or parse_vts_ios_packet(data)
        return None

    def _handle_packet(self, proto: str, data: bytes, addr: tuple) -> None:
        if not self.enabled_trackers.get(proto, True):
            return

        frame = self._parse_by_protocol(proto, data)
        if frame is None:
            return

        now = time.monotonic()
        now_wall = time.time()
        self.packets_received += 1
        self.per_source_packets[proto] = self.per_source_packets.get(proto, 0) + 1
        self.per_source_last_time[proto] = now_wall
        self._hz_counter += 1
        elapsed = now - self._hz_window_start
        if elapsed >= 1.0:
            self.current_hz = round(self._hz_counter / elapsed, 1)
            self._hz_counter = 0
            self._hz_window_start = now

        self.last_packet_time = now_wall
        self.last_sender_ip = addr[0]

        frame.head_rot.x = self.smoother.apply("head_rx", frame.head_rot.x, now)
        frame.head_rot.y = self.smoother.apply("head_ry", frame.head_rot.y, now)
        frame.head_rot.z = self.smoother.apply("head_rz", frame.head_rot.z, now)
        frame.head_pos.x = self.smoother.apply("head_px", frame.head_pos.x, now)
        frame.head_pos.y = self.smoother.apply("head_py", frame.head_pos.y, now)
        frame.head_pos.z = self.smoother.apply("head_pz", frame.head_pos.z, now)

        for k, v in frame.blendshapes.items():
            frame.blendshapes[k] = self.smoother.apply(f"bs_{k}", v, now)

        self.last_frame = frame
        if self._on_frame:
            self._on_frame(frame)
