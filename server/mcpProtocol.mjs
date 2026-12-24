/**
 * Auteur 3.0 — Standard MCP 2025-03-26 JSON-RPC 2.0 Server (`mcpProtocol.mjs`)
 *
 * Implements the Model Context Protocol (2025-03-26) Streamable HTTP / JSON-RPC 2.0 spec:
 *   - initialize / notifications/initialized / ping
 *   - tools/list (auto-derived from COMMAND_CATALOG with complete JSON Schema)
 *   - tools/call (routed through unified executeCommand with actor: 'mcp'; unknown tools -> -32601)
 *   - resources/list & resources/read (workspace, canvas, assets, jobs)
 *   - buildClientSetupConfigs(port, projectRoot) for Claude Code, OpenAI Codex, Antigravity (AGY), Cursor
 *
 * Zero third-party npm dependencies. Pure Node 22 ESM.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  COMMAND_CATALOG,
  COMMAND_BY_NAME,
  executeCommand,
  buildWorkspaceOverview,
} from './commandService.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_PROJECT_ROOT = path.resolve(__dirname, '..');

export const MCP_PROTOCOL_VERSION = '2025-03-26';

export const MCP_SERVER_INFO = Object.freeze({
  name: 'auteur-studio',
  version: '3.0.0',
});

export const MCP_RESOURCES = Object.freeze([
  {
    uri: 'auteur://workspace/current',
    name: 'Current Workspace Overview',
    description: '当前活跃项目的完整状态（revision、mode、lens、资产、节点与 Take 历史、音轨、任务队列与待审批项）',
    mimeType: 'application/json',
  },
  {
    uri: 'auteur://canvas/current',
    name: 'Current Infinite Canvas DAG',
    description: '当前画布的完整节点与连线拓扑（含 previewUrl、takeHistory、activeTakeIndex、ownership 与 consistencyLock）',
    mimeType: 'application/json',
  },
  {
    uri: 'auteur://assets/all',
    name: 'Project Asset Library',
    description: '当前项目的全部角色/场景/道具/商品/声线资产列表',
    mimeType: 'application/json',
  },
  {
    uri: 'auteur://jobs/current',
    name: 'Task Bus & Pending Approvals',
    description: '当前项目的实时异步任务队列与 Co-pilot 待审批列表',
    mimeType: 'application/json',
  },
]);

function jsonRpcResult(id, result) {
  return { jsonrpc: '2.0', id, result };
}

function jsonRpcError(id, code, message, data) {
  const err = { code, message };
  if (data !== undefined) err.data = data;
  return { jsonrpc: '2.0', id: id ?? null, error: err };
}

function resolveStateAndEpisode(ctx) {
  const state = typeof ctx?.getState === 'function' ? ctx.getState() : ctx?.state || null;
  const ep =
    typeof ctx?.getActiveEpisode === 'function'
      ? ctx.getActiveEpisode()
      : state?.episodes?.find((e) => e.id === state?.project?.activeEpisodeId) || state?.episodes?.[0] || null;
  return { state, ep };
}

async function handleSingleRpc(msg, ctx) {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
    return jsonRpcError(null, -32600, 'Invalid Request: expected JSON-RPC 2.0 object');
  }
  if (msg.jsonrpc !== '2.0' || typeof msg.method !== 'string' || !msg.method) {
    return jsonRpcError(msg.id ?? null, -32600, 'Invalid Request: missing jsonrpc="2.0" or method');
  }

  const hasId = Object.prototype.hasOwnProperty.call(msg, 'id') && msg.id !== undefined;
  const id = msg.id;
  const method = msg.method;
  const params = msg.params && typeof msg.params === 'object' ? msg.params : {};

  // Notifications carry no `id` and expect no JSON-RPC response body (HTTP 202)
  if (!hasId || method.startsWith('notifications/')) {
    return null;
  }

  if (method === 'initialize') {
    return jsonRpcResult(id, {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {
        tools: { listChanged: false },
        resources: { listChanged: false },
      },
      serverInfo: { ...MCP_SERVER_INFO },
      instructions:
        'Auteur 3.0 Universal AIGC Creation OS. Start by reading auteur://workspace/current or calling workspace_overview. Respect revision optimistic locks, Co-pilot approvals, and locked ownership guards.',
    });
  }

  if (method === 'ping') {
    return jsonRpcResult(id, {});
  }

  if (method === 'tools/list') {
    return jsonRpcResult(id, {
      tools: COMMAND_CATALOG.map((cmd) => ({
        name: cmd.name,
        description: cmd.description,
        inputSchema: cmd.inputSchema,
        annotations: {
          readOnlyHint: !cmd.mutates,
          destructiveHint: cmd.name.includes('delete'),
          openWorldHint: Boolean(cmd.incursCost),
        },
      })),
    });
  }

  if (method === 'tools/call') {
    const toolName = params.name;
    const toolArgs = params.arguments && typeof params.arguments === 'object' ? params.arguments : {};

    if (typeof toolName !== 'string' || !toolName.trim()) {
      return jsonRpcError(id, -32602, 'Invalid params: tools/call requires string params.name');
    }

    // Strict check: unknown tools MUST return JSON-RPC -32601 (never fake success)
    if (!COMMAND_BY_NAME.has(toolName)) {
      return jsonRpcError(id, -32601, `Method/Tool not found: ${toolName}`);
    }

    try {
      const result = await executeCommand(toolName, toolArgs, {
        ...ctx,
        actor: ctx?.actor || 'mcp',
      });
      return jsonRpcResult(id, {
        content: [
          {
            type: 'text',
            text: JSON.stringify(result, null, 2),
          },
        ],
        isError: !result.ok,
      });
    } catch (err) {
      const payload = {
        ok: false,
        code: 'INTERNAL_ERROR',
        error: err?.message || String(err),
      };
      return jsonRpcResult(id, {
        content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
        isError: true,
      });
    }
  }

  if (method === 'resources/list') {
    return jsonRpcResult(id, {
      resources: MCP_RESOURCES.map((r) => ({ ...r })),
    });
  }

  if (method === 'resources/read') {
    const uri = params.uri;
    if (typeof uri !== 'string' || !uri.trim()) {
      return jsonRpcError(id, -32602, 'Invalid params: resources/read requires string params.uri');
    }

    const { state, ep } = resolveStateAndEpisode(ctx);
    let data = null;

    if (uri === 'auteur://workspace/current') {
      data = buildWorkspaceOverview(state, ep, { includeScript: true });
    } else if (uri === 'auteur://canvas/current') {
      data = await executeCommand('canvas_get', {}, { ...ctx, actor: ctx?.actor || 'mcp' });
    } else if (uri === 'auteur://assets/all') {
      data = await executeCommand('asset_list', {}, { ...ctx, actor: ctx?.actor || 'mcp' });
    } else if (uri === 'auteur://jobs/current') {
      data = await executeCommand('job_list', { limit: 50 }, { ...ctx, actor: ctx?.actor || 'mcp' });
    } else {
      return jsonRpcError(id, -32002, `Resource not found: ${uri}`);
    }

    return jsonRpcResult(id, {
      contents: [
        {
          uri,
          mimeType: 'application/json',
          text: JSON.stringify(data, null, 2),
        },
      ],
    });
  }

  return jsonRpcError(id, -32601, `Method not found: ${method}`);
}

/**
 * Handle an incoming MCP JSON-RPC 2.0 HTTP payload (single message or batch).
 * Returns:
 *   - JSON-RPC response object (or array of responses for batch)
 *   - `null` when only notifications were received (caller should reply HTTP 202 with empty body)
 */
export async function handleMcpHttpRequest(reqBody, ctx = {}) {
  if (Array.isArray(reqBody)) {
    if (reqBody.length === 0) {
      return jsonRpcError(null, -32600, 'Invalid Request: empty JSON-RPC batch');
    }
    const responses = [];
    for (const item of reqBody) {
      const resp = await handleSingleRpc(item, ctx);
      if (resp !== null) responses.push(resp);
    }
    return responses.length > 0 ? responses : null;
  }
  return handleSingleRpc(reqBody, ctx);
}

/**
 * Build ready-to-paste MCP Streamable HTTP (/mcp) & Stdio (mcp-stdio.mjs) setup snippets
 * for Claude Code, OpenAI Codex, Antigravity (AGY), and Cursor.
 */
export function buildClientSetupConfigs(port = 4789, projectRoot = DEFAULT_PROJECT_ROOT, { authToken = '' } = {}) {
  const safePort = Number(port) || 4789;
  const root = path.resolve(projectRoot || DEFAULT_PROJECT_ROOT);
  const httpUrl = `http://127.0.0.1:${safePort}/mcp`;
  const stdioScript = path.join(root, 'server', 'mcp-stdio.mjs');
  const cliScript = path.join(root, 'server', 'cli.mjs');
  const authHeaderValue = authToken ? `Bearer ${authToken}` : 'Bearer <YOUR_OPENSTUDIO_TOKEN>';
  const authHeadersObj = { Authorization: authHeaderValue };

  // Use forward slashes for cross-platform JSON/TOML readability (Node on Windows accepts forward slashes cleanly)
  const stdioScriptPosix = stdioScript.replace(/\\/g, '/');
  const cliScriptPosix = cliScript.replace(/\\/g, '/');

  const claudeHttpSnippet = [
    `# 方式 A：CLI 一键接入 Streamable HTTP（带本地鉴权头）`,
    `claude mcp add --transport http --header "Authorization: ${authHeaderValue}" auteur ${httpUrl}`,
    '',
    `# 或写入项目根目录 .mcp.json：`,
    JSON.stringify(
      {
        mcpServers: {
          auteur: {
            type: 'http',
            url: httpUrl,
            headers: authHeadersObj,
          },
        },
      },
      null,
      2
    ),
  ].join('\n');

  const claudeStdioSnippet = [
    `# 方式 B：Stdio 零依赖桥接`,
    `claude mcp add auteur -- node "${stdioScriptPosix}"`,
    '',
    `# 或写入 .mcp.json：`,
    JSON.stringify(
      {
        mcpServers: {
          auteur: {
            command: 'node',
            args: [stdioScriptPosix],
            env: { AUTEUR_URL: `http://127.0.0.1:${safePort}` },
          },
        },
      },
      null,
      2
    ),
  ].join('\n');

  const codexHttpSnippet = [
    `# 写入 ~/.codex/config.toml (Streamable HTTP)`,
    `[mcp_servers.auteur]`,
    `url = "${httpUrl}"`,
    `http_headers = { Authorization = "${authHeaderValue}" }`,
  ].join('\n');

  const codexStdioSnippet = [
    `# 写入 ~/.codex/config.toml (Stdio Bridge)`,
    `[mcp_servers.auteur]`,
    `command = "node"`,
    `args = ["${stdioScriptPosix}"]`,
    ``,
    `[mcp_servers.auteur.env]`,
    `AUTEUR_URL = "http://127.0.0.1:${safePort}"`,
  ].join('\n');

  const agyHttpSnippet = JSON.stringify(
    {
      mcpServers: {
        auteur: {
          serverUrl: httpUrl,
          headers: authHeadersObj,
        },
      },
    },
    null,
    2
  );

  const agyStdioSnippet = JSON.stringify(
    {
      mcpServers: {
        auteur: {
          command: 'node',
          args: [stdioScriptPosix],
          env: {
            AUTEUR_URL: `http://127.0.0.1:${safePort}`,
          },
        },
      },
    },
    null,
    2
  );

  const cursorHttpSnippet = JSON.stringify(
    {
      mcpServers: {
        auteur: {
          url: httpUrl,
          headers: authHeadersObj,
        },
      },
    },
    null,
    2
  );

  const cursorStdioSnippet = JSON.stringify(
    {
      mcpServers: {
        auteur: {
          command: 'node',
          args: [stdioScriptPosix],
          env: {
            AUTEUR_URL: `http://127.0.0.1:${safePort}`,
          },
        },
      },
    },
    null,
    2
  );

  const cliExample = [
    `node "${cliScriptPosix}" status --json`,
    `node "${cliScriptPosix}" tools`,
    `node "${cliScriptPosix}" image "极简苹果工业设计风，桌面特写，柔和晨光" --aspect 1:1`,
    `node "${cliScriptPosix}" export mp4 --json`,
  ].join('\n');

  return {
    claude_code: {
      id: 'claude_code',
      title: 'Claude Code',
      httpUrl,
      stdioPath: stdioScriptPosix,
      httpConfig: claudeHttpSnippet,
      stdioConfig: claudeStdioSnippet,
      cliExample,
    },
    codex: {
      id: 'codex',
      title: 'OpenAI Codex',
      httpUrl,
      stdioPath: stdioScriptPosix,
      httpConfig: codexHttpSnippet,
      stdioConfig: codexStdioSnippet,
      cliExample,
    },
    agy: {
      id: 'agy',
      title: 'Antigravity (AGY)',
      httpUrl,
      stdioPath: stdioScriptPosix,
      httpConfig: agyHttpSnippet,
      stdioConfig: agyStdioSnippet,
      cliExample,
    },
    cursor: {
      id: 'cursor',
      title: 'Cursor',
      httpUrl,
      stdioPath: stdioScriptPosix,
      httpConfig: cursorHttpSnippet,
      stdioConfig: cursorStdioSnippet,
      cliExample,
    },
  };
}
