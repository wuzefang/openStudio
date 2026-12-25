import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  FileUp,
  FolderOpen,
  GitBranch,
  Layers,
  LayoutGrid,
  Link2,
  List,
  Network,
  Search,
  Sparkles,
  Trash2,
  Unlink,
  X,
} from 'lucide-react';
import type {
  AgentConnector,
  HubCatalog,
  ProjectSummary,
  ProjectTemplate,
} from '../types';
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

interface Props {
  catalog: HubCatalog | null;
  activeConnector: string;
  mcpToolCount?: number;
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
  onOpenProject,
  onDeleteProject,
  onCreateProject,
  onLinkExternalFolder,
  onCreateFromNle,
}) => {
  const { t } = useI18n();
  const [idea, setIdea] = useState('');
  const [category, setCategory] = useState('全部');
  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizMode, setWizMode] = useState<'blank' | 'template'>('blank');
  const [wizTitle, setWizTitle] = useState('');
  const [wizFormat, setWizFormat] = useState<WorkspaceLensId>('short_drama');
  const [wizTemplateId, setWizTemplateId] = useState('tpl_suspense_short');
  const [wizAspect, setWizAspect] = useState('9:16');
  const [wizTargetEpisodes, setWizTargetEpisodes] = useState<number>(12);
  const [wizLogline, setWizLogline] = useState('');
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
  const categories = useMemo(() => {
    const fromTemplates = Array.from(new Set(templates.map((t) => t.category).filter(Boolean)));
    if (fromTemplates.length === 0) {
      return ['全部', '商业片', '短剧', '精品剧', '漫剧', '影视剧'];
    }
    return ['全部', ...fromTemplates];
  }, [templates]);

  const visibleTemplates =
    category === '全部' ? templates : templates.filter((t) => t.category === category);

  const activeLensSpec =
    WORKSPACE_LENSES.find((l) => l.id === wizFormat) || WORKSPACE_LENSES[0];

  const handleSelectLens = (lens: LensOption) => {
    setWizFormat(lens.id);
    setWizAspect(lens.defaultAspect);
    setWizTargetEpisodes(lens.episodic ? Math.max(1, lens.defaultEpisodes) : 1);
  };

  const openEpisodicWizard = () => {
    setWizMode('blank');
    setWizFormat('short_drama');
    setWizAspect('9:16');
    setWizTargetEpisodes(12);
    setWizTitle('');
    setWizLogline('');
    setWizardOpen(true);
  };

  const handleQuickFreeCanvas = async () => {
    if (creating) return;
    setCreating(true);
    try {
      await onCreateProject({
        title: '未命名自由画布',
        blank: true,
        formatType: 'free_canvas',
        workspaceLens: 'free_canvas',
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
        const isEp = activeLensSpec.episodic;
        await onCreateProject({
          title: wizTitle.trim() || `新建${activeLensSpec.shortLabel}工程`,
          blank: true,
          formatType: wizFormat,
          workspaceLens: wizFormat,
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

  const wizardAspectOptions = useMemo(() => {
    if (wizMode !== 'blank') return ALL_ASPECT_OPTIONS;
    const allowed = new Set(activeLensSpec.aspects);
    return ALL_ASPECT_OPTIONS.filter((opt) => allowed.has(opt.value));
  }, [wizMode, activeLensSpec]);

  return (
    <div className="stage-scroll" style={{ padding: 0 }}>
      <div className="home-hub">
        {/* Top Brand Hero & 2 Primary Start Cards */}
        <section>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
            <div>
              <h1 style={{ margin: 0, fontSize: 24, fontWeight: 700, letterSpacing: '-0.03em' }}>
                OpenStudio
              </h1>
              <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--ink-secondary)' }}>
                支持无限画布的短剧 · 影视剧 · 影片级本地创作工作室
              </p>
            </div>
          </div>

          <div
            className="home-quick-grid"
            style={{
              gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
              gap: 12,
            }}
          >
            <button
              type="button"
              className={`home-action-card ${importDragOver ? 'home-import-dragover' : ''}`}
              disabled={creating}
              style={{
                height: 76,
                padding: '0 18px',
                borderRadius: 16,
                gap: 14,
                background: 'var(--bg-surface)',
                backdropFilter: 'blur(16px)',
                WebkitBackdropFilter: 'blur(16px)',
                ...(importDragOver
                  ? {
                      borderColor: 'var(--accent)',
                      boxShadow: '0 0 0 3px var(--accent-soft), var(--shadow-card)',
                    }
                  : {}),
              }}
              onClick={openEpisodicWizard}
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
            >
              <div
                className="home-action-icon"
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 11,
                }}
              >
                <Clapperboard size={19} />
              </div>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontWeight: 650, fontSize: 15, lineHeight: 1.3, letterSpacing: '-0.015em' }}>
                  {t('新建剧集 / 影片', 'New Film / Series')}
                </div>
                <div
                  style={{
                    fontSize: 12,
                    color: 'var(--ink-secondary)',
                    marginTop: 3,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {t('剧本 → 资产 → 分镜(含画布) → 成片', 'Script → Assets → Storyboard & Canvas → Export')}
                </div>
              </div>
              <ArrowRight size={15} color="var(--ink-tertiary)" style={{ flexShrink: 0 }} />
            </button>

            <button
              type="button"
              className="home-action-card"
              disabled={creating}
              style={{
                height: 76,
                padding: '0 18px',
                borderRadius: 16,
                gap: 14,
                background: 'var(--bg-surface)',
                backdropFilter: 'blur(16px)',
                WebkitBackdropFilter: 'blur(16px)',
              }}
              onClick={() => void handleQuickFreeCanvas()}
            >
              <div
                className="home-action-icon"
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 11,
                  background: 'var(--status-import-bg)',
                  color: 'var(--status-import)',
                }}
              >
                <Network size={19} />
              </div>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontWeight: 650, fontSize: 15, lineHeight: 1.3, letterSpacing: '-0.015em' }}>
                  {t('新建自由画布', 'New Infinite Canvas')}
                </div>
                <div
                  style={{
                    fontSize: 12,
                    color: 'var(--ink-secondary)',
                    marginTop: 3,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {t('纯净无限画布：概念探索、生图与多模态节点实验', 'Distraction-free node graph for image, video & audio workflows')}
                </div>
              </div>
              <ArrowRight size={15} color="var(--ink-tertiary)" style={{ flexShrink: 0 }} />
            </button>

            {onCreateFromNle && (
              <button
                type="button"
                className="home-action-card"
                disabled={creating || nleImporting}
                style={{
                  height: 76,
                  padding: '0 18px',
                  borderRadius: 16,
                  gap: 14,
                  background: 'var(--bg-surface)',
                  backdropFilter: 'blur(16px)',
                  WebkitBackdropFilter: 'blur(16px)',
                }}
                onClick={() => {
                  setNleError(null);
                  setNleModalOpen(true);
                }}
              >
                <div
                  className="home-action-icon"
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 11,
                    background: 'rgba(16, 185, 129, 0.14)',
                    color: '#10b981',
                  }}
                >
                  <GitBranch size={19} />
                </div>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontWeight: 650, fontSize: 15, lineHeight: 1.3, letterSpacing: '-0.015em' }}>
                    {t('实拍粗剪直入 (NLE)', 'Import NLE Rough Cut')}
                  </div>
                  <div
                    style={{
                      fontSize: 12,
                      color: 'var(--ink-secondary)',
                      marginTop: 3,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {t('直导 DaVinci / PR .otio / .fcpxml + NAS，跳过剧本干混制', 'Drop .otio / .fcpxml + NAS root — skip script straight to AI-VFX')}
                  </div>
                </div>
                <ArrowRight size={15} color="var(--ink-tertiary)" style={{ flexShrink: 0 }} />
              </button>
            )}
          </div>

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

        {/* Central One-Line Launch Composer */}
        <section>
          <div className="home-byoa-box">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span className="own-pill own-agent_draft">
                <Sparkles size={11} />
                {t('一句话开片', 'Quick Launch')}
              </span>
            </div>

            <textarea
              className="home-byoa-input"
              placeholder={t(
                '输入你的故事想法或影片创意，回车直接新建项目，例如：一部悬疑竖屏短剧，凌晨三点接到失事渡轮的来电…',
                'Describe your film idea or paste a logline, then press Enter to spin up a local workspace…'
              )}
              value={idea}
              onChange={(e) => setIdea(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleIdeaLaunch();
                }
              }}
            />

            <div className="home-byoa-foot" style={{ justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!idea.trim() || creating}
                onClick={() => void handleIdeaLaunch()}
              >
                {creating ? t('正在创建…', 'Creating…') : t('立即创建', 'Create Project')}
                <ArrowRight size={14} />
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'center', gap: 7, flexWrap: 'wrap', marginTop: 10 }}>
            {(t('zh', 'en') === 'en'
              ? [
                  'Neo-noir thriller short: 3 AM distress call from a sunken ferry',
                  '16:9 cinema trailer: last visitor at a rain-soaked mountain inn',
                  '15s macro commercial: titanium smart ring light sweep',
                  'Free canvas experiment: cyberpunk ramen stall lighting study',
                ]
              : [
                  '竖屏悬疑短剧：凌晨三点接到失事渡轮的来电',
                  '16:9 精品影视：雨夜古城客栈的最后一位访客',
                  '15 秒产品短片：极简智能戒指微距光影转场',
                  '自由画布概念：新中式冷萃茶罐与赛博霓虹视觉实验',
                ]
            ).map((sample) => (
              <button
                key={sample}
                type="button"
                className="chip"
                onClick={() => setIdea(sample)}
              >
                {sample}
              </button>
            ))}
          </div>
        </section>

        {/* Dedicated My Projects Library (scales cleanly to 100+ projects) */}
        <section>
          <div className="home-projects-toolbar">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <FolderOpen size={16} color="var(--accent)" />
              <span style={{ fontWeight: 700, fontSize: 16 }}>
                {t('我的项目', 'Local Workspaces')} ({projects.length})
              </span>
              {filteredProjects.length !== projects.length && (
                <span className="mono" style={{ fontSize: 11.5, color: 'var(--ink-tertiary)' }}>
                  {t(`筛选 ${filteredProjects.length} 项`, `${filteredProjects.length} shown`)}
                </span>
              )}
            </div>

            <div className="home-projects-controls">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={creating}
                onClick={() => fileInputRef.current?.click()}
                title={t('导入剧本 (.docx / .txt) 或图片、视频、音频素材', 'Import script (.docx/.txt/.md) or media files')}
              >
                <FileUp size={13} />
                {t('导入剧本/素材', 'Import')}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setLinkError(null);
                  setLinkModalOpen(true);
                }}
                title={t('原地链接本机任意文件夹，不搬运原文件', 'Link any local folder in place as a workspace')}
              >
                <Link2 size={13} />
                {t('挂载目录', 'Link Folder')}
              </button>

              <div className="home-search-wrap">
                <Search size={13} color="var(--ink-tertiary)" />
                <input
                  type="text"
                  className="home-search-input"
                  placeholder="搜索项目名 / 类型 / 题材…"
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
                  <LayoutGrid size={12} style={{ marginRight: 4, verticalAlign: -2 }} />
                  网格
                </button>
                <button
                  type="button"
                  className={`seg-btn ${projViewMode === 'list' ? 'active' : ''}`}
                  title="列表视图"
                  onClick={() => setProjViewMode('list')}
                >
                  <List size={12} style={{ marginRight: 4, verticalAlign: -2 }} />
                  列表
                </button>
              </div>
            </div>
          </div>

          {filteredProjects.length === 0 ? (
            <div className="surface-card" style={{ padding: '28px 16px', textAlign: 'center', color: 'var(--ink-secondary)', fontSize: 13 }}>
              没有匹配的项目，请调整搜索筛选条件，或点击上方「新建剧集 / 影片」与「新建自由画布」。
            </div>
          ) : projViewMode === 'grid' ? (
            <>
              <div className="home-projects-grid">
                {visibleGridProjects.map((p: ProjectSummary) => {
                  const linked = isLinkedProject(p);
                  return (
                    <div
                      key={p.id}
                      className="home-project-card"
                      onClick={() => void onOpenProject(p.id)}
                    >
                      <img src={p.coverUrl} alt={p.title} />
                      <div className="home-project-scrim">
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap', minWidth: 0 }}>
                            <span className="shot-code-chip mono">
                              {p.aspectRatio} · {LENS_LABEL_MAP[p.formatType] || p.tier}
                            </span>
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
                          {projects.length > 1 && (
                            <button
                              type="button"
                              className="shot-lock-btn"
                              title={linked ? '取消链接（不删除磁盘原文件）' : '删除项目'}
                              aria-label={linked ? '取消链接（不删除磁盘原文件）' : '删除项目'}
                              onClick={(e) => {
                                e.stopPropagation();
                                void onDeleteProject(p.id);
                              }}
                            >
                              {linked ? <Unlink size={11} /> : <Trash2 size={11} />}
                            </button>
                          )}
                        </div>
                        <div>
                          <div style={{ fontWeight: 700, fontSize: 15, letterSpacing: '-0.015em' }}>
                            {p.title}
                          </div>
                          <div className="mono" style={{ fontSize: 11, opacity: 0.78, marginTop: 2 }}>
                            {formatProjectStats(p)}
                          </div>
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
                      {projects.length > 1 && (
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
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Opt-In Industry Templates Library */}
        <section>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <Layers size={16} color="var(--accent)" />
              <span style={{ fontWeight: 700, fontSize: 16 }}>
                {t('灵感示例模板', 'Starter Templates')}
              </span>
            </div>
            <div className="segmented">
              {categories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  className={`seg-btn ${category === cat ? 'active' : ''}`}
                  onClick={() => setCategory(cat)}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          <div className="template-grid">
            {visibleTemplates.map((tpl: ProjectTemplate) => (
              <div key={tpl.id} className="template-card">
                <div
                  className="template-swatch"
                  style={{
                    background: `linear-gradient(135deg, ${tpl.palette[0]} 0%, ${tpl.palette[1]} 65%, ${tpl.palette[2]} 140%)`,
                  }}
                >
                  <span className="shot-code-chip mono">{tpl.category}</span>
                  <span className="shot-code-chip mono">{tpl.badge}</span>
                </div>
                <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 7, flex: 1 }}>
                  <div style={{ fontWeight: 700, fontSize: 14.5 }}>{tpl.name}</div>
                  <div style={{ fontSize: 12, color: 'var(--ink-secondary)', flex: 1 }}>
                    {tpl.tagline}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: 6 }}>
                    <div className="swatch-row">
                      {tpl.palette.map((c) => (
                        <span key={c} className="swatch-dot" style={{ width: 15, height: 15, borderRadius: 5, background: c }} />
                      ))}
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      disabled={creating}
                      onClick={() =>
                        void onCreateProject({
                          title: `${tpl.name}`,
                          blank: false,
                          templateId: tpl.id,
                          aspectRatio: tpl.aspectRatio,
                          formatType: tpl.formatType,
                          workspaceLens: tpl.formatType,
                          logline: tpl.defaultLogline,
                        })
                      }
                    >
                      <FolderOpen size={12} />
                      使用此模板
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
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
            style={{ width: 650, maxHeight: '90vh', overflowY: 'auto' }}
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleWizardSubmit}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: 17 }}>
                  {wizMode === 'blank' ? '新建剧集 / 影片' : '从示例模板起步'}
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                  {wizMode === 'blank'
                    ? '选择创作类型与画幅，进入清爽空白工作台，也可直接导入现有剧本'
                    : '基于示例模板快速起步，保留参考结构便于上手'}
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
                <FileUp size={15} color="var(--accent)" style={{ flexShrink: 0 }} />
                <div style={{ fontSize: 12, color: 'var(--ink-secondary)', lineHeight: 1.4 }}>
                  已有现成剧本？直接拖入 <span className="mono">.docx / .txt</span> 到此处，或点击右侧选择文件
                </div>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                style={{ flexShrink: 0 }}
                disabled={creating}
                onClick={() => scriptFileInputRef.current?.click()}
              >
                选择剧本文件
              </button>
            </div>

            <div className="field-group">
              <label className="field-label">起手方式</label>
              <div className="segmented" style={{ width: '100%', display: 'grid', gridTemplateColumns: '1fr 1fr' }}>
                <button
                  type="button"
                  className={`seg-btn ${wizMode === 'blank' ? 'active' : ''}`}
                  onClick={() => setWizMode('blank')}
                >
                  空白项目（推荐）
                </button>
                <button
                  type="button"
                  className={`seg-btn ${wizMode === 'template' ? 'active' : ''}`}
                  onClick={() => setWizMode('template')}
                >
                  从示例模板起步
                </button>
              </div>
            </div>

            <div className="field-group">
              <label className="field-label">项目名称</label>
              <input
                className="apple-input"
                autoFocus
                placeholder="例如：凌晨三点的渡轮来电 / 15s 品牌短片 / 长安雪夜案"
                value={wizTitle}
                onChange={(e) => setWizTitle(e.target.value)}
              />
            </div>

            {wizMode === 'blank' ? (
              <>
                <div className="field-group">
                  <label className="field-label">工作台形态</label>
                  <div
                    className="lens-picker-grid"
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                      gap: 8,
                    }}
                  >
                    {WORKSPACE_LENSES.map((lens) => {
                      const active = normalizeUiLens(wizFormat) === lens.id;
                      return (
                        <button
                          key={lens.id}
                          type="button"
                          className={`lens-card ${active ? 'active' : ''}`}
                          onClick={() => handleSelectLens(lens)}
                          style={{
                            display: 'flex',
                            alignItems: 'flex-start',
                            gap: 10,
                            padding: '10px 12px',
                            borderRadius: 12,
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
                              width: 28,
                              height: 28,
                              borderRadius: 8,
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
                            <div style={{ fontWeight: 600, fontSize: 12.5, lineHeight: 1.3 }}>
                              {lens.label}
                            </div>
                            <div
                              style={{
                                fontSize: 11,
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

                {activeLensSpec.episodic && (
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
                  <label className="field-label">选择示例行业模板</label>
                  <AppleSelect
                    className="apple-select"
                    value={wizTemplateId}
                    onChange={(nextId) => {
                      setWizTemplateId(nextId);
                      const found = templates.find((t) => t.id === nextId);
                      if (found) {
                        setWizAspect(found.aspectRatio);
                        setWizFormat(normalizeUiLens(found.formatType));
                      }
                    }}
                  >
                    {templates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.category} · {t.name} ({t.tier})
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

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="btn" onClick={() => setWizardOpen(false)}>
                取消
              </button>
              <button type="submit" className="btn btn-primary" disabled={creating}>
                {creating
                  ? '正在创建…'
                  : wizMode === 'blank'
                    ? `创建「${activeLensSpec.shortLabel}」项目`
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
              if (!nleContent.trim()) {
                setNleError(t('请先选择 .otio 或 .fcpxml 时间线文件', 'Please choose an .otio or .fcpxml timeline file'));
                return;
              }
              setNleImporting(true);
              setNleError(null);
              try {
                await onCreateFromNle({
                  fileName: nleFileName || 'rough_cut.otio',
                  content: nleContent,
                  title: nleTitle.trim() || undefined,
                  aspectRatio: nleAspect,
                  nasRootPath: nleNasRoot.trim() || undefined,
                });
                setNleModalOpen(false);
                setNleFileName('');
                setNleContent('');
                setNleTitle('');
                setNleNasRoot('');
              } catch (err) {
                setNleError((err as Error).message || t('导入 NLE 粗剪失败', 'Failed to import NLE cut'));
              } finally {
                setNleImporting(false);
              }
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <GitBranch size={17} color="#10b981" />
                <span style={{ fontWeight: 700, fontSize: 15 }}>
                  {t('实拍粗剪直入（跳过剧本 · 直通 AI-VFX 混制）', 'Import NLE Rough Cut (Skip Script → Hybrid AI-VFX)')}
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
                className="btn btn-primary btn-sm"
                onClick={() => nleFileInputRef.current?.click()}
              >
                <FileUp size={13} />
                {nleFileName
                  ? `${t('已选', 'Selected')}: ${nleFileName}`
                  : t('选择 .otio / .fcpxml 文件', 'Choose .otio / .fcpxml')}
              </button>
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
              <label className="field-label">{t('项目名称（选填）', 'Workspace Title (optional)')}</label>
              <input
                className="apple-input"
                placeholder={t('默认使用时间线名称', 'Defaults to timeline name')}
                value={nleTitle}
                onChange={(e) => setNleTitle(e.target.value)}
              />
            </div>

            <div className="field-group" style={{ margin: 0 }}>
              <label className="field-label">
                {t('绑定 NAS / 本地原片根目录（选填 · 零拷贝挂载）', 'Bind NAS / Local Raw Plates Root (optional, zero-copy)')}
              </label>
              <input
                className="apple-input mono"
                placeholder="/Volumes/ShowNAS/02_RAW_PLATES  or  Z:\ShowNAS\02_RAW_PLATES"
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

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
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
                disabled={nleImporting || !nleContent.trim()}
              >
                {nleImporting
                  ? t('正在解析时间线…', 'Parsing timeline…')
                  : t('导入并直达混制工作台', 'Import & Open Hybrid Stage')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
