/* Every Box Opens: the drawing index (cover), the reading route and the parts bin. */
(() => {
'use strict';
const Book = window.Book;

Book.groups = [
  ['store', 'Storing bytes'],
  ['agree', 'Copying and agreeing'],
  ['move', 'Moving requests'],
  ['find', 'Finding things'],
  ['compute', 'Computing at scale'],
];

Book.blocks = [
  ['content-addressing', 'store', 'Content addressing'],
  ['chunking', 'store', 'Chunking and rolling hashes'],
  ['crash-ordering', 'store', 'Crash-safe ordering: data, then pointer'],
  ['blob-packing', 'store', 'Blob packing and placement'],
  ['erasure-coding', 'store', 'Replication, erasure coding and durability'],
  ['verification', 'store', 'Verification and scrubbing'],
  ['wal', 'store', 'Write-ahead logs and checkpoints'],
  ['lsm', 'store', 'LSM trees'],
  ['gc', 'store', 'Garbage collection and compaction'],
  ['mvcc', 'store', 'MVCC and snapshots'],
  ['columnar', 'store', 'Columnar files'],
  ['table-log', 'store', 'Table transaction logs'],
  ['journal', 'agree', 'Change journals and cursors'],
  ['three-way-merge', 'agree', 'Three-way merge and reconciliation'],
  ['quorums', 'agree', 'Quorums and leaderless replication'],
  ['gossip', 'agree', 'Membership and failure detection'],
  ['isolation', 'agree', 'Transactions and isolation levels'],
  ['leases', 'agree', 'Leases and TTLs'],
  ['idempotency', 'agree', 'Idempotent retries'],
  ['sagas', 'agree', 'Sagas and compensation'],
  ['master-metadata', 'agree', 'A single master, metadata in RAM'],
  ['chain-replication', 'agree', 'Replication pipelines'],
  ['record-append', 'agree', 'Record append semantics'],
  ['consensus', 'agree', 'Consensus: Paxos and Raft'],
  ['clocks', 'agree', 'Clocks, from Lamport to TrueTime'],
  ['two-phase-commit', 'agree', 'Two-phase commit'],
  ['consistency-models', 'agree', 'Consistency models'],
  ['push', 'move', 'Push: long-poll, SSE, WebSockets'],
  ['backpressure', 'move', 'Backpressure and load shedding'],
  ['scatter-gather', 'move', 'Scatter and gather'],
  ['tail-latency', 'move', 'Tail latency and hedged requests'],
  ['resumable-upload', 'move', 'Resumable uploads'],
  ['caching', 'move', 'Caches and stampedes'],
  ['cdn', 'move', 'CDNs and edge caches'],
  ['abr', 'move', 'Adaptive bitrate streaming'],
  ['control-data-plane', 'move', 'Control plane vs data plane'],
  ['edge-fill', 'move', 'Proactive edge fill'],
  ['load-balancing', 'move', 'Load balancing'],
  ['resilience', 'move', 'Timeouts, retries, circuit breakers'],
  ['rate-limit', 'move', 'Rate limiting'],
  ['waiting-room', 'move', 'Virtual waiting rooms'],
  ['cells', 'move', 'Cells and blast radius'],
  ['shuffle-sharding', 'move', 'Shuffle sharding'],
  ['static-stability', 'move', 'Static stability'],
  ['llm-routing', 'move', 'Cache-aware request routing'],
  ['partitioning', 'find', 'Partitioning and consistent hashing'],
  ['bloom', 'find', 'Bloom filters'],
  ['frontier', 'find', 'Crawl frontier: priority and politeness'],
  ['dns-cache', 'find', 'DNS resolution and caching'],
  ['simhash', 'find', 'Near-duplicate detection'],
  ['spectrogram', 'find', 'Spectrograms and the FFT'],
  ['fingerprint', 'find', 'Audio fingerprints'],
  ['inverted-index', 'find', 'Inverted indexes'],
  ['sketches', 'find', 'Counting sketches'],
  ['sql-sharding', 'find', 'Sharding a SQL database'],
  ['geo-index', 'find', 'Geospatial indexes: geohash, S2, H3'],
  ['matching', 'find', 'Dispatch and matching'],
  ['work-queue', 'compute', 'Work queues and retries'],
  ['dag', 'compute', 'DAG schedulers'],
  ['log', 'compute', 'Partitioned logs'],
  ['stream', 'compute', 'Stream processing and windows'],
  ['workflow', 'compute', 'Durable workflows'],
  ['isolation-vm', 'compute', 'VM isolation: Nitro, Firecracker'],
  ['mapreduce', 'compute', 'MapReduce and the shuffle'],
  ['spark-dag', 'compute', 'Lineage and stages'],
  ['vectorized', 'compute', 'Vectorized execution'],
  ['prefill-decode', 'compute', 'Prefill vs decode'],
  ['kv-cache', 'compute', 'KV cache and paged memory'],
  ['continuous-batching', 'compute', 'Continuous batching'],
  ['prefix-cache', 'compute', 'Prefix (prompt) caching'],
  ['spec-decoding', 'compute', 'Speculative decoding'],
  ['model-parallel', 'compute', 'Tensor, pipeline and expert parallelism'],
];

Book.toc = [
  { id: 'dropbox', n: 1, name: 'Dropbox', ready: true, file: 'js/ch01-dropbox.js', lessons: 13, minutes: 60,
    q: 'Save a file on one laptop and see it on every other device within seconds, without re-sending bytes the server already has.',
    opens: ['content-addressing', 'chunking', 'crash-ordering', 'idempotency', 'journal', 'push', 'blob-packing', 'erasure-coding',
      'verification', 'three-way-merge'], reuses: [],
    at: { 'content-addressing': 'dropbox-blocks', chunking: 'dropbox-blocks', 'crash-ordering': 'dropbox-plug', idempotency: 'dropbox-commit',
      journal: 'dropbox-journal', push: 'dropbox-push', 'blob-packing': 'dropbox-store', 'erasure-coding': 'dropbox-parity',
      verification: 'dropbox-proof', 'three-way-merge': 'dropbox-trees' } },
  { id: 'crawler', n: 2, name: 'Web crawler',
    q: 'Fetch billions of pages without fetching any page twice or hammering any one site.',
    opens: ['frontier', 'bloom', 'partitioning', 'dns-cache', 'simhash', 'backpressure'], reuses: ['content-addressing', 'blob-packing'] },
  { id: 'shazam', n: 3, name: 'Shazam',
    q: 'Name a song from ten noisy seconds recorded in a bar, out of tens of millions of tracks, in about a second.',
    opens: ['spectrogram', 'fingerprint', 'inverted-index', 'scatter-gather', 'tail-latency'], reuses: ['partitioning'] },
  { id: 'youtube', n: 4, name: 'YouTube',
    q: 'Take in hundreds of hours of video every minute and start any of it playing at once, on any connection.',
    opens: ['resumable-upload', 'work-queue', 'dag', 'abr', 'cdn', 'caching', 'sketches', 'sql-sharding'],
    reuses: ['chunking', 'blob-packing', 'partitioning', 'idempotency'] },
  { id: 'netflix', n: 5, name: 'Netflix',
    q: "Stream to hundreds of millions of screens at peak hour, mostly from Netflix's own boxes inside internet providers.",
    opens: ['control-data-plane', 'edge-fill', 'load-balancing', 'resilience', 'quorums', 'lsm'],
    reuses: ['cdn', 'abr', 'caching', 'partitioning'] },
  { id: 'uber', n: 6, name: 'Uber',
    q: 'Track millions of moving cars and match each rider to a good nearby driver within seconds.',
    opens: ['geo-index', 'gossip', 'log', 'stream', 'matching', 'workflow'], reuses: ['partitioning', 'push', 'caching'] },
  { id: 'ticketmaster', n: 7, name: 'Ticketmaster',
    q: 'Sell 50,000 seats to millions of people who all click in the same second, and never sell a seat twice.',
    opens: ['isolation', 'leases', 'waiting-room', 'rate-limit', 'sagas'], reuses: ['caching', 'work-queue', 'backpressure', 'push', 'idempotency'] },
  { id: 'gfs', n: 8, name: 'Google File System',
    q: 'Keep petabytes safe on thousands of cheap disks that fail every day, while hundreds of clients append to the same files.',
    opens: ['master-metadata', 'wal', 'chain-replication', 'record-append', 'gc'],
    reuses: ['leases', 'blob-packing', 'gossip', 'crash-ordering', 'erasure-coding', 'verification'] },
  { id: 'spanner', n: 9, name: 'Spanner',
    q: 'Run SQL transactions across continents and still read a consistent snapshot of the whole database at any moment.',
    opens: ['consensus', 'clocks', 'mvcc', 'two-phase-commit', 'consistency-models'], reuses: ['wal', 'leases', 'partitioning', 'isolation'] },
  { id: 'aws', n: 10, name: 'AWS: S3, DynamoDB, EC2',
    q: 'Run storage and compute for millions of customers so that no single failure, and no single customer, can take down the rest.',
    opens: ['cells', 'shuffle-sharding', 'static-stability', 'isolation-vm'],
    reuses: ['erasure-coding', 'quorums', 'consensus', 'rate-limit', 'control-data-plane', 'partitioning', 'gossip', 'verification', 'idempotency'] },
  { id: 'databricks', n: 11, name: 'Databricks',
    q: 'Query petabytes of files in object storage as if they were database tables, with transactions.',
    opens: ['mapreduce', 'spark-dag', 'columnar', 'table-log', 'vectorized'],
    reuses: ['dag', 'wal', 'mvcc', 'blob-packing', 'partitioning', 'crash-ordering', 'idempotency'] },
  { id: 'inference', n: 12, name: 'LLM inference at Claude scale',
    q: 'Serve a frontier model to millions of people: stream tokens fast, keep accelerators busy, and never run out of memory mid-answer.',
    opens: ['prefill-decode', 'kv-cache', 'continuous-batching', 'prefix-cache', 'spec-decoding', 'model-parallel', 'llm-routing'],
    reuses: ['content-addressing', 'rate-limit', 'load-balancing', 'push', 'caching'] },
];

const where = id => {
  for (const c of Book.toc) if (c.opens.includes(id)) return c;
  return null;
};

// The cover picture: a box with a detail bubble, opened into the layers inside it.
function legend(L, host) {
  const { S, icon, fig, bubble } = L;
  fig(host, (s, W, H) => {
    const narrow = W < 460;
    const bw = narrow ? W - 40 : Math.min(170, W * 0.34), bh = 64;
    const bx = narrow ? 20 : 18, by = narrow ? 22 : (H - bh) / 2;
    let o = '';
    o += S.rect(bx, by, bw, bh, { rx: 6, class: 'bx f' });
    o += icon.disks(bx + 30, by + bh / 2, 30);
    o += S.text(bx + 56, by + bh / 2 - 3, 'Block store', { class: 't-b' });
    o += S.text(bx + 56, by + bh / 2 + 15, 'one box', { class: 't-dim t-s' });
    // narrow: the bubble sits on the box's lower edge and drops straight into the panel below
    const bubX = narrow ? bx + bw - 28 : bx + bw - 4, bubY = narrow ? by + bh : by - 2;
    const px = narrow ? 20 : bx + bw + 44, py = narrow ? by + bh + 36 : 14;
    const pw = narrow ? W - 40 : W - px - 16, ph = narrow ? H - py - 14 : H - 28;
    o += narrow ? S.line(bubX, bubY + 17, bubX, py, { class: 'ln strong' })
      : S.path(`M${bubX + 12} ${bubY + 10}C${bubX + 30} ${bubY + 20} ${px - 20} ${py + 10} ${px} ${py + 18}`, { class: 'ln strong' });
    o += S.rect(px, py, pw, ph, { rx: 6, class: 'bx' });
    let lx = px, ly = py, lw = pw, lh = ph;
    for (const name of ['Zone', 'Cell', 'Disk']) {
      lx += 10; ly += 24; lw -= 20; lh -= 34;
      o += S.rect(lx, ly, lw, lh, { rx: 4, class: 'bx thin' });
      o += S.text(lx + 8, ly - 7, name, { class: 't-s t-dim' });
    }
    const n = Math.max(3, Math.min(8, Math.floor((lw - 16) / 44)));
    const cw = (lw - 16) / n;
    for (let i = 0; i < n; i++) o += S.rect(lx + 8 + i * cw, ly + 10, cw - 4, Math.max(16, lh - 20), { rx: 2, class: i === 2 ? 'bx on' : 'bx f' });
    o += S.text(lx + 8 + 2 * cw + (cw - 4) / 2, ly + 10 + Math.max(16, lh - 20) / 2 + 5, 'h3', { class: 't-m', 'text-anchor': 'middle' });
    o += bubble(bubX, bubY, '7', '1', 'dropbox-store', 17);
    s.innerHTML = o;
  }, { height: w => w < 460 ? 290 : 210, label: 'A block store box with a detail bubble, opened into a zone, a cell, a disk and the blocks on it.' });
}

// Where a reader stands in one system: lessons read, and where to pick up.
const standing = c => {
  const p = Book.progress ? Book.progress(c.id) : { done: [], last: null, n: 0 };
  const read = p.done.filter(id => id !== c.id + '-plan').length;
  const started = !!p.last && (p.n > 0 || p.done.length > 0), finished = !!c.lessons && read >= c.lessons;
  return { read, started, finished, href: started && !finished ? '#' + p.last : '#' + c.id, n: p.n };
};

Book.contents = {
  mount(root, L) {
    const { esc } = L;
    const toc = Book.toc, first = toc.find(c => c.ready), st = standing(first);
    const go = st.finished ? `Read ${esc(first.name)} again` : !st.started ? `Start with ${esc(first.name)}`
      : st.n ? `Continue ${esc(first.name)}, lesson ${st.n}` : `Continue ${esc(first.name)}`;
    // on an iPhone or iPad, say how to keep the course for offline study, or that it is kept
    const off = Book.offline || {}, ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const hint = off.installed && off.installed() ? (off.saved && off.saved() ? 'Saved on this device: the course opens without a connection.' : '')
      : ios && off.canKeep && off.canKeep() ? 'To study offline, add the course to your Home Screen: tap Share, then Add to Home Screen.' : '';
    const route = toc.map(c => {
      if (!c.ready) return `
      <li class="stop" id="stop-${c.id}"><span class="bubble" aria-hidden="true"><b>${c.n}</b><b></b></span>
        <div><h3>${esc(c.name)}<span class="st">Being drawn</span></h3><p class="q">${esc(c.q)}</p></div></li>`;
      const s = standing(c), pct = Math.round(100 * s.read / c.lessons);
      return `
      <li class="stop ready" id="stop-${c.id}"><span class="bubble" aria-hidden="true"><b>${c.n}</b><b>1</b></span>
        <div><h3><a href="#${c.id}">${esc(c.name)}</a></h3><p class="q">${esc(c.q)}</p>
          <div class="meta"><span class="meter" aria-hidden="true"><i style="width:${pct}%"></i></span>
            <span class="dim">${s.read} of ${c.lessons} lessons read, about ${c.minutes} minutes in all</span>
            <a class="btn sm primary" href="${s.href}">${s.finished ? 'Review' : s.started ? 'Continue' : 'Start'}</a></div></div></li>`;
    }).join('');

    root.innerHTML = `
<section class="bp band" id="cover">
  <div class="wrap cover">
    <div>
      <h1>Every Box Opens</h1>
      <p class="thesis">System design as a set of drawings. Start from the whole system, then open one box at a time until you could build what is inside it.</p>
      <div class="go"><a class="btn primary" href="${st.href}">${go}</a><a class="btn" href="#contents-how">How the course works</a></div>
      ${hint ? `<p class="hint">${hint}</p>` : ''}
    </div>
    <figure class="legend-fig">
      <div id="cv-legend" role="presentation"></div>
      <figcaption>Every box on a site plan carries a detail bubble: the lesson that opens it, over the system’s number. Detail 7 of system 1 opens Dropbox’s block store, and inside it you keep opening until you reach bytes on a disk.</figcaption>
    </figure>
  </div>
</section>
<section class="band" id="contents-route">
  <div class="wrap">
    <h2>Twelve systems, in reading order</h2>
    <p class="lede">Each system is a short course of its own: an overview, then one lesson per box. Later systems reuse the building blocks earlier ones opened.</p>
    <ol class="route">${route}</ol>
  </div>
</section>
<section class="band" id="contents-how">
  <div class="wrap">
    <h2>How each system is taught</h2>
    <p class="lede">The same order every time, one lesson per screen, so you always know where you are and what comes next.</p>
    <div class="how">
      <div><h3>Overview</h3><p>The whole system on one screen, with a request you can step through from start to finish.</p></div>
      <div><h3>The contract</h3><p>What the system promises its users, and for each promise the boxes that keep it, what it assumes and how a breach is caught.</p></div>
      <div><h3>The numbers</h3><p>The arithmetic that decides the design: what each tier is sized by, and how many machines that means.</p></div>
      <div><h3>The details</h3><p>Each box opened: its data structures, messages and rules, at the depth you would need to build it.</p></div>
      <div><h3>Breaking it</h3><p>Cut the power at every step of a write, then break one part at a time, and see which rule keeps each promise.</p></div>
      <div><h3>What you can build</h3><p>The building blocks you now own, what the real system adds, and the sources behind every fact.</p></div>
    </div>
    <p class="fine">Facts come from published papers, engineering blogs and public documentation, cited at the end of each system. Where a company has not published a detail, the lesson carries a <span class="tag rec" style="margin:0">Reconstruction</span> tag: a design that works, not a claim about theirs. Your place in each course is remembered in this browser only.</p>
    <p class="row"><a class="btn" href="#parts">Open the parts bin</a><span class="dim">Every building block, and the system where it opens.</span></p>
  </div>
</section>`;
    legend(L, root.querySelector('#cv-legend'));
  },
};

Book.parts = {
  mount(root, L) {
    const { esc } = L;
    const toc = Book.toc;
    const head = toc.map(c => `<th scope="col" class="${c.ready ? 'red' : ''}">${c.ready ? `<a href="#${c.id}" title="System ${c.n}: ${esc(c.name)}">` : `<span title="System ${c.n}: ${esc(c.name)}">`}` +
      `<span class="vt">${c.n}&nbsp;${esc(c.name.split(':')[0])}</span>${c.ready ? '</a>' : '</span>'}</th>`).join('');
    const rows = Book.groups.map(([g, gname]) => {
      const list = Book.blocks.filter(b => b[1] === g);
      return `<tr class="grp"><th colspan="${toc.length + 1}" scope="rowgroup"><span class="gn">${esc(gname)}</span></th></tr>` + list.map(([id, , name]) => {
        const home = where(id);
        const link = home && home.ready && home.at && home.at[id] ? `<a href="#${home.at[id]}">${esc(name)}</a>` : esc(name);
        const cells = toc.map(c => {
          const o = c.opens.includes(id), r = c.reuses.includes(id);
          const lab = o ? `Opened in system ${c.n}` : r ? `Reused in system ${c.n}` : '';
          return `<td class="${c.ready ? 'c-now' : ''}">${o ? `<span class="dot o" title="${lab}" aria-label="${lab}"></span>` :
            r ? `<span class="dot r" title="${lab}" aria-label="${lab}"></span>` : ''}</td>`;
        }).join('');
        return `<tr><th scope="row" class="b">${link}</th>${cells}</tr>`;
      }).join('');
    }).join('');
    root.innerHTML = `
<section class="band" id="parts-bin">
  <div class="wrap">
    <h1 style="font-size:clamp(32px,4.4vw,44px)">The parts bin</h1>
    <p class="lede">Each building block is opened once, in the first system that needs it, and reused after that. A carmine dot marks where a block is opened; a ring marks where it comes back. Opened blocks link to the lesson that explains them.</p>
    <div class="chips" style="margin:16px 0 8px"><span class="chip"><span class="dot o"></span>Opened here</span><span class="chip"><span class="dot r"></span>Reused here</span></div>
    <div class="mx-wrap"><table class="mx"><thead><tr><th scope="col" class="b"><span class="dim">Building block</span></th>${head}</tr></thead><tbody>${rows}</tbody></table></div>
    <p style="margin-top:22px"><a class="btn" href="#contents">Course home</a></p>
  </div>
</section>`;
    // vertical column heads
    for (const el of root.querySelectorAll('.vt')) {
      el.style.writingMode = 'vertical-rl';
      el.style.transform = 'rotate(180deg)';
      el.style.display = 'inline-block';
      el.style.whiteSpace = 'nowrap';
      el.style.padding = '2px 0';
    }
  },
};
})();
