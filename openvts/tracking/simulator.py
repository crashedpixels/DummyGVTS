"""Built-in realistic face tracking simulator for testing without an iPhone."""

from __future__ import annotations

import math
import time
from typing import Dict

from .receiver import ARKIT_BLENDSHAPES, TrackingFrame, Vec3


class FaceSimulator:
    """Generates lifelike head motion, blinking, eye darts, and speech blendshapes."""

    def __init__(self) -> None:
        self._start = time.monotonic()
        self._next_blink = self._start + 2.4

    def next_frame(self) -> TrackingFrame:
        now = time.monotonic()
        t = now - self._start

        # Gentle breathing & head sway
        head_rx = math.sin(t * 0.9) * 3.5 + math.sin(t * 2.1) * 1.0
        head_ry = math.sin(t * 0.6) * 7.5 + math.cos(t * 0.35) * 3.0
        head_rz = math.sin(t * 0.75) * 4.0

        # Periodic natural blink
        blink = 0.0
        if now >= self._next_blink:
            blink_elapsed = now - self._next_blink
            if blink_elapsed < 0.18:
                blink = math.sin((blink_elapsed / 0.18) * math.pi)
            else:
                self._next_blink = now + 2.6 + (math.sin(t * 3.7) + 1.0) * 1.1

        # Subtle eye look
        look_x = math.sin(t * 0.8) * 0.28
        look_y = math.cos(t * 0.5) * 0.14

        # Gentle periodic talking cadence
        talk_gate = max(0.0, math.sin(t * 0.7))
        jaw = talk_gate * (0.15 + 0.35 * abs(math.sin(t * 7.5)))
        smile = 0.22 + 0.12 * math.sin(t * 0.4)

        bs: Dict[str, float] = {k: 0.0 for k in ARKIT_BLENDSHAPES}
        bs["eyeBlinkLeft"] = blink
        bs["eyeBlinkRight"] = blink
        bs["jawOpen"] = jaw
        bs["mouthSmileLeft"] = smile
        bs["mouthSmileRight"] = smile
        bs["browInnerUp"] = 0.08 + 0.08 * max(0.0, math.sin(t * 1.1))
        bs["eyeLookInLeft"] = max(0.0, -look_x)
        bs["eyeLookOutLeft"] = max(0.0, look_x)
        bs["eyeLookInRight"] = max(0.0, look_x)
        bs["eyeLookOutRight"] = max(0.0, -look_x)
        bs["eyeLookUpLeft"] = max(0.0, look_y)
        bs["eyeLookUpRight"] = max(0.0, look_y)
        bs["eyeLookDownLeft"] = max(0.0, -look_y)
        bs["eyeLookDownRight"] = max(0.0, -look_y)

        return TrackingFrame(
            timestamp=time.time(),
            source="simulator",
            face_found=True,
            head_rot=Vec3(x=head_rx, y=head_ry, z=head_rz),
            head_pos=Vec3(x=math.sin(t * 0.5) * 0.02, y=math.sin(t * 1.2) * 0.015, z=0.0),
            eye_left=Vec3(x=look_x, y=look_y, z=0.0),
            eye_right=Vec3(x=look_x, y=look_y, z=0.0),
            blendshapes=bs,
        )
