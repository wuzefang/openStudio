/**
 * Auteur 4.0 — Deterministic Creative Domain Verifier (`server/agent/creativeVerifier.mjs`)
 *
 * The "tsc" of filmmaking: deterministic, zero-LLM, sub-millisecond audiovisual audit across:
 *   1. Canvas Topology (dangling edges, cycles, empty prompts, model/type mismatch, aspect ratio drift)
 *   2. Storyboard & Pacing (speech rate overflow, missing visual prompts, broken asset refs, consistency lock)
 *   3. Disk Media Integrity (missing local `/media/...` files for completed nodes/shots)
 *
 * Zero third-party npm dependencies. Pure Node 22 ESM.
 */

import fs from 'node:fs';
import path from 'node:path';

const RUNNABLE_MEDIA_NODE_TYPES = new Set(['image', 'video', 'shot', 'audio']);
const VISUAL_NODE_TYPES = new Set(['image', 'video', 'shot', 'stage3d']);

const AUDIO_ONLY_MODEL_RE =
  /\b(audio|music|tts|voice|speech|cosyvoice|fish[\s_-]?audio|elevenlabs|minimax[\s_-]?speech|suno|udio|musicgen|ace[\s_-]?step|bark|whisper|f5[\s_-]?tts|edge[\s_-]?tts|openai[\s_-]?tts)\b/i;

const IMAGE_ONLY_MODEL_RE =
  /\b(flux|seedream|nano[\s_-]?banana|midjourney|dall[\s_-]?e|sdxl|sd3|ideogram|recraft|imagen|kolors|qwen[\s_-]?image|gpt[\s_-]?image)\b/i;

const VIDEO_ONLY_MODEL_RE =
  /\b(seedance|kling|hailuo|minimax[\s_-]?h3|happywan|wan[\s_-]?2|sora|runway|gen-?[34]|veo|vidu|pika|luma|cogvideo|hunyuan[\s_-]?video|ltx[\s_-]?video)\b/i;

const STAGE_DIRECTION_RE = /\([^()]*\)|（[^（）]*）|\[[^[\]]*\]|【[^【】]*】/g;
const CJK_CHAR_RE = /[\u4e00-\u9fff\u3400-\u4dbf\u3040-\u30ff\uac00-\ud7af]/g;
const LATIN_WORD_RE = /[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g;
const ASSET_MENTION_RE = /(?:^|[^A-Za-z0-9._%+-])@([^\s@，。；;：:！？!?,、()（）\[\]【】"'`]{1,24})/g;

function getNodeActivePreview(node) {
  const nd = node?.data || {};
  const takes = Array.isArray(nd.takeHistory) ? nd.takeHistory : [];
  if (takes.length > 0) {
    const idx = Math.min(Math.max(0, Number(nd.activeTakeIndex ?? takes.length - 1)), takes.length - 1);
    if (takes[idx]?.previewUrl) return String(takes[idx].previewUrl).trim();
    if (takes[idx]?.fileUrl) return String(takes[idx].fileUrl).trim();
  }
  return String(nd.previewUrl || nd.fileUrl || node?.previewUrl || '').trim();
}

function hasAnyNodeMedia(node) {
  const nd = node?.data || {};
  if (String(nd.previewUrl || nd.fileUrl || node?.previewUrl || '').trim()) return true;
  const takes = Array.isArray(nd.takeHistory) ? nd.takeHistory : [];
  return takes.some((t) => Boolean(String(t?.previewUrl || t?.fileUrl || '').trim()));
}

function resolveLocalMediaDiskPath(previewUrl, workspaceDir) {
  if (!workspaceDir || !previewUrl || typeof previewUrl !== 'string') return null;
  const cleaned = previewUrl.split('?')[0].split('#')[0].trim();
  if (!cleaned || cleaned.startsWith('data:') || /^https?:\/\//i.test(cleaned)) return null;

  if (cleaned.startsWith('/media/') || cleaned.startsWith('media/')) {
    const rel = cleaned.replace(/^\/?media\//, '');
    const safeRel = path.normalize(rel).replace(/^(\.\.(\/|\\|$))+/, '');
    if (!safeRel) return null;
    return path.join(workspaceDir, 'media', safeRel);
  }
  return null;
}

function computeEffectiveSpeechUnits(dialogue) {
  const stripped = String(dialogue || '').replace(STAGE_DIRECTION_RE, ' ').trim();
  if (!stripped) return 0;

  const cjkMatches = stripped.match(CJK_CHAR_RE) || [];
  const withoutCjk = stripped.replace(CJK_CHAR_RE, ' ');
  const latinWords = withoutCjk.match(LATIN_WORD_RE) || [];
  return cjkMatches.length + latinWords.length * 1.5;
}

function normalizeAssetNameVariants(name) {
  const raw = String(name || '').trim().toLowerCase();
  if (!raw) return [];
  const variants = new Set([raw]);
  const base = raw.replace(/\s*[（(\[【].*?[）)\]】]\s*/g, '').trim();
  if (base) variants.add(base);
  return [...variants];
}

function detectCanvasCycle(nodeMap, validEdges) {
  const adj = new Map();
  const inDegree = new Map();
  for (const id of nodeMap.keys()) {
    adj.set(id, []);
    inDegree.set(id, 0);
  }
  for (const e of validEdges) {
    const from = String(e.from);
    const to = String(e.to);
    adj.get(from).push(to);
    inDegree.set(to, (inDegree.get(to) || 0) + 1);
  }

  // Kahn's topological sort
  const queue = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(id);
  }
  let visitedCount = 0;
  for (let head = 0; head < queue.length; head += 1) {
    const curr = queue[head];
    visitedCount += 1;
    for (const nxt of adj.get(curr) || []) {
      const nextDeg = (inDegree.get(nxt) || 0) - 1;
      inDegree.set(nxt, nextDeg);
      if (nextDeg === 0) queue.push(nxt);
    }
  }

  if (visitedCount === nodeMap.size) return null;

  // Extract one concrete cycle path via DFS for actionable diagnostics
  const color = new Map(); // 0=unvisited, 1=visiting, 2=done
  const stack = [];
  let cyclePath = null;

  const dfs = (u) => {
    color.set(u, 1);
    stack.push(u);
    for (const v of adj.get(u) || []) {
      const c = color.get(v) || 0;
      if (c === 1) {
        const idx = stack.indexOf(v);
        cyclePath = [...stack.slice(idx), v];
        return true;
      }
      if (c === 0 && dfs(v)) return true;
    }
    stack.pop();
    color.set(u, 2);
    return false;
  };

  for (const id of nodeMap.keys()) {
    if ((inDegree.get(id) || 0) > 0 && (color.get(id) || 0) === 0) {
      if (dfs(id)) break;
    }
  }

  return cyclePath || [...inDegree.entries()].filter(([, d]) => d > 0).map(([id]) => id);
}

/**
 * Run deterministic creative & technical audit on an Auteur episode workspace.
 *
 * @param {{ state?: object, ep?: object, workspaceDir?: string }} params
 * @returns {{ ok: boolean, score: number, errorCount: number, warningCount: number, issues: Array<object>, summaryForAgent: string, checkedAt: string }}
 */
export function runCreativeAudit({ state, ep, workspaceDir = '' } = {}) {
  const nodes = Array.isArray(ep?.canvasNodes) ? ep.canvasNodes.filter((n) => n && n.id) : [];
  const edges = Array.isArray(ep?.canvasEdges) ? ep.canvasEdges.filter(Boolean) : [];
  const shots = Array.isArray(ep?.shots) ? ep.shots.filter(Boolean) : [];
  const assets = Array.isArray(state?.assets) ? state.assets.filter(Boolean) : [];
  const projectRatio = String(state?.project?.aspectRatio || '').trim();

  const issues = [];
  const pushIssue = ({ code, severity, targetType, targetId, targetLabel, message, fixHint }) => {
    issues.push({
      code,
      severity,
      targetType,
      targetId: String(targetId || ''),
      targetLabel: String(targetLabel || targetId || ''),
      message,
      fixHint,
    });
  };

  // =========================================================================
  // 1. Canvas Topology
  // =========================================================================
  const nodeMap = new Map(nodes.map((n) => [String(n.id), n]));
  const validEdges = [];

  for (const edge of edges) {
    const from = String(edge.from || '');
    const to = String(edge.to || '');
    const missingFrom = !nodeMap.has(from);
    const missingTo = !nodeMap.has(to);
    if (missingFrom || missingTo) {
      const missingDesc = [
        missingFrom ? `from="${from || '(空)'}"` : '',
        missingTo ? `to="${to || '(空)'}"` : '',
      ]
        .filter(Boolean)
        .join('、');
      pushIssue({
        code: 'CANVAS_DANGLING_EDGE',
        severity: 'error',
        targetType: 'edge',
        targetId: edge.id || `${from}->${to}`,
        targetLabel: edge.id || `${from} -> ${to}`,
        message: `连线指向不存在的节点（${missingDesc}）。`,
        fixHint: `删除无效连线 ${edge.id || `${from}->${to}`}，或重新连接到有效节点 ID。`,
      });
    } else {
      validEdges.push(edge);
    }
  }

  if (validEdges.length > 0) {
    const cycle = detectCanvasCycle(nodeMap, validEdges);
    if (cycle && cycle.length > 0) {
      const chainText = cycle
        .map((id) => {
          const n = nodeMap.get(id);
          return n?.title ? `${n.title}(${id})` : id;
        })
        .join(' → ');
      pushIssue({
        code: 'CANVAS_CYCLE_DETECTED',
        severity: 'error',
        targetType: 'canvas',
        targetId: cycle[0],
        targetLabel: '画布拓扑 DAG',
        message: `检测到有向环路：${chainText}。`,
        fixHint: `断开环路中至少一条回边（如 ${cycle[cycle.length - 2] || cycle[0]} → ${cycle[cycle.length - 1]}）以恢复合法 DAG。`,
      });
    }
  }

  for (const node of nodes) {
    const nd = node.data || {};
    const nodeType = String(node.type || '').trim();
    const label = node.title ? `${node.title} (${node.id})` : String(node.id);
    const promptText = String(nd.prompt ?? node.prompt ?? '').trim();
    const modelText = String(nd.model ?? node.model ?? '').trim();
    const nodeRatio = String(nd.aspectRatio ?? node.aspectRatio ?? '').trim();

    if (RUNNABLE_MEDIA_NODE_TYPES.has(nodeType) && !promptText && !hasAnyNodeMedia(node)) {
      pushIssue({
        code: 'CANVAS_EMPTY_PROMPT',
        severity: 'warning',
        targetType: 'node',
        targetId: node.id,
        targetLabel: label,
        message: `可执行 ${nodeType} 节点缺少提示词且尚无任何已上传/生成素材。`,
        fixHint: `为节点 ${node.id} 补充具体的 prompt 提示词，或导入本地参考素材后再执行。`,
      });
    }

    if (modelText) {
      const isVideoModel = VIDEO_ONLY_MODEL_RE.test(modelText);
      const isImageModel = IMAGE_ONLY_MODEL_RE.test(modelText);
      const isAudioModel = AUDIO_ONLY_MODEL_RE.test(modelText) && !isVideoModel && !isImageModel;

      let mismatchReason = '';
      if (nodeType === 'image' && (isAudioModel || isVideoModel)) {
        mismatchReason = `生图节点配置了${isAudioModel ? '音频/TTS' : '视频'}模型 "${modelText}"`;
      } else if (nodeType === 'video' && (isAudioModel || isImageModel)) {
        mismatchReason = `视频节点配置了${isAudioModel ? '音频/TTS' : '纯生图'}模型 "${modelText}"`;
      } else if (nodeType === 'audio' && (isImageModel || isVideoModel)) {
        mismatchReason = `音频节点配置了${isImageModel ? '生图' : '视频'}模型 "${modelText}"`;
      } else if (nodeType === 'shot' && isAudioModel) {
        mismatchReason = `分镜视觉节点配置了音频/TTS 模型 "${modelText}"`;
      }

      if (mismatchReason) {
        pushIssue({
          code: 'CANVAS_MODEL_MISMATCH',
          severity: 'error',
          targetType: 'node',
          targetId: node.id,
          targetLabel: label,
          message: `模型与节点类型不匹配：${mismatchReason}。`,
          fixHint: `将节点 ${node.id} 的 model 更换为与 "${nodeType}" 节点匹配的模型家族，或调整节点类型。`,
        });
      }
    }

    if (projectRatio && VISUAL_NODE_TYPES.has(nodeType) && nodeRatio && nodeRatio !== projectRatio) {
      pushIssue({
        code: 'ASPECT_RATIO_DRIFT',
        severity: 'warning',
        targetType: 'node',
        targetId: node.id,
        targetLabel: label,
        message: `节点画幅 ${nodeRatio} 与项目设定画幅 ${projectRatio} 不一致。`,
        fixHint: `将节点 ${node.id} 的 aspectRatio 统一为 "${projectRatio}"，避免成片拼接出现黑边或裁切。`,
      });
    }

    if (workspaceDir && node.status === 'done') {
      const previewUrl = getNodeActivePreview(node);
      const diskPath = resolveLocalMediaDiskPath(previewUrl, workspaceDir);
      if (diskPath) {
        let missing = false;
        try {
          missing = !fs.existsSync(diskPath) || fs.statSync(diskPath).size <= 0;
        } catch {
          missing = true;
        }
        if (missing) {
          pushIssue({
            code: 'MEDIA_FILE_MISSING',
            severity: 'warning',
            targetType: 'node',
            targetId: node.id,
            targetLabel: label,
            message: `节点已标记完成 (done)，但本地产物文件缺失：${previewUrl}。`,
            fixHint: `重新执行节点 ${node.id} 或切换到有效的 takeHistory 版本。`,
          });
        }
      }
    }
  }

  // =========================================================================
  // 2. Storyboard & Pacing
  // =========================================================================
  const assetIdSet = new Set(assets.filter((a) => a.id).map((a) => String(a.id)));
  const assetNameSet = new Set();
  for (const a of assets) {
    for (const v of normalizeAssetNameVariants(a.name)) {
      assetNameSet.add(v);
    }
  }

  for (const shot of shots) {
    const shotLabel = [shot.code, shot.title].filter(Boolean).join(' · ') || String(shot.id || '未命名镜头');
    const dialogue = String(shot.dialogue || '').trim();
    const dur = Number(shot.durationSec);

    if (dialogue && Number.isFinite(dur) && dur > 0) {
      const units = computeEffectiveSpeechUnits(dialogue);
      const rate = units / dur;
      if (rate > 4.6) {
        const isError = rate > 5.5;
        const recDur = Number(Math.max(1.5, units / 4.2).toFixed(1));
        const maxChars = Math.max(1, Math.floor(dur * 4.2));
        pushIssue({
          code: 'SHOT_SPEECH_RATE_OVERFLOW',
          severity: isError ? 'error' : 'warning',
          targetType: 'shot',
          targetId: shot.id || shot.code || '',
          targetLabel: shotLabel,
          message: `台词语速过高（${units.toFixed(1)} 有效字 / ${dur}s = ${rate.toFixed(1)} 字/秒，${isError ? '超过 5.5 上限' : '高于 4.6 舒适阈值'}）。`,
          fixHint: `建议将 durationSec 延长至 ≥${recDur}s，或将台词精简至约 ${maxChars} 字以内。`,
        });
      }
    }

    const visualPrompt = String(shot.visualPrompt || '').trim();
    const videoPrompt = String(shot.videoPrompt || '').trim();
    const shotPreview = String(shot.previewUrl || '').trim();

    if (!visualPrompt && !videoPrompt && !shotPreview) {
      pushIssue({
        code: 'SHOT_MISSING_VISUAL_PROMPT',
        severity: 'warning',
        targetType: 'shot',
        targetId: shot.id || shot.code || '',
        targetLabel: shotLabel,
        message: '分镜缺少 visualPrompt、videoPrompt 且无预览画面。',
        fixHint: `为分镜 ${shot.code || shot.id} 补充完整的画面构图与运镜提示词。`,
      });
    }

    // Broken castIds references
    if (Array.isArray(shot.castIds) && shot.castIds.length > 0) {
      const brokenIds = shot.castIds.map(String).filter((cid) => cid && !assetIdSet.has(cid));
      if (brokenIds.length > 0) {
        pushIssue({
          code: 'SHOT_BROKEN_ASSET_REF',
          severity: 'error',
          targetType: 'shot',
          targetId: shot.id || shot.code || '',
          targetLabel: shotLabel,
          message: `分镜 castIds 引用了不存在的资产 ID：${brokenIds.join(', ')}。`,
          fixHint: `移除失效 castIds 或在资产库创建对应资产后重新绑定。`,
        });
      }
    }

    // Broken @name references inside visualPrompt / videoPrompt when assets exist
    if (assets.length > 0 && (visualPrompt || videoPrompt)) {
      const combinedPrompt = `${visualPrompt}\n${videoPrompt}`;
      const missingMentions = new Set();
      let match;
      ASSET_MENTION_RE.lastIndex = 0;
      while ((match = ASSET_MENTION_RE.exec(combinedPrompt)) !== null) {
        const rawMention = String(match[1] || '').trim();
        if (!rawMention) continue;
        const lowerMention = rawMention.toLowerCase();
        if (!assetNameSet.has(lowerMention)) {
          missingMentions.add(rawMention);
        }
      }
      if (missingMentions.size > 0) {
        const list = [...missingMentions].map((m) => `@${m}`).join('、');
        pushIssue({
          code: 'SHOT_BROKEN_ASSET_REF',
          severity: 'error',
          targetType: 'shot',
          targetId: shot.id || shot.code || '',
          targetLabel: shotLabel,
          message: `提示词中的资产引用 ${list} 在当前资产库中无匹配项。`,
          fixHint: `核对资产名称拼写（可用资产：${assets.slice(0, 6).map((a) => a.name).join('、')}），或先在资产库建档。`,
        });
      }
    }

    // Disk media integrity for shots referencing local /media/ assets
    if (workspaceDir && shotPreview) {
      const diskPath = resolveLocalMediaDiskPath(shotPreview, workspaceDir);
      if (diskPath) {
        let missing = false;
        try {
          missing = !fs.existsSync(diskPath) || fs.statSync(diskPath).size <= 0;
        } catch {
          missing = true;
        }
        if (missing) {
          pushIssue({
            code: 'MEDIA_FILE_MISSING',
            severity: 'warning',
            targetType: 'shot',
            targetId: shot.id || shot.code || '',
            targetLabel: shotLabel,
            message: `分镜引用的本地媒体文件缺失：${shotPreview}。`,
            fixHint: `重新生成分镜 ${shot.code || shot.id} 对应画面或修复本地路径。`,
          });
        }
      }
    }
  }

  if ((ep?.consistencyLock?.locked === true || ep?.consistencyLock?.enabled === true) && shots.length > 0) {
    const hasAnchoredAsset = assets.some(
      (a) =>
        a.ownership === 'locked' ||
        a.locked === true ||
        Boolean(String(a.visualAnchor || '').trim()) ||
        Boolean(String(a.previewUrl || '').trim())
    );
    if (!hasAnchoredAsset) {
      pushIssue({
        code: 'CONSISTENCY_LOCK_UNANCHORED',
        severity: 'warning',
        targetType: 'episode',
        targetId: ep.id || ep.code || 'episode',
        targetLabel: ep.title || ep.code || '当前分集',
        message: '已开启 consistencyLock 一致性锁，但资产库中尚无任何已锁定或带视觉锚点/参考图的资产。',
        fixHint: '请至少锁定一个角色/场景核心资产或生成三视图参考图后再批量出图出片。',
      });
    }
  }

  // =========================================================================
  // 3. Scoring & Agent Summary
  // =========================================================================
  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;
  const score = Math.max(0, Math.min(100, 100 - errorCount * 15 - warningCount * 5));

  let summaryForAgent = '';
  if (issues.length > 0) {
    const ordered = [
      ...issues.filter((i) => i.severity === 'error'),
      ...issues.filter((i) => i.severity === 'warning'),
    ];
    const lines = [
      `视听审计得分 ${score}/100（${errorCount} 错误 / ${warningCount} 警告）：`,
    ];
    for (const item of ordered.slice(0, 12)) {
      const tag = item.severity === 'error' ? 'ERROR' : 'WARN';
      lines.push(`- [${tag}] ${item.code} (${item.targetLabel}): ${item.message} 修复建议：${item.fixHint}`);
    }
    if (ordered.length > 12) {
      lines.push(`- …其余 ${ordered.length - 12} 条问题请查看完整 issues 列表。`);
    }
    summaryForAgent = lines.join('\n');
  }

  return {
    ok: errorCount === 0,
    score,
    errorCount,
    warningCount,
    issues,
    summaryForAgent,
    checkedAt: new Date().toISOString(),
  };
}
