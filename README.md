# Every Box Opens

A visual course on system architecture. Each system is drawn as an architect's sheet and taught
one lesson per screen: an overview with a site plan of the whole system, then one lesson per box,
opening it down to the data structures, messages and rules you would need to build it.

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
| `js/core.js` | Drawing kit (`S`, `icon`, `route`, `head`, `bubble`), `fig`, `stepper`, `token`, SHA-256, and the course router: one lesson per screen, the lesson list, the next-lesson card, progress |
| `js/contents.js` | Building blocks, the table of contents of 12 systems, the course home and the parts bin |
| `js/chNN-*.js` | One system each, loaded on first visit; calls `Book.register({ id, n, title, sections, parts, mount })` |
| `sw.js` | Service worker: keeps the whole course on the device as one set of files; lists every file in `FILES` |
| `manifest.webmanifest`, `icons/` | The installed app: name, home-screen icons, full-screen display |
| `fonts/` | Literata and IBM Plex Mono (latin and latin-ext), served with the course; SIL Open Font License |
| `.nojekyll` | Tells GitHub Pages to serve the files as they are |
| `docs/REVIEW.md` | The review rubric for guarantees and failure modes, and every finding with its fix |

## Routes

| Hash | Shows |
| --- | --- |
| `#contents` (or none) | Course home: start or continue, the twelve systems, how each is taught |
| `#parts` | The parts bin: every building block and where it is opened and reused (`#contents-parts` still works) |
| `#dropbox` | A system's overview lesson |
| `#dropbox-journal` | One lesson: the `<section>` with that id, shown on its own |
| `#dropbox-plug-4` | Anything inside a lesson: the lesson whose id is the longest prefix opens, then the sheet picks the item and scrolls to it |

Progress (the last lesson open and the lessons read) is kept in `localStorage` under
`every-box-opens:progress`, as a convenience only: the course works the same without it. A lesson
counts as read when its end comes into view after scrolling, or when its next-lesson card is used.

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

## Adding a sheet

1. In `js/contents.js`, set `ready: true`, `file`, `lessons`, `minutes` and `at` (block id → lesson anchor) on the system's entry,
   and add the file to `FILES` in `sw.js`.
2. Write `js/chNN-name.js`: one `<section id="name-…">` per lesson (the first is the overview),
   one function per figure, and `Book.register(...)` with `sections` (every lesson, in order, with a
   short label) and `parts` (lessons grouped under headings for the lesson list and progress bar).
   Anchors are plain `#name-part` hashes. Each lesson must read on its own: link to another lesson
   by name instead of saying "above" or "below".
3. Every block a sheet `opens` gets a plate; every fact gets a source on the sheet; anything not
   published by the company carries a reconstruction tag.
4. State the sheet's contract (G1 … Gn) and test it: every crash point and failure names the
   promises it keeps, and the contract derives its *Tested in* lists from them. Review the sheet
   against the rubric in `docs/REVIEW.md` until a pass finds nothing significant.

## Conventions

- Figures draw at real pixel size through `fig(host, draw, { height })` and must read at 360, 720 and 1280 px. A figure in a hidden lesson draws when the lesson is shown.
- One lesson per screen: every lesson ends with the next-lesson card; a stepper stops when its lesson is left.
- Labels never sit under a line or another label; nothing below 13 px; every control is at least 40 px tall.
- Steppers carry the explanation: one caption per step, written as a sentence a reader can act on.
