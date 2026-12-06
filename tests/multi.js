// node multi.js: the paths that only exist once a second system is written, checked with the Web crawler (or
// a stand-in, while it is not written): the home button, Dropbox's last-lesson card and next-system box, block links, the parts bin.
const { chromium } = require('playwright');
const fs = require('fs'), os = require('os'), path = require('path'), { execSync } = require('child_process');
const SRC = process.env.SRC || path.join(__dirname, '..'), COPY = fs.mkdtempSync(path.join(os.tmpdir(), 'every-box-opens-multi-'));
execSync(`rm -rf ${COPY} && mkdir -p ${COPY} && cd ${SRC} && tar -c --exclude=.git . | tar -x -C ${COPY}`);
let c = fs.readFileSync(path.join(COPY, 'js/contents.js'), 'utf8');
const STUB = !/\{ id: 'crawler', n: 2, name: 'Web crawler', ready: true/.test(c);
if (STUB) fs.writeFileSync(path.join(COPY, 'js/ch02-crawler.js'), `(() => { const Book = window.Book;
Book.register({ id: 'crawler', n: 2, title: 'Stand-in crawler',
  sections: [{ id: 'crawler-plan', label: 'Overview' }, { id: 'crawler-frontier', label: 'Frontier' }],
  parts: [['All', ['crawler-plan', 'crawler-frontier']]],
  mount(root) { root.innerHTML = '<section class="band" id="crawler-plan"><div class="wrap"><h1>Stand-in</h1></div></section>' +
    '<section class="band" id="crawler-frontier"><div class="wrap"><h2>Frontier</h2></div></section>'; } });
})();`);
if (STUB) c = c.replace("{ id: 'crawler', n: 2, name: 'Web crawler',", "{ id: 'crawler', n: 2, name: 'Web crawler', ready: true, file: 'js/ch02-crawler.js', lessons: 1, minutes: 5, at: { frontier: 'crawler-frontier', bloom: 'crawler-frontier', partitioning: 'crawler-frontier', 'dns-cache': 'crawler-frontier', simhash: 'crawler-frontier', backpressure: 'crawler-frontier' },");
fs.writeFileSync(path.join(COPY, 'js/contents.js'), c);
process.env.ROOT = COPY;
const PORT = +process.env.PORT || 8996; require('./serve')(PORT);
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const p = await ctx.newPage(), base = `http://127.0.0.1:${PORT}/index.html`;
  const errs = [], fails = [], out = {}, ok = (v, m) => { if (!v) fails.push(m); };
  p.on('pageerror', e => errs.push(e.message));
  p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  const txt = s => p.$eval(s, e => e.textContent.replace(/\s+/g, ' ').trim());
  const seed = async v => { await p.goto(base, { waitUntil: 'load' }); await p.evaluate(v => { if (v) localStorage.setItem('every-box-opens:progress', JSON.stringify(v)); else localStorage.clear(); }, v); await p.goto('about:blank'); };
  const home = async () => { await p.goto(base + '#contents', { waitUntil: 'networkidle' }); await p.waitForTimeout(400); return (await txt('#cover .go a.primary')) + ' -> ' + await p.$eval('#cover .go a.primary', a => a.getAttribute('href')); };
  const secs = async id => { await p.goto(base + '#' + id, { waitUntil: 'networkidle' }); await p.waitForTimeout(500); return p.evaluate(id => Book.reg[id].sections.map(s => s.id), id); };
  const DB = await secs('dropbox'), CR = await secs('crawler');
  const CE = await p.evaluate(() => JSON.parse(JSON.stringify(Book.toc.find(c => c.id === 'crawler')))), READY = await p.evaluate(() => Book.toc.filter(c => c.ready).length);
  out.stub = STUB;

  await seed(null);
  out.fresh = await home();
  ok(out.fresh === 'Start with Dropbox -> #dropbox', 'fresh: ' + out.fresh);
  out.readyStops = await p.$$eval('.route .stop.ready', l => l.map(x => x.id).join(','));
  ok(/^stop-dropbox,stop-crawler(,|$)/.test(out.readyStops) && out.readyStops.split(',').length === READY, 'ready stops: ' + out.readyStops);
  await seed({ dropbox: { last: 'dropbox-journal', n: 5, done: DB.slice(0, 5), t: 1000 } });
  out.midDropbox = await home();
  ok(out.midDropbox === 'Continue Dropbox, lesson 5 -> #dropbox-journal', 'mid dropbox: ' + out.midDropbox);
  const all = { last: 'dropbox-summary', n: DB.length - 1, done: DB, t: 1000 };
  await seed({ dropbox: all });
  out.doneDropbox = await home();
  ok(out.doneDropbox === 'Start Web crawler -> #crawler', 'dropbox done: ' + out.doneDropbox);
  await seed({ dropbox: { ...all, done: DB.slice(0, 3), last: 'dropbox-blocks', n: 3, t: 1000 }, crawler: { last: CR[1], n: 1, done: [CR[0]], t: 2000 } });
  out.bothOpen = await home();
  ok(out.bothOpen === 'Continue Web crawler, lesson 1 -> #' + CR[1], 'most recent wins: ' + out.bothOpen);

  // Dropbox's last lesson, everything read: the card leads to the next system
  await seed({ dropbox: all });
  await p.goto(base + '#dropbox-summary', { waitUntil: 'networkidle' }); await p.waitForTimeout(600);
  out.endCard = (await txt('#lesson-end .next-card')) + ' -> ' + await p.$eval('#lesson-end .next-card', a => a.getAttribute('href'));
  ok(/^You have finished Dropbox\. Next system: 2 ?Web crawler Fetch billions/.test(out.endCard) && /-> #crawler$/.test(out.endCard), 'end card: ' + out.endCard);
  out.nextBox = [await txt('#dropbox-summary .next-sheet p.dim'), await p.$eval('#dropbox-summary .next-sheet a.btn', a => a.textContent + ' ' + a.getAttribute('href'))].join(' | ');
  ok(out.nextBox === 'Next system | Start Web crawler #crawler', 'next box: ' + out.nextBox);
  out.builds = await txt('#dropbox-summary .next-sheet .row:last-of-type');
  ok(/^Builds on Content addressing Blob packing and placement$/.test(out.builds), 'builds on: ' + out.builds);
  // a block link resolves to the written system's lesson; one to an unwritten system, to its stop
  out.links = await p.evaluate(() => [Book.blockHref('partitioning'), Book.blockHref('geo-index'), Book.blockHref('journal'), Book.blockHref('nope')].join(' '));
  ok(out.links === `#${CE.at.partitioning} #uber #dropbox-journal #parts`, 'block links: ' + out.links);
  await p.goto(base + '#uber', { waitUntil: 'networkidle' }); await p.waitForTimeout(500);
  out.unwritten = [await p.evaluate(() => location.hash), await p.evaluate(() => { const s = document.getElementById('stop-uber'); const r = s.getBoundingClientRect(); return r.top >= 0 && r.top < innerHeight; })].join(' ');
  ok(/true$/.test(out.unwritten), 'link to an unwritten system lands on its stop: ' + out.unwritten);
  // the crawler's lesson list says "System 2 of 20"
  await p.goto(base + '#crawler', { waitUntil: 'networkidle' }); await p.waitForTimeout(500);
  out.crawler = await p.$$eval('#view > section', l => l.filter(x => !x.hidden).map(x => x.id).join(','));
  ok(out.crawler === 'crawler-plan', 'crawler opens: ' + out.crawler);
  out.olHead = await txt('#outline .ol-h p.dim');
  ok(out.olHead === 'System 2 of 20', 'outline head: ' + out.olHead);
  // parts bin: the crawler column links to its overview, and its blocks link to their lesson
  await p.goto(base + '#parts', { waitUntil: 'networkidle' }); await p.waitForTimeout(400);
  out.parts = await p.evaluate(at => [document.querySelectorAll('.mx thead th.red a').length, Object.entries(at).filter(([b, s]) => [...document.querySelectorAll('.mx th.b a')].some(a => a.getAttribute('href') === '#' + s && a.textContent === Book.blockName(b))).length].join(' '), CE.at);
  ok(out.parts === `${READY} ${Object.keys(CE.at).length}`, 'parts bin links: ' + out.parts);
  out.errs = errs; out.fails = fails;
  console.log(JSON.stringify(out, null, 1));
  await b.close(); fs.rmSync(COPY, { recursive: true, force: true });
  process.exitCode = fails.length || errs.length ? 1 : 0;
})();
