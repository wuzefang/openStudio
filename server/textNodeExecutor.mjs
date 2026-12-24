/**
 * Auteur — Canvas Text / Script / Director Node Executor (`textNodeExecutor.mjs`)
 *
 * Zero-dependency Node 22 ESM runtime for executing `text`, `script`, and `director`
 * canvas nodes with real Local AI (Ollama / LM Studio / vLLM) and BYOA LLM models
 * (OpenAI-compatible, Anthropic Claude, Google Gemini) — including multimodal Vision
 * support for `img2prompt` from upstream image/shot/asset/stage3d nodes.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { loadAgentConfig } from './agentRuntime.mjs';
import { loadModelRegistry } from './customModelRegistry.mjs';
import {
  parseLocalCliAgentId,
  pickDefaultLocalCliAgent,
  runLocalCliAgentText,
} from './localCliAgents.mjs';

export const TEXT_LIKE_NODE_TYPES = Object.freeze(['text', 'script', 'director']);

export const TEXT_NODE_MODES = Object.freeze([
  'llm_polish',
  'img2prompt',
  'script_breakdown',
  'director_plan',
  'passthrough',
]);

export const TEXT_NODE_MODE_LABELS = Object.freeze({
  llm_polish: 'LLM 润色扩写',
  img2prompt: '图片反推提示词',
  script_breakdown: '剧本拆解分镜',
  director_plan: 'AI 导演规划',
  passthrough: '纯文本直通',
});

const VALID_TEXT_TYPES = new Set(TEXT_LIKE_NODE_TYPES);
const VALID_MODES = new Set(TEXT_NODE_MODES);
const VISUAL_NODE_TYPES = new Set(['image', 'shot', 'asset', 'stage3d']);
const MAX_VISION_BYTES = 6 * 1024 * 1024;
const MAX_VISION_IMAGES = 4;
const LLM_TIMEOUT_MS = 60_000;

const VISION_MIME_BY_EXT = Object.freeze({
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
});

const NEEDS_PROVIDER_CONFIG_ERROR =
  '尚未配置文本/本地 AI 模型：请在「连接中心 → AI 模型 / 模型网关」填入本地 Ollama (http://127.0.0.1:11434/v1) 或任意 LLM API Key，或将节点模式切为「纯文本直通」。';

export function isTextLikeNodeType(type) {
  return VALID_TEXT_TYPES.has(String(type || '').toLowerCase());
}

export function resolveTextNodeMode(node) {
  const explicit = String(node?.data?.mode || '').trim();
  if (VALID_MODES.has(explicit)) return explicit;
  const type = String(node?.type || '').toLowerCase();
  if (type === 'script') return 'script_breakdown';
  if (type === 'director') return 'director_plan';
  return 'llm_polish';
}

function isLoopbackUrl(url) {
  const s = String(url || '').toLowerCase();
  return s.includes('127.0.0.1') || s.includes('localhost') || s.includes('[::1]');
}

function trimTrailingSlashes(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

function escapeRegExp(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isMaskedPlaceholder(value) {
  return typeof value === 'string' && value.includes('••');
}

function extractNodePreviewUrl(node, episode, assets) {
  if (!node || typeof node !== 'object') return '';
  const nd = node.data || {};
  const takes = Array.isArray(nd.takeHistory) ? nd.takeHistory : [];
  if (takes.length > 0) {
    const idx = Math.min(Math.max(0, Number(nd.activeTakeIndex ?? takes.length - 1)), takes.length - 1);
    if (takes[idx]?.previewUrl) return String(takes[idx].previewUrl);
  }
  if (nd.previewUrl) return String(nd.previewUrl);
  if (node.previewUrl) return String(node.previewUrl);
  if (node.refId) {
    const shots = Array.isArray(episode?.shots) ? episode.shots : [];
    const shot = shots.find((s) => s.id === node.refId);
    if (shot?.previewUrl) return String(shot.previewUrl);
    const asset = (Array.isArray(assets) ? assets : []).find((a) => a.id === node.refId);
    if (asset?.previewUrl) return String(asset.previewUrl);
  }
  return '';
}

function loadPreviewAsVisionImage(previewUrl, workspaceDir, meta = {}) {
  const raw = String(previewUrl || '').trim();
  if (!raw) return null;

  // Support already-encoded raster data URLs
  const dataMatch = raw.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,(.+)$/i);
  if (dataMatch) {
    const mimeType = dataMatch[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : dataMatch[1].toLowerCase();
    const base64 = dataMatch[2].replace(/\s+/g, '');
    if (!base64) return null;
    const estBytes = Math.floor((base64.length * 3) / 4);
    if (estBytes > MAX_VISION_BYTES) return null;
    return {
      nodeId: meta.nodeId || '',
      title: String(meta.title || meta.nodeId || '参考图'),
      type: String(meta.type || 'image'),
      fileName: meta.fileName || 'inline_image',
      mimeType,
      base64,
      dataUrl: `data:${mimeType};base64,${base64}`,
    };
  }

  if (!workspaceDir || /^https?:\/\//i.test(raw)) return null;
  const cleanUrl = raw.split(/[?#]/)[0];

  let relName = '';
  if (cleanUrl.startsWith('/media/')) {
    relName = cleanUrl.slice('/media/'.length);
  } else if (cleanUrl.startsWith('media/')) {
    relName = cleanUrl.slice('media/'.length);
  } else if (/^\/project-media\/[^/]+\/(.+)$/.test(cleanUrl)) {
    relName = cleanUrl.replace(/^\/project-media\/[^/]+\//, '');
  } else if (!cleanUrl.includes('/') && !cleanUrl.includes('\\')) {
    relName = cleanUrl;
  } else {
    return null;
  }

  try {
    relName = decodeURIComponent(relName);
  } catch {
    // keep raw relative name
  }

  const mediaRoot = path.resolve(workspaceDir, 'media');
  const safeRel = path.normalize(relName).replace(/^(\.\.(\/|\\|$))+/, '');
  const fullPath = path.resolve(mediaRoot, safeRel);
  if (!fullPath.startsWith(mediaRoot)) return null;

  const ext = path.extname(fullPath).toLowerCase();
  const mimeType = VISION_MIME_BY_EXT[ext];
  if (!mimeType) return null;

  try {
    if (!fs.existsSync(fullPath)) return null;
    const stat = fs.statSync(fullPath);
    if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_VISION_BYTES) return null;
    const base64 = fs.readFileSync(fullPath).toString('base64');
    return {
      nodeId: meta.nodeId || '',
      title: String(meta.title || meta.nodeId || path.basename(fullPath)),
      type: String(meta.type || 'image'),
      fileName: path.basename(fullPath),
      localPath: fullPath,
      mimeType,
      base64,
      dataUrl: `data:${mimeType};base64,${base64}`,
    };
  } catch {
    return null;
  }
}

function parseMentionedAssets(text, assets) {
  const src = String(text || '');
  const list = Array.isArray(assets) ? assets : [];
  if (!src || list.length === 0) return [];

  const seenIds = new Set();
  const sorted = [...list].sort((a, b) => String(b?.name || '').length - String(a?.name || '').length);
  for (const a of sorted) {
    if (!a?.name || seenIds.has(a.id)) continue;
    const re = new RegExp(`@${escapeRegExp(a.name)}(?=$|[\\s,，。、;；:：!！?？(（)\\]）】])`);
    if (re.test(src)) {
      seenIds.add(a.id);
    }
  }
  return list.filter((a) => seenIds.has(a.id));
}

function gatherUpstreamContext({ node, episode, state, workspaceDir, mode }) {
  const edges = Array.isArray(episode?.canvasEdges) ? episode.canvasEdges : [];
  const nodes = Array.isArray(episode?.canvasNodes) ? episode.canvasNodes : [];
  const assets = Array.isArray(state?.assets) ? state.assets : [];
  const nodeById = new Map(nodes.map((n) => [n.id, n]));

  const incomingIds = [];
  const seenIn = new Set();
  for (const edge of edges) {
    if (!edge) continue;
    const tgt = edge.to || edge.target;
    const src = edge.from || edge.source;
    if (tgt === node.id && src && src !== node.id && !seenIn.has(src)) {
      seenIn.add(src);
      incomingIds.push(src);
    }
  }

  const upstreamTexts = [];
  const upstreamImages = [];
  const seenImageKeys = new Set();

  for (const srcId of incomingIds) {
    const srcNode = nodeById.get(srcId);
    if (!srcNode) continue;

    if (isTextLikeNodeType(srcNode.type)) {
      const content = String(
        srcNode.data?.outputText || srcNode.data?.prompt || srcNode.data?.text || ''
      ).trim();
      if (content) {
        upstreamTexts.push({
          nodeId: srcNode.id,
          type: srcNode.type,
          title: String(srcNode.title || srcNode.id),
          text: content,
        });
      }
      continue;
    }

    if (VISUAL_NODE_TYPES.has(srcNode.type)) {
      const previewUrl = extractNodePreviewUrl(srcNode, episode, assets);
      if (previewUrl && upstreamImages.length < MAX_VISION_IMAGES) {
        const img = loadPreviewAsVisionImage(previewUrl, workspaceDir, {
          nodeId: srcNode.id,
          title: srcNode.title || srcNode.id,
          type: srcNode.type,
        });
        const dedupKey = img ? `${img.fileName}:${img.base64.slice(0, 48)}` : '';
        if (img && !seenImageKeys.has(dedupKey)) {
          seenImageKeys.add(dedupKey);
          upstreamImages.push(img);
        }
      }
      const visualNote = String(srcNode.data?.prompt || '').trim();
      if (visualNote) {
        upstreamTexts.push({
          nodeId: srcNode.id,
          type: srcNode.type,
          title: String(srcNode.title || srcNode.id),
          text: `[上游画面节点提示词] ${visualNote}`,
        });
      }
    }
  }

  const ownPrompt = String(node?.data?.prompt || node?.data?.text || '').trim();
  const combinedSourceText = [
    ...upstreamTexts.map((u) => u.text),
    ownPrompt,
  ]
    .filter(Boolean)
    .join('\n\n');

  const referencedAssets = parseMentionedAssets(combinedSourceText, assets);

  // In img2prompt mode, if no upstream visual node image is connected, allow referenced @asset preview image as fallback
  if (mode === 'img2prompt' && upstreamImages.length === 0 && referencedAssets.length > 0) {
    for (const a of referencedAssets) {
      if (upstreamImages.length >= MAX_VISION_IMAGES) break;
      if (!a.previewUrl) continue;
      const img = loadPreviewAsVisionImage(a.previewUrl, workspaceDir, {
        nodeId: a.id,
        title: `@${a.name}`,
        type: 'asset',
      });
      if (img) upstreamImages.push(img);
    }
  }

  return {
    ownPrompt,
    upstreamTexts,
    upstreamImages,
    referencedAssets,
    combinedPrompt: combinedSourceText || String(node?.title || '').trim(),
  };
}

function detectWireProtocol(endpointUrl, authHeaderName = '') {
  const lowerUrl = String(endpointUrl || '').toLowerCase();
  const lowerAuth = String(authHeaderName || '').toLowerCase();
  if (lowerUrl.includes('anthropic.com') || /\/messages(\?|$)/i.test(lowerUrl) || lowerAuth === 'x-api-key') {
    return 'anthropic';
  }
  if (lowerUrl.includes('generativelanguage.googleapis.com') || /:generatecontent/i.test(lowerUrl)) {
    return 'gemini';
  }
  return 'openai_compat';
}

function resolveEffectiveCustomModel(model, channelMap) {
  if (!model || typeof model !== 'object') return null;
  if (model.enabled === false) return null;

  const ch = model.channelId && channelMap ? channelMap.get(model.channelId) || null : null;
  if (ch && ch.enabled === false) return null;

  const rawEndpoint = String(model.endpointUrl || '').trim();
  const chBase = String(ch?.baseUrl || '').trim();
  let endpointUrl = rawEndpoint;
  if (!endpointUrl && chBase) {
    endpointUrl = chBase;
  } else if (endpointUrl && !/^https?:\/\//i.test(endpointUrl) && chBase) {
    endpointUrl = `${trimTrailingSlashes(chBase)}/${endpointUrl.replace(/^\/+/, '')}`;
  }

  if (!endpointUrl || !/^https?:\/\//i.test(endpointUrl)) return null;

  const ownKey = String(model.apiKey || '').trim();
  const chKey = String(ch?.apiKey || '').trim();
  const apiKey = (!isMaskedPlaceholder(ownKey) ? ownKey : '') || (!isMaskedPlaceholder(chKey) ? chKey : '');

  if (!apiKey && !isLoopbackUrl(endpointUrl)) return null;

  const authHeaderName =
    String(model.authHeaderName || '').trim() ||
    String(ch?.authHeaderName || '').trim() ||
    'Authorization';

  let authPrefix;
  if (ownKey && model.authPrefix !== undefined && model.authPrefix !== null) {
    authPrefix = String(model.authPrefix);
  } else if (!ownKey && ch && ch.authPrefix !== undefined && ch.authPrefix !== null) {
    authPrefix = String(ch.authPrefix);
  } else if (model.authPrefix !== undefined && model.authPrefix !== null && model.authPrefix !== '') {
    authPrefix = String(model.authPrefix);
  } else {
    authPrefix = authHeaderName.toLowerCase() === 'authorization' ? 'Bearer ' : '';
  }

  const wireProtocol = detectWireProtocol(endpointUrl, authHeaderName);
  const upstreamModel = String(model.modelId || model.name || '').trim();
  if (!upstreamModel) return null;

  return {
    source: 'custom_registry',
    wireProtocol,
    baseUrl: endpointUrl,
    apiKey,
    authHeaderName,
    authPrefix,
    model: upstreamModel,
    displayModel: String(model.name || upstreamModel),
    providerName: ch?.name || (isLoopbackUrl(endpointUrl) ? '本地 AI 模型' : '自定义模型'),
    temperature: 0.7,
    costPerUnit: Number(model.costPerUnit || 0) || 0,
  };
}

function findMatchingCustomModel(models, needle) {
  const target = String(needle || '').trim();
  if (!target || !Array.isArray(models) || models.length === 0) return null;
  const exact =
    models.find((m) => m && (m.id === target || m.name === target || (m.modelId && m.modelId === target))) || null;
  if (exact) return exact;
  const lower = target.toLowerCase();
  return (
    models.find(
      (m) =>
        m &&
        (String(m.id || '').toLowerCase() === lower ||
          String(m.name || '').toLowerCase() === lower ||
          (m.modelId && String(m.modelId).toLowerCase() === lower))
    ) || null
  );
}

function isLlmCategoryModel(m) {
  if (!m || typeof m !== 'object') return false;
  const kind = String(m.kind || '').toLowerCase();
  if (kind === 'llm' || kind === 'text' || kind === 'agent' || kind === 'chat') return true;
  if (Array.isArray(m.categories)) {
    const cats = m.categories.map((c) => String(c || '').toLowerCase());
    if (cats.some((c) => ['llm', 'text', 'agent', 'chat', 'reasoning'].includes(c))) return true;
  }
  return false;
}

function resolveLlmTarget({ node, state, workspacesBase, customModelRegistry, agentConfig }) {
  const registry =
    customModelRegistry && typeof customModelRegistry === 'object' && Array.isArray(customModelRegistry.models)
      ? customModelRegistry
      : workspacesBase
        ? loadModelRegistry(workspacesBase)
        : { channels: [], models: [], defaults: {} };

  const channels = Array.isArray(registry.channels) ? registry.channels : [];
  const models = Array.isArray(registry.models) ? registry.models : [];
  const channelMap = new Map(channels.filter((c) => c?.id).map((c) => [c.id, c]));

  const requestedModel = String(node?.data?.model || '').trim();
  const hasExplicitModel =
    Boolean(requestedModel) &&
    requestedModel !== '__agent_default__' &&
    requestedModel.toLowerCase() !== 'default';

  // 1. Check explicit node.data.model in customModelRegistry first
  if (hasExplicitModel) {
    const matched = findMatchingCustomModel(models, requestedModel);
    const effective = resolveEffectiveCustomModel(matched, channelMap);
    if (effective) return effective;
  }

  // 2. Fall back to workspace agentConfig (BYOA / local Ollama / LM Studio in Connect Hub)
  const cfg =
    agentConfig && typeof agentConfig === 'object' && 'provider' in agentConfig
      ? agentConfig
      : workspacesBase
        ? loadAgentConfig(workspacesBase)
        : null;

  if (cfg && cfg.provider && cfg.provider !== 'local') {
    const cfgModel = String(cfg.model || '').trim();
    const cfgBaseUrl = String(cfg.baseUrl || '').trim();
    const cfgApiKey = !isMaskedPlaceholder(cfg.apiKey) ? String(cfg.apiKey || '').trim() : '';
    const isLocalEndpoint = isLoopbackUrl(cfgBaseUrl);
    if (cfgModel && (cfgApiKey || isLocalEndpoint)) {
      const wireProtocol =
        cfg.provider === 'anthropic' || cfg.provider === 'gemini' ? cfg.provider : 'openai_compat';
      return {
        source: 'agent_config',
        wireProtocol,
        baseUrl: cfgBaseUrl,
        apiKey: cfgApiKey,
        authHeaderName: wireProtocol === 'anthropic' ? 'x-api-key' : 'Authorization',
        authPrefix: wireProtocol === 'anthropic' ? '' : 'Bearer ',
        model: cfgModel,
        displayModel: cfgModel,
        providerName: cfg.presetName || (isLocalEndpoint ? '本地 AI (Ollama/LM Studio)' : cfg.provider),
        temperature: Number.isFinite(Number(cfg.temperature)) ? Number(cfg.temperature) : 0.7,
        costPerUnit: 0,
      };
    }
  }

  // 3. Fall back to customModelRegistry default LLM or any enabled usable LLM custom model
  const defaultLlmRef = String(registry?.defaults?.llm || registry?.defaults?.text || '').trim();
  if (defaultLlmRef) {
    const matchedDefault = findMatchingCustomModel(models, defaultLlmRef);
    const effectiveDefault = resolveEffectiveCustomModel(matchedDefault, channelMap);
    if (effectiveDefault) return effectiveDefault;
  }
  for (const m of models) {
    if (!isLlmCategoryModel(m)) continue;
    const effective = resolveEffectiveCustomModel(m, channelMap);
    if (effective) return effective;
  }

  // 4. Final fallback: workspace state.providers LLM config (only if unmasked or local loopback)
  const prov = state?.providers;
  if (prov && typeof prov === 'object') {
    const pUrl = String(prov.llmBaseUrl || '').trim();
    const pModel = String(prov.llmModel || '').trim();
    const pKey = !isMaskedPlaceholder(prov.llmApiKey) ? String(prov.llmApiKey || '').trim() : '';
    if (pUrl && pModel && (pKey || isLoopbackUrl(pUrl))) {
      const wireProtocol = detectWireProtocol(pUrl);
      return {
        source: 'workspace_providers',
        wireProtocol,
        baseUrl: pUrl,
        apiKey: pKey,
        authHeaderName: wireProtocol === 'anthropic' ? 'x-api-key' : 'Authorization',
        authPrefix: wireProtocol === 'anthropic' ? '' : 'Bearer ',
        model: pModel,
        displayModel: pModel,
        providerName: isLoopbackUrl(pUrl) ? '本地 AI 模型' : '模型网关',
        temperature: 0.7,
        costPerUnit: 0,
      };
    }
  }

  return null;
}

function buildAuthHeaderMap(target) {
  const headers = {};
  const apiKey = String(target?.apiKey || '').trim();
  if (!apiKey) return headers;
  const headerName = String(target?.authHeaderName || '').trim() || 'Authorization';
  let prefix =
    target?.authPrefix !== undefined && target?.authPrefix !== null
      ? String(target.authPrefix)
      : headerName.toLowerCase() === 'authorization'
        ? 'Bearer '
        : '';
  if (/^(Bearer|Token|Basic|Key|ApiKey)$/i.test(prefix)) {
    prefix = `${prefix} `;
  }
  headers[headerName] = `${prefix}${apiKey}`;
  return headers;
}

function buildOpenAiChatUrl(baseUrl) {
  const clean = trimTrailingSlashes(baseUrl || 'https://api.openai.com/v1');
  if (/\/chat\/completions$/i.test(clean)) return clean;
  return `${clean}/chat/completions`;
}

function buildAnthropicMessagesUrl(baseUrl) {
  const clean = trimTrailingSlashes(baseUrl || 'https://api.anthropic.com/v1');
  if (/\/messages$/i.test(clean)) return clean;
  return `${clean}/messages`;
}

function buildGeminiGenerateUrl(baseUrl, model, apiKey) {
  const clean = trimTrailingSlashes(baseUrl || 'https://generativelanguage.googleapis.com/v1beta');
  const keyParam = apiKey ? `key=${encodeURIComponent(apiKey)}` : '';
  if (/:generatecontent/i.test(clean)) {
    if (!keyParam || /[?&]key=/i.test(clean)) return clean;
    return `${clean}${clean.includes('?') ? '&' : '?'}${keyParam}`;
  }
  const safeModel = encodeURIComponent(String(model || 'gemini-3.8-flash').trim());
  const endpoint = `${clean}/models/${safeModel}:generateContent`;
  if (!keyParam) return endpoint;
  return `${endpoint}${endpoint.includes('?') ? '&' : '?'}${keyParam}`;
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
    return `HTTP ${res.status}: ${String(msg).slice(0, 280)}`;
  } catch {
    return `HTTP ${res.status}: ${rawText.slice(0, 280) || res.statusText || '请求失败'}`;
  }
}

function isVisionUnsupportedError(err) {
  const msg = String(err?.message || err || '');
  const isClientStatus = /\b(400|422)\b|invalid_request/i.test(msg);
  const mentionsVision =
    /image|vision|multimodal|image_url|inlinedata|inline_data|media_type|does not support|not supported|unknown variant/i.test(
      msg
    );
  return isClientStatus && mentionsVision;
}

async function invokeLlmCompletion({ target, systemPrompt, userPrompt, images = [], temperature = 0.7 }) {
  const signal = AbortSignal.timeout(LLM_TIMEOUT_MS);
  const useImages = Array.isArray(images) && images.length > 0;
  const temp = Number.isFinite(Number(temperature)) ? Math.max(0, Math.min(2, Number(temperature))) : 0.7;

  if (target.wireProtocol === 'anthropic') {
    const url = buildAnthropicMessagesUrl(target.baseUrl);
    const headers = {
      'Content-Type': 'application/json',
      'anthropic-version': '2023-06-01',
      ...buildAuthHeaderMap({
        ...target,
        authHeaderName: target.authHeaderName || 'x-api-key',
        authPrefix: target.authHeaderName?.toLowerCase() === 'authorization' ? target.authPrefix : '',
      }),
    };
    const content = useImages
      ? [
          ...images.map((img) => ({
            type: 'image',
            source: { type: 'base64', media_type: img.mimeType, data: img.base64 },
          })),
          { type: 'text', text: userPrompt },
        ]
      : userPrompt;

    const res = await fetch(url, {
      method: 'POST',
      headers,
      signal,
      body: JSON.stringify({
        model: target.model,
        max_tokens: 4096,
        temperature: Math.min(1, temp),
        system: systemPrompt,
        messages: [{ role: 'user', content }],
      }),
    });
    if (!res.ok) throw new Error(await parseErrorDetail(res));
    const data = await res.json();
    const blocks = Array.isArray(data?.content) ? data.content : [];
    const text = blocks
      .filter((b) => b?.type === 'text')
      .map((b) => b.text)
      .join('\n')
      .trim();
    return text;
  }

  if (target.wireProtocol === 'gemini') {
    const url = buildGeminiGenerateUrl(target.baseUrl, target.model, target.apiKey);
    const parts = useImages
      ? [
          { text: userPrompt },
          ...images.map((img) => ({
            inlineData: { mimeType: img.mimeType, data: img.base64 },
          })),
        ]
      : [{ text: userPrompt }];

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts }],
        generationConfig: { temperature: temp, maxOutputTokens: 4096 },
      }),
    });
    if (!res.ok) throw new Error(await parseErrorDetail(res));
    const data = await res.json();
    const respParts = data?.candidates?.[0]?.content?.parts || [];
    return respParts
      .filter((p) => typeof p?.text === 'string')
      .map((p) => p.text)
      .join('')
      .trim();
  }

  // Default: OpenAI-compatible (Ollama, LM Studio, vLLM, DeepSeek, OpenAI, OpenRouter, etc.)
  const url = buildOpenAiChatUrl(target.baseUrl);
  const headers = {
    'Content-Type': 'application/json',
    ...buildAuthHeaderMap(target),
  };
  const userContent = useImages
    ? [
        { type: 'text', text: userPrompt },
        ...images.map((img) => ({
          type: 'image_url',
          image_url: { url: img.dataUrl },
        })),
      ]
    : userPrompt;

  const body = {
    model: target.model,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userContent },
    ],
  };
  if (!/^o[134]/i.test(target.model)) {
    body.temperature = temp;
  }

  const res = await fetch(url, {
    method: 'POST',
    headers,
    signal,
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(await parseErrorDetail(res));
  const data = await res.json();
  const msg = data?.choices?.[0]?.message || {};
  if (typeof msg.content === 'string' && msg.content.trim()) {
    return msg.content.trim();
  }
  if (Array.isArray(msg.content)) {
    const joined = msg.content
      .map((c) => (typeof c === 'string' ? c : c?.text || ''))
      .join('')
      .trim();
    if (joined) return joined;
  }
  if (typeof msg.reasoning_content === 'string' && msg.reasoning_content.trim()) {
    return msg.reasoning_content.trim();
  }
  return '';
}

function buildContextSections({ node, episode, state, ctx }) {
  const project = state?.project || {};
  const bible = state?.bible || {};
  const styleBible = String(
    episode?.consistencyLock?.locked && episode?.consistencyLock?.stylePrompt
      ? episode.consistencyLock.stylePrompt
      : project.styleBible || bible.visualBible || ''
  ).trim();

  const sections = [];
  sections.push(
    `[项目背景]\n片名：《${project.title || '未命名项目'}》 | 画幅：${node?.data?.aspectRatio || project.aspectRatio || '16:9'}${project.genre ? ` | 题材：${project.genre}` : ''}${styleBible ? `\n视觉风格圣经：${styleBible}` : ''}`
  );

  if (ctx.referencedAssets.length > 0) {
    sections.push(
      '[已引用项目资产（请保持外貌/造型/场景设定一致）]\n' +
        ctx.referencedAssets
          .map(
            (a) =>
              `- @${a.name}（${a.kind || 'asset'}${a.role ? ` · ${a.role}` : ''}）：${a.visualAnchor || a.summary || '无补充设定'}`
          )
          .join('\n')
    );
  }

  if (ctx.upstreamTexts.length > 0) {
    sections.push(
      '[上游连入节点文本上下文]\n' +
        ctx.upstreamTexts.map((u, i) => `${i + 1}. [${u.type}] ${u.title}：\n${u.text}`).join('\n\n')
    );
  }

  if (ctx.upstreamImages.length > 0) {
    sections.push(
      `[上游连入视觉参考图（共 ${ctx.upstreamImages.length} 张）]\n` +
        ctx.upstreamImages.map((img, i) => `- 图 ${i + 1}：${img.title} (${img.type}, ${img.fileName})`).join('\n')
    );
  }

  if (ctx.ownPrompt) {
    sections.push(`[当前节点输入内容 / 指令]\n${ctx.ownPrompt}`);
  }

  return sections.join('\n\n');
}

function buildPromptsForMode({ mode, node, episode, state, ctx }) {
  const contextBlock = buildContextSections({ node, episode, state, ctx });

  if (mode === 'img2prompt') {
    return {
      temperature: 0.45,
      systemPrompt: [
        '你是顶级电影摄影指导与 AIGC 提示词反推专家。',
        '请仔细观察附带的上游参考图，精准提取：主体外貌与服装细节、动作与神态、景别与构图法则、镜头焦段与景深、光线方向与色温对比、材质质感与电影级调色氛围。',
        '直接输出一段可直接用于下游文生图 / 图生视频的高精度电影级提示词（中文为主，必要时附关键电影摄影术语），不要输出客套开场白或 Markdown 标题。',
      ].join('\n'),
      userPrompt:
        contextBlock +
        '\n\n请基于以上参考画面（并融合节点指令与 @资产设定）反推一段高质量、可直接落图执行的视觉提示词。',
    };
  }

  if (mode === 'script_breakdown') {
    return {
      temperature: 0.6,
      systemPrompt: [
        '你是资深影视与精品短剧分镜导演。你的任务是将输入的剧本、故事大纲或场景拆解为可执行、节奏紧凑的分镜脚本列表。',
        '严格只返回一个 JSON 对象（不要包含多余解释），格式如下：',
        '{',
        '  "summary": "一句简短场次核心戏剧概述",',
        '  "shots": [',
        '    {',
        '      "index": 1,',
        '      "title": "简短镜头标题（6-12字）",',
        '      "scene": "场次/场景名",',
        '      "camera": "景别与运镜（如：特写 · 缓慢推镜）",',
        '      "visualPrompt": "可直接用于下游生图/生视频的画面视觉提示词（含主体动作、光影、氛围，保留 @资产名）",',
        '      "dialogue": "角色台词或旁白（无台词留空字符串）",',
        '      "durationSec": 3',
        '    }',
        '  ]',
        '}',
        '要求：拆出 3 到 8 个连贯镜头，单镜时长 2~6 秒，具备明确情绪起承转合与视觉锚点。',
      ].join('\n'),
      userPrompt: contextBlock + '\n\n请将上述内容拆解为结构化分镜 JSON。',
    };
  }

  if (mode === 'director_plan') {
    return {
      temperature: 0.65,
      systemPrompt: [
        '你是 Auteur 首席 AI 导演搭子（Director Co-pilot）。',
        '请基于输入剧本、上游上下文与项目资产，输出一份紧凑、可直接执行的导演策划方案，包含：',
        '1. 场次节奏与情绪曲线（含开篇强钩子与转折点）',
        '2. 机位调度与镜头语言（景别组合、运镜节奏、光影氛围）',
        '3. 资产一致性绑定方案（如何复用 @角色 / @场景 锚点）',
        '4. 下游画布工作流建议（图片 / 视频 / 音频节点衔接要点）',
        '表达克制精炼、电影工业水准，直接输出内容，无需客套。',
      ].join('\n'),
      userPrompt: contextBlock + '\n\n请输出本节点的导演规划方案。',
    };
  }

  // Default: 'llm_polish'
  return {
    temperature: 0.72,
    systemPrompt: [
      '你是资深电影视觉总监与 AIGC 提示词精修专家。',
      '请将用户输入的草稿、灵感或上游文本上下文，润色扩写为画面感极强、可直接驱动下游图片/视频/音频模型的电影级提示词或创作文案。',
      '规则：',
      '- 保留输入中的 @资产名 引用标记；',
      '- 补充具体的景别构图、光线方向、色彩基调、主体微表情/动作与摄影材质；',
      '- 若输入明显为旁白/对白/配乐需求，则按对应文案形态精修；',
      '- 直接输出最终成品文本，不附加"以下是润色结果"等废话。',
    ].join('\n'),
    userPrompt: contextBlock + '\n\n请直接输出润色扩写后的最终文本。',
  };
}

function tryExtractJson(rawText) {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) return null;

  // 1. Direct parse
  try {
    return JSON.parse(trimmed);
  } catch {
    // continue
  }

  // 2. Code fence extraction
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    try {
      return JSON.parse(fenceMatch[1].trim());
    } catch {
      // continue
    }
  }

  // 3. Outermost {...} or [...] slice
  const firstObj = trimmed.indexOf('{');
  const lastObj = trimmed.lastIndexOf('}');
  if (firstObj !== -1 && lastObj > firstObj) {
    try {
      return JSON.parse(trimmed.slice(firstObj, lastObj + 1));
    } catch {
      // continue
    }
  }

  const firstArr = trimmed.indexOf('[');
  const lastArr = trimmed.lastIndexOf(']');
  if (firstArr !== -1 && lastArr > firstArr) {
    try {
      return JSON.parse(trimmed.slice(firstArr, lastArr + 1));
    } catch {
      // continue
    }
  }

  return null;
}

function parseScriptBreakdownResponse(rawText, nodeId) {
  const parsed = tryExtractJson(rawText);
  const rawShots = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.shots)
      ? parsed.shots
      : Array.isArray(parsed?.scriptShots)
        ? parsed.scriptShots
        : [];

  if (rawShots.length === 0) {
    return {
      scriptShots: [],
      outputText: String(rawText || '').trim(),
    };
  }

  const stamp = Date.now().toString(36);
  const scriptShots = rawShots
    .filter((s) => s && typeof s === 'object')
    .map((s, idx) => {
      const durNum = Number(s.durationSec ?? s.duration ?? 3);
      const durationSec = Number.isFinite(durNum) && durNum > 0 ? Math.min(30, Math.max(1, Math.round(durNum))) : 3;
      const index = Number.isFinite(Number(s.index)) && Number(s.index) > 0 ? Math.round(Number(s.index)) : idx + 1;
      return {
        id: String(s.id || `ss_${nodeId || 'n'}_${stamp}_${idx + 1}`),
        index,
        title: String(s.title || s.name || `镜头 ${index}`).trim(),
        scene: String(s.scene || s.location || '').trim(),
        camera: String(s.camera || s.cameraMove || s.framing || '').trim(),
        visualPrompt: String(s.visualPrompt || s.prompt || s.visual || '').trim(),
        dialogue: String(s.dialogue || s.lines || '').trim(),
        durationSec,
      };
    });

  const summary = typeof parsed?.summary === 'string' ? parsed.summary.trim() : '';
  const formattedLines = [];
  if (summary) formattedLines.push(`【场次概述】${summary}`);
  for (const s of scriptShots) {
    const header = `#${s.index} ${s.title}${s.camera ? ` · ${s.camera}` : ''} (${s.durationSec}s)`;
    const parts = [header];
    if (s.scene) parts.push(`  场景：${s.scene}`);
    if (s.visualPrompt) parts.push(`  画面：${s.visualPrompt}`);
    if (s.dialogue) parts.push(`  台词：${s.dialogue}`);
    formattedLines.push(parts.join('\n'));
  }

  return {
    scriptShots,
    outputText: formattedLines.join('\n\n'),
  };
}

async function executeWithLocalCliAgent({ agentId, mode, node, episode, state, ctx, startedAt }) {
  const { systemPrompt, userPrompt } = buildPromptsForMode({
    mode,
    node,
    episode,
    state,
    ctx,
  });

  const localImagePaths = ctx.upstreamImages
    .map((img) => img?.localPath)
    .filter((p) => typeof p === 'string' && p.length > 0);

  const cliRes = await runLocalCliAgentText({
    agentId,
    prompt: userPrompt,
    instructions: systemPrompt,
    localImagePaths,
  });

  if (!cliRes?.ok) {
    return {
      ok: false,
      needsProviderConfig: false,
      mode,
      usedModel: `local-agent:${agentId}`,
      providerName: '本地 Coding Agent',
      latencyMs: Date.now() - startedAt,
      error: cliRes?.error || `本地 Coding Agent (${agentId}) 执行失败`,
    };
  }

  const rawReply = String(cliRes.text || '').trim();
  if (!rawReply) {
    return {
      ok: false,
      needsProviderConfig: false,
      mode,
      usedModel: cliRes.usedModel || `local-agent:${agentId}`,
      providerName: '本地 Coding Agent',
      latencyMs: Date.now() - startedAt,
      error: `本地 Agent「${cliRes.usedModel || agentId}」返回了空内容，请重试或更换模型。`,
    };
  }

  let outputText = rawReply;
  let scriptShots;
  if (mode === 'script_breakdown') {
    const parsed = parseScriptBreakdownResponse(rawReply, node.id);
    outputText = parsed.outputText || rawReply;
    scriptShots = parsed.scriptShots;
  }

  const createdAt = new Date().toISOString();
  const takeId = `take_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
  const modeLabel = TEXT_NODE_MODE_LABELS[mode] || mode;
  const visionCount = agentId === 'codex' ? localImagePaths.length : 0;

  return {
    ok: true,
    mode,
    outputText,
    ...(scriptShots !== undefined ? { scriptShots } : {}),
    usedModel: cliRes.usedModel,
    model: cliRes.model,
    providerName: '本地 Coding Agent',
    provider: 'local_cli_agent',
    costUsd: 0,
    latencyMs: Date.now() - startedAt,
    visionCount,
    take: {
      id: takeId,
      label: `${cliRes.usedModel} · ${modeLabel}`,
      previewUrl: '',
      outputText,
      model: cliRes.model,
      costUsd: 0,
      createdAt,
    },
  };
}

/**
 * Execute a `text`, `script`, or `director` canvas node via passthrough or real Local/BYOA LLM.
 */
export async function executeTextLikeCanvasNode({
  node,
  episode,
  state,
  workspaceDir = '',
  workspacesBase = '',
  customModelRegistry = null,
  agentConfig = null,
} = {}) {
  const startedAt = Date.now();
  const nodeType = String(node?.type || '').toLowerCase();
  if (!isTextLikeNodeType(nodeType)) {
    return {
      ok: false,
      needsProviderConfig: false,
      error: `不支持的文本类节点类型：${node?.type || 'unknown'}`,
    };
  }

  const mode = resolveTextNodeMode(node);
  const ctx = gatherUpstreamContext({ node, episode, state, workspaceDir, mode });

  // 1. Zero-LLM passthrough mode
  if (mode === 'passthrough') {
    const outputText = ctx.combinedPrompt;
    const createdAt = new Date().toISOString();
    const takeId = `take_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
    return {
      ok: true,
      mode,
      outputText,
      usedModel: 'passthrough',
      model: 'passthrough',
      providerName: '纯文本直通',
      provider: 'passthrough',
      costUsd: 0,
      latencyMs: Date.now() - startedAt,
      take: {
        id: takeId,
        label: '纯文本直通',
        previewUrl: '',
        outputText,
        model: 'passthrough',
        costUsd: 0,
        createdAt,
      },
    };
  }

  // 2. Validate img2prompt has at least one upstream raster image
  if (mode === 'img2prompt' && ctx.upstreamImages.length === 0) {
    return {
      ok: false,
      needsProviderConfig: false,
      mode,
      error:
        '「图片反推提示词」模式需要先在左侧连入至少一张包含 PNG/JPG/WEBP 画面的图片、分镜、资产或 3D 导演台节点。',
    };
  }

  // 3. Validate non-empty input for text-only modes
  if (!ctx.ownPrompt && ctx.upstreamTexts.length === 0 && ctx.upstreamImages.length === 0) {
    return {
      ok: false,
      needsProviderConfig: false,
      mode,
      error: '请先在节点中输入提示词/剧本内容，或在左侧连入上游文本/图片节点后再执行。',
    };
  }

  // 3.5. Explicit local Coding Agent CLI selection (`local-agent:claude`, `local-agent:codex`, etc.)
  const explicitLocalAgentId = parseLocalCliAgentId(node?.data?.model);
  if (explicitLocalAgentId) {
    return executeWithLocalCliAgent({
      agentId: explicitLocalAgentId,
      mode,
      node,
      episode,
      state,
      ctx,
      startedAt,
    });
  }

  // 4. Resolve Local AI / BYOA LLM target
  const target = resolveLlmTarget({
    node,
    state,
    workspacesBase,
    customModelRegistry,
    agentConfig,
  });

  if (!target) {
    const defaultLocalAgent = pickDefaultLocalCliAgent();
    if (defaultLocalAgent) {
      return executeWithLocalCliAgent({
        agentId: defaultLocalAgent.id,
        mode,
        node,
        episode,
        state,
        ctx,
        startedAt,
      });
    }
    return {
      ok: false,
      needsProviderConfig: true,
      mode,
      error: NEEDS_PROVIDER_CONFIG_ERROR,
    };
  }

  // 5. Build prompts and invoke real LLM (with 60s timeout + graceful vision downgrade)
  const { systemPrompt, userPrompt, temperature } = buildPromptsForMode({
    mode,
    node,
    episode,
    state,
    ctx,
  });

  let usedImages = ctx.upstreamImages;
  let rawReply = '';
  try {
    try {
      rawReply = await invokeLlmCompletion({
        target,
        systemPrompt,
        userPrompt,
        images: usedImages,
        temperature: target.temperature ?? temperature,
      });
    } catch (callErr) {
      if (usedImages.length > 0 && isVisionUnsupportedError(callErr)) {
        if (mode === 'img2prompt') {
          return {
            ok: false,
            needsProviderConfig: false,
            mode,
            usedModel: target.displayModel,
            providerName: target.providerName,
            error: `当前模型「${target.displayModel}」暂不支持图片视觉输入，请切换支持 Vision 的模型（如本地 Ollama qwen2.5vl / llava，或 Gemini / GPT-4o / Claude）后再试。`,
          };
        }
        // Gracefully downgrade non-img2prompt modes to text-only
        usedImages = [];
        rawReply = await invokeLlmCompletion({
          target,
          systemPrompt,
          userPrompt,
          images: [],
          temperature: target.temperature ?? temperature,
        });
      } else {
        throw callErr;
      }
    }
  } catch (err) {
    const isTimeout = err?.name === 'TimeoutError' || /aborted|timeout/i.test(String(err?.message || ''));
    const detail = isTimeout
      ? `LLM 请求超时（60s，模型 ${target.displayModel}），请检查本地 Ollama/LM Studio 服务状态或网络代理。`
      : err?.message || String(err);
    return {
      ok: false,
      needsProviderConfig: false,
      mode,
      usedModel: target.displayModel,
      providerName: target.providerName,
      latencyMs: Date.now() - startedAt,
      error: detail,
    };
  }

  if (!rawReply) {
    return {
      ok: false,
      needsProviderConfig: false,
      mode,
      usedModel: target.displayModel,
      providerName: target.providerName,
      latencyMs: Date.now() - startedAt,
      error: `模型「${target.displayModel}」返回了空内容，请重试或更换模型。`,
    };
  }

  let outputText = rawReply;
  let scriptShots;
  if (mode === 'script_breakdown') {
    const parsed = parseScriptBreakdownResponse(rawReply, node.id);
    outputText = parsed.outputText || rawReply;
    scriptShots = parsed.scriptShots;
  }

  const createdAt = new Date().toISOString();
  const costUsd = Number(target.costPerUnit || 0) || 0;
  const takeId = `take_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
  const modeLabel = TEXT_NODE_MODE_LABELS[mode] || mode;

  return {
    ok: true,
    mode,
    outputText,
    ...(scriptShots !== undefined ? { scriptShots } : {}),
    usedModel: target.displayModel,
    model: target.displayModel,
    providerName: target.providerName,
    provider: target.providerName,
    costUsd,
    latencyMs: Date.now() - startedAt,
    visionCount: usedImages.length,
    take: {
      id: takeId,
      label: `${target.displayModel} · ${modeLabel}`,
      previewUrl: '',
      outputText,
      model: target.displayModel,
      costUsd,
      createdAt,
    },
  };
}
