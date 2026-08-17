// eps2img — convert EPS (Encapsulated PostScript) to PNG/JPEG in the browser.
//
// Public API:
//   renderToCanvas(input, options)  -> { canvas, width, height, warnings, boundingBox, usedPreview }
//   epsToBlob(input, options)       -> Promise<Blob>
//   epsToPngBlob(input, options)    -> Promise<Blob>
//   epsToJpegBlob(input, options)   -> Promise<Blob>
//   epsToDataURL(input, options)    -> Promise<string>
//   epsToImageData(input, options)  -> ImageData
//   parseEPS(input)                 -> container info (bbox, preview, ...)
//
// `input` may be an ArrayBuffer, Uint8Array, a latin1 string, or a Blob/File
// (for the Blob-returning helpers, which are async anyway).

import { parseEPS } from './eps.js';
import { Interpreter } from './interpreter.js';
import * as M from './matrix.js';

export { parseEPS };

const DEFAULT_BBOX = [0, 0, 612, 792];

function makeCanvas(w, h, options) {
  w = Math.max(1, Math.round(w));
  h = Math.max(1, Math.round(h));
  if (options && typeof options.createCanvas === 'function') {
    return options.createCanvas(w, h);
  }
  if (typeof document !== 'undefined' && document.createElement) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }
  if (typeof OffscreenCanvas !== 'undefined') {
    return new OffscreenCanvas(w, h);
  }
  throw new Error('No canvas available: pass options.createCanvas (e.g. node-canvas).');
}

function canvasFactoryFor(options) {
  // Used by the interpreter for offscreen image tiles.
  return (w, h) => makeCanvas(w, h, options);
}

async function toArrayBufferMaybe(input) {
  if (typeof Blob !== 'undefined' && input instanceof Blob) {
    return await input.arrayBuffer();
  }
  return input;
}

/**
 * Render an EPS onto a canvas synchronously (input must not be a Blob here).
 */
export function renderToCanvas(input, options = {}) {
  const scale = options.scale || 1;
  const mode = options.mode || 'auto'; // 'interpret' | 'preview' | 'auto'
  const background = options.background !== undefined ? options.background : '#ffffff';

  const parsed = parseEPS(input);
  const bbox = options.boundingBox || parsed.hiResBoundingBox || parsed.boundingBox || DEFAULT_BBOX;
  const warnings = [];
  if (!parsed.boundingBox && !parsed.hiResBoundingBox && !options.boundingBox) {
    warnings.push('No %%BoundingBox found — defaulting to US Letter (612x792pt).');
  }

  // Preview-only mode (or no way to interpret): use the embedded raster.
  if (mode === 'preview') {
    if (parsed.preview) return renderPreview(parsed.preview, options, warnings, bbox);
    warnings.push('mode=preview but no embedded preview present.');
  }

  const [llx, lly, urx, ury] = bbox;
  let wpt = urx - llx;
  let hpt = ury - lly;
  if (wpt <= 0 || hpt <= 0) { wpt = DEFAULT_BBOX[2]; hpt = DEFAULT_BBOX[3]; }

  const maxPixels = options.maxPixels || 40_000_000;
  let s = scale;
  if (wpt * s * hpt * s > maxPixels) {
    s = Math.sqrt(maxPixels / (wpt * hpt));
    warnings.push(`Requested size exceeds maxPixels; scale reduced to ${s.toFixed(3)}.`);
  }

  const canvas = makeCanvas(wpt * s, hpt * s, options);
  const ctx = canvas.getContext('2d');

  if (background) {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.restore();
  }

  const base = [s, 0, 0, -s, -llx * s, ury * s];
  const interp = new Interpreter(ctx, {
    base,
    createCanvas: canvasFactoryFor(options),
    opBudget: options.opBudget,
  });

  try {
    interp.run(parsed.postscript);
  } catch (e) {
    warnings.push('Interpreter stopped: ' + (e.message || e));
  }
  for (const w of interp.warnings) warnings.push(w);

  if (!interp.painted && mode === 'auto' && parsed.preview) {
    warnings.push('Interpreter produced no marks — falling back to embedded preview.');
    return renderPreview(parsed.preview, options, warnings, bbox);
  }

  return {
    canvas,
    width: canvas.width,
    height: canvas.height,
    warnings,
    boundingBox: bbox,
    usedPreview: false,
    painted: interp.painted,
  };
}

function renderPreview(preview, options, warnings, bbox) {
  const canvas = makeCanvas(preview.width, preview.height, options);
  const ctx = canvas.getContext('2d');
  const background = options.background !== undefined ? options.background : '#ffffff';
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  const idata = ctx.createImageData(preview.width, preview.height);
  idata.data.set(preview.rgba);
  ctx.putImageData(idata, 0, 0);
  return {
    canvas,
    width: canvas.width,
    height: canvas.height,
    warnings,
    boundingBox: bbox,
    usedPreview: true,
    painted: true,
  };
}

function canvasToBlob(canvas, type, quality) {
  if (typeof canvas.convertToBlob === 'function') {
    return canvas.convertToBlob({ type, quality });
  }
  if (typeof canvas.toBlob === 'function') {
    return new Promise((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), type, quality);
    });
  }
  // node-canvas
  if (typeof canvas.toBuffer === 'function') {
    const buf = canvas.toBuffer(type === 'image/jpeg' ? 'image/jpeg' : 'image/png', { quality });
    return Promise.resolve(buf);
  }
  return Promise.reject(new Error('Canvas has no toBlob/convertToBlob/toBuffer.'));
}

/**
 * Convert an EPS to a Blob. options.format: 'png' (default) | 'jpeg'.
 */
export async function epsToBlob(input, options = {}) {
  const buf = await toArrayBufferMaybe(input);
  const format = (options.format || 'png').toLowerCase();
  const type = format === 'jpeg' || format === 'jpg' ? 'image/jpeg' : 'image/png';
  // JPEG cannot be transparent — force a background if the caller cleared it.
  const opts = { ...options };
  if (type === 'image/jpeg' && (opts.background === undefined || opts.background === null)) {
    opts.background = '#ffffff';
  }
  const result = renderToCanvas(buf, opts);
  const blob = await canvasToBlob(result.canvas, type, options.quality ?? 0.92);
  if (options.withMeta) return { blob, ...result };
  return blob;
}

export function epsToPngBlob(input, options = {}) {
  return epsToBlob(input, { ...options, format: 'png' });
}
export function epsToJpegBlob(input, options = {}) {
  return epsToBlob(input, { ...options, format: 'jpeg' });
}

/**
 * Convert an EPS to a data: URL.
 */
export async function epsToDataURL(input, options = {}) {
  const buf = await toArrayBufferMaybe(input);
  const format = (options.format || 'png').toLowerCase();
  const type = format === 'jpeg' || format === 'jpg' ? 'image/jpeg' : 'image/png';
  const opts = { ...options };
  if (type === 'image/jpeg' && (opts.background === undefined || opts.background === null)) {
    opts.background = '#ffffff';
  }
  const result = renderToCanvas(buf, opts);
  const canvas = result.canvas;
  if (typeof canvas.toDataURL === 'function') {
    return canvas.toDataURL(type, options.quality ?? 0.92);
  }
  const blob = await canvasToBlob(canvas, type, options.quality ?? 0.92);
  return await blobToDataURL(blob);
}

/**
 * Convert an EPS to an ImageData object (handy for headless pipelines).
 */
export function epsToImageData(input, options = {}) {
  const result = renderToCanvas(input, options);
  const ctx = result.canvas.getContext('2d');
  return ctx.getImageData(0, 0, result.canvas.width, result.canvas.height);
}

function blobToDataURL(blob) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = reject;
    fr.readAsDataURL(blob);
  });
}

export default {
  parseEPS,
  renderToCanvas,
  epsToBlob,
  epsToPngBlob,
  epsToJpegBlob,
  epsToDataURL,
  epsToImageData,
};
