// "Avalanche" — focus fire on the weakest, synchronized volleys, analytic dodging of every ball,
// gift pressure, cover while reloading, and late-game HP discipline.
registerBot({
  name: 'Avalanche',
  plan: 'Focus the weakest, volley together, dodge every ball, pressure gifts, hold HP late.',
  think(s, mem) {
    const R = s.rules, W = s.field.w, H = s.field.h;
    const UR = R.unitRadius, BR = R.ballRadius, BIGR = R.bigBallRadius;
    const SPEED = R.speed, TICK = R.tick;
    const HALF = R.spreadDeg * Math.PI / 180;
    const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
    const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);

    // ---- geometry ----
    function circleRect(cx, cy, r, w) {
      const nx = clamp(cx, w.x, w.x + w.w), ny = clamp(cy, w.y, w.y + w.h);
      const dx = cx - nx, dy = cy - ny, d2 = dx * dx + dy * dy;
      if (d2 >= r * r) return null;
      if (d2 > 1e-9) { const d = Math.sqrt(d2); return { x: dx / d * (r - d), y: dy / d * (r - d) }; }
      const l = cx - w.x, rr = w.x + w.w - cx, t = cy - w.y, b = w.y + w.h - cy;
      const m = Math.min(l, rr, t, b);
      if (m === l) return { x: -(l + r), y: 0 };
      if (m === rr) return { x: rr + r, y: 0 };
      if (m === t) return { x: 0, y: -(t + r) };
      return { x: 0, y: b + r };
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
    const wallBlocks = (ax, ay, bx, by, pad) =>
      s.walls.some(w => segRect(ax, ay, bx, by, w.x - pad, w.y - pad, w.w + 2 * pad, w.h + 2 * pad));
    function distToSeg(px, py, ax, ay, bx, by) {
      const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1;
      const k = clamp(((px - ax) * dx + (py - ay) * dy) / l2, 0, 1);
      return Math.hypot(ax + dx * k - px, ay + dy * k - py);
    }

    // ---- enemy velocity estimate (EMA) ----
    mem.pos = mem.pos || {}; mem.vel = mem.vel || {};
    const vel = {};
    for (const e of s.enemies) {
      const p = mem.pos[e.id];
      const inst = p ? { x: (e.x - p.x) / TICK, y: (e.y - p.y) / TICK } : { x: 0, y: 0 };
      const old = mem.vel[e.id] || { x: 0, y: 0 };
      let vx = 0.55 * inst.x + 0.45 * old.x, vy = 0.55 * inst.y + 0.45 * old.y;
      const vl = Math.hypot(vx, vy);
      if (vl > SPEED) { vx = vx / vl * SPEED; vy = vy / vl * SPEED; }
      vel[e.id] = { x: vx, y: vy };
    }
    mem.pos = {}; mem.vel = {};
    for (const e of s.enemies) { mem.pos[e.id] = { x: e.x, y: e.y }; mem.vel[e.id] = vel[e.id]; }

    const E = s.enemies.filter(e => e.alive);
    const ours = s.me.filter(u => u.alive);
    if (!E.length || !ours.length) return s.me.map(() => ({}));

    const cx = ours.reduce((a, u) => a + u.x, 0) / ours.length;
    const cy = ours.reduce((a, u) => a + u.y, 0) / ours.length;

    // focus: weakest enemy, tie-break closest to our group; prefer big-ball enemies slightly
    let focus = E[0], fs = Infinity;
    for (const e of E) {
      const sc = e.hp * 300 - (e.big ? 120 : 0) + dist(e.x, e.y, cx, cy);
      if (sc < fs) { fs = sc; focus = e; }
    }

    // ---- ball flight info (lifetime until wall / bounds) ----
    const HORIZON = 1.25;
    const ballInfo = [];
    for (const b of s.balls) {
      const r = b.big ? BIGR : BR;
      let tEnd = HORIZON;
      for (let t = 0.05; t <= HORIZON + 1e-9; t += 0.05) {
        const x = b.x + b.vx * t, y = b.y + b.vy * t;
        if (x < -20 || x > W + 20 || y < -20 || y > H + 20) { tEnd = t; break; }
        let hit = false;
        for (const w of s.walls) if (circleRect(x, y, r, w)) { hit = true; break; }
        if (hit) { tEnd = t; break; }
      }
      ballInfo.push({ b, r, dmg: b.big ? 2 : 1, tEnd });
    }

    // ---- shot evaluation: lead the target, estimate hit chance ----
    function shotFor(u, e, dmg) {
      const sp = dmg > 1 ? R.bigBallSpeed : R.ballSpeed;
      const v = vel[e.id] || { x: 0, y: 0 };
      let px = e.x, py = e.y, tt = dist(u.x, u.y, e.x, e.y) / sp;
      for (let i = 0; i < 3; i++) {
        px = clamp(e.x + v.x * tt, 0, W); py = clamp(e.y + v.y * tt, 0, H);
        tt = dist(u.x, u.y, px, py) / sp;
      }
      const d = dist(u.x, u.y, px, py);
      if (d > R.range - 20) return null;
      const rb = dmg > 1 ? BIGR : BR;
      if (wallBlocks(u.x, u.y, px, py, rb)) return null;
      for (const f of ours) {
        if (f.id === u.id || !f.alive) continue;
        if (distToSeg(f.x, f.y, u.x, u.y, px, py) < UR + rb + 13) return null;
      }
      const rHit = rb + UR;
      const P = d <= rHit ? 1 : Math.min(1, Math.asin(Math.min(1, rHit / d)) / HALF);
      return { px, py, d, P };
    }

    const readyCount = ours.filter(u => u.reload <= 0).length;

    // ---- gift runner: contest aggressively ----
    let giftRunner = -1;
    if (s.gift) {
      let best = Infinity, bi = -1;
      for (const u of ours) { const d = dist(u.x, u.y, s.gift.x, s.gift.y); if (d < best) { best = d; bi = u.id; } }
      const eb = Math.min(...E.map(e => dist(e.x, e.y, s.gift.x, s.gift.y)));
      if (best <= eb * 1.25) giftRunner = bi;
    }

    const DIRS = [[0, 0]];
    for (let i = 0; i < 32; i++) { const a = i * Math.PI / 16; DIRS.push([Math.cos(a), Math.sin(a)]); }

    function zoneAt(t) {
      const full = W / 2;
      if (t <= R.stormStart) return { x0: 0, x1: W };
      const k = Math.min(1, (t - R.stormStart) / (R.stormEnd - R.stormStart));
      const half = full - (full - R.stormMinHalf) * k;
      return { x0: full - half, x1: full + half };
    }
    const zNow = zoneAt(s.t), zSoon = zoneAt(s.t + 1.2);

    // late-game HP discipline
    const myHP = ours.reduce((a, u) => a + u.hp, 0);
    const enHP = E.reduce((a, e) => a + e.hp, 0);
    const ahead = ours.length > E.length || (ours.length === E.length && myHP >= enHP);
    const late = s.t > 46;

    return s.me.map(u => {
      if (!u.alive) return {};
      const cmd = {};
      const dmgNow = u.big ? 2 : 1;

      // ---- throw ----
      if (u.reload <= 0) {
        let best = null, bv = -Infinity;
        for (const e of E) {
          const sh = shotFor(u, e, dmgNow);
          if (!sh) continue;
          const kill = e.hp <= dmgNow ? 1.5 : 0;
          const v = sh.P * (1 + kill) + (e === focus ? 1.4 : 0) + (e.big ? 0.5 : 0) - sh.d / 4000;
          if (v > bv) { bv = v; best = { e, sh }; }
        }
        if (best) {
          const close = best.sh.d < 250;
          const kill = best.e.hp <= dmgNow;
          const behind = ours.length < E.length;
          const good = best.sh.P >= 0.7;
          const safeLate = late && ahead && best.sh.P < 0.75 && !kill && !close;
          if ((readyCount >= ours.length || close || kill || (late && !safeLate) || behind || good) && !safeLate) {
            cmd.throw = [best.sh.px, best.sh.py];
          }
        }
      }

      // ---- movement ----
      let bestMove = [0, 0], bestCost = Infinity;
      const dodgeMul = (late && ahead) ? 1.35 : 1.0;
      for (const d of DIRS) {
        let mx = d[0], my = d[1];
        const ml = Math.hypot(mx, my);
        if (ml > 1) { mx /= ml; my /= ml; }
        const uvx = mx * SPEED, uvy = my * SPEED;
        let c = 0;

        // juke: oscillate perpendicular to the focus line so enemy leading lags
        {
          const fx = focus.x - u.x, fy = focus.y - u.y, fl = Math.hypot(fx, fy) || 1;
          const strafe = ((-fy / fl) * mx + (fx / fl) * my) * Math.sin(s.t * 10.5 + u.id * 2.1);
          c -= 2.6 * strafe;
        }

        // analytic dodge against every ball in flight (friendly fire included)
        for (const bi of ballInfo) {
          const rx = u.x - bi.b.x, ry = u.y - bi.b.y;
          const rvx = uvx - bi.b.vx, rvy = uvy - bi.b.vy;
          const vv = rvx * rvx + rvy * rvy;
          let t = vv > 1e-9 ? -(rx * rvx + ry * rvy) / vv : 0;
          t = clamp(t, 0, Math.min(HORIZON, bi.tEnd));
          const dd = Math.hypot(rx + rvx * t, ry + rvy * t);
          const rr = UR + bi.r;
          if (dd < rr + 3) c += dodgeMul * (4200 * bi.dmg + 220 * (1 - t / HORIZON));
          else if (dd < rr + 17) c += dodgeMul * 45;
        }

        // predicted position in 0.6 s, with wall push-out
        let x1 = u.x + uvx * 0.6, y1 = u.y + uvy * 0.6;
        for (let k = 0; k < 3; k++) {
          for (const w of s.walls) { const p = circleRect(x1, y1, UR, w); if (p) { x1 += p.x; y1 += p.y; } }
        }
        x1 = clamp(x1, UR, W - UR); y1 = clamp(y1, UR, H - UR);
        if (wallBlocks(u.x, u.y, x1, y1, UR * 0.5)) c += 10;

        // blizzard zone
        if (x1 < zNow.x0 + UR + 4 || x1 > zNow.x1 - UR - 4) c += 3000;
        if (x1 < zSoon.x0 + UR + 8 || x1 > zSoon.x1 - UR - 8) c += 400;

        // keep room to dodge: stay off the edges unless the focus is cornered against them
        const EM = 95;
        if (x1 < EM && !(focus.x < x1 - 20)) c += (EM - x1) * 1.4;
        if (x1 > W - EM && !(focus.x > x1 + 20)) c += (x1 - (W - EM)) * 1.4;
        if (y1 < EM && !(focus.y < y1 - 20)) c += (EM - y1) * 1.4;
        if (y1 > H - EM && !(focus.y > y1 + 20)) c += (y1 - (H - EM)) * 1.4;

        if (giftRunner === u.id && s.gift) {
          const dg = dist(x1, y1, s.gift.x, s.gift.y);
          c += dg * 0.6;
          if (dg < UR + R.giftRadius) c -= 300;
        } else {
          // hold the sweet spot around the focus
          const dF = dist(x1, y1, focus.x, focus.y);
          if (dF > 300) c += (dF - 300) * 0.7;
          if (dF < 130) c += (130 - dF) * 0.8;
          if (wallBlocks(x1, y1, focus.x, focus.y, 2)) c += 110;
          // cover while reloading: prefer spots where walls break the enemy's line to us
          if (u.reload > 0.3) {
            let open = 0;
            for (const e of E) if (!wallBlocks(e.x, e.y, x1, y1, 2)) open++;
            c += open * 6;
          }
        }

        // spacing from teammates
        for (const f of ours) {
          if (f.id === u.id) continue;
          const dd = dist(x1, y1, f.x, f.y);
          if (dd < 95) c += (95 - dd) * 1.5;
        }
        // stay with the team
        const dC = dist(x1, y1, cx, cy);
        if (dC > 150) c += (dC - 150) * 0.9;

        if (d[0] === 0 && d[1] === 0) c += 0.01;
        if (c < bestCost - 1e-9) { bestCost = c; bestMove = d; }
      }
      cmd.move = [bestMove[0], bestMove[1]];
      return cmd;
    });
  }
});