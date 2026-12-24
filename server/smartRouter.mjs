/**
 * OpenStudio — 2026 Smart Shot Router & Model Capability Matrix (`server/smartRouter.mjs`)
 *
 * Pure Node 22 ESM module with zero third-party dependencies.
 * Provides:
 *   1. Up-to-date 2026 model presets (draft vs pro tiers) for Volcengine Ark, Google, Kling, OpenAI, Fal, Voice/LipSync, and Local ComfyUI.
 *   2. Per-model capability lookup (maxReferenceImages up to 12, native audio, first/last frame, multi-shot).
 *   3. Shot-level smart routing (`resolveSmartModelRoute`) that matches dialogue, high-motion, or multi-ref shots to the optimal model.
 */

export const MODEL_CAPABILITIES_2026 = Object.freeze({
  'doubao-seedream-4-0': {
    id: 'doubao-seedream-4-0',
    label: 'Seedream 4.0 (方舟旗舰生图)',
    vendor: 'volc_ark',
    kind: 'image',
    tier: 'pro',
    maxReferenceImages: 8,
    supportsNativeAudio: false,
    supportsFirstLastFrame: false,
    costPerUnitUsd: 0.035,
  },
  'doubao-seedream-3-0-t2i-250415': {
    id: 'doubao-seedream-3-0-t2i-250415',
    label: 'Seedream 3.0 (方舟极速生图)',
    vendor: 'volc_ark',
    kind: 'image',
    tier: 'draft',
    maxReferenceImages: 4,
    supportsNativeAudio: false,
    supportsFirstLastFrame: false,
    costPerUnitUsd: 0.015,
  },
  'doubao-seedance-2-6-pro': {
    id: 'doubao-seedance-2-6-pro',
    label: 'Seedance 2.6 Pro (4K · 12参考 · 原生音画)',
    vendor: 'volc_ark',
    kind: 'video',
    tier: 'pro',
    maxReferenceImages: 12,
    supportsNativeAudio: true,
    supportsFirstLastFrame: true,
    supportsExtend: true,
    costPerSecUsd: 0.28,
  },
  'doubao-seedance-2-0-pro': {
    id: 'doubao-seedance-2-0-pro',
    label: 'Seedance 2.0 Pro (1080p · 12参考 · 原生音画)',
    vendor: 'volc_ark',
    kind: 'video',
    tier: 'pro',
    maxReferenceImages: 12,
    supportsNativeAudio: true,
    supportsFirstLastFrame: true,
    supportsExtend: true,
    costPerSecUsd: 0.22,
  },
  'doubao-seedance-2-0-fast': {
    id: 'doubao-seedance-2-0-fast',
    label: 'Seedance 2.0 Flash (低成本草稿档)',
    vendor: 'volc_ark',
    kind: 'video',
    tier: 'draft',
    maxReferenceImages: 6,
    supportsNativeAudio: true,
    supportsFirstLastFrame: true,
    costPerSecUsd: 0.08,
  },
  'gemini-2.5-flash-image': {
    id: 'gemini-2.5-flash-image',
    label: 'Gemini Nano Banana (原生多图锁脸)',
    vendor: 'google_gemini',
    kind: 'image',
    tier: 'pro',
    maxReferenceImages: 6,
    supportsNativeAudio: false,
    supportsFirstLastFrame: false,
    costPerUnitUsd: 0.039,
  },
  'veo-3.1-generate-preview': {
    id: 'veo-3.1-generate-preview',
    label: 'Google Veo 3.1 (写实对白 · 原生音画口型)',
    vendor: 'google_gemini',
    kind: 'video',
    tier: 'pro',
    maxReferenceImages: 4,
    supportsNativeAudio: true,
    supportsFirstLastFrame: true,
    supportsLipSyncDialogue: true,
    costPerSecUsd: 0.35,
  },
  'kling-v3-pro': {
    id: 'kling-v3-pro',
    label: 'Kling 3.0 Pro (4K/48fps · 6连镜 · 原生音频)',
    vendor: 'kling_ai',
    kind: 'video',
    tier: 'pro',
    maxReferenceImages: 6,
    supportsNativeAudio: true,
    supportsFirstLastFrame: true,
    supportsMultiShot: true,
    costPerSecUsd: 0.24,
  },
  'kling-v3-turbo': {
    id: 'kling-v3-turbo',
    label: 'Kling 3.0 Turbo (高性价比快速档)',
    vendor: 'kling_ai',
    kind: 'video',
    tier: 'draft',
    maxReferenceImages: 4,
    supportsNativeAudio: true,
    supportsFirstLastFrame: true,
    costPerSecUsd: 0.11,
  },
  'kling-lipsync-v2': {
    id: 'kling-lipsync-v2',
    label: 'Kling Lipsync v2 (影视级对口型)',
    vendor: 'kling_ai',
    kind: 'lipsync',
    tier: 'pro',
    maxReferenceImages: 2,
    supportsNativeAudio: true,
    costPerSecUsd: 0.12,
  },
  'fal-ai/sync-lipsync/v3': {
    id: 'fal-ai/sync-lipsync/v3',
    label: 'Sync Lipsync 3 (4K 任意语种对口型)',
    vendor: 'fal_ai',
    kind: 'lipsync',
    tier: 'pro',
    maxReferenceImages: 2,
    supportsNativeAudio: true,
    costPerSecUsd: 0.15,
  },
  'fal-ai/wan-2.5/image-to-video': {
    id: 'fal-ai/wan-2.5/image-to-video',
    label: 'Wan 2.5 (首尾帧插值 · 高性价比)',
    vendor: 'fal_ai',
    kind: 'video',
    tier: 'draft',
    maxReferenceImages: 4,
    supportsNativeAudio: true,
    supportsFirstLastFrame: true,
    costPerSecUsd: 0.09,
  },
  'comfyui-ltx-2.3': {
    id: 'comfyui-ltx-2.3',
    label: 'ComfyUI LTX-2.3 ($0 本地音画同出)',
    vendor: 'local_comfyui',
    kind: 'video',
    tier: 'local',
    maxReferenceImages: 4,
    supportsNativeAudio: true,
    supportsFirstLastFrame: true,
    costPerSecUsd: 0,
  },
  'comfyui-wan-2.5': {
    id: 'comfyui-wan-2.5',
    label: 'ComfyUI Wan 2.5 ($0 本地首尾帧)',
    vendor: 'local_comfyui',
    kind: 'video',
    tier: 'local',
    maxReferenceImages: 4,
    supportsNativeAudio: false,
    supportsFirstLastFrame: true,
    costPerSecUsd: 0,
  },
  'comfyui-flux': {
    id: 'comfyui-flux',
    label: 'ComfyUI Flux ($0 本地生图)',
    vendor: 'local_comfyui',
    kind: 'image',
    tier: 'local',
    maxReferenceImages: 4,
    supportsNativeAudio: false,
    costPerUnitUsd: 0,
  },
});

/**
 * Determine maximum reference images supported by a given model identifier.
 */
export function getMaxReferenceImagesForModel(modelId = '') {
  const id = String(modelId || '').trim().toLowerCase();
  if (!id) return 6;
  if (MODEL_CAPABILITIES_2026[modelId]?.maxReferenceImages) {
    return MODEL_CAPABILITIES_2026[modelId].maxReferenceImages;
  }
  if (id.includes('seedance-2') || id.includes('seedance_2')) return 12;
  if (id.includes('seedream-4') || id.includes('seedream_4')) return 8;
  if (id.includes('kling-v3') || id.includes('kling_v3') || id.includes('kling-3')) return 6;
  if (id.includes('gemini')) return 6;
  return 4;
}

const HIGH_ACTION_RE =
  /打斗|追逐|奔跑|爆炸|打戏|挥剑|飙车|高速|穿越|fpv|whip|tracking|orbit|环绕|子弹时间|action|fight|chase|run/i;
const DIALOGUE_CLOSEUP_RE = /特写|近景|口播|对白|独白|close[- ]?up|ecu|mcu|talking|dialogue|speech/i;

/**
 * Recommend the optimal 2026 video/image model for a shot based on content, cast complexity, and budget mode.
 *
 * @param {object} shot
 * @param {{ budgetMode?: 'draft'|'balanced'|'cinema', preferLocal?: boolean, availableProviders?: string[] }} options
 */
export function resolveSmartModelRoute(shot = {}, options = {}) {
  const budgetMode = options.budgetMode || 'balanced';
  const preferLocal = Boolean(options.preferLocal);
  const durationSec = Math.max(2, Number(shot.durationSec || 5));

  const dialogue = String(shot.dialogue || '').trim();
  const framing = String(shot.framing || '').trim();
  const cameraMove = String(shot.cameraMove || '').trim();
  const promptText = `${shot.title || ''} ${shot.visualPrompt || ''} ${shot.videoPrompt || ''} ${cameraMove} ${framing}`;
  const castCount = Array.isArray(shot.castIds) ? shot.castIds.length : 0;
  const hasEndFrame = Boolean(shot.endFrameUrl);
  const needsLipSync = Boolean(shot.lipSync) || (Boolean(dialogue) && DIALOGUE_CLOSEUP_RE.test(framing + ' ' + promptText));
  const isHighAction = HIGH_ACTION_RE.test(promptText);

  if (preferLocal) {
    const cap = MODEL_CAPABILITIES_2026['comfyui-ltx-2.3'];
    return {
      recommendedModel: cap.id,
      recommendedLabel: cap.label,
      tier: 'local',
      reason: '已开启本地零成本模式：推荐 ComfyUI LTX-2.3 本地音画同出',
      maxReferenceImages: cap.maxReferenceImages,
      supportsNativeAudio: true,
      supportsFirstLastFrame: true,
      needsLipSync,
      estimatedCostUsd: 0,
    };
  }

  if (budgetMode === 'draft') {
    const cap = isHighAction
      ? MODEL_CAPABILITIES_2026['kling-v3-turbo']
      : MODEL_CAPABILITIES_2026['doubao-seedance-2-0-fast'];
    return {
      recommendedModel: cap.id,
      recommendedLabel: cap.label,
      tier: 'draft',
      reason: isHighAction
        ? '草稿省钱档 + 动态镜头：推荐 Kling 3.0 Turbo（约 $0.11/s）快速验证运动节奏'
        : '草稿省钱档：推荐 Seedance 2.0 Flash（约 $0.08/s）低成本批量预演',
      maxReferenceImages: cap.maxReferenceImages,
      supportsNativeAudio: Boolean(cap.supportsNativeAudio),
      supportsFirstLastFrame: Boolean(cap.supportsFirstLastFrame),
      needsLipSync,
      estimatedCostUsd: Number(((cap.costPerSecUsd || 0.1) * durationSec).toFixed(3)),
    };
  }

  // Dialogue / Lip-Sync closeup -> Veo 3.1 (best realism & native dialogue lip-sync)
  if (needsLipSync) {
    const cap = MODEL_CAPABILITIES_2026['veo-3.1-generate-preview'];
    return {
      recommendedModel: cap.id,
      recommendedLabel: cap.label,
      tier: 'pro',
      reason: '对白特写 / 口型镜头：推荐 Veo 3.1 原生音画口型（或配音后走 Kling/Sync Lip-Sync）',
      maxReferenceImages: cap.maxReferenceImages,
      supportsNativeAudio: true,
      supportsFirstLastFrame: true,
      needsLipSync: true,
      recommendedLipSyncModel: 'kling-lipsync-v2',
      estimatedCostUsd: Number(((cap.costPerSecUsd || 0.35) * durationSec).toFixed(3)),
    };
  }

  // High-action / complex camera trajectory -> Kling 3.0 Pro
  if (isHighAction) {
    const cap = MODEL_CAPABILITIES_2026['kling-v3-pro'];
    return {
      recommendedModel: cap.id,
      recommendedLabel: cap.label,
      tier: 'pro',
      reason: '大动态 / 强运镜镜头：推荐 Kling 3.0 Pro（48fps 物理运动稳、支持 6 连镜）',
      maxReferenceImages: cap.maxReferenceImages,
      supportsNativeAudio: true,
      supportsFirstLastFrame: true,
      needsLipSync: false,
      estimatedCostUsd: Number(((cap.costPerSecUsd || 0.24) * durationSec).toFixed(3)),
    };
  }

  // Multi-character / product consistency / cinema flagship -> Seedance 2.6 Pro or 2.0 Pro
  const cap =
    budgetMode === 'cinema'
      ? MODEL_CAPABILITIES_2026['doubao-seedance-2-6-pro']
      : MODEL_CAPABILITIES_2026['doubao-seedance-2-0-pro'];
  const reasonParts = [];
  if (castCount >= 2) reasonParts.push(`含 ${castCount} 个角色资产锚点`);
  if (hasEndFrame) reasonParts.push('含显式首尾帧约束');
  const prefix = reasonParts.length > 0 ? reasonParts.join(' + ') : '常规叙事/角色一致性镜头';
  return {
    recommendedModel: cap.id,
    recommendedLabel: cap.label,
    tier: 'pro',
    reason: `${prefix}：推荐 ${cap.label}（最高 12 路多图参考 + 原生音画同步）`,
    maxReferenceImages: cap.maxReferenceImages,
    supportsNativeAudio: true,
    supportsFirstLastFrame: true,
    needsLipSync: false,
    estimatedCostUsd: Number(((cap.costPerSecUsd || 0.22) * durationSec).toFixed(3)),
  };
}
