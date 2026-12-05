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
// What a crawler promises the sites it visits and the index it feeds. The contract plate shows
// which boxes keep each promise; every plate says which promises it keeps; the two failure plates test them.
const PROM = [
  { name: 'Polite',
    line: 'Never more than one request at a time to a host, and between two requests at least ten times the last response time.',
    kept: [['One back queue per host, and a heap of when each host may be asked again', 'crawler-frontier'],
      ['A cap per IP address too, for hosts that share a server', 'crawler-hosts'],
      ['Each host belongs to one machine at a time, on a lease', 'crawler-split'],
      ['After a restart, every host waits out a full gap', 'crawler-plug']],
    holds: 'Every URL of a host reaches the same back queue on one machine; gaps are timed on a clock that never jumps; and each machine’s clock runs close enough to true time that it stops before its lease on its hosts ends.',
    not: 'Fairness between sites that hide behind one content network under many names; a per-IP cap only covers what shares an address.',
    caught: 'Per-host fetch logs checked for overlapping requests and short gaps, and the rate of 429 and 503 answers sites send back.',
    o: { on: ['F', 'FE'], hot: [['F', 'FE'], ['FE', 'W']], pill: { at: 'F', t: 'one host per queue, on a timer' } } },
  { name: 'Obeys robots.txt',
    line: 'Never fetches a path the site’s robots.txt disallows, judged by a copy at most a day old. If robots.txt fails with a server error, nothing is fetched from that site.',
    kept: [['Rules checked when a URL is fetched, not when it is found', 'crawler-hosts'],
      ['Unknown rules mean fetch nothing', 'crawler-hosts'], ['Copies older than a day are fetched again first', 'crawler-plug']],
    holds: 'The crawler names itself with the same user-agent token everywhere, and every rule check goes through the host cache.',
    not: 'Removing pages fetched before a site changed its rules; that is a separate takedown process on the archive.',
    caught: 'An audit that replays stored URLs against the rules in force when each was fetched; complaints from site owners.',
    o: { on: ['H', 'FE'], hot: [['FE', 'H']], pill: { at: 'H', t: 'rules no older than a day' } } },
  { name: 'Fetched once',
    line: 'No URL is fetched twice within its revisit interval. A crash repeats at most the fetches it interrupted.',
    kept: [['One spelling per URL, then a 64-bit fingerprint', 'crawler-seen'], ['An exact seen set behind the Bloom filter', 'crawler-seen'],
      ['A URL is leased while it is fetched and removed once its page is stored', 'crawler-frontier']],
    holds: 'Normalization maps every spelling of a URL to one key, and fingerprints do not collide: with 64 bits, about three pairs among ten billion URLs do, and each pair is treated as one URL.',
    not: 'Two different URLs that serve the same page are both fetched; storing that page once is promise G5.',
    caught: 'The fetch log, counting normalized URLs fetched twice within their interval.',
    o: { on: ['LK', 'F'], hot: [['FE', 'LK'], ['LK', 'F']], pill: { at: 'LK', t: 'normalize, fingerprint, seen?' } } },
  { name: 'Nothing lost',
    line: 'Every URL that passes the filters is eventually fetched, or dropped by a written rule such as robots.txt or a site’s budget. None is silently forgotten, across any crash.',
    kept: [['The frontier lives on disk, and URLs are leased, not removed', 'crawler-frontier'],
      ['A Bloom filter may say “new” on its own, never “seen”', 'crawler-seen'],
      ['Queue a URL before marking it seen', 'crawler-plug'], ['Links for other machines wait in an outbox until acknowledged', 'crawler-split']],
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
const PLATE_N = { 'crawler-contract': 1, 'crawler-numbers': 2, 'crawler-frontier': 3, 'crawler-hosts': 4, 'crawler-seen': 5,
  'crawler-dupes': 6, 'crawler-store': 7, 'crawler-split': 8, 'crawler-flow': 9, 'crawler-plug': 10, 'crawler-break': 11,
  'crawler-summary': 12 };
const gchip = g => `<a class="gk" href="#crawler-contract-g${g}"><b>G${g}</b>${PROM[g - 1].name}</a>`;
// where each promise is tested: every crash point and failure that names it, so the two lists cannot drift apart
const testsOf = g => [...CRASH.flatMap((c, i) => c.keeps.includes(g) ? ['plug-' + (i + 1)] : []),
  ...FAILS.flatMap(f => f.k.includes(g) ? ['break-' + f.id] : [])];

/* ===================================================================== failure data */
// Plate 10 cuts the power at eight moments in the life of one URL; plate 11 breaks one part at a time.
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
    w: 'Each response time sets that host’s next gap, so a site taking 20 seconds a page gets at most one request every 50 seconds or so: ten times 20 would be 200, and the crawler caps gaps at 30. The slow request ties up one fetcher of hundreds; the heap hands every other fetcher a different host, so the crawl barely slows.',
    d: 'Response times per host, recorded with every fetch.',
    r: 'Let each host’s gap follow its response time, and keep many more hosts ready than there are fetchers.', k: [1] },
  { id: 'busy', g: 'site', s: 'A site says “too many”', t: 'A site answers 429 or 503 to every request',
    o: { on: ['W', 'F'], hot: [['W', 'FE']], pill: { at: 'F', t: 'gap 2×, 4×, 8× …' } },
    w: 'A 429 or 503 is the site asking the crawler to slow down. The host’s gap doubles after each one, up to hours, and shrinks again once requests succeed; a Retry-After header, when present, sets the wait directly. URLs that failed go back in the queue, so slowing down never loses one.',
    d: 'The status code of every response.',
    r: 'Treat 429 and 503 as a request to slow down: back off per host, keep the URLs.', k: [1, 4] },
  { id: 'trap', g: 'site', s: 'A crawler trap', t: 'A calendar page links to the next day, forever',
    o: { on: ['LK', 'F'], hot: [['LK', 'F']], pill: { at: 'F', t: 'site budget used up' } },
    w: 'Every calendar page links to tomorrow’s, which links to the next. Each URL really is new, so the seen set cannot help. The site’s budget can: once it has used its share of the frontier, its new URLs wait on disk behind everyone else’s, and a limit on path depth ends the chain.',
    d: 'URLs per site against its budget; path depth; the same path segment repeated.',
    r: 'Give each site a budget that grows with how many other sites link to it. Past the budget, new URLs wait.', k: [6] },
  { id: 'robots', g: 'site', s: 'robots.txt fails', t: 'A site’s robots.txt returns a server error',
    o: { on: ['H'], hot: [['FE', 'H']], pill: { at: 'H', t: 'unknown rules: fetch nothing' } },
    w: 'A 5xx on robots.txt leaves the rules unknown, so the crawler fetches nothing from that site and asks for robots.txt again later. The site’s URLs wait, not vanish. If the errors last a long time, about 30 days in RFC 9309’s example, the crawler may treat the file as missing or keep using its last good copy.',
    d: 'The robots.txt fetch result, cached with its age.',
    r: 'Unknown rules mean no fetching.', k: [2, 4] },
  { id: 'node', g: 'mach', s: 'A machine dies', t: 'Node 7, one crawler machine of twenty, dies',
    o: { dead: ['PE'], deadEdges: [['LK', 'PE']], on: ['LK'], pill: { at: 'PE', t: 'its hosts pause' } },
    w: 'Node 7’s frontier is on its own disk, so its URLs are paused, not lost, and its hosts are not crawled until it returns. Links the other machines find for those hosts wait in their outboxes. Each machine fetches only while it holds a lease on its share of the ring, renewed every few seconds. If node 7 is gone for good, its hosts pass to the next machines only after its lease and the one-minute fetch timeout have both run out: by then even a node 7 that is alive but cut off has stopped, and its last request has ended.',
    d: 'Heartbeats from every crawler machine, and lease renewals that stop.',
    r: 'Hand a machine’s hosts over only once its lease has run out, never while it might still be fetching.', k: [1, 4] },
  { id: 'join', g: 'mach', s: 'Machines are added', t: 'Four machines join a crawl of twenty',
    o: { on: ['PE', 'LK'], hot: [['LK', 'PE']], pill: { at: 'PE', t: 'one host in six moves' } },
    w: 'With consistent hashing each new machine takes its share from the others: about one host in six moves, where a hash modulo the machine count would move nearly all of them. A moving host is handed over with its queue and its last fetch time, and the old owner stops before the new owner starts.',
    d: 'The ring’s version number, carried in every hand-over.',
    r: 'Move as few hosts as possible, and never let two machines fetch one host at once.', k: [1, 4] },
  { id: 'disk', g: 'mach', s: 'Frontier disk fills', t: 'The disk holding the frontier is nearly full',
    o: { on: ['F', 'LK'], hot: [['LK', 'F']], pill: { at: 'F', t: 'add less, keep fetching' } },
    w: 'Fetching already-queued URLs drains the frontier while the crawler stops adding its lowest-priority new URLs. Those are dropped by rule and counted, so the loss is chosen and visible, and an alarm at 80% gives people time to add disk first.',
    d: 'Disk use per machine, alarmed well before full.',
    r: 'A full queue sheds by a stated rule and counts what it sheds; it never fails at random.', k: [6, 4] },
  { id: 'dns', g: 'mach', s: 'DNS stalls', t: 'The crawler’s DNS resolver stops answering',
    o: { dead: ['H'], on: ['FE'], hot: [['FE', 'W']], pill: { at: 'FE', t: 'cached hosts carry on' } },
    w: 'Hosts whose addresses are cached keep being fetched. A URL on an uncached host waits in its queue while its lookup is retried with growing waits, and its fetcher moves on to a host it can reach. Failed lookups are cached briefly too, so one dead name does not become a thousand queries.',
    d: 'Lookup times and failure rates at the resolver.',
    r: 'Never block a fetcher on a lookup: resolve ahead, and cache both answers and failures.', k: [4] },
  { id: 'deploy', g: 'bug', s: 'A bad release', t: 'A parser release starts reading URLs out of scripts',
    o: { on: ['LK'], hot: [['FE', 'LK'], ['LK', 'F']], pill: { at: 'LK', t: 'new URLs per page × 10' } },
    w: 'The new parser turns strings inside JavaScript into URLs, most of them junk. New URLs per page jump tenfold and the frontier swells. Site budgets cap the damage on any one site, the jump trips an alarm, and the release is rolled back; it reached a few machines first, so only their queues need cleaning.',
    d: 'New URLs per page, compared with the same machines yesterday.',
    r: 'Release to a few machines first and compare their link counts with the rest.', k: [6] },
  { id: 'lease', g: 'bug', s: 'A fetch outlives its lease', t: 'A slow site holds a request open past its lease',
    o: { on: ['FE', 'F'], hot: [['F', 'FE']], pill: { at: 'FE', t: 'timeout 1 min, lease 5 min' } },
    w: 'A site sends a page a few bytes at a time, and the request is still open when its lease would run out. Had the frontier then given the URL to another fetcher, the site would get two requests at once and the page would be fetched twice. So every fetch has a hard timeout of one minute, well inside the five-minute lease: the slow request is cut off, its URL is due again a full gap later, and a lease only ever runs out on a fetcher that has died.',
    d: 'Every expired lease is counted and alarmed: it means a dead fetcher, or a timeout that did not fire.',
    r: 'Enforce a fetch timeout shorter than the lease, and treat every lease that expires as a fault.', k: [1, 3] },
  { id: 'clock', g: 'bug', s: 'The clock jumps', t: 'A machine’s clock jumps forward an hour',
    o: { on: ['F', 'H'], pill: { at: 'F', t: 'gaps on a monotonic clock' } },
    w: 'Gaps between requests are timed on the monotonic clock, which never jumps, so no host is asked early. A robots.txt copy’s age is judged by wall-clock time and also capped by monotonic age, so a jump either way can only make copies look older: some are fetched again early, which wastes requests but breaks no rule.',
    d: 'The machine’s clock compared with its time servers.',
    r: 'Time intervals on a monotonic clock; when a clock is in doubt, refetch rather than trust.', k: [1, 2] },
];
const testLabel = t => {
  const [k, v] = t.split(/-(.+)/);
  return k === 'plug' ? `Crash ${v}` : (FAILS.find(f => f.id === v) || { s: v }).s;
};

const plateHead = (n, id, title, lede, tag, keeps) => `
  <header class="plate-h"><span class="bubble" aria-hidden="true"><b>${n}</b><b>2</b></span>
    <div><h2>${title}</h2><p class="lede">${lede}</p>${tag ? `<span class="tag${tag.rec ? ' rec' : ''}">${tag.t}</span>` : ''}${keeps
      ? `<p class="keeps"><span class="dim">Keeps</span>${keeps.map(gchip).join('')}</p>` : ''}</div></header>`;

const HTML = `
<section class="bp band" id="crawler-plan">
  <div class="wrap shead">
    <h1 class="s-title">A crawler schedules hosts, not URLs</h1>
    <p class="s-stand">Fetching one page is one request. Fetching billions means remembering every URL ever found, fetching each one once, and never asking any site for pages faster than it can bear. The frontier hands out hosts, each on its own timer; everything else feeds it, or records what it has done.</p>
    <dl class="tblock">
      <div><dt>System</dt><dd>2 of ${Book.toc.length}</dd></div>
      <div><dt>Subject</dt><dd>A web-scale crawler</dd></div>
      <div><dt>Opens</dt><dd>6 building blocks</dd></div>
      <div><dt>Reuses</dt><dd>2, from Dropbox</dd></div>
      <div><dt>Lessons</dt><dd>An overview and 12 lessons</dd></div>
      <div><dt>Reading time</dt><dd>About 55 minutes</dd></div>
    </dl>
    <figure class="s-fig">
      <div id="cr-plan"></div>
      <div id="cr-plan-steps"></div>
      <figcaption>Site plan of one crawler machine out of many. Step through one URL, from the frontier to the page store, and its links back into the frontier. Each bubble names the lesson that opens its box, over this system’s number; tap one to jump there, or follow the lessons in order.</figcaption>
    </figure>
  </div>
</section>

<section class="plate band" id="crawler-contract"><div class="wrap">
  ${plateHead(1, 'contract', 'Six promises, to the sites and to the index',
    'A crawler answers to two parties. The sites it visits need it polite and obedient. The index it feeds needs every page found, fetched once and stored once. Pick a promise to see which boxes keep it, what it assumes and where it stops.',
    { t: 'Our wording of what a well-built crawler delivers; the rules come from Mercator, IRLbot and RFC 9309', rec: true })}
  <div class="pgrid">
    <figure>${PROM.map((p, i) => `<span class="anchor" id="crawler-contract-g${i + 1}"></span>`).join('')}
      <div id="cr-ct"></div>
      <div class="brcap ctcard" id="cr-ct-card" aria-live="polite"></div>
    </figure>
    <div class="fails" id="cr-ct-list" role="group" aria-label="Promises"></div>
  </div>
</div></section>

<section class="plate band" id="crawler-numbers"><div class="wrap">
  ${plateHead(2, 'numbers', 'Politeness, not bandwidth, sets the shape',
    'Start from the page rate. Politeness turns it into thousands of hosts that must be ready at every moment, and links turn it into a hundred thousand seen-tests a second. Drag the inputs and watch which number explodes.',
    { t: 'IRLbot’s and Common Crawl’s figures are their own; fetch time and gap are sample inputs', rec: true })}
  <div class="pgrid">
    <div>
      <div class="panel" id="cr-num-in"></div>
      <div class="kv" id="cr-num-out" style="margin-top:18px"></div>
      <p class="dim" style="font-size:14px;margin-top:14px">Assumed: a host may be asked again after ten times its last fetch; the seen set covers 30 days of crawling; a Bloom filter at 1 false positive in 10,000 costs 19.2 bits a URL, and an exact fingerprint 8 bytes.</p>
    </div>
    <aside class="notes">
      <p><b>Little’s law sizes the fetchers.</b> Pages a second times seconds per fetch is how many requests are open at once: at 1,789 pages a second and half a second each, about 900.</p>
      <p><b>Politeness sizes the frontier.</b> Each host takes one page per fetch-and-gap, so pages a second times that span is how many hosts must have URLs waiting at every moment: about 9,800 here.</p>
      <p><b>Links size the seen test.</b> IRLbot parsed 394 billion links out of 6.38 billion pages, about 62 a page, and found 41.5 billion distinct URLs. At its rate that is 111,000 seen-tests a second, nearly all for URLs already known.</p>
      <p><b>Same rate, bigger pages.</b> IRLbot in 2007 and Common Crawl in December 2025 both fetched about 1,790 pages a second. IRLbot downloaded about 22 KB a page; Common Crawl stores about 185 KB a page, uncompressed.</p>
      <p><span class="rl">Redline.</span> Size the frontier in hosts, not URLs. A billion URLs on a hundred hosts cannot keep a thousand fetchers busy.</p>
    </aside>
  </div>
</div></section>

<section class="plate band" id="crawler-frontier"><div class="wrap">
  ${plateHead(3, 'frontier', 'The frontier is a heap of hosts, each on its own clock',
    'One queue per host holds that host’s URLs. A heap holds one entry per queue: the moment its host may next be asked. A free fetcher always takes the host at the top of the heap.',
    { t: 'The queue design is Mercator’s, as the IR textbook describes it; the gap of ten times the last fetch is the textbook’s rule of thumb' }, [1, 4])}
  <div class="pgrid">
    <figure>
      <div class="row seg" role="group" aria-label="Queue design" id="cr-fr-mode">
        <button type="button" class="btn sm" data-m="fifo" aria-pressed="false">One queue</button>
        <button type="button" class="btn sm" data-m="wait" aria-pressed="false">One queue that waits</button>
        <button type="button" class="btn sm" data-m="heap" aria-pressed="true">A queue per host</button>
      </div>
      <label class="sl" style="margin-top:12px;max-width:420px"><span class="sl-top"><span>Gap after a fetch</span><span class="v" id="cr-fr-k-v"></span></span>
        <input type="range" id="cr-fr-k" min="1" max="20" step="1" value="10"></label>
      <div id="cr-fr" style="margin-top:8px"></div>
      <div class="kv" id="cr-fr-out" style="margin-top:12px"></div>
      <figcaption>Four fetchers, five hosts, twenty seconds. The URLs arrive the way links do, bunched by host. Each bar is one request; carmine bars overlap another request to the same host, and dashed lines are the waits. One queue piles every fetcher onto one host, or, made to wait its turn, stalls them all behind it. A queue per host stays polite and keeps fetchers working, as long as many more hosts are ready than there are fetchers.</figcaption>
    </figure>
    <aside class="notes">
      <p><b>One host, one queue.</b> A back queue only ever holds one host’s URLs, and only one of its URLs is out at a time, so a host never sees two requests at once.</p>
      <p><b>The heap is the scheduler.</b> Its top is the host whose wait ends soonest. A free fetcher takes that host’s next URL, fetches it, and puts the host back due at the end of the fetch plus ten times its length.</p>
      <p><b>More hosts than fetchers.</b> When the top host is still waiting, a fetcher sits idle. Mercator kept about three back queues per fetcher thread so that another host was nearly always ready.</p>
      <p><b>Priority lives in front.</b> Front queues hold URLs by importance. When a back queue runs dry it refills from them, favouring high priority, and may take on a new host.</p>
      <p><b>It lives on disk.</b> Each queue keeps its head and tail in memory and the rest in files, so it can grow without limit while reads and appends stay sequential.</p>
      <p><b>The lease outlives the fetch.</b> Every fetch has a hard timeout of a minute, well inside a five-minute lease. A lease can only run out on a fetcher that has died, so a host never gets a second request while its first is open.</p>
      <p><span class="rl">Redline.</span> Never remove a URL when a fetcher takes it. Lease it, and remove it once its page is stored, or a crash in between loses it.</p>
    </aside>
  </div>
  <div class="sub">
    <h3>Inside the frontier, one fetch at a time</h3>
    <div class="pgrid">
      <figure><div id="cr-fq"></div><div id="cr-fq-steps"></div></figure>
      <div class="spec"><pre><code>front[1..F]  -- FIFO queues, by priority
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
    </div>
  </div>
</div></section>

<section class="plate band" id="crawler-hosts"><div class="wrap">
  ${plateHead(4, 'hosts', 'Two questions before the first byte: where, and may I?',
    'Every fetch needs the host’s IP address and its robots.txt rules. Both are slow to get and rarely change, so the crawler keeps them in a host cache and asks the network only when an entry is missing or too old.',
    { t: 'Robots rules as RFC 9309 states them; the resolver follows Mercator, as the IR textbook describes it' }, [1, 2])}
  <div class="pgrid">
    <figure>
      <div class="row seg" role="group" aria-label="Scenario" id="cr-sq-scen">
        <button type="button" class="btn sm" data-s="known" aria-pressed="true">A host it knows</button>
        <button type="button" class="btn sm" data-s="new" aria-pressed="false">A new host</button>
        <button type="button" class="btn sm" data-s="fail" aria-pressed="false">robots.txt fails</button>
      </div>
      <div id="cr-sq" style="margin-top:12px"></div>
      <div id="cr-sq-steps"></div>
    </figure>
    <aside class="notes">
      <p><b>Resolve ahead.</b> A lookup can take seconds, and standard resolver libraries block the thread that calls them. Most large crawlers run their own resolver, so lookups happen while fetchers work on hosts that are ready.</p>
      <p><b>Retry with growing waits.</b> Mercator’s resolver tried about five times, its waits growing from one second to about 90, because some names take tens of seconds to resolve.</p>
      <p><b>Cache failures too.</b> A name that does not resolve is remembered for a while, so a thousand links to a dead host cost one lookup, not a thousand.</p>
      <p><b>Politeness by address as well as name.</b> Thousands of small sites can share one server. A cap on requests per IP address keeps one machine from carrying a whole hosting company’s share.</p>
      <p><span class="rl">Redline.</span> Check robots.txt when a URL is fetched, not when it is found. A URL can wait in the frontier for weeks, and the rules can change meanwhile.</p>
    </aside>
  </div>
  <div class="sub">
    <h3>Reading robots.txt the way RFC 9309 says</h3>
    <div class="pgrid">
      <figure>
        <div class="row seg" role="group" aria-label="What the robots.txt request returned" id="cr-rb-out">
          <button type="button" class="btn sm" data-o="200" aria-pressed="true">200 with rules</button>
          <button type="button" class="btn sm" data-o="404" aria-pressed="false">404</button>
          <button type="button" class="btn sm" data-o="503" aria-pressed="false">503</button>
          <button type="button" class="btn sm" data-o="timeout" aria-pressed="false">Timeout</button>
          <button type="button" class="btn sm" data-o="redir" aria-pressed="false">Six redirects</button>
        </div>
        <div id="cr-rb" style="margin-top:12px"></div>
        <label for="cr-rb-path" class="dim" style="font-size:14px;display:block;margin-top:12px">A path on shop.example</label>
        <input type="text" id="cr-rb-path" value="/private/press/2025.html" spellcheck="false" autocomplete="off">
        <div class="row" id="cr-rb-ex" style="margin-top:10px"></div>
        <div class="brcap" id="cr-rb-res" aria-live="polite"></div>
      </figure>
      <aside class="notes">
        <p><b>Longest match wins.</b> Of the rules whose path matches, the one with the most characters decides. If an Allow and a Disallow are equally long, Allow wins.</p>
        <p><b>Two wildcards.</b> <code>*</code> matches any run of characters, and <code>$</code> at the end means the path must end there.</p>
        <p><b>Errors decide the default.</b> A 4xx means there are no rules: fetch anything. A 5xx or a network error means the rules are unknown: fetch nothing.</p>
        <p><b>Cache for a day at most,</b> and parse at least the first 500 KiB. <code>Crawl-delay</code> is not in the standard; Google ignores it, and some crawlers honour it.</p>
      </aside>
    </div>
  </div>
</div></section>

<section class="plate band" id="crawler-seen"><div class="wrap">
  ${plateHead(5, 'seen', 'One spelling per URL, then a bit array that can say “definitely new”',
    'Most links on a page lead somewhere the crawl already knows. Before a URL joins the frontier it is spelled one canonical way, reduced to a 64-bit fingerprint, and tested against every URL seen so far.',
    { t: 'Normalization from RFC 3986; Bloom filters from Bloom, 1970; the batched disk check is IRLbot’s' }, [3, 4])}
  <div class="pgrid">
    <figure>
      <label for="cr-nm-in" class="dim" style="font-size:14px">A link as found on a page</label>
      <input type="text" id="cr-nm-in" spellcheck="false" autocomplete="off">
      <div class="row" id="cr-nm-ex" style="margin-top:10px"></div>
      <ol class="plan" id="cr-nm-steps" style="margin-top:12px"></ol>
      <div class="brcap" id="cr-nm-key" aria-live="polite"></div>
    </figure>
    <aside class="notes">
      <p><b>Same page, many spellings.</b> Case in the host, a default port, a fragment, <code>./</code> and <code>../</code>, needless escapes: none of them changes what the server returns. Each rule here is from RFC 3986, so it is safe for every site.</p>
      <p><b>Riskier rules are a choice.</b> Many crawlers also drop session ids or sort query parameters. Those can merge URLs that really differ, so they are applied per site, by rule.</p>
      <p><b>Then a fingerprint.</b> 8 bytes stand in for a URL that averages far more, and fingerprints sort, merge and compare fast.</p>
      <p><b>Collisions are a choice too.</b> Among ten billion URLs, about three pairs share a 64-bit fingerprint, and each pair is treated as one URL. 128 bits make that negligible, at twice the space.</p>
    </aside>
  </div>
  <div class="sub">
    <h3>A Bloom filter: a few bits per URL that say “definitely new” or “maybe seen”</h3>
    <div class="pgrid">
      <figure>
        <div class="row" id="cr-bf-act" role="group" aria-label="Bloom filter actions">
          <button type="button" class="btn sm" data-b="add">Add the next URL</button>
          <button type="button" class="btn sm" data-b="new">Test a new URL</button>
          <button type="button" class="btn sm" data-b="old">Test an added URL</button>
          <button type="button" class="btn sm" data-b="fp">Find a false positive</button>
          <button type="button" class="btn sm" data-b="reset">Empty it</button>
        </div>
        <div id="cr-bf" style="margin-top:12px;min-height:0"></div>
        <p class="cap" id="cr-bf-cap" aria-live="polite" style="margin-top:8px"></p>
        <div class="panel" style="margin-top:14px"><div class="sliders" id="cr-bf-sl"></div><div class="kv" id="cr-bf-out" style="margin-top:14px"></div></div>
      </figure>
      <aside class="notes">
        <p><b>Add:</b> hash the URL k ways and set those k bits. <b>Test:</b> if any of its k bits is 0, the URL is definitely new. If all are 1, it was probably added, or other URLs happened to set the same bits.</p>
        <p><b>The arithmetic.</b> With m bits for n URLs and k hashes, the false-positive rate is about (1 − e<sup>−kn/m</sup>)<sup>k</sup>, lowest at k = 0.69 m/n. Ten bits a URL give 1%; 19 give 0.01%.</p>
        <p><b>A false positive loses a page.</b> Reading “maybe seen” as “seen” drops a new URL for good. At 0.01%, over IRLbot’s 41.5 billion new URLs, a filter-only crawler would silently skip about 4 million pages.</p>
        <p><b>So the filter only answers “new”.</b> A definite “new” skips the disk entirely. A “maybe” goes to the exact set: sorted fingerprints on disk, checked in batches, with a cache of popular URLs in front, as Mercator had.</p>
        <p><b>Batch, sort, merge.</b> 111,000 checks a second are too many for a disk to answer one at a time. IRLbot’s DRUM collects checks into buckets, sorts each, and answers a whole bucket with one sequential pass over its part of the disk file. The sort also puts two copies of one new URL side by side, so it leaves the batch once.</p>
        <p><span class="rl">Redline.</span> A seen set that wrongly says “seen” loses data silently. Choose the fingerprint size and filter rate for a loss you can name, and write the number down.</p>
      </aside>
    </div>
  </div>
</div></section>

<section class="plate band" id="crawler-dupes"><div class="wrap">
  ${plateHead(6, 'dupes', 'Different addresses, the same page',
    'Mirrors, print views, tracking parameters and boilerplate put one page at many URLs. A digest of the bytes catches exact copies. Simhash catches pages that differ only in a date or an advert.',
    { t: 'Simhash is Charikar’s; 64-bit fingerprints within 3 bits is Google’s setting, from Manku, Jain and Das Sarma' }, [5])}
  <div class="pgrid">
    <figure>
      <div class="row seg" role="group" aria-label="Page B is" id="cr-sh-ed">
        <button type="button" class="btn sm" data-e="same" aria-pressed="false">An exact copy</button>
        <button type="button" class="btn sm" data-e="date" aria-pressed="true">A new date</button>
        <button type="button" class="btn sm" data-e="ad" aria-pressed="false">A different advert</button>
        <button type="button" class="btn sm" data-e="para" aria-pressed="false">A rewritten paragraph</button>
        <button type="button" class="btn sm" data-e="other" aria-pressed="false">Another story</button>
      </div>
      <div id="cr-sh" style="margin-top:12px"></div>
      <div class="brcap" id="cr-sh-cap" aria-live="polite"></div>
      <details class="tv" style="margin-top:12px"><summary>Read page A and page B</summary><div class="pgrid even" style="margin-top:10px"><p id="cr-sh-a" style="font-size:15px"></p><p id="cr-sh-b" style="font-size:15px"></p></div></details>
    </figure>
    <aside class="notes">
      <p><b>Exact copies first.</b> The payload’s digest is ${Book.blockLink('content-addressing', 'content addressing')}, as in Dropbox: equal bytes, equal name. One lookup in the digest index catches a byte-identical page before anything else runs.</p>
      <p><b>A plain hash cannot see “nearly”.</b> Change one byte and a cryptographic hash changes completely. Simhash is built the other way round: similar inputs give similar outputs.</p>
      <p><b>Building one.</b> Split the page into features, here pairs of words. Hash each to 64 bits. For each bit position, add 1 for every feature whose hash has a 1 there and subtract 1 for every 0. The sign of each sum is one bit of the fingerprint.</p>
      <p><b>At web scale</b> Google found 64-bit fingerprints within 3 bits of each other the right test for about 8 billion pages.</p>
      <p><b>Finding the neighbours.</b> Cut the 64 bits into four blocks of 16. Two fingerprints at most 3 bits apart differ in at most 3 blocks, so at least one block matches exactly. Index every fingerprint by each block, and four exact lookups find every candidate.</p>
      <p><span class="rl">Redline.</span> Simhash is a heuristic. Use a match to mark a page, never to delete one.</p>
    </aside>
  </div>
</div></section>

<section class="plate band" id="crawler-store"><div class="wrap">
  ${plateHead(7, 'store', 'Pages go into append-only files, and repeats become pointers',
    'Every response is appended, headers and all, as one record in a large WARC file. A repeat of content already stored becomes a short revisit record that points at the first copy, and an index says where every URL’s records live.',
    { t: 'WARC is the ISO 28500 standard; revisit records and CDX indexes are how the Internet Archive and Common Crawl use it; the shared digest index is a reconstruction', rec: true }, [4, 5])}
  <div class="pgrid">
    <figure>
      <div class="row seg" role="group" aria-label="Record" id="cr-wc-pick"></div>
      <div id="cr-wc" style="margin-top:12px"></div>
      <pre class="spec" id="cr-wc-rec" style="margin-top:10px"></pre>
      <figcaption>One WARC file, records in the order they were written. Pick a record to read its header. The revisit record holds new headers and a date, and points at the response whose payload it repeats.</figcaption>
    </figure>
    <aside class="notes">
      <p><b>Reused: blob packing.</b> Many small objects go into a few big append-only files, with an index of where each one starts: Dropbox’s ${Book.blockLink('blob-packing', 'blob packing')}. A crawl writes the same shape in a standard format, so any archive tool can read it.</p>
      <p><b>Reused: content addressing.</b> The payload digest names the content. A digest already in the index means the bytes are stored; only the pointer is new.</p>
      <p><b>One digest, one owner.</b> The digest index is split across machines by the digest itself, as hosts are by name, so a copy of a page on any host finds the first one.</p>
      <p><b>Data, then pointer.</b> A digest is registered only once its record is on disk, so a revisit can never point at nothing. Two copies stored in the same instant are both kept in full: a rare waste, never a loss.</p>
      <p><b>One record, one gzip member.</b> Each record is compressed on its own, so a reader can seek to an offset and decompress just that record.</p>
      <p><b>The index is separate.</b> A CDX line maps a URL, written host-first and reversed so a site’s pages sort together, and a time to a file, an offset and a length.</p>
      <p><b>The commit point.</b> A fetch is done once its record is on disk. Only then are the page’s links handed on and its URL removed from the frontier.</p>
      <p><span class="rl">Redline.</span> Never rewrite a WARC file. Close it at a set size and from then on only read it, copy it and check it.</p>
    </aside>
  </div>
  <div class="spec" style="margin-top:20px"><pre><code>-- the CDX index: URL key, time -> where the record is
org,example)/a/b.html   20251204101500  crawl-00042.warc.gz  917331201  14882
example,mirror)/b.html  20251204101641  crawl-00042.warc.gz  917402133    611  revisit</code></pre></div>
</div></section>

<section class="plate band" id="crawler-split"><div class="wrap">
  ${plateHead(8, 'split', 'Split the web by host, and move as few hosts as possible',
    'No single machine can hold the frontier, so hosts are divided among machines. Every URL of a host goes to the machine that owns the host, so politeness, robots.txt and DNS stay local, and only links cross the network.',
    { t: 'Splitting a crawl among machines by consistent hashing is UbiCrawler’s published design; the hand-over rules are a reconstruction', rec: true }, [1, 4])}
  <div class="pgrid">
    <figure>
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
        <input type="range" id="cr-rg-v" min="1" max="64" step="1" value="16"></label>
      <div id="cr-rg" style="margin-top:8px"></div>
      <div class="kv" id="cr-rg-out" style="margin-top:12px"></div>
      <figcaption>48 hosts, each owned by one machine, named by a letter. Carmine marks hosts that moved in the last change. On the ring, a host belongs to the first machine point clockwise from its own hash.</figcaption>
    </figure>
    <aside class="notes">
      <p><b>Split by host, not by URL.</b> Hash whole URLs and every machine fetches from every site, so politeness would need machines to agree before each request. Hash the host and one machine owns each site.</p>
      <p><b>Consistent hashing.</b> Each machine takes many points on a ring. A new machine takes over only the arcs just before its points, about 1/N of all hosts. With one point each, shares are lopsided; with dozens, they even out. Drag the slider to see it.</p>
      <p><b>Links travel in batches.</b> A link to a host another machine owns goes into an outbox and is sent with others. Links to very popular pages need not travel at all: every machine meets them anyway.</p>
      <p><b>Hand over carefully.</b> A machine fetches its hosts only while it holds a lease on them. When a host moves, the old owner stops fetching it, then sends its queue and its last fetch time, and the new owner waits out the gap before its first request. Each hand-over carries the ring’s version, so a machine with an old ring cannot take a host back.</p>
      <p><span class="rl">Redline.</span> Hash mod N moves nearly every host when N changes, and every move resets a host’s timer and ships its queue.</p>
    </aside>
  </div>
  <div class="sub">
    <h3>Why the host is the unit</h3>
    <figure style="max-width:760px">
      <div class="row seg" role="group" aria-label="Split" id="cr-why-mode">
        <button type="button" class="btn sm" data-m="url" aria-pressed="false">Split by URL</button>
        <button type="button" class="btn sm" data-m="host" aria-pressed="true">Split by host</button>
      </div>
      <div id="cr-why" style="margin-top:12px"></div>
      <figcaption>Three crawler machines and two sites. Each line is a machine that may send requests to a site.</figcaption>
    </figure>
  </div>
</div></section>

<section class="plate band" id="crawler-flow"><div class="wrap">
  ${plateHead(9, 'flow', 'Links arrive faster than pages can be fetched',
    'Every page fetched yields dozens of links and several new URLs, so the work waiting grows faster than the work done. Every queue between stages gets a limit, and what happens at the limit is decided in advance.',
    { t: 'Per-site budgets are IRLbot’s; the queue limits and this model are a reconstruction', rec: true }, [6, 4])}
  <div class="pgrid">
    <figure>
      <div class="row seg" role="group" aria-label="Queue policy" id="cr-fl-mode">
        <button type="button" class="btn sm" data-m="none" aria-pressed="false">No limits</button>
        <button type="button" class="btn sm" data-m="block" aria-pressed="false">Limits that block</button>
        <button type="button" class="btn sm" data-m="spill" aria-pressed="true">Limits, and spill to disk</button>
      </div>
      <label class="sl" style="margin-top:12px;max-width:420px"><span class="sl-top"><span>Parser speed, against the fetch rate</span><span class="v" id="cr-fl-p-v"></span></span>
        <input type="range" id="cr-fl-p" min="50" max="150" step="5" value="80"></label>
      <div id="cr-fl" style="margin-top:8px"></div>
      <div class="kv" id="cr-fl-out" style="margin-top:12px"></div>
      <figcaption>Six hours of one crawler machine with 16 GB of memory, fetching up to 1,800 pages a second. Each page parsed yields 6.5 new URLs, IRLbot’s ratio, and each fetch uses one up. Assumed: a page waiting for the parser holds 100 KB, a URL in the frontier 100 bytes, and the rest of the crawler 4 GB; the limits are 2 GB of waiting pages and 4 GB of URLs.</figcaption>
    </figure>
    <aside class="notes">
      <p><b>Fetching is the bottleneck by design.</b> Politeness caps the page rate; every stage after the fetch must keep up with it, or say that it cannot.</p>
      <p><b>A full queue pushes back.</b> When the parse queue is full, fetchers wait for room instead of piling more pages into memory. The crawl slows to its slowest stage, and memory stays put.</p>
      <p><b>The frontier must not block.</b> It grows by design, about 5.5 URLs for every page fetched. If it refused URLs when full, the parser would stop, then the fetchers, and nothing would ever drain it. It spills to disk instead.</p>
      <p><b>Traps get a budget.</b> A site can generate new URLs forever. IRLbot gave each site a budget of pages that grows with how many other sites link to it; URLs beyond the budget wait behind everyone else’s.</p>
      <p><b>Shedding is a rule.</b> When even disk runs short, the lowest-priority URLs are dropped by rule and counted, so the loss is chosen and visible.</p>
      <p><span class="rl">Redline.</span> A queue without a limit is a crash on a timer.</p>
    </aside>
  </div>
</div></section>

<section class="plate band" id="crawler-plug"><div class="wrap">
  ${plateHead(10, 'plug', 'Pull the plug at any moment in the life of one URL',
    'One fetch crosses the frontier, the page store, the seen set and another machine, in a fixed order. Cut the power at any of eight moments and see what is left behind, what recovery does with it, and what would break if the order were reversed.',
    { t: 'Crash points and recovery rules are our reconstruction of a sound design', rec: true })}
  <div class="pgrid">
    <figure>${CRASH.map((c, i) => `<span class="anchor" id="crawler-plug-${i + 1}"></span>`).join('')}
      <div class="row seg" role="group" aria-label="View" id="cr-pl-view">
        <button type="button" class="btn sm" data-v="crash" aria-pressed="true">At the crash</button>
        <button type="button" class="btn sm" data-v="after" aria-pressed="false">After recovery</button>
        <button type="button" class="btn sm" data-v="broken" aria-pressed="false">If the rule were broken</button>
      </div>
      <div id="cr-pl" style="margin-top:12px"></div>
      <div class="key" id="cr-pl-key"></div>
      <div class="brcap" id="cr-pl-cap" aria-live="polite"></div>
    </figure>
    <div class="fails" id="cr-pl-list" role="group" aria-label="Crash points"></div>
  </div>
</div></section>

<section class="plate band" id="crawler-break"><div class="wrap">
  ${plateHead(11, 'break', 'Break a part: every failure lands on a rule',
    'Pick a failure. The drawing shows what stops and what carries on; the text says how the failure is noticed and which rule keeps each promise.',
    { t: 'The back-off and robots.txt rules follow Google’s and RFC 9309’s published behaviour; the rest is standard practice', rec: true })}
  <div class="pgrid">
    <figure>${FAILS.map(f => `<span class="anchor" id="crawler-break-${f.id}"></span>`).join('')}
      <div id="cr-br"></div><div class="brcap" id="cr-br-cap" aria-live="polite"></div></figure>
    <div class="fails" id="cr-br-list" role="group" aria-label="Failures"></div>
  </div>
</div></section>

<section class="plate band" id="crawler-summary"><div class="wrap">
  ${plateHead(12, 'summary', 'What you can build now',
    'Six building blocks came out of this system. Each returns in later systems, wherever work must be scheduled fairly, remembered compactly or split across machines.', null)}
  <div class="cards" id="cr-cards"></div>
  <div class="pgrid even" style="margin-top:32px">
    <div>
      <h3 style="font-size:19px;margin-bottom:8px">What a real crawler adds</h3>
      <ul class="plain">
        <li>Revisit scheduling: pages that change often are fetched again sooner, and a conditional request lets an unchanged page answer 304 instead of resending itself.</li>
        <li>Sitemaps, which list a site’s URLs with their last-change dates, as a second source of URLs.</li>
        <li>Rendering in a headless browser, for pages that build their content in JavaScript.</li>
        <li>Spam and quality scores that decide which URLs earn a place in the frontier at all.</li>
        <li>A crawl rate per site that rises while the site answers quickly and falls on errors, as Google describes for its own crawler.</li>
        <li>A published user-agent token and address ranges, so sites can tell the real crawler from impostors.</li>
      </ul>
    </div>
    <div>
      <h3 style="font-size:19px;margin-bottom:8px">Sources</h3>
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
  </div>
  ${Book.nextSheet('crawler')}
</div></section>`;

/* ============================================================ the site plan */
const NODES = {
  F: { name: 'Frontier', short: 'Frontier', ic: 'db', det: '3', href: 'crawler-frontier', sub: 'URLs, by host' },
  H: { name: 'Host cache', short: 'Hosts', ic: 'card', det: '4', href: 'crawler-hosts', sub: 'DNS, robots.txt' },
  FE: { name: 'Fetchers', short: 'Fetchers', ic: 'server', det: '9', href: 'crawler-flow', sub: '900 requests open' },
  W: { name: 'The web', short: 'Web', ic: 'globe', det: '', sub: 'example.org' },
  LK: { name: 'Links', short: 'Links', ic: 'link', det: '5', href: 'crawler-seen', sub: 'seen before?' },
  C: { name: 'Content', short: 'Content', ic: 'file', det: '6', href: 'crawler-dupes', sub: 'copy of a page?' },
  ST: { name: 'Page store', short: 'Store', ic: 'disks', det: '7', href: 'crawler-store', sub: 'WARC files' },
  PE: { name: 'Node 7', short: 'Node 7', ic: 'server', det: '8', href: 'crawler-split', sub: 'owns other hosts' },
};
const LAYOUT = {
  wide: { H: [0.47, 0.15], W: [0.86, 0.15], F: [0.12, 0.5], FE: [0.47, 0.5], C: [0.86, 0.5], PE: [0.12, 0.85], LK: [0.47, 0.85], ST: [0.86, 0.85] },
  tall: { H: [0.25, 0.09], W: [0.75, 0.09], F: [0.25, 0.36], FE: [0.75, 0.36], LK: [0.25, 0.63], C: [0.75, 0.63], PE: [0.25, 0.9], ST: [0.75, 0.9] },
};
const EDGES = [['F', 'FE'], ['FE', 'H'], ['FE', 'W'], ['FE', 'C'], ['C', 'ST'], ['FE', 'LK'], ['LK', 'F'], ['LK', 'PE']];
const same = (e, a, b) => (e[0] === a && e[1] === b) || (e[0] === b && e[1] === a);
const BR_SUB = { F: 'URLs, by host', H: 'DNS, robots.txt', FE: 'one per host', W: 'the sites', LK: 'seen before?', C: 'copy of a page?', ST: 'WARC files', PE: 'owns other hosts' };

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
  { cap: 'One crawler machine out of twenty. Its frontier holds this machine’s share of the web’s URLs, one queue per host. Press Play to follow one URL, or tap a bubble to open that box’s lesson.' },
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
  let cur = PLAN_STEPS[0], animate = false, focus = null, ready = false;
  const host = root.querySelector('#cr-plan'), stepsEl = root.querySelector('#cr-plan-steps');
  const F = fig(host, (s, W, H) => {
    focus = drawPlan(s, W, H, { edge: cur.e, msg: cur.msg, on: cur.on, pill: cur.pill, animate,
      sub: W < 640 ? null : { F: cur.e && cur.e[0] === 'FE' && cur.e[1] === 'F' ? 'example.org in 4 s' : 'URLs, by host' } });
    animate = false;
  }, { height: w => w < 640 ? 660 : clamp(w * 0.46, 400, 470),
    label: 'Site plan of a web crawler: frontier, host cache, fetchers, the web, a links stage, a content check, a page store and other crawler machines, with one URL travelling between them.' });
  stepper(stepsEl, PLAN_STEPS, (i, st) => {
    cur = st; animate = true; F.redraw();
    if (ready && focus) keepInView(host, stepsEl, ...focus);
  });
  ready = true;
}

/* ============================================================ the contract */
function contract(root) {
  const list = root.querySelector('#cr-ct-list'), card = root.querySelector('#cr-ct-card');
  let cur = 0;
  const F = fig(root.querySelector('#cr-ct'), (s, W, H) => {
    drawPlan(s, W, H, { ...PROM[cur].o, sub: W >= 640 ? BR_SUB : null, animate: false });
  }, { height: w => w < 640 ? 600 : clamp(w * 0.5, 360, 440),
    label: 'The site plan with the boxes and paths that keep the chosen promise highlighted. Each bubble opens that box’s lesson.' });
  const show = () => {
    const p = PROM[cur];
    card.innerHTML = `<h3><span class="cn">G${cur + 1}</span>${p.name}</h3><p class="ct-line">${p.line}</p>
      <dl class="ct">
        <dt>Kept by</dt><dd><ul class="kept">${p.kept.map(([t, h]) => `<li><a href="#${h}"><span class="pn" aria-label="Lesson ${PLATE_N[h]}">${PLATE_N[h]}</span>${t}</a></li>`).join('')}</ul></dd>
        <dt>Holds while</dt><dd>${p.holds}</dd>
        <dt>Not promised</dt><dd>${p.not}</dd>
        <dt>Caught by</dt><dd>${p.caught}</dd>
        <dt>Tested in</dt><dd class="chips">${testsOf(cur + 1).map(t => `<a class="chip" href="#crawler-${t}">${testLabel(t)}</a>`).join('')}</dd>
      </dl>`;
    for (const x of list.querySelectorAll('[data-g]')) x.setAttribute('aria-pressed', String(+x.dataset.g === cur));
    F.redraw();
  };
  list.innerHTML = PROM.map((p, i) => `<button type="button" class="fail" data-g="${i}" aria-pressed="false"><span class="n">G${i + 1}</span><span>${p.name}</span></button>`).join('');
  list.addEventListener('click', e => {
    const b = e.target.closest('[data-g]');
    if (!b) return;
    cur = +b.dataset.g; show(); toFig(root, '#cr-ct');
  });
  SEL.contract = n => { if (PROM[n - 1]) { cur = n - 1; show(); } };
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
  let val = { ...PRE.irl };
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
    out.innerHTML = tiles.map(([k, v, n, hi]) => `<div><div class="k">${k}</div><div class="v${hi ? ' red' : ''}">${v}</div><div class="n">${n}</div></div>`).join('');
  };
  inp.addEventListener('input', e => {
    const k = e.target.id.replace('cr-n-', '');
    const d = SL.find(x => x[0] === k);
    if (!d) return;
    val[k] = d[5](+e.target.value);
    press('');
    calc();
  });
  inp.addEventListener('click', e => {
    const b = e.target.closest('[data-p]');
    if (!b) return;
    val = { ...PRE[b.dataset.p] };
    press(b.dataset.p); setInputs(); calc();
  });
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
  let mode = 'heap', k = 10, R = frRun(mode, k);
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
    out.innerHTML = tiles.map(([kk, v, n, bad]) => `<div><div class="k">${kk}</div><div class="v${bad ? ' red' : ''}">${v}</div><div class="n">${n}</div></div>`).join('');
    F.redraw();
  };
  modeEl.addEventListener('click', e => { const b = e.target.closest('[data-m]'); if (b) { mode = b.dataset.m; show(); } });
  kIn.addEventListener('input', () => { k = +kIn.value; show(); });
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
  const spots = [];   // the strips that hold a marked item, so a phone can keep them in view
  const mark = k => st.hi.includes(k) ? ' on' : st.chg.includes(k) ? ' chg' : '';
  const heading = t => { o += S.text(0, y + 15, t, { class: 't-s t-dim' }); y += 24; };
  const row = (label, sub, chips, key, none = 'empty') => {
    if (key && mark(key)) spots.push([y, y + ch]);
    o += S.text(0, y + 17, label, { class: 't-s t-b' + (mark(key) ? ' t-hi' : '') });
    if (sub) o += S.text(0, y + 33, sub, { class: 't-s t-dim' });
    let x = lab, yy = y;
    if (!chips.length && none) o += S.text(x, yy + 17, none, { class: 't-s t-dim' });
    for (const [t, k] of chips) {
      const w = cw(t);
      if (x + w > W - 1 && x > lab) { x = lab; yy += ch + gap; }
      if (mark(k)) spots.push([yy, yy + ch]);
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
  return { o, H: y + 2, spots };
}

function frQueues(root) {
  let cur = FQ[0], ready = false;
  const host = root.querySelector('#cr-fq'), stepsEl = root.querySelector('#cr-fq-steps');
  const F = fig(host, (s, W) => { s.innerHTML = fqLayout(W, cur).o; },
    { height: w => Math.max(...FQ.map(st => fqLayout(w, st).H)),
      label: 'The frontier’s front queues, back queues, heap and fetcher, as one fetch completes and an empty back queue refills.' });
  stepper(stepsEl, FQ, (i, st) => {
    cur = st; F.redraw();
    const sp = fqLayout(F.size()[0], st).spots;
    if (ready && sp.length) keepInView(host, stepsEl, Math.min(...sp.map(x => x[0])) - 30, Math.max(...sp.map(x => x[1])) + 10);
  });
  ready = true;
}

/* ============================================================ the host cache */
function seqFig(root, { at, lanes, data, first, label }) {
  let scen = first, idx = 0, anim = false, ready = false;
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
  // the row of the current message, label included, stays above the stepper on a phone
  const st = stepper(stepsEl, steps(), i => {
    idx = i; anim = true; F.redraw();
    if (ready) keepInView(host, stepsEl, 94 + i * 40 - 32, 94 + i * 40 + 16);
  });
  ready = true;
  root.querySelector(`#${at}-scen`).addEventListener('click', e => {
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
  seqFig(root, { at: 'cr-sq', lanes: HC_LANES, data: HC_SEQ, first: 'known',
    label: 'A sequence diagram: the fetcher, the host cache, the DNS resolver and the site, and the messages between them for one fetch.' });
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
  const F = fig(root.querySelector('#cr-rb'), (s, W) => {
    const p = path(), J = rbJudge(p), live = outcome === '200';
    let o = '';
    o += S.rect(0, 0, W, 36 + RB_RULES.length * 34 + 8, { rx: 6, class: 'bx' });
    o += S.text(12, 24, 'User-agent: *', { class: 't-m' + (live ? '' : ' t-dim') });
    RB_RULES.forEach(([k, pat], i) => {
      const y = 36 + i * 34, hit = J.hits.find(h => h.i === i), win = live && J.win && J.win.i === i;
      o += S.rect(6, y, W - 12, 30, { rx: 4, class: 'bx' + (win ? ' on' : live && hit ? ' f' : ' thin') });
      o += S.text(14, y + 20, `${k}: ${pat}`, { class: 't-m' + (win ? ' t-hi t-b' : live ? '' : ' t-dim') });
      const note = !live ? '' : win ? `decides, ${hit.n}` : hit ? `matches, ${hit.n}` : 'no match';
      if (note) o += S.text(W - 14, y + 20, note, { class: 't-s' + (win ? ' t-hi t-b' : hit ? '' : ' t-dim'), 'text-anchor': 'end' });
    });
    // the verdict, in a row of its own under the file
    const t = live ? (J.allowed ? 'allowed' : 'disallowed')
      : { 404: 'no rules: fetch anything', 503: 'rules unknown: fetch nothing', timeout: 'rules unknown: fetch nothing', redir: 'unavailable: fetch anything' }[outcome];
    const pw = tw(t, 13, true, 500) + 22, py = 36 + RB_RULES.length * 34 + 18;
    o += S.rect(W / 2 - pw / 2, py, pw, 26, { rx: 13, class: 'pill' }) + S.text(W / 2, py + 17.5, t, { class: 'pill-t', 'text-anchor': 'middle' });
    s.innerHTML = o;
  }, { height: () => 36 + RB_RULES.length * 34 + 46,
    label: 'shop.example’s robots.txt, one rule a row, with the rules that match the chosen path marked and the deciding rule highlighted.' });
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
  const inp = root.querySelector('#cr-nm-in'), list = root.querySelector('#cr-nm-steps');
  const key = root.querySelector('#cr-nm-key'), ex = root.querySelector('#cr-nm-ex');
  const show = () => {
    const { steps, key: k } = nmSteps(inp.value);
    list.innerHTML = steps.map(([t, v, same], i) => `<li${same ? ' class="dim"' : ''}><b>${t}.</b> ` +
      (same ? (i ? 'No change.' : 'Already a full address.') : `<code>${esc(v)}</code>`) + '</li>').join('');
    const fp = hex(k).slice(0, 16);
    key.innerHTML = `<b>Key:</b> <code>${esc(k)}</code><br><b>Fingerprint:</b> <code>${fp.match(/.{4}/g).join(' ')}</code>, 8 bytes, the first 64 bits of its SHA-256.` +
      (k === NM_BASE ? ' This is the page’s own address: the link brings nothing new.' : '');
    for (const b of ex.querySelectorAll('[data-u]')) b.setAttribute('aria-pressed', String(b.dataset.u === inp.value));
  };
  ex.innerHTML = NM_EX.map(u => `<button type="button" class="btn sm" data-u="${esc(u)}" aria-pressed="false">${esc(u)}</button>`).join('');
  ex.addEventListener('click', e => { const b = e.target.closest('[data-u]'); if (b) { inp.value = b.dataset.u; show(); } });
  inp.addEventListener('input', show);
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
  for (let i = 0; i < 4; i++) add();
  const test = u => { const ps = bfPos(u), zero = ps.filter(p => !bits.has(p)); return { u, ps, zero }; };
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
  act.addEventListener('click', e => {
    const b = e.target.closest('[data-b]');
    if (!b) return;
    const a = b.dataset.b;
    if (a === 'add') {
      if (n >= BF_URLS.length) { cur = null; return show('All eight URLs are in. Test some, or look for a false positive.'); }
      const r = add(), old = r.ps.length - r.fresh.length; cur = r;
      show(`Added <code>${r.u}</code>, which sets ${bfList(r.ps)}` +
        (old === 0 ? '.' : old === r.ps.length ? ': all of them were 1 already.' : `; ${old} of them ${old > 1 ? 'were' : 'was'} 1 already.`) +
        ` Now ${bits.size} of 48 bits are 1.`);
    } else if (a === 'new') {
      const pool = BF_NEW, r = test(pool[iNew++ % pool.length]); cur = r;
      show(r.zero.length ? `<b>Definitely new.</b> <code>${r.u}</code> was never added: ${bfList(r.zero)} ${r.zero.length > 1 ? 'are' : 'is'} 0, and an added URL would have set ${r.zero.length > 1 ? 'them' : 'it'}.`
        : `<b>Maybe seen</b>, and wrongly: <code>${r.u}</code> was never added, but other URLs have set all its bits. That is a false positive.`);
    } else if (a === 'old') {
      if (!n) { cur = null; return show('The filter is empty. Add a URL first.'); }
      const r = test(BF_URLS[iOld++ % n]); cur = r;
      show(`<b>Maybe seen.</b> <code>${r.u}</code> was added, so all its bits are 1. The filter cannot tell that from a coincidence, so the exact set on disk gets the last word.`);
    } else if (a === 'fp') {
      let r = null;
      for (let i = 1; i <= 500 && !r; i++) { const t = test(`example.org/p/${i}`); if (!t.zero.length) r = t; }
      cur = r;
      show(r ? `<b>False positive.</b> <code>${r.u}</code> was never added, yet ${bfList(r.ps)} were all set by other URLs. Trusted alone, the filter would call it seen, and the page would never be fetched.`
        : `No false positive among 500 made-up URLs yet: with only ${bits.size} of 48 bits set, they are rare. Add more URLs and try again.`);
    } else { n = 0; bits = new Set(); cur = null; iOld = 0; show('Empty: 48 bits, all 0.'); }
  });
  show('Four URLs are in. Each set 3 bits, chosen by 3 hashes of the URL. Add more, or test a URL.');
  // the arithmetic, at web scale
  const sl = root.querySelector('#cr-bf-sl'), out = root.querySelector('#cr-bf-out');
  sl.innerHTML = `<label class="sl"><span class="sl-top"><span>Bits per URL</span><span class="v" id="cr-bf-b-v"></span></span><input type="range" id="cr-bf-b" min="2" max="32" step="0.2" value="19.2"></label>
    <label class="sl"><span class="sl-top"><span>Hash functions, k</span><span class="v" id="cr-bf-k-v"></span></span><input type="range" id="cr-bf-k" min="1" max="16" step="1" value="13"></label>`;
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
    ].map(([kk, v, nn, bad]) => `<div><div class="k">${kk}</div><div class="v${bad ? ' red' : ''}">${v}</div><div class="n">${nn}</div></div>`).join('');
  };
  sl.addEventListener('input', calc);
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
  const pick = root.querySelector('#cr-wc-pick'), rec = root.querySelector('#cr-wc-rec');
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
    rec.textContent = WC[cur].hdr;
    for (const b of pick.querySelectorAll('[data-r]')) b.setAttribute('aria-pressed', String(+b.dataset.r === cur));
    F.redraw();
  };
  pick.innerHTML = recs.map(([r, i], j) => `<button type="button" class="btn sm" data-r="${i}" aria-pressed="false">${j + 1}. ${r.type}</button>`).join('');
  pick.addEventListener('click', e => { const b = e.target.closest('[data-r]'); if (b) { cur = +b.dataset.r; show(); } });
  root.querySelector('#cr-wc').addEventListener('click', e => { const g = e.target.closest('[data-r]'); if (g) { cur = +g.dataset.r; show(); } });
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
  let mode = 'ring', ms = ['A', 'B', 'C', 'D'], v = 16, prev = null, prevN = 0, added = '';
  let own = rgOwners(mode, ms, v);
  const out = root.querySelector('#cr-rg-out'), vIn = root.querySelector('#cr-rg-v'), vV = root.querySelector('#cr-rg-v-v');
  const modeEl = root.querySelector('#cr-rg-mode'), actEl = root.querySelector('#cr-rg-act');
  const geo = W => {
    const wide = W >= 560, ringOn = mode === 'ring';
    const D = ringOn ? (wide ? Math.min(250, W * 0.4) : Math.min(W - 60, 250)) : 0;
    const gx = ringOn && wide ? D + 50 : 0, gw = W - gx, cols = gw >= 420 ? 8 : 12;
    const c = Math.min(40, (gw - (cols - 1) * 4) / cols), rows = Math.ceil(RG_HOSTS.length / cols);
    const gy = ringOn && !wide ? D + 50 : (mode === 'mod' ? 26 : 0);
    return { wide, D, gx, gy, cols, c, rows, H: Math.max(ringOn && wide ? D + 40 : 0, gy + rows * (c + 4)) };
  };
  const F = fig(root.querySelector('#cr-rg'), (s, W) => {
    const g = geo(W), moved = prev ? own.map((m, i) => m !== prev[i]) : own.map(() => false);
    let o = '';
    if (mode === 'ring') {
      const cx = g.wide ? g.D / 2 + 20 : W / 2, cy = g.D / 2 + 20, r = g.D / 2;
      o += S.circle(cx, cy, r, { class: 'ln strong' });
      const at = (p, rr) => [cx + rr * Math.sin(2 * Math.PI * p), cy - rr * Math.cos(2 * Math.PI * p)];
      for (const m of ms) for (let i = 0; i < v; i++) {
        const p = rgPos(`${m}#${i}`), [x0, y0] = at(p, r + 2), [x1, y1] = at(p, r + 12), hot = m === added;
        o += S.line(x0, y0, x1, y1, { class: 'ln ' + (hot ? 'on' : 'strong') });
        if (hot || v <= 2) { const [tx, ty] = at(p, r + 22); o += S.text(tx, ty + 4, m, { class: 't-s t-b' + (hot ? ' t-hi' : ''), 'text-anchor': 'middle' }); }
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
    ].map(([kk, vv, nn, bad]) => `<div><div class="k">${kk}</div><div class="v${bad ? ' red' : ''}">${vv}</div><div class="n">${nn}</div></div>`).join('');
    F.redraw();
  };
  actEl.addEventListener('click', e => {
    const b = e.target.closest('[data-a]');
    if (!b) return;
    const a = b.dataset.a, before = own.slice(), n0 = ms.length;
    if (a === 'add' && ms.length < RG_ALL.length) { added = [...RG_ALL].find(m => !ms.includes(m)); ms = [...ms, added].sort(); prev = before; prevN = n0; }
    else if (a === 'del' && ms.length > 2) { ms = ms.slice(0, -1); added = ''; prev = before; prevN = n0; }
    else if (a === 'reset') { ms = ['A', 'B', 'C', 'D']; added = ''; prev = null; }
    show();
  });
  modeEl.addEventListener('click', e => { const b = e.target.closest('[data-m]'); if (b) { mode = b.dataset.m; prev = null; added = ''; show(); } });
  vIn.addEventListener('input', () => { v = +vIn.value; prev = null; added = ''; show(); });
  vIn.value = v;
  show();
}

function whyHost(root) {
  let mode = 'host';
  const modeEl = root.querySelector('#cr-why-mode');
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
  modeEl.addEventListener('click', e => {
    const b = e.target.closest('[data-m]');
    if (!b) return;
    mode = b.dataset.m;
    for (const x of modeEl.querySelectorAll('[data-m]')) x.setAttribute('aria-pressed', String(x === b));
    F.redraw();
  });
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
  let mode = 'spill', pct = 80, R = flRun(mode, pct);
  const out = root.querySelector('#cr-fl-out'), pIn = root.querySelector('#cr-fl-p'), pV = root.querySelector('#cr-fl-p-v');
  const modeEl = root.querySelector('#cr-fl-mode');
  const F = fig(root.querySelector('#cr-fl'), (s, W) => {
    const x0 = 44, x1 = W - 8, X = t => x0 + (x1 - x0) * t / FL.T, ch = 110;
    let o = '';
    const panel = (y, title, max, unit, val, line) => {
      const Y = v => y + 32 + ch - ch * v / max;
      o += S.text(0, y + 12, title, { class: 't-s t-b' });
      for (const g of [0, max / 2, max]) { o += S.line(x0, Y(g), x1, Y(g), { class: 'ln', opacity: 0.35 }); o += S.text(x0 - 6, Y(g) + 4, unit(g), { class: 't-s t-dim', 'text-anchor': 'end' }); }
      if (line) { o += S.line(x0, Y(line[0]), x1, Y(line[0]), { class: 'ln dead' }); o += S.text(x1, Y(line[0]) - 5, line[1], { class: 't-s t-hi', 'text-anchor': 'end' }); }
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
      const w = tw(txt, 13, false, 600);
      o += S.text(clamp(x, w / 2, W - w / 2), y + 24, txt, { class: 't-s t-hi t-b', 'text-anchor': 'middle' });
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
    ].map(([kk, vv, nn, bad]) => `<div><div class="k">${kk}</div><div class="v${bad ? ' red' : ''}">${vv}</div><div class="n">${nn}</div></div>`).join('');
    F.redraw();
  };
  modeEl.addEventListener('click', e => { const b = e.target.closest('[data-m]'); if (b) { mode = b.dataset.m; show(); } });
  pIn.addEventListener('input', () => { pct = +pIn.value; show(); });
  pIn.value = pct;
  show();
}

/* ============================================================ deep links */
const SEL = {};
function hashHook(root) {
  const pick = h => {
    let m;
    if ((m = /^#?crawler-contract-g(\d)$/.exec(h)) && SEL.contract) SEL.contract(+m[1]);
    else if ((m = /^#?crawler-plug-(\d)$/.exec(h)) && SEL.plug) SEL.plug(+m[1]);
    else if ((m = /^#?crawler-break-([a-z]+)$/.exec(h)) && SEL.brk) SEL.brk(m[1]);
  };
  const onHash = () => { let h = ''; try { h = decodeURIComponent(location.hash); } catch (e) { /* ignore */ } pick(h); };
  window.addEventListener('hashchange', onHash);
  onLeave(() => window.removeEventListener('hashchange', onHash));
  // the same link clicked twice changes no hash, so clicks pick too; root is the course's lasting
  // <main>, so the listener goes when the sheet does, or every visit would add one more
  const onClick = e => { const a = e.target.closest('a[href^="#crawler-"]'); if (a) pick(a.getAttribute('href')); };
  root.addEventListener('click', onClick);
  onLeave(() => root.removeEventListener('click', onClick));
  onHash();
}
const toFig = (root, sel) => {
  if (window.innerWidth < 980) root.querySelector(sel).scrollIntoView({ behavior: L.reduced() ? 'auto' : 'smooth', block: 'start' });
};
// On a phone a stepper rides along the bottom of its figure. When a step lights up a strip of the
// drawing (y0..y1 inside host) that sits behind the stepper or above the screen, scroll just far
// enough to show it. Only while the stepper is stuck and on screen, so a playing figure never pulls
// the page back to itself once the reader has scrolled away. A strip taller than the gap gives up its
// margins first: its core c0..c1 shows whole, centred, if it can, else from its top.
const keepInView = (host, steps, y0, y1, c0 = y0, c1 = y1) => {
  if (!host.offsetWidth || getComputedStyle(steps).position !== 'sticky') return;
  const st = steps.getBoundingClientRect();
  if (st.bottom <= 0 || st.top >= innerHeight) return;
  const r = host.getBoundingClientRect(), a = r.top + y0, b = r.top + y1;
  const bar = document.getElementById('top'), barH = bar ? bar.offsetHeight : 0;
  const top = (bar ? Math.max(0, bar.getBoundingClientRect().bottom) : 0) + 8, bottom = Math.min(innerHeight, st.top) - 8;
  if (a >= top && b <= bottom) return;
  const land = (from, up) => b - a <= bottom - from ? (up ? from : bottom - (b - a))
    : (c1 - c0 <= bottom - from + 16 ? (from + bottom - (c1 - c0)) / 2 : from) - (c0 - y0);
  let to = a < top ? land(barH + 8, true) : land(top, false);
  const away = land(8, false);
  if (a >= top && a - away >= 8 && scrollY + a - away > 140 && matchMedia('(max-width: 979px)').matches) to = away;
  window.scrollBy({ top: a - to, behavior: L.reduced() ? 'auto' : 'smooth' });
};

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
function plug(root) {
  const list = root.querySelector('#cr-pl-list'), capEl = root.querySelector('#cr-pl-cap');
  const keyEl = root.querySelector('#cr-pl-key'), viewEl = root.querySelector('#cr-pl-view');
  let cur = 2, view = 'crash';
  const F = fig(root.querySelector('#cr-pl'), (s, W) => {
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
    // a tap never lands on the wrong number; on a phone the list of crash points is the large target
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
    const c = CRASH[cur];
    const [lead, txt] = view === 'crash' ? ['Left behind.', c.left] : view === 'after' ? ['Recovery.', c.rec] : ['If the rule were broken.', c.broken];
    capEl.innerHTML = `<h3><span class="cn">${cur + 1}</span>${c.t}</h3><p><b>${lead}</b> ${txt}</p>` +
      `<p class="rule"><b>Rule:</b> ${c.rule}</p>` +
      `<p class="keeps"><span class="dim">${view === 'broken' ? 'Would break' : 'At stake'}</span>${c.keeps.map(gchip).join('')}</p>`;
    for (const x of list.querySelectorAll('[data-c]')) x.setAttribute('aria-pressed', String(+x.dataset.c === cur));
    for (const x of viewEl.querySelectorAll('[data-v]')) x.setAttribute('aria-pressed', String(x.dataset.v === view));
    const used = new Set(), b = plState(cur, view);
    for (const [col] of PL_COLS) for (const [, v] of b[col]) { const m = /[!?+]$/.exec(v); if (m) used.add(m[0]); }
    keyEl.innerHTML = [['+', 'chg', 'changed by recovery'], ['?', 'warn', 'at risk'], ['!', 'bad', 'broken']]
      .filter(([m]) => used.has(m)).map(([, k, t]) => `<span><i class="sw ${k}"></i>${t}</span>`).join('');
    F.redraw();
  };
  list.innerHTML = PL_GROUPS.map(([name, a, z]) => `<h3 class="fg">${name}</h3>` + CRASH.slice(a, z).map((c, j) =>
    `<button type="button" class="fail" data-c="${a + j}" aria-pressed="false"><span class="n">${a + j + 1}</span><span>${c.t}</span></button>`).join('')).join('');
  list.addEventListener('click', e => { const b = e.target.closest('[data-c]'); if (b) { cur = +b.dataset.c; show(); toFig(root, '#cr-pl-view'); } });
  root.querySelector('#cr-pl').addEventListener('click', e => { const g = e.target.closest('[data-c]'); if (g) { cur = +g.dataset.c; show(); } });
  viewEl.addEventListener('click', e => { const b = e.target.closest('[data-v]'); if (b) { view = b.dataset.v; show(); } });
  SEL.plug = n => { if (CRASH[n - 1]) { cur = n - 1; show(); } };
  show();
}

/* ============================================================ break a part */
function breakIt(root) {
  const list = root.querySelector('#cr-br-list'), capEl = root.querySelector('#cr-br-cap');
  let cur = FAILS[0];
  const F = fig(root.querySelector('#cr-br'), (s, W, H) => {
    drawPlan(s, W, H, { ...cur.o, sub: W >= 640 ? BR_SUB : null, noBubbles: true, animate: false });
  }, { height: w => w < 640 ? 600 : clamp(w * 0.5, 360, 440), label: 'The site plan with the chosen failure crossed out and the path that carries on highlighted.' });
  const show = () => {
    capEl.innerHTML = `<h3><span class="cn">${FAILS.indexOf(cur) + 1}</span>${cur.t}</h3><p>${cur.w}</p>` +
      `<p class="meta"><b>Noticed by:</b> ${cur.d}</p><p class="rule"><b>Rule:</b> ${cur.r}</p>` +
      `<p class="keeps"><span class="dim">Keeps</span>${cur.k.map(gchip).join('')}</p>`;
    for (const x of list.querySelectorAll('[data-f]')) x.setAttribute('aria-pressed', String(x.dataset.f === cur.id));
    F.redraw();
  };
  list.innerHTML = FAIL_GROUPS.map(([g, name]) => `<h3 class="fg">${name}</h3>` + FAILS.filter(f => f.g === g).map(f =>
    `<button type="button" class="fail" data-f="${f.id}" aria-pressed="false"><span class="n">${FAILS.indexOf(f) + 1}</span><span>${f.t}</span></button>`).join('')).join('');
  list.addEventListener('click', e => {
    const b = e.target.closest('[data-f]');
    if (!b) return;
    cur = FAILS.find(f => f.id === b.dataset.f);
    show(); toFig(root, '#cr-br');
  });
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

Book.register({
  id: 'crawler', n: 2, title: 'A crawler schedules hosts, not URLs',
  // One lesson per plate, numbered as the plates are; the site plan is the overview, lesson 0.
  sections: [
    { id: 'crawler-plan', label: 'Overview' }, { id: 'crawler-contract', label: 'The contract' },
    { id: 'crawler-numbers', label: 'The numbers' }, { id: 'crawler-frontier', label: 'Frontier' },
    { id: 'crawler-hosts', label: 'Hosts' }, { id: 'crawler-seen', label: 'Seen URLs' },
    { id: 'crawler-dupes', label: 'Duplicates' }, { id: 'crawler-store', label: 'Page store' },
    { id: 'crawler-split', label: 'Many machines' }, { id: 'crawler-flow', label: 'Backpressure' },
    { id: 'crawler-plug', label: 'Pull the plug' }, { id: 'crawler-break', label: 'Break a part' },
    { id: 'crawler-summary', label: 'What you can build' },
  ],
  parts: [
    ['The whole system', ['crawler-plan', 'crawler-contract', 'crawler-numbers']],
    ['One URL, step by step', ['crawler-frontier', 'crawler-hosts', 'crawler-seen', 'crawler-dupes', 'crawler-store']],
    ['Many machines', ['crawler-split', 'crawler-flow']],
    ['When things go wrong', ['crawler-plug', 'crawler-break']],
    ['Wrap-up', ['crawler-summary']],
  ],
  mount(root) {
    root.innerHTML = HTML;
    const run = [sitePlan, contract, numbers, frontier, frQueues, hostSeq, robots, normalizer, bloom, simhashFig, warc,
      ring, whyHost, flow, plug, breakIt, cards, hashHook];
    for (const f of run) {
      try { f(root); } catch (err) { console.error('figure failed:', f.name, err); }
    }
  },
});
})();
