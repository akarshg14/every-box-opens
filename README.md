# Every Box Opens

A visual book on system architecture. Each chapter is one system drawn as an architect's sheet:
a site plan of the whole system, then detail plates that open each box down to the data
structures, messages and rules you would need to build it.

Static files, no build step: the published files are the source.

## Run it

```sh
python3 -m http.server 8765
# open http://127.0.0.1:8765/index.html
```

## Layout

| File | What it holds |
| --- | --- |
| `index.html` | Shell: header, view, footer; loads the kit and the contents, then `Book.start()` |
| `css/book.css` | Tokens (paper, prussian blueprint field, carmine redline), layout, widgets |
| `js/core.js` | Drawing kit (`S`, `icon`, `route`, `head`, `bubble`), `fig`, `stepper`, `token`, SHA-256, the hash router |
| `js/contents.js` | Building blocks, the 12-sheet table of contents, the cover and the parts bin |
| `js/chNN-*.js` | One sheet each, loaded on first visit; calls `Book.register({ id, n, title, sections, mount })` |
| `docs/REVIEW.md` | The review rubric for guarantees and failure modes, and every finding with its fix |

## Adding a sheet

1. In `js/contents.js`, set `ready: true`, `file` and `at` (block id → plate anchor) on the sheet's entry.
2. Write `js/chNN-name.js`: markup for the site plan and plates, one function per figure, and
   `Book.register(...)`. Anchors are plain `#name-part` hashes.
3. Every block a sheet `opens` gets a plate; every fact gets a source on the sheet; anything not
   published by the company carries a reconstruction tag.
4. State the sheet's contract (G1 … Gn) and test it: every crash point and failure names the
   promises it keeps, and the contract derives its *Tested in* lists from them. Review the sheet
   against the rubric in `docs/REVIEW.md` until a pass finds nothing significant.

## Conventions

- Figures draw at real pixel size through `fig(host, draw, { height })` and must read at 360, 720 and 1280 px, light and dark.
- Labels never sit under a line or another label; nothing below 13 px; every control is at least 40 px tall.
- Steppers carry the explanation: one caption per step, written as a sentence a reader can act on.
