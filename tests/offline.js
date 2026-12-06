// node offline.js: the course as a phone app. It installs its service worker, keeps working with the
// network off, and picks up a newer version only when the reader reloads, never half way.
const { chromium, devices } = require('playwright');
const fs = require('fs'), os = require('os'), path = require('path'), { execSync } = require('child_process');
// a copy of the published files in a temporary folder, so the test can change one without touching the repository
const SRC = process.env.SRC || path.join(__dirname, '..'), COPY = fs.mkdtempSync(path.join(os.tmpdir(), 'every-box-opens-offline-'));
execSync(`rm -rf ${COPY} && mkdir -p ${COPY} && cd ${SRC} && cp -r index.html manifest.webmanifest sw.js css js fonts icons ${COPY}/`);
process.env.ROOT = COPY;
const PORT = +process.env.PORT || 8811;
require('./serve')(PORT);
(async () => {
  const b = await chromium.launch();
  const phone = { ...devices['iPhone 13'] }; delete phone.defaultBrowserType;
  const ctx = await b.newContext(phone);
  const p = await ctx.newPage();
  const errs = [], fails = [], out = {};
  p.on('pageerror', e => errs.push('pageerror: ' + e.message));
  p.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  const ok = (c, m) => { if (!c) fails.push(m); };
  const base = `http://127.0.0.1:${PORT}/`;
  const shown = () => p.$$eval('#view > section', l => l.filter(x => !x.hidden).map(x => x.id).join(','));

  await p.goto(base + 'index.html', { waitUntil: 'networkidle' });
  out.controlled = await p.evaluate(async () => {
    await navigator.serviceWorker.ready;
    for (let i = 0; i < 50 && !navigator.serviceWorker.controller; i++) await new Promise(r => setTimeout(r, 100));
    return !!navigator.serviceWorker.controller;
  });
  ok(out.controlled, 'service worker never took control');
  out.caches = await p.evaluate(async () => {
    const keys = await caches.keys(), set = keys.find(k => /\d$/.test(k));
    return { keys: keys.length, files: set ? (await (await caches.open(set)).keys()).length : 0 };
  });
  const listed = (fs.readFileSync(path.join(COPY, 'sw.js'), 'utf8').match(/const FILES = \[([\s\S]*?)\];/)[1].match(/'[^']+'/g) || []).length;
  ok(out.caches.files === listed, `files kept: ${JSON.stringify(out.caches)}, sw.js lists ${listed}`);
  out.manifest = await p.evaluate(async () => { const r = await fetch('manifest.webmanifest'); const j = await r.json(); return [j.display, j.start_url, j.icons.length].join(' '); });
  ok(out.manifest === 'standalone ./ 3', 'manifest ' + out.manifest);

  // network off: launch again and read three lessons
  await ctx.setOffline(true);
  await p.goto(base + 'index.html#dropbox-journal', { waitUntil: 'load' });
  await p.waitForTimeout(900);
  out.offlineShown = await shown();
  ok(out.offlineShown === 'dropbox-journal', 'offline lesson: ' + out.offlineShown);
  // read on through two lessons, beat by beat, with the panel's Next
  for (let i = 0; i < 2; i++) {
    const from = await shown();
    for (let g = 0; g < 80 && (await shown()) === from; g++) { await p.tap('#bpanel [data-b=next]'); await p.waitForTimeout(60); }
    await p.waitForTimeout(400);
  }
  out.offlineWalk = await shown();
  ok(out.offlineWalk === 'dropbox-store', 'offline walk: ' + out.offlineWalk);
  await p.tap('#bpanel [data-b=next]'); await p.waitForTimeout(500);
  out.offlineFig = await p.$eval('#dropbox-store [data-it]:not([hidden]) svg', s => s.childElementCount).catch(() => 0);
  ok(out.offlineFig > 10, 'offline figure not drawn: ' + out.offlineFig);
  out.fonts = await p.evaluate(async () => { await document.fonts.ready; return [document.fonts.check('600 16px Literata'), document.fonts.check('13px "IBM Plex Mono"')].join(' '); });
  ok(out.fonts === 'true true', 'fonts offline: ' + out.fonts);
  await p.goto(base + 'index.html#parts', { waitUntil: 'load' });
  await p.waitForTimeout(400);
  out.offlineParts = await p.$eval('#view h1', e => e.textContent);
  await ctx.setOffline(false);

  // publish a newer version: nothing changes under the reader until they reload
  fs.appendFileSync(path.join(COPY, 'js/core.js'), '\nwindow.__eboVersion = 2;\n');
  await p.goto(base + 'index.html#dropbox-plug', { waitUntil: 'load' });
  await p.waitForTimeout(500);
  await p.evaluate(() => navigator.serviceWorker.controller.postMessage('check-now'));
  await p.waitForSelector('#upd', { timeout: 8000 }).catch(() => {});
  out.toast = await p.$eval('#upd', e => e.innerText.replace(/\s+/g, ' ')).catch(() => null);
  ok(out.toast && /newer version/.test(out.toast), 'no update notice');
  out.stillOld = await p.evaluate(() => window.__eboVersion === undefined);
  ok(out.stillOld, 'new code ran before reload');
  out.toastBox = await p.$eval('#upd', e => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right), Math.round(r.bottom), innerWidth, innerHeight]; }).catch(() => null);
  // the notice keeps clear of the beat panel, so Next is never under it
  out.toastClear = await p.evaluate(() => { const t = document.getElementById('upd').getBoundingClientRect(), b = document.getElementById('bpanel').getBoundingClientRect();
    return t.bottom <= b.top + 1 || t.right <= b.left + 1 || t.left >= b.right - 1; }).catch(() => false);
  ok(out.toastClear && out.toastBox && out.toastBox[0] >= 0 && out.toastBox[1] <= out.toastBox[3], 'update notice covers the panel: ' + JSON.stringify(out.toastBox));
  await Promise.all([p.waitForNavigation({ waitUntil: 'load' }), p.tap('#upd [data-reload]')]);
  await p.waitForTimeout(600);
  out.afterReload = [await p.evaluate(() => window.__eboVersion), await shown()].join(' ');
  ok(out.afterReload === '2 dropbox-plug', 'after reload: ' + out.afterReload);
  // and the new version works offline too
  await ctx.setOffline(true);
  await p.reload({ waitUntil: 'load' });
  await p.waitForTimeout(600);
  out.offlineNew = [await p.evaluate(() => window.__eboVersion), await shown()].join(' ');
  ok(out.offlineNew === '2 dropbox-plug', 'offline after update: ' + out.offlineNew);
  out.cachesAfter = await p.evaluate(async () => (await caches.keys()).length);
  ok(out.cachesAfter === 2, 'old set not removed: ' + out.cachesAfter);

  out.fails = fails; out.errs = errs;
  console.log(JSON.stringify(out, null, 1));
  await b.close();
  fs.rmSync(COPY, { recursive: true, force: true });
  process.exitCode = fails.length || errs.length ? 1 : 0;
})();
