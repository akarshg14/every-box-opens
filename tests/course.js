// node course.js <width>: the course shell. One lesson per screen, read in beats: the walk by the panel's
// Next and the next-lesson card, Back across lessons, the arrow keys, resuming a lesson, deep links to beats,
// the outline, progress kept across a reload, the course home, the parts bin and old links.
const { chromium, devices } = require('playwright');
const PORT = +process.env.PORT || 8765;
require('./serve')(PORT);
(async () => {
  const width = +(process.argv[2] || 1280), touch = process.argv[3] === 'touch';
  const b = await chromium.launch();
  // touch: a phone with a finger, not a narrow desktop window with a mouse
  const phone = { ...devices['iPhone 13'] }; delete phone.defaultBrowserType;
  const ctx = await b.newContext({ ...(touch ? { ...phone, viewport: { width, height: 844 } } : { viewport: { width, height: 860 } }), serviceWorkers: 'block' });
  const p = await ctx.newPage();
  const errs = [], fails = [];
  p.on('pageerror', e => errs.push('pageerror: ' + e.message));
  // the test blocks the service worker on purpose (offline.js tests it), so the warning that it was blocked is not one
  p.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/Service Worker registration blocked/.test(m.text())) errs.push(m.type() + ': ' + m.text()); });
  const ok = (cond, msg) => { if (!cond) fails.push(msg); };
  const out = { width, touch };
  const tap = sel => touch ? p.tap(sel) : p.click(sel);
  const txt = sel => p.$eval(sel, e => e.textContent.replace(/\s+/g, ' ').trim());
  const shown = () => p.$$eval('#view > section', l => l.filter(x => !x.hidden).map(x => x.id).join(','));
  const overflow = () => p.evaluate(() => document.scrollingElement.scrollWidth - window.innerWidth);
  const hash = async h => { await p.evaluate(h => { location.hash = h; }, h); await p.waitForTimeout(400); };
  const beat = () => p.evaluate(() => { const s = [...document.querySelectorAll('#view > section')].find(x => !x.hidden); return s && s._beats ? s._bi : null; });
  const beatId = () => p.evaluate(() => { const s = [...document.querySelectorAll('#view > section')].find(x => !x.hidden); return s ? s.id + ' ' + ((s._beats && s._beats[s._bi] || {}).id || s._bi) : ''; });
  const next = async () => { await tap('#bpanel [data-b=next]'); await p.waitForTimeout(140); };
  const NL = 16;   // the overview and 15 lessons

  // a fresh reader lands on the home page
  await p.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'networkidle' });
  await p.waitForTimeout(500);
  out.homeCta = await txt('#cover .go a.primary') + ' -> ' + await p.$eval('#cover .go a.primary', a => a.getAttribute('href'));
  ok(out.homeCta === 'Start with Dropbox -> #dropbox', 'fresh home CTA: ' + out.homeCta);
  out.homeStops = await p.$$eval('.route .stop', l => l.length);
  ok(out.homeStops === 20, 'route stops ' + out.homeStops);
  out.routeHead = await txt('#contents-route h2');
  ok(out.routeHead === '20 systems, in reading order', 'route heading ' + out.routeHead);
  out.routeNames = await p.$$eval('.route .stop h3', l => l.map(h => h.childNodes[0].textContent.trim()).join(', '));
  ok(out.routeNames === 'Dropbox, Web crawler, Shazam, YouTube, News feed, Netflix, Uber, WhatsApp, Ticketmaster, Stripe, Google File System, Spanner, Google Docs, Google Zanzibar, Stock exchange, AWS: S3, DynamoDB, EC2, Observability, Databricks, Vector search, LLM inference at Claude scale', 'route names ' + out.routeNames);
  out.routeNums = await p.$$eval('.route .stop .bubble b:first-child', l => l.map(b => b.textContent).join(','));
  ok(out.routeNums === Array.from({ length: 20 }, (_, i) => i + 1).join(','), 'route numbers ' + out.routeNums);
  out.homeOverflow = await overflow();
  ok(out.homeOverflow <= 0, 'home overflow ' + out.homeOverflow);
  out.homeLegend = await p.$eval('#cv-legend svg', s => s.childElementCount);
  ok(out.homeLegend > 5, 'legend drawn');

  // start the course
  await tap('#cover .go a.primary');
  await p.waitForTimeout(700);
  out.start = { hash: await p.evaluate(() => location.hash), shown: await shown(), lno: await txt('#lno'), part: await txt('#lpart') };
  ok(out.start.shown === 'dropbox-plan', 'start shows ' + out.start.shown);
  out.segments = await p.$$eval('.prog i', l => l.length);
  ok(out.segments === NL, 'progress segments ' + out.segments);
  out.outlineLinks = await p.$$eval('#outline a[data-s]', l => l.length);
  ok(out.outlineLinks === NL, 'outline links ' + out.outlineLinks);
  out.startBtn = [await txt('#bpanel [data-b=next]'), await p.$eval('#bpanel [data-b=prev]', e => e.disabled), await beat()].join(' ');
  ok(out.startBtn === 'Start true 0', 'first beat: ' + out.startBtn);
  // a lesson left part way opens again where the reader was, even after a reload
  for (let i = 0; i < 3; i++) await next();
  await p.reload({ waitUntil: 'networkidle' }); await p.waitForTimeout(500);
  out.resume = [await shown(), await beat()].join(' ');
  ok(out.resume === 'dropbox-plan 3', 'resume after reload: ' + out.resume);
  // the arrow keys move between beats
  await p.keyboard.press('ArrowRight'); await p.waitForTimeout(150);
  const kr = await beat();
  await p.keyboard.press('ArrowLeft'); await p.waitForTimeout(150);
  out.keys = kr + ' ' + await beat();
  ok(out.keys === '4 3', 'arrow keys: ' + out.keys);
  await hash('#dropbox-plan');
  out.barOverflow = await p.$eval('.bar', e => e.scrollWidth - e.clientWidth);
  ok(out.barOverflow <= 0, 'bar overflow ' + out.barOverflow);

  // walk the whole course the way a reader would: Next through every beat; at a lesson's last beat the
  // next-lesson card shows and the button says so; half the lessons are left by the card, half by the button
  out.walk = [];
  for (let i = 0; i < NL - 1; i++) {
    const from = await shown();
    let guard = 0;
    while (guard++ < 40 && (await txt('#bpanel [data-b=next]')) !== 'Next lesson') await next();
    const endShown = await p.$eval('#lesson-end', e => !!e.getClientRects().length);
    ok(endShown, 'no next-lesson card at the last beat of ' + from);
    const midEnd = await p.evaluate(() => document.body.classList.contains('at-end'));
    ok(midEnd, 'at-end not set at the last beat of ' + from);
    const card = await p.$('#lesson-end a.next-card');
    if (!card) { ok(false, 'no next card at step ' + i); break; }
    const label = await p.$eval('#lesson-end a.next-card .nt', e => e.textContent.trim());
    if (i % 2) {
      await card.evaluate(e => e.scrollIntoView({ block: 'center' })); await p.waitForTimeout(250);
      await (touch ? card.tap() : card.click());
    } else await tap('#bpanel [data-b=next]');
    await p.waitForTimeout(450);
    const sy = await p.evaluate(() => Math.round(window.scrollY));
    const s = await shown(), lno = await txt('#lno'), bi = await beat();
    out.walk.push(`${s} | ${lno} | beat ${bi} | scrollY=${sy} | ov=${await overflow()}`);
    ok(sy < 5, `lesson ${s} did not start at the top (${sy})`);
    ok(bi === 0, `lesson ${s} opened at beat ${bi}`);
    ok(s.split(',').length === 1, 'more than one lesson shown: ' + s);
    ok(lno.includes(label.replace(/^\d+/, '').trim()), `bar "${lno}" vs card "${label}"`);
    // the card is hidden again on the new lesson's first beat
    ok(!(await p.$eval('#lesson-end', e => !!e.getClientRects().length)), 'next-lesson card shown on the first beat of ' + s);
  }
  // the last lesson's last beat: the button goes on to the next system once it is written
  { let guard = 0; while (guard++ < 40 && !/Next system|Finish/.test(await txt('#bpanel [data-b=next]'))) await next(); }
  out.lastBtn = await txt('#bpanel [data-b=next]');
  ok(out.lastBtn === (await p.evaluate(() => Book.toc[1].ready)) ? 'Next system' : 'Finish', 'last button: ' + out.lastBtn);
  out.lastCard = await txt('#lesson-end .next-card');
  const nextReady = await p.evaluate(() => !!(Book.toc[1] && Book.toc[1].ready));
  ok(nextReady ? /You have finished Dropbox\. Next system:/.test(out.lastCard) : /last lesson/.test(out.lastCard), 'last card: ' + out.lastCard);
  out.doneSegs = await p.$$eval('.prog i.done', l => l.length);
  out.curSeg = await p.$$eval('.prog i.cur', l => l.map(i => i.dataset.s).join());
  ok(out.doneSegs === NL - 1 && out.curSeg === 'dropbox-summary', `progress after walk: done ${out.doneSegs}, cur ${out.curSeg}`);

  // the browser's Back goes to the lesson before
  await p.goBack();
  await p.waitForTimeout(450);
  out.back = await shown();
  ok(out.back === 'dropbox-break', 'back shows ' + out.back);
  // the panel's Back on a lesson's first beat goes to the lesson before, at its last beat
  await hash('#dropbox-blocks');
  await tap('#bpanel [data-b=prev]'); await p.waitForTimeout(450);
  out.backBeat = [await shown(), await beat(), await p.evaluate(() => { const s = document.getElementById('dropbox-numbers'); return s._beats.length - 1; })].join(' ');
  const [bs, bb, bl] = out.backBeat.split(' ');
  ok(bs === 'dropbox-numbers' && bb === bl, 'Back from a first beat: ' + out.backBeat);

  // the outline: open, focus inside, Escape closes and returns focus; a link changes lesson and closes it
  const docked = width >= 1480;
  out.docked = docked;
  if (!docked) {
    await tap('#outline-btn');
    await p.waitForTimeout(300);
    out.olOpen = await p.evaluate(() => [document.body.classList.contains('ol-open'), document.getElementById('outline-btn').getAttribute('aria-expanded'), document.activeElement && document.activeElement.closest('#outline') ? 'focus-in' : 'focus-out', document.activeElement && document.activeElement.dataset.s].join(' '));
    ok(out.olOpen === 'true true focus-in dropbox-numbers', 'outline open: ' + out.olOpen);
    const olBox = await p.$eval('#outline', e => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.width)]; });
    ok(olBox[0] === 0 && olBox[1] <= width, 'outline box ' + olBox);
    await p.keyboard.press('Escape');
    await p.waitForTimeout(300);
    out.olEsc = await p.evaluate(() => [document.body.classList.contains('ol-open'), document.activeElement && document.activeElement.id].join(' '));
    ok(out.olEsc === 'false outline-btn', 'outline escape: ' + out.olEsc);
    await tap('#outline-btn');
    await p.waitForTimeout(300);
    await tap('#outline a[data-s="dropbox-journal"]');
    await p.waitForTimeout(450);
    out.olLink = [await shown(), await p.evaluate(() => document.body.classList.contains('ol-open'))].join(' ');
    ok(out.olLink === 'dropbox-journal false', 'outline link: ' + out.olLink);
    // the scrim closes it too
    await tap('#outline-btn');
    await p.waitForTimeout(300);
    await (touch ? p.touchscreen.tap(width - 10, 500) : p.mouse.click(width - 10, 500));
    await p.waitForTimeout(300);
    out.olScrim = await p.evaluate(() => document.body.classList.contains('ol-open'));
    ok(out.olScrim === false, 'scrim did not close');
    // "All lessons" at the end of a lesson opens it
    await p.$eval('#lesson-end [data-outline]', e => e.click());
    await p.waitForTimeout(300);
    out.olAll = await p.evaluate(() => document.body.classList.contains('ol-open'));
    ok(out.olAll === true, 'All lessons did not open the list');
    await p.keyboard.press('Escape');
  } else {
    out.olDocked = await p.$eval('#outline', e => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.width), getComputedStyle(e).visibility].join(' '); });
    ok(out.olDocked === '0 340 visible', 'docked outline ' + out.olDocked);
    out.btnHidden = await p.$eval('#outline-btn', e => getComputedStyle(e).display);
    ok(out.btnHidden === 'none', 'Lessons button shown while docked');
    await tap('#outline a[data-s="dropbox-journal"]');
    await p.waitForTimeout(450);
    ok(await shown() === 'dropbox-journal', 'docked link');
    const viewLeft = await p.$eval('#view', e => Math.round(e.getBoundingClientRect().left));
    ok(viewLeft >= 340, 'view under the docked outline: ' + viewLeft);
  }
  out.current = await p.$$eval('#outline a[aria-current=page]', l => l.map(a => a.dataset.s).join());
  ok(out.current === 'dropbox-journal', 'aria-current ' + out.current);

  // the bar's labels as a reader sees them, and the bar stepping aside while reading down on a phone or tablet
  out.barText = await p.$eval('.where', e => e.innerText.replace(/\s+/g, ' ').trim());
  if (width < 600) ok(out.barText === 'Dropbox, lesson 6 of 15 Journal', 'phone bar: ' + out.barText);
  else ok(out.barText === 'Dropbox: One save, step by step Lesson 6 of 15: Journal', 'bar: ' + out.barText);
  // the bar steps aside on a beat taller than the screen: most beats fit, the summary's ten cards do not
  await hash('#dropbox-summary');
  for (let g = 0; g < 8; g++) {
    const i = await beat();
    if (i === 1) break;
    if (i > 1) { await tap('#bpanel [data-b=prev]'); await p.waitForTimeout(140); } else await next();
  }
  out.tall = await p.evaluate(() => document.documentElement.scrollHeight - innerHeight);
  ok(await beat() === 1 && out.tall > 300, 'a tall beat to read down: ' + out.tall);
  // keyboard focus in the bar keeps it in view on purpose; a reader who taps the text has none there
  await p.keyboard.press('Tab'); await p.evaluate(() => document.activeElement && document.activeElement.blur());
  out.kbKeeps = await p.evaluate(async () => {
    document.getElementById('outline-btn').focus({ focusVisible: true });
    document.body.classList.add('bar-away');
    await new Promise(r => setTimeout(r, 300));
    const b = Math.round(document.getElementById('top').getBoundingClientRect().bottom);
    document.body.classList.remove('bar-away'); document.activeElement.blur();
    await new Promise(r => setTimeout(r, 300));
    return b;
  });
  for (let i = 0; i < 6; i++) { await p.evaluate(() => window.scrollBy(0, 150)); await p.waitForTimeout(80); }
  await p.waitForTimeout(300);
  const away = await p.evaluate(() => [document.body.classList.contains('bar-away'), Math.round(document.getElementById('top').getBoundingClientRect().bottom)]);
  await p.evaluate(() => window.scrollBy(0, -120));
  await p.waitForTimeout(400);
  const back = await p.evaluate(() => [document.body.classList.contains('bar-away'), Math.round(document.getElementById('top').getBoundingClientRect().bottom)]);
  out.barAway = `down: ${away} | up: ${back}`;
  if (width < 980) ok(away[0] === true && away[1] <= 1 && back[0] === false && back[1] > 40, 'bar away: ' + out.barAway);
  else ok(away[0] === false && away[1] > 40, 'bar stays on desktop: ' + out.barAway);
  // a stepper that is playing stops when the reader moves on
  await hash('#dropbox-commit');
  await p.$eval('#dropbox-commit [data-a=play]', e => e.click());
  await p.waitForTimeout(200);
  const playing = await p.$eval('#dropbox-commit [data-a=play]', e => e.textContent);
  await hash('#dropbox-journal');
  out.pause = playing + ' -> ' + await p.$eval('#dropbox-commit [data-a=play]', e => e.textContent);
  ok(out.pause === 'Pause -> Play', 'stepper pause: ' + out.pause);

  // deep links open the lesson that holds the beat, at that beat, even when the id names another lesson
  out.deep = [];
  for (const [h, want] of [['#dropbox-plug-4', 'dropbox-plug dropbox-plug-4'], ['#dropbox-contract-g5', 'dropbox-contract dropbox-contract-g5'],
    ['#dropbox-plug-8', 'dropbox-catchup dropbox-plug-8'], ['#dropbox-break-swap', 'dropbox-break dropbox-break-swap']]) {
    await hash(h); await p.waitForTimeout(200);
    const got = await beatId();
    out.deep.push(got);
    ok(got === want, `deep link ${h}: ${got}`);
  }

  // progress survives a reload, and the home page offers to continue
  await hash('#dropbox-push');
  await p.reload({ waitUntil: 'networkidle' });
  await p.waitForTimeout(500);
  out.reload = [await shown(), await p.$$eval('.prog i.done', l => l.length)].join(' ');
  ok(out.reload === 'dropbox-push ' + (NL - 1), 'after reload ' + out.reload);
  await tap('.mark');
  await p.waitForTimeout(500);
  out.homeAgain = await txt('#cover .go a.primary') + ' -> ' + await p.$eval('#cover .go a.primary', a => a.getAttribute('href'));
  // every Dropbox lesson is read, so home offers the next system
  ok(out.homeAgain === 'Start Web crawler -> #crawler', 'home CTA after reading: ' + out.homeAgain);
  out.stopMeta = await txt('.stop.ready .meta');
  out.outlineGone = await p.$('#outline') === null;
  ok(out.outlineGone, 'outline left on the home page');
  out.bodyCourse = await p.evaluate(() => document.body.classList.contains('course'));
  ok(out.bodyCourse === false, 'body.course on home');

  // the parts bin has its own page; the old link still finds it
  await tap('.pager a[href="#parts"]');
  await p.waitForTimeout(400);
  out.parts = [await p.$eval('#view h1', e => e.textContent), await p.$$eval('.mx tbody tr:not(.grp)', l => l.length), await overflow()].join(' | ');
  ok(/parts bin \| 109 \| /.test(out.parts), 'parts page ' + out.parts);
  out.partsCols = await p.$$eval('.mx thead th', l => l.length) + ' ' + await p.$$eval('.mx tr.grp', l => l.map(r => r.textContent.trim()).join('/'));
  ok(out.partsCols === '21 Storing bytes/Copying and agreeing/Moving requests/Finding things/Computing at scale/Securing data and access/Watching systems run', 'parts columns ' + out.partsCols);
  // each row has exactly one opening dot, and the matrix scrolls inside its own box, not the page
  out.partsDots = await p.$$eval('.mx tbody tr:not(.grp)', l => l.filter(r => r.querySelectorAll('.dot.o').length !== 1).length);
  ok(out.partsDots === 0, 'rows without exactly one opening ' + out.partsDots);
  out.partsWrap = await p.$eval('.mx-wrap', w => [w.scrollWidth > w.clientWidth, Math.round(w.getBoundingClientRect().right) <= innerWidth].join(' '));
  ok((await overflow()) <= 0, 'parts overflow');
  await hash('#contents-parts');
  out.oldLink = await p.$eval('#view h1', e => e.textContent);
  ok(out.oldLink === 'The parts bin', 'old link ' + out.oldLink);
  // a block link from the parts bin opens its lesson
  const blk = await p.$eval('.mx th.b a', a => a.getAttribute('href'));
  await tap('.mx th.b a');
  await p.waitForTimeout(700);
  out.blockLink = blk + ' -> ' + await shown();
  await hash('#contents-how');
  out.howScroll = await p.$eval('#contents-how', e => Math.round(e.getBoundingClientRect().top));

  // a stored value that is not ours is ignored, not trusted
  await p.evaluate(() => localStorage.setItem('every-box-opens:progress', JSON.stringify({ dropbox: { last: '"><img src=x onerror=alert(1)>', n: 'x', done: [1, 'dropbox-plan', '<b>'] } })));
  await p.reload({ waitUntil: 'networkidle' });
  await p.waitForTimeout(400);
  out.badStore = await txt('#cover .go a.primary') + ' -> ' + await p.$eval('#cover .go a.primary', a => a.getAttribute('href'));
  ok(out.badStore === 'Start with Dropbox -> #dropbox', 'bad store: ' + out.badStore);
  await p.evaluate(() => localStorage.setItem('every-box-opens:progress', '{not json'));
  await p.reload({ waitUntil: 'networkidle' });
  await p.waitForTimeout(400);
  out.junkStore = await txt('#cover .go a.primary');

  out.fails = fails;
  out.errs = errs;
  console.log(JSON.stringify(out, null, 1));
  await b.close();
})();
