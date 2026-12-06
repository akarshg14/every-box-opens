// node review.js <width>: one check per finding of the course-shell review, so each fix stays fixed.
const { chromium } = require('playwright');
const PORT = +process.env.PORT || 8765;
require('./serve')(PORT);
(async () => {
  const width = +(process.argv[2] || 1280), height = 860;
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width, height }, serviceWorkers: 'block' });
  const p = await ctx.newPage();
  const errs = [], fails = [], out = { width };
  p.on('pageerror', e => errs.push('pageerror: ' + e.message));
  p.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  const ok = (c, m) => { if (!c) fails.push(m); };
  const base = `http://127.0.0.1:${PORT}/index.html`;
  const shown = () => p.$$eval('#view > section', l => l.filter(x => !x.hidden).map(x => x.id).join(','));
  const h1 = () => p.$eval('#view h1', e => e.textContent).catch(() => '');
  const go = async h => { await p.evaluate(h => { location.hash = h; }, h); await p.waitForTimeout(450); };
  // stored progress is read once per page load, so a seed is followed by a fresh load
  const seed = async (v, hash) => {
    await p.evaluate(v => localStorage.setItem('every-box-opens:progress', typeof v === 'string' ? v : JSON.stringify(v)), v);
    await p.goto('about:blank'); await p.goto(base + hash, { waitUntil: 'networkidle' }); await p.waitForTimeout(350);
  };
  const cta = () => p.$eval('#cover .go a.primary', a => a.textContent + ' -> ' + a.getAttribute('href'));
  // lessons are read in beats: where the reader stands, and Next until the lesson's last beat
  const where = () => p.evaluate(() => { const s = [...document.querySelectorAll('#view > section')].find(x => !x.hidden); return s ? s.id + ' ' + s._bi : ''; });
  const toEnd = async () => {
    for (let g = 0; g < 80 && !(await p.evaluate(() => document.body.classList.contains('at-end'))); g++) {
      await p.click('#bpanel [data-b=next]'); await p.waitForTimeout(60);
    }
  };
  await p.goto(base, { waitUntil: 'networkidle' });

  // 1. a system still being drawn opens the home page at its stop (the first two such systems on the route)
  const [u1, u2] = await p.evaluate(() => Book.toc.filter(c => !c.ready).map(c => c.id));
  await go('#' + u1);
  out.unready = [await h1(), await p.$eval('#stop-' + u1, e => Math.round(e.getBoundingClientRect().top))].join(' @');
  ok(/Every Box Opens/.test(out.unready) && +out.unready.split('@')[1] < 200, 'unready: ' + out.unready);
  await go('#dropbox-journal'); await go('#' + u2);
  out.unreadyFromLesson = await h1();
  ok(out.unreadyFromLesson === 'Every Box Opens', 'unready from a lesson: ' + out.unreadyFromLesson);

  // 2. while a system loads, home still works; a failed load can be left and retried
  await p.goto(base + '#contents', { waitUntil: 'networkidle' });
  let release;
  await p.route('**/js/ch01-dropbox.js', r => new Promise(res => { release = () => res(r.continue()); }));
  await p.click('#cover .go a.primary');
  await p.waitForTimeout(200);
  await p.click('.mark');
  await p.waitForTimeout(300);
  release && release();
  await p.waitForTimeout(700);
  out.loadThenHome = [await h1(), await p.evaluate(() => location.hash)].join(' ');
  ok(out.loadThenHome === 'Every Box Opens #contents', 'home while loading: ' + out.loadThenHome);
  await p.unroute('**/js/ch01-dropbox.js');
  const p2 = await ctx.newPage();
  p2.on('pageerror', e => errs.push('p2 pageerror: ' + e.message));
  await p2.route('**/js/ch01-dropbox.js', r => r.abort());
  await p2.goto(base + '#dropbox', { waitUntil: 'load' });
  await p2.waitForTimeout(500);
  out.failMsg = await p2.$eval('#view', e => e.innerText.trim());
  ok(/could not be loaded/.test(out.failMsg) && await p2.$('#view a[href="#contents"]'), 'failed load message: ' + out.failMsg);
  await p2.unroute('**/js/ch01-dropbox.js');
  await p2.click('#view a[href="#contents"]'); await p2.waitForTimeout(300);
  await p2.evaluate(() => { location.hash = '#dropbox-push'; }); await p2.waitForTimeout(900);
  out.retry = await p2.$$eval('#view > section', l => l.filter(x => !x.hidden).map(x => x.id).join(','));
  ok(out.retry === 'dropbox-push', 'retry after a failed load: ' + out.retry);
  await p2.close();

  // 3. Back returns to the beat the reader was on; a link opens the next lesson at its top, at its first beat
  await go('#dropbox-journal');
  for (let i = 0; i < 3; i++) { await p.click('#bpanel [data-b=next]'); await p.waitForTimeout(150); }
  const w0 = await where();
  await p.$eval('#lesson-end a.next-card', a => a.click()); await p.waitForTimeout(450);
  const yNext = await p.evaluate(() => Math.round(scrollY)), wNext = await where();
  await p.goBack(); await p.waitForTimeout(600);
  out.backScroll = [w0, wNext + ' @' + yNext, await where()].join(' | ');
  ok(w0 === 'dropbox-journal 3' && yNext === 0 && wNext === 'dropbox-push 0' && out.backScroll.endsWith(' | ' + w0), 'back: ' + out.backScroll);

  // 7. an unknown anchor inside a system opens its overview at the top
  await go('#dropbox-nope');
  out.unknown = [await shown(), await p.evaluate(() => Math.round(scrollY))].join(' ');
  ok(out.unknown === 'dropbox-plan 0', 'unknown anchor: ' + out.unknown);

  // 9. focus follows the reader to the new lesson, and the title names it
  // (the card at a lesson's end shows on its last beat)
  await go('#dropbox-commit');
  await toEnd();
  const nextId = await p.$eval('#lesson-end a.next-card', a => a.getAttribute('href').slice(1));
  await p.$eval('#lesson-end a.next-card', a => a.focus());
  await p.keyboard.press('Enter'); await p.waitForTimeout(450);
  out.focus = await p.evaluate(() => [document.activeElement.tagName, document.activeElement.closest('section') && document.activeElement.closest('section').id, document.title].join(' | '));
  ok(new RegExp(`^H[12] \\| ${nextId} \\| [^|]+: Dropbox \\| Every Box Opens$`).test(out.focus), 'focus after next: ' + out.focus);
  out.readLabel = await p.$eval('#outline a[data-s="dropbox-commit"]', a => a.textContent.includes(', read'));
  ok(out.readLabel, 'read state not in the list text');

  // 10. the list over the page is modal and gives focus back to what opened it
  // (from the bar's Lessons button, and from All lessons on the card at a lesson's last beat)
  if (width < 1480) {
    out.inert = []; out.refocus = [];
    for (const [opener, test] of [['#outline-btn', 'id'], ['#lesson-end [data-outline]', 'data-outline']]) {
      if (test === 'data-outline') await toEnd();
      await p.$eval(opener, b => b.focus());
      await p.keyboard.press('Enter'); await p.waitForTimeout(300);
      const inert = await p.evaluate(() => [document.getElementById('view').inert, document.getElementById('top').inert, document.getElementById('bpanel').inert].join(' '));
      out.inert.push(inert);
      ok(inert === 'true true true', `page behind the list not inert (${opener}): ` + inert);
      await p.keyboard.press('Escape'); await p.waitForTimeout(300);
      const back = await p.evaluate(t => [t === 'id' ? document.activeElement.id === 'outline-btn' : document.activeElement.hasAttribute('data-outline'), document.getElementById('view').inert].join(' '), test);
      out.refocus.push(back);
      ok(back === 'true false', `focus back to ${opener}: ` + back);
    }
  } else {
    await go('#dropbox-break');
    out.dockedFollow = await p.$eval('#outline', ol => { const a = ol.querySelector('[aria-current=page]'); return a.offsetTop >= ol.scrollTop && a.offsetTop + a.offsetHeight <= ol.scrollTop + ol.clientHeight; });
    ok(out.dockedFollow, 'docked list does not show the current lesson');
  }

  // 12. the last lesson only says "finished" when the others were read
  await seed({}, '#dropbox-summary');
  out.lastUnread = await p.$eval('#lesson-end .next-card', e => e.innerText.replace(/\s+/g, ' ').slice(0, 80));
  ok(/still unread/.test(out.lastUnread), 'last lesson, nothing read: ' + out.lastUnread);

  // 5. the home page's words for where the reader stands
  await seed({ dropbox: { last: 'dropbox-plan', n: 0, done: ['dropbox-plan'] } }, '#contents');
  out.ctaOverview = await cta();
  ok(out.ctaOverview === 'Continue Dropbox -> #dropbox-plan', 'cta at the overview: ' + out.ctaOverview);
  await go('#dropbox');
  const all = await p.$$eval('#view > section', l => l.map(s => s.id));
  out.lessons = all.length;
  ok(all.length === 16 && all[0] === 'dropbox-plan' && all[15] === 'dropbox-summary', 'lesson ids: ' + all.join());
  await seed({ dropbox: { last: 'dropbox-summary', n: all.length - 1, done: all } }, '#contents');
  out.ctaDone = [await cta(), await p.$eval('.stop.ready .meta .btn', a => a.textContent)].join(' | ');
  // with Dropbox finished, home offers the next written system not yet started, or Dropbox again if there is none
  const nx = await p.evaluate(() => { const c = Book.toc.find(c => c.ready && c.id !== 'dropbox'); return c ? `Start ${c.name} -> #${c.id}` : 'Read Dropbox again -> #dropbox'; });
  ok(out.ctaDone === nx + ' | Review', 'cta when finished: ' + out.ctaDone);
  await p.goto(base + '#dropbox-summary', { waitUntil: 'networkidle' }); await p.waitForTimeout(400);
  out.lastDone = await p.$eval('#lesson-end .next-card', e => e.innerText.replace(/\s+/g, ' ').slice(0, 60));
  ok(/You have finished Dropbox/.test(out.lastDone), 'last lesson, all read: ' + out.lastDone);

  // 8. progress stored in the wrong shape is replaced, not trusted
  await seed('[]', '#dropbox-push');
  await p.goto('about:blank'); await p.goto(base + '#contents', { waitUntil: 'networkidle' });
  out.arrayStore = await cta();
  ok(out.arrayStore === `Continue Dropbox, lesson ${all.indexOf('dropbox-push')} -> #dropbox-push`, 'array store: ' + out.arrayStore);

  // 4. on a big screen too, a lesson is counted once its last beat is reached, and not before
  await p.setViewportSize({ width: 1920, height: 1080 });
  await seed({}, '#contents');
  for (const sid of ['dropbox-plan', 'dropbox-numbers', 'dropbox-plug']) {
    await p.goto(base + '#' + sid, { waitUntil: 'networkidle' }); await p.waitForTimeout(400);
    await toEnd();
  }
  await p.goto(base + '#dropbox-trees', { waitUntil: 'networkidle' }); await p.waitForTimeout(400);
  for (let i = 0; i < 3; i++) { await p.click('#bpanel [data-b=next]'); await p.waitForTimeout(80); }
  await p.mouse.move(900, 600);
  for (let i = 0; i < 12; i++) { await p.mouse.wheel(0, 200); await p.waitForTimeout(40); }
  await p.waitForTimeout(300);
  out.bigScreen = await p.evaluate(() => JSON.parse(localStorage.getItem('every-box-opens:progress')).dropbox.done.join(','));
  ok(out.bigScreen === 'dropbox-plan,dropbox-numbers,dropbox-plug', 'lessons read at 1920: ' + out.bigScreen);

  out.fails = fails; out.errs = errs;
  console.log(JSON.stringify(out, null, 1));
  await b.close();
})();
