/**
 * OpenStudio — NAS Shared Storage, Cross-Platform Path Mapping,
 * 5-Tier Studio Directory Scaffold & Watch Folder / Proxy Transcode Queue
 * (`server/nasStorageService.mjs`)
 *
 * Zero third-party dependencies; pure Node 22 ESM.
 * Enables real film/TV crews on macOS, Windows, and Linux to share one NAS
 * without copying hundreds of GBs of raw camera plates or breaking NLE links.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { getFfmpegBin, getFfprobeBin } from './ffmpegBinary.mjs';

const execFileAsync = promisify(execFile);

export const NAS_CONFIG_FILENAME = '.openstudio_nas_config.json';

export const STUDIO_DIRECTORY_TIERS = Object.freeze([
  {
    id: 'skills',
    folder: '00_SKILLS',
    zh: '剧组共享 SKILL.md 库',
    en: 'Crew Shared SKILL.md Library',
    subdirs: ['roles', 'rhythms', 'dialects'],
  },
  {
    id: 'preprod',
    folder: '01_PREPROD',
    zh: '前期筹备（剧本 / 概念美术 / 选角）',
    en: 'Pre-Production (Scripts / Concept Art / Casting)',
    subdirs: ['Scripts', 'Concept_Art', 'Moodboards', 'Casting', 'Location_Scouting'],
  },
  {
    id: 'raw_plates',
    folder: '02_RAW_PLATES',
    zh: '实拍原片与绿幕素材（只读不拷贝）',
    en: 'Raw Camera Plates & Green-Screen (Zero-Copy)',
    subdirs: ['Camera_A', 'Camera_B', 'GreenScreen', 'Clean_Plates', 'Audio_Wild', 'LUTs'],
  },
  {
    id: 'proxies',
    folder: '03_PROXIES',
    zh: '轻量审片与剪辑代理文件（720p H.264）',
    en: 'Lightweight Editorial & Review Proxies (720p H.264)',
    subdirs: ['Editorial_720p', 'V2V_Trimmed_Plates'],
  },
  {
    id: 'ai_vfx',
    folder: '04_AI_VFX',
    zh: 'AI 混制与 VFX 合成版本库',
    en: 'AI-VFX Pulls, Takes & Approved Comps',
    subdirs: ['Pulls_In', 'AI_Takes', 'Approved_Comps'],
  },
  {
    id: 'deliverables',
    folder: '05_DELIVERABLES',
    zh: 'NLE 回批工程 / 审片 / AI 合规披露表',
    en: 'NLE Roundtrip / Dailies / AI Provenance Reports',
    subdirs: ['NLE_Roundtrip', 'Dailies_Review', 'Compliance_Reports'],
  },
]);

export function defaultNasConfig() {
  return {
    version: 1,
    pathMappings: [],
    watchFolders: [],
    proxyPreset: {
      height: 720,
      crf: 23,
      preset: 'veryfast',
      outputSubdir: '03_PROXIES/Editorial_720p',
    },
    updatedAt: new Date().toISOString(),
  };
}

function getNasConfigPath(workspacesBase) {
  return path.join(workspacesBase, NAS_CONFIG_FILENAME);
}

export function loadNasConfig(workspacesBase) {
  const filePath = getNasConfigPath(workspacesBase);
  const base = defaultNasConfig();
  if (!fs.existsSync(filePath)) return base;
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return {
      ...base,
      ...raw,
      pathMappings: Array.isArray(raw.pathMappings) ? raw.pathMappings : [],
      watchFolders: Array.isArray(raw.watchFolders) ? raw.watchFolders : [],
      proxyPreset: { ...base.proxyPreset, ...(raw.proxyPreset || {}) },
    };
  } catch {
    return base;
  }
}

export function saveNasConfig(workspacesBase, patch = {}) {
  fs.mkdirSync(workspacesBase, { recursive: true });
  const prev = loadNasConfig(workspacesBase);
  const next = {
    ...prev,
    ...patch,
    pathMappings: Array.isArray(patch.pathMappings)
      ? patch.pathMappings
          .filter((m) => m && (m.mac || m.win || m.linux))
          .map((m, idx) => ({
            id: String(m.id || `nas_map_${idx + 1}_${Date.now().toString(36)}`),
            label: String(m.label || `NAS Mount ${idx + 1}`).trim(),
            mac: normalizePrefix(m.mac, 'posix'),
            win: normalizePrefix(m.win, 'win'),
            linux: normalizePrefix(m.linux, 'posix'),
            enabled: m.enabled !== false,
          }))
      : prev.pathMappings,
    watchFolders: Array.isArray(patch.watchFolders)
      ? patch.watchFolders
          .filter((w) => w && String(w.path || '').trim())
          .map((w, idx) => ({
            id: String(w.id || `watch_${idx + 1}_${Date.now().toString(36)}`),
            label: String(w.label || path.basename(String(w.path || '').trim()) || 'Watch Folder').trim(),
            path: String(w.path || '').trim(),
            autoProxy: w.autoProxy !== false,
            enabled: w.enabled !== false,
            lastScannedAt: w.lastScannedAt || null,
            lastFileCount: Number(w.lastFileCount || 0),
          }))
      : prev.watchFolders,
    proxyPreset: {
      ...prev.proxyPreset,
      ...(patch.proxyPreset || {}),
    },
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(getNasConfigPath(workspacesBase), JSON.stringify(next, null, 2), 'utf8');
  return next;
}

function normalizePrefix(raw, style = 'posix') {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (style === 'win') {
    return s.replace(/\//g, '\\').replace(/\\+$/, '');
  }
  return s.replace(/\\/g, '/').replace(/\/+$/, '');
}

export function platformKeyFromNode(nodePlatform = process.platform) {
  if (nodePlatform === 'darwin') return 'mac';
  if (nodePlatform === 'win32') return 'win';
  return 'linux';
}

function stripFileUrl(rawPath) {
  const s = String(rawPath || '').trim();
  if (!s.startsWith('file://')) return { isFileUrl: false, fsPath: s };
  try {
    // Handle file:///Volumes/... and file:///Z:/... cleanly on any OS
    const decoded = decodeURIComponent(s.replace(/^file:\/\//i, ''));
    if (/^\/[A-Za-z]:\//.test(decoded)) {
      return { isFileUrl: true, fsPath: decoded.slice(1).replace(/\//g, '\\') };
    }
    return { isFileUrl: true, fsPath: decoded };
  } catch {
    return { isFileUrl: true, fsPath: s.replace(/^file:\/\//i, '') };
  }
}

function toFileUrlForPlatform(fsPath, targetKey) {
  if (targetKey === 'win') {
    const posix = fsPath.replace(/\\/g, '/');
    const encoded = posix
      .split('/')
      .map((seg, idx) => (idx === 0 && /^[A-Za-z]:$/.test(seg) ? seg : encodeURIComponent(seg)))
      .join('/');
    return `file:///${encoded.replace(/^\/+/, '')}`;
  }
  const encoded = fsPath.split('/').map((seg) => encodeURIComponent(seg)).join('/');
  return `file://${encoded.startsWith('/') ? '' : '/'}${encoded}`;
}

/**
 * Translates any NAS file path (POSIX, Windows drive/UNC, or file:// URI) into the
 * target platform's mount path using the configured cross-platform path mappings.
 *
 * Example:
 *   mac:   "/Volumes/ShowNAS/EP01"
 *   win:   "Z:\\ShowNAS\\EP01"
 *   linux: "/mnt/shownas/EP01"
 *
 *   translateNasPath("file:///Volumes/ShowNAS/EP01/02_RAW_PLATES/A001.mov", mappings, "win")
 *     -> { matched: true, translatedPath: "file:///Z:/ShowNAS/EP01/02_RAW_PLATES/A001.mov", fsPath: "Z:\\ShowNAS\\EP01\\02_RAW_PLATES\\A001.mov", ... }
 */
export function translateNasPath(rawPath, pathMappings = [], targetPlatform = process.platform) {
  const original = String(rawPath || '').trim();
  if (!original) {
    return { matched: false, original, translatedPath: '', fsPath: '', mappingId: null };
  }
  if (/^https?:\/\//i.test(original) || original.startsWith('/media/') || original.startsWith('/exports/')) {
    return { matched: false, original, translatedPath: original, fsPath: original, mappingId: null };
  }

  const targetKey = ['mac', 'win', 'linux'].includes(targetPlatform)
    ? targetPlatform
    : platformKeyFromNode(targetPlatform);

  const { isFileUrl, fsPath } = stripFileUrl(original);
  const slashInput = fsPath.replace(/\\/g, '/');
  const lowerSlashInput = slashInput.toLowerCase();

  for (const m of pathMappings || []) {
    if (!m || m.enabled === false) continue;
    const targetPrefix = targetKey === 'win' ? normalizePrefix(m.win, 'win') : normalizePrefix(m[targetKey], 'posix');
    if (!targetPrefix) continue;

    const candidates = [
      { key: 'mac', prefix: normalizePrefix(m.mac, 'posix'), caseInsensitive: true },
      { key: 'win', prefix: normalizePrefix(m.win, 'win').replace(/\\/g, '/'), caseInsensitive: true },
      { key: 'linux', prefix: normalizePrefix(m.linux, 'posix'), caseInsensitive: false },
    ].filter((c) => c.prefix);

    // Longest prefix first so more specific mounts win
    candidates.sort((a, b) => b.prefix.length - a.prefix.length);

    for (const c of candidates) {
      const matchedExact = c.caseInsensitive
        ? lowerSlashInput === c.prefix.toLowerCase() || lowerSlashInput.startsWith(`${c.prefix.toLowerCase()}/`)
        : slashInput === c.prefix || slashInput.startsWith(`${c.prefix}/`);

      if (!matchedExact) continue;

      const remainder = slashInput.slice(c.prefix.length).replace(/^\/+/, '');
      let mappedFsPath;
      if (targetKey === 'win') {
        const winRemainder = remainder.replace(/\//g, '\\');
        mappedFsPath = winRemainder ? `${targetPrefix}\\${winRemainder}` : targetPrefix;
      } else {
        mappedFsPath = remainder ? `${targetPrefix}/${remainder}` : targetPrefix;
      }

      const translatedPath = isFileUrl ? toFileUrlForPlatform(mappedFsPath, targetKey) : mappedFsPath;
      return {
        matched: true,
        original,
        sourcePlatform: c.key,
        targetPlatform: targetKey,
        mappingId: m.id || null,
        mappingLabel: m.label || '',
        fsPath: mappedFsPath,
        translatedPath,
      };
    }
  }

  return {
    matched: false,
    original,
    targetPlatform: targetKey,
    mappingId: null,
    fsPath,
    translatedPath: original,
  };
}

/**
 * Idempotently creates the 2026 5-tier (+ 00_SKILLS) studio production folder scaffold
 * at a user-selected local or NAS root directory. Never deletes or overwrites existing files.
 */
export function initStudioDirectoryTree(rootDir, { showName = '' } = {}) {
  const rawRoot = String(rootDir || '').trim();
  if (!rawRoot) throw new Error('Target NAS or local root directory is required');
  const baseDir = path.resolve(rawRoot);
  const safeShow = String(showName || '')
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/\s+/g, '_');
  const targetRoot = safeShow ? path.join(baseDir, safeShow) : baseDir;

  fs.mkdirSync(targetRoot, { recursive: true });
  const createdDirs = [];
  const existingDirs = [];

  for (const tier of STUDIO_DIRECTORY_TIERS) {
    const tierPath = path.join(targetRoot, tier.folder);
    if (!fs.existsSync(tierPath)) {
      fs.mkdirSync(tierPath, { recursive: true });
      createdDirs.push(tierPath);
    } else {
      existingDirs.push(tierPath);
    }
    for (const sub of tier.subdirs) {
      const subPath = path.join(tierPath, sub);
      if (!fs.existsSync(subPath)) {
        fs.mkdirSync(subPath, { recursive: true });
        createdDirs.push(subPath);
      } else {
        existingDirs.push(subPath);
      }
    }
  }

  // Write a non-intrusive README.md in root only if missing
  const readmePath = path.join(targetRoot, 'README_STUDIO_STRUCTURE.md');
  if (!fs.existsSync(readmePath)) {
    const lines = [
      `# ${safeShow || path.basename(targetRoot)} — OpenStudio Production NAS Tree`,
      '',
      'Standard zero-copy studio directory layout:',
      '',
      ...STUDIO_DIRECTORY_TIERS.map((t) => `- \`${t.folder}/\` — ${t.zh} (${t.en})`),
      '',
      'Generated by OpenStudio. All original plates remain untouched in `02_RAW_PLATES/`.',
    ];
    fs.writeFileSync(readmePath, lines.join('\n'), 'utf8');
  }

  return {
    rootPath: targetRoot,
    skillsDir: path.join(targetRoot, '00_SKILLS'),
    rawPlatesDir: path.join(targetRoot, '02_RAW_PLATES'),
    proxiesDir: path.join(targetRoot, '03_PROXIES'),
    aiVfxDir: path.join(targetRoot, '04_AI_VFX'),
    deliverablesDir: path.join(targetRoot, '05_DELIVERABLES'),
    createdCount: createdDirs.length,
    existingCount: existingDirs.length,
    tiers: STUDIO_DIRECTORY_TIERS.map((t) => ({
      ...t,
      absPath: path.join(targetRoot, t.folder),
    })),
  };
}

const VIDEO_EXTS = new Set(['.mp4', '.mov', '.mkv', '.mxf', '.webm', '.avi', '.m4v']);

/**
 * Probes a video/media file via bundled/system ffprobe to extract duration, fps, resolution,
 * codec, and embedded SMPTE start timecode.
 */
export async function probeMediaFile(absPath) {
  if (!absPath || !fs.existsSync(absPath)) {
    return { ok: false, error: 'File does not exist' };
  }
  const ffprobeBin = getFfprobeBin();
  try {
    const { stdout } = await execFileAsync(
      ffprobeBin,
      ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', absPath],
      { timeout: 15000 }
    );
    const info = JSON.parse(stdout || '{}');
    const streams = Array.isArray(info.streams) ? info.streams : [];
    const vStream = streams.find((s) => s.codec_type === 'video') || {};
    const fmt = info.format || {};
    const parseFps = (raw) => {
      const s = String(raw || '').trim();
      if (!s || s === '0/0') return 24;
      const parts = s.split('/');
      if (parts.length === 2) {
        const den = Number(parts[1]) || 1;
        return Number((Number(parts[0]) / den).toFixed(3));
      }
      return Number(s) || 24;
    };
    const timecode =
      vStream?.tags?.timecode ||
      fmt?.tags?.timecode ||
      streams.find((s) => s.codec_type === 'data' && s.tags?.timecode)?.tags?.timecode ||
      '';
    return {
      ok: true,
      durationSec: Number(Number(fmt.duration || vStream.duration || 0).toFixed(3)),
      width: Number(vStream.width || 0) || null,
      height: Number(vStream.height || 0) || null,
      fps: parseFps(vStream.r_frame_rate || vStream.avg_frame_rate),
      codec: vStream.codec_name || null,
      timecode: String(timecode || ''),
      sizeBytes: Number(fmt.size || fs.statSync(absPath).size || 0),
    };
  } catch (err) {
    const st = fs.statSync(absPath);
    return {
      ok: false,
      error: err?.message || 'ffprobe unavailable',
      sizeBytes: st.size,
      durationSec: null,
      fps: 24,
    };
  }
}

/**
 * Generates a lightweight 720p H.264 editorial/review proxy clip without touching the master plate.
 */
export async function generateProxyClip({
  sourcePath,
  outputDir,
  height = 720,
  crf = 23,
  preset = 'veryfast',
} = {}) {
  const absSrc = path.resolve(String(sourcePath || ''));
  if (!fs.existsSync(absSrc)) {
    throw new Error(`Source clip not found: ${absSrc}`);
  }
  const destDir = path.resolve(String(outputDir || path.join(path.dirname(absSrc), 'proxies')));
  fs.mkdirSync(destDir, { recursive: true });

  const baseName = path.basename(absSrc, path.extname(absSrc)).replace(/[^a-zA-Z0-9._-]/g, '_');
  const hash = crypto.createHash('sha1').update(absSrc).digest('hex').slice(0, 6);
  const proxyName = `${baseName}_${hash}_proxy_${height}p.mp4`;
  const proxyPath = path.join(destDir, proxyName);

  // Skip transcode if an up-to-date proxy already exists
  if (fs.existsSync(proxyPath)) {
    const srcStat = fs.statSync(absSrc);
    const pxStat = fs.statSync(proxyPath);
    if (pxStat.size > 0 && pxStat.mtimeMs >= srcStat.mtimeMs) {
      return { ok: true, skipped: true, sourcePath: absSrc, proxyPath, sizeBytes: pxStat.size };
    }
  }

  const ffmpegBin = getFfmpegBin();
  const scaleFilter = `scale=-2:'min(${Number(height) || 720},ih)'`;
  const args = [
    '-y',
    '-i',
    absSrc,
    '-vf',
    scaleFilter,
    '-c:v',
    'libx264',
    '-preset',
    String(preset || 'veryfast'),
    '-crf',
    String(Number(crf) || 23),
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-movflags',
    '+faststart',
    proxyPath,
  ];
  await execFileAsync(ffmpegBin, args, { timeout: 180000 });
  if (!fs.existsSync(proxyPath)) {
    throw new Error('FFmpeg completed without producing proxy output');
  }
  const pxStat = fs.statSync(proxyPath);
  return { ok: true, skipped: false, sourcePath: absSrc, proxyPath, sizeBytes: pxStat.size };
}

/**
 * Scans a Watch Folder (e.g. NAS 02_RAW_PLATES/) recursively for camera video plates,
 * optionally probing metadata and queueing/generating lightweight proxies.
 */
export async function scanWatchFolder({
  folderPath,
  proxyOutputDir,
  generateProxies = false,
  maxFiles = 200,
  probeMetadata = true,
  proxyPreset = {},
} = {}) {
  const root = path.resolve(String(folderPath || ''));
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    throw new Error(`Watch folder does not exist: ${root}`);
  }

  const found = [];
  const walk = (dir, depth = 0) => {
    if (depth > 5 || found.length >= maxFiles) return;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (found.length >= maxFiles) break;
      if (ent.name.startsWith('.') || ent.name === 'node_modules') continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full, depth + 1);
      } else if (ent.isFile()) {
        const ext = path.extname(ent.name).toLowerCase();
        if (VIDEO_EXTS.has(ext)) {
          const st = fs.statSync(full);
          found.push({
            name: ent.name,
            absPath: full,
            relPath: path.relative(root, full).replace(/\\/g, '/'),
            ext,
            sizeBytes: st.size,
            mtimeMs: st.mtimeMs,
          });
        }
      }
    }
  };
  walk(root, 0);

  const items = [];
  let proxiesCreated = 0;
  let proxiesSkipped = 0;

  for (const f of found) {
    const meta = probeMetadata ? await probeMediaFile(f.absPath) : null;
    let proxyResult = null;
    if (generateProxies && proxyOutputDir) {
      try {
        proxyResult = await generateProxyClip({
          sourcePath: f.absPath,
          outputDir: proxyOutputDir,
          height: proxyPreset.height || 720,
          crf: proxyPreset.crf || 23,
          preset: proxyPreset.preset || 'veryfast',
        });
        if (proxyResult.skipped) proxiesSkipped += 1;
        else proxiesCreated += 1;
      } catch (err) {
        proxyResult = { ok: false, error: err?.message || 'Proxy failed' };
      }
    }
    items.push({
      ...f,
      durationSec: meta?.durationSec ?? null,
      width: meta?.width ?? null,
      height: meta?.height ?? null,
      fps: meta?.fps ?? 24,
      codec: meta?.codec ?? null,
      timecode: meta?.timecode || '',
      proxyPath: proxyResult?.ok ? proxyResult.proxyPath : null,
      proxyStatus: proxyResult ? (proxyResult.ok ? (proxyResult.skipped ? 'cached' : 'created') : 'error') : 'not_requested',
      proxyError: proxyResult && !proxyResult.ok ? proxyResult.error : undefined,
    });
  }

  return {
    folderPath: root,
    scannedAt: new Date().toISOString(),
    totalVideos: items.length,
    proxiesCreated,
    proxiesSkipped,
    items,
  };
}
