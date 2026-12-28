/**
 * Auteur — Local Coding Agent CLI Bridge (`localCliAgents.mjs`)
 *
 * Zero-dependency Node 22 ESM bridge to discover and invoke already-installed,
 * logged-in local Coding Agent CLIs (`agy`, `claude`, `codex`, `hermes`, `gemini`, `cursor`)
 * at $0 cost and zero API key.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { execFileSync, spawn } from 'node:child_process';

const IS_WIN = process.platform === 'win32';
const DISCOVERY_CACHE_TTL_MS = 30_000;
const DEFAULT_TIMEOUT_MS = 120_000;
const DEFAULT_MCP_URL = 'http://127.0.0.1:4789/mcp';

const READ_ONLY_SAFETY_INSTRUCTIONS =
  'You are executing a read-only creative text node inside Auteur Studio. Do not inspect files, do not run shell commands, and do not modify any files. Reply directly with the requested output only.';

const COWORK_MODE_INSTRUCTIONS =
  'You are running in Auteur 4.0 Local Creative Cowork mode inside the active project workspace directory. You can inspect project files, scripts, and media directly, and invoke Auteur MCP tools when configured. Respect locked entities (ownership=locked) and keep responses concise and actionable.';

const PRIORITY_ORDER = ['agy', 'claude', 'codex', 'hermes', 'gemini'];

function buildAgentSpecs() {
  const home = os.homedir();
  const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');

  return [
    {
      id: 'agy',
      name: 'Antigravity',
      cli: 'agy',
      supportsNodeText: true,
      description: '本地 Antigravity CLI（已登录直连 · $0）',
      costLabel: '$0',
      latencyHint: '~10s',
      knownPaths: IS_WIN
        ? [path.join(localAppData, 'agy', 'bin', 'agy.exe')]
        : [path.join(home, '.local', 'bin', 'agy')],
      mcpConfigPath: path.join(home, '.gemini', 'antigravity', 'mcp_config.json'),
      mcpFormat: 'json',
      buildMcpEntry: (serverUrl, authToken) => ({
        serverUrl,
        ...(authToken ? { headers: { Authorization: `Bearer ${authToken}` } } : {}),
      }),
    },
    {
      id: 'claude',
      name: 'Claude Code',
      cli: 'claude',
      supportsNodeText: true,
      description: '本地 Claude Code CLI（已登录直连 · $0）',
      costLabel: '$0',
      latencyHint: '~10s',
      knownPaths: IS_WIN
        ? [path.join(home, '.local', 'bin', 'claude.exe'), path.join(appData, 'npm', 'claude.cmd')]
        : [path.join(home, '.local', 'bin', 'claude')],
      mcpConfigPath: path.join(home, '.claude.json'),
      mcpFormat: 'json',
      buildMcpEntry: (serverUrl, authToken) => ({
        type: 'http',
        url: serverUrl,
        ...(authToken ? { headers: { Authorization: `Bearer ${authToken}` } } : {}),
      }),
    },
    {
      id: 'codex',
      name: 'Codex CLI',
      cli: 'codex',
      supportsNodeText: true,
      description: '本地 OpenAI Codex CLI（支持图片视觉输入 · $0）',
      costLabel: '$0',
      latencyHint: '~10s',
      knownPaths: IS_WIN
        ? [path.join(appData, 'npm', 'codex.exe'), path.join(appData, 'npm', 'codex.cmd')]
        : [path.join(home, '.local', 'bin', 'codex')],
      mcpConfigPath: path.join(home, '.codex', 'config.toml'),
      mcpFormat: 'toml',
      buildMcpEntry: (serverUrl, authToken) => ({
        url: serverUrl,
        ...(authToken ? { headers: { Authorization: `Bearer ${authToken}` } } : {}),
      }),
    },
    {
      id: 'hermes',
      name: 'Hermes Agent',
      cli: 'hermes',
      supportsNodeText: true,
      description: '本地 Hermes Agent CLI（已登录直连 · $0）',
      costLabel: '$0',
      latencyHint: '~10s',
      knownPaths: IS_WIN
        ? [path.join(localAppData, 'hermes', 'hermes-agent', 'venv', 'Scripts', 'hermes.exe')]
        : [path.join(home, '.local', 'bin', 'hermes')],
      mcpConfigPath: null,
      mcpFormat: null,
      buildMcpEntry: null,
    },
    {
      id: 'gemini',
      name: 'Gemini CLI',
      cli: 'gemini',
      supportsNodeText: true,
      description: '本地 Google Gemini CLI（已登录直连 · $0）',
      costLabel: '$0',
      latencyHint: '~10s',
      knownPaths: IS_WIN
        ? [path.join(appData, 'npm', 'gemini.exe'), path.join(appData, 'npm', 'gemini.cmd')]
        : [path.join(home, '.local', 'bin', 'gemini')],
      mcpConfigPath: null,
      mcpFormat: null,
      buildMcpEntry: null,
    },
    {
      id: 'cursor',
      name: 'Cursor Agent',
      cli: 'cursor',
      supportsNodeText: false,
      description: '本地 Cursor IDE（支持 MCP 协同接入）',
      costLabel: '$0',
      latencyHint: '~10s',
      knownPaths: IS_WIN
        ? [path.join(localAppData, 'Programs', 'cursor', 'resources', 'app', 'bin', 'cursor.cmd')]
        : ['/usr/local/bin/cursor'],
      mcpConfigPath: path.join(home, '.cursor', 'mcp.json'),
      mcpFormat: 'json',
      buildMcpEntry: (serverUrl, authToken) => ({
        url: serverUrl,
        ...(authToken ? { headers: { Authorization: `Bearer ${authToken}` } } : {}),
      }),
    },
  ];
}

const AGENT_SPECS = buildAgentSpecs();
const SPEC_BY_ID = new Map(AGENT_SPECS.map((s) => [s.id, s]));

let discoveryCache = { at: 0, items: null };

function isExistingFile(filePath) {
  try {
    return Boolean(filePath) && fs.existsSync(filePath) && fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function windowsExtRank(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.exe') return 0;
  if (ext === '.cmd') return 1;
  if (ext === '.bat') return 2;
  if (ext === '.com') return 3;
  // Reject extensionless POSIX shims (e.g. %APPDATA%\npm\codex bash script) on Windows
  return 99;
}

function resolveCliBinary(spec) {
  const rawCandidates = [];

  try {
    const finder = IS_WIN ? 'where.exe' : 'which';
    const out = execFileSync(finder, [spec.cli], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
      timeout: 3000,
    });
    for (const line of String(out || '').split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed) rawCandidates.push(trimmed);
    }
  } catch {
    // CLI not on PATH; fall through to known user install locations
  }

  for (const p of spec.knownPaths || []) {
    rawCandidates.push(p);
  }

  const seen = new Set();
  const valid = [];
  for (const candidate of rawCandidates) {
    const key = IS_WIN ? candidate.toLowerCase() : candidate;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!isExistingFile(candidate)) continue;
    if (IS_WIN && windowsExtRank(candidate) >= 99) continue;
    valid.push(candidate);
  }

  if (valid.length === 0) return null;
  if (IS_WIN) {
    valid.sort((a, b) => windowsExtRank(a) - windowsExtRank(b));
  }
  return valid[0];
}

function checkMcpConnected(spec) {
  if (!spec.mcpConfigPath || !isExistingFile(spec.mcpConfigPath)) return false;
  try {
    const raw = fs.readFileSync(spec.mcpConfigPath, 'utf8');
    if (spec.mcpFormat === 'json') {
      const parsed = JSON.parse(raw);
      return Boolean(parsed?.mcpServers && Object.prototype.hasOwnProperty.call(parsed.mcpServers, 'auteur'));
    }
    if (spec.mcpFormat === 'toml') {
      return /^\s*\[mcp_servers\.(?:auteur|"auteur"|'auteur')\]/m.test(raw);
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * Discover installed local Coding Agent CLIs and their MCP wiring status.
 */
export function discoverLocalCliAgents({ refresh = false } = {}) {
  const now = Date.now();
  if (!refresh && discoveryCache.items && now - discoveryCache.at < DISCOVERY_CACHE_TTL_MS) {
    return discoveryCache.items.map((item) => ({ ...item }));
  }

  const items = AGENT_SPECS.map((spec) => {
    const bin = resolveCliBinary(spec);
    return {
      id: spec.id,
      modelId: `local-agent:${spec.id}`,
      name: spec.name,
      cli: spec.cli,
      bin,
      installed: Boolean(bin),
      supportsNodeText: spec.supportsNodeText,
      description: spec.description,
      costLabel: spec.costLabel,
      latencyHint: spec.latencyHint,
      mcpConfigPath: spec.mcpConfigPath,
      mcpConnected: checkMcpConnected(spec),
    };
  });

  discoveryCache = { at: now, items };
  return items.map((item) => ({ ...item }));
}

/**
 * Return ModelCapability-compatible entries for all installed runnable local CLI agents.
 */
export function getLocalCliAgentModels({ refresh = false } = {}) {
  const discovered = discoverLocalCliAgents({ refresh });
  const runnable = discovered.filter((a) => a.installed && a.supportsNodeText);
  runnable.sort((a, b) => {
    const ai = PRIORITY_ORDER.indexOf(a.id);
    const bi = PRIORITY_ORDER.indexOf(b.id);
    return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
  });

  return runnable.map((a) => ({
    id: `local-agent:${a.id}`,
    name: `${a.name} (本地 Agent · $0)`,
    provider: '本地 Coding Agent',
    category: 'llm',
    categories: ['llm', 'text', 'agent'],
    isLocalAgent: true,
    localAgentId: a.id,
    costPerUnit: 0,
    costLabel: '$0',
    strength: a.description,
    bin: a.bin,
  }));
}

/**
 * Parse a model reference (modelId, display label, or bare CLI name) into a runnable local agent id.
 */
export function parseLocalCliAgentId(modelRef) {
  const raw = String(modelRef || '').trim();
  if (!raw) return null;
  const lower = raw.toLowerCase();

  if (lower.startsWith('local-agent:')) {
    const sub = lower.slice('local-agent:'.length).trim();
    const spec = SPEC_BY_ID.get(sub);
    return spec?.supportsNodeText ? spec.id : null;
  }

  const aliases = {
    agy: 'agy',
    antigravity: 'agy',
    claude: 'claude',
    'claude-code': 'claude',
    'claude code': 'claude',
    codex: 'codex',
    'codex cli': 'codex',
    hermes: 'hermes',
    'hermes agent': 'hermes',
    gemini: 'gemini',
    'gemini cli': 'gemini',
  };
  if (aliases[lower]) return aliases[lower];

  for (const spec of AGENT_SPECS) {
    if (!spec.supportsNodeText) continue;
    const nameLower = spec.name.toLowerCase();
    if (
      lower === nameLower ||
      lower === `${nameLower} (本地 agent · $0)` ||
      lower === `${nameLower} (本地 agent)` ||
      lower.startsWith(`${nameLower} (`)
    ) {
      return spec.id;
    }
  }

  return null;
}

/**
 * Return the first installed runnable local CLI agent in priority order, or null.
 */
export function pickDefaultLocalCliAgent({ refresh = false } = {}) {
  const discovered = discoverLocalCliAgents({ refresh });
  const byId = new Map(discovered.map((a) => [a.id, a]));
  for (const id of PRIORITY_ORDER) {
    const agent = byId.get(id);
    if (agent?.installed && agent.supportsNodeText) {
      return agent;
    }
  }
  return null;
}

/**
 * On Windows, unwrap npm `.cmd` shims to invoke node.exe directly without cmd.exe
 * so complex flags (quotes, multiline prompts) are never mangled by cmd escaping.
 */
function resolveSpawnInvocation(bin, args) {
  if (!IS_WIN || !/\.(?:cmd|bat)$/i.test(bin)) {
    return { command: bin, args, shell: false };
  }

  try {
    const source = fs.readFileSync(bin, 'utf8');
    const dir = path.dirname(bin);
    // Inspect only invocation lines carrying %* so we never match IF EXIST "%dp0%\node.exe"
    for (const line of source.split(/\r?\n/)) {
      if (!line.includes('%*') || /^\s*@?\s*(?:rem\b|::|echo\b)/i.test(line)) continue;
      const match = line.match(/"%(?:~dp0|dp0%)\\([^"\r\n]+\.(?:[cm]?js|exe))"\s+%\*/i);
      if (match && match[1]) {
        const target = path.resolve(dir, match[1]);
        if (isExistingFile(target) && !/(?:^|[\\/])node\.exe$/i.test(target)) {
          if (/\.exe$/i.test(target)) {
            return { command: target, args, shell: false };
          }
          return { command: process.execPath, args: [target, ...args], shell: false };
        }
      }
    }
  } catch {
    // Fall back to shell execution
  }

  return { command: bin, args, shell: true };
}

function redactDiagnostic(text) {
  return String(text || '')
    .replace(/\b(sk-[a-zA-Z0-9_-]{12,}|key-[a-zA-Z0-9_-]{12,}|Bearer\s+[a-zA-Z0-9._-]{12,})\b/gi, '[redacted]')
    .trim();
}

function killProcessTree(child) {
  if (!child || child.killed) return;
  try {
    if (IS_WIN && child.pid) {
      execFileSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
        timeout: 3000,
      });
    } else {
      child.kill('SIGKILL');
    }
  } catch {
    try {
      child.kill();
    } catch {
      // ignore
    }
  }
}

function spawnAndCollectCliOutput({
  agent,
  invocation,
  cwd,
  env,
  stdio,
  stdinPayload,
  outputMode,
  effectiveTimeout,
  signal,
  onEvent,
}) {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve({ ok: false, aborted: true, error: '已取消执行' });
      return;
    }

    const child = spawn(invocation.command, invocation.args, {
      cwd,
      env,
      stdio,
      shell: invocation.shell,
      windowsHide: true,
    });

    let settled = false;
    let timedOut = false;
    let stderr = '';
    let plainStdout = '';
    const claudeChunks = [];
    let claudeResultText = '';
    const codexMessages = [];
    let agyStreamed = '';
    let agyResultText = '';
    let agyPlainFallback = '';
    let reasoningText = '';
    let thinkingTokens = 0;
    let protocolError = '';

    const emitEvent = (payload) => {
      if (settled || !onEvent) return;
      try {
        onEvent(payload);
      } catch {
        // ignore observer errors
      }
    };

    const onAbort = () => {
      if (settled) return;
      killProcessTree(child);
      finish({
        ok: false,
        aborted: true,
        error: `已按你的指令停止本机 ${agent.name} 执行。`,
      });
    };

    const finish = (outcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve(outcome);
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    const timer = setTimeout(() => {
      timedOut = true;
      killProcessTree(child);
      finish({
        ok: false,
        timedOut: true,
        error: `本地 ${agent.name} 执行超时（${Math.round(effectiveTimeout / 1000)}s），请检查登录状态或稍后重试。`,
      });
    }, effectiveTimeout);

    if (child.stderr) {
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (chunk) => {
        stderr = (stderr + chunk).slice(-8000);
      });
    }

    if (outputMode === 'plain') {
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        plainStdout += chunk;
        emitEvent({ type: 'text_delta', delta: chunk });
      });
    } else {
      const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
      rl.on('line', (line) => {
        const trimmed = line.trim();
        if (!trimmed) return;
        if (!trimmed.startsWith('{')) {
          if (outputMode === 'agy_jsonl') {
            if (/^error:/i.test(trimmed)) {
              protocolError = trimmed;
            } else {
              agyPlainFallback += `${trimmed}\n`;
            }
          }
          return;
        }
        let ev;
        try {
          ev = JSON.parse(trimmed);
        } catch {
          return;
        }

        if (outputMode === 'claude_jsonl') {
          if (ev.type === 'content_block_delta' && ev.delta) {
            if (ev.delta.type === 'thinking_delta' && typeof ev.delta.thinking === 'string') {
              reasoningText += ev.delta.thinking;
              emitEvent({ type: 'reasoning_delta', delta: ev.delta.thinking });
            } else if (ev.delta.type === 'text_delta' && typeof ev.delta.text === 'string') {
              claudeChunks.push(ev.delta.text);
              emitEvent({ type: 'text_delta', delta: ev.delta.text });
            }
          } else if (ev.type === 'assistant' && Array.isArray(ev.message?.content)) {
            for (const block of ev.message.content) {
              if (block?.type === 'thinking' && typeof block.thinking === 'string' && block.thinking.trim()) {
                if (!reasoningText.includes(block.thinking)) {
                  reasoningText += (reasoningText ? '\n' : '') + block.thinking;
                  emitEvent({ type: 'reasoning_delta', delta: block.thinking });
                }
              } else if (block?.type === 'tool_use' && block.name) {
                emitEvent({ type: 'tool_start', tool: block.name, summary: `调用 ${block.name}` });
              } else if (block?.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
                claudeChunks.push(block.text);
                emitEvent({ type: 'text_delta', delta: block.text });
              }
            }
          } else if (ev.type === 'result') {
            if (ev.is_error || ev.is_api_error_message) {
              protocolError = typeof ev.result === 'string' ? ev.result : 'Claude Code 执行失败';
            } else if (typeof ev.result === 'string' && ev.result.trim()) {
              claudeResultText = ev.result.trim();
            }
          }
        } else if (outputMode === 'codex_jsonl') {
          if (ev.type === 'turn.failed' || ev.type === 'error') {
            const errMsg = ev.error?.message || (typeof ev.error === 'string' ? ev.error : '') || ev.message || '';
            if (errMsg) protocolError = String(errMsg);
          } else if (ev.type === 'item.started' && ev.item) {
            const item = ev.item;
            if (item.type === 'command_execution' || item.type === 'mcp_tool_call') {
              emitEvent({
                type: 'tool_start',
                tool: item.tool || item.name || item.type,
                summary: item.command ? `执行 ${String(item.command).slice(0, 60)}` : `调用 ${item.tool || item.name || '工具'}`,
              });
            }
          } else if (ev.type === 'item.completed' && ev.item) {
            const item = ev.item;
            if (item.type === 'reasoning') {
              const rText = typeof item.text === 'string' ? item.text : Array.isArray(item.summary) ? item.summary.join('\n') : '';
              if (rText.trim()) {
                reasoningText += (reasoningText ? '\n' : '') + rText.trim();
                emitEvent({ type: 'reasoning_delta', delta: `${rText.trim()}\n` });
              }
            } else if (item.type === 'command_execution' || item.type === 'mcp_tool_call') {
              emitEvent({
                type: 'tool_done',
                tool: item.tool || item.name || item.type,
                summary: `${item.tool || item.name || '工具'} 执行完成`,
                status: item.status === 'failed' ? 'error' : 'ok',
              });
            } else if (
              (item.type === 'agent_message' || item.type === 'agentMessage') &&
              typeof item.text === 'string' &&
              item.text.trim()
            ) {
              codexMessages.push(item.text.trim());
              emitEvent({ type: 'text_delta', delta: item.text });
            }
          }
        } else if (outputMode === 'agy_jsonl') {
          if (ev.event === 'init') {
            emitEvent({ type: 'init', conversationId: ev.conversation_id });
          } else if (ev.event === 'step_update' && ev.step_update) {
            const su = ev.step_update;
            const thinkDelta =
              typeof su.thinking_delta === 'string'
                ? su.thinking_delta
                : typeof su.thought_delta === 'string'
                  ? su.thought_delta
                  : su.step_type === 'thinking' && typeof su.text_delta === 'string'
                    ? su.text_delta
                    : '';
            if (thinkDelta) {
              reasoningText += thinkDelta;
              emitEvent({ type: 'reasoning_delta', delta: thinkDelta });
            }
            if (su.step_type === 'tool_call' || su.tool_name) {
              const tName = su.tool_name || su.step_type || 'tool';
              if (su.state === 'DONE' || su.state === 'ERROR') {
                emitEvent({
                  type: 'tool_done',
                  tool: tName,
                  summary: `${tName} 完成`,
                  durationMs: typeof su.duration_seconds === 'number' ? Math.round(su.duration_seconds * 1000) : undefined,
                  status: su.state === 'ERROR' ? 'error' : 'ok',
                });
              } else {
                emitEvent({ type: 'tool_start', tool: tName, summary: `正在执行 ${tName}…` });
              }
            }
            if (su.step_type === 'agent_response' && typeof su.text_delta === 'string' && su.text_delta) {
              agyStreamed += su.text_delta;
              emitEvent({ type: 'text_delta', delta: su.text_delta });
            }
            if (su.usage && typeof su.usage.thinking_tokens === 'number' && su.usage.thinking_tokens > 0) {
              thinkingTokens = su.usage.thinking_tokens;
            }
          } else if (ev.event === 'result' && ev.result) {
            if (ev.result.usage && typeof ev.result.usage.thinking_tokens === 'number') {
              thinkingTokens = Math.max(thinkingTokens, ev.result.usage.thinking_tokens);
            }
            if (ev.result.status === 'ERROR') {
              protocolError = typeof ev.result.error === 'string' && ev.result.error
                ? ev.result.error
                : 'Antigravity 执行失败';
            } else if (typeof ev.result.response === 'string' && ev.result.response.trim()) {
              agyResultText = ev.result.response.trim();
            }
          } else if (ev.type === 'message' && ev.role === 'assistant' && typeof ev.content === 'string') {
            agyStreamed += ev.content;
            emitEvent({ type: 'text_delta', delta: ev.content });
          }
        }
      });
    }

    child.once('error', (err) => {
      finish({ ok: false, error: `启动本地 ${agent.name} 失败：${err?.message || String(err)}` });
    });

    child.once('close', (code) => {
      if (timedOut) return;

      let extracted = '';
      if (outputMode === 'claude_jsonl') {
        extracted = claudeResultText || claudeChunks.join('\n').trim();
      } else if (outputMode === 'codex_jsonl') {
        extracted = codexMessages.length > 0 ? codexMessages[codexMessages.length - 1] : '';
      } else if (outputMode === 'agy_jsonl') {
        extracted = agyStreamed.trim() || agyResultText || agyPlainFallback.trim();
      } else {
        extracted = plainStdout.trim();
      }

      if (protocolError && !extracted) {
        finish({ ok: false, exitCode: code, stderr, error: redactDiagnostic(protocolError) });
        return;
      }
      if (code && code !== 0 && !extracted) {
        const tail = redactDiagnostic(stderr.split(/\r?\n/).filter(Boolean).slice(-4).join(' '));
        finish({ ok: false, exitCode: code, stderr, error: tail || `本地 ${agent.name} 异常退出（exit ${code}）` });
        return;
      }
      if (!extracted) {
        const tail = redactDiagnostic(stderr.split(/\r?\n/).filter(Boolean).slice(-3).join(' '));
        finish({ ok: false, exitCode: code, stderr, error: tail || `本地 ${agent.name} 返回了空内容` });
        return;
      }

      finish({
        ok: true,
        text: extracted,
        reasoning: reasoningText.trim(),
        thinkingTokens,
      });
    });

    if (child.stdin) {
      child.stdin.on('error', () => {});
      if (stdinPayload !== null) {
        child.stdin.end(stdinPayload);
      } else {
        child.stdin.end();
      }
    }
  });
}

/**
 * Execute a read-only creative text prompt through an installed local Coding Agent CLI.
 */
export async function runLocalCliAgentText({
  agentId,
  prompt,
  instructions = '',
  localImagePaths = [],
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  const startedAt = Date.now();
  const canonicalId = parseLocalCliAgentId(agentId);
  if (!canonicalId) {
    return { ok: false, error: `不支持的本地 Coding Agent：${String(agentId || '')}` };
  }

  let agent = discoverLocalCliAgents().find((a) => a.id === canonicalId);
  if (!agent?.installed) {
    agent = discoverLocalCliAgents({ refresh: true }).find((a) => a.id === canonicalId);
  }
  if (!agent?.installed || !agent.bin) {
    const label = SPEC_BY_ID.get(canonicalId)?.name || canonicalId;
    return { ok: false, error: `未检测到已安装的本地 ${label} CLI，请先安装并登录后重试。` };
  }

  const cleanPrompt = String(prompt || '').trim();
  const cleanInstructions = String(instructions || '').trim();
  const effectiveInstructions = cleanInstructions
    ? `${READ_ONLY_SAFETY_INSTRUCTIONS}\n\n${cleanInstructions}`
    : READ_ONLY_SAFETY_INSTRUCTIONS;
  const fullPrompt = `${effectiveInstructions}\n\n${cleanPrompt}`;

  const validImagePaths = (Array.isArray(localImagePaths) ? localImagePaths : [])
    .map((p) => String(p || '').trim())
    .filter((p) => isExistingFile(p));

  const sandboxDir = fs.mkdtempSync(path.join(os.tmpdir(), 'auteur-local-ai-'));
  const effectiveTimeout = Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0 ? Number(timeoutMs) : DEFAULT_TIMEOUT_MS;

  try {
    let args = [];
    let stdinPayload = null;
    let stdio = ['pipe', 'pipe', 'pipe'];
    let outputMode = 'plain';

    if (canonicalId === 'claude') {
      args = [
        '-p',
        '--output-format',
        'stream-json',
        '--verbose',
        '--permission-mode',
        'plan',
        ...(effectiveInstructions ? ['--append-system-prompt', effectiveInstructions] : []),
      ];
      stdinPayload = cleanPrompt;
      outputMode = 'claude_jsonl';
    } else if (canonicalId === 'codex') {
      args = [
        'exec',
        '--json',
        '--skip-git-repo-check',
        '--ephemeral',
        '--cd',
        sandboxDir,
        '-c',
        'sandbox_mode="read-only"',
        '-c',
        'approval_policy="never"',
        ...validImagePaths.flatMap((p) => ['--image', p]),
        '-',
      ];
      stdinPayload = fullPrompt;
      outputMode = 'codex_jsonl';
    } else if (canonicalId === 'agy') {
      args = [
        '--output-format',
        'stream-json',
        '--mode',
        'plan',
        '--dangerously-skip-permissions',
        '--effort',
        'low',
        `-p=${fullPrompt}`,
      ];
      stdio = ['ignore', 'pipe', 'pipe'];
      stdinPayload = null;
      outputMode = 'agy_jsonl';
    } else if (canonicalId === 'hermes') {
      args = ['--toolsets', 'todo', '-z', fullPrompt];
      stdio = ['ignore', 'pipe', 'pipe'];
      outputMode = 'plain';
    } else if (canonicalId === 'gemini') {
      args = ['-p', fullPrompt];
      stdio = ['ignore', 'pipe', 'pipe'];
      outputMode = 'plain';
    } else {
      return { ok: false, error: `本地 Agent「${agent.name}」暂不支持节点文本执行。` };
    }

    const env = { ...process.env };
    if (canonicalId === 'claude') {
      delete env.CLAUDECODE;
    }

    const invocation = resolveSpawnInvocation(agent.bin, args);
    const execResult = await spawnAndCollectCliOutput({
      agent,
      invocation,
      cwd: sandboxDir,
      env,
      stdio,
      stdinPayload,
      outputMode,
      effectiveTimeout,
    });

    if (!execResult.ok) {
      return execResult;
    }

    return {
      ok: true,
      text: execResult.text,
      model: `local-agent:${agent.id}`,
      usedModel: `${agent.name} (本地 Agent)`,
      providerName: '本地 Coding Agent',
      costUsd: 0,
      latencyMs: Date.now() - startedAt,
    };
  } finally {
    try {
      fs.rmSync(sandboxDir, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup errors
    }
  }
}

/**
 * Execute a full Cowork-mode turn using the user's logged-in local CLI (`claude`, `codex`, `agy`, `hermes`, `gemini`),
 * running inside `workspaceDir` with optional live Auteur MCP server wiring.
 * Safely falls back to `runLocalCliAgentText` if cowork-specific flags are unsupported on a given CLI version.
 */
export async function runLocalCliCoworkTurn({
  agentId,
  prompt,
  instructions = '',
  workspaceDir,
  mcpUrl = DEFAULT_MCP_URL,
  authToken = '',
  readOnly = false,
  directActionMode = false,
  localImagePaths = [],
  timeoutMs = DEFAULT_TIMEOUT_MS,
  signal,
  onEvent,
} = {}) {
  const startedAt = Date.now();
  let canonicalId = parseLocalCliAgentId(agentId);
  if (!canonicalId && (!agentId || String(agentId).trim() === '' || String(agentId).trim().toLowerCase() === 'auto')) {
    const picked = pickDefaultLocalCliAgent();
    canonicalId = picked?.id || null;
  }
  if (!canonicalId) {
    return { ok: false, error: `不支持或未找到本地 Cowork Agent：${String(agentId || '')}` };
  }

  let agent = discoverLocalCliAgents().find((a) => a.id === canonicalId);
  if (!agent?.installed) {
    agent = discoverLocalCliAgents({ refresh: true }).find((a) => a.id === canonicalId);
  }
  if (!agent?.installed || !agent.bin) {
    const label = SPEC_BY_ID.get(canonicalId)?.name || canonicalId;
    return { ok: false, error: `未检测到已安装的本地 ${label} CLI，请先安装并登录后重试。` };
  }

  let effectiveCwd = process.cwd();
  if (workspaceDir) {
    const resolvedWs = path.resolve(String(workspaceDir));
    if (fs.existsSync(resolvedWs) && fs.statSync(resolvedWs).isDirectory()) {
      effectiveCwd = resolvedWs;
    }
  }

  const cleanPrompt = String(prompt || '').trim();
  const cleanInstructions = String(instructions || '').trim();
  const cleanMcpUrl = String(mcpUrl || '').trim();
  const coworkHeader = directActionMode
    ? 'You are executing a single-turn OpenStudio Director Assistant request. Do NOT call any local filesystem, shell, browser, or external MCP tools — all project context is already included below. Reply directly according to the instructions.'
    : [
        COWORK_MODE_INSTRUCTIONS,
        `Active workspaceDir: ${effectiveCwd}`,
        cleanMcpUrl ? `Auteur MCP endpoint: ${cleanMcpUrl}` : '',
      ]
        .filter(Boolean)
        .join('\n');
  const effectiveInstructions = cleanInstructions
    ? `${coworkHeader}\n\n${cleanInstructions}`
    : coworkHeader;
  const fullPrompt = `${effectiveInstructions}\n\n${cleanPrompt}`;

  const validImagePaths = (Array.isArray(localImagePaths) ? localImagePaths : [])
    .map((p) => String(p || '').trim())
    .filter((p) => isExistingFile(p));

  const effectiveTimeout = Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0 ? Number(timeoutMs) : DEFAULT_TIMEOUT_MS;
  let tempMcpDir = null;

  try {
    let args = [];
    let stdinPayload = null;
    let stdio = ['pipe', 'pipe', 'pipe'];
    let outputMode = 'plain';
    const env = { ...process.env };
    if (cleanMcpUrl) {
      env.AUTEUR_MCP_URL = cleanMcpUrl;
    }
    if (authToken) {
      env.OPENSTUDIO_AUTH_TOKEN = authToken;
      env.AUTEUR_AUTH_TOKEN = authToken;
    }
    env.AUTEUR_WORKSPACE_DIR = effectiveCwd;

    if (canonicalId === 'claude') {
      delete env.CLAUDECODE;
      let mcpConfigPath = null;
      if (cleanMcpUrl) {
        tempMcpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'auteur-cowork-mcp-'));
        mcpConfigPath = path.join(tempMcpDir, 'mcp.json');
        fs.writeFileSync(
          mcpConfigPath,
          JSON.stringify(
            {
              mcpServers: {
                auteur: {
                  type: 'http',
                  url: cleanMcpUrl,
                  ...(authToken ? { headers: { Authorization: `Bearer ${authToken}` } } : {}),
                },
              },
            },
            null,
            2
          ),
          'utf8'
        );
      }
      args = [
        '-p',
        '--output-format',
        'stream-json',
        '--verbose',
        '--permission-mode',
        readOnly ? 'plan' : 'acceptEdits',
        ...(mcpConfigPath ? ['--mcp-config', mcpConfigPath] : []),
        ...(effectiveInstructions ? ['--append-system-prompt', effectiveInstructions] : []),
      ];
      stdinPayload = cleanPrompt;
      outputMode = 'claude_jsonl';
    } else if (canonicalId === 'codex') {
      args = [
        'exec',
        '--json',
        '--skip-git-repo-check',
        '--ephemeral',
        '--cd',
        effectiveCwd,
        '-c',
        'sandbox_mode="read-only"',
        '-c',
        'approval_policy="never"',
        ...validImagePaths.flatMap((p) => ['--image', p]),
        '-',
      ];
      stdinPayload = fullPrompt;
      outputMode = 'codex_jsonl';
    } else if (canonicalId === 'agy') {
      // Note: do NOT pass `--disable-slash-commands`, as `agy` requires slash-command expansion
      // for `--mode plan` to take effect; combine with `--dangerously-skip-permissions` so it
      // never blocks on interactive permission prompts.
      args = [
        '--output-format',
        'stream-json',
        '--mode',
        'plan',
        '--dangerously-skip-permissions',
        '--effort',
        'low',
        `-p=${fullPrompt}`,
      ];
      stdio = ['ignore', 'pipe', 'pipe'];
      stdinPayload = null;
      outputMode = 'agy_jsonl';
    } else if (canonicalId === 'hermes') {
      args = ['-z', fullPrompt];
      stdio = ['ignore', 'pipe', 'pipe'];
      outputMode = 'plain';
    } else if (canonicalId === 'gemini') {
      args = ['-p', fullPrompt];
      stdio = ['ignore', 'pipe', 'pipe'];
      outputMode = 'plain';
    } else {
      return { ok: false, error: `本地 Agent「${agent.name}」暂不支持 Cowork 模式。` };
    }

    const invocation = resolveSpawnInvocation(agent.bin, args);
    const execResult = await spawnAndCollectCliOutput({
      agent,
      invocation,
      cwd: effectiveCwd,
      env,
      stdio,
      stdinPayload,
      outputMode,
      effectiveTimeout,
      signal,
      onEvent,
    });

    if (execResult.aborted) {
      return {
        ok: false,
        aborted: true,
        error: execResult.error || `已停止本机 ${agent.name} 执行`,
        latencyMs: Date.now() - startedAt,
      };
    }

    if (execResult.ok) {
      return {
        ok: true,
        text: execResult.text,
        reasoning: execResult.reasoning || '',
        thinkingTokens: execResult.thinkingTokens || 0,
        usedModel: `${agent.name} (Cowork Agent)`,
        model: `local-agent:${agent.id}`,
        providerName: '本地 Cowork Agent',
        costUsd: 0,
        latencyMs: Date.now() - startedAt,
        coworkMode: true,
      };
    }

    // Safely fall back to read-only `runLocalCliAgentText` if cowork flags failed (unless timed out)
    if (!execResult.timedOut) {
      const remainingTimeout = Math.max(15_000, effectiveTimeout - (Date.now() - startedAt));
      const fallback = await runLocalCliAgentText({
        agentId: canonicalId,
        prompt: cleanPrompt,
        instructions: cleanInstructions,
        localImagePaths: validImagePaths,
        timeoutMs: remainingTimeout,
      });
      if (fallback.ok) {
        return {
          ...fallback,
          latencyMs: Date.now() - startedAt,
          coworkMode: true,
          coworkFallback: true,
        };
      }
    }

    return {
      ok: false,
      error: execResult.error || `本地 Cowork Agent (${agent.name}) 执行失败`,
      latencyMs: Date.now() - startedAt,
      coworkMode: true,
    };
  } finally {
    if (tempMcpDir) {
      try {
        fs.rmSync(tempMcpDir, { recursive: true, force: true });
      } catch {
        // ignore temp cleanup errors
      }
    }
  }
}

function resolveAnyAgentSpec(agentId) {
  const raw = String(agentId || '').trim().toLowerCase();
  if (!raw) return null;
  if (raw === 'cursor' || raw === 'cursor-agent' || raw === 'local-agent:cursor') {
    return SPEC_BY_ID.get('cursor');
  }
  const canonical = parseLocalCliAgentId(raw);
  if (canonical) return SPEC_BY_ID.get(canonical);
  return SPEC_BY_ID.get(raw) || null;
}

function stripTomlAuteurMcpSection(tomlText) {
  const lines = String(tomlText || '').split(/\r?\n/);
  const out = [];
  let skipping = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^\[.+\]$/.test(trimmed)) {
      if (/^\[mcp_servers\.(?:auteur|"auteur"|'auteur')(?:\..+)?\]$/.test(trimmed)) {
        skipping = true;
        continue;
      }
      skipping = false;
    }
    if (!skipping) {
      out.push(line);
    }
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd();
}

/**
 * Opt-in helper to add or remove the "auteur" MCP server entry in a local agent's config file.
 * Preserves all other MCP servers and settings untouched.
 */
export function syncLocalAgentMcpConfig(
  agentId,
  { action = 'connect', serverUrl = DEFAULT_MCP_URL, authToken = '' } = {},
) {
  const spec = resolveAnyAgentSpec(agentId);
  if (!spec || !spec.mcpConfigPath || !spec.mcpFormat) {
    return {
      ok: false,
      agentId: String(agentId || ''),
      connected: false,
      configPath: null,
      message: `本地 Agent「${String(agentId || 'unknown')}」暂不支持自动同步 MCP 配置。`,
    };
  }

  const configPath = spec.mcpConfigPath;
  const shouldConnect = String(action || 'connect').toLowerCase() !== 'disconnect' &&
    String(action || 'connect').toLowerCase() !== 'remove';

  try {
    fs.mkdirSync(path.dirname(configPath), { recursive: true });

    if (spec.mcpFormat === 'json') {
      let data = {};
      if (isExistingFile(configPath)) {
        const raw = fs.readFileSync(configPath, 'utf8').trim();
        if (raw) {
          try {
            data = JSON.parse(raw);
            if (!data || typeof data !== 'object' || Array.isArray(data)) {
              return {
                ok: false,
                agentId: spec.id,
                connected: false,
                configPath,
                message: `配置文件格式异常（非 JSON 对象）：${configPath}`,
              };
            }
          } catch (err) {
            return {
              ok: false,
              agentId: spec.id,
              connected: false,
              configPath,
              message: `解析配置文件失败，未做修改：${err?.message || String(err)}`,
            };
          }
        }
      }

      if (shouldConnect) {
        if (!data.mcpServers || typeof data.mcpServers !== 'object' || Array.isArray(data.mcpServers)) {
          data.mcpServers = {};
        }
        data.mcpServers.auteur = spec.buildMcpEntry(serverUrl, authToken);
      } else if (data.mcpServers && typeof data.mcpServers === 'object') {
        delete data.mcpServers.auteur;
      }

      fs.writeFileSync(configPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
    } else if (spec.mcpFormat === 'toml') {
      const existing = isExistingFile(configPath) ? fs.readFileSync(configPath, 'utf8') : '';
      const cleaned = stripTomlAuteurMcpSection(existing);
      let nextContent = cleaned;
      if (shouldConnect) {
        const authLine = authToken
          ? `\nhttp_headers = { Authorization = ${JSON.stringify(`Bearer ${authToken}`)} }`
          : '';
        const block = `[mcp_servers.auteur]\nurl = ${JSON.stringify(String(serverUrl || DEFAULT_MCP_URL))}${authLine}`;
        nextContent = cleaned ? `${cleaned}\n\n${block}\n` : `${block}\n`;
      } else {
        nextContent = cleaned ? `${cleaned}\n` : '';
      }
      fs.writeFileSync(configPath, nextContent, 'utf8');
    }

    // Invalidate discovery cache so subsequent discovery sees updated mcpConnected immediately
    discoveryCache = { at: 0, items: null };

    return {
      ok: true,
      agentId: spec.id,
      connected: shouldConnect,
      configPath,
      message: shouldConnect
        ? `已将 Auteur MCP (${serverUrl}) 写入 ${spec.name} 配置文件。`
        : `已从 ${spec.name} 配置文件移除 Auteur MCP。`,
    };
  } catch (err) {
    return {
      ok: false,
      agentId: spec.id,
      connected: checkMcpConnected(spec),
      configPath,
      message: `同步 ${spec.name} MCP 配置失败：${err?.message || String(err)}`,
    };
  }
}
