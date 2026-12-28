import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  FileUp,
  FolderOpen,
  GitBranch,
  LayoutGrid,
  Link2,
  List,
  Network,
  Search,
  Sparkles,
  Terminal,
  Trash2,
  Unlink,
  X,
} from 'lucide-react';
import type {
  AgentConnector,
  HubCatalog,
  ProjectSummary,
  ProjectTemplate,
  WorkbenchConfig,
  WorkbenchModuleId,
} from '../types';
import {
  WORKBENCH_MODULES,
  WORKBENCH_PRESETS,
  loadUserDefaultWorkbench,
  normalizeWorkbenchConfig,
} from '../data/workbenchPresets';
import { AppleSelect } from './AppleSelect';
import { useI18n } from '../i18n';

export type WorkspaceLensId =
  | 'free_canvas'
  | 'image_design'
  | 'audio_mv'
  | 'short_film'
  | 'short_drama'
  | 'cinema_series';

interface LensOption {
  id: WorkspaceLensId;
  label: string;
  shortLabel: string;
  desc: string;
  defaultAspect: string;
  aspects: string[];
  defaultEpisodes: number;
  episodic: boolean;
  icon: React.ReactNode;
}

const WORKSPACE_LENSES: LensOption[] = [
  {
    id: 'short_drama',
    label: '剧集 / 影片工作台',
    shortLabel: '剧集 / 影片',
    desc: '完整制片流：剧本拆解 → 资产锁定 → 分镜台 → 画布 → 审片导出',
    defaultAspect: '9:16',
    aspects: ['9:16', '16:9', '2.39:1', '1:1', '3:4', '4:5'],
    defaultEpisodes: 12,
    episodic: true,
    icon: <Clapperboard size={15} />,
  },
  {
    id: 'free_canvas',
    label: '自由画布工作台',
    shortLabel: '自由画布',
    desc: '零剧组菜单，纯净无限节点画布（生图 / 视频 / 音频自由连线）',
    defaultAspect: '16:9',
    aspects: ['16:9', '9:16', '1:1', '3:4', '4:5', '2.39:1'],
    defaultEpisodes: 1,
    episodic: false,
    icon: <Network size={15} />,
  },
];

function normalizeUiLens(raw?: string): 'short_drama' | 'free_canvas' {
  if (raw === 'free_canvas' || raw === 'image_design' || raw === 'audio_mv') {
    return 'free_canvas';
  }
  return 'short_drama';
}

const ALL_ASPECT_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '16:9', label: '16:9 横屏（短片 / MV / 精品剧）' },
  { value: '9:16', label: '9:16 竖屏（短剧 / 漫剧 / 信息流广告）' },
  { value: '1:1', label: '1:1 方形（海报 / 封面 / 电商主图）' },
  { value: '3:4', label: '3:4 竖版设计（小红书 / 角色立绘）' },
  { value: '4:5', label: '4:5 社媒画幅（海报 / 商业视觉）' },
  { value: '2.39:1', label: '2.39:1 变形宽银幕（院线电影 / 预告片）' },
];

const EPISODE_PRESETS = [1, 12, 24, 60, 100] as const;

const ASPECT_FILTERS = [
  { id: 'all', label: '全部' },
  { id: '16:9', label: '16:9' },
  { id: '9:16', label: '9:16' },
  { id: '1:1', label: '1:1' },
  { id: '3:4', label: '3:4' },
  { id: '2.39:1', label: '2.39:1' },
] as const;

const LENS_LABEL_MAP: Record<string, string> = {
  free_canvas: '自由画布',
  image_design: '生图设计',
  audio_mv: '音频 MV',
  short_film: '短片',
  short_drama: '短剧漫剧',
  cinema_series: '精品影视',
  premium_series: '精品影视',
  cinema_film: '精品影视',
};

function isEpisodicFormat(fmt?: string): boolean {
  return (
    fmt === 'short_drama' ||
    fmt === 'cinema_series' ||
    fmt === 'premium_series' ||
    fmt === 'cinema_film'
  );
}

function formatProjectStats(p: ProjectSummary): string {
  const lensTag = LENS_LABEL_MAP[p.formatType] || '';
  if (!isEpisodicFormat(p.formatType)) {
    const unitPart = p.shotCount > 0 ? `${p.shotCount} 镜` : lensTag || '通用工程';
    return `${unitPart}${p.genre ? ` · ${p.genre.split('·')[0].trim()}` : ''}`;
  }
  return `${p.episodeCount} 集 · ${p.shotCount} 镜${p.genre ? ` · ${p.genre.split('·')[0].trim()}` : ''}`;
}

function formatProjectDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${mi}`;
}

function detectMediaKind(file: File): 'image' | 'video' | 'audio' | 'text' {
  const mime = (file.type || '').toLowerCase();
  const name = file.name.toLowerCase();
  if (mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/.test(name)) {
    return 'image';
  }
  if (mime.startsWith('video/') || /\.(mp4|mov|webm|mkv|avi|m4v)$/.test(name)) {
    return 'video';
  }
  if (mime.startsWith('audio/') || /\.(mp3|wav|m4a|ogg|flac|aac|opus)$/.test(name)) {
    return 'audio';
  }
  return 'text';
}

function isLinkedProject(p: ProjectSummary): boolean {
  return Boolean((p as ProjectSummary & { isLinked?: boolean }).isLinked);
}

function isBlankPlaceholderCover(p: ProjectSummary): boolean {
  const url = String(p.coverUrl || '');
  if (!url) return true;
  if (p.shotCount === 0 && (url.endsWith('.svg') || url.includes('blank') || url.includes('cover'))) {
    return true;
  }
  return false;
}

function getViewfinderDimensions(aspect?: string): { width: number; height: number } {
  switch (aspect) {
    case '9:16':
      return { width: 48, height: 82 };
    case '3:4':
      return { width: 58, height: 76 };
    case '1:1':
      return { width: 68, height: 68 };
    case '2.39:1':
      return { width: 122, height: 52 };
    default:
      return { width: 112, height: 64 };
  }
}

interface StudioStatusSummary {
  aiEngineLabel: string;
  aiEngineReady: boolean;
  mediaModelCount: number;
  totalModelCount: number;
  storageLabel: string;
}

interface Props {
  catalog: HubCatalog | null;
  activeConnector: string;
  mcpToolCount?: number;
  studioStatus?: StudioStatusSummary;
  onOpenSettingsTab?: (tab: 'models' | 'ecosystem' | 'skills' | 'storage') => void;
  onOpenMcpModal?: () => void;
  onSelectConnector: (c: AgentConnector) => Promise<void>;
  onOpenProject: (projectId: string) => Promise<void>;
  onDeleteProject: (projectId: string) => Promise<void>;
  onCreateProject: (payload: {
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
  }) => Promise<void>;
  onLinkExternalFolder?: (payload: {
    folderPath: string;
    title?: string;
    workspaceLens?: string;
  }) => Promise<void>;
  onCreateFromNle?: (payload: {
    fileName: string;
    content: string;
    title?: string;
    aspectRatio?: string;
    nasRootPath?: string;
  }) => Promise<void>;
  onGoConnectHub: () => void;
}

export const HomeHub: React.FC<Props> = ({
  catalog,
  mcpToolCount = 57,
  studioStatus,
  onOpenSettingsTab,
  onOpenMcpModal,
  onOpenProject,
  onDeleteProject,
  onCreateProject,
  onLinkExternalFolder,
  onCreateFromNle,
  onGoConnectHub,
}) => {
  const { t } = useI18n();
  const [idea, setIdea] = useState('');
  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizMode, setWizMode] = useState<'blank' | 'template'>('blank');
  const [wizTitle, setWizTitle] = useState('');
  const [wizFormat, setWizFormat] = useState<WorkspaceLensId>('short_drama');
  const [wizTemplateId, setWizTemplateId] = useState('tpl_suspense_short');
  const [wizAspect, setWizAspect] = useState('9:16');
  const [wizTargetEpisodes, setWizTargetEpisodes] = useState<number>(12);
  const [wizLogline, setWizLogline] = useState('');
  const [wizWorkbench, setWizWorkbench] = useState<WorkbenchConfig>(() =>
    loadUserDefaultWorkbench()
  );
  const [creating, setCreating] = useState(false);
  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [linkFolderPath, setLinkFolderPath] = useState('');
  const [linkTitle, setLinkTitle] = useState('');
  const [linkLens, setLinkLens] = useState<WorkspaceLensId>('free_canvas');
  const [linkingFolder, setLinkingFolder] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [nleModalOpen, setNleModalOpen] = useState(false);
  const [nleFileName, setNleFileName] = useState('');
  const [nleContent, setNleContent] = useState('');
  const [nleTitle, setNleTitle] = useState('');
  const [nleAspect, setNleAspect] = useState('16:9');
  const [nleNasRoot, setNleNasRoot] = useState('');
  const [nleImporting, setNleImporting] = useState(false);
  const [nleError, setNleError] = useState<string | null>(null);
  const [importDragOver, setImportDragOver] = useState(false);
  const [wizardDragOver, setWizardDragOver] = useState(false);
  const [projSearch, setProjSearch] = useState('');
  const [projAspectFilter, setProjAspectFilter] = useState<string>('all');
  const [projViewMode, setProjViewMode] = useState<'grid' | 'list'>('grid');
  const [showAllProjects, setShowAllProjects] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const scriptFileInputRef = useRef<HTMLInputElement>(null);
  const nleFileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!wizardOpen && !linkModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (linkModalOpen && !linkingFolder) {
        e.preventDefault();
        setLinkModalOpen(false);
      } else if (wizardOpen && !creating) {
        e.preventDefault();
        setWizardOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [wizardOpen, creating, linkModalOpen, linkingFolder]);

  const projects = catalog?.projects || [];
  const filteredProjects = useMemo(() => {
    const q = projSearch.trim().toLowerCase();
    return projects.filter((p) => {
      if (projAspectFilter !== 'all' && p.aspectRatio !== projAspectFilter) return false;
      if (!q) return true;
      const lensName = LENS_LABEL_MAP[p.formatType] || '';
      const hay = `${p.title} ${p.genre || ''} ${p.subtitle || ''} ${p.tier || ''} ${p.formatType || ''} ${lensName}`.toLowerCase();
      return hay.includes(q);
    });
  }, [projects, projSearch, projAspectFilter]);

  const visibleGridProjects = showAllProjects ? filteredProjects : filteredProjects.slice(0, 8);
  const templates = catalog?.templates || [];
  const curatedSamples = useMemo(() => {
    const preferredIds = ['tpl_suspense_short', 'tpl_hybrid_live_en', 'tpl_commercial_tvc'];
    const picked = preferredIds
      .map((id) => templates.find((tpl) => tpl.id === id))
      .filter((tpl): tpl is ProjectTemplate => Boolean(tpl));
    return picked.length > 0 ? picked : templates.slice(0, 3);
  }, [templates]);

  const toggleWizModule = (modId: WorkbenchModuleId) => {
    setWizWorkbench((prev) => {
      const exists = prev.enabledModules.includes(modId);
      if (exists) {
        if (prev.enabledModules.length <= 1) return prev;
        const nextMods = prev.enabledModules.filter((m) => m !== modId);
        return normalizeWorkbenchConfig({
          ...prev,
          presetId: 'custom',
          enabledModules: nextMods,
          defaultModule: nextMods.includes(prev.defaultModule) ? prev.defaultModule : nextMods[0],
        });
      }
      return normalizeWorkbenchConfig({
        ...prev,
        presetId: 'custom',
        enabledModules: [...prev.enabledModules, modId],
      });
    });
  };

  const applyWizPreset = (presetId: string) => {
    const preset = WORKBENCH_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setWizWorkbench(normalizeWorkbenchConfig(preset.config));
    const isCanvasOnly =
      preset.config.enabledModules.length <= 3 &&
      preset.config.defaultModule === 'canvas' &&
      !preset.config.showEpisodeList;
    setWizFormat(isCanvasOnly ? 'free_canvas' : 'short_drama');
    if (isCanvasOnly) {
      setWizAspect('16:9');
      setWizTargetEpisodes(1);
    }
  };

  const openEpisodicWizard = () => {
    const initialWb = loadUserDefaultWorkbench();
    setWizMode('blank');
    setWizWorkbench(initialWb);
    const isCanvasDefault = !initialWb.showEpisodeList && initialWb.defaultModule === 'canvas';
    setWizFormat(isCanvasDefault ? 'free_canvas' : 'short_drama');
    setWizAspect(isCanvasDefault ? '16:9' : '9:16');
    setWizTargetEpisodes(initialWb.showEpisodeList ? 12 : 1);
    setWizTitle('');
    setWizLogline('');
    setWizardOpen(true);
  };

  const handleQuickFreeCanvas = async () => {
    if (creating) return;
    setCreating(true);
    try {
      const pureCanvasPreset =
        WORKBENCH_PRESETS.find((p) => p.id === 'pure_canvas')?.config ||
        normalizeWorkbenchConfig({
          presetId: 'pure_canvas',
          enabledModules: ['canvas', 'media', 'exports'],
          defaultModule: 'canvas',
          showEpisodeList: false,
          showSceneAnchors: false,
          compactSidebar: true,
        });
      await onCreateProject({
        title: '未命名自由画布',
        blank: true,
        formatType: 'free_canvas',
        workspaceLens: 'free_canvas',
        workbenchConfig: pureCanvasPreset,
        aspectRatio: '16:9',
        targetEpisodes: 1,
      });
    } finally {
      setCreating(false);
    }
  };

  const handleIdeaLaunch = async () => {
    const trimmed = idea.trim();
    if (!trimmed || creating) return;
    setCreating(true);
    try {
      const isCanvasIntent = /自由画布|无限画布|概念探索|视觉实验|多模态|节点|生图|海报|三视图|商品|电商|主图|封面|插画|立绘|音频|配音|播客|音效|\bmv\b|MV/.test(trimmed);
      const isStoryIntent = /短剧|漫剧|爽剧|竖屏剧|百集|院线|电影|长片|精品剧|长剧|影视剧|短片|宣传片|广告|TVC|微电影/.test(trimmed);

      const lens: WorkspaceLensId = isStoryIntent
        ? 'short_drama'
        : isCanvasIntent
          ? 'free_canvas'
          : 'short_drama';

      const explicitAspect = /2\.39:1|2\.39/.test(trimmed)
        ? '2.39:1'
        : /9:16|竖屏/.test(trimmed)
          ? '9:16'
          : /3:4/.test(trimmed)
            ? '3:4'
            : /4:5/.test(trimmed)
              ? '4:5'
              : /1:1|方形/.test(trimmed)
                ? '1:1'
                : /16:9|横屏/.test(trimmed)
                  ? '16:9'
                  : null;

      const matchedLens = WORKSPACE_LENSES.find((l) => l.id === lens) || WORKSPACE_LENSES[0];
      const aspectRatio = explicitAspect || matchedLens.defaultAspect;
      const title = trimmed.slice(0, 16).replace(/[，。！？：:\s]+/g, '');
      await onCreateProject({
        title: title || '未命名项目',
        blank: true,
        formatType: lens,
        workspaceLens: lens,
        aspectRatio,
        targetEpisodes: 1,
        logline: trimmed,
      });
      setIdea('');
    } finally {
      setCreating(false);
    }
  };

  const importLocalFile = async (file: File) => {
    if (creating) return;
    const baseName = file.name.replace(/\.[^.]+$/, '');
    const kind = detectMediaKind(file);
    setCreating(true);
    try {
      if (kind === 'image') {
        await onCreateProject({
          title: baseName || '导入图像画布',
          blank: true,
          formatType: 'free_canvas',
          workspaceLens: 'free_canvas',
          aspectRatio: '1:1',
          targetEpisodes: 1,
          logline: `导入本地图像素材：${file.name}`,
          importedMediaFile: file,
        });
      } else if (kind === 'audio') {
        await onCreateProject({
          title: baseName || '导入音频画布',
          blank: true,
          formatType: 'free_canvas',
          workspaceLens: 'free_canvas',
          aspectRatio: '16:9',
          targetEpisodes: 1,
          logline: `导入本地音频素材：${file.name}`,
          importedMediaFile: file,
        });
      } else if (kind === 'video') {
        await onCreateProject({
          title: baseName || '导入视频工程',
          blank: true,
          formatType: 'short_drama',
          workspaceLens: 'short_drama',
          aspectRatio: '16:9',
          targetEpisodes: 1,
          logline: `导入本地视频素材：${file.name}`,
          importedMediaFile: file,
        });
      } else {
        const text = await file.text();
        const looksEpisodic = /第\s*[0-9一二三四五六七八九十]+\s*集|EP\d+/i.test(text);
        await onCreateProject({
          title: baseName || '导入剧本工程',
          blank: true,
          formatType: 'short_drama',
          workspaceLens: 'short_drama',
          aspectRatio: looksEpisodic ? '9:16' : '16:9',
          targetEpisodes: 1,
          logline: text.slice(0, 110).replace(/\s+/g, ' '),
          importedText: text,
        });
      }
    } finally {
      setCreating(false);
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      await importLocalFile(file);
    } finally {
      e.target.value = '';
    }
  };

  const handleWizardSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      if (wizMode === 'blank') {
        const finalWb = normalizeWorkbenchConfig(wizWorkbench);
        const isEp = finalWb.showEpisodeList;
        const effectiveLens: WorkspaceLensId =
          !isEp && finalWb.defaultModule === 'canvas' ? 'free_canvas' : 'short_drama';
        await onCreateProject({
          title: wizTitle.trim() || '新建空白项目',
          blank: true,
          formatType: effectiveLens,
          workspaceLens: effectiveLens,
          workbenchConfig: finalWb,
          aspectRatio: wizAspect,
          targetEpisodes: isEp ? wizTargetEpisodes : 1,
          logline: wizLogline.trim() || undefined,
        });
      } else {
        const tpl = templates.find((t) => t.id === wizTemplateId);
        await onCreateProject({
          title: wizTitle.trim() || tpl?.name || '新建模板项目',
          blank: false,
          templateId: wizTemplateId,
          aspectRatio: wizAspect,
          formatType: tpl?.formatType || wizFormat,
          workspaceLens: tpl?.formatType || wizFormat,
          logline: wizLogline.trim() || tpl?.defaultLogline,
        });
      }
      setWizardOpen(false);
      setWizMode('blank');
      setWizTitle('');
      setWizLogline('');
    } finally {
      setCreating(false);
    }
  };

  const handleLinkFolderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedPath = linkFolderPath.trim();
    if (!trimmedPath) {
      setLinkError('请输入本地文件夹的绝对路径（例如 D:\\客户宣传片\\静界Pro）');
      return;
    }
    if (!onLinkExternalFolder) {
      setLinkError('当前视图尚未挂载外部文件夹链接能力');
      return;
    }
    if (linkingFolder) return;
    setLinkingFolder(true);
    setLinkError(null);
    try {
      await onLinkExternalFolder({
        folderPath: trimmedPath,
        title: linkTitle.trim() || undefined,
        workspaceLens: linkLens,
      });
      setLinkModalOpen(false);
      setLinkFolderPath('');
      setLinkTitle('');
      setLinkLens('free_canvas');
    } catch (err) {
      setLinkError((err as Error).message || '原地链接本地文件夹失败，请检查路径权限');
    } finally {
      setLinkingFolder(false);
    }
  };

  const wizardAspectOptions = ALL_ASPECT_OPTIONS;

  return (
    <div className="stage-scroll os-home-stage" style={{ padding: 0 }}>
      <div className="home-hub">
        {/* Flagship Studio Hero: Spotlight Command + 4 Crisp Entry Tiles + Live Telemetry */}
        <section className="os-hero-stack">
          {/* Spotlight Command Input */}
          <div
            className="os-command-bar"
            onDragOver={(e) => {
              e.preventDefault();
              setImportDragOver(true);
            }}
            onDragLeave={() => setImportDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setImportDragOver(false);
              const dropped = e.dataTransfer.files?.[0];
              if (dropped) void importLocalFile(dropped);
            }}
            style={
              importDragOver
                ? { borderColor: 'var(--accent)', boxShadow: '0 0 0 3px var(--accent-soft)' }
                : undefined
            }
          >
            <Sparkles size={15} color="var(--ink-tertiary)" style={{ flexShrink: 0 }} />
            <input
              type="text"
              className="os-command-input"
              placeholder={t(
                '输入创意直接建项，或拖入剧本与素材…',
                'Describe an idea to start a project, or drop a script / media file…'
              )}
              value={idea}
              onChange={(e) => setIdea(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleIdeaLaunch();
                }
              }}
            />
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={!idea.trim() || creating}
              onClick={() => void handleIdeaLaunch()}
            >
              {creating ? t('创建中…', 'Creating…') : t('创建', 'Create')}
              <ArrowRight size={13} />
            </button>
          </div>

          {/* 4 Crisp Studio Entry Tiles — Clean Icon + Concise Label Only */}
          <div className="os-entry-grid">
            <button
              type="button"
              className="os-entry-tile is-primary"
              disabled={creating}
              onClick={openEpisodicWizard}
            >
              <div className="os-entry-icon">
                <Clapperboard size={16} />
              </div>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="os-entry-label">{t('新建项目', 'New Project')}</div>
                <div className="os-entry-meta">{t('剧集 · 影片', 'Series · Film')}</div>
              </div>
            </button>

            <button
              type="button"
              className="os-entry-tile"
              disabled={creating}
              onClick={() => void handleQuickFreeCanvas()}
            >
              <div className="os-entry-icon">
                <Network size={16} />
              </div>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="os-entry-label">{t('无限画布', 'Infinite Canvas')}</div>
                <div className="os-entry-meta">{t('自由节点', 'Node Graph')}</div>
              </div>
            </button>

            {onCreateFromNle && (
              <button
                type="button"
                className="os-entry-tile"
                disabled={creating || nleImporting}
                onClick={() => {
                  setNleError(null);
                  setNleModalOpen(true);
                }}
              >
                <div className="os-entry-icon">
                  <GitBranch size={16} />
                </div>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="os-entry-label">{t('实拍混制', 'Hybrid VFX')}</div>
                  <div className="os-entry-meta">{t('VFX · 粗剪', 'Plates · NLE')}</div>
                </div>
              </button>
            )}

            <button
              type="button"
              className="os-entry-tile"
              disabled={creating}
              onClick={() => fileInputRef.current?.click()}
            >
              <div className="os-entry-icon">
                <FileUp size={16} />
              </div>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="os-entry-label">{t('导入文件', 'Import File')}</div>
                <div className="os-entry-meta">{t('剧本 · 音视频', 'Script · Media')}</div>
              </div>
            </button>
          </div>

          {/* Live Workstation Telemetry Strip — Real Local Engine & Model Readiness */}
          {studioStatus && (
            <div className="os-status-strip">
              <div className="os-status-group">
                <button
                  type="button"
                  className="os-status-item"
                  onClick={() => (onOpenSettingsTab ? onOpenSettingsTab('ecosystem') : onGoConnectHub())}
                  title={t('配置本机 AI 助手或模型接口', 'Configure AI engine')}
                >
                  <span className={`os-status-dot${studioStatus.aiEngineReady ? ' is-ready' : ''}`} />
                  <span>{studioStatus.aiEngineLabel}</span>
                </button>
                <button
                  type="button"
                  className="os-status-item"
                  onClick={() => (onOpenSettingsTab ? onOpenSettingsTab('models') : onGoConnectHub())}
                  title={t('配置生图、生视频与 ComfyUI 模型', 'Configure image/video models & ComfyUI')}
                >
                  <span className={`os-status-dot${studioStatus.mediaModelCount > 0 ? ' is-accent' : ''}`} />
                  <span>
                    {studioStatus.mediaModelCount > 0
                      ? t(`已接入 ${studioStatus.mediaModelCount} 个自定义模型`, `${studioStatus.mediaModelCount} custom models`)
                      : t('模型网关 · 支持 BYOK / ComfyUI', 'Models · BYOK / ComfyUI')}
                  </span>
                </button>
                <button
                  type="button"
                  className="os-status-item mono"
                  onClick={() => (onOpenMcpModal ? onOpenMcpModal() : onGoConnectHub())}
                  title={t('查看 MCP 协议接入配置', 'Open MCP connection settings')}
                >
                  <Terminal size={12} color="var(--ink-tertiary)" />
                  <span>MCP · {mcpToolCount}</span>
                </button>
              </div>
              <button
                type="button"
                className="os-status-item"
                onClick={() => (onOpenSettingsTab ? onOpenSettingsTab('storage') : onGoConnectHub())}
                title={t('查看本地存储路径与缓存管理', 'Local workspace & storage')}
              >
                <FolderOpen size={12} color="var(--ink-tertiary)" />
                <span>{studioStatus.storageLabel}</span>
              </button>
            </div>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,video/*,audio/*,.docx,.txt,.md,.markdown,.fountain"
            style={{ display: 'none' }}
            onChange={handleImportFile}
          />
          <input
            ref={scriptFileInputRef}
            type="file"
            accept=".docx,.txt,.md,.markdown,.fountain"
            style={{ display: 'none' }}
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              try {
                setWizardOpen(false);
                await importLocalFile(file);
              } finally {
                e.target.value = '';
              }
            }}
          />
        </section>

        {/* Projects Library (Progressive Disclosure: Calm when empty, full tools when populated) */}
        <section>
          <div className="os-section-head">
            <div className="os-section-title">
              <span>{t('项目', 'Projects')}</span>
              <span className="os-section-count mono">{projects.length}</span>
            </div>

            <div className="home-projects-controls">
              {onLinkExternalFolder && (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  disabled={creating}
                  onClick={() => {
                    setLinkError(null);
                    setLinkModalOpen(true);
                  }}
                >
                  <FolderOpen size={13} />
                  {t('挂载目录', 'Link Folder')}
                </button>
              )}
              {projects.length > 0 && (
                <>
                  <div className="home-search-wrap">
                    <Search size={13} color="var(--ink-tertiary)" />
                    <input
                      type="text"
                      className="home-search-input"
                      placeholder={t('搜索项目…', 'Search…')}
                      value={projSearch}
                      onChange={(e) => setProjSearch(e.target.value)}
                    />
                    {projSearch && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon"
                        style={{ width: 20, height: 20, padding: 0 }}
                        title="清空搜索"
                        onClick={() => setProjSearch('')}
                      >
                        <X size={12} />
                      </button>
                    )}
                  </div>

                  <div className="segmented">
                    {ASPECT_FILTERS.map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        className={`seg-btn ${projAspectFilter === f.id ? 'active' : ''}`}
                        onClick={() => setProjAspectFilter(f.id)}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>

                  <div className="segmented">
                    <button
                      type="button"
                      className={`seg-btn ${projViewMode === 'grid' ? 'active' : ''}`}
                      title="网格视图"
                      onClick={() => setProjViewMode('grid')}
                    >
                      <LayoutGrid size={12} />
                    </button>
                    <button
                      type="button"
                      className={`seg-btn ${projViewMode === 'list' ? 'active' : ''}`}
                      title="列表视图"
                      onClick={() => setProjViewMode('list')}
                    >
                      <List size={12} />
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>

          {projects.length === 0 ? (
            <div className="os-empty-stage">
              <div style={{ fontSize: 13.5, fontWeight: 500, color: 'var(--ink-secondary)' }}>
                {t('暂无本地项目', 'No projects yet')}
              </div>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={creating}
                onClick={openEpisodicWizard}
              >
                {t('新建项目', 'New Project')}
              </button>
            </div>
          ) : filteredProjects.length === 0 ? (
            <div className="os-empty-stage">
              <div style={{ fontSize: 13, color: 'var(--ink-secondary)' }}>
                {t('没有匹配的项目', 'No matching projects')}
              </div>
            </div>
          ) : projViewMode === 'grid' ? (
            <>
              <div className="home-projects-grid">
                {visibleGridProjects.map((p: ProjectSummary) => {
                  const linked = isLinkedProject(p);
                  const blankArt = isBlankPlaceholderCover(p);
                  const vf = getViewfinderDimensions(p.aspectRatio);
                  const stageLensClass =
                    p.formatType === 'free_canvas'
                      ? 'lens-canvas'
                      : p.formatType === 'cinema_film' || p.formatType === 'cinema_series'
                        ? 'lens-hybrid'
                        : '';
                  return (
                    <div
                      key={p.id}
                      className="home-project-card"
                      onClick={() => void onOpenProject(p.id)}
                    >
                      <div className="os-proj-preview">
                        {blankArt ? (
                          <div className={`os-proj-stage-art ${stageLensClass}`}>
                            <div
                              className="os-viewfinder-frame mono"
                              style={{ width: vf.width, height: vf.height }}
                            >
                              {p.aspectRatio}
                            </div>
                          </div>
                        ) : (
                          <img src={p.coverUrl} alt={p.title} />
                        )}
                        <div className="os-proj-overlay-top">
                          <div style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
                            <span className="shot-code-chip mono">{p.aspectRatio}</span>
                            {linked && (
                              <span
                                className="shot-code-chip"
                                style={{
                                  background: 'rgba(10, 132, 255, 0.28)',
                                  borderColor: 'rgba(90, 200, 250, 0.45)',
                                  color: '#eef7ff',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: 4,
                                }}
                                title={`原地链接目录：${p.workspaceDir}`}
                              >
                                <Link2 size={10} />
                                本地链接
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            className="shot-lock-btn os-proj-delete-btn"
                            title={linked ? '取消链接（不删除磁盘原文件）' : '删除项目'}
                            aria-label={linked ? '取消链接（不删除磁盘原文件）' : '删除项目'}
                            onClick={(e) => {
                              e.stopPropagation();
                              void onDeleteProject(p.id);
                            }}
                          >
                            {linked ? <Unlink size={11} /> : <Trash2 size={11} />}
                          </button>
                        </div>
                      </div>
                      <div className="os-proj-footer">
                        <div className="os-proj-title-row">
                          <span className="os-proj-title" title={p.title}>
                            {p.title}
                          </span>
                          <span
                            style={{
                              fontSize: 10.5,
                              color: 'var(--ink-tertiary)',
                              padding: '1px 6px',
                              borderRadius: 5,
                              background: 'var(--bg-subtle)',
                              flexShrink: 0,
                            }}
                          >
                            {LENS_LABEL_MAP[p.formatType] || p.tier}
                          </span>
                        </div>
                        <div className="os-proj-meta-row mono">
                          <span
                            style={{
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                              minWidth: 0,
                            }}
                          >
                            {formatProjectStats(p)}
                          </span>
                          <span style={{ flexShrink: 0 }}>{formatProjectDate(p.updatedAt)}</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {filteredProjects.length > 8 && (
                <div style={{ display: 'flex', justifyContent: 'center', marginTop: 12 }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setShowAllProjects((v) => !v)}
                  >
                    {showAllProjects ? (
                      <>
                        <ChevronUp size={13} />
                        收起
                      </>
                    ) : (
                      <>
                        <ChevronDown size={13} />
                        展开全部 {filteredProjects.length} 个项目
                      </>
                    )}
                  </button>
                </div>
              )}
            </>
          ) : (
            <div className="home-project-list">
              {filteredProjects.map((p: ProjectSummary) => {
                const linked = isLinkedProject(p);
                return (
                  <div
                    key={p.id}
                    className="home-project-row"
                    onClick={() => void onOpenProject(p.id)}
                  >
                    <img className="home-project-thumb" src={p.coverUrl} alt={p.title} />
                    <div className="home-project-row-main">
                      <div className="home-project-row-title" style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <span>{p.title}</span>
                        {linked && (
                          <span
                            className="own-pill own-external_import"
                            title={`原地链接目录：${p.workspaceDir}`}
                          >
                            <Link2 size={10} />
                            本地链接
                          </span>
                        )}
                      </div>
                      <div className="home-project-row-meta">
                        {linked && p.workspaceDir
                          ? p.workspaceDir
                          : p.genre || p.subtitle || LENS_LABEL_MAP[p.formatType] || p.formatType}
                      </div>
                    </div>
                    <span className="shot-code-chip mono">
                      {p.aspectRatio} · {LENS_LABEL_MAP[p.formatType] || p.tier}
                    </span>
                    <div className="home-project-row-stats mono">
                      {isEpisodicFormat(p.formatType)
                        ? `${p.episodeCount} 集 · ${p.shotCount} 镜`
                        : p.shotCount > 0
                          ? `${p.shotCount} 镜`
                          : LENS_LABEL_MAP[p.formatType] || '自由画布'}
                    </div>
                    <div className="home-project-row-date mono">
                      {formatProjectDate(p.updatedAt)}
                    </div>
                    <div className="home-project-row-actions">
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          void onOpenProject(p.id);
                        }}
                      >
                        打开
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        title={linked ? '取消链接（不删除磁盘原文件）' : '删除项目'}
                        aria-label={linked ? '取消链接（不删除磁盘原文件）' : '删除项目'}
                        onClick={(e) => {
                          e.stopPropagation();
                          void onDeleteProject(p.id);
                        }}
                      >
                        {linked ? <Unlink size={12} /> : <Trash2 size={12} />}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Balanced 3-Card Curated Workflow Starter Shelf (1 Clean Row — Zero Clutter, Zero Empty Void) */}
        {curatedSamples.length > 0 && (
          <section>
            <div className="os-section-head">
              <div className="os-section-title">
                <span>{t('示范工程', 'Sample Workflows')}</span>
              </div>
              <span style={{ fontSize: 11.5, color: 'var(--ink-tertiary)' }}>
                {t('点击可直接体验完整制作链路', 'Explore complete production pipelines')}
              </span>
            </div>

            <div className="os-starter-grid">
              {curatedSamples.map((tpl) => {
                const isHybrid = tpl.id === 'tpl_hybrid_live_en';
                const isDrama = tpl.id === 'tpl_suspense_short';
                const visualBg = isHybrid
                  ? 'linear-gradient(135deg, #0b1b1c 0%, #123631 100%)'
                  : isDrama
                    ? 'linear-gradient(135deg, #0c1424 0%, #1a2d4c 100%)'
                    : 'linear-gradient(135deg, #12131c 0%, #24263b 100%)';
                const titleText = isHybrid ? t('实拍 + AI 混制片场', tpl.name) : tpl.name;
                const descText = isDrama
                  ? t('剧本拆场 · 角色锁定 · 分镜台全流程', tpl.tagline)
                  : isHybrid
                    ? t('实拍底片 · AI V2V 重绘 · 双轨 OTIO', tpl.tagline)
                    : t('无限画布节点流 · 15s 商业快剪', tpl.tagline);
                const roleLabel = isDrama
                  ? t('短剧工作流', 'Series Pipeline')
                  : isHybrid
                    ? t('实拍混制', 'Hybrid VFX')
                    : t('无限画布', 'Canvas DAG');

                return (
                  <button
                    key={tpl.id}
                    type="button"
                    className="os-starter-card"
                    disabled={creating}
                    onClick={async () => {
                      setCreating(true);
                      try {
                        await onCreateProject({
                          title: titleText,
                          blank: false,
                          templateId: tpl.id,
                          aspectRatio: tpl.aspectRatio,
                          formatType: tpl.formatType,
                          workspaceLens: tpl.formatType,
                          logline: tpl.defaultLogline,
                        });
                      } finally {
                        setCreating(false);
                      }
                    }}
                  >
                    <div className="os-starter-visual" style={{ background: visualBg }}>
                      <span
                        style={{
                          fontSize: 11,
                          fontWeight: 500,
                          color: 'rgba(255, 255, 255, 0.85)',
                          background: 'rgba(0, 0, 0, 0.28)',
                          padding: '2px 8px',
                          borderRadius: 6,
                          backdropFilter: 'blur(8px)',
                        }}
                      >
                        {roleLabel}
                      </span>
                      <span
                        className="mono"
                        style={{
                          fontSize: 11,
                          color: 'rgba(255, 255, 255, 0.82)',
                        }}
                      >
                        {tpl.aspectRatio}
                      </span>
                    </div>
                    <div className="os-starter-body">
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                        }}
                      >
                        <span
                          style={{
                            fontWeight: 600,
                            fontSize: 13.5,
                            color: 'var(--ink-primary)',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {titleText}
                        </span>
                        <ArrowRight size={13} color="var(--ink-tertiary)" style={{ flexShrink: 0 }} />
                      </div>
                      <div
                        style={{
                          fontSize: 12,
                          color: 'var(--ink-secondary)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {descText}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        )}
      </div>

      {/* Link External Local Folder Modal (Backdrop + Esc + X Close) */}
      {linkModalOpen && (
        <div
          className="modal-backdrop"
          onClick={() => {
            if (!linkingFolder) setLinkModalOpen(false);
          }}
        >
          <form
            className="surface-card"
            style={{
              width: 600,
              maxWidth: '95vw',
              maxHeight: '88vh',
              padding: 0,
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              boxShadow: 'var(--shadow-float)',
            }}
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleLinkFolderSubmit}
          >
            <div
              style={{
                padding: '15px 20px',
                borderBottom: '1px solid var(--border-hairline)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                flexShrink: 0,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <div
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 10,
                    background: 'var(--status-import-bg)',
                    color: 'var(--status-import)',
                    display: 'grid',
                    placeItems: 'center',
                    flexShrink: 0,
                  }}
                >
                  <Link2 size={16} />
                </div>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 15.5 }}>链接本地文件夹</div>
                  <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginTop: 1 }}>
                    将本机任意目录原地挂载为 OpenStudio 项目
                  </div>
                </div>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-icon btn-sm"
                disabled={linkingFolder}
                onClick={() => setLinkModalOpen(false)}
                title="关闭 (Esc)"
                aria-label="关闭弹窗"
              >
                <X size={15} />
              </button>
            </div>

            <div
              style={{
                padding: '16px 20px',
                overflowY: 'auto',
                flex: 1,
                minHeight: 0,
                display: 'flex',
                flexDirection: 'column',
                gap: 14,
              }}
            >
              <div
                style={{
                  padding: '11px 13px',
                  borderRadius: 11,
                  background: 'var(--bg-canvas)',
                  border: '1px solid var(--border-hairline)',
                  fontSize: 12.5,
                  color: 'var(--ink-secondary)',
                  lineHeight: 1.55,
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 9,
                }}
              >
                <FolderOpen size={15} color="var(--accent)" style={{ flexShrink: 0, marginTop: 2 }} />
                <span>
                  原地挂载文件夹作为项目目录，不搬运媒体原文件，剪映或其他本地创作工具可直接共享该目录。
                </span>
              </div>

              <div className="field-group">
                <label className="field-label">
                  <span>本地文件夹绝对路径 *</span>
                  <span className="mono" style={{ fontWeight: 400, color: 'var(--ink-tertiary)' }}>
                    Windows / macOS 绝对路径
                  </span>
                </label>
                <input
                  className="apple-input mono"
                  autoFocus
                  placeholder="例如：D:\客户宣传片\静界Pro"
                  value={linkFolderPath}
                  onChange={(e) => {
                    setLinkFolderPath(e.target.value);
                    if (linkError) setLinkError(null);
                  }}
                />
              </div>

              <div className="field-group">
                <label className="field-label">项目显示名称（可选）</label>
                <input
                  className="apple-input"
                  placeholder="留空则自动使用该文件夹名称"
                  value={linkTitle}
                  onChange={(e) => setLinkTitle(e.target.value)}
                />
              </div>

              <div className="field-group">
                <label className="field-label">创作类型</label>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                    gap: 8,
                  }}
                >
                  {WORKSPACE_LENSES.map((lens) => {
                    const active = linkLens === lens.id;
                    return (
                      <button
                        key={lens.id}
                        type="button"
                        onClick={() => setLinkLens(lens.id)}
                        style={{
                          display: 'flex',
                          alignItems: 'flex-start',
                          gap: 9,
                          padding: '9px 11px',
                          borderRadius: 11,
                          textAlign: 'left',
                          cursor: 'pointer',
                          background: active ? 'var(--accent-soft)' : 'var(--bg-surface)',
                          border: active
                            ? '1px solid var(--accent)'
                            : '1px solid var(--border-hairline)',
                          color: 'var(--ink-primary)',
                          transition: 'all 140ms ease',
                        }}
                      >
                        <div
                          style={{
                            width: 26,
                            height: 26,
                            borderRadius: 7,
                            flexShrink: 0,
                            display: 'grid',
                            placeItems: 'center',
                            background: active ? 'var(--accent)' : 'var(--bg-subtle)',
                            color: active ? '#fff' : 'var(--accent)',
                          }}
                        >
                          {lens.icon}
                        </div>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 600, fontSize: 12, lineHeight: 1.3 }}>
                            {lens.label}
                          </div>
                          <div
                            style={{
                              fontSize: 10.5,
                              color: 'var(--ink-secondary)',
                              marginTop: 2,
                              lineHeight: 1.35,
                            }}
                          >
                            {lens.desc}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {linkError && (
                <div
                  style={{
                    padding: '9px 11px',
                    borderRadius: 10,
                    background: 'var(--danger-bg)',
                    color: 'var(--danger)',
                    fontSize: 12,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 7,
                  }}
                >
                  <AlertCircle size={14} style={{ flexShrink: 0 }} />
                  <span>{linkError}</span>
                </div>
              )}
            </div>

            <div
              style={{
                padding: '12px 20px',
                borderTop: '1px solid var(--border-hairline)',
                display: 'flex',
                justifyContent: 'flex-end',
                gap: 8,
                flexShrink: 0,
                background: 'var(--bg-surface)',
              }}
            >
              <button
                type="button"
                className="btn"
                disabled={linkingFolder}
                onClick={() => setLinkModalOpen(false)}
              >
                取消
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={linkingFolder || !linkFolderPath.trim()}
              >
                <Link2 size={13} />
                {linkingFolder ? '正在挂载目录…' : '原地挂载文件夹'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* New Project Wizard Modal */}
      {wizardOpen && (
        <div className="modal-backdrop" onClick={() => setWizardOpen(false)}>
          <form
            className="wizard-modal"
            style={{
              width: 650,
              maxHeight: '88vh',
              padding: 0,
              gap: 0,
              overflow: 'hidden',
              display: 'flex',
              flexDirection: 'column',
            }}
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleWizardSubmit}
          >
            <div
              style={{
                padding: '16px 22px 12px',
                borderBottom: '1px solid var(--border-hairline)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexShrink: 0,
              }}
            >
              <div>
                <div style={{ fontWeight: 650, fontSize: 16, letterSpacing: '-0.02em' }}>
                  {wizMode === 'blank' ? '新建项目' : '从模板创建'}
                </div>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                onClick={() => setWizardOpen(false)}
              >
                <X size={16} />
              </button>
            </div>

            <div
              style={{
                padding: '14px 22px',
                overflowY: 'auto',
                flex: 1,
                minHeight: 0,
                display: 'flex',
                flexDirection: 'column',
                gap: 13,
              }}
            >

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setWizardDragOver(true);
              }}
              onDragLeave={() => setWizardDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setWizardDragOver(false);
                const dropped = e.dataTransfer.files?.[0];
                if (dropped) {
                  setWizardOpen(false);
                  void importLocalFile(dropped);
                }
              }}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                padding: '10px 12px',
                borderRadius: 12,
                border: `1px dashed ${wizardDragOver ? 'var(--accent)' : 'var(--border-strong)'}`,
                background: wizardDragOver ? 'var(--accent-soft)' : 'var(--bg-subtle)',
                transition: 'all 140ms ease',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
                <FileUp size={15} color="var(--ink-secondary)" style={{ flexShrink: 0 }} />
                <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                  拖入 <span className="mono">.docx / .txt</span> 剧本直接导入
                </div>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                style={{ flexShrink: 0 }}
                disabled={creating}
                onClick={() => scriptFileInputRef.current?.click()}
              >
                选择文件
              </button>
            </div>

            <div className="field-group">
              <div className="segmented" style={{ width: '100%', display: 'grid', gridTemplateColumns: '1fr 1fr' }}>
                <button
                  type="button"
                  className={`seg-btn ${wizMode === 'blank' ? 'active' : ''}`}
                  onClick={() => setWizMode('blank')}
                >
                  空白项目
                </button>
                <button
                  type="button"
                  className={`seg-btn ${wizMode === 'template' ? 'active' : ''}`}
                  onClick={() => setWizMode('template')}
                >
                  示例工程
                </button>
              </div>
            </div>

            <div className="field-group">
              <label className="field-label">项目名称</label>
              <input
                className="apple-input"
                autoFocus
                placeholder="未命名项目"
                value={wizTitle}
                onChange={(e) => setWizTitle(e.target.value)}
              />
            </div>

            {wizMode === 'blank' ? (
              <>
                <div className="field-group">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                    <label className="field-label" style={{ margin: 0 }}>
                      工作台模块
                    </label>
                    <span className="mono" style={{ fontSize: 11, color: 'var(--ink-tertiary)' }}>
                      {wizWorkbench.enabledModules.length} / {WORKBENCH_MODULES.length}
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
                    {WORKBENCH_PRESETS.map((preset) => {
                      const active = wizWorkbench.presetId === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          data-testid={`wiz-preset-${preset.id}`}
                          className={`take-chip ${active ? 'active' : ''}`}
                          onClick={() => applyWizPreset(preset.id)}
                          title={preset.tagline}
                        >
                          {preset.name}
                        </button>
                      );
                    })}
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      gap: 7,
                      padding: '10px 12px',
                      borderRadius: 12,
                      background: 'var(--bg-subtle)',
                      border: '1px solid var(--border-hairline)',
                    }}
                  >
                    {WORKBENCH_MODULES.map((mod) => {
                      const enabled = wizWorkbench.enabledModules.includes(mod.id);
                      const isOnlyOne = enabled && wizWorkbench.enabledModules.length === 1;
                      return (
                        <button
                          key={mod.id}
                          type="button"
                          data-testid={`wiz-mod-${mod.id}`}
                          disabled={isOnlyOne}
                          onClick={() => toggleWizModule(mod.id)}
                          title={mod.desc}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 5,
                            padding: '5px 10px',
                            borderRadius: 999,
                            fontSize: 12,
                            fontWeight: enabled ? 600 : 500,
                            cursor: isOnlyOne ? 'not-allowed' : 'pointer',
                            background: enabled ? 'var(--accent-soft)' : 'var(--bg-surface)',
                            border: enabled
                              ? '1px solid var(--accent)'
                              : '1px solid var(--border-hairline)',
                            color: enabled ? 'var(--accent)' : 'var(--ink-secondary)',
                            transition: 'all 120ms ease',
                          }}
                        >
                          {enabled && <Check size={12} />}
                          <span>{mod.label}</span>
                        </button>
                      );
                    })}
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                      flexWrap: 'wrap',
                      marginTop: 8,
                    }}
                  >
                    <label
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        fontSize: 12,
                        color: 'var(--ink-secondary)',
                        cursor: 'pointer',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={wizWorkbench.showEpisodeList}
                        onChange={(e) =>
                          setWizWorkbench((prev) =>
                            normalizeWorkbenchConfig({
                              ...prev,
                              presetId: 'custom',
                              showEpisodeList: e.target.checked,
                            })
                          )
                        }
                      />
                      <span>显示剧集目录（EP01 / 多集管理）</span>
                    </label>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--ink-secondary)', whiteSpace: 'nowrap', flexShrink: 0 }}>
                      <span style={{ whiteSpace: 'nowrap' }}>默认首屏：</span>
                      <select
                        className="apple-select"
                        style={{ height: 28, fontSize: 12, padding: '0 8px', borderRadius: 8, width: 'auto', minWidth: 112 }}
                        value={wizWorkbench.defaultModule}
                        onChange={(e) =>
                          setWizWorkbench((prev) =>
                            normalizeWorkbenchConfig({
                              ...prev,
                              presetId: 'custom',
                              defaultModule: e.target.value as WorkbenchModuleId,
                            })
                          )
                        }
                      >
                        {wizWorkbench.enabledModules.map((modId) => {
                          const meta = WORKBENCH_MODULES.find((m) => m.id === modId);
                          return (
                            <option key={modId} value={modId}>
                              {meta?.label || modId}
                            </option>
                          );
                        })}
                      </select>
                    </div>
                  </div>
                </div>

                <div className="field-group">
                  <label className="field-label">默认画面比例</label>
                  <AppleSelect
                    className="apple-select"
                    value={wizAspect}
                    onChange={(val) => setWizAspect(val)}
                  >
                    {wizardAspectOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </AppleSelect>
                </div>

                {wizWorkbench.showEpisodeList && (
                  <div className="field-group">
                    <label className="field-label">
                      计划集数（初始创建 EP01，随时增减）
                    </label>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {EPISODE_PRESETS.map((cnt) => (
                        <button
                          key={cnt}
                          type="button"
                          className={`take-chip mono ${wizTargetEpisodes === cnt ? 'active' : ''}`}
                          onClick={() => setWizTargetEpisodes(cnt)}
                        >
                          {cnt} 集
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="grid-2">
                <div className="field-group">
                  <label className="field-label">选择示例</label>
                  <AppleSelect
                    className="apple-select"
                    value={wizTemplateId}
                    onChange={(nextId) => {
                      setWizTemplateId(nextId);
                      const found = curatedSamples.find((t) => t.id === nextId);
                      if (found) {
                        setWizAspect(found.aspectRatio);
                        setWizFormat(normalizeUiLens(found.formatType));
                      }
                    }}
                  >
                    {curatedSamples.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.aspectRatio})
                      </option>
                    ))}
                  </AppleSelect>
                </div>
                <div className="field-group">
                  <label className="field-label">画面比例</label>
                  <AppleSelect
                    className="apple-select"
                    value={wizAspect}
                    onChange={(val) => setWizAspect(val)}
                  >
                    {ALL_ASPECT_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </AppleSelect>
                </div>
              </div>
            )}

            <div className="field-group">
              <label className="field-label">
                创作简介 / 视觉方向（选填）
              </label>
              <textarea
                className="apple-textarea"
                placeholder="选填：写下你的视觉风格、产品卖点、音乐氛围或故事核心，也可留空直接进入干净画布…"
                value={wizLogline}
                onChange={(e) => setWizLogline(e.target.value)}
              />
            </div>

            </div>

            <div
              style={{
                display: 'flex',
                justifyContent: 'flex-end',
                gap: 8,
                padding: '12px 22px',
                borderTop: '1px solid var(--border-hairline)',
                background: 'var(--bg-surface)',
                flexShrink: 0,
              }}
            >
              <button type="button" className="btn" onClick={() => setWizardOpen(false)}>
                取消
              </button>
              <button type="submit" className="btn btn-primary" disabled={creating}>
                {creating
                  ? '正在创建…'
                  : wizMode === 'blank'
                    ? '创建空白项目'
                    : '从模板创建项目'}
              </button>
            </div>
          </form>
        </div>
      )}

      {nleModalOpen && onCreateFromNle && (
        <div
          className="modal-backdrop"
          onClick={() => {
            if (!nleImporting) setNleModalOpen(false);
          }}
        >
          <form
            className="modal-card"
            style={{ width: 'min(580px, 92vw)', display: 'flex', flexDirection: 'column', gap: 14 }}
            onClick={(e) => e.stopPropagation()}
            onSubmit={async (e) => {
              e.preventDefault();
              setNleImporting(true);
              setNleError(null);
              try {
                if (nleContent.trim()) {
                  await onCreateFromNle({
                    fileName: nleFileName || 'rough_cut.otio',
                    content: nleContent,
                    title: nleTitle.trim() || undefined,
                    aspectRatio: nleAspect,
                    nasRootPath: nleNasRoot.trim() || undefined,
                  });
                } else {
                  const hybridPreset = WORKBENCH_PRESETS.find((p) => p.id === 'hybrid_vfx')?.config;
                  await onCreateProject({
                    title: nleTitle.trim() || '新建实拍混制项目',
                    blank: true,
                    formatType: 'short_drama',
                    workspaceLens: 'short_drama',
                    workbenchConfig: hybridPreset
                      ? { ...hybridPreset, defaultModule: 'assets' }
                      : undefined,
                    aspectRatio: nleAspect,
                    targetEpisodes: 1,
                  });
                }
                setNleModalOpen(false);
                setNleFileName('');
                setNleContent('');
                setNleTitle('');
                setNleNasRoot('');
              } catch (err) {
                setNleError((err as Error).message || t('创建实拍混制项目失败', 'Failed to create hybrid project'));
              } finally {
                setNleImporting(false);
              }
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <GitBranch size={16} color="var(--accent)" />
                <span style={{ fontWeight: 650, fontSize: 15 }}>
                  {t('实拍混制项目', 'Hybrid VFX Project')}
                </span>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => !nleImporting && setNleModalOpen(false)}
              >
                <X size={14} />
              </button>
            </div>

            <div style={{ fontSize: 12, color: 'var(--ink-secondary)', lineHeight: 1.5 }}>
              {t(
                '可直接空白建项先做概念与资产，或附加 .otio / .fcpxml 粗剪时间线。',
                'Start blank for concept & lookdev, or attach an .otio / .fcpxml rough cut.'
              )}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <input
                ref={nleFileInputRef}
                type="file"
                accept=".otio,.fcpxml,.xml,.json"
                style={{ display: 'none' }}
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const txt = await file.text();
                  setNleFileName(file.name);
                  setNleContent(txt);
                  if (!nleTitle.trim()) {
                    setNleTitle(file.name.replace(/\.(otio|fcpxml|xml|json)$/i, ''));
                  }
                  setNleError(null);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => nleFileInputRef.current?.click()}
              >
                <FileUp size={13} />
                {nleFileName
                  ? `${t('已选时间线', 'Selected')}: ${nleFileName}`
                  : t('附加 .otio / .fcpxml 粗剪（选填）', 'Attach .otio / .fcpxml (optional)')}
              </button>
              {nleFileName && (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => {
                    setNleFileName('');
                    setNleContent('');
                  }}
                >
                  清除文件
                </button>
              )}
              <select
                className="apple-select"
                style={{ height: 32, borderRadius: 8, padding: '0 10px', fontSize: 12 }}
                value={nleAspect}
                onChange={(e) => setNleAspect(e.target.value)}
              >
                <option value="16:9">16:9</option>
                <option value="2.39:1">2.39:1</option>
                <option value="9:16">9:16</option>
              </select>
            </div>

            <div className="field-group" style={{ margin: 0 }}>
              <label className="field-label">{t('项目名称', 'Project Name')}</label>
              <input
                className="apple-input"
                placeholder={t('未命名实拍混制项目', 'Untitled Hybrid Project')}
                value={nleTitle}
                onChange={(e) => setNleTitle(e.target.value)}
              />
            </div>

            <div className="field-group" style={{ margin: 0 }}>
              <label className="field-label">
                {t('原片根目录（选填）', 'Raw Plates Root (optional)')}
              </label>
              <input
                className="apple-input mono"
                placeholder="/Volumes/ShowNAS/02_RAW_PLATES"
                value={nleNasRoot}
                onChange={(e) => setNleNasRoot(e.target.value)}
              />
            </div>

            {nleError && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--status-danger, #ef4444)', fontSize: 12 }}>
                <AlertCircle size={14} />
                {nleError}
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn"
                disabled={nleImporting}
                onClick={() => setNleModalOpen(false)}
              >
                {t('取消', 'Cancel')}
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={nleImporting}
              >
                {nleImporting
                  ? t('创建中…', 'Creating…')
                  : nleContent.trim()
                    ? t('创建并导入', 'Create & Import')
                    : t('创建项目', 'Create Project')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
