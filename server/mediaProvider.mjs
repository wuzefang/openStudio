/**
 * Auteur — Real Multimodal Model Execution Gateway & Custom Plugin Runner
 * Zero third-party npm dependencies; pure Node 22 ESM.
 *
 * Responsibilities:
 *   1. Persist & sanitize per-channel BYOK provider config (`_media_providers.json`).
 *   2. Real live connectivity probing (`testMediaProvider`, 12s timeout).
 *   3. Honest, idempotent multimodal execution (`executeMediaNode`) with
 *      `<workspaceDir>/receipts/<safeKey>.json` (.pending -> .done) and ZERO fake placeholders.
 *   4. Real HTTP custom plugin invocation (`invokeCustomPlugin`, 30s timeout).
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { writeJsonAtomic } from './storage/atomicFs.mjs';
import {
  decryptConfigSecrets,
  encryptSecretsBatch,
  migrateConfigSecrets,
} from './storage/secretVault.mjs';
import { resolveNodeAssetReferences, resolveRasterImageDiskPath } from './assetReferenceResolver.mjs';
import { getMaxReferenceImagesForModel } from './smartRouter.mjs';
import { synthesizeCharacterDialogue } from './lipsyncProvider.mjs';

const MEDIA_SECRET_KEY_PATHS = ['image.apiKey', 'video.apiKey', 'audio.apiKey', 'lipsync.apiKey'];

const IMAGE_PROVIDERS = new Set(['unconfigured', 'openai_compat', 'gemini', 'comfyui', 'custom_http', 'fal_ai']);
const VIDEO_PROVIDERS = new Set(['unconfigured', 'volc_ark', 'runway_aleph', 'openai_compat', 'kling_compat', 'veo', 'fal_ai', 'comfyui', 'custom_http']);
const AUDIO_PROVIDERS = new Set([
  'unconfigured',
  'openai_compat',
  'elevenlabs',
  'minimax_tts',
  'fish_audio',
  'volc_tts',
  'cosyvoice_local',
  'custom_http',
]);
const LIPSYNC_PROVIDERS = new Set(['unconfigured', 'kling_lipsync', 'fal_sync_lipsync', 'custom_http']);
const VALID_CHANNELS = new Set(['image', 'video', 'audio', 'lipsync', 'comfyui']);

export const UNCONFIGURED_PROVIDER_ERROR =
  '尚未配置该模态的真实模型 Provider，请前往「连接中心 → 模型网关」填入你自己的 API Key 或本地 ComfyUI 地址。';

export const DEFAULT_MEDIA_PROVIDER_CONFIG = Object.freeze({
  image: Object.freeze({
    provider: 'unconfigured',
    baseUrl: '',
    apiKey: '',
    model: '',
  }),
  video: Object.freeze({
    provider: 'unconfigured',
    baseUrl: '',
    apiKey: '',
    model: '',
  }),
  audio: Object.freeze({
    provider: 'unconfigured',
    baseUrl: '',
    apiKey: '',
    model: '',
    voice: '',
  }),
  lipsync: Object.freeze({
    provider: 'unconfigured',
    baseUrl: '',
    apiKey: '',
    model: '',
  }),
  comfyui: Object.freeze({
    baseUrl: 'http://127.0.0.1:8188',
    defaultImageWorkflowJson: '',
    defaultVideoWorkflowJson: '',
  }),
});

function getConfigFilePath(workspacesBase) {
  return path.join(workspacesBase, '_media_providers.json');
}

function maskApiKey(key) {
  const raw = String(key || '').trim();
  if (!raw) return '';
  if (raw.length <= 8) return '•'.repeat(raw.length);
  return `${raw.slice(0, 4)}••••${raw.slice(-4)}`;
}

function isMaskedPlaceholder(value) {
  return typeof value === 'string' && value.includes('••');
}

function isLoopbackUrl(url) {
  const s = String(url || '').toLowerCase();
  return s.includes('127.0.0.1') || s.includes('localhost') || s.includes('[::1]');
}

function trimTrailingSlashes(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

function normalizeString(val, fallback = '') {
  if (val === undefined || val === null) return fallback;
  return String(val).trim();
}

function normalizeWorkflowJsonField(val, fallback = '') {
  if (val === undefined || val === null) return fallback;
  if (typeof val === 'string') return val;
  try {
    return JSON.stringify(val, null, 2);
  } catch {
    return fallback;
  }
}

function normalizeChannelConfig(channel, raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  if (channel === 'image') {
    return {
      provider: IMAGE_PROVIDERS.has(src.provider) ? src.provider : 'unconfigured',
      baseUrl: normalizeString(src.baseUrl, ''),
      apiKey: normalizeString(src.apiKey, ''),
      model: normalizeString(src.model, ''),
    };
  }
  if (channel === 'video') {
    return {
      provider: VIDEO_PROVIDERS.has(src.provider) ? src.provider : 'unconfigured',
      baseUrl: normalizeString(src.baseUrl, ''),
      apiKey: normalizeString(src.apiKey, ''),
      model: normalizeString(src.model, ''),
    };
  }
  if (channel === 'audio') {
    return {
      provider: AUDIO_PROVIDERS.has(src.provider) ? src.provider : 'unconfigured',
      baseUrl: normalizeString(src.baseUrl, ''),
      apiKey: normalizeString(src.apiKey, ''),
      model: normalizeString(src.model, ''),
      voice: normalizeString(src.voice, ''),
    };
  }
  if (channel === 'lipsync') {
    return {
      provider: LIPSYNC_PROVIDERS.has(src.provider) ? src.provider : 'unconfigured',
      baseUrl: normalizeString(src.baseUrl, ''),
      apiKey: normalizeString(src.apiKey, ''),
      model: normalizeString(src.model, ''),
    };
  }
  return {
    baseUrl: normalizeString(src.baseUrl, DEFAULT_MEDIA_PROVIDER_CONFIG.comfyui.baseUrl) || 'http://127.0.0.1:8188',
    defaultImageWorkflowJson: normalizeWorkflowJsonField(src.defaultImageWorkflowJson, ''),
    defaultVideoWorkflowJson: normalizeWorkflowJsonField(src.defaultVideoWorkflowJson, ''),
  };
}

function normalizeAllConfig(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    image: normalizeChannelConfig('image', src.image),
    video: normalizeChannelConfig('video', src.video),
    audio: normalizeChannelConfig('audio', src.audio),
    lipsync: normalizeChannelConfig('lipsync', src.lipsync),
    comfyui: normalizeChannelConfig('comfyui', src.comfyui),
  };
}

/**
 * Load persisted multimodal provider configuration from `<workspacesBase>/_media_providers.json`.
 * Automatically migrates legacy plaintext channel API keys in-place and returns decrypted runtime config.
 */
export function loadMediaProviderConfig(workspacesBase) {
  const fp = getConfigFilePath(workspacesBase);
  if (!fs.existsSync(fp)) {
    return normalizeAllConfig(DEFAULT_MEDIA_PROVIDER_CONFIG);
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(fp, 'utf8'));
    if (parsed && typeof parsed === 'object') {
      try {
        migrateConfigSecrets(parsed, MEDIA_SECRET_KEY_PATHS, fp);
      } catch {
        // best-effort in-place secret migration
      }
      const decrypted = decryptConfigSecrets(parsed, MEDIA_SECRET_KEY_PATHS);
      return normalizeAllConfig(decrypted);
    }
    return normalizeAllConfig(DEFAULT_MEDIA_PROVIDER_CONFIG);
  } catch {
    return normalizeAllConfig(DEFAULT_MEDIA_PROVIDER_CONFIG);
  }
}

/**
 * Persist multimodal provider config patch to `<workspacesBase>/_media_providers.json`.
 * Preserves saved apiKey per channel when patch omits apiKey, passes empty string, or passes masked placeholder,
 * unless `clearApiKey: true` is explicitly specified on that channel.
 * Encrypts channel API keys via OS secret vault and writes atomically.
 */
export function saveMediaProviderConfig(workspacesBase, patch = {}) {
  fs.mkdirSync(workspacesBase, { recursive: true });
  const current = loadMediaProviderConfig(workspacesBase);
  const src = patch && typeof patch === 'object' ? patch : {};
  const next = {
    image: { ...current.image },
    video: { ...current.video },
    audio: { ...current.audio },
    lipsync: { ...current.lipsync },
    comfyui: { ...current.comfyui },
  };

  for (const ch of ['image', 'video', 'audio', 'lipsync']) {
    const chPatch = src[ch];
    if (!chPatch || typeof chPatch !== 'object') continue;
    const merged = { ...current[ch], ...chPatch };
    if (chPatch.clearApiKey === true) {
      merged.apiKey = '';
    } else if (
      chPatch.apiKey === undefined ||
      chPatch.apiKey === null ||
      String(chPatch.apiKey).trim() === '' ||
      isMaskedPlaceholder(chPatch.apiKey)
    ) {
      merged.apiKey = current[ch].apiKey;
    } else {
      merged.apiKey = String(chPatch.apiKey).trim();
    }
    delete merged.clearApiKey;
    delete merged.hasApiKey;
    delete merged.apiKeyMasked;
    next[ch] = normalizeChannelConfig(ch, merged);
  }

  if (src.comfyui && typeof src.comfyui === 'object') {
    next.comfyui = normalizeChannelConfig('comfyui', { ...current.comfyui, ...src.comfyui });
  }

  const normalized = normalizeAllConfig(next);
  const [encImageKey, encVideoKey, encAudioKey, encLipSyncKey] = encryptSecretsBatch([
    normalized.image.apiKey,
    normalized.video.apiKey,
    normalized.audio.apiKey,
    normalized.lipsync.apiKey,
  ]);
  const persisted = {
    image: { ...normalized.image, apiKey: encImageKey || '' },
    video: { ...normalized.video, apiKey: encVideoKey || '' },
    audio: { ...normalized.audio, apiKey: encAudioKey || '' },
    lipsync: { ...normalized.lipsync, apiKey: encLipSyncKey || '' },
    comfyui: { ...normalized.comfyui },
  };
  writeJsonAtomic(getConfigFilePath(workspacesBase), persisted);
  return normalized;
}

/**
 * Strip raw apiKeys from all channels and expose `hasApiKey` + `apiKeyMasked`.
 */
export function sanitizeMediaProviderConfig(cfg) {
  const norm = normalizeAllConfig(cfg || {});
  const sanitizeCh = (c) => {
    const { apiKey, ...rest } = c;
    return {
      ...rest,
      hasApiKey: Boolean(apiKey),
      apiKeyMasked: maskApiKey(apiKey),
    };
  };
  return {
    image: sanitizeCh(norm.image),
    video: sanitizeCh(norm.video),
    audio: sanitizeCh(norm.audio),
    lipsync: sanitizeCh(norm.lipsync),
    comfyui: { ...norm.comfyui },
  };
}

async function parseErrorDetail(res) {
  let rawText = '';
  try {
    rawText = await res.text();
  } catch {
    return `HTTP ${res.status} ${res.statusText || ''}`.trim();
  }
  try {
    const parsed = JSON.parse(rawText);
    const msg =
      parsed?.error?.message ||
      parsed?.error?.status ||
      parsed?.detail?.message ||
      (typeof parsed?.detail === 'string' ? parsed.detail : '') ||
      parsed?.message ||
      (typeof parsed?.error === 'string' ? parsed.error : '') ||
      rawText;
    return `HTTP ${res.status}: ${String(msg).slice(0, 300)}`;
  } catch {
    return `HTTP ${res.status}: ${rawText.slice(0, 300) || res.statusText || '请求失败'}`;
  }
}

function getOpenAiRoot(baseUrl) {
  const clean = trimTrailingSlashes(baseUrl || 'https://api.openai.com/v1');
  return clean
    .replace(/\/images\/generations$/i, '')
    .replace(/\/audio\/speech$/i, '')
    .replace(/\/videos\/generations$/i, '')
    .replace(/\/chat\/completions$/i, '')
    .replace(/\/models$/i, '');
}

function resolveChannelAndConfigForTest(channel, config, workspacesBase) {
  const saved = workspacesBase ? loadMediaProviderConfig(workspacesBase) : null;
  const rawObj = config && typeof config === 'object' ? config : {};

  // Support both full config object ({ image, video, audio, comfyui }) and single-channel object
  const hasNested = channel && rawObj[channel] && typeof rawObj[channel] === 'object';
  const chRaw = hasNested ? rawObj[channel] : rawObj;
  const comfyRaw = rawObj.comfyui && typeof rawObj.comfyui === 'object' ? rawObj.comfyui : saved?.comfyui;

  const chNorm = normalizeChannelConfig(channel, chRaw);
  if (channel !== 'comfyui' && saved?.[channel]) {
    if (!chNorm.apiKey || isMaskedPlaceholder(chNorm.apiKey)) {
      chNorm.apiKey = saved[channel].apiKey;
    }
  }
  const comfyNorm = normalizeChannelConfig('comfyui', comfyRaw || {});
  return { chCfg: chNorm, comfyCfg: comfyNorm };
}

/**
 * Run a minimal real network connectivity probe for the given media channel (12s timeout).
 * @param {{ channel: 'image'|'video'|'audio'|'comfyui', config?: Record<string, any>, workspacesBase?: string }} params
 * @returns {Promise<{ ok: boolean, status: number, latencyMs: number, detail: string, error: string | null }>}
 */
export async function testMediaProvider({ channel, config = {}, workspacesBase } = {}) {
  const ch = String(channel || '').trim();
  if (!VALID_CHANNELS.has(ch)) {
    return {
      ok: false,
      status: 0,
      latencyMs: 0,
      detail: '',
      error: `不支持的通道类型：${ch || '(空)'}（仅支持 image / video / audio / comfyui）`,
    };
  }

  const { chCfg, comfyCfg } = resolveChannelAndConfigForTest(ch, config, workspacesBase);
  const startedAt = Date.now();
  const signal = AbortSignal.timeout(12000);

  try {
    // 1. ComfyUI channel or ComfyUI provider on image/video
    if (ch === 'comfyui' || chCfg.provider === 'comfyui') {
      const baseUrl = trimTrailingSlashes(
        ch === 'comfyui' ? chCfg.baseUrl : chCfg.baseUrl || comfyCfg.baseUrl || 'http://127.0.0.1:8188'
      );
      if (!baseUrl) {
        return { ok: false, status: 0, latencyMs: 0, detail: '', error: '请填写 ComfyUI 服务地址（如 http://127.0.0.1:8188）' };
      }
      const res = await fetch(`${baseUrl}/system_stats`, { method: 'GET', signal });
      const latencyMs = Date.now() - startedAt;
      if (!res.ok) {
        return { ok: false, status: res.status, latencyMs, detail: '', error: await parseErrorDetail(res) };
      }
      let info = 'ComfyUI 已连接';
      try {
        const data = await res.json();
        const ver = data?.system?.comfyui_version ? `v${data.system.comfyui_version}` : '';
        const gpu = data?.devices?.[0]?.name || '';
        info = ['ComfyUI 已连接', ver, gpu].filter(Boolean).join(' · ');
      } catch {
        // non-JSON ok response
      }
      return { ok: true, status: res.status, latencyMs, detail: info, error: null };
    }

    if (chCfg.provider === 'unconfigured') {
      return {
        ok: false,
        status: 0,
        latencyMs: 0,
        detail: '',
        error: UNCONFIGURED_PROVIDER_ERROR,
      };
    }

    // 2. OpenAI-compatible (image / video / audio)
    if (chCfg.provider === 'openai_compat') {
      const root = getOpenAiRoot(chCfg.baseUrl);
      if (!chCfg.apiKey && !isLoopbackUrl(root)) {
        return { ok: false, status: 0, latencyMs: 0, detail: '', error: '请填写 API Key（本地 127.0.0.1/localhost 可留空）' };
      }
      const headers = {};
      if (chCfg.apiKey) headers.Authorization = `Bearer ${chCfg.apiKey}`;
      const res = await fetch(`${root}/models`, { method: 'GET', headers, signal });
      const latencyMs = Date.now() - startedAt;
      if (!res.ok) {
        return { ok: false, status: res.status, latencyMs, detail: '', error: await parseErrorDetail(res) };
      }
      let detail = `已连通 ${root}/models`;
      try {
        const data = await res.json();
        const list = Array.isArray(data?.data) ? data.data : [];
        if (list.length > 0) {
          const matched = chCfg.model && list.some((m) => m?.id === chCfg.model);
          detail = `已连通（共 ${list.length} 个模型${chCfg.model ? (matched ? `，已命中 ${chCfg.model}` : `，未在列表中直接看到 ${chCfg.model}`) : ''}）`;
        }
      } catch {
        // ok
      }
      return { ok: true, status: res.status, latencyMs, detail, error: null };
    }

    // 3. Google Gemini
    if (chCfg.provider === 'gemini') {
      if (!chCfg.apiKey) {
        return { ok: false, status: 0, latencyMs: 0, detail: '', error: '请填写 Gemini API Key' };
      }
      const root = trimTrailingSlashes(chCfg.baseUrl || 'https://generativelanguage.googleapis.com/v1beta');
      const url = chCfg.model
        ? `${root}/models/${encodeURIComponent(chCfg.model)}?key=${encodeURIComponent(chCfg.apiKey)}`
        : `${root}/models?key=${encodeURIComponent(chCfg.apiKey)}`;
      const res = await fetch(url, { method: 'GET', signal });
      const latencyMs = Date.now() - startedAt;
      if (!res.ok) {
        return { ok: false, status: res.status, latencyMs, detail: '', error: await parseErrorDetail(res) };
      }
      let detail = 'Gemini API 已连通';
      try {
        const data = await res.json();
        if (data?.displayName || data?.name) {
          detail = `Gemini 已连通 · ${data.displayName || data.name}`;
        } else if (Array.isArray(data?.models)) {
          detail = `Gemini 已连通（返回 ${data.models.length} 个可用模型）`;
        }
      } catch {
        // ok
      }
      return { ok: true, status: res.status, latencyMs, detail, error: null };
    }

    // 4. ElevenLabs
    if (chCfg.provider === 'elevenlabs') {
      if (!chCfg.apiKey) {
        return { ok: false, status: 0, latencyMs: 0, detail: '', error: '请填写 ElevenLabs API Key' };
      }
      const root = trimTrailingSlashes(chCfg.baseUrl || 'https://api.elevenlabs.io/v1');
      const res = await fetch(`${root}/voices`, {
        method: 'GET',
        headers: { 'xi-api-key': chCfg.apiKey },
        signal,
      });
      const latencyMs = Date.now() - startedAt;
      if (!res.ok) {
        return { ok: false, status: res.status, latencyMs, detail: '', error: await parseErrorDetail(res) };
      }
      let detail = 'ElevenLabs 已连通';
      try {
        const data = await res.json();
        if (Array.isArray(data?.voices)) {
          detail = `ElevenLabs 已连通（${data.voices.length} 个可用音色）`;
        }
      } catch {
        // ok
      }
      return { ok: true, status: res.status, latencyMs, detail, error: null };
    }

    // 5. Kling-compatible video gateway
    if (chCfg.provider === 'kling_compat') {
      const base = trimTrailingSlashes(chCfg.baseUrl);
      if (!base) {
        return { ok: false, status: 0, latencyMs: 0, detail: '', error: '请填写 Kling 兼容网关 Base URL' };
      }
      if (!chCfg.apiKey && !isLoopbackUrl(base)) {
        return { ok: false, status: 0, latencyMs: 0, detail: '', error: '请填写 Kling 兼容网关 API Key' };
      }
      const headers = {};
      if (chCfg.apiKey) headers.Authorization = `Bearer ${chCfg.apiKey}`;
      const root = getOpenAiRoot(base);
      let res = await fetch(`${root}/models`, { method: 'GET', headers, signal });
      if (res.status === 404 || res.status === 405) {
        res = await fetch(base, { method: 'HEAD', headers, signal });
      }
      const latencyMs = Date.now() - startedAt;
      if (res.ok || res.status === 405) {
        return {
          ok: true,
          status: res.status,
          latencyMs,
          detail: res.status === 405 ? `网关可达（POST 端点就绪）：${base}` : `Kling 兼容网关已连通：${base}`,
          error: null,
        };
      }
      return { ok: false, status: res.status, latencyMs, detail: '', error: await parseErrorDetail(res) };
    }

    // 6. Custom HTTP endpoint
    if (chCfg.provider === 'custom_http') {
      const base = trimTrailingSlashes(chCfg.baseUrl);
      if (!base || !/^https?:\/\//i.test(base)) {
        return { ok: false, status: 0, latencyMs: 0, detail: '', error: '请填写合法的 HTTP/HTTPS 端点地址' };
      }
      const headers = {};
      if (chCfg.apiKey) headers.Authorization = `Bearer ${chCfg.apiKey}`;
      let res = await fetch(base, { method: 'HEAD', headers, signal });
      if (res.status === 405 || res.status === 501) {
        // Many custom generation webhooks only accept POST; receiving 405/501 proves live reachability without auth failure
        const latencyMs = Date.now() - startedAt;
        return {
          ok: true,
          status: res.status,
          latencyMs,
          detail: `自定义端点在线（仅接受 POST 请求）：${base}`,
          error: null,
        };
      }
      const latencyMs = Date.now() - startedAt;
      if (!res.ok) {
        return { ok: false, status: res.status, latencyMs, detail: '', error: await parseErrorDetail(res) };
      }
      return { ok: true, status: res.status, latencyMs, detail: `自定义端点已连通：${base}`, error: null };
    }

    return { ok: false, status: 0, latencyMs: Date.now() - startedAt, detail: '', error: `未知 Provider：${chCfg.provider}` };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const isTimeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    return {
      ok: false,
      status: 0,
      latencyMs,
      detail: '',
      error: isTimeout ? '连接超时（12 秒），请检查地址、网络或本地服务状态。' : `连接异常：${err?.message || String(err)}`,
    };
  }
}

// ---------------------------------------------------------------------------
// Internal helpers for media file saving, upstream context, and receipts
// ---------------------------------------------------------------------------

function sanitizeReceiptKey(raw, fallbackPrefix = 'exec') {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 120);
  if (cleaned) return cleaned;
  return `${fallbackPrefix}_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
}

function guessExtFromContentType(contentType, fallbackExt) {
  const ct = String(contentType || '').toLowerCase().split(';')[0].trim();
  const map = {
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'image/jpg': '.jpg',
    'image/webp': '.webp',
    'image/gif': '.gif',
    'video/mp4': '.mp4',
    'video/webm': '.webm',
    'video/quicktime': '.mov',
    'audio/mpeg': '.mp3',
    'audio/mp3': '.mp3',
    'audio/wav': '.wav',
    'audio/x-wav': '.wav',
    'audio/ogg': '.ogg',
    'audio/mp4': '.m4a',
    'audio/aac': '.aac',
    'audio/flac': '.flac',
  };
  return map[ct] || fallbackExt;
}

function sniffExtFromBuffer(buf, fallbackExt) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return fallbackExt;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return '.png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return '.jpg';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return '.webp';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WAVE') return '.wav';
  if (buf.subarray(4, 8).toString('ascii') === 'ftyp') return '.mp4';
  if (buf.subarray(0, 3).toString('ascii') === 'ID3' || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)) return '.mp3';
  if (buf.subarray(0, 4).toString('ascii') === 'OggS') return '.ogg';
  if (buf.subarray(0, 4).toString('ascii') === 'fLaC') return '.flac';
  return fallbackExt;
}

function saveMediaBuffer(workspaceDir, prefix, buf, ext) {
  const mediaDir = path.join(workspaceDir, 'media');
  fs.mkdirSync(mediaDir, { recursive: true });
  const safePrefix = String(prefix || 'gen').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
  const safeExt = ext.startsWith('.') ? ext.toLowerCase() : `.${ext.toLowerCase()}`;
  const fileName = `${safePrefix}_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}${safeExt}`;
  const filePath = path.join(mediaDir, fileName);
  fs.writeFileSync(filePath, buf);
  return {
    fileName,
    filePath,
    previewUrl: `/media/${fileName}`,
    sizeBytes: buf.length,
  };
}

async function downloadToBuffer(url, headers = {}, timeoutMs = 90000) {
  const res = await fetch(url, {
    method: 'GET',
    headers,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`下载产物失败 (${await parseErrorDetail(res)})`);
  }
  const ab = await res.arrayBuffer();
  return {
    buffer: Buffer.from(ab),
    contentType: res.headers.get('content-type') || '',
  };
}

function resolveChannelFromNode(node) {
  const type = String(node?.type || '').toLowerCase();
  if (type === 'video') return 'video';
  if (type === 'audio') return 'audio';
  if (type === 'image' || type === 'asset') return 'image';
  if (type === 'shot') {
    const mode = String(node?.data?.mode || '').toLowerCase();
    if (node?.data?.channel === 'video' || mode === 'image-to-video' || mode === 'text-to-video') {
      return 'video';
    }
    return 'image';
  }
  return null;
}

function isChannelConfigured(channel, chCfg, comfyCfg) {
  if (!chCfg || chCfg.provider === 'unconfigured') return false;
  if (chCfg.provider === 'comfyui') {
    return Boolean(trimTrailingSlashes(chCfg.baseUrl || comfyCfg?.baseUrl));
  }
  if (chCfg.provider === 'custom_http') {
    return /^https?:\/\//i.test(trimTrailingSlashes(chCfg.baseUrl));
  }
  if (chCfg.provider === 'gemini' || chCfg.provider === 'elevenlabs') {
    return Boolean(chCfg.apiKey);
  }
  // openai_compat / kling_compat
  const url = chCfg.baseUrl || (chCfg.provider === 'openai_compat' ? 'https://api.openai.com/v1' : '');
  if (!url && chCfg.provider === 'kling_compat') return false;
  return Boolean(chCfg.apiKey || isLoopbackUrl(url));
}

function resolveNodePromptAndContext({
  node,
  episode,
  project,
  assets = [],
  workspaceDir,
  workspacesBase = '',
  channel,
}) {
  const nd = node?.data || {};
  const linkedShot = node?.refId && Array.isArray(episode?.shots)
    ? episode.shots.find((s) => s.id === node.refId)
    : null;

  let prompt = String(nd.prompt || nd.text || '').trim();
  if (!prompt && linkedShot) {
    if (channel === 'video') {
      prompt = String(linkedShot.videoPrompt || linkedShot.visualPrompt || linkedShot.title || '').trim();
    } else if (channel === 'audio') {
      prompt = String(linkedShot.dialogue || linkedShot.audioNote || linkedShot.title || '').trim();
    } else {
      prompt = String(linkedShot.visualPrompt || linkedShot.title || '').trim();
    }
  }

  // Collect upstream text / image nodes from canvas edges
  const edges = Array.isArray(episode?.canvasEdges) ? episode.canvasEdges : [];
  const nodes = Array.isArray(episode?.canvasNodes) ? episode.canvasNodes : [];
  const incomingNodeIds = edges.filter((e) => e.to === node?.id).map((e) => e.from);
  const incomingNodes = incomingNodeIds
    .map((id) => nodes.find((n) => n.id === id))
    .filter(Boolean);

  if (!prompt) {
    const upstreamText = incomingNodes
      .filter((n) => n.type === 'text' || n.type === 'script' || n.type === 'director')
      .map((n) => String(n.data?.prompt || n.data?.text || n.subtitle || n.title || '').trim())
      .filter(Boolean)
      .join('；');
    prompt = upstreamText || String(node?.subtitle || node?.title || project?.title || 'Cinematic scene').trim();
  }

  // Resolve @asset mentions, shot castIds, consistencyLock & upstream visual nodes into multi-image refs + anchors
  const targetModelHint = String(nd.model || linkedShot?.model || '').trim();
  const dynamicMaxImages = Math.max(4, getMaxReferenceImagesForModel(targetModelHint));
  const assetRefs =
    channel === 'image' || channel === 'video'
      ? resolveNodeAssetReferences({
          node,
          episode,
          linkedShot,
          assets,
          incomingNodes,
          prompt,
          workspaceDir,
          workspacesBase,
          maxImages: dynamicMaxImages,
        })
      : {
          referenceImages: [],
          primaryImage: null,
          matchedAssets: [],
          anchorText: '',
          summary: { refImageCount: 0, refNames: [], matchedAssetNames: [] },
        };

  if ((channel === 'image' || channel === 'video') && assetRefs.anchorText) {
    prompt = `${prompt}\nSubject & Scene Anchors: ${assetRefs.anchorText}`;
  }

  // Append consistency style prompt for image/video if locked and not already included
  const stylePrompt = String(episode?.consistencyLock?.locked ? episode?.consistencyLock?.stylePrompt || '' : '').trim();
  if ((channel === 'image' || channel === 'video') && stylePrompt && !prompt.includes(stylePrompt.slice(0, 16))) {
    prompt = `${prompt}\nVisual Style: ${stylePrompt}`;
  }

  const referenceImages = assetRefs.referenceImages;
  const referenceImagePath = assetRefs.primaryImage?.path || null;
  const referenceImageBase64 = assetRefs.primaryImage?.dataUrl || null;

  // Explicit End-Frame (尾帧) resolution for First+Last Frame video generation
  const endFrameUrl = String(nd.endFrameUrl || linkedShot?.endFrameUrl || '').trim();
  let endFrameBase64 = null;
  if (endFrameUrl) {
    if (endFrameUrl.startsWith('data:') || /^https?:\/\//i.test(endFrameUrl)) {
      endFrameBase64 = endFrameUrl;
    } else {
      const endDisk = resolveRasterImageDiskPath(endFrameUrl, { workspaceDir, workspacesBase });
      if (endDisk) {
        try {
          const buf = fs.readFileSync(endDisk);
          const ext = path.extname(endDisk).toLowerCase();
          const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
          endFrameBase64 = `data:${mime};base64,${buf.toString('base64')}`;
        } catch {
          endFrameBase64 = null;
        }
      }
    }
  }

  const generateAudio = Boolean(nd.generateAudio ?? linkedShot?.generateAudio ?? false);
  const multiShotCount = Math.max(1, Math.min(6, Number(nd.multiShotCount || 1) || 1));
  const sourceVideoUrl = String(
    nd.sourceVideoUrl ||
      (linkedShot?.productionMode === 'hybrid_v2v' ? linkedShot?.sourcePlateUrl : '') ||
      ''
  ).trim();

  const aspectRatio = String(nd.aspectRatio || project?.aspectRatio || '16:9').trim();
  const durationSec = Math.max(1, Math.min(15, Number(nd.durationSec || linkedShot?.durationSec || 4) || 4));
  const negativePrompt = String(nd.negativePrompt || '').trim();

  return {
    prompt,
    negativePrompt,
    aspectRatio,
    durationSec,
    referenceImagePath,
    referenceImageBase64,
    referenceImages,
    endFrameUrl: endFrameUrl || null,
    endFrameBase64,
    sourceVideoUrl: sourceVideoUrl || null,
    generateAudio,
    multiShotCount,
    assetAnchors: assetRefs.anchorText,
    referencesUsed: assetRefs.summary,
    linkedShot,
  };
}

function resolveOpenAiImageSize(aspectRatio, model) {
  const m = String(model || '').toLowerCase();
  const isDalle3 = m.includes('dall-e-3');
  const isDalle2 = m.includes('dall-e-2');
  if (isDalle2) return '1024x1024';

  switch (String(aspectRatio || '').trim()) {
    case '9:16':
    case '3:4':
    case '4:5':
      return isDalle3 ? '1024x1792' : '1024x1536';
    case '1:1':
      return '1024x1024';
    case '2.39:1':
    case '16:9':
    default:
      return isDalle3 ? '1792x1024' : '1536x1024';
  }
}

function resolvePixelDimensions(aspectRatio) {
  switch (String(aspectRatio || '').trim()) {
    case '9:16':
      return { width: 768, height: 1344 };
    case '3:4':
      return { width: 896, height: 1152 };
    case '4:5':
      return { width: 896, height: 1120 };
    case '1:1':
      return { width: 1024, height: 1024 };
    case '2.39:1':
      return { width: 1344, height: 576 };
    case '16:9':
    default:
      return { width: 1344, height: 768 };
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractFirstString(obj, candidatePaths) {
  for (const pathStr of candidatePaths) {
    const parts = pathStr.split('.');
    let cur = obj;
    for (const part of parts) {
      if (cur === null || cur === undefined) {
        cur = undefined;
        break;
      }
      cur = /^\d+$/.test(part) ? cur[Number(part)] : cur[part];
    }
    if (typeof cur === 'string' && cur.trim()) return cur.trim();
  }
  return null;
}

// ---------------------------------------------------------------------------
// ComfyUI execution (shared by image & video channels)
// ---------------------------------------------------------------------------

function buildComfyWorkflow({ rawWorkflowJson, prompt, negativePrompt, width, height, model, kind }) {
  const seed = Math.floor(Math.random() * 2_000_000_000);
  if (rawWorkflowJson && rawWorkflowJson.trim()) {
    const replaced = rawWorkflowJson
      .replaceAll('{{prompt}}', JSON.stringify(prompt).slice(1, -1))
      .replaceAll('{{negative_prompt}}', JSON.stringify(negativePrompt || '').slice(1, -1))
      .replaceAll('"{{width}}"', String(width))
      .replaceAll('"{{height}}"', String(height))
      .replaceAll('"{{seed}}"', String(seed))
      .replaceAll('{{width}}', String(width))
      .replaceAll('{{height}}', String(height))
      .replaceAll('{{seed}}', String(seed))
      .replaceAll('{{model}}', JSON.stringify(model || '').slice(1, -1));
    return JSON.parse(replaced);
  }

  if (kind === 'video') {
    throw new Error('ComfyUI 视频通道需要配置 defaultVideoWorkflowJson（API 格式工作流 JSON）。');
  }

  return {
    '3': {
      class_type: 'KSampler',
      inputs: {
        seed,
        steps: 20,
        cfg: 7,
        sampler_name: 'euler',
        scheduler: 'normal',
        denoise: 1,
        model: ['4', 0],
        positive: ['6', 0],
        negative: ['7', 0],
        latent_image: ['5', 0],
      },
    },
    '4': {
      class_type: 'CheckpointLoaderSimple',
      inputs: {
        ckpt_name: model || 'v1-5-pruned-emaonly.safetensors',
      },
    },
    '5': {
      class_type: 'EmptyLatentImage',
      inputs: {
        width,
        height,
        batch_size: 1,
      },
    },
    '6': {
      class_type: 'CLIPTextEncode',
      inputs: {
        text: prompt,
        clip: ['4', 1],
      },
    },
    '7': {
      class_type: 'CLIPTextEncode',
      inputs: {
        text: negativePrompt || 'blurry, lowres, watermark, deformed',
        clip: ['4', 1],
      },
    },
    '8': {
      class_type: 'VAEDecode',
      inputs: {
        samples: ['3', 0],
        vae: ['4', 2],
      },
    },
    '9': {
      class_type: 'SaveImage',
      inputs: {
        filename_prefix: 'auteur_gen',
        images: ['8', 0],
      },
    },
  };
}

async function runComfyUiJob({ baseUrl, workflow, channel, workspaceDir, nodeId }) {
  const root = trimTrailingSlashes(baseUrl || 'http://127.0.0.1:8188');
  const clientId = `auteur_${crypto.randomBytes(4).toString('hex')}`;

  const submitRes = await fetch(`${root}/prompt`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: workflow, client_id: clientId }),
    signal: AbortSignal.timeout(20000),
  });
  if (!submitRes.ok) {
    throw new Error(`ComfyUI 提交失败：${await parseErrorDetail(submitRes)}`);
  }
  const submitData = await submitRes.json();
  const promptId = submitData?.prompt_id;
  if (!promptId) {
    throw new Error('ComfyUI 未返回 prompt_id');
  }

  const deadline = Date.now() + 240_000;
  let historyEntry = null;
  while (Date.now() < deadline) {
    await sleep(1500);
    const histRes = await fetch(`${root}/history/${encodeURIComponent(promptId)}`, {
      method: 'GET',
      signal: AbortSignal.timeout(12000),
    });
    if (!histRes.ok) continue;
    const histJson = await histRes.json();
    const entry = histJson?.[promptId];
    if (!entry) continue;
    if (entry.status?.status_str === 'error') {
      throw new Error(`ComfyUI 执行报错：${JSON.stringify(entry.status.messages || []).slice(0, 260)}`);
    }
    if (entry.outputs && Object.keys(entry.outputs).length > 0) {
      historyEntry = entry;
      break;
    }
  }

  if (!historyEntry) {
    throw new Error(`ComfyUI 任务超时未产出结果（prompt_id: ${promptId}）`);
  }

  let targetFile = null;
  const outputFields = channel === 'video' ? ['videos', 'gifs', 'images'] : ['images', 'gifs', 'videos'];
  for (const outNode of Object.values(historyEntry.outputs || {})) {
    for (const key of outputFields) {
      if (Array.isArray(outNode?.[key]) && outNode[key].length > 0) {
        targetFile = outNode[key][0];
        break;
      }
    }
    if (targetFile) break;
  }

  if (!targetFile?.filename) {
    throw new Error('ComfyUI 历史记录中未找到输出文件');
  }

  const q = new URLSearchParams({
    filename: targetFile.filename,
    subfolder: targetFile.subfolder || '',
    type: targetFile.type || 'output',
  });
  const { buffer, contentType } = await downloadToBuffer(`${root}/view?${q.toString()}`, {}, 60000);
  const fallbackExt = channel === 'video' ? '.mp4' : '.png';
  const extFromName = path.extname(targetFile.filename).toLowerCase();
  const ext = extFromName || guessExtFromContentType(contentType, sniffExtFromBuffer(buffer, fallbackExt));
  return saveMediaBuffer(workspaceDir, `comfy_${channel}_${nodeId}`, buffer, ext);
}

// ---------------------------------------------------------------------------
// Channel executors
// ---------------------------------------------------------------------------

async function executeImageChannel({ chCfg, comfyCfg, ctx, workspaceDir, node }) {
  const usedModel = chCfg.model || node?.data?.model || (chCfg.provider === 'gemini' ? 'imagen-3.0-generate-002' : 'gpt-image-1');

  if (chCfg.provider === 'comfyui') {
    const { width, height } = resolvePixelDimensions(ctx.aspectRatio);
    const workflow = buildComfyWorkflow({
      rawWorkflowJson: comfyCfg.defaultImageWorkflowJson,
      prompt: ctx.prompt,
      negativePrompt: ctx.negativePrompt,
      width,
      height,
      model: chCfg.model,
      kind: 'image',
    });
    const saved = await runComfyUiJob({
      baseUrl: chCfg.baseUrl || comfyCfg.baseUrl,
      workflow,
      channel: 'image',
      workspaceDir,
      nodeId: node?.id || 'img',
    });
    return { ...saved, model: usedModel || 'comfyui' };
  }

  if (chCfg.provider === 'openai_compat') {
    const root = getOpenAiRoot(chCfg.baseUrl);
    const url = /\/images\/generations$/i.test(trimTrailingSlashes(chCfg.baseUrl))
      ? trimTrailingSlashes(chCfg.baseUrl)
      : `${root}/images/generations`;
    const headers = { 'Content-Type': 'application/json' };
    if (chCfg.apiKey) headers.Authorization = `Bearer ${chCfg.apiKey}`;
    const size = resolveOpenAiImageSize(ctx.aspectRatio, usedModel);
    const body = {
      model: usedModel,
      prompt: ctx.prompt,
      n: 1,
      size,
    };
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) {
      throw new Error(`生图请求失败：${await parseErrorDetail(res)}`);
    }
    const json = await res.json();
    const b64 = extractFirstString(json, ['data.0.b64_json', 'b64_json', 'image_base64']);
    if (b64) {
      const buf = Buffer.from(b64.replace(/^data:[^;]+;base64,/, ''), 'base64');
      const ext = sniffExtFromBuffer(buf, '.png');
      return { ...saveMediaBuffer(workspaceDir, `img_${node?.id || 'node'}`, buf, ext), model: usedModel };
    }
    const imgUrl = extractFirstString(json, ['data.0.url', 'url', 'image_url', 'output_url']);
    if (imgUrl) {
      const { buffer, contentType } = await downloadToBuffer(imgUrl, {}, 90_000);
      const ext = guessExtFromContentType(contentType, sniffExtFromBuffer(buffer, '.png'));
      return { ...saveMediaBuffer(workspaceDir, `img_${node?.id || 'node'}`, buffer, ext), model: usedModel };
    }
    throw new Error('生图接口未返回 b64_json 或图片 URL');
  }

  if (chCfg.provider === 'gemini') {
    const root = trimTrailingSlashes(chCfg.baseUrl || 'https://generativelanguage.googleapis.com/v1beta');
    const isImagen = /imagen/i.test(usedModel);
    if (isImagen) {
      const url = `${root}/models/${encodeURIComponent(usedModel)}:predict?key=${encodeURIComponent(chCfg.apiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          instances: [{ prompt: ctx.prompt }],
          parameters: { sampleCount: 1, aspectRatio: ctx.aspectRatio },
        }),
        signal: AbortSignal.timeout(120_000),
      });
      if (!res.ok) throw new Error(`Gemini Imagen 请求失败：${await parseErrorDetail(res)}`);
      const json = await res.json();
      const b64 = extractFirstString(json, ['predictions.0.bytesBase64Encoded']);
      if (!b64) throw new Error('Gemini Imagen 未返回 bytesBase64Encoded');
      const buf = Buffer.from(b64, 'base64');
      const ext = sniffExtFromBuffer(buf, '.png');
      return { ...saveMediaBuffer(workspaceDir, `gemini_${node?.id || 'img'}`, buf, ext), model: usedModel };
    }

    const url = `${root}/models/${encodeURIComponent(usedModel)}:generateContent?key=${encodeURIComponent(chCfg.apiKey)}`;
    const contentParts = [];
    for (const refImg of Array.isArray(ctx.referenceImages) ? ctx.referenceImages : []) {
      if (refImg?.base64 && refImg?.mimeType) {
        contentParts.push({
          inlineData: {
            mimeType: refImg.mimeType,
            data: refImg.base64,
          },
        });
      }
    }
    contentParts.push({ text: ctx.prompt });
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: contentParts }],
        generationConfig: { responseModalities: ['IMAGE', 'TEXT'] },
      }),
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) throw new Error(`Gemini 生图请求失败：${await parseErrorDetail(res)}`);
    const json = await res.json();
    const parts = json?.candidates?.[0]?.content?.parts || [];
    const inline = parts.find((p) => p?.inlineData?.data || p?.inline_data?.data);
    const b64 = inline?.inlineData?.data || inline?.inline_data?.data;
    const mime = inline?.inlineData?.mimeType || inline?.inline_data?.mime_type || 'image/png';
    if (!b64) throw new Error('Gemini 响应中未包含图片 inlineData');
    const buf = Buffer.from(b64, 'base64');
    const ext = guessExtFromContentType(mime, sniffExtFromBuffer(buf, '.png'));
    return { ...saveMediaBuffer(workspaceDir, `gemini_${node?.id || 'img'}`, buf, ext), model: usedModel };
  }

  if (chCfg.provider === 'fal_ai') {
    const modelSlug = String(usedModel || 'fal-ai/flux/schnell').replace(/^\/+/, '');
    const base = trimTrailingSlashes(chCfg.baseUrl || 'https://fal.run');
    const url = base.includes(modelSlug) ? base : `${base}/${modelSlug}`;
    const body = {
      prompt: ctx.prompt,
      image_size:
        ctx.aspectRatio === '9:16'
          ? 'portrait_16_9'
          : ctx.aspectRatio === '1:1'
            ? 'square_hd'
            : ctx.aspectRatio === '3:4'
              ? 'portrait_4_3'
              : 'landscape_16_9',
      num_images: 1,
    };
    if (Array.isArray(ctx.referenceImages) && ctx.referenceImages.length > 0) {
      body.image_urls = ctx.referenceImages.map((r) => r.dataUrl);
      body.image_url = ctx.referenceImages[0].dataUrl;
    }
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Key ${chCfg.apiKey}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) throw new Error(`Fal.ai 生图失败：${await parseErrorDetail(res)}`);
    const json = await res.json();
    const imgUrl = extractFirstString(json, ['images.0.url', 'image.url', 'url', 'output.url']);
    if (!imgUrl) throw new Error('Fal.ai 生图响应中未找到图片 URL');
    const { buffer, contentType } = await downloadToBuffer(imgUrl, {}, 90_000);
    const ext = guessExtFromContentType(contentType, sniffExtFromBuffer(buffer, '.png'));
    return { ...saveMediaBuffer(workspaceDir, `fal_${node?.id || 'img'}`, buffer, ext), model: usedModel || modelSlug };
  }

  if (chCfg.provider === 'custom_http') {
    const url = trimTrailingSlashes(chCfg.baseUrl);
    const headers = { 'Content-Type': 'application/json' };
    if (chCfg.apiKey) headers.Authorization = `Bearer ${chCfg.apiKey}`;
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        channel: 'image',
        model: usedModel,
        prompt: ctx.prompt,
        negative_prompt: ctx.negativePrompt,
        aspect_ratio: ctx.aspectRatio,
        reference_image: ctx.referenceImageBase64,
        reference_images: (ctx.referenceImages || []).map((r) => r.dataUrl),
        asset_anchors: ctx.assetAnchors || '',
        node_id: node?.id,
      }),
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) throw new Error(`自定义生图端点失败：${await parseErrorDetail(res)}`);
    const ct = res.headers.get('content-type') || '';
    if (ct.toLowerCase().startsWith('image/')) {
      const buf = Buffer.from(await res.arrayBuffer());
      const ext = guessExtFromContentType(ct, sniffExtFromBuffer(buf, '.png'));
      return { ...saveMediaBuffer(workspaceDir, `custom_img_${node?.id || 'node'}`, buf, ext), model: usedModel || 'custom_http' };
    }
    const json = await res.json();
    const b64 = extractFirstString(json, ['b64_json', 'image_base64', 'data.0.b64_json', 'image', 'data.b64_json']);
    if (b64) {
      const buf = Buffer.from(b64.replace(/^data:[^;]+;base64,/, ''), 'base64');
      const ext = sniffExtFromBuffer(buf, '.png');
      return { ...saveMediaBuffer(workspaceDir, `custom_img_${node?.id || 'node'}`, buf, ext), model: usedModel || 'custom_http' };
    }
    const imgUrl = extractFirstString(json, ['url', 'image_url', 'output_url', 'data.0.url', 'data.url']);
    if (imgUrl) {
      const { buffer, contentType } = await downloadToBuffer(imgUrl, {}, 90_000);
      const ext = guessExtFromContentType(contentType, sniffExtFromBuffer(buffer, '.png'));
      return { ...saveMediaBuffer(workspaceDir, `custom_img_${node?.id || 'node'}`, buffer, ext), model: usedModel || 'custom_http' };
    }
    throw new Error('自定义生图端点返回 JSON 中未找到可解析的图片 URL 或 base64');
  }

  throw new Error(`不支持的图片 Provider：${chCfg.provider}`);
}

async function pollAndDownloadVideo({ submitUrl, headers, initialJson, workspaceDir, nodeId, usedModel }) {
  // Check immediate sync video output first
  const directB64 = extractFirstString(initialJson, ['video_base64', 'b64_json', 'data.0.b64_json', 'data.video_base64']);
  if (directB64) {
    const buf = Buffer.from(directB64.replace(/^data:[^;]+;base64,/, ''), 'base64');
    const ext = sniffExtFromBuffer(buf, '.mp4');
    return { ...saveMediaBuffer(workspaceDir, `vid_${nodeId}`, buf, ext), model: usedModel };
  }

  const directUrl = extractFirstString(initialJson, [
    'video_url',
    'url',
    'output_url',
    'data.0.url',
    'data.video_url',
    'data.url',
    'output.video_url',
    'result.video_url',
    'data.task_result.videos.0.url',
  ]);
  if (directUrl && /^https?:\/\//i.test(directUrl)) {
    const { buffer, contentType } = await downloadToBuffer(directUrl, {}, 120_000);
    const ext = guessExtFromContentType(contentType, sniffExtFromBuffer(buffer, '.mp4'));
    return { ...saveMediaBuffer(workspaceDir, `vid_${nodeId}`, buffer, ext), model: usedModel };
  }

  // Otherwise poll by task_id / id / name (Google Veo LRO) / status_url
  const taskId = extractFirstString(initialJson, ['task_id', 'id', 'data.task_id', 'data.id', 'job_id']);
  const veoOpName = typeof initialJson?.name === 'string' && initialJson.name.includes('/operations/') ? initialJson.name : '';
  const explicitPollUrl = extractFirstString(initialJson, ['status_url', 'poll_url', 'result_url', 'data.status_url']);
  if (!taskId && !veoOpName && !explicitPollUrl) {
    throw new Error('视频接口既未直接返回视频 URL/base64，也未返回可轮询的 task_id');
  }

  let pollUrl = explicitPollUrl;
  if (!pollUrl) {
    if (veoOpName) {
      const baseOrigin = submitUrl.split('/models/')[0] || 'https://generativelanguage.googleapis.com/v1beta';
      pollUrl = `${trimTrailingSlashes(baseOrigin)}/${veoOpName.replace(/^\/+/, '')}`;
    } else {
      pollUrl = `${trimTrailingSlashes(submitUrl)}/${encodeURIComponent(taskId)}`;
    }
  }
  const pollHeaders = {};
  if (headers.Authorization) pollHeaders.Authorization = headers.Authorization;
  if (headers['x-goog-api-key']) pollHeaders['x-goog-api-key'] = headers['x-goog-api-key'];

  const deadline = Date.now() + 240_000;
  while (Date.now() < deadline) {
    await sleep(2500);
    const pollRes = await fetch(pollUrl, {
      method: 'GET',
      headers: pollHeaders,
      signal: AbortSignal.timeout(15_000),
    });
    if (!pollRes.ok) {
      if (pollRes.status >= 400 && pollRes.status < 500 && pollRes.status !== 404) {
        throw new Error(`视频轮询失败：${await parseErrorDetail(pollRes)}`);
      }
      continue;
    }
    const ct = pollRes.headers.get('content-type') || '';
    if (ct.toLowerCase().startsWith('video/')) {
      const buf = Buffer.from(await pollRes.arrayBuffer());
      const ext = guessExtFromContentType(ct, sniffExtFromBuffer(buf, '.mp4'));
      return { ...saveMediaBuffer(workspaceDir, `vid_${nodeId}`, buf, ext), model: usedModel };
    }
    const pollJson = await pollRes.json();
    if (pollJson?.error && (pollJson?.done === true || typeof pollJson.error === 'object')) {
      const errMsg = pollJson.error?.message || JSON.stringify(pollJson.error).slice(0, 220);
      throw new Error(`视频生成任务失败：${errMsg}`);
    }

    const status = String(
      extractFirstString(pollJson, ['status', 'state', 'data.status', 'data.task_status', 'task_status']) || ''
    ).toLowerCase();

    if (['failed', 'error', 'cancelled', 'canceled', 'expired', 'rejected'].includes(status)) {
      const errMsg =
        extractFirstString(pollJson, ['error.message', 'error', 'message', 'data.task_status_msg', 'fail_reason']) ||
        status;
      throw new Error(`视频生成任务失败：${errMsg}`);
    }

    const readyUrl = extractFirstString(pollJson, [
      'content.video_url',
      'response.generateVideoResponse.generatedSamples.0.video.uri',
      'response.videos.0.gcsUri',
      'video_url',
      'url',
      'output_url',
      'data.0.url',
      'data.video_url',
      'data.url',
      'output.video_url',
      'output.url',
      'result.video_url',
      'result.url',
      'data.task_result.videos.0.url',
      'task_result.videos.0.url',
    ]);
    if (readyUrl && /^https?:\/\//i.test(readyUrl)) {
      const dlHeaders = {};
      if (headers['x-goog-api-key'] && readyUrl.includes('googleapis.com')) {
        dlHeaders['x-goog-api-key'] = headers['x-goog-api-key'];
      }
      const { buffer, contentType } = await downloadToBuffer(readyUrl, dlHeaders, 120_000);
      const ext = guessExtFromContentType(contentType, sniffExtFromBuffer(buffer, '.mp4'));
      return { ...saveMediaBuffer(workspaceDir, `vid_${nodeId}`, buffer, ext), model: usedModel };
    }

    const readyB64 = extractFirstString(pollJson, [
      'video_base64',
      'b64_json',
      'data.video_base64',
      'output.video_base64',
      'response.generateVideoResponse.generatedSamples.0.video.bytesBase64Encoded',
    ]);
    if (readyB64) {
      const buf = Buffer.from(readyB64.replace(/^data:[^;]+;base64,/, ''), 'base64');
      const ext = sniffExtFromBuffer(buf, '.mp4');
      return { ...saveMediaBuffer(workspaceDir, `vid_${nodeId}`, buf, ext), model: usedModel };
    }

    if (['succeeded', 'completed', 'done', 'finish', 'finished'].includes(status) || pollJson?.done === true) {
      throw new Error('视频任务已标记完成，但响应中未提供可下载的视频 URL 或 base64');
    }
  }

  throw new Error(`视频生成轮询超时（task_id: ${taskId || veoOpName || pollUrl}）`);
}

async function executeVideoChannel({ chCfg, comfyCfg, ctx, workspaceDir, node }) {
  const usedModel = chCfg.model || node?.data?.model || 'doubao-seedance-2-6-pro';

  if (chCfg.provider === 'comfyui') {
    const { width, height } = resolvePixelDimensions(ctx.aspectRatio);
    const workflow = buildComfyWorkflow({
      rawWorkflowJson: comfyCfg.defaultVideoWorkflowJson,
      prompt: ctx.prompt,
      negativePrompt: ctx.negativePrompt,
      width,
      height,
      model: chCfg.model,
      kind: 'video',
    });
    const saved = await runComfyUiJob({
      baseUrl: chCfg.baseUrl || comfyCfg.baseUrl,
      workflow,
      channel: 'video',
      workspaceDir,
      nodeId: node?.id || 'vid',
    });
    return { ...saved, model: usedModel || 'comfyui' };
  }

  const cleanBase = trimTrailingSlashes(chCfg.baseUrl);
  const isArkTarget =
    chCfg.provider === 'volc_ark' ||
    /ark\.[a-z0-9-]+\.(volces|bytepluses)\.com/i.test(cleanBase) ||
    /\/contents\/generations\/tasks/i.test(cleanBase);

  let submitUrl = cleanBase;
  if (isArkTarget) {
    submitUrl = /\/contents\/generations\/tasks$/i.test(cleanBase)
      ? cleanBase
      : `${cleanBase || 'https://ark.cn-beijing.volces.com/api/v3'}/contents/generations/tasks`;
  } else if (chCfg.provider === 'openai_compat') {
    const root = getOpenAiRoot(cleanBase || 'https://api.openai.com/v1');
    submitUrl = /\/videos(\/generations)?$/i.test(cleanBase) ? cleanBase : `${root}/videos/generations`;
  } else if (chCfg.provider === 'kling_compat') {
    submitUrl = /\/(videos|generations|text2video|image2video|omni-video)/i.test(cleanBase)
      ? cleanBase
      : `${cleanBase}/videos/${ctx.referenceImageBase64 ? 'image2video' : 'text2video'}`;
  } else if (chCfg.provider === 'veo') {
    submitUrl = /predictLongRunning/i.test(cleanBase)
      ? cleanBase
      : `${cleanBase || 'https://generativelanguage.googleapis.com/v1beta'}/models/${encodeURIComponent(usedModel || 'veo-3.1-generate-001')}:predictLongRunning`;
  } else if (chCfg.provider === 'runway_aleph' || /runwayml\.com/i.test(cleanBase)) {
    submitUrl = /\/video_to_video$/i.test(cleanBase)
      ? cleanBase
      : `${cleanBase || 'https://api.dev.runwayml.com/v1'}/video_to_video`;
  }

  const headers = { 'Content-Type': 'application/json' };
  if (chCfg.provider === 'runway_aleph' || /runwayml\.com/i.test(cleanBase)) {
    headers['X-Runway-Version'] = '2024-11-06';
  }
  if (chCfg.apiKey) {
    if (chCfg.provider === 'fal_ai' || cleanBase.includes('fal.run')) {
      headers.Authorization = `Key ${chCfg.apiKey}`;
    } else if (chCfg.provider === 'veo') {
      headers['x-goog-api-key'] = chCfg.apiKey;
    } else if (chCfg.provider === 'kling_compat' && chCfg.apiKey.includes(':')) {
      const [ak, sk] = chCfg.apiKey.split(':');
      headers.Authorization = `Bearer ${signKlingJwtToken(ak.trim(), sk.trim())}`;
    } else {
      headers.Authorization = `Bearer ${chCfg.apiKey}`;
    }
  }

  const payload = buildVideoGenerationPayload({
    chCfg: isArkTarget ? { ...chCfg, provider: 'volc_ark' } : chCfg,
    ctx,
    usedModel,
  });

  const res = await fetch(submitUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) {
    throw new Error(`视频生成请求失败：${await parseErrorDetail(res)}`);
  }

  const ct = res.headers.get('content-type') || '';
  if (ct.toLowerCase().startsWith('video/')) {
    const buf = Buffer.from(await res.arrayBuffer());
    const ext = guessExtFromContentType(ct, sniffExtFromBuffer(buf, '.mp4'));
    return { ...saveMediaBuffer(workspaceDir, `vid_${node?.id || 'node'}`, buf, ext), model: usedModel };
  }

  const json = await res.json();
  return pollAndDownloadVideo({
    submitUrl,
    headers,
    initialJson: json,
    workspaceDir,
    nodeId: node?.id || 'node',
    usedModel,
  });
}

function base64UrlEncode(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

/**
 * Sign an official Kling AI HS256 JWT token from `AccessKey:SecretKey`.
 */
export function signKlingJwtToken(accessKey, secretKey, nowSec = Math.floor(Date.now() / 1000)) {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64UrlEncode(
    JSON.stringify({
      iss: String(accessKey || ''),
      exp: nowSec + 1800,
      nbf: nowSec - 5,
    })
  );
  const sig = crypto
    .createHmac('sha256', String(secretKey || ''))
    .update(`${header}.${payload}`)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
  return `${header}.${payload}.${sig}`;
}

function parseDataUrlParts(dataUrl) {
  const s = String(dataUrl || '');
  const m = s.match(/^data:([^;]+);base64,(.+)$/);
  if (!m) return null;
  return { mimeType: m[1], bytesBase64Encoded: m[2] };
}

/**
 * Pure helper to build a 2026-ready video generation / V2V editing payload with native vendor protocol support:
 *   - `runway_aleph` (Runway Gen-4 Aleph Edit-First V2V: `videoUri` + `promptText` + `references`)
 *   - `kling_compat` V2V when `ctx.sourceVideoUrl` is set (Kling O1 / 4.5 Multi-Elements `video_list` + `image_list`)
 *   - `volc_ark` (Volcengine Ark / BytePlus ModelArk Seedance 2.x `content[]` multimodal array)
 *   - `veo` (Google Gemini/Vertex Veo 3.1 `instances[]` + `parameters`)
 *   - `kling_compat` / `fal_ai` / `openai_compat` (explicit First+Last Frame, native audio, multi-shot)
 */
export function buildVideoGenerationPayload({ chCfg = {}, ctx = {}, usedModel = '' } = {}) {
  const provider = String(chCfg.provider || '').toLowerCase();
  const baseUrl = String(chCfg.baseUrl || '').toLowerCase();
  const isArk =
    provider === 'volc_ark' ||
    /ark\.[a-z0-9-]+\.(volces|bytepluses)\.com/.test(baseUrl) ||
    baseUrl.includes('/contents/generations/tasks');

  // 0. Runway Gen-4 Aleph Edit-First Video-to-Video (Live-Action Plate VFX)
  if (provider === 'runway_aleph' || /runwayml\.com/i.test(baseUrl) || usedModel === 'gen4_aleph') {
    const ratioMap = {
      '16:9': '1280:720',
      '9:16': '720:1280',
      '1:1': '960:960',
      '2.39:1': '1584:672',
      '4:3': '1104:832',
      '3:4': '832:1104',
    };
    const refs = (Array.isArray(ctx.referenceImages) ? ctx.referenceImages : [])
      .map((r) => (typeof r === 'string' ? r : r?.dataUrl))
      .filter(Boolean)
      .slice(0, 3)
      .map((uri) => ({ type: 'image', uri }));
    return {
      model: usedModel || 'gen4_aleph',
      videoUri: ctx.sourceVideoUrl || ctx.referenceImageBase64 || '',
      promptText: String(ctx.prompt || '').slice(0, 1000),
      ratio: ratioMap[ctx.aspectRatio] || '1280:720',
      ...(refs.length > 0 ? { references: refs } : {}),
    };
  }

  // 0b. Kling O1 / 4.5 Edit-First Video-to-Video when sourceVideoUrl is supplied
  if (
    ctx.sourceVideoUrl &&
    (provider === 'kling_compat' || /kling-video-o1|kling-v4/i.test(usedModel))
  ) {
    const refs = (Array.isArray(ctx.referenceImages) ? ctx.referenceImages : [])
      .map((r) => (typeof r === 'string' ? r : r?.dataUrl))
      .filter(Boolean)
      .slice(0, 4);
    return {
      model_name: usedModel || 'kling-video-o1',
      prompt: ctx.prompt || '',
      video_list: [
        {
          video_url: ctx.sourceVideoUrl,
          refer_type: 'base',
          keep_original_sound: 'yes',
        },
      ],
      ...(refs.length > 0 ? { image_list: refs.map((url) => ({ image_url: url })) } : {}),
      duration: String(Math.max(3, Math.min(10, Number(ctx.durationSec || 5)))),
      aspect_ratio: ctx.aspectRatio || '16:9',
      mode: 'pro',
    };
  }

  // 1. Official Volcengine Ark / BytePlus ModelArk Seedance 2.0 / 2.5 / 2.6 protocol
  if (isArk) {
    const content = [{ type: 'text', text: ctx.prompt || '' }];
    const refs = (Array.isArray(ctx.referenceImages) ? ctx.referenceImages : [])
      .map((r) => (typeof r === 'string' ? r : r?.dataUrl))
      .filter(Boolean);

    // Ark rule: first_frame/last_frame and reference_image are mutually exclusive modes
    if (ctx.endFrameBase64 && (ctx.referenceImageBase64 || refs[0])) {
      content.push({
        type: 'image_url',
        image_url: { url: ctx.referenceImageBase64 || refs[0] },
        role: 'first_frame',
      });
      content.push({
        type: 'image_url',
        image_url: { url: ctx.endFrameBase64 },
        role: 'last_frame',
      });
    } else if (refs.length > 1) {
      for (const url of refs.slice(0, 12)) {
        content.push({ type: 'image_url', image_url: { url }, role: 'reference_image' });
      }
    } else if (ctx.referenceImageBase64 || refs[0]) {
      content.push({
        type: 'image_url',
        image_url: { url: ctx.referenceImageBase64 || refs[0] },
        role: 'first_frame',
      });
    }

    return {
      model: usedModel,
      content,
      ratio: ctx.aspectRatio || '16:9',
      duration: Math.max(4, Math.min(30, Number(ctx.durationSec || 5))),
      generate_audio: Boolean(ctx.generateAudio ?? true),
      watermark: false,
    };
  }

  // 2. Official Google Veo 3.1 predictLongRunning protocol
  if (provider === 'veo') {
    const instance = { prompt: ctx.prompt || '' };
    const firstParts = parseDataUrlParts(ctx.referenceImageBase64);
    if (firstParts) {
      instance.image = firstParts;
    }
    const lastParts = parseDataUrlParts(ctx.endFrameBase64);
    if (lastParts && instance.image) {
      instance.lastFrame = lastParts;
    }
    const parameters = {
      aspectRatio: ctx.aspectRatio === '9:16' ? '9:16' : '16:9',
      durationSeconds: Math.max(4, Math.min(8, Number(ctx.durationSec || 8))),
    };
    return {
      instances: [instance],
      parameters,
    };
  }

  // 3. Kling / Fal / OpenAI-compatible gateways
  const payload = {
    model: usedModel,
    prompt: ctx.prompt || '',
    duration: ctx.durationSec || 5,
    aspect_ratio: ctx.aspectRatio || '16:9',
  };
  if (ctx.referenceImageBase64) {
    payload.image = ctx.referenceImageBase64;
    payload.image_url = ctx.referenceImageBase64;
  }
  if (Array.isArray(ctx.referenceImages) && ctx.referenceImages.length > 0) {
    payload.reference_images = ctx.referenceImages.map((r) => (typeof r === 'string' ? r : r.dataUrl)).filter(Boolean);
  }
  // Explicit End-Frame (尾帧) — never hijacks referenceImages[1]
  if (ctx.endFrameBase64) {
    payload.image_tail = ctx.endFrameBase64;
    payload.last_frame_image = ctx.endFrameBase64;
    payload.end_frame = ctx.endFrameBase64;
  }
  // Native audio + video joint synthesis
  if (ctx.generateAudio) {
    payload.generate_audio = true;
    payload.with_audio = true;
    if (provider === 'kling_compat') payload.sound = 'on';
  }
  // Multi-shot sequential generation
  if (Number(ctx.multiShotCount || 1) > 1) {
    payload.multi_shot = true;
    payload.shot_count = Math.min(6, Number(ctx.multiShotCount));
  }
  return payload;
}

async function executeAudioChannel({ chCfg, ctx, workspaceDir, node }) {
  const usedModel = chCfg.model || node?.data?.model || (chCfg.provider === 'elevenlabs' ? 'eleven_multilingual_v2' : 'tts-1');
  const usedVoice = node?.data?.voiceId || node?.data?.voice || chCfg.voice || (chCfg.provider === 'elevenlabs' ? '21m00Tcm4TlvDq8ikWAM' : 'alloy');

  if (['minimax_tts', 'fish_audio', 'volc_tts', 'cosyvoice_local'].includes(chCfg.provider)) {
    const res = await synthesizeCharacterDialogue({
      text: ctx.prompt,
      voiceId: usedVoice,
      providerConfig: { ...chCfg, model: usedModel },
      workspaceDir,
      filePrefix: `aud_${node?.id || 'node'}`,
    });
    return {
      diskPath: res.diskPath,
      fileName: res.fileName,
      previewUrl: res.previewUrl,
      model: res.model,
    };
  }

  if (chCfg.provider === 'openai_compat') {
    const cleanBase = trimTrailingSlashes(chCfg.baseUrl || 'https://api.openai.com/v1');
    const url = /\/audio\/speech$/i.test(cleanBase) ? cleanBase : `${getOpenAiRoot(cleanBase)}/audio/speech`;
    const headers = { 'Content-Type': 'application/json' };
    if (chCfg.apiKey) headers.Authorization = `Bearer ${chCfg.apiKey}`;
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: usedModel,
        input: ctx.prompt,
        voice: usedVoice,
        response_format: 'mp3',
      }),
      signal: AbortSignal.timeout(90_000),
    });
    if (!res.ok) throw new Error(`音频生成请求失败：${await parseErrorDetail(res)}`);
    const ct = res.headers.get('content-type') || '';
    if (ct.toLowerCase().includes('application/json')) {
      const json = await res.json();
      const b64 = extractFirstString(json, ['audio_base64', 'b64_json', 'data.0.b64_json']);
      if (b64) {
        const buf = Buffer.from(b64.replace(/^data:[^;]+;base64,/, ''), 'base64');
        return { ...saveMediaBuffer(workspaceDir, `aud_${node?.id || 'node'}`, buf, sniffExtFromBuffer(buf, '.mp3')), model: usedModel };
      }
      const audUrl = extractFirstString(json, ['audio_url', 'url', 'data.0.url']);
      if (audUrl) {
        const { buffer, contentType } = await downloadToBuffer(audUrl, {}, 60_000);
        const ext = guessExtFromContentType(contentType, sniffExtFromBuffer(buffer, '.mp3'));
        return { ...saveMediaBuffer(workspaceDir, `aud_${node?.id || 'node'}`, buffer, ext), model: usedModel };
      }
      throw new Error('音频 JSON 响应中未找到音频 URL 或 base64');
    }
    const buf = Buffer.from(await res.arrayBuffer());
    const ext = guessExtFromContentType(ct, sniffExtFromBuffer(buf, '.mp3'));
    return { ...saveMediaBuffer(workspaceDir, `aud_${node?.id || 'node'}`, buf, ext), model: usedModel };
  }

  if (chCfg.provider === 'elevenlabs') {
    const root = trimTrailingSlashes(chCfg.baseUrl || 'https://api.elevenlabs.io/v1');
    const url = `${root}/text-to-speech/${encodeURIComponent(usedVoice)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'xi-api-key': chCfg.apiKey,
        'Content-Type': 'application/json',
        Accept: 'audio/mpeg',
      },
      body: JSON.stringify({
        text: ctx.prompt,
        model_id: usedModel,
      }),
      signal: AbortSignal.timeout(90_000),
    });
    if (!res.ok) throw new Error(`ElevenLabs 合成失败：${await parseErrorDetail(res)}`);
    const buf = Buffer.from(await res.arrayBuffer());
    const ct = res.headers.get('content-type') || '';
    const ext = guessExtFromContentType(ct, sniffExtFromBuffer(buf, '.mp3'));
    return { ...saveMediaBuffer(workspaceDir, `el_${node?.id || 'aud'}`, buf, ext), model: usedModel };
  }

  if (chCfg.provider === 'custom_http') {
    const url = trimTrailingSlashes(chCfg.baseUrl);
    const headers = { 'Content-Type': 'application/json' };
    if (chCfg.apiKey) headers.Authorization = `Bearer ${chCfg.apiKey}`;
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        channel: 'audio',
        model: usedModel,
        voice: usedVoice,
        prompt: ctx.prompt,
        text: ctx.prompt,
        node_id: node?.id,
      }),
      signal: AbortSignal.timeout(90_000),
    });
    if (!res.ok) throw new Error(`自定义音频端点失败：${await parseErrorDetail(res)}`);
    const ct = res.headers.get('content-type') || '';
    if (ct.toLowerCase().startsWith('audio/') || ct.toLowerCase().includes('octet-stream')) {
      const buf = Buffer.from(await res.arrayBuffer());
      const ext = guessExtFromContentType(ct, sniffExtFromBuffer(buf, '.mp3'));
      return { ...saveMediaBuffer(workspaceDir, `custom_aud_${node?.id || 'node'}`, buf, ext), model: usedModel || 'custom_http' };
    }
    const json = await res.json();
    const b64 = extractFirstString(json, ['audio_base64', 'b64_json', 'data.0.b64_json', 'audio']);
    if (b64) {
      const buf = Buffer.from(b64.replace(/^data:[^;]+;base64,/, ''), 'base64');
      return { ...saveMediaBuffer(workspaceDir, `custom_aud_${node?.id || 'node'}`, buf, sniffExtFromBuffer(buf, '.mp3')), model: usedModel || 'custom_http' };
    }
    const audUrl = extractFirstString(json, ['audio_url', 'url', 'output_url', 'data.0.url']);
    if (audUrl) {
      const { buffer, contentType } = await downloadToBuffer(audUrl, {}, 60_000);
      const ext = guessExtFromContentType(contentType, sniffExtFromBuffer(buffer, '.mp3'));
      return { ...saveMediaBuffer(workspaceDir, `custom_aud_${node?.id || 'node'}`, buffer, ext), model: usedModel || 'custom_http' };
    }
    throw new Error('自定义音频端点返回的 JSON 中未找到音频 URL 或 base64');
  }

  throw new Error(`不支持的音频 Provider：${chCfg.provider}`);
}

/**
 * Execute a real multimodal canvas node (`image` / `shot` / `asset` / `video` / `audio`).
 * Enforces:
 *   - Zero fake success (explicitly returns `needsProviderConfig: true` if unconfigured).
 *   - Node-level idempotency receipts at `<workspaceDir>/receipts/<safeKey>.json` (`.pending` -> `.done`).
 *
 * @param {{ node: any, episode?: any, project?: any, workspaceDir: string, workspacesBase: string, idempotencyKey?: string }} params
 */
function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildSandboxWavBuffer(durationSec = 2.5, sampleRate = 22050) {
  const numSamples = Math.max(sampleRate, Math.round(durationSec * sampleRate));
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);
  // Soft cinematic ambient chord (A3 + E4) with gentle fade-in/out so playback is pleasant & audible
  for (let i = 0; i < numSamples; i += 1) {
    const t = i / sampleRate;
    const env = Math.min(1, t * 4) * Math.min(1, (durationSec - t) * 4);
    const val = (Math.sin(2 * Math.PI * 220 * t) * 0.5 + Math.sin(2 * Math.PI * 330 * t) * 0.3) * env * 0.18;
    buf.writeInt16LE(Math.round(val * 32767), 44 + i * 2);
  }
  return buf;
}

function executeSandboxChannel({ channel, node, ctx, workspaceDir }) {
  const aspect = String(ctx.aspectRatio || '16:9');
  const dims =
    aspect === '9:16'
      ? { w: 540, h: 960 }
      : aspect === '1:1'
        ? { w: 720, h: 720 }
        : aspect === '3:4'
          ? { w: 600, h: 800 }
          : { w: 960, h: 540 };

  if (channel === 'audio') {
    const dur = Math.max(1.5, Math.min(8, Number(node?.data?.durationSec || 3)));
    const wav = buildSandboxWavBuffer(dur);
    return {
      ...saveMediaBuffer(workspaceDir, `sandbox_aud_${node?.id || 'node'}`, wav, '.wav'),
      model: 'OpenStudio Sandbox Audio ($0)',
    };
  }

  const title = String(node?.title || 'Sandbox Frame').slice(0, 32);
  const promptSnippet = String(ctx.prompt || '').replace(/\s+/g, ' ').trim().slice(0, 84);
  const refCount = Array.isArray(ctx.referenceImages) ? ctx.referenceImages.length : 0;
  const seedHue = Array.from(String(node?.id || title)).reduce((acc, ch) => acc + ch.charCodeAt(0), 0) % 360;
  const c1 = `hsl(${seedHue}, 48%, 16%)`;
  const c2 = `hsl(${(seedHue + 52) % 360}, 58%, 26%)`;
  const accent = `hsl(${(seedHue + 185) % 360}, 78%, 62%)`;

  if (channel === 'image') {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${dims.w}" height="${dims.h}" viewBox="0 0 ${dims.w} ${dims.h}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${c1}" />
      <stop offset="100%" stop-color="${c2}" />
    </linearGradient>
    <radialGradient id="glow" cx="70%" cy="30%" r="55%">
      <stop offset="0%" stop-color="${accent}" stop-opacity="0.35" />
      <stop offset="100%" stop-color="${accent}" stop-opacity="0" />
    </radialGradient>
  </defs>
  <rect width="100%" height="100%" fill="url(#bg)" />
  <rect width="100%" height="100%" fill="url(#glow)" />
  <rect x="24" y="24" width="${dims.w - 48}" height="${dims.h - 48}" rx="18" fill="none" stroke="rgba(255,255,255,0.16)" stroke-width="1.5" stroke-dasharray="6 6" />
  <rect x="38" y="38" width="164" height="28" rx="14" fill="rgba(0,0,0,0.45)" />
  <text x="52" y="57" fill="#e2e8f0" font-family="-apple-system,PingFang SC,sans-serif" font-size="12" font-weight="600">SANDBOX · ${escapeXml(aspect)} · REF ${refCount}</text>
  <circle cx="${Math.round(dims.w * 0.5)}" cy="${Math.round(dims.h * 0.44)}" r="${Math.round(Math.min(dims.w, dims.h) * 0.14)}" fill="rgba(255,255,255,0.08)" stroke="${accent}" stroke-width="2" />
  <text x="${Math.round(dims.w * 0.5)}" y="${Math.round(dims.h * 0.455)}" text-anchor="middle" fill="#ffffff" font-family="-apple-system,PingFang SC,sans-serif" font-size="22" font-weight="700">${escapeXml(title)}</text>
  <rect x="38" y="${dims.h - 92}" width="${dims.w - 76}" height="52" rx="10" fill="rgba(0,0,0,0.48)" />
  <text x="54" y="${dims.h - 61}" fill="#cbd5e1" font-family="-apple-system,PingFang SC,sans-serif" font-size="13">${escapeXml(promptSnippet || '沙盒演练关键帧 · 接入真实模型 Key 后一键替换为高清出图')}</text>
</svg>`;
    return {
      ...saveMediaBuffer(workspaceDir, `sandbox_img_${node?.id || 'node'}`, Buffer.from(svg, 'utf8'), '.svg'),
      model: 'OpenStudio Sandbox Image ($0)',
    };
  }

  // Video sandbox: produce a real playable H.264 MP4 via local FFmpeg so <video> & frame extraction work end-to-end!
  const dur = Math.max(2, Math.min(6, Number(node?.data?.durationSec || 3)));
  const mediaDir = path.join(workspaceDir, 'media');
  fs.mkdirSync(mediaDir, { recursive: true });
  const outName = `sandbox_vid_${String(node?.id || 'node').replace(/[^a-zA-Z0-9_-]/g, '_')}_${Date.now().toString(36)}.mp4`;
  const outPath = path.join(mediaDir, outName);

  // If an upstream raster image exists on disk, animate it with a smooth cinema zoom!
  const firstRaster = (Array.isArray(ctx.referenceImages) ? ctx.referenceImages : []).find(
    (r) => r?.diskPath && /\.(png|jpe?g|webp)$/i.test(r.diskPath) && fs.existsSync(r.diskPath)
  );
  try {
    if (firstRaster) {
      execFileSync(
        'ffmpeg',
        [
          '-y',
          '-loop',
          '1',
          '-i',
          firstRaster.diskPath,
          '-t',
          String(dur),
          '-vf',
          `scale=${dims.w}:${dims.h}:force_original_aspect_ratio=decrease,pad=${dims.w}:${dims.h}:(ow-iw)/2:(oh-ih)/2:color=#0b0f19,zoompan=z='min(zoom+0.0018,1.12)':d=${Math.round(dur * 24)}:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${dims.w}x${dims.h}:fps=24`,
          '-c:v',
          'libx264',
          '-pix_fmt',
          'yuv420p',
          '-movflags',
          '+faststart',
          outPath,
        ],
        { stdio: 'ignore', timeout: 20_000 }
      );
    } else {
      const hexColor = `0x${((seedHue * 7) % 80 + 18).toString(16).padStart(2, '0')}2640`;
      execFileSync(
        'ffmpeg',
        [
          '-y',
          '-f',
          'lavfi',
          '-i',
          `color=c=${hexColor}:s=${dims.w}x${dims.h}:r=24:d=${dur}`,
          '-vf',
          `geq=r='clip(r(X,Y)+24*sin(2*PI*(X/W+T*0.4)),0,255)':g='clip(g(X,Y)+18*cos(2*PI*(Y/H+T*0.3)),0,255)':b='clip(b(X,Y)+38*sin(2*PI*((X+Y)/(W+H)+T*0.5)),0,255)'`,
          '-c:v',
          'libx264',
          '-pix_fmt',
          'yuv420p',
          '-movflags',
          '+faststart',
          outPath,
        ],
        { stdio: 'ignore', timeout: 20_000 }
      );
    }
    if (fs.existsSync(outPath) && fs.statSync(outPath).size > 512) {
      return {
        fileName: outName,
        filePath: outPath,
        previewUrl: `/media/${outName}`,
        sizeBytes: fs.statSync(outPath).size,
        model: 'OpenStudio Sandbox Video ($0 · FFmpeg)',
      };
    }
  } catch {
    // Fallback to sandbox storyboard SVG frame if FFmpeg is unavailable
  }

  return executeSandboxChannel({ channel: 'image', node, ctx, workspaceDir });
}

export async function executeMediaNode({
  node,
  episode,
  project,
  assets = [],
  workspaceDir,
  workspacesBase,
  idempotencyKey,
  sandboxMode = false,
} = {}) {
  if (!node || !workspaceDir || !workspacesBase) {
    return {
      ok: false,
      needsProviderConfig: false,
      channel: null,
      error: '缺少必要参数（node / workspaceDir / workspacesBase）。',
    };
  }

  const channel = resolveChannelFromNode(node);
  if (!channel) {
    return {
      ok: false,
      needsProviderConfig: false,
      channel: null,
      error: `节点类型「${node.type}」不支持直接调用多模态生成模型。`,
    };
  }

  const fullCfg = loadMediaProviderConfig(workspacesBase);
  const chCfg = fullCfg[channel];
  const configured = isChannelConfigured(channel, chCfg, fullCfg.comfyui);
  const useSandbox = !configured && Boolean(sandboxMode || project?.sandboxMode);

  if (!configured && !useSandbox) {
    return {
      ok: false,
      needsProviderConfig: true,
      channel,
      error: UNCONFIGURED_PROVIDER_ERROR,
    };
  }

  // Node-level idempotency receipt lifecycle: .pending -> .done + <safeKey>.json
  const receiptsDir = path.join(workspaceDir, 'receipts');
  fs.mkdirSync(receiptsDir, { recursive: true });
  const safeKey = sanitizeReceiptKey(idempotencyKey, `${channel}_${node.id || 'node'}`);
  const receiptJsonPath = path.join(receiptsDir, `${safeKey}.json`);
  const pendingMarkerPath = path.join(receiptsDir, `${safeKey}.pending`);
  const doneMarkerPath = path.join(receiptsDir, `${safeKey}.done`);

  if (fs.existsSync(receiptJsonPath)) {
    try {
      const existing = JSON.parse(fs.readFileSync(receiptJsonPath, 'utf8'));
      if (existing?.status === 'done' && existing?.result?.ok) {
        const artifactStillExists = !existing.result.filePath || fs.existsSync(existing.result.filePath);
        if (artifactStillExists) {
          return {
            ...existing.result,
            idempotentHit: true,
            receiptPath: receiptJsonPath,
          };
        }
      }
      if (existing?.status === 'pending' && fs.existsSync(pendingMarkerPath)) {
        const ageMs = Date.now() - new Date(existing.startedAt || 0).getTime();
        if (Number.isFinite(ageMs) && ageMs >= 0 && ageMs < 5 * 60 * 1000) {
          return {
            ok: false,
            inProgress: true,
            channel,
            idempotencyKey: safeKey,
            receiptPath: receiptJsonPath,
            error: '该节点相同幂等键任务正在执行中，已拦截重复提交以防重复扣费。',
          };
        }
      }
    } catch {
      // corrupt receipt; continue with fresh execution
    }
  }

  const startedAt = Date.now();
  const pendingRecord = {
    idempotencyKey: safeKey,
    status: 'pending',
    nodeId: node.id || null,
    nodeType: node.type || null,
    channel,
    provider: chCfg.provider,
    startedAt: new Date(startedAt).toISOString(),
  };
  fs.writeFileSync(pendingMarkerPath, JSON.stringify(pendingRecord, null, 2), 'utf8');
  fs.writeFileSync(receiptJsonPath, JSON.stringify(pendingRecord, null, 2), 'utf8');

  try {
    const ctx = resolveNodePromptAndContext({
      node,
      episode,
      project,
      assets,
      workspaceDir,
      workspacesBase,
      channel,
    });
    let artifact;
    if (useSandbox) {
      artifact = executeSandboxChannel({ channel, node, ctx, workspaceDir });
    } else if (channel === 'image') {
      artifact = await executeImageChannel({ chCfg, comfyCfg: fullCfg.comfyui, ctx, workspaceDir, node });
    } else if (channel === 'video') {
      artifact = await executeVideoChannel({ chCfg, comfyCfg: fullCfg.comfyui, ctx, workspaceDir, node });
    } else {
      artifact = await executeAudioChannel({ chCfg, ctx, workspaceDir, node });
    }

    const latencyMs = Date.now() - startedAt;
    const completedAt = new Date().toISOString();
    const result = {
      ok: true,
      needsProviderConfig: false,
      sandbox: useSandbox,
      channel,
      provider: useSandbox ? 'sandbox' : chCfg.provider,
      model: artifact.model,
      mediaType: channel,
      fileName: artifact.fileName,
      filePath: artifact.filePath,
      previewUrl: artifact.previewUrl,
      fileUrl: artifact.previewUrl,
      sizeBytes: artifact.sizeBytes,
      latencyMs,
      referencesUsed: ctx.referencesUsed || null,
      idempotencyKey: safeKey,
      idempotentHit: false,
      receiptPath: receiptJsonPath,
      take: {
        id: `take_${Date.now().toString(36)}`,
        label: `${String(artifact.model || chCfg.provider).split('/').pop()} · real`,
        previewUrl: artifact.previewUrl,
        model: artifact.model || chCfg.provider,
        costUsd: 0,
        createdAt: completedAt,
      },
      error: null,
    };

    const doneRecord = {
      ...pendingRecord,
      status: 'done',
      completedAt,
      latencyMs,
      result,
    };
    fs.writeFileSync(receiptJsonPath, JSON.stringify(doneRecord, null, 2), 'utf8');
    try {
      if (fs.existsSync(pendingMarkerPath)) {
        fs.renameSync(pendingMarkerPath, doneMarkerPath);
      } else {
        fs.writeFileSync(doneMarkerPath, JSON.stringify(doneRecord, null, 2), 'utf8');
      }
    } catch {
      fs.writeFileSync(doneMarkerPath, JSON.stringify(doneRecord, null, 2), 'utf8');
    }

    return result;
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const errorMsg = err?.message || String(err);
    const failedRecord = {
      ...pendingRecord,
      status: 'failed',
      failedAt: new Date().toISOString(),
      latencyMs,
      error: errorMsg,
    };
    try {
      fs.writeFileSync(receiptJsonPath, JSON.stringify(failedRecord, null, 2), 'utf8');
      if (fs.existsSync(pendingMarkerPath)) fs.rmSync(pendingMarkerPath, { force: true });
    } catch {
      // ignore cleanup errors
    }
    return {
      ok: false,
      needsProviderConfig: false,
      channel,
      provider: chCfg.provider,
      latencyMs,
      idempotencyKey: safeKey,
      receiptPath: receiptJsonPath,
      error: errorMsg,
    };
  }
}

// ---------------------------------------------------------------------------
// Custom Plugin Real HTTP Runner (30s timeout)
// ---------------------------------------------------------------------------

function buildPluginHeaders(plugin) {
  const headers = {};
  if (plugin?.headers && typeof plugin.headers === 'object') {
    for (const [k, v] of Object.entries(plugin.headers)) {
      if (k && v !== undefined && v !== null) headers[k] = String(v);
    }
  }
  const auth = String(plugin?.authHeader || '').trim();
  if (auth) {
    const colonIdx = auth.indexOf(':');
    if (colonIdx > 0 && !/^bearer\s/i.test(auth)) {
      const k = auth.slice(0, colonIdx).trim();
      const v = auth.slice(colonIdx + 1).trim();
      if (k && v) headers[k] = v;
    } else {
      headers.Authorization = /\s/.test(auth) ? auth : `Bearer ${auth}`;
    }
  }
  return headers;
}

/**
 * Invoke a user-configured custom OpenAPI / HTTP plugin with a real HTTP request (30s timeout).
 * Automatically persists returned binary image/video/audio or JSON-embedded media into `<workspaceDir>/media/`.
 *
 * @param {{ plugin: { id?: string, name?: string, endpoint: string, method?: string, authHeader?: string, headers?: Record<string, string> }, payload?: any, workspaceDir: string }} params
 */
export async function invokeCustomPlugin({ plugin, payload = {}, workspaceDir } = {}) {
  const endpoint = trimTrailingSlashes(plugin?.endpoint);
  if (!endpoint || !/^https?:\/\//i.test(endpoint)) {
    return {
      ok: false,
      status: 0,
      latencyMs: 0,
      contentType: '',
      mediaType: 'text',
      fileName: null,
      filePath: null,
      previewUrl: null,
      data: null,
      error: '插件 endpoint 无效，请填写完整的 http:// 或 https:// 地址。',
    };
  }

  const method = String(plugin?.method || 'POST').toUpperCase();
  const headers = buildPluginHeaders(plugin);
  const fetchOpts = {
    method,
    headers,
    signal: AbortSignal.timeout(30_000),
  };

  if (!['GET', 'HEAD'].includes(method)) {
    if (!headers['Content-Type'] && !headers['content-type']) {
      headers['Content-Type'] = 'application/json';
    }
    fetchOpts.body = typeof payload === 'string' ? payload : JSON.stringify(payload ?? {});
  }

  const startedAt = Date.now();
  try {
    const res = await fetch(endpoint, fetchOpts);
    const latencyMs = Date.now() - startedAt;
    const contentType = res.headers.get('content-type') || '';
    const ctLower = contentType.toLowerCase();

    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        latencyMs,
        contentType,
        mediaType: 'text',
        fileName: null,
        filePath: null,
        previewUrl: null,
        data: null,
        error: await parseErrorDetail(res),
      };
    }

    const pluginPrefix = `plugin_${plugin?.id || 'custom'}`;

    // Direct binary image / video / audio response
    if (ctLower.startsWith('image/') || ctLower.startsWith('video/') || ctLower.startsWith('audio/')) {
      const mediaType = ctLower.startsWith('image/') ? 'image' : ctLower.startsWith('video/') ? 'video' : 'audio';
      const fallbackExt = mediaType === 'image' ? '.png' : mediaType === 'video' ? '.mp4' : '.mp3';
      const buf = Buffer.from(await res.arrayBuffer());
      const ext = guessExtFromContentType(ctLower, sniffExtFromBuffer(buf, fallbackExt));
      const saved = workspaceDir ? saveMediaBuffer(workspaceDir, pluginPrefix, buf, ext) : null;
      return {
        ok: true,
        status: res.status,
        latencyMs,
        contentType,
        mediaType,
        fileName: saved?.fileName || null,
        filePath: saved?.filePath || null,
        previewUrl: saved?.previewUrl || null,
        sizeBytes: saved?.sizeBytes || buf.length,
        data: null,
        error: null,
      };
    }

    // JSON response (also inspects embedded media URL / base64)
    if (ctLower.includes('application/json')) {
      const json = await res.json();
      let saved = null;
      let mediaType = 'json';

      if (workspaceDir) {
        const b64Video = extractFirstString(json, ['video_base64', 'data.video_base64']);
        const b64Audio = extractFirstString(json, ['audio_base64', 'data.audio_base64']);
        const b64Image = extractFirstString(json, ['image_base64', 'b64_json', 'data.0.b64_json']);
        const mediaUrl = extractFirstString(json, [
          'video_url',
          'image_url',
          'audio_url',
          'output_url',
          'url',
          'data.0.url',
          'data.url',
        ]);

        if (b64Video) {
          const buf = Buffer.from(b64Video.replace(/^data:[^;]+;base64,/, ''), 'base64');
          saved = saveMediaBuffer(workspaceDir, pluginPrefix, buf, sniffExtFromBuffer(buf, '.mp4'));
          mediaType = 'video';
        } else if (b64Audio) {
          const buf = Buffer.from(b64Audio.replace(/^data:[^;]+;base64,/, ''), 'base64');
          saved = saveMediaBuffer(workspaceDir, pluginPrefix, buf, sniffExtFromBuffer(buf, '.mp3'));
          mediaType = 'audio';
        } else if (b64Image) {
          const buf = Buffer.from(b64Image.replace(/^data:[^;]+;base64,/, ''), 'base64');
          saved = saveMediaBuffer(workspaceDir, pluginPrefix, buf, sniffExtFromBuffer(buf, '.png'));
          mediaType = 'image';
        } else if (mediaUrl && /^https?:\/\//i.test(mediaUrl)) {
          try {
            const dl = await downloadToBuffer(mediaUrl, {}, 25_000);
            const dlCt = dl.contentType.toLowerCase();
            if (dlCt.startsWith('video/') || /\.(mp4|mov|webm)(\?|$)/i.test(mediaUrl)) {
              saved = saveMediaBuffer(workspaceDir, pluginPrefix, dl.buffer, guessExtFromContentType(dlCt, '.mp4'));
              mediaType = 'video';
            } else if (dlCt.startsWith('audio/') || /\.(mp3|wav|ogg|m4a)(\?|$)/i.test(mediaUrl)) {
              saved = saveMediaBuffer(workspaceDir, pluginPrefix, dl.buffer, guessExtFromContentType(dlCt, '.mp3'));
              mediaType = 'audio';
            } else if (dlCt.startsWith('image/') || /\.(png|jpg|jpeg|webp)(\?|$)/i.test(mediaUrl)) {
              saved = saveMediaBuffer(workspaceDir, pluginPrefix, dl.buffer, guessExtFromContentType(dlCt, '.png'));
              mediaType = 'image';
            }
          } catch {
            // Keep JSON response even if embedded remote URL download fails
          }
        }

        if (!saved) {
          saved = saveMediaBuffer(
            workspaceDir,
            pluginPrefix,
            Buffer.from(JSON.stringify(json, null, 2), 'utf8'),
            '.json'
          );
        }
      }

      return {
        ok: true,
        status: res.status,
        latencyMs,
        contentType,
        mediaType,
        fileName: saved?.fileName || null,
        filePath: saved?.filePath || null,
        previewUrl: mediaType === 'json' ? null : saved?.previewUrl || null,
        sizeBytes: saved?.sizeBytes || 0,
        data: json,
        error: null,
      };
    }

    // Plain text or other response
    const text = await res.text();
    const saved = workspaceDir
      ? saveMediaBuffer(workspaceDir, pluginPrefix, Buffer.from(text, 'utf8'), '.txt')
      : null;
    return {
      ok: true,
      status: res.status,
      latencyMs,
      contentType,
      mediaType: 'text',
      fileName: saved?.fileName || null,
      filePath: saved?.filePath || null,
      previewUrl: null,
      sizeBytes: saved?.sizeBytes || Buffer.byteLength(text, 'utf8'),
      data: text,
      error: null,
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const isTimeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    return {
      ok: false,
      status: 0,
      latencyMs,
      contentType: '',
      mediaType: 'text',
      fileName: null,
      filePath: null,
      previewUrl: null,
      data: null,
      error: isTimeout ? '插件请求超时（30 秒）。' : `插件请求失败：${err?.message || String(err)}`,
    };
  }
}
