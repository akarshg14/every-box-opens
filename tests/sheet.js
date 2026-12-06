// node sheet.js <system-id> [devices]   e.g. ROOT=/path/to/site PORT=8950 node sheet.js crawler s320,i13,land,d1280
// One test for any written system. It walks every lesson on phones (touch) and desktops and reports:
//   HARD (must be zero): page errors, sideways scroll, SVG text outside its figure or overlapping other text,
//     text under 13 px, controls under 40 px tall, content clipped off screen, a target whose visible box another
//     target takes, a missing next-lesson card, and the sheet's wiring (lessons, block anchors, title block,
//     sources, next system).
//   REVIEW (keep few, and justify each in the report): touch targets under 44 px, targets closer than 8 px.
// Every stepper is stepped to its end, every button tapped, every slider set to its ends and middle, and the
// figures are audited again after each change, so labels that only collide in some state are caught.
// A lesson read in beats is walked beat by beat with the panel's Next, each beat audited as it shows, and
// the controls driven only on the beats that hand them to the reader ("Try it").
const { chromium } = require('playwright');
const path = require('path');
const { auditInPage } = require('./audit');
const PORT = +process.env.PORT || 8950;
require('./serve')(PORT);
const DEV = {
  s320: { w: 320, h: 640, touch: true }, i13: { w: 390, h: 844, touch: true }, a360: { w: 360, h: 740, touch: true },
  land: { w: 844, h: 390, touch: true }, landv: { w: 750, h: 342, touch: true },
  d720: { w: 720, h: 900, touch: false }, d1280: { w: 1280, h: 900, touch: false },
};
const sys = process.argv[2];
const keys = (process.argv[3] || 's320,i13,land,landv,d720,d1280').split(',');
if (!sys) { console.error('usage: node sheet.js <system-id> [devices]'); process.exit(2); }

// figure-only audit, cheap enough to run after every step
function figAudit() {
  const sec = [...document.querySelectorAll('#view > section')].find(s => !s.hidden), out = [];
  for (const svg of sec.querySelectorAll('svg')) {
    const host = svg.parentElement, id = host.id || host.className, R = svg.getBoundingClientRect();
    if (R.width < 10 || R.height < 4) continue;
    const boxes = [...svg.querySelectorAll('text')].filter(t => t.textContent.trim() && getComputedStyle(t).display !== 'none')
      .map(t => ({ t, r: t.getBoundingClientRect(), s: t.textContent.trim().slice(0, 30) }));
    for (const x of boxes) {
      if (x.r.left < R.left - 1.5 || x.r.right > R.right + 1.5 || x.r.top < R.top - 6 || x.r.bottom > R.bottom + 6) out.push(`outside ${id}: "${x.s}"`);
      if (parseFloat(getComputedStyle(x.t).fontSize) < 13) out.push(`small ${id}: "${x.s}"`);
    }
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const bi = boxes[i].t.closest('.bub'); if (bi && bi === boxes[j].t.closest('.bub')) continue;
      const a = boxes[i].r, c = boxes[j].r, ox = Math.min(a.right, c.right) - Math.max(a.left, c.left), oy = Math.min(a.bottom, c.bottom) - Math.max(a.top, c.top);
      if (ox > 2 && oy > 3) out.push(`overlap ${id}: "${boxes[i].s}" x "${boxes[j].s}"`);
    }
  }
  return out;
}

(async () => {
  const b = await chromium.launch();
  const report = { sys, hard: [], review: [], devices: {} };
  const hard = (d, m) => report.hard.push(`[${d}] ${m}`), review = (d, m) => report.review.push(`[${d}] ${m}`);
  let wired = false;
  for (const key of keys) {
    const d = DEV[key]; if (!d) { hard(key, 'unknown device'); continue; }
    const ctx = await b.newContext({ viewport: { width: d.w, height: d.h }, isMobile: d.touch, hasTouch: d.touch, deviceScaleFactor: 1, serviceWorkers: 'block', reducedMotion: 'reduce' });
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', e => errs.push('pageerror: ' + e.message));
    p.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/Service Worker registration blocked/.test(m.text())) errs.push(m.type() + ': ' + m.text()); });
    await p.goto(`http://127.0.0.1:${PORT}/index.html#${sys}`, { waitUntil: 'networkidle' });
    await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(600);
    const info = await p.evaluate(sys => {
      const ch = Book.reg[sys], c = Book.toc.find(x => x.id === sys);
      if (!ch || !c) return null;
      const ids = ch.sections.map(s => s.id);
      return { ids, labels: ch.sections.map(s => s.label), c: { n: c.n, ready: c.ready, file: c.file, lessons: c.lessons, minutes: c.minutes, at: c.at, opens: c.opens }, total: Book.toc.length,
        parts: (ch.parts || []).flatMap(x => x[1]) };
    }, sys);
    if (!info) { hard(key, `system ${sys} did not register (is it ready in contents.js, with its file?)`); await ctx.close(); continue; }
    if (!wired) {
      wired = true;
      const { ids, c } = info;
      if (ids[0] !== sys + '-plan') hard('wiring', `first lesson should be ${sys}-plan, is ${ids[0]}`);
      if (c.lessons !== ids.length - 1) hard('wiring', `toc lessons ${c.lessons} but the sheet has ${ids.length - 1} lessons after the overview`);
      if (!(c.minutes > 0)) hard('wiring', 'toc minutes missing');
      for (const id of ids) if (!id.startsWith(sys + '-')) hard('wiring', `lesson id ${id} must start with ${sys}-`);
      for (const id of ids) if (!info.parts.includes(id)) hard('wiring', `lesson ${id} is in no part`);
      for (const b of c.opens) {
        const a = c.at && c.at[b];
        if (!a) hard('wiring', `toc.at has no lesson for opened block ${b}`);
        else if (!ids.some(id => a === id || a.startsWith(id + '-'))) hard('wiring', `toc.at[${b}] = ${a} is not a lesson anchor`);
      }
      const wiring = await p.evaluate(({ sys, ids, n, total }) => {
        const plan = document.getElementById(ids[0]), last = document.getElementById(ids[ids.length - 1]);
        return {
          tblock: !!plan && ([...plan.querySelectorAll('.tblock dd')].some(dd => dd.textContent.trim() === `${n} of ${total}`) ||
            [...plan.querySelectorAll('.intro .kick')].some(k => k.textContent.includes(`System ${n} of ${total}`))),
          sources: last ? last.querySelectorAll('.src a[href^="http"], a[href^="http"]').length : 0,
          next: !!(last && last.querySelector('.next-sheet')) || n === total,
          title: document.title,
        };
      }, { sys, ids, n: c.n, total: info.total });
      if (!wiring.tblock) hard('wiring', `overview has no title block saying "System ${c.n} of ${info.total}" (use \${Book.toc.length})`);
      if (wiring.sources < 8) hard('wiring', `last lesson cites only ${wiring.sources} sources (links to papers, posts, docs)`);
      if (!wiring.next) hard('wiring', 'last lesson has no next-system box (Book.nextSheet)');
    }
    const dev = report.devices[key] = { lessons: {} };
    for (let k = 0; k < info.ids.length; k++) {
      const id = info.ids[k];
      await p.evaluate(h => { location.hash = '#' + h; }, id); await p.waitForTimeout(450);
      const shown = await p.$$eval('#view > section', l => l.filter(x => !x.hidden).map(x => x.id).join(','));
      if (shown !== id) { hard(key, `${id}: shows ${shown}`); continue; }
      const a = await p.evaluate(auditInPage, { vw: d.w });
      const tag = `${key} ${id}`;
      for (const f of ['outside', 'overlap', 'small', 'lowCtl', 'clipped', 'steal']) for (const m of a[f]) hard(key, `${id} ${f}: ${m}`);
      if (a.pageOverflow > 0) hard(key, `${id} page scrolls sideways by ${a.pageOverflow}px`);
      if (d.touch) { for (const m of a.targets) review(key, `${id} target: ${m}`); for (const m of a.close) review(key, `${id} close: ${m}`); }
      for (const m of a.inputs) if (!/font 16px|font 1[6-9]|font 2/.test(m)) hard(key, `${id} input under 16px (iOS zooms): ${m}`);
      if (k < info.ids.length - 1 && !(await p.$('#lesson-end a.next-card'))) hard(key, `${id}: no next-lesson card`);
      // drive the lesson: steppers to the end, every other button once, sliders to both ends and the middle
      const seen = new Set(), note = list => { for (const m of list) if (!seen.has(m)) { seen.add(m); hard(key, `${id} after interaction: ${m}`); } };
      const nb = await p.evaluate(id => { const s = document.getElementById(id); return s && s._beats ? s._beats.length : 0; }, id);
      if (nb) {
        const said = new Set(), once = (fn, m) => { if (!said.has(m)) { said.add(m); fn(key, m); } };
        let tries = 0, counts = { steppers: 0, buttons: 0, sliders: 0 };
        for (let i = 1; i < nb; i++) {
          await p.click('#bpanel [data-b=next]'); await p.waitForTimeout(160);
          const st = await p.evaluate(id => { const s = document.getElementById(id); return { hidden: s.hidden, bi: s._bi, kind: (s._beats[s._bi] || {}).kind || '', it: (s._beats[s._bi] || {}).it }; }, id);
          if (st.hidden || st.bi !== i) { hard(key, `${id}: Next went to beat ${st.bi}, not ${i}`); break; }
          const bt = `${id} beat ${i + 1} [${st.it}]`, a = await p.evaluate(auditInPage, { vw: d.w });
          for (const f of ['outside', 'overlap', 'small', 'lowCtl', 'clipped', 'steal']) for (const m of a[f]) once(hard, `${id} ${f}: ${m}`);
          if (a.pageOverflow > 0) once(hard, `${bt} page scrolls sideways by ${a.pageOverflow}px`);
          if (d.touch) { for (const m of a.targets) once(review, `${id} target: ${m}`); for (const m of a.close) once(review, `${id} close: ${m}`); }
          for (const m of a.inputs) if (!/font 16px|font 1[6-9]|font 2/.test(m)) once(hard, `${id} input under 16px (iOS zooms): ${m}`);
          if (st.kind !== 'try') continue;
          tries++;
          const item = `#${id} [data-it]:not([hidden])`;
          for (const nx of await p.$$(`${item} .steps [data-a=next]`)) {
            if (!(await nx.evaluate(e => !!e.offsetParent))) continue;
            counts.steppers++;
            for (let s = 0; s < 40 && !(await nx.evaluate(e => e.disabled)); s++) { await nx.evaluate(e => e.click()); await p.waitForTimeout(40); note(await p.evaluate(figAudit)); }
          }
          for (const bn of await p.$$(`${item} button:not([data-a]):not([data-outline])`)) {
            if (!(await bn.evaluate(e => !!e.offsetParent && !e.disabled))) continue;
            counts.buttons++;
            await bn.evaluate(e => e.click()); await p.waitForTimeout(40); note(await p.evaluate(figAudit));
          }
          for (const r of await p.$$(`${item} input[type=range]`)) {
            if (!(await r.evaluate(e => !!e.offsetParent))) continue;
            counts.sliders++;
            for (const f of [0, 0.5, 1]) {
              await r.evaluate((e, f) => { const lo = +e.min || 0, hi = +e.max || 100; e.value = String(lo + (hi - lo) * f); e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, f);
              await p.waitForTimeout(40); note(await p.evaluate(figAudit));
            }
          }
        }
        const after = await p.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth);
        if (after > 0) hard(key, `${id} page scrolls sideways by ${after}px after interaction`);
        dev.lessons[id] = { beats: nb, tries, ...counts, targets: d.touch ? a.targets.length : 0, close: d.touch ? a.close.length : 0 };
        continue;
      }
      const steppers = await p.$$(`#${id} .steps [data-a=next]`);
      for (const nb of steppers) {
        for (let s = 0; s < 40; s++) {
          if (await nb.evaluate(e => e.disabled)) break;
          await nb.evaluate(e => e.click()); await p.waitForTimeout(40);
          note(await p.evaluate(figAudit));
        }
      }
      const buttons = await p.$$(`#${id} button:not([data-a]):not([data-outline])`);
      for (const bt of buttons) {
        if (!(await bt.evaluate(e => !!e.offsetParent && !e.disabled))) continue;
        await bt.evaluate(e => e.click()); await p.waitForTimeout(40);
        note(await p.evaluate(figAudit));
      }
      const ranges = await p.$$(`#${id} input[type=range]`);
      for (const r of ranges) for (const f of [0, 0.5, 1]) {
        await r.evaluate((e, f) => { const lo = +e.min || 0, hi = +e.max || 100; e.value = String(lo + (hi - lo) * f); e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, f);
        await p.waitForTimeout(40); note(await p.evaluate(figAudit));
      }
      const after = await p.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth);
      if (after > 0) hard(key, `${id} page scrolls sideways by ${after}px after interaction`);
      dev.lessons[id] = { steppers: steppers.length, buttons: buttons.length, sliders: ranges.length, targets: d.touch ? a.targets.length : 0, close: d.touch ? a.close.length : 0 };
    }
    for (const e of errs) hard(key, e);
    await ctx.close();
  }
  await b.close();
  report.summary = `${sys}: ${report.hard.length} hard, ${report.review.length} to review`;
  console.log(JSON.stringify(report, null, 1));
  process.exitCode = report.hard.length ? 1 : 0;
})();
