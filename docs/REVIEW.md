# Review log

Each review pass reads a sheet against the rubric below, records what it finds, and closes every
finding in the same change. A pass that finds nothing significant ends the loop for that sheet.

## Rubric

**Guarantees**

- **R1** The sheet states its contract: each promise in one plain sentence, numbered G1 … Gn.
- **R2** Every promise names the mechanism that keeps it and links to the plate that draws it.
- **R3** Every promise states what it assumes (holds while) and what it does not cover (not promised).
- **R4** Every promise names how a violation is caught, and every plate says which promises it keeps.

**Failure modes**

- **R5** Every multi-step write path is crash-tested at every step: the state left behind, the
  recovery, and what breaks if the ordering rule is reversed.
- **R6** Every component failure shows its blast radius, how it is noticed, how it recovers, and
  which promise survives.
- **R7** Races (collection against upload, failover against replication, retry against commit) are
  drawn, not just named.
- **R8** Durability is computed, not asserted: redundancy, repair time, failure rate, independence.
- **R9** The assumptions behind the arithmetic (independent failures, correct software) have their
  own defences on the sheet.
- **R14** Every bound a promise relies on (a timeout, a grace period, a replication delay, a repair
  time) is either enforced or measured with an alarm, and the sheet says which.
- **R15** Every check-then-act that spans two machines names what closes the gap between the check
  and the act: one transaction, a row both sides must touch, a fence, or a wait longer than the act.

**Truth**

- **R10** Every fact has a source on the sheet; anything a company has not published carries a
  reconstruction tag.
- **R11** Numbers in figures are computed by the page and spot-checked by a script.

**Form**

- **R12** Visual first: each new idea is a figure or an interaction; a note is at most two sentences.
- **R13** Each lesson reads on its own at 390, 720 and 1280 px (light only, since the course
  restructure); nothing under 13 px; controls at least 40 px tall; no page-level overflow; no
  console errors; no "above" or "below" that points into another lesson.
- **R16** A lesson is read in beats: one stage item at a time and the words for one step in the
  panel, about 20 beats a lesson and at most about 60 words a beat. Every part a beat lights is in
  view between the course bar and the panel, and the panel's words fit without scrolling on a phone
  held either way (390 × 844, 844 × 390) and on laptops (1280 × 800 to 1512 × 982). Controls show
  only on a try-it beat.

## Sheet 1, Dropbox: pass 1

| # | Rubric | Finding | Resolution |
| --- | --- | --- | --- |
| F1 | R1–R4 | The sheet never says what Dropbox promises, so mechanisms float free of the guarantees they keep. | New plate 1, *The contract*: seven promises, each with the boxes that keep it, what it assumes, what it does not cover, how a violation is caught, and where it is tested. |
| F2 | R5 | The save path is never crash-tested step by step, and the sheet never shows what breaks if an ordering rule is reversed. | New plate 11, *Pull the plug*: nine crash points, each drawn as the state left behind, after recovery, and with the rule broken. |
| F3 | R7 | Lost acknowledgement: as drawn, a commit retried after a lost “ok” is refused by the revision check and becomes a conflict with itself. | Commits carry a request id; a repeated id gets the first answer. Commit SQL, commit notes, crash point 5. |
| F4 | R7 | Garbage collection races uploads: between put and commit, h3 is a block nothing points at. Nothing says why it survives. | Collection waits days and commits recheck. Commit notes, crash point 3, failure “GC meets a slow upload”. |
| F5 | R7 | Metadata failover says “promote a replica” without the two rules that make it safe: acknowledge only after a replica has the commit, and fence the old primary. Without them saves vanish and entry numbers repeat. | Failure rewritten; crash point 4; journal note. |
| F6 | R5 | The device never says when it saves its cursor. Saved before applying, a crash skips changes forever. | Crash point 9; journal note. |
| F7 | R3 | Cursors can expire; the journal is not infinite. | Journal note; failure “A phone stays offline for three months”. |
| F8 | R4 | The notification server’s `head` map is local. After a restart or a missed publish it would answer “no changes”. | Push spec loads heads from metadata and reloads on a gap; the long-poll timeout bounds the delay; crash point 7. |
| F9 | R8 | Durability is asserted (“about 27 nines”), never computed; repair speed and independence are invisible. | New plate 9: a Markov estimate of nines against rebuild time for three schemes, one zone and two; a rack-placement figure. |
| F10 | R9 | The checkers that test the guarantees get one line in the summary. | Plate 9 draws Pocket Watch’s checkers along one block’s life. |
| F11 | R5 | Three trees: “a crash just means you plan again” is stated, not shown. | *Crash and restart* control re-plans from the trees mid-run. |
| F12 | R4 | Plates don’t say which promise they keep. | “Keeps” chips on each plate header, linking to the contract. |
| F13 | R6 | Break-it captions have no detection, the list is flat, and failures don’t map to promises. | Failures grouped; each caption gives what happens, how it is noticed, the rule and the promises kept; five new failures. |
| F14 | R10 | New facts need sources. | Pocket Watch checkers, cross-zone window, 27 vs 12 nines, cursor reset, Cowling’s remark on bugs and operators: all cited. |
| F15 | R1 | Cover: “How each sheet is drawn” omits the contract and crash testing; the parts bin lacks crash-safe ordering, idempotent retries and verification. | Cover and parts bin updated. |
| F16 | R12 | The commit lane is called “Blocks” while the site plan says “Block service”. | Lane renamed. |
| F17 | R5 | The store’s write path never says what happens when one node of a volume misses the write. | Write-path step and note. |
| F18 | R4 | End-to-end integrity: the receiving device’s own hash check is not mentioned. | Blocks plate note. |
| F19 | R3 | Atomicity is per file; a folder of files saved together is not atomic. | Stated as a limit of G2. |
| F20 | R7 | A new device’s listing and its cursor must come from one snapshot, or a change can fall between them. | Journal note. |

## Sheet 1, Dropbox: pass 2

| # | Rubric | Finding | Resolution |
| --- | --- | --- | --- |
| F21 | R4 | The journal, store and trees plates keep G2 by the contract’s own list, but their headers did not say so. | Keeps chips added. |
| F22 | R4 | The contract’s hand-kept “Tested in” lists had drifted from the crash points and failures. | Derived from them by `testsOf`, so they cannot drift. |
| F23 | R3 | G1’s assumptions left out the second before a new block reaches the other zone. | Added to *Holds while*. |
| F24 | R9, R14 | The cross-zone copy can fall behind with nothing failing, quietly voiding the one-second assumption. | New failure “The copy to the other zone falls behind”: an alarm on lag, the Cross-zone Verifier, and the rule that every bound is measured. |
| F25 | R7 | A commit retried after its request id expired was unaccounted for. | Crash point 5: the three trees’ same-bytes rule still recognises the edit as its own. |
| F26 | R5 | Re-encoding never said when the copies may go. | Store note: coded fragments are written and checked before any copy is deleted. |
| F27 | R2 | G4’s “apply, then save the cursor” linked to the crash plate instead of the plate that states it. | Linked to the journal. |
| F28 | R5 | The commit spec never performed the blocks-first check the plate relies on. | `block_index.lacks` before the transaction, answered with `need`. |
| F29 | R7, R4 | The claim that a lost notification costs at most one timeout did not hold: a publish lost without a visible gap left the notification server answering “no changes” from a stale head until the next change. | The server rereads the head before it answers “no changes”; publishes come from a journal tailer; a head never moves back. Crash point 7, push notes and spec, G4 *Caught by*. |
| F30 | R7, R15 | Collector against commit was a check-then-act race: a commit could check a block, the collector delete it, and the commit land naming nothing. An idempotent put of a doomed block did nothing to save it. The race was named, never drawn. | Deletion in two steps a day apart (mark, recheck, delete only if still marked); a put clears the mark; a commit treats a marked block as missing and starts over if its check is over a minute old; a partial scan deletes nothing. New figure on plate 4 draws three orders of events, including the broken one. G7 and failure “GC meets upload” rewritten. |
| F31 | R3, R6, R14 | “Promote a replica” is unsafe with several replicas, and the shard’s behaviour with no replica to confirm was unstated. MySQL’s semi-synchronous replication falls back to asynchronous after a timeout. | Promote the replica furthest ahead; with no replica, refuse commits. Crash point 4, journal note, failover failure, new failure “No replica can confirm a commit”. Source added. |
| F32 | R5 | Rename is atomic but not durable: after a power cut some file systems keep the rename but not the bytes, and the planner would upload the damage as an edit. | Flush, then rename, then advance Synced: crash point 8, G2, the trees note and failure 2. Source added. |
| F33 | R7 | A file still being written while it uploads yields a version that never existed. | New failure “An app is still writing the file as it uploads”; G2 *Holds while*. |
| F34 | R3 | Cursor expiry was blamed on trimming replaced entries, which never needs a reset. The real cause is dropping old deletion records. | Journal note and spec; the offline failure now also says why the reset merge is safe (the Synced tree). |

## Sheet 1, Dropbox: pass 3

Read each promise end to end, from mechanism to every way it can break, and checked R14 and R15
across the sheet.

| # | Rubric | Finding | Resolution |
| --- | --- | --- | --- |
| F35 | R15, R7 | A download checks nothing before it renames: an edit you save while it downloads is overwritten. | A download is a compare-and-swap: replace the file only if it still matches Synced. New failure, trees note, G3 *Kept by*. |
| F36 | R9 | The sheet quotes Cowling on operator error but gives operators no defence. | New failure “An operator sends the wrong rack to be wiped”: drain before wipe, trash before reuse. |
| F37 | R14 | Repair time is an input to the durability numbers but nothing watches it. | The disk failure’s *Noticed by* now includes an alarm when repairs fall behind. |

Bounds on the sheet and how each is held (R14): long-poll timeout, enforced and followed by a
check; cross-zone copy, measured; collector wait against commit deadline, both enforced; request
ids kept a day, backed by the same-bytes rule; cursor lifetime, enforced by `reset`; replica
confirmation, enforced by refusing commits; repair time, measured.

Check-then-act gaps (R15): revision check and request ids, one transaction; put, hash check before
the index row in one service; commit against collector, a mark on the shared row plus a wait;
failover, fence then promote; long-poll, one server checks and parks the request in one step;
upload, before-and-after check of the file; download, compare-and-swap against Synced.

## Sheet 1, Dropbox: pass 4

Proofread every passage changed in passes 2 and 3 against the rest of the sheet (site plan steps,
crash points, failures, contract, specs), and walked each interleaving of the collector race,
including a put and a delete reaching the same row at once: the conditional delete and the
mark-clearing put are both compare-and-swaps on that row, so exactly one wins.

| # | Rubric | Finding | Resolution |
| --- | --- | --- | --- |
| F38 | R10 | Two plate tags did not cover new material: the journal’s replication rules, and the trees plate’s flush and download check. | Tags now say these are a reconstruction and common practice. |

Nothing significant remains for sheet 1. Verified at 390, 720 and 1280 px in light and dark: no
console errors, no page overflow, no text under 13 px, every control at least 40 px tall, every
in-page link resolves, and every crash point, failure and race ordering was driven to its end.


## Sheet 1, Dropbox: pass 5, read in beats

The sheet was rewritten as 15 lessons and 254 beats after the reader found the scrolling plates
hard to follow: too much on the page at once, and no clear order to read it in. Each beat now
shows one item and says one thing; Next is always in the same place. This pass walked every beat on
phones held both ways and on laptops, and drove every try-it control to its ends.

| # | Rubric | Finding | Resolution |
| --- | --- | --- | --- |
| F45 | R13 | After a lesson read in beats, the panel stayed on screen over lessons without beats on every layout that puts it in a column (a laptop, a phone on its side): a later `display:flex` beat the rule that hides it. | The rule that hides it wins. A smoke test walks from a beat into every crawler lesson and back at 390 × 844, 844 × 390 and 1280 × 800. |
| F46 | R16 | On a phone, the scroll after a beat read the course bar where it was drawn while it was still sliding: a lit arrow ended under the returning bar (the collector, 844 × 390), and a lit box behind the panel (break 17, 375 × 667). | The scroll reads the bar's state from its class, and counts on the bar stepping aside when the scroll goes down past 140 px. |
| F47 | R13 | Kicks, recap headings and the Rule tag were 12.5 px; the chunk strip's label was 12 px. | All 13 px. |
| F48 | R13 | The journal strip drew its “…” 11 px outside the figure when its boxes filled the width exactly (470 px, a phone on its side). | The strip keeps the ellipsis's full width free. |
| F49 | R13 | The notice of a newer version covered the panel's Next. | It sits above the panel at the foot of the screen, and over the stage beside a column. |
| F50 | R16 | On the shortest phones on their side (667 × 375) the words of 19 beats ran past the column, with nothing to show there was more. When the course bar stepped aside, the column left an empty band where it had been. | Smaller type under 420 px tall; the column climbs into the bar's room; words that still run past fade at the panel's foot until scrolled to the end. Six beats still scroll at 667 × 375 and five at 375 × 667; none at 390 × 844, 812 × 375, 844 × 390 or the laptops. |
| F51 | R13 | The course, review and offline tests still read the scrolling layout: the end card from the first screen, the bar stepping aside on a long page, a short lesson counted once scrolled. | They drive beats: Back returns to the beat the reader left, focus follows to the next lesson, the list is modal from both of its buttons, a lesson counts once its last beat is reached, and the bar steps aside on a beat taller than the screen. |

Verified with the walk at 375 × 667, 390 × 844, 667 × 375, 812 × 375, 844 × 390, 1280 × 800 and
1512 × 982 (no page errors, no lit part out of view), and with the sheet, course, review, offline
and multi-system tests.

## Sheet 2, Web crawler: pass 1

Read against the rubric, then each promise end to end with R14 and R15 across the sheet.

| # | Rubric | Finding | Resolution |
| --- | --- | --- | --- |
| F39 | R7, R14 | A fetch that hangs past its URL’s lease would let a second fetcher ask the same host for the same page. | A one-minute fetch timeout inside a five-minute lease, and every expired lease alarmed. Frontier note, new failure “A fetch outlives its lease”. |
| F40 | R15, R6 | A dead machine’s hosts passed to others once it was “known to have stopped”, without saying how that is known; a machine cut off but alive could keep fetching. | Each machine fetches only under a lease on its share of the ring; hosts move once the lease and the fetch timeout have run out. G1 *Holds while*, split notes, failure “A machine dies”. |
| F41 | R15, R5 | Storing once across machines was a check-then-act with no owner: two machines could each miss the other’s digest. Registering a digest before its record was on disk would let a revisit point at nothing. | One owner per digest; data, then pointer. Copies stored in the same instant are both kept, as G5 *Not promised* now says. Store notes; the plate’s tag marks the index a reconstruction. |
| F42 | R10 | A load-balance figure attributed to UbiCrawler could not be checked against the paper. | Removed; the note says only what the ring figure shows. |
| F43 | R11 | The backpressure model’s sizes (a page, a URL, the rest of the crawler, both limits) were hidden in code. | Stated in the figure’s caption. |
| F44 | R12 | A failure pill said “asked once a minute” where its text says every 50 seconds, and the ring’s “least possible” move count could be beaten by chance. | Pill corrected; the readout gives a fair share instead. |

Bounds on the sheet and how each is held (R14): the politeness gap, enforced on the monotonic
clock and capped at 30 seconds; a robots.txt copy’s age, enforced when a URL is fetched; the URL
lease against the fetch timeout, both enforced, expiry alarmed; the ownership lease, enforced by its
holder and waited out by the next owner; DNS time-to-live, enforced by the cache; site budgets and
queue limits, enforced; frontier disk, measured with an alarm at 80%.

Check-then-act gaps (R15): seen test and enqueue, on the one machine that owns the host, in
batches whose sort merges duplicates; robots.txt check and fetch, one machine, the day-old window
accepted by G2; digest check and store, one owner per digest, data then pointer, same-instant
copies accepted; host hand-over, a lease waited out and the ring’s version in every hand-over;
links between machines, resent until acknowledged into a seen set that ignores repeats.

Verified with the sheet test on phones at 320 and 390 px, landscape at 844 × 390 and 750 × 342,
and desktops at 720 and 1280 px: no page errors, no sideways scroll, no SVG text overlapping or
outside its figure, nothing under 13 px, controls at least 40 px tall, every stepper, button and
slider driven to its ends. Figure numbers were spot-checked by hand: the frontier runs, the
backpressure crash and stall times, the Bloom filter rates and the simhash distances.

## Sheet 2, Web crawler: pass 2, read in beats

Rewritten for R16 the way Dropbox was: 16 lessons and 249 beats where there were 12 scrolling
lessons. Four lessons that ran past 20 beats were split: the frontier's queues, robots.txt, the
Bloom filter, and links and restarts each have a lesson of their own. Every beat shows one item and
says one thing, and every number a beat quotes was read off the figure in its beat's state. This pass
walked every beat on phones held both ways and on laptops, and looked at a sample of beats in each
lesson at 390 × 844 and 1280 × 800.

| # | Rubric | Finding | Resolution |
| --- | --- | --- | --- |
| F52 | R16 | Guided beats leaned on controls they hide: the robots.txt figure did not show what the request for the file returned or which path was being judged; the link being cleaned was only in the input box; a WARC record's header showed only after a record was picked. | The robots.txt figure draws the answer and the path; a line shown only on guided beats (`g-only`) gives the link being cleaned; the header has a stage item of its own. |
| F53 | R16 | The break-a-part beats ran to 80 words and took 46% of a phone's screen. | Trimmed to about 60 words; “A machine dies” and “A fetch outlives its lease” take two beats each. The longest beat is now 68 words, and the panel takes at most 43% of a 390 × 844 screen. |
| F54 | R12 | On a laptop the site plan's “Node 7” had no subtitle (it did not fit), so the box was a bare name until lesson 11. | “another crawler”, which fits in every laptop layout tested. |
| F55 | R11 | The robots.txt figure still drew the five rules when the site had no robots.txt (a 404) or it was lost after too many redirects, beside a verdict of “no rules”. | An empty dashed frame that says there are no rules. A 5xx or a timeout keeps the rules, dimmed: they exist but are unknown. |
| F56 | R12 | Backpressure: “out of memory at 0:04” was centred on its cross at the left edge and ran across the memory line; “stuck at 1:03” sat on the rising line. | Near an edge the label sits beside its cross, and above it wherever the 16 GB line leaves room. |
| F57 | R11 | With 16 points per machine, removing D left one machine 27 of the 48 hosts (an even share is 16) while the beats said the points even out the shares: an unlucky draw shown as the typical one. | 32 points per machine. Every scenario now lands where chance puts it: the busiest of four machines owns 16 hosts, and 48 hosts placed at random give 15.65 on average. The beats quote the new numbers. |
| F58 | R16 | Going back up to a lit part scrolled only until the part showed, so the second link to clean appeared without the line that names it. | When the page scrolls up anyway, it shows the item from its start if the lit part still fits. |
| F59 | R16 | On a phone on its side (812 × 375, 844 × 390), “hash mod N” lit the 40 hosts that move and their count. They fit on the screen only while the course bar was away, and scrolling up to them brings the bar back, so the page showed the count alone and 28 lit cells stayed above the screen. | Under 560 px tall the host grid takes twelve smaller cells a row, and the hosts that moved fit under the bar with their count. |
| F60 | R12 | The backpressure chart drew the machine's 16 GB limit in carmine on every beat, so it competed with whatever the beat lit, and the scroll after a beat chased it (375 × 667). | The limit is a threshold, drawn in ink. Carmine marks only the crash or stall that meets it. |
| F61 | R13 | With 32 points a machine (F57), letters beside the ring's points reached past the figure's top, bottom and left edges: a letter sits 22 px out from the ring, and the figure left 20 px around it. The sheet test caught it. | 32 px of room around the ring; a letter that would touch another is left out. |

The stepper's ride-along scroll and its sticky styles were left in both sheets, though beats now
step every stepper and hide its buttons. They are removed, so later sheets do not copy them. Each
sheet's own styles now sit in its marked block at the end of `css/book.css`, as the README asks.

Verified for both sheets with the walk at 375 × 667, 390 × 844, 667 × 375, 812 × 375, 844 × 390,
1280 × 800, 1440 × 900 and 1512 × 982: no page errors and no lit part out of view. The crawler's
words still scroll in the panel on one beat at 375 × 667 and four at 667 × 375, Dropbox's on five
and six; on none at the other sizes. Also with the sheet test for both sheets (no hard findings),
the course test at 390 by touch, 720, 1280 and 1512, the review checks at 390, 1280 and 1536, and
the offline, multi-system and route tests.
