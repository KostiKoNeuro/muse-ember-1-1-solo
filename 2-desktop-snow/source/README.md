# Desktop Snow ❄

Snow falls on your Windows 11 desktop — and it **piles up in drifts on the
top edge of every window and along the taskbar**.

- **Shake a window** (drag it quickly back and forth) and its drift falls off.
- **Close a window** and its snow drops down onto whatever is below.
- **Move the cursor through a drift** and it ploughs a little trail through
  the snow, kicking up sparkles.
- Clicks pass straight through the snow, and the program **never steals
  focus** — your real windows keep the keyboard, always.
- Occasional **gusts of wind** blow flakes sideways and loosen the drifts;
  drifts twinkle with sparkles, and icicles hang from the deeper ones.
  In December it greets you as December snow. ❄

## Install (the December way)

You need Windows 11 and Python 3.10+.

```bat
start_desktop_snow.bat
```

Double-click it — it installs the one dependency (PySide6) if needed and
starts the snow. Or by hand:

```powershell
pip install -r requirements.txt
pythonw snow_desktop.py
```

That's it. Look for the snowflake in the system tray (it may hide under the
**^** overflow arrow the first time). Right-click it:

| Menu item | What it does |
|---|---|
| **More snow** | heavier snowfall, faster drifts (Sparse → Blizzard) |
| **Less snow** | lighter snowfall again |
| Snowfall: *Steady* | current level |
| Gust of wind | a sudden gust, right now |
| Start with Windows | come back by itself next January, and every boot after |
| **Exit** | melts away cleanly |

## Options

```
pythonw snow_desktop.py --level 4        # start at Heavy (0 Sparse .. 5 Blizzard)
pythonw snow_desktop.py --debug          # log shakes, closes, gusts to the console
pythonw snow_desktop.py --install-startup
pythonw snow_desktop.py --remove-startup
```

`SNOW_LEVEL` environment variable does the same as `--level`.
Only one copy runs at a time — starting it twice just says so and exits.

## Uninstall

Tray icon → **Exit**. If you enabled *Start with Windows*, turn it off first
(or run `--remove-startup`), then delete this folder. No files are left
anywhere else.

## Notes

- Multi-monitor: one transparent overlay per screen, drifts follow windows
  across monitors.
- A drifting window carries its snow with it when you drag or resize it;
  minimising a window hides its drift until you restore it.
- Snow from a closed window lands on the window or taskbar below and stays
  there — drifts grow where snow falls.
- Rendering is ~30 fps software painting; expect roughly half a CPU core on
  a dual-1080p desktop at Steady. Drop to *Less snow* if you want it cheaper.
- `manual_check.py` is the (click-happy!) script used to verify every
  behaviour against real windows. Read its header before running it — it
  moves the mouse.
