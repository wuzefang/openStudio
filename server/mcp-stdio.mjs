#!/usr/bin/env node
/**
 * Auteur 3.0 — Stdio MCP 2025-03-26 Bridge (`mcp-stdio.mjs`)
 *
 * Zero-dependency Node 22 ESM stdio bridge that lets Claude Code, OpenAI Codex,
 * Antigravity (AGY), Cursor, or any MCP-compatible host connect directly to the
 * running Auteur local server over stdio.
 *
 * Rules:
 *   - stdout is strictly reserved for newline-delimited JSON-RPC 2.0 responses.
 *   - All diagnostics / errors are written strictly to stderr.
 *   - Endpoint resolves from AUTEUR_MCP_URL or `${AUTEUR_URL}/mcp` (default http://127.0.0.1:4789/mcp).
 */

import readline from 'node:readline';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readLocalAuthToken } from './auth.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

function resolveEndpoint() {
  if (process.env.AUTEUR_MCP_URL && process.env.AUTEUR_MCP_URL.trim()) {
    return process.env.AUTEUR_MCP_URL.trim();
  }
  const base = (process.env.AUTEUR_URL || 'http://127.0.0.1:4789').trim().replace(/\/+$/, '');
  return base.endsWith('/mcp') ? base : `${base}/mcp`;
}

const ENDPOINT = resolveEndpoint();
const TIMEOUT_MS = Number(process.env.AUTEUR_MCP_TIMEOUT_MS || 120000);

function writeStdoutJson(payload) {
  if (payload === null || payload === undefined) return;
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

async function forwardMessage(msg) {
  const hasId =
    msg &&
    typeof msg === 'object' &&
    !Array.isArray(msg) &&
    Object.prototype.hasOwnProperty.call(msg, 'id') &&
    msg.id !== undefined;

  try {
    const authToken = readLocalAuthToken(PROJECT_ROOT);
    const headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-Auteur-Actor': 'mcp',
    };
    if (authToken) {
      headers.Authorization = `Bearer ${authToken}`;
    }
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers,
      body: JSON.stringify(msg),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    if (res.status === 202 || res.status === 204) {
      return;
    }

    const rawText = await res.text();
    if (!rawText || !rawText.trim()) {
      return;
    }

    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      if (hasId) {
        writeStdoutJson({
          jsonrpc: '2.0',
          id: msg.id,
          error: {
            code: -32000,
            message: `Auteur MCP 返回非 JSON 响应 (HTTP ${res.status}): ${rawText.slice(0, 200)}`,
          },
        });
      }
      return;
    }

    if (hasId || Array.isArray(msg)) {
      writeStdoutJson(parsed);
    }
  } catch (err) {
    process.stderr.write(`[auteur-mcp-stdio] Forward failed (${ENDPOINT}): ${err?.message || err}\n`);
    if (hasId) {
      writeStdoutJson({
        jsonrpc: '2.0',
        id: msg.id,
        error: {
          code: -32000,
          message: `无法连接本地 Auteur 服务 (${ENDPOINT})。请先启动 Auteur 桌面应用或执行 npm run dev:server。详情: ${err?.message || String(err)}`,
        },
      });
    }
  }
}

const inflight = new Set();
let stdinClosed = false;

function maybeExit() {
  if (stdinClosed && inflight.size === 0) {
    process.exit(0);
  }
}

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
  terminal: false,
});

rl.on('line', (rawLine) => {
  const line = rawLine.trim();
  if (!line) return;
  // Gracefully ignore optional Content-Length header lines if sent by older clients
  if (/^Content-Length\s*:/i.test(line) || /^Content-Type\s*:/i.test(line)) {
    return;
  }

  let msg;
  try {
    msg = JSON.parse(line);
  } catch (err) {
    process.stderr.write(`[auteur-mcp-stdio] Invalid JSON line ignored: ${err?.message || err}\n`);
    writeStdoutJson({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32700, message: `Parse error: ${err?.message || 'invalid JSON'}` },
    });
    return;
  }

  const task = forwardMessage(msg).finally(() => {
    inflight.delete(task);
    maybeExit();
  });
  inflight.add(task);
});

rl.on('close', () => {
  stdinClosed = true;
  maybeExit();
});

process.on('SIGINT', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));
