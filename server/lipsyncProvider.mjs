/**
 * OpenStudio — Multi-Provider TTS, Real Lip-Sync Execution & Local Onboarding Probe (`server/lipsyncProvider.mjs`)
 *
 * Pure Node 22 ESM module with zero third-party dependencies.
 * Provides:
 *   1. Character-bound TTS synthesis across MiniMax (海螺), ElevenLabs, Fish Audio, Volcengine TTS, CosyVoice local, and OpenAI-compatible gateways.
 *   2. Real Lip-Sync video execution (Kling Lipsync, Fal Sync Lipsync 3, or custom HTTP lip-sync endpoints).
 *   3. Local environment readiness probe (`probeLocalOnboardingEnv`) for zero-cost onboarding (FFmpeg, ComfyUI, Ollama).
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { getFfmpegBin, getFfprobeBin } from './ffmpegBinary.mjs';

const execFileAsync = promisify(execFile);

function safeToken(raw, fallback = 'media') {
  const s = String(raw || '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return s || fallback;
}

function ensureMediaDir(workspaceDir) {
  const dir = path.join(workspaceDir, 'media');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 60000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: ctrl.signal });
    const ct = res.headers.get('content-type') || '';
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}: ${errText.slice(0, 280) || res.statusText}`);
    }
    return { res, ct };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Resolve the character's bound voiceId / voiceProvider from workspace assets by speaker name or castIds.
 */
export function resolveCharacterVoiceBinding(shot = {}, assets = []) {
  const list = Array.isArray(assets) ? assets.filter(Boolean) : [];
  const speaker = String(shot.speaker || '').trim().toLowerCase();
  const castIds = Array.isArray(shot.castIds) ? shot.castIds : [];

  let matched = null;
  if (speaker) {
    matched = list.find(
      (a) =>
        a.kind === 'character' &&
        (String(a.name || '').trim().toLowerCase() === speaker ||
          String(a.name || '').trim().toLowerCase().includes(speaker))
    );
  }
  if (!matched && castIds.length > 0) {
    matched = list.find((a) => castIds.includes(a.id) && (a.voiceId || a.voiceProfile));
  }
  if (!matched) {
    return { assetId: null, assetName: shot.speaker || '', voiceId: '', voiceProvider: '', voiceProfile: '' };
  }
  return {
    assetId: matched.id,
    assetName: matched.name,
    voiceId: String(matched.voiceId || '').trim(),
    voiceProvider: String(matched.voiceProvider || '').trim(),
    voiceProfile: String(matched.voiceProfile || '').trim(),
  };
}

/**
 * Synthesize character dialogue audio using the configured TTS provider.
 * Supports: openai_compat, elevenlabs, minimax_tts, fish_audio, cosyvoice_local, volc_tts.
 */
export async function synthesizeCharacterDialogue({
  text,
  voiceId = '',
  providerConfig = {},
  workspaceDir,
  filePrefix = 'dialogue',
}) {
  const cleanText = String(text || '').trim();
  if (!cleanText) throw new Error('台词文本为空，无法生成配音');
  if (!workspaceDir) throw new Error('缺少 workspaceDir');

  const provider = String(providerConfig.provider || 'openai_compat').trim().toLowerCase();
  const baseUrl = String(providerConfig.baseUrl || '').trim().replace(/\/+$/, '');
  const apiKey = String(providerConfig.apiKey || '').trim();
  const model = String(providerConfig.model || 'tts-1').trim();
  const resolvedVoice = String(voiceId || providerConfig.voice || 'alloy').trim();

  if (!baseUrl && provider !== 'elevenlabs' && provider !== 'fish_audio') {
    throw new Error(`配音通道 (${provider}) 尚未配置 Base URL`);
  }

  let url = '';
  const headers = { 'Content-Type': 'application/json' };
  let body = {};

  if (provider === 'elevenlabs') {
    const root = baseUrl || 'https://api.elevenlabs.io/v1';
    const vid = resolvedVoice || '21m00Tcm4TlvDq8ikWAM';
    url = `${root}/text-to-speech/${encodeURIComponent(vid)}`;
    headers['xi-api-key'] = apiKey;
    headers.Accept = 'audio/mpeg';
    body = {
      text: cleanText,
      model_id: model || 'eleven_multilingual_v2',
      voice_settings: { stability: 0.5, similarity_boost: 0.78 },
    };
  } else if (provider === 'minimax_tts') {
    const root = baseUrl || 'https://api.minimax.chat/v1';
    url = `${root}/t2a_v2`;
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    body = {
      model: model || 'speech-02-hd',
      text: cleanText,
      voice_setting: { voice_id: resolvedVoice || 'male-qn-qingse', speed: 1.0, vol: 1.0, pitch: 0 },
      audio_setting: { sample_rate: 32000, bitrate: 128000, format: 'mp3' },
    };
  } else if (provider === 'fish_audio') {
    const root = baseUrl || 'https://api.fish.audio/v1';
    url = `${root}/tts`;
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    body = {
      text: cleanText,
      reference_id: resolvedVoice || undefined,
      format: 'mp3',
    };
  } else if (provider === 'cosyvoice_local') {
    const root = baseUrl || 'http://127.0.0.1:9880';
    url = `${root}/tts`;
    body = { text: cleanText, speaker: resolvedVoice || '中文女', format: 'wav' };
  } else {
    // openai_compat / volc_tts compatible endpoint
    url = /\/audio\/speech$/i.test(baseUrl) ? baseUrl : `${baseUrl}/audio/speech`;
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    body = {
      model: model || 'tts-1',
      input: cleanText,
      voice: resolvedVoice || 'alloy',
      response_format: 'mp3',
    };
  }

  const { res, ct } = await fetchJsonWithTimeout(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });

  const mediaDir = ensureMediaDir(workspaceDir);
  const stamp = Date.now().toString(36);
  let audioBuf = null;
  let ext = '.mp3';

  if (ct.toLowerCase().startsWith('audio/') || ct.toLowerCase().includes('octet-stream')) {
    audioBuf = Buffer.from(await res.arrayBuffer());
    if (ct.includes('wav')) ext = '.wav';
  } else {
    const json = await res.json();
    const hexAudio = json?.data?.audio;
    const b64 = json?.audio_base64 || json?.b64_json || json?.data?.audio_base64;
    const audioUrl = json?.audio_url || json?.url || json?.data?.audio_url;
    if (typeof hexAudio === 'string' && /^[0-9a-fA-F]+$/.test(hexAudio) && hexAudio.length > 64) {
      audioBuf = Buffer.from(hexAudio, 'hex');
    } else if (typeof b64 === 'string' && b64.length > 32) {
      audioBuf = Buffer.from(b64.replace(/^data:audio\/[^;]+;base64,/, ''), 'base64');
    } else if (typeof audioUrl === 'string' && /^https?:\/\//i.test(audioUrl)) {
      const dl = await fetch(audioUrl);
      if (!dl.ok) throw new Error(`下载配音音频失败 HTTP ${dl.status}`);
      audioBuf = Buffer.from(await dl.arrayBuffer());
    } else {
      throw new Error(`配音接口返回格式无法解析：${JSON.stringify(json).slice(0, 220)}`);
    }
  }

  const fileName = `${safeToken(filePrefix, 'tts')}_${stamp}${ext}`;
  const diskPath = path.join(mediaDir, fileName);
  fs.writeFileSync(diskPath, audioBuf);

  const estimatedSec = Math.max(1.5, Number((cleanText.length / 4).toFixed(1)));
  return {
    ok: true,
    provider,
    model,
    voiceId: resolvedVoice,
    fileName,
    diskPath,
    previewUrl: `/media/${fileName}`,
    durationSec: estimatedSec,
    costUsd: Number(((cleanText.length / 1000) * 0.015).toFixed(4)),
  };
}

function readLocalMediaAsDataUrl(localPathOrUrl, workspaceDir) {
  const raw = String(localPathOrUrl || '').trim();
  if (!raw) return '';
  if (raw.startsWith('data:') || /^https?:\/\//i.test(raw)) return raw;
  const cleaned = raw.split('?')[0].split('#')[0];
  const base = path.basename(cleaned);
  const candidate = path.join(workspaceDir, 'media', base);
  if (!fs.existsSync(candidate)) return '';
  const ext = path.extname(candidate).toLowerCase();
  const mimeMap = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.mp4': 'video/mp4',
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
  };
  const mime = mimeMap[ext] || 'application/octet-stream';
  const buf = fs.readFileSync(candidate);
  return `data:${mime};base64,${buf.toString('base64')}`;
}

/**
 * Execute a real Lip-Sync request against Kling Lipsync, Fal Sync Lipsync 3, or a custom HTTP lip-sync gateway.
 */
export async function executeLipSyncTask({
  sourceVisualUrl,
  audioUrl,
  providerConfig = {},
  workspaceDir,
  filePrefix = 'lipsync',
  durationSec = 5,
}) {
  if (!sourceVisualUrl) throw new Error('缺少画面源（静帧图片或视频 URL）');
  if (!audioUrl) throw new Error('缺少驱动音频（请先生成或绑定配音）');
  if (!workspaceDir) throw new Error('缺少 workspaceDir');

  const provider = String(providerConfig.provider || 'kling_lipsync').trim().toLowerCase();
  const baseUrl = String(providerConfig.baseUrl || '').trim().replace(/\/+$/, '');
  const apiKey = String(providerConfig.apiKey || '').trim();
  const model = String(providerConfig.model || 'kling-lipsync-v2').trim();

  if (!baseUrl) {
    throw new Error('尚未配置 Lip-Sync 通道地址（请在“快速接入”配置可灵 / Fal.ai 或自定义对口型通道）');
  }

  const visualData = readLocalMediaAsDataUrl(sourceVisualUrl, workspaceDir);
  const audioData = readLocalMediaAsDataUrl(audioUrl, workspaceDir);
  if (!visualData) throw new Error(`找不到源画面文件：${sourceVisualUrl}`);
  if (!audioData) throw new Error(`找不到驱动音频文件：${audioUrl}`);

  const isVideoSource = /\.mp4(\?|$)/i.test(sourceVisualUrl) || visualData.startsWith('data:video/');
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) {
    headers.Authorization = provider === 'fal_sync_lipsync' ? `Key ${apiKey}` : `Bearer ${apiKey}`;
  }

  let submitUrl = baseUrl;
  let payload = {};
  if (provider === 'fal_sync_lipsync') {
    submitUrl = baseUrl.includes('sync-lipsync') ? baseUrl : `${baseUrl}/fal-ai/sync-lipsync/v3`;
    payload = isVideoSource
      ? { video_url: visualData, audio_url: audioData }
      : { image_url: visualData, audio_url: audioData };
  } else {
    // kling_lipsync or custom_http
    submitUrl = /\/lip-?sync/i.test(baseUrl) ? baseUrl : `${baseUrl}/videos/lip-sync`;
    payload = {
      model,
      input: isVideoSource
        ? { video_url: visualData, audio_url: audioData }
        : { image_url: visualData, audio_url: audioData },
    };
  }

  const { res, ct } = await fetchJsonWithTimeout(submitUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  }, 120000);

  const mediaDir = ensureMediaDir(workspaceDir);
  const stamp = Date.now().toString(36);
  let videoBuf = null;

  if (ct.toLowerCase().startsWith('video/')) {
    videoBuf = Buffer.from(await res.arrayBuffer());
  } else {
    const json = await res.json();
    let resultUrl =
      json?.video?.url ||
      json?.video_url ||
      json?.output?.video_url ||
      json?.data?.task_result?.videos?.[0]?.url ||
      json?.data?.video_url ||
      '';

    // Handle async task polling if task_id / status_url is returned
    const pollUrl = json?.status_url || (json?.data?.task_id ? `${submitUrl}/${json.data.task_id}` : '');
    if (!resultUrl && pollUrl) {
      for (let attempt = 0; attempt < 30; attempt += 1) {
        await new Promise((r) => setTimeout(r, 3000));
        const pollRes = await fetch(pollUrl, { headers });
        if (!pollRes.ok) continue;
        const pj = await pollRes.json().catch(() => ({}));
        resultUrl =
          pj?.video?.url ||
          pj?.video_url ||
          pj?.data?.task_result?.videos?.[0]?.url ||
          pj?.output?.video_url ||
          '';
        if (resultUrl) break;
        const st = String(pj?.status || pj?.data?.task_status || '').toLowerCase();
        if (st === 'failed' || st === 'error') {
          throw new Error(`Lip-Sync 任务失败：${pj?.message || pj?.error || st}`);
        }
      }
    }

    if (!resultUrl) {
      throw new Error(`Lip-Sync 未返回视频结果：${JSON.stringify(json).slice(0, 240)}`);
    }
    const dl = await fetch(resultUrl);
    if (!dl.ok) throw new Error(`下载 Lip-Sync 视频失败 HTTP ${dl.status}`);
    videoBuf = Buffer.from(await dl.arrayBuffer());
  }

  const fileName = `${safeToken(filePrefix, 'lipsync')}_${stamp}.mp4`;
  const diskPath = path.join(mediaDir, fileName);
  fs.writeFileSync(diskPath, videoBuf);

  return {
    ok: true,
    provider,
    model,
    fileName,
    diskPath,
    previewUrl: `/media/${fileName}`,
    durationSec: Number(durationSec || 5),
    costUsd: Number((Math.max(1, Number(durationSec || 5)) * 0.12).toFixed(4)),
  };
}

async function probeBinary(cmd, args = ['-version']) {
  try {
    const { stdout } = await execFileAsync(cmd, args, { timeout: 2000 });
    const firstLine = String(stdout || '').split('\n')[0]?.trim() || 'installed';
    return { available: true, detail: firstLine.slice(0, 96) };
  } catch {
    return { available: false, detail: '未检测到' };
  }
}

async function probeHttpService(url, label) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 1500);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    return { available: res.ok, url, detail: res.ok ? `${label} 在线 (HTTP ${res.status})` : `HTTP ${res.status}` };
  } catch {
    return { available: false, url, detail: `${label} 未运行` };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Probe local zero-cost creative workstation dependencies (FFmpeg, ComfyUI, Ollama).
 */
export async function probeLocalOnboardingEnv({
  comfyuiUrl = 'http://127.0.0.1:8188',
  ollamaUrl = 'http://127.0.0.1:11434',
} = {}) {
  const cleanComfy = String(comfyuiUrl || 'http://127.0.0.1:8188').replace(/\/+$/, '');
  const cleanOllama = String(ollamaUrl || 'http://127.0.0.1:11434').replace(/\/+$/, '');

  const [ffmpeg, ffprobe, comfyui, ollama] = await Promise.all([
    probeBinary(getFfmpegBin(), ['-version']),
    probeBinary(getFfprobeBin(), ['-version']),
    probeHttpService(`${cleanComfy}/system_stats`, 'ComfyUI'),
    probeHttpService(`${cleanOllama}/api/tags`, 'Ollama'),
  ]);

  return {
    checkedAt: new Date().toISOString(),
    ffmpeg,
    ffprobe,
    comfyui,
    ollama,
    zeroCostReady: comfyui.available && ollama.available,
  };
}
