// The simplest possible bot: everyone walks to the nearest enemy and throws at it.
registerBot({
  name: 'Dummy',
  plan: 'Walk forward, throw at the nearest enemy.',
  think(state) {
    const alive = state.enemies.filter(e => e.alive);
    return state.me.map(u => {
      if (!u.alive || !alive.length) return {};
      let t = alive[0];
      for (const e of alive) if (Math.hypot(e.x - u.x, e.y - u.y) < Math.hypot(t.x - u.x, t.y - u.y)) t = e;
      const d = Math.hypot(t.x - u.x, t.y - u.y);
      return { move: d > 300 ? [t.x - u.x, t.y - u.y] : [0, 0], throw: [t.x, t.y] };
    });
  }
});
