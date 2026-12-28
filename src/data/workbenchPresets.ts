import type { ProjectMeta, WorkbenchConfig, WorkbenchModuleId } from '../types';

export interface WorkbenchModuleMeta {
  id: WorkbenchModuleId;
  label: string;
  labelEn: string;
  desc: string;
  group: 'studio' | 'delivery';
}

export const WORKBENCH_MODULES: WorkbenchModuleMeta[] = [
  {
    id: 'script',
    label: '剧本与分集',
    labelEn: 'Script',
    desc: '写剧本、自动切场、小说拆剧、顺场表与策划圣经',
    group: 'studio',
  },
  {
    id: 'assets',
    label: '资产库',
    labelEn: 'Assets',
    desc: '角色/场景/道具卡片、多套造型、状态时间线与定妆参考',
    group: 'studio',
  },
  {
    id: 'studio',
    label: '分镜台',
    labelEn: 'Storyboard',
    desc: '逐场精拆、台词覆盖体检、Cinema Studio 光学与 DoP 运镜',
    group: 'studio',
  },
  {
    id: 'canvas',
    label: '无限画布',
    labelEn: 'Canvas',
    desc: '自由节点工作流：生图 / 视频 / 音频 / ComfyUI 任意连线',
    group: 'studio',
  },
  {
    id: 'review',
    label: '审片与剪辑',
    labelEn: 'Review & Edit',
    desc: '多轨时间线、Dailies 审片批注、实拍+AI 混制与 LAN 审片',
    group: 'studio',
  },
  {
    id: 'media',
    label: '本地素材',
    labelEn: 'Media Pool',
    desc: '挂载本地/NAS 素材目录，零拷贝浏览与拖拽复用',
    group: 'delivery',
  },
  {
    id: 'exports',
    label: '导出管理',
    labelEn: 'Exports',
    desc: '剪映专业版草稿、DaVinci FCPXML、OTIO、EDL 与成片导出',
    group: 'delivery',
  },
];

export const ALL_WORKBENCH_MODULE_IDS: WorkbenchModuleId[] = WORKBENCH_MODULES.map((m) => m.id);

export interface WorkbenchPreset {
  id: string;
  name: string;
  nameEn: string;
  tagline: string;
  config: WorkbenchConfig;
}

export const WORKBENCH_PRESETS: WorkbenchPreset[] = [
  {
    id: 'full_studio',
    name: '全能制片工作台',
    nameEn: 'Full Studio',
    tagline: '剧本、资产、分镜、画布、审片、素材、导出全开启，最自由无限制',
    config: {
      presetId: 'full_studio',
      enabledModules: ['script', 'assets', 'studio', 'canvas', 'review', 'media', 'exports'],
      defaultModule: 'script',
      showEpisodeList: true,
      showSceneAnchors: true,
      compactSidebar: false,
    },
  },
  {
    id: 'hybrid_vfx',
    name: '短片 / 实拍混制',
    nameEn: 'Short Film & Hybrid',
    tagline: '先概念/资产定妆或随时写剧本，也可直入分镜、画布、实拍 V2V 混制与时间线交付',
    config: {
      presetId: 'hybrid_vfx',
      enabledModules: ['assets', 'script', 'studio', 'canvas', 'review', 'media', 'exports'],
      defaultModule: 'assets',
      showEpisodeList: true,
      showSceneAnchors: true,
      compactSidebar: false,
    },
  },
  {
    id: 'pure_canvas',
    name: '纯净无限画布',
    nameEn: 'Infinite Canvas',
    tagline: '极简收起侧栏直进节点画布，保留资产、素材与导出随时调用',
    config: {
      presetId: 'pure_canvas',
      enabledModules: ['canvas', 'assets', 'media', 'exports'],
      defaultModule: 'canvas',
      showEpisodeList: false,
      showSceneAnchors: false,
      compactSidebar: true,
    },
  },
  {
    id: 'writers_room',
    name: '编剧与前期定妆',
    nameEn: 'Writers & Lookdev',
    tagline: '专注剧本拆场、资产定妆与分镜台本，界面零干扰',
    config: {
      presetId: 'writers_room',
      enabledModules: ['script', 'assets', 'studio'],
      defaultModule: 'script',
      showEpisodeList: true,
      showSceneAnchors: true,
      compactSidebar: false,
    },
  },
  {
    id: 'review_edit',
    name: '审片与后期交付',
    nameEn: 'Review & Post',
    tagline: '专注时间线剪辑、Dailies 审片、本地素材与 NLE 导出',
    config: {
      presetId: 'review_edit',
      enabledModules: ['review', 'media', 'exports', 'studio'],
      defaultModule: 'review',
      showEpisodeList: false,
      showSceneAnchors: false,
      compactSidebar: false,
    },
  },
];

const DEFAULT_STORAGE_KEY = 'openstudio_user_default_workbench_v1';
const VALID_SET = new Set<string>(ALL_WORKBENCH_MODULE_IDS);

export function normalizeWorkbenchConfig(raw?: Partial<WorkbenchConfig> | null): WorkbenchConfig {
  const base = WORKBENCH_PRESETS[0].config;
  if (!raw || typeof raw !== 'object') return { ...base, enabledModules: [...base.enabledModules] };

  const deduped: WorkbenchModuleId[] = [];
  for (const id of Array.isArray(raw.enabledModules) ? raw.enabledModules : base.enabledModules) {
    if (VALID_SET.has(id) && !deduped.includes(id as WorkbenchModuleId)) {
      deduped.push(id as WorkbenchModuleId);
    }
  }
  const enabledModules: WorkbenchModuleId[] = deduped.length > 0 ? deduped : ['canvas'];
  const defaultModule: WorkbenchModuleId =
    raw.defaultModule && enabledModules.includes(raw.defaultModule)
      ? raw.defaultModule
      : enabledModules[0];

  return {
    presetId: raw.presetId || 'custom',
    enabledModules,
    defaultModule,
    showEpisodeList: typeof raw.showEpisodeList === 'boolean' ? raw.showEpisodeList : true,
    showSceneAnchors: typeof raw.showSceneAnchors === 'boolean' ? raw.showSceneAnchors : true,
    compactSidebar: Boolean(raw.compactSidebar),
  };
}

export function resolveProjectWorkbench(project?: Partial<ProjectMeta> | null): WorkbenchConfig {
  if (project?.workbenchConfig) {
    return normalizeWorkbenchConfig(project.workbenchConfig);
  }
  const lens = project?.workspaceLens || project?.formatType || '';
  if (lens === 'free_canvas' || lens === 'image_design' || lens === 'audio_mv') {
    return normalizeWorkbenchConfig(WORKBENCH_PRESETS.find((p) => p.id === 'pure_canvas')?.config);
  }
  return normalizeWorkbenchConfig(WORKBENCH_PRESETS[0].config);
}

export function loadUserDefaultWorkbench(): WorkbenchConfig {
  if (typeof window === 'undefined') return normalizeWorkbenchConfig(WORKBENCH_PRESETS[0].config);
  try {
    const raw = window.localStorage.getItem(DEFAULT_STORAGE_KEY);
    if (!raw) return normalizeWorkbenchConfig(WORKBENCH_PRESETS[0].config);
    return normalizeWorkbenchConfig(JSON.parse(raw));
  } catch {
    return normalizeWorkbenchConfig(WORKBENCH_PRESETS[0].config);
  }
}

export function saveUserDefaultWorkbench(cfg: WorkbenchConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DEFAULT_STORAGE_KEY, JSON.stringify(normalizeWorkbenchConfig(cfg)));
  } catch {
    // ignore storage errors
  }
}
