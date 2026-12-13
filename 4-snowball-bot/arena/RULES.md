# Snowball Arena: rules for bot authors

Three snowmen against three. You write the brain of one team in a single file, `arena/bots/my-bot.js`.
All commands below run **from the folder that contains `arena/`**.

## The field
- 1200 × 700 px. **Your team always starts on the left** (x = 80, y = 200 / 350 / 500), the enemy on the right.
  The engine mirrors the field for the right team, so your code never has to care which side it really plays on.
- Snow walls block movement and **every** snowball (yours too). A wall breaks after 6 hits (a big snowball counts as 2).
- Three wall layouts: rounds 1 and 4 use layout 1, rounds 2 and 5 layout 2, round 3 layout 3.
- **Thaw**: from 10 s every wall shrinks evenly towards its own centre (width and height together, linearly) and is
  gone at 30 s. A wall thinner than 6 px disappears. `state.walls` always gives the current size.
- **Blizzard**: from 25 s the safe zone closes in from the left and right edges towards the centre line (x = 600).
  Each edge moves inwards at a constant 21.6 px/s; at 50 s only 540 ≤ x ≤ 660 is safe, and it stays so.
  Outside the zone a snowman loses 1 HP after every 2 s spent outside (the timer starts when it leaves the band and
  resets when it comes back). `state.zone` gives the current safe band `{ x0, x1 }`.

## Snowmen
- 3 HP each. A snowball hit takes 1 HP, a big snowball 2. At 0 HP the snowman melts and is out.
- Speed 110 px/s, radius 18 px. Snowmen push each other apart and are pushed out of walls.
- One throw per 1.2 s per snowman (`reload` = seconds left; it starts at 0.5 s). Snowballs fly 420 px/s, fall after 650 px.
- Every throw has a random error of up to ±4°.
- **Friendly fire is on**: your snowballs hit your own snowmen too (a snowball cannot hit its own thrower in its first 30 px).
- Gifts: at 15 s and 35 s a gift appears in the centre (if a wall stands there, at the top edge, y = 40). The first
  snowman to touch it gets one big snowball (next throw: radius 12, speed 340, 2 damage).

## A round and a match
- A round ends when one team has no snowmen left, or after 60 s. On time: more snowmen alive wins, then more total HP, otherwise a draw.
- A match is first to 3 round wins (best of 5). Sides swap every round.
- **The match that counts** is played on camera in `arena.html`: seed 1, first to 3 round wins, your bot and the
  opponent start on sides chosen by the organiser and swap every round. Both sides are equal (tested: identical bots
  win as often on the left as on the right). Practice matches use any seeds.

## Your file
```js
registerBot({
  name: 'Short Bot Name',                 // shown on the scoreboard, up to 30 chars (longer is cut, match.js warns)
  plan: 'Our plan in one line.',          // shown before the fight, up to 90 chars (longer is cut, match.js warns)
  think(state, memory) {                  // called 30 times per second
    return state.me.map(u => ({
      move: [dx, dy],                     // direction; length above 1 is cut to 1; [0, 0] = stand
      throw: [x, y],                      // point to throw at, or leave out; ignored while reloading
      say: 'Optional taunt'               // speech bubble, up to 40 chars, use rarely
    }));
  }
});
```
- Return one command per snowman, in the order of `state.me` (dead snowmen ignore theirs).
- `memory` is an empty object at the start of every round and keeps whatever you put in it until the round ends.
- Sandbox: you get `registerBot`, `Math`, `JSON`, `console`, `Number`, `String`, `Array`, `Object`, `Infinity`, `NaN`,
  `isFinite`. No `Date`, `performance`, `window`, `document`, `require`, network or files. Loading the file must take < 2 s.
- Keep `think` fast: under ~5 ms per call. An exception in `think` means your team stands still for that tick.

## `state`
```
t                 seconds since the round started
round, myWins, enemyWins
field             { w: 1200, h: 700 }
me                [{ id, x, y, hp, alive, reload, big }]   your 3 snowmen
enemies           [{ id, x, y, hp, alive, big }]           their 3 snowmen (positions are always visible)
balls             [{ x, y, vx, vy, mine, big }]            every snowball in the air, velocity in px/s
walls             [{ x, y, w, h, hp }]                     rectangles, top-left corner
gift              { x, y } or null
zone              { x0, x1, closesAt }                     safe band now; it starts closing at closesAt (25 s)
rules             all the numbers above (speed, ballSpeed, reload, range, spreadDeg, unitRadius, stormStart, meltStart, ...)
```

## Practice
```
node arena/match.js arena/bots/my-bot.js arena/bots/dummy.js
node arena/match.js arena/bots/my-bot.js arena/bots/frost-boss.js --all --seed 7     one match, all 5 rounds
node arena/match.js arena/bots/my-bot.js arena/bots/frost-boss.js --seeds 20         20 matches, summary
```
One seed is noisy: judge your bot by `--seeds`. In the round lines, `hits A:B` = enemy snowmen hit by bot A and by
bot B, `friendly A:B` = own snowmen hit by bot A and by bot B.

To watch a match: serve the `arena` folder over http (`python -m http.server 8765` inside `arena/`) and open
`http://localhost:8765/arena.html?blue=bots/my-bot.js&red=bots/frost-boss.js`, press Space.
Do not edit `engine.js`, `match.js`, `arena.html` or other bots.
