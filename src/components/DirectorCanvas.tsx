import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Background,
  BackgroundVariant,
  BaseEdge,
  EdgeLabelRenderer,
  Handle,
  MiniMap,
  NodeToolbar,
  Panel,
  Position,
  ReactFlow,
  ReactFlowProvider,
  SelectionMode,
  ViewportPortal,
  addEdge,
  getBezierPath,
  reconnectEdge,
  useEdgesState,
  useNodesState,
  useReactFlow,
  useUpdateNodeInternals,
  type Connection,
  type ConnectionLineComponentProps,
  type Edge,
  type EdgeProps,
  type FinalConnectionState,
  type IsValidConnection,
  type Node,
  type NodeProps,
  type OnConnectStartParams,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  AlignHorizontalDistributeCenter,
  AlignStartHorizontal,
  AlignStartVertical,
  AtSign,
  BookOpen,
  Box,
  Check,
  ChevronDown,
  Code2,
  Copy,
  Cpu,
  Download,
  FastForward,
  FileText,
  Film,
  FlaskConical,
  Focus,
  FolderOpen,
  FolderPlus,
  GitFork,
  Hand,
  Image as ImageIcon,
  LayoutGrid,
  ListTree,
  Lock,
  Magnet,
  Map as MapIcon,
  Maximize2,
  Minimize2,
  MousePointer2,
  Pencil,
  Play,
  Plus,
  Redo2,
  Scissors,
  ShieldCheck,
  Sparkles,
  StickyNote,
  Trash2,
  Undo2,
  Ungroup,
  Unlock,
  Upload,
  Users,
  Video,
  Volume2,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import { MediaPoolPanel, type MediaPoolPanelProps } from './MediaPoolPanel';
import type {
  AssetCard,
  CanvasEdge,
  CanvasNode,
  CanvasNodeType,
  ConsistencyLock,
  Episode,
  ModelCapability,
  NodeTake,
  Shot,
} from '../types';
import { AppleSelect } from './AppleSelect';

const NODE_W = 310;
const NODE_H_FALLBACK = 228;
const SNAP_THRESHOLD = 6;

type PortChannel = 'text' | 'image' | 'video' | 'audio';
type ConnectDirection = 'downstream' | 'upstream';

interface ActiveConnectState {
  nodeId: string;
  nodeType: CanvasNodeType;
  handleType: 'source' | 'target';
  channel: PortChannel;
}

interface PendingConnectState {
  nodeId: string;
  direction: ConnectDirection;
}

interface PortQuickAddPayload {
  nodeId: string;
  nodeType: CanvasNodeType;
  nodeLabel: string;
  direction: ConnectDirection;
  clientX: number;
  clientY: number;
}

interface QuickConnectDraftLine {
  fromX: number;
  fromY: number;
  fromPosition: Position;
  toX: number;
  toY: number;
  toPosition: Position;
}

interface QuickConnectState {
  anchorNodeId: string;
  anchorType: CanvasNodeType;
  anchorLabel: string;
  direction: ConnectDirection;
  channel: PortChannel;
  origin: 'port-click' | 'drag-blank';
  anchorScreenX: number;
  anchorScreenY: number;
  dropFlowX?: number;
  dropFlowY?: number;
  draftLine?: QuickConnectDraftLine;
}

interface SpawnMenuState {
  anchorScreenX: number;
  anchorScreenY: number;
  flowX: number;
  flowY: number;
}

interface CanvasNodeActions {
  onRunNode: (nodeId: string) => void;
  onRunDownstream: (nodeId: string) => void;
  onRunGroup: (groupId: string) => void;
  onUngroup: (groupId: string) => void;
  onExtractVideoFrame: (nodeId: string, position: 'first' | 'last') => void;
  onCycleEdgeRole: (edgeId: string) => void;
  onUpdateNode: (nodeId: string, patch: Partial<CanvasNode>) => void;
  onDeleteNode: (nodeId: string) => void;
  onDuplicateNode: (node: CanvasNode) => void;
  onSpawnAb: (nodeId: string) => void;
  onOpen3d: () => void;
  onToggleLock: (node: CanvasNode, shot?: Shot) => void;
  onUploadMedia: (nodeId: string, shotId: string | null | undefined, file: File) => void;
  onOpenTheatre: () => void;
  onDeleteEdge: (edgeId: string) => void;
}

const NOOP_CANVAS_ACTIONS: CanvasNodeActions = {
  onRunNode: () => {},
  onRunDownstream: () => {},
  onRunGroup: () => {},
  onUngroup: () => {},
  onExtractVideoFrame: () => {},
  onCycleEdgeRole: () => {},
  onUpdateNode: () => {},
  onDeleteNode: () => {},
  onDuplicateNode: () => {},
  onSpawnAb: () => {},
  onOpen3d: () => {},
  onToggleLock: () => {},
  onUploadMedia: () => {},
  onOpenTheatre: () => {},
  onDeleteEdge: () => {},
};

const GROUP_COLOR_SWATCHES = [
  { id: 'blue', label: '蓝', hex: '#3b82f6' },
  { id: 'purple', label: '紫', hex: '#8b5cf6' },
  { id: 'emerald', label: '绿', hex: '#10b981' },
  { id: 'amber', label: '琥珀', hex: '#f59e0b' },
  { id: 'rose', label: '玫瑰', hex: '#f43f5e' },
  { id: 'slate', label: '灰', hex: '#64748b' },
] as const;

interface CanvasActionsCtxValue {
  onPortQuickAdd: (payload: PortQuickAddPayload) => void;
  actionsRef: React.MutableRefObject<CanvasNodeActions>;
}

const CanvasActionsContext = createContext<CanvasActionsCtxValue>({
  onPortQuickAdd: () => {},
  actionsRef: { current: NOOP_CANVAS_ACTIONS },
});

interface CanvasResourcesCtxValue {
  assets: AssetCard[];
  models: ModelCapability[];
  nodes: CanvasNode[];
  edges: CanvasEdge[];
}

const CanvasResourcesContext = createContext<CanvasResourcesCtxValue>({
  assets: [],
  models: [],
  nodes: [],
  edges: [],
});

interface CanvasInteractionCtxValue {
  activeConnect: ActiveConnectState | null;
  pendingConnect: PendingConnectState | null;
  isMultiSelected: boolean;
}

const CanvasInteractionContext = createContext<CanvasInteractionCtxValue>({
  activeConnect: null,
  pendingConnect: null,
  isMultiSelected: false,
});

const EMPTY_CANVAS_CARDS: Array<{
  type: CanvasNodeType;
  label: string;
  defaultTitle: string;
  desc: string;
  subtitle: string;
}> = [
  {
    type: 'text',
    label: '文本 / 剧本节点',
    defaultTitle: '文本 / 剧本节点',
    desc: '编写场次、大纲与分镜提示词',
    subtitle: '剧本源 / 提示词编排',
  },
  {
    type: 'image',
    label: '图片节点',
    defaultTitle: '图片节点',
    desc: '文生图 · 角色锚点 · 图生图参考',
    subtitle: '点击卡片下方编辑提示词与参数',
  },
  {
    type: 'video',
    label: '视频节点',
    defaultTitle: '视频节点',
    desc: '图生视频 · 首尾帧 · 口型同步',
    subtitle: 'image-to-video · 支持首尾帧与口型',
  },
  {
    type: 'stage3d',
    label: '3D 导演台',
    defaultTitle: '3D 导演台',
    desc: '3D 白模机位调度与空间锁帧',
    subtitle: '点击打开 3D 白模导演台',
  },
];

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parseReferencedAssets(promptText: string, assets: AssetCard[]): AssetCard[] {
  if (!promptText || !assets.length) return [];
  const found: AssetCard[] = [];
  const seenIds = new Set<string>();
  const sorted = [...assets].sort((a, b) => b.name.length - a.name.length);
  for (const a of sorted) {
    if (!a.name || seenIds.has(a.id)) continue;
    const tokenRe = new RegExp(`@${escapeRegExp(a.name)}(?=$|[\\s,，。、;；:：!！?？(（)\\]）】])`);
    if (tokenRe.test(promptText)) {
      seenIds.add(a.id);
      found.push(a);
    }
  }
  // Keep original asset order for predictable pill display
  return assets.filter((a) => seenIds.has(a.id));
}

function removeAssetMention(promptText: string, asset: AssetCard): string {
  if (!promptText || !asset.name) return promptText;
  const escaped = escapeRegExp(asset.name);
  const fullRe = new RegExp(
    `[，,\\s]*@${escaped}(?:\\([^)]*\\)|（[^）]*）)?(?=$|[\\s,，。、;；:：!！?？)\\]）】])`,
    'g'
  );
  return promptText
    .replace(fullRe, '')
    .replace(/^[，,\s]+/, '')
    .replace(/[，,\s]+$/, '')
    .replace(/[，,]{2,}/g, '，')
    .trim();
}

type TextNodeMode = 'llm_polish' | 'img2prompt' | 'script_breakdown' | 'director_plan' | 'passthrough';

interface ScriptShotItem {
  id: string;
  index: number;
  title: string;
  scene?: string;
  camera?: string;
  visualPrompt?: string;
  dialogue?: string;
  durationSec?: number;
}

interface TextNodeTake extends NodeTake {
  outputText?: string;
}

interface ExtendedCanvasNodeData extends NonNullable<CanvasNode['data']> {
  outputText?: string;
  scriptShots?: ScriptShotItem[];
  lastModel?: string;
  lastProvider?: string;
}

const TEXT_MODE_BADGES: Record<TextNodeMode, string> = {
  llm_polish: 'AI 润色',
  img2prompt: '图反推',
  script_breakdown: '分镜脚本',
  director_plan: '导演规划',
  passthrough: '直通',
};

function getDefaultTextNodeMode(type: CanvasNodeType): TextNodeMode {
  if (type === 'script') return 'script_breakdown';
  if (type === 'director') return 'director_plan';
  return 'llm_polish';
}

function resolveTextNodeMode(type: CanvasNodeType, mode?: string): TextNodeMode {
  if (
    mode === 'llm_polish' ||
    mode === 'img2prompt' ||
    mode === 'script_breakdown' ||
    mode === 'director_plan' ||
    mode === 'passthrough'
  ) {
    return mode;
  }
  return getDefaultTextNodeMode(type);
}

interface TextStarterItem {
  label: string;
  kind: 'edit' | 'template';
  mode?: TextNodeMode;
  prompt?: string;
  iconKey: 'pencil' | 'video' | 'image' | 'audio' | 'script' | 'users' | 'sparkles';
}

const TEXT_NODE_STARTERS: TextStarterItem[] = [
  { label: '自己编写内容', kind: 'edit', iconKey: 'pencil' },
  {
    label: '文生视频提示词',
    kind: 'template',
    mode: 'llm_polish',
    prompt: '将以下灵感扩写为电影级文生视频提示词（含主体动作、35mm 运镜、光影氛围与色彩基调）：',
    iconKey: 'video',
  },
  {
    label: '图片反推提示词',
    kind: 'template',
    mode: 'img2prompt',
    prompt: '分析上游参考图的构图、主体外貌、光影方向、镜头焦段与调色风格，反推高精度可直接落图的电影级提示词。',
    iconKey: 'image',
  },
  {
    label: '文字生音乐 / 旁白',
    kind: 'template',
    mode: 'llm_polish',
    prompt: '根据当前故事氛围，生成一段情绪饱满的旁白文案与配乐描述（含 BPM、乐器编配与情绪转折）。',
    iconKey: 'audio',
  },
];

const SCRIPT_NODE_STARTERS: TextStarterItem[] = [
  {
    label: '剧本生成分镜脚本',
    kind: 'template',
    mode: 'script_breakdown',
    prompt: '请将以下场次大纲拆解为 5 个电影感连贯分镜（含景别运镜、画面提示词、台词与单镜时长）：',
    iconKey: 'script',
  },
  {
    label: '角色对手戏拆镜',
    kind: 'template',
    mode: 'script_breakdown',
    prompt: '设计一段双人高张力对手戏分镜（正反打、过肩镜头与眼神特写交替，突出情绪博弈）：',
    iconKey: 'users',
  },
  {
    label: '短剧开篇强钩子',
    kind: 'template',
    mode: 'director_plan',
    prompt: '策划一个 9:16 竖屏短剧黄金前 3 秒视觉强钩子与 15 秒冲突推进节奏方案：',
    iconKey: 'sparkles',
  },
  { label: '直接编写剧本', kind: 'edit', iconKey: 'pencil' },
];

function renderStarterIcon(iconKey: TextStarterItem['iconKey']) {
  switch (iconKey) {
    case 'pencil':
      return <Pencil size={11} />;
    case 'video':
      return <Video size={11} />;
    case 'image':
      return <ImageIcon size={11} />;
    case 'audio':
      return <Volume2 size={11} />;
    case 'script':
      return <BookOpen size={11} />;
    case 'users':
      return <Users size={11} />;
    case 'sparkles':
      return <Sparkles size={11} />;
  }
}

const STYLE_PRESETS = ['35mm 电影胶片', '新黑色都市悬疑', '唐风暖烛写实', '国风赛博漫剧', 'ARRI 科幻院线'];
const COLOR_PRESETS = ['琥珀暖光 × 港湾冷蓝', '低饱和暗室灰青', '青玉灵光 × 朱砂红', '高定极简银黑'];
const COMP_PRESETS = ['电影三分构图', '低机位仰拍压迫感', '对称走廊纵深', '极浅景深特写', '中心海报构图'];
const ASPECT_RATIO_OPTIONS = ['16:9', '9:16', '1:1', '3:4', '4:5', '2.39:1'] as const;

function detectDroppedMediaNodeType(file: File): 'audio' | 'video' | 'image' {
  const mime = (file.type || '').toLowerCase();
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('video/')) return 'video';
  const name = file.name.toLowerCase();
  if (/\.(mp3|wav|m4a|ogg|flac|aac)$/i.test(name)) return 'audio';
  if (/\.(mp4|mov|mkv|avi|m4v|webm)$/i.test(name)) return 'video';
  return 'image';
}

function isPlayableAudioUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  if (url.startsWith('data:image/')) return false;
  if (/\.svg($|\?)/i.test(url)) return false;
  return true;
}

function isPlayableVideoUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  if (url.startsWith('data:video/')) return true;
  if (url.startsWith('data:image/')) return false;
  if (/\.(png|jpe?g|webp|gif|svg)($|\?)/i.test(url)) return false;
  return /\.(mp4|mov|webm|mkv|m4v)($|\?)/i.test(url);
}

const SPAWN_MENU_ITEMS: Array<{
  type: CanvasNodeType;
  label: string;
  badge?: string;
  defaultTitle: string;
  channel: PortChannel;
}> = [
  { type: 'text', label: '文本节点', defaultTitle: '文本 / 提示词节点', channel: 'text' },
  { type: 'image', label: '图片节点', defaultTitle: '图片节点', channel: 'image' },
  { type: 'video', label: '视频节点', defaultTitle: '视频节点', channel: 'video' },
  { type: 'editor', label: '剪辑器', defaultTitle: '成片剪辑器', channel: 'video' },
  { type: 'stage3d', label: '3D 导演台', badge: 'NEW', defaultTitle: '3D 导演台', channel: 'image' },
  { type: 'audio', label: '音频节点', defaultTitle: '音频 / TTS 节点', channel: 'audio' },
  { type: 'script', label: '分镜脚本', defaultTitle: '分镜脚本节点', channel: 'text' },
  { type: 'director', label: 'AI 分镜导演', defaultTitle: 'AI 分镜导演', channel: 'text' },
  { type: 'custom_task', label: 'ComfyUI / OpenAPI', defaultTitle: '外部开放插件节点', channel: 'video' },
  { type: 'group', label: '分组框 (Group)', badge: 'NEW', defaultTitle: '镜头分组', channel: 'text' },
  { type: 'note', label: '便签注释', defaultTitle: '导演便签', channel: 'text' },
];

function getNodeChannel(type: CanvasNodeType): PortChannel {
  switch (type) {
    case 'image':
    case 'shot':
    case 'asset':
    case 'stage3d':
      return 'image';
    case 'video':
    case 'editor':
    case 'output':
    case 'custom_task':
      return 'video';
    case 'audio':
      return 'audio';
    default:
      return 'text';
  }
}

function getOutputTooltip(type: CanvasNodeType): string {
  switch (type) {
    case 'image':
    case 'shot':
    case 'asset':
    case 'stage3d':
      return '图片参考输出';
    case 'video':
    case 'editor':
    case 'output':
      return '视频流输出';
    case 'audio':
      return '音频轨输出';
    default:
      return '文本提示输出';
  }
}

function oppositePosition(pos: Position): Position {
  if (pos === Position.Left) return Position.Right;
  if (pos === Position.Right) return Position.Left;
  if (pos === Position.Top) return Position.Bottom;
  return Position.Top;
}

function getPointerClientCoords(evt: MouseEvent | TouchEvent): { clientX: number; clientY: number } | null {
  if ('changedTouches' in evt && evt.changedTouches.length > 0) {
    return { clientX: evt.changedTouches[0].clientX, clientY: evt.changedTouches[0].clientY };
  }
  if ('clientX' in evt && Number.isFinite(evt.clientX) && Number.isFinite(evt.clientY)) {
    return { clientX: evt.clientX, clientY: evt.clientY };
  }
  return null;
}

/** Ported from OpenTV quickConnectPosition.ts — keeps menu inside stage bounds and flips cleanly near edges */
function computeMenuPosition(input: {
  anchorScreenX: number;
  anchorScreenY: number;
  stageWidth: number;
  stageHeight: number;
  direction?: ConnectDirection;
  origin: 'port-click' | 'drag-blank' | 'pane-spawn';
  menuWidth?: number;
  menuHeight?: number;
}) {
  const margin = 12;
  const portGap = 14;
  const stageWidth = Math.max(240, Math.floor(input.stageWidth));
  const stageHeight = Math.max(200, Math.floor(input.stageHeight));
  const effectiveWidth = Math.min(input.menuWidth ?? 232, stageWidth - margin * 2);
  const effectiveHeight = Math.min(input.menuHeight ?? 340, stageHeight - margin * 2);
  const maxLeft = Math.max(margin, stageWidth - margin - effectiveWidth);
  const maxTop = Math.max(margin, stageHeight - margin - effectiveHeight);

  let left: number;
  if (input.origin === 'port-click') {
    if (input.direction === 'downstream') {
      const rightCand = input.anchorScreenX + portGap;
      left =
        rightCand + effectiveWidth <= stageWidth - margin
          ? Math.max(margin, rightCand)
          : Math.min(Math.max(margin, input.anchorScreenX - portGap - effectiveWidth), maxLeft);
    } else {
      const leftCand = input.anchorScreenX - portGap - effectiveWidth;
      left =
        leftCand >= margin
          ? Math.min(leftCand, maxLeft)
          : Math.min(Math.max(margin, input.anchorScreenX + portGap), maxLeft);
    }
  } else if (input.origin === 'drag-blank') {
    const rawLeft =
      input.direction === 'upstream'
        ? input.anchorScreenX - effectiveWidth
        : input.anchorScreenX;
    left = Math.min(Math.max(margin, rawLeft), maxLeft);
  } else {
    left = Math.min(Math.max(margin, input.anchorScreenX), maxLeft);
  }

  const rawTop = input.origin === 'port-click' ? input.anchorScreenY - 28 : input.anchorScreenY;
  const top = Math.min(Math.max(margin, rawTop), maxTop);
  return { left: Math.round(left), top: Math.round(top) };
}

/** Ported from OpenTV canvasInput.ts — distinguishes trackpad two-finger pan vs mouse wheel zoom */
function createWheelClassifier() {
  let lastKind: 'trackpad' | 'mouse' | null = null;
  let lastTimestamp = 0;
  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || '');

  return (e: WheelEvent): 'pan' | 'horizontal-pan' | 'zoom' => {
    if (e.ctrlKey || e.metaKey) return 'zoom';
    if (e.shiftKey && Math.abs(e.deltaY) > 0 && Math.abs(e.deltaX) < 1) return 'horizontal-pan';

    const now = typeof e.timeStamp === 'number' && e.timeStamp > 0 ? e.timeStamp : Date.now();
    const withinBurst = lastKind !== null && now - lastTimestamp < 220;
    const absY = Math.abs(e.deltaY);
    const absX = Math.abs(e.deltaX);

    const strongTrackpad =
      e.deltaMode === 0 && (absX > 0 || !Number.isInteger(e.deltaY) || (absY > 0 && absY < 40));
    const strongMouse =
      e.deltaMode !== 0 ||
      (e.deltaX === 0 && absY >= 40 && (absY % 100 === 0 || absY % 120 === 0 || absY === 53 || absY === 106));

    if (strongTrackpad) {
      lastKind = 'trackpad';
      lastTimestamp = now;
      return 'pan';
    }
    if (strongMouse && !(withinBurst && lastKind === 'trackpad')) {
      lastKind = 'mouse';
      lastTimestamp = now;
      return 'zoom';
    }
    if (withinBurst && lastKind) {
      lastTimestamp = now;
      return lastKind === 'trackpad' ? 'pan' : 'zoom';
    }
    lastTimestamp = now;
    lastKind = isMac ? 'trackpad' : 'mouse';
    return lastKind === 'trackpad' ? 'pan' : 'zoom';
  };
}

interface FlowNodePayload extends Record<string, unknown> {
  raw: CanvasNode;
  shot?: Shot;
  asset?: AssetCard;
  aspectRatio: string;
  isAgentActive?: boolean;
}

interface CustomEdgePayload extends Record<string, unknown> {
  channel: PortChannel;
}

function areInteractiveEdgePropsEqual(
  prev: EdgeProps<Edge<CustomEdgePayload>>,
  next: EdgeProps<Edge<CustomEdgePayload>>
): boolean {
  return (
    prev.id === next.id &&
    prev.sourceX === next.sourceX &&
    prev.sourceY === next.sourceY &&
    prev.targetX === next.targetX &&
    prev.targetY === next.targetY &&
    prev.sourcePosition === next.sourcePosition &&
    prev.targetPosition === next.targetPosition &&
    prev.selected === next.selected &&
    prev.label === next.label &&
    prev.data?.channel === next.data?.channel &&
    prev.style?.strokeWidth === next.style?.strokeWidth &&
    prev.style?.stroke === next.style?.stroke
  );
}

function areCanvasNodePropsEqual(
  prev: NodeProps<Node<FlowNodePayload>>,
  next: NodeProps<Node<FlowNodePayload>>
): boolean {
  if (
    prev.id !== next.id ||
    prev.selected !== next.selected ||
    prev.dragging !== next.dragging ||
    prev.zIndex !== next.zIndex
  ) {
    return false;
  }
  const pd = prev.data;
  const nd = next.data;
  if (pd === nd) return true;
  if (pd.isAgentActive !== nd.isAgentActive || pd.aspectRatio !== nd.aspectRatio) {
    return false;
  }
  if (pd.shot !== nd.shot) {
    if (
      !pd.shot ||
      !nd.shot ||
      pd.shot.id !== nd.shot.id ||
      pd.shot.previewUrl !== nd.shot.previewUrl ||
      pd.shot.visualPrompt !== nd.shot.visualPrompt ||
      pd.shot.ownership !== nd.shot.ownership ||
      pd.shot.mediaType !== nd.shot.mediaType
    ) {
      return false;
    }
  }
  if (pd.asset !== nd.asset) {
    if (
      !pd.asset ||
      !nd.asset ||
      pd.asset.id !== nd.asset.id ||
      pd.asset.previewUrl !== nd.asset.previewUrl
    ) {
      return false;
    }
  }
  const pr = pd.raw;
  const nr = nd.raw;
  if (pr === nr) return true;
  if (
    pr.id !== nr.id ||
    pr.type !== nr.type ||
    pr.title !== nr.title ||
    pr.subtitle !== nr.subtitle ||
    pr.status !== nr.status ||
    pr.ownership !== nr.ownership ||
    pr.refId !== nr.refId ||
    pr.width !== nr.width ||
    pr.height !== nr.height ||
    pr.color !== nr.color ||
    pr.groupId !== nr.groupId ||
    pr.collapsed !== nr.collapsed
  ) {
    return false;
  }
  const prd = pr.data as ExtendedCanvasNodeData | undefined;
  const nrd = nr.data as ExtendedCanvasNodeData | undefined;
  if (prd === nrd) return true;
  if (!prd || !nrd) return false;
  if (
    prd.prompt !== nrd.prompt ||
    prd.outputText !== nrd.outputText ||
    prd.previewUrl !== nrd.previewUrl ||
    prd.model !== nrd.model ||
    prd.mode !== nrd.mode ||
    prd.aspectRatio !== nrd.aspectRatio ||
    prd.activeTakeIndex !== nrd.activeTakeIndex ||
    prd.lastModel !== nrd.lastModel
  ) {
    return false;
  }
  const ps = prd.scriptShots;
  const ns = nrd.scriptShots;
  if (ps !== ns) {
    if (!ps || !ns || ps.length !== ns.length) return false;
    for (let i = 0; i < ps.length; i++) {
      if (
        ps[i].id !== ns[i].id ||
        ps[i].title !== ns[i].title ||
        ps[i].durationSec !== ns[i].durationSec
      ) {
        return false;
      }
    }
  }
  const pt = prd.takeHistory as TextNodeTake[] | undefined;
  const nt = nrd.takeHistory as TextNodeTake[] | undefined;
  if (pt !== nt) {
    if (!pt || !nt || pt.length !== nt.length) return false;
    for (let i = 0; i < pt.length; i++) {
      if (
        pt[i].id !== nt[i].id ||
        pt[i].previewUrl !== nt[i].previewUrl ||
        pt[i].outputText !== nt[i].outputText
      ) {
        return false;
      }
    }
  }
  return true;
}

/** Ported verbatim from OpenTV FlowingConnectionLine.tsx — supports BOTH right (forward) and left (reverse) wire pulls */
const FlowingConnectionLine: React.FC<ConnectionLineComponentProps<Node<FlowNodePayload>>> = ({
  fromX,
  fromY,
  fromPosition,
  toX,
  toY,
  toPosition,
  fromNode,
  fromHandle,
  connectionLineStyle,
}) => {
  const posAbsX = (fromNode as { internals?: { positionAbsolute?: { x?: number } } } | undefined)?.internals
    ?.positionAbsolute?.x;
  const nodeW = fromNode?.measured?.width ?? fromNode?.width;
  const sourceX =
    fromPosition === Position.Right
      ? typeof posAbsX === 'number' && typeof nodeW === 'number' && nodeW > 0
        ? posAbsX + nodeW
        : fromX - (fromHandle?.width ?? 26) / 2 - 13
      : fromPosition === Position.Left
        ? typeof posAbsX === 'number'
          ? posAbsX
          : fromX + (fromHandle?.width ?? 26) / 2 + 13
        : fromX;

  const [path] = getBezierPath({
    sourceX,
    sourceY: fromY,
    sourcePosition: fromPosition,
    targetX: toX,
    targetY: toY,
    targetPosition: toPosition,
  });

  const isReverse = fromHandle?.type === 'target';

  return (
    <g className="otv-connection-line-group">
      <path d={path} fill="none" className="react-flow__connection-path" style={connectionLineStyle} />
      <path
        d={path}
        fill="none"
        className={`otv-connection-flow-overlay ${isReverse ? 'is-reverse' : ''}`}
      />
      <circle cx={toX} cy={toY} r={4.5} className="otv-connection-tip-dot" />
    </g>
  );
};

/** Interactive Semantic Edge: clean wire by default, reveals compact label & delete pill on select or hover */
const InteractiveEdge: React.FC<EdgeProps<Edge<CustomEdgePayload>>> = React.memo(
  ({
    id,
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    style,
    label,
    selected,
    data,
  }) => {
    const { actionsRef } = useContext(CanvasActionsContext);
    const [hovered, setHovered] = useState(false);
    const leaveTimerRef = useRef<number | null>(null);

    const handleEnter = useCallback(() => {
      if (leaveTimerRef.current !== null) {
        window.clearTimeout(leaveTimerRef.current);
        leaveTimerRef.current = null;
      }
      setHovered(true);
    }, []);

    const handleLeave = useCallback(() => {
      if (leaveTimerRef.current !== null) {
        window.clearTimeout(leaveTimerRef.current);
      }
      leaveTimerRef.current = window.setTimeout(() => {
        leaveTimerRef.current = null;
        setHovered(false);
      }, 120);
    }, []);

    useEffect(() => {
      return () => {
        if (leaveTimerRef.current !== null) {
          window.clearTimeout(leaveTimerRef.current);
        }
      };
    }, []);

    const [edgePath, labelX, labelY] = getBezierPath({
      sourceX,
      sourceY,
      sourcePosition,
      targetX,
      targetY,
      targetPosition,
    });
    const ch = data?.channel || 'image';
    const showPill = Boolean(selected || hovered);

    return (
      <>
        <g onMouseEnter={handleEnter} onMouseLeave={handleLeave}>
          <BaseEdge
            id={id}
            path={edgePath}
            className={`otv-semantic-edge-path otv-edge-ch-${ch}`}
            style={{
              ...style,
              strokeWidth: selected || hovered ? 2.6 : (style?.strokeWidth ?? 1.85),
            }}
          />
          <path
            d={edgePath}
            fill="none"
            stroke="transparent"
            strokeWidth={18}
            style={{ pointerEvents: 'stroke', cursor: 'pointer' }}
          />
        </g>
        {showPill && (
          <EdgeLabelRenderer>
            <div
              className={`otv-edge-pill nodrag nopan ${selected ? 'selected' : ''}`}
              onMouseEnter={handleEnter}
              onMouseLeave={handleLeave}
              style={{
                pointerEvents: 'all',
                transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
                opacity: 1,
              }}
            >
              {label && <span>{String(label)}</span>}
              <button
                type="button"
                className="otv-edge-del"
                title="断开此连线"
                onClick={(e) => {
                  e.stopPropagation();
                  actionsRef.current.onDeleteEdge(id);
                }}
              >
                <X size={10} />
              </button>
            </div>
          </EdgeLabelRenderer>
        )}
      </>
    );
  },
  areInteractiveEdgePropsEqual
);
InteractiveEdge.displayName = 'InteractiveEdge';

function NodeIcon({ type, size = 13 }: { type: CanvasNodeType; size?: number }) {
  switch (type) {
    case 'text':
      return <FileText size={size} />;
    case 'script':
      return <BookOpen size={size} />;
    case 'director':
      return <Sparkles size={size} />;
    case 'stage3d':
      return <Box size={size} />;
    case 'asset':
      return <Users size={size} />;
    case 'image':
    case 'shot':
      return <ImageIcon size={size} />;
    case 'video':
      return <Video size={size} />;
    case 'audio':
      return <Volume2 size={size} />;
    case 'editor':
    case 'output':
      return <Maximize2 size={size} />;
    case 'group':
      return <FolderPlus size={size} />;
    case 'note':
      return <StickyNote size={size} />;
    default:
      return <Cpu size={size} />;
  }
}

interface NodePromptDockProps {
  raw: CanvasNode;
  shot?: Shot;
  aspectRatio: string;
}

/** Mounted ONLY for the single currently-selected promptable node so 100+ unselected nodes stay ultra-light */
const NodePromptDock: React.FC<NodePromptDockProps> = React.memo(({ raw, shot, aspectRatio }) => {
  const { actionsRef } = useContext(CanvasActionsContext);
  const { assets, models, nodes: allCanvasNodes, edges: allCanvasEdges } = useContext(CanvasResourcesContext);
  const nd = raw.data || {};
  const isTextLike = raw.type === 'text' || raw.type === 'script' || raw.type === 'director';
  const isVideo = raw.type === 'video';
  const isAudio = raw.type === 'audio';
  const isImage = raw.type === 'image' || raw.type === 'shot' || raw.type === 'asset';

  const [promptDraft, setPromptDraft] = useState(nd.prompt || shot?.visualPrompt || '');
  const [showRefPicker, setShowRefPicker] = useState(false);
  const [refPickerOpenUp, setRefPickerOpenUp] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const refPickerWrapRef = useRef<HTMLDivElement>(null);
  const isPromptFocusedRef = useRef(false);
  const latestDraftRef = useRef(promptDraft);
  const dirtyRef = useRef(false);
  const latestNodeRef = useRef(raw);
  latestNodeRef.current = raw;

  useEffect(() => {
    if (isPromptFocusedRef.current) return;
    const synced = raw.data?.prompt ?? shot?.visualPrompt ?? '';
    setPromptDraft(synced);
    latestDraftRef.current = synced;
    dirtyRef.current = false;
  }, [raw.id, raw.data?.prompt, shot?.visualPrompt]);

  useEffect(() => {
    return () => {
      if (dirtyRef.current) {
        const cur = latestNodeRef.current;
        actionsRef.current.onUpdateNode(cur.id, {
          data: { ...(cur.data || {}), prompt: latestDraftRef.current },
        });
      }
    };
  }, [actionsRef]);

  useEffect(() => {
    if (!showRefPicker) return;
    const onPointerDown = (e: MouseEvent) => {
      if (refPickerWrapRef.current && !refPickerWrapRef.current.contains(e.target as globalThis.Node)) {
        setShowRefPicker(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setShowRefPicker(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('mousedown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [showRefPicker]);

  const effectiveNodeAspectRatio = nd.aspectRatio || aspectRatio || '16:9';
  const aspectChoices = useMemo(
    () =>
      ASPECT_RATIO_OPTIONS.includes(effectiveNodeAspectRatio as (typeof ASPECT_RATIO_OPTIONS)[number])
        ? [...ASPECT_RATIO_OPTIONS]
        : [effectiveNodeAspectRatio, ...ASPECT_RATIO_OPTIONS],
    [effectiveNodeAspectRatio]
  );

  const relevantModels = useMemo(() => {
    if (isTextLike) {
      return models.filter((m) => {
        const ext = m as ModelCapability & { categories?: string[]; isLocalAgent?: boolean };
        if (ext.isLocalAgent === true || String(m.id || '').startsWith('local-agent:')) return true;
        const kind = String(m.kind || '').toLowerCase();
        if (kind === 'llm' || kind === 'text' || kind === 'agent' || kind === 'chat') return true;
        if (Array.isArray(ext.categories) && ext.categories.length > 0) {
          const normalized = ext.categories.map((c) => String(c).toLowerCase());
          if (
            normalized.some((c) =>
              c === 'llm' ||
              c === 'text' ||
              c === 'agent' ||
              c === 'chat' ||
              c === 'reasoning' ||
              c === 'all' ||
              c === 'multimodal'
            )
          ) {
            return true;
          }
        }
        if (
          Array.isArray(m.modes) &&
          m.modes.some((md) => ['chat', 'reasoning', 'llm'].includes(String(md).toLowerCase()))
        ) {
          return true;
        }
        return false;
      });
    }
    const targetKind = isVideo ? 'video' : isImage ? 'image' : isAudio ? 'audio' : null;
    return models.filter((m) => {
      if (!targetKind) return true;
      if (m.kind === targetKind) return true;
      const ext = m as ModelCapability & { categories?: string[] };
      if (!Array.isArray(ext.categories) || ext.categories.length === 0) return false;
      const normalized = ext.categories.map((c) => String(c).toLowerCase());
      if (normalized.includes(targetKind) || normalized.includes('all') || normalized.includes('multimodal')) {
        return true;
      }
      if (targetKind === 'video' && (normalized.includes('lipsync') || normalized.includes('upscale'))) {
        return true;
      }
      if (targetKind === 'image' && normalized.includes('upscale')) {
        return true;
      }
      return false;
    });
  }, [models, isTextLike, isVideo, isImage, isAudio]);

  const { localAgentModels, cloudLlmModels } = useMemo(() => {
    if (!isTextLike) {
      return { localAgentModels: [] as ModelCapability[], cloudLlmModels: [] as ModelCapability[] };
    }
    const local: ModelCapability[] = [];
    const cloud: ModelCapability[] = [];
    for (const m of relevantModels) {
      const ext = m as ModelCapability & { isLocalAgent?: boolean };
      if (ext.isLocalAgent === true || String(m.id || '').startsWith('local-agent:')) {
        local.push(m);
      } else {
        cloud.push(m);
      }
    }
    return { localAgentModels: local, cloudLlmModels: cloud };
  }, [isTextLike, relevantModels]);

  const referencedAssets = useMemo(
    () => parseReferencedAssets(promptDraft, assets),
    [promptDraft, assets]
  );
  const referencedAssetIds = useMemo(
    () => new Set(referencedAssets.map((a) => a.id)),
    [referencedAssets]
  );

  const commitPrompt = (nextVal: string) => {
    setPromptDraft(nextVal);
    latestDraftRef.current = nextVal;
    dirtyRef.current = false;
    const cur = latestNodeRef.current;
    actionsRef.current.onUpdateNode(cur.id, { data: { ...(cur.data || {}), prompt: nextVal } });
  };

  const appendTag = (tag: string) => {
    const next = promptDraft.trim() ? `${promptDraft.trim()}，${tag}` : tag;
    commitPrompt(next);
  };

  const resolvedTextMode = resolveTextNodeMode(raw.type, nd.mode);

  return (
    <div className="otv-prompt-dock nodrag nopan" onMouseDown={(e) => e.stopPropagation()}>
      {!isTextLike && (
        <div className="otv-prompt-presets">
          <AppleSelect
            className="otv-mini-select"
            value=""
            placeholder="风格"
            onChange={(val) => {
              if (val) appendTag(val);
            }}
          >
            {STYLE_PRESETS.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </AppleSelect>

          <AppleSelect
            className="otv-mini-select"
            value=""
            placeholder="配色"
            onChange={(val) => {
              if (val) appendTag(val);
            }}
          >
            {COLOR_PRESETS.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </AppleSelect>

          <AppleSelect
            className="otv-mini-select"
            value=""
            placeholder="构图"
            onChange={(val) => {
              if (val) appendTag(val);
            }}
          >
            {COMP_PRESETS.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </AppleSelect>
        </div>
      )}

      <div className="otv-prompt-tools">
        {!isTextLike && (
          <>
            <button type="button" className="otv-pill-btn" onClick={() => fileRef.current?.click()}>
              <Upload size={11} /> 上传
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/*,video/*,audio/*"
              style={{ display: 'none' }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) {
                  actionsRef.current.onUploadMedia(raw.id, shot?.id, f);
                  e.target.value = '';
                }
              }}
            />
          </>
        )}

        <div ref={refPickerWrapRef} style={{ position: 'relative' }}>
          <button
            type="button"
            className="otv-pill-btn"
            aria-expanded={showRefPicker}
            onClick={() => {
              setShowRefPicker((v) => {
                if (!v && refPickerWrapRef.current) {
                  const r = refPickerWrapRef.current.getBoundingClientRect();
                  const spaceBelow = window.innerHeight - r.bottom;
                  const spaceAbove = r.top;
                  setRefPickerOpenUp(spaceBelow < 220 && spaceAbove > spaceBelow);
                }
                return !v;
              });
            }}
          >
            <AtSign size={11} /> 引用资产
          </button>
          {showRefPicker && (
            <div
              className="otv-ref-dropdown"
              style={
                refPickerOpenUp
                  ? { top: 'auto', bottom: 'calc(100% + 6px)', maxHeight: 220, overflowY: 'auto' }
                  : { maxHeight: 220, overflowY: 'auto' }
              }
            >
              {assets.length === 0 ? (
                <div style={{ padding: '8px 10px', fontSize: 11.5, color: 'var(--ink-tertiary)' }}>
                  暂无项目资产，可在资产库创建
                </div>
              ) : (
                assets.map((a) => {
                  const isRef = referencedAssetIds.has(a.id);
                  return (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => {
                        if (!isRef) {
                          appendTag(`@${a.name}(${a.visualAnchor.slice(0, 26)})`);
                        }
                        setShowRefPicker(false);
                      }}
                    >
                      <strong>
                        @{a.name}
                        {isRef ? ' ✓' : ''}
                      </strong>
                      <span>{a.role}</span>
                    </button>
                  );
                })
              )}
            </div>
          )}
        </div>

        <button
          type="button"
          className="otv-pill-btn"
          onClick={() =>
            appendTag(
              isTextLike
                ? resolvedTextMode === 'img2prompt'
                  ? '提取构图、焦段、光影方向、人物材质与电影级调色氛围'
                  : resolvedTextMode === 'script_breakdown'
                    ? '按 3 秒强钩子 + 4~6 个高张力镜头拆解，标注景别运镜与台词'
                    : '强化电影感镜头语言、光影层次与情绪节奏，保留 @资产设定'
                : isVideo
                  ? 'Slow cinematic dolly-in, natural motivated lighting, crisp 35mm depth of field'
                  : '35mm 电影胶片写实质感，自然冷暖光影，人物眼神克制锐利'
            )
          }
        >
          <Sparkles size={11} /> 预设提示词
        </button>

        {isTextLike && (
          <span
            className="otv-text-dock-hint mono"
            title={
              localAgentModels.length > 0
                ? `已探测到 ${localAgentModels.length} 个本机 Coding Agent，零 Key 直调；也可在「连接中心」接任意自定义 LLM API`
                : '可在「连接中心 → AI 模型 / 模型网关」填入本地 Ollama (http://127.0.0.1:11434/v1) 或 LM Studio (http://127.0.0.1:1234/v1)'
            }
            style={
              localAgentModels.length > 0
                ? { color: 'var(--status-edited)', fontWeight: 600 }
                : undefined
            }
          >
            {localAgentModels.length > 0
              ? '本地 Agent 零 Key 直调 · 可接任意外部模型'
              : '本地 Ollama / LM Studio / BYOA'}
          </span>
        )}
      </div>

      {(() => {
        if (isTextLike || isAudio) return null;
        const incomingRefEdges = (allCanvasEdges || [])
          .filter((e) => e.to === raw.id)
          .map((e) => {
            const src = (allCanvasNodes || []).find((n) => n.id === e.from);
            if (!src || !['image', 'shot', 'asset', 'stage3d', 'video'].includes(src.type)) return null;
            const srcTake =
              src.data?.takeHistory && src.data.takeHistory.length > 0
                ? src.data.takeHistory[Math.min(src.data.activeTakeIndex ?? 0, src.data.takeHistory.length - 1)]
                : null;
            const thumb = srcTake?.previewUrl || src.data?.previewUrl || '';
            const roleLabel =
              e.targetHandle === 'first_frame'
                ? '首帧'
                : e.targetHandle === 'end_frame'
                  ? '尾帧'
                  : '参考图';
            return { edge: e, src, thumb, roleLabel };
          })
          .filter(Boolean) as Array<{ edge: CanvasEdge; src: CanvasNode; thumb: string; roleLabel: string }>;

        if (incomingRefEdges.length === 0 && referencedAssets.length === 0) return null;
        return (
          <div className="otv-ref-slots-bar">
            <span className="otv-ref-slots-label mono">
              绑定输入 ({incomingRefEdges.length + referencedAssets.length})
            </span>
            {incomingRefEdges.map(({ edge, src, thumb, roleLabel }) => (
              <button
                key={edge.id}
                type="button"
                className="otv-ref-slot-chip"
                title={`上游连线「${src.title}」· 点击切换角色（首帧 / 尾帧 / 参考图）`}
                onClick={(ev) => {
                  ev.stopPropagation();
                  actionsRef.current.onCycleEdgeRole(edge.id);
                }}
              >
                {thumb && !isPlayableVideoUrl(thumb) ? (
                  <img src={thumb} alt={src.title} className="otv-mention-chip-thumb" />
                ) : (
                  <span className="otv-mention-chip-fallback">{src.title.slice(0, 1)}</span>
                )}
                <span className="otv-ref-role-tag">{roleLabel}</span>
                <span className="otv-mention-chip-name">{src.title.slice(0, 10)}</span>
              </button>
            ))}
            {referencedAssets.map((a) => (
              <span
                key={a.id}
                className={`otv-mention-chip${a.previewUrl ? '' : ' is-missing-ref'}`}
                title={
                  a.previewUrl
                    ? `${a.name} · 已绑定参考图，生图/生视频时自动注入`
                    : `${a.name} · 暂缺参考图（生图时仅注入文本视觉锚点，建议先在资产库补图）`
                }
              >
                {a.previewUrl ? (
                  <img src={a.previewUrl} alt={a.name} className="otv-mention-chip-thumb" />
                ) : (
                  <span className="otv-mention-chip-fallback">{a.name.slice(0, 1)}</span>
                )}
                <span className="otv-mention-chip-name">@{a.name}</span>
                {!a.previewUrl && <span className="otv-missing-ref-tag">无图</span>}
                <button
                  type="button"
                  className="otv-mention-chip-remove"
                  title={`移除 @${a.name}`}
                  aria-label={`移除 @${a.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    commitPrompt(removeAssetMention(promptDraft, a));
                  }}
                >
                  <X size={10} />
                </button>
              </span>
            ))}
          </div>
        );
      })()}

      {(isTextLike || isAudio) && referencedAssets.length > 0 && (
        <div className="otv-mention-chips-row">
          {referencedAssets.map((a) => (
            <span key={a.id} className="otv-mention-chip" title={`${a.name} · ${a.role}`}>
              {a.previewUrl ? (
                <img src={a.previewUrl} alt={a.name} className="otv-mention-chip-thumb" />
              ) : (
                <span className="otv-mention-chip-fallback">{a.name.slice(0, 1)}</span>
              )}
              <span className="otv-mention-chip-name">@{a.name}</span>
              <button
                type="button"
                className="otv-mention-chip-remove"
                title={`移除 @${a.name}`}
                aria-label={`移除 @${a.name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  commitPrompt(removeAssetMention(promptDraft, a));
                }}
              >
                <X size={10} />
              </button>
            </span>
          ))}
        </div>
      )}

      <textarea
        className="otv-prompt-textarea"
        placeholder={
          isTextLike
            ? raw.type === 'script'
              ? '输入剧本大纲、场次对白或拆镜需求，支持连入上游文本/图片并 @ 引用资产…'
              : raw.type === 'director'
                ? '输入导演规划指令、节奏要求或情绪曲线，点击 @ 引用角色/场景资产…'
                : '输入提示词草稿、文案或反推要求，点击 @ 引用资产，支持连接上游图/文节点…'
            : isAudio
              ? '输入配音台词、旁白文本或 BGM/SFX 风格描述…'
              : '描述你想要生成的画面或运镜，点击上方 @ 引用角色与场景资产…'
        }
        value={promptDraft}
        onFocus={() => {
          isPromptFocusedRef.current = true;
        }}
        onChange={(e) => {
          const v = e.target.value;
          setPromptDraft(v);
          latestDraftRef.current = v;
          dirtyRef.current = true;
        }}
        onBlur={() => {
          isPromptFocusedRef.current = false;
          commitPrompt(promptDraft);
        }}
      />

      <div className="otv-prompt-footer">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {isTextLike ? (
            <AppleSelect
              className="otv-mini-select"
              menuMinWidth={240}
              title="选择本地 Coding Agent ($0 免 Key) 或连接中心配置的 LLM 模型"
              value={nd.model || ''}
              onChange={(val) =>
                actionsRef.current.onUpdateNode(raw.id, {
                  data: { ...(latestNodeRef.current.data || {}), model: val },
                })
              }
            >
              {localAgentModels.length > 0 && (
                <optgroup label="本地 Coding Agent · $0 免 Key">
                  {localAgentModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </optgroup>
              )}
              <optgroup label="默认与自定义 LLM API">
                <option value="">自动（优先本机 AI / 连接中心模型）</option>
                {nd.model &&
                  !localAgentModels.some((m) => m.id === nd.model) &&
                  !cloudLlmModels.some((m) => m.name === nd.model || m.id === nd.model) && (
                    <option value={nd.model}>{nd.model}</option>
                  )}
                {cloudLlmModels.map((m) => {
                  const ext = m as ModelCapability & { isCustom?: boolean; channelName?: string };
                  const optionLabel = ext.isCustom
                    ? `★ ${m.name}${ext.channelName ? ` · ${ext.channelName}` : ''}`
                    : m.name;
                  return (
                    <option key={m.id} value={m.name}>
                      {optionLabel}
                    </option>
                  );
                })}
              </optgroup>
            </AppleSelect>
          ) : (
            <AppleSelect
              className="otv-mini-select"
              value={nd.model || relevantModels[0]?.name || 'Nano Banana 3 / Edit'}
              onChange={(val) =>
                actionsRef.current.onUpdateNode(raw.id, {
                  data: { ...(latestNodeRef.current.data || {}), model: val },
                })
              }
            >
              {nd.model && !relevantModels.some((m) => m.name === nd.model) && (
                <option value={nd.model}>{nd.model}</option>
              )}
              {relevantModels.map((m) => {
                const ext = m as ModelCapability & { isCustom?: boolean; channelName?: string };
                const optionLabel = ext.isCustom
                  ? `★ ${m.name}${ext.channelName ? ` · ${ext.channelName}` : ''}`
                  : m.name;
                return (
                  <option key={m.id} value={m.name}>
                    {optionLabel}
                  </option>
                );
              })}
            </AppleSelect>
          )}

          {isTextLike ? (
            <AppleSelect
              className="otv-mini-select"
              value={resolvedTextMode}
              onChange={(val) => {
                const nextMode = val as TextNodeMode;
                const matchedModelLabel =
                  relevantModels.find((m) => m.id === nd.model || m.name === nd.model)?.name || nd.model;
                actionsRef.current.onUpdateNode(raw.id, {
                  subtitle: `${TEXT_MODE_BADGES[nextMode]} · ${matchedModelLabel || '默认 AI 搭子'}`,
                  data: { ...(latestNodeRef.current.data || {}), mode: nextMode },
                });
              }}
            >
              <option value="llm_polish">LLM 润色扩写</option>
              <option value="img2prompt">图片反推提示词</option>
              <option value="script_breakdown">剧本拆解分镜</option>
              <option value="director_plan">AI 导演规划</option>
              <option value="passthrough">纯文本直通</option>
            </AppleSelect>
          ) : (
            <AppleSelect
              className="otv-mini-select"
              placeholder="生成模式…"
              value={(() => {
                const validModes = isVideo
                  ? ['image-to-video', 'first-last-frame', 'reference-to-video', 'lipsync', 'extend', 'upscale']
                  : isAudio
                    ? ['voiceover', 'bgm', 'sfx']
                    : ['text-to-image', 'multi_ref_i2i', 'character_turnaround', 'upscale'];
                return nd.mode && validModes.includes(nd.mode) ? nd.mode : validModes[0];
              })()}
              onChange={(val) =>
                actionsRef.current.onUpdateNode(raw.id, {
                  subtitle: `${val} · ${nd.model || ''}`,
                  data: { ...(latestNodeRef.current.data || {}), mode: val },
                })
              }
            >
              {isVideo ? (
                <>
                  <option value="image-to-video">图生视频</option>
                  <option value="first-last-frame">首尾帧</option>
                  <option value="reference-to-video">多图参考</option>
                  <option value="lipsync">口型同步</option>
                  <option value="extend">视频延长</option>
                  <option value="upscale">高清超分</option>
                </>
              ) : isAudio ? (
                <>
                  <option value="voiceover">角色对白</option>
                  <option value="bgm">配乐 BGM</option>
                  <option value="sfx">环境 SFX</option>
                </>
              ) : (
                <>
                  <option value="text-to-image">文生图</option>
                  <option value="multi_ref_i2i">图生图参考</option>
                  <option value="character_turnaround">角色三视图</option>
                  <option value="upscale">高清放大</option>
                </>
              )}
            </AppleSelect>
          )}

          {!isAudio && !isTextLike && (
            <AppleSelect
              className="otv-mini-select otv-aspect-select mono"
              title="节点独立画幅比例"
              aria-label="节点独立画幅比例"
              value={effectiveNodeAspectRatio}
              onChange={(val) =>
                actionsRef.current.onUpdateNode(raw.id, {
                  data: { ...(latestNodeRef.current.data || {}), aspectRatio: val },
                })
              }
            >
              {aspectChoices.map((ratio) => (
                <option key={ratio} value={ratio}>
                  {ratio}
                </option>
              ))}
            </AppleSelect>
          )}

          <span className="mono" style={{ fontSize: 11, color: 'var(--ink-tertiary)' }}>
            {promptDraft.length}字
          </span>
        </div>

        <button
          type="button"
          className="btn btn-primary btn-sm"
          style={{ borderRadius: 99, padding: '0 14px', height: 30, fontWeight: 700 }}
          onClick={() => {
            commitPrompt(promptDraft);
            actionsRef.current.onRunNode(raw.id);
          }}
        >
          <Zap size={12} />
          {isTextLike ? 'AI 生成' : '生成'}
        </button>
      </div>
    </div>
  );
});
NodePromptDock.displayName = 'NodePromptDock';

/**
 * Ported directly from OpenTV NodeFrame.tsx:
 * - Invisible 56px magnetic hover zones on BOTH left and right sides
 * - Actual 26×26 circular `+` <Handle> elements on BOTH left (target) and right (source)
 *   that physically glide to attract/snap to the mouse cursor via --otv-mag-x / --otv-mag-y
 * - Press & drag on EITHER left or right `+` pulls out a live FlowingConnectionLine
 * - Click (<= 5px drag) on EITHER left or right `+` opens QuickConnectMenu in that direction
 * - Hovering a compatible node during wire drag triggers OpenTV's 3D tilt + spinning glow border
 *   and releasing anywhere on the card auto-connects!
 */
const OpenCanvasNode: React.FC<NodeProps<Node<FlowNodePayload>>> = React.memo(
  ({ id, data, selected, dragging }) => {
    const {
      raw,
      shot,
      asset,
      aspectRatio,
      isAgentActive = false,
    } = data;

    const { onPortQuickAdd, actionsRef } = useContext(CanvasActionsContext);
    const { activeConnect, pendingConnect, isMultiSelected } = useContext(CanvasInteractionContext);
    const updateNodeInternals = useUpdateNodeInternals();

  const nd = (raw.data || {}) as ExtendedCanvasNodeData;
  const [hovered, setHovered] = useState(false);
  const [promptDraft, setPromptDraft] = useState(nd.prompt || shot?.visualPrompt || '');
  const [titleDraft, setTitleDraft] = useState(raw.title);
  const [editingTitle, setEditingTitle] = useState(false);
  const [isTextEditing, setIsTextEditing] = useState(false);
  const [copiedField, setCopiedField] = useState<'none' | 'head' | 'output'>('none');
  const [dragOver, setDragOver] = useState(false);

  const audioFileRef = useRef<HTMLInputElement>(null);
  const inlineTextareaRef = useRef<HTMLTextAreaElement>(null);
  const copyTimerRef = useRef<number | null>(null);
  const isPromptFocusedRef = useRef(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const leftZoneRef = useRef<HTMLDivElement>(null);
  const rightZoneRef = useRef<HTMLDivElement>(null);
  const leftHandleRef = useRef<HTMLDivElement>(null);
  const rightHandleRef = useRef<HTMLDivElement>(null);
  const handleDownRef = useRef<{ x: number; y: number; dragged: boolean; side: 'left' | 'right' } | null>(null);
  const cleanupDragListenersRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (isPromptFocusedRef.current) return;
    setPromptDraft(raw.data?.prompt ?? shot?.visualPrompt ?? '');
  }, [raw.data?.prompt, shot?.visualPrompt]);

  useEffect(() => {
    if (editingTitle) return;
    setTitleDraft(raw.title);
  }, [raw.title, editingTitle]);

  useEffect(() => {
    isPromptFocusedRef.current = false;
    setIsTextEditing(false);
  }, [id]);

  useEffect(() => {
    if (!isTextEditing) return;
    const el = inlineTextareaRef.current;
    if (el) {
      el.focus();
      const len = el.value.length;
      el.setSelectionRange(len, len);
    }
  }, [isTextEditing]);

  useEffect(() => {
    return () => {
      cleanupDragListenersRef.current?.();
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useLayoutEffect(() => {
    updateNodeInternals(id);
  }, [id, raw.type, updateNodeInternals]);

  const channel = getNodeChannel(raw.type);
  const takes = (nd.takeHistory || []) as TextNodeTake[];
  const activeIdx = Math.min(nd.activeTakeIndex ?? 0, Math.max(0, takes.length - 1));
  const activeTake = takes[activeIdx];
  const previewUrl =
    activeTake?.previewUrl || nd.previewUrl || shot?.previewUrl || asset?.previewUrl || null;
  const isLocked = (shot?.ownership || raw.ownership) === 'locked';
  const isRunning = raw.status === 'running';
  const isTextLike = raw.type === 'text' || raw.type === 'script' || raw.type === 'director';
  const isVideo = raw.type === 'video';
  const isAudio = raw.type === 'audio';
  const isImage = raw.type === 'image' || raw.type === 'shot' || raw.type === 'asset';
  const isMediaPromptable = isImage || isVideo || isAudio || isTextLike || raw.type === 'custom_task';
  const hasPlayableAudio = isAudio && isPlayableAudioUrl(previewUrl);
  const shouldRenderVideoTag =
    Boolean(previewUrl) && (shot?.mediaType === 'video' || (isVideo && isPlayableVideoUrl(previewUrl)));
  const showSingleToolbar = Boolean(!dragging && selected && !isMultiSelected && !activeConnect);
  const showPromptDock = Boolean(showSingleToolbar && isMediaPromptable);

  const textMode = resolveTextNodeMode(raw.type, nd.mode);
  const textModeBadge = TEXT_MODE_BADGES[textMode];
  const outputText = String(activeTake?.outputText || nd.outputText || '').trim();
  const scriptShots = Array.isArray(nd.scriptShots) ? nd.scriptShots : [];
  const showTextStarter = isTextLike && !promptDraft.trim() && !outputText && !isTextEditing;
  const showTextOutputBox =
    isTextLike && ((Boolean(outputText) && outputText !== promptDraft.trim()) || scriptShots.length > 0);
  const textStarterItems = raw.type === 'text' ? TEXT_NODE_STARTERS : SCRIPT_NODE_STARTERS;

  const copyTextValue = (val: string, field: 'head' | 'output') => {
    if (!val) return;
    try {
      void navigator.clipboard?.writeText(val);
    } catch {
      // ignore clipboard restrictions
    }
    setCopiedField(field);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedField('none');
      copyTimerRef.current = null;
    }, 1500);
  };

  const applyTextStarter = (item: TextStarterItem) => {
    if (item.kind === 'edit') {
      setIsTextEditing(true);
      return;
    }
    const nextMode: TextNodeMode =
      item.mode === 'director_plan' && raw.type === 'script'
        ? 'script_breakdown'
        : item.mode || getDefaultTextNodeMode(raw.type);
    const nextPrompt = item.prompt || '';
    setPromptDraft(nextPrompt);
    actionsRef.current.onUpdateNode(raw.id, {
      subtitle: `${TEXT_MODE_BADGES[nextMode]} · ${nd.model || '默认 AI 搭子'}`,
      data: { ...nd, mode: nextMode, prompt: nextPrompt },
    });
    if (nextMode !== 'img2prompt') {
      setIsTextEditing(true);
    }
  };

  // Port compatibility & whole-node magnetic drop target feedback (exact OpenTV logic)
  const getPortCompatClass = (direction: 'target' | 'source'): 'compatible' | 'incompatible' | '' => {
    if (!activeConnect) return '';
    if (activeConnect.nodeId === id) return '';
    if (activeConnect.handleType === direction) return 'incompatible';
    return 'compatible';
  };

  const isPortPending = (direction: ConnectDirection) =>
    Boolean(pendingConnect && pendingConnect.nodeId === id && pendingConnect.direction === direction);

  const isConnectDropTarget = Boolean(activeConnect && activeConnect.nodeId !== id);
  const isConnectTargetHovered = isConnectDropTarget && hovered;
  const connectTargetSide = isConnectTargetHovered
    ? activeConnect?.handleType === 'source'
      ? 'left'
      : 'right'
    : undefined;

  // Exact OpenTV magnetic cursor attraction math for BOTH left & right `+` handles!
  const updateMagneticHandle = (side: 'left' | 'right', clientX: number, clientY: number) => {
    if (handleDownRef.current || activeConnect) return;
    const cardEl = cardRef.current;
    const handleEl = side === 'left' ? leftHandleRef.current : rightHandleRef.current;
    if (!cardEl || !handleEl) return;

    const rect = cardEl.getBoundingClientRect();
    const nodeW = cardEl.offsetWidth;
    const nodeH = cardEl.offsetHeight;
    if (!nodeW || !nodeH || !rect.width || !rect.height) return;

    const zoom = rect.height / nodeH;
    const localX = (clientX - rect.left) / zoom;
    const localY = (clientY - rect.top) / zoom;

    const restX = side === 'left' ? -13 : nodeW + 13;
    const targetX =
      side === 'left'
        ? Math.min(-10, Math.max(-52, localX))
        : Math.max(nodeW + 10, Math.min(nodeW + 52, localX));
    const minY = Math.min(16, nodeH / 2);
    const maxY = Math.max(minY, nodeH - 16);
    const targetY = Math.min(maxY, Math.max(minY, localY));

    const dx = targetX - restX;
    const dy = targetY - nodeH / 2;
    handleEl.style.setProperty('--otv-mag-x', `${dx.toFixed(1)}px`);
    handleEl.style.setProperty('--otv-mag-y', `${dy.toFixed(1)}px`);
    handleEl.dataset.magnetic = 'true';
  };

  const resetMagneticHandle = (side: 'left' | 'right') => {
    const handleEl = side === 'left' ? leftHandleRef.current : rightHandleRef.current;
    if (!handleEl) return;
    delete handleEl.dataset.magnetic;
    handleEl.style.setProperty('--otv-mag-x', '0px');
    handleEl.style.setProperty('--otv-mag-y', '0px');
  };

  const handleMagneticLeave = (side: 'left' | 'right', relatedTarget: EventTarget | null) => {
    if (handleDownRef.current?.side === side) return;
    const zoneEl = side === 'left' ? leftZoneRef.current : rightZoneRef.current;
    const handleEl = side === 'left' ? leftHandleRef.current : rightHandleRef.current;
    const related = relatedTarget as globalThis.Node | null;
    if (related && (zoneEl?.contains(related) || handleEl?.contains(related))) return;
    resetMagneticHandle(side);
  };

  const handlePortMouseDown = (e: React.MouseEvent, side: 'left' | 'right') => {
    if (e.button !== 0) return;
    cleanupDragListenersRef.current?.();
    const startX = e.clientX;
    const startY = e.clientY;
    handleDownRef.current = { x: startX, y: startY, dragged: false, side };
    const onMove = (ev: MouseEvent) => {
      if (handleDownRef.current && Math.hypot(ev.clientX - startX, ev.clientY - startY) > 5) {
        handleDownRef.current.dragged = true;
      }
    };
    const cleanup = () => {
      window.removeEventListener('mousemove', onMove, true);
      window.removeEventListener('mouseup', cleanup, true);
      window.removeEventListener('blur', cleanup);
      if (cleanupDragListenersRef.current === cleanup) {
        cleanupDragListenersRef.current = null;
      }
      resetMagneticHandle(side);
    };
    cleanupDragListenersRef.current = cleanup;
    window.addEventListener('mousemove', onMove, true);
    window.addEventListener('mouseup', cleanup, true);
    window.addEventListener('blur', cleanup);
  };

  const handlePortClick = (e: React.MouseEvent, direction: ConnectDirection) => {
    e.stopPropagation();
    const down = handleDownRef.current;
    handleDownRef.current = null;
    if (down && (down.dragged || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5)) {
      return;
    }
    onPortQuickAdd({
      nodeId: id,
      nodeType: raw.type,
      nodeLabel: raw.title,
      direction,
      clientX: e.clientX,
      clientY: e.clientY,
    });
  };

  const commitPrompt = (nextVal: string) => {
    setPromptDraft(nextVal);
    actionsRef.current.onUpdateNode(raw.id, { data: { ...nd, prompt: nextVal } });
  };

  if (raw.type === 'group') {
    const tint = raw.color || '#3b82f6';
    const gw = Math.max(320, Number(raw.width) || 680);
    const gh = Math.max(220, Number(raw.height) || 400);
    return (
      <div
        className={`otv-group-node${selected ? ' is-selected' : ''}`}
        style={{
          width: gw,
          height: gh,
          borderColor: selected ? tint : `${tint}66`,
          background: `${tint}12`,
        }}
      >
        <div className="otv-group-header" style={{ borderBottomColor: `${tint}33` }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, flex: 1 }}>
            <span className="otv-group-dot" style={{ background: tint }} />
            {editingTitle ? (
              <input
                className="otv-title-input nodrag"
                autoFocus
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={() => {
                  setEditingTitle(false);
                  if (titleDraft.trim() && titleDraft !== raw.title) {
                    actionsRef.current.onUpdateNode(raw.id, { title: titleDraft.trim() });
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                }}
              />
            ) : (
              <span
                className="otv-group-title"
                title="拖动分组框可整体移动组内所有节点 · 双击改组名"
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  setEditingTitle(true);
                }}
              >
                {raw.title}
              </span>
            )}
          </div>
          <div className="otv-group-actions nodrag" onMouseDown={(e) => e.stopPropagation()}>
            <div className="otv-group-swatches">
              {GROUP_COLOR_SWATCHES.map((sw) => (
                <button
                  key={sw.id}
                  type="button"
                  title={`分组色：${sw.label}`}
                  className={`otv-group-swatch${tint === sw.hex ? ' active' : ''}`}
                  style={{ background: sw.hex }}
                  onClick={() => actionsRef.current.onUpdateNode(raw.id, { color: sw.hex })}
                />
              ))}
            </div>
            <button
              type="button"
              className="otv-group-btn"
              title="按拓扑顺序运行该分组内所有可执行节点"
              onClick={() => actionsRef.current.onRunGroup(raw.id)}
            >
              <Play size={11} />
              <span>运行整组</span>
            </button>
            <button
              type="button"
              className="otv-group-btn"
              title="解组（保留组内所有节点）"
              onClick={() => actionsRef.current.onUngroup(raw.id)}
            >
              <Ungroup size={11} />
              <span>解组</span>
            </button>
            <button
              type="button"
              className="otv-group-btn danger"
              title="删除分组框（保留组内节点）"
              onClick={() => actionsRef.current.onUngroup(raw.id)}
            >
              <Trash2 size={11} />
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (raw.type === 'note') {
    const tint = raw.color || '#f59e0b';
    return (
      <div
        className={`otv-note-node${selected ? ' is-selected' : ''}`}
        style={{
          borderColor: selected ? tint : `${tint}66`,
          background: `${tint}18`,
        }}
      >
        <div className="otv-note-header">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontWeight: 650, fontSize: 12 }}>
            <StickyNote size={12} color={tint} />
            {raw.title || '导演便签'}
          </span>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }} className="nodrag">
            {GROUP_COLOR_SWATCHES.slice(0, 4).map((sw) => (
              <button
                key={sw.id}
                type="button"
                className={`otv-group-swatch${tint === sw.hex ? ' active' : ''}`}
                style={{ background: sw.hex }}
                onClick={() => actionsRef.current.onUpdateNode(raw.id, { color: sw.hex })}
              />
            ))}
            <button
              type="button"
              className="otv-group-btn danger"
              title="删除便签"
              onClick={() => actionsRef.current.onDeleteNode(raw.id)}
            >
              <Trash2 size={11} />
            </button>
          </div>
        </div>
        <textarea
          className="otv-note-textarea nodrag nowheel"
          placeholder="写下镜头备注、节奏想法或返修意见…"
          value={promptDraft}
          onChange={(e) => setPromptDraft(e.target.value)}
          onBlur={() => {
            if (promptDraft !== (raw.data?.prompt || '')) {
              actionsRef.current.onUpdateNode(raw.id, {
                data: { ...nd, prompt: promptDraft },
              });
            }
          }}
        />
      </div>
    );
  }

  return (
    <div
      className={`otv-node otv-node-wrapper ${selected ? 'selected' : ''} ${isRunning ? 'running' : ''} ${
        isAgentActive ? 'agent-active' : ''
      }`}
      data-agent-active={isAgentActive ? 'true' : undefined}
      data-connect-target={isConnectTargetHovered ? 'true' : undefined}
      data-connect-side={connectTargetSide}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {/* Top Floating Quick Action Bar */}
      <NodeToolbar
        isVisible={showSingleToolbar}
        position={Position.Top}
        offset={10}
      >
        <div className="otv-float-bar nodrag">
          <button type="button" title="运行生成" onClick={() => actionsRef.current.onRunNode(raw.id)}>
            <Play size={13} />
          </button>
          <button
            type="button"
            title="从此节点向后运行整条下游分支 (DAG)"
            onClick={() => actionsRef.current.onRunDownstream(raw.id)}
          >
            <FastForward size={13} />
          </button>
          {isVideo && previewUrl && (
            <button
              type="button"
              title="视频抽尾帧 → 生成下游参考图节点"
              onClick={() => actionsRef.current.onExtractVideoFrame(raw.id, 'last')}
            >
              <Scissors size={13} />
            </button>
          )}
          <button type="button" title="派生 A/B 双模型对比分支" onClick={() => actionsRef.current.onSpawnAb(raw.id)}>
            <GitFork size={13} />
          </button>
          <button type="button" title="复制节点 (Ctrl+D)" onClick={() => actionsRef.current.onDuplicateNode(raw)}>
            <Copy size={13} />
          </button>
          <button
            type="button"
            title={isLocked ? '已锁定（防覆写，点击解锁）' : '锁定定稿'}
            className={isLocked ? 'is-locked' : ''}
            onClick={() => actionsRef.current.onToggleLock(raw, shot)}
          >
            {isLocked ? <Lock size={13} /> : <Unlock size={13} />}
          </button>
          <button
            type="button"
            title="删除节点 (Del)"
            className="danger"
            onClick={() => actionsRef.current.onDeleteNode(raw.id)}
          >
            <Trash2 size={13} />
          </button>
        </div>
      </NodeToolbar>

      {/* Node Title Above Frame */}
      <div className="otv-node-label-row">
        <span className="otv-node-label-icon">
          <NodeIcon type={raw.type} size={13} />
        </span>
        {editingTitle ? (
          <input
            className="otv-title-input nodrag"
            autoFocus
            value={titleDraft}
            onChange={(e) => setTitleDraft(e.target.value)}
            onBlur={() => {
              setEditingTitle(false);
              if (titleDraft.trim() && titleDraft !== raw.title) {
                actionsRef.current.onUpdateNode(raw.id, { title: titleDraft.trim() });
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            }}
          />
        ) : (
          <span
            className="otv-node-title-text"
            title="按住拖动移动节点 · 双击改名"
            onDoubleClick={(e) => {
              e.stopPropagation();
              setEditingTitle(true);
            }}
          >
            {raw.title}
          </span>
        )}
        {isLocked && <Lock size={11} color="#f59e0b" />}
        {isAgentActive && (
          <span className="otv-agent-active-badge mono" title="AI Agent 正在协作编辑或运行此节点">
            <span className="otv-agent-active-dot" />
            Agent 协作中
          </span>
        )}
        {isRunning && <span className="island-badge mono">运行中</span>}
      </div>

      {/* Main Draggable Card with Dual-Sided OpenTV Magnetic `+` Handles */}
      <div
        ref={cardRef}
        className={`otv-node-card otv-node-surface ${selected ? 'selected' : ''} ${
          isRunning ? 'is-running' : ''
        } ${dragOver ? 'drag-over' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setDragOver(false);
          const f = e.dataTransfer.files?.[0];
          if (f) actionsRef.current.onUploadMedia(raw.id, shot?.id, f);
        }}
      >
        {/* LEFT Magnetic Zone (56px) + Draggable/Clickable `+` Target Handle */}
        <div
          ref={leftZoneRef}
          className="otv-handle-zone otv-handle-zone-left nodrag"
          aria-hidden="true"
          onMouseMove={(e) => updateMagneticHandle('left', e.clientX, e.clientY)}
          onMouseDown={(e) => updateMagneticHandle('left', e.clientX, e.clientY)}
          onMouseLeave={(e) => handleMagneticLeave('left', e.relatedTarget)}
        />
        <Handle
          ref={leftHandleRef}
          type="target"
          position={Position.Left}
          id="in"
          isConnectable
          isConnectableStart
          isConnectableEnd
          style={{ top: '50%' }}
          className={`otv-handle otv-handle-left otv-handle-port otv-port-ch-${channel} ${getPortCompatClass(
            'target'
          )} ${isPortPending('upstream') ? 'otv-handle-pending' : ''}`}
          title="连接上游参考（按住拖线连接，或点击添加上游节点）"
          onMouseMove={(e) => updateMagneticHandle('left', e.clientX, e.clientY)}
          onMouseLeave={(e) => handleMagneticLeave('left', e.relatedTarget)}
          onMouseDown={(e) => handlePortMouseDown(e, 'left')}
          onClick={(e) => handlePortClick(e, 'upstream')}
        >
          +
          <span className="otv-handle-tooltip">输入参考</span>
        </Handle>

        {/* RIGHT Magnetic Zone (56px) + Draggable/Clickable `+` Source Handle */}
        <div
          ref={rightZoneRef}
          className="otv-handle-zone otv-handle-zone-right nodrag"
          aria-hidden="true"
          onMouseMove={(e) => updateMagneticHandle('right', e.clientX, e.clientY)}
          onMouseDown={(e) => updateMagneticHandle('right', e.clientX, e.clientY)}
          onMouseLeave={(e) => handleMagneticLeave('right', e.relatedTarget)}
        />
        <Handle
          ref={rightHandleRef}
          type="source"
          position={Position.Right}
          id="out"
          isConnectable
          isConnectableStart
          isConnectableEnd
          style={{ top: '50%' }}
          className={`otv-handle otv-handle-right otv-handle-port otv-port-ch-${channel} ${getPortCompatClass(
            'source'
          )} ${isPortPending('downstream') ? 'otv-handle-pending' : ''}`}
          title="引用此节点输出（按住拖线连接，或点击添加下游节点）"
          onMouseMove={(e) => updateMagneticHandle('right', e.clientX, e.clientY)}
          onMouseLeave={(e) => handleMagneticLeave('right', e.relatedTarget)}
          onMouseDown={(e) => handlePortMouseDown(e, 'right')}
          onClick={(e) => handlePortClick(e, 'downstream')}
        >
          +
          <span className="otv-handle-tooltip">{getOutputTooltip(raw.type)}</span>
        </Handle>

        {isTextLike ? (
          <div className="otv-text-card">
            {/* Draggable Top Bar (only action buttons carry nodrag) */}
            <div className="otv-text-card-head" title="按住顶栏或正文区域自由拖拽节点">
              <div className="otv-text-head-meta">
                <span className="otv-text-head-icon">
                  <NodeIcon type={raw.type} size={12} />
                </span>
                <span className="otv-text-mode-badge">{textModeBadge}</span>
              </div>
              <div className="otv-text-head-actions nodrag" onMouseDown={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  className={`otv-text-head-btn ${isTextEditing ? 'active' : ''}`}
                  title={isTextEditing ? '完成编辑并返回拖拽模式' : '编辑正文'}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (isTextEditing) {
                      isPromptFocusedRef.current = false;
                      commitPrompt(promptDraft);
                      setIsTextEditing(false);
                    } else {
                      setIsTextEditing(true);
                    }
                  }}
                >
                  <Pencil size={10} />
                  <span>{isTextEditing ? '完成' : '编辑'}</span>
                </button>
                {(outputText || promptDraft.trim()) && (
                  <button
                    type="button"
                    className="otv-text-head-btn"
                    title={outputText ? '复制 AI 输出结果' : '复制当前内容'}
                    onClick={(e) => {
                      e.stopPropagation();
                      copyTextValue(outputText || promptDraft.trim(), 'head');
                    }}
                  >
                    {copiedField === 'head' ? <Check size={10} /> : <Copy size={10} />}
                    <span>{copiedField === 'head' ? '已复制' : '复制结果'}</span>
                  </button>
                )}
                <button
                  type="button"
                  className="otv-text-head-btn is-primary"
                  title="调用本地 AI / BYOA 模型执行"
                  disabled={isRunning}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (isTextEditing) {
                      isPromptFocusedRef.current = false;
                      setIsTextEditing(false);
                    }
                    commitPrompt(promptDraft);
                    actionsRef.current.onRunNode(raw.id);
                  }}
                >
                  <Wand2 size={10} />
                  <span>{isRunning ? '生成中' : 'AI 生成'}</span>
                </button>
              </div>
            </div>

            {showTextStarter ? (
              <div
                className="otv-empty-stage otv-text-empty-stage"
                title="按住拖动节点 · 双击进入编辑"
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  setIsTextEditing(true);
                }}
              >
                <div className="otv-text-empty-hint">
                  <NodeIcon type={raw.type} size={18} />
                  <span>{raw.type === 'text' ? '双击编写或选择下方起点' : '双击编写剧本或一键拆镜'}</span>
                </div>
                <div
                  className="otv-try-list otv-text-starter-list nodrag"
                  onMouseDown={(e) => e.stopPropagation()}
                >
                  {textStarterItems.map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        applyTextStarter(item);
                      }}
                    >
                      {renderStarterIcon(item.iconKey)}
                      <span>{item.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="otv-text-body-wrap">
                {isTextEditing ? (
                  <div
                    className="otv-text-editor-box nodrag nopan"
                    onMouseDown={(e) => e.stopPropagation()}
                  >
                    <textarea
                      ref={inlineTextareaRef}
                      className="otv-inline-textarea nodrag nowheel"
                      autoFocus
                      placeholder={
                        raw.type === 'text'
                          ? '输入提示词、旁白文案或 AI 指令（Esc 退出编辑，Ctrl+Enter 执行）…'
                          : '输入剧本场次、故事大纲或分镜要求（Esc 退出编辑，Ctrl+Enter 执行）…'
                      }
                      value={promptDraft}
                      onFocus={() => {
                        isPromptFocusedRef.current = true;
                      }}
                      onChange={(e) => setPromptDraft(e.target.value)}
                      onBlur={() => {
                        isPromptFocusedRef.current = false;
                        commitPrompt(promptDraft);
                        setIsTextEditing(false);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          e.preventDefault();
                          e.stopPropagation();
                          isPromptFocusedRef.current = false;
                          commitPrompt(promptDraft);
                          setIsTextEditing(false);
                        } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                          e.preventDefault();
                          e.stopPropagation();
                          isPromptFocusedRef.current = false;
                          commitPrompt(promptDraft);
                          setIsTextEditing(false);
                          actionsRef.current.onRunNode(raw.id);
                        }
                      }}
                    />
                  </div>
                ) : (
                  <div
                    className="otv-text-preview-body"
                    title="按住拖动移动节点 · 双击进入正文编辑"
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      setIsTextEditing(true);
                    }}
                  >
                    {promptDraft.trim() ? (
                      <p className="otv-text-preview-content">{promptDraft}</p>
                    ) : (
                      <p className="otv-text-preview-placeholder">双击编辑提示词或剧本正文…</p>
                    )}
                  </div>
                )}

                {showTextOutputBox && (
                  <div className="otv-text-output-box">
                    <div className="otv-text-output-head">
                      <span className="otv-text-output-title">
                        <Sparkles size={11} />
                        AI 输出结果
                      </span>
                      <div
                        className="otv-text-output-actions nodrag"
                        onMouseDown={(e) => e.stopPropagation()}
                      >
                        {outputText && (
                          <button
                            type="button"
                            className="otv-text-mini-btn"
                            title="将 AI 输出结果采用为节点提示词"
                            onClick={(e) => {
                              e.stopPropagation();
                              commitPrompt(outputText);
                            }}
                          >
                            采用为提示词
                          </button>
                        )}
                        {outputText && (
                          <button
                            type="button"
                            className="otv-text-mini-btn"
                            title="复制 AI 输出结果"
                            onClick={(e) => {
                              e.stopPropagation();
                              copyTextValue(outputText, 'output');
                            }}
                          >
                            {copiedField === 'output' ? '已复制' : '复制'}
                          </button>
                        )}
                      </div>
                    </div>

                    {outputText && <div className="otv-text-output-body">{outputText}</div>}

                    {scriptShots.length > 0 && (
                      <div className="otv-script-shot-chips">
                        {scriptShots.map((s, idx) => (
                          <span
                            key={s.id || idx}
                            className="otv-script-shot-chip mono"
                            title={[
                              s.scene ? `场景：${s.scene}` : '',
                              s.camera ? `运镜：${s.camera}` : '',
                              s.visualPrompt ? `画面：${s.visualPrompt}` : '',
                              s.dialogue ? `台词：${s.dialogue}` : '',
                            ]
                              .filter(Boolean)
                              .join('\n')}
                          >
                            #{s.index ?? idx + 1} {s.title}
                            {s.durationSec ? ` ${s.durationSec}s` : ''}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        ) : raw.type === 'stage3d' ? (
          <div className="otv-media-box">
            {previewUrl ? (
              <img src={previewUrl} alt={raw.title} draggable={false} />
            ) : (
              <div className="otv-empty-stage">
                <Box size={28} opacity={0.45} />
                <span>3D 白模导演台</span>
              </div>
            )}
            <div className="otv-media-overlay-bottom nodrag">
              <button type="button" className="btn btn-sm btn-primary" onClick={() => actionsRef.current.onOpen3d()}>
                <Box size={12} />
                打开 3D 舞台转机位截帧
              </button>
            </div>
          </div>
        ) : isAudio ? (
          <div className="otv-audio-box" style={{ position: 'relative' }}>
            <div
              className={`audio-wave-deco ${hasPlayableAudio ? 'otv-audio-wave-ready' : ''}`}
              style={{ height: hasPlayableAudio ? 46 : 64, margin: 0 }}
            >
              {[28, 54, 78, 42, 92, 66, 34, 82, 50, 44, 86, 62, 30, 74, 48, 36, 68, 40].map((h, i) => (
                <span key={i} style={{ height: `${h}%` }} />
              ))}
            </div>

            {hasPlayableAudio && (
              <audio
                controls
                src={previewUrl!}
                preload="metadata"
                className="nodrag otv-audio-player"
                style={{ width: '100%', height: 34, marginTop: 10 }}
                onMouseDown={(e) => e.stopPropagation()}
              />
            )}

            <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginTop: 8, lineHeight: 1.45 }}>
              {nd.prompt || raw.subtitle}
            </div>

            <div className="otv-audio-actions nodrag" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginTop: 10 }}>
              <button
                type="button"
                className="btn btn-sm otv-audio-upload-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  audioFileRef.current?.click();
                }}
              >
                <Upload size={11} />
                {hasPlayableAudio ? '替换本地音频' : '上传本地音频'}
              </button>
              <span className="mono" style={{ fontSize: 10.5, color: 'var(--ink-tertiary)' }}>
                {nd.mode || 'audio'}
              </span>
              <input
                ref={audioFileRef}
                type="file"
                accept="audio/*,.mp3,.wav,.m4a,.ogg,.flac,.aac"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) {
                    actionsRef.current.onUploadMedia(raw.id, shot?.id, f);
                    e.target.value = '';
                  }
                }}
              />
            </div>

            {dragOver && (
              <div className="shot-drop-hint" style={{ borderRadius: 17 }}>
                <Upload size={18} />
                <span>松手上传音频至该节点</span>
              </div>
            )}
          </div>
        ) : raw.type === 'editor' || raw.type === 'output' ? (
          <div className="otv-empty-stage" style={{ height: 175 }}>
            <Film size={28} color="var(--accent)" />
            <div style={{ fontWeight: 600, fontSize: 13 }}>{raw.subtitle}</div>
            <button
              type="button"
              className="btn btn-sm btn-primary nodrag"
              onClick={() => actionsRef.current.onOpenTheatre()}
            >
              <Play size={12} />
              打开全屏剧场试映与导出
            </button>
          </div>
        ) : (
          <div className="otv-media-box">
            {previewUrl ? (
              shouldRenderVideoTag ? (
                <video src={previewUrl} muted loop autoPlay playsInline />
              ) : (
                <img src={previewUrl} alt={raw.title} draggable={false} />
              )
            ) : (
              <div className="otv-empty-stage">
                <ImageIcon size={30} opacity={0.35} />
                <div className="otv-try-list nodrag">
                  <span style={{ fontSize: 11, color: 'var(--ink-tertiary)' }}>尝试：</span>
                  <button
                    type="button"
                    onClick={() => actionsRef.current.onUpdateNode(raw.id, { data: { ...nd, mode: 'multi_ref_i2i' } })}
                  >
                    <ImageIcon size={11} /> 图生图 / 锁脸参考
                  </button>
                  <button
                    type="button"
                    onClick={() => actionsRef.current.onUpdateNode(raw.id, { data: { ...nd, mode: 'upscale' } })}
                  >
                    <Sparkles size={11} /> 图片高清放大
                  </button>
                </div>
              </div>
            )}

            {takes.length > 0 && (
              <div className="otv-takes-overlay nodrag">
                {takes.map((tk, idx) => (
                  <button
                    key={tk.id}
                    type="button"
                    className={`take-chip mono ${idx === activeIdx ? 'active' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      actionsRef.current.onUpdateNode(raw.id, { data: { ...nd, activeTakeIndex: idx } });
                    }}
                  >
                    v{idx + 1}
                  </button>
                ))}
              </div>
            )}

            {dragOver && (
              <div className="shot-drop-hint">
                <Upload size={18} />
                <span>松手上传并接管该节点</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom Floating Full-Featured Prompt Creation Dock (mounted ONLY when selected & not dragging) */}
      <NodeToolbar
        isVisible={showPromptDock}
        position={Position.Bottom}
        offset={12}
      >
        {showPromptDock && <NodePromptDock raw={raw} shot={shot} aspectRatio={aspectRatio} />}
      </NodeToolbar>
    </div>
  );
}, areCanvasNodePropsEqual);
OpenCanvasNode.displayName = 'OpenCanvasNode';

const NODE_TYPES = { openNode: OpenCanvasNode };
const EDGE_TYPES = { interactive: InteractiveEdge };

interface Props {
  episode: Episode;
  aspectRatio: string;
  assets: AssetCard[];
  models: ModelCapability[];
  onSaveCanvas: (nodes: CanvasNode[], edges: CanvasEdge[]) => Promise<void>;
  onAddNode: (
    node: Partial<CanvasNode> & {
      type: CanvasNodeType;
      connectFrom?: string;
      connectTo?: string;
      sourceHandle?: string;
      targetHandle?: string;
      edgeLabel?: string;
    }
  ) => Promise<CanvasNode>;
  onUpdateNode: (nodeId: string, patch: Partial<CanvasNode>) => Promise<void>;
  onRunNode: (nodeId: string) => Promise<void>;
  onRunDownstream?: (nodeId: string) => Promise<void>;
  onRunGroup?: (groupId: string) => Promise<void>;
  onExtractVideoFrame?: (nodeId: string, position: 'first' | 'last') => Promise<void>;
  sandboxMode?: boolean;
  onToggleSandboxMode?: () => Promise<void>;
  onRunAll: () => Promise<void>;
  onSpawnAbBranch: (sourceNodeId: string) => Promise<void>;
  onSetConsistencyLock: (lock: ConsistencyLock) => Promise<void>;
  onAutoLayout: () => Promise<void>;
  onUploadNodeMedia: (nodeId: string, shotId: string | null | undefined, file: File) => Promise<void>;
  onToggleShotLock: (shot: Shot) => Promise<void>;
  onOpenTheatre: () => void;
  onOpen3dStage: () => void;
  onOpenCodeMotion?: () => void;
  onOpenAdapt?: () => void;
  onSelectionChange: (selectedNodes: CanvasNode[]) => void;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => Promise<void>;
  onRedo?: () => Promise<void>;
  onAskAgentBuildCanvas?: () => void;
  agentActiveNodeIds?: string[];
  onQuickExport?: (format: 'ffmpeg' | 'images' | 'audio') => Promise<void>;
  workspaceTitle?: string;
  viewSwitcher?: React.ReactNode;
  zenMode?: boolean;
  onToggleZenMode?: () => void;
  onNavigateSection?: (sec: 'home' | 'studio' | 'timeline' | 'assets') => void;
  mediaPool?: Omit<MediaPoolPanelProps, 'mode'>;
}

const DirectorCanvasInner: React.FC<Props> = ({
  episode,
  aspectRatio,
  assets,
  models,
  onSaveCanvas,
  onAddNode,
  onUpdateNode,
  onRunNode,
  onRunDownstream,
  onRunGroup,
  onExtractVideoFrame,
  sandboxMode = false,
  onToggleSandboxMode,
  onRunAll,
  onSpawnAbBranch,
  onSetConsistencyLock,
  onAutoLayout,
  onUploadNodeMedia,
  onToggleShotLock,
  onOpenTheatre,
  onOpen3dStage,
  onOpenCodeMotion,
  onSelectionChange,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
  onAskAgentBuildCanvas,
  agentActiveNodeIds,
  onQuickExport,
  viewSwitcher,
  zenMode = false,
  onToggleZenMode,
  onNavigateSection,
  mediaPool,
}) => {
  const reactFlow = useReactFlow();
  const { screenToFlowPosition, fitView, setCenter, getZoom, zoomTo, getViewport } = reactFlow;
  const stageRef = useRef<HTMLDivElement>(null);

  const [toolMode, setToolMode] = useState<'pan' | 'box'>('pan');
  const [spacePressed, setSpacePressed] = useState(false);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [showMiniMap, setShowMiniMap] = useState(false);
  const [leftDrawer, setLeftDrawer] = useState<'none' | 'add' | 'assets' | 'nodes'>('none');
  const [assetTab, setAssetTab] = useState<'project' | 'local'>('project');
  const [zoomPct, setZoomPct] = useState(100);
  const [canvasDropActive, setCanvasDropActive] = useState(false);

  const [activeConnect, setActiveConnect] = useState<ActiveConnectState | null>(null);
  const [quickConnect, setQuickConnect] = useState<QuickConnectState | null>(null);
  const [spawnMenu, setSpawnMenu] = useState<SpawnMenuState | null>(null);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [exportingFormat, setExportingFormat] = useState<'ffmpeg' | 'images' | 'audio' | null>(null);

  const clipboardNodeRef = useRef<CanvasNode | null>(null);
  const exportMenuRef = useRef<HTMLDivElement>(null);
  const leftRailRef = useRef<HTMLDivElement>(null);
  const leftDrawerRef = useRef<HTMLDivElement>(null);
  const guideXRef = useRef<SVGLineElement>(null);
  const guideYRef = useRef<SVGLineElement>(null);
  const snapPendingRef = useRef<{ id: string; x?: number; y?: number } | null>(null);
  const dragSiblingsRef = useRef<Array<{ id: string; x: number; y: number; w: number; h: number }>>([]);
  const isDraggingNodeRef = useRef(false);
  const zoomSyncTimerRef = useRef<number | null>(null);
  const prevSelectedIdsRef = useRef<string>('');
  const onSelectionChangeRef = useRef(onSelectionChange);
  onSelectionChangeRef.current = onSelectionChange;
  const menusOpenRef = useRef(false);
  menusOpenRef.current = Boolean(quickConnect || spawnMenu || exportMenuOpen);
  const classifyWheel = useMemo(() => createWheelClassifier(), []);

  /** Zero-rerender 3-tier Semantic LOD toggle via DOM dataset attribute (1000+ nodes 60fps zoom) */
  const syncStageLod = useCallback((zoom: number) => {
    const el = stageRef.current;
    if (!el) return;
    const nextLod = zoom < 0.3 ? 'macro' : zoom < 0.48 ? 'compact' : 'full';
    if (el.dataset.lod !== nextLod) {
      el.dataset.lod = nextLod;
    }
  }, []);
  const groupDragStartRef = useRef<{
    groupId: string;
    groupStart: { x: number; y: number };
    memberStarts: Array<{ id: string; x: number; y: number }>;
  } | null>(null);

  const shotsById = useMemo(() => new Map(episode.shots.map((s) => [s.id, s])), [episode.shots]);
  const assetsById = useMemo(() => new Map(assets.map((a) => [a.id, a])), [assets]);
  const nodesById = useMemo(
    () => new Map((episode.canvasNodes || []).map((n) => [n.id, n])),
    [episode.canvasNodes]
  );
  const nodesByIdRef = useRef(nodesById);
  nodesByIdRef.current = nodesById;
  const agentActiveSet = useMemo(() => new Set(agentActiveNodeIds || []), [agentActiveNodeIds]);

  const dismissFloatingMenus = useCallback(() => {
    setQuickConnect(null);
    setSpawnMenu(null);
    setExportMenuOpen(false);
  }, []);

  const dismissMenus = useCallback(() => {
    setQuickConnect(null);
    setSpawnMenu(null);
    setExportMenuOpen(false);
    setLeftDrawer('none');
  }, []);

  useEffect(() => {
    if (!exportMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as globalThis.Node)) {
        setExportMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [exportMenuOpen]);

  useEffect(() => {
    if (leftDrawer === 'none') return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as globalThis.Node | null;
      if (!target) return;
      if (leftDrawerRef.current?.contains(target) || leftRailRef.current?.contains(target)) {
        return;
      }
      setLeftDrawer('none');
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [leftDrawer]);

  useEffect(() => {
    if (!quickConnect && !spawnMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('.otv-quick-connect-menu, .otv-spawn-menu, .otv-handle-port')) {
        return;
      }
      setQuickConnect(null);
      setSpawnMenu(null);
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [quickConnect, spawnMenu]);

  const handleQuickExportAction = useCallback(
    async (format: 'ffmpeg' | 'images' | 'audio') => {
      setExportMenuOpen(false);
      if (!onQuickExport) {
        onOpenTheatre();
        return;
      }
      setExportingFormat(format);
      try {
        await onQuickExport(format);
      } finally {
        setExportingFormat(null);
      }
    },
    [onQuickExport, onOpenTheatre]
  );

  const handleDeleteNode = useCallback(
    async (nodeId: string) => {
      const nextNodes = (episode.canvasNodes || []).filter((n) => n.id !== nodeId);
      const nextEdges = (episode.canvasEdges || []).filter(
        (e) => e.from !== nodeId && e.to !== nodeId
      );
      await onSaveCanvas(nextNodes, nextEdges);
    },
    [episode.canvasNodes, episode.canvasEdges, onSaveCanvas]
  );

  const handleDeleteEdge = useCallback(
    async (edgeId: string) => {
      const nextEdges = (episode.canvasEdges || []).filter((e) => e.id !== edgeId);
      await onSaveCanvas(episode.canvasNodes || [], nextEdges);
    },
    [episode.canvasNodes, episode.canvasEdges, onSaveCanvas]
  );

  const handleDuplicateNode = useCallback(
    async (node: CanvasNode) => {
      await onAddNode({
        type: node.type,
        title: `${node.title} 副本`,
        subtitle: node.subtitle,
        x: node.x + 48,
        y: node.y + 48,
        data: node.data ? structuredClone(node.data) : undefined,
      });
    },
    [onAddNode]
  );

  const handleToggleNodeLock = useCallback(
    async (node: CanvasNode, shot?: Shot) => {
      if (shot) {
        await onToggleShotLock(shot);
      } else {
        await onUpdateNode(node.id, {
          ownership: node.ownership === 'locked' ? 'user_edited' : 'locked',
        });
      }
    },
    [onToggleShotLock, onUpdateNode]
  );

  const handleUngroup = useCallback(
    async (groupId: string) => {
      const nextNodes = (episode.canvasNodes || [])
        .filter((n) => n.id !== groupId)
        .map((n) => (n.groupId === groupId ? { ...n, groupId: null } : n));
      await onSaveCanvas(nextNodes, episode.canvasEdges || []);
    },
    [episode.canvasNodes, episode.canvasEdges, onSaveCanvas]
  );

  const handleCycleEdgeRole = useCallback(
    async (edgeId: string) => {
      const cycle: Record<string, { targetHandle: string; label: string }> = {
        first_frame: { targetHandle: 'end_frame', label: '尾帧' },
        end_frame: { targetHandle: 'ref_image', label: '参考图' },
        ref_image: { targetHandle: 'first_frame', label: '首帧' },
      };
      const nextEdges = (episode.canvasEdges || []).map((e) => {
        if (e.id !== edgeId) return e;
        const cur = e.targetHandle && cycle[e.targetHandle] ? e.targetHandle : 'ref_image';
        const next = cycle[cur];
        return { ...e, targetHandle: next.targetHandle, label: next.label };
      });
      await onSaveCanvas(episode.canvasNodes || [], nextEdges);
    },
    [episode.canvasNodes, episode.canvasEdges, onSaveCanvas]
  );

  const actionsRef = useRef<CanvasNodeActions>(NOOP_CANVAS_ACTIONS);
  actionsRef.current = {
    onRunNode: (id) => void onRunNode(id),
    onRunDownstream: (id) => void (onRunDownstream ? onRunDownstream(id) : onRunNode(id)),
    onRunGroup: (gid) => void onRunGroup?.(gid),
    onUngroup: (gid) => void handleUngroup(gid),
    onExtractVideoFrame: (nid, pos) => void onExtractVideoFrame?.(nid, pos),
    onCycleEdgeRole: (eid) => void handleCycleEdgeRole(eid),
    onUpdateNode: (id, patch) => void onUpdateNode(id, patch),
    onDeleteNode: (id) => void handleDeleteNode(id),
    onDuplicateNode: (nd) => void handleDuplicateNode(nd),
    onSpawnAb: (id) => void onSpawnAbBranch(id),
    onOpen3d: onOpen3dStage,
    onToggleLock: (nd, sh) => void handleToggleNodeLock(nd, sh),
    onUploadMedia: (nid, sid, f) => void onUploadNodeMedia(nid, sid, f),
    onOpenTheatre,
    onDeleteEdge: (eid) => void handleDeleteEdge(eid),
  };

  const mappedNodes: Node<FlowNodePayload>[] = useMemo(
    () =>
      (episode.canvasNodes || []).map((n) => ({
        id: n.id,
        type: 'openNode',
        position: { x: n.x, y: n.y },
        zIndex: n.type === 'group' ? -10 : 1,
        dragHandle: n.type === 'group' ? '.otv-group-header' : undefined,
        data: {
          raw: n,
          shot: n.refId ? shotsById.get(n.refId) : undefined,
          asset: n.refId ? assetsById.get(n.refId) : undefined,
          aspectRatio,
          isAgentActive: agentActiveSet.has(n.id),
        },
      })),
    [
      episode.canvasNodes,
      shotsById,
      assetsById,
      aspectRatio,
      agentActiveSet,
    ]
  );

  const mappedEdges: Edge<CustomEdgePayload>[] = useMemo(
    () =>
      (episode.canvasEdges || []).map((e) => {
        const srcNode = nodesById.get(e.from);
        const dstNode = nodesById.get(e.to);
        const channel: PortChannel = e.kind === 'audio' ? 'audio' : srcNode ? getNodeChannel(srcNode.type) : 'image';
        const isFlowing = srcNode?.status === 'running' || dstNode?.status === 'running';
        return {
          id: e.id,
          type: 'interactive',
          source: e.from,
          target: e.to,
          sourceHandle: 'out',
          targetHandle: 'in',
          label: e.label,
          animated: isFlowing || e.kind === 'task' || e.kind === 'consistency',
          data: { channel },
        };
      }),
    [episode.canvasEdges, nodesById]
  );

  const [rfNodes, setRfNodes, onNodesChangeBase] = useNodesState(mappedNodes);
  const [rfEdges, setRfEdges, onEdgesChange] = useEdgesState(mappedEdges);

  // Preserve React Flow internal measured/selected/dragging across SSE updates
  useEffect(() => {
    setRfNodes((prev) => {
      const prevMap = new Map(prev.map((p) => [p.id, p]));
      return mappedNodes.map((n) => {
        const old = prevMap.get(n.id);
        return old
          ? {
              ...old,
              data: n.data,
              position: old.dragging || isDraggingNodeRef.current ? old.position : n.position,
            }
          : n;
      });
    });
  }, [mappedNodes, setRfNodes]);

  useEffect(() => setRfEdges(mappedEdges), [mappedEdges, setRfEdges]);

  const selectedRfNodes = useMemo(() => rfNodes.filter((n) => n.selected), [rfNodes]);

  const handleGroupSelected = useCallback(async () => {
    const members = selectedRfNodes.filter((n) => n.data.raw.type !== 'group');
    if (members.length < 2) return;
    const padX = 28;
    const padTop = 52;
    const padBottom = 28;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const m of members) {
      const mw = m.measured?.width || NODE_W;
      const mh = m.measured?.height || NODE_H_FALLBACK;
      minX = Math.min(minX, m.position.x);
      minY = Math.min(minY, m.position.y);
      maxX = Math.max(maxX, m.position.x + mw);
      maxY = Math.max(maxY, m.position.y + mh);
    }
    const existingGroupCount = (episode.canvasNodes || []).filter((n) => n.type === 'group').length;
    const swatch = GROUP_COLOR_SWATCHES[existingGroupCount % GROUP_COLOR_SWATCHES.length];
    const groupId = `group_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
    const groupNode: CanvasNode = {
      id: groupId,
      type: 'group',
      title: `镜头分组 ${existingGroupCount + 1}`,
      subtitle: `${members.length} 个节点`,
      x: Math.round(minX - padX),
      y: Math.round(minY - padTop),
      width: Math.round(maxX - minX + padX * 2),
      height: Math.round(maxY - minY + padTop + padBottom),
      color: swatch.hex,
      status: 'idle',
      ownership: 'user_edited',
      data: {},
    };
    const memberIdSet = new Set(members.map((m) => m.id));
    const nextNodes = [
      groupNode,
      ...(episode.canvasNodes || []).map((n) =>
        memberIdSet.has(n.id) ? { ...n, groupId } : n
      ),
    ];
    await onSaveCanvas(nextNodes, episode.canvasEdges || []);
  }, [selectedRfNodes, episode.canvasNodes, episode.canvasEdges, onSaveCanvas]);

  const handleAlignLeft = useCallback(async () => {
    if (selectedRfNodes.length < 2) return;
    const minX = Math.round(Math.min(...selectedRfNodes.map((n) => n.position.x)));
    const selectedIds = new Set(selectedRfNodes.map((n) => n.id));
    setRfNodes((prev) =>
      prev.map((n) => (selectedIds.has(n.id) ? { ...n, position: { ...n.position, x: minX } } : n))
    );
    const nextNodes = (episode.canvasNodes || []).map((n) =>
      selectedIds.has(n.id) ? { ...n, x: minX } : n
    );
    await onSaveCanvas(nextNodes, episode.canvasEdges || []);
  }, [selectedRfNodes, episode.canvasNodes, episode.canvasEdges, onSaveCanvas, setRfNodes]);

  const handleAlignTop = useCallback(async () => {
    if (selectedRfNodes.length < 2) return;
    const minY = Math.round(Math.min(...selectedRfNodes.map((n) => n.position.y)));
    const selectedIds = new Set(selectedRfNodes.map((n) => n.id));
    setRfNodes((prev) =>
      prev.map((n) => (selectedIds.has(n.id) ? { ...n, position: { ...n.position, y: minY } } : n))
    );
    const nextNodes = (episode.canvasNodes || []).map((n) =>
      selectedIds.has(n.id) ? { ...n, y: minY } : n
    );
    await onSaveCanvas(nextNodes, episode.canvasEdges || []);
  }, [selectedRfNodes, episode.canvasNodes, episode.canvasEdges, onSaveCanvas, setRfNodes]);

  const handleDistributeHorizontally = useCallback(async () => {
    if (selectedRfNodes.length < 2) return;
    const sorted = [...selectedRfNodes].sort(
      (a, b) => a.position.x - b.position.x || a.position.y - b.position.y
    );
    const startX = Math.round(sorted[0].position.x);
    const step = NODE_W + 64;
    const targetXById = new Map<string, number>();
    sorted.forEach((n, idx) => {
      targetXById.set(n.id, startX + idx * step);
    });
    setRfNodes((prev) =>
      prev.map((n) => {
        const tx = targetXById.get(n.id);
        return tx !== undefined ? { ...n, position: { ...n.position, x: tx } } : n;
      })
    );
    const nextNodes = (episode.canvasNodes || []).map((n) => {
      const tx = targetXById.get(n.id);
      return tx !== undefined ? { ...n, x: tx } : n;
    });
    await onSaveCanvas(nextNodes, episode.canvasEdges || []);
  }, [selectedRfNodes, episode.canvasNodes, episode.canvasEdges, onSaveCanvas, setRfNodes]);

  const handleBatchRun = useCallback(async () => {
    if (selectedRfNodes.length < 2) return;
    const ordered = [...selectedRfNodes].sort(
      (a, b) => a.position.x - b.position.x || a.position.y - b.position.y
    );
    for (const n of ordered) {
      await onRunNode(n.id);
    }
  }, [selectedRfNodes, onRunNode]);

  const handleBatchDuplicate = useCallback(async () => {
    if (selectedRfNodes.length === 0) return;
    const ts = Date.now().toString(36);
    const clones: CanvasNode[] = selectedRfNodes.map((rfNode, idx) => {
      const raw = rfNode.data.raw;
      return {
        ...raw,
        id: `n_dup_${ts}_${idx}`,
        title: `${raw.title} 副本`,
        x: Math.round(rfNode.position.x + 48),
        y: Math.round(rfNode.position.y + 48),
        refId: undefined,
        status: 'idle',
        ownership: 'user_edited',
        data: raw.data ? structuredClone(raw.data) : undefined,
      };
    });
    const cloneIds = new Set(clones.map((c) => c.id));
    await onSaveCanvas([...(episode.canvasNodes || []), ...clones], episode.canvasEdges || []);
    setRfNodes((prev) => prev.map((n) => ({ ...n, selected: cloneIds.has(n.id) })));
  }, [selectedRfNodes, episode.canvasNodes, episode.canvasEdges, onSaveCanvas, setRfNodes]);

  const handleBatchDelete = useCallback(async () => {
    if (selectedRfNodes.length === 0) return;
    const selectedIds = new Set(selectedRfNodes.map((n) => n.id));
    const nextNodes = (episode.canvasNodes || []).filter((n) => !selectedIds.has(n.id));
    const nextEdges = (episode.canvasEdges || []).filter(
      (e) => !selectedIds.has(e.from) && !selectedIds.has(e.to)
    );
    await onSaveCanvas(nextNodes, nextEdges);
  }, [selectedRfNodes, episode.canvasNodes, episode.canvasEdges, onSaveCanvas]);

  const handleSelectionChange = useCallback(
    ({ nodes: sel }: { nodes: Node<FlowNodePayload>[] }) => {
      const sig = sel
        .map((n) => n.id)
        .sort()
        .join(',');
      if (sig === prevSelectedIdsRef.current) return;
      prevSelectedIdsRef.current = sig;
      const rawSel = sel
        .map((n) => (n.data as FlowNodePayload | undefined)?.raw)
        .filter(Boolean) as CanvasNode[];
      onSelectionChangeRef.current(rawSel);
    },
    []
  );

  const handleClearSelection = useCallback(() => {
    setRfNodes((prev) => prev.map((n) => (n.selected ? { ...n, selected: false } : n)));
    prevSelectedIdsRef.current = '';
    onSelectionChangeRef.current([]);
  }, [setRfNodes]);

  const handleCreateFromEmpty = useCallback(
    async (card: (typeof EMPTY_CANVAS_CARDS)[number]) => {
      const rect = stageRef.current?.getBoundingClientRect();
      const center = rect
        ? screenToFlowPosition({
            x: rect.left + rect.width / 2,
            y: rect.top + rect.height / 2,
          })
        : { x: 360, y: 240 };
      const created = await onAddNode({
        type: card.type,
        title: card.defaultTitle,
        subtitle: card.subtitle,
        x: Math.round(center.x - NODE_W / 2),
        y: Math.round(center.y - NODE_H_FALLBACK / 2),
      });
      setRfNodes((prev) => prev.map((n) => ({ ...n, selected: n.id === created.id })));
    },
    [screenToFlowPosition, onAddNode, setRfNodes]
  );

  const handleReconnect = useCallback(
    (oldEdge: Edge<CustomEdgePayload>, newConnection: Connection) => {
      if (!newConnection.source || !newConnection.target) return;
      if (newConnection.source === newConnection.target) return;
      const existing = episode.canvasEdges || [];
      if (
        existing.some(
          (e) =>
            e.id !== oldEdge.id &&
            e.from === newConnection.source &&
            e.to === newConnection.target
        )
      ) {
        return;
      }
      const srcNode = nodesById.get(newConnection.source);
      const tgtNode = nodesById.get(newConnection.target);
      const isAudio = srcNode?.type === 'audio';
      setRfEdges((eds) => reconnectEdge(oldEdge, newConnection, eds));
      const nextEdges: CanvasEdge[] = existing.map((e) =>
        e.id === oldEdge.id
          ? {
              ...e,
              from: newConnection.source!,
              to: newConnection.target!,
              sourceHandle: newConnection.sourceHandle || 'out',
              targetHandle: newConnection.targetHandle || 'in',
              kind: isAudio ? 'audio' : e.kind === 'audio' ? 'sequence' : e.kind || 'sequence',
              label: isAudio ? '对白音轨' : tgtNode?.type === 'video' ? e.label || 'I2V' : e.label,
            }
          : e
      );
      void onSaveCanvas(episode.canvasNodes || [], nextEdges);
    },
    [episode.canvasNodes, episode.canvasEdges, nodesById, onSaveCanvas, setRfEdges]
  );

  const connectPair = useCallback(
    (sourceId: string, targetId: string) => {
      if (!sourceId || !targetId || sourceId === targetId) return;
      const existing = episode.canvasEdges || [];
      if (existing.some((e) => e.from === sourceId && e.to === targetId)) return;
      const srcNode = nodesById.get(sourceId);
      const tgtNode = nodesById.get(targetId);
      const isAudio = srcNode?.type === 'audio';
      const newEdge: CanvasEdge = {
        id: `e_${Date.now().toString(36)}`,
        from: sourceId,
        to: targetId,
        sourceHandle: 'out',
        targetHandle: 'in',
        kind: isAudio ? 'audio' : 'sequence',
        label: isAudio ? '对白音轨' : tgtNode?.type === 'video' ? 'I2V' : undefined,
      };
      setRfEdges((eds) =>
        addEdge(
          {
            id: newEdge.id,
            source: sourceId,
            target: targetId,
            sourceHandle: 'out',
            targetHandle: 'in',
            type: 'interactive',
            animated: true,
            label: newEdge.label,
            data: {
              channel: srcNode ? getNodeChannel(srcNode.type) : 'image',
            },
          },
          eds
        )
      );
      void onSaveCanvas(episode.canvasNodes || [], [...existing, newEdge]);
    },
    [episode.canvasNodes, episode.canvasEdges, nodesById, onSaveCanvas, setRfEdges]
  );

  const handleIsValidConnection = useCallback<IsValidConnection>((conn) => {
    return Boolean(conn.source && conn.target && conn.source !== conn.target);
  }, []);

  const handleConnect = useCallback(
    (conn: Connection) => {
      setActiveConnect(null);
      if (conn.source && conn.target) {
        connectPair(conn.source, conn.target);
      }
    },
    [connectPair]
  );

  /** Ported from OpenTV CanvasWorkspace.tsx handleConnectStart */
  const handleConnectStart = useCallback(
    (_event: MouseEvent | TouchEvent, params: OnConnectStartParams) => {
      dismissMenus();
      if (!params.nodeId || !params.handleType) return;
      const anchor = nodesById.get(params.nodeId);
      if (!anchor) return;
      setActiveConnect({
        nodeId: anchor.id,
        nodeType: anchor.type,
        handleType: params.handleType,
        channel: getNodeChannel(anchor.type),
      });
    },
    [nodesById, dismissMenus]
  );

  /** Ported from OpenTV CanvasWorkspace.tsx handleConnectEnd:
   *  1) Releasing anywhere on another compatible node connects them automatically (left OR right!)
   *  2) Releasing on blank canvas opens QuickConnectMenu in matching direction + keeps persistent draftLine!
   */
  const handleConnectEnd = useCallback(
    (event: MouseEvent | TouchEvent, connectionState: FinalConnectionState) => {
      setActiveConnect(null);
      if (connectionState.isValid || !connectionState.fromNode || !stageRef.current) {
        return;
      }
      const targetEl = event.target as HTMLElement | null;
      if (!targetEl || !stageRef.current.contains(targetEl)) {
        return;
      }

      // Drop-on-whole-node magnetic connect!
      const dropNodeEl = targetEl.closest('.react-flow__node') as HTMLElement | null;
      if (dropNodeEl && !targetEl.closest('.react-flow__handle')) {
        const dropNodeId = dropNodeEl.getAttribute('data-id');
        if (dropNodeId && dropNodeId !== connectionState.fromNode.id) {
          if (connectionState.fromHandle?.type === 'target') {
            connectPair(dropNodeId, connectionState.fromNode.id);
          } else {
            connectPair(connectionState.fromNode.id, dropNodeId);
          }
          return;
        }
      }

      if (
        targetEl.closest('.react-flow__node') ||
        targetEl.closest('.react-flow__handle') ||
        targetEl.closest('.otv-prompt-dock') ||
        targetEl.closest('.canvas-dock') ||
        targetEl.closest('.otv-multiselect-bar') ||
        targetEl.closest('.otv-empty-canvas-box')
      ) {
        return;
      }

      const coords = getPointerClientCoords(event);
      if (!coords) return;

      const anchor = nodesById.get(connectionState.fromNode.id);
      if (!anchor) return;

      const rect = stageRef.current.getBoundingClientRect();
      const flowPos = screenToFlowPosition({ x: coords.clientX, y: coords.clientY });
      const direction: ConnectDirection =
        connectionState.fromHandle?.type === 'target' ? 'upstream' : 'downstream';
      const channel = getNodeChannel(anchor.type);
      const fromPosition =
        connectionState.fromPosition ?? (direction === 'downstream' ? Position.Right : Position.Left);

      const fromNodeAny = connectionState.fromNode as {
        internals?: { positionAbsolute?: { x?: number } };
        measured?: { width?: number };
        width?: number;
      };
      const fromPosAbsX = fromNodeAny.internals?.positionAbsolute?.x;
      const fromNodeW = fromNodeAny.measured?.width ?? fromNodeAny.width ?? NODE_W;

      const draftFromX =
        connectionState.from && Number.isFinite(connectionState.from.x)
          ? fromPosition === Position.Right
            ? typeof fromPosAbsX === 'number' && fromNodeW > 0
              ? fromPosAbsX + fromNodeW
              : connectionState.from.x - 13
            : fromPosition === Position.Left
              ? typeof fromPosAbsX === 'number'
                ? fromPosAbsX
                : connectionState.from.x + 13
              : connectionState.from.x
          : 0;

      const draftLine: QuickConnectDraftLine | undefined =
        connectionState.from &&
        Number.isFinite(connectionState.from.x) &&
        Number.isFinite(connectionState.from.y)
          ? {
              fromX: draftFromX,
              fromY: connectionState.from.y,
              fromPosition,
              toX: flowPos.x,
              toY: flowPos.y,
              toPosition: oppositePosition(fromPosition),
            }
          : undefined;

      setQuickConnect({
        anchorNodeId: anchor.id,
        anchorType: anchor.type,
        anchorLabel: anchor.title,
        direction,
        channel,
        origin: 'drag-blank',
        anchorScreenX: coords.clientX - rect.left,
        anchorScreenY: coords.clientY - rect.top,
        dropFlowX: flowPos.x,
        dropFlowY: flowPos.y,
        draftLine,
      });
    },
    [nodesById, screenToFlowPosition, connectPair]
  );

  /** Ported from OpenTV CanvasWorkspace.tsx handlePortQuickAdd (click without drag on either left or right `+`) */
  const handlePortQuickAdd = useCallback((payload: PortQuickAddPayload) => {
    if (!stageRef.current) return;
    const anchor = nodesByIdRef.current.get(payload.nodeId);
    if (!anchor) return;
    const rect = stageRef.current.getBoundingClientRect();
    setSpawnMenu(null);
    setQuickConnect((prev) => {
      if (
        prev &&
        prev.origin === 'port-click' &&
        prev.anchorNodeId === anchor.id &&
        prev.direction === payload.direction
      ) {
        return null;
      }
      return {
        anchorNodeId: anchor.id,
        anchorType: payload.nodeType,
        anchorLabel: payload.nodeLabel,
        direction: payload.direction,
        channel: getNodeChannel(payload.nodeType),
        origin: 'port-click',
        anchorScreenX: payload.clientX - rect.left,
        anchorScreenY: payload.clientY - rect.top,
      };
    });
  }, []);

  const handleQuickConnectSelect = useCallback(
    async (item: (typeof SPAWN_MENU_ITEMS)[number]) => {
      if (!quickConnect) return;
      const qc = quickConnect;
      setQuickConnect(null);
      const anchor = nodesById.get(qc.anchorNodeId);
      const position =
        qc.origin === 'port-click' && anchor
          ? {
              x: Math.round(qc.direction === 'upstream' ? anchor.x - NODE_W - 110 : anchor.x + NODE_W + 110),
              y: Math.round(anchor.y),
            }
          : {
              x: Math.round(
                qc.direction === 'upstream'
                  ? (qc.dropFlowX ?? 0) - NODE_W
                  : (qc.dropFlowX ?? 0)
              ),
              y: Math.round((qc.dropFlowY ?? 0) - 90),
            };

      const created = await onAddNode({
        type: item.type,
        title: item.defaultTitle,
        subtitle:
          item.type === 'stage3d'
            ? '点击打开 3D 白模导演台'
            : item.type === 'video'
              ? 'image-to-video · 支持首尾帧与口型'
              : '点击卡片下方编辑提示词与参数',
        x: position.x,
        y: position.y,
        connectFrom: qc.direction === 'downstream' ? qc.anchorNodeId : undefined,
        connectTo: qc.direction === 'upstream' ? qc.anchorNodeId : undefined,
      });
      setRfNodes((prev) => prev.map((n) => ({ ...n, selected: n.id === created.id })));
    },
    [quickConnect, nodesById, onAddNode, setRfNodes]
  );

  const handleSpawnMenuSelect = useCallback(
    async (item: (typeof SPAWN_MENU_ITEMS)[number]) => {
      if (!spawnMenu) return;
      const sm = spawnMenu;
      setSpawnMenu(null);
      const created = await onAddNode({
        type: item.type,
        title: item.defaultTitle,
        subtitle:
          item.type === 'stage3d'
            ? '点击打开 3D 白模导演台'
            : item.type === 'video'
              ? 'image-to-video · 支持首尾帧与口型'
              : '点击卡片下方编辑提示词与参数',
        x: sm.flowX,
        y: sm.flowY,
      });
      setRfNodes((prev) => prev.map((n) => ({ ...n, selected: n.id === created.id })));
    },
    [spawnMenu, onAddNode, setRfNodes]
  );

  const hideSnapGuides = useCallback(() => {
    if (guideXRef.current) guideXRef.current.style.display = 'none';
    if (guideYRef.current) guideYRef.current.style.display = 'none';
    snapPendingRef.current = null;
  }, []);

  /** Snapshot sibling node geometry once on drag start so onNodeDrag runs at pure 60-120fps with zero React renders */
  const handleNodeDragStart = useCallback(
    (_evt: unknown, dragged: Node, allDragged?: Node[]) => {
      isDraggingNodeRef.current = true;
      hideSnapGuides();
      const draggedRaw = (dragged.data as FlowNodePayload | undefined)?.raw;
      if (draggedRaw?.type === 'group') {
        const members = reactFlow
          .getNodes()
          .filter((n) => (n.data as FlowNodePayload | undefined)?.raw?.groupId === dragged.id)
          .map((n) => ({ id: n.id, x: n.position.x, y: n.position.y }));
        groupDragStartRef.current = {
          groupId: dragged.id,
          groupStart: { x: dragged.position.x, y: dragged.position.y },
          memberStarts: members,
        };
      } else {
        groupDragStartRef.current = null;
      }
      const draggedIds = new Set(
        (allDragged && allDragged.length ? allDragged : [dragged]).map((n) => n.id)
      );
      dragSiblingsRef.current = reactFlow
        .getNodes()
        .filter((n) => !draggedIds.has(n.id))
        .map((n) => ({
          id: n.id,
          x: n.position.x,
          y: n.position.y,
          w: n.measured?.width || NODE_W,
          h: n.measured?.height || NODE_H_FALLBACK,
        }));
    },
    [reactFlow, hideSnapGuides]
  );

  /** Zero-rerender 60fps Smart Magnetic Alignment Guides (direct SVG DOM ref updates only) */
  const handleNodeDrag = useCallback(
    (_evt: unknown, dragged: Node) => {
      const grpDrag = groupDragStartRef.current;
      if (grpDrag && grpDrag.groupId === dragged.id && grpDrag.memberStarts.length > 0) {
        const dx = dragged.position.x - grpDrag.groupStart.x;
        const dy = dragged.position.y - grpDrag.groupStart.y;
        const startMap = new Map(grpDrag.memberStarts.map((m) => [m.id, m]));
        setRfNodes((prev) =>
          prev.map((n) => {
            const st = startMap.get(n.id);
            return st ? { ...n, position: { x: st.x + dx, y: st.y + dy } } : n;
          })
        );
        hideSnapGuides();
        return;
      }
      if (!snapEnabled) {
        hideSnapGuides();
        return;
      }
      const mw = dragged.measured?.width || NODE_W;
      const mh = dragged.measured?.height || NODE_H_FALLBACK;
      const dxPos = dragged.position.x;
      const dyPos = dragged.position.y;
      let snapX: number | undefined;
      let snapY: number | undefined;
      let guideX: number | undefined;
      let guideY: number | undefined;
      let bestDx = SNAP_THRESHOLD + 0.001;
      let bestDy = SNAP_THRESHOLD + 0.001;

      const siblings = dragSiblingsRef.current;
      for (let i = 0; i < siblings.length; i++) {
        const other = siblings[i];
        const ox = other.x;
        const oy = other.y;
        const ow = other.w;
        const oh = other.h;

        // X candidates: left-left, center-center, right-right
        const dLeft = ox - dxPos;
        if (Math.abs(dLeft) < bestDx) {
          bestDx = Math.abs(dLeft);
          snapX = dxPos + dLeft;
          guideX = ox;
        }
        const dCenterX = ox + ow / 2 - (dxPos + mw / 2);
        if (Math.abs(dCenterX) < bestDx) {
          bestDx = Math.abs(dCenterX);
          snapX = dxPos + dCenterX;
          guideX = ox + ow / 2;
        }
        const dRight = ox + ow - (dxPos + mw);
        if (Math.abs(dRight) < bestDx) {
          bestDx = Math.abs(dRight);
          snapX = dxPos + dRight;
          guideX = ox + ow;
        }

        // Y candidates: top-top, middle-middle, bottom-bottom
        const dTop = oy - dyPos;
        if (Math.abs(dTop) < bestDy) {
          bestDy = Math.abs(dTop);
          snapY = dyPos + dTop;
          guideY = oy;
        }
        const dMiddleY = oy + oh / 2 - (dyPos + mh / 2);
        if (Math.abs(dMiddleY) < bestDy) {
          bestDy = Math.abs(dMiddleY);
          snapY = dyPos + dMiddleY;
          guideY = oy + oh / 2;
        }
        const dBottom = oy + oh - (dyPos + mh);
        if (Math.abs(dBottom) < bestDy) {
          bestDy = Math.abs(dBottom);
          snapY = dyPos + dBottom;
          guideY = oy + oh;
        }
      }

      if (guideX !== undefined || guideY !== undefined) {
        snapPendingRef.current = {
          id: dragged.id,
          x: snapX,
          y: snapY,
        };
      } else {
        snapPendingRef.current = null;
      }

      const curVp = reactFlow.getViewport();
      const lineX = guideXRef.current;
      if (lineX) {
        if (guideX !== undefined) {
          const sx = String(guideX * curVp.zoom + curVp.x);
          lineX.setAttribute('x1', sx);
          lineX.setAttribute('x2', sx);
          lineX.setAttribute('y1', '0');
          lineX.setAttribute('y2', '100%');
          lineX.style.display = '';
        } else {
          lineX.style.display = 'none';
        }
      }

      const lineY = guideYRef.current;
      if (lineY) {
        if (guideY !== undefined) {
          const sy = String(guideY * curVp.zoom + curVp.y);
          lineY.setAttribute('x1', '0');
          lineY.setAttribute('x2', '100%');
          lineY.setAttribute('y1', sy);
          lineY.setAttribute('y2', sy);
          lineY.style.display = '';
        } else {
          lineY.style.display = 'none';
        }
      }
    },
    [snapEnabled, reactFlow, hideSnapGuides]
  );

  const handleNodeDragStop = useCallback(
    (_evt: unknown, dragged: Node, allDragged?: Node[]) => {
      isDraggingNodeRef.current = false;
      const pendingSnap = snapPendingRef.current;
      hideSnapGuides();
      dragSiblingsRef.current = [];

      let snapDx = 0;
      let snapDy = 0;
      if (snapEnabled && pendingSnap && pendingSnap.id === dragged.id) {
        if (
          pendingSnap.x !== undefined &&
          Math.abs(pendingSnap.x - dragged.position.x) <= SNAP_THRESHOLD
        ) {
          snapDx = pendingSnap.x - dragged.position.x;
        }
        if (
          pendingSnap.y !== undefined &&
          Math.abs(pendingSnap.y - dragged.position.y) <= SNAP_THRESHOLD
        ) {
          snapDy = pendingSnap.y - dragged.position.y;
        }
      }

      const draggedList = allDragged && allDragged.length ? allDragged : [dragged];
      const movedMap = new Map<string, { x: number; y: number }>();
      for (const n of draggedList) {
        movedMap.set(n.id, {
          x: Math.round(n.position.x + snapDx),
          y: Math.round(n.position.y + snapDy),
        });
      }

      const grpDrag = groupDragStartRef.current;
      groupDragStartRef.current = null;
      if (grpDrag && grpDrag.groupId === dragged.id && grpDrag.memberStarts.length > 0) {
        const dx = Math.round(dragged.position.x - grpDrag.groupStart.x);
        const dy = Math.round(dragged.position.y - grpDrag.groupStart.y);
        for (const m of grpDrag.memberStarts) {
          movedMap.set(m.id, { x: Math.round(m.x + dx), y: Math.round(m.y + dy) });
        }
      }

      if (snapDx !== 0 || snapDy !== 0) {
        setRfNodes((prev) =>
          prev.map((n) => {
            const pos = movedMap.get(n.id);
            return pos ? { ...n, position: { x: pos.x, y: pos.y } } : n;
          })
        );
      }

      const nextNodes = (episode.canvasNodes || []).map((n) => {
        const pos = movedMap.get(n.id);
        return pos ? { ...n, x: pos.x, y: pos.y } : n;
      });
      void onSaveCanvas(nextNodes, episode.canvasEdges || []);
    },
    [snapEnabled, hideSnapGuides, setRfNodes, episode.canvasNodes, episode.canvasEdges, onSaveCanvas]
  );

  const openSpawnPickerAt = useCallback(
    (clientX: number, clientY: number) => {
      if (!stageRef.current) return;
      const rect = stageRef.current.getBoundingClientRect();
      const flowPos = screenToFlowPosition({ x: clientX, y: clientY });
      setQuickConnect(null);
      setSpawnMenu({
        anchorScreenX: clientX - rect.left,
        anchorScreenY: clientY - rect.top,
        flowX: Math.round(flowPos.x),
        flowY: Math.round(flowPos.y),
      });
    },
    [screenToFlowPosition]
  );

  const handlePaneContextMenu = useCallback(
    (evt: React.MouseEvent | MouseEvent) => {
      evt.preventDefault();
      openSpawnPickerAt(evt.clientX, evt.clientY);
    },
    [openSpawnPickerAt]
  );

  // Ported from OpenTV CanvasWorkspace.tsx wheel handler: zero-rerender GPU smooth zoom & trackpad pan
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target?.closest(
          '.nowheel, .otv-prompt-dock, .otv-left-drawer, .otv-context-menu, .otv-quick-export-menu, .otv-multiselect-bar, textarea'
        )
      ) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      if (menusOpenRef.current) dismissFloatingMenus();

      const curVp = reactFlow.getViewport();
      const action = classifyWheel(e);
      const factor = e.deltaMode === 1 ? 24 : e.deltaMode === 2 ? 320 : 1;
      const dx = (Number.isFinite(e.deltaX) ? e.deltaX : 0) * factor;
      const dy = (Number.isFinite(e.deltaY) ? e.deltaY : 0) * factor;

      if (action === 'pan') {
        void reactFlow.setViewport({ x: curVp.x - dx, y: curVp.y - dy, zoom: curVp.zoom });
        return;
      }
      if (action === 'horizontal-pan') {
        const horiz = Math.abs(dx) > Math.abs(dy) ? dx : dy;
        void reactFlow.setViewport({ x: curVp.x - horiz, y: curVp.y, zoom: curVp.zoom });
        return;
      }
      const rect = el.getBoundingClientRect();
      const cursorX = e.clientX - rect.left;
      const cursorY = e.clientY - rect.top;
      const sensitivity = e.ctrlKey || e.metaKey ? 0.01 : 0.0022;
      const nextZoom = Math.min(2.4, Math.max(0.18, curVp.zoom * Math.exp(-dy * sensitivity)));
      const scaleRatio = nextZoom / curVp.zoom;
      void reactFlow.setViewport({
        x: cursorX - (cursorX - curVp.x) * scaleRatio,
        y: cursorY - (cursorY - curVp.y) * scaleRatio,
        zoom: nextZoom,
      });
      syncStageLod(nextZoom);

      const pct = Math.round(nextZoom * 100);
      if (zoomSyncTimerRef.current !== null) {
        window.clearTimeout(zoomSyncTimerRef.current);
      }
      zoomSyncTimerRef.current = window.setTimeout(() => {
        zoomSyncTimerRef.current = null;
        setZoomPct((prev) => (prev === pct ? prev : pct));
      }, 160);
    };

    el.addEventListener('wheel', onWheel, { passive: false, capture: true });
    return () => {
      el.removeEventListener('wheel', onWheel, { capture: true });
      if (zoomSyncTimerRef.current !== null) {
        window.clearTimeout(zoomSyncTimerRef.current);
        zoomSyncTimerRef.current = null;
      }
    };
  }, [reactFlow, classifyWheel, dismissFloatingMenus, syncStageLod]);

  // Drop project asset or local image/video/audio directly onto empty canvas
  const handlePaneDrop = async (e: React.DragEvent) => {
    const droppedAssetId = e.dataTransfer.getData('application/x-auteur-asset-id');
    if (droppedAssetId) {
      e.preventDefault();
      setCanvasDropActive(false);
      const asset = assets.find((a) => a.id === droppedAssetId);
      if (!asset) return;
      const flowPos = screenToFlowPosition({ x: e.clientX, y: e.clientY });
      await onAddNode({
        type: 'image',
        title: `资产锚点 · ${asset.name}`,
        subtitle: asset.role,
        refId: asset.id,
        ownership: asset.ownership,
        x: Math.round(flowPos.x - 150),
        y: Math.round(flowPos.y - 90),
        data: {
          prompt: asset.visualAnchor,
          previewUrl: asset.previewUrl,
          mode: 'character_turnaround',
          model: 'Nano Banana 3 / Edit',
          takeHistory: [
            {
              id: `ref_${asset.id}`,
              label: 'v1 锁定资产',
              previewUrl: asset.previewUrl,
              model: 'Locked Asset',
              costUsd: 0,
              createdAt: new Date().toISOString(),
            },
          ],
        },
      });
      return;
    }
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    e.preventDefault();
    setCanvasDropActive(false);
    const flowPos = screenToFlowPosition({ x: e.clientX, y: e.clientY });
    const mediaType = detectDroppedMediaNodeType(file);
    const created = await onAddNode({
      type: mediaType,
      title: file.name.replace(/\.[^.]+$/, ''),
      subtitle:
        mediaType === 'audio'
          ? '本地拖入音频素材'
          : mediaType === 'video'
            ? '本地拖入视频素材'
            : '本地拖入图片素材',
      x: Math.round(flowPos.x - 150),
      y: Math.round(flowPos.y - 90),
    });
    await onUploadNodeMedia(created.id, null, file);
  };

  // Keyboard shortcuts
  useEffect(() => {
    const isTypingTarget = (el: EventTarget | null) => {
      const htmlEl = el as HTMLElement | null;
      const tag = htmlEl?.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(htmlEl?.isContentEditable);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        dismissMenus();
        return;
      }
      if (isTypingTarget(e.target)) return;
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'z') {
        if (e.shiftKey) {
          if (canRedo && onRedo) {
            e.preventDefault();
            void onRedo();
          }
        } else if (canUndo && onUndo) {
          e.preventDefault();
          void onUndo();
        }
        return;
      }
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'y') {
        if (canRedo && onRedo) {
          e.preventDefault();
          void onRedo();
        }
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        setSpacePressed(true);
      } else if (e.key.toLowerCase() === 'h') {
        setToolMode('pan');
      } else if (e.key.toLowerCase() === 'v') {
        setToolMode('box');
      } else if (e.key.toLowerCase() === 's' && !e.metaKey && !e.ctrlKey) {
        setSnapEnabled((v) => !v);
      } else if (e.shiftKey && e.key.toLowerCase() === 'l') {
        e.preventDefault();
        void onAutoLayout();
      } else if ((e.metaKey || e.ctrlKey) && e.key === '0') {
        e.preventDefault();
        void fitView({ padding: 0.2, duration: 300 });
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'g') {
        const selMembers = rfNodes.filter((n) => n.selected && n.data.raw.type !== 'group');
        if (selMembers.length >= 2) {
          e.preventDefault();
          void handleGroupSelected();
        }
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'd') {
        const selNodes = rfNodes.filter((n) => n.selected);
        if (selNodes.length >= 2) {
          e.preventDefault();
          void handleBatchDuplicate();
        } else if (selNodes[0]) {
          e.preventDefault();
          void handleDuplicateNode(selNodes[0].data.raw);
        }
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'c') {
        const sel = rfNodes.find((n) => n.selected);
        if (sel) clipboardNodeRef.current = sel.data.raw;
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'v') {
        if (clipboardNodeRef.current) void handleDuplicateNode(clipboardNodeRef.current);
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        const selNodeIds = rfNodes.filter((n) => n.selected).map((n) => n.id);
        const selEdgeIds = rfEdges.filter((ed) => ed.selected).map((ed) => ed.id);
        if (selNodeIds.length > 0 || selEdgeIds.length > 0) {
          e.preventDefault();
          const nextNodes = (episode.canvasNodes || []).filter((n) => !selNodeIds.includes(n.id));
          const nextEdges = (episode.canvasEdges || []).filter(
            (ed) =>
              !selEdgeIds.includes(ed.id) &&
              !selNodeIds.includes(ed.from) &&
              !selNodeIds.includes(ed.to)
          );
          void onSaveCanvas(nextNodes, nextEdges);
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpacePressed(false);
    };

    const onPaste = async (e: ClipboardEvent) => {
      if (isTypingTarget(e.target)) return;
      const item = Array.from(e.clipboardData?.items || []).find((i) => i.type.startsWith('image/'));
      const file = item?.getAsFile();
      if (!file) return;
      const vp = getViewport();
      const created = await onAddNode({
        type: 'image',
        title: `粘贴截图 ${new Date().toLocaleTimeString('zh-CN', { hour12: false })}`,
        subtitle: '剪贴板直接粘贴入画布',
        x: Math.round((-vp.x + 360) / vp.zoom),
        y: Math.round((-vp.y + 180) / vp.zoom),
      });
      await onUploadNodeMedia(created.id, null, file);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('paste', onPaste);
    };
  }, [
    rfNodes,
    rfEdges,
    episode.canvasNodes,
    episode.canvasEdges,
    onAutoLayout,
    fitView,
    handleDuplicateNode,
    handleBatchDuplicate,
    onSaveCanvas,
    getViewport,
    onAddNode,
    onUploadNodeMedia,
    dismissMenus,
    canUndo,
    canRedo,
    onUndo,
    onRedo,
  ]);

  const pendingConnect = useMemo<PendingConnectState | null>(
    () =>
      quickConnect && quickConnect.origin === 'port-click'
        ? { nodeId: quickConnect.anchorNodeId, direction: quickConnect.direction }
        : null,
    [quickConnect]
  );

  const actionsCtx = useMemo<CanvasActionsCtxValue>(
    () => ({
      onPortQuickAdd: handlePortQuickAdd,
      actionsRef,
    }),
    [handlePortQuickAdd]
  );

  const resourcesCtx = useMemo<CanvasResourcesCtxValue>(
    () => ({
      assets,
      models,
      nodes: episode.canvasNodes || [],
      edges: episode.canvasEdges || [],
    }),
    [assets, models, episode.canvasNodes, episode.canvasEdges]
  );

  const isMultiSelected = selectedRfNodes.length >= 2;

  const interactionCtx = useMemo<CanvasInteractionCtxValue>(
    () => ({
      activeConnect,
      pendingConnect,
      isMultiSelected,
    }),
    [activeConnect, pendingConnect, isMultiSelected]
  );

  const quickConnectDraftPath = useMemo(() => {
    if (quickConnect?.origin !== 'drag-blank' || !quickConnect.draftLine) return null;
    const { fromX, fromY, fromPosition, toX, toY, toPosition } = quickConnect.draftLine;
    const [path] = getBezierPath({
      sourceX: fromX,
      sourceY: fromY,
      sourcePosition: fromPosition,
      targetX: toX,
      targetY: toY,
      targetPosition: toPosition,
    });
    return path;
  }, [quickConnect]);

  const stageRect = stageRef.current?.getBoundingClientRect();
  const stageWidth = stageRect?.width || 1100;
  const stageHeight = stageRect?.height || 700;

  const quickConnectPos = quickConnect
    ? computeMenuPosition({
        anchorScreenX: quickConnect.anchorScreenX,
        anchorScreenY: quickConnect.anchorScreenY,
        stageWidth,
        stageHeight,
        direction: quickConnect.direction,
        origin: quickConnect.origin,
      })
    : null;

  const spawnMenuPos = spawnMenu
    ? computeMenuPosition({
        anchorScreenX: spawnMenu.anchorScreenX,
        anchorScreenY: spawnMenu.anchorScreenY,
        stageWidth,
        stageHeight,
        origin: 'pane-spawn',
        menuHeight: 400,
      })
    : null;

  const lock = episode.consistencyLock || {
    locked: true,
    characterIds: [],
    sceneIds: [],
    stylePrompt: '',
  };

  const effectivePanMode = spacePressed || toolMode === 'pan';

  return (
    <CanvasActionsContext.Provider value={actionsCtx}>
      <CanvasResourcesContext.Provider value={resourcesCtx}>
        <CanvasInteractionContext.Provider value={interactionCtx}>
          <div
            className="canvas-root"
            onDragOver={(e) => {
              if (
                e.dataTransfer.types.includes('Files') ||
                e.dataTransfer.types.includes('application/x-auteur-asset-id')
              ) {
                e.preventDefault();
                if (e.dataTransfer.types.includes('Files')) {
                  setCanvasDropActive(true);
                }
              }
            }}
            onDragLeave={() => setCanvasDropActive(false)}
            onDrop={handlePaneDrop}
          >
            {/* Pure 3-Icon Canvas Left Rail: + 添加 / 素材 / 图层 */}
            <div ref={leftRailRef} className="otv-left-rail">
          <button
            type="button"
            className={`otv-rail-btn ${leftDrawer === 'add' ? 'active' : ''}`}
            onClick={() => setLeftDrawer((d) => (d === 'add' ? 'none' : 'add'))}
            title="添加节点与专业舞台工具"
          >
            <Plus size={16} />
            <span>添加</span>
          </button>
          <button
            type="button"
            className={`otv-rail-btn ${leftDrawer === 'assets' ? 'active' : ''}`}
            onClick={() => setLeftDrawer((d) => (d === 'assets' ? 'none' : 'assets'))}
            data-testid="canvas-media-pool-rail-btn"
            title="项目资产与本地素材"
          >
            <FolderOpen size={16} />
            <span>素材</span>
          </button>
          <button
            type="button"
            className={`otv-rail-btn ${leftDrawer === 'nodes' ? 'active' : ''}`}
            onClick={() => setLeftDrawer((d) => (d === 'nodes' ? 'none' : 'nodes'))}
            title="画布图层列表与锁定"
          >
            <ListTree size={16} />
            <span>图层</span>
          </button>
        </div>

        {/* Expandable Left Floating Drawer */}
        {leftDrawer !== 'none' && (
          <div
            ref={leftDrawerRef}
            className="otv-left-drawer"
            style={{
              maxHeight: 'calc(100% - 28px)',
              width: leftDrawer === 'assets' && mediaPool ? 286 : 236,
            }}
          >
            <div className="otv-drawer-head" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <span>
                {leftDrawer === 'add'
                  ? '添加节点'
                  : leftDrawer === 'assets'
                    ? '素材'
                    : `图层 (${(episode.canvasNodes || []).length})`}
              </span>
              <button
                type="button"
                className="btn btn-icon btn-sm"
                style={{ width: 22, height: 22, padding: 0 }}
                title="关闭抽屉 (Esc)"
                aria-label="关闭抽屉"
                onClick={() => setLeftDrawer('none')}
              >
                <X size={12} />
              </button>
            </div>

            {leftDrawer === 'assets' && mediaPool && (
              <div
                style={{
                  padding: '8px 8px 6px',
                  borderBottom: '1px solid var(--border-hairline)',
                }}
              >
                <div className="segmented" style={{ width: '100%' }} role="tablist" aria-label="素材来源切换">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={assetTab === 'project'}
                    className={`seg-btn ${assetTab === 'project' ? 'active' : ''}`}
                    style={{ flex: 1, justifyContent: 'center' }}
                    onClick={() => setAssetTab('project')}
                  >
                    项目资产 ({assets.length})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={assetTab === 'local'}
                    className={`seg-btn ${assetTab === 'local' ? 'active' : ''}`}
                    style={{ flex: 1, justifyContent: 'center' }}
                    onClick={() => setAssetTab('local')}
                  >
                    本地素材 ({mediaPool.items.length})
                  </button>
                </div>
              </div>
            )}

            <div className="otv-drawer-body">
              {leftDrawer === 'add' && (
                <>
                  <div
                    style={{
                      fontSize: 10.5,
                      fontWeight: 600,
                      color: 'var(--ink-tertiary)',
                      padding: '2px 8px 4px',
                      letterSpacing: '0.02em',
                    }}
                  >
                    创作节点
                  </div>
                  {(
                    [
                      { type: 'text', label: '文本 / 脚本', defaultTitle: '文本 / 提示词节点' },
                      { type: 'image', label: '图片生成', defaultTitle: '图片节点' },
                      { type: 'video', label: '视频生成', defaultTitle: '视频节点' },
                      { type: 'audio', label: '音频 / 配音', defaultTitle: '音频 / TTS 节点' },
                      { type: 'script', label: '分镜脚本', defaultTitle: '分镜脚本节点' },
                      { type: 'director', label: 'AI 分镜导演', defaultTitle: 'AI 分镜导演' },
                      { type: 'editor', label: '成片剪辑器', defaultTitle: '成片剪辑器' },
                      { type: 'custom_task', label: 'ComfyUI / OpenAPI', defaultTitle: '外部开放插件节点' },
                      { type: 'group', label: '分组框 (Group)', defaultTitle: '镜头分组' },
                      { type: 'note', label: '便签注释', defaultTitle: '导演便签' },
                    ] as Array<{ type: CanvasNodeType; label: string; defaultTitle: string }>
                  ).map((item) => (
                    <button
                      key={item.type}
                      type="button"
                      className="otv-drawer-item"
                      onClick={() => {
                        void onAddNode({
                          type: item.type,
                          title: item.defaultTitle,
                          subtitle: '点击卡片下方编辑提示词与参数',
                        });
                        setLeftDrawer('none');
                      }}
                    >
                      <NodeIcon type={item.type} size={14} />
                      <span>{item.label}</span>
                    </button>
                  ))}

                  <div
                    style={{
                      marginTop: 8,
                      paddingTop: 8,
                      borderTop: '1px solid var(--border-hairline)',
                    }}
                  >
                    <div
                      style={{
                        fontSize: 10.5,
                        fontWeight: 600,
                        color: 'var(--ink-tertiary)',
                        padding: '0 8px 4px',
                        letterSpacing: '0.02em',
                      }}
                    >
                      专业舞台工具
                    </div>
                    <button
                      type="button"
                      className="otv-drawer-item"
                      onClick={() => {
                        setLeftDrawer('none');
                        onOpen3dStage();
                      }}
                      title="3D 白模机位空间台"
                    >
                      <Box size={14} />
                      <span>3D 机位白模</span>
                    </button>
                    {onOpenCodeMotion && (
                      <button
                        type="button"
                        className="otv-drawer-item"
                        onClick={() => {
                          setLeftDrawer('none');
                          onOpenCodeMotion();
                        }}
                        title="零幻觉代码动效字卡 ($0)"
                      >
                        <Code2 size={14} />
                        <span>动效字卡 $0</span>
                      </button>
                    )}
                  </div>
                </>
              )}

              {leftDrawer === 'assets' &&
                (mediaPool && assetTab === 'local' ? (
                  <MediaPoolPanel mode="drawer" {...mediaPool} />
                ) : assets.length === 0 ? (
                  <div
                    style={{
                      fontSize: 11.5,
                      color: 'var(--ink-tertiary)',
                      padding: '16px 10px',
                      textAlign: 'center',
                      lineHeight: 1.5,
                    }}
                  >
                    暂无项目资产，可在资产库创建角色、场景或道具后拖入画布。
                  </div>
                ) : (
                  assets.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData('application/x-auteur-asset-id', a.id);
                        e.dataTransfer.effectAllowed = 'copy';
                      }}
                      className="otv-drawer-item"
                      onClick={() =>
                        void onAddNode({
                          type: 'image',
                          title: `资产锚点 · ${a.name}`,
                          subtitle: a.role,
                          refId: a.id,
                          ownership: a.ownership,
                          data: {
                            prompt: a.visualAnchor,
                            previewUrl: a.previewUrl,
                            mode: 'character_turnaround',
                            model: 'Nano Banana 3 / Edit',
                            takeHistory: [
                              {
                                id: `ref_${a.id}`,
                                label: 'v1 锁定资产',
                                previewUrl: a.previewUrl,
                                model: 'Locked Asset',
                                costUsd: 0,
                                createdAt: new Date().toISOString(),
                              },
                            ],
                          },
                        })
                      }
                    >
                      {a.previewUrl ? (
                        <img
                          src={a.previewUrl}
                          alt=""
                          style={{ width: 24, height: 24, borderRadius: 6, objectFit: 'cover', flexShrink: 0 }}
                        />
                      ) : (
                        <span
                          style={{
                            width: 24,
                            height: 24,
                            borderRadius: 6,
                            flexShrink: 0,
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontSize: 11,
                            fontWeight: 700,
                            background: 'var(--accent-soft)',
                            color: 'var(--accent)',
                            border: '1px solid var(--border-hairline)',
                          }}
                        >
                          {a.name.slice(0, 1)}
                        </span>
                      )}
                      <div style={{ textAlign: 'left', minWidth: 0, flex: 1 }}>
                        <div style={{ fontWeight: 600, fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {a.name}
                        </div>
                        <div style={{ fontSize: 10.5, color: 'var(--ink-tertiary)' }}>点击或拖入画布</div>
                      </div>
                    </button>
                  ))
                ))}

              {leftDrawer === 'nodes' &&
                ((episode.canvasNodes || []).length === 0 ? (
                  <div
                    style={{
                      fontSize: 11.5,
                      color: 'var(--ink-tertiary)',
                      padding: '16px 10px',
                      textAlign: 'center',
                      lineHeight: 1.5,
                    }}
                  >
                    画布暂无图层，点击「添加」创建节点。
                  </div>
                ) : (
                  (episode.canvasNodes || []).map((n) => {
                    const linkedShot = n.refId ? shotsById.get(n.refId) : undefined;
                    const isLocked = (linkedShot?.ownership ?? n.ownership) === 'locked';
                    return (
                      <div
                        key={n.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 4,
                        }}
                      >
                        <button
                          type="button"
                          className="otv-drawer-item"
                          style={{ flex: 1, minWidth: 0 }}
                          onClick={() => {
                            setCenter(n.x + 160, n.y + 100, { zoom: 0.9, duration: 350 });
                            setRfNodes((prev) => prev.map((x) => ({ ...x, selected: x.id === n.id })));
                          }}
                        >
                          <NodeIcon type={n.type} size={13} />
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {n.title}
                          </span>
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon btn-sm"
                          style={{
                            width: 26,
                            height: 26,
                            padding: 0,
                            flexShrink: 0,
                            color: isLocked ? 'var(--status-locked)' : 'var(--ink-tertiary)',
                          }}
                          title={isLocked ? '已锁定（点击解锁）' : '点击锁定节点'}
                          aria-label={isLocked ? `解锁 ${n.title}` : `锁定 ${n.title}`}
                          onClick={() => void handleToggleNodeLock(n, linkedShot)}
                        >
                          {isLocked ? <Lock size={12} /> : <Unlock size={12} />}
                        </button>
                      </div>
                    );
                  })
                ))}
            </div>
          </div>
        )}

        {/* Main Infinite Canvas Stage (OpenTV `.otv-flow-wrap` contract) */}
        <div
          ref={stageRef}
          className={`otv-flow-wrap ${effectivePanMode ? 'otv-space-panning' : ''}`}
          data-lod="full"
          data-connect-channel={activeConnect?.channel ?? undefined}
          data-connecting={activeConnect ? 'true' : undefined}
          data-draft-connecting={quickConnect?.origin === 'drag-blank' ? 'true' : undefined}
          onDoubleClick={(e) => {
            const el = e.target as HTMLElement;
            if (
              el.closest(
                '.react-flow__node, .otv-prompt-dock, .otv-context-menu, .canvas-dock, .canvas-hud-pill, .otv-minimal-hud, .otv-empty-canvas-box, .otv-multiselect-bar'
              )
            ) {
              return;
            }
            openSpawnPickerAt(e.clientX, e.clientY);
          }}
        >
          <ReactFlow<Node<FlowNodePayload>, Edge<CustomEdgePayload>>
            nodes={rfNodes}
            edges={rfEdges}
            nodeTypes={NODE_TYPES}
            edgeTypes={EDGE_TYPES}
            onlyRenderVisibleElements
            connectionLineComponent={FlowingConnectionLine}
            connectionRadius={46}
            connectOnClick={false}
            connectionDragThreshold={5}
            isValidConnection={handleIsValidConnection}
            onNodesChange={onNodesChangeBase}
            onEdgesChange={onEdgesChange}
            onNodeDragStart={handleNodeDragStart}
            onNodeDrag={handleNodeDrag}
            onNodeDragStop={handleNodeDragStop}
            snapToGrid={false}
            onConnect={handleConnect}
            onConnectStart={handleConnectStart}
            onConnectEnd={handleConnectEnd}
            edgesReconnectable
            reconnectRadius={20}
            onReconnect={handleReconnect}
            onReconnectStart={() => dismissMenus()}
            onInit={(inst) => syncStageLod(inst.getViewport().zoom)}
            onMove={(_evt, viewport) => syncStageLod(viewport.zoom)}
            onMoveStart={(evt) => {
              if (evt) dismissFloatingMenus();
            }}
            onPaneContextMenu={handlePaneContextMenu}
            onPaneClick={() => dismissMenus()}
            onNodeClick={(_evt, clickedNode) => {
              const rect = stageRef.current?.getBoundingClientRect();
              if (!rect) return;
              const vp = getViewport();
              const nodeW = clickedNode.measured?.width || 280;
              const nodeH = clickedNode.measured?.height || 200;
              const centerX = vp.x + (clickedNode.position.x + nodeW / 2) * vp.zoom;
              const bottomY = vp.y + (clickedNode.position.y + nodeH) * vp.zoom;
              const dockHalfW = 224;
              const dockH = 210;
              let nextX = vp.x;
              let nextY = vp.y;
              if (centerX + dockHalfW > rect.width - 16) {
                nextX -= centerX + dockHalfW - (rect.width - 16);
              } else if (centerX - dockHalfW < 76) {
                nextX += 76 - (centerX - dockHalfW);
              }
              if (bottomY + dockH > rect.height - 64) {
                nextY -= bottomY + dockH - (rect.height - 64);
              }
              if (nextX !== vp.x || nextY !== vp.y) {
                reactFlow.setViewport({ x: nextX, y: nextY, zoom: vp.zoom }, { duration: 220 });
              }
            }}
            onMoveEnd={() => {
              if (zoomSyncTimerRef.current !== null) {
                window.clearTimeout(zoomSyncTimerRef.current);
                zoomSyncTimerRef.current = null;
              }
              const curZoom = getZoom();
              syncStageLod(curZoom);
              const pct = Math.round(curZoom * 100);
              setZoomPct((prev) => (prev === pct ? prev : pct));
            }}
            onSelectionChange={handleSelectionChange}
            panOnDrag={effectivePanMode ? true : [1, 2]}
            selectionOnDrag={!effectivePanMode}
            selectionMode={SelectionMode.Partial}
            nodesDraggable
            nodesConnectable
            elementsSelectable
            multiSelectionKeyCode="Shift"
            zoomOnScroll={false}
            panOnScroll={false}
            zoomOnPinch={false}
            zoomOnDoubleClick={false}
            fitView
            fitViewOptions={{ padding: 0.22, maxZoom: 0.95 }}
            minZoom={0.18}
            maxZoom={2.4}
            proOptions={{ hideAttribution: true }}
          >
            <Background variant={BackgroundVariant.Dots} gap={22} size={1.1} />
            {showMiniMap && (
              <MiniMap
                pannable
                zoomable
                style={{ borderRadius: 12, border: '1px solid var(--border-strong)' }}
              />
            )}

            {/* Persistent Draft Wire inside ViewportPortal (OpenTV Signature!) */}
            {quickConnect?.origin === 'drag-blank' && quickConnect.draftLine && quickConnectDraftPath && (
              <ViewportPortal>
                <svg
                  className="otv-pending-connection-layer"
                  data-testid="quick-connect-draft-line"
                  data-channel={quickConnect.channel}
                  aria-hidden="true"
                >
                  <path
                    className={`otv-pending-connection-path otv-edge-ch-${quickConnect.channel}`}
                    d={quickConnectDraftPath}
                  />
                  <circle
                    className={`otv-pending-connection-dot otv-edge-ch-${quickConnect.channel}`}
                    cx={quickConnect.draftLine.toX}
                    cy={quickConnect.draftLine.toY}
                    r={4}
                  />
                </svg>
              </ViewportPortal>
            )}

            {/* Zero-rerender 60fps Smart Magnetic Alignment Helper Lines (direct SVG DOM refs) */}
            <svg className="otv-snap-guides-svg" aria-hidden="true">
              <line
                ref={guideXRef}
                x1={0}
                y1={0}
                x2={0}
                y2="100%"
                stroke="#ff375f"
                strokeWidth={1.2}
                strokeDasharray="4 4"
                style={{ display: 'none' }}
              />
              <line
                ref={guideYRef}
                x1={0}
                y1={0}
                x2="100%"
                y2={0}
                stroke="#ff375f"
                strokeWidth={1.2}
                strokeDasharray="4 4"
                style={{ display: 'none' }}
              />
            </svg>

            {/* Minimal Top-Left HUD Pill: Optional View Switcher + Compact Consistency Lock (+ Zen quick jump) */}
            <Panel position="top-left" style={{ margin: '10px 0 0 12px' }}>
              <div className="canvas-hud-pill otv-minimal-hud">
                {viewSwitcher}
                <button
                  type="button"
                  className={`btn btn-sm ${lock.locked ? 'btn-primary' : ''}`}
                  style={{ height: 22, padding: '0 8px', fontSize: 11 }}
                  title={lock.locked ? '一致性锁已开启（点击关闭）' : '一致性锁已关闭（点击开启）'}
                  onClick={() => void onSetConsistencyLock({ ...lock, locked: !lock.locked })}
                >
                  <ShieldCheck size={11} />
                  一致性锁 {lock.locked ? 'ON' : 'OFF'}
                </button>
                {onToggleSandboxMode && (
                  <button
                    type="button"
                    data-testid="canvas-sandbox-toggle"
                    className={`btn btn-sm ${sandboxMode ? 'btn-primary' : ''}`}
                    style={{
                      height: 22,
                      padding: '0 8px',
                      fontSize: 11,
                      ...(sandboxMode ? { background: '#10b981', borderColor: '#10b981', color: '#fff' } : {}),
                    }}
                    title={
                      sandboxMode
                        ? '沙盒演练已开启：未配模型 Key 时用本机 FFmpeg / 故事板帧 $0 跑通全链路'
                        : '开启沙盒演练：无需 API Key 即可端到端试跑生图、生视频、抽尾帧与配音全流程'
                    }
                    onClick={() => void onToggleSandboxMode()}
                  >
                    <FlaskConical size={11} />
                    沙盒演练 {sandboxMode ? 'ON' : 'OFF'}
                  </button>
                )}
                {zenMode && onNavigateSection && (
                  <div className="zen-workflow-jumps">
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ height: 22, padding: '0 8px', fontSize: 11 }}
                      onClick={() => onNavigateSection('studio')}
                    >
                      <Film size={11} />
                      导演台
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ height: 22, padding: '0 8px', fontSize: 11 }}
                      onClick={() => onNavigateSection('timeline')}
                    >
                      剪辑台
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ height: 22, padding: '0 8px', fontSize: 11 }}
                      onClick={() => onNavigateSection('home')}
                    >
                      创作中心
                    </button>
                  </div>
                )}
              </div>
            </Panel>

            {/* Minimal Top-Right HUD Pill: Quick Export, Zen Focus Mode */}
            <Panel position="top-right" style={{ margin: '10px 12px 0 0' }}>
              <div className="canvas-hud-pill otv-minimal-hud" style={{ gap: 6, padding: '4px 6px' }}>
                <div ref={exportMenuRef} className="otv-quick-export-wrap" style={{ position: 'relative' }}>
                  <button
                    type="button"
                    className="btn btn-sm otv-quick-export-trigger"
                    disabled={Boolean(exportingFormat)}
                    onClick={(e) => {
                      e.stopPropagation();
                      setExportMenuOpen((v) => !v);
                    }}
                  >
                    <Download size={12} />
                    {exportingFormat
                      ? exportingFormat === 'images'
                        ? '导出图片中…'
                        : exportingFormat === 'audio'
                          ? '导出音频中…'
                          : '合成 MP4 中…'
                      : '直出导出'}
                    <ChevronDown size={11} />
                  </button>
                  {exportMenuOpen && (
                    <div
                      className="otv-context-menu otv-quick-export-menu"
                      role="menu"
                      style={{
                        top: 'calc(100% + 6px)',
                        right: 0,
                        left: 'auto',
                        width: 204,
                        maxHeight: 'min(320px, calc(100vh - 96px))',
                        overflowY: 'auto',
                      }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        role="menuitem"
                        className="otv-menu-item"
                        onClick={() => void handleQuickExportAction('images')}
                      >
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                          <ImageIcon size={13} />
                          导出图片
                        </span>
                        <span className="mono" style={{ fontSize: 10, opacity: 0.65 }}>素材包</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="otv-menu-item"
                        onClick={() => void handleQuickExportAction('audio')}
                      >
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                          <Volume2 size={13} />
                          导出音频
                        </span>
                        <span className="mono" style={{ fontSize: 10, opacity: 0.65 }}>MP3/WAV</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="otv-menu-item"
                        onClick={() => void handleQuickExportAction('ffmpeg')}
                      >
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                          <Film size={13} />
                          导出成片 MP4
                        </span>
                        <span className="mono" style={{ fontSize: 10, opacity: 0.65 }}>FFmpeg</span>
                      </button>
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  className={`btn btn-sm ${zenMode ? 'btn-primary' : ''}`}
                  title={zenMode ? '退出专注画布 (Ctrl+\\)' : '专注画布 (Ctrl+\\)'}
                  aria-pressed={Boolean(zenMode)}
                  onClick={() => onToggleZenMode?.()}
                >
                  {zenMode ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
                  {zenMode ? '退出专注' : '专注画布'}
                </button>
              </div>
            </Panel>

            {/* Bottom-Left Pro Control Strip */}
            <Panel position="bottom-left" style={{ marginLeft: 12, marginBottom: 14, zIndex: 30 }}>
              <div className="canvas-dock" style={{ position: 'static', transform: 'none', maxWidth: 'none', overflow: 'visible' }}>
                <button
                  type="button"
                  className={`btn btn-icon btn-sm ${toolMode === 'pan' ? 'btn-primary' : ''}`}
                  title="抓手平移模式 (H / 按住 Space)：左键空白处自由拖动画布"
                  onClick={() => setToolMode('pan')}
                >
                  <Hand size={13} />
                </button>
                <button
                  type="button"
                  className={`btn btn-icon btn-sm ${toolMode === 'box' ? 'btn-primary' : ''}`}
                  title="框选多节点模式 (V)：左键拉框多选并成组拖动"
                  onClick={() => setToolMode('box')}
                >
                  <MousePointer2 size={13} />
                </button>
                <button
                  type="button"
                  className={`btn btn-icon btn-sm ${snapEnabled ? 'btn-primary' : ''}`}
                  title={`智能磁吸对齐参考线 (S)：${snapEnabled ? '已开启' : '已关闭'}`}
                  onClick={() => setSnapEnabled((v) => !v)}
                >
                  <Magnet size={13} />
                </button>

                <span className="dock-divider" />

                <button
                  type="button"
                  className="btn btn-icon btn-sm otv-history-btn"
                  title="撤销 (Ctrl+Z)"
                  aria-label="撤销"
                  disabled={!canUndo || !onUndo}
                  onClick={() => void onUndo?.()}
                >
                  <Undo2 size={13} />
                </button>
                <button
                  type="button"
                  className="btn btn-icon btn-sm otv-history-btn"
                  title="重做 (Ctrl+Shift+Z / Ctrl+Y)"
                  aria-label="重做"
                  disabled={!canRedo || !onRedo}
                  onClick={() => void onRedo?.()}
                >
                  <Redo2 size={13} />
                </button>

                <span className="dock-divider" />

                <button
                  type="button"
                  className="btn btn-icon btn-sm"
                  title="适应画布视图 (Ctrl+0)"
                  onClick={() => void fitView({ padding: 0.2, duration: 300 })}
                >
                  <Focus size={13} />
                </button>
                <button
                  type="button"
                  className="btn btn-icon btn-sm"
                  title="自动整理 6 列工业布局 (Shift+L)"
                  onClick={() => void onAutoLayout()}
                >
                  <LayoutGrid size={13} />
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${showMiniMap ? 'btn-primary' : ''}`}
                  style={{ height: 26, padding: '0 8px', fontSize: 11 }}
                  title={showMiniMap ? '隐藏画布缩略图' : '显示画布缩略图'}
                  aria-pressed={showMiniMap}
                  onClick={() => setShowMiniMap((v) => !v)}
                >
                  <MapIcon size={12} />
                  缩略图
                </button>

                <AppleSelect
                  className="otv-mini-select mono"
                  style={{ padding: '3px 6px', fontSize: 11 }}
                  value={String(zoomPct)}
                  onChange={(val) => {
                    const v = Number(val);
                    if (v === 0) void fitView({ padding: 0.2, duration: 280 });
                    else void zoomTo(v / 100, { duration: 220 });
                  }}
                >
                  {![50, 75, 100, 125].includes(zoomPct) && (
                    <option value={String(zoomPct)}>{zoomPct}%</option>
                  )}
                  <option value="50">50%</option>
                  <option value="75">75%</option>
                  <option value="100">100%</option>
                  <option value="125">125%</option>
                  <option value="0">适配全图</option>
                </AppleSelect>

                <span className="dock-divider" />

                <button type="button" className="btn btn-sm btn-primary" onClick={() => void onRunAll()}>
                  <Play size={11} />
                  运行全部
                </button>
              </div>
            </Panel>
          </ReactFlow>

          {/* OpenTV Empty Canvas Onboarding Overlay */}
          {(episode.canvasNodes || []).length === 0 && (
            <div className="otv-empty-canvas-overlay">
              <div className="otv-empty-canvas-box">
                <div className="otv-empty-hint-pill">
                  <Sparkles size={13} />
                  <span>双击画布创建节点，或拖入素材</span>
                </div>
                <div className="otv-empty-cards-4">
                  {EMPTY_CANVAS_CARDS.map((card) => (
                    <button
                      key={card.type}
                      type="button"
                      className="otv-empty-card"
                      onClick={() => void handleCreateFromEmpty(card)}
                    >
                      <span className="otv-empty-card-icon">
                        <NodeIcon type={card.type} size={20} />
                      </span>
                      <span className="otv-empty-card-title">{card.label}</span>
                      <span className="otv-empty-card-desc">{card.desc}</span>
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="otv-empty-ai-btn"
                  onClick={() => onAskAgentBuildCanvas?.()}
                >
                  ✨ 让右侧 AI 导演帮你搭画布
                </button>
              </div>
            </div>
          )}

          {/* OpenTV Multi-Select Floating Action Bar */}
          {selectedRfNodes.length >= 2 && (
            <div
              className="otv-multiselect-bar nowheel"
              role="toolbar"
              aria-label="多选节点操作栏"
              onMouseDown={(e) => e.stopPropagation()}
            >
              <span className="otv-multiselect-badge">
                已选 {selectedRfNodes.length} 个节点
              </span>
              <span className="otv-multiselect-sep" />
              <button
                type="button"
                className="otv-multiselect-btn"
                title="左对齐"
                onClick={() => void handleAlignLeft()}
              >
                <AlignStartVertical size={13} />
                <span>左对齐</span>
              </button>
              <button
                type="button"
                className="otv-multiselect-btn"
                title="顶对齐"
                onClick={() => void handleAlignTop()}
              >
                <AlignStartHorizontal size={13} />
                <span>顶对齐</span>
              </button>
              <button
                type="button"
                className="otv-multiselect-btn"
                title="水平等距分布"
                onClick={() => void handleDistributeHorizontally()}
              >
                <AlignHorizontalDistributeCenter size={13} />
                <span>水平等距</span>
              </button>
              <span className="otv-multiselect-sep" />
              <button
                type="button"
                className="otv-multiselect-btn"
                title="打组：将选中节点包进分组框一起拖动与整组运行 (Ctrl+G)"
                onClick={() => void handleGroupSelected()}
              >
                <FolderPlus size={13} />
                <span>打组</span>
              </button>
              <button
                type="button"
                className="otv-multiselect-btn otv-multiselect-primary"
                title="按顺序批量运行所选节点"
                onClick={() => void handleBatchRun()}
              >
                <Play size={12} />
                <span>批量运行</span>
              </button>
              <button
                type="button"
                className="otv-multiselect-btn"
                title="批量复制所选节点 (Ctrl+D)"
                onClick={() => void handleBatchDuplicate()}
              >
                <Copy size={13} />
                <span>批量复制</span>
              </button>
              <button
                type="button"
                className="otv-multiselect-btn otv-multiselect-danger"
                title="删除所选节点及连线 (Del)"
                onClick={() => void handleBatchDelete()}
              >
                <Trash2 size={13} />
                <span>删除选中</span>
              </button>
              <span className="otv-multiselect-sep" />
              <button
                type="button"
                className="otv-multiselect-close"
                title="取消多选"
                aria-label="取消多选"
                onClick={handleClearSelection}
              >
                <X size={13} />
              </button>
            </div>
          )}

          {canvasDropActive && (
            <div className="otv-canvas-drop-banner">
              <Upload size={22} />
              <span>松手将本地图片 / 视频 / 音频直接创建为画布节点</span>
            </div>
          )}

          {/* OpenTV QuickConnectMenu — Dual Direction (Left = Upstream, Right = Downstream) */}
          {quickConnect && quickConnectPos && (
            <div
              className="otv-context-menu otv-quick-connect-menu"
              data-testid="quick-connect-menu"
              data-direction={quickConnect.direction}
              style={{
                left: quickConnectPos.left,
                top: quickConnectPos.top,
                maxHeight: 'calc(100% - 24px)',
                overflowY: 'auto',
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="otv-menu-header">
                {quickConnect.direction === 'upstream' ? '← 添加上游参考节点' : '→ 引用该节点生成'}
              </div>
              {SPAWN_MENU_ITEMS.map((item) => (
                <button
                  key={item.type}
                  type="button"
                  className="otv-menu-item"
                  onClick={() => void handleQuickConnectSelect(item)}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <NodeIcon type={item.type} size={14} />
                    {item.label}
                  </span>
                  {item.badge && <span className="otv-new-badge">{item.badge}</span>}
                </button>
              ))}
            </div>
          )}

          {/* Pane Right-Click / Double-Click Spawn Menu */}
          {spawnMenu && spawnMenuPos && (
            <div
              className="otv-context-menu otv-spawn-menu"
              data-testid="canvas-spawn-menu"
              style={{
                left: spawnMenuPos.left,
                top: spawnMenuPos.top,
                maxHeight: 'calc(100% - 24px)',
                overflowY: 'auto',
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="otv-menu-header">在此位置创建节点</div>
              {SPAWN_MENU_ITEMS.map((item) => (
                <button
                  key={item.type}
                  type="button"
                  className="otv-menu-item"
                  onClick={() => void handleSpawnMenuSelect(item)}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <NodeIcon type={item.type} size={14} />
                    {item.label}
                  </span>
                  {item.badge && <span className="otv-new-badge">{item.badge}</span>}
                </button>
              ))}
              <div className="otv-menu-sep" />
              <button
                type="button"
                className="otv-menu-item"
                onClick={() => {
                  setSpawnMenu(null);
                  void onAutoLayout();
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <LayoutGrid size={13} />
                  自动整理布局
                </span>
                <span className="mono" style={{ fontSize: 10.5, opacity: 0.6 }}>⇧L</span>
              </button>
              <button
                type="button"
                className="otv-menu-item"
                onClick={() => {
                  setSpawnMenu(null);
                  void fitView({ padding: 0.2, duration: 300 });
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <Focus size={13} />
                  适应画布视图
                </span>
                <span className="mono" style={{ fontSize: 10.5, opacity: 0.6 }}>⌘0</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </CanvasInteractionContext.Provider>
    </CanvasResourcesContext.Provider>
    </CanvasActionsContext.Provider>
  );
};

export const DirectorCanvas: React.FC<Props> = (props) => (
  <ReactFlowProvider>
    <DirectorCanvasInner {...props} />
  </ReactFlowProvider>
);
