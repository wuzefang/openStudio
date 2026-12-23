/**
 * Auteur — Industrial Local Media Pool Service (`server/mediaPool.mjs`)
 *
 * Zero third-party npm dependencies; pure Node 22 ESM.
 * Provides:
 *   - Mounting local media folders (never copies or deletes user files)
 *   - Recursive scanning with incremental metadata preservation & stale-row pruning
 *   - Non-blocking background FFmpeg/ffprobe enrichment queue (bounded concurrency = 2)
 *   - Fast online/offline sweep & atomic folder relinking with path remapping
 *   - Zero-copy HTTP 206 Partial Content Range streaming with strict root containment checks
 *   - Safe cached thumbnail serving from `<projectRoot>/.cache/thumbs/`
 *   - Raw binary streaming uploads directly to disk (multi-GB safe, zero Base64)
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { renameWithRetry } from './storage/atomicFs.mjs';

const execFileAsync = promisify(execFile);

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '.cache',
  'exports',
  '$recycle.bin',
  'system volume information',
]);

const EXT_KIND_MAP = new Map([
  // Video
  ['.mp4', 'video'],
  ['.mov', 'video'],
  ['.mkv', 'video'],
  ['.webm', 'video'],
  ['.avi', 'video'],
  ['.mxf', 'video'],
  ['.m4v', 'video'],
  // Image
  ['.png', 'image'],
  ['.jpg', 'image'],
  ['.jpeg', 'image'],
  ['.webp', 'image'],
  ['.gif', 'image'],
  ['.bmp', 'image'],
  ['.tif', 'image'],
  ['.tiff', 'image'],
  ['.svg', 'image'],
  ['.avif', 'image'],
  // Audio
  ['.mp3', 'audio'],
  ['.wav', 'audio'],
  ['.flac', 'audio'],
  ['.m4a', 'audio'],
  ['.aac', 'audio'],
  ['.ogg', 'audio'],
  ['.opus', 'audio'],
  ['.aiff', 'audio'],
  ['.aif', 'audio'],
  // Script / Doc
  ['.docx', 'script'],
  ['.txt', 'script'],
  ['.md', 'script'],
  ['.fountain', 'script'],
  ['.pdf', 'script'],
  // Subtitle
  ['.srt', 'subtitle'],
  ['.ass', 'subtitle'],
  ['.ssa', 'subtitle'],
  ['.vtt', 'subtitle'],
  // Spreadsheet
  ['.xlsx', 'spreadsheet'],
  ['.csv', 'spreadsheet'],
  ['.tsv', 'spreadsheet'],
]);

const MIME_MAP = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.webm': 'video/webm',
  '.avi': 'video/x-msvideo',
  '.mxf': 'application/mxf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
  '.svg': 'image/svg+xml',
  '.avif': 'image/avif',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/opus',
  '.aiff': 'audio/aiff',
  '.aif': 'audio/aiff',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.fountain': 'text/plain; charset=utf-8',
  '.srt': 'text/plain; charset=utf-8',
  '.ass': 'text/plain; charset=utf-8',
  '.ssa': 'text/plain; charset=utf-8',
  '.vtt': 'text/vtt; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.tsv': 'text/tab-separated-values; charset=utf-8',
};

const DEFAULT_MAX_UPLOAD_BYTES = 10 * 1024 * 1024 * 1024; // 10 GiB soft cap
const HEAD_HASH_BYTES = 64 * 1024; // 64 KiB fast head hash
const ENRICH_CONCURRENCY = 2;

export function classifyMediaExtension(extOrPath) {
  const raw = String(extOrPath || '').trim().toLowerCase();
  const ext = raw.startsWith('.') ? raw : path.extname(raw);
  return EXT_KIND_MAP.get(ext) || 'other';
}

export function getMediaMimeType(extOrPath) {
  const raw = String(extOrPath || '').trim().toLowerCase();
  const ext = raw.startsWith('.') ? raw : path.extname(raw);
  return MIME_MAP[ext] || 'application/octet-stream';
}

function normalizePathKey(p) {
  const resolved = path.resolve(String(p || ''));
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function makeFolderId(projectId, rootPath) {
  const digest = crypto
    .createHash('sha256')
    .update(`${projectId}::${normalizePathKey(rootPath)}`, 'utf8')
    .digest('hex')
    .slice(0, 14);
  return `mpf_${digest}`;
}

function makeItemId(folderId, relPathPosix) {
  const key = process.platform === 'win32' ? relPathPosix.toLowerCase() : relPathPosix;
  const digest = crypto
    .createHash('sha256')
    .update(`${folderId}::${key}`, 'utf8')
    .digest('hex')
    .slice(0, 16);
  return `mpi_${digest}`;
}

function isPathStrictlyInside(rootDir, targetPath) {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(targetPath);
  const rel = path.relative(resolvedRoot, resolvedTarget);
  if (!rel) return true;
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || rel.startsWith('../')) return false;
  if (path.isAbsolute(rel)) return false;
  return true;
}

function computeFileSha256Head(filePath) {
  let fd = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.allocUnsafe(HEAD_HASH_BYTES);
    const bytesRead = fs.readSync(fd, buf, 0, HEAD_HASH_BYTES, 0);
    return crypto
      .createHash('sha256')
      .update(buf.subarray(0, bytesRead))
      .digest('hex')
      .slice(0, 24);
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore close error
      }
    }
  }
}

/**
 * Lightweight pure-Node header probe for PNG / GIF / JPEG / WEBP dimensions
 * (reads at most 64 KiB, zero child processes).
 */
function probeImageDimensionsFast(filePath) {
  let fd = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(65536);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    const slice = buf.subarray(0, n);

    // PNG: 8-byte signature + IHDR width/height at offsets 16, 20
    if (n >= 24 && slice[0] === 0x89 && slice[1] === 0x50 && slice[2] === 0x4e && slice[3] === 0x47) {
      return { width: slice.readUInt32BE(16), height: slice.readUInt32BE(20) };
    }

    // GIF: GIF87a / GIF89a
    if (n >= 10 && slice[0] === 0x47 && slice[1] === 0x49 && slice[2] === 0x46) {
      return { width: slice.readUInt16LE(6), height: slice.readUInt16LE(8) };
    }

    // WEBP: RIFF....WEBP
    if (
      n >= 30 &&
      slice.toString('ascii', 0, 4) === 'RIFF' &&
      slice.toString('ascii', 8, 12) === 'WEBP'
    ) {
      const chunk = slice.toString('ascii', 12, 16);
      if (chunk === 'VP8X' && n >= 30) {
        const w = 1 + (slice[24] | (slice[25] << 8) | (slice[26] << 16));
        const h = 1 + (slice[27] | (slice[28] << 8) | (slice[29] << 16));
        return { width: w, height: h };
      }
      if (chunk === 'VP8 ' && n >= 30 && slice[23] === 0x9d && slice[24] === 0x01 && slice[25] === 0x2a) {
        const w = slice.readUInt16LE(26) & 0x3fff;
        const h = slice.readUInt16LE(28) & 0x3fff;
        return { width: w, height: h };
      }
      if (chunk === 'VP8L' && n >= 25 && slice[20] === 0x2f) {
        const bits = slice.readUInt32LE(21);
        const w = (bits & 0x3fff) + 1;
        const h = ((bits >> 14) & 0x3fff) + 1;
        return { width: w, height: h };
      }
    }

    // JPEG: scan SOF0/SOF1/SOF2 markers
    if (n >= 4 && slice[0] === 0xff && slice[1] === 0xd8) {
      let offset = 2;
      while (offset + 9 < n) {
        if (slice[offset] !== 0xff) {
          offset += 1;
          continue;
        }
        const marker = slice[offset + 1];
        if (marker === 0xd9 || marker === 0xda) break;
        if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd8)) {
          offset += 2;
          continue;
        }
        const segLen = slice.readUInt16BE(offset + 2);
        if (
          marker === 0xc0 ||
          marker === 0xc1 ||
          marker === 0xc2 ||
          marker === 0xc3
        ) {
          const height = slice.readUInt16BE(offset + 5);
          const width = slice.readUInt16BE(offset + 7);
          return { width, height };
        }
        if (segLen < 2) break;
        offset += 2 + segLen;
      }
    }
  } catch {
    // non-fatal
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
  }
  return null;
}

function sanitizeUploadFileName(rawName, fallbackBase = 'upload') {
  const base = path.basename(String(rawName || '').trim() || fallbackBase);
  const ext = path.extname(base).toLowerCase().replace(/[^a-z0-9.]/g, '').slice(0, 16);
  const stemRaw = ext ? base.slice(0, -path.extname(base).length) : base;
  // Preserve Unicode letters/numbers (including Chinese) while stripping path/control chars
  const stem = stemRaw
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/^\.+/, '')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 96);
  const finalStem = stem || fallbackBase;
  return `${finalStem}${ext}`;
}

function resolveBinaries(resolveFfmpegPath) {
  let ffmpegBin = 'ffmpeg';
  let ffprobeBin = 'ffprobe';

  if (typeof resolveFfmpegPath === 'function') {
    const resolved = resolveFfmpegPath();
    if (typeof resolved === 'string' && resolved.trim()) {
      ffmpegBin = resolved.trim();
    } else if (resolved && typeof resolved === 'object') {
      if (resolved.ffmpeg) ffmpegBin = String(resolved.ffmpeg);
      if (resolved.ffprobe) ffprobeBin = String(resolved.ffprobe);
    }
  } else if (typeof resolveFfmpegPath === 'string' && resolveFfmpegPath.trim()) {
    ffmpegBin = resolveFfmpegPath.trim();
  }

  if (ffmpegBin !== 'ffmpeg' && ffprobeBin === 'ffprobe') {
    const dir = path.dirname(ffmpegBin);
    const exeName = path.basename(ffmpegBin).toLowerCase().endsWith('.exe')
      ? 'ffprobe.exe'
      : 'ffprobe';
    const sibling = path.join(dir, exeName);
    if (fs.existsSync(sibling)) {
      ffprobeBin = sibling;
    }
  }

  return { ffmpegBin, ffprobeBin };
}

function sendJsonError(res, statusCode, message) {
  if (res.headersSent) return;
  const payload = JSON.stringify({ ok: false, error: message });
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

/**
 * Create the Local Media Pool service backed by `studioDb` StorageAdapter.
 *
 * @param {{ storage: any, resolveFfmpegPath?: (() => string | { ffmpeg?: string, ffprobe?: string }) | string }} params
 */
export function createMediaPoolService({ storage, resolveFfmpegPath } = {}) {
  if (!storage) {
    throw new Error('createMediaPoolService requires a storage adapter');
  }

  const { ffmpegBin, ffprobeBin } = resolveBinaries(resolveFfmpegPath);

  // Bounded background enrichment queue (concurrency = 2, deduplicated by itemId)
  const pendingJobs = new Map();
  let activeWorkers = 0;
  const idleWaiters = [];

  function notifyIdleIfDone() {
    if (activeWorkers === 0 && pendingJobs.size === 0) {
      while (idleWaiters.length > 0) {
        const resolve = idleWaiters.shift();
        try {
          resolve();
        } catch {
          // ignore
        }
      }
    }
  }

  async function probeWithFfprobe(absPath) {
    try {
      const { stdout } = await execFileAsync(
        ffprobeBin,
        [
          '-v',
          'error',
          '-show_entries',
          'format=duration:stream=codec_type,codec_name,width,height',
          '-of',
          'json',
          absPath,
        ],
        { timeout: 15000, windowsHide: true, maxBuffer: 2 * 1024 * 1024 }
      );
      const parsed = JSON.parse(String(stdout || '{}'));
      const rawDur = Number(parsed?.format?.duration);
      const durationSec = Number.isFinite(rawDur) && rawDur > 0 ? Number(rawDur.toFixed(3)) : null;

      const streams = Array.isArray(parsed?.streams) ? parsed.streams : [];
      const videoStream = streams.find((s) => s?.codec_type === 'video');
      const audioStream = streams.find((s) => s?.codec_type === 'audio');
      const primary = videoStream || audioStream || streams[0] || null;

      const width = videoStream?.width ? Number(videoStream.width) : null;
      const height = videoStream?.height ? Number(videoStream.height) : null;
      const codec = primary?.codec_name ? String(primary.codec_name) : null;

      return { durationSec, width, height, codec };
    } catch {
      return null;
    }
  }

  async function generateVideoThumb(absPath, thumbOutPath, durationSec) {
    fs.mkdirSync(path.dirname(thumbOutPath), { recursive: true });
    const seekSec =
      Number.isFinite(durationSec) && durationSec > 0.6
        ? Math.min(1.5, Number((durationSec * 0.2).toFixed(2)))
        : 0;

    const tryRender = async (ss) => {
      const args = [
        '-y',
        ...(ss > 0 ? ['-ss', String(ss)] : []),
        '-i',
        absPath,
        '-vframes',
        '1',
        '-vf',
        'scale=320:-2:force_original_aspect_ratio=decrease',
        '-q:v',
        '5',
        thumbOutPath,
      ];
      await execFileAsync(ffmpegBin, args, { timeout: 20000, windowsHide: true });
      return fs.existsSync(thumbOutPath) && fs.statSync(thumbOutPath).size > 0;
    };

    try {
      if (await tryRender(seekSec)) return true;
    } catch {
      // retry at t=0
    }
    if (seekSec > 0) {
      try {
        if (await tryRender(0)) return true;
      } catch {
        // non-fatal
      }
    }
    return false;
  }

  async function processEnrichmentJob(job) {
    const { item, projectRootDir } = job;
    if (!item || !item.absPath || !fs.existsSync(item.absPath)) return;

    const patch = { ...item };
    let changed = false;

    if (item.kind === 'video' || item.kind === 'audio') {
      const needsProbe =
        item.durationSec === null ||
        item.durationSec === undefined ||
        !item.codec ||
        (item.kind === 'video' && (!item.width || !item.height));

      if (needsProbe) {
        const meta = await probeWithFfprobe(item.absPath);
        if (meta) {
          if (meta.durationSec !== null) {
            patch.durationSec = meta.durationSec;
            changed = true;
          }
          if (meta.width !== null) {
            patch.width = meta.width;
            changed = true;
          }
          if (meta.height !== null) {
            patch.height = meta.height;
            changed = true;
          }
          if (meta.codec) {
            patch.codec = meta.codec;
            changed = true;
          }
        }
      }

      if (item.kind === 'video' && projectRootDir) {
        const thumbFileName = `${item.id}.jpg`;
        const thumbAbs = path.join(path.resolve(projectRootDir), '.cache', 'thumbs', thumbFileName);
        if (!item.thumbRel || !fs.existsSync(thumbAbs)) {
          const ok = await generateVideoThumb(item.absPath, thumbAbs, patch.durationSec);
          if (ok) {
            patch.thumbRel = thumbFileName;
            changed = true;
          }
        }
      }
    }

    if (changed) {
      patch.updatedAt = new Date().toISOString();
      try {
        storage.upsertMediaPoolItems([patch]);
      } catch {
        // non-fatal if folder was unmounted while job was in flight
      }
    }
  }

  function pumpEnrichmentQueue() {
    while (activeWorkers < ENRICH_CONCURRENCY && pendingJobs.size > 0) {
      const firstKey = pendingJobs.keys().next().value;
      const job = pendingJobs.get(firstKey);
      pendingJobs.delete(firstKey);
      activeWorkers += 1;

      Promise.resolve()
        .then(() => processEnrichmentJob(job))
        .catch(() => {
          // non-fatal background enrichment failure
        })
        .finally(() => {
          activeWorkers -= 1;
          pumpEnrichmentQueue();
          notifyIdleIfDone();
        });
    }
    notifyIdleIfDone();
  }

  function enqueueEnrichment(items, projectRootDir) {
    if (!Array.isArray(items) || items.length === 0) return;
    const thumbsDir = projectRootDir
      ? path.join(path.resolve(projectRootDir), '.cache', 'thumbs')
      : null;

    for (const item of items) {
      if (!item || (item.kind !== 'video' && item.kind !== 'audio')) continue;
      const thumbMissing =
        item.kind === 'video' &&
        thumbsDir &&
        (!item.thumbRel || !fs.existsSync(path.join(thumbsDir, item.thumbRel)));
      const metaMissing =
        item.durationSec === null ||
        item.durationSec === undefined ||
        !item.codec ||
        (item.kind === 'video' && (!item.width || !item.height));

      if (metaMissing || thumbMissing) {
        pendingJobs.set(item.id, { item, projectRootDir });
      }
    }

    // Defer pump to next tick so scanFolder / mountFolder returns immediately without blocking
    if (pendingJobs.size > 0) {
      setImmediate(pumpEnrichmentQueue);
    }
  }

  function scanFolder({ projectId, projectRootDir, folderId, maxFiles = 2000 } = {}) {
    const folder = storage.getMediaPoolFolder(folderId);
    if (!folder) {
      throw new Error(`Media pool folder not found: ${folderId}`);
    }

    const effectiveProjectId = String(projectId || folder.projectId).trim();
    const resolvedRoot = path.resolve(folder.rootPath);
    const nowIso = new Date().toISOString();

    if (!fs.existsSync(resolvedRoot) || !fs.statSync(resolvedRoot).isDirectory()) {
      storage.markMediaPoolFolderOffline(folder.id, false);
      const offlineFolder = storage.getMediaPoolFolder(folder.id);
      return {
        folder: offlineFolder,
        items: [],
        stats: {
          online: false,
          fileCount: 0,
          totalBytes: 0,
          byKind: {},
          truncated: false,
          scannedAt: nowIso,
        },
      };
    }

    const existingItems = storage.listMediaPoolItems(effectiveProjectId, {
      folderId: folder.id,
      limit: 10000,
    });
    const existingById = new Map(existingItems.map((it) => [it.id, it]));

    const limit = Math.max(1, Math.min(20000, Math.floor(Number(maxFiles) || 2000)));
    const discovered = [];
    const byKind = {};
    let totalBytes = 0;
    let truncated = false;

    const stack = [resolvedRoot];
    while (stack.length > 0 && discovered.length < limit) {
      const currentDir = stack.pop();
      let entries;
      try {
        entries = fs.readdirSync(currentDir, { withFileTypes: true });
      } catch {
        continue;
      }

      for (const ent of entries) {
        if (discovered.length >= limit) {
          truncated = true;
          break;
        }

        const name = ent.name;
        const absPath = path.join(currentDir, name);

        if (ent.isSymbolicLink()) continue;

        if (ent.isDirectory()) {
          if (SKIP_DIRS.has(name.toLowerCase())) continue;
          stack.push(absPath);
          continue;
        }

        if (!ent.isFile()) continue;

        let stat;
        try {
          stat = fs.statSync(absPath);
        } catch {
          continue;
        }

        const relPathPosix = path.relative(resolvedRoot, absPath).split(path.sep).join('/');
        const ext = path.extname(name).toLowerCase();
        const kind = classifyMediaExtension(ext);
        const id = makeItemId(folder.id, relPathPosix);
        const sizeBytes = stat.size;
        const mtimeMs = Math.floor(stat.mtimeMs);

        const prev = existingById.get(id);
        const unchanged =
          prev && prev.sizeBytes === sizeBytes && Math.floor(prev.mtimeMs) === mtimeMs;

        let width = unchanged ? prev.width : null;
        let height = unchanged ? prev.height : null;
        if (kind === 'image' && (!width || !height)) {
          const dims = probeImageDimensionsFast(absPath);
          if (dims) {
            width = dims.width;
            height = dims.height;
          }
        }

        const sha256Head = unchanged && prev.sha256Head
          ? prev.sha256Head
          : computeFileSha256Head(absPath);

        const itemRecord = {
          id,
          projectId: effectiveProjectId,
          folderId: folder.id,
          relPath: relPathPosix,
          absPath,
          name,
          ext,
          kind,
          sizeBytes,
          mtimeMs,
          durationSec: unchanged ? prev.durationSec : null,
          width,
          height,
          codec: unchanged ? prev.codec : null,
          thumbRel: unchanged ? prev.thumbRel : null,
          online: true,
          sha256Head,
          updatedAt: nowIso,
        };

        discovered.push(itemRecord);
        totalBytes += sizeBytes;
        byKind[kind] = (byKind[kind] || 0) + 1;
      }
    }

    storage.upsertMediaPoolItems(discovered);
    storage.deleteMissingMediaPoolItems(
      folder.id,
      discovered.map((it) => it.id)
    );

    const updatedFolder = storage.upsertMediaPoolFolder({
      ...folder,
      online: true,
      fileCount: discovered.length,
      totalBytes,
      lastScannedAt: nowIso,
    });

    const persistedItems = storage.listMediaPoolItems(effectiveProjectId, {
      folderId: folder.id,
      limit: limit,
    });

    enqueueEnrichment(persistedItems, projectRootDir);

    return {
      folder: updatedFolder,
      items: persistedItems,
      stats: {
        online: true,
        fileCount: discovered.length,
        totalBytes,
        byKind,
        truncated,
        scannedAt: nowIso,
      },
    };
  }

  function mountFolder({ projectId, projectRootDir, folderPath, label } = {}) {
    const pid = String(projectId || '').trim();
    if (!pid) throw new Error('mountFolder requires projectId');
    const rawPath = String(folderPath || '').trim();
    if (!rawPath) throw new Error('mountFolder requires folderPath');

    const resolvedPath = path.resolve(rawPath);
    if (!fs.existsSync(resolvedPath)) {
      throw new Error(`Folder does not exist: ${resolvedPath}`);
    }
    const stat = fs.statSync(resolvedPath);
    if (!stat.isDirectory()) {
      throw new Error(`Path is not a directory: ${resolvedPath}`);
    }

    const existingFolders = storage.listMediaPoolFolders(pid);
    const targetKey = normalizePathKey(resolvedPath);
    const matched = existingFolders.find((f) => normalizePathKey(f.rootPath) === targetKey);

    const folderId = matched ? matched.id : makeFolderId(pid, resolvedPath);
    const effectiveLabel =
      String(label || '').trim() || matched?.label || path.basename(resolvedPath) || folderId;

    storage.upsertMediaPoolFolder({
      id: folderId,
      projectId: pid,
      label: effectiveLabel,
      rootPath: resolvedPath,
      online: true,
      fileCount: matched?.fileCount || 0,
      totalBytes: matched?.totalBytes || 0,
      lastScannedAt: matched?.lastScannedAt || null,
      createdAt: matched?.createdAt || new Date().toISOString(),
    });

    return scanFolder({ projectId: pid, projectRootDir, folderId });
  }

  function checkOnlineStatus(projectId) {
    const pid = String(projectId || '').trim();
    const folders = storage.listMediaPoolFolders(pid);
    const offlineFolders = [];
    const offlineItems = [];
    let total = 0;
    let onlineCount = 0;
    let offlineCount = 0;

    for (const folder of folders) {
      const folderExists =
        Boolean(folder.rootPath) &&
        fs.existsSync(folder.rootPath) &&
        (() => {
          try {
            return fs.statSync(folder.rootPath).isDirectory();
          } catch {
            return false;
          }
        })();

      if (!folderExists) {
        storage.markMediaPoolFolderOffline(folder.id, false);
        const items = storage.listMediaPoolItems(pid, { folderId: folder.id, limit: 10000 });
        offlineFolders.push({ ...folder, online: false });
        for (const it of items) {
          total += 1;
          offlineCount += 1;
          offlineItems.push({ ...it, online: false });
        }
        continue;
      }

      if (!folder.online) {
        storage.markMediaPoolFolderOffline(folder.id, true);
      }

      const items = storage.listMediaPoolItems(pid, { folderId: folder.id, limit: 10000 });
      const changedItems = [];
      for (const it of items) {
        total += 1;
        const exists = Boolean(it.absPath) && fs.existsSync(it.absPath);
        if (exists) {
          onlineCount += 1;
          if (!it.online) {
            changedItems.push({ ...it, online: true, updatedAt: new Date().toISOString() });
          }
        } else {
          offlineCount += 1;
          offlineItems.push({ ...it, online: false });
          if (it.online) {
            changedItems.push({ ...it, online: false, updatedAt: new Date().toISOString() });
          }
        }
      }

      if (changedItems.length > 0) {
        storage.upsertMediaPoolItems(changedItems);
      }
    }

    return {
      total,
      onlineCount,
      offlineCount,
      offlineFolders,
      offlineItems,
    };
  }

  function relinkFolder({ projectId, projectRootDir, folderId, newFolderPath } = {}) {
    const folder = storage.getMediaPoolFolder(folderId);
    if (!folder) {
      throw new Error(`Media pool folder not found: ${folderId}`);
    }

    const rawNewPath = String(newFolderPath || '').trim();
    if (!rawNewPath) throw new Error('relinkFolder requires newFolderPath');

    const resolvedNewRoot = path.resolve(rawNewPath);
    if (!fs.existsSync(resolvedNewRoot) || !fs.statSync(resolvedNewRoot).isDirectory()) {
      throw new Error(`Target relink directory does not exist: ${resolvedNewRoot}`);
    }

    const pid = String(projectId || folder.projectId).trim();
    const existingItems = storage.listMediaPoolItems(pid, { folderId: folder.id, limit: 10000 });

    const updatedItems = [];
    const pathMap = {};
    let relinkedCount = 0;
    let stillOfflineCount = 0;

    for (const item of existingItems) {
      const relSegments = String(item.relPath || '').split(/[\\/]+/).filter(Boolean);
      const newAbsPath = path.join(resolvedNewRoot, ...relSegments);
      let exists = false;
      let sizeBytes = item.sizeBytes;
      let mtimeMs = item.mtimeMs;

      try {
        if (fs.existsSync(newAbsPath)) {
          const st = fs.statSync(newAbsPath);
          if (st.isFile()) {
            exists = true;
            sizeBytes = st.size;
            mtimeMs = Math.floor(st.mtimeMs);
          }
        }
      } catch {
        exists = false;
      }

      if (exists) {
        relinkedCount += 1;
        pathMap[item.absPath] = newAbsPath;
      } else {
        stillOfflineCount += 1;
      }

      updatedItems.push({
        id: item.id,
        absPath: newAbsPath,
        online: exists,
        sizeBytes,
        mtimeMs,
      });
    }

    const dbRes = storage.relinkMediaPoolFolderDb(folder.id, resolvedNewRoot, updatedItems);

    if (projectRootDir && relinkedCount > 0) {
      const refreshedItems = storage.listMediaPoolItems(pid, {
        folderId: folder.id,
        onlineOnly: true,
        limit: 10000,
      });
      enqueueEnrichment(refreshedItems, projectRootDir);
    }

    return {
      folder: dbRes.folder,
      relinkedCount,
      stillOfflineCount,
      pathMap,
    };
  }

  function streamMediaPoolItem(req, res, itemId) {
    const item = storage.getMediaPoolItem(itemId);
    if (!item) {
      sendJsonError(res, 404, `Media pool item not found: ${itemId}`);
      return;
    }

    const folder = storage.getMediaPoolFolder(item.folderId);
    if (!folder) {
      sendJsonError(res, 404, `Owning media pool folder not found: ${item.folderId}`);
      return;
    }

    // Strict containment check: item.absPath MUST stay inside registered folder.rootPath
    const resolvedRoot = path.resolve(folder.rootPath);
    const resolvedItem = path.resolve(item.absPath);
    if (!isPathStrictlyInside(resolvedRoot, resolvedItem)) {
      sendJsonError(res, 403, 'Access denied: media item path escapes mounted folder root');
      return;
    }

    if (!fs.existsSync(resolvedItem)) {
      try {
        storage.upsertMediaPoolItems([{ ...item, online: false, updatedAt: new Date().toISOString() }]);
      } catch {
        // ignore
      }
      sendJsonError(res, 404, `Media file is offline or missing on disk: ${item.name}`);
      return;
    }

    // Verify symlink realpath containment as well
    try {
      const realRoot = fs.realpathSync(resolvedRoot);
      const realItem = fs.realpathSync(resolvedItem);
      if (!isPathStrictlyInside(realRoot, realItem)) {
        sendJsonError(res, 403, 'Access denied: resolved symlink escapes mounted folder root');
        return;
      }
    } catch {
      sendJsonError(res, 404, 'Unable to resolve media file path');
      return;
    }

    let stat;
    try {
      stat = fs.statSync(resolvedItem);
      if (!stat.isFile()) {
        sendJsonError(res, 404, 'Media pool path is not a regular file');
        return;
      }
    } catch {
      sendJsonError(res, 404, 'Unable to stat media file');
      return;
    }

    const fileSize = stat.size;
    const contentType = getMediaMimeType(item.ext || resolvedItem);
    const etag = `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
    const rangeHeader = req?.headers?.range;

    if (rangeHeader && typeof rangeHeader === 'string' && rangeHeader.startsWith('bytes=')) {
      const rangeSpec = rangeHeader.slice(6).split(',')[0].trim();
      const [startRaw, endRaw] = rangeSpec.split('-');

      let start;
      let end;
      if (startRaw === '' && endRaw !== '') {
        // Suffix range: bytes=-500
        const suffixLen = Number.parseInt(endRaw, 10);
        if (!Number.isFinite(suffixLen) || suffixLen <= 0) {
          res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
          res.end();
          return;
        }
        start = Math.max(0, fileSize - suffixLen);
        end = fileSize - 1;
      } else {
        start = Number.parseInt(startRaw, 10);
        end = endRaw ? Number.parseInt(endRaw, 10) : fileSize - 1;
      }

      if (
        !Number.isFinite(start) ||
        !Number.isFinite(end) ||
        start < 0 ||
        start >= fileSize ||
        end < start
      ) {
        res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
        res.end();
        return;
      }

      end = Math.min(end, fileSize - 1);
      const chunkSize = end - start + 1;

      res.writeHead(206, {
        'Content-Type': contentType,
        'Content-Range': `bytes ${start}-${end}/${fileSize}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': chunkSize,
        ETag: etag,
        'Cache-Control': 'private, max-age=3600',
      });

      if (req.method === 'HEAD') {
        res.end();
        return;
      }

      const stream = fs.createReadStream(resolvedItem, { start, end });
      stream.on('error', () => {
        if (!res.headersSent) {
          sendJsonError(res, 500, 'Failed to stream media file');
        } else {
          res.destroy();
        }
      });
      res.on('close', () => {
        stream.destroy();
      });
      stream.pipe(res);
      return;
    }

    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': fileSize,
      'Accept-Ranges': 'bytes',
      ETag: etag,
      'Cache-Control': 'private, max-age=3600',
    });

    if (req.method === 'HEAD') {
      res.end();
      return;
    }

    const stream = fs.createReadStream(resolvedItem);
    stream.on('error', () => {
      if (!res.headersSent) {
        sendJsonError(res, 500, 'Failed to stream media file');
      } else {
        res.destroy();
      }
    });
    res.on('close', () => {
      stream.destroy();
    });
    stream.pipe(res);
  }

  function serveThumbnail(req, res, projectRootDir, thumbRel) {
    const rawRel = String(thumbRel || '').trim();
    if (
      !rawRel ||
      rawRel.includes('/') ||
      rawRel.includes('\\') ||
      rawRel.includes('..') ||
      !/^[a-zA-Z0-9._-]+\.(jpg|jpeg|png|webp)$/i.test(rawRel)
    ) {
      sendJsonError(res, 400, 'Invalid thumbnail filename');
      return;
    }

    const thumbsDir = path.resolve(String(projectRootDir || ''), '.cache', 'thumbs');
    const targetPath = path.resolve(thumbsDir, rawRel);
    if (!isPathStrictlyInside(thumbsDir, targetPath)) {
      sendJsonError(res, 403, 'Access denied: thumbnail path escapes cache directory');
      return;
    }

    if (!fs.existsSync(targetPath)) {
      sendJsonError(res, 404, 'Thumbnail not found');
      return;
    }

    let stat;
    try {
      stat = fs.statSync(targetPath);
      if (!stat.isFile()) {
        sendJsonError(res, 404, 'Thumbnail not found');
        return;
      }
    } catch {
      sendJsonError(res, 404, 'Thumbnail not found');
      return;
    }

    res.writeHead(200, {
      'Content-Type': getMediaMimeType(rawRel),
      'Content-Length': stat.size,
      'Cache-Control': 'public, max-age=86400',
    });

    if (req?.method === 'HEAD') {
      res.end();
      return;
    }

    const stream = fs.createReadStream(targetPath);
    stream.on('error', () => {
      if (!res.headersSent) sendJsonError(res, 500, 'Failed to read thumbnail');
      else res.destroy();
    });
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  }

  async function handleBinaryStreamUpload(
    req,
    {
      projectId,
      projectRootDir,
      fileName,
      subDir = 'media',
      maxBytes = DEFAULT_MAX_UPLOAD_BYTES,
    } = {}
  ) {
    const pid = String(projectId || '').trim();
    if (!pid) throw new Error('handleBinaryStreamUpload requires projectId');
    const resolvedProjectRoot = path.resolve(String(projectRootDir || '').trim());
    if (!resolvedProjectRoot) throw new Error('handleBinaryStreamUpload requires projectRootDir');

    const safeSubDir = String(subDir || 'media')
      .trim()
      .replace(/\\/g, '/')
      .replace(/^\/+|\/+$/g, '') || 'media';
    const targetDir = path.resolve(resolvedProjectRoot, safeSubDir);
    if (!isPathStrictlyInside(resolvedProjectRoot, targetDir)) {
      throw new Error('Invalid upload subDir: escapes projectRootDir');
    }

    fs.mkdirSync(targetDir, { recursive: true });

    const cleanName = sanitizeUploadFileName(fileName, `upload_${Date.now()}`);
    let savedName = cleanName;
    let finalPath = path.join(targetDir, savedName);
    if (fs.existsSync(finalPath)) {
      const ext = path.extname(cleanName);
      const stem = ext ? cleanName.slice(0, -ext.length) : cleanName;
      const suffix = `${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
      savedName = `${stem}_${suffix}${ext}`;
      finalPath = path.join(targetDir, savedName);
    }

    const tmpPath = `${finalPath}.upload-${crypto.randomUUID()}.tmp`;
    const limitBytes = Math.max(1024, Number(maxBytes) || DEFAULT_MAX_UPLOAD_BYTES);

    const headHash = crypto.createHash('sha256');
    let headHashedBytes = 0;
    let sizeBytes = 0;

    await new Promise((resolve, reject) => {
      const writeStream = fs.createWriteStream(tmpPath);
      let settled = false;

      const fail = (err) => {
        if (settled) return;
        settled = true;
        try {
          req.unpipe(writeStream);
        } catch {
          // ignore
        }
        writeStream.destroy();
        try {
          if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
        } catch {
          // ignore cleanup failure
        }
        reject(err);
      };

      req.on('data', (chunk) => {
        sizeBytes += chunk.length;
        if (sizeBytes > limitBytes) {
          const err = new Error(`Upload exceeds maximum allowed size (${limitBytes} bytes)`);
          err.statusCode = 413;
          fail(err);
          return;
        }
        if (headHashedBytes < HEAD_HASH_BYTES) {
          const remaining = HEAD_HASH_BYTES - headHashedBytes;
          headHash.update(chunk.subarray(0, remaining));
          headHashedBytes += Math.min(chunk.length, remaining);
        }
      });

      req.on('aborted', () => {
        const err = new Error('Upload stream aborted by client');
        err.statusCode = 499;
        fail(err);
      });

      req.on('error', fail);
      writeStream.on('error', fail);

      writeStream.on('finish', () => {
        if (settled) return;
        settled = true;
        resolve();
      });

      req.pipe(writeStream);
    });

    renameWithRetry(tmpPath, finalPath);

    const stat = fs.statSync(finalPath);
    const nowIso = new Date().toISOString();
    const ext = path.extname(savedName).toLowerCase();
    const kind = classifyMediaExtension(ext);
    const sha256Head = headHash.digest('hex').slice(0, 24);

    // Ensure the project's target media folder is registered in media_pool_folders
    const existingFolders = storage.listMediaPoolFolders(pid);
    const dirKey = normalizePathKey(targetDir);
    const existingFolder = existingFolders.find((f) => normalizePathKey(f.rootPath) === dirKey);
    const folderId = existingFolder ? existingFolder.id : makeFolderId(pid, targetDir);

    if (!existingFolder) {
      storage.upsertMediaPoolFolder({
        id: folderId,
        projectId: pid,
        label: safeSubDir === 'media' ? 'Project Media' : path.basename(targetDir),
        rootPath: targetDir,
        online: true,
        fileCount: 0,
        totalBytes: 0,
        lastScannedAt: nowIso,
        createdAt: nowIso,
      });
    }

    const relPathPosix = path.relative(targetDir, finalPath).split(path.sep).join('/');
    const itemId = makeItemId(folderId, relPathPosix);
    const dims = kind === 'image' ? probeImageDimensionsFast(finalPath) : null;

    const itemRow = {
      id: itemId,
      projectId: pid,
      folderId,
      relPath: relPathPosix,
      absPath: finalPath,
      name: savedName,
      ext,
      kind,
      sizeBytes: stat.size,
      mtimeMs: Math.floor(stat.mtimeMs),
      durationSec: null,
      width: dims?.width ?? null,
      height: dims?.height ?? null,
      codec: null,
      thumbRel: null,
      online: true,
      sha256Head,
      updatedAt: nowIso,
    };

    storage.upsertMediaPoolItems([itemRow]);

    // Update folder totals
    const folderItems = storage.listMediaPoolItems(pid, { folderId, limit: 10000 });
    const folderBytes = folderItems.reduce((acc, it) => acc + Number(it.sizeBytes || 0), 0);
    storage.upsertMediaPoolFolder({
      ...(existingFolder || {
        id: folderId,
        projectId: pid,
        label: safeSubDir === 'media' ? 'Project Media' : path.basename(targetDir),
        rootPath: targetDir,
        createdAt: nowIso,
      }),
      online: true,
      fileCount: folderItems.length,
      totalBytes: folderBytes,
      lastScannedAt: nowIso,
    });

    const savedItem = storage.getMediaPoolItem(itemId);
    enqueueEnrichment([savedItem], resolvedProjectRoot);

    const streamUrl = `/api/media-pool/stream/${itemId}`;
    const previewUrl =
      safeSubDir === 'media'
        ? `/project-media/${encodeURIComponent(pid)}/${encodeURIComponent(savedName)}`
        : streamUrl;

    return {
      item: savedItem,
      previewUrl,
      streamUrl,
      mediaType: kind,
      sizeBytes: stat.size,
      absPath: finalPath,
      fileName: savedName,
    };
  }

  function unmountFolder(folderId) {
    // Deletes only DB index rows — NEVER touches user files on disk
    return storage.deleteMediaPoolFolder(folderId);
  }

  function waitForEnrichmentIdle() {
    if (activeWorkers === 0 && pendingJobs.size === 0) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      idleWaiters.push(resolve);
    });
  }

  return {
    mountFolder,
    scanFolder,
    checkOnlineStatus,
    relinkFolder,
    streamMediaPoolItem,
    serveThumbnail,
    handleBinaryStreamUpload,
    unmountFolder,
    waitForEnrichmentIdle,
  };
}
