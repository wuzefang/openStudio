import React, { useEffect, useState } from 'react';
import {
  AudioLines,
  Check,
  Cpu,
  Film,
  Image as ImageIcon,
  KeyRound,
  Loader2,
  Mic,
  RefreshCw,
  Sparkles,
  Zap,
} from 'lucide-react';
import { api } from '../api';
import type { ModelCapability, ModelRegistryState } from '../types';

type QualityTier = 'pro' | 'draft';

interface QuickVendorSpec {
  id: string;
  name: string;
  badge: string;
  tagline: string;
  capabilities: string[];
  needsKey: boolean;
  defaultBaseUrl: string;
  channelProtocol: 'openai_compat' | 'async_poll' | 'comfyui' | 'generic_rest';
  mediaChannelPatch: (apiKey: string, baseUrl: string, tier: QualityTier) => Record<string, unknown>;
  defaultModels: (tier: QualityTier) => Array<{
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
    name: '火山方舟 · Seedream 4 / Seedance 2.6',
    badge: '短剧主力',
    tagline: 'Seedream 4.0 生图 + Seedance 2.6/2.0 原生音画与最高 12 路参考锁脸',
    capabilities: ['生图', '视频', '12路参考', '原生音画'],
    needsKey: true,
    defaultBaseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    channelProtocol: 'openai_compat',
    mediaChannelPatch: (apiKey, baseUrl, tier) => ({
      image: {
        provider: 'openai_compat',
        baseUrl,
        apiKey,
        model: tier === 'draft' ? 'doubao-seedream-3-0-t2i-250415' : 'doubao-seedream-4-0',
      },
      video: {
        provider: 'openai_compat',
        baseUrl,
        apiKey,
        model: tier === 'draft' ? 'doubao-seedance-2-0-fast' : 'doubao-seedance-2-6-pro',
      },
    }),
    defaultModels: (tier) => [
      {
        id: 'quick_seedream',
        name: tier === 'draft' ? 'Seedream 3.0 (草稿档)' : 'Seedream 4.0 (方舟旗舰)',
        modelId: tier === 'draft' ? 'doubao-seedream-3-0-t2i-250415' : 'doubao-seedream-4-0',
        category: 'image',
        protocol: 'openai_compat',
        submitPath: '/images/generations',
      },
      {
        id: 'quick_seedance',
        name: tier === 'draft' ? 'Seedance 2.0 Flash (省钱档)' : 'Seedance 2.6 Pro (4K原生音画)',
        modelId: tier === 'draft' ? 'doubao-seedance-2-0-fast' : 'doubao-seedance-2-6-pro',
        category: 'video',
        protocol: 'openai_compat',
        submitPath: '/contents/generations/tasks',
      },
    ],
  },
  {
    id: 'google_gemini',
    name: 'Google · Nano Banana + Veo 3.1',
    badge: '写实对白',
    tagline: 'Nano Banana 多图锁脸生图 + Veo 3.1 原生音画口型对白视频',
    capabilities: ['生图', 'Veo 3.1', '原生对白'],
    needsKey: true,
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    channelProtocol: 'generic_rest',
    mediaChannelPatch: (apiKey, baseUrl) => ({
      image: { provider: 'gemini', baseUrl, apiKey, model: 'gemini-2.5-flash-image' },
      video: { provider: 'veo', baseUrl, apiKey, model: 'veo-3.1-generate-preview' },
    }),
    defaultModels: () => [],
  },
  {
    id: 'kling_ai',
    name: '可灵 Kling 3.0 · 运镜 + 对口型',
    badge: '4K / 6连镜',
    tagline: 'Kling 3.0 Pro/Turbo（48fps、首尾帧、6连镜）并同步打通 Kling Lipsync v2',
    capabilities: ['视频', '首尾帧', '对口型'],
    needsKey: true,
    defaultBaseUrl: 'https://api.klingai.com/v1',
    channelProtocol: 'async_poll',
    mediaChannelPatch: (apiKey, baseUrl, tier) => ({
      video: {
        provider: 'kling_compat',
        baseUrl,
        apiKey,
        model: tier === 'draft' ? 'kling-v3-turbo' : 'kling-v3-pro',
      },
      lipsync: {
        provider: 'kling_lipsync',
        baseUrl,
        apiKey,
        model: 'kling-lipsync-v2',
      },
    }),
    defaultModels: (tier) => [
      {
        id: 'quick_kling_v3',
        name: tier === 'draft' ? 'Kling 3.0 Turbo (快速档)' : 'Kling 3.0 Pro (4K/48fps)',
        modelId: tier === 'draft' ? 'kling-v3-turbo' : 'kling-v3-pro',
        category: 'video',
        protocol: 'async_poll',
        submitPath: '/videos/image2video',
      },
    ],
  },
  {
    id: 'minimax_voice',
    name: 'MiniMax 海螺 · 角色配音 TTS',
    badge: '中文配音',
    tagline: '支持多角色专属音色绑定（speech-02-hd），一键生成对白音轨并驱动对口型',
    capabilities: ['配音 TTS', '角色音色'],
    needsKey: true,
    defaultBaseUrl: 'https://api.minimax.chat/v1',
    channelProtocol: 'generic_rest',
    mediaChannelPatch: (apiKey, baseUrl, tier) => ({
      audio: {
        provider: 'minimax_tts',
        baseUrl,
        apiKey,
        model: tier === 'draft' ? 'speech-02-turbo' : 'speech-02-hd',
        voice: 'male-qn-qingse',
      },
    }),
    defaultModels: () => [],
  },
  {
    id: 'fal_ai',
    name: 'Fal.ai · 聚合通道 + Sync Lipsync 3',
    badge: '全能聚合',
    tagline: '单 Key 聚合 Flux Pro、Kling 3 / Wan 2.5 与 4K 任意语种 Sync Lipsync 3',
    capabilities: ['生图', '视频', '4K对口型'],
    needsKey: true,
    defaultBaseUrl: 'https://queue.fal.run',
    channelProtocol: 'async_poll',
    mediaChannelPatch: (apiKey, baseUrl, tier) => ({
      image: {
        provider: 'fal_ai',
        baseUrl: `${baseUrl.replace(/\/+$/, '')}/fal-ai/flux-pro/v1.1`,
        apiKey,
        model: 'fal-ai/flux-pro/v1.1',
      },
      video: {
        provider: 'fal_ai',
        baseUrl:
          tier === 'draft'
            ? `${baseUrl.replace(/\/+$/, '')}/fal-ai/wan-2.5/image-to-video`
            : `${baseUrl.replace(/\/+$/, '')}/fal-ai/kling-video/v3/pro/image-to-video`,
        apiKey,
        model: tier === 'draft' ? 'fal-ai/wan-2.5/image-to-video' : 'fal-ai/kling-video/v3/pro/image-to-video',
      },
      lipsync: {
        provider: 'fal_sync_lipsync',
        baseUrl: `${baseUrl.replace(/\/+$/, '')}/fal-ai/sync-lipsync/v3`,
        apiKey,
        model: 'fal-ai/sync-lipsync/v3',
      },
    }),
    defaultModels: () => [],
  },
  {
    id: 'openai_relay',
    name: 'OpenAI / OneAPI 中转站',
    badge: '全栈兼容',
    tagline: '填任意兼容中转站地址 + 1 个 API Key，同步打通 GPT Image、Sora 2 与 TTS 配音',
    capabilities: ['生图', '视频', '配音'],
    needsKey: true,
    defaultBaseUrl: 'https://api.openai.com/v1',
    channelProtocol: 'openai_compat',
    mediaChannelPatch: (apiKey, baseUrl, tier) => ({
      image: { provider: 'openai_compat', baseUrl, apiKey, model: 'gpt-image-1' },
      video: { provider: 'openai_compat', baseUrl, apiKey, model: 'sora-2' },
      audio: { provider: 'openai_compat', baseUrl, apiKey, model: tier === 'draft' ? 'tts-1' : 'tts-1-hd', voice: 'alloy' },
    }),
    defaultModels: () => [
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
    id: 'local_comfyui',
    name: '本机 ComfyUI（$0 免费算力）',
    badge: '$0 本地音画',
    tagline: '免 API Key 直连本机 GPU 跑 Flux + LTX-2.3 原生音画 / Wan 2.5 首尾帧',
    capabilities: ['生图', 'LTX-2.3', '$0 本地'],
    needsKey: false,
    defaultBaseUrl: 'http://127.0.0.1:8188',
    channelProtocol: 'comfyui',
    mediaChannelPatch: (_apiKey, baseUrl, tier) => ({
      comfyui: { baseUrl },
      image: { provider: 'comfyui', baseUrl, model: 'comfyui-flux' },
      video: { provider: 'comfyui', baseUrl, model: tier === 'draft' ? 'comfyui-wan-2.5' : 'comfyui-ltx-2.3' },
    }),
    defaultModels: () => [],
  },
];

interface QuickProviderSetupProps {
  mediaProviders?: { image?: any; video?: any; audio?: any; lipsync?: any; comfyui?: any } | null;
  onSaved: (payload: { registry?: ModelRegistryState; models?: ModelCapability[]; mediaProviders?: any }) => void;
}

export const QuickProviderSetup: React.FC<QuickProviderSetupProps> = ({ mediaProviders, onSaved }) => {
  const [selectedId, setSelectedId] = useState<string>('volc_ark');
  const [tier, setTier] = useState<QualityTier>('pro');
  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState(QUICK_VENDORS[0].defaultBaseUrl);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [probe, setProbe] = useState<{
    ffmpeg: { available: boolean; detail: string };
    comfyui: { available: boolean; detail: string };
    ollama: { available: boolean; detail: string };
    zeroCostReady: boolean;
  } | null>(null);
  const [probing, setProbing] = useState(false);

  const selected = QUICK_VENDORS.find((v) => v.id === selectedId) || QUICK_VENDORS[0];

  const runProbe = async () => {
    setProbing(true);
    try {
      const res = await api.probeOnboardingEnv();
      if (res?.ok && res.probe) setProbe(res.probe);
    } catch {
      // ignore probe failure
    } finally {
      setProbing(false);
    }
  };

  useEffect(() => {
    void runProbe();
  }, []);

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
      const nextMedia = await api.saveMediaProviders(selected.mediaChannelPatch(cleanKey, cleanUrl, tier));

      let latestRegistry: ModelRegistryState | undefined;
      let latestModels: ModelCapability[] | undefined;

      const modelsToSave = selected.defaultModels(tier);
      if (modelsToSave.length > 0) {
        const chId = `quick_ch_${selected.id}`;
        const chRes = await api.saveModelChannel({
          id: chId,
          name: selected.name,
          protocol: selected.channelProtocol,
          baseUrl: cleanUrl,
          apiKey: cleanKey,
          authHeader: 'Authorization',
          authPrefix: selected.id === 'fal_ai' ? 'Key ' : 'Bearer ',
          enabled: true,
        });
        latestRegistry = 'registry' in chRes ? chRes.registry : chRes;

        for (const m of modelsToSave) {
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
        text: `已一键接通「${selected.name}（${tier === 'draft' ? '草稿省钱档' : '成片精修档'}）」并设为默认通道（密钥已加密落盘）。`,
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
  const audReady = Boolean(mediaProviders?.audio?.provider && mediaProviders.audio.provider !== 'unconfigured');
  const lipReady = Boolean(mediaProviders?.lipsync?.provider && mediaProviders.lipsync.provider !== 'unconfigured');

  return (
    <div className="surface-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 15, color: 'var(--ink-primary)' }}>
            <Zap size={16} color="var(--accent)" />
            1 分钟快速接入 · 2026 主流模型 & 配音对口型一键打通
          </div>
          <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)', marginTop: 3 }}>
            支持 Seedance 2.6（12 路参考+原生音画）、Veo 3.1、Kling 3.0、MiniMax 配音、Sync Lipsync 3 与本机 ComfyUI LTX-2.3。
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <span className={`own-pill ${imgReady ? 'own-user_edited' : 'own-agent_draft'}`}>
            <ImageIcon size={10} />
            生图：{imgReady ? mediaProviders?.image?.model || mediaProviders?.image?.provider : '待接入'}
          </span>
          <span className={`own-pill ${vidReady ? 'own-user_edited' : 'own-agent_draft'}`}>
            <Film size={10} />
            视频：{vidReady ? mediaProviders?.video?.model || mediaProviders?.video?.provider : '待接入'}
          </span>
          <span className={`own-pill ${audReady ? 'own-user_edited' : 'own-agent_draft'}`}>
            <Mic size={10} />
            配音：{audReady ? mediaProviders?.audio?.model || mediaProviders?.audio?.provider : '待接入'}
          </span>
          <span className={`own-pill ${lipReady ? 'own-user_edited' : 'own-agent_draft'}`}>
            <AudioLines size={10} />
            对口型：{lipReady ? mediaProviders?.lipsync?.model || mediaProviders?.lipsync?.provider : '待接入'}
          </span>
        </div>
      </div>

      {/* Draft vs Pro Tier Switcher */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
        <div style={{ display: 'inline-flex', gap: 6, padding: 3, borderRadius: 10, background: 'var(--bg-canvas)', border: '1px solid var(--border-hairline)' }}>
          <button
            type="button"
            className={`btn btn-sm ${tier === 'pro' ? 'btn-primary' : 'btn-ghost'}`}
            onClick={() => setTier('pro')}
          >
            成片精修档（Pro / 4K / 旗舰）
          </button>
          <button
            type="button"
            className={`btn btn-sm ${tier === 'draft' ? 'btn-primary' : 'btn-ghost'}`}
            onClick={() => setTier('draft')}
          >
            草稿省钱档（Flash / Turbo）
          </button>
        </div>

        {/* Local Zero-Cost Environment Probe Strip */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 11.5 }}>
          <span style={{ color: 'var(--ink-tertiary)' }}>本机零成本环境：</span>
          <span className={`runtime-pill mono ${probe?.ffmpeg?.available ? 'is-ready' : ''}`}>
            FFmpeg {probe?.ffmpeg?.available ? '✓' : '未装'}
          </span>
          <span className={`runtime-pill mono ${probe?.comfyui?.available ? 'is-ready' : ''}`}>
            ComfyUI {probe?.comfyui?.available ? '在线' : '离线'}
          </span>
          <span className={`runtime-pill mono ${probe?.ollama?.available ? 'is-ready' : ''}`}>
            Ollama {probe?.ollama?.available ? '在线' : '离线'}
          </span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{ padding: '2px 6px', fontSize: 11 }}
            disabled={probing}
            onClick={() => void runProbe()}
            title="重新检测本机 FFmpeg / ComfyUI / Ollama"
          >
            <RefreshCw size={11} className={probing ? 'studio-spin' : ''} />
            自检
          </button>
        </div>
      </div>

      {/* Vendor Preset Grid */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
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
