/* Every Box Opens: the drawing kit, responsive figures, steppers and the router.
   Plain scripts with no build step, so the published files are the source. */
(() => {
'use strict';
const Book = window.Book = window.Book || {};
const NS = 'http://www.w3.org/2000/svg';

/* ---------- small utilities ---------- */
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const r1 = v => Math.round(v * 10) / 10;
const reduced = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
const fmt = (n, d = 0) => Number.isFinite(n)
  ? n.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d }) : '–';
// 9711423 -> "9.7 MB" (decimal units, as storage vendors and Dropbox's docs use)
const bytes = n => {
  const u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB', 'EB', 'ZB'];
  let i = 0;
  while (n >= 1000 && i < u.length - 1) { n /= 1000; i++; }
  return (i === 0 || n >= 100 ? fmt(n, 0) : fmt(n, 1)) + ' ' + u[i];
};
// 1234567 -> "1.2M"
const short = n => {
  const a = Math.abs(n);
  if (a >= 1e9) return fmt(n / 1e9, a >= 1e10 ? 0 : 1) + 'B';
  if (a >= 1e6) return fmt(n / 1e6, a >= 1e7 ? 0 : 1) + 'M';
  if (a >= 1e4) return fmt(n / 1e3, 0) + 'K';
  return fmt(n, a < 10 && a % 1 ? 1 : 0);
};
// mulberry32: small seeded PRNG so drawings look the same on every visit
const rng = seed => {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/* ---------- SHA-256, synchronous, for the real hashes shown in figures ---------- */
const K256 = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
const utf8 = s => new TextEncoder().encode(s);
function sha256(input) {
  const bytesIn = typeof input === 'string' ? utf8(input) : input;
  const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const l = bytesIn.length, n = ((l + 9 + 63) >> 6) << 6;
  const m = new Uint8Array(n);
  m.set(bytesIn); m[l] = 0x80;
  const dv = new DataView(m.buffer);
  dv.setUint32(n - 4, (l * 8) >>> 0);
  dv.setUint32(n - 8, Math.floor(l / 0x20000000));
  const w = new Uint32Array(64);
  for (let i = 0; i < n; i += 64) {
    for (let t = 0; t < 16; t++) w[t] = dv.getUint32(i + t * 4);
    for (let t = 16; t < 64; t++) {
      const x = w[t - 15], y = w[t - 2];
      const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
      const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
      w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
    }
    let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], hh = H[7];
    for (let t = 0; t < 64; t++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + K256[t] + w[t]) | 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const mj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + mj) | 0;
      hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += hh;
  }
  return Array.from(H, x => x.toString(16).padStart(8, '0')).join('');
}

/* ---------- SVG as strings ---------- */
const at = o => {
  let s = '';
  for (const k in o) {
    const v = o[k];
    if (v === undefined || v === null || v === false) continue;
    s += ` ${k}="${typeof v === 'number' ? r1(v) : esc(v)}"`;
  }
  return s;
};
const P = pts => pts.map(p => r1(p[0]) + ',' + r1(p[1])).join(' ');
const S = {
  g: (a, inner) => `<g${at(a || {})}>${inner}</g>`,
  rect: (x, y, w, h, a = {}) => `<rect${at({ x, y, width: Math.max(0, w), height: Math.max(0, h), ...a })}/>`,
  circle: (cx, cy, r, a = {}) => `<circle${at({ cx, cy, r, ...a })}/>`,
  line: (x1, y1, x2, y2, a = {}) => `<line${at({ x1, y1, x2, y2, ...a })}/>`,
  path: (d, a = {}) => `<path${at({ d, ...a })}/>`,
  poly: (pts, a = {}) => `<polyline${at({ points: P(pts), ...a })}/>`,
  polygon: (pts, a = {}) => `<polygon${at({ points: P(pts), ...a })}/>`,
  text: (x, y, t, a = {}) => `<text${at({ x, y, ...a })}>${esc(t)}</text>`,
  lines: (x, y, arr, lh, a = {}) =>
    `<text${at({ x, y, ...a })}>${arr.map((t, i) => `<tspan${at({ x, dy: i ? lh : 0 })}>${esc(t)}</tspan>`).join('')}</text>`,
};
// arrowhead: tip at (x, y), pointing along angle ang
const head = (x, y, ang, size = 9) => {
  const a1 = ang + Math.PI * 0.86, a2 = ang - Math.PI * 0.86;
  return [[x, y], [x + size * Math.cos(a1), y + size * Math.sin(a1)], [x + size * Math.cos(a2), y + size * Math.sin(a2)]];
};
// straight or bent (quadratic) route between two boxes {x, y, w, h} (centres), clipped at their edges
const qpt = (p0, c, p2, t) => [
  (1 - t) * (1 - t) * p0[0] + 2 * (1 - t) * t * c[0] + t * t * p2[0],
  (1 - t) * (1 - t) * p0[1] + 2 * (1 - t) * t * c[1] + t * t * p2[1]];
const inBox = (p, b, pad) => Math.abs(p[0] - b.x) <= b.w / 2 + pad && Math.abs(p[1] - b.y) <= b.h / 2 + pad;
function route(b0, b2, bend, pad = 5) {
  const p0 = [b0.x, b0.y], p2 = [b2.x, b2.y];
  const c = bend || [(p0[0] + p2[0]) / 2, (p0[1] + p2[1]) / 2];
  const f = t => qpt(p0, c, p2, t);
  let lo = 0, hi = 1;
  for (let k = 0; k < 22; k++) { const m = (lo + hi) / 2; if (inBox(f(m), b0, pad)) lo = m; else hi = m; }
  const t0 = hi;
  lo = t0; hi = 1;
  for (let k = 0; k < 22; k++) { const m = (lo + hi) / 2; if (inBox(f(m), b2, pad)) hi = m; else lo = m; }
  const t1 = lo;
  const N = bend ? 28 : 2, pts = [];
  for (let i = 0; i <= N; i++) pts.push(f(t0 + (t1 - t0) * i / N));
  const a = pts[pts.length - 2], z = pts[pts.length - 1];
  return { pts, mid: f((t0 + t1) / 2), ang: Math.atan2(z[1] - a[1], z[0] - a[0]),
    ang0: Math.atan2(pts[1][1] - pts[0][1], pts[1][0] - pts[0][0]) };
}

/* ---------- pictograms, drawn in an s-by-s box centred on (x, y) ---------- */
const icon = {
  laptop: (x, y, s, c = 'ic') =>
    S.rect(x - 0.4 * s, y - 0.36 * s, 0.8 * s, 0.54 * s, { rx: 0.05 * s, class: c }) +
    S.path(`M${r1(x - 0.5 * s)} ${r1(y + 0.3 * s)}H${r1(x + 0.5 * s)}L${r1(x + 0.42 * s)} ${r1(y + 0.2 * s)}H${r1(x - 0.42 * s)}Z`, { class: c }),
  phone: (x, y, s, c = 'ic') =>
    S.rect(x - 0.24 * s, y - 0.44 * s, 0.48 * s, 0.88 * s, { rx: 0.08 * s, class: c }) +
    S.line(x - 0.07 * s, y + 0.34 * s, x + 0.07 * s, y + 0.34 * s, { class: c }),
  server: (x, y, s, c = 'ic') => [-0.42, -0.12, 0.18].map(o =>
    S.rect(x - 0.42 * s, y + o * s, 0.84 * s, 0.24 * s, { rx: 0.04 * s, class: c }) +
    S.circle(x + 0.28 * s, y + (o + 0.12) * s, 0.035 * s, { class: c })).join(''),
  db: (x, y, s, c = 'ic') => {
    const rx = 0.4 * s, ry = 0.12 * s, t = y - 0.34 * s, b = y + 0.34 * s;
    return S.path(`M${r1(x - rx)} ${r1(t)}V${r1(b)}A${r1(rx)} ${r1(ry)} 0 0 0 ${r1(x + rx)} ${r1(b)}V${r1(t)}`, { class: c }) +
      `<ellipse${at({ cx: x, cy: t, rx, ry, class: c })}/>` +
      S.path(`M${r1(x - rx)} ${r1(y)}A${r1(rx)} ${r1(ry)} 0 0 0 ${r1(x + rx)} ${r1(y)}`, { class: c });
  },
  disks: (x, y, s, c = 'ic') => {
    let o = S.rect(x - 0.46 * s, y - 0.4 * s, 0.92 * s, 0.8 * s, { rx: 0.05 * s, class: c });
    for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++)
      o += S.circle(x + (i - 1) * 0.28 * s, y + (j - 0.5) * 0.36 * s, 0.11 * s, { class: c });
    return o;
  },
  bell: (x, y, s, c = 'ic') =>
    S.rect(x - 0.44 * s, y - 0.32 * s, 0.5 * s, 0.64 * s, { rx: 0.05 * s, class: c }) +
    S.path(`M${r1(x + 0.16 * s)} ${r1(y - 0.16 * s)}A${r1(0.2 * s)} ${r1(0.2 * s)} 0 0 1 ${r1(x + 0.16 * s)} ${r1(y + 0.16 * s)}`, { class: c }) +
    S.path(`M${r1(x + 0.28 * s)} ${r1(y - 0.3 * s)}A${r1(0.36 * s)} ${r1(0.36 * s)} 0 0 1 ${r1(x + 0.28 * s)} ${r1(y + 0.3 * s)}`, { class: c }),
  file: (x, y, s, c = 'ic') =>
    S.path(`M${r1(x - 0.3 * s)} ${r1(y - 0.42 * s)}H${r1(x + 0.12 * s)}L${r1(x + 0.3 * s)} ${r1(y - 0.24 * s)}V${r1(y + 0.42 * s)}H${r1(x - 0.3 * s)}Z`, { class: c }),
  trash: (x, y, s, c = 'ic') =>
    S.line(x - 0.4 * s, y - 0.28 * s, x + 0.4 * s, y - 0.28 * s, { class: c }) +
    S.path(`M${r1(x - 0.12 * s)} ${r1(y - 0.28 * s)}V${r1(y - 0.42 * s)}H${r1(x + 0.12 * s)}V${r1(y - 0.28 * s)}`, { class: c }) +
    S.path(`M${r1(x - 0.3 * s)} ${r1(y - 0.28 * s)}L${r1(x - 0.23 * s)} ${r1(y + 0.42 * s)}H${r1(x + 0.23 * s)}L${r1(x + 0.3 * s)} ${r1(y - 0.28 * s)}`, { class: c }) +
    S.line(x, y - 0.14 * s, x, y + 0.28 * s, { class: c }),
};

/* ---------- text width (falls back to an estimate until fonts load) ---------- */
const cv = document.createElement('canvas').getContext('2d');
const tw = (t, size = 14, mono = false, weight = 400) => {
  if (!cv) return String(t).length * size * (mono ? 0.6 : 0.52);
  cv.font = `${weight} ${size}px ${mono ? '"IBM Plex Mono", monospace' : 'Literata, Georgia, serif'}`;
  return cv.measureText(String(t)).width;
};

/* ---------- view lifecycle ---------- */
const live = new Set();
const figs = new Set();
const onLeave = fn => live.add(fn);
const leaveAll = () => { for (const fn of live) { try { fn(); } catch (e) { /* ignore */ } } live.clear(); figs.clear(); };

// A drawing that fills its host at real pixel size and redraws when the host resizes.
function fig(host, draw, opt = {}) {
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('role', 'img');
  if (opt.label) s.setAttribute('aria-label', opt.label);
  host.classList.add('fig');
  host.appendChild(s);
  let W = 0, H = 0, raf = 0;
  const run = () => {
    raf = 0;
    const w = host.clientWidth;
    if (w < 40) return;
    if (opt.height) {
      const want = Math.round(opt.height(w));
      if (Math.abs(host.offsetHeight - want) > 1) host.style.height = want + 'px';
    }
    W = host.clientWidth; H = host.clientHeight;
    s.setAttribute('viewBox', `0 0 ${W} ${H}`);
    s.setAttribute('width', W); s.setAttribute('height', H);
    draw(s, W, H);
  };
  const ro = new ResizeObserver(() => { if (!raf) raf = requestAnimationFrame(run); });
  ro.observe(host);
  figs.add(run);
  onLeave(() => { ro.disconnect(); if (raf) cancelAnimationFrame(raf); });
  run();
  return { svg: s, redraw: run, size: () => [W, H] };
}

// Back / Play / Next controls with a caption for each step.
function stepper(host, steps, onStep, opt = {}) {
  host.classList.add('steps');
  host.innerHTML =
    '<div class="ctl">' +
    '<button type="button" class="btn" data-a="prev">Back</button>' +
    '<button type="button" class="btn primary" data-a="play">Play</button>' +
    '<button type="button" class="btn" data-a="next">Next</button>' +
    '<span class="count"></span></div>' +
    '<p class="cap" aria-live="polite"></p>';
  let list = steps, i = 0, timer = 0;
  const q = sel => host.querySelector(sel);
  const play = q('[data-a=play]');
  const show = () => {
    q('.count').textContent = `Step ${i + 1} of ${list.length}`;
    q('.cap').innerHTML = list[i].cap || '';
    q('[data-a=prev]').disabled = i === 0;
    q('[data-a=next]').disabled = i === list.length - 1;
    onStep(i, list[i]);
  };
  const stop = () => { if (timer) clearInterval(timer); timer = 0; play.textContent = 'Play'; };
  const go = j => { i = clamp(j, 0, list.length - 1); show(); };
  host.addEventListener('click', e => {
    const b = e.target.closest('button[data-a]');
    if (!b) return;
    const a = b.dataset.a;
    if (a === 'prev') { stop(); go(i - 1); }
    else if (a === 'next') { stop(); go(i + 1); }
    else if (timer) stop();
    else {
      if (i >= list.length - 1) go(0);
      play.textContent = 'Pause';
      timer = setInterval(() => { if (i >= list.length - 1) { stop(); return; } go(i + 1); }, opt.ms || 2800);
    }
  });
  host.addEventListener('keydown', e => {
    if (e.key === 'ArrowRight') { stop(); go(i + 1); e.preventDefault(); }
    if (e.key === 'ArrowLeft') { stop(); go(i - 1); e.preventDefault(); }
  });
  onLeave(stop);
  show();
  return {
    go, stop, get i() { return i; },
    reset(newSteps) { stop(); list = newSteps; i = 0; show(); },
  };
}

// Move a token along a polyline drawn in svg. Redrawing the svg removes it.
function token(svg, pts, cls = 'tok', ms = 750, r = 6) {
  if (!pts || pts.length < 2) return;
  const c = document.createElementNS(NS, 'circle');
  c.setAttribute('r', r); c.setAttribute('class', cls);
  svg.appendChild(c);
  const L = [0];
  for (let k = 1; k < pts.length; k++) L.push(L[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]));
  const total = L[L.length - 1] || 1;
  const place = d => {
    let k = 1;
    while (k < L.length - 1 && L[k] < d) k++;
    const f = (d - L[k - 1]) / ((L[k] - L[k - 1]) || 1);
    c.setAttribute('cx', r1(pts[k - 1][0] + (pts[k][0] - pts[k - 1][0]) * f));
    c.setAttribute('cy', r1(pts[k - 1][1] + (pts[k][1] - pts[k - 1][1]) * f));
  };
  if (reduced()) { place(total); return; }
  const t0 = performance.now();
  const tick = now => {
    if (!c.isConnected) return;
    const f = Math.min(1, (now - t0) / ms);
    const e = f < 0.5 ? 2 * f * f : 1 - ((-2 * f + 2) ** 2) / 2;
    place(e * total);
    if (f < 1) requestAnimationFrame(tick);
  };
  place(0);
  requestAnimationFrame(tick);
}

// A detail callout like the ones on architectural drawings: plate number over sheet number.
const bubble = (x, y, top, bottom, href, r = 17) =>
  `<a href="#${esc(href)}" class="bub" aria-label="Open detail ${esc(top)}">` +
  S.circle(x, y, r) + S.line(x - r, y, x + r, y) +
  S.text(x, y - r * 0.22, top, { 'text-anchor': 'middle' }) +
  S.text(x, y + r * 0.78, bottom, { 'text-anchor': 'middle' }) + '</a>';

/* ---------- router ---------- */
Book.toc = Book.toc || [];
Book.reg = Book.reg || {};
let current = null, waiting = null;

Book.register = ch => {
  Book.reg[ch.id] = ch;
  if (waiting === ch.id) { waiting = null; current = null; navigate(); }
};

function parseHash() {
  let h = '';
  try { h = decodeURIComponent((location.hash || '').slice(1)); } catch (e) { h = ''; }
  const ids = Book.toc.map(c => c.id);
  const id = ids.find(i => h === i || h.startsWith(i + '-'));
  if (!id) return { id: 'contents', anchor: h && h !== 'contents' ? h : null };
  return { id, anchor: h !== id ? h : null };
}

function renderTop(id) {
  const top = document.getElementById('top');
  if (!top) return;
  const ready = Book.toc.filter(c => c.ready);
  const k = ready.findIndex(c => c.id === id);
  const ch = Book.reg[id];
  let pager = '';
  if (k >= 0) {
    const prev = ready[k - 1], next = ready[k + 1];
    pager = '<nav class="pager" aria-label="Sheets">' +
      `<a href="#contents">Contents</a>` +
      (prev ? `<a href="#${prev.id}">Sheet ${prev.n}</a>` : '') +
      (next ? `<a href="#${next.id}">Sheet ${next.n}</a>` : '') + '</nav>';
  }
  const secs = ch && ch.sections ? '<nav class="secs" aria-label="On this sheet">' +
    ch.sections.map(s => `<a href="#${esc(s.id)}">${esc(s.label)}</a>`).join('') + '</nav>' : '';
  top.className = 'top' + (secs ? ' has-secs' : '');
  top.innerHTML =
    '<div class="bar"><a class="mark" href="#contents">' +
    '<svg viewBox="0 0 28 28" aria-hidden="true"><rect x="3.5" y="8.5" width="17" height="15" rx="1.5"/>' +
    '<path d="M3.5 8.5 9 3.5h16l-4.5 5M20.5 8.5 25 3.5v15l-4.5 5"/></svg>' +
    '<span>Every Box Opens</span></a>' + pager + '</div>' + secs;
}

function scrollToId(anchor) {
  if (!anchor) return;
  const el = document.getElementById(anchor);
  if (el) el.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' });
}

function load(entry) {
  waiting = entry.id;
  const view = document.getElementById('view');
  view.innerHTML = '<p class="band loading">Unrolling sheet ' + entry.n + '…</p>';
  if (document.querySelector(`script[data-ch="${entry.id}"]`)) return;
  const sc = document.createElement('script');
  sc.src = entry.file;
  sc.dataset.ch = entry.id;
  sc.onerror = () => { view.innerHTML = '<p class="band loading">This sheet could not be loaded. Reload the page to try again.</p>'; };
  document.body.appendChild(sc);
}

function navigate() {
  const { id, anchor } = parseHash();
  if (id === current) { scrollToId(anchor); return; }
  const target = id === 'contents' ? Book.contents : Book.reg[id];
  if (!target) {
    const entry = Book.toc.find(c => c.id === id);
    if (entry && entry.ready && entry.file) load(entry);
    return;
  }
  leaveAll();
  current = id;
  renderTop(id);
  const view = document.getElementById('view');
  view.innerHTML = '';
  target.mount(view, Book.lib);
  if (anchor) requestAnimationFrame(() => scrollToId(anchor));
  else window.scrollTo(0, 0);
}

Book.start = () => {
  window.addEventListener('hashchange', navigate);
  navigate();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { for (const f of figs) f(); });
};

Book.lib = { NS, esc, clamp, r1, fmt, bytes, short, rng, sha256, utf8, S, at, head, route, icon, tw, fig, stepper,
  token, bubble, onLeave, reduced };
})();
