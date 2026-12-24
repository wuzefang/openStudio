import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Coins,
  Copy,
  Cpu,
  Database,
  Download,
  ExternalLink,
  FileText,
  Film,
  FolderOpen,
  HardDrive,
  History,
  Image as ImageIcon,
  Layers,
  Link2,
  Loader2,
  Music,
  Pencil,
  Play,
  Plug,
  Plus,
  RefreshCw,
  Save,
  Server,
  ShieldCheck,
  Sliders,
  Sparkles,
  Star,
  Tag,
  Terminal,
  Trash2,
  Video,
  Wifi,
  X,
  Zap,
} from 'lucide-react';
import type { AgentConnector, McpManifest, PluginAdapter } from '../types';
import { QuickProviderSetup } from './QuickProviderSetup';
import { AppleSelect } from './AppleSelect';
import type { LocalCliAgentInfo } from './DirectorAgentPanel';

type MediaChannel = 'image' | 'video' | 'audio' | 'comfyui';
type CustomModelProtocol = 'openai_compat' | 'custom_http' | 'comfyui' | 'async_poll';
type ExportDeliverableFormat =
  | 'ffmpeg'
  | 'images'
  | 'audio'
  | 'jianying'
  | 'fcpxml'
  | 'bible_pack';

interface MediaChannelState {
  provider: string;
  baseUrl: string;
  apiKey: string;
  hasApiKey?: boolean;
  apiKeyMasked?: string;
  model: string;
  voice?: string;
}

interface ComfyUiState {
  baseUrl: string;
  defaultImageWorkflowJson: string;
  defaultVideoWorkflowJson: string;
}

interface ChannelFormState {
  id: string;
  name: string;
  protocol: CustomModelProtocol;
  baseUrl: string;
  authHeaderName: string;
  authPrefix: string;
  apiKey: string;
  hasApiKey?: boolean;
  apiKeyMasked?: string;
  enabled: boolean;
  note: string;
}

interface CustomModelFormState {
  id: string;
  name: string;
  channelId: string;
  categories: string[];
  protocol: CustomModelProtocol;
  endpointUrl: string;
  pollUrlTemplate: string;
  authHeaderName: string;
  authPrefix: string;
  apiKey: string;
  hasApiKey?: boolean;
  apiKeyMasked?: string;
  modelId: string;
  requestTemplateJson: string;
  resultUrlPath: string;
  taskIdPath: string;
  costPerUnit: string;
  modesText: string;
  note: string;
}

interface ChannelPreset {
  id: string;
  label: string;
  defaults: Omit<ChannelFormState, 'id' | 'apiKey' | 'hasApiKey' | 'apiKeyMasked' | 'enabled'>;
}

interface CustomModelPreset {
  id: string;
  label: string;
  badge: string;
  summary: string;
  defaults: Omit<CustomModelFormState, 'id' | 'channelId' | 'apiKey' | 'hasApiKey' | 'apiKeyMasked'>;
}

interface TestResult {
  ok: boolean;
  latencyMs?: number;
  detail?: string;
  error?: string;
}

interface FallbackClientSpec {
  id: AgentConnector;
  key: string;
  title: string;
  subtitle: string;
  protocol: string;
  httpConfig: (mcpHttpUrl: string) => string;
  stdioConfig: () => string;
  cliExample: string;
}

const STANDARD_CATEGORIES = [
  { id: 'image', label: '图片', short: '图' },
  { id: 'video', label: '视频', short: '视' },
  { id: 'audio', label: '音频 / TTS', short: '音' },
  { id: 'llm', label: 'LLM 对话', short: 'LLM' },
  { id: 'lipsync', label: '口型同步', short: '口型' },
  { id: 'upscale', label: '超分增强', short: '超分' },
  { id: '3d', label: '3D / 白模', short: '3D' },
] as const;

const DEFAULT_PRIMARY_CATEGORIES = ['image', 'video', 'audio', 'llm'] as const;

const TEMPLATE_PLACEHOLDERS = [
  '{{prompt}}',
  '{{model}}',
  '{{aspectRatio}}',
  '{{durationSec}}',
  '{{imageUrl}}',
  '{{audioUrl}}',
  '{{voice}}',
] as const;

const CHANNEL_PRESETS: ChannelPreset[] = [
  {
    id: 'ch_openai_relay',
    label: 'OpenAI / 中转站',
    defaults: {
      name: 'OpenAI / OneAPI 中转站',
      protocol: 'openai_compat',
      baseUrl: 'https://api.openai.com/v1',
      authHeaderName: 'Authorization',
      authPrefix: 'Bearer ',
      note: '同渠道可挂载多个生图 / 语音 / 视频 / LLM 模型，共享 Key',
    },
  },
  {
    id: 'ch_video_gateway',
    label: '即梦 / 可灵 / Seedance',
    defaults: {
      name: '即梦 / Seedance 视频网关',
      protocol: 'async_poll',
      baseUrl: 'https://your-gateway.example.com/v1',
      authHeaderName: 'Authorization',
      authPrefix: 'Bearer ',
      note: '异步视频提交 + 轮询网关，挂载多款视频模型',
    },
  },
  {
    id: 'ch_fal',
    label: 'Fal.ai / Replicate',
    defaults: {
      name: 'Fal.ai Queue 渠道',
      protocol: 'async_poll',
      baseUrl: 'https://queue.fal.run',
      authHeaderName: 'Authorization',
      authPrefix: 'Key ',
      note: 'Fal 队列网关（Authorization: Key <key>）',
    },
  },
  {
    id: 'ch_comfyui',
    label: '本地 ComfyUI',
    defaults: {
      name: '本地 ComfyUI GPU',
      protocol: 'comfyui',
      baseUrl: 'http://127.0.0.1:8188',
      authHeaderName: 'Authorization',
      authPrefix: '',
      note: '本机免 Key 直连，零抽成运行任意 Flux / Wan / SDXL 工作流',
    },
  },
  {
    id: 'ch_elevenlabs',
    label: 'ElevenLabs / 音频',
    defaults: {
      name: 'ElevenLabs / 音频渠道',
      protocol: 'custom_http',
      baseUrl: 'https://api.elevenlabs.io/v1',
      authHeaderName: 'xi-api-key',
      authPrefix: '',
      note: '自定义头 xi-api-key 鉴权，适配配音 / SFX / 音乐接口',
    },
  },
];

const CUSTOM_MODEL_PRESETS: CustomModelPreset[] = [
  {
    id: 'openai_compat',
    label: 'OpenAI 兼容生图/生音',
    badge: '同步 REST',
    summary: '适配任意 OneAPI / NewAPI / 中转站生图或 TTS 语音端点',
    defaults: {
      name: 'OpenAI 兼容生图模型',
      categories: ['image'],
      protocol: 'openai_compat',
      endpointUrl: '/images/generations',
      pollUrlTemplate: '',
      authHeaderName: 'Authorization',
      authPrefix: 'Bearer ',
      modelId: 'gpt-image-1',
      requestTemplateJson: JSON.stringify(
        {
          model: '{{model}}',
          prompt: '{{prompt}}',
          n: 1,
          size: '1024x1024',
        },
        null,
        2
      ),
      resultUrlPath: 'data.0.url',
      taskIdPath: '',
      costPerUnit: '0.02',
      modesText: 'text-to-image, multi_ref_i2i',
      note: 'OpenAI 协议生图/生音中转',
    },
  },
  {
    id: 'async_video_gateway',
    label: '异步视频任务 API（即梦/可灵/Seedance 网关）',
    badge: '提交 + 轮询',
    summary: '先 POST 提交拿到 task_id，再自动轮询拉取成片 MP4',
    defaults: {
      name: '即梦 / Seedance 视频模型',
      categories: ['video'],
      protocol: 'async_poll',
      endpointUrl: 'https://your-gateway.example.com/v1/videos/generations',
      pollUrlTemplate: 'https://your-gateway.example.com/v1/videos/generations/{{taskId}}',
      authHeaderName: 'Authorization',
      authPrefix: 'Bearer ',
      modelId: 'seedance-2.0-pro',
      requestTemplateJson:
        '{\n  "model": "{{model}}",\n  "prompt": "{{prompt}}",\n  "aspect_ratio": "{{aspectRatio}}",\n  "duration": {{durationSec}},\n  "image_url": "{{imageUrl}}"\n}',
      resultUrlPath: 'data.video_url',
      taskIdPath: 'data.task_id',
      costPerUnit: '0.05',
      modesText: 'image-to-video, text-to-video',
      note: '支持即梦 / 可灵 / Seedance / MiniMax 等异步视频中转',
    },
  },
  {
    id: 'fal_replicate',
    label: 'Fal / Replicate 通用 REST',
    badge: 'Queue API',
    summary: '适配 Fal.ai Queue (Key 鉴权) 或 Replicate Predictions REST',
    defaults: {
      name: 'Fal Flux Pro',
      categories: ['image'],
      protocol: 'async_poll',
      endpointUrl: 'https://queue.fal.run/fal-ai/flux-pro/v1.1',
      pollUrlTemplate: 'https://queue.fal.run/fal-ai/flux-pro/requests/{{taskId}}',
      authHeaderName: 'Authorization',
      authPrefix: 'Key ',
      modelId: 'fal-ai/flux-pro/v1.1',
      requestTemplateJson: JSON.stringify(
        {
          prompt: '{{prompt}}',
          aspect_ratio: '{{aspectRatio}}',
          image_url: '{{imageUrl}}',
        },
        null,
        2
      ),
      resultUrlPath: 'images.0.url',
      taskIdPath: 'request_id',
      costPerUnit: '0.04',
      modesText: 'text-to-image, multi_ref_i2i',
      note: 'Fal Queue / Replicate 通用队列接口',
    },
  },
  {
    id: 'local_comfy_webhook',
    label: '本地 ComfyUI / 自定义 Webhook',
    badge: '本地零抽成',
    summary: '直连本机 ComfyUI API Workflow 或自建 Python/FastAPI 服务',
    defaults: {
      name: '本地 Wan2.2 / ComfyUI',
      categories: ['video'],
      protocol: 'comfyui',
      endpointUrl: 'http://127.0.0.1:8188/prompt',
      pollUrlTemplate: '',
      authHeaderName: 'Authorization',
      authPrefix: '',
      modelId: 'wan2.2-local',
      requestTemplateJson: JSON.stringify(
        {
          '6': {
            class_type: 'CLIPTextEncode',
            inputs: {
              text: '{{prompt}}',
              clip: ['4', 1],
            },
          },
        },
        null,
        2
      ),
      resultUrlPath: 'output.0',
      taskIdPath: 'prompt_id',
      costPerUnit: '0',
      modesText: 'image-to-video, text-to-video',
      note: '本机 GPU ComfyUI 工作流或局域网 Webhook',
    },
  },
];

const EMPTY_CHANNEL_FORM: ChannelFormState = {
  id: '',
  name: '',
  protocol: 'openai_compat',
  baseUrl: 'https://api.openai.com/v1',
  authHeaderName: 'Authorization',
  authPrefix: 'Bearer ',
  apiKey: '',
  hasApiKey: false,
  apiKeyMasked: '',
  enabled: true,
  note: '',
};

const EMPTY_CUSTOM_FORM: CustomModelFormState = {
  id: '',
  name: '',
  channelId: '',
  categories: ['image'],
  protocol: 'openai_compat',
  endpointUrl: '',
  pollUrlTemplate: '',
  authHeaderName: 'Authorization',
  authPrefix: 'Bearer ',
  apiKey: '',
  hasApiKey: false,
  apiKeyMasked: '',
  modelId: '',
  requestTemplateJson: JSON.stringify(
    {
      model: '{{model}}',
      prompt: '{{prompt}}',
      aspect_ratio: '{{aspectRatio}}',
    },
    null,
    2
  ),
  resultUrlPath: 'data.0.url',
  taskIdPath: '',
  costPerUnit: '0',
  modesText: 'text-to-image',
  note: '',
};

const FALLBACK_MCP_CLIENTS: FallbackClientSpec[] = [
  {
    id: 'claude_code',
    key: 'claude_code',
    title: 'Claude Code',
    subtitle: '终端 Coding Agent 标准 MCP 直连，与你在同一画布人机同权协作',
    protocol: 'MCP 2025-03-26',
    httpConfig: (url) =>
      `claude mcp add --transport http auteur ${url}\n# 然后直接说：“读取 workspace_overview，为我生成 3 张海报变体并连线成短片”`,
    stdioConfig: () =>
      `claude mcp add --transport stdio auteur -- node server/mcp-stdio.mjs\n# Stdio 自动桥接本地运行的 Auteur Core (http://127.0.0.1:4789/mcp)`,
    cliExample: `node server/cli.mjs image "新中式冰滴茶微距棚拍海报" --json`,
  },
  {
    id: 'codex',
    key: 'codex',
    title: 'OpenAI Codex',
    subtitle: '自由编排多模态画布、资产库、音轨与批量交付导出',
    protocol: 'MCP Streamable HTTP / Stdio',
    httpConfig: (url) => `# ~/.codex/config.toml\n[mcp_servers.auteur]\nurl = "${url}"`,
    stdioConfig: () =>
      `# ~/.codex/config.toml\n[mcp_servers.auteur]\ncommand = "node"\nargs = ["server/mcp-stdio.mjs"]`,
    cliExample: `node server/cli.mjs call workspace_overview '{}' --json`,
  },
  {
    id: 'agy',
    key: 'agy',
    title: 'Antigravity (AGY)',
    subtitle: '标准 MCP 协议全套原子工具接入，共享画布状态、定稿锁与 Co-pilot 审批',
    protocol: 'MCP Streamable HTTP / Stdio',
    httpConfig: (url) =>
      JSON.stringify(
        {
          mcpServers: {
            auteur: {
              serverUrl: url,
            },
          },
        },
        null,
        2
      ),
    stdioConfig: () =>
      JSON.stringify(
        {
          mcpServers: {
            auteur: {
              command: 'node',
              args: ['server/mcp-stdio.mjs'],
            },
          },
        },
        null,
        2
      ),
    cliExample: `node server/cli.mjs status --json`,
  },
  {
    id: 'cursor',
    key: 'cursor',
    title: 'Cursor / Windsurf',
    subtitle: 'IDE 内边改脚本/Prompt 边实时刷新 Auteur 无限画布与多轨剪辑',
    protocol: 'MCP + Live FS Watch',
    httpConfig: (url) =>
      JSON.stringify(
        {
          mcpServers: {
            'auteur-studio': {
              url,
            },
          },
        },
        null,
        2
      ),
    stdioConfig: () =>
      JSON.stringify(
        {
          mcpServers: {
            'auteur-studio': {
              command: 'node',
              args: ['server/mcp-stdio.mjs'],
            },
          },
        },
        null,
        2
      ),
    cliExample: `node server/cli.mjs export mp4 --json`,
  },
];

const DEFAULT_LOCAL_CLI_AGENTS: LocalCliAgentInfo[] = [
  {
    id: 'agy',
    modelId: 'local-agent:agy',
    name: 'Antigravity',
    cli: 'agy',
    bin: null,
    installed: false,
    supportsNodeText: true,
    description: 'Google Antigravity 本机 Coding Agent，支持零 Key 直调画布文本节点、右侧导演大脑与 MCP 全套工具操控。',
    costLabel: '$0',
    latencyHint: '本机直连 · 3~12s',
    mcpConfigPath: null,
    mcpConnected: false,
  },
  {
    id: 'claude',
    modelId: 'local-agent:claude',
    name: 'Claude Code',
    cli: 'claude',
    bin: null,
    installed: false,
    supportsNodeText: true,
    description: 'Anthropic Claude Code CLI，复用已登录订阅账号，零额外 API Key 直调剧本创作与分镜规划。',
    costLabel: '$0',
    latencyHint: '本机直连 · 4~15s',
    mcpConfigPath: null,
    mcpConnected: false,
  },
  {
    id: 'codex',
    modelId: 'local-agent:codex',
    name: 'Codex CLI',
    cli: 'codex',
    bin: null,
    installed: false,
    supportsNodeText: true,
    description: 'OpenAI Codex CLI，本机免 Key 执行文本/分镜/导演规划，并支持 MCP 反向编排画布节点。',
    costLabel: '$0',
    latencyHint: '本机直连 · 4~15s',
    mcpConfigPath: null,
    mcpConnected: false,
  },
  {
    id: 'hermes',
    modelId: 'local-agent:hermes',
    name: 'Hermes Agent',
    cli: 'hermes',
    bin: null,
    installed: false,
    supportsNodeText: true,
    description: 'Hermes 本机 Agent CLI，支持自动化工作流编排、多步推理与 MCP 画布直连。',
    costLabel: '$0',
    latencyHint: '本机直连 · 3~12s',
    mcpConfigPath: null,
    mcpConnected: false,
  },
  {
    id: 'cursor',
    modelId: 'local-agent:cursor',
    name: 'Cursor',
    cli: 'cursor',
    bin: null,
    installed: false,
    supportsNodeText: false,
    description: 'Cursor AI IDE，一键写入 MCP 配置后可在编辑器内直接操控 Auteur 画布、剧本与导出任务。',
    costLabel: '$0',
    latencyHint: 'MCP 实时协议',
    mcpConfigPath: null,
    mcpConnected: false,
  },
  {
    id: 'gemini',
    modelId: 'local-agent:gemini',
    name: 'Gemini CLI',
    cli: 'gemini',
    bin: null,
    installed: false,
    supportsNodeText: true,
    description: 'Google Gemini CLI，本机免 Key 推理与多模态提示词扩写，同时支持标准 MCP 接入。',
    costLabel: '$0',
    latencyHint: '本机直连 · 3~10s',
    mcpConfigPath: null,
    mcpConnected: false,
  },
];

function getLocalAgentBadgeCode(id: string): string {
  switch (String(id || '').toLowerCase()) {
    case 'agy':
      return 'AGY';
    case 'claude':
    case 'claude_code':
      return 'CC';
    case 'codex':
      return 'CDX';
    case 'hermes':
      return 'HRM';
    case 'cursor':
      return 'CUR';
    case 'gemini':
      return 'GEM';
    default:
      return String(id || 'AI').slice(0, 3).toUpperCase();
  }
}

const CLI_CHEATSHEET = `# 1. 查看本地 Auteur 引擎状态与活跃工程
node server/cli.mjs status --json

# 2. 列出全部真 MCP 原子工具
node server/cli.mjs tools --json

# 3. 一行直出图片 / 视频 / 音频并自动落盘至当前画布
node server/cli.mjs image "赛博雨夜茶室霓虹海报 3:4" --json
node server/cli.mjs video "缓慢推进雨夜霓虹街道，电影感浅景深" --json
node server/cli.mjs audio "低沉质感旁白：欢迎进入全能创作工作台" --json

# 4. 直接调用任意 MCP 工具 / 多形态成片导出 (mp4 | images | audio)
node server/cli.mjs call canvas_get '{}' --json
node server/cli.mjs export mp4 --json`;

function validateTemplateJsonLocally(raw: string): { ok: boolean; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true };
  try {
    const sample = trimmed
      .replaceAll('"{{durationSec}}"', '"5"')
      .replaceAll('{{durationSec}}', '5')
      .replaceAll('"{{duration}}"', '"5"')
      .replaceAll('{{duration}}', '5')
      .replaceAll('{{width}}', '1024')
      .replaceAll('{{height}}', '1024')
      .replaceAll('{{seed}}', '42')
      .replaceAll('{{prompt}}', 'test prompt')
      .replaceAll('{{model}}', 'test-model')
      .replaceAll('{{aspectRatio}}', '16:9')
      .replaceAll('{{imageUrl}}', 'https://example.com/ref.png')
      .replaceAll('{{audioUrl}}', 'https://example.com/ref.mp3')
      .replaceAll('{{voice}}', 'alloy');
    const parsed = JSON.parse(sample);
    if (!parsed || typeof parsed !== 'object') {
      return { ok: false, error: '模板根节点必须为 JSON 对象或数组' };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

function getCategoryStyle(cat: string): { label: string; bg: string; color: string } {
  const lower = String(cat || '').toLowerCase();
  if (lower === 'image') {
    return { label: '图片', bg: 'var(--accent-soft)', color: 'var(--accent)' };
  }
  if (lower === 'video') {
    return { label: '视频', bg: 'var(--status-agent-bg)', color: 'var(--status-agent)' };
  }
  if (lower === 'audio') {
    return { label: '音频', bg: 'var(--status-edited-bg)', color: 'var(--status-edited)' };
  }
  if (lower === 'llm') {
    return { label: 'LLM', bg: 'var(--status-import-bg)', color: 'var(--status-import)' };
  }
  if (lower === 'lipsync') {
    return { label: '口型', bg: 'var(--status-locked-bg)', color: 'var(--status-locked)' };
  }
  if (lower === 'upscale') {
    return { label: '超分', bg: 'var(--status-import-bg)', color: 'var(--status-import)' };
  }
  if (lower === '3d') {
    return { label: '3D', bg: 'var(--status-agent-bg)', color: 'var(--status-agent)' };
  }
  return { label: cat, bg: 'var(--bg-subtle)', color: 'var(--ink-primary)' };
}

function getProtocolLabel(protocol: string): string {
  switch (protocol) {
    case 'openai_compat':
      return 'OpenAI 兼容';
    case 'async_poll':
      return '异步轮询';
    case 'comfyui':
      return 'ComfyUI';
    default:
      return '自定义 HTTP';
  }
}

function getModelCategories(m: Record<string, any>): string[] {
  if (Array.isArray(m.categories) && m.categories.length > 0) {
    return m.categories.map((c: unknown) => String(c || '').trim()).filter(Boolean);
  }
  return [String(m.kind || 'image')];
}

function formatBytes(bytes?: number): string {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatUsd(amount?: number): string {
  const n = Number(amount || 0);
  if (!Number.isFinite(n) || n <= 0) return '$0.00';
  if (n < 0.01) return `$${n.toFixed(4)}`;
  return `$${n.toFixed(2)}`;
}

function formatAuditTime(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${mi}:${ss}`;
}

function getAuditActorMeta(actor: string): { label: string; pillClass: string; normalized: 'human' | 'agent' | 'mcp' | 'cli' | 'other' } {
  const lower = String(actor || '').toLowerCase();
  if (lower.includes('human') || lower.includes('user') || lower.includes('ui')) {
    return { label: 'HUMAN', pillClass: 'own-pill own-user_edited', normalized: 'human' };
  }
  if (lower.includes('mcp')) {
    return { label: 'MCP', pillClass: 'own-pill own-external_import', normalized: 'mcp' };
  }
  if (lower.includes('cli')) {
    return { label: 'CLI', pillClass: 'own-pill own-locked', normalized: 'cli' };
  }
  if (lower.includes('agent') || lower.includes('ai') || lower.includes('copilot')) {
    return { label: 'AGENT', pillClass: 'own-pill own-agent_draft', normalized: 'agent' };
  }
  return { label: (actor || 'SYS').toUpperCase(), pillClass: 'runtime-pill', normalized: 'other' };
}

export interface StorageStatusSummary {
  engine: string;
  dbPath: string;
  dbSizeBytes: number;
  journalMode: string;
  secretVaultBackend: string;
  projectCount: number;
  linkedProjectCount: number;
  globalAssetCount: number;
  historySnapshotCount: number;
  totalCostUsd: number;
  auditCount: number;
}

export interface LedgerSummary {
  totalCostUsd: number;
  callCount: number;
  byModel: Array<{ modelName: string; calls: number; costUsd: number }>;
  byProject: Array<{ projectId: string; calls: number; costUsd: number }>;
  recentAudit: Array<{
    id: number;
    actor: string;
    toolName: string;
    summary: string;
    status: string;
    createdAt: string;
  }>;
}

interface Props {
  initialSubTab?: 'gateway' | 'agents' | 'plugins' | 'export' | 'storage';
  embeddedMode?: boolean;
  forcedSubTab?: 'gateway' | 'agents' | 'plugins' | 'export' | 'storage';
  activeConnector: string;
  manifest: McpManifest | null;
  plugins: PluginAdapter[];
  lastExportPath: string | null;
  lastExportDownloadUrl?: string | null;
  mediaProviders?: {
    image: any;
    video: any;
    audio: any;
    comfyui: any;
  } | null;
  onSaveMediaProviders?: (patch: Record<string, unknown>) => Promise<void>;
  onTestMediaProvider?: (
    channel: MediaChannel,
    config: Record<string, unknown>
  ) => Promise<TestResult>;
  modelRegistry?: {
    channels: Array<Record<string, any>>;
    models: Array<Record<string, any>>;
    defaults: Record<string, string>;
  } | null;
  onSaveChannel?: (channel: Record<string, any>) => Promise<void>;
  onDeleteChannel?: (channelId: string) => Promise<void>;
  onTestChannel?: (
    channel: Record<string, any>
  ) => Promise<{ ok: boolean; latencyMs?: number; detail?: string; error?: string }>;
  onSetDefaultModel?: (category: string, modelId: string) => Promise<void>;
  customModels?: Array<Record<string, any>>;
  onSaveCustomModel?: (model: Record<string, any>) => Promise<void>;
  onDeleteCustomModel?: (id: string) => Promise<void>;
  onTestCustomModel?: (
    model: Record<string, any>
  ) => Promise<{ ok: boolean; latencyMs?: number; detail?: string; error?: string }>;
  mcpSetupSnippets?: Record<
    string,
    { title: string; httpConfig: string; stdioConfig: string; cliExample?: string }
  > | null;
  onExportDeliverable?: (
    format: ExportDeliverableFormat
  ) => Promise<{ path?: string; downloadUrl?: string; note?: string } | void>;
  storageStatus?: StorageStatusSummary | null;
  ledgerSummary?: LedgerSummary | null;
  onRebuildStorageIndex?: () => Promise<void>;
  onSelectConnector: (c: AgentConnector) => Promise<void>;
  onCreatePlugin: (p: Partial<PluginAdapter>) => Promise<void>;
  onDeletePlugin: (id: string) => Promise<void>;
  onInvokePlugin: (id: string) => Promise<void>;
  onRunMcpTool: (toolName: string, args?: Record<string, unknown>) => Promise<unknown>;
  onFetchOpenApi: () => Promise<unknown>;
  onExport: (format: 'jianying' | 'fcpxml' | 'ffmpeg' | 'bible_pack') => Promise<void>;
  localAgents?: LocalCliAgentInfo[];
  onRefreshLocalAgents?: () => Promise<void>;
  onSyncLocalAgentMcp?: (agentId: string, action: 'connect' | 'disconnect') => Promise<void>;
  onTestLocalAgent?: (
    agentId: string
  ) => Promise<{ ok: boolean; text?: string; latencyMs?: number; error?: string }>;
}

export const ConnectHubView: React.FC<Props> = ({
  initialSubTab = 'gateway',
  embeddedMode = false,
  forcedSubTab,
  activeConnector,
  manifest,
  plugins,
  lastExportPath,
  lastExportDownloadUrl,
  mediaProviders,
  onSaveMediaProviders,
  onTestMediaProvider,
  modelRegistry,
  onSaveChannel,
  onDeleteChannel,
  onTestChannel,
  onSetDefaultModel,
  customModels = [],
  onSaveCustomModel,
  onDeleteCustomModel,
  onTestCustomModel,
  mcpSetupSnippets,
  onExportDeliverable,
  storageStatus,
  ledgerSummary,
  onRebuildStorageIndex,
  onSelectConnector,
  onCreatePlugin,
  onDeletePlugin,
  onInvokePlugin,
  onRunMcpTool,
  onFetchOpenApi,
  onExport,
  localAgents,
  onRefreshLocalAgents,
  onSyncLocalAgentMcp,
  onTestLocalAgent,
}) => {
  const [subTab, setSubTab] = useState<'gateway' | 'agents' | 'plugins' | 'export' | 'storage'>(
    forcedSubTab || initialSubTab
  );

  useEffect(() => {
    if (forcedSubTab) {
      setSubTab(forcedSubTab);
    }
  }, [forcedSubTab]);
  const [rebuildingIndex, setRebuildingIndex] = useState(false);
  const [rebuildFeedback, setRebuildFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [auditActorFilter, setAuditActorFilter] = useState<'all' | 'human' | 'agent' | 'mcp' | 'cli'>('all');
  const [mcpTransport, setMcpTransport] = useState<'http' | 'stdio'>('http');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Local Coding Agents master-detail state
  const effectiveLocalAgents = useMemo(
    () => (localAgents && localAgents.length > 0 ? localAgents : DEFAULT_LOCAL_CLI_AGENTS),
    [localAgents]
  );
  const installedLocalAgentsCount = useMemo(
    () => effectiveLocalAgents.filter((a) => a.installed).length,
    [effectiveLocalAgents]
  );
  const [selectedLocalAgentKey, setSelectedLocalAgentKey] = useState<string>('');
  const [refreshingLocalAgents, setRefreshingLocalAgents] = useState(false);
  const [syncingLocalAgentId, setSyncingLocalAgentId] = useState<string | null>(null);
  const [testingLocalAgentId, setTestingLocalAgentId] = useState<string | null>(null);
  const [localAgentSyncMsg, setLocalAgentSyncMsg] = useState<
    Record<string, { ok: boolean; message: string }>
  >({});
  const [localAgentTestResults, setLocalAgentTestResults] = useState<
    Record<string, { ok: boolean; text?: string; latencyMs?: number; error?: string }>
  >({});

  const selectedLocalAgent = useMemo(() => {
    const matched = effectiveLocalAgents.find((a) => a.id === selectedLocalAgentKey);
    if (matched) return matched;
    return effectiveLocalAgents.find((a) => a.installed) || effectiveLocalAgents[0] || null;
  }, [effectiveLocalAgents, selectedLocalAgentKey]);

  const handleRefreshLocalAgents = async () => {
    if (!onRefreshLocalAgents || refreshingLocalAgents) return;
    setRefreshingLocalAgents(true);
    try {
      await onRefreshLocalAgents();
    } finally {
      setRefreshingLocalAgents(false);
    }
  };

  const handleSyncLocalAgentMcp = async (agentId: string, action: 'connect' | 'disconnect') => {
    if (!onSyncLocalAgentMcp || syncingLocalAgentId) return;
    setSyncingLocalAgentId(agentId);
    setLocalAgentSyncMsg((prev) => {
      const next = { ...prev };
      delete next[agentId];
      return next;
    });
    try {
      await onSyncLocalAgentMcp(agentId, action);
      setLocalAgentSyncMsg((prev) => ({
        ...prev,
        [agentId]: {
          ok: true,
          message:
            action === 'connect'
              ? '已写入 MCP 配置，重启或刷新对应 CLI 即可调用全部 Auteur 工具'
              : '已从该 CLI 的 MCP 配置中移除 Auteur 服务',
        },
      }));
    } catch (err) {
      setLocalAgentSyncMsg((prev) => ({
        ...prev,
        [agentId]: {
          ok: false,
          message: `${action === 'connect' ? '接入' : '断开'}失败：${err instanceof Error ? err.message : String(err)}`,
        },
      }));
    } finally {
      setSyncingLocalAgentId(null);
    }
  };

  const handleTestLocalAgent = async (agentId: string) => {
    if (!onTestLocalAgent || testingLocalAgentId) return;
    setTestingLocalAgentId(agentId);
    try {
      const res = await onTestLocalAgent(agentId);
      setLocalAgentTestResults((prev) => ({ ...prev, [agentId]: res }));
    } catch (err) {
      setLocalAgentTestResults((prev) => ({
        ...prev,
        [agentId]: {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        },
      }));
    } finally {
      setTestingLocalAgentId(null);
    }
  };

  // Unified registry data (supports both new `modelRegistry` prop and legacy `customModels` prop)
  const registryChannels = useMemo(
    () => (Array.isArray(modelRegistry?.channels) ? modelRegistry.channels : []),
    [modelRegistry]
  );
  const registryModels = useMemo(
    () =>
      Array.isArray(modelRegistry?.models)
        ? modelRegistry.models
        : Array.isArray(customModels)
          ? customModels
          : [],
    [modelRegistry, customModels]
  );
  const registryDefaults = useMemo(
    () => (modelRegistry?.defaults && typeof modelRegistry.defaults === 'object' ? modelRegistry.defaults : {}),
    [modelRegistry]
  );

  // Multi-Channel management state
  const [channelFormOpen, setChannelFormOpen] = useState(false);
  const [channelForm, setChannelForm] = useState<ChannelFormState>(EMPTY_CHANNEL_FORM);
  const [savingCh, setSavingCh] = useState(false);
  const [testingChForm, setTestingChForm] = useState(false);
  const [channelFormFeedback, setChannelFormFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [testingChannelCardId, setTestingChannelCardId] = useState<string | null>(null);
  const [deletingChannelCardId, setDeletingChannelCardId] = useState<string | null>(null);
  const [channelCardTests, setChannelCardTests] = useState<Record<string, TestResult>>({});

  // Multi-Category Models state
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [customFormOpen, setCustomFormOpen] = useState<boolean>(false);
  const [customForm, setCustomForm] = useState<CustomModelFormState>(EMPTY_CUSTOM_FORM);
  const [customCategoryDraft, setCustomCategoryDraft] = useState('');
  const [showAdvancedModelAuth, setShowAdvancedModelAuth] = useState(false);
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [savingCustom, setSavingCustom] = useState(false);
  const [testingCustomForm, setTestingCustomForm] = useState(false);
  const [customFormFeedback, setCustomFormFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [testingCardId, setTestingCardId] = useState<string | null>(null);
  const [deletingCardId, setDeletingCardId] = useState<string | null>(null);
  const [settingDefaultKey, setSettingDefaultKey] = useState<string | null>(null);
  const [cardTestResults, setCardTestResults] = useState<Record<string, TestResult>>({});

  // Legacy 4-channel Quick Gateway toggle + form state
  const [showLegacyChannels, setShowLegacyChannels] = useState(false);
  const [imageCfg, setImageCfg] = useState<MediaChannelState>({
    provider: 'unconfigured',
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    model: 'gpt-image-1',
  });
  const [videoCfg, setVideoCfg] = useState<MediaChannelState>({
    provider: 'unconfigured',
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    model: 'seedance-2.6-pro',
  });
  const [audioCfg, setAudioCfg] = useState<MediaChannelState>({
    provider: 'unconfigured',
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    model: 'gpt-4o-mini-tts',
    voice: 'alloy',
  });
  const [comfyCfg, setComfyCfg] = useState<ComfyUiState>({
    baseUrl: 'http://127.0.0.1:8188',
    defaultImageWorkflowJson: '',
    defaultVideoWorkflowJson: '',
  });
  const [showComfyWorkflows, setShowComfyWorkflows] = useState(false);
  const [savingChannel, setSavingChannel] = useState<MediaChannel | null>(null);
  const [savedNotice, setSavedNotice] = useState<
    Partial<Record<MediaChannel, { text: string; isError?: boolean }>>
  >({});
  const [testingChannel, setTestingChannel] = useState<MediaChannel | null>(null);
  const [testResults, setTestResults] = useState<Partial<Record<MediaChannel, TestResult>>>({});

  // Live MCP playground state
  const [selectedTool, setSelectedTool] = useState<string>('workspace_overview');
  const [toolArgsJson, setToolArgsJson] = useState<string>('{}');
  const [rpcOutput, setRpcOutput] = useState<string>(
    '// 点击任意已注册 MCP 工具或 OpenAPI 按钮，现场实时调用本地核心并查看真实 JSON 响应'
  );

  // Plugins state
  const [addingPlug, setAddingPlug] = useState(false);
  const [plugName, setPlugName] = useState('');
  const [plugKind, setPlugKind] = useState('openapi_video');
  const [plugEndpoint, setPlugEndpoint] = useState('https://');
  const [plugAuth, setPlugAuth] = useState('');
  const [plugError, setPlugError] = useState<string | null>(null);

  // Export state
  const [exportBusy, setExportBusy] = useState<ExportDeliverableFormat | null>(null);
  const [localExportResult, setLocalExportResult] = useState<{
    path?: string;
    downloadUrl?: string;
    note?: string;
    isError?: boolean;
  } | null>(null);

  useEffect(() => {
    if (!mediaProviders) return;
    if (mediaProviders.image) {
      setImageCfg({
        provider: mediaProviders.image.provider || 'unconfigured',
        baseUrl: mediaProviders.image.baseUrl || 'https://api.openai.com/v1',
        apiKey: '',
        hasApiKey: Boolean(mediaProviders.image.hasApiKey),
        apiKeyMasked: mediaProviders.image.apiKeyMasked || '',
        model: mediaProviders.image.model || 'gpt-image-1',
      });
    }
    if (mediaProviders.video) {
      setVideoCfg({
        provider: mediaProviders.video.provider || 'unconfigured',
        baseUrl: mediaProviders.video.baseUrl || 'https://api.openai.com/v1',
        apiKey: '',
        hasApiKey: Boolean(mediaProviders.video.hasApiKey),
        apiKeyMasked: mediaProviders.video.apiKeyMasked || '',
        model: mediaProviders.video.model || 'seedance-2.6-pro',
      });
    }
    if (mediaProviders.audio) {
      setAudioCfg({
        provider: mediaProviders.audio.provider || 'unconfigured',
        baseUrl: mediaProviders.audio.baseUrl || 'https://api.openai.com/v1',
        apiKey: '',
        hasApiKey: Boolean(mediaProviders.audio.hasApiKey),
        apiKeyMasked: mediaProviders.audio.apiKeyMasked || '',
        model: mediaProviders.audio.model || 'gpt-4o-mini-tts',
        voice: mediaProviders.audio.voice || 'alloy',
      });
    }
    if (mediaProviders.comfyui) {
      setComfyCfg({
        baseUrl: mediaProviders.comfyui.baseUrl || 'http://127.0.0.1:8188',
        defaultImageWorkflowJson: mediaProviders.comfyui.defaultImageWorkflowJson || '',
        defaultVideoWorkflowJson: mediaProviders.comfyui.defaultVideoWorkflowJson || '',
      });
    }
  }, [mediaProviders]);

  const tools = manifest?.tools || [];
  const mcpHttpUrl = useMemo(() => {
    const raw = manifest?.endpoint || 'http://127.0.0.1:4789/mcp';
    return raw.endsWith('/api/mcp/rpc') ? raw.replace('/api/mcp/rpc', '/mcp') : raw;
  }, [manifest?.endpoint]);

  const templateCheck = useMemo(
    () => validateTemplateJsonLocally(customForm.requestTemplateJson),
    [customForm.requestTemplateJson]
  );

  const channelMap = useMemo(() => {
    const map = new Map<string, Record<string, any>>();
    for (const ch of registryChannels) {
      if (ch?.id) map.set(String(ch.id), ch);
    }
    return map;
  }, [registryChannels]);

  const selectedBoundChannel = customForm.channelId
    ? channelMap.get(customForm.channelId) || null
    : null;

  // Dynamic category tabs (All + Image + Video + Audio + LLM + Multimodal + any extra tags present)
  const filterTabs = useMemo(() => {
    const base = [
      { id: 'all', label: '全部' },
      { id: 'image', label: '图片' },
      { id: 'video', label: '视频' },
      { id: 'audio', label: '音频' },
      { id: 'llm', label: 'LLM' },
      { id: 'multimodal', label: '多模态' },
    ];
    const seen = new Set(base.map((b) => b.id));
    const extras: Array<{ id: string; label: string }> = [];
    for (const m of registryModels) {
      for (const cat of getModelCategories(m)) {
        const lower = cat.toLowerCase();
        if (!seen.has(lower)) {
          seen.add(lower);
          extras.push({ id: cat, label: getCategoryStyle(cat).label });
        }
      }
    }
    return [...base, ...extras];
  }, [registryModels]);

  const countForFilter = (filterId: string): number => {
    if (filterId === 'all') return registryModels.length;
    if (filterId === 'multimodal') {
      return registryModels.filter((m) => getModelCategories(m).length >= 2).length;
    }
    const needle = filterId.toLowerCase();
    return registryModels.filter((m) =>
      getModelCategories(m).some((c) => c.toLowerCase() === needle)
    ).length;
  };

  const filteredModels = useMemo(() => {
    if (categoryFilter === 'all') return registryModels;
    if (categoryFilter === 'multimodal') {
      return registryModels.filter((m) => getModelCategories(m).length >= 2);
    }
    const needle = categoryFilter.toLowerCase();
    return registryModels.filter((m) =>
      getModelCategories(m).some((c) => c.toLowerCase() === needle)
    );
  }, [registryModels, categoryFilter]);

  const copyText = (id: string, text: string) => {
    try {
      void navigator.clipboard?.writeText(text)?.catch(() => {});
    } catch {
      // ignore clipboard errors in restricted contexts
    }
    setCopiedId(id);
    setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1600);
  };

  // --- Multi-Channel Handlers ---
  const applyChannelPreset = (preset: ChannelPreset) => {
    setChannelForm({
      ...EMPTY_CHANNEL_FORM,
      ...preset.defaults,
      id: '',
      apiKey: '',
      hasApiKey: false,
      apiKeyMasked: '',
      enabled: true,
    });
    setChannelFormFeedback(null);
    setChannelFormOpen(true);
  };

  const openNewChannelForm = () => {
    setChannelForm(EMPTY_CHANNEL_FORM);
    setChannelFormFeedback(null);
    setChannelFormOpen(true);
  };

  const editExistingChannel = (ch: Record<string, any>) => {
    setChannelForm({
      id: String(ch.id || ''),
      name: String(ch.name || ''),
      protocol:
        ch.protocol === 'openai_compat' ||
        ch.protocol === 'comfyui' ||
        ch.protocol === 'async_poll'
          ? ch.protocol
          : 'custom_http',
      baseUrl: String(ch.baseUrl || ''),
      authHeaderName: String(ch.authHeaderName || 'Authorization'),
      authPrefix: ch.authPrefix !== undefined && ch.authPrefix !== null ? String(ch.authPrefix) : 'Bearer ',
      apiKey: '',
      hasApiKey: Boolean(ch.hasApiKey),
      apiKeyMasked: String(ch.apiKeyMasked || ''),
      enabled: ch.enabled !== false,
      note: String(ch.note || ''),
    });
    setChannelFormFeedback(null);
    setChannelFormOpen(true);
  };

  const buildChannelFormPayload = (): Record<string, any> => {
    const payload: Record<string, any> = {
      name: channelForm.name.trim(),
      protocol: channelForm.protocol,
      baseUrl: channelForm.baseUrl.trim(),
      authHeaderName: channelForm.authHeaderName.trim() || 'Authorization',
      authPrefix: channelForm.authPrefix,
      enabled: channelForm.enabled,
      note: channelForm.note.trim(),
    };
    if (channelForm.id) payload.id = channelForm.id;
    if (channelForm.apiKey.trim()) payload.apiKey = channelForm.apiKey.trim();
    return payload;
  };

  const handleTestChannelForm = async () => {
    if (!channelForm.baseUrl.trim() || !/^https?:\/\//i.test(channelForm.baseUrl.trim())) {
      setChannelFormFeedback({ ok: false, message: '请先填写合法的 http:// 或 https:// 渠道地址' });
      return;
    }
    if (!onTestChannel) {
      setChannelFormFeedback({ ok: false, message: '当前视图尚未挂载渠道探活回调' });
      return;
    }
    setTestingChForm(true);
    setChannelFormFeedback(null);
    try {
      const res = await onTestChannel(buildChannelFormPayload());
      setChannelFormFeedback(
        res.ok
          ? {
              ok: true,
              message: `渠道连通成功${res.latencyMs != null ? ` (${res.latencyMs}ms)` : ''}${res.detail ? ` · ${res.detail}` : ''}`,
            }
          : { ok: false, message: `连通失败：${res.error || res.detail || '请检查地址与密钥'}` }
      );
    } catch (err) {
      setChannelFormFeedback({ ok: false, message: `测活异常：${(err as Error).message}` });
    } finally {
      setTestingChForm(false);
    }
  };

  const handleSaveChannelForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!channelForm.name.trim()) {
      setChannelFormFeedback({ ok: false, message: '请填写渠道名称（如：硅基流动 / 即梦网关 / Fal.ai）' });
      return;
    }
    if (!channelForm.baseUrl.trim() || !/^https?:\/\//i.test(channelForm.baseUrl.trim())) {
      setChannelFormFeedback({ ok: false, message: '请填写合法的 http:// 或 https:// Base URL' });
      return;
    }
    if (!onSaveChannel) {
      setChannelFormFeedback({ ok: false, message: '当前视图尚未挂载渠道保存回调' });
      return;
    }
    setSavingCh(true);
    setChannelFormFeedback(null);
    try {
      await onSaveChannel(buildChannelFormPayload());
      setChannelFormFeedback({
        ok: true,
        message: `渠道「${channelForm.name.trim()}」已保存，可在下方模型库一键绑定共享 Key`,
      });
      setChannelForm(EMPTY_CHANNEL_FORM);
      setChannelFormOpen(false);
    } catch (err) {
      setChannelFormFeedback({ ok: false, message: `保存失败：${(err as Error).message}` });
    } finally {
      setSavingCh(false);
    }
  };

  const handleTestChannelCard = async (ch: Record<string, any>) => {
    const id = String(ch.id || '');
    if (!id || !onTestChannel) return;
    setTestingChannelCardId(id);
    try {
      const res = await onTestChannel(ch);
      setChannelCardTests((prev) => ({ ...prev, [id]: res }));
    } catch (err) {
      setChannelCardTests((prev) => ({
        ...prev,
        [id]: { ok: false, error: (err as Error).message },
      }));
    } finally {
      setTestingChannelCardId(null);
    }
  };

  const handleDeleteChannelCard = async (id: string) => {
    if (!id || !onDeleteChannel) return;
    setDeletingChannelCardId(id);
    try {
      await onDeleteChannel(id);
      if (channelForm.id === id) {
        setChannelForm(EMPTY_CHANNEL_FORM);
        setChannelFormOpen(false);
      }
      setChannelCardTests((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    } finally {
      setDeletingChannelCardId(null);
    }
  };

  // --- Multi-Category Model Handlers ---
  const openModelFormForChannel = (ch: Record<string, any>) => {
    const proto: CustomModelProtocol =
      ch.protocol === 'openai_compat' || ch.protocol === 'comfyui' || ch.protocol === 'async_poll'
        ? ch.protocol
        : 'custom_http';
    setActivePresetId(null);
    setCustomForm({
      ...EMPTY_CUSTOM_FORM,
      channelId: String(ch.id || ''),
      protocol: proto,
      endpointUrl: '',
      authHeaderName: '',
      authPrefix: '',
      apiKey: '',
    });
    setShowAdvancedModelAuth(false);
    setCustomFormFeedback(null);
    setCustomFormOpen(true);
  };

  const applyPreset = (preset: CustomModelPreset) => {
    setActivePresetId(preset.id);
    const keepChannelId = customForm.channelId;
    const bound = keepChannelId ? channelMap.get(keepChannelId) : null;
    setCustomForm({
      ...EMPTY_CUSTOM_FORM,
      ...preset.defaults,
      channelId: keepChannelId,
      endpointUrl:
        bound && preset.id === 'openai_compat'
          ? ''
          : preset.defaults.endpointUrl,
      id: '',
      apiKey: '',
      hasApiKey: false,
      apiKeyMasked: '',
    });
    setCustomFormFeedback(null);
    setCustomFormOpen(true);
  };

  const openNewCustomForm = () => {
    setActivePresetId(null);
    const defaultCat =
      categoryFilter !== 'all' && categoryFilter !== 'multimodal' ? [categoryFilter] : ['image'];
    setCustomForm({
      ...EMPTY_CUSTOM_FORM,
      categories: defaultCat,
    });
    setShowAdvancedModelAuth(false);
    setCustomFormFeedback(null);
    setCustomFormOpen(true);
  };

  const editExistingCustomModel = (m: Record<string, any>) => {
    setActivePresetId(null);
    const cats = getModelCategories(m);
    const boundId = String(m.channelId || '');
    setCustomForm({
      id: String(m.id || ''),
      name: String(m.name || ''),
      channelId: boundId,
      categories: cats,
      protocol:
        m.protocol === 'openai_compat' ||
        m.protocol === 'comfyui' ||
        m.protocol === 'async_poll'
          ? m.protocol
          : 'custom_http',
      endpointUrl: String(m.endpointUrl || ''),
      pollUrlTemplate: String(m.pollUrlTemplate || ''),
      authHeaderName: String(m.authHeaderName || (boundId ? '' : 'Authorization')),
      authPrefix:
        m.authPrefix !== undefined && m.authPrefix !== null
          ? String(m.authPrefix)
          : boundId
            ? ''
            : 'Bearer ',
      apiKey: '',
      hasApiKey: Boolean(m.hasOwnApiKey ?? m.hasApiKey),
      apiKeyMasked: String(m.apiKeyMasked || ''),
      modelId: String(m.modelId || ''),
      requestTemplateJson: String(m.requestTemplateJson || ''),
      resultUrlPath: String(m.resultUrlPath || ''),
      taskIdPath: String(m.taskIdPath || ''),
      costPerUnit: String(m.costPerUnit ?? 0),
      modesText: Array.isArray(m.modes) ? m.modes.join(', ') : '',
      note: String(m.note || ''),
    });
    setShowAdvancedModelAuth(Boolean(!boundId || m.hasOwnApiKey));
    setCustomFormFeedback(null);
    setCustomFormOpen(true);
  };

  const toggleFormCategory = (catId: string) => {
    setCustomForm((prev) => {
      const exists = prev.categories.some((c) => c.toLowerCase() === catId.toLowerCase());
      if (exists) {
        if (prev.categories.length <= 1) return prev; // always keep at least 1 category
        return {
          ...prev,
          categories: prev.categories.filter((c) => c.toLowerCase() !== catId.toLowerCase()),
        };
      }
      return {
        ...prev,
        categories: [...prev.categories, catId],
      };
    });
  };

  const addCustomCategoryTag = () => {
    const tag = customCategoryDraft.trim();
    if (!tag) return;
    setCustomForm((prev) => {
      if (prev.categories.some((c) => c.toLowerCase() === tag.toLowerCase())) return prev;
      return { ...prev, categories: [...prev.categories, tag] };
    });
    setCustomCategoryDraft('');
  };

  const buildCustomModelPayload = (): Record<string, any> => {
    const modes = customForm.modesText
      .split(/[,，\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const parsedCost = Number(customForm.costPerUnit);
    const cats = customForm.categories.length > 0 ? customForm.categories : ['image'];
    const primaryKind =
      cats.find((c) => ['image', 'video', 'audio', 'llm'].includes(c.toLowerCase()))?.toLowerCase() ||
      'image';

    const payload: Record<string, any> = {
      name: customForm.name.trim(),
      channelId: customForm.channelId || '',
      kind: primaryKind,
      categories: cats,
      protocol: customForm.protocol,
      endpointUrl: customForm.endpointUrl.trim(),
      pollUrlTemplate: customForm.pollUrlTemplate.trim(),
      authHeaderName: customForm.authHeaderName.trim(),
      authPrefix: customForm.authPrefix,
      modelId: customForm.modelId.trim(),
      requestTemplateJson: customForm.requestTemplateJson,
      resultUrlPath: customForm.resultUrlPath.trim(),
      taskIdPath: customForm.taskIdPath.trim(),
      costPerUnit: Number.isFinite(parsedCost) && parsedCost >= 0 ? parsedCost : 0,
      modes,
      note: customForm.note.trim(),
    };
    if (customForm.id) payload.id = customForm.id;
    if (customForm.apiKey.trim()) payload.apiKey = customForm.apiKey.trim();
    return payload;
  };

  const handleTestCustomForm = async () => {
    const hasEndpoint =
      /^https?:\/\//i.test(customForm.endpointUrl.trim()) ||
      Boolean(selectedBoundChannel?.baseUrl);
    if (!hasEndpoint) {
      setCustomFormFeedback({
        ok: false,
        message: '请先绑定一个渠道，或填写合法的 http:// / https:// 端点地址',
      });
      return;
    }
    if (!templateCheck.ok) {
      setCustomFormFeedback({ ok: false, message: `JSON 模板语法错误：${templateCheck.error}` });
      return;
    }
    if (!onTestCustomModel) {
      setCustomFormFeedback({ ok: false, message: '当前视图尚未挂载自定义模型探活接口' });
      return;
    }
    setTestingCustomForm(true);
    setCustomFormFeedback(null);
    try {
      const res = await onTestCustomModel(buildCustomModelPayload());
      if (res.ok) {
        setCustomFormFeedback({
          ok: true,
          message: `校验通过${res.latencyMs != null ? ` (${res.latencyMs}ms)` : ''}${res.detail ? ` · ${res.detail}` : ''}`,
        });
      } else {
        setCustomFormFeedback({
          ok: false,
          message: `测试失败：${res.error || res.detail || '请检查地址、鉴权头与模板'}`,
        });
      }
    } catch (err) {
      setCustomFormFeedback({ ok: false, message: `测试异常：${(err as Error).message}` });
    } finally {
      setTestingCustomForm(false);
    }
  };

  const handleSaveCustomForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customForm.name.trim()) {
      setCustomFormFeedback({ ok: false, message: '请填写模型显示名称（会直接出现在画布节点下拉中）' });
      return;
    }
    const hasEndpoint =
      /^https?:\/\//i.test(customForm.endpointUrl.trim()) ||
      Boolean(selectedBoundChannel?.baseUrl);
    if (!hasEndpoint) {
      setCustomFormFeedback({
        ok: false,
        message: '请绑定一个已配置地址的渠道，或填写合法的 http:// / https:// 端点地址',
      });
      return;
    }
    if (!templateCheck.ok) {
      setCustomFormFeedback({ ok: false, message: `JSON 模板语法错误：${templateCheck.error}` });
      return;
    }
    if (!onSaveCustomModel) {
      setCustomFormFeedback({ ok: false, message: '当前视图尚未挂载自定义模型保存回调' });
      return;
    }
    setSavingCustom(true);
    setCustomFormFeedback(null);
    try {
      await onSaveCustomModel(buildCustomModelPayload());
      setCustomFormFeedback({
        ok: true,
        message: `已保存「${customForm.name.trim()}」（归属类目：${customForm.categories.join(' / ')}），已置顶同步至画布节点下拉`,
      });
      setCustomForm(EMPTY_CUSTOM_FORM);
      setActivePresetId(null);
      setCustomFormOpen(false);
    } catch (err) {
      setCustomFormFeedback({ ok: false, message: `保存失败：${(err as Error).message}` });
    } finally {
      setSavingCustom(false);
    }
  };

  const handleTestRegisteredCard = async (m: Record<string, any>) => {
    const id = String(m.id || '');
    if (!id || !onTestCustomModel) return;
    setTestingCardId(id);
    try {
      const res = await onTestCustomModel(m);
      setCardTestResults((prev) => ({ ...prev, [id]: res }));
    } catch (err) {
      setCardTestResults((prev) => ({
        ...prev,
        [id]: { ok: false, error: (err as Error).message },
      }));
    } finally {
      setTestingCardId(null);
    }
  };

  const handleDeleteRegisteredCard = async (id: string) => {
    if (!id || !onDeleteCustomModel) return;
    setDeletingCardId(id);
    try {
      await onDeleteCustomModel(id);
      if (customForm.id === id) {
        setCustomForm(EMPTY_CUSTOM_FORM);
        setCustomFormOpen(false);
      }
      setCardTestResults((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    } finally {
      setDeletingCardId(null);
    }
  };

  const handleToggleDefaultForCategory = async (category: string, modelId: string, isCurrentlyDefault: boolean) => {
    if (!onSetDefaultModel) return;
    const key = `${category}:${modelId}`;
    setSettingDefaultKey(key);
    try {
      await onSetDefaultModel(category, isCurrentlyDefault ? '' : modelId);
    } finally {
      setSettingDefaultKey(null);
    }
  };

  // --- Legacy 4-channel Quick Gateway Handlers ---
  const buildChannelPayload = (channel: MediaChannel): Record<string, unknown> => {
    if (channel === 'comfyui') {
      return {
        baseUrl: comfyCfg.baseUrl.trim(),
        defaultImageWorkflowJson: comfyCfg.defaultImageWorkflowJson.trim(),
        defaultVideoWorkflowJson: comfyCfg.defaultVideoWorkflowJson.trim(),
      };
    }
    const src = channel === 'image' ? imageCfg : channel === 'video' ? videoCfg : audioCfg;
    const payload: Record<string, unknown> = {
      provider: src.provider,
      baseUrl: src.baseUrl.trim(),
      model: src.model.trim(),
    };
    if (src.apiKey.trim()) {
      payload.apiKey = src.apiKey.trim();
    }
    if (channel === 'audio' && src.voice !== undefined) {
      payload.voice = src.voice.trim();
    }
    return payload;
  };

  const handleSaveChannel = async (channel: MediaChannel) => {
    if (!onSaveMediaProviders) {
      setSavedNotice((prev) => ({
        ...prev,
        [channel]: { text: '当前视图尚未挂载保存回调', isError: true },
      }));
      return;
    }
    setSavingChannel(channel);
    setSavedNotice((prev) => ({ ...prev, [channel]: undefined }));
    try {
      const payload = buildChannelPayload(channel);
      await onSaveMediaProviders({ [channel]: payload });
      setSavedNotice((prev) => ({
        ...prev,
        [channel]: { text: '已落盘至 _media_providers.json', isError: false },
      }));
      setTimeout(() => {
        setSavedNotice((prev) => ({ ...prev, [channel]: undefined }));
      }, 2800);
    } catch (err) {
      setSavedNotice((prev) => ({
        ...prev,
        [channel]: { text: `保存失败：${(err as Error).message}`, isError: true },
      }));
    } finally {
      setSavingChannel(null);
    }
  };

  const handleTestChannel = async (channel: MediaChannel) => {
    if (!onTestMediaProvider) {
      setTestResults((prev) => ({
        ...prev,
        [channel]: { ok: false, error: '当前视图尚未挂载连通性探活接口' },
      }));
      return;
    }
    setTestingChannel(channel);
    try {
      const res = await onTestMediaProvider(channel, buildChannelPayload(channel));
      setTestResults((prev) => ({ ...prev, [channel]: res }));
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [channel]: { ok: false, error: (err as Error).message },
      }));
    } finally {
      setTestingChannel(null);
    }
  };

  // --- MCP / Plugins / Export Handlers ---
  const runLiveTest = async (label: string, fn: () => Promise<unknown>) => {
    setRpcOutput(`// 正在执行 ${label} …`);
    try {
      const res = await fn();
      setRpcOutput(JSON.stringify(res, null, 2));
    } catch (err) {
      setRpcOutput(`Error: ${(err as Error).message}`);
    }
  };

  const handleRunCustomMcpTool = async () => {
    let parsed: Record<string, unknown> = {};
    if (toolArgsJson.trim()) {
      try {
        parsed = JSON.parse(toolArgsJson) as Record<string, unknown>;
      } catch (err) {
        setRpcOutput(`JSON 参数解析错误: ${(err as Error).message}`);
        return;
      }
    }
    await runLiveTest(`${selectedTool}(${toolArgsJson.trim() || '{}'})`, () =>
      onRunMcpTool(selectedTool, parsed)
    );
  };

  const handleAddPlugin = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = plugName.trim();
    const endpoint = plugEndpoint.trim();
    if (!name) {
      setPlugError('请填写适配器名称');
      return;
    }
    if (!/^https?:\/\//i.test(endpoint)) {
      setPlugError('请填写合法的 http:// 或 https:// 端点地址');
      return;
    }
    setPlugError(null);
    await onCreatePlugin({
      name,
      kind: plugKind,
      method: 'POST',
      endpoint,
      authHeader: plugAuth.trim(),
      description: '用户自定义开放能力适配器，挂载画布后发起真实 HTTP 请求',
    });
    setPlugName('');
    setPlugEndpoint('https://');
    setPlugAuth('');
    setAddingPlug(false);
  };

  const handleTriggerExport = async (format: ExportDeliverableFormat) => {
    if (exportBusy) return;
    setExportBusy(format);
    try {
      if (onExportDeliverable) {
        const res = await onExportDeliverable(format);
        if (res && (res.path || res.downloadUrl || res.note)) {
          setLocalExportResult({ ...res, isError: false });
        }
      } else if (
        format === 'ffmpeg' ||
        format === 'jianying' ||
        format === 'fcpxml' ||
        format === 'bible_pack'
      ) {
        await onExport(format);
      } else {
        const rpcRes = (await onRunMcpTool('export_deliverable', { format })) as Record<
          string,
          unknown
        > | null;
        if (rpcRes) {
          setLocalExportResult({
            path: String(rpcRes.filePath || rpcRes.path || ''),
            downloadUrl: rpcRes.downloadUrl ? String(rpcRes.downloadUrl) : undefined,
            note: rpcRes.note ? String(rpcRes.note) : `已通过控制面导出 ${format}`,
            isError: false,
          });
        }
      }
    } catch (err) {
      setLocalExportResult({
        note: `导出失败：${(err as Error).message}`,
        isError: true,
      });
    } finally {
      setExportBusy(null);
    }
  };

  const renderChannelStatusBadge = (cfg: MediaChannelState) => {
    if (cfg.provider === 'unconfigured') {
      return <span className="own-pill own-locked">未配置</span>;
    }
    if (cfg.provider === 'comfyui') {
      return <span className="own-pill own-external_import">ComfyUI 本地路由</span>;
    }
    if (cfg.hasApiKey || cfg.apiKey.trim()) {
      return <span className="own-pill own-user_edited">已配置 BYOK</span>;
    }
    return <span className="own-pill own-locked">待填 API Key</span>;
  };

  const renderTestFeedback = (channel: MediaChannel) => {
    const res = testResults[channel];
    const notice = savedNotice[channel];
    if (!res && !notice) return null;
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
        {res && (
          <div
            className="gateway-test-result mono"
            style={{
              padding: '7px 10px',
              borderRadius: 9,
              fontSize: 11.5,
              display: 'flex',
              alignItems: 'flex-start',
              gap: 6,
              background: res.ok ? 'var(--status-edited-bg)' : 'var(--danger-bg)',
              color: res.ok ? 'var(--status-edited)' : 'var(--danger)',
              borderColor: 'transparent',
            }}
          >
            {res.ok ? (
              <CheckCircle2 size={13} style={{ flexShrink: 0, marginTop: 2 }} />
            ) : (
              <AlertCircle size={13} style={{ flexShrink: 0, marginTop: 2 }} />
            )}
            <span style={{ wordBreak: 'break-word' }}>
              {res.ok
                ? `连通成功${res.latencyMs != null ? ` (${res.latencyMs}ms)` : ''}${res.detail ? ` · ${res.detail}` : ''}`
                : `连接失败：${res.error || res.detail || '请检查地址与密钥'}`}
            </span>
          </div>
        )}
        {notice && (
          <div
            style={{
              fontSize: 11.5,
              color: notice.isError ? 'var(--danger)' : 'var(--status-edited)',
              fontWeight: 500,
            }}
          >
            {notice.text}
          </div>
        )}
      </div>
    );
  };

  const effectiveExportPath = localExportResult?.isError
    ? null
    : localExportResult?.path || lastExportPath;
  const effectiveDownloadUrl = localExportResult?.isError
    ? null
    : localExportResult?.downloadUrl ||
      lastExportDownloadUrl ||
      (effectiveExportPath && effectiveExportPath.startsWith('/exports/')
        ? effectiveExportPath
        : null);
  const exportIsError = Boolean(
    localExportResult?.isError || localExportResult?.note?.startsWith('导出失败')
  );

  const handleRebuildIndex = async () => {
    if (!onRebuildStorageIndex || rebuildingIndex) return;
    setRebuildingIndex(true);
    setRebuildFeedback(null);
    try {
      await onRebuildStorageIndex();
      setRebuildFeedback({
        ok: true,
        message: '已完成全量项目目录扫描与 SQLite WAL 索引重建',
      });
    } catch (err) {
      setRebuildFeedback({
        ok: false,
        message: `索引重建失败：${(err as Error).message}`,
      });
    } finally {
      setRebuildingIndex(false);
    }
  };

  const recentAuditList = useMemo(() => {
    const raw = Array.isArray(ledgerSummary?.recentAudit)
      ? ledgerSummary.recentAudit.slice(0, 20)
      : [];
    if (auditActorFilter === 'all') return raw;
    return raw.filter((item) => getAuditActorMeta(item.actor).normalized === auditActorFilter);
  }, [ledgerSummary, auditActorFilter]);

  // Resolve display names for defaults strip
  const resolveDefaultLabel = (cat: string): string => {
    const val = registryDefaults[cat];
    if (!val) return '未指定';
    const matched = registryModels.find((m) => m.id === val || m.name === val);
    return matched ? String(matched.name) : val;
  };

  return (
    <>
      {!embeddedMode ? (
        <div className="stage-header" style={{ alignItems: 'center' }}>
          <div style={{ minWidth: 220, flex: '1 1 320px' }}>
            <h1 className="stage-title">模型中心 · 外部 Agent (MCP & CLI) · 多形态交付</h1>
            <p className="stage-subtitle">
              多渠道管理 × 无限多类目模型注册（图 / 视频 / 音频 / LLM / 多模态），注册即出现在画布节点下拉中直接运行
            </p>
          </div>
          <div
            className="segmented"
            role="tablist"
            aria-label="连接中心功能切换"
            style={{ flexWrap: 'wrap', maxWidth: '100%' }}
          >
            {(
              [
                ['gateway', `模型中心 (${registryChannels.length} 渠道 · ${registryModels.length} 模型)`],
                [
                  'agents',
                  installedLocalAgentsCount > 0
                    ? `外部 Agent (${installedLocalAgentsCount} 本机就绪)`
                    : '外部 Agent (MCP & CLI)',
                ],
                ['plugins', `OpenAPI 插件 (${plugins.length})`],
                ['export', '多形态交付'],
                ['storage', '存储与账本 (SQLite WAL)'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={subTab === id}
                className={`seg-btn ${subTab === id ? 'active' : ''}`}
                onClick={() => setSubTab(id)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      ) : forcedSubTab === 'agents' ? (
        <div style={{ display: 'flex', justifyContent: 'flex-start', marginBottom: 12 }}>
          <div className="segmented" role="tablist" aria-label="外部协议切换">
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'agents'}
              className={`seg-btn ${subTab === 'agents' ? 'active' : ''}`}
              onClick={() => setSubTab('agents')}
            >
              外部 Agent 与 MCP
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'plugins'}
              className={`seg-btn ${subTab === 'plugins' ? 'active' : ''}`}
              onClick={() => setSubTab('plugins')}
            >
              OpenAPI 插件 ({plugins.length})
            </button>
          </div>
        </div>
      ) : null}

      <div
        className="stage-scroll"
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 16,
          ...(embeddedMode ? { padding: 0, overflow: 'visible' } : {}),
        }}
      >
        {/* TAB 1: 1-Minute Quick Setup + Collapsible Multi-Channel / Custom REST Advanced Center */}
        {subTab === 'gateway' && (
          <>
            <QuickProviderSetup
              mediaProviders={mediaProviders}
              onSaved={({ mediaProviders: nextMedia }) => {
                if (nextMedia && onSaveMediaProviders) {
                  void onSaveMediaProviders(nextMedia);
                }
              }}
            />

            <details className="surface-card" style={{ padding: '12px 16px' }}>
              <summary
                style={{
                  cursor: 'pointer',
                  fontWeight: 700,
                  fontSize: 13.5,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  listStyle: 'none',
                  color: 'var(--ink-primary)',
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <Sliders size={14} color="var(--accent)" />
                  开发者高级模型配置 · 多渠道 ({registryChannels.length}) / 自定义模型库 ({registryModels.length}) / REST JSON 模板
                </span>
                <span style={{ fontSize: 11.5, fontWeight: 500, color: 'var(--ink-tertiary)' }}>
                  展开 / 收起
                </span>
              </summary>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 16, marginTop: 14 }}>
            <div
              className="surface-card gateway-notice-banner"
              style={{
                padding: '12px 16px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: '1 1 320px' }}>
                <Sliders size={16} color="var(--accent)" style={{ flexShrink: 0 }} />
                <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                  <strong style={{ color: 'var(--ink-primary)' }}>真实执行 · 无限模型 · 零假占位：</strong>
                  所有渠道与模型密钥均仅存于本地 <code className="inline-code">workspaces/_custom_models.json</code>（GET 自动脱敏）。可为同一渠道挂载 10+ 模型并自由分配多类目归属。
                </div>
              </div>
              <span className="runtime-pill mono">Multi-Channel · Any Model · ComfyUI</span>
            </div>

            {/* ==============================================================
                ZONE A: MULTI-CHANNEL MANAGEMENT (Channels)
               ============================================================== */}
            <div className="surface-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  justifyContent: 'space-between',
                  gap: 12,
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ minWidth: 240, flex: '1 1 340px' }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      fontWeight: 700,
                      fontSize: 15,
                      color: 'var(--ink-primary)',
                    }}
                  >
                    <Server size={16} color="var(--accent)" />
                    多渠道管理 (Channels)
                    <span className="runtime-pill mono">{registryChannels.length} 个渠道</span>
                  </div>
                  <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)', marginTop: 4 }}>
                    先配置中转站 / 硅基流动 / 即梦 / 可灵 / Fal / 本地 ComfyUI 等渠道；下方模型库绑定渠道后自动继承 Base URL 与 API Key，无需重复粘贴。
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  {channelFormOpen ? (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        setChannelFormOpen(false);
                        setChannelFormFeedback(null);
                      }}
                    >
                      <X size={12} />
                      收起表单
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={openNewChannelForm}
                    >
                      <Plus size={13} />
                      新建渠道
                    </button>
                  )}
                </div>
              </div>

              {/* Quick Channel Presets */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 11.5, color: 'var(--ink-tertiary)', fontWeight: 600 }}>
                  常用渠道快建：
                </span>
                {CHANNEL_PRESETS.map((cp) => (
                  <button
                    key={cp.id}
                    type="button"
                    className="chip"
                    onClick={() => applyChannelPreset(cp)}
                  >
                    + {cp.label}
                  </button>
                ))}
              </div>

              {/* Channel Editor Form */}
              {channelFormOpen && (
                <form
                  onSubmit={handleSaveChannelForm}
                  style={{
                    padding: 14,
                    borderRadius: 14,
                    background: 'var(--bg-canvas)',
                    border: '1px solid var(--border-strong)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 11,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                    <div style={{ fontWeight: 700, fontSize: 13.5, color: 'var(--ink-primary)', display: 'flex', alignItems: 'center', gap: 7 }}>
                      <Link2 size={14} color="var(--accent)" />
                      {channelForm.id ? `编辑渠道：${channelForm.name || channelForm.id}` : '新建模型渠道'}
                    </div>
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
                        checked={channelForm.enabled}
                        onChange={(e) =>
                          setChannelForm((prev) => ({ ...prev, enabled: e.target.checked }))
                        }
                      />
                      启用该渠道
                    </label>
                  </div>

                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'minmax(180px, 1.4fr) minmax(150px, 1fr) minmax(240px, 2fr)',
                      gap: 10,
                    }}
                  >
                    <div className="field-group" style={{ minWidth: 0 }}>
                      <label className="field-label">渠道名称 *</label>
                      <input
                        className="apple-input"
                        placeholder="如：中转站 A / 硅基流动 / 即梦官方 / Fal.ai"
                        value={channelForm.name}
                        onChange={(e) => setChannelForm((prev) => ({ ...prev, name: e.target.value }))}
                      />
                    </div>
                    <div className="field-group" style={{ minWidth: 0 }}>
                      <label className="field-label">默认协议</label>
                      <AppleSelect
                        className="apple-select"
                        value={channelForm.protocol}
                        onChange={(val) =>
                          setChannelForm((prev) => ({
                            ...prev,
                            protocol: val as CustomModelProtocol,
                          }))
                        }
                      >
                        <option value="openai_compat">OpenAI 兼容 (openai_compat)</option>
                        <option value="async_poll">异步轮询网关 (async_poll)</option>
                        <option value="custom_http">自定义 HTTP (custom_http)</option>
                        <option value="comfyui">本地 ComfyUI (comfyui)</option>
                      </AppleSelect>
                    </div>
                    <div className="field-group" style={{ minWidth: 0 }}>
                      <label className="field-label">Base URL *</label>
                      <input
                        className="apple-input mono"
                        placeholder="https://api.example.com/v1"
                        value={channelForm.baseUrl}
                        onChange={(e) =>
                          setChannelForm((prev) => ({ ...prev, baseUrl: e.target.value }))
                        }
                      />
                    </div>
                  </div>

                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'minmax(130px, 1fr) minmax(100px, 0.7fr) minmax(190px, 1.6fr) minmax(160px, 1.2fr)',
                      gap: 10,
                    }}
                  >
                    <div className="field-group" style={{ minWidth: 0 }}>
                      <label className="field-label">鉴权头名</label>
                      <input
                        className="apple-input mono"
                        placeholder="Authorization / x-api-key"
                        value={channelForm.authHeaderName}
                        onChange={(e) =>
                          setChannelForm((prev) => ({ ...prev, authHeaderName: e.target.value }))
                        }
                      />
                    </div>
                    <div className="field-group" style={{ minWidth: 0 }}>
                      <label className="field-label">前缀 (可留空)</label>
                      <input
                        className="apple-input mono"
                        placeholder="Bearer / Key "
                        value={channelForm.authPrefix}
                        onChange={(e) =>
                          setChannelForm((prev) => ({ ...prev, authPrefix: e.target.value }))
                        }
                      />
                    </div>
                    <div className="field-group" style={{ minWidth: 0 }}>
                      <label className="field-label">渠道共享 API Key</label>
                      <input
                        type="password"
                        className="apple-input mono"
                        placeholder={
                          channelForm.hasApiKey
                            ? `已保存 (${channelForm.apiKeyMasked || '***'})，留空不变`
                            : 'sk-...（本地免鉴权可留空）'
                        }
                        value={channelForm.apiKey}
                        onChange={(e) =>
                          setChannelForm((prev) => ({ ...prev, apiKey: e.target.value }))
                        }
                      />
                    </div>
                    <div className="field-group" style={{ minWidth: 0 }}>
                      <label className="field-label">备注</label>
                      <input
                        className="apple-input"
                        placeholder="如：主力高并发 / 测试余额"
                        value={channelForm.note}
                        onChange={(e) => setChannelForm((prev) => ({ ...prev, note: e.target.value }))}
                      />
                    </div>
                  </div>

                  {channelFormFeedback && (
                    <div
                      className="gateway-test-result mono"
                      style={{
                        padding: '8px 11px',
                        borderRadius: 9,
                        fontSize: 11.5,
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: 6,
                        background: channelFormFeedback.ok
                          ? 'var(--status-edited-bg)'
                          : 'var(--danger-bg)',
                        color: channelFormFeedback.ok ? 'var(--status-edited)' : 'var(--danger)',
                        borderColor: 'transparent',
                      }}
                    >
                      {channelFormFeedback.ok ? (
                        <CheckCircle2 size={13} style={{ flexShrink: 0, marginTop: 2 }} />
                      ) : (
                        <AlertCircle size={13} style={{ flexShrink: 0, marginTop: 2 }} />
                      )}
                      <span style={{ wordBreak: 'break-word' }}>{channelFormFeedback.message}</span>
                    </div>
                  )}

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={testingChForm}
                      onClick={() => void handleTestChannelForm()}
                    >
                      {testingChForm ? <Loader2 size={12} /> : <Wifi size={12} />}
                      {testingChForm ? '探测中…' : '测试渠道连通性'}
                    </button>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          setChannelFormOpen(false);
                          setChannelFormFeedback(null);
                        }}
                      >
                        取消
                      </button>
                      <button type="submit" className="btn btn-sm btn-primary" disabled={savingCh}>
                        <Save size={12} />
                        {savingCh ? '保存中…' : channelForm.id ? '更新渠道' : '保存渠道'}
                      </button>
                    </div>
                  </div>
                </form>
              )}

              {!channelFormOpen && channelFormFeedback && (
                <div
                  className="gateway-test-result mono"
                  style={{
                    padding: '8px 11px',
                    borderRadius: 9,
                    fontSize: 11.5,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    background: channelFormFeedback.ok
                      ? 'var(--status-edited-bg)'
                      : 'var(--danger-bg)',
                    color: channelFormFeedback.ok ? 'var(--status-edited)' : 'var(--danger)',
                    borderColor: 'transparent',
                  }}
                >
                  {channelFormFeedback.ok ? <CheckCircle2 size={13} /> : <AlertCircle size={13} />}
                  <span>{channelFormFeedback.message}</span>
                </div>
              )}

              {/* Registered Channels Grid */}
              {registryChannels.length === 0 ? (
                <div
                  style={{
                    padding: '12px 14px',
                    borderRadius: 12,
                    background: 'var(--bg-canvas)',
                    border: '1px dashed var(--border-strong)',
                    fontSize: 12.5,
                    color: 'var(--ink-secondary)',
                  }}
                >
                  暂无已保存渠道。点上方「常用渠道快建」建一个共享中转站或本地 ComfyUI，也可以直接在下方模型库为单个模型独立配置端点。
                </div>
              ) : (
                <div className="auto-grid-3" style={{ alignItems: 'stretch' }}>
                  {registryChannels.map((ch) => {
                    const id = String(ch.id || ch.name);
                    const boundCount =
                      typeof ch.modelCount === 'number'
                        ? ch.modelCount
                        : registryModels.filter((m) => m.channelId === id).length;
                    const chTest = channelCardTests[id];
                    const disabled = ch.enabled === false;
                    return (
                      <div
                        key={id}
                        style={{
                          padding: '12px 13px',
                          borderRadius: 13,
                          background: 'var(--bg-canvas)',
                          border: '1px solid var(--border-hairline)',
                          opacity: disabled ? 0.65 : 1,
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 7,
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
                          <div style={{ fontWeight: 700, fontSize: 13.5, color: 'var(--ink-primary)', display: 'flex', alignItems: 'center', gap: 6 }}>
                            <Server size={13} color="var(--accent)" />
                            {ch.name}
                          </div>
                          <span className="runtime-pill mono">
                            {getProtocolLabel(String(ch.protocol || 'openai_compat'))}
                          </span>
                        </div>
                        <div className="mono" style={{ fontSize: 11.5, color: 'var(--ink-secondary)', wordBreak: 'break-all' }}>
                          {ch.baseUrl}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <span
                            className={`own-pill ${
                              ch.hasApiKey ? 'own-user_edited' : 'own-external_import'
                            }`}
                          >
                            {ch.hasApiKey ? `Key: ${ch.apiKeyMasked || '已保存'}` : '免 Key / 本地'}
                          </span>
                          <span className="runtime-pill mono">已挂载 {boundCount} 个模型</span>
                          {disabled && <span className="own-pill own-locked">已停用</span>}
                        </div>
                        {ch.note && (
                          <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>{ch.note}</div>
                        )}
                        {chTest && (
                          <div
                            className="gateway-test-result mono"
                            style={{
                              padding: '5px 8px',
                              borderRadius: 8,
                              fontSize: 11,
                              display: 'flex',
                              alignItems: 'flex-start',
                              gap: 5,
                              background: chTest.ok ? 'var(--status-edited-bg)' : 'var(--danger-bg)',
                              color: chTest.ok ? 'var(--status-edited)' : 'var(--danger)',
                              borderColor: 'transparent',
                            }}
                          >
                            {chTest.ok ? (
                              <CheckCircle2 size={12} style={{ flexShrink: 0, marginTop: 2 }} />
                            ) : (
                              <AlertCircle size={12} style={{ flexShrink: 0, marginTop: 2 }} />
                            )}
                            <span style={{ wordBreak: 'break-word' }}>
                              {chTest.ok
                                ? `已连通${chTest.latencyMs != null ? ` (${chTest.latencyMs}ms)` : ''}${chTest.detail ? ` · ${chTest.detail}` : ''}`
                                : `失败：${chTest.error || '请检查配置'}`}
                            </span>
                          </div>
                        )}
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, paddingTop: 4, marginTop: 'auto', flexWrap: 'wrap' }}>
                          <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => openModelFormForChannel(ch)}
                              title="在该渠道下快速挂载新模型"
                            >
                              <Plus size={11} />
                              挂载模型
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => editExistingChannel(ch)}
                            >
                              <Pencil size={11} />
                              编辑
                            </button>
                            {onTestChannel && (
                              <button
                                type="button"
                                className="btn btn-sm"
                                disabled={testingChannelCardId === id}
                                onClick={() => void handleTestChannelCard(ch)}
                              >
                                {testingChannelCardId === id ? <Loader2 size={11} /> : <Wifi size={11} />}
                                {testingChannelCardId === id ? '探测…' : '测活'}
                              </button>
                            )}
                          </div>
                          {onDeleteChannel && (
                            <button
                              type="button"
                              className="btn btn-sm btn-ghost"
                              style={{ color: 'var(--danger)' }}
                              disabled={deletingChannelCardId === id}
                              title={`删除渠道 ${ch.name}`}
                              aria-label={`删除渠道 ${ch.name}`}
                              onClick={() => void handleDeleteChannelCard(id)}
                            >
                              <Trash2 size={12} />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* ==============================================================
                ZONE B: MULTI-CATEGORY MODEL LIBRARY (Models · Any Model)
               ============================================================== */}
            <div className="surface-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  justifyContent: 'space-between',
                  gap: 12,
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ minWidth: 240, flex: '1 1 360px' }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      fontWeight: 700,
                      fontSize: 15,
                      color: 'var(--ink-primary)',
                    }}
                  >
                    <Layers size={16} color="var(--accent)" />
                    多类目模型库 (Connect Any Model)
                    <span className="runtime-pill mono">共 {registryModels.length} 个自定义模型</span>
                  </div>
                  <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)', marginTop: 4 }}>
                    不限数量，轻松管理 10+ 生图、10+ 生视频、10+ 音频模型；支持给任意模型自由打上多个类目标签（如同时归属图片 + 视频 + 音频），画布对应节点下拉立即可选。
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  {customFormOpen ? (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        setCustomFormOpen(false);
                        setCustomFormFeedback(null);
                      }}
                    >
                      <X size={12} />
                      收起表单
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={openNewCustomForm}
                    >
                      <Plus size={13} />
                      新增模型
                    </button>
                  )}
                </div>
              </div>

              {/* Per-Category Default Models Summary Strip */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  flexWrap: 'wrap',
                  padding: '8px 11px',
                  borderRadius: 10,
                  background: 'var(--bg-canvas)',
                  border: '1px solid var(--border-hairline)',
                }}
              >
                <span
                  style={{
                    fontSize: 11.5,
                    fontWeight: 600,
                    color: 'var(--ink-secondary)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                  }}
                >
                  <Star size={12} color="var(--status-locked)" />
                  各类目默认模型：
                </span>
                {DEFAULT_PRIMARY_CATEGORIES.map((cat) => {
                  const style = getCategoryStyle(cat);
                  const defName = resolveDefaultLabel(cat);
                  return (
                    <span
                      key={cat}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        fontSize: 11.5,
                        padding: '2px 8px',
                        borderRadius: 99,
                        background: 'var(--bg-surface)',
                        border: '1px solid var(--border-hairline)',
                        color: 'var(--ink-primary)',
                      }}
                    >
                      <span style={{ color: style.color, fontWeight: 600 }}>{style.label}</span>
                      <span className="mono" style={{ fontSize: 11, color: defName === '未指定' ? 'var(--ink-tertiary)' : 'var(--ink-primary)' }}>
                        {defName}
                      </span>
                    </span>
                  );
                })}
              </div>

              {/* Category Filter Bar */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                <div className="segmented" style={{ flexWrap: 'wrap', maxWidth: '100%' }}>
                  {filterTabs.map((tab) => {
                    const count = countForFilter(tab.id);
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        className={`seg-btn ${categoryFilter === tab.id ? 'active' : ''}`}
                        onClick={() => setCategoryFilter(tab.id)}
                      >
                        {tab.label} ({count})
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 4 One-Click Paradigm JSON Request Template Buttons */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--ink-secondary)', display: 'flex', alignItems: 'center', gap: 5 }}>
                  <Sparkles size={12} color="var(--accent)" />
                  一键预填请求模板（点击自动填好 JSON 请求体与字段提取路径）：
                </div>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                    gap: 8,
                  }}
                >
                  {CUSTOM_MODEL_PRESETS.map((preset) => {
                    const isPicked = activePresetId === preset.id && customFormOpen;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => applyPreset(preset)}
                        style={{
                          textAlign: 'left',
                          padding: '10px 12px',
                          borderRadius: 12,
                          border: isPicked
                            ? '1px solid var(--accent)'
                            : '1px solid var(--border-hairline)',
                          background: isPicked ? 'var(--accent-soft)' : 'var(--bg-canvas)',
                          color: 'var(--ink-primary)',
                          cursor: 'pointer',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 4,
                          transition: 'border-color 140ms ease, background 140ms ease',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, width: '100%' }}>
                          <span style={{ fontWeight: 600, fontSize: 12.5, color: 'var(--ink-primary)' }}>
                            {preset.label}
                          </span>
                          <span className="runtime-pill mono" style={{ flexShrink: 0 }}>
                            {preset.badge}
                          </span>
                        </div>
                        <span style={{ fontSize: 11.5, color: 'var(--ink-secondary)', lineHeight: 1.4 }}>
                          {preset.summary}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Model Registration / Edit Form */}
              {customFormOpen && (
                <form
                  onSubmit={handleSaveCustomForm}
                  style={{
                    padding: 14,
                    borderRadius: 14,
                    background: 'var(--bg-canvas)',
                    border: '1px solid var(--border-strong)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 12,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                    <div style={{ fontWeight: 700, fontSize: 13.5, color: 'var(--ink-primary)', display: 'flex', alignItems: 'center', gap: 7 }}>
                      <Plug size={14} color="var(--accent)" />
                      {customForm.id ? `编辑模型：${customForm.name || customForm.id}` : '注册新的自定义模型'}
                    </div>
                    {customForm.id && (
                      <button type="button" className="btn btn-sm btn-ghost" onClick={openNewCustomForm}>
                        切换为新增模型
                      </button>
                    )}
                  </div>

                  {/* Row 1: Channel Binding + Model Display Name + Upstream Model ID */}
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'minmax(180px, 1.3fr) minmax(190px, 1.5fr) minmax(160px, 1.2fr)',
                      gap: 10,
                    }}
                  >
                    <div className="field-group" style={{ minWidth: 0 }}>
                      <label className="field-label">所属渠道（自动继承 URL 与 Key）</label>
                      <AppleSelect
                        className="apple-select"
                        value={customForm.channelId}
                        onChange={(nextChId) => {
                          const bound = nextChId ? channelMap.get(nextChId) : null;
                          setCustomForm((prev) => ({
                            ...prev,
                            channelId: nextChId,
                            protocol:
                              bound &&
                              (bound.protocol === 'openai_compat' ||
                                bound.protocol === 'comfyui' ||
                                bound.protocol === 'async_poll' ||
                                bound.protocol === 'custom_http')
                                ? (bound.protocol as CustomModelProtocol)
                                : prev.protocol,
                          }));
                        }}
                      >
                        <option value="">独立端点（不绑定渠道）</option>
                        {registryChannels.map((ch) => (
                          <option key={ch.id} value={ch.id}>
                            {ch.name} {ch.hasApiKey ? '(含 Key)' : '(免 Key)'}
                          </option>
                        ))}
                      </AppleSelect>
                    </div>
                    <div className="field-group" style={{ minWidth: 0 }}>
                      <label className="field-label">画布显示名称 *</label>
                      <input
                        className="apple-input"
                        placeholder="如：即梦 4.0 / Flux Pro / 全能模型 A"
                        value={customForm.name}
                        onChange={(e) => setCustomForm((prev) => ({ ...prev, name: e.target.value }))}
                      />
                    </div>
                    <div className="field-group" style={{ minWidth: 0 }}>
                      <label className="field-label">上游模型 ID (modelId)</label>
                      <input
                        className="apple-input mono"
                        placeholder="如：flux-pro-1.1 / seedance-2.0"
                        value={customForm.modelId}
                        onChange={(e) => setCustomForm((prev) => ({ ...prev, modelId: e.target.value }))}
                      />
                    </div>
                  </div>

                  {/* Row 2: Free Multi-Category Capsule Picker */}
                  <div className="field-group">
                    <label className="field-label">
                      <span>自由多类目归属（可复选多个，画布对应模态节点下拉立即可见）</span>
                      <span className="mono" style={{ fontSize: 11, color: 'var(--accent)' }}>
                        已选 {customForm.categories.length} 个类目
                      </span>
                    </label>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      {STANDARD_CATEGORIES.map((cat) => {
                        const active = customForm.categories.some(
                          (c) => c.toLowerCase() === cat.id
                        );
                        const style = getCategoryStyle(cat.id);
                        return (
                          <button
                            key={cat.id}
                            type="button"
                            onClick={() => toggleFormCategory(cat.id)}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 5,
                              height: 28,
                              padding: '0 10px',
                              borderRadius: 99,
                              fontSize: 12,
                              fontWeight: active ? 600 : 500,
                              cursor: 'pointer',
                              border: active
                                ? `1px solid ${style.color}`
                                : '1px solid var(--border-hairline)',
                              background: active ? style.bg : 'var(--bg-surface)',
                              color: active ? style.color : 'var(--ink-secondary)',
                              transition: 'all 140ms ease',
                            }}
                          >
                            {active ? <Check size={11} /> : <Tag size={11} />}
                            {cat.label}
                          </button>
                        );
                      })}
                      {/* Custom user-added tags */}
                      {customForm.categories
                        .filter(
                          (c) => !STANDARD_CATEGORIES.some((sc) => sc.id === c.toLowerCase())
                        )
                        .map((customTag) => (
                          <button
                            key={customTag}
                            type="button"
                            onClick={() => toggleFormCategory(customTag)}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 4,
                              height: 28,
                              padding: '0 10px',
                              borderRadius: 99,
                              fontSize: 12,
                              fontWeight: 600,
                              cursor: 'pointer',
                              border: '1px solid var(--accent)',
                              background: 'var(--accent-soft)',
                              color: 'var(--accent)',
                            }}
                            title="点击移除该自定义类目"
                          >
                            {customTag}
                            <X size={11} />
                          </button>
                        ))}

                      {/* Inline add custom category input */}
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        <input
                          className="apple-input"
                          style={{ width: 132, height: 28, padding: '0 9px', fontSize: 11.5 }}
                          placeholder="自定义类目名…"
                          value={customCategoryDraft}
                          onChange={(e) => setCustomCategoryDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              addCustomCategoryTag();
                            }
                          }}
                        />
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={addCustomCategoryTag}
                          disabled={!customCategoryDraft.trim()}
                        >
                          <Plus size={11} />
                          添加
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Row 3: Protocol + Endpoint URL (optional override if channel bound) */}
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'minmax(160px, 1fr) minmax(260px, 2.2fr)',
                      gap: 10,
                    }}
                  >
                    <div className="field-group" style={{ minWidth: 0 }}>
                      <label className="field-label">接入协议</label>
                      <AppleSelect
                        className="apple-select"
                        value={customForm.protocol}
                        onChange={(val) =>
                          setCustomForm((prev) => ({
                            ...prev,
                            protocol: val as CustomModelProtocol,
                          }))
                        }
                      >
                        <option value="openai_compat">OpenAI 兼容 (openai_compat)</option>
                        <option value="async_poll">异步轮询任务 (async_poll)</option>
                        <option value="custom_http">同步自定义 HTTP (custom_http)</option>
                        <option value="comfyui">本地 ComfyUI (comfyui)</option>
                      </AppleSelect>
                    </div>
                    <div className="field-group" style={{ minWidth: 0 }}>
                      <label className="field-label">
                        {selectedBoundChannel
                          ? `端点覆盖 / 相对路径（留空继承 ${selectedBoundChannel.baseUrl}）`
                          : '提交端点 URL (endpointUrl) *'}
                      </label>
                      <input
                        className="apple-input mono"
                        placeholder={
                          selectedBoundChannel
                            ? '留空自动继承渠道地址，或填相对路径如 /videos/generations'
                            : 'https://api.example.com/v1/images/generations'
                        }
                        value={customForm.endpointUrl}
                        onChange={(e) =>
                          setCustomForm((prev) => ({ ...prev, endpointUrl: e.target.value }))
                        }
                      />
                    </div>
                  </div>

                  {/* Auth Override Row (shown directly if standalone, or expandable if channel-bound) */}
                  {selectedBoundChannel && !showAdvancedModelAuth ? (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        padding: '7px 10px',
                        borderRadius: 9,
                        background: 'var(--bg-surface)',
                        border: '1px solid var(--border-hairline)',
                        fontSize: 12,
                        color: 'var(--ink-secondary)',
                        flexWrap: 'wrap',
                      }}
                    >
                      <span>
                        已继承渠道 <strong style={{ color: 'var(--ink-primary)' }}>{selectedBoundChannel.name}</strong> 的鉴权配置（
                        {selectedBoundChannel.hasApiKey
                          ? `Key: ${selectedBoundChannel.apiKeyMasked}`
                          : '免 Key / 本地'}
                        ）
                      </span>
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        onClick={() => setShowAdvancedModelAuth(true)}
                      >
                        单模型独立覆盖 Key / Header
                      </button>
                    </div>
                  ) : (
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'minmax(130px, 1fr) minmax(100px, 0.75fr) minmax(200px, 1.8fr)',
                        gap: 10,
                      }}
                    >
                      <div className="field-group" style={{ minWidth: 0 }}>
                        <label className="field-label">
                          鉴权头名{selectedBoundChannel ? '（留空继承渠道）' : ''}
                        </label>
                        <input
                          className="apple-input mono"
                          placeholder={selectedBoundChannel?.authHeaderName || 'Authorization / x-api-key'}
                          value={customForm.authHeaderName}
                          onChange={(e) =>
                            setCustomForm((prev) => ({ ...prev, authHeaderName: e.target.value }))
                          }
                        />
                      </div>
                      <div className="field-group" style={{ minWidth: 0 }}>
                        <label className="field-label">鉴权前缀 (可留空)</label>
                        <input
                          className="apple-input mono"
                          placeholder={selectedBoundChannel?.authPrefix ?? 'Bearer '}
                          value={customForm.authPrefix}
                          onChange={(e) =>
                            setCustomForm((prev) => ({ ...prev, authPrefix: e.target.value }))
                          }
                        />
                      </div>
                      <div className="field-group" style={{ minWidth: 0 }}>
                        <label className="field-label">
                          {selectedBoundChannel ? '独立覆盖 API Key（留空继承渠道）' : 'API Key（仅存本地）'}
                        </label>
                        <input
                          type="password"
                          className="apple-input mono"
                          placeholder={
                            customForm.hasApiKey
                              ? `已保存 (${customForm.apiKeyMasked || '***'})，留空保持`
                              : selectedBoundChannel
                                ? '留空自动使用所属渠道 Key'
                                : 'sk-...（本地免鉴权可留空）'
                          }
                          value={customForm.apiKey}
                          onChange={(e) =>
                            setCustomForm((prev) => ({ ...prev, apiKey: e.target.value }))
                          }
                        />
                      </div>
                    </div>
                  )}

                  {/* Async Poll Row */}
                  {(customForm.protocol === 'async_poll' ||
                    customForm.pollUrlTemplate.trim() !== '' ||
                    customForm.taskIdPath.trim() !== '') && (
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'minmax(240px, 2fr) minmax(160px, 1fr)',
                        gap: 10,
                      }}
                    >
                      <div className="field-group" style={{ minWidth: 0 }}>
                        <label className="field-label">
                          异步轮询 URL 模板（支持 {'{{taskId}}'}）
                        </label>
                        <input
                          className="apple-input mono"
                          placeholder="https://api.xxx.com/tasks/{{taskId}}"
                          value={customForm.pollUrlTemplate}
                          onChange={(e) =>
                            setCustomForm((prev) => ({
                              ...prev,
                              pollUrlTemplate: e.target.value,
                            }))
                          }
                        />
                      </div>
                      <div className="field-group" style={{ minWidth: 0 }}>
                        <label className="field-label">任务 ID 提取路径 (taskIdPath)</label>
                        <input
                          className="apple-input mono"
                          placeholder="id / data.task_id / request_id"
                          value={customForm.taskIdPath}
                          onChange={(e) =>
                            setCustomForm((prev) => ({ ...prev, taskIdPath: e.target.value }))
                          }
                        />
                      </div>
                    </div>
                  )}

                  {/* Result Path, Cost, Note */}
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'minmax(160px, 1.3fr) minmax(90px, 0.6fr) minmax(180px, 1.5fr)',
                      gap: 10,
                    }}
                  >
                    <div className="field-group" style={{ minWidth: 0 }}>
                      <label className="field-label">输出结果点路径 (resultUrlPath)</label>
                      <input
                        className="apple-input mono"
                        placeholder="data.0.url / output.0 / video.url / audio_url"
                        value={customForm.resultUrlPath}
                        onChange={(e) =>
                          setCustomForm((prev) => ({ ...prev, resultUrlPath: e.target.value }))
                        }
                      />
                    </div>
                    <div className="field-group" style={{ minWidth: 0 }}>
                      <label className="field-label">参考单价 ($)</label>
                      <input
                        type="number"
                        step="0.001"
                        min="0"
                        className="apple-input mono"
                        placeholder="0.02"
                        value={customForm.costPerUnit}
                        onChange={(e) =>
                          setCustomForm((prev) => ({ ...prev, costPerUnit: e.target.value }))
                        }
                      />
                    </div>
                    <div className="field-group" style={{ minWidth: 0 }}>
                      <label className="field-label">备注</label>
                      <input
                        className="apple-input"
                        placeholder="如：4K 写实 / 支持首尾帧 / 多模态主力"
                        value={customForm.note}
                        onChange={(e) => setCustomForm((prev) => ({ ...prev, note: e.target.value }))}
                      />
                    </div>
                  </div>

                  {/* Request Body JSON Template */}
                  <div className="field-group">
                    <div className="field-label" style={{ flexWrap: 'wrap', gap: 6 }}>
                      <span>请求体 JSON 模板 (requestTemplateJson · 留空则按协议自动构造)</span>
                      <span
                        className="mono"
                        style={{
                          fontSize: 11,
                          fontWeight: 600,
                          color: templateCheck.ok ? 'var(--status-edited)' : 'var(--danger)',
                        }}
                      >
                        {templateCheck.ok ? 'JSON 语法合法' : `语法待修正：${templateCheck.error}`}
                      </span>
                    </div>
                    <textarea
                      className="apple-textarea mono"
                      style={{
                        minHeight: 104,
                        fontSize: 11.5,
                        background: 'var(--bg-surface)',
                        color: 'var(--ink-primary)',
                      }}
                      placeholder='{"model":"{{model}}","prompt":"{{prompt}}","aspect_ratio":"{{aspectRatio}}"}'
                      value={customForm.requestTemplateJson}
                      onChange={(e) =>
                        setCustomForm((prev) => ({
                          ...prev,
                          requestTemplateJson: e.target.value,
                        }))
                      }
                    />
                    <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap', marginTop: 2 }}>
                      <span style={{ fontSize: 11, color: 'var(--ink-tertiary)' }}>点击复制变量：</span>
                      {TEMPLATE_PLACEHOLDERS.map((ph) => (
                        <button
                          key={ph}
                          type="button"
                          className="chip mono"
                          onClick={() => copyText(`ph-${ph}`, ph)}
                          title={`点击复制 ${ph}`}
                        >
                          {copiedId === `ph-${ph}` ? `已复制 ${ph}` : ph}
                        </button>
                      ))}
                    </div>
                  </div>

                  {customFormFeedback && (
                    <div
                      className="gateway-test-result mono"
                      style={{
                        padding: '8px 11px',
                        borderRadius: 9,
                        fontSize: 11.5,
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: 6,
                        background: customFormFeedback.ok
                          ? 'var(--status-edited-bg)'
                          : 'var(--danger-bg)',
                        color: customFormFeedback.ok ? 'var(--status-edited)' : 'var(--danger)',
                        borderColor: 'transparent',
                      }}
                    >
                      {customFormFeedback.ok ? (
                        <CheckCircle2 size={13} style={{ flexShrink: 0, marginTop: 2 }} />
                      ) : (
                        <AlertCircle size={13} style={{ flexShrink: 0, marginTop: 2 }} />
                      )}
                      <span style={{ wordBreak: 'break-word' }}>{customFormFeedback.message}</span>
                    </div>
                  )}

                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 8,
                      flexWrap: 'wrap',
                      paddingTop: 2,
                    }}
                  >
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={testingCustomForm}
                      onClick={() => void handleTestCustomForm()}
                    >
                      {testingCustomForm ? <Loader2 size={12} /> : <Wifi size={12} />}
                      {testingCustomForm ? '校验与探测中…' : '校验模板并测试连通性'}
                    </button>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          setCustomFormOpen(false);
                          setCustomFormFeedback(null);
                        }}
                      >
                        取消
                      </button>
                      <button
                        type="submit"
                        className="btn btn-sm btn-primary"
                        disabled={savingCustom}
                      >
                        <Save size={12} />
                        {savingCustom
                          ? '保存中…'
                          : customForm.id
                            ? '更新模型'
                            : '保存并注册到画布'}
                      </button>
                    </div>
                  </div>
                </form>
              )}

              {!customFormOpen && customFormFeedback && (
                <div
                  className="gateway-test-result mono"
                  style={{
                    padding: '8px 11px',
                    borderRadius: 9,
                    fontSize: 11.5,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    background: customFormFeedback.ok
                      ? 'var(--status-edited-bg)'
                      : 'var(--danger-bg)',
                    color: customFormFeedback.ok ? 'var(--status-edited)' : 'var(--danger)',
                    borderColor: 'transparent',
                  }}
                >
                  {customFormFeedback.ok ? <CheckCircle2 size={13} /> : <AlertCircle size={13} />}
                  <span>{customFormFeedback.message}</span>
                </div>
              )}

              {/* Registered Models Cards */}
              {filteredModels.length === 0 ? (
                <div
                  style={{
                    padding: '16px',
                    borderRadius: 12,
                    background: 'var(--bg-canvas)',
                    border: '1px dashed var(--border-strong)',
                    fontSize: 12.5,
                    color: 'var(--ink-secondary)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    flexWrap: 'wrap',
                  }}
                >
                  <span>
                    {registryModels.length === 0
                      ? '尚未注册自定义模型。点击上方任一模板按钮或「新增模型」，即可把任意图 / 视频 / 音频 / 多模态模型注册进画布下拉框。'
                      : `当前筛选类目下暂无模型（共有 ${registryModels.length} 个模型在其他类目中）。`}
                  </span>
                  {registryModels.length > 0 && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setCategoryFilter('all')}
                    >
                      查看全部模型
                    </button>
                  )}
                </div>
              ) : (
                <div className="auto-grid-2" style={{ alignItems: 'stretch' }}>
                  {filteredModels.map((m) => {
                    const id = String(m.id || m.name);
                    const cats = getModelCategories(m);
                    const boundChName =
                      m.channelName ||
                      (m.channelId ? channelMap.get(String(m.channelId))?.name : '') ||
                      '';
                    const displayEndpoint = m.effectiveEndpointUrl || m.endpointUrl || '继承渠道默认地址';
                    const cardTest = cardTestResults[id];

                    return (
                      <div
                        key={id}
                        style={{
                          padding: '13px 14px',
                          borderRadius: 14,
                          background: 'var(--bg-canvas)',
                          border: '1px solid var(--border-hairline)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 8,
                        }}
                      >
                        {/* Header: Name + Multi-Category Badges + Protocol */}
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'flex-start',
                            justifyContent: 'space-between',
                            gap: 8,
                            flexWrap: 'wrap',
                          }}
                        >
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 5, minWidth: 0, flex: 1 }}>
                            <div
                              style={{
                                fontWeight: 700,
                                fontSize: 13.5,
                                color: 'var(--ink-primary)',
                                display: 'flex',
                                alignItems: 'center',
                                gap: 6,
                                flexWrap: 'wrap',
                              }}
                            >
                              <span>{m.name}</span>
                              {boundChName && (
                                <span className="runtime-pill" style={{ color: 'var(--accent)' }}>
                                  渠道：{boundChName}
                                </span>
                              )}
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                              {cats.map((cat) => {
                                const cs = getCategoryStyle(cat);
                                const isDef =
                                  registryDefaults[cat] === id ||
                                  registryDefaults[cat] === m.name ||
                                  (Array.isArray(m.isDefaultFor) && m.isDefaultFor.includes(cat));
                                return (
                                  <span
                                    key={cat}
                                    style={{
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: 3,
                                      fontSize: 10.5,
                                      fontWeight: 600,
                                      padding: '2px 7px',
                                      borderRadius: 99,
                                      background: cs.bg,
                                      color: cs.color,
                                    }}
                                  >
                                    {isDef && <Star size={10} fill="currentColor" />}
                                    {cs.label}
                                  </span>
                                );
                              })}
                            </div>
                          </div>
                          <span className="runtime-pill mono">
                            {getProtocolLabel(String(m.protocol || 'custom_http'))}
                          </span>
                        </div>

                        {/* Endpoint & Metadata */}
                        <div
                          className="mono"
                          style={{
                            fontSize: 11.5,
                            color: 'var(--ink-secondary)',
                            wordBreak: 'break-all',
                          }}
                        >
                          {displayEndpoint}
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          {m.modelId && <span className="runtime-pill mono">model: {m.modelId}</span>}
                          <span
                            className={`own-pill ${
                              m.hasApiKey ? 'own-user_edited' : 'own-external_import'
                            }`}
                          >
                            {m.hasApiKey
                              ? m.keyInherited
                                ? `继承渠道 Key (${m.apiKeyMasked || '***'})`
                                : `Key: ${m.apiKeyMasked || '已保存'}`
                              : '无 Key / 本地'}
                          </span>
                          {m.resultUrlPath && (
                            <span className="runtime-pill mono">path: {m.resultUrlPath}</span>
                          )}
                          {Number(m.costPerUnit) > 0 && (
                            <span className="runtime-pill mono">${Number(m.costPerUnit)}</span>
                          )}
                        </div>

                        {m.note && (
                          <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>{m.note}</div>
                        )}

                        {/* One-Click Set Default Per Category */}
                        {onSetDefaultModel && (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                            {cats.map((cat) => {
                              const isDef =
                                registryDefaults[cat] === id ||
                                registryDefaults[cat] === m.name ||
                                (Array.isArray(m.isDefaultFor) && m.isDefaultFor.includes(cat));
                              const busy = settingDefaultKey === `${cat}:${id}`;
                              return (
                                <button
                                  key={`def-${cat}`}
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleToggleDefaultForCategory(cat, id, isDef)}
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 4,
                                    height: 22,
                                    padding: '0 8px',
                                    borderRadius: 99,
                                    fontSize: 11,
                                    fontWeight: isDef ? 600 : 500,
                                    cursor: 'pointer',
                                    border: isDef
                                      ? '1px solid var(--status-locked)'
                                      : '1px solid var(--border-hairline)',
                                    background: isDef ? 'var(--status-locked-bg)' : 'var(--bg-surface)',
                                    color: isDef ? 'var(--status-locked)' : 'var(--ink-secondary)',
                                  }}
                                >
                                  <Star size={10} fill={isDef ? 'currentColor' : 'none'} />
                                  {isDef
                                    ? `已为${getCategoryStyle(cat).label}默认`
                                    : `设为${getCategoryStyle(cat).label}默认`}
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {cardTest && (
                          <div
                            className="gateway-test-result mono"
                            style={{
                              padding: '6px 9px',
                              borderRadius: 8,
                              fontSize: 11,
                              display: 'flex',
                              alignItems: 'flex-start',
                              gap: 5,
                              background: cardTest.ok
                                ? 'var(--status-edited-bg)'
                                : 'var(--danger-bg)',
                              color: cardTest.ok ? 'var(--status-edited)' : 'var(--danger)',
                              borderColor: 'transparent',
                            }}
                          >
                            {cardTest.ok ? (
                              <CheckCircle2 size={12} style={{ flexShrink: 0, marginTop: 2 }} />
                            ) : (
                              <AlertCircle size={12} style={{ flexShrink: 0, marginTop: 2 }} />
                            )}
                            <span style={{ wordBreak: 'break-word' }}>
                              {cardTest.ok
                                ? `连通成功${cardTest.latencyMs != null ? ` (${cardTest.latencyMs}ms)` : ''}${cardTest.detail ? ` · ${cardTest.detail}` : ''}`
                                : `失败：${cardTest.error || '请检查配置'}`}
                            </span>
                          </div>
                        )}

                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: 8,
                            paddingTop: 4,
                            marginTop: 'auto',
                          }}
                        >
                          <div style={{ display: 'flex', gap: 6 }}>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => editExistingCustomModel(m)}
                            >
                              <Pencil size={11} />
                              编辑
                            </button>
                            {onTestCustomModel && (
                              <button
                                type="button"
                                className="btn btn-sm"
                                disabled={testingCardId === id}
                                onClick={() => void handleTestRegisteredCard(m)}
                              >
                                {testingCardId === id ? <Loader2 size={11} /> : <Wifi size={11} />}
                                {testingCardId === id ? '探测中…' : '测活'}
                              </button>
                            )}
                          </div>
                          {onDeleteCustomModel && (
                            <button
                              type="button"
                              className="btn btn-sm btn-ghost"
                              style={{ color: 'var(--danger)' }}
                              disabled={deletingCardId === id}
                              title={`删除自定义模型 ${m.name}`}
                              aria-label={`删除自定义模型 ${m.name}`}
                              onClick={() => void handleDeleteRegisteredCard(id)}
                            >
                              <Trash2 size={12} />
                              {deletingCardId === id ? '删除中…' : '删除'}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* ==============================================================
                ZONE C: LEGACY 4-CHANNEL QUICK FALLBACK (_media_providers.json)
               ============================================================== */}
            <div className="surface-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Sliders size={14} color="var(--ink-secondary)" />
                  <span style={{ fontWeight: 600, fontSize: 13.5, color: 'var(--ink-primary)' }}>
                    内置兜底单通道网关（生图 / 生视频 / 音频 / 本地 ComfyUI · 兼容{' '}
                    <code className="inline-code">_media_providers.json</code>）
                  </span>
                </div>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setShowLegacyChannels((v) => !v)}
                >
                  {showLegacyChannels ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                  {showLegacyChannels ? '收起兜底通道' : '展开配置内置兜底通道'}
                </button>
              </div>

              {showLegacyChannels && (
                <div className="auto-grid-2 gateway-grid" style={{ alignItems: 'stretch' }}>
                  {/* Image Channel */}
                  <div className="surface-card gateway-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <div style={{ fontWeight: 700, fontSize: 14, display: 'flex', alignItems: 'center', gap: 7, color: 'var(--ink-primary)' }}>
                        <ImageIcon size={15} color="var(--accent)" />
                        生图通道 · Image Provider
                      </div>
                      {renderChannelStatusBadge(imageCfg)}
                    </div>

                    <div className="field-group">
                      <label className="field-label">协议 / 供应商</label>
                      <AppleSelect
                        className="apple-select"
                        value={imageCfg.provider}
                        onChange={(next) => {
                          setImageCfg((prev) => ({
                            ...prev,
                            provider: next,
                            baseUrl:
                              next === 'gemini'
                                ? 'https://generativelanguage.googleapis.com/v1beta'
                                : next === 'comfyui'
                                  ? comfyCfg.baseUrl
                                  : prev.baseUrl || 'https://api.openai.com/v1',
                          }));
                        }}
                      >
                        <option value="unconfigured">未配置（运行前提示）</option>
                        <option value="openai_compat">OpenAI 兼容 (/images/generations)</option>
                        <option value="gemini">Google Gemini / Imagen</option>
                        <option value="comfyui">本地 ComfyUI 工作流</option>
                        <option value="custom_http">自定义 HTTP 接口</option>
                      </AppleSelect>
                    </div>

                    <div className="field-group">
                      <label className="field-label">Base URL / Endpoint</label>
                      <input
                        className="apple-input mono"
                        placeholder="https://api.openai.com/v1"
                        value={imageCfg.baseUrl}
                        onChange={(e) => setImageCfg((prev) => ({ ...prev, baseUrl: e.target.value }))}
                      />
                    </div>

                    <div className="grid-2">
                      <div className="field-group" style={{ minWidth: 0 }}>
                        <label className="field-label">API Key</label>
                        <input
                          type="password"
                          className="apple-input mono"
                          placeholder={
                            imageCfg.hasApiKey
                              ? `已保存 (${imageCfg.apiKeyMasked || '***'})，留空不变`
                              : 'sk-...'
                          }
                          value={imageCfg.apiKey}
                          onChange={(e) => setImageCfg((prev) => ({ ...prev, apiKey: e.target.value }))}
                        />
                      </div>
                      <div className="field-group" style={{ minWidth: 0 }}>
                        <label className="field-label">默认模型 Model</label>
                        <input
                          className="apple-input mono"
                          placeholder="gpt-image-1 / flux-pro"
                          value={imageCfg.model}
                          onChange={(e) => setImageCfg((prev) => ({ ...prev, model: e.target.value }))}
                        />
                      </div>
                    </div>

                    {renderTestFeedback('image')}

                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, paddingTop: 4, marginTop: 'auto' }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={testingChannel === 'image'}
                        onClick={() => void handleTestChannel('image')}
                      >
                        {testingChannel === 'image' ? <Loader2 size={12} /> : <Wifi size={12} />}
                        {testingChannel === 'image' ? '探测中…' : '测试连通性'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        disabled={savingChannel === 'image'}
                        onClick={() => void handleSaveChannel('image')}
                      >
                        <Save size={12} />
                        {savingChannel === 'image' ? '保存中…' : '保存配置'}
                      </button>
                    </div>
                  </div>

                  {/* Video Channel */}
                  <div className="surface-card gateway-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <div style={{ fontWeight: 700, fontSize: 14, display: 'flex', alignItems: 'center', gap: 7, color: 'var(--ink-primary)' }}>
                        <Video size={15} color="var(--status-agent)" />
                        生视频通道 · Video Provider
                      </div>
                      {renderChannelStatusBadge(videoCfg)}
                    </div>

                    <div className="field-group">
                      <label className="field-label">协议 / 供应商</label>
                      <AppleSelect
                        className="apple-select"
                        value={videoCfg.provider}
                        onChange={(next) => {
                          setVideoCfg((prev) => ({
                            ...prev,
                            provider: next,
                            baseUrl: next === 'comfyui' ? comfyCfg.baseUrl : prev.baseUrl,
                          }));
                        }}
                      >
                        <option value="unconfigured">未配置（运行前提示）</option>
                        <option value="openai_compat">OpenAI 兼容视频网关</option>
                        <option value="kling_compat">Kling · Seedance · MiniMax 兼容网关</option>
                        <option value="comfyui">本地 ComfyUI 视频工作流</option>
                        <option value="custom_http">自定义 HTTP 异步接口</option>
                      </AppleSelect>
                    </div>

                    <div className="field-group">
                      <label className="field-label">Base URL / Endpoint</label>
                      <input
                        className="apple-input mono"
                        placeholder="https://your-video-gateway/v1"
                        value={videoCfg.baseUrl}
                        onChange={(e) => setVideoCfg((prev) => ({ ...prev, baseUrl: e.target.value }))}
                      />
                    </div>

                    <div className="grid-2">
                      <div className="field-group" style={{ minWidth: 0 }}>
                        <label className="field-label">API Key</label>
                        <input
                          type="password"
                          className="apple-input mono"
                          placeholder={
                            videoCfg.hasApiKey
                              ? `已保存 (${videoCfg.apiKeyMasked || '***'})，留空不变`
                              : 'Bearer Key...'
                          }
                          value={videoCfg.apiKey}
                          onChange={(e) => setVideoCfg((prev) => ({ ...prev, apiKey: e.target.value }))}
                        />
                      </div>
                      <div className="field-group" style={{ minWidth: 0 }}>
                        <label className="field-label">默认模型 Model</label>
                        <input
                          className="apple-input mono"
                          placeholder="seedance-2.6 / kling-v2"
                          value={videoCfg.model}
                          onChange={(e) => setVideoCfg((prev) => ({ ...prev, model: e.target.value }))}
                        />
                      </div>
                    </div>

                    {renderTestFeedback('video')}

                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, paddingTop: 4, marginTop: 'auto' }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={testingChannel === 'video'}
                        onClick={() => void handleTestChannel('video')}
                      >
                        {testingChannel === 'video' ? <Loader2 size={12} /> : <Wifi size={12} />}
                        {testingChannel === 'video' ? '探测中…' : '测试连通性'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        disabled={savingChannel === 'video'}
                        onClick={() => void handleSaveChannel('video')}
                      >
                        <Save size={12} />
                        {savingChannel === 'video' ? '保存中…' : '保存配置'}
                      </button>
                    </div>
                  </div>

                  {/* Audio Channel */}
                  <div className="surface-card gateway-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <div style={{ fontWeight: 700, fontSize: 14, display: 'flex', alignItems: 'center', gap: 7, color: 'var(--ink-primary)' }}>
                        <Music size={15} color="var(--status-edited)" />
                        音频通道 · TTS · BGM · SFX
                      </div>
                      {renderChannelStatusBadge(audioCfg)}
                    </div>

                    <div className="field-group">
                      <label className="field-label">协议 / 供应商</label>
                      <AppleSelect
                        className="apple-select"
                        value={audioCfg.provider}
                        onChange={(next) => {
                          setAudioCfg((prev) => ({
                            ...prev,
                            provider: next,
                            baseUrl:
                              next === 'elevenlabs'
                                ? 'https://api.elevenlabs.io/v1'
                                : prev.baseUrl || 'https://api.openai.com/v1',
                          }));
                        }}
                      >
                        <option value="unconfigured">未配置（运行前提示）</option>
                        <option value="openai_compat">OpenAI Speech (/audio/speech)</option>
                        <option value="elevenlabs">ElevenLabs 语音与音效</option>
                        <option value="custom_http">自定义音频 HTTP 接口</option>
                      </AppleSelect>
                    </div>

                    <div className="field-group">
                      <label className="field-label">Base URL / Endpoint</label>
                      <input
                        className="apple-input mono"
                        placeholder="https://api.openai.com/v1"
                        value={audioCfg.baseUrl}
                        onChange={(e) => setAudioCfg((prev) => ({ ...prev, baseUrl: e.target.value }))}
                      />
                    </div>

                    <div className="grid-2">
                      <div className="field-group" style={{ minWidth: 0 }}>
                        <label className="field-label">API Key</label>
                        <input
                          type="password"
                          className="apple-input mono"
                          placeholder={
                            audioCfg.hasApiKey
                              ? `已保存 (${audioCfg.apiKeyMasked || '***'})，留空不变`
                              : 'sk-...'
                          }
                          value={audioCfg.apiKey}
                          onChange={(e) => setAudioCfg((prev) => ({ ...prev, apiKey: e.target.value }))}
                        />
                      </div>
                      <div className="field-group" style={{ minWidth: 0 }}>
                        <label className="field-label">模型 & 默认声线</label>
                        <div style={{ display: 'flex', gap: 6, minWidth: 0 }}>
                          <input
                            className="apple-input mono"
                            style={{ flex: 1, minWidth: 0 }}
                            placeholder="gpt-4o-mini-tts"
                            value={audioCfg.model}
                            onChange={(e) => setAudioCfg((prev) => ({ ...prev, model: e.target.value }))}
                          />
                          <input
                            className="apple-input mono"
                            style={{ width: 88, flexShrink: 0 }}
                            placeholder="alloy"
                            value={audioCfg.voice || ''}
                            onChange={(e) => setAudioCfg((prev) => ({ ...prev, voice: e.target.value }))}
                          />
                        </div>
                      </div>
                    </div>

                    {renderTestFeedback('audio')}

                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, paddingTop: 4, marginTop: 'auto' }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={testingChannel === 'audio'}
                        onClick={() => void handleTestChannel('audio')}
                      >
                        {testingChannel === 'audio' ? <Loader2 size={12} /> : <Wifi size={12} />}
                        {testingChannel === 'audio' ? '探测中…' : '测试连通性'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        disabled={savingChannel === 'audio'}
                        onClick={() => void handleSaveChannel('audio')}
                      >
                        <Save size={12} />
                        {savingChannel === 'audio' ? '保存中…' : '保存配置'}
                      </button>
                    </div>
                  </div>

                  {/* Local ComfyUI Channel */}
                  <div className="surface-card gateway-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <div style={{ fontWeight: 700, fontSize: 14, display: 'flex', alignItems: 'center', gap: 7, color: 'var(--ink-primary)' }}>
                        <Server size={15} color="var(--status-import)" />
                        本地 ComfyUI 引擎 · Local GPU
                      </div>
                      <span className="own-pill own-external_import">本地零抽成</span>
                    </div>

                    <div className="field-group">
                      <label className="field-label">ComfyUI 服务地址（默认 127.0.0.1:8188）</label>
                      <input
                        className="apple-input mono"
                        placeholder="http://127.0.0.1:8188"
                        value={comfyCfg.baseUrl}
                        onChange={(e) => setComfyCfg((prev) => ({ ...prev, baseUrl: e.target.value }))}
                      />
                    </div>

                    <div>
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        onClick={() => setShowComfyWorkflows((v) => !v)}
                      >
                        <Code2 size={12} />
                        {showComfyWorkflows ? '收起自定义 Workflow API JSON' : '可选：配置默认生图 / 视频 Workflow API JSON'}
                      </button>
                    </div>

                    {showComfyWorkflows && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        <div className="field-group">
                          <label className="field-label">生图 Workflow JSON（支持 {'{{prompt}}'} 占位符）</label>
                          <textarea
                            className="apple-textarea mono"
                            style={{ minHeight: 70, fontSize: 11 }}
                            placeholder='{"3":{"class_type":"KSampler",...}}'
                            value={comfyCfg.defaultImageWorkflowJson}
                            onChange={(e) =>
                              setComfyCfg((prev) => ({
                                ...prev,
                                defaultImageWorkflowJson: e.target.value,
                              }))
                            }
                          />
                        </div>
                        <div className="field-group">
                          <label className="field-label">生视频 Workflow JSON（支持 {'{{prompt}}'} 占位符）</label>
                          <textarea
                            className="apple-textarea mono"
                            style={{ minHeight: 70, fontSize: 11 }}
                            placeholder='{"1":{"class_type":"WanVideoSampler",...}}'
                            value={comfyCfg.defaultVideoWorkflowJson}
                            onChange={(e) =>
                              setComfyCfg((prev) => ({
                                ...prev,
                                defaultVideoWorkflowJson: e.target.value,
                              }))
                            }
                          />
                        </div>
                      </div>
                    )}

                    {renderTestFeedback('comfyui')}

                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, paddingTop: 4, marginTop: 'auto' }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={testingChannel === 'comfyui'}
                        onClick={() => void handleTestChannel('comfyui')}
                      >
                        {testingChannel === 'comfyui' ? <Loader2 size={12} /> : <Wifi size={12} />}
                        {testingChannel === 'comfyui' ? '探测中…' : '测试连通性'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        disabled={savingChannel === 'comfyui'}
                        onClick={() => void handleSaveChannel('comfyui')}
                      >
                        <Save size={12} />
                        {savingChannel === 'comfyui' ? '保存中…' : '保存配置'}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
              </div>
            </details>
          </>
        )}

        {/* TAB 2: External Agent Connection (Local Coding Agents + Standard MCP HTTP + Stdio + CLI + Live Playground) */}
        {subTab === 'agents' && (
          <>
            {/* Local Coding Agents Master-Detail Card (OpenTV-style 连接应用 adapted to Apple theme) */}
            <div className="surface-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: 10,
                }}
              >
                <div>
                  <div
                    style={{
                      fontWeight: 700,
                      fontSize: 15,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      color: 'var(--ink-primary)',
                      flexWrap: 'wrap',
                    }}
                  >
                    <Terminal size={15} color="var(--accent)" />
                    <span>本机 AI · 外部 Coding Agent 直连</span>
                    <span
                      className="mono"
                      style={{
                        fontSize: 11,
                        fontWeight: 600,
                        padding: '2px 8px',
                        borderRadius: 99,
                        background:
                          installedLocalAgentsCount > 0
                            ? 'var(--status-edited-bg)'
                            : 'var(--bg-subtle)',
                        color:
                          installedLocalAgentsCount > 0
                            ? 'var(--status-edited)'
                            : 'var(--ink-tertiary)',
                      }}
                    >
                      已探测 {installedLocalAgentsCount} / {effectiveLocalAgents.length} 可用 · $0 免 Key
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginTop: 3 }}>
                    直接复用本机已登录的 Coding Agent CLI，在画布文本节点与右侧「AI 创作搭子」零 Key 直调，并一键写入 MCP 实现反向操控画布。
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={!onRefreshLocalAgents || refreshingLocalAgents}
                  onClick={() => void handleRefreshLocalAgents()}
                >
                  <RefreshCw size={12} className={refreshingLocalAgents ? 'spin' : undefined} />
                  {refreshingLocalAgents ? '探测中…' : '刷新探测'}
                </button>
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))',
                  gap: 14,
                  alignItems: 'stretch',
                }}
              >
                {/* Left Column: Detected & Supported Local CLI Agents */}
                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                    padding: 8,
                    borderRadius: 12,
                    background: 'var(--bg-canvas)',
                    border: '1px solid var(--border-hairline)',
                  }}
                >
                  {effectiveLocalAgents.map((agent) => {
                    const isActive = selectedLocalAgent?.id === agent.id;
                    return (
                      <button
                        key={agent.id}
                        type="button"
                        onClick={() => setSelectedLocalAgentKey(agent.id)}
                        style={{
                          textAlign: 'left',
                          padding: '10px 11px',
                          borderRadius: 10,
                          border: `1px solid ${isActive ? 'var(--accent)' : 'var(--border-hairline)'}`,
                          background: isActive ? 'var(--accent-soft)' : 'var(--bg-surface)',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          gap: 10,
                          transition: 'all 120ms ease',
                        }}
                      >
                        <div
                          className="mono"
                          style={{
                            width: 34,
                            height: 34,
                            borderRadius: 9,
                            flexShrink: 0,
                            display: 'grid',
                            placeItems: 'center',
                            fontSize: 11,
                            fontWeight: 700,
                            letterSpacing: '0.02em',
                            background: agent.installed
                              ? 'var(--status-edited-bg)'
                              : 'var(--bg-subtle)',
                            color: agent.installed
                              ? 'var(--status-edited)'
                              : 'var(--ink-tertiary)',
                            border: '1px solid var(--border-hairline)',
                          }}
                        >
                          {getLocalAgentBadgeCode(agent.id)}
                        </div>
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 6,
                            }}
                          >
                            <span
                              style={{
                                fontWeight: 650,
                                fontSize: 13,
                                color: 'var(--ink-primary)',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {agent.name}
                            </span>
                            <span
                              className="mono"
                              style={{
                                fontSize: 10.5,
                                fontWeight: 700,
                                color: agent.installed
                                  ? 'var(--status-edited)'
                                  : 'var(--ink-tertiary)',
                                flexShrink: 0,
                              }}
                            >
                              {agent.costLabel || '$0'}
                            </span>
                          </div>
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: 5,
                              marginTop: 4,
                              flexWrap: 'wrap',
                            }}
                          >
                            <span
                              className="mono"
                              style={{ fontSize: 10.5, color: 'var(--ink-tertiary)' }}
                            >
                              {agent.cli}
                            </span>
                            {agent.installed ? (
                              <span
                                style={{
                                  fontSize: 10,
                                  fontWeight: 600,
                                  padding: '1px 6px',
                                  borderRadius: 99,
                                  background: 'var(--status-edited-bg)',
                                  color: 'var(--status-edited)',
                                }}
                              >
                                已安装
                              </span>
                            ) : (
                              <span
                                style={{
                                  fontSize: 10,
                                  fontWeight: 500,
                                  padding: '1px 6px',
                                  borderRadius: 99,
                                  background: 'var(--bg-subtle)',
                                  color: 'var(--ink-tertiary)',
                                }}
                              >
                                未检测到
                              </span>
                            )}
                            {agent.mcpConnected && (
                              <span
                                style={{
                                  fontSize: 10,
                                  fontWeight: 600,
                                  padding: '1px 6px',
                                  borderRadius: 99,
                                  background: 'var(--accent-soft)',
                                  color: 'var(--accent)',
                                }}
                              >
                                已连接 MCP
                              </span>
                            )}
                          </div>
                        </div>
                        <ChevronRight
                          size={14}
                          color={isActive ? 'var(--accent)' : 'var(--ink-tertiary)'}
                          style={{ flexShrink: 0 }}
                        />
                      </button>
                    );
                  })}
                </div>

                {/* Right Column: Selected Local CLI Agent Details & Actions */}
                {selectedLocalAgent && (() => {
                  const sel = selectedLocalAgent;
                  const syncBusy = syncingLocalAgentId === sel.id;
                  const testBusy = testingLocalAgentId === sel.id;
                  const syncFeedback = localAgentSyncMsg[sel.id];
                  const testOut = localAgentTestResults[sel.id];
                  const mcpToolCount = tools.length || 35;

                  return (
                    <div
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 12,
                        padding: 16,
                        borderRadius: 12,
                        background: 'var(--bg-surface)',
                        border: '1px solid var(--border-hairline)',
                        minWidth: 0,
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'flex-start',
                          justifyContent: 'space-between',
                          gap: 10,
                          flexWrap: 'wrap',
                        }}
                      >
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: 8,
                              flexWrap: 'wrap',
                            }}
                          >
                            <span style={{ fontWeight: 700, fontSize: 16, color: 'var(--ink-primary)' }}>
                              {sel.name}
                            </span>
                            <span className="runtime-pill mono">{sel.cli}</span>
                            {sel.installed ? (
                              <span
                                className="mono"
                                style={{
                                  fontSize: 11,
                                  fontWeight: 650,
                                  padding: '2px 8px',
                                  borderRadius: 99,
                                  background: 'var(--status-edited-bg)',
                                  color: 'var(--status-edited)',
                                }}
                              >
                                已安装 · {sel.costLabel || '$0'}
                              </span>
                            ) : (
                              <span
                                style={{
                                  fontSize: 11,
                                  fontWeight: 600,
                                  padding: '2px 8px',
                                  borderRadius: 99,
                                  background: 'var(--bg-subtle)',
                                  color: 'var(--ink-tertiary)',
                                }}
                              >
                                未检测到本机 CLI
                              </span>
                            )}
                            {sel.mcpConnected && (
                              <span
                                style={{
                                  fontSize: 11,
                                  fontWeight: 650,
                                  padding: '2px 8px',
                                  borderRadius: 99,
                                  background: 'var(--accent-soft)',
                                  color: 'var(--accent)',
                                }}
                              >
                                已接入 MCP
                              </span>
                            )}
                          </div>
                          <div
                            style={{
                              fontSize: 12.5,
                              color: 'var(--ink-secondary)',
                              marginTop: 5,
                              lineHeight: 1.5,
                            }}
                          >
                            {sel.description}
                          </div>
                        </div>
                        {sel.latencyHint && (
                          <span className="runtime-pill mono" style={{ flexShrink: 0 }}>
                            {sel.latencyHint}
                          </span>
                        )}
                      </div>

                      {/* Binary & MCP Config Path */}
                      <div
                        style={{
                          padding: '10px 12px',
                          borderRadius: 10,
                          background: 'var(--bg-canvas)',
                          border: '1px solid var(--border-hairline)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 6,
                          fontSize: 11.5,
                          minWidth: 0,
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                          <span style={{ color: 'var(--ink-tertiary)', fontWeight: 600, minWidth: 74, flexShrink: 0 }}>
                            CLI 路径
                          </span>
                          <span
                            className="mono"
                            title={sel.bin || `未在系统 PATH 中发现 ${sel.cli}（安装后点击「刷新探测」）`}
                            style={{
                              color: sel.bin ? 'var(--ink-primary)' : 'var(--ink-tertiary)',
                              flex: 1,
                              minWidth: 0,
                              wordBreak: 'break-all',
                              overflowWrap: 'anywhere',
                              lineHeight: 1.4,
                            }}
                          >
                            {sel.bin || `未在系统 PATH 中发现 ${sel.cli}（安装后点击「刷新探测」）`}
                          </span>
                        </div>
                        {sel.mcpConfigPath && (
                          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, minWidth: 0 }}>
                            <span style={{ color: 'var(--ink-tertiary)', fontWeight: 600, minWidth: 74, flexShrink: 0 }}>
                              MCP 配置
                            </span>
                            <span
                              className="mono"
                              title={sel.mcpConfigPath}
                              style={{
                                color: 'var(--ink-secondary)',
                                flex: 1,
                                minWidth: 0,
                                wordBreak: 'break-all',
                                overflowWrap: 'anywhere',
                                lineHeight: 1.4,
                              }}
                            >
                              {sel.mcpConfigPath}
                            </span>
                          </div>
                        )}
                      </div>

                      {/* Capabilities Checklist */}
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                          gap: 8,
                        }}
                      >
                        {[
                          {
                            title: '画布文本节点 $0 直调',
                            ready: sel.installed && sel.supportsNodeText,
                            detail: sel.supportsNodeText
                              ? sel.installed
                                ? '节点下拉可直接选用'
                                : '安装 CLI 后可用'
                              : '该客户端以 MCP 模式为主',
                          },
                          {
                            title: '右侧 AI 搭子大脑',
                            ready: sel.installed && sel.supportsNodeText,
                            detail: sel.supportsNodeText
                              ? sel.installed
                                ? '可在右侧面板切换'
                                : '安装 CLI 后可用'
                              : '不直接作为 CLI 大脑',
                          },
                          {
                            title: `MCP 反向操控 ${mcpToolCount} 工具`,
                            ready: Boolean(sel.mcpConnected),
                            detail: sel.mcpConnected ? '已写入本机 MCP 配置' : '点击下方一键接入',
                          },
                        ].map((cap) => (
                          <div
                            key={cap.title}
                            style={{
                              padding: '9px 10px',
                              borderRadius: 10,
                              background: cap.ready ? 'var(--status-edited-bg)' : 'var(--bg-canvas)',
                              border: `1px solid ${cap.ready ? 'transparent' : 'var(--border-hairline)'}`,
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 3,
                              height: '100%',
                            }}
                          >
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: 5,
                                fontSize: 12,
                                fontWeight: 650,
                                color: cap.ready ? 'var(--status-edited)' : 'var(--ink-primary)',
                              }}
                            >
                              {cap.ready ? (
                                <CheckCircle2 size={13} style={{ flexShrink: 0 }} />
                              ) : (
                                <Cpu size={13} color="var(--ink-tertiary)" style={{ flexShrink: 0 }} />
                              )}
                              <span>{cap.title}</span>
                            </div>
                            <span style={{ fontSize: 11, color: 'var(--ink-secondary)' }}>
                              {cap.detail}
                            </span>
                          </div>
                        ))}
                      </div>

                      {/* Action Buttons */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        {sel.mcpConnected ? (
                          <button
                            type="button"
                            className="btn btn-sm"
                            style={{ color: 'var(--danger)' }}
                            disabled={!onSyncLocalAgentMcp || syncBusy}
                            onClick={() => void handleSyncLocalAgentMcp(sel.id, 'disconnect')}
                          >
                            {syncBusy ? <Loader2 size={12} className="spin" /> : <X size={12} />}
                            {syncBusy ? '断开中…' : '断开 MCP'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={!onSyncLocalAgentMcp || syncBusy}
                            onClick={() => void handleSyncLocalAgentMcp(sel.id, 'connect')}
                          >
                            {syncBusy ? <Loader2 size={12} className="spin" /> : <Plug size={12} />}
                            {syncBusy ? '写入配置中…' : '一键接入 MCP'}
                          </button>
                        )}

                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={
                            !onTestLocalAgent ||
                            !sel.installed ||
                            !sel.supportsNodeText ||
                            testBusy
                          }
                          title={
                            !sel.installed
                              ? '未探测到本机 CLI'
                              : !sel.supportsNodeText
                                ? '该应用暂不支持 CLI 文本直调测试'
                                : '向本机 CLI 发送一条探活指令，验证零 Key 连通性'
                          }
                          onClick={() => void handleTestLocalAgent(sel.id)}
                        >
                          {testBusy ? <Loader2 size={12} className="spin" /> : <Zap size={12} />}
                          {testBusy ? '测试本机 AI 中…' : '测试本机 AI 连通'}
                        </button>

                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          disabled={!onRefreshLocalAgents || refreshingLocalAgents}
                          onClick={() => void handleRefreshLocalAgents()}
                        >
                          <RefreshCw size={12} className={refreshingLocalAgents ? 'spin' : undefined} />
                          刷新探测
                        </button>
                      </div>

                      {/* Inline MCP Sync Feedback */}
                      {syncFeedback && (
                        <div
                          style={{
                            padding: '8px 10px',
                            borderRadius: 9,
                            fontSize: 12,
                            display: 'flex',
                            alignItems: 'center',
                            gap: 6,
                            background: syncFeedback.ok ? 'var(--status-edited-bg)' : 'var(--danger-bg)',
                            color: syncFeedback.ok ? 'var(--status-edited)' : 'var(--danger)',
                          }}
                        >
                          {syncFeedback.ok ? <CheckCircle2 size={13} /> : <AlertCircle size={13} />}
                          <span>{syncFeedback.message}</span>
                        </div>
                      )}

                      {/* Inline Live Test Output Box */}
                      {testOut && (
                        <div
                          style={{
                            padding: '10px 12px',
                            borderRadius: 10,
                            background: testOut.ok ? 'var(--status-edited-bg)' : 'var(--danger-bg)',
                            border: '1px solid var(--border-hairline)',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 6,
                          }}
                        >
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 8,
                              fontSize: 12,
                              fontWeight: 650,
                              color: testOut.ok ? 'var(--status-edited)' : 'var(--danger)',
                            }}
                          >
                            <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                              {testOut.ok ? <CheckCircle2 size={13} /> : <AlertCircle size={13} />}
                              {testOut.ok ? '本机 AI 连通成功' : '本机 AI 测试失败'}
                            </span>
                            {typeof testOut.latencyMs === 'number' && (
                              <span className="mono" style={{ fontSize: 11 }}>
                                {testOut.latencyMs}ms
                              </span>
                            )}
                          </div>
                          {(testOut.text || testOut.error) && (
                            <pre
                              className="mono"
                              style={{
                                margin: 0,
                                padding: '8px 10px',
                                borderRadius: 8,
                                background: 'var(--bg-canvas)',
                                color: 'var(--ink-primary)',
                                fontSize: 11.5,
                                whiteSpace: 'pre-wrap',
                                wordBreak: 'break-word',
                                maxHeight: 140,
                                overflowY: 'auto',
                              }}
                            >
                              {testOut.ok ? testOut.text : testOut.error}
                            </pre>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            </div>

            <details className="surface-card" style={{ padding: '12px 16px' }}>
              <summary
                style={{
                  cursor: 'pointer',
                  fontWeight: 700,
                  fontSize: 13.5,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  listStyle: 'none',
                  color: 'var(--ink-primary)',
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <Code2 size={14} color="var(--accent)" />
                  开发者高级选项 · 手动 MCP 协议配置 / CLI 命令行 / {tools.length} 工具在线调试台
                </span>
                <span style={{ fontSize: 11.5, fontWeight: 500, color: 'var(--ink-tertiary)' }}>
                  展开 / 收起
                </span>
              </summary>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 14 }}>
            <div
              className="surface-card"
              style={{
                padding: '12px 16px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 10,
              }}
            >
              <div>
                <div style={{ fontWeight: 700, fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 8, color: 'var(--ink-primary)' }}>
                  <Plug size={14} color="var(--accent)" />
                  标准 MCP 接入协议（已实时暴露 {tools.length} 个可执行原子工具）
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginTop: 2 }}>
                  Streamable HTTP：<span className="mono">{mcpHttpUrl}</span> · Stdio 桥接：
                  <span className="mono">node server/mcp-stdio.mjs</span>
                </div>
              </div>
              <div className="segmented">
                <button
                  type="button"
                  className={`seg-btn ${mcpTransport === 'http' ? 'active' : ''}`}
                  onClick={() => setMcpTransport('http')}
                >
                  Streamable HTTP (/mcp)
                </button>
                <button
                  type="button"
                  className={`seg-btn ${mcpTransport === 'stdio' ? 'active' : ''}`}
                  onClick={() => setMcpTransport('stdio')}
                >
                  Stdio 进程桥接
                </button>
              </div>
            </div>

            <div className="auto-grid-2" style={{ alignItems: 'stretch' }}>
              {FALLBACK_MCP_CLIENTS.map((client) => {
                const isSelected = activeConnector === client.id;
                const serverSnippet =
                  mcpSetupSnippets?.[client.key] ||
                  mcpSetupSnippets?.[client.id] ||
                  (client.id === 'claude_code' ? mcpSetupSnippets?.claude : undefined);
                const title = serverSnippet?.title || client.title;
                const code =
                  mcpTransport === 'http'
                    ? serverSnippet?.httpConfig || client.httpConfig(mcpHttpUrl)
                    : serverSnippet?.stdioConfig || client.stdioConfig();
                const copyKey = `${client.id}-${mcpTransport}`;
                return (
                  <div
                    key={client.id}
                    className={`connector-card ${isSelected ? 'active' : ''}`}
                    style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, flexWrap: 'wrap' }}>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ fontWeight: 700, fontSize: 15, display: 'flex', alignItems: 'center', gap: 7, color: 'var(--ink-primary)' }}>
                          <Plug size={14} color="var(--accent)" />
                          {title}
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginTop: 2 }}>
                          {client.subtitle}
                        </div>
                      </div>
                      <span className="runtime-pill mono">
                        {mcpTransport === 'http' ? 'Streamable HTTP' : 'Stdio MCP'}
                      </span>
                    </div>

                    <pre
                      className="mono"
                      style={{
                        margin: 0,
                        padding: 11,
                        borderRadius: 10,
                        background: 'var(--bg-canvas)',
                        color: 'var(--ink-primary)',
                        border: '1px solid var(--border-hairline)',
                        fontSize: 11.5,
                        overflowX: 'auto',
                        whiteSpace: 'pre-wrap',
                        wordBreak: 'break-all',
                      }}
                    >
                      {code}
                    </pre>

                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginTop: 'auto', paddingTop: 2 }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => copyText(copyKey, code)}
                      >
                        {copiedId === copyKey ? <Check size={12} /> : <Copy size={12} />}
                        {copiedId === copyKey ? '已复制配置' : `复制 ${mcpTransport === 'http' ? 'HTTP' : 'Stdio'} 配置`}
                      </button>
                      <button
                        type="button"
                        className={`btn btn-sm ${isSelected ? 'btn-primary' : ''}`}
                        onClick={() => void onSelectConnector(client.id)}
                      >
                        {isSelected ? '当前主驱动 Agent' : '设为当前驱动'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Auteur CLI Quick Commands */}
            <div className="surface-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <div style={{ fontWeight: 700, fontSize: 14.5, display: 'flex', alignItems: 'center', gap: 7, color: 'var(--ink-primary)' }}>
                  <Terminal size={15} color="var(--accent)" />
                  同源 auteur CLI 命令行直出（支持 --json 供任意脚本/Agent 调用）
                </div>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => copyText('cli-cheatsheet', CLI_CHEATSHEET)}
                >
                  {copiedId === 'cli-cheatsheet' ? <Check size={12} /> : <Copy size={12} />}
                  {copiedId === 'cli-cheatsheet' ? '已复制命令' : '复制 CLI 示例'}
                </button>
              </div>
              <pre
                className="mono"
                style={{
                  margin: 0,
                  padding: 12,
                  borderRadius: 10,
                  background: 'var(--bg-canvas)',
                  color: 'var(--ink-primary)',
                  border: '1px solid var(--border-hairline)',
                  fontSize: 11.5,
                  overflowX: 'auto',
                }}
              >
                {CLI_CHEATSHEET}
              </pre>
            </div>

            {/* Live MCP Tools Playground */}
            <div className="auto-grid-2" style={{ alignItems: 'stretch' }}>
              <div className="surface-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <div style={{ fontWeight: 700, fontSize: 14.5, display: 'flex', alignItems: 'center', gap: 7, color: 'var(--ink-primary)' }}>
                    <Code2 size={15} color="var(--accent)" />
                    在线 MCP Tools 实测台（共 {tools.length} 个工具）
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => void runLiveTest('GET /api/openapi.json', onFetchOpenApi)}
                  >
                    OpenAPI 3.1
                  </button>
                </div>

                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {(['workspace_overview', 'project_list', 'canvas_get', 'job_list'] as const).map(
                    (quickTool) => (
                      <button
                        key={quickTool}
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          setSelectedTool(quickTool);
                          setToolArgsJson('{}');
                          void runLiveTest(quickTool, () => onRunMcpTool(quickTool, {}));
                        }}
                      >
                        <Play size={10} />
                        {quickTool}
                      </button>
                    )
                  )}
                </div>

                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <AppleSelect
                    className="apple-select mono"
                    style={{ flex: 1, fontSize: 12, minWidth: 0 }}
                    value={selectedTool}
                    onChange={(val) => setSelectedTool(val)}
                  >
                    {tools.length === 0 ? (
                      <option value="workspace_overview">workspace_overview</option>
                    ) : (
                      tools.map((t) => (
                        <option key={t.name} value={t.name}>
                          {t.name}
                        </option>
                      ))
                    )}
                  </AppleSelect>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => void handleRunCustomMcpTool()}
                  >
                    <Play size={11} />
                    实测调用
                  </button>
                </div>

                <textarea
                  className="apple-textarea mono"
                  style={{ minHeight: 54, fontSize: 11.5 }}
                  placeholder='输入 JSON 参数，如 {"format":"mp4"}'
                  value={toolArgsJson}
                  onChange={(e) => setToolArgsJson(e.target.value)}
                />

                <div style={{ maxHeight: 260, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {tools.map((t) => (
                    <div
                      key={t.name}
                      role="button"
                      tabIndex={0}
                      onClick={() => setSelectedTool(t.name)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedTool(t.name);
                        }
                      }}
                      style={{
                        padding: '8px 10px',
                        borderRadius: 10,
                        cursor: 'pointer',
                        background:
                          selectedTool === t.name ? 'var(--accent-soft)' : 'var(--bg-canvas)',
                        border:
                          selectedTool === t.name
                            ? '1px solid var(--accent)'
                            : '1px solid var(--border-hairline)',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 8,
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <span className="mono" style={{ fontWeight: 700, fontSize: 12, color: 'var(--accent)' }}>
                            {t.name}
                          </span>
                          {t.stage && <span className="runtime-pill">{t.stage}</span>}
                        </div>
                        <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)', marginTop: 2 }}>
                          {t.description}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="surface-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span style={{ fontWeight: 700, fontSize: 14.5, color: 'var(--ink-primary)' }}>
                    实时协议响应输出 (Live JSON)
                  </span>
                  <span className="runtime-pill mono">{mcpHttpUrl}</span>
                </div>
                <pre
                  className="mono"
                  style={{
                    margin: 0,
                    padding: 14,
                    borderRadius: 12,
                    background: 'var(--bg-canvas)',
                    color: 'var(--ink-primary)',
                    border: '1px solid var(--border-hairline)',
                    fontSize: 11.5,
                    flex: 1,
                    minHeight: 380,
                    maxHeight: 480,
                    overflow: 'auto',
                  }}
                >
                  {rpcOutput}
                </pre>
              </div>
            </div>
              </div>
            </details>
          </>
        )}

        {/* TAB 3: Custom Plugins / OpenAPI Adapters */}
        {subTab === 'plugins' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
              <div style={{ fontSize: 13, color: 'var(--ink-secondary)' }}>
                注册任意自定义 OpenAPI（生图 / 生视频 / 配音 / 口型同步 / ComfyUI / 本地 Webhook），调用时真实发起 HTTP 请求并落盘产出
              </div>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => {
                  setPlugError(null);
                  setAddingPlug((v) => !v);
                }}
              >
                {addingPlug ? <X size={13} /> : <Plus size={13} />}
                {addingPlug ? '收起表单' : '注册新 OpenAPI 适配器'}
              </button>
            </div>

            {addingPlug && (
              <form onSubmit={handleAddPlugin} className="surface-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div className="grid-2">
                  <div className="field-group" style={{ minWidth: 0 }}>
                    <label className="field-label">适配器名称 *</label>
                    <input
                      className="apple-input"
                      placeholder="如：自建 Seedance 网关 / 本地 ComfyUI"
                      value={plugName}
                      onChange={(e) => setPlugName(e.target.value)}
                    />
                  </div>
                  <div className="field-group" style={{ minWidth: 0 }}>
                    <label className="field-label">能力类型</label>
                    <AppleSelect className="apple-select" value={plugKind} onChange={(val) => setPlugKind(val)}>
                      <option value="openapi_video">视频生成 OpenAPI</option>
                      <option value="openapi_image">图像 / 三视图 OpenAPI</option>
                      <option value="openapi_audio">配音 / 音乐 / 音效 OpenAPI</option>
                      <option value="comfyui">本地 ComfyUI 工作流</option>
                      <option value="webhook">自定义本地脚本 / Webhook</option>
                    </AppleSelect>
                  </div>
                </div>
                <div className="grid-2">
                  <div className="field-group" style={{ minWidth: 0 }}>
                    <label className="field-label">Endpoint URL *</label>
                    <input
                      className="apple-input mono"
                      placeholder="https://... 或 http://127.0.0.1:8188/prompt"
                      value={plugEndpoint}
                      onChange={(e) => setPlugEndpoint(e.target.value)}
                    />
                  </div>
                  <div className="field-group" style={{ minWidth: 0 }}>
                    <label className="field-label">Authorization Header（可选，仅存本地）</label>
                    <input
                      type="password"
                      className="apple-input mono"
                      placeholder="Bearer sk-... 或 x-api-key: ..."
                      value={plugAuth}
                      onChange={(e) => setPlugAuth(e.target.value)}
                    />
                  </div>
                </div>
                {plugError && (
                  <div style={{ fontSize: 12, color: 'var(--danger)', display: 'flex', alignItems: 'center', gap: 6 }}>
                    <AlertCircle size={13} />
                    {plugError}
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                  <button type="button" className="btn btn-sm" onClick={() => setAddingPlug(false)}>
                    取消
                  </button>
                  <button type="submit" className="btn btn-primary btn-sm">
                    保存适配器
                  </button>
                </div>
              </form>
            )}

            {plugins.length === 0 ? (
              <div
                className="surface-card"
                style={{
                  textAlign: 'center',
                  padding: '28px 20px',
                  color: 'var(--ink-secondary)',
                  fontSize: 13,
                }}
              >
                当前项目尚未注册 OpenAPI 插件适配器。你可以点击右上角「注册新 OpenAPI 适配器」，或前往「模型中心」注册可直接在画布节点下拉选用的多类目模型。
              </div>
            ) : (
              <div className="auto-grid-2" style={{ alignItems: 'stretch' }}>
                {plugins.map((plug) => (
                  <div key={plug.id} className="surface-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <div style={{ fontWeight: 700, fontSize: 14, display: 'flex', alignItems: 'center', gap: 6, color: 'var(--ink-primary)' }}>
                        <Cpu size={14} color="var(--accent)" />
                        {plug.name}
                      </div>
                      <span className="runtime-pill mono">{plug.kind}</span>
                    </div>
                    <div className="mono" style={{ fontSize: 11.5, color: 'var(--accent)', wordBreak: 'break-all' }}>
                      {plug.method} {plug.endpoint}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>{plug.description}</div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 6, marginTop: 'auto' }}>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() => void onInvokePlugin(plug.id)}
                      >
                        <Play size={11} />
                        挂载画布并真实调用
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        style={{ color: 'var(--danger)' }}
                        title={`删除适配器 ${plug.name}`}
                        aria-label={`删除适配器 ${plug.name}`}
                        onClick={() => void onDeletePlugin(plug.id)}
                      >
                        <Trash2 size={12} />
                        删除
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 4: Multi-Format Deliverable Export */}
        {subTab === 'export' && (
          <>
            <div className="auto-grid-3" style={{ alignItems: 'stretch' }}>
              <div className="surface-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <Terminal size={20} color="var(--status-edited)" />
                <div style={{ fontWeight: 700, fontSize: 15, color: 'var(--ink-primary)' }}>
                  成片 MP4（真 FFmpeg 音画）
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)', flex: 1 }}>
                  支持从画布节点或分镜直出，真混入 A1/A2/A3 音轨与 BGM 闪避，并同步产出{' '}
                  <code className="inline-code">.srt</code> 字幕。
                </div>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={exportBusy !== null}
                  onClick={() => void handleTriggerExport('ffmpeg')}
                >
                  <Download size={13} />
                  {exportBusy === 'ffmpeg' ? 'FFmpeg 渲染中…' : '导出真音画 MP4'}
                </button>
              </div>

              <div className="surface-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <ImageIcon size={20} color="var(--accent)" />
                <div style={{ fontWeight: 700, fontSize: 15, color: 'var(--ink-primary)' }}>
                  纯图片 / 图集打包
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)', flex: 1 }}>
                  自动收集画布与分镜全部高清图片素材导出至{' '}
                  <code className="inline-code">exports/</code> 并附带清单，适合海报、三视图与电商视觉交付。
                </div>
                <button
                  type="button"
                  className="btn"
                  disabled={exportBusy !== null}
                  onClick={() => void handleTriggerExport('images')}
                >
                  <Download size={13} />
                  {exportBusy === 'images' ? '打包图集中…' : '导出图片素材包'}
                </button>
              </div>

              <div className="surface-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <Music size={20} color="var(--status-agent)" />
                <div style={{ fontWeight: 700, fontSize: 15, color: 'var(--ink-primary)' }}>
                  纯音频混音 MP3
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)', flex: 1 }}>
                  将时间线 A1/A2/A3 与画布音频节点经 FFmpeg 真混音输出为单一 MP3，适合配音、播客与 MV 音轨交付。
                </div>
                <button
                  type="button"
                  className="btn"
                  disabled={exportBusy !== null}
                  onClick={() => void handleTriggerExport('audio')}
                >
                  <Download size={13} />
                  {exportBusy === 'audio' ? '混音渲染中…' : '导出混音 MP3'}
                </button>
              </div>

              <div className="surface-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <FileText size={20} color="var(--accent)" />
                <div style={{ fontWeight: 700, fontSize: 15, color: 'var(--ink-primary)' }}>
                  剪映草稿工程
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)', flex: 1 }}>
                  按时长与顺序生成 <code className="inline-code">draft_content.json</code> 与{' '}
                  <code className="inline-code">draft_meta_info.json</code>，直连剪映二次精修。
                </div>
                <button
                  type="button"
                  className="btn"
                  disabled={exportBusy !== null}
                  onClick={() => void handleTriggerExport('jianying')}
                >
                  <Download size={13} />
                  {exportBusy === 'jianying' ? '导出中…' : '导出剪映草稿'}
                </button>
              </div>

              <div className="surface-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <Film size={20} color="var(--status-locked)" />
                <div style={{ fontWeight: 700, fontSize: 15, color: 'var(--ink-primary)' }}>
                  Final Cut Pro / DaVinci (FCPXML)
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)', flex: 1 }}>
                  生成标准 FCPXML 1.11 序列，携带景别、运镜与台词批注，兼容 FCPX 与 DaVinci Resolve。
                </div>
                <button
                  type="button"
                  className="btn"
                  disabled={exportBusy !== null}
                  onClick={() => void handleTriggerExport('fcpxml')}
                >
                  <Download size={13} />
                  {exportBusy === 'fcpxml' ? '导出中…' : '导出 FCPXML 1.11'}
                </button>
              </div>

              <div className="surface-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <FileText size={20} color="var(--status-import)" />
                <div style={{ fontWeight: 700, fontSize: 15, color: 'var(--ink-primary)' }}>
                  制作圣经与项目总包 (.md)
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)', flex: 1 }}>
                  打包项目定位、世界观、资产锚点、画布/分镜清单，方便团队交接或投喂任意外部 AI。
                </div>
                <button
                  type="button"
                  className="btn"
                  disabled={exportBusy !== null}
                  onClick={() => void handleTriggerExport('bible_pack')}
                >
                  <Download size={13} />
                  {exportBusy === 'bible_pack' ? '打包中…' : '导出制作圣经'}
                </button>
              </div>
            </div>

            {(effectiveExportPath || effectiveDownloadUrl || localExportResult?.note) && (
              <div
                className="surface-card export-result-banner"
                style={{
                  padding: '12px 16px',
                  fontSize: 12,
                  background: exportIsError ? 'var(--danger-bg)' : 'var(--status-edited-bg)',
                  color: exportIsError ? 'var(--danger)' : 'var(--status-edited)',
                  borderColor: 'transparent',
                  borderLeft: exportIsError
                    ? '3px solid var(--danger)'
                    : '3px solid var(--status-edited)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  flexWrap: 'wrap',
                }}
              >
                <div className="mono" style={{ wordBreak: 'break-all', display: 'flex', alignItems: 'center', gap: 6 }}>
                  {exportIsError ? <AlertCircle size={14} /> : <CheckCircle2 size={14} />}
                  <span>
                    {localExportResult?.note
                      ? `${localExportResult.note}${effectiveExportPath ? ` · ${effectiveExportPath}` : ''}`
                      : `最近导出成功：${effectiveExportPath || effectiveDownloadUrl}`}
                  </span>
                </div>
                {effectiveDownloadUrl && !exportIsError && (
                  <a
                    href={effectiveDownloadUrl}
                    target="_blank"
                    rel="noreferrer"
                    download
                    className="btn btn-sm btn-primary"
                    style={{ textDecoration: 'none' }}
                  >
                    <ExternalLink size={12} />
                    直接下载 / 打开产物
                  </a>
                )}
              </div>
            )}
          </>
        )}

        {/* TAB 5: 4-Layer Hybrid Storage Architecture + Cost Ledger + Audit Stream */}
        {subTab === 'storage' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            {/* Top Architecture Status & Rebuild Strip */}
            <div
              className="surface-card"
              style={{
                padding: '14px 18px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 14,
                flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 11, minWidth: 240, flex: '1 1 360px' }}>
                <div
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: 10,
                    background: 'var(--accent-soft)',
                    color: 'var(--accent)',
                    display: 'grid',
                    placeItems: 'center',
                    flexShrink: 0,
                  }}
                >
                  <Database size={17} />
                </div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 14.5, color: 'var(--ink-primary)', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span>4 层混合存储架构 · 实时健康状态</span>
                    <span className="own-pill own-user_edited mono">
                      {storageStatus?.journalMode ? `SQLite ${storageStatus.journalMode.toUpperCase()}` : 'SQLite WAL'}
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginTop: 3 }}>
                    L1 透明项目目录（含外部原地挂载） · L2 SQLite WAL 索引与账本 · L3 OS 密钥库 · L4 跨项目资产与 Undo/Redo 快照
                  </div>
                  {storageStatus?.dbPath && (
                    <div className="mono" style={{ fontSize: 11, color: 'var(--ink-tertiary)', marginTop: 4, wordBreak: 'break-all' }}>
                      索引库路径：<code className="inline-code">{storageStatus.dbPath}</code>
                    </div>
                  )}
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={rebuildingIndex || !onRebuildStorageIndex}
                  title={!onRebuildStorageIndex ? '当前宿主环境尚未挂载索引重建接口' : '重新扫描磁盘项目与全局资产并刷新 SQLite WAL 索引'}
                  onClick={() => void handleRebuildIndex()}
                >
                  {rebuildingIndex ? <Loader2 size={13} /> : <RefreshCw size={13} />}
                  {rebuildingIndex ? '正在重建索引…' : '重建 SQLite 索引'}
                </button>
              </div>
            </div>

            {rebuildFeedback && (
              <div
                className="surface-card"
                style={{
                  padding: '10px 14px',
                  fontSize: 12.5,
                  background: rebuildFeedback.ok ? 'var(--status-edited-bg)' : 'var(--danger-bg)',
                  color: rebuildFeedback.ok ? 'var(--status-edited)' : 'var(--danger)',
                  borderColor: 'transparent',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                }}
              >
                {rebuildFeedback.ok ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}
                <span>{rebuildFeedback.message}</span>
              </div>
            )}

            {/* 4-Layer Health Metrics Grid */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(215px, 1fr))',
                gap: 12,
              }}
            >
              <div className="surface-card" style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', color: 'var(--ink-secondary)', fontSize: 12 }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                    <HardDrive size={14} color="var(--accent)" />
                    SQLite WAL 引擎
                  </span>
                  <span className="runtime-pill mono">
                    {storageStatus?.journalMode?.toUpperCase() || 'WAL'}
                  </span>
                </div>
                <div className="mono" style={{ fontSize: 20, fontWeight: 700, letterSpacing: '-0.02em', color: 'var(--ink-primary)' }}>
                  {storageStatus ? formatBytes(storageStatus.dbSizeBytes) : '—'}
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--ink-tertiary)' }}>
                  {storageStatus?.engine || '等待读取本地存储状态'}
                </div>
              </div>

              <div className="surface-card" style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', color: 'var(--ink-secondary)', fontSize: 12 }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                    <ShieldCheck size={14} color="var(--status-edited)" />
                    OS 密钥库后端
                  </span>
                  <span className="own-pill own-user_edited">安全加密</span>
                </div>
                <div style={{ fontSize: 16, fontWeight: 700, letterSpacing: '-0.015em', color: 'var(--ink-primary)', paddingTop: 2 }}>
                  {storageStatus?.secretVaultBackend || '未探测'}
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--ink-tertiary)' }}>
                  API Key 由操作系统级安全容器托管
                </div>
              </div>

              <div className="surface-card" style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', color: 'var(--ink-secondary)', fontSize: 12 }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                    <FolderOpen size={14} color="var(--status-import)" />
                    项目 / 外部挂载
                  </span>
                  <span className="own-pill own-external_import mono">
                    {storageStatus ? `${storageStatus.linkedProjectCount} 外链` : '—'}
                  </span>
                </div>
                <div className="mono" style={{ fontSize: 20, fontWeight: 700, letterSpacing: '-0.02em', color: 'var(--ink-primary)' }}>
                  {storageStatus ? storageStatus.projectCount : '—'}
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--ink-tertiary)' }}>
                  含本地托管工程与原地链接文件夹
                </div>
              </div>

              <div className="surface-card" style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', color: 'var(--ink-secondary)', fontSize: 12 }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                    <Layers size={14} color="var(--status-agent)" />
                    全局资产索引
                  </span>
                  <span className="runtime-pill mono">跨项目秒搜</span>
                </div>
                <div className="mono" style={{ fontSize: 20, fontWeight: 700, letterSpacing: '-0.02em', color: 'var(--ink-primary)' }}>
                  {storageStatus ? storageStatus.globalAssetCount : '—'}
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--ink-tertiary)' }}>
                  可在任意工程资产库一键复用
                </div>
              </div>

              <div className="surface-card" style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', color: 'var(--ink-secondary)', fontSize: 12 }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                    <History size={14} color="var(--status-locked)" />
                    持久化 Undo/Redo
                  </span>
                  <span className="runtime-pill mono">
                    {storageStatus ? `${storageStatus.auditCount} 审计` : '—'}
                  </span>
                </div>
                <div className="mono" style={{ fontSize: 20, fontWeight: 700, letterSpacing: '-0.02em', color: 'var(--ink-primary)' }}>
                  {storageStatus ? storageStatus.historySnapshotCount : '—'}
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--ink-tertiary)' }}>
                  重启可恢复的历史状态快照数
                </div>
              </div>
            </div>

            {/* Model Cost Ledger */}
            <div className="surface-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 15, display: 'flex', alignItems: 'center', gap: 7, color: 'var(--ink-primary)' }}>
                    <Coins size={16} color="var(--accent)" />
                    模型调用费用账本 (Cost Ledger)
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginTop: 2 }}>
                    基于本地 SQLite 账本精确统计每次真实模型调用与项目花费
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span className="runtime-pill mono">
                    累计调用：{ledgerSummary?.callCount ?? 0} 次
                  </span>
                  <span
                    className="own-pill own-user_edited mono"
                    style={{ fontSize: 12, padding: '4px 10px' }}
                  >
                    总花费：{formatUsd(ledgerSummary?.totalCostUsd ?? storageStatus?.totalCostUsd ?? 0)}
                  </span>
                </div>
              </div>

              <div className="auto-grid-2" style={{ alignItems: 'stretch' }}>
                {/* By Model */}
                <div
                  style={{
                    padding: '13px 15px',
                    borderRadius: 13,
                    background: 'var(--bg-canvas)',
                    border: '1px solid var(--border-hairline)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                  }}
                >
                  <div style={{ fontWeight: 600, fontSize: 12.5, color: 'var(--ink-primary)', display: 'flex', justifyContent: 'space-between' }}>
                    <span>按模型汇总</span>
                    <span className="mono" style={{ fontSize: 11, color: 'var(--ink-tertiary)' }}>
                      {ledgerSummary?.byModel?.length ?? 0} 款模型
                    </span>
                  </div>
                  {!ledgerSummary?.byModel || ledgerSummary.byModel.length === 0 ? (
                    <div style={{ padding: '18px 8px', textAlign: 'center', fontSize: 12, color: 'var(--ink-tertiary)' }}>
                      暂无模型调用花费记录
                    </div>
                  ) : (
                    (() => {
                      const maxModelCost = Math.max(
                        0.0001,
                        ...ledgerSummary.byModel.map((m) => Number(m.costUsd || 0))
                      );
                      return (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
                          {ledgerSummary.byModel.map((row) => {
                            const ratio = Math.min(
                              100,
                              Math.max(4, Math.round((Number(row.costUsd || 0) / maxModelCost) * 100))
                            );
                            return (
                              <div key={row.modelName} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, fontSize: 12 }}>
                                  <span className="mono" style={{ fontWeight: 600, color: 'var(--ink-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                    {row.modelName}
                                  </span>
                                  <span className="mono" style={{ color: 'var(--ink-secondary)', flexShrink: 0 }}>
                                    {row.calls} 次 · <strong style={{ color: 'var(--ink-primary)' }}>{formatUsd(row.costUsd)}</strong>
                                  </span>
                                </div>
                                <div className="progress-bar">
                                  <div className="progress-fill" style={{ width: `${ratio}%` }} />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      );
                    })()
                  )}
                </div>

                {/* By Project */}
                <div
                  style={{
                    padding: '13px 15px',
                    borderRadius: 13,
                    background: 'var(--bg-canvas)',
                    border: '1px solid var(--border-hairline)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                  }}
                >
                  <div style={{ fontWeight: 600, fontSize: 12.5, color: 'var(--ink-primary)', display: 'flex', justifyContent: 'space-between' }}>
                    <span>按项目汇总</span>
                    <span className="mono" style={{ fontSize: 11, color: 'var(--ink-tertiary)' }}>
                      {ledgerSummary?.byProject?.length ?? 0} 个项目
                    </span>
                  </div>
                  {!ledgerSummary?.byProject || ledgerSummary.byProject.length === 0 ? (
                    <div style={{ padding: '18px 8px', textAlign: 'center', fontSize: 12, color: 'var(--ink-tertiary)' }}>
                      暂无项目维度花费记录
                    </div>
                  ) : (
                    (() => {
                      const maxProjCost = Math.max(
                        0.0001,
                        ...ledgerSummary.byProject.map((p) => Number(p.costUsd || 0))
                      );
                      return (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
                          {ledgerSummary.byProject.map((row) => {
                            const ratio = Math.min(
                              100,
                              Math.max(4, Math.round((Number(row.costUsd || 0) / maxProjCost) * 100))
                            );
                            return (
                              <div key={row.projectId} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, fontSize: 12 }}>
                                  <span className="mono" style={{ fontWeight: 600, color: 'var(--ink-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                    {row.projectId}
                                  </span>
                                  <span className="mono" style={{ color: 'var(--ink-secondary)', flexShrink: 0 }}>
                                    {row.calls} 次 · <strong style={{ color: 'var(--ink-primary)' }}>{formatUsd(row.costUsd)}</strong>
                                  </span>
                                </div>
                                <div className="progress-bar">
                                  <div
                                    className="progress-fill"
                                    style={{ width: `${ratio}%`, background: 'var(--status-agent)' }}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      );
                    })()
                  )}
                </div>
              </div>
            </div>

            {/* Agent + Human Collaborative Audit Stream */}
            <div className="surface-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 15, display: 'flex', alignItems: 'center', gap: 7, color: 'var(--ink-primary)' }}>
                    <Activity size={16} color="var(--status-agent)" />
                    Agent + Human 协作审计流（最近 20 条）
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginTop: 2 }}>
                    完整追踪 <code className="inline-code">human / agent / mcp / cli</code> 对工程、画布与资产的每一次变更
                  </div>
                </div>

                <div className="segmented">
                  {(
                    [
                      ['all', '全部'],
                      ['human', 'Human'],
                      ['agent', 'Agent'],
                      ['mcp', 'MCP'],
                      ['cli', 'CLI'],
                    ] as const
                  ).map(([actorKey, label]) => (
                    <button
                      key={actorKey}
                      type="button"
                      className={`seg-btn ${auditActorFilter === actorKey ? 'active' : ''}`}
                      onClick={() => setAuditActorFilter(actorKey)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {recentAuditList.length === 0 ? (
                <div
                  style={{
                    padding: '24px 16px',
                    borderRadius: 12,
                    background: 'var(--bg-canvas)',
                    border: '1px dashed var(--border-strong)',
                    textAlign: 'center',
                    fontSize: 12.5,
                    color: 'var(--ink-secondary)',
                  }}
                >
                  {ledgerSummary?.recentAudit && ledgerSummary.recentAudit.length > 0
                    ? '当前主体筛选下暂无审计记录'
                    : '暂无协作审计记录 · 人类编辑、内置导演 Agent、外部 MCP 或 CLI 发起操作后将自动落盘审计'}
                </div>
              ) : (
                <div style={{ overflowX: 'auto' }}>
                  <table className="apple-table">
                    <thead>
                      <tr>
                        <th style={{ width: 92 }}>执行主体</th>
                        <th style={{ width: 170 }}>工具 / 动作</th>
                        <th>变更摘要</th>
                        <th style={{ width: 96 }}>状态</th>
                        <th style={{ width: 126 }}>时间</th>
                      </tr>
                    </thead>
                    <tbody>
                      {recentAuditList.map((entry) => {
                        const actorMeta = getAuditActorMeta(entry.actor);
                        const stLower = String(entry.status || '').toLowerCase();
                        const isErr = stLower.includes('err') || stLower.includes('fail');
                        const isWarn = stLower.includes('skip') || stLower.includes('lock') || stLower.includes('pend');
                        return (
                          <tr key={entry.id}>
                            <td>
                              <span className={actorMeta.pillClass}>{actorMeta.label}</span>
                            </td>
                            <td className="mono" style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--ink-primary)' }}>
                              {entry.toolName}
                            </td>
                            <td style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                              {entry.summary || '—'}
                            </td>
                            <td>
                              <span
                                className={
                                  isErr
                                    ? 'own-pill'
                                    : isWarn
                                      ? 'own-pill own-locked'
                                      : 'own-pill own-user_edited'
                                }
                                style={
                                  isErr
                                    ? { background: 'var(--danger-bg)', color: 'var(--danger)' }
                                    : undefined
                                }
                              >
                                {entry.status || 'ok'}
                              </span>
                            </td>
                            <td className="mono" style={{ fontSize: 11.5, color: 'var(--ink-tertiary)', whiteSpace: 'nowrap' }}>
                              {formatAuditTime(entry.createdAt)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </>
  );
};
