import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Brain,
  Check,
  CheckCircle2,
  Database,
  Eye,
  EyeOff,
  Loader2,
  type LucideIcon,
  Plug,
  Save,
  Sparkles,
  Wifi,
  X,
} from 'lucide-react';
import { ConnectHubView } from './ConnectHub';
import { NasStoragePanel } from './NasStoragePanel';
import { SkillsMemoryView } from './WorkspaceViews';
import type {
  AgentConfigDisplay,
  AgentConfigSavePayload,
  AgentConfigTestPayload,
  AgentConfigTestResult,
} from './DirectorAgentPanel';

export type SettingsTab = 'models' | 'ecosystem' | 'skills' | 'storage';

export interface StudioSettingsModalProps {
  open: boolean;
  activeTab: SettingsTab;
  onChangeTab: (tab: SettingsTab) => void;
  onClose: () => void;
  agentConfig: AgentConfigDisplay | null;
  onSaveAgentConfig: (patch: AgentConfigSavePayload) => Promise<void>;
  onTestAgentConfig: (cfg: AgentConfigTestPayload) => Promise<AgentConfigTestResult>;
  connectHubProps: React.ComponentProps<typeof ConnectHubView>;
  skillsProps: React.ComponentProps<typeof SkillsMemoryView>;
  themePref?: 'system' | 'light' | 'dark';
  onChangeTheme?: (pref: 'system' | 'light' | 'dark') => void;
}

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

interface NavItemSpec {
  id: SettingsTab;
  label: string;
  desc: string;
  headerTitle: string;
  headerSub: string;
  icon: LucideIcon;
}

const NAV_ITEMS: NavItemSpec[] = [
  {
    id: 'models',
    label: 'AI 模型配置',
    desc: '内置对话模型 · 生图/生视频/配音',
    headerTitle: 'AI 模型配置',
    headerSub: '配置内置 AI 助手对话模型，以及生图、生视频与配音模型渠道',
    icon: Brain,
  },
  {
    id: 'ecosystem',
    label: '外部 AI 接入',
    desc: 'Claude / Codex / AGY · MCP',
    headerTitle: '外部 AI 接入',
    headerSub: '连接本机 Claude / Codex / AGY 助手与 MCP 扩展工具',
    icon: Plug,
  },
  {
    id: 'skills',
    label: '导演记忆与技能',
    desc: '创作偏好 · 专业规范',
    headerTitle: '导演记忆与技能',
    headerSub: '维护个人创作偏好，以及内置与自定义专业规范',
    icon: BookOpen,
  },
  {
    id: 'storage',
    label: '本地存储与用量',
    desc: '项目目录 · 费用记录',
    headerTitle: '本地存储与用量',
    headerSub: '查看本地项目目录、密钥保管与模型调用费用记录',
    icon: Database,
  },
];

const THEME_OPTIONS: Array<{ id: 'system' | 'light' | 'dark'; label: string }> = [
  { id: 'system', label: '跟随系统' },
  { id: 'light', label: '浅色' },
  { id: 'dark', label: '深色' },
];

function isLoopbackUrl(url: string): boolean {
  const s = String(url || '').toLowerCase();
  return s.includes('127.0.0.1') || s.includes('localhost') || s.includes('[::1]');
}

export const StudioSettingsModal: React.FC<StudioSettingsModalProps> = ({
  open,
  activeTab,
  onChangeTab,
  onClose,
  agentConfig,
  onSaveAgentConfig,
  onTestAgentConfig,
  connectHubProps,
  skillsProps,
  themePref,
  onChangeTheme,
}) => {
  const [internalThemePref, setInternalThemePref] = useState<'system' | 'light' | 'dark'>('system');
  const activeThemePref = themePref ?? internalThemePref;

  const handleSelectTheme = (pref: 'system' | 'light' | 'dark') => {
    if (onChangeTheme) {
      onChangeTheme(pref);
      return;
    }
    setInternalThemePref(pref);
    const resolved =
      pref === 'system'
        ? window.matchMedia?.('(prefers-color-scheme: dark)').matches
          ? 'dark'
          : 'light'
        : pref;
    document.documentElement.setAttribute('data-theme', resolved);
  };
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

  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!agentConfig) return;
    setProvider(agentConfig.provider || 'local');
    setPresetName(agentConfig.presetName || '本地离线引擎');
    setBaseUrl(agentConfig.baseUrl || '');
    setModel(agentConfig.model || '');
    setTemperature(typeof agentConfig.temperature === 'number' ? agentConfig.temperature : 0.7);
  }, [agentConfig]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    bodyRef.current?.scrollTo({ top: 0, behavior: 'auto' });
  }, [open, activeTab]);

  if (!open) return null;

  const isLiveLlmActive = Boolean(
    agentConfig &&
      agentConfig.provider &&
      agentConfig.provider !== 'local' &&
      agentConfig.model &&
      (agentConfig.hasApiKey || isLoopbackUrl(agentConfig.baseUrl))
  );

  const activePresetId =
    PROVIDER_PRESETS.find((p) => p.presetName === presetName)?.id ||
    (provider === 'local'
      ? 'local'
      : provider === 'anthropic'
        ? 'anthropic'
        : provider === 'gemini'
          ? 'gemini'
          : 'custom');

  const currentNav = NAV_ITEMS.find((item) => item.id === activeTab) || NAV_ITEMS[0];

  const applyPreset = (preset: ProviderPreset) => {
    setProvider(preset.provider);
    setPresetName(preset.presetName);
    setBaseUrl(preset.baseUrl);
    setModel(preset.model);
    setTestResult(null);
    setSaveFeedback(null);
  };

  const handleTest = async () => {
    if (testing) return;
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
    if (saving) return;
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
      window.setTimeout(() => setSaveFeedback(null), 2200);
    } catch (err) {
      setTestResult({
        ok: false,
        error: `保存失败：${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="studio-settings-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="studio-settings-modal"
        role="dialog"
        aria-modal="true"
        aria-label="OpenStudio 系统设置"
      >
        {/* Left Quiet Sidebar Rail */}
        <aside className="studio-settings-rail" aria-label="设置分区导航">
          <div className="studio-settings-rail-head">
            <div className="studio-settings-rail-brand">
              <span className="studio-settings-rail-mark" aria-hidden="true">
                O
              </span>
              <div style={{ minWidth: 0 }}>
                <div className="studio-settings-rail-title">OpenStudio 设置</div>
                <div className="studio-settings-rail-sub">模型 · 外部 AI · 技能 · 外观</div>
              </div>
            </div>
          </div>

          <nav className="studio-settings-nav" role="tablist" aria-orientation="vertical">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={`studio-settings-nav-item${active ? ' active' : ''}`}
                  onClick={() => onChangeTab(item.id)}
                >
                  <span className="studio-settings-nav-icon">
                    <Icon size={15} />
                  </span>
                  <span className="studio-settings-nav-text">
                    <span className="studio-settings-nav-label">{item.label}</span>
                    <span className="studio-settings-nav-desc">{item.desc}</span>
                  </span>
                </button>
              );
            })}
          </nav>

          <div
            style={{
              padding: '8px 4px 4px',
              borderTop: '1px solid var(--border-hairline)',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            <div
              style={{
                fontSize: 11,
                fontWeight: 600,
                color: 'var(--ink-tertiary)',
                paddingLeft: 2,
              }}
            >
              外观主题
            </div>
            <div
              role="group"
              aria-label="外观主题"
              style={{
                display: 'grid',
                gridTemplateColumns: '1.35fr 1fr 1fr',
                gap: 2,
                padding: 2,
                borderRadius: 9,
                background: 'var(--bg-subtle)',
                border: '1px solid var(--border-hairline)',
              }}
            >
              {THEME_OPTIONS.map((opt) => {
                const active = activeThemePref === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => handleSelectTheme(opt.id)}
                    style={{
                      border: 'none',
                      borderRadius: 7,
                      padding: '4px 2px',
                      fontSize: 10.5,
                      fontWeight: active ? 600 : 500,
                      whiteSpace: 'nowrap',
                      cursor: 'pointer',
                      background: active ? 'var(--bg-surface)' : 'transparent',
                      color: active ? 'var(--ink-primary)' : 'var(--ink-secondary)',
                      boxShadow: active ? 'var(--shadow-card)' : 'none',
                      transition: 'background 140ms ease, color 140ms ease, box-shadow 140ms ease',
                    }}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="studio-settings-rail-foot">
            <span className="studio-settings-kbd mono">Esc</span>
            <span>关闭设置面板</span>
          </div>
        </aside>

        {/* Right Scrollable Content Pane */}
        <section className="studio-settings-content">
          <header className="studio-settings-header">
            <div style={{ minWidth: 0 }}>
              <h2 className="studio-settings-title">{currentNav.headerTitle}</h2>
              <p className="studio-settings-subtitle">{currentNav.headerSub}</p>
            </div>
            <button
              type="button"
              className="studio-settings-close"
              onClick={onClose}
              aria-label="关闭设置"
              title="关闭 (Esc)"
            >
              <X size={16} />
            </button>
          </header>

          <div ref={bodyRef} className="studio-settings-body">
            {activeTab === 'models' && (
              <>
                <div className="studio-brain-card">
                  <div className="studio-brain-head">
                    <div className="studio-brain-title-row">
                      <span className="studio-brain-icon">
                        <Sparkles size={15} />
                      </span>
                      <div>
                        <div className="studio-brain-title">
                          内置 AI 助手模型
                        </div>
                        <div className="studio-brain-sub">
                          不依赖外部软件，填入任意大模型 API Key 或本地 Ollama 即可开箱使用
                        </div>
                      </div>
                    </div>
                    <span className={`studio-brain-status${isLiveLlmActive ? ' is-live' : ''}`}>
                      <span className="studio-brain-status-dot" />
                      <span className={isLiveLlmActive ? 'mono' : ''}>
                        {isLiveLlmActive ? agentConfig?.model : '本地离线引擎'}
                      </span>
                    </span>
                  </div>

                  {/* Quick Provider Preset Pills */}
                  <div className="studio-brain-presets" role="group" aria-label="模型预设">
                    {PROVIDER_PRESETS.map((preset) => {
                      const selected = activePresetId === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          className={`studio-brain-preset-pill${selected ? ' active' : ''}`}
                          onClick={() => applyPreset(preset)}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>

                  {provider === 'local' ? (
                    <div className="studio-brain-offline-note">
                      当前使用离线规则模式：零延迟、零费用，支持定稿防误改与快捷指令。选择上方任意云端模型或本地
                      Ollama 预设，即可开启完整的智能创作助手。
                    </div>
                  ) : (
                    <div className="studio-brain-grid">
                      <div className="field-group">
                        <label className="field-label">
                          <span>Base URL</span>
                          <span className="mono studio-brain-field-hint">{provider}</span>
                        </label>
                        <input
                          type="text"
                          className="apple-input mono"
                          placeholder="https://api.openai.com/v1"
                          value={baseUrl}
                          onChange={(e) => setBaseUrl(e.target.value)}
                        />
                      </div>

                      <div className="field-group">
                        <label className="field-label">
                          <span>Model</span>
                        </label>
                        <input
                          type="text"
                          className="apple-input mono"
                          placeholder="gpt-6.2-sol / claude-sonnet-5-6 / gemini-3.8-flash"
                          value={model}
                          onChange={(e) => setModel(e.target.value)}
                        />
                      </div>

                      <div className="field-group">
                        <label className="field-label">
                          <span>API Key</span>
                          {agentConfig?.hasApiKey && (
                            <span className="mono studio-brain-saved-key">
                              已存 {agentConfig.apiKeyMasked || '••••'}
                            </span>
                          )}
                        </label>
                        <div className="studio-brain-key-wrap">
                          <input
                            type={showKey ? 'text' : 'password'}
                            className="apple-input mono studio-brain-key-input"
                            placeholder={
                              agentConfig?.hasApiKey
                                ? '留空沿用已保存密钥'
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
                            className="studio-brain-eye-btn"
                            onClick={() => setShowKey((v) => !v)}
                            aria-label={showKey ? '隐藏 API Key' : '显示 API Key'}
                          >
                            {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
                          </button>
                        </div>
                      </div>

                      <div className="field-group">
                        <label className="field-label">
                          <span>创意温度 (Temperature)</span>
                          <span className="mono studio-brain-temp-val">
                            {temperature.toFixed(1)}
                          </span>
                        </label>
                        <div className="studio-brain-slider-box">
                          <span className="studio-brain-slider-end">严谨 0.0</span>
                          <input
                            type="range"
                            min={0}
                            max={1.4}
                            step={0.1}
                            value={temperature}
                            onChange={(e) => setTemperature(Number(e.target.value))}
                            className="studio-brain-range"
                          />
                          <span className="studio-brain-slider-end">发散 1.4</span>
                        </div>
                      </div>
                    </div>
                  )}

                  {testResult && (
                    <div
                      className={`studio-brain-result${testResult.ok ? ' is-ok' : ' is-err'}`}
                      role="status"
                    >
                      {testResult.ok ? (
                        <CheckCircle2 size={14} className="studio-brain-result-icon" />
                      ) : (
                        <AlertCircle size={14} className="studio-brain-result-icon" />
                      )}
                      <div className="studio-brain-result-body">
                        {testResult.ok ? (
                          <>
                            <strong>连通成功</strong>
                            {typeof testResult.latencyMs === 'number' && (
                              <span className="mono"> · {testResult.latencyMs}ms</span>
                            )}
                            {testResult.reply && (
                              <div className="studio-brain-result-reply">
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

                  <div className="studio-brain-actions">
                    <div className="studio-brain-feedback">
                      {saveFeedback && (
                        <span className="studio-brain-saved-pill">
                          <Check size={12} />
                          {saveFeedback}
                        </span>
                      )}
                    </div>
                    <div className="studio-brain-btn-group">
                      {provider !== 'local' && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={testing || saving}
                          onClick={() => void handleTest()}
                        >
                          {testing ? (
                            <Loader2 size={13} className="studio-spin" />
                          ) : (
                            <Wifi size={13} />
                          )}
                          {testing ? '测试中…' : '测试连通性'}
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={saving}
                        onClick={() => void handleSave()}
                      >
                        {saving ? (
                          <Loader2 size={13} className="studio-spin" />
                        ) : (
                          <Save size={13} />
                        )}
                        {saving ? '保存中…' : '保存配置'}
                      </button>
                    </div>
                  </div>
                </div>

                <div className="studio-settings-divider">
                  <span>生图 / 生视频 / 配音模型渠道</span>
                </div>

                <div className="studio-settings-embedded">
                  <ConnectHubView
                    key="settings-models-connect"
                    {...connectHubProps}
                    embeddedMode
                    forcedSubTab="gateway"
                  />
                </div>
              </>
            )}

            {activeTab === 'ecosystem' && (
              <div className="studio-settings-embedded">
                <ConnectHubView
                  key="settings-ecosystem-connect"
                  {...connectHubProps}
                  embeddedMode
                  forcedSubTab="agents"
                />
              </div>
            )}

            {activeTab === 'skills' && (
              <div className="studio-settings-embedded">
                <SkillsMemoryView {...skillsProps} />
              </div>
            )}

            {activeTab === 'storage' && (
              <div className="studio-settings-embedded" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <NasStoragePanel />
                <ConnectHubView
                  key="settings-storage-connect"
                  {...connectHubProps}
                  embeddedMode
                  forcedSubTab="storage"
                />
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
