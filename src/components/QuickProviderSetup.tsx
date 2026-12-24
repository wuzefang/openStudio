import React, { useState } from 'react';
import { Check, Cpu, Film, Image as ImageIcon, KeyRound, Loader2, Sparkles, Zap } from 'lucide-react';
import { api } from '../api';
import type { ModelCapability, ModelRegistryState } from '../types';

interface QuickVendorSpec {
  id: string;
  name: string;
  badge: string;
  tagline: string;
  capabilities: string[];
  needsKey: boolean;
  defaultBaseUrl: string;
  channelProtocol: 'openai_compat' | 'async_poll' | 'comfyui' | 'generic_rest';
  mediaChannelPatch: (apiKey: string, baseUrl: string) => Record<string, unknown>;
  defaultModels: Array<{
    id: string;
    name: string;
    modelId: string;
    category: 'image' | 'video' | 'audio';
    protocol: 'openai_compat' | 'async_poll' | 'comfyui' | 'generic_rest';
    submitPath: string;
  }>;
}

const QUICK_VENDORS: QuickVendorSpec[] = [
  {
    id: 'volc_ark',
    name: '火山方舟 · Seedream / Seedance',
    badge: '短剧推荐',
    tagline: '国内短剧/漫剧主力组合：Seedream 生图 + Seedance 生视频，一个 Key 通吃',
    capabilities: ['生图', '视频'],
    needsKey: true,
    defaultBaseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    channelProtocol: 'openai_compat',
    mediaChannelPatch: (apiKey, baseUrl) => ({
      image: { provider: 'openai_compat', baseUrl, apiKey, model: 'doubao-seedream-3-0-t2i-250415' },
      video: { provider: 'openai_compat', baseUrl, apiKey, model: 'doubao-seedance-1-0-pro-250528' },
    }),
    defaultModels: [
      {
        id: 'quick_seedream',
        name: 'Seedream (方舟)',
        modelId: 'doubao-seedream-3-0-t2i-250415',
        category: 'image',
        protocol: 'openai_compat',
        submitPath: '/images/generations',
      },
      {
        id: 'quick_seedance',
        name: 'Seedance Pro (方舟)',
        modelId: 'doubao-seedance-1-0-pro-250528',
        category: 'video',
        protocol: 'openai_compat',
        submitPath: '/contents/generations/tasks',
      },
    ],
  },
  {
    id: 'google_gemini',
    name: 'Google Gemini · Nano Banana',
    badge: '原生多图锁脸',
    tagline: '原生支持最多 4 张 @资产定妆图 inlineData 多图参考生图，一致性极稳',
    capabilities: ['生图', '多图参考'],
    needsKey: true,
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    channelProtocol: 'generic_rest',
    mediaChannelPatch: (apiKey, baseUrl) => ({
      image: { provider: 'gemini', baseUrl, apiKey, model: 'gemini-2.5-flash-image' },
    }),
    defaultModels: [],
  },
  {
    id: 'kling_ai',
    name: '可灵 Kling · 电影级视频',
    badge: '高控运镜',
    tagline: '人物动作自然、支持首尾帧与参考图生视频，适配 Cinema Studio 运镜指令',
    capabilities: ['视频', '首尾帧'],
    needsKey: true,
    defaultBaseUrl: 'https://api.klingai.com/v1',
    channelProtocol: 'async_poll',
    mediaChannelPatch: (apiKey, baseUrl) => ({
      video: { provider: 'kling_compat', baseUrl, apiKey, model: 'kling-v2-master' },
    }),
    defaultModels: [
      {
        id: 'quick_kling_v2',
        name: 'Kling v2 Master',
        modelId: 'kling-v2-master',
        category: 'video',
        protocol: 'async_poll',
        submitPath: '/videos/image2video',
      },
    ],
  },
  {
    id: 'openai_relay',
    name: 'OpenAI / OneAPI 中转站',
    badge: '全栈兼容',
    tagline: '填任意兼容中转站地址 + 1 个 API Key，同步打通生图、视频与配音 TTS',
    capabilities: ['生图', '视频', '配音'],
    needsKey: true,
    defaultBaseUrl: 'https://api.openai.com/v1',
    channelProtocol: 'openai_compat',
    mediaChannelPatch: (apiKey, baseUrl) => ({
      image: { provider: 'openai_compat', baseUrl, apiKey, model: 'gpt-image-1' },
      video: { provider: 'openai_compat', baseUrl, apiKey, model: 'sora-2' },
      audio: { provider: 'openai_compat', baseUrl, apiKey, model: 'tts-1', voice: 'alloy' },
    }),
    defaultModels: [
      {
        id: 'quick_openai_img',
        name: 'GPT Image (中转)',
        modelId: 'gpt-image-1',
        category: 'image',
        protocol: 'openai_compat',
        submitPath: '/images/generations',
      },
    ],
  },
  {
    id: 'fal_ai',
    name: 'Fal.ai · 聚合通道',
    badge: 'Flux / Wan / Kling',
    tagline: '单 Key 聚合 Flux Pro、Wan 2.2、Kling 等主流模型，按次计费无订阅门槛',
    capabilities: ['生图', '视频'],
    needsKey: true,
    defaultBaseUrl: 'https://queue.fal.run',
    channelProtocol: 'async_poll',
    mediaChannelPatch: (apiKey, baseUrl) => ({
      image: { provider: 'custom_http', baseUrl: `${baseUrl.replace(/\/+$/, '')}/fal-ai/flux-pro/v1.1`, apiKey, model: 'fal-ai/flux-pro/v1.1' },
      video: { provider: 'kling_compat', baseUrl: `${baseUrl.replace(/\/+$/, '')}/fal-ai/kling-video/v2/master/image-to-video`, apiKey, model: 'fal-ai/kling-video/v2/master/image-to-video' },
    }),
    defaultModels: [],
  },
  {
    id: 'local_comfyui',
    name: '本机 ComfyUI（$0 免费算力）',
    badge: '$0 本地',
    tagline: '免 API Key 直连本机 GPU 跑 Flux / Wan / ControlNet / 运镜 LoRA',
    capabilities: ['生图', '视频', '$0 本地'],
    needsKey: false,
    defaultBaseUrl: 'http://127.0.0.1:8188',
    channelProtocol: 'comfyui',
    mediaChannelPatch: (_apiKey, baseUrl) => ({
      comfyui: { baseUrl },
      image: { provider: 'comfyui', baseUrl, model: 'comfyui-flux' },
      video: { provider: 'comfyui', baseUrl, model: 'comfyui-wan' },
    }),
    defaultModels: [],
  },
];

interface QuickProviderSetupProps {
  mediaProviders?: { image?: any; video?: any; audio?: any; comfyui?: any } | null;
  onSaved: (payload: { registry?: ModelRegistryState; models?: ModelCapability[]; mediaProviders?: any }) => void;
}

export const QuickProviderSetup: React.FC<QuickProviderSetupProps> = ({ mediaProviders, onSaved }) => {
  const [selectedId, setSelectedId] = useState<string>('volc_ark');
  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState(QUICK_VENDORS[0].defaultBaseUrl);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const selected = QUICK_VENDORS.find((v) => v.id === selectedId) || QUICK_VENDORS[0];

  const handleSelectVendor = (v: QuickVendorSpec) => {
    setSelectedId(v.id);
    setBaseUrl(v.defaultBaseUrl);
    setApiKey('');
    setFeedback(null);
  };

  const handleOneClickConnect = async () => {
    const cleanUrl = baseUrl.trim() || selected.defaultBaseUrl;
    const cleanKey = apiKey.trim();
    if (selected.needsKey && !cleanKey) {
      setFeedback({ ok: false, text: `请先粘贴 ${selected.name} 的 API Key` });
      return;
    }

    setSaving(true);
    setFeedback(null);
    try {
      const nextMedia = await api.saveMediaProviders(selected.mediaChannelPatch(cleanKey, cleanUrl));

      let latestRegistry: ModelRegistryState | undefined;
      let latestModels: ModelCapability[] | undefined;

      if (selected.defaultModels.length > 0) {
        const chId = `quick_ch_${selected.id}`;
        const chRes = await api.saveModelChannel({
          id: chId,
          name: selected.name,
          protocol: selected.channelProtocol,
          baseUrl: cleanUrl,
          apiKey: cleanKey,
          authHeader: selected.id === 'fal_ai' ? 'Authorization' : 'Authorization',
          authPrefix: selected.id === 'fal_ai' ? 'Key ' : 'Bearer ',
          enabled: true,
        });
        latestRegistry = 'registry' in chRes ? chRes.registry : chRes;

        for (const m of selected.defaultModels) {
          const mRes = await api.saveCustomModel({
            id: m.id,
            name: m.name,
            modelId: m.modelId,
            category: m.category,
            categories: [m.category],
            channelId: chId,
            protocol: m.protocol,
            submitPath: m.submitPath,
            enabled: true,
          });
          latestRegistry = mRes.registry;
          latestModels = mRes.models;
          const defRes = await api.setDefaultModel(m.category, m.id);
          latestRegistry = defRes.registry;
          latestModels = defRes.models;
        }
      }

      onSaved({ registry: latestRegistry, models: latestModels, mediaProviders: nextMedia });
      setApiKey('');
      setFeedback({
        ok: true,
        text: `已一键接通「${selected.name}」并设为默认出片通道（密钥已通过本机保险箱加密落盘）。现在可直接去分镜台点「批量出关键帧 / 批量转视频」！`,
      });
    } catch (err) {
      setFeedback({
        ok: false,
        text: `保存失败：${(err as Error).message}`,
      });
    } finally {
      setSaving(false);
    }
  };

  const imgReady = Boolean(mediaProviders?.image?.provider && mediaProviders.image.provider !== 'unconfigured');
  const vidReady = Boolean(mediaProviders?.video?.provider && mediaProviders.video.provider !== 'unconfigured');

  return (
    <div className="surface-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 15, color: 'var(--ink-primary)' }}>
            <Zap size={16} color="var(--accent)" />
            1 分钟快速接入 · 选厂商填 1 个 Key 即可出片
          </div>
          <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)', marginTop: 3 }}>
            无需手写 JSON 模板或提取路径：点选常用厂商填入 API Key，自动打通分镜台与画布的生图 / 生视频默认通道（自动带入 @资产多图参考）。
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span className={`own-pill ${imgReady ? 'own-user_edited' : 'own-agent_draft'}`}>
            <ImageIcon size={10} />
            生图：{imgReady ? mediaProviders?.image?.model || mediaProviders?.image?.provider : '待接入'}
          </span>
          <span className={`own-pill ${vidReady ? 'own-user_edited' : 'own-agent_draft'}`}>
            <Film size={10} />
            视频：{vidReady ? mediaProviders?.video?.model || mediaProviders?.video?.provider : '待接入'}
          </span>
        </div>
      </div>

      {/* 3x2 Vendor Preset Grid */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
          gap: 10,
        }}
      >
        {QUICK_VENDORS.map((v) => {
          const active = v.id === selected.id;
          return (
            <button
              key={v.id}
              type="button"
              onClick={() => handleSelectVendor(v)}
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'flex-start',
                gap: 6,
                padding: '11px 12px',
                borderRadius: 12,
                textAlign: 'left',
                cursor: 'pointer',
                background: active ? 'var(--accent-soft)' : 'var(--bg-canvas)',
                border: active ? '1px solid var(--accent)' : '1px solid var(--border-hairline)',
                color: 'var(--ink-primary)',
                transition: 'all 140ms ease',
              }}
            >
              <div style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                <span style={{ fontWeight: 700, fontSize: 12.5, lineHeight: 1.3 }}>{v.name}</span>
                <span className="runtime-pill mono" style={{ fontSize: 10, padding: '2px 6px' }}>
                  {v.badge}
                </span>
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)', lineHeight: 1.45 }}>
                {v.tagline}
              </div>
              <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 'auto', paddingTop: 2 }}>
                {v.capabilities.map((cap) => (
                  <span
                    key={cap}
                    style={{
                      fontSize: 10.5,
                      padding: '1px 6px',
                      borderRadius: 6,
                      background: 'var(--bg-subtle)',
                      color: 'var(--ink-secondary)',
                    }}
                  >
                    {cap}
                  </span>
                ))}
              </div>
            </button>
          );
        })}
      </div>

      {/* Minimal 1-Step Credential Bar */}
      <div
        style={{
          padding: '12px 14px',
          borderRadius: 12,
          background: 'var(--bg-canvas)',
          border: '1px solid var(--border-hairline)',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        <div style={{ display: 'grid', gridTemplateColumns: selected.needsKey ? '1.2fr 1fr auto' : '1fr auto', gap: 10, alignItems: 'end' }}>
          {selected.needsKey && (
            <div>
              <label className="field-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, marginBottom: 5 }}>
                <KeyRound size={12} color="var(--accent)" />
                <span>{selected.name} API Key</span>
              </label>
              <input
                type="password"
                className="apple-input mono"
                placeholder="粘贴 API Key（仅加密存于本机保险箱）"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
              />
            </div>
          )}

          <div>
            <label className="field-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, marginBottom: 5 }}>
              <Cpu size={12} color="var(--ink-tertiary)" />
              <span>接口地址 (Base URL · 可保持默认)</span>
            </label>
            <input
              type="text"
              className="apple-input mono"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
            />
          </div>

          <button
            type="button"
            className="btn btn-primary"
            style={{ height: 32, padding: '0 14px' }}
            disabled={saving}
            onClick={() => void handleOneClickConnect()}
          >
            {saving ? <Loader2 size={13} className="studio-spin" /> : <Sparkles size={13} />}
            {saving ? '接入中…' : '一键接入并设为默认'}
          </button>
        </div>

        {feedback && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 7,
              padding: '8px 10px',
              borderRadius: 9,
              fontSize: 12,
              background: feedback.ok ? 'var(--status-edited-bg)' : 'var(--danger-bg)',
              color: feedback.ok ? 'var(--status-edited)' : 'var(--danger)',
            }}
          >
            {feedback.ok && <Check size={13} />}
            <span>{feedback.text}</span>
          </div>
        )}
      </div>
    </div>
  );
};
