/* Sheet 1: Dropbox. Every figure on this sheet is drawn by the code below. */
(() => {
'use strict';
const L = Book.lib;
const { S, esc, fig, stepper, token, bubble, route, icon, tw, fmt, bytes, short, sha256, clamp, rng, head, onLeave } = L;

/* ===================================================================== markup */
const SAMPLE = 'Notes from Tuesday. The upload path hashes every block before it talks to the server, so the server can say which blocks it already has. A save that changes one paragraph should send one or two blocks, not the whole file. We measured a 40 MB slide deck: after a one-word edit near the start, fixed blocks re-sent everything after the edit, while content-defined blocks re-sent a single block. Next week we test photos, which change completely when edited, and logs, which only ever grow at the end.';

/* ===================================================================== the contract */
// What the system promises its users. The contract plate shows which boxes keep each promise,
// every plate says which promises it keeps, and the two failure plates test them.
const PROM = [
  { name: 'Saved means safe',
    line: 'Once Dropbox says a save is done, its bytes survive failed disks, failed machines and a whole zone going dark.',
    kept: [['Bytes reach every node of a volume before the index row', 'dropbox-store'], ['Parity, and repair before a second failure', 'dropbox-parity'],
      ['A second zone, copied within a second', 'dropbox-store'], ['A commit is acknowledged once a replica has it', 'dropbox-journal'],
      ['Checkers that re-read what was written', 'dropbox-proof']],
    holds: 'Fewer fragments of a volume fail than it has parity before repair ends; failures are independent; and no zone is destroyed in the second before its new blocks reach the other.',
    not: 'Files you delete yourself. Redundancy cannot stop a bug that writes bad bytes into every copy; only checkers catch that.',
    caught: 'Checksums on every read, a scrubber that re-reads every disk, and read-backs of a sample of new blocks.',
    o: { on: ['BS', 'ST'], hot: [['A', 'BS'], ['BS', 'ST']], pill: { at: 'ST', t: 'parity, 2 zones, checkers' } } },
  { name: 'Never half a file',
    line: 'Every device sees either the old version or the whole new one, never a mix of the two.',
    kept: [['Blocks first, names second', 'dropbox-commit'], ['One transaction per commit', 'dropbox-journal'],
      ['A block is indexed only if its bytes match its hash', 'dropbox-store'], ['Download to a temporary file, flush it, then rename', 'dropbox-trees']],
    holds: 'Clients keep the order (upload, then commit; flush, then rename) and commit only a file that held still while it was read.',
    not: 'A folder of files saved together. Each file is atomic; another device may see some of the new files before the rest.',
    caught: 'The commit itself: the server refuses a block list that names a block it does not have.',
    o: { on: ['A', 'M', 'B'], hot: [['A', 'BS'], ['A', 'M']], pill: { at: 'M', t: 'blocks first, then names' } } },
  { name: 'No silent overwrite',
    line: 'Two edits to the same file never erase each other; the later one is kept as a conflicted copy.',
    kept: [['A commit names the revision it started from', 'dropbox-commit'], ['A retry carries its request id', 'dropbox-commit'],
      ['The three-tree merge', 'dropbox-trees'], ['A download replaces a file only if it still matches Synced', 'dropbox-trees']],
    holds: 'Revisions come from the server’s counter, never from device clocks.',
    not: 'A merge of the two edits. A person reconciles the conflicted copy.',
    caught: 'The revision check inside the commit transaction.',
    o: { on: ['A', 'B', 'M'], hot: [['A', 'M'], ['B', 'M']], pill: { at: 'M', t: 'parent rev must match' } } },
  { name: 'Every change arrives',
    line: 'Every device eventually sees every committed change, in commit order within each namespace.',
    kept: [['A numbered journal per namespace, a cursor per device', 'dropbox-journal'], ['Notifications as hints, bounded by a timeout', 'dropbox-push'],
      ['Apply first, then save the cursor', 'dropbox-journal']],
    holds: 'A device comes back before its cursor expires, and failover never loses an acknowledged commit.',
    not: 'Order across namespaces: moving a file between a shared folder and your own is two changes, which can arrive either way round. And “eventually” can mean one long-poll timeout.',
    caught: 'Every long-poll compares the device’s cursor with the journal head: when it arrives, and again before it answers “no changes”.',
    o: { on: ['M', 'N', 'B'], hot: [['M', 'N'], ['N', 'B'], ['B', 'M']], pill: { at: 'B', t: 'cursor, then catch up' } } },
  { name: 'Right bytes',
    line: 'What you read back is exactly what was written, bit for bit.',
    kept: [['A block’s name is its SHA-256', 'dropbox-blocks'], ['Rehashed on upload, on every read and by the receiving device', 'dropbox-store']],
    holds: 'No two different blocks share a SHA-256. The odds that any two ever do are below 10⁻⁴⁰.',
    not: 'A file that was already corrupt on your disk. Dropbox faithfully syncs whatever you saved.',
    caught: 'Hash and checksum checks at every hop, and a scrubber for data nobody reads.',
    o: { on: ['A', 'BS', 'ST', 'B'], hot: [['A', 'BS'], ['BS', 'ST'], ['BS', 'B']], pill: { at: 'BS', t: 'hash checked at every hop' } } },
  { name: 'Work goes on offline',
    line: 'Your files stay readable and editable without a network, and your changes sync when it returns.',
    kept: [['Files live on local disk; sync runs behind them', 'dropbox-trees'], ['The Synced tree remembers what is pending, across restarts', 'dropbox-trees']],
    holds: 'The local disk works.',
    not: 'Seeing other people’s edits while you are offline. Two offline edits to one file become a conflicted copy (G3).',
    caught: 'On reconnect, the planner compares the three trees.',
    o: { on: ['A', 'B'], deadEdges: [['A', 'M'], ['A', 'BS'], ['N', 'B'], ['B', 'M'], ['BS', 'B']], pill: { at: 'A', t: 'works from local disk' } } },
  { name: 'Nothing deleted by accident',
    line: 'Space is reclaimed only from blocks no version uses, and only after checks; deleted files can be restored for a while.',
    kept: [['Old revisions stay in the journal and keep their blocks', 'dropbox-journal'], ['The collector marks, waits a day, then rechecks', 'dropbox-collector'],
      ['Deleted extents go to trash and are inspected', 'dropbox-proof']],
    holds: 'The collector sees every journal, and no commit takes longer than the day between mark and delete. Both are enforced: a partial scan deletes nothing, and a stale check starts over.',
    not: 'A delete you make on purpose: it syncs to every device. Version history is the undo, for a period that depends on the plan.',
    caught: 'The Extent Referee and the Trash Inspector check every deletion before its disk space is reused.',
    o: { on: ['M', 'ST'], hot: [['M', 'ST']], pill: { at: 'ST', t: 'trash, then two checks' } } },
];
const gchip = g => `<a class="gk" href="#dropbox-contract-g${g}"><b>G${g}</b>${PROM[g - 1].name}</a>`;
// where each promise is tested: every crash point and failure that names it, so the two lists cannot drift apart
const testsOf = g => [...CRASH.flatMap((c, i) => c.keeps.includes(g) ? ['plug-' + (i + 1)] : []),
  ...FAILS.flatMap(f => f.k.includes(g) ? ['break-' + f.id] : [])];

/* ===================================================================== failure data */
// Two lessons cut the power at nine moments of one save; one more breaks one part at a time.
// Both are defined before the markup because the markup carries an anchor for each.
const PL_COLS = [['A', 'Laptop A', 'laptop'], ['S', 'Block store', 'disks'], ['J', 'Journal, ns 7', 'db'], ['B', 'Laptop B', 'laptop']];
const PL_BASE = {
  A: [['Local', 'r42'], ['Synced', 'r41'], ['To do', 'upload']],
  S: [['h1, h2', 'stored'], ['h3', '—'], ['h3 indexed', 'no']],
  J: [['1041', 'rev 41'], ['1042', '—'], ['Primary', 'up']],
  B: [['File', 'r41'], ['Temp', '—'], ['Cursor', '1041']],
};
const PL_DONE = {
  A: [['Local', 'r42'], ['Synced', 'r42'], ['To do', 'nothing']],
  S: [['h1, h2', 'stored'], ['h3', 'stored'], ['h3 indexed', 'yes']],
  J: [['1041', 'rev 41'], ['1042', 'rev 42'], ['Primary', 'up']],
  B: [['File', 'r42'], ['Temp', '—'], ['Cursor', '1042']],
};
const PL_SENT = { ...PL_DONE, B: PL_BASE.B };   // Laptop A is done; Laptop B has not caught up yet
// Each view is [state, patch]; a patch key is "column.row". A value ending in ! is broken, in ? at risk.
const CRASH = [
  { s: 'Before the upload', t: 'Laptop A crashes before uploading anything',
    v: { crash: [PL_BASE, { 'A.To do': 'lost?' }], after: [PL_DONE, {}],
      broken: [PL_BASE, { 'A.To do': 'nothing!', 'B.File': 'stuck at r41!' }] },
    left: 'Your edit is on Laptop A’s disk and nowhere else, and whatever the client had planned in memory is gone.',
    rec: 'On restart the planner compares the three trees. Local is r42 and Synced is still r41, so it plans the upload again and runs it to the end.',
    rule: 'Pending work is the difference between trees kept on disk, never a queue held only in memory.',
    broken: 'Had the client kept its to-do list only in memory, the restart would find nothing to do. Laptop B would keep rev 41 until you happened to edit the file again.',
    keeps: [6] },
  { s: 'Mid-upload', t: 'The Wi-Fi drops halfway through uploading h3',
    v: { crash: [PL_BASE, { 'S.h3': 'partial?', 'A.To do': 'retry put' }], after: [PL_DONE, {}],
      broken: [PL_DONE, { 'S.h3': 'truncated!', 'S.h3 indexed': 'yes!', 'B.File': 'r42 unreadable!' }] },
    left: 'The block service holds part of h3. It was never indexed, so as far as the rest of the system knows, h3 does not exist.',
    rec: 'The partial upload is thrown away. Laptop A puts h3 again, and the block service indexes it only once the bytes hash to h3.',
    rule: 'A block is indexed only after its bytes hash to its name.',
    broken: 'Had the service indexed whatever arrived, the commit would succeed against a truncated h3. Every device would download bytes that fail its own hash check: rev 42 would exist, and nobody could open it.',
    keeps: [5, 2] },
  { s: 'Before the commit', t: 'Laptop A crashes after h3 is stored, before it commits',
    v: { crash: [PL_BASE, { 'S.h3': 'orphan?', 'S.h3 indexed': 'yes' }], after: [PL_DONE, {}],
      broken: [PL_BASE, { 'A.Synced': 'r42', 'A.To do': 'nothing!', 'J.1042': 'rev 42!', 'S.h3': 'missing!', 'B.File': 'can’t fetch h3!', 'B.Cursor': '1042' }] },
    left: 'h3 is stored and indexed, but no journal entry names it yet. No device can see rev 42, so nothing is half-visible.',
    rec: 'On restart the planner still sees Local r42 against Synced r41 and runs the upload again: the server already has h3, and the commit lands. Had Laptop A never come back, the collector would delete the orphan days later.',
    rule: 'Blocks first, names second.',
    broken: 'Had Laptop A committed first, entry 1042 would name a block that was never stored. Laptop B would fail to fetch h3, and Laptop A, believing itself synced, would never upload it.',
    keeps: [2, 7] },
  { s: 'Primary dies', t: 'The metadata primary dies just after acknowledging 1042',
    v: { crash: [PL_SENT, { 'J.1042': 'rev 42?', 'J.Primary': 'down?' }], after: [PL_DONE, { 'J.Primary': 'promoted' }],
      broken: [PL_SENT, { 'J.1042': 'another edit!', 'J.Primary': 'promoted', 'A.Local': 'r41!', 'A.Synced': 'r41!', 'B.Cursor': '1042', 'B.File': 'never r42!' }] },
    left: 'Laptop A has its “ok” and has marked rev 42 synced. Everything now depends on 1042 surviving the primary.',
    rec: 'The commit was acknowledged only after a replica had it, and failover promotes the replica furthest ahead, so the new primary holds 1042. The old primary was fenced off first, so it can never accept another write.',
    rule: 'Acknowledge a commit only once a replica has it; fence the old primary, then promote the replica furthest ahead.',
    broken: 'Had the primary acknowledged first, the new primary would never have heard of 1042 and would reuse that number. Laptop A would then see rev 41 on the server and download it over your edit: an acknowledged save, gone everywhere.',
    keeps: [1, 4] },
  { s: '“ok” lost', t: 'The commit lands, but its “ok” never reaches Laptop A',
    v: { crash: [PL_SENT, { 'A.Synced': 'r41', 'A.To do': 'commit?' }], after: [PL_DONE, {}],
      broken: [PL_SENT, { 'A.Synced': 'r41', 'A.Local': 'r42 + copy!', 'A.To do': 'upload copy!' }] },
    left: 'Entry 1042 is in the journal, but Laptop A cannot tell a lost request from a lost answer.',
    rec: 'Laptop A sends the same commit again, with the same request id. The server finds that id already done and returns the first answer, “ok, rev 42”. Had the id expired first, crash point 6’s same-bytes rule would still recognise the edit as its own.',
    rule: 'Every commit carries a request id, and a repeated id gets the first answer.',
    broken: 'Without the request id, the retry still says it started from rev 41, but the latest is now rev 42: your own edit, though the server cannot tell. The retry is refused as a conflict, and you get a conflicted copy of your own file.',
    keeps: [3] },
  { s: 'Before marking synced', t: 'Laptop A crashes after the “ok”, before it updates Synced',
    v: { crash: [PL_SENT, { 'A.Synced': 'r41?', 'A.To do': 'lost?' }], after: [PL_DONE, {}],
      broken: [PL_SENT, { 'A.Synced': 'r41', 'A.Local': 'r42 + copy!', 'A.To do': 'upload copy!' }] },
    left: 'The server has rev 42 and so does Laptop A’s disk, but Laptop A’s Synced tree still says r41.',
    rec: 'On restart the planner sees Local and Remote both changed from r41, to the same bytes. The rule for that case is “mark synced”, and nothing crosses the network.',
    rule: 'Compare content, not just revision numbers: two sides that changed to the same bytes agree.',
    broken: 'A planner that compared only revisions would see two different changes to one file. It would make a conflicted copy, exactly as if someone else had edited it.',
    keeps: [3] },
  { s: 'Wake-up lost', t: 'The notification to Laptop B is lost',
    v: { crash: [PL_SENT, { 'B.Cursor': '1041?' }], after: [PL_DONE, {}],
      broken: [PL_SENT, { 'B.Cursor': 'stuck at 1041!', 'B.File': 'r41!' }] },
    left: 'Entry 1042 is committed, but the publish that should wake Laptop B never reached its notification server. That server still believes the head is 1041, so B’s long-poll waits.',
    rec: 'The long-poll times out within minutes. Before answering “no changes”, the server reads the real head from the metadata service, finds 1042 and answers “changes” instead, so B catches up. A reply lost on the last hop is simpler: B’s connection breaks, and the server it reconnects to checks the same way.',
    rule: 'A hint can be lost, so every wait ends in a check against the journal itself.',
    broken: 'Had the server answered timeouts from the heads it happened to hear, it would say “no changes” every few minutes, forever. Laptop B would sit at 1041 until the next change in the namespace, however long that took.',
    keeps: [4] },
  { s: 'Mid-download', t: 'Laptop B crashes halfway through writing the file',
    v: { crash: [PL_SENT, { 'B.Temp': 'half r42?' }], after: [PL_DONE, { 'B.Temp': 'deleted' }],
      broken: [PL_SENT, { 'B.File': 'mix 41/42!', 'B.Cursor': '1043', 'J.1043': 'the mix!', 'A.Local': 'the mix!', 'A.Synced': 'the mix!' }],
      also: [PL_SENT, { 'B.File': 'empty!', 'B.Cursor': '1043', 'J.1043': 'empty file!', 'A.Local': 'empty!', 'A.Synced': 'empty!' }] },
    left: 'Half of r42 sits in a temporary file. report.pdf itself is still a complete r41, and Synced still says r41.',
    rec: 'On restart the client deletes the temporary file. Remote is r42 and Synced is r41, so the planner downloads again. Only a complete, hash-checked file is flushed to disk and renamed into place, and only then does Synced move.',
    rule: 'Write to a temporary file, flush it to disk, rename it into place, and only then advance Synced.',
    broken: 'Had B written straight into report.pdf and advanced Synced first, the restart would find the torn file differing from Synced, and the planner would upload it to every device as your edit.',
    also: '<b>Flush before you rename.</b> Without the flush, a power cut can keep the rename but lose the bytes: on some file systems report.pdf comes back empty while Synced already says r42, and the empty file is uploaded as your edit.',
    keeps: [2] },
  { s: 'Before saving the cursor', t: 'Laptop B crashes after applying 1042, before saving its cursor',
    v: { crash: [PL_DONE, { 'B.Cursor': '1041?' }], after: [PL_DONE, {}],
      broken: [PL_SENT, { 'B.Cursor': '1042!', 'B.File': 'r41!' }] },
    left: 'report.pdf is already r42 on disk, but the saved cursor still says 1041.',
    rec: 'On restart B reads from 1041 again and gets 1042 a second time. Applying it again changes nothing, because the file already matches; then the cursor moves to 1042.',
    rule: 'Apply first, then save the cursor; applying an entry twice must be harmless.',
    broken: 'Had B saved the cursor first and crashed before downloading, it would restart at 1042, ask only for later entries, and never fetch rev 42.',
    keeps: [4] },
];

const FAIL_GROUPS = [['dev', 'Devices and networks'], ['srv', 'Servers'], ['disk', 'Disks and zones'], ['race', 'Races, bugs and people']];
const FAILS = [
  { id: 'wifi', g: 'dev', s: 'Wi-Fi drops', t: 'Wi-Fi drops halfway through an upload',
    o: { deadEdges: [['A', 'BS']], on: ['A'], pill: { at: 'A', t: '2 of 3 blocks stored' } },
    w: 'Blocks that arrived are kept under their hashes; a partial block is never indexed, and no commit was sent, so no device sees anything. On reconnect the client commits again, and the “need” list names only what is still missing.',
    d: 'Laptop A: its put times out.',
    r: 'Blocks first, names second; a put by hash is idempotent.', k: [2, 6] },
  { id: 'crash', g: 'dev', s: 'Crash mid-download', t: 'Laptop B crashes while writing the file',
    o: { dead: ['B'], hot: [['BS', 'B']], pill: { at: 'B', t: 'Synced not advanced' } },
    w: 'The download was going to a temporary file, and Synced had not moved. On restart Remote still differs from Synced, so the planner simply downloads again.',
    d: 'Laptop B itself, on restart: its trees disagree.',
    r: 'Write to a temporary file, flush it, rename it into place, then advance Synced.', k: [2] },
  { id: 'offline', g: 'dev', s: 'Offline for months', t: 'A phone stays offline for three months',
    o: { on: ['B'], hot: [['B', 'M']], pill: { at: 'B', t: 'cursor too old: reset' } },
    w: 'The journal has dropped its oldest deletions, so replaying from the old cursor could miss one. The server answers <code>reset</code>: the phone rebuilds Remote from a full listing and takes a fresh cursor. Synced still tells “deleted there” from “created here”.',
    d: 'The metadata service, on the phone’s first read.',
    r: 'An expired cursor gets an explicit reset, never a silent gap.', k: [4, 6] },
  { id: 'notify', g: 'srv', s: 'Notification server dies', t: 'A notification server dies',
    o: { dead: ['N'], deadEdges: [['N', 'B'], ['M', 'N']], hot: [['B', 'M']], pill: { at: 'B', t: 'reconnect, check cursor' } },
    w: 'Every long-poll it held drops. Each device reconnects to another server, which compares the device’s cursor with the journal head, so a change made during the outage is noticed at once.',
    d: 'The devices: their connections break.',
    r: 'A notification is a hint; the cursor and the journal are the truth.', k: [4] },
  { id: 'storm', g: 'srv', s: 'Reconnect storm', t: 'A million devices reconnect at once',
    o: { on: ['N'], hot: [['B', 'N']], pill: { at: 'N', t: 'backoff: 60' } },
    w: 'When a server comes back, or a network outage ends, every device it served reconnects in the same second. Clients wait a random delay before retrying, and a long-poll reply can carry a <code>backoff</code> telling the device how long to wait.',
    d: 'The notification servers: connection rate and load.',
    r: 'Spread retries with random delay, and let the server ask for backoff.', k: [4] },
  { id: 'failover', g: 'srv', s: 'Metadata primary fails', t: 'A metadata shard’s primary fails',
    o: { dead: ['M'], deadEdges: [['A', 'M'], ['B', 'M']], on: ['A'], pill: { at: 'M', t: 'promote replica, fence old' } },
    w: 'Commits to that shard fail for a few seconds; other shards carry on. Each acknowledged commit already reached a replica, so promoting the replica furthest ahead loses none. The old primary is fenced off first and can never write again.',
    d: 'Health checks on the primary; clients see errors and retry.',
    r: 'Acknowledge only once a replica has it; fence, then promote the replica furthest ahead.', k: [1, 4] },
  { id: 'alone', g: 'srv', s: 'Replicas unreachable', t: 'No replica can confirm a commit',
    o: { on: ['M'], hot: [['A', 'M']], pill: { at: 'M', t: 'no replica: refuse commits' } },
    w: 'Cut off from its replicas, the primary refuses commits: alone, each “ok” would live on one machine, for the next failover to erase. MySQL’s semi-sync replication does the opposite: after a timeout, it quietly goes asynchronous.',
    d: 'Commit errors on one shard, and an alarm when its replicas stop confirming.',
    r: 'If a promise cannot be kept, refuse the work; never weaken it quietly.', k: [1, 4] },
  { id: 'disk', g: 'disk', s: 'A disk dies', t: 'A disk in the block store dies',
    o: { on: ['ST'], hot: [['BS', 'ST']], pill: { at: 'ST', t: 'read another copy' } },
    w: 'Reads of its blocks go to another copy, or are decoded from surviving fragments. The cell’s master rebuilds every lost fragment elsewhere, most exposed volumes first, reading from many disks at once.',
    d: 'The storage node’s health checks, and the cell’s master, which also alarms when repairs fall behind.',
    r: 'Spare redundancy in every volume, restored before a second failure lands.', k: [1] },
  { id: 'rack', g: 'disk', s: 'A rack loses power', t: 'A whole rack loses power',
    o: { on: ['ST'], hot: [['BS', 'ST']], pill: { at: 'ST', t: 'one fragment per rack' } },
    w: 'Dozens of disks vanish at once: a correlated failure, outside the independent-failure arithmetic. Because no volume keeps two fragments in one rack, each loses at most one, and repair proceeds as for single disks.',
    d: 'The cell’s master: many nodes stop at once.',
    r: 'Put each fragment of a volume in a different failure domain.', k: [1] },
  { id: 'zone', g: 'disk', s: 'A zone goes dark', t: 'A whole zone goes dark',
    o: { on: ['ST'], hot: [['BS', 'ST']], pill: { at: 'ST', t: 'the other zone serves' } },
    w: 'Every block also lives in the other zone, so reads and new writes move there. Blocks put in the last second may not have crossed yet; Dropbox counts that window in its durability model.',
    d: 'Zone health checks and traffic management.',
    r: 'Two zones, the second copied within about a second.', k: [1] },
  { id: 'lag', g: 'disk', s: 'Cross-zone copy lags', t: 'The copy to the other zone falls behind',
    o: { on: ['ST'], hot: [['BS', 'ST']], pill: { at: 'ST', t: 'cross-zone lag: 40 min' } },
    w: 'A slow link means new blocks live in one zone for minutes, not the second the durability model assumed. Nothing has failed, yet until the backlog drains, losing that zone would lose acknowledged saves.',
    d: 'An alarm on replication lag, and the Cross-zone Verifier.',
    r: 'Every bound a promise relies on is measured, with an alarm when it grows.', k: [1] },
  { id: 'rot', g: 'disk', s: 'Silent bit rot', t: 'A block silently rots on disk',
    o: { on: ['BS', 'ST'], hot: [['BS', 'ST']], pill: { at: 'BS', t: 'checksum mismatch' } },
    w: 'The checksum fails when the block is read, or the disk scrubber finds it first. The block is rebuilt from another copy or from parity, and the bad copy is replaced.',
    d: 'Checksums on every read; the scrubber for blocks nobody reads.',
    r: 'Verify on every read, and scan what nobody reads.', k: [1, 5] },
  { id: 'both', g: 'race', s: 'Two edit one file', t: 'Two laptops edit the same file offline',
    o: { on: ['A', 'B'], hot: [['A', 'M'], ['B', 'M']], pill: { at: 'M', t: 'rev 41 is stale' } },
    w: 'Whoever commits first gets rev 42. The second commit says it started from rev 41, so it is refused, and that laptop keeps its version as a conflicted copy. Nothing is lost; a person decides.',
    d: 'The revision check inside the commit.',
    r: 'Compare-and-swap on the revision, then the three-tree merge.', k: [3] },
  { id: 'torn', g: 'race', s: 'File changes mid-upload', t: 'The file changes while it uploads',
    o: { on: ['A'], hot: [['A', 'BS']], pill: { at: 'A', t: 'file changed: start again' } },
    w: 'The client reads report.pdf while an app is still saving it: its blocks mix old and new, a version that never existed. It commits only if no change event arrived and the size and modified time still match. Otherwise it starts again.',
    d: 'The client’s before-and-after check of the file.',
    r: 'Commit only a version that held still while it was read.', k: [2] },
  { id: 'swap', g: 'race', s: 'Edit during download', t: 'You edit a file as a download replaces it',
    o: { on: ['B'], hot: [['BS', 'B']], pill: { at: 'B', t: 'disk ≠ Synced: conflict' } },
    w: 'Just before the rename, the client checks that report.pdf still matches Synced. Your edit means it does not, so the edit stays and r42 lands beside it as a conflicted copy. Swapping in one call, then checking what came out, closes the gap between check and rename.',
    d: 'Laptop B itself: the file on disk no longer matches Synced.',
    r: 'A download is a compare-and-swap too.', k: [3] },
  { id: 'gc', g: 'race', s: 'Collector meets upload', t: 'The collector meets a slow upload',
    o: { on: ['M', 'ST'], hot: [['M', 'ST']], pill: { at: 'ST', t: 'h3 marked, not deleted' } },
    w: 'Between put and commit, no journal entry names h3, so the collector marks it. But a commit treats a marked block as missing, so the client puts h3 again, clearing the mark; deletion needs the mark still there a day later.',
    d: 'h3’s index row: the commit sees the mark, or the collector’s recheck sees the commit.',
    r: 'Delete in two steps a day apart, and make both sides meet at one row.', k: [2, 7] },
  { id: 'deploy', g: 'race', s: 'A bug writes bad bytes', t: 'A storage release writes bad bytes',
    o: { on: ['BS', 'ST'], hot: [['BS', 'ST']], pill: { at: 'ST', t: 'read-back check fails' } },
    w: 'A new release writes some blocks wrongly into every copy it makes, so redundancy cannot help. The Storage Watcher reads samples back a minute later and catches it. Releases go out one zone at a time, so the other zone still holds good copies.',
    d: 'The Storage Watcher’s read-backs of new blocks.',
    r: 'Check what was written, with checkers independent of the writer.', k: [1, 5] },
  { id: 'oops', g: 'race', s: 'An operator slips', t: 'An operator orders the wrong rack wiped',
    o: { on: ['ST'], hot: [['BS', 'ST']], pill: { at: 'ST', t: 'drain first, then wipe' } },
    w: 'A mistyped rack number marks healthy disks for wiping. The tool refuses until the cell’s master has drained them, rebuilding every fragment elsewhere. Even a delete that gets through waits in trash before its space is reused.',
    d: 'The wiping tool’s own check with the cell’s master.',
    r: 'People ask and tools check: nothing is destroyed until the system agrees it is redundant.', k: [1, 7] },
];
const BR_SUB = { A: 'uploads', B: 'downloads', M: 'commits', BS: 'put, get', N: 'long-polls', ST: 'two zones' };
const testLabel = t => {
  const [k, v] = t.split(/-(.+)/);
  return k === 'plug' ? `Crash ${v}` : (FAILS.find(f => f.id === v) || { s: v }).s;
};

/* ===================================================================== lessons */
// The overview is lesson 0. Lessons are numbered as listed here, so a number written anywhere on
// the sheet comes from this list and cannot drift when a lesson is added or split.
const SECTIONS = [
  { id: 'dropbox-plan', label: 'Overview' }, { id: 'dropbox-contract', label: 'The contract' },
  { id: 'dropbox-numbers', label: 'The numbers' }, { id: 'dropbox-blocks', label: 'Blocks' },
  { id: 'dropbox-commit', label: 'Commit' }, { id: 'dropbox-collector', label: 'The collector' },
  { id: 'dropbox-journal', label: 'Journal' }, { id: 'dropbox-push', label: 'Push' },
  { id: 'dropbox-store', label: 'Block store' }, { id: 'dropbox-parity', label: 'Parity' },
  { id: 'dropbox-proof', label: 'Durability' }, { id: 'dropbox-trees', label: 'Three trees' },
  { id: 'dropbox-plug', label: 'Pull the plug' }, { id: 'dropbox-catchup', label: 'Catching up' },
  { id: 'dropbox-break', label: 'Break a part' }, { id: 'dropbox-summary', label: 'What you can build' },
];
const PARTS = [
  ['The whole system', ['dropbox-plan', 'dropbox-contract', 'dropbox-numbers']],
  ['One save, step by step', ['dropbox-blocks', 'dropbox-commit', 'dropbox-collector', 'dropbox-journal', 'dropbox-push']],
  ['Keeping bytes safe', ['dropbox-store', 'dropbox-parity', 'dropbox-proof']],
  ['When things go wrong', ['dropbox-trees', 'dropbox-plug', 'dropbox-catchup', 'dropbox-break']],
  ['Wrap-up', ['dropbox-summary']],
];
const LN = id => SECTIONS.findIndex(s => s.id === id);
const partName = id => (PARTS.find(([, ids]) => ids.includes(id)) || [''])[0];
const lessonLink = id => `<a href="#${id}">lesson ${LN(id)}, ${SECTIONS[LN(id)].label}</a>`;
// the promises a list of crash points or failures tests, in order
const tested = list => [...new Set(list.flatMap(x => x.keeps || x.k))].sort((a, b) => a - b);

// A lesson is read in beats (core.js): one item of its stage at a time, its words in the panel at
// the foot of the screen. It opens on a card that says where it sits and what it shows, in order,
// and closes on one that says what to remember, which promises it keeps and where its facts come from.
const lesson = (id, body, cls = 'plate') => `
<section class="${cls} lesson" id="${id}"><div class="lw"><div class="stage">${body}
</div></div></section>`;
const intro = (id, title, lede, agenda) => `
  <div data-it="intro" class="intro"><p class="kick">Lesson ${LN(id)} · ${partName(id)}</p><h2>${title}</h2>
    <p class="lede">${lede}</p>${agenda ? `<p class="kick">In this lesson</p><ol class="agenda">${agenda.map(a => `<li><span>${a}</span></li>`).join('')}</ol>` : ''}</div>`;
const recap = (remember, keeps, src, keepsHead = 'Promises this lesson keeps') => `
  <div data-it="recap" class="recap"><h3>Remember</h3><ul class="rm">${remember.map(r => `<li>${r}</li>`).join('')}</ul>
    ${keeps && keeps.length ? `<h3>${keepsHead}</h3><p class="keeps">${keeps.map(gchip).join('')}</p>` : ''}
    <h3>Where this comes from</h3><p class="src">${src}</p></div>`;

const HTML = `
<section class="bp lesson" id="dropbox-plan"><div class="lw"><div class="stage">
  <div data-it="intro" class="intro">
    <p class="kick">System 1 of ${Book.toc.length} · Overview</p>
    <h1>Dropbox moves names, not files</h1>
    <p class="lede">When you save a file, your laptop cuts it into 4 MB blocks and names each block by its SHA-256 hash. After that, devices mostly trade lists of names through a numbered journal. A block crosses the network only when the other side does not have it yet.</p>
    <p class="meta-l">An overview and ${SECTIONS.length - 1} lessons · About 65 minutes · Opens 10 building blocks</p>
    <p class="kick">The route</p>
    <ol class="agenda">${PARTS.slice(0, -1).map(([name, ids]) => `<li><span>${name}<span class="dim">, lessons ${LN(ids[0]) || 1} to ${LN(ids[ids.length - 1])}</span></span></li>`).join('')}</ol>
  </div>
  <figure data-it="plan" class="s-fig"><div id="db-plan"></div><div id="db-plan-steps"></div></figure>
  ${recap(['<b>A file is a list of block hashes.</b> A save uploads only the blocks the server lacks, then commits the list.',
    '<b>Every change gets a number.</b> Each namespace has a journal, and each device keeps a cursor: the last number it applied.',
    '<b>A notification only says “something changed”.</b> Devices read the journal themselves, so a lost notification loses nothing.'],
    null, 'The shape follows Dropbox’s API documentation and engineering blog. Each lesson says which parts are Dropbox’s own and which are our reconstruction.')}
</div></div></section>
${lesson('dropbox-contract', `
  ${intro('dropbox-contract', 'Seven promises, and the machinery behind each',
    'Start where an architect starts: with what the system promises its users. Each promise is kept by particular boxes, holds only while its assumptions do, and stops somewhere. The wording is ours, not Dropbox’s terms.',
    PROM.map((p, i) => `<b>G${i + 1}</b>&nbsp; ${p.name}`))}
  <figure data-it="ct"><div id="db-ct"></div></figure>
  <div data-it="card" class="brcap ctcard" id="db-ct-card"></div>
  ${recap(['<b>Start from promises:</b> seven things a user can count on, each worded so that it can be tested.',
    '<b>Each promise names its keepers:</b> the mechanisms, and the lessons that open them.',
    '<b>And its limits:</b> what it holds while, and what it does not promise at all.'],
    null, 'Our wording of what Dropbox’s design delivers, not a quote from its terms.')}`)}
${lesson('dropbox-numbers', `
  ${intro('dropbox-numbers', 'Each tier grows along a different axis',
    'Three services sit behind one folder, and each is sized by a different number: the block store by bytes, the metadata service by commits, the notification service by devices waiting for news.',
    ['Bytes size the block store', 'Commits size the metadata service', 'Idle connections size the notification service', 'The same sums for a side project'])}
  <div data-it="num">
    <div class="kv" id="db-num-out"></div>
    <div class="panel g-hide" id="db-num-in" style="margin-top:22px"></div>
  </div>
  ${recap(['<b>Bytes size the block store,</b> commits size the metadata service, and idle connections size the notification service.',
    '<b>At Dropbox’s scale</b> that is exabytes of disk, tens of thousands of commits a second, and over a hundred million open connections.',
    '<b>Each tier grows on its own axis,</b> so each is a separate fleet, sized by its own number.'],
    null, 'Sample inputs; the 50 PB cell is Dropbox’s own figure. Assumed: a quarter of all bytes deduplicate; raw disk is 3× the stored data (erasure-coded, in two zones); peak load is 3× the daily average; one metadata shard takes 3,000 commits a second; one notification server holds 500,000 idle connections.')}`)}
${lesson('dropbox-blocks', `
  ${intro('dropbox-blocks', 'A file is a list of block hashes',
    'Name every block by the SHA-256 of its bytes and three things come free. The same bytes always get the same name. A name cannot point at the wrong bytes. And two copies of a block are visibly one block.',
    ['Cut, hash, and hash again', 'What a name buys', 'Where to cut', 'How big a block'])}
  <figure data-it="hash"><div id="db-hash"></div></figure>
  <div data-it="chunk">
    <div class="g-hide">
      <div class="row" style="margin:0 0 12px">
        <button type="button" class="btn sm" data-ed="insert">Insert a word near the start</button>
        <button type="button" class="btn sm" data-ed="letter">Change one letter in the middle</button>
        <button type="button" class="btn sm" data-ed="append">Add a sentence at the end</button>
        <button type="button" class="btn sm" data-ed="reset">Reset</button>
      </div>
      <label for="db-text" class="dim" style="font-size:14px">The file</label>
      <textarea id="db-text" rows="5" spellcheck="false">${esc(SAMPLE)}</textarea>
    </div>
    <div class="chunks">
      <div class="ch-h"><h3>Fixed blocks, every 48 characters</h3><p class="chunk-stat" id="db-fx-stat"></p></div>
      <div class="ch-h"><h3>Content-defined blocks</h3><p class="chunk-stat" id="db-cd-stat"></p></div>
      <div class="strip" id="db-fx" data-l="Fixed blocks"></div>
      <div class="strip" id="db-cd" data-l="Content-defined blocks"></div>
    </div>
  </div>
  <div data-it="spec" class="spec"><pre><code>fixed blocks:  cut every B bytes

content-defined (Gear hash, FastCDC):
  h = (h &lt;&lt; 1) + GEAR[byte]
      # 64-bit; a byte's effect is
      # shifted out 64 bytes later
  cut when len >= MIN
       and (h &amp; MASK) == 0
      # MASK has k one-bits:
      # about one cut every 2^k bytes
  cut when len == MAX
      # never let a block grow forever</code></pre></div>
  <div data-it="sizes" class="scroll">
    <table class="tbl stack">
      <thead><tr><th>Block size, 1 GB file</th><th class="num">Blocks</th><th class="num">Block list (32 B each)</th><th class="num">Re-upload after a 1-byte edit</th></tr></thead>
      <tbody>
        <tr><td data-l="Block size">4 MB (Dropbox)</td><td class="num" data-l="Blocks">239</td><td class="num" data-l="Block list">7.6 KB</td><td class="num" data-l="Re-upload">4 MB</td></tr>
        <tr><td data-l="Block size">256 KB</td><td class="num" data-l="Blocks">3,815</td><td class="num" data-l="Block list">122 KB</td><td class="num" data-l="Re-upload">256 KB</td></tr>
        <tr><td data-l="Block size">8 KB (typical for backup tools)</td><td class="num" data-l="Blocks">122,071</td><td class="num" data-l="Block list">3.9 MB</td><td class="num" data-l="Re-upload">8 KB</td></tr>
      </tbody>
    </table>
  </div>
  ${recap(['<b>A file is a list of block hashes.</b> A commit carries the list: a few hundred bytes, whatever the file’s size.',
    '<b>A hash is a name that cannot lie.</b> It is checked when a block is stored, read and downloaded, and two copies of the same bytes are visibly one block.',
    '<b>Where you cut decides what an edit costs.</b> Fixed cuts re-send everything after an insertion; content-defined cuts re-send only the blocks around it.'],
    [5], 'Dropbox’s content hash, from its public API documentation. Content-defined chunking follows LBFS (2001) and FastCDC (2016); the demo’s blocks of about 50 characters stand in for real ones of kilobytes or megabytes.')}`)}
${lesson('dropbox-commit', `
  ${intro('dropbox-commit', 'Upload what the server lacks, then commit the names',
    'A save is two conversations: blocks go to the block service, names go to the metadata service. The order between them is what keeps every device from ever seeing half a file.',
    ['One save, message by message', 'A copy you already own'])}
  <figure data-it="seq">
    <div class="row seg" role="group" aria-label="Scenario" id="db-seq-scen">
      <button type="button" class="btn sm" data-s="edit" aria-pressed="true">Edit one block</button>
      <button type="button" class="btn sm" data-s="dup">Already on the server</button>
    </div>
    <div id="db-seq"></div>
    <div id="db-seq-steps"></div>
  </figure>
  ${recap(['<b>Blocks first, names second.</b> A name only ever points at blocks that are stored and verified.',
    '<b>A commit is a compare-and-swap</b> on the revision it started from, and carries a request id, so a retry gets the first answer back.',
    '<b>A hash proves nothing about ownership.</b> Uploads are skipped only for blocks your own folders already use.'],
    [2, 3], 'The protocol’s shape follows Dropbox’s public API documentation. Message names and request ids are a reconstruction.')}`)}
${lesson('dropbox-collector', `
  ${intro('dropbox-collector', 'The collector deletes in two steps, a day apart',
    'Space comes back by deleting blocks that no journal entry names. But a block that was just uploaded is unnamed too, until its commit lands. The collector and the commit must never both win.',
    ['The collector marks first', 'The commit checks first', 'And if it deleted in one step?'])}
  <figure data-it="gc">
    <div class="row seg" role="group" aria-label="Order of events" id="db-gc-scen">
      <button type="button" class="btn sm" data-s="mark" aria-pressed="true">Collector marks first</button>
      <button type="button" class="btn sm" data-s="check" aria-pressed="false">Commit checks first</button>
      <button type="button" class="btn sm" data-s="once" aria-pressed="false">Delete in one step</button>
    </div>
    <div id="db-gc"></div>
    <div id="db-gc-steps"></div>
  </figure>
  ${recap(['<b>Unnamed is not unused.</b> A block waits unnamed between its put and its commit.',
    '<b>Mark, wait a day, recheck, then delete.</b> A put clears a mark, and a commit treats a marked block as missing.',
    '<b>Both sides meet at one row,</b> the block’s index row, so whichever arrives second sees the first.'],
    [2, 7], `The collector’s rules are our reconstruction of a sound design. Dropbox’s own checks on deletes, the Extent Referee and the Trash Inspector, come in ${lessonLink('dropbox-proof')}.`)}`)}
${lesson('dropbox-journal', `
  ${intro('dropbox-journal', 'Every change gets a number, and every device remembers the last number it saw',
    'The metadata service keeps one journal per namespace: an append-only list of changes, numbered in order. A device’s whole sync state is one cursor per namespace.',
    ['Cursors and catching up', 'A new device, an old cursor', 'One namespace, one shard', 'Sharing without copying'])}
  <figure data-it="j">
    <div class="row g-hide" id="db-j-act" role="group" aria-label="Journal actions" style="margin-bottom:12px">
      <button type="button" class="btn sm" data-j="save">Laptop A saves plan.txt</button>
      <button type="button" class="btn sm" data-j="b">Laptop B catches up</button>
      <button type="button" class="btn sm" data-j="p">The phone wakes after a week</button>
      <button type="button" class="btn sm" data-j="t">A new tablet joins</button>
      <button type="button" class="btn sm" data-j="reset">Reset</button>
    </div>
    <div id="db-j"></div>
    <p class="cap g-hide" id="db-j-cap" aria-live="polite" style="margin-top:8px"></p>
    <pre id="db-j-out" style="margin-top:10px"></pre>
  </figure>
  <figure data-it="ns"><div id="db-ns"></div></figure>
  <div data-it="spec" class="spec"><pre><code>-- one journal per namespace (ns)
journal(ns, id, path, rev,
        blocklist, size, deleted)
  primary key (ns, id)
latest(ns, path) -> id  -- for listings
namespace(ns, next_id)

done(ns, req_id) -> rev  -- kept a day

commit(ns, path, blocklist,
       parent_rev, req_id):
  -- blocks first: every block stored,
  -- and none marked for collection?
  missing = block_index.lacks(blocklist)
  IF missing: return need(missing)
  checked = now()
  BEGIN
  SELECT next_id FROM namespace
    WHERE ns = ? FOR UPDATE
  -- a retry whose "ok" was lost
  IF done(ns, req_id) EXISTS:
    ROLLBACK; return ok(that rev)
  -- compare-and-swap on the revision
  IF latest(ns, path).rev != parent_rev:
    ROLLBACK; return conflict
  INSERT INTO journal
    VALUES (ns, next_id, path, ...)
  UPSERT latest(ns, path) = next_id
  INSERT INTO done (ns, req_id, rev)
  UPDATE namespace
    SET next_id = next_id + 1
  -- an old check may have raced the
  -- collector: start over instead
  IF now() - checked > 1 min:
    ROLLBACK; return retry
  COMMIT  -- ok once a replica has it

-- trim: dropping a replaced entry is
-- safe; dropping an old delete moves
-- trim_point past it
list_changes(ns, cursor, limit):
  IF cursor < trim_point(ns):
    return reset  -- list, merge again
  SELECT * FROM journal
   WHERE ns = ? AND id > cursor
   ORDER BY id LIMIT ?</code></pre></div>
  ${recap(['<b>A device’s sync state is one cursor per namespace,</b> and catching up is one range scan from it.',
    '<b>Apply, then save the cursor,</b> and make applying an entry twice harmless.',
    '<b>A namespace is one shard with one counter:</b> a total order inside it, none across namespaces, and no “ok” until a replica has the commit.'],
    [1, 2, 4, 7], 'Cursors, namespaces and the reset error are public API concepts; the schema and the replication rules are a reconstruction.')}`)}
${lesson('dropbox-push', `
  ${intro('dropbox-push', 'Devices don’t keep asking; they ask once and wait',
    'Every online device holds one request open on a notification server. The server answers only when a namespace the device watches moves, and the answer is just “something changed”.',
    ['Polling against long-polling', 'A hint, not data', 'The thundering herd'])}
  <figure data-it="poll">
    <div id="db-poll"></div>
    <label class="sl g-hide" style="margin-top:12px;max-width:420px"><span class="sl-top"><span>Polling interval</span><span class="v" id="db-poll-v"></span></span>
      <input type="range" id="db-poll-i" min="1" max="15" step="1" value="5"></label>
  </figure>
  <figure data-it="hint"><div id="db-hint"></div></figure>
  <figure data-it="herd">
    <div id="db-herd"></div>
    <div class="pgrid even g-hide" style="gap:10px 24px;margin-top:10px">
      <label class="sl"><span class="sl-top"><span>Devices in the shared folder</span><span class="v" id="db-herd-nv"></span></span>
        <input type="range" id="db-herd-n" min="1" max="5" step="0.05" value="4"></label>
      <label class="sl"><span class="sl-top"><span>Random delay before fetching</span><span class="v" id="db-herd-jv"></span></span>
        <input type="range" id="db-herd-j" min="0" max="60" step="1" value="0"></label>
    </div>
  </figure>
  <div data-it="spec" class="spec"><pre><code>POST /longpoll {cursor, timeout}
  # timeout 30..480 s, plus jitter
  ...held open...
-> {changes: true}     # read the journal
-> {changes: false}    # timed out
-> {..., backoff: 60}  # wait 60 s first

# on the device
loop:
  r = longpoll(cursor, timeout)
  if r.backoff: sleep(r.backoff)
  if r.changes: cursor = catch_up()
  # timed out: just ask again

# inside a notification server
watchers: ns -> set of waiting requests
head: ns -> journal head, read from
  metadata when ns gets its first
  watcher, and after any gap in the
  publish stream

behind(req):
  any(head[ns] > req.cursor[ns]
      for ns in req.cursor)

on longpoll(req):
  # check before you wait
  if behind(req):
    reply(req, changes=true)
  else:
    for ns in req.cursor:
      watchers[ns].add(req)

on timeout(req):
  # and again before you say no,
  # against the real heads this time
  reload head[ns] for ns in req.cursor
  reply(req, changes=behind(req))

on published(ns, new_head):
  # from a tailer that follows the
  # journal, so a crash after a commit
  # delays the hint but cannot lose it
  head[ns] = max(head[ns], new_head)
  for req in watchers.pop(ns, []):
    reply(req, changes=true)
    # and drop req from its other sets</code></pre></div>
  ${recap(['<b>Ask once and wait.</b> A long-poll costs one idle connection, and answers the moment something changes.',
    '<b>A notification is a hint.</b> The device reads the journal itself, and every wait ends in a check against the journal.',
    '<b>Spread the herd.</b> A random delay before fetching turns one spike into a low, flat load.'],
    [4], 'Long-poll behaviour from Dropbox’s public API; the server internals are a reconstruction.')}`)}
${lesson('dropbox-store', `
  ${intro('dropbox-store', 'Billions of blocks, packed into 1 GB buckets',
    'Disks are fast at long sequential writes and slow at billions of tiny files. So Magic Pocket, Dropbox’s block store, appends blocks into big buckets, keeps an index from hash to bucket, and moves whole buckets instead of single blocks.',
    ['The write path', 'The read path', 'Copies first, parity later'])}
  <figure data-it="st">
    <div class="row seg" role="group" aria-label="Path" id="db-st-scen">
      <button type="button" class="btn sm" data-s="write" aria-pressed="true">Write path</button>
      <button type="button" class="btn sm" data-s="read">Read path</button>
    </div>
    <div id="db-st"></div>
    <div id="db-st-steps"></div>
  </figure>
  ${recap(['<b>Append blocks into 1 GB buckets,</b> and copy, move and repair whole buckets; an index maps each hash to its bucket.',
    '<b>Data first, pointer second.</b> The index row is written only once every node of the volume has the bytes.',
    '<b>Copies first, parity later,</b> and every block in two zones, the second within about a second.'],
    [1, 2, 5], 'Simplified from Dropbox’s 2016 description of Magic Pocket, whose block index is a sharded MySQL cluster. The cleanup after a failed put is our reconstruction.')}`)}
${lesson('dropbox-parity', `
  ${intro('dropbox-parity', 'Parity buys the safety of copies for a fraction of the disk',
    'Three full copies survive two lost disks and cost three times the space. Erasure coding survives as many losses for far less, by storing a little arithmetic about the data instead of whole copies.',
    ['XOR: one extra shard', 'Reed–Solomon: any m losses', 'What it costs'])}
  <div data-it="xor"><div class="shards" id="db-x"></div><div id="db-x-out" style="margin-top:12px"></div></div>
  <figure data-it="rs">
    <div id="db-rs"></div>
    <div class="row g-hide" id="db-rs-btn" role="group" aria-label="Lose a point" style="margin-top:10px"></div>
  </figure>
  <div data-it="spec" class="spec"><pre><code>GF(2^8): every value is a byte
  a + b = a XOR b
  a * b = EXP[(LOG[a] + LOG[b]) mod 255]
        # and 0 if a or b is 0

encode, one byte position at a time:
  parity[j] = sum_i C[j][i] * data[i]
  # C: an m-by-k Cauchy matrix

decode: take any k surviving fragments,
  invert the k-by-k matrix of their
  rows, multiply to get the data back</code></pre></div>
  <div data-it="ec">
    <div class="pgrid even g-hide" style="gap:10px 24px;margin-bottom:12px">
      <label class="sl"><span class="sl-top"><span>Data fragments, k</span><span class="v" id="db-k-v"></span></span><input type="range" id="db-k" min="2" max="16" value="6"></label>
      <label class="sl"><span class="sl-top"><span>Parity fragments, m</span><span class="v" id="db-m-v"></span></span><input type="range" id="db-m" min="1" max="6" value="3"></label>
    </div>
    <div class="scroll"><table class="tbl" id="db-ec"></table></div>
  </div>
  ${recap(['<b>k + m fragments survive any m losses,</b> for (k + m) / k the disk.',
    '<b>XOR gives one parity shard;</b> Reed–Solomon gives as many as you like, with arithmetic on bytes.',
    '<b>The price is repair:</b> one lost fragment costs k reads, which local parity groups cut down.'],
    [1], 'Standard coding theory. Dropbox says it uses a Reed–Solomon variant similar to LRC; the 6 + 3 and LRC rows are typical schemes.')}`)}
${lesson('dropbox-proof', `
  ${intro('dropbox-proof', 'Durability is arithmetic, then paranoia',
    'How safe is “saved”? Three numbers decide: how many losses a volume survives, how fast a lost fragment is rebuilt, and how often disks die. Then come the failures the arithmetic leaves out.',
    ['The arithmetic', 'A rack is one failure', 'Checkers'])}
  <figure data-it="du">
    <div class="row seg g-hide" role="group" aria-label="Scheme" id="db-du-s" style="margin-bottom:12px"></div>
    <div id="db-du"></div>
    <div class="key" id="db-du-key"></div>
    <div class="sliders g-hide">
      <label class="sl"><span class="sl-top"><span>Disks that fail in a year</span><span class="v" id="db-du-afr-v"></span></span><input type="range" id="db-du-afr" min="0.5" max="8" step="0.1" value="2"></label>
      <label class="sl"><span class="sl-top"><span>Time to rebuild a lost fragment</span><span class="v" id="db-du-rep-v"></span></span><input type="range" id="db-du-rep" min="0" max="100" step="1" value="48"></label>
    </div>
    <div class="kv" id="db-du-out" style="margin-top:16px"></div>
    <details class="tv"><summary>Table view</summary><div class="scroll"><table class="tbl" id="db-du-tbl"></table></div></details>
  </figure>
  <figure data-it="rk">
    <div class="row seg g-hide" role="group" aria-label="Placement" id="db-rk-s" style="margin-bottom:12px">
      <button type="button" class="btn sm" data-p="spread" aria-pressed="true">Spread: 1 per rack</button>
      <button type="button" class="btn sm" data-p="packed" aria-pressed="false">Packed: 3 per rack</button>
    </div>
    <div id="db-rk"></div>
    <div class="row g-hide" style="margin-top:10px"><button type="button" class="btn sm primary" id="db-rk-cut">Cut power to rack 2</button></div>
    <p class="cap g-hide" id="db-rk-cap" aria-live="polite" style="margin-top:8px"></p>
  </figure>
  <figure data-it="ck"><div id="db-ck"></div></figure>
  <blockquote data-it="quote" class="pull big"><p>“Competent providers don’t lose data because of disk failures, they lose data because of bugs and operator error.”</p><footer>James Cowling, who wrote Dropbox’s Magic Pocket posts, 2025</footer></blockquote>
  ${recap(['<b>Durability is parity times repair speed.</b> Each extra fragment multiplies the time to loss by thousands, and faster repair multiplies it again.',
    '<b>Independence is an assumption to defend:</b> one fragment per rack, and every block in two zones.',
    '<b>Bugs and people lose more data than disks.</b> Checkers read back what was written, and every delete is checked twice.'],
    [1, 5, 7], 'A textbook Markov estimate with sample inputs; Dropbox’s figures and checkers as Dropbox describes them.')}`)}
${lesson('dropbox-trees', `
  ${intro('dropbox-trees', 'The client keeps three trees and compares two of them with the third',
    'Dropbox’s sync engine, Nucleus, keeps the Remote tree (the server’s latest state), the Local tree (what is on disk) and the Synced tree: the last state both sides agreed on. Synced is the merge base that says which side changed.',
    ['Who changed what', 'Conflicts and deletes', 'A crash in the middle', 'The rules'])}
  <div data-it="t">
    <div class="row seg g-hide" role="group" aria-label="Scenario" id="db-t-pick" style="margin-bottom:14px"></div>
    <div class="trees" id="db-t"></div>
    <div class="row g-hide" style="margin-top:14px">
      <button type="button" class="btn sm" id="db-t-step">Apply next</button>
      <button type="button" class="btn sm primary" id="db-t-run">Run the plan</button>
      <button type="button" class="btn sm" id="db-t-crash">Crash and restart</button>
    </div>
    <h3 class="plan-h">The plan</h3>
    <ol class="plan" id="db-t-plan"></ol>
    <p class="cap g-hide" id="db-t-cap" aria-live="polite"></p>
  </div>
  <div data-it="rules" class="scroll">
    <table class="tbl stack" id="db-rules">
      <thead><tr><th>Local vs Synced</th><th>Remote vs Synced</th><th>Plan</th></tr></thead>
      <tbody>
        <tr><td data-l="Local">Same</td><td data-l="Remote">Same</td><td data-l="Plan">Nothing to do</td></tr>
        <tr><td data-l="Local">Changed</td><td data-l="Remote">Same</td><td data-l="Plan">Upload</td></tr>
        <tr><td data-l="Local">Same</td><td data-l="Remote">Changed</td><td data-l="Plan">Download</td></tr>
        <tr><td data-l="Local">Changed</td><td data-l="Remote">Changed to the same bytes</td><td data-l="Plan">Mark synced</td></tr>
        <tr><td data-l="Local">Changed</td><td data-l="Remote">Changed differently</td><td data-l="Plan">Conflict: keep both, rename the local copy</td></tr>
        <tr><td data-l="Local">Deleted</td><td data-l="Remote">Same</td><td data-l="Plan">Delete on the server</td></tr>
        <tr><td data-l="Local">Same</td><td data-l="Remote">Deleted</td><td data-l="Plan">Delete on disk</td></tr>
        <tr><td data-l="Local">Deleted</td><td data-l="Remote">Changed</td><td data-l="Plan">Download: an edit beats a delete</td></tr>
        <tr><td data-l="Local">Changed</td><td data-l="Remote">Deleted</td><td data-l="Plan">Upload again: an edit beats a delete</td></tr>
      </tbody>
    </table>
  </div>
  ${recap(['<b>Synced is the merge base.</b> Comparing Local and Remote with it says which side changed, path by path.',
    '<b>A conflict keeps both versions,</b> and an edit beats a delete.',
    '<b>Advance Synced only after confirmation.</b> Then a crash needs no saved plan: comparing the trees again rebuilds it.'],
    [2, 3, 6], 'Three trees from Dropbox’s engineering blog; the delete rules, the flush and the download check are common practice.')}`)}
${lesson('dropbox-plug', `
  ${intro('dropbox-plug', 'Pull the plug at any moment of a save',
    'One save crosses four machines in a fixed order. Cut the power at six moments of Laptop A’s save and see what is left behind, what recovery does with it, and what would break if the ordering rule were reversed.',
    CRASH.slice(0, 6).map(c => c.s))}
  <figure data-it="pl"><div id="db-pl"></div><div class="key" id="db-pl-key"></div></figure>
  ${recap(['<b>Pending work lives in trees on disk,</b> never only in memory.',
    '<b>Blocks first, names second,</b> and a block is indexed only once its bytes match its hash.',
    '<b>An “ok” must survive anything.</b> Acknowledge only once a replica has the commit, and give every request an id, so a retry gets the first answer.'],
    tested(CRASH.slice(0, 6)), 'Crash points and recovery rules are our reconstruction of a sound design.', 'Promises tested here')}`)}
${lesson('dropbox-catchup', `
  ${intro('dropbox-catchup', 'Pull the plug while Laptop B catches up',
    'Laptop A’s save is done. Now cut the power at three moments while Laptop B catches up: a lost wake-up, a half-written download, and a crash between applying a change and remembering it.',
    CRASH.slice(6).map(c => c.s))}
  <figure data-it="pl"><div id="db-cu"></div><div class="key" id="db-cu-key"></div></figure>
  ${recap(['<b>A hint can be lost,</b> so every wait ends in a check against the journal.',
    '<b>Write to a temporary file, flush it, rename it,</b> and only then advance Synced.',
    '<b>Apply, then save the cursor,</b> so a crash replays an entry instead of skipping it.'],
    tested(CRASH.slice(6)), 'Crash points and recovery rules are our reconstruction of a sound design.', 'Promises tested here')}`)}
${lesson('dropbox-break', `
  ${intro('dropbox-break', 'Break a part: every failure lands on a rule',
    `${FAILS.length} failures, one at a time. Each shows what stops and what carries on, how the failure is noticed, and which rule from an earlier lesson keeps your files safe.`,
    FAIL_GROUPS.map(([g, name]) => `${name}<span class="dim">, ${FAILS.filter(f => f.g === g).length} failures</span>`))}
  <figure data-it="br"><div id="db-br"></div><div class="brcap brmeta" id="db-br-cap"></div></figure>
  ${recap(['<b>Every failure lands on a rule</b> from an earlier lesson; none needed a new mechanism.',
    '<b>Redundancy covers hardware.</b> Checkers and careful tools cover bugs and people.',
    '<b>When a promise cannot be kept, refuse the work.</b> Never weaken a promise quietly.'],
    tested(FAILS), 'Pocket Watch, the cross-zone window and the reset error are Dropbox’s; the rest is standard practice.', 'Promises tested here')}`)}
${lesson('dropbox-summary', `
  ${intro('dropbox-summary', 'What you can build now',
    'Ten building blocks came out of this system. Each one returns, unchanged in spirit, in later systems.', null)}
  <div data-it="cards" class="cards" id="db-cards"></div>
  <div data-it="adds" class="sum-l">
    <h3>What the real Dropbox adds</h3>
    <ul class="plain">
      <li>Blocks are compressed before upload with Broccoli, Dropbox’s Brotli-based encoder.</li>
      <li>LAN sync: devices on the same network fetch blocks from each other instead of from the internet.</li>
      <li>Files on demand: placeholders that download only when opened.</li>
      <li>The sync engine, Nucleus, was rewritten in Rust and is tested with randomized simulations that check invariants like “no file without its parent”.</li>
      <li>Magic Pocket replaced Amazon S3 for Dropbox’s storage in 2016, and has since moved to SMR drives and a cheaper cold tier.</li>
      <li>Cold data moves to a cheaper tier, and Pocket Watch’s checkers (${lessonLink('dropbox-proof')}) keep running against every tier, all the time.</li>
    </ul>
  </div>
  <div data-it="src" class="sum-l">
    <h3>Sources</h3>
    <ul class="plain src">
      <li><a href="https://www.dropbox.com/developers/reference/content-hash">Content hash</a>, Dropbox API reference</li>
      <li><a href="https://www.dropbox.com/developers/documentation/http/documentation#files-list_folder-longpoll">files/list_folder/longpoll</a>, Dropbox API reference</li>
      <li><a href="https://www.dropbox.com/developers/documentation/http/documentation#files-list_folder-continue">files/list_folder/continue</a> and its <code>reset</code> error, Dropbox API reference</li>
      <li><a href="https://dropbox.tech/infrastructure/inside-the-magic-pocket">Inside the Magic Pocket</a>, Dropbox tech blog, 2016</li>
      <li><a href="https://dropbox.tech/infrastructure/pocket-watch">Pocket watch: verifying exabytes of data</a>, Dropbox tech blog</li>
      <li><a href="https://medium.com/@jamesacowling/how-many-nines-is-my-storage-system-7d16e852d56d">How many nines is my storage system?</a>, James Cowling</li>
      <li><a href="https://simonwillison.net/2025/May/14/james-cowling/">James Cowling on bugs and operator error</a>, quoted by Simon Willison, 2025</li>
      <li><a href="https://dropbox.tech/infrastructure/how-we-optimized-magic-pocket-for-cold-storage">How we optimized Magic Pocket for cold storage</a>, Dropbox tech blog</li>
      <li><a href="https://dropbox.tech/infrastructure/rewriting-the-heart-of-our-sync-engine">Rewriting the heart of our sync engine</a>, Dropbox tech blog, 2020</li>
      <li><a href="https://dropbox.tech/infrastructure/-testing-our-new-sync-engine">Testing sync at Dropbox</a>, Dropbox tech blog, 2020</li>
      <li><a href="https://dropbox.tech/infrastructure/-broccoli--syncing-faster-by-syncing-less">Broccoli: syncing faster by syncing less</a>, Dropbox tech blog, 2020</li>
      <li><a href="https://www.infoq.com/articles/dropbox-magic-pocket-exabyte-storage">Magic Pocket at exabyte scale</a>, InfoQ</li>
      <li><a href="https://pdos.csail.mit.edu/papers/lbfs:sosp01/lbfs.pdf">A low-bandwidth network file system (LBFS)</a>, SOSP 2001</li>
      <li><a href="https://www.usenix.org/conference/atc16/technical-sessions/presentation/xia">FastCDC</a>, USENIX ATC 2016</li>
      <li><a href="https://www.usenix.org/conference/atc12/technical-sessions/presentation/huang">Erasure coding in Windows Azure Storage (LRC)</a>, USENIX ATC 2012</li>
      <li><a href="https://dev.mysql.com/doc/refman/8.4/en/replication-semisync.html">Semisynchronous replication</a> and its fallback to asynchronous, MySQL 8.4 Reference Manual</li>
      <li><a href="https://www.usenix.org/conference/osdi14/technical-sessions/presentation/pillai">All file systems are not created equal</a>: crash consistency and file-system ordering, OSDI 2014</li>
    </ul>
  </div>
  <div data-it="next">${Book.nextSheet('dropbox')}</div>`)}`;

/* ============================================================ the site plan */
const NODES = {
  A: { name: 'Laptop A', short: 'Laptop A', ic: 'laptop', href: 'dropbox-blocks', sub: 'saves the file' },
  B: { name: 'Laptop B', short: 'Laptop B', ic: 'laptop', href: 'dropbox-trees', sub: 'cursor 1041' },
  M: { name: 'Metadata', short: 'Metadata', ic: 'db', href: 'dropbox-journal', sub: 'ns 7 at 1041' },
  BS: { name: 'Block service', short: 'Blocks', ic: 'server', href: 'dropbox-commit', sub: 'put and get by hash' },
  N: { name: 'Notification', short: 'Notify', ic: 'bell', href: 'dropbox-push', sub: 'holds long-polls' },
  ST: { name: 'Block store', short: 'Store', ic: 'disks', href: 'dropbox-store', sub: 'has h1 h2' },
};
for (const k in NODES) NODES[k].det = String(LN(NODES[k].href));
const LAYOUT = {
  wide: { A: [0.12, 0.25], B: [0.12, 0.79], M: [0.5, 0.15], BS: [0.5, 0.5], N: [0.5, 0.85], ST: [0.87, 0.5] },
  tall: { A: [0.27, 0.09], B: [0.75, 0.09], M: [0.17, 0.5], BS: [0.5, 0.5], N: [0.83, 0.5], ST: [0.5, 0.89] },
};
const EDGES = [
  ['A', 'M'], ['A', 'BS'], ['M', 'ST'], ['BS', 'ST'],
  ['M', 'N', { wide: [0.75, 0.5], tall: [0.5, 0.76] }],
  ['N', 'B'], ['B', 'M'], ['BS', 'B'],
];
const same = (e, a, b) => (e[0] === a && e[1] === b) || (e[0] === b && e[1] === a);

function drawPlan(s, W, H, o) {
  const tall = W < 640;
  const lay = tall ? LAYOUT.tall : LAYOUT.wide;
  const w = tall ? Math.min(W * 0.31, 136) : clamp(W * 0.19, 150, 205), h = tall ? 70 : 60;
  const B = {};
  for (const k in lay) B[k] = { x: lay[k][0] * W, y: lay[k][1] * H, w, h };
  let out = '';
  const geo = {};
  for (const [a, b, bend] of EDGES) {
    // the one bent edge swings wide enough to clear the middle column and its bubbles at any width
    const bd = bend ? (tall ? bend.tall : [Math.max(bend.wide[0], (0.5 * W + w + 64) / W), bend.wide[1]]) : null;
    const rt = route(B[a], B[b], bd ? [bd[0] * W, bd[1] * H] : null, 4);
    geo[a + '-' + b] = rt;
    const act = o.edge && same(o.edge, a, b);
    const hot = (o.hot || []).some(e => same(e, a, b));
    const dead = (o.deadEdges || []).some(e => same(e, a, b));
    const wait = (o.wait || []).some(e => same(e, a, b));
    const cls = act || hot ? 'ln on' : dead ? 'ln dead' : wait ? 'ln dash strong' : 'ln';
    out += S.poly(rt.pts, { class: cls });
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
    const sub = (o.sub && o.sub[k]) || n.sub;
    out += S.rect(b.x - b.w / 2, b.y - b.h / 2, b.w, b.h, { rx: 6, class: 'bx f' + (on ? ' on' : '') + (dead ? ' off' : '') });
    if (tall) {
      out += icon[n.ic](b.x, b.y - 16, 24, 'ic' + (on ? ' on' : ''));
      out += S.text(b.x, b.y + 12, n.short, { class: 't-b t-s', 'text-anchor': 'middle' });   // 17 px above the sub-label
      if (o.sub && o.sub[k]) out += S.text(b.x, b.y + 29, o.sub[k], { class: 't-s t-dim', 'text-anchor': 'middle' });
    } else {
      out += icon[n.ic](b.x - b.w / 2 + 26, b.y, 30, 'ic' + (on ? ' on' : ''));
      out += S.text(b.x - b.w / 2 + 50, b.y - 4, n.name, { class: 't-b' });
      if (sub && tw(sub, 13) <= b.w - 58) out += S.text(b.x - b.w / 2 + 50, b.y + 15, sub, { class: 't-s t-dim' });
    }
    if (dead) {
      out += S.line(b.x - b.w / 2 + 6, b.y - b.h / 2 + 6, b.x + b.w / 2 - 6, b.y + b.h / 2 - 6, { class: 'cross' });
      out += S.line(b.x - b.w / 2 + 6, b.y + b.h / 2 - 6, b.x + b.w / 2 - 6, b.y - b.h / 2 + 6, { class: 'cross' });
    }
  }
  if (o.blocks) {
    const a = B.A, bw = tall ? 30 : 34, y0 = a.y + a.h / 2 + 10;
    o.blocks.forEach((t, i) => {
      const x = a.x - (o.blocks.length * (bw + 4) - 4) / 2 + i * (bw + 4);
      out += S.rect(x, y0, bw, 20, { rx: 2, class: 'bx' + (t.hi ? ' on' : ' f') });
      out += S.text(x + bw / 2, y0 + 15, t.t, { class: 't-m' + (t.hi ? ' t-hi' : ''), 'text-anchor': 'middle' });
    });
  }
  for (const k in B) {
    const b = B[k], n = NODES[k], x = b.x + b.w / 2 - 3, y = b.y - b.h / 2 + 3;
    // a 46 px square inside each bubble's link, so a fingertip need not land on the 28 px circle;
    // bubbles sit at least 90 px apart, so no square reaches another
    if (!o.noBubbles) out += bubble(x, y, n.det, '1', n.href, tall ? 14 : 16).replace('>', '>' + S.rect(x - 23, y - 23, 46, 46, { fill: 'transparent' }));
  }
  // labels never take a tap meant for a bubble
  const label = (txt, at) => {
    const pw = tw(txt, 13, true, 500) + 18;
    const x = clamp(at[0] - pw / 2, 4, W - pw - 4), y = clamp(at[1] - 12, 4, H - 28);
    return S.rect(x, y, pw, 24, { rx: 12, class: 'pill', 'pointer-events': 'none' }) +
      S.text(x + pw / 2, y + 16.5, txt, { class: 'pill-t', 'text-anchor': 'middle', 'pointer-events': 'none' });
  };
  // an edge's label sits on the edge, as near its middle as it can while clear of every box, the bubble
  // on its corner and the blocks under Laptop A; between close boxes it moves off the line a little
  const keepOut = Object.keys(B).map(k => { const b = B[k];
    return [b.x - b.w / 2 - 4, b.y - b.h / 2 - 17, b.x + b.w / 2 + 17, b.y + b.h / 2 + (k === 'A' && o.blocks ? 34 : 4)]; });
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
    for (const f of [0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74]) for (const dx of [0, -40, 40, -80, 80]) for (const dy of [0, -30, 30, -60, 60])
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
    // below the box, or above it when the box sits low on the sheet, clearing the bubble on its top edge
    const b = B[o.pill.at], lift = o.noBubbles ? 18 : 36;
    out += label(o.pill.t, [b.x, b.y > 0.6 * H ? b.y - b.h / 2 - lift : b.y + b.h / 2 + 18]);
  }
  s.innerHTML = out;
  if (path && o.animate !== false) token(s, path, 'tok', 800);
  // the strip of the sheet this state is about, so a stepper can keep it on screen: its boxes (and the
  // blocks under Laptop A), then the same with room for the bubbles above and some air below
  const keys = [...(o.edge || []), ...(o.on || [])];
  if (!keys.length) return null;
  let c0 = H, c1 = 0;
  for (const k of keys) { c0 = Math.min(c0, B[k].y - B[k].h / 2); c1 = Math.max(c1, B[k].y + B[k].h / 2 + (k === 'A' && o.blocks ? 30 : 0)); }
  return [Math.max(0, c0 - 20), Math.min(H, c1 + 8), c0, c1];
}

const PLAN_STEPS = [
  { cap: 'Two laptops share one folder. Laptop B is already holding a request open on the notification service, as every online device does. Each numbered bubble opens the lesson about its box.', wait: [['N', 'B']] },
  { on: ['A'], blocks: 1, cap: 'You save <code>report.pdf</code> (9.7 MB) on Laptop A. The client cuts it into 4 MB blocks and names each by its SHA-256 hash: <code>h1 h2 h3</code>. Only the last part of the file changed, so only <code>h3</code> is new.', wait: [['N', 'B']] },
  { e: ['A', 'M'], msg: 'commit [h1 h2 h3]', blocks: 1, cap: 'Laptop A sends the metadata service names only: the path, the list of block hashes, and the revision it started from.', wait: [['N', 'B']] },
  { e: ['M', 'ST'], msg: 'have h1 h2 h3?', blocks: 1, cap: 'Metadata asks the block index which of those blocks exist. <code>h1</code> and <code>h2</code> do: they are unchanged from the previous version.', wait: [['N', 'B']] },
  { e: ['M', 'A'], msg: 'need [h3]', blocks: 1, cap: 'Nothing has been written yet. Metadata answers with the one block it lacks.', wait: [['N', 'B']] },
  { e: ['A', 'BS'], msg: 'put h3', blocks: 1, cap: 'Laptop A uploads that single block to the block service: 1.3 MB instead of 9.7 MB.', wait: [['N', 'B']] },
  { e: ['BS', 'ST'], msg: 'store h3', blocks: 1, st: 1, cap: 'The block service checks that the bytes really hash to <code>h3</code>, writes them to the store and records <code>h3</code> in the block index.', wait: [['N', 'B']] },
  { e: ['A', 'M'], msg: 'commit [h1 h2 h3]', st: 1, j: 1, cap: 'Laptop A repeats the commit. Every block exists now, so metadata appends entry 1042 to the journal of namespace 7. From this instant, and not one instant earlier, any device can see the new version.', wait: [['N', 'B']] },
  { e: ['M', 'N'], msg: 'ns 7 → 1042', st: 1, j: 1, cap: 'Metadata tells the notification service that namespace 7 has moved to 1042.', wait: [['N', 'B']] },
  { e: ['N', 'B'], msg: 'changes: true', st: 1, j: 1, cap: 'The notification service answers the request Laptop B has been holding open. The answer carries no data, only “something changed”.' },
  { e: ['B', 'M'], msg: 'list after 1041', st: 1, j: 1, cap: 'Laptop B asks for journal entries after its cursor, 1041, and gets exactly one: <code>/report.pdf = [h1 h2 h3]</code>.' },
  { e: ['BS', 'B'], msg: 'get h3', st: 1, j: 1, c: 1, cap: 'Laptop B already has <code>h1</code> and <code>h2</code> on disk, so it downloads only <code>h3</code>, writes the file, and moves its cursor to 1042.' },
  { on: ['A', 'B'], st: 1, j: 1, c: 1, cap: 'Done. One 1.3 MB block crossed the network twice; everything else was a few hundred bytes of names. Every box you passed through has a lesson of its own.', wait: [['N', 'B']] },
];

function sitePlan(root) {
  let cur = PLAN_STEPS[0], idx = 0, animate = false, focus = null, ready = false;
  const host = root.querySelector('#db-plan'), stepsEl = root.querySelector('#db-plan-steps');
  const F = fig(host, (s, W, H) => {
    const sub = {
      A: cur.blocks ? 'h1 h2 h3' : 'saves the file',
      B: cur.c ? 'cursor 1042' : 'cursor 1041',
      M: cur.j ? 'ns 7 at 1042' : 'ns 7 at 1041',
      ST: cur.st ? 'has h1 h2 h3' : 'has h1 h2',
    };
    if (W >= 640) { sub.BS = 'put and get by hash'; sub.N = 'holds long-polls'; }
    focus = drawPlan(s, W, H, {
      edge: cur.e, msg: cur.msg, on: cur.on, wait: cur.wait, sub, animate,
      blocks: cur.blocks && idx < 7 ? [{ t: 'h1' }, { t: 'h2' }, { t: 'h3', hi: 1 }] : null,
    });
    animate = false;
  }, { height: w => w < 640 ? 600 : clamp(w * 0.46, 400, 470), label: 'Site plan of Dropbox: two laptops, a metadata service, a block service, a notification service and a block store, with one save travelling between them.' });
  stepper(stepsEl, PLAN_STEPS, (i, st) => {
    idx = i; cur = st; animate = true; F.redraw();
    if (ready && focus) keepInView(host, stepsEl, ...focus);
  });
  ready = true;
}

/* ============================================================ numbers */
function numbers(root) {
  const inp = root.querySelector('#db-num-in'), out = root.querySelector('#db-num-out');
  const SL = [
    ['users', 'Users', 0, 100, 0.5, v => Math.round(10 ** (3 + 6 * v / 100)), u => (Math.log10(u) - 3) * 100 / 6, v => short(v)],
    ['dev', 'Devices per user', 1, 4, 0.1, v => v, u => u, v => fmt(v, 1)],
    ['online', 'Devices online at once', 1, 50, 1, v => v / 100, u => u * 100, v => fmt(v * 100) + '%'],
    ['gb', 'Data per user', 0.1, 50, 0.1, v => v, u => u, v => fmt(v, v < 10 ? 1 : 0) + ' GB'],
    ['saves', 'Saves per user per day', 0.1, 30, 0.1, v => v, u => u, v => fmt(v, v < 10 ? 1 : 0)],
    ['mb', 'Bytes changed per save', 0.05, 20, 0.05, v => v, u => u, v => fmt(v, v < 1 ? 2 : 1) + ' MB'],
  ];
  const PRE = {
    side: { users: 2000, dev: 1.5, online: 0.3, gb: 2, saves: 5, mb: 0.5 },
    startup: { users: 500000, dev: 2, online: 0.2, gb: 5, saves: 4, mb: 1 },
    big: { users: 7e8, dev: 1.6, online: 0.12, gb: 4, saves: 3, mb: 1.5 },
  };
  let val = { ...PRE.big }, lit = -1;
  inp.innerHTML = `<div class="row seg" role="group" aria-label="Presets">
      <button type="button" class="btn sm" data-p="side">Side project</button>
      <button type="button" class="btn sm" data-p="startup">Startup</button>
      <button type="button" class="btn sm" data-p="big">Dropbox-sized</button></div>
    <div class="sliders">${SL.map(([k, lab, mn, mx, st]) => `
      <label class="sl"><span class="sl-top"><span>${lab}</span><span class="v" id="db-n-${k}-v"></span></span>
      <input type="range" id="db-n-${k}" min="${mn}" max="${mx}" step="${st}"></label>`).join('')}</div>`;
  const setInputs = () => { for (const [k, , , , , , inv] of SL) inp.querySelector('#db-n-' + k).value = inv(val[k]); };
  const press = p => { for (const b of inp.querySelectorAll('[data-p]')) b.setAttribute('aria-pressed', String(b.dataset.p === p)); };
  const calc = () => {
    for (const [k, , , , , , , show] of SL) inp.querySelector(`#db-n-${k}-v`).textContent = show(val[k]);
    const raw = val.users * val.gb * 1e9 * 0.75 * 3;
    const cells = raw / 50e15;
    const commits = val.users * val.saves / 86400 * 3;
    const shards = Math.max(1, Math.ceil(commits / 3000));
    const gbps = val.users * val.saves * val.mb * 1e6 / 86400 * 3 * 8 / 1e9;
    const conns = val.users * val.dev * val.online;
    const servers = Math.max(1, Math.ceil(conns / 5e5));
    const storeNote = cells >= 1 ? `about ${fmt(Math.ceil(cells))} cells of 50 PB` :
      `fits in ${fmt(Math.max(1, Math.ceil(raw / 0.5e15)))} storage machine${raw > 0.5e15 ? 's' : ''} of 0.5 PB`;
    const tiles = [
      ['Block store: raw disk', bytes(raw), storeNote, cells >= 20],
      ['Upload traffic at peak', gbps >= 1 ? fmt(gbps, gbps < 10 ? 1 : 0) + ' Gbit/s' : fmt(gbps * 1000, 0) + ' Mbit/s', 'and each byte is copied to a second zone', false],
      ['Metadata: commits a second at peak', short(commits), `${fmt(shards)} shard${shards > 1 ? 's' : ''} at 3,000 a second`, false],
      ['Notification: open long-polls', short(conns), `${fmt(servers)} server${servers > 1 ? 's' : ''} at 500,000 each`, servers > shards],
    ];
    out.innerHTML = tiles.map(([k, v, n, hi], i) => `<div${i === lit ? ' class="on"' : ''}><div class="k">${k}</div><div class="v${hi ? ' red' : ''}">${v}</div><div class="n">${n}</div></div>`).join('');
  };
  inp.addEventListener('input', e => {
    const k = e.target.id.replace('db-n-', '');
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
  press('big'); setInputs(); calc();
}

/* ============================================================ content hash + chunker */
function contentHash(root) {
  const SIZES = [4194304, 4194304, 1322815];
  let hl = null;   // the part a beat is about: 'blocks', 'hashes' or 'root'
  const F = fig(root.querySelector('#db-hash'), (s, W) => {
    let o = '';
    const pad = 12, fx = pad, fw = W - 2 * pad, fy = 30;
    o += S.text(fx, fy - 10, 'report.pdf, 9,711,423 bytes', { class: 't-b' });
    const total = SIZES.reduce((a, b) => a + b, 0);
    let x = fx;
    const blocks = SIZES.map((n, i) => { const w = fw * n / total; const r = { x, w, n, i }; x += w; return r; });
    // one label style for every box: the longest that fits them all
    const labs = ['block ', ''].map(p => blocks.map(b => p + (b.i + 1))).find(ls => ls.every((t, i) => tw(t, 13) <= blocks[i].w - 12)) || [];
    const dy = fy + 46;
    // dimension lines, as on a drawing: each block's size in bytes. On a phone the last block is narrower
    // than its number, so a number gives way to the left rather than run into the next one
    const dim = blocks.map(b => { const t = fmt(b.n), w = tw(t, 13, true); return { t, w, c: clamp(b.x + (b.w - 3) / 2, w / 2 + 1, W - w / 2 - 1) }; });
    for (let i = dim.length - 2; i >= 0; i--) dim[i].c = Math.min(dim[i].c, dim[i + 1].c - (dim[i].w + dim[i + 1].w) / 2 - 10);
    for (const b of blocks) {
      o += S.rect(b.x, fy, b.w - 3, 34, { class: 'bx ' + (hl === 'blocks' ? 'on' : 'f') });
      if (labs[b.i]) o += S.text(b.x + (b.w - 3) / 2, fy + 22, labs[b.i], { 'text-anchor': 'middle', class: 't-s' + (hl === 'blocks' ? ' t-hi' : '') });
      const x1 = b.x + 1, x2 = b.x + b.w - 4;
      o += S.line(x1, dy, x2, dy, { class: 'ln' }) + S.line(x1, dy - 4, x1, dy + 4, { class: 'ln' }) + S.line(x2, dy - 4, x2, dy + 4, { class: 'ln' });
      o += S.text(dim[b.i].c, dy + 17, dim[b.i].t, { class: 't-m t-dim', 'text-anchor': 'middle' });
    }
    // per-block hashes
    const hy = dy + 70;
    const hx = i => pad + fw * (i + 0.5) / 3;
    const hw = Math.min(fw / 3 - 12, 170);
    // on a phone the three hash boxes are too narrow for "h1: 32 bytes"
    const hlab = i => tw(`h${i}: 32 bytes`, 13, true) <= hw - 8 ? `h${i}: 32 bytes` : `h${i}: 32 B`;
    const sw = tw('SHA-256', 13);
    blocks.forEach((b, i) => {
      const cx = b.x + (b.w - 3) / 2, y0 = dy + 24;
      o += S.path(`M${cx} ${y0}C${cx} ${y0 + 22} ${hx(i)} ${hy - 30} ${hx(i)} ${hy - 6}`, { class: 'ln strong' });
      o += S.polygon(head(hx(i), hy - 4, Math.PI / 2, 8), { class: 'hd strong' });
      const fromRight = cx > hx(i);   // label on the side the curve does not come from, and inside the sheet
      o += S.text(fromRight ? Math.max(hx(i) - 7, sw + 2) : Math.min(hx(i) + 7, W - sw - 2), hy - 12, 'SHA-256', { class: 't-s t-dim halo', 'text-anchor': fromRight ? 'end' : 'start' });
      o += S.rect(hx(i) - hw / 2, hy, hw, 28, { rx: 3, class: 'bx' + (hl === 'hashes' ? ' on' : '') });
      o += S.text(hx(i), hy + 19, hlab(i + 1), { class: 't-m' + (hl === 'hashes' ? ' t-hi' : ''), 'text-anchor': 'middle' });
    });
    // concatenate, then hash again
    const cy = hy + 76, cw = Math.min(fw, 3 * hw + 24);
    o += S.rect(W / 2 - cw / 2, cy, cw, 28, { rx: 3, class: 'bx ' + (hl === 'root' ? 'on' : 'f') });
    o += S.text(W / 2, cy + 19, 'h1 ‖ h2 ‖ h3: 96 bytes', { class: 't-m' + (hl === 'root' ? ' t-hi' : ''), 'text-anchor': 'middle' });
    for (let i = 0; i < 3; i++) o += S.line(hx(i), hy + 28, W / 2 - cw / 2 + cw * (i + 0.5) / 3, cy, { class: 'ln' });
    const ly = cy + 70;
    o += S.line(W / 2, cy + 28, W / 2, ly - 4, { class: 'ln strong' });
    o += S.polygon(head(W / 2, ly - 2, Math.PI / 2, 8), { class: 'hd strong' });
    o += S.text(W / 2 + 8, cy + 52, 'SHA-256', { class: 't-s t-dim' });
    const fw2 = Math.min(fw, 330);
    o += S.rect(W / 2 - fw2 / 2, ly, fw2, 32, { rx: 3, class: 'bx ' + (!hl || hl === 'root' ? 'on' : 'f') });
    o += S.text(W / 2, ly + 21, 'content_hash of the file', { class: 't-b' + (hl === 'root' ? ' t-hi' : ''), 'text-anchor': 'middle' });
    s.innerHTML = o;
  }, { height: () => 30 + 46 + 70 + 76 + 70 + 34, label: 'A 9.7 MB file split into three blocks of at most 4,194,304 bytes, each hashed with SHA-256; the three hashes are joined and hashed again into the content hash.' });
  SEL.hash = h => { hl = h; F.redraw(); };
}

const GEAR = (() => { const r = rng(7); const t = new Uint32Array(256); for (let i = 0; i < 256; i++) t[i] = Math.floor(r() * 4294967296) >>> 0; return t; })();
const fixedCuts = (s, n = 48) => { const o = []; for (let i = 0; i < s.length; i += n) o.push([i, Math.min(s.length, i + n)]); return o; };
const cdcCuts = (s, min = 16, max = 112) => {
  const o = [];
  let st = 0, h = 0;
  for (let i = 0; i < s.length; i++) {
    h = ((h << 1) + GEAR[s.charCodeAt(i) & 255]) >>> 0;
    const len = i - st + 1;
    if ((len >= min && (h >>> 27) === 0) || len >= max) { o.push([st, i + 1]); st = i + 1; h = 0; }
  }
  if (st < s.length) o.push([st, s.length]);
  return o;
};
const hashSet = (s, cuts) => new Set(cuts.map(([a, b]) => sha256(s.slice(a, b))));

function chunker(root) {
  const ta = root.querySelector('#db-text');
  const baseF = hashSet(SAMPLE, fixedCuts(SAMPLE)), baseC = hashSet(SAMPLE, cdcCuts(SAMPLE));
  const strip = (text, cuts, base, el, stat) => {
    let html = '', nNew = 0, chars = 0;
    cuts.forEach(([a, b], i) => {
      const piece = text.slice(a, b), hs = sha256(piece), have = base.has(hs);
      if (!have) { nNew++; chars += b - a; }
      html += (i ? `<i class="cut${have ? '' : ' new'}" aria-hidden="true"></i>` : '') +
        `<span class="ck ${have ? (i % 2 ? 'b' : 'a') : 'new'}" title="SHA-256 ${hs.slice(0, 16)}…">${esc(piece)}</span>`;
    });
    el.innerHTML = html || '<span class="dim">Empty file: no blocks at all.</span>';
    stat.innerHTML = `Upload <b class="${nNew ? 'red' : ''}">${nNew} of ${cuts.length}</b> blocks, ${fmt(chars)} of ${fmt(text.length)} characters`;
  };
  const render = () => {
    const t = ta.value;
    strip(t, fixedCuts(t), baseF, root.querySelector('#db-fx'), root.querySelector('#db-fx-stat'));
    strip(t, cdcCuts(t), baseC, root.querySelector('#db-cd'), root.querySelector('#db-cd-stat'));
  };
  const edit = ed => {
    const t = ta.value, mid = Math.floor(t.length / 2);
    if (ed === 'insert') ta.value = t.slice(0, 20) + 'Quick ' + t.slice(20);
    else if (ed === 'letter') ta.value = t.slice(0, mid) + (t[mid] === 'X' ? 'Y' : 'X') + t.slice(mid + 1);
    else if (ed === 'append') ta.value = t + ' Then we ship it.';
    else ta.value = SAMPLE;
    render();
  };
  ta.addEventListener('input', render);
  root.querySelector('#dropbox-blocks').addEventListener('click', e => { const b = e.target.closest('[data-ed]'); if (b) edit(b.dataset.ed); });
  SEL.chunk = ed => { ta.value = SAMPLE; edit(ed); };
  render();
}

/* ============================================================ commit protocol */
// [key, name, icon, short name for a lane too narrow for the full one]
const LANES = [['A', 'Laptop A', 'laptop'], ['M', 'Metadata', 'db'], ['BS', 'Block service', 'server', 'Blocks']];
const SEQ = {
  edit: [
    ['A', 'M', 'commit [h1 h2 h3] rev 41', 'Laptop A changed the end of <code>report.pdf</code>. It sends a commit: the path, the new block list, the revision it started from (rev 41) and a fresh request id.'],
    ['M', 'BS', 'have h1 h2 h3?', 'Metadata asks the block service which of the three blocks already exist.'],
    ['BS', 'M', 'h1 ✓  h2 ✓  h3 ✗', '<code>h1</code> and <code>h2</code> are stored already: rev 41 uses them too. <code>h3</code> is new.'],
    ['M', 'A', 'need [h3]', 'Metadata writes nothing yet. It answers with the blocks it lacks.'],
    ['A', 'BS', 'put h3 (1.3 MB)', 'Laptop A uploads the one new block. Sending it twice would do no harm: the name is the content, so a block stored twice is stored once.'],
    ['BS', 'BS', 'hash = h3? store', 'The block service hashes the bytes itself and refuses them unless they hash to <code>h3</code>, so a name can never point at the wrong bytes. Then it stores the block and indexes it.'],
    ['A', 'M', 'commit [h1 h2 h3] rev 41', 'Laptop A sends exactly the same commit again.'],
    ['M', 'BS', 'have h1 h2 h3?', 'Metadata checks again. It never takes the client’s word for which blocks exist.'],
    ['BS', 'M', 'all ✓', 'Every block is stored.'],
    ['M', 'M', 'journal 1042: rev 42', 'In one transaction, metadata checks that rev 41 is still the latest, appends journal entry 1042 and points <code>/report.pdf</code> at rev 42. Had another device committed first, it would refuse: a compare-and-swap, never an overwrite.'],
    ['M', 'A', 'ok, rev 42', 'Laptop A records rev 42. Had this reply been lost, the retry would carry the same request id and get this same answer back, not a conflict with itself.'],
  ],
  dup: [
    ['A', 'M', 'commit [h1 h2 h3] new', 'You copy <code>report.pdf</code> into another of your own folders. Same bytes, so the same three hashes.'],
    ['M', 'BS', 'have h1 h2 h3?', 'Metadata asks which exist.'],
    ['BS', 'M', 'all ✓', 'All three are stored already.'],
    ['M', 'M', 'journal 1044: rev 1', 'Metadata commits at once. The copy is a new name pointing at old blocks.'],
    ['M', 'A', 'ok, rev 1', 'A 9.7 MB “upload” finished without sending a byte of content. That is safe only because the blocks were already in your own folders.'],
  ],
};

// A sequence diagram: one lane per actor, one message per row, a stepper below. A fifth field
// marks a step that breaks a promise; it stays carmine once reached.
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
      o += icon[ic](X[k], 22, 26, 'ic');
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
function commitSeq(root) {
  seqFig(root, { at: 'db-seq', lanes: LANES, data: SEQ, first: 'edit',
    label: 'Sequence of messages between Laptop A, the metadata service and the block service during one save.' });
}

/* ============================================================ the collector against a commit */
// Laptop A put h3 a week ago and went offline before committing, so h3 is exactly what the
// collector hunts: a stored block that no journal entry names. Three orders of the same events.
const GC_LANES = [['A', 'Laptop A', 'laptop'], ['M', 'Metadata', 'db'], ['BS', 'Block service', 'server', 'Blocks'], ['C', 'Collector', 'trash']];
const GC_SEQ = {
  mark: [
    ['C', 'C', 'h3: unnamed 3 days', 'Unnamed blocks are what the garbage collector deletes, and an uploaded block stays unnamed until its commit lands. Laptop A put <code>h3</code> a week ago, then went offline.'],
    ['C', 'BS', 'mark h3', 'The collector finds <code>h3</code> unnamed for three days. It does not delete: it marks <code>h3</code>’s index row and leaves the bytes where they are.'],
    ['A', 'M', 'commit [h1 h2 h3]', 'Laptop A comes back online and commits its edit.'],
    ['M', 'BS', 'have h1 h2 h3?', 'Metadata checks the blocks, as every commit does.'],
    ['BS', 'M', 'h3 marked: ✗', 'A marked block counts as missing, so the check fails and metadata writes nothing.'],
    ['M', 'A', 'need [h3]', 'Metadata asks for <code>h3</code> again.'],
    ['A', 'BS', 'put h3', 'The bytes are already stored, so the put writes nothing new. It clears the mark instead.'],
    ['A', 'M', 'commit again', 'Laptop A commits again. Every block is present and unmarked, so entry 1042 lands and names <code>h3</code>.'],
    ['C', 'M', 'anything name h3?', 'A day after marking, before it deletes anything, the collector checks the journals again.'],
    ['M', 'C', 'yes: 1042', 'Entry 1042 names <code>h3</code>, and the mark is gone anyway, so <code>h3</code> stays. The put reached the row second and saw the mark.'],
  ],
  check: [
    ['A', 'M', 'commit [h1 h2 h3]', 'This time Laptop A commits first. <code>h3</code> has been unnamed for three days, so the collector is about to pick it.'],
    ['M', 'BS', 'have h1 h2 h3?', 'Metadata checks the blocks.'],
    ['BS', 'M', 'all ✓', '<code>h3</code> is stored and not marked, so the check passes. Metadata will not look again.'],
    ['C', 'BS', 'mark h3', 'A moment later the collector marks <code>h3</code>. No journal entry names it yet, because the commit has not landed.'],
    ['M', 'M', 'journal 1042: rev 42', 'The commit lands well within a minute of its check, as every commit must, and entry 1042 names <code>h3</code>.'],
    ['M', 'A', 'ok, rev 42', 'Laptop A’s save is done.'],
    ['C', 'M', 'anything name h3?', 'A day later, before deleting, the collector checks the journals again.'],
    ['M', 'C', 'yes: 1042', 'Entry 1042 names <code>h3</code>.'],
    ['C', 'BS', 'unmark h3', 'So the collector clears its mark, and <code>h3</code> stays. The day between mark and delete is far longer than any commit may take, so a commit that checked before the mark always shows up in the recheck.'],
  ],
  once: [
    ['A', 'M', 'commit [h1 h2 h3]', 'Now a collector that deletes in one step. Laptop A commits, and <code>h3</code> has been unnamed for three days.'],
    ['M', 'BS', 'have h1 h2 h3?', 'Metadata checks the blocks.'],
    ['BS', 'M', 'all ✓', 'All present: <code>h3</code> is still there.'],
    ['C', 'M', 'anything name h3?', 'The collector checks the journals. The commit has not landed, so nothing names <code>h3</code>.'],
    ['M', 'C', 'no', 'No entry names it.'],
    ['C', 'BS', 'delete h3', 'So the collector deletes <code>h3</code> at once.', true],
    ['M', 'M', 'journal 1042: rev 42', 'The commit, which checked a moment ago, lands. Entry 1042 names a block that no longer exists.', true],
    ['M', 'A', 'ok, rev 42', 'Laptop A marks rev 42 synced and will never upload <code>h3</code> again. Every other device fails to fetch it: an acknowledged save that nobody can open, breaking G2 and G7.', true],
  ],
};
function gcRace(root) {
  seqFig(root, { at: 'db-gc', lanes: GC_LANES, data: GC_SEQ, first: 'mark',
    label: 'Sequence of messages between Laptop A, metadata, the block service and the garbage collector, in the chosen order of events.' });
}

/* ============================================================ journal and cursors */
function journal(root) {
  const NAMES = { A: 'Laptop A', B: 'Laptop B', P: 'Phone', T: 'Tablet' };
  const init = () => ({
    e: [[1036, 'edit', '/Docs/plan.txt'], [1037, 'add', '/Photos/cat.jpg'], [1038, 'edit', '/Docs/plan.txt'],
      [1039, 'add', '/Docs/budget.xlsx'], [1040, 'edit', '/Docs/plan.txt'], [1041, 'delete', '/Photos/old.jpg'],
      [1042, 'edit', '/report.pdf'], [1043, 'edit', '/Docs/budget.xlsx'], [1044, 'add', '/Docs/notes.md'],
      [1045, 'edit', '/Docs/plan.txt']],
    cur: { A: 1045, B: 1041, P: 1035 },
    span: null,
  });
  let st = init();
  const cap = root.querySelector('#db-j-cap'), out = root.querySelector('#db-j-out');
  const base = p => p.split('/').pop();
  // geometry shared by the height and the drawing: entries that fit, cursor arrows, label rows
  const lay = W => {
    const pad = 4, cw = clamp(W / 9, 54, 92), ch = 66, ty = 34;
    // room on the left for the "…" of older entries and its gap, on the right for the head's 22 px
    const n = Math.min(Math.floor((W - 2 * pad - 46) / cw), st.e.length);
    const vis = st.e.slice(st.e.length - n);
    const x0 = W - pad - n * cw - 22;
    const cx = i => x0 + i * cw;
    const xOf = c => c < vis[0][0] ? x0 - 4 : cx(vis.findIndex(e => e[0] === c) + 1);
    const marks = Object.keys(st.cur).map(d => ({ d, x: Math.round(xOf(st.cur[d])) })).sort((p, q) => p.x - q.x);
    const rows = [], labels = [];
    for (const m of marks) {
      const t = `${NAMES[m.d]} at ${st.cur[m.d]}`, w = tw(t, 13);
      const l = clamp(m.x - w / 2, 2, W - w - 2);
      let r = 0;
      while ((rows[r] || []).some(([u, v]) => l < v + 12 && l + w > u - 12)) r++;
      (rows[r] = rows[r] || []).push([l, l + w]);
      labels.push({ t, l, r });
    }
    return { pad, cw, ch, ty, n, vis, x0, cx, marks, labels, nRows: Math.max(1, rows.length) };
  };
  const F = fig(root.querySelector('#db-j'), (s, W) => {
    const { pad, cw, ch, ty, n, vis, x0, cx, marks, labels } = lay(W);
    let o = S.text(pad, 15, 'Journal of namespace 7', { class: 't-b t-s' });
    o += S.text(W - pad, 15, 'append →', { class: 't-s t-dim', 'text-anchor': 'end' });
    if (st.e.length > n) o += S.text(x0 - 8, ty + ch / 2 + 5, '…', { class: 't-l t-dim', 'text-anchor': 'end' });
    vis.forEach(([id, op, path], i) => {
      const inSpan = st.span && id >= st.span[0] && id <= st.span[1];
      o += S.rect(cx(i) + 1, ty, cw - 2, ch, { class: 'bx' + (inSpan ? ' on' : ' f') });
      o += S.text(cx(i) + 7, ty + 18, String(id), { class: 't-b t-s' + (inSpan ? ' t-hi' : '') });
      o += S.text(cx(i) + 7, ty + 36, op, { class: 't-s t-dim' });
      let nm = base(path);
      while (nm.length > 3 && tw(nm, 13, true) > cw - 12) nm = nm.slice(0, -2) + '…';
      o += S.text(cx(i) + 7, ty + 55, nm, { class: 't-m' });
    });
    o += S.rect(cx(n) + 1, ty, 20, ch, { class: 'bx thin' });
    if (st.span) {
      const i0 = vis.findIndex(e => e[0] === st.span[0]), i1 = vis.findIndex(e => e[0] === st.span[1]);
      const a = i0 < 0 ? x0 : cx(i0) + 3, b = i1 < 0 ? cx(n) - 3 : cx(i1) + cw - 3;
      o += S.path(`M${a} ${ty - 4}V${ty - 10}H${b}V${ty - 4}`, { class: 'ln on' });
    }
    const by = ty + ch + 6;
    for (const x of new Set(marks.map(m => m.x))) o += S.polygon([[x, by], [x - 6, by + 9], [x + 6, by + 9]], { class: 'hd strong' });
    for (const L of labels) o += S.text(L.l, by + 26 + L.r * 18, L.t, { class: 't-s' });
    s.innerHTML = o;
  }, { height: w => { const g = lay(w); return g.ty + g.ch + 6 + 26 + (g.nRows - 1) * 18 + 10; },
    label: 'A journal of numbered entries with each device’s cursor pointing at the last entry it has seen.' });

  const say = (c, txt) => { cap.innerHTML = c; out.textContent = txt; F.redraw(); };
  const fetch = d => {
    const headId = st.e[st.e.length - 1][0], from = st.cur[d];
    const got = st.e.filter(e => e[0] > from);
    if (!got.length) {
      st.span = null;
      say(`${NAMES[d]} is already at the head, ${headId}. Its range scan returns nothing.`, `list_changes(ns 7, cursor ${from})\n-> no entries, cursor ${from}, has_more false`);
      return;
    }
    st.span = [got[0][0], headId];
    st.cur[d] = headId;
    const last = new Map();
    for (const e of got) last.set(e[2], e[1]);
    let txt = `list_changes(ns 7, cursor ${from})\n` + got.map(e => `  ${e[0]}  ${e[1].padEnd(6)}  ${e[2]}`).join('\n') +
      `\n-> cursor ${headId}, has_more false\n\ncollapsed to ${last.size} path${last.size > 1 ? 's' : ''}:\n`;
    for (const [p, op] of last) {
      const times = got.filter(e => e[2] === p).length;
      txt += `  ${op === 'delete' ? 'delete  ' : 'download'}  ${p}${times > 1 ? `   (${times} entries, only the last matters)` : ''}\n`;
    }
    say(`${NAMES[d]} reads everything after ${from} in one range scan: ${got.length} entr${got.length > 1 ? 'ies' : 'y'}. Collapsed by path, that is ${last.size} file${last.size > 1 ? 's' : ''} to fetch or delete.`, txt);
  };
  const act = j => {
    const headId = st.e[st.e.length - 1][0];
    if (j === 'reset') {
      st = init();
      say('Each device’s cursor is the last entry it has applied. Press a button to run a call against the journal.', 'Calls and their results appear here.');
      return;
    }
    if (j === 'save') {
      const id = headId + 1;
      st.e.push([id, 'edit', '/Docs/plan.txt']);
      st.cur.A = id; st.span = [id, id];
      say(`Laptop A commits. The journal gains entry ${id} and Laptop A’s cursor moves with it. Nobody else knows yet.`,
        `commit(ns 7, /Docs/plan.txt, [...], parent_rev)\n-> ok: entry ${id}`);
      return;
    }
    if (j === 'b') return fetch('B');
    if (j === 'p') return fetch('P');
    if (j === 't') {
      if (st.cur.T) { fetch('T'); return; }
      st.cur.T = headId; st.span = null;
      const now = new Map();
      for (const e of st.e) now.set(e[2], e[1]);
      const files = [...now].filter(([, op]) => op !== 'delete').map(([p]) => p).sort();
      say(`A new tablet does not replay history. It lists the namespace’s current state from the <code>latest</code> table, then starts its cursor at the head, ${headId}.`,
        `list_folder(ns 7)             -- current state, not history\n` + files.map(f => '  ' + f).join('\n') +
        `\n  ...and every file older than entry ${st.e[0][0]}\n-> cursor ${headId}`);
    }
  };
  root.querySelector('#db-j-act').addEventListener('click', e => { const b = e.target.closest('[data-j]'); if (b) act(b.dataset.j); });
  SEL.journal = (...calls) => { act('reset'); for (const j of calls) act(j); };
  act('reset');
}

/* ============================================================ namespaces */
function namespaces(root) {
  const USERS = [
    { t: 'Alice’s Dropbox', ns: 'namespace 7', rows: ['/Docs', '/Photos', '↳ /Team'], cur: '{7: 1045, 9: 311}' },
    { t: 'Bob’s Dropbox', ns: 'namespace 12', rows: ['/Music', '/Work', '↳ /Work/Team'], cur: '{12: 88, 9: 310}' },
  ];
  const rowH = 24, userH = 46 + 3 * rowH + 30, shH = 46 + 2 * rowH + 12;
  const geo = W => {
    if (W >= 760) {
      const g = 56, bw = (W - 2 * g - 2) / 3;
      return { kind: 'row', A: { x: 1, y: 1, w: bw }, S: { x: 1 + bw + g, y: 1 + (userH - shH) / 2, w: bw }, B: { x: 1 + 2 * (bw + g), y: 1, w: bw }, H: userH + 2 };
    }
    if (W >= 460) {
      const g = 28, bw = (W - g - 2) / 2, sw = Math.min(W - 2, 360);
      return { kind: 'tri', A: { x: 1, y: 1, w: bw }, B: { x: 1 + bw + g, y: 1, w: bw }, S: { x: (W - sw) / 2, y: userH + 64, w: sw }, H: userH + 64 + shH + 2 };
    }
    const m = 30, bw = W - m - 2, g = 44;
    return { kind: 'stack', A: { x: m, y: 1, w: bw }, S: { x: m, y: 1 + userH + g, w: bw }, B: { x: m, y: 1 + userH + g + shH + g, w: bw }, H: 2 * userH + shH + 2 * g + 2 };
  };
  fig(root.querySelector('#db-ns'), (s, W) => {
    const G = geo(W);
    let o = '';
    const user = (u, b) => {
      o += S.rect(b.x, b.y, b.w, userH, { rx: 6, class: 'bx' });
      o += S.text(b.x + 12, b.y + 22, u.t, { class: 't-b t-s' });
      o += S.text(b.x + 12, b.y + 40, u.ns, { class: 't-s t-dim' });
      u.rows.forEach((r, k) => {
        const y = b.y + 64 + k * rowH, mount = k === 2;
        o += S.text(b.x + 14, y, r, { class: 't-m' });
        const lab = 'mount of ns 9';
        if (mount && 14 + tw(r, 13, true) + tw(lab, 13) + 34 < b.w) o += S.text(b.x + b.w - 10, y, lab, { class: 't-s t-dim', 'text-anchor': 'end' });
      });
      o += S.text(b.x + 12, b.y + userH - 12, 'cursor ', { class: 't-s t-dim' });
      o += S.text(b.x + 12 + tw('cursor ', 13), b.y + userH - 12, u.cur, { class: 't-m' });
    };
    user(USERS[0], G.A);
    user(USERS[1], G.B);
    const sb = G.S;
    o += S.rect(sb.x, sb.y, sb.w, shH, { rx: 6, class: 'bx f' });
    o += S.text(sb.x + 12, sb.y + 22, 'Shared folder “Team”', { class: 't-b t-s' });
    o += S.text(sb.x + 12, sb.y + 40, 'namespace 9, journal head 311', { class: 't-s t-dim' });
    o += S.text(sb.x + 14, sb.y + 64, 'roadmap.md', { class: 't-m' });
    o += S.text(sb.x + 14, sb.y + 64 + rowH, 'design.fig', { class: 't-m t-hi' });
    o += S.text(sb.x + sb.w - 10, sb.y + 64 + rowH, 'changed at 311', { class: 't-s t-hi', 'text-anchor': 'end' });
    // mount arrows: from each mount row to the shared namespace
    const my = b => b.y + 64 + 2 * rowH - 4;
    const arrow = (d, tip, ang) => { o += S.path(d, { class: 'ln dash strong' }) + S.polygon(head(tip[0], tip[1], ang, 9), { class: 'hd strong' }); };
    const A = G.A, B = G.B;
    if (G.kind === 'row') {
      const ty = sb.y + shH / 2;
      arrow(`M${A.x + A.w} ${my(A)}C${A.x + A.w + 30} ${my(A)} ${sb.x - 30} ${ty} ${sb.x - 3} ${ty}`, [sb.x - 1, ty], 0);
      arrow(`M${B.x} ${my(B)}C${B.x - 30} ${my(B)} ${sb.x + sb.w + 30} ${ty} ${sb.x + sb.w + 3} ${ty}`, [sb.x + sb.w + 1, ty], Math.PI);
    } else if (G.kind === 'tri') {
      const ta = sb.x + sb.w * 0.3, tb = sb.x + sb.w * 0.7, gy = A.y + userH + 8;
      const xa = A.x + A.w + 9, xb = B.x - 9;
      arrow(`M${A.x + A.w} ${my(A)}H${xa}V${gy}C${xa} ${gy + 26} ${ta} ${sb.y - 28} ${ta} ${sb.y - 3}`, [ta, sb.y - 1], Math.PI / 2);
      arrow(`M${B.x} ${my(B)}H${xb}V${gy}C${xb} ${gy + 26} ${tb} ${sb.y - 28} ${tb} ${sb.y - 3}`, [tb, sb.y - 1], Math.PI / 2);
    } else {
      const lx = A.x - 16;
      arrow(`M${A.x} ${my(A)}H${lx}V${sb.y + 30}H${sb.x - 3}`, [sb.x - 1, sb.y + 30], 0);
      arrow(`M${B.x} ${my(B)}H${lx}V${sb.y + 76}H${sb.x - 3}`, [sb.x - 1, sb.y + 76], 0);
    }
    s.innerHTML = o;
  }, { height: w => geo(w).H, label: 'Alice and Bob each mount the shared namespace 9 inside their own trees; one change in it appears in both.' });
}

/* ============================================================ polling vs long-poll */
function pollFig(root) {
  const inp = root.querySelector('#db-poll-i'), vEl = root.querySelector('#db-poll-v');
  const T = 30, CH = 11.3;
  const rowsOf = iv => {
    const polls = [];
    for (let t = 0; t <= T + 1e-9; t += iv) polls.push(t);
    const seen = polls.find(t => t >= CH);
    return { polls, seen, rows: [
      { n: 'Polling', a: `${polls.length} requests`, b: seen === undefined ? 'misses it' : `sees it after ${fmt(seen - CH, 1)} s` },
      { n: 'Long-poll', a: '2 requests', b: 'sees it at once' },
      { n: 'Server-sent events', a: '1 open stream', b: 'sees it at once' },
      { n: 'WebSocket', a: '1 open socket', b: 'at once, both ways' },
    ] };
  };
  // on a phone a row's name and its numbers share the line above it, or take a line each where they
  // cannot; the widest numbers (a poll every second) decide, so dragging the slider never reflows it
  const geo = W => {
    const narrow = W < 600, x0 = narrow ? 8 : 150, x1 = narrow ? W - 8 : W - 150;
    const stacked = narrow && rowsOf(1).rows.some(r => tw(r.n, 13, false, 600) + 16 + tw(`${r.a}, ${r.b}`, 13) > x1 - x0);
    return { narrow, stacked, x0, x1, rowH: stacked ? 88 : narrow ? 74 : 52, off: stacked ? 48 : narrow ? 34 : 20 };
  };
  const F = fig(root.querySelector('#db-poll'), (s, W) => {
    const iv = +inp.value;
    vEl.textContent = `every ${iv} s`;
    const { narrow, stacked, x0, x1, rowH, off } = geo(W), top = 34;
    const X = t => x0 + (x1 - x0) * t / T;
    const { polls, seen, rows } = rowsOf(iv);
    let o = '';
    o += S.line(X(CH), top - 16, X(CH), top + rows.length * rowH - 8, { class: 'ln on' });
    const cl = 'change at 11.3 s', cw = tw(cl, 13);
    o += S.text(clamp(X(CH), x0 + cw / 2, x1 - cw / 2), top - 20, cl, { class: 't-s t-hi', 'text-anchor': 'middle' });
    rows.forEach((r, i) => {
      const y = top + i * rowH + off;
      if (narrow) {
        // the red change line runs through these lines of text: a halo keeps it off the letters
        const d = `${r.a}, ${r.b}`, dc = 't-s halo ' + (i === 0 ? 't-hi' : 't-dim');
        // the last line sits 21 px up, clear of the WebSocket's message mark (y - 17 to y - 8)
        o += S.text(x0, y - (stacked ? 39 : 21), r.n, { class: 't-b t-s halo' });
        o += S.text(stacked ? x0 : x1, y - 21, d, { class: dc, 'text-anchor': stacked ? 'start' : 'end' });
      } else {
        o += S.text(x0 - 12, y + 5, r.n, { class: 't-b t-s', 'text-anchor': 'end' });
        o += S.text(x1 + 12, y - 3, r.a, { class: 't-s' });
        o += S.text(x1 + 12, y + 14, r.b, { class: 't-s ' + (i === 0 ? 't-hi' : 't-dim') });
      }
      o += S.line(x0, y, x1, y, { class: 'ln' });
      if (i === 0) {
        for (const t of polls) o += S.rect(X(t) - 3, y - 8, 6, 16, { rx: 2, class: 'bx' + (t === seen ? ' on' : ' f') });
      } else if (i === 1) {
        o += S.rect(X(0), y - 5, X(CH) - X(0), 10, { rx: 5, class: 'bx f' });
        o += S.rect(X(CH + 0.4), y - 5, X(T) - X(CH + 0.4), 10, { rx: 5, class: 'bx f' });
        o += S.circle(X(CH), y, 6, { class: 'tok' });
      } else {
        o += S.rect(X(0), y - 5, X(T) - X(0), 10, { rx: 5, class: 'bx f' });
        o += S.circle(X(CH), y, 6, { class: 'tok' });
        if (i === 3) o += S.polygon([[X(21), y - 8], [X(21) - 6, y - 17], [X(21) + 6, y - 17]], { class: 'hd strong' });
      }
    });
    const ay = top + rows.length * rowH + 6;
    for (const t of [0, 10, 20, 30]) {
      o += S.line(X(t), ay - 6, X(t), ay - 1, { class: 'ln' });
      o += S.text(X(t), ay + 13, t + ' s', { class: 't-s t-dim', 'text-anchor': t === 0 ? 'start' : t === 30 ? 'end' : 'middle' });
    }
    s.innerHTML = o;
  }, { height: w => geo(w).rowH * 4 + 34 + 26, label: 'Timeline of polling, long-polling, server-sent events and WebSockets around one change.' });
  inp.addEventListener('input', () => F.redraw());
  SEL.poll = iv => { inp.value = iv; F.redraw(); };
}

/* ============================================================ thundering herd */
function herdFig(root) {
  const nIn = root.querySelector('#db-herd-n'), jIn = root.querySelector('#db-herd-j');
  const F = fig(root.querySelector('#db-herd'), (s, W, H) => {
    const N = Math.round(10 ** +nIn.value), J = +jIn.value;
    root.querySelector('#db-herd-nv').textContent = fmt(N);
    root.querySelector('#db-herd-jv').textContent = J ? `up to ${J} s` : 'none';
    const pl = 46, pr = 12, pt = 26, pb = 30;
    const T = 65, X = t => pl + (W - pl - pr) * t / T;
    const Y = v => pt + (H - pt - pb) * (1 - Math.log10(Math.max(1, v)) / 6);
    let o = S.text(pl, 12, 'calls to metadata per second', { class: 't-s t-dim' });
    for (let e = 0; e <= 6; e++) {
      o += S.line(pl, Y(10 ** e), W - pr, Y(10 ** e), { class: 'ln', style: 'opacity:.35' });
      o += S.text(pl - 8, Y(10 ** e) + 4, ['1', '10', '100', '1K', '10K', '100K', '1M'][e], { class: 't-s t-dim', 'text-anchor': 'end' });
    }
    for (const t of [0, 15, 30, 45, 60]) o += S.text(X(t), H - 10, t + ' s', { class: 't-s t-dim', 'text-anchor': t === 0 ? 'start' : 'middle' });
    const spike = N / 0.2;
    o += S.rect(X(0), Y(spike), Math.max(5, X(0.2) - X(0)), Y(1) - Y(spike), { class: 'bx on', style: J ? 'opacity:.45' : null });
    const y1 = Math.max(Y(spike) + 4, pt + 12);
    const fit = (room, ...ts) => ts.find(t => tw(t, 13) <= room) || ts[ts.length - 1];
    o += S.text(X(0) + 12, y1, fit(W - pr - X(0) - 12, `${J ? 'without the delay' : 'all at once'}: ${short(spike)} calls a second`,
      `${J ? 'without the delay' : 'all at once'}: ${short(spike)} a second`, `${J ? 'no delay' : 'at once'}: ${short(spike)}/s`), { class: 't-s t-hi halo' });
    if (J) {
      const rate = N / J;
      o += S.rect(X(0), Y(rate), X(J) - X(0), Y(1) - Y(rate), { class: 'bx f' });
      o += S.line(X(0), Y(rate), X(J), Y(rate), { class: 'ln strong' });
      const t = fit(W - pl - pr, `spread over ${J} s: ${short(rate)} calls a second`, `spread over ${J} s: ${short(rate)} a second`, `over ${J} s: ${short(rate)}/s`), w = tw(t, 13);
      const y2 = Math.min(Math.max(Y(rate) - 8, y1 + 20), H - pb - 6);
      o += S.text(clamp(X(J / 2), pl + w / 2, W - pr - w / 2), y2, t, { class: 't-s t-b halo', 'text-anchor': 'middle' });
    }
    s.innerHTML = o;
  }, { height: w => w < 560 ? 250 : 270, label: 'Calls per second hitting the metadata service after one save in a shared folder, with and without random delay.' });
  nIn.addEventListener('input', () => F.redraw());
  jIn.addEventListener('input', () => F.redraw());
  SEL.herd = (logN, j) => { nIn.value = logN; jIn.value = j; F.redraw(); };
}

/* ============================================================ a hint, not data */
// The site plan again, lighting the path a beat is about: the hint, the read, the checks.
const HINT = {
  hint: { on: ['N', 'B'], hot: [['N', 'B']], pill: { at: 'B', t: 'changes: true, and no data' } },
  read: { on: ['B', 'M'], hot: [['B', 'M']], pill: { at: 'B', t: 'list after my cursor, 1041' } },
  check: { on: ['N'], hot: [['M', 'N']], pill: { at: 'N', t: 'head 1042 > cursor 1041: answer now' } },
  lost: { on: ['N', 'M'], hot: [['N', 'M']], pill: { at: 'N', t: 'timed out: read the head first' } },
};
function hintFig(root) {
  let cur = HINT.hint;
  const F = fig(root.querySelector('#db-hint'), (s, W, H) => {
    drawPlan(s, W, H, { ...cur, sub: W >= 640 ? BR_SUB : null, animate: false });
  }, { height: w => w < 640 ? 520 : clamp(w * 0.5, 360, 440),
    label: 'The site plan with the notification path highlighted: a hint to the device, then the device reading the journal itself.' });
  SEL.hint = k => { cur = HINT[k]; F.redraw(); };
}

/* ============================================================ the block store, magnified */
const WRITE = [
  { hl: ['fe'], cap: 'A <code>put(h3)</code> reaches a front end in the West zone.' },
  { hl: ['idx'], cap: 'The front end checks the block index, which maps each hash to its cell, bucket and checksum. <code>h3</code> is not there, so the bytes must be written.' },
  { hl: ['cell', 'master', 'rt'], cap: 'It picks an open bucket with room, in one of the zone’s cells: bucket 881 in cell 6, which lives on volume 12.' },
  { hl: ['vol'], cap: 'The block goes to every storage node (OSD) of volume 12. Open volumes hold plain copies, so each node gets the whole block. If any node fails to take it, the put is retried on another volume.' },
  { hl: ['osd', 'ext', 'tail'], cap: 'Each OSD appends <code>h3</code> to the end of bucket 881’s extent, behind a small header of hash, length and checksum. Nothing is overwritten in place.' },
  { hl: ['idx', 'tail'], cap: 'Only once every copy is durable does the index get its row: <code>h3 → cell 6, bucket 881</code>. Data first, pointer second.' },
  { hl: ['xz', 'tail'], cap: 'A replication daemon copies the put to the Central zone, normally within a second. Each zone ends up holding every block.' },
];
const READ = [
  { hl: ['fe'], cap: 'A <code>get(h3)</code> arrives at a front end.' },
  { hl: ['idx'], cap: 'The block index answers: cell 6, bucket 881.' },
  { hl: ['cell', 'rt'], cap: 'The cell’s replication table answers: bucket 881 is on volume 12, which is OSDs 17, 44, 63 and 91.' },
  { hl: ['osd', 'ext', 'blk'], cap: 'Read <code>h3</code>’s bytes from one of those OSDs, at their offset in the extent. Had the volume been erasure-coded, the front end would read fragments from several OSDs and decode them.' },
  { hl: ['blk'], cap: 'Check the checksum and the hash before returning anything. A mismatch means the disk rotted the data: read another copy, and repair this one.' },
];
const ST_TALL = [224, 252, 164, 176], ST_GAP = 36;
// the panel each highlight sits in: two zones, the cell, the storage node, the extent
const ST_PANEL = { fe: 0, idx: 0, cell: 0, xz: 0, master: 1, rt: 1, vol: 1, osd: 1, ext: 2, tail: 3, blk: 3 };

function store(root) {
  let mode = 'write', hl = WRITE[0].hl, panels = [], ready = false;
  const host = root.querySelector('#db-st'), stepsEl = root.querySelector('#db-st-steps');
  const F = fig(host, (s, W, H) => {
    const on = k => hl.includes(k);
    const tall = W < 720;
    let P;
    if (tall) {
      let y = 1;
      P = ST_TALL.map(h => { const r = { x: 1, y, w: W - 2, h }; y += h + ST_GAP; return r; });
    } else {
      const g = 46, pw = (W - g - 2) / 2, ph = (H - g - 2) / 2;
      P = [{ x: 1, y: 1, w: pw, h: ph }, { x: pw + g + 1, y: 1, w: pw, h: ph },
        { x: pw + g + 1, y: ph + g + 1, w: pw, h: ph }, { x: 1, y: ph + g + 1, w: pw, h: ph }];
    }
    panels = P;
    let frames = '', o = '';
    const titles = ['Block store: two zones', 'Cell 6 in the West zone', 'OSD 17: one storage node', 'Inside bucket 881’s extent'];
    P.forEach((p, i) => {
      frames += S.rect(p.x, p.y, p.w, p.h, { rx: 6, class: 'bx' });
      o += S.text(p.x + 12, p.y + 22, titles[i], { class: 't-b t-s' });
    });
    const src = [];
    // ---- panel 1: two zones, each with front ends, a block index and cells
    {
      const p = P[0], zg = 12, zw = (p.w - 24 - zg) / 2, zy = p.y + 34, zh = p.h - 74;
      ['Central', 'West'].forEach((z, i) => {
        const zx = p.x + 12 + i * (zw + zg), west = i === 1;
        o += S.rect(zx, zy, zw, zh, { rx: 4, class: 'zone' });
        if (!west && on('xz')) o += S.rect(zx, zy, zw, zh, { rx: 4, class: 'bx on', style: 'fill:none' });
        o += S.text(zx + 8, zy + 16, z + ' zone', { class: 't-s t-b' });
        o += S.rect(zx + 8, zy + 24, zw - 16, 20, { rx: 3, class: 'bx' + (west && on('fe') ? ' on' : '') });
        o += S.text(zx + zw / 2, zy + 38, 'front ends', { class: 't-s', 'text-anchor': 'middle' });
        o += icon.db(zx + 20, zy + 64, 22, 'ic' + (west && on('idx') ? ' on' : ''));
        o += S.text(zx + 36, zy + 69, 'block index', { class: 't-s' + (west && on('idx') ? ' t-hi' : '') });
        const cy0 = zy + 86, cg = 6, cwid = (zw - 16 - 2 * cg) / 3, chh = Math.max(18, (zh - (cy0 - zy) - 10 - cg) / 2);
        for (let r = 0; r < 2; r++) for (let c = 0; c < 3; c++) {
          const cx = zx + 8 + c * (cwid + cg), cyy = cy0 + r * (chh + cg), n = r * 3 + c + 1;
          const hot = west && n === 6;
          o += S.rect(cx, cyy, cwid, chh, { rx: 3, class: 'bx' + (hot && on('cell') ? ' on' : ' f') });
          o += S.text(cx + cwid / 2, cyy + chh / 2 + 5, cwid > 52 ? 'cell ' + n : String(n), { class: 't-s', 'text-anchor': 'middle' });
          if (hot) src[0] = { x: cx, y: cyy, w: cwid, h: chh };
        }
      });
      // the copy runs from West (right) to Central (left)
      const ay = p.y + p.h - 16, ax1 = p.x + 12 + zw + zg + zw / 2, ax2 = p.x + 12 + zw / 2;
      o += S.line(ax1, ay, ax2 + 8, ay, { class: 'ln ' + (on('xz') ? 'on' : 'strong') });
      o += S.polygon(head(ax2 + 4, ay, Math.PI, 9), { class: 'hd ' + (on('xz') ? 'on' : 'strong') });
      o += S.text((ax1 + ax2) / 2, ay - 6, 'async copy, under 1 s', { class: 't-s halo' + (on('xz') ? ' t-hi' : ' t-dim'), 'text-anchor': 'middle' });
    }
    // ---- panel 2: one cell: master, replication table, storage nodes
    {
      const p = P[1], left = p.x + 12, top = p.y + 34;
      o += S.rect(left, top, 96, 26, { rx: 3, class: 'bx' + (on('master') ? ' on' : ' f') });
      o += S.text(left + 48, top + 18, 'master', { class: 't-s', 'text-anchor': 'middle' });
      o += S.text(left + 106, top + 18, 'tracks buckets and repair', { class: 't-s t-dim' });
      // on a phone the table's columns close up, and bucket 512's long cells shorten to fit the panel
      const room = p.w - 15, wide = 220 + tw('closed, coded', 13, true) <= room;
      const colx = wide ? [0, 58, 116, 220] : [0, 50, 100, 194];
      const rows = [['bucket', 'volume', 'OSDs', 'state'], ['881', '12', '17 44 63 91', 'open'],
        ['512', '7', wide ? '05 22 38 70…' : '05 22 38…', wide || 194 + tw('closed, coded', 13, true) <= room ? 'closed, coded' : 'coded']];
      const ty = top + 50;
      rows.forEach((r, k) => {
        if (k === 1 && on('rt')) o += S.rect(left - 4, ty + k * 20 - 15, Math.min(320, p.w - 16), 21, { rx: 3, class: 'bx on' });
        r.forEach((c, j) => { o += S.text(left + colx[j], ty + k * 20, c, { class: k === 0 ? 't-s t-dim' : 't-m' }); });
      });
      o += S.text(left, ty + 3 * 20 + 2, 'replication table', { class: 't-s t-dim' });
      const ids = [5, 22, 38, 44, 51, 63, 70, 77, 82, 17, 91, 96, 12, 29, 58, 85];
      const vol = [17, 44, 63, 91];
      const gx = left, gy = ty + 3 * 20 + 18, gw = p.w - 24;
      const cg = 5, cw = (gw - 7 * cg) / 8, chh = Math.min(34, (p.y + p.h - 12 - gy - cg) / 2);
      ids.forEach((id, k) => {
        const x = gx + (k % 8) * (cw + cg), y = gy + Math.floor(k / 8) * (chh + cg);
        const inVol = vol.includes(id), is17 = id === 17;
        const cls = (is17 && on('osd')) || (inVol && on('vol')) ? ' on' : inVol ? ' f' : '';
        o += S.rect(x, y, cw, chh, { rx: 3, class: 'bx' + cls });
        o += S.text(x + cw / 2, y + chh / 2 + 5, cw >= 58 ? 'OSD ' + id : String(id), { class: 't-s', 'text-anchor': 'middle' });
        if (is17) src[1] = { x, y, w: cw, h: chh };
      });
    }
    // ---- panel 3: OSD 17, which holds extents for many buckets
    {
      const p = P[2], left = p.x + 12, w = p.w - 24;
      o += icon.disks(p.x + p.w - 26, p.y + 18, 24, 'ic');
      const ex = [['bucket 512, fragment 4 of 9', 1, false], ['bucket 377, fragment 1 of 9', 1, false], ['bucket 881, a full copy, open', 0.62, true]];
      const rowH = Math.min(44, (p.h - 50) / 3);
      ex.forEach(([t, f, open], k) => {
        const y = p.y + 38 + k * rowH;
        const hot = open && on('ext');
        o += S.text(left, y + 12, t, { class: 't-s' + (hot ? ' t-hi' : '') });
        o += S.rect(left, y + 18, w, 14, { rx: 2, class: 'bx thin' });
        o += S.rect(left, y + 18, w * f, 14, { rx: 2, class: 'bx' + (hot ? ' on' : ' f') });
        if (open) {
          o += S.line(left + w * f + 4, y + 25, left + w * f + 26, y + 25, { class: 'ln dash strong' });
          src[2] = { x: left, y: y + 18, w: w * f, h: 14 };
        }
      });
    }
    // ---- panel 4: the blocks inside one extent, and the header in front of each
    {
      const p = P[3], left = p.x + 12, w = p.w - 24, y = p.y + 44;
      const blks = [['h9', 0.22], ['h1', 0.3], ['h7', 0.18], ['h3', 0.2]];
      let x = left;
      blks.forEach(([n, f], k) => {
        const bw = w * f, last = k === 3;
        const ghost = last && mode === 'write' && !on('tail');
        const hot = last && (on('tail') || on('blk'));
        o += S.rect(x, y, 10, 30, { class: 'bx' + (hot ? ' on' : ''), style: ghost ? 'opacity:.35' : null });
        o += S.rect(x + 10, y, bw - 14, 30, { class: 'bx' + (hot ? ' on' : ' f') + (ghost ? ' off' : '') });
        o += S.text(x + 10 + (bw - 14) / 2, y + 20, ghost ? 'free' : n, { class: 't-m' + (hot ? ' t-hi' : ghost ? ' t-dim' : ''), 'text-anchor': 'middle' });
        x += bw;
      });
      const fy = y + 56, fields = [['hash', 0.34], ['length', 0.18], ['checksum', 0.22], ['bytes…', 0.26]];
      let fx = left;
      fields.forEach(([n, f]) => {
        o += S.rect(fx, fy, w * f - 3, 28, { rx: 2, class: 'bx' + (on('blk') || on('tail') ? ' f' : '') });
        o += S.text(fx + (w * f - 3) / 2, fy + 19, n, { class: 't-s', 'text-anchor': 'middle' });
        fx += w * f;
      });
      o += S.line(left + w * 0.7, y + 31, left + 2, fy - 2, { class: 'ln' });
      o += S.line(left + w * 0.7 + 10, y + 31, left + w - 2, fy - 2, { class: 'ln' });
      o += S.text(left, fy + 46, 'h3’s header: what every read checks', { class: 't-s t-dim' });
      o += S.text(left, fy + 64, 'Blocks are appended, never edited in place.', { class: 't-s t-dim' });
    }
    // ---- magnifier lines: each panel is an enlargement of the box outlined in the one before
    const zoom = (r, p, side) => {
      let a, b;
      if (side === 'left') { a = [[r.x + r.w, r.y], [r.x + r.w, r.y + r.h]]; b = [[p.x, p.y], [p.x, p.y + p.h]]; }
      else if (side === 'top') { a = [[r.x, r.y + r.h], [r.x + r.w, r.y + r.h]]; b = [[p.x, p.y], [p.x + p.w, p.y]]; }
      else { a = [[r.x, r.y], [r.x, r.y + r.h]]; b = [[p.x + p.w, p.y], [p.x + p.w, p.y + p.h]]; }
      return S.line(a[0][0], a[0][1], b[0][0], b[0][1], { class: 'ln dash' }) + S.line(a[1][0], a[1][1], b[1][0], b[1][1], { class: 'ln dash' });
    };
    const ring = r => S.rect(r.x - 3, r.y - 3, r.w + 6, r.h + 6, { rx: 3, class: 'ln strong' });
    const sides = [tall ? 'top' : 'left', 'top', tall ? 'top' : 'right'];
    let z = '', rings = '';
    src.forEach((r, i) => { if (r) { z += zoom(r, P[i + 1], sides[i]); rings += ring(r); } });
    s.innerHTML = frames + z + o + rings;   // magnifier lines run under the drawing, rings on top
  }, { height: w => w < 720 ? ST_TALL.reduce((a, b) => a + b, 0) + 3 * ST_GAP + 2 : clamp(w * 0.75, 560, 640), label: 'Magic Pocket magnified four times: two zones, one cell, one storage node, and the blocks inside one extent.' });
  const st = stepper(stepsEl, WRITE, (i, x) => {
    hl = x.hl; F.redraw();
    // on a phone the four panels stack 900 px tall: keep the one holding this step's newest highlight on screen
    const prev = i ? (mode === 'write' ? WRITE : READ)[i - 1].hl : [], fresh = x.hl.filter(k => !prev.includes(k));
    const p = panels[ST_PANEL[(fresh.length ? fresh : x.hl).slice(-1)[0]]];
    if (ready && p) keepInView(host, stepsEl, p.y, p.y + p.h);
  });
  ready = true;
  root.querySelector('#db-st-scen').addEventListener('click', e => {
    const b = e.target.closest('[data-s]');
    if (!b) return;
    mode = b.dataset.s;
    for (const x of root.querySelectorAll('#db-st-scen [data-s]')) x.setAttribute('aria-pressed', String(x === b));
    st.reset(mode === 'write' ? WRITE : READ);
  });
}

/* ============================================================ XOR parity */
function xorFig(root) {
  const host = root.querySelector('#db-x'), out = root.querySelector('#db-x-out');
  const hx = sha256('block h3 of report.pdf');
  const D = [0, 1, 2, 3].map(i => [0, 1, 2, 3].map(j => parseInt(hx.substr((i * 4 + j) * 2, 2), 16)));
  const Pb = [0, 1, 2, 3].map(j => D[0][j] ^ D[1][j] ^ D[2][j] ^ D[3][j]);
  const all = [...D, Pb];
  const names = ['D1', 'D2', 'D3', 'D4', 'P'];
  const h2 = b => b.toString(16).padStart(2, '0');
  const two = a => a.slice(0, 2).join(' ') + '<br>' + a.slice(2).join(' ');
  const lost = new Set([1]);
  let rebuilt = false;
  const render = () => {
    host.innerHTML = all.map((bs, i) => {
      const isLost = lost.has(i), state = isLost ? (rebuilt ? 'rebuilt' : 'lost') : i === 4 ? 'parity' : 'data';
      return `<button type="button" class="shard${i === 4 ? ' par' : ''}${isLost ? (rebuilt ? ' reb' : ' lost') : ''}" data-i="${i}" aria-pressed="${isLost}" aria-label="${names[i]}, ${state}">` +
        `<span class="nm">${names[i]}</span><span class="by">${two(!isLost || rebuilt ? bs.map(h2) : ['??', '??', '??', '??'])}</span><span class="st">${state}</span></button>`;
    }).join('');
    if (lost.size === 0) { out.innerHTML = '<p class="dim" style="margin:0">All five shards are stored. Tap one to lose it.</p>'; return; }
    if (lost.size > 1) {
      out.innerHTML = `<p style="margin:0"><span class="rl">${lost.size} shards lost.</span> One parity shard gives one equation, and now there are ${lost.size} unknowns. Surviving more losses takes more independent parity shards, which is what Reed–Solomon provides.</p>`;
      return;
    }
    const li = [...lost][0];
    const rest = [0, 1, 2, 3, 4].filter(i => i !== li);
    const calc = [0, 1, 2, 3].map(j => rest.reduce((a, i) => a ^ all[i][j], 0));
    const lines = rest.map((i, k) => `${k ? '⊕' : ' '} ${names[i].padEnd(3)} ${all[i].map(h2).join(' ')}`).join('\n') +
      `\n= ${names[li].padEnd(3)} ${calc.map(h2).join(' ')}${rebuilt ? '   the lost bytes' : ''}`;
    out.innerHTML = `<pre>${esc(lines)}</pre><div class="row g-hide" style="margin-top:8px"><button type="button" class="btn sm primary" id="db-x-go"${rebuilt ? ' disabled' : ''}>Rebuild ${names[li]}</button>` +
      `<span class="dim" style="font-size:15px">XOR the four survivors, byte by byte.</span></div>`;
  };
  host.addEventListener('click', e => {
    const b = e.target.closest('.shard');
    if (!b) return;
    const i = +b.dataset.i;
    if (lost.has(i)) lost.delete(i); else lost.add(i);
    rebuilt = false;
    render();
  });
  out.addEventListener('click', e => { if (e.target.id === 'db-x-go') { rebuilt = true; render(); } });
  SEL.xor = (l, r) => { lost.clear(); for (const i of l) lost.add(i); rebuilt = r; render(); };
  render();
}

/* ============================================================ Reed–Solomon intuition */
function rsFig(root) {
  const XS = [1, 2, 3, 4, 5], YS = [4, 7, 8, 7, 4];   // p(x) = -x² + 6x - 1
  const lost = new Set([1, 3]);
  const lag = (pts, x) => pts.reduce((sum, [xi, yi], i) =>
    sum + yi * pts.reduce((p, [xj], j) => j === i ? p : p * (x - xj) / (xi - xj), 1), 0);
  const btns = root.querySelector('#db-rs-btn');
  const F = fig(root.querySelector('#db-rs'), (s, W, H) => {
    const pl = 34, pr = 14, pt = 40, pb = 30;
    const X = x => pl + (W - pl - pr) * (x - 0.5) / 5, Y = y => pt + (H - pt - pb) * (1 - (y + 2) / 13);
    const curve = (f, cls) => {   // sampled polyline, split where it leaves the plot
      let o = '', run = [];
      for (let k = 0; k <= 96; k++) {
        const x = 0.6 + 4.8 * k / 96, y = Y(f(x));
        if (y >= pt - 6 && y <= H - pb + 6) run.push([X(x), y]);
        else { if (run.length > 1) o += S.poly(run, { class: cls }); run = []; }
      }
      return o + (run.length > 1 ? S.poly(run, { class: cls }) : '');
    };
    const surv = XS.map((x, i) => [x, YS[i]]).filter((_, i) => !lost.has(i));
    const ok = surv.length >= 3;
    let o = S.text(pl - 20, 16, ok ? `${5 - surv.length} lost: any 3 survivors fix the curve` : `${5 - surv.length} lost: many curves fit, the data is gone`,
      { class: 't-s ' + (ok ? 't-b' : 't-hi t-b') });
    for (const y of [0, 4, 8]) {
      o += S.line(pl, Y(y), W - pr, Y(y), { class: 'ln', style: 'opacity:.3' });
      o += S.text(pl - 8, Y(y) + 4, String(y), { class: 't-s t-dim', 'text-anchor': 'end' });
    }
    XS.forEach(x => { o += S.text(X(x), H - 10, 'x = ' + x, { class: 't-s t-dim', 'text-anchor': 'middle' }); });
    o += S.rect(X(3.5), pt, X(5.5) - X(3.5), H - pt - pb, { class: 'zone' });
    o += S.text(X(4.5), pt + 16, 'parity', { class: 't-s t-dim', 'text-anchor': 'middle' });
    o += S.text(X(2), pt + 16, 'data', { class: 't-s t-dim', 'text-anchor': 'middle' });
    if (ok) o += curve(x => lag(surv.slice(0, 3), x), 'ln strong');
    else {
      const xi = XS.find((x, i) => lost.has(i));
      for (const d of [-3, 0, 3]) {
        const pts = [...surv, [xi, YS[xi - 1] + d]];
        while (pts.length < 3) pts.push([pts.length === 1 ? 0.5 : 5.5, 4 + d]);
        o += curve(x => lag(pts.slice(0, 3), x), 'ln dash strong');
      }
    }
    XS.forEach((x, i) => {
      const cx = X(x), cy = Y(YS[i]), par = i >= 3;
      if (!lost.has(i)) {
        o += par ? S.rect(cx - 7, cy - 7, 14, 14, { class: 'bx f', style: 'stroke-width:2' }) : S.circle(cx, cy, 7, { class: 'bx f', style: 'stroke-width:2' });
        o += S.text(cx, cy - 13, String(YS[i]), { class: 't-s t-b halo', 'text-anchor': 'middle' });
      } else if (ok) {
        o += S.circle(cx, cy, 8, { class: 'bx on' });
        o += S.text(cx, cy - 14, 'rebuilt ' + fmt(lag(surv.slice(0, 3), x), 0), { class: 't-s t-hi t-b halo', 'text-anchor': 'middle' });
      } else {
        o += S.circle(cx, cy, 9, { class: 'bx off' });
        o += S.text(cx, cy + 5, '?', { class: 't-s t-hi t-b', 'text-anchor': 'middle' });
      }
    });
    s.innerHTML = o;
  }, { height: w => w < 560 ? 260 : 290, label: 'Five points on one parabola: three data values and two parity values, with lost points rebuilt from any three survivors.' });
  const renderBtns = () => {
    btns.innerHTML = XS.map((x, i) => `<button type="button" class="btn sm" data-i="${i}" aria-pressed="${lost.has(i)}">${lost.has(i) ? 'Restore' : 'Lose'} x = ${x}</button>`).join('');
  };
  btns.addEventListener('click', e => {
    const b = e.target.closest('[data-i]');
    if (!b) return;
    const i = +b.dataset.i;
    if (lost.has(i)) lost.delete(i); else lost.add(i);
    renderBtns(); F.redraw();
  });
  SEL.rs = l => { lost.clear(); for (const i of l) lost.add(i); renderBtns(); F.redraw(); };
  renderBtns();
}

/* ============================================================ coding trade-offs */
function ecTable(root) {
  const k = root.querySelector('#db-k'), m = root.querySelector('#db-m'), t = root.querySelector('#db-ec');
  const render = () => {
    const K = +k.value, M = +m.value;
    root.querySelector('#db-k-v').textContent = K;
    root.querySelector('#db-m-v').textContent = M;
    const rows = [
      ['3 full copies', 3, 'any 2', 1, false],
      ['4 copies across 2 zones', 4, 'any 3', 1, false],
      ['Reed–Solomon 6 + 3', 1.5, 'any 3', 6, false],
      ['LRC: 12 data, 2 local, 2 global', 16 / 12, 'any 3', 6, false],
      [`Yours: Reed–Solomon ${K} + ${M}`, (K + M) / K, `any ${M}`, K, true],
    ];
    t.innerHTML = '<thead><tr><th>Scheme</th><th class="num">Disk per byte</th><th>Survives losing</th><th class="num">Reads to repair one</th></tr></thead><tbody>' +
      rows.map(([n, ov, sv, rd, me]) => `<tr class="${me ? 'hl' : ''}"><td>${n}</td>` +
        `<td class="num"><span class="mbar" style="--w:${Math.min(1, ov / 4).toFixed(3)}"></span>${fmt(ov, 2)}×</td>` +
        `<td class="nw">${sv}</td><td class="num">${rd}</td></tr>`).join('') + '</tbody>';
  };
  k.addEventListener('input', render);
  m.addEventListener('input', render);
  SEL.ec = (K, M) => { k.value = K; m.value = M; render(); };
  render();
}

/* ============================================================ three trees */
const T_BASE = { '/Docs/report.pdf': 'r41', '/Docs/notes.txt': 'n7', '/Photos/cat.jpg': 'c2' };
const CONFLICT_NAME = '/Docs/report (Laptop A’s conflicted copy).pdf';
const T_SCEN = {
  here: { label: 'Edit here', cap: 'You edited <code>notes.txt</code> on this laptop.', f: (r, l) => { l['/Docs/notes.txt'] = 'n8'; } },
  there: { label: 'Edit elsewhere', cap: 'Someone edited <code>report.pdf</code> on another device.', f: r => { r['/Docs/report.pdf'] = 'r42'; } },
  both: { label: 'Both edit one file', cap: 'You and a colleague both edited <code>report.pdf</code> while offline.', f: (r, l) => { r['/Docs/report.pdf'] = 'r42'; l['/Docs/report.pdf'] = 'r41a'; } },
  del: { label: 'Delete here, edit there', cap: 'You deleted <code>cat.jpg</code> here while someone edited it elsewhere.', f: (r, l) => { delete l['/Photos/cat.jpg']; r['/Photos/cat.jpg'] = 'c3'; } },
  amb: { label: 'New here, deleted there', cap: 'On disk, <code>todo.txt</code> and <code>cat.jpg</code> look alike: present here, absent on the server. Only the Synced column tells them apart.', f: (r, l) => { l['/Docs/todo.txt'] = 't1'; delete r['/Photos/cat.jpg']; } },
};

function planTrees(R, Sy, Lo) {
  const paths = [...new Set([...Object.keys(R), ...Object.keys(Sy), ...Object.keys(Lo)])].sort();
  const ops = [];
  for (const p of paths) {
    const l = Lo[p], r = R[p], s = Sy[p];
    const lc = l !== s, rc = r !== s;
    if (!lc && !rc) continue;
    if (lc && !rc) ops.push(l === undefined ? { op: 'delr', p, why: 'deleted here, unchanged on the server' } : { op: 'up', p, why: s === undefined ? 'new here, unknown to the server' : 'changed here, unchanged on the server' });
    else if (!lc && rc) ops.push(r === undefined ? { op: 'dell', p, why: 'deleted on the server, unchanged here' } : { op: 'down', p, why: s === undefined ? 'new on the server' : 'changed on the server, unchanged here' });
    else if (l === r) ops.push({ op: 'mark', p, why: 'both sides made the same change' });
    else if (l === undefined) ops.push({ op: 'down', p, why: 'deleted here but edited there: an edit beats a delete' });
    else if (r === undefined) ops.push({ op: 'up', p, why: 'edited here but deleted there: an edit beats a delete' });
    else {
      ops.push({ op: 'ren', p, to: CONFLICT_NAME, why: 'both sides changed it differently: keep both' });
      ops.push({ op: 'up', p: CONFLICT_NAME, why: 'upload your version under the new name' });
      ops.push({ op: 'down', p, why: 'take the server’s version under the original name' });
    }
  }
  return ops;
}
const OP_TEXT = { up: 'Upload', down: 'Download', delr: 'Delete on the server', dell: 'Delete on disk', mark: 'Mark synced', ren: 'Rename the local file' };

function trees(root) {
  const scenEl = root.querySelector('#db-t-pick'), host = root.querySelector('#db-t');
  const planEl = root.querySelector('#db-t-plan'), cap = root.querySelector('#db-t-cap');
  const stepB = root.querySelector('#db-t-step'), runB = root.querySelector('#db-t-run'), crashB = root.querySelector('#db-t-crash');
  let R, Sy, Lo, ops, done, timer = 0;
  onLeave(() => clearInterval(timer));
  scenEl.innerHTML = Object.entries(T_SCEN).map(([k, v]) => `<button type="button" class="btn sm" data-t="${k}">${v.label}</button>`).join('');
  const cell = (T, p, cmp) => {
    const v = T[p], s = Sy[p];
    if (!cmp) return `<td class="sy">${v === undefined ? '<span class="dim">–</span>' : esc(v)}</td>`;
    if (v === undefined) return s === undefined ? '<td><span class="dim">–</span></td>' : '<td class="gone">deleted</td>';
    if (s === undefined) return `<td class="new">${esc(v)}<small>new</small></td>`;
    if (v !== s) return `<td class="chg">${esc(v)}<small>changed</small></td>`;
    return `<td>${esc(v)}</td>`;
  };
  const render = () => {
    const paths = [...new Set([...Object.keys(R), ...Object.keys(Sy), ...Object.keys(Lo)])].sort();
    const dirs = new Map();
    for (const p of paths) { const d = p.slice(0, p.lastIndexOf('/')); if (!dirs.has(d)) dirs.set(d, []); dirs.get(d).push(p); }
    let rows = '';
    for (const [d, ps] of [...dirs].sort()) {
      rows += `<tr class="dir"><th colspan="4" scope="rowgroup">${esc(d)}/</th></tr>` +
        ps.map(p => `<tr><th scope="row">${esc(p.slice(d.length + 1))}</th>${cell(R, p, true)}${cell(Sy, p, false)}${cell(Lo, p, true)}</tr>`).join('');
    }
    host.innerHTML = '<table class="tbl tt"><thead><tr><th scope="col">File</th><th scope="col">Remote<small>server now</small></th>' +
      '<th scope="col" class="sy">Synced<small>last agreed</small></th><th scope="col">Local<small>disk now</small></th></tr></thead>' +
      `<tbody>${rows}</tbody></table>`;
    planEl.innerHTML = ops.length ? ops.map((o, i) => `<li class="${i < done ? 'done' : i === done ? 'next' : ''}"><b>${OP_TEXT[o.op]}</b> <code>${esc(o.p.split('/').pop())}</code>` +
      `${o.to ? ` → <code>${esc(o.to.split('/').pop())}</code>` : ''}<span class="why">${esc(o.why)}</span></li>`).join('')
      : '<li class="done">Nothing to do: all three trees agree.</li>';
    stepB.disabled = runB.disabled = crashB.disabled = done >= ops.length;
  };
  const load = k => {
    clearInterval(timer); timer = 0;
    R = { ...T_BASE }; Sy = { ...T_BASE }; Lo = { ...T_BASE };
    T_SCEN[k].f(R, Lo);
    ops = planTrees(R, Sy, Lo); done = 0;
    for (const b of scenEl.querySelectorAll('[data-t]')) b.setAttribute('aria-pressed', String(b.dataset.t === k));
    cap.innerHTML = T_SCEN[k].cap + ' The planner compares Remote and Local with Synced, path by path, and writes the plan above.';
    render();
  };
  const apply = () => {
    if (done >= ops.length) return false;
    const o = ops[done];
    if (o.op === 'up') { R[o.p] = Lo[o.p]; Sy[o.p] = Lo[o.p]; }
    else if (o.op === 'down') { Lo[o.p] = R[o.p]; Sy[o.p] = R[o.p]; }
    else if (o.op === 'delr') { delete R[o.p]; delete Sy[o.p]; }
    else if (o.op === 'dell') { delete Lo[o.p]; delete Sy[o.p]; }
    else if (o.op === 'mark') { Sy[o.p] = Lo[o.p]; }
    else if (o.op === 'ren') { Lo[o.to] = Lo[o.p]; delete Lo[o.p]; }
    done++;
    cap.innerHTML = done < ops.length
      ? `Done: ${OP_TEXT[o.op].toLowerCase()} <code>${esc((o.to || o.p).split('/').pop())}</code>. Synced moves only for a path an operation has confirmed.`
      : 'Plan complete. All three trees agree again, so the next pass finds nothing to do.';
    render();
    return true;
  };
  stepB.addEventListener('click', () => { clearInterval(timer); timer = 0; apply(); });
  runB.addEventListener('click', () => {
    clearInterval(timer);
    if (!apply()) return;
    timer = setInterval(() => { if (!apply()) { clearInterval(timer); timer = 0; } }, 900);
  });
  // the plan lives only in memory: a crash loses it, and comparing the trees again rebuilds what is left
  const crash = () => {
    clearInterval(timer); timer = 0;
    const was = done, of = ops.length;
    ops = planTrees(R, Sy, Lo); done = 0;
    cap.innerHTML = `Crash after ${was} of ${of} step${of === 1 ? '' : 's'}. The plan lived in memory, so it is gone. On restart the planner compares the three trees again and finds ${ops.length} step${ops.length === 1 ? '' : 's'} left: no log of half-done work is needed.`;
    render();
  };
  crashB.addEventListener('click', crash);
  scenEl.addEventListener('click', e => { const b = e.target.closest('[data-t]'); if (b) load(b.dataset.t); });
  SEL.trees = (k, n = 0, c = false) => { load(k); for (let i = 0; i < n; i++) apply(); if (c) crash(); };
  load('both');
}

/* ============================================================ selectors */
// Each figure registers here the call that puts it in a beat's state.
const SEL = {};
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
  // where the strip's top should land, in a gap from `from` down to `bottom` (8 px of air at each end)
  const land = (from, up) => b - a <= bottom - from ? (up ? from : bottom - (b - a))
    : (c1 - c0 <= bottom - from + 16 ? (from + bottom - (c1 - c0)) / 2 : from) - (c0 - y0);
  // above: scroll up, leaving room for the course bar, which comes back as the page scrolls up;
  // below: scroll down just enough
  let to = a < top ? land(barH + 8, true) : land(top, false);
  // below 980 px the course bar steps aside when the page scrolls down 8 px or more to past 140 px
  // (core.js), and its room joins the gap
  const away = land(8, false);
  if (a >= top && a - away >= 8 && scrollY + a - away > 140 && matchMedia('(max-width: 979px)').matches) to = away;
  window.scrollBy({ top: a - to, behavior: L.reduced() ? 'auto' : 'smooth' });
};

/* ============================================================ the contract */
function contract(root) {
  const card = root.querySelector('#db-ct-card');
  let cur = -1;   // the promise shown; -1 for the plain plan
  const F = fig(root.querySelector('#db-ct'), (s, W, H) => {
    drawPlan(s, W, H, { ...(cur >= 0 ? PROM[cur].o : {}), sub: W >= 640 ? BR_SUB : null, animate: false });
  }, { height: w => w < 640 ? 520 : clamp(w * 0.5, 360, 440),
    label: 'The site plan with the boxes and paths that keep the chosen promise highlighted. Each bubble opens that box’s lesson.' });
  // the card: what keeps the promise, where it stops, what catches a breach and where it is tested;
  // what it holds while is the beat's own words
  const show = () => {
    const p = PROM[cur];
    card.innerHTML = !p ? '' : `<h3><span class="cn">G${cur + 1}</span>${p.name}</h3><p class="ct-line">${p.line}</p>
      <dl class="ct">
        <dt>Kept by</dt><dd><ul class="kept">${p.kept.map(([t, h]) => `<li><a href="#${h}"><span class="pn" aria-label="Lesson ${LN(h)}">${LN(h)}</span>${t}</a></li>`).join('')}</ul></dd>
        <dt>Not promised</dt><dd>${p.not}</dd>
        <dt>Caught by</dt><dd>${p.caught}</dd>
        <dt>Tested in</dt><dd class="chips">${testsOf(cur + 1).map(t => `<a class="chip" href="#dropbox-${t}">${testLabel(t)}</a>`).join('')}</dd>
      </dl>`;
    F.redraw();
  };
  SEL.contract = n => { cur = PROM[n - 1] ? n - 1 : -1; show(); };
  show();
}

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
  const stacked = cw < 200, rh = stacked ? 40 : 28, rg = 4, hh = 34;
  const rows = Math.max(...PL_COLS.map(([c]) => b[c].length));
  const colH = hh + rows * (rh + rg), top = 96, bands = 4 / cols;
  return { cols, gap, cw, stacked, rh, rg, hh, colH, top, H: top + bands * colH + (bands - 1) * 14 + 2 };
}

// Two copies of one figure: Laptop A's save in one lesson, Laptop B catching up in the next. A beat
// sets the crash point and the view; a moment tapped on the timeline opens that crash point's beats.
function plugFig(root, at, first) {
  const host = root.querySelector('#' + at), keyEl = root.querySelector(`#${at}-key`);
  let cur = first, view = 'crash';
  const F = fig(host, (s, W) => {
    const b = plState(cur, view), g = plLayout(W, b);
    let o = '';
    // the timeline: nine moments, Laptop A's half and Laptop B's half
    const x0 = 22, x1 = W - 22, X = i => x0 + (x1 - x0) * i / 8, ty = 44;
    o += S.line(x0, ty, x1, ty, { class: 'ln strong' });
    const mid = (X(5) + X(6)) / 2;
    o += S.line(mid, 6, mid, ty + 14, { class: 'ln dash' });
    o += S.text((X(0) + X(5)) / 2, 16, 'Laptop A saves', { class: 't-s t-dim', 'text-anchor': 'middle' });
    o += S.text((X(6) + X(8)) / 2, 16, W < 560 ? 'B catches up' : 'Laptop B catches up', { class: 't-s t-dim', 'text-anchor': 'middle' });
    // each moment's hit area is a 48 px band reaching halfway to its neighbours (26 px at most), so
    // a tap never lands on the wrong number; on a phone the list of crash points is the large target
    const half = Math.min((x1 - x0) / 16, 26);
    CRASH.forEach((c, i) => {
      const x = X(i), on = i === cur;
      const l = i > 0 ? x - half : Math.max(0, x - 26), r = i < CRASH.length - 1 ? x + half : Math.min(W, x + 26);
      o += `<g class="hit" data-c="${i}">` + S.rect(l, ty - 24, r - l, 48, { fill: 'transparent' }) +
        S.circle(x, ty, 13, { class: 'bx' + (on ? ' on' : ' f') }) +
        S.text(x, ty + 5, String(i + 1), { class: 't-s t-b' + (on ? ' t-hi' : ''), 'text-anchor': 'middle' }) + '</g>';
    });
    const title = `${cur + 1}. ${CRASH[cur].s}`, tw0 = tw(title, 13, false, 600);
    o += S.text(clamp(X(cur), tw0 / 2 + 1, W - tw0 / 2 - 1), ty + 36, title, { class: 't-s t-b t-hi', 'text-anchor': 'middle' });
    // the four machines and what each holds
    PL_COLS.forEach(([c, name, ic], k) => {
      const x = 1 + (k % g.cols) * (g.cw + g.gap), y = g.top + Math.floor(k / g.cols) * (g.colH + 14);
      o += icon[ic](x + 13, y + 13, 22, 'ic');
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
    label: 'A timeline of nine crash points in one save, and the state of Laptop A, the block store, the journal and Laptop B at the chosen point.' });
  const show = () => {
    const used = new Set(), b = plState(cur, view);
    for (const [col] of PL_COLS) for (const [, v] of b[col]) { const m = /[!?+]$/.exec(v); if (m) used.add(m[0]); }
    keyEl.innerHTML = [['+', 'chg', 'changed by recovery'], ['?', 'warn', 'at risk'], ['!', 'bad', 'broken']]
      .filter(([m]) => used.has(m)).map(([, k, t]) => `<span><i class="sw ${k}"></i>${t}</span>`).join('');
    F.redraw();
  };
  host.addEventListener('click', e => { const g = e.target.closest('[data-c]'); if (g) location.hash = '#dropbox-plug-' + (+g.dataset.c + 1); });
  show();
  return (n, v) => { if (CRASH[n - 1]) { cur = n - 1; view = v; show(); } };
}
function plug(root) {
  SEL.plugA = plugFig(root, 'db-pl', 0);
  SEL.plugB = plugFig(root, 'db-cu', 6);
}

/* ============================================================ durability, computed */
const SCHEMES = [['3 copies', 3, 2], ['Reed–Solomon 6 + 3', 9, 3], ['LRC 12 + 2 + 2', 16, 3]];
// Mean time to data loss of one volume, in years. A birth–death chain over how many of its n
// fragments are down at once: each fails at rate λ, each lost one is rebuilt at rate μ, and the
// volume is lost at m + 1. τ_j, the expected time from j losses to j + 1, obeys
// τ_0 = 1 / (nλ) and τ_j = (1 + jμ τ_(j−1)) / ((n − j)λ); the sum of τ_0 … τ_m is the answer.
function mttdl(n, m, afr, hours) {
  const lam = -Math.log(1 - afr), mu = 8766 / hours;
  let t = 1 / (n * lam), sum = t;
  for (let j = 1; j <= m; j++) { t = (1 + j * mu * t) / ((n - j) * lam); sum += t; }
  return sum;
}
const nines1 = (n, m, afr, h) => Math.log10(mttdl(n, m, afr, h));
// Two zones: lost only if the other zone loses the same data within one rebuild, so P = 2 p² (h / year).
const nines2 = (n, m, afr, h) => 2 * nines1(n, m, afr, h) - Math.log10(2) - Math.log10(h / 8766);
const n1 = v => fmt(v, v < 9.95 && Math.abs(v - Math.round(v)) >= 0.05 ? 1 : 0);
const dur = h => h < 23.5 ? `${n1(h)} hour${n1(h) === '1' ? '' : 's'}` : `${n1(h / 24)} day${n1(h / 24) === '1' ? '' : 's'}`;

function durability(root) {
  const segEl = root.querySelector('#db-du-s'), afrIn = root.querySelector('#db-du-afr'), repIn = root.querySelector('#db-du-rep');
  const out = root.querySelector('#db-du-out'), tbl = root.querySelector('#db-du-tbl'), host = root.querySelector('#db-du');
  let sc = 1, hov = null, held = null;   // hov: the crosshair, as a fraction of the chart's width
  const hoursOf = v => 720 ** (v / 100);   // the slider runs from 1 hour to 30 days on a log scale
  const F = fig(host, (s, W, H) => {
    const [, n, m] = SCHEMES[sc], afr = +afrIn.value / 100, hNow = hoursOf(+repIn.value);
    const wide = W >= 560;
    const x0 = 34, x1 = W - (wide ? 118 : 14), pt = 30, pb = 30;
    const X = h => x0 + (x1 - x0) * Math.log(h) / Math.log(720);
    const Hx = x => Math.exp(clamp((x - x0) / (x1 - x0), 0, 1) * Math.log(720));
    const f1 = h => nines1(n, m, afr, h), f2 = h => nines2(n, m, afr, h);
    const top = Math.max(30, Math.ceil(f2(1) / 10) * 10);
    const Y = v => pt + (H - pt - pb) * (1 - clamp(v, 0, top) / top);
    let o = S.text(0, 11, 'nines', { class: 't-s t-dim' });
    for (let v = 0; v <= top; v += 10) {
      o += S.line(x0, Y(v), x1, Y(v), { class: 'grid' });
      o += S.text(x0 - 8, Y(v) + 4, String(v), { class: 't-s t-dim', 'text-anchor': 'end' });
    }
    const TK = wide ? [[1, '1 h'], [6, '6 h'], [24, '1 day'], [168, '1 week'], [720, '30 days']] : [[1, '1 h'], [6, '6 h'], [24, '1 day'], [720, '30 days']];
    o += S.line(x0, H - pb, x1, H - pb, { class: 'ln strong' });
    for (const [h, t] of TK) {
      o += S.line(X(h), H - pb, X(h), H - pb + 5, { class: 'ln strong' });
      o += S.text(X(h), H - pb + 20, t, { class: 't-s t-dim', 'text-anchor': h === 1 ? 'start' : h === 720 ? 'end' : 'middle' });
    }
    const THR = [[12, 'claimed: 12'], [27, 'modelled: 27']].filter(([v]) => v < top);
    for (const [v] of THR) o += S.line(x0, Y(v), x1, Y(v), { class: 'thr' });
    const pts = f => { const a = []; for (let k = 0; k <= 72; k++) { const h = 720 ** (k / 72); a.push([X(h), Y(f(h))]); } return a; };
    o += S.poly(pts(f1), { class: 's1' }) + S.poly(pts(f2), { class: 's2' });
    if (wide) {   // direct labels in the right margin, pushed apart so they never overlap
      const labs = [{ v: f1(720), t: 'one zone', k: 's1' }, { v: f2(720), t: 'two zones', k: 's2' }, ...THR.map(([v, t]) => ({ v, t, k: 'thr' }))]
        .map(l => ({ ...l, y: Y(l.v) })).sort((a, b) => a.y - b.y);
      for (let i = 1; i < labs.length; i++) labs[i].y = Math.max(labs[i].y, labs[i - 1].y + 17);
      const over = labs[labs.length - 1].y - (H - pb - 4);
      if (over > 0) for (const l of labs) l.y -= over;
      for (const l of labs) {
        o += S.line(x1 + 6, l.y, x1 + 18, l.y, { class: l.k });
        o += S.text(x1 + 23, l.y + 4.5, l.t, { class: 't-s' + (l.k === 'thr' ? ' t-dim' : '') });
      }
    }
    // the rebuild time set below: a dot on each line, with its value
    const cx = X(hNow);
    o += S.line(cx, pt, cx, H - pb, { class: 'ln dash' });
    for (const [f, d] of [[f1, 'd1'], [f2, 'd2']]) {
      const v = f(hNow), y = Y(v), t = fmt(v, 1), w = tw(t, 13, false, 600);
      const right = cx + 12 + w < x1;
      o += S.text(right ? cx + 10 : cx - 10, y - 9, t, { class: 't-s t-b halo', 'text-anchor': right ? 'start' : 'end' });
      o += S.circle(cx, y, 5, { class: 'dot ' + d });
    }
    if (hov !== null) {   // crosshair and tooltip
      const hx = clamp(hov * W, x0, x1), h = Hx(hx), v1 = f1(h), v2 = f2(h);
      o += S.line(hx, pt, hx, H - pb, { class: 'xhair' });
      o += S.circle(hx, Y(v1), 4, { class: 'dot d1' }) + S.circle(hx, Y(v2), 4, { class: 'dot d2' });
      const L3 = [`Rebuild in ${dur(h)}`, `one zone: ${fmt(v1, 1)} nines`, `two zones: ${fmt(v2, 1)} nines`];
      const bw = Math.max(tw(L3[0], 13, false, 600), tw(L3[1], 13), tw(L3[2], 13)) + 42, bh = 66;
      const bx = clamp(hx + 14 + bw < W ? hx + 14 : hx - 14 - bw, x0 + 4, W - bw - 2), by = pt + 2;
      o += S.rect(bx, by, bw, bh, { rx: 6, class: 'tip' });
      o += S.text(bx + 12, by + 19, L3[0], { class: 't-s t-b' });
      o += S.line(bx + 12, by + 36, bx + 26, by + 36, { class: 's1' }) + S.text(bx + 32, by + 40.5, L3[1], { class: 't-s' });
      o += S.line(bx + 12, by + 54, bx + 26, by + 54, { class: 's2' }) + S.text(bx + 32, by + 58.5, L3[2], { class: 't-s' });
    }
    s.innerHTML = o;
  }, { height: w => w < 560 ? 290 : 330,
    label: 'Chart of nines of durability against the time to rebuild a lost fragment, for one zone and for two zones, with Dropbox’s claimed 12 and modelled 27 nines marked.' });
  // A mouse shows the readout while it hovers. A finger cannot hover: a tap or a sideways drag puts the
  // readout under it, and it stays when the finger lifts. An up-and-down swipe scrolls the page
  // (touch-action: pan-y); the browser then cancels the pointer, and the readout goes back where it was.
  const move = e => { const r = host.getBoundingClientRect(); hov = (e.clientX - r.left) / r.width; F.redraw(); };
  host.addEventListener('pointerdown', e => { held = hov; move(e); });
  host.addEventListener('pointermove', move);
  host.addEventListener('pointercancel', () => { hov = held; F.redraw(); });
  host.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') { hov = null; F.redraw(); } });
  root.querySelector('#db-du-key').innerHTML = '<span><i class="sw s1"></i>One zone</span><span><i class="sw s2"></i>Two zones</span>' +
    '<span><i class="sw thr"></i>Dropbox’s public claim, 12 nines, and its own model, about 27</span>';
  const update = () => {
    const [, n, m] = SCHEMES[sc], afr = +afrIn.value / 100, h = hoursOf(+repIn.value);
    root.querySelector('#db-du-afr-v').textContent = `${n1(afr * 100)}%`;
    root.querySelector('#db-du-rep-v').textContent = dur(h);
    const a = nines1(n, m, afr, h), b = nines2(n, m, afr, h);
    const gain = mttdl(n + 1, m + 1, afr, h) / mttdl(n, m, afr, h);
    const every = 10 ** a / 1e9;   // years between losses among a billion 1 GB volumes, about an exabyte
    out.innerHTML = [
      ['One zone', `${fmt(a, 1)} nines`, 'that a volume survives the year'],
      ['Two zones', `${fmt(b, 1)} nines`, 'both must lose it within one rebuild'],
      ['One more parity fragment', `×${short(gain)}`, 'time to loss, roughly μ/λ'],
      ['An exabyte in one zone', every >= 1 ? `1 per ${short(every)} yr` : `${short(1 / every)} a year`, 'volumes lost, at 1 GB each'],
    ].map(([k, v, t], i) => `<div><div class="k">${k}</div><div class="v${i === 3 && every < 100 ? ' red' : ''}">${v}</div><div class="n">${t}</div></div>`).join('');
    const rows = [[1, '1 hour'], [6, '6 hours'], [24, '1 day'], [168, '1 week'], [720, '30 days']];
    tbl.innerHTML = `<caption>Nines, one zone / two zones, with ${n1(afr * 100)}% of disks failing a year</caption>` +
      `<thead><tr><th scope="col">Rebuild</th>${SCHEMES.map(x => `<th scope="col" class="num">${x[0]}</th>`).join('')}</tr></thead><tbody>` +
      rows.map(([hh, t]) => `<tr><th scope="row">${t}</th>${SCHEMES.map(([, nn, mm]) =>
        `<td class="num">${fmt(nines1(nn, mm, afr, hh), 1)} / ${fmt(nines2(nn, mm, afr, hh), 1)}</td>`).join('')}</tr>`).join('') + '</tbody>';
    F.redraw();
  };
  segEl.innerHTML = SCHEMES.map((x, i) => `<button type="button" class="btn sm" data-s="${i}" aria-pressed="${i === sc}">${x[0]}</button>`).join('');
  segEl.addEventListener('click', e => {
    const b = e.target.closest('[data-s]');
    if (!b) return;
    sc = +b.dataset.s;
    for (const x of segEl.querySelectorAll('[data-s]')) x.setAttribute('aria-pressed', String(x === b));
    update();
  });
  afrIn.addEventListener('input', update);
  repIn.addEventListener('input', update);
  SEL.du = (i, afr, rep) => {
    sc = i; afrIn.value = afr; repIn.value = rep; hov = null;
    for (const x of segEl.querySelectorAll('[data-s]')) x.setAttribute('aria-pressed', String(+x.dataset.s === i));
    update();
  };
  update();
}

/* ============================================================ failure domains */
function racks(root) {
  const seg = root.querySelector('#db-rk-s'), cutB = root.querySelector('#db-rk-cut'), cap = root.querySelector('#db-rk-cap');
  const FR = ['D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'P1', 'P2', 'P3'];
  let mode = 'spread', cut = false;
  const place = i => mode === 'spread' ? [i, 1] : [Math.floor(i / 3), i % 3];   // [rack, slot]
  const left = () => FR.filter((_, i) => !(cut && place(i)[0] === 1)).length;
  const sh = 22, sg = 6, y0 = 30, rh = 10 + 3 * sh + 2 * sg;
  const F = fig(root.querySelector('#db-rk'), (s, W) => {
    const g = W < 480 ? 5 : 10, rw = (W - 2 - 8 * g) / 9, n = left();
    let o = S.text(1, 16, W < 640 ? 'Any 6 of 9 rebuild it' : 'One volume, Reed–Solomon 6 + 3: any 6 of its 9 fragments rebuild it', { class: 't-s t-dim' });
    o += S.text(W - 1, 16, `${n} of 9 left, ${n - 6} spare`, { class: 't-s t-b' + (n - 6 < 1 ? ' t-hi' : ''), 'text-anchor': 'end' });
    for (let r = 0; r < 9; r++) {
      const x = 1 + r * (rw + g), dead = cut && r === 1;
      o += S.rect(x, y0, rw, rh, { rx: 3, class: 'bx' + (dead ? ' off' : '') });
      if (dead) o += S.line(x + 3, y0 + 3, x + rw - 3, y0 + rh - 3, { class: 'cross' }) + S.line(x + rw - 3, y0 + 3, x + 3, y0 + rh - 3, { class: 'cross' });
      for (let k = 0; k < 3; k++) {
        const sy = y0 + 5 + k * (sh + sg);
        const i = FR.findIndex((_, j) => { const p = place(j); return p[0] === r && p[1] === k; });
        if (i < 0) { o += S.rect(x + 3, sy, rw - 6, sh, { rx: 2, class: 'bx thin' }); continue; }
        o += S.rect(x + 3, sy, rw - 6, sh, { rx: 2, class: 'bx ' + (dead ? 'on' : 'f') });
        o += S.text(x + rw / 2, sy + 15.5, FR[i], { class: 't-m' + (dead ? ' t-hi t-b' : ''), 'text-anchor': 'middle' });
      }
      o += S.text(x + rw / 2, y0 + rh + 18, rw >= 56 ? `rack ${r + 1}` : String(r + 1), { class: 't-s' + (dead ? ' t-hi t-b' : ' t-dim'), 'text-anchor': 'middle' });
    }
    s.innerHTML = o;
  }, { height: () => y0 + rh + 26, label: 'Nine racks holding the nine fragments of one volume, either one per rack or three per rack, with rack 2 able to lose power.' });
  const show = () => {
    for (const x of seg.querySelectorAll('[data-p]')) x.setAttribute('aria-pressed', String(x.dataset.p === mode));
    cutB.textContent = cut ? 'Restore rack 2' : 'Cut power to rack 2';
    cap.innerHTML = !cut
      ? (mode === 'spread'
        ? 'Each of the nine racks holds one fragment of this volume: six of data (D) and three of parity (P). The other slots hold other volumes.'
        : 'The same nine fragments, packed three to a rack. On paper the volume still survives any three failures.')
      : (mode === 'spread'
        ? '<b>8 of 9 fragments left.</b> The volume can lose two more while repair rebuilds D2 on a rack it does not use yet.'
        : '<b>6 of 9 fragments left.</b> Still readable, but one more failure anywhere loses the volume: one rack took all of its spare redundancy.');
    F.redraw();
  };
  seg.addEventListener('click', e => { const b = e.target.closest('[data-p]'); if (b) { mode = b.dataset.p; show(); } });
  cutB.addEventListener('click', () => { cut = !cut; show(); });
  SEL.rk = (m, c) => { mode = m; cut = c; show(); };
  show();
}

/* ============================================================ checkers */
const CK_X = ['put', '1 min', '1 hour', '1 day', '1 week', 'months', 'delete', 'wiped'];
const CK_LANES = [['Storage Watcher', 'reads new blocks back'], ['Disk Scrubber', 're-reads every disk'],
  ['Metadata Scanner', 'index matches disks?'], ['Cross-zone Verifier', 'in both zones?'], ['Referee, Inspector', 'check each delete']];
function checkers(root) {
  const lhOf = W => W < 640 ? 54 : 44;
  fig(root.querySelector('#db-ck'), (s, W) => {
    const narrow = W < 640, lh = lhOf(W);
    // on a phone the trash stretch gets more room, so its two labels never touch
    const POS = narrow ? [0, 0.12, 0.24, 0.36, 0.48, 0.6, 0.7, 1] : [0, 1, 2, 3, 4, 5, 6, 7].map(k => k / 7);
    const x0 = narrow ? 6 : 176, x1 = W - 6, X = i => x0 + (x1 - x0) * POS[i];
    const diamond = (x, y) => S.polygon([[x, y - 7], [x + 7, y], [x, y + 7], [x - 7, y]], { class: 'mk' });
    let o = S.rect(X(0), 6, X(6) - X(0) - 2, 22, { rx: 3, class: 'bx f' });
    o += S.text(X(0) + 8, 21.5, 'h3 stored and in use', { class: 't-s' });
    o += S.rect(X(6) + 2, 6, X(7) - X(6) - 2, 22, { rx: 3, class: 'bx warn' });
    o += S.text((X(6) + X(7)) / 2 + 1, 21.5, 'trash', { class: 't-s', 'text-anchor': 'middle' });
    const top = 40;
    CK_LANES.forEach(([name, what], i) => {
      const y = top + i * lh + (narrow ? 34 : 22);
      if (narrow) {
        o += S.text(x0, y - 15, name, { class: 't-s t-b' });
        o += S.text(x0 + tw(name, 13, false, 600) + 8, y - 15, what, { class: 't-s t-dim' });
      } else {   // 17 px apart, so the two lines' text boxes clear each other at any width
        o += S.text(x0 - 16, y - 4, name, { class: 't-s t-b', 'text-anchor': 'end' });
        o += S.text(x0 - 16, y + 13, what, { class: 't-s t-dim', 'text-anchor': 'end' });
      }
      const a = i === 4 ? X(6) : X(0), b = i === 4 ? X(7) : X(6);
      o += S.line(a, y, b, y, { class: 'ln' });
      if (i === 0) for (let k = 1; k <= 4; k++) o += diamond(X(k), y);
      if (i === 1) {
        const p = (b - a) / 9, pts = [];
        for (let k = 0; k < 9; k++) pts.push([a + k * p, y + 7], [a + (k + 1) * p - 0.5, y - 7]);
        pts.push([b, y + 7]);
        o += S.poly(pts, { class: 'ln strong' });
      }
      if (i === 2 || i === 3) {
        const p = (b - a) / 12;
        for (let k = 0; k < 12; k++) { const x = a + (k + (i === 3 ? 0.75 : 0.25)) * p; o += S.line(x, y - 7, x, y + 7, { class: 'ln strong' }); }
      }
      if (i === 4) for (const f of [1 / 3, 2 / 3]) o += diamond(a + (b - a) * f, y);
    });
    const ay = top + 5 * lh + 6;
    const lab = narrow ? [0, 2, 4, 6, 7] : [0, 1, 2, 3, 4, 5, 6, 7];
    o += S.line(X(0), ay, X(7), ay, { class: 'ln' });
    for (let k = 0; k < 8; k++) o += S.line(X(k), ay - 4, X(k), ay + 3, { class: 'ln strong' });
    for (const k of lab) o += S.text(X(k), ay + 19, CK_X[k], { class: 't-s t-dim', 'text-anchor': k === 0 ? 'start' : k === 7 ? 'end' : 'middle' });
    s.innerHTML = o;
  }, { height: w => 40 + 5 * lhOf(w) + 32,
    label: 'One block’s life from put to wipe, with the checkers that read it: the Storage Watcher after a minute, an hour, a day and a week; the disk scrubber continuously; the metadata scanner and cross-zone verifier periodically; and two checks on every delete before the wipe.' });
}

/* ============================================================ break a part */
function breakIt(root) {
  const capEl = root.querySelector('#db-br-cap');
  let cur = FAILS[0];
  const F = fig(root.querySelector('#db-br'), (s, W, H) => {
    drawPlan(s, W, H, { ...cur.o, sub: W >= 640 ? BR_SUB : null, noBubbles: true, animate: false });
  }, { height: w => w < 640 ? 520 : clamp(w * 0.5, 360, 440), label: 'The site plan with the chosen failure crossed out and the path that recovers from it highlighted.' });
  const show = () => {
    capEl.innerHTML = `<p class="meta"><b>Noticed by:</b> ${cur.d}</p><p class="keeps"><span class="dim">Keeps</span>${cur.k.map(gchip).join('')}</p>`;
    F.redraw();
  };
  SEL.brk = id => { const f = FAILS.find(x => x.id === id); if (f) { cur = f; show(); } };
  show();
}

/* ============================================================ parts bin */
const INV = {
  'content-addressing': 'Name bytes by their hash. The same bytes get the same name, a name cannot lie, and storing something twice is a no-op.',
  chunking: 'Cut where the content says so, and an insertion only disturbs the blocks around it.',
  'crash-ordering': 'Write the data, then the pointer to it, so a crash leaves garbage, never a pointer to nothing. Collect the garbage in two steps a day apart, so a late pointer always wins.',
  idempotency: 'Give every request an id and remember the answer. A retry after a lost reply gets the first answer, not a second effect.',
  journal: 'Number every change and let each reader keep its own position. Catching up is one range scan.',
  push: 'Hold a request open and answer when something changes. The answer is only a hint, so every wait ends in a check against the journal.',
  'blob-packing': 'Pack small objects into big append-only files with an index. Replicate, move and repair the big files.',
  'erasure-coding': 'k + m fragments survive any m losses for (k + m) / k the space. Durability is parity times repair speed, across independent failure domains.',
  verification: 'Re-read what was written, with checkers that do not share the writer’s code. Redundancy survives hardware; only checking catches bugs.',
  'three-way-merge': 'Keep the last agreed state. Comparing each side with it says who changed what, and after a crash, what is left to do.',
};
function cards(root) {
  const me = Book.toc.find(c => c.id === 'dropbox');
  const name = id => (Book.blocks.find(b => b[0] === id) || [id, '', id])[2];
  root.querySelector('#db-cards').innerHTML = me.opens.map(id => {
    const later = Book.laterChips(id, 'dropbox');
    return `<div class="card"><h3><a href="#${me.at[id]}">${esc(name(id))}</a></h3><p>${esc(INV[id] || '')}</p>` +
      `<p class="later">${later ? 'Comes back in ' + later : 'Specific to sync clients, for now'}</p></div>`;
  }).join('');
}

/* ============================================================ the beats */
// Every lesson's beats, in reading order. A beat names the stage item it shows, its words, and the
// call that puts the item's figure in the state the words describe.
const pressIn = (root, sel) => { const b = root.querySelector(sel); if (b && b.getAttribute('aria-pressed') !== 'true') b.click(); };
const stepTo = (root, id, i) => { const st = root.querySelector('#' + id)._st; if (st) st.go(i < 0 ? st.steps.length + i : i); };
// a stepped figure: press its scenario, then go to the step (counted from the end when negative)
const seqTo = (root, at, scen, i) => () => { pressIn(root, `#${at}-scen [data-s="${scen}"]`); stepTo(root, at + '-steps', i); };
const seqBeats = (root, it, at, rows, scen, first = {}, text = r => r[3]) =>
  rows.map((r, i) => ({ it, text: text(r), go: seqTo(root, at, scen, i), ...(i ? {} : first) }));
const sel = (k, ...a) => () => SEL[k](...a);
// the last beat of a system: what the next one opens, and which of this system's blocks it builds on
const nextBeat = sys => {
  const k = Book.toc.findIndex(c => c.id === sys), me = Book.toc[k], nx = Book.toc[k + 1];
  if (!nx) return [];
  const back = nx.reuses.filter(id => me.opens.includes(id)).map(id => Book.blockName(id).toLowerCase());
  const list = back.length > 1 ? back.slice(0, -1).join(', ') + ' and ' + back[back.length - 1] : back[0];
  return [{ it: 'next', text: `Next is system ${nx.n}, ${esc(nx.name)}.` + (back.length
    ? ` It opens ${nx.opens.length} new building blocks and builds on ${back.length === 1 ? 'one' : back.length} from this system: ${esc(list)}.`
    : ` It opens ${nx.opens.length} new building blocks.`) }];
};

function lessonBeats(root) {
  const B = (id, list) => L.beats(root.querySelector('#' + id), list);

  B('dropbox-plan', [
    { it: 'intro' },
    ...PLAN_STEPS.map((p, i) => ({ it: 'plan', text: p.cap, go: () => stepTo(root, 'db-plan-steps', i), ...(i ? {} : { kick: 'One save, from Laptop A to Laptop B' }) })),
    { it: 'recap' },
  ]);

  B('dropbox-contract', [
    { it: 'intro' },
    ...PROM.flatMap((p, i) => [
      { it: 'ct', id: `dropbox-contract-g${i + 1}`, kick: `G${i + 1} · ${p.name}`, text: p.line, go: sel('contract', i + 1) },
      { it: 'card', kick: `G${i + 1} · Holds while`, text: p.holds, go: sel('contract', i + 1) },
    ]),
    { it: 'ct', kind: 'rule', go: sel('contract', 0),
      text: '<b>A promise is only as good as its assumptions.</b> Write down what keeps it, what it holds under and where it stops, then test each one by breaking things, as the last lessons do.' },
    { it: 'recap' },
  ]);

  B('dropbox-numbers', [
    { it: 'intro' },
    { it: 'num', kick: '1 · Bytes', go: sel('num', 'big', 0),
      text: 'A Dropbox-sized service: 700 million users with 4 GB each. After dedup, with parity and a second zone, that is about 6.3 EB of raw disk: some 126 storage cells of 50 PB, Dropbox’s own cell size.' },
    { it: 'num', go: sel('num', 'big', 1),
      text: 'Upload traffic is modest by comparison, because a save sends only its changed blocks. Three saves a day of 1.5 MB each, at three times the average rate, come to about 875 Gbit/s at peak.' },
    { it: 'num', kick: '2 · Commits', go: sel('num', 'big', 2),
      text: 'Every save is one small transaction. Even 700 million users make only about 73,000 commits a second at peak: 25 shards at 3,000 each. The hard part is ordering them, not their number.' },
    { it: 'num', kick: '3 · Idle connections', go: sel('num', 'big', 3),
      text: 'Every online device holds one request open, silent nearly all the time: 134 million of them, on 269 servers of 500,000 each. These servers spend memory on connections, and almost no CPU.' },
    { it: 'num', kick: '4 · A side project', go: sel('num', 'side', -1),
      text: 'The same sums for 2,000 users: about 9 TB of disk, one commit every three seconds, 900 open connections. One machine of each kind is plenty.' },
    { it: 'num', kind: 'rule', go: sel('num', 'big', -1),
      text: '<b>Size each tier by its own number.</b> A notification fleet sized by request rate would be far too small; a metadata fleet sized by bytes would be far too big.' },
    { it: 'num', kind: 'try', go: sel('num', 'big', -1),
      text: 'Drag the inputs, or pick a preset. Doubling the devices per user doubles the notification fleet and leaves the other two alone.' },
    { it: 'recap' },
  ]);

  B('dropbox-blocks', [
    { it: 'intro' },
    { it: 'hash', kick: '1 · Cut, hash, and hash again', go: sel('hash', 'blocks'),
      text: 'The client cuts <code>report.pdf</code> into blocks of 4,194,304 bytes, 4 MB. This 9.7 MB file makes two full blocks and a short last one.' },
    { it: 'hash', go: sel('hash', 'hashes'),
      text: 'Each block is named by the SHA-256 hash of its bytes: 32 bytes, whatever the block’s size. The same bytes get the same name on every device.' },
    { it: 'hash', go: sel('hash', 'root'),
      text: 'The three hashes, joined end to end, are hashed again into the file’s content hash. Dropbox’s public API defines it exactly this way, so a client can check a file against the server without downloading it.' },
    { it: 'hash', kick: '2 · What a name buys', go: sel('hash', 'hashes'),
      text: '<b>The commit carries the list, not the file.</b> <code>/report.pdf = [h1, h2, h3]</code> is a few hundred bytes, whatever the file’s size.' },
    { it: 'hash', go: sel('hash', 'hashes'),
      text: '<b>Dedup is a set lookup.</b> Before uploading, the client asks which hashes the server lacks. A second copy of a block, in any file, takes no more space.' },
    { it: 'hash', go: sel('hash', 'blocks'),
      text: '<b>Integrity is checked end to end.</b> The block service rehashes every block it receives, and the receiving device hashes each block again: one check that covers every disk, wire and program in between.' },
    { it: 'hash', go: sel('hash', 'hashes'),
      text: '<b>Could two blocks share a name?</b> The odds that any two blocks Dropbox will ever store share a SHA-256 are below 10⁻⁴⁰, far below the odds of a disk error. That is why a hash can stand in for the bytes.' },
    { it: 'hash', kind: 'rule', go: sel('hash', 'hashes'),
      text: '<b>Name bytes by their hash, and check the hash at every hop.</b> A name taken from the content cannot point at the wrong bytes, and two copies of the same bytes are visibly one block.' },
    { it: 'chunk', kick: '3 · Where to cut', go: sel('chunk', 'reset'),
      text: 'The same text, cut two ways: every 48 characters, and wherever a rolling hash of the last 32 characters says so, about every 50. Blue blocks are ones the server already has; new ones turn carmine.' },
    { it: 'chunk', go: sel('chunk', 'insert'),
      text: 'Insert one word near the start. Every fixed boundary after it shifts by six characters, so all 11 fixed blocks get new hashes: a full re-upload. The content-defined cuts send 2 of 11.' },
    { it: 'chunk', kind: 'rule', go: sel('chunk', 'insert'),
      text: '<b>Cut where the content says so.</b> The cut looks only at a short window of bytes behind it, so once the window has slid past an insertion, cuts land exactly where they did before.' },
    { it: 'chunk', go: sel('chunk', 'letter'),
      text: 'Change one letter instead. Nothing shifts, so both ways re-send only the block that holds it. Fixed blocks are fine for edits that overwrite bytes in place.' },
    { it: 'chunk', kind: 'try', go: sel('chunk', 'reset'),
      text: 'Edit the text yourself, or use the buttons, and watch which blocks turn carmine.' },
    { it: 'spec', text: 'The whole algorithm. Each byte shifts the hash one bit, so a byte’s effect is gone 64 bytes later. A cut lands where the hash’s low bits are all zero, between a minimum and a maximum block size.' },
    { it: 'sizes', kick: '4 · How big a block',
      text: 'Smaller blocks find more duplicates but multiply metadata: every block is one hash in the file’s list and one row in the block index. Here is a 1 GB file at three block sizes.' },
    { it: 'sizes', text: 'Dropbox uses fixed 4 MB blocks, since its content hash depends on them. Backup tools such as restic and borg cut by content, an idea from LBFS in 2001.' },
    { it: 'recap' },
  ]);

  B('dropbox-commit', [
    { it: 'intro' },
    ...seqBeats(root, 'seq', 'db-seq', SEQ.edit, 'edit', { kick: '1 · One save, message by message' }),
    { it: 'seq', kind: 'rule', go: seqTo(root, 'db-seq', 'edit', -1),
      text: '<b>Blocks first, names second.</b> A journal entry may only point at blocks that are already stored, so no device is ever told about a name whose bytes do not exist.' },
    ...seqBeats(root, 'seq', 'db-seq', SEQ.dup, 'dup', { kick: '2 · A copy you already own' }),
    { it: 'seq', kind: 'rule', go: seqTo(root, 'db-seq', 'dup', -1),
      text: '<b>Never let a hash alone prove you own the data.</b> Anyone who learned a hash could then claim the file, as the 2011 Dropship tool did. Skip uploads only for blocks your own folders already use.' },
    { it: 'recap' },
  ]);

  B('dropbox-collector', [
    { it: 'intro' },
    ...seqBeats(root, 'gc', 'db-gc', GC_SEQ.mark, 'mark', { kick: '1 · The collector marks first' }),
    { it: 'gc', kick: '2 · The commit checks first', go: seqTo(root, 'db-gc', 'check', -1),
      text: 'The other order: the commit’s check passes, then the collector marks <code>h3</code>. The commit lands within a minute of its check, so the recheck a day later finds entry 1042 and clears the mark.' },
    ...seqBeats(root, 'gc', 'db-gc', GC_SEQ.once, 'once', { kick: '3 · And if it deleted in one step?' }),
    { it: 'gc', kind: 'rule', go: seqTo(root, 'db-gc', 'once', -1),
      text: '<b>Delete in two steps, a day apart.</b> Mark, wait, check the journals, then delete. A commit treats a marked block as missing, so a commit and the collector cannot both win.' },
    { it: 'recap' },
  ]);

  B('dropbox-journal', [
    { it: 'intro' },
    { it: 'j', kick: '1 · Cursors', go: sel('journal'),
      text: 'The journal of namespace 7: one entry per change, numbered in order. A device’s cursor is the last entry it has applied: Laptop A is at the head, 1045; Laptop B at 1041; the phone, asleep for a week, at 1035.' },
    { it: 'j', go: sel('journal', 'save'),
      text: 'Laptop A saves <code>plan.txt</code>. Its commit appends entry 1046, and Laptop A’s cursor moves with it. Nobody else knows yet.' },
    { it: 'j', go: sel('journal', 'save', 'b'),
      text: 'Laptop B catches up in one range scan: every entry after 1041, in order, a page at a time. Five entries collapse to four files, because only a file’s last entry matters.' },
    { it: 'j', kind: 'rule', go: sel('journal', 'save', 'b'),
      text: '<b>Apply, then save the cursor.</b> A crash in between replays an entry, so applying one twice must change nothing. Saved first, a crash would skip the entry forever.' },
    { it: 'j', kick: '2 · A new device, an old cursor', go: sel('journal', 'save', 'b', 'p'),
      text: 'The phone wakes and reads everything after 1035: eleven entries, which collapse to six files, one of them a deletion.' },
    { it: 'j', go: sel('journal', 'save', 'b', 'p'),
      text: '<b>Cursors expire.</b> The journal drops entries that later ones replace, which is harmless. Dropping an old deletion record is not: a cursor from before it gets a <code>reset</code> error, and the device lists and merges again.' },
    { it: 'j', go: sel('journal', 'save', 't'),
      text: 'A new tablet does not replay history. It lists the current state, then starts its cursor at the head. The listing and the cursor come from one snapshot, so no change can fall between them.' },
    { it: 'j', kind: 'try', go: sel('journal'),
      text: 'Run the calls yourself, in any order, and watch the cursors move.' },
    { it: 'j', kick: '3 · One namespace, one shard', go: sel('journal', 'save'),
      text: 'A namespace lives on one shard with one counter, so a commit is a single-shard transaction and its entries are totally ordered. Across namespaces there is no order at all.' },
    { it: 'j', go: sel('journal', 'save'),
      text: '<b>No “ok” until a replica has it.</b> With no replica to confirm, the shard refuses commits rather than acknowledge one only it holds. On failover the old primary is fenced off and the replica furthest ahead takes over.' },
    { it: 'j', kick: 'The catch', go: sel('journal', 'save'),
      text: 'One counter means one machine. One huge shared folder is one hot shard: every member’s commits queue on the same counter.' },
    { it: 'ns', kick: '4 · Sharing without copying',
      text: 'A shared folder is its own namespace with its own journal, mounted at a path inside each member’s tree. One commit to namespace 9 shows up in both Alice’s and Bob’s trees.' },
    { it: 'ns', text: 'A cursor holds a position for every namespace its device can see. Alice has read entry 311; Bob’s cursor for namespace 9, still at 310, says his next catch-up returns it.' },
    { it: 'spec', text: 'The journal and the commit in full. Inside <code>commit</code> the order is the lesson: blocks first, then the request id, then the revision check, then the append, all in one transaction.' },
    { it: 'recap' },
  ]);

  B('dropbox-push', [
    { it: 'intro' },
    { it: 'poll', kick: '1 · Polling against long-polling', go: sel('poll', 5),
      text: 'Thirty seconds of one device, and a change that lands at 11.3 s. Polling every 5 s sends 7 requests, six of them for nothing, and still sees the change 3.7 s late.' },
    { it: 'poll', go: sel('poll', 5),
      text: 'Long-poll holds one request open until the change, answers at once, then opens the next: two requests, no delay. Server-sent events and WebSockets keep one stream open the whole time.' },
    { it: 'poll', go: sel('poll', 5),
      text: '<b>Long-poll is plain HTTP,</b> so it passes through every proxy. WebSockets save one reconnect per event, which matters when events are frequent. “Your folder changed” rarely is.' },
    { it: 'poll', kind: 'try', go: sel('poll', 5),
      text: 'Drag the interval. Polling faster finds the change sooner and sends more empty requests; no interval does both.' },
    { it: 'hint', kick: '2 · A hint, not data', go: sel('hint', 'hint'),
      text: 'When namespace 7 moves, the notification server answers Laptop B’s long-poll with “something changed”, and nothing more: no path, no blocks, not even the new entry’s number.' },
    { it: 'hint', go: sel('hint', 'read'),
      text: 'Laptop B reads the journal from its own cursor. So a lost, late or duplicated notification costs at most one long-poll timeout, never a change.' },
    { it: 'hint', go: sel('hint', 'check'),
      text: '<b>Check before you wait.</b> A long-poll that arrives behind the journal head, because the device missed something, is answered at once.' },
    { it: 'hint', go: sel('hint', 'lost'),
      text: '<b>And again before you say no.</b> A long-poll that times out gets a fresh head from the metadata service before the server answers “no changes”, so even a publish lost without trace costs one timeout.' },
    { it: 'hint', go: sel('hint', 'hint'),
      text: 'Dropbox’s public API works this way. <code>list_folder/longpoll</code> waits 30 to 480 seconds, adds up to 90 seconds of random jitter, and may return a <code>backoff</code> telling the client to wait before polling again.' },
    { it: 'hint', kind: 'rule', go: sel('hint', 'read'),
      text: '<b>A notification is a hint; the cursor and the journal are the truth.</b> Every wait ends in a check against the journal, so nothing depends on one message arriving.' },
    { it: 'herd', kick: '3 · The thundering herd', go: sel('herd', 4, 0),
      text: 'One save in a folder shared by 10,000 devices wakes them all in the same instant, and they all call the metadata service within a fifth of a second: 50,000 calls a second.' },
    { it: 'herd', go: sel('herd', 4, 30),
      text: 'Now each device waits a random delay of up to 30 seconds before it fetches. The same 10,000 calls arrive at about 333 a second: a low, flat load instead of a spike.' },
    { it: 'herd', kind: 'try', go: sel('herd', 4, 30),
      text: 'Drag the sliders. More devices raise the spike; a longer delay flattens it, at the price of a slower sync for the last device to fetch.' },
    { it: 'spec', text: 'The whole protocol: the device’s loop, and inside a notification server the two checks, before waiting and before answering “no changes”.' },
    { it: 'recap' },
  ]);

  const st = (scen, i) => seqTo(root, 'db-st', scen, i);
  B('dropbox-store', [
    { it: 'intro' },
    ...WRITE.slice(0, 3).map((w, i) => ({ it: 'st', text: w.cap, go: st('write', i), ...(i ? {} : { kick: '1 · The write path' }) })),
    { it: 'st', go: st('write', 2),
      text: 'A <b>bucket</b> is about 1 GB of blocks: the unit that is copied, moved and repaired. A <b>volume</b> is the set of storage nodes that hold one bucket; the cell’s replication table maps one to the other.' },
    ...WRITE.slice(3).map((w, i) => ({ it: 'st', text: w.cap, go: st('write', i + 3) })),
    { it: 'st', kind: 'rule', go: st('write', 5),
      text: '<b>Write the index row only after the bytes are durable on every node of the volume.</b> Data first, pointer second, as in the journal: a failed put leaves stray copies to clean up, never a pointer to nothing.' },
    ...READ.map((r, i) => ({ it: 'st', text: r.cap, go: st('read', i), ...(i ? {} : { kick: '2 · The read path' }) })),
    { it: 'st', kick: '3 · Copies first, parity later', go: st('write', 3),
      text: 'New data is written as plain copies: fast to write and easy to read. When a volume is almost full it is closed and erasure-coded, which cuts the disk it takes. The coded fragments are written and checked before any copy is deleted.' },
    { it: 'recap' },
  ]);

  B('dropbox-parity', [
    { it: 'intro' },
    { it: 'xor', kick: '1 · XOR: one extra shard', go: sel('xor', [], false),
      text: 'Four data shards, D1 to D4, and one parity shard, P. Each byte of P is the XOR of the bytes in the same position of D1 to D4.' },
    { it: 'xor', go: sel('xor', [1], false),
      text: 'Lose D2. XOR is its own inverse, so the missing shard is just the XOR of the four survivors, byte by byte.' },
    { it: 'xor', go: sel('xor', [1], true),
      text: 'And D2’s exact bytes come back. This is RAID 5: one parity shard survives any one loss, for 1.25 times the space.' },
    { it: 'xor', go: sel('xor', [1, 3], false),
      text: 'Lose a second shard and the one parity equation has two unknowns. Surviving more losses takes more parity, each shard an independent equation.' },
    { it: 'rs', kick: '2 · Reed–Solomon: any m losses', go: sel('rs', []),
      text: 'Reed–Solomon, drawn with ordinary numbers. Three data values fix one parabola; the two parity values are the same parabola at x = 4 and 5.' },
    { it: 'rs', go: sel('rs', [1, 3]),
      text: 'Lose any two of the five points and the other three still pin down the curve, so the lost values can be read off it: two losses survived, for 5/3 the space.' },
    { it: 'rs', go: sel('rs', [0, 1, 3]),
      text: 'Lose three and many curves fit: the data is gone. In general, k data values fix a polynomial of degree k − 1; store it at k + m points, and any k of them rebuild everything.' },
    { it: 'rs', kind: 'try', go: sel('rs', [1, 3]),
      text: 'Lose and restore points yourself. Any three survivors draw the same curve.' },
    { it: 'spec', text: 'Real codes do this arithmetic on bytes, in GF(2⁸): addition is XOR and multiplication uses log tables, so every value stays a byte and nothing rounds. Encoding is a small matrix multiply per byte position.' },
    { it: 'ec', kick: '3 · What it costs', go: sel('ec', 6, 3),
      text: 'Reed–Solomon 6 + 3 survives any three losses for 1.5 times the disk, where three copies survive two for three times. The price is repair: rebuilding one lost fragment reads six others.' },
    { it: 'ec', go: sel('ec', 6, 3),
      text: '<b>Local reconstruction codes</b> add small local parity groups, so most repairs read a few fragments instead of all k. Dropbox uses a Reed–Solomon variant similar to LRC.' },
    { it: 'ec', kind: 'try', go: sel('ec', 6, 3),
      text: 'Drag k and m. More data fragments cut the disk per byte but make every repair read more; more parity survives more losses and costs more disk.' },
    { it: 'ec', kind: 'rule', go: sel('ec', 6, 3),
      text: '<b>Copy hot data, code cold data.</b> Coding is slower to write and much slower to repair, so new data starts as copies and is coded once it has cooled.' },
    { it: 'recap' },
  ]);

  // the rebuild slider runs from 1 hour to 30 days on a log scale: 48 is about a day, 38 about 12 hours
  B('dropbox-proof', [
    { it: 'intro' },
    { it: 'du', kick: '1 · The arithmetic', go: sel('du', 0, 2, 48),
      text: 'Durability is counted in nines: 99.9% is three. Keep three copies, let 2% of disks fail a year and take a day to rebuild a lost copy: a volume survives the year with about ten nines, in one zone.' },
    { it: 'du', go: sel('du', 1, 2, 48),
      text: 'Reed–Solomon 6 + 3 survives three losses instead of two, on half the disk: about 11.8 nines. Each extra fragment of parity multiplies the time to loss by roughly the number of rebuilds that fit into one disk’s life.' },
    { it: 'du', go: sel('du', 1, 2, 38),
      text: 'Halve the rebuild time, to 12 hours, and a volume that survives m losses becomes about 2<sup>m</sup> times safer: eight times, with three parity fragments. That is why repair reads from many disks at once.' },
    { it: 'du', go: sel('du', 1, 2, 48),
      text: 'A second zone squares the odds: both zones must lose the same volume within one rebuild, about 26 nines here. Dropbox’s own model, with worst-case inputs, gives about 27; publicly it claims 12.' },
    { it: 'du', kind: 'try', go: sel('du', 1, 2, 48),
      text: 'Pick a scheme, or drag the failure rate and the rebuild time, and watch both lines move.' },
    { it: 'du', kind: 'rule', go: sel('du', 1, 2, 48),
      text: '<b>This arithmetic holds only while failures are independent and the software is correct.</b> The rest of the lesson defends those two assumptions.' },
    { it: 'rk', kick: '2 · A rack is one failure', go: sel('rk', 'spread', false),
      text: 'Disks in one rack share power and a network switch, so they fail together. Here one volume’s nine fragments, six of data and three of parity, sit one per rack.' },
    { it: 'rk', go: sel('rk', 'spread', true),
      text: 'Cut power to rack 2: eight of nine fragments left. The volume can lose two more while repair rebuilds D2 on a rack it does not use yet.' },
    { it: 'rk', go: sel('rk', 'packed', false),
      text: 'The same nine fragments, packed three to a rack. On paper the volume still survives any three failures.' },
    { it: 'rk', go: sel('rk', 'packed', true),
      text: 'Cut rack 2 again: six of nine left. Still readable, but one more failure anywhere loses the volume. One rack took all of its spare redundancy.' },
    { it: 'rk', kind: 'rule', go: sel('rk', 'spread', true),
      text: '<b>Put each fragment of a volume in a different failure domain.</b> Two zones are the same idea at the scale of buildings.' },
    { it: 'ck', kick: '3 · Checkers',
      text: 'One block’s life, and the checkers that read it back, as Dropbox describes its Pocket Watch system. Each reads real data, so each can catch a bug that wrote the wrong bytes into every copy.' },
    { it: 'quote', text: 'Redundancy survives broken hardware. A bug that writes bad bytes writes them into every copy, and only reading the data back can catch it.' },
    { it: 'ck', text: '<b>Deletes are checked twice.</b> A deleted extent goes to trash first. The Extent Referee checks that the system’s own logs justify the delete; the Trash Inspector checks that the extent holds only blocks that are deleted or safely stored elsewhere.' },
    { it: 'ck', kind: 'rule',
      text: '<b>Check what was written, with checkers independent of the writer.</b> Redundancy survives hardware; only checking catches bugs.' },
    { it: 'recap' },
  ]);

  B('dropbox-trees', [
    { it: 'intro' },
    { it: 't', kick: '1 · Who changed what', go: sel('trees', 'here'),
      text: 'You edited <code>notes.txt</code> on this laptop. Local differs from Synced and Remote does not, so the plan is one upload.' },
    { it: 't', go: sel('trees', 'there'),
      text: 'Someone edited <code>report.pdf</code> on another device. Now Remote differs from Synced and Local does not: download it.' },
    { it: 't', go: sel('trees', 'amb'),
      text: '<b>Without Synced, presence is ambiguous.</b> <code>todo.txt</code> and <code>cat.jpg</code> are both on disk and not on the server. Synced says one is new here and the other was deleted there: upload one, delete the other.' },
    { it: 't', kick: '2 · Conflicts and deletes', go: sel('trees', 'both'),
      text: 'You and a colleague both edited <code>report.pdf</code> offline, differently. Neither edit may win, so the plan keeps both: yours is renamed as a conflicted copy.' },
    { it: 't', go: sel('trees', 'both', 3),
      text: 'Run the plan: rename yours, upload it under the new name, download theirs. All three trees agree again, and nothing was lost.' },
    { it: 't', go: sel('trees', 'del'),
      text: 'You deleted <code>cat.jpg</code> here while someone edited it elsewhere. An edit beats a delete, so the plan downloads the new version.' },
    { it: 't', kick: '3 · A crash in the middle', go: sel('trees', 'both', 1),
      text: 'Back to the conflict. The first step is done: your file is renamed. Synced moves only for a confirmed step, so it still says r41 for <code>report.pdf</code>. Now the power fails.' },
    { it: 't', go: sel('trees', 'both', 1, true),
      text: 'The plan lived in memory, so it is gone. On restart the planner compares the three trees again and finds exactly the two steps left: no log of half-done work is needed.' },
    { it: 't', kind: 'rule', go: sel('trees', 'both', 1, true),
      text: '<b>Advance Synced only after an operation is confirmed:</b> by the server’s “ok” for an upload, by bytes flushed to disk for a download. Then the trees themselves record what is left to do.' },
    { it: 't', go: sel('trees', 'both', 1, true),
      text: '<b>A download is a compare-and-swap too.</b> Just before the rename, the client checks that the file on disk still matches Synced, so an edit you made mid-download becomes a conflict, not a loss.' },
    { it: 't', go: sel('trees', 'both', 1, true),
      text: '<b>Order matters.</b> Create a folder before its files; delete files before their folder. Dropbox tests the rule that no file may exist, even for an instant, without its parent.' },
    { it: 'rules', kick: '4 · The rules',
      text: 'The whole planner is this table, applied path by path: compare Local and Remote with Synced, and the two answers pick the plan.' },
    { it: 't', kind: 'try', go: sel('trees', 'both'),
      text: 'Pick a scenario, then step through its plan, run it, or crash it halfway.' },
    { it: 'recap' },
  ]);

  // each crash point: what is left behind, what recovery does, and the rule, shown broken
  const crashBeats = (set, from, to) => CRASH.slice(from, to).flatMap((c, j) => {
    const n = from + j + 1;
    return [
      { it: 'pl', id: `dropbox-plug-${n}`, kick: `Crash ${n} · ${c.s}`, go: sel(set, n, 'crash'), text: `<b>${c.t}.</b> ${c.left}` },
      { it: 'pl', kick: `Crash ${n} · Recovery`, go: sel(set, n, 'after'), text: c.rec },
      { it: 'pl', kind: 'rule', go: sel(set, n, 'broken'), text: `<b>${c.rule}</b> ${c.broken}` },
      ...(c.also ? [{ it: 'pl', kind: 'rule', go: sel(set, n, c.v.also ? 'also' : 'broken'), text: c.also }] : []),
    ];
  });
  B('dropbox-plug', [{ it: 'intro' }, ...crashBeats('plugA', 0, 6), { it: 'recap' }]);
  B('dropbox-catchup', [{ it: 'intro' }, ...crashBeats('plugB', 6, 9), { it: 'recap' }]);

  B('dropbox-break', [
    { it: 'intro' },
    ...FAILS.map((f, i) => ({ it: 'br', id: `dropbox-break-${f.id}`, kick: `${i + 1} · ${f.t}`, go: sel('brk', f.id),
      text: `<p>${f.w}</p><p class="bp-rl"><b>Rule</b> ${f.r}</p>` })),
    { it: 'recap' },
  ]);

  B('dropbox-summary', [
    { it: 'intro' },
    { it: 'cards', text: 'Each card is one building block, in a sentence you can build from. The line under it names the later systems that use it again.' },
    { it: 'adds', text: 'The real Dropbox adds much that these lessons leave out. None of it changes the rules you have met.' },
    { it: 'src', text: 'Every claim in these lessons comes from one of these sources, or is marked as our reconstruction where it is made.' },
    ...nextBeat('dropbox'),
  ]);
}

Book.register({
  id: 'dropbox', n: 1, title: 'Dropbox moves names, not files',
  sections: SECTIONS,
  parts: PARTS,
  mount(root) {
    root.innerHTML = HTML;
    const run = [sitePlan, contract, numbers, contentHash, chunker, commitSeq, gcRace, journal, namespaces, pollFig, hintFig, herdFig, store,
      xorFig, rsFig, ecTable, durability, racks, checkers, trees, plug, breakIt, cards, lessonBeats];
    for (const f of run) {
      try { f(root); } catch (err) { console.error('figure failed:', f.name, err); }
    }
  },
});
})();
