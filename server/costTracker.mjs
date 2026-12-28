/**
 * OpenStudio — Shot-Level Cost Estimator, Budget Ledger & Asset Dirty-Propagation (`server/costTracker.mjs`)
 *
 * Pure Node 22 ESM module with zero third-party dependencies.
 * Provides:
 *   1. Pre-run cost estimation per shot/model/stage (keyframe, video, tts, lipsync).
 *   2. Episode-level budget & reroll cost ledger (`summarizeEpisodeBudget`).
 *   3. Cross-episode asset update propagation (`markDependentShotsDirty`) so updating a character
 *      turnaround or outfit highlights downstream shots without clobbering `locked` finals.
 */

import { MODEL_CAPABILITIES_2026 } from './smartRouter.mjs';

const DEFAULT_STAGE_RATES = Object.freeze({
  image: 0.035,
  videoPerSec: 0.2,
  audioPer1kChars: 0.015,
  lipsyncPerSec: 0.12,
});

function lookupModelPricing(modelId = '', customModels = []) {
  const id = String(modelId || '').trim();
  if (Array.isArray(customModels)) {
    const custom = customModels.find(
      (m) => m && (m.id === id || m.modelId === id || m.name === id) && Number(m.costPerUnit) > 0
    );
    if (custom) {
      return {
        costPerUnitUsd: Number(custom.costPerUnit),
        costPerSecUsd: Number(custom.costPerUnit),
        source: 'custom_registry',
      };
    }
  }
  const preset = MODEL_CAPABILITIES_2026[id];
  if (preset) {
    return {
      costPerUnitUsd: preset.costPerUnitUsd ?? null,
      costPerSecUsd: preset.costPerSecUsd ?? null,
      source: 'preset_2026',
    };
  }
  const lower = id.toLowerCase();
  if (lower.includes('comfyui') || lower.includes('local') || lower.includes('ollama')) {
    return { costPerUnitUsd: 0, costPerSecUsd: 0, source: 'local_free' };
  }
  if (lower.includes('seedance-2-6') || lower.includes('4k')) {
    return { costPerUnitUsd: 0.04, costPerSecUsd: 0.28, source: 'heuristic' };
  }
  if (lower.includes('veo-3') || lower.includes('sora-2')) {
    return { costPerUnitUsd: 0.04, costPerSecUsd: 0.35, source: 'heuristic' };
  }
  if (lower.includes('turbo') || lower.includes('fast') || lower.includes('flash') || lower.includes('wan')) {
    return { costPerUnitUsd: 0.015, costPerSecUsd: 0.09, source: 'heuristic' };
  }
  if (lower.includes('kling')) {
    return { costPerUnitUsd: 0.03, costPerSecUsd: 0.22, source: 'heuristic' };
  }
  return {
    costPerUnitUsd: DEFAULT_STAGE_RATES.image,
    costPerSecUsd: DEFAULT_STAGE_RATES.videoPerSec,
    source: 'default',
  };
}

/**
 * Estimate USD cost for running a single shot or batch takes.
 */
export function estimateShotCost(shot = {}, options = {}) {
  const stage = options.stage || 'video';
  const modelId = options.modelId || shot.model || '';
  const durationSec = Math.max(1, Number(options.durationSec ?? shot.durationSec ?? 5));
  const takesCount = Math.max(1, Number(options.takesCount || 1));
  const pricing = lookupModelPricing(modelId, options.customModels);

  let unitCost = 0;
  if (stage === 'image' || stage === 'keyframe' || stage === 'inpaint') {
    unitCost = pricing.costPerUnitUsd ?? DEFAULT_STAGE_RATES.image;
  } else if (stage === 'audio' || stage === 'tts') {
    const chars = Math.max(10, String(shot.dialogue || shot.audioNote || '').length);
    unitCost = (chars / 1000) * DEFAULT_STAGE_RATES.audioPer1kChars;
  } else if (stage === 'lipsync') {
    unitCost = (pricing.costPerSecUsd ?? DEFAULT_STAGE_RATES.lipsyncPerSec) * durationSec;
  } else {
    // video / extend
    unitCost = (pricing.costPerSecUsd ?? DEFAULT_STAGE_RATES.videoPerSec) * durationSec;
  }

  return Number((unitCost * takesCount).toFixed(4));
}

function isRealMediaUrl(url = '') {
  const s = String(url || '').trim();
  if (!s) return false;
  if (s.endsWith('.svg') || s.includes('.svg?')) return false;
  return true;
}

/**
 * Per-Shot Reroll Circuit Breaker: prevents blind reroll spend by halting generation
 * once a single shot exceeds max takes or max USD spend (director can explicitly override).
 */
export function checkShotCircuitBreaker(shot = {}, episode = {}, options = {}) {
  const maxRerollsPerShot = Math.max(1, Number(options.maxRerollsPerShot ?? 5));
  const maxCostPerShotUsd = Math.max(0.25, Number(options.maxCostPerShotUsd ?? 3.0));
  const deckTakes = Array.isArray(shot?.directorDeck?.takes) ? shot.directorDeck.takes : [];
  const linkedNodes = Array.isArray(episode?.canvasNodes)
    ? episode.canvasNodes.filter((n) => n && n.refId === shot.id)
    : [];
  let nodeTakeCount = 0;
  let nodeSpent = 0;
  for (const node of linkedNodes) {
    const hist = Array.isArray(node?.data?.takeHistory) ? node.data.takeHistory : [];
    nodeTakeCount += hist.length;
    for (const t of hist) nodeSpent += Math.max(0, Number(t?.costUsd || 0));
  }
  const takeCount = Math.max(deckTakes.length, nodeTakeCount, Number(shot?.rerollCount || 0));
  const spentUsd = Number(Math.max(Number(shot?.costUsd || 0), nodeSpent).toFixed(4));

  const trippedByTakes = takeCount >= maxRerollsPerShot;
  const trippedByCost = spentUsd >= maxCostPerShotUsd;
  const tripped = trippedByTakes || trippedByCost;
  let reason = '';
  if (trippedByTakes && trippedByCost) {
    reason = `单镜算力熔断：已生成 ${takeCount} 版（上限 ${maxRerollsPerShot}）且累计花费 $${spentUsd.toFixed(2)}（上限 $${maxCostPerShotUsd.toFixed(2)}）`;
  } else if (trippedByTakes) {
    reason = `单镜算力熔断：该镜头已重抽 ${takeCount} 版（达到单镜上限 ${maxRerollsPerShot} 版），已冻结盲抽以防烧卡`;
  } else if (trippedByCost) {
    reason = `单镜算力熔断：该镜头累计花费 $${spentUsd.toFixed(2)}（达到上限 $${maxCostPerShotUsd.toFixed(2)}）`;
  }

  return {
    tripped,
    reason,
    takeCount,
    maxRerollsPerShot,
    spentUsd,
    maxCostPerShotUsd,
  };
}

/**
 * Summarize actual spend, reroll waste, and projected remaining cost for an episode.
 */
export function summarizeEpisodeBudget(episode = {}, options = {}) {
  const shots = Array.isArray(episode?.shots) ? episode.shots : [];
  const canvasNodes = Array.isArray(episode?.canvasNodes) ? episode.canvasNodes : [];
  const budgetCapUsd = Math.max(
    1,
    Number(options.budgetCapUsd ?? episode?.budgetCapUsd ?? 25)
  );
  const customModels = Array.isArray(options.customModels) ? options.customModels : [];

  let actualSpentUsd = 0;
  let rerollCostUsd = 0;
  let estimatedRemainingUsd = 0;
  const byModelMap = new Map();
  const shotBreakdown = [];

  const addModelCost = (model, usd) => {
    if (!usd || usd <= 0) return;
    const key = String(model || '未指定模型').trim() || '未指定模型';
    byModelMap.set(key, Number(((byModelMap.get(key) || 0) + usd).toFixed(4)));
  };

  // Track canvas node takeHistory costs (including reroll takes)
  const nodeCostByShotId = new Map();
  for (const node of canvasNodes) {
    const takes = Array.isArray(node?.data?.takeHistory) ? node.data.takeHistory : [];
    let nodeTotal = 0;
    let nodeReroll = 0;
    const activeIdx = Math.min(Math.max(0, Number(node?.data?.activeTakeIndex ?? takes.length - 1)), Math.max(0, takes.length - 1));
    for (let i = 0; i < takes.length; i += 1) {
      const c = Math.max(0, Number(takes[i]?.costUsd || 0));
      nodeTotal += c;
      if (i !== activeIdx) nodeReroll += c;
      addModelCost(takes[i]?.model || node?.data?.model, c);
    }
    actualSpentUsd += nodeTotal;
    rerollCostUsd += nodeReroll;
    if (node?.refId && nodeTotal > 0) {
      nodeCostByShotId.set(node.refId, (nodeCostByShotId.get(node.refId) || 0) + nodeTotal);
    }
  }

  for (const shot of shots) {
    const shotDirectCost = Math.max(0, Number(shot?.costUsd || 0));
    const nodeCost = nodeCostByShotId.get(shot.id) || 0;
    if (shotDirectCost > nodeCost) {
      const diff = shotDirectCost - nodeCost;
      actualSpentUsd += diff;
      addModelCost(shot.model, diff);
    }
    const spent = Math.max(shotDirectCost, nodeCost);
    const hasRealVideo = shot.mediaType === 'video' && isRealMediaUrl(shot.previewUrl);
    const hasRealImage = isRealMediaUrl(shot.previewUrl);

    let remaining = 0;
    if (!hasRealVideo) {
      if (!hasRealImage) {
        remaining += estimateShotCost(shot, { stage: 'image', customModels });
      }
      remaining += estimateShotCost(shot, { stage: 'video', customModels });
      if (shot.lipSync) {
        remaining += estimateShotCost(shot, { stage: 'lipsync', customModels });
      }
    }
    estimatedRemainingUsd += remaining;

    const breaker = checkShotCircuitBreaker(shot, episode, options);
    shotBreakdown.push({
      shotId: shot.id,
      code: shot.code || shot.id,
      title: shot.title || '',
      model: shot.model || '',
      durationSec: Number(shot.durationSec || 5),
      spentUsd: Number(spent.toFixed(4)),
      estimatedRemainingUsd: Number(remaining.toFixed(4)),
      takeCount: breaker.takeCount,
      breakerTripped: breaker.tripped,
      breakerReason: breaker.reason,
      dirty: Boolean(shot.dirtyReason),
      locked: shot.ownership === 'locked',
    });
  }

  actualSpentUsd = Number(actualSpentUsd.toFixed(4));
  rerollCostUsd = Number(rerollCostUsd.toFixed(4));
  estimatedRemainingUsd = Number(estimatedRemainingUsd.toFixed(4));
  const projectedTotalUsd = Number((actualSpentUsd + estimatedRemainingUsd).toFixed(4));
  const utilizationPct = Number(Math.min(999, (projectedTotalUsd / budgetCapUsd) * 100).toFixed(1));

  const byModel = [...byModelMap.entries()]
    .map(([model, spentUsd]) => ({ model, spentUsd }))
    .sort((a, b) => b.spentUsd - a.spentUsd);

  return {
    budgetCapUsd,
    actualSpentUsd,
    rerollCostUsd,
    estimatedRemainingUsd,
    projectedTotalUsd,
    utilizationPct,
    overBudget: projectedTotalUsd > budgetCapUsd,
    shotCount: shots.length,
    dirtyShotCount: shotBreakdown.filter((s) => s.dirty).length,
    trippedShotCount: shotBreakdown.filter((s) => s.breakerTripped).length,
    byModel,
    shotBreakdown,
  };
}

/**
 * Propagate an asset change (e.g. character turnaround or outfit update) to dependent shots
 * across one or more episodes. Marks `dirtyReason` & `dirtyAt` non-destructively (never mutates
 * preview media or unlocks `locked` shots, though it still flags them for director awareness).
 */
export function markDependentShotsDirty(episodes = [], asset = {}, reason = '') {
  const assetId = String(asset?.id || '').trim();
  const assetName = String(asset?.name || '').trim();
  if (!assetId && !assetName) return { affectedShotIds: [], affectedEpisodeIds: [] };

  const baseName = assetName.replace(/\s*[（(\[【].*?[）)\]】]\s*/g, '').trim();
  const mentionTargets = [assetName, baseName].filter(Boolean).map((n) => `@${n.toLowerCase()}`);
  const finalReason =
    String(reason || '').trim() || `关联资产「${assetName || assetId}」已更新，建议复核或重绘`;
  const now = new Date().toISOString();

  const affectedShotIds = [];
  const affectedEpisodeIds = [];

  for (const ep of Array.isArray(episodes) ? episodes : []) {
    if (!ep || !Array.isArray(ep.shots)) continue;
    let epTouched = false;
    for (const shot of ep.shots) {
      if (!shot) continue;
      const inCast = assetId && Array.isArray(shot.castIds) && shot.castIds.includes(assetId);
      const haystack = `${shot.visualPrompt || ''} ${shot.videoPrompt || ''} ${shot.title || ''}`.toLowerCase();
      const inPrompt = mentionTargets.some((tok) => haystack.includes(tok));
      if (inCast || inPrompt) {
        shot.dirtyReason = finalReason;
        shot.dirtyAt = now;
        affectedShotIds.push(shot.id);
        epTouched = true;
      }
    }
    if (epTouched && ep.id) affectedEpisodeIds.push(ep.id);
  }

  return {
    affectedShotIds,
    affectedEpisodeIds,
    reason: finalReason,
  };
}
