/**
 * OpenStudio / Auteur — Shared Assets Library, Live AI Context Sync & Export History
 * (`server/sharedLibrary.mjs`)
 *
 * Zero third-party npm dependencies. Pure Node 22 ESM.
 * Enforces strict path containment on all file copy, delete, and OS reveal operations.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { writeJsonAtomic, writeTextAtomic } from './storage/atomicFs.mjs';

const SHARED_ASSETS_DIR_NAME = '_shared_assets';
const SHARED_INDEX_FILE = 'index.json';
const EXPORT_HISTORY_FILE = '_export_history.json';
const MAX_EXPORT_HISTORY = 80;
const DISCOVERABLE_EXPORT_EXTS = new Set(['.mp4', '.mp3', '.xml', '.fcpxml', '.json', '.zip', '.md']);

function normalizeForCompare(p) {
  const resolved = path.resolve(String(p || ''));
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isStrictSubpath(targetPath, rootDir) {
  if (!targetPath || !rootDir) return false;
  const full = normalizeForCompare(targetPath);
  const root = normalizeForCompare(rootDir);
  const prefix = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
  return full.startsWith(prefix);
}

function isWithinOrEqual(targetPath, rootDir) {
  if (!targetPath || !rootDir) return false;
  const full = normalizeForCompare(targetPath);
  const root = normalizeForCompare(rootDir);
  if (full === root) return true;
  const prefix = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
  return full.startsWith(prefix);
}

function safeDecodeUrlPath(raw) {
  try {
    return decodeURIComponent(String(raw || ''));
  } catch {
    return String(raw || '');
  }
}

function sanitizeFileBase(name, fallback = 'asset') {
  const base = path.basename(String(name || '')).replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '');
  return base || fallback;
}

function readJsonArraySafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return [];
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function normalizeSharedAssetEntry(raw, fallbackNow) {
  const item = raw && typeof raw === 'object' ? raw : {};
  const now = fallbackNow || new Date().toISOString();
  const id =
    item.id && String(item.id).trim()
      ? String(item.id).trim()
      : `shared_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
  return {
    id,
    kind: String(item.kind || 'character').trim() || 'character',
    name: String(item.name || '未命名共享资产').trim() || '未命名共享资产',
    role: String(item.role || '').trim(),
    summary: String(item.summary || '').trim(),
    visualAnchor: String(item.visualAnchor || '').trim(),
    turnaroundSpec: String(item.turnaroundSpec || '').trim(),
    outfits: Array.isArray(item.outfits) ? item.outfits.map((o) => String(o)) : [],
    consistencySeed: String(item.consistencySeed || '').trim(),
    voiceProfile: String(item.voiceProfile || '').trim(),
    previewUrl: String(item.previewUrl || '').trim(),
    scope: 'shared',
    originProjectId: String(item.originProjectId || '').trim(),
    originAssetId: String(item.originAssetId || '').trim(),
    createdAt: String(item.createdAt || now),
    updatedAt: String(item.updatedAt || now),
  };
}

// =========================================================================
// 1. Shared Assets Library (`workspaces/_shared_assets/`)
// =========================================================================

export function getSharedAssetsDir(workspacesBase) {
  return path.join(path.resolve(workspacesBase), SHARED_ASSETS_DIR_NAME);
}

export function loadSharedAssets(workspacesBase) {
  const indexFile = path.join(getSharedAssetsDir(workspacesBase), SHARED_INDEX_FILE);
  const rawList = readJsonArraySafe(indexFile);
  return rawList
    .filter((item) => item && typeof item === 'object')
    .map((item) => normalizeSharedAssetEntry(item));
}

export function saveSharedAsset(workspacesBase, asset) {
  const sharedDir = getSharedAssetsDir(workspacesBase);
  fs.mkdirSync(sharedDir, { recursive: true });
  const indexFile = path.join(sharedDir, SHARED_INDEX_FILE);

  const list = loadSharedAssets(workspacesBase);
  const nowIso = new Date().toISOString();
  const requestedId = String(asset?.id || '').trim();
  const id = requestedId.startsWith('shared_')
    ? requestedId
    : `shared_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;

  const existingIdx = list.findIndex((a) => a.id === id);
  const prev = existingIdx >= 0 ? list[existingIdx] : null;

  const saved = normalizeSharedAssetEntry(
    {
      ...(prev || {}),
      ...(asset && typeof asset === 'object' ? asset : {}),
      id,
      scope: 'shared',
      createdAt: prev?.createdAt || asset?.createdAt || nowIso,
      updatedAt: nowIso,
    },
    nowIso
  );

  const nextList = [...list];
  if (existingIdx >= 0) {
    nextList[existingIdx] = saved;
  } else {
    nextList.unshift(saved);
  }

  writeJsonAtomic(indexFile, nextList);
  return { ok: true, asset: saved, assets: nextList };
}

export function deleteSharedAsset(workspacesBase, assetId) {
  const targetId = String(assetId || '').trim();
  const list = loadSharedAssets(workspacesBase);
  const nextList = list.filter((a) => a.id !== targetId);
  const removed = nextList.length !== list.length;

  if (removed) {
    const indexFile = path.join(getSharedAssetsDir(workspacesBase), SHARED_INDEX_FILE);
    writeJsonAtomic(indexFile, nextList);
  }

  return { ok: removed, deletedId: targetId, assets: nextList };
}

function resolveLocalAssetPreviewOnDisk(workspacesBase, workspaceDir, previewUrl) {
  const raw = String(previewUrl || '').trim();
  if (!raw || /^https?:\/\//i.test(raw) || raw.startsWith('data:') || raw.startsWith('/shared-assets-media/')) {
    return null;
  }

  const cleanUrl = safeDecodeUrlPath(raw.split(/[?#]/)[0]);
  const projMatch = cleanUrl.match(/^\/project-media\/([^/]+)\/(.+)$/);
  if (projMatch) {
    const safeProjId = projMatch[1].replace(/[^a-zA-Z0-9._-]/g, '');
    const baseName = path.basename(projMatch[2]);
    if (safeProjId && baseName) {
      const projMediaRoot = path.resolve(workspacesBase, safeProjId, 'media');
      const candidate = path.resolve(projMediaRoot, baseName);
      if (isStrictSubpath(candidate, projMediaRoot) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    }
  }

  if (workspaceDir && cleanUrl.startsWith('/media/')) {
    const baseName = path.basename(cleanUrl.slice('/media/'.length));
    if (baseName) {
      const mediaRoot = path.resolve(workspaceDir, 'media');
      const candidate = path.resolve(mediaRoot, baseName);
      if (isStrictSubpath(candidate, mediaRoot) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    }
  }

  return null;
}

export function promoteAssetToShared(workspacesBase, workspaceDir, asset) {
  if (!asset || typeof asset !== 'object') {
    throw new Error('Asset payload is required');
  }

  let previewUrl = String(asset.previewUrl || '').trim();
  const localSrcPath = resolveLocalAssetPreviewOnDisk(workspacesBase, workspaceDir, previewUrl);

  if (localSrcPath) {
    const sharedMediaDir = path.join(getSharedAssetsDir(workspacesBase), 'media');
    fs.mkdirSync(sharedMediaDir, { recursive: true });
    const safeBase = sanitizeFileBase(path.basename(localSrcPath), 'preview.png');
    const destName = `shared_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}_${safeBase}`;
    const destPath = path.resolve(sharedMediaDir, destName);
    if (isStrictSubpath(destPath, sharedMediaDir)) {
      fs.copyFileSync(localSrcPath, destPath);
      previewUrl = `/shared-assets-media/${destName}`;
    }
  }

  const originProjectId =
    String(asset.originProjectId || '').trim() ||
    (workspaceDir ? path.basename(path.resolve(workspaceDir)) : '');

  const reuseSharedId =
    asset.sharedId && String(asset.sharedId).startsWith('shared_') ? String(asset.sharedId) : undefined;

  const { asset: sharedAsset, assets } = saveSharedAsset(workspacesBase, {
    ...(reuseSharedId ? { id: reuseSharedId } : {}),
    kind: asset.kind || 'character',
    name: asset.name || '未命名共享资产',
    role: asset.role || '',
    summary: asset.summary || '',
    visualAnchor: asset.visualAnchor || '',
    turnaroundSpec: asset.turnaroundSpec || '',
    outfits: Array.isArray(asset.outfits) ? [...asset.outfits] : [],
    consistencySeed: asset.consistencySeed || '',
    voiceProfile: asset.voiceProfile || '',
    previewUrl,
    scope: 'shared',
    originProjectId,
    originAssetId: String(asset.id || '').trim(),
  });

  return { ok: true, sharedAsset, assets };
}

export function instantiateSharedAsset(workspacesBase, workspaceDir, sharedAsset, mode = 'reference') {
  if (!sharedAsset || typeof sharedAsset !== 'object') {
    throw new Error('Shared asset is required');
  }
  const resolvedMode = mode === 'fork' ? 'fork' : 'reference';
  let previewUrl = String(sharedAsset.previewUrl || '').trim();

  if (resolvedMode === 'fork' && workspaceDir && previewUrl.startsWith('/shared-assets-media/')) {
    const rawName = safeDecodeUrlPath(previewUrl.slice('/shared-assets-media/'.length).split(/[?#]/)[0]);
    const baseName = path.basename(rawName);
    if (baseName && baseName === rawName && !rawName.includes('..')) {
      const sharedMediaRoot = path.resolve(getSharedAssetsDir(workspacesBase), 'media');
      const srcPath = path.resolve(sharedMediaRoot, baseName);
      if (isStrictSubpath(srcPath, sharedMediaRoot) && fs.existsSync(srcPath) && fs.statSync(srcPath).isFile()) {
        const destMediaDir = path.resolve(workspaceDir, 'media');
        fs.mkdirSync(destMediaDir, { recursive: true });
        const safeBase = sanitizeFileBase(baseName, 'asset.png');
        const destName = `fork_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}_${safeBase}`;
        const destPath = path.resolve(destMediaDir, destName);
        if (isStrictSubpath(destPath, destMediaDir)) {
          fs.copyFileSync(srcPath, destPath);
          previewUrl = `/media/${destName}`;
        }
      }
    }
  }

  return {
    id: `asset_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
    kind: sharedAsset.kind || 'character',
    name: sharedAsset.name || '未命名资产',
    role: sharedAsset.role || '',
    summary: sharedAsset.summary || '',
    visualAnchor: sharedAsset.visualAnchor || '',
    turnaroundSpec: sharedAsset.turnaroundSpec || '',
    outfits: Array.isArray(sharedAsset.outfits) ? [...sharedAsset.outfits] : [],
    consistencySeed: sharedAsset.consistencySeed || '',
    voiceProfile: sharedAsset.voiceProfile || '',
    previewUrl,
    scope: resolvedMode === 'fork' ? 'project' : 'shared',
    sharedId: sharedAsset.id,
    ownership: 'user_edited',
    updatedAt: new Date().toISOString(),
  };
}

// =========================================================================
// 2. Live AI Context Files (`STUDIO_CONTEXT.md` + `AGENTS.md`)
// =========================================================================

function buildStudioContextMarkdown(state) {
  const project = state?.project || {};
  const bible = state?.bible || {};
  const assets = Array.isArray(state?.assets) ? state.assets : [];
  const episodes = Array.isArray(state?.episodes) ? state.episodes : [];
  const lens = project.workspaceLens || project.formatType || 'free_canvas';
  const visualStyle = [...new Set([bible.visualBible, project.styleBible].map((s) => String(s || '').trim()).filter(Boolean))].join('；');

  const lines = [
    `# OpenStudio Live Context — 《${project.title || '未命名项目'}》`,
    '',
    '> 自动同步文件：每次保存工作区自动更新。所有内置与外部 AI Agent 在创作、拆镜、写提示词前必须以本文件为实时真相源。',
    '',
    '## 项目基础信息',
    `- **项目 ID**：\`${project.id || 'unknown'}\``,
    `- **创作形态 (Lens)**：\`${lens}\` | **画幅**：\`${project.aspectRatio || '16:9'}\` | **题材**：${project.genre || bible.genre || '未指定'}`,
    `- **协同模式**：\`${project.mode || 'copilot'}\` | **Revision**：\`${state?.revision || 0}\` | **更新时间**：${project.updatedAt || new Date().toISOString()}`,
    '',
    '## 全剧世界观与视觉基准（下游生成自动继承）',
    `- **一句话核心梗概 (logline)**：${bible.logline || '（尚未填写）'}`,
    `- **题材主题与世界观 (worldBible)**：${bible.worldBible || '（尚未填写）'}`,
    `- **视觉与摄影圣经 (visualBible)**：${visualStyle || '（尚未填写）'}`,
    '',
    `## 项目资产库（共 ${assets.length} 项 — 提示词中用 \`@名称\` 绑定）`,
  ];

  if (assets.length === 0) {
    lines.push('- （暂无资产；可通过 `script_extract_assets` 或 `asset_upsert` 创建）');
  } else {
    const sorted = [...assets].sort((a, b) => {
      const la = a?.ownership === 'locked' ? 0 : 1;
      const lb = b?.ownership === 'locked' ? 0 : 1;
      return la - lb;
    });
    for (const a of sorted) {
      if (!a) continue;
      const scopeLabel = a.scope === 'shared' ? 'shared(跨项目共享)' : 'project(项目隔离)';
      const lockBadge = a.ownership === 'locked' ? ' **[LOCKED · 禁止修改]**' : ` [${a.ownership || 'agent_draft'}]`;
      const parts = [
        `**@${a.name || a.id}** (\`${a.kind || 'asset'}\` · ${scopeLabel})${lockBadge}`,
        a.role ? `定位：${a.role}` : null,
        a.visualAnchor ? `视觉锚点：${a.visualAnchor}` : null,
        a.voiceProfile ? `声线：${a.voiceProfile}` : null,
      ].filter(Boolean);
      lines.push(`- ${parts.join(' | ')}`);
    }
  }

  lines.push('', `## 分集与场次概览（共 ${episodes.length} 集）`);
  if (episodes.length === 0) {
    lines.push('- （暂无分集）');
  } else {
    for (const ep of episodes) {
      if (!ep) continue;
      const code = ep.code || ep.id || 'EP01';
      const breakdown = Array.isArray(ep.breakdown) ? ep.breakdown : [];
      const shots = Array.isArray(ep.shots) ? ep.shots : [];
      const lockedShots = shots.filter((s) => s?.ownership === 'locked').length;
      const nodes = Array.isArray(ep.canvasNodes) ? ep.canvasNodes : [];
      const scenePreview = breakdown
        .slice(0, 4)
        .map((sc) => sc.location || sc.heading)
        .filter(Boolean)
        .join(' / ');
      lines.push(
        `- **${code} · ${ep.title || '未命名分集'}**（\`episodes/${code}/script.md\`）| 场次 ${breakdown.length} | 分镜 ${shots.length}${lockedShots ? `（含 ${lockedShots} 锁定）` : ''} | 画布节点 ${nodes.length}`
      );
      if (ep.logline) lines.push(`  - 梗概：${ep.logline}`);
      if (scenePreview) lines.push(`  - 主要场景：${scenePreview}${breakdown.length > 4 ? ' …' : ''}`);
    }
  }

  return `${lines.join('\n')}\n`;
}

function buildAgentsPlaybookMarkdown(state) {
  const title = state?.project?.title || '未命名项目';
  return [
    `# AGENTS.md — OpenStudio External Agent Playbook (${title})`,
    '',
    '本工作区由 **OpenStudio (Auteur)** 本地透明文件系统管理，供 Claude Code / Codex / Grok / AGY / Cursor 等外部 Coding Agent 直接协同。',
    '',
    '## 1. 先读上下文（必做）',
    '- **`STUDIO_CONTEXT.md`**：实时同步的全剧世界观 (`worldBible`)、视觉圣经 (`visualBible`)、项目/共享资产 `@名称` 锚点及分集概览。',
    '- **`episodes/*/script.md`**：各分集纯文本/Markdown 剧本源文件。',
    '- **`assets/index.json` & `bible.json`**：结构化资产与策划圣经数据。',
    '',
    '## 2. 推荐通过 OpenStudio MCP 控制面操作',
    '- **MCP Streamable HTTP 端点**：`http://127.0.0.1:4789/mcp`（完整工具清单见 `http://127.0.0.1:4789/api/mcp/manifest`，共 51 个统一工具；需携带本地鉴权头 `Authorization: Bearer <token>`）。',
    '- **首选高层导演入口（推荐先调）**：',
    '  - `director_production_brief`：1 次只读调用获取全项目生产态势、定妆/锁定覆盖率、未出图清单与推荐下一步动作',
    '  - `episode_bootstrap_pipeline`：整集垂直编排（剧本拆解 → 资产抽取 → 可选停在定妆等待锁定 → 自动分镜同步画布 → 确定性自检）',
    '- **精细原子工具**：',
    '  - 剧本与资产：`script_ingest_and_split`、`script_extract_assets`、`asset_upsert`',
    '  - 分镜与画布：`script_generate_storyboard`、`canvas_batch_build`、`canvas_add_node`、`canvas_run_node`',
    '  - 质检与交付：`creative_audit`、`export_deliverable`、`workspace_get`',
    '',
    '## 3. 严格协同红线（MUST FOLLOW）',
    '1. **`ownership === "locked"` 绝对不可侵犯**：严禁修改、覆盖、删除、重跑或解锁任何已锁定（`locked`）的资产、分镜或画布节点。',
    '2. **继承世界观与视觉基准**：所有新增资产的 `visualAnchor` 以及分镜/画布的 `visualPrompt` / `videoPrompt` 必须继承 `STUDIO_CONTEXT.md` 中的 `worldBible` 与 `visualBible`，并使用 `@资产名称` 绑定主体。',
    '3. **优先走 MCP API 而非盲改 JSON**：直接修改 `workspace.json` 可能触发 revision 冲突或绕过 Co-pilot 审批/撤销栈；如需读取历史导出成品，查看 `exports/` 目录。',
    '',
  ].join('\n');
}

export function syncStudioContextFiles(workspaceDir, state) {
  if (!workspaceDir || !state || typeof state !== 'object') {
    return { ok: false };
  }
  try {
    const root = path.resolve(workspaceDir);
    fs.mkdirSync(root, { recursive: true });
    const studioContextPath = path.join(root, 'STUDIO_CONTEXT.md');
    const agentsMdPath = path.join(root, 'AGENTS.md');
    writeTextAtomic(studioContextPath, buildStudioContextMarkdown(state));
    writeTextAtomic(agentsMdPath, buildAgentsPlaybookMarkdown(state));
    return { ok: true, studioContextPath, agentsMdPath };
  } catch {
    return { ok: false };
  }
}

// =========================================================================
// 3. Unified Export History & OS Folder Reveal
// =========================================================================

function inferExportMetaFromFile(relPosix, fileName) {
  const ext = path.extname(fileName).toLowerCase();
  const epMatch = relPosix.match(/(EP\d+)/i);
  const episodeCode = epMatch ? epMatch[1].toUpperCase() : '';
  if (ext === '.mp4') return { format: 'mp4', label: 'MP4 实拍成片', episodeCode };
  if (ext === '.mp3') return { format: 'audio', label: 'MP3 混音音轨', episodeCode };
  if (ext === '.fcpxml' || ext === '.xml') return { format: 'fcpxml', label: 'FCPXML 工程', episodeCode };
  if (ext === '.zip') return { format: 'zip', label: 'ZIP 归档包', episodeCode };
  if (ext === '.md') return { format: 'bible_pack', label: '制片圣经总包', episodeCode };
  if (ext === '.json') {
    if (fileName === 'draft_content.json' || relPosix.toLowerCase().includes('jianying')) {
      return { format: 'jianying', label: '剪映草稿', episodeCode };
    }
    if (fileName === 'manifest.json' || relPosix.toLowerCase().includes('images')) {
      return { format: 'images', label: '图片资产包', episodeCode };
    }
    return { format: 'json', label: 'JSON 导出文件', episodeCode };
  }
  return { format: ext.replace(/^\./, '') || 'file', label: '导出文件', episodeCode };
}

function normalizeExportEntry(raw, exportsRoot) {
  const item = raw && typeof raw === 'object' ? raw : {};
  const filePath = item.filePath ? path.resolve(String(item.filePath)) : '';
  const contained = Boolean(filePath && isWithinOrEqual(filePath, exportsRoot));
  let exists = false;
  let sizeBytes = Number(item.sizeBytes || 0);

  if (contained && fs.existsSync(filePath)) {
    try {
      const st = fs.statSync(filePath);
      exists = st.isFile() || st.isDirectory();
      if (st.isFile()) sizeBytes = st.size;
    } catch {
      exists = false;
    }
  }

  const fileName = String(item.fileName || (filePath ? path.basename(filePath) : '')).trim();
  const relPosix =
    contained && filePath
      ? path.relative(exportsRoot, filePath).split(path.sep).join('/')
      : fileName;
  const downloadUrl =
    String(item.downloadUrl || '').trim() || (relPosix ? `/exports/${relPosix}` : '');

  return {
    id: String(item.id || `exp_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`),
    format: String(item.format || 'file').toLowerCase(),
    label: String(item.label || item.format || '导出文件'),
    fileName,
    filePath,
    downloadUrl,
    sizeBytes: Number.isFinite(sizeBytes) ? sizeBytes : 0,
    durationSec: Number(item.durationSec || 0) || 0,
    itemCount: Number(item.itemCount || 0) || 0,
    episodeCode: String(item.episodeCode || ''),
    note: String(item.note || ''),
    createdAt: String(item.createdAt || new Date().toISOString()),
    exists,
  };
}

export function listProjectExports(workspaceDir) {
  if (!workspaceDir) return [];
  const exportsRoot = path.resolve(workspaceDir, 'exports');
  if (!fs.existsSync(exportsRoot)) return [];

  const historyFile = path.join(exportsRoot, EXPORT_HISTORY_FILE);
  const rawHistory = readJsonArraySafe(historyFile);
  const merged = [];
  const seenPaths = new Set();

  for (const raw of rawHistory) {
    if (!raw || typeof raw !== 'object') continue;
    const norm = normalizeExportEntry(raw, exportsRoot);
    merged.push(norm);
    if (norm.filePath) seenPaths.add(normalizeForCompare(norm.filePath));
  }

  const registerDiskFile = (fullPath, relPosix) => {
    const key = normalizeForCompare(fullPath);
    if (seenPaths.has(key)) return;
    let st;
    try {
      st = fs.statSync(fullPath);
    } catch {
      return;
    }
    if (!st.isFile()) return;
    seenPaths.add(key);

    const fileName = path.basename(fullPath);
    const inferred = inferExportMetaFromFile(relPosix, fileName);
    const id = `disk_${crypto.createHash('sha1').update(relPosix).digest('hex').slice(0, 12)}`;
    merged.push({
      id,
      format: inferred.format,
      label: inferred.label,
      fileName,
      filePath: fullPath,
      downloadUrl: `/exports/${relPosix}`,
      sizeBytes: st.size,
      durationSec: 0,
      itemCount: 0,
      episodeCode: inferred.episodeCode,
      note: '本地 exports 目录已有文件',
      createdAt: st.mtime.toISOString(),
      exists: true,
    });
  };

  try {
    const entries = fs.readdirSync(exportsRoot, { withFileTypes: true });
    for (const ent of entries) {
      if (!ent || ent.name === EXPORT_HISTORY_FILE || ent.name.includes('.tmp-')) continue;
      const fullPath = path.resolve(exportsRoot, ent.name);
      if (!isStrictSubpath(fullPath, exportsRoot)) continue;

      if (ent.isFile()) {
        const ext = path.extname(ent.name).toLowerCase();
        if (DISCOVERABLE_EXPORT_EXTS.has(ext)) {
          registerDiskFile(fullPath, ent.name);
        }
      } else if (ent.isDirectory()) {
        // Discover JianYing draft_content.json or Image Bundle manifest.json inside direct subdirs
        for (const subFile of ['draft_content.json', 'manifest.json']) {
          const nested = path.resolve(fullPath, subFile);
          if (isStrictSubpath(nested, exportsRoot) && fs.existsSync(nested)) {
            registerDiskFile(nested, `${ent.name}/${subFile}`);
          }
        }
      }
    }
  } catch {
    // ignore unreadable directory entries
  }

  merged.sort((a, b) => {
    const ta = Date.parse(a.createdAt) || 0;
    const tb = Date.parse(b.createdAt) || 0;
    return tb - ta;
  });

  return merged;
}

export function recordProjectExport(workspaceDir, entry) {
  if (!workspaceDir) {
    throw new Error('workspaceDir is required');
  }
  const exportsRoot = path.resolve(workspaceDir, 'exports');
  fs.mkdirSync(exportsRoot, { recursive: true });
  const historyFile = path.join(exportsRoot, EXPORT_HISTORY_FILE);

  const normalized = normalizeExportEntry(entry, exportsRoot);
  const existing = readJsonArraySafe(historyFile).filter((e) => e && e.id !== normalized.id);
  const next = [normalized, ...existing].slice(0, MAX_EXPORT_HISTORY);
  writeJsonAtomic(historyFile, next);

  return {
    ok: true,
    entry: normalized,
    exports: listProjectExports(workspaceDir),
  };
}

export function deleteProjectExport(workspaceDir, exportId, removeFile = true) {
  const targetId = String(exportId || '').trim();
  if (!workspaceDir || !targetId) {
    return { ok: false, deletedId: targetId, deletedFile: false, exports: [] };
  }

  const exportsRoot = path.resolve(workspaceDir, 'exports');
  const historyFile = path.join(exportsRoot, EXPORT_HISTORY_FILE);
  const rawHistory = readJsonArraySafe(historyFile);
  const allExports = listProjectExports(workspaceDir);

  const target =
    rawHistory.find((e) => e && e.id === targetId) ||
    allExports.find((e) => e && e.id === targetId) ||
    null;

  const nextHistory = rawHistory.filter((e) => e && e.id !== targetId);
  if (nextHistory.length !== rawHistory.length) {
    writeJsonAtomic(historyFile, nextHistory);
  }

  let deletedFile = false;
  if (removeFile === true && target?.filePath) {
    const full = path.resolve(String(target.filePath));
    if (
      isStrictSubpath(full, exportsRoot) &&
      path.basename(full) !== EXPORT_HISTORY_FILE &&
      fs.existsSync(full)
    ) {
      try {
        const st = fs.statSync(full);
        if (st.isFile()) {
          fs.unlinkSync(full);
          deletedFile = true;
        }
      } catch {
        deletedFile = false;
      }
    }
  }

  return {
    ok: Boolean(target),
    deletedId: targetId,
    deletedFile,
    exports: listProjectExports(workspaceDir),
  };
}

export function revealInOsExplorer(targetPath, workspaceDir) {
  if (!workspaceDir) {
    return { ok: false, error: '缺少有效工作区目录' };
  }

  const wsRoot = path.resolve(workspaceDir);
  const exportsDir = path.resolve(wsRoot, 'exports');
  const resolved = targetPath ? path.resolve(String(targetPath)) : exportsDir;

  if (!isWithinOrEqual(resolved, wsRoot)) {
    return { ok: false, error: '路径超出当前工作区安全范围，已拒绝打开' };
  }

  if (!fs.existsSync(resolved)) {
    if (normalizeForCompare(resolved) === normalizeForCompare(exportsDir)) {
      fs.mkdirSync(exportsDir, { recursive: true });
    } else {
      return { ok: false, error: '目标文件或目录不存在' };
    }
  }

  let isDir = false;
  try {
    isDir = fs.statSync(resolved).isDirectory();
  } catch {
    return { ok: false, error: '无法读取目标路径状态' };
  }

  try {
    let child;
    if (process.platform === 'win32') {
      child = spawn('explorer.exe', isDir ? [resolved] : ['/select,', resolved], {
        detached: true,
        stdio: 'ignore',
      });
    } else if (process.platform === 'darwin') {
      child = spawn('open', isDir ? [resolved] : ['-R', resolved], {
        detached: true,
        stdio: 'ignore',
      });
    } else {
      child = spawn('xdg-open', [isDir ? resolved : path.dirname(resolved)], {
        detached: true,
        stdio: 'ignore',
      });
    }
    child.on('error', () => {
      // ignore background GUI launch error
    });
    child.unref();
  } catch (err) {
    return { ok: false, error: err?.message || '无法拉起系统文件管理器' };
  }

  return { ok: true, revealedPath: resolved };
}
