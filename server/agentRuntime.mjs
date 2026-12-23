/**
 * Auteur 4.0 — Native Creative Agent Harness Runtime (`agentRuntime.mjs`)
 *
 * Zero-dependency Node 22 ESM runtime integrating:
 *   - Real token-by-token streaming & reasoning deltas (`agent/providers.mjs`)
 *   - Stable cacheable system prompt + volatile turn context + scratch offloading (`agent/contextEngine.mjs`)
 *   - Schema-validated parallel/sequential tool execution + live Co-pilot suspend/resume (`agent/toolExecutor.mjs`)
 *   - Deterministic audiovisual self-check critic loop (`agent/creativeVerifier.mjs`)
 *   - Model-aware dynamic Director Skills (`directorSkills.mjs`)
 *   - Unified Control Plane parity with external MCP & CLI (`commandService.mjs`)
 */

import fs from 'node:fs';
import path from 'node:path';
import { COMMAND_BY_NAME, COMMAND_CATALOG, executeCommand } from './commandService.mjs';
import { selectDirectorSkills } from './directorSkills.mjs';
import { writeJsonAtomic } from './storage/atomicFs.mjs';
import { decryptSecret, encryptSecret, migrateConfigSecrets } from './storage/secretVault.mjs';
import {
  buildOpenAiUrl,
  buildAnthropicUrl,
  buildGeminiUrl,
  parseErrorDetail,
  isVisionUnsupportedError,
  streamProviderStep,
} from './agent/providers.mjs';
import {
  buildStaticSystemPrompt,
  buildDynamicTurnContext,
  budgetToolResult,
  compactHistoryMessages,
} from './agent/contextEngine.mjs';
import { executeToolBatch } from './agent/toolExecutor.mjs';
import { runCreativeAudit } from './agent/creativeVerifier.mjs';

export const DEFAULT_AGENT_CONFIG = Object.freeze({
  provider: 'local',
  presetName: '本地离线引擎',
  baseUrl: '',
  apiKey: '',
  model: '',
  systemPromptExtra: '',
  temperature: 0.7,
  maxToolRounds: 16,
});

const MAX_VISION_BYTES = 4 * 1024 * 1024;
const VISION_MIME_BY_EXT = Object.freeze({
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
});

const VALID_PROVIDERS = new Set(['local', 'openai_compat', 'anthropic', 'gemini']);

function getConfigPath(workspacesBase) {
  return path.join(workspacesBase, '_agent_config.json');
}

function maskApiKey(key) {
  const raw = String(key || '').trim();
  if (!raw) return '';
  if (raw.length <= 8) return '•'.repeat(raw.length);
  return `${raw.slice(0, 4)}••••${raw.slice(-4)}`;
}

function isLoopbackUrl(url) {
  const s = String(url || '').toLowerCase();
  return s.includes('127.0.0.1') || s.includes('localhost') || s.includes('[::1]');
}

function normalizeConfig(raw = {}) {
  const provider = VALID_PROVIDERS.has(raw.provider) ? raw.provider : DEFAULT_AGENT_CONFIG.provider;
  const tempNum = Number(raw.temperature);
  const roundsNum = Number(raw.maxToolRounds);
  return {
    provider,
    presetName: String(raw.presetName || DEFAULT_AGENT_CONFIG.presetName),
    baseUrl: String(raw.baseUrl || '').trim(),
    apiKey: String(raw.apiKey || '').trim(),
    model: String(raw.model || '').trim(),
    systemPromptExtra: String(raw.systemPromptExtra || ''),
    temperature: Number.isFinite(tempNum) ? Math.max(0, Math.min(2, tempNum)) : DEFAULT_AGENT_CONFIG.temperature,
    maxToolRounds: Number.isFinite(roundsNum)
      ? Math.max(1, Math.min(24, Math.round(roundsNum)))
      : DEFAULT_AGENT_CONFIG.maxToolRounds,
  };
}

/**
 * Load BYOA agent configuration from `<workspacesBase>/_agent_config.json`.
 * Automatically migrates legacy plaintext `apiKey` in-place via OS secret vault
 * and returns a decrypted in-memory config.
 */
export function loadAgentConfig(workspacesBase) {
  const fp = getConfigPath(workspacesBase);
  if (!fs.existsSync(fp)) {
    return { ...DEFAULT_AGENT_CONFIG };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(fp, 'utf8'));
    if (parsed && typeof parsed === 'object') {
      try {
        migrateConfigSecrets(parsed, ['apiKey'], fp);
      } catch {
        // best-effort in-place secret migration
      }
      const decryptedApiKey = decryptSecret(parsed.apiKey || '');
      return normalizeConfig({ ...DEFAULT_AGENT_CONFIG, ...parsed, apiKey: decryptedApiKey });
    }
    return { ...DEFAULT_AGENT_CONFIG };
  } catch {
    return { ...DEFAULT_AGENT_CONFIG };
  }
}

/**
 * Persist BYOA agent configuration patch to `<workspacesBase>/_agent_config.json`.
 * Leaving `apiKey` empty/omitted/masked preserves the existing saved key unless `clearApiKey: true`.
 * Persists `apiKey` encrypted via OS secret vault (`encryptSecret`) + atomic write (`writeJsonAtomic`).
 */
export function saveAgentConfig(workspacesBase, patch = {}) {
  fs.mkdirSync(workspacesBase, { recursive: true });
  const current = loadAgentConfig(workspacesBase);
  const nextRaw = { ...current, ...patch };

  if (patch.clearApiKey === true) {
    nextRaw.apiKey = '';
  } else if (
    patch.apiKey === undefined ||
    patch.apiKey === null ||
    String(patch.apiKey).trim() === '' ||
    String(patch.apiKey).includes('••')
  ) {
    nextRaw.apiKey = current.apiKey;
  } else {
    nextRaw.apiKey = String(patch.apiKey).trim();
  }
  delete nextRaw.clearApiKey;

  const saved = normalizeConfig(nextRaw);
  const persisted = {
    ...saved,
    apiKey: saved.apiKey ? encryptSecret(saved.apiKey) : '',
  };
  writeJsonAtomic(getConfigPath(workspacesBase), persisted);
  return saved;
}

/**
 * Strip raw apiKey and expose safe masked metadata for UI display.
 */
export function sanitizeAgentConfig(cfg) {
  const norm = normalizeConfig(cfg || {});
  const hasApiKey = Boolean(norm.apiKey);
  return {
    provider: norm.provider,
    presetName: norm.presetName,
    baseUrl: norm.baseUrl,
    model: norm.model,
    systemPromptExtra: norm.systemPromptExtra,
    temperature: norm.temperature,
    maxToolRounds: norm.maxToolRounds,
    hasApiKey,
    apiKeyMasked: maskApiKey(norm.apiKey),
  };
}

/**
 * Test live connectivity against the configured LLM provider (15s timeout).
 */
export async function testAgentConnection(config) {
  const cfg = normalizeConfig(config || {});
  if (cfg.provider === 'local') {
    return { ok: true, status: 200, latencyMs: 0, reply: '本地规则引擎就绪', error: null };
  }

  if (!cfg.model) {
    return { ok: false, status: 0, latencyMs: 0, reply: '', error: '请填写模型名称（Model）' };
  }
  if (!cfg.apiKey && !isLoopbackUrl(cfg.baseUrl)) {
    return { ok: false, status: 0, latencyMs: 0, reply: '', error: '请填写 API Key（本地 Ollama/127.0.0.1 可留空）' };
  }

  const startedAt = Date.now();
  const signal = AbortSignal.timeout(15000);

  try {
    if (cfg.provider === 'openai_compat') {
      const url = buildOpenAiUrl(cfg.baseUrl);
      const headers = { 'Content-Type': 'application/json' };
      if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
      const res = await fetch(url, {
        method: 'POST',
        headers,
        signal,
        body: JSON.stringify({
          model: cfg.model,
          messages: [{ role: 'user', content: '请用10个字以内回复：已连接' }],
          max_tokens: 16,
        }),
      });
      const latencyMs = Date.now() - startedAt;
      if (!res.ok) {
        return { ok: false, status: res.status, latencyMs, reply: '', error: await parseErrorDetail(res) };
      }
      const data = await res.json();
      const msg = data?.choices?.[0]?.message;
      const reply = String(msg?.content || msg?.reasoning_content || '连接成功').trim();
      return { ok: true, status: res.status, latencyMs, reply, error: null };
    }

    if (cfg.provider === 'anthropic') {
      const url = buildAnthropicUrl(cfg.baseUrl);
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': cfg.apiKey,
          'anthropic-version': '2023-06-01',
        },
        signal,
        body: JSON.stringify({
          model: cfg.model,
          max_tokens: 32,
          messages: [{ role: 'user', content: '请用10个字以内回复：已连接' }],
        }),
      });
      const latencyMs = Date.now() - startedAt;
      if (!res.ok) {
        return { ok: false, status: res.status, latencyMs, reply: '', error: await parseErrorDetail(res) };
      }
      const data = await res.json();
      const reply =
        (Array.isArray(data?.content) ? data.content : [])
          .filter((b) => b.type === 'text')
          .map((b) => b.text)
          .join('')
          .trim() || '连接成功';
      return { ok: true, status: res.status, latencyMs, reply, error: null };
    }

    if (cfg.provider === 'gemini') {
      const url = buildGeminiUrl(cfg.baseUrl, cfg.model, cfg.apiKey, false);
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: '请用10个字以内回复：已连接' }] }],
          generationConfig: { maxOutputTokens: 32 },
        }),
      });
      const latencyMs = Date.now() - startedAt;
      if (!res.ok) {
        return { ok: false, status: res.status, latencyMs, reply: '', error: await parseErrorDetail(res) };
      }
      const data = await res.json();
      const reply =
        (data?.candidates?.[0]?.content?.parts || [])
          .map((p) => p.text)
          .filter(Boolean)
          .join('')
          .trim() || '连接成功';
      return { ok: true, status: res.status, latencyMs, reply, error: null };
    }

    return { ok: false, status: 0, latencyMs: Date.now() - startedAt, reply: '', error: `未知 Provider: ${cfg.provider}` };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const isTimeout = err?.name === 'TimeoutError' || /aborted|timeout/i.test(String(err?.message || ''));
    return {
      ok: false,
      status: 0,
      latencyMs,
      reply: '',
      error: isTimeout ? '连接超时 (15s)，请检查 Base URL、网络或代理设置' : err?.message || String(err),
    };
  }
}

/**
 * Unified Tool Definitions auto-derived directly from `COMMAND_CATALOG` (OpenAI Function Calling schema).
 * Includes `creative_audit` automatically. Converted on the fly by `providers.mjs` for Anthropic & Gemini.
 */
export const AGENT_TOOL_DEFINITIONS = COMMAND_CATALOG.map((cmd) => ({
  type: 'function',
  function: {
    name: cmd.name,
    description: cmd.description,
    parameters: cmd.inputSchema,
  },
}));

function extractNodePreviewUrl(node, ep) {
  if (!node || typeof node !== 'object') return '';
  const nd = node.data || {};
  const takes = Array.isArray(nd.takeHistory) ? nd.takeHistory : [];
  if (takes.length > 0) {
    const idx = Math.min(Math.max(0, Number(nd.activeTakeIndex ?? takes.length - 1)), takes.length - 1);
    if (takes[idx]?.previewUrl) return String(takes[idx].previewUrl);
  }
  if (nd.previewUrl) return String(nd.previewUrl);
  if (node.previewUrl) return String(node.previewUrl);
  if (node.refId && Array.isArray(ep?.shots)) {
    const shot = ep.shots.find((s) => s.id === node.refId);
    if (shot?.previewUrl) return String(shot.previewUrl);
  }
  return '';
}

function getNodeRecencyMs(node, fallbackIndex) {
  const takes = Array.isArray(node?.data?.takeHistory) ? node.data.takeHistory : [];
  const lastTake = takes[takes.length - 1];
  const ts = lastTake?.createdAt ? Date.parse(lastTake.createdAt) : NaN;
  return Number.isFinite(ts) ? ts : fallbackIndex;
}

function resolveMediaImagePath(previewUrl, workspaceDir) {
  if (!previewUrl || !workspaceDir) return null;
  const cleanUrl = String(previewUrl).trim().split(/[?#]/)[0];
  if (!cleanUrl || /^https?:\/\//i.test(cleanUrl) || /^data:/i.test(cleanUrl)) return null;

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
    // keep raw relName
  }

  const stripped = String(relName || '').replace(/^[\\/]+/, '');
  if (!stripped || /^[a-zA-Z]:/.test(stripped) || path.isAbsolute(stripped)) return null;

  const mediaRoot = path.resolve(workspaceDir, 'media');
  const fullPath = path.resolve(mediaRoot, path.normalize(stripped));
  if (!fullPath.startsWith(mediaRoot + path.sep)) return null;

  const ext = path.extname(fullPath).toLowerCase();
  const mimeType = VISION_MIME_BY_EXT[ext];
  if (!mimeType) return null;

  return { fullPath, mimeType, fileName: path.basename(fullPath) };
}

/**
 * Collect up to `maxImages` real raster images (.png/.jpg/.jpeg/.webp, <= 4MB each)
 * from `selectedNodes` first, then the most recent visual nodes (`image`/`shot`/`stage3d`/`asset`)
 * in `workspaceDir/media/`, encoded as base64 for multimodal LLM input.
 */
export function collectCanvasVisionImages({
  ep,
  selectedNodes = [],
  workspaceDir = '',
  maxImages = 3,
} = {}) {
  const limit = Math.max(0, Math.min(6, Number(maxImages) || 3));
  if (!workspaceDir || limit === 0) return [];

  const allNodes = Array.isArray(ep?.canvasNodes) ? ep.canvasNodes : [];
  const selectedList = Array.isArray(selectedNodes) ? selectedNodes.filter(Boolean) : [];
  const selectedIds = new Set(selectedList.map((n) => n.id));

  const visualPriorityTypes = new Set(['image', 'shot', 'stage3d', 'asset']);
  const restVisual = allNodes
    .map((n, idx) => ({ node: n, idx }))
    .filter(({ node }) => !selectedIds.has(node.id) && visualPriorityTypes.has(node.type))
    .sort((a, b) => getNodeRecencyMs(b.node, b.idx) - getNodeRecencyMs(a.node, a.idx))
    .map(({ node }) => node);

  const candidates = [...selectedList, ...restVisual];
  const seenPaths = new Set();
  const collected = [];

  for (const node of candidates) {
    if (collected.length >= limit) break;
    const previewUrl = extractNodePreviewUrl(node, ep);
    const resolved = resolveMediaImagePath(previewUrl, workspaceDir);
    if (!resolved || seenPaths.has(resolved.fullPath)) continue;

    try {
      if (!fs.existsSync(resolved.fullPath)) continue;
      const stat = fs.statSync(resolved.fullPath);
      if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_VISION_BYTES) continue;
      const base64 = fs.readFileSync(resolved.fullPath).toString('base64');
      seenPaths.add(resolved.fullPath);
      collected.push({
        nodeId: node.id,
        title: String(node.title || node.id),
        type: String(node.type || 'image'),
        fileName: resolved.fileName,
        mimeType: resolved.mimeType,
        sizeBytes: stat.size,
        base64,
        dataUrl: `data:${resolved.mimeType};base64,${base64}`,
      });
    } catch {
      // skip unreadable image silently
    }
  }

  return collected;
}

function collectActiveModelNames(ep, state, cfg, mediaProvidersSummary) {
  const models = [];
  if (Array.isArray(ep?.canvasNodes)) {
    for (const n of ep.canvasNodes) {
      if (n?.data?.model) models.push(String(n.data.model));
      else if (n?.model) models.push(String(n.model));
    }
  }
  const prov = state?.providers;
  if (prov && typeof prov === 'object') {
    for (const val of Object.values(prov)) {
      if (typeof val === 'string' && val.trim()) models.push(val.trim());
      else if (val && typeof val === 'object' && typeof val.model === 'string' && val.model.trim()) {
        models.push(val.model.trim());
      }
    }
  }
  if (mediaProvidersSummary && typeof mediaProvidersSummary === 'object') {
    if (mediaProvidersSummary.image?.model) models.push(String(mediaProvidersSummary.image.model));
    if (mediaProvidersSummary.video?.model) models.push(String(mediaProvidersSummary.video.model));
    if (mediaProvidersSummary.audio?.model) models.push(String(mediaProvidersSummary.audio.model));
  }
  if (cfg?.model) models.push(String(cfg.model));
  return [...new Set(models.filter(Boolean))];
}

function createAbortError(message = 'Aborted') {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

/**
 * Run a single user turn through the configured BYOA LLM with:
 *   - Real token-by-token streaming + reasoning deltas (`streamProviderStep`)
 *   - Stable cacheable system prompt prefix + dynamic turn context + tool output scratch offloading
 *   - Parallel read-only / sequential mutating tool batching with live Co-pilot suspend/resume
 *   - Deterministic audiovisual self-check critic loop (`runCreativeAudit`)
 *   - Clean AbortSignal cancellation
 * Or fall back cleanly to the local handler when `provider === 'local'` or unconfigured.
 */
export async function runDirectorAgentTurn({
  prompt,
  selectedNodeIds = [],
  history = [],
  config,
  state,
  getActiveEpisode,
  helpers = {},
  commandCtx = null,
  fallbackLocalHandler,
  onProgress = null,
  signal = null,
  suspendOnApproval = true,
  enableAutoAudit = true,
}) {
  const emitProgress = (evt) => {
    if (typeof onProgress !== 'function') return;
    try {
      onProgress({ ts: Date.now(), ...evt });
    } catch {
      // never fail execution on progress listener errors
    }
  };

  const cfg = normalizeConfig(config || {});
  const shouldUseLocal =
    cfg.provider === 'local' ||
    !cfg.model ||
    (!cfg.apiKey && !isLoopbackUrl(cfg.baseUrl));

  if (shouldUseLocal) {
    if (typeof fallbackLocalHandler === 'function') {
      const localRes = await fallbackLocalHandler(prompt, selectedNodeIds, { onProgress: emitProgress });
      if (localRes && typeof localRes === 'object' && ('reply' in localRes || 'traces' in localRes)) {
        return {
          reply: String(localRes.reply || ''),
          reasoning: String(localRes.reasoning || ''),
          traces: Array.isArray(localRes.traces) ? localRes.traces : [],
          providerUsed: 'local',
          modelUsed: localRes.modelUsed || 'Auteur Local Smart Director',
          toolRounds: Number(localRes.toolRounds || 0),
          visionCount: Number(localRes.visionCount || 0),
          mutated: Boolean(localRes.mutated ?? (localRes.traces && localRes.traces.length > 0)),
          audit: localRes.audit || null,
          aborted: false,
          error: null,
        };
      }
      return {
        reply: typeof localRes === 'string' ? localRes : '',
        reasoning: '',
        traces: [],
        providerUsed: 'local',
        modelUsed: 'Auteur Local Smart Director',
        toolRounds: 0,
        visionCount: 0,
        mutated: false,
        audit: null,
        aborted: false,
        error: null,
        rawResult: localRes,
      };
    }
    return {
      reply: '当前处于本地离线模式，且未提供本地规则处理器。请点击右上角引擎标签接入你自己的 AI 模型（OpenAI / Claude / Gemini / DeepSeek / Ollama）。',
      reasoning: '',
      traces: [],
      providerUsed: 'local',
      modelUsed: 'Auteur Local Rules',
      toolRounds: 0,
      visionCount: 0,
      mutated: false,
      audit: null,
      aborted: false,
      error: null,
    };
  }

  const resolvedState = typeof commandCtx?.getState === 'function' ? commandCtx.getState() : (commandCtx?.state || state);
  const resolvedGetEp = commandCtx?.getActiveEpisode || getActiveEpisode;
  const ep = typeof resolvedGetEp === 'function' ? resolvedGetEp() : null;
  const selectedNodes = (ep?.canvasNodes || []).filter((n) =>
    (Array.isArray(selectedNodeIds) ? selectedNodeIds : []).includes(n.id)
  );
  const workspaceDir = commandCtx?.workspaceDir || resolvedState?.project?.workspaceDir || '';
  const cleanUserPrompt = String(prompt || '').trim();
  const turnId = `turn_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

  // Collect real canvas images for native multimodal vision input
  const visionImages = collectCanvasVisionImages({
    ep,
    selectedNodes,
    workspaceDir,
    maxImages: 3,
  });
  let activeVisionCount = visionImages.length;

  if (activeVisionCount > 0) {
    emitProgress({
      id: 'vision_collect',
      type: 'vision',
      phase: 'vision',
      round: 0,
      visionCount: activeVisionCount,
      images: visionImages.map((img) => ({ nodeId: img.nodeId, title: img.title, fileName: img.fileName })),
      summary: `已视觉读取 ${activeVisionCount} 张画布画面（${visionImages.map((i) => i.title).join('、')}）`,
      status: 'ok',
    });
  }

  // Dynamic model-aware Director Skills & split cacheable/volatile system prompts
  const lens = resolvedState?.project?.workspaceLens || resolvedState?.project?.formatType || 'free_canvas';
  const activeModels = collectActiveModelNames(ep, resolvedState, cfg, commandCtx?.mediaProviders || null);
  const skillPack = selectDirectorSkills({
    lens,
    prompt: cleanUserPrompt,
    enabledWorkspaceSkills: resolvedState?.skills || [],
    activeModels,
  });

  const staticSystemPrompt = buildStaticSystemPrompt({
    config: cfg,
    skillSection: skillPack.promptSection,
  });
  let dynamicSystemPrompt = buildDynamicTurnContext({
    state: resolvedState,
    ep,
    selectedNodes,
    mediaProvidersSummary: commandCtx?.mediaProviders || null,
    visionImages,
  });

  const recentHistory = compactHistoryMessages(history, {
    maxRecentMessages: 8,
    maxMessageChars: 1800,
    maxTotalChars: 14000,
  });
  const lastHist = recentHistory[recentHistory.length - 1];
  const historyForLlm =
    lastHist && lastHist.role === 'user' && lastHist.content === cleanUserPrompt
      ? recentHistory.slice(0, -1)
      : recentHistory;

  const traces = [];
  let undoPushed = false;
  let anyMutated = false;
  let anyCreativeMutation = false;
  let autoAuditRepairs = 0;
  let lastAudit = null;
  let accumulatedReply = '';
  let accumulatedReasoning = '';

  const basePushUndo = commandCtx?.pushUndo || helpers.pushUndo;
  const ensureUndoPushed = () => {
    if (!undoPushed) {
      undoPushed = true;
      basePushUndo?.();
    }
  };

  // Build unified command context (merges explicit commandCtx and legacy helpers seamlessly)
  const unifiedCtx = {
    ...helpers,
    ...(commandCtx || {}),
    actor: 'agent',
    state: resolvedState,
    getState: commandCtx?.getState || (() => resolvedState),
    getActiveEpisode: resolvedGetEp,
    pushUndo: ensureUndoPushed,
    flushWorkspace: commandCtx?.flushWorkspace || helpers.flushWorkspace,
    broadcastState: commandCtx?.broadcastState || helpers.broadcastState,
  };

  const maxRounds = cfg.maxToolRounds || DEFAULT_AGENT_CONFIG.maxToolRounds;
  let finalReply = '';
  let roundsExecuted = 0;

  const userTextWithVision =
    activeVisionCount > 0
      ? `${cleanUserPrompt}\n\n[系统已附加 ${activeVisionCount} 张当前画布图像：${visionImages.map((v, i) => `图${i + 1}=${v.title}(${v.nodeId})`).join('；')}]`
      : cleanUserPrompt;

  // Build OpenAI-compatible message list (system prompt is prepended by `streamProviderStep`)
  const openAiUserContent =
    activeVisionCount > 0
      ? [
          { type: 'text', text: userTextWithVision },
          ...visionImages.map((img) => ({
            type: 'image_url',
            image_url: { url: img.dataUrl },
          })),
        ]
      : cleanUserPrompt;

  const openAiMessages = [
    ...historyForLlm,
    { role: 'user', content: openAiUserContent },
  ];
  const openAiUserMsgIdx = openAiMessages.length - 1;

  // Build Anthropic message list (with optional native vision blocks)
  const anthropicMessages = [];
  for (const h of historyForLlm) {
    if (anthropicMessages.length === 0 && h.role !== 'user') continue;
    const prev = anthropicMessages[anthropicMessages.length - 1];
    if (prev && prev.role === h.role) {
      prev.content = `${prev.content}\n${h.content}`;
    } else {
      anthropicMessages.push({ role: h.role, content: h.content });
    }
  }
  const lastAnth = anthropicMessages[anthropicMessages.length - 1];
  const anthMergedText =
    lastAnth && lastAnth.role === 'user' ? `${lastAnth.content}\n${userTextWithVision}` : userTextWithVision;
  const anthPlainText =
    lastAnth && lastAnth.role === 'user' ? `${lastAnth.content}\n${cleanUserPrompt}` : cleanUserPrompt;
  const anthUserContent =
    activeVisionCount > 0
      ? [
          ...visionImages.map((img) => ({
            type: 'image',
            source: { type: 'base64', media_type: img.mimeType, data: img.base64 },
          })),
          { type: 'text', text: anthMergedText },
        ]
      : anthPlainText;

  if (lastAnth && lastAnth.role === 'user') {
    lastAnth.content = anthUserContent;
  } else {
    anthropicMessages.push({ role: 'user', content: anthUserContent });
  }
  const anthropicUserMsgIdx = anthropicMessages.length - 1;

  // Build Gemini contents list (with optional native inlineData blocks)
  const geminiContents = [];
  for (const h of historyForLlm) {
    const role = h.role === 'assistant' ? 'model' : 'user';
    if (geminiContents.length === 0 && role !== 'user') continue;
    const prev = geminiContents[geminiContents.length - 1];
    if (prev && prev.role === role) {
      prev.parts.push({ text: h.content });
    } else {
      geminiContents.push({ role, parts: [{ text: h.content }] });
    }
  }
  const gemNewParts =
    activeVisionCount > 0
      ? [
          { text: userTextWithVision },
          ...visionImages.map((img) => ({
            inlineData: { mimeType: img.mimeType, data: img.base64 },
          })),
        ]
      : [{ text: cleanUserPrompt }];
  const lastGem = geminiContents[geminiContents.length - 1];
  let geminiUserPartsPrefixLen = 0;
  if (lastGem && lastGem.role === 'user') {
    geminiUserPartsPrefixLen = lastGem.parts.length;
    lastGem.parts.push(...gemNewParts);
  } else {
    geminiContents.push({ role: 'user', parts: gemNewParts });
  }
  const geminiUserMsgIdx = geminiContents.length - 1;

  const getProviderMessages = () => {
    if (cfg.provider === 'openai_compat') return openAiMessages;
    if (cfg.provider === 'anthropic') return anthropicMessages;
    if (cfg.provider === 'gemini') return geminiContents;
    throw new Error(`不支持的 Provider: ${cfg.provider}`);
  };

  try {
    for (let round = 1; round <= maxRounds; round++) {
      if (signal?.aborted) throw createAbortError();
      roundsExecuted = round;

      emitProgress({
        id: `round_${round}_thinking`,
        type: 'thinking',
        phase: 'thinking',
        round,
        maxRounds,
        visionCount: activeVisionCount,
        summary:
          round === 1
            ? `第 ${round} 轮 · 分析创作意图与画布拓扑（${cfg.model}）…`
            : `第 ${round} 轮 · 综合工具结果继续导演编排…`,
        status: 'running',
      });

      let roundStreamedText = '';
      let roundReasoningStarted = false;

      const runStreamStep = () =>
        streamProviderStep({
          cfg,
          staticSystemPrompt,
          dynamicSystemPrompt,
          messages: getProviderMessages(),
          tools: AGENT_TOOL_DEFINITIONS,
          signal,
          idleTimeoutMs: 60000,
          onTextDelta: (chunk) => {
            roundStreamedText += chunk;
            accumulatedReply = roundStreamedText;
            emitProgress({
              id: 'stream_reply',
              type: 'delta',
              phase: 'delta',
              round,
              delta: chunk,
              visionCount: activeVisionCount,
              summary: '正在生成导演回复…',
              status: 'running',
            });
          },
          onReasoningDelta: (chunk) => {
            if (!roundReasoningStarted && accumulatedReasoning) {
              accumulatedReasoning += '\n\n';
            }
            roundReasoningStarted = true;
            accumulatedReasoning += chunk;
            emitProgress({
              id: 'stream_reasoning',
              type: 'reasoning_delta',
              phase: 'reasoning',
              round,
              reasoningDelta: chunk,
              visionCount: activeVisionCount,
              summary: '正在推演导演思路…',
              status: 'running',
            });
          },
          onToolCallDelta: (tcEvt) => {
            if (tcEvt?.isStart && tcEvt?.name) {
              emitProgress({
                id: `r${round}_plan_${tcEvt.index}_${tcEvt.name}`,
                type: 'tool_plan',
                phase: 'tool_plan',
                round,
                tool: tcEvt.name,
                visionCount: activeVisionCount,
                summary: `准备调用 ${tcEvt.name}…`,
                status: 'running',
              });
            }
          },
        });

      let step;
      try {
        step = await runStreamStep();
      } catch (stepErr) {
        // Automatic one-time downgrade to text-only if upstream LLM rejects multimodal image blocks
        if (round === 1 && activeVisionCount > 0 && isVisionUnsupportedError(stepErr)) {
          activeVisionCount = 0;
          openAiMessages[openAiUserMsgIdx] = { role: 'user', content: cleanUserPrompt };
          anthropicMessages[anthropicUserMsgIdx] = { role: 'user', content: anthPlainText };
          const gemMsg = geminiContents[geminiUserMsgIdx];
          if (gemMsg && Array.isArray(gemMsg.parts)) {
            gemMsg.parts = [...gemMsg.parts.slice(0, geminiUserPartsPrefixLen), { text: cleanUserPrompt }];
          }
          dynamicSystemPrompt = buildDynamicTurnContext({
            state: resolvedState,
            ep,
            selectedNodes,
            mediaProvidersSummary: commandCtx?.mediaProviders || null,
            visionImages: [],
          });
          roundStreamedText = '';
          roundReasoningStarted = false;
          emitProgress({
            id: 'vision_fallback',
            type: 'vision',
            phase: 'vision_fallback',
            round,
            visionCount: 0,
            summary: '当前模型暂不支持图片输入，已自动降级为纯文本模式继续',
            status: 'ok',
          });
          step = await runStreamStep();
        } else {
          throw stepErr;
        }
      }

      if (!roundReasoningStarted && step.reasoning) {
        accumulatedReasoning = accumulatedReasoning
          ? `${accumulatedReasoning}\n\n${step.reasoning}`
          : step.reasoning;
      }

      emitProgress({
        id: `round_${round}_thinking`,
        type: 'thinking',
        phase: 'thinking',
        round,
        maxRounds,
        visionCount: activeVisionCount,
        summary:
          step.toolCalls && step.toolCalls.length > 0
            ? `第 ${round} 轮规划完成 · 准备执行 ${step.toolCalls.length} 项工具操作`
            : `第 ${round} 轮思考完成 · 正在输出导演总结`,
        status: 'ok',
      });

      if (!step.toolCalls || step.toolCalls.length === 0) {
        // Phase 2 Critic Self-Check Loop
        if (enableAutoAudit && anyCreativeMutation && autoAuditRepairs < 2) {
          const latestState =
            typeof unifiedCtx.getState === 'function' ? unifiedCtx.getState() : resolvedState;
          const latestEp = typeof resolvedGetEp === 'function' ? resolvedGetEp() : ep;
          const audit = runCreativeAudit({
            state: latestState,
            ep: latestEp,
            workspaceDir,
          });
          lastAudit = audit;
          emitProgress({
            id: 'creative_audit',
            type: 'audit',
            phase: 'audit',
            round,
            audit: {
              ok: audit.ok,
              score: audit.score,
              errorCount: audit.errorCount,
              warningCount: audit.warningCount,
            },
            summary: audit.ok
              ? `视听确定性自检通过 (${audit.score}/100)`
              : `视听自检发现 ${audit.errorCount} 项错误，自动进入自修…`,
            status: audit.ok ? 'ok' : 'error',
          });

          if (!audit.ok && round < maxRounds) {
            autoAuditRepairs += 1;
            const repairInstruction = [
              '【系统视听确定性自检未通过，请先自动修复以下错误再结束汇报】',
              audit.summaryForAgent,
              '请立即调用对应画布/分镜/资产工具精准修复上述 ERROR 项（严格遵守锁定保护，勿触碰 locked 实体），修复完成后再给出最终总结。',
            ].join('\n\n');

            if (cfg.provider === 'openai_compat') {
              openAiMessages.push({
                role: 'assistant',
                content: step.text || '（已完成初步编排）',
              });
              openAiMessages.push({
                role: 'user',
                content: repairInstruction,
              });
            } else if (cfg.provider === 'anthropic') {
              const assistBlocks =
                Array.isArray(step.rawBlocks) && step.rawBlocks.length > 0
                  ? step.rawBlocks
                  : [{ type: 'text', text: step.text || '（已完成初步编排）' }];
              anthropicMessages.push({ role: 'assistant', content: assistBlocks });
              anthropicMessages.push({ role: 'user', content: repairInstruction });
            } else if (cfg.provider === 'gemini') {
              const modelParts =
                Array.isArray(step.rawParts) && step.rawParts.length > 0
                  ? step.rawParts
                  : [{ text: step.text || '（已完成初步编排）' }];
              geminiContents.push({ role: 'model', parts: modelParts });
              geminiContents.push({ role: 'user', parts: [{ text: repairInstruction }] });
            }

            continue;
          }
        }

        finalReply = step.text || accumulatedReply || '已完成当前导演编排。';
        break;
      }

      if (cfg.provider === 'openai_compat') {
        openAiMessages.push({
          role: 'assistant',
          content: step.rawMessage?.content ?? null,
          tool_calls: step.rawMessage?.tool_calls,
        });
      } else if (cfg.provider === 'anthropic') {
        anthropicMessages.push({ role: 'assistant', content: step.rawBlocks });
      } else if (cfg.provider === 'gemini') {
        geminiContents.push({ role: 'model', parts: step.rawParts });
      }

      const batch = await executeToolBatch({
        toolCalls: step.toolCalls,
        round,
        catalogByName: COMMAND_BY_NAME,
        executeCommand,
        unifiedCtx,
        signal,
        suspendOnApproval,
        onEvent: (evt) => emitProgress({ visionCount: activeVisionCount, ...evt }),
      });

      traces.push(...batch.traces);
      if (batch.anyMutated) anyMutated = true;
      if (batch.anyCreativeMutation) anyCreativeMutation = true;

      if (signal?.aborted) throw createAbortError();

      const budgetedResults = batch.results.map((r) => {
        const budgeted = budgetToolResult({
          toolName: r.name,
          result: r.result,
          workspaceDir,
          turnId,
          maxChars: 4200,
        });
        return {
          ...r,
          budgetedPayload: budgeted.payload,
          budgetedSerialized: budgeted.serialized,
        };
      });

      if (cfg.provider === 'openai_compat') {
        for (const r of budgetedResults) {
          openAiMessages.push({
            role: 'tool',
            tool_call_id: r.id,
            name: r.name,
            content: r.budgetedSerialized,
          });
        }
      } else if (cfg.provider === 'anthropic') {
        anthropicMessages.push({
          role: 'user',
          content: budgetedResults.map((r) => ({
            type: 'tool_result',
            tool_use_id: r.id,
            content: r.budgetedSerialized,
            is_error: r.status === 'error' || r.status === 'blocked' || r.status === 'rejected',
          })),
        });
      } else if (cfg.provider === 'gemini') {
        geminiContents.push({
          role: 'user',
          parts: budgetedResults.map((r) => ({
            functionResponse: {
              name: r.name,
              response: { result: r.budgetedPayload },
            },
          })),
        });
      }

      if (round === maxRounds) {
        if (enableAutoAudit && anyCreativeMutation && !lastAudit) {
          const latestState =
            typeof unifiedCtx.getState === 'function' ? unifiedCtx.getState() : resolvedState;
          const latestEp = typeof resolvedGetEp === 'function' ? resolvedGetEp() : ep;
          lastAudit = runCreativeAudit({ state: latestState, ep: latestEp, workspaceDir });
          emitProgress({
            id: 'creative_audit',
            type: 'audit',
            phase: 'audit',
            round,
            audit: {
              ok: lastAudit.ok,
              score: lastAudit.score,
              errorCount: lastAudit.errorCount,
              warningCount: lastAudit.warningCount,
            },
            summary: lastAudit.ok
              ? `视听确定性自检通过 (${lastAudit.score}/100)`
              : `视听自检发现 ${lastAudit.errorCount} 项错误（已达最大轮次上限）`,
            status: lastAudit.ok ? 'ok' : 'error',
          });
        }
        finalReply =
          step.text ||
          `已完成 **${traces.length}** 步工作区操作（达到单轮最大工具步数上限 ${maxRounds} 轮），所有变更已实时落盘并保留 Undo 快照。`;
      }
    }

    emitProgress({
      id: 'turn_done',
      type: 'done',
      phase: 'done',
      round: roundsExecuted,
      visionCount: activeVisionCount,
      providerUsed: cfg.provider,
      modelUsed: cfg.model,
      audit: lastAudit
        ? {
            ok: lastAudit.ok,
            score: lastAudit.score,
            errorCount: lastAudit.errorCount,
            warningCount: lastAudit.warningCount,
          }
        : null,
      summary: '导演编排完成',
      status: 'ok',
    });

    return {
      reply: finalReply || accumulatedReply || '已完成当前操作。',
      reasoning: accumulatedReasoning,
      traces,
      providerUsed: cfg.provider,
      modelUsed: cfg.model,
      toolRounds: roundsExecuted,
      visionCount: activeVisionCount,
      mutated: anyMutated,
      audit: lastAudit,
      aborted: false,
      error: null,
    };
  } catch (err) {
    if (err?.name === 'AbortError' || signal?.aborted) {
      emitProgress({
        id: 'turn_aborted',
        type: 'aborted',
        phase: 'aborted',
        round: roundsExecuted,
        visionCount: activeVisionCount,
        summary: '已按你的指令停止生成',
        status: 'ok',
      });
      return {
        reply: accumulatedReply || '已停止生成。',
        reasoning: accumulatedReasoning,
        traces,
        providerUsed: cfg.provider,
        modelUsed: cfg.model,
        toolRounds: roundsExecuted,
        visionCount: activeVisionCount,
        mutated: anyMutated,
        audit: lastAudit,
        aborted: true,
        error: null,
      };
    }

    const isTimeout = err?.name === 'TimeoutError' || /timeout/i.test(String(err?.message || ''));
    const errMsg = isTimeout
      ? '上游 LLM 响应空闲超时（60s），请检查网络代理或切换更快的模型。'
      : err?.message || String(err);

    traces.push({
      tool: 'llm_runtime',
      status: 'error',
      summary: `${cfg.presetName || cfg.provider} (${cfg.model}) 调用失败：${errMsg.slice(0, 140)}`,
    });

    emitProgress({
      id: 'turn_error',
      type: 'error',
      phase: 'error',
      round: roundsExecuted,
      visionCount: activeVisionCount,
      summary: `模型调用失败：${errMsg.slice(0, 140)}`,
      error: errMsg,
      status: 'error',
    });

    const partialNote = anyMutated
      ? '\n\n注：出错前已执行的画布/工程修改已保留，你可以随时点顶部撤销回退。'
      : '';

    return {
      reply: `**模型调用未完成**（${cfg.presetName || cfg.provider} · \`${cfg.model}\`）\n\n原因：${errMsg}\n\n请点击面板右上角的引擎胶囊检查 API Key、Base URL 与网络连通性，或切回「本地离线引擎」继续。${partialNote}`,
      reasoning: accumulatedReasoning,
      traces,
      providerUsed: cfg.provider,
      modelUsed: cfg.model,
      toolRounds: roundsExecuted,
      visionCount: activeVisionCount,
      mutated: anyMutated,
      audit: lastAudit,
      aborted: false,
      error: errMsg,
    };
  }
}
