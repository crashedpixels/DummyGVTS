"""Unit tests for OpenVTS multi-protocol tracking parsers and smoothing."""

import json
import struct
import unittest

from openvts.tracking.receiver import (
    parse_ifacialmocap_packet,
    parse_openseeface_packet,
    parse_vmc_packet,
    parse_vts_ios_packet,
)
from openvts.tracking.simulator import FaceSimulator
from openvts.tracking.smoothing import OneEuroFilter, TrackingSmoother


def _osc_str(s: str) -> bytes:
    raw = s.encode("utf-8") + b"\x00"
    pad = (4 - (len(raw) % 4)) % 4
    return raw + b"\x00" * pad


class TestTracking(unittest.TestCase):
    def test_parse_vts_ios_packet(self):
        payload = json.dumps({
            "Timestamp": 1000,
            "FaceFound": True,
            "Rotation": {"x": 5.5, "y": -12.0, "z": 2.25},
            "Position": {"x": 0.01, "y": -0.02, "z": 0.4},
            "EyeLeft": {"x": 0.1, "y": 0.2, "z": 0.0},
            "EyeRight": {"x": 0.1, "y": 0.2, "z": 0.0},
            "BlendShapes": [
                {"k": "EyeBlinkLeft", "v": 0.85},
                {"k": "JawOpen", "v": 0.42},
                {"k": "MouthSmileLeft", "v": 0.67},
            ],
        }).encode("utf-8")

        frame = parse_vts_ios_packet(payload)
        self.assertIsNotNone(frame)
        self.assertEqual(frame.source, "vts_ios")
        self.assertTrue(frame.face_found)
        self.assertAlmostEqual(frame.head_rot.y, -12.0)
        self.assertAlmostEqual(frame.blendshapes["eyeBlinkLeft"], 0.85)
        self.assertAlmostEqual(frame.blendshapes["jawOpen"], 0.42)
        self.assertAlmostEqual(frame.blendshapes["mouthSmileLeft"], 0.67)

    def test_parse_ifacialmocap_packet(self):
        payload = b"eyeBlink_L-80|jawOpen-35|mouthSmileLeft-50|=head#4.5,-8.0,1.5,0.0,0.1,0.5|"
        frame = parse_ifacialmocap_packet(payload)
        self.assertIsNotNone(frame)
        self.assertEqual(frame.source, "ifacialmocap")
        self.assertAlmostEqual(frame.head_rot.x, 4.5)
        self.assertAlmostEqual(frame.head_rot.y, -8.0)
        self.assertAlmostEqual(frame.blendshapes["eyeBlinkLeft"], 0.80)
        self.assertAlmostEqual(frame.blendshapes["jawOpen"], 0.35)
        self.assertAlmostEqual(frame.blendshapes["mouthSmileLeft"], 0.50)

    def test_parse_openseeface_packet(self):
        pkt = struct.pack(
            "<dIffffBf10f",
            123.45, 0, 640.0, 480.0, 0.25, 0.80,
            1, 0.12,
            0.0, 0.0, 0.0, 1.0,
            3.5, -7.0, 1.25,
            0.1, 0.2, 0.5,
        )
        frame = parse_openseeface_packet(pkt)
        self.assertIsNotNone(frame)
        self.assertEqual(frame.source, "openseeface")
        self.assertTrue(frame.face_found)
        self.assertAlmostEqual(frame.head_rot.x, 3.5, places=4)
        self.assertAlmostEqual(frame.head_rot.y, -7.0, places=4)
        self.assertAlmostEqual(frame.blendshapes["eyeBlinkRight"], 0.75, places=4)
        self.assertAlmostEqual(frame.blendshapes["eyeBlinkLeft"], 0.20, places=4)

    def test_parse_vmc_packet(self):
        # /VMC/Ext/Blend/Val ,sf "A" 0.65
        msg = _osc_str("/VMC/Ext/Blend/Val") + _osc_str(",sf") + _osc_str("A") + struct.pack(">f", 0.65)
        frame = parse_vmc_packet(msg)
        self.assertIsNotNone(frame)
        self.assertEqual(frame.source, "vmc")
        self.assertAlmostEqual(frame.blendshapes["jawOpen"], 0.65, places=4)

        # /VMC/Ext/Bone/Pos ,sfffffff "Head" px py pz qx qy qz qw
        bone_msg = (
            _osc_str("/VMC/Ext/Bone/Pos")
            + _osc_str(",sfffffff")
            + _osc_str("Head")
            + struct.pack(">7f", 0.0, 1.5, 0.0, 0.0, 0.0, 0.0, 1.0)
        )
        frame2 = parse_vmc_packet(bone_msg, frame)
        self.assertIsNotNone(frame2)
        self.assertAlmostEqual(frame2.head_pos.y, 1.5, places=4)
        self.assertAlmostEqual(frame2.blendshapes["jawOpen"], 0.65, places=4)

    def test_one_euro_and_smoother(self):
        flt = OneEuroFilter(min_cutoff=1.0, beta=0.02)
        v1 = flt.filter(0.0, 0.0)
        v2 = flt.filter(1.0, 0.016)
        self.assertEqual(v1, 0.0)
        self.assertGreater(v2, 0.0)
        self.assertLess(v2, 1.0)

        smoother = TrackingSmoother(smoothing=0.5)
        self.assertAlmostEqual(smoother.apply("jaw", 0.0, 0.0), 0.0)
        out = smoother.apply("jaw", 1.0, 0.016)
        self.assertTrue(0.0 < out < 1.0)

    def test_simulator(self):
        sim = FaceSimulator()
        frame = sim.next_frame()
        self.assertEqual(frame.source, "simulator")
        self.assertTrue(frame.face_found)
        self.assertIn("eyeBlinkLeft", frame.blendshapes)
        self.assertIn("jawOpen", frame.blendshapes)


if __name__ == "__main__":
    unittest.main()
