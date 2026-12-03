/* Sheet 1: Dropbox. Every figure on this sheet is drawn by the code below. */
(() => {
'use strict';
const L = Book.lib;
const { S, esc, fig, stepper, token, bubble, route, icon, tw, fmt, bytes, short, sha256, clamp, rng, head, onLeave } = L;

/* ===================================================================== markup */
const SAMPLE = 'Notes from Tuesday. The upload path hashes every block before it talks to the server, so the server can say which blocks it already has. A save that changes one paragraph should send one or two blocks, not the whole file. We measured a 40 MB slide deck: after a one-word edit near the start, fixed blocks re-sent everything after the edit, while content-defined blocks re-sent a single block. Next week we test photos, which change completely when edited, and logs, which only ever grow at the end.';

const plateHead = (n, id, title, lede, tag) => `
  <header class="plate-h"><span class="bubble" aria-hidden="true"><b>${n}</b><b>1</b></span>
    <div><h2>${title}</h2><p class="lede">${lede}</p>${tag ? `<span class="tag${tag.rec ? ' rec' : ''}">${tag.t}</span>` : ''}</div></header>`;

const HTML = `
<section class="bp band" id="dropbox-plan">
  <div class="wrap shead">
    <h1 class="s-title">Dropbox moves names, not files</h1>
    <p class="s-stand">When you save a file, your laptop cuts it into 4 MB blocks and names each block by its SHA-256 hash. After that, devices mostly trade lists of names through a numbered journal. A block crosses the network only when the other side does not have it yet.</p>
    <dl class="tblock">
      <div><dt>Sheet</dt><dd>1 of 12</dd></div>
      <div><dt>System</dt><dd>Dropbox file sync</dd></div>
      <div><dt>Opens</dt><dd>7 building blocks</dd></div>
      <div><dt>Reuses</dt><dd>None, first sheet</dd></div>
      <div><dt>Plates</dt><dd>Site plan and 10 details</dd></div>
      <div><dt>Reading time</dt><dd>About 40 minutes</dd></div>
    </dl>
    <figure class="s-fig">
      <div id="db-plan"></div>
      <div id="db-plan-steps"></div>
      <figcaption>Site plan. Step through one save from Laptop A to Laptop B, or tap a bubble to open that box. Each bubble names its detail plate, then this sheet.</figcaption>
    </figure>
  </div>
</section>

<section class="plate band" id="dropbox-numbers"><div class="wrap">
  ${plateHead(1, 'numbers', 'Each tier grows along a different axis',
    'Three services sit behind one folder, and each is sized by a different number: the block store by bytes, the metadata service by commits, the notification service by devices waiting for news. Drag the inputs and watch which fleet grows.',
    { t: 'Sample inputs; the 50 PB cell is Dropbox’s own figure', rec: true })}
  <div class="pgrid">
    <div>
      <div class="panel" id="db-num-in"></div>
      <div class="kv" id="db-num-out" style="margin-top:18px"></div>
      <p class="dim" style="font-size:14px;margin-top:14px">Assumed: a quarter of all bytes deduplicate; raw disk is 3× the stored data (erasure-coded, in two zones); peak load is 3× the daily average; one metadata shard takes 3,000 commits a second; one notification server holds 500,000 idle connections.</p>
    </div>
    <aside class="notes">
      <p><b>Bytes size the block store.</b> Exabytes of data mean a hundred or more storage cells. Dropbox describes its cells as holding about 50 PB of raw disk each.</p>
      <p><b>Commits size the metadata service.</b> Every save is one small transaction. Even hundreds of millions of users produce only tens of thousands of commits a second, so the hard part is ordering, not volume.</p>
      <p><b>Idle connections size the notification service.</b> Every online device holds one open request that is silent nearly all the time. These servers spend memory on connections, and almost no CPU.</p>
      <p><span class="rl">Redline.</span> Size each tier by its own number. A notification fleet sized by request rate would be far too small; a metadata fleet sized by bytes would be far too big.</p>
    </aside>
  </div>
</div></section>

<section class="plate band" id="dropbox-blocks"><div class="wrap">
  ${plateHead(2, 'blocks', 'A file is a list of block hashes',
    'Name every block by the SHA-256 of its bytes and three things come free. The same bytes always get the same name. A name cannot point at the wrong bytes. And two copies of a block are visibly one block.',
    { t: 'From Dropbox’s public API documentation' })}
  <div class="pgrid">
    <figure><div id="db-hash"></div>
      <figcaption>Dropbox’s public content hash is built exactly like this: blocks of 4,194,304 bytes, SHA-256 of each, then SHA-256 of the 32-byte hashes joined end to end. The 9.7 MB file is the example from Dropbox’s own documentation. A client can check a file against the server without downloading it.</figcaption></figure>
    <aside class="notes">
      <p><b>The commit carries the list, not the file.</b> <code>/report.pdf = [h1, h2, h3]</code> is a few hundred bytes, whatever the file’s size.</p>
      <p><b>Dedup is a set lookup.</b> Before uploading, ask which hashes the server lacks. A second copy of a block, in any file, costs nothing.</p>
      <p><b>Integrity is free too.</b> The server recomputes the hash of every block it receives and rejects bytes that do not match their name.</p>
    </aside>
  </div>

  <div class="sub">
    <h3>Where to cut: fixed blocks or content-defined blocks</h3>
    <p style="max-width:72ch">Edit the file below, or use the buttons. Blue blocks are ones the server already has from the original text; carmine blocks are new and must be uploaded. Both rows chunk the same text: the first cuts every 48 characters, the second cuts where a rolling hash of the last 32 characters says so (about every 50 characters).</p>
    <div class="row" style="margin:12px 0">
      <button type="button" class="btn sm" data-ed="insert">Insert a word near the start</button>
      <button type="button" class="btn sm" data-ed="letter">Change one letter in the middle</button>
      <button type="button" class="btn sm" data-ed="append">Add a sentence at the end</button>
      <button type="button" class="btn sm" data-ed="reset">Reset</button>
    </div>
    <label for="db-text" class="dim" style="font-size:14px">The file</label>
    <textarea id="db-text" rows="5" spellcheck="false">${esc(SAMPLE)}</textarea>
    <div class="pgrid even" style="margin-top:16px">
      <div><h3>Fixed blocks, every 48 characters</h3><p class="chunk-stat" id="db-fx-stat"></p><div class="strip" id="db-fx"></div></div>
      <div><h3>Content-defined blocks</h3><p class="chunk-stat" id="db-cd-stat"></p><div class="strip" id="db-cd"></div></div>
    </div>
  </div>

  <div class="pgrid" style="margin-top:24px">
    <div>
      <pre class="spec"><code>fixed blocks:  cut every B bytes

content-defined (Gear hash, FastCDC):
  h = (h &lt;&lt; 1) + GEAR[byte]
      # 64-bit; a byte's effect is
      # shifted out 64 bytes later
  cut when len >= MIN
       and (h &amp; MASK) == 0
      # MASK has k one-bits:
      # about one cut every 2^k bytes
  cut when len == MAX
      # never let a block grow forever</code></pre>
      <div class="scroll" style="margin-top:18px">
        <table class="tbl stack">
          <thead><tr><th>Block size, 1 GB file</th><th class="num">Blocks</th><th class="num">Block list (32 B each)</th><th class="num">Re-upload after a 1-byte edit</th></tr></thead>
          <tbody>
            <tr><td data-l="Block size">4 MB (Dropbox)</td><td class="num" data-l="Blocks">239</td><td class="num" data-l="Block list">7.6 KB</td><td class="num" data-l="Re-upload">4 MB</td></tr>
            <tr><td data-l="Block size">256 KB</td><td class="num" data-l="Blocks">3,815</td><td class="num" data-l="Block list">122 KB</td><td class="num" data-l="Re-upload">256 KB</td></tr>
            <tr><td data-l="Block size">8 KB (typical for backup tools)</td><td class="num" data-l="Blocks">122,071</td><td class="num" data-l="Block list">3.9 MB</td><td class="num" data-l="Re-upload">8 KB</td></tr>
          </tbody>
        </table>
      </div>
    </div>
    <aside class="notes">
      <p><b>Fixed blocks</b> are simple and fast, and an edit that overwrites bytes in place only touches the blocks it lands in.</p>
      <p><span class="rl">Redline.</span> Insert one byte near the start and every later boundary shifts by one, so every later block gets a new hash. That is a full re-upload.</p>
      <p><b>Content-defined chunking</b> cuts where the bytes say so. The cut decision only looks at a short window behind it, so once the window has slid past your edit, cuts land exactly where they did before.</p>
      <p><b>Smaller blocks find more duplicates but multiply metadata.</b> Every block is one hash in the file’s list and one row in the block index.</p>
      <p>Dropbox uses fixed 4 MB blocks, since its content hash depends on them. Backup tools such as restic and borg cut by content, an idea from LBFS (2001).</p>
    </aside>
  </div>
</div></section>

<section class="plate band" id="dropbox-commit"><div class="wrap">
  ${plateHead(3, 'commit', 'Upload what the server lacks, then commit the names',
    'A save is two conversations: blocks go to the block service and names go to the metadata service. The order between them is the rule that keeps every device from ever seeing half a file.',
    { t: 'Protocol shape from Dropbox’s API; message names are illustrative', rec: true })}
  <div class="pgrid">
    <figure>
      <div class="row seg" role="group" aria-label="Scenario" id="db-seq-scen">
        <button type="button" class="btn sm" data-s="edit" aria-pressed="true">Edit one block</button>
        <button type="button" class="btn sm" data-s="new">A brand-new file</button>
        <button type="button" class="btn sm" data-s="dup">Already on the server</button>
      </div>
      <div id="db-seq" style="margin-top:12px"></div>
      <div id="db-seq-steps"></div>
    </figure>
    <aside class="notes">
      <p><b>Blocks first, names second.</b> A journal entry may only point at blocks that are already stored. No device can ever be told about a name whose bytes do not exist yet.</p>
      <p><b>A put is idempotent.</b> <code>put(hash, bytes)</code> retried after a timeout stores nothing twice, and the store refuses bytes that do not hash to their name.</p>
      <p><b>A commit is a compare-and-swap.</b> It carries the revision the client started from. If another device committed in between, the server refuses rather than overwrites, and the client keeps its version as a conflicted copy. Dropbox’s public API calls this the <code>update</code> write mode.</p>
      <p><span class="rl">Redline.</span> Never let a hash alone prove you own the data. If “I have block h” were enough to skip an upload, anyone who learned a hash could claim the file; the 2011 Dropship tool did exactly that. Skip uploads only for blocks the uploader’s own folders already reference. Otherwise take the bytes and let the store deduplicate them quietly.</p>
    </aside>
  </div>
</div></section>

<section class="plate band" id="dropbox-journal"><div class="wrap">
  ${plateHead(4, 'journal', 'Every change gets a number, and every device remembers the last number it saw',
    'The metadata service keeps one journal per namespace: an append-only list of changes, numbered in order. A device’s whole sync state is one cursor per namespace.',
    { t: 'Cursors and namespaces are public API concepts; the schema is a reconstruction', rec: true })}
  <div class="pgrid">
    <figure>
      <div class="row" id="db-j-act" role="group" aria-label="Journal actions">
        <button type="button" class="btn sm" data-j="save">Laptop A saves plan.txt</button>
        <button type="button" class="btn sm" data-j="b">Laptop B catches up</button>
        <button type="button" class="btn sm" data-j="p">The phone wakes after a week</button>
        <button type="button" class="btn sm" data-j="t">A new tablet joins</button>
        <button type="button" class="btn sm" data-j="reset">Reset</button>
      </div>
      <div id="db-j" style="margin-top:12px"></div>
      <p class="cap" id="db-j-cap" aria-live="polite" style="margin-top:8px"></p>
      <pre id="db-j-out" style="margin-top:10px"></pre>
    </figure>
    <aside class="notes">
      <p><b>Catching up is one range scan:</b> entries after my cursor, in order, a page at a time, until <code>has_more</code> is false.</p>
      <p><b>Collapse before you download.</b> If a file changed five times while you were away, only its last entry matters.</p>
      <p><b>A new device never replays history.</b> It lists the current state, then starts its cursor at the head of the journal.</p>
      <p><b>One namespace lives on one database shard,</b> so a commit is a single-shard transaction and its number comes from one counter.</p>
      <p><span class="rl">Redline.</span> One huge shared folder is one hot shard: every member’s commits queue on the same counter.</p>
    </aside>
  </div>
  <div class="pgrid" style="margin-top:28px">
    <figure><div id="db-ns"></div>
      <figcaption>Sharing without copying. A shared folder is its own namespace with its own journal, mounted at a path inside each member’s tree, so one commit to namespace 9 shows up in both trees. A cursor holds a position for every namespace its device can see: Alice has read entry 311, and Bob’s cursor for namespace 9, still at 310, says his next catch-up returns it.</figcaption></figure>
    <div class="spec"><pre><code>-- one journal per namespace (ns)
journal(ns, id, path, rev,
        blocklist, size, deleted)
  primary key (ns, id)
latest(ns, path) -> id  -- for listings
namespace(ns, next_id)

commit(ns, path, blocklist, parent_rev):
  BEGIN
  SELECT next_id FROM namespace
    WHERE ns = ? FOR UPDATE
  -- compare-and-swap on the revision
  IF latest(ns, path).rev != parent_rev:
    ROLLBACK; return conflict
  INSERT INTO journal
    VALUES (ns, next_id, path, ...)
  UPSERT latest(ns, path) = next_id
  UPDATE namespace
    SET next_id = next_id + 1
  COMMIT

list_changes(ns, cursor, limit):
  SELECT * FROM journal
   WHERE ns = ? AND id > cursor
   ORDER BY id LIMIT ?</code></pre></div>
  </div>
</div></section>

<section class="plate band" id="dropbox-push"><div class="wrap">
  ${plateHead(5, 'push', 'Devices don’t keep asking; they ask once and wait',
    'Every online device holds one request open on a notification server. The server answers only when a namespace the device watches moves, and the answer is just “something changed”.',
    { t: 'Long-poll behaviour from Dropbox’s public API' })}
  <div class="pgrid">
    <figure>
      <div id="db-poll"></div>
      <label class="sl" style="margin-top:12px;max-width:420px"><span class="sl-top"><span>Polling interval</span><span class="v" id="db-poll-v"></span></span>
        <input type="range" id="db-poll-i" min="1" max="15" step="1" value="5"></label>
      <figcaption>Thirty seconds of one device. The change lands at 11.3 s. Polling finds it late and spends requests on nothing. Long-poll holds one request until the change, then opens the next. Server-sent events and WebSockets keep one stream open the whole time.</figcaption>
    </figure>
    <aside class="notes">
      <p><b>A notification is a hint, not data.</b> The device still reads the journal from its own cursor, so a lost, late or duplicated notification costs a little latency and never a change.</p>
      <p><b>Check before you wait.</b> When a long-poll arrives, the server first compares the device’s cursor with the journal head. If a change slipped in between the device’s last read and this request, it answers at once.</p>
      <p><b>Dropbox’s public API works this way.</b> <code>list_folder/longpoll</code> waits 30 to 480 seconds, adds up to 90 seconds of random jitter to avoid a thundering herd, and may return a <code>backoff</code> telling the client to wait before polling again.</p>
      <p><b>Long-poll is plain HTTP,</b> so it passes through every proxy. WebSockets save one reconnect per event, which matters when events are frequent. “Your folder changed” rarely is.</p>
    </aside>
  </div>
  <div class="pgrid" style="margin-top:28px">
    <figure>
      <div id="db-herd"></div>
      <div class="pgrid even" style="gap:10px 24px;margin-top:10px">
        <label class="sl"><span class="sl-top"><span>Devices in the shared folder</span><span class="v" id="db-herd-nv"></span></span>
          <input type="range" id="db-herd-n" min="1" max="5" step="0.05" value="4"></label>
        <label class="sl"><span class="sl-top"><span>Random delay before fetching</span><span class="v" id="db-herd-jv"></span></span>
          <input type="range" id="db-herd-j" min="0" max="60" step="1" value="0"></label>
      </div>
      <figcaption>The thundering herd. One save in a folder shared by many devices wakes all of them in the same instant, and they all call the metadata service together. Spreading each device’s fetch over a random delay turns the spike into a low, flat load. The scale is logarithmic.</figcaption>
    </figure>
    <div class="spec"><pre><code>POST /longpoll {cursor, timeout}
  # timeout 30..480 s, plus jitter
  ...held open...
-> {changes: true}     # read the journal
-> {changes: false}    # timed out
-> {..., backoff: 60}  # wait 60 s first

# inside a notification server
watchers: ns -> set of waiting requests

on longpoll(req):
  # check before you wait
  if any(head[ns] > req.cursor[ns]
         for ns in req.cursor):
    reply(req, changes=true)
  else:
    for ns in req.cursor:
      watchers[ns].add(req)

on published(ns, new_head):
  # sent by the metadata service
  head[ns] = new_head
  for req in watchers.pop(ns, []):
    reply(req, changes=true)
    # and drop req from its other sets</code></pre></div>
  </div>
</div></section>

<section class="plate band" id="dropbox-store"><div class="wrap">
  ${plateHead(6, 'store', 'Billions of blocks, packed into 1 GB buckets',
    'Disks are fast at long sequential writes and slow at billions of tiny files. So Magic Pocket, Dropbox’s block store, appends blocks into big buckets, keeps an index from hash to bucket, and moves whole buckets instead of single blocks.',
    { t: 'Simplified from Dropbox’s 2016 description of Magic Pocket' })}
  <div class="pgrid">
    <figure>
      <div class="row seg" role="group" aria-label="Path" id="db-st-path">
        <button type="button" class="btn sm" data-p="write" aria-pressed="true">Write path</button>
        <button type="button" class="btn sm" data-p="read">Read path</button>
      </div>
      <div id="db-st" style="margin-top:12px"></div>
      <div id="db-st-steps"></div>
    </figure>
    <aside class="notes">
      <p><b>Block index:</b> hash → cell, bucket and checksum. Dropbox describes it as a sharded MySQL cluster.</p>
      <p><b>Bucket:</b> about 1 GB of blocks, the unit that gets replicated, moved and repaired. <b>Volume:</b> the set of storage nodes (OSDs) holding one bucket’s copies or fragments. The cell’s replication table maps one to the other.</p>
      <p><b>Copies first, parity later.</b> New data is written as plain copies: fast, simple, easy to read. When a volume is almost full it is closed and erasure-coded, which cuts the disk overhead (next plate).</p>
      <p><b>Two zones.</b> Each zone holds every block; a daemon copies each new put to the other zone, normally within a second.</p>
      <p><span class="rl">Redline.</span> The index row is written only after the bytes are durable on every node of the volume. It is the same rule as the journal: data first, pointer second.</p>
    </aside>
  </div>
</div></section>

<section class="plate band" id="dropbox-parity"><div class="wrap">
  ${plateHead(7, 'parity', 'Parity buys the safety of copies for a fraction of the disk',
    'Three full copies survive two lost disks and cost three times the space. Erasure coding survives as many losses for far less, by storing a little arithmetic about the data instead of whole copies.',
    null)}
  <div class="pgrid">
    <div>
      <h3 style="margin-bottom:6px">XOR parity: one extra shard survives one loss</h3>
      <p class="dim" style="font-size:15px;margin:0 0 10px">Tap any shard to lose it, then rebuild it from the others.</p>
      <div class="shards" id="db-x"></div>
      <div id="db-x-out" style="margin-top:12px"></div>
    </div>
    <aside class="notes">
      <p><b><code>P = D1 ⊕ D2 ⊕ D3 ⊕ D4</code></b>, byte by byte. XOR is its own inverse, so any one missing shard is the XOR of the other four.</p>
      <p><b>This is RAID 5.</b> One parity shard survives one loss. Lose two and the equation has two unknowns.</p>
    </aside>
  </div>
  <div class="pgrid" style="margin-top:28px">
    <figure>
      <div id="db-rs"></div>
      <div class="row" id="db-rs-btn" role="group" aria-label="Lose a point" style="margin-top:10px"></div>
      <figcaption>Reed–Solomon, drawn with ordinary numbers. The three data values fix one parabola; the two parity values are the same parabola at x = 4 and 5. Lose any two points and the other three still pin down the curve. Lose three and many curves fit.</figcaption>
    </figure>
    <aside class="notes">
      <p><b>k data values fix one polynomial of degree k − 1.</b> Store it at k + m points, and any k of them rebuild everything: m losses survived, for (k + m) / k the space.</p>
      <p><b>Real codes use GF(2⁸),</b> arithmetic on bytes where addition is XOR and multiplication uses log tables. Every value stays a byte and nothing rounds.</p>
      <p><b>The price is repair.</b> Rebuilding one lost fragment reads k others. Local reconstruction codes (LRC) add small local parity groups so most repairs read a few fragments instead of all k. Dropbox uses a Reed–Solomon variant similar to LRC.</p>
    </aside>
  </div>
  <div class="pgrid" style="margin-top:28px">
    <div>
      <div class="pgrid even" style="gap:10px 24px">
        <label class="sl"><span class="sl-top"><span>Data fragments, k</span><span class="v" id="db-k-v"></span></span><input type="range" id="db-k" min="2" max="16" value="6"></label>
        <label class="sl"><span class="sl-top"><span>Parity fragments, m</span><span class="v" id="db-m-v"></span></span><input type="range" id="db-m" min="1" max="6" value="3"></label>
      </div>
      <div class="scroll" style="margin-top:12px"><table class="tbl" id="db-ec"></table></div>
    </div>
    <div class="spec"><pre><code>GF(2^8): every value is a byte
  a + b = a XOR b
  a * b = EXP[(LOG[a] + LOG[b]) mod 255]
        # and 0 if a or b is 0

encode, one byte position at a time:
  parity[j] = sum_i C[j][i] * data[i]
  # C: an m-by-k Cauchy matrix

decode: take any k surviving fragments,
  invert the k-by-k matrix of their
  rows, multiply to get the data back</code></pre>
      <p class="dim" style="font-size:15px;margin-top:10px"><span class="rl">Redline.</span> Coding is slower to write and much slower to repair, so hot data starts as copies and is coded later, once it has cooled.</p></div>
  </div>
</div></section>

<section class="plate band" id="dropbox-trees"><div class="wrap">
  ${plateHead(8, 'trees', 'The client keeps three trees and compares two of them with the third',
    'Dropbox’s sync engine, Nucleus, keeps the Remote tree (the server’s latest state), the Local tree (what is on disk) and the Synced tree: the last state both sides agreed on. The Synced tree is the merge base that says which side changed.',
    { t: 'Three trees from Dropbox’s engineering blog; the delete rules are a common policy', rec: false })}
  <div class="row seg" role="group" aria-label="Scenario" id="db-t-scen"></div>
  <div class="trees" id="db-t" style="margin-top:14px"></div>
  <div class="pgrid" style="margin-top:16px">
    <div>
      <div class="row"><h3 style="margin-right:auto">The plan</h3>
        <button type="button" class="btn sm" id="db-t-step">Apply next</button>
        <button type="button" class="btn sm primary" id="db-t-run">Run the plan</button></div>
      <ol class="plan" id="db-t-plan"></ol>
      <p class="cap" id="db-t-cap" aria-live="polite"></p>
    </div>
    <aside class="notes">
      <p><b>Without the Synced tree, presence is ambiguous.</b> A file on disk but not on the server was either created here or deleted there. With it, the answer is one lookup.</p>
      <p><b>Advance Synced only after an operation is confirmed.</b> A crash halfway through a download leaves Remote ≠ Synced, and the next pass simply plans the download again.</p>
      <p><b>Order matters.</b> Create a folder before its files; delete files before their folder. Dropbox tests the rule that no file may exist, even for an instant, without its parent.</p>
    </aside>
  </div>
  <div class="scroll" style="margin-top:20px">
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
</div></section>

<section class="plate band" id="dropbox-break"><div class="wrap">
  ${plateHead(9, 'break', 'Break it: every failure lands on a rule',
    'Pick a failure. The drawing shows what stops and what carries on; the text names the rule that keeps your files safe.', null)}
  <div class="pgrid">
    <figure><div id="db-br"></div><div class="brcap" id="db-br-cap" aria-live="polite"></div></figure>
    <div class="fails" id="db-br-list" role="group" aria-label="Failures"></div>
  </div>
</div></section>

<section class="plate band" id="dropbox-summary"><div class="wrap">
  ${plateHead(10, 'summary', 'What you can build now',
    'Seven building blocks came out of this sheet. Each one returns, unchanged in spirit, in later systems.', null)}
  <div class="cards" id="db-cards"></div>
  <div class="pgrid even" style="margin-top:32px">
    <div>
      <h3 style="font-size:19px;margin-bottom:8px">What the real Dropbox adds</h3>
      <ul class="plain">
        <li>Blocks are compressed before upload with Broccoli, Dropbox’s Brotli-based encoder.</li>
        <li>LAN sync: devices on the same network fetch blocks from each other instead of from the internet.</li>
        <li>Files on demand: placeholders that download only when opened.</li>
        <li>The sync engine, Nucleus, was rewritten in Rust and is tested with randomized simulations that check invariants like “no file without its parent”.</li>
        <li>Magic Pocket replaced Amazon S3 for Dropbox’s storage in 2016, and has since moved to SMR drives and a cheaper cold tier.</li>
        <li>Durability is checked continuously by a system Dropbox calls Pocket Watch; its model gives about 27 nines.</li>
      </ul>
    </div>
    <div>
      <h3 style="font-size:19px;margin-bottom:8px">Sources</h3>
      <ul class="plain src">
        <li><a href="https://www.dropbox.com/developers/reference/content-hash">Content hash</a>, Dropbox API reference</li>
        <li><a href="https://www.dropbox.com/developers/documentation/http/documentation#files-list_folder-longpoll">files/list_folder/longpoll</a>, Dropbox API reference</li>
        <li><a href="https://dropbox.tech/infrastructure/inside-the-magic-pocket">Inside the Magic Pocket</a>, Dropbox tech blog, 2016</li>
        <li><a href="https://dropbox.tech/infrastructure/pocket-watch">Pocket watch: verifying exabytes of data</a>, Dropbox tech blog</li>
        <li><a href="https://dropbox.tech/infrastructure/how-we-optimized-magic-pocket-for-cold-storage">How we optimized Magic Pocket for cold storage</a>, Dropbox tech blog</li>
        <li><a href="https://dropbox.tech/infrastructure/rewriting-the-heart-of-our-sync-engine">Rewriting the heart of our sync engine</a>, Dropbox tech blog, 2020</li>
        <li><a href="https://dropbox.tech/infrastructure/-testing-our-new-sync-engine">Testing sync at Dropbox</a>, Dropbox tech blog, 2020</li>
        <li><a href="https://dropbox.tech/infrastructure/-broccoli--syncing-faster-by-syncing-less">Broccoli: syncing faster by syncing less</a>, Dropbox tech blog, 2020</li>
        <li><a href="https://www.infoq.com/articles/dropbox-magic-pocket-exabyte-storage">Magic Pocket at exabyte scale</a>, InfoQ</li>
        <li><a href="https://pdos.csail.mit.edu/papers/lbfs:sosp01/lbfs.pdf">A low-bandwidth network file system (LBFS)</a>, SOSP 2001</li>
        <li><a href="https://www.usenix.org/conference/atc16/technical-sessions/presentation/xia">FastCDC</a>, USENIX ATC 2016</li>
        <li><a href="https://www.usenix.org/conference/atc12/technical-sessions/presentation/huang">Erasure coding in Windows Azure Storage (LRC)</a>, USENIX ATC 2012</li>
      </ul>
    </div>
  </div>
  <div class="next-sheet"><p class="dim" style="margin:0">Next sheet</p><h3 style="font-size:22px;margin:4px 0">2. Web crawler</h3>
    <p style="margin:0;max-width:62ch">Fetch billions of pages without fetching any twice or hammering any one site. It opens partitioning and consistent hashing, Bloom filters and politeness queues, and reuses this sheet’s content addressing and blob packing.</p></div>
</div></section>`;

/* ============================================================ the site plan */
const NODES = {
  A: { name: 'Laptop A', short: 'Laptop A', ic: 'laptop', det: '2', href: 'dropbox-blocks', sub: 'saves the file' },
  B: { name: 'Laptop B', short: 'Laptop B', ic: 'laptop', det: '8', href: 'dropbox-trees', sub: 'cursor 1041' },
  M: { name: 'Metadata', short: 'Metadata', ic: 'db', det: '4', href: 'dropbox-journal', sub: 'ns 7 at 1041' },
  BS: { name: 'Block service', short: 'Blocks', ic: 'server', det: '3', href: 'dropbox-commit', sub: 'put and get by hash' },
  N: { name: 'Notification', short: 'Notify', ic: 'bell', det: '5', href: 'dropbox-push', sub: 'holds long-polls' },
  ST: { name: 'Block store', short: 'Store', ic: 'disks', det: '6', href: 'dropbox-store', sub: 'has h1 h2' },
};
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
      out += S.text(b.x, b.y + 13, n.short, { class: 't-b t-s', 'text-anchor': 'middle' });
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
    const b = B[k], n = NODES[k];
    if (!o.noBubbles) out += bubble(b.x + b.w / 2 - 3, b.y - b.h / 2 + 3, n.det, '1', n.href, tall ? 14 : 16);
  }
  const label = (txt, at) => {
    const pw = tw(txt, 13, true, 500) + 18;
    const x = clamp(at[0] - pw / 2, 4, W - pw - 4), y = clamp(at[1] - 12, 4, H - 28);
    return S.rect(x, y, pw, 24, { rx: 12, class: 'pill' }) + S.text(x + pw / 2, y + 16.5, txt, { class: 'pill-t', 'text-anchor': 'middle' });
  };
  let path = null;
  if (o.edge) {
    const key = EDGES.find(e => same(o.edge, e[0], e[1]));
    const rt = geo[key[0] + '-' + key[1]];
    path = o.edge[0] === key[0] ? rt.pts : rt.pts.slice().reverse();
    if (o.msg) out += label(o.msg, rt.mid);
  }
  if (o.pill) {
    const b = B[o.pill.at];   // below the box, or above it when the box sits low on the sheet
    out += label(o.pill.t, [b.x, b.y > 0.6 * H ? b.y - b.h / 2 - 18 : b.y + b.h / 2 + 18]);
  }
  s.innerHTML = out;
  if (path && o.animate !== false) token(s, path, 'tok', 800);
}

const PLAN_STEPS = [
  { cap: 'Two laptops share one folder. Laptop B is already holding a request open on the notification service, as every online device does. Press Play, or tap any bubble to open that box.', wait: [['N', 'B']] },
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
  { on: ['A', 'B'], st: 1, j: 1, c: 1, cap: 'Done. One 1.3 MB block crossed the network twice; everything else was a few hundred bytes of names. Every box you passed through has a detail plate below.', wait: [['N', 'B']] },
];

function sitePlan(root) {
  let cur = PLAN_STEPS[0], idx = 0, animate = false;
  const F = fig(root.querySelector('#db-plan'), (s, W, H) => {
    const sub = {
      A: cur.blocks ? 'h1 h2 h3' : 'saves the file',
      B: cur.c ? 'cursor 1042' : 'cursor 1041',
      M: cur.j ? 'ns 7 at 1042' : 'ns 7 at 1041',
      ST: cur.st ? 'has h1 h2 h3' : 'has h1 h2',
    };
    if (W >= 640) { sub.BS = 'put and get by hash'; sub.N = 'holds long-polls'; }
    drawPlan(s, W, H, {
      edge: cur.e, msg: cur.msg, on: cur.on, wait: cur.wait, sub, animate,
      blocks: cur.blocks && idx < 7 ? [{ t: 'h1' }, { t: 'h2' }, { t: 'h3', hi: 1 }] : null,
    });
    animate = false;
  }, { height: w => w < 640 ? 600 : clamp(w * 0.46, 400, 470), label: 'Site plan of Dropbox: two laptops, a metadata service, a block service, a notification service and a block store, with one save travelling between them.' });
  stepper(root.querySelector('#db-plan-steps'), PLAN_STEPS, (i, st) => { idx = i; cur = st; animate = true; F.redraw(); });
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
  let val = { ...PRE.big };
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
    out.innerHTML = tiles.map(([k, v, n, hi]) => `<div><div class="k">${k}</div><div class="v${hi ? ' red' : ''}">${v}</div><div class="n">${n}</div></div>`).join('');
  };
  inp.addEventListener('input', e => {
    const k = e.target.id.replace('db-n-', '');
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
  press('big'); setInputs(); calc();
}

/* ============================================================ content hash + chunker */
function contentHash(root) {
  const SIZES = [4194304, 4194304, 1322815];
  fig(root.querySelector('#db-hash'), (s, W) => {
    let o = '';
    const pad = 12, fx = pad, fw = W - 2 * pad, fy = 30;
    o += S.text(fx, fy - 10, 'report.pdf, 9,711,423 bytes', { class: 't-b' });
    const total = SIZES.reduce((a, b) => a + b, 0);
    let x = fx;
    const blocks = SIZES.map((n, i) => { const w = fw * n / total; const r = { x, w, n, i }; x += w; return r; });
    // one label style for every box: the longest that fits them all
    const labs = ['block ', ''].map(p => blocks.map(b => p + (b.i + 1))).find(ls => ls.every((t, i) => tw(t, 13) <= blocks[i].w - 12)) || [];
    const dy = fy + 46;
    for (const b of blocks) {
      o += S.rect(b.x, fy, b.w - 3, 34, { class: 'bx f' });
      if (labs[b.i]) o += S.text(b.x + (b.w - 3) / 2, fy + 22, labs[b.i], { 'text-anchor': 'middle', class: 't-s' });
      // dimension line, as on a drawing: the block's size in bytes
      const x1 = b.x + 1, x2 = b.x + b.w - 4, t = fmt(b.n), w = tw(t, 13, true);
      o += S.line(x1, dy, x2, dy, { class: 'ln' }) + S.line(x1, dy - 4, x1, dy + 4, { class: 'ln' }) + S.line(x2, dy - 4, x2, dy + 4, { class: 'ln' });
      o += S.text(clamp((x1 + x2) / 2, w / 2 + 1, W - w / 2 - 1), dy + 17, t, { class: 't-m t-dim', 'text-anchor': 'middle' });
    }
    // per-block hashes
    const hy = dy + 70;
    const hx = i => pad + fw * (i + 0.5) / 3;
    const hw = Math.min(fw / 3 - 12, 170);
    blocks.forEach((b, i) => {
      const cx = b.x + (b.w - 3) / 2, y0 = dy + 24;
      o += S.path(`M${cx} ${y0}C${cx} ${y0 + 22} ${hx(i)} ${hy - 30} ${hx(i)} ${hy - 6}`, { class: 'ln strong' });
      o += S.polygon(head(hx(i), hy - 4, Math.PI / 2, 8), { class: 'hd strong' });
      const fromRight = cx > hx(i);   // label on the side the curve does not come from
      o += S.text(hx(i) + (fromRight ? -7 : 7), hy - 12, 'SHA-256', { class: 't-s t-dim halo', 'text-anchor': fromRight ? 'end' : 'start' });
      o += S.rect(hx(i) - hw / 2, hy, hw, 28, { rx: 3, class: 'bx' });
      o += S.text(hx(i), hy + 19, `h${i + 1}: 32 bytes`, { class: 't-m', 'text-anchor': 'middle' });
    });
    // concatenate, then hash again
    const cy = hy + 76, cw = Math.min(fw, 3 * hw + 24);
    o += S.rect(W / 2 - cw / 2, cy, cw, 28, { rx: 3, class: 'bx f' });
    o += S.text(W / 2, cy + 19, 'h1 ‖ h2 ‖ h3: 96 bytes', { class: 't-m', 'text-anchor': 'middle' });
    for (let i = 0; i < 3; i++) o += S.line(hx(i), hy + 28, W / 2 - cw / 2 + cw * (i + 0.5) / 3, cy, { class: 'ln' });
    const ly = cy + 70;
    o += S.line(W / 2, cy + 28, W / 2, ly - 4, { class: 'ln strong' });
    o += S.polygon(head(W / 2, ly - 2, Math.PI / 2, 8), { class: 'hd strong' });
    o += S.text(W / 2 + 8, cy + 52, 'SHA-256', { class: 't-s t-dim' });
    const fw2 = Math.min(fw, 330);
    o += S.rect(W / 2 - fw2 / 2, ly, fw2, 32, { rx: 3, class: 'bx on' });
    o += S.text(W / 2, ly + 21, 'content_hash of the file', { class: 't-b', 'text-anchor': 'middle' });
    s.innerHTML = o;
  }, { height: () => 30 + 46 + 70 + 76 + 70 + 34, label: 'A 9.7 MB file split into three blocks of at most 4,194,304 bytes, each hashed with SHA-256; the three hashes are joined and hashed again into the content hash.' });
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
  ta.addEventListener('input', render);
  root.querySelector('#dropbox-blocks').addEventListener('click', e => {
    const b = e.target.closest('[data-ed]');
    if (!b) return;
    const t = ta.value, mid = Math.floor(t.length / 2);
    const ed = b.dataset.ed;
    if (ed === 'insert') ta.value = t.slice(0, 20) + 'Quick ' + t.slice(20);
    else if (ed === 'letter') ta.value = t.slice(0, mid) + (t[mid] === 'X' ? 'Y' : 'X') + t.slice(mid + 1);
    else if (ed === 'append') ta.value = t + ' Then we ship it.';
    else ta.value = SAMPLE;
    render();
  });
  render();
}

/* ============================================================ commit protocol */
const LANES = [['A', 'Laptop A', 'laptop'], ['M', 'Metadata', 'db'], ['BS', 'Blocks', 'server']];
const SEQ = {
  edit: [
    ['A', 'M', 'commit [h1 h2 h3] rev 41', 'Laptop A changed the end of <code>report.pdf</code>. It sends the path, the new block list and the revision it started from: rev 41.'],
    ['M', 'BS', 'have h1 h2 h3?', 'Metadata asks the block service which of the three blocks already exist.'],
    ['BS', 'M', 'h1 ✓  h2 ✓  h3 ✗', '<code>h1</code> and <code>h2</code> are stored already, because rev 41 uses them too. <code>h3</code> is new.'],
    ['M', 'A', 'need [h3]', 'Metadata writes nothing yet. It answers with the blocks it lacks.'],
    ['A', 'BS', 'put h3 (1.3 MB)', 'Laptop A uploads the one new block.'],
    ['BS', 'BS', 'hash = h3? store', 'The block service hashes the bytes itself and refuses them unless they hash to <code>h3</code>, so a name can never point at the wrong bytes. Then it stores the block and indexes it.'],
    ['A', 'M', 'commit [h1 h2 h3] rev 41', 'Laptop A sends exactly the same commit again.'],
    ['M', 'BS', 'have h1 h2 h3?', 'Metadata checks again. It never takes the client’s word for which blocks exist.'],
    ['BS', 'M', 'all ✓', 'Every block is stored.'],
    ['M', 'M', 'journal 1042: rev 42', 'In one transaction metadata checks that rev 41 is still the latest, appends entry 1042 to namespace 7 and points <code>/report.pdf</code> at rev 42. Had another device committed first, this would be a conflict instead.'],
    ['M', 'A', 'ok, rev 42', 'Laptop A records rev 42. Every other device hears about it through the notification service.'],
  ],
  new: [
    ['A', 'M', 'commit [h5 h6 h7] new', 'A brand-new 9 MB file. Laptop A commits its three block hashes with no parent revision, which means “create”.'],
    ['M', 'BS', 'have h5 h6 h7?', 'Metadata asks which blocks exist.'],
    ['BS', 'M', 'none', 'None of them do.'],
    ['M', 'A', 'need [h5 h6 h7]', 'Metadata asks for all three.'],
    ['A', 'BS', 'put h5, h6, h7', 'Laptop A uploads them in parallel. If the connection drops after two, those two stay stored and the retry sends only the third.'],
    ['BS', 'BS', 'verify, store', 'Each block is checked against its name, stored and indexed.'],
    ['A', 'M', 'commit [h5 h6 h7] new', 'The same commit again.'],
    ['M', 'BS', 'have h5 h6 h7?', 'Checked again.'],
    ['BS', 'M', 'all ✓', 'All present.'],
    ['M', 'M', 'journal 1043: rev 1', 'Metadata appends entry 1043. The file now exists for every device.'],
    ['M', 'A', 'ok, rev 1', 'Done: three blocks up, one small commit.'],
  ],
  dup: [
    ['A', 'M', 'commit [h1 h2 h3] new', 'You copy <code>report.pdf</code> into another of your own folders. Same bytes, so the same three hashes.'],
    ['M', 'BS', 'have h1 h2 h3?', 'Metadata asks which exist.'],
    ['BS', 'M', 'all ✓', 'All three are stored already.'],
    ['M', 'M', 'journal 1044: rev 1', 'Metadata commits at once. The copy is a new name pointing at old blocks.'],
    ['M', 'A', 'ok, rev 1', 'A 9.7 MB “upload” finished without sending a byte of content. That is safe here because the blocks were already in your own folders; the redline beside this plate covers other people’s blocks.'],
  ],
};

function commitSeq(root) {
  let scen = 'edit', idx = 0, anim = false;
  const F = fig(root.querySelector('#db-seq'), (s, W, H) => {
    const list = SEQ[scen];
    const m = clamp(W * 0.13, 54, 130);
    const X = { A: m, M: W / 2, BS: W - m };
    let o = '', path = null;
    for (const [k, name, ic] of LANES) {
      o += icon[ic](X[k], 22, 26, 'ic');
      o += S.text(X[k], 56, name, { class: 't-b t-s', 'text-anchor': 'middle' });
      o += S.line(X[k], 66, X[k], H - 4, { class: 'ln dash' });
    }
    list.forEach(([f, t, msg], k) => {
      const y = 94 + k * 40, cur = k === idx, fut = k > idx;
      if (fut) o += '<g class="fut">';
      const tc = 't-m halo' + (cur ? ' t-hi' : ' t-dim');
      if (f === t) {
        const x = X[f], left = f === 'BS';
        o += S.rect(x - 5, y - 12, 10, 24, { class: 'bx' + (cur ? ' on' : ' f') });
        o += S.text(left ? x - 12 : x + 12, y + 5, msg, { class: tc, 'text-anchor': left ? 'end' : 'start' });
      } else {
        const x1 = X[f], x2 = X[t], dir = Math.sign(x2 - x1);
        o += S.line(x1, y, x2 - dir * 5, y, { class: 'ln ' + (cur ? 'on' : 'strong') });
        o += S.polygon(head(x2 - dir * 2, y, dir > 0 ? 0 : Math.PI, 9), { class: 'hd ' + (cur ? 'on' : 'strong') });
        const lw = tw(msg, 13, true);
        o += S.text(clamp((x1 + x2) / 2, lw / 2 + 2, W - lw / 2 - 2), y - 8, msg, { class: tc, 'text-anchor': 'middle' });
        if (cur) path = [[x1, y], [x2 - dir * 5, y]];
      }
      if (fut) o += '</g>';
    });
    s.innerHTML = o;
    if (path && anim) token(s, path, 'tok', 650, 5);
    anim = false;
  }, { height: () => 94 + SEQ[scen].length * 40, label: 'Sequence of messages between Laptop A, the metadata service and the block service during one save.' });
  const steps = () => SEQ[scen].map(x => ({ cap: x[3] }));
  const st = stepper(root.querySelector('#db-seq-steps'), steps(), i => { idx = i; anim = true; F.redraw(); });
  root.querySelector('#db-seq-scen').addEventListener('click', e => {
    const b = e.target.closest('[data-s]');
    if (!b) return;
    scen = b.dataset.s;
    for (const x of root.querySelectorAll('#db-seq-scen [data-s]')) x.setAttribute('aria-pressed', String(x === b));
    st.reset(steps());
  });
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
    const n = Math.min(Math.floor((W - 2 * pad - 30) / cw), st.e.length);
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
  const F = fig(root.querySelector('#db-poll'), (s, W) => {
    const iv = +inp.value;
    vEl.textContent = `every ${iv} s`;
    const narrow = W < 600;
    const x0 = narrow ? 8 : 150, x1 = narrow ? W - 8 : W - 150;
    const X = t => x0 + (x1 - x0) * t / T;
    const rowH = narrow ? 74 : 52, top = 34;
    const polls = [];
    for (let t = 0; t <= T + 1e-9; t += iv) polls.push(t);
    const seen = polls.find(t => t >= CH);
    const rows = [
      { n: 'Polling', a: `${polls.length} requests`, b: seen === undefined ? 'misses it' : `sees it after ${fmt(seen - CH, 1)} s` },
      { n: 'Long-poll', a: '2 requests', b: 'sees it at once' },
      { n: 'Server-sent events', a: '1 open stream', b: 'sees it at once' },
      { n: 'WebSocket', a: '1 open socket', b: 'at once, both ways' },
    ];
    let o = '';
    o += S.line(X(CH), top - 16, X(CH), top + rows.length * rowH - 8, { class: 'ln on' });
    const cl = 'change at 11.3 s', cw = tw(cl, 13);
    o += S.text(clamp(X(CH), x0 + cw / 2, x1 - cw / 2), top - 20, cl, { class: 't-s t-hi', 'text-anchor': 'middle' });
    rows.forEach((r, i) => {
      const y = top + i * rowH + (narrow ? 34 : 20);
      if (narrow) {
        o += S.text(x0, y - 16, r.n, { class: 't-b t-s' });
        o += S.text(x1, y - 16, `${r.a}, ${r.b}`, { class: 't-s ' + (i === 0 ? 't-hi' : 't-dim'), 'text-anchor': 'end' });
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
  }, { height: w => (w < 600 ? 74 : 52) * 4 + 34 + 26, label: 'Timeline of polling, long-polling, server-sent events and WebSockets around one change.' });
  inp.addEventListener('input', () => F.redraw());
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
    o += S.text(X(0) + 12, y1, `${J ? 'without the delay' : 'all at once'}: ${short(spike)} calls a second`, { class: 't-s t-hi halo' });
    if (J) {
      const rate = N / J;
      o += S.rect(X(0), Y(rate), X(J) - X(0), Y(1) - Y(rate), { class: 'bx f' });
      o += S.line(X(0), Y(rate), X(J), Y(rate), { class: 'ln strong' });
      const t = `spread over ${J} s: ${short(rate)} calls a second`, w = tw(t, 13);
      const y2 = Math.min(Math.max(Y(rate) - 8, y1 + 20), H - pb - 6);
      o += S.text(clamp(X(J / 2), pl + w / 2, W - pr - w / 2), y2, t, { class: 't-s t-b halo', 'text-anchor': 'middle' });
    }
    s.innerHTML = o;
  }, { height: w => w < 560 ? 250 : 270, label: 'Calls per second hitting the metadata service after one save in a shared folder, with and without random delay.' });
  nIn.addEventListener('input', () => F.redraw());
  jIn.addEventListener('input', () => F.redraw());
}

/* ============================================================ the block store, magnified */
const WRITE = [
  { hl: ['fe'], cap: 'A <code>put(h3)</code> reaches a front end in the West zone.' },
  { hl: ['idx'], cap: 'The front end checks the block index. <code>h3</code> is not there, so the bytes must be written.' },
  { hl: ['cell', 'master', 'rt'], cap: 'It picks an open bucket with room, in one of the zone’s cells: bucket 881 in cell 6, which lives on volume 12.' },
  { hl: ['vol'], cap: 'The block goes to every storage node (OSD) of volume 12. Open volumes hold plain copies, so each node gets the whole block.' },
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

function store(root) {
  let mode = 'write', hl = WRITE[0].hl;
  const F = fig(root.querySelector('#db-st'), (s, W, H) => {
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
      const rows = [['bucket', 'volume', 'OSDs', 'state'], ['881', '12', '17 44 63 91', 'open'], ['512', '7', '05 22 38 70…', 'closed, coded']];
      const colx = [0, 58, 116, 220];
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
  const st = stepper(root.querySelector('#db-st-steps'), WRITE, (i, x) => { hl = x.hl; F.redraw(); });
  root.querySelector('#db-st-path').addEventListener('click', e => {
    const b = e.target.closest('[data-p]');
    if (!b) return;
    mode = b.dataset.p;
    for (const x of root.querySelectorAll('#db-st-path [data-p]')) x.setAttribute('aria-pressed', String(x === b));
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
    out.innerHTML = `<pre>${esc(lines)}</pre><div class="row" style="margin-top:8px"><button type="button" class="btn sm primary" id="db-x-go"${rebuilt ? ' disabled' : ''}>Rebuild ${names[li]}</button>` +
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
  const scenEl = root.querySelector('#db-t-scen'), host = root.querySelector('#db-t');
  const planEl = root.querySelector('#db-t-plan'), cap = root.querySelector('#db-t-cap');
  const stepB = root.querySelector('#db-t-step'), runB = root.querySelector('#db-t-run');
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
    stepB.disabled = runB.disabled = done >= ops.length;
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
  scenEl.addEventListener('click', e => { const b = e.target.closest('[data-t]'); if (b) load(b.dataset.t); });
  load('both');
}

/* ============================================================ break it */
const FAILS = [
  { id: 'wifi', t: 'Wi-Fi drops halfway through an upload', o: { deadEdges: [['A', 'BS']], on: ['A'], pill: { at: 'A', t: '2 of 3 blocks stored' } },
    w: 'The blocks that arrived are kept, each under its own hash. No commit was sent, so no device sees anything at all. On reconnect the client commits again, and the server’s “need” list names only the blocks still missing.',
    r: 'Blocks first, names second; a put by hash is idempotent.' },
  { id: 'crash', t: 'Laptop B crashes while writing the file', o: { dead: ['B'], hot: [['BS', 'B']], pill: { at: 'B', t: 'Synced not advanced' } },
    w: 'The download was going to a temporary file, renamed into place only when complete, and the Synced tree was not updated. On restart Remote still differs from Synced, so the planner simply downloads again.',
    r: 'Advance the Synced tree only after an operation is done.' },
  { id: 'notify', t: 'A notification server dies', o: { dead: ['N'], deadEdges: [['N', 'B'], ['M', 'N']], hot: [['B', 'M']], pill: { at: 'B', t: 'reconnect, check cursor' } },
    w: 'Laptop B’s long-poll drops. It reconnects to another notification server, which first compares B’s cursor with the journal head, so a change made during the outage is noticed at once.',
    r: 'A notification is a hint; the cursor lives on the device and the journal is the truth.' },
  { id: 'meta', t: 'A metadata shard’s primary fails', o: { dead: ['M'], deadEdges: [['A', 'M'], ['B', 'M']], on: ['A'], pill: { at: 'M', t: 'promote a replica' } },
    w: 'Commits for the namespaces on that shard fail until a replica is promoted, usually within seconds. Namespaces on other shards never notice. Clients retry the same commit with the same parent revision, so a retry cannot apply twice.',
    r: 'One namespace, one shard; a commit is a compare-and-swap.' },
  { id: 'disk', t: 'A disk in the block store dies', o: { on: ['ST'], hot: [['BS', 'ST']], pill: { at: 'ST', t: 'read another copy' } },
    w: 'Reads of blocks on that disk go to another copy, or are decoded from surviving fragments. The cell’s master notices the missing disk and re-creates its copies and fragments elsewhere, the most exposed volumes first.',
    r: 'Every volume keeps spare redundancy, and repair restores it before a second failure lands.' },
  { id: 'zone', t: 'A whole zone goes dark', o: { on: ['ST'], hot: [['BS', 'ST']], pill: { at: 'ST', t: 'the other zone serves' } },
    w: 'Every block also lives in the other zone. Blocks uploaded in the last second may not have crossed yet, and Dropbox counts that window in its durability model.',
    r: 'Two zones, with an asynchronous copy measured in seconds.' },
  { id: 'rot', t: 'A block silently rots on disk', o: { on: ['BS', 'ST'], hot: [['BS', 'ST']], pill: { at: 'BS', t: 'checksum mismatch' } },
    w: 'The checksum fails when the block is read, or a background scan finds it first. The block is rebuilt from another copy or from parity, and the bad copy is replaced.',
    r: 'Verify on every read, and scan what nobody reads.' },
  { id: 'both', t: 'Two laptops edit the same file offline', o: { on: ['A', 'B'], hot: [['A', 'M'], ['B', 'M']], pill: { at: 'M', t: 'rev 41 is stale' } },
    w: 'Whoever commits first gets rev 42. The second commit says it started from rev 41, so it is refused, and that laptop keeps its version as a conflicted copy. Nothing is lost; a person decides.',
    r: 'Compare-and-swap on the revision, then the three-tree merge.' },
];
const BR_SUB = { A: 'uploads', B: 'downloads', M: 'commits', BS: 'put, get', N: 'long-polls', ST: 'two zones' };

function breakIt(root) {
  const list = root.querySelector('#db-br-list'), capEl = root.querySelector('#db-br-cap');
  let cur = FAILS[0];
  const F = fig(root.querySelector('#db-br'), (s, W, H) => {
    drawPlan(s, W, H, { ...cur.o, sub: W >= 640 ? BR_SUB : null, noBubbles: true, animate: false });
  }, { height: w => w < 640 ? 520 : clamp(w * 0.5, 360, 440), label: 'The site plan with the chosen failure crossed out and the path that recovers from it highlighted.' });
  const show = () => {
    capEl.innerHTML = `<h3>${cur.t}</h3><p>${cur.w}</p><p class="rule"><b>Rule:</b> ${cur.r}</p>`;
    for (const x of list.querySelectorAll('[data-f]')) x.setAttribute('aria-pressed', String(x.dataset.f === cur.id));
    F.redraw();
  };
  list.innerHTML = FAILS.map((f, i) => `<button type="button" class="fail" data-f="${f.id}" aria-pressed="false"><span class="n">${i + 1}</span><span>${f.t}</span></button>`).join('');
  list.addEventListener('click', e => {
    const b = e.target.closest('[data-f]');
    if (!b) return;
    cur = FAILS.find(f => f.id === b.dataset.f);
    show();
    if (window.innerWidth < 980) root.querySelector('#db-br').scrollIntoView({ behavior: L.reduced() ? 'auto' : 'smooth', block: 'start' });
  });
  show();
}

/* ============================================================ parts bin */
const INV = {
  'content-addressing': 'Name bytes by their hash. The same bytes get the same name, a name cannot lie, and storing something twice is a no-op.',
  chunking: 'Cut where the content says so, and an insertion only disturbs the blocks around it.',
  journal: 'Number every change and let each reader keep its own position. Catching up is one range scan.',
  push: 'Hold a request open and answer when something changes. The answer is a hint; the truth stays in the journal.',
  'blob-packing': 'Pack small objects into big append-only files with an index. Replicate, move and repair the big files.',
  'erasure-coding': 'Copies for hot data, parity for cold. k + m fragments survive any m losses for (k + m) / k the space.',
  'three-way-merge': 'Keep the last agreed state. Comparing each side with it tells you who changed what.',
};
function cards(root) {
  const me = Book.toc.find(c => c.id === 'dropbox');
  const name = id => (Book.blocks.find(b => b[0] === id) || [id, '', id])[2];
  root.querySelector('#db-cards').innerHTML = me.opens.map(id => {
    const later = Book.toc.filter(c => (c.reuses || []).includes(id));
    return `<div class="card"><h3><a href="#${me.at[id]}">${esc(name(id))}</a></h3><p>${esc(INV[id] || '')}</p>` +
      `<p class="later">${later.length ? 'Comes back in ' + later.map(c => `<span class="chip"><b class="cn">${c.n}</b>${esc(c.name.split(':')[0])}</span>`).join(' ') : 'Specific to sync clients, for now'}</p></div>`;
  }).join('');
}

Book.register({
  id: 'dropbox', n: 1, title: 'Dropbox moves names, not files',
  sections: [
    { id: 'dropbox-plan', label: 'Site plan' }, { id: 'dropbox-numbers', label: '1 Numbers' },
    { id: 'dropbox-blocks', label: '2 Blocks' }, { id: 'dropbox-commit', label: '3 Commit' },
    { id: 'dropbox-journal', label: '4 Journal' }, { id: 'dropbox-push', label: '5 Push' },
    { id: 'dropbox-store', label: '6 Block store' }, { id: 'dropbox-parity', label: '7 Parity' },
    { id: 'dropbox-trees', label: '8 Three trees' }, { id: 'dropbox-break', label: '9 Break it' },
    { id: 'dropbox-summary', label: '10 Parts bin' },
  ],
  mount(root) {
    root.innerHTML = HTML;
    const run = [sitePlan, numbers, contentHash, chunker, commitSeq, journal, namespaces, pollFig, herdFig, store, xorFig, rsFig, ecTable, trees, breakIt, cards];
    for (const f of run) {
      try { f(root); } catch (err) { console.error('figure failed:', f.name, err); }
    }
  },
});
})();
