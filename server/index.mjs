import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createBlankWorkspace, createSeedWorkspace, normalizeWorkspaceLens } from './seed.mjs';
import {
  loadAgentConfig,
  saveAgentConfig,
  sanitizeAgentConfig,
  testAgentConnection,
  runDirectorAgentTurn,
  collectCanvasVisionImages,
} from './agentRuntime.mjs';
import {
  loadMediaProviderConfig,
  saveMediaProviderConfig,
  sanitizeMediaProviderConfig,
  testMediaProvider,
  executeMediaNode,
  invokeCustomPlugin,
} from './mediaProvider.mjs';
import {
  loadModelRegistry,
  sanitizeModelRegistry,
  upsertChannel,
  deleteChannel,
  testChannel,
  upsertCustomModel,
  deleteCustomModel,
  testCustomModel,
  setDefaultModel,
  findCustomModel,
  getMergedModels,
  executeRegisteredCustomModel,
} from './customModelRegistry.mjs';
import {
  exportRealFfmpegMp4,
  exportImageBundle,
  exportAudioBundle,
  exportJianyingDraftBundle,
  parseCubeLut,
  exportAudioStemsWav,
  exportCameraDispatchPack,
  exportBlenderCameraScript,
} from './ffmpegExporter.mjs';
import { executeCommand } from './commandService.mjs';
import { handleMcpHttpRequest } from './mcpProtocol.mjs';
import { PROJECT_TEMPLATES, SKILL_MARKETPLACE } from './templates.mjs';
import { buildMcpManifest, buildOpenApiSpec } from './openapi.mjs';
import {
  MODEL_CAPABILITIES,
  analyzeAdaptationReference,
  buildCallSheetMarkdown,
  buildSceneRoutingBoard,
  buildStripboard,
  generateBatchEpisodes,
  hydrateEpisodeIfEmpty,
  mapSceneRouteToShotConfig,
  SCENE_PRODUCTION_ROUTES,
} from './series.mjs';
import {
  ensureProjectDirs,
  flushProjectAtomic,
  loadProjectStateAtomic,
  withFileLock,
} from './storage/atomicFs.mjs';
import {
  ensureEpisodeScenes,
  projectBreakdownFromScenes,
  sliceScriptToScenes,
} from './sceneModel.mjs';
import { createLocalSqliteFsStorage } from './storage/studioDb.mjs';
import { createMediaPoolService } from './mediaPool.mjs';
import { MODEL_CAPABILITIES_2026, resolveSmartModelRoute } from './smartRouter.mjs';
import {
  checkShotCircuitBreaker,
  estimateShotCost,
  summarizeEpisodeBudget,
  markDependentShotsDirty,
} from './costTracker.mjs';
import {
  resolveCharacterVoiceBinding,
  synthesizeCharacterDialogue,
  executeLipSyncTask,
  probeLocalOnboardingEnv,
} from './lipsyncProvider.mjs';
import {
  BUILTIN_SKILL_PACKS,
  exportSkillPack,
  validateAndNormalizeSkillPack,
  mergeSkillsIntoList,
} from './skillPackService.mjs';
import { checkAppUpdate, getLocalAppVersion } from './appUpdater.mjs';
import { createBatchJobQueue } from './jobQueue.mjs';
import { VISUAL_STYLE_PRESETS, findStylePreset } from './stylePresets.mjs';
import { splitNovelWithLlm } from './novelSplitter.mjs';
import { getFfmpegBin } from './ffmpegBinary.mjs';
import {
  HYBRID_VFX_OPS,
  triageEpisodeHybridShots,
  compileHybridV2vPrompt,
  buildVfxPullSheet,
  buildShootingList,
  buildDualTrackFcpxml,
  buildOpenTimelineIo,
  parseNleTimelineToShots,
  extractLiveBridgeFrames,
  computeHandleTrimWindow,
  trimPlateWithHandles,
  buildAiProvenanceReport,
  diffNleTimelineAgainstEpisode,
  applyNleTimelineDiff,
} from './hybridPipeline.mjs';
import {
  STUDIO_DIRECTORY_TIERS,
  loadNasConfig,
  saveNasConfig,
  translateNasPath,
  initStudioDirectoryTree,
  scanWatchFolder,
  generateProxyClip,
} from './nasStorageService.mjs';
import {
  CONCEPT_CATEGORIES,
  ensureConceptBoard,
  addConceptCard,
  updateConceptCard,
  deleteConceptCard,
  promoteConceptCardToAsset,
  recordAssetLookdevVersion,
  approveAssetLookdevVersion,
  buildGroupedStripboard,
  buildLookbookPack,
} from './conceptLookdevService.mjs';
import {
  detectLanIpv4Addresses,
  createLanReviewSession,
  getLanReviewSession,
  listActiveLanReviewSessions,
  revokeLanReviewSession,
  verifyLanReviewPin,
  buildNleMarkersExport,
  renderLanReviewHtml,
} from './lanReviewService.mjs';
import {
  CREW_ROLES,
  discoverAllOpenSkills,
  saveProjectSkillFile,
  deleteProjectSkillFile,
  loadSkillPreferences,
  saveSkillPreferences,
  composeSpecialistPrompt,
} from './openSkillsEngine.mjs';
import { parseLocalDocumentFile } from './docParser.mjs';
import {
  extractIndustrialBreakdown,
  ingestAndSplitScript,
} from './scriptPipeline.mjs';
import { executeTextLikeCanvasNode, isTextLikeNodeType } from './textNodeExecutor.mjs';
import {
  discoverLocalCliAgents,
  getLocalCliAgentModels,
  pickDefaultLocalCliAgent,
  runLocalCliAgentText,
  runLocalCliCoworkTurn,
  syncLocalAgentMcpConfig,
} from './localCliAgents.mjs';
import {
  getSharedAssetsDir,
  loadSharedAssets,
  saveSharedAsset,
  deleteSharedAsset,
  promoteAssetToShared,
  instantiateSharedAsset,
  syncStudioContextFiles,
  listProjectExports,
  recordProjectExport,
  deleteProjectExport,
  revealInOsExplorer,
} from './sharedLibrary.mjs';
import {
  loadOrCreateAuthToken,
  rotateAuthToken,
  isAllowedHostHeader,
  evaluateOrigin,
  buildCorsHeaders,
  isRequestAuthorized,
  canBootstrapLocalSession,
  buildAuthCookieHeader,
} from './auth.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');
const WORKSPACES_BASE = path.resolve(
  process.env.OPENSTUDIO_DATA_DIR ||
    process.env.AUTEUR_WORKSPACES_BASE ||
    path.join(PROJECT_ROOT, 'workspaces')
);
const DIST_DIR = path.resolve(process.env.OPENSTUDIO_DIST_DIR || path.join(PROJECT_ROOT, 'dist'));
const PORT = Number(process.env.OPENSTUDIO_PORT || process.env.AUTEUR_PORT || 4789);

fs.mkdirSync(WORKSPACES_BASE, { recursive: true });
let studioAuth = loadOrCreateAuthToken(WORKSPACES_BASE);

const storage = createLocalSqliteFsStorage({ workspacesBase: WORKSPACES_BASE });
storage.init();
storage.rebuildIndexFromDisk(WORKSPACES_BASE);
const mediaPool = createMediaPoolService({
  storage,
  resolveFfmpegPath: () => 'ffmpeg',
});

function formatMediaPoolFolderDto(f) {
  if (!f) return null;
  return {
    id: f.id,
    projectId: f.project_id ?? f.projectId ?? '',
    label: f.label || path.basename(f.root_path || f.rootPath || ''),
    rootPath: f.root_path ?? f.rootPath ?? '',
    online: Boolean(f.online ?? true),
    fileCount: Number(f.file_count ?? f.fileCount ?? 0),
    totalBytes: Number(f.total_bytes ?? f.totalBytes ?? 0),
    lastScannedAt: f.last_scanned_at ?? f.lastScannedAt ?? undefined,
  };
}

function formatMediaPoolItemDto(it) {
  if (!it) return null;
  const thumbRel = it.thumb_rel ?? it.thumbRel ?? null;
  return {
    id: it.id,
    projectId: it.project_id ?? it.projectId ?? '',
    folderId: it.folder_id ?? it.folderId ?? '',
    relPath: it.rel_path ?? it.relPath ?? '',
    absPath: it.abs_path ?? it.absPath ?? '',
    name: it.name || '',
    ext: it.ext || '',
    kind: it.kind || 'other',
    sizeBytes: Number(it.size_bytes ?? it.sizeBytes ?? 0),
    mtimeMs: Number(it.mtime_ms ?? it.mtimeMs ?? 0),
    durationSec: it.duration_sec ?? it.durationSec ?? null,
    width: it.width ?? null,
    height: it.height ?? null,
    codec: it.codec ?? null,
    thumbUrl: thumbRel ? `/api/media-pool/thumb/${encodeURIComponent(thumbRel)}` : null,
    streamUrl: `/api/media-pool/stream/${encodeURIComponent(it.id)}`,
    online: Boolean(it.online ?? true),
  };
}

const sseClients = new Set();
const activeStreamTurns = new Map();
let latestStreamTurnId = null;
let isFlushing = false;
let activeProjectId = '';
let activeWorkspaceDir = '';
let state = ensureInitialProjects();

function ensureWorkspaceDirs(dir) {
  ensureProjectDirs(dir);
}

function applyHistoryCountsToState(ws, projId) {
  if (!ws || !projId) return ws;
  try {
    const counts = storage.getHistoryCounts(projId);
    ws.canUndo = Boolean(counts?.canUndo);
    ws.canRedo = Boolean(counts?.canRedo);
  } catch {
    // ignore storage lookup errors during bootstrap
  }
  return ws;
}

function normalizeState(ws, dir) {
  ws.project.workspaceDir = dir;
  if (!ws.project.activeAgentConnector) ws.project.activeAgentConnector = 'agy';
  if (!ws.project.formatType) ws.project.formatType = 'short_drama';
  if (!ws.project.workspaceLens) {
    ws.project.workspaceLens = normalizeWorkspaceLens(ws.project.formatType, 'short_drama');
  }
  if (!ws.project.tier) ws.project.tier = '量产精品档';
  if (typeof ws.revision !== 'number' || !Number.isFinite(ws.revision)) ws.revision = 1;
  if (!Array.isArray(ws.pendingApprovals)) ws.pendingApprovals = [];
  if (typeof ws.canRedo !== 'boolean') ws.canRedo = false;
  if (!ws.bible) {
    const fallback = createSeedWorkspace(dir, { id: ws.project.id, title: ws.project.title });
    ws.bible = fallback.bible;
  }
  if (!ws.plugins) {
    const fallback = createSeedWorkspace(dir, { id: ws.project.id, title: ws.project.title });
    ws.plugins = fallback.plugins;
  }
  for (const ep of ws.episodes || []) {
    if (!ep.breakdown) ep.breakdown = [];
    if (!ep.canvasNodes) ep.canvasNodes = [];
    if (!ep.canvasEdges) ep.canvasEdges = [];
    if (!ep.audioClips) ep.audioClips = [];
    if (!Array.isArray(ep.reviewAnnotations)) ep.reviewAnnotations = [];
    if (!Array.isArray(ep.reviewDiffs)) ep.reviewDiffs = [];
    if (!ep.subtitleStyle) ep.subtitleStyle = 'cinema';
    if (!ep.colorGrade) ep.colorGrade = 'Anamorphic Teal & Amber';
    if (!ep.productionTier) ep.productionTier = 'hook_free';
    if (!ep.reviewStatus) ep.reviewStatus = 'draft';
    if (!ep.arc) ep.arc = '第一卷 · 主线开篇';
    ensureEpisodeScenes(ep, ws.assets || []);
    if (!ep.consistencyLock) {
      ep.consistencyLock = {
        locked: true,
        characterIds: (ws.assets || []).filter((a) => a.kind === 'character').map((a) => a.id),
        sceneIds: (ws.assets || []).filter((a) => a.kind === 'scene').map((a) => a.id),
        stylePrompt: ws.project?.styleBible || '',
      };
    }
  }
  if (!ws.adaptations) ws.adaptations = [];
  return ws;
}

function loadProjectFromDir(dir, seedOptions = {}) {
  ensureWorkspaceDirs(dir);
  const parsed = loadProjectStateAtomic(dir);
  if (parsed && typeof parsed === 'object') {
    const normalized = normalizeState(parsed, dir);
    const projId = String(seedOptions.id || normalized.project?.id || path.basename(dir));
    if (normalized.project && !normalized.project.id) {
      normalized.project.id = projId;
    }
    return applyHistoryCountsToState(normalized, projId);
  }
  const seeded = createSeedWorkspace(dir, seedOptions);
  const projId = String(seedOptions.id || seeded.project?.id || path.basename(dir));
  flushWorkspace(seeded, dir, { projectId: projId });
  return applyHistoryCountsToState(seeded, projId);
}

function createStandbyState() {
  const nowIso = new Date().toISOString();
  return {
    revision: 0,
    canUndo: false,
    canRedo: false,
    project: {
      id: '__standby__',
      title: 'OpenStudio',
      subtitle: '',
      genre: '',
      tier: '空白工程',
      aspectRatio: '16:9',
      formatType: 'short_drama',
      workspaceLens: 'short_drama',
      mode: 'copilot',
      activeEpisodeId: 'ep01',
      activeAgentConnector: 'agy',
      workspaceDir: '',
      updatedAt: nowIso,
    },
    bible: {
      logline: '',
      tone: '',
      visualStyle: '',
      styleBible: '',
      worldRules: [],
      arcOutline: [],
    },
    assets: [],
    episodes: [
      {
        id: 'ep01',
        code: 'EP01',
        title: '第 1 集',
        arc: '',
        scriptMd: '',
        scenes: [],
        breakdown: [],
        shots: [],
        canvasNodes: [],
        canvasEdges: [],
        audioClips: [],
        reviewAnnotations: [],
        reviewDiffs: [],
        subtitleStyle: 'cinema',
        colorGrade: '',
        productionTier: 'hook_free',
        reviewStatus: 'draft',
        consistencyLock: {
          locked: true,
          characterIds: [],
          sceneIds: [],
          stylePrompt: '',
        },
      },
    ],
    adaptations: [],
    skills: [],
    jobs: [],
    chat: [],
    memoryMd: '',
  };
}

function ensureInitialProjects() {
  const existing = listAllProjects();
  for (const proj of existing) {
    const dir = storage.getProjectRootDir(proj.id);
    if (
      dir &&
      (fs.existsSync(path.join(dir, 'workspace.json')) || fs.existsSync(path.join(dir, 'project.json')))
    ) {
      const loaded = loadProjectFromDir(dir, { id: proj.id });
      activeProjectId = proj.id;
      activeWorkspaceDir = dir;
      applyHistoryCountsToState(loaded, activeProjectId);
      try {
        syncStudioContextFiles(dir, loaded);
      } catch {
        // ignore context sync errors on bootstrap
      }
      return loaded;
    }
  }

  // Fresh install or all local projects deleted: keep workspace 100% clean (0 auto-seeded projects).
  activeProjectId = '';
  activeWorkspaceDir = '';
  return createStandbyState();
}

function listAllProjects() {
  return storage.listIndexedProjects();
}

function switchActiveProject(projectId) {
  const rawId = String(projectId || '').trim();
  const safeId = rawId.replace(/[^a-zA-Z0-9._-]/g, '');
  if (!safeId) {
    throw new Error('Project ID is required');
  }
  const dir = storage.getProjectRootDir(safeId);
  if (
    !dir ||
    (!fs.existsSync(path.join(dir, 'workspace.json')) && !fs.existsSync(path.join(dir, 'project.json')))
  ) {
    throw new Error(`Project not found: ${safeId}`);
  }
  activeProjectId = safeId;
  activeWorkspaceDir = dir;
  state = loadProjectFromDir(dir, { id: safeId });
  if (state.project) {
    state.project.id = safeId;
    state.project.workspaceDir = dir;
  }
  applyHistoryCountsToState(state, safeId);
  try {
    syncStudioContextFiles(dir, state);
  } catch {
    // ignore context sync errors on project switch
  }
  broadcastState('project_switched', { actor: 'human', revision: state.revision });
  return state;
}

function resolveProjectIdForFlush(target, dir) {
  if (target === state && activeProjectId) return activeProjectId;
  return String(target?.project?.id || path.basename(dir) || activeProjectId || 'project');
}

function flushWorkspace(target = state, dir = activeWorkspaceDir, options = {}) {
  if (!target || !dir) return;
  const projId = String(options?.projectId || resolveProjectIdForFlush(target, dir));
  if (!projId || projId === '__standby__') return;
  isFlushing = true;
  try {
    const counts = storage.getHistoryCounts(projId);
    target.canUndo = Boolean(counts?.canUndo);
    target.canRedo = Boolean(counts?.canRedo);
    if (target.project) {
      target.project.updatedAt = new Date().toISOString();
    }

    const lockTarget = path.join(dir, '.workspace');
    withFileLock(lockTarget, () => {
      flushProjectAtomic(dir, target, {
        dirtyEpisodeIds: options?.dirtyEpisodeIds,
      });
    });

    try {
      syncStudioContextFiles(dir, target);
    } catch {
      // non-fatal context markdown sync
    }

    storage.indexProjectFromState(
      projId,
      dir,
      target,
      options?.isLinked !== undefined ? { isLinked: options.isLinked } : undefined
    );
  } finally {
    setTimeout(() => {
      isFlushing = false;
    }, 150);
  }
}

function pushUndo(meta = {}) {
  if (!state || !activeProjectId) return;
  const counts = storage.pushUndoSnapshot(activeProjectId, state, {
    actor: meta?.actor || state?.lastActor || 'human',
    reason: meta?.reason || '',
    revision: Number(meta?.revision ?? state?.revision ?? 0),
  });
  state.canUndo = Boolean(counts?.canUndo);
  state.canRedo = Boolean(counts?.canRedo);
}

const SKIP_AUDIT_REASONS = new Set(['sync', 'job_progress', 'agent_user_msg']);

function buildAuditSummary(reason, meta = {}) {
  if (meta?.summary) return String(meta.summary);
  const touched = Array.isArray(meta?.touchedNodeIds) && meta.touchedNodeIds.length > 0
    ? ` (${meta.touchedNodeIds.slice(0, 4).join(', ')})`
    : '';
  const labels = {
    project_created: `新建项目「${state?.project?.title || activeProjectId}」`,
    project_linked: `链接本地文件夹「${state?.project?.title || activeProjectId}」(${activeWorkspaceDir})`,
    project_switched: `切换项目至「${state?.project?.title || activeProjectId}」`,
    project_updated: `更新项目信息「${state?.project?.title || activeProjectId}」`,
    mode_changed: `切换协同模式为 ${state?.project?.mode || 'copilot'}`,
    undo: `撤销工作区快照 (rev ${state?.revision || 0})`,
    redo: `重做工作区快照 (rev ${state?.revision || 0})`,
    canvas_node_added: `新增画布节点${touched}`,
    canvas_node_updated: `更新画布节点${touched}`,
    canvas_updated: '更新画布拓扑与连线',
    canvas_auto_layout: '执行画布自动拓扑排布',
    canvas_node_media_uploaded: `上传画布节点媒体${touched}`,
    asset_created: '新建项目资产',
    asset_updated: '更新项目资产',
    asset_promoted_shared: '提升项目资产至跨项目共享库',
    shared_asset_used: '从跨项目共享库引用/克隆资产',
    global_asset_imported: '从跨项目全局资产库复用资产',
    approval_requested: `Co-pilot 待审批：${meta?.toolName || ''} (${meta?.approvalId || ''})`,
    approval_resolved: `人类已批准执行：${meta?.toolName || ''} (${meta?.approvalId || ''})`,
    export_done: '导出交付物完成',
    agent_reply: '导演 Agent 完成一轮编排',
    agent_chat: '本地 Coding Agent 完成 Cowork 导演协作',
    review_annotation_deleted: '删除审片批注',
    review_diff_resolved: '审片修订采纳 / 回退',
  };
  if (labels[reason]) return labels[reason];
  if (String(reason || '').startsWith('cmd_')) {
    return `执行统一控制面命令 ${meta?.toolName || reason.slice(4)}${touched}`;
  }
  return `${reason}${touched}`;
}

function syncApprovalFromBroadcast(reason, meta = {}) {
  try {
    if (reason === 'approval_requested' && meta?.approvalId) {
      const item = (state?.pendingApprovals || []).find((p) => p.id === meta.approvalId);
      if (item) {
        storage.recordApproval({
          id: item.id,
          projectId: activeProjectId,
          tool: item.tool,
          args: item.args,
          actor: item.actor || meta.actor || 'agent',
          summary: item.summary,
          incursCost: Boolean(item.incursCost),
          status: 'pending',
          createdAt: item.createdAt,
        });
      }
    } else if (reason === 'approval_resolved' && meta?.approvalId) {
      storage.resolveApprovalLog(meta.approvalId, 'approved', meta.actor || 'human');
    }
  } catch {
    // never interrupt broadcast on approval log failure
  }
}

function syncApprovalFromCommandResult(result, resolvedBy = 'human') {
  if (!result || typeof result !== 'object') return;
  try {
    if (result.pendingApproval && result.approvalId) {
      const item = (state?.pendingApprovals || []).find((p) => p.id === result.approvalId);
      if (item) {
        storage.recordApproval({
          id: item.id,
          projectId: activeProjectId,
          tool: item.tool,
          args: item.args,
          actor: item.actor || result.actor || 'agent',
          summary: item.summary,
          incursCost: Boolean(item.incursCost),
          status: 'pending',
          createdAt: item.createdAt,
        });
      }
    } else if (result.approvalId && (result.decision === 'approved' || result.decision === 'rejected')) {
      storage.resolveApprovalLog(result.approvalId, result.decision, resolvedBy);
    }
  } catch {
    // best-effort approval audit persistence
  }
}

function broadcast(event, payload) {
  const line = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(line);
    } catch {
      sseClients.delete(res);
    }
  }
}

function broadcastState(reason = 'sync', meta = {}) {
  syncApprovalFromBroadcast(reason, meta);
  if (reason && !SKIP_AUDIT_REASONS.has(reason)) {
    try {
      storage.recordAudit({
        projectId: activeProjectId,
        actor: meta?.actor || state?.lastActor || 'human',
        toolName: meta?.toolName || reason,
        summary: buildAuditSummary(reason, meta),
        status: meta?.status || (reason === 'approval_requested' ? 'pending_approval' : 'ok'),
        revision: Number(meta?.revision ?? state?.revision ?? 0),
        touchedNodeIds: Array.isArray(meta?.touchedNodeIds) ? meta.touchedNodeIds : [],
      });
    } catch {
      // never interrupt SSE broadcast on audit log failure
    }
  }
  broadcast('workspace', { reason, activeProjectId, state, ...meta });
}

function bumpRevision() {
  state.revision = Number(state.revision || 0) + 1;
  return state.revision;
}

function probeAudioDurationSec(filePath) {
  try {
    const out = execFileSync(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        filePath,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'], timeout: 8000, windowsHide: true }
    );
    const dur = Number(out.toString('utf8').trim());
    return Number.isFinite(dur) && dur > 0 ? Number(dur.toFixed(2)) : 0;
  } catch {
    return 0;
  }
}

function createProjectInternal(body = {}) {
  const slugBase = String(body.title || 'project')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  const projectId = `${slugBase || 'proj'}-${Date.now().toString(36).slice(-4)}`;
  const dir = path.join(WORKSPACES_BASE, projectId);
  const useBlank = body.blank === true || (body.blank !== false && !body.templateId);
  const resolvedLens = useBlank
    ? normalizeWorkspaceLens(body.workspaceLens || body.formatType, 'free_canvas')
    : normalizeWorkspaceLens(body.workspaceLens || body.formatType, 'short_drama');

  const created = useBlank
    ? createBlankWorkspace(dir, {
        id: projectId,
        title: body.title || '未命名创作项目',
        workspaceLens: resolvedLens,
        aspectRatio: body.aspectRatio,
        formatType: body.formatType || resolvedLens,
        targetEpisodes: body.targetEpisodes,
        tier: body.tier,
        genre: body.genre,
        logline: body.logline,
        styleBible: body.styleBible,
        activeAgentConnector: body.activeAgentConnector || state?.project?.activeAgentConnector,
        importedText: body.importedText,
      })
    : createSeedWorkspace(dir, {
        id: projectId,
        title: body.title || '未命名新剧',
        templateId: body.templateId,
        workspaceLens: resolvedLens,
        aspectRatio: body.aspectRatio,
        formatType: body.formatType,
        tier: body.tier,
        genre: body.genre,
        logline: body.logline,
        styleBible: body.styleBible,
        importedText: body.importedText,
      });

  if (body.workbenchConfig && typeof body.workbenchConfig === 'object' && created?.project) {
    created.project.workbenchConfig = body.workbenchConfig;
  }

  activeProjectId = projectId;
  activeWorkspaceDir = dir;
  state = created;
  flushWorkspace(created, dir, { projectId, isLinked: false });
  return {
    projectId,
    state,
    projects: listAllProjects(),
  };
}

function performUndo() {
  const restored = storage.popUndoSnapshot(activeProjectId, state, {
    actor: 'human',
    reason: 'undo',
    revision: Number(state?.revision || 0),
  });
  if (!restored || !restored.state) {
    applyHistoryCountsToState(state, activeProjectId);
    return { ok: false, code: 'NOTHING_TO_UNDO', error: '没有可撤销的历史快照', state };
  }
  state = normalizeState(restored.state, activeWorkspaceDir);
  state.canUndo = Boolean(restored.counts?.canUndo);
  state.canRedo = Boolean(restored.counts?.canRedo);
  bumpRevision();
  flushWorkspace();
  broadcastState('undo', { actor: 'human', revision: state.revision });
  return { ok: true, state };
}

function performRedo() {
  const restored = storage.popRedoSnapshot(activeProjectId, state, {
    actor: 'human',
    reason: 'redo',
    revision: Number(state?.revision || 0),
  });
  if (!restored || !restored.state) {
    applyHistoryCountsToState(state, activeProjectId);
    return { ok: false, code: 'NOTHING_TO_REDO', error: '没有可重做的历史快照', state };
  }
  state = normalizeState(restored.state, activeWorkspaceDir);
  state.canUndo = Boolean(restored.counts?.canUndo);
  state.canRedo = Boolean(restored.counts?.canRedo);
  bumpRevision();
  flushWorkspace();
  broadcastState('redo', { actor: 'human', revision: state.revision });
  return { ok: true, state };
}

function performJobAction({ jobId, action, model }) {
  const job = (state.jobs || []).find((j) => j.id === jobId);
  if (!job) {
    return { ok: false, code: 'NOT_FOUND', error: `Job not found: ${jobId}` };
  }
  if (action === 'cancel') {
    job.status = 'cancelled';
    const t = activeJobTimers.get(jobId);
    if (t) {
      clearInterval(t);
      activeJobTimers.delete(jobId);
    }
  } else if (action === 'retry') {
    if (model) job.model = model;
    job.status = 'queued';
    job.progress = 0;
    setTimeout(() => scheduleJobExecution(job.id), 250);
  } else if (action === 'mark_done') {
    job.status = 'done';
    job.progress = 100;
    job.detail = '人工确认外部任务已完成';
  }
  job.updatedAt = new Date().toISOString();
  bumpRevision();
  flushWorkspace();
  broadcastState('job_action', { revision: state.revision });
  return { ok: true, job };
}

function finalizeExportResult(res, fmt, ep, workspaceDir) {
  if (res && res.ok !== false && (res.filePath || res.path || res.downloadUrl)) {
    try {
      const targetPath = res.filePath || res.path || '';
      const fileName = res.fileName || (targetPath ? path.basename(targetPath) : '');
      const labelMap = {
        mp4: 'MP4 实拍成片',
        ffmpeg: 'MP4 实拍成片',
        audio: 'MP3 混音音轨',
        images: '图片资产包',
        jianying: '剪映草稿',
        fcpxml: '双轨 FCPXML 1.11',
        otio: 'OpenTimelineIO (.otio)',
        vfx_pull_sheet: 'AI-VFX 拉片单 (CSV)',
        shooting_list: '实拍通告单 (MD)',
        ai_provenance: '2026 AI 溯源合规披露表',
        lookbook: '概念美术 Lookbook 提案包 (HTML/MD)',
        stripboard_grouped: '顺场分组通告单 (CSV/MD)',
        nle_markers: 'Resolve / PR 时间线批注 Markers (CSV/EDL)',
        audio_stems: '4 轨专业声音 Stems (48kHz/24-bit WAV)',
        camera_dispatch: '现场机位调度包 (HTML/PDF)',
        blender_script: 'Blender 3D 机位脚本 (Beta)',
        bible_pack: '制片圣经总包',
      };
      const rec = recordProjectExport(workspaceDir, {
        format: fmt,
        label: labelMap[fmt] || fmt.toUpperCase(),
        fileName,
        filePath: targetPath,
        downloadUrl: res.downloadUrl || '',
        sizeBytes: Number(res.sizeBytes || res.totalBytes || 0),
        durationSec: Number(res.durationSec || 0),
        itemCount: Number(res.segmentCount || res.count || res.trackCount || res.shotCount || 0),
        episodeCode: ep?.code || '',
        note: res.note || '',
      });
      if (rec?.entry) {
        res.exportRecord = rec.entry;
      }
    } catch {
      // never fail export on history ledger write
    }
  }
  return res;
}

async function performExportDeliverable({
  format = 'jianying',
  episode,
  project = state.project,
  workspaceDir = activeWorkspaceDir,
  burnSubtitles = false,
  useShowLut = true,
  watermarkText = '',
}) {
  const ep = episode || getActiveEpisode();
  const fmt = String(format || 'jianying').toLowerCase();

  if (fmt === 'ffmpeg' || fmt === 'mp4') {
    const resolvedLut =
      useShowLut !== false && project?.showLutPath && fs.existsSync(project.showLutPath)
        ? project.showLutPath
        : '';
    const mp4 = await exportRealFfmpegMp4({
      episode: ep,
      workspaceDir,
      project,
      burnSubtitles: Boolean(burnSubtitles),
      lutPath: resolvedLut,
      watermarkText: String(watermarkText || '').trim(),
    });
    const extraTags = [];
    if (mp4.hasRealAudioMix) extraTags.push(`${mp4.audioTrackCount} 轨混音`);
    if (mp4.appliedLut) extraTags.push(`LUT: ${mp4.lutName}`);
    if (mp4.appliedWatermark) extraTags.push('取证水印');
    return finalizeExportResult(
      {
        ok: mp4.ok,
        format: fmt,
        path: mp4.filePath || '',
        filePath: mp4.filePath || '',
        fileName: mp4.fileName || '',
        downloadUrl: mp4.downloadUrl,
        srtUrl: mp4.srtUrl,
        shotCount: mp4.segmentCount || 0,
        segmentCount: mp4.segmentCount || 0,
        durationSec: mp4.durationSec || 0,
        sizeBytes: mp4.sizeBytes || 0,
        audioTrackCount: mp4.audioTrackCount || 0,
        hasRealAudioMix: Boolean(mp4.hasRealAudioMix),
        burnedSubtitles: Boolean(mp4.burnedSubtitles),
        appliedLut: Boolean(mp4.appliedLut),
        lutName: mp4.lutName || null,
        appliedWatermark: Boolean(mp4.appliedWatermark),
        resolution: mp4.resolution,
        note: mp4.ok
          ? `FFmpeg 实拍成片已合成 (${mp4.segmentCount} 段 · ${mp4.durationSec}s · ${Math.round((mp4.sizeBytes || 0) / 1024)}KB${extraTags.length ? ` · ${extraTags.join(' · ')}` : ''})`
          : mp4.error,
        error: mp4.ok ? undefined : mp4.error,
      },
      fmt,
      ep,
      workspaceDir
    );
  }

  if (fmt === 'images') {
    const imgRes = await exportImageBundle({ episode: ep, workspaceDir });
    return finalizeExportResult(
      {
        ok: imgRes.ok,
        format: 'images',
        path: imgRes.manifestPath || imgRes.outputDir || '',
        outputDir: imgRes.outputDir,
        manifestPath: imgRes.manifestPath,
        manifestUrl: imgRes.manifestUrl,
        downloadUrl: imgRes.downloadUrl || imgRes.manifestUrl,
        count: imgRes.count || 0,
        shotCount: imgRes.count || 0,
        totalBytes: imgRes.totalBytes || 0,
        files: imgRes.files || [],
        note: imgRes.ok
          ? `已导出图片资产包 (${imgRes.count} 张 · ${Math.round((imgRes.totalBytes || 0) / 1024)}KB)`
          : imgRes.error,
        error: imgRes.ok ? undefined : imgRes.error,
      },
      'images',
      ep,
      workspaceDir
    );
  }

  if (fmt === 'audio') {
    const audRes = await exportAudioBundle({ episode: ep, workspaceDir });
    return finalizeExportResult(
      {
        ok: audRes.ok,
        format: 'audio',
        path: audRes.filePath || '',
        filePath: audRes.filePath || '',
        fileName: audRes.fileName || '',
        downloadUrl: audRes.downloadUrl,
        durationSec: audRes.durationSec || 0,
        trackCount: audRes.trackCount || 0,
        shotCount: audRes.trackCount || 0,
        sizeBytes: audRes.sizeBytes || 0,
        note: audRes.ok
          ? `已导出混音音频 MP3 (${audRes.trackCount} 轨 · ${audRes.durationSec}s · ${Math.round((audRes.sizeBytes || 0) / 1024)}KB)`
          : audRes.error,
        error: audRes.ok ? undefined : audRes.error,
      },
      'audio',
      ep,
      workspaceDir
    );
  }

  if (fmt === 'fcpxml') {
    return finalizeExportResult(exportFcpxml(ep, workspaceDir), 'fcpxml', ep, workspaceDir);
  }
  if (fmt === 'otio') {
    return finalizeExportResult(exportOtio(ep, workspaceDir), 'otio', ep, workspaceDir);
  }
  if (fmt === 'vfx_pull_sheet') {
    return finalizeExportResult(exportVfxPullSheet(ep, workspaceDir), 'vfx_pull_sheet', ep, workspaceDir);
  }
  if (fmt === 'shooting_list') {
    return finalizeExportResult(exportShootingList(ep, workspaceDir), 'shooting_list', ep, workspaceDir);
  }
  if (fmt === 'ai_provenance') {
    return finalizeExportResult(exportAiProvenanceReport(ep, workspaceDir), 'ai_provenance', ep, workspaceDir);
  }
  if (fmt === 'lookbook') {
    return finalizeExportResult(exportLookbookPack(ep, workspaceDir), 'lookbook', ep, workspaceDir);
  }
  if (fmt === 'stripboard_grouped') {
    return finalizeExportResult(exportGroupedStripboard(ep, workspaceDir), 'stripboard_grouped', ep, workspaceDir);
  }
  if (fmt === 'nle_markers') {
    return finalizeExportResult(exportNleMarkers(ep, workspaceDir), 'nle_markers', ep, workspaceDir);
  }
  if (fmt === 'audio_stems') {
    const stemsRes = await exportAudioStemsWav({ episode: ep, workspaceDir });
    return finalizeExportResult(stemsRes, 'audio_stems', ep, workspaceDir);
  }
  if (fmt === 'camera_dispatch') {
    const dispatchRes = exportCameraDispatchPack({ project, episode: ep, workspaceDir });
    return finalizeExportResult(dispatchRes, 'camera_dispatch', ep, workspaceDir);
  }
  if (fmt === 'blender_script') {
    const blenderRes = exportBlenderCameraScript({ project, episode: ep, workspaceDir });
    return finalizeExportResult(blenderRes, 'blender_script', ep, workspaceDir);
  }
  if (fmt === 'bible_pack') {
    return finalizeExportResult(exportBiblePack(ep, workspaceDir), 'bible_pack', ep, workspaceDir);
  }
  return finalizeExportResult(exportJianYing(ep, workspaceDir), 'jianying', ep, workspaceDir);
}

function buildMediaProviderSummary() {
  try {
    const raw = loadMediaProviderConfig(WORKSPACES_BASE);
    const san = sanitizeMediaProviderConfig(raw);
    const isLoopback = (u) => /127\.0\.0\.1|localhost|\[::1\]/i.test(String(u || ''));
    const channelStatus = (ch) => ({
      provider: ch?.provider || 'unconfigured',
      model: ch?.model || '',
      hasApiKey: Boolean(ch?.hasApiKey),
      ready:
        Boolean(ch && ch.provider && ch.provider !== 'unconfigured') &&
        (ch.provider === 'comfyui' || Boolean(ch.hasApiKey) || isLoopback(ch.baseUrl)),
    });
    return {
      image: channelStatus(san.image),
      video: channelStatus(san.video),
      audio: channelStatus(san.audio),
      comfyui: {
        baseUrl: san.comfyui?.baseUrl || '',
        hasImageWorkflow: Boolean(String(san.comfyui?.defaultImageWorkflowJson || '').trim()),
        hasVideoWorkflow: Boolean(String(san.comfyui?.defaultVideoWorkflowJson || '').trim()),
      },
    };
  } catch {
    return null;
  }
}

function inferNodeMediaCategory(node) {
  const t = String(node?.type || '').toLowerCase();
  if (t === 'video') return 'video';
  if (t === 'audio') return 'audio';
  if (t === 'image' || t === 'asset') return 'image';
  if (t === 'shot') {
    const mode = String(node?.data?.mode || '').toLowerCase();
    if (node?.data?.channel === 'video' || mode === 'image-to-video' || mode === 'text-to-video') {
      return 'video';
    }
    return 'image';
  }
  return '';
}

function isCustomModelActive(registry, model) {
  if (!model || model.enabled === false) return false;
  if (model.channelId) {
    const ch = (registry?.channels || []).find((c) => c.id === model.channelId);
    if (ch && ch.enabled === false) return false;
  }
  return true;
}

async function executeMediaNodeWithRegistry(params = {}) {
  const wb = params.workspacesBase || WORKSPACES_BASE;
  const node = params.node;
  const explicitModel = node?.data?.model;
  const startedAt = Date.now();
  const kind = inferNodeMediaCategory(node);
  const category = kind || String(node?.type || 'media');
  const projectId = params.project?.id || activeProjectId || '';
  const episodeId = params.episode?.id || '';
  let channelName = 'builtin';
  let modelName = String(explicitModel || 'default');

  const logExecutionCost = (res, err = null) => {
    try {
      const latencyMs = Number(res?.latencyMs ?? (Date.now() - startedAt));
      const ok = !err && res?.ok !== false;
      const status = err
        ? 'error'
        : res?.needsProviderConfig
          ? 'unconfigured'
          : ok
            ? 'ok'
            : 'failed';
      storage.recordCost({
        projectId,
        episodeId,
        nodeId: node?.id || '',
        channelName: res?.channelName || res?.provider || channelName,
        modelName: res?.model || res?.modelName || modelName,
        category,
        costUsd: ok ? Number(res?.costUsd ?? 0) : 0,
        latencyMs,
        status,
        receiptId: res?.receiptId || res?.idempotencyKey || '',
      });
    } catch {
      // never block media execution on ledger recording
    }
  };

  try {
    let result = null;
    if (isTextLikeNodeType(node?.type)) {
      result = await executeTextLikeCanvasNode({
        node,
        episode: params.episode || getActiveEpisode(),
        state,
        workspaceDir: params.workspaceDir || activeWorkspaceDir,
        workspacesBase: wb,
        customModelRegistry: loadModelRegistry(wb),
        agentConfig: loadAgentConfig(wb),
      });
      logExecutionCost(result);
      return result;
    }

    if (explicitModel) {
      const custom = findCustomModel(wb, explicitModel);
      if (custom) {
        const registry = loadModelRegistry(wb);
        if (isCustomModelActive(registry, custom)) {
          const ch = custom.channelId
            ? (registry.channels || []).find((c) => c.id === custom.channelId)
            : null;
          channelName = ch?.name || custom.protocol || 'custom';
          modelName = custom.name || custom.modelId || explicitModel;
          result = await executeRegisteredCustomModel({
            workspacesBase: wb,
            modelNameOrId: custom.id,
            node,
            episode: params.episode,
            project: params.project,
            assets: params.assets || state.assets || [],
            workspaceDir: params.workspaceDir || activeWorkspaceDir,
          });
        }
      }
    }

    if (!result && kind) {
      const registry = loadModelRegistry(wb);
      const defaultRef = registry?.defaults?.[kind];
      if (defaultRef) {
        const defaultCustom = findCustomModel(wb, defaultRef);
        if (isCustomModelActive(registry, defaultCustom)) {
          const ch = defaultCustom.channelId
            ? (registry.channels || []).find((c) => c.id === defaultCustom.channelId)
            : null;
          channelName = ch?.name || defaultCustom.protocol || 'custom';
          modelName = defaultCustom.name || defaultCustom.modelId || defaultRef;
          result = await executeRegisteredCustomModel({
            workspacesBase: wb,
            modelNameOrId: defaultCustom.id,
            node,
            episode: params.episode,
            project: params.project,
            assets: params.assets || state.assets || [],
            workspaceDir: params.workspaceDir || activeWorkspaceDir,
          });
        }
      }
    }

    if (!result) {
      result = await executeMediaNode({
        ...params,
        assets: params.assets || state.assets || [],
      });
    }

    logExecutionCost(result);
    return result;
  } catch (err) {
    logExecutionCost(null, err);
    throw err;
  }
}

function buildCommandContext(actor = 'human') {
  return {
    actor,
    get state() {
      return state;
    },
    getState: () => state,
    getActiveEpisode,
    get workspaceDir() {
      return activeWorkspaceDir;
    },
    get mediaProviders() {
      return buildMediaProviderSummary();
    },
    get agentConfig() {
      return loadAgentConfig(WORKSPACES_BASE);
    },
    workspacesBase: WORKSPACES_BASE,
    storage,
    mediaPool,
    pushUndo,
    flushWorkspace: () => flushWorkspace(),
    broadcastState,
    listProjects: () => ({ activeProjectId, projects: listAllProjects() }),
    createProject: (opts) => createProjectInternal(opts),
    switchProject: (projectId) => switchActiveProject(projectId),
    undo: () => performUndo(),
    redo: () => performRedo(),
    autoLayout: autoLayoutEpisodeCanvas,
    executeMediaNode: executeMediaNodeWithRegistry,
    jobAction: (params) => performJobAction(params),
    exportDeliverable: (params) => performExportDeliverable(params),
  };
}

function getActiveEpisode() {
  return state.episodes.find((e) => e.id === state.project.activeEpisodeId) || state.episodes[0];
}

// Live filesystem watcher on workspaces base for Workspace-First external edits
try {
  fs.watch(WORKSPACES_BASE, { recursive: true }, (_evt, relPath) => {
    if (isFlushing || !relPath) return;
    const norm = relPath.replace(/\\/g, '/');
    if (!norm.startsWith(`${activeProjectId}/`)) return;
    const inner = norm.slice(activeProjectId.length + 1);
    if (inner === 'memory.md') {
      const fp = path.join(activeWorkspaceDir, 'memory.md');
      if (fs.existsSync(fp)) {
        const next = fs.readFileSync(fp, 'utf8');
        if (next !== state.memoryMd) {
          state.memoryMd = next;
          broadcastState('external_memory_edit');
        }
      }
    } else if (inner.endsWith('script.md')) {
      const ep = getActiveEpisode();
      const fp = path.join(activeWorkspaceDir, inner);
      if (ep && fs.existsSync(fp)) {
        const next = fs.readFileSync(fp, 'utf8');
        if (next !== ep.scriptMd) {
          ep.scriptMd = next;
          broadcastState('external_script_edit');
        }
      }
    }
  });
} catch {
  // optional on restricted filesystems
}

function syncNodeStatusForJob(job, nextStatus) {
  const ep = getActiveEpisode();
  if (!ep || !ep.canvasNodes) return;
  for (const node of ep.canvasNodes) {
    if (
      (job.nodeId && node.id === job.nodeId) ||
      (job.shotId && node.refId === job.shotId) ||
      node.refId === job.id
    ) {
      node.status = nextStatus;
    }
  }
}

const activeJobTimers = new Map();

function scheduleJobExecution(jobId) {
  if (activeJobTimers.has(jobId)) return;
  const job = state.jobs.find((j) => j.id === jobId);
  if (!job || job.status === 'waiting_external' || job.status === 'done') return;

  job.status = 'running';
  job.progress = Math.max(job.progress, 8);
  job.updatedAt = new Date().toISOString();
  syncNodeStatusForJob(job, 'running');
  flushWorkspace();
  broadcastState('job_started');

  const timer = setInterval(() => {
    const current = state.jobs.find((j) => j.id === jobId);
    if (!current || current.status !== 'running') {
      clearInterval(timer);
      activeJobTimers.delete(jobId);
      return;
    }
    const step = current.kind === 'video' ? 14 : 24;
    current.progress = Math.min(100, current.progress + step);
    current.updatedAt = new Date().toISOString();

    if (current.progress >= 100) {
      current.status = 'done';
      current.detail = `${current.model} 执行完成 · 工件已同步到工作区`;
      syncNodeStatusForJob(current, 'done');
      clearInterval(timer);
      activeJobTimers.delete(jobId);
      if (current.shotId) {
        const ep = getActiveEpisode();
        const shot = ep?.shots.find((s) => s.id === current.shotId);
        if (shot && shot.ownership !== 'locked') {
          shot.updatedAt = new Date().toISOString();
          if (current.origin === 'manual') shot.ownership = 'user_edited';
        }
      }
    }
    flushWorkspace();
    broadcastState('job_progress');
  }, 600);

  activeJobTimers.set(jobId, timer);
}

function enqueueJob({
  title,
  kind = 'video',
  origin = 'manual',
  shotId = null,
  nodeId = null,
  model,
  detail = '',
  costUsd = 0.12,
}) {
  const now = new Date().toISOString();
  const job = {
    id: `job_${Math.random().toString(36).slice(2, 10)}`,
    title,
    kind,
    origin,
    shotId,
    nodeId,
    model: model || state.providers.defaultVideoModel,
    status: origin === 'external' ? 'waiting_external' : 'queued',
    progress: 0,
    costUsd: origin === 'external' ? 0 : costUsd,
    detail: detail || (origin === 'external' ? '等待外部工具产片后拖入对应镜头槽位' : '任务已进入统一异步总线'),
    createdAt: now,
    updatedAt: now,
  };
  state.jobs.unshift(job);
  flushWorkspace();
  broadcastState('job_enqueued');
  if (job.status === 'queued') {
    setTimeout(() => scheduleJobExecution(job.id), 300);
  }
  return job;
}

function extractBreakdownFromScript(ep) {
  if (!ep) return [];
  ep.scriptContentHash = ''; // force fresh scene slice on explicit extract/save
  const scenes = ensureEpisodeScenes(ep, state?.assets || []);
  if (scenes.length > 0) {
    ep.breakdown = projectBreakdownFromScenes(scenes);
    if (!ep.primaryLocation && scenes[0]?.location) {
      ep.primaryLocation = scenes[0].location;
    }
  } else if (!Array.isArray(ep.breakdown)) {
    ep.breakdown = [];
  }
  return ep.breakdown;
}

function autoLayoutEpisodeCanvas(ep) {
  if (!ep.canvasNodes) ep.canvasNodes = [];
  const colOrder = {
    text: 0,
    script: 0,
    director: 0,
    stage3d: 0,
    asset: 1,
    image: 2,
    shot: 2,
    video: 3,
    custom_task: 3,
    audio: 4,
    editor: 5,
    output: 5,
  };
  const cols = [[], [], [], [], [], []];
  for (const n of ep.canvasNodes) {
    const isCharSheet = n.type === 'image' && n.data?.mode === 'character_turnaround';
    const idx = isCharSheet ? 1 : (colOrder[n.type] ?? 3);
    cols[idx].push(n);
  }
  const colX = [40, 460, 880, 1320, 1760, 2200];
  cols.forEach((items, cIdx) => {
    items.forEach((n, rIdx) => {
      n.x = colX[cIdx];
      n.y = 40 + rIdx * 380;
    });
  });
}

function createEpisodeSkeleton(num, title, logline) {
  const code = `EP${String(num).padStart(2, '0')}`;
  const id = `ep_${String(num).padStart(2, '0')}_${Date.now().toString(36).slice(-3)}`;
  const now = new Date().toISOString();
  if (!state?.project?.isDemoTemplate) {
    return {
      id,
      code,
      title: title || `第 ${num} 集`,
      logline: logline || '',
      subtitleStyle: 'cinema',
      colorGrade: '',
      scriptMd: '',
      breakdown: [],
      shots: [],
      canvasNodes: [],
      canvasEdges: [],
      audioClips: [],
      reviewStatus: 'draft',
      estimatedCostUsd: 0,
      consistencyLock: { locked: false, characterIds: [], sceneIds: [], stylePrompt: '' },
      updatedAt: now,
    };
  }
  const s1Id = `shot_${code.toLowerCase()}_01`;
  const s2Id = `shot_${code.toLowerCase()}_02`;
  return {
    id,
    code,
    title: title || `第 ${num} 集 · 沉默的舱单`,
    logline: logline || '主角深入追查第一集留下的核心物证，意外触发更大层级的反派反转。',
    subtitleStyle: 'cinema',
    colorGrade: 'Anamorphic Teal & Amber',
    scriptMd: `# ${code} · ${title || '沉默的舱单'}\n\n## 场 1 · 核心档案室 · 内 / 夜\n\n冷白光束扫过封存箱，一份被刻意撕去签名的记录浮出水面。\n\n**主角（压低声音）**：他们没毁掉原件，只是藏在了最显眼的地方。\n`,
    breakdown: [
      {
        id: `bd_${code}_1`,
        sceneCode: 'SC-01',
        heading: '核心档案室 · 内 / 夜',
        cast: ['主角'],
        props: ['手电筒', '档案舱单'],
        vfx: '冷白手电光束尘埃粒子',
        sound: '翻纸声 + 低频紧张脉动',
      },
    ],
    shots: [
      {
        id: s1Id,
        code: `S${String(num).padStart(2, '0')}·01`,
        scene: '核心档案室 · 内景夜',
        title: '冷白光束切开暗室尘埃',
        durationSec: 4.0,
        transition: 'cut',
        framing: '中近景 · 跟拍',
        cameraMove: '缓慢右移 Pan Right',
        speaker: '主角',
        dialogue: '他们没毁掉原件，只是藏在了最显眼的地方。',
        visualPrompt: '电影级暗室光影，冷白手电光束切开悬浮尘埃，发黄关键物证微距特写。',
        videoPrompt: 'Flashlight beam sweeping across dusty archive shelf, slow controlled pan, realistic suspense lighting.',
        audioNote: '翻纸声 + 低沉环境潮声',
        model: state.providers.defaultVideoModel,
        castIds: [],
        ownership: 'agent_draft',
        previewUrl: '/media/shot_05.svg',
        mediaType: 'image',
        updatedAt: now,
        notes: '新集开篇镜头',
        qcStatus: 'pending',
        lipSync: true,
      },
      {
        id: s2Id,
        code: `S${String(num).padStart(2, '0')}·02`,
        scene: '窗外雨夜 · 危机切入',
        title: '远处亮起的第二盏车灯',
        durationSec: 3.5,
        transition: 'dissolve',
        framing: '远景 · 窗框前景',
        cameraMove: '缓慢推进 Dolly In',
        speaker: '',
        dialogue: '',
        visualPrompt: '雨夜窗框前景，窗外浓雾尽头突然亮起一对刺破夜色的远光灯，强危机感。',
        videoPrompt: 'View through rain-streaked window, distant headlights switching on through dense fog, slow push-in.',
        audioNote: '车门闷响 + 低频大提琴渐强',
        model: state.providers.defaultVideoModel,
        castIds: [],
        ownership: 'agent_draft',
        previewUrl: '/media/shot_01.svg',
        mediaType: 'image',
        updatedAt: now,
        notes: '集尾危机反转镜头',
        qcStatus: 'pending',
        lipSync: false,
      },
    ],
    canvasNodes: [
      { id: `node_script_${code}`, type: 'script', title: `${code} 剧本源`, subtitle: title || '沉默的舱单', x: 48, y: 180, refId: id, ownership: 'user_edited', status: 'done' },
      { id: `node_${s1Id}`, type: 'shot', title: `S${String(num).padStart(2, '0')}·01 冷白光束切开暗室尘埃`, subtitle: '4.0s · Pan Right', x: 380, y: 60, refId: s1Id, ownership: 'agent_draft', status: 'idle' },
      { id: `node_${s2Id}`, type: 'shot', title: `S${String(num).padStart(2, '0')}·02 远处亮起的第二盏车灯`, subtitle: '3.5s · Dolly In', x: 380, y: 345, refId: s2Id, ownership: 'agent_draft', status: 'idle' },
      { id: `node_out_${code}`, type: 'output', title: `${code} 导演母版输出`, subtitle: '7.5s · 剪映 / FCPXML / FFmpeg', x: 740, y: 200, ownership: 'agent_draft', status: 'idle' },
    ],
    canvasEdges: [
      { id: `e_${code}_1`, from: `node_script_${code}`, to: `node_${s1Id}`, kind: 'sequence', label: '拆解' },
      { id: `e_${code}_2`, from: `node_script_${code}`, to: `node_${s2Id}`, kind: 'sequence' },
      { id: `e_${code}_3`, from: `node_${s1Id}`, to: `node_out_${code}`, kind: 'sequence' },
      { id: `e_${code}_4`, from: `node_${s2Id}`, to: `node_out_${code}`, kind: 'sequence' },
    ],
    audioClips: [
      { id: `aud_${code}_1`, track: 'dialogue', title: '主角 · 档案发现', shotId: s1Id, startSec: 0.4, durationSec: 3.1, volume: 0.92, muted: false, voiceOrSource: 'TTS 主角音色', text: '他们没毁掉原件，只是藏在了最显眼的地方。' },
      { id: `aud_${code}_2`, track: 'bgm', title: 'Sub-Bass Suspense Bed', shotId: null, startSec: 0, durationSec: 7.5, volume: 0.36, muted: false, voiceOrSource: 'Ambient Score' },
    ],
  };
}

// Exporters: JianYing, FCPXML 1.11, FFmpeg MP4, Image/Audio Bundles, and Production Bible Markdown Pack
function exportJianYing(ep, workspaceDir = activeWorkspaceDir) {
  return exportJianyingDraftBundle({
    project: state.project,
    episode: ep,
    workspaceDir,
  });
}

function exportFcpxml(ep, workspaceDir = activeWorkspaceDir) {
  const outDir = path.join(workspaceDir, 'exports');
  fs.mkdirSync(outDir, { recursive: true });
  const fileName = `${state.project.id}_${ep.code}.fcpxml`;
  const outFile = path.join(outDir, fileName);
  const nasCfg = loadNasConfig(WORKSPACES_BASE);
  const { xml, shotCount, v2CompCount } = buildDualTrackFcpxml({
    project: state.project,
    episode: ep,
    workspaceDir,
    pathMappings: nasCfg.pathMappings || [],
  });
  fs.writeFileSync(outFile, xml, 'utf8');
  return {
    ok: true,
    path: outFile,
    filePath: outFile,
    fileName,
    downloadUrl: `/exports/${fileName}`,
    format: 'fcpxml',
    shotCount,
    v2CompCount,
    sizeBytes: Buffer.byteLength(xml, 'utf8'),
    note: `已导出双轨 FCPXML 1.11（${shotCount} 镜 · V1 底片 + ${v2CompCount} 条 V2 AI 合成）`,
  };
}

function exportOtio(ep, workspaceDir = activeWorkspaceDir) {
  const outDir = path.join(workspaceDir, 'exports');
  fs.mkdirSync(outDir, { recursive: true });
  const fileName = `${state.project.id}_${ep.code}.otio`;
  const outFile = path.join(outDir, fileName);
  const nasCfg = loadNasConfig(WORKSPACES_BASE);
  const otio = buildOpenTimelineIo({
    project: state.project,
    episode: ep,
    workspaceDir,
    pathMappings: nasCfg.pathMappings || [],
  });
  const json = JSON.stringify(otio, null, 2);
  fs.writeFileSync(outFile, json, 'utf8');
  return {
    ok: true,
    path: outFile,
    filePath: outFile,
    fileName,
    downloadUrl: `/exports/${fileName}`,
    format: 'otio',
    shotCount: ep.shots.length,
    sizeBytes: Buffer.byteLength(json, 'utf8'),
    note: `已导出 OpenTimelineIO (.otio) 双轨工程（V1 实拍底片 + V2 AI 合成 · ${ep.shots.length} 镜）`,
  };
}

function exportVfxPullSheet(ep, workspaceDir = activeWorkspaceDir) {
  const outDir = path.join(workspaceDir, 'exports');
  fs.mkdirSync(outDir, { recursive: true });
  const fileName = `${state.project.id}_${ep.code}_vfx_pull_sheet.csv`;
  const mdName = `${state.project.id}_${ep.code}_vfx_pull_sheet.md`;
  const outFile = path.join(outDir, fileName);
  const outMd = path.join(outDir, mdName);
  const { count, csv, markdown } = buildVfxPullSheet(state.project, ep);
  fs.writeFileSync(outFile, `\uFEFF${csv}`, 'utf8');
  fs.writeFileSync(outMd, markdown, 'utf8');
  return {
    ok: true,
    path: outFile,
    filePath: outFile,
    fileName,
    downloadUrl: `/exports/${fileName}`,
    markdownUrl: `/exports/${mdName}`,
    format: 'vfx_pull_sheet',
    shotCount: count,
    count,
    sizeBytes: Buffer.byteLength(csv, 'utf8'),
    note: `已导出 AI-VFX 拉片单 CSV/MD（${count} 个 AI/混制镜头）`,
  };
}

function exportShootingList(ep, workspaceDir = activeWorkspaceDir) {
  const outDir = path.join(workspaceDir, 'exports');
  fs.mkdirSync(outDir, { recursive: true });
  const fileName = `${state.project.id}_${ep.code}_shooting_list.md`;
  const outFile = path.join(outDir, fileName);
  const { count, markdown } = buildShootingList(state.project, ep);
  fs.writeFileSync(outFile, markdown, 'utf8');
  return {
    ok: true,
    path: outFile,
    filePath: outFile,
    fileName,
    downloadUrl: `/exports/${fileName}`,
    format: 'shooting_list',
    shotCount: count,
    count,
    sizeBytes: Buffer.byteLength(markdown, 'utf8'),
    note: `已导出剧组实拍/绿幕通告单（${count} 个现场拍摄镜头）`,
  };
}

function exportAiProvenanceReport(ep, workspaceDir = activeWorkspaceDir) {
  const outDir = path.join(workspaceDir, 'exports');
  fs.mkdirSync(outDir, { recursive: true });
  const nasCfg = loadNasConfig(WORKSPACES_BASE);
  const report = buildAiProvenanceReport(state.project, ep, {
    workspaceDir,
    pathMappings: nasCfg.pathMappings || [],
  });
  const csvName = `${state.project.id}_${ep.code}_ai_provenance_2026.csv`;
  const jsonName = `${state.project.id}_${ep.code}_ai_provenance_2026.json`;
  const mdName = `${state.project.id}_${ep.code}_ai_provenance_2026.md`;
  const outCsv = path.join(outDir, csvName);
  const outJson = path.join(outDir, jsonName);
  const outMd = path.join(outDir, mdName);
  fs.writeFileSync(outCsv, `\uFEFF${report.csv}`, 'utf8');
  fs.writeFileSync(outJson, report.json, 'utf8');
  fs.writeFileSync(outMd, report.markdown, 'utf8');
  return {
    ok: true,
    path: outJson,
    filePath: outJson,
    fileName: jsonName,
    downloadUrl: `/exports/${jsonName}`,
    csvUrl: `/exports/${csvName}`,
    markdownUrl: `/exports/${mdName}`,
    format: 'ai_provenance',
    shotCount: report.summary.totalShots,
    count: report.summary.totalShots,
    summary: report.summary,
    sizeBytes: Buffer.byteLength(report.json, 'utf8'),
    note: `已导出 2026 AI 溯源合规披露表 JSON/CSV/MD（实拍 ${report.summary.liveActionPct}% · 混制 ${report.summary.hybridVfxPct}% · 纯 AI ${report.summary.pureAiPct}%）`,
  };
}

function exportLookbookPack(ep, workspaceDir = activeWorkspaceDir) {
  const outDir = path.join(workspaceDir, 'exports');
  fs.mkdirSync(outDir, { recursive: true });
  const pack = buildLookbookPack(state);
  const htmlName = `${state.project.id}_lookbook_pitch.html`;
  const mdName = `${state.project.id}_lookbook_pitch.md`;
  const outHtml = path.join(outDir, htmlName);
  const outMd = path.join(outDir, mdName);
  fs.writeFileSync(outHtml, pack.html, 'utf8');
  fs.writeFileSync(outMd, pack.markdown, 'utf8');
  return {
    ok: true,
    path: outHtml,
    filePath: outHtml,
    fileName: htmlName,
    downloadUrl: `/exports/${htmlName}`,
    markdownUrl: `/exports/${mdName}`,
    format: 'lookbook',
    count: pack.cardCount + pack.assetCount,
    shotCount: pack.cardCount + pack.assetCount,
    sizeBytes: Buffer.byteLength(pack.html, 'utf8'),
    note: `已导出概念美术 Lookbook 提案包 HTML/MD（${pack.cardCount} 张情绪/堪景卡 · ${pack.assetCount} 项资产）`,
  };
}

function exportGroupedStripboard(ep, workspaceDir = activeWorkspaceDir) {
  const outDir = path.join(workspaceDir, 'exports');
  fs.mkdirSync(outDir, { recursive: true });
  const sb = buildGroupedStripboard(ep, state.project);
  const csvName = `${state.project.id}_${ep.code}_stripboard_grouped.csv`;
  const mdName = `${state.project.id}_${ep.code}_stripboard_grouped.md`;
  const outCsv = path.join(outDir, csvName);
  const outMd = path.join(outDir, mdName);
  fs.writeFileSync(outCsv, `\uFEFF${sb.csv}`, 'utf8');
  fs.writeFileSync(outMd, sb.markdown, 'utf8');
  return {
    ok: true,
    path: outCsv,
    filePath: outCsv,
    fileName: csvName,
    downloadUrl: `/exports/${csvName}`,
    markdownUrl: `/exports/${mdName}`,
    format: 'stripboard_grouped',
    count: sb.totalBlocks,
    shotCount: sb.totalShots,
    sizeBytes: Buffer.byteLength(sb.csv, 'utf8'),
    note: `已导出顺场分组通告单 CSV/MD（${sb.totalBlocks} 个拍摄组 · ${sb.totalShots} 镜）`,
  };
}

function exportNleMarkers(ep, workspaceDir = activeWorkspaceDir) {
  const outDir = path.join(workspaceDir, 'exports');
  fs.mkdirSync(outDir, { recursive: true });
  const m = buildNleMarkersExport(state.project, ep, {
    fps: 24,
    reviewAnnotations: state.reviewAnnotations || [],
  });
  const csvName = `${state.project.id}_${ep.code}_resolve_markers.csv`;
  const edlName = `${state.project.id}_${ep.code}_nle_markers.edl`;
  const outCsv = path.join(outDir, csvName);
  const outEdl = path.join(outDir, edlName);
  fs.writeFileSync(outCsv, `\uFEFF${m.resolveCsv}`, 'utf8');
  fs.writeFileSync(outEdl, m.edl, 'utf8');
  return {
    ok: true,
    path: outCsv,
    filePath: outCsv,
    fileName: csvName,
    downloadUrl: `/exports/${csvName}`,
    edlUrl: `/exports/${edlName}`,
    format: 'nle_markers',
    count: m.count,
    shotCount: m.count,
    sizeBytes: Buffer.byteLength(m.resolveCsv, 'utf8'),
    note: `已导出 Resolve / Premiere 时间线 Markers CSV & EDL（共 ${m.count} 条审片批注标记）`,
  };
}

function exportBiblePack(ep, workspaceDir = activeWorkspaceDir) {
  const outDir = path.join(workspaceDir, 'exports');
  fs.mkdirSync(outDir, { recursive: true });
  const fileName = `${state.project.id}_production_bible.md`;
  const outFile = path.join(outDir, fileName);
  const b = state.bible || {};
  const md = [
    `# 《${state.project.title}》制片圣经与工业全流程总包`,
    '',
    `- **剧种/档位**：${state.project.genre} · ${state.project.tier} · 画幅 ${state.project.aspectRatio}`,
    `- **一句话卖点**：${b.logline || ''}`,
    `- **受众画像**：${b.targetAudience || ''}`,
    `- **视觉与摄影圣经**：${b.visualBible || ''}`,
    '',
    '## 一、世界观设定',
    b.worldBible || '',
    '',
    '## 二、人物关系矩阵',
    ...(b.relationships || []).map((r) => `- **${r.from} ↔ ${r.to}**：${r.tension}（弧光：${r.arc}）`),
    '',
    '## 三、分集节拍与钩子表',
    ...(b.beats || []).map((bt) => `- [${bt.episodeCode} · ${bt.stage}] **${bt.title}**（${bt.hookType}）：${bt.summary}`),
    '',
    '## 四、锁定资产与一致性基准',
    ...state.assets.map((a) => `- **${a.name}** (${a.kind} · ${a.ownership})：${a.visualAnchor} | 声线：${a.voiceProfile}`),
    '',
    `## 五、${ep.title} 分镜总表`,
    ...ep.shots.map((s) => `- **${s.code}** [${s.durationSec}s · ${s.framing} · ${s.cameraMove} · ${s.ownership}] ${s.title} — ${s.dialogue || '无台词'}`),
  ].join('\n');
  fs.writeFileSync(outFile, md, 'utf8');
  return {
    ok: true,
    path: outFile,
    downloadUrl: `/exports/${fileName}`,
    format: 'bible_pack',
    shotCount: ep.shots.length,
    note: '已导出完整制片圣经与分镜总包 Markdown',
  };
}

function exportFfmpegAnimatic(ep) {
  return new Promise((resolve) => {
    const outDir = path.join(activeWorkspaceDir, 'exports');
    fs.mkdirSync(outDir, { recursive: true });
    const outMp4 = path.join(outDir, `${state.project.id}_${ep.code}_animatic.mp4`);
    const totalSec = Math.max(4, Math.min(30, Math.round(ep.shots.reduce((acc, s) => acc + Number(s.durationSec || 3), 0))));
    const [w, h] = state.project.aspectRatio === '9:16' ? [720, 1280] : [1280, 720];
    const args = [
      '-y', '-f', 'lavfi', '-i', `color=c=#0E1726:s=${w}x${h}:d=${totalSec}:r=24`,
      '-f', 'lavfi', '-i', `sine=frequency=110:duration=${totalSec}:sample_rate=44100`,
      '-af', 'volume=0.05', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', outMp4,
    ];
    execFile(getFfmpegBin(), args, { timeout: 25000 }, (err) => {
      if (err) {
        const fb = path.join(outDir, `${state.project.id}_${ep.code}_render.txt`);
        fs.writeFileSync(fb, `ffmpeg ${args.join(' ')}\nError: ${err.message}`, 'utf8');
        resolve({ path: fb, format: 'ffmpeg', shotCount: ep.shots.length, note: 'FFmpeg 未就绪，已输出命令行脚本' });
      } else {
        resolve({ path: outMp4, format: 'ffmpeg', shotCount: ep.shots.length, note: `已调用 FFmpeg 实渲染 ${totalSec}s 试映 MP4` });
      }
    });
  });
}

const batchJobQueue = createBatchJobQueue({
  concurrency: 2,
  onUpdate: () => {
    try {
      broadcastState('batch_jobs_updated');
    } catch {
      // ignore if SSE not ready
    }
  },
});

function detectLocalWorkflowArchetype(prompt, lens) {
  const p = String(prompt || '');
  if (/宣传片|广告|tvc|带货|产品片|品牌片|商业|种草|promo|commercial|ugc/i.test(p)) {
    return 'commercial_promo';
  }
  if (/mv|音乐视频|音乐|节拍|bpm|歌曲|副歌|主歌|配乐|music/i.test(p)) {
    return 'audio_mv';
  }
  if (/海报|生图|主视觉|kv|三视图|角色设计|封面|视觉设计|定妆|插画|poster|turnaround/i.test(p)) {
    return 'image_design';
  }
  if (/短剧|漫剧|剧集|长剧|分集|爽剧|悬疑剧|drama|series/i.test(p)) {
    return 'short_drama';
  }
  if (/短片|微电影|纪录片|三幕|short film/i.test(p)) {
    return 'short_film';
  }
  if (lens === 'image_design') return 'image_design';
  if (lens === 'audio_mv') return 'audio_mv';
  if (lens === 'short_film') return 'short_film';
  if (lens === 'short_drama' || lens === 'cinema_series') return 'short_drama';
  return 'free_canvas';
}

function buildLocalWorkflowSpec(archetype, rawPrompt, project) {
  const title = project?.title || '当前项目';
  const ratio = project?.aspectRatio || (archetype === 'short_drama' ? '9:16' : archetype === 'image_design' ? '1:1' : '16:9');
  const styleHint = project?.styleBible ? `，视觉风格遵循：${project.styleBible}` : '';
  const imgModel = state.providers?.defaultImageModel || 'Nano Banana 3 / Edit';
  const vidModel = state.providers?.defaultVideoModel || 'Seedance 2.6 Pro';
  const ttsModel = state.providers?.defaultTtsModel || 'MiniMax Speech-02';
  const topic = rawPrompt.replace(/^(请|帮我|给我|帮忙)?(搭|搭建|建|创建|生成)(一套|一个|个)?/, '').trim().slice(0, 48) || title;

  if (archetype === 'commercial_promo') {
    const durMatch = rawPrompt.match(/(\d{1,2})\s*(?:秒|s)/i);
    const totalSec = durMatch ? Math.max(10, Math.min(60, Number(durMatch[1]))) : 15;
    return {
      label: `${totalSec} 秒商业宣传片 / TVC 工作流`,
      nodes: [
        {
          key: 'promo_brief',
          type: 'script',
          title: `${totalSec}s 商业宣传片脚本`,
          subtitle: '3s痛点钩子 → 产品微距 → 价值证明 → CTA落版',
          prompt: `主题：${topic}（项目：《${title}》）。结构：[0-3s] 高反差痛点/视觉奇观开场；[4-9s] 产品材质微距与核心场景体验；[10-12s] 核心卖点字幕与口播背书；[13-${totalSec}s] 品牌 Slogan + 行动号召 CTA 落版。`,
        },
        {
          key: 'hook_frame',
          type: 'image',
          title: '0-3s 视觉痛点钩子帧',
          subtitle: `${ratio} · 强抓眼开场关键帧`,
          model: imgModel,
          mode: 'text-to-image',
          aspectRatio: ratio,
          prompt: `商业广告大片开场关键帧，围绕「${topic}」打造 3 秒强视觉冲击钩子，电影级布光与高对比质感，35mm 镜头，构图留出字幕安全区${styleHint}。`,
        },
        {
          key: 'product_macro',
          type: 'image',
          title: '4-10s 产品微距与场景价值帧',
          subtitle: `${ratio} · 棚拍微距高光质感`,
          model: imgModel,
          mode: 'text-to-image',
          aspectRatio: ratio,
          prompt: `高端商业棚拍微距与核心使用场景，突出「${topic}」极致工艺纹理、边缘轮廓光与通透反射高光，85mm 微距浅景深，底部预留卖点文案留白${styleHint}。`,
        },
        {
          key: 'hook_video',
          type: 'video',
          title: '开场钩子动态镜头',
          subtitle: '5s · 快推强节奏',
          model: vidModel,
          mode: 'image-to-video',
          aspectRatio: ratio,
          durationSec: 5,
          prompt: `Commercial TVC opening shot for ${topic}, dynamic push-in camera move with crisp studio highlights and energetic rhythm.`,
        },
        {
          key: 'hero_video',
          type: 'video',
          title: '产品高光展示与 CTA 落版',
          subtitle: '5s · 环绕微距 + 落版',
          model: vidModel,
          mode: 'image-to-video',
          aspectRatio: ratio,
          durationSec: 5,
          prompt: `Luxury product hero macro orbit shot for ${topic}, smooth specular lighting sweep ending on clean brand CTA composition.`,
        },
        {
          key: 'promo_audio',
          type: 'audio',
          title: `${totalSec}s 商业口播与 BGM 闪避`,
          subtitle: `${totalSec}s · 口播 + BGM(0.25)`,
          model: ttsModel,
          mode: 'voiceover',
          audioTrackKind: 'voiceover',
          durationSec: totalSec,
          prompt: `干脆利落的商业宣传片口播（3.8字/秒）：开场直击痛点，中段点出「${topic}」核心价值，结尾清晰有力号召行动；人声段 BGM 音量自动闪避至 0.25 以下。`,
        },
        {
          key: 'promo_editor',
          type: 'editor',
          title: `${totalSec}s 宣传片总剪与字幕交付`,
          subtitle: `MP4 + SRT · ${ratio}`,
          mode: 'mp4_srt',
          aspectRatio: ratio,
          durationSec: totalSec,
          prompt: `按 ${totalSec}s 商业片节奏剪辑串联钩子视频、产品高光视频与口播音轨，叠加大字核心卖点字幕与品牌 CTA 落版。`,
        },
      ],
      edges: [
        { fromKey: 'promo_brief', toKey: 'hook_frame', kind: 'sequence', label: '0-3s钩子' },
        { fromKey: 'promo_brief', toKey: 'product_macro', kind: 'sequence', label: '核心卖点' },
        { fromKey: 'promo_brief', toKey: 'promo_audio', kind: 'audio', label: '口播词' },
        { fromKey: 'hook_frame', toKey: 'hook_video', targetHandle: 'first_frame', kind: 'sequence', label: '首帧生视频' },
        { fromKey: 'product_macro', toKey: 'hero_video', targetHandle: 'first_frame', kind: 'sequence', label: '微距生视频' },
        { fromKey: 'hook_video', toKey: 'promo_editor', kind: 'sequence', label: '片段1' },
        { fromKey: 'hero_video', toKey: 'promo_editor', kind: 'sequence', label: '片段2' },
        { fromKey: 'promo_audio', toKey: 'promo_editor', targetHandle: 'audio_in', kind: 'audio', label: '混音轨' },
      ],
    };
  }

  if (archetype === 'audio_mv') {
    return {
      label: '音乐 MV 节拍视听工作流',
      nodes: [
        {
          key: 'mv_plan',
          type: 'script',
          title: 'BPM 节拍与 MV 段落结构表',
          subtitle: 'Intro / Verse / Chorus / Drop',
          prompt: `主题：${topic}。按 120BPM 规划段落：主歌（克制氛围、慢推长镜）→ 副歌/Drop（强光色反差、鼓点快切），确保视觉切点精准踩拍。`,
        },
        {
          key: 'mv_track',
          type: 'audio',
          title: '主音乐轨 / 节拍基准 (BGM)',
          subtitle: '15s · 主旋律与鼓点',
          model: ttsModel,
          mode: 'bgm',
          audioTrackKind: 'bgm',
          durationSec: 15,
          prompt: `围绕「${topic}」的主音乐编曲，主歌氛围通透，副歌律动强烈且鼓点清晰，作为 MV 全片剪辑节拍基准。`,
        },
        {
          key: 'verse_frame',
          type: 'image',
          title: '主歌 · 克制氛围视觉帧',
          subtitle: `${ratio} · 低饱和呼吸感`,
          model: imgModel,
          mode: 'text-to-image',
          aspectRatio: ratio,
          prompt: `音乐 MV 主歌画面，围绕「${topic}」营造克制深邃的情绪氛围，柔和侧逆光与空气透视感，35mm 电影胶片质感${styleHint}。`,
        },
        {
          key: 'chorus_frame',
          type: 'image',
          title: '副歌 · 高能爆发视觉帧',
          subtitle: `${ratio} · 强光色反差`,
          model: imgModel,
          mode: 'text-to-image',
          aspectRatio: ratio,
          prompt: `音乐 MV 副歌高潮画面，围绕「${topic}」形成强烈冷暖色温与光束反差，视觉张力拉满，广角动态构图${styleHint}。`,
        },
        {
          key: 'chorus_video',
          type: 'video',
          title: '副歌踩点动态镜头',
          subtitle: '5s · 鼓点节奏运镜',
          model: vidModel,
          mode: 'image-to-video',
          aspectRatio: ratio,
          durationSec: 5,
          prompt: `High-energy music video chorus visual for ${topic}, dramatic lighting pulses and rhythmic camera sweep synced to beat.`,
        },
        {
          key: 'mv_editor',
          type: 'editor',
          title: 'MV 音画踩点总剪与导出',
          subtitle: `MP4 音画成片 · ${ratio}`,
          mode: 'mp4_srt',
          aspectRatio: ratio,
          durationSec: 15,
          prompt: '以主音乐轨鼓点为时间基准，串联主歌氛围镜头与副歌爆发动态镜头，输出高质感 MV 成片。',
        },
      ],
      edges: [
        { fromKey: 'mv_plan', toKey: 'verse_frame', kind: 'sequence', label: '主歌画面' },
        { fromKey: 'mv_plan', toKey: 'chorus_frame', kind: 'sequence', label: '副歌画面' },
        { fromKey: 'chorus_frame', toKey: 'chorus_video', targetHandle: 'first_frame', kind: 'sequence', label: '首帧动效' },
        { fromKey: 'verse_frame', toKey: 'mv_editor', kind: 'sequence', label: '主歌段' },
        { fromKey: 'chorus_video', toKey: 'mv_editor', kind: 'sequence', label: '副歌段' },
        { fromKey: 'mv_track', toKey: 'mv_editor', targetHandle: 'audio_in', kind: 'audio', label: '主音轨踩点' },
      ],
    };
  }

  if (archetype === 'image_design') {
    return {
      label: '视觉生图与海报精修工作流',
      nodes: [
        {
          key: 'art_brief',
          type: 'text',
          title: '美术指导与构图留白规范',
          subtitle: `${ratio} · 色板 / 光影 / 留白区`,
          prompt: `视觉设计任务：${topic}。明确主视觉焦点、前中后景深层次、主辅光色温对比，并在画面顶部或底部预留干净的标题安全留白区${styleHint}。`,
        },
        {
          key: 'kv_concept',
          type: 'image',
          title: '主视觉概念草图 (KV)',
          subtitle: `${ratio} · 构图与氛围定调`,
          model: imgModel,
          mode: 'text-to-image',
          aspectRatio: ratio,
          prompt: `高质感主视觉概念图，主题「${topic}」，三分法主视觉焦点，精致光影层次与材质细节，画面干净克制${styleHint}。`,
        },
        {
          key: 'subject_sheet',
          type: 'image',
          title: '主体三视图与外观锚点锁',
          subtitle: 'character_turnaround · 细节一致',
          model: imgModel,
          mode: 'character_turnaround',
          aspectRatio: '16:9',
          prompt: `正/侧/背三视图标准设定图，锁定「${topic}」核心主体造型、比例、纹理材质与色彩锚点，纯中性影棚底色，细节清晰。`,
        },
        {
          key: 'hero_poster',
          type: 'image',
          title: '终版精修海报成图',
          subtitle: `${ratio} · multi_ref_i2i 融合精修`,
          model: imgModel,
          mode: 'multi_ref_i2i',
          aspectRatio: ratio,
          prompt: `结合主视觉构图与主体三视图锚点，输出「${topic}」终版商业级海报成图，85mm 光学景深，顶部预留排版安全留白区，零多余杂物${styleHint}。`,
        },
        {
          key: 'img_pack',
          type: 'editor',
          title: '高清图片资产包交付',
          subtitle: 'Images Bundle 打包导出',
          mode: 'images_pack',
          aspectRatio: ratio,
          prompt: '汇总三视图与精修海报成图，一键打包导出高分辨率图片资产包。',
        },
      ],
      edges: [
        { fromKey: 'art_brief', toKey: 'kv_concept', kind: 'sequence', label: '构图规范' },
        { fromKey: 'art_brief', toKey: 'subject_sheet', kind: 'consistency', label: '锚点规范' },
        { fromKey: 'kv_concept', toKey: 'hero_poster', targetHandle: 'ref_image', kind: 'sequence', label: '构图参考' },
        { fromKey: 'subject_sheet', toKey: 'hero_poster', targetHandle: 'ref_image', kind: 'consistency', label: '外观锁' },
        { fromKey: 'hero_poster', toKey: 'img_pack', kind: 'sequence', label: '成图交付' },
      ],
    };
  }

  if (archetype === 'short_film') {
    return {
      label: '三幕影视短片创作工作流',
      nodes: [
        {
          key: 'film_outline',
          type: 'script',
          title: '三幕视觉大纲与景别规划',
          subtitle: '建立 → 冲突推进 → 情绪落点',
          prompt: `短片主题：${topic}。按视觉三幕设计：第一幕全景建立空间与氛围；第二幕中近景递进核心张力，严格守 180° 轴线与光色连续性；第三幕特写落点留白。`,
        },
        {
          key: 'act1_keyframe',
          type: 'image',
          title: '第一幕 · 远景空间建立帧',
          subtitle: `${ratio} · 全景定调`,
          model: imgModel,
          mode: 'text-to-image',
          aspectRatio: ratio,
          prompt: `电影短片第一幕建立远景，主题「${topic}」，自然动机的环境主光与空气层次，24mm 广角电影感构图${styleHint}。`,
        },
        {
          key: 'act2_keyframe',
          type: 'image',
          title: '第二幕 · 核心情绪中近景帧',
          subtitle: `${ratio} · 光色连续推进`,
          model: imgModel,
          mode: 'text-to-image',
          aspectRatio: ratio,
          prompt: `电影短片第二幕核心中近景，延续第一幕光源方向与色调，围绕「${topic}」刻画微妙情绪张力，50mm 电影镜头浅景深${styleHint}。`,
        },
        {
          key: 'act1_video',
          type: 'video',
          title: '第一幕缓慢推进实拍镜头',
          subtitle: '5s · Dolly In 建立镜头',
          model: vidModel,
          mode: 'image-to-video',
          aspectRatio: ratio,
          durationSec: 5,
          prompt: `Cinematic establishing shot for ${topic}, slow controlled dolly-in with natural atmospheric depth and steady film grain.`,
        },
        {
          key: 'act2_video',
          type: 'video',
          title: '第二幕冲突推进与落点镜头',
          subtitle: '5s · 跟拍情绪推进',
          model: vidModel,
          mode: 'image-to-video',
          aspectRatio: ratio,
          durationSec: 5,
          prompt: `Cinematic medium close-up continuation for ${topic}, consistent lighting continuity, subtle camera drift highlighting emotional beat.`,
        },
        {
          key: 'film_sound',
          type: 'audio',
          title: '环境底噪 SFX + 情绪配乐',
          subtitle: '10s · 分层声景与闪避',
          model: ttsModel,
          mode: 'bgm',
          audioTrackKind: 'bgm',
          durationSec: 10,
          prompt: `围绕「${topic}」设计三层电影声景：空间环境底噪、细腻动作 SFX 与克制弦乐氛围 BGM（对白处音量压低至 0.25 以下）。`,
        },
        {
          key: 'film_editor',
          type: 'editor',
          title: '短片成片总剪与交付',
          subtitle: `MP4 / FCPXML · ${ratio}`,
          mode: 'mp4_srt',
          aspectRatio: ratio,
          durationSec: 10,
          prompt: '串联第一幕与第二幕镜头及环境声景，采用 J-Cut 声音先行过渡，导出电影短片成片。',
        },
      ],
      edges: [
        { fromKey: 'film_outline', toKey: 'act1_keyframe', kind: 'sequence', label: '第一幕' },
        { fromKey: 'film_outline', toKey: 'act2_keyframe', kind: 'sequence', label: '第二幕' },
        { fromKey: 'act1_keyframe', toKey: 'act1_video', targetHandle: 'first_frame', kind: 'sequence', label: '首帧动效' },
        { fromKey: 'act2_keyframe', toKey: 'act2_video', targetHandle: 'first_frame', kind: 'sequence', label: '首帧动效' },
        { fromKey: 'act1_video', toKey: 'film_editor', kind: 'sequence', label: '幕1' },
        { fromKey: 'act2_video', toKey: 'film_editor', kind: 'sequence', label: '幕2' },
        { fromKey: 'film_sound', toKey: 'film_editor', targetHandle: 'audio_in', kind: 'audio', label: '声景混音' },
      ],
    };
  }

  if (archetype === 'short_drama') {
    return {
      label: '短剧 / 剧集工业制片工作流',
      nodes: [
        {
          key: 'drama_script',
          type: 'script',
          title: '单集 3s 黄金钩子与反转剧本',
          subtitle: '前3s钩子 · 强冲突 · 集尾卡点',
          prompt: `剧集主题：${topic}（项目：《${title}》）。开场前 3 秒强冲突入画，中段信息反转，结尾定格高悬念卡点。`,
        },
        {
          key: 'cast_turnaround',
          type: 'image',
          title: '核心角色三视图与锁脸锚点',
          subtitle: 'character_turnaround · 防漂移',
          model: imgModel,
          mode: 'character_turnaround',
          aspectRatio: '16:9',
          prompt: `围绕「${topic}」构建核心主角正/侧/背三视图定妆照，固定五官特征、发型与服装细节，锁定全局角色一致性。`,
        },
        {
          key: 'hook_shot_img',
          type: 'image',
          title: '0-3s 黄金钩子关键帧',
          subtitle: `${ratio} · 强悬念入画`,
          model: imgModel,
          mode: 'multi_ref_i2i',
          aspectRatio: ratio,
          prompt: `强戏剧张力开场关键帧，围绕「${topic}」呈现前 3 秒黄金钩子定格，高反差电影光影，人物面部细节稳定${styleHint}。`,
        },
        {
          key: 'hook_shot_vid',
          type: 'video',
          title: '黄金钩子动态视频镜头',
          subtitle: '4s · 旗舰模型动态演艺',
          model: vidModel,
          mode: 'image-to-video',
          aspectRatio: ratio,
          durationSec: 4,
          prompt: `High-tension dramatic opening shot for ${topic}, sharp push-in camera move with expressive micro-acting and crisp cinematic contrast.`,
        },
        {
          key: 'drama_audio',
          type: 'audio',
          title: '角色对白配音 + 悬疑 BGM',
          subtitle: '4s · 对白清晰 + BGM 闪避',
          model: ttsModel,
          mode: 'voiceover',
          audioTrackKind: 'voiceover',
          durationSec: 4,
          prompt: `围绕「${topic}」录制前 3 秒钩子爆发对白，附低频悬疑氛围 BGM（对白段闪避至 0.25 以下）。`,
        },
        {
          key: 'drama_editor',
          type: 'editor',
          title: '单集母版总剪与字幕压制',
          subtitle: `MP4 + 剪映草稿 · ${ratio}`,
          mode: 'mp4_srt',
          aspectRatio: ratio,
          durationSec: 4,
          prompt: '合成黄金钩子动态镜头、对白配音与悬疑 BGM，输出单集试映 MP4 与剪映草稿。',
        },
      ],
      edges: [
        { fromKey: 'drama_script', toKey: 'cast_turnaround', kind: 'consistency', label: '角色设定' },
        { fromKey: 'drama_script', toKey: 'hook_shot_img', kind: 'sequence', label: '3s钩子分镜' },
        { fromKey: 'cast_turnaround', toKey: 'hook_shot_img', targetHandle: 'ref_image', kind: 'consistency', label: '锁脸参考' },
        { fromKey: 'hook_shot_img', toKey: 'hook_shot_vid', targetHandle: 'first_frame', kind: 'sequence', label: '首帧生视频' },
        { fromKey: 'hook_shot_vid', toKey: 'drama_editor', kind: 'sequence', label: '主画面' },
        { fromKey: 'drama_audio', toKey: 'drama_editor', targetHandle: 'audio_in', kind: 'audio', label: '对白混音' },
      ],
    };
  }

  // free_canvas general creative workflow
  return {
    label: '全能 AIGC 多模态创作工作流',
    nodes: [
      {
        key: 'idea_brief',
        type: 'text',
        title: '创意简报与视觉方向',
        subtitle: `${ratio} · 主题与镜头构思`,
        prompt: `创作主题：${topic}（项目：《${title}》）。明确核心视觉焦点、镜头光影语言与成片交付节奏${styleHint}。`,
      },
      {
        key: 'hero_image',
        type: 'image',
        title: '核心关键帧生图',
        subtitle: `${ratio} · ${imgModel}`,
        model: imgModel,
        mode: 'text-to-image',
        aspectRatio: ratio,
        prompt: `围绕「${topic}」生成电影级关键帧主画面，精准光影层次与主体焦点，35mm 光学质感${styleHint}。`,
      },
      {
        key: 'hero_video',
        type: 'video',
        title: '关键帧动态视频生成',
        subtitle: `4s · ${vidModel}`,
        model: vidModel,
        mode: 'image-to-video',
        aspectRatio: ratio,
        durationSec: 4,
        prompt: `Smooth cinematic video motion derived from hero keyframe for ${topic}, stable subject geometry and refined lighting.`,
      },
      {
        key: 'ambient_audio',
        type: 'audio',
        title: '氛围配音 / BGM 音轨',
        subtitle: `4s · ${ttsModel}`,
        model: ttsModel,
        mode: 'bgm',
        audioTrackKind: 'bgm',
        durationSec: 4,
        prompt: `围绕「${topic}」匹配干净高级的氛围配乐与口播声景（人声段 BGM 闪避 ≤ 0.25）。`,
      },
      {
        key: 'final_editor',
        type: 'editor',
        title: '音画总剪与多形态交付',
        subtitle: `MP4 / 图片包 / 剪映 · ${ratio}`,
        mode: 'mp4_srt',
        aspectRatio: ratio,
        durationSec: 4,
        prompt: '汇聚动态视频与音频轨，一键合成 MP4 成片或导出工程交付包。',
      },
    ],
    edges: [
      { fromKey: 'idea_brief', toKey: 'hero_image', kind: 'sequence', label: '创意输入' },
      { fromKey: 'hero_image', toKey: 'hero_video', targetHandle: 'first_frame', kind: 'sequence', label: '首帧生视频' },
      { fromKey: 'hero_video', toKey: 'final_editor', kind: 'sequence', label: '视频轨' },
      { fromKey: 'ambient_audio', toKey: 'final_editor', targetHandle: 'audio_in', kind: 'audio', label: '音频轨' },
    ],
  };
}

async function runLocalSmartAgent({ rawPrompt, selectedNodeIds = [], onProgress = null }) {
  const emit = (evt) => {
    if (typeof onProgress !== 'function') return;
    try {
      onProgress({ ts: Date.now(), ...evt });
    } catch {
      // ignore stream listener error
    }
  };

  const ep = getActiveEpisode();
  const lens = state.project?.workspaceLens || state.project?.formatType || 'free_canvas';
  const selectedNodes = (ep?.canvasNodes || []).filter((n) =>
    (Array.isArray(selectedNodeIds) ? selectedNodeIds : []).includes(n.id)
  );
  const visionImages = collectCanvasVisionImages({
    ep,
    selectedNodes,
    workspaceDir: activeWorkspaceDir,
    maxImages: 3,
  });
  const visionCount = visionImages.length;

  if (visionCount > 0) {
    emit({
      id: 'vision_collect',
      type: 'vision',
      phase: 'vision',
      round: 0,
      visionCount,
      images: visionImages.map((img) => ({ nodeId: img.nodeId, title: img.title, fileName: img.fileName })),
      summary: `已扫描 ${visionCount} 张画布图像（接入多模态 LLM 后可直接像素级识图）`,
      status: 'ok',
    });
  }

  if (state.project.mode === 'manual') {
    const blockedTrace = {
      tool: 'governance_guard',
      summary: 'Manual 模式硬拦截：本地离线 Agent 禁止写入',
      status: 'blocked',
    };
    emit({
      id: 'manual_guard',
      type: 'tool_done',
      phase: 'tool_done',
      round: 1,
      visionCount,
      tool: 'governance_guard',
      summary: blockedTrace.summary,
      status: 'error',
    });
    const reply =
      '当前工作区处于 **Manual（纯人工）模式**，已严格拒绝所有 Agent 写操作。\n\n如需让本地或外部导演 Agent 修改画布、分镜或发起任务，请先在顶部切换至 **Co-pilot（协同审批）** 或 **Auto（全自动）** 模式。';
    emit({
      id: 'turn_done',
      type: 'done',
      phase: 'done',
      round: 1,
      visionCount,
      providerUsed: 'local',
      modelUsed: 'Auteur Local Smart Director',
      summary: 'Manual 模式已拦截写操作',
      status: 'ok',
    });
    return {
      reply,
      traces: [blockedTrace],
      visionCount,
      providerUsed: 'local',
      modelUsed: 'Auteur Local Smart Director',
      mutated: false,
    };
  }

  emit({
    id: 'round_1_thinking',
    type: 'thinking',
    phase: 'thinking',
    round: 1,
    maxRounds: 1,
    visionCount,
    summary: `分析当前形态（${lens}）与导演意图…`,
    status: 'running',
  });

  const traces = [];
  const actionsDone = [];
  let mutated = false;
  const cmdCtx = buildCommandContext('agent');

  // 1) Selected node prompt refinement
  if (selectedNodes.length > 0 && /改|提示词|运镜|特写|风格|润色|prompt|优化/i.test(rawPrompt)) {
    for (let i = 0; i < selectedNodes.length; i++) {
      const n = selectedNodes[i];
      const stepId = `r1_upd_${i}_${n.id}`;
      emit({
        id: stepId,
        type: 'tool_start',
        phase: 'tool_start',
        round: 1,
        visionCount,
        tool: 'canvas_update_node',
        summary: `正在优化选中节点「${n.title}」提示词…`,
        status: 'running',
      });
      if (n.ownership === 'locked') {
        const msg = `跳过锁定节点「${n.title}」（零覆写）`;
        traces.push({ tool: 'canvas_update_node', summary: msg, status: 'skipped_locked' });
        emit({
          id: stepId,
          type: 'tool_done',
          phase: 'tool_done',
          round: 1,
          visionCount,
          tool: 'canvas_update_node',
          summary: msg,
          status: 'skipped_locked',
        });
        continue;
      }
      const nextPrompt = `${n.data?.prompt ? `${n.data.prompt}；` : ''}${rawPrompt}`;
      const res = await executeCommand('canvas_update_node', { nodeId: n.id, prompt: nextPrompt }, cmdCtx);
      const st = res.pendingApproval ? 'pending_approval' : res.ok ? 'ok' : 'error';
      const summary = res.pendingApproval
        ? `Co-pilot 待审批 (${res.approvalId})：更新「${n.title}」`
        : res.ok
          ? `已更新节点「${n.title}」提示词`
          : res.error || '更新失败';
      traces.push({ tool: 'canvas_update_node', summary, status: st });
      emit({
        id: stepId,
        type: 'tool_done',
        phase: 'tool_done',
        round: 1,
        visionCount,
        tool: 'canvas_update_node',
        summary,
        status: st === 'pending_approval' ? 'ok' : st,
      });
      if (res.ok && !res.pendingApproval) {
        mutated = true;
        actionsDone.push(`优化了节点「${n.title}」的提示词`);
      } else if (res.pendingApproval) {
        actionsDone.push(`已将修改「${n.title}」提交 Co-pilot 审批 (${res.approvalId})`);
      }
    }
  }

  // 2) Workflow / Canvas atomic batch build across ALL lenses (commercial promo, MV, image design, short film, drama, free canvas)
  const isWorkflowBuildIntent =
    /(?:搭|搭建|构建|建一套|建一个|建个|生成一套|创建一套|做一套|画布|工作流|流水线|流程|workflow|pipeline|canvas)/i.test(rawPrompt) &&
    !/(?:清空|删除|导出|解锁|锁定|撤销|重做)$/i.test(rawPrompt) &&
    actionsDone.length === 0;

  if (isWorkflowBuildIntent) {
    const archetype = detectLocalWorkflowArchetype(rawPrompt, lens);
    const spec = buildLocalWorkflowSpec(archetype, rawPrompt, state.project);
    const replaceUnlocked = /重搭|重建|重做画布|替换|重新搭/i.test(rawPrompt);

    emit({
      id: 'round_1_thinking',
      type: 'thinking',
      phase: 'thinking',
      round: 1,
      visionCount,
      summary: `匹配「${spec.label}」，准备原子落图（${spec.nodes.length} 节点 / ${spec.edges.length} 连线）`,
      status: 'ok',
    });

    const stepId = 'r1_t0_canvas_batch_build';
    emit({
      id: stepId,
      type: 'tool_start',
      phase: 'tool_start',
      round: 1,
      visionCount,
      tool: 'canvas_batch_build',
      summary: `正在原子搭建 ${spec.nodes.length} 个节点与 ${spec.edges.length} 条连线…`,
      status: 'running',
    });

    const batchRes = await executeCommand(
      'canvas_batch_build',
      {
        nodes: spec.nodes,
        edges: spec.edges,
        autoLayout: true,
        replaceUnlocked,
      },
      cmdCtx
    );

    if (batchRes.ok) {
      mutated = true;
      const nCount = batchRes.createdNodes?.length || 0;
      const eCount = batchRes.createdEdgesCount || 0;
      const lockNote = batchRes.skippedLockedCount ? `（完整保护 ${batchRes.skippedLockedCount} 个锁定节点）` : '';
      const sum = `原子搭建「${spec.label}」：${nCount} 个节点 + ${eCount} 条连线并完成拓扑排布${lockNote}`;
      traces.push({ tool: 'canvas_batch_build', summary: sum, status: 'ok' });
      emit({
        id: stepId,
        type: 'tool_done',
        phase: 'tool_done',
        round: 1,
        visionCount,
        tool: 'canvas_batch_build',
        summary: sum,
        status: 'ok',
      });
      actionsDone.push(sum);

      const mp = buildMediaProviderSummary();
      const readyChannels = ['image', 'video', 'audio'].filter((k) => mp?.[k]?.ready);
      const providerNote = readyChannels.length
        ? `\n\n当前已就绪多模态网关通道：\`${readyChannels.join(' / ')}\`，你可以直接点击节点运行真实生成。`
        : '\n\n提示：当前尚未配置真实多模态 API Key，你可以先微调各节点提示词，再到右上角「连接中心 → 多模态模型网关」填入自己的 Key 后一键运行。';

      const nodeBullets = (batchRes.createdNodes || [])
        .map((n) => `- **[${n.type}]** ${n.title}`)
        .join('\n');
      const reply = `已为你一次性原子搭建 **${spec.label}**（共 **${nCount}** 个节点、**${eCount}** 条连线，已自动按数据流拓扑排布${lockNote}）：\n\n${nodeBullets}${providerNote}`;

      emit({
        id: 'reply_delta_0',
        type: 'delta',
        phase: 'delta',
        round: 1,
        visionCount,
        delta: reply,
        summary: '正在输出导演总结…',
        status: 'running',
      });
      emit({
        id: 'turn_done',
        type: 'done',
        phase: 'done',
        round: 1,
        visionCount,
        providerUsed: 'local',
        modelUsed: 'Auteur Local Smart Director',
        summary: '工作流搭建完成',
        status: 'ok',
      });
      return {
        reply,
        traces,
        visionCount,
        providerUsed: 'local',
        modelUsed: 'Auteur Local Smart Director',
        mutated,
      };
    } else {
      const errSum = batchRes.error || '批量搭图失败';
      traces.push({ tool: 'canvas_batch_build', summary: errSum, status: 'error' });
      emit({
        id: stepId,
        type: 'tool_done',
        phase: 'tool_done',
        round: 1,
        visionCount,
        tool: 'canvas_batch_build',
        summary: errSum,
        status: 'error',
      });
    }
  }

  // 3) Export deliverable command
  if (/导出|剪映|fcpxml|圣经|mp4|export/i.test(rawPrompt) && actionsDone.length === 0) {
    const fmt = /fcpxml/i.test(rawPrompt)
      ? 'fcpxml'
      : /圣经|bible/i.test(rawPrompt)
        ? 'bible_pack'
        : /图片|images/i.test(rawPrompt)
          ? 'images'
          : /音频|mp3|audio/i.test(rawPrompt)
            ? 'audio'
            : /mp4|成片|ffmpeg/i.test(rawPrompt)
              ? 'mp4'
              : 'jianying';
    const stepId = 'r1_t0_export';
    emit({
      id: stepId,
      type: 'tool_start',
      phase: 'tool_start',
      round: 1,
      visionCount,
      tool: 'export_deliverable',
      summary: `正在导出 ${fmt.toUpperCase()} 交付物…`,
      status: 'running',
    });
    const expRes = await executeCommand('export_deliverable', { format: fmt }, cmdCtx);
    const sum = expRes.ok ? (expRes.export?.note || `已导出 ${fmt.toUpperCase()}`) : (expRes.error || '导出失败');
    traces.push({ tool: 'export_deliverable', summary: sum, status: expRes.ok ? 'ok' : 'error' });
    emit({
      id: stepId,
      type: 'tool_done',
      phase: 'tool_done',
      round: 1,
      visionCount,
      tool: 'export_deliverable',
      summary: sum,
      status: expRes.ok ? 'ok' : 'error',
    });
    if (expRes.ok) {
      mutated = true;
      actionsDone.push(sum);
    }
  }

  // 4) Auto-layout command
  if (/排布|整理画布|对齐|自动布局|layout/i.test(rawPrompt) && actionsDone.length === 0) {
    const stepId = 'r1_t0_layout';
    emit({
      id: stepId,
      type: 'tool_start',
      phase: 'tool_start',
      round: 1,
      visionCount,
      tool: 'canvas_auto_layout',
      summary: '正在按拓扑层级整理画布排布…',
      status: 'running',
    });
    const layRes = await executeCommand('canvas_auto_layout', {}, cmdCtx);
    const sum = layRes.ok ? `已完成 ${layRes.nodeCount} 个节点拓扑排布` : (layRes.error || '排布失败');
    traces.push({ tool: 'canvas_auto_layout', summary: sum, status: layRes.ok ? 'ok' : 'error' });
    emit({
      id: stepId,
      type: 'tool_done',
      phase: 'tool_done',
      round: 1,
      visionCount,
      tool: 'canvas_auto_layout',
      summary: sum,
      status: layRes.ok ? 'ok' : 'error',
    });
    if (layRes.ok) {
      mutated = true;
      actionsDone.push(sum);
    }
  }

  // 5) Legacy local actions (lock, breakdown, episode, comfyui, polish shots) when specifically matched
  if (
    actionsDone.length === 0 &&
    /(?:锁定|锁死|解锁|lock|unlock|拆解表|场次拆解|通告|breakdown|新一集|新建剧集|第二集|ep02|第2集|comfyui|外部节点|自定义节点|挂载|重绘节点|加节点|openapi|润色|拉紧|悬疑|张力|polish)/i.test(
      rawPrompt
    )
  ) {
    const beforeLen = state.messages.length;
    await runDirectorAgent(rawPrompt);
    // Extract traces & reply produced by legacy handler without duplicating messages
    const added = state.messages.splice(beforeLen);
    const lastAssist = [...added].reverse().find((m) => m.role === 'assistant');
    const legacyTraces = Array.isArray(lastAssist?.traces) ? lastAssist.traces : [];
    for (let idx = 0; idx < legacyTraces.length; idx++) {
      const tr = legacyTraces[idx];
      traces.push(tr);
      emit({
        id: `r1_legacy_${idx}_${tr.tool}`,
        type: 'tool_done',
        phase: 'tool_done',
        round: 1,
        visionCount,
        tool: tr.tool,
        summary: tr.summary,
        status: tr.status || 'ok',
      });
    }
    emit({
      id: 'round_1_thinking',
      type: 'thinking',
      phase: 'thinking',
      round: 1,
      visionCount,
      summary: '本地规则引擎执行完成',
      status: 'ok',
    });
    const reply = lastAssist?.content || '已完成本地导演调度。';
    emit({
      id: 'turn_done',
      type: 'done',
      phase: 'done',
      round: 1,
      visionCount,
      providerUsed: 'local',
      modelUsed: 'Auteur Local Smart Director',
      summary: '导演编排完成',
      status: 'ok',
    });
    return {
      reply,
      traces,
      visionCount,
      providerUsed: 'local',
      modelUsed: 'Auteur Local Smart Director',
      mutated: legacyTraces.length > 0,
    };
  }

  emit({
    id: 'round_1_thinking',
    type: 'thinking',
    phase: 'thinking',
    round: 1,
    visionCount,
    summary: '思考完成',
    status: 'ok',
  });

  const reply = actionsDone.length
    ? `已完成：**${actionsDone.join('；')}**。\n\n所有变更已落盘 \`workspaces/${activeProjectId}/\` 并保留 Undo 快照。`
    : `收到指令：「${rawPrompt}」。\n\n当前项目《${state.project.title}》（形态：\`${lens}\` · 画幅 \`${state.project.aspectRatio}\`）。你可以直接说：\n- **「帮我搭一套 15 秒商业宣传片工作流」**\n- **「帮我搭一套音乐 MV 节拍工作流」**\n- **「帮我搭一套角色三视图与海报生图工作流」**\n- **「整理画布排布」** 或 **「导出 MP4 / 图片包 / 剪映草稿」**\n\n如需自由开放对话与像素级视觉识图，请点击面板右上角引擎胶囊接入你自己的 LLM（OpenAI / Claude / Gemini / DeepSeek / Ollama）。`;

  emit({
    id: 'reply_delta_0',
    type: 'delta',
    phase: 'delta',
    round: 1,
    visionCount,
    delta: reply,
    summary: '正在输出导演回复…',
    status: 'running',
  });
  emit({
    id: 'turn_done',
    type: 'done',
    phase: 'done',
    round: 1,
    visionCount,
    providerUsed: 'local',
    modelUsed: 'Auteur Local Smart Director',
    summary: '导演回复完成',
    status: 'ok',
  });

  return {
    reply,
    traces,
    visionCount,
    providerUsed: 'local',
    modelUsed: 'Auteur Local Smart Director',
    mutated,
  };
}

function isAgentLocalOnly(agentConfig) {
  return (
    agentConfig.provider === 'local' ||
    !agentConfig.model ||
    (!agentConfig.apiKey && !/127\.0\.0\.1|localhost|\[::1\]/i.test(agentConfig.baseUrl || ''))
  );
}

function getAllAvailableModels() {
  return [
    ...getLocalCliAgentModels(),
    ...getMergedModels(WORKSPACES_BASE, MODEL_CAPABILITIES),
  ];
}

function resolveLocalCliChatTarget(localAgentId, localOnly) {
  const requested = String(localAgentId || '').trim().toLowerCase();
  if (requested === 'api') return null;

  if (requested) {
    const cleanId = requested.startsWith('local-agent:')
      ? requested.slice('local-agent:'.length).trim()
      : requested;
    const discovered = discoverLocalCliAgents();
    const matched = discovered.find((a) => a.id === cleanId);
    return matched || { id: cleanId, name: cleanId, installed: false, supportsNodeText: true };
  }

  if (localOnly) {
    return pickDefaultLocalCliAgent();
  }
  return null;
}

function buildLocalCliDirectorPrompt({ rawPrompt, selectedNodeIds = [], priorHistory = [] }) {
  const ep = getActiveEpisode();
  const project = state?.project || {};
  const allNodes = Array.isArray(ep?.canvasNodes) ? ep.canvasNodes : [];
  const allEdges = Array.isArray(ep?.canvasEdges) ? ep.canvasEdges : [];
  const allShots = Array.isArray(ep?.shots) ? ep.shots : [];
  const allAssets = Array.isArray(state?.assets) ? state.assets : [];
  const enabledSkills = (state?.skills || []).filter((s) => s.enabled).map((s) => s.name);

  const selectedSet = new Set(Array.isArray(selectedNodeIds) ? selectedNodeIds : []);
  const selectedNodes = allNodes.filter((n) => selectedSet.has(n.id));

  const formatNodeLine = (n) => {
    const promptSnippet = String(n?.data?.prompt || n?.data?.content || n?.subtitle || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120);
    const modelStr = n?.data?.model ? ` model=${n.data.model}` : '';
    return `- [${n.id}] (${n.type}/${n.status || 'idle'}${modelStr}) ${n.title || '未命名'}${promptSnippet ? `：${promptSnippet}` : ''}`;
  };

  const sections = [
    '## 当前项目与剧集上下文',
    `- 项目名称：《${project.title || '未命名项目'}》 | 模式：${project.workspaceLens || project.formatType || 'short_drama'} | 画幅：${project.aspectRatio || '16:9'}`,
    project.genre ? `- 类型：${project.genre}` : '',
    project.logline ? `- 故事梗概：${String(project.logline).slice(0, 260)}` : '',
    project.styleBible ? `- 视觉圣经：${String(project.styleBible).slice(0, 260)}` : '',
    ep
      ? `- 当前剧集：${ep.code || 'EP01'}《${ep.title || ''}》 | 画布节点 ${allNodes.length} 个、连线 ${allEdges.length} 条 | 分镜 ${allShots.length} 个`
      : '',
    ep?.logline ? `- 本集概要：${String(ep.logline).slice(0, 220)}` : '',
    enabledSkills.length > 0 ? `- 已启用技能：${enabledSkills.slice(0, 8).join('、')}` : '',
  ].filter(Boolean);

  if (selectedNodes.length > 0) {
    sections.push('', '## 用户当前选中的画布节点', ...selectedNodes.slice(0, 8).map(formatNodeLine));
  }

  if (allNodes.length > 0) {
    sections.push(
      '',
      `## 画布节点摘要（共 ${allNodes.length} 个）`,
      ...allNodes.slice(0, 14).map(formatNodeLine),
    );
  }

  if (allShots.length > 0) {
    sections.push(
      '',
      `## 分镜表摘要（共 ${allShots.length} 个）`,
      ...allShots.slice(0, 10).map((s) => {
        const vp = String(s.visualPrompt || s.videoPrompt || '').replace(/\s+/g, ' ').trim().slice(0, 100);
        return `- ${s.code}《${s.title || ''}》(${s.shotSize || '中景'}/${s.cameraMove || '固定'}/${s.durationSec || 3}s/${s.ownership || 'ai_draft'})${vp ? `：${vp}` : ''}`;
      }),
    );
  }

  if (allAssets.length > 0) {
    sections.push(
      '',
      `## 核心资产（共 ${allAssets.length} 项）`,
      ...allAssets.slice(0, 10).map((a) => {
        const anchor = String(a.visualAnchor || a.role || '').replace(/\s+/g, ' ').trim().slice(0, 80);
        return `- [${a.kind}] ${a.name}${anchor ? `：${anchor}` : ''}`;
      }),
    );
  }

  const memorySnippet = String(state?.memoryMd || '').trim().slice(0, 420);
  if (memorySnippet) {
    sections.push('', '## 个人导演记忆 (memory.md)', memorySnippet);
  }

  const recentTurns = (Array.isArray(priorHistory) ? priorHistory : []).slice(-6);
  if (recentTurns.length > 0) {
    sections.push(
      '',
      '## 最近对话记录',
      ...recentTurns.map((m) => {
        const roleLabel = m.role === 'user' ? '导演' : 'AI 搭子';
        const body = String(m.content || '').replace(/\s+/g, ' ').trim().slice(0, 220);
        return `- ${roleLabel}：${body}`;
      }),
    );
  }

  sections.push('', '## 导演当前指令', rawPrompt);
  return sections.join('\n');
}

const LOCAL_CLI_DIRECTOR_INSTRUCTIONS = [
  '你是 OpenStudio AI 导演助手（影视、短剧与无限画布创作搭子）。请直接给出专业、简洁、可落地的中文回复。',
  '重要：所有项目上下文已在下方完整提供，严禁调用任何本地文件、终端、浏览器或外部工具去扫描目录，请直接单轮作答！',
  '',
  '## 输出规范（严格遵守）',
  '1. **思考过程**：在正文最开头，用 `<thinking>` 和 `</thinking>` 包裹 2~4 条极简导演推演要点（每条 1 句，例如故事切入点、镜头/节点编排逻辑、锁定保护确认），方便导演审阅你的决策思路。',
  '2. **直接执行工作区改动**：当导演要求“搭画布/建工作流/写剧本/拆资产/建分镜/新建集/更新策划圣经”且当前非 Manual 只读模式时，请先写出简洁中文说明，然后在回复**末尾**附加一个 ```openstudio_actions 代码块（JSON 数组），系统会立即在本地工作区原子执行并实时刷新画布与界面！',
  '3. **可用 Action 清单**（每个元素格式 `{"tool":"...","args":{...}}`）：',
  '   - `canvas_batch_build`: `{ "nodes": [{ "key":"n1", "type":"script|text|image|video|audio|editor", "title":"...", "subtitle":"...", "prompt":"...", "mode":"text-to-image|character_turnaround|image-to-video|voiceover|bgm|sfx", "durationSec":5 }], "edges": [{ "fromKey":"n1", "toKey":"n2", "label":"参考/生视频/配音", "kind":"sequence|consistency|audio" }], "autoLayout": true }`',
  '   - `script_update`: `{ "scriptMd": "### 场1 · 内/夜 · 场景\\n...", "title": "本集标题", "syncBreakdown": true }`',
  '   - `asset_upsert`: `{ "kind": "character|scene|prop|voice", "name": "资产名", "role": "定位", "visualAnchor": "外观光影锚点" }`',
  '   - `shot_upsert`: `{ "code": "S01·01", "scene": "场1", "title": "镜头名", "durationSec": 4, "shotSize": "中景", "cameraMove": "缓推", "visualPrompt": "..." }`',
  '   - `bible_update`: `{ "logline": "...", "visualBible": "...", "worldBible": "..." }`',
  '   - `episode_create_batch`: `{ "targetCount": 2 }`',
  '4. 仅纯问答/建议类请求时无需附带 `openstudio_actions`。严禁修改 `ownership=locked` 的定稿实体。',
].join('\n');

function extractThinkingAndActions(rawText) {
  let text = String(rawText || '').trim();
  const thinkingParts = [];

  // Extract <thinking>...</thinking> blocks
  text = text.replace(/<thinking>([\s\S]*?)<\/thinking>/gi, (_m, inner) => {
    const clean = String(inner || '').trim();
    if (clean) thinkingParts.push(clean);
    return '';
  });

  // Extract ```openstudio_actions ... ``` JSON blocks
  const actions = [];
  text = text.replace(/```openstudio_actions\s*([\s\S]*?)```/gi, (_m, jsonBody) => {
    try {
      const parsed = JSON.parse(String(jsonBody || '').trim());
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item && typeof item.tool === 'string' && item.tool.trim()) {
            actions.push({
              tool: item.tool.trim(),
              args: item.args && typeof item.args === 'object' ? item.args : {},
            });
          }
        }
      } else if (parsed && typeof parsed.tool === 'string') {
        actions.push({
          tool: parsed.tool.trim(),
          args: parsed.args && typeof parsed.args === 'object' ? parsed.args : {},
        });
      }
    } catch {
      // ignore malformed action JSON
    }
    return '';
  });

  return {
    replyText: text.replace(/\n{3,}/g, '\n\n').trim(),
    thinkingText: thinkingParts.join('\n').trim(),
    actions,
  };
}

/**
 * Incremental streaming filter that splits `<thinking>...</thinking>` into reasoning deltas,
 * suppresses ```openstudio_actions...``` raw JSON from live chat text, and streams normal Markdown live.
 */
function createCliStreamRouter(onProgress) {
  let buffer = '';
  let mode = 'text'; // 'text' | 'thinking' | 'actions'

  const emitThinking = (chunk) => {
    if (!chunk) return;
    onProgress?.({
      type: 'reasoning_delta',
      phase: 'thinking',
      reasoningDelta: chunk,
    });
  };

  const emitReply = (chunk) => {
    if (!chunk) return;
    onProgress?.({
      type: 'delta',
      phase: 'reply',
      delta: chunk,
    });
  };

  return {
    push(chunk) {
      if (!chunk) return;
      buffer += chunk;

      while (buffer.length > 0) {
        if (mode === 'thinking') {
          const closeIdx = buffer.toLowerCase().indexOf('</thinking>');
          if (closeIdx >= 0) {
            emitThinking(buffer.slice(0, closeIdx));
            buffer = buffer.slice(closeIdx + '</thinking>'.length);
            mode = 'text';
            continue;
          }
          // Keep tail up to 11 chars in case </thinking> is split across chunks
          if (buffer.length > 12) {
            emitThinking(buffer.slice(0, buffer.length - 12));
            buffer = buffer.slice(buffer.length - 12);
          }
          break;
        }

        if (mode === 'actions') {
          const fenceEnd = buffer.indexOf('```');
          if (fenceEnd >= 0) {
            buffer = buffer.slice(fenceEnd + 3);
            mode = 'text';
            continue;
          }
          // Discard interior of action fence from live reply stream
          if (buffer.length > 4) buffer = buffer.slice(buffer.length - 4);
          break;
        }

        // mode === 'text'
        const lower = buffer.toLowerCase();
        const thinkIdx = lower.indexOf('<thinking>');
        const actionIdx = lower.indexOf('```openstudio_actions');

        let nextMarkerIdx = -1;
        let nextMode = 'text';
        let markerLen = 0;

        if (thinkIdx >= 0 && (actionIdx < 0 || thinkIdx < actionIdx)) {
          nextMarkerIdx = thinkIdx;
          nextMode = 'thinking';
          markerLen = '<thinking>'.length;
        } else if (actionIdx >= 0) {
          nextMarkerIdx = actionIdx;
          nextMode = 'actions';
          markerLen = '```openstudio_actions'.length;
        }

        if (nextMarkerIdx >= 0) {
          emitReply(buffer.slice(0, nextMarkerIdx));
          buffer = buffer.slice(nextMarkerIdx + markerLen);
          mode = nextMode;
          continue;
        }

        // Keep tail up to 22 chars in case `<thinking>` or ```openstudio_actions is split
        if (buffer.length > 24) {
          emitReply(buffer.slice(0, buffer.length - 24));
          buffer = buffer.slice(buffer.length - 24);
        }
        break;
      }
    },
    flush() {
      if (!buffer) return;
      if (mode === 'thinking') emitThinking(buffer);
      else if (mode === 'text') emitReply(buffer);
      buffer = '';
    },
  };
}

const ALLOWED_CLI_ACTION_TOOLS = new Set([
  'canvas_batch_build',
  'canvas_add_node',
  'canvas_update_node',
  'canvas_connect',
  'canvas_auto_layout',
  'canvas_set_lock',
  'asset_upsert',
  'bible_update',
  'script_update',
  'shot_upsert',
  'episode_create_batch',
  'storyboard_auto_bind_assets',
]);

async function runLocalCliDirectorChat({
  targetAgent,
  rawPrompt,
  selectedNodeIds = [],
  priorHistory = [],
  onProgress,
  signal,
  allowAutoFallback = false,
}) {
  const startedAt = Date.now();
  const discovered = discoverLocalCliAgents().filter((a) => a.installed && a.supportsNodeText);
  const candidates = [];
  if (targetAgent) candidates.push(targetAgent);
  if (allowAutoFallback) {
    for (const alt of discovered) {
      if (!candidates.some((c) => c.id === alt.id)) {
        candidates.push(alt);
      }
    }
  }

  const promptWithContext = buildLocalCliDirectorPrompt({
    rawPrompt,
    selectedNodeIds,
    priorHistory,
  });

  const ctxStepId = `ctx_${Date.now()}`;
  const ep = getActiveEpisode();
  onProgress?.({
    id: ctxStepId,
    type: 'thinking',
    phase: 'context',
    round: 1,
    visionCount: 0,
    summary: `已读取《${state.project?.title || '当前项目'}》${ep?.code || 'EP01'} 上下文（${(ep?.canvasNodes || []).length} 节点 · ${(state.assets || []).length} 资产）`,
    status: 'ok',
  });

  let finalRes = null;
  let usedAgent = targetAgent;
  const attemptedErrors = [];

  for (let i = 0; i < candidates.length; i += 1) {
    if (signal?.aborted) break;
    const cand = candidates[i];
    usedAgent = cand;
    const agentName = cand?.name || cand?.id || 'Local CLI';
    const thinkStepId = `think_${cand.id}`;

    onProgress?.({
      id: thinkStepId,
      type: 'thinking',
      phase: 'thinking',
      round: i + 1,
      visionCount: 0,
      summary:
        i === 0
          ? `正在通过本机 ${agentName} 深度推演方案…`
          : `正在自动切换至本机 ${agentName} 继续推演…`,
      status: 'running',
    });

    const streamRouter = createCliStreamRouter(onProgress);
    let sawReplyDelta = false;

    const res = await runLocalCliCoworkTurn({
      agentId: cand.id,
      prompt: promptWithContext,
      instructions: LOCAL_CLI_DIRECTOR_INSTRUCTIONS,
      workspaceDir: activeWorkspaceDir,
      mcpUrl: `http://127.0.0.1:${PORT}/mcp`,
      authToken: studioAuth.token,
      readOnly: state.project?.mode === 'manual',
      directActionMode: true,
      timeoutMs: 90000,
      signal,
      onEvent: (ev) => {
        if (ev.type === 'reasoning_delta' && ev.delta) {
          onProgress?.({
            type: 'reasoning_delta',
            phase: 'thinking',
            reasoningDelta: ev.delta,
          });
        } else if (ev.type === 'tool_start') {
          onProgress?.({
            type: 'tool_start',
            phase: 'tool',
            tool: ev.tool,
            summary: ev.summary || `正在执行 ${ev.tool}…`,
            status: 'running',
          });
        } else if (ev.type === 'tool_done') {
          onProgress?.({
            type: 'tool_done',
            phase: 'tool',
            tool: ev.tool,
            summary: ev.summary || `${ev.tool} 执行完成`,
            durationMs: ev.durationMs,
            status: ev.status || 'ok',
          });
        } else if (ev.type === 'text_delta' && ev.delta) {
          if (!sawReplyDelta) {
            sawReplyDelta = true;
            onProgress?.({
              id: thinkStepId,
              type: 'thinking',
              phase: 'thinking',
              round: i + 1,
              summary: `${agentName} 推演完成，正在输出方案`,
              status: 'ok',
            });
          }
          streamRouter.push(ev.delta);
        }
      },
    });
    streamRouter.flush();

    if (res?.aborted || signal?.aborted) {
      onProgress?.({
        id: 'turn_aborted',
        type: 'aborted',
        phase: 'aborted',
        round: i + 1,
        visionCount: 0,
        summary: `已停止本机 ${agentName} 协作`,
        status: 'ok',
      });
      return {
        reply: '',
        traces: [],
        visionCount: 0,
        providerUsed: `local-cli:${cand.id}`,
        modelUsed: `${agentName} (本机直连 · $0)`,
        mutated: false,
        usedLocalCli: true,
        aborted: true,
      };
    }

    if (res?.ok) {
      onProgress?.({
        id: thinkStepId,
        type: 'thinking',
        phase: 'thinking',
        round: i + 1,
        summary: `${agentName} 推演完成（${((res.latencyMs || 0) / 1000).toFixed(1)}s）`,
        status: 'ok',
      });
      finalRes = res;
      break;
    }

    const errMsg = res?.error || `本机 ${agentName} 调用失败`;
    attemptedErrors.push(`${agentName}: ${errMsg}`);
    onProgress?.({
      id: thinkStepId,
      type: 'error',
      phase: 'error',
      round: i + 1,
      tool: `local_cli:${cand.id}`,
      summary: `${agentName} 连接异常：${errMsg.slice(0, 100)}`,
      status: 'error',
      error: errMsg,
    });
  }

  const finalAgentName = usedAgent?.name || usedAgent?.id || 'Local CLI';
  if (!finalRes?.ok) {
    const combinedErr = attemptedErrors.join('；') || `本机 ${finalAgentName} 调用失败`;
    return {
      reply: `**本机 AI 助手连接失败**：${combinedErr}\n\n请检查本机 CLI 登录与网络代理状态，或在右上角「模型设置」切换其他模型接口。`,
      traces: [
        {
          tool: `local_cli:${usedAgent?.id || 'auto'}`,
          summary: combinedErr.slice(0, 180),
          status: 'error',
        },
      ],
      visionCount: 0,
      providerUsed: `local-cli:${usedAgent?.id || 'auto'}`,
      modelUsed: `${finalAgentName} (本机直连 · $0)`,
      mutated: false,
      usedLocalCli: true,
    };
  }

  const parsed = extractThinkingAndActions(finalRes.text);
  const combinedReasoning = [finalRes.reasoning, parsed.thinkingText].filter(Boolean).join('\n\n').trim();
  const traces = [];
  let mutated = false;

  // Execute any workspace actions planned by the AI directly via OpenStudio's command engine
  if (parsed.actions.length > 0 && state.project?.mode !== 'manual') {
    const cmdCtx = buildCommandContext('agent');
    for (let idx = 0; idx < parsed.actions.length; idx += 1) {
      const act = parsed.actions[idx];
      if (!ALLOWED_CLI_ACTION_TOOLS.has(act.tool)) continue;
      const tStart = Date.now();
      onProgress?.({
        type: 'tool_start',
        phase: 'tool',
        round: idx + 1,
        tool: act.tool,
        summary: `正在执行 ${act.tool}…`,
        argsPreview: JSON.stringify(act.args).slice(0, 220),
        status: 'running',
      });
      try {
        const cmdRes = await executeCommand(act.tool, act.args, cmdCtx);
        const dur = Date.now() - tStart;
        const ok = cmdRes?.ok !== false;
        const summary = cmdRes?.summary || cmdRes?.note || (ok ? `已完成 ${act.tool}` : cmdRes?.error || '执行失败');
        if (ok) mutated = true;
        traces.push({
          tool: act.tool,
          summary,
          status: ok ? 'ok' : 'error',
          durationMs: dur,
        });
        onProgress?.({
          type: 'tool_done',
          phase: 'tool',
          round: idx + 1,
          tool: act.tool,
          summary,
          durationMs: dur,
          status: ok ? 'ok' : 'error',
        });
      } catch (err) {
        const dur = Date.now() - tStart;
        const msg = err?.message || String(err);
        traces.push({
          tool: act.tool,
          summary: msg.slice(0, 140),
          status: 'error',
          durationMs: dur,
        });
        onProgress?.({
          type: 'tool_done',
          phase: 'tool',
          round: idx + 1,
          tool: act.tool,
          summary: `执行失败：${msg.slice(0, 120)}`,
          durationMs: dur,
          status: 'error',
        });
      }
    }
  }

  if (traces.length === 0) {
    traces.push({
      tool: `local_cli:${usedAgent.id}`,
      summary: `${finalAgentName} 完成协作（${((finalRes.latencyMs || Date.now() - startedAt) / 1000).toFixed(1)}s${finalRes.thinkingTokens ? ` · 思考 ${finalRes.thinkingTokens} tokens` : ''}）`,
      status: 'ok',
      durationMs: finalRes.latencyMs || Date.now() - startedAt,
    });
  }

  return {
    reply: parsed.replyText || '已完成工作区编排，请在画布与工作台查看更新。',
    reasoning: combinedReasoning || undefined,
    traces,
    visionCount: 0,
    providerUsed: `local-cli:${usedAgent.id}`,
    modelUsed: finalRes.usedModel || `${finalAgentName} (本机直连 · $0)`,
    mutated,
    usedLocalCli: true,
  };
}

// Personal Director Agent (full 7-stage awareness + BYOK LLM + Local Tooling)
async function runDirectorAgent(prompt) {
  const now = new Date().toISOString();
  pushUndo();
  state.messages.push({
    id: `msg_${Math.random().toString(36).slice(2, 10)}`,
    role: 'user',
    content: prompt,
    traces: [],
    createdAt: now,
  });

  const ep = getActiveEpisode();
  const traces = [];
  const actionsDone = [];

  if (/(?<!未)(?:锁定|锁死)|\block\b/i.test(prompt) && !/解锁|unlock/i.test(prompt)) {
    const matched = ep.shots.filter((s) => prompt.includes(s.code) || prompt.includes(s.title) || /全部|所有/.test(prompt));
    const targets = matched.length ? matched : [ep.shots[0]].filter(Boolean);
    for (const s of targets) {
      s.ownership = 'locked';
      const ln = (ep.canvasNodes || []).find((n) => n.refId === s.id);
      if (ln) ln.ownership = 'locked';
    }
    traces.push({ tool: 'shot_set_ownership', summary: `已锁定 ${targets.map((t) => t.code).join('、')} 为定稿`, status: 'ok' });
    actionsDone.push(`锁定了 ${targets.map((t) => t.code).join('、')}`);
  } else if (/解锁|unlock/i.test(prompt)) {
    const targets = ep.shots.filter((s) => s.ownership === 'locked');
    for (const s of targets) s.ownership = 'user_edited';
    traces.push({ tool: 'shot_set_ownership', summary: `已解除 ${targets.length} 个镜头锁定`, status: 'ok' });
    actionsDone.push(`解锁了 ${targets.length} 个镜头`);
  }

  if (/拆解表|场次拆解|通告|breakdown/i.test(prompt)) {
    const scenes = extractBreakdownFromScript(ep);
    traces.push({ tool: 'breakdown_extract', summary: `已从 ${ep.code} 剧本提取 ${scenes.length} 场工业拆解通告表`, status: 'ok' });
    actionsDone.push(`更新了 ${scenes.length} 场工业拆解表`);
  }

  if (/新一集|新建剧集|第二集|ep02|第2集/i.test(prompt)) {
    const newEp = createEpisodeSkeleton(state.episodes.length + 1);
    state.episodes.push(newEp);
    state.project.activeEpisodeId = newEp.id;
    traces.push({ tool: 'episode_create', summary: `已创建并切换至 ${newEp.title}，自动铺设画布节点与 5 轨音频`, status: 'ok' });
    actionsDone.push(`创建了新剧集 ${newEp.title}`);
  } else if (/comfyui|外部节点|自定义节点|挂载|重绘节点|加节点|openapi/i.test(prompt)) {
    const targetShot = ep.shots.find((s) => prompt.includes(s.code)) || ep.shots.find((s) => s.ownership !== 'locked') || ep.shots[0];
    const targetNode = (ep.canvasNodes || []).find((n) => n.refId === targetShot?.id);
    const nodeId = `node_custom_${Date.now().toString(36)}`;
    const maxYInCol = (ep.canvasNodes || [])
      .filter((n) => Math.abs(n.x - (targetNode?.x ?? 710)) < 220)
      .reduce((acc, n) => Math.max(acc, n.y), 0);
    const newNode = {
      id: nodeId,
      type: 'custom_task',
      title: `ComfyUI / OpenAPI 精修 · ${targetShot?.code || '自由节点'}`,
      subtitle: '可自由接管的外部开放工作流节点',
      x: targetNode?.x ?? 710,
      y: maxYInCol + 280,
      ownership: 'external_import',
      status: 'waiting_external',
    };
    ep.canvasNodes.push(newNode);
    if (targetNode) {
      ep.canvasEdges.push({ id: `e_${Date.now().toString(36)}`, from: nodeId, to: targetNode.id, kind: 'task', label: '开放挂载' });
    }
    enqueueJob({
      title: newNode.title,
      kind: 'custom',
      origin: 'external',
      shotId: targetShot?.id || null,
      nodeId,
      model: 'OpenAPI / ComfyUI Plugin',
      detail: '画布节点已连线，拖入精修文件或由外部 Agent 回填自动结单',
      costUsd: 0,
    });
    traces.push({ tool: 'canvas_add_node', summary: `已在无限画布挂载「${newNode.title}」并连线至 ${targetShot?.code || '目标'}`, status: 'ok' });
    actionsDone.push(`在画布挂载了开放任务节点并连线至 ${targetShot?.code || '目标镜头'}`);
  }

  if (/润色|优化|拉紧|重写|改写|悬疑|张力|运镜|polish/i.test(prompt)) {
    let edited = 0;
    const skipped = [];
    for (const s of ep.shots) {
      if (s.ownership === 'locked') {
        skipped.push(s.code);
        continue;
      }
      if (!s.videoPrompt.includes('tighter suspense pacing')) {
        s.videoPrompt = `${s.videoPrompt} Enhanced cinematic micro-tension with tighter suspense pacing.`;
      }
      s.notes = `已按导演指令优化（${new Date().toLocaleTimeString('zh-CN', { hour12: false })}）`;
      edited++;
    }
    if (skipped.length) {
      traces.push({ tool: 'ownership_guard', summary: `跳过用户锁定的 ${skipped.join('、')}（零覆写）`, status: 'skipped_locked' });
    }
    traces.push({ tool: 'shot_batch_polish', summary: `已优化 ${edited} 个未锁定镜头提示词`, status: 'ok' });
    actionsDone.push(`优化了 ${edited} 个未锁定镜头${skipped.length ? `（完整保护锁定项 ${skipped.join('、')}）` : ''}`);
  }

  if (/生成|生图|生视频|出片|渲染|render|generate/i.test(prompt)) {
    const isImage = /生图|静帧|分镜图|image/i.test(prompt);
    const kind = isImage ? 'image' : 'video';
    const skipped = [];
    let queued = 0;
    for (const s of ep.shots) {
      if (s.ownership === 'locked' && !prompt.includes(s.code)) {
        skipped.push(s.code);
        continue;
      }
      enqueueJob({
        title: `${s.code} ${isImage ? '关键帧生图' : '镜头视频生成'}`,
        kind,
        origin: 'agent',
        shotId: s.id,
        model: s.model || state.providers.defaultVideoModel,
        detail: isImage ? s.visualPrompt : s.videoPrompt,
        costUsd: isImage ? 0.04 : 0.18,
      });
      queued++;
    }
    if (skipped.length) traces.push({ tool: 'ownership_guard', summary: `跳过锁定定稿 ${skipped.join('、')}`, status: 'skipped_locked' });
    traces.push({ tool: 'job_bus_dispatch', summary: `已向统一任务总线派发 ${queued} 个任务`, status: 'queued' });
    actionsDone.push(`派发了 ${queued} 个${isImage ? '生图' : '视频'}任务`);
  }

  if (/剪映|fcpxml|圣经|导出|export/i.test(prompt)) {
    const fmt = /fcpxml/i.test(prompt) ? 'fcpxml' : /圣经|bible/i.test(prompt) ? 'bible_pack' : 'jianying';
    const res = fmt === 'fcpxml' ? exportFcpxml(ep) : fmt === 'bible_pack' ? exportBiblePack(ep) : exportJianYing(ep);
    traces.push({ tool: 'timeline_export', summary: `已导出至 ${path.basename(res.path)}`, status: 'ok' });
    actionsDone.push(`导出了 ${fmt.toUpperCase()}`);
  }

  let replyContent = '';
  if (state.providers.llmApiKey && state.providers.llmApiKey.trim()) {
    try {
      const res = await fetch(`${state.providers.llmBaseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${state.providers.llmApiKey.trim()}`,
        },
        body: JSON.stringify({
          model: state.providers.llmModel,
          temperature: 0.7,
          messages: [
            {
              role: 'system',
              content: `你是接入 Auteur 2.0 开放制片工作台的导演 Agent（当前连接器：${state.project.activeAgentConnector}）。项目：《${state.project.title}》（${state.project.genre} / ${state.project.aspectRatio}）。个人记忆：\n${state.memoryMd}\n已执行本地动作：${actionsDone.join('；') || '咨询建议'}。严格保护 locked 镜头，给出简洁专业回应。`,
            },
            { role: 'user', content: prompt },
          ],
        }),
      });
      const data = await res.json();
      replyContent = data?.choices?.[0]?.message?.content || '';
    } catch (err) {
      traces.push({ tool: 'llm_gateway', summary: `外部 LLM 网关异常，已回退本地导演引擎：${err.message}`, status: 'ok' });
    }
  }

  if (!replyContent) {
    replyContent = actionsDone.length
      ? `已通过 **${state.project.activeAgentConnector.toUpperCase()}** 协议通道执行：**${actionsDone.join('；')}**。\n\n所有变更已落盘 \`workspaces/${activeProjectId}/\` 并保留 Undo 快照；你也可以在「连接应用」用 AGY / Claude Code / Codex 或自己的 OpenAPI 直接读写同一份工程。`
      : `收到指令：「${prompt}」。\n\n当前项目《${state.project.title}》覆盖策划圣经、剧本拆解、三视图资产、2D 预演、无限画布与 5 轨成片。你可以直接指挥我：**「从剧本提取场次拆解表」**、**「在画布挂载 ComfyUI 节点」**、**「批量生成未锁定镜头的视频」** 或 **「导出制片圣经总包」**。`;
  }

  state.messages.push({
    id: `msg_${Math.random().toString(36).slice(2, 10)}`,
    role: 'assistant',
    content: replyContent,
    traces,
    createdAt: new Date().toISOString(),
  });
  flushWorkspace();
  broadcastState('agent_reply');
  return state;
}

const MAX_JSON_BODY_BYTES = 40 * 1024 * 1024;

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    let receivedBytes = 0;
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    req.on('data', (chunk) => {
      if (settled) return;
      receivedBytes += Buffer.isBuffer(chunk) ? chunk.length : Buffer.byteLength(String(chunk));
      if (receivedBytes > MAX_JSON_BODY_BYTES) {
        const err = new Error('Payload too large');
        err.statusCode = 413;
        fail(err);
        req.destroy();
        return;
      }
      raw += chunk;
    });
    req.on('end', () => {
      if (settled) return;
      try {
        settled = true;
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        fail(e);
      }
    });
    req.on('error', fail);
  });
}

function getCorsHeadersForRes(res) {
  return res?._corsHeaders || { Vary: 'Origin' };
}

function sendJson(res, status, data, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    ...getCorsHeadersForRes(res),
    ...extraHeaders,
  });
  res.end(JSON.stringify(data));
}

function resolveContainedFile(rootDir, relName) {
  let decoded = String(relName || '');
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    return null;
  }
  if (!decoded || decoded.includes('\0')) return null;
  const root = path.resolve(rootDir);
  const fullPath = path.resolve(root, decoded.replace(/^[/\\]+/, ''));
  const cmpFull = process.platform === 'win32' ? fullPath.toLowerCase() : fullPath;
  const cmpRoot = process.platform === 'win32' ? root.toLowerCase() : root;
  if (!cmpFull.startsWith(cmpRoot + path.sep)) return null;
  return fullPath;
}

function serveMediaFile(req, res, baseDir, relName) {
  const fullPath = resolveContainedFile(path.join(baseDir, 'media'), relName);
  if (!fullPath || !fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
    res.writeHead(404, getCorsHeadersForRes(res));
    res.end('Media not found');
    return;
  }
  const ext = path.extname(fullPath).toLowerCase();
  const mimeMap = {
    '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
    '.webp': 'image/webp', '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm',
    '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
  };
  const contentType = mimeMap[ext] || 'application/octet-stream';
  const stat = fs.statSync(fullPath);
  if (req.headers.range) {
    const m = req.headers.range.match(/bytes=(\d+)-(\d*)/);
    const start = m ? Number(m[1]) : 0;
    const end = m && m[2] ? Number(m[2]) : stat.size - 1;
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${stat.size}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': end - start + 1,
      'Content-Type': contentType,
      ...getCorsHeadersForRes(res),
    });
    fs.createReadStream(fullPath, { start, end }).pipe(res);
  } else {
    res.writeHead(200, {
      'Content-Length': stat.size,
      'Accept-Ranges': 'bytes',
      'Content-Type': contentType,
      'Cache-Control': 'no-cache',
      ...getCorsHeadersForRes(res),
    });
    fs.createReadStream(fullPath).pipe(res);
  }
}

const STATIC_SPA_MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

function tryServeBuiltSpa(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;
  if (
    pathname.startsWith('/api/') ||
    pathname === '/mcp' ||
    pathname.startsWith('/media/') ||
    pathname.startsWith('/shared-assets-media/') ||
    pathname.startsWith('/exports/') ||
    pathname.startsWith('/project-media/')
  ) {
    return false;
  }
  const indexHtml = path.join(DIST_DIR, 'index.html');
  if (!fs.existsSync(indexHtml)) return false;

  const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const candidate = resolveContainedFile(DIST_DIR, relPath);
  const filePath =
    candidate && fs.existsSync(candidate) && fs.statSync(candidate).isFile()
      ? candidate
      : !path.extname(relPath)
        ? indexHtml
        : null;

  if (!filePath) return false;
  const ext = path.extname(filePath).toLowerCase();
  const contentType = STATIC_SPA_MIME[ext] || 'application/octet-stream';
  const isHashedAsset = filePath.includes(`${path.sep}assets${path.sep}`);
  const stat = fs.statSync(filePath);
  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': stat.size,
    'Cache-Control': isHashedAsset ? 'public, max-age=31536000, immutable' : 'no-cache',
    ...getCorsHeadersForRes(res),
  });
  if (req.method === 'HEAD') {
    res.end();
  } else {
    fs.createReadStream(filePath).pipe(res);
  }
  return true;
}

const server = http.createServer(async (req, res) => {
  if (!isAllowedHostHeader(req.headers.host)) {
    res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, error: 'Forbidden host header' }));
    return;
  }

  const originCheck = evaluateOrigin(req, PORT);
  if (!originCheck.allowed) {
    res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8', Vary: 'Origin' });
    res.end(JSON.stringify({ ok: false, error: 'Forbidden origin' }));
    return;
  }

  res._corsHeaders = buildCorsHeaders(req, PORT);

  if (req.method === 'OPTIONS') {
    res.writeHead(204, getCorsHeadersForRes(res));
    res.end();
    return;
  }

  const urlObj = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
  const pathname = urlObj.pathname;

  try {
    if (req.method === 'GET' && pathname === '/api/health') {
      sendJson(res, 200, {
        ok: true,
        name: 'OpenStudio',
        version: getLocalAppVersion(),
        port: PORT,
        hasDist: fs.existsSync(path.join(DIST_DIR, 'index.html')),
      });
      return;
    }

    // Phase 4: Zero-Cloud LAN Frame-Accurate Review Room (PIN-protected, strictly scoped — never exposes host auth)
    const lanPageMatch = pathname.match(/^\/lan-review\/([a-f0-9]{12,48})$/i);
    if (req.method === 'GET' && lanPageMatch) {
      const sess = getLanReviewSession(lanPageMatch[1]);
      if (!sess) {
        res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<!DOCTYPE html><html><body style="background:#0a0d14;color:#e2e8f0;font-family:sans-serif;padding:48px;text-align:center"><h2>审片链接已关闭或已过期</h2><p>请向导演/制片获取最新 OpenStudio LAN Review 链接。</p></body></html>');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(renderLanReviewHtml(sess));
      return;
    }

    const lanUnlockMatch = pathname.match(/^\/api\/lan-review\/([a-f0-9]{12,48})\/unlock$/i);
    if (req.method === 'POST' && lanUnlockMatch) {
      const body = await readJsonBody(req);
      const check = verifyLanReviewPin(lanUnlockMatch[1], body?.pin || '');
      if (!check.ok) {
        sendJson(res, 401, { ok: false, error: check.reason || 'Invalid PIN' });
        return;
      }
      const sess = check.session;
      const ep = state.episodes.find((e) => e.id === sess.episodeId) || getActiveEpisode();
      const mapScopedUrl = (u) => {
        if (!u || typeof u !== 'string') return '';
        if (u.startsWith('/media/')) {
          const fname = encodeURIComponent(path.basename(u.slice('/media/'.length)));
          return `/api/lan-review/${sess.token}/media/${fname}?pin=${encodeURIComponent(check.proof)}`;
        }
        return u;
      };
      const scopedShots = (ep?.shots || []).map((s) => ({
        id: s.id,
        code: s.code,
        scene: s.scene,
        title: s.title,
        durationSec: s.durationSec,
        productionMode: s.productionMode || 'pure_ai',
        previewUrl: mapScopedUrl(s.previewUrl),
        sourcePlateUrl: mapScopedUrl(s.sourcePlateUrl),
        dailiesNotes: Array.isArray(s.dailiesNotes) ? s.dailiesNotes : [],
      }));
      sendJson(res, 200, {
        ok: true,
        proof: check.proof,
        projectTitle: state.project?.title || sess.projectTitle,
        episodeCode: ep?.code || sess.episodeCode,
        shots: scopedShots,
      });
      return;
    }

    const lanMediaMatch = pathname.match(/^\/api\/lan-review\/([a-f0-9]{12,48})\/media\/([^/]+)$/i);
    if (req.method === 'GET' && lanMediaMatch) {
      const pinProof = req.headers['x-lan-pin'] || urlObj.searchParams.get('pin') || '';
      const check = verifyLanReviewPin(lanMediaMatch[1], pinProof);
      if (!check.ok) {
        sendJson(res, 401, { ok: false, error: 'PIN verification required' });
        return;
      }
      const safeName = path.basename(decodeURIComponent(lanMediaMatch[2] || ''));
      const mediaRoot = path.resolve(path.join(activeWorkspaceDir, 'media'));
      const fullPath = path.resolve(path.join(mediaRoot, safeName));
      if (!fullPath.startsWith(mediaRoot + path.sep) || !fs.existsSync(fullPath)) {
        sendJson(res, 404, { ok: false, error: 'Media not found' });
        return;
      }
      const ext = path.extname(fullPath).toLowerCase();
      const ct =
        ext === '.mp4' ? 'video/mp4' : ext === '.webm' ? 'video/webm' : ext === '.mov' ? 'video/quicktime' : ext === '.png' ? 'image/png' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': ct, 'Cache-Control': 'private, max-age=60' });
      fs.createReadStream(fullPath).pipe(res);
      return;
    }

    const lanNoteMatch = pathname.match(/^\/api\/lan-review\/([a-f0-9]{12,48})\/note$/i);
    if (req.method === 'POST' && lanNoteMatch) {
      const pinProof = req.headers['x-lan-pin'] || urlObj.searchParams.get('pin') || '';
      const check = verifyLanReviewPin(lanNoteMatch[1], pinProof);
      if (!check.ok) {
        sendJson(res, 401, { ok: false, error: 'PIN verification required' });
        return;
      }
      const body = await readJsonBody(req);
      const sess = check.session;
      const ep = state.episodes.find((e) => e.id === sess.episodeId) || getActiveEpisode();
      const shot = (ep?.shots || []).find((s) => s.id === body?.shotId);
      if (!shot) {
        sendJson(res, 404, { ok: false, error: 'Shot not found' });
        return;
      }
      const comment = String(body?.comment || '').trim();
      if (!comment) {
        sendJson(res, 400, { ok: false, error: 'Comment is required' });
        return;
      }
      if (!Array.isArray(shot.dailiesNotes)) shot.dailiesNotes = [];
      const note = {
        id: `lan_note_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        timecodeSec: Math.max(0, Number(body?.timecodeSec || 0)),
        author: String(body?.author || 'Crew LAN').trim().slice(0, 40),
        comment: comment.slice(0, 1200),
        drawingDataUrl:
          typeof body?.drawingDataUrl === 'string' && body.drawingDataUrl.startsWith('data:image/png;base64,')
            ? body.drawingDataUrl.slice(0, 400000)
            : undefined,
        resolved: false,
        source: 'lan_review',
        createdAt: new Date().toISOString(),
      };
      shot.dailiesNotes.unshift(note);
      sess.noteCount = Number(sess.noteCount || 0) + 1;
      flushWorkspace();
      broadcastState('lan_review_note_added');
      sendJson(res, 200, { ok: true, note });
      return;
    }

    if (tryServeBuiltSpa(req, res, pathname)) {
      return;
    }

    if (req.method === 'GET' && pathname === '/api/auth/bootstrap') {
      if (!canBootstrapLocalSession(req, PORT)) {
        sendJson(res, 403, { ok: false, error: 'Forbidden bootstrap origin' });
        return;
      }
      sendJson(
        res,
        200,
        { ok: true, token: studioAuth.token, source: studioAuth.source },
        {
          'Set-Cookie': buildAuthCookieHeader(studioAuth.token),
          'Cache-Control': 'no-store',
        }
      );
      return;
    }

    if (!isRequestAuthorized(req, studioAuth.token)) {
      sendJson(
        res,
        401,
        {
          ok: false,
          code: 'UNAUTHORIZED',
          error: '未授权访问：请提供有效的本地会话令牌（Authorization: Bearer <token> 或通过本地 UI 自动引导）',
        },
        { 'WWW-Authenticate': 'Bearer realm="OpenStudio"' }
      );
      return;
    }

    if (req.method === 'POST' && pathname === '/api/auth/rotate') {
      if (studioAuth.source === 'env') {
        sendJson(res, 400, {
          ok: false,
          error: '当前令牌由环境变量提供，请修改环境变量后重启服务。',
        });
        return;
      }
      const rotated = rotateAuthToken(WORKSPACES_BASE);
      studioAuth = { token: rotated.token, source: 'file', tokenFile: rotated.tokenFile };
      sendJson(
        res,
        200,
        { ok: true, token: studioAuth.token, rotated: true },
        {
          'Set-Cookie': buildAuthCookieHeader(studioAuth.token),
          'Cache-Control': 'no-store',
        }
      );
      return;
    }

    if (pathname.startsWith('/media/')) {
      serveMediaFile(req, res, activeWorkspaceDir, pathname.replace(/^\/media\//, ''));
      return;
    }

    if (req.method === 'GET' && pathname.startsWith('/shared-assets-media/')) {
      let rawName = '';
      try {
        rawName = decodeURIComponent(pathname.replace(/^\/shared-assets-media\//, ''));
      } catch {
        res.writeHead(400);
        res.end('Invalid media path');
        return;
      }
      const baseName = path.basename(rawName);
      if (!baseName || baseName !== rawName || rawName.includes('/') || rawName.includes('\\') || rawName.includes('..')) {
        res.writeHead(403);
        res.end('Forbidden media path');
        return;
      }
      const sharedDir = getSharedAssetsDir(WORKSPACES_BASE);
      const sharedMediaRoot = path.resolve(sharedDir, 'media');
      const fullPath = path.resolve(sharedMediaRoot, baseName);
      const cmpFull = process.platform === 'win32' ? fullPath.toLowerCase() : fullPath;
      const cmpRoot = process.platform === 'win32' ? sharedMediaRoot.toLowerCase() : sharedMediaRoot;
      if (!cmpFull.startsWith(cmpRoot + path.sep) || !fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
        res.writeHead(404);
        res.end('Shared asset media not found');
        return;
      }
      serveMediaFile(req, res, sharedDir, baseName);
      return;
    }

    if (pathname.startsWith('/exports/')) {
      const fullPath = resolveContainedFile(
        path.join(activeWorkspaceDir, 'exports'),
        pathname.replace(/^\/exports\//, '')
      );
      if (!fullPath || !fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
        res.writeHead(404, getCorsHeadersForRes(res));
        res.end('Export file not found');
        return;
      }
      const ext = path.extname(fullPath).toLowerCase();
      const mimeMap = {
        '.mp4': 'video/mp4',
        '.html': 'text/html; charset=utf-8',
        '.srt': 'text/plain; charset=utf-8',
        '.py': 'text/plain; charset=utf-8',
        '.csv': 'text/csv; charset=utf-8',
        '.edl': 'text/plain; charset=utf-8',
        '.cube': 'text/plain; charset=utf-8',
        '.otio': 'application/json; charset=utf-8',
        '.fcpxml': 'application/xml; charset=utf-8',
        '.md': 'text/markdown; charset=utf-8',
        '.json': 'application/json; charset=utf-8',
        '.mp3': 'audio/mpeg',
        '.wav': 'audio/wav',
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.webp': 'image/webp',
        '.svg': 'image/svg+xml',
      };
      const contentType = mimeMap[ext] || 'application/octet-stream';
      const stat = fs.statSync(fullPath);
      if (req.headers.range) {
        const m = req.headers.range.match(/bytes=(\d+)-(\d*)/);
        const start = m ? Number(m[1]) : 0;
        const end = m && m[2] ? Number(m[2]) : stat.size - 1;
        res.writeHead(206, {
          'Content-Range': `bytes ${start}-${end}/${stat.size}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': end - start + 1,
          'Content-Type': contentType,
          ...getCorsHeadersForRes(res),
        });
        fs.createReadStream(fullPath, { start, end }).pipe(res);
      } else {
        res.writeHead(200, {
          'Content-Length': stat.size,
          'Accept-Ranges': 'bytes',
          'Content-Type': contentType,
          'Cache-Control': 'no-cache',
          ...getCorsHeadersForRes(res),
        });
        fs.createReadStream(fullPath).pipe(res);
      }
      return;
    }

    const projMediaMatch = pathname.match(/^\/project-media\/([^/]+)\/(.+)$/);
    if (projMediaMatch) {
      const safeId = decodeURIComponent(projMediaMatch[1]).replace(/[^a-zA-Z0-9._-]/g, '');
      const rootDir = storage.getProjectRootDir(safeId) || path.join(WORKSPACES_BASE, safeId);
      serveMediaFile(req, res, rootDir, projMediaMatch[2]);
      return;
    }

    if (req.method === 'GET' && pathname === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        ...getCorsHeadersForRes(res),
      });
      res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, activeProjectId })}\n\n`);
      sseClients.add(res);
      req.on('close', () => sseClients.delete(res));
      return;
    }

    // OpenAPI 3.1 & Model Capabilities Discovery
    if (req.method === 'GET' && pathname === '/api/openapi.json') {
      sendJson(res, 200, buildOpenApiSpec(PORT));
      return;
    }

    if (req.method === 'GET' && pathname === '/api/models') {
      sendJson(res, 200, getAllAvailableModels());
      return;
    }

    // Local Coding Agent CLI Bridge ($0 Zero-Key Discovery / MCP Sync / Ping Test)
    if (req.method === 'GET' && pathname === '/api/local-agents') {
      const refreshParam = String(urlObj.searchParams.get('refresh') || '').toLowerCase();
      const refresh = refreshParam === '1' || refreshParam === 'true';
      sendJson(res, 200, {
        ok: true,
        agents: discoverLocalCliAgents({ refresh }),
      });
      return;
    }

    const localAgentMcpMatch = pathname.match(/^\/api\/local-agents\/([^/]+)\/mcp$/);
    if (localAgentMcpMatch && req.method === 'POST') {
      const id = decodeURIComponent(localAgentMcpMatch[1]);
      const body = await readJsonBody(req);
      const action = body?.action === 'disconnect' ? 'disconnect' : 'connect';
      const result = syncLocalAgentMcpConfig(id, {
        action,
        serverUrl: `http://127.0.0.1:${PORT}/mcp`,
        authToken: studioAuth.token,
      });
      sendJson(res, 200, {
        ...result,
        ok: Boolean(result?.ok),
        agents: discoverLocalCliAgents({ refresh: true }),
      });
      return;
    }

    const localAgentTestMatch = pathname.match(/^\/api\/local-agents\/([^/]+)\/test$/);
    if (localAgentTestMatch && req.method === 'POST') {
      const id = decodeURIComponent(localAgentTestMatch[1]);
      const startedAt = Date.now();
      const result = await runLocalCliAgentText({
        agentId: id,
        prompt: '请仅用一句话（不超过15字）回复：本机 AI 联通成功。',
        timeoutMs: 45000,
      });
      sendJson(res, 200, {
        ok: Boolean(result?.ok),
        text: result?.text || '',
        latencyMs: Number(result?.latencyMs ?? (Date.now() - startedAt)),
        usedModel: result?.usedModel || '',
        error: result?.ok ? undefined : result?.error || '本地 CLI 连通测试失败',
      });
      return;
    }

    // Universal Multi-Channel × Multi-Model × Multi-Category Registry (Connect Any Model)
    if (req.method === 'GET' && pathname === '/api/model-registry') {
      sendJson(res, 200, sanitizeModelRegistry(loadModelRegistry(WORKSPACES_BASE)));
      return;
    }

    if (req.method === 'POST' && pathname === '/api/model-registry/channels/test') {
      const body = await readJsonBody(req);
      const result = await testChannel(WORKSPACES_BASE, body || {});
      sendJson(res, 200, result);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/model-registry/channels') {
      const body = await readJsonBody(req);
      try {
        const saved = upsertChannel(WORKSPACES_BASE, body || {});
        sendJson(res, 200, sanitizeModelRegistry(saved.registry));
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err?.message || String(err) });
      }
      return;
    }

    const delChannelMatch = pathname.match(/^\/api\/model-registry\/channels\/([^/]+)$/);
    if (delChannelMatch && req.method === 'DELETE') {
      try {
        const removed = deleteChannel(WORKSPACES_BASE, decodeURIComponent(delChannelMatch[1]));
        sendJson(res, 200, sanitizeModelRegistry(removed.registry));
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err?.message || String(err) });
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/model-registry/models/test') {
      const body = await readJsonBody(req);
      const result = await testCustomModel(WORKSPACES_BASE, body || {});
      sendJson(res, 200, result);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/model-registry/models') {
      const body = await readJsonBody(req);
      try {
        const saved = upsertCustomModel(WORKSPACES_BASE, body || {});
        sendJson(res, 200, {
          registry: sanitizeModelRegistry(saved.registry),
          models: getAllAvailableModels(),
        });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err?.message || String(err) });
      }
      return;
    }

    const delCustomModelMatch = pathname.match(/^\/api\/model-registry\/models\/([^/]+)$/);
    if (delCustomModelMatch && req.method === 'DELETE') {
      try {
        const removed = deleteCustomModel(WORKSPACES_BASE, decodeURIComponent(delCustomModelMatch[1]));
        sendJson(res, 200, {
          registry: sanitizeModelRegistry(removed.registry),
          models: getAllAvailableModels(),
        });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err?.message || String(err) });
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/model-registry/defaults') {
      const { category, modelId } = await readJsonBody(req);
      try {
        const updated = setDefaultModel(WORKSPACES_BASE, category, modelId ?? '');
        sendJson(res, 200, {
          registry: sanitizeModelRegistry(updated.registry),
          models: getAllAvailableModels(),
        });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err?.message || String(err) });
      }
      return;
    }

    // 100-Episode Series Matrix & Stripboard
    if (req.method === 'POST' && pathname === '/api/series/batch-episodes') {
      const { targetCount } = await readJsonBody(req);
      pushUndo();
      state.episodes = generateBatchEpisodes(state.episodes, targetCount || 60, state.project.title, {
        demoMode: Boolean(state.project?.isDemoTemplate),
      });
      if (state.bible) state.bible.episodePlanCount = state.episodes.length;
      flushWorkspace();
      broadcastState('series_batch_generated');
      sendJson(res, 200, state);
      return;
    }

    const seriesEpMatch = pathname.match(/^\/api\/series\/episodes\/([^/]+)$/);
    if (seriesEpMatch && req.method === 'PATCH') {
      const patch = await readJsonBody(req);
      const target = state.episodes.find((e) => e.id === seriesEpMatch[1]);
      if (target) {
        Object.assign(target, patch);
        flushWorkspace();
        broadcastState('series_episode_updated');
      }
      sendJson(res, 200, state);
      return;
    }

    if (req.method === 'GET' && pathname === '/api/series/stripboard') {
      sendJson(res, 200, buildStripboard(state.episodes));
      return;
    }

    if (req.method === 'GET' && pathname === '/api/series/routing-board') {
      const routing = buildSceneRoutingBoard(state.episodes, state.assets || []);
      const stripboard = buildStripboard(state.episodes);
      const callSheetMd = buildCallSheetMarkdown(state.project, routing);
      sendJson(res, 200, {
        ok: true,
        stripboard,
        routes: routing.routes,
        summary: routing.summary,
        routeOptions: SCENE_PRODUCTION_ROUTES,
        callSheetMd,
      });
      return;
    }

    const sceneRouteMatch = pathname.match(/^\/api\/scenes\/([^/]+)\/route$/);
    if (sceneRouteMatch && req.method === 'POST') {
      const sceneId = decodeURIComponent(sceneRouteMatch[1]);
      const body = await readJsonBody(req);
      const nextMode = String(body?.productionMode || '').trim();
      const validRoute = SCENE_PRODUCTION_ROUTES.find((r) => r.id === nextMode);
      if (!validRoute) {
        sendJson(res, 400, { ok: false, error: `未知的制片路由模式: ${nextMode}` });
        return;
      }

      let foundEp = null;
      let foundScene = null;
      for (const ep of state.episodes || []) {
        const sc = (ep.scenes || []).find((s) => s.id === sceneId);
        if (sc) {
          foundEp = ep;
          foundScene = sc;
          break;
        }
        const bd = (ep.breakdown || []).find((b) => b.id === sceneId);
        if (bd) {
          foundEp = ep;
          foundScene = bd;
          break;
        }
      }
      if (!foundScene || !foundEp) {
        sendJson(res, 404, { ok: false, error: 'Scene not found' });
        return;
      }

      pushUndo();
      foundScene.productionMode = validRoute.id;
      if (body?.elements8 && typeof body.elements8 === 'object') {
        foundScene.elements8 = { ...(foundScene.elements8 || {}), ...body.elements8 };
      }
      // Keep parallel scenes / breakdown entries in sync when both exist
      const twinScene =
        (foundEp.scenes || []).find((s) => s !== foundScene && (s.id === foundScene.id || s.sceneCode === foundScene.sceneCode)) ||
        (foundEp.breakdown || []).find((b) => b !== foundScene && (b.id === foundScene.id || b.sceneCode === foundScene.sceneCode));
      if (twinScene) {
        twinScene.productionMode = validRoute.id;
        if (foundScene.elements8) twinScene.elements8 = foundScene.elements8;
      }

      let updatedShotCount = 0;
      let skippedLockedCount = 0;
      const mapped = mapSceneRouteToShotConfig(validRoute.id);
      if (body?.propagateToShots !== false) {
        for (const shot of foundEp.shots || []) {
          const belongs =
            shot.sceneId === foundScene.id ||
            (foundScene.sceneCode && shot.scene && shot.scene.includes(foundScene.sceneCode));
          if (!belongs) continue;
          if (shot.ownership === 'locked') {
            skippedLockedCount += 1;
            continue;
          }
          shot.productionMode = mapped.shotMode;
          if (mapped.vfxOp) shot.vfxOp = mapped.vfxOp;
          shot.updatedAt = new Date().toISOString();
          updatedShotCount += 1;
        }
      }

      flushWorkspace();
      broadcastState('scene_routed');
      const routing = buildSceneRoutingBoard(state.episodes, state.assets || []);
      sendJson(res, 200, {
        ok: true,
        sceneId: foundScene.id,
        productionMode: validRoute.id,
        updatedShotCount,
        skippedLockedCount,
        routing,
        state,
      });
      return;
    }

    // Adaptation Lab (拉片拆解 -> 编译画布)
    if (req.method === 'POST' && pathname === '/api/adapt/analyze') {
      const { sourceInput, sourceType } = await readJsonBody(req);
      pushUndo();
      const analysis = analyzeAdaptationReference(sourceInput, sourceType);
      if (!state.adaptations) state.adaptations = [];
      state.adaptations.unshift(analysis);
      flushWorkspace();
      broadcastState('adaptation_analyzed');
      sendJson(res, 200, { analysis, state });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/adapt/build-canvas') {
      const { analysisId, directionId } = await readJsonBody(req);
      const analysis = (state.adaptations || []).find((a) => a.id === analysisId);
      const dir = analysis?.directions.find((d) => d.id === directionId) || analysis?.directions[0];
      if (!dir) {
        sendJson(res, 404, { error: 'Adaptation direction not found' });
        return;
      }
      pushUndo();
      const ep = getActiveEpisode();
      ep.title = `${ep.code} · 改编：${dir.title.slice(0, 14)}`;
      ep.logline = `${dir.keptStructure} — ${dir.worldPivot}`;
      ep.shots = [];
      ep.canvasNodes = [];
      ep.canvasEdges = [];
      hydrateEpisodeIfEmpty(ep, state.providers.defaultVideoModel, { isDemoTemplate: true });
      flushWorkspace();
      broadcastState('adaptation_built');
      sendJson(res, 200, state);
      return;
    }

    // Auteur 4.0: Real FFmpeg Video Deconstruct, Fast Draft Animatic, Code-to-Video Motion & ReviewStudio
    if (req.method === 'POST' && pathname === '/api/adapt/deconstruct') {
      const body = await readJsonBody(req);
      const cmdRes = await executeCommand('local_video_deconstruct', body || {}, buildCommandContext('human'));
      sendJson(res, 200, { ...cmdRes, state });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/animatic/draft') {
      await readJsonBody(req);
      const cmdRes = await executeCommand('animatic_compile_draft', {}, buildCommandContext('human'));
      sendJson(res, 200, { ...cmdRes, state });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/motion/render') {
      const body = await readJsonBody(req);
      const cmdRes = await executeCommand('code_motion_render', body || {}, buildCommandContext('human'));
      sendJson(res, 200, { ...cmdRes, state });
      return;
    }

    // OpenTV-grade Canvas Node Update, Single-Node Run (TakeHistory), A/B Branch, ConsistencyLock & 3D Capture
    if (req.method === 'POST' && pathname === '/api/canvas/consistency-lock') {
      const lock = await readJsonBody(req);
      const ep = getActiveEpisode();
      pushUndo();
      ep.consistencyLock = lock;
      flushWorkspace();
      broadcastState('consistency_lock_updated');
      sendJson(res, 200, state);
      return;
    }

    const canvasNodePatchMatch = pathname.match(/^\/api\/canvas\/nodes\/([^/]+)$/);
    if (canvasNodePatchMatch && req.method === 'PATCH') {
      const patch = await readJsonBody(req);
      const ep = getActiveEpisode();
      const node = (ep.canvasNodes || []).find((n) => n.id === canvasNodePatchMatch[1]);
      if (!node) {
        sendJson(res, 404, { error: 'Node not found' });
        return;
      }
      const isExplicitUnlock = patch.ownership !== undefined && patch.ownership !== 'locked';
      if (node.ownership === 'locked' && !isExplicitUnlock) {
        sendJson(res, 409, {
          ok: false,
          code: 'LOCKED_ENTITY',
          error: `画布节点「${node.title}」已锁定 (locked)，请先解锁后再修改。`,
          state,
        });
        return;
      }
      pushUndo();
      if (patch.data) {
        node.data = { ...(node.data || {}), ...patch.data };
        delete patch.data;
      }
      Object.assign(node, patch);
      bumpRevision();
      flushWorkspace();
      broadcastState('canvas_node_updated', {
        actor: 'human',
        touchedNodeIds: [node.id],
        revision: state.revision,
      });
      sendJson(res, 200, state);
      return;
    }

    const canvasNodeRunMatch = pathname.match(/^\/api\/canvas\/nodes\/([^/]+)\/run$/);
    if (canvasNodeRunMatch && req.method === 'POST') {
      const body = await readJsonBody(req);
      const nodeId = decodeURIComponent(canvasNodeRunMatch[1]);
      const cmdRes = await executeCommand(
        'canvas_run_node',
        { nodeId, idempotencyKey: body?.idempotencyKey },
        buildCommandContext('human')
      );
      if (cmdRes.code === 'NOT_FOUND') {
        sendJson(res, 404, { ...cmdRes, state });
        return;
      }
      sendJson(res, 200, { ...cmdRes, state });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/canvas/ab-branch') {
      const { sourceNodeId, modelA, modelB, nodeType } = await readJsonBody(req);
      const cmdRes = await executeCommand(
        'canvas_spawn_ab',
        { sourceNodeId, modelA, modelB, nodeType },
        buildCommandContext('human')
      );
      if (cmdRes.code === 'NOT_FOUND') {
        sendJson(res, 404, { error: cmdRes.error || 'Source node not found' });
        return;
      }
      sendJson(res, 200, state);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/stage3d/capture') {
      const { name, angleLabel, dataBase64, wireToVideo } = await readJsonBody(req);
      const ep = getActiveEpisode();
      pushUndo();
      const fileName = `stage3d_${Date.now().toString(36)}.png`;
      const buf = Buffer.from(String(dataBase64 || '').replace(/^data:[^;]+;base64,/, ''), 'base64');
      fs.writeFileSync(path.join(activeWorkspaceDir, 'media', fileName), buf);
      const mediaUrl = `/media/${fileName}`;
      const now = new Date().toISOString();
      const imgNodeId = `n_3dcap_img_${Date.now().toString(36)}`;
      const maxY = (ep.canvasNodes || []).reduce((m, n) => Math.max(m, n.y || 0), 0);
      const y3d = maxY + 330;
      ep.canvasNodes.push({
        id: imgNodeId,
        type: 'image',
        title: `3D 截机位 · ${name || '白模构图'} (${angleLabel || 'Custom'})`,
        subtitle: '3D 空间锁定参考帧 · Img2Img 风格化',
        x: 400,
        y: y3d,
        ownership: 'external_import',
        status: 'done',
        data: {
          model: 'Nano Banana 3 / Edit',
          mode: 'multi_ref_i2i',
          aspectRatio: state.project.aspectRatio,
          previewUrl: mediaUrl,
          prompt: `严格保持 3D 白模建筑透视与机位角度(${angleLabel || 'Custom'})，渲染为《${state.project.title}》写实电影光影。`,
          activeTakeIndex: 0,
          takeHistory: [{ id: 't3d1', label: `3D ${angleLabel || 'Angle'}`, previewUrl: mediaUrl, model: 'Three.js 3D Stage', costUsd: 0, createdAt: now }],
        },
      });
      if (wireToVideo) {
        const vidNodeId = `n_3dcap_vid_${Date.now().toString(36)}`;
        ep.canvasNodes.push({
          id: vidNodeId,
          type: 'video',
          title: `3D 空间锁定视频 · ${angleLabel || 'Shot'}`,
          subtitle: 'image-to-video · 空间零漂移',
          x: 780,
          y: y3d,
          ownership: 'agent_draft',
          status: 'idle',
          data: {
            model: state.providers.defaultVideoModel,
            mode: 'image-to-video',
            durationSec: 4,
            prompt: 'Slow cinematic camera move respecting exact 3D spatial geometry and sightlines.',
            activeTakeIndex: 0,
            takeHistory: [],
          },
        });
        ep.canvasEdges.push({
          id: `e_3d_wire_${Date.now().toString(36)}`,
          from: imgNodeId,
          to: vidNodeId,
          targetHandle: 'first_frame',
          kind: 'consistency',
          label: '3D空间锁→生视频',
        });
      }
      flushWorkspace();
      broadcastState('stage3d_captured');
      sendJson(res, 200, state);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/dailies/note') {
      const { shotId, author, role, timecode, comment } = await readJsonBody(req);
      const ep = getActiveEpisode();
      const shot = ep.shots.find((s) => s.id === shotId);
      if (shot) {
        pushUndo();
        if (!shot.dailiesNotes) shot.dailiesNotes = [];
        shot.dailiesNotes.unshift({
          id: `dn_${Date.now().toString(36)}`,
          author: author || '导演审片',
          role: role || 'director',
          timecode: timecode || '00:01.2',
          comment: comment || '局部节奏需返修',
          resolved: false,
          createdAt: new Date().toISOString(),
        });
        shot.qcStatus = 'needs_fix';
        flushWorkspace();
        broadcastState('dailies_note_added');
      }
      sendJson(res, 200, state);
      return;
    }

    // Auteur 4.0 ReviewStudio: Frame Annotations, One-Click Digest & Diff Accept/Revert
    if (req.method === 'POST' && pathname === '/api/review/annotations') {
      const body = await readJsonBody(req);
      const cmdRes = await executeCommand('review_add_annotation', body || {}, buildCommandContext('human'));
      sendJson(res, 200, { ...cmdRes, state });
      return;
    }

    const reviewAnnDelMatch = pathname.match(/^\/api\/review\/annotations\/([^/]+)$/);
    if (reviewAnnDelMatch && req.method === 'DELETE') {
      const annId = decodeURIComponent(reviewAnnDelMatch[1]);
      const ep = getActiveEpisode();
      pushUndo();
      if (ep) {
        ep.reviewAnnotations = (ep.reviewAnnotations || []).filter((a) => a.id !== annId);
        for (const s of ep.shots || []) {
          if (Array.isArray(s.dailiesNotes)) {
            s.dailiesNotes = s.dailiesNotes.filter((n) => n.id !== annId);
          }
        }
      }
      bumpRevision();
      flushWorkspace();
      broadcastState('review_annotation_deleted', { actor: 'human', revision: state.revision });
      sendJson(res, 200, { ok: true, state });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/review/digest') {
      const body = await readJsonBody(req);
      const cmdRes = await executeCommand('review_digest_annotations', body || {}, buildCommandContext('human'));
      sendJson(res, 200, { ...cmdRes, state });
      return;
    }

    const reviewDiffResolveMatch = pathname.match(/^\/api\/review\/diffs\/([^/]+)\/resolve$/);
    if (reviewDiffResolveMatch && req.method === 'POST') {
      const diffId = decodeURIComponent(reviewDiffResolveMatch[1]);
      const body = await readJsonBody(req);
      const action = body?.action;
      if (action !== 'accept' && action !== 'revert') {
        sendJson(res, 400, { ok: false, error: "action must be 'accept' or 'revert'" });
        return;
      }
      const ep = getActiveEpisode();
      const diff = (ep?.reviewDiffs || []).find((d) => d.id === diffId);
      if (!diff) {
        sendJson(res, 404, { ok: false, error: `Review diff not found: ${diffId}` });
        return;
      }

      pushUndo();
      const nowIso = new Date().toISOString();
      const linkedAnn = diff.annotationId
        ? (ep.reviewAnnotations || []).find((a) => a.id === diff.annotationId)
        : null;

      if (action === 'accept') {
        diff.status = 'accepted';
        diff.resolvedAt = nowIso;
        if (linkedAnn) {
          linkedAnn.status = 'accepted';
          linkedAnn.resolvedAt = nowIso;
        }
      } else {
        const snap = diff.beforeSnapshot || {};
        const restoreVisualPrompt = diff.beforePrompt !== undefined ? diff.beforePrompt : snap.visualPrompt;
        const restoreVideoPrompt = snap.videoPrompt !== undefined ? snap.videoPrompt : diff.beforePrompt;
        const restorePreviewUrl = diff.beforePreviewUrl !== undefined ? diff.beforePreviewUrl : snap.previewUrl;
        const restoreFraming = diff.beforeFraming !== undefined ? diff.beforeFraming : snap.framing;
        const restoreCameraMove = diff.beforeCameraMove !== undefined ? diff.beforeCameraMove : snap.cameraMove;
        const restoreDurationSec = diff.beforeDurationSec !== undefined ? diff.beforeDurationSec : snap.durationSec;

        const shot = (diff.shotId || diff.shotCode)
          ? (ep.shots || []).find((s) => (diff.shotId && s.id === diff.shotId) || (diff.shotCode && s.code === diff.shotCode))
          : null;
        if (shot) {
          if (restoreVisualPrompt !== undefined) shot.visualPrompt = restoreVisualPrompt;
          if (restoreVideoPrompt !== undefined) shot.videoPrompt = restoreVideoPrompt;
          if (restorePreviewUrl !== undefined) shot.previewUrl = restorePreviewUrl;
          if (restoreFraming !== undefined) shot.framing = restoreFraming;
          if (restoreCameraMove !== undefined) shot.cameraMove = restoreCameraMove;
          if (restoreDurationSec !== undefined && Number.isFinite(Number(restoreDurationSec))) {
            shot.durationSec = Number(restoreDurationSec);
          }
          if (snap.notes !== undefined) shot.notes = snap.notes;
          shot.updatedAt = nowIso;
        }

        const linkedNode =
          (diff.nodeId ? (ep.canvasNodes || []).find((n) => n.id === diff.nodeId) : null) ||
          (shot ? (ep.canvasNodes || []).find((n) => n.refId === shot.id) : null);
        if (linkedNode) {
          if (!linkedNode.data) linkedNode.data = {};
          if (restoreVisualPrompt !== undefined) linkedNode.data.prompt = restoreVisualPrompt;
          if (restorePreviewUrl !== undefined) linkedNode.data.previewUrl = restorePreviewUrl;
          if (restoreDurationSec !== undefined && Number.isFinite(Number(restoreDurationSec))) {
            linkedNode.data.durationSec = Number(restoreDurationSec);
          }
          linkedNode.subtitle = `${linkedNode.data.durationSec ?? shot?.durationSec ?? 3.5}s · ${restoreCameraMove || linkedNode.data.mode || '已回退'}`;
        }

        diff.status = 'reverted';
        diff.resolvedAt = nowIso;
        if (linkedAnn) {
          linkedAnn.status = 'reverted';
          linkedAnn.resolvedAt = nowIso;
        }
      }

      bumpRevision();
      flushWorkspace();
      broadcastState('review_diff_resolved', { actor: 'human', revision: state.revision });
      sendJson(res, 200, { ok: true, diff, state });
      return;
    }

    // Multi-project Hub endpoints
    if (req.method === 'GET' && pathname === '/api/projects') {
      sendJson(res, 200, {
        activeProjectId,
        projects: listAllProjects(),
        templates: PROJECT_TEMPLATES,
        marketplaceSkills: SKILL_MARKETPLACE,
      });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/projects') {
      const body = await readJsonBody(req);
      const createdRes = createProjectInternal(body);
      broadcastState('project_created', { actor: 'human', revision: state.revision });
      sendJson(res, 200, createdRes);
      return;
    }

    // Nonlinear Entry: Direct NLE Rough Cut (.otio / .fcpxml) + Optional NAS Bind -> Skip Script straight to Hybrid VFX
    if (req.method === 'POST' && pathname === '/api/projects/create-from-nle') {
      try {
        const body = await readJsonBody(req);
        const fileName = String(body?.fileName || 'rough_cut.otio');
        const content = String(body?.content || '');
        if (!content.trim()) {
          sendJson(res, 400, { ok: false, error: '请上传有效的 .otio 或 .fcpxml 粗剪时间线文件' });
          return;
        }
        const nasCfg = loadNasConfig(WORKSPACES_BASE);
        const parsed = parseNleTimelineToShots(content, fileName, {
          pathMappings: nasCfg.pathMappings || [],
        });
        if (!parsed.shots || parsed.shots.length === 0) {
          sendJson(res, 400, { ok: false, error: '未在时间线文件中解析出有效镜头片段（Clip）' });
          return;
        }
        const baseTitle =
          String(body?.title || '').trim() ||
          String(parsed.timelineName || fileName)
            .replace(/\.(otio|fcpxml|xml)$/i, '')
            .trim() ||
          'NLE Hybrid Cut';
        const createdRes = createProjectInternal({
          title: baseTitle,
          blank: true,
          aspectRatio: body?.aspectRatio || '16:9',
          formatType: 'cinema_series',
          workspaceLens: 'cinema_series',
          targetEpisodes: 1,
          logline: `NLE 实拍粗剪直入（${parsed.format.toUpperCase()} · ${parsed.shots.length} 镜）`,
        });
        const ep = getActiveEpisode();
        if (ep) {
          ep.title = `${baseTitle} · Rough Cut`;
          ep.shots = parsed.shots;
          ep.scriptText = `[NLE Rough Cut Direct Ingest] Imported ${parsed.shots.length} shots from ${fileName} (${parsed.format.toUpperCase()}). Skipped script phase — ready for Hybrid V2V & Dual-Track NLE Roundtrip.`;
        }
        let mountedNas = null;
        const nasRootPath = String(body?.nasRootPath || '').trim();
        if (nasRootPath && fs.existsSync(nasRootPath) && fs.statSync(nasRootPath).isDirectory()) {
          try {
            const mRes = await mediaPool.mountFolder({
              projectId: activeProjectId,
              projectRootDir: activeWorkspaceDir,
              folderPath: nasRootPath,
              label: `NAS · ${path.basename(nasRootPath)}`,
            });
            mountedNas = formatMediaPoolFolderDto(mRes.folder);
          } catch {
            // do not fail NLE workspace creation if optional NAS path cannot be mounted
          }
        }
        flushWorkspace();
        broadcastState('project_created_from_nle', { actor: 'human', revision: state.revision });
        sendJson(res, 200, {
          ok: true,
          ...createdRes,
          format: parsed.format,
          timelineName: parsed.timelineName,
          importedCount: parsed.shots.length,
          nasRemappedCount: parsed.nasRemappedCount || 0,
          mountedNas,
          state,
          projects: listAllProjects(),
        });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err?.message || String(err) });
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/projects/link') {
      try {
        const body = await readJsonBody(req);
        const linked = storage.linkExternalFolder({
          folderPath: body?.folderPath,
          title: body?.title,
          workspaceLens: body?.workspaceLens,
          createBlankWorkspaceFn: createBlankWorkspace,
        });
        activeProjectId = linked.projectId;
        activeWorkspaceDir = linked.rootDir;
        state = normalizeState(linked.state, linked.rootDir);
        if (state.project) {
          state.project.id = linked.projectId;
          state.project.workspaceDir = linked.rootDir;
        }
        applyHistoryCountsToState(state, linked.projectId);
        broadcastState('project_linked', {
          actor: 'human',
          toolName: 'project_link_external',
          summary: `链接本地文件夹「${state.project?.title || linked.projectId}」(${linked.rootDir})`,
          revision: state.revision,
        });
        sendJson(res, 200, {
          ok: true,
          projectId: linked.projectId,
          activeProjectId,
          isLinked: true,
          rootDir: linked.rootDir,
          initialized: linked.initialized,
          state,
          projects: listAllProjects(),
        });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err?.message || String(err) });
      }
      return;
    }

    // Local Media Pool Zero-Copy Streaming, Thumbnails & GB-Scale Binary Upload
    const mpStreamMatch = pathname.match(/^\/api\/media-pool\/stream\/([^/]+)$/);
    if (req.method === 'GET' && mpStreamMatch) {
      mediaPool.streamMediaPoolItem(req, res, decodeURIComponent(mpStreamMatch[1]));
      return;
    }

    const mpThumbMatch = pathname.match(/^\/api\/media-pool\/thumb\/(.+)$/);
    if (req.method === 'GET' && mpThumbMatch) {
      mediaPool.serveThumbnail(req, res, activeWorkspaceDir, decodeURIComponent(mpThumbMatch[1]));
      return;
    }

    if (req.method === 'POST' && pathname === '/api/media/upload-stream') {
      try {
        const rawHeaderName = req.headers['x-file-name'] || urlObj.searchParams.get('fileName') || 'upload.bin';
        let decodedName = String(rawHeaderName);
        try {
          decodedName = decodeURIComponent(decodedName);
        } catch {
          // keep raw name
        }
        const subDir = String(urlObj.searchParams.get('subDir') || 'media');
        const uploaded = await mediaPool.handleBinaryStreamUpload(req, {
          projectId: activeProjectId,
          projectRootDir: activeWorkspaceDir,
          fileName: decodedName,
          subDir,
        });
        sendJson(res, 200, {
          ok: true,
          ...uploaded,
          item: formatMediaPoolItemDto(uploaded.item),
        });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err?.message || String(err) });
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/api/media-pool') {
      const folderId = urlObj.searchParams.get('folderId') || undefined;
      const kind = urlObj.searchParams.get('kind') || undefined;
      const q = urlObj.searchParams.get('q') || undefined;
      const folders = storage.listMediaPoolFolders(activeProjectId).map(formatMediaPoolFolderDto);
      const items = storage
        .listMediaPoolItems(activeProjectId, { folderId, kind, q, limit: 2000 })
        .map(formatMediaPoolItemDto);
      sendJson(res, 200, { ok: true, folders, items });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/media-pool/folders/mount') {
      try {
        const body = await readJsonBody(req);
        const mounted = await mediaPool.mountFolder({
          projectId: activeProjectId,
          projectRootDir: activeWorkspaceDir,
          folderPath: body?.folderPath,
          label: body?.label,
        });
        sendJson(res, 200, {
          ok: true,
          folder: formatMediaPoolFolderDto(mounted.folder),
          items: (mounted.items || []).map(formatMediaPoolItemDto),
          stats: mounted.stats,
        });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err?.message || String(err) });
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/media-pool/check-online') {
      const statusRes = mediaPool.checkOnlineStatus(activeProjectId);
      const folders = storage.listMediaPoolFolders(activeProjectId).map(formatMediaPoolFolderDto);
      const items = storage.listMediaPoolItems(activeProjectId, { limit: 2000 }).map(formatMediaPoolItemDto);
      sendJson(res, 200, { ok: true, ...statusRes, folders, items });
      return;
    }

    const mpFolderMatch = pathname.match(/^\/api\/media-pool\/folders\/([^/]+)$/);
    if (req.method === 'DELETE' && mpFolderMatch) {
      const folderId = decodeURIComponent(mpFolderMatch[1]);
      const result = mediaPool.unmountFolder(folderId);
      sendJson(res, 200, result);
      return;
    }

    const mpRescanMatch = pathname.match(/^\/api\/media-pool\/folders\/([^/]+)\/rescan$/);
    if (req.method === 'POST' && mpRescanMatch) {
      try {
        const folderId = decodeURIComponent(mpRescanMatch[1]);
        const scanned = await mediaPool.scanFolder({
          projectId: activeProjectId,
          projectRootDir: activeWorkspaceDir,
          folderId,
        });
        sendJson(res, 200, {
          ok: true,
          folder: formatMediaPoolFolderDto(scanned.folder),
          items: (scanned.items || []).map(formatMediaPoolItemDto),
          stats: scanned.stats,
        });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err?.message || String(err) });
      }
      return;
    }

    const mpRelinkMatch = pathname.match(/^\/api\/media-pool\/folders\/([^/]+)\/relink$/);
    if (req.method === 'POST' && mpRelinkMatch) {
      try {
        const folderId = decodeURIComponent(mpRelinkMatch[1]);
        const body = await readJsonBody(req);
        const relinked = await mediaPool.relinkFolder({
          projectId: activeProjectId,
          projectRootDir: activeWorkspaceDir,
          folderId,
          newFolderPath: body?.newFolderPath,
        });
        sendJson(res, 200, {
          ok: true,
          ...relinked,
          folder: formatMediaPoolFolderDto(relinked.folder),
        });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err?.message || String(err) });
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/media-pool/import-doc') {
      try {
        const body = await readJsonBody(req);
        const item = storage.getMediaPoolItem(String(body?.itemId || ''));
        if (!item) {
          sendJson(res, 404, { ok: false, error: '未找到对应的本地媒体池文档条目' });
          return;
        }
        const parsed = parseLocalDocumentFile(item.abs_path);
        if (!parsed.ok) {
          sendJson(res, 400, { ok: false, error: parsed.error || '文档解析失败' });
          return;
        }
        const ep = getActiveEpisode();
        pushUndo();
        let summaryNote = `已解析并导入 ${item.name}`;

        if (parsed.format === 'srt' || parsed.format === 'vtt' || parsed.format === 'ass') {
          const cues = parsed.cues || [];
          if (cues.length && ep) {
            if (!Array.isArray(ep.audioClips)) ep.audioClips = [];
            cues.slice(0, 60).forEach((c, idx) => {
              const targetShot = (ep.shots || [])[idx];
              if (targetShot && !targetShot.dialogue) {
                targetShot.dialogue = c.text;
              }
            });
            summaryNote = `已解析字幕 ${item.name}（共 ${cues.length} 条时间轴字幕）`;
          }
        } else if (parsed.format === 'xlsx' || parsed.format === 'csv' || parsed.format === 'tsv') {
          const records = parsed.records || [];
          if (records.length && ep) {
            if (!Array.isArray(ep.shots)) ep.shots = [];
            let added = 0;
            for (const rec of records.slice(0, 80)) {
              const vals = Object.values(rec).map((v) => String(v || '').trim()).filter(Boolean);
              if (!vals.length) continue;
              const shotIdx = ep.shots.length + 1;
              const title = rec['镜头'] || rec['标题'] || rec['场次'] || rec.title || rec.scene || vals[0];
              const prompt = rec['画面描述'] || rec['提示词'] || rec['内容'] || rec.prompt || rec.description || vals.slice(1).join(' · ') || title;
              const dialogue = rec['台词'] || rec['对白'] || rec.dialogue || '';
              const dur = Number(rec['时长'] || rec.duration || rec.durationSec || 4) || 4;
              ep.shots.push({
                id: `shot_imp_${Date.now().toString(36)}_${shotIdx}`,
                code: `${ep.code}·${String(shotIdx).padStart(2, '0')}`,
                scene: String(rec['场次'] || rec.scene || '表格导入场次').slice(0, 32),
                title: String(title).slice(0, 40),
                durationSec: Math.max(1, Math.min(30, dur)),
                framing: String(rec['景别'] || rec.framing || '中景 Medium'),
                cameraMove: String(rec['运镜'] || rec.camera || '固定 Fixed'),
                visualPrompt: String(prompt),
                dialogue: String(dialogue),
                castIds: [],
                ownership: 'user_edited',
                previewUrl: '',
                mediaType: 'image',
                updatedAt: new Date().toISOString(),
                notes: `导入自 ${item.name}`,
                qcStatus: 'pending',
              });
              added++;
            }
            summaryNote = `已从表格 ${item.name} 批量导入 ${added} 条分镜镜头`;
          }
        } else {
          // Script document (.docx / .fountain / .txt / .md)
          const splits = parsed.episodeSplits || [];
          if (splits.length > 1) {
            for (let i = 0; i < splits.length; i++) {
              const sp = splits[i];
              const code = `EP${String(i + 1).padStart(2, '0')}`;
              let targetEp = state.episodes.find((e) => e.code === code);
              if (!targetEp) {
                targetEp = {
                  id: `ep_${String(i + 1).padStart(2, '0')}_${Date.now().toString(36)}`,
                  code,
                  title: sp.title || `第 ${i + 1} 集`,
                  status: 'scripting',
                  scriptMd: sp.text,
                  breakdown: [],
                  shots: [],
                  canvasNodes: [],
                  canvasEdges: [],
                  audioClips: [],
                  budgetUsd: 15,
                  spentUsd: 0,
                };
                state.episodes.push(targetEp);
              } else {
                targetEp.scriptMd = sp.text;
              }
            }
            state.project.targetEpisodes = Math.max(Number(state.project.targetEpisodes || 1), state.episodes.length);
            summaryNote = `已解析 ${item.name} 并自动拆分为 ${splits.length} 集剧本入库`;
          } else if (ep) {
            ep.scriptMd = parsed.text || '';
            summaryNote = `已解析 ${item.name}（${(parsed.text || '').length} 字）写入 ${ep.code} 剧本`;
          }
        }

        flushWorkspace();
        broadcastState('document_imported');
        sendJson(res, 200, { ok: true, note: summaryNote, parsedSummary: parsed.summary, state });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err?.message || String(err) });
      }
      return;
    }

    // Storage Health, SQLite Index Rebuild & Cost/Audit Ledger APIs
    if (req.method === 'GET' && pathname === '/api/storage/status') {
      sendJson(res, 200, storage.getStorageStatus());
      return;
    }

    if (req.method === 'POST' && pathname === '/api/storage/rebuild-index') {
      const rebuilt = storage.rebuildIndexFromDisk(WORKSPACES_BASE);
      storage.recordAudit({
        projectId: activeProjectId,
        actor: 'human',
        toolName: 'storage_rebuild_index',
        summary: `重建 SQLite WAL 索引（已索引 ${rebuilt.indexedCount} 个项目，含 ${rebuilt.linkedCount} 个外链目录）`,
        status: 'ok',
        revision: Number(state?.revision || 0),
      });
      sendJson(res, 200, {
        ok: true,
        rebuilt,
        status: storage.getStorageStatus(),
        projects: listAllProjects(),
      });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/ledger/summary') {
      const filterProjectId = urlObj.searchParams.get('projectId') || null;
      sendJson(res, 200, storage.getCostSummary(filterProjectId));
      return;
    }

    const openProjMatch = pathname.match(/^\/api\/projects\/([^/]+)\/open$/);
    if (openProjMatch && req.method === 'POST') {
      const next = switchActiveProject(decodeURIComponent(openProjMatch[1]));
      sendJson(res, 200, { activeProjectId, state: next, projects: listAllProjects() });
      return;
    }

    const delProjMatch = pathname.match(/^\/api\/projects\/([^/]+)$/);
    if (delProjMatch && req.method === 'DELETE') {
      const targetId = decodeURIComponent(delProjMatch[1]).replace(/[^a-zA-Z0-9._-]/g, '');
      const all = listAllProjects();
      const targetProj = all.find((p) => p.id === targetId);
      if (!targetProj) {
        sendJson(res, 404, { error: `项目不存在: ${targetId}` });
        return;
      }
      const unlinkOnlyParam = urlObj.searchParams.get('unlinkOnly');
      const unlinkOnly = unlinkOnlyParam === 'true' || unlinkOnlyParam === '1';
      // Linked external folders default to unlinkOnly (never delete user's original external files)
      const deleteFiles = !unlinkOnly && !targetProj.isLinked;
      const removed = storage.removeProjectRecord(targetId, { deleteFiles });
      storage.recordAudit({
        projectId: targetId,
        actor: 'human',
        toolName: deleteFiles ? 'project_delete' : 'project_unlink',
        summary: deleteFiles
          ? `删除内置项目「${targetProj.title || targetId}」`
          : `取消链接本地目录「${targetProj.title || targetId}」（磁盘原文件保留完好）`,
        status: 'ok',
        revision: Number(state?.revision || 0),
      });
      if (activeProjectId === targetId) {
        const remaining = listAllProjects();
        if (remaining.length > 0) {
          switchActiveProject(remaining[0].id);
        } else {
          activeProjectId = '';
          activeWorkspaceDir = '';
          state = createStandbyState();
        }
      }
      sendJson(res, 200, {
        ok: true,
        activeProjectId,
        state,
        projects: listAllProjects(),
        unlinkedOnly: !deleteFiles,
        filesDeleted: removed.filesDeleted,
      });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/workspace') {
      sendJson(res, 200, state);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/workspace/mode') {
      const { mode } = await readJsonBody(req);
      if (['auto', 'copilot', 'manual'].includes(mode)) {
        state.project.mode = mode;
        bumpRevision();
        flushWorkspace();
        broadcastState('mode_changed', { actor: 'human', revision: state.revision });
      }
      sendJson(res, 200, state);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/agent/connector') {
      const { connector } = await readJsonBody(req);
      if (connector) {
        state.project.activeAgentConnector = connector;
        flushWorkspace();
        broadcastState('connector_changed');
      }
      sendJson(res, 200, state);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/workspace/project') {
      const patch = await readJsonBody(req);
      pushUndo();
      if (patch && typeof patch === 'object') {
        if (patch.workspaceLens) {
          patch.workspaceLens = normalizeWorkspaceLens(patch.workspaceLens, state.project.workspaceLens || 'free_canvas');
        }
        Object.assign(state.project, patch);
      }
      flushWorkspace();
      broadcastState('project_updated');
      sendJson(res, 200, state);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/workspace/reset') {
      pushUndo();
      state = createSeedWorkspace(activeWorkspaceDir, { id: activeProjectId });
      flushWorkspace();
      broadcastState('workspace_reset');
      sendJson(res, 200, state);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/workspace/undo') {
      performUndo();
      sendJson(res, 200, state);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/workspace/redo') {
      performRedo();
      sendJson(res, 200, state);
      return;
    }

    // Unified Control Plane Command & Co-pilot Human Approval Resolution
    if (req.method === 'POST' && pathname === '/api/command') {
      const body = await readJsonBody(req);
      const { tool, args, actor, expectedRevision } = body || {};
      const headerActor = String(req.headers['x-auteur-actor'] || '').toLowerCase();
      const resolvedActor = ['human', 'agent', 'mcp', 'cli'].includes(actor)
        ? actor
        : headerActor === 'cli'
          ? 'cli'
          : headerActor === 'mcp'
            ? 'mcp'
            : 'human';
      const result = await executeCommand(tool, args || {}, {
        ...buildCommandContext(resolvedActor),
        expectedRevision,
      });
      syncApprovalFromCommandResult(result, resolvedActor);
      sendJson(res, 200, result);
      return;
    }

    const typedCmdMatch = pathname.match(/^\/api\/commands\/([^/]+)$/);
    if (typedCmdMatch && req.method === 'POST') {
      const toolName = decodeURIComponent(typedCmdMatch[1]);
      const body = await readJsonBody(req);
      const headerActor = String(req.headers['x-auteur-actor'] || '').toLowerCase();
      const resolvedActor = ['human', 'agent', 'mcp', 'cli'].includes(headerActor) ? headerActor : 'human';
      const result = await executeCommand(toolName, body || {}, {
        ...buildCommandContext(resolvedActor),
        expectedRevision: body?.expectedRevision,
      });
      syncApprovalFromCommandResult(result, resolvedActor);
      sendJson(res, 200, result);
      return;
    }

    const approvalResolveMatch = pathname.match(/^\/api\/approvals\/([^/]+)\/resolve$/);
    if (approvalResolveMatch && req.method === 'POST') {
      const approvalId = decodeURIComponent(approvalResolveMatch[1]);
      const { approve, note } = await readJsonBody(req);
      const result = await executeCommand(
        'approval_resolve',
        { approvalId, approve: Boolean(approve), note },
        buildCommandContext('human')
      );
      syncApprovalFromCommandResult(result, 'human');
      sendJson(res, 200, { result, state });
      return;
    }

    // BYOK Multimodal Media Provider Gateway (image / video / audio / comfyui)
    if (req.method === 'GET' && (pathname === '/api/providers/media' || pathname === '/api/media-providers')) {
      const cfg = loadMediaProviderConfig(WORKSPACES_BASE);
      sendJson(res, 200, sanitizeMediaProviderConfig(cfg));
      return;
    }

    if (req.method === 'POST' && (pathname === '/api/providers/media' || pathname === '/api/media-providers')) {
      const patch = await readJsonBody(req);
      const saved = saveMediaProviderConfig(WORKSPACES_BASE, patch || {});
      sendJson(res, 200, sanitizeMediaProviderConfig(saved));
      return;
    }

    if (req.method === 'POST' && (pathname === '/api/providers/media/test' || pathname === '/api/media-providers/test')) {
      const body = await readJsonBody(req);
      const channel = body?.channel;
      const config = body?.config !== undefined ? body.config : body;
      const result = await testMediaProvider({
        channel,
        config,
        workspacesBase: WORKSPACES_BASE,
      });
      sendJson(res, 200, result);
      return;
    }

    // BYOA Real Agent LLM Configuration & Connection Test
    if (req.method === 'GET' && pathname === '/api/agent/config') {
      const cfg = loadAgentConfig(WORKSPACES_BASE);
      sendJson(res, 200, sanitizeAgentConfig(cfg));
      return;
    }

    if (req.method === 'POST' && pathname === '/api/agent/config') {
      const patch = await readJsonBody(req);
      const saved = saveAgentConfig(WORKSPACES_BASE, patch || {});
      sendJson(res, 200, sanitizeAgentConfig(saved));
      return;
    }

    if (req.method === 'POST' && pathname === '/api/agent/config/test') {
      const body = await readJsonBody(req);
      const saved = loadAgentConfig(WORKSPACES_BASE);
      const merged = {
        ...saved,
        ...(body || {}),
        apiKey: body?.apiKey ? body.apiKey : saved.apiKey,
      };
      const result = await testAgentConnection(merged);
      sendJson(res, 200, result);
      return;
    }

    // Stage 0 Development Bible
    if (req.method === 'PATCH' && pathname === '/api/bible') {
      const patch = await readJsonBody(req);
      pushUndo();
      state.bible = { ...(state.bible || {}), ...patch };
      if (patch.visualBible) state.project.styleBible = patch.visualBible;
      flushWorkspace();
      broadcastState('bible_updated');
      sendJson(res, 200, state);
      return;
    }

    // Stage 1 Breakdown extraction
    if (req.method === 'POST' && pathname === '/api/breakdown/extract') {
      const ep = getActiveEpisode();
      pushUndo();
      extractBreakdownFromScript(ep);
      flushWorkspace();
      broadcastState('breakdown_extracted');
      sendJson(res, 200, state);
      return;
    }

    // Episodes
    if (req.method === 'POST' && pathname === '/api/episodes') {
      const { title, logline } = await readJsonBody(req);
      pushUndo();
      const newEp = createEpisodeSkeleton(state.episodes.length + 1, title, logline);
      state.episodes.push(newEp);
      state.project.activeEpisodeId = newEp.id;
      flushWorkspace();
      broadcastState('episode_created');
      sendJson(res, 200, state);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/episodes/active') {
      const { episodeId } = await readJsonBody(req);
      const found = state.episodes.find((e) => e.id === episodeId);
      if (found) {
        state.project.activeEpisodeId = episodeId;
        hydrateEpisodeIfEmpty(found, state.providers.defaultVideoModel, {
          isDemoTemplate: Boolean(state.project?.isDemoTemplate),
        });
        flushWorkspace();
        broadcastState('episode_switched');
      }
      sendJson(res, 200, state);
      return;
    }

    if (req.method === 'PATCH' && pathname === '/api/episodes/meta') {
      const patch = await readJsonBody(req);
      const ep = getActiveEpisode();
      if (ep) {
        Object.assign(ep, patch);
        flushWorkspace();
        broadcastState('episode_meta_updated');
      }
      sendJson(res, 200, state);
      return;
    }

    // Canvas Graph
    if (req.method === 'POST' && pathname === '/api/canvas') {
      const { canvasNodes, canvasEdges } = await readJsonBody(req);
      const ep = getActiveEpisode();
      pushUndo();
      if (Array.isArray(canvasNodes)) {
        const existingLocked = new Map(
          (ep.canvasNodes || [])
            .filter((n) => n.ownership === 'locked')
            .map((n) => [n.id, n])
        );
        const mergedNodes = canvasNodes.map((incoming) => {
          const lockedOrig = existingLocked.get(incoming.id);
          if (!lockedOrig) return incoming;
          // Preserve locked node's immutable content & ownership, while allowing human layout repositioning (x/y)
          existingLocked.delete(incoming.id);
          const nextX = Number.isFinite(Number(incoming?.x)) ? Number(incoming.x) : lockedOrig.x;
          const nextY = Number.isFinite(Number(incoming?.y)) ? Number(incoming.y) : lockedOrig.y;
          return { ...lockedOrig, x: nextX, y: nextY };
        });
        // Re-preserve any locked nodes that bulk payload attempted to drop
        for (const preserved of existingLocked.values()) {
          mergedNodes.push(preserved);
        }
        ep.canvasNodes = mergedNodes;
      }
      if (Array.isArray(canvasEdges)) {
        ep.canvasEdges = canvasEdges;
      }
      bumpRevision();
      flushWorkspace();
      broadcastState('canvas_updated', { actor: 'human', revision: state.revision });
      sendJson(res, 200, state);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/canvas/run-all') {
      const body = await readJsonBody(req);
      const cmdRes = await executeCommand(
        'canvas_run_node',
        { runAll: true, idempotencyKey: body?.idempotencyKey },
        buildCommandContext('human')
      );
      sendJson(res, 200, {
        ...cmdRes,
        count: cmdRes.succeededCount || 0,
        state,
      });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/canvas/run-downstream') {
      const body = await readJsonBody(req);
      const cmdRes = await executeCommand(
        'canvas_run_node',
        { downstreamOf: body?.nodeId, idempotencyKey: body?.idempotencyKey },
        buildCommandContext('human')
      );
      sendJson(res, 200, {
        ...cmdRes,
        count: cmdRes.succeededCount || 0,
        state,
      });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/canvas/run-group') {
      const body = await readJsonBody(req);
      const cmdRes = await executeCommand(
        'canvas_run_node',
        { groupId: body?.groupId, idempotencyKey: body?.idempotencyKey },
        buildCommandContext('human')
      );
      sendJson(res, 200, {
        ...cmdRes,
        count: cmdRes.succeededCount || 0,
        state,
      });
      return;
    }

    const extractFrameMatch = pathname.match(/^\/api\/canvas\/nodes\/([^/]+)\/extract-frame$/);
    if (extractFrameMatch && req.method === 'POST') {
      const sourceNodeId = decodeURIComponent(extractFrameMatch[1]);
      const body = await readJsonBody(req);
      const position = body?.position === 'first' ? 'first' : 'last';
      const timeSec = typeof body?.timeSec === 'number' && Number.isFinite(body.timeSec) ? body.timeSec : null;
      const ep = getActiveEpisode();
      const srcNode = (ep?.canvasNodes || []).find((n) => n.id === sourceNodeId);
      if (!srcNode) {
        sendJson(res, 404, { ok: false, error: `未找到画布节点: ${sourceNodeId}` });
        return;
      }

      const activeTake =
        Array.isArray(srcNode.data?.takeHistory) && srcNode.data.takeHistory.length > 0
          ? srcNode.data.takeHistory[Math.min(Number(srcNode.data.activeTakeIndex || 0), srcNode.data.takeHistory.length - 1)]
          : null;
      const linkedShot = srcNode.refId ? (ep.shots || []).find((s) => s.id === srcNode.refId) : null;
      const rawUrl = String(activeTake?.previewUrl || srcNode.data?.previewUrl || linkedShot?.previewUrl || '').trim();
      if (!rawUrl) {
        sendJson(res, 400, { ok: false, error: '该节点暂无可抽帧的视频或画面，请先运行或上传视频。' });
        return;
      }

      const mediaDir = path.join(activeWorkspaceDir, 'media');
      fs.mkdirSync(mediaDir, { recursive: true });
      let frameMediaUrl = rawUrl;

      if (rawUrl.startsWith('/media/')) {
        const relName = path.basename(rawUrl.replace(/^\/media\//, ''));
        const srcDiskPath = path.join(mediaDir, relName);
        if (fs.existsSync(srcDiskPath) && /\.(mp4|mov|webm|mkv|m4v)$/i.test(relName)) {
          const outName = `frame_${position}_${sourceNodeId.replace(/[^a-zA-Z0-9_-]/g, '_')}_${Date.now().toString(36)}.png`;
          const outDiskPath = path.join(mediaDir, outName);
          const ffArgs =
            timeSec !== null
              ? ['-y', '-ss', String(Math.max(0, timeSec)), '-i', srcDiskPath, '-frames:v', '1', outDiskPath]
              : position === 'first'
                ? ['-y', '-i', srcDiskPath, '-frames:v', '1', outDiskPath]
                : ['-y', '-sseof', '-0.08', '-i', srcDiskPath, '-frames:v', '1', outDiskPath];
          try {
            execFileSync('ffmpeg', ffArgs, { stdio: 'ignore', timeout: 15_000 });
            if (fs.existsSync(outDiskPath) && fs.statSync(outDiskPath).size > 256) {
              frameMediaUrl = `/media/${outName}`;
            }
          } catch (ffErr) {
            sendJson(res, 500, { ok: false, error: `FFmpeg 抽帧失败：${ffErr?.message || String(ffErr)}` });
            return;
          }
        }
      }

      pushUndo();
      const labelPrefix = timeSec !== null ? `关键帧 ${timeSec.toFixed(1)}s` : position === 'first' ? '首帧参考' : '尾帧参考';
      const newNodeId = `node_frame_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
      const baseFrameX = Math.round((Number(srcNode.x) || 200) + 360);
      let frameY = Math.round(Number(srcNode.y) || 140);
      const existingNodes = Array.isArray(ep.canvasNodes) ? ep.canvasNodes : [];
      for (let attempt = 0; attempt < 8; attempt += 1) {
        const collides = existingNodes.some(
          (n) => n.type !== 'group' && Math.abs((Number(n.x) || 0) - baseFrameX) < 260 && Math.abs((Number(n.y) || 0) - frameY) < 210
        );
        if (!collides) break;
        frameY += 260;
      }
      const newNode = {
        id: newNodeId,
        type: 'image',
        title: `${labelPrefix} · ${srcNode.title}`,
        subtitle: `抽自 ${srcNode.title}`,
        x: baseFrameX,
        y: frameY,
        groupId: srcNode.groupId || null,
        status: 'done',
        ownership: 'user_edited',
        data: {
          prompt: srcNode.data?.prompt || '',
          aspectRatio: srcNode.data?.aspectRatio || state.project?.aspectRatio || '16:9',
          mode: 'multi_ref_i2i',
          previewUrl: frameMediaUrl,
          activeTakeIndex: 0,
          takeHistory: [
            {
              id: `take_frame_${Date.now().toString(36)}`,
              label: labelPrefix,
              previewUrl: frameMediaUrl,
              model: 'FFmpeg Frame Extract',
              costUsd: 0,
              createdAt: new Date().toISOString(),
            },
          ],
        },
      };
      if (!Array.isArray(ep.canvasNodes)) ep.canvasNodes = [];
      if (!Array.isArray(ep.canvasEdges)) ep.canvasEdges = [];
      ep.canvasNodes.push(newNode);
      ep.canvasEdges.push({
        id: `e_frame_${Date.now().toString(36)}`,
        from: srcNode.id,
        to: newNodeId,
        sourceHandle: 'out',
        targetHandle: 'ref_image',
        kind: 'sequence',
        label: labelPrefix,
      });
      bumpRevision();
      flushWorkspace();
      broadcastState('canvas_frame_extracted', { actor: 'human', revision: state.revision, touchedNodeIds: [newNodeId] });
      sendJson(res, 200, { ok: true, node: newNode, frameUrl: frameMediaUrl, state });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/canvas/nodes') {
      const body = await readJsonBody(req);
      const ep = getActiveEpisode();
      pushUndo();
      if (!ep.canvasNodes) ep.canvasNodes = [];
      const hasExplicitCoords =
        body.x !== undefined &&
        body.x !== null &&
        Number.isFinite(Number(body.x)) &&
        body.y !== undefined &&
        body.y !== null &&
        Number.isFinite(Number(body.y));
      let spawnX = hasExplicitCoords ? Number(body.x) : 120;
      let spawnY = hasExplicitCoords ? Number(body.y) : 120;
      if (!hasExplicitCoords && ep.canvasNodes.length > 0) {
        const isCrowded = (cx, cy) =>
          ep.canvasNodes.some(
            (n) => Math.abs((Number(n.x) || 0) - cx) < 300 && Math.abs((Number(n.y) || 0) - cy) < 240
          );
        const maxRight = ep.canvasNodes.reduce((acc, n) => Math.max(acc, Number(n.x) || 0), 0);
        const minY = ep.canvasNodes.reduce((acc, n) => Math.min(acc, Number(n.y) || 0), 120);
        let placed = false;
        for (let row = 0; row < 12 && !placed; row += 1) {
          for (let col = 0; col < 6 && !placed; col += 1) {
            const cx = Math.round(maxRight + 360 + col * 340);
            const cy = Math.round(Math.max(80, minY) + row * 280);
            if (!isCrowded(cx, cy)) {
              spawnX = cx;
              spawnY = cy;
              placed = true;
            }
          }
        }
        if (!placed) {
          spawnX = Math.round(maxRight + 360);
          spawnY = Math.round(minY);
        }
      }
      const node = {
        id: `node_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
        type: body.type || 'image',
        title: body.title || '图片节点',
        subtitle: body.subtitle || '点击即可编辑提示词与参数',
        x: spawnX,
        y: spawnY,
        ...(typeof body.width === 'number' ? { width: body.width } : {}),
        ...(typeof body.height === 'number' ? { height: body.height } : {}),
        ...(body.groupId !== undefined ? { groupId: body.groupId } : {}),
        ...(typeof body.color === 'string' ? { color: body.color } : {}),
        ...(typeof body.collapsed === 'boolean' ? { collapsed: body.collapsed } : {}),
        refId: body.refId || null,
        ownership: body.ownership || 'user_edited',
        status: body.status || 'idle',
        data: body.data || {
          prompt: '',
          model: isTextLikeNodeType(body.type)
            ? ''
            : body.type === 'video'
              ? state.providers.defaultVideoModel
              : state.providers.defaultImageModel,
          mode:
            body.type === 'text'
              ? 'llm_polish'
              : body.type === 'script'
                ? 'script_breakdown'
                : body.type === 'director'
                  ? 'director_plan'
                  : body.type === 'video'
                    ? 'image-to-video'
                    : body.type === 'audio'
                      ? 'voiceover'
                      : 'text-to-image',
          aspectRatio: state.project.aspectRatio,
          durationSec: 4,
          takeHistory: [],
          activeTakeIndex: 0,
        },
      };
      ep.canvasNodes.push(node);
      if (body.connectFrom) {
        if (!ep.canvasEdges) ep.canvasEdges = [];
        ep.canvasEdges.push({
          id: `e_${Date.now().toString(36)}`,
          from: body.connectFrom,
          to: node.id,
          sourceHandle: 'out',
          targetHandle: 'in',
          kind: node.type === 'audio' ? 'audio' : 'sequence',
          label: body.edgeLabel || undefined,
        });
      } else if (body.connectTo) {
        if (!ep.canvasEdges) ep.canvasEdges = [];
        ep.canvasEdges.push({
          id: `e_${Date.now().toString(36)}`,
          from: node.id,
          to: body.connectTo,
          sourceHandle: 'out',
          targetHandle: 'in',
          kind: node.type === 'audio' ? 'audio' : 'sequence',
          label: body.edgeLabel || undefined,
        });
      }
      bumpRevision();
      flushWorkspace();
      broadcastState('canvas_node_added', { actor: 'human', touchedNodeIds: [node.id], revision: state.revision });
      sendJson(res, 200, { node, state });
      return;
    }

    const nodeMediaMatch = pathname.match(/^\/api\/canvas\/nodes\/([^/]+)\/media$/);
    if (nodeMediaMatch && req.method === 'POST') {
      const nodeId = nodeMediaMatch[1];
      const { fileName, dataBase64 } = await readJsonBody(req);
      const ep = getActiveEpisode();
      const node = (ep.canvasNodes || []).find((n) => n.id === nodeId);
      if (!node) {
        sendJson(res, 404, { error: 'Node not found' });
        return;
      }
      pushUndo();
      const cleanName = `node_${nodeId}_${Date.now().toString(36)}_${String(fileName || 'upload.png').replace(/[^a-zA-Z0-9._-]/g, '_')}`;
      const buf = Buffer.from(String(dataBase64 || '').replace(/^data:[^;]+;base64,/, ''), 'base64');
      fs.writeFileSync(path.join(activeWorkspaceDir, 'media', cleanName), buf);
      const url = `/media/${cleanName}`;
      if (!node.data) node.data = {};
      if (!node.data.takeHistory) node.data.takeHistory = [];
      node.data.previewUrl = url;
      node.data.takeHistory.push({
        id: `up_${Date.now().toString(36)}`,
        label: `导入 · ${fileName}`,
        previewUrl: url,
        model: 'Local Upload',
        costUsd: 0,
        createdAt: new Date().toISOString(),
      });
      node.data.activeTakeIndex = node.data.takeHistory.length - 1;
      node.ownership = 'external_import';
      node.status = 'done';
      bumpRevision();
      flushWorkspace();
      broadcastState('canvas_node_media_uploaded', { actor: 'human', touchedNodeIds: [node.id], revision: state.revision });
      sendJson(res, 200, state);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/canvas/auto-layout') {
      const ep = getActiveEpisode();
      pushUndo();
      autoLayoutEpisodeCanvas(ep);
      bumpRevision();
      flushWorkspace();
      broadcastState('canvas_auto_layout', { actor: 'human', revision: state.revision });
      sendJson(res, 200, state);
      return;
    }

    // Audio
    if (req.method === 'POST' && pathname === '/api/audio/upload') {
      const { track, fileName, dataBase64, title, startSec, durationSec, volume, shotId } = await readJsonBody(req);
      const ep = getActiveEpisode();
      if (!dataBase64) {
        sendJson(res, 400, { error: 'dataBase64 is required' });
        return;
      }
      pushUndo();
      const rawName = String(fileName || 'audio.mp3').replace(/[^a-zA-Z0-9._-]/g, '_');
      const cleanName = `audio_${Date.now().toString(36)}_${rawName}`;
      const fullPath = path.join(activeWorkspaceDir, 'media', cleanName);
      const buf = Buffer.from(String(dataBase64).replace(/^data:[^;]+;base64,/, ''), 'base64');
      fs.writeFileSync(fullPath, buf);
      const probedDur = probeAudioDurationSec(fullPath);
      const resolvedTrack = ['dialogue', 'sfx', 'bgm'].includes(track) ? track : 'bgm';
      const fileUrl = `/media/${cleanName}`;
      if (!ep.audioClips) ep.audioClips = [];
      const clip = {
        id: `aud_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
        track: resolvedTrack,
        title: String(title || path.parse(rawName).name || '本地音频'),
        shotId: shotId || null,
        startSec: Number(startSec ?? 0),
        durationSec: Number(durationSec || probedDur || 5),
        volume: Number(volume ?? (resolvedTrack === 'bgm' ? 0.38 : 0.92)),
        muted: false,
        voiceOrSource: `Local Upload · ${fileName || rawName}`,
        text: '',
        fileUrl,
      };
      ep.audioClips.push(clip);
      bumpRevision();
      flushWorkspace();
      broadcastState('audio_uploaded', { actor: 'human', revision: state.revision });
      sendJson(res, 200, state);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/audio') {
      const body = await readJsonBody(req);
      const ep = getActiveEpisode();
      pushUndo();
      if (!ep.audioClips) ep.audioClips = [];
      ep.audioClips.push({
        id: `aud_${Date.now().toString(36)}`,
        track: body.track || 'sfx',
        title: body.title || '新增声效片段',
        shotId: body.shotId || null,
        startSec: Number(body.startSec ?? 0),
        durationSec: Number(body.durationSec ?? 3.5),
        volume: Number(body.volume ?? 0.75),
        muted: false,
        voiceOrSource: body.voiceOrSource || 'Custom Audio',
        text: body.text || '',
        ...(body.fileUrl ? { fileUrl: String(body.fileUrl) } : {}),
      });
      bumpRevision();
      flushWorkspace();
      broadcastState('audio_added', { actor: 'human', revision: state.revision });
      sendJson(res, 200, state);
      return;
    }

    const audioMatch = pathname.match(/^\/api\/audio\/([^/]+)$/);
    if (audioMatch && req.method === 'PATCH') {
      const body = await readJsonBody(req);
      const ep = getActiveEpisode();
      const clip = (ep.audioClips || []).find((a) => a.id === audioMatch[1]);
      if (clip) {
        Object.assign(clip, body);
        flushWorkspace();
        broadcastState('audio_updated');
      }
      sendJson(res, 200, state);
      return;
    }

    // Script-to-Screen Production Pipeline REST APIs
    if (req.method === 'POST' && pathname === '/api/pipeline/upload-script') {
      const body = await readJsonBody(req);
      const fileName = String(body?.fileName || 'script.txt').trim() || 'script.txt';
      const rawText = String(body?.rawText || '');
      let buffer = null;
      if (body?.dataBase64) {
        const cleaned = String(body.dataBase64).replace(/^data:[^;]+;base64,/i, '').trim();
        if (cleaned) buffer = Buffer.from(cleaned, 'base64');
      }
      if (!buffer && !rawText.trim()) {
        sendJson(res, 200, {
          ok: false,
          error: '剧本内容为空或无法解析该文件格式（请上传 .docx / .txt / .md / .fountain）',
          state,
          projects: listAllProjects(),
        });
        return;
      }
      pushUndo();
      const result = await ingestAndSplitScript({
        fileName,
        buffer,
        rawText,
        state,
        splitEpisodes: body?.splitEpisodes !== false,
        autoUnderstand: body?.autoUnderstand !== false,
        agentConfig: loadAgentConfig(WORKSPACES_BASE),
        workspaceDir: activeWorkspaceDir,
      });
      if (!result.ok) {
        sendJson(res, 200, { ...result, state, projects: listAllProjects() });
        return;
      }
      bumpRevision();
      flushWorkspace();
      broadcastState('pipeline_script_uploaded', { actor: 'human', revision: state.revision });
      sendJson(res, 200, { ...result, state, projects: listAllProjects() });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/pipeline/assets/compile') {
      const body = await readJsonBody(req);
      const ctx = {
        ...buildCommandContext('human'),
        onCompilerProgress: (progress) => {
          broadcastState('compiler_progress', {
            actor: 'human',
            compiler: 'asset',
            ...progress,
          });
        },
      };
      const cmdRes = await executeCommand(
        'asset_compile_preview',
        {
          scope: ['all', 'episode_patch'].includes(body?.scope) ? body.scope : 'episode',
          episodeId: body?.episodeId || '',
          brain: body?.brain || 'auto',
          cliAgentId: body?.cliAgentId || '',
        },
        ctx
      );
      sendJson(res, 200, { ...cmdRes, state });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/pipeline/assets/apply') {
      const body = await readJsonBody(req);
      const cmdRes = await executeCommand(
        'asset_compile_apply',
        {
          compileId: body?.compileId || '',
          preview: body?.preview || null,
          acceptedIds: Array.isArray(body?.acceptedIds) ? body.acceptedIds : null,
          droppedIds: Array.isArray(body?.droppedIds) ? body.droppedIds : [],
          approvedMerges: Array.isArray(body?.approvedMerges) ? body.approvedMerges : [],
        },
        buildCommandContext('human')
      );
      sendJson(res, 200, { ...cmdRes, state });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/assets/merge') {
      const body = await readJsonBody(req);
      const cmdRes = await executeCommand(
        'asset_merge_entities',
        {
          targetId: body?.targetId || '',
          sourceIds: Array.isArray(body?.sourceIds) ? body.sourceIds : [],
        },
        buildCommandContext('human')
      );
      sendJson(res, 200, { ...cmdRes, state });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/pipeline/storyboard/compile') {
      const body = await readJsonBody(req);
      const ctx = {
        ...buildCommandContext('human'),
        onCompilerProgress: (progress) => {
          broadcastState('compiler_progress', {
            actor: 'human',
            compiler: 'storyboard',
            ...progress,
          });
        },
      };
      const cmdRes = await executeCommand(
        'storyboard_compile_episode',
        {
          episodeId: body?.episodeId || '',
          sceneIds: Array.isArray(body?.sceneIds) ? body.sceneIds : null,
          instruction: body?.instruction || '',
          brain: body?.brain || 'auto',
          cliAgentId: body?.cliAgentId || '',
          dryRun: Boolean(body?.dryRun),
          syncToCanvas: body?.syncToCanvas !== false,
        },
        ctx
      );
      sendJson(res, 200, { ...cmdRes, state });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/pipeline/storyboard/compile-scene') {
      const body = await readJsonBody(req);
      const cmdRes = await executeCommand(
        'storyboard_compile_scene',
        {
          episodeId: body?.episodeId || '',
          sceneId: body?.sceneId || '',
          instruction: body?.instruction || '',
          brain: body?.brain || 'auto',
          cliAgentId: body?.cliAgentId || '',
          dryRun: Boolean(body?.dryRun),
          syncToCanvas: body?.syncToCanvas !== false,
        },
        buildCommandContext('human')
      );
      sendJson(res, 200, { ...cmdRes, state });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/pipeline/storyboard/audit') {
      const body = await readJsonBody(req);
      const cmdRes = await executeCommand(
        'storyboard_audit_episode',
        { episodeId: body?.episodeId || '' },
        buildCommandContext('human')
      );
      sendJson(res, 200, { ...cmdRes, state });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/pipeline/extract-assets') {
      const body = await readJsonBody(req);
      const cmdRes = await executeCommand(
        'script_extract_assets',
        { scope: body?.scope === 'all' ? 'all' : 'episode' },
        buildCommandContext('human')
      );
      sendJson(res, 200, { ...cmdRes, state });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/pipeline/generate-storyboard') {
      const body = await readJsonBody(req);
      const cmdRes = await executeCommand(
        'script_generate_storyboard',
        {
          targetShotCount: Number(body?.targetShotCount) || 0,
          syncToCanvas: body?.syncToCanvas !== false,
        },
        buildCommandContext('human')
      );
      sendJson(res, 200, { ...cmdRes, state });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/pipeline/batch-generate-video') {
      const body = await readJsonBody(req);
      const requestedKind = body?.kind === 'image' ? 'image' : 'video';
      const summary = buildMediaProviderSummary();
      let providerReady =
        requestedKind === 'image'
          ? Boolean(summary?.image?.ready)
          : Boolean(summary?.video?.ready);
      if (!providerReady) {
        try {
          const reg = loadModelRegistry(WORKSPACES_BASE);
          providerReady = (reg?.models || []).some((m) => {
            const cats = Array.isArray(m.categories) ? m.categories : [m.category];
            return cats.includes(requestedKind) && isCustomModelActive(reg, m);
          });
        } catch {
          providerReady = false;
        }
      }
      if (!providerReady) {
        sendJson(res, 200, {
          ok: false,
          needsProviderConfig: true,
          kind: requestedKind,
          error:
            requestedKind === 'image'
              ? '尚未配置生图模型，已为你打开「1 分钟快速接入」（选厂商填 1 个 Key 即可批量出关键帧）。'
              : '尚未配置生视频模型，已为你打开「1 分钟快速接入」（选厂商填 1 个 Key 即可批量转视频）。',
          state,
        });
        return;
      }

      const ep = getActiveEpisode();
      if (!ep) {
        sendJson(res, 200, { ok: false, error: '当前没有活跃分集', state });
        return;
      }
      if (!Array.isArray(ep.canvasNodes)) ep.canvasNodes = [];

      const shotIdFilter =
        Array.isArray(body?.shotIds) && body.shotIds.length > 0 ? new Set(body.shotIds.map(String)) : null;
      const nodeIdFilter =
        Array.isArray(body?.nodeIds) && body.nodeIds.length > 0 ? new Set(body.nodeIds.map(String)) : null;

      let skippedLockedCount = 0;
      const targetNodeIds = [];
      const seenNodeIds = new Set();

      const isRealRasterPreview = (url) => /\.(png|jpe?g|webp)(\?|$)/i.test(String(url || ''));

      if (nodeIdFilter) {
        for (const n of ep.canvasNodes) {
          if (!nodeIdFilter.has(n.id)) continue;
          if (n.ownership === 'locked') {
            skippedLockedCount += 1;
            continue;
          }
          if (!n.data) n.data = {};
          n.data.channel = requestedKind;
          n.data.mode = requestedKind === 'image' ? 'text-to-image' : 'image-to-video';
          if (!seenNodeIds.has(n.id)) {
            seenNodeIds.add(n.id);
            targetNodeIds.push(n.id);
          }
        }
      } else if (Array.isArray(ep.shots) && ep.shots.length > 0) {
        let mutatedNodes = false;
        for (let i = 0; i < ep.shots.length; i += 1) {
          const shot = ep.shots[i];
          if (shotIdFilter && !shotIdFilter.has(shot.id) && !shotIdFilter.has(shot.code)) continue;
          if (shot.ownership === 'locked') {
            skippedLockedCount += 1;
            continue;
          }
          let linkedNode = ep.canvasNodes.find(
            (n) => n.refId === shot.id && (n.type === 'video' || n.type === 'shot' || n.type === 'image')
          );
          if (linkedNode && linkedNode.ownership === 'locked') {
            skippedLockedCount += 1;
            continue;
          }
          if (!linkedNode) {
            if (!mutatedNodes) {
              pushUndo();
              mutatedNodes = true;
            }
            linkedNode = {
              id: `node_${shot.id}`,
              type: 'shot',
              title: `${shot.code} ${shot.title}`,
              subtitle: `${shot.durationSec || 3.5}s · ${shot.cameraMove || ''}`,
              x: 420,
              y: 60 + i * 240,
              refId: shot.id,
              ownership: 'agent_draft',
              status: 'idle',
              data: {},
            };
            ep.canvasNodes.push(linkedNode);
          }
          if (!linkedNode.data) linkedNode.data = {};
          linkedNode.data.prompt =
            requestedKind === 'video'
              ? shot.videoPrompt || shot.visualPrompt || shot.title
              : shot.visualPrompt || shot.videoPrompt || shot.title;
          linkedNode.data.videoPrompt = shot.videoPrompt || shot.visualPrompt || '';
          linkedNode.data.channel = requestedKind;
          linkedNode.data.mode =
            requestedKind === 'image' ? 'text-to-image' : 'image-to-video';
          linkedNode.data.aspectRatio = shot.directorDeck?.aspectRatio || state.project?.aspectRatio || '16:9';
          linkedNode.data.durationSec = Number(shot.durationSec || 3.5);
          if (requestedKind === 'video' && isRealRasterPreview(shot.previewUrl)) {
            linkedNode.data.referenceImageUrl = shot.previewUrl;
          }
          mutatedNodes = true;

          if (!seenNodeIds.has(linkedNode.id)) {
            seenNodeIds.add(linkedNode.id);
            targetNodeIds.push(linkedNode.id);
          }
        }
        if (mutatedNodes) {
          bumpRevision();
          flushWorkspace();
        }
      } else {
        for (const n of ep.canvasNodes) {
          if (!['video', 'shot', 'image'].includes(n.type)) continue;
          if (n.ownership === 'locked') {
            skippedLockedCount += 1;
            continue;
          }
          if (!seenNodeIds.has(n.id)) {
            seenNodeIds.add(n.id);
            targetNodeIds.push(n.id);
          }
        }
      }

      if (targetNodeIds.length === 0) {
        sendJson(res, 200, {
          ok: false,
          kind: requestedKind,
          skippedLockedCount,
          error:
            skippedLockedCount > 0
              ? `当前分集目标镜头均已锁定 (${skippedLockedCount} 个 locked)，无未锁定镜头可批量生成。`
              : '当前分集尚未生成分镜或可运行画布节点，请先执行剧本拆镜。',
          state,
        });
        return;
      }

      const batchKey = String(body?.idempotencyKey || `batch_${requestedKind}_${Date.now().toString(36)}`);
      const concurrency = Math.max(1, Math.min(4, Number(body?.concurrency) || 3));
      const outcomes = new Array(targetNodeIds.length);
      let succeededCount = 0;
      let failedCount = 0;
      let needsProviderConfig = false;
      let nextIdx = 0;

      const worker = async () => {
        while (nextIdx < targetNodeIds.length) {
          const cur = nextIdx;
          nextIdx += 1;
          const nodeId = targetNodeIds[cur];
          const cmdRes = await executeCommand(
            'canvas_run_node',
            { nodeId, idempotencyKey: `${batchKey}_${nodeId}` },
            buildCommandContext('human')
          );
          if (cmdRes?.ok) {
            succeededCount += 1;
          } else {
            failedCount += 1;
            if (cmdRes?.needsProviderConfig) needsProviderConfig = true;
          }
          outcomes[cur] = {
            nodeId,
            ok: Boolean(cmdRes?.ok),
            error: cmdRes?.error,
            needsProviderConfig: Boolean(cmdRes?.needsProviderConfig),
            outcomes: cmdRes?.outcomes,
          };
        }
      };

      const poolSize = Math.min(concurrency, targetNodeIds.length);
      await Promise.all(Array.from({ length: poolSize }, () => worker()));

      sendJson(res, 200, {
        ok: succeededCount > 0,
        kind: requestedKind,
        concurrency: poolSize,
        count: succeededCount,
        total: targetNodeIds.length,
        succeededCount,
        failedCount,
        skippedLockedCount,
        needsProviderConfig,
        outcomes,
        state,
      });
      return;
    }

    // Script
    if (req.method === 'POST' && pathname === '/api/script') {
      const { scriptMd, syncShots } = await readJsonBody(req);
      const ep = getActiveEpisode();
      pushUndo();
      ep.scriptMd = scriptMd;
      extractBreakdownFromScript(ep);
      if (syncShots) {
        const headings = scriptMd.split('\n').filter((l) => /^##\s+/.test(l)).map((l) => l.replace(/^##\s+/, '').trim());
        if (headings.length > ep.shots.length) {
          for (let i = ep.shots.length; i < headings.length; i++) {
            const num = String(i + 1).padStart(2, '0');
            const newId = `shot_${Date.now().toString(36)}_${i}`;
            const shot = {
              id: newId,
              code: `S01·${num}`,
              scene: headings[i],
              title: `${headings[i].slice(0, 14)} 镜头`,
              durationSec: 3.5,
              transition: 'cut',
              framing: '中景',
              cameraMove: '平稳推进',
              speaker: '',
              dialogue: '',
              visualPrompt: `${headings[i]}，延续《${state.project.title}》光影圣经。`,
              videoPrompt: `Cinematic shot for ${headings[i]}, smooth camera move.`,
              audioNote: '自然环境底噪',
              model: state.providers.defaultVideoModel,
              castIds: [],
              ownership: 'agent_draft',
              previewUrl: '/media/shot_01.svg',
              mediaType: 'image',
              updatedAt: new Date().toISOString(),
              notes: '从剧本场次自动补建',
              qcStatus: 'pending',
              lipSync: false,
            };
            ep.shots.push(shot);
            ep.canvasNodes.push({
              id: `node_${newId}`,
              type: 'shot',
              title: `${shot.code} ${shot.title}`,
              subtitle: `${shot.durationSec}s · ${shot.cameraMove}`,
              x: 720,
              y: 48 + ep.shots.length * 80,
              refId: newId,
              ownership: shot.ownership,
              status: 'idle',
            });
          }
        }
      }
      flushWorkspace();
      broadcastState('script_saved');
      sendJson(res, 200, state);
      return;
    }

    // Shots
    if (req.method === 'POST' && pathname === '/api/shots') {
      const body = await readJsonBody(req);
      const ep = getActiveEpisode();
      pushUndo();
      const num = String(ep.shots.length + 1).padStart(2, '0');
      const shot = {
        id: `shot_${Date.now().toString(36)}`,
        code: body.code || `S01·${num}`,
        scene: body.scene || '新场次 · 夜',
        title: body.title || '新建自由镜头',
        durationSec: Number(body.durationSec || 3.5),
        transition: 'cut',
        framing: body.framing || '中近景',
        cameraMove: body.cameraMove || '缓慢前推 Dolly In',
        speaker: body.speaker || '',
        dialogue: body.dialogue || '',
        visualPrompt: body.visualPrompt || '自然电影光影，细腻材质层次，35mm 镜头透视。',
        videoPrompt: body.videoPrompt || 'Controlled cinematic camera move with realistic lighting.',
        audioNote: body.audioNote || '环境氛围音',
        model: body.model || state.providers.defaultVideoModel,
        castIds: body.castIds || [],
        ownership: 'user_edited',
        previewUrl: body.previewUrl || '',
        mediaType: 'image',
        updatedAt: new Date().toISOString(),
        notes: body.notes || '',
        qcStatus: 'pending',
        lipSync: false,
      };
      ep.shots.push(shot);
      ep.canvasNodes.push({
        id: `node_${shot.id}`,
        type: 'shot',
        title: `${shot.code} ${shot.title}`,
        subtitle: `${shot.durationSec}s · ${shot.cameraMove}`,
        x: 720,
        y: 120 + ep.shots.length * 70,
        refId: shot.id,
        ownership: shot.ownership,
        status: 'idle',
      });
      flushWorkspace();
      broadcastState('shot_created');
      sendJson(res, 200, { shot, state });
      return;
    }

    const shotMatch = pathname.match(/^\/api\/shots\/([^/]+)$/);
    if (shotMatch && req.method === 'PATCH') {
      const shotId = shotMatch[1];
      const patch = await readJsonBody(req);
      const ep = getActiveEpisode();
      const shot = ep.shots.find((s) => s.id === shotId);
      if (!shot) {
        sendJson(res, 404, { error: 'Shot not found' });
        return;
      }
      pushUndo();
      const explicitOwnership = patch.ownership;
      Object.assign(shot, patch);
      if (!explicitOwnership && shot.ownership === 'agent_draft') shot.ownership = 'user_edited';
      shot.updatedAt = new Date().toISOString();
      const ln = (ep.canvasNodes || []).find((n) => n.refId === shot.id);
      if (ln) {
        ln.title = `${shot.code} ${shot.title}`;
        ln.subtitle = `${shot.durationSec}s · ${shot.cameraMove}`;
        ln.ownership = shot.ownership;
      }
      flushWorkspace();
      broadcastState('shot_updated');
      sendJson(res, 200, { shot, state });
      return;
    }

    if (shotMatch && req.method === 'DELETE') {
      const shotId = shotMatch[1];
      const ep = getActiveEpisode();
      pushUndo();
      ep.shots = ep.shots.filter((s) => s.id !== shotId);
      ep.canvasNodes = (ep.canvasNodes || []).filter((n) => n.refId !== shotId);
      flushWorkspace();
      broadcastState('shot_deleted');
      sendJson(res, 200, state);
      return;
    }

    const shotMediaMatch = pathname.match(/^\/api\/shots\/([^/]+)\/media$/);
    if (shotMediaMatch && req.method === 'POST') {
      const shotId = shotMediaMatch[1];
      const { fileName, dataBase64, mediaType, asPlate } = await readJsonBody(req);
      const ep = getActiveEpisode();
      const shot = ep.shots.find((s) => s.id === shotId);
      if (!shot) {
        sendJson(res, 404, { error: 'Shot not found' });
        return;
      }
      pushUndo();
      const cleanName = `${shotId}_${Date.now().toString(36)}_${String(fileName || 'import.png').replace(/[^a-zA-Z0-9._-]/g, '_')}`;
      const buf = Buffer.from(String(dataBase64 || '').replace(/^data:[^;]+;base64,/, ''), 'base64');
      fs.writeFileSync(path.join(activeWorkspaceDir, 'media', cleanName), buf);
      const importedUrl = `/media/${cleanName}`;
      const inferredType = mediaType || (/\.(mp4|mov|webm|mxf)$/i.test(cleanName) ? 'video' : 'image');
      if (asPlate || !shot.sourcePlateUrl) {
        shot.sourcePlateUrl = importedUrl;
        shot.sourcePlateType = inferredType;
        if (!shot.productionMode) {
          shot.productionMode = asPlate ? 'hybrid_v2v' : 'live_plate';
        }
      }
      if (!asPlate || !shot.previewUrl) {
        shot.previewUrl = importedUrl;
        shot.mediaType = inferredType;
      }
      shot.ownership = 'external_import';
      shot.notes = `已导入外部素材 ${fileName}（自动标记为 external_import${asPlate ? ' · 原始实拍底片' : ''}）`;
      shot.updatedAt = new Date().toISOString();
      for (const j of state.jobs) {
        if (j.shotId === shotId && j.status === 'waiting_external') {
          j.status = 'done';
          j.progress = 100;
          j.detail = `已通过外部拖入素材 ${fileName} 自动结单`;
        }
      }
      flushWorkspace();
      broadcastState('shot_media_imported');
      sendJson(res, 200, { shot, state });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/shots/reorder') {
      const { orderedIds } = await readJsonBody(req);
      const ep = getActiveEpisode();
      pushUndo();
      const byId = new Map(ep.shots.map((s) => [s.id, s]));
      const next = [];
      for (const id of orderedIds || []) if (byId.has(id)) next.push(byId.get(id));
      for (const s of ep.shots) if (!next.includes(s)) next.push(s);
      ep.shots = next;
      flushWorkspace();
      broadcastState('shots_reordered');
      sendJson(res, 200, state);
      return;
    }

    // Cross-Project Global Assets Library
    if (req.method === 'GET' && pathname === '/api/assets/global') {
      const q = urlObj.searchParams.get('q') || '';
      const kind = urlObj.searchParams.get('kind') || '';
      const limit = Number(urlObj.searchParams.get('limit') || 60);
      const assets = storage.searchGlobalAssets({
        q,
        kind,
        excludeProjectId: activeProjectId,
        limit,
      });
      sendJson(res, 200, assets);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/assets/import-global') {
      const { sourceProjectId, assetId } = await readJsonBody(req);
      const srcProjId = String(sourceProjectId || '').trim();
      const srcAssetId = String(assetId || '').trim();
      if (!srcProjId || !srcAssetId) {
        sendJson(res, 400, { ok: false, error: 'sourceProjectId 与 assetId 不能为空' });
        return;
      }

      const srcRootDir = storage.getProjectRootDir(srcProjId);
      if (!srcRootDir || !fs.existsSync(srcRootDir)) {
        sendJson(res, 404, { ok: false, error: `源项目目录不存在: ${srcProjId}` });
        return;
      }

      let sourceAssets = [];
      const srcIndexFile = path.join(srcRootDir, 'assets', 'index.json');
      const srcWsFile = path.join(srcRootDir, 'workspace.json');
      try {
        if (fs.existsSync(srcIndexFile)) {
          const parsedIdx = JSON.parse(fs.readFileSync(srcIndexFile, 'utf8'));
          if (Array.isArray(parsedIdx)) sourceAssets = parsedIdx;
        }
        if (sourceAssets.length === 0 && fs.existsSync(srcWsFile)) {
          const parsedWs = JSON.parse(fs.readFileSync(srcWsFile, 'utf8'));
          if (Array.isArray(parsedWs?.assets)) sourceAssets = parsedWs.assets;
        }
      } catch {
        // fallback empty
      }

      const foundAsset = sourceAssets.find((a) => a && a.id === srcAssetId);
      if (!foundAsset) {
        sendJson(res, 404, { ok: false, error: `在源项目 ${srcProjId} 中未找到资产: ${srcAssetId}` });
        return;
      }

      const cloned = structuredClone(foundAsset);
      cloned.id = `asset_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
      cloned.ownership = 'user_edited';
      cloned.updatedAt = new Date().toISOString();
      cloned.importedFrom = { projectId: srcProjId, assetId: srcAssetId };

      // Copy real media file (if any) from source project to active workspace media/
      const rawPreview = String(foundAsset.previewUrl || '').trim();
      if (rawPreview && !/^https?:\/\//i.test(rawPreview) && !rawPreview.startsWith('data:')) {
        const cleanUrl = rawPreview.split(/[?#]/)[0];
        let srcCandidatePath = null;
        const baseName = path.basename(cleanUrl);
        if (baseName) {
          const inSrcMedia = path.join(srcRootDir, 'media', baseName);
          const inSrcDirect = path.resolve(srcRootDir, cleanUrl.replace(/^\/+/, ''));
          if (fs.existsSync(inSrcMedia) && fs.statSync(inSrcMedia).isFile()) {
            srcCandidatePath = inSrcMedia;
          } else if (
            inSrcDirect.startsWith(path.resolve(srcRootDir)) &&
            fs.existsSync(inSrcDirect) &&
            fs.statSync(inSrcDirect).isFile()
          ) {
            srcCandidatePath = inSrcDirect;
          }
        }
        if (srcCandidatePath) {
          const destMediaDir = path.join(activeWorkspaceDir, 'media');
          fs.mkdirSync(destMediaDir, { recursive: true });
          const safeBase = path.basename(srcCandidatePath).replace(/[^a-zA-Z0-9._-]/g, '_');
          const destFileName = `imported_${Date.now().toString(36)}_${safeBase}`;
          fs.copyFileSync(srcCandidatePath, path.join(destMediaDir, destFileName));
          cloned.previewUrl = `/media/${destFileName}`;
        }
      }

      pushUndo({ actor: 'human', reason: 'import_global_asset', revision: state.revision });
      if (!Array.isArray(state.assets)) state.assets = [];
      state.assets.push(cloned);
      bumpRevision();
      flushWorkspace();
      broadcastState('global_asset_imported', {
        actor: 'human',
        toolName: 'asset_import_global',
        summary: `从项目「${srcProjId}」复用资产「${cloned.name || cloned.id}」`,
        revision: state.revision,
      });
      sendJson(res, 200, state);
      return;
    }

    // Shared Assets Library (Cross-Project Reusable vs Project-Isolated)
    if (req.method === 'GET' && pathname === '/api/assets/shared') {
      const q = String(urlObj.searchParams.get('q') || '').trim().toLowerCase();
      const kind = String(urlObj.searchParams.get('kind') || '').trim().toLowerCase();
      let assets = loadSharedAssets(WORKSPACES_BASE);
      if (kind && kind !== 'all') {
        assets = assets.filter((a) => String(a.kind || '').toLowerCase() === kind);
      }
      if (q) {
        assets = assets.filter((a) =>
          [a.name, a.role, a.summary, a.visualAnchor, a.voiceProfile]
            .some((field) => String(field || '').toLowerCase().includes(q))
        );
      }
      sendJson(res, 200, { ok: true, assets });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/assets/shared') {
      const body = await readJsonBody(req);
      const saved = saveSharedAsset(WORKSPACES_BASE, body || {});
      sendJson(res, 200, { ok: true, asset: saved.asset, assets: saved.assets });
      return;
    }

    const sharedAssetDelMatch = pathname.match(/^\/api\/assets\/shared\/([^/]+)$/);
    if (sharedAssetDelMatch && req.method === 'DELETE') {
      const targetId = decodeURIComponent(sharedAssetDelMatch[1]);
      const result = deleteSharedAsset(WORKSPACES_BASE, targetId);
      sendJson(res, result.ok ? 200 : 404, result);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/assets/promote-shared') {
      const { assetId } = await readJsonBody(req);
      const targetId = String(assetId || '').trim();
      const item = (state.assets || []).find((a) => a && a.id === targetId);
      if (!item) {
        sendJson(res, 404, { ok: false, error: `当前项目中未找到资产: ${targetId}` });
        return;
      }
      const promoted = promoteAssetToShared(WORKSPACES_BASE, activeWorkspaceDir, item);
      pushUndo({ actor: 'human', reason: 'asset_promoted_shared', revision: state.revision });
      item.scope = 'shared';
      item.sharedId = promoted.sharedAsset.id;
      item.updatedAt = new Date().toISOString();
      bumpRevision();
      flushWorkspace();
      broadcastState('asset_promoted_shared', {
        actor: 'human',
        toolName: 'asset_promote_shared',
        summary: `已将资产「${item.name || item.id}」提升至跨项目共享库`,
        revision: state.revision,
      });
      sendJson(res, 200, {
        ok: true,
        sharedAsset: promoted.sharedAsset,
        state,
        sharedAssets: promoted.assets,
      });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/assets/use-shared') {
      const { sharedId, mode } = await readJsonBody(req);
      const targetSharedId = String(sharedId || '').trim();
      const resolvedMode = mode === 'fork' ? 'fork' : 'reference';
      const sharedAssets = loadSharedAssets(WORKSPACES_BASE);
      const sharedAsset = sharedAssets.find((a) => a.id === targetSharedId);
      if (!sharedAsset) {
        sendJson(res, 404, { ok: false, error: `共享资产库中未找到: ${targetSharedId}` });
        return;
      }
      if (!Array.isArray(state.assets)) state.assets = [];
      const existing =
        resolvedMode === 'reference'
          ? state.assets.find((a) => a && a.sharedId === sharedAsset.id && a.scope === 'shared')
          : null;
      if (existing) {
        sendJson(res, 200, { ok: true, asset: existing, state, alreadyPresent: true });
        return;
      }
      const instantiated = instantiateSharedAsset(
        WORKSPACES_BASE,
        activeWorkspaceDir,
        sharedAsset,
        resolvedMode
      );
      pushUndo({ actor: 'human', reason: 'shared_asset_used', revision: state.revision });
      state.assets.push(instantiated);
      bumpRevision();
      flushWorkspace();
      broadcastState('shared_asset_used', {
        actor: 'human',
        toolName: 'asset_use_shared',
        summary: `${resolvedMode === 'fork' ? '克隆独立副本' : '引用共享资产'}「${instantiated.name}」`,
        revision: state.revision,
      });
      sendJson(res, 200, { ok: true, asset: instantiated, state });
      return;
    }

    // Assets
    if (req.method === 'POST' && pathname === '/api/assets') {
      const body = await readJsonBody(req);
      pushUndo();
      state.assets.push({
        id: `asset_${Date.now().toString(36)}`,
        kind: body.kind || 'character',
        name: body.name || '新资产',
        role: body.role || '自定义角色 / 场景',
        summary: body.summary || '',
        visualAnchor: body.visualAnchor || '',
        turnaroundSpec: body.turnaroundSpec || '正/侧/背三视图基准描述',
        outfits: body.outfits || ['默认主装'],
        consistencySeed: body.consistencySeed || `SEED-${Math.floor(10000 + Math.random() * 89999)}`,
        voiceProfile: body.voiceProfile || '',
        ownership: 'user_edited',
        previewUrl: body.previewUrl || '',
      });
      flushWorkspace();
      broadcastState('asset_created');
      sendJson(res, 200, state);
      return;
    }

    // Generate Lookdev Portrait for 1 asset, 1 outfit variant, or batch all missing unlocked assets
    if (req.method === 'POST' && pathname === '/api/assets/generate-portrait') {
      const body = await readJsonBody(req);
      const batchMissing = Boolean(body?.batchMissing);
      const targetAssetId = body?.assetId ? String(body.assetId) : null;
      const targetOutfitId = body?.outfitId ? String(body.outfitId) : null;
      const useSandboxFallback = Boolean(body?.sandboxMode || state.project?.sandboxMode);

      const targets = batchMissing
        ? (state.assets || []).filter((a) => a.ownership !== 'locked' && !String(a.previewUrl || '').trim())
        : (state.assets || []).filter((a) => a.id === targetAssetId);

      if (targets.length === 0) {
        sendJson(res, 200, {
          ok: true,
          generatedCount: 0,
          note: batchMissing ? '所有未锁定资产均已有参考图' : '未找到目标资产',
          state,
        });
        return;
      }

      pushUndo();
      let generatedCount = 0;
      let needsProviderConfig = false;
      const errors = [];

      for (const asset of targets) {
        const outfit =
          targetOutfitId && Array.isArray(asset.outfitVariants)
            ? asset.outfitVariants.find((o) => o.id === targetOutfitId)
            : null;
        const promptParts = [
          asset.kind === 'character'
            ? `角色三视图定妆设定：${asset.name}`
            : asset.kind === 'scene'
              ? `影视场景定场概念图：${asset.name}`
              : `道具细节白底设定图：${asset.name}`,
          outfit ? `造型「${outfit.name}」：${outfit.description || ''}` : '',
          asset.visualAnchor || asset.summary || asset.role || '',
          state.bible?.visualStyle || state.project?.styleBible || '',
        ].filter(Boolean);

        const syntheticNode = {
          id: `portrait_${asset.id}${outfit ? `_${outfit.id}` : ''}`,
          type: 'image',
          title: outfit ? `${asset.name} · ${outfit.name}` : asset.name,
          data: {
            prompt: promptParts.join('，'),
            mode: asset.kind === 'character' ? 'character_turnaround' : 'text-to-image',
            aspectRatio: asset.kind === 'scene' ? state.project?.aspectRatio || '16:9' : '3:4',
          },
        };

        const execRes = await executeMediaNode({
          node: syntheticNode,
          episode: getActiveEpisode(),
          project: state.project,
          assets: state.assets,
          workspaceDir: activeWorkspaceDir,
          workspacesBase: WORKSPACES_BASE,
          sandboxMode: useSandboxFallback,
        });

        if (!execRes?.ok) {
          if (execRes?.needsProviderConfig) {
            needsProviderConfig = true;
            break;
          }
          errors.push(`${asset.name}: ${execRes?.error || '生成失败'}`);
          continue;
        }

        if (outfit) {
          outfit.previewUrl = execRes.previewUrl;
          if (!asset.previewUrl) asset.previewUrl = execRes.previewUrl;
        } else {
          asset.previewUrl = execRes.previewUrl;
        }
        generatedCount += 1;
      }

      if (generatedCount > 0) {
        bumpRevision();
        flushWorkspace();
        broadcastState('asset_portrait_generated', { actor: 'human', revision: state.revision });
      }

      sendJson(res, 200, {
        ok: !needsProviderConfig && (generatedCount > 0 || errors.length === 0),
        needsProviderConfig,
        generatedCount,
        errors,
        state,
      });
      return;
    }

    const assetMatch = pathname.match(/^\/api\/assets\/([^/]+)$/);
    if (assetMatch && req.method === 'PATCH') {
      const body = await readJsonBody(req);
      const item = state.assets.find((a) => a.id === assetMatch[1]);
      if (item) {
        const visualChanged =
          (body.previewUrl !== undefined && body.previewUrl !== item.previewUrl) ||
          (body.visualAnchor !== undefined && body.visualAnchor !== item.visualAnchor) ||
          (body.turnaroundSpec !== undefined && body.turnaroundSpec !== item.turnaroundSpec) ||
          (body.outfits !== undefined && JSON.stringify(body.outfits) !== JSON.stringify(item.outfits));
        pushUndo();
        Object.assign(item, body);
        if (visualChanged) {
          markDependentShotsDirty(
            state.episodes,
            item,
            `资产「${item.name}」视觉/定妆已更新，建议复核或重绘下游镜头`
          );
        }
        flushWorkspace();
        broadcastState('asset_updated');
      }
      sendJson(res, 200, state);
      return;
    }

    // Skill Packs: Built-in catalog, Export, and Import
    if (req.method === 'GET' && pathname === '/api/skills/packs') {
      sendJson(res, 200, { ok: true, packs: BUILTIN_SKILL_PACKS });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/skills/export') {
      const pack = exportSkillPack({
        projectTitle: state.project?.title || 'OpenStudio',
        skills: state.skills || [],
      });
      sendJson(res, 200, pack);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/skills/import') {
      const body = await readJsonBody(req);
      let sourcePayload = body;
      if (body?.packId) {
        const builtin = BUILTIN_SKILL_PACKS.find((p) => p.id === body.packId);
        if (!builtin) {
          sendJson(res, 404, { ok: false, error: `未找到内置 Skill 包：${body.packId}` });
          return;
        }
        sourcePayload = { schema: 'openstudio.skillpack.v1', skills: builtin.skills };
      }
      const validated = validateAndNormalizeSkillPack(sourcePayload);
      pushUndo();
      const merged = mergeSkillsIntoList(state.skills || [], validated.skills);
      state.skills = merged.skills;
      flushWorkspace();
      broadcastState('skills_imported');
      sendJson(res, 200, {
        ok: true,
        added: merged.added,
        updated: merged.updated,
        total: state.skills.length,
        state,
      });
      return;
    }

    // Episode Budget & Shot-Level Cost Ledger
    if (req.method === 'GET' && pathname === '/api/budget/summary') {
      const epId = urlObj.searchParams.get('episodeId');
      const ep = (epId && state.episodes.find((e) => e.id === epId)) || getActiveEpisode();
      const registry = loadModelRegistry(WORKSPACES_BASE);
      const summary = summarizeEpisodeBudget(ep, {
        budgetCapUsd: ep?.budgetCapUsd ?? state.project?.budgetCapUsd ?? 25,
        customModels: registry?.models || [],
      });
      sendJson(res, 200, { ok: true, episodeId: ep?.id || '', summary, models2026: MODEL_CAPABILITIES_2026 });
      return;
    }

    // Smart Multi-Model Shot Routing (per-shot or full-episode)
    if (req.method === 'POST' && pathname === '/api/shots/smart-route') {
      const body = await readJsonBody(req);
      const ep = (body?.episodeId && state.episodes.find((e) => e.id === body.episodeId)) || getActiveEpisode();
      const budgetMode = body?.budgetMode || 'balanced';
      const preferLocal = Boolean(body?.preferLocal);
      const apply = Boolean(body?.apply);
      const targetShots = body?.shotId
        ? (ep?.shots || []).filter((s) => s.id === body.shotId)
        : ep?.shots || [];

      if (apply && targetShots.length > 0) pushUndo();
      const routes = targetShots.map((shot) => {
        const route = resolveSmartModelRoute(shot, { budgetMode, preferLocal });
        if (apply && shot.ownership !== 'locked') {
          shot.model = route.recommendedModel;
          if (route.supportsNativeAudio && shot.dialogue) {
            shot.generateAudio = true;
          }
        }
        return {
          shotId: shot.id,
          code: shot.code,
          title: shot.title,
          ...route,
        };
      });

      if (apply && targetShots.length > 0) {
        flushWorkspace();
        broadcastState('shots_smart_routed');
      }
      sendJson(res, 200, { ok: true, applied: apply, budgetMode, routes, state: apply ? state : undefined });
      return;
    }

    // Live-Action + AI Hybrid Workflow: VFX Operations Catalog
    if (req.method === 'GET' && pathname === '/api/hybrid/vfx-ops') {
      sendJson(res, 200, { ok: true, ops: HYBRID_VFX_OPS });
      return;
    }

    // Live-Action + AI Hybrid Workflow: 4-Mode Production Triage (live_plate / hybrid_v2v / pure_ai / ai_pickup)
    if (req.method === 'POST' && pathname === '/api/hybrid/triage') {
      const body = await readJsonBody(req);
      const ep = (body?.episodeId && state.episodes.find((e) => e.id === body.episodeId)) || getActiveEpisode();
      const apply = Boolean(body?.apply);
      const report = triageEpisodeHybridShots(ep?.shots || []);

      if (apply && ep && Array.isArray(ep.shots) && ep.shots.length > 0) {
        pushUndo();
        const byId = new Map(report.triage.map((r) => [r.shotId, r]));
        for (const shot of ep.shots) {
          if (shot.ownership === 'locked') continue;
          const rec = byId.get(shot.id);
          if (!rec) continue;
          shot.productionMode = rec.productionMode;
          if (rec.vfxOp && !shot.vfxOp) {
            shot.vfxOp = rec.vfxOp;
          }
          const smartRoute = resolveSmartModelRoute(shot, { budgetMode: 'balanced' });
          if (smartRoute?.recommendedModel) {
            shot.model = smartRoute.recommendedModel;
          }
          shot.updatedAt = new Date().toISOString();
        }
        flushWorkspace();
        broadcastState('hybrid_triage_applied');
      }

      sendJson(res, 200, { ok: true, applied: apply, report, state: apply ? state : undefined });
      return;
    }

    // Live-Action + AI Hybrid Workflow: Live-to-AI Bridge Frame Extractor (prev tail -> next head)
    if (req.method === 'POST' && pathname === '/api/hybrid/bridge-frames') {
      const body = await readJsonBody(req);
      const ep = (body?.episodeId && state.episodes.find((e) => e.id === body.episodeId)) || getActiveEpisode();
      const shots = ep?.shots || [];
      const idx = shots.findIndex((s) => s.id === body?.shotId);
      if (idx < 0) {
        sendJson(res, 404, { ok: false, error: 'Shot not found' });
        return;
      }
      const shot = shots[idx];
      if (shot.ownership === 'locked') {
        sendJson(res, 409, { ok: false, error: '该镜头已锁定（locked），不可自动覆写桥接帧' });
        return;
      }
      const prevShot = idx > 0 ? shots[idx - 1] : null;
      const nextShot = idx < shots.length - 1 ? shots[idx + 1] : null;
      const prevUrl = prevShot?.sourcePlateUrl || prevShot?.previewUrl || '';
      const nextUrl = nextShot?.sourcePlateUrl || nextShot?.previewUrl || '';
      if (!prevUrl && !nextUrl) {
        sendJson(res, 400, { ok: false, error: '前后相邻镜头均无可用画面或实拍底片，无法提取桥接首尾帧' });
        return;
      }

      const nasCfg = loadNasConfig(WORKSPACES_BASE);
      const extracted = await extractLiveBridgeFrames({
        prevUrl,
        nextUrl,
        workspaceDir: activeWorkspaceDir,
        shotCode: shot.code || shot.id,
        pathMappings: nasCfg.pathMappings || [],
      });

      pushUndo();
      shot.productionMode = 'ai_pickup';
      shot.vfxOp = 'live_bridge';
      if (extracted.firstFrameUrl) {
        if (!shot.sourcePlateUrl) shot.sourcePlateUrl = extracted.firstFrameUrl;
        shot.previewUrl = extracted.firstFrameUrl;
        shot.mediaType = 'image';
      }
      if (extracted.endFrameUrl) {
        shot.endFrameUrl = extracted.endFrameUrl;
      }
      shot.updatedAt = new Date().toISOString();
      flushWorkspace();
      broadcastState('hybrid_bridge_extracted');
      sendJson(res, 200, {
        ok: true,
        shot,
        prevShotCode: prevShot?.code || null,
        nextShotCode: nextShot?.code || null,
        ...extracted,
        state,
      });
      return;
    }

    // Live-Action + AI Hybrid Workflow: FFmpeg Source In/Out + Handles Precision Plate Trimmer
    if (req.method === 'POST' && pathname === '/api/hybrid/trim-plate') {
      try {
        const body = await readJsonBody(req);
        const ep = (body?.episodeId && state.episodes.find((e) => e.id === body.episodeId)) || getActiveEpisode();
        const shot = (ep?.shots || []).find((s) => s.id === body?.shotId);
        if (!shot) {
          sendJson(res, 404, { ok: false, error: 'Shot not found' });
          return;
        }
        const sourcePlateUrl = String(body?.sourcePlateUrl || shot.sourcePlateUrl || shot.previewUrl || '').trim();
        if (!sourcePlateUrl) {
          sendJson(res, 400, { ok: false, error: '该镜头尚未绑定实拍底片路径，无法裁切 Handles' });
          return;
        }
        const nasCfg = loadNasConfig(WORKSPACES_BASE);
        const mergedMeta = {
          ...(shot.plateMeta || {}),
          ...(body?.plateMeta || {}),
          ...(body?.timecodeIn !== undefined ? { timecodeIn: body.timecodeIn } : {}),
          ...(body?.timecodeOut !== undefined ? { timecodeOut: body.timecodeOut } : {}),
          ...(body?.sourceInSec !== undefined ? { sourceInSec: body.sourceInSec } : {}),
          ...(body?.sourceOutSec !== undefined ? { sourceOutSec: body.sourceOutSec } : {}),
          ...(body?.handlesFrames !== undefined ? { handlesFrames: Number(body.handlesFrames) } : {}),
          ...(body?.fps !== undefined ? { fps: Number(body.fps) } : {}),
        };
        const trimmed = await trimPlateWithHandles({
          sourcePlateUrl,
          workspaceDir: activeWorkspaceDir,
          shotCode: shot.code || shot.id,
          plateMeta: mergedMeta,
          durationSec: Number(body?.durationSec || shot.durationSec || 4),
          pathMappings: nasCfg.pathMappings || [],
          maxHeight: Number(body?.maxHeight || 1080),
        });
        pushUndo();
        shot.plateMeta = {
          ...mergedMeta,
          fps: trimmed.window.fps,
          handlesFrames: trimmed.window.handlesFrames,
          sourceInSec: trimmed.window.coreInSec,
          sourceOutSec: trimmed.window.coreOutSec,
          timecodeIn: trimmed.window.timecodeIn,
          timecodeOut: trimmed.window.timecodeOut,
          trimmedPlateUrl: trimmed.trimmedUrl,
        };
        shot.updatedAt = new Date().toISOString();
        flushWorkspace();
        broadcastState('hybrid_plate_trimmed');
        sendJson(res, 200, { ok: true, shot, trimmed, state });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err?.message || String(err) });
      }
      return;
    }

    // Live-Action + AI Hybrid Workflow: 2026 AI Provenance & Compliance Disclosure Report
    if (req.method === 'POST' && pathname === '/api/hybrid/provenance-report') {
      const body = await readJsonBody(req);
      const ep = (body?.episodeId && state.episodes.find((e) => e.id === body.episodeId)) || getActiveEpisode();
      if (!ep) {
        sendJson(res, 404, { ok: false, error: 'Episode not found' });
        return;
      }
      const nasCfg = loadNasConfig(WORKSPACES_BASE);
      const report = buildAiProvenanceReport(state.project, ep, {
        workspaceDir: activeWorkspaceDir,
        pathMappings: nasCfg.pathMappings || [],
      });
      if (body?.saveExport) {
        const exported = finalizeExportResult(
          exportAiProvenanceReport(ep, activeWorkspaceDir),
          'ai_provenance',
          ep,
          activeWorkspaceDir
        );
        sendJson(res, 200, { ok: true, report, exported });
        return;
      }
      sendJson(res, 200, { ok: true, report });
      return;
    }

    // Live-Action + AI Hybrid Workflow: Edit-First V2V Execution (non-destructive plate preservation + optional Handles Trim)
    if (req.method === 'POST' && pathname === '/api/hybrid/run-v2v') {
      const body = await readJsonBody(req);
      const ep = (body?.episodeId && state.episodes.find((e) => e.id === body.episodeId)) || getActiveEpisode();
      const shot = (ep?.shots || []).find((s) => s.id === body?.shotId);
      if (!shot) {
        sendJson(res, 404, { ok: false, error: 'Shot not found' });
        return;
      }
      if (shot.ownership === 'locked') {
        sendJson(res, 409, { ok: false, error: '该镜头已锁定（locked），请先解锁再执行 AI 混制 V2V' });
        return;
      }
      if (!body?.overrideCircuitBreaker) {
        const breaker = checkShotCircuitBreaker(shot, ep, {
          maxRerollsPerShot: state.providers?.maxRerollsPerShot ?? 5,
          maxCostPerShotUsd: state.providers?.maxCostPerShotUsd ?? 3.0,
        });
        if (breaker.tripped) {
          sendJson(res, 429, {
            ok: false,
            circuitBreakerTripped: true,
            breaker,
            error: breaker.reason,
          });
          return;
        }
      }

      const vfxOp = body?.vfxOp || shot.vfxOp || 'set_extension';
      const keepPrompt = typeof body?.keepPrompt === 'string' ? body.keepPrompt : shot.vfxKeepPrompt || '';
      const editPrompt = typeof body?.editPrompt === 'string' ? body.editPrompt : shot.videoPrompt || shot.visualPrompt || '';
      const compiledPrompt = compileHybridV2vPrompt(shot, { editPrompt, vfxOp, keepPrompt });
      const rawPlateUrl = shot.sourcePlateUrl || shot.previewUrl || '';
      let effectiveV2vPlateUrl = shot?.plateMeta?.trimmedPlateUrl || rawPlateUrl;
      let handleTrimInfo = null;

      if (body?.useHandleTrim && rawPlateUrl) {
        try {
          const nasCfg = loadNasConfig(WORKSPACES_BASE);
          const trimmed = await trimPlateWithHandles({
            sourcePlateUrl: rawPlateUrl,
            workspaceDir: activeWorkspaceDir,
            shotCode: shot.code || shot.id,
            plateMeta: {
              ...(shot.plateMeta || {}),
              ...(body?.handlesFrames !== undefined ? { handlesFrames: Number(body.handlesFrames) } : {}),
            },
            durationSec: Number(shot.durationSec || 4),
            pathMappings: nasCfg.pathMappings || [],
          });
          if (trimmed?.trimmedUrl) {
            effectiveV2vPlateUrl = trimmed.trimmedUrl;
            handleTrimInfo = trimmed.window;
            shot.plateMeta = {
              ...(shot.plateMeta || {}),
              handlesFrames: trimmed.window.handlesFrames,
              trimmedPlateUrl: trimmed.trimmedUrl,
            };
          }
        } catch {
          // fall back to original plateUrl if local trim cannot access remote URL
        }
      }

      const mediaCfg = loadMediaProviderConfig(WORKSPACES_BASE);
      const customRegistry = loadModelRegistry(WORKSPACES_BASE);
      if (!ep.canvasNodes) ep.canvasNodes = [];
      let linkedNode = ep.canvasNodes.find((n) => n.refId === shot.id);
      if (!linkedNode) {
        linkedNode = {
          id: `node_${shot.id}`,
          refId: shot.id,
          type: 'video',
          title: `${shot.code} · ${shot.title}`,
          x: 240,
          y: 160,
          data: { takeHistory: [] },
        };
        ep.canvasNodes.push(linkedNode);
      }
      if (!Array.isArray(linkedNode.data.takeHistory)) linkedNode.data.takeHistory = [];

      const tempNode = {
        ...linkedNode,
        type: 'video',
        data: {
          ...linkedNode.data,
          prompt: compiledPrompt,
          mode: 'video-to-video',
          sourceVideoUrl: effectiveV2vPlateUrl,
          referenceImageUrl: effectiveV2vPlateUrl,
          endFrameUrl: shot.endFrameUrl || '',
          generateAudio: Boolean(shot.generateAudio),
        },
      };

      const execRes = await executeMediaNode({
        node: tempNode,
        episode: ep,
        project: state.project,
        assets: state.assets || [],
        workspaceDir: activeWorkspaceDir,
        workspacesBase: WORKSPACES_BASE,
        mediaConfig: mediaCfg,
        customModelRegistry: customRegistry,
      });

      if (!execRes?.ok || !execRes?.previewUrl) {
        sendJson(res, 400, {
          ok: false,
          compiledPrompt,
          handleTrimInfo,
          error:
            execRes?.error ||
            '尚未配置视频 V2V 模型通道，请先前往「快速接入」配置 Runway Gen-4 Aleph / Kling O1 / ComfyUI V2V',
        });
        return;
      }

      pushUndo();
      // Strictly preserve original plate non-destructively
      if (!shot.sourcePlateUrl && rawPlateUrl) {
        shot.sourcePlateUrl = rawPlateUrl;
        shot.sourcePlateType = shot.mediaType === 'video' ? 'video' : 'image';
      }
      shot.productionMode = 'hybrid_v2v';
      shot.vfxOp = vfxOp;
      shot.vfxKeepPrompt = keepPrompt;
      shot.previewUrl = execRes.previewUrl;
      shot.mediaType = 'video';
      shot.ownership = 'agent_draft';
      const unitCost = estimateShotCost(shot, { stage: 'video' });
      shot.costUsd = Number((Number(shot.costUsd || 0) + unitCost).toFixed(4));
      shot.updatedAt = new Date().toISOString();

      const take = {
        id: `take_v2v_${Date.now().toString(36)}`,
        label: `V2V:${vfxOp} #${linkedNode.data.takeHistory.length + 1}`,
        previewUrl: execRes.previewUrl,
        model: execRes.model || shot.model || '',
        costUsd: unitCost,
        createdAt: shot.updatedAt,
      };
      linkedNode.data.takeHistory.push(take);
      linkedNode.data.activeTakeIndex = linkedNode.data.takeHistory.length - 1;
      linkedNode.data.previewUrl = execRes.previewUrl;

      flushWorkspace();
      broadcastState('hybrid_v2v_done');
      sendJson(res, 200, { ok: true, shot, take, compiledPrompt, handleTrimInfo, state });
      return;
    }

    // Live-Action + AI Hybrid Workflow: Bidirectional NLE Roundtrip Diff (Dry Run Preview)
    if (req.method === 'POST' && pathname === '/api/timeline/diff-nle') {
      const body = await readJsonBody(req);
      const ep = (body?.episodeId && state.episodes.find((e) => e.id === body.episodeId)) || getActiveEpisode();
      if (!ep) {
        sendJson(res, 404, { ok: false, error: 'Episode not found' });
        return;
      }
      try {
        const nasCfg = loadNasConfig(WORKSPACES_BASE);
        const parsed = parseNleTimelineToShots(body?.content || '', body?.fileName || 'timeline.otio', {
          pathMappings: nasCfg.pathMappings || [],
        });
        if (!parsed.shots || parsed.shots.length === 0) {
          sendJson(res, 400, { ok: false, error: '未在时间线文件中解析出有效镜头片段（Clip）' });
          return;
        }
        const diff = diffNleTimelineAgainstEpisode(ep.shots || [], parsed.shots);
        sendJson(res, 200, {
          ok: true,
          format: parsed.format,
          timelineName: parsed.timelineName,
          nasRemappedCount: parsed.nasRemappedCount || 0,
          diff,
        });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err?.message || '无法解析 NLE 时间线文件' });
      }
      return;
    }

    // Live-Action + AI Hybrid Workflow: Apply Confirmed NLE Roundtrip Diff (Auto-Cancel Cut Shots)
    if (req.method === 'POST' && pathname === '/api/timeline/apply-nle-diff') {
      const body = await readJsonBody(req);
      const ep = (body?.episodeId && state.episodes.find((e) => e.id === body.episodeId)) || getActiveEpisode();
      if (!ep) {
        sendJson(res, 404, { ok: false, error: 'Episode not found' });
        return;
      }
      try {
        const nasCfg = loadNasConfig(WORKSPACES_BASE);
        const parsed = parseNleTimelineToShots(body?.content || '', body?.fileName || 'timeline.otio', {
          pathMappings: nasCfg.pathMappings || [],
        });
        if (!parsed.shots || parsed.shots.length === 0) {
          sendJson(res, 400, { ok: false, error: '未在时间线文件中解析出有效镜头片段（Clip）' });
          return;
        }
        pushUndo();
        const applied = applyNleTimelineDiff(ep, parsed, {
          removeCutShots: Boolean(body?.removeCutShots),
        });
        let cancelledJobCount = 0;
        const cutSet = new Set(applied.cancelledShotIds || []);
        if (cutSet.size > 0 && Array.isArray(state.jobs)) {
          for (const j of state.jobs) {
            if (j && j.shotId && cutSet.has(j.shotId) && ['queued', 'running', 'waiting_external'].includes(j.status)) {
              j.status = 'cancelled';
              j.detail = 'NLE 剪辑回批已删镜，自动取消排队算力';
              cancelledJobCount += 1;
            }
          }
        }
        flushWorkspace();
        broadcastState('nle_diff_applied');
        sendJson(res, 200, {
          ok: true,
          format: parsed.format,
          timelineName: parsed.timelineName,
          diff: applied.diff,
          cancelledShotIds: applied.cancelledShotIds,
          cancelledJobCount,
          state,
        });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err?.message || '应用 NLE 回批差异失败' });
      }
      return;
    }

    // Live-Action + AI Hybrid Workflow: Import NLE Rough Cut (.otio or .fcpxml)
    if (req.method === 'POST' && pathname === '/api/timeline/import-nle') {
      const body = await readJsonBody(req);
      const ep = (body?.episodeId && state.episodes.find((e) => e.id === body.episodeId)) || getActiveEpisode();
      if (!ep) {
        sendJson(res, 404, { ok: false, error: 'Episode not found' });
        return;
      }
      const nasCfg = loadNasConfig(WORKSPACES_BASE);
      const parsed = parseNleTimelineToShots(body?.content || '', body?.fileName || 'timeline.otio', {
        pathMappings: nasCfg.pathMappings || [],
      });
      if (!parsed.shots || parsed.shots.length === 0) {
        sendJson(res, 400, { ok: false, error: '未在时间线文件中解析出有效镜头片段（Clip）' });
        return;
      }
      pushUndo();
      if (body?.replaceExisting) {
        const lockedShots = (ep.shots || []).filter((s) => s.ownership === 'locked');
        ep.shots = [...lockedShots, ...parsed.shots];
      } else {
        ep.shots = [...(ep.shots || []), ...parsed.shots];
      }
      flushWorkspace();
      broadcastState('nle_timeline_imported');
      sendJson(res, 200, {
        ok: true,
        format: parsed.format,
        timelineName: parsed.timelineName,
        importedCount: parsed.shots.length,
        nasRemappedCount: parsed.nasRemappedCount || 0,
        shots: parsed.shots,
        state,
      });
      return;
    }

    // NAS Shared Storage: Get cross-platform path mappings, watch folders & 5-tier scaffold metadata
    if (req.method === 'GET' && pathname === '/api/nas/config') {
      const config = loadNasConfig(WORKSPACES_BASE);
      sendJson(res, 200, {
        ok: true,
        platform: process.platform,
        tiers: STUDIO_DIRECTORY_TIERS,
        config,
      });
      return;
    }

    // NAS Shared Storage: Save cross-platform path mappings & watch folders
    if (req.method === 'POST' && pathname === '/api/nas/config') {
      try {
        const body = await readJsonBody(req);
        const config = saveNasConfig(WORKSPACES_BASE, body || {});
        sendJson(res, 200, { ok: true, platform: process.platform, config });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err?.message || String(err) });
      }
      return;
    }

    // NAS Shared Storage: Live-test path translation across macOS / Windows / Linux
    if (req.method === 'POST' && pathname === '/api/nas/translate') {
      const body = await readJsonBody(req);
      const cfg = loadNasConfig(WORKSPACES_BASE);
      const mappings = Array.isArray(body?.pathMappings) ? body.pathMappings : cfg.pathMappings;
      const result = translateNasPath(body?.path || '', mappings, body?.targetPlatform || process.platform);
      sendJson(res, 200, { ok: true, result });
      return;
    }

    // NAS Shared Storage: Initialize 5-tier (+ 00_SKILLS) Studio Production Directory Tree
    if (req.method === 'POST' && pathname === '/api/nas/init-tree') {
      try {
        const body = await readJsonBody(req);
        const tree = initStudioDirectoryTree(body?.rootPath, { showName: body?.showName || '' });
        let mountedRawFolder = null;
        let mountedSkillsDir = false;

        if (body?.autoMountRawPlates !== false) {
          try {
            const mRes = await mediaPool.mountFolder({
              projectId: activeProjectId,
              projectRootDir: activeWorkspaceDir,
              folderPath: tree.rawPlatesDir,
              label: `NAS · 02_RAW_PLATES`,
            });
            mountedRawFolder = formatMediaPoolFolderDto(mRes.folder);
          } catch {
            // optional mount
          }
        }
        if (body?.autoMountSkills !== false) {
          try {
            const prevPrefs = loadSkillPreferences(WORKSPACES_BASE);
            const nextDirs = Array.from(new Set([...(prevPrefs.mountedDirs || []), tree.skillsDir]));
            saveSkillPreferences(WORKSPACES_BASE, { mountedDirs: nextDirs });
            mountedSkillsDir = true;
          } catch {
            // optional skills mount
          }
        }
        if (body?.registerWatchFolder !== false) {
          const prevNas = loadNasConfig(WORKSPACES_BASE);
          const exists = (prevNas.watchFolders || []).some(
            (w) => path.resolve(w.path) === path.resolve(tree.rawPlatesDir)
          );
          if (!exists) {
            saveNasConfig(WORKSPACES_BASE, {
              watchFolders: [
                ...(prevNas.watchFolders || []),
                {
                  label: `${path.basename(tree.rootPath)} · 02_RAW_PLATES`,
                  path: tree.rawPlatesDir,
                  autoProxy: true,
                  enabled: true,
                },
              ],
            });
          }
        }
        sendJson(res, 200, {
          ok: true,
          tree,
          mountedRawFolder,
          mountedSkillsDir,
          config: loadNasConfig(WORKSPACES_BASE),
        });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err?.message || String(err) });
      }
      return;
    }

    // NAS Shared Storage: Scan Watch Folder (ffprobe metadata + optional 720p H.264 Proxy transcode)
    if (req.method === 'POST' && pathname === '/api/nas/watch/scan') {
      try {
        const body = await readJsonBody(req);
        const cfg = loadNasConfig(WORKSPACES_BASE);
        const folderPath = String(body?.folderPath || '').trim();
        if (!folderPath) {
          sendJson(res, 400, { ok: false, error: 'Watch folder path is required' });
          return;
        }
        const defaultProxyDir = path.join(activeWorkspaceDir, '.cache', 'proxies');
        const proxyOutputDir = String(body?.proxyOutputDir || defaultProxyDir);
        const scan = await scanWatchFolder({
          folderPath,
          proxyOutputDir,
          generateProxies: Boolean(body?.generateProxies),
          probeMetadata: body?.probeMetadata !== false,
          proxyPreset: cfg.proxyPreset,
        });
        // Update watch folder stats if registered
        const nextWatch = (cfg.watchFolders || []).map((w) =>
          path.resolve(w.path) === path.resolve(folderPath)
            ? { ...w, lastScannedAt: scan.scannedAt, lastFileCount: scan.totalVideos }
            : w
        );
        saveNasConfig(WORKSPACES_BASE, { watchFolders: nextWatch });
        sendJson(res, 200, { ok: true, scan, config: loadNasConfig(WORKSPACES_BASE) });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err?.message || String(err) });
      }
      return;
    }

    // NAS Shared Storage: Generate a single 720p proxy clip on demand
    if (req.method === 'POST' && pathname === '/api/nas/proxy') {
      try {
        const body = await readJsonBody(req);
        const cfg = loadNasConfig(WORKSPACES_BASE);
        const rawSource = String(body?.sourcePath || '').trim();
        const mapped = translateNasPath(rawSource, cfg.pathMappings || [], process.platform);
        const resolvedSource = mapped.matched ? mapped.fsPath : rawSource;
        const outputDir = String(body?.outputDir || path.join(activeWorkspaceDir, '.cache', 'proxies'));
        const result = await generateProxyClip({
          sourcePath: resolvedSource,
          outputDir,
          height: Number(body?.height || cfg.proxyPreset?.height || 720),
          crf: Number(body?.crf || cfg.proxyPreset?.crf || 23),
          preset: body?.preset || cfg.proxyPreset?.preset || 'veryfast',
        });
        sendJson(res, 200, { ok: true, result });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err?.message || String(err) });
      }
      return;
    }

    // Phase 3: Pre-Script Concept Art, Moodboard & Location Scouting
    if (req.method === 'GET' && pathname === '/api/concept-board') {
      const board = ensureConceptBoard(state);
      sendJson(res, 200, { ok: true, categories: CONCEPT_CATEGORIES, board, assets: state.assets || [] });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/concept-board/meta') {
      const body = await readJsonBody(req);
      const board = ensureConceptBoard(state);
      pushUndo();
      if (typeof body?.pitchTitle === 'string') board.pitchTitle = body.pitchTitle;
      if (typeof body?.pitchLogline === 'string') board.pitchLogline = body.pitchLogline;
      if (Array.isArray(body?.paletteHex)) {
        board.paletteHex = body.paletteHex.map((h) => String(h || '').trim()).filter(Boolean).slice(0, 12);
      }
      board.updatedAt = new Date().toISOString();
      flushWorkspace();
      broadcastState('concept_board_updated');
      sendJson(res, 200, { ok: true, board, state });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/concept-board/cards') {
      const body = await readJsonBody(req);
      pushUndo();
      const card = addConceptCard(state, body || {});
      flushWorkspace();
      broadcastState('concept_card_added');
      sendJson(res, 200, { ok: true, card, board: ensureConceptBoard(state), state });
      return;
    }

    const conceptCardMatch = pathname.match(/^\/api\/concept-board\/cards\/([^/]+)$/);
    if (req.method === 'PATCH' && conceptCardMatch) {
      const body = await readJsonBody(req);
      pushUndo();
      const card = updateConceptCard(state, decodeURIComponent(conceptCardMatch[1]), body || {});
      if (!card) {
        sendJson(res, 404, { ok: false, error: 'Concept card not found' });
        return;
      }
      flushWorkspace();
      broadcastState('concept_card_updated');
      sendJson(res, 200, { ok: true, card, board: ensureConceptBoard(state), state });
      return;
    }

    if (req.method === 'DELETE' && conceptCardMatch) {
      pushUndo();
      const removed = deleteConceptCard(state, decodeURIComponent(conceptCardMatch[1]));
      flushWorkspace();
      broadcastState('concept_card_deleted');
      sendJson(res, 200, { ok: removed, board: ensureConceptBoard(state), state });
      return;
    }

    const conceptPromoteMatch = pathname.match(/^\/api\/concept-board\/cards\/([^/]+)\/promote$/);
    if (req.method === 'POST' && conceptPromoteMatch) {
      const body = await readJsonBody(req);
      try {
        pushUndo();
        const promoted = promoteConceptCardToAsset(state, decodeURIComponent(conceptPromoteMatch[1]), {
          kindOverride: body?.kindOverride,
        });
        flushWorkspace();
        broadcastState('concept_card_promoted');
        sendJson(res, 200, {
          ok: true,
          created: promoted.created,
          asset: promoted.asset,
          card: promoted.card,
          board: ensureConceptBoard(state),
          state,
        });
      } catch (err) {
        sendJson(res, 404, { ok: false, error: err?.message || 'Concept card not found' });
      }
      return;
    }

    // Sprint C: Single-Shot 5-Layer Compositing Stack Update
    const shotCompLayersMatch = pathname.match(/^\/api\/shots\/([^/]+)\/comp-layers$/);
    if (req.method === 'POST' && shotCompLayersMatch) {
      const shotId = decodeURIComponent(shotCompLayersMatch[1]);
      const body = await readJsonBody(req);
      const ep = (body?.episodeId && state.episodes.find((e) => e.id === body.episodeId)) || getActiveEpisode();
      const shot = (ep?.shots || []).find((s) => s.id === shotId);
      if (!shot) {
        sendJson(res, 404, { ok: false, error: 'Shot not found' });
        return;
      }
      const saveLayerDataUrl = (rawVal, prefix) => {
        const s = String(rawVal || '').trim();
        if (!s.startsWith('data:image/')) return s;
        const m = s.match(/^data:image\/([a-zA-Z0-9.+-]+);base64,(.+)$/);
        if (!m) return s;
        const ext = m[1].includes('jpeg') ? 'jpg' : m[1].includes('webp') ? 'webp' : 'png';
        const mediaDir = path.join(activeWorkspaceDir, 'media');
        fs.mkdirSync(mediaDir, { recursive: true });
        const fname = `${prefix}_${shot.id}_${Date.now().toString(36)}.${ext}`;
        fs.writeFileSync(path.join(mediaDir, fname), Buffer.from(m[2], 'base64'));
        return `/media/${fname}`;
      };

      pushUndo();
      const prevLayers = shot.compLayers || {};
      const nextLayers = {
        plateUrl:
          body.plateUrl !== undefined
            ? saveLayerDataUrl(body.plateUrl, 'plate')
            : prevLayers.plateUrl || shot.sourcePlateUrl || shot.previewUrl || '',
        cleanPlateUrl:
          body.cleanPlateUrl !== undefined
            ? saveLayerDataUrl(body.cleanPlateUrl, 'cleanplate')
            : prevLayers.cleanPlateUrl || shot.plateMeta?.cleanPlateUrl || '',
        maskDataUrl:
          body.maskDataUrl !== undefined
            ? saveLayerDataUrl(body.maskDataUrl, 'mask')
            : prevLayers.maskDataUrl || '',
        aiCompUrl:
          body.aiCompUrl !== undefined
            ? saveLayerDataUrl(body.aiCompUrl, 'aicomp')
            : prevLayers.aiCompUrl || '',
        finalCompUrl:
          body.finalCompUrl !== undefined
            ? saveLayerDataUrl(body.finalCompUrl, 'finalcomp')
            : prevLayers.finalCompUrl || '',
        activeOperation: body.activeOperation || prevLayers.activeOperation || 'inpaint',
        inpaintPrompt: body.inpaintPrompt !== undefined ? String(body.inpaintPrompt) : prevLayers.inpaintPrompt || '',
        updatedAt: new Date().toISOString(),
      };
      shot.compLayers = nextLayers;
      if (nextLayers.plateUrl) shot.sourcePlateUrl = nextLayers.plateUrl;
      if (nextLayers.cleanPlateUrl) {
        shot.plateMeta = { ...(shot.plateMeta || {}), cleanPlateUrl: nextLayers.cleanPlateUrl };
      }
      if (body.promoteToShotPreview && (nextLayers.finalCompUrl || nextLayers.aiCompUrl)) {
        shot.previewUrl = nextLayers.finalCompUrl || nextLayers.aiCompUrl;
      }
      shot.updatedAt = nextLayers.updatedAt;
      flushWorkspace();
      broadcastState('shot_comp_layers_updated');
      sendJson(res, 200, { ok: true, shot, compLayers: nextLayers, state });
      return;
    }

    // Sprint C: Single-Shot Local Non-Destructive Inpaint / Cleanup / Relight Execution
    const shotInpaintMatch = pathname.match(/^\/api\/shots\/([^/]+)\/inpaint$/);
    if (req.method === 'POST' && shotInpaintMatch) {
      const shotId = decodeURIComponent(shotInpaintMatch[1]);
      const body = await readJsonBody(req);
      const ep = (body?.episodeId && state.episodes.find((e) => e.id === body.episodeId)) || getActiveEpisode();
      const shot = (ep?.shots || []).find((s) => s.id === shotId);
      if (!shot) {
        sendJson(res, 404, { ok: false, error: 'Shot not found' });
        return;
      }
      if (shot.ownership === 'locked') {
        sendJson(res, 409, { ok: false, error: '该镜头已定稿锁定（locked），请先解锁再执行局部精修' });
        return;
      }
      if (!body?.overrideCircuitBreaker) {
        const breaker = checkShotCircuitBreaker(shot, ep, {
          maxRerollsPerShot: state.providers?.maxRerollsPerShot ?? 5,
          maxCostPerShotUsd: state.providers?.maxCostPerShotUsd ?? 3.0,
        });
        if (breaker.tripped) {
          sendJson(res, 429, {
            ok: false,
            circuitBreakerTripped: true,
            breaker,
            error: breaker.reason,
          });
          return;
        }
      }

      const op = ['inpaint', 'cleanup', 'relight', 'replace_bg', 'set_extension'].includes(body?.operation)
        ? body.operation
        : 'inpaint';
      const opDirectives = {
        inpaint: 'Local non-destructive inpaint inside masked region only; preserve unmasked pixels identically:',
        cleanup: 'Cleanly remove wires, rigs, crew gear, or artifacts inside masked region and restore natural background:',
        relight: 'Relight masked subject/region to match cinematic lighting direction and color temperature while preserving likeness:',
        replace_bg: 'Replace background environment cleanly around masked subject with seamless edge matting and matching light wrap:',
        set_extension: 'Extend physical set and architecture seamlessly beyond frame edge while matching lens perspective and grain:',
      };

      const mediaDir = path.join(activeWorkspaceDir, 'media');
      fs.mkdirSync(mediaDir, { recursive: true });
      let savedMaskUrl = shot.compLayers?.maskDataUrl || '';
      if (typeof body?.maskDataUrl === 'string' && body.maskDataUrl.startsWith('data:image/')) {
        const m = body.maskDataUrl.match(/^data:image\/([a-zA-Z0-9.+-]+);base64,(.+)$/);
        if (m) {
          const fname = `mask_${shot.id}_${Date.now().toString(36)}.png`;
          fs.writeFileSync(path.join(mediaDir, fname), Buffer.from(m[2], 'base64'));
          savedMaskUrl = `/media/${fname}`;
        }
      }

      const baseUrl = String(body?.baseImageUrl || shot.compLayers?.plateUrl || shot.sourcePlateUrl || shot.previewUrl || '').trim();
      const fullPrompt = `${opDirectives[op]} ${String(body?.prompt || shot.visualPrompt || shot.title || '').trim()}`.trim();
      const useSandbox = Boolean(body?.sandboxMode || state.project?.sandboxMode);

      const execRes = await executeMediaNode({
        node: {
          id: `inpaint_${shot.id}_${Date.now().toString(36)}`,
          type: 'image',
          title: `${shot.code} · 局部精修 (${op})`,
          refId: shot.id,
          data: {
            prompt: fullPrompt,
            aspectRatio: state.project?.aspectRatio || '16:9',
            previewUrl: baseUrl,
            maskUrl: savedMaskUrl,
          },
        },
        episode: ep,
        project: { ...state.project, sandboxMode: useSandbox },
        assets: state.assets || [],
        workspaceDir: activeWorkspaceDir,
        workspacesBase: WORKSPACES_BASE,
        sandboxMode: useSandbox,
      });

      if (!execRes.ok) {
        sendJson(res, execRes.needsProviderConfig ? 200 : 500, {
          ok: false,
          needsProviderConfig: Boolean(execRes.needsProviderConfig),
          error: execRes.error || '局部精修执行失败',
        });
        return;
      }

      pushUndo();
      const now = new Date().toISOString();
      const outUrl = execRes.previewUrl || execRes.fileUrl || '';
      shot.compLayers = {
        ...(shot.compLayers || {}),
        plateUrl: shot.compLayers?.plateUrl || shot.sourcePlateUrl || shot.previewUrl || baseUrl,
        cleanPlateUrl: shot.compLayers?.cleanPlateUrl || shot.plateMeta?.cleanPlateUrl || '',
        maskDataUrl: savedMaskUrl,
        aiCompUrl: outUrl,
        finalCompUrl: outUrl,
        activeOperation: op,
        inpaintPrompt: String(body?.prompt || ''),
        updatedAt: now,
      };
      if (outUrl) {
        shot.previewUrl = outUrl;
        shot.mediaType = 'image';
      }
      if (shot.directorDeck && Array.isArray(shot.directorDeck.takes)) {
        const nextVer = shot.directorDeck.takes.length + 1;
        const newTake = {
          id: `take_inp_${Date.now().toString(36)}`,
          version: nextVer,
          label: `v${nextVer} · 精修`,
          previewUrl: outUrl,
          mediaType: 'image',
          model: execRes.model || (useSandbox ? 'Sandbox ($0)' : 'Inpaint'),
          kind: 'image',
          createdAt: now,
          selected: true,
        };
        for (const t of shot.directorDeck.takes) t.selected = false;
        shot.directorDeck.takes.push(newTake);
        shot.directorDeck.activeTakeId = newTake.id;
      }
      shot.rerollCount = Number(shot.rerollCount || 0) + 1;
      shot.updatedAt = now;
      flushWorkspace();
      broadcastState('shot_inpaint_done');
      sendJson(res, 200, {
        ok: true,
        shot,
        compLayers: shot.compLayers,
        previewUrl: outUrl,
        sandboxUsed: Boolean(execRes.sandbox),
        state,
      });
      return;
    }

    // Phase 3: Asset Multi-Version Lookdev Snapshot (v1/v2/v3) & Approval Lock
    const assetLookdevVerMatch = pathname.match(/^\/api\/assets\/([^/]+)\/lookdev-version$/);
    if (req.method === 'POST' && assetLookdevVerMatch) {
      try {
        const body = await readJsonBody(req);
        const assetId = decodeURIComponent(assetLookdevVerMatch[1]);
        const asset = (state.assets || []).find((a) => a.id === assetId);
        if (!asset) {
          sendJson(res, 404, { ok: false, error: 'Asset not found' });
          return;
        }
        pushUndo();
        const version = recordAssetLookdevVersion(asset, body || {});
        flushWorkspace();
        broadcastState('asset_lookdev_version_added');
        sendJson(res, 200, { ok: true, version, asset, state });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err?.message || String(err) });
      }
      return;
    }

    const assetLookdevApproveMatch = pathname.match(/^\/api\/assets\/([^/]+)\/lookdev-approve$/);
    if (req.method === 'POST' && assetLookdevApproveMatch) {
      try {
        const body = await readJsonBody(req);
        const assetId = decodeURIComponent(assetLookdevApproveMatch[1]);
        const asset = (state.assets || []).find((a) => a.id === assetId);
        if (!asset) {
          sendJson(res, 404, { ok: false, error: 'Asset not found' });
          return;
        }
        pushUndo();
        const approved = approveAssetLookdevVersion(asset, body?.versionId, {
          lockAsset: body?.lockAsset !== false,
        });
        flushWorkspace();
        broadcastState('asset_lookdev_approved');
        sendJson(res, 200, { ok: true, approved, asset, state });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err?.message || String(err) });
      }
      return;
    }

    // Phase 3: Grouped On-Set Stripboard (Location × Day/Night × Green-Screen/VFX)
    if (req.method === 'GET' && pathname === '/api/stripboard/grouped') {
      const epId = urlObj.searchParams.get('episodeId');
      const ep = (epId && state.episodes.find((e) => e.id === epId)) || getActiveEpisode();
      const stripboard = buildGroupedStripboard(ep, state.project);
      sendJson(res, 200, { ok: true, episodeCode: ep?.code || 'EP01', stripboard });
      return;
    }

    // Phase 4: LAN Frame-Accurate Review Session Control (Host Authenticated)
    if (req.method === 'GET' && pathname === '/api/lan-review/session') {
      sendJson(res, 200, {
        ok: true,
        lanIps: detectLanIpv4Addresses(),
        sessions: listActiveLanReviewSessions(),
      });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/lan-review/session/start') {
      const body = await readJsonBody(req);
      const ep = (body?.episodeId && state.episodes.find((e) => e.id === body.episodeId)) || getActiveEpisode();
      const session = createLanReviewSession({
        projectId: state.project?.id || activeProjectId,
        projectTitle: state.project?.title || 'OpenStudio',
        episodeId: ep?.id || '',
        episodeCode: ep?.code || 'EP01',
        port: PORT,
        customPin: body?.pin || '',
        ttlMinutes: Number(body?.ttlMinutes || 480),
        watermarkEnabled: body?.watermarkEnabled !== false,
        watermarkLabel: String(body?.watermarkLabel || '').trim(),
      });
      sendJson(res, 200, { ok: true, session, sessions: listActiveLanReviewSessions() });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/lan-review/session/stop') {
      const body = await readJsonBody(req);
      const revoked = revokeLanReviewSession(body?.token || '');
      sendJson(res, 200, { ok: true, revoked, sessions: listActiveLanReviewSessions() });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/review/export-markers') {
      const body = await readJsonBody(req);
      const ep = (body?.episodeId && state.episodes.find((e) => e.id === body.episodeId)) || getActiveEpisode();
      const exported = finalizeExportResult(
        exportNleMarkers(ep, activeWorkspaceDir),
        'nle_markers',
        ep,
        activeWorkspaceDir
      );
      const markers = buildNleMarkersExport(state.project, ep, {
        fps: Number(body?.fps || 24),
        reviewAnnotations: state.reviewAnnotations || [],
      });
      sendJson(res, 200, { ok: true, exported, markers });
      return;
    }

    // Open SKILL.md Engine: List all built-in + project + mounted external skills & preferences
    if (req.method === 'GET' && pathname === '/api/open-skills') {
      const catalog = discoverAllOpenSkills({
        workspaceDir: activeWorkspaceDir,
        workspacesBase: WORKSPACES_BASE,
        stateSkills: state.skills || [],
      });
      sendJson(res, 200, { ok: true, ...catalog });
      return;
    }

    // Open SKILL.md Engine: Save or fork a portable SKILL.md into <workspaceDir>/skills/<slug>/SKILL.md
    if (req.method === 'POST' && pathname === '/api/open-skills/save') {
      const body = await readJsonBody(req);
      const saved = saveProjectSkillFile({
        workspaceDir: activeWorkspaceDir,
        slug: body?.slug || body?.name,
        name: body?.name || body?.slug,
        title: body?.title,
        titleEn: body?.titleEn,
        kind: body?.kind,
        roles: body?.roles,
        models: body?.models,
        mode: body?.mode,
        description: body?.description,
        pacing: body?.pacing,
        content: body?.content,
        rawMarkdown: body?.rawMarkdown,
      });
      const catalog = discoverAllOpenSkills({
        workspaceDir: activeWorkspaceDir,
        workspacesBase: WORKSPACES_BASE,
        stateSkills: state.skills || [],
      });
      sendJson(res, 200, { ok: true, skill: saved, catalog });
      return;
    }

    // Open SKILL.md Engine: Delete a project-local SKILL.md folder
    const openSkillDelMatch = pathname.match(/^\/api\/open-skills\/([^/]+)$/);
    if (openSkillDelMatch && req.method === 'DELETE') {
      const slug = decodeURIComponent(openSkillDelMatch[1]);
      const delRes = deleteProjectSkillFile({ workspaceDir: activeWorkspaceDir, slug });
      const catalog = discoverAllOpenSkills({
        workspaceDir: activeWorkspaceDir,
        workspacesBase: WORKSPACES_BASE,
        stateSkills: state.skills || [],
      });
      sendJson(res, delRes.ok ? 200 : 404, { ...delRes, catalog });
      return;
    }

    // Open SKILL.md Engine: Update mounted external skill dirs, per-role freedom modes (append/override/bypass) & skill toggles
    if (req.method === 'POST' && pathname === '/api/open-skills/sources') {
      const body = await readJsonBody(req);
      const preferences = saveSkillPreferences(WORKSPACES_BASE, body || {});
      const catalog = discoverAllOpenSkills({
        workspaceDir: activeWorkspaceDir,
        workspacesBase: WORKSPACES_BASE,
        stateSkills: state.skills || [],
      });
      sendJson(res, 200, { ok: true, preferences, catalog });
      return;
    }

    // Open SKILL.md Engine: Transparent Prompt Inspector (preview exact compiled system prompt for any crew role)
    if (req.method === 'POST' && pathname === '/api/open-skills/preview-prompt') {
      const body = await readJsonBody(req);
      const roleId = String(body?.roleId || 'storyboard_dp');
      const targetModel =
        body?.targetModel ||
        (roleId === 'asset_extractor' || roleId === 'concept_art'
          ? state.providers?.defaultImageModel || 'seedream'
          : state.providers?.defaultVideoModel || 'doubao-seedance-2-6-pro');
      const composed = composeSpecialistPrompt({
        roleId,
        project: state.project,
        bible: state.bible,
        memoryMd: state.memoryMd || '',
        stateSkills: state.skills || [],
        workspaceDir: activeWorkspaceDir,
        workspacesBase: WORKSPACES_BASE,
        targetModel,
        modeOverride: body?.modeOverride || '',
      });
      sendJson(res, 200, { ok: true, ...composed });
      return;
    }

    // Character-Bound Dialogue TTS Synthesis
    if (req.method === 'POST' && pathname === '/api/media/tts-dialogue') {
      const body = await readJsonBody(req);
      const ep = (body?.episodeId && state.episodes.find((e) => e.id === body.episodeId)) || getActiveEpisode();
      const shot = body?.shotId ? (ep?.shots || []).find((s) => s.id === body.shotId) : null;
      const text = String(body?.text || shot?.dialogue || '').trim();
      if (!text) {
        sendJson(res, 400, { ok: false, error: '该镜头没有台词文本，无法生成配音' });
        return;
      }
      const binding = resolveCharacterVoiceBinding(shot || { speaker: body?.speaker || '' }, state.assets || []);
      const mediaCfg = loadMediaProviderConfig(WORKSPACES_BASE);
      const audioCfg = mediaCfg.audio || {};
      if (!audioCfg.provider || audioCfg.provider === 'unconfigured') {
        sendJson(res, 400, { ok: false, error: '尚未配置配音 TTS 通道，请先前往「快速接入」配置 MiniMax / ElevenLabs / OpenAI TTS 或本机 CosyVoice' });
        return;
      }
      const ttsRes = await synthesizeCharacterDialogue({
        text,
        voiceId: body?.voiceId || binding.voiceId || audioCfg.voice,
        providerConfig: audioCfg,
        workspaceDir: activeWorkspaceDir,
        filePrefix: `tts_${shot?.code || 'shot'}`,
      });

      if (ep && shot) {
        pushUndo();
        if (!Array.isArray(ep.audioClips)) ep.audioClips = [];
        const clip = {
          id: `aud_${Date.now().toString(36)}`,
          track: 'dialogue',
          title: `${shot.code || ''} · ${binding.assetName || shot.speaker || '对白'}`,
          shotId: shot.id,
          startSec: 0,
          durationSec: ttsRes.durationSec,
          volume: 0.95,
          muted: false,
          voiceOrSource: `${ttsRes.provider}:${ttsRes.voiceId}`,
          text,
          fileUrl: ttsRes.previewUrl,
        };
        ep.audioClips.push(clip);
        shot.dialogueAudioUrl = ttsRes.previewUrl;
        shot.costUsd = Number((Number(shot.costUsd || 0) + Number(ttsRes.costUsd || 0)).toFixed(4));
        flushWorkspace();
        broadcastState('dialogue_tts_done');
      }
      sendJson(res, 200, { ok: true, binding, result: ttsRes, state });
      return;
    }

    // Real Lip-Sync Video Generation for a Shot
    if (req.method === 'POST' && pathname === '/api/media/lipsync') {
      const body = await readJsonBody(req);
      const ep = (body?.episodeId && state.episodes.find((e) => e.id === body.episodeId)) || getActiveEpisode();
      const shot = body?.shotId ? (ep?.shots || []).find((s) => s.id === body.shotId) : null;
      const sourceVisualUrl = String(body?.sourceVisualUrl || shot?.previewUrl || '').trim();
      let audioUrl = String(body?.audioUrl || shot?.dialogueAudioUrl || '').trim();
      if (!audioUrl && ep && shot) {
        const linkedAudio = (ep.audioClips || []).find((c) => c.shotId === shot.id && c.fileUrl);
        if (linkedAudio) audioUrl = linkedAudio.fileUrl;
      }
      const mediaCfg = loadMediaProviderConfig(WORKSPACES_BASE);
      const lipCfg = mediaCfg.lipsync && mediaCfg.lipsync.provider !== 'unconfigured'
        ? mediaCfg.lipsync
        : mediaCfg.video;
      if (!lipCfg || lipCfg.provider === 'unconfigured') {
        sendJson(res, 400, { ok: false, error: '尚未配置 Lip-Sync 通道，请前往「快速接入」配置可灵 LipSync 或 Fal Sync Lipsync 3' });
        return;
      }
      const lipRes = await executeLipSyncTask({
        sourceVisualUrl,
        audioUrl,
        providerConfig: lipCfg,
        workspaceDir: activeWorkspaceDir,
        filePrefix: `lipsync_${shot?.code || 'shot'}`,
        durationSec: shot?.durationSec || body?.durationSec || 5,
      });

      if (shot) {
        pushUndo();
        shot.lipSync = true;
        shot.lipSyncVideoUrl = lipRes.previewUrl;
        shot.previewUrl = lipRes.previewUrl;
        shot.mediaType = 'video';
        shot.dirtyReason = '';
        shot.costUsd = Number((Number(shot.costUsd || 0) + Number(lipRes.costUsd || 0)).toFixed(4));
        shot.updatedAt = new Date().toISOString();
        flushWorkspace();
        broadcastState('lipsync_done');
      }
      sendJson(res, 200, { ok: true, result: lipRes, state });
      return;
    }

    // Local Zero-Cost Onboarding Environment Probe (FFmpeg / ComfyUI / Ollama)
    if (req.method === 'GET' && pathname === '/api/onboarding/probe') {
      const mediaCfg = loadMediaProviderConfig(WORKSPACES_BASE);
      const probe = await probeLocalOnboardingEnv({
        comfyuiUrl: mediaCfg?.comfyui?.baseUrl || 'http://127.0.0.1:8188',
      });
      sendJson(res, 200, { ok: true, probe });
      return;
    }

    // Cross-Platform In-App Update Check (GitHub Releases)
    if (req.method === 'GET' && pathname === '/api/app/update-check') {
      const force = urlObj.searchParams.get('force') === '1';
      const result = await checkAppUpdate({ force });
      sendJson(res, 200, result);
      return;
    }

    // Multi-Take Reroll / Inpaint / Video Extend for a Shot
    if (req.method === 'POST' && pathname === '/api/shots/inpaint-extend') {
      const body = await readJsonBody(req);
      const ep = (body?.episodeId && state.episodes.find((e) => e.id === body.episodeId)) || getActiveEpisode();
      const shot = body?.shotId ? (ep?.shots || []).find((s) => s.id === body.shotId) : null;
      if (!ep || !shot) {
        sendJson(res, 404, { ok: false, error: '未找到目标分镜' });
        return;
      }
      if (shot.ownership === 'locked') {
        sendJson(res, 409, { ok: false, error: '该分镜已锁定定稿，请先解锁再重绘或延展' });
        return;
      }
      const mode = ['inpaint', 'extend', 'reroll'].includes(body?.mode) ? body.mode : 'reroll';
      const count = mode === 'reroll' ? Math.max(1, Math.min(4, Number(body?.count || 2))) : 1;
      const editPrompt = String(body?.editPrompt || '').trim();
      const channel = mode === 'extend' || (mode === 'reroll' && shot.mediaType === 'video') ? 'video' : 'image';

      if (!Array.isArray(ep.canvasNodes)) ep.canvasNodes = [];
      let linkedNode = ep.canvasNodes.find((n) => n.refId === shot.id);
      if (!linkedNode) {
        linkedNode = {
          id: `node_${shot.id}`,
          type: channel,
          title: `${shot.code} · ${shot.title}`,
          subtitle: shot.scene || '',
          x: 120,
          y: 120,
          refId: shot.id,
          data: {
            prompt: channel === 'video' ? shot.videoPrompt || shot.visualPrompt : shot.visualPrompt,
            model: shot.model,
            previewUrl: shot.previewUrl,
            takeHistory: shot.previewUrl
              ? [
                  {
                    id: `take_init_${Date.now().toString(36)}`,
                    label: 'Take 1',
                    previewUrl: shot.previewUrl,
                    model: shot.model || '',
                    costUsd: Number(shot.costUsd || 0),
                    createdAt: shot.updatedAt || new Date().toISOString(),
                  },
                ]
              : [],
            activeTakeIndex: 0,
          },
        };
        ep.canvasNodes.push(linkedNode);
      }
      if (!linkedNode.data) linkedNode.data = {};
      if (!Array.isArray(linkedNode.data.takeHistory)) linkedNode.data.takeHistory = [];

      const basePrompt = channel === 'video' ? shot.videoPrompt || shot.visualPrompt : shot.visualPrompt;
      const effectivePrompt =
        mode === 'inpaint'
          ? `${basePrompt}\n[Inpaint / Localized Edit]: ${editPrompt || '修复画面细节并保持主体一致'}`
          : mode === 'extend'
            ? `${basePrompt}\n[Video Extend]: ${editPrompt || '自然延续当前镜头动作与运镜节奏'}`
            : editPrompt
              ? `${basePrompt}\n${editPrompt}`
              : basePrompt;

      const mediaCfg = loadMediaProviderConfig(WORKSPACES_BASE);
      const customRegistry = loadModelRegistry(WORKSPACES_BASE);
      const generated = [];
      pushUndo();

      for (let i = 0; i < count; i += 1) {
        const tempNode = {
          ...linkedNode,
          type: channel,
          data: {
            ...linkedNode.data,
            prompt: effectivePrompt,
            mode,
            referenceImageUrl: shot.previewUrl || linkedNode.data.previewUrl || '',
            endFrameUrl: shot.endFrameUrl || '',
            generateAudio: Boolean(shot.generateAudio),
          },
        };
        const execRes = await executeMediaNode({
          node: tempNode,
          episode: ep,
          project: state.project,
          assets: state.assets || [],
          workspaceDir: activeWorkspaceDir,
          workspacesBase: WORKSPACES_BASE,
          mediaConfig: mediaCfg,
          customModelRegistry: customRegistry,
        });
        if (!execRes?.ok || !execRes?.previewUrl) {
          sendJson(res, 400, {
            ok: false,
            error: execRes?.error || '尚未配置该模态的真实模型通道，请先前往「快速接入」配置 API Key 或本机 ComfyUI',
          });
          return;
        }
        const unitCost = estimateShotCost(shot, { stage: channel === 'video' ? 'video' : 'image' });
        const take = {
          id: `take_${Date.now().toString(36)}_${i}`,
          label:
            mode === 'inpaint'
              ? `重绘 #${linkedNode.data.takeHistory.length + 1}`
              : mode === 'extend'
                ? `延展 #${linkedNode.data.takeHistory.length + 1}`
                : `Take ${linkedNode.data.takeHistory.length + 1}`,
          previewUrl: execRes.previewUrl,
          model: execRes.model || shot.model || '',
          costUsd: unitCost,
          createdAt: new Date().toISOString(),
        };
        linkedNode.data.takeHistory.push(take);
        generated.push(take);
        shot.costUsd = Number((Number(shot.costUsd || 0) + unitCost).toFixed(4));
      }

      if (generated.length > 0) {
        const latest = generated[generated.length - 1];
        linkedNode.data.activeTakeIndex = linkedNode.data.takeHistory.length - 1;
        linkedNode.data.previewUrl = latest.previewUrl;
        shot.previewUrl = latest.previewUrl;
        shot.mediaType = channel;
        shot.dirtyReason = '';
        shot.updatedAt = new Date().toISOString();
      }

      flushWorkspace();
      broadcastState('shot_takes_updated');
      sendJson(res, 200, { ok: true, mode, generated, takes: linkedNode.data.takeHistory, state });
      return;
    }

    // Select active take for a shot from A/B compare grid
    if (req.method === 'POST' && pathname === '/api/shots/select-take') {
      const body = await readJsonBody(req);
      const ep = (body?.episodeId && state.episodes.find((e) => e.id === body.episodeId)) || getActiveEpisode();
      const shot = body?.shotId ? (ep?.shots || []).find((s) => s.id === body.shotId) : null;
      const linkedNode = (ep?.canvasNodes || []).find((n) => n.refId === shot?.id);
      const takes = Array.isArray(linkedNode?.data?.takeHistory) ? linkedNode.data.takeHistory : [];
      const idx = Number(body?.takeIndex);
      if (!shot || !linkedNode || !Number.isInteger(idx) || idx < 0 || idx >= takes.length) {
        sendJson(res, 400, { ok: false, error: '无效的 Take 索引' });
        return;
      }
      pushUndo();
      const picked = takes[idx];
      linkedNode.data.activeTakeIndex = idx;
      linkedNode.data.previewUrl = picked.previewUrl;
      shot.previewUrl = picked.previewUrl;
      shot.mediaType = /\.mp4(\?|$)/i.test(picked.previewUrl) ? 'video' : 'image';
      shot.dirtyReason = '';
      shot.updatedAt = new Date().toISOString();
      flushWorkspace();
      broadcastState('shot_take_selected');
      sendJson(res, 200, { ok: true, activeTakeIndex: idx, picked, state });
      return;
    }

    // Visual Style Presets Library (1-click consistency lock)
    if (req.method === 'GET' && pathname === '/api/styles/presets') {
      sendJson(res, 200, { ok: true, presets: VISUAL_STYLE_PRESETS });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/styles/apply') {
      const body = await readJsonBody(req);
      const preset = body?.presetId ? findStylePreset(body.presetId) : null;
      const stylePrompt = String(body?.stylePrompt || preset?.stylePrompt || '').trim();
      if (!stylePrompt) {
        sendJson(res, 400, { ok: false, error: '请指定画风预设或自定义 stylePrompt' });
        return;
      }
      const applyAll = body?.applyAll !== false;
      const targets = applyAll ? state.episodes : [getActiveEpisode()].filter(Boolean);
      pushUndo();
      for (const ep of targets) {
        if (!ep.consistencyLock) {
          ep.consistencyLock = { locked: true, characterIds: [], sceneIds: [], stylePrompt: '' };
        }
        ep.consistencyLock.locked = true;
        ep.consistencyLock.stylePrompt = stylePrompt;
      }
      if (state.developmentBible) {
        state.developmentBible.visualBible = preset ? `${preset.name}：${stylePrompt}` : stylePrompt;
      }
      flushWorkspace();
      broadcastState('style_preset_applied');
      sendJson(res, 200, { ok: true, preset, stylePrompt, state });
      return;
    }

    // Real LLM Novel / Story Outline → Multi-Episode Script, Assets & Shots Splitter
    if (req.method === 'POST' && pathname === '/api/script/split-novel') {
      const body = await readJsonBody(req);
      const sourceText = String(body?.sourceText || '').trim();
      if (!sourceText) {
        sendJson(res, 400, { ok: false, error: '请先粘贴小说章节或故事大纲' });
        return;
      }
      const agentCfg = loadAgentConfig(WORKSPACES_BASE);
      const splitRes = await splitNovelWithLlm({
        sourceText,
        episodeCount: body?.episodeCount || 3,
        shotsPerEpisode: body?.shotsPerEpisode || 5,
        stylePresetId: body?.stylePresetId || '',
        agentConfig: agentCfg,
      });

      pushUndo();
      const nowIso = new Date().toISOString();
      const addedAssets = [];
      for (const rawAsset of splitRes.assets || []) {
        const name = String(rawAsset?.name || '').trim();
        if (!name || state.assets.some((a) => a.name === name)) continue;
        const asset = {
          id: `asset_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
          kind: rawAsset.kind || 'character',
          name,
          role: rawAsset.role || '',
          summary: rawAsset.summary || '',
          visualAnchor: rawAsset.visualAnchor || '',
          turnaroundSpec: '正/侧/背三视图基准',
          outfits: ['默认主装'],
          consistencySeed: `SEED-${Math.floor(10000 + Math.random() * 89999)}`,
          voiceProfile: rawAsset.voiceProfile || '',
          ownership: 'agent_draft',
          previewUrl: '',
        };
        state.assets.push(asset);
        addedAssets.push(asset);
      }

      const stylePrompt = splitRes.stylePreset?.stylePrompt || '';
      const createdEpisodes = [];
      const baseNum = body?.replaceExisting ? 0 : state.episodes.length;
      if (body?.replaceExisting) state.episodes = [];

      for (let i = 0; i < splitRes.episodes.length; i += 1) {
        const epSrc = splitRes.episodes[i];
        const num = baseNum + i + 1;
        const epCode = `EP${String(num).padStart(2, '0')}`;
        const epId = `ep_${Date.now().toString(36)}_${num}`;
        const shots = (Array.isArray(epSrc.shots) ? epSrc.shots : []).map((s, j) => ({
          id: `shot_${epId}_${j + 1}`,
          code: `S${String(num).padStart(2, '0')}·${String(j + 1).padStart(2, '0')}`,
          scene: s.scene || `${epCode} 场 ${j + 1}`,
          title: s.title || `镜头 ${j + 1}`,
          durationSec: Math.max(2, Math.min(15, Number(s.durationSec || 4))),
          transition: 'cut',
          framing: s.framing || '中景',
          cameraMove: s.cameraMove || '缓推',
          speaker: s.speaker || '',
          dialogue: s.dialogue || '',
          visualPrompt: s.visualPrompt || s.title || '',
          videoPrompt: s.videoPrompt || s.visualPrompt || '',
          audioNote: s.dialogue ? `${s.speaker || '角色'}对白` : '环境音效',
          model: 'doubao-seedance-2-0-pro',
          castIds: [],
          ownership: 'agent_draft',
          previewUrl: '',
          mediaType: 'image',
          updatedAt: nowIso,
          notes: '',
          lipSync: Boolean(s.lipSync || s.dialogue),
          generateAudio: Boolean(s.dialogue),
        }));

        const ep = {
          id: epId,
          code: epCode,
          title: epSrc.title || `第 ${num} 集`,
          arc: '',
          productionTier: num === 1 ? 'S' : 'A',
          reviewStatus: 'draft',
          estimatedCostUsd: 0,
          primaryLocation: shots[0]?.scene || '',
          logline: epSrc.logline || '',
          subtitleStyle: 'cinema',
          colorGrade: '',
          scriptMd: epSrc.scriptMd || `# ${epCode} ${epSrc.title || ''}`,
          breakdown: [],
          shots,
          canvasNodes: [],
          canvasEdges: [],
          audioClips: [],
          consistencyLock: {
            locked: Boolean(stylePrompt),
            characterIds: state.assets.filter((a) => a.kind === 'character').map((a) => a.id),
            sceneIds: state.assets.filter((a) => a.kind === 'scene').map((a) => a.id),
            stylePrompt,
          },
          updatedAt: nowIso,
        };
        state.episodes.push(ep);
        createdEpisodes.push(ep);
      }

      if (createdEpisodes[0]) {
        state.project.activeEpisodeId = createdEpisodes[0].id;
      }
      flushWorkspace();
      broadcastState('novel_split_done');
      sendJson(res, 200, {
        ok: true,
        mode: splitRes.mode,
        episodesCreated: createdEpisodes.length,
        assetsCreated: addedAssets.length,
        state,
      });
      return;
    }

    // Global Background Batch Job Queue APIs
    if (req.method === 'GET' && pathname === '/api/jobs') {
      sendJson(res, 200, { ok: true, jobs: batchJobQueue.list() });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/jobs/batch-shots') {
      const body = await readJsonBody(req);
      const ep = (body?.episodeId && state.episodes.find((e) => e.id === body.episodeId)) || getActiveEpisode();
      const kind = body?.kind === 'video' ? 'video' : 'image';
      const reqIds = Array.isArray(body?.shotIds) && body.shotIds.length > 0 ? new Set(body.shotIds) : null;
      const targetShots = (ep?.shots || []).filter((s) => s.ownership !== 'locked' && (!reqIds || reqIds.has(s.id)));
      if (!ep || targetShots.length === 0) {
        sendJson(res, 400, { ok: false, error: '没有可执行的未锁定分镜' });
        return;
      }

      const job = batchJobQueue.enqueue({
        title: `${ep.code} · 批量${kind === 'video' ? '转视频' : '出关键帧'} (${targetShots.length} 镜)`,
        kind: kind === 'video' ? 'batch_video' : 'batch_image',
        episodeId: ep.id,
        items: targetShots.map((s) => ({ id: s.id, shotId: s.id, label: `${s.code} ${s.title}` })),
        runner: async (item) => {
          const shot = ep.shots.find((s) => s.id === item.shotId);
          if (!shot) throw new Error('分镜不存在');
          const mediaCfg = loadMediaProviderConfig(WORKSPACES_BASE);
          const customRegistry = loadModelRegistry(WORKSPACES_BASE);
          const tempNode = {
            id: `batch_${shot.id}`,
            type: kind,
            refId: shot.id,
            title: shot.title,
            data: {
              prompt: kind === 'video' ? shot.videoPrompt || shot.visualPrompt : shot.visualPrompt,
              model: shot.model,
              referenceImageUrl: kind === 'video' ? shot.previewUrl : '',
              endFrameUrl: shot.endFrameUrl || '',
              generateAudio: Boolean(shot.generateAudio),
              durationSec: shot.durationSec,
            },
          };
          const execRes = await executeMediaNode({
            node: tempNode,
            episode: ep,
            project: state.project,
            assets: state.assets || [],
            workspaceDir: activeWorkspaceDir,
            workspacesBase: WORKSPACES_BASE,
            mediaConfig: mediaCfg,
            customModelRegistry: customRegistry,
          });
          if (!execRes?.ok || !execRes?.previewUrl) {
            throw new Error(execRes?.error || '模型通道未配置或生成失败');
          }
          shot.previewUrl = execRes.previewUrl;
          shot.mediaType = kind;
          shot.dirtyReason = '';
          shot.costUsd = Number((Number(shot.costUsd || 0) + estimateShotCost(shot, { stage: kind })).toFixed(4));
          shot.updatedAt = new Date().toISOString();
          flushWorkspace();
          return { previewUrl: execRes.previewUrl };
        },
      });
      sendJson(res, 200, { ok: true, job, jobs: batchJobQueue.list() });
      return;
    }

    const jobRetryMatch = pathname.match(/^\/api\/jobs\/([^/]+)\/retry$/);
    if (jobRetryMatch && req.method === 'POST') {
      const body = await readJsonBody(req).catch(() => ({}));
      const job = batchJobQueue.retryFailed(jobRetryMatch[1], body?.itemId || null);
      if (!job) {
        sendJson(res, 404, { ok: false, error: '任务不存在' });
        return;
      }
      sendJson(res, 200, { ok: true, job, jobs: batchJobQueue.list() });
      return;
    }

    const jobCancelMatch = pathname.match(/^\/api\/jobs\/([^/]+)\/cancel$/);
    if (jobCancelMatch && req.method === 'POST') {
      const job = batchJobQueue.cancel(jobCancelMatch[1]);
      if (!job) {
        sendJson(res, 404, { ok: false, error: '任务不存在' });
        return;
      }
      sendJson(res, 200, { ok: true, job, jobs: batchJobQueue.list() });
      return;
    }

    // Full-Episode Character-Bound Batch TTS + Auto Duration Sync
    if (req.method === 'POST' && pathname === '/api/media/batch-tts') {
      const body = await readJsonBody(req);
      const ep = (body?.episodeId && state.episodes.find((e) => e.id === body.episodeId)) || getActiveEpisode();
      const dialogueShots = (ep?.shots || []).filter((s) => String(s.dialogue || '').trim().length > 0);
      if (!ep || dialogueShots.length === 0) {
        sendJson(res, 400, { ok: false, error: '本集没有包含台词的分镜' });
        return;
      }
      const mediaCfg = loadMediaProviderConfig(WORKSPACES_BASE);
      const audioCfg = mediaCfg.audio || {};
      if (!audioCfg.provider || audioCfg.provider === 'unconfigured') {
        sendJson(res, 400, { ok: false, error: '尚未配置配音 TTS 通道，请先前往「快速接入」配置 MiniMax / OpenAI TTS 或本机 CosyVoice' });
        return;
      }

      const job = batchJobQueue.enqueue({
        title: `${ep.code} · 全集角色配音 (${dialogueShots.length} 句)`,
        kind: 'batch_tts',
        episodeId: ep.id,
        items: dialogueShots.map((s) => ({ id: s.id, shotId: s.id, label: `${s.code} ${s.speaker || '对白'}` })),
        runner: async (item) => {
          const shot = ep.shots.find((s) => s.id === item.shotId);
          if (!shot) throw new Error('分镜不存在');
          const binding = resolveCharacterVoiceBinding(shot, state.assets || []);
          const ttsRes = await synthesizeCharacterDialogue({
            text: shot.dialogue,
            voiceId: binding.voiceId || audioCfg.voice,
            providerConfig: audioCfg,
            workspaceDir: activeWorkspaceDir,
            filePrefix: `tts_${shot.code}`,
          });
          if (!Array.isArray(ep.audioClips)) ep.audioClips = [];
          ep.audioClips = ep.audioClips.filter((c) => !(c.track === 'dialogue' && c.shotId === shot.id));
          ep.audioClips.push({
            id: `aud_${Date.now().toString(36)}_${shot.id.slice(-4)}`,
            track: 'dialogue',
            title: `${shot.code} · ${binding.assetName || shot.speaker || '对白'}`,
            shotId: shot.id,
            startSec: 0,
            durationSec: ttsRes.durationSec,
            volume: 0.95,
            muted: false,
            voiceOrSource: `${ttsRes.provider}:${ttsRes.voiceId}`,
            text: shot.dialogue,
            fileUrl: ttsRes.previewUrl,
          });
          shot.dialogueAudioUrl = ttsRes.previewUrl;
          // Auto-align shot duration upward if spoken dialogue exceeds current shot duration
          if (ttsRes.durationSec > Number(shot.durationSec || 0)) {
            shot.durationSec = Math.min(15, Math.ceil(ttsRes.durationSec + 0.5));
          }
          shot.costUsd = Number((Number(shot.costUsd || 0) + Number(ttsRes.costUsd || 0)).toFixed(4));
          flushWorkspace();
          return { previewUrl: ttsRes.previewUrl };
        },
      });
      sendJson(res, 200, { ok: true, job, jobs: batchJobQueue.list() });
      return;
    }

    // Skills & Memory & Providers
    if (req.method === 'POST' && pathname === '/api/skills') {
      const body = await readJsonBody(req);
      pushUndo();
      const id = (body.id || body.name || `skill_${Date.now()}`).toLowerCase().replace(/[^a-z0-9_-]+/g, '-');
      if (!state.skills.some((s) => s.id === id)) {
        state.skills.push({
          id,
          name: body.name || '自定义导演技能',
          scope: body.scope || 'global',
          enabled: true,
          description: body.description || '个人偏好规则',
          content: body.content || `# Skill: ${body.name || '自定义'}\n\n- 写下你的专属分镜与创作规范。`,
        });
      }
      flushWorkspace();
      broadcastState('skill_created');
      sendJson(res, 200, state);
      return;
    }

    const skillMatch = pathname.match(/^\/api\/skills\/([^/]+)$/);
    if (skillMatch && req.method === 'PATCH') {
      const body = await readJsonBody(req);
      const item = state.skills.find((s) => s.id === skillMatch[1]);
      if (item) {
        pushUndo();
        Object.assign(item, body);
        flushWorkspace();
        broadcastState('skill_updated');
      }
      sendJson(res, 200, state);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/memory') {
      const { memoryMd } = await readJsonBody(req);
      pushUndo();
      state.memoryMd = memoryMd;
      flushWorkspace();
      broadcastState('memory_updated');
      sendJson(res, 200, state);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/providers') {
      const patch = await readJsonBody(req);
      Object.assign(state.providers, patch);
      flushWorkspace();
      broadcastState('providers_updated');
      sendJson(res, 200, state);
      return;
    }

    // Open Plugins & Custom OpenAPI Adapters
    if (req.method === 'GET' && pathname === '/api/plugins') {
      sendJson(res, 200, state.plugins || []);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/plugins') {
      const body = await readJsonBody(req);
      pushUndo();
      if (!state.plugins) state.plugins = [];
      state.plugins.push({
        id: `plug_${Date.now().toString(36)}`,
        name: body.name || '自定义 OpenAPI 适配器',
        kind: body.kind || 'openapi_video',
        method: body.method || 'POST',
        endpoint: body.endpoint || 'https://api.example.com/v1/generate',
        authHeader: body.authHeader || '',
        enabled: true,
        description: body.description || '用户接入的开放能力端点',
      });
      flushWorkspace();
      broadcastState('plugin_created');
      sendJson(res, 200, state);
      return;
    }

    const plugDelMatch = pathname.match(/^\/api\/plugins\/([^/]+)$/);
    if (plugDelMatch && req.method === 'DELETE') {
      pushUndo();
      state.plugins = (state.plugins || []).filter((p) => p.id !== plugDelMatch[1]);
      flushWorkspace();
      broadcastState('plugin_deleted');
      sendJson(res, 200, state);
      return;
    }

    const plugInvokeMatch = pathname.match(/^\/api\/plugins\/([^/]+)\/invoke$/);
    if (plugInvokeMatch && req.method === 'POST') {
      const plug = (state.plugins || []).find((p) => p.id === plugInvokeMatch[1]);
      if (!plug) {
        sendJson(res, 404, { error: 'Plugin not found' });
        return;
      }
      const body = await readJsonBody(req);
      const pluginResult = await invokeCustomPlugin({
        plugin: plug,
        payload: body?.payload !== undefined ? body.payload : body,
        workspaceDir: activeWorkspaceDir,
      });
      const ep = getActiveEpisode();
      pushUndo();
      const nowIso = new Date().toISOString();
      const nodeId = `node_plug_${Date.now().toString(36)}`;
      const mediaPreview = pluginResult.previewUrl || null;
      const nodeType =
        pluginResult.mediaType === 'image'
          ? 'image'
          : pluginResult.mediaType === 'video'
            ? 'video'
            : pluginResult.mediaType === 'audio'
              ? 'audio'
              : 'custom_task';
      if (!ep.canvasNodes) ep.canvasNodes = [];
      ep.canvasNodes.push({
        id: nodeId,
        type: nodeType,
        title: plug.name,
        subtitle: pluginResult.ok
          ? `${plug.method || 'POST'} ${pluginResult.status} · ${pluginResult.latencyMs}ms`
          : `调用失败 · ${pluginResult.error || 'HTTP Error'}`,
        x: 710,
        y: 60 + ep.canvasNodes.length * 45,
        ownership: 'external_import',
        status: pluginResult.ok ? 'done' : 'idle',
        data: {
          model: plug.name,
          previewUrl: mediaPreview || undefined,
          fileUrl: pluginResult.mediaType === 'audio' ? mediaPreview || undefined : undefined,
          activeTakeIndex: 0,
          takeHistory: mediaPreview
            ? [
                {
                  id: `take_plug_${Date.now().toString(36)}`,
                  label: `Plugin · ${plug.name}`,
                  previewUrl: mediaPreview,
                  model: plug.endpoint,
                  costUsd: 0,
                  createdAt: nowIso,
                },
              ]
            : [],
        },
      });
      if (!Array.isArray(state.jobs)) state.jobs = [];
      state.jobs.unshift({
        id: `job_plug_${Date.now().toString(36)}`,
        title: `调用插件 · ${plug.name}`,
        kind: 'custom',
        origin: 'manual',
        shotId: null,
        nodeId,
        model: plug.endpoint,
        status: pluginResult.ok ? 'done' : 'failed',
        progress: pluginResult.ok ? 100 : 0,
        costUsd: 0,
        detail: pluginResult.ok
          ? `真实调用完成 (HTTP ${pluginResult.status} · ${pluginResult.latencyMs}ms${mediaPreview ? ` · 已落盘 ${mediaPreview}` : ''})`
          : pluginResult.error || '插件调用失败',
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      bumpRevision();
      flushWorkspace();
      broadcastState('plugin_invoked', { actor: 'human', touchedNodeIds: [nodeId], revision: state.revision });
      sendJson(res, 200, { ok: pluginResult.ok, result: pluginResult, error: pluginResult.error, state });
      return;
    }

    // Jobs (with Per-Shot Reroll Circuit Breaker guard unless explicitly overridden)
    if (req.method === 'POST' && pathname === '/api/jobs') {
      const body = await readJsonBody(req);
      if (body?.shotId && !body?.overrideCircuitBreaker && ['image', 'video', 'render', 'v2v'].includes(String(body?.kind || ''))) {
        const ep = getActiveEpisode();
        const shot = (ep?.shots || []).find((s) => s.id === body.shotId);
        if (shot) {
          const breaker = checkShotCircuitBreaker(shot, ep, {
            maxRerollsPerShot: state.providers?.maxRerollsPerShot ?? 5,
            maxCostPerShotUsd: state.providers?.maxCostPerShotUsd ?? 3.0,
          });
          if (breaker.tripped) {
            sendJson(res, 429, {
              ok: false,
              circuitBreakerTripped: true,
              breaker,
              error: breaker.reason,
            });
            return;
          }
        }
      }
      const job = enqueueJob(body);
      sendJson(res, 200, { job, state });
      return;
    }

    const jobActionMatch = pathname.match(/^\/api\/jobs\/([^/]+)\/action$/);
    if (jobActionMatch && req.method === 'POST') {
      const jobId = jobActionMatch[1];
      const { action, model } = await readJsonBody(req);
      const actRes = performJobAction({ jobId, action, model });
      if (!actRes.ok && actRes.code === 'NOT_FOUND') {
        sendJson(res, 404, { error: actRes.error });
        return;
      }
      sendJson(res, 200, state);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/agent/chat/abort') {
      let body = {};
      try {
        body = await readJsonBody(req);
      } catch {
        body = {};
      }
      const targetId = String(body?.turnId || latestStreamTurnId || '').trim();
      const controller = targetId ? activeStreamTurns.get(targetId) : null;
      if (controller && !controller.signal.aborted) {
        controller.abort(new Error('Aborted by user'));
        sendJson(res, 200, { ok: true, aborted: true, turnId: targetId });
        return;
      }
      sendJson(res, 200, { ok: true, aborted: false, turnId: targetId || null });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/agent/chat/stream') {
      const { prompt, selectedNodeIds, localAgentId } = await readJsonBody(req);
      if (!prompt || !String(prompt).trim()) {
        sendJson(res, 400, { error: 'Prompt is required' });
        return;
      }

      const rawPrompt = String(prompt).trim();
      const agentConfig = loadAgentConfig(WORKSPACES_BASE);
      const localOnly = isAgentLocalOnly(agentConfig);
      const targetCliAgent = resolveLocalCliChatTarget(localAgentId, localOnly);
      const turnId = 'turn_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
      const turnAbort = new AbortController();
      activeStreamTurns.set(turnId, turnAbort);
      latestStreamTurnId = turnId;

      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
        ...getCorsHeadersForRes(res),
      });

      let closed = false;
      req.on('close', () => {
        closed = true;
        if (!res.writableEnded && !turnAbort.signal.aborted) {
          turnAbort.abort(new Error('Client disconnected'));
        }
      });
      const sendSse = (eventName, payload) => {
        if (closed || res.writableEnded) return;
        try {
          res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
        } catch {
          closed = true;
        }
      };
      const sendProgress = (evt) => sendSse('progress', { turnId, ...evt });

      sendSse('progress', {
        id: 'turn_start',
        type: 'turn_start',
        phase: 'turn_start',
        turnId,
        round: 0,
        summary: '导演会话已启动…',
        status: 'running',
      });

      const now = new Date().toISOString();
      const priorHistory = (state.messages || []).slice(-12);
      state.messages.push({
        id: `msg_${Math.random().toString(36).slice(2, 10)}`,
        role: 'user',
        content: rawPrompt,
        traces: [],
        createdAt: now,
      });
      flushWorkspace();
      broadcastState('agent_user_msg', { actor: 'human', revision: state.revision });

      try {
        let turnResult;
        if (targetCliAgent) {
          turnResult = await runLocalCliDirectorChat({
            targetAgent: targetCliAgent,
            rawPrompt,
            selectedNodeIds: selectedNodeIds || [],
            priorHistory,
            onProgress: sendProgress,
            signal: turnAbort.signal,
            allowAutoFallback: !localAgentId || localAgentId === 'auto',
          });
        } else if (localOnly) {
          turnResult = await runLocalSmartAgent({
            rawPrompt,
            selectedNodeIds: selectedNodeIds || [],
            onProgress: sendProgress,
          });
        } else {
          turnResult = await runDirectorAgentTurn({
            prompt: rawPrompt,
            selectedNodeIds: selectedNodeIds || [],
            history: priorHistory,
            config: agentConfig,
            state,
            getActiveEpisode,
            commandCtx: buildCommandContext('agent'),
            onProgress: sendProgress,
            signal: turnAbort.signal,
            suspendOnApproval: true,
            helpers: {
              pushUndo,
              flushWorkspace,
              broadcastState,
              autoLayout: autoLayoutEpisodeCanvas,
              createEpisodes: (targetCount) => {
                state.episodes = generateBatchEpisodes(state.episodes, targetCount, state.project.title, {
                  demoMode: Boolean(state.project?.isDemoTemplate),
                });
                if (state.bible) state.bible.episodePlanCount = state.episodes.length;
              },
              enqueueJob,
            },
            fallbackLocalHandler: async (p, sel, opts) =>
              runLocalSmartAgent({
                rawPrompt: p,
                selectedNodeIds: sel || selectedNodeIds || [],
                onProgress: opts?.onProgress || sendProgress,
              }),
          });
        }

        if (turnResult?.aborted || turnAbort.signal.aborted) {
          sendSse('done', {
            state,
            turnId,
            visionCount: Number(turnResult?.visionCount || 0),
            providerUsed: turnResult?.providerUsed || (localOnly ? 'local' : agentConfig.provider),
            modelUsed: turnResult?.modelUsed || (localOnly ? 'Auteur Local Smart Director' : agentConfig.model),
            traces: turnResult?.traces || [],
            audit: turnResult?.audit || null,
            aborted: true,
          });
        } else {
          state.messages.push({
            id: `msg_${Math.random().toString(36).slice(2, 10)}`,
            role: 'assistant',
            content: turnResult.reply || '已完成当前导演编排。',
            ...(turnResult.reasoning ? { reasoning: turnResult.reasoning } : {}),
            ...(typeof turnResult.audit?.score === 'number' ? { auditScore: turnResult.audit.score } : {}),
            traces: turnResult.traces || [],
            createdAt: new Date().toISOString(),
          });
          flushWorkspace();
          broadcastState(turnResult.usedLocalCli ? 'agent_chat' : 'agent_reply', {
            actor: 'agent',
            revision: state.revision,
          });

          sendSse('done', {
            state,
            turnId,
            visionCount: Number(turnResult.visionCount || 0),
            providerUsed: turnResult.providerUsed || (localOnly ? 'local' : agentConfig.provider),
            modelUsed: turnResult.modelUsed || (localOnly ? 'Auteur Local Smart Director' : agentConfig.model),
            traces: turnResult.traces || [],
            audit: turnResult.audit || null,
            aborted: false,
          });
        }
      } catch (streamErr) {
        const errMsg = streamErr?.message || String(streamErr);
        sendProgress({
          id: 'stream_error',
          type: 'error',
          phase: 'error',
          round: 0,
          visionCount: 0,
          summary: `流式执行异常：${errMsg.slice(0, 140)}`,
          status: 'error',
        });
        state.messages.push({
          id: `msg_${Math.random().toString(36).slice(2, 10)}`,
          role: 'assistant',
          content: `**导演流式编排中断**：${errMsg}`,
          traces: [{ tool: 'agent_stream', summary: errMsg.slice(0, 140), status: 'error' }],
          createdAt: new Date().toISOString(),
        });
        flushWorkspace();
        broadcastState(targetCliAgent ? 'agent_chat' : 'agent_reply', {
          actor: 'agent',
          revision: state.revision,
        });
        sendSse('done', {
          state,
          turnId,
          visionCount: 0,
          providerUsed: targetCliAgent ? `local-cli:${targetCliAgent.id}` : localOnly ? 'local' : agentConfig.provider,
          modelUsed: targetCliAgent ? `${targetCliAgent.name} (本地 Agent · $0)` : localOnly ? 'Auteur Local Smart Director' : agentConfig.model,
          audit: null,
          aborted: Boolean(turnAbort.signal.aborted),
          error: errMsg,
        });
      } finally {
        activeStreamTurns.delete(turnId);
        if (latestStreamTurnId === turnId) {
          latestStreamTurnId = null;
        }
        if (!res.writableEnded) res.end();
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/agent/chat') {
      const { prompt, selectedNodeIds, localAgentId } = await readJsonBody(req);
      if (!prompt || !String(prompt).trim()) {
        sendJson(res, 400, { error: 'Prompt is required' });
        return;
      }
      const rawPrompt = String(prompt).trim();
      const agentConfig = loadAgentConfig(WORKSPACES_BASE);
      const localOnly = isAgentLocalOnly(agentConfig);
      const targetCliAgent = resolveLocalCliChatTarget(localAgentId, localOnly);

      const now = new Date().toISOString();
      const priorHistory = (state.messages || []).slice(-12);
      state.messages.push({
        id: `msg_${Math.random().toString(36).slice(2, 10)}`,
        role: 'user',
        content: rawPrompt,
        traces: [],
        createdAt: now,
      });
      flushWorkspace();
      broadcastState('agent_user_msg', { actor: 'human', revision: state.revision });

      let turnResult;
      if (targetCliAgent) {
        turnResult = await runLocalCliDirectorChat({
          targetAgent: targetCliAgent,
          rawPrompt,
          selectedNodeIds: selectedNodeIds || [],
          priorHistory,
          allowAutoFallback: !localAgentId || localAgentId === 'auto',
        });
      } else if (localOnly) {
        turnResult = await runLocalSmartAgent({
          rawPrompt,
          selectedNodeIds: selectedNodeIds || [],
        });
      } else {
        // Real BYOA Multi-Step Tool-Calling LLM Loop (routed through Unified Control Plane)
        turnResult = await runDirectorAgentTurn({
          prompt: rawPrompt,
          selectedNodeIds: selectedNodeIds || [],
          history: priorHistory,
          config: agentConfig,
          state,
          getActiveEpisode,
          commandCtx: buildCommandContext('agent'),
          suspendOnApproval: false,
          helpers: {
            pushUndo,
            flushWorkspace,
            broadcastState,
            autoLayout: autoLayoutEpisodeCanvas,
            createEpisodes: (targetCount) => {
              state.episodes = generateBatchEpisodes(state.episodes, targetCount, state.project.title, {
                demoMode: Boolean(state.project?.isDemoTemplate),
              });
              if (state.bible) state.bible.episodePlanCount = state.episodes.length;
            },
            enqueueJob,
          },
          fallbackLocalHandler: async (p, sel) =>
            runLocalSmartAgent({
              rawPrompt: p,
              selectedNodeIds: sel || selectedNodeIds || [],
            }),
        });
      }

      state.messages.push({
        id: `msg_${Math.random().toString(36).slice(2, 10)}`,
        role: 'assistant',
        content: turnResult.reply,
        ...(turnResult.reasoning ? { reasoning: turnResult.reasoning } : {}),
        ...(typeof turnResult.audit?.score === 'number' ? { auditScore: turnResult.audit.score } : {}),
        traces: turnResult.traces || [],
        createdAt: new Date().toISOString(),
      });
      flushWorkspace();
      broadcastState(turnResult.usedLocalCli ? 'agent_chat' : 'agent_reply', {
        actor: 'agent',
        revision: state.revision,
      });
      sendJson(res, 200, state);
      return;
    }

    if (req.method === 'GET' && pathname === '/api/exports/history') {
      if (!activeWorkspaceDir) {
        sendJson(res, 200, { ok: true, exports: [], exportsDir: '' });
        return;
      }
      const exportsDir = path.join(activeWorkspaceDir, 'exports');
      const exportsList = listProjectExports(activeWorkspaceDir);
      sendJson(res, 200, { ok: true, exports: exportsList, exportsDir });
      return;
    }

    const exportDelMatch = pathname.match(/^\/api\/exports\/history\/([^/]+)$/);
    if (exportDelMatch && req.method === 'DELETE') {
      const exportId = decodeURIComponent(exportDelMatch[1]);
      const removeFile = urlObj.searchParams.get('removeFile') !== 'false';
      const delRes = deleteProjectExport(activeWorkspaceDir, exportId, removeFile);
      sendJson(res, delRes.ok ? 200 : 404, delRes);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/exports/reveal') {
      const { filePath } = await readJsonBody(req);
      const revealRes = revealInOsExplorer(
        filePath || path.join(activeWorkspaceDir, 'exports'),
        activeWorkspaceDir
      );
      sendJson(res, revealRes.ok ? 200 : 400, revealRes);
      return;
    }

    // Sprint D: Upload or clear project `.cube` 3D Show LUT
    if (req.method === 'POST' && pathname === '/api/project/lut') {
      const body = await readJsonBody(req);
      if (body?.clear) {
        state.project.showLutName = '';
        state.project.showLutPath = '';
        state.project.showLutTitle = '';
        state.project.showLutSize = 0;
        bumpRevision();
        flushWorkspace();
        broadcastState('project_lut_cleared', { actor: 'human', revision: state.revision });
        sendJson(res, 200, { ok: true, cleared: true, state });
        return;
      }
      const rawContent = String(body?.content || '');
      const parsed = parseCubeLut(rawContent);
      if (!parsed.ok) {
        sendJson(res, 400, { ok: false, error: parsed.error || '无效的 .cube 3D LUT 文件' });
        return;
      }
      const rawName = path.basename(String(body?.fileName || 'show_lut.cube')).replace(/[^a-zA-Z0-9._-]/g, '_');
      const safeFileName = /\.cube$/i.test(rawName) ? rawName : `${rawName}.cube`;
      const lutDir = path.join(activeWorkspaceDir, 'media', 'luts');
      fs.mkdirSync(lutDir, { recursive: true });
      const lutDiskPath = path.join(lutDir, safeFileName);
      fs.writeFileSync(lutDiskPath, rawContent, 'utf8');

      state.project.showLutName = safeFileName;
      state.project.showLutPath = lutDiskPath;
      state.project.showLutTitle = parsed.title || safeFileName;
      state.project.showLutSize = parsed.size;
      bumpRevision();
      flushWorkspace();
      broadcastState('project_lut_updated', { actor: 'human', revision: state.revision });
      sendJson(res, 200, {
        ok: true,
        lut: {
          fileName: safeFileName,
          title: parsed.title,
          size: parsed.size,
          path: lutDiskPath,
        },
        state,
      });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/export') {
      const { format, burnSubtitles, useShowLut, watermarkText } = await readJsonBody(req);
      const ep = getActiveEpisode();
      const fmt = String(format || 'jianying').toLowerCase();
      const result = await performExportDeliverable({
        format: fmt,
        episode: ep,
        project: state.project,
        workspaceDir: activeWorkspaceDir,
        burnSubtitles: Boolean(burnSubtitles),
        useShowLut: useShowLut !== false,
        watermarkText: String(watermarkText || '').trim(),
      });

      if (result.ok !== false && (result.path || result.downloadUrl)) {
        if (!Array.isArray(state.jobs)) state.jobs = [];
        const nowIso = new Date().toISOString();
        state.jobs.unshift({
          id: `job_exp_${Date.now().toString(36)}`,
          title: `导出 ${fmt.toUpperCase()} (${ep.code})`,
          kind: 'export',
          origin: 'manual',
          shotId: null,
          nodeId: null,
          model: 'Auteur Local Delivery Engine',
          status: 'done',
          progress: 100,
          costUsd: 0,
          detail: result.note || result.downloadUrl || `已写入 ${result.path}`,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
        bumpRevision();
        flushWorkspace();
        broadcastState('export_done', { actor: 'human', revision: state.revision });
      }
      sendJson(res, 200, { result, state });
      return;
    }

    // Standard MCP 2025-03-26 Streamable HTTP Endpoint & Manifest
    if (req.method === 'GET' && pathname === '/api/mcp/manifest') {
      sendJson(res, 200, buildMcpManifest(PORT, PROJECT_ROOT, { authToken: studioAuth.token }));
      return;
    }

    if (req.method === 'POST' && (pathname === '/mcp' || pathname === '/api/mcp/rpc')) {
      let body;
      try {
        body = await readJsonBody(req);
      } catch (parseErr) {
        sendJson(res, 400, {
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: `Parse error: ${parseErr?.message || 'invalid JSON'}` },
        });
        return;
      }
      const headerActor = String(req.headers['x-auteur-actor'] || '').toLowerCase();
      const actor = headerActor === 'cli' ? 'cli' : 'mcp';
      const rpcRes = await handleMcpHttpRequest(body, buildCommandContext(actor));
      if (rpcRes === null) {
        res.writeHead(202, getCorsHeadersForRes(res));
        res.end();
        return;
      }
      sendJson(res, 200, rpcRes);
      return;
    }

    sendJson(res, 404, { error: `Unknown route: ${req.method} ${pathname}` });
  } catch (err) {
    const status = Number(err?.statusCode) || 500;
    sendJson(res, status, { error: err?.message || 'Internal error' });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[Auteur 2.0 Open Studio Core] listening on http://127.0.0.1:${PORT}`);
  console.log(`[Auteur Workspaces Base]      ${WORKSPACES_BASE}`);
  console.log(
    `[OpenStudio Auth Guard]       enabled (${studioAuth.source === 'env' ? 'env token' : studioAuth.tokenFile})`
  );
});

let isShuttingDown = false;
function gracefulShutdown() {
  if (isShuttingDown) return;
  isShuttingDown = true;
  try {
    storage.close();
  } catch {
    // ignore storage close error
  }
  try {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1000).unref();
  } catch {
    process.exit(0);
  }
}

process.on('SIGINT', gracefulShutdown);
process.on('SIGTERM', gracefulShutdown);
process.on('exit', () => {
  try {
    storage.close();
  } catch {
    // ignore
  }
});
