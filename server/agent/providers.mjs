/**
 * Auteur Native Creative Agent Harness — Streaming Provider Adapter (`providers.mjs`)
 *
 * Zero-dependency Node 22 ESM streaming & multimodal adapter supporting:
 *   - `openai_compat` (OpenAI, DeepSeek, OpenRouter, Ollama, vLLM, Custom Proxies)
 *   - `anthropic` (Claude Messages API with ephemeral prompt & tool schema caching)
 *   - `gemini` (Google Gemini streamGenerateContent / generateContent API)
 */

const RETRYABLE_STATUS_CODES = new Set([408, 429, 500, 502, 503, 504]);
const PRE_STREAM_RETRY_STATUSES = new Set([429, 502, 503, 504]);
const RETRY_DELAYS_MS = [800, 1800];
const DEFAULT_IDLE_TIMEOUT_MS = 60000;
const VISION_TIMEOUT_MS = 45000;

function isLoopbackUrl(url) {
  const s = String(url || '').toLowerCase();
  return s.includes('127.0.0.1') || s.includes('localhost') || s.includes('[::1]');
}

function createAbortError(message = 'Aborted') {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

function createTimeoutError(ms) {
  const secs = Math.max(1, Math.round(ms / 1000));
  const err = new Error(`上游模型响应空闲超时 (${secs}s)`);
  err.name = 'TimeoutError';
  return err;
}

function safeCall(fn, arg) {
  if (typeof fn !== 'function') return;
  try {
    fn(arg);
  } catch {
    // never abort provider stream on consumer callback errors
  }
}

function safeJsonParse(raw) {
  if (raw && typeof raw === 'object') return raw;
  try {
    return JSON.parse(String(raw || '{}'));
  } catch {
    return {};
  }
}

export function buildOpenAiUrl(baseUrl) {
  const clean = String(baseUrl || 'https://api.openai.com/v1').trim().replace(/\/+$/, '');
  if (/\/chat\/completions$/i.test(clean)) return clean;
  return `${clean}/chat/completions`;
}

export function buildAnthropicUrl(baseUrl) {
  const clean = String(baseUrl || 'https://api.anthropic.com/v1').trim().replace(/\/+$/, '');
  if (/\/messages$/i.test(clean)) return clean;
  return `${clean}/messages`;
}

export function buildGeminiUrl(baseUrl, model, apiKey, stream = false) {
  const clean = String(baseUrl || 'https://generativelanguage.googleapis.com/v1beta').trim().replace(/\/+$/, '');
  const safeModel = encodeURIComponent(String(model || 'gemini-3.8-flash').trim());
  const action = stream ? 'streamGenerateContent' : 'generateContent';
  const sep = clean.includes('?') ? '&' : '?';
  const prefix = stream ? 'alt=sse&' : '';
  return `${clean}/models/${safeModel}:${action}${sep}${prefix}key=${encodeURIComponent(String(apiKey || '').trim())}`;
}

export async function parseErrorDetail(res) {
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
      parsed?.message ||
      (typeof parsed?.error === 'string' ? parsed.error : '') ||
      rawText;
    return `HTTP ${res.status}: ${String(msg).slice(0, 260)}`;
  } catch {
    return `HTTP ${res.status}: ${rawText.slice(0, 260) || res.statusText || '请求失败'}`;
  }
}

export function isVisionUnsupportedError(err) {
  const msg = String(err?.message || err || '');
  const isClientStatus = /\b(400|422)\b|invalid_request/i.test(msg);
  const mentionsVision =
    /image|vision|multimodal|image_url|inlinedata|inline_data|media_type|does not support|not supported|unknown variant/i.test(msg);
  return isClientStatus && mentionsVision;
}

export function isRetryableStatus(status) {
  return RETRYABLE_STATUS_CODES.has(Number(status));
}

function isRetryableNetworkError(err) {
  if (!err || err.name === 'AbortError' || err.name === 'TimeoutError') return false;
  const code = String(err.code || err.cause?.code || '').toUpperCase();
  if (
    code === 'ECONNRESET' ||
    code === 'ETIMEDOUT' ||
    code === 'EPIPE' ||
    code === 'EAI_AGAIN' ||
    code === 'ENOTFOUND' ||
    code === 'UND_ERR_SOCKET' ||
    code === 'UND_ERR_CONNECT_TIMEOUT'
  ) {
    return true;
  }
  const msg = String(err.message || '').toLowerCase();
  return msg.includes('econnreset') || msg.includes('socket hang up') || msg.includes('fetch failed');
}

function sleepWithSignal(ms, signal) {
  if (signal?.aborted) return Promise.reject(createAbortError());
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function createIdleAbortController(callerSignal, idleTimeoutMs) {
  const timeout = Math.max(1000, Number(idleTimeoutMs) || DEFAULT_IDLE_TIMEOUT_MS);
  const controller = new AbortController();
  let timedOut = false;
  let timer = null;

  const onCallerAbort = () => {
    clearTimer();
    if (!controller.signal.aborted) {
      controller.abort(createAbortError());
    }
  };

  function clearTimer() {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function reset() {
    clearTimer();
    if (callerSignal?.aborted || controller.signal.aborted) return;
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort(createTimeoutError(timeout));
    }, timeout);
  }

  function cleanup() {
    clearTimer();
    callerSignal?.removeEventListener('abort', onCallerAbort);
  }

  if (callerSignal?.aborted) {
    controller.abort(createAbortError());
  } else if (callerSignal) {
    callerSignal.addEventListener('abort', onCallerAbort, { once: true });
  }

  return {
    signal: controller.signal,
    isTimedOut: () => timedOut,
    reset,
    cleanup,
  };
}

/**
 * Execute `fetch` with pre-stream retry (429/502/503/504 & transient network errors)
 * and idle-timeout tracking. Caller is responsible for calling `idle.cleanup()`.
 */
async function fetchWithPreStreamRetry(url, init, { callerSignal, idleTimeoutMs }) {
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    if (callerSignal?.aborted) throw createAbortError();

    const idle = createIdleAbortController(callerSignal, idleTimeoutMs);
    idle.reset();

    try {
      const res = await fetch(url, { ...init, signal: idle.signal });
      idle.reset();

      if (res.ok) {
        return { res, idle };
      }

      const canRetry = PRE_STREAM_RETRY_STATUSES.has(res.status) && attempt < RETRY_DELAYS_MS.length;
      if (canRetry) {
        try {
          await res.body?.cancel();
        } catch {
          // ignore body drain error
        }
        idle.cleanup();
        await sleepWithSignal(RETRY_DELAYS_MS[attempt], callerSignal);
        continue;
      }

      const detail = await parseErrorDetail(res);
      idle.cleanup();
      const err = new Error(detail);
      err.status = res.status;
      throw err;
    } catch (err) {
      const timedOut = idle.isTimedOut();
      idle.cleanup();

      if (callerSignal?.aborted) {
        throw createAbortError();
      }
      if (timedOut) {
        throw createTimeoutError(idleTimeoutMs);
      }
      if (attempt < RETRY_DELAYS_MS.length && isRetryableNetworkError(err)) {
        await sleepWithSignal(RETRY_DELAYS_MS[attempt], callerSignal);
        continue;
      }
      throw err;
    }
  }
  throw new Error('请求重试次数已耗尽');
}

/**
 * Clean SSE parser handling arbitrary UTF-8 chunk boundaries, CRLF/LF line endings,
 * multi-line data blocks, and single-newline proxy streams.
 */
async function* iterateSseEvents(body, onChunk) {
  if (!body || typeof body.getReader !== 'function') return;
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let currentEvent = '';
  let dataLines = [];

  const flushEvent = () => {
    if (dataLines.length === 0) {
      currentEvent = '';
      return null;
    }
    const evt = { event: currentEvent, data: dataLines.join('\n') };
    currentEvent = '';
    dataLines = [];
    return evt;
  };

  let streamDone = false;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        streamDone = true;
        break;
      }
      onChunk?.();
      buffer += decoder.decode(value, { stream: true });

      let nlIdx;
      while ((nlIdx = buffer.indexOf('\n')) !== -1) {
        let line = buffer.slice(0, nlIdx);
        buffer = buffer.slice(nlIdx + 1);
        if (line.endsWith('\r')) line = line.slice(0, -1);

        if (line === '') {
          const evt = flushEvent();
          if (evt) yield evt;
          continue;
        }
        if (line.startsWith(':')) continue;
        if (line.startsWith('event:')) {
          currentEvent = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataLines.push(line.startsWith('data: ') ? line.slice(6) : line.slice(5));
        }
      }
    }

    buffer += decoder.decode();
    if (buffer.length > 0) {
      for (const rawLine of buffer.split(/\r?\n/)) {
        if (rawLine === '') {
          const evt = flushEvent();
          if (evt) yield evt;
        } else if (rawLine.startsWith('event:')) {
          currentEvent = rawLine.slice(6).trim();
        } else if (rawLine.startsWith('data:')) {
          dataLines.push(rawLine.startsWith('data: ') ? rawLine.slice(6) : rawLine.slice(5));
        }
      }
    }

    const tail = flushEvent();
    if (tail) yield tail;
  } finally {
    if (!streamDone) {
      await reader.cancel().catch(() => {});
    }
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
  }
}

function parseSseJsonPayloads(data) {
  const trimmed = String(data || '').trim();
  if (!trimmed || trimmed === '[DONE]') return [];
  try {
    return [JSON.parse(trimmed)];
  } catch {
    // Fallback for proxies that omit blank lines between `data:` JSON frames
    const out = [];
    for (const line of trimmed.split('\n')) {
      const item = line.trim();
      if (!item || item === '[DONE]') continue;
      try {
        out.push(JSON.parse(item));
      } catch {
        // skip unparseable fragment
      }
    }
    return out;
  }
}

function toAnthropicTools(tools) {
  if (!Array.isArray(tools) || tools.length === 0) return [];
  return tools.map((t) => {
    if (t?.type === 'function' && t.function) {
      return {
        name: t.function.name,
        description: t.function.description,
        input_schema: t.function.parameters,
      };
    }
    return { ...t };
  });
}

function cleanSchemaForGemini(schema) {
  if (!schema || typeof schema !== 'object') return schema;
  if (Array.isArray(schema)) return schema.map(cleanSchemaForGemini);
  const out = {};
  for (const [k, v] of Object.entries(schema)) {
    if (k === 'additionalProperties' || k === 'default') continue;
    out[k] = cleanSchemaForGemini(v);
  }
  return out;
}

function toGeminiTools(tools) {
  if (!Array.isArray(tools) || tools.length === 0) return [];
  if (tools[0]?.functionDeclarations) return tools;
  return [
    {
      functionDeclarations: tools.map((t) => {
        const fn = t?.type === 'function' && t.function ? t.function : t;
        const cleaned = cleanSchemaForGemini(fn.parameters || fn.input_schema);
        const hasProps = cleaned?.properties && Object.keys(cleaned.properties).length > 0;
        const decl = {
          name: fn.name,
          description: fn.description || '',
        };
        if (hasProps) {
          decl.parameters = cleaned;
        }
        return decl;
      }),
    },
  ];
}

function combineSystemPrompts(staticSystemPrompt, dynamicSystemPrompt) {
  return [staticSystemPrompt, dynamicSystemPrompt]
    .map((s) => (typeof s === 'string' ? s.trim() : ''))
    .filter(Boolean)
    .join('\n\n');
}

async function streamOpenAiStep({
  cfg,
  staticSystemPrompt,
  dynamicSystemPrompt,
  messages = [],
  tools = [],
  signal,
  idleTimeoutMs,
  onTextDelta,
  onReasoningDelta,
  onToolCallDelta,
}) {
  const url = buildOpenAiUrl(cfg.baseUrl);
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
  };
  if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;

  const combinedSystem = combineSystemPrompts(staticSystemPrompt, dynamicSystemPrompt);
  const finalMessages =
    combinedSystem && messages[0]?.role !== 'system'
      ? [{ role: 'system', content: combinedSystem }, ...messages]
      : [...messages];

  const body = {
    model: cfg.model,
    messages: finalMessages,
    stream: true,
  };
  if (Array.isArray(tools) && tools.length > 0) {
    body.tools = tools;
    body.tool_choice = 'auto';
  }
  if (typeof cfg.temperature === 'number' && !/^o[134]/i.test(cfg.model)) {
    body.temperature = cfg.temperature;
  }

  const { res, idle } = await fetchWithPreStreamRetry(
    url,
    { method: 'POST', headers, body: JSON.stringify(body) },
    { callerSignal: signal, idleTimeoutMs }
  );

  try {
    const contentType = String(res.headers.get('content-type') || '').toLowerCase();
    // Graceful JSON fallback for custom OpenAI-compatible proxies that ignore `stream: true`
    if (contentType.includes('application/json') && !contentType.includes('text/event-stream')) {
      const data = await res.json();
      const msg = data?.choices?.[0]?.message || {};
      const text =
        typeof msg.content === 'string'
          ? msg.content
          : Array.isArray(msg.content)
            ? msg.content.map((c) => c?.text || '').join('')
            : '';
      const reasoning =
        typeof msg.reasoning_content === 'string'
          ? msg.reasoning_content
          : typeof msg.reasoning === 'string'
            ? msg.reasoning
            : '';
      if (reasoning) safeCall(onReasoningDelta, reasoning);
      if (text) safeCall(onTextDelta, text);

      const rawCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
      const toolCalls = rawCalls.map((tc, i) => {
        const id = tc.id || `call_${Date.now().toString(36)}_${i}`;
        const name = tc.function?.name || '';
        const rawArguments =
          typeof tc.function?.arguments === 'string'
            ? tc.function.arguments
            : JSON.stringify(tc.function?.arguments || {});
        if (name) {
          safeCall(onToolCallDelta, { index: i, id, name, argumentsDelta: rawArguments, isStart: true });
        }
        return { id, name, rawArguments };
      });
      const normalizedRawMessage = {
        role: 'assistant',
        content: text || null,
        ...(toolCalls.length > 0
          ? {
              tool_calls: toolCalls.map((tc) => ({
                id: tc.id,
                type: 'function',
                function: {
                  name: tc.name,
                  arguments: tc.rawArguments || '{}',
                },
              })),
            }
          : {}),
      };
      return {
        text: text.trim(),
        reasoning: reasoning.trim(),
        toolCalls,
        rawMessage: normalizedRawMessage,
        usage: data?.usage || null,
      };
    }

    let text = '';
    let reasoning = '';
    let usage = null;
    const toolCallMap = new Map();

    for await (const evt of iterateSseEvents(res.body, () => idle.reset())) {
      const rawData = String(evt.data || '').trim();
      const hasDoneSentinel =
        rawData === '[DONE]' ||
        rawData.split('\n').some((line) => line.trim() === '[DONE]');
      const payloads = parseSseJsonPayloads(evt.data);
      for (const chunk of payloads) {
        if (chunk?.usage) usage = chunk.usage;
        const delta = chunk?.choices?.[0]?.delta;
        if (!delta) continue;

        const rChunk =
          typeof delta.reasoning_content === 'string'
            ? delta.reasoning_content
            : typeof delta.reasoning === 'string'
              ? delta.reasoning
              : '';
        if (rChunk) {
          reasoning += rChunk;
          safeCall(onReasoningDelta, rChunk);
        }

        if (typeof delta.content === 'string' && delta.content) {
          text += delta.content;
          safeCall(onTextDelta, delta.content);
        }

        if (Array.isArray(delta.tool_calls)) {
          for (const tcDelta of delta.tool_calls) {
            const idx = Number.isInteger(tcDelta.index)
              ? tcDelta.index
              : tcDelta.id || tcDelta.function?.name || toolCallMap.size === 0
                ? toolCallMap.size
                : toolCallMap.size - 1;
            let entry = toolCallMap.get(idx);
            if (!entry) {
              entry = { index: idx, id: '', name: '', rawArguments: '', notifiedStart: false };
              toolCallMap.set(idx, entry);
            }
            if (tcDelta.id) entry.id = String(tcDelta.id);
            if (tcDelta.function?.name) entry.name += String(tcDelta.function.name);
            const argDelta =
              typeof tcDelta.function?.arguments === 'string' ? tcDelta.function.arguments : '';
            if (argDelta) entry.rawArguments += argDelta;

            if (!entry.notifiedStart && entry.name) {
              entry.notifiedStart = true;
              safeCall(onToolCallDelta, {
                index: idx,
                id: entry.id || `call_${idx}`,
                name: entry.name,
                argumentsDelta: argDelta,
                isStart: true,
              });
            } else if (entry.notifiedStart && argDelta) {
              safeCall(onToolCallDelta, {
                index: idx,
                id: entry.id || `call_${idx}`,
                name: entry.name,
                argumentsDelta: argDelta,
                isStart: false,
              });
            }
          }
        }
      }
      if (hasDoneSentinel) {
        break;
      }
    }

    const ordered = [...toolCallMap.values()].sort((a, b) => a.index - b.index);
    const toolCalls = ordered.map((entry, i) => ({
      id: entry.id || `call_${Date.now().toString(36)}_${i}`,
      name: entry.name,
      rawArguments: entry.rawArguments || '{}',
    }));

    const rawMessage = {
      role: 'assistant',
      content: text || null,
      ...(toolCalls.length > 0
        ? {
            tool_calls: toolCalls.map((tc) => ({
              id: tc.id,
              type: 'function',
              function: { name: tc.name, arguments: tc.rawArguments },
            })),
          }
        : {}),
    };

    return {
      text: text.trim(),
      reasoning: reasoning.trim(),
      toolCalls,
      rawMessage,
      usage,
    };
  } catch (err) {
    if (signal?.aborted) throw createAbortError();
    if (idle.isTimedOut()) throw createTimeoutError(idleTimeoutMs);
    throw err;
  } finally {
    idle.cleanup();
  }
}

async function streamAnthropicStep({
  cfg,
  staticSystemPrompt,
  dynamicSystemPrompt,
  messages = [],
  tools = [],
  signal,
  idleTimeoutMs,
  onTextDelta,
  onReasoningDelta,
  onToolCallDelta,
}) {
  const url = buildAnthropicUrl(cfg.baseUrl);
  const systemBlocks = [];
  if (staticSystemPrompt && String(staticSystemPrompt).trim()) {
    systemBlocks.push({
      type: 'text',
      text: String(staticSystemPrompt),
      cache_control: { type: 'ephemeral' },
    });
  }
  if (dynamicSystemPrompt && String(dynamicSystemPrompt).trim()) {
    systemBlocks.push({
      type: 'text',
      text: String(dynamicSystemPrompt),
    });
  }

  const anthTools = toAnthropicTools(tools);
  if (anthTools.length > 0) {
    anthTools[anthTools.length - 1] = {
      ...anthTools[anthTools.length - 1],
      cache_control: { type: 'ephemeral' },
    };
  }

  const body = {
    model: cfg.model,
    max_tokens: 4096,
    stream: true,
    messages,
  };
  if (systemBlocks.length > 0) body.system = systemBlocks;
  if (anthTools.length > 0) body.tools = anthTools;
  if (typeof cfg.temperature === 'number') {
    body.temperature = Math.min(1, cfg.temperature);
  }

  const headers = {
    'Content-Type': 'application/json',
    'x-api-key': cfg.apiKey,
    'anthropic-version': '2023-06-01',
    Accept: 'text/event-stream',
  };

  const { res, idle } = await fetchWithPreStreamRetry(
    url,
    { method: 'POST', headers, body: JSON.stringify(body) },
    { callerSignal: signal, idleTimeoutMs }
  );

  try {
    const contentType = String(res.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('application/json') && !contentType.includes('text/event-stream')) {
      const data = await res.json();
      const blocks = Array.isArray(data?.content) ? data.content : [];
      let text = '';
      let reasoning = '';
      const toolCalls = [];
      for (const b of blocks) {
        if (b.type === 'text' && b.text) {
          text += b.text;
          safeCall(onTextDelta, b.text);
        } else if (b.type === 'thinking' && b.thinking) {
          reasoning += b.thinking;
          safeCall(onReasoningDelta, b.thinking);
        } else if (b.type === 'tool_use') {
          const rawArguments = JSON.stringify(b.input && typeof b.input === 'object' ? b.input : {});
          const idx = toolCalls.length;
          toolCalls.push({ id: b.id, name: b.name, rawArguments });
          safeCall(onToolCallDelta, { index: idx, id: b.id, name: b.name, argumentsDelta: rawArguments, isStart: true });
        }
      }
      return {
        text: text.trim(),
        reasoning: reasoning.trim(),
        toolCalls,
        rawBlocks: blocks,
        usage: data?.usage || null,
      };
    }

    let text = '';
    let reasoning = '';
    const usage = {};
    const blocksByIndex = new Map();

    for await (const evt of iterateSseEvents(res.body, () => idle.reset())) {
      const payloads = parseSseJsonPayloads(evt.data);
      for (const ev of payloads) {
        const evType = ev?.type || evt.event;

        if (evType === 'message_start' && ev.message?.usage) {
          Object.assign(usage, ev.message.usage);
        } else if (evType === 'content_block_start') {
          const idx = Number.isInteger(ev.index) ? ev.index : blocksByIndex.size;
          const cb = ev.content_block || {};
          if (cb.type === 'text') {
            const initText = String(cb.text || '');
            blocksByIndex.set(idx, { index: idx, type: 'text', text: initText });
            if (initText) {
              text += initText;
              safeCall(onTextDelta, initText);
            }
          } else if (cb.type === 'thinking') {
            const initThink = String(cb.thinking || '');
            blocksByIndex.set(idx, {
              index: idx,
              type: 'thinking',
              thinking: initThink,
              signature: String(cb.signature || ''),
            });
            if (initThink) {
              reasoning += initThink;
              safeCall(onReasoningDelta, initThink);
            }
          } else if (cb.type === 'tool_use') {
            const id = cb.id || `toolu_${Date.now().toString(36)}_${idx}`;
            const name = String(cb.name || '');
            blocksByIndex.set(idx, { index: idx, type: 'tool_use', id, name, rawArguments: '' });
            safeCall(onToolCallDelta, { index: idx, id, name, argumentsDelta: '', isStart: true });
          } else {
            blocksByIndex.set(idx, { index: idx, ...cb });
          }
        } else if (evType === 'content_block_delta') {
          const idx = ev.index;
          const delta = ev.delta || {};
          const blk = blocksByIndex.get(idx);

          if (delta.type === 'text_delta') {
            const chunk = String(delta.text || '');
            if (blk) blk.text = (blk.text || '') + chunk;
            if (chunk) {
              text += chunk;
              safeCall(onTextDelta, chunk);
            }
          } else if (delta.type === 'thinking_delta') {
            const chunk = String(delta.thinking || '');
            if (blk) blk.thinking = (blk.thinking || '') + chunk;
            if (chunk) {
              reasoning += chunk;
              safeCall(onReasoningDelta, chunk);
            }
          } else if (delta.type === 'signature_delta') {
            if (blk && delta.signature) {
              blk.signature = (blk.signature || '') + String(delta.signature);
            }
          } else if (delta.type === 'input_json_delta') {
            const chunk = String(delta.partial_json || '');
            if (blk) blk.rawArguments = (blk.rawArguments || '') + chunk;
            if (chunk && blk) {
              safeCall(onToolCallDelta, {
                index: idx,
                id: blk.id,
                name: blk.name,
                argumentsDelta: chunk,
                isStart: false,
              });
            }
          }
        } else if (evType === 'message_delta' && ev.usage) {
          Object.assign(usage, ev.usage);
        } else if (evType === 'error') {
          throw new Error(ev?.error?.message || 'Anthropic SSE stream error');
        }
      }
    }

    const ordered = [...blocksByIndex.values()].sort((a, b) => a.index - b.index);
    const rawBlocks = [];
    const toolCalls = [];

    for (const b of ordered) {
      if (b.type === 'text') {
        if (b.text) {
          rawBlocks.push({ type: 'text', text: b.text });
        }
      } else if (b.type === 'thinking') {
        rawBlocks.push({
          type: 'thinking',
          thinking: b.thinking || '',
          ...(b.signature ? { signature: b.signature } : {}),
        });
      } else if (b.type === 'tool_use') {
        const rawArguments = b.rawArguments || '{}';
        rawBlocks.push({
          type: 'tool_use',
          id: b.id,
          name: b.name,
          input: safeJsonParse(rawArguments),
        });
        toolCalls.push({ id: b.id, name: b.name, rawArguments });
      }
    }

    return {
      text: text.trim(),
      reasoning: reasoning.trim(),
      toolCalls,
      rawBlocks,
      usage: Object.keys(usage).length > 0 ? usage : null,
    };
  } catch (err) {
    if (signal?.aborted) throw createAbortError();
    if (idle.isTimedOut()) throw createTimeoutError(idleTimeoutMs);
    throw err;
  } finally {
    idle.cleanup();
  }
}

async function streamGeminiStep({
  cfg,
  staticSystemPrompt,
  dynamicSystemPrompt,
  messages = [],
  tools = [],
  signal,
  idleTimeoutMs,
  onTextDelta,
  onReasoningDelta,
  onToolCallDelta,
}) {
  const url = buildGeminiUrl(cfg.baseUrl, cfg.model, cfg.apiKey, true);
  const combinedSystem = combineSystemPrompts(staticSystemPrompt, dynamicSystemPrompt);
  const gemTools = toGeminiTools(tools);

  const body = {
    contents: messages,
    ...(typeof cfg.temperature === 'number' ? { generationConfig: { temperature: cfg.temperature } } : {}),
  };
  if (combinedSystem) {
    body.systemInstruction = { parts: [{ text: combinedSystem }] };
  }
  if (gemTools.length > 0) {
    body.tools = gemTools;
  }

  const { res, idle } = await fetchWithPreStreamRetry(
    url,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify(body),
    },
    { callerSignal: signal, idleTimeoutMs }
  );

  try {
    let text = '';
    let reasoning = '';
    let usage = null;
    const toolCalls = [];
    const rawParts = [];

    const consumeChunk = (chunk) => {
      if (!chunk || typeof chunk !== 'object') return;
      if (chunk.usageMetadata) usage = chunk.usageMetadata;
      const parts = chunk?.candidates?.[0]?.content?.parts || [];
      for (const part of parts) {
        if (!part || typeof part !== 'object') continue;

        // Compact adjacent plain-text parts while preserving thoughtSignature / functionCall untouched
        const prev = rawParts[rawParts.length - 1];
        const isPlainTextPart =
          typeof part.text === 'string' &&
          !part.functionCall &&
          !part.thoughtSignature &&
          Object.keys(part).every((k) => k === 'text' || k === 'thought');
        const prevIsSamePlainText =
          prev &&
          typeof prev.text === 'string' &&
          !prev.functionCall &&
          !prev.thoughtSignature &&
          Boolean(prev.thought) === Boolean(part.thought) &&
          Object.keys(prev).every((k) => k === 'text' || k === 'thought');

        if (isPlainTextPart && prevIsSamePlainText) {
          prev.text += part.text;
        } else {
          rawParts.push(isPlainTextPart ? { ...part } : part);
        }

        if (typeof part.text === 'string' && part.text) {
          if (part.thought) {
            reasoning += part.text;
            safeCall(onReasoningDelta, part.text);
          } else {
            text += part.text;
            safeCall(onTextDelta, part.text);
          }
        }

        if (part.functionCall) {
          const fc = part.functionCall;
          const idx = toolCalls.length;
          const id = fc.id || `gem_call_${Date.now().toString(36)}_${idx}`;
          const name = String(fc.name || '');
          const rawArguments = JSON.stringify(fc.args && typeof fc.args === 'object' ? fc.args : {});
          toolCalls.push({ id, name, rawArguments });
          safeCall(onToolCallDelta, { index: idx, id, name, argumentsDelta: rawArguments, isStart: true });
        }
      }
    };

    const contentType = String(res.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('application/json') && !contentType.includes('text/event-stream')) {
      const data = await res.json();
      if (Array.isArray(data)) {
        for (const chunk of data) consumeChunk(chunk);
      } else {
        consumeChunk(data);
      }
    } else {
      for await (const evt of iterateSseEvents(res.body, () => idle.reset())) {
        for (const chunk of parseSseJsonPayloads(evt.data)) {
          consumeChunk(chunk);
        }
      }
    }

    return {
      text: text.trim(),
      reasoning: reasoning.trim(),
      toolCalls,
      rawParts,
      usage,
    };
  } catch (err) {
    if (signal?.aborted) throw createAbortError();
    if (idle.isTimedOut()) throw createTimeoutError(idleTimeoutMs);
    throw err;
  } finally {
    idle.cleanup();
  }
}

/**
 * Execute one streaming provider round with real-time deltas, idle timeout, and pre-stream retries.
 *
 * Returns normalized `{ text, reasoning, toolCalls: [{ id, name, rawArguments }], rawMessage?, rawBlocks?, rawParts?, usage? }`.
 */
export async function streamProviderStep({
  cfg,
  staticSystemPrompt = '',
  dynamicSystemPrompt = '',
  messages = [],
  tools = [],
  signal = null,
  idleTimeoutMs = DEFAULT_IDLE_TIMEOUT_MS,
  onTextDelta = null,
  onReasoningDelta = null,
  onToolCallDelta = null,
}) {
  if (!cfg || typeof cfg !== 'object') {
    throw new Error('缺少 Provider 配置');
  }
  const common = {
    cfg,
    staticSystemPrompt,
    dynamicSystemPrompt,
    messages,
    tools,
    signal,
    idleTimeoutMs,
    onTextDelta,
    onReasoningDelta,
    onToolCallDelta,
  };

  if (cfg.provider === 'openai_compat') return streamOpenAiStep(common);
  if (cfg.provider === 'anthropic') return streamAnthropicStep(common);
  if (cfg.provider === 'gemini') return streamGeminiStep(common);
  throw new Error(`不支持的 Provider: ${cfg.provider}`);
}

function normalizeVisionImage(img) {
  if (!img || typeof img !== 'object') return null;
  let mimeType = String(img.mimeType || '').trim();
  let base64 = String(img.base64 || '').trim();
  let dataUrl = String(img.dataUrl || '').trim();

  if (!base64 && dataUrl) {
    const match = /^data:([^;]+);base64,(.+)$/i.exec(dataUrl);
    if (match) {
      mimeType = mimeType || match[1];
      base64 = match[2];
    }
  }
  if (!mimeType) mimeType = 'image/png';
  if (!dataUrl && base64) {
    dataUrl = `data:${mimeType};base64,${base64}`;
  }
  if (!base64 || !dataUrl) return null;
  return { mimeType, base64, dataUrl };
}

/**
 * Reusable single-turn multimodal call (supports `openai_compat`, `anthropic`, `gemini`)
 * designed for visual review & critique (`visionReview.mjs`).
 */
export async function callSingleTurnVision({
  cfg,
  systemPrompt = '',
  userText = '',
  images = [],
  maxTokens = 1600,
  signal = null,
}) {
  if (
    !cfg ||
    cfg.provider === 'local' ||
    !cfg.model ||
    (!cfg.apiKey && !isLoopbackUrl(cfg.baseUrl))
  ) {
    return { ok: false, unsupported: true, reason: '未配置外部多模态 LLM API' };
  }

  const validImages = (Array.isArray(images) ? images : [])
    .map(normalizeVisionImage)
    .filter(Boolean);

  const timeoutSignal = AbortSignal.timeout(VISION_TIMEOUT_MS);
  const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;

  try {
    if (cfg.provider === 'openai_compat') {
      const url = buildOpenAiUrl(cfg.baseUrl);
      const headers = { 'Content-Type': 'application/json' };
      if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;

      const userContent =
        validImages.length > 0
          ? [
              { type: 'text', text: String(userText || '') },
              ...validImages.map((img) => ({
                type: 'image_url',
                image_url: { url: img.dataUrl },
              })),
            ]
          : String(userText || '');

      const messages = [];
      if (systemPrompt && String(systemPrompt).trim()) {
        messages.push({ role: 'system', content: String(systemPrompt).trim() });
      }
      messages.push({ role: 'user', content: userContent });

      const body = {
        model: cfg.model,
        messages,
        max_tokens: maxTokens,
      };
      if (typeof cfg.temperature === 'number' && !/^o[134]/i.test(cfg.model)) {
        body.temperature = cfg.temperature;
      }

      const res = await fetch(url, {
        method: 'POST',
        headers,
        signal: combinedSignal,
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        throw new Error(await parseErrorDetail(res));
      }
      const data = await res.json();
      const msg = data?.choices?.[0]?.message || {};
      const text =
        typeof msg.content === 'string'
          ? msg.content.trim()
          : Array.isArray(msg.content)
            ? msg.content.map((c) => c?.text || '').join('').trim()
            : '';
      return { ok: true, text, provider: cfg.provider, model: cfg.model };
    }

    if (cfg.provider === 'anthropic') {
      const url = buildAnthropicUrl(cfg.baseUrl);
      const userContent =
        validImages.length > 0
          ? [
              ...validImages.map((img) => ({
                type: 'image',
                source: { type: 'base64', media_type: img.mimeType, data: img.base64 },
              })),
              { type: 'text', text: String(userText || '') },
            ]
          : String(userText || '');

      const body = {
        model: cfg.model,
        max_tokens: maxTokens,
        messages: [{ role: 'user', content: userContent }],
      };
      if (systemPrompt && String(systemPrompt).trim()) {
        body.system = String(systemPrompt).trim();
      }
      if (typeof cfg.temperature === 'number') {
        body.temperature = Math.min(1, cfg.temperature);
      }

      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': cfg.apiKey,
          'anthropic-version': '2023-06-01',
        },
        signal: combinedSignal,
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        throw new Error(await parseErrorDetail(res));
      }
      const data = await res.json();
      const text = (Array.isArray(data?.content) ? data.content : [])
        .filter((b) => b.type === 'text')
        .map((b) => b.text)
        .join('\n')
        .trim();
      return { ok: true, text, provider: cfg.provider, model: cfg.model };
    }

    if (cfg.provider === 'gemini') {
      const url = buildGeminiUrl(cfg.baseUrl, cfg.model, cfg.apiKey, false);
      const parts = [
        { text: String(userText || '') },
        ...validImages.map((img) => ({
          inlineData: { mimeType: img.mimeType, data: img.base64 },
        })),
      ];
      const body = {
        contents: [{ role: 'user', parts }],
        generationConfig: {
          maxOutputTokens: maxTokens,
          ...(typeof cfg.temperature === 'number' ? { temperature: cfg.temperature } : {}),
        },
      };
      if (systemPrompt && String(systemPrompt).trim()) {
        body.systemInstruction = { parts: [{ text: String(systemPrompt).trim() }] };
      }

      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: combinedSignal,
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        throw new Error(await parseErrorDetail(res));
      }
      const data = await res.json();
      const text = (data?.candidates?.[0]?.content?.parts || [])
        .filter((p) => typeof p.text === 'string' && !p.thought)
        .map((p) => p.text)
        .join('')
        .trim();
      return { ok: true, text, provider: cfg.provider, model: cfg.model };
    }

    return { ok: false, unsupported: true, reason: `不支持的 Provider: ${cfg.provider}` };
  } catch (err) {
    if (signal?.aborted) throw createAbortError();
    if (isVisionUnsupportedError(err)) {
      return { ok: false, unsupported: true, reason: '当前模型暂不支持图像输入' };
    }
    return { ok: false, unsupported: false, reason: err?.message || String(err) };
  }
}
