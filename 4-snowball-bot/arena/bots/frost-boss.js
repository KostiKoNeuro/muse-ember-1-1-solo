// "Frost Boss": a solid sparring partner. Focus fire, leading shots, dodging, cover while reloading, grabs gifts,
// stays out of the blizzard.
registerBot({
  name: 'Frost Boss',
  plan: 'Focus the weakest, lead every shot, dodge, hide behind snow while reloading.',
  think(s, mem) {
    const R = s.rules;
    mem.prev = mem.prev || {};
    const vel = {};
    for (const e of s.enemies) {
      const p = mem.prev[e.id];
      vel[e.id] = p ? { x: (e.x - p.x) / R.tick, y: (e.y - p.y) / R.tick } : { x: 0, y: 0 };
    }
    mem.prev = {};
    for (const e of s.enemies) mem.prev[e.id] = { x: e.x, y: e.y };

    const enemies = s.enemies.filter(e => e.alive);
    const blocked = (ax, ay, bx, by, pad) => s.walls.some(w => segRect(ax, ay, bx, by, w.x - pad, w.y - pad, w.w + 2 * pad, w.h + 2 * pad));

    // focus target: lowest hp, then closest to our centre
    const ours = s.me.filter(u => u.alive);
    const cx = ours.reduce((a, u) => a + u.x, 0) / Math.max(1, ours.length);
    const cy = ours.reduce((a, u) => a + u.y, 0) / Math.max(1, ours.length);
    let focus = null;
    for (const e of enemies) {
      const score = e.hp * 1000 + Math.hypot(e.x - cx, e.y - cy);
      if (!focus || score < focus.score) focus = { e, score };
    }

    // who goes for the gift: our closest snowman, if he is closer than every enemy
    let giftRunner = -1;
    if (s.gift) {
      let best = Infinity;
      for (const u of ours) { const d = Math.hypot(u.x - s.gift.x, u.y - s.gift.y); if (d < best) { best = d; giftRunner = u.id; } }
      const enemyBest = Math.min(...enemies.map(e => Math.hypot(e.x - s.gift.x, e.y - s.gift.y)));
      if (best > enemyBest * 1.1) giftRunner = -1;
    }

    return s.me.map(u => {
      if (!u.alive || !enemies.length) return {};
      const cmd = {};
      // pick a target this snowman can actually hit
      let t = focus && focus.e;
      if (t && blocked(u.x, u.y, t.x, t.y, 4)) {
        t = null;
        for (const e of enemies) if (!blocked(u.x, u.y, e.x, e.y, 4) && (!t || e.hp < t.hp)) t = e;
      }
      const aimAt = t || focus.e;

      // lead the shot
      const v = vel[aimAt.id] || { x: 0, y: 0 };
      const sp = u.big ? R.bigBallSpeed : R.ballSpeed;
      let tt = Math.hypot(aimAt.x - u.x, aimAt.y - u.y) / sp;
      for (let i = 0; i < 2; i++) tt = Math.hypot(aimAt.x + v.x * tt - u.x, aimAt.y + v.y * tt - u.y) / sp;
      const px = aimAt.x + v.x * tt, py = aimAt.y + v.y * tt;
      const dist = Math.hypot(px - u.x, py - u.y);
      const friendInWay = s.me.some(f => f.alive && f.id !== u.id && distToSeg(f.x, f.y, u.x, u.y, px, py) < R.unitRadius + 10);
      if (t && u.reload <= 0 && dist < R.range - 40 && !friendInWay) cmd.throw = [px, py];

      // movement: dodge > gift > cover while reloading > hold distance
      let mx = 0, my = 0;
      let danger = null;
      for (const b of s.balls) {
        if (b.mine) continue;
        const rx = u.x - b.x, ry = u.y - b.y, vv = b.vx * b.vx + b.vy * b.vy;
        const tc = (rx * b.vx + ry * b.vy) / vv;
        if (tc < 0 || tc > 1.0) continue;
        const cxp = b.x + b.vx * tc - u.x, cyp = b.y + b.vy * tc - u.y;
        const miss = Math.hypot(cxp, cyp);
        if (miss < R.unitRadius + (b.big ? R.bigBallRadius : R.ballRadius) + 8 && (!danger || tc < danger.tc)) danger = { b, tc, cxp, cyp };
      }
      if (danger) {
        let nx = -danger.b.vy, ny = danger.b.vx;                       // perpendicular to the ball
        if (nx * -danger.cxp + ny * -danger.cyp < 0) { nx = -nx; ny = -ny; } // away from the closest point
        if (u.y < 40 && ny < 0 || u.y > s.field.h - 40 && ny > 0) { nx = -nx; ny = -ny; }
        mx = nx; my = ny;
      } else if (u.id === giftRunner) {
        mx = s.gift.x - u.x; my = s.gift.y - u.y;
      } else if (u.reload > 0.45) {
        // hide: point behind the nearest wall, on the far side from the target
        let best = null;
        for (const w of s.walls) {
          const wx = w.x + w.w / 2, wy = w.y + w.h / 2;
          const ax = wx - aimAt.x, ay = wy - aimAt.y, al = Math.hypot(ax, ay) || 1;
          const hx = wx + ax / al * (Math.max(w.w, w.h) / 2 + R.unitRadius + 6), hy = wy + ay / al * (Math.max(w.w, w.h) / 2 + R.unitRadius + 6);
          const d = Math.hypot(hx - u.x, hy - u.y);
          if (d < 220 && (!best || d < best.d)) best = { hx, hy, d };
        }
        if (best && best.d > 6) { mx = best.hx - u.x; my = best.hy - u.y; }
      } else {
        const want = 320, d = Math.hypot(aimAt.x - u.x, aimAt.y - u.y);
        if (!t || d > want + 40) { mx = aimAt.x - u.x; my = aimAt.y - u.y; }
        else if (d < want - 80) { mx = u.x - aimAt.x; my = u.y - aimAt.y; }
        else { mx = -(aimAt.y - u.y); my = aimAt.x - u.x; if ((u.id + Math.floor(s.t / 2)) % 2) { mx = -mx; my = -my; } }
      }
      // blizzard: never stay near the closing edge
      const edge = s.zone.x0 + (s.t > s.zone.closesAt - 3 ? 60 : 0);
      if (u.x < edge + R.unitRadius) { mx = 1; my = 0; }
      cmd.move = [mx, my];

      if (u.id === 0 && Math.floor(s.t * 30) % 240 === 30) cmd.say = ['Cold, isn\'t it?', 'Snow mercy.', 'Chill out.', 'Ice to meet you.'][s.round % 4];
      return cmd;
    });

    function distToSeg(px, py, ax, ay, bx, by) {
      const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1;
      const k = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2));
      return Math.hypot(ax + dx * k - px, ay + dy * k - py);
    }
    function segRect(ax, ay, bx, by, rx, ry, rw, rh) {
      let t0 = 0, t1 = 1;
      const dx = bx - ax, dy = by - ay;
      const p = [-dx, dx, -dy, dy], q = [ax - rx, rx + rw - ax, ay - ry, ry + rh - ay];
      for (let i = 0; i < 4; i++) {
        if (p[i] === 0) { if (q[i] < 0) return false; continue; }
        const r = q[i] / p[i];
        if (p[i] < 0) { if (r > t1) return false; if (r > t0) t0 = r; }
        else { if (r < t0) return false; if (r < t1) t1 = r; }
      }
      return true;
    }
  }
});
