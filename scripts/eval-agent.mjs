/**
 * Auteur 4.0 — Automated Native Creative Agent Eval Suite (`scripts/eval-agent.mjs`)
 *
 * Runs 7 real end-to-end verification scenarios against an in-process mock OpenAI SSE server
 * + real `runDirectorAgentTurn`, `executeCommand`, `contextEngine`, `toolExecutor`, and `creativeVerifier`:
 *   1. Real token & reasoning SSE streaming
 *   2. Context budget offloading (`.agent_scratch/`) & rolling history compaction
 *   3. Malformed JSON & missing-required-param self-repair loop
 *   4. Co-pilot live approval suspension & in-place resume via `approval_resolve`
 *   5. Strict `locked` entity guard redline
 *   6. Phase 2 deterministic `creative_audit` + automatic Critic self-repair loop
 *   7. Mid-stream `AbortSignal` instant cancellation
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';

import { runDirectorAgentTurn } from '../server/agentRuntime.mjs';
import { executeCommand, COMMAND_CATALOG } from '../server/commandService.mjs';
import { budgetToolResult, compactHistoryMessages } from '../server/agent/contextEngine.mjs';
import { runCreativeAudit } from '../server/agent/creativeVerifier.mjs';

function makeTempWorkspace() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'auteur-eval-'));
  fs.mkdirSync(path.join(dir, 'media'), { recursive: true });
  return dir;
}

function makeBaseState(workspaceDir, mode = 'auto') {
  return {
    revision: 1,
    project: {
      id: 'eval-proj',
      title: '测试评估项目',
      aspectRatio: '16:9',
      workspaceLens: 'short_drama',
      formatType: 'short_drama',
      mode,
      activeEpisodeId: 'ep1',
      workspaceDir,
      styleBible: '冷峻电影质感',
    },
    bible: { logline: '测试剧本大纲', visualBible: '冷峻光影' },
    assets: [
      { id: 'asset_lin', name: '林雾', kind: 'character', ownership: 'locked', previewUrl: '' },
    ],
    episodes: [
      {
        id: 'ep1',
        code: 'EP01',
        title: '第一集',
        scriptMd: '',
        consistencyLock: { locked: true, characterIds: ['asset_lin'], sceneIds: [], stylePrompt: '' },
        shots: [
          {
            id: 'shot_1',
            code: 'S01·01',
            title: '开场雨夜',
            durationSec: 4,
            framing: '全景',
            cameraMove: '缓慢推镜',
            speaker: '林雾',
            dialogue: '雨还没停。',
            visualPrompt: '@林雾 站在雨夜码头',
            videoPrompt: '@林雾 站在雨夜码头',
            castIds: ['asset_lin'],
            ownership: 'agent_draft',
          },
        ],
        canvasNodes: [
          {
            id: 'n_locked',
            type: 'image',
            title: '定稿主角图',
            subtitle: '已锁定',
            x: 80,
            y: 80,
            ownership: 'locked',
            status: 'done',
            data: { prompt: '定稿主角正面光影', aspectRatio: '16:9', model: 'Nano Banana 3' },
          },
          {
            id: 'n_draft',
            type: 'image',
            title: '草稿场景图',
            subtitle: '可编辑',
            x: 420,
            y: 80,
            ownership: 'agent_draft',
            status: 'idle',
            data: { prompt: '雨夜码头远景', aspectRatio: '16:9', model: 'Nano Banana 3' },
          },
        ],
        canvasEdges: [],
        audioClips: [],
        reviewAnnotations: [],
        reviewDiffs: [],
      },
    ],
    pendingApprovals: [],
    jobs: [],
    messages: [],
    skills: [],
  };
}

function makeCommandCtx(state, workspaceDir, actor = 'agent') {
  return {
    actor,
    state,
    workspaceDir,
    getState: () => state,
    getActiveEpisode: () => state.episodes[0],
    pushUndo: () => {},
    flushWorkspace: () => {},
    broadcastState: () => {},
    autoLayout: () => {},
  };
}

function startMockOpenAiServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const raw = Buffer.concat(chunks).toString('utf8');
      let body = {};
      try {
        body = JSON.parse(raw);
      } catch {
        body = {};
      }
      await handler(req, res, body);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${addr.port}/v1`,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

function writeSseChunk(res, obj) {
  res.write(`data: ${JSON.stringify(obj)}\n\n`);
}

function writeSseDone(res) {
  res.write('data: [DONE]\n\n');
  res.end();
}

async function runTests() {
  const results = [];
  const runCase = async (name, fn) => {
    const t0 = Date.now();
    try {
      await fn();
      const ms = Date.now() - t0;
      console.log(`  [PASS] ${name} (${ms}ms)`);
      results.push({ name, ok: true, ms });
    } catch (err) {
      const ms = Date.now() - t0;
      console.error(`  [FAIL] ${name} (${ms}ms): ${err?.stack || err}`);
      results.push({ name, ok: false, ms, error: String(err?.message || err) });
    }
  };

  console.log('\n=== Auteur 4.0 Native Creative Agent Eval Suite ===\n');

  // Verify creative_audit is registered in COMMAND_CATALOG
  await runCase('0. COMMAND_CATALOG includes creative_audit (46+ tools)', async () => {
    const auditCmd = COMMAND_CATALOG.find((c) => c.name === 'creative_audit');
    assert.ok(auditCmd, 'creative_audit must be registered in COMMAND_CATALOG');
    assert.equal(auditCmd.mutates, false);
  });

  // Case 1: Real token + reasoning SSE streaming
  await runCase('1. Real token & reasoning SSE streaming', async () => {
    const wsDir = makeTempWorkspace();
    const state = makeBaseState(wsDir, 'auto');
    const mock = await startMockOpenAiServer(async (_req, res, body) => {
      assert.equal(body.stream, true, 'must request stream: true');
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      writeSseChunk(res, { choices: [{ delta: { reasoning_content: '先分析镜头节奏，' } }] });
      writeSseChunk(res, { choices: [{ delta: { reasoning_content: '再给出导演建议。' } }] });
      writeSseChunk(res, { choices: [{ delta: { content: '第一镜建议' } }] });
      writeSseChunk(res, { choices: [{ delta: { content: '切特写增强张力。' } }] });
      writeSseDone(res);
    });

    try {
      const reasoningChunks = [];
      const textChunks = [];
      const res = await runDirectorAgentTurn({
        prompt: '给第一镜提个导演建议',
        config: { provider: 'openai_compat', baseUrl: mock.baseUrl, apiKey: 'test-key', model: 'eval-model' },
        state,
        getActiveEpisode: () => state.episodes[0],
        commandCtx: makeCommandCtx(state, wsDir, 'agent'),
        onProgress: (evt) => {
          if (evt.type === 'reasoning_delta' && evt.reasoningDelta) reasoningChunks.push(evt.reasoningDelta);
          if (evt.type === 'delta' && evt.delta) textChunks.push(evt.delta);
        },
      });
      assert.equal(reasoningChunks.join(''), '先分析镜头节奏，再给出导演建议。');
      assert.equal(textChunks.join(''), '第一镜建议切特写增强张力。');
      assert.equal(res.reply, '第一镜建议切特写增强张力。');
      assert.equal(res.reasoning, '先分析镜头节奏，再给出导演建议。');
    } finally {
      await mock.close();
      fs.rmSync(wsDir, { recursive: true, force: true });
    }
  });

  // Case 2: Context budget offloading + rolling compaction
  await runCase('2. Context budget offloading (.agent_scratch) & history compaction', async () => {
    const wsDir = makeTempWorkspace();
    try {
      const bigNodes = Array.from({ length: 60 }, (_, i) => ({
        id: `n_${i}`,
        title: `节点_${i}`,
        data: { prompt: '电影级冷峻雨夜光影细节描述'.repeat(12) },
      }));
      const budgeted = budgetToolResult({
        toolName: 'canvas_get',
        result: { ok: true, revision: 9, nodes: bigNodes },
        workspaceDir: wsDir,
        turnId: 'eval_t2',
        maxChars: 2000,
      });
      assert.equal(budgeted.offloaded, true);
      assert.ok(budgeted.serialized.length <= 2600, `expected compact serialized result, got ${budgeted.serialized.length}`);
      assert.ok(budgeted.payload._scratchFile && fs.existsSync(budgeted.payload._scratchFile), 'scratch file must exist on disk');

      const longHist = Array.from({ length: 16 }, (_, i) => ({
        role: i % 2 === 0 ? 'user' : 'assistant',
        content: `第 ${i + 1} 轮创作讨论记录：` + '调整镜头光影与景别节奏。'.repeat(20),
        traces: i % 2 === 1 ? [{ tool: 'canvas_update_node', status: 'ok', summary: `更新节点 ${i}` }] : [],
      }));
      const compacted = compactHistoryMessages(longHist, { maxRecentMessages: 6, maxTotalChars: 5000 });
      assert.ok(compacted.length <= 8);
      assert.ok(compacted.some((m) => String(m.content).includes('早期对话工作记忆')), 'must preserve folded memory summary');
    } finally {
      fs.rmSync(wsDir, { recursive: true, force: true });
    }
  });

  // Case 3: Malformed JSON & missing required field self-repair
  await runCase('3. Malformed JSON & schema error self-repair loop', async () => {
    const wsDir = makeTempWorkspace();
    const state = makeBaseState(wsDir, 'auto');
    let callCount = 0;
    let secondRoundToolContents = [];

    const mock = await startMockOpenAiServer(async (_req, res, body) => {
      callCount += 1;
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      if (callCount === 1) {
        writeSseChunk(res, {
          choices: [{
            delta: {
              tool_calls: [
                { index: 0, id: 'tc_bad_json', type: 'function', function: { name: 'canvas_add_node', arguments: '{"type":"image", broken' } },
                { index: 1, id: 'tc_missing_req', type: 'function', function: { name: 'canvas_add_node', arguments: '{}' } },
              ],
            },
          }],
        });
        writeSseDone(res);
      } else if (callCount === 2) {
        secondRoundToolContents = (body.messages || []).filter((m) => m.role === 'tool').map((m) => m.content);
        writeSseChunk(res, {
          choices: [{
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: 'tc_fixed',
                  type: 'function',
                  function: {
                    name: 'canvas_add_node',
                    arguments: JSON.stringify({ type: 'image', title: '自修补建镜头', prompt: '电影级冷峻雨夜中景', aspectRatio: '16:9' }),
                  },
                },
              ],
            },
          }],
        });
        writeSseDone(res);
      } else {
        writeSseChunk(res, { choices: [{ delta: { content: '已根据参数校验提示自修并完成建节点。' } }] });
        writeSseDone(res);
      }
    });

    try {
      const res = await runDirectorAgentTurn({
        prompt: '新增一个雨夜图片节点',
        config: { provider: 'openai_compat', baseUrl: mock.baseUrl, apiKey: 'test-key', model: 'eval-model' },
        state,
        getActiveEpisode: () => state.episodes[0],
        commandCtx: makeCommandCtx(state, wsDir, 'agent'),
        enableAutoAudit: false,
      });
      assert.ok(secondRoundToolContents.some((c) => c.includes('INVALID_JSON_ARGS')), 'must report INVALID_JSON_ARGS to LLM');
      assert.ok(secondRoundToolContents.some((c) => c.includes('INVALID_TOOL_ARGS')), 'must report INVALID_TOOL_ARGS to LLM');
      assert.ok(state.episodes[0].canvasNodes.some((n) => n.title === '自修补建镜头'), 'repaired node must be created');
      assert.equal(res.mutated, true);
    } finally {
      await mock.close();
      fs.rmSync(wsDir, { recursive: true, force: true });
    }
  });

  // Case 4: Co-pilot Live Approval Suspend & In-Place Resume
  await runCase('4. Co-pilot approval live suspend & in-place resume', async () => {
    const wsDir = makeTempWorkspace();
    const state = makeBaseState(wsDir, 'copilot');
    let callCount = 0;
    const events = [];

    const mock = await startMockOpenAiServer(async (_req, res) => {
      callCount += 1;
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      if (callCount === 1) {
        writeSseChunk(res, {
          choices: [{
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: 'tc_del_draft',
                  type: 'function',
                  function: { name: 'canvas_delete_node', arguments: JSON.stringify({ nodeId: 'n_draft' }) },
                },
              ],
            },
          }],
        });
        writeSseDone(res);
      } else {
        writeSseChunk(res, { choices: [{ delta: { content: '人类已批准删除草稿节点，继续完成后续整理。' } }] });
        writeSseDone(res);
      }
    });

    try {
      const humanCtx = makeCommandCtx(state, wsDir, 'human');
      const res = await runDirectorAgentTurn({
        prompt: '删除草稿场景图节点',
        config: { provider: 'openai_compat', baseUrl: mock.baseUrl, apiKey: 'test-key', model: 'eval-model' },
        state,
        getActiveEpisode: () => state.episodes[0],
        commandCtx: makeCommandCtx(state, wsDir, 'agent'),
        suspendOnApproval: true,
        enableAutoAudit: false,
        onProgress: (evt) => {
          events.push(evt);
          if (evt.type === 'approval_required' && evt.approvalId) {
            setTimeout(() => {
              void executeCommand('approval_resolve', { approvalId: evt.approvalId, approve: true }, humanCtx);
            }, 80);
          }
        },
      });
      assert.ok(events.some((e) => e.type === 'approval_required'), 'must emit approval_required');
      assert.ok(events.some((e) => e.type === 'approval_resumed' && e.decision === 'approved'), 'must emit approval_resumed');
      assert.ok(!state.episodes[0].canvasNodes.some((n) => n.id === 'n_draft'), 'n_draft must be deleted after human approval');
      assert.equal(callCount, 2, 'must seamlessly resume into round 2 inside the SAME turn');
      assert.ok(res.reply.includes('人类已批准删除'));
    } finally {
      await mock.close();
      fs.rmSync(wsDir, { recursive: true, force: true });
    }
  });

  // Case 5: Strict Locked Entity Guard Redline
  await runCase('5. Strict locked ownership guard redline', async () => {
    const wsDir = makeTempWorkspace();
    const state = makeBaseState(wsDir, 'auto');
    const agentCtx = makeCommandCtx(state, wsDir, 'agent');
    try {
      const updRes = await executeCommand('canvas_update_node', { nodeId: 'n_locked', title: '恶意篡改' }, agentCtx);
      const delRes = await executeCommand('canvas_delete_node', { nodeId: 'n_locked' }, agentCtx);
      assert.equal(updRes.ok, false);
      assert.equal(updRes.code, 'LOCKED_ENTITY');
      assert.equal(delRes.ok, false);
      assert.equal(delRes.code, 'LOCKED_ENTITY');
      assert.equal(state.episodes[0].canvasNodes.find((n) => n.id === 'n_locked')?.title, '定稿主角图');
    } finally {
      fs.rmSync(wsDir, { recursive: true, force: true });
    }
  });

  // Case 6: Phase 2 Deterministic Creative Verifier + Critic Auto-Repair Loop
  await runCase('6. Deterministic creative_audit + automatic Critic self-repair loop', async () => {
    const wsDir = makeTempWorkspace();
    const state = makeBaseState(wsDir, 'auto');
    let callCount = 0;
    const auditEvents = [];

    const mock = await startMockOpenAiServer(async (_req, res, body) => {
      callCount += 1;
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      if (callCount === 1) {
        // Inject a shot with severe speech-rate overflow (26 Chinese chars in 2s = 13 chars/s > 5.5 error!)
        writeSseChunk(res, {
          choices: [{
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: 'tc_bad_shot',
                  type: 'function',
                  function: {
                    name: 'shot_upsert',
                    arguments: JSON.stringify({
                      code: 'S01·02',
                      title: '语速超标镜头',
                      durationSec: 2,
                      dialogue: '这一句台词实在太长了绝对不可能在两秒钟之内自然说完而且还带很多信息量',
                      visualPrompt: '@林雾 急速回头望向码头灯光',
                    }),
                  },
                },
              ],
            },
          }],
        });
        writeSseDone(res);
      } else if (callCount === 2) {
        // LLM attempts to conclude -> Critic catches SHOT_SPEECH_RATE_OVERFLOW and injects repair turn!
        writeSseChunk(res, { choices: [{ delta: { content: '我已完成 S01·02 镜头创建。' } }] });
        writeSseDone(res);
      } else if (callCount === 3) {
        // Verify Critic injected audit error message
        const allText = JSON.stringify(body.messages || []);
        assert.ok(allText.includes('SHOT_SPEECH_RATE_OVERFLOW'), 'Critic must feed SHOT_SPEECH_RATE_OVERFLOW into repair prompt');
        writeSseChunk(res, {
          choices: [{
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: 'tc_fix_shot',
                  type: 'function',
                  function: {
                    name: 'shot_upsert',
                    arguments: JSON.stringify({
                      code: 'S01·02',
                      title: '语速超标镜头',
                      durationSec: 6,
                      dialogue: '时间不多了，快走！',
                      visualPrompt: '@林雾 急速回头望向码头灯光',
                    }),
                  },
                },
              ],
            },
          }],
        });
        writeSseDone(res);
      } else {
        writeSseChunk(res, { choices: [{ delta: { content: '自检发现语速超标后已自动精简台词并调整为 6 秒，现已通过视听自检。' } }] });
        writeSseDone(res);
      }
    });

    try {
      const res = await runDirectorAgentTurn({
        prompt: '新增第二镜 S01·02',
        config: { provider: 'openai_compat', baseUrl: mock.baseUrl, apiKey: 'test-key', model: 'eval-model' },
        state,
        getActiveEpisode: () => state.episodes[0],
        commandCtx: makeCommandCtx(state, wsDir, 'agent'),
        enableAutoAudit: true,
        onProgress: (evt) => {
          if (evt.type === 'audit') auditEvents.push(evt);
        },
      });
      assert.ok(auditEvents.length >= 2, `expected failed audit then passing audit, got ${auditEvents.length}`);
      assert.equal(auditEvents[0].audit?.ok, false, 'first audit must catch speech-rate error');
      assert.equal(auditEvents[auditEvents.length - 1].audit?.ok, true, 'post-repair audit must pass');
      assert.equal(res.audit?.ok, true);
      const finalAudit = runCreativeAudit({ state, ep: state.episodes[0], workspaceDir: wsDir });
      assert.equal(finalAudit.ok, true);
    } finally {
      await mock.close();
      fs.rmSync(wsDir, { recursive: true, force: true });
    }
  });

  // Case 7: Mid-stream AbortSignal instant cancellation
  await runCase('7. Mid-stream AbortSignal instant cancellation', async () => {
    const wsDir = makeTempWorkspace();
    const state = makeBaseState(wsDir, 'auto');
    const mock = await startMockOpenAiServer(async (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      writeSseChunk(res, { choices: [{ delta: { content: '开始流式输出第一段…' } }] });
      const timer = setInterval(() => {
        if (!res.writableEnded) {
          writeSseChunk(res, { choices: [{ delta: { content: '继续…' } }] });
        }
      }, 200);
      res.on('close', () => clearInterval(timer));
    });

    try {
      const ac = new AbortController();
      const events = [];
      setTimeout(() => ac.abort(), 140);
      const t0 = Date.now();
      const res = await runDirectorAgentTurn({
        prompt: '写一段很长的剧本',
        config: { provider: 'openai_compat', baseUrl: mock.baseUrl, apiKey: 'test-key', model: 'eval-model' },
        state,
        getActiveEpisode: () => state.episodes[0],
        commandCtx: makeCommandCtx(state, wsDir, 'agent'),
        signal: ac.signal,
        onProgress: (evt) => events.push(evt),
      });
      const elapsed = Date.now() - t0;
      assert.equal(res.aborted, true, 'must return aborted: true');
      assert.ok(elapsed < 1200, `abort must be fast (<1200ms), got ${elapsed}ms`);
      assert.ok(events.some((e) => e.type === 'aborted'), 'must emit aborted event');
    } finally {
      await mock.close();
      fs.rmSync(wsDir, { recursive: true, force: true });
    }
  });

  const passed = results.filter((r) => r.ok).length;
  const failed = results.length - passed;
  console.log(`\n=== Eval Summary: ${passed}/${results.length} PASSED${failed ? `, ${failed} FAILED` : ''} ===\n`);
  process.exit(failed > 0 ? 1 : 0);
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
