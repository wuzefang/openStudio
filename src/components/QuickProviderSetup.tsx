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
    name: '火山方舟',
    badge: 'Seedream 5 · Seedance 2.6',
    capabilities: ['生图', '视频', '原生音画'],
    needsKey: true,
    defaultBaseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    channelProtocol: 'openai_compat',
    mediaChannelPatch: (apiKey, baseUrl, tier) => ({
      image: {
        provider: 'openai_compat',
        baseUrl,
        apiKey,
        model: tier === 'draft' ? 'doubao-seedream-4-5' : 'doubao-seedream-5-0',
      },
      video: {
        provider: 'volc_ark',
        baseUrl,
        apiKey,
        model: tier === 'draft' ? 'doubao-seedance-2-0-fast' : 'doubao-seedance-2-6-pro',
      },
    }),
    defaultModels: (tier) => [
      {
        id: 'quick_seedream',
        name: tier === 'draft' ? 'Seedream 4.5' : 'Seedream 5.0',
        modelId: tier === 'draft' ? 'doubao-seedream-4-5' : 'doubao-seedream-5-0',
        category: 'image',
        protocol: 'openai_compat',
        submitPath: '/images/generations',
      },
      {
        id: 'quick_seedance',
        name: tier === 'draft' ? 'Seedance 2.0 Flash' : 'Seedance 2.6 Pro',
        modelId: tier === 'draft' ? 'doubao-seedance-2-0-fast' : 'doubao-seedance-2-6-pro',
        category: 'video',
        protocol: 'async_poll',
        submitPath: '/contents/generations/tasks',
      },
    ],
  },
  {
    id: 'google_gemini',
    name: 'Google',
    badge: 'Nano Banana 3 · Veo 3.1',
    capabilities: ['生图', '视频', '原生对白'],
    needsKey: true,
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    channelProtocol: 'generic_rest',
    mediaChannelPatch: (apiKey, baseUrl, tier) => ({
      image: {
        provider: 'gemini',
        baseUrl,
        apiKey,
        model: tier === 'draft' ? 'nano-banana-2.1' : 'nano-banana-3',
      },
      video: {
        provider: 'veo',
        baseUrl,
        apiKey,
        model: tier === 'draft' ? 'gemini-omni-1.2-flash' : 'veo-3.1-generate-001',
      },
    }),
    defaultModels: () => [],
  },
  {
    id: 'kling_ai',
    name: '可灵 Kling',
    badge: 'Kling 4.0 · Lipsync v2',
    capabilities: ['视频', '首尾帧', '对口型'],
    needsKey: true,
    defaultBaseUrl: 'https://api.klingai.com/v1',
    channelProtocol: 'async_poll',
    mediaChannelPatch: (apiKey, baseUrl, tier) => ({
      video: {
        provider: 'kling_compat',
        baseUrl,
        apiKey,
        model: tier === 'draft' ? 'kling-v3-turbo' : 'kling-v4-pro',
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
        id: 'quick_kling_v4',
        name: tier === 'draft' ? 'Kling 3.0 Turbo' : 'Kling 4.0 Pro',
        modelId: tier === 'draft' ? 'kling-v3-turbo' : 'kling-v4-pro',
        category: 'video',
        protocol: 'async_poll',
        submitPath: '/videos/image2video',
      },
    ],
  },
  {
    id: 'minimax_voice',
    name: 'MiniMax 海螺',
    badge: 'Speech 02 HD',
    capabilities: ['配音 TTS', '多角色音色'],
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
    name: 'Fal.ai',
    badge: 'FLUX 3 · Kling 4 · Sync 3',
    capabilities: ['生图', '视频', '对口型'],
    needsKey: true,
    defaultBaseUrl: 'https://queue.fal.run',
    channelProtocol: 'async_poll',
    mediaChannelPatch: (apiKey, baseUrl, tier) => ({
      image: {
        provider: 'fal_ai',
        baseUrl: `${baseUrl.replace(/\/+$/, '')}/fal-ai/flux-3/pro`,
        apiKey,
        model: 'fal-ai/flux-3/pro',
      },
      video: {
        provider: 'fal_ai',
        baseUrl:
          tier === 'draft'
            ? `${baseUrl.replace(/\/+$/, '')}/fal-ai/wan-3.0/image-to-video`
            : `${baseUrl.replace(/\/+$/, '')}/fal-ai/kling-video/v4/pro/image-to-video`,
        apiKey,
        model: tier === 'draft' ? 'fal-ai/wan-3.0/image-to-video' : 'fal-ai/kling-video/v4/pro/image-to-video',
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
    name: 'OpenAI / 中转',
    badge: 'GPT Image 2.5 · TTS',
    capabilities: ['生图', '配音'],
    needsKey: true,
    defaultBaseUrl: 'https://api.openai.com/v1',
    channelProtocol: 'openai_compat',
    mediaChannelPatch: (apiKey, baseUrl, tier) => ({
      image: {
        provider: 'openai_compat',
        baseUrl,
        apiKey,
        model: tier === 'draft' ? 'gpt-image-2.5-flare' : 'gpt-image-2.5-sunburst',
      },
      audio: { provider: 'openai_compat', baseUrl, apiKey, model: tier === 'draft' ? 'tts-1' : 'tts-1-hd', voice: 'alloy' },
    }),
    defaultModels: (tier) => [
      {
        id: 'quick_openai_img',
        name: tier === 'draft' ? 'GPT Image 2.5 Flare' : 'GPT Image 2.5 Sunburst',
        modelId: tier === 'draft' ? 'gpt-image-2.5-flare' : 'gpt-image-2.5-sunburst',
        category: 'image',
        protocol: 'openai_compat',
        submitPath: '/images/generations',
      },
    ],
  },
  {
    id: 'local_comfyui',
    name: '本机 ComfyUI',
    badge: 'FLUX 2 · LTX-2.5',
    capabilities: ['生图', '视频', '$0 本地'],
    needsKey: false,
    defaultBaseUrl: 'http://127.0.0.1:8188',
    channelProtocol: 'comfyui',
    mediaChannelPatch: (_apiKey, baseUrl, tier) => ({
      comfyui: { baseUrl },
      image: { provider: 'comfyui', baseUrl, model: 'comfyui-flux-2' },
      video: { provider: 'comfyui', baseUrl, model: tier === 'draft' ? 'comfyui-wan-3.0' : 'comfyui-ltx-2.5' },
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
    ffmpeg: { available: boolean };
    comfyui: { available: boolean };
    ollama: { available: boolean };
  } | null>(null);
  const [probing, setProbing] = useState(false);

  const selected = QUICK_VENDORS.find((v) => v.id === selectedId) || QUICK_VENDORS[0];

  const runProbe = async () => {
    setProbing(true);
    try {
      const res = await api.probeOnboardingEnv();
      if (res?.ok && res.probe) setProbe(res.probe);
    } catch {
      // silent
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
      setFeedback({ ok: false, text: `请输入 ${selected.name} API Key` });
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
      setFeedback({ ok: true, text: `已接入 ${selected.name}` });
    } catch (err) {
      setFeedback({ ok: false, text: (err as Error).message });
    } finally {
      setSaving(false);
    }
  };

  const imgReady = Boolean(mediaProviders?.image?.provider && mediaProviders.image.provider !== 'unconfigured');
  const vidReady = Boolean(mediaProviders?.video?.provider && mediaProviders.video.provider !== 'unconfigured');
  const audReady = Boolean(mediaProviders?.audio?.provider && mediaProviders.audio.provider !== 'unconfigured');
  const lipReady = Boolean(mediaProviders?.lipsync?.provider && mediaProviders.lipsync.provider !== 'unconfigured');

  return (
    <div className="surface-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 15, color: 'var(--ink-primary)' }}>
          <Zap size={16} color="var(--accent)" />
          快速接入
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <span className={`own-pill ${imgReady ? 'own-user_edited' : 'own-agent_draft'}`}>
            <ImageIcon size={10} />
            {imgReady ? mediaProviders?.image?.model || '生图就绪' : '生图未配'}
          </span>
          <span className={`own-pill ${vidReady ? 'own-user_edited' : 'own-agent_draft'}`}>
            <Film size={10} />
            {vidReady ? mediaProviders?.video?.model || '视频就绪' : '视频未配'}
          </span>
          <span className={`own-pill ${audReady ? 'own-user_edited' : 'own-agent_draft'}`}>
            <Mic size={10} />
            {audReady ? mediaProviders?.audio?.model || '配音就绪' : '配音未配'}
          </span>
          <span className={`own-pill ${lipReady ? 'own-user_edited' : 'own-agent_draft'}`}>
            <AudioLines size={10} />
            {lipReady ? mediaProviders?.lipsync?.model || '对口型就绪' : '对口型未配'}
          </span>
        </div>
      </div>

      {/* Tier Switcher + Local Env */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ display: 'inline-flex', gap: 4, padding: 3, borderRadius: 10, background: 'var(--bg-canvas)', border: '1px solid var(--border-hairline)' }}>
          <button
            type="button"
            className={`btn btn-sm ${tier === 'pro' ? 'btn-primary' : 'btn-ghost'}`}
            onClick={() => setTier('pro')}
          >
            精修档
          </button>
          <button
            type="button"
            className={`btn btn-sm ${tier === 'draft' ? 'btn-primary' : 'btn-ghost'}`}
            onClick={() => setTier('draft')}
          >
            草稿档
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 11.5 }}>
          <span className={`runtime-pill mono ${probe?.ffmpeg?.available ? 'is-ready' : ''}`}>
            FFmpeg {probe?.ffmpeg?.available ? '✓' : '×'}
          </span>
          <span className={`runtime-pill mono ${probe?.comfyui?.available ? 'is-ready' : ''}`}>
            ComfyUI {probe?.comfyui?.available ? '✓' : '×'}
          </span>
          <span className={`runtime-pill mono ${probe?.ollama?.available ? 'is-ready' : ''}`}>
            Ollama {probe?.ollama?.available ? '✓' : '×'}
          </span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{ padding: '2px 6px' }}
            disabled={probing}
            onClick={() => void runProbe()}
            title="检测本机 FFmpeg / ComfyUI / Ollama"
          >
            <RefreshCw size={11} className={probing ? 'studio-spin' : ''} />
          </button>
        </div>
      </div>

      {/* Clean Scannable Vendor Grid */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))',
          gap: 8,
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
                padding: '10px 12px',
                borderRadius: 11,
                textAlign: 'left',
                cursor: 'pointer',
                background: active ? 'var(--accent-soft)' : 'var(--bg-canvas)',
                border: active ? '1px solid var(--accent)' : '1px solid var(--border-hairline)',
                color: 'var(--ink-primary)',
                transition: 'all 140ms ease',
              }}
            >
              <div style={{ fontWeight: 700, fontSize: 13 }}>{v.name}</div>
              <div className="mono" style={{ fontSize: 11, color: 'var(--ink-secondary)' }}>
                {v.badge}
              </div>
              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 'auto' }}>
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

      {/* 1-Row Credential Bar */}
      <div
        style={{
          padding: '10px 12px',
          borderRadius: 11,
          background: 'var(--bg-canvas)',
          border: '1px solid var(--border-hairline)',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
        }}
      >
        <div style={{ display: 'grid', gridTemplateColumns: selected.needsKey ? '1.2fr 1fr auto' : '1fr auto', gap: 10, alignItems: 'end' }}>
          {selected.needsKey && (
            <div>
              <label className="field-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, marginBottom: 4 }}>
                <KeyRound size={12} color="var(--accent)" />
                <span>API Key</span>
              </label>
              <input
                type="password"
                className="apple-input mono"
                placeholder="粘贴 API Key"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
              />
            </div>
          )}

          <div>
            <label className="field-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, marginBottom: 4 }}>
              <Cpu size={12} color="var(--ink-tertiary)" />
              <span>接口地址</span>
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
            {saving ? '接入中…' : '接入'}
          </button>
        </div>

        {feedback && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              padding: '6px 9px',
              borderRadius: 8,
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
