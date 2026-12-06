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
const pausers = new Set();   // stop anything playing when its lesson is put away
const onLeave = fn => live.add(fn);
const leaveAll = () => { for (const fn of live) { try { fn(); } catch (e) { /* ignore */ } } live.clear(); figs.clear(); pausers.clear(); };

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
  pausers.add(stop);
  show();
  // a lesson read in beats drives the stepper itself, through the API its host carries
  return host._st = {
    go, stop, get i() { return i; }, get steps() { return list; },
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

// A detail callout like the ones on architectural drawings: lesson number over system number.
// hit: the side of a transparent square inside the link, so a fingertip need not land on the circle;
// keep it clear of every other target in the drawing
const bubble = (x, y, top, bottom, href, r = 17, hit = 0) =>
  `<a href="#${esc(href)}" class="bub" aria-label="Open detail ${esc(top)}">` +
  (hit ? S.rect(x - hit / 2, y - hit / 2, hit, hit, { fill: 'transparent' }) : '') +
  S.circle(x, y, r) + S.line(x - r, y, x + r, y) +
  S.text(x, y - r * 0.22, top, { 'text-anchor': 'middle' }) +
  S.text(x, y + r * 0.78, bottom, { 'text-anchor': 'middle' }) + '</a>';

/* ---------- router: a course of systems, each read one lesson at a time ---------- */
Book.toc = Book.toc || [];
Book.reg = Book.reg || {};
let current = null, waiting = null, lesson = null, endIO = null, booted = false, linkAt = 0, opener = null;
let endIn = false, dwell = 0, wantEnd = false, panel = null;
const pos = {}; // where the reader was in each lesson and page, restored by Back and Forward

Book.register = ch => {
  Book.reg[ch.id] = ch;
  if (waiting === ch.id) { waiting = null; current = null; navigate(); }
};

// Progress is a convenience kept in this browser only; the course works the same without it.
const PKEY = 'every-box-opens:progress';
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const prog = (() => { try { const v = JSON.parse(localStorage.getItem(PKEY) || '{}'); return isObj(v) ? v : {}; } catch (e) { return {}; } })();
const saveProg = () => { try { localStorage.setItem(PKEY, JSON.stringify(prog)); } catch (e) { /* storage may be off */ } };
const okId = v => typeof v === 'string' && /^[a-z0-9-]{1,60}$/.test(v);
const progOf = id => {
  const p = prog[id] = isObj(prog[id]) ? prog[id] : {};
  p.done = Array.isArray(p.done) ? p.done.filter(okId) : [];
  return p;
};
Book.progress = id => {
  const p = isObj(prog[id]) ? prog[id] : {};
  return { done: Array.isArray(p.done) ? p.done.filter(okId) : [], last: okId(p.last) ? p.last : null, n: Number.isInteger(p.n) ? p.n : 0,
    t: Number.isFinite(p.t) ? p.t : 0 };
};

function parseHash() {
  let h = '';
  try { h = decodeURIComponent((location.hash || '').slice(1)); } catch (e) { h = ''; }
  if (h === 'parts' || h === 'contents-parts') return { id: 'parts', anchor: null };
  const c = Book.toc.find(x => h === x.id || h.startsWith(x.id + '-'));
  // a system still being drawn opens the course home at its place in the list
  if (c && !c.ready) return { id: 'contents', anchor: 'stop-' + c.id };
  if (!c) return { id: 'contents', anchor: h && h !== 'contents' ? h : null };
  return { id: c.id, anchor: h !== c.id ? h : null };
}

const MARK = '<a class="mark" href="#contents" aria-label="Every Box Opens, course home">' +
  '<svg viewBox="0 0 28 28" aria-hidden="true"><rect x="3.5" y="8.5" width="17" height="15" rx="1.5"/>' +
  '<path d="M3.5 8.5 9 3.5h16l-4.5 5M20.5 8.5 25 3.5v15l-4.5 5"/></svg><span>Every Box Opens</span></a>';
const lessonsOf = ch => ch.sections || [];
const partsOf = ch => ch.parts || [['', lessonsOf(ch).map(s => s.id)]];
const entryOf = id => Book.toc.find(c => c.id === id) || {};
const titleOf = sid => { const el = document.getElementById(sid); const h = el && el.querySelector('h1, h2'); return h ? h.textContent.trim() : ''; };
const partOf = (ch, sid) => (partsOf(ch).find(([, ids]) => ids.includes(sid)) || [''])[0];
const docked = () => !!(window.matchMedia && matchMedia('(min-width: 1480px)').matches);

function renderTop(id) {
  const top = document.getElementById('top');
  if (!top) return;
  const ch = Book.reg[id];
  if (ch && ch.sections) {
    top.className = 'top';
    top.innerHTML = `<div class="bar">${MARK}<div class="where"><span class="sys" id="lpart"></span><span class="lno" id="lno"></span></div>` +
      '<button type="button" class="btn sm" id="outline-btn" aria-expanded="false" aria-controls="outline">Lessons</button></div>' +
      '<div class="prog" aria-hidden="true">' + partsOf(ch).map(([, ids]) =>
        `<span class="pp" style="flex-grow:${ids.length}">${ids.map(s => `<i data-s="${esc(s)}"></i>`).join('')}</span>`).join('') + '</div>';
    return;
  }
  top.className = 'top';
  top.innerHTML = `<div class="bar">${MARK}<nav class="pager" aria-label="Course">` +
    (id === 'parts' ? '<a href="#contents">Course home</a>' : '<a href="#parts">Parts bin</a>') + '</nav></div>';
}

// The lesson a hash points into: a lesson's own id, or anything inside it (dropbox-plug-4, dropbox-contract-g5).
function resolveLesson(ch, anchor) {
  const L = lessonsOf(ch);
  if (!anchor) return L[0].id;
  for (const s of L) { const el = document.getElementById(s.id); if (el && el._beats && el._beats.some(b => b.id === anchor)) return s.id; }
  let best = null;
  for (const s of L) if ((anchor === s.id || anchor.startsWith(s.id + '-')) && (!best || s.id.length > best.length)) best = s.id;
  if (best) return best;
  const el = document.getElementById(anchor), sec = el && el.closest('section[id]');
  return sec && L.some(s => s.id === sec.id) ? sec.id : L[0].id;
}

function renderOutline(ch) {
  let ol = document.getElementById('outline');
  if (!ol) {
    ol = document.createElement('aside');
    ol.id = 'outline'; ol.className = 'outline'; ol.setAttribute('aria-label', 'Lessons');
    document.body.insertBefore(ol, document.getElementById('view'));
  }
  const L = lessonsOf(ch), e = entryOf(ch.id);
  ol.innerHTML = `<div class="ol-h"><div><p class="dim">System ${e.n || ''} of ${Book.toc.length}</p><h2>${esc(e.name || ch.title)}</h2></div>` +
    '<button type="button" class="btn sm ol-x" data-close>Close</button></div>' +
    partsOf(ch).map(([pname, ids]) => (pname ? `<h3>${esc(pname)}</h3>` : '') + '<ol>' + ids.map(sid => {
      const i = L.findIndex(s => s.id === sid), s = L[i];
      return `<li><a href="#${esc(sid)}" data-s="${esc(sid)}"><span class="ln" aria-hidden="true">${i}</span>` +
        `<span class="lt"><b>${esc(s.label)}</b><span>${esc(titleOf(sid))}</span></span><span class="vh rd"></span></a></li>`;
    }).join('') + '</ol>').join('') +
    '<p class="ol-f"><a class="btn sm" href="#contents">Course home</a><a class="btn sm" href="#parts">Parts bin</a></p>';
}

// The lesson list over the page: while it is open the page behind is out of reach, and closing it
// returns focus to whatever opened it. Docked on a wide screen, it is simply always there.
function setOutline(open, refocus) {
  open = !!open && !docked();
  const was = document.body.classList.contains('ol-open');
  document.body.classList.toggle('ol-open', open);
  for (const el of [document.getElementById('top'), document.getElementById('view'), document.querySelector('.foot'), panel]) if (el) el.inert = open;
  const btn = document.getElementById('outline-btn');
  if (btn) btn.setAttribute('aria-expanded', String(open));
  if (open && !was) {
    opener = document.activeElement;
    const ol = document.getElementById('outline');
    const a = ol && (ol.querySelector('[aria-current=page]') || ol.querySelector('a'));
    if (a) a.focus();
  } else if (!open && was && refocus) {
    const back = opener && opener !== document.body && document.contains(opener) && opener.getClientRects().length ? opener : btn;
    if (back) back.focus({ preventScroll: true });
  }
  if (!open) opener = null;
}

/* ---------- beats: a lesson read one step at a time ---------- */
// A lesson that registers beats is read one beat at a time: one item on its stage (a figure, a
// table, a card) and, in a panel fixed to the foot of the screen, the beat's words above the one
// button that moves on. The words are always in the same place, and so is the button.
// A beat: { it: the stage item to show, text: its words (html), kind: 'rule' | 'try',
//   kick: a small label above the words, go(): puts the item in the beat's state, id: an anchor }
function beats(sec, list) { sec._beats = list; sec._bi = -1; }

/* ---------- the kit every system's lessons are built from ---------- */
// A system lists its lessons, the overview first as lesson 0, and the parts they fall into. The kit
// numbers them, so a lesson number written anywhere comes from that list and cannot drift when a
// lesson is added or split; and it writes the card that opens each lesson (where it sits and what it
// shows, in order) and the one that closes it (what to remember, which promises it keeps, where its
// facts come from). chip(g) draws promise g as a link to the system's contract.
function kit({ sections, parts, chip }) {
  const LN = id => sections.findIndex(s => s.id === id);
  const partName = id => (parts.find(([, ids]) => ids.includes(id)) || [''])[0];
  const lessonLink = id => `<a href="#${id}">lesson ${LN(id)}, ${sections[LN(id)].label}</a>`;
  // the promises a list of crash points or failures tests, in order
  const tested = list => [...new Set(list.flatMap(x => x.keeps || x.k))].sort((a, b) => a - b);
  const lesson = (id, body, cls = 'plate') => `
<section class="${cls} lesson" id="${id}"><div class="lw"><div class="stage">${body}
</div></div></section>`;
  const intro = (id, title, lede, agenda) => `
  <div data-it="intro" class="intro"><p class="kick">Lesson ${LN(id)} · ${partName(id)}</p><h2>${title}</h2>
    <p class="lede">${lede}</p>${agenda ? `<p class="kick">In this lesson</p><ol class="agenda">${agenda.map(a => `<li><span>${a}</span></li>`).join('')}</ol>` : ''}</div>`;
  const recap = (remember, keeps, src, keepsHead = 'Promises this lesson keeps') => `
  <div data-it="recap" class="recap"><h3>Remember</h3><ul class="rm">${remember.map(r => `<li>${r}</li>`).join('')}</ul>
    ${keeps && keeps.length ? `<h3>${keepsHead}</h3><p class="keeps">${keeps.map(chip).join('')}</p>` : ''}
    <h3>Where this comes from</h3><p class="src">${src}</p></div>`;
  return { LN, partName, lessonLink, tested, lesson, intro, recap };
}
// A beat puts its figure in the state its words describe: it presses a control in, or moves the
// figure's hidden stepper to a step, counted from the end when negative, or, for a stepped figure
// with scenarios, both.
const pressIn = (root, sel) => { const b = root.querySelector(sel); if (b && b.getAttribute('aria-pressed') !== 'true') b.click(); };
const stepTo = (root, id, i) => { const el = root.querySelector('#' + id), st = el && el._st; if (st) st.go(i < 0 ? st.steps.length + i : i); };
const seqTo = (root, at, scen, i) => () => { pressIn(root, `#${at}-scen [data-s="${scen}"]`); stepTo(root, at + '-steps', i); };
// one beat per step of a scenario, its words the step's caption
const seqBeats = (root, it, at, rows, scen, first = {}, text = r => r[3]) =>
  rows.map((r, i) => ({ it, text: text(r), go: seqTo(root, at, scen, i), ...(i ? {} : first) }));
// the last beat of a system: what the next one opens, and which of this system's blocks it builds on
function nextBeat(sys) {
  const k = Book.toc.findIndex(c => c.id === sys), me = Book.toc[k], nx = Book.toc[k + 1];
  if (!nx) return [];
  const back = nx.reuses.filter(id => me.opens.includes(id)).map(id => Book.blockName(id).toLowerCase());
  const list = back.length > 1 ? back.slice(0, -1).join(', ') + ' and ' + back[back.length - 1] : back[0];
  return [{ it: 'next', text: `Next is system ${nx.n}, ${esc(nx.name)}${nx.ready ? '' : ', still being drawn'}.` + (back.length
    ? ` It opens ${nx.opens.length} new building blocks and builds on ${back.length === 1 ? 'one' : back.length} from this system: ${esc(list)}.`
    : ` It opens ${nx.opens.length} new building blocks.`) }];
}

function ensurePanel() {
  if (panel && panel.isConnected) return panel;
  panel = document.createElement('div');
  panel.id = 'bpanel'; panel.className = 'bpanel';
  panel.innerHTML = '<span class="bp-pr" aria-hidden="true"><i></i></span><div class="bp-in">' +
    '<div class="bp-t" aria-live="polite"></div>' +
    '<p class="bp-keys" aria-hidden="true">The <kbd>→</kbd> key moves on and <kbd>←</kbd> goes back.</p><div class="bp-nav">' +
    '<button type="button" class="btn" data-b="prev">Back</button><span class="bp-n"></span>' +
    '<button type="button" class="btn primary" data-b="next">Next</button></div></div>';
  document.body.appendChild(panel);
  // the page keeps room at its foot for the panel, however tall the words make it; beside the stage,
  // the panel starts under the course bar
  const root = document.documentElement, top = document.getElementById('top');
  // words that run past the panel fade at its foot until they are scrolled to the end
  const words = panel.querySelector('.bp-t');
  const more = () => words.classList.toggle('more', words.scrollHeight - words.scrollTop - words.clientHeight > 2);
  words.addEventListener('scroll', more, { passive: true });
  const fit = () => {
    root.style.setProperty('--bp-h', panel.offsetHeight + 'px');
    if (top) root.style.setProperty('--top-h', top.offsetHeight + 'px');
    more();
  };
  if ('ResizeObserver' in window) { const ro = new ResizeObserver(fit); ro.observe(panel); if (top) ro.observe(top); }
  panel._fit = fit;
  fit();
  panel.addEventListener('click', e => { const b = e.target.closest('[data-b]'); if (b) move(b.dataset.b === 'next' ? 1 : -1); });
  return panel;
}

// After a beat, the part of its figure that lit up is scrolled into the space between the course
// bar and the panel, if it is not there already. On a phone or tablet the bar steps aside as the page
// scrolls down past 140 px and comes back as it scrolls up, so the room above depends on the scroll
// about to happen. The bar's state is read from its class, never from where it is drawn: it may still
// be sliding, after a beat whose figure is shorter pulled the page up.
const BAR_AWAY_AT = 140;
const barSteps = () => !!(window.matchMedia && window.matchMedia('(max-width: 979px)').matches);
function reveal(it) {
  const hot = it ? [...it.querySelectorAll('svg .on, svg .t-hi, .kv>.on, .plan li.next')].filter(e => e.getClientRects().length) : [];
  if (!hot.length) return;
  const bar = document.getElementById('top'), barH = bar ? bar.offsetHeight : 0;
  const away = document.body.classList.contains('bar-away');
  const p = panel && panel.getBoundingClientRect(), side = p && p.left > innerWidth / 2;
  const bottom = (p && !side ? p.top : innerHeight) - 10;
  const rs = hot.map(e => e.getBoundingClientRect()), last = rs[rs.length - 1];
  const a0 = Math.min(...rs.map(r => r.top)), b0 = Math.max(...rs.map(r => r.bottom));
  // the scroll that brings the lit parts into a room that starts at top; when they are more than
  // fits, it brings the last part lit, the one this beat is about
  const need = top => {
    let a = a0, b = b0;
    if (b - a > bottom - top) { a = last.top; b = last.bottom; }
    return a >= top && b <= bottom ? 0 : a < top ? a - top : Math.min(b - bottom, a - top);
  };
  let dy = need((away ? 0 : barH) + 10);
  if (dy > 0 && !away && barSteps() && window.scrollY + dy > BAR_AWAY_AT) {
    // reading down far enough that the bar will step aside: the room starts at the top of the screen
    const d = need(10);
    if (d >= 8 && window.scrollY + d > BAR_AWAY_AT) dy = d;
  } else if (dy < 0 && away) dy = need(barH + 10);   // reading up: the bar comes back
  if (dy < 0) {
    // going up anyway: go on up to where the item starts when the lit parts still fit under it, so
    // what leads into them (a heading, the link being cleaned) is in view too
    const room = barH + 10, it0 = it.getBoundingClientRect().top;
    if (it0 < room && b0 - it0 <= bottom - room) dy = Math.min(dy, it0 - room);
  }
  if (dy) window.scrollBy({ top: dy, behavior: reduced() ? 'auto' : 'smooth' });
}

function showBeat(ch, sec, i, jump) {
  const list = sec._beats, L = lessonsOf(ch), k = L.findIndex(s => s.id === sec.id);
  i = clamp(i, 0, list.length - 1);
  const b = list[i], was = sec._bi >= 0 ? list[sec._bi] : null;
  sec._bi = i;
  const p = ensurePanel();
  let shown = null;
  for (const it of sec.querySelectorAll('[data-it]')) {
    it.hidden = it.dataset.it !== b.it;
    it.classList.toggle('free', !it.hidden && b.kind === 'try');
    if (!it.hidden) shown = it;
  }
  sec.classList.toggle('at-intro', b.it === 'intro');
  const t = p.querySelector('.bp-t');
  const kick = b.kind === 'rule' ? 'Rule' : b.kind === 'try' ? 'Try it' : b.kick;
  t.className = 'bp-t' + (b.kind ? ' ' + b.kind : '');
  const h = shown && shown.querySelector('h1, h2, h3');
  t.innerHTML = (kick ? `<p class="kick">${kick}</p>` : '') + (b.text ? (/^\s*<p[\s>]/.test(b.text) ? b.text : `<p>${b.text}</p>`) :
    !kick && h ? `<p class="vh">${esc(b.it === 'recap' ? 'Recap' : h.textContent.trim())}</p>` : '');
  t.scrollTop = 0;
  t.classList.toggle('none', !kick && !b.text);
  p.classList.toggle('quiet', !kick && !b.text);
  if (b.go) { try { b.go(); } catch (e) { console.error('beat failed:', e); } }
  const last = i === list.length - 1, nx = p.querySelector('[data-b=next]');
  p.querySelector('[data-b=prev]').disabled = i === 0 && k <= 0;
  const sys = Book.toc[Book.toc.findIndex(c => c.id === ch.id) + 1];
  nx.textContent = b.it === 'intro' && i === 0 ? 'Start' : last ? (L[k + 1] ? 'Next lesson' : sys && sys.ready ? 'Next system' : 'Finish') : 'Next';
  p.querySelector('.bp-n').textContent = `${i + 1} of ${list.length}`;
  p.querySelector('.bp-pr').style.setProperty('--f', String((i + 1) / list.length));
  document.body.classList.toggle('at-end', last);
  // the room the page keeps for the panel follows its new words now, so the scroll below can use it
  p._fit();
  const P = progOf(ch.id);
  P.beat = isObj(P.beat) ? P.beat : {};
  P.beat[sec.id] = i; saveProg();
  if (last) markDone(ch, sec.id);
  // a new item opens at the top of the page; within one item, the page follows what lit up. A new item
  // whose lit part sits below the fold of a short screen still scrolls to it, as little as it can
  if (jump || !was || was.it !== b.it) window.scrollTo(0, 0);
  requestAnimationFrame(() => reveal(shown));
}

function move(d) {
  const ch = Book.reg[current], sec = lesson && document.getElementById(lesson);
  if (!ch || !sec || !sec._beats) return;
  const L = lessonsOf(ch), k = L.findIndex(s => s.id === lesson), i = sec._bi + d;
  if (i < 0) { if (k > 0) { wantEnd = true; location.hash = '#' + L[k - 1].id; } return; }
  if (i < sec._beats.length) { showBeat(ch, sec, i); return; }
  markDone(ch, lesson);
  if (L[k + 1]) { location.hash = '#' + L[k + 1].id; return; }
  const nx = Book.toc[Book.toc.findIndex(c => c.id === ch.id) + 1];
  location.hash = nx && nx.ready ? '#' + nx.id : '#contents';
}

// The beat a lesson opens at: the one an anchor names or holds, the last one when coming back
// from the lesson after, where the reader left off, or the first.
function startBeat(ch, sec, anchor, same, link) {
  const list = sec._beats;
  if (anchor && anchor !== sec.id) {
    const el = document.getElementById(anchor);
    const j = list.findIndex(b => b.id === anchor || (el && b.it && el.closest(`[data-it="${b.it}"]`) && !b.id && b.it !== 'intro'));
    if (j >= 0) return j;
  }
  if (wantEnd) return list.length - 1;
  if (sec._bi >= 0 && (same || (!link && sec._bi < list.length - 1))) return sec._bi;
  const P = Book.progress(ch.id), saved = isObj(prog[ch.id] && prog[ch.id].beat) ? prog[ch.id].beat[sec.id] : null;
  return Number.isInteger(saved) && !P.done.includes(sec.id) && saved < list.length - 1 ? saved : 0;
}

function renderEnd(ch, k) {
  const end = document.getElementById('lesson-end');
  if (!end) return;
  const L = lessonsOf(ch), prev = L[k - 1], next = L[k + 1], e = entryOf(ch.id);
  // the spaces between the spans are for whoever reads the card as text (a screen reader, a search): grid and flex ignore them
  const card = (s, kicker) => `<a class="next-card" href="#${esc(s.id)}" data-next><span class="nk">${kicker}</span> ` +
    `<span class="nt"><span class="ln" aria-hidden="true">${L.indexOf(s)}</span> ${esc(s.label)}</span> <span class="nd">${esc(titleOf(s.id))}</span></a>`;
  let main;
  if (next) main = card(next, 'Next lesson');
  else {
    // the end of the course is only "finished" when every lesson before it has been read
    const done = new Set(progOf(ch.id).done), left = L.slice(1, -1).filter(s => !done.has(s.id));
    const nx = Book.toc[Book.toc.findIndex(c => c.id === ch.id) + 1];
    main = left.length
      ? card(left[0], left.length === 1 ? 'That was the last lesson. One is still unread:' : `That was the last lesson. ${left.length} are still unread, starting with:`)
      : nx && nx.ready
        ? `<a class="next-card" href="#${esc(nx.id)}" data-next><span class="nk">You have finished ${esc(e.name || ch.title)}. Next system:</span> ` +
          `<span class="nt"><span class="ln" aria-hidden="true">${nx.n}</span> ${esc(nx.name)}</span> <span class="nd">${esc(nx.q)}</span></a>`
        : `<div class="next-card"><span class="nk">That was the last lesson</span> <span class="nt">You have finished ${esc(e.name || ch.title)}</span> ` +
          '<span class="nd">Every building block it opened is in the parts bin, with the systems where it comes back.</span></div>';
  }
  end.innerHTML = '<div class="wrap">' + main +
    '<div class="le-row">' + (prev ? `<a class="btn" href="#${esc(prev.id)}">Back: ${esc(prev.label)}</a>` : '') +
    '<button type="button" class="btn" data-outline>All lessons</button>' +
    (next ? '' : '<a class="btn primary" href="#contents">Course home</a><a class="btn" href="#parts">Parts bin</a>') + '</div></div>';
}

function paint(ch, k) {
  const L = lessonsOf(ch), s = L[k], done = new Set(progOf(ch.id).done), e = entryOf(ch.id);
  const lno = document.getElementById('lno'), part = document.getElementById('lpart');
  const name = esc(e.name || ch.title), of = `${k} of ${L.length - 1}`;
  // a phone has room for less: the system and lesson number above, the lesson's name below
  if (lno) lno.innerHTML = k === 0 ? esc(s.label) : `<span class="wide">Lesson ${of}: </span>${esc(s.label)}`;
  if (part) part.innerHTML = `<span class="wide">${name}: ${esc(partOf(ch, s.id))}</span><span class="narrow">${name}${k ? `, lesson ${of}` : ''}</span>`;
  for (const i of document.querySelectorAll('.prog i')) i.className = i.dataset.s === s.id ? 'cur' : done.has(i.dataset.s) ? 'done' : '';
  for (const a of document.querySelectorAll('#outline a[data-s]')) {
    const read = done.has(a.dataset.s);
    if (a.dataset.s === s.id) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    a.parentElement.classList.toggle('done', read);
    const rd = a.querySelector('.rd');
    if (rd) rd.textContent = read ? ', read' : '';
  }
  // a docked list keeps the current lesson in view
  const ol = document.getElementById('outline'), cur = ol && ol.querySelector('[aria-current=page]');
  if (cur && docked() && (cur.offsetTop < ol.scrollTop || cur.offsetTop + cur.offsetHeight > ol.scrollTop + ol.clientHeight))
    ol.scrollTop = Math.max(0, cur.offsetTop - ol.clientHeight / 3);
}

function markDone(ch, sid) {
  const P = progOf(ch.id);
  if (P.done.includes(sid)) return;
  P.done.push(sid); saveProg();
  const k = lessonsOf(ch).findIndex(s => s.id === lesson);
  if (k >= 0) paint(ch, k);
}

// A lesson counts as read once its end is in view after reading down to it; one that fits on the
// screen counts after a while on it.
function seen() {
  const ch = Book.reg[current];
  if (!endIn || !lesson || !ch || !ch.sections) return;
  const max = document.documentElement.scrollHeight - window.innerHeight;
  if (max > 40) { if (window.scrollY > Math.min(160, max / 2)) markDone(ch, lesson); return; }
  if (!dwell) {
    const l = lesson;
    dwell = setTimeout(() => { dwell = 0; if (endIn && lesson === l && Book.reg[current]) markDone(Book.reg[current], l); }, 12000);
  }
}

// Where a view opens: at an anchor inside it, back where the reader was (Back and Forward), or at the top.
function place(key, sub, link) {
  const el = sub && document.getElementById(sub);
  const y = !el && !link && pos[key] != null ? pos[key] : null;
  if (el) { requestAnimationFrame(() => requestAnimationFrame(() => scrollToId(sub))); return; }
  window.scrollTo(0, y || 0);
  if (y) requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo(0, y)));
}

function focusHeading(root) {
  let h = root && root.querySelector('h1, h2');
  // a lesson opened past its first beat has its heading hidden: the beat's words stand in
  if (h && !h.getClientRects().length) h = panel && panel.querySelector('.bp-t');
  if (!h) return;
  h.tabIndex = -1;
  h.focus({ preventScroll: true });
}

function showLesson(ch, sid, anchor, link) {
  const L = lessonsOf(ch);
  const k = Math.max(0, L.findIndex(s => s.id === sid));
  const changed = lesson !== L[k].id;
  if (changed && lesson) pos[lesson] = window.scrollY;
  lesson = L[k].id;
  for (const s of L) { const el = document.getElementById(s.id); if (el) el.hidden = s.id !== lesson; }
  if (changed) { for (const p of pausers) p(); clearTimeout(dwell); dwell = 0; }
  const P = progOf(ch.id); P.last = lesson; P.n = k; P.t = Date.now(); saveProg();
  renderEnd(ch, k);
  paint(ch, k);
  setOutline(false);
  document.body.classList.remove('bar-away');
  const e = entryOf(ch.id), name = e.name || ch.title;
  document.title = k ? `${L[k].label}: ${name} | Every Box Opens` : `${name} | Every Box Opens`;
  const sec = document.getElementById(lesson), beat = !!(sec && sec._beats && sec._beats.length);
  document.body.classList.toggle('beats', beat);
  if (beat) {
    const i = startBeat(ch, sec, anchor, !changed, link);
    wantEnd = false;
    showBeat(ch, sec, i, true);
    // keyboard and screen reader users follow the reader to the new lesson, unless they are pressing
    // Next and Back, which stay where they are
    if (changed && booted && !(panel && panel.contains(document.activeElement))) focusHeading(sec);
    return;
  }
  wantEnd = false;
  document.body.classList.remove('at-end');
  // keyboard and screen reader users follow the reader to the new lesson
  if (changed && booted) focusHeading(document.getElementById(lesson));
  place(lesson, anchor && anchor !== lesson ? anchor : null, link);
  requestAnimationFrame(() => requestAnimationFrame(seen));
}

function scrollToId(anchor) {
  if (!anchor) return;
  const el = document.getElementById(anchor);
  if (el) el.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' });
}

function load(entry) {
  if (current) pos[lesson || current] = window.scrollY;
  leaveAll();
  current = null; lesson = null;
  document.body.classList.remove('course');
  setOutline(false);
  const old = document.getElementById('outline');
  if (old) old.remove();
  waiting = entry.id;
  const view = document.getElementById('view');
  view.innerHTML = '<p class="band loading">Opening ' + esc(entry.name || 'system ' + entry.n) + '…</p>';
  if (document.querySelector(`script[data-ch="${entry.id}"]`)) return;
  const sc = document.createElement('script');
  sc.src = entry.file;
  sc.dataset.ch = entry.id;
  sc.onerror = () => {
    sc.remove();
    if (waiting !== entry.id) return;
    waiting = null;
    view.innerHTML = '<p class="band loading">This system could not be loaded. <a href="#contents">Course home</a>, or reload the page to try again.</p>';
  };
  document.body.appendChild(sc);
}

function navigate() {
  const { id, anchor } = parseHash();
  const link = performance.now() - linkAt < 1000;
  linkAt = 0;
  const ch = Book.reg[id];
  if (id === current) {
    if (ch && ch.sections) showLesson(ch, resolveLesson(ch, anchor), anchor, link);
    else place(current, anchor, link);
    return;
  }
  const target = id === 'contents' ? Book.contents : id === 'parts' ? Book.parts : ch;
  if (!target) {
    const entry = Book.toc.find(c => c.id === id);
    if (entry && entry.ready && entry.file) load(entry);
    return;
  }
  if (current) pos[lesson || current] = window.scrollY;
  waiting = null;
  leaveAll();
  current = id; lesson = null;
  const course = !!(ch && ch.sections);
  document.body.classList.toggle('course', course);
  if (!course) document.body.classList.remove('beats', 'at-end');
  setOutline(false);
  const old = document.getElementById('outline');
  if (old && !course) old.remove();
  renderTop(id);
  const view = document.getElementById('view');
  view.innerHTML = '';
  target.mount(view, Book.lib);
  if (course) {
    const end = document.createElement('nav');
    end.id = 'lesson-end'; end.className = 'lesson-end band'; end.setAttribute('aria-label', 'Next lesson');
    view.appendChild(end);
    renderOutline(ch);
    if ('IntersectionObserver' in window) {
      endIO = new IntersectionObserver(es => { endIn = es[es.length - 1].isIntersecting; seen(); }, { threshold: 0.35 });
      endIO.observe(end);
      window.addEventListener('scroll', seen, { passive: true });
      onLeave(() => {
        if (endIO) endIO.disconnect();
        endIO = null; endIn = false; clearTimeout(dwell); dwell = 0;
        window.removeEventListener('scroll', seen);
      });
    }
    showLesson(ch, resolveLesson(ch, anchor), anchor, link);
  } else {
    document.title = id === 'parts' ? 'The parts bin | Every Box Opens' : 'Every Box Opens';
    if (booted) focusHeading(view);
    place(id, anchor, link);
  }
  booted = true;
}

/* ---------- offline: the course kept on the device by sw.js ---------- */
// Only as the top page, on https or this machine; never inside a frame that embeds the course.
const canKeep = () => 'serviceWorker' in navigator && window.top === window &&
  (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1');
const installed = () => navigator.standalone === true || !!(window.matchMedia && matchMedia('(display-mode: standalone)').matches);
function keepOffline() {
  if (!canKeep()) return;
  navigator.serviceWorker.register('sw.js').catch(() => { /* the course still works online */ });
  navigator.serviceWorker.addEventListener('message', e => { if (e.data === 'course-updated') offerUpdate(); });
  document.addEventListener('visibilitychange', () => {
    const sw = navigator.serviceWorker.controller;
    if (document.visibilityState === 'visible' && sw) sw.postMessage('check');
  });
  if (installed() && navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
}
function offerUpdate() {
  if (document.getElementById('upd')) return;
  const t = document.createElement('div');
  t.id = 'upd'; t.className = 'toast'; t.setAttribute('role', 'status');
  t.innerHTML = '<p>A newer version of the course is ready.</p>' +
    '<button type="button" class="btn sm primary" data-reload>Reload</button><button type="button" class="btn sm" data-later>Later</button>';
  document.body.appendChild(t);
}
Book.offline = { canKeep, installed, saved: () => canKeep() && !!navigator.serviceWorker.controller };

Book.start = () => {
  window.addEventListener('hashchange', navigate);
  try { history.scrollRestoration = 'manual'; } catch (e) { /* the router places the page itself */ }
  keepOffline();
  // crossing the docking width closes a list that was sliding over the page
  if (window.matchMedia) { const mq = matchMedia('(min-width: 1480px)'), f = () => setOutline(false); if (mq.addEventListener) mq.addEventListener('change', f); }
  const scrim = document.createElement('div');
  scrim.className = 'scrim'; scrim.dataset.close = '';
  document.body.appendChild(scrim);
  document.addEventListener('click', e => {
    const t = e.target;
    if (!(t instanceof Element)) return;
    if (t.closest('[data-reload]')) { location.reload(); return; }
    if (t.closest('[data-later]')) { const u = document.getElementById('upd'); if (u) u.remove(); return; }
    if (t.closest('[data-outline], #outline-btn')) { setOutline(!document.body.classList.contains('ol-open')); return; }
    if (t.closest('[data-close]')) { setOutline(false, true); return; }
    if (t.closest('[data-next]') && lesson && Book.reg[current]) markDone(Book.reg[current], lesson);
    const a = t.closest('a[href^="#"]');
    if (a) {
      linkAt = performance.now(); // a link opens its view at the top; Back and Forward return to where you were
      // a link to the hash already showing changes nothing, so route it by hand
      if (a.getAttribute('href') === location.hash) setTimeout(navigate, 0);
    }
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && document.body.classList.contains('ol-open')) setOutline(false, true);
    // in a lesson read in beats, the arrow keys are Back and Next, unless a control wants them
    if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && document.body.classList.contains('beats') &&
      !document.body.classList.contains('ol-open') && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      const t = e.target;
      if (t instanceof Element && t.closest('input, textarea, select, [contenteditable], .steps, [role=slider]')) return;
      move(e.key === 'ArrowRight' ? 1 : -1);
      e.preventDefault();
    }
  });
  // On a phone or tablet the course bar steps aside while you read down, and returns when you scroll up.
  let lastY = window.scrollY;
  window.addEventListener('scroll', () => {
    const y = window.scrollY, dy = y - lastY;
    if (Math.abs(dy) < 8 && y > 0) return;
    lastY = y;
    document.body.classList.toggle('bar-away', barSteps() && dy > 0 && y > BAR_AWAY_AT && !document.body.classList.contains('ol-open'));
  }, { passive: true });
  navigate();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { for (const f of figs) f(); });
};

Book.lib = { NS, esc, clamp, r1, fmt, bytes, short, rng, sha256, utf8, S, at, head, route, icon, tw, fig, stepper,
  token, bubble, onLeave, reduced, beats, kit, pressIn, stepTo, seqTo, seqBeats, nextBeat };
})();
