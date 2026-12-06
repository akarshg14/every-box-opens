// node route.js [ROOT]: the syllabus is sound. Every block opens in exactly one system, every reuse
// points back to a block an earlier system opened, ids and groups exist, and the route is the agreed order.
const fs = require('fs'), path = require('path');
const ROOT = process.argv[2] || process.env.ROOT || path.join(__dirname, '..');
const src = fs.readFileSync(path.join(ROOT, 'js/contents.js'), 'utf8');
const i = src.indexOf('Book.groups'), j = src.indexOf('\n];', src.indexOf('Book.toc'));
const Book = {}; eval(src.slice(i, j + 3));
const fails = [], ok = (c, m) => { if (!c) fails.push(m); };
const ORDER = ['dropbox', 'crawler', 'shazam', 'youtube', 'feed', 'netflix', 'uber', 'whatsapp', 'ticketmaster', 'stripe',
  'gfs', 'spanner', 'docs', 'zanzibar', 'exchange', 'aws', 'observability', 'databricks', 'vector', 'inference'];
const ids = Book.toc.map(c => c.id);
ok(ids.join() === ORDER.join(), 'route order: ' + ids.join());
Book.toc.forEach((c, k) => ok(c.n === k + 1, `${c.id} numbered ${c.n}, expected ${k + 1}`));
const groups = new Set(Book.groups.map(g => g[0])), blockIds = Book.blocks.map(b => b[0]);
ok(new Set(blockIds).size === blockIds.length, 'duplicate block ids');
ok(new Set(Book.blocks.map(b => b[2])).size === Book.blocks.length, 'duplicate block names');
for (const [id, g, name] of Book.blocks) { ok(groups.has(g), `${id}: unknown group ${g}`); ok(name && name.length <= 48, `${id}: name length ${name && name.length}`); }
for (const [g] of Book.groups) ok(Book.blocks.some(b => b[1] === g), `group ${g} is empty`);
const opener = {};
for (const c of Book.toc) {
  ok(c.q && c.q.length <= 160 && /[.?]$/.test(c.q), `${c.id}: question ${c.q && c.q.length}`);
  ok(c.opens.length >= 3, `${c.id} opens only ${c.opens.length}`);
  for (const b of c.opens) { ok(blockIds.includes(b), `${c.id} opens unknown ${b}`); ok(!opener[b], `${b} opened twice: ${opener[b]} and ${c.id}`); opener[b] = opener[b] || c.id; }
  for (const b of c.reuses) {
    ok(blockIds.includes(b), `${c.id} reuses unknown ${b}`);
    const o = Book.toc.find(x => x.opens.includes(b));
    ok(o && o.n < c.n, `${c.id} (system ${c.n}) reuses ${b}, opened ${o ? 'later, in ' + o.id + ' (' + o.n + ')' : 'nowhere'}`);
    ok(!c.opens.includes(b), `${c.id} both opens and reuses ${b}`);
  }
  ok(new Set(c.reuses).size === c.reuses.length, `${c.id} reuses a block twice`);
}
for (const b of blockIds) ok(opener[b], `${b} is never opened`);
console.log(JSON.stringify({ systems: Book.toc.length, blocks: Book.blocks.length, groups: Book.groups.length, fails }, null, 1));
process.exitCode = fails.length ? 1 : 0;
