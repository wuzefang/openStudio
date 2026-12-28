import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  ChevronDown,
  Clapperboard,
  Download,
  Film,
  FolderOpen,
  Globe,
  Home,
  Moon,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Terminal,
  Users,
} from 'lucide-react';
import { api, type AgentStreamEvent } from './api';
import { useI18n } from './i18n';
import { AppleSelect } from './components/AppleSelect';
import { AssetsRoom, type AssetsSubTab } from './components/AssetsRoom';
import { CodeMotionModal } from './components/CodeMotionModal';
import {
  DirectorAgentPanel,
  type AgentLiveStep,
  type LocalCliAgentInfo,
} from './components/DirectorAgentPanel';
import { DirectorCanvas } from './components/DirectorCanvas';
import { DynamicIsland, type ActiveAgentPresence } from './components/DynamicIsland';
import { ExportManagerView } from './components/ExportManagerView';
import { HomeHub, type WorkspaceLensId } from './components/HomeHub';
import { McpQuickConnectModal } from './components/McpQuickConnectModal';
import { MediaPoolPanel, type MediaPoolFolder, type MediaPoolItem } from './components/MediaPoolPanel';
import { ReviewEditHub, type ReviewSubTab } from './components/ReviewEditHub';
import type { ReviewAnnotation, ReviewDiffItem } from './components/ReviewStudio';
import { ScriptRoom, type ScriptSubTab } from './components/ScriptRoom';
import { Stage3DModal } from './components/Stage3DModal';
import { StoryboardStudio } from './components/StoryboardStudio';
import { StudioSettingsModal, type SettingsTab } from './components/StudioSettingsModal';
import {
  CommandPaletteModal,
  TheatreModal,
  type PaletteCommand,
} from './components/TheatreAndPalette';
import { BatchQueueDrawer } from './components/BatchQueueDrawer';
import { BrandMark } from './components/BrandMark';
import { UpdateBanner } from './components/UpdateBanner';
import { WorkbenchCustomizerModal } from './components/WorkbenchCustomizerModal';
import { WORKBENCH_PRESETS, resolveProjectWorkbench } from './data/workbenchPresets';
import type {
  AgentConnector,
  AssetCard,
  CanvasNode,
  DirectorMode,
  ExportRecord,
  HubCatalog,
  LedgerSummary,
  McpManifest,
  ModelCapability,
  ModelRegistryState,
  NavSection,
  Shot,
  StorageStatusSummary,
  StripboardRow,
  ThemePreference,
  WorkbenchConfig,
  WorkbenchModuleId,
  WorkspaceState,
} from './types';

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function loadInitialThemePref(): ThemePreference {
  if (typeof window === 'undefined') return 'dark';
  try {
    const saved = window.localStorage.getItem('openstudio_theme');
    if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
  } catch {
    // ignore storage access issues
  }
  return 'dark';
}

const VALID_LENSES = new Set<WorkspaceLensId>([
  'free_canvas',
  'image_design',
  'audio_mv',
  'short_film',
  'short_drama',
  'cinema_series',
]);

const LENS_LABELS: Record<WorkspaceLensId, string> = {
  free_canvas: '自由画布',
  image_design: '生图设计',
  audio_mv: '音频 MV',
  short_film: '短片 TVC',
  short_drama: '短剧漫剧',
  cinema_series: '精品影视',
};

const SCRIPT_SECTIONS = new Set<NavSection>(['script', 'matrix', 'adapt', 'bible']);
const REVIEW_SECTIONS = new Set<NavSection>(['review', 'timeline']);

function resolveProjectLens(project?: { workspaceLens?: string; formatType?: string } | null): WorkspaceLensId {
  if (project?.workspaceLens && VALID_LENSES.has(project.workspaceLens as WorkspaceLensId)) {
    return project.workspaceLens as WorkspaceLensId;
  }
  const fmt = project?.formatType;
  if (fmt === 'free_canvas') return 'free_canvas';
  if (fmt === 'image_design') return 'image_design';
  if (fmt === 'audio_mv') return 'audio_mv';
  if (fmt === 'short_film') return 'short_film';
  if (fmt === 'cinema_series') return 'cinema_series';
  return 'short_drama';
}

function formatActorDisplay(actor: string): string {
  if (actor === 'mcp') return '外部 AI';
  if (actor === 'cli') return '本机 AI';
  if (actor === 'agent') return 'AI 助手';
  return actor;
}

export default function App() {
  const [catalog, setCatalog] = useState<HubCatalog | null>(null);
  const [models, setModels] = useState<ModelCapability[]>([]);
  const [stripboard, setStripboard] = useState<StripboardRow[]>([]);
  const [state, setState] = useState<WorkspaceState | null>(null);
  const [, setOpenTabs] = useState<Array<{ id: string; title: string }>>([]);
  const [error, setError] = useState<string | null>(null);
  const [themePref, setThemePref] = useState<ThemePreference>(loadInitialThemePref);
  const [resolvedTheme, setResolvedTheme] = useState<'light' | 'dark'>(() => {
    const pref = loadInitialThemePref();
    if (pref === 'light' || pref === 'dark') return pref;
    if (typeof window !== 'undefined' && window.matchMedia) {
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    return 'dark';
  });
  const [section, setSection] = useState<NavSection>('home');
  const [selectedShotId, setSelectedShotId] = useState<string | null>(null);
  const [selectedCanvasNodes, setSelectedCanvasNodes] = useState<CanvasNode[]>([]);

  useEffect(() => {
    setSelectedCanvasNodes([]);
    setSelectedShotId(null);
  }, [state?.project?.id, state?.project?.activeEpisodeId]);
  const [agentOpen, setAgentOpen] = useState(false);
  const [agentBusy, setAgentBusy] = useState(false);
  const [agentLiveSteps, setAgentLiveSteps] = useState<AgentLiveStep[]>([]);
  const [agentLiveVisionCount, setAgentLiveVisionCount] = useState(0);
  const [agentLiveReply, setAgentLiveReply] = useState('');
  const [agentLiveReasoning, setAgentLiveReasoning] = useState('');
  const [pendingTurnApproval, setPendingTurnApproval] = useState<{
    approvalId: string;
    tool: string;
    summary: string;
    argsPreview?: string;
  } | null>(null);
  const agentAbortRef = useRef<AbortController | null>(null);
  const [localAgents, setLocalAgents] = useState<LocalCliAgentInfo[]>([]);
  const [selectedLocalAgentId, setSelectedLocalAgentId] = useState<string>('');
  const [zenMode, setZenMode] = useState(false);
  const [agentPrefill, setAgentPrefill] = useState('');
  const [agentConfig, setAgentConfig] = useState<{
    provider: string;
    presetName?: string;
    baseUrl: string;
    model: string;
    hasApiKey: boolean;
    apiKeyMasked?: string;
    temperature?: number;
  } | null>(null);
  const [jobsOpen, setJobsOpen] = useState(false);
  const [theatreOpen, setTheatreOpen] = useState(false);
  const [stage3dOpen, setStage3dOpen] = useState(false);
  const [codeMotionOpen, setCodeMotionOpen] = useState(false);
  const codeMotionRenderedRef = useRef(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [mcpManifest, setMcpManifest] = useState<McpManifest | null>(null);
  const [mediaProviders, setMediaProviders] = useState<{
    image: any;
    video: any;
    audio: any;
    comfyui: any;
  } | null>(null);
  const [modelRegistry, setModelRegistry] = useState<ModelRegistryState | null>(null);
  const [storageStatus, setStorageStatus] = useState<StorageStatusSummary | null>(null);
  const [ledgerSummary, setLedgerSummary] = useState<LedgerSummary | null>(null);
  const [mediaPoolFolders, setMediaPoolFolders] = useState<MediaPoolFolder[]>([]);
  const [mediaPoolItems, setMediaPoolItems] = useState<MediaPoolItem[]>([]);
  const [mediaPoolLoading, setMediaPoolLoading] = useState(false);
  const [sharedAssets, setSharedAssets] = useState<AssetCard[]>([]);
  const [exportHistory, setExportHistory] = useState<ExportRecord[]>([]);
  const [exportsDir, setExportsDir] = useState<string>('');
  const [exportHistoryLoading, setExportHistoryLoading] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [lastExportPath, setLastExportPath] = useState<string | null>(null);
  const [lastExportDownloadUrl, setLastExportDownloadUrl] = useState<string | null>(null);
  const [lastExportedVideoUrl, setLastExportedVideoUrl] = useState<string | null>(null);
  const [, setShowSeriesModules] = useState(false);
  const [lastScriptSubTab, setLastScriptSubTab] = useState<ScriptSubTab>('script');
  const [assetsSubTab, setAssetsSubTab] = useState<AssetsSubTab>('assets');
  const [lastStoryboardView, setLastStoryboardView] = useState<'studio' | 'canvas'>('studio');
  const [lastReviewSubTab, setLastReviewSubTab] = useState<ReviewSubTab>('review');
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const projectMenuRef = useRef<HTMLDivElement | null>(null);
  const { lang, toggleLang, t } = useI18n();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('models');
  const [mcpModalOpen, setMcpModalOpen] = useState(false);
  const [workbenchModalOpen, setWorkbenchModalOpen] = useState(false);
  const [activeAgentPresence, setActiveAgentPresence] = useState<ActiveAgentPresence | null>(null);
  const [agentActiveNodeIds, setAgentActiveNodeIds] = useState<string[]>([]);
  const presenceTimerRef = useRef<number | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((text: string, durationMs = 3000) => {
    setToast(text);
    setTimeout(() => {
      setToast((prev) => (prev === text ? null : prev));
    }, durationMs);
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem('openstudio_theme', themePref);
    } catch {
      // ignore
    }
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    const apply = () => {
      const next = themePref === 'system' ? (mq?.matches ? 'dark' : 'light') : themePref;
      setResolvedTheme(next);
      document.documentElement.setAttribute('data-theme', next);
    };
    apply();
    mq?.addEventListener?.('change', apply);
    return () => mq?.removeEventListener?.('change', apply);
  }, [themePref]);

  const refreshCatalog = useCallback(async () => {
    const hub = await api.getHubCatalog();
    setCatalog(hub);
    return hub;
  }, []);

  const refreshStripboard = useCallback(async () => {
    const rows = await api.getStripboard();
    setStripboard(rows);
  }, []);

  const refreshStorageTelemetry = useCallback(async () => {
    const [stStatus, ledger, pool] = await Promise.all([
      api.getStorageStatus().catch(() => null),
      api.getLedgerSummary().catch(() => null),
      api.getMediaPool().catch(() => null),
    ]);
    if (stStatus) setStorageStatus(stStatus);
    if (ledger) setLedgerSummary(ledger);
    if (pool && pool.ok) {
      setMediaPoolFolders(pool.folders || []);
      setMediaPoolItems(pool.items || []);
    }
  }, []);

  const refreshMediaPool = useCallback(async () => {
    setMediaPoolLoading(true);
    try {
      const pool = await api.getMediaPool();
      if (pool && pool.ok) {
        setMediaPoolFolders(pool.folders || []);
        setMediaPoolItems(pool.items || []);
      }
    } finally {
      setMediaPoolLoading(false);
    }
  }, []);

  const refreshSharedAssets = useCallback(async () => {
    try {
      const res = await api.getSharedAssets();
      if (res && Array.isArray(res.assets)) setSharedAssets(res.assets);
    } catch {
      // ignore
    }
  }, []);

  const refreshExportHistory = useCallback(async () => {
    setExportHistoryLoading(true);
    try {
      const res = await api.getExportHistory();
      if (res && res.ok) {
        setExportHistory(res.exports || []);
        setExportsDir(res.exportsDir || '');
      }
    } catch {
      // ignore
    } finally {
      setExportHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!state?.project?.id) return;
    setExportHistory([]);
    void refreshExportHistory();
    void refreshMediaPool();
  }, [state?.project?.id, refreshExportHistory, refreshMediaPool]);

  useEffect(() => {
    let active = true;
    Promise.all([
      api.getHubCatalog(),
      api.getWorkspace(),
      api.getMcpManifest(),
      api.getModels(),
      api.getStripboard(),
      api.getAgentConfig().catch(() => null),
      api.getMediaProviders().catch(() => null),
      api.getModelRegistry().catch(() => null),
      api.getStorageStatus().catch(() => null),
      api.getLedgerSummary().catch(() => null),
      api.getMediaPool().catch(() => null),
      api.getLocalAgents().catch(() => null),
      api.getSharedAssets().catch(() => null),
      api.getExportHistory().catch(() => null),
    ])
      .then(([hub, ws, mcp, modelList, sb, agCfg, mediaCfg, registryCfg, stStatus, ledger, pool, localAgentsRes, sharedRes, expHistRes]) => {
        if (!active) return;
        setCatalog(hub);
        setState(ws);
        setMcpManifest(mcp);
        setModels(modelList);
        setStripboard(sb);
        if (agCfg) setAgentConfig(agCfg);
        if (mediaCfg) setMediaProviders(mediaCfg);
        if (registryCfg) setModelRegistry(registryCfg);
        if (stStatus) setStorageStatus(stStatus);
        if (ledger) setLedgerSummary(ledger);
        if (pool && pool.ok) {
          setMediaPoolFolders(pool.folders || []);
          setMediaPoolItems(pool.items || []);
        }
        if (localAgentsRes && Array.isArray(localAgentsRes.agents)) {
          setLocalAgents(localAgentsRes.agents);
        }
        if (sharedRes && Array.isArray(sharedRes.assets)) {
          setSharedAssets(sharedRes.assets);
        }
        if (expHistRes && expHistRes.ok) {
          setExportHistory(expHistRes.exports || []);
          setExportsDir(expHistRes.exportsDir || '');
        }
        setOpenTabs(hub.activeProjectId ? [{ id: hub.activeProjectId, title: ws.project.title }] : []);
        const ep = ws.episodes.find((e) => e.id === ws.project.activeEpisodeId) || ws.episodes[0];
        if (ep?.shots[0]) setSelectedShotId(ep.shots[0].id);
      })
      .catch((err) => {
        if (!active) return;
        setError(err?.message || '无法连接本地 OpenStudio 核心服务');
      });

    const unsub = api.subscribeEvents((nextState, reason, meta) => {
      if (!active) return;
      setState(nextState);
      if (reason === 'external_script_edit' || reason === 'external_memory_edit') {
        showToast('检测到外部编辑器修改了工作区文件，已实时同步');
      }
      if (meta?.actor && meta.actor !== 'human') {
        const actorLabel = formatActorDisplay(meta.actor);
        const toolName = meta.toolName || reason || 'workspace_sync';
        setActiveAgentPresence({
          actor: actorLabel,
          tool: toolName,
          label: meta.toolName ? `正在调用 ${meta.toolName}` : `正在协同更新 (${reason})`,
        });
        setAgentActiveNodeIds(Array.isArray(meta.touchedNodeIds) ? meta.touchedNodeIds : []);
        if (presenceTimerRef.current !== null) {
          window.clearTimeout(presenceTimerRef.current);
        }
        presenceTimerRef.current = window.setTimeout(() => {
          setActiveAgentPresence(null);
          setAgentActiveNodeIds([]);
          presenceTimerRef.current = null;
        }, 4500);
      }
    });

    return () => {
      active = false;
      if (presenceTimerRef.current !== null) {
        window.clearTimeout(presenceTimerRef.current);
        presenceTimerRef.current = null;
      }
      unsub();
    };
  }, [showToast]);

  const activeEpisode = useMemo(() => {
    if (!state) return null;
    return state.episodes.find((e) => e.id === state.project.activeEpisodeId) || state.episodes[0];
  }, [state]);

  const handleOpenProject = useCallback(
    async (projectId: string, targetSection?: NavSection) => {
      try {
        const res = await api.openProject(projectId);
        setState(res.state);
        setCatalog((prev) =>
          prev ? { ...prev, activeProjectId: res.activeProjectId, projects: res.projects } : prev
        );
        setOpenTabs((prev) => {
          if (prev.some((t) => t.id === projectId)) {
            return prev.map((t) => (t.id === projectId ? { id: projectId, title: res.state.project.title } : t));
          }
          return [...prev, { id: projectId, title: res.state.project.title }];
        });
        const ep = res.state.episodes[0];
        setSelectedShotId(ep?.shots[0]?.id || null);
        setShowSeriesModules(false);
        setLastExportedVideoUrl(null);
        setLastExportDownloadUrl(null);
        void refreshStripboard();
        void refreshStorageTelemetry();
        void refreshMediaPool();
        void refreshExportHistory();
        const nextWb = resolveProjectWorkbench(res.state.project);
        setSidebarCollapsed(Boolean(nextWb.compactSidebar));
        setSection(targetSection || (nextWb.defaultModule as NavSection));
        showToast(`已打开项目《${res.state.project.title}》`);
      } catch (err) {
        showToast(`打开项目失败：${(err as Error).message || '请稍后重试'}`);
      }
    },
    [refreshExportHistory, refreshMediaPool, refreshStorageTelemetry, refreshStripboard, showToast]
  );

  const handleCreateProject = useCallback(
    async (payload: {
      title: string;
      blank?: boolean;
      targetEpisodes?: number;
      templateId?: string;
      aspectRatio?: string;
      formatType?: string;
      workspaceLens?: string;
      workbenchConfig?: WorkbenchConfig;
      logline?: string;
      importedText?: string;
      importedMediaFile?: File;
    }) => {
      if (payload.importedMediaFile) {
        const file = payload.importedMediaFile;
        const mime = (file.type || '').toLowerCase();
        const lowerName = file.name.toLowerCase();
        const mediaKind: 'image' | 'video' | 'audio' =
          mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/.test(lowerName)
            ? 'image'
            : mime.startsWith('audio/') || /\.(mp3|wav|m4a|ogg|flac|aac|opus)$/.test(lowerName)
              ? 'audio'
              : 'video';
        const autoLens: WorkspaceLensId =
          payload.workspaceLens && VALID_LENSES.has(payload.workspaceLens as WorkspaceLensId)
            ? (payload.workspaceLens as WorkspaceLensId)
            : mediaKind === 'image'
              ? 'image_design'
              : mediaKind === 'audio'
                ? 'audio_mv'
                : 'free_canvas';
        const baseName = file.name.replace(/\.[^.]+$/, '') || '本地媒体工程';
        const aspect = payload.aspectRatio || (mediaKind === 'image' ? '1:1' : '16:9');
        const res = await api.createProject({
          title: payload.title || baseName,
          blank: true,
          targetEpisodes: 1,
          aspectRatio: aspect,
          formatType: autoLens,
          workspaceLens: autoLens,
          logline: payload.logline || `从本地文件 ${file.name} 直接创建的创作工程`,
        });
        const added = await api.addCanvasNode({
          type: mediaKind,
          title: baseName,
          subtitle: `本地导入 · ${file.name}`,
          x: 240,
          y: 180,
          ownership: 'external_import',
          status: 'done',
          data: {
            aspectRatio: aspect,
          },
        });
        const base64 = await readFileAsBase64(file);
        const uploadedState = await api.uploadCanvasNodeMedia(added.node.id, file.name, base64);
        setState(uploadedState);
        setCatalog((prev) =>
          prev ? { ...prev, activeProjectId: res.projectId, projects: res.projects } : prev
        );
        setOpenTabs((prev) => [...prev, { id: res.projectId, title: uploadedState.project.title }]);
        setSelectedShotId(null);
        setShowSeriesModules(false);
        setLastExportedVideoUrl(null);
        setLastExportDownloadUrl(null);
        void refreshStorageTelemetry();
        setSection('canvas');
        showToast(`已导入 ${file.name} 至《${uploadedState.project.title}》，直达无限创作画布`);
        return;
      }

      const requestedLens = payload.workspaceLens || payload.formatType;
      const res = await api.createProject({
        title: payload.title,
        blank: payload.blank,
        targetEpisodes: payload.targetEpisodes,
        templateId: payload.templateId,
        aspectRatio: payload.aspectRatio,
        formatType: payload.formatType || requestedLens,
        workspaceLens: requestedLens,
        workbenchConfig: payload.workbenchConfig,
        logline: payload.logline,
        importedText: payload.importedText,
      });
      setState(res.state);
      setCatalog((prev) =>
        prev ? { ...prev, activeProjectId: res.projectId, projects: res.projects } : prev
      );
      setOpenTabs((prev) => [...prev, { id: res.projectId, title: res.state.project.title }]);
      const ep = res.state.episodes[0];
      setSelectedShotId(ep?.shots[0]?.id || null);
      setShowSeriesModules(false);
      setLastExportedVideoUrl(null);
      setLastExportDownloadUrl(null);
      void refreshStripboard();
      void refreshStorageTelemetry();
      const createdWb = resolveProjectWorkbench(res.state.project);
      setSidebarCollapsed(Boolean(createdWb.compactSidebar));
      const targetView: NavSection = payload.importedText
        ? 'script'
        : (createdWb.defaultModule as NavSection);
      setSection(targetView);
      showToast(
        payload.importedText
          ? `已导入剧本至《${res.state.project.title}》`
          : payload.blank !== false && !payload.templateId
            ? `已新建自由项目《${res.state.project.title}》（可随时自定义工作台）`
            : `已按模板创建《${res.state.project.title}》`
      );
    },
    [refreshStorageTelemetry, refreshStripboard, showToast]
  );

  const handleLinkExternalFolder = useCallback(
    async (payload: { folderPath: string; title?: string; workspaceLens?: string }) => {
      const res = await api.linkExternalFolder(payload);
      setState(res.state);
      setCatalog((prev) =>
        prev ? { ...prev, activeProjectId: res.projectId, projects: res.projects } : prev
      );
      void refreshCatalog();
      setOpenTabs((prev) => {
        if (prev.some((t) => t.id === res.projectId)) {
          return prev.map((t) =>
            t.id === res.projectId ? { id: res.projectId, title: res.state.project.title } : t
          );
        }
        return [...prev, { id: res.projectId, title: res.state.project.title }];
      });
      const ep = res.state.episodes[0];
      setSelectedShotId(ep?.shots[0]?.id || null);
      setShowSeriesModules(false);
      setLastExportedVideoUrl(null);
      setLastExportDownloadUrl(null);
      void refreshStripboard();
      void refreshStorageTelemetry();
      setSection('canvas');
      showToast(`已链接本地目录《${res.state.project.title}》，直达无限创作画布`);
    },
    [refreshCatalog, refreshStorageTelemetry, refreshStripboard, showToast]
  );

  const handleCreateFromNle = useCallback(
    async (payload: {
      fileName: string;
      content: string;
      title?: string;
      aspectRatio?: string;
      nasRootPath?: string;
    }) => {
      const res = await api.createProjectFromNle(payload);
      setState(res.state);
      setCatalog((prev) =>
        prev ? { ...prev, activeProjectId: res.projectId, projects: res.projects } : prev
      );
      void refreshCatalog();
      setOpenTabs((prev) => {
        if (prev.some((t) => t.id === res.projectId)) {
          return prev.map((t) =>
            t.id === res.projectId ? { id: res.projectId, title: res.state.project.title } : t
          );
        }
        return [...prev, { id: res.projectId, title: res.state.project.title }];
      });
      const ep = res.state.episodes[0];
      setSelectedShotId(ep?.shots[0]?.id || null);
      setShowSeriesModules(false);
      setLastExportedVideoUrl(null);
      setLastExportDownloadUrl(null);
      void refreshStripboard();
      void refreshStorageTelemetry();
      setSection('studio');
      showToast(
        `已直入 ${res.format.toUpperCase()} 粗剪《${res.state.project.title}》（${res.importedCount} 镜${res.nasRemappedCount ? ` · NAS 自动映射 ${res.nasRemappedCount} 路径` : ''}）`
      );
    },
    [refreshCatalog, refreshStorageTelemetry, refreshStripboard, showToast]
  );

  const handleDeleteProject = useCallback(
    async (projectId: string) => {
      const target = catalog?.projects.find((p) => p.id === projectId);
      const isLinked = Boolean(target?.isLinked);
      const res = await api.deleteProject(projectId, isLinked ? true : undefined);
      setState(res.state);
      setCatalog((prev) =>
        prev ? { ...prev, activeProjectId: res.activeProjectId, projects: res.projects } : prev
      );
      setOpenTabs((prev) => prev.filter((t) => t.id !== projectId));
      if (!res.projects || res.projects.length === 0) {
        setSection('home');
      }
      void refreshStorageTelemetry();
      showToast(isLinked ? '已取消本地目录链接，原磁盘文件保留完好' : '已删除本地项目目录');
    },
    [catalog, refreshStorageTelemetry, showToast]
  );

  const handleSearchGlobalAssets = useCallback(
    (q: string, kind: string) => api.searchGlobalAssets(q, kind),
    []
  );

  const handleImportGlobalAsset = useCallback(
    async (sourceProjectId: string, assetId: string) => {
      const res = await api.importGlobalAsset(sourceProjectId, assetId);
      const nextState =
        res && typeof res === 'object' && 'state' in res && (res as { state?: WorkspaceState }).state
          ? (res as { state: WorkspaceState }).state
          : (res as WorkspaceState);
      if (nextState && nextState.project) {
        setState(nextState);
      }
      void refreshStorageTelemetry();
      showToast('已从跨项目全局资产库复用至本项目');
    },
    [refreshStorageTelemetry, showToast]
  );

  const handleRebuildStorageIndex = useCallback(async () => {
    const res = await api.rebuildStorageIndex();
    if (res.status) {
      setStorageStatus(res.status);
    }
    if (Array.isArray(res.projects)) {
      setCatalog((prev) => (prev ? { ...prev, projects: res.projects } : prev));
    }
    const ledger = await api.getLedgerSummary().catch(() => null);
    if (ledger) setLedgerSummary(ledger);
    showToast('已完成全量项目扫描与 SQLite WAL 索引重建');
  }, [showToast]);

  const mediaPoolProps = useMemo(
    () => ({
      folders: mediaPoolFolders,
      items: mediaPoolItems,
      loading: mediaPoolLoading,
      onRefresh: refreshMediaPool,
      onMountFolder: async (folderPath: string, label?: string) => {
        const res = await api.mountMediaPoolFolder(folderPath, label);
        await refreshMediaPool();
        showToast(`已挂载本地素材目录「${res.folder?.label || folderPath}」（索引 ${res.items?.length || 0} 个文件）`);
      },
      onUnmountFolder: async (folderId: string) => {
        await api.unmountMediaPoolFolder(folderId);
        await refreshMediaPool();
        showToast('已解除目录挂载（磁盘原文件未做任何删除）');
      },
      onRescanFolder: async (folderId: string) => {
        const res = await api.rescanMediaPoolFolder(folderId);
        await refreshMediaPool();
        showToast(`目录重新扫描完成（共 ${res.items?.length || 0} 个素材）`);
      },
      onCheckOnline: async () => {
        const res = await api.checkMediaPoolOnline();
        setMediaPoolFolders(res.folders || []);
        setMediaPoolItems(res.items || []);
        showToast(
          res.offlineCount > 0
            ? `断链检测完成：${res.onlineCount} 在线，${res.offlineCount} 个素材离线（请点击 Relink 重连）`
            : `断链检测完成：全部 ${res.onlineCount} 个本地素材在线`
        );
      },
      onRelinkFolder: async (folderId: string, newFolderPath: string) => {
        const res = await api.relinkMediaPoolFolder(folderId, newFolderPath);
        await refreshMediaPool();
        showToast(`重连完成：已恢复 ${res.relinkedCount} 个素材在线`);
      },
      onStreamUploadFiles: async (files: File[]) => {
        let count = 0;
        for (const f of files) {
          await api.uploadBinaryMediaStream(f);
          count++;
        }
        await refreshMediaPool();
        showToast(`已通过 GB 级二进制流完成 ${count} 个大文件入池`);
      },
      onAddItemsToCanvas: async (items: MediaPoolItem[]) => {
        let x = 220;
        let y = 140;
        for (const it of items) {
          const nodeType =
            it.kind === 'video'
              ? 'video'
              : it.kind === 'audio'
                ? 'audio'
                : it.kind === 'image'
                  ? 'image'
                  : 'text';
          const res = await api.addCanvasNode({
            type: nodeType,
            title: it.name.replace(/\.[^.]+$/, ''),
            subtitle: `本地零拷贝 · ${it.ext.toUpperCase()}`,
            x,
            y,
            ownership: 'external_import',
            status: 'done',
            data: {
              previewUrl: it.kind === 'video' ? it.streamUrl : it.kind === 'image' ? it.streamUrl : '',
              fileUrl: it.kind === 'audio' || it.kind === 'video' ? it.streamUrl : undefined,
              durationSec: it.durationSec || undefined,
              mediaPoolItemId: it.id,
              localAbsPath: it.absPath,
            } as any,
          });
          setState(res.state);
          x += 340;
          if (x > 1100) {
            x = 220;
            y += 280;
          }
        }
        setSection('canvas');
        showToast(`已零拷贝载入 ${items.length} 个本地素材至无限创作画布`);
      },
      onImportItemsAsAssets: async (items: MediaPoolItem[]) => {
        let imported = 0;
        for (const it of items) {
          const kind = it.kind === 'audio' ? 'voice' : 'scene';
          const next = await api.createAsset({
            name: it.name.replace(/\.[^.]+$/, ''),
            kind,
            role: `本地媒体池导入 · ${it.relPath}`,
            visualAnchor: `本地素材 ${it.name}`,
            previewUrl: it.thumbUrl || it.streamUrl,
            ownership: 'user_edited',
          });
          setState(next);
          imported++;
        }
        showToast(`已将 ${imported} 个本地素材批量纳入项目资产库`);
      },
      onImportDocumentItem: async (item: MediaPoolItem) => {
        const res = await api.importMediaPoolDocument(item.id);
        if (res.state) setState(res.state);
        void refreshStripboard();
        showToast(res.note || `已解析并导入 ${item.name}`);
      },
    }),
    [mediaPoolFolders, mediaPoolItems, mediaPoolLoading, refreshMediaPool, refreshStripboard, showToast]
  );

  const handleModeChange = useCallback(
    async (mode: DirectorMode) => {
      const next = await api.setMode(mode);
      setState(next);
      setAgentOpen(mode !== 'manual');
    },
    []
  );

  const openSettings = useCallback((tab: SettingsTab = 'models') => {
    setProjectMenuOpen(false);
    setSettingsTab(tab);
    setSettingsOpen(true);
  }, []);

  const handlePromoteAssetToShared = useCallback(
    async (assetId: string) => {
      const res = await api.promoteAssetToShared(assetId);
      if (res.state) setState(res.state);
      if (Array.isArray(res.sharedAssets)) setSharedAssets(res.sharedAssets);
      showToast('已发布至系统共享库，全系统项目均可复用');
    },
    [showToast]
  );

  const handleUseSharedAsset = useCallback(
    async (sharedId: string, mode: 'reference' | 'fork' = 'reference') => {
      const res = await api.useSharedAsset(sharedId, mode);
      if (res.state) setState(res.state);
      showToast(
        mode === 'fork'
          ? '已复制为本项目独享资产（修改不影响系统共享库）'
          : '已引用系统共享资产至本项目'
      );
    },
    [showToast]
  );

  const handleCreateSharedAsset = useCallback(
    async (asset: Partial<AssetCard>) => {
      const res = await api.saveSharedAsset(asset);
      if (Array.isArray(res.assets)) setSharedAssets(res.assets);
      showToast('已存入系统共享资产库');
    },
    [showToast]
  );

  const handleDeleteSharedAsset = useCallback(
    async (sharedId: string) => {
      const res = await api.deleteSharedAsset(sharedId);
      if (Array.isArray(res.assets)) setSharedAssets(res.assets);
      showToast('已从系统共享库移除');
    },
    [showToast]
  );

  useEffect(() => {
    if (section === 'exports') {
      void refreshExportHistory();
    } else if (section === 'assets') {
      void refreshSharedAssets();
    }
  }, [section, state?.project?.id, refreshExportHistory, refreshSharedAssets]);

  const handleAskAgentWithPrompt = useCallback((prefillPrompt: string) => {
    setAgentOpen(true);
    setAgentPrefill(prefillPrompt);
  }, []);

  const handleUploadScriptFile = useCallback(
    async (file: File, opts: { splitEpisodes: boolean; autoUnderstand: boolean }) => {
      showToast(`正在解析剧本《${file.name}》…`);
      const dataBase64 = await readFileAsBase64(file);
      const res = await api.uploadScriptPipeline({
        fileName: file.name,
        dataBase64,
        splitEpisodes: opts.splitEpisodes,
        autoUnderstand: opts.autoUnderstand,
      });
      if (!res.ok) {
        throw new Error(res.error || '剧本上传解析失败');
      }
      if (res.state) setState(res.state);
      void refreshStripboard();
      void refreshCatalog();
      showToast(
        res.summary ||
          `已解析《${file.name}》：拆分 ${res.episodesCount ?? 1} 集 · ${res.totalScenes ?? 0} 场顺场表`
      );
    },
    [refreshCatalog, refreshStripboard, showToast]
  );

  const handleIngestCurrentScript = useCallback(
    async (rawText: string, opts: { splitEpisodes: boolean; autoUnderstand: boolean }) => {
      showToast('正在进行剧本理解、自动分集与顺场表拆解…');
      const res = await api.uploadScriptPipeline({
        fileName: 'script.md',
        rawText,
        splitEpisodes: opts.splitEpisodes,
        autoUnderstand: opts.autoUnderstand,
      });
      if (!res.ok) {
        throw new Error(res.error || '剧本理解失败');
      }
      if (res.state) setState(res.state);
      void refreshStripboard();
      void refreshCatalog();
      showToast(
        res.summary ||
          `剧本理解完成：${res.episodesCount ?? 1} 集 · ${res.totalScenes ?? 0} 场（${res.usedAi ? 'AI 语义理解' : '本地结构化拆解'}）`
      );
    },
    [refreshCatalog, refreshStripboard, showToast]
  );

  const handleExtractAssetsPipeline = useCallback(
    async (scope: 'episode' | 'all' = 'episode') => {
      showToast(scope === 'all' ? '正在从全剧剧本抽取角色/场景/道具资产…' : '正在从本集剧本抽取资产…');
      const res = await api.extractAssetsPipeline({ scope });
      if (!res.ok) {
        throw new Error(res.error || '资产抽取失败');
      }
      if (res.state) setState(res.state);
      const lockNote = res.skippedLockedCount ? `（保护 ${res.skippedLockedCount} 项已锁定资产）` : '';
      showToast(`已抽取并新增 ${res.addedCount ?? 0} 项资产${lockNote}`);
    },
    [showToast]
  );

  const handleGenerateStoryboardPipeline = useCallback(
    async (opts: { syncToCanvas?: boolean } = { syncToCanvas: true }) => {
      showToast('正在按场次逐场精拆并校验台词覆盖率…');
      const res = await api.compileStoryboardEpisode({
        syncToCanvas: opts.syncToCanvas !== false,
      });
      if (res.state) setState(res.state);
      if (!res.ok) {
        throw new Error(res.error || '逐场分镜编译失败');
      }
      void refreshStripboard();
      const cov = res.audit ? ` · 台词覆盖 ${Math.round((res.audit.dialogueCoverageRate ?? 1) * 100)}%` : '';
      const lockNote = res.skippedLockedCount ? `（保留 ${res.skippedLockedCount} 个锁定镜头）` : '';
      showToast(
        res.summary ||
          `已逐场编译 ${res.createdShotsCount ?? 0} 个镜头${cov}${lockNote}`
      );
    },
    [refreshStripboard, showToast]
  );

  const handleBatchGenerateVideoPipeline = useCallback(
    async (kind: 'image' | 'video' = 'video', shotIds?: string[]) => {
      const res = await api.batchGenerateVideoPipeline({
        kind,
        ...(shotIds && shotIds.length > 0 ? { shotIds } : {}),
        concurrency: 3,
      });
      if (res.state) setState(res.state);
      if (res.needsProviderConfig) {
        showToast(
          res.error || '尚未配置生图/生视频模型，已为你打开「1 分钟快速接入」',
          4500
        );
        openSettings('models');
        return;
      }
      if (!res.ok) {
        showToast(res.error || `批量${kind === 'image' ? '出关键帧' : '转视频'}执行失败`);
        return;
      }
      setJobsOpen(true);
      const label = kind === 'image' ? '关键静帧' : '镜头视频';
      const skipNote = res.skippedLockedCount ? ` · 已保护 ${res.skippedLockedCount} 个锁定镜` : '';
      const failNote = res.failedCount ? ` · ${res.failedCount} 个失败可重试` : '';
      showToast(`并发生成完成：成功 ${res.succeededCount ?? res.count ?? 0} 个${label}${skipNote}${failNote}`);
    },
    [openSettings, showToast]
  );

  useEffect(() => {
    if (section === 'script' || section === 'matrix' || section === 'adapt') {
      setLastScriptSubTab(section);
    } else if (section === 'studio' || section === 'canvas') {
      setLastStoryboardView(section);
    } else if (REVIEW_SECTIONS.has(section)) {
      setLastReviewSubTab(section as ReviewSubTab);
    }
  }, [section]);

  useEffect(() => {
    if (!projectMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (projectMenuRef.current && projectMenuRef.current.contains(t)) {
        return;
      }
      setProjectMenuOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setProjectMenuOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [projectMenuOpen]);

  const handleSelectConnector = useCallback(
    async (connector: AgentConnector) => {
      const next = await api.setAgentConnector(connector);
      setState(next);
      showToast(`已切换开放驱动连接器为 ${connector.toUpperCase()}`);
    },
    [showToast]
  );

  const handleUndo = useCallback(async () => {
    const next = await api.undo();
    setState(next);
    showToast('已撤销上一步变更');
  }, [showToast]);

  const handleRedo = useCallback(async () => {
    const next = await api.redo();
    setState(next);
    showToast('已重做变更');
  }, [showToast]);

  const handleCreateShot = useCallback(async () => {
    const res = await api.createShot({});
    setState(res.state);
    setSelectedShotId(res.shot.id);
    showToast(`已新建自由镜头 ${res.shot.code}`);
  }, [showToast]);

  const handleSwitchEpisode = useCallback(
    async (episodeId: string, targetSection?: NavSection) => {
      const next = await api.switchEpisode(episodeId);
      setState(next);
      const ep = next.episodes.find((e) => e.id === episodeId);
      if (ep?.shots[0]) setSelectedShotId(ep.shots[0].id);
      if (targetSection) setSection(targetSection);
      showToast(`已切换至 ${ep?.code || ''}（画布与多轨已就绪）`);
    },
    [showToast]
  );

  const handleExportDeliverable = useCallback(
    async (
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
    ) => {
      showToast(`正在导出 ${format.toUpperCase()}…`);
      const res = await api.exportDeliverable(format, options);
      if (res.state) setState(res.state);
      const result = res.result || {};
      const outPath = result.path || result.filePath || null;
      const dlUrl = result.downloadUrl || null;
      if (outPath) setLastExportPath(outPath);
      if (dlUrl) {
        setLastExportDownloadUrl(dlUrl);
        if (format === 'ffmpeg' && /\.mp4($|\?)/i.test(dlUrl)) {
          setLastExportedVideoUrl(dlUrl);
        }
      }
      if (result.ok === false && result.error) {
        showToast(`导出提示：${result.error}`);
      } else {
        showToast(
          result.note || (outPath ? `已导出至 ${outPath}` : `已完成 ${format.toUpperCase()} 导出`)
        );
      }
      return {
        ok: result.ok !== false,
        path: outPath || undefined,
        downloadUrl: dlUrl || undefined,
        note: result.note || result.error,
        error: result.error,
      };
    },
    [showToast]
  );

  const handleExport = useCallback(
    async (format: 'jianying' | 'fcpxml' | 'ffmpeg' | 'bible_pack') => {
      await handleExportDeliverable(format);
    },
    [handleExportDeliverable]
  );

  const handleRefreshLocalAgents = useCallback(async () => {
    const [agentsRes, modelList] = await Promise.all([
      api.getLocalAgents(true),
      api.getModels().catch(() => null),
    ]);
    if (agentsRes && Array.isArray(agentsRes.agents)) {
      setLocalAgents(agentsRes.agents);
    }
    if (Array.isArray(modelList)) {
      setModels(modelList);
    }
    const count = (agentsRes?.agents || []).filter((a) => a.installed).length;
    showToast(`本机 Coding Agent 探测完成：${count} 个已就绪`);
  }, [showToast]);

  const handleSyncLocalAgentMcp = useCallback(
    async (agentId: string, action: 'connect' | 'disconnect') => {
      const res = await api.syncLocalAgentMcp(agentId, action);
      if (res && Array.isArray(res.agents)) {
        setLocalAgents(res.agents);
      }
      if (!res?.ok) {
        throw new Error(res?.message || '同步本机 MCP 配置失败');
      }
      showToast(res.message || (action === 'connect' ? '已写入 Auteur MCP 配置' : '已移除 Auteur MCP 配置'));
    },
    [showToast]
  );

  const handleTestLocalAgent = useCallback((agentId: string) => api.testLocalAgent(agentId), []);

  const handleStopAgent = useCallback(() => {
    agentAbortRef.current?.abort();
    void api.abortAgentChat();
  }, []);

  const handleResolveTurnApproval = useCallback(
    async (approvalId: string, approve: boolean) => {
      try {
        const res = await api.resolveApproval(approvalId, approve);
        if (res?.state && res.state.project) {
          setState(res.state);
        }
        setPendingTurnApproval((cur) => (cur?.approvalId === approvalId ? null : cur));
      } catch (err) {
        showToast(`审批操作失败：${(err as Error).message}`);
      }
    },
    [showToast]
  );

  const handleChatAgent = useCallback(
    async (prompt: string) => {
      const controller = new AbortController();
      agentAbortRef.current = controller;
      setAgentBusy(true);
      setAgentLiveVisionCount(0);
      setAgentLiveReply('');
      setAgentLiveReasoning('');
      setPendingTurnApproval(null);
      setAgentLiveSteps([
        {
          id: `init-${Date.now()}`,
          phase: 'thinking',
          summary: '正在读取画布上下文与工作区状态…',
          status: 'running',
        },
      ]);

      const onStreamProgress = (evt: AgentStreamEvent) => {
        if (typeof evt.visionCount === 'number' && evt.visionCount > 0) {
          setAgentLiveVisionCount(evt.visionCount);
        }

        const kind = evt.type || evt.phase || 'thinking';
        if (kind === 'turn_start') {
          return;
        }
        if (kind === 'done') {
          setPendingTurnApproval(null);
          setAgentLiveSteps((prev) =>
            prev.map((s) => (s.status === 'running' ? { ...s, status: 'ok' } : s))
          );
          return;
        }

        if (kind === 'reasoning_delta') {
          if (evt.reasoningDelta) {
            setAgentLiveReasoning((prev) => prev + evt.reasoningDelta!);
          }
          return;
        }

        if (kind === 'delta') {
          if (evt.delta) {
            setAgentLiveReply((prev) => prev + evt.delta!);
          }
          setAgentLiveSteps((prev) =>
            prev
              .filter((s) => !s.id.startsWith('init-'))
              .map((s) =>
                s.phase === 'thinking' && s.status === 'running'
                  ? { ...s, status: 'ok' as const }
                  : s
              )
          );
          return;
        }

        if (kind === 'approval_required') {
          const approvalId = evt.approvalId || `apr-${Date.now()}`;
          const toolName = evt.tool || 'tool';
          const summary = evt.summary || `等待批准执行 ${toolName}`;
          setPendingTurnApproval({
            approvalId,
            tool: toolName,
            summary,
            argsPreview: evt.argsPreview,
          });
          setAgentLiveSteps((prev) => {
            const cleaned = prev.filter((s) => !s.id.startsWith('init-'));
            const targetIdx = [...cleaned]
              .reverse()
              .findIndex((s) => s.tool === toolName && s.status === 'running');
            if (targetIdx >= 0) {
              const realIdx = cleaned.length - 1 - targetIdx;
              return cleaned.map((s, idx) =>
                idx === realIdx
                  ? {
                      ...s,
                      summary,
                      approvalId,
                      argsPreview: evt.argsPreview ?? s.argsPreview,
                      status: 'waiting_approval' as const,
                    }
                  : s
              );
            }
            return [
              ...cleaned,
              {
                id: `approval-${approvalId}`,
                phase: 'approval',
                tool: toolName,
                summary,
                approvalId,
                argsPreview: evt.argsPreview,
                status: 'waiting_approval' as const,
              },
            ];
          });
          return;
        }

        if (kind === 'approval_resumed') {
          setPendingTurnApproval(null);
          const approved =
            evt.decision === 'approved' ||
            evt.decision === 'approve' ||
            evt.status === 'ok';
          const resolvedStatus: AgentLiveStep['status'] = approved
            ? 'ok'
            : evt.status === 'error'
              ? 'error'
              : 'skipped_locked';
          setAgentLiveSteps((prev) => {
            const matchById = evt.approvalId
              ? prev.findIndex((s) => s.approvalId === evt.approvalId)
              : -1;
            const targetIdx =
              matchById >= 0
                ? matchById
                : [...prev]
                    .reverse()
                    .findIndex(
                      (s) =>
                        s.status === 'waiting_approval' &&
                        (!evt.tool || s.tool === evt.tool)
                    );
            const realIdx =
              matchById >= 0
                ? matchById
                : targetIdx >= 0
                  ? prev.length - 1 - targetIdx
                  : -1;
            if (realIdx >= 0) {
              return prev.map((s, idx) =>
                idx === realIdx
                  ? {
                      ...s,
                      summary: evt.summary || s.summary,
                      status: resolvedStatus,
                    }
                  : s
              );
            }
            return prev;
          });
          return;
        }

        if (kind === 'audit') {
          const auditOk = evt.audit ? evt.audit.ok : evt.status !== 'error';
          const summary =
            evt.summary ||
            (evt.audit ? `自检评分 ${evt.audit.score}/100` : '作品一致性自检完成');
          setAgentLiveSteps((prev) => [
            ...prev.filter((s) => !s.id.startsWith('init-')),
            {
              id: `audit-${Date.now()}`,
              phase: 'audit',
              summary,
              status: auditOk ? 'ok' : 'error',
            },
          ]);
          return;
        }

        if (kind === 'aborted') {
          setPendingTurnApproval(null);
          setAgentLiveSteps((prev) =>
            prev.map((s) =>
              s.status === 'running' || s.status === 'waiting_approval'
                ? { ...s, status: 'skipped_locked' as const }
                : s
            )
          );
          return;
        }

        setAgentLiveSteps((prev) => {
          const cleaned = prev.filter((s) => !s.id.startsWith('init-'));

          if (kind === 'vision') {
            const summary =
              evt.summary ||
              (evt.visionCount
                ? `已视觉读取 ${evt.visionCount} 张画布画面`
                : '已完成画布视觉上下文读取');
            const existingIdx = cleaned.findIndex((s) => s.phase === 'vision');
            if (existingIdx >= 0) {
              return cleaned.map((s, idx) =>
                idx === existingIdx ? { ...s, summary, status: 'ok' } : s
              );
            }
            return [
              ...cleaned,
              {
                id: `vision-${Date.now()}`,
                phase: 'vision',
                summary,
                status: 'ok',
              },
            ];
          }

          if (kind === 'tool_start' || (evt.tool && evt.status === 'running')) {
            const settled = cleaned.map((s) =>
              s.phase === 'thinking' && s.status === 'running' ? { ...s, status: 'ok' as const } : s
            );
            const toolName = evt.tool || 'tool';
            return [
              ...settled,
              {
                id: `tool-${toolName}-${evt.round ?? settled.length}-${Date.now()}`,
                phase: 'tool',
                tool: toolName,
                summary: evt.summary || `正在执行 ${toolName}…`,
                argsPreview: evt.argsPreview,
                status: 'running',
              },
            ];
          }

          if (
            kind === 'tool_done' ||
            (evt.tool && evt.status && evt.status !== 'running')
          ) {
            const normalizedStatus: AgentLiveStep['status'] =
              evt.status === 'skipped_locked'
                ? 'skipped_locked'
                : evt.status === 'error'
                  ? 'error'
                  : 'ok';
            const toolName = evt.tool || 'tool';
            const targetIdx = [...cleaned]
              .reverse()
              .findIndex((s) => s.tool === toolName && s.status === 'running');
            if (targetIdx >= 0) {
              const realIdx = cleaned.length - 1 - targetIdx;
              return cleaned.map((s, idx) =>
                idx === realIdx
                  ? {
                      ...s,
                      summary: evt.summary || s.summary,
                      durationMs: evt.durationMs ?? s.durationMs,
                      argsPreview: evt.argsPreview ?? s.argsPreview,
                      status: normalizedStatus,
                    }
                  : s
              );
            }
            return [
              ...cleaned,
              {
                id: `tool-done-${toolName}-${Date.now()}`,
                phase: 'tool',
                tool: toolName,
                summary: evt.summary || `${toolName} 执行完成`,
                durationMs: evt.durationMs,
                argsPreview: evt.argsPreview,
                status: normalizedStatus,
              },
            ];
          }

          if (kind === 'error') {
            const errStep: AgentLiveStep = {
              id: evt.id || `err-${Date.now()}`,
              phase: 'error',
              tool: evt.tool,
              summary: evt.summary || evt.error || '执行过程中遇到异常',
              status: 'error',
            };
            const existingErrIdx = evt.id ? cleaned.findIndex((s) => s.id === evt.id) : -1;
            if (existingErrIdx >= 0) {
              return cleaned.map((s, idx) => (idx === existingErrIdx ? errStep : s));
            }
            return [...cleaned, errStep];
          }

          // thinking / context / round progress — update in place when evt.id matches!
          const stepId = evt.id || `think-${evt.round ?? cleaned.length}`;
          const nextStatus: AgentLiveStep['status'] =
            evt.status === 'ok' || evt.status === 'error' || evt.status === 'skipped_locked'
              ? evt.status
              : 'running';
          const roundSummary =
            evt.summary ||
            (evt.round ? `第 ${evt.round} 轮规划与工具编排中…` : '正在深度推演创作方案…');

          const existingIdx = cleaned.findIndex((s) => s.id === stepId);
          if (existingIdx >= 0) {
            return cleaned.map((s, idx) =>
              idx === existingIdx
                ? {
                    ...s,
                    phase: evt.phase || s.phase,
                    summary: roundSummary,
                    status: nextStatus,
                    durationMs: evt.durationMs ?? s.durationMs,
                  }
                : s
            );
          }

          const settled = cleaned.map((s) =>
            s.phase === 'thinking' && s.status === 'running' && nextStatus === 'running'
              ? { ...s, status: 'ok' as const }
              : s
          );
          return [
            ...settled,
            {
              id: stepId,
              phase: evt.phase || 'thinking',
              summary: roundSummary,
              status: nextStatus,
              durationMs: evt.durationMs,
            },
          ];
        });
      };

      try {
        const ids = selectedCanvasNodes.map((n) => n.id);
        const next = await api.chatAgentStream(
          prompt,
          ids,
          onStreamProgress,
          selectedLocalAgentId,
          controller.signal
        );
        if (next && next.project) {
          setState(next);
        }
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          showToast('已停止本次导演生成');
          api.getWorkspace().then(setState).catch(() => {});
        } else {
          showToast(`Agent 调用异常：${(err as Error).message}`);
        }
      } finally {
        if (agentAbortRef.current === controller) {
          agentAbortRef.current = null;
        }
        setAgentBusy(false);
        setAgentLiveSteps([]);
        setAgentLiveReply('');
        setAgentLiveReasoning('');
        setPendingTurnApproval(null);
        setAgentLiveVisionCount(0);
      }
    },
    [selectedCanvasNodes, selectedLocalAgentId, showToast]
  );

  const handleImportMedia = useCallback(
    async (shotId: string, file: File) => {
      const base64 = await readFileAsBase64(file);
      const mediaType = file.type.startsWith('video/') ? 'video' : 'image';
      const res = await api.importShotMedia(shotId, file.name, base64, mediaType);
      setState(res.state);
      showToast(`已导入 ${file.name} 接管 ${res.shot.code}`);
    },
    [showToast]
  );

  const cycleTheme = useCallback(() => {
    setThemePref((prev) => {
      const next: ThemePreference = prev === 'system' ? 'light' : prev === 'light' ? 'dark' : 'system';
      showToast(
        next === 'system' ? '外观：跟随系统自适应' : next === 'light' ? '外观：Studio Light' : '外观：Director Dark'
      );
      return next;
    });
  }, [showToast]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if ((e.metaKey || e.ctrlKey) && (e.key === '\\' || e.code === 'Backslash')) {
        e.preventDefault();
        setZenMode((prev) => {
          const next = !prev;
          if (next) {
            setSection('canvas');
            showToast('已进入专注画布模式（Ctrl+\\ 退出）', 2000);
          } else {
            showToast('已退出专注画布模式', 1600);
          }
          return next;
        });
      } else if (e.key === 'Escape') {
        setPaletteOpen(false);
        setJobsOpen(false);
        setTheatreOpen(false);
        setStage3dOpen(false);
        setCodeMotionOpen(false);
        setSettingsOpen(false);
        setMcpModalOpen(false);
        setProjectMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showToast]);

  const openCodeMotion = useCallback(() => {
    codeMotionRenderedRef.current = false;
    setCodeMotionOpen(true);
  }, []);

  const paletteCommands: PaletteCommand[] = useMemo(
    () => [
      { id: 'go-home', label: '返回 OpenStudio 首页', hint: 'Home', run: () => setSection('home') },
      { id: 'go-script', label: '1 剧本 · 上传剧本与拆解顺场表', hint: 'Script', run: () => setSection('script') },
      { id: 'go-matrix', label: '1 剧本 · 分集与顺场表', hint: 'Episodes', run: () => setSection('matrix') },
      { id: 'go-adapt', label: '1 剧本 · 参考视频扒片', hint: 'Deconstruct', run: () => setSection('adapt') },
      { id: 'go-assets', label: '2 资产 · 角色 / 场景 / 道具与本地素材', hint: 'Assets', run: () => setSection('assets') },
      { id: 'go-studio', label: '3 分镜 · 分镜台视图', hint: 'Storyboard', run: () => setSection('studio') },
      { id: 'go-canvas', label: '3 分镜 · 无限画布视图', hint: 'Canvas', run: () => setSection('canvas') },
      { id: 'go-review', label: '4 成片 · 审片预演与圈点改镜', hint: 'Review', run: () => setSection('review') },
      { id: 'go-timeline', label: '4 成片 · 时间线精剪与导出', hint: 'Timeline', run: () => setSection('timeline') },
      { id: 'open-3d', label: '打开 3D 白模机位台', hint: '3D', run: () => setStage3dOpen(true) },
      { id: 'open-code-motion', label: '打开动效字卡渲染 ($0)', hint: 'Motion', run: openCodeMotion },
      { id: 'open-settings-models', label: '⚙️ 设置 → AI 模型配置', hint: 'Settings', run: () => openSettings('models') },
      { id: 'open-settings-mcp', label: '⚙️ 设置 → 外部 AI 接入', hint: 'MCP', run: () => openSettings('ecosystem') },
      { id: 'open-settings-skills', label: '⚙️ 设置 → 导演记忆与技能', hint: 'Skills', run: () => openSettings('skills') },
      { id: 'open-settings-storage', label: '⚙️ 设置 → 本地存储与用量', hint: 'Storage', run: () => openSettings('storage') },
      {
        id: 'toggle-zen',
        label: zenMode ? '退出专注画布模式' : '开启专注画布模式（收起顶栏）',
        hint: 'Ctrl+\\',
        run: () => {
          setZenMode((v) => {
            const next = !v;
            if (next) setSection('canvas');
            return next;
          });
        },
      },
      { id: 'cycle-theme', label: `切换外观（当前：${themePref} → ${resolvedTheme}）`, hint: 'Theme', run: cycleTheme },
    ],
    [themePref, resolvedTheme, cycleTheme, zenMode, openCodeMotion, openSettings]
  );

  if (error) {
    return (
      <div style={{ height: '100vh', display: 'grid', placeItems: 'center', padding: 24, textAlign: 'center' }}>
        <div className="surface-card" style={{ maxWidth: 440 }}>
          <h2 style={{ marginTop: 0 }}>无法连接 Auteur 4.0 本地核心</h2>
          <p style={{ color: 'var(--ink-secondary)' }}>{error}</p>
        </div>
      </div>
    );
  }

  if (!state || !activeEpisode) {
    return (
      <div style={{ height: '100vh', display: 'grid', placeItems: 'center', color: 'var(--ink-secondary)' }}>
        正在打开 OpenStudio…
      </div>
    );
  }

  const enabledSkillsCount = state.skills.filter((s) => s.enabled).length;
  const activeProjId = catalog?.activeProjectId || state.project.id;
  const lens = resolveProjectLens(state.project);
  const workbench = resolveProjectWorkbench(state.project);
  const isEpisodicLens = workbench.showEpisodeList;
  const showEpisodePicker = workbench.showEpisodeList || state.episodes.length > 1;
  const showRightAgent = agentOpen && section !== 'home';
  const mcpToolCount = (mcpManifest?.tools || []).length;
  const isZenActive = zenMode && section === 'canvas';
  const reviewAnnotations = (activeEpisode.reviewAnnotations || []) as ReviewAnnotation[];
  const reviewDiffs = (activeEpisode.reviewDiffs || []) as ReviewDiffItem[];
  const openReviewCount = reviewAnnotations.filter((a) => a && a.status === 'open').length;

  const isScriptStage = SCRIPT_SECTIONS.has(section);
  const isAssetsStage = section === 'assets';
  const isMediaStage = section === 'media';
  const isExportsStage = section === 'exports';
  const isReviewStage = REVIEW_SECTIONS.has(section);
  const activeScriptSubTab: ScriptSubTab =
    section === 'matrix' ? 'matrix' : section === 'adapt' ? 'adapt' : section === 'script' ? 'script' : lastScriptSubTab;
  const activeReviewSubTab: ReviewSubTab = isReviewStage ? (section as ReviewSubTab) : lastReviewSubTab;
  const showWorkstationSidebar = section !== 'home' && !isZenActive;

  const handleSaveWorkbench = async (nextConfig: WorkbenchConfig) => {
    const next = await api.updateProject({ workbenchConfig: nextConfig });
    setState(next);
    setSidebarCollapsed(Boolean(nextConfig.compactSidebar));
    const curMod: WorkbenchModuleId | null = isScriptStage
      ? 'script'
      : isAssetsStage
        ? 'assets'
        : section === 'studio'
          ? 'studio'
          : section === 'canvas'
            ? 'canvas'
            : isReviewStage
              ? 'review'
              : isMediaStage
                ? 'media'
                : isExportsStage
                  ? 'exports'
                  : null;
    if (curMod && !nextConfig.enabledModules.includes(curMod)) {
      setSection(nextConfig.defaultModule as NavSection);
    }
    showToast(`已更新工作台布局（开启 ${nextConfig.enabledModules.length} 个模块）`);
  };

  const activeWorkspaceLabel = isScriptStage
    ? t('剧本与分集', 'Script & Episodes')
    : isAssetsStage
      ? t('资产库', 'Assets')
      : section === 'studio'
        ? t('分镜台', 'Storyboard')
        : section === 'canvas'
          ? t('无限画布', 'Infinite Canvas')
          : isReviewStage
            ? t('审片与剪辑', 'Review & Edit')
            : isMediaStage
              ? t('本地素材', 'Media Pool')
              : isExportsStage
                ? t('导出管理', 'Exports')
                : t('工作台', 'Workspace');

  void lastStoryboardView;

  const recentProjects = catalog?.projects || [];

  const connectHubProps = {
    activeConnector: state.project.activeAgentConnector || 'agy',
    manifest: mcpManifest,
    plugins: state.plugins || [],
    lastExportPath,
    lastExportDownloadUrl,
    mediaProviders,
    onSaveMediaProviders: async (patch: Record<string, unknown>) => {
      const saved = await api.saveMediaProviders(patch);
      setMediaProviders(saved);
      showToast('多模态模型网关配置已保存');
    },
    onTestMediaProvider: (channel: 'image' | 'video' | 'audio' | 'comfyui', config?: Record<string, unknown>) =>
      api.testMediaProvider(channel, config || {}),
    modelRegistry,
    customModels: modelRegistry?.models,
    onSaveChannel: async (channel: Record<string, unknown>) => {
      const res = await api.saveModelChannel(channel);
      const nextReg = 'registry' in res ? res.registry : res;
      setModelRegistry(nextReg);
      const nextModels =
        'registry' in res && Array.isArray(res.models) ? res.models : await api.getModels();
      setModels(nextModels);
      showToast(`模型渠道「${String(channel.name || '未命名')}」已保存`);
    },
    onDeleteChannel: async (channelId: string) => {
      const res = await api.deleteModelChannel(channelId);
      const nextReg = 'registry' in res ? res.registry : res;
      setModelRegistry(nextReg);
      const nextModels =
        'registry' in res && Array.isArray(res.models) ? res.models : await api.getModels();
      setModels(nextModels);
      showToast('已删除模型渠道');
    },
    onTestChannel: (channel: Record<string, unknown>) => api.testModelChannel(channel),
    onSaveCustomModel: async (model: Record<string, unknown>) => {
      const res = await api.saveCustomModel(model);
      if (res.registry) setModelRegistry(res.registry);
      setModels(Array.isArray(res.models) ? res.models : await api.getModels());
      showToast(`自定义模型「${String(model.name || model.modelId || '未命名')}」已同步至画布`);
    },
    onDeleteCustomModel: async (id: string) => {
      const res = await api.deleteCustomModel(id);
      if (res.registry) setModelRegistry(res.registry);
      setModels(Array.isArray(res.models) ? res.models : await api.getModels());
      showToast('已移除自定义模型');
    },
    onTestCustomModel: (model: Record<string, unknown>) => api.testCustomModel(model),
    onSetDefaultModel: async (category: string, modelId: string) => {
      const res = await api.setDefaultModel(category, modelId);
      if (res.registry) setModelRegistry(res.registry);
      setModels(Array.isArray(res.models) ? res.models : await api.getModels());
      showToast(
        modelId ? `已将 ${category} 默认模型更新并同步至画布` : `已清除 ${category} 默认模型`
      );
    },
    mcpSetupSnippets: mcpManifest?.clientConfigs || null,
    storageStatus,
    ledgerSummary,
    onRebuildStorageIndex: handleRebuildStorageIndex,
    onExportDeliverable: handleExportDeliverable,
    onSelectConnector: handleSelectConnector,
    onCreatePlugin: async (p: any) => {
      const next = await api.createPlugin(p);
      setState(next);
      showToast(`已注册开放适配器「${p.name}」`);
    },
    onDeletePlugin: async (id: string) => {
      const next = await api.deletePlugin(id);
      setState(next);
    },
    onInvokePlugin: async (id: string) => {
      const res = await api.invokePlugin(id);
      setState(res.state);
      setSettingsOpen(false);
      setSection('canvas');
      showToast('已调用外部插件并同步至无限画布');
    },
    onRunMcpTool: (name: string, args?: Record<string, unknown>) =>
      api.callMcpRpc('tools/call', { name, arguments: args || {} }),
    onFetchOpenApi: () => api.getOpenApiSpec(),
    onExport: handleExport,
    localAgents,
    onRefreshLocalAgents: handleRefreshLocalAgents,
    onSyncLocalAgentMcp: handleSyncLocalAgentMcp,
    onTestLocalAgent: handleTestLocalAgent,
  };

  const skillsProps = {
    state,
    marketplaceSkills: catalog?.marketplaceSkills || [],
    onSaveMemory: async (md: string) => {
      const next = await api.saveMemory(md);
      setState(next);
      showToast('个人导演记忆 memory.md 已保存');
    },
    onUpdateSkill: async (id: string, patch: any) => {
      const next = await api.updateSkill(id, patch);
      setState(next);
    },
    onCreateSkill: async (skill: any) => {
      const next = await api.createSkill(skill);
      setState(next);
      showToast(`已安装/创建技能「${skill.name}」`);
    },
    onSaveProviders: async (patch: any) => {
      const next = await api.saveProviders(patch);
      setState(next);
      showToast('模型网关配置已更新');
    },
  };

  return (
    <div className={`auteur-shell app-shell${isZenActive ? ' zen-mode' : ''}`}>
      {/* Single 50px Apple Pro × DaVinci Resolve Unified Studio Topbar */}
      {!isZenActive && (
        <header className="pro-topbar">
          {/* Left: OS Brand Monogram + Project Switcher Popover + Compact Episode Picker */}
          <div className="pro-topbar-left">
            <button
              type="button"
              className="pro-home-btn"
              onClick={() => setSection('home')}
              title={section === 'home' ? 'OpenStudio' : '返回首页'}
              aria-label="OpenStudio 首页"
            >
              <BrandMark size={28} />
            </button>

            {section === 'home' ? (
              <span style={{ fontWeight: 650, fontSize: 13.5, letterSpacing: '-0.025em', color: 'var(--ink-primary)' }}>
                OpenStudio
              </span>
            ) : (
              <>
                <div className="pro-project-anchor" ref={projectMenuRef}>
                  <button
                    type="button"
                    className={`pro-project-pill${projectMenuOpen ? ' open' : ''}`}
                    onClick={() => setProjectMenuOpen((v) => !v)}
                    title="切换项目、创作模式或治理策略"
                    data-testid="pro-project-switcher"
                  >
                    <span className="pro-project-pill-title">{state.project.title}</span>
                    <span className="pro-project-pill-sep">·</span>
                    <span className="pro-project-pill-lens">{LENS_LABELS[lens]}</span>
                    <ChevronDown size={12} className="pro-project-pill-caret" />
                  </button>

                  {projectMenuOpen && (
                    <div className="pro-popover" role="menu" data-testid="pro-project-popover">
                      <div className="pro-popover-section">
                        <div className="pro-popover-label">项目工程</div>
                        {recentProjects.slice(0, 6).map((proj) => {
                          const isCurrent = proj.id === activeProjId;
                          return (
                            <button
                              key={proj.id}
                              type="button"
                              className={`pro-popover-item${isCurrent ? ' active' : ''}`}
                              onClick={() => {
                                setProjectMenuOpen(false);
                                if (!isCurrent) {
                                  void handleOpenProject(proj.id, section);
                                }
                              }}
                            >
                              <span
                                style={{
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {proj.title}
                              </span>
                              <span className="pro-popover-item-meta mono">
                                {proj.aspectRatio}
                              </span>
                            </button>
                          );
                        })}
                        <button
                          type="button"
                          className="pro-popover-item"
                          onClick={() => {
                            setProjectMenuOpen(false);
                            setSection('home');
                          }}
                        >
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                            <Home size={13} />
                            返回创作中心 / 新建工程
                          </span>
                          <Plus size={12} />
                        </button>
                      </div>

                      <div className="pro-popover-divider" />

                      <div className="pro-popover-section">
                        <div className="pro-popover-label">工作台布局</div>
                        <div className="pro-popover-pills">
                          {WORKBENCH_PRESETS.map((preset) => {
                            const isCurrentMode = workbench.presetId === preset.id;
                            return (
                              <button
                                key={preset.id}
                                type="button"
                                className={`pro-popover-pill${isCurrentMode ? ' active' : ''}`}
                                title={preset.tagline}
                                onClick={() => {
                                  setProjectMenuOpen(false);
                                  void handleSaveWorkbench(preset.config);
                                }}
                              >
                                {preset.name}
                              </button>
                            );
                          })}
                          <button
                            type="button"
                            className="pro-popover-pill"
                            onClick={() => {
                              setProjectMenuOpen(false);
                              setWorkbenchModalOpen(true);
                            }}
                          >
                            自定义模块与顺序…
                          </button>
                        </div>
                      </div>

                      <div className="pro-popover-divider" />

                      <div className="pro-popover-section">
                        <div className="pro-popover-label">AI 协作权限</div>
                        <div className="pro-popover-pills">
                          {(['copilot', 'auto', 'manual'] as DirectorMode[]).map((m) => (
                            <button
                              key={m}
                              type="button"
                              className={`pro-popover-pill${state.project.mode === m ? ' active' : ''}`}
                              onClick={() => {
                                setProjectMenuOpen(false);
                                void handleModeChange(m);
                              }}
                            >
                              {m === 'copilot' ? 'Co-pilot 审批' : m === 'auto' ? 'Auto 自治' : 'Manual 纯人工'}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {showEpisodePicker && (
                  <div className="pro-ep-pill">
                    <AppleSelect
                      className="apple-select mono"
                      menuMinWidth={180}
                      value={activeEpisode.id}
                      onChange={(val) => void handleSwitchEpisode(val)}
                      aria-label="切换剧集"
                    >
                      {state.episodes.map((ep) => (
                        <option key={ep.id} value={ep.id}>
                          {ep.code} · {ep.title.replace(/^第\s*\d+\s*集\s*·\s*/, '').slice(0, 10)}
                        </option>
                      ))}
                    </AppleSelect>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Center: Serene Empty Space on Home; Crisp Context Breadcrumb inside Workspace */}
          <div className="pro-topbar-center">
            {section === 'home' ? null : (
              <div
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 8,
                  fontSize: 12.5,
                  color: 'var(--ink-secondary)',
                  fontWeight: 500,
                }}
              >
                <span style={{ color: 'var(--ink-primary)', fontWeight: 600 }}>
                  {activeWorkspaceLabel}
                </span>
                <span style={{ opacity: 0.35 }}>·</span>
                <span className="mono" style={{ fontSize: 11.5, color: 'var(--ink-tertiary)' }}>
                  {workbench.showEpisodeList ? `${activeEpisode.code} · ` : ''}
                  {state.project.aspectRatio}
                </span>
              </div>
            )}
          </div>

          {/* Right: Instrument Cluster (Jobs · MCP Quick Connect · Lang · Theme · Settings · AI Director) */}
          <div className="pro-topbar-right">
            {section !== 'home' && (
              <div className="pro-island-wrap">
                <DynamicIsland
                  state={state}
                  agentBusy={agentBusy}
                  open={jobsOpen}
                  compact
                  onToggleOpen={() => setJobsOpen((v) => !v)}
                  shots={activeEpisode.shots}
                  pendingApprovals={state.pendingApprovals || []}
                  activeAgentPresence={activeAgentPresence}
                  onResolveApproval={async (approvalId, approve) => {
                    const res = await api.resolveApproval(approvalId, approve);
                    if (res.state) setState(res.state);
                    showToast(approve ? t('已批准 AI 操作并执行', 'Approved AI action') : t('已拒绝并拦截该操作', 'Rejected AI action'));
                  }}
                  onEnqueueJob={async (payload) => {
                    const res = await api.enqueueJob(payload);
                    setState(res.state);
                    showToast(t(`已将「${payload.title}」加入任务队列`, `Queued "${payload.title}"`));
                  }}
                  onJobAction={async (jobId, action) => {
                    const next = await api.jobAction(jobId, action);
                    setState(next);
                  }}
                />
              </div>
            )}

            <button
              type="button"
              className={`btn btn-sm ${mcpModalOpen ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => setMcpModalOpen(true)}
              title={t(`MCP 工具配置 (${mcpToolCount})`, `MCP Tools (${mcpToolCount})`)}
              data-testid="pro-mcp-btn"
              style={{ gap: 5, fontFamily: 'var(--font-mono)', fontSize: 11.5 }}
            >
              <Terminal size={12} color={mcpModalOpen ? undefined : 'var(--ink-secondary)'} />
              <span>MCP</span>
            </button>

            <button
              type="button"
              className="pro-icon-btn"
              onClick={toggleLang}
              title={lang === 'en' ? '切换为中文界面' : 'Switch UI to English'}
              aria-label="Toggle language"
              data-testid="pro-lang-toggle"
              style={{ width: 'auto', padding: '0 7px', gap: 4, fontSize: 11.5, fontWeight: 600 }}
            >
              <Globe size={13} />
              <span>{lang === 'en' ? '中' : 'EN'}</span>
            </button>

            <button
              type="button"
              className="pro-icon-btn"
              onClick={() => setThemePref(resolvedTheme === 'dark' ? 'light' : 'dark')}
              title={resolvedTheme === 'dark' ? t('切换到浅色工作台', 'Switch to Studio Light') : t('切换到暗色影院主题', 'Switch to Cinema Dark')}
              aria-label="Toggle theme"
            >
              {resolvedTheme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
            </button>

            <button
              type="button"
              className={`pro-icon-btn${settingsOpen ? ' active' : ''}`}
              onClick={() => openSettings('models')}
              title={t(
                `设置：AI 模型、外部 AI 接入 (${mcpToolCount})、外观与本地存储`,
                `Settings: Models, MCP (${mcpToolCount}), Skills & Storage`
              )}
              aria-label="Open settings"
              data-testid="pro-settings-btn"
            >
              <Settings size={14} />
            </button>

            {section !== 'home' && (
              <button
                type="button"
                className={`btn btn-sm ${agentOpen ? 'btn-primary' : ''}`}
                onClick={() => setAgentOpen((v) => !v)}
                title={agentOpen ? t('收起 AI 助手', 'Hide AI Director') : t('打开 OpenStudio AI 助手', 'Open AI Director')}
                data-testid="pro-agent-toggle"
              >
                <Sparkles size={13} />
                <span>{t('AI 助手', 'AI Director')}</span>
              </button>
            )}
          </div>
        </header>
      )}

      {/* Classic Desktop Workstation 3-Pane Body (Left Sidebar ONLY on Drama/Film Projects; Full-Bleed on Free Canvas) */}
      <div className="workspace-body">
        {showWorkstationSidebar && (
          <aside
            className={`ws-sidebar${sidebarCollapsed ? ' is-collapsed' : ''}`}
            aria-label={t('项目工作台导航', 'Workspace Navigation')}
          >
            {!sidebarCollapsed && <div className="ws-nav-section-label">{t('工作台', 'Studio')}</div>}
            {workbench.enabledModules.map((modId: WorkbenchModuleId) => {
              if (modId === 'script') {
                return (
                  <button
                    key="script"
                    type="button"
                    className={`ws-nav-item${isScriptStage ? ' active' : ''}`}
                    onClick={() => setSection(lastScriptSubTab)}
                    title={t('剧本与分集', 'Script & Episodes')}
                  >
                    <span className="ws-nav-item-left">
                      <BookOpen size={15} />
                      {!sidebarCollapsed && <span>{t('剧本与分集', 'Script')}</span>}
                    </span>
                    {!sidebarCollapsed && (activeEpisode.breakdown || []).length > 0 && (
                      <span className="ws-nav-count mono">
                        {(activeEpisode.breakdown || []).length}{t('场', 'sc')}
                      </span>
                    )}
                  </button>
                );
              }
              if (modId === 'assets') {
                return (
                  <button
                    key="assets"
                    type="button"
                    className={`ws-nav-item${isAssetsStage ? ' active' : ''}`}
                    onClick={() => setSection('assets')}
                    title={t('资产库（项目独享 / 系统共享）', 'Asset Library')}
                  >
                    <span className="ws-nav-item-left">
                      <Users size={15} />
                      {!sidebarCollapsed && <span>{t('资产库', 'Assets')}</span>}
                    </span>
                    {!sidebarCollapsed && (
                      <span className="ws-nav-count mono">{state.assets.length}</span>
                    )}
                  </button>
                );
              }
              if (modId === 'studio') {
                return (
                  <button
                    key="studio"
                    type="button"
                    className={`ws-nav-item${section === 'studio' ? ' active' : ''}`}
                    onClick={() => setSection('studio')}
                    title={t('分镜台', 'Storyboard Deck')}
                  >
                    <span className="ws-nav-item-left">
                      <Film size={15} />
                      {!sidebarCollapsed && <span>{t('分镜台', 'Storyboard')}</span>}
                    </span>
                    {!sidebarCollapsed && (
                      <span className="ws-nav-count mono">{activeEpisode.shots.length}</span>
                    )}
                  </button>
                );
              }
              if (modId === 'canvas') {
                return (
                  <button
                    key="canvas"
                    type="button"
                    className={`ws-nav-item${section === 'canvas' ? ' active' : ''}`}
                    onClick={() => setSection('canvas')}
                    title={t('无限画布（自由设计与多模态连线）', 'Infinite Node Canvas')}
                  >
                    <span className="ws-nav-item-left">
                      <Network size={15} />
                      {!sidebarCollapsed && <span>{t('无限画布', 'Canvas')}</span>}
                    </span>
                    {!sidebarCollapsed && (
                      <span className="ws-nav-count mono">{(activeEpisode.canvasNodes || []).length}</span>
                    )}
                  </button>
                );
              }
              if (modId === 'review') {
                return (
                  <button
                    key="review"
                    type="button"
                    className={`ws-nav-item${isReviewStage ? ' active' : ''}`}
                    onClick={() => setSection(lastReviewSubTab)}
                    title={t('审片与剪辑', 'Review & Timeline')}
                  >
                    <span className="ws-nav-item-left">
                      <Clapperboard size={15} />
                      {!sidebarCollapsed && <span>{t('审片与剪辑', 'Review & Edit')}</span>}
                    </span>
                    {!sidebarCollapsed && openReviewCount > 0 && (
                      <span className="pro-room-badge mono">{openReviewCount}</span>
                    )}
                  </button>
                );
              }
              if (modId === 'media') {
                return (
                  <button
                    key="media"
                    type="button"
                    className={`ws-nav-item${isMediaStage ? ' active' : ''}`}
                    onClick={() => setSection('media')}
                    title={t('本地素材管理', 'Local Media Pool')}
                  >
                    <span className="ws-nav-item-left">
                      <FolderOpen size={15} />
                      {!sidebarCollapsed && <span>{t('本地素材', 'Media Pool')}</span>}
                    </span>
                    {!sidebarCollapsed && (
                      <span className="ws-nav-count mono">{mediaPoolItems.length}</span>
                    )}
                  </button>
                );
              }
              return (
                <button
                  key="exports"
                  type="button"
                  className={`ws-nav-item${isExportsStage ? ' active' : ''}`}
                  onClick={() => setSection('exports')}
                  title={t('导出与交付管理', 'Exports')}
                >
                  <span className="ws-nav-item-left">
                    <Download size={15} />
                    {!sidebarCollapsed && <span>{t('导出管理', 'Exports')}</span>}
                  </span>
                  {!sidebarCollapsed && exportHistory.length > 0 && (
                    <span className="ws-nav-count mono">{exportHistory.length}</span>
                  )}
                </button>
              );
            })}

            {isEpisodicLens && !sidebarCollapsed && (
              <>
                <div className="ws-nav-divider" />
                <div className="ws-nav-section-label">{t('剧集目录', 'Episodes')} ({state.episodes.length})</div>
                <div className="ws-ep-list">
                  {state.episodes.map((ep) => {
                    const isCurrentEp = ep.id === activeEpisode.id;
                    return (
                      <button
                        key={ep.id}
                        type="button"
                        className={`ws-ep-item${isCurrentEp ? ' active' : ''}`}
                        onClick={() => void handleSwitchEpisode(ep.id)}
                        title={`${ep.code} · ${ep.title}`}
                      >
                        <span className="ws-ep-dot" />
                        <span className="ws-ep-code mono">{ep.code}</span>
                        <span className="ws-ep-title">
                          {ep.title.replace(/^第\s*\d+\s*集\s*·?\s*/, '') || ep.title}
                        </span>
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    className="ws-ep-add"
                    onClick={async () => {
                      const next = await api.createEpisode({
                        title: t(`第 ${state.episodes.length + 1} 集`, `Episode ${state.episodes.length + 1}`),
                      });
                      setState(next);
                      showToast(t(`已新建第 ${next.episodes.length} 集`, `Created Episode ${next.episodes.length}`));
                    }}
                  >
                    <Plus size={12} />
                    <span>{t('新建一集', 'New Episode')}</span>
                  </button>
                </div>
              </>
            )}

            <div className="ws-sidebar-footer" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <button
                type="button"
                className="ws-sidebar-toggle"
                onClick={() => setWorkbenchModalOpen(true)}
                title={t('自定义工作台模块与排序', 'Customize Workbench Modules')}
              >
                <SlidersHorizontal size={14} color="var(--accent)" />
                {!sidebarCollapsed && <span>{t('自定义工作台', 'Customize')}</span>}
              </button>
              <button
                type="button"
                className="ws-sidebar-toggle"
                onClick={() => setSidebarCollapsed((v) => !v)}
                title={sidebarCollapsed ? t('展开工作台侧栏', 'Expand sidebar') : t('收起工作台侧栏', 'Collapse sidebar')}
              >
                {sidebarCollapsed ? <PanelLeftOpen size={14} /> : <PanelLeftClose size={14} />}
                {!sidebarCollapsed && <span>{t('收起侧栏', 'Collapse')}</span>}
              </button>
            </div>
          </aside>
        )}

        <main className="center-stage">
          {section === 'home' && (
            <HomeHub
              catalog={catalog}
              activeConnector={state.project.activeAgentConnector || 'agy'}
              mcpToolCount={mcpToolCount}
              studioStatus={{
                aiEngineLabel: (() => {
                  const preferred = localAgents.find((a) => a.installed && a.supportsNodeText);
                  if (preferred) return `${preferred.name} · 就绪`;
                  if (agentConfig?.hasApiKey && agentConfig?.model) return `${agentConfig.model} · 就绪`;
                  return '未配置 AI 引擎';
                })(),
                aiEngineReady:
                  localAgents.some((a) => a.installed && a.supportsNodeText) || Boolean(agentConfig?.hasApiKey),
                mediaModelCount: models.filter((m) => m.isCustom).length,
                totalModelCount: models.length,
                storageLabel: storageStatus?.dbPath ? '本地工作区 · SQLite' : '本地优先存储',
              }}
              onOpenSettingsTab={(tab) => openSettings(tab)}
              onOpenMcpModal={() => setMcpModalOpen(true)}
              onSelectConnector={handleSelectConnector}
              onOpenProject={(id) => handleOpenProject(id)}
              onDeleteProject={handleDeleteProject}
              onCreateProject={handleCreateProject}
              onLinkExternalFolder={handleLinkExternalFolder}
              onCreateFromNle={handleCreateFromNle}
              onGoConnectHub={() => openSettings('models')}
            />
          )}

          {isScriptStage && (
            <ScriptRoom
              activeSubTab={activeScriptSubTab}
              onChangeSubTab={(sub) => setSection(sub)}
              isEpisodicLens={isEpisodicLens}
              sceneCount={(activeEpisode.breakdown || []).length}
              episodeCount={state.episodes.length}
              adaptationCount={(state.adaptations || []).length}
              onNextStage={() => setSection('assets')}
              scriptProps={{
                episode: activeEpisode,
                workspaceDir: state.project.workspaceDir,
                project: state.project,
                bible: state.bible,
                episodeCount: state.episodes.length,
                assetCount: state.assets.length,
                onSave: async (scriptMd, syncShots) => {
                  const next = await api.saveScript(scriptMd, syncShots);
                  setState(next);
                  void refreshStripboard();
                  showToast(syncShots ? '剧本已保存并自动补建新场次镜头' : '剧本与场次拆解表已保存');
                },
                onExtractBreakdown: async () => {
                  const next = await api.extractBreakdown();
                  setState(next);
                  void refreshStripboard();
                  showToast('已提取最新场次拆解表并同步顺场表');
                },
                onUploadScriptFile: handleUploadScriptFile,
                onIngestCurrentScript: handleIngestCurrentScript,
                onExtractAssets: handleExtractAssetsPipeline,
                onGenerateStoryboard: handleGenerateStoryboardPipeline,
                onBatchGenerateVideo: handleBatchGenerateVideoPipeline,
                onSaveBible: async (patch) => {
                  const next = await api.updateBible(patch);
                  setState(next);
                  showToast('故事大纲与视觉设定已保存');
                },
                onNavigateStage: (stage) => setSection(stage),
                onAskAgent: handleAskAgentWithPrompt,
                onWorkspaceUpdated: (next) => {
                  setState(next);
                  void refreshStripboard();
                  void refreshCatalog();
                },
                onToast: showToast,
              }}
              matrixProps={{
                project: state.project,
                episodes: state.episodes,
                activeEpisodeId: activeEpisode.id,
                stripboard,
                onRefreshStripboard: refreshStripboard,
                onBatchGenerate: async (count) => {
                  const next = await api.batchGenerateEpisodes(count);
                  setState(next);
                  void refreshCatalog();
                  showToast(`已规划 ${next.episodes.length} 集剧集列表与顺场表`);
                },
                onUpdateEpisode: async (epId, patch) => {
                  const next = await api.updateEpisodeInSeries(epId, patch);
                  setState(next);
                },
                onEnterEpisode: (epId, target) => handleSwitchEpisode(epId, target),
                onAskAgent: handleAskAgentWithPrompt,
              }}
              adaptProps={{
                adaptations: state.adaptations || [],
                mediaPoolItems,
                assets: state.assets,
                onAnalyze: async (src, type) => {
                  const res = await api.analyzeAdaptation(src, type);
                  setState(res.state);
                  showToast('参考拆解与改编方向已生成');
                },
                onDeconstructLocalVideo: async (payload) => {
                  let res;
                  if (payload.file) {
                    showToast(`正在导入 ${payload.file.name} 并逐镜抽帧扒片…`);
                    const uploaded = await api.uploadBinaryMediaStream(payload.file);
                    void refreshMediaPool();
                    res = await api.deconstructLocalVideo(
                      uploaded.item?.id
                        ? { mediaPoolItemId: uploaded.item.id, maxShots: payload.maxShots }
                        : {
                            absPath: uploaded.absPath,
                            title: uploaded.fileName,
                            maxShots: payload.maxShots,
                          }
                    );
                  } else {
                    showToast('正在启动本机 FFmpeg 逐镜抽帧扒片…');
                    res = await api.deconstructLocalVideo({
                      mediaPoolItemId: payload.mediaPoolItemId,
                      localFilePath: payload.localFilePath,
                      absPath: payload.localFilePath,
                      maxShots: payload.maxShots,
                    });
                  }
                  if (res.state) setState(res.state);
                  if (res.ok === false) {
                    throw new Error(res.error || '本机 FFmpeg 扒片失败');
                  }
                  const shotCount = res.skeleton?.shots?.length || 0;
                  showToast(`扒片完成：已提取 ${shotCount} 个真实关键帧与切点时间码`);
                },
                onBuildCanvas: async (aid, did) => {
                  const next = await api.buildAdaptationCanvas(aid, did);
                  setState(next);
                  setSection('canvas');
                  showToast('已将选定参考结构编译进分镜画布');
                },
              }}
            />
          )}

          {isAssetsStage && (
            <AssetsRoom
              activeSubTab={assetsSubTab}
              onChangeSubTab={setAssetsSubTab}
              assetCount={state.assets.length}
              mediaCount={mediaPoolItems.length}
              onNextStage={() => setSection('studio')}
              onWorkspaceUpdated={setState}
              assetsProps={{
                assets: state.assets,
                episode: activeEpisode,
                episodeCount: state.episodes.length,
                sharedAssets,
                onCreateAsset: async (asset) => {
                  const next = await api.createAsset(asset);
                  setState(next);
                  showToast('已加入本项目独享资产库');
                },
                onCreateSharedAsset: handleCreateSharedAsset,
                onPromoteToShared: handlePromoteAssetToShared,
                onUseSharedAsset: handleUseSharedAsset,
                onDeleteSharedAsset: handleDeleteSharedAsset,
                onUpdateAsset: async (id, patch) => {
                  const next = await api.updateAsset(id, patch);
                  setState(next);
                },
                onSearchGlobalAssets: handleSearchGlobalAssets,
                onImportGlobalAsset: handleImportGlobalAsset,
                onExtractFromScript: () => handleExtractAssetsPipeline('episode'),
                onAskAgent: handleAskAgentWithPrompt,
              }}
              mediaPoolProps={mediaPoolProps}
            />
          )}

          {isMediaStage && (
            <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
              <MediaPoolPanel mode="full" {...mediaPoolProps} />
            </div>
          )}

          {isExportsStage && (
            <ExportManagerView
              projectTitle={state.project.title}
              episodeCode={activeEpisode.code}
              shotCount={activeEpisode.shots.length}
              nodeCount={(activeEpisode.canvasNodes || []).length}
              exportsList={exportHistory}
              exportsDir={exportsDir || `${state.project.workspaceDir}\\exports`}
              showLutName={state.project.showLutName}
              showLutSize={state.project.showLutSize}
              loading={exportHistoryLoading}
              onRefresh={refreshExportHistory}
              onExportDeliverable={async (fmt, opts) => {
                const res = await handleExportDeliverable(fmt, opts);
                await refreshExportHistory();
                return res;
              }}
              onUploadShowLut={async (fileName, content) => {
                const res = await api.uploadShowLut({ fileName, content });
                if (res.state) setState(res.state);
                showToast(`已挂载全剧 Show LUT：${res.lut?.fileName || fileName}`);
                return res;
              }}
              onClearShowLut={async () => {
                const res = await api.uploadShowLut({ clear: true });
                if (res.state) setState(res.state);
                showToast('已移除全剧 Show LUT');
                return res;
              }}
              onImportNle={async (fileName, content) => {
                const res = await api.importNleTimeline({
                  episodeId: activeEpisode.id,
                  fileName,
                  content,
                });
                if (res.state) setState(res.state);
                showToast(`已从 ${fileName} 回导 ${res.importedCount || 0} 个镜头`);
                return res;
              }}
              onCompileDraftAnimatic={async () => {
                const res = await api.compileDraftAnimatic();
                if (res.state) setState(res.state);
                if (res.ok === false) throw new Error(res.error || '草稿预演编译失败');
                await refreshExportHistory();
                showToast('2 秒快速预演编译完成');
                return res;
              }}
              onDeleteExport={async (id) => {
                const res = await api.deleteExportRecord(id);
                if (res.ok) setExportHistory(res.exports || []);
                showToast('已删除该导出记录');
              }}
              onRevealPath={async (filePath) => {
                const res = await api.revealExportPath(filePath);
                if (!res.ok) {
                  showToast(res.error || '无法打开本地目录');
                }
              }}
            />
          )}

          {section === 'canvas' && (
            <DirectorCanvas
              episode={activeEpisode}
              aspectRatio={state.project.aspectRatio}
              assets={state.assets}
              models={models}
              onSaveCanvas={async (nodes, edges) => {
                const next = await api.saveCanvas(nodes, edges);
                setState(next);
              }}
              onAddNode={async (node) => {
                const res = await api.addCanvasNode(node);
                setState(res.state);
                showToast(`已在画布创建「${res.node.title}」`);
                return res.node;
              }}
              onUpdateNode={async (nodeId, patch) => {
                const next = await api.updateCanvasNode(nodeId, patch);
                setState(next);
              }}
              onRunNode={async (nodeId) => {
                try {
                  const res = await api.runCanvasNode(nodeId);
                  if (
                    res &&
                    typeof res === 'object' &&
                    'needsProviderConfig' in res &&
                    res.needsProviderConfig
                  ) {
                    if (res.state) setState(res.state);
                    showToast('尚未配置模型网关：可在右上角「⚙️ 设置」填 API Key，或点画布左上角「沙盒演练 ON」零成本试跑全链路', 5000);
                    return;
                  }
                  if (res && typeof res === 'object' && 'ok' in res && res.ok === false) {
                    if (res.state) setState(res.state);
                    showToast(res.error || '节点执行被拦截，请检查锁定状态或模型配置');
                    return;
                  }
                  const nextState =
                    res && typeof res === 'object' && 'state' in res && res.state
                      ? res.state
                      : (res as WorkspaceState);
                  if (nextState && nextState.project) {
                    setState(nextState);
                  }
                  showToast('节点已执行并追加新 Take 版本至 takeHistory');
                } catch (err) {
                  const msg = (err as Error)?.message || '执行异常';
                  if (/provider|api\s*key|未配置|needsProviderConfig/i.test(msg)) {
                    showToast('尚未配置模型网关：请配置 API Key 或开启画布左上角「沙盒演练」试跑');
                  } else {
                    showToast(`节点执行失败：${msg}`);
                  }
                }
              }}
              onRunDownstream={async (nodeId) => {
                const res = await api.runCanvasDownstream(nodeId);
                if (res.state) setState(res.state);
                if (res.needsProviderConfig) {
                  showToast('尚未配置模型网关：可开启画布左上角「沙盒演练 ON」零成本跑通子链', 4500);
                  return;
                }
                if (res.ok === false) {
                  showToast(res.error || '子链执行失败');
                  return;
                }
                showToast(`已按 DAG 拓扑执行下游子链（成功 ${res.succeededCount ?? res.count ?? 0} 个节点）`);
              }}
              onRunGroup={async (groupId) => {
                const res = await api.runCanvasGroup(groupId);
                if (res.state) setState(res.state);
                if (res.needsProviderConfig) {
                  showToast('尚未配置模型网关：可开启画布左上角「沙盒演练 ON」零成本运行整组', 4500);
                  return;
                }
                if (res.ok === false) {
                  showToast(res.error || '整组执行失败');
                  return;
                }
                showToast(`分组批量执行完成（成功 ${res.succeededCount ?? res.count ?? 0} 个节点）`);
              }}
              onExtractVideoFrame={async (nodeId, position) => {
                const res = await api.extractCanvasVideoFrame(nodeId, position);
                if (res.state) setState(res.state);
                if (!res.ok) {
                  showToast(res.error || '视频抽帧失败');
                  return;
                }
                showToast(`已抽取${position === 'first' ? '首帧' : '尾帧'}并创建下游参考图节点`);
              }}
              sandboxMode={Boolean(state.project.sandboxMode)}
              onToggleSandboxMode={async () => {
                const nextMode = !state.project.sandboxMode;
                const next = await api.updateProject({ sandboxMode: nextMode });
                setState(next);
                showToast(
                  nextMode
                    ? '已开启沙盒演练模式（$0 本机 FFmpeg / 故事板帧跑通全链路，接入真模型后自动切真模型）'
                    : '已关闭沙盒演练模式'
                );
              }}
              onRunAll={async () => {
                const res = await api.runAllCanvasNodes();
                if (res.state) setState(res.state);
                if (res.needsProviderConfig) {
                  showToast('尚未配置模型网关：可填 API Key 或开启画布左上角「沙盒演练 ON」试跑全部节点', 4500);
                  return;
                }
                setJobsOpen(true);
                showToast(`已按拓扑顺序批量执行 ${res.count ?? 0} 个未锁定画布节点`);
              }}
              onSpawnAbBranch={async (sourceNodeId) => {
                const next = await api.spawnAbBranch(
                  sourceNodeId,
                  'MiniMax H3 Developer',
                  'Seedance 2.6 Pro'
                );
                setState(next);
                showToast('已派生 A/B 双模型对比分支（H3 低成本 vs Seedance 旗舰）');
              }}
              onSetConsistencyLock={async (lock) => {
                const next = await api.setConsistencyLock(lock);
                setState(next);
                showToast(lock.locked ? '画布全局一致性锁已开启' : '画布全局一致性锁已关闭');
              }}
              onAutoLayout={async () => {
                const next = await api.autoLayoutCanvas();
                setState(next);
                showToast('已按 6 列工业流水线自动分层排布');
              }}
              onUploadNodeMedia={async (nodeId, shotId, file) => {
                if (shotId && file.size < 20 * 1024 * 1024) {
                  await handleImportMedia(shotId, file);
                } else {
                  const uploaded = await api.uploadBinaryMediaStream(file);
                  const next = await api.updateCanvasNode(nodeId, {
                    status: 'done',
                    ownership: 'external_import',
                    data: {
                      previewUrl: uploaded.previewUrl,
                      fileUrl: uploaded.previewUrl,
                      mediaPoolItemId: uploaded.item?.id,
                    } as any,
                  });
                  setState(next);
                  void refreshMediaPool();
                  showToast(`已通过流式上传 ${file.name} 至画布节点并入媒体池`);
                }
              }}
              onToggleShotLock={async (shot) => {
                const res = await api.updateShot(shot.id, {
                  ownership: shot.ownership === 'locked' ? 'user_edited' : 'locked',
                });
                setState(res.state);
              }}
              onOpenTheatre={() => setTheatreOpen(true)}
              onOpen3dStage={() => setStage3dOpen(true)}
              onOpenCodeMotion={openCodeMotion}
              onSelectionChange={setSelectedCanvasNodes}
              canUndo={state.canUndo}
              canRedo={Boolean(state.canRedo)}
              onUndo={handleUndo}
              onRedo={handleRedo}
              agentActiveNodeIds={agentActiveNodeIds}
              workspaceTitle={state.project.title}
              zenMode={zenMode}
              onToggleZenMode={() => setZenMode((v) => !v)}
              onNavigateSection={(targetSec) => {
                setZenMode(false);
                setSection(targetSec);
              }}
              mediaPool={mediaPoolProps}
              onQuickExport={async (fmt) => {
                await handleExportDeliverable(fmt);
              }}
              onAskAgentBuildCanvas={() => {
                setAgentOpen(true);
                const lensPrompt =
                  lens === 'image_design'
                    ? `请帮我为《${state.project.title}》在画布搭建一套视觉设计工作流（参考资产、多风格生图变体与输出节点并连线）`
                    : lens === 'audio_mv'
                      ? `请帮我为《${state.project.title}》在画布搭建一套音画 MV 工作流（配音/BGM 音频节点、节奏画面节点与成片输出并连线）`
                      : lens === 'free_canvas'
                        ? `请帮我为《${state.project.title}》在无限画布搭建一套多模态工作流节点并完成连线`
                        : `请帮我为《${state.project.title}》的 ${activeEpisode.code} 在画布搭建一套完整创作工作流（含文本、参考图与视频/音频节点并连线）`;
                setAgentPrefill(lensPrompt);
              }}
            />
          )}

          {section === 'studio' && (
            <StoryboardStudio
              episode={activeEpisode}
              assets={state.assets}
              models={models}
              aspectRatio={state.project.aspectRatio}
              selectedShotId={selectedShotId}
              onSelectShot={setSelectedShotId}
              onUpdateShot={async (shotId, patch) => {
                const res = await api.updateShot(shotId, patch);
                setState(res.state);
              }}
              onCreateShot={handleCreateShot}
              onDeleteShot={async (shotId) => {
                const next = await api.deleteShot(shotId);
                setState(next);
                showToast('已移除镜头');
              }}
              onReorderShots={async (orderedIds) => {
                const next = await api.reorderShots(orderedIds);
                setState(next);
              }}
              onImportMedia={handleImportMedia}
              onRunShotJob={async (shot: Shot, kind) => {
                await handleBatchGenerateVideoPipeline(kind, [shot.id]);
              }}
              onBatchRunPipeline={async (kind, shotIds) => {
                await handleBatchGenerateVideoPipeline(kind, shotIds);
              }}
              onAskAgentAboutShot={(shot) => {
                setAgentOpen(true);
                setAgentPrefill(`帮我优化 ${shot.code}（${shot.title}）的运镜与提示词，保持全剧一致性`);
              }}
              onAddDailiesNote={async (shotId, comment) => {
                const next = await api.addDailiesNote(shotId, {
                  author: '导演',
                  role: 'director',
                  timecode: '00:01.4',
                  comment,
                });
                setState(next);
                showToast('已添加 Dailies 审片批注并标记本镜待局部返修');
              }}
              onOpenTheatre={() => setTheatreOpen(true)}
              onOpenCanvas={() => setSection('canvas')}
              onOpenTimeline={() => setSection('timeline')}
              onGenerateFromScript={() => handleGenerateStoryboardPipeline({ syncToCanvas: true })}
              onQuickExport={(fmt) => handleExport(fmt)}
              onWorkspaceUpdated={setState}
              onToast={showToast}
            />
          )}

          {isReviewStage && (
            <ReviewEditHub
              activeSubTab={activeReviewSubTab}
              onChangeSubTab={(sub) => setSection(sub)}
              openReviewCount={openReviewCount}
              shotCount={activeEpisode.shots.length}
              onOpenCodeMotion={openCodeMotion}
              onWorkspaceUpdated={setState}
              reviewProps={{
                projectTitle: state.project.title,
                aspectRatio: state.project.aspectRatio,
                episode: activeEpisode,
                draftAnimaticUrl: activeEpisode.draftAnimaticUrl || null,
                masterVideoUrl: lastExportedVideoUrl,
                annotations: reviewAnnotations,
                diffs: reviewDiffs,
                onCompileDraftAnimatic: async () => {
                  const res = await api.compileDraftAnimatic();
                  if (res.state) setState(res.state);
                  if (res.ok === false) {
                    throw new Error(res.error || '草稿预演编译失败');
                  }
                  showToast(
                    `2 秒草稿预演完成${typeof res.elapsedMs === 'number' ? `（${res.elapsedMs}ms · $0）` : ''}`
                  );
                  return {
                    downloadUrl: res.downloadUrl || res.draftAnimaticUrl || undefined,
                    durationSec: res.durationSec,
                    elapsedMs: res.elapsedMs,
                  };
                },
                onCompileMasterVideo: () => handleExportDeliverable('ffmpeg'),
                onAddAnnotation: async (payload) => {
                  const res = await api.addReviewAnnotation(payload);
                  if (res.state) setState(res.state);
                  if (res.ok === false) {
                    throw new Error(res.error || '添加审片批注失败');
                  }
                  showToast('已钉入画框审片批注并同步分镜 Dailies');
                },
                onDeleteAnnotation: async (annotationId) => {
                  const res = await api.deleteReviewAnnotation(annotationId);
                  if (res.state) setState(res.state);
                  if (res.ok === false) {
                    throw new Error(res.error || '删除批注失败');
                  }
                  showToast('已删除审片批注');
                },
                onDigestAnnotations: async (annotationIds) => {
                  const res = await api.digestReviewAnnotations(annotationIds);
                  if (res.state) setState(res.state);
                  if (res.ok === false) {
                    throw new Error(res.error || 'Agent 消化批注失败');
                  }
                  const count = res.digestedCount ?? res.diffs?.length ?? 0;
                  showToast(
                    count > 0
                      ? `Cowork Agent 已消化 ${count} 条批注并生成修改 Diff`
                      : res.message || '当前没有待消化的 open 审片批注'
                  );
                },
                onResolveDiff: async (diffId, action) => {
                  const res = await api.resolveReviewDiff(diffId, action);
                  if (res.state) setState(res.state);
                  if (res.ok === false) {
                    throw new Error(res.error || '处理修改 Diff 失败');
                  }
                  showToast(
                    action === 'accept' ? '已采纳新版本并同步至分镜与画布' : '已一键回退至修改前版本'
                  );
                },
                onToggleShotLock: async (shot) => {
                  const res = await api.updateShot(shot.id, {
                    ownership: shot.ownership === 'locked' ? 'user_edited' : 'locked',
                  });
                  setState(res.state);
                  showToast(
                    shot.ownership === 'locked'
                      ? `已解锁镜头 ${shot.code}`
                      : `已锁定定稿 ${shot.code}（Agent 修改硬拦截）`
                  );
                },
                onOpenCanvas: () => setSection('canvas'),
                onOpenCodeMotion: openCodeMotion,
              }}
              timelineProps={{
                episode: activeEpisode,
                aspectRatio: state.project.aspectRatio,
                onUpdateShot: async (shotId, patch) => {
                  const res = await api.updateShot(shotId, patch);
                  setState(res.state);
                },
                onUpdateEpisodeMeta: async (patch) => {
                  const next = await api.updateEpisodeMeta(patch);
                  setState(next);
                },
                onUpdateAudioClip: async (clipId, patch) => {
                  const next = await api.updateAudioClip(clipId, patch);
                  setState(next);
                },
                onAddAudioClip: async (clip) => {
                  const next = await api.addAudioClip(clip);
                  setState(next);
                  showToast('已在时间线插入声效轨');
                },
                onUploadAudioClip: async (track, file) => {
                  const base64 = await readFileAsBase64(file);
                  const res = await api.uploadAudioClip(
                    track,
                    file.name,
                    base64,
                    file.name.replace(/\.[^.]+$/, '')
                  );
                  const next =
                    res && typeof res === 'object' && 'state' in res && res.state
                      ? res.state
                      : (res as WorkspaceState);
                  if (next && next.project) setState(next);
                  showToast(`已上传音频「${file.name}」至 ${track.toUpperCase()} 轨道`);
                },
                onExport: (fmt) => handleExport(fmt),
              }}
            />
          )}
        </main>

        {/* Right Toggleable Personal Director Agent OS Drawer */}
        {showRightAgent && (
          <DirectorAgentPanel
            messages={state.messages}
            busy={agentBusy}
            liveSteps={agentLiveSteps}
            liveVisionCount={agentLiveVisionCount}
            liveReplyText={agentLiveReply}
            liveReasoningText={agentLiveReasoning}
            pendingTurnApproval={pendingTurnApproval}
            onResolveTurnApproval={handleResolveTurnApproval}
            onStop={handleStopAgent}
            prefill={agentPrefill}
            selectedNodes={selectedCanvasNodes}
            onClearSelectedNodes={() => setSelectedCanvasNodes([])}
            onConsumePrefill={() => setAgentPrefill('')}
            onSend={handleChatAgent}
            enabledSkillsCount={enabledSkillsCount}
            agentConfig={agentConfig}
            onSaveAgentConfig={async (patch) => {
              const saved = await api.saveAgentConfig(patch);
              setAgentConfig(saved);
              showToast(
                saved.provider === 'local'
                  ? '已切换为本地离线导演引擎'
                  : `已接入 ${saved.presetName || saved.provider} · ${saved.model}`
              );
            }}
            onTestAgentConfig={(cfg) => api.testAgentConfig(cfg)}
            localAgents={localAgents}
            selectedLocalAgentId={selectedLocalAgentId}
            onSelectLocalAgent={setSelectedLocalAgentId}
            onOpenSettings={() => openSettings('models')}
            isBlankEpisode={
              (activeEpisode.canvasNodes || []).length === 0 &&
              (activeEpisode.shots || []).length === 0
            }
          />
        )}
      </div>

      {/* Unified macOS-Style Studio Settings Modal (Models · MCP/OpenAPI · Skills) */}
      <StudioSettingsModal
        open={settingsOpen}
        activeTab={settingsTab}
        onChangeTab={setSettingsTab}
        onClose={() => setSettingsOpen(false)}
        themePref={themePref}
        onChangeTheme={setThemePref}
        agentConfig={agentConfig}
        onSaveAgentConfig={async (patch) => {
          const saved = await api.saveAgentConfig(patch);
          setAgentConfig(saved);
          showToast(
            saved.provider === 'local'
              ? '已切换为本地离线导演引擎'
              : `已保存内置导演大脑：${saved.presetName || saved.provider} · ${saved.model}`
          );
        }}
        onTestAgentConfig={(cfg) => api.testAgentConfig(cfg)}
        connectHubProps={connectHubProps}
        skillsProps={skillsProps}
      />

      <TheatreModal
        open={theatreOpen}
        projectTitle={state.project.title}
        shots={activeEpisode.shots}
        canvasNodes={activeEpisode.canvasNodes || []}
        lastExportedVideoUrl={lastExportedVideoUrl}
        aspectRatio={state.project.aspectRatio}
        onClose={() => setTheatreOpen(false)}
      />

      <Stage3DModal
        open={stage3dOpen}
        onClose={() => setStage3dOpen(false)}
        onCaptureToCanvas={async (payload) => {
          const next = await api.captureStage3d(payload);
          setState(next);
          setSection('canvas');
          showToast(
            payload.wireToVideo
              ? `已截取 3D 机位（${payload.angleLabel}）并自动连线 Image → Video 节点！`
              : `已截取 3D 机位参考图（${payload.angleLabel}）上画布`
          );
        }}
      />

      <CodeMotionModal
        open={codeMotionOpen}
        aspectRatio={state.project.aspectRatio}
        onClose={() => {
          setCodeMotionOpen(false);
          if (codeMotionRenderedRef.current) {
            codeMotionRenderedRef.current = false;
            setSection('canvas');
          }
        }}
        onRenderMotion={async (payload) => {
          const res = await api.renderCodeMotion({
            ...payload,
            aspectRatio: state.project.aspectRatio,
            addToCanvas: true,
          });
          if (res.state) setState(res.state);
          if (res.ok === false) {
            throw new Error(res.error || '代码动效渲染失败');
          }
          codeMotionRenderedRef.current = true;
          void refreshMediaPool();
          showToast(`已通过本机 FFmpeg 渲染代码动效「${payload.title}」并送上画布（$0）`);
          return {
            ok: res.ok ?? true,
            svgUrl: res.svgUrl,
            mp4Url: res.mp4Url,
            previewUrl: res.previewUrl || res.mp4Url || res.svgUrl,
          };
        }}
      />

      <WorkbenchCustomizerModal
        open={workbenchModalOpen}
        currentConfig={workbench}
        onClose={() => setWorkbenchModalOpen(false)}
        onSave={handleSaveWorkbench}
        onSavedGlobalDefault={(msg) => showToast(msg)}
      />

      <McpQuickConnectModal
        open={mcpModalOpen}
        mcpToolCount={mcpToolCount || 51}
        workspaceDir={state.project.workspaceDir}
        onClose={() => setMcpModalOpen(false)}
        onOpenFullEcosystem={() => openSettings('ecosystem')}
        onToast={showToast}
      />

      <CommandPaletteModal
        open={paletteOpen}
        commands={paletteCommands}
        onClose={() => setPaletteOpen(false)}
      />

      {toast && <div className="toast">{toast}</div>}
      {section !== 'home' && (
        <BatchQueueDrawer
          onWorkspaceRefresh={() => {
            api.getWorkspace().then(setState).catch(() => {});
          }}
          onToast={showToast}
        />
      )}
      <UpdateBanner />
    </div>
  );
}
