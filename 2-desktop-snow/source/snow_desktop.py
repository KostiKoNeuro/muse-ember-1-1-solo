#!/usr/bin/env python3
"""
Desktop Snow -- snow that piles up on your windows.

Snow falls over the whole desktop, drifts gather on the top edge of every
window and along the taskbar, shaking a window knocks its drift off, closing
a window drops its snow down onto whatever is below, and the mouse cursor
ploughs a little trail through the drifts.  The snow is a click-through,
never-focused overlay: clicks and focus belong to your real windows.

Run:  pythonw snow_desktop.py        (needs PySide6, see README.md)
Tray: More snow / Less snow / Exit  (plus a few December extras)
"""
from __future__ import annotations

import argparse
import ctypes
import math
import os
import random
import sys
import time
from collections import deque
from ctypes import wintypes

# --------------------------------------------------------------------------
# Constants / levels
# --------------------------------------------------------------------------

SEG = 8.0                 # drift profile segment width, logical px
WINDOW_MAX_H = 30.0       # cap for a window-top drift
TASKBAR_MAX_H = 38.0
GRAVITY = 1150.0          # px / s^2 for falling chunks

LEVELS = [
    # name, target flake count, accumulation rate (px of drift height / s)
    ("Sparse",    70,   0.12),
    ("Light",    200,   0.42),
    ("Gentle",   400,   0.85),
    ("Steady",   680,   1.45),
    ("Heavy",   1050,   2.40),
    ("Blizzard", 1600,  3.80),
]
DEFAULT_LEVEL = 3  # Steady

# --------------------------------------------------------------------------
# Win32 helpers (window enumeration, taskbar, focus-proof overlay styling)
# --------------------------------------------------------------------------

user32 = ctypes.windll.user32
dwmapi = ctypes.windll.dwmapi

GWLP_EXSTYLE = -20
GW_OWNER = 4
WS_EX_TOOLWINDOW = 0x00000080
WS_EX_APPWINDOW = 0x00040000
WS_EX_LAYERED = 0x00080000
WS_EX_TRANSPARENT = 0x00000020
WS_EX_NOACTIVATE = 0x08000000
WS_CAPTION = 0x00C00000
DWMWA_CLOAKED = 14

user32.GetWindowLongPtrW.restype = ctypes.c_ssize_t
user32.GetWindowLongPtrW.argtypes = [wintypes.HWND, ctypes.c_int]
user32.SetWindowLongPtrW.restype = ctypes.c_ssize_t
user32.SetWindowLongPtrW.argtypes = [wintypes.HWND, ctypes.c_int, ctypes.c_ssize_t]
user32.GetForegroundWindow.restype = wintypes.HWND
user32.GetWindowTextLengthW.restype = ctypes.c_int
user32.GetClassNameW.restype = ctypes.c_int


class RECT(ctypes.Structure):
    _fields_ = [("left", ctypes.c_long), ("top", ctypes.c_long),
                ("right", ctypes.c_long), ("bottom", ctypes.c_long)]


def win_rect(hwnd):
    r = RECT()
    if not user32.GetWindowRect(hwnd, ctypes.byref(r)):
        return None
    return (r.left, r.top, r.right, r.bottom)


def is_cloaked(hwnd) -> bool:
    val = ctypes.c_int(0)
    try:
        hr = dwmapi.DwmGetWindowAttribute(
            wintypes.HWND(hwnd), ctypes.c_int(DWMWA_CLOAKED),
            ctypes.byref(val), ctypes.sizeof(val))
        return hr == 0 and val.value != 0
    except Exception:
        return False


def window_class(hwnd) -> str:
    buf = ctypes.create_unicode_buffer(256)
    n = user32.GetClassNameW(wintypes.HWND(hwnd), buf, 256)
    return buf.value if n else ""


def window_title(hwnd) -> str:
    n = user32.GetWindowTextLengthW(wintypes.HWND(hwnd))
    if n <= 0:
        return ""
    buf = ctypes.create_unicode_buffer(n + 1)
    user32.GetWindowTextW(wintypes.HWND(hwnd), buf, n + 1)
    return buf.value


ENUM_PROC = ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HWND, wintypes.LPARAM)


def all_top_level_hwnds():
    out = []

    def cb(hwnd, _lparam):
        out.append(int(hwnd))
        return True

    proc = ENUM_PROC(cb)
    user32.EnumWindows(proc, 0)
    return out


def set_noactivate(hwnd):
    """Make a Qt translucent window truly non-activating on Windows."""
    try:
        ex = user32.GetWindowLongPtrW(wintypes.HWND(hwnd), GWLP_EXSTYLE)
        want = ex | WS_EX_NOACTIVATE | WS_EX_LAYERED | WS_EX_TRANSPARENT
        if ex != want:
            user32.SetWindowLongPtrW(wintypes.HWND(hwnd), GWLP_EXSTYLE, want)
    except Exception:
        pass


def foreground_hwnd():
    try:
        return int(user32.GetForegroundWindow())
    except Exception:
        return 0


SKIP_CLASSES = {
    "Shell_TrayWnd", "Shell_SecondaryTrayWnd", "Progman", "WorkerW",
    "DV", "#32768", "tooltips_class32", "SysShadow", "IME",
}


# --------------------------------------------------------------------------
# Small shared helpers
# --------------------------------------------------------------------------

def _splitmix(x: int) -> float:
    """Deterministic 0..1 from an int seed (stable per-window decorations)."""
    x = (x + 0x9E3779B97F4A7C15) & 0xFFFFFFFFFFFFFFFF
    x = ((x ^ (x >> 30)) * 0xBF58476D1CE4E5B9) & 0xFFFFFFFFFFFFFFFF
    x = ((x ^ (x >> 27)) * 0x94D049BB133111EB) & 0xFFFFFFFFFFFFFFFF
    x ^= x >> 31
    return (x & 0xFFFFFF) / float(0x1000000)


# --------------------------------------------------------------------------
# Drift surfaces (top edge of a window, top edge of the taskbar)
# --------------------------------------------------------------------------

class Surface:
    __slots__ = ("key", "kind", "hwnd", "left", "top", "right", "bottom",
                 "profile", "bump", "expose", "render_h", "max_h",
                 "icicles", "exposure", "z", "runs")

    def __init__(self, key, kind, hwnd, rect, max_h):
        self.key = key
        self.kind = kind                # "window" | "taskbar"
        self.hwnd = hwnd
        self.z = 10 ** 9                # EnumWindows rank: lower = in front
        self.max_h = max_h
        self.icicles = []               # (u_offset, length_factor, width)
        self.exposure = 1.0
        self.runs = []                  # visible segment runs, per frame
        self.set_rect(rect, seed=True)

    # -- geometry -----------------------------------------------------------
    @property
    def width(self):
        return self.right - self.left

    def nseg(self):
        return max(1, int(math.ceil(self.width / SEG)))

    def seg_center_u(self, i):
        return i * SEG + SEG * 0.5

    def set_rect(self, rect, seed=False):
        old_profile, old_bump, old_expose = None, None, None
        old_w = 0.0
        if getattr(self, "profile", None):
            old_profile, old_bump, old_expose = self.profile, self.bump, self.expose
            old_w = self.width
        self.left, self.top, self.right, self.bottom = rect
        n = self.nseg()
        rng = random.Random(self.key if isinstance(self.key, int) else 12345)
        if seed:
            mean = 5.0 if self.kind == "taskbar" else 4.2
            self.profile = [max(0.0, mean * (0.55 + rng.random() * 0.9))
                            for _ in range(n)]
            self.bump = [rng.random() * 2.4 for _ in range(n)]
            self.expose = [0.65 + rng.random() * 0.7 for _ in range(n)]
            if self.kind == "window":
                seed_ic = int(self.hwnd) * 2654435761 & 0xFFFFFFFF
                self.icicles = []
                for k in range(3):
                    f1 = _splitmix(seed_ic + k * 3)
                    f2 = _splitmix(seed_ic + k * 7 + 1)
                    f3 = _splitmix(seed_ic + k * 11 + 2)
                    # a few slender icicles along the top edge
                    u_frac = 0.08 + 0.84 * f1
                    self.icicles.append((u_frac, 0.4 + 0.6 * f2, 1.1 + 1.3 * f3))
        else:
            # resample the old profile anchored to the left edge
            prof, bump, expo = [], [], []
            for i in range(n):
                u = self.seg_center_u(i)
                if old_profile and u <= old_w:
                    # linear interpolation between old segment centres
                    pos = (u - SEG * 0.5) / SEG
                    j = int(math.floor(pos))
                    frac = pos - j
                    j = max(0, min(j, len(old_profile) - 1))
                    j2 = max(0, min(j + 1, len(old_profile) - 1))
                    prof.append(old_profile[j] * (1 - frac) + old_profile[j2] * frac)
                    bump.append(old_bump[j] * (1 - frac) + old_bump[j2] * frac)
                    expo.append(old_expose[j] * (1 - frac) + old_expose[j2] * frac)
                elif old_profile:
                    prof.append(old_profile[-1] * 0.75)
                    bump.append(rng.random() * 2.4)
                    expo.append(0.65 + rng.random() * 0.7)
                else:
                    prof.append(0.0)
                    bump.append(rng.random() * 2.4)
                    expo.append(1.0)
            self.profile, self.bump, self.expose = prof, bump, expo
        self.render_h = list(self.profile)
        self.runs = []

    # -- profile queries -----------------------------------------------------
    def height_at_u(self, u):
        prof = self.profile
        if not prof:
            return 0.0
        if u <= SEG * 0.5:
            return prof[0]
        pos = (u - SEG * 0.5) / SEG
        j = int(pos)
        if j >= len(prof) - 1:
            return prof[-1]
        frac = pos - j
        return prof[j] * (1.0 - frac) + prof[j + 1] * frac

    def height_at_x(self, x):
        return self.height_at_u(x - self.left)

    def snow_top_at_x(self, x):
        return self.top - self.height_at_x(x)

    def max_height(self):
        return max(self.profile) if self.profile else 0.0

    def mean_height(self):
        return (sum(self.profile) / len(self.profile)) if self.profile else 0.0

    def covers_x(self, x, pad=0.0):
        return self.left - pad <= x <= self.right + pad

    # -- mutation ------------------------------------------------------------
    def add_at_x(self, x, height_amount):
        """Add snow (as height) at x, spread over neighbouring segments."""
        if height_amount <= 0:
            return
        u = x - self.left
        if u < 0 or u > self.width:
            return
        idx = int(u // SEG)
        idx = max(0, min(idx, len(self.profile) - 1))
        for j, wgt in ((idx - 1, 0.25), (idx, 0.55), (idx + 1, 0.25)):
            if 0 <= j < len(self.profile):
                v = self.profile[j] + height_amount * wgt * 1.6
                self.profile[j] = self.max_h if v > self.max_h else v

    def refresh_render(self):
        """Smoothed heights for painting (settled, slumpy silhouette)."""
        p = self.profile
        if not p:
            self.render_h = []
            return
        out = list(p)
        for _ in range(2):
            src, out = out, list(out)
            for i in range(len(src)):
                a = src[i - 1] if i > 0 else src[i]
                b = src[i + 1] if i < len(src) - 1 else src[i]
                out[i] = 0.25 * a + 0.5 * src[i] + 0.25 * b
        self.render_h = out

    def render_height_at_u(self, u):
        prof = self.render_h or self.profile
        if not prof:
            return 0.0
        if u <= SEG * 0.5:
            return prof[0]
        pos = (u - SEG * 0.5) / SEG
        j = int(pos)
        if j >= len(prof) - 1:
            return prof[-1]
        frac = pos - j
        return prof[j] * (1.0 - frac) + prof[j + 1] * frac


# --------------------------------------------------------------------------
# Particles
# --------------------------------------------------------------------------

class Flake:
    __slots__ = ("x", "y", "r", "speed", "phase", "sway_f", "sway_a",
                 "layer", "vx", "vy", "spin", "angle", "star")

    def __init__(self, x, y, layer):
        self.x, self.y = x, y
        self.layer = layer
        if layer == 0:      # far
            self.r = 0.8 + random.random() * 0.9
            self.speed = 34.0 + random.random() * 30.0
        elif layer == 1:    # mid
            self.r = 1.7 + random.random() * 1.2
            self.speed = 58.0 + random.random() * 55.0
        else:               # near
            self.r = 2.9 + random.random() * 2.1
            self.speed = 95.0 + random.random() * 80.0
        self.phase = random.random() * 6.2832
        self.sway_f = 0.7 + random.random() * 1.6
        self.sway_a = 8.0 + random.random() * 26.0 * (0.5 + layer * 0.4)
        self.vx = 0.0
        self.vy = 0.0
        self.spin = (random.random() - 0.5) * 1.6
        self.angle = random.random() * 6.2832
        self.star = layer == 2 and random.random() < 0.16


class Chunk:
    """A lump of drift snow knocked loose; falls and lands somewhere below."""
    __slots__ = ("x", "y", "w", "h", "vx", "vy", "rot", "rotv", "alpha",
                 "src_key", "amount", "seed_pts", "age")

    def __init__(self, x, y, w, h, vx, vy, src_key):
        self.x, self.y = x, y
        self.w, self.h = w, h
        self.vx, self.vy = vx, vy
        self.rot = (random.random() - 0.5) * 0.3
        self.rotv = (random.random() - 0.5) * 1.2
        self.alpha = 1.0
        self.src_key = src_key
        self.amount = (w * h) / SEG      # height-equivalent when it lands
        self.age = 0.0
        rng = random.Random()
        self.seed_pts = tuple(0.78 + rng.random() * 0.4 for _ in range(10))


class Sparkle:
    __slots__ = ("x", "y", "ttl", "age", "size")

    def __init__(self, x, y, size, ttl=0.9):
        self.x, self.y = x, y
        self.ttl = ttl
        self.age = 0.0
        self.size = size


# --------------------------------------------------------------------------
# Simulation
# --------------------------------------------------------------------------

class WindowTrack:
    __slots__ = ("surf", "title", "history", "missing", "iconic",
                 "shed_until", "last_seen")

    def __init__(self, surf, title):
        self.surf = surf
        self.title = title
        self.history = deque(maxlen=48)
        self.missing = 0
        self.iconic = False
        self.shed_until = 0.0
        self.last_seen = 0.0


class SnowSim:
    def __init__(self, phys_to_logical, screens_provider, log):
        # phys_to_logical(px, py) -> (lx, ly); screens_provider() -> list of
        # (lx, ly, lw, lh) logical global rects, one per monitor.
        self.to_logical = phys_to_logical
        self.screens_provider = screens_provider
        self.log = log
        self.level = DEFAULT_LEVEL
        self.windows = {}        # hwnd -> WindowTrack
        self.taskbars = {}       # hwnd -> Surface
        self.flakes = []
        self.chunks = []
        self.sparkles = []
        self.own_hwnds = set()
        self.next_poll = 0.0
        self.next_sparkle = 0.0
        self.next_gust = time.monotonic() + random.uniform(18.0, 38.0)
        self.gust_t0 = -100.0
        self.gust_strength = 0.0
        self.time = 0.0
        self.cursor = (0, 0)
        self.prev_cursor = None
        self._poll_dt_acc = 0.0

    # -- surface collections -------------------------------------------------
    def surfaces(self):
        out = []
        for tr in self.windows.values():
            if not tr.iconic:
                out.append(tr.surf)
        out.extend(self.taskbars.values())
        return out

    def horizontal_up_surfaces(self, exclude_key=None):
        return [s for s in self.surfaces() if s.key != exclude_key]

    def is_occluded(self, surf, x, y):
        """True if a window in front of `surf` (lower z rank) covers (x, y).

        A drift on a partly-hidden window must not shine through the window
        in front of it; the overlay itself is always on top, so painting is
        clipped segment-by-segment against front windows.
        """
        for o in self.surfaces():
            if o is surf or o.z >= surf.z:
                continue
            if o.left <= x <= o.right and o.top <= y <= o.bottom:
                return True
        return False

    def compute_visible_runs(self, surfs):
        """Per-surface visible segment runs for this frame (painting uses
        these instead of re-testing occlusion for every segment)."""
        for s in surfs:
            rh = s.render_h
            if not rh:
                s.runs = []
                continue
            occ = [o for o in surfs if o.z < s.z]
            runs = []
            start = None
            for i, h in enumerate(rh):
                x = s.left + s.seg_center_u(i)
                y = s.top - h * 0.5
                occluded = False
                for o in occ:
                    if o.left <= x <= o.right and o.top <= y <= o.bottom:
                        occluded = True
                        break
                if occluded:
                    if start is not None:
                        runs.append((start, i - 1))
                        start = None
                elif start is None:
                    start = i
            if start is not None:
                runs.append((start, len(rh) - 1))
            s.runs = runs

    # -- window polling --------------------------------------------------------
    def poll_windows(self, now):
        seen = {}
        tbar_seen = {}
        iconic_seen = set()
        zmap = {}
        for rank, hwnd in enumerate(all_top_level_hwnds()):
            zmap[hwnd] = rank
            if hwnd in self.own_hwnds:
                continue
            cls = None
            if not user32.IsWindowVisible(wintypes.HWND(hwnd)):
                continue
            if is_cloaked(hwnd):
                continue
            rect = win_rect(hwnd)
            if rect is None:
                continue
            l, t, r, b = rect
            w, h = r - l, b - t
            # taskbars first (known classes, full-width bars)
            if cls is None:
                cls = window_class(hwnd)
            if cls in ("Shell_TrayWnd", "Shell_SecondaryTrayWnd"):
                if w >= 200 and 24 <= h <= 160:
                    tbar_seen[hwnd] = rect
                continue
            if cls in SKIP_CLASSES:
                continue
            if user32.IsIconic(wintypes.HWND(hwnd)):
                # Minimised windows report a tiny off-screen rect that would
                # fail the size filters below and look "closed". Remember
                # them so their drift survives until they are restored.
                iconic_seen.add(hwnd)
                continue
            if w < 80 or h < 36:
                continue
            style = user32.GetWindowLongPtrW(wintypes.HWND(hwnd), -16)  # GWL_STYLE
            ex = user32.GetWindowLongPtrW(wintypes.HWND(hwnd), GWLP_EXSTYLE)
            if ex & WS_EX_TOOLWINDOW and not (ex & WS_EX_APPWINDOW):
                continue
            if not (style & WS_CAPTION):
                continue
            seen[hwnd] = (rect, bool(user32.IsIconic(wintypes.HWND(hwnd))))

        lx_rects = {}
        for hwnd, (rect, iconic) in seen.items():
            p1 = self.to_logical(rect[0], rect[1])
            p2 = self.to_logical(rect[2], rect[3])
            lx_rects[hwnd] = (p1[0], p1[1], p2[0], p2[1], iconic)

        # update / create tracks
        for hwnd, (l, t, r, b, iconic) in lx_rects.items():
            rect = (l, t, r, b)
            tr = self.windows.get(hwnd)
            if tr is None:
                surf = Surface(hwnd, "window", hwnd, rect, WINDOW_MAX_H)
                surf.z = zmap.get(hwnd, 10 ** 9)
                tr = WindowTrack(surf, window_title(hwnd))
                self.windows[hwnd] = tr
                self.log(f"window appeared: {tr.title!r} #{hwnd}")
            else:
                s = tr.surf
                s.z = zmap.get(hwnd, 10 ** 9)
                if (abs(s.left - l) > 0.5 or abs(s.top - t) > 0.5 or
                        abs(s.right - r) > 0.5 or abs(s.bottom - b) > 0.5):
                    prev_cx = (s.left + s.right) * 0.5
                    prev_cy = (s.top + s.bottom) * 0.5
                    s.set_rect(rect, seed=False)
                    if not iconic:
                        self._note_motion(tr, now, prev_cx, prev_cy)
                tr.iconic = iconic
            tr.missing = 0
            tr.last_seen = now
            if not tr.history and not iconic:
                s = tr.surf
                tr.history.append((now, (s.left + s.right) * 0.5,
                                   (s.top + s.bottom) * 0.5))

        # minimised windows keep their (frozen) drift until restored
        for hwnd in iconic_seen:
            tr = self.windows.get(hwnd)
            if tr is not None:
                tr.iconic = True
                tr.missing = 0
                tr.last_seen = now

        # closed windows: their snow drops down
        for hwnd in list(self.windows):
            if hwnd not in lx_rects and hwnd not in iconic_seen:
                tr = self.windows[hwnd]
                tr.missing += 1
                if tr.missing >= 3 and not tr.iconic:
                    if tr.surf.mean_height() > 1.2:
                        self._shed(tr.surf, 1.0, now, falling=True)
                        self.log(f"window closed, snow dropped: {tr.title!r} #{hwnd}")
                    del self.windows[hwnd]
                elif tr.missing >= 3:
                    # closed while minimised: forget it quietly (no snow
                    # was visible on the desktop to drop)
                    del self.windows[hwnd]

        # taskbars
        for hwnd, rect in tbar_seen.items():
            p1 = self.to_logical(rect[0], rect[1])
            p2 = self.to_logical(rect[2], rect[3])
            lrect = (p1[0], p1[1], p2[0], p2[1])
            s = self.taskbars.get(hwnd)
            if s is None:
                # only the bottom taskbar (normal Win11) accumulates snow
                ts = Surface(("taskbar", hwnd), "taskbar",
                             hwnd, lrect, TASKBAR_MAX_H)
                ts.z = zmap.get(hwnd, 10 ** 9)
                self.taskbars[hwnd] = ts
            else:
                s.z = zmap.get(hwnd, s.z)
                if s.left != lrect[0] or s.top != lrect[1] or \
                        s.right != lrect[2] or s.bottom != lrect[3]:
                    s.set_rect(lrect, seed=False)
        for hwnd in list(self.taskbars):
            if hwnd not in tbar_seen:
                del self.taskbars[hwnd]

        self._update_exposure()

    def _update_exposure(self):
        surfs = self.surfaces()
        rects = [(s.left, s.top, s.right, s.bottom, s) for s in surfs]
        for s in surfs:
            if s.kind != "window":
                s.exposure = 1.0
                continue
            shade = 1.0
            for (l, t, r, b, o) in rects:
                if o is s:
                    continue
                # another surface floating above this top edge, covering it
                if t < s.top - 4 and b > s.top - 4 and l < s.right and r > s.left:
                    overlap = min(r, s.right) - max(l, s.left)
                    if overlap > 0.45 * s.width:
                        shade = 0.45
                        break
            s.exposure = shade

    # -- shake detection -------------------------------------------------------
    def _note_motion(self, tr, now, prev_cx, prev_cy):
        s = tr.surf
        cx = (s.left + s.right) * 0.5
        cy = (s.top + s.bottom) * 0.5
        tr.history.append((now, cx, cy))
        if now < tr.shed_until:
            return
        hist = [(t, x, y) for (t, x, y) in tr.history if now - t <= 1.15]
        if len(hist) < 5:
            return
        xs = [p[1] for p in hist]
        ys = [p[2] for p in hist]
        rev_x = _reversals(xs, 16.0)
        rev_y = _reversals(ys, 16.0)
        rng_x = max(xs) - min(xs)
        rng_y = max(ys) - min(ys)
        if (rev_x >= 3 and rng_x >= 45) or (rev_y >= 3 and rng_y >= 45) or \
                (rev_x + rev_y >= 5 and rng_x + rng_y >= 70):
            frac = 1.0
            self._shed(s, frac, now, falling=False)
            self.log(f"shake! drift fell off: {tr.title!r} #{tr.surf.hwnd} "
                     f"(rev_x={rev_x} rev_y={rev_y} rng={rng_x:.0f}x{rng_y:.0f})")
            tr.shed_until = now + 2.0
            tr.history.clear()
            tr.history.append((now, cx, cy))

    # -- shedding ----------------------------------------------------------------
    def _shed(self, surf, fraction, now, falling, visible_only=False):
        """Knock (a fraction of) a drift loose as falling chunks.

        The whole profile loses the fraction (not just the segments sampled
        for chunk spawns), so a shake really does clear the top edge.
        With visible_only, a drift whose top edge is off-screen (e.g. a
        maximised window) quietly thins instead of dumping phantom snow
        onto the windows below.
        """
        prof = surf.profile
        orig = list(prof)
        keep = 0.0 if falling else (1.0 - fraction)
        for i in range(len(prof)):
            prof[i] = orig[i] * keep
        if visible_only:
            tops = [sy for (_sx, sy, _sw, _sh) in self.screens_provider()]
            if tops and surf.top <= min(tops) + 2:
                return
        step = 2 if surf.width > 700 else 1
        for i in range(0, len(orig), step):
            h = orig[i] * fraction
            if h < 1.6:
                continue
            u = surf.seg_center_u(i)
            x = surf.left + u
            cw = SEG * step * (1.0 + random.random() * 0.5)
            ch = max(4.0, min(19.0, h * 0.9))
            vy = random.uniform(25.0, 70.0) if falling else random.uniform(5.0, 35.0)
            vx = random.uniform(-16.0, 16.0)
            self.chunks.append(Chunk(x, surf.top - ch * 0.5 - h * 0.25,
                                     cw, ch, vx, vy, surf.key))

    # -- main update -------------------------------------------------------------
    def update(self, dt, cursor_pos):
        now_t = time.monotonic()
        self.time += dt
        self.cursor = cursor_pos

        # gust envelope (2.5 s blow every ~30 s): wind + a shake-loosening
        if now_t >= self.next_gust:
            self.gust_t0 = now_t
            self.next_gust = now_t + random.uniform(22.0, 45.0)
            for tr in list(self.windows.values()):
                if not tr.iconic and tr.surf.mean_height() > 7.0:
                    self._shed(tr.surf, 0.18, now_t, falling=False,
                               visible_only=True)
            self.log("gust of wind loosened some drifts")
        g_age = now_t - self.gust_t0
        self.gust_strength = (math.sin(min(g_age / 2.8, 1.0) * math.pi)
                              if 0 <= g_age <= 2.8 else 0.0)

        # window polling (~20 Hz is enough to catch shakes & closes)
        if now_t >= self.next_poll:
            self.poll_windows(now_t)
            self.next_poll = now_t + 0.05

        level = LEVELS[self.level]
        rate = level[2]

        # continuous accumulation on every exposed top edge
        for s in self.surfaces():
            prof = s.profile
            if not prof:
                continue
            base = rate * s.exposure * dt
            if base <= 0:
                continue
            mx = s.max_h
            expo = s.expose
            for i in range(len(prof)):
                v = prof[i] + base * expo[i]
                prof[i] = mx if v > mx else v
            # gentle slumping towards neighbours (slow enough that a
            # cursor-ploughed groove stays carved for a while)
            sm = 0.012
            prev = prof[-1]
            for i in range(len(prof)):
                cur = prof[i]
                nxt = prof[i + 1] if i + 1 < len(prof) else cur
                prof[i] = cur + sm * ((prev + nxt) * 0.5 - cur)
                prev = cur

        self._update_flakes(dt, now_t)
        self._update_chunks(dt)
        self._carve_cursor_trail(dt)
        self._update_sparkles(dt, now_t)

        _surfs = self.surfaces()
        for s in _surfs:
            s.refresh_render()
        self.compute_visible_runs(_surfs)

        if now_t >= getattr(self, "_dbg_t", 0.0):
            self._dbg_t = now_t + 2.5
            parts = [f"#{s.hwnd}:{s.mean_height():.1f}px(x{s.exposure:.2f},z{s.z})"
                     for s in self.surfaces()]
            if parts:
                self.log("profiles " + " ".join(parts))

        self.prev_cursor = cursor_pos

    # -- flakes ------------------------------------------------------------------
    def _screen_for_x(self, x, y):
        for (sx, sy, sw, sh) in self.screens_provider():
            if sx - 40 <= x < sx + sw + 40:
                return (sx, sy, sw, sh)
        scr = self.screens_provider()
        return scr[0] if scr else (0, 0, 1920, 1080)

    def _spawn_flake(self, top_jitter=True):
        screens = self.screens_provider()
        if not screens:
            return
        total_w = sum(s[2] for s in screens) or 1
        pick = random.uniform(0, total_w)
        scr = screens[-1]
        for s in screens:
            pick -= s[2]
            if pick <= 0:
                scr = s
                break
        x = scr[0] + random.uniform(0, scr[2])
        y = scr[1] - random.uniform(0, 120 if top_jitter else 30)
        r = random.random()
        layer = 0 if r < 0.45 else (1 if r < 0.85 else 2)
        self.flakes.append(Flake(x, y, layer))

    def _update_flakes(self, dt, now_t):
        target = LEVELS[self.level][1]
        # ease the population toward the target (no sudden pops)
        if len(self.flakes) < target:
            for _ in range(min(24, target - len(self.flakes))):
                self._spawn_flake()
        elif len(self.flakes) > target:
            excess = min(10, len(self.flakes) - target)
            # drop the newest (still near the top, least noticeable first)
            del self.flakes[-excess:]

        t = self.time
        gust = self.gust_strength
        wind = (16.0 * math.sin(t * 0.13) + 10.0 * math.sin(t * 0.041 + 2.0)
                + gust * 150.0)
        surfs = self.horizontal_up_surfaces()
        cx, cy = self.cursor

        alive = []
        for f in self.flakes:
            prev_y = f.y
            sway_v = math.cos(t * f.sway_f + f.phase) * f.sway_a * f.sway_f
            f.vx *= math.exp(-dt * 2.2)
            f.x += (sway_v + wind * (0.35 + f.layer * 0.3) + f.vx) * dt
            f.y += f.speed * (1.0 + gust * 0.25) * dt
            f.angle += f.spin * dt

            # push flakes away from the cursor (its wake in falling snow)
            dx = f.x - cx
            dy = f.y - cy
            d2 = dx * dx + dy * dy
            if d2 < 1600.0 and d2 > 1.0:
                d = math.sqrt(d2)
                push = (1.0 - d / 40.0) * 260.0 * dt * 3.0
                f.vx += (dx / d) * push
                f.x += (dx / d) * push * 0.35
                f.y += (dy / d) * push * 0.22

            # landing on a drift?
            landed = False
            hit_surf = None
            hit_top = None
            for s in surfs:
                if f.x < s.left or f.x > s.right:
                    continue
                top_y = s.snow_top_at_x(f.x)
                if prev_y - f.r <= top_y <= f.y + f.r:
                    if hit_top is None or top_y < hit_top:
                        hit_top = top_y
                        hit_surf = s
            if hit_surf is not None:
                # a whisper of snow from this very flake (the steady snowfall
                # accumulation in update() does the visible piling)
                hit_surf.add_at_x(f.x, 0.10 + f.r * 0.05)
                landed = True

            scr = self._screen_for_x(f.x, f.y)
            if f.y >= scr[1] + scr[3] - 1:
                landed = True     # reached the bottom of this monitor
            if f.x < scr[0] - 80:
                f.x = scr[0] + scr[2] - random.uniform(0, 60)
            elif f.x > scr[0] + scr[2] + 80:
                f.x = scr[0] + random.uniform(0, 60)

            if not landed:
                alive.append(f)
            else:
                # recycle at the top of a random monitor
                f.y = scr[1] - random.uniform(2, 90)
                f.x = scr[0] + random.uniform(0, scr[2])
                f.vx = 0.0
                alive.append(f)
        self.flakes = alive

    # -- chunks --------------------------------------------------------------------
    def _surface_below(self, x, y_from, exclude_key):
        best = None
        best_top = None
        for s in self.horizontal_up_surfaces(exclude_key):
            if x < s.left or x > s.right:
                continue
            top_y = s.snow_top_at_x(x)
            if top_y > y_from + 4:
                if best_top is None or top_y < best_top:
                    best_top = top_y
                    best = s
        return best, best_top

    def _update_chunks(self, dt):
        if not self.chunks:
            return
        alive = []
        for c in self.chunks:
            c.age += dt
            c.vy += GRAVITY * dt
            c.vx *= math.exp(-dt * 0.6)
            c.x += c.vx * dt
            c.y += c.vy * dt
            c.rot += c.rotv * dt
            prev_bottom = c.y - c.vy * dt + c.h * 0.5
            bottom = c.y + c.h * 0.5
            target, top_y = self._surface_below(c.x, prev_bottom - 6, c.src_key)
            scr = self._screen_for_x(c.x, c.y)
            screen_bottom = scr[1] + scr[3]
            if target is not None and bottom >= top_y and c.vy > 0:
                # snow lands: the drift below grows by this much
                target.add_at_x(c.x, c.amount * 0.55)
                for _ in range(3):
                    self.sparkles.append(Sparkle(
                        c.x + random.uniform(-8, 8),
                        top_y - random.uniform(0, 4),
                        random.uniform(2.5, 5.0), ttl=0.45))
                    break
                continue
            if bottom >= screen_bottom - 2:
                continue        # hits the floor / off the bottom: done
            if c.age > 6.0:
                continue
            alive.append(c)
        self.chunks = alive

    # -- cursor trail ---------------------------------------------------------------
    def _carve_cursor_trail(self, dt):
        cur = self.cursor
        prev = self.prev_cursor if self.prev_cursor is not None else cur
        dx = cur[0] - prev[0]
        dy = cur[1] - prev[1]
        dist = math.hypot(dx, dy)
        if dist < 1.0:
            # stationary cursor resting in a drift still presses a hollow
            samples = [cur]
            speed = 0.0
        else:
            n = max(1, int(dist // 5))
            samples = [(prev[0] + dx * (i + 1) / n, prev[1] + dy * (i + 1) / n)
                       for i in range(n)]
            speed = dist / max(dt, 1e-3)
        strength = 3.4 + min(speed / 220.0, 3.6)
        for s in self.surfaces():
            mh = s.max_height()
            if mh < 0.8:
                continue
            carved_any = False
            for (x, y) in samples:
                if x < s.left - 14 or x > s.right + 14:
                    continue
                h = s.height_at_x(x)
                if y < s.top - h - 6 or y > s.top + 7:
                    continue
                u = x - s.left
                idx = int(u // SEG)
                for j in range(idx - 2, idx + 3):
                    if j < 0 or j >= len(s.profile):
                        continue
                    d = abs(s.seg_center_u(j) - u)
                    fall = math.exp(-(d / 13.0) ** 2)
                    cut = strength * fall * (0.35 if dist < 1.0 else 1.0)
                    s.profile[j] = max(0.0, s.profile[j] - cut)
                carved_any = True
                if random.random() < 0.16:
                    self.sparkles.append(Sparkle(
                        x + random.uniform(-6, 6),
                        s.top - s.height_at_x(x) - random.uniform(0, 3),
                        random.uniform(2.5, 6.0), ttl=0.8))
            if carved_any and dist >= 1.0 and random.random() < 0.5:
                # little spray kicked up off the drift
                sx, sy = cur
                self.chunks.append(Chunk(
                    sx + random.uniform(-6, 6), sy - 4,
                    random.uniform(3, 6), random.uniform(2, 4),
                    random.uniform(-45, 45), random.uniform(-70, -15),
                    ("spray", id(s))))
                # spray chunks are tiny: shrink their landing amount
                self.chunks[-1].amount *= 0.05

    # -- sparkles ---------------------------------------------------------------------
    def _update_sparkles(self, dt, now_t):
        if now_t >= self.next_sparkle:
            self.next_sparkle = now_t + random.uniform(0.18, 0.5)
            cands = [s for s in self.surfaces() if s.mean_height() > 5.0]
            if cands:
                s = random.choice(cands)
                u = random.uniform(8, max(9.0, s.width - 8))
                self.sparkles.append(Sparkle(
                    s.left + u, s.top - s.height_at_u(u) - 1.5,
                    random.uniform(3.5, 8.5), ttl=random.uniform(0.6, 1.3)))
        alive = []
        for sp in self.sparkles:
            sp.age += dt
            if sp.age < sp.ttl:
                alive.append(sp)
        self.sparkles = alive


def _reversals(vals, hysteresis):
    """Count direction reversals in a 1-D series, ignoring jitter < hysteresis."""
    if len(vals) < 3:
        return 0
    rev = 0
    direction = 0
    anchor = vals[0]
    extreme = vals[0]
    for v in vals[1:]:
        if direction >= 0:
            if v > extreme:
                extreme = v
                anchor = extreme if direction == 0 else anchor
            if extreme - v > hysteresis and direction != 0:
                rev += 1
                direction = -1
                extreme = v
            elif v - anchor > hysteresis:
                direction = 1
                extreme = v
        if direction <= 0:
            if v < extreme:
                extreme = v
            if v - extreme > hysteresis and direction != 0:
                rev += 1
                direction = 1
                extreme = v
            elif anchor - v > hysteresis:
                direction = -1
                extreme = v
    return rev


# --------------------------------------------------------------------------
# Painting helpers (sprites)
# --------------------------------------------------------------------------

def make_soft_sprite(diameter=28, core_alpha=235):
    from PySide6.QtCore import Qt
    from PySide6.QtGui import QPixmap, QPainter, QRadialGradient, QColor
    pm = QPixmap(diameter, diameter)
    pm.fill(Qt.transparent)
    p = QPainter(pm)
    p.setRenderHint(QPainter.Antialiasing)
    grad = QRadialGradient(diameter / 2, diameter / 2, diameter / 2)
    grad.setColorAt(0.0, QColor(255, 255, 255, core_alpha))
    grad.setColorAt(0.55, QColor(255, 255, 255, int(core_alpha * 0.55)))
    grad.setColorAt(1.0, QColor(255, 255, 255, 0))
    from PySide6.QtGui import QBrush, QPen
    p.setPen(QPen(Qt.NoPen))
    p.setBrush(QBrush(grad))
    p.drawEllipse(0, 0, diameter, diameter)
    p.end()
    return pm


def make_star_flake_sprite(size=64):
    from PySide6.QtCore import Qt, QPointF
    from PySide6.QtGui import QPixmap, QPainter, QColor, QPen
    pm = QPixmap(size, size)
    pm.fill(Qt.transparent)
    p = QPainter(pm)
    p.setRenderHint(QPainter.Antialiasing)
    c = size / 2.0
    R = size * 0.42
    pen = QPen(QColor(255, 255, 255, 235))
    pen.setWidthF(size * 0.055)
    pen.setCapStyle(Qt.RoundCap)
    p.setPen(pen)
    for k in range(6):
        a = k * math.pi / 3.0
        ex, ey = c + R * math.cos(a), c + R * math.sin(a)
        p.drawLine(QPointF(c, c), QPointF(ex, ey))
        for sgn in (-1, 1):
            ba = a + sgn * 0.85
            bx, by = c + R * 0.58 * math.cos(a), c + R * 0.58 * math.sin(a)
            p.drawLine(QPointF(bx, by),
                       QPointF(bx + R * 0.30 * math.cos(ba),
                               by + R * 0.30 * math.sin(ba)))
    p.end()
    return pm


def make_sparkle_sprite(size=36):
    from PySide6.QtCore import Qt, QPointF
    from PySide6.QtGui import (QPainter, QPixmap, QColor, QBrush, QPen,
                               QRadialGradient)
    pm = QPixmap(size, size)
    pm.fill(Qt.transparent)
    p = QPainter(pm)
    p.setRenderHint(QPainter.Antialiasing)
    c = size / 2.0
    R = size * 0.46
    grad = QRadialGradient(c, c, R)
    grad.setColorAt(0.0, QColor(255, 255, 255, 255))
    grad.setColorAt(0.35, QColor(240, 248, 255, 190))
    grad.setColorAt(1.0, QColor(240, 248, 255, 0))
    p.setPen(QPen(Qt.NoPen))
    p.setBrush(QBrush(grad))
    p.drawEllipse(c - R, c - R, 2 * R, 2 * R)
    pts = [QPointF(c, c - R), QPointF(c + R * 0.16, c - R * 0.16),
           QPointF(c + R, c), QPointF(c + R * 0.16, c + R * 0.16),
           QPointF(c, c + R), QPointF(c - R * 0.16, c + R * 0.16),
           QPointF(c - R, c), QPointF(c - R * 0.16, c - R * 0.16)]
    from PySide6.QtGui import QPolygonF
    p.setBrush(QBrush(QColor(255, 255, 255, 230)))
    p.drawPolygon(QPolygonF(pts))
    p.end()
    return pm


def make_tray_icon():
    from PySide6.QtCore import Qt, QPointF, QRectF
    from PySide6.QtGui import (QIcon, QPainter, QPixmap, QColor, QPen,
                               QBrush, QPainterPath)
    size = 64
    pm = QPixmap(size, size)
    pm.fill(Qt.transparent)
    p = QPainter(pm)
    p.setRenderHint(QPainter.Antialiasing)
    c = size / 2.0
    # drift mound along the bottom
    path = QPainterPath()
    path.moveTo(6, 56)
    path.quadTo(20, 44, 34, 52)
    path.quadTo(48, 60, 58, 50)
    path.lineTo(58, 60)
    path.lineTo(6, 60)
    path.closeSubpath()
    p.setPen(QPen(Qt.NoPen))
    p.setBrush(QBrush(QColor(214, 232, 252, 235)))
    p.drawPath(path)
    # snowflake
    pen = QPen(QColor(255, 255, 255, 255))
    pen.setWidthF(3.2)
    pen.setCapStyle(Qt.RoundCap)
    p.setPen(pen)
    R = 17.0
    for k in range(6):
        a = -math.pi / 2 + k * math.pi / 3.0
        ex, ey = c + R * math.cos(a), c - 4 + R * math.sin(a)
        p.drawLine(QPointF(c, c - 4), QPointF(ex, ey))
        for sgn in (-1, 1):
            ba = a + sgn * 0.85
            bx, by = c + R * 0.55 * math.cos(a), c - 4 + R * 0.55 * math.sin(a)
            p.drawLine(QPointF(bx, by),
                       QPointF(bx + R * 0.34 * math.cos(ba),
                               by + R * 0.34 * math.sin(ba)))
    p.end()
    return QIcon(pm)


# --------------------------------------------------------------------------
# Qt imports (kept here, above the widget classes; main() checks QT_OK)
# --------------------------------------------------------------------------

try:
    from PySide6.QtCore import Qt, QTimer, QRectF, QPoint
    from PySide6.QtGui import (QCursor, QGuiApplication, QIcon, QAction)
    from PySide6.QtWidgets import (QApplication, QWidget, QSystemTrayIcon,
                                   QMenu)
    QT_OK = True
    _QT_IMPORT_ERROR = None
except Exception as _qt_err:  # pragma: no cover - handled in main()
    QT_OK = False
    _QT_IMPORT_ERROR = _qt_err

    class QWidget(object):  # placeholder so the module still imports
        pass


# --------------------------------------------------------------------------
# Overlay widget (one per monitor)
# --------------------------------------------------------------------------

class Overlay(QWidget):
    def __init__(self, sim, sprites, scr_rect):
        from PySide6.QtCore import Qt
        super().__init__(None)
        self.sim = sim
        self.sprites = sprites
        self.scr = scr_rect        # global logical (x, y, w, h)
        self.setAttribute(Qt.WA_TransparentForMouseEvents, True)
        self.setAttribute(Qt.WA_TranslucentBackground, True)
        self.setAttribute(Qt.WA_ShowWithoutActivating, True)
        flags = (Qt.FramelessWindowHint | Qt.WindowStaysOnTopHint |
                 Qt.Tool | Qt.NoDropShadowWindowHint)
        self.setWindowFlags(flags)
        self.setStyleSheet("background: transparent;")
        self.setGeometry(scr_rect[0], scr_rect[1], scr_rect[2], scr_rect[3])

    def showEvent(self, ev):
        super().showEvent(ev)
        try:
            self.sim.own_hwnds.add(int(self.winId()))
        except Exception:
            pass
        set_noactivate(int(self.winId()))

    # -- painting --------------------------------------------------------------
    def paintEvent(self, _ev):
        from PySide6.QtCore import Qt, QPointF, QRectF
        from PySide6.QtGui import (QPainter, QColor, QBrush, QPen, QPainterPath,
                                   QLinearGradient)
        sim = self.sim
        p = QPainter(self)
        p.setRenderHint(QPainter.Antialiasing, True)
        p.setRenderHint(QPainter.SmoothPixmapTransform, True)
        # Qt erases a translucent widget's backing store to transparent
        # before paintEvent, so no full-screen clear is needed here.
        p.translate(-self.scr[0], -self.scr[1])

        sx0, sy0 = self.scr[0], self.scr[1]
        sx1, sy1 = sx0 + self.scr[2], sy0 + self.scr[3]

        def visible(x0, y0, x1, y1):
            return not (x1 < sx0 or x0 > sx1 or y1 < sy0 or y0 > sy1)

        # drifts first (snow that has landed), then falling snow above them
        for s in sim.surfaces():
            if not visible(s.left - 6, s.top - s.max_h - 6,
                           s.right + 6, s.top + 20):
                continue
            self._draw_drift(p, s)

        softs = self.sprites["softs"]   # size-bucketed sprites, drawn 1:1
        star = self.sprites["star"]
        for f in sim.flakes:
            if f.x < sx0 - 12 or f.x > sx1 + 12 or f.y < sy0 - 12 or f.y > sy1 + 12:
                continue
            if f.star:
                sz = f.r * 5.2
                p.save()
                p.translate(f.x, f.y)
                p.rotate(math.degrees(f.angle))
                p.drawPixmap(int(-sz / 2), int(-sz / 2), int(sz), int(sz), star)
                p.restore()
            else:
                sz = f.r * 4.4
                if sz <= 11:
                    spr = softs[0]
                elif sz <= 17:
                    spr = softs[1]
                elif sz <= 25:
                    spr = softs[2]
                elif sz <= 35:
                    spr = softs[3]
                else:
                    spr = softs[4]
                p.drawPixmap(int(f.x - spr.width() / 2),
                             int(f.y - spr.height() / 2), spr)

        # falling chunks of knocked-off drift
        for c in sim.chunks:
            if not visible(c.x - c.w, c.y - c.h, c.x + c.w, c.y + c.h):
                continue
            p.save()
            p.translate(c.x, c.y)
            p.rotate(math.degrees(c.rot))
            grad = QLinearGradient(0, -c.h / 2, 0, c.h / 2)
            grad.setColorAt(0.0, QColor(255, 255, 255, int(245 * c.alpha)))
            grad.setColorAt(1.0, QColor(205, 226, 248, int(235 * c.alpha)))
            path = QPainterPath()
            pts = []
            for k in range(10):
                a = k * math.pi / 5.0
                rr = c.seed_pts[k]
                pts.append(QPointF(c.w * 0.5 * rr * math.cos(a),
                                   c.h * 0.5 * rr * math.sin(a)))
            path.moveTo(pts[0])
            for k in range(1, 11):
                cur = pts[k % 10]
                nxt = pts[(k + 1) % 10]
                mid = QPointF((cur.x() + nxt.x()) / 2, (cur.y() + nxt.y()) / 2)
                path.quadTo(cur.x(), cur.y(), mid.x(), mid.y())
            path.closeSubpath()
            # soft shadow so falling snow still reads against white pages
            p.save()
            p.translate(2.5, 3.5)
            p.setPen(QPen(QColor(0, 0, 0, 0)))
            p.setBrush(QBrush(QColor(105, 135, 175, 80)))
            p.drawPath(path)
            p.restore()
            p.setPen(QPen(QColor(165, 192, 228, int(150 * c.alpha)), 1.0))
            p.setBrush(QBrush(grad))
            p.drawPath(path)
            p.restore()

        # sparkles twinkling on the drifts / along the cursor trail
        spark = self.sprites["sparkle"]
        for sp in sim.sparkles:
            if sp.x < sx0 - 16 or sp.x > sx1 + 16 or sp.y < sy0 - 16 or sp.y > sy1 + 16:
                continue
            frac = sp.age / sp.ttl if sp.ttl > 0 else 1.0
            alpha = math.sin(min(frac, 1.0) * math.pi)
            if alpha <= 0.03:
                continue
            sz = sp.size * (0.6 + 0.7 * alpha) * 2.4
            p.save()
            p.setOpacity(alpha)
            p.drawPixmap(int(sp.x - sz / 2), int(sp.y - sz / 2),
                         int(sz), int(sz), spark)
            p.restore()
        p.end()

    def _draw_drift(self, p, s):
        from PySide6.QtCore import QPointF
        from PySide6.QtGui import (QColor, QBrush, QPen, QPainterPath,
                                   QLinearGradient)
        rh = s.render_h
        if not rh or max(rh) < 1.1:
            return
        top = float(s.top)
        left = float(s.left)
        right = float(s.right)
        maxh = max(rh)

        # Visible runs: segments of this drift not covered by a window in
        # front of it (the overlay is always on top, so without this a
        # hidden window's drift would shine through the window above it).
        tops = []
        for i, h in enumerate(rh):
            x = left + s.seg_center_u(i)
            bump = s.bump[i] * min(1.0, h / 7.0) if i < len(s.bump) else 0.0
            tops.append((x, top - h - bump))
        if not tops:
            return
        runs = s.runs
        if not runs:
            return

        sh_grad = QLinearGradient(0, top, 0, top + 9)
        sh_grad.setColorAt(0.0, QColor(80, 115, 170, 66))
        sh_grad.setColorAt(1.0, QColor(80, 115, 170, 0))
        grad = QLinearGradient(0, top - maxh - 3, 0, top + 1)
        grad.setColorAt(0.0, QColor(255, 255, 255, 252))
        grad.setColorAt(0.45, QColor(244, 249, 255, 250))
        grad.setColorAt(1.0, QColor(198, 220, 246, 252))

        for (i0, i1) in runs:
            run_tops = tops[i0:i1 + 1]
            run_left = left + i0 * SEG - (2.5 if i0 == 0 else SEG * 0.5)
            run_right = left + (i1 + 1) * SEG + (2.5 if i1 == len(tops) - 1 else SEG * 0.5)
            if i0 == 0:
                run_left = left - 2.5
            if i1 == len(tops) - 1:
                run_right = right + 2.5

            # soft shadow the drift casts onto the window below its top edge
            p.setPen(QPen(QColor(0, 0, 0, 0)))
            p.setBrush(QBrush(sh_grad))
            p.drawRect(run_left, top, run_right - run_left, 9)

            # icicles hanging from the drift over the window's top border
            for (u_frac, lf, wd) in s.icicles:
                u = u_frac * s.width
                if u < i0 * SEG or u > (i1 + 1) * SEG:
                    continue
                h = s.render_height_at_u(u)
                if h < 9:
                    continue
                ln = (4.0 + 7.0 * lf) * min(1.0, max(0.0, (h - 10.0) / 10.0))
                x = left + u
                igrad = QLinearGradient(x, top, x, top + ln)
                igrad.setColorAt(0.0, QColor(205, 234, 255, 150))
                igrad.setColorAt(1.0, QColor(235, 248, 255, 40))
                tri = QPainterPath()
                tri.moveTo(x - wd, top + 0.5)
                tri.lineTo(x + wd, top + 0.5)
                tri.lineTo(x, top + ln)
                tri.closeSubpath()
                p.setBrush(QBrush(igrad))
                p.setPen(QPen(QColor(160, 200, 238, 90), 0.6))
                p.drawPath(tri)

            # the drift body: a bumpy white cap sitting on the top edge
            pts = [QPointF(x, y) for (x, y) in run_tops]
            path = QPainterPath()
            path.moveTo(run_left, top + 1.5)
            path.lineTo(run_left,
                        top - max(1.0, (top - run_tops[0][1]) * 0.45))
            if len(pts) >= 2:
                path.lineTo(pts[0].x(), pts[0].y())
                for k in range(1, len(pts) - 1):
                    mx = (pts[k].x() + pts[k + 1].x()) / 2
                    my = (pts[k].y() + pts[k + 1].y()) / 2
                    path.quadTo(pts[k].x(), pts[k].y(), mx, my)
                path.lineTo(pts[-1].x(), pts[-1].y())
            else:
                path.lineTo(pts[0].x(), pts[0].y())
            path.lineTo(run_right,
                        top - max(1.0, (top - run_tops[-1][1]) * 0.45))
            path.lineTo(run_right, top + 1.5)
            path.closeSubpath()
            p.setBrush(QBrush(grad))
            p.setPen(QPen(QColor(168, 194, 230, 110), 0.8))
            p.drawPath(path)

            # bright crest line along the silhouette
            if len(pts) >= 2:
                crest = QPainterPath()
                crest.moveTo(pts[0].x(), pts[0].y())
                for k in range(1, len(pts) - 1):
                    mx = (pts[k].x() + pts[k + 1].x()) / 2
                    my = (pts[k].y() + pts[k + 1].y()) / 2
                    crest.quadTo(pts[k].x(), pts[k].y(), mx, my)
                crest.lineTo(pts[-1].x(), pts[-1].y())
                p.setPen(QPen(QColor(255, 255, 255, 235), 1.6))
                p.setBrush(QBrush(QColor(0, 0, 0, 0)))
                p.drawPath(crest)


# --------------------------------------------------------------------------
# Qt / Windows glue
# --------------------------------------------------------------------------

def screen_logical_rects():
    out = []
    for scr in QGuiApplication.screens():
        g = scr.geometry()
        out.append((g.x(), g.y(), g.width(), g.height()))
    return out or [(0, 0, 1920, 1080)]


def make_phys_to_logical():
    """Physical (Win32) pixel -> Qt logical global coordinate."""
    screens = []
    for scr in QGuiApplication.screens():
        g = scr.geometry()
        dpr = scr.devicePixelRatio() or 1.0
        screens.append((g.x() * dpr, g.y() * dpr, g.width() * dpr,
                        g.height() * dpr, dpr))

    def convert(px, py):
        for (x, y, w, h, dpr) in screens:
            if x <= px < x + w and y <= py < y + h:
                return (px / dpr, py / dpr)
        dpr = screens[0][4] if screens else 1.0
        return (px / dpr, py / dpr)

    return convert


def autostart_register(engine_path, script_path):
    import winreg
    key = winreg.CreateKey(winreg.HKEY_CURRENT_USER,
                           r"Software\Microsoft\Windows\CurrentVersion\Run")
    try:
        winreg.SetValueEx(key, "DesktopSnow", 0, winreg.REG_SZ,
                          f'"{engine_path}" "{script_path}"')
    finally:
        winreg.CloseKey(key)


def autostart_unregister():
    import winreg
    key = winreg.OpenKey(winreg.HKEY_CURRENT_USER,
                         r"Software\Microsoft\Windows\CurrentVersion\Run",
                         0, winreg.KEY_SET_VALUE)
    try:
        winreg.DeleteValue(key, "DesktopSnow")
    except FileNotFoundError:
        pass
    finally:
        winreg.CloseKey(key)


def autostart_enabled():
    import winreg
    try:
        key = winreg.OpenKey(winreg.HKEY_CURRENT_USER,
                             r"Software\Microsoft\Windows\CurrentVersion\Run",
                             0, winreg.KEY_READ)
        try:
            winreg.QueryValueEx(key, "DesktopSnow")
            return True
        finally:
            winreg.CloseKey(key)
    except OSError:
        return False


def pythonw_path():
    exe = sys.executable
    cand = os.path.join(os.path.dirname(exe), "pythonw.exe")
    return cand if os.path.exists(cand) else exe


# --------------------------------------------------------------------------
# Main application
# --------------------------------------------------------------------------

class DesktopSnowApp:
    def __init__(self, level, debug, start_with_windows=False):
        self.debug = debug
        self.log_lines = []

        def log(msg):
            line = f"[DesktopSnow {time.strftime('%H:%M:%S')}] {msg}"
            if debug:
                print(line, flush=True)
            self.log_lines.append(line)
            if len(self.log_lines) > 300:
                del self.log_lines[:200]

        self.log = log
        self.app = QApplication.instance() or QApplication(sys.argv[:1])
        self.app.setQuitOnLastWindowClosed(False)

        phys2log = make_phys_to_logical()
        self.sim = SnowSim(phys2log, screen_logical_rects, log)
        self.sim.level = max(0, min(len(LEVELS) - 1, level))

        self.sprites = {
            "softs": [make_soft_sprite(s, 235) for s in (10, 16, 24, 34, 46)],
            "star": make_star_flake_sprite(64),
            "sparkle": make_sparkle_sprite(36),
        }
        self.overlays = {}      # screen name -> Overlay
        self._rebuild_overlays()
        self.app.screenAdded.connect(lambda _s: self._rebuild_overlays())
        self.app.screenRemoved.connect(lambda _s: self._rebuild_overlays())

        self._build_tray()

        self.last_tick = time.monotonic()
        self.timer = QTimer()
        self.timer.timeout.connect(self._tick)
        self.timer.start(33)   # ~30 fps: smooth snow, half the paint cost

        self.style_timer = QTimer()
        self.style_timer.timeout.connect(self._reassert_styles)
        self.style_timer.start(1000)

        if start_with_windows:
            try:
                autostart_register(pythonw_path(),
                                   os.path.abspath(__file__))
                self.log("registered Start-with-Windows (Run key)")
            except Exception as e:
                self.log(f"autostart registration failed: {e}")

        dec = " — December snow ❄" if time.localtime().tm_mon == 12 else ""
        self.log(f"running, level={LEVELS[self.sim.level][0]}"
                 f" ({LEVELS[self.sim.level][1]} flakes){dec}")
        print(f"[DesktopSnow] running (level {LEVELS[self.sim.level][0]}). "
              f"Tray icon has More snow / Less snow / Exit.", flush=True)

    # -- overlays -------------------------------------------------------------
    def _rebuild_overlays(self):
        wanted = {}
        for scr in QGuiApplication.screens():
            g = scr.geometry()
            wanted[scr.name()] = (g.x(), g.y(), g.width(), g.height(), scr)
        for name in list(self.overlays):
            if name not in wanted:
                ov = self.overlays.pop(name)
                try:
                    self.sim.own_hwnds.discard(int(ov.winId()))
                except Exception:
                    pass
                ov.hide()
                ov.deleteLater()
        for name, (x, y, w, h, scr) in wanted.items():
            ov = self.overlays.get(name)
            if ov is None:
                ov = Overlay(self.sim, self.sprites, (x, y, w, h))
                self.overlays[name] = ov
                ov.show()
                ov.raise_()
            else:
                ov.scr = (x, y, w, h)
                if (ov.x(), ov.y(), ov.width(), ov.height()) != (x, y, w, h):
                    ov.setGeometry(x, y, w, h)
                    ov.show()
            try:
                self.sim.own_hwnds.add(int(ov.winId()))
            except Exception:
                pass
            set_noactivate(int(ov.winId()))

    def _reassert_styles(self):
        # Qt occasionally reconfigures extended styles; keep click-through +
        # no-activate pinned, and keep overlays above everything.
        for ov in self.overlays.values():
            try:
                hwnd = int(ov.winId())
                self.sim.own_hwnds.add(hwnd)
                set_noactivate(hwnd)
            except Exception:
                pass

    # -- tray --------------------------------------------------------------------
    def _build_tray(self):
        self.tray = QSystemTrayIcon()
        self.tray.setIcon(make_tray_icon())
        dec = time.localtime().tm_mon == 12
        self.tray.setToolTip("Desktop Snow ❄ — drifts where they fall"
                             + (" (December snow!)" if dec else ""))
        self.menu = QMenu()
        head = QAction(self.menu)
        head.setText("Desktop Snow" + (" ❄ December snow" if dec else ""))
        head.setEnabled(False)
        self.menu.addAction(head)

        self.act_more = QAction("More snow", self.menu)
        self.act_more.triggered.connect(self.more_snow)
        self.menu.addAction(self.act_more)

        self.act_less = QAction("Less snow", self.menu)
        self.act_less.triggered.connect(self.less_snow)
        self.menu.addAction(self.act_less)

        self.act_status = QAction(self.menu)
        self.act_status.setEnabled(False)
        self.menu.addAction(self.act_status)

        self.menu.addSeparator()

        self.act_gust = QAction("Gust of wind", self.menu)
        self.act_gust.triggered.connect(self.gust_now)
        self.menu.addAction(self.act_gust)

        self.act_auto = QAction("Start with Windows", self.menu)
        self.act_auto.setCheckable(True)
        try:
            self.act_auto.setChecked(autostart_enabled())
        except Exception:
            self.act_auto.setChecked(False)
        self.act_auto.triggered.connect(self._toggle_autostart)
        self.menu.addAction(self.act_auto)

        self.menu.addSeparator()

        self.act_exit = QAction("Exit", self.menu)
        self.act_exit.triggered.connect(self.quit)
        self.menu.addAction(self.act_exit)

        self.tray.setContextMenu(self.menu)
        self.tray.activated.connect(self._tray_activated)
        self.tray.show()
        self._refresh_status()

    def _refresh_status(self):
        lvl = LEVELS[self.sim.level]
        self.act_status.setText(f"Snowfall: {lvl[0]}")

    def _tray_activated(self, reason):
        # Left-click shows the menu too (right-click is the Windows standard);
        # double-click sends a gust as a little hello.
        from PySide6.QtWidgets import QSystemTrayIcon as STI
        if reason == STI.ActivationReason.Trigger:
            self.menu.popup(QCursor.pos())
        elif reason == STI.ActivationReason.DoubleClick:
            self.gust_now()

    def more_snow(self):
        if self.sim.level < len(LEVELS) - 1:
            self.sim.level += 1
        self._refresh_status()
        self.log(f"tray: More snow -> {LEVELS[self.sim.level][0]}")

    def less_snow(self):
        if self.sim.level > 0:
            self.sim.level -= 1
        self._refresh_status()
        self.log(f"tray: Less snow -> {LEVELS[self.sim.level][0]}")

    def gust_now(self):
        now = time.monotonic()
        self.sim.gust_t0 = now
        self.sim.next_gust = now + random.uniform(22.0, 45.0)
        for tr in list(self.sim.windows.values()):
            if not tr.iconic and tr.surf.mean_height() > 7.0:
                self.sim._shed(tr.surf, 0.18, now, falling=False,
                               visible_only=True)
        self.log("tray: Gust of wind")

    def _toggle_autostart(self, checked):
        try:
            if checked:
                autostart_register(pythonw_path(), os.path.abspath(__file__))
            else:
                autostart_unregister()
            self.log(f"Start with Windows {'on' if checked else 'off'}")
        except Exception as e:
            self.log(f"autostart toggle failed: {e}")

    # -- loop ---------------------------------------------------------------------
    def _tick(self):
        now = time.monotonic()
        dt = now - self.last_tick
        self.last_tick = now
        if dt > 0.08:
            dt = 0.08
        elif dt <= 0:
            dt = 0.016
        pos = QCursor.pos()
        self.sim.update(dt, (pos.x(), pos.y()))
        for ov in self.overlays.values():
            ov.update()

    def quit(self):
        self.log("exit requested")
        try:
            self.tray.hide()
        except Exception:
            pass
        for ov in list(self.overlays.values()):
            ov.hide()
        self.app.quit()

    def run(self):
        return self.app.exec()


def main(argv=None):
    ap = argparse.ArgumentParser(
        prog="Desktop Snow",
        description="Snow falls on the desktop and piles up on your windows.")
    ap.add_argument("--level", type=int, default=None,
                    help="starting snowfall 0=Sparse .. 5=Blizzard (default Steady)")
    ap.add_argument("--debug", action="store_true",
                    help="log window/drift events to the console")
    ap.add_argument("--install-startup", action="store_true",
                    help="register Start-with-Windows and exit")
    ap.add_argument("--remove-startup", action="store_true",
                    help="remove the Start-with-Windows entry and exit")
    args = ap.parse_args(argv)

    if args.install_startup:
        autostart_register(pythonw_path(), os.path.abspath(__file__))
        print("[DesktopSnow] Start-with-Windows installed (HKCU Run).")
        return 0
    if args.remove_startup:
        autostart_unregister()
        print("[DesktopSnow] Start-with-Windows removed.")
        return 0

    if not QT_OK:
        print("Desktop Snow needs PySide6. Install it with:\n"
              "    pip install PySide6\n"
              f"(import error: {_QT_IMPORT_ERROR})", file=sys.stderr)
        return 2

    # On Windows, give ourselves a stable AppUserModelID so the tray icon is
    # a proper pinned-style icon. Must run before QApplication construction.
    try:
        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(
            "kosti.DesktopSnow.1")
    except Exception:
        pass

    # single instance: a second Desktop Snow would only double the drifts
    from PySide6.QtCore import QLockFile, QStandardPaths
    lock_path = os.path.join(QStandardPaths.writableLocation(
        QStandardPaths.StandardLocation.TempLocation), "desktop_snow.lock")
    lock = QLockFile(lock_path)
    lock.setStaleLockTime(0)
    if not lock.tryLock(120):
        print("[DesktopSnow] already running -- not starting a second copy.",
              flush=True)
        return 0

    level = DEFAULT_LEVEL
    env_level = os.environ.get("SNOW_LEVEL")
    if env_level:
        try:
            level = int(env_level)
        except ValueError:
            pass
    if args.level is not None:
        level = args.level

    app = DesktopSnowApp(level, args.debug)
    # keep the lock object alive for the process lifetime
    app._instance_lock = lock
    return app.run()


if __name__ == "__main__":
    sys.exit(main())
