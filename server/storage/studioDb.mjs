/**
 * Auteur — L2 Embedded SQLite WAL Studio Database & StorageAdapter (`server/storage/studioDb.mjs`)
 *
 * Zero third-party npm dependencies; pure Node 22 ESM using built-in `node:sqlite` (`DatabaseSync`).
 * Implements the clean `StorageAdapter` contract so future cloud sync adapters
 * (e.g. `CloudPostgresSyncAdapter`) can swap in behind the exact same API surface.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { ensureProjectDirs, flushProjectAtomic, loadProjectStateAtomic } from './atomicFs.mjs';
import { getVaultBackendName } from './secretVault.mjs';

const MAX_HISTORY_PER_STACK = 25;

export const STORAGE_ADAPTER_METHODS = Object.freeze([
  'init',
  'close',
  'indexProjectFromState',
  'rebuildIndexFromDisk',
  'listIndexedProjects',
  'getProjectRootDir',
  'linkExternalFolder',
  'removeProjectRecord',
  'pushUndoSnapshot',
  'popUndoSnapshot',
  'popRedoSnapshot',
  'getHistoryCounts',
  'searchGlobalAssets',
  'recordCost',
  'getCostSummary',
  'recordAudit',
  'listAuditLog',
  'recordApproval',
  'resolveApprovalLog',
  'getStorageStatus',
  'listMediaPoolFolders',
  'getMediaPoolFolder',
  'upsertMediaPoolFolder',
  'deleteMediaPoolFolder',
  'listMediaPoolItems',
  'getMediaPoolItem',
  'upsertMediaPoolItems',
  'deleteMissingMediaPoolItems',
  'markMediaPoolFolderOffline',
  'relinkMediaPoolFolderDb',
]);

function safeJsonParse(raw, fallback = null) {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function roundUsd(value) {
  const n = Number(value || 0);
  if (!Number.isFinite(n)) return 0;
  return Number(n.toFixed(4));
}

function slugifyProjectId(raw, fallback = 'project') {
  const base = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  return base || fallback;
}

function resolveProjectCoverUrl(projectId, rootDir, wsState) {
  const rawCover = String(wsState?.project?.coverUrl || '').trim();
  if (/^https?:\/\//i.test(rawCover) || rawCover.startsWith('data:') || rawCover.startsWith('/project-media/')) {
    return rawCover;
  }
  const mediaDir = path.join(rootDir, 'media');
  const candidate = rawCover ? path.basename(rawCover) : 'cover.svg';
  if (candidate && fs.existsSync(path.join(mediaDir, candidate))) {
    return `/project-media/${projectId}/${candidate}`;
  }
  if (fs.existsSync(path.join(mediaDir, 'cover.svg'))) {
    return `/project-media/${projectId}/cover.svg`;
  }
  if (fs.existsSync(path.join(mediaDir, 'shot_01.svg'))) {
    return `/project-media/${projectId}/shot_01.svg`;
  }
  return rawCover;
}

function resolveAssetPreviewUrl(projectId, rawPreviewUrl) {
  const raw = String(rawPreviewUrl || '').trim();
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw) || raw.startsWith('data:') || raw.startsWith('/project-media/')) {
    return raw;
  }
  if (raw.startsWith('/media/')) {
    return `/project-media/${projectId}/${path.basename(raw)}`;
  }
  return raw;
}

function computeWorkspaceStats(wsState) {
  const episodes = Array.isArray(wsState?.episodes) ? wsState.episodes : [];
  const episodeCount = episodes.length;
  let shotCount = 0;
  let nodeCount = 0;
  for (const ep of episodes) {
    if (!ep || typeof ep !== 'object') continue;
    if (Array.isArray(ep.shots)) shotCount += ep.shots.length;
    if (Array.isArray(ep.canvasNodes)) nodeCount += ep.canvasNodes.length;
    else if (Array.isArray(ep.nodes)) nodeCount += ep.nodes.length;
  }
  return { episodeCount, shotCount, nodeCount };
}

function loadWorkspaceStateFromDir(dir) {
  const loaded = loadProjectStateAtomic(dir);
  if (loaded && typeof loaded === 'object') {
    return loaded;
  }

  const projectPath = path.join(dir, 'project.json');
  if (!fs.existsSync(projectPath)) return null;

  const project = safeJsonParse(fs.readFileSync(projectPath, 'utf8'), null);
  if (!project || typeof project !== 'object') return null;

  const assets = safeJsonParse(
    fs.existsSync(path.join(dir, 'assets', 'index.json'))
      ? fs.readFileSync(path.join(dir, 'assets', 'index.json'), 'utf8')
      : '[]',
    []
  );
  const bible = safeJsonParse(
    fs.existsSync(path.join(dir, 'bible.json'))
      ? fs.readFileSync(path.join(dir, 'bible.json'), 'utf8')
      : '{}',
    {}
  );
  const plugins = safeJsonParse(
    fs.existsSync(path.join(dir, 'plugins.json'))
      ? fs.readFileSync(path.join(dir, 'plugins.json'), 'utf8')
      : '[]',
    []
  );
  const memoryMd = fs.existsSync(path.join(dir, 'memory.md'))
    ? fs.readFileSync(path.join(dir, 'memory.md'), 'utf8')
    : '';

  const episodes = [];
  const episodesDir = path.join(dir, 'episodes');
  if (fs.existsSync(episodesDir)) {
    for (const ent of fs.readdirSync(episodesDir, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      const epDir = path.join(episodesDir, ent.name);
      const canvas = safeJsonParse(
        fs.existsSync(path.join(epDir, 'canvas.json'))
          ? fs.readFileSync(path.join(epDir, 'canvas.json'), 'utf8')
          : '{}',
        {}
      );
      const shots = safeJsonParse(
        fs.existsSync(path.join(epDir, 'shots.json'))
          ? fs.readFileSync(path.join(epDir, 'shots.json'), 'utf8')
          : '[]',
        []
      );
      const breakdown = safeJsonParse(
        fs.existsSync(path.join(epDir, 'breakdown.json'))
          ? fs.readFileSync(path.join(epDir, 'breakdown.json'), 'utf8')
          : '[]',
        []
      );
      const audioClips = safeJsonParse(
        fs.existsSync(path.join(epDir, 'timeline.json'))
          ? fs.readFileSync(path.join(epDir, 'timeline.json'), 'utf8')
          : '[]',
        []
      );
      const scriptMd = fs.existsSync(path.join(epDir, 'script.md'))
        ? fs.readFileSync(path.join(epDir, 'script.md'), 'utf8')
        : '';

      episodes.push({
        id: ent.name.toLowerCase(),
        code: ent.name,
        title: ent.name,
        scriptMd,
        breakdown,
        shots,
        canvasNodes: Array.isArray(canvas?.nodes) ? canvas.nodes : [],
        canvasEdges: Array.isArray(canvas?.edges) ? canvas.edges : [],
        consistencyLock: canvas?.consistencyLock || null,
        audioClips,
      });
    }
  }

  return {
    project: {
      id: project.id || path.basename(dir),
      title: project.title || path.basename(dir),
      workspaceDir: dir,
      ...project,
    },
    bible,
    plugins,
    assets: Array.isArray(assets) ? assets : [],
    episodes,
    skills: [],
    memoryMd,
    revision: Number(project.revision || 1),
  };
}

function buildFallbackBlankWorkspace(dir, { id, title, workspaceLens = 'free_canvas' }) {
  const nowIso = new Date().toISOString();
  return {
    project: {
      id,
      projectId: id,
      title: title || path.basename(dir) || '未命名项目',
      subtitle: '',
      aspectRatio: '16:9',
      formatType: workspaceLens,
      workspaceLens,
      tier: '量产精品档',
      genre: '',
      styleBible: '',
      mode: 'copilot',
      activeAgentConnector: 'agy',
      activeEpisodeId: 'ep_01',
      workspaceDir: dir,
      coverUrl: '',
      updatedAt: nowIso,
    },
    bible: {
      logline: '',
      relationships: [],
      beats: [],
    },
    episodes: [
      {
        id: 'ep_01',
        code: 'EP01',
        title: '画布 01',
        scriptMd: '',
        breakdown: [],
        shots: [],
        canvasNodes: [],
        canvasEdges: [],
        audioClips: [],
        consistencyLock: {
          locked: false,
          characterIds: [],
          sceneIds: [],
          stylePrompt: '',
        },
      },
    ],
    assets: [],
    skills: [],
    memoryMd: '',
    plugins: [],
    jobs: [],
    messages: [],
    revision: 1,
    pendingApprovals: [],
    canUndo: false,
    canRedo: false,
    adaptations: [],
  };
}

function mapProjectRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    rootDir: row.root_dir,
    workspaceDir: row.root_dir,
    isLinked: Boolean(row.is_linked),
    title: row.title || row.id,
    workspaceLens: row.workspace_lens || 'short_drama',
    aspectRatio: row.aspect_ratio || '9:16',
    formatType: row.format_type || 'short_drama',
    tier: row.tier || '量产精品档',
    genre: row.genre || '',
    episodeCount: Number(row.episode_count || 0),
    shotCount: Number(row.shot_count || 0),
    nodeCount: Number(row.node_count || 0),
    coverUrl: row.cover_url || '',
    updatedAt: row.updated_at || '',
    indexedAt: row.indexed_at || '',
  };
}

function mapAssetRow(row) {
  return {
    uid: row.uid,
    projectId: row.project_id,
    projectTitle: row.project_title || row.project_id,
    assetId: row.asset_id,
    name: row.name || '',
    kind: row.kind || 'character',
    role: row.role || '',
    visualAnchor: row.visual_anchor || '',
    previewUrl: row.preview_url || '',
    ownership: row.ownership || 'agent_draft',
    updatedAt: row.updated_at || '',
  };
}

function mapAuditRow(row) {
  return {
    id: Number(row.id),
    projectId: row.project_id || '',
    actor: row.actor || 'system',
    toolName: row.tool_name || '',
    summary: row.summary || '',
    status: row.status || 'ok',
    revision: row.revision === null || row.revision === undefined ? 0 : Number(row.revision),
    touchedNodeIds: safeJsonParse(row.touched_node_ids_json, []),
    createdAt: row.created_at || '',
  };
}

function mapMediaPoolFolderRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    projectId: row.project_id,
    label: row.label,
    rootPath: row.root_path,
    online: Boolean(row.online),
    fileCount: Number(row.file_count || 0),
    totalBytes: Number(row.total_bytes || 0),
    lastScannedAt: row.last_scanned_at || null,
    createdAt: row.created_at || '',
  };
}

function mapMediaPoolItemRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    projectId: row.project_id,
    folderId: row.folder_id,
    relPath: row.rel_path,
    absPath: row.abs_path,
    name: row.name,
    ext: row.ext,
    kind: row.kind,
    sizeBytes: Number(row.size_bytes || 0),
    mtimeMs: Number(row.mtime_ms || 0),
    durationSec:
      row.duration_sec === null || row.duration_sec === undefined ? null : Number(row.duration_sec),
    width: row.width === null || row.width === undefined ? null : Number(row.width),
    height: row.height === null || row.height === undefined ? null : Number(row.height),
    codec: row.codec || null,
    thumbRel: row.thumb_rel || null,
    online: Boolean(row.online),
    sha256Head: row.sha256_head || null,
    updatedAt: row.updated_at || '',
  };
}

/**
 * Create the local SQLite WAL + Atomic FS `StorageAdapter` instance.
 */
export function createLocalSqliteFsStorage({ workspacesBase }) {
  if (!workspacesBase || typeof workspacesBase !== 'string') {
    throw new Error('createLocalSqliteFsStorage requires a valid workspacesBase path');
  }
  const resolvedBase = path.resolve(workspacesBase);
  const dbPath = path.join(resolvedBase, '_studio.db');
  let db = null;

  function ensureDb() {
    if (!db) {
      init();
    }
    return db;
  }

  function runInTransaction(fn) {
    const conn = ensureDb();
    conn.exec('BEGIN IMMEDIATE');
    try {
      const result = fn(conn);
      conn.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        conn.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  function init() {
    if (db) {
      return { ok: true, dbPath, journalMode: getJournalMode() };
    }
    fs.mkdirSync(resolvedBase, { recursive: true });
    db = new DatabaseSync(dbPath);
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;

      CREATE TABLE IF NOT EXISTS projects_index (
        id TEXT PRIMARY KEY,
        root_dir TEXT UNIQUE NOT NULL,
        is_linked INTEGER NOT NULL DEFAULT 0,
        title TEXT,
        workspace_lens TEXT,
        aspect_ratio TEXT,
        format_type TEXT,
        tier TEXT,
        genre TEXT,
        episode_count INTEGER DEFAULT 0,
        shot_count INTEGER DEFAULT 0,
        node_count INTEGER DEFAULT 0,
        cover_url TEXT,
        updated_at TEXT,
        indexed_at TEXT
      );

      CREATE TABLE IF NOT EXISTS global_assets_index (
        uid TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        project_title TEXT,
        asset_id TEXT NOT NULL,
        name TEXT,
        kind TEXT,
        role TEXT,
        visual_anchor TEXT,
        preview_url TEXT,
        ownership TEXT,
        updated_at TEXT
      );

      CREATE TABLE IF NOT EXISTS history_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id TEXT NOT NULL,
        stack TEXT NOT NULL,
        actor TEXT,
        reason TEXT,
        revision INTEGER,
        snapshot_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS cost_ledger (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id TEXT,
        episode_id TEXT,
        node_id TEXT,
        channel_name TEXT,
        model_name TEXT,
        category TEXT,
        cost_usd REAL DEFAULT 0,
        latency_ms INTEGER DEFAULT 0,
        status TEXT,
        receipt_id TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS audit_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id TEXT,
        actor TEXT,
        tool_name TEXT,
        summary TEXT,
        status TEXT,
        revision INTEGER,
        touched_node_ids_json TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS approvals_log (
        id TEXT PRIMARY KEY,
        project_id TEXT,
        tool TEXT,
        args_json TEXT,
        actor TEXT,
        summary TEXT,
        incurs_cost INTEGER DEFAULT 0,
        status TEXT,
        resolved_by TEXT,
        created_at TEXT,
        resolved_at TEXT
      );

      CREATE TABLE IF NOT EXISTS media_pool_folders (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        label TEXT NOT NULL,
        root_path TEXT NOT NULL,
        online INTEGER NOT NULL DEFAULT 1,
        file_count INTEGER NOT NULL DEFAULT 0,
        total_bytes INTEGER NOT NULL DEFAULT 0,
        last_scanned_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS media_pool_items (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        folder_id TEXT NOT NULL,
        rel_path TEXT NOT NULL,
        abs_path TEXT NOT NULL,
        name TEXT NOT NULL,
        ext TEXT NOT NULL,
        kind TEXT NOT NULL,
        size_bytes INTEGER NOT NULL DEFAULT 0,
        mtime_ms INTEGER NOT NULL DEFAULT 0,
        duration_sec REAL,
        width INTEGER,
        height INTEGER,
        codec TEXT,
        thumb_rel TEXT,
        online INTEGER NOT NULL DEFAULT 1,
        sha256_head TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_projects_updated ON projects_index(updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_global_assets_project ON global_assets_index(project_id);
      CREATE INDEX IF NOT EXISTS idx_global_assets_kind ON global_assets_index(kind);
      CREATE INDEX IF NOT EXISTS idx_history_project_stack ON history_snapshots(project_id, stack, id DESC);
      CREATE INDEX IF NOT EXISTS idx_cost_project ON cost_ledger(project_id);
      CREATE INDEX IF NOT EXISTS idx_cost_model ON cost_ledger(model_name);
      CREATE INDEX IF NOT EXISTS idx_audit_project ON audit_log(project_id, id DESC);
      CREATE INDEX IF NOT EXISTS idx_approvals_project ON approvals_log(project_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_media_pool_folders_project ON media_pool_folders(project_id);
      CREATE INDEX IF NOT EXISTS idx_media_pool_items_project_kind ON media_pool_items(project_id, kind);
      CREATE INDEX IF NOT EXISTS idx_media_pool_items_folder ON media_pool_items(folder_id);
    `);

    return { ok: true, dbPath, journalMode: getJournalMode() };
  }

  function close() {
    if (!db) return;
    try {
      db.close();
    } finally {
      db = null;
    }
  }

  function getJournalMode() {
    if (!db) return 'closed';
    try {
      const row = db.prepare('PRAGMA journal_mode').get();
      return String(row?.journal_mode || 'wal').toLowerCase();
    } catch {
      return 'unknown';
    }
  }

  function indexProjectFromState(projectId, rootDir, wsState, options = {}) {
    const id = String(projectId || wsState?.project?.id || '').trim();
    if (!id) throw new Error('indexProjectFromState requires a non-empty projectId');
    const resolvedDir = path.resolve(rootDir);
    const nowIso = new Date().toISOString();
    const project = wsState?.project || {};
    const { episodeCount, shotCount, nodeCount } = computeWorkspaceStats(wsState);
    const coverUrl = resolveProjectCoverUrl(id, resolvedDir, wsState);
    const title = String(project.title || id);
    const workspaceLens = String(project.workspaceLens || project.formatType || 'short_drama');
    const aspectRatio = String(project.aspectRatio || '9:16');
    const formatType = String(project.formatType || workspaceLens);
    const tier = String(project.tier || '量产精品档');
    const genre = String(project.genre || '');
    const updatedAt = String(project.updatedAt || nowIso);

    return runInTransaction((conn) => {
      const existingById = conn
        .prepare('SELECT is_linked FROM projects_index WHERE id = ?')
        .get(id);
      const isLinkedInt =
        typeof options?.isLinked === 'boolean'
          ? options.isLinked
            ? 1
            : 0
          : existingById
            ? Number(existingById.is_linked ? 1 : 0)
            : 0;

      // Prevent root_dir UNIQUE conflict if the same folder was previously indexed under a different ID
      const conflictByDir = conn
        .prepare('SELECT id FROM projects_index WHERE root_dir = ? AND id != ?')
        .get(resolvedDir, id);
      if (conflictByDir) {
        conn.prepare('DELETE FROM global_assets_index WHERE project_id = ?').run(conflictByDir.id);
        conn.prepare('DELETE FROM projects_index WHERE id = ?').run(conflictByDir.id);
      }

      conn
        .prepare(`
          INSERT INTO projects_index (
            id, root_dir, is_linked, title, workspace_lens, aspect_ratio,
            format_type, tier, genre, episode_count, shot_count, node_count,
            cover_url, updated_at, indexed_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            root_dir = excluded.root_dir,
            is_linked = excluded.is_linked,
            title = excluded.title,
            workspace_lens = excluded.workspace_lens,
            aspect_ratio = excluded.aspect_ratio,
            format_type = excluded.format_type,
            tier = excluded.tier,
            genre = excluded.genre,
            episode_count = excluded.episode_count,
            shot_count = excluded.shot_count,
            node_count = excluded.node_count,
            cover_url = excluded.cover_url,
            updated_at = excluded.updated_at,
            indexed_at = excluded.indexed_at
        `)
        .run(
          id,
          resolvedDir,
          isLinkedInt,
          title,
          workspaceLens,
          aspectRatio,
          formatType,
          tier,
          genre,
          episodeCount,
          shotCount,
          nodeCount,
          coverUrl,
          updatedAt,
          nowIso
        );

      // Synchronize global_assets_index for this project
      conn.prepare('DELETE FROM global_assets_index WHERE project_id = ?').run(id);
      const insertAsset = conn.prepare(`
        INSERT OR REPLACE INTO global_assets_index (
          uid, project_id, project_title, asset_id, name, kind,
          role, visual_anchor, preview_url, ownership, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const assets = Array.isArray(wsState?.assets) ? wsState.assets : [];
      for (const asset of assets) {
        if (!asset || typeof asset !== 'object') continue;
        const assetId = String(asset.id || '').trim();
        if (!assetId) continue;
        const uid = `${id}::${assetId}`;
        insertAsset.run(
          uid,
          id,
          title,
          assetId,
          String(asset.name || assetId),
          String(asset.kind || 'character'),
          String(asset.role || ''),
          String(asset.visualAnchor || ''),
          resolveAssetPreviewUrl(id, asset.previewUrl),
          String(asset.ownership || 'agent_draft'),
          String(asset.updatedAt || updatedAt)
        );
      }

      const saved = conn.prepare('SELECT * FROM projects_index WHERE id = ?').get(id);
      return mapProjectRow(saved);
    });
  }

  function listIndexedProjects() {
    const conn = ensureDb();
    const rows = conn
      .prepare('SELECT * FROM projects_index ORDER BY updated_at DESC, indexed_at DESC')
      .all();
    return rows.map(mapProjectRow);
  }

  function rebuildIndexFromDisk(targetBase = resolvedBase) {
    const conn = ensureDb();
    const scanBase = path.resolve(targetBase || resolvedBase);
    fs.mkdirSync(scanBase, { recursive: true });

    const existingLinked = conn
      .prepare('SELECT id, root_dir FROM projects_index WHERE is_linked = 1')
      .all();
    const existingAllIds = new Set(
      conn
        .prepare('SELECT id FROM projects_index')
        .all()
        .map((r) => r.id)
    );

    const validIds = new Set();
    let linkedCount = 0;

    // 1. Scan managed workspace folders under scanBase
    const entries = fs.readdirSync(scanBase, { withFileTypes: true });
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      const dir = path.join(scanBase, ent.name);
      const wsState = loadWorkspaceStateFromDir(dir);
      if (!wsState) continue;
      indexProjectFromState(ent.name, dir, wsState, { isLinked: false });
      validIds.add(ent.name);
    }

    // 2. Re-verify and refresh existing external linked folders (`is_linked = 1`)
    for (const row of existingLinked) {
      const extDir = row.root_dir;
      if (!extDir || !fs.existsSync(extDir)) continue;
      try {
        if (!fs.statSync(extDir).isDirectory()) continue;
      } catch {
        continue;
      }
      const wsState = loadWorkspaceStateFromDir(extDir);
      if (!wsState) continue;
      indexProjectFromState(row.id, extDir, wsState, { isLinked: true });
      validIds.add(row.id);
      linkedCount += 1;
    }

    // 3. Remove orphaned index rows whose directories no longer exist
    let removedCount = 0;
    runInTransaction((tx) => {
      for (const oldId of existingAllIds) {
        if (validIds.has(oldId)) continue;
        tx.prepare('DELETE FROM global_assets_index WHERE project_id = ?').run(oldId);
        tx.prepare('DELETE FROM projects_index WHERE id = ?').run(oldId);
        removedCount += 1;
      }
    });

    return {
      ok: true,
      indexedCount: validIds.size,
      linkedCount,
      removedCount,
      projects: listIndexedProjects(),
    };
  }

  function getProjectRootDir(projectId) {
    const id = String(projectId || '').trim();
    if (!id) return null;
    const conn = ensureDb();
    const row = conn.prepare('SELECT root_dir FROM projects_index WHERE id = ?').get(id);
    if (row?.root_dir) {
      return row.root_dir;
    }
    const safeId = id.replace(/[^a-zA-Z0-9._-]/g, '');
    if (!safeId) return null;
    const fallbackDir = path.join(resolvedBase, safeId);
    if (
      fs.existsSync(path.join(fallbackDir, 'workspace.json')) ||
      fs.existsSync(path.join(fallbackDir, 'project.json'))
    ) {
      return fallbackDir;
    }
    return null;
  }

  function linkExternalFolder({
    folderPath,
    title,
    workspaceLens,
    createBlankWorkspaceFn,
  } = {}) {
    const rawPath = String(folderPath || '').trim();
    if (!rawPath) {
      throw new Error('请提供有效的本地文件夹绝对路径');
    }
    const resolvedDir = path.resolve(rawPath);
    if (!fs.existsSync(resolvedDir)) {
      throw new Error(`本地文件夹不存在：${resolvedDir}`);
    }
    const stat = fs.statSync(resolvedDir);
    if (!stat.isDirectory()) {
      throw new Error(`指定路径不是文件夹：${resolvedDir}`);
    }

    const conn = ensureDb();
    const existingByDir = conn
      .prepare('SELECT id FROM projects_index WHERE root_dir = ?')
      .get(resolvedDir);

    const existingState = loadWorkspaceStateFromDir(resolvedDir);
    let projectId = existingByDir?.id || '';
    let wsState = existingState;
    let initialized = false;

    if (!projectId) {
      const candidateBase = slugifyProjectId(
        existingState?.project?.id || title || path.basename(resolvedDir),
        'linked'
      );
      const conflict = conn
        .prepare('SELECT id, root_dir FROM projects_index WHERE id = ?')
        .get(candidateBase);
      if (conflict && path.resolve(conflict.root_dir) !== resolvedDir) {
        projectId = `${candidateBase}-${crypto.randomBytes(2).toString('hex')}`;
      } else {
        projectId = candidateBase;
      }
    }

    if (!wsState) {
      initialized = true;
      const effectiveTitle = String(title || '').trim() || path.basename(resolvedDir) || projectId;
      const effectiveLens = String(workspaceLens || '').trim() || 'free_canvas';
      ensureProjectDirs(resolvedDir);
      wsState =
        typeof createBlankWorkspaceFn === 'function'
          ? createBlankWorkspaceFn(resolvedDir, {
              id: projectId,
              title: effectiveTitle,
              workspaceLens: effectiveLens,
              formatType: effectiveLens,
            })
          : buildFallbackBlankWorkspace(resolvedDir, {
              id: projectId,
              title: effectiveTitle,
              workspaceLens: effectiveLens,
            });
      if (wsState?.project) {
        wsState.project.id = projectId;
        wsState.project.workspaceDir = resolvedDir;
        if (title) wsState.project.title = effectiveTitle;
        if (workspaceLens) wsState.project.workspaceLens = effectiveLens;
      }
      // In-place transparent project initialization: never deletes or overwrites user's existing files
      flushProjectAtomic(resolvedDir, wsState);
    } else {
      if (wsState.project) {
        wsState.project.workspaceDir = resolvedDir;
        if (title && !wsState.project.title) {
          wsState.project.title = String(title).trim();
        }
      }
    }

    const project = indexProjectFromState(projectId, resolvedDir, wsState, { isLinked: true });
    return {
      ok: true,
      projectId,
      rootDir: resolvedDir,
      isLinked: true,
      initialized,
      project,
      state: wsState,
    };
  }

  function removeProjectRecord(projectId, { deleteFiles = false } = {}) {
    const id = String(projectId || '').trim();
    if (!id) {
      return { ok: false, projectId: '', existed: false, isLinked: false, filesDeleted: false };
    }
    const conn = ensureDb();
    const row = conn.prepare('SELECT id, root_dir, is_linked FROM projects_index WHERE id = ?').get(id);
    const isLinked = Boolean(row?.is_linked);
    const rootDir = row?.root_dir || null;

    runInTransaction((tx) => {
      tx.prepare('DELETE FROM projects_index WHERE id = ?').run(id);
      tx.prepare('DELETE FROM global_assets_index WHERE project_id = ?').run(id);
      tx.prepare('DELETE FROM history_snapshots WHERE project_id = ?').run(id);
    });

    let filesDeleted = false;
    // Linked folders are unlinked without touching disk unless deleteFiles is explicitly true
    const shouldDeleteDisk = Boolean(deleteFiles) && Boolean(rootDir);
    if (shouldDeleteDisk) {
      const normalizedRoot = path.resolve(rootDir);
      const fsRoot = path.parse(normalizedRoot).root;
      if (
        normalizedRoot !== fsRoot &&
        normalizedRoot !== resolvedBase &&
        fs.existsSync(normalizedRoot)
      ) {
        fs.rmSync(normalizedRoot, { recursive: true, force: true });
        filesDeleted = true;
      }
    }

    return {
      ok: true,
      projectId: id,
      existed: Boolean(row),
      isLinked,
      filesDeleted,
    };
  }

  function getHistoryCounts(projectId) {
    const id = String(projectId || '').trim();
    const conn = ensureDb();
    const rows = conn
      .prepare('SELECT stack, COUNT(*) AS cnt FROM history_snapshots WHERE project_id = ? GROUP BY stack')
      .all(id);
    let undoCount = 0;
    let redoCount = 0;
    for (const r of rows) {
      if (r.stack === 'undo') undoCount = Number(r.cnt || 0);
      if (r.stack === 'redo') redoCount = Number(r.cnt || 0);
    }
    return {
      canUndo: undoCount > 0,
      canRedo: redoCount > 0,
      undoCount,
      redoCount,
    };
  }

  function pruneHistoryStack(conn, projectId, stack) {
    conn
      .prepare(`
        DELETE FROM history_snapshots
        WHERE project_id = ? AND stack = ?
          AND id NOT IN (
            SELECT id FROM history_snapshots
            WHERE project_id = ? AND stack = ?
            ORDER BY id DESC
            LIMIT ?
          )
      `)
      .run(projectId, stack, projectId, stack, MAX_HISTORY_PER_STACK);
  }

  const EPISODE_SCOPED_UNDO_THRESHOLD = 6;

  function serializeUndoPayload(stateObj) {
    const episodes = Array.isArray(stateObj?.episodes) ? stateObj.episodes : [];
    if (episodes.length <= EPISODE_SCOPED_UNDO_THRESHOLD) {
      return JSON.stringify(stateObj ?? {});
    }
    const activeId = stateObj?.project?.activeEpisodeId || episodes[0]?.id;
    const activeEp = episodes.find((e) => e.id === activeId) || episodes[0] || null;
    return JSON.stringify({
      _undoScope: 'episode',
      activeEpisodeId: activeId,
      episode: activeEp,
      assets: stateObj?.assets || [],
      project: stateObj?.project || {},
      bible: stateObj?.bible || {},
      revision: Number(stateObj?.revision || 1),
    });
  }

  function hydrateUndoPayload(parsedSnapshot, currentStateObj) {
    if (!parsedSnapshot || typeof parsedSnapshot !== 'object') return parsedSnapshot;
    if (parsedSnapshot._undoScope !== 'episode') return parsedSnapshot;
    const base = currentStateObj && typeof currentStateObj === 'object'
      ? JSON.parse(JSON.stringify(currentStateObj))
      : { episodes: [] };
    if (parsedSnapshot.project) base.project = parsedSnapshot.project;
    if (parsedSnapshot.bible) base.bible = parsedSnapshot.bible;
    if (Array.isArray(parsedSnapshot.assets)) base.assets = parsedSnapshot.assets;
    if (typeof parsedSnapshot.revision === 'number') base.revision = parsedSnapshot.revision;
    if (parsedSnapshot.episode && Array.isArray(base.episodes)) {
      const idx = base.episodes.findIndex((e) => e.id === parsedSnapshot.episode.id);
      if (idx >= 0) base.episodes[idx] = parsedSnapshot.episode;
      else base.episodes.push(parsedSnapshot.episode);
    }
    return base;
  }

  function pushUndoSnapshot(projectId, stateObj, { actor = 'human', reason = '', revision = 0 } = {}) {
    const id = String(projectId || '').trim();
    if (!id) throw new Error('pushUndoSnapshot requires projectId');
    const snapshotJson = serializeUndoPayload(stateObj);
    const nowIso = new Date().toISOString();

    runInTransaction((conn) => {
      conn.prepare("DELETE FROM history_snapshots WHERE project_id = ? AND stack = 'redo'").run(id);
      conn
        .prepare(`
          INSERT INTO history_snapshots (project_id, stack, actor, reason, revision, snapshot_json, created_at)
          VALUES (?, 'undo', ?, ?, ?, ?, ?)
        `)
        .run(id, String(actor || 'human'), String(reason || ''), Number(revision || 0), snapshotJson, nowIso);
      pruneHistoryStack(conn, id, 'undo');
    });

    return getHistoryCounts(id);
  }

  function popHistoryStack(projectId, fromStack, toStack, currentStateObj, meta = {}) {
    const id = String(projectId || '').trim();
    if (!id) return null;

    const popped = runInTransaction((conn) => {
      const latest = conn
        .prepare(`
          SELECT id, project_id, stack, actor, reason, revision, snapshot_json, created_at
          FROM history_snapshots
          WHERE project_id = ? AND stack = ?
          ORDER BY id DESC
          LIMIT 1
        `)
        .get(id, fromStack);

      if (!latest) return null;

      conn.prepare('DELETE FROM history_snapshots WHERE id = ?').run(latest.id);

      if (currentStateObj !== undefined && currentStateObj !== null) {
        const nowIso = new Date().toISOString();
        const rev = Number(meta?.revision ?? currentStateObj?.revision ?? 0);
        conn
          .prepare(`
            INSERT INTO history_snapshots (project_id, stack, actor, reason, revision, snapshot_json, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
          `)
          .run(
            id,
            toStack,
            String(meta?.actor || 'human'),
            String(meta?.reason || (fromStack === 'undo' ? 'undo_stash' : 'redo_stash')),
            rev,
            serializeUndoPayload(currentStateObj),
            nowIso
          );
        pruneHistoryStack(conn, id, toStack);
      }

      return latest;
    });

    if (!popped) return null;
    const rawParsed = safeJsonParse(popped.snapshot_json, null);
    const parsedState = hydrateUndoPayload(rawParsed, currentStateObj);
    const counts = getHistoryCounts(id);
    return {
      id: Number(popped.id),
      projectId: popped.project_id,
      actor: popped.actor || 'human',
      reason: popped.reason || '',
      revision: Number(popped.revision || 0),
      createdAt: popped.created_at || '',
      state: parsedState,
      snapshot: parsedState,
      counts,
    };
  }

  function popUndoSnapshot(projectId, currentStateObj, meta = {}) {
    return popHistoryStack(projectId, 'undo', 'redo', currentStateObj, meta);
  }

  function popRedoSnapshot(projectId, currentStateObj, meta = {}) {
    return popHistoryStack(projectId, 'redo', 'undo', currentStateObj, meta);
  }

  function searchGlobalAssets({ q = '', kind = '', excludeProjectId = '', limit = 60 } = {}) {
    const conn = ensureDb();
    const clauses = [];
    const params = [];

    const trimmedKind = String(kind || '').trim().toLowerCase();
    if (trimmedKind && trimmedKind !== 'all') {
      clauses.push('LOWER(kind) = ?');
      params.push(trimmedKind);
    }

    const excluded = String(excludeProjectId || '').trim();
    if (excluded) {
      clauses.push('project_id != ?');
      params.push(excluded);
    }

    const queryText = String(q || '').trim().toLowerCase();
    if (queryText) {
      const pattern = `%${queryText}%`;
      clauses.push(
        '(LOWER(name) LIKE ? OR LOWER(role) LIKE ? OR LOWER(visual_anchor) LIKE ? OR LOWER(project_title) LIKE ? OR LOWER(asset_id) LIKE ?)'
      );
      params.push(pattern, pattern, pattern, pattern, pattern);
    }

    const safeLimit = Math.max(1, Math.min(500, Math.floor(Number(limit) || 60)));
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const sql = `
      SELECT * FROM global_assets_index
      ${whereSql}
      ORDER BY updated_at DESC, name ASC
      LIMIT ?
    `;
    params.push(safeLimit);

    const rows = conn.prepare(sql).all(...params);
    return rows.map(mapAssetRow);
  }

  function recordCost(entry = {}) {
    const conn = ensureDb();
    const nowIso = String(entry.createdAt || new Date().toISOString());
    const normalized = {
      projectId: String(entry.projectId || ''),
      episodeId: String(entry.episodeId || ''),
      nodeId: String(entry.nodeId || ''),
      channelName: String(entry.channelName || ''),
      modelName: String(entry.modelName || 'unknown'),
      category: String(entry.category || ''),
      costUsd: roundUsd(entry.costUsd),
      latencyMs: Math.max(0, Math.round(Number(entry.latencyMs || 0))),
      status: String(entry.status || 'ok'),
      receiptId: String(entry.receiptId || ''),
      createdAt: nowIso,
    };

    const info = conn
      .prepare(`
        INSERT INTO cost_ledger (
          project_id, episode_id, node_id, channel_name, model_name,
          category, cost_usd, latency_ms, status, receipt_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        normalized.projectId,
        normalized.episodeId,
        normalized.nodeId,
        normalized.channelName,
        normalized.modelName,
        normalized.category,
        normalized.costUsd,
        normalized.latencyMs,
        normalized.status,
        normalized.receiptId,
        normalized.createdAt
      );

    return {
      id: Number(info.lastInsertRowid),
      ...normalized,
    };
  }

  function listAuditLog({ projectId = '', limit = 40 } = {}) {
    const conn = ensureDb();
    const safeLimit = Math.max(1, Math.min(500, Math.floor(Number(limit) || 40)));
    const pid = String(projectId || '').trim();
    const rows = pid
      ? conn
          .prepare('SELECT * FROM audit_log WHERE project_id = ? ORDER BY id DESC LIMIT ?')
          .all(pid, safeLimit)
      : conn.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT ?').all(safeLimit);
    return rows.map(mapAuditRow);
  }

  function getCostSummary(projectId = null) {
    const conn = ensureDb();
    const pid = String(projectId || '').trim();

    const totalsRow = pid
      ? conn
          .prepare(
            'SELECT COALESCE(SUM(cost_usd), 0) AS total_cost, COUNT(*) AS call_count FROM cost_ledger WHERE project_id = ?'
          )
          .get(pid)
      : conn
          .prepare(
            'SELECT COALESCE(SUM(cost_usd), 0) AS total_cost, COUNT(*) AS call_count FROM cost_ledger'
          )
          .get();

    const byModelRows = pid
      ? conn
          .prepare(`
            SELECT model_name, COUNT(*) AS calls, COALESCE(SUM(cost_usd), 0) AS cost_usd
            FROM cost_ledger
            WHERE project_id = ?
            GROUP BY model_name
            ORDER BY cost_usd DESC, calls DESC
          `)
          .all(pid)
      : conn
          .prepare(`
            SELECT model_name, COUNT(*) AS calls, COALESCE(SUM(cost_usd), 0) AS cost_usd
            FROM cost_ledger
            GROUP BY model_name
            ORDER BY cost_usd DESC, calls DESC
          `)
          .all();

    const byProjectRows = pid
      ? conn
          .prepare(`
            SELECT project_id, COUNT(*) AS calls, COALESCE(SUM(cost_usd), 0) AS cost_usd
            FROM cost_ledger
            WHERE project_id = ?
            GROUP BY project_id
            ORDER BY cost_usd DESC, calls DESC
          `)
          .all(pid)
      : conn
          .prepare(`
            SELECT project_id, COUNT(*) AS calls, COALESCE(SUM(cost_usd), 0) AS cost_usd
            FROM cost_ledger
            GROUP BY project_id
            ORDER BY cost_usd DESC, calls DESC
          `)
          .all();

    const recentAudit = listAuditLog({ projectId: pid, limit: 20 });

    return {
      totalCostUsd: roundUsd(totalsRow?.total_cost),
      callCount: Number(totalsRow?.call_count || 0),
      byModel: byModelRows.map((r) => ({
        modelName: r.model_name || 'unknown',
        calls: Number(r.calls || 0),
        costUsd: roundUsd(r.cost_usd),
      })),
      byProject: byProjectRows.map((r) => ({
        projectId: r.project_id || '',
        calls: Number(r.calls || 0),
        costUsd: roundUsd(r.cost_usd),
      })),
      recentAudit,
    };
  }

  function recordAudit(entry = {}) {
    const conn = ensureDb();
    const nowIso = String(entry.createdAt || new Date().toISOString());
    const touchedNodeIds = Array.isArray(entry.touchedNodeIds) ? entry.touchedNodeIds : [];
    const normalized = {
      projectId: String(entry.projectId || ''),
      actor: String(entry.actor || 'system'),
      toolName: String(entry.toolName || ''),
      summary: String(entry.summary || ''),
      status: String(entry.status || 'ok'),
      revision: Number(entry.revision || 0),
      touchedNodeIds,
      createdAt: nowIso,
    };

    const info = conn
      .prepare(`
        INSERT INTO audit_log (
          project_id, actor, tool_name, summary, status,
          revision, touched_node_ids_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        normalized.projectId,
        normalized.actor,
        normalized.toolName,
        normalized.summary,
        normalized.status,
        normalized.revision,
        JSON.stringify(touchedNodeIds),
        normalized.createdAt
      );

    return {
      id: Number(info.lastInsertRowid),
      ...normalized,
    };
  }

  function recordApproval(entry = {}) {
    const conn = ensureDb();
    const id = String(entry.id || `apr_${crypto.randomUUID().slice(0, 8)}`);
    const nowIso = String(entry.createdAt || new Date().toISOString());
    const argsJson =
      typeof entry.argsJson === 'string'
        ? entry.argsJson
        : JSON.stringify(entry.args ?? {});
    const incursCost = entry.incursCost ? 1 : 0;
    const status = String(entry.status || 'pending');
    const resolvedBy = entry.resolvedBy ? String(entry.resolvedBy) : null;
    const resolvedAt = entry.resolvedAt ? String(entry.resolvedAt) : null;

    conn
      .prepare(`
        INSERT INTO approvals_log (
          id, project_id, tool, args_json, actor, summary,
          incurs_cost, status, resolved_by, created_at, resolved_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          status = excluded.status,
          resolved_by = excluded.resolved_by,
          resolved_at = excluded.resolved_at
      `)
      .run(
        id,
        String(entry.projectId || ''),
        String(entry.tool || ''),
        argsJson,
        String(entry.actor || 'agent'),
        String(entry.summary || ''),
        incursCost,
        status,
        resolvedBy,
        nowIso,
        resolvedAt
      );

    return {
      id,
      projectId: String(entry.projectId || ''),
      tool: String(entry.tool || ''),
      args: safeJsonParse(argsJson, {}),
      actor: String(entry.actor || 'agent'),
      summary: String(entry.summary || ''),
      incursCost: Boolean(incursCost),
      status,
      resolvedBy,
      createdAt: nowIso,
      resolvedAt,
    };
  }

  function resolveApprovalLog(id, status, resolvedBy = 'human') {
    const conn = ensureDb();
    const resolvedAt = new Date().toISOString();
    const info = conn
      .prepare('UPDATE approvals_log SET status = ?, resolved_by = ?, resolved_at = ? WHERE id = ?')
      .run(String(status || 'approved'), String(resolvedBy || 'human'), resolvedAt, String(id || ''));

    return {
      ok: Number(info.changes || 0) > 0,
      updated: Number(info.changes || 0) > 0,
      id: String(id || ''),
      status: String(status || 'approved'),
      resolvedBy: String(resolvedBy || 'human'),
      resolvedAt,
    };
  }

  function getStorageStatus() {
    const conn = ensureDb();
    const projectCounts = conn
      .prepare(
        'SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN is_linked = 1 THEN 1 ELSE 0 END), 0) AS linked FROM projects_index'
      )
      .get();
    const assetCountRow = conn.prepare('SELECT COUNT(*) AS cnt FROM global_assets_index').get();
    const historyCountRow = conn.prepare('SELECT COUNT(*) AS cnt FROM history_snapshots').get();
    const costRow = conn.prepare('SELECT COALESCE(SUM(cost_usd), 0) AS total FROM cost_ledger').get();
    const auditCountRow = conn.prepare('SELECT COUNT(*) AS cnt FROM audit_log').get();

    let dbSizeBytes = 0;
    for (const suffix of ['', '-wal', '-shm']) {
      const p = `${dbPath}${suffix}`;
      try {
        if (fs.existsSync(p)) {
          dbSizeBytes += fs.statSync(p).size;
        }
      } catch {
        // ignore stat error
      }
    }

    return {
      engine: 'sqlite-wal+atomic-fs',
      dbPath,
      dbSizeBytes,
      journalMode: getJournalMode(),
      secretVaultBackend: getVaultBackendName(),
      projectCount: Number(projectCounts?.total || 0),
      linkedProjectCount: Number(projectCounts?.linked || 0),
      globalAssetCount: Number(assetCountRow?.cnt || 0),
      historySnapshotCount: Number(historyCountRow?.cnt || 0),
      totalCostUsd: roundUsd(costRow?.total),
      auditCount: Number(auditCountRow?.cnt || 0),
    };
  }

  function listMediaPoolFolders(projectId) {
    const conn = ensureDb();
    const pid = String(projectId || '').trim();
    const rows = pid
      ? conn
          .prepare('SELECT * FROM media_pool_folders WHERE project_id = ? ORDER BY created_at ASC, label ASC')
          .all(pid)
      : conn
          .prepare('SELECT * FROM media_pool_folders ORDER BY created_at ASC, label ASC')
          .all();
    return rows.map(mapMediaPoolFolderRow);
  }

  function getMediaPoolFolder(folderId) {
    const id = String(folderId || '').trim();
    if (!id) return null;
    const conn = ensureDb();
    const row = conn.prepare('SELECT * FROM media_pool_folders WHERE id = ?').get(id);
    return mapMediaPoolFolderRow(row);
  }

  function upsertMediaPoolFolder(row = {}) {
    const conn = ensureDb();
    const nowIso = new Date().toISOString();
    const id = String(row.id || '').trim();
    const projectId = String(row.projectId ?? row.project_id ?? '').trim();
    const rootPath = path.resolve(String(row.rootPath ?? row.root_path ?? '').trim());
    if (!id) throw new Error('upsertMediaPoolFolder requires a non-empty id');
    if (!projectId) throw new Error('upsertMediaPoolFolder requires a non-empty projectId');
    if (!rootPath) throw new Error('upsertMediaPoolFolder requires a non-empty rootPath');

    const label = String(row.label || path.basename(rootPath) || id).trim();
    const online = row.online === undefined ? 1 : row.online ? 1 : 0;
    const fileCount = Math.max(0, Math.floor(Number(row.fileCount ?? row.file_count ?? 0) || 0));
    const totalBytes = Math.max(0, Math.floor(Number(row.totalBytes ?? row.total_bytes ?? 0) || 0));
    const lastScannedAt =
      row.lastScannedAt !== undefined
        ? row.lastScannedAt
        : row.last_scanned_at !== undefined
          ? row.last_scanned_at
          : null;
    const createdAt = String(row.createdAt ?? row.created_at ?? nowIso);

    conn
      .prepare(`
        INSERT INTO media_pool_folders (
          id, project_id, label, root_path, online, file_count, total_bytes, last_scanned_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          project_id = excluded.project_id,
          label = excluded.label,
          root_path = excluded.root_path,
          online = excluded.online,
          file_count = excluded.file_count,
          total_bytes = excluded.total_bytes,
          last_scanned_at = COALESCE(excluded.last_scanned_at, media_pool_folders.last_scanned_at)
      `)
      .run(id, projectId, label, rootPath, online, fileCount, totalBytes, lastScannedAt, createdAt);

    return mapMediaPoolFolderRow(
      conn.prepare('SELECT * FROM media_pool_folders WHERE id = ?').get(id)
    );
  }

  function deleteMediaPoolFolder(folderId) {
    const id = String(folderId || '').trim();
    if (!id) return { ok: false, folderId: '', deletedFolders: 0, deletedItems: 0 };
    return runInTransaction((conn) => {
      const itemsRes = conn.prepare('DELETE FROM media_pool_items WHERE folder_id = ?').run(id);
      const folderRes = conn.prepare('DELETE FROM media_pool_folders WHERE id = ?').run(id);
      return {
        ok: true,
        folderId: id,
        deletedFolders: Number(folderRes.changes || 0),
        deletedItems: Number(itemsRes.changes || 0),
      };
    });
  }

  function listMediaPoolItems(projectId, opts = {}) {
    const conn = ensureDb();
    const clauses = [];
    const params = [];

    const pid = String(projectId || '').trim();
    if (pid) {
      clauses.push('project_id = ?');
      params.push(pid);
    }

    const folderId = String(opts?.folderId ?? opts?.folder_id ?? '').trim();
    if (folderId) {
      clauses.push('folder_id = ?');
      params.push(folderId);
    }

    const kind = String(opts?.kind || '').trim().toLowerCase();
    if (kind && kind !== 'all') {
      clauses.push('LOWER(kind) = ?');
      params.push(kind);
    }

    if (opts?.online !== undefined && opts?.online !== null) {
      clauses.push('online = ?');
      params.push(opts.online ? 1 : 0);
    } else if (opts?.onlineOnly) {
      clauses.push('online = 1');
    } else if (opts?.offlineOnly) {
      clauses.push('online = 0');
    }

    const q = String(opts?.q || '').trim().toLowerCase();
    if (q) {
      const pattern = `%${q}%`;
      clauses.push('(LOWER(name) LIKE ? OR LOWER(rel_path) LIKE ? OR LOWER(ext) LIKE ?)');
      params.push(pattern, pattern, pattern);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.max(1, Math.min(10000, Math.floor(Number(opts?.limit) || 2000)));
    const offset = Math.max(0, Math.floor(Number(opts?.offset) || 0));

    const sql = `
      SELECT * FROM media_pool_items
      ${whereSql}
      ORDER BY mtime_ms DESC, name ASC
      LIMIT ? OFFSET ?
    `;
    params.push(limit, offset);
    return conn.prepare(sql).all(...params).map(mapMediaPoolItemRow);
  }

  function getMediaPoolItem(itemId) {
    const id = String(itemId || '').trim();
    if (!id) return null;
    const conn = ensureDb();
    const row = conn.prepare('SELECT * FROM media_pool_items WHERE id = ?').get(id);
    return mapMediaPoolItemRow(row);
  }

  function upsertMediaPoolItems(items) {
    const list = Array.isArray(items) ? items : items ? [items] : [];
    if (list.length === 0) return { ok: true, count: 0 };
    const nowIso = new Date().toISOString();

    return runInTransaction((conn) => {
      const stmt = conn.prepare(`
        INSERT INTO media_pool_items (
          id, project_id, folder_id, rel_path, abs_path, name, ext, kind,
          size_bytes, mtime_ms, duration_sec, width, height, codec,
          thumb_rel, online, sha256_head, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          project_id = excluded.project_id,
          folder_id = excluded.folder_id,
          rel_path = excluded.rel_path,
          abs_path = excluded.abs_path,
          name = excluded.name,
          ext = excluded.ext,
          kind = excluded.kind,
          size_bytes = excluded.size_bytes,
          mtime_ms = excluded.mtime_ms,
          duration_sec = CASE
            WHEN excluded.duration_sec IS NOT NULL THEN excluded.duration_sec
            WHEN media_pool_items.mtime_ms = excluded.mtime_ms AND media_pool_items.size_bytes = excluded.size_bytes
              THEN media_pool_items.duration_sec
            ELSE NULL
          END,
          width = CASE
            WHEN excluded.width IS NOT NULL THEN excluded.width
            WHEN media_pool_items.mtime_ms = excluded.mtime_ms AND media_pool_items.size_bytes = excluded.size_bytes
              THEN media_pool_items.width
            ELSE NULL
          END,
          height = CASE
            WHEN excluded.height IS NOT NULL THEN excluded.height
            WHEN media_pool_items.mtime_ms = excluded.mtime_ms AND media_pool_items.size_bytes = excluded.size_bytes
              THEN media_pool_items.height
            ELSE NULL
          END,
          codec = CASE
            WHEN excluded.codec IS NOT NULL THEN excluded.codec
            WHEN media_pool_items.mtime_ms = excluded.mtime_ms AND media_pool_items.size_bytes = excluded.size_bytes
              THEN media_pool_items.codec
            ELSE NULL
          END,
          thumb_rel = CASE
            WHEN excluded.thumb_rel IS NOT NULL THEN excluded.thumb_rel
            WHEN media_pool_items.mtime_ms = excluded.mtime_ms AND media_pool_items.size_bytes = excluded.size_bytes
              THEN media_pool_items.thumb_rel
            ELSE NULL
          END,
          online = excluded.online,
          sha256_head = CASE
            WHEN excluded.sha256_head IS NOT NULL THEN excluded.sha256_head
            WHEN media_pool_items.mtime_ms = excluded.mtime_ms AND media_pool_items.size_bytes = excluded.size_bytes
              THEN media_pool_items.sha256_head
            ELSE NULL
          END,
          updated_at = excluded.updated_at
      `);

      let count = 0;
      for (const raw of list) {
        if (!raw || typeof raw !== 'object') continue;
        const id = String(raw.id || '').trim();
        const projectId = String(raw.projectId ?? raw.project_id ?? '').trim();
        const folderId = String(raw.folderId ?? raw.folder_id ?? '').trim();
        if (!id || !projectId || !folderId) continue;

        const durationVal = raw.durationSec ?? raw.duration_sec;
        const durationSec =
          durationVal === null || durationVal === undefined || !Number.isFinite(Number(durationVal))
            ? null
            : Number(durationVal);
        const widthVal = raw.width;
        const width =
          widthVal === null || widthVal === undefined || !Number.isFinite(Number(widthVal))
            ? null
            : Math.round(Number(widthVal));
        const heightVal = raw.height;
        const height =
          heightVal === null || heightVal === undefined || !Number.isFinite(Number(heightVal))
            ? null
            : Math.round(Number(heightVal));

        stmt.run(
          id,
          projectId,
          folderId,
          String(raw.relPath ?? raw.rel_path ?? ''),
          String(raw.absPath ?? raw.abs_path ?? ''),
          String(raw.name || ''),
          String(raw.ext || '').toLowerCase(),
          String(raw.kind || 'other').toLowerCase(),
          Math.max(0, Math.floor(Number(raw.sizeBytes ?? raw.size_bytes ?? 0) || 0)),
          Math.max(0, Math.floor(Number(raw.mtimeMs ?? raw.mtime_ms ?? 0) || 0)),
          durationSec,
          width,
          height,
          raw.codec ? String(raw.codec) : null,
          raw.thumbRel ?? raw.thumb_rel ? String(raw.thumbRel ?? raw.thumb_rel) : null,
          raw.online === undefined ? 1 : raw.online ? 1 : 0,
          raw.sha256Head ?? raw.sha256_head ? String(raw.sha256Head ?? raw.sha256_head) : null,
          String(raw.updatedAt ?? raw.updated_at ?? nowIso)
        );
        count += 1;
      }

      return { ok: true, count };
    });
  }

  function deleteMissingMediaPoolItems(folderId, keepIds = []) {
    const id = String(folderId || '').trim();
    if (!id) return { ok: false, folderId: '', deletedCount: 0 };
    const keepSet = new Set(Array.isArray(keepIds) ? keepIds.map((v) => String(v)) : []);

    return runInTransaction((conn) => {
      const existingRows = conn
        .prepare('SELECT id FROM media_pool_items WHERE folder_id = ?')
        .all(id);
      const delStmt = conn.prepare('DELETE FROM media_pool_items WHERE id = ?');
      let deletedCount = 0;
      for (const r of existingRows) {
        if (!keepSet.has(r.id)) {
          delStmt.run(r.id);
          deletedCount += 1;
        }
      }
      return { ok: true, folderId: id, deletedCount };
    });
  }

  function markMediaPoolFolderOffline(folderId, online = false) {
    const id = String(folderId || '').trim();
    if (!id) return { ok: false, folderId: '', online: false, updatedFolders: 0, updatedItems: 0 };
    const onlineInt = online ? 1 : 0;
    const nowIso = new Date().toISOString();

    return runInTransaction((conn) => {
      const fRes = conn
        .prepare('UPDATE media_pool_folders SET online = ? WHERE id = ?')
        .run(onlineInt, id);
      let updatedItems = 0;
      if (onlineInt === 0) {
        const iRes = conn
          .prepare('UPDATE media_pool_items SET online = 0, updated_at = ? WHERE folder_id = ?')
          .run(nowIso, id);
        updatedItems = Number(iRes.changes || 0);
      }
      return {
        ok: true,
        folderId: id,
        online: Boolean(onlineInt),
        updatedFolders: Number(fRes.changes || 0),
        updatedItems,
      };
    });
  }

  function relinkMediaPoolFolderDb(folderId, newRootPath, updatedItems = []) {
    const id = String(folderId || '').trim();
    if (!id) throw new Error('relinkMediaPoolFolderDb requires folderId');
    const resolvedRoot = path.resolve(String(newRootPath || '').trim());
    if (!resolvedRoot) throw new Error('relinkMediaPoolFolderDb requires newRootPath');
    const nowIso = new Date().toISOString();

    return runInTransaction((conn) => {
      conn
        .prepare(
          'UPDATE media_pool_folders SET root_path = ?, online = 1, last_scanned_at = ? WHERE id = ?'
        )
        .run(resolvedRoot, nowIso, id);

      const updateItemStmt = conn.prepare(`
        UPDATE media_pool_items
        SET abs_path = ?,
            online = ?,
            size_bytes = COALESCE(?, size_bytes),
            mtime_ms = COALESCE(?, mtime_ms),
            updated_at = ?
        WHERE id = ? AND folder_id = ?
      `);

      let updatedCount = 0;
      for (const item of Array.isArray(updatedItems) ? updatedItems : []) {
        if (!item || !item.id) continue;
        const sizeVal = item.sizeBytes ?? item.size_bytes;
        const mtimeVal = item.mtimeMs ?? item.mtime_ms;
        const res = updateItemStmt.run(
          String(item.absPath ?? item.abs_path ?? ''),
          item.online ? 1 : 0,
          sizeVal === undefined || sizeVal === null ? null : Math.max(0, Math.floor(Number(sizeVal))),
          mtimeVal === undefined || mtimeVal === null ? null : Math.max(0, Math.floor(Number(mtimeVal))),
          nowIso,
          String(item.id),
          id
        );
        updatedCount += Number(res.changes || 0);
      }

      const totals = conn
        .prepare(
          'SELECT COUNT(*) AS cnt, COALESCE(SUM(size_bytes), 0) AS bytes FROM media_pool_items WHERE folder_id = ?'
        )
        .get(id);
      conn
        .prepare('UPDATE media_pool_folders SET file_count = ?, total_bytes = ? WHERE id = ?')
        .run(Number(totals?.cnt || 0), Number(totals?.bytes || 0), id);

      const folder = mapMediaPoolFolderRow(
        conn.prepare('SELECT * FROM media_pool_folders WHERE id = ?').get(id)
      );
      return { ok: true, folder, updatedCount };
    });
  }

  return {
    init,
    close,
    indexProjectFromState,
    rebuildIndexFromDisk,
    listIndexedProjects,
    getProjectRootDir,
    linkExternalFolder,
    removeProjectRecord,
    pushUndoSnapshot,
    popUndoSnapshot,
    popRedoSnapshot,
    getHistoryCounts,
    searchGlobalAssets,
    recordCost,
    getCostSummary,
    recordAudit,
    listAuditLog,
    recordApproval,
    resolveApprovalLog,
    getStorageStatus,
    listMediaPoolFolders,
    getMediaPoolFolder,
    upsertMediaPoolFolder,
    deleteMediaPoolFolder,
    listMediaPoolItems,
    getMediaPoolItem,
    upsertMediaPoolItems,
    deleteMissingMediaPoolItems,
    markMediaPoolFolderOffline,
    relinkMediaPoolFolderDb,
  };
}
