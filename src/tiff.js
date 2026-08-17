// Minimal baseline TIFF decoder — just enough to render the raster previews
// commonly embedded in EPS files. Supports:
//   - little/big endian
//   - uncompressed (1) and PackBits (32773) compression
//   - grayscale, RGB, and palette (indexed) photometric interpretations
//   - 1 and 8 bits per sample
// Returns null for anything it can't handle (caller falls back to the interpreter).

export function decodeTIFF(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (u8.length < 8) return null;
  let le;
  if (u8[0] === 0x49 && u8[1] === 0x49) le = true;
  else if (u8[0] === 0x4d && u8[1] === 0x4d) le = false;
  else return null;

  const rd16 = (o) => (le ? u8[o] | (u8[o + 1] << 8) : (u8[o] << 8) | u8[o + 1]);
  const rd32 = (o) => (le
    ? (u8[o] | (u8[o + 1] << 8) | (u8[o + 2] << 16) | (u8[o + 3] << 24)) >>> 0
    : ((u8[o] << 24) | (u8[o + 1] << 16) | (u8[o + 2] << 8) | u8[o + 3]) >>> 0);

  if (rd16(2) !== 42) return null;
  const ifdOff = rd32(4);
  if (ifdOff + 2 > u8.length) return null;
  const nEntries = rd16(ifdOff);

  const tags = {};
  const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8 };
  for (let i = 0; i < nEntries; i++) {
    const eo = ifdOff + 2 + i * 12;
    if (eo + 12 > u8.length) break;
    const tag = rd16(eo);
    const type = rd16(eo + 2);
    const count = rd32(eo + 4);
    const size = (TYPE_SIZE[type] || 1) * count;
    let valOff = eo + 8;
    if (size > 4) valOff = rd32(eo + 8);
    const vals = [];
    for (let k = 0; k < count; k++) {
      if (type === 3) vals.push(rd16(valOff + k * 2));
      else if (type === 4) vals.push(rd32(valOff + k * 4));
      else if (type === 1 || type === 2) vals.push(u8[valOff + k]);
      else vals.push(rd32(valOff + k * 4));
    }
    tags[tag] = vals;
  }

  const first = (t, d) => (tags[t] && tags[t].length ? tags[t][0] : d);
  const width = first(256, 0);
  const height = first(257, 0);
  if (!width || !height) return null;
  const bitsPerSample = tags[258] || [1];
  const compression = first(259, 1);
  const photometric = first(262, 1);
  const stripOffsets = tags[273] || [];
  const samplesPerPixel = first(277, 1);
  const rowsPerStrip = first(278, height);
  const stripByteCounts = tags[279] || [];
  const colorMap = tags[320] || null;

  if (compression !== 1 && compression !== 32773) return null;
  const bps = bitsPerSample[0] || 1;
  if (bps !== 1 && bps !== 8) return null;

  // Gather all strip data (decompressing PackBits if needed).
  let raw = new Uint8Array(0);
  const chunks = [];
  for (let i = 0; i < stripOffsets.length; i++) {
    const off = stripOffsets[i];
    const len = stripByteCounts[i] || 0;
    let strip = u8.subarray(off, off + len);
    if (compression === 32773) strip = unpackBits(strip);
    chunks.push(strip);
  }
  let total = chunks.reduce((a, c) => a + c.length, 0);
  raw = new Uint8Array(total);
  let p = 0;
  for (const c of chunks) { raw.set(c, p); p += c.length; }

  const rgba = new Uint8ClampedArray(width * height * 4);
  const rowBytes = Math.ceil((width * samplesPerPixel * bps) / 8);

  for (let y = 0; y < height; y++) {
    const base = y * rowBytes;
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      if (photometric === 2 && samplesPerPixel >= 3 && bps === 8) {
        const i = base + x * samplesPerPixel;
        rgba[o] = raw[i]; rgba[o + 1] = raw[i + 1]; rgba[o + 2] = raw[i + 2]; rgba[o + 3] = 255;
      } else if (photometric === 3 && colorMap && bps === 8) {
        const idx = raw[base + x];
        const n = colorMap.length / 3;
        rgba[o] = colorMap[idx] >> 8;
        rgba[o + 1] = colorMap[n + idx] >> 8;
        rgba[o + 2] = colorMap[2 * n + idx] >> 8;
        rgba[o + 3] = 255;
      } else if (bps === 8) {
        const g = raw[base + x];
        const v = photometric === 0 ? 255 - g : g;
        rgba[o] = v; rgba[o + 1] = v; rgba[o + 2] = v; rgba[o + 3] = 255;
      } else {
        // 1 bit
        const byte = raw[base + (x >> 3)] || 0;
        let bit = (byte >> (7 - (x & 7))) & 1;
        let v = bit ? 255 : 0;
        if (photometric === 0) v = 255 - v; // 0 = white in WhiteIsZero
        rgba[o] = v; rgba[o + 1] = v; rgba[o + 2] = v; rgba[o + 3] = 255;
      }
    }
  }
  return { width, height, rgba };
}

function unpackBits(src) {
  const out = [];
  let i = 0;
  while (i < src.length) {
    const n = src[i++] << 24 >> 24; // sign-extend
    if (n >= 0) {
      for (let k = 0; k <= n && i < src.length; k++) out.push(src[i++]);
    } else if (n !== -128) {
      const b = src[i++];
      for (let k = 0; k < 1 - n; k++) out.push(b);
    }
  }
  return Uint8Array.from(out);
}
