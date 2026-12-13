// Snowball Arena: rules and simulation. Same code in the browser (arena.html) and in Node (match.js).
// Every bot sees itself on the LEFT side: the engine mirrors the field for the right team.
(function (root) {
  'use strict';

  const RULES = Object.freeze({
    fieldW: 1200, fieldH: 700, unitsPerTeam: 3, unitRadius: 18, hp: 3,
    speed: 110,            // px per second
    ballSpeed: 420, bigBallSpeed: 340, ballRadius: 6, bigBallRadius: 12,
    range: 650,            // a snowball falls after this many px
    reload: 1.2,           // seconds between throws of one snowman
    spreadDeg: 4,          // random throw error, +- degrees
    wallHp: 6,             // snow walls break after this many hits (a big ball counts 2)
    roundTime: 60, tick: 1 / 30,
    giftTimes: [15, 35],   // a gift appears in the centre: whoever touches it, next throw is a big ball (2 damage)
    giftRadius: 16, sayMax: 40, thinkBudgetMs: 25,
    // Blizzard: from stormStart the safe zone closes in from the left and right edges towards the centre line.
    // At stormEnd only |x - 600| <= stormMinHalf is safe. Outside the zone a snowman loses 1 HP every stormHitEvery s.
    stormStart: 25, stormEnd: 50, stormMinHalf: 60, stormHitEvery: 2,
    // Thaw: from meltStart every wall shrinks evenly towards its own centre and is gone at meltEnd.
    meltStart: 10, meltEnd: 30
  });

  function meltK(t) {
    const R = RULES;
    if (t <= R.meltStart) return 1;
    return Math.max(0, 1 - (t - R.meltStart) / (R.meltEnd - R.meltStart));
  }

  function zoneHalf(t) {
    const R = RULES, full = R.fieldW / 2;
    if (t <= R.stormStart) return full;
    const k = Math.min(1, (t - R.stormStart) / (R.stormEnd - R.stormStart));
    return full - (full - R.stormMinHalf) * k;
  }

  // Left half of each layout; the right half is mirrored. "mid" walls stand on the centre line.
  const LAYOUTS = [
    { side: [{ x: 250, y: 140, w: 34, h: 110 }, { x: 250, y: 450, w: 34, h: 110 }, { x: 450, y: 300, w: 40, h: 100 }],
      mid: [{ x: 583, y: 90, w: 34, h: 90 }, { x: 583, y: 520, w: 34, h: 90 }] },
    { side: [{ x: 300, y: 90, w: 130, h: 32 }, { x: 300, y: 578, w: 130, h: 32 }, { x: 380, y: 300, w: 34, h: 100 }],
      mid: [{ x: 570, y: 315, w: 60, h: 70 }] },
    { side: [{ x: 220, y: 290, w: 34, h: 120 }, { x: 430, y: 150, w: 34, h: 90 }, { x: 430, y: 460, w: 34, h: 90 }],
      mid: [{ x: 583, y: 250, w: 34, h: 50 }, { x: 583, y: 400, w: 34, h: 50 }] }
  ];

  function makeRng(seed) {
    let s = (seed >>> 0) || 0x9e3779b9;
    return function () {
      s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
      return s / 4294967296;
    };
  }

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  function circleRect(cx, cy, r, w) {   // returns push vector or null
    const nx = clamp(cx, w.x, w.x + w.w), ny = clamp(cy, w.y, w.y + w.h);
    const dx = cx - nx, dy = cy - ny, d2 = dx * dx + dy * dy;
    if (d2 >= r * r) return null;
    if (d2 > 1e-9) { const d = Math.sqrt(d2); return { x: dx / d * (r - d), y: dy / d * (r - d) }; }
    // centre inside the rectangle: push out along the shortest side
    const l = cx - w.x, rr = w.x + w.w - cx, t = cy - w.y, b = w.y + w.h - cy, m = Math.min(l, rr, t, b);
    if (m === l) return { x: -(l + r), y: 0 };
    if (m === rr) return { x: rr + r, y: 0 };
    if (m === t) return { x: 0, y: -(t + r) };
    return { x: 0, y: b + r };
  }

  function newRound(opts) {
    const R = RULES, W = R.fieldW;
    const lay = LAYOUTS[(opts.layout || 0) % LAYOUTS.length];
    const walls = [];
    let wid = 0;
    for (const w of lay.side) {
      walls.push({ id: wid++, x: w.x, y: w.y, w: w.w, h: w.h, hp: R.wallHp });
      walls.push({ id: wid++, x: W - w.x - w.w, y: w.y, w: w.w, h: w.h, hp: R.wallHp });
    }
    for (const w of lay.mid) walls.push({ id: wid++, x: w.x, y: w.y, w: w.w, h: w.h, hp: R.wallHp });
    for (const w of walls) { w.ox = w.x; w.oy = w.y; w.ow = w.w; w.oh = w.h; }
    const units = [];
    const ys = [200, 350, 500];
    for (let team = 0; team < 2; team++) {
      for (let i = 0; i < R.unitsPerTeam; i++) {
        units.push({ team, id: i, x: team ? W - 80 : 80, y: ys[i], hp: R.hp, reload: 0.5, big: false, alive: true,
          say: '', sayT: 0, dirX: team ? -1 : 1, dirY: 0, hitT: 0 });
      }
    }
    return {
      t: 0, units, walls, balls: [], gift: null, giftIdx: 0, over: false, winner: null, reason: '',
      rng: makeRng(opts.seed), bots: opts.bots, memory: [{}, {}], round: opts.round || 1,
      score: opts.score || [0, 0], slow: [0, 0], errors: [0, 0], lastError: ['', '']
    };
  }

  // What a bot sees. team 1 gets everything mirrored so it also plays from the left.
  function view(S, team) {
    const R = RULES, W = R.fieldW, m = team === 1;
    const mx = x => (m ? W - x : x), mv = v => (m ? -v : v);
    const pub = u => ({ id: u.id, x: mx(u.x), y: u.y, hp: u.hp, alive: u.alive, big: u.big });
    return {
      t: +S.t.toFixed(3), round: S.round, myWins: S.score[team], enemyWins: S.score[1 - team],
      field: { w: R.fieldW, h: R.fieldH },
      me: S.units.filter(u => u.team === team).map(u => Object.assign(pub(u), { reload: Math.max(0, +u.reload.toFixed(3)) })),
      enemies: S.units.filter(u => u.team !== team).map(pub),
      balls: S.balls.map(b => ({ x: mx(b.x), y: b.y, vx: mv(b.vx), vy: b.vy, mine: b.team === team, big: b.big })),
      walls: S.walls.map(w => ({ x: m ? W - w.x - w.w : w.x, y: w.y, w: w.w, h: w.h, hp: w.hp })),
      gift: S.gift ? { x: mx(S.gift.x), y: S.gift.y } : null,
      zone: { x0: W / 2 - zoneHalf(S.t), x1: W / 2 + zoneHalf(S.t), closesAt: R.stormStart },
      rules: Object.assign({}, R)
    };
  }

  function now() { return (typeof performance !== 'undefined' ? performance : Date).now(); }

  function step(S) {
    const R = RULES, dt = R.tick, W = R.fieldW, H = R.fieldH, ev = [];
    if (S.over) return ev;

    // 1. bots think (both see the same moment)
    const cmds = [null, null];
    for (let team = 0; team < 2; team++) {
      const bot = S.bots[team];
      if (!bot) continue;
      const t0 = now();
      try { cmds[team] = bot.think(view(S, team), S.memory[team]); }
      catch (e) { S.errors[team]++; S.lastError[team] = String(e && e.message || e).slice(0, 120); }
      if (now() - t0 > R.thinkBudgetMs) S.slow[team]++;
    }

    // 2. apply commands
    for (let team = 0; team < 2; team++) {
      const list = Array.isArray(cmds[team]) ? cmds[team] : [];
      const mine = S.units.filter(u => u.team === team);
      for (let i = 0; i < mine.length; i++) {
        const u = mine[i], c = list[i];
        u.mvx = 0; u.mvy = 0;
        if (!u.alive || !c || typeof c !== 'object') continue;
        if (Array.isArray(c.move)) {
          let dx = +c.move[0] || 0, dy = +c.move[1] || 0;
          if (team === 1) dx = -dx;
          const l = Math.hypot(dx, dy);
          if (l > 1) { dx /= l; dy /= l; }
          u.mvx = dx; u.mvy = dy;
          if (l > 0.05) { u.dirX = dx; u.dirY = dy; }
        }
        if (typeof c.say === 'string' && c.say.trim()) { u.say = c.say.slice(0, R.sayMax); u.sayT = 1.6; }
        if (Array.isArray(c.throw) && u.reload <= 0) {
          let tx = +c.throw[0], ty = +c.throw[1];
          if (!isFinite(tx) || !isFinite(ty)) continue;
          if (team === 1) tx = W - tx;
          let ang = Math.atan2(ty - u.y, tx - u.x);
          ang += (S.rng() * 2 - 1) * R.spreadDeg * Math.PI / 180;
          const big = u.big, sp = big ? R.bigBallSpeed : R.ballSpeed, off = R.unitRadius + 4;
          S.balls.push({ x: u.x + Math.cos(ang) * off, y: u.y + Math.sin(ang) * off, vx: Math.cos(ang) * sp,
            vy: Math.sin(ang) * sp, team, owner: u.id, big, dist: 0 });
          u.big = false; u.reload = R.reload; u.dirX = Math.cos(ang); u.dirY = Math.sin(ang);
          ev.push({ type: 'throw', team, id: u.id, big });
        }
      }
    }

    // 3a. thaw: walls shrink towards their centre, a wall thinner than 6 px is gone
    const mk = meltK(S.t);
    if (mk < 1) {
      for (let wi = S.walls.length - 1; wi >= 0; wi--) {
        const w = S.walls[wi];
        w.w = w.ow * mk; w.h = w.oh * mk; w.x = w.ox + (w.ow - w.w) / 2; w.y = w.oy + (w.oh - w.h) / 2;
        if (Math.min(w.w, w.h) < 6) { S.walls.splice(wi, 1); ev.push({ type: 'melt', x: w.x + w.w / 2, y: w.y + w.h / 2 }); }
      }
    }

    // 3. move snowmen
    for (const u of S.units) {
      if (!u.alive) continue;
      u.x += (u.mvx || 0) * R.speed * dt; u.y += (u.mvy || 0) * R.speed * dt;
      for (const w of S.walls) { const p = circleRect(u.x, u.y, R.unitRadius, w); if (p) { u.x += p.x; u.y += p.y; } }
      u.x = clamp(u.x, R.unitRadius, W - R.unitRadius); u.y = clamp(u.y, R.unitRadius, H - R.unitRadius);
    }
    for (let i = 0; i < S.units.length; i++) for (let j = i + 1; j < S.units.length; j++) {
      const a = S.units[i], b = S.units[j];
      if (!a.alive || !b.alive) continue;
      const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy), min = R.unitRadius * 2;
      if (d < min && d > 1e-6) { const p = (min - d) / 2; a.x -= dx / d * p; a.y -= dy / d * p; b.x += dx / d * p; b.y += dy / d * p; }
    }

    // 4. gift
    if (S.giftIdx < R.giftTimes.length && S.t >= R.giftTimes[S.giftIdx]) {
      S.gift = { x: W / 2, y: H / 2 }; S.giftIdx++; ev.push({ type: 'gift' });
      for (const w of S.walls) if (circleRect(S.gift.x, S.gift.y, R.giftRadius, w)) { S.gift.y = 40; break; }
    }
    if (S.gift) for (const u of S.units) {
      if (u.alive && Math.hypot(u.x - S.gift.x, u.y - S.gift.y) < R.unitRadius + R.giftRadius) {
        u.big = true; ev.push({ type: 'pickup', team: u.team, id: u.id, x: S.gift.x, y: S.gift.y }); S.gift = null; break;
      }
    }

    // 5. snowballs (2 sub-steps so nothing tunnels)
    const keep = [];
    for (const b of S.balls) {
      let dead = false;
      const r = b.big ? R.bigBallRadius : R.ballRadius, dmg = b.big ? 2 : 1;
      for (let k = 0; k < 2 && !dead; k++) {
        b.x += b.vx * dt / 2; b.y += b.vy * dt / 2; b.dist += Math.hypot(b.vx, b.vy) * dt / 2;
        for (const u of S.units) {
          if (!u.alive || (u.team === b.team && u.id === b.owner && b.dist < 30)) continue;
          if (Math.hypot(u.x - b.x, u.y - b.y) < R.unitRadius + r) {
            u.hp -= dmg; u.hitT = 0.25; dead = true;
            ev.push({ type: 'hit', team: u.team, id: u.id, by: b.team, friendly: u.team === b.team, big: b.big, x: b.x, y: b.y });
            if (u.hp <= 0) { u.hp = 0; u.alive = false; u.say = ''; ev.push({ type: 'ko', team: u.team, id: u.id, by: b.team, x: u.x, y: u.y }); }
            break;
          }
        }
        if (dead) break;
        for (let wi = 0; wi < S.walls.length; wi++) {
          const w = S.walls[wi];
          if (circleRect(b.x, b.y, r, w)) {
            w.hp -= dmg; dead = true; ev.push({ type: 'wallhit', x: b.x, y: b.y, big: b.big });
            if (w.hp <= 0) { S.walls.splice(wi, 1); ev.push({ type: 'wallbreak', x: w.x + w.w / 2, y: w.y + w.h / 2, w: w.w, h: w.h }); }
            break;
          }
        }
        if (!dead && (b.x < -20 || b.x > W + 20 || b.y < -20 || b.y > H + 20 || b.dist > R.range)) {
          dead = true; ev.push({ type: 'fall', x: b.x, y: b.y });
        }
      }
      if (!dead) keep.push(b);
    }
    S.balls = keep;

    // 6. blizzard
    const half = zoneHalf(S.t);
    for (const u of S.units) {
      if (!u.alive) continue;
      if (Math.abs(u.x - W / 2) > half) {
        u.storm = (u.storm || 0) + dt;
        if (u.storm >= R.stormHitEvery) {
          u.storm -= R.stormHitEvery; u.hp -= 1; u.hitT = 0.25;
          ev.push({ type: 'storm', team: u.team, id: u.id, x: u.x, y: u.y });
          if (u.hp <= 0) { u.hp = 0; u.alive = false; u.say = ''; ev.push({ type: 'ko', team: u.team, id: u.id, by: -1, x: u.x, y: u.y }); }
        }
      } else u.storm = 0;
    }

    // 7. timers
    for (const u of S.units) { u.reload -= dt; if (u.sayT > 0) u.sayT -= dt; if (u.hitT > 0) u.hitT -= dt; }
    S.t += dt;

    // 8. end of round
    const alive = [0, 1].map(t => S.units.filter(u => u.team === t && u.alive).length);
    const hp = [0, 1].map(t => S.units.filter(u => u.team === t).reduce((s, u) => s + u.hp, 0));
    let winner;
    if (alive[0] === 0 || alive[1] === 0) {
      winner = alive[0] === alive[1] ? -1 : alive[0] ? 0 : 1; S.reason = 'all out';
    } else if (S.t >= R.roundTime - 1e-9) {
      S.reason = 'time';
      winner = alive[0] !== alive[1] ? (alive[0] > alive[1] ? 0 : 1) : hp[0] !== hp[1] ? (hp[0] > hp[1] ? 0 : 1) : -1;
    }
    if (winner !== undefined) { S.over = true; S.winner = winner; ev.push({ type: 'end', winner, reason: S.reason }); }
    return ev;
  }

  // A whole match without graphics. bots = [botA, botB]; sides swap every round. Returns a summary.
  function playMatch(botA, botB, opts) {
    opts = opts || {};
    const rounds = opts.rounds || 5, need = Math.floor(rounds / 2) + 1, seed = opts.seed || 1;
    const wins = [0, 0], log = [];
    for (let r = 1; r <= rounds; r++) {
      const swap = r % 2 === 0;
      const bots = swap ? [botB, botA] : [botA, botB];
      const S = newRound({ bots, seed: seed * 1000 + r, layout: r - 1, round: r, score: swap ? [wins[1], wins[0]] : [wins[0], wins[1]] });
      const hits = [0, 0], friendly = [0, 0];
      while (!S.over) {
        for (const e of step(S)) if (e.type === 'hit') { const who = swap ? 1 - e.by : e.by; if (e.friendly) friendly[who]++; else hits[who]++; }
      }
      const w = S.winner === -1 ? -1 : (swap ? 1 - S.winner : S.winner);
      if (w >= 0) wins[w]++;
      const ex = swap ? [1, 0] : [0, 1];
      log.push({ round: r, winner: w, reason: S.reason, time: +S.t.toFixed(1), hits, friendlyHits: friendly,
        errors: [S.errors[ex[0]], S.errors[ex[1]]], slowTicks: [S.slow[ex[0]], S.slow[ex[1]]],
        lastError: [S.lastError[ex[0]], S.lastError[ex[1]]] });
      if (!opts.allRounds && (wins[0] >= need || wins[1] >= need)) break;
    }
    return { wins, winner: wins[0] === wins[1] ? -1 : wins[0] > wins[1] ? 0 : 1, rounds: log };
  }

  const api = { RULES, LAYOUTS, newRound, step, view, playMatch, makeRng, zoneHalf, meltK };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SnowArena = api;
})(typeof window !== 'undefined' ? window : this);
