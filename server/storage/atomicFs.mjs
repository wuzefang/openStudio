/**
 * Auteur — L1 Atomic Transparent Filesystem (`server/storage/atomicFs.mjs`)
 *
 * Zero third-party npm dependencies; pure Node 22 ESM.
 * Provides crash-safe atomic file writes with Windows AV/indexer backoff retries,
 * cross-process directory-based mutual exclusion locks, deterministic structural
 * canvas revision hashing, and fine-grained + backward-compatible project flushing.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const RETRYABLE_FS_CODES = new Set(['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY']);

const TRANSIENT_NODE_KEYS = new Set([
  'status',
  'progress',
  'selected',
  'dragging',
  'resizing',
  'measured',
  'isRunning',
  'running',
  'loading',
  'jobId',
  'activeJobId',
  'error',
  'lastError',
  'latencyMs',
  'etaSec',
  'updatedAt',
  'runtime',
  '_transient',
]);

const TRANSIENT_NODE_DATA_KEYS = new Set([
  'status',
  'progress',
  'isRunning',
  'running',
  'loading',
  'jobId',
  'activeJobId',
  'error',
  'lastError',
  'latencyMs',
  'etaSec',
  'updatedAt',
  'transient',
  '_transient',
]);

const SLEEP_BUFFER = new Int32Array(new SharedArrayBuffer(4));

function sleepSync(ms) {
  const duration = Math.max(1, Math.min(30000, Math.floor(Number(ms) || 1)));
  try {
    Atomics.wait(SLEEP_BUFFER, 0, 0, duration);
  } catch {
    const end = Date.now() + duration;
    while (Date.now() < end) {
      // Fallback busy wait if Atomics.wait is unavailable in host context
    }
  }
}

function sanitizeSegment(raw, fallback = 'item') {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/^\.+/, '')
    .slice(0, 96);
  return cleaned || fallback;
}

/**
 * Rename `src` to `dest` with bounded exponential backoff retries for Windows
 * transient lock errors (`EPERM`, `EBUSY`, `EACCES`, `ENOTEMPTY`).
 */
export function renameWithRetry(src, dest, maxRetries = 8) {
  const attempts = Math.max(1, Math.floor(Number(maxRetries) || 8));
  let lastError = null;

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      fs.renameSync(src, dest);
      return dest;
    } catch (err) {
      lastError = err;
      const code = err?.code || '';
      if (!RETRYABLE_FS_CODES.has(code) || attempt === attempts - 1) {
        throw err;
      }
      // Exponential backoff with jitter: ~15ms, 30ms, 60ms, 120ms, ... capped at 400ms
      const baseDelay = Math.min(400, 15 * (2 ** attempt));
      const jitter = Math.floor(Math.random() * 12);
      sleepSync(baseDelay + jitter);
    }
  }

  throw lastError || new Error(`Failed to rename ${src} -> ${dest}`);
}

/**
 * Atomically write UTF-8 text to `filePath`:
 *   1. Ensure parent directory exists.
 *   2. Write to `${filePath}.tmp-${randomUUID()}` and fsync file descriptor.
 *   3. Atomically replace `filePath` via `renameWithRetry`.
 *   4. Always clean up leftover `.tmp-*` file on failure.
 */
export function writeTextAtomic(filePath, content) {
  const resolved = path.resolve(filePath);
  const parentDir = path.dirname(resolved);
  fs.mkdirSync(parentDir, { recursive: true });

  const tmpPath = `${resolved}.tmp-${crypto.randomUUID()}`;
  const text = content === undefined || content === null ? '' : String(content);
  let fd = null;

  try {
    fd = fs.openSync(tmpPath, 'w', 0o666);
    fs.writeFileSync(fd, text, 'utf8');
    try {
      fs.fsyncSync(fd);
    } catch {
      // Some virtual filesystems / network shares reject fsync; ignore non-fatal sync error
    }
    fs.closeSync(fd);
    fd = null;

    renameWithRetry(tmpPath, resolved);
    return resolved;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore close error
      }
    }
    try {
      if (fs.existsSync(tmpPath)) {
        fs.unlinkSync(tmpPath);
      }
    } catch {
      // ignore temp cleanup error
    }
  }
}

/**
 * Atomically write pretty-printed JSON to `filePath`.
 */
export function writeJsonAtomic(filePath, data, space = 2) {
  const serialized = JSON.stringify(data, null, space);
  return writeTextAtomic(filePath, serialized);
}

/**
 * Cross-process mutual exclusion lock backed by atomic `fs.mkdirSync(lockDir)`.
 * Automatically clears stale locks older than `staleMs` and retries with backoff
 * until `timeoutMs`. Supports both synchronous and async `fn` callbacks safely.
 */
export function withFileLock(lockTargetPath, fn, options = {}) {
  if (typeof fn !== 'function') {
    throw new TypeError('withFileLock requires a callback function');
  }
  const timeoutMs = Math.max(100, Number(options?.timeoutMs) || 6000);
  const staleMs = Math.max(500, Number(options?.staleMs) || 15000);

  const resolvedTarget = path.resolve(lockTargetPath);
  const lockDir = resolvedTarget.endsWith('.lock') ? resolvedTarget : `${resolvedTarget}.lock`;
  const ownerFile = path.join(lockDir, 'owner.json');
  fs.mkdirSync(path.dirname(lockDir), { recursive: true });

  const deadline = Date.now() + timeoutMs;
  let acquired = false;
  let retryCount = 0;

  while (!acquired) {
    try {
      fs.mkdirSync(lockDir);
      acquired = true;
      try {
        fs.writeFileSync(
          ownerFile,
          JSON.stringify({ pid: process.pid, acquiredAt: new Date().toISOString() }),
          'utf8'
        );
      } catch {
        // owner metadata is advisory only
      }
    } catch (err) {
      if (err?.code !== 'EEXIST') {
        throw err;
      }

      // Check for stale lock
      try {
        const stat = fs.statSync(lockDir);
        const ageMs = Date.now() - stat.mtimeMs;
        if (ageMs >= staleMs) {
          fs.rmSync(lockDir, { recursive: true, force: true });
          continue;
        }
      } catch (statErr) {
        if (statErr?.code === 'ENOENT') {
          continue;
        }
      }

      if (Date.now() >= deadline) {
        const timeoutErr = new Error(`Timed out acquiring file lock (${timeoutMs}ms): ${lockDir}`);
        timeoutErr.code = 'ELOCKTIMEOUT';
        throw timeoutErr;
      }

      retryCount += 1;
      const delay = Math.min(80, 8 + retryCount * 6) + Math.floor(Math.random() * 8);
      sleepSync(delay);
    }
  }

  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    try {
      fs.rmSync(lockDir, { recursive: true, force: true });
    } catch {
      // best-effort release
    }
  };

  try {
    const result = fn();
    if (result && typeof result.then === 'function') {
      return Promise.resolve(result).finally(release);
    }
    release();
    return result;
  } catch (err) {
    release();
    throw err;
  }
}

function canonicalizeValue(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  const sorted = {};
  for (const key of Object.keys(value).sort()) {
    const v = value[key];
    if (v === undefined) continue;
    sorted[key] = canonicalizeValue(v);
  }
  return sorted;
}

function normalizeNodeForHash(node) {
  if (!node || typeof node !== 'object') return null;
  const cleaned = {};
  for (const key of Object.keys(node).sort()) {
    if (TRANSIENT_NODE_KEYS.has(key)) continue;
    const val = node[key];
    if (val === undefined) continue;
    if (key === 'data' && val && typeof val === 'object' && !Array.isArray(val)) {
      const cleanedData = {};
      for (const dk of Object.keys(val).sort()) {
        if (TRANSIENT_NODE_DATA_KEYS.has(dk)) continue;
        if (val[dk] === undefined) continue;
        cleanedData[dk] = canonicalizeValue(val[dk]);
      }
      cleaned.data = cleanedData;
    } else {
      cleaned[key] = canonicalizeValue(val);
    }
  }
  return cleaned;
}

function normalizeEdgeForHash(edge) {
  if (!edge || typeof edge !== 'object') return null;
  const cleaned = {};
  for (const key of Object.keys(edge).sort()) {
    if (key === 'selected' || key === 'animated' || key === 'updatedAt') continue;
    if (edge[key] === undefined) continue;
    cleaned[key] = canonicalizeValue(edge[key]);
  }
  return cleaned;
}

/**
 * Compute deterministic 64-character SHA-256 structural revision hash over
 * normalized `nodes` (stripping transient runtime fields like `status`/`progress`),
 * `edges`, and `consistencyLock`.
 */
export function computeStructuralRevision(canvasOrEp) {
  const src = canvasOrEp && typeof canvasOrEp === 'object' ? canvasOrEp : {};
  const rawNodes = Array.isArray(src.nodes)
    ? src.nodes
    : Array.isArray(src.canvasNodes)
      ? src.canvasNodes
      : [];
  const rawEdges = Array.isArray(src.edges)
    ? src.edges
    : Array.isArray(src.canvasEdges)
      ? src.canvasEdges
      : [];

  const nodes = rawNodes
    .map(normalizeNodeForHash)
    .filter(Boolean)
    .sort((a, b) => String(a.id || '').localeCompare(String(b.id || '')));

  const edges = rawEdges
    .map(normalizeEdgeForHash)
    .filter(Boolean)
    .sort((a, b) => {
      const ka = `${a.id || ''}|${a.source || ''}|${a.sourceHandle || ''}|${a.target || ''}|${a.targetHandle || ''}`;
      const kb = `${b.id || ''}|${b.source || ''}|${b.sourceHandle || ''}|${b.target || ''}|${b.targetHandle || ''}`;
      return ka.localeCompare(kb);
    });

  const consistencyLock = src.consistencyLock ? canonicalizeValue(src.consistencyLock) : null;
  const canonicalPayload = JSON.stringify({ nodes, edges, consistencyLock });
  return crypto.createHash('sha256').update(canonicalPayload, 'utf8').digest('hex');
}

/**
 * Create the full transparent local project directory hierarchy.
 */
export function ensureProjectDirs(dir) {
  const root = path.resolve(dir);
  const subdirs = [
    '',
    'media',
    path.join('assets', 'characters'),
    path.join('assets', 'images'),
    path.join('assets', 'videos'),
    path.join('assets', 'audio'),
    path.join('assets', '3d'),
    path.join('assets', 'files'),
    'episodes',
    'skills',
    'exports',
    'receipts',
    path.join('.cache', 'thumbs'),
  ];
  for (const rel of subdirs) {
    fs.mkdirSync(rel ? path.join(root, rel) : root, { recursive: true });
  }
  return root;
}

const SHARDED_EPISODE_THRESHOLD = 10;

function buildEpisodeSummaryStub(ep, epFolder) {
  return {
    id: ep.id,
    code: ep.code || epFolder,
    title: ep.title || epFolder,
    arc: ep.arc || '',
    productionTier: ep.productionTier || 'batch_scale',
    reviewStatus: ep.reviewStatus || 'draft',
    estimatedCostUsd: Number(ep.estimatedCostUsd || 0),
    primaryLocation: ep.primaryLocation || '',
    logline: ep.logline || '',
    subtitleStyle: ep.subtitleStyle || 'cinema',
    colorGrade: ep.colorGrade || '',
    scriptContentHash: ep.scriptContentHash || '',
    scenesUpdatedAt: ep.scenesUpdatedAt || '',
    updatedAt: ep.updatedAt || '',
    sceneCount: Array.isArray(ep.scenes) ? ep.scenes.length : Array.isArray(ep.breakdown) ? ep.breakdown.length : 0,
    shotCount: Array.isArray(ep.shots) ? ep.shots.length : 0,
    nodeCount: Array.isArray(ep.canvasNodes) ? ep.canvasNodes.length : 0,
    _sharded: true,
    _folder: epFolder,
  };
}

/**
 * Hydrate a project from disk, transparently reconstructing sharded multi-episode
 * projects (100+ episodes) from per-episode folders `episodes/<EPxx>/`.
 */
export function loadProjectStateAtomic(dir) {
  const root = path.resolve(dir);
  const wsPath = path.join(root, 'workspace.json');
  if (!fs.existsSync(wsPath)) return null;
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(wsPath, 'utf8'));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;

  if (Array.isArray(parsed.episodes)) {
    parsed.episodes = parsed.episodes.map((ep) => {
      if (!ep || !ep._sharded) return ep;
      const folder = sanitizeSegment(ep._folder || ep.code || ep.id, 'EP01');
      const epDir = path.join(root, 'episodes', folder);
      const readJson = (file, fallback) => {
        const p = path.join(epDir, file);
        if (!fs.existsSync(p)) return fallback;
        try {
          return JSON.parse(fs.readFileSync(p, 'utf8'));
        } catch {
          return fallback;
        }
      };
      const meta = readJson('meta.json', {});
      const canvas = readJson('canvas.json', {});
      const scenes = readJson('scenes.json', []);
      const breakdown = readJson('breakdown.json', []);
      const shots = readJson('shots.json', []);
      const audioClips = readJson('timeline.json', []);
      const scriptMd = fs.existsSync(path.join(epDir, 'script.md'))
        ? fs.readFileSync(path.join(epDir, 'script.md'), 'utf8')
        : '';

      const hydrated = {
        ...ep,
        ...meta,
        scriptMd,
        scenes: Array.isArray(scenes) ? scenes : [],
        breakdown: Array.isArray(breakdown) ? breakdown : [],
        shots: Array.isArray(shots) ? shots : [],
        canvasNodes: Array.isArray(canvas?.nodes) ? canvas.nodes : [],
        canvasEdges: Array.isArray(canvas?.edges) ? canvas.edges : [],
        consistencyLock: canvas?.consistencyLock || meta.consistencyLock || null,
        audioClips: Array.isArray(audioClips) ? audioClips : [],
      };
      delete hydrated._sharded;
      delete hydrated._folder;
      return hydrated;
    });
  }

  return parsed;
}

/**
 * Atomically flush a workspace state into fine-grained transparent files plus
 * sharded-or-monolithic `workspace.json` (zero raw `writeFileSync` on target files).
 *
 * When a project has >10 episodes (or `sharded: true`), only dirty episodes are
 * written to `episodes/<EPxx>/` and `workspace.json` stays a slim manifest instead
 * of re-serializing 20MB+ of every episode on each edit.
 */
export function flushProjectAtomic(dir, state, { dirtyEpisodeIds, forceFullMonolith = false } = {}) {
  const root = ensureProjectDirs(dir);
  const target = state && typeof state === 'object' ? state : {};
  const nowIso = new Date().toISOString();
  if (target.project && typeof target.project === 'object') {
    target.project.updatedAt = target.project.updatedAt || nowIso;
  }

  const filesWritten = [];
  const flushedEpisodeIds = [];
  const episodes = Array.isArray(target.episodes) ? target.episodes : [];
  const useShardedManifest = !forceFullMonolith && episodes.length > SHARDED_EPISODE_THRESHOLD;

  const projectManifest = {
    schemaVersion: useShardedManifest ? 3 : 2,
    storageMode: useShardedManifest ? 'sharded' : 'monolith',
    ...(target.project || {}),
    revision: Number(target.revision || 1),
    canUndo: Boolean(target.canUndo),
    canRedo: Boolean(target.canRedo),
    episodeCount: episodes.length,
    assetCount: Array.isArray(target.assets) ? target.assets.length : 0,
    updatedAt: target.project?.updatedAt || nowIso,
  };

  filesWritten.push(writeJsonAtomic(path.join(root, 'project.json'), projectManifest));
  filesWritten.push(writeJsonAtomic(path.join(root, 'bible.json'), target.bible || {}));
  filesWritten.push(writeJsonAtomic(path.join(root, 'plugins.json'), target.plugins || []));
  filesWritten.push(writeJsonAtomic(path.join(root, 'assets', 'index.json'), target.assets || []));
  filesWritten.push(writeTextAtomic(path.join(root, 'memory.md'), target.memoryMd || ''));

  for (const skill of target.skills || []) {
    if (!skill || typeof skill !== 'object') continue;
    const safeSkillId = sanitizeSegment(skill.id || skill.name, 'skill');
    filesWritten.push(
      writeTextAtomic(path.join(root, 'skills', `${safeSkillId}.md`), skill.content || '')
    );
  }

  const activeEpId = target.project?.activeEpisodeId;
  const dirtySet =
    dirtyEpisodeIds instanceof Set
      ? dirtyEpisodeIds
      : Array.isArray(dirtyEpisodeIds) && dirtyEpisodeIds.length > 0
        ? new Set(dirtyEpisodeIds)
        : null;

  for (const ep of episodes) {
    if (!ep || typeof ep !== 'object') continue;
    const epFolder = sanitizeSegment(ep.code || ep.id, 'EP01');
    const epDir = path.join(root, 'episodes', epFolder);
    const existsOnDisk = fs.existsSync(path.join(epDir, 'meta.json'));
    const isActive = ep.id === activeEpId;
    const hasContent =
      (Array.isArray(ep.shots) && ep.shots.length > 0) ||
      (Array.isArray(ep.canvasNodes) && ep.canvasNodes.length > 0) ||
      (Array.isArray(ep.scenes) && ep.scenes.length > 0) ||
      Boolean(ep.scriptMd);

    const shouldFlush = dirtySet
      ? isActive || dirtySet.has(ep.id) || dirtySet.has(ep.code) || (useShardedManifest && !existsOnDisk)
      : isActive || hasContent || (useShardedManifest && !existsOnDisk);

    if (!shouldFlush) continue;

    fs.mkdirSync(epDir, { recursive: true });

    const structuralRevision = computeStructuralRevision(ep);
    const epMeta = {
      id: ep.id,
      code: ep.code || epFolder,
      title: ep.title || epFolder,
      arc: ep.arc || '',
      productionTier: ep.productionTier || 'batch_scale',
      reviewStatus: ep.reviewStatus || 'draft',
      estimatedCostUsd: Number(ep.estimatedCostUsd || 0),
      primaryLocation: ep.primaryLocation || '',
      logline: ep.logline || '',
      subtitleStyle: ep.subtitleStyle || 'cinema',
      colorGrade: ep.colorGrade || '',
      scriptContentHash: ep.scriptContentHash || '',
      scenesUpdatedAt: ep.scenesUpdatedAt || '',
      storyboardAudit: ep.storyboardAudit || null,
      reviewAnnotations: ep.reviewAnnotations || [],
      reviewDiffs: ep.reviewDiffs || [],
      draftAnimaticUrl: ep.draftAnimaticUrl || null,
      updatedAt: ep.updatedAt || nowIso,
    };

    filesWritten.push(writeJsonAtomic(path.join(epDir, 'meta.json'), epMeta));
    filesWritten.push(writeTextAtomic(path.join(epDir, 'script.md'), ep.scriptMd || ''));
    filesWritten.push(writeJsonAtomic(path.join(epDir, 'scenes.json'), ep.scenes || []));
    filesWritten.push(writeJsonAtomic(path.join(epDir, 'breakdown.json'), ep.breakdown || []));
    filesWritten.push(writeJsonAtomic(path.join(epDir, 'shots.json'), ep.shots || []));
    filesWritten.push(
      writeJsonAtomic(path.join(epDir, 'canvas.json'), {
        nodes: ep.canvasNodes || [],
        edges: ep.canvasEdges || [],
        consistencyLock: ep.consistencyLock || null,
        structuralRevision,
      })
    );
    filesWritten.push(writeJsonAtomic(path.join(epDir, 'timeline.json'), ep.audioClips || []));
    flushedEpisodeIds.push(ep.id || epFolder);
  }

  // Sharded manifest for >10 episodes (keeps workspace.json tiny); full monolith for small projects
  const workspacePayload = useShardedManifest
    ? {
        ...target,
        schemaVersion: 3,
        storageMode: 'sharded',
        episodes: episodes.map((ep) =>
          buildEpisodeSummaryStub(ep, sanitizeSegment(ep?.code || ep?.id, 'EP01'))
        ),
      }
    : target;

  filesWritten.push(writeJsonAtomic(path.join(root, 'workspace.json'), workspacePayload));

  return {
    dir: root,
    storageMode: useShardedManifest ? 'sharded' : 'monolith',
    filesWrittenCount: filesWritten.length,
    flushedEpisodeIds,
    updatedAt: target.project?.updatedAt || nowIso,
  };
}
