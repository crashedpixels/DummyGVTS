"""One-Euro Filter and tracking parameter smoothing."""

from __future__ import annotations

import math
import time
from typing import Dict


class OneEuroFilter:
    """Adaptive low-pass filter for low-latency, jitter-free motion tracking."""

    def __init__(
        self,
        min_cutoff: float = 1.2,
        beta: float = 0.02,
        d_cutoff: float = 1.0,
    ) -> None:
        self.min_cutoff = min_cutoff
        self.beta = beta
        self.d_cutoff = d_cutoff
        self._x_prev: float | None = None
        self._dx_prev: float = 0.0
        self._t_prev: float | None = None

    @staticmethod
    def _alpha(cutoff: float, dt: float) -> float:
        tau = 1.0 / (2.0 * math.pi * max(cutoff, 1e-4))
        return 1.0 / (1.0 + tau / max(dt, 1e-4))

    def filter(self, x: float, t: float | None = None) -> float:
        now = time.monotonic() if t is None else t
        if self._x_prev is None or self._t_prev is None:
            self._x_prev = x
            self._t_prev = now
            self._dx_prev = 0.0
            return x

        dt = max(now - self._t_prev, 1e-4)
        self._t_prev = now

        dx = (x - self._x_prev) / dt
        a_d = self._alpha(self.d_cutoff, dt)
        dx_hat = a_d * dx + (1.0 - a_d) * self._dx_prev
        self._dx_prev = dx_hat

        cutoff = self.min_cutoff + self.beta * abs(dx_hat)
        a = self._alpha(cutoff, dt)
        x_hat = a * x + (1.0 - a) * self._x_prev
        self._x_prev = x_hat
        return x_hat

    def reset(self) -> None:
        self._x_prev = None
        self._dx_prev = 0.0
        self._t_prev = None


class TrackingSmoother:
    """Applies per-channel One-Euro smoothing to head, eye, and blendshape channels."""

    def __init__(self, smoothing: float = 0.35) -> None:
        self._smoothing = max(0.0, min(1.0, smoothing))
        self._filters: Dict[str, OneEuroFilter] = {}

    @property
    def smoothing(self) -> float:
        return self._smoothing

    @smoothing.setter
    def smoothing(self, value: float) -> None:
        self._smoothing = max(0.0, min(1.0, float(value)))
        # Map 0..1 smoothing to cutoff: 0 -> responsive (5.0 Hz), 1 -> very smooth (0.35 Hz)
        min_cutoff = 5.0 - self._smoothing * 4.65
        beta = 0.05 * (1.0 - self._smoothing * 0.85)
        for flt in self._filters.values():
            flt.min_cutoff = min_cutoff
            flt.beta = beta

    def _get_filter(self, key: str) -> OneEuroFilter:
        flt = self._filters.get(key)
        if flt is None:
            min_cutoff = 5.0 - self._smoothing * 4.65
            beta = 0.05 * (1.0 - self._smoothing * 0.85)
            flt = OneEuroFilter(min_cutoff=min_cutoff, beta=beta)
            self._filters[key] = flt
        return flt

    def apply(self, key: str, value: float, t: float | None = None) -> float:
        if self._smoothing <= 0.01:
            return value
        return self._get_filter(key).filter(value, t)

    def reset(self) -> None:
        for flt in self._filters.values():
            flt.reset()
