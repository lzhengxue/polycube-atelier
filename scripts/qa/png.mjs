// Minimal dependency-free PNG decoder + image statistics for E2E screenshot checks.
// Supports 8-bit non-interlaced PNG color types 0, 2, 4, 6 (what Chromium screenshots use).
import zlib from 'node:zlib';
import fs from 'node:fs';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function decodePng(input) {
  const buf = Buffer.isBuffer(input) ? input : fs.readFileSync(input);
  if (buf.length < 8 || !buf.subarray(0, 8).equals(SIGNATURE)) throw new Error('not a PNG');
  let off = 8;
  let width = 0, height = 0, bitDepth = 0, colorType = 0, interlace = 0;
  const idat = [];
  let sawIend = false;
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    off += 12 + len;
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      sawIend = true;
      break;
    }
  }
  if (!sawIend || !width || !height) throw new Error('incomplete PNG');
  if (bitDepth !== 8 || interlace !== 0) throw new Error(`unsupported PNG (bitDepth=${bitDepth}, interlace=${interlace})`);
  const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[colorType];
  if (!channels) throw new Error(`unsupported PNG colorType=${colorType}`);
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  if (raw.length < (stride + 1) * height) throw new Error('truncated PNG data');
  const out = Buffer.alloc(stride * height);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const cur = out.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? cur[x - channels] : 0;
      const b = prev[x];
      const c = x >= channels ? prev[x - channels] : 0;
      let v = line[x];
      switch (filter) {
        case 0: break;
        case 1: v = (v + a) & 255; break;
        case 2: v = (v + b) & 255; break;
        case 3: v = (v + ((a + b) >> 1)) & 255; break;
        case 4: {
          const p = a + b - c;
          const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
          const pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
          v = (v + pr) & 255;
          break;
        }
        default: throw new Error(`bad PNG filter ${filter}`);
      }
      cur[x] = v;
    }
    prev = cur;
  }
  return { width, height, channels, data: out };
}

/**
 * Luminance statistics for a region of a decoded PNG.
 * Region defaults to the whole image; x/y relative to image, w/h in pixels.
 */
export function regionStats(img, region) {
  const { width, height, channels, data } = img;
  const rx = Math.max(0, Math.floor(region?.x ?? 0));
  const ry = Math.max(0, Math.floor(region?.y ?? 0));
  const rw = Math.min(width - rx, Math.floor(region?.w ?? width));
  const rh = Math.min(height - ry, Math.floor(region?.h ?? height));
  if (rw <= 0 || rh <= 0) throw new Error('empty region');
  const step = Math.max(1, Math.floor(Math.sqrt((rw * rh) / 60000)));
  let count = 0, sum = 0, sumSq = 0, bright = 0, dark = 0, nonBg = 0;
  const colors = new Set();
  for (let y = ry; y < ry + rh; y += step) {
    for (let x = rx; x < rx + rw; x += step) {
      const i = (y * width + x) * channels;
      const r = data[i], g = data[i + 1] ?? r, b = data[i + 2] ?? r;
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      count++;
      sum += lum;
      sumSq += lum * lum;
      if (lum > 40) bright++;
      if (lum < 8) dark++;
      if (Math.max(r, g, b) > 30) nonBg++;
      colors.add(((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4));
    }
  }
  const mean = sum / count;
  const std = Math.sqrt(Math.max(0, sumSq / count - mean * mean));
  return {
    width: rw, height: rh, sampled: count,
    meanLum: +mean.toFixed(2), stdLum: +std.toFixed(2),
    brightFraction: +(bright / count).toFixed(4),
    darkFraction: +(dark / count).toFixed(4),
    nonBgFraction: +(nonBg / count).toFixed(4),
    distinctColors: colors.size,
  };
}

export function fileStats(file, region) {
  return regionStats(decodePng(file), region);
}

/** Heuristic "is this a real rendered scene, not a blank/black rectangle". */
export function isRenderedScene(stats) {
  return stats.distinctColors >= 16 && stats.stdLum >= 4 && stats.brightFraction >= 0.003;
}
