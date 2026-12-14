/*! kostya-guard v1 · © 2026 Ботанутый Костя · All rights reserved · Original: https://rating.kostya.app · See LICENSE */
(function () {
  var OK = /^((?:[a-z0-9-]+\.)*kostya\.app|kostikoneuro\.github\.io|localhost|127\.0\.0\.1|\[::1\]|::1|[a-z0-9-]+\.localhost)$/i;
  function good(h) { return !h || OK.test(h); }
  function host(u) { try { return u && u !== 'null' ? new URL(u).hostname : ''; } catch (e) { return ''; } }
  var L = location, bad = !(L.protocol === 'file:' || good(L.hostname));
  try {
    var A = L.ancestorOrigins;
    if (A) for (var i = 0; i < A.length; i++) if (!good(host(A[i]))) bad = true;
  } catch (e) {}
  try { if (!bad && window.top !== window && !good(host(document.referrer))) bad = true; } catch (e) {}
  if (!bad) return;
  try { window.stop(); } catch (e) {}
  var ru = /^ru|^uk|^be|^kk/i.test(navigator.language || ''), url = 'https://rating.kostya.app/';
  var html = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>rating.kostya.app</title></head>' +
    '<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0f1630;color:#fff;font:16px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;text-align:center">' +
    '<div style="max-width:520px;padding:32px"><div style="font-size:48px">🎮</div>' +
    '<h1 style="font-size:26px;margin:12px 0">' + (ru ? 'Оригинал игры — на rating.kostya.app' : 'The original game is on rating.kostya.app') + '</h1>' +
    '<p style="opacity:.8">' + (ru ? 'Эту игру сделали для канала «Ботанутый Костя». Копировать и перезаливать её на другие сайты нельзя. Играть бесплатно можно на оригинальном сайте.'
      : 'This game was made for the «Ботанутый Костя» channel. Copying or re-uploading it to other sites is not allowed. Play it for free on the original site.') + '</p>' +
    '<a href="' + url + '" target="_top" rel="noopener" style="display:inline-block;margin-top:16px;padding:12px 22px;border-radius:12px;background:#ffcc33;color:#0f1630;font-weight:700;text-decoration:none">' +
    (ru ? 'Играть на rating.kostya.app' : 'Play on rating.kostya.app') + '</a></div></body></html>';
  function show() { try { document.documentElement.innerHTML = html.replace(/^<!doctype html><html>|<\/html>$/g, ''); } catch (e) { document.write(html); } }
  show();
  document.addEventListener('DOMContentLoaded', show);
  window.addEventListener('load', show);
  throw new Error('kostya-guard: not allowed on ' + L.hostname);
})();
