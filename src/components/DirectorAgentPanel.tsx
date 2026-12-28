import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CornerDownLeft,
  Eye,
  EyeOff,
  Layers,
  Loader2,
  Lock,
  Plug,
  ShieldAlert,
  Sparkles,
  Square,
  Terminal,
  X,
  Zap,
} from 'lucide-react';
import type { AgentMessage, CanvasNode } from '../types';
import { AppleSelect } from './AppleSelect';

const QUICK_PROMPTS = [
  '在画布挂载 ComfyUI 外部精修节点并连线',
  '拉紧未锁定镜头的悬疑运镜',
  '批量生成未锁定镜头的视频',
  '新建第 2 集 EP02 并自动铺设画布',
];

const BLANK_EPISODE_PROMPTS = [
  '帮我根据本剧概念写第 1 集分场剧本',
  '拆解主角与核心场景写入资产圣经',
  '在画布搭一套 4 镜头标准短剧工作流',
  '规划前 12 集节奏与付费卡点',
];

interface ProviderPreset {
  id: string;
  label: string;
  presetName: string;
  provider: 'local' | 'openai_compat' | 'anthropic' | 'gemini';
  baseUrl: string;
  model: string;
  keyOptional?: boolean;
}

const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    presetName: 'OpenAI / Codex',
    provider: 'openai_compat',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-6.2-sol',
  },
  {
    id: 'anthropic',
    label: 'Claude',
    presetName: 'Claude (Anthropic)',
    provider: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    model: 'claude-sonnet-5-6',
  },
  {
    id: 'gemini',
    label: 'Gemini',
    presetName: 'Google Gemini',
    provider: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-3.8-flash',
  },
  {
    id: 'grok',
    label: 'Grok (xAI)',
    presetName: 'Grok (xAI)',
    provider: 'openai_compat',
    baseUrl: 'https://api.x.ai/v1',
    model: 'grok-3',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    presetName: 'DeepSeek',
    provider: 'openai_compat',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    presetName: 'OpenRouter',
    provider: 'openai_compat',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'anthropic/claude-sonnet-4',
  },
  {
    id: 'ollama',
    label: 'Ollama 本地',
    presetName: 'Ollama 本地',
    provider: 'openai_compat',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'qwen2.5:14b',
    keyOptional: true,
  },
  {
    id: 'custom',
    label: '自定义接口',
    presetName: '自定义 OpenAPI',
    provider: 'openai_compat',
    baseUrl: '',
    model: '',
  },
  {
    id: 'local',
    label: '本地离线',
    presetName: '本地离线引擎',
    provider: 'local',
    baseUrl: '',
    model: '',
    keyOptional: true,
  },
];

export interface AgentConfigDisplay {
  provider: string;
  presetName?: string;
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
  apiKeyMasked?: string;
  temperature?: number;
}

export interface AgentConfigSavePayload {
  provider: string;
  presetName?: string;
  baseUrl: string;
  apiKey?: string;
  model: string;
  temperature?: number;
}

export interface AgentConfigTestPayload {
  provider: string;
  baseUrl: string;
  apiKey?: string;
  model: string;
}

export interface AgentConfigTestResult {
  ok: boolean;
  latencyMs?: number;
  reply?: string;
  error?: string | null;
}

export interface AgentLiveStep {
  id: string;
  phase: string;
  tool?: string;
  summary: string;
  durationMs?: number;
  argsPreview?: string;
  approvalId?: string;
  status?: 'running' | 'ok' | 'skipped_locked' | 'waiting_approval' | 'error';
}

export interface PendingTurnApproval {
  approvalId: string;
  tool: string;
  summary: string;
  argsPreview?: string;
}

export interface LocalCliAgentInfo {
  id: string;
  modelId: string;
  name: string;
  cli: string;
  bin: string | null;
  installed: boolean;
  supportsNodeText: boolean;
  description: string;
  costLabel: string;
  latencyHint: string;
  mcpConfigPath?: string | null;
  mcpConnected?: boolean;
}

interface Props {
  messages: AgentMessage[];
  busy: boolean;
  prefill: string;
  selectedNodes?: CanvasNode[];
  onClearSelectedNodes?: () => void;
  onConsumePrefill: () => void;
  onSend: (prompt: string) => Promise<void>;
  enabledSkillsCount: number;
  agentConfig?: AgentConfigDisplay | null;
  onSaveAgentConfig?: (patch: AgentConfigSavePayload) => Promise<void>;
  onTestAgentConfig?: (cfg: AgentConfigTestPayload) => Promise<AgentConfigTestResult>;
  isBlankEpisode?: boolean;
  liveSteps?: AgentLiveStep[];
  liveVisionCount?: number;
  liveReplyText?: string;
  liveReasoningText?: string;
  pendingTurnApproval?: PendingTurnApproval | null;
  onResolveTurnApproval?: (approvalId: string, approve: boolean) => Promise<void>;
  onStop?: () => void;
  localAgents?: LocalCliAgentInfo[];
  selectedLocalAgentId?: string;
  onSelectLocalAgent?: (agentId: string) => void;
  onOpenSettings?: () => void;
}

function isLoopbackUrl(url: string): boolean {
  const s = String(url || '').toLowerCase();
  return s.includes('127.0.0.1') || s.includes('localhost') || s.includes('[::1]');
}

function renderRichLine(text: string): React.ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={i}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code key={i} className="inline-code">
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={i}>{part}</React.Fragment>;
  });
}

export const DirectorAgentPanel: React.FC<Props> = ({
  messages,
  busy,
  prefill,
  selectedNodes = [],
  onClearSelectedNodes,
  onConsumePrefill,
  onSend,
  enabledSkillsCount,
  agentConfig,
  onSaveAgentConfig,
  onTestAgentConfig,
  isBlankEpisode = false,
  liveSteps = [],
  liveVisionCount = 0,
  liveReplyText = '',
  liveReasoningText = '',
  pendingTurnApproval = null,
  onResolveTurnApproval,
  onStop,
  localAgents = [],
  selectedLocalAgentId,
  onSelectLocalAgent,
  onOpenSettings,
}) => {
  const [input, setInput] = useState('');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [internalLocalAgentId, setInternalLocalAgentId] = useState<string>('');
  const [resolvingApproval, setResolvingApproval] = useState<'approve' | 'reject' | null>(null);
  const [elapsedSec, setElapsedSec] = useState<number>(0);

  useEffect(() => {
    if (!busy) {
      setElapsedSec(0);
      return;
    }
    const started = Date.now();
    setElapsedSec(0);
    const timer = window.setInterval(() => {
      setElapsedSec((Date.now() - started) / 1000);
    }, 500);
    return () => window.clearInterval(timer);
  }, [busy]);

  // Built-in model config form state
  const [provider, setProvider] = useState<string>(agentConfig?.provider || 'local');
  const [presetName, setPresetName] = useState<string>(agentConfig?.presetName || '本地离线引擎');
  const [baseUrl, setBaseUrl] = useState<string>(agentConfig?.baseUrl || '');
  const [model, setModel] = useState<string>(agentConfig?.model || '');
  const [apiKey, setApiKey] = useState<string>('');
  const [temperature, setTemperature] = useState<number>(
    typeof agentConfig?.temperature === 'number' ? agentConfig.temperature : 0.7
  );
  const [showKey, setShowKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testResult, setTestResult] = useState<AgentConfigTestResult | null>(null);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);

  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!agentConfig) return;
    setProvider(agentConfig.provider || 'local');
    setPresetName(agentConfig.presetName || '本地离线引擎');
    setBaseUrl(agentConfig.baseUrl || '');
    setModel(agentConfig.model || '');
    setTemperature(typeof agentConfig.temperature === 'number' ? agentConfig.temperature : 0.7);
  }, [agentConfig]);

  useEffect(() => {
    if (prefill) {
      setInput(prefill);
      onConsumePrefill();
    }
  }, [prefill, onConsumePrefill]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [
    messages.length,
    busy,
    liveSteps.length,
    liveReplyText,
    liveReasoningText,
    pendingTurnApproval?.approvalId,
  ]);

  const submit = async () => {
    const trimmed = input.trim();
    if (!trimmed || busy) return;
    setInput('');
    await onSend(trimmed);
  };

  const isLiveLlmActive = Boolean(
    agentConfig &&
      agentConfig.provider &&
      agentConfig.provider !== 'local' &&
      agentConfig.model &&
      (agentConfig.hasApiKey || isLoopbackUrl(agentConfig.baseUrl))
  );

  const runnableLocalAgents = useMemo(
    () => (localAgents || []).filter((a) => a.installed && a.supportsNodeText),
    [localAgents]
  );

  const effectiveLocalAgentId =
    selectedLocalAgentId !== undefined ? selectedLocalAgentId : internalLocalAgentId;

  const handleSelectLocalAgent = (nextId: string) => {
    if (selectedLocalAgentId === undefined) {
      setInternalLocalAgentId(nextId);
    }
    onSelectLocalAgent?.(nextId);
  };

  const activeLocalAgent = useMemo(() => {
    if (effectiveLocalAgentId === 'api') return null;
    if (effectiveLocalAgentId) {
      return runnableLocalAgents.find((a) => a.id === effectiveLocalAgentId) || null;
    }
    if (isLiveLlmActive) return null;
    return runnableLocalAgents[0] || null;
  }, [effectiveLocalAgentId, runnableLocalAgents, isLiveLlmActive]);

  const isLocalCliBrainActive = Boolean(activeLocalAgent);

  const applyPreset = (preset: ProviderPreset) => {
    setProvider(preset.provider);
    setPresetName(preset.presetName);
    setBaseUrl(preset.baseUrl);
    setModel(preset.model);
    setTestResult(null);
    setSaveFeedback(null);
  };

  const handleTest = async () => {
    if (!onTestAgentConfig || testing) return;
    setTesting(true);
    setTestResult(null);
    setSaveFeedback(null);
    try {
      const res = await onTestAgentConfig({
        provider,
        baseUrl: baseUrl.trim(),
        apiKey: apiKey.trim() || undefined,
        model: model.trim(),
      });
      setTestResult(res);
    } catch (err) {
      setTestResult({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    if (!onSaveAgentConfig || saving) return;
    setSaving(true);
    setSaveFeedback(null);
    try {
      await onSaveAgentConfig({
        provider,
        presetName,
        baseUrl: baseUrl.trim(),
        apiKey: apiKey.trim() || undefined,
        model: model.trim(),
        temperature,
      });
      setApiKey('');
      setSaveFeedback('已保存并启用');
      setTimeout(() => {
        setSaveFeedback(null);
        setDrawerOpen(false);
      }, 650);
    } catch (err) {
      setTestResult({
        ok: false,
        error: `保存失败：${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setSaving(false);
    }
  };

  const starterChips = isBlankEpisode ? BLANK_EPISODE_PROMPTS : QUICK_PROMPTS;
  const hasMessages = messages.length > 0;
  const displayedChips = hasMessages ? starterChips.slice(0, 2) : starterChips;
  const activePresetId =
    PROVIDER_PRESETS.find((p) => p.presetName === presetName)?.id ||
    (provider === 'local' ? 'local' : provider === 'anthropic' ? 'anthropic' : provider === 'gemini' ? 'gemini' : 'custom');

  return (
    <aside className="agent-panel" aria-label="OpenStudio AI 助手">
      <div className="agent-header agent-header-compact">
        <div className="agent-header-top">
          <div className="agent-identity">
            <div className={`agent-orb${busy ? ' is-busy' : ''}`}>
              <div className="agent-orb-inner">
                <Sparkles size={12} color="var(--accent)" />
              </div>
            </div>
            <div style={{ minWidth: 0 }}>
              <div className="agent-title">AI 助手</div>
              <div className="agent-sub">
                {enabledSkillsCount > 0 ? `${enabledSkillsCount} 项规范` : 'Studio Copilot'}
              </div>
            </div>
          </div>

          <button
            type="button"
            className={`agent-engine-pill${!onOpenSettings && drawerOpen ? ' is-open' : ''}${isLiveLlmActive ? ' is-live' : ''}`}
            onClick={() => {
              if (onOpenSettings) {
                onOpenSettings();
                return;
              }
              setDrawerOpen((v) => !v);
              setTestResult(null);
              setSaveFeedback(null);
            }}
            title={
              isLiveLlmActive
                ? `内置模型 API：${agentConfig?.presetName || agentConfig?.provider} (${agentConfig?.model}) · 点击打开设置`
                : '配置内置模型 API（OpenAI / Claude / Gemini / DeepSeek / Ollama）'
            }
          >
            <span className="agent-engine-dot" />
            <span className={`agent-engine-name${isLiveLlmActive ? ' mono' : ''}`}>
              {isLiveLlmActive ? agentConfig?.model : '模型设置'}
            </span>
            {!onOpenSettings && (drawerOpen ? <ChevronUp size={11} /> : <ChevronDown size={11} />)}
          </button>
        </div>

        {/* Compact Local Assistant / Built-in Model Switcher Sub-bar */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            marginTop: 7,
            paddingTop: 7,
            borderTop: '1px solid var(--border-hairline)',
          }}
        >
          <span
            title={
              isLocalCliBrainActive
                ? `本机 AI 助手（免 Key）就绪：${activeLocalAgent?.name}`
                : isLiveLlmActive
                  ? `内置模型 API · ${agentConfig?.model}`
                  : '未配置内置模型 API 且未检测到本机助手，当前使用离线规则模式'
            }
            style={{
              width: 7,
              height: 7,
              borderRadius: 99,
              flexShrink: 0,
              background: isLocalCliBrainActive
                ? 'var(--status-edited)'
                : isLiveLlmActive
                  ? 'var(--accent)'
                  : 'var(--ink-tertiary)',
              boxShadow: isLocalCliBrainActive
                ? '0 0 0 3px var(--status-edited-bg)'
                : isLiveLlmActive
                  ? '0 0 0 3px var(--accent-soft)'
                  : 'none',
            }}
          />
          <Terminal size={11} color="var(--ink-tertiary)" style={{ flexShrink: 0 }} />
          <AppleSelect
            className="otv-mini-select"
            menuMinWidth={230}
            style={{
              flex: 1,
              minWidth: 0,
              height: 26,
              fontSize: 11.5,
              padding: '0 8px',
            }}
            aria-label="选择 AI 助手模型"
            title="切换 AI 助手模型（可使用本机 AI 助手免 Key 运行，或使用内置模型 API）"
            value={effectiveLocalAgentId}
            onChange={handleSelectLocalAgent}
          >
            <option value="">
              {isLiveLlmActive
                ? `内置模型 API · ${agentConfig?.model}（默认）`
                : runnableLocalAgents[0]
                  ? `自动优先本机 AI 助手（${runnableLocalAgents[0].name}）`
                  : '离线规则模式'}
            </option>
            {runnableLocalAgents.length > 0 && (
              <optgroup label="本机 AI 助手（免 Key）">
                {runnableLocalAgents.map((agent) => {
                  const costSuffix =
                    agent.costLabel && !agent.name.includes(agent.costLabel)
                      ? ` · ${agent.costLabel}`
                      : !agent.name.includes('$0')
                        ? ' · 免 Key'
                        : '';
                  return (
                    <option key={agent.id} value={agent.id}>
                      {`⚡ ${agent.name}${costSuffix}`}
                    </option>
                  );
                })}
              </optgroup>
            )}
            {effectiveLocalAgentId &&
              effectiveLocalAgentId !== 'api' &&
              !runnableLocalAgents.some((a) => a.id === effectiveLocalAgentId) && (
                <option value={effectiveLocalAgentId}>{`⚡ 本机 AI 助手（${effectiveLocalAgentId}）`}</option>
              )}
            <optgroup label="内置模型 API">
              <option value="api">
                {isLiveLlmActive && agentConfig?.model
                  ? `内置模型 API（${agentConfig.model}）`
                  : '内置模型 API'}
              </option>
            </optgroup>
          </AppleSelect>
          {isLocalCliBrainActive && (
            <span
              className="mono"
              style={{
                fontSize: 10,
                fontWeight: 700,
                padding: '2px 6px',
                borderRadius: 99,
                flexShrink: 0,
                background: 'var(--status-edited-bg)',
                color: 'var(--status-edited)',
              }}
            >
              {activeLocalAgent?.costLabel || '免 Key'}
            </span>
          )}
        </div>
      </div>

      {/* Inline Apple-Crafted Built-in Model Config Drawer (fallback only when onOpenSettings is absent) */}
      {!onOpenSettings && drawerOpen && (
        <div
          style={{
            borderBottom: '1px solid var(--border-hairline)',
            background: 'var(--bg-surface-2)',
            padding: '12px 14px',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            maxHeight: 430,
            overflowY: 'auto',
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 650, fontSize: 12 }}>
              <Plug size={13} color="var(--accent)" />
              <span>内置模型 API</span>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ height: 22, padding: '0 6px' }}
              onClick={() => setDrawerOpen(false)}
              aria-label="关闭模型配置抽屉"
            >
              <X size={13} />
            </button>
          </div>

          {/* Quick Provider Preset Grid */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
            {PROVIDER_PRESETS.map((preset) => {
              const selected = activePresetId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyPreset(preset)}
                  style={{
                    fontSize: 11,
                    fontWeight: selected ? 600 : 500,
                    padding: '4px 8px',
                    borderRadius: 8,
                    border: `1px solid ${selected ? 'var(--accent)' : 'var(--border-hairline)'}`,
                    background: selected ? 'var(--accent-soft)' : 'var(--bg-surface)',
                    color: selected ? 'var(--accent)' : 'var(--ink-secondary)',
                    cursor: 'pointer',
                    transition: 'all 120ms ease',
                  }}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          {provider === 'local' ? (
            <div
              style={{
                padding: '9px 10px',
                borderRadius: 10,
                background: 'var(--bg-subtle)',
                fontSize: 11.5,
                color: 'var(--ink-secondary)',
                lineHeight: 1.5,
              }}
            >
              离线规则模式零延迟、零费用，支持定稿防误改与快捷操作。选择上方任意云端模型或本地 Ollama，即可开启完整智能助手。
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="field-group" style={{ gap: 3 }}>
                <label className="field-label">
                  <span>Base URL</span>
                  <span className="mono" style={{ fontSize: 10, opacity: 0.75 }}>
                    {provider}
                  </span>
                </label>
                <input
                  type="text"
                  className="apple-input mono"
                  style={{ padding: '6px 9px', fontSize: 11.5 }}
                  placeholder="https://api.openai.com/v1"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                />
              </div>

              <div className="field-group" style={{ gap: 3 }}>
                <label className="field-label">
                  <span>Model</span>
                </label>
                <input
                  type="text"
                  className="apple-input mono"
                  style={{ padding: '6px 9px', fontSize: 11.5 }}
                  placeholder="gpt-6.2-sol / claude-sonnet-5-6 / gemini-3.8-flash"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                />
              </div>

              <div className="field-group" style={{ gap: 3 }}>
                <label className="field-label">
                  <span>API Key</span>
                  {agentConfig?.hasApiKey && (
                    <span className="mono" style={{ fontSize: 10, color: 'var(--status-edited)' }}>
                      已存 {agentConfig.apiKeyMasked || '••••'}
                    </span>
                  )}
                </label>
                <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                  <input
                    type={showKey ? 'text' : 'password'}
                    className="apple-input mono"
                    style={{ padding: '6px 32px 6px 9px', fontSize: 11.5 }}
                    placeholder={
                      agentConfig?.hasApiKey
                        ? '留空则沿用已保存的密钥'
                        : isLoopbackUrl(baseUrl)
                        ? '本地 Ollama 可留空'
                        : '粘贴 API Key（仅落盘本机）'
                    }
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    autoComplete="off"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((v) => !v)}
                    aria-label={showKey ? '隐藏密钥' : '显示密钥'}
                    style={{
                      position: 'absolute',
                      right: 6,
                      border: 'none',
                      background: 'transparent',
                      color: 'var(--ink-tertiary)',
                      cursor: 'pointer',
                      padding: 3,
                      display: 'grid',
                      placeItems: 'center',
                    }}
                  >
                    {showKey ? <EyeOff size={13} /> : <Eye size={13} />}
                  </button>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span style={{ fontSize: 11, color: 'var(--ink-secondary)' }}>创意温度 (Temperature)</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <input
                    type="range"
                    min={0}
                    max={1.4}
                    step={0.1}
                    value={temperature}
                    onChange={(e) => setTemperature(Number(e.target.value))}
                    style={{ width: 92, accentColor: 'var(--accent)' }}
                  />
                  <span className="mono" style={{ fontSize: 11, width: 24, textAlign: 'right' }}>
                    {temperature.toFixed(1)}
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Inline Connection Test Result */}
          {testResult && (
            <div
              style={{
                padding: '7px 9px',
                borderRadius: 9,
                fontSize: 11.5,
                lineHeight: 1.45,
                display: 'flex',
                alignItems: 'flex-start',
                gap: 6,
                background: testResult.ok ? 'var(--status-edited-bg)' : 'var(--danger-bg)',
                color: testResult.ok ? 'var(--status-edited)' : 'var(--danger)',
              }}
            >
              {testResult.ok ? (
                <CheckCircle2 size={13} style={{ flexShrink: 0, marginTop: 2 }} />
              ) : (
                <AlertCircle size={13} style={{ flexShrink: 0, marginTop: 2 }} />
              )}
              <div style={{ minWidth: 0, wordBreak: 'break-word' }}>
                {testResult.ok ? (
                  <>
                    <strong>连通成功</strong>
                    {typeof testResult.latencyMs === 'number' && (
                      <span className="mono"> · {testResult.latencyMs}ms</span>
                    )}
                    {testResult.reply && (
                      <div style={{ color: 'var(--ink-primary)', marginTop: 2, opacity: 0.9 }}>
                        「{testResult.reply}」
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <strong>连接失败</strong>：{testResult.error || '请检查配置与网络'}
                  </>
                )}
              </div>
            </div>
          )}

          {saveFeedback && (
            <div
              style={{
                fontSize: 11.5,
                color: 'var(--status-edited)',
                display: 'flex',
                alignItems: 'center',
                gap: 5,
                fontWeight: 600,
              }}
            >
              <CheckCircle2 size={13} />
              {saveFeedback}
            </div>
          )}

          <div style={{ display: 'flex', alignItems: 'center', gap: 7, paddingTop: 2 }}>
            <button
              type="button"
              className="btn btn-sm"
              style={{ flex: 1 }}
              disabled={testing || saving || !onTestAgentConfig}
              onClick={() => void handleTest()}
            >
              {testing ? <Loader2 size={12} className="spin" /> : <Zap size={12} />}
              {testing ? '测试中…' : '测试连通性'}
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              style={{ flex: 1 }}
              disabled={
                saving ||
                testing ||
                !onSaveAgentConfig ||
                (provider !== 'local' && !model.trim())
              }
              onClick={() => void handleSave()}
            >
              {saving ? '保存中…' : '保存并启用'}
            </button>
          </div>
        </div>
      )}

      <div className="agent-messages">
        {messages.map((msg) => {
          const traces = Array.isArray(msg.traces) ? msg.traces : [];
          const hasErrorTrace = traces.some((tr) => tr.status === 'error');
          const toolTraces = traces.filter((tr) => !tr.tool.startsWith('local_cli:') || tr.status === 'error');
          const totalDurMs = traces.reduce(
            (sum, tr) => sum + (typeof tr.durationMs === 'number' ? tr.durationMs : 0),
            0
          );
          const hasProcessDetails = Boolean(msg.reasoning) || traces.length > 0;
          const processLabel = hasErrorTrace
            ? '执行异常 · 展开查看原因'
            : toolTraces.length > 0
              ? `思考与执行过程 · 已执行 ${toolTraces.length} 项操作${totalDurMs > 0 ? ` · ${(totalDurMs / 1000).toFixed(1)}s` : ''}`
              : msg.reasoning
                ? `思考过程${totalDurMs > 0 ? ` · ${(totalDurMs / 1000).toFixed(1)}s` : ''}`
                : `执行记录${totalDurMs > 0 ? ` · ${(totalDurMs / 1000).toFixed(1)}s` : ''}`;

          return (
          <div
            key={msg.id}
            className={`msg-bubble ${msg.role === 'user' ? 'msg-user' : 'msg-assistant'}`}
          >
            {msg.role === 'assistant' && hasProcessDetails && (
              <details
                className="agent-reasoning-box"
                open={hasErrorTrace}
                style={{
                  marginBottom: 8,
                  borderColor: hasErrorTrace ? 'rgba(255, 69, 58, 0.35)' : undefined,
                }}
              >
                <summary style={{ color: hasErrorTrace ? 'var(--danger)' : undefined }}>
                  <Sparkles size={11} color={hasErrorTrace ? 'var(--danger)' : 'var(--accent)'} />
                  <span>{processLabel}</span>
                </summary>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
                  {msg.reasoning && (
                    <div className="agent-reasoning-body" style={{ marginTop: 0 }}>
                      {msg.reasoning}
                    </div>
                  )}
                  {traces.length > 0 && (
                    <div className="trace-list" style={{ marginBottom: 0 }}>
                      {traces.map((tr, idx) => {
                        const isError = tr.status === 'error';
                        return (
                          <div
                            key={idx}
                            className={`trace-pill ${tr.status}`}
                            title={tr.argsPreview || undefined}
                            style={
                              isError
                                ? { background: 'var(--danger-bg)', color: 'var(--danger)' }
                                : undefined
                            }
                          >
                            {tr.status === 'skipped_locked' ? (
                              <Lock size={11} style={{ flexShrink: 0 }} />
                            ) : tr.status === 'queued' ? (
                              <Zap size={11} style={{ flexShrink: 0 }} />
                            ) : tr.status === 'waiting_approval' ? (
                              <ShieldAlert size={11} style={{ flexShrink: 0 }} />
                            ) : isError ? (
                              <AlertCircle size={11} style={{ flexShrink: 0 }} />
                            ) : (
                              <CheckCircle2 size={11} style={{ flexShrink: 0 }} />
                            )}
                            <span className="mono" style={{ fontWeight: 600, flexShrink: 0 }}>
                              {tr.tool}
                            </span>
                            <span style={{ opacity: 0.92 }}>{tr.summary}</span>
                            {typeof tr.durationMs === 'number' && (
                              <span className="agent-step-dur mono">{tr.durationMs}ms</span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </details>
            )}
            <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.6 }}>
              {renderRichLine(msg.content)}
            </div>
            {typeof msg.auditScore === 'number' && (
              <div style={{ marginTop: 6, display: 'flex', justifyContent: 'flex-end' }}>
                <span
                  className="mono"
                  style={{
                    fontSize: 10.5,
                    fontWeight: 600,
                    padding: '1px 7px',
                    borderRadius: 999,
                    border: '1px solid var(--border-hairline)',
                    background:
                      msg.auditScore >= 80
                        ? 'var(--status-edited-bg)'
                        : msg.auditScore >= 60
                          ? 'var(--status-locked-bg)'
                          : 'var(--danger-bg)',
                    color:
                      msg.auditScore >= 80
                        ? 'var(--status-edited)'
                        : msg.auditScore >= 60
                          ? 'var(--status-locked)'
                          : 'var(--danger)',
                  }}
                >
                  自检 {msg.auditScore}/100
                </span>
              </div>
            )}
          </div>
          );
        })}
        {busy && (
          <div className="agent-live-feed" role="status" aria-live="polite">
            <div className="agent-live-header">
              <span className="agent-live-pulse-dot" />
              <span className="agent-live-title">
                {isLocalCliBrainActive
                  ? activeLocalAgent?.name
                  : isLiveLlmActive
                    ? agentConfig?.model
                    : 'OpenStudio AI 助手'}
              </span>
              <span className="agent-live-tag mono">
                {liveReplyText ? '输出中' : '思考中'} · {elapsedSec.toFixed(1)}s
              </span>
            </div>

            {liveVisionCount > 0 && (
              <div className="agent-vision-pill">
                <span>👁 已视觉读取 {liveVisionCount} 张画布画面</span>
              </div>
            )}

            {liveReasoningText && (
              <details className="agent-reasoning-box" open>
                <summary>思考过程</summary>
                <div className="agent-reasoning-body">{liveReasoningText}</div>
              </details>
            )}

            <div className="agent-live-timeline">
              {(liveSteps.length > 0
                ? liveSteps
                : [
                    {
                      id: 'live-fallback',
                      phase: 'thinking',
                      summary: isLocalCliBrainActive
                        ? `正在通过本机 AI 助手（${activeLocalAgent?.name}）规划工作流…`
                        : isLiveLlmActive
                          ? `正在调用 ${agentConfig?.model} 规划工作流…`
                          : '正在读取画布上下文与定稿状态…',
                      status: 'running' as const,
                    },
                  ]
              ).map((step) => {
                const status = step.status || 'running';
                return (
                  <div key={step.id} className={`agent-live-step is-${status}`}>
                    <span className="agent-live-step-icon" aria-hidden="true">
                      {status === 'running' ? (
                        <span className="agent-step-pulse" />
                      ) : status === 'waiting_approval' ? (
                        <ShieldAlert size={11} style={{ color: 'var(--status-locked)' }} />
                      ) : status === 'skipped_locked' ? (
                        <Lock size={11} />
                      ) : status === 'error' ? (
                        <AlertCircle size={11} />
                      ) : (
                        <CheckCircle2 size={11} />
                      )}
                    </span>
                    <div className="agent-live-step-body">
                      {step.tool && (
                        <span className="agent-live-tool mono">{step.tool}</span>
                      )}
                      <span className="agent-live-summary">{step.summary}</span>
                      {typeof step.durationMs === 'number' && (
                        <span className="agent-step-dur mono">{step.durationMs}ms</span>
                      )}
                      {step.argsPreview && (
                        <details className="agent-step-args">
                          <summary>参数详情</summary>
                          <pre className="mono">{step.argsPreview}</pre>
                        </details>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {pendingTurnApproval && (
              <div className="agent-inline-approval">
                <div className="agent-inline-approval-head">
                  <ShieldAlert size={13} style={{ flexShrink: 0 }} />
                  <span>需要导演审批</span>
                  <span className="agent-live-tool mono">{pendingTurnApproval.tool}</span>
                </div>
                <div className="agent-inline-approval-desc">{pendingTurnApproval.summary}</div>
                {pendingTurnApproval.argsPreview && (
                  <details className="agent-step-args">
                    <summary>参数预览</summary>
                    <pre className="mono">{pendingTurnApproval.argsPreview}</pre>
                  </details>
                )}
                <div className="agent-inline-approval-actions">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={resolvingApproval !== null || !onResolveTurnApproval}
                    onClick={async () => {
                      if (!onResolveTurnApproval) return;
                      setResolvingApproval('approve');
                      try {
                        await onResolveTurnApproval(pendingTurnApproval.approvalId, true);
                      } finally {
                        setResolvingApproval(null);
                      }
                    }}
                  >
                    {resolvingApproval === 'approve' && <Loader2 size={11} className="spin" />}
                    批准并继续
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={resolvingApproval !== null || !onResolveTurnApproval}
                    onClick={async () => {
                      if (!onResolveTurnApproval) return;
                      setResolvingApproval('reject');
                      try {
                        await onResolveTurnApproval(pendingTurnApproval.approvalId, false);
                      } finally {
                        setResolvingApproval(null);
                      }
                    }}
                  >
                    {resolvingApproval === 'reject' && <Loader2 size={11} className="spin" />}
                    拒绝
                  </button>
                </div>
              </div>
            )}

            {liveReplyText && (
              <div className="agent-stream-reply">
                {renderRichLine(liveReplyText)}
                <span className="agent-stream-caret" />
              </div>
            )}
          </div>
        )}
        <div ref={endRef} />
      </div>

      <div
        className={`quick-chips${busy ? ' is-muted' : ''}`}
        style={
          hasMessages
            ? { flexWrap: 'wrap', padding: '6px 12px 4px', gap: 5 }
            : undefined
        }
      >
        {displayedChips.map((q) => (
          <button
            key={q}
            type="button"
            className="chip"
            disabled={busy}
            title={q}
            onClick={() => onSend(q)}
          >
            {q}
          </button>
        ))}
      </div>

      {selectedNodes.length > 0 && (
        <div className="selected-node-bar">
          <span className="selected-node-chip">
            <Layers size={11} />
            已选 {selectedNodes.length} 个节点
          </span>
          {selectedNodes.slice(0, 2).map((n) => (
            <span key={n.id} className="selected-node-chip">
              {n.title}
              {onClearSelectedNodes && (
                <X size={11} style={{ cursor: 'pointer' }} onClick={onClearSelectedNodes} />
              )}
            </span>
          ))}
        </div>
      )}

      <div className="agent-composer">
        <div className="composer-box">
          <textarea
            className="composer-input"
            placeholder={
              isBlankEpisode
                ? '这是一集空白画布：告诉我你的剧情想法，我可直接写剧本、建资产、搭节点…'
                : '对 OpenStudio AI 助手说：比如「把 S01·03 换更有压迫感的运镜，别动我定稿的镜头」…'
            }
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
          />
          <div className="composer-actions">
            <span style={{ fontSize: 11, color: 'var(--ink-tertiary)' }}>
              Enter 发送 · Shift+Enter 换行
            </span>
            {busy && onStop ? (
              <button type="button" className="agent-stop-btn" onClick={onStop}>
                <Square size={11} /> 停止生成
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={!input.trim() || busy}
                onClick={submit}
              >
                发送
                <CornerDownLeft size={12} />
              </button>
            )}
          </div>
        </div>
      </div>
    </aside>
  );
};
