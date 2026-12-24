/**
 * Auteur — Universal Multi-Channel × Multi-Model × Multi-Category Registry (Connect Any Model)
 * Zero third-party npm dependencies; pure Node 22 ESM.
 *
 * Persists at `<workspacesBase>/_custom_models.json` with structure:
 *   {
 *     channels: ChannelRecord[],
 *     models: CustomModelRecord[],
 *     defaults: { image: string, video: string, audio: string, llm: string, [category: string]: string }
 *   }
 * (Automatically migrates legacy flat array `_custom_models.json` on load.)
 *
 * Capabilities:
 *   - Multi-Channel management (`channels[]`): share baseUrl / apiKey / auth headers across 10+ models per channel.
 *   - Multi-Model management (`models[]`): unlimited models; inherit from `channelId` or override per-model fields.
 *   - Free Multi-Category ownership (`categories: string[]`): e.g. `['image', 'video', 'audio']`, `lipsync`, `upscale`, `3d`, or custom tags.
 *   - Per-category defaults (`defaults`) + `/api/models` merging (`getMergedModels`).
 *   - Live 12s connectivity probing (`testChannel`, `testCustomModel`) + real execution (`executeRegisteredCustomModel`).
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { writeJsonAtomic } from './storage/atomicFs.mjs';
import {
  decryptConfigSecrets,
  encryptSecretsBatch,
  migrateConfigSecrets,
} from './storage/secretVault.mjs';
import { resolveNodeAssetReferences } from './assetReferenceResolver.mjs';

const REGISTRY_SECRET_KEY_PATHS = ['channels[].apiKey', 'models[].apiKey'];

const VALID_KINDS = new Set(['image', 'video', 'audio', 'llm']);
const VALID_PROTOCOLS = new Set(['openai_compat', 'custom_http', 'comfyui', 'async_poll']);
const NUMERIC_TEMPLATE_VARS = new Set(['durationSec', 'duration', 'width', 'height', 'seed']);

const DEFAULT_MODES_BY_KIND = Object.freeze({
  image: ['text-to-image', 'multi_ref_i2i'],
  video: ['image-to-video', 'text-to-video'],
  audio: ['voiceover', 'sfx', 'bgm'],
  llm: ['chat', 'reasoning'],
});

const DEFAULT_UNIT_BY_KIND = Object.freeze({
  image: 'img',
  video: 's',
  audio: 'clip',
  llm: '1k tok',
});

const DEFAULT_CATEGORIES_DEFAULTS = Object.freeze({
  image: '',
  video: '',
  audio: '',
  llm: '',
});

const REGISTRY_FILE_NAME = '_custom_models.json';

function getRegistryPath(workspacesBase) {
  return path.join(workspacesBase, REGISTRY_FILE_NAME);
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

function trimTrailingSlashes(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

function isLoopbackUrl(url) {
  const s = String(url || '').toLowerCase();
  return s.includes('127.0.0.1') || s.includes('localhost') || s.includes('[::1]');
}

function normalizeString(val, fallback = '') {
  if (val === undefined || val === null) return fallback;
  return String(val).trim();
}

function slugifyId(prefix, name) {
  const base = String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28);
  return `${prefix}_${base || 'item'}_${crypto.randomBytes(3).toString('hex')}`;
}

function sanitizeId(rawId, prefix, fallbackName) {
  const cleaned = String(rawId || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 64);
  return cleaned || slugifyId(prefix, fallbackName);
}

function normalizeModes(rawModes, kind) {
  if (Array.isArray(rawModes)) {
    const cleaned = rawModes.map((m) => String(m || '').trim()).filter(Boolean);
    if (cleaned.length > 0) return cleaned;
  } else if (typeof rawModes === 'string' && rawModes.trim()) {
    const cleaned = rawModes
      .split(/[,，\s]+/)
      .map((m) => m.trim())
      .filter(Boolean);
    if (cleaned.length > 0) return cleaned;
  }
  return [...(DEFAULT_MODES_BY_KIND[kind] || DEFAULT_MODES_BY_KIND.image)];
}

function normalizeCategories(rawCategories, fallbackKind = 'image') {
  let list = [];
  if (Array.isArray(rawCategories)) {
    list = rawCategories;
  } else if (typeof rawCategories === 'string' && rawCategories.trim()) {
    list = rawCategories.split(/[,，]+/);
  }
  const seen = new Set();
  const cleaned = [];
  for (const item of list) {
    const val = String(item || '').trim();
    if (!val) continue;
    const key = val.toLowerCase();
    const canonical =
      key === 'image' || key === 'video' || key === 'audio' || key === 'llm' || key === 'lipsync' || key === 'upscale' || key === '3d'
        ? key
        : val;
    if (!seen.has(canonical.toLowerCase())) {
      seen.add(canonical.toLowerCase());
      cleaned.push(canonical);
    }
  }
  if (cleaned.length === 0) {
    cleaned.push(VALID_KINDS.has(fallbackKind) ? fallbackKind : 'image');
  }
  return cleaned;
}

function derivePrimaryKind(categories, explicitKind) {
  if (VALID_KINDS.has(explicitKind)) return explicitKind;
  for (const cat of categories) {
    const lower = String(cat).toLowerCase();
    if (VALID_KINDS.has(lower)) return lower;
    if (lower === 'lipsync' || lower === 'upscale') return 'video';
    if (lower === '3d') return 'image';
  }
  return 'image';
}

function normalizeChannel(raw = {}, existing = null) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const protocol = VALID_PROTOCOLS.has(src.protocol)
    ? src.protocol
    : existing?.protocol || 'openai_compat';
  const name = normalizeString(src.name, existing?.name || '');
  const id = src.id
    ? sanitizeId(src.id, 'ch', name)
    : existing?.id || slugifyId('ch', name);

  const authHeaderName =
    src.authHeaderName !== undefined
      ? normalizeString(src.authHeaderName, '') || 'Authorization'
      : existing?.authHeaderName || 'Authorization';

  let authPrefix;
  if (src.authPrefix !== undefined && src.authPrefix !== null) {
    authPrefix = String(src.authPrefix);
  } else if (existing && existing.authPrefix !== undefined) {
    authPrefix = String(existing.authPrefix);
  } else {
    authPrefix = authHeaderName.toLowerCase() === 'authorization' ? 'Bearer ' : '';
  }

  let apiKey = existing?.apiKey || '';
  if (src.clearApiKey === true) {
    apiKey = '';
  } else if (
    src.apiKey !== undefined &&
    src.apiKey !== null &&
    String(src.apiKey).trim() !== '' &&
    !isMaskedPlaceholder(src.apiKey)
  ) {
    apiKey = String(src.apiKey).trim();
  }

  const enabled =
    src.enabled !== undefined
      ? Boolean(src.enabled)
      : existing?.enabled !== undefined
        ? Boolean(existing.enabled)
        : true;

  const now = new Date().toISOString();
  return {
    id,
    name,
    protocol,
    baseUrl: normalizeString(src.baseUrl, existing?.baseUrl || ''),
    authHeaderName,
    authPrefix,
    apiKey,
    enabled,
    note: normalizeString(src.note, existing?.note || ''),
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
}

function normalizeCustomModel(raw = {}, existing = null, channelMap = null) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const channelId =
    src.channelId !== undefined
      ? normalizeString(src.channelId, '')
      : existing?.channelId || '';
  const boundChannel = channelId && channelMap ? channelMap.get(channelId) || null : null;

  const fallbackKind = VALID_KINDS.has(src.kind)
    ? src.kind
    : VALID_KINDS.has(existing?.kind)
      ? existing.kind
      : 'image';
  const categories = normalizeCategories(
    src.categories !== undefined ? src.categories : existing?.categories,
    fallbackKind
  );
  const kind = derivePrimaryKind(categories, src.kind || (src.categories !== undefined ? null : existing?.kind));

  const protocol = VALID_PROTOCOLS.has(src.protocol)
    ? src.protocol
    : existing?.protocol || boundChannel?.protocol || 'custom_http';

  const name = normalizeString(src.name, existing?.name || '');
  const id = src.id
    ? sanitizeId(src.id, 'custom', name)
    : existing?.id || slugifyId('custom', name);

  const authHeaderName =
    src.authHeaderName !== undefined
      ? normalizeString(src.authHeaderName, '')
      : existing?.authHeaderName !== undefined
        ? existing.authHeaderName
        : boundChannel
          ? ''
          : 'Authorization';

  let authPrefix;
  if (src.authPrefix !== undefined && src.authPrefix !== null) {
    authPrefix = String(src.authPrefix);
  } else if (existing && existing.authPrefix !== undefined) {
    authPrefix = String(existing.authPrefix);
  } else if (boundChannel) {
    authPrefix = '';
  } else {
    authPrefix = (authHeaderName || 'Authorization').toLowerCase() === 'authorization' ? 'Bearer ' : '';
  }

  let apiKey = existing?.apiKey || '';
  if (src.clearApiKey === true) {
    apiKey = '';
  } else if (
    src.apiKey !== undefined &&
    src.apiKey !== null &&
    String(src.apiKey).trim() !== '' &&
    !isMaskedPlaceholder(src.apiKey)
  ) {
    apiKey = String(src.apiKey).trim();
  }

  const rawCost =
    src.costPerUnit !== undefined ? Number(src.costPerUnit) : Number(existing?.costPerUnit ?? 0);
  const costPerUnit = Number.isFinite(rawCost) && rawCost >= 0 ? Number(rawCost.toFixed(6)) : 0;

  let requestTemplateJson = existing?.requestTemplateJson || '';
  if (src.requestTemplateJson !== undefined && src.requestTemplateJson !== null) {
    requestTemplateJson =
      typeof src.requestTemplateJson === 'string'
        ? src.requestTemplateJson
        : JSON.stringify(src.requestTemplateJson, null, 2);
  }

  const enabled =
    src.enabled !== undefined
      ? Boolean(src.enabled)
      : existing?.enabled !== undefined
        ? Boolean(existing.enabled)
        : true;

  const now = new Date().toISOString();
  return {
    id,
    name,
    channelId,
    kind,
    categories,
    protocol,
    endpointUrl: normalizeString(src.endpointUrl, existing?.endpointUrl || ''),
    pollUrlTemplate: normalizeString(src.pollUrlTemplate, existing?.pollUrlTemplate || ''),
    authHeaderName,
    authPrefix,
    apiKey,
    modelId: normalizeString(src.modelId, existing?.modelId || ''),
    requestTemplateJson,
    resultUrlPath: normalizeString(src.resultUrlPath, existing?.resultUrlPath || ''),
    taskIdPath: normalizeString(src.taskIdPath, existing?.taskIdPath || ''),
    costPerUnit,
    unit: normalizeString(src.unit, existing?.unit || DEFAULT_UNIT_BY_KIND[kind] || 'unit'),
    modes: normalizeModes(src.modes !== undefined ? src.modes : existing?.modes, kind),
    note: normalizeString(src.note, existing?.note || ''),
    enabled,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
}

function normalizeDefaults(rawDefaults = {}) {
  const out = { ...DEFAULT_CATEGORIES_DEFAULTS };
  if (rawDefaults && typeof rawDefaults === 'object') {
    for (const [k, v] of Object.entries(rawDefaults)) {
      const key = String(k || '').trim();
      if (!key) continue;
      out[key] = normalizeString(v, '');
    }
  }
  return out;
}

/**
 * Persist full dual-layer registry `{ channels, models, defaults }` to `<workspacesBase>/_custom_models.json`
 * with `channels[].apiKey` and `models[].apiKey` batch-encrypted via OS secret vault and written atomically.
 */
export function saveModelRegistry(workspacesBase, registry = {}) {
  if (!workspacesBase) {
    throw new Error('缺少 workspacesBase 参数');
  }
  fs.mkdirSync(workspacesBase, { recursive: true });
  const rawChannels = Array.isArray(registry?.channels) ? registry.channels : [];
  const rawModels = Array.isArray(registry?.models) ? registry.models : [];
  const defaults = normalizeDefaults(registry?.defaults);

  const channelKeys = rawChannels.map((ch) => normalizeString(ch?.apiKey, ''));
  const modelKeys = rawModels.map((m) => normalizeString(m?.apiKey, ''));
  const encryptedAll = encryptSecretsBatch([...channelKeys, ...modelKeys]);

  const persistedPayload = {
    channels: rawChannels.map((ch, idx) => ({
      ...ch,
      apiKey: encryptedAll[idx] || '',
    })),
    models: rawModels.map((m, idx) => ({
      ...m,
      apiKey: encryptedAll[rawChannels.length + idx] || '',
    })),
    defaults,
  };

  writeJsonAtomic(getRegistryPath(workspacesBase), persistedPayload);
  return {
    channels: rawChannels,
    models: rawModels,
    defaults,
  };
}

function writeRegistry(workspacesBase, registry) {
  return saveModelRegistry(workspacesBase, registry);
}

function resolveEffectiveModelConfig(model, channelMap) {
  const boundChannel =
    model?.channelId && channelMap ? channelMap.get(model.channelId) || null : null;

  const protocol = VALID_PROTOCOLS.has(model?.protocol)
    ? model.protocol
    : boundChannel?.protocol || 'custom_http';

  const rawEndpoint = normalizeString(model?.endpointUrl, '');
  const channelBase = normalizeString(boundChannel?.baseUrl, '');
  let endpointUrl = rawEndpoint;
  if (!endpointUrl && channelBase) {
    endpointUrl = channelBase;
  } else if (endpointUrl && !/^https?:\/\//i.test(endpointUrl) && channelBase) {
    endpointUrl = `${trimTrailingSlashes(channelBase)}/${endpointUrl.replace(/^\/+/, '')}`;
  }

  const ownKey = normalizeString(model?.apiKey, '');
  const inheritedKey = normalizeString(boundChannel?.apiKey, '');
  const apiKey = ownKey || inheritedKey;
  const keyInherited = !ownKey && Boolean(inheritedKey);

  const authHeaderName =
    normalizeString(model?.authHeaderName, '') ||
    normalizeString(boundChannel?.authHeaderName, '') ||
    'Authorization';

  let authPrefix;
  if (ownKey && model?.authPrefix !== undefined && model?.authPrefix !== null) {
    authPrefix = String(model.authPrefix);
  } else if (!keyInherited && model?.authPrefix !== undefined && model?.authPrefix !== null && model.authPrefix !== '') {
    authPrefix = String(model.authPrefix);
  } else if (boundChannel && boundChannel.authPrefix !== undefined) {
    authPrefix = String(boundChannel.authPrefix);
  } else if (model?.authPrefix !== undefined && model?.authPrefix !== null) {
    authPrefix = String(model.authPrefix);
  } else {
    authPrefix = authHeaderName.toLowerCase() === 'authorization' ? 'Bearer ' : '';
  }

  return {
    ...model,
    protocol,
    endpointUrl,
    apiKey,
    keyInherited,
    authHeaderName,
    authPrefix,
    channelName: boundChannel?.name || '',
    channelEnabled: boundChannel ? boundChannel.enabled !== false : true,
  };
}

function getDefaultCategoriesForModel(model, defaults) {
  const matched = [];
  if (!defaults || typeof defaults !== 'object' || !model) return matched;
  for (const [cat, target] of Object.entries(defaults)) {
    if (!target) continue;
    if (target === model.id || target === model.name) {
      matched.push(cat);
    }
  }
  return matched;
}

// ---------------------------------------------------------------------------
// Public Registry Load / Sanitize / CRUD APIs
// ---------------------------------------------------------------------------

/**
 * Load full dual-layer registry `{ channels, models, defaults }` from `<workspacesBase>/_custom_models.json`.
 * Seamlessly migrates legacy flat-array `_custom_models.json` files and legacy plaintext API keys in-place.
 */
export function loadModelRegistry(workspacesBase) {
  const empty = {
    channels: [],
    models: [],
    defaults: { ...DEFAULT_CATEGORIES_DEFAULTS },
  };
  if (!workspacesBase) return empty;
  const fp = getRegistryPath(workspacesBase);
  if (!fs.existsSync(fp)) return empty;

  try {
    const parsed = JSON.parse(fs.readFileSync(fp, 'utf8'));
    if (Array.isArray(parsed)) {
      try {
        migrateConfigSecrets(parsed, ['*.apiKey'], fp);
      } catch {
        // best-effort legacy array secret migration
      }
      const decryptedArr = decryptConfigSecrets(parsed, ['*.apiKey']);
      const models = (Array.isArray(decryptedArr) ? decryptedArr : [])
        .filter((item) => item && typeof item === 'object' && item.name)
        .map((item) => normalizeCustomModel(item, item, null));
      return {
        channels: [],
        models,
        defaults: { ...DEFAULT_CATEGORIES_DEFAULTS },
      };
    }

    if (parsed && typeof parsed === 'object') {
      try {
        migrateConfigSecrets(parsed, REGISTRY_SECRET_KEY_PATHS, fp);
      } catch {
        // best-effort in-place secret migration
      }
      const decrypted = decryptConfigSecrets(parsed, REGISTRY_SECRET_KEY_PATHS);

      const rawChannels = Array.isArray(decrypted?.channels) ? decrypted.channels : [];
      const channels = rawChannels
        .filter((ch) => ch && typeof ch === 'object' && ch.name)
        .map((ch) => normalizeChannel(ch, ch));
      const channelMap = new Map(channels.map((ch) => [ch.id, ch]));

      const rawModels = Array.isArray(decrypted?.models) ? decrypted.models : [];
      const models = rawModels
        .filter((m) => m && typeof m === 'object' && m.name)
        .map((m) => normalizeCustomModel(m, m, channelMap));

      return {
        channels,
        models,
        defaults: normalizeDefaults(decrypted?.defaults),
      };
    }

    return empty;
  } catch {
    return empty;
  }
}

/**
 * Backward-compatible loader returning only `models[]`.
 */
export function loadCustomModels(workspacesBase) {
  return loadModelRegistry(workspacesBase).models;
}

/**
 * Sanitize a single channel record (strips raw `apiKey`, exposes `hasApiKey` + `apiKeyMasked`).
 */
export function sanitizeChannel(channel, modelCount = undefined) {
  if (!channel || typeof channel !== 'object') return null;
  const { apiKey, ...rest } = channel;
  const out = {
    ...rest,
    hasApiKey: Boolean(apiKey),
    apiKeyMasked: maskApiKey(apiKey),
  };
  if (modelCount !== undefined) {
    out.modelCount = modelCount;
  }
  return out;
}

/**
 * Sanitize a single custom model record (strips raw `apiKey`, attaches channel inheritance + default metadata).
 */
export function sanitizeCustomModel(model, channelMap = null, defaults = null) {
  if (!model || typeof model !== 'object') return null;
  const effective = resolveEffectiveModelConfig(model, channelMap);
  const { apiKey, ...rest } = model;
  const ownHasKey = Boolean(apiKey);
  const effectiveHasKey = Boolean(effective.apiKey);
  return {
    ...rest,
    channelName: effective.channelName,
    effectiveEndpointUrl: effective.endpointUrl,
    hasApiKey: effectiveHasKey,
    hasOwnApiKey: ownHasKey,
    keyInherited: effective.keyInherited,
    apiKeyMasked: maskApiKey(effective.apiKey),
    isDefaultFor: getDefaultCategoriesForModel(model, defaults),
  };
}

/**
 * Strip raw `apiKey` from a list of custom models.
 */
export function sanitizeCustomModels(models, channels = [], defaults = null) {
  if (!Array.isArray(models)) return [];
  const channelMap = new Map(
    (Array.isArray(channels) ? channels : [])
      .filter((c) => c && c.id)
      .map((c) => [c.id, c])
  );
  return models.map((m) => sanitizeCustomModel(m, channelMap, defaults)).filter(Boolean);
}

/**
 * Sanitize the entire registry `{ channels, models, defaults }` for safe HTTP GET delivery.
 */
export function sanitizeModelRegistry(registry) {
  const src = registry && typeof registry === 'object' ? registry : {};
  const rawChannels = Array.isArray(src.channels) ? src.channels : [];
  const rawModels = Array.isArray(src.models) ? src.models : [];
  const defaults = normalizeDefaults(src.defaults);
  const channelMap = new Map(rawChannels.map((c) => [c.id, c]));

  const counts = new Map();
  for (const m of rawModels) {
    if (m?.channelId) {
      counts.set(m.channelId, (counts.get(m.channelId) || 0) + 1);
    }
  }

  return {
    channels: rawChannels.map((c) => sanitizeChannel(c, counts.get(c.id) || 0)).filter(Boolean),
    models: rawModels.map((m) => sanitizeCustomModel(m, channelMap, defaults)).filter(Boolean),
    defaults,
  };
}

/**
 * Create or update a model channel in `<workspacesBase>/_custom_models.json`.
 * Preserves existing `apiKey` if omitted, empty, or masked (`••`).
 */
export function upsertChannel(workspacesBase, channelInput = {}) {
  if (!workspacesBase) {
    throw new Error('缺少 workspacesBase 参数');
  }
  const src = channelInput && typeof channelInput === 'object' ? channelInput : {};
  const name = normalizeString(src.name, '');
  if (!name) {
    throw new Error('请填写渠道名称（如：硅基流动 / 即梦网关 / Fal.ai / 本地 ComfyUI）');
  }
  const baseUrl = normalizeString(src.baseUrl, '');
  if (!baseUrl || !/^https?:\/\//i.test(baseUrl)) {
    throw new Error('请填写合法的渠道 HTTP / HTTPS 地址（baseUrl）');
  }

  const registry = loadModelRegistry(workspacesBase);
  const existingIdx = src.id ? registry.channels.findIndex((c) => c.id === src.id) : -1;
  const existing = existingIdx >= 0 ? registry.channels[existingIdx] : null;
  const saved = normalizeChannel(src, existing);

  if (existingIdx >= 0) {
    registry.channels[existingIdx] = saved;
  } else {
    registry.channels.unshift(saved);
  }

  writeRegistry(workspacesBase, registry);
  return {
    channel: saved,
    channels: registry.channels,
    registry,
  };
}

/**
 * Delete a channel by ID. Any models previously bound to that channel are detached cleanly
 * (inheriting the channel's non-secret `baseUrl` if they lacked their own `endpointUrl`).
 */
export function deleteChannel(workspacesBase, channelId) {
  if (!workspacesBase) {
    throw new Error('缺少 workspacesBase 参数');
  }
  const targetId = normalizeString(channelId, '');
  const registry = loadModelRegistry(workspacesBase);
  const removed = registry.channels.find((c) => c.id === targetId) || null;
  const nextChannels = registry.channels.filter((c) => c.id !== targetId);
  const deleted = nextChannels.length !== registry.channels.length;

  if (deleted) {
    registry.channels = nextChannels;
    registry.models = registry.models.map((m) => {
      if (m.channelId !== targetId) return m;
      const fallbackEndpoint = m.endpointUrl
        ? /^https?:\/\//i.test(m.endpointUrl)
          ? m.endpointUrl
          : removed?.baseUrl
            ? `${trimTrailingSlashes(removed.baseUrl)}/${m.endpointUrl.replace(/^\/+/, '')}`
            : m.endpointUrl
        : removed?.baseUrl || '';
      return {
        ...m,
        channelId: '',
        endpointUrl: fallbackEndpoint,
        updatedAt: new Date().toISOString(),
      };
    });
    writeRegistry(workspacesBase, registry);
  }

  return {
    deleted,
    id: targetId,
    channels: registry.channels,
    registry,
  };
}

/**
 * Create or update a custom model in `<workspacesBase>/_custom_models.json`.
 * Preserves existing `apiKey` if omitted, empty, or masked (`••`).
 * Supports binding `channelId` to inherit `baseUrl` / `apiKey` / `authHeaderName` / `authPrefix`.
 */
export function upsertCustomModel(workspacesBase, modelInput = {}) {
  if (!workspacesBase) {
    throw new Error('缺少 workspacesBase 参数');
  }
  const src = modelInput && typeof modelInput === 'object' ? modelInput : {};
  const name = normalizeString(src.name, '');
  if (!name) {
    throw new Error('请填写自定义模型名称（如：即梦 4.0 中转 / Fal Flux Pro）');
  }

  const registry = loadModelRegistry(workspacesBase);
  const channelMap = new Map(registry.channels.map((c) => [c.id, c]));
  const existingIdx = src.id ? registry.models.findIndex((m) => m.id === src.id) : -1;
  const existing = existingIdx >= 0 ? registry.models[existingIdx] : null;
  const saved = normalizeCustomModel(src, existing, channelMap);

  const effective = resolveEffectiveModelConfig(saved, channelMap);
  if (!effective.endpointUrl || !/^https?:\/\//i.test(effective.endpointUrl)) {
    throw new Error('请绑定一个已配置 Base URL 的渠道，或填写合法的 HTTP / HTTPS 端点地址（endpointUrl）');
  }

  if (existingIdx >= 0) {
    registry.models[existingIdx] = saved;
  } else {
    registry.models.unshift(saved);
  }

  writeRegistry(workspacesBase, registry);
  return {
    model: saved,
    models: registry.models,
    registry,
  };
}

/**
 * Delete a custom model by ID and clear any category defaults pointing to it.
 */
export function deleteCustomModel(workspacesBase, id) {
  if (!workspacesBase) {
    throw new Error('缺少 workspacesBase 参数');
  }
  const targetId = normalizeString(id, '');
  const registry = loadModelRegistry(workspacesBase);
  const removed = registry.models.find((m) => m.id === targetId) || null;
  const nextModels = registry.models.filter((m) => m.id !== targetId);
  const deleted = nextModels.length !== registry.models.length;

  if (deleted) {
    registry.models = nextModels;
    for (const [cat, val] of Object.entries(registry.defaults)) {
      if (val === targetId || (removed && val === removed.name)) {
        registry.defaults[cat] = '';
      }
    }
    writeRegistry(workspacesBase, registry);
  }

  return {
    deleted,
    id: targetId,
    models: registry.models,
    registry,
  };
}

/**
 * Set or clear the default model for a given category (`image` | `video` | `audio` | `llm` | custom).
 */
export function setDefaultModel(workspacesBase, category, modelIdOrName = '') {
  if (!workspacesBase) {
    throw new Error('缺少 workspacesBase 参数');
  }
  const cat = normalizeString(category, '');
  if (!cat) {
    throw new Error('请指定要设置默认模型的类目（category）');
  }
  const registry = loadModelRegistry(workspacesBase);
  const val = normalizeString(modelIdOrName, '');
  if (!val) {
    registry.defaults[cat] = '';
  } else {
    const matched =
      registry.models.find((m) => m.id === val) ||
      registry.models.find((m) => m.name === val);
    registry.defaults[cat] = matched ? matched.id : val;
  }
  writeRegistry(workspacesBase, registry);
  return {
    category: cat,
    modelId: registry.defaults[cat],
    defaults: registry.defaults,
    registry,
  };
}

/**
 * Find a registered custom model by ID, display name, or upstream modelId.
 * Returns the raw model record (use `resolveEffectiveModelConfig` for inherited channel secrets).
 */
export function findCustomModel(workspacesBase, modelNameOrId) {
  const needle = normalizeString(modelNameOrId, '');
  if (!needle || !workspacesBase) return null;
  const list = loadCustomModels(workspacesBase);
  const exact =
    list.find((m) => m.id === needle) ||
    list.find((m) => m.name === needle) ||
    list.find((m) => m.modelId && m.modelId === needle);
  if (exact) return exact;
  const lower = needle.toLowerCase();
  return (
    list.find((m) => m.id.toLowerCase() === lower) ||
    list.find((m) => m.name.toLowerCase() === lower) ||
    list.find((m) => m.modelId && m.modelId.toLowerCase() === lower) ||
    null
  );
}

/**
 * Prepend sanitized custom models ahead of builtin `MODEL_CAPABILITIES` for `/api/models`.
 * Every custom model includes `categories: string[]`, `channelId`, `channelName`,
 * `isCustom: true`, `tier: 'custom-byok'`, and `isDefaultFor: string[]`.
 */
export function getMergedModels(workspacesBase, builtinModels = []) {
  const registry = loadModelRegistry(workspacesBase);
  const channelMap = new Map(registry.channels.map((c) => [c.id, c]));

  const customEntries = registry.models
    .filter((m) => {
      if (m.enabled === false) return false;
      const ch = m.channelId ? channelMap.get(m.channelId) : null;
      if (ch && ch.enabled === false) return false;
      return true;
    })
    .map((m) => {
      const effective = resolveEffectiveModelConfig(m, channelMap);
      const isDefaultFor = getDefaultCategoriesForModel(m, registry.defaults);
      return {
        id: m.id,
        name: m.name,
        kind: m.kind,
        categories: [...m.categories],
        channelId: m.channelId || '',
        channelName: effective.channelName,
        tier: 'custom-byok',
        isCustom: true,
        isDefaultFor,
        protocol: effective.protocol,
        endpointUrl: effective.endpointUrl,
        modelId: m.modelId,
        hasApiKey: Boolean(effective.apiKey),
        apiKeyMasked: maskApiKey(effective.apiKey),
        costPerUnit: m.costPerUnit,
        unit: m.unit || DEFAULT_UNIT_BY_KIND[m.kind] || 'unit',
        modes: m.modes,
        note:
          m.note ||
          `${effective.channelName ? `${effective.channelName} · ` : ''}${effective.protocol}${
            m.modelId ? ` · ${m.modelId}` : ''
          }`,
      };
    });

  // Sort default models gently to the very top of custom models
  customEntries.sort((a, b) => Number(b.isDefaultFor.length > 0) - Number(a.isDefaultFor.length > 0));

  const seenIds = new Set(customEntries.map((m) => m.id));
  const builtins = (Array.isArray(builtinModels) ? builtinModels : [])
    .filter((b) => b && !seenIds.has(b.id))
    .map((b) => ({
      ...b,
      categories: Array.isArray(b.categories) && b.categories.length > 0 ? b.categories : [b.kind],
      isCustom: false,
      isDefaultFor: getDefaultCategoriesForModel(b, registry.defaults),
    }));

  return [...customEntries, ...builtins];
}

// ---------------------------------------------------------------------------
// Auth headers, JSON template interpolation, dot-path extraction & media IO
// ---------------------------------------------------------------------------

function buildAuthHeaders(cfg) {
  const headers = {};
  const apiKey = normalizeString(cfg?.apiKey, '');
  if (!apiKey) return headers;
  const headerName = normalizeString(cfg?.authHeaderName, '') || 'Authorization';
  let prefix =
    cfg?.authPrefix !== undefined && cfg?.authPrefix !== null
      ? String(cfg.authPrefix)
      : headerName.toLowerCase() === 'authorization'
        ? 'Bearer '
        : '';

  if (/^(Bearer|Token|Basic|Key|ApiKey)$/i.test(prefix)) {
    prefix = `${prefix} `;
  }
  headers[headerName] = `${prefix}${apiKey}`;
  return headers;
}

function getOpenAiRoot(url) {
  const clean = trimTrailingSlashes(url || 'https://api.openai.com/v1');
  return clean
    .replace(/\/images\/generations$/i, '')
    .replace(/\/audio\/speech$/i, '')
    .replace(/\/videos\/generations$/i, '')
    .replace(/\/videos$/i, '')
    .replace(/\/chat\/completions$/i, '')
    .replace(/\/models$/i, '');
}

function getComfyRoot(url) {
  const clean = trimTrailingSlashes(url || 'http://127.0.0.1:8188');
  return clean
    .replace(/\/prompt$/i, '')
    .replace(/\/system_stats$/i, '');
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

function resolveOpenAiImageSize(aspectRatio, modelId) {
  const m = String(modelId || '').toLowerCase();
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

/**
 * Context-aware JSON template interpolation.
 * - Inside JSON strings (`"..."`), replaces `{{var}}` with JSON-escaped string contents.
 * - Outside JSON strings, numeric vars emit JSON numbers and string vars emit JSON-quoted strings.
 */
function renderRequestTemplate(templateStr, vars) {
  const src = String(templateStr || '');
  let out = '';
  let inString = false;
  let escaped = false;
  let i = 0;

  while (i < src.length) {
    const ch = src[i];

    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
        i += 1;
        continue;
      }
      if (ch === '\\') {
        out += ch;
        escaped = true;
        i += 1;
        continue;
      }
      if (ch === '"') {
        out += ch;
        inString = false;
        i += 1;
        continue;
      }
      if (ch === '{' && src[i + 1] === '{') {
        const end = src.indexOf('}}', i + 2);
        if (end !== -1) {
          const key = src.slice(i + 2, end).trim();
          if (Object.prototype.hasOwnProperty.call(vars, key)) {
            const val = vars[key];
            const strVal = val === undefined || val === null ? '' : String(val);
            out += JSON.stringify(strVal).slice(1, -1);
            i = end + 2;
            continue;
          }
        }
      }
      out += ch;
      i += 1;
      continue;
    }

    if (ch === '"') {
      out += ch;
      inString = true;
      i += 1;
      continue;
    }

    if (ch === '{' && src[i + 1] === '{') {
      const end = src.indexOf('}}', i + 2);
      if (end !== -1) {
        const key = src.slice(i + 2, end).trim();
        if (Object.prototype.hasOwnProperty.call(vars, key)) {
          const val = vars[key];
          if (NUMERIC_TEMPLATE_VARS.has(key)) {
            const num = Number(val);
            out += Number.isFinite(num) ? String(num) : '0';
          } else {
            out += JSON.stringify(val === undefined || val === null ? '' : val);
          }
          i = end + 2;
          continue;
        }
      }
    }

    out += ch;
    i += 1;
  }

  return JSON.parse(out);
}

function extractValueByPath(obj, rawPath) {
  if (!obj || typeof obj !== 'object' || !rawPath) return null;
  const candidates = String(rawPath)
    .split(/[|,]/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const cand of candidates) {
    const normalized = cand
      .replace(/\[(\d+)\]/g, '.$1')
      .replace(/^\.+|\.+$/g, '');
    if (!normalized) continue;

    const parts = normalized.split('.').filter(Boolean);
    let cur = obj;
    for (const part of parts) {
      if (cur === null || cur === undefined) {
        cur = undefined;
        break;
      }
      cur = /^\d+$/.test(part) ? cur[Number(part)] : cur[part];
    }

    if (typeof cur === 'string' && cur.trim()) return cur.trim();
    if (typeof cur === 'number' && Number.isFinite(cur)) return String(cur);
    if (cur && typeof cur === 'object') {
      if (Array.isArray(cur) && cur.length > 0) {
        const first = cur[0];
        if (typeof first === 'string' && first.trim()) return first.trim();
        if (first && typeof first === 'object') {
          const nested = first.url || first.b64_json || first.video_url || first.image_url || first.audio_url;
          if (typeof nested === 'string' && nested.trim()) return nested.trim();
        }
      } else {
        const nested = cur.url || cur.b64_json || cur.video_url || cur.image_url || cur.audio_url;
        if (typeof nested === 'string' && nested.trim()) return nested.trim();
      }
    }
  }
  return null;
}

function extractFirstMatching(obj, paths) {
  for (const p of paths) {
    const val = extractValueByPath(obj, p);
    if (val) return val;
  }
  return null;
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

function defaultExtForKind(kind) {
  if (kind === 'video') return '.mp4';
  if (kind === 'audio') return '.mp3';
  return '.png';
}

function saveMediaBuffer(workspaceDir, prefix, buf, ext) {
  const mediaDir = path.join(workspaceDir, 'media');
  fs.mkdirSync(mediaDir, { recursive: true });
  const safePrefix = String(prefix || 'custom').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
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

function isSameOrigin(urlA, urlB) {
  try {
    return new URL(urlA).origin === new URL(urlB).origin;
  } catch {
    return false;
  }
}

async function downloadToBuffer(url, authHeaders = {}, endpointUrl = '', timeoutMs = 120_000) {
  const sameHost = endpointUrl && isSameOrigin(url, endpointUrl);
  const res = await fetch(url, {
    method: 'GET',
    headers: sameHost ? authHeaders : {},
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

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function resolveEffectiveMediaKind(customModel, node) {
  const nodeType = String(node?.type || '').toLowerCase();
  const cats = Array.isArray(customModel?.categories)
    ? customModel.categories.map((c) => String(c).toLowerCase())
    : [customModel?.kind || 'image'];

  if (nodeType === 'video' && (cats.includes('video') || cats.includes('lipsync') || cats.includes('upscale'))) {
    return 'video';
  }
  if (nodeType === 'audio' && cats.includes('audio')) {
    return 'audio';
  }
  if ((nodeType === 'image' || nodeType === 'asset') && (cats.includes('image') || cats.includes('upscale') || cats.includes('3d'))) {
    return 'image';
  }
  if (nodeType === 'shot') {
    const mode = String(node?.data?.mode || '').toLowerCase();
    if (
      (node?.data?.channel === 'video' || mode === 'image-to-video' || mode === 'text-to-video') &&
      cats.includes('video')
    ) {
      return 'video';
    }
    if (cats.includes('image')) return 'image';
  }
  return VALID_KINDS.has(customModel?.kind) && customModel.kind !== 'llm' ? customModel.kind : 'image';
}

function readLocalMediaAsDataUrl(workspaceDir, candidateUrl, allowedExts) {
  if (!candidateUrl || typeof candidateUrl !== 'string') return '';
  if (/^https?:\/\//i.test(candidateUrl) || /^data:/i.test(candidateUrl)) {
    return candidateUrl;
  }
  if (!workspaceDir) return '';
  const base = path.basename(candidateUrl.split('?')[0]);
  const full = path.join(workspaceDir, 'media', base);
  const ext = path.extname(full).toLowerCase();
  if (!allowedExts.includes(ext) || !fs.existsSync(full)) return '';
  const mimeMap = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.ogg': 'audio/ogg',
    '.m4a': 'audio/mp4',
    '.aac': 'audio/aac',
    '.flac': 'audio/flac',
  };
  try {
    const mime = mimeMap[ext] || 'application/octet-stream';
    return `data:${mime};base64,${fs.readFileSync(full).toString('base64')}`;
  } catch {
    return '';
  }
}

function resolveExecutionContext({
  node,
  episode,
  project,
  assets = [],
  workspaceDir,
  workspacesBase = '',
  customModel,
  mediaKind,
}) {
  const resolvedEpisode =
    episode ||
    (Array.isArray(project?.episodes)
      ? project.episodes.find((ep) => ep.id === project?.activeEpisodeId) || project.episodes[0]
      : null);

  const nd = node?.data || {};
  const linkedShot =
    node?.refId && Array.isArray(resolvedEpisode?.shots)
      ? resolvedEpisode.shots.find((s) => s.id === node.refId)
      : null;

  let prompt = String(nd.prompt || nd.text || '').trim();
  if (!prompt && linkedShot) {
    if (mediaKind === 'video') {
      prompt = String(linkedShot.videoPrompt || linkedShot.visualPrompt || linkedShot.title || '').trim();
    } else if (mediaKind === 'audio') {
      prompt = String(linkedShot.dialogue || linkedShot.audioNote || linkedShot.title || '').trim();
    } else {
      prompt = String(linkedShot.visualPrompt || linkedShot.title || '').trim();
    }
  }

  const edges = Array.isArray(resolvedEpisode?.canvasEdges) ? resolvedEpisode.canvasEdges : [];
  const nodes = Array.isArray(resolvedEpisode?.canvasNodes) ? resolvedEpisode.canvasNodes : [];
  const incomingNodes = edges
    .filter((e) => e.to === node?.id)
    .map((e) => nodes.find((n) => n.id === e.from))
    .filter(Boolean);

  if (!prompt) {
    const upstreamText = incomingNodes
      .filter((n) => n.type === 'text' || n.type === 'script' || n.type === 'director')
      .map((n) => String(n.data?.prompt || n.data?.text || n.subtitle || n.title || '').trim())
      .filter(Boolean)
      .join('；');
    prompt = upstreamText || String(node?.subtitle || node?.title || project?.title || 'Cinematic scene').trim();
  }

  const stylePrompt = String(
    resolvedEpisode?.consistencyLock?.locked ? resolvedEpisode?.consistencyLock?.stylePrompt || '' : ''
  ).trim();
  if (
    (mediaKind === 'image' || mediaKind === 'video') &&
    stylePrompt &&
    !prompt.includes(stylePrompt.slice(0, 16))
  ) {
    prompt = `${prompt}\nVisual Style: ${stylePrompt}`;
  }

  const IMAGE_EXTS = ['.png', '.jpg', '.jpeg', '.webp'];
  const AUDIO_EXTS = ['.mp3', '.wav', '.ogg', '.m4a', '.aac', '.flac'];

  const assetRefs =
    mediaKind === 'image' || mediaKind === 'video'
      ? resolveNodeAssetReferences({
          node,
          episode: resolvedEpisode,
          linkedShot,
          assets,
          incomingNodes,
          prompt,
          workspaceDir,
          workspacesBase,
          maxImages: 4,
        })
      : {
          referenceImages: [],
          primaryImage: null,
          matchedAssets: [],
          anchorText: '',
          summary: { refImageCount: 0, refNames: [], matchedAssetNames: [] },
        };

  if ((mediaKind === 'image' || mediaKind === 'video') && assetRefs.anchorText) {
    prompt = `${prompt}\nSubject & Scene Anchors: ${assetRefs.anchorText}`;
  }

  const explicitImageUrl = readLocalMediaAsDataUrl(
    workspaceDir,
    nd.imageUrl || nd.referenceImageUrl || '',
    IMAGE_EXTS
  );
  const referenceImageUrls = [
    ...(explicitImageUrl ? [explicitImageUrl] : []),
    ...assetRefs.referenceImages.map((r) => r.dataUrl).filter((u) => u && u !== explicitImageUrl),
  ].slice(0, 4);

  const imageUrl = referenceImageUrls[0] || '';
  const imageUrl2 = referenceImageUrls[1] || '';

  let audioUrl = readLocalMediaAsDataUrl(workspaceDir, nd.audioUrl || '', AUDIO_EXTS);
  if (!audioUrl) {
    for (const srcNode of incomingNodes) {
      if (
        srcNode?.type !== 'audio' &&
        !/\.(mp3|wav|ogg|m4a|aac|flac)(\?|$)/i.test(String(srcNode?.data?.previewUrl || ''))
      ) {
        continue;
      }
      const candidate =
        srcNode?.data?.fileUrl ||
        srcNode?.data?.audioUrl ||
        srcNode?.data?.previewUrl ||
        srcNode?.data?.takeHistory?.[srcNode?.data?.activeTakeIndex ?? 0]?.previewUrl ||
        '';
      const resolved = readLocalMediaAsDataUrl(workspaceDir, candidate, AUDIO_EXTS);
      if (resolved) {
        audioUrl = resolved;
        break;
      }
    }
  }

  const aspectRatio = String(nd.aspectRatio || project?.aspectRatio || '16:9').trim();
  const durationSec = Math.max(1, Math.min(30, Number(nd.durationSec || linkedShot?.durationSec || 5) || 5));
  const negativePrompt = String(nd.negativePrompt || '').trim();
  const voice = String(nd.voiceId || nd.voice || 'alloy').trim();
  const { width, height } = resolvePixelDimensions(aspectRatio);
  const seed = Math.floor(Math.random() * 2_000_000_000);
  const model = customModel.modelId || customModel.name;

  return {
    prompt,
    negativePrompt,
    negative_prompt: negativePrompt,
    model,
    aspectRatio,
    aspect_ratio: aspectRatio,
    durationSec,
    duration: durationSec,
    imageUrl,
    image_url: imageUrl,
    imageUrl2,
    image_url_2: imageUrl2,
    referenceImages: referenceImageUrls,
    reference_images: referenceImageUrls,
    assetAnchors: assetRefs.anchorText,
    asset_anchors: assetRefs.anchorText,
    referencesUsed: assetRefs.summary,
    audioUrl,
    audio_url: audioUrl,
    voice,
    width,
    height,
    seed,
  };
}

function buildDefaultRequestPayload(effectiveModel, ctx, mediaKind) {
  if (effectiveModel.protocol === 'openai_compat') {
    if (mediaKind === 'image') {
      const imgPayload = {
        model: ctx.model,
        prompt: ctx.prompt,
        n: 1,
        size: resolveOpenAiImageSize(ctx.aspectRatio, ctx.model),
      };
      if (Array.isArray(ctx.referenceImages) && ctx.referenceImages.length > 0) {
        imgPayload.reference_images = ctx.referenceImages;
      }
      return imgPayload;
    }
    if (mediaKind === 'audio') {
      return {
        model: ctx.model,
        input: ctx.prompt,
        voice: ctx.voice || 'alloy',
        response_format: 'mp3',
      };
    }
    const videoPayload = {
      model: ctx.model,
      prompt: ctx.prompt,
      aspect_ratio: ctx.aspectRatio,
      duration: ctx.durationSec,
    };
    if (ctx.imageUrl) {
      videoPayload.image = ctx.imageUrl;
      videoPayload.image_url = ctx.imageUrl;
    }
    if (Array.isArray(ctx.referenceImages) && ctx.referenceImages.length > 1) {
      videoPayload.reference_images = ctx.referenceImages;
    }
    return videoPayload;
  }

  const generic = {
    model: ctx.model,
    prompt: ctx.prompt,
    aspect_ratio: ctx.aspectRatio,
    duration: ctx.durationSec,
  };
  if (ctx.negativePrompt) generic.negative_prompt = ctx.negativePrompt;
  if (ctx.imageUrl) generic.image_url = ctx.imageUrl;
  if (Array.isArray(ctx.referenceImages) && ctx.referenceImages.length > 1) {
    generic.reference_images = ctx.referenceImages;
  }
  if (ctx.audioUrl) generic.audio_url = ctx.audioUrl;
  if (mediaKind === 'audio') generic.voice = ctx.voice || 'alloy';
  return generic;
}

function buildDefaultComfyImageWorkflow(ctx) {
  return {
    '3': {
      class_type: 'KSampler',
      inputs: {
        seed: ctx.seed,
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
        ckpt_name: ctx.model || 'v1-5-pruned-emaonly.safetensors',
      },
    },
    '5': {
      class_type: 'EmptyLatentImage',
      inputs: {
        width: ctx.width,
        height: ctx.height,
        batch_size: 1,
      },
    },
    '6': {
      class_type: 'CLIPTextEncode',
      inputs: {
        text: ctx.prompt,
        clip: ['4', 1],
      },
    },
    '7': {
      class_type: 'CLIPTextEncode',
      inputs: {
        text: ctx.negativePrompt || 'blurry, lowres, watermark, deformed',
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
        filename_prefix: 'auteur_custom',
        images: ['8', 0],
      },
    },
  };
}

function resolveSubmitUrl(effectiveModel, mediaKind) {
  const clean = trimTrailingSlashes(effectiveModel.endpointUrl);
  if (effectiveModel.protocol !== 'openai_compat') return clean;
  if (/\/(images\/generations|videos(\/generations)?|audio\/speech|chat\/completions)$/i.test(clean)) {
    return clean;
  }
  const root = getOpenAiRoot(clean);
  if (mediaKind === 'image') return `${root}/images/generations`;
  if (mediaKind === 'audio') return `${root}/audio/speech`;
  if (mediaKind === 'llm') return `${root}/chat/completions`;
  return `${root}/videos/generations`;
}

function looksLikeBase64Media(str) {
  if (typeof str !== 'string') return false;
  if (/^data:(image|video|audio|application\/octet-stream)[^;]*;base64,/i.test(str)) return true;
  if (/^https?:\/\//i.test(str)) return false;
  const cleaned = str.replace(/\s+/g, '');
  return cleaned.length >= 120 && /^[A-Za-z0-9+/=]+$/.test(cleaned);
}

async function materializeExtractedResult({
  extracted,
  effectiveModel,
  mediaKind,
  authHeaders,
  workspaceDir,
  prefix,
}) {
  const fallbackExt = defaultExtForKind(mediaKind);
  if (/^https?:\/\//i.test(extracted)) {
    const { buffer, contentType } = await downloadToBuffer(
      extracted,
      authHeaders,
      effectiveModel.endpointUrl,
      120_000
    );
    const ext = guessExtFromContentType(contentType, sniffExtFromBuffer(buffer, fallbackExt));
    return saveMediaBuffer(workspaceDir, prefix, buffer, ext);
  }
  if (looksLikeBase64Media(extracted)) {
    const mimeMatch = extracted.match(/^data:([^;]+);base64,/i);
    const rawB64 = extracted.replace(/^data:[^;]+;base64,/i, '');
    const buf = Buffer.from(rawB64, 'base64');
    const ext = guessExtFromContentType(mimeMatch?.[1] || '', sniffExtFromBuffer(buf, fallbackExt));
    return saveMediaBuffer(workspaceDir, prefix, buf, ext);
  }
  return null;
}

const COMMON_RESULT_PATHS_BY_KIND = Object.freeze({
  image: [
    'data.0.url',
    'data.0.b64_json',
    'images.0.url',
    'image.url',
    'image_url',
    'output.0',
    'output.url',
    'output_url',
    'result.url',
    'url',
    'b64_json',
    'image_base64',
  ],
  video: [
    'video.url',
    'video_url',
    'data.video_url',
    'data.0.url',
    'data.task_result.videos.0.url',
    'task_result.videos.0.url',
    'output.video_url',
    'output.0',
    'output.url',
    'output_url',
    'result.video_url',
    'result.url',
    'url',
    'video_base64',
    'b64_json',
  ],
  audio: [
    'audio.url',
    'audio_url',
    'data.audio_url',
    'data.0.url',
    'output.audio_url',
    'output.0',
    'output.url',
    'output_url',
    'result.url',
    'url',
    'audio_base64',
    'b64_json',
  ],
});

function extractMediaCandidate(json, effectiveModel, mediaKind) {
  if (effectiveModel.resultUrlPath) {
    const primary = extractValueByPath(json, effectiveModel.resultUrlPath);
    if (primary && (/^https?:\/\//i.test(primary) || looksLikeBase64Media(primary))) {
      return primary;
    }
  }
  const fallbacks = COMMON_RESULT_PATHS_BY_KIND[mediaKind] || COMMON_RESULT_PATHS_BY_KIND.image;
  for (const p of fallbacks) {
    const candidate = extractValueByPath(json, p);
    if (candidate && (/^https?:\/\//i.test(candidate) || looksLikeBase64Media(candidate))) {
      return candidate;
    }
  }
  return null;
}

async function runCustomComfyUi({ effectiveModel, mediaKind, ctx, authHeaders, workspaceDir, nodeId }) {
  const root = getComfyRoot(effectiveModel.endpointUrl);
  let workflow;
  if (effectiveModel.requestTemplateJson && effectiveModel.requestTemplateJson.trim()) {
    workflow = renderRequestTemplate(effectiveModel.requestTemplateJson, ctx);
  } else if (mediaKind === 'image') {
    workflow = buildDefaultComfyImageWorkflow(ctx);
  } else {
    throw new Error('ComfyUI 视频/音频自定义模型需要提供 API 格式的 Workflow JSON 模板');
  }

  const clientId = `auteur_${crypto.randomBytes(4).toString('hex')}`;
  const submitRes = await fetch(`${root}/prompt`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders },
    body: JSON.stringify({ prompt: workflow, client_id: clientId }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!submitRes.ok) {
    throw new Error(`ComfyUI 提交失败：${await parseErrorDetail(submitRes)}`);
  }
  const submitJson = await submitRes.json();
  const promptId = extractFirstMatching(submitJson, [effectiveModel.taskIdPath || 'prompt_id', 'prompt_id', 'id']);
  if (!promptId) {
    throw new Error('ComfyUI 响应未返回 prompt_id');
  }

  const deadline = Date.now() + 240_000;
  let historyEntry = null;
  while (Date.now() < deadline) {
    await sleep(1500);
    const histRes = await fetch(`${root}/history/${encodeURIComponent(promptId)}`, {
      method: 'GET',
      headers: authHeaders,
      signal: AbortSignal.timeout(12_000),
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
    throw new Error(`ComfyUI 任务轮询超时（prompt_id: ${promptId}）`);
  }

  const outputFields =
    mediaKind === 'video'
      ? ['videos', 'gifs', 'images']
      : mediaKind === 'audio'
        ? ['audio', 'audios', 'files']
        : ['images', 'gifs', 'videos'];

  let targetFile = null;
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
    throw new Error('ComfyUI 历史记录中未找到输出媒体文件');
  }

  const q = new URLSearchParams({
    filename: targetFile.filename,
    subfolder: targetFile.subfolder || '',
    type: targetFile.type || 'output',
  });
  const { buffer, contentType } = await downloadToBuffer(
    `${root}/view?${q.toString()}`,
    authHeaders,
    `${root}/view`,
    60_000
  );
  const extFromName = path.extname(targetFile.filename).toLowerCase();
  const fallbackExt = defaultExtForKind(mediaKind);
  const ext = extFromName || guessExtFromContentType(contentType, sniffExtFromBuffer(buffer, fallbackExt));
  return saveMediaBuffer(workspaceDir, `custom_comfy_${nodeId || 'node'}`, buffer, ext);
}

// ---------------------------------------------------------------------------
// Live 12s Connectivity Probes (`testChannel` & `testCustomModel`)
// ---------------------------------------------------------------------------

async function runLiveEndpointProbe({
  protocol,
  endpointUrl,
  authHeaders,
  apiKey,
  modelId = '',
  prefixText = '',
  startedAt,
}) {
  const signal = AbortSignal.timeout(12_000);
  const joinDetail = (msg) => (prefixText ? `${prefixText} · ${msg}` : msg);

  try {
    if (protocol === 'comfyui') {
      const root = getComfyRoot(endpointUrl);
      const res = await fetch(`${root}/system_stats`, {
        method: 'GET',
        headers: authHeaders,
        signal,
      });
      const latencyMs = Date.now() - startedAt;
      if (!res.ok) {
        return { ok: false, status: res.status, latencyMs, detail: '', error: await parseErrorDetail(res) };
      }
      let msg = `ComfyUI 已连通 (${root})`;
      try {
        const data = await res.json();
        const ver = data?.system?.comfyui_version ? `v${data.system.comfyui_version}` : '';
        const gpu = data?.devices?.[0]?.name || '';
        const meta = [ver, gpu].filter(Boolean).join(' · ');
        if (meta) msg = `ComfyUI 已连通 (${meta})`;
      } catch {
        // ok
      }
      return { ok: true, status: res.status, latencyMs, detail: joinDetail(msg), error: null };
    }

    if (protocol === 'openai_compat') {
      const root = getOpenAiRoot(endpointUrl);
      if (!apiKey && !isLoopbackUrl(root)) {
        return {
          ok: false,
          status: 0,
          latencyMs: Date.now() - startedAt,
          detail: '',
          error: '请填写 API Key（本地 127.0.0.1 / localhost 服务可留空）',
        };
      }
      let res = await fetch(`${root}/models`, { method: 'GET', headers: authHeaders, signal });
      if (res.status === 404 || res.status === 405) {
        res = await fetch(endpointUrl, { method: 'HEAD', headers: authHeaders, signal });
      }
      const latencyMs = Date.now() - startedAt;
      if (res.status === 401 || res.status === 403) {
        return { ok: false, status: res.status, latencyMs, detail: '', error: await parseErrorDetail(res) };
      }
      if (res.ok || res.status === 405 || res.status === 501) {
        let msg = `网关可达 (${root})`;
        if (res.ok) {
          try {
            const data = await res.json();
            const list = Array.isArray(data?.data) ? data.data : [];
            if (list.length > 0) {
              const matched = modelId && list.some((m) => m?.id === modelId);
              msg = `已连通（共 ${list.length} 个模型${
                modelId ? (matched ? `，已命中 ${modelId}` : '') : ''
              }）`;
            }
          } catch {
            // ok
          }
        } else {
          msg = `端点在线（POST 接口就绪，HTTP ${res.status}）`;
        }
        return { ok: true, status: res.status, latencyMs, detail: joinDetail(msg), error: null };
      }
      return { ok: false, status: res.status, latencyMs, detail: '', error: await parseErrorDetail(res) };
    }

    // custom_http / async_poll
    let res = await fetch(endpointUrl, {
      method: 'HEAD',
      headers: authHeaders,
      signal,
    });
    if (res.status === 404) {
      try {
        const optRes = await fetch(endpointUrl, {
          method: 'OPTIONS',
          headers: authHeaders,
          signal,
        });
        if (optRes.ok || optRes.status === 204 || optRes.status === 405) {
          res = optRes;
        }
      } catch {
        // keep original HEAD response
      }
    }
    const latencyMs = Date.now() - startedAt;
    if (res.status === 401 || res.status === 403) {
      return { ok: false, status: res.status, latencyMs, detail: '', error: await parseErrorDetail(res) };
    }
    if (res.ok || res.status === 405 || res.status === 501) {
      return {
        ok: true,
        status: res.status,
        latencyMs,
        detail: joinDetail(
          res.status === 405 || res.status === 501
            ? `端点在线（仅接受 POST 请求，HTTP ${res.status}）`
            : `端点已连通（HTTP ${res.status}）`
        ),
        error: null,
      };
    }
    return {
      ok: false,
      status: res.status,
      latencyMs,
      detail: '',
      error: await parseErrorDetail(res),
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const isTimeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    return {
      ok: false,
      status: 0,
      latencyMs,
      detail: '',
      error: isTimeout
        ? '连接超时（12 秒），请检查接口地址、网络或本地服务状态'
        : `连接异常：${err?.message || String(err)}`,
    };
  }
}

/**
 * Probe connectivity of a Channel (12s timeout).
 */
export async function testChannel(workspacesBase, channelInput = {}) {
  const startedAt = Date.now();
  const src = channelInput && typeof channelInput === 'object' ? channelInput : {};
  const registry = workspacesBase ? loadModelRegistry(workspacesBase) : { channels: [] };
  const existing = src.id ? registry.channels.find((c) => c.id === src.id) || null : null;
  const candidate = normalizeChannel(src, existing);

  if (!candidate.baseUrl || !/^https?:\/\//i.test(candidate.baseUrl)) {
    return {
      ok: false,
      status: 0,
      latencyMs: 0,
      detail: '',
      error: '请填写合法的渠道 HTTP / HTTPS 地址（baseUrl）',
    };
  }

  return runLiveEndpointProbe({
    protocol: candidate.protocol,
    endpointUrl: candidate.baseUrl,
    authHeaders: buildAuthHeaders(candidate),
    apiKey: candidate.apiKey,
    prefixText: candidate.name || '渠道探活',
    startedAt,
  });
}

/**
 * Validate template JSON and run a live 12s connectivity probe for a custom model (with channel inheritance).
 */
export async function testCustomModel(workspacesBase, modelInput = {}) {
  const startedAt = Date.now();
  const src = modelInput && typeof modelInput === 'object' ? modelInput : {};
  const registry = workspacesBase
    ? loadModelRegistry(workspacesBase)
    : { channels: [], models: [], defaults: {} };
  const channelMap = new Map(registry.channels.map((c) => [c.id, c]));
  const existing = src.id ? registry.models.find((m) => m.id === src.id) || null : null;
  const candidate = normalizeCustomModel(src, existing, channelMap);
  const effective = resolveEffectiveModelConfig(candidate, channelMap);

  if (!effective.endpointUrl || !/^https?:\/\//i.test(effective.endpointUrl)) {
    return {
      ok: false,
      status: 0,
      latencyMs: 0,
      detail: '',
      error: '请绑定渠道或填写合法的 HTTP / HTTPS 提交端点地址（endpointUrl）',
    };
  }

  if (effective.pollUrlTemplate && !/^https?:\/\//i.test(effective.pollUrlTemplate)) {
    return {
      ok: false,
      status: 0,
      latencyMs: 0,
      detail: '',
      error: '异步轮询 URL 模板（pollUrlTemplate）必须以 http:// 或 https:// 开头',
    };
  }

  if (effective.requestTemplateJson && effective.requestTemplateJson.trim()) {
    const sampleVars = {
      prompt: 'A cinematic test scene with "quotes" and 中文',
      negativePrompt: 'blurry',
      negative_prompt: 'blurry',
      model: effective.modelId || effective.name || 'test-model',
      aspectRatio: '16:9',
      aspect_ratio: '16:9',
      durationSec: 5,
      duration: 5,
      imageUrl: 'https://example.com/ref.png',
      image_url: 'https://example.com/ref.png',
      audioUrl: 'https://example.com/voice.mp3',
      audio_url: 'https://example.com/voice.mp3',
      voice: 'alloy',
      width: 1024,
      height: 1024,
      seed: 42,
    };
    try {
      const rendered = renderRequestTemplate(effective.requestTemplateJson, sampleVars);
      if (!rendered || typeof rendered !== 'object') {
        return {
          ok: false,
          status: 0,
          latencyMs: Date.now() - startedAt,
          detail: '',
          error: '请求体 JSON 模板解析结果必须是 JSON 对象或数组',
        };
      }
    } catch (err) {
      return {
        ok: false,
        status: 0,
        latencyMs: Date.now() - startedAt,
        detail: '',
        error: `请求体 JSON 模板语法错误：${err?.message || String(err)}`,
      };
    }
  }

  return runLiveEndpointProbe({
    protocol: effective.protocol,
    endpointUrl: resolveSubmitUrl(effective, effective.kind),
    authHeaders: buildAuthHeaders(effective),
    apiKey: effective.apiKey,
    modelId: effective.modelId,
    prefixText: effective.channelName
      ? `模板校验通过 · 继承渠道「${effective.channelName}」`
      : '模板校验通过',
    startedAt,
  });
}

// ---------------------------------------------------------------------------
// Real Canvas Node Execution (`executeRegisteredCustomModel`)
// ---------------------------------------------------------------------------

/**
 * Execute a registered custom model against a canvas node (automatically resolves channel inheritance
 * and adapts output modality when a multi-category omni model is invoked from image/video/audio nodes).
 * Returns the same result shape as `mediaProvider.mjs`:
 * `{ ok, previewUrl, fileUrl, mediaType, model, costUsd, latencyMs, take, error }`.
 */
export async function executeRegisteredCustomModel({
  workspacesBase,
  modelNameOrId,
  node,
  episode,
  project,
  assets = [],
  workspaceDir,
} = {}) {
  const startedAt = Date.now();
  const lookupKey = normalizeString(modelNameOrId || node?.data?.model, '');
  const registry = loadModelRegistry(workspacesBase);
  const channelMap = new Map(registry.channels.map((c) => [c.id, c]));

  const lower = lookupKey.toLowerCase();
  const customModel =
    registry.models.find((m) => m.id === lookupKey) ||
    registry.models.find((m) => m.name === lookupKey) ||
    registry.models.find((m) => m.modelId && m.modelId === lookupKey) ||
    registry.models.find((m) => m.id.toLowerCase() === lower) ||
    registry.models.find((m) => m.name.toLowerCase() === lower) ||
    registry.models.find((m) => m.modelId && m.modelId.toLowerCase() === lower) ||
    null;

  if (!customModel) {
    return {
      ok: false,
      needsProviderConfig: false,
      channel: null,
      provider: 'custom',
      customModelId: null,
      model: lookupKey,
      mediaType: null,
      previewUrl: null,
      fileUrl: null,
      costUsd: 0,
      latencyMs: Date.now() - startedAt,
      take: null,
      error: `未在自定义模型注册表中找到「${lookupKey || '(空)'}」`,
    };
  }

  const effective = resolveEffectiveModelConfig(customModel, channelMap);
  const mediaKind = resolveEffectiveMediaKind(customModel, node);

  if (!workspaceDir) {
    return {
      ok: false,
      needsProviderConfig: false,
      channel: mediaKind,
      provider: `custom:${effective.protocol}`,
      customModelId: customModel.id,
      channelId: customModel.channelId || null,
      channelName: effective.channelName || null,
      model: customModel.name,
      mediaType: mediaKind,
      previewUrl: null,
      fileUrl: null,
      costUsd: 0,
      latencyMs: Date.now() - startedAt,
      take: null,
      error: '缺少 workspaceDir 参数，无法落盘生成产物',
    };
  }

  if (!effective.endpointUrl || !/^https?:\/\//i.test(effective.endpointUrl)) {
    return {
      ok: false,
      needsProviderConfig: true,
      channel: mediaKind,
      provider: `custom:${effective.protocol}`,
      customModelId: customModel.id,
      model: customModel.name,
      mediaType: mediaKind,
      previewUrl: null,
      fileUrl: null,
      costUsd: 0,
      latencyMs: Date.now() - startedAt,
      take: null,
      error: `模型「${customModel.name}」尚未配置有效的提交端点或所属渠道地址`,
    };
  }

  try {
    const ctx = resolveExecutionContext({
      node,
      episode,
      project,
      assets,
      workspaceDir,
      workspacesBase,
      customModel: effective,
      mediaKind,
    });
    const authHeaders = buildAuthHeaders(effective);
    const prefix = `custom_${mediaKind}_${node?.id || 'node'}`;
    let saved = null;

    if (effective.protocol === 'comfyui') {
      saved = await runCustomComfyUi({
        effectiveModel: effective,
        mediaKind,
        ctx,
        authHeaders,
        workspaceDir,
        nodeId: node?.id || 'node',
      });
    } else {
      const submitUrl = resolveSubmitUrl(effective, mediaKind);
      const bodyObj =
        effective.requestTemplateJson && effective.requestTemplateJson.trim()
          ? renderRequestTemplate(effective.requestTemplateJson, ctx)
          : buildDefaultRequestPayload(effective, ctx, mediaKind);

      const submitRes = await fetch(submitUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders,
        },
        body: JSON.stringify(bodyObj),
        signal: AbortSignal.timeout(120_000),
      });

      if (!submitRes.ok) {
        throw new Error(`自定义模型请求失败：${await parseErrorDetail(submitRes)}`);
      }

      const contentType = submitRes.headers.get('content-type') || '';
      const ctLower = contentType.toLowerCase();

      if (
        ctLower.startsWith('image/') ||
        ctLower.startsWith('video/') ||
        ctLower.startsWith('audio/') ||
        ctLower.includes('application/octet-stream')
      ) {
        const buf = Buffer.from(await submitRes.arrayBuffer());
        const ext = guessExtFromContentType(
          ctLower,
          sniffExtFromBuffer(buf, defaultExtForKind(mediaKind))
        );
        saved = saveMediaBuffer(workspaceDir, prefix, buf, ext);
      } else {
        const initialJson = await submitRes.json();

        const directCandidate = extractMediaCandidate(initialJson, effective, mediaKind);
        if (directCandidate) {
          saved = await materializeExtractedResult({
            extracted: directCandidate,
            effectiveModel: effective,
            mediaKind,
            authHeaders,
            workspaceDir,
            prefix,
          });
        }

        if (!saved) {
          const taskIdPaths = [
            ...(effective.taskIdPath ? [effective.taskIdPath] : []),
            'id',
            'task_id',
            'request_id',
            'job_id',
            'data.task_id',
            'data.id',
            'data.request_id',
          ];
          const taskId = extractFirstMatching(initialJson, taskIdPaths);
          const explicitPollUrl = extractFirstMatching(initialJson, [
            'status_url',
            'poll_url',
            'result_url',
            'response_url',
            'urls.get',
            'data.status_url',
            'data.poll_url',
          ]);

          if (!taskId && !explicitPollUrl) {
            throw new Error(
              `模型「${customModel.name}」响应中既未提取到媒体输出（resultUrlPath: ${
                effective.resultUrlPath || '默认'
              }），也未找到可轮询的任务 ID（taskIdPath: ${effective.taskIdPath || '默认'}）`
            );
          }

          let pollUrl;
          if (effective.pollUrlTemplate) {
            pollUrl = effective.pollUrlTemplate
              .replaceAll('{{taskId}}', encodeURIComponent(taskId || ''))
              .replaceAll('{{id}}', encodeURIComponent(taskId || ''))
              .replaceAll('{{model}}', encodeURIComponent(ctx.model || ''));
          } else if (explicitPollUrl && /^https?:\/\//i.test(explicitPollUrl)) {
            pollUrl = explicitPollUrl;
          } else {
            pollUrl = `${trimTrailingSlashes(submitUrl)}/${encodeURIComponent(taskId)}`;
          }

          const deadline = Date.now() + 240_000;
          while (Date.now() < deadline) {
            await sleep(2500);
            const pollRes = await fetch(pollUrl, {
              method: 'GET',
              headers: authHeaders,
              signal: AbortSignal.timeout(15_000),
            });
            if (!pollRes.ok) {
              if (pollRes.status >= 400 && pollRes.status < 500 && pollRes.status !== 404) {
                throw new Error(`异步任务轮询失败：${await parseErrorDetail(pollRes)}`);
              }
              continue;
            }

            const pollCt = (pollRes.headers.get('content-type') || '').toLowerCase();
            if (
              pollCt.startsWith('image/') ||
              pollCt.startsWith('video/') ||
              pollCt.startsWith('audio/') ||
              pollCt.includes('application/octet-stream')
            ) {
              const buf = Buffer.from(await pollRes.arrayBuffer());
              const ext = guessExtFromContentType(
                pollCt,
                sniffExtFromBuffer(buf, defaultExtForKind(mediaKind))
              );
              saved = saveMediaBuffer(workspaceDir, prefix, buf, ext);
              break;
            }

            const pollJson = await pollRes.json();
            const status = String(
              extractFirstMatching(pollJson, [
                'status',
                'state',
                'data.status',
                'data.task_status',
                'task_status',
              ]) || ''
            ).toLowerCase();

            if (['failed', 'error', 'cancelled', 'canceled', 'rejected', 'timeout'].includes(status)) {
              const errMsg =
                extractFirstMatching(pollJson, [
                  'error.message',
                  'error',
                  'message',
                  'data.task_status_msg',
                  'fail_reason',
                  'detail',
                ]) || status;
              throw new Error(`自定义模型异步任务失败：${errMsg}`);
            }

            let readyCandidate = extractMediaCandidate(pollJson, effective, mediaKind);

            if (
              !readyCandidate &&
              ['succeeded', 'completed', 'done', 'finish', 'finished', 'success'].includes(status)
            ) {
              const responseUrl = extractFirstMatching(pollJson, ['response_url', 'result_url', 'output_url']);
              if (responseUrl && /^https?:\/\//i.test(responseUrl) && responseUrl !== pollUrl) {
                const finalRes = await fetch(responseUrl, {
                  method: 'GET',
                  headers: isSameOrigin(responseUrl, effective.endpointUrl) ? authHeaders : {},
                  signal: AbortSignal.timeout(20_000),
                });
                if (finalRes.ok) {
                  const finalJson = await finalRes.json();
                  readyCandidate = extractMediaCandidate(finalJson, effective, mediaKind);
                }
              }
            }

            if (readyCandidate) {
              saved = await materializeExtractedResult({
                extracted: readyCandidate,
                effectiveModel: effective,
                mediaKind,
                authHeaders,
                workspaceDir,
                prefix,
              });
              if (saved) break;
            }

            if (['succeeded', 'completed', 'done', 'finish', 'finished', 'success'].includes(status)) {
              throw new Error(
                `异步任务已完成，但未能从响应路径「${effective.resultUrlPath || '默认'}」提取到媒体 URL 或 base64`
              );
            }
          }

          if (!saved) {
            throw new Error(`自定义模型异步任务轮询超时（taskId: ${taskId || pollUrl}）`);
          }
        }
      }
    }

    const latencyMs = Date.now() - startedAt;
    const completedAt = new Date().toISOString();
    const costUsd =
      mediaKind === 'video' && customModel.unit === 's'
        ? Number((customModel.costPerUnit * ctx.durationSec).toFixed(4))
        : Number(customModel.costPerUnit || 0);

    return {
      ok: true,
      needsProviderConfig: false,
      channel: mediaKind,
      provider: `custom:${effective.protocol}`,
      customModelId: customModel.id,
      channelId: customModel.channelId || null,
      channelName: effective.channelName || null,
      model: customModel.name,
      upstreamModelId: customModel.modelId || customModel.name,
      mediaType: mediaKind,
      fileName: saved.fileName,
      filePath: saved.filePath,
      previewUrl: saved.previewUrl,
      fileUrl: saved.previewUrl,
      sizeBytes: saved.sizeBytes,
      costUsd,
      latencyMs,
      take: {
        id: `take_${Date.now().toString(36)}`,
        label: `${customModel.name}${effective.channelName ? ` · ${effective.channelName}` : ' · custom'}`,
        previewUrl: saved.previewUrl,
        model: customModel.name,
        costUsd,
        createdAt: completedAt,
      },
      error: null,
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    return {
      ok: false,
      needsProviderConfig: false,
      channel: mediaKind,
      provider: `custom:${effective.protocol}`,
      customModelId: customModel.id,
      channelId: customModel.channelId || null,
      channelName: effective.channelName || null,
      model: customModel.name,
      mediaType: mediaKind,
      previewUrl: null,
      fileUrl: null,
      costUsd: 0,
      latencyMs,
      take: null,
      error: err?.message || String(err),
    };
  }
}
