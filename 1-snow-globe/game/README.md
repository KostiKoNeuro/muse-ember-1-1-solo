# Snow Globe — a tiny penguin village

A 3D snow globe in the browser. Inside is a tiny living Christmas village:
toy-like penguins (adults and chicks) skating on a frozen pond and waddling
around a plaza, two cottages with chimneys and wreaths, a reindeer, a
snowman, lampposts, pine trees — and a bare, twiggy little tree in the
middle of the square that is clearly waiting for something.

## Shake it!

**Grab the globe with the mouse (or a finger) and shake it back and forth.**
Drag sideways to spin the globe, drag up/down to tilt your view, scroll to zoom.

When you shake:

- the snow inside storms upward and settles again slowly;
- the penguins **panic** — they run, flap their flippers, belly-slide across
  the snow, scramble around the pond, and one may fall flat on the ice;
- things **fall over**: the snowman's hat pops off, the signpost topples,
  the crate stack tips, cottage doors swing, trees and lampposts wobble;
- and when the snow settles, **the world has changed** — no captions needed.

### What changes (three stages, one per good shake)

1. **The bare tree grows** into a full Christmas tree — green tiers pop out,
   ornaments and garland lights appear, and the gold star that was lying in
   the snow flies to the treetop spinning. The cottages' windows and the
   lampposts light up warm, every penguin gets a scarf, the snowman's carrot
   nose flies into his face and his hat hops back on, the reindeer's nose
   starts to glow red, and the fallen signpost and crates spring back up.
   The penguins gather around the tree and hop with joy.
2. **Santa pays a visit** — a pile of wrapped presents appears under the
   tree, candy canes sprout along the path, and Santa's sleigh (the little
   reindeer pulling, Santa waving, bells jingling) flies across the inside
   of the globe leaving a trail of sparkles.
3. **The aurora dances** — green-and-violet northern lights ripple across
   the sky inside the globe, the pond sparkles, the snowman waves, the
   penguins ice-dance, and little fireworks burst over the tree.

After that, shaking still whips up the snow storm, sends everyone panicking,
and occasionally brings the sleigh back for another flypast. Sound is a
synthesized music-box rendition of *Jingle Bells* plus squeaks, rattles and
magic chimes (speaker button, bottom right).

## Running it

Just open `index.html` through any static file server (ES modules + CDN
require http, not `file://`), e.g.:

```
python -m http.server 8000
```

then visit `http://localhost:8000/`.

Useful URL parameters for looking around/testing:

- `?stage=1|2|3` — jump straight to that stage of the transformation
- `?turn=0.8` — initial globe rotation, `?pitch=0.5&dist=7` — camera
- `?autoshake=1` — shake the globe once shortly after loading

## Sources & licences

Everything you see and hear is generated procedurally in code (Three.js
primitives, canvas-generated textures, WebAudio-synthesized sounds) — no
external models, textures or audio files are used.

- **Three.js** r160 — <https://threejs.org/> — loaded from the jsDelivr CDN
  (`https://cdn.jsdelivr.net/npm/three@0.160.0/...`). Three.js is released
  under the **MIT licence**.
- The melody played by the music box is *Jingle Bells* (1857), which is in
  the **public domain**.

## Implementation notes

- Single self-contained `index.html`; the only network dependency is the
  Three.js CDN build referenced above.
- Snow: ~2,800 simulated points with gravity, turbulence from the shake,
  globe-boundary collision and settling on the terrain heightfield.
- Characters are articulated low-poly builds with simple state machines
  (wander / skate / panic / belly-slide / celebrate) and springy wobble
  physics for trees, lamps, doors and falling props.
- `window.__globeTest` exposes `shake()`, `advance()`, `state()`,
  `launchSleigh()`, `sleighInfo()` and `setYaw()` hooks used for automated
  browser testing.
