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

function distToSegment(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const lenSq = vx * vx + vy * vy;
  const t = lenSq > 1e-8 ? Math.max(0, Math.min(1, (wx * vx + wy * vy) / lenSq)) : 0;
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
}

function sampleCubic(p0, p1, p2, p3, steps = 16) {
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    const x = mt * mt * mt * p0[0] + 3 * mt * mt * t * p1[0] + 3 * mt * t * t * p2[0] + t * t * t * p3[0];
    const y = mt * mt * mt * p0[1] + 3 * mt * mt * t * p1[1] + 3 * mt * t * t * p2[1] + t * t * t * p3[1];
    pts.push([x, y]);
  }
  return pts;
}

// Pre-sampled architectural "S" polyline matching BrandMark.tsx (viewBox 0..40)
const S_POLYLINE = [
  ...sampleCubic([31.6, 15.7], [31.2, 13.7], [29.4, 12.35], [26.85, 12.35], 16),
  ...sampleCubic([26.85, 12.35], [24.2, 12.35], [22.35, 13.75], [22.35, 15.8], 16),
  ...sampleCubic([22.35, 15.8], [22.35, 17.7], [23.75, 18.8], [26.5, 19.45], 16),
  [28.1, 19.85],
  ...sampleCubic([28.1, 19.85], [30.85, 20.5], [32.25, 21.75], [32.25, 23.95], 16),
  ...sampleCubic([32.25, 23.95], [32.25, 26.3], [30.15, 27.8], [27.1, 27.8], 16),
  ...sampleCubic([27.1, 27.8], [24.25, 27.8], [22.3, 26.35], [21.9, 24.15], 16),
];

/**
 * Render an Apple-style macOS rounded-squircle Cinema Dark OpenStudio "OS" monogram icon at `size x size`.
 */
function renderIconRgba(size) {
  const buf = Buffer.alloc(size * size * 4);
  const half = size / 2;
  const pad = size * 0.08;
  const boxHalf = half - pad;
  const cornerR = size * 0.21;
  const aa = 1.35;

  // Map pixel coordinate to 40x40 BrandMark space inside the squircle
  const innerSpan = boxHalf * 2;
  const scaleTo40 = 40 / innerSpan;
  const strokeHalf40 = 1.42; // crisp balanced stroke weight at all sizes
  const aa40 = aa * scaleTo40;

  // Architectural "O" capsule in 40x40 space: center (13.1, 20), halfW 5.6, halfH 7.75, r 5.6
  const oCx = 13.1;
  const oCy = 20.0;
  const oHalfW = 5.6;
  const oHalfH = 7.75;
  const oR = 5.6;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = x + 0.5 - half;
      const py = y + 0.5 - half;

      // Signed distance to rounded squircle
      const qx = Math.abs(px) - (boxHalf - cornerR);
      const qy = Math.abs(py) - (boxHalf - cornerR);
      const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
      const inside = Math.min(Math.max(qx, qy), 0);
      const sdf = outside + inside - cornerR;

      const alphaMask = 1 - smoothstep(-aa, aa, sdf);
      if (alphaMask <= 0.001) continue;

      // Deep cinema obsidian surface with subtle top-down metallic depth
      const nx = x / size;
      const ny = y / size;
      const glowDist = Math.hypot(nx - 0.5, ny - 0.22);
      const glow = Math.max(0, 1 - glowDist * 1.35);

      let r = 14 + ny * 6 + glow * 10;
      let g = 16 + ny * 7 + glow * 14;
      let b = 22 + ny * 9 + glow * 22;

      // Subtle inner specular hairline border
      const borderBand =
        smoothstep(-size * 0.02, -size * 0.009, sdf) * (1 - smoothstep(-size * 0.005, 0, sdf));
      const topHighlight = Math.max(0.28, 1 - ny * 1.1);
      r += borderBand * 48 * topHighlight;
      g += borderBand * 52 * topHighlight;
      b += borderBand * 62 * topHighlight;

      // Map pixel into 40x40 monogram coordinates
      const ux = (px + boxHalf) * scaleTo40;
      const uy = (py + boxHalf) * scaleTo40;

      // Distance to "O" rounded capsule stroke
      const oqx = Math.abs(ux - oCx) - (oHalfW - oR);
      const oqy = Math.abs(uy - oCy) - (oHalfH - oR);
      const oSdf = Math.hypot(Math.max(oqx, 0), Math.max(oqy, 0)) + Math.min(Math.max(oqx, oqy), 0) - oR;
      const dO = Math.abs(oSdf);

      // Distance to "S" polyline stroke (only evaluate when near right half for speed)
      let dS = 999;
      if (ux >= 18.0 && ux <= 36.5 && uy >= 8.0 && uy <= 32.0) {
        for (let i = 0; i < S_POLYLINE.length - 1; i++) {
          const pA = S_POLYLINE[i];
          const pB = S_POLYLINE[i + 1];
          const d = distToSegment(ux, uy, pA[0], pA[1], pB[0], pB[1]);
          if (d < dS) dS = d;
        }
      }

      const dGlyph = Math.min(dO, dS);
      const glyphMask = 1 - smoothstep(strokeHalf40 - aa40, strokeHalf40 + aa40, dGlyph);

      if (glyphMask > 0.001) {
        // Crisp studio ivory-silver glyph shading
        const shade = 246 - ny * 16;
        r = r * (1 - glyphMask) + shade * glyphMask;
        g = g * (1 - glyphMask) + (shade + 1) * glyphMask;
        b = b * (1 - glyphMask) + (shade + 4) * glyphMask;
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
