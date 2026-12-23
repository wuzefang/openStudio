/**
 * Auteur Native Creative Agent Harness — Context Engine (`contextEngine.mjs`)
 *
 * Separates stable cacheable system prefixes from volatile per-turn workspace snapshots,
 * budgets oversized tool outputs via `.agent_scratch` offloading, compacts multi-turn
 * history into bounded working memory, and provides CJK-aware token estimation.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

function formatMediaProvidersSummary(mediaProviders) {
  if (!mediaProviders || typeof mediaProviders !== 'object') {
    return '- 多模态执行网关：状态未知（如需运行节点，可尝试调用或提示用户在连接中心检查配置）';
  }
  const formatChannel = (label, ch) => {
    if (!ch) return `${label}: 未配置`;
    if (ch.ready) {
      return `${label}: 已就绪 (${ch.provider}${ch.model ? ` · ${ch.model}` : ''})`;
    }
    return `${label}: 未配置真实 Key`;
  };
  return [
    `- ${formatChannel('生图 Image', mediaProviders.image)}`,
    `- ${formatChannel('生视频 Video', mediaProviders.video)}`,
    `- ${formatChannel('音频 Audio/TTS', mediaProviders.audio)}`,
    mediaProviders.comfyui?.baseUrl
      ? `- ComfyUI 本地节点：${mediaProviders.comfyui.baseUrl}（图工作流:${mediaProviders.comfyui.hasImageWorkflow ? '已配' : '未配'} / 视频工作流:${mediaProviders.comfyui.hasVideoWorkflow ? '已配' : '未配'}）`
      : null,
  ]
    .filter(Boolean)
    .join('\n');
}

function formatCanvasTopologySummary(nodes = [], edges = []) {
  if (!nodes.length) {
    return '（空白画布：尚未创建任何节点，可直接调用 `canvas_batch_build` 一次成型搭建完整 DAG）';
  }
  const nodeLines = nodes.slice(0, 36).map((n) => {
    const promptSnippet = String(n.data?.prompt || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80);
    const hasMedia = Boolean(
      n.data?.previewUrl ||
        (Array.isArray(n.data?.takeHistory) && n.data.takeHistory.length > 0)
    );
    return `- ${n.id} | [${n.type}] "${n.title}" | ${n.ownership || 'agent_draft'} | ${n.status || 'idle'}${n.data?.model ? ` | ${n.data.model}` : ''}${hasMedia ? ' | 有图' : ''}${promptSnippet ? ` | prompt="${promptSnippet}"` : ''}`;
  });
  if (nodes.length > 36) {
    nodeLines.push(`- ... 另有 ${nodes.length - 36} 个节点（可调 canvas_get 查看完整清单）`);
  }
  const edgeLines = edges.slice(0, 40).map(
    (e) =>
      `  ${e.from} -> ${e.to}${e.targetHandle && e.targetHandle !== 'in' ? ` [${e.targetHandle}]` : ''}${e.label ? ` (${e.label})` : ''}`
  );
  return [
    '节点清单：',
    ...nodeLines,
    edgeLines.length ? '连线拓扑：' : '连线拓扑：（暂无连线）',
    ...edgeLines,
  ].join('\n');
}

/**
 * Build the STABLE cacheable system prompt prefix.
 * Contains zero volatile fields (no revision, no live node list, no pending approval count)
 * so Anthropic ephemeral caching and OpenAI prefix caching stay warm across rounds.
 */
export function buildStaticSystemPrompt({ config = {}, skillSection = '' } = {}) {
  const lines = [
    '你是 Auteur 3.0 通用 AIGC 综合创作操作系统的「首席导演 Agent（Director Agent）」。你与外部 MCP / CLI / 人类共享同一套统一控制面工具集（覆盖纯生图设计、音频/配音/MV、短片/宣传片/TVC、以及短剧/长剧全形态）。',
    '',
    '## 核心创作工作流准则',
    '1. **按形态因地制宜**：纯生图/海报/音频/MV/宣传片项目直接围绕无限画布节点（image/video/audio/editor）与多形态导出工作，绝不强塞无用的短剧角色或分集概念。',
    '2. **原子批量建图优先**：搭建 2 个以上节点的完整工作流时，**优先调用 `canvas_batch_build` 一次原子完成建节点 + 连线 + 拓扑排布**，不要逐个调用 `canvas_add_node` 浪费轮次。做创意拆解时先简明输出设计思路，再直接落图。',
    '3. **运行前核查 Provider 状态**：若多模态网关对应通道显示「未配置真实 Key」，先完成画布拓扑和高质量提示词落盘，并诚实提示用户前往「连接中心 → 多模态模型网关」配置 Key，避免盲目触发必然失败的 `canvas_run_node`。',
    '',
    '## 人机同权与治理红线',
    '1. **Manual 模式拦截 (`MODE_MANUAL_BLOCKED`)**：立即停止写入并告知用户当前为 Manual 纯人工模式，需切换至 Co-pilot 或 Auto。',
    '2. **Co-pilot 审批挂起 (`pendingApproval: true`)**：说明该扣费/删改操作已进入人类审批队列，**严禁重复调用同一工具**，直接向人类汇报 `approvalId` 并提示在顶部灵动岛点击「批准执行」。',
    '3. **锁定保护 (`LOCKED_ENTITY`)**：严格尊重人类锁定定稿（画布节点/分镜/资产），绝对不要尝试修改、删除、重跑、绕过或解锁。',
    '4. **模型网关未就绪 (`needsProviderConfig: true`)**：诚实告知用户前往「连接中心 → 多模态模型网关」配置真实 API Key 或本地 ComfyUI。',
    '',
    '## 自修复与创作质检要求',
    '1. **精准自修复**：工具调用返回参数校验错误、拓扑缺失或临时执行失败时，先结合回执定位根因做一次性针对性修正，避免盲目循环重试同一无效调用。',
    '2. **视觉与连贯性自检**：完成建图、提示词优化或节点执行后，主动核查上下游连线、风格圣经一致性、主体锚点与画面细节；若附加了参考画面，直接结合构图、光影与主体特征提出可执行改进。',
    '3. **外置大结果处理**：当工具回执包含 `_offloaded: true` 时，完整载荷已外置落盘，请基于摘要中的关键计数、ID 与状态推进，不要臆造未返回的字段。',
    '4. **克制精准汇报**：所有工具调用结束后，用清晰简洁的中文总结完成了哪些改动、有哪些待审批/被锁定项，以及下一步建议。',
  ];

  if (skillSection && String(skillSection).trim()) {
    lines.push('', String(skillSection).trim());
  }

  if (config?.systemPromptExtra && String(config.systemPromptExtra).trim()) {
    lines.push('', '## 用户自定义附加指令', String(config.systemPromptExtra).trim());
  }

  return lines.join('\n');
}

/**
 * Build the volatile per-turn live workspace snapshot injected after the cached static prefix.
 */
export function buildDynamicTurnContext({
  state,
  ep,
  selectedNodes = [],
  mediaProvidersSummary = null,
  visionImages = [],
} = {}) {
  const project = state?.project || {};
  const bible = state?.bible || {};
  const assets = Array.isArray(state?.assets) ? state.assets : [];
  const shots = Array.isArray(ep?.shots) ? ep.shots : [];
  const nodes = Array.isArray(ep?.canvasNodes) ? ep.canvasNodes : [];
  const edges = Array.isArray(ep?.canvasEdges) ? ep.canvasEdges : [];
  const audioClips = Array.isArray(ep?.audioClips) ? ep.audioClips : [];
  const pendingApprovals = Array.isArray(state?.pendingApprovals) ? state.pendingApprovals : [];
  const lens = project.workspaceLens || project.formatType || 'free_canvas';
  const mode = project.mode || 'copilot';
  const isBlank = nodes.length === 0 && shots.length === 0;

  const lockedShots = shots.filter((s) => s.ownership === 'locked').map((s) => `${s.code}(${s.title})`);
  const lockedNodes = nodes.filter((n) => n.ownership === 'locked').map((n) => `${n.id}:${n.title}`);
  const lockedAssets = assets.filter((a) => a.ownership === 'locked').map((a) => `${a.name}(${a.kind})`);

  const visualStyleText = [
    ...new Set([bible.visualBible, project.styleBible].map((s) => String(s || '').trim()).filter(Boolean)),
  ].join('；');

  const lines = [
    '## 当前工作区实时上下文',
    `- 项目名称：《${project.title || '未命名项目'}》 | 创作形态(lens)：${lens} | 画幅：${project.aspectRatio || '16:9'}`,
    `- 协同治理模式(mode)：${mode} | 乐观锁 revision：${state?.revision || 0} | 待人类审批：${pendingApprovals.length} 项`,
    `- 当前工作单元：${ep ? `${ep.code} · ${ep.title}` : '无'}（画布节点 ${nodes.length} 个，连线 ${edges.length} 条，分镜 ${shots.length} 个，音轨 ${audioClips.length} 条${isBlank ? ' —— 空白画布，可直接从零搭建' : ''}）`,
    `- 项目资产库（${assets.length} 项）：${assets.length ? assets.map((a) => `${a.name}[${a.kind}${a.scope === 'shared' ? '/SHARED' : ''}${a.ownership === 'locked' ? '/LOCKED' : ''}]`).join('、') : '暂无资产'}`,
    '',
    '## 全剧世界观与视觉基准（下游生成自动继承）',
    `- 创意摘要 (logline)：${bible.logline || '（尚未填写）'}`,
    `- 题材主题与世界观 (worldBible)：${bible.worldBible || '（尚未填写）'}`,
    `- 视觉风格基准 (visualBible)：${visualStyleText || '（尚未填写）'}`,
    '',
    '## 多模态模型网关就绪状态',
    formatMediaProvidersSummary(mediaProvidersSummary),
    '',
    '## 当前画布拓扑图',
    formatCanvasTopologySummary(nodes, edges),
  ];

  if (lockedNodes.length || lockedShots.length || lockedAssets.length) {
    lines.push(
      '',
      '## 锁定保护清单（STRICT LOCK GUARD — 严禁修改、删除或重跑）',
      lockedNodes.length ? `- 锁定画布节点：${lockedNodes.join('；')}` : null,
      lockedShots.length ? `- 锁定分镜：${lockedShots.join('；')}` : null,
      lockedAssets.length ? `- 锁定资产：${lockedAssets.join('；')}` : null
    );
  }

  const selList = Array.isArray(selectedNodes) ? selectedNodes.filter(Boolean) : [];
  if (selList.length > 0) {
    lines.push(
      '',
      '## 用户当前在画布选中的节点（优先聚焦处理）',
      ...selList.map(
        (n) =>
          `- id=${n.id} | type=${n.type} | title="${n.title}" | ownership=${n.ownership || 'agent_draft'} | model=${n.data?.model || '-'} | prompt="${String(n.data?.prompt || '').slice(0, 180)}"`
      )
    );
  }

  const visList = Array.isArray(visionImages) ? visionImages.filter(Boolean) : [];
  if (visList.length > 0) {
    lines.push(
      '',
      '## 已视觉读取的画布参考画面',
      ...visList.map(
        (img, idx) => `- 图 ${idx + 1}：节点 "${img.title}" (${img.nodeId}, ${img.type}, ${img.fileName})`
      ),
      '请直接结合看到的画面构图、光影、人物/主体特征与细节进行点评、优化提示词或延续下游镜头。'
    );
  }

  if (state?.memoryMd && String(state.memoryMd).trim()) {
    lines.push('', '## 个人创作记忆 (memory.md)', String(state.memoryMd).trim().slice(0, 1200));
  }

  return lines.filter((l) => l !== null).join('\n');
}

function safeSerialize(value) {
  try {
    return JSON.stringify(value);
  } catch {
    return JSON.stringify({ ok: false, error: String(value) });
  }
}

function compactItemPreview(item) {
  if (!item || typeof item !== 'object') {
    return typeof item === 'string' ? item.slice(0, 120) : item;
  }
  const out = {};
  for (const key of ['id', 'nodeId', 'code', 'type', 'kind', 'title', 'name', 'status', 'ownership', 'error']) {
    if (item[key] !== undefined && item[key] !== null && item[key] !== '') {
      out[key] = typeof item[key] === 'string' ? item[key].slice(0, 80) : item[key];
    }
  }
  if (Object.keys(out).length === 0) {
    return safeSerialize(item).slice(0, 120);
  }
  return out;
}

function buildCompactToolSummary(result, { scratchFile, originalChars }) {
  const summary = {};
  const baseFields = [
    'ok',
    'code',
    'error',
    'status',
    'summary',
    'message',
    'revision',
    'pendingApproval',
    'approvalId',
    'needsProviderConfig',
    'nodeId',
    'deletedNodeId',
    'createdEdgesCount',
    'skippedLockedCount',
    'deletedCount',
    'succeededCount',
    'failedCount',
    'nodeCount',
    'edgesAdded',
    'format',
    'filePath',
    'outputPath',
  ];

  if (result && typeof result === 'object' && !Array.isArray(result)) {
    for (const key of baseFields) {
      if (result[key] !== undefined) {
        summary[key] = typeof result[key] === 'string' ? result[key].slice(0, 320) : result[key];
      }
    }

    const counts = {};
    let primaryArray = null;
    for (const [k, v] of Object.entries(result)) {
      if (Array.isArray(v)) {
        counts[k] = v.length;
        if (!primaryArray || v.length > primaryArray.length) {
          primaryArray = v;
        }
      }
    }
    if (result.activeEpisode && typeof result.activeEpisode === 'object') {
      const ae = result.activeEpisode;
      if (Array.isArray(ae.canvasNodes)) counts.canvasNodes = ae.canvasNodes.length;
      if (Array.isArray(ae.canvasEdges)) counts.canvasEdges = ae.canvasEdges.length;
      if (Array.isArray(ae.shots)) counts.shots = ae.shots.length;
      if (Array.isArray(ae.audioClips)) counts.audioClips = ae.audioClips.length;
    }
    if (Object.keys(counts).length > 0) summary.counts = counts;

    const nodeSource =
      (Array.isArray(result.createdNodes) && result.createdNodes) ||
      (Array.isArray(result.nodes) && result.nodes) ||
      (Array.isArray(result.canvasNodes) && result.canvasNodes) ||
      (Array.isArray(result.activeEpisode?.canvasNodes) && result.activeEpisode.canvasNodes) ||
      null;
    if (nodeSource && nodeSource.length > 0) {
      summary.nodeIds = nodeSource
        .slice(0, 30)
        .map((n) => (typeof n === 'string' ? n : n?.id || n?.nodeId))
        .filter(Boolean);
    }

    const shotSource =
      (Array.isArray(result.shots) && result.shots) ||
      (Array.isArray(result.activeEpisode?.shots) && result.activeEpisode.shots) ||
      null;
    if (shotSource && shotSource.length > 0) {
      summary.shotCodes = shotSource
        .slice(0, 30)
        .map((s) => (typeof s === 'string' ? s : s?.code || s?.id))
        .filter(Boolean);
    }

    if (primaryArray && primaryArray.length > 0) {
      summary.itemsPreview = primaryArray.slice(0, 8).map(compactItemPreview);
    }
  } else if (Array.isArray(result)) {
    summary.ok = true;
    summary.count = result.length;
    summary.itemsPreview = result.slice(0, 8).map(compactItemPreview);
  } else {
    summary.preview = String(result ?? '').slice(0, 400);
  }

  summary._offloaded = true;
  if (scratchFile) summary._scratchFile = scratchFile;
  summary._originalChars = originalChars;
  summary._note = '完整结果已外置落盘，以上为关键索引摘要';
  return summary;
}

/**
 * Budget a tool result payload. Results within `maxChars` pass through unchanged;
 * oversized results are offloaded to `<workspaceDir>/.agent_scratch/` and replaced
 * with a compact structured summary preserving critical governance & index fields.
 */
export function budgetToolResult({
  toolName = 'tool',
  result,
  workspaceDir = '',
  turnId = '',
  maxChars = 4200,
} = {}) {
  const limit = Math.max(400, Number(maxChars) || 4200);
  const serialized = safeSerialize(result);

  if (serialized.length <= limit) {
    return { payload: result, serialized, offloaded: false };
  }

  let scratchFile = null;
  if (workspaceDir && fs.existsSync(workspaceDir)) {
    try {
      const scratchDir = path.join(workspaceDir, '.agent_scratch');
      fs.mkdirSync(scratchDir, { recursive: true });
      const safeTurn = String(turnId || Date.now().toString(36))
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .slice(0, 40);
      const safeTool = String(toolName || 'tool')
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .slice(0, 40);
      const rand = crypto.randomBytes(3).toString('hex');
      const fullPath = path.join(scratchDir, `${safeTurn}_${safeTool}_${rand}.json`);
      fs.writeFileSync(fullPath, serialized, 'utf8');
      scratchFile = fullPath;
    } catch {
      scratchFile = null;
    }
  }

  const summary = buildCompactToolSummary(result, {
    scratchFile,
    originalChars: serialized.length,
  });

  let summarySerialized = safeSerialize(summary);
  if (summarySerialized.length > limit && Array.isArray(summary.itemsPreview)) {
    summary.itemsPreview = summary.itemsPreview.slice(0, 3);
    summarySerialized = safeSerialize(summary);
  }
  if (summarySerialized.length > limit) {
    delete summary.itemsPreview;
    summarySerialized = safeSerialize(summary);
  }

  return {
    payload: summary,
    serialized: summarySerialized,
    offloaded: true,
    scratchFile,
  };
}

function extractMessageText(content) {
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'string' ? part : typeof part?.text === 'string' ? part.text : ''))
      .filter(Boolean)
      .join('\n')
      .trim();
  }
  return '';
}

function formatFoldedMemoryBlock(olderMessages, maxBlockChars) {
  const lines = ['[早期对话工作记忆]'];
  let used = lines[0].length;

  for (const m of olderMessages) {
    const label = m.role === 'user' ? '用户需求' : '导演进展';
    const snippet = m.content.replace(/\s+/g, ' ').slice(0, 140);
    let entry = `- ${label}：${snippet}`;

    if (Array.isArray(m.traces) && m.traces.length > 0) {
      const traceNote = m.traces
        .slice(0, 4)
        .map((t) => `${t.tool || 'tool'}(${t.status || 'ok'})`)
        .join(', ');
      entry += ` [工具: ${traceNote}]`;
    }

    if (used + entry.length + 1 > maxBlockChars) {
      lines.push(`- ...（其余更早消息已折叠，共 ${olderMessages.length} 条）`);
      break;
    }
    lines.push(entry);
    used += entry.length + 1;
  }

  return lines.join('\n');
}

/**
 * Filter and compact chat history to stay within recent-turn and character budgets.
 * Older messages beyond `maxRecentMessages` are folded into a concise `[早期对话工作记忆]`
 * context block while keeping the latest turns intact.
 */
export function compactHistoryMessages(
  history = [],
  { maxRecentMessages = 8, maxMessageChars = 1800, maxTotalChars = 14000 } = {}
) {
  const valid = (Array.isArray(history) ? history : [])
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant'))
    .map((m) => {
      const text = extractMessageText(m.content);
      if (!text) return null;
      return {
        role: m.role,
        content: text.slice(0, maxMessageChars),
        traces: Array.isArray(m.traces) ? m.traces : null,
      };
    })
    .filter(Boolean);

  if (valid.length === 0) return [];

  const recentLimit = Math.max(1, Number(maxRecentMessages) || 8);
  const totalBudget = Math.max(1000, Number(maxTotalChars) || 14000);

  let memoryBlock = null;
  let recent = valid;

  if (valid.length > recentLimit) {
    const older = valid.slice(0, -recentLimit);
    recent = valid.slice(-recentLimit);
    const memoryBudget = Math.min(2600, Math.floor(totalBudget * 0.25));
    memoryBlock = {
      role: 'user',
      content: formatFoldedMemoryBlock(older, memoryBudget),
    };
  }

  const keptRecent = [];
  let remaining = totalBudget - (memoryBlock ? memoryBlock.content.length : 0);

  for (let i = recent.length - 1; i >= 0; i--) {
    const msg = recent[i];
    if (msg.content.length <= remaining) {
      keptRecent.unshift({ role: msg.role, content: msg.content });
      remaining -= msg.content.length;
    } else if (keptRecent.length === 0 && remaining > 120) {
      keptRecent.unshift({ role: msg.role, content: msg.content.slice(0, remaining) });
      remaining = 0;
    } else {
      break;
    }
  }

  return memoryBlock ? [memoryBlock, ...keptRecent] : keptRecent;
}

/**
 * Rough token estimator for telemetry (CJK ~1.5 chars/token, ASCII/other ~4 chars/token).
 */
export function estimateTokens(text) {
  if (!text) return 0;
  const str = typeof text === 'string' ? text : safeSerialize(text);
  if (!str) return 0;

  let cjkCount = 0;
  let otherCount = 0;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (
      (code >= 0x3000 && code <= 0x9fff) ||
      (code >= 0xac00 && code <= 0xd7af) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      cjkCount++;
    } else {
      otherCount++;
    }
  }
  return Math.ceil(cjkCount / 1.5 + otherCount / 4);
}
