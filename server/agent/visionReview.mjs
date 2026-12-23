/**
 * Auteur 4.0 — Real FFmpeg Frame Extraction & Multimodal Vision Review Engine
 * (`server/agent/visionReview.mjs`)
 *
 * Capabilities:
 *   1. `extractAnnotatedFrameForVision` — extracts 1 real PNG frame via FFmpeg with a visible
 *      red reticle box at `(xPct, yPct, radiusPct)` + collects up to 2 local asset reference images.
 *   2. `analyzeReviewAnnotationWithVision` — calls configured multimodal Vision LLM for real
 *      visual observation & structured revision; returns honest `fallbackReason` on unavailability.
 *   3. `enrichVideoSkeletonWithVision` — inspects up to 4 evenly spaced deconstructed keyframes
 *      with Vision LLM to enrich framing, camera movement, lighting/palette, and concrete prompts.
 *
 * Zero third-party npm dependencies. Pure Node 22 ESM.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { callSingleTurnVision } from './providers.mjs';

const execFileAsync = promisify(execFile);

const VIDEO_EXTS = new Set(['.mp4', '.mov', '.webm', '.mkv', '.m4v', '.avi']);
const IMAGE_MIME_BY_EXT = Object.freeze({
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
});
const MAX_VISION_IMAGE_BYTES = 3 * 1024 * 1024;

function sanitizeToken(raw, fallback = 'item') {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
  return cleaned || fallback;
}

function clampNumber(raw, minVal, maxVal, fallback) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(maxVal, Math.max(minVal, n));
}

function isLoopbackUrl(url) {
  const s = String(url || '').toLowerCase();
  return s.includes('127.0.0.1') || s.includes('localhost') || s.includes('[::1]');
}

function checkExternalLlmReady(cfg) {
  if (!cfg || typeof cfg !== 'object') {
    return { ready: false, reason: '未提供外部多模态大模型配置' };
  }
  const provider = String(cfg.provider || 'local').trim();
  const model = String(cfg.model || '').trim();
  const apiKey = String(cfg.apiKey || '').trim();
  const baseUrl = String(cfg.baseUrl || '').trim();

  if (provider === 'local') {
    return { ready: false, reason: '当前为本地离线引擎，未配置外部多模态大模型' };
  }
  if (!model) {
    return { ready: false, reason: `外部 Provider (${provider}) 未配置模型名称` };
  }
  if (!apiKey && !isLoopbackUrl(baseUrl)) {
    return { ready: false, reason: `外部 Provider (${provider}) 缺少 API Key` };
  }
  return { ready: true, reason: '' };
}

function resolveSafeSubdirFile(workspaceDir, subdir, rawRel) {
  if (!workspaceDir || !rawRel) return null;
  let rel = String(rawRel);
  try {
    rel = decodeURIComponent(rel);
  } catch {
    // keep raw rel
  }
  const stripped = rel.replace(/^[\\/]+/, '');
  if (!stripped || /^[a-zA-Z]:/.test(stripped) || path.isAbsolute(stripped)) {
    return null;
  }
  const root = path.resolve(workspaceDir, subdir);
  const full = path.resolve(root, path.normalize(stripped));
  if (!full.startsWith(root + path.sep)) return null;
  try {
    if (fs.existsSync(full) && fs.statSync(full).isFile()) return full;
  } catch {
    // ignore
  }
  return null;
}

function resolveDiskMediaPath(previewUrl, workspaceDir) {
  if (!previewUrl || typeof previewUrl !== 'string' || !workspaceDir) return null;
  const cleaned = previewUrl.split('?')[0].split('#')[0].trim();
  if (!cleaned || cleaned.startsWith('data:') || /^https?:\/\//i.test(cleaned)) {
    return null;
  }

  if (cleaned.startsWith('/media/') || cleaned.startsWith('media/')) {
    return resolveSafeSubdirFile(workspaceDir, 'media', cleaned.replace(/^\/?media\//, ''));
  }

  if (cleaned.startsWith('/exports/') || cleaned.startsWith('exports/')) {
    return resolveSafeSubdirFile(workspaceDir, 'exports', cleaned.replace(/^\/?exports\//, ''));
  }

  const projMatch = cleaned.match(/^\/project-media\/[^/]+\/(.+)$/);
  if (projMatch && projMatch[1]) {
    return resolveSafeSubdirFile(workspaceDir, 'media', projMatch[1]);
  }

  return null;
}

function readRasterImagePayload(absPath, meta = {}) {
  if (!absPath) return null;
  const ext = path.extname(absPath).toLowerCase();
  const mimeType = IMAGE_MIME_BY_EXT[ext];
  if (!mimeType) return null;

  try {
    if (!fs.existsSync(absPath)) return null;
    const stat = fs.statSync(absPath);
    if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_VISION_IMAGE_BYTES) return null;
    const base64 = fs.readFileSync(absPath).toString('base64');
    return {
      mimeType,
      base64,
      dataUrl: `data:${mimeType};base64,${base64}`,
      ...meta,
    };
  } catch {
    return null;
  }
}

function getNodeActivePreviewUrl(node) {
  const nd = node?.data || {};
  const takes = Array.isArray(nd.takeHistory) ? nd.takeHistory : [];
  if (takes.length > 0) {
    const idx = Math.min(Math.max(0, Number(nd.activeTakeIndex ?? takes.length - 1)), takes.length - 1);
    if (takes[idx]?.previewUrl) return String(takes[idx].previewUrl).trim();
  }
  return String(nd.previewUrl || node?.previewUrl || '').trim();
}

function collectAssetRefImages(state, shot, workspaceDir, maxCount = 2) {
  const assets = Array.isArray(state?.assets) ? state.assets : [];
  if (!workspaceDir || assets.length === 0 || maxCount <= 0) return [];

  const castSet = new Set(Array.isArray(shot?.castIds) ? shot.castIds.map(String) : []);
  const prioritized = [...assets].sort((a, b) => {
    const score = (item) => {
      let s = 0;
      if (item?.id && castSet.has(String(item.id))) s += 4;
      if (item?.ownership === 'locked' || item?.locked === true) s += 2;
      if (item?.kind === 'character' || item?.kind === 'scene') s += 1;
      return s;
    };
    return score(b) - score(a);
  });

  const refs = [];
  const seen = new Set();
  for (const asset of prioritized) {
    if (refs.length >= maxCount) break;
    const diskPath = resolveDiskMediaPath(asset?.previewUrl, workspaceDir);
    if (!diskPath || seen.has(diskPath)) continue;
    const payload = readRasterImagePayload(diskPath, {
      title: `参考资产: ${asset.name || asset.id || '未命名'}`,
      assetId: asset.id || '',
      kind: asset.kind || '',
      fileName: path.basename(diskPath),
    });
    if (payload) {
      seen.add(diskPath);
      refs.push(payload);
    }
  }
  return refs;
}

function computeLocalSeekSeconds({ sourceKind, annotation, shot, ep }) {
  const rawTime = Math.max(0, Number(annotation?.timeSec) || 0);
  if (sourceKind !== 'shot' || !shot || !Array.isArray(ep?.shots) || ep.shots.length === 0) {
    return rawTime;
  }

  let cursor = 0;
  for (const s of ep.shots) {
    const dur = Math.max(0.5, Number(s?.durationSec) || 3);
    if (s && s.id === shot.id) {
      if (rawTime >= cursor && rawTime <= cursor + dur) {
        return Number(Math.max(0, rawTime - cursor).toFixed(3));
      }
      return rawTime > dur ? Number((dur * 0.5).toFixed(3)) : rawTime;
    }
    cursor += dur;
  }
  return rawTime;
}

function safeParseJsonObject(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return null;

  const unfenced = text
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    const parsed = JSON.parse(unfenced);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch {
    // try substring extraction below
  }

  const start = unfenced.indexOf('{');
  const end = unfenced.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      const parsed = JSON.parse(unfenced.slice(start, end + 1));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Extract 1 annotated PNG frame via FFmpeg with a visible red box/reticle around
 * `(annotation.xPct, annotation.yPct, annotation.radiusPct)` and collect up to 2 local asset refs.
 *
 * @param {{ ep?: object, annotation?: object, shot?: object, node?: object, state?: object, workspaceDir?: string }} params
 */
export async function extractAnnotatedFrameForVision({
  ep,
  annotation,
  shot,
  node,
  state,
  workspaceDir = '',
} = {}) {
  const refImages = collectAssetRefImages(state, shot, workspaceDir, 2);
  if (!workspaceDir) {
    return { ok: false, frameUrl: '', framePath: '', frameImage: null, refImages };
  }

  const candidates = [
    { kind: 'shot', url: shot?.previewUrl },
    { kind: 'node', url: getNodeActivePreviewUrl(node) },
    { kind: 'animatic', url: ep?.draftAnimaticUrl },
  ];

  let srcPath = null;
  let sourceKind = '';
  let srcUrl = '';
  for (const c of candidates) {
    const resolved = resolveDiskMediaPath(c.url, workspaceDir);
    if (!resolved) continue;
    const ext = path.extname(resolved).toLowerCase();
    if (VIDEO_EXTS.has(ext) || Boolean(IMAGE_MIME_BY_EXT[ext])) {
      srcPath = resolved;
      sourceKind = c.kind;
      srcUrl = String(c.url || '').trim();
      break;
    }
  }

  if (!srcPath) {
    return { ok: false, frameUrl: '', framePath: '', frameImage: null, refImages };
  }

  const outDir = path.join(workspaceDir, 'media', '_review_frames');
  fs.mkdirSync(outDir, { recursive: true });
  const annToken = sanitizeToken(annotation?.id || Date.now().toString(36), 'ann');
  const fileName = `ann_${annToken}.png`;
  const framePath = path.join(outDir, fileName);
  const frameUrl = `/media/_review_frames/${fileName}`;

  const xPct = clampNumber(annotation?.xPct, 0, 100, 50) / 100;
  const yPct = clampNumber(annotation?.yPct, 0, 100, 50) / 100;
  const rPct = clampNumber(annotation?.radiusPct, 4, 30, 10) / 100;

  const x0 = Math.max(0, Math.min(1 - rPct * 2, xPct - rPct));
  const y0 = Math.max(0, Math.min(1 - rPct * 2, yPct - rPct));
  const wRatio = Math.min(1 - x0, rPct * 2);
  const hRatio = Math.min(1 - y0, rPct * 2);
  const dotX = Math.max(0, Math.min(0.984, xPct - 0.008));
  const dotY = Math.max(0, Math.min(0.984, yPct - 0.008));

  const vf = [
    "scale='min(960,iw)':-2",
    `drawbox=x=iw*${x0.toFixed(4)}:y=ih*${y0.toFixed(4)}:w=iw*${wRatio.toFixed(4)}:h=ih*${hRatio.toFixed(4)}:color=red@0.92:t=4`,
    `drawbox=x=iw*${dotX.toFixed(4)}:y=ih*${dotY.toFixed(4)}:w=iw*0.016:h=ih*0.016:color=yellow@0.95:t=fill`,
  ].join(',');

  const ext = path.extname(srcPath).toLowerCase();
  const isVideo = VIDEO_EXTS.has(ext);
  const seekSec = isVideo ? computeLocalSeekSeconds({ sourceKind, annotation, shot, ep }) : 0;

  const runFfmpegExtract = async (ss) => {
    const args = [
      '-y',
      ...(isVideo && ss > 0 ? ['-ss', String(ss)] : []),
      '-i',
      srcPath,
      '-vframes',
      '1',
      '-vf',
      vf,
      framePath,
    ];
    await execFileAsync('ffmpeg', args, { timeout: 15000, windowsHide: true });
    return fs.existsSync(framePath) && fs.statSync(framePath).size > 0;
  };

  let extracted = false;
  try {
    extracted = await runFfmpegExtract(seekSec);
  } catch {
    extracted = false;
  }
  if (!extracted && isVideo && seekSec > 0) {
    try {
      extracted = await runFfmpegExtract(0);
    } catch {
      extracted = false;
    }
  }

  if (extracted) {
    const frameImage = readRasterImagePayload(framePath, {
      title: '审片红框标注帧',
      fileName,
    });
    if (frameImage) {
      return { ok: true, frameUrl, framePath, frameImage, refImages };
    }
  }

  // Graceful fallback for static raster images if FFmpeg is unavailable
  if (!isVideo) {
    const rawImage = readRasterImagePayload(srcPath, {
      title: '原画审片帧',
      fileName: path.basename(srcPath),
    });
    if (rawImage) {
      return { ok: true, frameUrl: srcUrl, framePath: srcPath, frameImage: rawImage, refImages };
    }
  }

  return { ok: false, frameUrl: '', framePath: '', frameImage: null, refImages };
}

/**
 * Analyze a director's spatial/timecode review annotation using real multimodal Vision LLM.
 * Returns `{ ok: false, usedVision: false, fallbackReason }` when Vision LLM is unavailable
 * so callers can fall back honestly to rule-based revision with zero fake claims.
 */
export async function analyzeReviewAnnotationWithVision({
  annotation,
  shot,
  node,
  ep,
  state,
  workspaceDir = '',
  agentConfig,
} = {}) {
  const frameRes = await extractAnnotatedFrameForVision({
    ep,
    annotation,
    shot,
    node,
    state,
    workspaceDir,
  });

  const llmStatus = checkExternalLlmReady(agentConfig);
  if (!llmStatus.ready) {
    return {
      ok: false,
      usedVision: false,
      frameUrl: frameRes.frameUrl || '',
      fallbackReason: llmStatus.reason,
    };
  }

  const images = [];
  if (frameRes.frameImage) images.push(frameRes.frameImage);
  for (const ref of frameRes.refImages) images.push(ref);

  const baseDuration = Number(shot?.durationSec ?? node?.data?.durationSec ?? 3.5);
  const currentVisual = String(shot?.visualPrompt || node?.data?.prompt || shot?.title || node?.title || '').trim();
  const currentVideo = String(shot?.videoPrompt || currentVisual).trim();

  const systemPrompt = [
    '你是影视与 AIGC 审片室的首席视觉导演（Multimodal Review Director）。',
    '你会收到一张带红色方框与黄点标记的真实画面截帧（以及最多 2 张项目参考资产图），红框精确标出了导演点击批注的问题区域。',
    '请先基于真实像素观察红框内外的人物、构图、光影、道具或一致性问题，再结合导演批注输出可直接执行的镜头修订方案。',
    '严格只输出一个合法 JSON 对象，不要包含 Markdown 代码块或任何额外解释，字段必须为：',
    '{',
    '  "visualObservation": "你从画面红框区域实际看到的问题与细节描述（1-2句，若无图像则诚实说明）",',
    '  "nextFraming": "修订后的景别（如 特写 Close-Up / 中近景 MCU / 全景 Wide）",',
    '  "nextCameraMove": "修订后的运镜（如 缓慢前推 Dolly In / 固定机位 Static）",',
    '  "nextDuration": 3.5,',
    '  "nextVisual": "修订后的完整高质量生图/关键帧提示词（直接融入修改，禁止只追加 [审片修订] 标签）",',
    '  "nextVideo": "修订后的完整高质量视频动作/运镜提示词",',
    '  "summary": "一句简洁中文修订摘要"',
    '}',
  ].join('\n');

  const userText = [
    `## 审片批注`,
    `- 时间码：${Number(annotation?.timeSec || 0).toFixed(2)}s`,
    `- 标注位置：x=${annotation?.xPct ?? 50}%, y=${annotation?.yPct ?? 50}%, 半径=${annotation?.radiusPct ?? 10}%`,
    `- 导演意见：「${String(annotation?.note || '').trim()}」`,
    '',
    `## 当前镜头 / 节点参数`,
    `- 标题：${shot?.code ? `${shot.code} · ` : ''}${shot?.title || node?.title || '未命名'}`,
    `- 当前景别：${shot?.framing || '未指定'}`,
    `- 当前运镜：${shot?.cameraMove || '未指定'}`,
    `- 当前时长：${baseDuration}s`,
    `- 当前画面提示词：${currentVisual || '（空）'}`,
    `- 当前视频提示词：${currentVideo || '（空）'}`,
    shot?.dialogue ? `- 当前台词：${shot.dialogue}` : '',
    images.length > 0
      ? `- 附图说明：共 ${images.length} 张（${frameRes.frameImage ? '图 1 为红框标注帧' : ''}${frameRes.refImages.length > 0 ? `${frameRes.frameImage ? '，其余' : '全部'}为项目参考资产图` : ''}）`
      : '- 附图说明：当前镜头暂无本地画面文件，请结合文本参数给出专业修订。',
  ]
    .filter(Boolean)
    .join('\n');

  let visionRes;
  try {
    visionRes = await callSingleTurnVision({
      cfg: agentConfig,
      systemPrompt,
      userText,
      images,
      maxTokens: 900,
    });
  } catch (err) {
    return {
      ok: false,
      usedVision: false,
      frameUrl: frameRes.frameUrl || '',
      fallbackReason: `视觉大模型调用异常：${err?.message || String(err)}`,
    };
  }

  if (!visionRes?.ok) {
    return {
      ok: false,
      usedVision: false,
      frameUrl: frameRes.frameUrl || '',
      fallbackReason:
        visionRes?.reason ||
        (visionRes?.unsupported ? '当前配置的模型不支持多模态视觉输入' : '视觉大模型调用失败'),
    };
  }

  const parsed = safeParseJsonObject(visionRes.text);
  if (!parsed || (!String(parsed.nextVisual || '').trim() && !String(parsed.summary || '').trim())) {
    return {
      ok: false,
      usedVision: false,
      frameUrl: frameRes.frameUrl || '',
      fallbackReason: '视觉大模型返回内容无法解析为有效的修订 JSON',
    };
  }

  const parsedDur = Number(parsed.nextDuration);
  const nextDuration =
    Number.isFinite(parsedDur) && parsedDur >= 0.8 && parsedDur <= 30
      ? Number(parsedDur.toFixed(2))
      : baseDuration;
  const nextFraming = String(parsed.nextFraming || shot?.framing || '').trim();
  const nextCameraMove = String(parsed.nextCameraMove || shot?.cameraMove || '').trim();
  const nextVisual = String(parsed.nextVisual || currentVisual).trim();
  const nextVideo = String(parsed.nextVideo || parsed.nextVisual || currentVideo || nextVisual).trim();
  const visualObservation = String(parsed.visualObservation || '').trim();
  const summary = String(parsed.summary || visualObservation || '视觉多模态审片修订完成').trim();

  return {
    ok: true,
    usedVision: Boolean(frameRes.frameImage),
    frameUrl: frameRes.frameUrl || '',
    visualObservation,
    nextFraming,
    nextCameraMove,
    nextDuration,
    nextVisual,
    nextVideo,
    summary,
  };
}

/**
 * Inspect up to 4 evenly spaced keyframes from a deconstructed video skeleton via Vision LLM
 * and merge real framing, camera movement, lighting/palette, and concrete prompt analysis onto `skeleton.shots`.
 */
export async function enrichVideoSkeletonWithVision({
  skeleton,
  state,
  workspaceDir = '',
  agentConfig,
} = {}) {
  const shots = Array.isArray(skeleton?.shots) ? skeleton.shots : [];
  if (shots.length === 0) {
    return {
      enriched: false,
      visionShotCount: 0,
      visualSummary: '',
      fallbackReason: '扒片骨架中没有可分析的镜头',
    };
  }

  const llmStatus = checkExternalLlmReady(agentConfig);
  if (!llmStatus.ready) {
    return {
      enriched: false,
      visionShotCount: 0,
      visualSummary: '',
      fallbackReason: llmStatus.reason,
    };
  }

  const available = [];
  for (const s of shots) {
    const diskPath =
      (s?.keyframePath && fs.existsSync(s.keyframePath) ? s.keyframePath : null) ||
      resolveDiskMediaPath(s?.keyframeUrl, workspaceDir);
    if (!diskPath) continue;
    const payload = readRasterImagePayload(diskPath, {
      title: `镜头 #${s.index}`,
      fileName: path.basename(diskPath),
    });
    if (payload) {
      available.push({ shot: s, image: payload });
    }
  }

  if (available.length === 0) {
    return {
      enriched: false,
      visionShotCount: 0,
      visualSummary: '',
      fallbackReason: '本地未找到可读的扒片关键帧 PNG',
    };
  }

  // Pick up to 4 evenly spaced shots
  let picked = available;
  if (available.length > 4) {
    const n = available.length;
    const indices = [...new Set([0, Math.round((n - 1) / 3), Math.round((2 * (n - 1)) / 3), n - 1])];
    picked = indices.map((i) => available[i]);
  }

  const systemPrompt = [
    '你是专业电影拉片与 AIGC 视听拆解导演。',
    '你会按顺序收到最多 4 张从本地参考视频提取的真实关键帧。',
    '请基于真实画面内容分析每个镜头的景别、运镜倾向、光影色调，并输出可直接用于 AI 生图/生视频的高质量复刻提示词。',
    '严格只输出一个合法 JSON 对象，禁止 Markdown 围栏或多余文字：',
    '{',
    '  "visualSummary": "整体视觉风格、色调、光影语言与剪辑节奏总结（2-3句）",',
    '  "shots": [',
    '    {',
    '      "index": 1,',
    '      "framingHint": "准确景别（如 特写 Close-Up / 中景 Medium / 全景 Wide）",',
    '      "cameraMove": "运镜倾向（如 缓慢前推 / 手持跟拍 / 固定机位）",',
    '      "lightingPalette": "光影方向与主色调描述",',
    '      "suggestedPrompt": "具体画面主体、构图、材质、光影与镜头运动的高质量中文提示词"',
    '    }',
    '  ]',
    '}',
  ].join('\n');

  const userText = [
    `参考视频：《${skeleton.title || '未命名参考视频'}》（总长 ${skeleton.durationSec || 0}s，分辨率 ${skeleton.width || 0}x${skeleton.height || 0}）`,
    state?.project?.genre ? `目标项目题材：${state.project.genre}` : '',
    '请按以下顺序分析附带的关键帧（index 必须与下列编号一一对应）：',
    ...picked.map(
      ({ shot }, idx) =>
        `- 图 ${idx + 1} → index=${shot.index}（${Number(shot.startSec || 0).toFixed(1)}s–${Number(shot.endSec || 0).toFixed(1)}s，时长 ${Number(shot.durationSec || 0).toFixed(1)}s，节奏位：${shot.pacingRole || ''}）`
    ),
  ]
    .filter(Boolean)
    .join('\n');

  let visionRes;
  try {
    visionRes = await callSingleTurnVision({
      cfg: agentConfig,
      systemPrompt,
      userText,
      images: picked.map((p) => p.image),
      maxTokens: 1200,
    });
  } catch (err) {
    return {
      enriched: false,
      visionShotCount: 0,
      visualSummary: '',
      fallbackReason: `视觉扒片调用异常：${err?.message || String(err)}`,
    };
  }

  if (!visionRes?.ok) {
    return {
      enriched: false,
      visionShotCount: 0,
      visualSummary: '',
      fallbackReason:
        visionRes?.reason ||
        (visionRes?.unsupported ? '当前配置的模型不支持多模态视觉输入' : '视觉扒片调用失败'),
    };
  }

  const parsed = safeParseJsonObject(visionRes.text);
  if (!parsed || !Array.isArray(parsed.shots)) {
    return {
      enriched: false,
      visionShotCount: 0,
      visualSummary: '',
      fallbackReason: '视觉扒片返回内容无法解析为镜头列表 JSON',
    };
  }

  const shotByIndex = new Map(shots.map((s) => [Number(s.index), s]));
  let visionShotCount = 0;

  for (const item of parsed.shots) {
    if (!item || typeof item !== 'object') continue;
    const target = shotByIndex.get(Number(item.index));
    if (!target) continue;

    if (String(item.framingHint || '').trim()) target.framingHint = String(item.framingHint).trim();
    if (String(item.cameraMove || '').trim()) target.cameraMove = String(item.cameraMove).trim();
    if (String(item.lightingPalette || '').trim()) target.lightingPalette = String(item.lightingPalette).trim();
    if (String(item.suggestedPrompt || '').trim()) target.suggestedPrompt = String(item.suggestedPrompt).trim();
    target.visionAnalyzed = true;
    visionShotCount += 1;
  }

  const visualSummary = String(parsed.visualSummary || '').trim();
  if (visualSummary) {
    skeleton.visualSummary = visualSummary;
  }

  if (visionShotCount === 0) {
    return {
      enriched: false,
      visionShotCount: 0,
      visualSummary,
      fallbackReason: '视觉模型未返回可匹配的镜头分析编号',
    };
  }

  return {
    enriched: true,
    visionShotCount,
    visualSummary,
  };
}
