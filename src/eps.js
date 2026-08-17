// EPS container parsing: binary (DOS EPS) header handling, BoundingBox
// extraction, and decoding of the optional EPSI ASCII preview.

import { decodeTIFF } from './tiff.js';

export function toUint8(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (typeof input === 'string') {
    const u = new Uint8Array(input.length);
    for (let i = 0; i < input.length; i++) u[i] = input.charCodeAt(i) & 0xff;
    return u;
  }
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  throw new TypeError('Unsupported EPS input type');
}

function bytesToLatin1(bytes) {
  let out = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    out += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return out;
}

function readU32LE(b, o) {
  return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
}

/**
 * Parse an EPS container.
 * @param {Uint8Array|ArrayBuffer|string} input
 * @returns {{
 *   postscript: string,
 *   boundingBox: [number,number,number,number]|null,
 *   hiResBoundingBox: [number,number,number,number]|null,
 *   preview: {width:number,height:number,rgba:Uint8ClampedArray}|null,
 *   previewType: string|null
 * }}
 */
export function parseEPS(input) {
  const bytes = toUint8(input);
  let psBytes = bytes;
  let tiffBytes = null;
  let wmfBytes = null;

  // DOS EPS binary header: C5 D0 D3 C6
  if (bytes.length >= 30 && bytes[0] === 0xc5 && bytes[1] === 0xd0 && bytes[2] === 0xd3 && bytes[3] === 0xc6) {
    const psOff = readU32LE(bytes, 4);
    const psLen = readU32LE(bytes, 8);
    const wmfOff = readU32LE(bytes, 12);
    const wmfLen = readU32LE(bytes, 16);
    const tiffOff = readU32LE(bytes, 20);
    const tiffLen = readU32LE(bytes, 24);
    if (psOff + psLen <= bytes.length && psLen > 0) {
      psBytes = bytes.subarray(psOff, psOff + psLen);
    }
    if (tiffOff && tiffLen && tiffOff + tiffLen <= bytes.length) {
      tiffBytes = bytes.subarray(tiffOff, tiffOff + tiffLen);
    }
    if (wmfOff && wmfLen && wmfOff + wmfLen <= bytes.length) {
      wmfBytes = bytes.subarray(wmfOff, wmfOff + wmfLen);
    }
  }

  const ps = bytesToLatin1(psBytes);
  const boundingBox = parseBoundingBox(ps, '%%BoundingBox:');
  const hiResBoundingBox = parseBoundingBox(ps, '%%HiResBoundingBox:');

  // Preview: prefer EPSI (self-describing ASCII), then TIFF.
  let preview = decodeEPSI(ps);
  let previewType = preview ? 'epsi' : null;
  if (!preview && tiffBytes) {
    try {
      preview = decodeTIFF(tiffBytes);
      if (preview) previewType = 'tiff';
    } catch { /* ignore */ }
  }

  return { postscript: ps, boundingBox, hiResBoundingBox, preview, previewType, tiffBytes, wmfBytes };
}

function parseBoundingBox(ps, tag) {
  let idx = ps.indexOf(tag);
  while (idx !== -1) {
    const eol = ps.indexOf('\n', idx);
    const line = ps.substring(idx + tag.length, eol === -1 ? ps.length : eol).trim();
    if (!/atend/i.test(line)) {
      const nums = line.split(/[\s]+/).map(Number).filter((n) => !Number.isNaN(n));
      if (nums.length >= 4) return [nums[0], nums[1], nums[2], nums[3]];
    }
    idx = ps.indexOf(tag, idx + tag.length);
  }
  return null;
}

// EPSI preview: %%BeginPreview: width height depth lines ... hex rows ... %%EndPreview
function decodeEPSI(ps) {
  const m = /%%BeginPreview:\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)/.exec(ps);
  if (!m) return null;
  const width = +m[1], height = +m[2], depth = +m[3];
  const start = ps.indexOf('\n', m.index);
  const end = ps.indexOf('%%EndPreview', start);
  if (start === -1 || end === -1) return null;
  const block = ps.substring(start, end);
  // Each line begins with '%' then hex. Strip non-hex.
  const hex = block.replace(/[^0-9a-fA-F]/g, '');
  const bytes = new Uint8Array(hex.length >> 1);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.substr(i * 2, 2), 16);

  const rgba = new Uint8ClampedArray(width * height * 4);
  const maxVal = (1 << depth) - 1;
  const rowBits = width * depth;
  const rowBytes = Math.ceil(rowBits / 8);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const bitPos = x * depth;
      const bytePos = y * rowBytes + (bitPos >> 3);
      const shift = 8 - depth - (bitPos & 7);
      let val = ((bytes[bytePos] || 0) >> shift) & maxVal;
      // EPSI: 0 = black (ink), maxVal = white. Convert to gray.
      const g = Math.round((val / maxVal) * 255);
      const o = (y * width + x) * 4;
      rgba[o] = g; rgba[o + 1] = g; rgba[o + 2] = g; rgba[o + 3] = 255;
    }
  }
  return { width, height, rgba };
}
