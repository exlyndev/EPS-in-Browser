# eps2img

Convert **EPS** (Encapsulated PostScript) files to **PNG** or **JPEG** — entirely
in the browser. No server, no upload, no WASM blob, **zero dependencies**.

![example](demo/example.png)

*(the image above was produced by this library from an `.eps` file)*

---

## Why this exists

EPS isn't an image format — it's a subset of the **PostScript programming
language**. Rendering it means *running* that program. The only complete
solution is Ghostscript (a ~10 MB WASM download), which is heavy and awkward to
bundle. So most people conclude "there's no browser library for EPS."

`eps2img` takes a pragmatic path. It ships:

1. **A from-scratch PostScript interpreter** that implements the PostScript
   imaging model — paths, Bézier curves, fills (nonzero & even-odd), strokes
   (caps/joins/dashes/miter), the full transform stack, clipping, RGB/CMYK/HSB/gray
   color, best-effort text, and images — rendering straight onto a `<canvas>`.
2. **An embedded-preview fast path.** Many EPS files carry a raster preview
   (EPSI ASCII bitmap, or a TIFF thumbnail in the binary DOS-EPS header). When
   the interpreter can't fully render a file, `eps2img` can fall back to that.

It is small, dependency-free, and runs anywhere a `<canvas>` exists (browser,
Web Worker via `OffscreenCanvas`, or Node with [`canvas`](https://www.npmjs.com/package/canvas)).

> **Honest scope:** this is *not* a complete PostScript system. It does not
> execute embedded Type 1 / CFF font programs (text is drawn with substituted
> system fonts), and it doesn't do pattern/shading dictionaries. It renders a
> large and useful class of real-world vector EPS very well, and degrades
> gracefully — an unsupported operator is skipped and recorded as a warning
> rather than aborting the whole render. For pixel-perfect fidelity on arbitrary
> EPS, Ghostscript is still the gold standard.

---

## Install

Copy the `src/` folder into your project, or install from your registry:

```bash
npm install eps2img
```

It's plain ES modules — import directly, no build step required.

---

## Quick start

### Drop-in browser converter

```js
import { epsToBlob, epsToDataURL } from 'eps2img';

// From a file <input>
fileInput.addEventListener('change', async () => {
  const file = fileInput.files[0];
  const blob = await epsToBlob(file, { format: 'png', scale: 2 });

  // download it
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = file.name.replace(/\.eps$/i, '.png');
  a.click();
});
```

### Get a data URL (e.g. to drop into an `<img>`)

```js
const url = await epsToDataURL(epsArrayBuffer, { format: 'jpeg', quality: 0.9 });
img.src = url;
```

### Render to a canvas you control

```js
import { renderToCanvas } from 'eps2img';

const { canvas, width, height, warnings, boundingBox, usedPreview } =
  renderToCanvas(uint8OrArrayBuffer, { scale: 3 });

document.body.appendChild(canvas);
if (warnings.length) console.warn('EPS notes:', warnings);
```

### Live demo

Open [`demo/index.html`](demo/index.html) from any static server — drag in an
`.eps` file, tweak scale / format / background, and download the result.

```bash
npx serve .      # then visit /demo/index.html
```

---

## API

All functions accept `input` as an `ArrayBuffer`, `Uint8Array`, latin1 `string`,
or (for the async helpers) a `Blob`/`File`.

| Function | Returns | Notes |
|---|---|---|
| `renderToCanvas(input, options)` | `{ canvas, width, height, warnings, boundingBox, usedPreview, painted }` | Synchronous. `input` must not be a Blob. |
| `epsToBlob(input, options)` | `Promise<Blob>` | `options.format`: `'png'` (default) or `'jpeg'`. |
| `epsToPngBlob(input, options)` | `Promise<Blob>` | |
| `epsToJpegBlob(input, options)` | `Promise<Blob>` | |
| `epsToDataURL(input, options)` | `Promise<string>` | |
| `epsToImageData(input, options)` | `ImageData` | For headless pipelines. |
| `parseEPS(input)` | `{ postscript, boundingBox, hiResBoundingBox, preview, previewType }` | Container inspection only. |

### Options

| Option | Default | Meaning |
|---|---|---|
| `scale` | `1` | Device pixels per PostScript point. `2` ≈ "retina". |
| `format` | `'png'` | `'png'` or `'jpeg'` (blob/dataURL helpers). |
| `quality` | `0.92` | JPEG quality, `0`–`1`. |
| `background` | `'#ffffff'` | CSS color for the page. Pass `null` for a transparent PNG. JPEG always gets a background. |
| `mode` | `'auto'` | `'interpret'`, `'preview'`, or `'auto'` (interpret, then fall back to the embedded preview if nothing was drawn). |
| `boundingBox` | *(from file)* | `[llx, lly, urx, ury]` override. Falls back to `%%BoundingBox`, then US Letter. |
| `maxPixels` | `40_000_000` | Safety cap; `scale` is reduced to stay under it. |
| `opBudget` | `40_000_000` | Interpreter operation cap (guards against pathological / looping EPS). |
| `createCanvas(w, h)` | *(auto)* | Canvas factory. Needed in Node — pass `canvas`'s `createCanvas`. |

---

## Node usage (headless)

```js
import { createCanvas } from 'canvas';
import { renderToCanvas } from 'eps2img';
import fs from 'node:fs';

const eps = fs.readFileSync('logo.eps');
const { canvas } = renderToCanvas(eps, {
  scale: 2,
  createCanvas: (w, h) => createCanvas(w, h),
});
fs.writeFileSync('logo.png', canvas.toBuffer('image/png'));
```

---

## What's supported

**Graphics:** `moveto/lineto/curveto` (+ relative), `arc/arcn`, `closepath`,
`fill/eofill`, `stroke`, `clip/eoclip`, `rectfill/rectstroke/rectclip`,
`gsave/grestore`, `save/restore`, line width/cap/join/miter/dash, and the full
CTM stack (`translate/scale/rotate/concat/matrix/…`, `transform/itransform/dtransform`).

**Color:** `setgray`, `setrgbcolor`, `sethsbcolor`, `setcmykcolor`, `setcolor`/
`setcolorspace` (best effort).

**Language:** stack & math operators, `if/ifelse/for/repeat/loop/exit/forall`,
dictionaries (`dict/begin/end/def/load/known/where`), arrays & strings,
procedures + `bind`, `exec`, type conversions. Illustrator-style prolog
abbreviations (`/m {moveto} bind def`, …) work because the underlying operators
are implemented.

**Text:** `findfont/scalefont/setfont/show/ashow/widthshow/…`, drawn with
substituted system fonts (serif / sans / mono, bold / italic inferred from the
font name).

**Images:** `image`, `colorimage`, `imagemask` for gray / RGB / CMYK samples at
1/2/4/8/16 bpc, with hex, ASCII-85, and `currentfile readhexstring/readstring`
data sources.

**Container:** `%%BoundingBox` / `%%HiResBoundingBox`, DOS-EPS binary header
(extracts the clean PostScript section + TIFF preview), and EPSI ASCII previews.

## Known limitations

- No embedded font program execution (Type 1 / TrueType / CFF) — text uses
  system-font substitution, so exact glyph shapes and metrics differ.
- No pattern, shading (`sh`/`shfill`), or transparency-group support.
- Multi-source `colorimage` and image `Interpolate` are not implemented.
- Text along a clip path (`charpath` outlines) is a no-op.

When something isn't supported, it's skipped and pushed to `warnings` — the rest
of the page still renders.

---

## How it works (internals)

```
 bytes ──▶ eps.js ──────────────┐   parse container, pull clean PostScript,
                                 │   read BoundingBox, decode EPSI/TIFF preview
                                 ▼
        scanner.js  ── tokens ─▶ interpreter.js ──▶ operators.js
        (PostScript lexer)       (imaging model,      (the operator vocabulary)
                                  graphics state,
                                  device transform)
                                 │
                                 ▼
                           Canvas 2D context ──▶ PNG / JPEG
```

Paths are built directly in **device space** (the interpreter tracks its own
CTM and a base matrix that flips PostScript's bottom-left origin to the canvas's
top-left), then replayed onto the canvas with an identity transform, so line
widths and dashes scale exactly the way PostScript specifies. `gsave/grestore`
map onto `ctx.save/restore`, which is also how clipping regions nest correctly.

---

## Tests

```bash
npm test
```

Runs a dependency-free suite (scanner, matrix math, BoundingBox parsing, and
full render assertions against a mock canvas — verifying coordinate flips,
CTM-scaled line widths, Bézier output, loops, user-defined operators, graceful
handling of unknown operators, and preview fallback).

## License

MIT
