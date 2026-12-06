# Every Box Opens

A visual course on system architecture. Each system is drawn as an architect's sheet and taught
one lesson per screen: an overview with a site plan of the whole system, then one lesson per box,
opening it down to the data structures, messages and rules you would need to build it.

Each lesson is read in beats. The stage shows one thing at a time (a figure, a table, a rule) and a
panel holds the words for that beat with one button, Next, that moves on. On a phone the panel sits at
the foot of the screen; on a wide screen, or a phone on its side, it is a column beside the stage.

Static files, no build step: the published files are the source. It is also an installable web
app: add it to a phone's home screen and it opens full screen and works offline.

Live: https://akarshg14.github.io/every-box-opens/ (GitHub Pages, deployed from the branch
`claude/sheet-1-dropbox` on every push).

## Run it

```sh
python3 -m http.server 8765
# open http://127.0.0.1:8765/index.html
```

## Layout

| File | What it holds |
| --- | --- |
| `index.html` | Shell: header, view, footer; loads the kit and the contents, then `Book.start()` |
| `css/book.css` | Light only: tokens (white paper, drafting-paper grid, prussian line work, carmine redline), the course bar, the lesson list, the lesson end, widgets |
| `js/core.js` | Drawing kit (`S`, `icon`, `route`, `head`, `bubble`), `fig`, `stepper`, `token`, SHA-256, `beats`, and the course router: one lesson per screen, the beat panel, the lesson list, the next-lesson card, progress |
| `js/contents.js` | Building blocks (in groups), the route of 20 systems in reading order, the course home and the parts bin |
| `js/chNN-*.js` | One system each, loaded on first visit; calls `Book.register({ id, n, title, sections, parts, mount })` |
| `sw.js` | Service worker: keeps the whole course on the device as one set of files; lists every file in `FILES` |
| `manifest.webmanifest`, `icons/` | The installed app: name, home-screen icons, full-screen display |
| `fonts/` | Literata and IBM Plex Mono (latin and latin-ext), served with the course; SIL Open Font License |
| `.nojekyll` | Tells GitHub Pages to serve the files as they are |
| `docs/REVIEW.md` | The review rubric for guarantees and failure modes, and every finding with its fix |
| `tests/` | The browser tests, run with Node and Playwright (see Tests) |

## Routes

| Hash | Shows |
| --- | --- |
| `#contents` (or none) | Course home: start or continue, the route of systems, how each is taught |
| `#parts` | The parts bin: every building block and where it is opened and reused (`#contents-parts` still works) |
| `#dropbox` | A system's overview lesson |
| `#dropbox-journal` | One lesson: the `<section>` with that id, shown on its own |
| `#dropbox-plug-4` | One beat: the lesson holding the beat with that id opens at that beat (otherwise the lesson whose id is the longest prefix, at the beat whose item holds that element) |

Progress (the last lesson open, the beat reached in each lesson, and the lessons read) is kept in
`localStorage` under `every-box-opens:progress`, as a convenience only: the course works the same
without it. A lesson counts as read when its last beat shows. Opening a lesson again resumes at the
beat where it was left, unless it was finished; Back from the next lesson lands on its last beat.
The arrow keys move between beats.

## Offline and updates

`sw.js` keeps the course as one complete set of files. Every launch, and every return to the app
after five minutes, it fetches the text files again in the background. If anything changed, the new
set waits and the page offers to reload; the new set takes over at that reload or the next launch,
so a page never mixes two versions. The service worker only runs as the top page on https (or on
this machine), never inside a frame that embeds the course.

When you add a file the course loads (a new system, a font, an icon), add it to `FILES` in `sw.js`.

## Install on a phone

iPhone or iPad: open the live address in Safari, tap Share, then Add to Home Screen. Open it once
from the Home Screen while online; after that it works without a connection. Android: Chrome offers
Install app from its menu.

## The route

`Book.toc` in `js/contents.js` is the reading order. Each system `opens` the building blocks it is the
first to need and `reuses` blocks opened earlier, so its place on the route is after every system it
reuses from. Every block is opened by exactly one system. The home page, the lesson list ("System n
of N") and each sheet's "Comes back in" lists are drawn from this data, so adding or moving a system
is one edit there. A system that is not written yet shows as "Being drawn"; links to it land on its
stop on the course home.

## Adding a sheet

1. In `js/contents.js`, set `ready: true`, `file`, `lessons`, `minutes` and `at` (block id → lesson anchor) on the system's entry,
   and add the file to `FILES` in `sw.js`, on its own line in route order.
2. Write `js/chNN-name.js`: one `<section class="lesson" id="name-…">` per lesson (the first is the overview),
   one function per figure, and `Book.register(...)` with `sections` (every lesson, in order, with a
   short label) and `parts` (lessons grouped under headings for the lesson list and progress bar).
   Anchors are plain `#name-part` hashes. Each lesson must read on its own: link to another lesson
   by name instead of saying "above" or "below".
   - The stage holds items marked `data-it`: an `intro` (part, title, a one-sentence lede, what the
     lesson covers), the figures, and a `recap` (what to remember, the promises the lesson keeps, its sources).
   - `L.beats(section, list)` gives a lesson its beats, in order: `{ it, text, kick, kind, go, id }`. `it` names
     the item to show, `go()` puts the figure in that beat's state (a setter the sheet exposes, never a
     simulated click), `kind: 'rule'` marks a rule and `kind: 'try'` hands the reader the figure's controls.
     An `id` makes the beat a deep link.
   - A figure's own controls carry `g-hide`: hidden on a guided beat, shown on a "Try it" beat. What only a
     guided beat needs (the link being cleaned, when its input box is hidden) carries `g-only`. A stepper's
     buttons (`…-steps`) and a scenario switch (`…-scen`) are always hidden; beats drive them.
   - `L.kit({ sections, parts, chip })` gives a sheet its lesson helpers: `LN` (a lesson's number), `partName`,
     `lessonLink`, `tested`, and the `lesson`, `intro` and `recap` markup. `L.seqBeats` turns a sequence
     diagram's rows into beats, `L.pressIn` and `L.stepTo` set a scenario switch or a stepper, and
     `L.nextBeat(sys)` is a summary's last beat.
   - Keep a lesson to about 20 beats (split it if it grows), and a beat's words, kick included, to about
     60, so they read on a phone without scrolling the panel.
   A sheet's own styles go in one block at the end of `css/book.css`, between `/* sheet NN: name */` and
   `/* end sheet NN */`, before the touch rules that must stay last; every selector in it names the sheet's prefix.
3. Link between systems with the helpers in `js/contents.js`, never with hard-coded numbers or anchors:
   `Book.blockLink(id)` (where a block is explained; until its system is written, its stop on the course home),
   `Book.laterChips(id, sys)` (the later systems that bring a block back) and `Book.nextSheet(sys)` (the box that
   ends a sheet; in a lesson read in beats it is the summary's last beat, and the panel's button goes on to
   the next system). The overview says `System n of ${Book.toc.length}`, not a number.
4. Every block a sheet `opens` gets a plate; every fact gets a source on the sheet; anything not
   published by the company carries a reconstruction tag.
5. State the sheet's contract (G1 … Gn) and test it: every crash point and failure names the
   promises it keeps, and the contract derives its *Tested in* lists from them. Review the sheet
   against the rubric in `docs/REVIEW.md` until a pass finds nothing significant.

## Conventions

- Figures draw at real pixel size through `fig(host, draw, { height })` and must read at 360, 720 and 1280 px. A figure in a hidden lesson draws when the lesson is shown.
- One lesson per screen: every lesson ends with the next-lesson card; a stepper stops when its lesson is left.
- The beat panel: at the foot of the screen on a phone held upright; a column on the right at 1100 × 600 and
  up, and on a phone on its side (640 wide, under 560 tall), with Next at its foot. Words that run past the
  panel scroll inside it and fade at its foot until scrolled to the end. On a phone or tablet the course bar
  steps aside as the page scrolls down past 140 px and returns as it scrolls up; the side column climbs into
  the room it leaves. When a beat lights part of a figure, the page scrolls so the lit part sits between the
  course bar and the panel, counting on the bar stepping aside when that scroll goes down far enough (the bar's
  state comes from its class, never from where it is drawn, which may still be sliding). Carmine marks only
  what is lit or broken; a pressed control is washed blue.
- Labels never sit under a line or another label; nothing below 13 px; every control is at least 40 px tall.
- Touch comes first on a phone (`pointer: coarse`): every target is at least 44 px, and those rules sit at the end of
  `book.css` so no later rule of the same weight shrinks them. A small SVG target (a 28 px bubble, a timeline
  number) gets a transparent hit square inside its link, kept clear of its neighbours. Hover styles live
  inside `@media(hover:hover)`, so a tap never leaves a control looking hovered.
- A stepper's own buttons stay hidden in a lesson read in beats: the beats step it, and each beat scrolls the
  part of the drawing it lights into view (`reveal` in `js/core.js`). Going back up, the page shows the item
  from its start when the lit part still fits, so what leads into it stays in view. A chart that takes drags
  keeps vertical swipes and pinch zoom for the page.
- Test on phones by touch at 320, 360, 375, 390 and 393 px wide, in landscape at 844 × 390, 812 × 375, 750 × 342
  and 667 × 375, and on laptops at 1280 × 800, 1440 × 900 and 1512 × 982.
- Beats carry the explanation: one beat per step, written as a sentence a reader can act on, and every number
  a beat quotes is the one its figure shows.

## Tests

The browser tests live in `tests/` and serve the repository themselves; they need Node 18 or later and
Playwright with its Chromium (`npm install --no-save playwright && npx playwright install chromium`).
Run them from the repository root. Each prints a JSON report; in a pass, every `fails`, `errs`,
`errors`, `issues` and `hard` list in it is empty.

| Command | What it checks |
| --- | --- |
| `node tests/walk.js <out> <system> 390x844,1280x800 [shots]` | Every beat of a system, Next by Next: page errors, sideways scroll, a lit part left behind the bar or the panel, words that scroll in the panel, controls shown on a guided beat or hidden on a try-it beat, beats over 62 words |
| `node tests/sheet.js <system> [s320,i13,land,landv,d720,d1280]` | Every beat on phones and desktops, with every try-it control driven to its ends: text outside its figure or over other text, text under 13 px, small or covered targets, clipped content, and the sheet's wiring |
| `node tests/course.js <width> [touch]` | The course shell: Next, Back and the arrow keys across lessons, resuming, deep links to beats, the lesson list, progress across a reload, the home page and the parts bin |
| `node tests/review.js <width>` | One check per finding of the course-shell review, so each fix stays fixed |
| `node tests/offline.js` | The installed app: the service worker takes control, the course works with the network off, and a new version waits for a reload |
| `node tests/multi.js` | The paths between systems: the next-system box, block links, the parts bin |
| `node tests/route.js` | The syllabus: every block opens in exactly one system and every reuse points back to it |
| `node tests/beats.js <system> [min-words]` | Not a test: prints every beat with its word count, for writing |

Run a sheet's walk at the sizes listed under Conventions before every push that changes it.
