#!/usr/bin/env node
/**
 * Auteur 3.0 — Same-Source CLI (`cli.mjs`)
 *
 * Drives the running Auteur unified control plane via standard MCP JSON-RPC (/mcp)
 * with actor="cli", ensuring 100% parity with UI, Built-in Agent, and external MCP clients.
 *
 * Usage:
 *   node server/cli.mjs status [--json]
 *   node server/cli.mjs tools [--json]
 *   node server/cli.mjs call <toolName> [jsonArgs] [--expected-revision N] [--json]
 *   node server/cli.mjs image "<prompt>" [--model M] [--aspect 1:1] [--title T] [--no-run] [--json]
 *   node server/cli.mjs video "<prompt>" [--model M] [--aspect 16:9] [--duration 4] [--from nodeId] [--no-run] [--json]
 *   node server/cli.mjs audio "<prompt>" [--model M] [--mode voiceover|bgm|sfx] [--voice V] [--no-run] [--json]
 *   node server/cli.mjs export <mp4|images|audio|jianying|fcpxml|bible_pack> [--burn-subtitles] [--json]
 *
 * Zero third-party npm dependencies. Pure Node 22 ESM.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readLocalAuthToken } from './auth.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

function parseArgv(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (tok === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (tok.startsWith('--')) {
      const eqIdx = tok.indexOf('=');
      if (eqIdx !== -1) {
        flags[tok.slice(2, eqIdx)] = tok.slice(eqIdx + 1);
      } else {
        const key = tok.slice(2);
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith('--')) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else {
      positionals.push(tok);
    }
  }
  return { positionals, flags };
}

function getEndpoint(flags) {
  const base = String(flags.url || process.env.AUTEUR_URL || 'http://127.0.0.1:4789')
    .trim()
    .replace(/\/+$/, '');
  return base.endsWith('/mcp') ? base : `${base}/mcp`;
}

let rpcSeq = 1;

async function mcpRpc(endpoint, method, params = {}) {
  const authToken = readLocalAuthToken(PROJECT_ROOT);
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'X-Auteur-Actor': 'cli',
  };
  if (authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }
  const res = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: rpcSeq++,
      method,
      params,
    }),
    signal: AbortSignal.timeout(120000),
  });

  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`服务返回非 JSON (HTTP ${res.status}): ${text.slice(0, 200)}`);
  }

  if (data.error) {
    const err = new Error(data.error.message || 'MCP JSON-RPC error');
    err.rpcCode = data.error.code;
    throw err;
  }
  return data.result;
}

async function callTool(endpoint, name, args = {}) {
  const res = await mcpRpc(endpoint, 'tools/call', { name, arguments: args });
  const textBlock = res?.content?.find((c) => c.type === 'text')?.text || '{}';
  try {
    return JSON.parse(textBlock);
  } catch {
    return { ok: !res?.isError, raw: textBlock };
  }
}

function printOutput(data, asJson, humanFormatter) {
  if (asJson) {
    process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
    return;
  }
  if (typeof humanFormatter === 'function') {
    process.stdout.write(`${humanFormatter(data)}\n`);
  } else {
    process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
  }
}

function printHelp() {
  process.stdout.write(
    [
      'Auteur 3.0 CLI — Universal AIGC Studio Control Plane',
      '',
      'Usage:',
      '  node server/cli.mjs status [--json]',
      '  node server/cli.mjs tools [--json]',
      '  node server/cli.mjs call <toolName> [jsonArgs] [--file args.json] [--expected-revision N] [--json]',
      '  node server/cli.mjs image "<prompt>" [--model M] [--aspect 1:1] [--title T] [--no-run] [--json]',
      '  node server/cli.mjs video "<prompt>" [--model M] [--aspect 16:9] [--duration 4] [--from nodeId] [--no-run] [--json]',
      '  node server/cli.mjs audio "<prompt>" [--model M] [--mode voiceover|bgm|sfx] [--voice V] [--no-run] [--json]',
      '  node server/cli.mjs export <mp4|images|audio|jianying|fcpxml|bible_pack> [--burn-subtitles] [--json]',
      '',
      'Environment:',
      '  AUTEUR_URL   Local Auteur server URL (default: http://127.0.0.1:4789)',
      '',
    ].join('\n')
  );
}

async function main() {
  const { positionals, flags } = parseArgv(process.argv.slice(2));
  const cmd = (positionals[0] || 'help').toLowerCase();
  const asJson = Boolean(flags.json);
  const endpoint = getEndpoint(flags);

  if (cmd === 'help' || cmd === '-h' || cmd === '--help') {
    printHelp();
    process.exit(0);
  }

  try {
    if (cmd === 'status') {
      const ov = await callTool(endpoint, 'workspace_overview', {});
      printOutput(ov, asJson, (d) => {
        if (!d.ok) return `Error: ${d.error}`;
        const ep = d.activeEpisode;
        return [
          `Project : ${d.project?.title || '(untitled)'} (${d.project?.id || '-'})`,
          `Lens    : ${d.lens}  |  Aspect: ${d.project?.aspectRatio || '-'}  |  Mode: ${d.mode}  |  Revision: ${d.revision}`,
          `Active  : ${ep ? `${ep.code} ${ep.title}` : 'none'}  |  Nodes: ${ep?.canvasNodes?.length || 0}  |  Shots: ${ep?.shots?.length || 0}  |  Audio: ${d.audioClips?.length || 0}`,
          `Assets  : ${d.assets?.length || 0}  |  Jobs: ${d.jobs?.length || 0}  |  Pending Approvals: ${d.pendingApprovals?.length || 0}`,
        ].join('\n');
      });
      process.exit(ov.ok ? 0 : 1);
    }

    if (cmd === 'tools') {
      const listed = await mcpRpc(endpoint, 'tools/list', {});
      const tools = listed?.tools || [];
      printOutput({ ok: true, count: tools.length, tools }, asJson, (d) => {
        const lines = [`Auteur MCP Tools (${d.count}):`];
        for (const t of d.tools) {
          const ro = t.annotations?.readOnlyHint ? 'RO' : 'RW';
          lines.push(`  [${ro}] ${t.name.padEnd(28)} ${t.description}`);
        }
        return lines.join('\n');
      });
      process.exit(0);
    }

    if (cmd === 'call') {
      const toolName = positionals[1];
      if (!toolName) {
        throw new Error('缺少工具名：node server/cli.mjs call <toolName> [jsonArgs]');
      }
      let args = {};
      if (flags.file && typeof flags.file === 'string') {
        args = JSON.parse(fs.readFileSync(flags.file, 'utf8'));
      } else if (positionals[2]) {
        args = JSON.parse(positionals[2]);
      }
      if (flags['expected-revision'] !== undefined) {
        args.expectedRevision = Number(flags['expected-revision']);
      }
      const res = await callTool(endpoint, toolName, args);
      printOutput(res, asJson);
      process.exit(res.ok ? 0 : 1);
    }

    if (cmd === 'image' || cmd === 'video' || cmd === 'audio') {
      const prompt = positionals.slice(1).join(' ').trim();
      if (!prompt) {
        throw new Error(`请提供提示词：node server/cli.mjs ${cmd} "<prompt>"`);
      }
      const addArgs = {
        type: cmd,
        title: typeof flags.title === 'string' ? flags.title : `${cmd.toUpperCase()} · ${prompt.slice(0, 18)}`,
        prompt,
        ...(typeof flags.model === 'string' ? { model: flags.model } : {}),
        ...(typeof flags.aspect === 'string' ? { aspectRatio: flags.aspect } : {}),
        ...(typeof flags.mode === 'string' ? { mode: flags.mode } : {}),
        ...(typeof flags.voice === 'string' ? { voiceId: flags.voice } : {}),
        ...(flags.duration !== undefined ? { durationSec: Number(flags.duration) } : {}),
        ...(typeof flags.from === 'string' ? { connectFrom: flags.from } : {}),
      };

      const added = await callTool(endpoint, 'canvas_add_node', addArgs);
      if (!added.ok) {
        printOutput(added, asJson, (d) => `Failed to create ${cmd} node: ${d.error}`);
        process.exit(1);
      }

      if (flags['no-run'] === true) {
        printOutput({ ok: true, added }, asJson, (d) => `Created ${cmd} node ${d.added.nodeId} (revision ${d.added.revision})`);
        process.exit(0);
      }

      const runRes = await callTool(endpoint, 'canvas_run_node', { nodeId: added.nodeId });
      const combined = {
        ok: Boolean(runRes.ok),
        nodeId: added.nodeId,
        pendingApproval: Boolean(runRes.pendingApproval),
        approvalId: runRes.approvalId || null,
        added,
        run: runRes,
      };
      printOutput(combined, asJson, (d) => {
        if (d.pendingApproval) {
          return `Created node ${d.nodeId}. Execution queued for human Co-pilot approval: ${d.approvalId}\n${d.run.summary || ''}`;
        }
        if (!d.ok) {
          return `Created node ${d.nodeId}, but execution failed: ${d.run.error || 'unknown error'}`;
        }
        const first = d.run.outcomes?.[0];
        return `Created & executed ${cmd} node ${d.nodeId} -> ${first?.previewUrl || 'done'} (revision ${d.run.revision})`;
      });
      process.exit(combined.ok ? 0 : 1);
    }

    if (cmd === 'export') {
      const format = (positionals[1] || 'mp4').toLowerCase();
      const res = await callTool(endpoint, 'export_deliverable', {
        format,
        burnSubtitles: Boolean(flags['burn-subtitles']),
      });
      printOutput(res, asJson, (d) => {
        if (!d.ok) return `Export failed (${format}): ${d.error}`;
        const exp = d.export || {};
        return `Exported ${format.toUpperCase()} -> ${exp.downloadUrl || exp.filePath || exp.path || 'done'}\n${exp.note || ''}`.trim();
      });
      process.exit(res.ok ? 0 : 1);
    }

    throw new Error(`未知命令: ${cmd}。运行 "node server/cli.mjs help" 查看帮助。`);
  } catch (err) {
    const errPayload = {
      ok: false,
      code: err?.rpcCode ? `RPC_${err.rpcCode}` : 'CLI_ERROR',
      error: err?.message || String(err),
    };
    if (asJson) {
      process.stdout.write(`${JSON.stringify(errPayload, null, 2)}\n`);
    } else {
      process.stderr.write(`[auteur-cli] ${errPayload.error}\n`);
    }
    process.exit(1);
  }
}

main();
