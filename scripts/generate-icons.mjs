#!/usr/bin/env node
/**
 * Generate crisp Cinema Dark OpenStudio app icons (PNG, ICO, and macOS ICNS)
 * with zero third-party npm dependencies.
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const ICONS_DIR = path.join(ROOT, 'src-tauri', 'icons');
fs.mkdirSync(ICONS_DIR, { recursive: true });

const CRC32_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const t = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

function encodeRgbaPng(size, rgba) {
  const stride = 1 + size * 4;
  const raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y++) {
    raw[y * stride] = 0;
    rgba.copy(raw, y * stride + 1, y * size * 4, (y + 1) * size * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6; // RGBA
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Render an Apple-style macOS rounded-squircle Cinema Dark OpenStudio icon at `size x size`.
 */
function renderIconRgba(size) {
  const buf = Buffer.alloc(size * size * 4);
  const half = size / 2;
  const pad = size * 0.08;
  const boxHalf = half - pad;
  const cornerR = size * 0.21;
  const aa = 1.4;

  const ringOuter = size * 0.295;
  const ringInner = size * 0.185;
  const dotR = size * 0.052;
  const dotCx = half + size * 0.175;
  const dotCy = half - size * 0.175;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = x + 0.5 - half;
      const py = y + 0.5 - half;

      // Signed distance to rounded rectangle
      const qx = Math.abs(px) - (boxHalf - cornerR);
      const qy = Math.abs(py) - (boxHalf - cornerR);
      const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
      const inside = Math.min(Math.max(qx, qy), 0);
      const sdf = outside + inside - cornerR;

      const alphaMask = 1 - smoothstep(-aa, aa, sdf);
      if (alphaMask <= 0.001) continue;

      // Deep obsidian gradient with subtle optical blue sheen from top-left
      const nx = (x / size);
      const ny = (y / size);
      const glowDist = Math.hypot(nx - 0.34, ny - 0.28);
      const glow = Math.max(0, 1 - glowDist * 1.45);

      let r = 13 + ny * 10 + glow * 16;
      let g = 16 + ny * 12 + glow * 34;
      let b = 24 + ny * 18 + glow * 64;

      // Subtle inner top bevel border
      const borderBand = smoothstep(-size * 0.022, -size * 0.01, sdf) * (1 - smoothstep(-size * 0.006, 0, sdf));
      const topHighlight = Math.max(0.25, 1 - ny * 1.2);
      r += borderBand * 56 * topHighlight;
      g += borderBand * 68 * topHighlight;
      b += borderBand * 92 * topHighlight;

      // Luminous "O" cinema aperture ring
      const dist = Math.hypot(px, py);
      const outerMask = 1 - smoothstep(ringOuter - aa, ringOuter + aa, dist);
      const innerMask = smoothstep(ringInner - aa, ringInner + aa, dist);
      const ringMask = outerMask * innerMask;

      // Soft blue ambient halo around ring
      const halo = Math.exp(-Math.pow((dist - (ringOuter + ringInner) * 0.5) / (size * 0.095), 2)) * 0.26;
      r += halo * 18;
      g += halo * 118;
      b += halo * 255;

      if (ringMask > 0.001) {
        // Metallic white-to-ice-blue gradient across the "O" ring
        const t = Math.max(0, Math.min(1, (nx + ny) * 0.55));
        const rr = 248 - t * 38;
        const rg = 250 - t * 18;
        const rb = 255;
        r = r * (1 - ringMask) + rr * ringMask;
        g = g * (1 - ringMask) + rg * ringMask;
        b = b * (1 - ringMask) + rb * ringMask;
      }

      // Optical blue "REC / Lens" accent dot in upper-right
      const dDot = Math.hypot(x + 0.5 - dotCx, y + 0.5 - dotCy);
      const dotMask = 1 - smoothstep(dotR - aa, dotR + aa, dDot);
      if (dotMask > 0.001) {
        r = r * (1 - dotMask) + 10 * dotMask;
        g = g * (1 - dotMask) + 148 * dotMask;
        b = b * (1 - dotMask) + 255 * dotMask;
      }

      const idx = (y * size + x) * 4;
      buf[idx] = Math.max(0, Math.min(255, Math.round(r)));
      buf[idx + 1] = Math.max(0, Math.min(255, Math.round(g)));
      buf[idx + 2] = Math.max(0, Math.min(255, Math.round(b)));
      buf[idx + 3] = Math.max(0, Math.min(255, Math.round(alphaMask * 255)));
    }
  }
  return buf;
}

/**
 * Wrap PNG buffers into a multi-resolution Windows .ico file (PNG-in-ICO, Windows Vista+).
 */
function buildIcoFromPngs(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // ICO
  header.writeUInt16LE(entries.length, 4);

  const dirEntries = [];
  let offset = 6 + entries.length * 16;
  for (const { size, png } of entries) {
    const e = Buffer.alloc(16);
    e[0] = size >= 256 ? 0 : size;
    e[1] = size >= 256 ? 0 : size;
    e[2] = 0;
    e[3] = 0;
    e.writeUInt16LE(1, 4);
    e.writeUInt16LE(32, 6);
    e.writeUInt32LE(png.length, 8);
    e.writeUInt32LE(offset, 12);
    dirEntries.push(e);
    offset += png.length;
  }
  return Buffer.concat([header, ...dirEntries, ...entries.map((x) => x.png)]);
}

const sizes = [32, 64, 128, 256, 512];
const pngBySize = new Map();
for (const s of sizes) {
  pngBySize.set(s, encodeRgbaPng(s, renderIconRgba(s)));
}

fs.writeFileSync(path.join(ICONS_DIR, '32x32.png'), pngBySize.get(32));
fs.writeFileSync(path.join(ICONS_DIR, '128x128.png'), pngBySize.get(128));
fs.writeFileSync(path.join(ICONS_DIR, '128x128@2x.png'), pngBySize.get(256));
fs.writeFileSync(path.join(ICONS_DIR, 'icon.png'), pngBySize.get(512));

// Windows ICO (32, 64, 128, 256)
const icoBuf = buildIcoFromPngs([
  { size: 32, png: pngBySize.get(32) },
  { size: 64, png: pngBySize.get(64) },
  { size: 128, png: pngBySize.get(128) },
  { size: 256, png: pngBySize.get(256) },
]);
fs.writeFileSync(path.join(ICONS_DIR, 'icon.ico'), icoBuf);

// macOS ICNS via iconutil if available
if (process.platform === 'darwin') {
  const iconsetDir = path.join(ICONS_DIR, 'OpenStudio.iconset');
  fs.rmSync(iconsetDir, { recursive: true, force: true });
  fs.mkdirSync(iconsetDir, { recursive: true });
  const png1024 = encodeRgbaPng(1024, renderIconRgba(1024));
  const png16 = encodeRgbaPng(16, renderIconRgba(16));
  fs.writeFileSync(path.join(iconsetDir, 'icon_16x16.png'), png16);
  fs.writeFileSync(path.join(iconsetDir, 'icon_16x16@2x.png'), pngBySize.get(32));
  fs.writeFileSync(path.join(iconsetDir, 'icon_32x32.png'), pngBySize.get(32));
  fs.writeFileSync(path.join(iconsetDir, 'icon_32x32@2x.png'), pngBySize.get(64));
  fs.writeFileSync(path.join(iconsetDir, 'icon_128x128.png'), pngBySize.get(128));
  fs.writeFileSync(path.join(iconsetDir, 'icon_128x128@2x.png'), pngBySize.get(256));
  fs.writeFileSync(path.join(iconsetDir, 'icon_256x256.png'), pngBySize.get(256));
  fs.writeFileSync(path.join(iconsetDir, 'icon_256x256@2x.png'), pngBySize.get(512));
  fs.writeFileSync(path.join(iconsetDir, 'icon_512x512.png'), pngBySize.get(512));
  fs.writeFileSync(path.join(iconsetDir, 'icon_512x512@2x.png'), png1024);
  try {
    execFileSync('iconutil', ['-c', 'icns', iconsetDir, '-o', path.join(ICONS_DIR, 'icon.icns')]);
    fs.rmSync(iconsetDir, { recursive: true, force: true });
    console.log('Generated src-tauri/icons/icon.icns, icon.ico, and PNG icons.');
  } catch (err) {
    console.error('iconutil failed:', err?.message || err);
  }
} else {
  console.log('Generated src-tauri/icons/icon.ico and PNG icons.');
}
