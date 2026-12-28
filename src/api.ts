import type {
  AdaptationAnalysis,
  AgentConnector,
  AssetCard,
  AudioClip,
  CanvasEdge,
  CanvasNode,
  ConsistencyLock,
  DevelopmentBible,
  DirectorMode,
  ExportRecord,
  GlobalAssetItem,
  HubCatalog,
  LedgerSummary,
  McpManifest,
  ModelCapability,
  ModelRegistryState,
  PluginAdapter,
  ProjectSummary,
  ProviderConfig,
  Shot,
  SkillDoc,
  StorageStatusSummary,
  StripboardRow,
  WorkspaceState,
} from './types';
import type { LocalCliAgentInfo } from './components/DirectorAgentPanel';

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
  }
}

export const isTauriRuntime = () =>
  typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__);

export interface AgentStreamEvent {
  type:
    | 'vision'
    | 'thinking'
    | 'reasoning_delta'
    | 'tool_start'
    | 'tool_done'
    | 'approval_required'
    | 'approval_resumed'
    | 'audit'
    | 'delta'
    | 'done'
    | 'aborted'
    | 'error'
    | string;
  id?: string;
  phase?: string;
  round?: number;
  tool?: string;
  summary?: string;
  status?: 'running' | 'ok' | 'skipped_locked' | 'waiting_approval' | 'error' | string;
  visionCount?: number;
  delta?: string;
  reasoningDelta?: string;
  argsPreview?: string;
  durationMs?: number;
  approvalId?: string;
  decision?: string;
  turnId?: string;
  audit?: {
    ok: boolean;
    score: number;
    errorCount: number;
    warningCount: number;
  };
  message?: string;
  error?: string;
  providerUsed?: string;
  modelUsed?: string;
  state?: WorkspaceState;
}

function isWorkspaceStateLike(value: unknown): value is WorkspaceState {
  if (!value || typeof value !== 'object') return false;
  const obj = value as Record<string, unknown>;
  return Boolean(obj.project && Array.isArray(obj.episodes));
}

function parseSseBlock(block: string): { event: string; data: string } | null {
  const lines = block.split('\n');
  let eventName = 'message';
  const dataLines: string[] = [];
  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (!line || line.startsWith(':')) continue;
    if (line.startsWith('event:')) {
      eventName = line.slice(6).trim() || 'message';
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trimStart());
    }
  }
  if (dataLines.length === 0) return null;
  return { event: eventName, data: dataLines.join('\n') };
}

let cachedAuthToken: string | null = null;
let authBootstrapPromise: Promise<string | null> | null = null;

async function ensureStudioAuth(forceRefresh = false): Promise<string | null> {
  if (!forceRefresh && cachedAuthToken) return cachedAuthToken;
  if (!forceRefresh && authBootstrapPromise) return authBootstrapPromise;

  const task: Promise<string | null> = (async () => {
    try {
      const res = await fetch('/api/auth/bootstrap', {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!res.ok) return null;
      const data = (await res.json().catch(() => null)) as { ok?: boolean; token?: string } | null;
      const tok = typeof data?.token === 'string' && data.token.trim() ? data.token.trim() : null;
      cachedAuthToken = tok;
      return tok;
    } catch {
      return null;
    }
  })().finally(() => {
    if (authBootstrapPromise === task) {
      authBootstrapPromise = null;
    }
  });

  authBootstrapPromise = task;
  return task;
}

async function authFetch(url: string, options: RequestInit = {}, allowRetry = true): Promise<Response> {
  const token = await ensureStudioAuth(false);
  const headers = new Headers(options.headers || {});
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  const res = await fetch(url, {
    credentials: 'same-origin',
    ...options,
    headers,
  });
  if (res.status === 401 && allowRetry) {
    const refreshed = await ensureStudioAuth(true);
    if (refreshed) {
      const retryHeaders = new Headers(options.headers || {});
      retryHeaders.set('Authorization', `Bearer ${refreshed}`);
      return fetch(url, {
        credentials: 'same-origin',
        ...options,
        headers: retryHeaders,
      });
    }
  }
  return res;
}

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const headers = new Headers(options?.headers || {});
  if (!headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await authFetch(url, {
    ...options,
    headers,
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  getHubCatalog: () => request<HubCatalog>('/api/projects'),
  getModels: () => request<ModelCapability[]>('/api/models'),
  getLocalAgents: (refresh?: boolean) =>
    request<{ ok: boolean; agents: LocalCliAgentInfo[] }>(
      `/api/local-agents${refresh ? '?refresh=1' : ''}`
    ),
  syncLocalAgentMcp: (agentId: string, action: 'connect' | 'disconnect') =>
    request<{
      ok: boolean;
      agentId?: string;
      connected?: boolean;
      configPath?: string | null;
      message?: string;
      agents: LocalCliAgentInfo[];
    }>(`/api/local-agents/${encodeURIComponent(agentId)}/mcp`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    }),
  testLocalAgent: (agentId: string) =>
    request<{
      ok: boolean;
      text?: string;
      latencyMs?: number;
      usedModel?: string;
      error?: string;
    }>(`/api/local-agents/${encodeURIComponent(agentId)}/test`, {
      method: 'POST',
    }),

  createProject: (payload: {
    title: string;
    blank?: boolean;
    targetEpisodes?: number;
    templateId?: string;
    aspectRatio?: string;
    formatType?: string;
    workspaceLens?: string;
    workbenchConfig?: WorkspaceState['project']['workbenchConfig'];
    tier?: string;
    genre?: string;
    logline?: string;
    importedText?: string;
  }) =>
    request<{ projectId: string; state: WorkspaceState; projects: HubCatalog['projects'] }>(
      '/api/projects',
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  openProject: (projectId: string) =>
    request<{ activeProjectId: string; state: WorkspaceState; projects: HubCatalog['projects'] }>(
      `/api/projects/${projectId}/open`,
      { method: 'POST' }
    ),

  linkExternalFolder: (payload: {
    folderPath: string;
    title?: string;
    workspaceLens?: string;
  }) =>
    request<{ projectId: string; state: WorkspaceState; projects: HubCatalog['projects'] }>(
      '/api/projects/link',
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  deleteProject: (projectId: string, unlinkOnly?: boolean) =>
    request<{ activeProjectId: string; state: WorkspaceState; projects: HubCatalog['projects'] }>(
      `/api/projects/${projectId}${unlinkOnly ? '?unlinkOnly=true' : ''}`,
      { method: 'DELETE' }
    ),

  getWorkspace: () => request<WorkspaceState>('/api/workspace'),
  setMode: (mode: DirectorMode) =>
    request<WorkspaceState>('/api/workspace/mode', { method: 'POST', body: JSON.stringify({ mode }) }),
  setAgentConnector: (connector: AgentConnector) =>
    request<WorkspaceState>('/api/agent/connector', { method: 'POST', body: JSON.stringify({ connector }) }),
  updateProject: (patch: Partial<WorkspaceState['project']>) =>
    request<WorkspaceState>('/api/workspace/project', { method: 'POST', body: JSON.stringify(patch) }),
  updateBible: (patch: Partial<DevelopmentBible>) =>
    request<WorkspaceState>('/api/bible', { method: 'PATCH', body: JSON.stringify(patch) }),
  extractBreakdown: () => request<WorkspaceState>('/api/breakdown/extract', { method: 'POST' }),

  // 100-Episode Series Matrix & Stripboard
  batchGenerateEpisodes: (targetCount: number) =>
    request<WorkspaceState>('/api/series/batch-episodes', {
      method: 'POST',
      body: JSON.stringify({ targetCount }),
    }),
  updateEpisodeInSeries: (
    episodeId: string,
    patch: { productionTier?: string; reviewStatus?: string; arc?: string; estimatedCostUsd?: number }
  ) =>
    request<WorkspaceState>(`/api/series/episodes/${episodeId}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  getStripboard: () => request<StripboardRow[]>('/api/series/stripboard'),
  getRoutingBoard: () =>
    request<{
      ok: boolean;
      stripboard: StripboardRow[];
      routes: import('./types').SceneRouteRow[];
      summary: {
        totalScenes: number;
        counts: Record<string, number>;
        aiOrHybridPct: number;
        dirtySceneCount: number;
      };
      routeOptions: Array<{ id: string; label: string; shotMode: string; vfxOp?: string }>;
      callSheetMd: string;
    }>('/api/series/routing-board'),
  routeScene: (
    sceneId: string,
    payload: {
      productionMode: import('./types').SceneProductionRoute;
      elements8?: Partial<import('./types').Scene8ColorElements>;
      propagateToShots?: boolean;
    }
  ) =>
    request<{
      ok: boolean;
      sceneId: string;
      productionMode: string;
      updatedShotCount: number;
      skippedLockedCount: number;
      state: WorkspaceState;
      error?: string;
    }>(`/api/scenes/${encodeURIComponent(sceneId)}/route`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Adaptation Lab (拉片拆解 -> 编译画布 & 真·本地 FFmpeg 扒片)
  analyzeAdaptation: (sourceInput: string, sourceType = 'text') =>
    request<{ analysis: AdaptationAnalysis; state: WorkspaceState }>('/api/adapt/analyze', {
      method: 'POST',
      body: JSON.stringify({ sourceInput, sourceType }),
    }),
  deconstructLocalVideo: (payload: {
    mediaPoolItemId?: string;
    absPath?: string;
    localFilePath?: string;
    maxShots?: number;
    title?: string;
    compileToCanvas?: boolean;
    createShots?: boolean;
  }) =>
    request<{
      ok?: boolean;
      error?: string;
      adaptationId?: string;
      skeleton?: any;
      adaptation?: AdaptationAnalysis;
      createdNodeIds?: string[];
      createdShotIds?: string[];
      state?: WorkspaceState;
    }>('/api/adapt/deconstruct', {
      method: 'POST',
      body: JSON.stringify({
        ...payload,
        absPath: payload.absPath || payload.localFilePath || undefined,
      }),
    }),
  buildAdaptationCanvas: (analysisId: string, directionId: string) =>
    request<WorkspaceState>('/api/adapt/build-canvas', {
      method: 'POST',
      body: JSON.stringify({ analysisId, directionId }),
    }),

  // Auteur 4.0: Fast Draft Animatic, Code-to-Video Motion & ReviewStudio Annotations/Diffs
  compileDraftAnimatic: () =>
    request<{
      ok?: boolean;
      downloadUrl?: string;
      draftAnimaticUrl?: string;
      durationSec?: number;
      elapsedMs?: number;
      segmentCount?: number;
      error?: string;
      state?: WorkspaceState;
    }>('/api/animatic/draft', { method: 'POST' }),
  renderCodeMotion: (payload: {
    template: string;
    title: string;
    subtitle?: string;
    items?: Array<{ label: string; value: string }>;
    accentColor?: string;
    durationSec?: number;
    aspectRatio?: string;
    addToCanvas?: boolean;
    connectTo?: string;
  }) =>
    request<{
      ok?: boolean;
      svgUrl?: string;
      mp4Url?: string;
      previewUrl?: string;
      filePath?: string;
      nodeId?: string | null;
      mediaPoolItemId?: string | null;
      error?: string;
      state?: WorkspaceState;
    }>('/api/motion/render', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  addReviewAnnotation: (payload: {
    timeSec: number;
    shotId?: string | null;
    xPct: number;
    yPct: number;
    radiusPct: number;
    note: string;
  }) =>
    request<{
      ok?: boolean;
      error?: string;
      annotation?: any;
      shotId?: string | null;
      shotLocked?: boolean;
      totalAnnotations?: number;
      state?: WorkspaceState;
    }>('/api/review/annotations', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteReviewAnnotation: (id: string) =>
    request<{ ok?: boolean; error?: string; state?: WorkspaceState }>(
      `/api/review/annotations/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),
  digestReviewAnnotations: (annotationIds?: string[]) =>
    request<{
      ok?: boolean;
      error?: string;
      digestedCount?: number;
      skippedLocked?: any[];
      diffs?: any[];
      message?: string;
      state?: WorkspaceState;
    }>('/api/review/digest', {
      method: 'POST',
      body: JSON.stringify(annotationIds && annotationIds.length > 0 ? { annotationIds } : {}),
    }),
  resolveReviewDiff: (id: string, action: 'accept' | 'revert') =>
    request<{ ok?: boolean; error?: string; diff?: any; state?: WorkspaceState }>(
      `/api/review/diffs/${encodeURIComponent(id)}/resolve`,
      {
        method: 'POST',
        body: JSON.stringify({ action }),
      }
    ),

  // Episodes
  createEpisode: (payload: { title: string; logline?: string }) =>
    request<WorkspaceState>('/api/episodes', { method: 'POST', body: JSON.stringify(payload) }),
  switchEpisode: (episodeId: string) =>
    request<WorkspaceState>('/api/episodes/active', { method: 'POST', body: JSON.stringify({ episodeId }) }),
  updateEpisodeMeta: (patch: { subtitleStyle?: string; colorGrade?: string; title?: string; logline?: string }) =>
    request<WorkspaceState>('/api/episodes/meta', { method: 'PATCH', body: JSON.stringify(patch) }),

  undo: () => request<WorkspaceState>('/api/workspace/undo', { method: 'POST' }),
  redo: () => request<WorkspaceState>('/api/workspace/redo', { method: 'POST' }),
  resetDemo: () => request<WorkspaceState>('/api/workspace/reset', { method: 'POST' }),
  saveScript: (scriptMd: string, syncShots = false) =>
    request<WorkspaceState>('/api/script', { method: 'POST', body: JSON.stringify({ scriptMd, syncShots }) }),

  // Script-to-Screen Production Pipeline
  uploadScriptPipeline: (payload: {
    fileName?: string;
    dataBase64?: string;
    rawText?: string;
    splitEpisodes?: boolean;
    autoUnderstand?: boolean;
  }) =>
    request<{
      ok: boolean;
      format?: string;
      fileName?: string;
      totalChars?: number;
      episodesCount?: number;
      totalScenes?: number;
      usedAi?: boolean;
      summary?: string;
      error?: string;
      state: WorkspaceState;
      projects?: HubCatalog['projects'];
    }>('/api/pipeline/upload-script', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  extractAssetsPipeline: (payload?: { scope?: 'episode' | 'all' }) =>
    request<{
      ok: boolean;
      addedCount?: number;
      updatedCount?: number;
      skippedLockedCount?: number;
      totalAssets?: number;
      usedAi?: boolean;
      error?: string;
      state: WorkspaceState;
    }>('/api/pipeline/extract-assets', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }),
  compileAssetsPreview: (payload?: {
    scope?: 'episode' | 'all' | 'episode_patch';
    episodeId?: string;
    brain?: 'auto' | 'api' | 'cli' | 'offline';
    cliAgentId?: string;
  }) =>
    request<{
      ok: boolean;
      compileId?: string;
      scope?: string;
      brainMode?: string;
      brainLabel?: string;
      targetEpisodeCodes?: string[];
      appliedSkills?: Array<{ name: string; title: string; kind: string; source: string }>;
      added?: AssetCard[];
      updated?: AssetCard[];
      skippedLocked?: AssetCard[];
      proposals?: Array<{
        id: string;
        kind: 'merge_duplicate' | 'alias_collision' | 'drop_placeholder';
        assetKind: string;
        candidateIds: string[];
        candidateNames: string[];
        suggestedTargetId?: string;
        suggestedTargetName?: string;
        reason: string;
        confidence?: number;
      }>;
      gateViolations?: Array<{ code: string; severity: string; assetId?: string; message: string }>;
      failedEpisodes?: Array<{ episodeId: string; episodeCode: string; error: string }>;
      stats?: {
        totalCompiled: number;
        addedCount: number;
        updatedCount: number;
        skippedLockedCount: number;
        proposalCount: number;
        hardViolationCount: number;
        totalScenesAnalyzed: number;
      };
      summary?: string;
      error?: string;
      state: WorkspaceState;
    }>('/api/pipeline/assets/compile', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }),
  applyAssetCompile: (payload: {
    compileId?: string;
    preview?: any;
    acceptedIds?: string[] | null;
    droppedIds?: string[];
    approvedMerges?: Array<{ targetId: string; sourceIds: string[] }>;
  }) =>
    request<{
      ok: boolean;
      addedCount?: number;
      updatedCount?: number;
      mergedCount?: number;
      skippedLockedCount?: number;
      totalAssets?: number;
      summary?: string;
      error?: string;
      state: WorkspaceState;
    }>('/api/pipeline/assets/apply', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }),
  mergeAssets: (payload: { targetId: string; sourceIds: string[] }) =>
    request<{
      ok: boolean;
      targetId?: string;
      targetName?: string;
      mergedCount?: number;
      updatedShots?: number;
      summary?: string;
      error?: string;
      state: WorkspaceState;
    }>('/api/assets/merge', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  compileStoryboardEpisode: (payload?: {
    episodeId?: string;
    sceneIds?: string[];
    instruction?: string;
    brain?: 'auto' | 'api' | 'cli' | 'offline';
    cliAgentId?: string;
    dryRun?: boolean;
    syncToCanvas?: boolean;
  }) =>
    request<{
      ok: boolean;
      brainMode?: string;
      brainLabel?: string;
      usedAi?: boolean;
      totalScenes?: number;
      succeededScenes?: number;
      failedScenes?: Array<{ sceneId: string; sceneCode: string; error: string }>;
      createdShotsCount?: number;
      skippedLockedCount?: number;
      syncedNodesCount?: number;
      totalShots?: number;
      audit?: any;
      summary?: string;
      error?: string;
      state: WorkspaceState;
    }>('/api/pipeline/storyboard/compile', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }),
  compileStoryboardScene: (payload: {
    episodeId?: string;
    sceneId: string;
    instruction?: string;
    brain?: 'auto' | 'api' | 'cli' | 'offline';
    cliAgentId?: string;
    dryRun?: boolean;
    syncToCanvas?: boolean;
  }) =>
    request<{
      ok: boolean;
      sceneId?: string;
      sceneCode?: string;
      usedAi?: boolean;
      repaired?: boolean;
      createdShotsCount?: number;
      skippedLockedCount?: number;
      check?: any;
      summary?: string;
      error?: string;
      state: WorkspaceState;
    }>('/api/pipeline/storyboard/compile-scene', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  auditStoryboardEpisode: (payload?: { episodeId?: string }) =>
    request<{
      ok: boolean;
      episodeId?: string;
      episodeCode?: string;
      audit?: any;
      summary?: string;
      error?: string;
      state: WorkspaceState;
    }>('/api/pipeline/storyboard/audit', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }),
  generateStoryboardPipeline: (payload?: { targetShotCount?: number; syncToCanvas?: boolean }) =>
    request<{
      ok: boolean;
      createdShotsCount?: number;
      skippedLockedCount?: number;
      syncedNodesCount?: number;
      totalShots?: number;
      usedAi?: boolean;
      error?: string;
      state: WorkspaceState;
    }>('/api/pipeline/generate-storyboard', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }),
  batchGenerateVideoPipeline: (payload?: {
    kind?: 'video' | 'image';
    shotIds?: string[];
    nodeIds?: string[];
    concurrency?: number;
  }) =>
    request<{
      ok: boolean;
      kind?: 'video' | 'image';
      needsProviderConfig?: boolean;
      count?: number;
      total?: number;
      succeededCount?: number;
      failedCount?: number;
      skippedLockedCount?: number;
      error?: string;
      state?: WorkspaceState;
    }>('/api/pipeline/batch-generate-video', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }),

  // OpenTV-grade Canvas & 3D Staging
  saveCanvas: (canvasNodes: CanvasNode[], canvasEdges: CanvasEdge[]) =>
    request<WorkspaceState>('/api/canvas', { method: 'POST', body: JSON.stringify({ canvasNodes, canvasEdges }) }),
  addCanvasNode: (
    node: Partial<CanvasNode> & {
      type: CanvasNode['type'];
      connectFrom?: string;
      connectTo?: string;
      sourceHandle?: string;
      targetHandle?: string;
      edgeLabel?: string;
    }
  ) =>
    request<{ node: CanvasNode; state: WorkspaceState }>('/api/canvas/nodes', {
      method: 'POST',
      body: JSON.stringify(node),
    }),
  uploadCanvasNodeMedia: (nodeId: string, fileName: string, dataBase64: string) =>
    request<WorkspaceState>(`/api/canvas/nodes/${nodeId}/media`, {
      method: 'POST',
      body: JSON.stringify({ fileName, dataBase64 }),
    }),
  runAllCanvasNodes: async (): Promise<{
    count?: number;
    skipped?: number;
    ok?: boolean;
    needsProviderConfig?: boolean;
    error?: string;
    state?: WorkspaceState;
  }> => {
    const res = await authFetch('/api/canvas/run-all', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });
    const text = await res.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    } catch {
      parsed = null;
    }
    if (!res.ok) {
      if (parsed && (parsed.needsProviderConfig || parsed.ok === false)) {
        return parsed as {
          count?: number;
          skipped?: number;
          ok?: boolean;
          needsProviderConfig?: boolean;
          error?: string;
          state?: WorkspaceState;
        };
      }
      throw new Error(text || `HTTP ${res.status}`);
    }
    return (parsed || {}) as {
      count?: number;
      skipped?: number;
      ok?: boolean;
      needsProviderConfig?: boolean;
      error?: string;
      state?: WorkspaceState;
    };
  },
  updateCanvasNode: (nodeId: string, patch: Partial<CanvasNode>) =>
    request<WorkspaceState>(`/api/canvas/nodes/${nodeId}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  runCanvasDownstream: (nodeId: string) =>
    request<{
      ok?: boolean;
      count?: number;
      succeededCount?: number;
      failedCount?: number;
      skippedLocked?: Array<{ id: string; title: string }>;
      needsProviderConfig?: boolean;
      error?: string;
      state?: WorkspaceState;
    }>('/api/canvas/run-downstream', { method: 'POST', body: JSON.stringify({ nodeId }) }),
  runCanvasGroup: (groupId: string) =>
    request<{
      ok?: boolean;
      count?: number;
      succeededCount?: number;
      failedCount?: number;
      skippedLocked?: Array<{ id: string; title: string }>;
      needsProviderConfig?: boolean;
      error?: string;
      state?: WorkspaceState;
    }>('/api/canvas/run-group', { method: 'POST', body: JSON.stringify({ groupId }) }),
  extractCanvasVideoFrame: (nodeId: string, position: 'first' | 'last' = 'last', timeSec?: number) =>
    request<{
      ok: boolean;
      node?: CanvasNode;
      frameUrl?: string;
      error?: string;
      state?: WorkspaceState;
    }>(`/api/canvas/nodes/${encodeURIComponent(nodeId)}/extract-frame`, {
      method: 'POST',
      body: JSON.stringify({ position, ...(typeof timeSec === 'number' ? { timeSec } : {}) }),
    }),
  runCanvasNode: async (
    nodeId: string
  ): Promise<
    | WorkspaceState
    | {
        ok?: boolean;
        needsProviderConfig?: boolean;
        error?: string;
        result?: unknown;
        state?: WorkspaceState;
      }
  > => {
    const res = await authFetch(`/api/canvas/nodes/${nodeId}/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });
    const text = await res.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    } catch {
      parsed = null;
    }
    if (!res.ok) {
      if (parsed && (parsed.needsProviderConfig || parsed.ok === false)) {
        return parsed as {
          ok?: boolean;
          needsProviderConfig?: boolean;
          error?: string;
          result?: unknown;
          state?: WorkspaceState;
        };
      }
      throw new Error(text || `HTTP ${res.status}`);
    }
    return parsed as
      | WorkspaceState
      | {
          ok?: boolean;
          needsProviderConfig?: boolean;
          error?: string;
          result?: unknown;
          state?: WorkspaceState;
        };
  },
  spawnAbBranch: (sourceNodeId: string, modelA: string, modelB: string) =>
    request<WorkspaceState>('/api/canvas/ab-branch', {
      method: 'POST',
      body: JSON.stringify({ sourceNodeId, modelA, modelB }),
    }),
  setConsistencyLock: (lock: ConsistencyLock) =>
    request<WorkspaceState>('/api/canvas/consistency-lock', { method: 'POST', body: JSON.stringify(lock) }),
  autoLayoutCanvas: () => request<WorkspaceState>('/api/canvas/auto-layout', { method: 'POST' }),
  captureStage3d: (payload: { name: string; angleLabel: string; dataBase64: string; wireToVideo?: boolean }) =>
    request<WorkspaceState>('/api/stage3d/capture', { method: 'POST', body: JSON.stringify(payload) }),

  // Dailies Review & Shots
  addDailiesNote: (shotId: string, payload: { author: string; role: string; timecode: string; comment: string }) =>
    request<WorkspaceState>('/api/dailies/note', { method: 'POST', body: JSON.stringify({ shotId, ...payload }) }),
  updateAudioClip: (clipId: string, patch: Partial<AudioClip>) =>
    request<WorkspaceState>(`/api/audio/${clipId}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  addAudioClip: (clip: Partial<AudioClip>) =>
    request<WorkspaceState>('/api/audio', { method: 'POST', body: JSON.stringify(clip) }),
  uploadAudioClip: (
    track: 'dialogue' | 'sfx' | 'bgm',
    fileName: string,
    dataBase64: string,
    title?: string
  ) =>
    request<WorkspaceState | { clip?: AudioClip; state: WorkspaceState }>('/api/audio/upload', {
      method: 'POST',
      body: JSON.stringify({ track, fileName, dataBase64, title }),
    }),
  createShot: (shot: Partial<Shot>) =>
    request<{ shot: Shot; state: WorkspaceState }>('/api/shots', { method: 'POST', body: JSON.stringify(shot) }),
  updateShot: (shotId: string, patch: Partial<Shot>) =>
    request<{ shot: Shot; state: WorkspaceState }>(`/api/shots/${shotId}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  deleteShot: (shotId: string) => request<WorkspaceState>(`/api/shots/${shotId}`, { method: 'DELETE' }),
  reorderShots: (orderedIds: string[]) =>
    request<WorkspaceState>('/api/shots/reorder', { method: 'POST', body: JSON.stringify({ orderedIds }) }),
  importShotMedia: (shotId: string, fileName: string, dataBase64: string, mediaType: string) =>
    request<{ shot: Shot; state: WorkspaceState }>(`/api/shots/${shotId}/media`, {
      method: 'POST',
      body: JSON.stringify({ fileName, dataBase64, mediaType }),
    }),
  updateShotCompLayers: (
    shotId: string,
    payload: {
      episodeId?: string;
      plateUrl?: string;
      cleanPlateUrl?: string;
      maskDataUrl?: string;
      aiCompUrl?: string;
      finalCompUrl?: string;
      activeOperation?: string;
      inpaintPrompt?: string;
      promoteToShotPreview?: boolean;
    }
  ) =>
    request<{
      ok: boolean;
      shot?: Shot;
      compLayers?: import('./types').ShotCompLayers;
      state?: WorkspaceState;
      error?: string;
    }>(`/api/shots/${encodeURIComponent(shotId)}/comp-layers`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  runShotInpaint: (
    shotId: string,
    payload: {
      episodeId?: string;
      operation: 'inpaint' | 'cleanup' | 'relight' | 'replace_bg' | 'set_extension';
      prompt: string;
      maskDataUrl?: string;
      baseImageUrl?: string;
      sandboxMode?: boolean;
      overrideCircuitBreaker?: boolean;
    }
  ) =>
    request<{
      ok: boolean;
      needsProviderConfig?: boolean;
      circuitBreakerTripped?: boolean;
      breaker?: any;
      shot?: Shot;
      compLayers?: import('./types').ShotCompLayers;
      previewUrl?: string;
      sandboxUsed?: boolean;
      error?: string;
      state?: WorkspaceState;
    }>(`/api/shots/${encodeURIComponent(shotId)}/inpaint`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  createAsset: (asset: Partial<AssetCard>) =>
    request<WorkspaceState>('/api/assets', { method: 'POST', body: JSON.stringify(asset) }),
  updateAsset: (assetId: string, patch: Partial<AssetCard>) =>
    request<WorkspaceState>(`/api/assets/${assetId}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  generateAssetPortrait: (payload: {
    assetId?: string;
    outfitId?: string;
    batchMissing?: boolean;
    sandboxMode?: boolean;
  }) =>
    request<{
      ok: boolean;
      needsProviderConfig?: boolean;
      generatedCount?: number;
      errors?: string[];
      note?: string;
      state?: WorkspaceState;
    }>('/api/assets/generate-portrait', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getSharedAssets: () => request<{ ok: boolean; assets: AssetCard[] }>('/api/assets/shared'),
  saveSharedAsset: (asset: Partial<AssetCard>) =>
    request<{ ok: boolean; asset: AssetCard; assets: AssetCard[] }>('/api/assets/shared', {
      method: 'POST',
      body: JSON.stringify(asset),
    }),
  deleteSharedAsset: (id: string) =>
    request<{ ok: boolean; assets: AssetCard[] }>(`/api/assets/shared/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  promoteAssetToShared: (assetId: string) =>
    request<{
      ok: boolean;
      sharedAsset: AssetCard;
      sharedAssets: AssetCard[];
      state: WorkspaceState;
    }>('/api/assets/promote-shared', {
      method: 'POST',
      body: JSON.stringify({ assetId }),
    }),
  useSharedAsset: (sharedId: string, mode: 'reference' | 'fork' = 'reference') =>
    request<{ ok: boolean; asset: AssetCard; state: WorkspaceState }>('/api/assets/use-shared', {
      method: 'POST',
      body: JSON.stringify({ sharedId, mode }),
    }),
  searchGlobalAssets: (q = '', kind = 'all') => {
    const params = new URLSearchParams();
    params.set('q', q);
    params.set('kind', kind || 'all');
    return request<GlobalAssetItem[]>(`/api/assets/global?${params.toString()}`);
  },
  importGlobalAsset: (sourceProjectId: string, assetId: string) =>
    request<WorkspaceState>('/api/assets/import-global', {
      method: 'POST',
      body: JSON.stringify({ sourceProjectId, assetId }),
    }),
  getStorageStatus: () => request<StorageStatusSummary>('/api/storage/status'),
  rebuildStorageIndex: () =>
    request<{ status: StorageStatusSummary; projects: HubCatalog['projects'] }>(
      '/api/storage/rebuild-index',
      { method: 'POST' }
    ),
  getLedgerSummary: () => request<LedgerSummary>('/api/ledger/summary'),

  // Industrial Local Media Pool & GB-scale Binary Streaming Upload
  getMediaPool: (opts?: { folderId?: string; kind?: string; q?: string }) => {
    const params = new URLSearchParams();
    if (opts?.folderId) params.set('folderId', opts.folderId);
    if (opts?.kind) params.set('kind', opts.kind);
    if (opts?.q) params.set('q', opts.q);
    const qs = params.toString();
    return request<{ ok: boolean; folders: any[]; items: any[] }>(`/api/media-pool${qs ? `?${qs}` : ''}`);
  },
  mountMediaPoolFolder: (folderPath: string, label?: string) =>
    request<{ ok: boolean; folder: any; items: any[]; stats?: any }>('/api/media-pool/folders/mount', {
      method: 'POST',
      body: JSON.stringify({ folderPath, label }),
    }),
  unmountMediaPoolFolder: (folderId: string) =>
    request<{ ok: boolean }>(`/api/media-pool/folders/${encodeURIComponent(folderId)}`, {
      method: 'DELETE',
    }),
  rescanMediaPoolFolder: (folderId: string) =>
    request<{ ok: boolean; folder: any; items: any[]; stats?: any }>(
      `/api/media-pool/folders/${encodeURIComponent(folderId)}/rescan`,
      { method: 'POST' }
    ),
  checkMediaPoolOnline: () =>
    request<{
      ok: boolean;
      total: number;
      onlineCount: number;
      offlineCount: number;
      folders: any[];
      items: any[];
    }>('/api/media-pool/check-online', { method: 'POST' }),
  relinkMediaPoolFolder: (folderId: string, newFolderPath: string) =>
    request<{ ok: boolean; folder: any; relinkedCount: number; stillOfflineCount: number }>(
      `/api/media-pool/folders/${encodeURIComponent(folderId)}/relink`,
      { method: 'POST', body: JSON.stringify({ newFolderPath }) }
    ),
  importMediaPoolDocument: (itemId: string) =>
    request<{ ok: boolean; note?: string; state?: WorkspaceState; error?: string }>(
      '/api/media-pool/import-doc',
      { method: 'POST', body: JSON.stringify({ itemId }) }
    ),
  uploadBinaryMediaStream: async (file: File, subDir = 'media') => {
    const res = await authFetch(
      `/api/media/upload-stream?subDir=${encodeURIComponent(subDir)}&fileName=${encodeURIComponent(file.name)}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': file.type || 'application/octet-stream',
          'x-file-name': encodeURIComponent(file.name),
        },
        body: file,
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data?.ok === false) {
      throw new Error(data?.error || `Stream upload failed (${res.status})`);
    }
    return data as {
      ok: boolean;
      item: any;
      previewUrl: string;
      streamUrl: string;
      mediaType: 'image' | 'video' | 'audio' | 'other';
      sizeBytes: number;
      absPath: string;
      fileName: string;
    };
  },
  createSkill: (skill: Partial<SkillDoc>) =>
    request<WorkspaceState>('/api/skills', { method: 'POST', body: JSON.stringify(skill) }),
  updateSkill: (skillId: string, patch: Partial<SkillDoc>) =>
    request<WorkspaceState>(`/api/skills/${skillId}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  saveMemory: (memoryMd: string) =>
    request<WorkspaceState>('/api/memory', { method: 'POST', body: JSON.stringify({ memoryMd }) }),
  saveProviders: (patch: Partial<ProviderConfig>) =>
    request<WorkspaceState>('/api/providers', { method: 'POST', body: JSON.stringify(patch) }),
  getMediaProviders: () =>
    request<{ image: any; video: any; audio: any; comfyui: any }>('/api/providers/media'),
  saveMediaProviders: (patch: Record<string, unknown>) =>
    request<{ image: any; video: any; audio: any; comfyui: any }>('/api/providers/media', {
      method: 'POST',
      body: JSON.stringify(patch),
    }),
  testMediaProvider: (
    channel: 'image' | 'video' | 'audio' | 'comfyui',
    config: Record<string, unknown>
  ) =>
    request<{ ok: boolean; status?: number; latencyMs?: number; detail?: string; error?: string }>(
      '/api/providers/media/test',
      { method: 'POST', body: JSON.stringify({ channel, config }) }
    ),
  getModelRegistry: () => request<ModelRegistryState>('/api/model-registry'),
  saveModelChannel: (channel: Record<string, any>) =>
    request<ModelRegistryState | { registry: ModelRegistryState; models?: ModelCapability[] }>(
      '/api/model-registry/channels',
      { method: 'POST', body: JSON.stringify(channel) }
    ),
  deleteModelChannel: (id: string) =>
    request<ModelRegistryState | { registry: ModelRegistryState; models?: ModelCapability[] }>(
      `/api/model-registry/channels/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),
  testModelChannel: (channel: Record<string, any>) =>
    request<{ ok: boolean; status?: number; latencyMs?: number; detail?: string; error?: string }>(
      '/api/model-registry/channels/test',
      { method: 'POST', body: JSON.stringify(channel) }
    ),
  saveCustomModel: (model: Record<string, any>) =>
    request<{ registry: ModelRegistryState; models: ModelCapability[] }>(
      '/api/model-registry/models',
      { method: 'POST', body: JSON.stringify(model) }
    ),
  deleteCustomModel: (id: string) =>
    request<{ registry: ModelRegistryState; models: ModelCapability[] }>(
      `/api/model-registry/models/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),
  testCustomModel: (model: Record<string, any>) =>
    request<{ ok: boolean; status?: number; latencyMs?: number; detail?: string; error?: string }>(
      '/api/model-registry/models/test',
      { method: 'POST', body: JSON.stringify(model) }
    ),
  setDefaultModel: (category: string, modelId: string) =>
    request<{ registry: ModelRegistryState; models: ModelCapability[] }>(
      '/api/model-registry/defaults',
      { method: 'POST', body: JSON.stringify({ category, modelId }) }
    ),
  resolveApproval: (approvalId: string, approve: boolean, note?: string) =>
    request<{ result?: unknown; state: WorkspaceState }>(`/api/approvals/${approvalId}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ approve, note }),
    }),
  createPlugin: (plugin: Partial<PluginAdapter>) =>
    request<WorkspaceState>('/api/plugins', { method: 'POST', body: JSON.stringify(plugin) }),
  deletePlugin: (pluginId: string) => request<WorkspaceState>(`/api/plugins/${pluginId}`, { method: 'DELETE' }),
  invokePlugin: (pluginId: string) =>
    request<{ ok: boolean; state: WorkspaceState }>(`/api/plugins/${pluginId}/invoke`, { method: 'POST' }),
  enqueueJob: (job: {
    title: string;
    kind: string;
    origin: string;
    shotId?: string | null;
    nodeId?: string | null;
    model?: string;
    detail?: string;
    costUsd?: number;
  }) => request<{ state: WorkspaceState }>('/api/jobs', { method: 'POST', body: JSON.stringify(job) }),
  jobAction: (jobId: string, action: 'cancel' | 'retry' | 'mark_done', model?: string) =>
    request<WorkspaceState>(`/api/jobs/${jobId}/action`, { method: 'POST', body: JSON.stringify({ action, model }) }),
  chatAgent: (prompt: string, selectedNodeIds?: string[], localAgentId?: string) =>
    request<WorkspaceState>('/api/agent/chat', {
      method: 'POST',
      body: JSON.stringify({ prompt, selectedNodeIds, localAgentId }),
    }),
  chatAgentStream: async (
    prompt: string,
    selectedNodeIds: string[] | undefined,
    onProgress: (evt: AgentStreamEvent) => void,
    localAgentId?: string,
    signal?: AbortSignal
  ): Promise<WorkspaceState> => {
    let res: Response;
    try {
      res = await authFetch('/api/agent/chat/stream', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream, application/json',
        },
        body: JSON.stringify({ prompt, selectedNodeIds, localAgentId }),
        signal,
      });
    } catch (err) {
      if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
        throw err;
      }
      return api.chatAgent(prompt, selectedNodeIds, localAgentId);
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (!res.ok || !contentType.includes('text/event-stream') || !res.body) {
      if (res.ok && contentType.includes('application/json')) {
        const json = await res.json().catch(() => null);
        if (isWorkspaceStateLike(json)) return json;
        if (json && typeof json === 'object' && isWorkspaceStateLike((json as Record<string, unknown>).state)) {
          return (json as { state: WorkspaceState }).state;
        }
      }
      return api.chatAgent(prompt, selectedNodeIds, localAgentId);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let finalState: WorkspaceState | null = null;
    let receivedAnyEvent = false;
    let streamError: string | null = null;

    const handleFrame = (rawBlock: string) => {
      const parsedBlock = parseSseBlock(rawBlock);
      if (!parsedBlock) return;
      receivedAnyEvent = true;

      let payload: Record<string, unknown> = {};
      try {
        const decoded = JSON.parse(parsedBlock.data);
        if (decoded && typeof decoded === 'object') {
          payload = decoded as Record<string, unknown>;
        } else {
          payload = { summary: String(decoded) };
        }
      } catch {
        payload = { summary: parsedBlock.data };
      }

      if (parsedBlock.event === 'done') {
        const stateCandidate = isWorkspaceStateLike(payload.state)
          ? payload.state
          : isWorkspaceStateLike(payload)
            ? (payload as unknown as WorkspaceState)
            : undefined;
        if (stateCandidate) {
          finalState = stateCandidate;
        }
        onProgress({
          ...(payload as Partial<AgentStreamEvent>),
          type: 'done',
          phase: 'done',
          state: stateCandidate,
        });
        return;
      }

      if (parsedBlock.event === 'error') {
        const errMsg =
          (typeof payload.error === 'string' && payload.error) ||
          (typeof payload.message === 'string' && payload.message) ||
          'Agent 流式调用失败';
        streamError = errMsg;
        onProgress({
          ...(payload as Partial<AgentStreamEvent>),
          type: 'error',
          phase: 'error',
          error: errMsg,
          status: 'error',
        });
        return;
      }

      // event: progress (or default message)
      const inferredType =
        (typeof payload.type === 'string' && payload.type) ||
        (typeof payload.phase === 'string' && payload.phase) ||
        'thinking';
      onProgress({
        ...(payload as Partial<AgentStreamEvent>),
        type: inferredType,
        phase: (typeof payload.phase === 'string' && payload.phase) || inferredType,
      });
    };

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
        let sepIndex = buffer.indexOf('\n\n');
        while (sepIndex !== -1) {
          const frame = buffer.slice(0, sepIndex);
          buffer = buffer.slice(sepIndex + 2);
          if (frame.trim()) {
            handleFrame(frame);
          }
          sepIndex = buffer.indexOf('\n\n');
        }
      }
      buffer += decoder.decode().replace(/\r\n/g, '\n');
      if (buffer.trim()) {
        handleFrame(buffer);
      }
    } finally {
      reader.releaseLock();
    }

    if (finalState) {
      return finalState;
    }
    if (streamError) {
      throw new Error(streamError);
    }
    if (receivedAnyEvent) {
      return api.getWorkspace();
    }
    return api.chatAgent(prompt, selectedNodeIds, localAgentId);
  },
  getAgentConfig: () =>
    request<{
      provider: string;
      presetName?: string;
      baseUrl: string;
      model: string;
      hasApiKey: boolean;
      apiKeyMasked?: string;
      temperature?: number;
    }>('/api/agent/config'),
  saveAgentConfig: (patch: {
    provider: string;
    presetName?: string;
    baseUrl: string;
    apiKey?: string;
    model: string;
    temperature?: number;
  }) =>
    request<{
      provider: string;
      presetName?: string;
      baseUrl: string;
      model: string;
      hasApiKey: boolean;
      apiKeyMasked?: string;
      temperature?: number;
    }>('/api/agent/config', { method: 'POST', body: JSON.stringify(patch) }),
  testAgentConfig: (cfg: {
    provider: string;
    baseUrl: string;
    apiKey?: string;
    model: string;
  }) =>
    request<{ ok: boolean; latencyMs?: number; reply?: string; error?: string | null }>(
      '/api/agent/config/test',
      { method: 'POST', body: JSON.stringify(cfg) }
    ),
  exportEpisode: (format: 'jianying' | 'fcpxml' | 'ffmpeg' | 'bible_pack') =>
    request<{
      result: {
        ok?: boolean;
        path?: string;
        filePath?: string;
        downloadUrl?: string;
        srtUrl?: string;
        format?: string;
        shotCount?: number;
        note?: string;
        error?: string;
      };
      state: WorkspaceState;
    }>('/api/export', { method: 'POST', body: JSON.stringify({ format }) }),
  uploadShowLut: (payload: { fileName?: string; content?: string; clear?: boolean }) =>
    request<{
      ok: boolean;
      cleared?: boolean;
      lut?: { fileName: string; title: string; size: number; path: string };
      error?: string;
      state: WorkspaceState;
    }>('/api/project/lut', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  exportDeliverable: (
    format:
      | 'ffmpeg'
      | 'images'
      | 'audio'
      | 'audio_stems'
      | 'camera_dispatch'
      | 'blender_script'
      | 'jianying'
      | 'fcpxml'
      | 'otio'
      | 'vfx_pull_sheet'
      | 'shooting_list'
      | 'ai_provenance'
      | 'lookbook'
      | 'stripboard_grouped'
      | 'nle_markers'
      | 'bible_pack',
    options?: { burnSubtitles?: boolean; useShowLut?: boolean; watermarkText?: string }
  ) =>
    request<{
      result: {
        ok?: boolean;
        path?: string;
        filePath?: string;
        downloadUrl?: string;
        csvUrl?: string;
        edlUrl?: string;
        markdownUrl?: string;
        srtUrl?: string;
        format?: string;
        shotCount?: number;
        v2CompCount?: number;
        count?: number;
        appliedLut?: boolean;
        lutName?: string | null;
        appliedWatermark?: boolean;
        note?: string;
        error?: string;
      };
      state: WorkspaceState;
    }>('/api/export', { method: 'POST', body: JSON.stringify({ format, ...(options || {}) }) }),
  getExportHistory: () =>
    request<{ ok: boolean; exports: ExportRecord[]; exportsDir: string }>('/api/exports/history'),
  deleteExportRecord: (id: string) =>
    request<{ ok: boolean; exports: ExportRecord[] }>(
      `/api/exports/history/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),
  revealExportPath: (filePath?: string) =>
    request<{ ok: boolean; revealedPath?: string; error?: string }>('/api/exports/reveal', {
      method: 'POST',
      body: JSON.stringify({ filePath }),
    }),
  getMcpManifest: () => request<McpManifest>('/api/mcp/manifest'),
  callMcpRpc: (method: string, params?: Record<string, unknown>) =>
    request<unknown>('/api/mcp/rpc', {
      method: 'POST',
      body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method, params }),
    }),
  getOpenApiSpec: () => request<unknown>('/api/openapi.json'),

  getSkillPacks: () =>
    request<{
      ok: boolean;
      packs: Array<{
        id: string;
        name: string;
        category: string;
        description: string;
        skills: Array<{ id: string; name: string; category: string; enabled: boolean; content: string }>;
      }>;
    }>('/api/skills/packs'),
  exportSkillPack: () =>
    request<{ schema: string; exportedAt: string; sourceProject: string; skills: SkillDoc[] }>('/api/skills/export'),
  importSkillPack: (payload: Record<string, unknown>) =>
    request<{ ok: boolean; added: number; updated: number; total: number; state: WorkspaceState }>('/api/skills/import', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getBudgetSummary: (episodeId?: string) =>
    request<{
      ok: boolean;
      episodeId: string;
      summary: {
        budgetCapUsd: number;
        actualSpentUsd: number;
        rerollCostUsd: number;
        estimatedRemainingUsd: number;
        projectedTotalUsd: number;
        utilizationPct: number;
        overBudget: boolean;
        shotCount: number;
        dirtyShotCount: number;
        byModel: Array<{ model: string; spentUsd: number }>;
        shotBreakdown: Array<{
          shotId: string;
          code: string;
          title: string;
          model: string;
          durationSec: number;
          spentUsd: number;
          estimatedRemainingUsd: number;
          dirty: boolean;
          locked: boolean;
        }>;
      };
    }>(`/api/budget/summary${episodeId ? `?episodeId=${encodeURIComponent(episodeId)}` : ''}`),
  smartRouteShots: (payload: {
    episodeId?: string;
    shotId?: string;
    budgetMode?: 'draft' | 'balanced' | 'cinema';
    preferLocal?: boolean;
    apply?: boolean;
  }) =>
    request<{
      ok: boolean;
      applied: boolean;
      budgetMode: string;
      routes: Array<{
        shotId: string;
        code: string;
        title: string;
        recommendedModel: string;
        recommendedLabel: string;
        tier: string;
        reason: string;
        maxReferenceImages: number;
        supportsNativeAudio: boolean;
        supportsFirstLastFrame: boolean;
        needsLipSync?: boolean;
        estimatedCostUsd: number;
      }>;
      state?: WorkspaceState;
    }>('/api/shots/smart-route', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  synthesizeShotDialogue: (payload: { episodeId?: string; shotId?: string; text?: string; speaker?: string; voiceId?: string }) =>
    request<{
      ok: boolean;
      binding?: { assetId: string | null; assetName: string; voiceId: string; voiceProvider: string };
      result?: { previewUrl: string; durationSec: number; costUsd: number; provider: string; voiceId: string };
      state?: WorkspaceState;
      error?: string;
    }>('/api/media/tts-dialogue', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  runShotLipSync: (payload: { episodeId?: string; shotId?: string; sourceVisualUrl?: string; audioUrl?: string; durationSec?: number }) =>
    request<{
      ok: boolean;
      result?: { previewUrl: string; durationSec: number; costUsd: number; provider: string; model: string };
      state?: WorkspaceState;
      error?: string;
    }>('/api/media/lipsync', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  probeOnboardingEnv: () =>
    request<{
      ok: boolean;
      probe: {
        checkedAt: string;
        ffmpeg: { available: boolean; detail: string };
        ffprobe: { available: boolean; detail: string };
        comfyui: { available: boolean; url: string; detail: string };
        ollama: { available: boolean; url: string; detail: string };
        zeroCostReady: boolean;
      };
    }>('/api/onboarding/probe'),
  checkAppUpdate: (force = false) =>
    request<{
      ok: boolean;
      currentVersion: string;
      latestVersion: string;
      latestTag?: string;
      hasUpdate: boolean;
      releaseName?: string;
      releaseUrl: string;
      releaseNotes?: string;
      publishedAt?: string;
      platform: string;
      arch: string;
      recommendedAsset?: { name: string; downloadUrl: string; sizeBytes: number } | null;
      cached?: boolean;
      error?: string;
    }>(`/api/app/update-check${force ? '?force=1' : ''}`),
  runShotInpaintOrExtend: (payload: {
    episodeId?: string;
    shotId: string;
    mode: 'reroll' | 'inpaint' | 'extend';
    editPrompt?: string;
    count?: number;
  }) =>
    request<{
      ok: boolean;
      mode: string;
      takes: Array<{ id: string; label: string; previewUrl: string; model: string; costUsd: number; createdAt: string }>;
      state?: WorkspaceState;
      error?: string;
    }>('/api/shots/inpaint-extend', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  selectShotTake: (payload: { episodeId?: string; shotId: string; takeIndex: number }) =>
    request<{ ok: boolean; activeTakeIndex: number; state?: WorkspaceState }>('/api/shots/select-take', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getStylePresets: () =>
    request<{
      ok: boolean;
      presets: Array<{ id: string; name: string; category: string; accent: string; stylePrompt: string }>;
    }>('/api/styles/presets'),
  applyStylePreset: (payload: { presetId?: string; stylePrompt?: string; applyAll?: boolean }) =>
    request<{ ok: boolean; stylePrompt: string; state?: WorkspaceState }>('/api/styles/apply', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  splitNovelToEpisodes: (payload: {
    sourceText: string;
    episodeCount?: number;
    shotsPerEpisode?: number;
    stylePresetId?: string;
    replaceExisting?: boolean;
  }) =>
    request<{
      ok: boolean;
      mode: 'llm' | 'deterministic';
      episodesCreated: number;
      assetsCreated: number;
      state: WorkspaceState;
    }>('/api/script/split-novel', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getBatchJobs: () =>
    request<{
      ok: boolean;
      jobs: Array<{
        id: string;
        title: string;
        kind: string;
        episodeId: string;
        status: string;
        total: number;
        doneCount: number;
        errorCount: number;
        runningCount: number;
        queuedCount: number;
        items: Array<{ id: string; label: string; status: string; error?: string; previewUrl?: string }>;
      }>;
    }>('/api/jobs'),
  enqueueBatchShots: (payload: { episodeId?: string; kind: 'image' | 'video'; shotIds?: string[] }) =>
    request<{ ok: boolean; job: any; jobs: any[] }>('/api/jobs/batch-shots', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  enqueueBatchTts: (payload: { episodeId?: string }) =>
    request<{ ok: boolean; job: any; jobs: any[] }>('/api/media/batch-tts', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  retryBatchJob: (jobId: string, itemId?: string) =>
    request<{ ok: boolean; job: any; jobs: any[] }>(`/api/jobs/${encodeURIComponent(jobId)}/retry`, {
      method: 'POST',
      body: JSON.stringify({ itemId }),
    }),
  cancelBatchJob: (jobId: string) =>
    request<{ ok: boolean; job: any; jobs: any[] }>(`/api/jobs/${encodeURIComponent(jobId)}/cancel`, {
      method: 'POST',
      body: '{}',
    }),

  // Live-Action + AI Hybrid Film Workflow
  getHybridVfxOps: () =>
    request<{ ok: boolean; ops: Array<{ id: string; zh: string; en: string; verb: string }> }>(
      '/api/hybrid/vfx-ops'
    ),
  triageHybridShots: (payload?: { episodeId?: string; apply?: boolean }) =>
    request<{
      ok: boolean;
      applied: boolean;
      report: {
        totalShots: number;
        counts: Record<'live_plate' | 'hybrid_v2v' | 'pure_ai' | 'ai_pickup', number>;
        aiAssistedPct: number;
        estimatedLocationSavingsPct: number;
        triage: Array<{
          shotId: string;
          code: string;
          title: string;
          locked: boolean;
          productionMode: 'live_plate' | 'hybrid_v2v' | 'pure_ai' | 'ai_pickup';
          vfxOp?: string;
          needsGreenScreen: boolean;
          needsLightingRef: boolean;
          reason: string;
        }>;
      };
      state?: WorkspaceState;
    }>('/api/hybrid/triage', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }),
  extractLiveBridgeFrames: (payload: { episodeId?: string; shotId: string }) =>
    request<{
      ok: boolean;
      shot?: Shot;
      prevShotCode?: string | null;
      nextShotCode?: string | null;
      firstFrameUrl?: string;
      endFrameUrl?: string;
      error?: string;
      state?: WorkspaceState;
    }>('/api/hybrid/bridge-frames', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  runHybridV2v: (payload: {
    episodeId?: string;
    shotId: string;
    vfxOp?: string;
    editPrompt?: string;
    keepPrompt?: string;
  }) =>
    request<{
      ok: boolean;
      shot?: Shot;
      take?: any;
      compiledPrompt?: string;
      error?: string;
      state?: WorkspaceState;
    }>('/api/hybrid/run-v2v', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  importNleTimeline: (payload: {
    episodeId?: string;
    fileName: string;
    content: string;
    replaceExisting?: boolean;
  }) =>
    request<{
      ok: boolean;
      format?: 'otio' | 'fcpxml';
      timelineName?: string;
      importedCount?: number;
      shots?: Shot[];
      error?: string;
      state?: WorkspaceState;
    }>('/api/timeline/import-nle', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  diffNleTimeline: (payload: { episodeId?: string; fileName: string; content: string }) =>
    request<{
      ok: boolean;
      format?: 'otio' | 'fcpxml';
      timelineName?: string;
      nasRemappedCount?: number;
      diff?: import('./types').NleRoundtripDiff;
      error?: string;
    }>('/api/timeline/diff-nle', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  applyNleDiff: (payload: {
    episodeId?: string;
    fileName: string;
    content: string;
    removeCutShots?: boolean;
  }) =>
    request<{
      ok: boolean;
      format?: 'otio' | 'fcpxml';
      timelineName?: string;
      diff?: import('./types').NleRoundtripDiff;
      cancelledShotIds?: string[];
      cancelledJobCount?: number;
      error?: string;
      state?: WorkspaceState;
    }>('/api/timeline/apply-nle-diff', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Open SKILL.md Engine & Transparent Prompt Composer
  getOpenSkills: () =>
    request<{
      ok: boolean;
      skills: Array<{
        id: string;
        name: string;
        slug: string;
        title: string;
        titleEn: string;
        description: string;
        kind: 'role' | 'rhythm' | 'dialect' | 'custom';
        roles: string[];
        models: string[];
        mode: 'append' | 'override';
        enabled: boolean;
        enabledByDefault: boolean;
        overridesBuiltin: boolean;
        pacing?: Record<string, string | number | boolean> | null;
        content: string;
        rawMarkdown: string;
        source: 'project' | 'mounted' | 'workspace_state' | 'builtin';
        sourceLabel: string;
        filePath: string;
        editable: boolean;
      }>;
      roles: Array<{ id: string; zh: string; en: string; defaultSkill: string }>;
      preferences: {
        mountedDirs: string[];
        mountUserSkills: boolean;
        mountClaudeSkills: boolean;
        mountCodexSkills: boolean;
        roleModes: Record<string, 'append' | 'override' | 'bypass'>;
        skillToggles: Record<string, boolean>;
      };
      externalPresets: Array<{ id: string; label: string; dir: string; key: string; exists: boolean }>;
    }>('/api/open-skills'),
  saveOpenSkill: (payload: {
    slug?: string;
    name?: string;
    title?: string;
    titleEn?: string;
    kind?: 'role' | 'rhythm' | 'dialect' | 'custom';
    roles?: string[];
    models?: string[];
    mode?: 'append' | 'override';
    description?: string;
    pacing?: Record<string, string | number | boolean> | null;
    content?: string;
    rawMarkdown?: string;
  }) =>
    request<{ ok: boolean; skill: any; catalog: any }>('/api/open-skills/save', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteOpenSkill: (slug: string) =>
    request<{ ok: boolean; slug?: string; catalog?: any; error?: string }>(
      `/api/open-skills/${encodeURIComponent(slug)}`,
      { method: 'DELETE' }
    ),
  updateOpenSkillSources: (patch: {
    mountedDirs?: string[];
    mountUserSkills?: boolean;
    mountClaudeSkills?: boolean;
    mountCodexSkills?: boolean;
    roleModes?: Record<string, 'append' | 'override' | 'bypass'>;
    skillToggles?: Record<string, boolean>;
  }) =>
    request<{ ok: boolean; preferences: any; catalog: any }>('/api/open-skills/sources', {
      method: 'POST',
      body: JSON.stringify(patch),
    }),
  previewSpecialistPrompt: (payload: {
    roleId: string;
    targetModel?: string;
    modeOverride?: 'append' | 'override' | 'bypass';
  }) =>
    request<{
      ok: boolean;
      roleId: string;
      roleTitle: string;
      mode: 'append' | 'override' | 'bypass';
      systemPrompt: string;
      appliedSkills: Array<{
        id: string;
        name: string;
        title: string;
        titleEn: string;
        kind: string;
        source: string;
        sourceLabel: string;
        mode: string;
      }>;
      pacingSummary: Record<string, unknown> | null;
      charCount: number;
    }>('/api/open-skills/preview-prompt', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  createProjectFromNle: (payload: {
    fileName: string;
    content: string;
    title?: string;
    aspectRatio?: string;
    nasRootPath?: string;
  }) =>
    request<{
      ok: boolean;
      projectId: string;
      format: string;
      timelineName: string;
      importedCount: number;
      nasRemappedCount?: number;
      mountedNas?: any;
      state: WorkspaceState;
      projects: ProjectSummary[];
    }>('/api/projects/create-from-nle', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  trimHybridPlate: (payload: {
    shotId: string;
    episodeId?: string;
    sourcePlateUrl?: string;
    timecodeIn?: string;
    timecodeOut?: string;
    sourceInSec?: number;
    sourceOutSec?: number;
    handlesFrames?: number;
    fps?: number;
    durationSec?: number;
  }) =>
    request<{
      ok: boolean;
      shot: any;
      trimmed: {
        ok: boolean;
        skipped?: boolean;
        trimmedUrl: string;
        sizeBytes?: number;
        window: {
          fps: number;
          handlesFrames: number;
          trimStartSec: number;
          trimEndSec: number;
          trimDurationSec: number;
          timecodeIn: string;
          timecodeOut: string;
          paddedTimecodeIn: string;
          paddedTimecodeOut: string;
        };
      };
      state: WorkspaceState;
    }>('/api/hybrid/trim-plate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getAiProvenanceReport: (payload?: { episodeId?: string; saveExport?: boolean }) =>
    request<{
      ok: boolean;
      report: {
        summary: {
          complianceStandard: string;
          generatedAt: string;
          projectTitle: string;
          episodeCode: string;
          totalShots: number;
          counts: { live_plate: number; hybrid_v2v: number; pure_ai: number; ai_pickup: number };
          liveActionPct: number;
          hybridVfxPct: number;
          pureAiPct: number;
          aiDisclosureShotCount: number;
          modelsUsed: string[];
          totalEstimatedCostUsd: number;
        };
        records: Array<Record<string, any>>;
        json: string;
        csv: string;
        markdown: string;
      };
      exported?: any;
    }>('/api/hybrid/provenance-report', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }),

  getNasConfig: () =>
    request<{
      ok: boolean;
      platform: string;
      tiers: Array<{ id: string; folder: string; zh: string; en: string; subdirs: string[] }>;
      config: {
        pathMappings: Array<{
          id: string;
          label: string;
          mac: string;
          win: string;
          linux: string;
          enabled: boolean;
        }>;
        watchFolders: Array<{
          id: string;
          label: string;
          path: string;
          autoProxy: boolean;
          enabled: boolean;
          lastScannedAt?: string | null;
          lastFileCount?: number;
        }>;
        proxyPreset: { height: number; crf: number; preset: string; outputSubdir: string };
      };
    }>('/api/nas/config'),

  saveNasConfig: (patch: {
    pathMappings?: Array<{
      id?: string;
      label: string;
      mac: string;
      win: string;
      linux: string;
      enabled?: boolean;
    }>;
    watchFolders?: Array<{
      id?: string;
      label?: string;
      path: string;
      autoProxy?: boolean;
      enabled?: boolean;
    }>;
    proxyPreset?: { height?: number; crf?: number; preset?: string; outputSubdir?: string };
  }) =>
    request<{ ok: boolean; platform: string; config: any }>('/api/nas/config', {
      method: 'POST',
      body: JSON.stringify(patch),
    }),

  translateNasPath: (payload: { path: string; targetPlatform?: string; pathMappings?: any[] }) =>
    request<{
      ok: boolean;
      result: {
        matched: boolean;
        original: string;
        sourcePlatform?: string;
        targetPlatform: string;
        mappingLabel?: string;
        fsPath: string;
        translatedPath: string;
      };
    }>('/api/nas/translate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  initNasStudioTree: (payload: {
    rootPath: string;
    showName?: string;
    autoMountRawPlates?: boolean;
    autoMountSkills?: boolean;
    registerWatchFolder?: boolean;
  }) =>
    request<{
      ok: boolean;
      tree: {
        rootPath: string;
        skillsDir: string;
        rawPlatesDir: string;
        proxiesDir: string;
        aiVfxDir: string;
        deliverablesDir: string;
        createdCount: number;
        existingCount: number;
      };
      mountedRawFolder?: any;
      mountedSkillsDir?: boolean;
      config: any;
    }>('/api/nas/init-tree', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  scanNasWatchFolder: (payload: {
    folderPath: string;
    proxyOutputDir?: string;
    generateProxies?: boolean;
    probeMetadata?: boolean;
  }) =>
    request<{
      ok: boolean;
      scan: {
        folderPath: string;
        scannedAt: string;
        totalVideos: number;
        proxiesCreated: number;
        proxiesSkipped: number;
        items: Array<{
          name: string;
          absPath: string;
          relPath: string;
          sizeBytes: number;
          durationSec: number | null;
          width: number | null;
          height: number | null;
          fps: number;
          codec: string | null;
          timecode: string;
          proxyPath: string | null;
          proxyStatus: string;
        }>;
      };
      config: any;
    }>('/api/nas/watch/scan', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getConceptBoard: () =>
    request<{
      ok: boolean;
      categories: Array<{ id: string; zh: string; en: string }>;
      board: {
        pitchTitle: string;
        pitchLogline: string;
        paletteHex: string[];
        cards: Array<{
          id: string;
          category: 'mood' | 'location' | 'character' | 'lighting' | 'prop';
          title: string;
          imageUrl: string;
          note: string;
          locationTag: string;
          timeOfDay: string;
          colorHex: string;
          status: 'draft' | 'approved' | 'rejected';
          createdAt: string;
          updatedAt: string;
        }>;
        updatedAt: string;
      };
      assets: any[];
    }>('/api/concept-board'),

  saveConceptBoardMeta: (patch: { pitchTitle?: string; pitchLogline?: string; paletteHex?: string[] }) =>
    request<{ ok: boolean; board: any; state: WorkspaceState }>('/api/concept-board/meta', {
      method: 'POST',
      body: JSON.stringify(patch),
    }),

  addConceptCard: (payload: {
    category: string;
    title: string;
    imageUrl?: string;
    note?: string;
    locationTag?: string;
    timeOfDay?: string;
    colorHex?: string;
  }) =>
    request<{ ok: boolean; card: any; board: any; state: WorkspaceState }>('/api/concept-board/cards', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateConceptCard: (cardId: string, patch: Record<string, any>) =>
    request<{ ok: boolean; card: any; board: any; state: WorkspaceState }>(
      `/api/concept-board/cards/${encodeURIComponent(cardId)}`,
      { method: 'PATCH', body: JSON.stringify(patch) }
    ),

  deleteConceptCard: (cardId: string) =>
    request<{ ok: boolean; board: any; state: WorkspaceState }>(
      `/api/concept-board/cards/${encodeURIComponent(cardId)}`,
      { method: 'DELETE' }
    ),

  promoteConceptCard: (cardId: string, kindOverride?: string) =>
    request<{
      ok: boolean;
      created?: boolean;
      asset?: AssetCard;
      card?: any;
      board?: any;
      state?: WorkspaceState;
      error?: string;
    }>(`/api/concept-board/cards/${encodeURIComponent(cardId)}/promote`, {
      method: 'POST',
      body: JSON.stringify({ kindOverride }),
    }),

  recordAssetLookdevVersion: (
    assetId: string,
    payload: { imageUrl?: string; prompt?: string; note?: string; approveAndLock?: boolean }
  ) =>
    request<{ ok: boolean; version: any; asset: any; state: WorkspaceState }>(
      `/api/assets/${encodeURIComponent(assetId)}/lookdev-version`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  approveAssetLookdevVersion: (assetId: string, versionId: string, lockAsset = true) =>
    request<{ ok: boolean; approved: any; asset: any; state: WorkspaceState }>(
      `/api/assets/${encodeURIComponent(assetId)}/lookdev-approve`,
      { method: 'POST', body: JSON.stringify({ versionId, lockAsset }) }
    ),

  getGroupedStripboard: (episodeId?: string) =>
    request<{
      ok: boolean;
      episodeCode: string;
      stripboard: {
        totalBlocks: number;
        totalShots: number;
        groups: Array<{
          order: number;
          id: string;
          location: string;
          intExt: string;
          dayNight: string;
          setupType: string;
          needsGreenScreen: boolean;
          needsGrayBall: boolean;
          shotCount: number;
          totalDurationSec: number;
          cast: string[];
          lenses: string[];
          shots: Array<{
            id: string;
            code: string;
            title: string;
            durationSec: number;
            productionMode: string;
            vfxOp: string;
            slateTake: string;
            logColorSpace: string;
            hasCleanPlate: boolean;
            hasGrayBall: boolean;
            ownership: string;
          }>;
        }>;
        csv: string;
        markdown: string;
      };
    }>(`/api/stripboard/grouped${episodeId ? `?episodeId=${encodeURIComponent(episodeId)}` : ''}`),

  getLanReviewSessions: () =>
    request<{
      ok: boolean;
      lanIps: Array<{ interface: string; address: string }>;
      sessions: Array<{
        token: string;
        pin: string;
        projectTitle: string;
        episodeCode: string;
        lanUrl: string;
        localUrl: string;
        expiresAt: string;
        noteCount: number;
      }>;
    }>('/api/lan-review/session'),

  startLanReviewSession: (payload?: {
    episodeId?: string;
    pin?: string;
    ttlMinutes?: number;
    watermarkEnabled?: boolean;
    watermarkLabel?: string;
  }) =>
    request<{ ok: boolean; session: any; sessions: any[] }>('/api/lan-review/session/start', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }),

  stopLanReviewSession: (token?: string) =>
    request<{ ok: boolean; revoked: number; sessions: any[] }>('/api/lan-review/session/stop', {
      method: 'POST',
      body: JSON.stringify({ token }),
    }),

  exportNleMarkers: (payload?: { episodeId?: string; fps?: number }) =>
    request<{
      ok: boolean;
      exported: any;
      markers: { count: number; fps: number; resolveCsv: string; edl: string; markers: any[] };
    }>('/api/review/export-markers', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }),

  abortAgentChat: () =>
    authFetch('/api/agent/chat/abort', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    }).catch(() => undefined),

  subscribeEvents: (
    onWorkspace: (
      state: WorkspaceState,
      reason: string,
      meta?: {
        actor?: string;
        toolName?: string;
        touchedNodeIds?: string[];
        revision?: number;
      }
    ) => void
  ) => {
    let closed = false;
    let es: EventSource | null = null;

    const connect = () => {
      if (closed) return;
      es = new EventSource('/api/events');
      es.addEventListener('workspace', (evt) => {
        try {
          const parsed = JSON.parse((evt as MessageEvent).data) as {
            reason: string;
            state: WorkspaceState;
            actor?: string;
            toolName?: string;
            touchedNodeIds?: string[];
            revision?: number;
          };
          onWorkspace(parsed.state, parsed.reason, {
            actor: parsed.actor,
            toolName: parsed.toolName,
            touchedNodeIds: parsed.touchedNodeIds,
            revision: parsed.revision,
          });
        } catch {
          // ignore
        }
      });
    };

    ensureStudioAuth().finally(connect);

    return () => {
      closed = true;
      es?.close();
    };
  },
};
