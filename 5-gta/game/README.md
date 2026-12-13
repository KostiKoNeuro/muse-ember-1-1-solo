# NEON HARBOR — Demo Vol.1: "Milk Run"

A GTA-style 3D open-world demo in the browser. One small sunset city
(**Vermilion Bay**), one hero (**Juno Vale**), one mission — with a bride,
a police-chief father-in-law, and 4 wanted stars riding on it.

Walk around and **steal any car** in the city: parked cars, moving traffic
(pull the driver out!), taxis, pickups, vans, sports cars — even the police
cruisers parked outside the VBPD station. Breaking the law raises your
**wanted level (0–5 stars)** and the police really chase you: patrol cars
pursue and ram, foot cops jump out and grab you, roadblocks appear at
3+ stars, and a helicopter with a searchlight joins at 4+.

Lose the heat by breaking line of sight, or splash fresh paint at
**PAY 'N SPRAY** (cyan, centre-east). There's also a no-questions **chop
shop** at the docks, stunt ramps, cash pickups, near-miss bonuses and nitro.

## The mission (no spoilers beyond the first payphone call)

Max has a job: lift the turquoise '69 Comet from the Star Motel lot and
deliver it to the Bay Freight warehouse at the Docks. Then… plans change.
Twice. Drive gently, get paid by condition, and hole up at the motel when
the fleet is done with you.

## Controls

| Input | Action |
|---|---|
| `W A S D` / arrows | Walk / drive |
| `Shift` | Sprint (on foot) / Nitro (in car) |
| `E` | Steal / enter / exit car |
| `Space` | Jump (on foot) / handbrake (in car) |
| `H` | Horn |
| `M` | Sound on/off |
| `Esc` / `P` | Pause |
| Mouse drag / wheel | Camera orbit / zoom |

Touch controls appear on touch devices. Click **PLAY THE DEMO** to start
(audio is synthesized in-browser after that click).

## Running

Serve the folder with any static server and open `index.html`, e.g.:

```bash
python -m http.server 8765
# -> http://localhost:8765
```

An internet connection is needed for the Three.js CDN (and Google Fonts,
which gracefully falls back to system fonts offline).

## Sources & licenses

Everything you see and hear is **generated in code** — buildings, cars,
characters, textures (canvas-generated), particles and all sound
(Web Audio API synthesis: engine, sirens, horns, crashes, music loop).
No third-party models, textures or audio files are used.

External libraries loaded from CDN:

- **Three.js** `0.160.0` — <https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js>
  License: MIT (<https://github.com/mrdoob/three.js/blob/dev/LICENSE>).
- **Google Fonts** — Bebas Neue & Inter, served by Google Fonts.
  License: SIL Open Font License 1.1 (both fonts).
  <https://fonts.google.com> (fallback: system fonts).

## Structure

- `index.html` — the entire game: renderer, city generator, vehicle/pedestrian
  AI, police system, wanted system, mission state machine, HUD/minimap, synth audio.
- `README.md` — this file.

A debug/testing API is exposed at `window.__NEON__` (used by the developer's
automated playtests: teleport, autopilot, heat control).
