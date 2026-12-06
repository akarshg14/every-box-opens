// The in-page lesson audit sheet.js runs on every beat.
// Runs in the page. Audits the lesson that is showing.
function auditInPage(opts) {
  const vw = opts.vw, vh = innerHeight;
  const sec = [...document.querySelectorAll('#view > section')].find(s => !s.hidden);
  const res = { lesson: sec && sec.id, outside: [], overlap: [], small: [], lowCtl: [], clipped: [], targets: [], close: [], steal: [], inputs: [], sticky: [] };
  const name = el => {
    const t = (el.getAttribute('aria-label') || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 28);
    return `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${el.getAttribute('class') ? '.' + el.getAttribute('class').split(' ')[0] : ''}${el.dataset && Object.keys(el.dataset).length ? '[' + Object.entries(el.dataset).map(([k, v]) => k + '=' + v).join(',') + ']' : ''} "${t}"`;
  };
  // 1. the original desktop audit, restricted to the lesson on screen
  for (const svg of sec.querySelectorAll('svg')) {
    const host = svg.parentElement, id = host.id || host.className;
    const R = svg.getBoundingClientRect();
    if (R.width < 10) continue;
    const ts = [...svg.querySelectorAll('text')].filter(t => t.textContent.trim() && getComputedStyle(t).display !== 'none');
    const boxes = ts.map(t => ({ t, r: t.getBoundingClientRect(), s: t.textContent.trim() }));
    for (const x of boxes) {
      if (x.r.left < R.left - 1.5 || x.r.right > R.right + 1.5) res.outside.push(`${id}: "${x.s}" ${Math.round(x.r.left - R.left)}..${Math.round(x.r.right - R.left)} of ${Math.round(R.width)}`);
      // vertically, a text box includes the font's ascent above the capitals: allow 6 px of that
      if (x.r.top < R.top - 6 || x.r.bottom > R.bottom + 6) res.outside.push(`${id}: "${x.s}" y ${Math.round(x.r.top - R.top)}..${Math.round(x.r.bottom - R.top)} of ${Math.round(R.height)}`);
      const fs = parseFloat(getComputedStyle(x.t).fontSize);
      if (fs < 13) res.small.push(`${id}: "${x.s}" ${fs}px`);
    }
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      if (boxes[i].t.closest('.bub') && boxes[i].t.closest('.bub') === boxes[j].t.closest('.bub')) continue;
      const a = boxes[i].r, c = boxes[j].r;
      const ox = Math.min(a.right, c.right) - Math.max(a.left, c.left), oy = Math.min(a.bottom, c.bottom) - Math.max(a.top, c.top);
      if (ox > 2 && oy > 3) res.overlap.push(`${id}: "${boxes[i].s}" x "${boxes[j].s}" (${Math.round(ox)}x${Math.round(oy)})`);
    }
  }
  for (const el of sec.querySelectorAll('button, input, summary, select')) {
    const r = el.getBoundingClientRect();
    if (r.width && r.height < 39.5) res.lowCtl.push(`${name(el)} h=${Math.round(r.height)}`);
  }
  for (const el of sec.querySelectorAll('p, li, dd, dt, a, span, td, th, figcaption, summary, b, code, h3, pre, small, caption, label')) {
    if (!el.childNodes.length || ![...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) continue;
    const fs = parseFloat(getComputedStyle(el).fontSize);
    if (fs < 12.9 && el.getBoundingClientRect().width) res.small.push(`${el.tagName.toLowerCase()}.${el.className} "${el.textContent.trim().slice(0, 30)}" ${fs}px`);
  }
  // 2. page-level sideways scroll, and content cut off by body{overflow-x:clip} with no scroller of its own
  const de = document.documentElement;
  res.pageOverflow = Math.max(de.scrollWidth, document.body.scrollWidth) - vw;
  res.scale = visualViewport.scale;
  res.innerWidth = innerWidth;
  const scroller = el => { for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) { const o = getComputedStyle(a).overflowX; if (o !== 'visible') return a; } return null; };
  for (const el of sec.querySelectorAll('*')) {
    if (el.closest('svg') && el.tagName.toLowerCase() !== 'svg') continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    if (r.right > vw + 0.5 || r.left < -0.5) {
      const sc = scroller(el);
      if (!sc) res.clipped.push(`${name(el)} ${Math.round(r.left)}..${Math.round(r.right)} of ${vw}`);
    }
  }
  for (const sc of sec.querySelectorAll('*')) {
    const cs = getComputedStyle(sc);
    if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && sc.scrollWidth > sc.clientWidth + 1)
      res.scrolls = (res.scrolls || []).concat(`${name(sc)} ${sc.scrollWidth}>${sc.clientWidth}`);
  }
  // 3. touch targets: real hit area measured with elementFromPoint along the lines through the centre
  const SEL = 'a[href], button, input, select, textarea, summary, [role=button], [tabindex]:not([tabindex="-1"]), svg [data-c]';
  const all = [...sec.querySelectorAll(SEL)].filter(el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !el.disabled && getComputedStyle(el).visibility !== 'hidden'; });
  const owner = el => { for (let a = el; a; a = a.parentElement) if (all.includes(a)) return a; return null; };
  const inline = el => {
    if (el.tagName !== 'A' || el.closest('svg')) return false;
    const d = getComputedStyle(el).display;
    if (d !== 'inline') return false;
    const p = el.parentElement;
    return [...p.childNodes].some(n => n !== el && n.nodeType === 3 && n.textContent.trim());
  };
  const keep = [];
  for (const el of all) {
    const r = el.getBoundingClientRect();
    const isInline = inline(el);
    if (isInline) { res.inlineLinks = (res.inlineLinks || 0) + 1; continue; }
    el.scrollIntoView({ block: 'center', inline: 'center' });
    const r2 = el.getBoundingClientRect();
    const cx = r2.left + r2.width / 2, cy = r2.top + r2.height / 2;
    const hits = (x, y) => { const e = document.elementFromPoint(x, y); return e && owner(e) === el; };
    const atC = hits(cx, cy);
    let x0 = cx, x1 = cx, y0 = cy, y1 = cy;
    if (atC) {
      while (x0 > cx - 60 && hits(x0 - 1, cy)) x0--;
      while (x1 < cx + 60 && hits(x1 + 1, cy)) x1++;
      while (y0 > cy - 60 && hits(cx, y0 - 1)) y0--;
      while (y1 < cy + 60 && hits(cx, y1 + 1)) y1++;
    }
    const hw = atC ? x1 - x0 + 1 : 0, hh = atC ? y1 - y0 + 1 : 0;
    // who owns the visible box of this target? any point of it that hits another target is stolen
    let stolen = [];
    for (let fx = 0.15; fx < 0.9; fx += 0.175) for (let fy = 0.15; fy < 0.9; fy += 0.175) {
      const e = document.elementFromPoint(r2.left + r2.width * fx, r2.top + r2.height * fy), o = e && owner(e);
      if (o && o !== el && !el.contains(o) && !o.contains(el)) stolen.push(name(o));
    }
    if (stolen.length) res.steal.push(`${name(el)} visible box partly taken by ${[...new Set(stolen)].join(', ')}`);
    keep.push({ el, r: r2, hw, hh });
    const svgT = !!el.closest('svg');
    if (!atC) res.targets.push(`${name(el)} centre not tappable (covered by ${(() => { const e = document.elementFromPoint(cx, cy); return e ? name(e) : 'nothing'; })()})`);
    else if (hw < 43.5 || hh < 43.5) res.targets.push(`${name(el)} ${svgT ? 'svg ' : ''}box ${Math.round(r2.width)}x${Math.round(r2.height)} hit ${hw}x${hh}`);
  }
  window.scrollTo(0, 0);
  // spacing between visible boxes, document coordinates
  const doc = keep.map(k => { const r = k.el.getBoundingClientRect(); return { ...k, R: { l: r.left + scrollX, r: r.right + scrollX, t: r.top + scrollY, b: r.bottom + scrollY } }; });
  for (let i = 0; i < doc.length; i++) for (let j = i + 1; j < doc.length; j++) {
    const a = doc[i], b = doc[j];
    if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
    // a stuck stepper floats over its figure: its distance to things outside it depends on the scroll
    const sa = a.el.closest('.steps'), sb = b.el.closest('.steps');
    if (sa !== sb && ((sa && getComputedStyle(sa).position === 'sticky') || (sb && getComputedStyle(sb).position === 'sticky'))) continue;
    const dx = Math.max(0, b.R.l - a.R.r, a.R.l - b.R.r), dy = Math.max(0, b.R.t - a.R.b, a.R.t - b.R.b);
    const gap = Math.max(dx, dy);
    if (gap < 7.5) res.close.push(`${name(a.el)} <-> ${name(b.el)} gap ${gap.toFixed(1)}`);
  }
  // 4. text inputs must be 16px or iOS zooms on focus
  for (const el of sec.querySelectorAll('textarea, select, input:not([type=range]):not([type=checkbox]):not([type=radio]):not([type=button])')) {
    res.inputs.push(`${name(el)} font ${getComputedStyle(el).fontSize}`);
  }
  // 5. sticky steppers: how much of the screen they take
  const top = document.getElementById('top'), topH = top && getComputedStyle(top).position === 'sticky' ? top.offsetHeight : 0;
  res.topBar = Math.round(topH);
  for (const st of sec.querySelectorAll('.steps')) {
    const cs = getComputedStyle(st), f = st.closest('figure');
    const fh = f ? f.getBoundingClientRect().height : 0;
    const h = st.getBoundingClientRect().height;
    const fg = f && f.querySelector('.fig');
    res.sticky.push({ id: st.id, pos: cs.position, h: Math.round(h), figH: fg ? Math.round(fg.getBoundingClientRect().height) : 0, vh, free: Math.round(vh - topH - (cs.position === 'sticky' ? h : 0)) });
  }
  return res;
}

module.exports = { auditInPage };
