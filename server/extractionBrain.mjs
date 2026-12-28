/**
 * OpenStudio — Unified Dual-Track Extraction Brain (`server/extractionBrain.mjs`)
 *
 * Executes structured JSON extraction steps across:
 *   - `api`: BYOK LLM provider via `callSingleTurnVision` (with 1-time JSON repair retry)
 *   - `cli`: Installed local Coding Agent CLI via `runLocalCliAgentText`
 *   - `offline`: Explicit deterministic local mode (never silently hides AI errors!)
 *   - `auto`: Prefers configured BYOK API -> installed local CLI (if explicit connector) -> offline only when unconfigured
 *
 * Zero third-party dependencies. Pure Node 22 ESM.
 */

import { callSingleTurnVision } from './agent/providers.mjs';
import { pickDefaultLocalCliAgent, runLocalCliAgentText } from './localCliAgents.mjs';

function isLoopbackUrl(url) {
  const s = String(url || '').toLowerCase();
  return s.includes('127.0.0.1') || s.includes('localhost') || s.includes('[::1]');
}

export function hasConfiguredApiLlm(agentConfig) {
  if (!agentConfig || typeof agentConfig !== 'object') return false;
  if (!agentConfig.provider || agentConfig.provider === 'local') return false;
  if (!String(agentConfig.model || '').trim()) return false;
  return Boolean(String(agentConfig.apiKey || '').trim() || isLoopbackUrl(agentConfig.baseUrl));
}

/**
 * Robust JSON object/array extraction from LLM responses (handles markdown fences and stray prose).
 */
export function parseLooseJson(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return null;

  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text;

  const tryParse = (s) => {
    try {
      return JSON.parse(s);
    } catch {
      return null;
    }
  };

  let parsed = tryParse(candidate);
  if (parsed !== null) return parsed;

  // Try stripping trailing commas before } or ]
  const noTrailing = candidate.replace(/,\s*([}\]])/g, '$1');
  parsed = tryParse(noTrailing);
  if (parsed !== null) return parsed;

  // Locate outermost JSON object or array
  const objStart = candidate.indexOf('{');
  const objEnd = candidate.lastIndexOf('}');
  if (objStart >= 0 && objEnd > objStart) {
    const slice = candidate.slice(objStart, objEnd + 1);
    parsed = tryParse(slice) || tryParse(slice.replace(/,\s*([}\]])/g, '$1'));
    if (parsed !== null) return parsed;
  }

  const arrStart = candidate.indexOf('[');
  const arrEnd = candidate.lastIndexOf(']');
  if (arrStart >= 0 && arrEnd > arrStart) {
    const slice = candidate.slice(arrStart, arrEnd + 1);
    parsed = tryParse(slice) || tryParse(slice.replace(/,\s*([}\]])/g, '$1'));
    if (parsed !== null) return parsed;
  }

  return null;
}

/**
 * Resolve which execution brain should be used given requested mode and runtime config.
 */
export function resolveBrainMode({ requested = 'auto', agentConfig = null, cliAgentId = '', brainRunner = null } = {}) {
  if (typeof brainRunner === 'function') {
    return { mode: 'custom', label: 'Custom Brain Runner', available: true };
  }
  const req = String(requested || 'auto').toLowerCase();
  if (req === 'offline') {
    return { mode: 'offline', label: '本地离线规则引擎', available: true };
  }
  if (req === 'api') {
    if (hasConfiguredApiLlm(agentConfig)) {
      return {
        mode: 'api',
        label: `API (${agentConfig.provider}/${agentConfig.model})`,
        available: true,
      };
    }
    return {
      mode: 'api',
      label: 'API (未配置)',
      available: false,
      error: '尚未配置外部 LLM API Key 或模型，请在「模型连接器」中配置后重试，或切换为离线规则模式。',
    };
  }
  if (req === 'cli') {
    const chosen = cliAgentId || pickDefaultLocalCliAgent()?.id || '';
    if (chosen) {
      return { mode: 'cli', cliAgentId: chosen, label: `本地 CLI (${chosen})`, available: true };
    }
    return {
      mode: 'cli',
      label: '本地 CLI (未检测到)',
      available: false,
      error: '未检测到本机已安装的 Claude Code / Codex / AGY CLI，请先安装登录或切换 API/离线模式。',
    };
  }

  // Auto resolution: API first -> explicit CLI connector if provided -> offline baseline
  if (hasConfiguredApiLlm(agentConfig)) {
    return {
      mode: 'api',
      label: `API (${agentConfig.provider}/${agentConfig.model})`,
      available: true,
    };
  }
  if (cliAgentId) {
    return { mode: 'cli', cliAgentId, label: `本地 CLI (${cliAgentId})`, available: true };
  }
  return { mode: 'offline', label: '本地离线规则引擎（未配置 LLM API）', available: true };
}

/**
 * Execute a single structured JSON extraction turn with automatic 1-time JSON repair retry.
 * Never swallows errors silently when an AI brain was actually selected.
 */
export async function runStructuredJsonExtraction({
  brain = 'auto',
  agentConfig = null,
  cliAgentId = '',
  brainRunner = null,
  systemPrompt = '',
  userPrompt = '',
  maxTokens = 3200,
  timeoutMs = 90000,
  stageTag = 'extract',
  validator = null,
} = {}) {
  const resolved = resolveBrainMode({ requested: brain, agentConfig, cliAgentId, brainRunner });
  if (!resolved.available) {
    return { ok: false, mode: resolved.mode, error: resolved.error || 'Brain unavailable', rawText: '', data: null };
  }
  if (resolved.mode === 'offline') {
    return { ok: false, mode: 'offline', offline: true, error: '', rawText: '', data: null };
  }

  const callOnce = async (sys, usr, tokens) => {
    if (resolved.mode === 'custom') {
      const res = await brainRunner({ systemPrompt: sys, userPrompt: usr, maxTokens: tokens, stageTag });
      if (res && typeof res === 'object' && 'ok' in res) return res;
      if (typeof res === 'string') return { ok: true, text: res };
      return { ok: true, text: JSON.stringify(res ?? {}) };
    }
    if (resolved.mode === 'cli') {
      return runLocalCliAgentText({
        agentId: resolved.cliAgentId,
        instructions: sys,
        prompt: usr,
        timeoutMs,
      });
    }
    return callSingleTurnVision({
      cfg: agentConfig,
      systemPrompt: sys,
      userText: usr,
      images: [],
      maxTokens: tokens,
    });
  };

  let lastError = '';
  let lastRaw = '';

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const effectiveUser =
      attempt === 0
        ? userPrompt
        : `${userPrompt}\n\n【重要修正】你上一次的输出无法解析为合法 JSON（错误：${lastError}）。请严格只输出一个完整、闭合的纯 JSON 对象，不要包含任何解释文字或截断内容。`;

    let res;
    try {
      res = await callOnce(systemPrompt, effectiveUser, maxTokens);
    } catch (err) {
      lastError = err?.message || String(err);
      continue;
    }

    if (!res?.ok) {
      lastError = res?.error || '模型调用返回失败';
      lastRaw = String(res?.text || '');
      continue;
    }

    lastRaw = String(res.text || '');
    const parsed = parseLooseJson(lastRaw);
    if (!parsed || typeof parsed !== 'object') {
      lastError = '返回内容不是合法 JSON 对象（可能被截断）';
      continue;
    }

    if (typeof validator === 'function') {
      const checkMsg = validator(parsed);
      if (checkMsg) {
        lastError = String(checkMsg);
        continue;
      }
    }

    return {
      ok: true,
      mode: resolved.mode,
      brainLabel: resolved.label,
      attempts: attempt + 1,
      rawText: lastRaw,
      data: parsed,
    };
  }

  return {
    ok: false,
    mode: resolved.mode,
    brainLabel: resolved.label,
    error: lastError || '结构化提取失败',
    rawText: lastRaw.slice(0, 800),
    data: null,
  };
}

/**
 * Run async work items with bounded concurrency while preserving output order.
 */
export async function mapWithConcurrency(items, concurrency, worker) {
  const list = Array.isArray(items) ? items : [];
  const limit = Math.max(1, Math.min(8, Number(concurrency) || 3));
  const results = new Array(list.length);
  let nextIdx = 0;

  const runSlot = async () => {
    while (true) {
      const idx = nextIdx;
      nextIdx += 1;
      if (idx >= list.length) break;
      results[idx] = await worker(list[idx], idx);
    }
  };

  const workers = Array.from({ length: Math.min(limit, list.length) }, () => runSlot());
  await Promise.all(workers);
  return results;
}
