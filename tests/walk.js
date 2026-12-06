// Walk a chapter read in beats, Next by Next, from its overview to its last lesson, checking each beat.
// node walk.js out-dir chapter WxH,WxH [shots: all | none | lesson:beat,lesson:beat ...] [scale]
// Checks: page errors, sideways overflow, a stage item with no size, a beat with no words that should
// have some, a lit part of a figure left behind the panel or above the screen, words that need
// scrolling in the panel, controls shown on a guided beat or hidden on a try-it beat.
const { chromium } = require('playwright');
const fs = require('fs');
const PORT = +process.env.PORT || 8973;
require('./serve')(PORT);
const [out, ch, ws, shots = 'none', sc] = process.argv.slice(2);
const scale = +(sc || 1);
fs.mkdirSync(out, { recursive: true });
const want = new Set(shots === 'all' || shots === 'none' ? [] : shots.split(','));
(async () => {
  const b = await chromium.launch();
  const report = {};
  for (const w of ws.split(',')) {
    const [W, H] = w.split('x').map(Number);
    const touch = W < 1000;
    const ctx = await b.newContext({ viewport: { width: W, height: H }, hasTouch: touch, isMobile: touch && W < 600, deviceScaleFactor: scale });
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', e => errs.push(String(e)));
    p.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.text()); });
    await p.goto(`http://127.0.0.1:${PORT}/index.html#${ch}`, { waitUntil: 'networkidle' });
    await p.evaluate(() => localStorage.clear());
    await p.reload({ waitUntil: 'networkidle' });
    await p.waitForTimeout(400);
    const issues = [], stats = { beats: 0, words: [], panelFrac: [], scrolls: [], long: [] };
    let guard = 0, lastKey = '';
    while (guard++ < 600) {
      await p.waitForTimeout(scale > 1 ? 700 : 450);
      const r = await p.evaluate(() => {
        const sec = document.querySelector('.lesson:not([hidden])');
        if (!sec || !sec._beats) return null;
        const i = sec._bi, b = sec._beats[i], item = sec.querySelector('[data-it]:not([hidden])');
        const panel = document.getElementById('bpanel'), pr = panel.getBoundingClientRect(), t = panel.querySelector('.bp-t');
        const side = pr.left > innerWidth / 2;
        const bar = document.getElementById('top'), top = bar ? Math.max(0, bar.getBoundingClientRect().bottom) : 0;
        const bottom = side ? innerHeight : pr.top;
        const lit = item ? [...item.querySelectorAll('svg .on, svg .t-hi, .kv>.on, .plan li.next')].filter(e => e.getClientRects().length)
          .map(e => e.getBoundingClientRect()) : [];
        const fits = lit.length ? Math.max(...lit.map(r => r.bottom)) - Math.min(...lit.map(r => r.top)) <= bottom - top - 20 : true;
        const hidden = lit.filter(r => r.bottom > bottom + 2 || r.top < top - 2).length;
        const ir = item ? item.getBoundingClientRect() : null;
        const words = (t.innerText || '').trim().split(/\s+/).filter(Boolean).length;
        const g = item ? [...item.querySelectorAll('.g-hide')] : [];
        return {
          id: sec.id, i, n: sec._beats.length, it: b.it, kind: b.kind || '', words,
          noText: !b.text && b.it !== 'intro' && b.it !== 'recap',
          itemH: ir ? ir.height : 0, itemW: ir ? ir.width : 0,
          over: document.documentElement.scrollWidth - innerWidth,
          lit: lit.length, hidden, fits,
          scrolls: t.scrollHeight > t.clientHeight + 2,
          panelFrac: side ? 0 : (innerHeight - pr.top) / innerHeight,
          gShown: g.filter(e => e.getClientRects().length).length, gAll: g.length,
          next: panel.querySelector('[data-b=next]').textContent,
          atEnd: document.body.classList.contains('at-end'),
        };
      });
      if (!r) { issues.push('no lesson in beats'); break; }
      const key = r.id + ':' + r.i;
      if (key === lastKey) { issues.push('Next did not move at ' + key); break; }
      lastKey = key;
      stats.beats++;
      const tag = `${r.id.replace(ch + '-', '')}:${r.i + 1}/${r.n} [${r.it}${r.kind ? ' ' + r.kind : ''}]`;
      if (r.over > 1) issues.push(`${tag} overflows by ${r.over}px`);
      if (r.itemH < 20) issues.push(`${tag} item has no height (${r.itemH})`);
      if (r.noText) issues.push(`${tag} has no words`);
      if (r.fits && r.hidden) issues.push(`${tag} ${r.hidden} of ${r.lit} lit parts off screen or behind the panel`);
      if (r.scrolls) stats.scrolls.push(tag + ' ' + r.words + 'w');
      if (r.kind === 'try' && r.gAll && r.gShown < r.gAll) issues.push(`${tag} try-it hides ${r.gAll - r.gShown} controls`);
      if (r.kind !== 'try' && r.gShown) issues.push(`${tag} shows ${r.gShown} controls on a guided beat`);
      stats.words.push(r.words);
      if (r.words > 62) stats.long.push(tag + ' ' + r.words + 'w');
      if (r.panelFrac) stats.panelFrac.push(r.panelFrac);
      if (shots === 'all' || want.has(`${r.id.replace(ch + '-', '')}:${r.i + 1}`))
        await p.screenshot({ path: `${out}/${W}x${H}-${r.id.replace(ch + '-', '')}-${String(r.i + 1).padStart(2, '0')}.png` });
      if (r.i === r.n - 1 && r.next !== 'Next lesson') break;
      await p.click('#bpanel [data-b=next]');
    }
    const avg = a => a.length ? (a.reduce((x, y) => x + y, 0) / a.length) : 0;
    report[w] = { beats: stats.beats, errors: errs, issues, scrolls: stats.scrolls, long: stats.long,
      words: { max: Math.max(...stats.words), avg: +avg(stats.words).toFixed(1) },
      panel: stats.panelFrac.length ? { max: +Math.max(...stats.panelFrac).toFixed(2), avg: +avg(stats.panelFrac).toFixed(2) } : 'side' };
    await ctx.close();
  }
  await b.close();
  console.log(JSON.stringify(report, null, 1));
  process.exit(0);
})();
