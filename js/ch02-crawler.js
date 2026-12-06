/* Sheet 2: Web crawler. Every figure on this sheet is drawn by the code below. */
(() => {
'use strict';
const L = Book.lib;
const { S, esc, fig, stepper, token, bubble, route, icon, tw, fmt, bytes, short, sha256, clamp, head, onLeave } = L;

// pictograms this sheet needs beyond the shared ones, in the same line work
const r1 = v => Math.round(v * 10) / 10;
const ico = {
  ...icon,
  globe: (x, y, s, c = 'ic') => S.circle(x, y, 0.42 * s, { class: c }) +
    `<ellipse${L.at({ cx: x, cy: y, rx: 0.18 * s, ry: 0.42 * s, class: c })}/>` +
    S.line(x - 0.42 * s, y, x + 0.42 * s, y, { class: c }) +
    S.path(`M${r1(x - 0.36 * s)} ${r1(y - 0.2 * s)}Q${r1(x)} ${r1(y - 0.12 * s)} ${r1(x + 0.36 * s)} ${r1(y - 0.2 * s)}`, { class: c }) +
    S.path(`M${r1(x - 0.36 * s)} ${r1(y + 0.2 * s)}Q${r1(x)} ${r1(y + 0.28 * s)} ${r1(x + 0.36 * s)} ${r1(y + 0.2 * s)}`, { class: c }),
  link: (x, y, s, c = 'ic') => S.rect(x - 0.46 * s, y - 0.15 * s, 0.56 * s, 0.3 * s, { rx: 0.15 * s, class: c }) +
    S.rect(x - 0.1 * s, y - 0.15 * s, 0.56 * s, 0.3 * s, { rx: 0.15 * s, class: c }),
  card: (x, y, s, c = 'ic') => S.rect(x - 0.42 * s, y - 0.32 * s, 0.84 * s, 0.64 * s, { rx: 0.05 * s, class: c }) +
    S.line(x - 0.42 * s, y - 0.1 * s, x + 0.42 * s, y - 0.1 * s, { class: c }) +
    S.line(x - 0.42 * s, y + 0.1 * s, x + 0.42 * s, y + 0.1 * s, { class: c }) +
    S.line(x - 0.12 * s, y - 0.32 * s, x - 0.12 * s, y + 0.32 * s, { class: c }),
};
const hex = s => sha256(s);
const h32 = (s, k = 0) => parseInt(hex(s).slice(k * 8, k * 8 + 8), 16) >>> 0;

/* ===================================================================== the contract */
// What a crawler promises the sites it visits and the index it feeds. The contract lesson shows
// which boxes keep each promise; every lesson says which promises it keeps; the last three test them.
const PROM = [
  { name: 'Polite',
    line: 'Never more than one request at a time to a host, and between two requests at least ten times the last response time.',
    kept: [['One back queue per host, and a heap of when each host may be asked again', 'crawler-frontier'],
      ['A cap per IP address too, for hosts that share a server', 'crawler-hosts'],
      ['Each host belongs to one machine at a time, on a lease', 'crawler-split'],
      ['After a restart, every host waits out a full gap', 'crawler-restart']],
    holds: 'Every URL of a host reaches the same back queue on one machine; gaps are timed on a clock that never jumps; and each machine’s clock runs close enough to true time that it stops before its lease on its hosts ends.',
    not: 'Fairness between sites that hide behind one content network under many names; a per-IP cap only covers what shares an address.',
    caught: 'Per-host fetch logs checked for overlapping requests and short gaps, and the rate of 429 and 503 answers sites send back.',
    o: { on: ['F', 'FE'], hot: [['F', 'FE'], ['FE', 'W']], pill: { at: 'F', t: 'one host per queue, on a timer' } } },
  { name: 'Obeys robots.txt',
    line: 'Never fetches a path the site’s robots.txt disallows, judged by a copy at most a day old. If robots.txt fails with a server error, nothing is fetched from that site.',
    kept: [['Rules checked when a URL is fetched, not when it is found', 'crawler-hosts'],
      ['Unknown rules mean fetch nothing', 'crawler-robots'], ['Copies older than a day are fetched again first', 'crawler-restart']],
    holds: 'The crawler names itself with the same user-agent token everywhere, and every rule check goes through the host cache.',
    not: 'Removing pages fetched before a site changed its rules; that is a separate takedown process on the archive.',
    caught: 'An audit that replays stored URLs against the rules in force when each was fetched; complaints from site owners.',
    o: { on: ['H', 'FE'], hot: [['FE', 'H']], pill: { at: 'H', t: 'rules no older than a day' } } },
  { name: 'Fetched once',
    line: 'No URL is fetched twice within its revisit interval. A crash repeats at most the fetches it interrupted.',
    kept: [['One spelling per URL, then a 64-bit fingerprint', 'crawler-seen'], ['An exact seen set behind the Bloom filter', 'crawler-bloom'],
      ['A URL is leased while it is fetched and removed once its page is stored', 'crawler-queues']],
    holds: 'Normalization maps every spelling of a URL to one key, and fingerprints do not collide: with 64 bits, about three pairs among ten billion URLs do, and each pair is treated as one URL.',
    not: 'Two different URLs that serve the same page are both fetched; storing that page once is promise G5.',
    caught: 'The fetch log, counting normalized URLs fetched twice within their interval.',
    o: { on: ['LK', 'F'], hot: [['FE', 'LK'], ['LK', 'F']], pill: { at: 'LK', t: 'normalize, fingerprint, seen?' } } },
  { name: 'Nothing lost',
    line: 'Every URL that passes the filters is eventually fetched, or dropped by a written rule such as robots.txt or a site’s budget. None is silently forgotten, across any crash.',
    kept: [['The frontier lives on disk, and URLs are leased, not removed', 'crawler-queues'],
      ['A Bloom filter may say “new” on its own, never “seen”', 'crawler-bloom'],
      ['Queue a URL before marking it seen', 'crawler-restart'], ['Links for other machines wait in an outbox until acknowledged', 'crawler-split']],
    holds: 'Frontier and outbox disks survive, and the fingerprint collisions of G3 are accepted.',
    not: 'Pages nothing links to and no sitemap lists: a crawler can only find what something points at.',
    caught: 'Reconciliation: samples of known URLs, from sitemaps and seed lists, checked against the fetch log; counts of URLs into and out of every queue.',
    o: { on: ['F', 'LK', 'PE'], hot: [['LK', 'F'], ['LK', 'PE']], pill: { at: 'F', t: 'on disk until stored' } } },
  { name: 'Stored once',
    line: 'A page whose content matches one already stored is not stored again: it becomes a short revisit record that points at the first copy. Near-copies are marked.',
    kept: [['A shared index of payload digests, each registered only once its record is on disk', 'crawler-store'],
      ['Repeats become revisit records', 'crawler-store'], ['Simhash marks near-copies', 'crawler-dupes']],
    holds: 'The digest is strong enough that two different payloads never share one by accident.',
    not: 'That every near-copy is found: simhash is a heuristic, and a 3-bit threshold misses some copies and marks a few different pages. Nor that two copies stored at the same moment, before either digest is registered, become one: both are kept in full.',
    caught: 'A storage audit that counts full records sharing one digest.',
    o: { on: ['C', 'ST'], hot: [['FE', 'C'], ['C', 'ST']], pill: { at: 'C', t: 'digest, then simhash' } } },
  { name: 'Bounded memory',
    line: 'However many links pour in, every queue in memory has a cap. Overflow waits on disk, and no site can take more than its budget.',
    kept: [['A size limit on every queue between stages', 'crawler-flow'], ['The frontier spills to disk instead of blocking', 'crawler-flow'],
      ['A budget per site, scaled by how many others link to it', 'crawler-flow']],
    holds: 'There is disk to spill to; disk use is alarmed long before it is full.',
    not: 'Speed. When a stage falls behind, the crawl slows to that stage’s pace instead of crashing.',
    caught: 'Queue lengths and memory use, graphed and alarmed; budget hits counted per site.',
    o: { on: ['FE', 'LK', 'F'], hot: [['FE', 'LK'], ['LK', 'F']], pill: { at: 'LK', t: 'capped queues, budgets' } } },
];
const gchip = g => `<a class="gk" href="#crawler-contract-g${g}"><b>G${g}</b>${PROM[g - 1].name}</a>`;
// where each promise is tested: every crash point and failure that names it, so the two lists cannot drift apart
const testsOf = g => [...CRASH.flatMap((c, i) => c.keeps.includes(g) ? ['plug-' + (i + 1)] : []),
  ...FAILS.flatMap(f => f.k.includes(g) ? ['break-' + f.id] : [])];

/* ===================================================================== failure data */
// Two lessons cut the power at eight moments in the life of one URL; one breaks one part at a time.
const PL_COLS = [['F', 'Frontier', 'db'], ['S', 'Page store', 'disks'], ['U', 'Seen set', 'card'], ['P', 'Node 7', 'server']];
const PL_BASE = {
  F: [['b.html', 'queued'], ['example.org', 'due now'], ['robots.txt', '3 hours old'], ['Its 6 new links', '—']],
  S: [['Record', '—'], ['Digest index', 'lacks it']],
  U: [['b.html', 'seen'], ['c1 to c4', 'not seen']],
  P: [['Outbox', 'empty'], ['d1, d2', 'unknown']],
};
const PL_DONE = {
  F: [['b.html', 'removed'], ['example.org', 'due in 4 s'], ['robots.txt', '3 hours old'], ['Its 6 new links', 'handed on']],
  S: [['Record', 'stored'], ['Digest index', 'has it']],
  U: [['b.html', 'seen'], ['c1 to c4', 'seen']],
  P: [['Outbox', 'empty'], ['d1, d2', 'queued']],
};
const STORED = { 'S.Record': 'stored', 'S.Digest index': 'has it', 'F.example.org': 'due in 4 s' };
// Each view is [state, patch]; a patch key is "column.row". A value ending in ! is broken, in ? at risk.
const CRASH = [
  { s: 'Taken, not fetched', t: 'A fetcher dies after taking b.html, before sending the request',
    v: { crash: [PL_BASE, { 'F.b.html': 'leased?' }], after: [PL_DONE, {}],
      broken: [PL_BASE, { 'F.b.html': 'gone!', 'S.Record': 'never!' }] },
    left: 'b.html was handed to the fetcher on a lease; it is still in example.org’s queue. Nothing was sent to the site.',
    rec: 'The lease runs out after five minutes, b.html is due again at the head of its queue, and another fetcher takes it.',
    rule: 'Lease a URL to a fetcher; remove it only once its page is stored.',
    broken: 'Had the frontier removed b.html when it handed it out, the URL would exist nowhere: not queued, not stored, and already marked seen, so no later link could bring it back.',
    keeps: [4] },
  { s: 'Bytes in memory', t: 'The fetcher dies with the page in memory, before storing it',
    v: { crash: [PL_BASE, { 'F.b.html': 'leased?', 'F.example.org': 'due in 4 s', 'S.Record': 'in memory?' }], after: [PL_DONE, {}],
      broken: [PL_BASE, { 'F.b.html': 'removed!', 'F.example.org': 'due in 4 s', 'S.Record': 'never!' }] },
    left: 'example.org has served the page, but the bytes were only in the fetcher’s memory. b.html is still on lease.',
    rec: 'The lease runs out and b.html is fetched again, a full gap after the first request. The site serves the page twice; the store gets it once.',
    rule: 'A fetch counts only once its record is stored. Until then, repeating it is safe.',
    broken: 'Had b.html been removed when its bytes arrived, the crash would leave a URL the crawler believes it has and never stored.',
    keeps: [4, 3] },
  { s: 'Stored, not removed', t: 'The crash comes after the record is stored, before b.html leaves its queue',
    v: { crash: [PL_BASE, { ...STORED, 'F.b.html': 'leased?' }], after: [PL_DONE, { 'S.Record': 'plus a revisit' }],
      broken: [PL_DONE, { 'S.Record': 'stored twice!' }] },
    left: 'The record is safe in the page store and its digest is indexed, but the frontier still shows b.html on lease.',
    rec: 'b.html is fetched once more. Its payload digest is already in the index, so the second copy is written as a revisit record a few hundred bytes long that points at the first. Then b.html leaves its queue.',
    rule: 'Store, then remove from the queue. A repeat is caught by the digest, so it costs a fetch, not a second copy.',
    broken: 'Had the store skipped the digest lookup, every crash at this moment would leave two full copies of the page, and the archive would slowly fill with repeats.',
    keeps: [3, 5] },
  { s: 'Links in memory', t: 'The parser dies after finding the links, before handing any on',
    v: { crash: [PL_BASE, { ...STORED, 'F.b.html': 'leased?', 'F.Its 6 new links': 'in memory?' }], after: [PL_DONE, {}],
      broken: [PL_BASE, { ...STORED, 'F.b.html': 'removed!', 'F.Its 6 new links': 'lost!' }] },
    left: 'The page is stored. Its links existed only in the parser’s memory, and b.html is still on lease.',
    rec: 'b.html never left its queue, so it is taken again. The crawler can re-read the stored record instead of fetching it; either way the links come back and are handed on.',
    rule: 'Remove a page from its queue only after its links are handed on.',
    broken: 'Had b.html been removed once its record was stored, its six new links would be gone. Pages reachable only through b.html would never be crawled.',
    keeps: [4] },
  { s: 'Queued, not marked', t: 'The crash comes after c1 to c4 are queued, before they are marked seen',
    v: { crash: [PL_BASE, { ...STORED, 'F.b.html': 'leased?', 'F.Its 6 new links': '4 queued', 'U.c1 to c4': 'not yet?' }], after: [PL_DONE, {}],
      broken: [PL_BASE, { ...STORED, 'F.b.html': 'leased', 'U.c1 to c4': 'seen!', 'F.Its 6 new links': 'never queued!' }] },
    left: 'c1 to c4 are on disk in their hosts’ queues. The seen set has not been told yet.',
    rec: 'On restart the seen set reads the tail of the frontier’s log and adds c1 to c4. Had a link to c3 arrived first, c3 would be queued twice; the frontier skips a URL it already holds when it reaches it.',
    rule: 'Queue a URL durably, then mark it seen; after a crash, bring the seen set up to date from the queue’s log.',
    broken: 'In the other order a crash leaves c1 to c4 marked seen and queued nowhere. Every later link to them is dropped as a repeat, and they are never fetched.',
    keeps: [4, 3] },
  { s: 'Outbox', t: 'The machine crashes with d1 and d2 still waiting for node 7',
    v: { crash: [PL_DONE, { 'P.Outbox': 'd1, d2?', 'P.d1, d2': 'unknown' }], after: [PL_DONE, {}],
      broken: [PL_DONE, { 'P.Outbox': 'empty!', 'P.d1, d2': 'never heard of!' }] },
    left: 'Two of the new links, d1 and d2, are on hosts node 7 owns. They sit in this machine’s outbox on disk, in a batch not yet sent.',
    rec: 'On restart the outbox is sent again. If node 7 had received the batch before the crash, it gets it twice, and its seen set drops the repeats.',
    rule: 'Keep a link in the outbox until its owner acknowledges it. Receiving a link twice must be harmless.',
    broken: 'Had the outbox lived only in memory, d1 and d2 would vanish. Node 7 would never hear of them, and this machine would never fetch them, since it does not own their hosts.',
    keeps: [4] },
  { s: 'Restart', t: 'The whole machine restarts in the middle of a crawl',
    v: { crash: [PL_BASE, { 'F.example.org': 'due when?' }], after: [PL_BASE, { 'F.example.org': 'due in 30 s' }],
      broken: [PL_BASE, { 'F.example.org': 'due now!' }] },
    left: 'The heap of due times lived in memory. On restart the crawler no longer knows when it last asked example.org anything, or any other host.',
    rec: 'Every host starts as if it had just been fetched: due after the longest gap the crawler uses, 30 seconds here. The crawl ramps up host by host instead of all at once.',
    rule: 'After a restart, assume every host was just asked.',
    broken: 'Had every host come back due now, thousands of fetchers would hit their sites at the same instant, and a site that had been mid-gap would get two requests a moment apart.',
    keeps: [1] },
  { s: 'Old rules', t: 'The crawler restarts after two days off, with saved robots.txt copies',
    v: { crash: [PL_BASE, { 'F.robots.txt': '2 days old?' }], after: [PL_BASE, { 'F.robots.txt': 'fetched again', 'F.b.html': 'dropped by rule' }],
      broken: [PL_DONE, { 'F.robots.txt': '2 days old!', 'S.Record': 'forbidden page!' }] },
    left: 'The crawler was stopped for two days. Every saved robots.txt copy is now older than a day, and yesterday example.org started disallowing /a/.',
    rec: 'Before any fetch from example.org, the crawler sees its copy is past a day old and fetches robots.txt again. The new rule blocks b.html, so b.html is dropped, and the drop is logged with its rule.',
    rule: 'Check a copy’s age when a URL is fetched. Past a day, fetch robots.txt again before anything else.',
    broken: 'Had the crawler trusted its saved copy, it would fetch and store b.html, a page the site now forbids.',
    keeps: [2] },
];

const FAIL_GROUPS = [['site', 'Sites'], ['mach', 'Crawler machines'], ['bug', 'Bugs and clocks']];
const FAILS = [
  { id: 'slow', g: 'site', s: 'A site slows down', t: 'A site starts taking 20 seconds per page',
    o: { on: ['W'], hot: [['FE', 'W']], pill: { at: 'W', t: 'one request every 50 s' } },
    w: 'Ten times 20 seconds is past the 30-second cap, so the site gets one request about every 50 seconds. The slow request ties up one fetcher of hundreds; the heap hands the rest other hosts.',
    d: 'Response times per host, recorded with every fetch.',
    r: 'Let each host’s gap follow its response time, and keep far more hosts ready than fetchers.', k: [1] },
  { id: 'busy', g: 'site', s: 'A site says “too many”', t: 'A site answers 429 or 503 to every request',
    o: { on: ['W', 'F'], hot: [['W', 'FE']], pill: { at: 'F', t: 'gap 2×, 4×, 8× …' } },
    w: 'That is the site asking for less. Its gap doubles after each one, up to hours, and shrinks once requests succeed; a Retry-After header sets the wait directly. Failed URLs go back in the queue.',
    d: 'The status code of every response.',
    r: 'Treat 429 and 503 as a request to slow down: back off per host, keep the URLs.', k: [1, 4] },
  { id: 'trap', g: 'site', s: 'A crawler trap', t: 'A calendar page links to the next day, forever',
    o: { on: ['LK', 'F'], hot: [['LK', 'F']], pill: { at: 'F', t: 'site budget used up' } },
    w: 'Each URL really is new, so the seen set cannot help. The site’s budget can: past it, the site’s new URLs wait on disk behind everyone else’s, and a limit on path depth ends the chain.',
    d: 'URLs per site against its budget; path depth; the same path segment repeated.',
    r: 'Give each site a budget that grows with how many other sites link to it.', k: [6] },
  { id: 'robots', g: 'site', s: 'robots.txt fails', t: 'A site’s robots.txt returns a server error',
    o: { on: ['H'], hot: [['FE', 'H']], pill: { at: 'H', t: 'unknown rules: fetch nothing' } },
    w: 'The rules are unknown, so the crawler fetches nothing from that site and asks again later; its URLs wait, not vanish. If the errors last long, about 30 days in RFC 9309’s example, it may treat the file as missing or keep its last good copy.',
    d: 'The robots.txt fetch result, cached with its age.',
    r: 'Unknown rules mean no fetching.', k: [2, 4] },
  { id: 'node', g: 'mach', s: 'A machine dies', t: 'Node 7, one crawler machine of twenty, dies',
    o: { dead: ['PE'], deadEdges: [['LK', 'PE']], on: ['LK'], pill: { at: 'PE', t: 'its hosts pause' } },
    w: 'Its frontier is on its own disk, so its URLs are paused, not lost, and its hosts wait until it returns. Links the other machines find for those hosts wait in their outboxes.',
    w2: ['Gone for good', 'A machine fetches only while its lease on its hosts is renewed. Node 7’s hosts move only once its lease and the one-minute fetch timeout have run out, so even a node 7 that is alive but cut off has stopped by then.'],
    d: 'Heartbeats from every crawler machine, and lease renewals that stop.',
    r: 'Hand hosts over only once the old owner’s lease has run out.', k: [1, 4] },
  { id: 'join', g: 'mach', s: 'Machines are added', t: 'Four machines join a crawl of twenty',
    o: { on: ['PE', 'LK'], hot: [['LK', 'PE']], pill: { at: 'PE', t: 'one host in six moves' } },
    w: 'With consistent hashing the newcomers take their shares from the rest: about one host in six moves, where hash mod N would move nearly all. A moving host goes with its queue and its last fetch time.',
    d: 'The ring’s version number, carried in every hand-over.',
    r: 'Move as few hosts as possible, and never let two machines fetch one host at once.', k: [1, 4] },
  { id: 'disk', g: 'mach', s: 'Frontier disk fills', t: 'The disk holding the frontier is nearly full',
    o: { on: ['F', 'LK'], hot: [['LK', 'F']], pill: { at: 'F', t: 'add less, keep fetching' } },
    w: 'The crawler keeps fetching queued URLs, which drains the frontier, and stops adding its lowest-priority new ones. Those are dropped by rule and counted, and an alarm at 80% gives people time to add disk first.',
    d: 'Disk use per machine, alarmed well before full.',
    r: 'Shed by a stated rule and count what is shed; never fail at random.', k: [6, 4] },
  { id: 'dns', g: 'mach', s: 'DNS stalls', t: 'The crawler’s DNS resolver stops answering',
    o: { dead: ['H'], on: ['FE'], hot: [['FE', 'W']], pill: { at: 'FE', t: 'cached hosts carry on' } },
    w: 'Hosts with cached addresses keep being fetched. A URL on an uncached host waits in its queue while its lookup is retried with growing waits, and its fetcher moves on. Failed lookups are cached briefly too.',
    d: 'Lookup times and failure rates at the resolver.',
    r: 'Never block a fetcher on a lookup: resolve ahead, and cache both answers and failures.', k: [4] },
  { id: 'deploy', g: 'bug', s: 'A bad release', t: 'A parser release starts reading URLs out of scripts',
    o: { on: ['LK'], hot: [['FE', 'LK'], ['LK', 'F']], pill: { at: 'LK', t: 'new URLs per page × 10' } },
    w: 'Most of them are junk, and new URLs per page jump tenfold. Site budgets cap the damage, the jump trips an alarm, and the release is rolled back. It reached only a few machines first, so only their queues need cleaning.',
    d: 'New URLs per page, compared with the same machines yesterday.',
    r: 'Release to a few machines first and compare them with the rest.', k: [6] },
  { id: 'lease', g: 'bug', s: 'A fetch outlives its lease', t: 'A slow site holds a request open past its lease',
    o: { on: ['FE', 'F'], hot: [['F', 'FE']], pill: { at: 'FE', t: 'timeout 1 min, lease 5 min' } },
    w: 'A site sends a page a few bytes at a time, keeping the request open. Had the lease run out mid-request and the URL gone to another fetcher, the site would get two requests at once.',
    w2: ['A timeout inside the lease', 'So every fetch has a hard timeout of one minute, well inside the five-minute lease. The slow request is cut off, and its URL is due again a full gap later.'],
    d: 'Every expired lease is counted and alarmed: it means a dead fetcher, or a timeout that did not fire.',
    r: 'Enforce a fetch timeout shorter than the lease, and treat every lease that expires as a fault.', k: [1, 3] },
  { id: 'clock', g: 'bug', s: 'The clock jumps', t: 'A machine’s clock jumps forward an hour',
    o: { on: ['F', 'H'], pill: { at: 'F', t: 'gaps on a monotonic clock' } },
    w: 'Gaps are timed on the monotonic clock, which never jumps, so no host is asked early. A robots.txt copy’s age is the larger of its wall-clock and monotonic ages, so a jump only makes copies look older: a few are fetched again early, which breaks no rule.',
    d: 'The machine’s clock compared with its time servers.',
    r: 'Time gaps on a monotonic clock; when in doubt, fetch again.', k: [1, 2] },
];
const testLabel = t => {
  const [k, v] = t.split(/-(.+)/);
  return k === 'plug' ? `Crash ${v}` : (FAILS.find(f => f.id === v) || { s: v }).s;
};

/* ===================================================================== lessons */
// The overview is lesson 0. Lessons are numbered as listed here, so a number written anywhere on
// the sheet comes from this list and cannot drift when a lesson is added or split.
const SECTIONS = [
  { id: 'crawler-plan', label: 'Overview' }, { id: 'crawler-contract', label: 'The contract' },
  { id: 'crawler-numbers', label: 'The numbers' }, { id: 'crawler-frontier', label: 'The frontier' },
  { id: 'crawler-queues', label: 'Inside the frontier' }, { id: 'crawler-hosts', label: 'The host cache' },
  { id: 'crawler-robots', label: 'robots.txt' }, { id: 'crawler-seen', label: 'One spelling per URL' },
  { id: 'crawler-bloom', label: 'The Bloom filter' }, { id: 'crawler-dupes', label: 'Near-copies' },
  { id: 'crawler-store', label: 'The page store' }, { id: 'crawler-split', label: 'Many machines' },
  { id: 'crawler-flow', label: 'Backpressure' }, { id: 'crawler-plug', label: 'Pull the plug' },
  { id: 'crawler-restart', label: 'Links and restarts' }, { id: 'crawler-break', label: 'Break a part' },
  { id: 'crawler-summary', label: 'What you can build' },
];
const PARTS = [
  ['The whole system', ['crawler-plan', 'crawler-contract', 'crawler-numbers']],
  ['Fetching politely', ['crawler-frontier', 'crawler-queues', 'crawler-hosts', 'crawler-robots']],
  ['Remembering the web', ['crawler-seen', 'crawler-bloom', 'crawler-dupes', 'crawler-store']],
  ['Many machines', ['crawler-split', 'crawler-flow']],
  ['When things go wrong', ['crawler-plug', 'crawler-restart', 'crawler-break']],
  ['Wrap-up', ['crawler-summary']],
];
// A lesson is read in beats (core.js): one item of its stage at a time, its words in the panel. The
// kit numbers the lessons and writes the cards that open and close each one.
const { LN, lessonLink, tested, lesson, intro, recap } = L.kit({ sections: SECTIONS, parts: PARTS, chip: g => gchip(g) });
const ME = Book.toc.find(c => c.id === 'crawler');

const HTML = `
<section class="bp lesson" id="crawler-plan"><div class="lw"><div class="stage">
  <div data-it="intro" class="intro">
    <p class="kick">System ${ME.n} of ${Book.toc.length} · Overview</p>
    <h1>A crawler schedules hosts, not URLs</h1>
    <p class="lede">Fetching one page is one request. Fetching billions means remembering every URL ever found, fetching each one once, and never asking any site for pages faster than it can bear. The frontier hands out hosts, each on its own timer; everything else feeds it, or records what it has done.</p>
    <p class="meta-l">An overview and ${SECTIONS.length - 1} lessons · About ${ME.minutes} minutes · Opens ${ME.opens.length} building blocks · Reuses ${ME.reuses.length} from Dropbox</p>
    <p class="kick">The route</p>
    <ol class="agenda">${PARTS.slice(0, -1).map(([name, ids]) => `<li><span>${name}<span class="dim">, lessons ${LN(ids[0]) || 1} to ${LN(ids[ids.length - 1])}</span></span></li>`).join('')}</ol>
  </div>
  <figure data-it="plan" class="s-fig"><div id="cr-plan"></div><div id="cr-plan-steps"></div></figure>
  ${recap(['<b>The frontier hands out hosts, not URLs:</b> one queue per host, and a heap of when each host may next be asked.',
    '<b>A fetch is done once its page is stored.</b> Only then are its links handed on and its URL removed from the frontier.',
    '<b>Every link is spelled one way and tested against everything seen</b> before it joins a queue; links to hosts another machine owns travel to that machine.'],
    null, 'The shape follows Mercator, IRLbot and UbiCrawler, and the account of them in Introduction to Information Retrieval. Each lesson says which parts are published and which are our reconstruction.')}
</div></div></section>
${lesson('crawler-contract', `
  ${intro('crawler-contract', 'Six promises, to the sites and to the index',
    'A crawler answers to two parties. The sites it visits need it polite and obedient; the index it feeds needs every page found, fetched once and stored once. Each promise is kept by particular boxes, holds only while its assumptions do, and stops somewhere. The wording is ours.',
    PROM.map((p, i) => `<b>G${i + 1}</b>&nbsp; ${p.name}`))}
  <figure data-it="ct"><div id="cr-ct"></div></figure>
  <div data-it="card" class="brcap ctcard" id="cr-ct-card"></div>
  ${recap(['<b>Two parties, six promises:</b> two for the sites, four for the index.',
    '<b>Each promise names its keepers:</b> the mechanisms, and the lessons that open them.',
    '<b>And its limits:</b> what it holds while, and what it does not promise at all.'],
    null, 'Our wording of what a well-built crawler delivers; the rules come from Mercator, IRLbot and RFC 9309.')}`)}
${lesson('crawler-numbers', `
  ${intro('crawler-numbers', 'Politeness, not bandwidth, sets the shape',
    'Start from the page rate. Politeness turns it into thousands of hosts that must be ready at every moment, and links turn it into a hundred thousand seen-tests a second.',
    ['Little’s law sizes the fetchers', 'Politeness sizes the frontier', 'Links size the seen test', 'Same rate, bigger pages'])}
  <div data-it="num">
    <div class="kv" id="cr-num-out"></div>
    <div class="panel g-hide" id="cr-num-in" style="margin-top:22px"></div>
  </div>
  ${recap(['<b>Pages a second times seconds a fetch</b> is how many requests are open at once: about 900 for IRLbot.',
    '<b>Politeness multiplies that by the gap:</b> nearly 10,000 hosts must have a URL ready at every moment.',
    '<b>Links multiply the page rate by 62:</b> over 100,000 seen-tests a second, nearly all for URLs already known.'],
    null, 'IRLbot’s and Common Crawl’s figures are their own; fetch time and gap are sample inputs. Assumed: a host may be asked again after ten times its last fetch; the seen set covers 30 days of crawling; a Bloom filter at 1 false positive in 10,000 costs 19.2 bits a URL, and an exact fingerprint 8 bytes.')}`)}
${lesson('crawler-frontier', `
  ${intro('crawler-frontier', 'The frontier is a heap of hosts, each on its own clock',
    'One queue per host holds that host’s URLs. A heap holds one entry per queue: the moment its host may next be asked. A free fetcher always takes the host at the top of the heap.',
    ['One queue for everything', 'One queue that waits', 'A queue per host, on a heap'])}
  <figure data-it="fr">
    <div class="g-hide" style="margin-bottom:10px">
      <div class="row seg" role="group" aria-label="Queue design" id="cr-fr-mode">
        <button type="button" class="btn sm" data-m="fifo" aria-pressed="false">One queue</button>
        <button type="button" class="btn sm" data-m="wait" aria-pressed="false">One queue that waits</button>
        <button type="button" class="btn sm" data-m="heap" aria-pressed="true">A queue per host</button>
      </div>
      <label class="sl" style="margin-top:12px;max-width:420px"><span class="sl-top"><span>Gap after a fetch</span><span class="v" id="cr-fr-k-v"></span></span>
        <input type="range" id="cr-fr-k" min="1" max="20" step="1" value="10"></label>
    </div>
    <div id="cr-fr"></div>
    <div class="kv" id="cr-fr-out" style="margin-top:12px"></div>
  </figure>
  ${recap(['<b>One queue per host, one heap of hosts.</b> The heap’s top is the host whose wait ends soonest.',
    '<b>A host never sees two requests at once,</b> and between two it waits ten times its last fetch.',
    '<b>Keep many more hosts ready than fetchers,</b> or fetchers idle while hosts wait.'],
    [1], 'The queue design is Mercator’s, as the IR textbook describes it; the gap of ten times the last fetch is the textbook’s rule of thumb. The 40 URLs and five hosts are a sample.')}`)}
${lesson('crawler-queues', `
  ${intro('crawler-queues', 'Inside the frontier, one fetch at a time',
    'Front queues sort URLs by priority, back queues hold one host each, and the heap says when each back queue’s host may next be asked. Follow one fetch through all three, then watch an empty queue take on a new host.',
    ['A fetch, on lease', 'An empty queue refills', 'On disk, on lease', 'The whole algorithm'])}
  <figure data-it="fq"><div id="cr-fq"></div><div id="cr-fq-steps"></div></figure>
  <div data-it="spec" class="spec"><pre><code>front[1..F]  -- FIFO queues, by priority
back[1..B]   -- FIFO queues, one host each
heap         -- (due, back queue), one entry
             -- per back queue not in flight
due[host]    -- when a host may next be asked,
             -- kept in the host table

next():
  (due, q) = heap.pop_min()
  sleep until due        -- monotonic clock
  url = back[q].head()   -- leased, not removed
  return (url, q)

stored(url, q, took):    -- record is on disk
  back[q].remove(url)
  gap = clamp(10 * took, MIN_GAP, MAX_GAP)
  due[host_of[q]] = now() + gap
  if back[q].empty(): refill(q)  -- q may change host
  heap.push(max(now(), due[host_of[q]]), q)

refill(q):
  loop:
    f = a front queue, high priority first
    u = front[f].pop()
    b = queue_of(host(u))
    if b: back[b].push(u)     -- host has one
    else:
      host_of[q] = host(u)
      back[q].push(u); return</code></pre></div>
  ${recap(['<b>Lease, don’t remove.</b> A URL leaves its queue only once its page is stored.',
    '<b>A host’s due time lives in the host table,</b> so it outlasts its queue emptying and refilling.',
    '<b>A fetch timeout shorter than the lease</b> means a lease only runs out on a fetcher that has died.'],
    [1, 3, 4], 'Front and back queues are Mercator’s, as the IR textbook describes them; the lease and the timeout are our reconstruction of a sound design.')}`)}
${lesson('crawler-hosts', `
  ${intro('crawler-hosts', 'Two questions before the first byte: where, and may I?',
    'Every fetch needs the host’s IP address and its robots.txt rules. Both are slow to get and rarely change, so the crawler keeps them in a host cache and asks the network only when an entry is missing or too old.',
    ['A host it knows', 'A new host', 'Lookups that never block'])}
  <figure data-it="seq">
    <div class="row seg" role="group" aria-label="Scenario" id="cr-sq-scen">
      <button type="button" class="btn sm" data-s="known" aria-pressed="true">A host it knows</button>
      <button type="button" class="btn sm" data-s="new" aria-pressed="false">A new host</button>
    </div>
    <div id="cr-sq"></div>
    <div id="cr-sq-steps"></div>
  </figure>
  ${recap(['<b>Two answers before every fetch:</b> the address and the rules, each cached with its age.',
    '<b>Never block a fetcher on a lookup.</b> Resolve ahead, retry with growing waits, and cache failures too.',
    '<b>Judge the rules when fetching,</b> by a copy at most a day old.'],
    [1, 2], 'The resolver follows Mercator, as the IR textbook describes it; a day is RFC 9309’s limit on caching robots.txt.')}`)}
${lesson('crawler-robots', `
  ${intro('crawler-robots', 'The longest rule decides, and an error means wait',
    'A site’s robots.txt lists the paths a crawler may not fetch. RFC 9309 says how a path is matched against its rules, and what to do when the file cannot be read; the second matters as much as the first.',
    ['Longest match wins', 'Two wildcards', 'When the file fails', 'A failure, step by step'])}
  <figure data-it="rb">
    <div class="g-hide" style="margin-bottom:12px">
      <div class="row seg" role="group" aria-label="What the robots.txt request returned" id="cr-rb-out">
        <button type="button" class="btn sm" data-o="200" aria-pressed="true">200 with rules</button>
        <button type="button" class="btn sm" data-o="404" aria-pressed="false">404</button>
        <button type="button" class="btn sm" data-o="503" aria-pressed="false">503</button>
        <button type="button" class="btn sm" data-o="timeout" aria-pressed="false">Timeout</button>
        <button type="button" class="btn sm" data-o="redir" aria-pressed="false">Six redirects</button>
      </div>
      <label for="cr-rb-path" class="dim" style="font-size:14px;display:block;margin-top:12px">A path on shop.example</label>
      <input type="text" id="cr-rb-path" value="/private/press/2025.html" spellcheck="false" autocomplete="off">
      <div class="row" id="cr-rb-ex" style="margin-top:10px"></div>
    </div>
    <div id="cr-rb"></div>
    <div class="brcap g-hide" id="cr-rb-res" aria-live="polite"></div>
  </figure>
  <figure data-it="sf"><div id="cr-sf"></div><div id="cr-sf-steps"></div></figure>
  ${recap(['<b>The longest matching rule decides;</b> between an Allow and a Disallow of equal length, Allow.',
    '<b>A 4xx means no rules; a 5xx or a timeout means unknown rules,</b> and unknown means fetch nothing.',
    '<b>A failed robots.txt delays a site; it never loses its URLs.</b> They wait in their queue until the rules can be read.'],
    [2, 4], 'Matching and error handling as RFC 9309 states them; Crawl-delay as Google’s published interpretation describes it.')}`)}
${lesson('crawler-seen', `
  ${intro('crawler-seen', 'One spelling per URL, then a fingerprint',
    'Most links on a page lead somewhere the crawl already knows. Before a URL joins the frontier it is spelled one canonical way and reduced to a 64-bit fingerprint, so every spelling of a page meets the same test.',
    ['Same page, many spellings', 'Relative links and escapes', 'Then a fingerprint'])}
  <figure data-it="nm">
    <div class="g-hide" style="margin-bottom:12px">
      <label for="cr-nm-in" class="dim" style="font-size:14px">A link as found on a page</label>
      <input type="text" id="cr-nm-in" spellcheck="false" autocomplete="off">
      <div class="row" id="cr-nm-ex" style="margin-top:10px"></div>
    </div>
    <p class="g-only" id="cr-nm-raw"></p>
    <ol class="plan" id="cr-nm-list"></ol>
    <div class="brcap" id="cr-nm-key" aria-live="polite"></div>
  </figure>
  ${recap(['<b>One page, many spellings.</b> Normalize every link by RFC 3986’s safe rules before testing it.',
    '<b>Riskier rules are per site,</b> because they can merge URLs that really differ.',
    '<b>A 64-bit fingerprint stands in for the URL;</b> its rare collisions are a loss you choose and can count.'],
    [3], 'Normalization from RFC 3986, section 6; the collision count is the birthday bound for ten billion 64-bit fingerprints.')}`)}
${lesson('crawler-bloom', `
  ${intro('crawler-bloom', 'A few bits per URL that can say “definitely new”',
    'The seen test runs over a hundred thousand times a second, against tens of billions of URLs. A Bloom filter answers most of those tests from memory, in a few bits a URL. The trick is to trust only the answer it can give for certain.',
    ['Add and test', 'A false positive', 'The arithmetic', 'Only “new” is trusted'])}
  <figure data-it="bf">
    <div class="row g-hide" id="cr-bf-act" role="group" aria-label="Bloom filter actions" style="margin-bottom:12px">
      <button type="button" class="btn sm" data-b="add">Add the next URL</button>
      <button type="button" class="btn sm" data-b="new">Test a new URL</button>
      <button type="button" class="btn sm" data-b="old">Test an added URL</button>
      <button type="button" class="btn sm" data-b="fp">Find a false positive</button>
      <button type="button" class="btn sm" data-b="reset">Empty it</button>
    </div>
    <div id="cr-bf"></div>
    <p class="cap g-hide" id="cr-bf-cap" aria-live="polite" style="margin-top:8px"></p>
  </figure>
  <div data-it="bfm">
    <div class="kv" id="cr-bf-out"></div>
    <div class="panel g-hide" style="margin-top:22px"><div class="sliders" id="cr-bf-sl"></div></div>
  </div>
  ${recap(['<b>Any of its bits 0 means definitely new;</b> all of them 1 means only maybe seen.',
    '<b>Trust only “new”.</b> Every “maybe” goes to the exact set on disk, checked in sorted batches.',
    '<b>A false positive is a page lost for good,</b> so choose the rate for a loss you can name.'],
    [3, 4], 'Bloom filters from Bloom, 1970; the batched disk check, DRUM, is IRLbot’s; the cache of popular URLs is Mercator’s.')}`)}
${lesson('crawler-dupes', `
  ${intro('crawler-dupes', 'Different addresses, the same page',
    'Mirrors, print views, tracking parameters and boilerplate put one page at many URLs. A digest of the bytes catches exact copies. Simhash catches pages that differ only in a date or an advert.',
    ['Exact copies first', 'A hash that sees “nearly”', 'Finding the neighbours'])}
  <figure data-it="sh">
    <div class="row seg g-hide" role="group" aria-label="Page B is" id="cr-sh-ed" style="margin-bottom:12px">
      <button type="button" class="btn sm" data-e="same" aria-pressed="false">An exact copy</button>
      <button type="button" class="btn sm" data-e="date" aria-pressed="true">A new date</button>
      <button type="button" class="btn sm" data-e="ad" aria-pressed="false">A different advert</button>
      <button type="button" class="btn sm" data-e="para" aria-pressed="false">A rewritten paragraph</button>
      <button type="button" class="btn sm" data-e="other" aria-pressed="false">Another story</button>
    </div>
    <div id="cr-sh"></div>
    <div class="brcap g-hide" id="cr-sh-cap" aria-live="polite"></div>
    <details class="tv" style="margin-top:12px"><summary>Read page A and page B</summary><div class="pgrid even" style="margin-top:10px"><p id="cr-sh-a" style="font-size:15px"></p><p id="cr-sh-b" style="font-size:15px"></p></div></details>
  </figure>
  ${recap(['<b>Exact copies by digest:</b> one lookup, before anything else runs.',
    '<b>Near-copies by simhash:</b> similar pages get fingerprints a few bits apart.',
    '<b>Blocks make the search exact:</b> within 3 bits, one of four 16-bit blocks must match.'],
    [5], 'Simhash is Charikar’s; 64-bit fingerprints within 3 bits is Google’s setting, from Manku, Jain and Das Sarma.')}`)}
${lesson('crawler-store', `
  ${intro('crawler-store', 'Pages go into append-only files, and repeats become pointers',
    'Every response is appended, headers and all, as one record in a large WARC file. A repeat of content already stored becomes a short revisit record that points at the first copy, and an index says where every URL’s records live.',
    ['One file, many records', 'A revisit record', 'Data, then pointer', 'The index'])}
  <figure data-it="wc">
    <div class="row seg g-hide" role="group" aria-label="Record" id="cr-wc-pick" style="margin-bottom:12px"></div>
    <div id="cr-wc"></div>
    <pre class="spec wc-rec g-hide" style="margin-top:10px"></pre>
  </figure>
  <div data-it="hdr"><p class="kick" id="cr-wc-which"></p><pre class="spec wc-rec"></pre></div>
  <div data-it="cdx" class="spec"><pre><code>-- the CDX index: URL key, time -> where the record is
org,example)/a/b.html   20251204101500  crawl-00042.warc.gz  917331201  14882
example,mirror)/b.html  20251204101641  crawl-00042.warc.gz  917402133    611  revisit</code></pre></div>
  ${recap(['<b>Append one record per response,</b> headers and all, into big files that are never rewritten.',
    '<b>A repeat becomes a revisit record:</b> a few hundred bytes pointing at the first copy.',
    '<b>Data, then pointer.</b> A digest is registered, and a fetch counts as done, only once its record is on disk.'],
    [4, 5], 'WARC is the ISO 28500 standard; revisit records and CDX indexes are how the Internet Archive and Common Crawl use it; the shared digest index is our reconstruction.')}`)}
${lesson('crawler-split', `
  ${intro('crawler-split', 'Split the web by host, and move as few hosts as possible',
    'No single machine can hold the frontier, so hosts are divided among machines. Every URL of a host goes to the machine that owns the host, so politeness, robots.txt and DNS stay local, and only links cross the network.',
    ['Why the host is the unit', 'Hash mod N', 'A hash ring', 'Links and hand-overs'])}
  <figure data-it="why"><div id="cr-why"></div></figure>
  <figure data-it="rg">
    <div class="g-hide" style="margin-bottom:10px">
      <div class="row seg" role="group" aria-label="Assignment" id="cr-rg-mode">
        <button type="button" class="btn sm" data-m="ring" aria-pressed="true">Hash ring</button>
        <button type="button" class="btn sm" data-m="mod" aria-pressed="false">Hash mod N</button>
      </div>
      <div class="row" id="cr-rg-act" style="margin-top:10px">
        <button type="button" class="btn sm" data-a="add">Add a machine</button>
        <button type="button" class="btn sm" data-a="del">Remove a machine</button>
        <button type="button" class="btn sm" data-a="reset">Reset</button>
      </div>
      <label class="sl" style="margin-top:12px;max-width:420px"><span class="sl-top"><span>Points on the ring per machine</span><span class="v" id="cr-rg-v-v"></span></span>
        <input type="range" id="cr-rg-v" min="1" max="64" step="1" value="32"></label>
    </div>
    <div id="cr-rg"></div>
    <div class="kv" id="cr-rg-out" style="margin-top:12px"></div>
  </figure>
  ${recap(['<b>Split by host,</b> so politeness, robots.txt and DNS stay on one machine and only links travel.',
    '<b>Consistent hashing moves about 1/N of the hosts</b> when a machine joins or leaves; hash mod N moves nearly all.',
    '<b>Hand a host over on a lease:</b> the old owner stops before the new one starts.'],
    [1, 4], 'Splitting a crawl among machines by consistent hashing is UbiCrawler’s published design; the outbox and the hand-over rules are our reconstruction. The 48 hosts are a sample.')}`)}
${lesson('crawler-flow', `
  ${intro('crawler-flow', 'Links arrive faster than pages can be fetched',
    'Every page fetched yields dozens of links and several new URLs, so the work waiting grows faster than the work done. Every queue between stages gets a limit, and what happens at the limit is decided in advance.',
    ['No limits', 'Limits that block', 'Limits, and spill to disk', 'Traps and budgets'])}
  <figure data-it="fl">
    <div class="g-hide" style="margin-bottom:10px">
      <div class="row seg" role="group" aria-label="Queue policy" id="cr-fl-mode">
        <button type="button" class="btn sm" data-m="none" aria-pressed="false">No limits</button>
        <button type="button" class="btn sm" data-m="block" aria-pressed="false">Limits that block</button>
        <button type="button" class="btn sm" data-m="spill" aria-pressed="true">Limits, and spill to disk</button>
      </div>
      <label class="sl" style="margin-top:12px;max-width:420px"><span class="sl-top"><span>Parser speed, against the fetch rate</span><span class="v" id="cr-fl-p-v"></span></span>
        <input type="range" id="cr-fl-p" min="50" max="150" step="5" value="80"></label>
    </div>
    <div id="cr-fl"></div>
    <div class="kv" id="cr-fl-out" style="margin-top:12px"></div>
  </figure>
  ${recap(['<b>Every queue gets a limit,</b> and a rule for what happens there: wait, spill or shed.',
    '<b>The frontier spills to disk and never blocks,</b> because it grows by design.',
    '<b>A budget per site</b> keeps one site’s endless links from filling the frontier.'],
    [6, 4], 'Per-site budgets are IRLbot’s; the queue limits and this model are our reconstruction. Assumed: a page waiting for the parser holds 100 KB, a URL in the frontier 100 bytes and the rest of the crawler 4 GB; the limits are 2 GB of waiting pages and 4 GB of URLs; each page parsed yields 6.5 new URLs, IRLbot’s ratio.')}`)}
${lesson('crawler-plug', `
  ${intro('crawler-plug', 'Pull the plug at any moment of one fetch',
    'One fetch crosses the frontier, the page store and the seen set in a fixed order. Cut the power at four moments and see what is left behind, what recovery does with it, and what would break if the order were reversed.',
    CRASH.slice(0, 4).map(c => c.s))}
  <figure data-it="pl"><div id="cr-pl"></div><div class="key" id="cr-pl-key"></div></figure>
  ${recap(['<b>Lease a URL, and remove it only once its page is stored</b> and its links are handed on.',
    '<b>A fetch counts once its record is on disk.</b> Until then, repeating it is safe.',
    '<b>A repeat costs a fetch, not a copy:</b> the digest index turns it into a revisit record.'],
    tested(CRASH.slice(0, 4)), 'Crash points and recovery rules are our reconstruction of a sound design.', 'Promises tested here')}`)}
${lesson('crawler-restart', `
  ${intro('crawler-restart', 'Pull the plug while links are handed on, and on a restart',
    'The page is stored. Now its links go to the frontier, the seen set and another machine; then the whole machine restarts, once in the middle of a crawl and once after two days off.',
    CRASH.slice(4).map(c => c.s))}
  <figure data-it="pl"><div id="cr-rs"></div><div class="key" id="cr-rs-key"></div></figure>
  ${recap(['<b>Queue a URL durably, then mark it seen,</b> and bring the seen set up to date from the queue’s log after a crash.',
    '<b>Keep a link in the outbox until its owner acknowledges it;</b> receiving it twice must be harmless.',
    '<b>After a restart assume every host was just asked,</b> and fetch robots.txt again when a copy is past a day old.'],
    tested(CRASH.slice(4)), 'Crash points and recovery rules are our reconstruction of a sound design.', 'Promises tested here')}`)}
${lesson('crawler-break', `
  ${intro('crawler-break', 'Break a part: every failure lands on a rule',
    `${FAILS.length} failures, one at a time. Each shows what stops and what carries on, how the failure is noticed, and which rule from an earlier lesson keeps the promises.`,
    FAIL_GROUPS.map(([g, name]) => `${name}<span class="dim">, ${FAILS.filter(f => f.g === g).length} failures</span>`))}
  <figure data-it="br"><div id="cr-br"></div><div class="brcap brmeta" id="cr-br-cap"></div></figure>
  ${recap(['<b>Every failure lands on a rule</b> from an earlier lesson; none needed a new mechanism.',
    '<b>A struggling site gets fewer requests, not more,</b> and its URLs wait instead of vanishing.',
    '<b>When in doubt, wait or fetch again;</b> never fetch on rules or leases you cannot trust.'],
    tested(FAILS), 'The back-off and robots.txt rules follow Google’s and RFC 9309’s published behaviour; the rest is standard practice.', 'Promises tested here')}`)}
${lesson('crawler-summary', `
  ${intro('crawler-summary', 'What you can build now',
    'Six building blocks came out of this system. Each returns in later systems, wherever work must be scheduled fairly, remembered compactly or split across machines.', null)}
  <div data-it="cards" class="cards" id="cr-cards"></div>
  <div data-it="adds" class="sum-l">
    <h3>What a real crawler adds</h3>
    <ul class="plain">
      <li>Revisit scheduling: pages that change often are fetched again sooner, and a conditional request lets an unchanged page answer 304 instead of resending itself.</li>
      <li>Sitemaps, which list a site’s URLs with their last-change dates, as a second source of URLs.</li>
      <li>Rendering in a headless browser, for pages that build their content in JavaScript.</li>
      <li>Spam and quality scores that decide which URLs earn a place in the frontier at all.</li>
      <li>A crawl rate per site that rises while the site answers quickly and falls on errors, as Google describes for its own crawler.</li>
      <li>A published user-agent token and address ranges, so sites can tell the real crawler from impostors.</li>
    </ul>
  </div>
  <div data-it="src" class="sum-l">
    <h3>Sources</h3>
    <ul class="plain src">
      <li><a href="https://doi.org/10.1023/A:1019213109274">Mercator: a scalable, extensible web crawler</a>, Heydon and Najork, World Wide Web, 1999</li>
      <li><a href="https://nlp.stanford.edu/IR-book/html/htmledition/the-url-frontier-1.html">The URL frontier</a> and <a href="https://nlp.stanford.edu/IR-book/html/htmledition/dns-resolution-1.html">DNS resolution</a>, Introduction to Information Retrieval, Manning, Raghavan and Schütze, 2008</li>
      <li><a href="https://doi.org/10.1145/1541822.1541823">IRLbot: scaling to 6 billion pages and beyond</a>, Lee, Leonard, Wang and Loguinov, ACM Transactions on the Web, 2009 (WWW 2008)</li>
      <li><a href="https://archives.iw3c2.org/www2002/CDROM/poster/162.html">UbiCrawler: scalability and fault-tolerance issues</a>, Boldi, Codenotti, Santini and Vigna, WWW 2002</li>
      <li><a href="https://archives.iw3c2.org/www2002/CDROM/refereed/108/">Parallel crawlers</a>, Cho and Garcia-Molina, WWW 2002</li>
      <li><a href="https://www.www2007.cpsc.ucalgary.ca/papers/paper215.pdf">Detecting near-duplicates for web crawling</a>, Manku, Jain and Das Sarma, WWW 2007</li>
      <li><a href="https://doi.org/10.1145/509907.509965">Similarity estimation techniques from rounding algorithms</a>, Charikar, STOC 2002</li>
      <li><a href="https://doi.org/10.1145/362686.362692">Space/time trade-offs in hash coding with allowable errors</a>, Bloom, Communications of the ACM, 1970</li>
      <li><a href="https://www.rfc-editor.org/rfc/rfc9309">RFC 9309: Robots Exclusion Protocol</a>, IETF, 2022</li>
      <li><a href="https://www.rfc-editor.org/rfc/rfc3986#section-6">RFC 3986, section 6: normalization and comparison</a>, IETF, 2005</li>
      <li><a href="https://developers.google.com/search/docs/crawling-indexing/robots/robots_txt">How Google interprets the robots.txt specification</a>, Google Search Central</li>
      <li><a href="https://developers.google.com/search/docs/crawling-indexing/large-site-managing-crawl-budget">Managing your crawl budget</a>, Google Search Central</li>
      <li><a href="https://iipc.github.io/warc-specifications/specifications/warc-format/warc-1.1/">The WARC format 1.1</a>, IIPC (ISO 28500:2017)</li>
      <li><a href="https://blog.commoncrawl.org/blog/december-2025-crawl-archive-now-available">December 2025 crawl archive now available</a>, Common Crawl, 2025</li>
      <li><a href="https://googleblog.blogspot.com/2008/07/we-knew-web-was-big.html">We knew the web was big</a>, Alpert and Hajaj, Official Google Blog, 2008</li>
      <li><a href="https://github.com/internetarchive/heritrix3/wiki/Politeness-parameters">Politeness parameters</a>, Heritrix, the Internet Archive’s crawler</li>
    </ul>
  </div>
  <div data-it="next">${Book.nextSheet('crawler')}</div>`)}`;


/* ============================================================ the site plan */
const NODES = {
  F: { name: 'Frontier', short: 'Frontier', ic: 'db', href: 'crawler-frontier', sub: 'URLs, by host' },
  H: { name: 'Host cache', short: 'Hosts', ic: 'card', href: 'crawler-hosts', sub: 'DNS, robots.txt' },
  FE: { name: 'Fetchers', short: 'Fetchers', ic: 'server', href: 'crawler-flow', sub: '900 requests open' },
  W: { name: 'The web', short: 'Web', ic: 'globe', sub: 'example.org' },
  LK: { name: 'Links', short: 'Links', ic: 'link', href: 'crawler-seen', sub: 'seen before?' },
  C: { name: 'Content', short: 'Content', ic: 'file', href: 'crawler-dupes', sub: 'copy of a page?' },
  ST: { name: 'Page store', short: 'Store', ic: 'disks', href: 'crawler-store', sub: 'WARC files' },
  PE: { name: 'Node 7', short: 'Node 7', ic: 'server', href: 'crawler-split', sub: 'another crawler' },
};
for (const k in NODES) NODES[k].det = NODES[k].href ? String(LN(NODES[k].href)) : '';
const LAYOUT = {
  wide: { H: [0.47, 0.15], W: [0.86, 0.15], F: [0.12, 0.5], FE: [0.47, 0.5], C: [0.86, 0.5], PE: [0.12, 0.85], LK: [0.47, 0.85], ST: [0.86, 0.85] },
  tall: { H: [0.25, 0.09], W: [0.75, 0.09], F: [0.25, 0.36], FE: [0.75, 0.36], LK: [0.25, 0.63], C: [0.75, 0.63], PE: [0.25, 0.9], ST: [0.75, 0.9] },
};
const EDGES = [['F', 'FE'], ['FE', 'H'], ['FE', 'W'], ['FE', 'C'], ['C', 'ST'], ['FE', 'LK'], ['LK', 'F'], ['LK', 'PE']];
const same = (e, a, b) => (e[0] === a && e[1] === b) || (e[0] === b && e[1] === a);
const BR_SUB = { F: 'URLs, by host', H: 'DNS, robots.txt', FE: 'one per host', W: 'the sites', LK: 'seen before?', C: 'copy of a page?', ST: 'WARC files', PE: 'another crawler' };

function drawPlan(s, W, H, o) {
  const tall = W < 640;
  const lay = tall ? LAYOUT.tall : LAYOUT.wide;
  const w = tall ? Math.min(W * 0.38, 140) : clamp(W * 0.19, 150, 205), h = tall ? 70 : 60;
  const B = {};
  for (const k in lay) B[k] = { x: lay[k][0] * W, y: lay[k][1] * H, w, h };
  let out = '';
  const geo = {};
  for (const [a, b] of EDGES) {
    const rt = route(B[a], B[b], null, 4);
    geo[a + '-' + b] = rt;
    const act = o.edge && same(o.edge, a, b);
    const hot = (o.hot || []).some(e => same(e, a, b));
    const dead = (o.deadEdges || []).some(e => same(e, a, b));
    out += S.poly(rt.pts, { class: act || hot ? 'ln on' : dead ? 'ln dead' : 'ln' });
    const dirs = act ? [o.edge] : (o.hot || []).filter(e => same(e, a, b));
    for (const d of dirs) {
      const fwd = d[0] === a;
      const p = fwd ? rt.pts[rt.pts.length - 1] : rt.pts[0];
      out += S.polygon(head(p[0], p[1], fwd ? rt.ang : rt.ang0 + Math.PI, 10), { class: 'hd on' });
    }
  }
  for (const k in B) {
    const n = NODES[k], b = B[k];
    const on = (o.on || []).includes(k) || (o.edge && o.edge.includes(k));
    const dead = (o.dead || []).includes(k);
    out += S.rect(b.x - b.w / 2, b.y - b.h / 2, b.w, b.h, { rx: 6, class: 'bx f' + (on ? ' on' : '') + (dead ? ' off' : '') });
    if (tall) {
      out += ico[n.ic](b.x, b.y - 15, 24, 'ic' + (on ? ' on' : ''));
      out += S.text(b.x, b.y + 13, n.short, { class: 't-b t-s', 'text-anchor': 'middle' });
      const sub = o.sub && o.sub[k];
      if (sub && tw(sub, 13) <= b.w - 8) out += S.text(b.x, b.y + 29, sub, { class: 't-s t-dim', 'text-anchor': 'middle' });
    } else {
      const sub = (o.sub && o.sub[k]) || n.sub;
      out += ico[n.ic](b.x - b.w / 2 + 26, b.y, 30, 'ic' + (on ? ' on' : ''));
      out += S.text(b.x - b.w / 2 + 50, b.y - 4, n.name, { class: 't-b' });
      if (sub && tw(sub, 13) <= b.w - 58) out += S.text(b.x - b.w / 2 + 50, b.y + 15, sub, { class: 't-s t-dim' });
    }
    if (dead) {
      out += S.line(b.x - b.w / 2 + 6, b.y - b.h / 2 + 6, b.x + b.w / 2 - 6, b.y + b.h / 2 - 6, { class: 'cross' });
      out += S.line(b.x - b.w / 2 + 6, b.y + b.h / 2 - 6, b.x + b.w / 2 - 6, b.y - b.h / 2 + 6, { class: 'cross' });
    }
  }
  // a bubble on each box's top-right corner opens its lesson; a 46 px square inside the link takes the tap
  for (const k in B) {
    const b = B[k], n = NODES[k], x = b.x + b.w / 2 - 3, y = b.y - b.h / 2 + 3;
    if (!o.noBubbles && n.det) out += bubble(x, y, n.det, '2', n.href, tall ? 14 : 16, 46);
  }
  const label = (txt, at) => {
    const pw = tw(txt, 13, true, 500) + 18;
    const x = clamp(at[0] - pw / 2, 4, W - pw - 4), y = clamp(at[1] - 12, 4, H - 28);
    return S.rect(x, y, pw, 24, { rx: 12, class: 'pill', 'pointer-events': 'none' }) +
      S.text(x + pw / 2, y + 16.5, txt, { class: 'pill-t', 'text-anchor': 'middle', 'pointer-events': 'none' });
  };
  // a label sits on its edge as near the middle as it can while clear of every box and bubble
  const keepOut = Object.keys(B).map(k => { const b = B[k];
    return [b.x - b.w / 2 - 4, b.y - b.h / 2 - (NODES[k].det && !o.noBubbles ? 20 : 4), b.x + b.w / 2 + (NODES[k].det && !o.noBubbles ? 20 : 4), b.y + b.h / 2 + 4]; });
  const along = (pts, f) => {
    const seg = pts.slice(1).map((p, i) => Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1])), len = seg.reduce((a, b) => a + b, 0);
    let d = f * len;
    for (let i = 0; i < seg.length; i++) {
      if (d <= seg[i] || i === seg.length - 1) { const u = seg[i] ? Math.min(1, d / seg[i]) : 0; return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * u, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * u]; }
      d -= seg[i];
    }
    return pts[0];
  };
  const spot = (txt, pts) => {
    const pw = tw(txt, 13, true, 500) + 18, tries = [];
    for (const f of [0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74]) for (const dx of [0, -40, 40, -80, 80, -120, 120]) for (const dy of [0, -30, 30, -60, 60])
      tries.push({ c: along(pts, f), dx, dy, cost: Math.abs(f - 0.5) * 200 + Math.abs(dx) + Math.abs(dy) * 1.2 });
    tries.sort((a, b) => a.cost - b.cost);
    for (const t of tries) {
      const cx = t.c[0] + t.dx, cy = t.c[1] + t.dy, x = clamp(cx - pw / 2, 4, W - pw - 4), y = clamp(cy - 12, 4, H - 28);
      if (keepOut.every(k => x + pw < k[0] || x > k[2] || y + 24 < k[1] || y > k[3])) return [cx, cy];
    }
    return along(pts, 0.5);
  };
  let path = null;
  if (o.edge) {
    const key = EDGES.find(e => same(o.edge, e[0], e[1]));
    const rt = geo[key[0] + '-' + key[1]];
    path = o.edge[0] === key[0] ? rt.pts : rt.pts.slice().reverse();
    if (o.msg) out += label(o.msg, spot(o.msg, rt.pts));
  }
  if (o.pill) {
    // below the box, or above it when the box sits low, clear of the bubble on its corner
    const b = B[o.pill.at], lift = o.noBubbles ? 18 : 36;
    out += label(o.pill.t, [b.x, b.y > 0.6 * H ? b.y - b.h / 2 - lift : b.y + b.h / 2 + 18]);
  }
  s.innerHTML = out;
  if (path && o.animate !== false) token(s, path, 'tok', 800);
  const keys = [...(o.edge || []), ...(o.on || [])];
  if (!keys.length) return null;
  let c0 = H, c1 = 0;
  for (const k of keys) { c0 = Math.min(c0, B[k].y - B[k].h / 2); c1 = Math.max(c1, B[k].y + B[k].h / 2); }
  return [Math.max(0, c0 - 24), Math.min(H, c1 + 30), c0, c1];
}

const PLAN_STEPS = [
  { cap: 'One crawler machine out of twenty. Its frontier holds this machine’s share of the web’s URLs, one queue per host. Each numbered bubble opens the lesson about its box.' },
  { on: ['F'], cap: 'The top of the frontier’s heap is <code>example.org</code>. Its last page took 0.4 s, so it had to wait 4 s, and the wait is over. The head of its queue, <code>/a/b.html</code>, is leased to a fetcher, not removed.' },
  { e: ['F', 'FE'], msg: 'lease /a/b.html', cap: 'The URL goes to the fetchers, which between them hold about 900 requests open.' },
  { e: ['FE', 'H'], msg: 'example.org?', cap: 'Before a byte is sent, the fetcher asks the host cache for the site’s address and its robots.txt rules.' },
  { e: ['H', 'FE'], msg: '192.0.2.10, /a/ allowed', cap: 'Both answers are cached: the address until its DNS time-to-live runs out, the rules for up to a day. Nothing is looked up.' },
  { e: ['FE', 'W'], msg: 'GET /a/b.html', cap: 'One request to example.org, and the only one open to that host anywhere in the crawl.' },
  { e: ['W', 'FE'], msg: '200, 48 KB, 0.4 s', cap: 'The page arrives in 0.4 seconds.' },
  { e: ['FE', 'F'], msg: 'due again in 4 s', cap: '<code>example.org</code> goes back into the heap, due again in ten times that fetch: 4 seconds. Meanwhile the fetchers serve thousands of other hosts.' },
  { e: ['FE', 'C'], msg: 'digest, simhash', cap: 'The content check hashes the page. The digest is new, and no stored page has a simhash within 3 bits, so this is not a copy.' },
  { e: ['C', 'ST'], msg: 'append record', cap: 'The page is appended to the open WARC file as a response record. From this moment the fetch counts as done.' },
  { e: ['FE', 'LK'], msg: '37 links', cap: 'The parser finds 37 links. Each is resolved against the page’s address and spelled one canonical way.' },
  { on: ['LK'], pill: { at: 'LK', t: '31 seen, 6 new' }, cap: 'The seen test drops the 31 links the crawl already knows. Six are new.' },
  { e: ['LK', 'PE'], msg: '2 for node 7', cap: 'Two of the new URLs are on hosts that node 7 owns. They wait in an outbox on disk and travel in the next batch.' },
  { e: ['LK', 'F'], msg: '4 new URLs', cap: 'The other four are appended to their hosts’ queues on disk, then marked seen. Only now does <code>/a/b.html</code> leave its queue.' },
  { on: ['F', 'ST'], cap: 'Done: one request to one host, one record stored, six URLs handed on. Every box you passed has a lesson of its own.' },
];

function sitePlan(root) {
  let cur = PLAN_STEPS[0], animate = false;
  const host = root.querySelector('#cr-plan'), stepsEl = root.querySelector('#cr-plan-steps');
  const F = fig(host, (s, W, H) => {
    drawPlan(s, W, H, { edge: cur.e, msg: cur.msg, on: cur.on, pill: cur.pill, animate,
      sub: W < 640 ? null : { F: cur.e && cur.e[0] === 'FE' && cur.e[1] === 'F' ? 'example.org in 4 s' : 'URLs, by host' } });
    animate = false;
  }, { height: w => w < 640 ? 660 : clamp(w * 0.46, 400, 470),
    label: 'Site plan of a web crawler: frontier, host cache, fetchers, the web, a links stage, a content check, a page store and other crawler machines, with one URL travelling between them.' });
  stepper(stepsEl, PLAN_STEPS, (i, st) => {
    cur = st; animate = true; F.redraw();
  });
}

/* ============================================================ the contract */
function contract(root) {
  const card = root.querySelector('#cr-ct-card');
  let cur = -1;   // the promise shown; -1 for the plain plan
  const F = fig(root.querySelector('#cr-ct'), (s, W, H) => {
    drawPlan(s, W, H, { ...(cur >= 0 ? PROM[cur].o : {}), sub: W >= 640 ? BR_SUB : null, animate: false });
  }, { height: w => w < 640 ? 600 : clamp(w * 0.5, 360, 440),
    label: 'The site plan with the boxes and paths that keep the chosen promise highlighted. Each bubble opens that box’s lesson.' });
  // the card: what keeps the promise, where it stops, what catches a breach and where it is tested
  const show = () => {
    const p = PROM[cur];
    card.innerHTML = !p ? '' : `<h3><span class="cn">G${cur + 1}</span>${p.name}</h3><p class="ct-line">${p.line}</p>
      <dl class="ct">
        <dt>Kept by</dt><dd><ul class="kept">${p.kept.map(([t, h]) => `<li><a href="#${h}"><span class="pn" aria-label="Lesson ${LN(h)}">${LN(h)}</span>${t}</a></li>`).join('')}</ul></dd>
        <dt>Not promised</dt><dd>${p.not}</dd>
        <dt>Caught by</dt><dd>${p.caught}</dd>
        <dt>Tested in</dt><dd class="chips">${testsOf(cur + 1).map(t => `<a class="chip" href="#crawler-${t}">${testLabel(t)}</a>`).join('')}</dd>
      </dl>`;
    F.redraw();
  };
  SEL.contract = n => { cur = PROM[n - 1] ? n - 1 : -1; show(); };
  show();
}

/* ============================================================ numbers */
function numbers(root) {
  const inp = root.querySelector('#cr-num-in'), out = root.querySelector('#cr-num-out');
  const SL = [
    ['pages', 'Pages a day', 0, 100, 0.5, v => Math.round(10 ** (6 + 4 * v / 100)), u => (Math.log10(u) - 6) * 100 / 4, v => short(v)],
    ['kb', 'Bytes per page', 5, 500, 1, v => v, u => u, v => fmt(v) + ' KB'],
    ['t', 'Seconds per fetch', 0.1, 3, 0.1, v => v, u => u, v => fmt(v, 1) + ' s'],
    ['k', 'Gap, in fetch times', 1, 30, 1, v => v, u => u, v => fmt(v) + '×'],
    ['links', 'Links per page', 5, 150, 1, v => v, u => u, v => fmt(v)],
    ['fresh', 'New URLs per page', 0.5, 20, 0.5, v => v, u => u, v => fmt(v, 1)],
  ];
  const PRE = {
    irl: { pages: 1789 * 86400, kb: 22, t: 0.5, k: 10, links: 62, fresh: 6.5 },
    cc: { pages: 2.16e9 / 14, kb: 185, t: 0.5, k: 10, links: 62, fresh: 6.5 },
    big: { pages: 1789 * 86400 * 10, kb: 185, t: 0.5, k: 10, links: 62, fresh: 6.5 },
  };
  let val = { ...PRE.irl }, lit = -1;
  inp.innerHTML = `<div class="row seg" role="group" aria-label="Presets">
      <button type="button" class="btn sm" data-p="irl">IRLbot, 2007</button>
      <button type="button" class="btn sm" data-p="cc">Common Crawl, 2025</button>
      <button type="button" class="btn sm" data-p="big">Ten times IRLbot</button></div>
    <div class="sliders">${SL.map(([k, lab, mn, mx, st]) => `
      <label class="sl"><span class="sl-top"><span>${lab}</span><span class="v" id="cr-n-${k}-v"></span></span>
      <input type="range" id="cr-n-${k}" min="${mn}" max="${mx}" step="${st}"></label>`).join('')}</div>`;
  const setInputs = () => { for (const [k, , , , , , inv] of SL) inp.querySelector('#cr-n-' + k).value = inv(val[k]); };
  const press = p => { for (const b of inp.querySelectorAll('[data-p]')) b.setAttribute('aria-pressed', String(b.dataset.p === p)); };
  const calc = () => {
    for (const [k, , , , , , , show] of SL) inp.querySelector(`#cr-n-${k}-v`).textContent = show(val[k]);
    const R = val.pages / 86400;
    const open = R * val.t;
    const hosts = R * val.t * (1 + val.k);
    const mbit = R * val.kb * 1000 * 8 / 1e6;
    const checks = R * val.links;
    const urls = val.pages * 30 * val.fresh;
    const bloom = urls * 19.2 / 8, exact = urls * 8;
    const day = val.pages * val.kb * 1000;
    const tiles = [
      ['Pages a second', fmt(R), 'the rate everything else follows', false],
      ['Requests open at once', short(open), 'pages a second × seconds per fetch', false],
      ['Hosts ready at every moment', short(hosts), `each host gives a page every ${fmt(val.t * (1 + val.k), 1)} s`, true],
      ['Download traffic', mbit >= 1000 ? fmt(mbit / 1000, 1) + ' Gbit/s' : fmt(mbit) + ' Mbit/s', 'pages a second × bytes per page', false],
      ['Seen-tests a second', short(checks), 'far beyond one-at-a-time disk reads', true],
      ['Seen set after 30 days', bytes(bloom) + ' in RAM', `${short(urls)} URLs; ${bytes(exact)} of exact fingerprints on disk`, false],
      ['Stored a day', bytes(day), 'before compression', false],
    ];
    out.innerHTML = tiles.map(([k, v, n, hi], i) => `<div${i === lit ? ' class="on"' : ''}><div class="k">${k}</div><div class="v${hi ? ' red' : ''}">${v}</div><div class="n">${n}</div></div>`).join('');
  };
  inp.addEventListener('input', e => {
    const k = e.target.id.replace('cr-n-', '');
    const d = SL.find(x => x[0] === k);
    if (!d) return;
    val[k] = d[5](+e.target.value);
    press(''); lit = -1;
    calc();
  });
  inp.addEventListener('click', e => {
    const b = e.target.closest('[data-p]');
    if (!b) return;
    val = { ...PRE[b.dataset.p] }; lit = -1;
    press(b.dataset.p); setInputs(); calc();
  });
  SEL.num = (p, tile) => { val = { ...PRE[p] }; lit = tile; press(p); setInputs(); calc(); };
  press('irl'); setInputs(); calc();
}

/* ============================================================ the frontier */
// five hosts and how long each takes to serve a page, in hundredths of a second
const FR_HOSTS = [['example.org', 50], ['news.example', 30], ['shop.example', 80], ['blog.example', 40], ['wiki.example', 60]];
// forty URLs in the order links bring them: in runs, mostly one host at a time
const FR_URLS = [[0, 6], [1, 5], [0, 2], [2, 7], [3, 6], [1, 3], [4, 8], [2, 1], [3, 2]].flatMap(([h, n]) => Array(n).fill(h));
const FR_T = 2000, FR_N = 4;   // twenty seconds, four fetchers
function frRun(mode, k) {
  const bars = [], waits = [], free = Array(FR_N).fill(0);
  const pick = () => free.indexOf(Math.min(...free));
  if (mode === 'fifo') {
    // one queue and no check: a free fetcher takes the next URL, whatever its host
    for (const h of FR_URLS) {
      const f = pick(), t0 = free[f];
      if (t0 >= FR_T) break;
      bars.push({ h, t0, t1: t0 + FR_HOSTS[h][1] }); free[f] = t0 + FR_HOSTS[h][1];
    }
  } else if (mode === 'wait') {
    // one queue with a check: a fetcher takes the next URL, then waits until its host may be asked
    const next = FR_HOSTS.map(() => 0);
    for (const h of FR_URLS) {
      const f = pick(), t = free[f];
      if (t >= FR_T) break;
      const t0 = Math.max(t, next[h]), t1 = t0 + FR_HOSTS[h][1];
      next[h] = t1 + k * FR_HOSTS[h][1];
      if (t0 >= FR_T) { free[f] = Infinity; continue; }
      bars.push({ h, t0, t1 }); waits.push({ h, t0: t1, t1: next[h] }); free[f] = t1;
    }
  } else {
    // a queue per host and a heap: a free fetcher takes the host whose wait ended first
    const left = FR_HOSTS.map((_, h) => FR_URLS.filter(x => x === h).length), due = FR_HOSTS.map(() => 0);
    for (let t = 0; t < FR_T; t++) for (let f = 0; f < FR_N; f++) {
      if (free[f] > t) continue;
      let b = -1;
      for (let h = 0; h < FR_HOSTS.length; h++) if (left[h] && due[h] <= t && (b < 0 || due[h] < due[b])) b = h;
      if (b < 0) break;
      const t1 = t + FR_HOSTS[b][1];
      left[b]--; due[b] = t1 + k * FR_HOSTS[b][1];
      bars.push({ h: b, t0: t, t1 }); waits.push({ h: b, t0: t1, t1: due[b] }); free[f] = t1;
    }
  }
  // requests open at once to one host stack in lanes; greedy by start time uses as few lanes as the worst overlap
  const lanes = FR_HOSTS.map(() => []);
  bars.sort((a, b) => a.t0 - b.t0);
  for (const b of bars) {
    const L = lanes[b.h];
    let i = L.findIndex(e => e <= b.t0);
    if (i < 0) { i = L.length; L.push(0); }
    L[i] = b.t1; b.lane = i;
    b.over = bars.some(o => o !== b && o.h === b.h && o.t0 < b.t1 && b.t0 < o.t1);
  }
  let gap = null;
  FR_HOSTS.forEach((_, h) => {
    const mine = bars.filter(b => b.h === h);
    for (let i = 1; i < mine.length; i++) { const g = mine[i].t0 - mine[i - 1].t1; if (gap === null || g < gap) gap = g; }
  });
  return { bars, waits, lanes: lanes.map(L => L.length), done: bars.length, gap,
    most: Math.max(1, ...lanes.map(L => L.length)),
    busy: bars.reduce((a, b) => a + Math.min(b.t1, FR_T) - b.t0, 0) / (FR_N * FR_T) };
}

function frontier(root) {
  let mode = 'heap', k = 10, R = frRun(mode, k), lit = -1;
  const kIn = root.querySelector('#cr-fr-k'), kV = root.querySelector('#cr-fr-k-v'), out = root.querySelector('#cr-fr-out');
  const modeEl = root.querySelector('#cr-fr-mode');
  const top = 26, rh = 44;
  const F = fig(root.querySelector('#cr-fr'), (s, W) => {
    const lab = W < 480 ? 98 : 120, x0 = lab, x1 = W - 12, X = t => x0 + (x1 - x0) * Math.min(t, FR_T) / FR_T;
    let o = '';
    for (let t = 0; t <= 20; t += 5) {
      const x = X(t * 100);
      o += S.line(x, top - 6, x, top + rh * FR_HOSTS.length, { class: 'ln', opacity: 0.35 });
      o += S.text(x, 14, t + ' s', { class: 't-s t-dim', 'text-anchor': t === 0 ? 'start' : t === 20 ? 'end' : 'middle' });
    }
    FR_HOSTS.forEach(([n, cs], h) => {
      const y = top + h * rh;
      if (h) o += S.line(0, y, W, y, { class: 'ln', opacity: 0.35 });
      o += S.text(0, y + 18, n, { class: 't-s t-b' });
      o += S.text(0, y + 37, fmt(cs / 100, 1) + ' s a page', { class: 't-s t-dim' });
    });
    for (const w of R.waits) {
      if (w.t0 >= FR_T) continue;
      const y = top + w.h * rh + rh / 2;
      o += S.line(X(w.t0), y, X(w.t1), y, { class: 'ln dash' });
    }
    for (const b of R.bars) {
      const n = R.lanes[b.h], y0 = top + b.h * rh + 5, hh = rh - 10;
      const lh = n > 1 ? (hh - (n - 1) * 2) / n : 16, y = n > 1 ? y0 + b.lane * (lh + 2) : top + b.h * rh + rh / 2 - 8;
      o += S.rect(X(b.t0), y, Math.max(2.5, X(b.t1) - X(b.t0)), lh, { rx: 2, class: 'bx ' + (b.over ? 'on' : 'chg') });
    }
    s.innerHTML = o;
  }, { height: () => top + rh * FR_HOSTS.length + 4,
    label: 'Twenty seconds of requests to five hosts. Each bar is one request; overlapping requests to one host are stacked and marked; dashed lines are the waits between requests.' });
  const show = () => {
    R = frRun(mode, k);
    kIn.disabled = mode === 'fifo';
    kV.textContent = mode === 'fifo' ? 'not used' : `${k}× the fetch`;
    for (const b of modeEl.querySelectorAll('[data-m]')) b.setAttribute('aria-pressed', String(b.dataset.m === mode));
    const gap = R.gap === null ? '–' : R.gap < 0 ? 'none' : fmt(R.gap / 100, 1) + ' s';
    const tiles = [
      ['Pages fetched in 20 s', `${R.done} of 40`, mode === 'wait' ? 'every fetcher stuck behind one host' : mode === 'fifo' ? 'fast, and rude' : 'polite, and still busy', mode === 'wait'],
      ['Most requests at once to one host', String(R.most), R.most > 1 ? 'a burst at one site' : 'never more than one', R.most > 1],
      ['Shortest gap at one host', gap, R.gap !== null && R.gap < 0 ? 'requests overlap' : 'between two requests', R.gap !== null && R.gap < 0],
      ['Fetchers busy', fmt(R.busy * 100) + '%', mode === 'fifo' ? 'until the 40 URLs ran out' : mode === 'wait' ? 'the rest is waiting' : R.busy < 0.3 ? 'too few hosts ready' : 'of their time', mode !== 'fifo' && R.busy < 0.3],
    ];
    out.innerHTML = tiles.map(([kk, v, n, bad], i) => `<div${i === lit ? ' class="on"' : ''}><div class="k">${kk}</div><div class="v${bad ? ' red' : ''}">${v}</div><div class="n">${n}</div></div>`).join('');
    F.redraw();
  };
  modeEl.addEventListener('click', e => { const b = e.target.closest('[data-m]'); if (b) { mode = b.dataset.m; lit = -1; show(); } });
  kIn.addEventListener('input', () => { k = +kIn.value; lit = -1; show(); });
  SEL.fr = (m, kk, tile = -1) => { mode = m; k = kk; kIn.value = k; lit = tile; show(); };
  kIn.value = k;
  show();
}

// Inside the frontier: two front queues, three back queues, the heap and one fetcher, through eight moments.
// A key names what to mark: f<i>.<j> a front-queue URL, b<i>.<j> a back-queue URL, q<i> a back queue, h<i> a heap entry, fe the fetcher.
const FQ_START = {
  t: '10.0', front: [['shop.example/cart', 'blog.example/2025/12'], ['example.org/c.html', 'wiki.example/Crawler']],
  back: [['example.org', ['/a/b.html', '/about']], ['news.example', ['/world']], ['shop.example', ['/', '/sale']]],
  heap: [['10.0', 0], ['10.6', 1], ['11.5', 2]], fe: '',
};
const FQ = [
  { cap: 'Two front queues hold URLs by priority; three back queues hold one host’s URLs each. The heap has one entry per back queue: the moment its host may next be asked. The clock reads 10.0 s.', hi: ['h0'] },
  { t: '10.0', heap: [['10.6', 1], ['11.5', 2]], fe: 'example.org/a/b.html', hi: ['b0.0', 'fe'],
    cap: 'example.org is at the top of the heap, due at 10.0 s, and its time has come. A free fetcher takes the head of its queue, <code>/a/b.html</code>, on lease: the URL stays in the queue until its page is stored.' },
  { t: '10.4', back: [['example.org', ['/about']], ['news.example', ['/world']], ['shop.example', ['/', '/sale']]],
    heap: [['10.6', 1], ['11.5', 2], ['14.4', 0]], fe: '', chg: ['h2'],
    cap: 'The page took 0.4 s and is now stored, so <code>/a/b.html</code> leaves its queue. example.org goes back on the heap due at 10.4 + 10 × 0.4 = 14.4 s.' },
  { t: '10.6', back: [['example.org', ['/about']], ['news.example', ['/world']], ['shop.example', ['/', '/sale']]],
    heap: [['11.5', 2], ['14.4', 0]], fe: 'news.example/world', hi: ['b1.0', 'fe'],
    cap: 'The next top is news.example, due at 10.6 s. The fetcher sleeps until then, on the monotonic clock, and takes <code>/world</code> on lease.' },
  { t: '10.9', back: [['example.org', ['/about']], ['news.example', []], ['shop.example', ['/', '/sale']]],
    heap: [['11.5', 2], ['14.4', 0]], fe: '', hi: ['q1'],
    cap: 'Stored after 0.3 s. news.example may be asked again at 13.9 s, and the host table keeps that time. Its queue is empty now, so the queue refills from the front queues, high priority first.' },
  { t: '10.9', front: [['blog.example/2025/12'], ['example.org/c.html', 'wiki.example/Crawler']],
    back: [['example.org', ['/about']], ['news.example', []], ['shop.example', ['/', '/sale', '/cart']]],
    heap: [['11.5', 2], ['14.4', 0]], fe: '', chg: ['b2.2'], hi: ['q1'],
    cap: 'First out of the high-priority queue is <code>shop.example/cart</code>. shop.example already has a back queue, so the URL joins it there, and the refill goes on.' },
  { t: '10.9', front: [[], ['example.org/c.html', 'wiki.example/Crawler']],
    back: [['example.org', ['/about']], ['blog.example', ['/2025/12']], ['shop.example', ['/', '/sale', '/cart']]],
    heap: [['10.9', 1], ['11.5', 2], ['14.4', 0]], fe: '', chg: ['q1', 'b1.0', 'h0'],
    cap: 'blog.example has no back queue, so the empty one becomes blog.example’s. The host table has never seen blog.example, so its queue goes on the heap due now, at 10.9 s.' },
  { t: '10.9', front: [[], ['example.org/c.html', 'wiki.example/Crawler']],
    back: [['example.org', ['/about']], ['blog.example', ['/2025/12']], ['shop.example', ['/', '/sale', '/cart']]],
    heap: [['11.5', 2], ['14.4', 0]], fe: 'blog.example/2025/12', hi: ['b1.0', 'fe'],
    cap: 'The fetcher takes blog.example’s URL at once. news.example has no queue now, but its time, 13.9 s, stays in the host table: if a new URL for it arrives, its queue cannot come due any sooner.' },
].map(st => ({ ...FQ_START, ...st, hi: st.hi || [], chg: st.chg || [] }));

// lays out one state: rows of chips that wrap; returns the drawing and its height
function fqLayout(W, st) {
  const lab = W < 480 ? 96 : 120, cw = t => tw(t, 13, true) + 14, gap = 6, ch = 26;
  let o = '', y = 0;
  const mark = k => st.hi.includes(k) ? ' on' : st.chg.includes(k) ? ' chg' : '';
  const heading = t => { o += S.text(0, y + 15, t, { class: 't-s t-dim' }); y += 24; };
  const row = (label, sub, chips, key, none = 'empty') => {
    o += S.text(0, y + 17, label, { class: 't-s t-b' + (mark(key) ? ' t-hi' : '') });
    if (sub) o += S.text(0, y + 33, sub, { class: 't-s t-dim' });
    let x = lab, yy = y;
    if (!chips.length && none) o += S.text(x, yy + 17, none, { class: 't-s t-dim' });
    for (const [t, k] of chips) {
      const w = cw(t);
      if (x + w > W - 1 && x > lab) { x = lab; yy += ch + gap; }
      o += S.rect(x, yy, w, ch, { rx: 4, class: 'bx' + (mark(k) || ' f') });
      o += S.text(x + 7, yy + 17.5, t, { class: 't-m' + (st.hi.includes(k) ? ' t-hi' : '') });
      x += w + gap;
    }
    y = Math.max(yy + ch, y + (sub ? 38 : ch)) + 8;
  };
  o += S.text(0, 16, `Clock: ${st.t} s`, { class: 't-b' });
  y = 30;
  heading('Front queues, by priority');
  st.front.forEach((q, i) => row(i ? 'Low' : 'High', '', q.map((u, j) => [u, `f${i}.${j}`]), ''));
  heading('Back queues, one host each');
  st.back.forEach(([h, q], i) => row(h, '', q.map((u, j) => [u, `b${i}.${j}`]), `q${i}`));
  heading('Heap: when each queue’s host is due');
  row('Earliest first', '', st.heap.map(([d, q], i) => [`${d} s · ${st.back[q][0]}`, `h${i}`]), '');
  heading('Fetcher');
  row(st.fe ? 'Leased' : 'Free', '', st.fe ? [[st.fe, 'fe']] : [], '', 'waiting for the heap');
  return { o, H: y + 2 };
}

function frQueues(root) {
  let cur = FQ[0];
  const host = root.querySelector('#cr-fq'), stepsEl = root.querySelector('#cr-fq-steps');
  const F = fig(host, (s, W) => { s.innerHTML = fqLayout(W, cur).o; },
    { height: w => Math.max(...FQ.map(st => fqLayout(w, st).H)),
      label: 'The frontier’s front queues, back queues, heap and fetcher, as one fetch completes and an empty back queue refills.' });
  stepper(stepsEl, FQ, (i, st) => { cur = st; F.redraw(); });
}

/* ============================================================ the host cache */
function seqFig(root, { at, lanes, data, first, label }) {
  let scen = first, idx = 0, anim = false;
  const host = root.querySelector('#' + at), stepsEl = root.querySelector(`#${at}-steps`);
  const F = fig(host, (s, W, H) => {
    const list = data[scen], n = lanes.length;
    const m = n > 3 ? clamp(W * 0.1, 44, 110) : clamp(W * 0.13, 54, 130);
    const X = {};
    lanes.forEach(([k], i) => { X[k] = m + (W - 2 * m) * i / (n - 1); });
    const last = lanes[n - 1][0];
    // names are centred on their lanes; on a phone, where two would touch, lanes use their short names
    const nw = t => tw(t, 13, false, 600), gap = (W - 2 * m) / (n - 1);
    const crowded = lanes.some(([, a], i) => i > 0 && (nw(a) + nw(lanes[i - 1][1])) / 2 + 6 > gap);
    let o = '', path = null;
    for (const [k, name, ic, short] of lanes) {
      o += ico[ic](X[k], 22, 26, 'ic');
      o += S.text(X[k], 56, crowded && short ? short : name, { class: 't-b t-s', 'text-anchor': 'middle' });
      o += S.line(X[k], 66, X[k], H - 4, { class: 'ln dash' });
    }
    list.forEach(([f, t, msg, , bad], k) => {
      const y = 94 + k * 40, cur = k === idx, fut = k > idx, hot = cur || (bad && !fut);
      if (fut) o += '<g class="fut">';
      const tc = 't-m halo' + (hot ? ' t-hi' : ' t-dim') + (bad ? ' t-b' : '');
      const lw = tw(msg, 13, true);
      if (f === t) {
        // a step inside one actor: its label goes right of its box, or left; on a phone, where
        // neither side has room, it sits above the box, clear of the row before
        const x = X[f], right = f !== last && x + 12 + lw <= W - 2, left = x - 12 - lw >= 2;
        o += S.rect(x - 5, y - 12, 10, 24, { class: 'bx' + (hot ? ' on' : ' f') });
        if (right || left) o += S.text(right ? x + 12 : x - 12, y + 5, msg, { class: tc, 'text-anchor': right ? 'start' : 'end' });
        else o += S.text(clamp(x, lw / 2 + 2, W - lw / 2 - 2), y - 17, msg, { class: tc, 'text-anchor': 'middle' });
      } else {
        const x1 = X[f], x2 = X[t], dir = Math.sign(x2 - x1);
        o += S.line(x1, y, x2 - dir * 5, y, { class: 'ln ' + (hot ? 'on' : 'strong') });
        o += S.polygon(head(x2 - dir * 2, y, dir > 0 ? 0 : Math.PI, 9), { class: 'hd ' + (hot ? 'on' : 'strong') });
        o += S.text(clamp((x1 + x2) / 2, lw / 2 + 2, W - lw / 2 - 2), y - 8, msg, { class: tc, 'text-anchor': 'middle' });
        if (cur) path = [[x1, y], [x2 - dir * 5, y]];
      }
      if (fut) o += '</g>';
    });
    s.innerHTML = o;
    if (path && anim) token(s, path, 'tok', 650, 5);
    anim = false;
  }, { height: () => 94 + data[scen].length * 40, label });
  const steps = () => data[scen].map(x => ({ cap: x[3] }));
  const st = stepper(stepsEl, steps(), i => {
    idx = i; anim = true; F.redraw();
  });
  const scenEl = root.querySelector(`#${at}-scen`);
  if (scenEl) scenEl.addEventListener('click', e => {
    const b = e.target.closest('[data-s]');
    if (!b) return;
    scen = b.dataset.s;
    for (const x of root.querySelectorAll(`#${at}-scen [data-s]`)) x.setAttribute('aria-pressed', String(x === b));
    st.reset(steps());
  });
}
const HC_LANES = [['FE', 'Fetcher', 'server', 'Fetcher'], ['HC', 'Host cache', 'card', 'Cache'], ['DNS', 'Resolver', 'db', 'DNS'], ['WS', 'The site', 'globe', 'Site']];
const HC_SEQ = {
  known: [
    ['FE', 'HC', 'example.org?', 'The fetcher holds <code>/a/b.html</code> on lease. Before anything else it asks the host cache about example.org.'],
    ['HC', 'HC', 'both fresh', 'Both entries are fresh: the address has most of its DNS time-to-live left, and the robots.txt copy is 3 hours old, well inside a day.'],
    ['HC', 'FE', '192.0.2.10, allowed', 'The cache answers at once with the address and the rules’ verdict on <code>/a/b.html</code>.'],
    ['FE', 'WS', 'GET /a/b.html', 'The request goes straight to the site: no lookup, no robots.txt. Nearly every fetch looks like this.'],
    ['WS', 'FE', '200, 48 KB', 'The page arrives in 0.4 s.'],
  ],
  new: [
    ['FE', 'HC', 'shop.example?', 'A URL on a host this crawler has never fetched from: <code>shop.example/cart</code>.'],
    ['HC', 'DNS', 'shop.example', 'No address is cached, so the host cache asks the crawler’s own resolver. The fetcher is not held: it moves on to a host that is ready.'],
    ['DNS', 'HC', '198.51.100.7, 300 s', 'The address comes back with a time-to-live of 300 seconds, and the cache keeps it that long.'],
    ['HC', 'WS', 'GET /robots.txt', 'No rules are cached either, so the first request to the site is for robots.txt. It counts against the host’s gap like any other request.'],
    ['WS', 'HC', '200, 5 rules', 'The rules are parsed and cached with the time they were fetched.'],
    ['HC', 'FE', '/cart allowed', 'Now the URL can be judged: no rule disallows <code>/cart</code>.'],
    ['FE', 'WS', 'GET /cart', 'After the gap that the robots.txt request earned, the page request goes out.'],
    ['WS', 'FE', '200, 31 KB', 'The page arrives. Every later URL on shop.example finds both answers cached.'],
  ],
  fail: [
    ['FE', 'HC', 'shop.example?', 'The cached rules for shop.example are now more than a day old, so they must be fetched again before the next page.'],
    ['HC', 'WS', 'GET /robots.txt', 'The host cache asks the site for robots.txt.'],
    ['WS', 'HC', '503', 'A server error. The rules are now unknown, and RFC 9309 says a crawler must then assume the whole site is disallowed.', true],
    ['HC', 'HC', 'unknown: fetch nothing', 'The cache records the rules as unknown, with a time to ask again.', true],
    ['HC', 'FE', 'not now', 'The URL is neither fetched nor dropped. It goes back to its queue, and the host is not due again until the retry time.'],
    ['HC', 'WS', 'GET /robots.txt', 'Later the cache asks again. RFC 9309 lets a crawler that has had errors for a long time, 30 days in its example, treat the file as missing or keep its last good copy.'],
    ['WS', 'HC', '200, 5 rules', 'This time it works. The URLs that waited are fetched in their turn.'],
  ],
};
function hostSeq(root) {
  seqFig(root, { at: 'cr-sq', lanes: HC_LANES, data: { known: HC_SEQ.known, new: HC_SEQ.new }, first: 'known',
    label: 'A sequence diagram: the fetcher, the host cache, the DNS resolver and the site, and the messages between them for one fetch.' });
  // the robots.txt lesson's failure needs no resolver
  seqFig(root, { at: 'cr-sf', lanes: HC_LANES.filter(([k]) => k !== 'DNS'), data: { fail: HC_SEQ.fail }, first: 'fail',
    label: 'A sequence diagram: the fetcher, the host cache and the site, as a robots.txt request fails and is retried later.' });
}

// robots.txt for shop.example, matched the way RFC 9309 says
const RB_RULES = [['Disallow', '/private/'], ['Allow', '/private/press/'], ['Disallow', '/*.pdf$'], ['Disallow', '/search'], ['Allow', '/search/about']];
const RB_EX = ['/private/notes.html', '/private/press/2025.html', '/files/report.pdf', '/files/report.pdf?v=2', '/search?q=crawler', '/search/about', '/a/b.html'];
const rbRe = p => new RegExp('^' + p.replace(/\$$/, '').replace(/[.+?^{}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + (p.endsWith('$') ? '$' : ''));
function rbJudge(path) {
  const hits = RB_RULES.map(([k, p], i) => ({ i, k, p, n: p.length, ok: rbRe(p).test(path) })).filter(r => r.ok);
  // the longest pattern decides; between an Allow and a Disallow of equal length, Allow
  const win = hits.slice().sort((a, b) => b.n - a.n || (a.k === 'Allow' ? -1 : 1))[0] || null;
  return { hits, win, allowed: !win || win.k === 'Allow' };
}
function robots(root) {
  let outcome = '200';
  const inp = root.querySelector('#cr-rb-path'), res = root.querySelector('#cr-rb-res');
  const outEl = root.querySelector('#cr-rb-out'), exEl = root.querySelector('#cr-rb-ex');
  const path = () => { const v = inp.value.trim() || '/'; return v.startsWith('/') ? v : '/' + v; };
  const ANS = { 200: '200, with rules', 404: '404, not found', 503: '503, server error', timeout: 'no answer, timed out', redir: 'six redirects' };
  const T0 = 56;   // the rules start under two lines: the answer, and the path
  const F = fig(root.querySelector('#cr-rb'), (s, W) => {
    const p = path(), J = rbJudge(p), live = outcome === '200';
    let o = '';
    // a long path typed in is cut short, so it never runs off the drawing
    let shown = p;
    while (shown.length > 4 && tw(shown, 13, true) > W - 92) shown = shown.slice(0, -2);
    if (shown !== p) shown = shown.slice(0, -1) + '…';
    o += S.text(0, 16, 'robots.txt', { class: 't-s t-dim' }) + S.text(86, 16, ANS[outcome], { class: 't-m' + (live ? '' : ' t-hi t-b') });
    o += S.text(0, 40, 'Path', { class: 't-s t-dim' }) + S.text(86, 40, shown, { class: 't-m t-b' });
    // a 4xx, or too many redirects, means there is no file to read: draw the frame empty
    const none = outcome === '404' || outcome === 'redir';
    o += S.rect(0, T0, W, 36 + RB_RULES.length * 34 + 8, { rx: 6, class: none ? 'bx off' : 'bx' });
    if (none) o += S.text(W / 2, T0 + 26 + RB_RULES.length * 17, outcome === '404' ? 'no robots.txt, so no rules' : 'treated as missing, so no rules', { class: 't-s t-dim', 'text-anchor': 'middle' });
    else o += S.text(12, T0 + 24, 'User-agent: *', { class: 't-m' + (live ? '' : ' t-dim') });
    if (!none) RB_RULES.forEach(([k, pat], i) => {
      const y = T0 + 36 + i * 34, hit = J.hits.find(h => h.i === i), win = live && J.win && J.win.i === i;
      o += S.rect(6, y, W - 12, 30, { rx: 4, class: 'bx' + (win ? ' on' : live && hit ? ' f' : ' thin') });
      o += S.text(14, y + 20, `${k}: ${pat}`, { class: 't-m' + (win ? ' t-hi t-b' : live ? '' : ' t-dim') });
      const note = !live ? '' : win ? `decides, ${hit.n}` : hit ? `matches, ${hit.n}` : 'no match';
      if (note) o += S.text(W - 14, y + 20, note, { class: 't-s' + (win ? ' t-hi t-b' : hit ? '' : ' t-dim'), 'text-anchor': 'end' });
    });
    // the verdict, in a row of its own under the file
    const t = live ? (J.allowed ? 'allowed' : 'disallowed')
      : { 404: 'no rules: fetch anything', 503: 'rules unknown: fetch nothing', timeout: 'rules unknown: fetch nothing', redir: 'unavailable: fetch anything' }[outcome];
    const pw = tw(t, 13, true, 500) + 22, py = T0 + 36 + RB_RULES.length * 34 + 18;
    o += S.rect(W / 2 - pw / 2, py, pw, 26, { rx: 13, class: 'pill' }) + S.text(W / 2, py + 17.5, t, { class: 'pill-t', 'text-anchor': 'middle' });
    s.innerHTML = o;
  }, { height: () => T0 + 36 + RB_RULES.length * 34 + 46,
    label: 'What shop.example’s robots.txt request returned, the path being judged, and the file one rule a row, with the rules that match the path marked and the deciding rule highlighted.' });
  const show = () => {
    const p = path(), J = rbJudge(p);
    let t;
    if (outcome === '200') {
      if (!J.hits.length) t = `<b>Allowed.</b> No rule matches <code>${esc(p)}</code>, and a path no rule matches may be fetched.`;
      else if (J.hits.length === 1) t = `<b>${J.allowed ? 'Allowed' : 'Disallowed'}.</b> One rule matches: <code>${J.win.k}: ${esc(J.win.p)}</code>.`;
      else t = `<b>${J.allowed ? 'Allowed' : 'Disallowed'}.</b> ${J.hits.length} rules match; the longest, <code>${J.win.k}: ${esc(J.win.p)}</code> at ${J.win.n} characters, decides.`;
      if (/\.pdf\?/.test(p)) t += ' The query is part of what rules match, so <code>/*.pdf$</code>, which must end at <code>.pdf</code>, no longer fits.';
    } else if (outcome === '404') t = '<b>Allowed.</b> A 4xx answer means the site has no robots.txt, so there are no rules: every path may be fetched.';
    else if (outcome === 'redir') t = '<b>Allowed.</b> A crawler should follow at least five redirects to find robots.txt. After more than five it may treat the file as unavailable, like a 4xx: no rules.';
    else t = `<b>Disallowed.</b> ${outcome === '503' ? 'A server error' : 'A network timeout'} leaves the rules unknown, so the crawler assumes the whole site is disallowed until robots.txt can be fetched.`;
    res.innerHTML = t;
    for (const b of outEl.querySelectorAll('[data-o]')) b.setAttribute('aria-pressed', String(b.dataset.o === outcome));
    for (const b of exEl.querySelectorAll('[data-p]')) b.setAttribute('aria-pressed', String(b.dataset.p === p));
    F.redraw();
  };
  exEl.innerHTML = RB_EX.map(p => `<button type="button" class="btn sm" data-p="${esc(p)}" aria-pressed="false">${esc(p)}</button>`).join('');
  exEl.addEventListener('click', e => { const b = e.target.closest('[data-p]'); if (b) { inp.value = b.dataset.p; show(); } });
  outEl.addEventListener('click', e => { const b = e.target.closest('[data-o]'); if (b) { outcome = b.dataset.o; show(); } });
  inp.addEventListener('input', show);
  SEL.rb = (o, p) => { outcome = o; inp.value = p; show(); };
  show();
}

/* ============================================================ seen URLs */
// RFC 3986 normalization, one rule at a time, for a link found on http://example.org/a/b.html
const NM_BASE = 'http://example.org/a/b.html';
const NM_EX = ['HTTP://Example.ORG:80/a/./b.html#top', '../c.html?x=%7e1', 'https://example.org:443', '/a/%62.html', 'http://example.org/a%2fb'];
const URI_RE = /^(([^:/?#]+):)?(\/\/([^/?#]*))?([^?#]*)(\?([^#]*))?(#(.*))?$/;
function removeDots(path) {
  // RFC 3986, section 5.2.4
  let input = path, out = '';
  const pop = () => { out = out.replace(/\/?[^/]*$/, ''); };
  while (input) {
    if (input.startsWith('../')) input = input.slice(3);
    else if (input.startsWith('./')) input = input.slice(2);
    else if (input.startsWith('/./')) input = input.slice(2);
    else if (input === '/.') input = '/';
    else if (input.startsWith('/../')) { input = input.slice(3); pop(); }
    else if (input === '/..') { input = '/'; pop(); }
    else if (input === '.' || input === '..') input = '';
    else { const m = /^\/?[^/]*/.exec(input)[0]; out += m; input = input.slice(m.length); }
  }
  return out;
}
function nmSteps(raw) {
  let u = raw.trim();
  const steps = [];
  if (!URI_RE.exec(u)[2]) {
    // a relative link: merge it with the page's address (RFC 3986, section 5.2)
    const r = u.startsWith('//') ? 'http:' + u : u.startsWith('/') ? 'http://example.org' + u
      : u.startsWith('?') || u.startsWith('#') || !u ? NM_BASE.replace(/[?#].*$/, '') + u : 'http://example.org/a/' + u;
    steps.push(['Resolve it against the page’s address', r, false]);
    u = r;
  } else steps.push(['Resolve it against the page’s address', u, true]);
  const parts = () => { const m = URI_RE.exec(u); return { scheme: m[2] || '', auth: m[4], path: m[5] || '', query: m[7], frag: m[9] }; };
  const join = p => (p.scheme ? p.scheme + ':' : '') + (p.auth !== undefined ? '//' + p.auth : '') + p.path +
    (p.query !== undefined ? '?' + p.query : '') + (p.frag !== undefined ? '#' + p.frag : '');
  const step = (label, f) => { const p = parts(); f(p); const v = join(p); steps.push([label, v, v === u]); u = v; };
  const inPQ = (p, f) => { p.path = f(p.path); if (p.query !== undefined) p.query = f(p.query); };
  step('Lowercase the scheme and the host', p => {
    p.scheme = p.scheme.toLowerCase();
    if (p.auth !== undefined) p.auth = p.auth.replace(/[^@]*$/, h => h.toLowerCase());
  });
  step('Uppercase the hex digits of every %-escape', p => inPQ(p, s => s.replace(/%[0-9a-f]{2}/gi, x => x.toUpperCase())));
  step('Decode escapes of letters, digits and <code>-._~</code>', p => inPQ(p, s => s.replace(/%([0-9A-F]{2})/g, (x, h) => {
    const c = String.fromCharCode(parseInt(h, 16));
    return /[A-Za-z0-9\-._~]/.test(c) ? c : x;
  })));
  step('Remove . and .. segments', p => { p.path = removeDots(p.path); });
  step('Drop the default port; an empty path becomes /', p => {
    if (p.auth === undefined) return;
    p.auth = p.auth.replace(p.scheme === 'https' ? /:443$/ : p.scheme === 'http' ? /:80$/ : /$^/, '').replace(/:$/, '');
    if (!p.path) p.path = '/';
  });
  step('Drop the fragment: it never reaches the server', p => { p.frag = undefined; });
  return { steps, key: u };
}
function normalizer(root) {
  const inp = root.querySelector('#cr-nm-in'), list = root.querySelector('#cr-nm-list'), raw = root.querySelector('#cr-nm-raw');
  const key = root.querySelector('#cr-nm-key'), ex = root.querySelector('#cr-nm-ex');
  let lit = -1;
  const show = () => {
    const { steps, key: k } = nmSteps(inp.value);
    raw.innerHTML = `Found on <code>${esc(NM_BASE)}</code>, the link <code>${esc(inp.value.trim())}</code>`;
    list.innerHTML = steps.map(([t, v, same], i) => `<li${same || i === lit ? ` class="${same ? 'dim' : ''}${i === lit ? ' next' : ''}"` : ''}><b>${t}.</b> ` +
      (same ? (i ? 'No change.' : 'Already a full address.') : `<code>${esc(v)}</code>`) + '</li>').join('');
    const fp = hex(k).slice(0, 16);
    key.innerHTML = `<b>Key:</b> <code>${esc(k)}</code><br><b>Fingerprint:</b> <code>${fp.match(/.{4}/g).join(' ')}</code>, 8 bytes, the first 64 bits of its SHA-256.` +
      (k === NM_BASE ? ' This is the page’s own address: the link brings nothing new.' : '');
    for (const b of ex.querySelectorAll('[data-u]')) b.setAttribute('aria-pressed', String(b.dataset.u === inp.value));
  };
  ex.innerHTML = NM_EX.map(u => `<button type="button" class="btn sm" data-u="${esc(u)}" aria-pressed="false">${esc(u)}</button>`).join('');
  ex.addEventListener('click', e => { const b = e.target.closest('[data-u]'); if (b) { inp.value = b.dataset.u; lit = -1; show(); } });
  inp.addEventListener('input', () => { lit = -1; show(); });
  SEL.nm = (u, l = -1) => { inp.value = u; lit = l; show(); };
  inp.value = NM_EX[0];
  show();
}

// a Bloom filter small enough to see: 48 bits, 3 hashes
const BF_M = 48, BF_K = 3;
const BF_URLS = ['example.org/', 'example.org/a/b.html', 'example.org/about', 'news.example/world', 'news.example/sport', 'shop.example/cart', 'blog.example/2025/12', 'wiki.example/Crawler'];
const BF_NEW = ['example.org/contact', 'news.example/tech', 'shop.example/sale', 'wiki.example/Bloom_filter', 'blog.example/2024/01', 'news.example/weather'];
const bfPos = u => [...new Set([0, 1, 2].map(i => h32(u, i) % BF_M))].sort((a, b) => a - b);
const bfList = ps => ps.length === 1 ? `bit ${ps[0]}` : `bits ${ps.slice(0, -1).join(', ')} and ${ps[ps.length - 1]}`;
function bloom(root) {
  let n = 0, bits = new Set(), cur = null, iNew = 0, iOld = 0;
  const capEl = root.querySelector('#cr-bf-cap'), act = root.querySelector('#cr-bf-act');
  const add = () => { const u = BF_URLS[n++], ps = bfPos(u), fresh = ps.filter(p => !bits.has(p)); for (const p of ps) bits.add(p); return { u, ps, fresh }; };
  const fill = m => { n = 0; bits = new Set(); for (let i = 0; i < m; i++) add(); };
  fill(4);
  const test = u => { const ps = bfPos(u), zero = ps.filter(p => !bits.has(p)); return { u, ps, zero }; };
  const findFp = () => { for (let i = 1; i <= 500; i++) { const t = test(`example.org/p/${i}`); if (!t.zero.length) return t; } return null; };
  const F = fig(root.querySelector('#cr-bf'), (s, W) => {
    const cols = W < 520 ? 12 : 16, g = 4, c = Math.min(38, (W - (cols - 1) * g - 2) / cols), top = 30;
    let o = '';
    o += S.text(0, 18, cur ? cur.u : `${n} URL${n === 1 ? '' : 's'} added`, { class: cur ? 't-m t-b' : 't-s t-dim' });
    if (cur) o += S.text(W, 18, '→ ' + bfList(cur.ps), { class: 't-s t-dim', 'text-anchor': 'end' });
    for (let i = 0; i < BF_M; i++) {
      const x = 1 + (i % cols) * (c + g), y = top + Math.floor(i / cols) * (c + g), set = bits.has(i), hit = cur && cur.ps.includes(i);
      o += S.rect(x, y, c, c, { rx: 3, class: 'bx' + (hit ? (set ? ' on' : ' warn') : set ? ' f' : '') });
      o += S.text(x + c / 2, y + c / 2 + 4, String(i), { class: 't-s' + (hit ? ' t-hi t-b' : set ? '' : ' t-dim'), 'text-anchor': 'middle' });
    }
    s.innerHTML = o;
  }, { height: w => { const cols = w < 520 ? 12 : 16, c = Math.min(38, (w - (cols - 1) * 4 - 2) / cols); return 30 + (BF_M / cols) * (c + 4) + 2; },
    label: 'A Bloom filter of 48 bits. Filled cells are bits set to 1; the bits of the URL being added or tested are outlined.' });
  const show = html => { capEl.innerHTML = html; F.redraw(); };
  const said = {
    add: r => { const old = r.ps.length - r.fresh.length;
      return `Added <code>${r.u}</code>, which sets ${bfList(r.ps)}` +
        (old === 0 ? '.' : old === r.ps.length ? ': all of them were 1 already.' : `; ${old} of them ${old > 1 ? 'were' : 'was'} 1 already.`) +
        ` Now ${bits.size} of 48 bits are 1.`; },
    test: r => r.zero.length ? `<b>Definitely new.</b> <code>${r.u}</code> was never added: ${bfList(r.zero)} ${r.zero.length > 1 ? 'are' : 'is'} 0, and an added URL would have set ${r.zero.length > 1 ? 'them' : 'it'}.`
      : BF_URLS.slice(0, n).includes(r.u) ? `<b>Maybe seen.</b> <code>${r.u}</code> was added, so all its bits are 1. The filter cannot tell that from a coincidence, so the exact set on disk gets the last word.`
      : `<b>Maybe seen</b>, and wrongly: <code>${r.u}</code> was never added, but other URLs have set all its bits. That is a false positive.`,
    fp: r => r ? `<b>False positive.</b> <code>${r.u}</code> was never added, yet ${bfList(r.ps)} were all set by other URLs. Trusted alone, the filter would call it seen, and the page would never be fetched.`
      : `No false positive among 500 made-up URLs yet: with only ${bits.size} of 48 bits set, they are rare. Add more URLs and try again.`,
  };
  act.addEventListener('click', e => {
    const b = e.target.closest('[data-b]');
    if (!b) return;
    const a = b.dataset.b;
    if (a === 'add') {
      if (n >= BF_URLS.length) { cur = null; return show('All eight URLs are in. Test some, or look for a false positive.'); }
      cur = add(); show(said.add(cur));
    } else if (a === 'new') { cur = test(BF_NEW[iNew++ % BF_NEW.length]); show(said.test(cur)); }
    else if (a === 'old') {
      if (!n) { cur = null; return show('The filter is empty. Add a URL first.'); }
      cur = test(BF_URLS[iOld++ % n]); show(said.test(cur));
    } else if (a === 'fp') { cur = findFp(); show(said.fp(cur)); }
    else { n = 0; bits = new Set(); cur = null; iOld = 0; show('Empty: 48 bits, all 0.'); }
  });
  SEL.bf = (m, kind, u) => {
    iNew = 0; iOld = 0; cur = null;
    if (kind === 'add' && m) { fill(m - 1); cur = add(); return show(said.add(cur)); }
    fill(m);
    if (kind === 'test') { cur = test(u); return show(said.test(cur)); }
    if (kind === 'fp') { cur = findFp(); return show(said.fp(cur)); }
    show(m ? `${m} URL${m > 1 ? 's are' : ' is'} in. Add more, or test a URL.` : 'Empty: 48 bits, all 0.');
  };
  show('Four URLs are in. Each set 3 bits, chosen by 3 hashes of the URL. Add more, or test a URL.');
  // the arithmetic, at web scale
  const sl = root.querySelector('#cr-bf-sl'), out = root.querySelector('#cr-bf-out');
  sl.innerHTML = `<label class="sl"><span class="sl-top"><span>Bits per URL</span><span class="v" id="cr-bf-b-v"></span></span><input type="range" id="cr-bf-b" min="2" max="32" step="0.2" value="19.2"></label>
    <label class="sl"><span class="sl-top"><span>Hash functions, k</span><span class="v" id="cr-bf-k-v"></span></span><input type="range" id="cr-bf-k" min="1" max="16" step="1" value="13"></label>`;
  let lit = -1;
  const calc = () => {
    const b = +sl.querySelector('#cr-bf-b').value, k = +sl.querySelector('#cr-bf-k').value;
    sl.querySelector('#cr-bf-b-v').textContent = fmt(b, 1);
    sl.querySelector('#cr-bf-k-v').textContent = String(k);
    const p = (1 - Math.exp(-k / b)) ** k, best = Math.max(1, Math.round(b * Math.LN2));
    out.innerHTML = [
      ['False positives', p >= 0.01 ? fmt(p * 100, 1) + '%' : '1 in ' + short(Math.round(1 / p)), k === best ? 'at the best k for this size' : `best k here is ${best}`, p > 0.001],
      ['Filter for 30 billion URLs', bytes(30e9 * b / 8), 'in memory', false],
      ['New URLs dropped per billion, if “maybe” meant “seen”', short(p * 1e9), 'pages never fetched', true],
      ['Exact fingerprints for the same URLs', bytes(30e9 * 8), 'on disk, checked in batches', false],
    ].map(([kk, v, nn, bad], i) => `<div${i === lit ? ' class="on"' : ''}><div class="k">${kk}</div><div class="v${bad ? ' red' : ''}">${v}</div><div class="n">${nn}</div></div>`).join('');
  };
  sl.addEventListener('input', () => { lit = -1; calc(); });
  SEL.bfm = (b, k, tile = -1) => { sl.querySelector('#cr-bf-b').value = b; sl.querySelector('#cr-bf-k').value = k; lit = tile; calc(); };
  calc();
}

/* ============================================================ near-duplicates */
const SH_A = `Published 4 December 2025. The city council voted on Thursday to build a network of protected bike lanes across the old town, ending a debate that has run for almost three years. The plan links the railway station, the university and the harbour with eleven kilometres of lanes, separated from traffic by low concrete kerbs. Work on the first section, along River Street, will begin in March and should take about six months.
Supporters packed the public gallery for the vote, which passed by nineteen votes to twelve. Several shop owners on River Street had argued that removing parking spaces would drive customers away. The council promised to add delivery bays on every side street and to review the effect on trade after one year.
The scheme will cost about fourteen million euros, most of it from a national fund for urban transport. Officials expect the number of daily bike trips in the old town to double within five years, and they say the lanes will also make the narrow streets safer for children walking to school.
Cycling groups welcomed the decision but said the lanes must be wide enough for cargo bikes and wheelchairs. The council's engineers say each lane will be at least two metres wide, with a separate crossing at every junction, and that buses will keep their own lanes on the main roads. A public meeting on the detailed design will be held in the town hall in January, and residents can send comments online until the end of February.
Advertisement: Save twenty percent on winter tyres at Harbour Motors this week.`;
const SH_P2 = 'Supporters packed the public gallery for the vote, which passed by nineteen votes to twelve. Several shop owners on River Street had argued that removing parking spaces would drive customers away. The council promised to add delivery bays on every side street and to review the effect on trade after one year.';
const SH_OTHER = `Published 4 December 2025. Rescue teams spent the night searching the hills above the valley after heavy rain washed away part of the mountain road on Wednesday evening. Two cars were caught by the slide, and their four passengers were brought to safety before midnight with only minor injuries. The road, the only route to three villages, is expected to stay closed until at least the end of the month.
Engineers began inspecting the slope at first light. They say water from a blocked drain had soaked the ground for days before it gave way, and they warned that further slides are possible while the rain continues. Residents have been asked to avoid the forest paths and to report any new cracks in walls or fields.
The regional government has opened a school hall as a shelter for families who cannot reach their homes, and a ferry across the lake will run twice a day until the road reopens. Shops in the villages say they have enough food for about a week.
Advertisement: Save twenty percent on winter tyres at Harbour Motors this week.`;
// page B is page A with one edit, or another story
const SH_ED = {
  same: [],
  date: [['Published 4 December 2025.', 'Last updated 5 December 2025.']],
  ad: [['Save twenty percent on winter tyres at Harbour Motors this week.', 'Learn to sail this winter with the Harbour Sailing Club.']],
  para: [[SH_P2, 'The vote, nineteen to twelve, came after a long evening in a crowded chamber. Traders on River Street fear that losing their parking will cost them business, so the council has agreed to build delivery bays in the side streets and to measure sales again a year from now.']],
  other: null,
};
// features are pairs of words; each votes on all 64 bits, and the sign of each sum is one bit
function simhash(t) {
  const w = t.toLowerCase().match(/[a-z0-9]+/g) || [], v = new Array(64).fill(0);
  for (let i = 0; i + 1 < w.length; i++) {
    const h = hex(w[i] + ' ' + w[i + 1]);
    for (let b = 0; b < 64; b++) v[b] += (parseInt(h[b >> 2], 16) >> (3 - (b & 3))) & 1 ? 1 : -1;
  }
  return v.map(x => x > 0 ? 1 : 0);
}
const paras = t => esc(t).split('\n').join('<br><br>');
function simhashFig(root) {
  let ed = 'date';
  const fa = simhash(SH_A), da = hex(SH_A);
  const pageB = e => SH_ED[e] ? SH_ED[e].reduce((t, [a, b]) => t.replace(a, b), SH_A) : SH_OTHER;
  let fb = fa, db = da;
  const capEl = root.querySelector('#cr-sh-cap'), edEl = root.querySelector('#cr-sh-ed');
  const F = fig(root.querySelector('#cr-sh'), (s, W) => {
    const lab = 26, right = W < 420 ? 60 : 92, c = Math.min(26, (W - lab - right) / 16), top = 58;
    let o = '';
    const same = da === db;
    o += S.text(0, 16, 'Digest A', { class: 't-s t-dim' }) + S.text(W < 420 ? 64 : 76, 16, da.slice(0, 16) + '…', { class: 't-m' });
    o += S.text(0, 38, 'Digest B', { class: 't-s t-dim' }) + S.text(W < 420 ? 64 : 76, 38, db.slice(0, 16) + '…', { class: 't-m' + (same ? ' t-hi t-b' : '') });
    if (W >= 420) o += S.text(W, 27, same ? 'equal' : 'different', { class: 't-s ' + (same ? 't-hi t-b' : 't-dim'), 'text-anchor': 'end' });
    for (let j = 0; j < 4; j++) {
      const y = top + j * (2 * c + 22), yb = y + c + 4;
      let d = 0;
      for (let i = 0; i < 16; i++) {
        const b = j * 16 + i, diff = fa[b] !== fb[b], x = lab + i * c;
        if (diff) d++;
        o += S.rect(x + 1, y, c - 2, c - 2, { rx: 2, class: 'bx' + (diff ? ' on' : fa[b] ? ' f' : '') });
        o += S.rect(x + 1, yb, c - 2, c - 2, { rx: 2, class: 'bx' + (diff ? ' on' : fb[b] ? ' f' : '') });
        if (c >= 16) {
          o += S.text(x + c / 2, y + c / 2 + 3, String(fa[b]), { class: 't-s' + (diff ? ' t-hi' : ' t-dim'), 'text-anchor': 'middle' });
          o += S.text(x + c / 2, yb + c / 2 + 3, String(fb[b]), { class: 't-s' + (diff ? ' t-hi' : ' t-dim'), 'text-anchor': 'middle' });
        }
      }
      o += S.text(0, y + c / 2 + 4, 'A', { class: 't-s t-dim' }) + S.text(0, yb + c / 2 + 4, 'B', { class: 't-s t-dim' });
      o += S.text(W, y + c + 6, d ? `${d} differ${d === 1 ? 's' : ''}` : 'match', { class: 't-s' + (d ? ' t-dim' : ' t-hi t-b'), 'text-anchor': 'end' });
    }
    s.innerHTML = o;
  }, { height: w => { const c = Math.min(26, (w - 26 - (w < 420 ? 60 : 92)) / 16); return 58 + 4 * (2 * c + 22) - 18; },
    label: 'The SHA-256 digests of page A and page B, and their 64-bit simhash fingerprints in four blocks of 16 bits, with differing bits marked.' });
  const show = () => {
    const B = pageB(ed);
    fb = simhash(B); db = hex(B);
    const d = fa.reduce((n, x, i) => n + (x !== fb[i]), 0), blocks = [0, 1, 2, 3].filter(j => fa.slice(j * 16, j * 16 + 16).join('') === fb.slice(j * 16, j * 16 + 16).join('')).length;
    const bits = `${d} bit${d === 1 ? '' : 's'} of 64 differ`;
    capEl.innerHTML = ed === 'same' ? '<b>Exact copy.</b> The digests are equal, so the digest index catches page B before simhash runs, and B is stored as a revisit record.'
      : d <= 3 ? `<b>Near-copy.</b> The digests have nothing in common, but ${bits}, within the threshold of 3. ${blocks} of the 4 blocks match exactly, so an exact lookup on ${blocks > 1 ? 'any of them' : 'that block'} finds page A. B is marked as a near-copy of A.`
      : ed === 'para' ? `<b>Not marked.</b> ${bits}, more than 3, so simhash lets B through, though a reader would call it the same story. A threshold this tight misses some copies.`
      : `<b>Different pages.</b> ${bits}: about the 32 that two unrelated pages share by chance, even with the same date line and advert.`;
    root.querySelector('#cr-sh-a').innerHTML = '<b>Page A.</b> ' + paras(SH_A);
    let bh = paras(B);
    if (SH_ED[ed]) for (const [, b] of SH_ED[ed]) bh = bh.replace(esc(b), `<b>${esc(b)}</b>`);
    root.querySelector('#cr-sh-b').innerHTML = '<b>Page B.</b> ' + bh;
    for (const b of edEl.querySelectorAll('[data-e]')) b.setAttribute('aria-pressed', String(b.dataset.e === ed));
    F.redraw();
  };
  edEl.addEventListener('click', e => { const b = e.target.closest('[data-e]'); if (b) { ed = b.dataset.e; show(); } });
  SEL.sh = e => { ed = e; show(); };
  show();
}

/* ============================================================ the page store */
const WC = [
  { type: 'warcinfo', off: 0, len: 412, uri: '', hdr: `WARC/1.1
WARC-Type: warcinfo
WARC-Date: 2025-12-04T09:58:12Z
WARC-Filename: crawl-00042.warc.gz
WARC-Record-ID: <urn:uuid:8f1c2a64-7d1e-4c0b-9a52-3e6f1b0d2c77>
Content-Type: application/warc-fields
Content-Length: 183

software: examplebot/2.1
format: WARC File Format 1.1
isPartOf: crawl-2025-49
robots: obey
http-header-user-agent: examplebot/2.1 (+https://bot.example/about)` },
  { gap: '41,286 more records' },
  { type: 'request', off: 917330688, len: 513, uri: 'example.org/a/b.html', hdr: `WARC/1.1
WARC-Type: request
WARC-Record-ID: <urn:uuid:2b9e4d10-61aa-4f3e-8c2d-5a7b9e0f1c33>
WARC-Date: 2025-12-04T10:15:00Z
WARC-Target-URI: http://example.org/a/b.html
WARC-Concurrent-To: <urn:uuid:c6a1f0e2-3b4d-4e8f-a1b2-7d9c0e5f6a18>
Content-Type: application/http;msgtype=request
Content-Length: 129

GET /a/b.html HTTP/1.1
Host: example.org
User-Agent: examplebot/2.1 (+https://bot.example/about)
Accept: text/html` },
  { type: 'response', off: 917331201, len: 14882, uri: 'example.org/a/b.html', hdr: `WARC/1.1
WARC-Type: response
WARC-Record-ID: <urn:uuid:c6a1f0e2-3b4d-4e8f-a1b2-7d9c0e5f6a18>
WARC-Date: 2025-12-04T10:15:00Z
WARC-Target-URI: http://example.org/a/b.html
WARC-IP-Address: 192.0.2.10
WARC-Payload-Digest: sha1:LQ4G3K5XWZ2YV7HNAB6PDRMJ2C3TFOUE
Content-Type: application/http;msgtype=response
Content-Length: 49038

HTTP/1.1 200 OK
Content-Type: text/html; charset=utf-8
Content-Length: 48911
Last-Modified: Tue, 02 Dec 2025 16:20:00 GMT

<!doctype html>… 48,911 bytes of page` },
  { gap: '23 more records' },
  { type: 'request', off: 917401620, len: 513, uri: 'mirror.example/b.html', hdr: `WARC/1.1
WARC-Type: request
WARC-Record-ID: <urn:uuid:5e7f0a21-9c3b-4d6e-b8a4-1f2e3d4c5b60>
WARC-Date: 2025-12-04T10:16:41Z
WARC-Target-URI: http://mirror.example/b.html
WARC-Concurrent-To: <urn:uuid:9d8c7b6a-5f4e-4d3c-92b1-a0f9e8d7c6b5>
Content-Type: application/http;msgtype=request
Content-Length: 126

GET /b.html HTTP/1.1
Host: mirror.example
User-Agent: examplebot/2.1 (+https://bot.example/about)
Accept: text/html` },
  { type: 'revisit', off: 917402133, len: 611, uri: 'mirror.example/b.html', ref: 3, hdr: `WARC/1.1
WARC-Type: revisit
WARC-Record-ID: <urn:uuid:9d8c7b6a-5f4e-4d3c-92b1-a0f9e8d7c6b5>
WARC-Date: 2025-12-04T10:16:41Z
WARC-Target-URI: http://mirror.example/b.html
WARC-Profile: http://netpreserve.org/warc/1.1/revisit/identical-payload-digest
WARC-Refers-To: <urn:uuid:c6a1f0e2-3b4d-4e8f-a1b2-7d9c0e5f6a18>
WARC-Refers-To-Target-URI: http://example.org/a/b.html
WARC-Refers-To-Date: 2025-12-04T10:15:00Z
WARC-Payload-Digest: sha1:LQ4G3K5XWZ2YV7HNAB6PDRMJ2C3TFOUE
Content-Type: application/http;msgtype=response
Content-Length: 117

HTTP/1.1 200 OK
Content-Type: text/html; charset=utf-8
Content-Length: 48911

(no payload: the same bytes are in the response it refers to)` },
];
function warc(root) {
  let cur = 6;
  const pick = root.querySelector('#cr-wc-pick'), recs0 = root.querySelectorAll('.wc-rec'), which = root.querySelector('#cr-wc-which');
  const recs = WC.map((r, i) => [r, i]).filter(([r]) => !r.gap);
  const lay = W => { const two = W < 560, rh = two ? 46 : 34; let y = 0; return WC.map(r => { const at = y; y += r.gap ? 26 : rh + 4; return { y: at, h: r.gap ? 22 : rh, two }; }); };
  const F = fig(root.querySelector('#cr-wc'), (s, W) => {
    const L = lay(W), aw = 34;
    let o = '';
    WC.forEach((r, i) => {
      const { y, h, two } = L[i];
      if (r.gap) { o += S.text(12, y + 15, '⋮ ' + r.gap, { class: 't-s t-dim' }); return; }
      const on = i === cur;
      o += `<g class="hit" data-r="${i}">` + S.rect(0, y, W - aw, h, { rx: 4, class: 'bx' + (on ? ' on' : r.type === 'revisit' ? ' f' : '') });
      o += S.text(10, y + 21, r.type, { class: 't-s t-b' + (on ? ' t-hi' : '') });
      const meta = `at ${fmt(r.off)}, ${fmt(r.len)} B`;
      if (two) {
        if (r.uri) o += S.text(W - aw - 10, y + 21, r.uri, { class: 't-m', 'text-anchor': 'end' });
        o += S.text(10, y + 38, meta, { class: 't-s t-dim' });
      } else {
        if (r.uri) o += S.text(92, y + 21, r.uri, { class: 't-m' });
        o += S.text(W - aw - 10, y + 21, meta, { class: 't-s t-dim', 'text-anchor': 'end' });
      }
      o += '</g>';
    });
    // the revisit record points back at the response whose payload it repeats
    const from = WC.findIndex(r => r.ref !== undefined), to = WC[from].ref;
    const y1 = L[from].y + L[from].h / 2, y0 = L[to].y + L[to].h / 2, x = W - aw;
    o += S.path(`M${x} ${y1}H${W - 8}V${y0}H${x + 7}`, { class: 'ln ' + (cur === from || cur === to ? 'on' : 'strong') });
    o += S.polygon(head(x + 2, y0, Math.PI, 9), { class: 'hd ' + (cur === from || cur === to ? 'on' : 'strong') });
    s.innerHTML = o;
  }, { height: w => { const L = lay(w), e = L[L.length - 1]; return e.y + e.h + 2; },
    label: 'Records of one WARC file in the order written, with their offsets and lengths; the revisit record points back to the response it repeats.' });
  const show = () => {
    const r = WC[cur];
    for (const el of recs0) el.textContent = r.hdr;
    which.textContent = `The ${r.type} record${r.uri ? ' for ' + r.uri : ''}, ${fmt(r.len)} bytes`;
    for (const b of pick.querySelectorAll('[data-r]')) b.setAttribute('aria-pressed', String(+b.dataset.r === cur));
    F.redraw();
  };
  pick.innerHTML = recs.map(([r, i], j) => `<button type="button" class="btn sm" data-r="${i}" aria-pressed="false">${j + 1}. ${r.type}</button>`).join('');
  pick.addEventListener('click', e => { const b = e.target.closest('[data-r]'); if (b) { cur = +b.dataset.r; show(); } });
  root.querySelector('#cr-wc').addEventListener('click', e => { const g = e.target.closest('[data-r]'); if (g) { cur = +g.dataset.r; show(); } });
  SEL.wc = i => { cur = i; show(); };
  show();
}

/* ============================================================ many machines */
const RG_HOSTS = ['example', 'news', 'shop', 'blog', 'wiki', 'maps', 'mail', 'docs', 'photos', 'video', 'music', 'books', 'food', 'travel',
  'sport', 'games', 'cars', 'homes', 'jobs', 'art', 'health', 'science', 'school', 'kids'].flatMap(n => [n + '.example', n + '.test']);
const RG_ALL = 'ABCDEFGH';
const rgPos = s => h32(s) / 4294967296;
function rgOwners(mode, ms, v) {
  if (mode === 'mod') return RG_HOSTS.map(h => ms[h32('host:' + h) % ms.length]);
  const pts = ms.flatMap(m => Array.from({ length: v }, (_, i) => [rgPos(`${m}#${i}`), m])).sort((a, b) => a[0] - b[0]);
  return RG_HOSTS.map(h => { const p = rgPos('host:' + h); return (pts.find(x => x[0] >= p) || pts[0])[1]; });
}
function ring(root) {
  // prev: each host's owner before the last change, and how many machines there were
  let mode = 'ring', ms = ['A', 'B', 'C', 'D'], v = 32, prev = null, prevN = 0, added = '', lit = -1;
  let own = rgOwners(mode, ms, v);
  const out = root.querySelector('#cr-rg-out'), vIn = root.querySelector('#cr-rg-v'), vV = root.querySelector('#cr-rg-v-v');
  const modeEl = root.querySelector('#cr-rg-mode'), actEl = root.querySelector('#cr-rg-act');
  // the room left around the ring: a point's letter sits 22 px out from it, and must stay inside the figure
  const RM = 32;
  const geo = W => {
    const wide = W >= 560, ringOn = mode === 'ring';
    const D = ringOn ? (wide ? Math.min(250, W * 0.36) : Math.min(W - 2 * RM, 250)) : 0;
    // a short screen (a phone on its side) takes twelve smaller cells a row, so the hosts that moved and the
    // count of them fit on it together
    const gx = ringOn && wide ? D + 2 * RM + 10 : 0, gw = W - gx, cols = gw >= 420 && innerHeight >= 560 ? 8 : 12;
    const c = Math.min(40, (gw - (cols - 1) * 4) / cols), rows = Math.ceil(RG_HOSTS.length / cols);
    const gy = ringOn && !wide ? D + 2 * RM + 10 : (mode === 'mod' ? 26 : 0);
    return { wide, D, gx, gy, cols, c, rows, H: Math.max(ringOn && wide ? D + 2 * RM : 0, gy + rows * (c + 4)) };
  };
  const F = fig(root.querySelector('#cr-rg'), (s, W) => {
    const g = geo(W), moved = prev ? own.map((m, i) => m !== prev[i]) : own.map(() => false);
    let o = '';
    if (mode === 'ring') {
      const cx = g.wide ? g.D / 2 + RM : W / 2, cy = g.D / 2 + RM, r = g.D / 2;
      o += S.circle(cx, cy, r, { class: 'ln strong' });
      const at = (p, rr) => [cx + rr * Math.sin(2 * Math.PI * p), cy - rr * Math.cos(2 * Math.PI * p)];
      const named = [];   // where a point's letter is drawn: a letter that would touch one is left out
      for (const m of ms) for (let i = 0; i < v; i++) {
        const p = rgPos(`${m}#${i}`), [x0, y0] = at(p, r + 2), [x1, y1] = at(p, r + 12), hot = m === added;
        o += S.line(x0, y0, x1, y1, { class: 'ln ' + (hot ? 'on' : 'strong') });
        const [tx, ty] = at(p, r + 22);
        if ((hot || v <= 2) && !named.some(([a, b]) => Math.abs(a - tx) < 16 && Math.abs(b - ty) < 18)) {
          named.push([tx, ty]);
          o += S.text(tx, ty + 4, m, { class: 't-s t-b' + (hot ? ' t-hi' : ''), 'text-anchor': 'middle' });
        }
      }
      RG_HOSTS.forEach((h, i) => { const [x, y] = at(rgPos('host:' + h), r); o += S.circle(x, y, moved[i] ? 4.5 : 3, { class: moved[i] ? 'tok' : 'bx f' }); });
      o += S.text(cx, cy - 4, `${ms.length} machines`, { class: 't-s t-b', 'text-anchor': 'middle' });
      o += S.text(cx, cy + 14, `${v} point${v > 1 ? 's' : ''} each`, { class: 't-s t-dim', 'text-anchor': 'middle' });
    } else o += S.text(0, 16, `machine = hash(host) mod ${ms.length}`, { class: 't-m' });
    RG_HOSTS.forEach((h, i) => {
      const x = g.gx + (i % g.cols) * (g.c + 4), y = g.gy + Math.floor(i / g.cols) * (g.c + 4);
      o += S.rect(x, y, g.c, g.c, { rx: 3, class: 'bx' + (moved[i] ? ' on' : ' f') });
      o += S.text(x + g.c / 2, y + g.c / 2 + 5, own[i], { class: 't-b' + (moved[i] ? ' t-hi' : ''), 'text-anchor': 'middle' });
    });
    s.innerHTML = o;
  }, { height: w => geo(w).H, label: 'Hosts assigned to crawler machines, on a hash ring or by hash modulo the number of machines. Hosts that moved in the last change are marked.' });
  const show = () => {
    own = rgOwners(mode, ms, v);
    const moved = prev ? own.filter((m, i) => m !== prev[i]).length : 0;
    const load = ms.map(m => own.filter(x => x === m).length), even = RG_HOSTS.length / ms.length;
    // a machine that joins should take a fair share, and one that leaves gives up its own: 1/N of the hosts
    // at the larger N; a good assignment moves about that many and no more
    const least = prev ? RG_HOSTS.length / Math.max(ms.length, prevN) : 0;
    vIn.disabled = mode === 'mod';
    vV.textContent = mode === 'mod' ? 'not used' : String(v);
    for (const b of modeEl.querySelectorAll('[data-m]')) b.setAttribute('aria-pressed', String(b.dataset.m === mode));
    out.innerHTML = [
      ['Machines', String(ms.length), ms.join(' '), false],
      ['Hosts moved by the last change', prev ? `${moved} of ${RG_HOSTS.length}` : '–',
        prev ? `a fair share is ${fmt(least, 1)}` : 'add or remove a machine', !!prev && moved > 1.6 * least],
      ['Busiest machine', `${Math.max(...load)} hosts`, `an even share is ${fmt(even, 1)}`, Math.max(...load) > 1.5 * even],
    ].map(([kk, vv, nn, bad], i) => `<div${i === lit ? ' class="on"' : ''}><div class="k">${kk}</div><div class="v${bad ? ' red' : ''}">${vv}</div><div class="n">${nn}</div></div>`).join('');
    F.redraw();
  };
  const act = a => {
    const before = own.slice(), n0 = ms.length;
    if (a === 'add' && ms.length < RG_ALL.length) { added = [...RG_ALL].find(m => !ms.includes(m)); ms = [...ms, added].sort(); prev = before; prevN = n0; }
    else if (a === 'del' && ms.length > 2) { ms = ms.slice(0, -1); added = ''; prev = before; prevN = n0; }
    else if (a === 'reset') { ms = ['A', 'B', 'C', 'D']; added = ''; prev = null; }
  };
  actEl.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (b) { act(b.dataset.a); lit = -1; show(); } });
  modeEl.addEventListener('click', e => { const b = e.target.closest('[data-m]'); if (b) { mode = b.dataset.m; prev = null; added = ''; lit = -1; show(); } });
  vIn.addEventListener('input', () => { v = +vIn.value; prev = null; added = ''; lit = -1; show(); });
  SEL.rg = (m, vv, op, tile = -1) => {
    mode = m; v = vv; vIn.value = v; act('reset');
    own = rgOwners(mode, ms, v);
    if (op) act(op);
    lit = tile; show();
  };
  vIn.value = v;
  show();
}

function whyHost(root) {
  let mode = 'host';
  const F = fig(root.querySelector('#cr-why'), (s, W) => {
    const lx = Math.min(70, W * 0.18), rx = W - Math.min(110, W * 0.3), ys = [40, 120, 200], ts = [70, 170];
    const sites = ['example.org', 'news.example'];
    const links = mode === 'url' ? [[0, 0], [0, 1], [1, 0], [1, 1], [2, 0], [2, 1]] : [[0, 0], [1, 1]];
    let o = '';
    for (const [m, t] of links) o += S.line(lx + 24, ys[m], rx - 26, ts[t], { class: 'ln ' + (mode === 'url' ? 'on' : 'strong') });
    ys.forEach((y, m) => {
      o += ico.server(lx, y, 34, 'ic');
      o += S.text(lx - 26, y + 5, `N${m + 1}`, { class: 't-b', 'text-anchor': 'end' });
      if (mode === 'host' && m === 2) o += S.text(lx, y + 36, 'owns other hosts', { class: 't-s t-dim', 'text-anchor': 'middle' });
    });
    ts.forEach((y, t) => {
      o += ico.globe(rx, y, 34, 'ic');
      o += S.text(rx, y + 34, sites[t], { class: 't-s t-b', 'text-anchor': 'middle' });
      const msg = mode === 'url' ? 'three machines' : 'one machine';
      o += S.text(rx, y + 54, msg, { class: 't-s ' + (mode === 'url' ? 't-hi t-b' : 't-dim'), 'text-anchor': 'middle' });
    });
    o += S.text(W / 2, 272, mode === 'url' ? 'Each site’s gap needs all three to agree' : 'Each site’s gap is one machine’s timer', { class: 't-s' + (mode === 'url' ? ' t-hi t-b' : ''), 'text-anchor': 'middle' });
    s.innerHTML = o;
  }, { height: () => 282, label: 'Three crawler machines and two sites, with a line for each machine that may send requests to a site.' });
  SEL.why = m => { mode = m; F.redraw(); };
}

/* ============================================================ backpressure */
// six hours of one crawler machine, in ten-second steps
const FL = { F: 1800, page: 100e3, url: 100, base: 4e9, mem: 16e9, pqCap: 2e9, frCap: 4e9, fr0: 1e9, fresh: 6.5, T: 6 * 3600, dt: 10 };
function flRun(mode, pct) {
  const P = FL.F * pct / 100, capQ = FL.pqCap / FL.page, capF = FL.frCap / FL.url;
  let pq = 0, fr = FL.fr0 / FL.url, disk = 0, total = 0, dead = null, stuck = null;
  const pts = [];
  for (let t = 0; t <= FL.T; t += FL.dt) {
    let f = 0, p = 0;
    if (dead === null && stuck === null) {
      p = Math.min(P, pq / FL.dt + FL.F);
      f = FL.F;
      if (mode !== 'none') {
        // fetchers wait for room in the parse queue
        f = Math.min(FL.F, p + (capQ - pq) / FL.dt);
        p = Math.min(P, pq / FL.dt + f);
      }
      pq = Math.max(0, pq + (f - p) * FL.dt);
      fr += (FL.fresh * p - f) * FL.dt;
      if (mode === 'block' && fr >= capF) { fr = capF; stuck = t; }
      if (mode === 'spill' && fr > capF) { disk += fr - capF; fr = capF; }
      total += f * FL.dt;
    }
    const mem = FL.base + pq * FL.page + fr * FL.url;
    if (mode === 'none' && dead === null && mem >= FL.mem) dead = t;
    if (t % 60 === 0) pts.push([t, dead !== null && t > dead ? null : Math.min(mem, FL.mem), f]);
  }
  return { pts, dead, stuck, total, disk: disk * FL.url, mem: FL.base + pq * FL.page + fr * FL.url };
}
const hm = t => `${Math.floor(t / 3600)}:${String(Math.floor(t % 3600 / 60)).padStart(2, '0')}`;
function flow(root) {
  let mode = 'spill', pct = 80, R = flRun(mode, pct), lit = -1;
  const out = root.querySelector('#cr-fl-out'), pIn = root.querySelector('#cr-fl-p'), pV = root.querySelector('#cr-fl-p-v');
  const modeEl = root.querySelector('#cr-fl-mode');
  const F = fig(root.querySelector('#cr-fl'), (s, W) => {
    const x0 = 44, x1 = W - 8, X = t => x0 + (x1 - x0) * t / FL.T, ch = 110;
    let o = '';
    const panel = (y, title, max, unit, val, line) => {
      const Y = v => y + 32 + ch - ch * v / max;
      o += S.text(0, y + 12, title, { class: 't-s t-b' });
      for (const g of [0, max / 2, max]) { o += S.line(x0, Y(g), x1, Y(g), { class: 'ln', opacity: 0.35 }); o += S.text(x0 - 6, Y(g) + 4, unit(g), { class: 't-s t-dim', 'text-anchor': 'end' }); }
      // the machine's limit is a threshold, drawn in ink: carmine is kept for the crash or stall that meets it
      if (line) { o += S.line(x0, Y(line[0]), x1, Y(line[0]), { class: 'thr' }); o += S.text(x1, Y(line[0]) - 5, line[1], { class: 't-s t-dim', 'text-anchor': 'end' }); }
      let d = '', pen = false;
      for (const pt of R.pts) {
        const v = val(pt);
        if (v === null) { pen = false; continue; }
        d += (pen ? 'L' : 'M') + r1(X(pt[0])) + ' ' + r1(Y(v)); pen = true;
      }
      o += S.path(d, { class: 'ln strong', 'stroke-width': 2 });
      return Y;
    };
    const Ym = panel(0, 'Memory in use', 16e9, g => fmt(g / 1e9) + ' GB', pt => pt[1], [16e9, 'the machine’s 16 GB']);
    const Yf = panel(ch + 52, 'Pages fetched a second', 2000, g => short(g), pt => pt[2], null);
    for (let h = 0; h <= 6; h++) o += S.text(X(h * 3600), 2 * ch + 52 + 52, h + ' h', { class: 't-s t-dim', 'text-anchor': h === 0 ? 'start' : h === 6 ? 'end' : 'middle' });
    const mark = (t, txt) => {
      const x = X(t), y = Ym(mode === 'none' ? 16e9 : R.mem);
      o += S.line(x - 7, y - 7, x + 7, y + 7, { class: 'cross' }) + S.line(x - 7, y + 7, x + 7, y - 7, { class: 'cross' });
      // centred on the cross when it fits, beside it near an edge; above it when the 16 GB line leaves
      // room, else below: the words never sit on the line they mark
      const w = tw(txt, 13, false, 600), mid = x - w / 2 >= 0 && x + w / 2 <= W, up = y - Ym(16e9) > 40;
      const [tx, anc] = mid ? [x, 'middle'] : x < W / 2 ? [x + 12, 'start'] : [x - 12, 'end'];
      o += S.text(tx, up ? y - 14 : y + (mid ? 24 : 21), txt, { class: 't-s t-hi t-b', 'text-anchor': anc });
      o += S.line(x, Yf(2000), x, Yf(0), { class: 'ln dead' });
    };
    if (R.dead !== null) mark(R.dead, `out of memory at ${hm(R.dead)}`);
    if (R.stuck !== null) mark(R.stuck, `stuck at ${hm(R.stuck)}`);
    s.innerHTML = o;
  }, { height: () => 2 * 110 + 52 + 52 + 8,
    label: 'Two charts over six hours: the crawler machine’s memory in use against its 16 GB, and the pages it fetches a second.' });
  const show = () => {
    R = flRun(mode, pct);
    pV.textContent = `${pct}%`;
    for (const b of modeEl.querySelectorAll('[data-m]')) b.setAttribute('aria-pressed', String(b.dataset.m === mode));
    const state = R.dead !== null ? ['Crashed', `out of memory at ${hm(R.dead)}`, true]
      : R.stuck !== null ? ['Stuck', 'the frontier refuses URLs, so the parser waits, so the fetchers wait', true]
      : pct < 100 ? ['Running', 'at the parser’s pace', false] : ['Running', 'at full speed', false];
    out.innerHTML = [
      ['After six hours', state[0], state[1], state[2]],
      ['Pages fetched', short(R.total), 'in six hours', false],
      ['Frontier spilled to disk', mode === 'spill' ? bytes(R.disk) : '–', mode === 'spill' ? 'read back as queues drain' : 'no spilling', false],
    ].map(([kk, vv, nn, bad], i) => `<div${i === lit ? ' class="on"' : ''}><div class="k">${kk}</div><div class="v${bad ? ' red' : ''}">${vv}</div><div class="n">${nn}</div></div>`).join('');
    F.redraw();
  };
  modeEl.addEventListener('click', e => { const b = e.target.closest('[data-m]'); if (b) { mode = b.dataset.m; lit = -1; show(); } });
  pIn.addEventListener('input', () => { pct = +pIn.value; lit = -1; show(); });
  SEL.fl = (m, p, tile = -1) => { mode = m; pct = p; pIn.value = p; lit = tile; show(); };
  pIn.value = pct;
  show();
}

const SEL = {};

/* ============================================================ pull the plug */
const MARKS = { '!': 'bad', '?': 'warn', '+': 'chg' };
const unmark = v => v.replace(/[!?+]$/, '');
function plBoard(base, patch) {
  const b = {};
  for (const [c] of PL_COLS) b[c] = base[c].map(r => r.slice());
  for (const [k, v] of Object.entries(patch)) {
    const c = k.slice(0, 1), key = k.slice(2);
    const row = b[c].find(r => r[0] === key);
    if (row) row[1] = v; else b[c].push([key, v]);
  }
  return b;
}
function plState(c, view) {
  const d = CRASH[c].v[view];
  const b = plBoard(d[0], d[1]);
  if (view === 'after') {   // mark every cell that recovery changed
    const was = plBoard(...CRASH[c].v.crash);
    for (const [col] of PL_COLS) for (const r of b[col]) {
      const w = was[col].find(x => x[0] === r[0]);
      if (!w || unmark(w[1]) !== unmark(r[1])) r[1] = unmark(r[1]) + '+';
    }
  }
  return b;
}
function plLayout(W, b) {
  const cols = W >= 720 ? 4 : 2, gap = 12, cw = (W - (cols - 1) * gap - 2) / cols;
  const stacked = cw < 230, rh = stacked ? 40 : 28, rg = 4, hh = 34;
  const rows = Math.max(...PL_COLS.map(([c]) => b[c].length));
  const colH = hh + rows * (rh + rg), top = 96, bands = 4 / cols;
  return { cols, gap, cw, stacked, rh, rg, hh, colH, top, H: top + bands * colH + (bands - 1) * 14 + 2 };
}
const PL_GROUPS = [['One fetch', 0, 4], ['Its links', 4, 6], ['Restarts', 6, 8]];
// Two copies of one figure: the fetch in one lesson, its links and the restarts in the next. A beat
// sets the crash point and the view; a moment tapped on the timeline opens that crash point's beats.
function plugFig(root, at, first) {
  const host = root.querySelector('#' + at), keyEl = root.querySelector(`#${at}-key`);
  let cur = first, view = 'crash';
  const F = fig(host, (s, W) => {
    const b = plState(cur, view), g = plLayout(W, b), n = CRASH.length;
    let o = '';
    const x0 = 22, x1 = W - 22, X = i => x0 + (x1 - x0) * i / (n - 1), ty = 44;
    o += S.line(x0, ty, x1, ty, { class: 'ln strong' });
    PL_GROUPS.forEach(([name, a, z], j) => {
      if (j) { const m = (X(a - 1) + X(a)) / 2; o += S.line(m, 6, m, ty + 14, { class: 'ln dash' }); }
      const l = j ? (X(a - 1) + X(a)) / 2 : 0, r = j < PL_GROUPS.length - 1 ? (X(z - 1) + X(z)) / 2 : W;
      o += S.text((l + r) / 2, 16, name, { class: 't-s t-dim', 'text-anchor': 'middle' });
    });
    // each moment's hit area is a 48 px band reaching halfway to its neighbours (26 px at most), so
    // a tap never lands on the wrong number
    const half = Math.min((x1 - x0) / (2 * (n - 1)), 26);
    CRASH.forEach((c, i) => {
      const x = X(i), on = i === cur;
      const l = i > 0 ? x - half : Math.max(0, x - 26), r = i < n - 1 ? x + half : Math.min(W, x + 26);
      o += `<g class="hit" data-c="${i}">` + S.rect(l, ty - 24, r - l, 48, { fill: 'transparent' }) +
        S.circle(x, ty, 13, { class: 'bx' + (on ? ' on' : ' f') }) +
        S.text(x, ty + 5, String(i + 1), { class: 't-s t-b' + (on ? ' t-hi' : ''), 'text-anchor': 'middle' }) + '</g>';
    });
    const title = `${cur + 1}. ${CRASH[cur].s}`, tw0 = tw(title, 13, false, 600);
    o += S.text(clamp(X(cur), tw0 / 2 + 1, W - tw0 / 2 - 1), ty + 36, title, { class: 't-s t-b t-hi', 'text-anchor': 'middle' });
    // the frontier, the page store, the seen set and node 7, and what each holds
    PL_COLS.forEach(([c, name, ic], k) => {
      const x = 1 + (k % g.cols) * (g.cw + g.gap), y = g.top + Math.floor(k / g.cols) * (g.colH + 14);
      o += ico[ic](x + 13, y + 13, 22, 'ic');
      o += S.text(x + 32, y + 18, name, { class: 't-b t-s' });
      b[c].forEach(([key, val], r) => {
        const m = /[!?+]$/.exec(val), kind = m ? MARKS[m[0]] : '', v = unmark(val);
        const ry = y + g.hh + r * (g.rh + g.rg);
        o += S.rect(x, ry, g.cw, g.rh, { rx: 4, class: 'bx' + (kind === 'bad' ? ' on' : kind ? ' ' + kind : '') });
        const vc = 't-m' + (kind === 'bad' ? ' t-hi t-b' : kind === 'chg' ? ' t-b' : '');
        if (g.stacked) {
          o += S.text(x + 8, ry + 16, key, { class: 't-s t-dim' });
          o += S.text(x + 8, ry + 33, v, { class: vc });
        } else {
          o += S.text(x + 10, ry + 19, key, { class: 't-s t-dim' });
          o += S.text(x + g.cw - 10, ry + 19, v, { class: vc, 'text-anchor': 'end' });
        }
      });
    });
    s.innerHTML = o;
  }, { height: w => plLayout(w, plState(cur, view)).H,
    label: 'A timeline of eight crash points in the life of one URL, and the state of the frontier, the page store, the seen set and node 7 at the chosen point.' });
  const show = () => {
    const used = new Set(), b = plState(cur, view);
    for (const [col] of PL_COLS) for (const [, v] of b[col]) { const m = /[!?+]$/.exec(v); if (m) used.add(m[0]); }
    keyEl.innerHTML = [['+', 'chg', 'changed by recovery'], ['?', 'warn', 'at risk'], ['!', 'bad', 'broken']]
      .filter(([m]) => used.has(m)).map(([, k, t]) => `<span><i class="sw ${k}"></i>${t}</span>`).join('');
    F.redraw();
  };
  host.addEventListener('click', e => { const g = e.target.closest('[data-c]'); if (g) location.hash = '#crawler-plug-' + (+g.dataset.c + 1); });
  show();
  return (n, v) => { if (CRASH[n - 1]) { cur = n - 1; view = v; show(); } };
}
function plug(root) {
  SEL.plugA = plugFig(root, 'cr-pl', 0);
  SEL.plugB = plugFig(root, 'cr-rs', 4);
}

/* ============================================================ break a part */
function breakIt(root) {
  const capEl = root.querySelector('#cr-br-cap');
  let cur = FAILS[0];
  const F = fig(root.querySelector('#cr-br'), (s, W, H) => {
    drawPlan(s, W, H, { ...cur.o, sub: W >= 640 ? BR_SUB : null, noBubbles: true, animate: false });
  }, { height: w => w < 640 ? 600 : clamp(w * 0.5, 360, 440), label: 'The site plan with the chosen failure crossed out and the path that carries on highlighted.' });
  // what the failure is, what stops and the rule are the beat's words; the drawing's caption says how
  // it is noticed and which promises the rule keeps
  const show = () => {
    capEl.innerHTML = `<p class="meta"><b>Noticed by:</b> ${cur.d}</p><p class="keeps"><span class="dim">Keeps</span>${cur.k.map(gchip).join('')}</p>`;
    F.redraw();
  };
  SEL.brk = id => { const f = FAILS.find(x => x.id === id); if (f) { cur = f; show(); } };
  show();
}

/* ============================================================ parts bin */
const INV = {
  frontier: 'Keep one queue per host and a heap of when each host may next be asked. A free worker always takes the host whose wait ended first, so politeness and throughput come from one mechanism.',
  bloom: 'A few bits per item answer “definitely new” or “maybe seen”. Trust only the “new”: send every “maybe” to an exact check, or write down the loss you accept.',
  partitioning: 'Split the work by the unit that must have one owner, here the host. Consistent hashing moves about 1/N of the units when a machine joins or leaves.',
  'dns-cache': 'Keep slow answers that rarely change in a cache with their age, look them up before they are needed, and cache failures too. An unknown answer means wait, not guess.',
  simhash: 'Fingerprints in which similar inputs differ in few bits. Cut them into blocks, and exact lookups on the blocks find every neighbour within a few bits.',
  backpressure: 'Give every queue a limit and decide in advance what happens at it: block, spill to disk or shed by a written rule. A queue that grows by design must spill, never block.',
};
function cards(root) {
  const me = Book.toc.find(c => c.id === 'crawler');
  const name = id => (Book.blocks.find(b => b[0] === id) || [id, '', id])[2];
  root.querySelector('#cr-cards').innerHTML = me.opens.map(id => {
    const later = Book.laterChips(id, 'crawler');
    return `<div class="card"><h3><a href="#${me.at[id]}">${esc(name(id))}</a></h3><p>${esc(INV[id] || '')}</p>` +
      `<p class="later">${later ? 'Comes back in ' + later : 'Specific to crawlers, for now'}</p></div>`;
  }).join('');
}

/* ============================================================ the beats */
// Every lesson's beats, in reading order. A beat names the stage item it shows, its words, and the
// call that puts the item's figure in the state the words describe. Every number quoted is what
// that state of the figure shows.
const { stepTo, seqTo, seqBeats, nextBeat } = L;
const sel = (k, ...a) => () => SEL[k](...a);

function lessonBeats(root) {
  const B = (id, list) => L.beats(root.querySelector('#' + id), list);

  B('crawler-plan', [
    { it: 'intro' },
    ...PLAN_STEPS.map((p, i) => ({ it: 'plan', text: p.cap, go: () => stepTo(root, 'cr-plan-steps', i), ...(i ? {} : { kick: 'One URL, from the frontier and back' }) })),
    { it: 'recap' },
  ]);

  B('crawler-contract', [
    { it: 'intro' },
    ...PROM.flatMap((p, i) => [
      { it: 'ct', id: `crawler-contract-g${i + 1}`, kick: `G${i + 1} · ${p.name}`, text: p.line, go: sel('contract', i + 1) },
      { it: 'card', kick: `G${i + 1} · Holds while`, text: p.holds, go: sel('contract', i + 1) },
    ]),
    { it: 'ct', kind: 'rule', go: sel('contract', 0),
      text: '<b>Write each promise so that it can be tested.</b> “Polite” alone cannot be checked; “one request at a time, and a gap of ten times the last response” can, from the fetch logs. The last three lessons test every promise by breaking things.' },
    { it: 'recap' },
  ]);

  B('crawler-numbers', [
    { it: 'intro' },
    { it: 'num', kick: '1 · Little’s law', go: sel('num', 'irl', 1),
      text: 'IRLbot fetched about 1,789 pages a second, and a fetch takes about half a second. Pages a second times seconds a fetch is how many requests are open at any moment: about 895. That sizes the fetchers.' },
    { it: 'num', kick: '2 · Politeness', go: sel('num', 'irl', 2),
      text: 'Each host gives one page per fetch and gap: half a second, then ten times that, 5.5 s in all. So about 9,840 hosts must have a URL ready at every moment, or fetchers sit idle while the hosts they could ask wait out their gaps.' },
    { it: 'num', kind: 'rule', go: sel('num', 'irl', 2),
      text: '<b>Size the frontier in hosts, not URLs.</b> A billion URLs on a hundred hosts cannot keep a thousand fetchers busy.' },
    { it: 'num', kick: '3 · Links', go: sel('num', 'irl', 4),
      text: 'IRLbot parsed 394 billion links out of 6.38 billion pages, about 62 a page. At its rate that is 111,000 seen-tests a second, nearly all for URLs already known: far too many to answer with one disk read each.' },
    { it: 'num', go: sel('num', 'irl', 5),
      text: 'Over 30 days, 6.5 new URLs a page add up to 30 billion URLs to remember. A Bloom filter at 19.2 bits a URL holds them in 72 GB of memory; exact 8-byte fingerprints take 241 GB, on disk.' },
    { it: 'num', kick: '4 · Same rate, bigger pages', go: sel('num', 'cc', 3),
      text: 'Common Crawl’s December 2025 crawl also fetched about 1,790 pages a second. But it stores about 185 KB a page, uncompressed, against IRLbot’s 22 KB: 2.6 Gbit/s of downloads, and 28.5 TB a day.' },
    { it: 'num', go: sel('num', 'big', 2),
      text: 'Ten times IRLbot’s rate needs ten times everything: about 98,000 hosts ready at every moment and 1.1 million seen-tests a second. The bandwidth, 26.5 Gbit/s, is the easy part.' },
    { it: 'num', kind: 'rule', go: sel('num', 'irl', -1),
      text: '<b>Politeness, not bandwidth, sets the shape.</b> Every number here grows with the page rate, but the ones that hurt are the hosts that must be ready and the seen-tests a second.' },
    { it: 'num', kind: 'try', go: sel('num', 'irl', -1),
      text: 'Drag the inputs, or pick a preset. A longer gap multiplies the hosts that must be ready; more links per page multiply the seen-tests.' },
    { it: 'recap' },
  ]);

  B('crawler-frontier', [
    { it: 'intro' },
    { it: 'fr', kick: '1 · One queue for everything', go: sel('fr', 'fifo', 10, 1),
      text: 'Four fetchers, five hosts, twenty seconds, and 40 URLs that arrive the way links bring them, bunched by host. Each bar is one request. With one queue, a free fetcher takes the next URL whatever its host, and up to 4 requests hit one host at once.' },
    { it: 'fr', go: sel('fr', 'fifo', 10, 2),
      text: 'Carmine bars overlap another request to the same host. All 40 pages are fetched quickly, but in bursts that a small site feels, and bursts like these get crawlers blocked.' },
    { it: 'fr', kick: '2 · One queue that waits', go: sel('fr', 'wait', 10, 0),
      text: 'So make the queue wait its turn: a fetcher takes the next URL, then sleeps until that URL’s host may be asked again. Politeness holds, but URLs come bunched by host, so every fetcher ends up waiting on the same one: 7 pages in twenty seconds.' },
    { it: 'fr', go: sel('fr', 'wait', 10, 3),
      text: 'The dashed lines are the waits, ten times each fetch: a host that took 0.5 s is left alone for 5 s. The fetchers are busy 4% of the time, queued behind one host while the URLs of four others sit further back.' },
    { it: 'fr', kick: '3 · A queue per host', go: sel('fr', 'heap', 10, 0),
      text: 'Now one queue per host, and a heap that holds each host’s next allowed time. A free fetcher takes the host whose wait ended first. No host ever sees two requests at once, and 22 pages are fetched, three times as many.' },
    { it: 'fr', go: sel('fr', 'heap', 10, 3),
      text: 'The fetchers are still idle most of the time, busy 13%, because five hosts are far too few: when every host is waiting out its gap, a free fetcher has nowhere to go.' },
    { it: 'fr', kind: 'rule', go: sel('fr', 'heap', 10, 3),
      text: '<b>Keep many more hosts ready than there are fetchers.</b> Mercator kept about three back queues per fetcher thread, so another host was nearly always ready.' },
    { it: 'fr', go: sel('fr', 'heap', 1, 0),
      text: 'Shrink the gap to one fetch time and all 40 pages are fetched, still one request per host at a time. The gap trades politeness against speed; ten times the last fetch is the textbook’s rule of thumb.' },
    { it: 'fr', kind: 'try', go: sel('fr', 'heap', 10),
      text: 'Switch designs and drag the gap. Watch the shortest gap at one host, and how busy the fetchers are.' },
    { it: 'recap' },
  ]);

  const fq = i => ({ it: 'fq', text: FQ[i].cap, go: () => stepTo(root, 'cr-fq-steps', i) });
  B('crawler-queues', [
    { it: 'intro' },
    { ...fq(0), kick: '1 · A fetch, on lease' }, fq(1), fq(2),
    { it: 'fq', kind: 'rule', go: () => stepTo(root, 'cr-fq-steps', 2),
      text: '<b>Never remove a URL when a fetcher takes it.</b> Lease it, and remove it once its page is stored, or a crash in between loses it.' },
    fq(3),
    { ...fq(4), kick: '2 · An empty queue refills' }, fq(5), fq(6), fq(7),
    { it: 'fq', kick: '3 · On disk, on lease', go: () => stepTo(root, 'cr-fq-steps', -1),
      text: '<b>The frontier lives on disk.</b> Each queue keeps its head and tail in memory and the rest in files, so it can grow without limit while reads and appends stay sequential.' },
    { it: 'fq', go: () => stepTo(root, 'cr-fq-steps', -1),
      text: '<b>The lease outlives the fetch.</b> Every fetch has a hard timeout of one minute, well inside a five-minute lease. A lease can only run out on a fetcher that has died, so a host never gets a second request while its first is still open.' },
    { it: 'spec', kick: '4 · The whole algorithm',
      text: 'The frontier in full. <code>next</code> leases a URL; <code>stored</code> removes it, sets the host’s next due time and puts the queue back on the heap; <code>refill</code> gives an empty queue a new host.' },
    { it: 'recap' },
  ]);

  B('crawler-hosts', [
    { it: 'intro' },
    ...seqBeats(root, 'seq', 'cr-sq', HC_SEQ.known, 'known', { kick: '1 · A host it knows' }),
    ...seqBeats(root, 'seq', 'cr-sq', HC_SEQ.new, 'new', { kick: '2 · A new host' }),
    { it: 'seq', kick: '3 · Lookups that never block', go: seqTo(root, 'cr-sq', 'new', 1),
      text: '<b>Resolve ahead.</b> A lookup can take seconds, and standard resolver libraries block the thread that calls them. Most large crawlers run their own resolver, so lookups happen while fetchers work on hosts that are ready.' },
    { it: 'seq', go: seqTo(root, 'cr-sq', 'new', 2),
      text: '<b>Retry with growing waits, and cache failures too.</b> Mercator’s resolver tried about five times, waiting from one second up to about 90. A name that does not resolve is remembered for a while, so a thousand links to a dead host cost one lookup.' },
    { it: 'seq', go: seqTo(root, 'cr-sq', 'new', -1),
      text: '<b>Politeness by address as well as by name.</b> Thousands of small sites can share one server. A cap on requests per IP address keeps one machine from carrying a whole hosting company’s share.' },
    { it: 'seq', kind: 'rule', go: seqTo(root, 'cr-sq', 'new', 5),
      text: '<b>Check robots.txt when a URL is fetched, not when it is found.</b> A URL can wait in the frontier for weeks, and the rules can change meanwhile.' },
    { it: 'recap' },
  ]);

  const rb = (o, p) => sel('rb', o, p);
  B('crawler-robots', [
    { it: 'intro' },
    { it: 'rb', kick: '1 · Longest match wins', go: rb('200', '/private/notes.html'),
      text: 'shop.example’s robots.txt has five rules for every crawler. The path <code>/private/notes.html</code> matches one of them, <code>Disallow: /private/</code>, so it may not be fetched.' },
    { it: 'rb', go: rb('200', '/private/press/2025.html'),
      text: '<code>/private/press/2025.html</code> matches two rules. Of the rules that match, the one with the most characters decides: <code>Allow: /private/press/</code>, 15 characters, beats <code>Disallow: /private/</code>, 9.' },
    { it: 'rb', go: rb('200', '/search/about'),
      text: 'The order of the lines does not matter, only their length: <code>/search/about</code> may be fetched, and every other search page may not. If an Allow and a Disallow are equally long, Allow wins.' },
    { it: 'rb', kick: '2 · Two wildcards', go: rb('200', '/files/report.pdf'),
      text: '<code>*</code> matches any run of characters, and <code>$</code> at the end means the path must end there. So <code>Disallow: /*.pdf$</code> covers every path that ends in <code>.pdf</code>.' },
    { it: 'rb', go: rb('200', '/files/report.pdf?v=2'),
      text: 'The query is part of what rules match. <code>/files/report.pdf?v=2</code> does not end at <code>.pdf</code>, so no rule matches, and a path no rule matches may be fetched.' },
    { it: 'rb', kind: 'try', go: rb('200', '/a/b.html'),
      text: 'Type a path or pick one, and see which rules match and which one decides.' },
    { it: 'rb', kick: '3 · When the file fails', go: rb('404', '/private/notes.html'),
      text: 'Now the request for robots.txt itself fails. A 4xx answer means the site has no robots.txt, so there are no rules: every path may be fetched, even <code>/private/notes.html</code>.' },
    { it: 'rb', go: rb('503', '/a/b.html'),
      text: 'A 5xx answer, or no answer at all, is different: the rules exist but are unknown. RFC 9309 says the crawler must then assume the whole site is disallowed, until robots.txt can be read.' },
    { it: 'rb', go: rb('redir', '/private/notes.html'),
      text: 'A crawler should follow at least five redirects to find robots.txt. After more than five it may treat the file as unavailable, like a 4xx: no rules.' },
    { it: 'rb', kind: 'rule', go: rb('503', '/a/b.html'),
      text: '<b>Unknown rules mean fetch nothing.</b> A missing file is permission; a broken one is not.' },
    ...seqBeats(root, 'sf', 'cr-sf', HC_SEQ.fail, 'fail', { kick: '4 · A failure, step by step' }),
    { it: 'rb', go: rb('200', '/private/press/2025.html'),
      text: '<b>Cache the rules for a day at most,</b> and parse at least the first 500 KiB of the file. <code>Crawl-delay</code> is not in the standard: Google ignores it, and some crawlers honour it.' },
    { it: 'recap' },
  ]);

  const nm = (u, l) => sel('nm', u, l);
  B('crawler-seen', [
    { it: 'intro' },
    { it: 'nm', kick: '1 · Same page, many spellings', go: nm(NM_EX[0], -1),
      text: 'A link as found on a page. Case in the host, a default port, a <code>./</code> and a fragment: none of them changes what the server returns. Seven rules from RFC 3986, applied in order, spell it one way.' },
    { it: 'nm', go: nm(NM_EX[0], 1),
      text: 'Lowercase the scheme and the host. The path keeps its case, because a server may treat <code>/A</code> and <code>/a</code> as different pages.' },
    { it: 'nm', go: nm(NM_EX[0], 4),
      text: 'Remove the <code>.</code> segment, which means “this directory”: <code>/a/./b.html</code> is <code>/a/b.html</code>.' },
    { it: 'nm', go: nm(NM_EX[0], 5), text: 'Drop port 80, the default for http.' },
    { it: 'nm', go: nm(NM_EX[0], 6),
      text: 'Drop the fragment: <code>#top</code> only scrolls the page, and a browser never sends it to the server. What is left is the page’s own address, so this link brings nothing new.' },
    { it: 'nm', kick: '2 · Relative links and escapes', go: nm(NM_EX[1], 0),
      text: 'Most links are relative. <code>../c.html?x=%7e1</code>, found on <code>/a/b.html</code>, is first resolved against the page’s address.' },
    { it: 'nm', go: nm(NM_EX[1], 3),
      text: '<code>%7e</code> is an escaped <code>~</code>, a character that never needs escaping, so it is decoded. Escapes of letters, digits and <code>-._~</code> are the only ones that are always safe to decode.' },
    { it: 'nm', go: nm(NM_EX[1], 4), text: 'Then <code>..</code> climbs one directory, from <code>/a/</code> to the root.' },
    { it: 'nm', go: nm(NM_EX[4], 2),
      text: 'Not every escape may go. <code>%2f</code> is an escaped slash; decoding it would turn one path segment into two, a different address. It only has its hex digits uppercased.' },
    { it: 'nm', kind: 'rule', go: nm(NM_EX[4], -1),
      text: '<b>Normalize only by rules that are safe for every site.</b> Many crawlers also drop session ids or sort query parameters, but those can merge URLs that really differ, so they are applied per site, by rule.' },
    { it: 'nm', kind: 'try', go: nm(NM_EX[3], -1), text: 'Type a link or pick one, and watch each rule apply.' },
    { it: 'nm', kick: '3 · Then a fingerprint', go: nm(NM_EX[1], -1),
      text: 'The key is hashed to a 64-bit fingerprint: 8 bytes standing in for a URL that averages far more. Fingerprints sort, merge and compare fast, and every spelling of a page gets the same one.' },
    { it: 'nm', go: nm(NM_EX[1], -1),
      text: '<b>Collisions are a choice.</b> Among ten billion URLs about three pairs share a 64-bit fingerprint, and each pair is treated as one URL, so one page of each pair is never fetched. 128 bits make that negligible, at twice the space.' },
    { it: 'recap' },
  ]);

  B('crawler-bloom', [
    { it: 'intro' },
    { it: 'bf', kick: '1 · Add and test', go: sel('bf', 0),
      text: 'A Bloom filter small enough to see: 48 bits, all 0, and 3 hash functions. Real ones have billions of bits.' },
    { it: 'bf', go: sel('bf', 1, 'add'),
      text: 'Add <code>example.org/</code>: hash it 3 ways, each hash picking one of the 48 bits, and set those bits to 1. Here they are bits 21, 22 and 42.' },
    { it: 'bf', go: sel('bf', 4, 'add'),
      text: 'Three more URLs, three bits each. The last, <code>news.example/world</code>, found bit 30 already set by another URL: bits are shared, which is how the filter stays small. 11 of 48 bits are now 1.' },
    { it: 'bf', go: sel('bf', 4, 'test', 'example.org/contact'),
      text: 'Test <code>example.org/contact</code>: its bits are 19, 30 and 39. Bits 19 and 39 are 0, and an added URL would have set them, so it is <b>definitely new</b>. No disk is touched.' },
    { it: 'bf', go: sel('bf', 4, 'test', 'example.org/a/b.html'),
      text: 'Test a URL that was added: all its bits are 1. But the filter cannot tell that from coincidence, so its answer is only <b>maybe seen</b>.' },
    { it: 'bf', kick: '2 · A false positive', go: sel('bf', 4, 'fp'),
      text: '<code>example.org/p/57</code> was never added, yet its bits, 7 and 29, were both set by other URLs. Trusted alone, the filter would call it seen, and the page would never be fetched.' },
    { it: 'bfm', kick: '3 · The arithmetic', go: sel('bfm', 19.2, 13, 0),
      text: 'With m bits for n URLs and k hashes, the false-positive rate is about (1 − e<sup>−kn/m</sup>)<sup>k</sup>, lowest at k = 0.69 m/n. At 19.2 bits a URL and 13 hashes, it is 1 in 10,000.' },
    { it: 'bfm', go: sel('bfm', 19.2, 13, 1),
      text: 'That costs 72 GB of memory for 30 billion URLs, against 240 GB for exact 8-byte fingerprints.' },
    { it: 'bfm', go: sel('bfm', 10, 7, 0),
      text: 'Ten bits a URL, with the best k of 7, give 0.8%: about half the memory, and about eighty times the errors.' },
    { it: 'bfm', go: sel('bfm', 19.2, 13, 2),
      text: '<b>A false positive loses a page.</b> Reading “maybe seen” as “seen” drops a new URL for good. At 1 in 10,000, over IRLbot’s 41.5 billion new URLs, a filter-only crawler would silently skip about 4 million pages.' },
    { it: 'bfm', kick: '4 · Only “new” is trusted', go: sel('bfm', 19.2, 13, 3),
      text: 'So the filter only answers “new”. A definite “new” skips the disk entirely. A “maybe” goes to the exact set: sorted fingerprints on disk, with a cache of popular URLs in front, as Mercator had.' },
    { it: 'bfm', go: sel('bfm', 19.2, 13, 3),
      text: '<b>Batch, sort, merge.</b> 111,000 checks a second are too many for one disk read each. IRLbot’s DRUM collects checks into buckets, sorts each, and answers a whole bucket in one sequential pass over the disk file. The sort also brings two copies of one new URL together, so it leaves the batch once.' },
    { it: 'bfm', kind: 'rule', go: sel('bfm', 19.2, 13, 2),
      text: '<b>A seen set that wrongly says “seen” loses data silently.</b> Choose the fingerprint size and the filter’s rate for a loss you can name, and write the number down.' },
    { it: 'bf', kind: 'try', go: sel('bf', 4), text: 'Add URLs, test them, or hunt for a false positive.' },
    { it: 'bfm', kind: 'try', go: sel('bfm', 19.2, 13),
      text: 'Drag the bits per URL and the number of hashes. Past the best k, more hashes make the filter worse.' },
    { it: 'recap' },
  ]);

  const sh = e => sel('sh', e);
  B('crawler-dupes', [
    { it: 'intro' },
    { it: 'sh', kick: '1 · Exact copies first', go: sh('same'),
      text: 'Page B is an exact copy of page A, found at another address. Their SHA-256 digests are equal, so one lookup in the digest index catches B before anything else runs.' },
    { it: 'sh', go: sh('same'),
      text: `The digest is ${Book.blockLink('content-addressing', 'content addressing')}, as in Dropbox: equal bytes, equal name. B is stored as a short revisit record that points at A, as ${lessonLink('crawler-store')}, shows.` },
    { it: 'sh', kick: '2 · A hash that sees “nearly”', go: sh('date'),
      text: 'Now B differs from A only in its date line. The digests have nothing in common: change one byte and a cryptographic hash changes completely. That is its job, and no help here.' },
    { it: 'sh', go: sh('date'),
      text: 'Simhash is built the other way round: similar pages get similar fingerprints. These two differ in 1 bit of 64.' },
    { it: 'sh', go: sh('date'),
      text: '<b>Building one.</b> Split the page into features, here pairs of words, and hash each to 64 bits. For each bit position, add 1 for every feature whose hash has a 1 there and subtract 1 for every 0. The sign of each sum is one bit of the fingerprint.' },
    { it: 'sh', go: sh('ad'),
      text: 'A different advert: 2 bits differ. An edit changes only the few features that touch it, and a few votes rarely flip a sum’s sign.' },
    { it: 'sh', go: sh('other'),
      text: 'Another story, with the same date line and advert: 34 bits differ, about the 32 in which any two unrelated pages differ by chance.' },
    { it: 'sh', go: sh('date'),
      text: 'At web scale, Google found fingerprints within 3 bits of each other the right test for about 8 billion pages. So B, 1 bit from A, is marked as a near-copy of A.' },
    { it: 'sh', go: sh('para'),
      text: 'A rewritten paragraph: 6 bits differ, more than 3, so simhash lets B through, though a reader would call it the same story. A threshold this tight misses some copies.' },
    { it: 'sh', kind: 'rule', go: sh('para'), text: '<b>Simhash is a heuristic.</b> Use a match to mark a page, never to delete one.' },
    { it: 'sh', kick: '3 · Finding the neighbours', go: sh('date'),
      text: 'Comparing a new page with billions of fingerprints one by one is out of the question. Cut the 64 bits into four blocks of 16. Two fingerprints at most 3 bits apart differ in at most 3 blocks, so at least one block matches exactly.' },
    { it: 'sh', go: sh('date'),
      text: 'Index every fingerprint by each of its blocks, and four exact lookups find every candidate. Here 3 of the 4 blocks match, so any of them finds page A.' },
    { it: 'sh', kind: 'try', go: sh('date'), text: 'Pick what page B is, and watch the digests and the 64 bits.' },
    { it: 'recap' },
  ]);

  const wc = i => sel('wc', i);
  B('crawler-store', [
    { it: 'intro' },
    { it: 'wc', kick: '1 · One file, many records', go: wc(3),
      text: 'One WARC file, its records in the order they were written. The response record for <code>example.org/a/b.html</code> starts at byte 917,331,201. It holds the page’s HTTP headers and all 48,911 bytes of its body, compressed to 14,882.' },
    { it: 'wc', go: wc(2),
      text: 'Just before it is the request record, written with the response, so an archive can show exactly what the crawler asked for.' },
    { it: 'hdr', go: wc(0),
      text: 'The file opens with a warcinfo record: which crawler wrote it, and with what settings, such as <code>robots: obey</code>.' },
    { it: 'wc', go: wc(3),
      text: `<b>Reused: blob packing.</b> Many small objects go into a few big append-only files, with an index of where each one starts: Dropbox’s ${Book.blockLink('blob-packing', 'blob packing')}. A crawl writes the same shape in a standard format, so any archive tool can read it.` },
    { it: 'wc', go: wc(3),
      text: '<b>One record, one gzip member.</b> Each record is compressed on its own, so a reader can seek to an offset and decompress just that record.' },
    { it: 'wc', kick: '2 · A revisit record', go: wc(6),
      text: 'Later the crawler fetches <code>mirror.example/b.html</code>. Its payload digest is already in the digest index, so the record written is a revisit: new headers and a date, and a pointer to the response that holds the bytes.' },
    { it: 'hdr', go: wc(6),
      text: 'The revisit record in full: 611 bytes where a copy would take 14,882. <code>WARC-Refers-To</code> names the first response, and <code>WARC-Payload-Digest</code> is the digest the two share.' },
    { it: 'wc', go: wc(6),
      text: '<b>Reused: content addressing.</b> The payload digest names the content. A digest already in the index means the bytes are stored; only the pointer is new.' },
    { it: 'wc', go: wc(6),
      text: '<b>One digest, one owner.</b> The digest index is split across machines by the digest itself, as hosts are by name, so a copy of a page on any host finds the first one.' },
    { it: 'wc', kick: '3 · Data, then pointer', go: wc(3),
      text: 'A digest is registered only once its record is on disk, so a revisit can never point at nothing. Two copies stored in the same instant are both kept in full: a rare waste, never a loss.' },
    { it: 'wc', go: wc(3),
      text: '<b>The commit point.</b> A fetch is done once its record is on disk. Only then are the page’s links handed on and its URL removed from the frontier.' },
    { it: 'wc', kind: 'rule', go: wc(3),
      text: '<b>Never rewrite a WARC file.</b> Close it at a set size, and from then on only read it, copy it and check it.' },
    { it: 'cdx', kick: '4 · The index',
      text: 'A separate CDX index maps a URL and a time to a file, an offset and a length. The URL is written host first and reversed, so all of a site’s pages sort together.' },
    { it: 'wc', kind: 'try', go: wc(6), text: 'Pick a record to read its header.' },
    { it: 'recap' },
  ]);

  const rg = (...a) => sel('rg', ...a);
  B('crawler-split', [
    { it: 'intro' },
    { it: 'why', kick: '1 · Why the host is the unit', go: sel('why', 'url'),
      text: 'Three crawler machines and two sites. Split the work by URL and every machine fetches from every site, so each site’s gap would need all three machines to agree before every request.' },
    { it: 'why', go: sel('why', 'host'),
      text: 'Split by host and each site belongs to one machine. Its gap is one machine’s timer, its robots.txt one machine’s cache, its address one machine’s lookup. Only links cross the network.' },
    { it: 'rg', kick: '2 · Hash mod N', go: rg('mod', 32, null, 2),
      text: '48 hosts and four machines, A to D. The simplest split is machine = hash(host) mod 4. The shares come out fairly even: the busiest machine has 15 hosts, where an even share is 12.' },
    { it: 'rg', go: rg('mod', 32, 'add', 1),
      text: 'Add machine E, and now it is mod 5: 40 of the 48 hosts change owner, where a fair share for the newcomer is under 10. Every move resets a host’s timer and ships its queue across the network.' },
    { it: 'rg', kind: 'rule', go: rg('mod', 32, 'add', 1),
      text: '<b>Hash mod N moves nearly every host when N changes.</b> A crawl that adds machines while it runs cannot afford that.' },
    { it: 'rg', kick: '3 · A hash ring', go: rg('ring', 32),
      text: 'Now a ring. Each machine takes 32 points on it, and a host belongs to the first machine point clockwise from the host’s own hash.' },
    { it: 'rg', go: rg('ring', 32, 'add', 1),
      text: 'Add E: it takes over only the arcs just before its own points, 10 hosts here, a fair share, and every other host stays where it was.' },
    { it: 'rg', go: rg('ring', 32, 'del', 1),
      text: 'Remove D instead: only D’s own 13 hosts move, spread over the machines that remain.' },
    { it: 'rg', go: rg('ring', 1, null, 2),
      text: 'Why 32 points? With one point each, the arcs are uneven: the busiest of the four machines owns 24 of the 48 hosts, half the crawl.' },
    { it: 'rg', go: rg('ring', 32, null, 2),
      text: 'With 32 points each, the busiest owns 16 against an even 12, about what 48 hosts placed at random would give. Dozens of points per machine even out the shares.' },
    { it: 'rg', kind: 'try', go: rg('ring', 32), text: 'Switch designs, add and remove machines, and drag the points per machine.' },
    { it: 'why', kick: '4 · Links and hand-overs', go: sel('why', 'host'),
      text: '<b>Links travel in batches.</b> A link to a host another machine owns goes into an outbox on disk and is sent with others. Links to very popular pages need not travel at all: every machine meets them anyway.' },
    { it: 'why', go: sel('why', 'host'),
      text: '<b>Hand over carefully.</b> A machine fetches its hosts only while it holds a lease on them. When a host moves, the old owner stops fetching it, then sends its queue and its last fetch time, and the new owner waits out the gap before its first request.' },
    { it: 'why', kind: 'rule', go: sel('why', 'host'),
      text: '<b>Never let two machines fetch one host at once.</b> Every hand-over carries the ring’s version number, so a machine with an old ring cannot take a host back.' },
    { it: 'recap' },
  ]);

  const fl = (...a) => sel('fl', ...a);
  B('crawler-flow', [
    { it: 'intro' },
    { it: 'fl', kick: '1 · No limits', go: fl('none', 80),
      text: 'Six hours of one crawler machine with 16 GB of memory, fetching up to 1,800 pages a second. Its parser keeps up with only 80% of that, and nothing limits the queue of pages waiting for it.' },
    { it: 'fl', go: fl('none', 80, 0),
      text: 'Pages pile up 360 a second, 100 KB each, and the frontier grows too. Memory runs out within five minutes, and the machine crashes.' },
    { it: 'fl', go: fl('none', 100, 0),
      text: 'A parser that keeps up only delays the crash. Each page parsed adds 6.5 new URLs to the frontier and each fetch uses one up, so the frontier grows 5.5 URLs a page: memory runs out after about three hours.' },
    { it: 'fl', kick: '2 · Limits that block', go: fl('block', 80),
      text: 'Give every queue a limit. When the parse queue is full, fetchers wait for room instead of piling more pages into memory: the crawl slows to the parser’s pace, and memory stays put.' },
    { it: 'fl', go: fl('block', 80, 0),
      text: 'But the frontier fills up too, after about an hour, and refuses new URLs. The parser waits for the frontier, the fetchers wait for the parser, and nothing ever drains the frontier: the crawl is stuck.' },
    { it: 'fl', kind: 'rule', go: fl('block', 80, 0),
      text: '<b>A queue that grows by design must never block.</b> The frontier grows about 5.5 URLs for every page fetched; if it refuses URLs when full, the crawl deadlocks.' },
    { it: 'fl', kick: '3 · Limits, and spill to disk', go: fl('spill', 80, 1),
      text: 'So the frontier spills to disk instead. Memory stays flat, and fetching runs at the parser’s pace for all six hours: 31 million pages.' },
    { it: 'fl', go: fl('spill', 80, 2), text: 'By the end, 14 GB of URLs wait on disk, read back as the queues in memory drain.' },
    { it: 'fl', go: fl('spill', 80),
      text: '<b>Fetching is the bottleneck by design.</b> Politeness caps the page rate; every stage after the fetch must keep up with it, or say that it cannot.' },
    { it: 'fl', kind: 'try', go: fl('spill', 80), text: 'Switch policies and drag the parser’s speed.' },
    { it: 'fl', kick: '4 · Traps and budgets', go: fl('spill', 80),
      text: 'A site can generate new URLs forever, such as a calendar whose every page links to the next day. IRLbot gave each site a budget of pages that grows with how many other sites link to it; URLs beyond the budget wait behind everyone else’s.' },
    { it: 'fl', go: fl('spill', 80),
      text: '<b>Shedding is a rule.</b> When even disk runs short, the lowest-priority URLs are dropped by rule and counted, so the loss is chosen and visible.' },
    { it: 'fl', kind: 'rule', go: fl('spill', 80),
      text: '<b>A queue without a limit is a crash on a timer.</b> Give each one a limit and decide in advance what happens there: wait, spill to disk, or shed by a written rule.' },
    { it: 'recap' },
  ]);

  // each crash point: what is left behind, what recovery does, and the rule, shown broken
  const crashBeats = (set, from, to) => CRASH.slice(from, to).flatMap((c, j) => {
    const n = from + j + 1;
    return [
      { it: 'pl', id: `crawler-plug-${n}`, kick: `Crash ${n} · ${c.s}`, go: sel(set, n, 'crash'), text: `<b>${c.t}.</b> ${c.left}` },
      { it: 'pl', kick: `Crash ${n} · Recovery`, go: sel(set, n, 'after'), text: c.rec },
      { it: 'pl', kind: 'rule', go: sel(set, n, 'broken'), text: `<b>${c.rule}</b> ${c.broken}` },
    ];
  });
  B('crawler-plug', [{ it: 'intro' }, ...crashBeats('plugA', 0, 4), { it: 'recap' }]);
  B('crawler-restart', [{ it: 'intro' }, ...crashBeats('plugB', 4, 8), { it: 'recap' }]);

  // a failure that needs more words than one beat holds takes a second; its rule closes the last
  B('crawler-break', [
    { it: 'intro' },
    ...FAILS.flatMap((f, i) => {
      const rule = `<p class="bp-rl"><b>Rule</b> ${f.r}</p>`;
      return f.w2 ? [
        { it: 'br', id: `crawler-break-${f.id}`, kick: `${i + 1} · ${f.t}`, go: sel('brk', f.id), text: `<p>${f.w}</p>` },
        { it: 'br', kick: `${i + 1} · ${f.w2[0]}`, go: sel('brk', f.id), text: `<p>${f.w2[1]}</p>${rule}` },
      ] : [{ it: 'br', id: `crawler-break-${f.id}`, kick: `${i + 1} · ${f.t}`, go: sel('brk', f.id), text: `<p>${f.w}</p>${rule}` }];
    }),
    { it: 'recap' },
  ]);

  B('crawler-summary', [
    { it: 'intro' },
    { it: 'cards', text: 'Each card is one building block, in a sentence you can build from. The line under it names the later systems that use it again.' },
    { it: 'adds', text: 'A real crawler adds much that these lessons leave out. None of it changes the rules you have met.' },
    { it: 'src', text: 'Every claim in these lessons comes from one of these sources, or is marked as our reconstruction where it is made.' },
    ...nextBeat('crawler'),
  ]);
}

Book.register({
  id: 'crawler', n: 2, title: 'A crawler schedules hosts, not URLs',
  sections: SECTIONS,
  parts: PARTS,
  mount(root) {
    root.innerHTML = HTML;
    const run = [sitePlan, contract, numbers, frontier, frQueues, hostSeq, robots, normalizer, bloom, simhashFig, warc,
      ring, whyHost, flow, plug, breakIt, cards, lessonBeats];
    for (const f of run) {
      try { f(root); } catch (err) { console.error('figure failed:', f.name, err); }
    }
  },
});
})();
