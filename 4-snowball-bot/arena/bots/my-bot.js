// "Crossfire" — triangular encirclement of the weakest enemy at close range, synchronized
// volleys aimed by forward-simulating the champion's own dodge policy (its 0.6 s lookahead
// costs: band, edges, zone, walls, juke) to where it will actually be when the ball arrives,
// analytic dodging of every ball, gift anticipation, and blizzard discipline.
registerBot({
  name: 'Crossfire',
  plan: 'Triangulate the weakest at point-blank, volley together, dodge theirs, steal gifts.',
  think(s, mem) {
    const R = s.rules, W = s.field.w, H = s.field.h;
    const UR = R.unitRadius, BR = R.ballRadius, BIGR = R.bigBallRadius;
    const SPEED = R.speed, TICK = R.tick;
    const HALF = R.spreadDeg * Math.PI / 180;
    const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
    const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);

    function circleRect(cx, cy, r, w) {
      if (cx < w.x - r || cx > w.x + w.w + r || cy < w.y - r || cy > w.y + w.h + r) return null;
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
    const wallBlocks = (ax, ay, bx, by, pad) => {
      const xlo = Math.min(ax, bx) - pad, xhi = Math.max(ax, bx) + pad;
      const ylo = Math.min(ay, by) - pad, yhi = Math.max(ay, by) + pad;
      for (const w of s.walls) {
        if (w.x > xhi || w.x + w.w < xlo || w.y > yhi || w.y + w.h < ylo) continue;
        if (segRect(ax, ay, bx, by, w.x - pad, w.y - pad, w.w + 2 * pad, w.h + 2 * pad)) return true;
      }
      return false;
    };
    function distToSeg(px, py, ax, ay, bx, by) {
      const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1;
      const k = clamp(((px - ax) * dx + (py - ay) * dy) / l2, 0, 1);
      return Math.hypot(ax + dx * k - px, ay + dy * k - py);
    }
    function angDiff(a, b) {
      let d = a - b;
      while (d > Math.PI) d -= 2 * Math.PI;
      while (d < -Math.PI) d += 2 * Math.PI;
      return d;
    }

    // ---- enemy motion tracking: recent velocity, stability, acceleration ----
    mem.pos = mem.pos || {}; mem.vel = mem.vel || {}; mem.hist = mem.hist || {}; mem.acc = mem.acc || {};
    const vel = {}, vraw = {}, stab = {};
    for (const e of s.enemies) {
      const p = mem.pos[e.id];
      const inst = p ? { x: (e.x - p.x) / TICK, y: (e.y - p.y) / TICK } : { x: 0, y: 0 };
      const il = Math.hypot(inst.x, inst.y);
      if (il > SPEED) { inst.x = inst.x / il * SPEED; inst.y = inst.y / il * SPEED; }
      const old = mem.vel[e.id] || { x: 0, y: 0 };
      const nvx = 0.65 * inst.x + 0.35 * old.x, nvy = 0.65 * inst.y + 0.35 * old.y;
      vel[e.id] = { x: nvx, y: nvy };
      vraw[e.id] = inst;
      const oa = mem.acc[e.id] || { x: 0, y: 0 };
      let ax = 0.7 * oa.x + 0.3 * clamp((inst.x - old.x) / TICK, -900, 900);
      let ay = 0.7 * oa.y + 0.3 * clamp((inst.y - old.y) / TICK, -900, 900);
      const al = Math.hypot(ax, ay);
      if (al > 900) { ax = ax / al * 900; ay = ay / al * 900; }
      mem.acc[e.id] = { x: ax, y: ay };
      const h = mem.hist[e.id] || [];
      h.push({ x: e.x, y: e.y });
      if (h.length > 7) h.shift();
      mem.hist[e.id] = h;
      // velocity stability: recent 3 ticks vs previous 3 ticks
      let st = 0.5;
      if (h.length >= 7) {
        const rx = (h[6].x - h[3].x) / (3 * TICK), ry = (h[6].y - h[3].y) / (3 * TICK);
        const px = (h[3].x - h[0].x) / (3 * TICK), py = (h[3].y - h[0].y) / (3 * TICK);
        const rl = Math.hypot(rx, ry), pl = Math.hypot(px, py);
        if (rl < 5 && pl < 5) st = 0.9;
        else if (rl > 1 && pl > 1) st = clamp(0.5 + 0.5 * (rx * px + ry * py) / (rl * pl), 0, 1);
        else st = 0.5;
      }
      stab[e.id] = st;
    }
    mem.pos = {}; mem.vel = {};
    for (const e of s.enemies) { mem.pos[e.id] = { x: e.x, y: e.y }; mem.vel[e.id] = vel[e.id]; }

    const E = s.enemies.filter(e => e.alive);
    const ours = s.me.filter(u => u.alive);
    if (!E.length || !ours.length) return s.me.map(() => ({}));

    const cx = ours.reduce((a, u) => a + u.x, 0) / ours.length;
    const cy = ours.reduce((a, u) => a + u.y, 0) / ours.length;
    const myHP = ours.reduce((a, u) => a + u.hp, 0);
    const enHP = E.reduce((a, e) => a + e.hp, 0);
    const late = s.t > 46;
    const ahead = ours.length > E.length || (ours.length === E.length && myHP > enHP);

    // ---- focus target with hysteresis (no flickering between equal targets) ----
    let focus = null;
    if (mem.focusId != null) {
      for (const e of E) if (e.id === mem.focusId) focus = e;
    }
    let weakest = E[0], ws = Infinity;
    for (const e of E) {
      const sc = e.hp * 300 - (e.big ? 100 : 0) + dist(e.x, e.y, cx, cy) * 0.5;
      if (sc < ws) { ws = sc; weakest = e; }
    }
    if (!focus || weakest.hp < focus.hp || (weakest.hp === focus.hp && dist(weakest.x, weakest.y, cx, cy) < dist(focus.x, focus.y, cx, cy) - 220)) {
      focus = weakest;
    }
    mem.focusId = focus.id;

    // ---- ball flight info (until wall / bounds), for dodging ----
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

    let simAim = null, simResid = 999;

    // ---- shot evaluation: blended lead, spread hit chance, manoeuvre uncertainty ----
    function shotFor(u, e, dmg) {
      const sp = dmg > 1 ? R.bigBallSpeed : R.ballSpeed;
      const v = vel[e.id] || { x: 0, y: 0 };
      const a = mem.acc[e.id] || { x: 0, y: 0 };
      let tt = dist(u.x, u.y, e.x, e.y) / sp;
      let px = e.x, py = e.y;
      for (let i = 0; i < 3; i++) {
        px = clamp(e.x + v.x * tt, 0, W); py = clamp(e.y + v.y * tt, 0, H);
        tt = dist(u.x, u.y, px, py) / sp;
      }
      const dLead = dist(u.x, u.y, px, py);
      if (dLead > R.range - 15) return null;
      const st = stab[e.id] != null ? stab[e.id] : 0.5;
      let blend = dLead < 110 ? 0.25 : dLead < 180 ? 0.55 : dLead < 300 ? 0.85 : 1.0;
      blend *= 0.45 + 0.55 * st; // unstable direction -> aim nearer current position (bounded error)
      let axp = clamp(e.x + (px - e.x) * blend + a.x * tt * tt * 0.18, 0, W);
      let ayp = clamp(e.y + (py - e.y) * blend + a.y * tt * tt * 0.18, 0, H);
      if (e === focus && simAim) { axp = simAim.x; ayp = simAim.y; }
      const d = dist(u.x, u.y, axp, ayp);
      if (d > R.range - 15) return null;
      const rb = dmg > 1 ? BIGR : BR;
      if (wallBlocks(u.x, u.y, axp, ayp, rb)) return null;
      for (const f of ours) {
        if (f.id === u.id || !f.alive) continue;
        if (distToSeg(f.x, f.y, u.x, u.y, axp, ayp) < UR + rb + 9) return null;
      }
      const rHit = rb + UR;
      const Psp = d <= rHit ? 1 : Math.min(1, Math.asin(Math.min(1, rHit / d)) / HALF);
      // manoeuvre uncertainty: perpendicular velocity can change during flight
      const ux = (axp - u.x) / (d || 1), uy = (ayp - u.y) / (d || 1);
      const vperp = Math.abs(v.x * -uy + v.y * ux);
      const tf = d / sp;
      const unc = tf * (45 + vperp * 0.55 + (1 - st) * 70);
      let Pm = unc <= rHit ? 1 : clamp((rHit * 1.6) / unc, 0.12, 1);
      if (e === focus && simAim) {
        Pm = clamp(30 / (simResid + 16), 0.18, 1);
        if (d < 140) Pm = Math.max(Pm, 0.5);
      }
      return { px: axp, py: ayp, d, tf, P: Psp * Pm, Psp, simResid: e === focus ? simResid : null };
    }

    const readyCount = ours.filter(u => u.reload <= 0).length;
    const soonCount = ours.filter(u => u.reload <= 0.35).length;
    mem.readyAt = mem.readyAt || {};
    for (const u of ours) {
      if (u.reload <= 0) { if (mem.readyAt[u.id] == null) mem.readyAt[u.id] = s.t; }
      else delete mem.readyAt[u.id];
    }

    // ---- own velocity tracking (the champion's focus is likely our weakest unit) ----
    mem.ownPos = mem.ownPos || {}; mem.ownVel = mem.ownVel || {};
    const ownVel = {};
    for (const u of s.me) {
      const p = mem.ownPos[u.id];
      const inst = p ? { x: (u.x - p.x) / TICK, y: (u.y - p.y) / TICK } : { x: 0, y: 0 };
      const il = Math.hypot(inst.x, inst.y);
      if (il > SPEED) { inst.x = inst.x / il * SPEED; inst.y = inst.y / il * SPEED; }
      const old = mem.ownVel[u.id] || { x: 0, y: 0 };
      ownVel[u.id] = { x: 0.6 * inst.x + 0.4 * old.x, y: 0.6 * inst.y + 0.4 * old.y };
    }
    mem.ownPos = {}; mem.ownVel = {};
    for (const u of s.me) { mem.ownPos[u.id] = { x: u.x, y: u.y }; mem.ownVel[u.id] = ownVel[u.id]; }
    const ecx = E.reduce((a, e) => a + e.x, 0) / E.length, ecy = E.reduce((a, e) => a + e.y, 0) / E.length;
    let itsFocus = ours[0], ifs = Infinity;
    for (const u of ours) {
      const sc = u.hp * 300 - (u.big ? 120 : 0) + dist(u.x, u.y, ecx, ecy);
      if (sc < ifs) { ifs = sc; itsFocus = u; }
    }

    // ---- forward simulation of the champion's dodge policy for the focus target ----
    function zoneAt2(t) {
      const full = W / 2;
      if (t <= R.stormStart) return { x0: 0, x1: W };
      const k = Math.min(1, (t - R.stormStart) / (R.stormEnd - R.stormStart));
      const half = full - (full - R.stormMinHalf) * k;
      return { x0: full - half, x1: full + half };
    }
    function rayWallT(bx, by, vx, vy, r) {
      let best = Infinity;
      for (const w of s.walls) {
        const x0 = w.x - r, x1 = w.x + w.w + r, y0 = w.y - r, y1 = w.y + w.h + r;
        let t0 = 0, t1 = Infinity;
        if (Math.abs(vx) < 1e-9) { if (bx < x0 || bx > x1) continue; }
        else { let ta = (x0 - bx) / vx, tb = (x1 - bx) / vx; if (ta > tb) { const q = ta; ta = tb; tb = q; } if (ta > t0) t0 = ta; if (tb < t1) t1 = tb; }
        if (Math.abs(vy) < 1e-9) { if (by < y0 || by > y1) continue; }
        else { let ta = (y0 - by) / vy, tb = (y1 - by) / vy; if (ta > tb) { const q = ta; ta = tb; tb = q; } if (ta > t0) t0 = ta; if (tb < t1) t1 = tb; }
        if (t1 >= t0 && t0 < best) best = t0;
      }
      let bt = Infinity;
      if (vx > 1e-9) bt = Math.min(bt, (W + 20 - bx) / vx);
      else if (vx < -1e-9) bt = Math.min(bt, (-20 - bx) / vx);
      if (vy > 1e-9) bt = Math.min(bt, (H + 20 - by) / vy);
      else if (vy < -1e-9) bt = Math.min(bt, (-20 - by) / vy);
      if (bt >= 0 && bt < best) best = bt;
      return best;
    }
    // champion's gift runner (its rule: closest, if within 1.25x of our closest)
    let itsGiftRunner = -1;
    if (s.gift) {
      let best = Infinity;
      for (const e of E) { const d = dist(e.x, e.y, s.gift.x, s.gift.y); if (d < best) { best = d; itsGiftRunner = e.id; } }
      const ob = Math.min(...ours.map(u => dist(u.x, u.y, s.gift.x, s.gift.y)));
      if (best > ob * 1.25) itsGiftRunner = -1;
    }
    const EVDIRS = [[0, 0]];
    for (let i = 0; i < 24; i++) { const a = i * Math.PI / 12; EVDIRS.push([Math.cos(a), Math.sin(a)]); }
    function simulateEvade(aimPt, shooters) {
      const balls = [];
      for (const b of s.balls) {
        balls.push({ x: b.x, y: b.y, vx: b.vx, vy: b.vy, r: b.big ? BIGR : BR, dmg: b.big ? 2 : 1, tEnd: rayWallT(b.x, b.y, b.vx, b.vy, b.big ? BIGR : BR) });
      }
      let dur = 0.35;
      for (const u of shooters) {
        const rb2 = u.big ? BIGR : BR;
        if (dist(u.x, u.y, aimPt.x, aimPt.y) > R.range - 15) continue;
        if (wallBlocks(u.x, u.y, aimPt.x, aimPt.y, rb2)) continue;
        let friendlyBlocked = false;
        for (const f of ours) {
          if (f.id === u.id) continue;
          if (distToSeg(f.x, f.y, u.x, u.y, aimPt.x, aimPt.y) < UR + rb2 + 9) { friendlyBlocked = true; break; }
        }
        if (friendlyBlocked) continue;
        const dx = aimPt.x - u.x, dy = aimPt.y - u.y, dl = Math.hypot(dx, dy) || 1;
        const sp = u.big ? R.bigBallSpeed : R.ballSpeed;
        const sx = u.x + dx / dl * (UR + 4), sy = u.y + dy / dl * (UR + 4);
        const vx = dx / dl * sp, vy = dy / dl * sp;
        balls.push({ x: sx, y: sy, vx, vy, r: u.big ? BIGR : BR, dmg: u.big ? 2 : 1, tEnd: rayWallT(sx, sy, vx, vy, u.big ? BIGR : BR) });
        const arr = dist(sx, sy, aimPt.x, aimPt.y) / sp;
        if (arr > dur) dur = arr;
      }
      dur += 0.1;
      const steps = Math.min(30, Math.max(3, Math.ceil(dur / TICK)));
      let px = focus.x, py = focus.y;
      const ifVel = ownVel[itsFocus.id] || { x: 0, y: 0 };
      const nb = balls.length;
      const bX = new Array(nb), bY = new Array(nb), bVX = new Array(nb), bVY = new Array(nb), bRR = new Array(nb), bDMG = new Array(nb), bLEFT = new Array(nb);
      for (let i = 0; i < nb; i++) { bVX[i] = balls[i].vx; bVY[i] = balls[i].vy; bRR[i] = balls[i].r; bDMG[i] = balls[i].dmg; }
      const mates = E.filter(e => e.id !== focus.id);
      const mVX = mates.map(e => (vel[e.id] || { x: 0, y: 0 }).x), mVY = mates.map(e => (vel[e.id] || { x: 0, y: 0 }).y);
      const ecVelX = E.reduce((a, e) => a + (vel[e.id] || { x: 0, y: 0 }).x, 0) / E.length;
      const ecVelY = E.reduce((a, e) => a + (vel[e.id] || { x: 0, y: 0 }).y, 0) / E.length;
      const isGiftRun = itsGiftRunner === focus.id && s.gift;
      for (let stp = 0; stp < steps; stp++) {
        const simT = stp * TICK;
        const fpx = itsFocus.x + ifVel.x * simT, fpy = itsFocus.y + ifVel.y * simT;
        const zA = zoneAt2(s.t + simT), zB = zoneAt2(s.t + simT + 1.2);
        for (let i = 0; i < nb; i++) { bX[i] = balls[i].x + bVX[i] * simT; bY[i] = balls[i].y + bVY[i] * simT; bLEFT[i] = balls[i].tEnd - simT; }
        const mPX = mates.map((e, i) => e.x + mVX[i] * simT), mPY = mates.map((e, i) => e.y + mVY[i] * simT);
        const cPX = ecx + ecVelX * simT, cPY = ecy + ecVelY * simT;
        let bDirx = 0, bDiry = 0, bCost = Infinity;
        for (const d of EVDIRS) {
          const uvx = d[0] * SPEED, uvy = d[1] * SPEED;
          // champion evaluates the position 0.6 s ahead (with wall push-out), not the next tick
          let x1 = px + uvx * 0.6, y1 = py + uvy * 0.6;
          for (let k = 0; k < 3; k++) {
            for (const w of s.walls) { const p = circleRect(x1, y1, UR, w); if (p) { x1 += p.x; y1 += p.y; } }
          }
          x1 = clamp(x1, UR, W - UR); y1 = clamp(y1, UR, H - UR);
          let c = 0;
          if (wallBlocks(px, py, x1, y1, UR * 0.5)) c += 10;
          for (let i = 0; i < nb; i++) {
            const left = bLEFT[i];
            if (left <= 0) continue;
            const rx = px - bX[i], ry = py - bY[i];
            const rvx = uvx - bVX[i], rvy = uvy - bVY[i];
            const vv = rvx * rvx + rvy * rvy;
            let t = vv > 1e-9 ? -(rx * rvx + ry * rvy) / vv : 0;
            t = clamp(t, 0, Math.min(1.25, left));
            const dd = Math.hypot(rx + rvx * t, ry + rvy * t);
            const rr = UR + bRR[i];
            if (dd < rr + 3) c += 4200 * bDMG[i] + 220 * (1 - t / 1.25);
            else if (dd < rr + 17) c += 45;
          }
          if (x1 < zA.x0 + UR + 4 || x1 > zA.x1 - UR - 4) c += 3000;
          if (x1 < zB.x0 + UR + 8 || x1 > zB.x1 - UR - 8) c += 400;
          const EM2 = 95;
          if (y1 < EM2 && !(fpy < y1 - 20)) c += (EM2 - y1) * 1.4;
          if (y1 > H - EM2 && !(fpy > y1 + 20)) c += (y1 - (H - EM2)) * 1.4;
          if (x1 < EM2 && !(fpx < x1 - 20)) c += (EM2 - x1) * 1.4;
          if (x1 > W - EM2 && !(fpx > x1 + 20)) c += (x1 - (W - EM2)) * 1.4;
          if (isGiftRun) {
            const dg = dist(x1, y1, s.gift.x, s.gift.y);
            c += dg * 0.6;
            if (dg < UR + R.giftRadius) c -= 300;
          } else {
            const dF = dist(x1, y1, fpx, fpy);
            if (dF > 300) c += (dF - 300) * 0.7;
            if (dF < 130) c += (130 - dF) * 0.8;
            if (wallBlocks(x1, y1, fpx, fpy, 2)) c += 110;
          }
          for (let i = 0; i < mates.length; i++) {
            const dd = dist(x1, y1, mPX[i], mPY[i]);
            if (dd < 95) c += (95 - dd) * 1.5;
          }
          const dC = dist(x1, y1, cPX, cPY);
          if (dC > 150) c += (dC - 150) * 0.9;
          // champion juke, evaluated in its mirrored view from its current position
          {
            const fx3 = (W - fpx) - (W - px), fy3 = fpy - py;
            const fl3 = Math.hypot(fx3, fy3) || 1;
            const strafe = ((-fy3 / fl3) * (-d[0]) + (fx3 / fl3) * d[1]) * Math.sin((s.t + simT) * 10.5 + focus.id * 2.1);
            c -= 2.6 * strafe;
          }
          if (d[0] === 0 && d[1] === 0) c += 0.01;
          if (c < bCost) { bCost = c; bDirx = d[0]; bDiry = d[1]; }
        }
        // actual movement for this tick: one step, single wall push-out pass, field clamp
        px = px + bDirx * SPEED * TICK; py = py + bDiry * SPEED * TICK;
        for (const w of s.walls) { const p = circleRect(px, py, UR, w); if (p) { px += p.x; py += p.y; } }
        px = clamp(px, UR, W - UR); py = clamp(py, UR, H - UR);
      }
      return { x: px, y: py };
    }
    {
      const readyShooters = ours.filter(u => u.reload <= 0);
      if (readyShooters.length) {
        const fv = vel[focus.id] || { x: 0, y: 0 };
        const dAvg = readyShooters.reduce((a, u) => a + dist(u.x, u.y, focus.x, focus.y), 0) / readyShooters.length;
        const tfA = dAvg / R.ballSpeed;
        let P = { x: clamp(focus.x + fv.x * tfA, 0, W), y: clamp(focus.y + fv.y * tfA, 0, H) };
        if (dAvg < R.range - 15) {
          for (let it = 0; it < 5; it++) {
            const E2 = simulateEvade(P, readyShooters);
            simResid = dist(E2.x, E2.y, P.x, P.y);
            const NP = { x: P.x + (E2.x - P.x) * 0.6, y: P.y + (E2.y - P.y) * 0.6 };
            if (dist(NP.x, NP.y, P.x, P.y) < 3) { P = NP; break; }
            P = NP;
          }
          simAim = P;
        }
      }
    }

    // ---- encirclement slots around focus ----
    const baseAng = Math.atan2(cy - focus.y, cx - focus.x);
    const slotOffs = [-0.85, 0, 0.85];
    const sortedOurs = ours.slice().sort((p, q) => {
      const ap = Math.atan2(p.y - focus.y, p.x - focus.x);
      const aq = Math.atan2(q.y - focus.y, q.x - focus.x);
      return angDiff(ap, baseAng) - angDiff(aq, baseAng);
    });
    const slotOf = {};
    sortedOurs.forEach((u, i) => { slotOf[u.id] = slotOffs[Math.min(i, 2)] != null ? slotOffs[i % 3] : 0; });
    // stable 3-man case: sorted low->high angle gets -1.05, 0, +1.05 (above)
    if (sortedOurs.length === 3) {
      slotOf[sortedOurs[0].id] = -0.85; slotOf[sortedOurs[1].id] = 0; slotOf[sortedOurs[2].id] = 0.85;
    }
    function idealDist(u) {
      let d = u.hp >= 3 ? 172 : u.hp === 2 ? 196 : 245;
      if (focus.hp <= 1) d -= 15;
      if (u.big && focus.hp <= 2) d -= 12;
      if (late && ahead) d += 45;
      if (ours.length < E.length) d -= 18;
      return d;
    }

    // ---- gift: react, and anticipate the spawn at the centre ----
    let giftRunner = -1, giftPt = null;
    if (s.gift) {
      giftPt = s.gift;
      let best = Infinity;
      for (const u of ours) { const d = dist(u.x, u.y, s.gift.x, s.gift.y); if (d < best) { best = d; giftRunner = u.id; } }
      const eb = Math.min(...E.map(e => dist(e.x, e.y, s.gift.x, s.gift.y)));
      if (best > eb * 1.15) giftRunner = -1;
    } else if (R.giftTimes) {
      for (const gt of R.giftTimes) {
        if (s.t > gt - 2.4 && s.t < gt) {
          let gp = { x: W / 2, y: H / 2 };
          for (const w of s.walls) if (circleRect(gp.x, gp.y, R.giftRadius, w)) { gp = { x: W / 2, y: 40 }; break; }
          let best = Infinity, bi = -1;
          for (const u of ours) { const d = dist(u.x, u.y, gp.x, gp.y); if (d < best) { best = d; bi = u.id; } }
          const eb = Math.min(...E.map(e => dist(e.x, e.y, gp.x, gp.y)));
          const myArr = best / SPEED, enArr = eb / SPEED;
          if (myArr <= (gt - s.t) + 0.7 && enArr > myArr + 0.15) { giftRunner = bi; giftPt = gp; }
          break;
        }
      }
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

    return s.me.map(u => {
      if (!u.alive) return {};
      const cmd = {};
      const dmgNow = u.big ? 2 : 1;

      // ---- throw decision ----
      if (u.reload <= 0) {
        let best = null, bv = -Infinity;
        for (const e of E) {
          const sh = shotFor(u, e, dmgNow);
          if (!sh) continue;
          const kill = e.hp <= dmgNow ? 1.6 : 0;
          const v = sh.P * (1 + kill) * dmgNow + (e === focus ? 0.55 : 0) + (e.big ? 0.25 : 0) - sh.d / 5000;
          if (v > bv) { bv = v; best = { e, sh }; }
        }
        if (best) {
          const held = mem.readyAt[u.id] != null ? s.t - mem.readyAt[u.id] : 0;
          const kill = best.e.hp <= dmgNow && best.sh.Psp > 0.45;
          const snap = best.sh.d < 210 && best.sh.Psp > 0.5;
          const volley = best.sh.P > 0.5 && (readyCount >= 2 || soonCount >= ours.length);
          const goodLate = late && best.sh.P > 0.42 && !ahead;
          const desperado = held > 0.5 && best.sh.P > 0.32;
          const bigNow = u.big && best.sh.P > 0.4 && (readyCount >= 2 || best.sh.d < 230);
          const simGood = best.sh.simResid != null && best.sh.simResid < 30 && best.sh.Psp > 0.5;
          if (kill || snap || volley || goodLate || desperado || bigNow || simGood) cmd.throw = [best.sh.px, best.sh.py];
        }
      }

      // ---- movement ----
      const iDist = idealDist(u);
      const sAng = baseAng + (slotOf[u.id] || 0);
      let anchor = { x: focus.x + Math.cos(sAng) * iDist, y: focus.y + Math.sin(sAng) * iDist };
      let navPt = anchor;
      if (giftRunner === u.id && giftPt) navPt = giftPt;
      else if (wallBlocks(u.x, u.y, anchor.x, anchor.y, UR * 0.6)) {
        // detour via the wall corner with the shortest total path
        let bc = null;
        for (const w of s.walls) {
          if (!segRect(u.x, u.y, anchor.x, anchor.y, w.x - UR * 0.6, w.y - UR * 0.6, w.w + UR * 1.2, w.h + UR * 1.2)) continue;
          const corners = [
            [w.x - 34, w.y - 34], [w.x + w.w + 34, w.y - 34],
            [w.x - 34, w.y + w.h + 34], [w.x + w.w + 34, w.y + w.h + 34]];
          for (const c of corners) {
            const cxp = clamp(c[0], UR + 2, W - UR - 2), cyp = clamp(c[1], UR + 2, H - UR - 2);
            const tot = dist(u.x, u.y, cxp, cyp) + dist(cxp, cyp, anchor.x, anchor.y);
            if (!bc || tot < bc.tot) bc = { x: cxp, y: cyp, tot };
          }
        }
        if (bc) navPt = bc;
      }
      anchor.x = clamp(anchor.x, UR + 2, W - UR - 2);
      anchor.y = clamp(anchor.y, UR + 2, H - UR - 2);

      let bestMove = [0, 0], bestCost = Infinity;
      const dodgeMul = (late && ahead) ? 1.3 : 1.0;
      for (const d of DIRS) {
        let mx = d[0], my = d[1];
        const ml = Math.hypot(mx, my);
        if (ml > 1) { mx /= ml; my /= ml; }
        const uvx = mx * SPEED, uvy = my * SPEED;
        let c = 0;

        // analytic dodge against every ball in flight (friendly fire included)
        for (const bi of ballInfo) {
          const rx = u.x - bi.b.x, ry = u.y - bi.b.y;
          const rvx = uvx - bi.b.vx, rvy = uvy - bi.b.vy;
          const vv = rvx * rvx + rvy * rvy;
          let t = vv > 1e-9 ? -(rx * rvx + ry * rvy) / vv : 0;
          t = clamp(t, 0, Math.min(HORIZON, bi.tEnd));
          const dd = Math.hypot(rx + rvx * t, ry + rvy * t);
          const rr = UR + bi.r;
          if (dd < rr + 3) c += dodgeMul * (4600 * bi.dmg + 220 * (1 - t / HORIZON));
          else if (dd < rr + 26) c += dodgeMul * (rr + 26 - dd) * (rr + 26 - dd) * 0.35 * bi.dmg;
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
        if (x1 < zSoon.x0 + UR + 8 || x1 > zSoon.x1 - UR - 8) c += 420;

        // keep room to dodge near field edges (unless focus is cornered there)
        const EM = 82;
        if (x1 < EM && !(focus.x < x1 - 20)) c += (EM - x1) * 1.35;
        if (x1 > W - EM && !(focus.x > x1 + 20)) c += (x1 - (W - EM)) * 1.35;
        if (y1 < EM && !(focus.y < y1 - 20)) c += (EM - y1) * 1.35;
        if (y1 > H - EM && !(focus.y > y1 + 20)) c += (y1 - (H - EM)) * 1.35;

        // head for the slot anchor / gift / detour point (band: free movement inside it)
        {
          const dn = dist(x1, y1, navPt.x, navPt.y);
          if (navPt === anchor) c += Math.max(0, dn - 30) * 0.85;
          else c += dn * 1.15;
          if (giftRunner === u.id && giftPt && dn < UR + R.giftRadius + 6) c -= 250;
          if (navPt === anchor) {
            const dF = dist(x1, y1, focus.x, focus.y);
            if (dF < 72) c += (72 - dF) * 2.0;
            if (wallBlocks(x1, y1, focus.x, focus.y, 2)) c += 95;
            // angular separation from teammates as seen from focus (crossfire geometry)
            const myAng = Math.atan2(y1 - focus.y, x1 - focus.x);
            for (const f of ours) {
              if (f.id === u.id) continue;
              const fAng = Math.atan2(f.y - focus.y, f.x - focus.x);
              const ad = Math.abs(angDiff(myAng, fAng));
              if (ad < 0.85) c += (0.85 - ad) * 170;
            }
            // cover while reloading: mild dislike of open lines from enemies
            if (u.reload > 0.5) {
              let open = 0;
              for (const e of E) if (!wallBlocks(e.x, e.y, x1, y1, 2)) open++;
              c += open * 4;
            }
          }
        }

        // spacing from teammates (tight enough to encircle, loose enough to dodge)
        for (const f of ours) {
          if (f.id === u.id) continue;
          const dd = dist(x1, y1, f.x, f.y);
          if (dd < 85) c += (85 - dd) * 1.3;
        }
        // stay with the team: no lone deep dives
        const dC = dist(x1, y1, cx, cy);
        if (dC > 205) c += (dC - 205) * 0.95;

        // juke: bias perpendicular to the focus line, oscillating phase per snowman
        {
          const fx = focus.x - u.x, fy = focus.y - u.y, fl = Math.hypot(fx, fy) || 1;
          const strafe = ((-fy / fl) * mx + (fx / fl) * my) * Math.sin(s.t * 10.0 + u.id * 2.3);
          c -= 3.4 * strafe;
        }

        if (d[0] === 0 && d[1] === 0) c += 0.01;
        if (c < bestCost - 1e-9) { bestCost = c; bestMove = d; }
      }
      cmd.move = [bestMove[0], bestMove[1]];
      if (u.id === 0 && Math.floor(s.t * 30) % 600 === 15) cmd.say = 'Crossfire!';
      return cmd;
    });
  }
});
