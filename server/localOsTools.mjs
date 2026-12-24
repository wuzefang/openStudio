/**
 * Auteur 4.0 — Local Creative Cowork OS Tools (`server/localOsTools.mjs`)
 *
 * Pure Node 22 ESM, zero third-party npm dependencies.
 * Provides real local machine execution primitives:
 *   1. `probeLocalMediaFile(absPath)` — real ffprobe stream/format metadata
 *   2. `deconstructLocalVideo({ absPath, workspaceDir, maxShots, title })` — real FFmpeg keyframe extraction & audiovisual skeleton
 *   3. `compileFastDraftAnimatic({ episode, project, workspaceDir })` — fast 480p ultrafast Draft Animatic MP4 ($0)
 *   4. `renderCodeMotionGraphic({ template, title, subtitle, items, accentColor, aspectRatio, durationSec, workspaceDir })` — zero-hallucination Code-to-Video SVG + deterministic H.264 MP4
 *   5. `execGovernedCreativeTool({ binary, args, cwd, workspaceDir, timeoutMs })` — strict allowlisted creative CLI runner
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { getFfmpegBin, getFfprobeBin } from './ffmpegBinary.mjs';

const execFileAsync = promisify(execFile);
const IS_WIN = process.platform === 'win32';

const VIDEO_EXTS = new Set(['.mp4', '.mov', '.webm', '.mkv', '.m4v', '.avi']);
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp']);
const AUDIO_EXTS = new Set(['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac', '.opus', '.webm']);
const SLATE_PALETTE = ['#0f172a', '#131c31', '#162033', '#111b2c', '#182236', '#0d1829'];

export const ALLOWED_CREATIVE_BINARIES = Object.freeze([
  'ffmpeg',
  'ffprobe',
  'yt-dlp',
  'whisper',
  'blender',
]);

const ALLOWED_BINARY_SET = new Set(ALLOWED_CREATIVE_BINARIES);
const BLOCKED_BLENDER_ARGS = new Set([
  '-P',
  '--python',
  '--python-text',
  '--python-expr',
  '--python-console',
  '--python-use-system-env',
  '--enable-autoexec',
]);

const VALID_MOTION_TEMPLATES = new Set([
  'title_card',
  'lower_third',
  'stat_bars',
  'product_callout',
]);

// ============================================================================
// Internal Helpers
// ============================================================================

function sanitizeToken(raw, fallback = 'item') {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
  return cleaned || fallback;
}

function clampNumber(raw, minVal, maxVal, fallback) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(maxVal, Math.max(minVal, n));
}

function parseFrameRate(rawRate) {
  const s = String(rawRate || '').trim();
  if (!s || s === '0/0') return null;
  if (s.includes('/')) {
    const [numRaw, denRaw] = s.split('/');
    const num = Number(numRaw);
    const den = Number(denRaw);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0 && num > 0) {
      return Number((num / den).toFixed(3));
    }
    return null;
  }
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? Number(n.toFixed(3)) : null;
}

function resolveDraftResolution(aspectRatio) {
  switch (String(aspectRatio || '').trim()) {
    case '9:16':
      return { width: 480, height: 854 };
    case '3:4':
      return { width: 480, height: 640 };
    case '4:5':
      return { width: 480, height: 600 };
    case '1:1':
      return { width: 512, height: 512 };
    case '2.39:1':
      return { width: 854, height: 358 };
    default:
      return { width: 854, height: 480 };
  }
}

function resolveMotionResolution(aspectRatio) {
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

function sanitizeHexColor(raw, fallback = '#3b82f6') {
  const s = String(raw || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s;
  if (/^#[0-9a-fA-F]{3}$/.test(s)) {
    return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
  }
  return fallback;
}

function hexToRgb(hex) {
  const clean = sanitizeHexColor(hex, '#3b82f6').slice(1);
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ];
}

function escapeXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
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

let cachedFontPath = undefined;
function detectSystemFontPath() {
  if (cachedFontPath !== undefined) return cachedFontPath;
  const candidates = IS_WIN
    ? [
        'C:\\Windows\\Fonts\\msyhbd.ttc',
        'C:\\Windows\\Fonts\\msyh.ttc',
        'C:\\Windows\\Fonts\\simhei.ttf',
        'C:\\Windows\\Fonts\\segoeuib.ttf',
        'C:\\Windows\\Fonts\\segoeui.ttf',
        'C:\\Windows\\Fonts\\arial.ttf',
      ]
    : [
        '/System/Library/Fonts/PingFang.ttc',
        '/System/Library/Fonts/Helvetica.ttc',
        '/usr/share/fonts/truetype/noto/NotoSansCJK-Bold.ttc',
        '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
      ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        cachedFontPath = p;
        return cachedFontPath;
      }
    } catch {
      // ignore
    }
  }
  cachedFontPath = null;
  return null;
}

/**
 * Escape a file path for FFmpeg filter option values (e.g. fontfile / textfile) on Windows & POSIX.
 */
function escapeFfmpegFilterPath(filePath) {
  return String(filePath || '')
    .replace(/\\/g, '/')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'");
}

function killProcessTree(child) {
  if (!child || child.killed) return;
  try {
    if (IS_WIN && child.pid) {
      execFileSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
        timeout: 3000,
      });
    } else {
      child.kill('SIGKILL');
    }
  } catch {
    try {
      child.kill();
    } catch {
      // ignore
    }
  }
}

function resolveDiskMediaPath(previewUrl, workspaceDir) {
  if (!previewUrl || typeof previewUrl !== 'string') return null;
  const cleaned = previewUrl.split('?')[0].split('#')[0].trim();
  if (!cleaned || cleaned.startsWith('data:') || /^https?:\/\//i.test(cleaned)) {
    return null;
  }

  // Direct absolute path on disk
  if (path.isAbsolute(cleaned) && fs.existsSync(cleaned)) {
    try {
      if (fs.statSync(cleaned).isFile()) return cleaned;
    } catch {
      // ignore
    }
  }

  if (!workspaceDir) return null;

  // Nested /media/... path (supports /media/deconstruct_xxx/shot_01.png and /media/foo.png)
  if (cleaned.startsWith('/media/') || cleaned.startsWith('media/')) {
    const rel = cleaned.replace(/^\/?media\//, '');
    const safeRel = path.normalize(rel).replace(/^(\.\.(\/|\\|$))+/, '');
    const nestedCandidate = path.join(workspaceDir, 'media', safeRel);
    if (fs.existsSync(nestedCandidate) && fs.statSync(nestedCandidate).isFile()) {
      return nestedCandidate;
    }
  }

  // /exports/... path
  if (cleaned.startsWith('/exports/') || cleaned.startsWith('exports/')) {
    const rel = cleaned.replace(/^\/?exports\//, '');
    const safeRel = path.normalize(rel).replace(/^(\.\.(\/|\\|$))+/, '');
    const exportCandidate = path.join(workspaceDir, 'exports', safeRel);
    if (fs.existsSync(exportCandidate) && fs.statSync(exportCandidate).isFile()) {
      return exportCandidate;
    }
  }

  // /project-media/<projId>/<filename>
  const projMatch = cleaned.match(/^\/project-media\/[^/]+\/(.+)$/);
  if (projMatch && projMatch[1]) {
    const rel = decodeURIComponent(projMatch[1]);
    const safeRel = path.normalize(rel).replace(/^(\.\.(\/|\\|$))+/, '');
    const projCandidate = path.join(workspaceDir, 'media', safeRel);
    if (fs.existsSync(projCandidate) && fs.statSync(projCandidate).isFile()) {
      return projCandidate;
    }
  }

  // Basename fallback in <workspaceDir>/media/
  const baseName = path.basename(cleaned);
  if (baseName) {
    const mediaCandidate = path.join(workspaceDir, 'media', baseName);
    if (fs.existsSync(mediaCandidate) && fs.statSync(mediaCandidate).isFile()) {
      return mediaCandidate;
    }
  }
  return null;
}

function classifyMediaFile(filePath) {
  if (!filePath) return 'slate';
  const ext = path.extname(filePath).toLowerCase();
  if (VIDEO_EXTS.has(ext)) return 'video';
  if (IMAGE_EXTS.has(ext)) return 'image';
  return 'slate';
}

function getNodeBestPreviewUrl(node) {
  const nd = node?.data || {};
  const takes = Array.isArray(nd.takeHistory) ? nd.takeHistory : [];
  if (takes.length > 0) {
    const idx = Math.min(Math.max(0, Number(nd.activeTakeIndex ?? takes.length - 1)), takes.length - 1);
    if (takes[idx]?.previewUrl) return takes[idx].previewUrl;
  }
  return nd.previewUrl || nd.fileUrl || null;
}

function hasAudioStreamSync(filePath) {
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

// ============================================================================
// Pure Node PNG Fallback Encoder (zero deps, uses node:zlib)
// ============================================================================

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(typeStr, dataBuf) {
  const typeBuf = Buffer.from(typeStr, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(dataBuf.length, 0);
  const crcInput = Buffer.concat([typeBuf, dataBuf]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, dataBuf, crcBuf]);
}

function encodeSimplePngRgba(width, height, rgbaBuffer) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0; // filter None
    rgbaBuffer.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const compressed = zlib.deflateSync(raw, { level: 6 });

  return Buffer.concat([
    sig,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function buildFallbackMotionPngBuffer(width, height, accentHex, template) {
  const [ar, ag, ab] = hexToRgb(accentHex);
  const buf = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const t = y / Math.max(1, height - 1);
    const bgR = Math.round(11 + t * 10);
    const bgG = Math.round(15 + t * 14);
    const bgB = Math.round(25 + t * 22);
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4;
      let r = bgR;
      let g = bgG;
      let b = bgB;

      // Accent geometric panel based on template
      const inBand =
        (template === 'lower_third' && y >= Math.round(height * 0.72) && y <= Math.round(height * 0.90) && x >= Math.round(width * 0.06) && x <= Math.round(width * 0.65)) ||
        (template === 'stat_bars' && y >= Math.round(height * 0.35) && y <= Math.round(height * 0.41) && x >= Math.round(width * 0.12) && x <= Math.round(width * 0.74)) ||
        (template === 'product_callout' && x >= Math.round(width * 0.56) && x <= Math.round(width * 0.92) && y >= Math.round(height * 0.18) && y <= Math.round(height * 0.82)) ||
        (template === 'title_card' && y >= Math.round(height * 0.48) && y <= Math.round(height * 0.495) && x >= Math.round(width * 0.34) && x <= Math.round(width * 0.66));

      if (inBand) {
        r = ar;
        g = ag;
        b = ab;
      }

      buf[idx] = r;
      buf[idx + 1] = g;
      buf[idx + 2] = b;
      buf[idx + 3] = 255;
    }
  }
  return encodeSimplePngRgba(width, height, buf);
}

// ============================================================================
// 1. probeLocalMediaFile
// ============================================================================

/**
 * Probe any local media file using real `ffprobe`.
 *
 * @param {string} absPath
 */
export async function probeLocalMediaFile(absPath) {
  const raw = String(absPath || '').trim();
  if (!raw) {
    return { ok: false, absPath: '', error: 'absPath 不能为空' };
  }
  const resolved = path.resolve(raw);
  if (!fs.existsSync(resolved)) {
    return { ok: false, absPath: resolved, error: `本地媒体文件不存在: ${resolved}` };
  }
  let stat;
  try {
    stat = fs.statSync(resolved);
    if (!stat.isFile()) {
      return { ok: false, absPath: resolved, error: `目标路径不是文件: ${resolved}` };
    }
  } catch (err) {
    return { ok: false, absPath: resolved, error: err?.message || String(err) };
  }

  try {
    const { stdout } = await execFileAsync(
      getFfprobeBin(),
      [
        '-v',
        'quiet',
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        resolved,
      ],
      {
        timeout: 20000,
        windowsHide: true,
        maxBuffer: 8 * 1024 * 1024,
      }
    );

    const parsed = JSON.parse(String(stdout || '{}'));
    const format = parsed?.format || {};
    const rawStreams = Array.isArray(parsed?.streams) ? parsed.streams : [];
    const videoStream = rawStreams.find((s) => s?.codec_type === 'video') || null;
    const audioStream = rawStreams.find((s) => s?.codec_type === 'audio') || null;

    const formatDur = Number(format.duration);
    const streamDur = Number(videoStream?.duration ?? audioStream?.duration);
    const durationSec = Number.isFinite(formatDur) && formatDur > 0
      ? Number(formatDur.toFixed(3))
      : Number.isFinite(streamDur) && streamDur > 0
        ? Number(streamDur.toFixed(3))
        : 0;

    const width = videoStream?.width ? Number(videoStream.width) : null;
    const height = videoStream?.height ? Number(videoStream.height) : null;
    const fps = videoStream
      ? (parseFrameRate(videoStream.avg_frame_rate) ?? parseFrameRate(videoStream.r_frame_rate))
      : null;

    const sizeBytes = Number.isFinite(Number(format.size)) && Number(format.size) > 0
      ? Number(format.size)
      : stat.size;

    const streams = rawStreams.map((s) => ({
      index: Number(s.index ?? 0),
      codecType: String(s.codec_type || 'unknown'),
      codecName: s.codec_name ? String(s.codec_name) : null,
      width: s.width ? Number(s.width) : null,
      height: s.height ? Number(s.height) : null,
      fps: s.codec_type === 'video' ? (parseFrameRate(s.avg_frame_rate) ?? parseFrameRate(s.r_frame_rate)) : null,
      sampleRate: s.sample_rate ? Number(s.sample_rate) : null,
      channels: s.channels ? Number(s.channels) : null,
      bitRate: s.bit_rate ? Number(s.bit_rate) : null,
      durationSec: Number.isFinite(Number(s.duration)) ? Number(Number(s.duration).toFixed(3)) : null,
    }));

    return {
      ok: true,
      absPath: resolved,
      durationSec,
      width,
      height,
      fps,
      videoCodec: videoStream?.codec_name ? String(videoStream.codec_name) : null,
      audioCodec: audioStream?.codec_name ? String(audioStream.codec_name) : null,
      sizeBytes,
      streams,
    };
  } catch (err) {
    const detail = err?.stderr ? String(err.stderr).trim().slice(-400) : (err?.message || String(err));
    return {
      ok: false,
      absPath: resolved,
      error: `ffprobe 探测失败：${detail}`,
    };
  }
}

// ============================================================================
// 2. deconstructLocalVideo
// ============================================================================

function inferShotRoleAndFraming(index, total, width, height) {
  const isVertical = Boolean(height && width && height > width);
  const ratioTag = isVertical ? '竖屏 9:16' : '横屏 16:9';
  const progress = total <= 1 ? 0 : index / (total - 1);

  if (index === 0) {
    return {
      pacingRole: '黄金开场钩子 (Hook)',
      framingHint: isVertical ? '高张力中近景 / 强主体居中' : '建立全景转主体特写',
      suggestedPrompt: `${ratioTag} 开场强钩子画面，电影级主光塑形，立刻交代核心主体与悬念视觉反差`,
    };
  }
  if (index === total - 1) {
    return {
      pacingRole: '收束与行动钩子 (Climax / CTA)',
      framingHint: '情绪特写 / 视觉定格落版',
      suggestedPrompt: `${ratioTag} 高潮回收与视觉定格，强焦点景深与高记忆点落版构图`,
    };
  }
  if (progress < 0.4) {
    return {
      pacingRole: '情境建立与铺垫 (Setup)',
      framingHint: '中景调度 / 空间关系交代',
      suggestedPrompt: `${ratioTag} 清晰空间层次与人物/产品关系展示，柔和电影层次布光`,
    };
  }
  if (progress < 0.72) {
    return {
      pacingRole: '冲突推进与细节展开 (Escalation)',
      framingHint: '微距特写 / 动势跟拍',
      suggestedPrompt: `${ratioTag} 强节奏切镜，突出关键材质细节、微表情或核心动作节点`,
    };
  }
  return {
    pacingRole: '关键转折与高燃反制 (Payoff)',
    framingHint: '低机位推镜 / 视觉高光',
    suggestedPrompt: `${ratioTag} 戏剧性光影反转，主视角冲击推镜，强化情绪与卖点爆发`,
  };
}

/**
 * Deconstruct a local video file via real FFmpeg + ffprobe into keyframe PNGs and a structured Audiovisual Skeleton.
 *
 * @param {{ absPath: string, workspaceDir: string, maxShots?: number, title?: string }} params
 */
export async function deconstructLocalVideo({
  absPath,
  workspaceDir,
  maxShots = 8,
  title,
} = {}) {
  const resolvedPath = path.resolve(String(absPath || '').trim());
  if (!absPath || !fs.existsSync(resolvedPath)) {
    return { ok: false, error: `源视频文件不存在: ${resolvedPath}` };
  }
  if (!workspaceDir) {
    return { ok: false, error: 'deconstructLocalVideo 缺少 workspaceDir' };
  }

  const probe = await probeLocalMediaFile(resolvedPath);
  if (!probe.ok) {
    return { ok: false, error: probe.error || '无法探测源视频信息' };
  }
  if (!probe.videoCodec && !probe.width) {
    return { ok: false, error: '目标文件不含可用视频流，无法逐镜扒片' };
  }

  const durationSec = Math.max(0.5, Number(probe.durationSec) || 4);
  const capMax = Math.max(1, Math.min(24, Math.floor(Number(maxShots) || 8)));
  const shotCount = Math.min(capMax, Math.max(3, Math.round(durationSec / 2.5)));

  const runId = `${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
  const subDirName = `deconstruct_${runId}`;
  const outDir = path.join(workspaceDir, 'media', subDirName);
  fs.mkdirSync(outDir, { recursive: true });

  const shots = [];
  for (let i = 0; i < shotCount; i += 1) {
    const startSec = Number(((i * durationSec) / shotCount).toFixed(2));
    const endSec = Number((((i + 1) * durationSec) / shotCount).toFixed(2));
    const segDur = Number(Math.max(0.1, endSec - startSec).toFixed(2));
    const sampleSec = Number(
      Math.min(Math.max(0, durationSec - 0.08), startSec + segDur * 0.35).toFixed(3)
    );

    const pngName = `shot_${String(i + 1).padStart(2, '0')}.png`;
    const pngPath = path.join(outDir, pngName);

    const extractFrame = async (seekSec) => {
      const args = [
        '-y',
        ...(seekSec > 0 ? ['-ss', String(seekSec)] : []),
        '-i',
        resolvedPath,
        '-vframes',
        '1',
        '-vf',
        'scale=640:-2:force_original_aspect_ratio=decrease',
        pngPath,
      ];
      await execFileAsync(getFfmpegBin(), args, { timeout: 25000, windowsHide: true });
      return fs.existsSync(pngPath) && fs.statSync(pngPath).size > 0;
    };

    let extracted = false;
    try {
      extracted = await extractFrame(sampleSec);
    } catch {
      extracted = false;
    }
    if (!extracted && sampleSec > 0) {
      try {
        extracted = await extractFrame(0);
      } catch {
        extracted = false;
      }
    }

    const hints = inferShotRoleAndFraming(i, shotCount, probe.width, probe.height);
    shots.push({
      index: i + 1,
      startSec,
      endSec,
      durationSec: segDur,
      keyframeUrl: extracted ? `/media/${subDirName}/${pngName}` : '',
      keyframePath: extracted ? pngPath : '',
      framingHint: hints.framingHint,
      pacingRole: hints.pacingRole,
      suggestedPrompt: `${hints.suggestedPrompt}（镜头 #${i + 1} · ${startSec.toFixed(1)}s-${endSec.toFixed(1)}s · ${segDur.toFixed(1)}s）`,
    });
  }

  const cleanTitle =
    String(title || '').trim() ||
    path.basename(resolvedPath, path.extname(resolvedPath)) ||
    '本地参考视频';

  const skeleton = {
    id: `skel_${runId}`,
    sourcePath: resolvedPath,
    title: cleanTitle,
    durationSec: Number(durationSec.toFixed(2)),
    width: probe.width,
    height: probe.height,
    fps: probe.fps,
    videoCodec: probe.videoCodec,
    audioCodec: probe.audioCodec,
    shots,
    createdAt: new Date().toISOString(),
  };

  return { ok: true, skeleton };
}

// ============================================================================
// 3. compileFastDraftAnimatic
// ============================================================================

function collectDraftClips(episode, workspaceDir) {
  const shots = Array.isArray(episode?.shots) ? episode.shots : [];
  const nodes = Array.isArray(episode?.canvasNodes) ? episode.canvasNodes : [];

  if (shots.length > 0) {
    const nodesByRef = new Map();
    for (const n of nodes) {
      if (n?.refId) nodesByRef.set(n.refId, n);
    }
    return shots.map((shot, idx) => {
      let previewUrl = shot.previewUrl || null;
      const linked = nodesByRef.get(shot.id);
      let diskPath = resolveDiskMediaPath(previewUrl, workspaceDir);
      let kind = classifyMediaFile(diskPath);
      if (kind === 'slate' && linked) {
        const nodeUrl = getNodeBestPreviewUrl(linked);
        const nodeDisk = resolveDiskMediaPath(nodeUrl, workspaceDir);
        if (classifyMediaFile(nodeDisk) !== 'slate') {
          previewUrl = nodeUrl;
          diskPath = nodeDisk;
          kind = classifyMediaFile(diskPath);
        }
      }
      return {
        index: idx,
        code: String(shot.code || `S${String(idx + 1).padStart(2, '0')}`),
        title: String(shot.title || shot.code || `Shot ${idx + 1}`),
        speaker: String(shot.speaker || ''),
        dialogue: String(shot.dialogue || ''),
        diskPath,
        kind,
        durationSec: clampNumber(shot.durationSec, 0.8, 15, 2.5),
      };
    });
  }

  const visualTypes = new Set(['video', 'image', 'shot', 'stage3d']);
  const visualNodes = [...nodes]
    .filter((n) => visualTypes.has(n?.type))
    .sort((a, b) => (Number(a?.x) || 0) - (Number(b?.x) || 0) || (Number(a?.y) || 0) - (Number(b?.y) || 0));

  return visualNodes.map((n, idx) => {
    const previewUrl = getNodeBestPreviewUrl(n);
    const diskPath = resolveDiskMediaPath(previewUrl, workspaceDir);
    const kind = classifyMediaFile(diskPath);
    return {
      index: idx,
      code: `N${String(idx + 1).padStart(2, '0')}`,
      title: String(n.title || `Node ${idx + 1}`),
      speaker: String(n.data?.speaker || ''),
      dialogue: String(n.data?.dialogue || n.data?.subtitleText || ''),
      diskPath,
      kind,
      durationSec: clampNumber(n.data?.durationSec, 0.8, 12, 2.5),
    };
  });
}

function collectDraftAudioTracks(episode, workspaceDir) {
  const tracks = [];
  const seen = new Set();
  const audioClips = Array.isArray(episode?.audioClips) ? episode.audioClips : [];

  for (let i = 0; i < audioClips.length; i += 1) {
    const c = audioClips[i];
    if (!c || c.muted) continue;
    const diskPath = resolveDiskMediaPath(c.fileUrl || c.previewUrl || c.url || '', workspaceDir);
    if (!diskPath || seen.has(diskPath)) continue;
    if (!AUDIO_EXTS.has(path.extname(diskPath).toLowerCase()) || !hasAudioStreamSync(diskPath)) continue;
    tracks.push({
      track: ['dialogue', 'sfx', 'bgm'].includes(c.track) ? c.track : 'sfx',
      startSec: Math.max(0, Number(c.startSec) || 0),
      durationSec: Number(c.durationSec) > 0 ? Number(c.durationSec) : 0,
      volume: clampNumber(c.volume, 0, 2, c.track === 'bgm' ? 0.35 : 0.9),
      diskPath,
    });
    seen.add(diskPath);
  }

  for (const n of episode?.canvasNodes || []) {
    if (n?.type !== 'audio') continue;
    const diskPath = resolveDiskMediaPath(getNodeBestPreviewUrl(n), workspaceDir);
    if (!diskPath || seen.has(diskPath)) continue;
    if (!AUDIO_EXTS.has(path.extname(diskPath).toLowerCase()) || !hasAudioStreamSync(diskPath)) continue;
    const nd = n.data || {};
    const mode = String(nd.mode || '').toLowerCase();
    const track = mode.includes('bgm') || mode.includes('music') ? 'bgm' : mode.includes('sfx') ? 'sfx' : 'dialogue';
    tracks.push({
      track,
      startSec: Math.max(0, Number(nd.startSec) || 0),
      durationSec: Number(nd.durationSec) > 0 ? Number(nd.durationSec) : 0,
      volume: clampNumber(nd.volume, 0, 2, track === 'bgm' ? 0.35 : 0.9),
      diskPath,
    });
    seen.add(diskPath);
  }

  return tracks;
}

function writeDraftSrt(clips, srtPath) {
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
  if (cues.length === 0) return false;
  fs.writeFileSync(srtPath, `${cues.join('\n\n')}\n`, 'utf8');
  return true;
}

/**
 * Compile a fast 480p Draft Animatic MP4 using `-preset ultrafast` so directors lock pacing at $0 in ~1-3 seconds.
 *
 * @param {{ episode: any, project?: any, workspaceDir: string }} params
 */
export async function compileFastDraftAnimatic({ episode, project, workspaceDir } = {}) {
  const startedAt = Date.now();
  if (!workspaceDir) {
    return { ok: false, error: 'compileFastDraftAnimatic 缺少 workspaceDir' };
  }

  const exportsDir = path.join(workspaceDir, 'exports');
  fs.mkdirSync(exportsDir, { recursive: true });

  const clips = collectDraftClips(episode, workspaceDir);
  if (clips.length === 0) {
    return {
      ok: false,
      error: '当前分集尚无分镜或视觉节点，请先添加镜头或节点后再编译 2 秒草稿预演。',
    };
  }

  const { width, height } = resolveDraftResolution(project?.aspectRatio);
  const fps = 15;
  const epCode = sanitizeToken(episode?.code, 'ep01');
  const fileName = `draft_animatic_${epCode}.mp4`;
  const srtFileName = `draft_animatic_${epCode}.srt`;
  const outPath = path.join(exportsDir, fileName);
  const outSrtPath = path.join(exportsDir, srtFileName);
  const tmpDir = path.join(exportsDir, `.tmp_draft_${epCode}_${Date.now().toString(36)}`);
  fs.mkdirSync(tmpDir, { recursive: true });

  const fontPath = detectSystemFontPath();
  const fontArg = fontPath ? `fontfile='${escapeFfmpegFilterPath(fontPath)}':` : '';

  try {
    const segmentPaths = [];
    let totalDurationSec = 0;
    let hasEmbeddedVideoAudio = false;

    for (let i = 0; i < clips.length; i += 1) {
      const clip = clips[i];
      const segPath = path.join(tmpDir, `seg_${String(i).padStart(3, '0')}.mp4`);
      const dur = clip.durationSec;

      if (clip.kind === 'video') {
        const withAudio = hasAudioStreamSync(clip.diskPath);
        if (withAudio) hasEmbeddedVideoAudio = true;
        const vf = [
          `scale=${width}:${height}:force_original_aspect_ratio=decrease`,
          `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=#0b101b`,
          'setsar=1',
          `fps=${fps}`,
          'format=yuv420p',
        ].join(',');

        const args = withAudio
          ? [
              '-y',
              '-i', clip.diskPath,
              '-t', dur.toFixed(2),
              '-vf', vf,
              '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', '-pix_fmt', 'yuv420p', '-r', String(fps),
              '-c:a', 'aac', '-ar', '44100', '-ac', '2', '-b:a', '96k',
              '-shortest',
              segPath,
            ]
          : [
              '-y',
              '-i', clip.diskPath,
              '-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100',
              '-t', dur.toFixed(2),
              '-map', '0:v:0', '-map', '1:a:0',
              '-vf', vf,
              '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', '-pix_fmt', 'yuv420p', '-r', String(fps),
              '-c:a', 'aac', '-ar', '44100', '-ac', '2', '-b:a', '96k',
              '-shortest',
              segPath,
            ];
        await execFileAsync(getFfmpegBin(), args, { timeout: 30000, windowsHide: true });
      } else if (clip.kind === 'image') {
        const vf = [
          `scale=${width}:${height}:force_original_aspect_ratio=decrease`,
          `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=#0b101b`,
          'setsar=1',
          'format=yuv420p',
        ].join(',');

        const args = [
          '-y',
          '-loop', '1',
          '-framerate', String(fps),
          '-i', clip.diskPath,
          '-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100',
          '-t', dur.toFixed(2),
          '-map', '0:v:0', '-map', '1:a:0',
          '-vf', vf,
          '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', '-pix_fmt', 'yuv420p', '-r', String(fps),
          '-c:a', 'aac', '-ar', '44100', '-ac', '2', '-b:a', '96k',
          '-shortest',
          segPath,
        ];
        await execFileAsync(getFfmpegBin(), args, { timeout: 30000, windowsHide: true });
      } else {
        // Fast solid-color slate + text label for unrendered shots
        const slateColor = SLATE_PALETTE[i % SLATE_PALETTE.length];
        const headerFile = path.join(tmpDir, `slate_h_${i}.txt`);
        const bodyFile = path.join(tmpDir, `slate_b_${i}.txt`);
        fs.writeFileSync(headerFile, `${clip.code} · ${dur.toFixed(1)}s DRAFT`, 'utf8');
        fs.writeFileSync(bodyFile, String(clip.title || `Shot ${i + 1}`).slice(0, 42), 'utf8');

        const titleSize = Math.round(Math.min(width, height) * 0.068);
        const subSize = Math.round(Math.min(width, height) * 0.044);
        const vfWithText = [
          `drawbox=x=0:y=${Math.round(height * 0.42)}:w=${width}:h=3:color=#3b82f6@0.85:t=fill`,
          `drawtext=${fontArg}textfile='${escapeFfmpegFilterPath(headerFile)}':fontcolor=#93c5fd:fontsize=${subSize}:x=(w-text_w)/2:y=${Math.round(height * 0.34)}`,
          `drawtext=${fontArg}textfile='${escapeFfmpegFilterPath(bodyFile)}':fontcolor=white:fontsize=${titleSize}:x=(w-text_w)/2:y=${Math.round(height * 0.48)}`,
          'format=yuv420p',
        ].join(',');

        const runSlate = async (vfExpr) => {
          await execFileAsync(
            'ffmpeg',
            [
              '-y',
              '-f', 'lavfi', '-i', `color=c=${slateColor}:s=${width}x${height}:d=${dur.toFixed(2)}:r=${fps}`,
              '-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100',
              '-t', dur.toFixed(2),
              '-map', '0:v:0', '-map', '1:a:0',
              '-vf', vfExpr,
              '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', '-pix_fmt', 'yuv420p', '-r', String(fps),
              '-c:a', 'aac', '-ar', '44100', '-ac', '2', '-b:a', '96k',
              '-shortest',
              segPath,
            ],
            { timeout: 25000, windowsHide: true }
          );
        };

        try {
          await runSlate(vfWithText);
        } catch {
          await runSlate('format=yuv420p');
        }
      }

      segmentPaths.push(segPath);
      totalDurationSec += dur;
    }

    const concatListPath = path.join(tmpDir, 'concat.txt');
    const concatContent = segmentPaths
      .map((p) => `file '${p.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`)
      .join('\n');
    fs.writeFileSync(concatListPath, `${concatContent}\n`, 'utf8');

    const realAudioTracks = collectDraftAudioTracks(episode, workspaceDir);
    const hasSrt = writeDraftSrt(clips, outSrtPath);
    const stitchedPath = realAudioTracks.length > 0 ? path.join(tmpDir, 'stitched.mp4') : outPath;

    // Fast concat (stream copy since all segments share identical H.264/AAC params)
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-f', 'concat',
        '-safe', '0',
        '-i', concatListPath,
        '-c', 'copy',
        '-movflags', '+faststart',
        stitchedPath,
      ],
      { timeout: 45000, windowsHide: true }
    );

    if (realAudioTracks.length > 0) {
      const postArgs = ['-y', '-i', stitchedPath];
      const filterParts = [];
      const mixLabels = [];

      if (hasEmbeddedVideoAudio) {
        filterParts.push('[0:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo[a_vid]');
        mixLabels.push('[a_vid]');
      }

      for (let i = 0; i < realAudioTracks.length; i += 1) {
        const trk = realAudioTracks[i];
        postArgs.push('-i', trk.diskPath);
        const label = `a_trk_${i}`;
        const chain = ['aresample=44100', 'aformat=sample_fmts=fltp:channel_layouts=stereo'];
        if (trk.durationSec > 0) {
          chain.push(`atrim=0:${trk.durationSec.toFixed(3)}`, 'asetpts=PTS-STARTPTS');
        }
        const delayMs = Math.max(0, Math.round(trk.startSec * 1000));
        if (delayMs > 0) chain.push(`adelay=${delayMs}:all=1`);
        chain.push(`volume=${trk.volume.toFixed(3)}`);
        filterParts.push(`[${i + 1}:a]${chain.join(',')}[${label}]`);
        mixLabels.push(`[${label}]`);
      }

      const durFixed = Math.max(0.5, totalDurationSec).toFixed(3);
      if (mixLabels.length === 1) {
        filterParts.push(`${mixLabels[0]}atrim=0:${durFixed},apad=whole_dur=${durFixed}[aout]`);
      } else {
        filterParts.push(
          `${mixLabels.join('')}amix=inputs=${mixLabels.length}:duration=longest:dropout_transition=0:normalize=0,atrim=0:${durFixed},apad=whole_dur=${durFixed}[aout]`
        );
      }

      postArgs.push(
        '-filter_complex', filterParts.join(';'),
        '-map', '0:v:0',
        '-map', '[aout]',
        '-c:v', 'copy',
        '-c:a', 'aac', '-ar', '44100', '-ac', '2', '-b:a', '128k',
        '-movflags', '+faststart',
        '-shortest',
        outPath
      );

      await execFileAsync(getFfmpegBin(), postArgs, { timeout: 60000, windowsHide: true });
    }

    const stat = fs.statSync(outPath);
    const probeOut = await probeLocalMediaFile(outPath);
    const finalDur = probeOut.ok && probeOut.durationSec > 0
      ? Number(probeOut.durationSec.toFixed(2))
      : Number(totalDurationSec.toFixed(2));

    return {
      ok: true,
      filePath: outPath,
      fileName,
      downloadUrl: `/exports/${fileName}`,
      srtUrl: hasSrt ? `/exports/${srtFileName}` : null,
      durationSec: finalDur,
      segmentCount: segmentPaths.length,
      audioTrackCount: realAudioTracks.length,
      sizeBytes: stat.size,
      elapsedMs: Date.now() - startedAt,
      resolution: { width, height },
    };
  } catch (err) {
    const detail = err?.stderr ? String(err.stderr).trim().slice(-500) : (err?.message || String(err));
    return {
      ok: false,
      error: `草稿动态预演编译失败：${detail}`,
      elapsedMs: Date.now() - startedAt,
    };
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  }
}

// ============================================================================
// 4. renderCodeMotionGraphic (Code-to-Video)
// ============================================================================

function normalizeMotionItems(items) {
  if (!Array.isArray(items)) return [];
  return items
    .filter((it) => it && typeof it === 'object')
    .slice(0, 6)
    .map((it, idx) => ({
      label: String(it.label || `指标 ${idx + 1}`).trim().slice(0, 36),
      value: String(it.value ?? '').trim().slice(0, 28),
    }));
}

function parseNumericRatio(valueStr, idx) {
  const m = String(valueStr || '').match(/(\d+(?:\.\d+)?)/);
  if (!m) return Math.max(0.25, 0.85 - idx * 0.14);
  const num = Number(m[1]);
  if (!Number.isFinite(num) || num <= 0) return 0.3;
  if (String(valueStr).includes('%')) return Math.min(1, Math.max(0.08, num / 100));
  if (num <= 1) return Math.max(0.08, num);
  if (num <= 10) return Math.min(1, num / 10);
  if (num <= 100) return Math.min(1, num / 100);
  return 0.78;
}

function buildMotionGraphicSvg({ template, title, subtitle, items, accentColor, width, height }) {
  const safeTitle = escapeXml(title || 'AUTEUR MOTION');
  const safeSub = escapeXml(subtitle || '');
  const accent = sanitizeHexColor(accentColor, '#3b82f6');
  const fontFamily = "'PingFang SC','Microsoft YaHei','SF Pro Display',system-ui,sans-serif";

  let bodyMarkup = '';

  if (template === 'lower_third') {
    const boxY = Math.round(height * 0.72);
    const boxH = Math.round(height * 0.18);
    const boxW = Math.round(width * 0.64);
    const padX = Math.round(width * 0.06);
    bodyMarkup = `
      <rect x="${padX}" y="${boxY}" width="${boxW}" height="${boxH}" rx="18" fill="rgba(15,23,42,0.88)" stroke="${accent}" stroke-opacity="0.55" stroke-width="2"/>
      <rect x="${padX}" y="${boxY}" width="10" height="${boxH}" rx="5" fill="${accent}"/>
      <text x="${padX + 34}" y="${boxY + Math.round(boxH * 0.46)}" fill="#f8fafc" font-size="${Math.round(boxH * 0.34)}" font-weight="700" font-family="${fontFamily}">${safeTitle}</text>
      <text x="${padX + 34}" y="${boxY + Math.round(boxH * 0.78)}" fill="#cbd5e1" font-size="${Math.round(boxH * 0.21)}" font-weight="400" font-family="${fontFamily}">${safeSub}</text>
    `;
  } else if (template === 'stat_bars') {
    const safeItems = items.length > 0
      ? items
      : [
          { label: '核心指标 A', value: '92%' },
          { label: '核心指标 B', value: '76%' },
          { label: '核心指标 C', value: '58%' },
        ];
    const startX = Math.round(width * 0.1);
    const barMaxW = Math.round(width * 0.8);
    const topY = Math.round(height * 0.29);
    const rowStep = Math.round((height * 0.56) / Math.max(1, safeItems.length));
    const barH = Math.min(34, Math.max(18, Math.round(rowStep * 0.34)));

    const barsSvg = safeItems
      .map((it, idx) => {
        const y = topY + idx * rowStep;
        const ratio = parseNumericRatio(it.value, idx);
        const fillW = Math.max(24, Math.round(barMaxW * ratio));
        return `
          <text x="${startX}" y="${y}" fill="#e2e8f0" font-size="${Math.round(Math.min(width, height) * 0.032)}" font-weight="600" font-family="${fontFamily}">${escapeXml(it.label)}</text>
          <text x="${startX + barMaxW}" y="${y}" text-anchor="end" fill="${accent}" font-size="${Math.round(Math.min(width, height) * 0.034)}" font-weight="700" font-family="${fontFamily}">${escapeXml(it.value)}</text>
          <rect x="${startX}" y="${y + 12}" width="${barMaxW}" height="${barH}" rx="${Math.round(barH / 2)}" fill="rgba(148,163,184,0.18)"/>
          <rect x="${startX}" y="${y + 12}" width="${fillW}" height="${barH}" rx="${Math.round(barH / 2)}" fill="url(#accentGrad)"/>
        `;
      })
      .join('\n');

    bodyMarkup = `
      <text x="${startX}" y="${Math.round(height * 0.14)}" fill="#f8fafc" font-size="${Math.round(Math.min(width, height) * 0.056)}" font-weight="700" font-family="${fontFamily}">${safeTitle}</text>
      <text x="${startX}" y="${Math.round(height * 0.20)}" fill="#94a3b8" font-size="${Math.round(Math.min(width, height) * 0.028)}" font-family="${fontFamily}">${safeSub}</text>
      ${barsSvg}
    `;
  } else if (template === 'product_callout') {
    const safeItems = items.length > 0
      ? items
      : [
          { label: '核心卖点', value: '零幻觉代码渲染' },
          { label: '画质规格', value: '矢量高清 60fps' },
          { label: '交付成本', value: '$0 本地算力' },
        ];
    const padX = Math.round(width * 0.08);
    const cardW = Math.round(width * 0.84);
    const startY = Math.round(height * 0.34);
    const stepY = Math.round((height * 0.5) / Math.max(1, safeItems.length));
    const cardH = Math.max(54, Math.round(stepY * 0.72));

    const cardsSvg = safeItems
      .map((it, idx) => {
        const y = startY + idx * stepY;
        return `
          <rect x="${padX}" y="${y}" width="${cardW}" height="${cardH}" rx="16" fill="rgba(30,41,59,0.72)" stroke="${accent}" stroke-opacity="0.38" stroke-width="1.5"/>
          <circle cx="${padX + 28}" cy="${y + Math.round(cardH / 2)}" r="8" fill="${accent}"/>
          <text x="${padX + 52}" y="${y + Math.round(cardH * 0.58)}" fill="#f8fafc" font-size="${Math.round(Math.min(width, height) * 0.032)}" font-weight="600" font-family="${fontFamily}">${escapeXml(it.label)}</text>
          <text x="${padX + cardW - 24}" y="${y + Math.round(cardH * 0.58)}" text-anchor="end" fill="${accent}" font-size="${Math.round(Math.min(width, height) * 0.034)}" font-weight="700" font-family="${fontFamily}">${escapeXml(it.value)}</text>
        `;
      })
      .join('\n');

    bodyMarkup = `
      <rect x="${padX}" y="${Math.round(height * 0.1)}" width="128" height="32" rx="16" fill="${accent}" fill-opacity="0.22" stroke="${accent}" stroke-width="1.5"/>
      <text x="${padX + 64}" y="${Math.round(height * 0.1) + 21}" text-anchor="middle" fill="${accent}" font-size="15" font-weight="700" font-family="${fontFamily}">HIGHLIGHT</text>
      <text x="${padX}" y="${Math.round(height * 0.21)}" fill="#f8fafc" font-size="${Math.round(Math.min(width, height) * 0.058)}" font-weight="700" font-family="${fontFamily}">${safeTitle}</text>
      <text x="${padX}" y="${Math.round(height * 0.27)}" fill="#94a3b8" font-size="${Math.round(Math.min(width, height) * 0.028)}" font-family="${fontFamily}">${safeSub}</text>
      ${cardsSvg}
    `;
  } else {
    // title_card
    const cx = Math.round(width / 2);
    const cy = Math.round(height * 0.46);
    const barW = Math.round(width * 0.18);
    bodyMarkup = `
      <rect x="${cx - Math.round(barW / 2)}" y="${cy - 86}" width="${barW}" height="6" rx="3" fill="${accent}"/>
      <text x="${cx}" y="${cy}" text-anchor="middle" fill="#f8fafc" font-size="${Math.round(Math.min(width, height) * 0.082)}" font-weight="800" font-family="${fontFamily}">${safeTitle}</text>
      <text x="${cx}" y="${cy + Math.round(Math.min(width, height) * 0.09)}" text-anchor="middle" fill="#cbd5e1" font-size="${Math.round(Math.min(width, height) * 0.036)}" font-weight="400" font-family="${fontFamily}">${safeSub}</text>
    `;
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <linearGradient id="bgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#090d16"/>
      <stop offset="55%" stop-color="#0f172a"/>
      <stop offset="100%" stop-color="#131c31"/>
    </linearGradient>
    <linearGradient id="accentGrad" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="${accent}"/>
      <stop offset="100%" stop-color="#60a5fa"/>
    </linearGradient>
    <radialGradient id="glowGrad" cx="80%" cy="18%" r="55%">
      <stop offset="0%" stop-color="${accent}" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="${accent}" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="${width}" height="${height}" fill="url(#bgGrad)"/>
  <rect width="${width}" height="${height}" fill="url(#glowGrad)"/>
  ${bodyMarkup}
</svg>
`;
}

/**
 * Render a zero-hallucination Code-to-Video motion graphic (crisp SVG + deterministic H.264 MP4).
 *
 * @param {{ template?: string, title: string, subtitle?: string, items?: Array<{label: string, value: string}>, accentColor?: string, aspectRatio?: string, durationSec?: number, workspaceDir: string }} params
 */
export async function renderCodeMotionGraphic({
  template = 'title_card',
  title = 'Auteur Motion',
  subtitle = '',
  items = [],
  accentColor = '#3b82f6',
  aspectRatio = '16:9',
  durationSec = 3.5,
  workspaceDir,
} = {}) {
  if (!workspaceDir) {
    return { ok: false, error: 'renderCodeMotionGraphic 缺少 workspaceDir' };
  }

  const safeTemplate = VALID_MOTION_TEMPLATES.has(template) ? template : 'title_card';
  const cleanTitle = String(title || 'Auteur Motion').trim().slice(0, 80);
  const cleanSub = String(subtitle || '').trim().slice(0, 120);
  const cleanItems = normalizeMotionItems(items);
  const accent = sanitizeHexColor(accentColor, '#3b82f6');
  const dur = clampNumber(durationSec, 1.0, 15.0, 3.5);
  const { width, height } = resolveMotionResolution(aspectRatio);
  const fps = 24;

  const mediaDir = path.join(workspaceDir, 'media');
  fs.mkdirSync(mediaDir, { recursive: true });

  const id = `${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
  const svgFileName = `motion_${id}.svg`;
  const mp4FileName = `motion_${id}.mp4`;
  const svgPath = path.join(mediaDir, svgFileName);
  const mp4Path = path.join(mediaDir, mp4FileName);
  const tmpDir = path.join(mediaDir, `.tmp_motion_${id}`);
  fs.mkdirSync(tmpDir, { recursive: true });

  try {
    // 1. Always write crisp vector SVG preview
    const svgContent = buildMotionGraphicSvg({
      template: safeTemplate,
      title: cleanTitle,
      subtitle: cleanSub,
      items: cleanItems,
      accentColor: accent,
      width,
      height,
    });
    fs.writeFileSync(svgPath, svgContent, 'utf8');

    // 2. Render deterministic H.264 MP4 using FFmpeg drawbox + drawtext (with textfile for safe UTF-8/Chinese)
    const fontPath = detectSystemFontPath();
    const fontArg = fontPath ? `fontfile='${escapeFfmpegFilterPath(fontPath)}':` : '';
    const fadeDur = Math.min(0.45, Math.max(0.2, dur / 7));
    const fadeOutStart = Math.max(0, dur - fadeDur).toFixed(2);
    const minDim = Math.min(width, height);

    const writeTextFile = (name, text) => {
      const p = path.join(tmpDir, name);
      fs.writeFileSync(p, String(text || ''), 'utf8');
      return escapeFfmpegFilterPath(p);
    };

    const titleFile = writeTextFile('title.txt', cleanTitle);
    const subFile = cleanSub ? writeTextFile('subtitle.txt', cleanSub) : null;
    const filters = [];

    if (safeTemplate === 'lower_third') {
      const boxX = Math.round(width * 0.06);
      const boxY = Math.round(height * 0.72);
      const boxW = Math.round(width * 0.68);
      const boxH = Math.round(height * 0.18);
      filters.push(
        `drawbox=x=${boxX}:y=${boxY}:w=${boxW}:h=${boxH}:color=#0f172a@0.92:t=fill`,
        `drawbox=x=${boxX}:y=${boxY}:w=10:h=${boxH}:color=${accent}:t=fill`,
        `drawtext=${fontArg}textfile='${titleFile}':fontcolor=white:fontsize=${Math.round(boxH * 0.34)}:x=${boxX + 34}:y=${boxY + Math.round(boxH * 0.18)}`
      );
      if (subFile) {
        filters.push(
          `drawtext=${fontArg}textfile='${subFile}':fontcolor=#cbd5e1:fontsize=${Math.round(boxH * 0.22)}:x=${boxX + 34}:y=${boxY + Math.round(boxH * 0.58)}`
        );
      }
    } else if (safeTemplate === 'stat_bars') {
      const startX = Math.round(width * 0.1);
      const barMaxW = Math.round(width * 0.8);
      const effectiveItems = cleanItems.length > 0
        ? cleanItems
        : [
            { label: '核心指标 A', value: '92%' },
            { label: '核心指标 B', value: '76%' },
            { label: '核心指标 C', value: '58%' },
          ];
      filters.push(
        `drawbox=x=${startX}:y=${Math.round(height * 0.09)}:w=64:h=5:color=${accent}:t=fill`,
        `drawtext=${fontArg}textfile='${titleFile}':fontcolor=white:fontsize=${Math.round(minDim * 0.056)}:x=${startX}:y=${Math.round(height * 0.12)}`
      );
      if (subFile) {
        filters.push(
          `drawtext=${fontArg}textfile='${subFile}':fontcolor=#94a3b8:fontsize=${Math.round(minDim * 0.028)}:x=${startX}:y=${Math.round(height * 0.195)}`
        );
      }
      const topY = Math.round(height * 0.29);
      const rowStep = Math.round((height * 0.56) / Math.max(1, effectiveItems.length));
      const barH = Math.min(32, Math.max(16, Math.round(rowStep * 0.3)));
      effectiveItems.forEach((it, idx) => {
        const y = topY + idx * rowStep;
        const ratio = parseNumericRatio(it.value, idx);
        const fillW = Math.max(24, Math.round(barMaxW * ratio));
        const itemFile = writeTextFile(`stat_${idx}.txt`, `${it.label}   ${it.value}`);
        filters.push(
          `drawtext=${fontArg}textfile='${itemFile}':fontcolor=#e2e8f0:fontsize=${Math.round(minDim * 0.031)}:x=${startX}:y=${y}`,
          `drawbox=x=${startX}:y=${y + Math.round(minDim * 0.048)}:w=${barMaxW}:h=${barH}:color=#334155@0.7:t=fill`,
          `drawbox=x=${startX}:y=${y + Math.round(minDim * 0.048)}:w=${fillW}:h=${barH}:color=${accent}:t=fill`
        );
      });
    } else if (safeTemplate === 'product_callout') {
      const padX = Math.round(width * 0.08);
      const cardW = Math.round(width * 0.84);
      const effectiveItems = cleanItems.length > 0
        ? cleanItems
        : [
            { label: '核心卖点', value: '零幻觉代码渲染' },
            { label: '画质规格', value: '矢量高清 60fps' },
            { label: '交付成本', value: '$0 本地算力' },
          ];
      filters.push(
        `drawbox=x=${padX}:y=${Math.round(height * 0.1)}:w=96:h=6:color=${accent}:t=fill`,
        `drawtext=${fontArg}textfile='${titleFile}':fontcolor=white:fontsize=${Math.round(minDim * 0.056)}:x=${padX}:y=${Math.round(height * 0.13)}`
      );
      if (subFile) {
        filters.push(
          `drawtext=${fontArg}textfile='${subFile}':fontcolor=#94a3b8:fontsize=${Math.round(minDim * 0.028)}:x=${padX}:y=${Math.round(height * 0.21)}`
        );
      }
      const startY = Math.round(height * 0.33);
      const stepY = Math.round((height * 0.52) / Math.max(1, effectiveItems.length));
      const cardH = Math.max(52, Math.round(stepY * 0.72));
      effectiveItems.forEach((it, idx) => {
        const y = startY + idx * stepY;
        const rowFile = writeTextFile(`prod_${idx}.txt`, `${it.label}  ·  ${it.value}`);
        filters.push(
          `drawbox=x=${padX}:y=${y}:w=${cardW}:h=${cardH}:color=#1e293b@0.86:t=fill`,
          `drawbox=x=${padX}:y=${y}:w=8:h=${cardH}:color=${accent}:t=fill`,
          `drawtext=${fontArg}textfile='${rowFile}':fontcolor=#f8fafc:fontsize=${Math.round(minDim * 0.032)}:x=${padX + 28}:y=${y + Math.round(cardH * 0.34)}`
        );
      });
    } else {
      // title_card
      const barW = Math.round(width * 0.2);
      const barX = Math.round((width - barW) / 2);
      filters.push(
        `drawbox=x=${barX}:y=${Math.round(height * 0.34)}:w=${barW}:h=6:color=${accent}:t=fill`,
        `drawtext=${fontArg}textfile='${titleFile}':fontcolor=white:fontsize=${Math.round(minDim * 0.08)}:x=(w-text_w)/2:y=${Math.round(height * 0.42)}`
      );
      if (subFile) {
        filters.push(
          `drawtext=${fontArg}textfile='${subFile}':fontcolor=#cbd5e1:fontsize=${Math.round(minDim * 0.036)}:x=(w-text_w)/2:y=${Math.round(height * 0.56)}`
        );
      }
    }

    filters.push(
      `fade=t=in:st=0:d=${fadeDur.toFixed(2)}`,
      `fade=t=out:st=${fadeOutStart}:d=${fadeDur.toFixed(2)}`,
      'format=yuv420p'
    );

    const renderWithDrawFilters = async () => {
      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          '-f', 'lavfi', '-i', `color=c=#0b1120:s=${width}x${height}:d=${dur.toFixed(2)}:r=${fps}`,
          '-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100',
          '-t', dur.toFixed(2),
          '-map', '0:v:0', '-map', '1:a:0',
          '-vf', filters.join(','),
          '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', String(fps),
          '-c:a', 'aac', '-ar', '44100', '-ac', '2', '-b:a', '128k',
          '-movflags', '+faststart',
          '-shortest',
          mp4Path,
        ],
        { timeout: 45000, windowsHide: true }
      );
    };

    try {
      await renderWithDrawFilters();
    } catch {
      // Unbreakable deterministic fallback: pure-Node PNG encoder + FFmpeg fade
      const pngFallbackPath = path.join(tmpDir, 'fallback.png');
      fs.writeFileSync(pngFallbackPath, buildFallbackMotionPngBuffer(width, height, accent, safeTemplate));
      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          '-loop', '1',
          '-framerate', String(fps),
          '-i', pngFallbackPath,
          '-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100',
          '-t', dur.toFixed(2),
          '-map', '0:v:0', '-map', '1:a:0',
          '-vf', `fade=t=in:st=0:d=${fadeDur.toFixed(2)},fade=t=out:st=${fadeOutStart}:d=${fadeDur.toFixed(2)},format=yuv420p`,
          '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', String(fps),
          '-c:a', 'aac', '-ar', '44100', '-ac', '2', '-b:a', '128k',
          '-movflags', '+faststart',
          '-shortest',
          mp4Path,
        ],
        { timeout: 45000, windowsHide: true }
      );
    }

    const stat = fs.statSync(mp4Path);
    const svgUrl = `/media/${svgFileName}`;
    const mp4Url = `/media/${mp4FileName}`;

    return {
      ok: true,
      svgUrl,
      mp4Url,
      previewUrl: mp4Url,
      svgPath,
      filePath: mp4Path,
      durationSec: dur,
      template: safeTemplate,
      width,
      height,
      sizeBytes: stat.size,
    };
  } catch (err) {
    const detail = err?.stderr ? String(err.stderr).trim().slice(-500) : (err?.message || String(err));
    return {
      ok: false,
      error: `代码动效渲染失败：${detail}`,
    };
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  }
}

// ============================================================================
// 5. execGovernedCreativeTool
// ============================================================================

/**
 * Execute a strictly allowlisted local creative CLI tool with zero shell injection risk.
 *
 * @param {{ binary: string, args?: string[], cwd?: string, workspaceDir?: string, timeoutMs?: number }} params
 */
export async function execGovernedCreativeTool({
  binary,
  args = [],
  cwd,
  workspaceDir,
  timeoutMs = 45000,
} = {}) {
  const startedAt = Date.now();
  const rawBin = String(binary || '').trim();

  // Strict allowlist check: reject path traversal, separators, extensions, or unlisted binaries
  if (!rawBin || rawBin.includes('/') || rawBin.includes('\\') || !ALLOWED_BINARY_SET.has(rawBin)) {
    return {
      ok: false,
      code: 'TOOL_NOT_ALLOWED',
      binary: rawBin,
      exitCode: -1,
      stdout: '',
      stderr: '',
      durationMs: Date.now() - startedAt,
      error: `安全拦截：本地工具「${rawBin || '(empty)'}」不在允许白名单内（允许列表：${ALLOWED_CREATIVE_BINARIES.join(', ')}）。`,
    };
  }

  if (!Array.isArray(args)) {
    return {
      ok: false,
      code: 'INVALID_ARGS',
      binary: rawBin,
      exitCode: -1,
      stdout: '',
      stderr: '',
      durationMs: Date.now() - startedAt,
      error: 'args 必须为字符串数组，禁止拼接 shell 命令字符串。',
    };
  }

  const safeArgs = [];
  for (const a of args) {
    const str = String(a ?? '');
    if (str.includes('\0')) {
      return {
        ok: false,
        code: 'INVALID_ARGS',
        binary: rawBin,
        exitCode: -1,
        stdout: '',
        stderr: '',
        durationMs: Date.now() - startedAt,
        error: '参数包含非法空字节，已拦截。',
      };
    }
    if (rawBin === 'blender') {
      const flagName = str.split('=')[0];
      if (BLOCKED_BLENDER_ARGS.has(flagName)) {
        return {
          ok: false,
          code: 'ARG_NOT_ALLOWED',
          binary: rawBin,
          exitCode: -1,
          stdout: '',
          stderr: '',
          durationMs: Date.now() - startedAt,
          error: `安全拦截：禁止向 blender 传递脚本执行参数「${flagName}」。`,
        };
      }
    }
    safeArgs.push(str);
  }

  let effectiveCwd = process.cwd();
  const candidateCwd = cwd || workspaceDir;
  if (candidateCwd) {
    const resolvedCwd = path.resolve(String(candidateCwd));
    if (fs.existsSync(resolvedCwd) && fs.statSync(resolvedCwd).isDirectory()) {
      effectiveCwd = resolvedCwd;
    }
  }

  const effectiveTimeout = clampNumber(timeoutMs, 1000, 300000, 45000);
  const MAX_CAPTURE_BYTES = 256 * 1024;

  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(rawBin, safeArgs, {
        cwd: effectiveCwd,
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      resolve({
        ok: false,
        code: 'SPAWN_FAILED',
        binary: rawBin,
        exitCode: -1,
        stdout: '',
        stderr: err?.message || String(err),
        durationMs: Date.now() - startedAt,
        error: `启动本地工具 ${rawBin} 失败：${err?.message || String(err)}`,
      });
      return;
    }

    let settled = false;
    let timedOut = false;
    let stdout = '';
    let stderr = '';

    const finish = (payload) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(payload);
    };

    const timer = setTimeout(() => {
      timedOut = true;
      killProcessTree(child);
      finish({
        ok: false,
        code: 'TIMEOUT',
        binary: rawBin,
        exitCode: -1,
        stdout,
        stderr,
        timedOut: true,
        durationMs: Date.now() - startedAt,
        error: `本地工具 ${rawBin} 执行超时（${Math.round(effectiveTimeout / 1000)}s）。`,
      });
    }, effectiveTimeout);

    if (child.stdout) {
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        if (stdout.length < MAX_CAPTURE_BYTES) {
          stdout = (stdout + chunk).slice(0, MAX_CAPTURE_BYTES);
        }
      });
    }
    if (child.stderr) {
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (chunk) => {
        if (stderr.length < MAX_CAPTURE_BYTES) {
          stderr = (stderr + chunk).slice(0, MAX_CAPTURE_BYTES);
        }
      });
    }

    child.once('error', (err) => {
      finish({
        ok: false,
        code: err?.code === 'ENOENT' ? 'TOOL_NOT_INSTALLED' : 'SPAWN_ERROR',
        binary: rawBin,
        exitCode: -1,
        stdout,
        stderr: stderr || err?.message || String(err),
        durationMs: Date.now() - startedAt,
        error: err?.code === 'ENOENT'
          ? `本机未安装或 PATH 未找到 ${rawBin}`
          : `执行 ${rawBin} 出错：${err?.message || String(err)}`,
      });
    });

    child.once('close', (code) => {
      if (timedOut) return;
      const exitCode = typeof code === 'number' ? code : -1;
      finish({
        ok: exitCode === 0,
        exitCode,
        stdout,
        stderr,
        durationMs: Date.now() - startedAt,
        ...(exitCode !== 0 ? { error: stderr.trim().slice(-400) || `${rawBin} 退出码 ${exitCode}` } : {}),
      });
    });
  });
}
