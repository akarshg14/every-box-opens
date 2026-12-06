// node beats.js <system-id> [min-words]: print every beat of a system: lesson, index, item, kind, word count
// (kick + words) and the words; with min-words, only the beats longer than that.
const { chromium } = require('playwright');
const PORT = +process.env.PORT || 8992;
require('./serve')(PORT);
const [ch, min = '0'] = process.argv.slice(2);
(async () => {
  const b = await chromium.launch(), p = await b.newPage();
  p.on('pageerror', e => console.error('pageerror', String(e)));
  await p.goto(`http://127.0.0.1:${PORT}/index.html#${ch}`, { waitUntil: 'networkidle' });
  await p.waitForTimeout(300);
  const out = await p.evaluate(() => [...document.querySelectorAll('.lesson')].flatMap(sec => (sec._beats || []).map((x, i) => {
    const d = document.createElement('div'); d.innerHTML = x.text || '';
    const kick = x.kind === 'rule' ? 'Rule' : x.kind === 'try' ? 'Try it' : (x.kick || '');
    const words = (kick + ' ' + d.textContent).trim().split(/\s+/).filter(Boolean).length;
    return { id: sec.id, i: i + 1, n: sec._beats.length, it: x.it, kind: x.kind || '', words, kick, text: d.textContent };
  })));
  for (const r of out) if (r.words > +min) console.log(`${r.id}:${r.i}/${r.n} [${r.it}${r.kind ? ' ' + r.kind : ''}] ${r.words}w | ${r.kick} | ${r.text}`);
  await b.close(); process.exit(0);
})();
