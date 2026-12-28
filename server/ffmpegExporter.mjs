import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { getFfmpegBin, getFfprobeBin } from './ffmpegBinary.mjs';

const VIDEO_EXTS = new Set(['.mp4', '.mov', '.webm', '.mkv', '.m4v']);
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp']);
const BUNDLE_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.svg']);
const AUDIO_EXTS = new Set(['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac', '.opus', '.webm']);
const SLATE_PALETTE = ['#0f172a', '#131c31', '#162033', '#111b2c', '#182236', '#0d1829'];
const FPS = 24;

function resolveTargetResolution(aspectRatio) {
  switch (String(aspectRatio || '').trim()) {
    case '9:16':
      return { width: 720, height: 1280 };
    case '3:4':
      return { width: 720, height: 960 };
    case '4:5':
      return { width: 768, height: 960 };
    case '1:1':
      return { width: 960, height: 960 };
    case '2.39:1':
      return { width: 1280, height: 536 };
    default:
      return { width: 1280, height: 720 };
  }
}

function sanitizeFileToken(raw, fallback = 'canvas') {
  const cleaned = String(raw || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
  return cleaned || fallback;
}

function clampNumber(raw, minVal, maxVal, fallback) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(maxVal, Math.max(minVal, n));
}

function clampDuration(raw, minSec = 2, maxSec = 15, fallback = 3) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(maxSec, Math.max(minSec, n));
}

function formatSrtTime(sec) {
  const totalMs = Math.max(0, Math.round(sec * 1000));
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const s = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const m = totalMin % 60;
  const h = Math.floor(totalMin / 60);
  const pad2 = (v) => String(v).padStart(2, '0');
  const pad3 = (v) => String(v).padStart(3, '0');
  return `${pad2(h)}:${pad2(m)}:${pad2(s)},${pad3(ms)}`;
}

function getNodeBestPreviewUrl(node) {
  const nd = node?.data || {};
  const takes = Array.isArray(nd.takeHistory) ? nd.takeHistory : [];
  if (takes.length > 0) {
    const idx = Math.min(Math.max(0, Number(nd.activeTakeIndex ?? 0)), takes.length - 1);
    if (takes[idx]?.previewUrl) return takes[idx].previewUrl;
  }
  return nd.previewUrl || nd.fileUrl || null;
}

function resolveDiskMediaPath(previewUrl, workspaceDir) {
  if (!previewUrl || typeof previewUrl !== 'string' || !workspaceDir) return null;
  const cleaned = previewUrl.split('?')[0].split('#')[0].trim();
  if (!cleaned || cleaned.startsWith('data:') || /^https?:\/\//i.test(cleaned)) {
    return null;
  }
  const baseName = path.basename(cleaned);
  if (!baseName) return null;

  const mediaCandidate = path.join(workspaceDir, 'media', baseName);
  if (fs.existsSync(mediaCandidate) && fs.statSync(mediaCandidate).isFile()) {
    return mediaCandidate;
  }

  // Also allow local /exports/ references safely scoped inside workspaceDir/exports
  if (cleaned.startsWith('/exports/') || cleaned.startsWith('exports/')) {
    const exportCandidate = path.join(workspaceDir, 'exports', baseName);
    if (fs.existsSync(exportCandidate) && fs.statSync(exportCandidate).isFile()) {
      return exportCandidate;
    }
  }
  return null;
}

function classifyMediaFile(filePath) {
  if (!filePath) return 'slate';
  const ext = path.extname(filePath).toLowerCase();
  if (VIDEO_EXTS.has(ext)) return 'video';
  if (IMAGE_EXTS.has(ext)) return 'image';
  // .svg placeholders or unsupported formats render via safe lavfi cinema slate
  return 'slate';
}

function sortNodesByPosition(nodes) {
  return [...nodes].sort((a, b) => {
    const dx = (Number(a?.x) || 0) - (Number(b?.x) || 0);
    if (dx !== 0) return dx;
    return (Number(a?.y) || 0) - (Number(b?.y) || 0);
  });
}

function collectVisualClips(episode, workspaceDir) {
  const shots = Array.isArray(episode?.shots) ? episode.shots : [];
  const nodes = Array.isArray(episode?.canvasNodes) ? episode.canvasNodes : [];

  if (shots.length > 0) {
    const nodesByRefId = new Map();
    for (const n of nodes) {
      if (n.refId) nodesByRefId.set(n.refId, n);
    }
    return shots.map((shot, idx) => {
      let previewUrl = shot.previewUrl || null;
      const linkedNode = nodesByRefId.get(shot.id);
      const nodePreview = linkedNode ? getNodeBestPreviewUrl(linkedNode) : null;
      const shotDisk = resolveDiskMediaPath(previewUrl, workspaceDir);
      const shotKind = classifyMediaFile(shotDisk);
      if (shotKind === 'slate' && nodePreview) {
        const nodeDisk = resolveDiskMediaPath(nodePreview, workspaceDir);
        if (classifyMediaFile(nodeDisk) !== 'slate') {
          previewUrl = nodePreview;
        }
      }
      const diskPath = resolveDiskMediaPath(previewUrl, workspaceDir);
      const kind = classifyMediaFile(diskPath);
      const durationSec =
        kind === 'image'
          ? clampDuration(shot.durationSec, 2, 6, 3)
          : clampDuration(shot.durationSec, 1.5, 15, 3);
      return {
        index: idx,
        code: shot.code || `S${String(idx + 1).padStart(2, '0')}`,
        title: shot.title || shot.code || `Shot ${idx + 1}`,
        framing: shot.framing || '',
        cameraMove: shot.cameraMove || '',
        speaker: shot.speaker || '',
        dialogue: shot.dialogue || '',
        diskPath,
        kind,
        durationSec,
      };
    });
  }

  // Fallback for single-canvas / short film / commercial projects: collect visual canvasNodes sorted by X
  const visualTypes = new Set(['video', 'image', 'shot', 'stage3d']);
  const allVisual = sortNodesByPosition(nodes.filter((n) => visualTypes.has(n?.type)));
  const withPreview = allVisual.filter((n) => Boolean(getNodeBestPreviewUrl(n)));
  const chosenNodes = withPreview.length > 0 ? withPreview : allVisual;

  return chosenNodes.map((n, idx) => {
    const previewUrl = getNodeBestPreviewUrl(n);
    const diskPath = resolveDiskMediaPath(previewUrl, workspaceDir);
    const kind = classifyMediaFile(diskPath);
    const durationSec =
      kind === 'image'
        ? clampDuration(n.data?.durationSec, 2, 6, 3)
        : clampDuration(n.data?.durationSec, 2, 12, 3.5);
    return {
      index: idx,
      title: n.title || `Node ${idx + 1}`,
      speaker: String(n.data?.speaker || ''),
      dialogue: String(n.data?.dialogue || n.data?.subtitleText || ''),
      diskPath,
      kind,
      durationSec,
    };
  });
}

function hasAudioStream(filePath) {
  try {
    const out = execFileSync(
      getFfprobeBin(),
      [
        '-v',
        'error',
        '-select_streams',
        'a',
        '-show_entries',
        'stream=index',
        '-of',
        'csv=p=0',
        filePath,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'], timeout: 10000, windowsHide: true }
    );
    return out.toString('utf8').trim().length > 0;
  } catch {
    return false;
  }
}

function probeDurationSec(filePath) {
  try {
    const out = execFileSync(
      getFfprobeBin(),
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        filePath,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'], timeout: 10000, windowsHide: true }
    );
    const parsed = Number(out.toString('utf8').trim());
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

function runFfmpeg(args, options = {}) {
  const timeoutMs = typeof options === 'number' ? options : (options.timeoutMs ?? 90000);
  const cwd = typeof options === 'object' ? options.cwd : undefined;
  execFileSync(getFfmpegBin(), args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: timeoutMs,
    windowsHide: true,
    ...(cwd ? { cwd } : {}),
  });
}

let cachedFfmpegAvailable = null;
export function isFfmpegAvailable() {
  if (cachedFfmpegAvailable !== null) return cachedFfmpegAvailable;
  try {
    execFileSync(getFfmpegBin(), ['-version'], {
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 5000,
      windowsHide: true,
    });
    cachedFfmpegAvailable = true;
  } catch {
    cachedFfmpegAvailable = false;
  }
  return cachedFfmpegAvailable;
}

/**
 * Parse and validate an Adobe / DaVinci Resolve `.cube` 3D LUT file.
 */
export function parseCubeLut(rawText) {
  const lines = String(rawText || '').split(/\r?\n/);
  let title = '';
  let size = 0;
  let domainMin = [0, 0, 0];
  let domainMax = [1, 1, 1];
  const values = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (/^TITLE\s+/i.test(line)) {
      title = line.replace(/^TITLE\s+/i, '').replace(/^["']|["']$/g, '').trim();
      continue;
    }
    if (/^LUT_3D_SIZE\s+/i.test(line)) {
      size = parseInt(line.split(/\s+/)[1], 10) || 0;
      continue;
    }
    if (/^LUT_1D_SIZE\s+/i.test(line)) {
      return { ok: false, error: '当前仅支持标准 3D .cube LUT（检测到 LUT_1D_SIZE）' };
    }
    if (/^DOMAIN_MIN\s+/i.test(line)) {
      const p = line.split(/\s+/).slice(1, 4).map(Number);
      if (p.length === 3 && p.every(Number.isFinite)) domainMin = p;
      continue;
    }
    if (/^DOMAIN_MAX\s+/i.test(line)) {
      const p = line.split(/\s+/).slice(1, 4).map(Number);
      if (p.length === 3 && p.every(Number.isFinite)) domainMax = p;
      continue;
    }
    const parts = line.split(/\s+/);
    if (parts.length >= 3) {
      const r = Number(parts[0]);
      const g = Number(parts[1]);
      const b = Number(parts[2]);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        values.push(r, g, b);
      }
    }
  }

  if (size < 2 || size > 65) {
    return { ok: false, error: `无效的 LUT_3D_SIZE (${size || 0})，合法范围为 2..65` };
  }
  const expectedTriplets = size * size * size;
  const actualTriplets = values.length / 3;
  if (actualTriplets !== expectedTriplets) {
    return {
      ok: false,
      error: `.cube 数据点数量不匹配：LUT_3D_SIZE=${size} 需要 ${expectedTriplets} 组 RGB，实际解析到 ${actualTriplets} 组`,
    };
  }

  return {
    ok: true,
    title: title || 'Show LUT',
    size,
    domainMin,
    domainMax,
    table: new Float32Array(values),
  };
}

/**
 * Pure-Node 3D trilinear interpolation for a parsed `.cube` LUT.
 * Standard `.cube` order: R varies fastest, then G, then B (index = r + g*N + b*N*N).
 */
export function applyCubeLutRgb(lut, rIn, gIn, bIn) {
  if (!lut || !lut.ok || !lut.table) return [rIn, gIn, bIn];
  const N = lut.size;
  const norm = (v, minV, maxV) => {
    const span = maxV - minV || 1;
    return Math.min(1, Math.max(0, (v - minV) / span));
  };
  const rx = norm(rIn, lut.domainMin[0], lut.domainMax[0]) * (N - 1);
  const gx = norm(gIn, lut.domainMin[1], lut.domainMax[1]) * (N - 1);
  const bx = norm(bIn, lut.domainMin[2], lut.domainMax[2]) * (N - 1);

  const r0 = Math.floor(rx), r1 = Math.min(N - 1, r0 + 1), fr = rx - r0;
  const g0 = Math.floor(gx), g1 = Math.min(N - 1, g0 + 1), fg = gx - g0;
  const b0 = Math.floor(bx), b1 = Math.min(N - 1, b0 + 1), fb = bx - b0;

  const sample = (ri, gi, bi) => {
    const off = (ri + gi * N + bi * N * N) * 3;
    return [lut.table[off], lut.table[off + 1], lut.table[off + 2]];
  };

  const lerp3 = (a, b, t) => [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];

  const c00 = lerp3(sample(r0, g0, b0), sample(r1, g0, b0), fr);
  const c10 = lerp3(sample(r0, g1, b0), sample(r1, g1, b0), fr);
  const c01 = lerp3(sample(r0, g0, b1), sample(r1, g0, b1), fr);
  const c11 = lerp3(sample(r0, g1, b1), sample(r1, g1, b1), fr);
  const c0 = lerp3(c00, c10, fg);
  const c1 = lerp3(c01, c11, fg);
  return lerp3(c0, c1, fb).map((v) => Number(v.toFixed(6)));
}

// Compact 5x7 ASCII bitmap font for portable zero-dependency RGBA PNG forensic watermarks
const BITMAP_FONT_5X7 = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  D: ['11100', '10010', '10001', '10001', '10001', '10010', '11100'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01110'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  '0': ['01110', '10011', '10101', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['01110', '10000', '11110', '10001', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '_': ['00000', '00000', '00000', '00000', '00000', '00000', '11111'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  ':': ['00000', '00100', '00100', '00000', '00100', '00100', '00000'],
  '/': ['00001', '00010', '00010', '00100', '01000', '01000', '10000'],
  '|': ['00100', '00100', '00100', '00100', '00100', '00100', '00100'],
  '#': ['01010', '11111', '01010', '01010', '11111', '01010', '00000'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

/**
 * Pure-Node RGBA PNG forensic watermark overlay generator.
 * Works with FFmpeg's universal `overlay` filter on all platforms (no libfreetype/fontconfig dependency).
 */
export function renderWatermarkPngBuffer(rawText, maxWidth = 860) {
  const safeAscii = String(rawText || 'OPENSTUDIO FORENSIC')
    .toUpperCase()
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 64) || 'OPENSTUDIO FORENSIC';

  const scale = 2;
  const charW = 6 * scale;
  const charH = 7 * scale;
  const padX = 16;
  const padY = 10;
  const w = Math.min(maxWidth, Math.max(180, safeAscii.length * charW + padX * 2));
  const h = charH + padY * 2;
  const rowStride = 1 + w * 4;
  const raw = Buffer.alloc(rowStride * h);

  // Subtle dark translucent forensic pill background (rgba(8, 12, 22, 118))
  for (let y = 0; y < h; y += 1) {
    const rowOff = y * rowStride;
    raw[rowOff] = 0;
    for (let x = 0; x < w; x += 1) {
      const px = rowOff + 1 + x * 4;
      raw[px] = 8;
      raw[px + 1] = 12;
      raw[px + 2] = 22;
      raw[px + 3] = 118;
    }
  }

  for (let ci = 0; ci < safeAscii.length; ci += 1) {
    const ch = safeAscii[ci];
    const glyph = BITMAP_FONT_5X7[ch] || BITMAP_FONT_5X7['-'];
    const baseX = padX + ci * charW;
    if (baseX + 5 * scale >= w - 4) break;
    for (let gy = 0; gy < 7; gy += 1) {
      const rowBits = glyph[gy];
      for (let gx = 0; gx < 5; gx += 1) {
        if (rowBits[gx] !== '1') continue;
        for (let sy = 0; sy < scale; sy += 1) {
          for (let sx = 0; sx < scale; sx += 1) {
            const x = baseX + gx * scale + sx;
            const y = padY + gy * scale + sy;
            const px = y * rowStride + 1 + x * 4;
            raw[px] = 248;
            raw[px + 1] = 250;
            raw[px + 2] = 252;
            raw[px + 3] = 188;
          }
        }
      }
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type: Truecolor + Alpha (RGBA)
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * Pure helper composing FFmpeg post-pass video filter chain:
 *   1. `.cube` 3D Show LUT (`lut3d=file=show.cube`)
 *   2. Forensic RGBA PNG watermark (`overlay=...`)
 *   3. Optional SRT subtitles (`subtitles=...`)
 */
export function buildFfmpegPostPassPlan({
  hasLut = false,
  lutFileName = 'show.cube',
  hasWatermark = false,
  watermarkInputIdx = 1,
  shouldBurnSrt = false,
  localSrtName = 'subs.srt',
} = {}) {
  const videoFilters = [];
  let curLabel = '0:v';

  if (hasLut) {
    const nextLabel = 'v_lut';
    videoFilters.push(`[${curLabel}]lut3d=file=${lutFileName}[${nextLabel}]`);
    curLabel = nextLabel;
  }

  if (hasWatermark) {
    const nextLabel = 'v_wm';
    videoFilters.push(
      `[${curLabel}][${watermarkInputIdx}:v]overlay=x=(W-w)/2:y=H-h-24:format=auto[${nextLabel}]`
    );
    curLabel = nextLabel;
  }

  if (shouldBurnSrt) {
    const nextLabel = 'v_sub';
    const subStyle =
      'FontSize=18,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BorderStyle=1,Outline=2,Shadow=1,MarginV=24';
    videoFilters.push(`[${curLabel}]subtitles=${localSrtName}:force_style='${subStyle}'[${nextLabel}]`);
    curLabel = nextLabel;
  }

  const requiresReencode = videoFilters.length > 0;
  const finalVideoMap = requiresReencode ? `[${curLabel}]` : '0:v:0';
  return { videoFilters, finalVideoMap, requiresReencode };
}

function collectRealAudioTracks(episode, workspaceDir) {
  const tracks = [];
  const seenDiskPaths = new Set();

  const audioClips = Array.isArray(episode?.audioClips) ? episode.audioClips : [];
  for (let i = 0; i < audioClips.length; i++) {
    const clip = audioClips[i];
    if (!clip || clip.muted) continue;
    const rawUrl = clip.fileUrl || clip.previewUrl || clip.url || '';
    const diskPath = resolveDiskMediaPath(rawUrl, workspaceDir);
    if (!diskPath) continue;
    const ext = path.extname(diskPath).toLowerCase();
    if (!AUDIO_EXTS.has(ext) || !hasAudioStream(diskPath)) continue;

    const probedDur = probeDurationSec(diskPath);
    const clipDur = Number(clip.durationSec);
    const durationSec = Number.isFinite(clipDur) && clipDur > 0 ? clipDur : probedDur;
    tracks.push({
      id: clip.id || `clip_${i}`,
      track: ['dialogue', 'sfx', 'bgm'].includes(clip.track) ? clip.track : 'sfx',
      title: clip.title || `Audio ${i + 1}`,
      startSec: Math.max(0, Number(clip.startSec) || 0),
      durationSec,
      volume: clampNumber(clip.volume, 0, 2, clip.track === 'bgm' ? 0.35 : 0.9),
      diskPath,
      text: String(clip.text || ''),
    });
    seenDiskPaths.add(diskPath);
  }

  // Also pick up real canvas `audio` nodes (for single-canvas / MV / audio workflows)
  const audioNodes = sortNodesByPosition(
    (Array.isArray(episode?.canvasNodes) ? episode.canvasNodes : []).filter((n) => n?.type === 'audio')
  );
  for (let i = 0; i < audioNodes.length; i++) {
    const node = audioNodes[i];
    const url = getNodeBestPreviewUrl(node);
    const diskPath = resolveDiskMediaPath(url, workspaceDir);
    if (!diskPath || seenDiskPaths.has(diskPath)) continue;
    const ext = path.extname(diskPath).toLowerCase();
    if (!AUDIO_EXTS.has(ext) || !hasAudioStream(diskPath)) continue;

    const nd = node.data || {};
    const mode = String(nd.mode || '').toLowerCase();
    const inferredTrack = mode.includes('bgm') || mode.includes('music')
      ? 'bgm'
      : mode.includes('sfx')
        ? 'sfx'
        : 'dialogue';
    const probedDur = probeDurationSec(diskPath);
    const explicitDur = Number(nd.durationSec);
    const durationSec = Number.isFinite(explicitDur) && explicitDur > 0 ? explicitDur : probedDur;

    tracks.push({
      id: node.id || `aud_node_${i}`,
      track: inferredTrack,
      title: node.title || `Audio Node ${i + 1}`,
      startSec: Math.max(0, Number(nd.startSec) || 0),
      durationSec,
      volume: clampNumber(nd.volume, 0, 2, inferredTrack === 'bgm' ? 0.35 : 0.95),
      diskPath,
      text: String(nd.prompt || nd.text || ''),
    });
    seenDiskPaths.add(diskPath);
  }

  return tracks;
}

function buildDialogueDuckIntervals(tracks) {
  const raw = tracks
    .filter((t) => t.track === 'dialogue' && t.durationSec > 0)
    .map((t) => [t.startSec, t.startSec + t.durationSec])
    .sort((a, b) => a[0] - b[0]);

  if (raw.length === 0) return [];

  const merged = [raw[0]];
  for (let i = 1; i < raw.length; i++) {
    const prev = merged[merged.length - 1];
    const cur = raw[i];
    if (cur[0] <= prev[1] + 0.35) {
      prev[1] = Math.max(prev[1], cur[1]);
    } else {
      merged.push(cur);
    }
  }
  return merged.slice(0, 48);
}

function buildTrackFilterChain({ inputIdx, track, outputLabel, dialogueIntervals }) {
  const filters = ['aresample=44100', 'aformat=sample_fmts=fltp:channel_layouts=stereo'];

  if (track.durationSec > 0) {
    filters.push(`atrim=0:${track.durationSec.toFixed(3)}`, 'asetpts=PTS-STARTPTS');
  }

  const delayMs = Math.max(0, Math.round(track.startSec * 1000));
  if (delayMs > 0) {
    filters.push(`adelay=${delayMs}:all=1`);
  }

  const baseVol = clampNumber(track.volume, 0, 2, 1);
  if (track.track === 'bgm' && dialogueIntervals.length > 0) {
    const duckVol = Math.max(0.05, baseVol * 0.28);
    const cond = dialogueIntervals
      .map(([s, e]) => `between(t,${s.toFixed(2)},${e.toFixed(2)})`)
      .join('+');
    filters.push(`volume='if(gt(${cond},0),${duckVol.toFixed(3)},${baseVol.toFixed(3)})':eval=frame`);
  } else {
    filters.push(`volume=${baseVol.toFixed(3)}`);
  }

  return `[${inputIdx}:a]${filters.join(',')}[${outputLabel}]`;
}

function renderVideoSegment({ clip, outPath, width, height }) {
  const dur = clip.durationSec;
  const fadeDur = Math.min(0.35, Math.max(0.15, dur / 6));
  const fadeOutStart = Math.max(0, dur - fadeDur).toFixed(2);
  const vf = [
    `scale=${width}:${height}:force_original_aspect_ratio=decrease`,
    `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=#0b101b`,
    'setsar=1',
    `fps=${FPS}`,
    `fade=t=in:st=0:d=${fadeDur.toFixed(2)}`,
    `fade=t=out:st=${fadeOutStart}:d=${fadeDur.toFixed(2)}`,
    'format=yuv420p',
  ].join(',');

  const withAudio = hasAudioStream(clip.diskPath);
  const args = withAudio
    ? [
        '-y',
        '-i',
        clip.diskPath,
        '-t',
        dur.toFixed(2),
        '-vf',
        vf,
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '22',
        '-pix_fmt',
        'yuv420p',
        '-r',
        String(FPS),
        '-c:a',
        'aac',
        '-ar',
        '44100',
        '-ac',
        '2',
        '-b:a',
        '128k',
        '-shortest',
        outPath,
      ]
    : [
        '-y',
        '-i',
        clip.diskPath,
        '-f',
        'lavfi',
        '-i',
        'anullsrc=channel_layout=stereo:sample_rate=44100',
        '-t',
        dur.toFixed(2),
        '-map',
        '0:v:0',
        '-map',
        '1:a:0',
        '-vf',
        vf,
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '22',
        '-pix_fmt',
        'yuv420p',
        '-r',
        String(FPS),
        '-c:a',
        'aac',
        '-ar',
        '44100',
        '-ac',
        '2',
        '-b:a',
        '128k',
        '-shortest',
        outPath,
      ];

  runFfmpeg(args);
  return withAudio;
}

function renderImageSegment({ clip, outPath, width, height }) {
  const dur = clampDuration(clip.durationSec, 2, 6, 3);
  const fadeDur = Math.min(0.4, Math.max(0.18, dur / 6));
  const fadeOutStart = Math.max(0, dur - fadeDur).toFixed(2);
  const totalFrames = Math.max(FPS, Math.round(dur * FPS));

  const zoomW = width * 2;
  const zoomH = height * 2;
  const vf = [
    `scale=${zoomW}:${zoomH}:force_original_aspect_ratio=decrease`,
    `pad=${zoomW}:${zoomH}:(ow-iw)/2:(oh-ih)/2:color=#0b101b`,
    `zoompan=z='min(zoom+0.0007,1.06)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${totalFrames}:s=${width}x${height}:fps=${FPS}`,
    'setsar=1',
    `fade=t=in:st=0:d=${fadeDur.toFixed(2)}`,
    `fade=t=out:st=${fadeOutStart}:d=${fadeDur.toFixed(2)}`,
    'format=yuv420p',
  ].join(',');

  const args = [
    '-y',
    '-loop',
    '1',
    '-i',
    clip.diskPath,
    '-f',
    'lavfi',
    '-i',
    'anullsrc=channel_layout=stereo:sample_rate=44100',
    '-t',
    dur.toFixed(2),
    '-map',
    '0:v:0',
    '-map',
    '1:a:0',
    '-vf',
    vf,
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '22',
    '-pix_fmt',
    'yuv420p',
    '-r',
    String(FPS),
    '-c:a',
    'aac',
    '-ar',
    '44100',
    '-ac',
    '2',
    '-b:a',
    '128k',
    '-shortest',
    outPath,
  ];

  runFfmpeg(args);
}

function renderSlateSegment({ clip, outPath, width, height }) {
  const dur = clampDuration(clip.durationSec, 1.5, 10, 3);
  const fadeDur = Math.min(0.4, Math.max(0.18, dur / 6));
  const fadeOutStart = Math.max(0, dur - fadeDur).toFixed(2);
  const slateColor = SLATE_PALETTE[clip.index % SLATE_PALETTE.length];

  const vf = [
    'vignette=PI/4.5',
    `fade=t=in:st=0:d=${fadeDur.toFixed(2)}`,
    `fade=t=out:st=${fadeOutStart}:d=${fadeDur.toFixed(2)}`,
    'format=yuv420p',
  ].join(',');

  const args = [
    '-y',
    '-f',
    'lavfi',
    '-i',
    `color=c=${slateColor}:s=${width}x${height}:d=${dur.toFixed(2)}:r=${FPS}`,
    '-f',
    'lavfi',
    '-i',
    'anullsrc=channel_layout=stereo:sample_rate=44100',
    '-t',
    dur.toFixed(2),
    '-map',
    '0:v:0',
    '-map',
    '1:a:0',
    '-vf',
    vf,
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '23',
    '-pix_fmt',
    'yuv420p',
    '-r',
    String(FPS),
    '-c:a',
    'aac',
    '-ar',
    '44100',
    '-ac',
    '2',
    '-b:a',
    '128k',
    '-shortest',
    outPath,
  ];

  runFfmpeg(args);
}

function writeMatchingSrt(clips, audioClips, srtPath) {
  const cues = [];
  let cursor = 0;
  for (const clip of clips) {
    const start = cursor;
    const end = cursor + clip.durationSec;
    const text = String(clip.dialogue || '').trim();
    if (text) {
      const line = clip.speaker ? `${clip.speaker}：${text}` : text;
      cues.push(`${cues.length + 1}\n${formatSrtTime(start)} --> ${formatSrtTime(end)}\n${line}`);
    }
    cursor = end;
  }

  // Fallback: derive subtitles from dialogue audioClips if visual clips carry no dialogue
  if (cues.length === 0 && Array.isArray(audioClips)) {
    const dlgClips = audioClips
      .filter((c) => c && !c.muted && c.track === 'dialogue' && String(c.text || '').trim())
      .sort((a, b) => (Number(a.startSec) || 0) - (Number(b.startSec) || 0));
    for (const c of dlgClips) {
      const start = Math.max(0, Number(c.startSec) || 0);
      const dur = Math.max(0.8, Number(c.durationSec) || 3);
      cues.push(`${cues.length + 1}\n${formatSrtTime(start)} --> ${formatSrtTime(start + dur)}\n${String(c.text).trim()}`);
    }
  }

  if (cues.length === 0) return false;
  fs.writeFileSync(srtPath, `${cues.join('\n\n')}\n`, 'utf8');
  return true;
}

/**
 * Stitch episode shots (or fallback X-sorted visual canvasNodes) into a real playable H.264 MP4 via host FFmpeg,
 * with real multi-track audio mixing (A1 dialogue / A2 sfx / A3 bgm + automatic BGM ducking),
 * optional `.cube` 3D Show LUT grading (`lut3d`), optional forensic watermark PNG burn-in, and optional SRT burn-in.
 *
 * @param {{ episode: any, workspaceDir: string, project?: any, burnSubtitles?: boolean, lutPath?: string, watermarkText?: string }} params
 */
export async function exportRealFfmpegMp4({
  episode,
  workspaceDir,
  project,
  burnSubtitles = false,
  lutPath = '',
  watermarkText = '',
}) {
  const exportsDir = path.join(workspaceDir, 'exports');
  fs.mkdirSync(exportsDir, { recursive: true });

  const clips = collectVisualClips(episode, workspaceDir);
  if (clips.length === 0) {
    return {
      ok: false,
      error: '当前分集或画布尚无镜头与视觉素材节点，请先在画布或分镜台添加素材后再导出成片。',
      fileName: null,
      filePath: null,
      downloadUrl: null,
      srtUrl: null,
      durationSec: 0,
      segmentCount: 0,
      sizeBytes: 0,
      usedFfmpeg: false,
      audioTrackCount: 0,
      hasRealAudioMix: false,
      burnedSubtitles: false,
    };
  }

  const { width, height } = resolveTargetResolution(project?.aspectRatio);
  const epCode = sanitizeFileToken(episode?.code, 'canvas');
  const fileName = `${epCode}_master.mp4`;
  const srtFileName = `${epCode}_master.srt`;
  const outMp4Path = path.join(exportsDir, fileName);
  const outSrtPath = path.join(exportsDir, srtFileName);
  const tmpDir = path.join(exportsDir, `.tmp_stitch_${epCode}_${Date.now().toString(36)}`);

  fs.mkdirSync(tmpDir, { recursive: true });

  try {
    const segmentPaths = [];
    let totalDurationSec = 0;
    let hasEmbeddedVideoAudio = false;

    for (let i = 0; i < clips.length; i++) {
      const clip = clips[i];
      const segPath = path.join(tmpDir, `seg_${String(i).padStart(3, '0')}.mp4`);

      if (clip.kind === 'video') {
        const hadAudio = renderVideoSegment({ clip, outPath: segPath, width, height });
        if (hadAudio) hasEmbeddedVideoAudio = true;
      } else if (clip.kind === 'image') {
        renderImageSegment({ clip, outPath: segPath, width, height });
      } else {
        renderSlateSegment({ clip, outPath: segPath, width, height });
      }

      segmentPaths.push(segPath);
      totalDurationSec += clip.durationSec;
    }

    const concatListPath = path.join(tmpDir, 'concat_list.txt');
    const concatContent = segmentPaths
      .map((segPath) => `file '${segPath.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`)
      .join('\n');
    fs.writeFileSync(concatListPath, `${concatContent}\n`, 'utf8');

    const realAudioTracks = collectRealAudioTracks(episode, workspaceDir);
    const hasSrt = writeMatchingSrt(clips, episode?.audioClips, outSrtPath);
    const shouldBurn = Boolean(burnSubtitles && hasSrt);

    // Resolve optional `.cube` 3D Show LUT
    let resolvedLutPath = '';
    const candidateLut = String(lutPath || '').trim();
    if (candidateLut && fs.existsSync(candidateLut) && /\.cube$/i.test(candidateLut)) {
      resolvedLutPath = candidateLut;
    }
    const hasLut = Boolean(resolvedLutPath);

    // Resolve optional forensic watermark text
    const trimmedWatermark = String(watermarkText || '').trim();
    const hasWatermark = Boolean(trimmedWatermark);

    const needsPostPass = realAudioTracks.length > 0 || shouldBurn || hasLut || hasWatermark;

    const stitchedPath = needsPostPass ? path.join(tmpDir, 'stitched_base.mp4') : outMp4Path;

    runFfmpeg(
      [
        '-y',
        '-f',
        'concat',
        '-safe',
        '0',
        '-i',
        concatListPath,
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '22',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-ar',
        '44100',
        '-ac',
        '2',
        '-b:a',
        '128k',
        '-movflags',
        '+faststart',
        stitchedPath,
      ],
      180000
    );

    let burnedSubtitles = false;
    let appliedLut = false;
    let appliedWatermark = false;
    if (needsPostPass) {
      const postArgs = ['-y', '-i', stitchedPath];
      const filterParts = [];
      const mixLabels = [];
      let nextInputIdx = 1;

      if (realAudioTracks.length > 0) {
        const dialogueIntervals = buildDialogueDuckIntervals(realAudioTracks);
        if (hasEmbeddedVideoAudio) {
          filterParts.push('[0:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo[a_vid]');
          mixLabels.push('[a_vid]');
        }
        for (let i = 0; i < realAudioTracks.length; i++) {
          const track = realAudioTracks[i];
          postArgs.push('-i', track.diskPath);
          const label = `a_trk_${i}`;
          filterParts.push(
            buildTrackFilterChain({
              inputIdx: nextInputIdx,
              track,
              outputLabel: label,
              dialogueIntervals,
            })
          );
          nextInputIdx += 1;
          mixLabels.push(`[${label}]`);
        }

        const durFixed = Math.max(0.5, totalDurationSec).toFixed(3);
        if (mixLabels.length === 1) {
          filterParts.push(
            `${mixLabels[0]}atrim=0:${durFixed},apad=whole_dur=${durFixed},alimiter=limit=0.95[aout]`
          );
        } else {
          filterParts.push(
            `${mixLabels.join('')}amix=inputs=${mixLabels.length}:duration=longest:dropout_transition=0:normalize=0,atrim=0:${durFixed},apad=whole_dur=${durFixed},alimiter=limit=0.95[aout]`
          );
        }
      }

      let watermarkInputIdx = -1;
      if (hasLut) {
        fs.copyFileSync(resolvedLutPath, path.join(tmpDir, 'show.cube'));
      }
      if (hasWatermark) {
        const stamp = `${trimmedWatermark} | ${epCode} | ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`;
        const wmPngPath = path.join(tmpDir, 'watermark.png');
        fs.writeFileSync(wmPngPath, renderWatermarkPngBuffer(stamp, Math.max(320, width - 40)));
        postArgs.push('-i', wmPngPath);
        watermarkInputIdx = nextInputIdx;
        nextInputIdx += 1;
      }
      if (shouldBurn) {
        fs.copyFileSync(outSrtPath, path.join(tmpDir, 'subs.srt'));
      }

      const plan = buildFfmpegPostPassPlan({
        hasLut,
        lutFileName: 'show.cube',
        hasWatermark,
        watermarkInputIdx,
        shouldBurnSrt: shouldBurn,
        localSrtName: 'subs.srt',
      });
      if (plan.videoFilters.length > 0) {
        filterParts.push(...plan.videoFilters);
      }

      if (filterParts.length > 0) {
        postArgs.push('-filter_complex', filterParts.join(';'));
      }

      postArgs.push('-map', plan.finalVideoMap);
      postArgs.push('-map', realAudioTracks.length > 0 ? '[aout]' : '0:a:0');

      if (plan.requiresReencode) {
        postArgs.push(
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-crf',
          '22',
          '-pix_fmt',
          'yuv420p'
        );
      } else {
        postArgs.push('-c:v', 'copy');
      }

      if (realAudioTracks.length > 0) {
        postArgs.push('-c:a', 'aac', '-ar', '44100', '-ac', '2', '-b:a', '160k');
      } else {
        postArgs.push('-c:a', 'copy');
      }

      postArgs.push('-movflags', '+faststart', '-shortest', outMp4Path);

      runFfmpeg(postArgs, { timeoutMs: 180000, cwd: tmpDir });
      burnedSubtitles = shouldBurn;
      appliedLut = hasLut;
      appliedWatermark = hasWatermark;
    }

    const stat = fs.statSync(outMp4Path);
    const probedDur = probeDurationSec(outMp4Path);

    return {
      ok: true,
      fileName,
      filePath: outMp4Path,
      downloadUrl: `/exports/${fileName}`,
      srtUrl: hasSrt ? `/exports/${srtFileName}` : null,
      durationSec: Number((probedDur || totalDurationSec).toFixed(2)),
      segmentCount: segmentPaths.length,
      sizeBytes: stat.size,
      usedFfmpeg: true,
      audioTrackCount: realAudioTracks.length,
      hasRealAudioMix: realAudioTracks.length > 0,
      burnedSubtitles,
      appliedLut,
      lutName: appliedLut ? path.basename(resolvedLutPath) : null,
      appliedWatermark,
      watermarkText: appliedWatermark ? trimmedWatermark : null,
      resolution: { width, height },
    };
  } catch (err) {
    const stderrText = err?.stderr ? String(err.stderr).trim().slice(-600) : '';
    const detail = stderrText || err?.message || String(err);
    return {
      ok: false,
      error: `FFmpeg 成片拼接失败：${detail}`,
      fileName: null,
      filePath: null,
      downloadUrl: null,
      srtUrl: null,
      durationSec: 0,
      segmentCount: 0,
      sizeBytes: 0,
      usedFfmpeg: false,
      audioTrackCount: 0,
      hasRealAudioMix: false,
      burnedSubtitles: false,
    };
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup failures
    }
  }
}

/**
 * Collect all real image files (.png/.jpg/.jpeg/.webp/.svg) from current canvas/shots,
 * export them into `exports/<code_or_canvas>_images/` with a manifest JSON, and return downloadable entries.
 *
 * @param {{ episode: any, workspaceDir: string }} params
 */
export async function exportImageBundle({ episode, workspaceDir }) {
  const exportsDir = path.join(workspaceDir, 'exports');
  fs.mkdirSync(exportsDir, { recursive: true });

  const candidates = [];
  const seenPaths = new Set();

  const tryPush = (rawUrl, meta) => {
    const diskPath = resolveDiskMediaPath(rawUrl, workspaceDir);
    if (!diskPath || seenPaths.has(diskPath)) return;
    const ext = path.extname(diskPath).toLowerCase();
    if (!BUNDLE_IMAGE_EXTS.has(ext)) return;
    seenPaths.add(diskPath);
    candidates.push({ diskPath, ext, ...meta });
  };

  // 1. Collect from shots in sequence
  for (const shot of Array.isArray(episode?.shots) ? episode.shots : []) {
    tryPush(shot?.previewUrl, {
      sourceType: 'shot',
      sourceId: shot?.id || '',
      title: shot?.code ? `${shot.code}_${shot.title || ''}` : (shot?.title || 'shot'),
    });
  }

  // 2. Collect from X-sorted canvasNodes
  const sortedNodes = sortNodesByPosition(Array.isArray(episode?.canvasNodes) ? episode.canvasNodes : []);
  for (const node of sortedNodes) {
    tryPush(getNodeBestPreviewUrl(node), {
      sourceType: 'canvas_node',
      sourceId: node?.id || '',
      title: node?.title || node?.type || 'image',
    });
  }

  if (candidates.length === 0) {
    return {
      ok: false,
      bundleName: null,
      outputDir: null,
      manifestPath: null,
      manifestUrl: null,
      downloadUrl: null,
      count: 0,
      totalBytes: 0,
      files: [],
      error: '当前画布或分镜中尚无可导出的真实图片文件（.png/.jpg/.webp/.svg）。',
    };
  }

  const codeToken = sanitizeFileToken(episode?.code, 'canvas');
  const bundleName = `${codeToken}_images`;
  const outputDir = path.join(exportsDir, bundleName);
  fs.mkdirSync(outputDir, { recursive: true });

  const files = [];
  let totalBytes = 0;

  for (let i = 0; i < candidates.length; i++) {
    const item = candidates[i];
    const idxStr = String(i + 1).padStart(2, '0');
    const safeTitle = sanitizeFileToken(item.title, `img_${idxStr}`).slice(0, 48);
    const outFileName = `${idxStr}_${safeTitle}${item.ext}`;
    const outFilePath = path.join(outputDir, outFileName);
    fs.copyFileSync(item.diskPath, outFilePath);
    const stat = fs.statSync(outFilePath);
    totalBytes += stat.size;
    files.push({
      index: i + 1,
      title: item.title,
      sourceType: item.sourceType,
      sourceId: item.sourceId,
      fileName: outFileName,
      filePath: outFilePath,
      ext: item.ext,
      sizeBytes: stat.size,
      downloadUrl: `/exports/${bundleName}/${outFileName}`,
    });
  }

  const manifestPath = path.join(outputDir, 'manifest.json');
  const manifestData = {
    ok: true,
    bundleName,
    episodeCode: episode?.code || 'canvas',
    exportedAt: new Date().toISOString(),
    count: files.length,
    totalBytes,
    files: files.map(({ filePath: _omit, ...pub }) => pub),
  };
  fs.writeFileSync(manifestPath, JSON.stringify(manifestData, null, 2), 'utf8');

  return {
    ok: true,
    bundleName,
    outputDir,
    manifestPath,
    manifestUrl: `/exports/${bundleName}/manifest.json`,
    downloadUrl: `/exports/${bundleName}/manifest.json`,
    count: files.length,
    totalBytes,
    files,
    error: null,
  };
}

/**
 * Collect real audio files from `episode.audioClips` and canvas `audio` nodes,
 * transcode (single track) or mix via FFmpeg `amix` (multi-track with BGM ducking),
 * and output `exports/<code_or_canvas>_audio.mp3`.
 *
 * @param {{ episode: any, workspaceDir: string }} params
 */
export async function exportAudioBundle({ episode, workspaceDir }) {
  const exportsDir = path.join(workspaceDir, 'exports');
  fs.mkdirSync(exportsDir, { recursive: true });

  const tracks = collectRealAudioTracks(episode, workspaceDir);
  if (tracks.length === 0) {
    return {
      ok: false,
      fileName: null,
      filePath: null,
      downloadUrl: null,
      durationSec: 0,
      trackCount: 0,
      sizeBytes: 0,
      error: '当前时间线与画布中尚无可导出的真实音频文件，请先上传或生成音频素材。',
    };
  }

  const codeToken = sanitizeFileToken(episode?.code, 'canvas');
  const fileName = `${codeToken}_audio.mp3`;
  const outMp3Path = path.join(exportsDir, fileName);

  try {
    if (tracks.length === 1) {
      const only = tracks[0];
      const filters = ['aresample=44100', 'aformat=sample_fmts=fltp:channel_layouts=stereo'];
      if (only.durationSec > 0) {
        filters.push(`atrim=0:${only.durationSec.toFixed(3)}`, 'asetpts=PTS-STARTPTS');
      }
      const delayMs = Math.max(0, Math.round(only.startSec * 1000));
      if (delayMs > 0) {
        filters.push(`adelay=${delayMs}:all=1`);
      }
      filters.push(`volume=${clampNumber(only.volume, 0, 2, 1).toFixed(3)}`);

      runFfmpeg(
        [
          '-y',
          '-i',
          only.diskPath,
          '-af',
          filters.join(','),
          '-c:a',
          'libmp3lame',
          '-ar',
          '44100',
          '-ac',
          '2',
          '-b:a',
          '192k',
          outMp3Path,
        ],
        120000
      );
    } else {
      const dialogueIntervals = buildDialogueDuckIntervals(tracks);
      const args = ['-y'];
      const filterParts = [];
      const mixLabels = [];

      for (let i = 0; i < tracks.length; i++) {
        const track = tracks[i];
        args.push('-i', track.diskPath);
        const label = `a_${i}`;
        filterParts.push(
          buildTrackFilterChain({
            inputIdx: i,
            track,
            outputLabel: label,
            dialogueIntervals,
          })
        );
        mixLabels.push(`[${label}]`);
      }

      filterParts.push(
        `${mixLabels.join('')}amix=inputs=${mixLabels.length}:duration=longest:dropout_transition=0:normalize=0,alimiter=limit=0.95[aout]`
      );

      args.push(
        '-filter_complex',
        filterParts.join(';'),
        '-map',
        '[aout]',
        '-c:a',
        'libmp3lame',
        '-ar',
        '44100',
        '-ac',
        '2',
        '-b:a',
        '192k',
        outMp3Path
      );

      runFfmpeg(args, 180000);
    }

    const stat = fs.statSync(outMp3Path);
    const probedDur = probeDurationSec(outMp3Path);
    const computedDur = tracks.reduce((acc, t) => Math.max(acc, t.startSec + (t.durationSec || 0)), 0);

    return {
      ok: true,
      fileName,
      filePath: outMp3Path,
      downloadUrl: `/exports/${fileName}`,
      durationSec: Number((probedDur || computedDur).toFixed(2)),
      trackCount: tracks.length,
      sizeBytes: stat.size,
      error: null,
    };
  } catch (err) {
    const stderrText = err?.stderr ? String(err.stderr).trim().slice(-600) : '';
    const detail = stderrText || err?.message || String(err);
    return {
      ok: false,
      fileName: null,
      filePath: null,
      downloadUrl: null,
      durationSec: 0,
      trackCount: tracks.length,
      sizeBytes: 0,
      error: `FFmpeg 音频混音导出失败：${detail}`,
    };
  }
}

// ============================================================================
// JianYing (CapCut CN) Pro Self-Contained Draft Bundle Exporter
// ============================================================================

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32Buf(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makePngChunk(typeStr, dataBuf) {
  const typeBuf = Buffer.from(typeStr, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(dataBuf.length, 0);
  const crcInput = Buffer.concat([typeBuf, dataBuf]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32Buf(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, dataBuf, crcBuf]);
}

function hexToRgb(hex) {
  const clean = String(hex || '#131c31').replace(/^#/, '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean.padEnd(6, '0');
  return [
    parseInt(full.slice(0, 2), 16) || 19,
    parseInt(full.slice(2, 4), 16) || 28,
    parseInt(full.slice(4, 6), 16) || 49,
  ];
}

/**
 * Pure-Node zero-dependency standard RGB PNG slate generator so unrendered/SVG shots
 * are exported as real PNG images that JianYing Pro can import without black-screen errors.
 */
export function generateSlatePngBuffer(width, height, hexColor = '#131c31') {
  const w = Math.max(64, Math.min(1920, Math.round(Number(width) || 540)));
  const h = Math.max(64, Math.min(1920, Math.round(Number(height) || 960)));
  const [baseR, baseG, baseB] = hexToRgb(hexColor);
  const rowStride = 1 + w * 3;
  const raw = Buffer.alloc(rowStride * h);
  const barTop = Math.floor(h * 0.08);
  const barBottom = Math.floor(h * 0.92);

  for (let y = 0; y < h; y += 1) {
    const rowOff = y * rowStride;
    raw[rowOff] = 0; // PNG filter type: None
    const isLetterbox = y < barTop || y >= barBottom;
    const grad = Math.round((y / h) * 18);
    const r = isLetterbox ? Math.max(8, baseR - 10) : Math.min(255, baseR + grad);
    const g = isLetterbox ? Math.max(10, baseG - 10) : Math.min(255, baseG + grad);
    const b = isLetterbox ? Math.max(16, baseB - 8) : Math.min(255, baseB + grad + 8);
    for (let x = 0; x < w; x += 1) {
      const px = rowOff + 1 + x * 3;
      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type: Truecolor RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function makeJyUuid() {
  return crypto.randomUUID().toUpperCase();
}

/**
 * Export a self-contained JianYing Pro (CapCut CN) draft directory containing:
 *   - `draft_content.json` (standard v360000 schema with videos, audios, texts, speeds, canvases & tracks)
 *   - `draft_meta_info.json` (required by JianYing Pro draft browser)
 *   - `draft_settings` (INI header)
 *   - `Resources/` (copied real raster/video/audio media + auto-generated PNG slates for unrendered/SVG shots)
 */
export function exportJianyingDraftBundle({ project, episode, workspaceDir }) {
  const projId = sanitizeFileToken(project?.id || 'project', 'project');
  const epCode = sanitizeFileToken(episode?.code || 'EP01', 'EP01');
  const folderName = `${projId}_${epCode}_jianying`;
  const outDir = path.join(workspaceDir, 'exports', folderName);
  const resourcesDir = path.join(outDir, 'Resources');
  fs.mkdirSync(resourcesDir, { recursive: true });

  const ratioMap = {
    '9:16': [1080, 1920],
    '1:1': [1080, 1080],
    '3:4': [1080, 1440],
    '4:5': [1080, 1350],
    '2.39:1': [1920, 804],
  };
  const ratio = String(project?.aspectRatio || '16:9').trim();
  const [canvasW, canvasH] = ratioMap[ratio] || [1920, 1080];
  const slateW = Math.round(canvasW / 2);
  const slateH = Math.round(canvasH / 2);

  const clips = collectVisualClips(episode, workspaceDir);
  const draftId = makeJyUuid();
  const nowSec = Math.floor(Date.now() / 1000);
  const nowUs = Date.now() * 1000;

  const videoMaterials = [];
  const textMaterials = [];
  const audioMaterials = [];
  const speedMaterials = [];
  const canvasMaterials = [];
  const soundChannelMaterials = [];
  const metaVideoEntries = [];
  const metaAudioEntries = [];

  const videoSegments = [];
  const textSegments = [];
  const audioSegments = [];

  let cursorUs = 0;
  let realAssetCount = 0;
  let placeholderCount = 0;
  const placeholderShotCodes = [];

  for (let i = 0; i < clips.length; i += 1) {
    const clip = clips[i];
    const durUs = Math.round(Number(clip.durationSec || 3.5) * 1_000_000);
    const matId = makeJyUuid();
    const speedId = makeJyUuid();
    const canvasId = makeJyUuid();
    const soundMapId = makeJyUuid();
    const safeCode = sanitizeFileToken(clip.code || `S${String(i + 1).padStart(2, '0')}`, `S${i + 1}`);

    let finalPath = '';
    let jyType = 'photo';
    let isRealMedia = false;
    const clipDiskPath = clip.diskPath || clip.filePath || null;

    if ((clip.kind === 'video' || clip.kind === 'image') && clipDiskPath && fs.existsSync(clipDiskPath)) {
      const ext = path.extname(clipDiskPath).toLowerCase();
      const targetName = `${String(i + 1).padStart(2, '0')}_${safeCode}${ext}`;
      finalPath = path.join(resourcesDir, targetName);
      fs.copyFileSync(clipDiskPath, finalPath);
      jyType = clip.kind === 'video' ? 'video' : 'photo';
      isRealMedia = true;
      realAssetCount += 1;
    } else {
      const targetName = `${String(i + 1).padStart(2, '0')}_${safeCode}_slate.png`;
      finalPath = path.join(resourcesDir, targetName);
      const pngBuf = generateSlatePngBuffer(slateW, slateH, SLATE_PALETTE[i % SLATE_PALETTE.length]);
      fs.writeFileSync(finalPath, pngBuf);
      jyType = 'photo';
      placeholderCount += 1;
      placeholderShotCodes.push(clip.code || `S${String(i + 1).padStart(2, '0')}`);
    }

    const materialName = `${clip.code || `S${i + 1}`}_${clip.title || '镜头'}`.slice(0, 64);

    videoMaterials.push({
      id: matId,
      path: finalPath,
      type: jyType,
      duration: durUs,
      width: isRealMedia ? canvasW : slateW,
      height: isRealMedia ? canvasH : slateH,
      material_name: materialName,
      category_name: 'local',
      has_audio: jyType === 'video',
    });
    metaVideoEntries.push({
      create_time: nowSec,
      duration: durUs,
      extra_info: materialName,
      file_Path: finalPath,
      height: isRealMedia ? canvasH : slateH,
      id: matId,
      import_time: nowSec,
      metetype: jyType,
      type: 0,
      width: isRealMedia ? canvasW : slateW,
    });

    speedMaterials.push({ id: speedId, mode: 0, speed: 1.0, type: 'speed' });
    canvasMaterials.push({
      id: canvasId,
      type: 'canvas_color',
      color: '#000000',
      blur: 0.0,
    });
    soundChannelMaterials.push({
      id: soundMapId,
      audio_channel_mapping: 0,
      is_config_open: false,
      type: 'none',
    });

    videoSegments.push({
      id: makeJyUuid(),
      material_id: matId,
      extra_material_refs: [speedId, canvasId, soundMapId],
      target_timerange: { start: cursorUs, duration: durUs },
      source_timerange: { start: 0, duration: durUs },
      render_index: 0,
      speed: 1.0,
      volume: 1.0,
      visible: true,
      enable_adjust: true,
      clip: {
        alpha: 1.0,
        flip: { horizontal: false, vertical: false },
        rotation: 0.0,
        scale: { x: 1.0, y: 1.0 },
        transform: { x: 0.0, y: 0.0 },
      },
      extra_info: {
        code: clip.code,
        framing: clip.framing,
        cameraMove: clip.cameraMove,
        isPlaceholder: !isRealMedia,
      },
    });

    if (clip.dialogue && clip.dialogue.trim()) {
      const textMatId = makeJyUuid();
      const subtitleLine = `${clip.speaker ? `${clip.speaker}：` : ''}${clip.dialogue.trim()}`;
      const jyRichText = JSON.stringify({
        styles: [
          {
            fill: {
              alpha: 1.0,
              content: { render_type: 'solid', solid: { alpha: 1.0, color: [1.0, 1.0, 1.0] } },
            },
            size: 7.0,
            useLetterColor: true,
            range: [0, subtitleLine.length],
          },
        ],
        text: subtitleLine,
      });

      textMaterials.push({
        id: textMatId,
        type: 'subtitle',
        content: jyRichText,
        font_size: 7.0,
        alignment: 1,
        text_color: '#FFFFFF',
        background_alpha: 0.45,
        background_color: '#000000',
      });
      textSegments.push({
        id: makeJyUuid(),
        material_id: textMatId,
        extra_material_refs: [],
        target_timerange: { start: cursorUs, duration: durUs },
        source_timerange: { start: 0, duration: durUs },
        render_index: 14000,
        visible: true,
        clip: {
          alpha: 1.0,
          flip: { horizontal: false, vertical: false },
          rotation: 0.0,
          scale: { x: 1.0, y: 1.0 },
          transform: { x: 0.0, y: -0.78 },
        },
      });
    }

    cursorUs += durUs;
  }

  // Real local audio clips copied into Resources/ (does not require ffprobe to be installed)
  const rawAudioTracks = [];
  const seenAudioPaths = new Set();
  for (let i = 0; i < (Array.isArray(episode?.audioClips) ? episode.audioClips.length : 0); i += 1) {
    const c = episode.audioClips[i];
    if (!c || c.muted) continue;
    const diskPath = resolveDiskMediaPath(c.fileUrl || c.previewUrl || c.url || '', workspaceDir);
    if (!diskPath || seenAudioPaths.has(diskPath)) continue;
    if (!AUDIO_EXTS.has(path.extname(diskPath).toLowerCase())) continue;
    seenAudioPaths.add(diskPath);
    rawAudioTracks.push({
      track: c.track || 'audio',
      title: c.title || `Audio ${i + 1}`,
      startSec: Math.max(0, Number(c.startSec) || 0),
      durationSec: Math.max(0.5, Number(c.durationSec) || 3),
      volume: clampNumber(c.volume, 0, 2, c.track === 'bgm' ? 0.35 : 0.9),
      diskPath,
    });
  }
  for (const n of Array.isArray(episode?.canvasNodes) ? episode.canvasNodes : []) {
    if (n?.type !== 'audio') continue;
    const diskPath = resolveDiskMediaPath(getNodeBestPreviewUrl(n), workspaceDir);
    if (!diskPath || seenAudioPaths.has(diskPath)) continue;
    if (!AUDIO_EXTS.has(path.extname(diskPath).toLowerCase())) continue;
    seenAudioPaths.add(diskPath);
    rawAudioTracks.push({
      track: String(n.data?.audioTrackKind || 'audio'),
      title: n.title || 'Audio Node',
      startSec: Math.max(0, Number(n.data?.startSec) || 0),
      durationSec: Math.max(0.5, Number(n.data?.durationSec) || 3),
      volume: clampNumber(n.data?.volume, 0, 2, 0.9),
      diskPath,
    });
  }

  for (let i = 0; i < rawAudioTracks.length; i += 1) {
    const tr = rawAudioTracks[i];
    const audioDiskPath = tr.diskPath || tr.filePath || null;
    if (!audioDiskPath || !fs.existsSync(audioDiskPath)) continue;
    const ext = path.extname(audioDiskPath).toLowerCase() || '.mp3';
    const targetName = `audio_${String(i + 1).padStart(2, '0')}_${sanitizeFileToken(tr.track, 'audio')}${ext}`;
    const finalAudioPath = path.join(resourcesDir, targetName);
    fs.copyFileSync(audioDiskPath, finalAudioPath);

    const startUs = Math.round(Number(tr.startSec || 0) * 1_000_000);
    const durUs = Math.round(Math.max(0.5, Number(tr.durationSec || 3)) * 1_000_000);
    const audMatId = makeJyUuid();
    const audSpeedId = makeJyUuid();
    const audSoundMapId = makeJyUuid();

    audioMaterials.push({
      id: audMatId,
      path: finalAudioPath,
      type: 'extract_music',
      duration: durUs,
      name: tr.title || targetName,
      category_name: 'local',
    });
    metaAudioEntries.push({
      create_time: nowSec,
      duration: durUs,
      extra_info: tr.title || targetName,
      file_Path: finalAudioPath,
      height: 0,
      id: audMatId,
      import_time: nowSec,
      metetype: 'music',
      type: 0,
      width: 0,
    });
    speedMaterials.push({ id: audSpeedId, mode: 0, speed: 1.0, type: 'speed' });
    soundChannelMaterials.push({
      id: audSoundMapId,
      audio_channel_mapping: 0,
      is_config_open: false,
      type: 'none',
    });
    audioSegments.push({
      id: makeJyUuid(),
      material_id: audMatId,
      extra_material_refs: [audSpeedId, audSoundMapId],
      target_timerange: { start: startUs, duration: durUs },
      source_timerange: { start: 0, duration: durUs },
      render_index: 0,
      speed: 1.0,
      volume: Number(tr.volume ?? 1),
      visible: true,
    });
  }

  const tracks = [
    { id: makeJyUuid(), type: 'video', attribute: 0, flag: 0, segments: videoSegments },
  ];
  if (textSegments.length > 0) {
    tracks.push({ id: makeJyUuid(), type: 'text', attribute: 0, flag: 0, segments: textSegments });
  }
  if (audioSegments.length > 0) {
    tracks.push({ id: makeJyUuid(), type: 'audio', attribute: 0, flag: 0, segments: audioSegments });
  }

  const draftName = `${project?.title || 'OpenStudio'} - ${episode?.title || epCode}`;
  const draftContent = {
    id: draftId,
    version: 360000,
    new_version: '110.0.0',
    fps: 30.0,
    duration: cursorUs,
    name: draftName,
    canvas_config: { width: canvasW, height: canvasH, ratio },
    materials: {
      videos: videoMaterials,
      audios: audioMaterials,
      texts: textMaterials,
      speeds: speedMaterials,
      canvases: canvasMaterials,
      sound_channel_mappings: soundChannelMaterials,
      effects: [],
      transitions: [],
      stickers: [],
    },
    tracks,
    platform: { os: process.platform === 'darwin' ? 'mac' : 'windows', app_source: 'openstudio' },
  };

  const draftMetaInfo = {
    draft_id: draftId,
    draft_name: draftName,
    draft_fold_path: outDir,
    draft_root_path: path.dirname(outDir),
    draft_removable_storage_device: '',
    draft_cover: videoMaterials[0]?.path || '',
    tm_draft_create: nowUs,
    tm_draft_modified: nowUs,
    tm_duration: cursorUs,
    draft_materials: [
      { type: 0, value: metaVideoEntries },
      { type: 1, value: metaAudioEntries },
    ],
    generated_by: 'OpenStudio',
  };

  const draftSettingsIni = `[General]\ndraft_last_edit_time=${nowSec}\n`;

  const outFile = path.join(outDir, 'draft_content.json');
  fs.writeFileSync(outFile, JSON.stringify(draftContent, null, 2), 'utf8');
  fs.writeFileSync(path.join(outDir, 'draft_meta_info.json'), JSON.stringify(draftMetaInfo, null, 2), 'utf8');
  fs.writeFileSync(path.join(outDir, 'draft_settings'), draftSettingsIni, 'utf8');

  const noteParts = [`真实素材 ${realAssetCount} 段`];
  if (placeholderCount > 0) {
    noteParts.push(`PNG 占位卡 ${placeholderCount} 段（未出图：${placeholderShotCodes.slice(0, 6).join(', ')}${placeholderShotCodes.length > 6 ? '…' : ''}）`);
  }
  if (audioSegments.length > 0) {
    noteParts.push(`音轨 ${audioSegments.length} 段`);
  }

  return {
    ok: true,
    path: outFile,
    draftDir: outDir,
    downloadUrl: `/exports/${folderName}/draft_content.json`,
    format: 'jianying',
    shotCount: clips.length,
    realAssetCount,
    placeholderCount,
    placeholderShotCodes,
    audioTrackCount: audioSegments.length,
    durationSec: Number((cursorUs / 1_000_000).toFixed(2)),
    note: `已导出自包含剪映专业版草稿（${noteParts.join(' · ')}，含 draft_meta_info.json 与 Resources/）`,
  };
}

// ============================================================================
// Sprint D — 4-Track 48kHz / 24-bit PCM WAV Audio Stems Exporter
// ============================================================================

/**
 * Pure-Node RIFF/WAVE generator for standard 48kHz / 24-bit Stereo PCM WAV (`pcm_s24le`).
 * Produces frame-accurate silent stems when a track has no clips or when FFmpeg is unavailable.
 */
export function buildSilentPcm24WavBuffer(durationSec = 2, sampleRate = 48000, channels = 2) {
  const safeDur = Math.max(0.5, Math.min(60, Number(durationSec) || 2));
  const sr = Math.max(8000, Number(sampleRate) || 48000);
  const ch = Math.max(1, Math.min(2, Number(channels) || 2));
  const bitsPerSample = 24;
  const bytesPerSample = bitsPerSample / 8; // 3
  const blockAlign = ch * bytesPerSample; // 6 for stereo 24-bit
  const byteRate = sr * blockAlign; // 288000 for 48kHz 24-bit stereo
  const totalFrames = Math.round(safeDur * sr);
  const dataSize = totalFrames * blockAlign;

  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16); // PCM fmt chunk size
  buf.writeUInt16LE(1, 20); // AudioFormat = 1 (PCM)
  buf.writeUInt16LE(ch, 22);
  buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(byteRate, 28);
  buf.writeUInt16LE(blockAlign, 32);
  buf.writeUInt16LE(bitsPerSample, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataSize, 40);
  // Remaining bytes are zero-initialized silence (0x000000 = 0 in signed 24-bit PCM)
  return buf;
}

function classifyStemKey(rawTrack, title = '') {
  const t = `${String(rawTrack || '')} ${String(title || '')}`.toLowerCase();
  if (/(dialogue|dialog|voice|vo|dx|对白|配音|台词)/.test(t)) return 'dx';
  if (/(ambience|ambient|env|roomtone|atmo|环境音|氛围音|底噪)/.test(t)) return 'ambience';
  if (/(bgm|music|score|ost|配乐|音乐)/.test(t)) return 'bgm';
  return 'foley';
}

const STEM_SPECS = [
  { key: 'dx', fileName: '01_DX_Dialogue.wav', label: 'DX 对白轨 (Dialogue)' },
  { key: 'foley', fileName: '02_Foley_SFX.wav', label: 'Foley / SFX 动效轨' },
  { key: 'ambience', fileName: '03_Ambience.wav', label: 'Ambience 环境氛围轨' },
  { key: 'bgm', fileName: '04_BGM_Score.wav', label: 'BGM 配乐轨 (Score)' },
];

/**
 * Export 4 separate professional 48kHz / 24-bit PCM WAV stems + FullMix + manifest.
 * Uses bundled FFmpeg when real clips & FFmpeg binary exist; guarantees valid 48k/24b WAV stems even on empty tracks.
 */
export async function exportAudioStemsWav({ episode, workspaceDir }) {
  const exportsDir = path.join(workspaceDir, 'exports');
  fs.mkdirSync(exportsDir, { recursive: true });

  const epCode = sanitizeFileToken(episode?.code || 'EP01', 'EP01');
  const folderName = `${epCode}_stems_48k24b`;
  const outputDir = path.join(exportsDir, folderName);
  fs.mkdirSync(outputDir, { recursive: true });

  const shots = Array.isArray(episode?.shots) ? episode.shots : [];
  const shotsDur = shots.reduce((acc, s) => acc + Math.max(0.5, Number(s?.durationSec || 3)), 0);

  // Collect real audio clips (with or without ffprobe)
  const ffmpegOk = isFfmpegAvailable();
  const realTracks = ffmpegOk ? collectRealAudioTracks(episode, workspaceDir) : [];
  const audioDur = realTracks.reduce((acc, tr) => Math.max(acc, tr.startSec + (tr.durationSec || 0)), 0);
  const targetDurSec = Number(Math.max(2, shotsDur, audioDur).toFixed(2));
  const durFixed = targetDurSec.toFixed(3);

  const grouped = { dx: [], foley: [], ambience: [], bgm: [] };
  for (const tr of realTracks) {
    const key = classifyStemKey(tr.track, tr.title);
    grouped[key].push(tr);
  }

  const renderStemViaFfmpeg = (tracks, outWavPath, useDucking = false) => {
    const dialogueIntervals = useDucking ? buildDialogueDuckIntervals(tracks) : [];
    const args = ['-y'];
    const filterParts = [];
    const mixLabels = [];

    for (let i = 0; i < tracks.length; i += 1) {
      const tr = tracks[i];
      args.push('-i', tr.diskPath);
      const label = `s_${i}`;
      const filters = ['aresample=48000', 'aformat=sample_fmts=s32:channel_layouts=stereo'];
      if (tr.durationSec > 0) {
        filters.push(`atrim=0:${tr.durationSec.toFixed(3)}`, 'asetpts=PTS-STARTPTS');
      }
      const delayMs = Math.max(0, Math.round(tr.startSec * 1000));
      if (delayMs > 0) filters.push(`adelay=${delayMs}:all=1`);
      const baseVol = clampNumber(tr.volume, 0, 2, tr.track === 'bgm' ? 0.35 : 0.95);
      if (useDucking && tr.track === 'bgm' && dialogueIntervals.length > 0) {
        const duckVol = Math.max(0.05, baseVol * 0.28);
        const cond = dialogueIntervals
          .map(([s, e]) => `between(t,${s.toFixed(2)},${e.toFixed(2)})`)
          .join('+');
        filters.push(`volume='if(gt(${cond},0),${duckVol.toFixed(3)},${baseVol.toFixed(3)})':eval=frame`);
      } else {
        filters.push(`volume=${baseVol.toFixed(3)}`);
      }
      filterParts.push(`[${i}:a]${filters.join(',')}[${label}]`);
      mixLabels.push(`[${label}]`);
    }

    if (mixLabels.length === 1) {
      filterParts.push(`${mixLabels[0]}atrim=0:${durFixed},apad=whole_dur=${durFixed}[aout]`);
    } else {
      filterParts.push(
        `${mixLabels.join('')}amix=inputs=${mixLabels.length}:duration=longest:dropout_transition=0:normalize=0,atrim=0:${durFixed},apad=whole_dur=${durFixed},alimiter=limit=0.95[aout]`
      );
    }

    args.push(
      '-filter_complex',
      filterParts.join(';'),
      '-map',
      '[aout]',
      '-c:a',
      'pcm_s24le',
      '-ar',
      '48000',
      '-ac',
      '2',
      outWavPath
    );
    runFfmpeg(args, 180000);
  };

  const stems = [];
  let totalBytes = 0;
  let usedFfmpegCount = 0;

  for (const spec of STEM_SPECS) {
    const outPath = path.join(outputDir, spec.fileName);
    const stemTracks = grouped[spec.key];
    let renderedWithFfmpeg = false;
    if (ffmpegOk && stemTracks.length > 0) {
      renderStemViaFfmpeg(stemTracks, outPath, false);
      renderedWithFfmpeg = true;
      usedFfmpegCount += 1;
    } else {
      fs.writeFileSync(outPath, buildSilentPcm24WavBuffer(targetDurSec, 48000, 2));
    }
    const stat = fs.statSync(outPath);
    totalBytes += stat.size;
    stems.push({
      key: spec.key,
      label: spec.label,
      fileName: spec.fileName,
      filePath: outPath,
      downloadUrl: `/exports/${folderName}/${spec.fileName}`,
      clipCount: stemTracks.length,
      renderedWithFfmpeg,
      sampleRate: 48000,
      bitDepth: 24,
      channels: 2,
      codec: 'pcm_s24le',
      sizeBytes: stat.size,
    });
  }

  // Full Mix stem (`00_FullMix_48k24b.wav`)
  const fullMixName = '00_FullMix_48k24b.wav';
  const fullMixPath = path.join(outputDir, fullMixName);
  let fullMixUsedFfmpeg = false;
  if (ffmpegOk && realTracks.length > 0) {
    renderStemViaFfmpeg(realTracks, fullMixPath, true);
    fullMixUsedFfmpeg = true;
    usedFfmpegCount += 1;
  } else {
    fs.writeFileSync(fullMixPath, buildSilentPcm24WavBuffer(targetDurSec, 48000, 2));
  }
  const fullMixStat = fs.statSync(fullMixPath);
  totalBytes += fullMixStat.size;
  stems.unshift({
    key: 'full_mix',
    label: 'Full Mix 全轨母带 (48kHz/24-bit)',
    fileName: fullMixName,
    filePath: fullMixPath,
    downloadUrl: `/exports/${folderName}/${fullMixName}`,
    clipCount: realTracks.length,
    renderedWithFfmpeg: fullMixUsedFfmpeg,
    sampleRate: 48000,
    bitDepth: 24,
    channels: 2,
    codec: 'pcm_s24le',
    sizeBytes: fullMixStat.size,
  });

  const manifestPath = path.join(outputDir, 'stems_manifest.json');
  const manifest = {
    ok: true,
    format: 'audio_stems',
    folderName,
    episodeCode: episode?.code || epCode,
    sampleRate: 48000,
    bitDepth: 24,
    channels: 2,
    codec: 'pcm_s24le',
    durationSec: targetDurSec,
    totalBytes,
    usedFfmpeg: usedFfmpegCount > 0,
    exportedAt: new Date().toISOString(),
    stems: stems.map(({ filePath: _omit, ...pub }) => pub),
  };
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');

  return {
    ok: true,
    format: 'audio_stems',
    folderName,
    outputDir,
    filePath: manifestPath,
    path: manifestPath,
    fileName: `${folderName}/stems_manifest.json`,
    manifestPath,
    manifestUrl: `/exports/${folderName}/stems_manifest.json`,
    downloadUrl: `/exports/${folderName}/stems_manifest.json`,
    sampleRate: 48000,
    bitDepth: 24,
    channels: 2,
    codec: 'pcm_s24le',
    durationSec: targetDurSec,
    count: stems.length,
    totalBytes,
    sizeBytes: totalBytes,
    usedFfmpeg: usedFfmpegCount > 0,
    stems,
    note: `已导出 4 轨专业分轨 + FullMix (48kHz / 24-bit PCM WAV · ${stems.length} 个文件 · ${Math.round(totalBytes / 1024)}KB)`,
  };
}

// ============================================================================
// Sprint D — On-Set Camera Dispatch Pack (HTML + 2D Blocking SVG) & Blender Script (Beta)
// ============================================================================

function parseFocalLengthMm(shot) {
  const raw = `${shot?.lens || ''} ${shot?.prompt || ''} ${shot?.framing || ''}`;
  const m = raw.match(/(\d{2,3})\s*mm/i);
  if (m) {
    const val = parseInt(m[1], 10);
    if (val >= 12 && val <= 200) return val;
  }
  const fr = String(shot?.framing || '').toLowerCase();
  if (/(特写|close|ecu|mcu)/.test(fr)) return 85;
  if (/(全景|远景|wide|establishing|ews)/.test(fr)) return 24;
  if (/(中近|medium close)/.test(fr)) return 50;
  return 35;
}

function escapeHtmlSafe(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderShotBlockingSvg(shot, focalMm) {
  const w = 240;
  const h = 156;
  const previz = shot?.previz || {};
  const camX = clampNumber(previz.cameraX ?? 50, 12, 88, 50) * (w / 100);
  const camY = clampNumber(previz.cameraY ?? 84, 24, 92, 84) * (h / 100);
  const targetX = clampNumber(previz.targetX ?? 50, 15, 85, 50) * (w / 100);
  const targetY = clampNumber(previz.targetY ?? 36, 15, 75, 36) * (h / 100);

  // Horizontal FOV from 36mm full-frame sensor
  const fovRad = 2 * Math.atan(36 / (2 * Math.max(14, focalMm)));
  const aimAngle = Math.atan2(targetY - camY, targetX - camX);
  const rayLen = 96;
  const leftX = (camX + Math.cos(aimAngle - fovRad / 2) * rayLen).toFixed(1);
  const leftY = (camY + Math.sin(aimAngle - fovRad / 2) * rayLen).toFixed(1);
  const rightX = (camX + Math.cos(aimAngle + fovRad / 2) * rayLen).toFixed(1);
  const rightY = (camY + Math.sin(aimAngle + fovRad / 2) * rayLen).toFixed(1);

  const isGreenScreen = Boolean(
    shot?.greenScreen ||
      shot?.productionMode === 'live_actor_ai_bg' ||
      shot?.productionMode === 'live_vfx_ext' ||
      /绿幕|蓝幕|chromakey|green\s*screen/i.test(`${shot?.notes || ''} ${shot?.prompt || ''}`)
  );

  const actors = Array.isArray(previz.actors) && previz.actors.length > 0
    ? previz.actors
    : [
        {
          label: shot?.speaker || 'A',
          x: 50,
          y: 38,
          color: '#38bdf8',
        },
      ];

  const actorSvg = actors
    .slice(0, 6)
    .map((a, idx) => {
      const ax = clampNumber(a.x, 10, 90, 35 + idx * 18) * (w / 100);
      const ay = clampNumber(a.y, 12, 82, 38) * (h / 100);
      const color = /^#[0-9a-f]{3,8}$/i.test(String(a.color || '')) ? a.color : '#38bdf8';
      const label = escapeHtmlSafe(String(a.label || `A${idx + 1}`).slice(0, 6));
      return `<g><circle cx="${ax.toFixed(1)}" cy="${ay.toFixed(1)}" r="8" fill="${color}" fill-opacity="0.28" stroke="${color}" stroke-width="1.6"/><text x="${ax.toFixed(1)}" y="${(ay + 3.2).toFixed(1)}" text-anchor="middle" fill="#f8fafc" font-size="8" font-family="ui-monospace,monospace">${label}</text></g>`;
    })
    .join('');

  return `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg" style="display:block;border-radius:8px;background:#0b1120;border:1px solid #1e293b">
    <defs>
      <pattern id="g_${sanitizeFileToken(shot?.code || 's', 's')}" width="24" height="24" patternUnits="userSpaceOnUse">
        <path d="M 24 0 L 0 0 0 24" fill="none" stroke="#1e293b" stroke-width="0.7"/>
      </pattern>
    </defs>
    <rect width="${w}" height="${h}" fill="url(#g_${sanitizeFileToken(shot?.code || 's', 's')})"/>
    ${isGreenScreen ? `<rect x="14" y="8" width="${w - 28}" height="5" rx="2" fill="#10b981"/><text x="${w / 2}" y="22" text-anchor="middle" fill="#34d399" font-size="8" font-family="ui-monospace,monospace">GREEN / BLUE SCREEN CYC</text>` : ''}
    <polygon points="${camX.toFixed(1)},${camY.toFixed(1)} ${leftX},${leftY} ${rightX},${rightY}" fill="rgba(56,189,248,0.14)" stroke="rgba(56,189,248,0.5)" stroke-width="1" stroke-dasharray="3 2"/>
    <line x1="${camX.toFixed(1)}" y1="${camY.toFixed(1)}" x2="${targetX.toFixed(1)}" y2="${targetY.toFixed(1)}" stroke="#38bdf8" stroke-width="1" stroke-opacity="0.55"/>
    ${actorSvg}
    <g transform="translate(${camX.toFixed(1)},${camY.toFixed(1)})">
      <rect x="-10" y="-6" width="20" height="12" rx="3" fill="#f59e0b" stroke="#fef3c7" stroke-width="1"/>
      <text x="0" y="3" text-anchor="middle" fill="#0b1120" font-size="7.5" font-weight="700" font-family="ui-monospace,monospace">${focalMm}</text>
    </g>
    <text x="8" y="${h - 7}" fill="#94a3b8" font-size="8" font-family="ui-monospace,monospace">CAM ${focalMm}mm · FOV ${Math.round((fovRad * 180) / Math.PI)}°</text>
  </svg>`;
}

/**
 * Export standalone printable HTML 《现场机位调度包》 (On-Set Camera Dispatch Pack)
 * with 2D overhead blocking SVG diagrams, optical specs, green-screen & lighting notes.
 */
export function exportCameraDispatchPack({ project, episode, workspaceDir }) {
  const exportsDir = path.join(workspaceDir, 'exports');
  fs.mkdirSync(exportsDir, { recursive: true });

  const epCode = sanitizeFileToken(episode?.code || 'EP01', 'EP01');
  const fileName = `${epCode}_camera_dispatch.html`;
  const outPath = path.join(exportsDir, fileName);
  const shots = Array.isArray(episode?.shots) ? episode.shots : [];

  const routeLabelMap = {
    pure_live: '纯实拍',
    live_vfx_ext: '实拍 + AI 扩景',
    live_actor_ai_bg: '绿幕实拍 + AI 换背景',
    ai_direct_vfx: '纯 AI 视效镜头',
    ai_previz_only: 'AI 预演参考',
  };

  let tcCursor = 0;
  const cardsHtml = shots
    .map((shot, idx) => {
      const focalMm = parseFocalLengthMm(shot);
      const dur = Math.max(0.5, Number(shot?.durationSec || 3));
      const startTc = `${String(Math.floor(tcCursor / 60)).padStart(2, '0')}:${String(Math.floor(tcCursor % 60)).padStart(2, '0')}`;
      tcCursor += dur;
      const routeLabel = routeLabelMap[shot?.productionMode] || shot?.productionMode || '标准镜头';
      const svg = renderShotBlockingSvg(shot, focalMm);
      const isGs = Boolean(
        shot?.greenScreen ||
          shot?.productionMode === 'live_actor_ai_bg' ||
          shot?.productionMode === 'live_vfx_ext'
      );
      return `<article class="shot-card">
        <div class="shot-svg">${svg}</div>
        <div class="shot-body">
          <div class="shot-head">
            <span class="code">${escapeHtmlSafe(shot?.code || `S${String(idx + 1).padStart(2, '0')}`)}</span>
            <strong>${escapeHtmlSafe(shot?.title || `Shot ${idx + 1}`)}</strong>
            <span class="badge">${escapeHtmlSafe(routeLabel)}</span>
            ${isGs ? '<span class="badge gs">绿幕/VFX</span>' : ''}
            <span class="meta-right">TC ${startTc} · ${dur}s</span>
          </div>
          <div class="specs">
            <span>焦段: <b>${focalMm}mm</b></span>
            <span>景别: <b>${escapeHtmlSafe(shot?.framing || '中景')}</b></span>
            <span>运镜: <b>${escapeHtmlSafe(shot?.cameraMove || '固定')}</b></span>
            <span>比例: <b>${escapeHtmlSafe(project?.aspectRatio || '16:9')}</b></span>
          </div>
          ${shot?.prompt ? `<p class="desc">${escapeHtmlSafe(shot.prompt)}</p>` : ''}
          ${shot?.dialogue ? `<p class="dlg">台词 (${escapeHtmlSafe(shot?.speaker || '角色')}): 「${escapeHtmlSafe(shot.dialogue)}」</p>` : ''}
          ${shot?.vfxNotes || shot?.notes ? `<p class="note">现场备注 / 灯光参考: ${escapeHtmlSafe(shot.vfxNotes || shot.notes)}</p>` : ''}
        </div>
      </article>`;
    })
    .join('\n');

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>现场机位调度包 — ${escapeHtmlSafe(project?.title || 'OpenStudio')} (${escapeHtmlSafe(episode?.code || epCode)})</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 28px; background: #090d16; color: #e2e8f0; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", sans-serif; }
  header { display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; border-bottom: 1px solid #1e293b; padding-bottom: 16px; margin-bottom: 20px; flex-wrap: wrap; }
  h1 { margin: 0; font-size: 22px; letter-spacing: -0.02em; }
  .sub { font-size: 12.5px; color: #94a3b8; margin-top: 6px; font-family: ui-monospace, monospace; }
  .print-btn { background: #2563eb; color: #fff; border: 0; border-radius: 8px; padding: 8px 14px; font-size: 12.5px; font-weight: 600; cursor: pointer; }
  .grid { display: flex; flex-direction: column; gap: 14px; }
  .shot-card { display: grid; grid-template-columns: 248px 1fr; gap: 16px; padding: 14px; border-radius: 12px; background: #0f172a; border: 1px solid #1e293b; break-inside: avoid; }
  .shot-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 8px; }
  .code { font-family: ui-monospace, monospace; font-weight: 700; font-size: 12px; padding: 2px 8px; border-radius: 6px; background: rgba(56,189,248,0.16); color: #38bdf8; }
  .badge { font-size: 11px; padding: 2px 7px; border-radius: 99px; background: #1e293b; color: #cbd5e1; }
  .badge.gs { background: rgba(16,185,129,0.18); color: #34d399; }
  .meta-right { margin-left: auto; font-family: ui-monospace, monospace; font-size: 11.5px; color: #94a3b8; }
  .specs { display: flex; gap: 14px; flex-wrap: wrap; font-size: 12px; color: #94a3b8; padding: 6px 10px; border-radius: 8px; background: #0b1120; margin-bottom: 8px; }
  .specs b { color: #f8fafc; }
  .desc { margin: 0 0 6px; font-size: 12.5px; line-height: 1.55; color: #cbd5e1; }
  .dlg { margin: 0 0 6px; font-size: 12px; color: #7dd3fc; }
  .note { margin: 0; font-size: 11.5px; color: #fbbf24; }
  @media print {
    :root { color-scheme: light; }
    body { background: #fff; color: #0f172a; padding: 10px; }
    .print-btn { display: none; }
    .shot-card { background: #f8fafc; border-color: #cbd5e1; }
    .specs { background: #e2e8f0; color: #334155; }
    .specs b { color: #0f172a; }
    .desc { color: #1e293b; }
  }
</style>
</head>
<body>
<header>
  <div>
    <h1>现场机位调度包 · ${escapeHtmlSafe(project?.title || 'OpenStudio')}</h1>
    <div class="sub">${escapeHtmlSafe(episode?.code || epCode)} · ${escapeHtmlSafe(episode?.title || '')} · 共 ${shots.length} 镜 · 总时长 ${tcCursor.toFixed(1)}s · 画幅 ${escapeHtmlSafe(project?.aspectRatio || '16:9')}${project?.showLutName ? ` · Show LUT: ${escapeHtmlSafe(project.showLutName)}` : ''}</div>
  </div>
  <button class="print-btn" onclick="window.print()">打印 / 另存 PDF</button>
</header>
<main class="grid">
  ${cardsHtml || '<p style="color:#94a3b8">当前分集尚无分镜记录，请先在分镜台创建镜头后再导出机位调度包。</p>'}
</main>
</body>
</html>`;

  fs.writeFileSync(outPath, html, 'utf8');
  const stat = fs.statSync(outPath);
  return {
    ok: true,
    format: 'camera_dispatch',
    fileName,
    filePath: outPath,
    path: outPath,
    downloadUrl: `/exports/${fileName}`,
    shotCount: shots.length,
    sizeBytes: stat.size,
    note: `已导出《现场机位调度包》HTML (${shots.length} 个机位 2D 俯视站位图 · 可直接打印 PDF)`,
  };
}

/**
 * Export a Blender 4.x Python camera layout & timeline-marker script (labeled Beta).
 */
export function exportBlenderCameraScript({ project, episode, workspaceDir }) {
  const exportsDir = path.join(workspaceDir, 'exports');
  fs.mkdirSync(exportsDir, { recursive: true });

  const epCode = sanitizeFileToken(episode?.code || 'EP01', 'EP01');
  const fileName = `${epCode}_blender_cameras_beta.py`;
  const outPath = path.join(exportsDir, fileName);
  const shots = Array.isArray(episode?.shots) ? episode.shots : [];
  const { width, height } = resolveTargetResolution(project?.aspectRatio);

  let frameCursor = 1;
  const shotSpecs = shots.map((shot, idx) => {
    const focalMm = parseFocalLengthMm(shot);
    const durSec = Math.max(0.5, Number(shot?.durationSec || 3));
    const frameCount = Math.max(1, Math.round(durSec * FPS));
    const startFrame = frameCursor;
    const endFrame = frameCursor + frameCount - 1;
    frameCursor += frameCount;

    const previz = shot?.previz || {};
    // Map 0..100 2D blocking coordinates to metric stage meters (Z-up, 10m x 10m soundstage)
    const camX = Number((((Number(previz.cameraX ?? 50) - 50) / 10) || 0).toFixed(3));
    const camY = Number(((-(Number(previz.cameraY ?? 84) - 50) / 10) || -3.4).toFixed(3));
    const camZ = 1.65; // eye-level tripod height (meters)
    const tgtX = Number((((Number(previz.targetX ?? 50) - 50) / 10) || 0).toFixed(3));
    const tgtY = Number(((-(Number(previz.targetY ?? 36) - 50) / 10) || 1.4).toFixed(3));
    const tgtZ = 1.55;

    return {
      code: sanitizeFileToken(shot?.code || `S${String(idx + 1).padStart(2, '0')}`, `S${idx + 1}`),
      title: String(shot?.title || `Shot ${idx + 1}`).replace(/["\\\r\n]/g, ' '),
      focalMm,
      startFrame,
      endFrame,
      camLoc: [camX, camY, camZ],
      targetLoc: [tgtX, tgtY, tgtZ],
    };
  });

  const pyLines = [
    '# -*- coding: utf-8 -*-',
    '"""',
    `OpenStudio -> Blender 4.x Camera Layout Script [BETA]`,
    `Project : ${String(project?.title || 'OpenStudio').replace(/"""/g, '')}`,
    `Episode : ${String(episode?.code || epCode)} (${shots.length} shots @ ${FPS}fps)`,
    'Note    : [BETA] Uses 36mm full-frame sensor width & Z-up metric stage (10m x 10m).',
    '          Please verify sensor crop factor & world scale with your 3D layout supervisor.',
    'Usage   : Blender -> Scripting -> Open this .py file -> Run Script',
    '"""',
    'import bpy',
    'from mathutils import Vector',
    '',
    `COLLECTION_NAME = "OpenStudio_${epCode}_Cameras"`,
    `FPS = ${FPS}`,
    `RES_X = ${width}`,
    `RES_Y = ${height}`,
    '',
    'SHOTS = [',
    ...shotSpecs.map(
      (s) =>
        `    {"code": ${JSON.stringify(s.code)}, "title": ${JSON.stringify(s.title)}, "lens_mm": ${s.focalMm}, "start": ${s.startFrame}, "end": ${s.endFrame}, "cam": (${s.camLoc.join(', ')}), "target": (${s.targetLoc.join(', ')})},`
    ),
    ']',
    '',
    'def build_openstudio_cameras():',
    '    scene = bpy.context.scene',
    '    scene.render.fps = FPS',
    '    scene.render.resolution_x = RES_X',
    '    scene.render.resolution_y = RES_Y',
    '    if COLLECTION_NAME in bpy.data.collections:',
    '        col = bpy.data.collections[COLLECTION_NAME]',
    '    else:',
    '        col = bpy.data.collections.new(COLLECTION_NAME)',
    '        scene.collection.children.link(col)',
    '',
    '    last_end = 1',
    '    for spec in SHOTS:',
    '        cam_name = f"CAM_{spec[\'code\']}"',
    '        cam_data = bpy.data.cameras.new(cam_name)',
    '        cam_data.lens = float(spec["lens_mm"])',
    '        cam_data.sensor_width = 36.0',
    '        cam_obj = bpy.data.objects.new(cam_name, cam_data)',
    '        col.objects.link(cam_obj)',
    '        cam_obj.location = Vector(spec["cam"])',
    '        direction = Vector(spec["target"]) - cam_obj.location',
    '        if direction.length > 1e-4:',
    '            cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()',
    '        marker = scene.timeline_markers.new(name=f"{spec[\'code\']}_{spec[\'lens_mm\']}mm", frame=spec["start"])',
    '        marker.camera = cam_obj',
    '        last_end = max(last_end, int(spec["end"]))',
    '',
    '    scene.frame_start = 1',
    '    scene.frame_end = max(1, last_end)',
    '    print(f"[OpenStudio Beta] Created {len(SHOTS)} cameras in {COLLECTION_NAME} (frames 1..{scene.frame_end})")',
    '',
    'if __name__ == "__main__":',
    '    build_openstudio_cameras()',
    '',
  ];

  fs.writeFileSync(outPath, pyLines.join('\n'), 'utf8');
  const stat = fs.statSync(outPath);
  return {
    ok: true,
    format: 'blender_script',
    fileName,
    filePath: outPath,
    path: outPath,
    downloadUrl: `/exports/${fileName}`,
    shotCount: shots.length,
    sizeBytes: stat.size,
    beta: true,
    note: `已导出 Blender 4.x 机位脚本 [Beta] (${shots.length} 机位 + 24fps 时间线标记 · 建议 3D 组复核画幅系数)`,
  };
}
