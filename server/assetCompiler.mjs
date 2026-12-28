/**
 * OpenStudio — Pluggable-Skill 5-Stage Core Asset Compiler (`server/assetCompiler.mjs`)
 *
 * Stages:
 *   1. Snapshot & Slice — freeze target episodes, split long episodes along scene boundaries
 *   2. Parallel Map Extraction (`asset_map` skill hook) — semantic per-episode entity, outfit, state & time-skip extraction
 *   3. Deterministic Merge & Timeline (`asset_merge` skill hook) — zero-LLM conservative merge ("split over wrong-merge"),
 *      outfit span expansion with state-word guard, time-skip state barrier, two-track role tiering
 *   4. Selective Enrich (`asset_enrich` skill hook) — 5-element visualAnchor + buzzword-free genPrompt + voiceProfile
 *   5. Quality Gate & Suspect Candidate Scan (`asset_gate` skill hook) — hard gate checks + union-find duplicate scan,
 *      alias collision scan, placeholder term scan -> Preview Diff -> Confirm -> Apply (with strict `locked` protection)
 *
 * Zero third-party dependencies. Pure Node 22 ESM.
 */

import path from 'node:path';
import { composeSpecialistPrompt } from './openSkillsEngine.mjs';
import {
  ensureEpisodeScenes,
  normalizeEntityKey,
  normalizeScriptText,
  sha256Short,
} from './sceneModel.mjs';
import {
  mapWithConcurrency,
  resolveBrainMode,
  runStructuredJsonExtraction,
} from './extractionBrain.mjs';

const DEFAULT_OUTFIT_STATE_WORDS =
  '崭新|全新|陈旧|破损|破烂|破洞|残破|撕裂|染血|血迹|沾血|脏污|泥污|污渍|湿透|淋湿|雨湿|烧焦|烧毁|褪色|起皱|战损|沾灰';

const DEFAULT_PLACEHOLDER_WORDS =
  '镜头|画面|蒙太奇|转场|闪回|旁白|字幕|特效|一组|若干|某个|某处|未知|待定|占位|其他|等等|无名|群众';

const FALLBACK_OUTFIT_NAME_RE = /^(?:造型|服装|状态|衣服|穿搭)\s*\d+$/;
const BUZZWORD_CLEAN_RE = /\b(?:8k|4k|masterpiece|ultra\s*detailed|best\s*quality|trending\s*on\s*artstation|photorealistic|hyperrealistic)\b[，,\s]*/gi;

const COMMON_FALLBACK_PROPS = [
  '手机', '旧手机', '怀表', '耳机', '黑伞', '雨伞', '铁门', '钥匙', '车钥匙', '匕首', '手枪',
  '照片', '信封', '档案', '文件', '合同', '酒杯', '戒指', '玉佩', '药瓶', '手提箱', '密码箱',
  '录音笔', '相机', '项链', '玫瑰', '护照', '账本', '面具', '手铐', '手表', '打火机', '地图',
  '古籍', '令牌', '长剑', '折刀', '咖啡杯', '请柬', '芯片', '星图', '罗盘', '血契', 'U盘',
];

const TIME_SKIP_RE = /(?:(?:一|两|三|四|五|六|七|八|九|十|\d+)\s*(?:年后|个月后|周后|天后|小时后)|次日|第二天|翌日|数日后|多年后|回忆|闪回|十年前|五年前|一夜过后)/;

function safeRegex(patternStr, fallbackStr) {
  try {
    return new RegExp(patternStr || fallbackStr);
  } catch {
    return new RegExp(fallbackStr);
  }
}

export function cleanGenPromptBuzzwords(text) {
  return String(text || '')
    .replace(BUZZWORD_CLEAN_RE, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[,，、\s]+|[,，、\s]+$/g, '')
    .trim();
}

function compareCoords(a, b) {
  if (a.episodeIndex !== b.episodeIndex) return a.episodeIndex - b.episodeIndex;
  return a.sceneIndex - b.sceneIndex;
}

function compactOutfitName(rawDesc, fallbackIndex = 1) {
  const s = String(rawDesc || '').trim();
  if (!s) return `默认着装`;
  const firstClause = s.split(/[，,。；;、\n]/)[0].trim();
  if (firstClause.length <= 12 && !FALLBACK_OUTFIT_NAME_RE.test(firstClause)) {
    return firstClause;
  }
  // Extract core noun after last "的"
  const deIdx = firstClause.lastIndexOf('的');
  if (deIdx >= 0 && firstClause.length - deIdx - 1 >= 2 && firstClause.length - deIdx - 1 <= 12) {
    return firstClause.slice(deIdx + 1).trim();
  }
  const clipped = firstClause.slice(0, 12).trim();
  return clipped && !FALLBACK_OUTFIT_NAME_RE.test(clipped) ? clipped : `常服样式${fallbackIndex}`;
}

/**
 * Determine if two outfit descriptions represent the same garment (phrasing drift)
 * while guarding against merging distinct condition states (e.g. "黑风衣" vs "破损染血黑风衣").
 */
export function areOutfitsMergeable(descA, descB, stateWordRe) {
  const a = normalizeEntityKey(descA);
  const b = normalizeEntityKey(descB);
  if (!a || !b) return false;
  if (a === b) return true;

  const shorter = a.length <= b.length ? a : b;
  const longer = a.length <= b.length ? b : a;
  if (shorter.length < 2 || !longer.includes(shorter)) return false;

  const diff = longer.replace(shorter, '');
  if (stateWordRe && stateWordRe.test(diff)) {
    // State guard tripped: e.g. "染血" / "湿透" / "破损" -> distinct variant!
    return false;
  }
  // Also guard if one has a state word and the other doesn't
  const aHasState = stateWordRe ? stateWordRe.test(a) : false;
  const bHasState = stateWordRe ? stateWordRe.test(b) : false;
  if (aHasState !== bHasState) return false;

  return true;
}

/**
 * Build deterministic character/scene/prop extraction for explicit offline mode.
 */
function extractEpisodeOffline(ep, epIndex) {
  const scenes = Array.isArray(ep.scenes) ? ep.scenes : [];
  const entityMap = new Map();
  const sceneRows = [];
  const timeSkips = [];

  const ensureEnt = (kind, name, patch = {}) => {
    const key = `${kind}:${normalizeEntityKey(name)}`;
    if (!normalizeEntityKey(name)) return null;
    if (!entityMap.has(key)) {
      entityMap.set(key, {
        kind,
        canonicalName: String(name).trim(),
        aliases: [],
        appearanceNote: patch.appearanceNote || '',
        personalityNote: patch.personalityNote || '',
        baselineOutfit: patch.baselineOutfit || '',
        spaceType: patch.spaceType || '',
        atmosphere: patch.atmosphere || '',
        summary: patch.summary || '',
      });
    }
    return entityMap.get(key);
  };

  for (const sc of scenes) {
    const fullText = `${sc.heading || ''}\n${sc.body || ''}`;
    if (TIME_SKIP_RE.test(fullText)) {
      timeSkips.push({
        episodeIndex: epIndex,
        sceneIndex: sc.sceneNumber || 1,
        sceneCode: sc.sceneCode,
        marker: (fullText.match(TIME_SKIP_RE) || ['时间跳跃'])[0],
      });
    }

    const presentNames = [];
    const stateChanges = [];
    const outfitChanges = [];

    if (sc.location && sc.location !== '未命名场景') {
      ensureEnt('scene', sc.location, {
        spaceType: sc.intExt === '外' ? 'exterior' : sc.intExt === '内外' ? 'int_ext' : 'interior',
        atmosphere: `${sc.intExt || '内'}景 ${sc.timeOfDay || '日'} ${sc.vfx || ''}`.trim(),
        summary: sc.summary || '',
      });
      presentNames.push(sc.location);
    }

    for (const cName of sc.cast || []) {
      ensureEnt('character', cName, { summary: sc.summary || '' });
      presentNames.push(cName);
      // Detect simple visible weather/damage states in scene body near character
      if (/(?:湿透|淋湿|雨湿|湿发)/.test(fullText) && fullText.includes(cName)) {
        const triggerLine = (sc.body || '').split('\n').find((l) => /(?:湿透|淋湿|雨湿|湿发|暴雨)/.test(l)) || '';
        stateChanges.push({
          entityName: cName,
          operation: 'set',
          scope: 'persistent',
          durability: 'short_term',
          category: 'weather_wet',
          stateLabel: '雨湿状态',
          appearance: '发丝与外衣肩头被雨水打湿贴肤，衣料呈深色湿润反光',
          triggerQuote: triggerLine.trim().slice(0, 60),
        });
      }
      if (/(?:染血|血迹|受伤|渗血|流血)/.test(fullText) && fullText.includes(cName)) {
        const triggerLine = (sc.body || '').split('\n').find((l) => /(?:染血|血迹|受伤|渗血|流血)/.test(l)) || '';
        stateChanges.push({
          entityName: cName,
          operation: 'set',
          scope: 'persistent',
          durability: 'short_term',
          category: 'injury',
          stateLabel: '轻伤血痕',
          appearance: '衣领与袖口留有暗红血痕，神态略显疲惫紧绷',
          triggerQuote: triggerLine.trim().slice(0, 60),
        });
      }
    }

    const propSet = new Set(sc.props || []);
    for (const kw of COMMON_FALLBACK_PROPS) {
      if (fullText.includes(kw)) propSet.add(kw);
    }
    for (const pName of propSet) {
      ensureEnt('prop', pName, { summary: `在 ${sc.sceneCode} ${sc.location || ''} 出现` });
      presentNames.push(pName);
    }

    sceneRows.push({
      episodeId: ep.id,
      episodeCode: ep.code,
      episodeIndex: epIndex,
      sceneId: sc.id,
      sceneIndex: sc.sceneNumber || 1,
      sceneCode: sc.sceneCode,
      location: sc.location || '',
      timeOfDay: sc.timeOfDay || '',
      presentNames: [...new Set(presentNames)],
      outfitChanges,
      stateChanges,
    });
  }

  return {
    episodeId: ep.id,
    episodeCode: ep.code,
    episodeIndex: epIndex,
    entities: [...entityMap.values()],
    scenes: sceneRows,
    timeSkips,
  };
}

/**
 * Slice an episode's scenes into prompt windows <= maxChars without ever cutting mid-scene.
 */
function buildEpisodeWindows(ep, maxChars = 4500) {
  const scenes = Array.isArray(ep.scenes) ? ep.scenes : [];
  if (scenes.length === 0) {
    const raw = normalizeScriptText(ep.scriptMd || '').trim();
    return raw ? [{ scenes: [], text: raw.slice(0, maxChars) }] : [];
  }

  const windows = [];
  let curScenes = [];
  let curParts = [];
  let curLen = 0;

  for (const sc of scenes) {
    const block = `【场次 ${sc.sceneCode}｜${sc.heading}】\n${sc.body || ''}`.trim();
    if (curLen + block.length > maxChars && curScenes.length > 0) {
      windows.push({ scenes: curScenes, text: curParts.join('\n\n') });
      curScenes = [sc];
      curParts = [block];
      curLen = block.length;
    } else {
      curScenes.push(sc);
      curParts.push(block);
      curLen += block.length + 2;
    }
  }
  if (curScenes.length > 0) {
    windows.push({ scenes: curScenes, text: curParts.join('\n\n') });
  }
  return windows;
}

/**
 * Stage 3 (Zero-LLM Deterministic Merge & State Timeline Engine).
 * Exported directly for unit testing and deterministic replay.
 */
export function deterministicMergeExtractions({
  extractions = [],
  existingAssets = [],
  gateConfig = {},
} = {}) {
  const extraStateWords = String(gateConfig.extra_state_words || '').trim();
  const stateWordPattern = extraStateWords
    ? `${DEFAULT_OUTFIT_STATE_WORDS}|${extraStateWords}`
    : DEFAULT_OUTFIT_STATE_WORDS;
  const stateWordRe = safeRegex(stateWordPattern, DEFAULT_OUTFIT_STATE_WORDS);

  const mainRoleRate = Number(gateConfig.main_role_rate) || 0.3;
  const supportRoleRate = Number(gateConfig.support_role_rate) || 0.08;
  const supportMinScenes = Number(gateConfig.support_min_scenes) || 5;

  const entities = [];
  /** @type {Map<string, any[]>} kind:normSurface -> candidate merged entities */
  const surfaceIndex = new Map();

  const registerSurface = (ent, surface) => {
    const norm = normalizeEntityKey(surface);
    if (!norm) return;
    const key = `${ent.kind}:${norm}`;
    const list = surfaceIndex.get(key) || [];
    if (!list.includes(ent)) {
      list.push(ent);
      surfaceIndex.set(key, list);
    }
  };

  const getSurfaces = (raw) => {
    const out = new Set();
    const canon = String(raw?.canonicalName || raw?.name || '').trim();
    if (canon) out.add(canon);
    for (const a of Array.isArray(raw?.aliases) ? raw.aliases : []) {
      const s = String(a || '').trim();
      if (s) out.add(s);
    }
    return [...out];
  };

  // Seed index from existing assets (for episode_patch & incremental preservation)
  for (const existing of Array.isArray(existingAssets) ? existingAssets : []) {
    if (!existing?.name) continue;
    const kind = ['character', 'scene', 'prop'].includes(existing.kind) ? existing.kind : 'character';
    const ent = {
      id: existing.id,
      existingId: existing.id,
      existingOwnership: existing.ownership || 'agent_draft',
      kind,
      canonicalName: existing.name,
      aliases: new Set(Array.isArray(existing.aliases) ? existing.aliases : []),
      appearanceNote: existing.visualAnchor || '',
      personalityNote: existing.profile?.personalityNote || '',
      gender: existing.profile?.gender || '',
      ageStage: existing.profile?.ageStage || '',
      occupation: existing.profile?.occupation || '',
      identityNote: existing.profile?.identityNote || '',
      spaceType: existing.profile?.spaceType || '',
      atmosphere: existing.profile?.atmosphere || '',
      timeVariants: new Set(Array.isArray(existing.profile?.timeVariants) ? existing.profile.timeVariants : []),
      summary: existing.summary || '',
      voiceProfile: existing.voiceProfile || '',
      genPrompt: existing.genPrompt || '',
      previewUrl: existing.previewUrl || '',
      baselineOutfit: (existing.outfitVariants || []).find((v) => v.isBaseline)?.description || '',
      baselineOutfitAt: null,
      presentCoords: [],
      presentCoordKeys: new Set(),
      appearances: Array.isArray(existing.appearances) ? [...existing.appearances] : [],
      outfitChanges: [],
      featureEvents: Array.isArray(existing.stateTimeline) ? [...existing.stateTimeline] : [],
      existingOutfitVariants: Array.isArray(existing.outfitVariants) ? existing.outfitVariants : [],
      touchedByCompile: false,
    };
    entities.push(ent);
    registerSurface(ent, ent.canonicalName);
    for (const al of ent.aliases) registerSurface(ent, al);
  }

  // Conservative merge rule: exact unique hit -> merge; multiple hits -> unique strict max overlap -> merge; tie -> keep split!
  const mergeOneEntity = (raw) => {
    const rawKind = String(raw?.kind || raw?.assetType || '').toLowerCase();
    const kind =
      rawKind === 'scene' || rawKind === 'location'
        ? 'scene'
        : rawKind === 'prop'
          ? 'prop'
          : 'character';
    const canon = String(raw?.canonicalName || raw?.name || '').trim();
    if (!canon) return null;

    const rawSurfaces = getSurfaces(raw);
    const normSurfaces = rawSurfaces.map(normalizeEntityKey).filter(Boolean);

    // 1. Exact canonical hit
    const canonKey = `${kind}:${normalizeEntityKey(canon)}`;
    const exactCandidates = surfaceIndex.get(canonKey) || [];
    let winner = null;

    if (exactCandidates.length === 1) {
      winner = exactCandidates[0];
    } else {
      // Collect all candidates matching any surface
      const candidateSet = new Set(exactCandidates);
      for (const ns of normSurfaces) {
        for (const c of surfaceIndex.get(`${kind}:${ns}`) || []) {
          candidateSet.add(c);
        }
      }
      if (candidateSet.size === 1) {
        winner = [...candidateSet][0];
      } else if (candidateSet.size > 1) {
        // Pick candidate with strictly unique maximum surface overlap; tie -> split!
        const rawNormSet = new Set(normSurfaces);
        let bestScore = 0;
        let bestCandidates = [];
        for (const cand of candidateSet) {
          const candSet = new Set(
            [cand.canonicalName, ...cand.aliases].map(normalizeEntityKey).filter(Boolean)
          );
          let overlap = 0;
          for (const ns of rawNormSet) {
            if (candSet.has(ns)) overlap += 1;
          }
          if (overlap > bestScore) {
            bestScore = overlap;
            bestCandidates = [cand];
          } else if (overlap === bestScore && overlap > 0) {
            bestCandidates.push(cand);
          }
        }
        if (bestCandidates.length === 1) {
          winner = bestCandidates[0];
        }
      }
    }

    if (!winner) {
      winner = {
        id: `asset_${kind.slice(0, 4)}_${sha256Short(`${kind}:${canon}:${entities.length}`, 8)}`,
        existingId: null,
        existingOwnership: 'agent_draft',
        kind,
        canonicalName: canon,
        aliases: new Set(),
        appearanceNote: '',
        personalityNote: '',
        gender: '',
        ageStage: '',
        occupation: '',
        identityNote: '',
        spaceType: '',
        atmosphere: '',
        timeVariants: new Set(),
        summary: '',
        voiceProfile: '',
        genPrompt: '',
        previewUrl: '',
        baselineOutfit: '',
        baselineOutfitAt: null,
        presentCoords: [],
        presentCoordKeys: new Set(),
        appearances: [],
        outfitChanges: [],
        featureEvents: [],
        existingOutfitVariants: [],
        touchedByCompile: true,
      };
      entities.push(winner);
    } else {
      winner.touchedByCompile = true;
    }

    // Merge metadata conservatively (never overwrite locked existing assets)
    if (winner.existingOwnership !== 'locked') {
      if (canon !== winner.canonicalName) winner.aliases.add(canon);
      for (const al of Array.isArray(raw?.aliases) ? raw.aliases : []) {
        const cleanAl = String(al || '').trim();
        if (cleanAl && cleanAl !== winner.canonicalName) winner.aliases.add(cleanAl);
      }
      if (!winner.appearanceNote && raw.appearanceNote) winner.appearanceNote = String(raw.appearanceNote).trim();
      if (!winner.personalityNote && raw.personalityNote) winner.personalityNote = String(raw.personalityNote).trim();
      if (!winner.gender && raw.gender) winner.gender = String(raw.gender).trim();
      if (!winner.ageStage && raw.ageStage) winner.ageStage = String(raw.ageStage).trim();
      if (!winner.occupation && raw.occupation) winner.occupation = String(raw.occupation).trim();
      if (!winner.identityNote && raw.identityNote) winner.identityNote = String(raw.identityNote).trim();
      if (!winner.spaceType && raw.spaceType) winner.spaceType = String(raw.spaceType).trim();
      if (!winner.atmosphere && raw.atmosphere) winner.atmosphere = String(raw.atmosphere).trim();
      if (!winner.summary && raw.summary) winner.summary = String(raw.summary).trim();
      if (!winner.baselineOutfit && raw.baselineOutfit) winner.baselineOutfit = String(raw.baselineOutfit).trim();
    }

    registerSurface(winner, winner.canonicalName);
    for (const al of winner.aliases) registerSurface(winner, al);
    return winner;
  };

  const allTimeSkips = [];
  let totalScenesCount = 0;

  // Sort extractions chronologically by episodeIndex
  const sortedExtractions = [...extractions].sort((a, b) => (a.episodeIndex || 0) - (b.episodeIndex || 0));

  for (const ext of sortedExtractions) {
    const epByNormName = new Map();
    for (const rawEnt of Array.isArray(ext.entities) ? ext.entities : []) {
      const merged = mergeOneEntity(rawEnt);
      if (!merged) continue;
      for (const s of getSurfaces(rawEnt)) {
        epByNormName.set(normalizeEntityKey(s), merged);
      }
    }

    for (const ts of Array.isArray(ext.timeSkips) ? ext.timeSkips : []) {
      allTimeSkips.push({
        episodeIndex: Number(ts.episodeIndex || ext.episodeIndex || 1),
        sceneIndex: Number(ts.sceneIndex || 1),
        sceneCode: ts.sceneCode || '',
        marker: ts.marker || '时间跳跃',
      });
    }

    for (const sc of Array.isArray(ext.scenes) ? ext.scenes : []) {
      totalScenesCount += 1;
      const coord = {
        episodeIndex: Number(sc.episodeIndex || ext.episodeIndex || 1),
        sceneIndex: Number(sc.sceneIndex || 1),
        episodeId: sc.episodeId || ext.episodeId || '',
        episodeCode: sc.episodeCode || ext.episodeCode || '',
        sceneId: sc.sceneId || '',
        sceneCode: sc.sceneCode || `${ext.episodeIndex || 1}-${sc.sceneIndex || 1}`,
      };
      const coordKey = `${coord.episodeIndex}-${coord.sceneIndex}`;

      const lookupEnt = (name) => {
        const norm = normalizeEntityKey(name);
        if (!norm) return null;
        if (epByNormName.has(norm)) return epByNormName.get(norm);
        for (const k of ['character', 'scene', 'prop']) {
          const hits = surfaceIndex.get(`${k}:${norm}`);
          if (hits && hits.length === 1) return hits[0];
        }
        return null;
      };

      for (const pName of Array.isArray(sc.presentNames) ? sc.presentNames : []) {
        const ent = lookupEnt(pName);
        if (!ent) continue;
        if (!ent.presentCoordKeys.has(coordKey)) {
          ent.presentCoordKeys.add(coordKey);
          ent.presentCoords.push(coord);
        }
        if (ent.kind === 'scene' && sc.timeOfDay) {
          ent.timeVariants.add(String(sc.timeOfDay).trim());
        }
      }

      for (const oc of Array.isArray(sc.outfitChanges) ? sc.outfitChanges : []) {
        const ent = lookupEnt(oc.entityName || oc.characterName || oc.name);
        if (!ent || ent.kind !== 'character') continue;
        const desc = String(oc.outfit || oc.description || '').trim();
        if (!desc) continue;
        ent.outfitChanges.push({
          coord,
          description: desc,
          mode: String(oc.mode || 'until_changed').toLowerCase(),
        });
      }

      for (const st of Array.isArray(sc.stateChanges) ? sc.stateChanges : []) {
        const ent = lookupEnt(st.entityName || st.name);
        if (!ent) continue;
        const label = String(st.stateLabel || st.state || '').trim();
        if (!label) continue;
        // Guard against pure emotion labels leaking into visual states
        if (/^(?:开心|高兴|生气|愤怒|难过|悲伤|惊讶|震惊|紧张|害怕|慌张|冷笑|平静|疑惑)$/.test(label)) {
          continue;
        }
        ent.featureEvents.push({
          id: `st_${sha256Short(`${ent.id}:${coordKey}:${label}`, 8)}`,
          episodeIndex: coord.episodeIndex,
          sceneIndex: coord.sceneIndex,
          sceneCode: coord.sceneCode,
          operation: String(st.operation || 'set').toLowerCase() === 'clear' ? 'clear' : 'set',
          scope: String(st.scope || 'persistent').toLowerCase() === 'scene_only' ? 'scene_only' : 'persistent',
          durability: ['momentary', 'short_term', 'permanent'].includes(st.durability)
            ? st.durability
            : st.scope === 'scene_only'
              ? 'momentary'
              : 'short_term',
          category: st.category || 'costume_damage',
          stateLabel: label,
          appearance: String(st.appearance || label).trim(),
          triggerQuote: String(st.triggerQuote || '').trim(),
        });
      }
    }
  }

  allTimeSkips.sort(compareCoords);

  // Recompute roleTier, outfit spans (with state-word guard), and state timeline (with time-skip barrier)
  const effectiveTotalScenes = Math.max(1, totalScenesCount);

  for (const ent of entities) {
    ent.presentCoords.sort(compareCoords);
    ent.outfitChanges.sort((a, b) => compareCoords(a.coord, b.coord));
    ent.featureEvents.sort(compareCoords);

    const sceneCount = ent.presentCoords.length;
    const rate = sceneCount / effectiveTotalScenes;

    if (ent.kind === 'character') {
      if (rate >= mainRoleRate && (sceneCount >= 2 || effectiveTotalScenes <= 3)) {
        ent.roleTier = 'lead';
      } else if (rate >= supportRoleRate || sceneCount >= supportMinScenes) {
        ent.roleTier = 'supporting';
      } else {
        ent.roleTier = 'minor';
      }
    } else if (ent.kind === 'scene') {
      ent.roleTier = sceneCount >= 2 || rate >= 0.2 ? 'location_primary' : 'location_secondary';
    } else {
      ent.roleTier = 'prop_key';
    }

    // Build outfit variants for characters
    if (ent.kind === 'character') {
      // Promote earliest persistent outfit change to baseline ONLY if it begins at first appearance
      if (!ent.baselineOutfit && ent.outfitChanges.length > 0) {
        const firstChange = ent.outfitChanges[0];
        const firstPresent = ent.presentCoords[0];
        if (
          firstChange.mode !== 'scene_only' &&
          (!firstPresent || compareCoords(firstChange.coord, firstPresent) <= 0)
        ) {
          ent.baselineOutfit = firstChange.description;
        }
      }

      const groups = [];
      const addOutfitScene = (desc, sceneCode, isBaseline = false) => {
        if (!desc) return;
        let hit = groups.find((g) => areOutfitsMergeable(g.description, desc, stateWordRe));
        if (!hit) {
          hit = {
            id: `outfit_${sha256Short(`${ent.id}:${desc}`, 8)}`,
            name: compactOutfitName(desc, groups.length + 1),
            description: desc,
            visualAnchor: '',
            isBaseline,
            sceneCodes: [],
            previewUrl: '',
            ownership: 'agent_draft',
          };
          // Preserve existing previewUrl if matching existing variant
          const prevVar = (ent.existingOutfitVariants || []).find((pv) =>
            areOutfitsMergeable(pv.description || pv.name, desc, stateWordRe)
          );
          if (prevVar) {
            hit.id = prevVar.id || hit.id;
            hit.previewUrl = prevVar.previewUrl || '';
            hit.ownership = prevVar.ownership || hit.ownership;
          }
          groups.push(hit);
        } else if (desc.length > hit.description.length) {
          hit.description = desc;
        }
        if (isBaseline) hit.isBaseline = true;
        if (sceneCode && !hit.sceneCodes.includes(sceneCode)) {
          hit.sceneCodes.push(sceneCode);
        }
      };

      // Always seed baseline outfit so it is never lost when Scene 1 immediately changes state (e.g. wet/damaged)
      let currentPersistentOutfit = ent.baselineOutfit || '';
      if (currentPersistentOutfit) {
        addOutfitScene(currentPersistentOutfit, '', true);
      }

      const outfitByCoord = new Map();
      for (const oc of ent.outfitChanges) {
        const key = `${oc.coord.episodeIndex}-${oc.coord.sceneIndex}`;
        outfitByCoord.set(key, oc);
      }

      // Replay active states across coordinates with TimeSkip Barrier
      const activeStates = new Map(); // stateLabel -> AssetStateEvent
      let prevCoord = null;
      const newAppearances = [];

      for (const coord of ent.presentCoords) {
        // Check if any timeSkip occurred strictly between prevCoord and coord
        if (prevCoord) {
          const crossedSkip = allTimeSkips.some(
            (ts) => compareCoords(ts, prevCoord) > 0 && compareCoords(ts, coord) <= 0
          );
          if (crossedSkip) {
            for (const [label, ev] of activeStates.entries()) {
              if (ev.durability !== 'permanent') {
                activeStates.delete(label);
              }
            }
          }
        }

        // Apply state events at this coordinate
        const eventsHere = ent.featureEvents.filter(
          (ev) => ev.episodeIndex === coord.episodeIndex && ev.sceneIndex === coord.sceneIndex
        );
        const sceneOnlyHere = [];
        for (const ev of eventsHere) {
          if (ev.operation === 'clear') {
            activeStates.delete(ev.stateLabel);
          } else if (ev.scope === 'scene_only' || ev.durability === 'momentary') {
            sceneOnlyHere.push(ev);
          } else {
            activeStates.set(ev.stateLabel, ev);
          }
        }

        // Apply outfit change at this coordinate
        const coordKey = `${coord.episodeIndex}-${coord.sceneIndex}`;
        const oc = outfitByCoord.get(coordKey);
        let activeOutfitDesc = currentPersistentOutfit;
        if (oc) {
          activeOutfitDesc = oc.description;
          if (oc.mode !== 'scene_only') {
            currentPersistentOutfit = oc.description;
          }
        }
        if (activeOutfitDesc) {
          addOutfitScene(activeOutfitDesc, coord.sceneCode, activeOutfitDesc === ent.baselineOutfit);
        }

        const activeOutfitGroup = activeOutfitDesc
          ? groups.find((g) => areOutfitsMergeable(g.description, activeOutfitDesc, stateWordRe))
          : null;

        newAppearances.push({
          episodeId: coord.episodeId,
          episodeCode: coord.episodeCode,
          sceneId: coord.sceneId,
          sceneCode: coord.sceneCode,
          outfitId: activeOutfitGroup?.id || undefined,
          activeStateIds: [...activeStates.values(), ...sceneOnlyHere].map((e) => e.id),
        });

        prevCoord = coord;
      }

      ent.outfitVariants = groups;
      // Merge newly compiled appearances with non-overlapping prior appearances (for episode_patch)
      const compiledEpIds = new Set(sortedExtractions.map((e) => e.episodeId));
      const keptPriorApps = (ent.appearances || []).filter((a) => !compiledEpIds.has(a.episodeId));
      ent.appearances = [...keptPriorApps, ...newAppearances];
    } else {
      const compiledEpIds = new Set(sortedExtractions.map((e) => e.episodeId));
      const keptPriorApps = (ent.appearances || []).filter((a) => !compiledEpIds.has(a.episodeId));
      const newApps = ent.presentCoords.map((c) => ({
        episodeId: c.episodeId,
        episodeCode: c.episodeCode,
        sceneId: c.sceneId,
        sceneCode: c.sceneCode,
      }));
      ent.appearances = [...keptPriorApps, ...newApps];
      ent.outfitVariants = [];
    }
  }

  // Ensure at least top-2 characters are marked lead when totalScenes is small
  const chars = entities
    .filter((e) => e.kind === 'character' && e.touchedByCompile)
    .sort((a, b) => b.presentCoords.length - a.presentCoords.length);
  if (chars.length > 0 && !chars.some((c) => c.roleTier === 'lead')) {
    chars[0].roleTier = 'lead';
    if (chars[1] && chars[1].presentCoords.length >= 1) chars[1].roleTier = 'supporting';
  }

  return {
    entities,
    totalScenesCount: effectiveTotalScenes,
    timeSkips: allTimeSkips,
  };
}

/**
 * Name similarity check for deterministic Union-Find suspect duplicate scan:
 *   - Unidirectional substring (shorter >= 2 chars), OR
 *   - Character-set Jaccard/min-overlap >= 0.5 with intersection >= 2 chars.
 */
export function areNamesSuspiciouslySimilar(left, right) {
  const a = normalizeEntityKey(left);
  const b = normalizeEntityKey(right);
  if (!a || !b || a === b) return false;
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length <= b.length ? b : a;
  if (shorter.length >= 2 && longer.includes(shorter)) return true;

  const setA = new Set([...a]);
  const setB = new Set([...b]);
  let inter = 0;
  for (const ch of setA) {
    if (setB.has(ch)) inter += 1;
  }
  return inter >= 2 && inter / Math.min(setA.size, setB.size) >= 0.5;
}

/**
 * Stage 5A: Deterministic Suspect Candidate Scan (Union-Find duplicates, alias collisions, placeholder terms).
 */
export function scanSuspectAssetCandidates(entities, gateConfig = {}) {
  const extraPlaceholders = String(gateConfig.extra_placeholder_words || '').trim();
  const placeholderPattern = extraPlaceholders
    ? `${DEFAULT_PLACEHOLDER_WORDS}|${extraPlaceholders}`
    : DEFAULT_PLACEHOLDER_WORDS;
  const placeholderRe = safeRegex(placeholderPattern, DEFAULT_PLACEHOLDER_WORDS);

  const proposals = [];
  const list = Array.isArray(entities) ? entities : [];
  const n = list.length;

  // 1. Union-Find same-kind similar names -> merge_duplicate
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (x) => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const union = (a, b) => {
    parent[find(a)] = find(b);
  };

  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      if (
        list[i].kind === list[j].kind &&
        areNamesSuspiciouslySimilar(list[i].canonicalName || list[i].name, list[j].canonicalName || list[j].name)
      ) {
        union(i, j);
      }
    }
  }

  const groups = new Map();
  for (let i = 0; i < n; i += 1) {
    const root = find(i);
    const arr = groups.get(root) || [];
    arr.push(list[i]);
    groups.set(root, arr);
  }

  for (const group of groups.values()) {
    if (group.length < 2) continue;
    // Prefer locked or highest-appearance entity as suggested target
    const sorted = [...group].sort((a, b) => {
      const lockDiff = (b.existingOwnership === 'locked' ? 1 : 0) - (a.existingOwnership === 'locked' ? 1 : 0);
      if (lockDiff !== 0) return lockDiff;
      return (b.appearances?.length || 0) - (a.appearances?.length || 0);
    });
    const target = sorted[0];
    proposals.push({
      id: `prop_dup_${sha256Short(sorted.map((x) => x.id).join('|'), 8)}`,
      kind: 'merge_duplicate',
      assetKind: target.kind,
      candidateIds: sorted.map((x) => x.id),
      candidateNames: sorted.map((x) => x.canonicalName || x.name),
      suggestedTargetId: target.id,
      suggestedTargetName: target.canonicalName || target.name,
      reason: `同类型实体名称高度相似（${sorted.map((x) => x.canonicalName || x.name).join(' / ')}），疑似同一对象多条建卡`,
      confidence: 0.78,
    });
  }

  // 2. Cross-entity alias collisions
  const aliasOwners = new Map();
  for (const ent of list) {
    const aliases = ent.aliases instanceof Set ? [...ent.aliases] : Array.isArray(ent.aliases) ? ent.aliases : [];
    for (const al of aliases) {
      const norm = normalizeEntityKey(al);
      if (!norm) continue;
      const key = `${ent.kind}|${norm}`;
      const arr = aliasOwners.get(key) || [];
      if (!arr.includes(ent)) arr.push(ent);
      aliasOwners.set(key, arr);
    }
  }
  for (const [key, owners] of aliasOwners.entries()) {
    if (owners.length < 2) continue;
    const aliasText = key.slice(key.indexOf('|') + 1);
    proposals.push({
      id: `prop_alias_${sha256Short(key, 8)}`,
      kind: 'alias_collision',
      assetKind: owners[0].kind,
      candidateIds: owners.map((x) => x.id),
      candidateNames: owners.map((x) => x.canonicalName || x.name),
      suggestedTargetId: owners[0].id,
      suggestedTargetName: owners[0].canonicalName || owners[0].name,
      reason: `别名「${aliasText}」同时挂在多个实体上，可能导致分镜 @引用 串人`,
      confidence: 0.9,
    });
  }

  // 3. Placeholder / production jargon terms
  for (const ent of list) {
    const name = ent.canonicalName || ent.name || '';
    if (placeholderRe.test(name)) {
      proposals.push({
        id: `prop_drop_${sha256Short(ent.id, 8)}`,
        kind: 'drop_placeholder',
        assetKind: ent.kind,
        candidateIds: [ent.id],
        candidateNames: [name],
        reason: `名称「${name}」疑似拍摄术语或占位词，建议剔除避免污染资产库`,
        confidence: 0.85,
      });
    }
  }

  return proposals.slice(0, 30);
}

/**
 * Stage 5B: Deterministic Hard Quality Gates for compiled assets.
 */
export function checkAssetCompileGates({ entities = [], failedEpisodes = [] } = {}) {
  const violations = [];

  if (failedEpisodes.length > 0) {
    violations.push({
      code: 'E_EPISODE_FAILED',
      severity: 'hard',
      message: `存在 ${failedEpisodes.length} 集提取失败（${failedEpisodes.map((f) => f.episodeCode).join('、')}），建议单独重试救回`,
    });
  }

  const seenCanonical = new Map();
  for (const ent of entities) {
    if (!ent.touchedByCompile && ent.existingId) continue;
    const name = ent.canonicalName || ent.name || '';
    const canonKey = `${ent.kind}|${normalizeEntityKey(name)}`;
    const prev = seenCanonical.get(canonKey);
    if (prev) {
      violations.push({
        code: 'E_CANONICAL_DUPLICATE',
        severity: 'hard',
        assetId: ent.id,
        message: `同类型规范名冲突：「${name}」存在多条记录`,
      });
    } else {
      seenCanonical.set(canonKey, ent.id);
    }

    if (ent.kind === 'character') {
      for (const v of ent.outfitVariants || []) {
        if (FALLBACK_OUTFIT_NAME_RE.test(String(v.name || ''))) {
          violations.push({
            code: 'E_OUTFIT_FALLBACK_NAME',
            severity: 'hard',
            assetId: ent.id,
            message: `[${name}] 存在未具象化的造型兜底名：${v.name}`,
          });
        }
      }
      if (ent.roleTier === 'lead' || ent.roleTier === 'supporting') {
        if (!String(ent.appearanceNote || ent.visualAnchor || '').trim()) {
          violations.push({
            code: 'E_MISSING_VISUAL_ANCHOR',
            severity: 'hard',
            assetId: ent.id,
            message: `[${name}] 核心角色缺少视觉锚点 (visualAnchor)`,
          });
        }
        if (!String(ent.genPrompt || '').trim()) {
          violations.push({
            code: 'E_MISSING_GEN_PROMPT',
            severity: 'hard',
            assetId: ent.id,
            message: `[${name}] 核心角色缺少生图底稿 (genPrompt)`,
          });
        }
      }
    }
  }

  return violations;
}

function toAssetCardPayload(ent, visualBible) {
  const aliases = ent.aliases instanceof Set ? [...ent.aliases] : Array.isArray(ent.aliases) ? ent.aliases : [];
  const roleLabelMap = {
    lead: '核心主角',
    supporting: '主要配角',
    minor: '次要角色',
    location_primary: '主场景（高频复用）',
    location_secondary: '剧情场景',
    prop_key: '关键剧情道具',
  };
  const fallbackAnchor =
    ent.kind === 'character'
      ? `${ent.canonicalName}，${ent.ageStage || '成年'}${ent.gender || ''}，${ent.baselineOutfit || '固定标志造型'}，面部五官与发型跨镜一致，${visualBible || '电影级自然光影'}`
      : ent.kind === 'scene'
        ? `${ent.canonicalName}，${ent.atmosphere || '稳定空间格局与一致环境光影色温'}，${visualBible || '35mm 电影构图'}`
        : `${ent.canonicalName}，清晰材质纹理与细节旧化痕迹，特写外形保持一致`;

  const visualAnchor = cleanGenPromptBuzzwords(ent.appearanceNote || fallbackAnchor);
  const genPrompt = cleanGenPromptBuzzwords(ent.genPrompt || visualAnchor);
  const outfitVariants = (ent.outfitVariants || []).map((v) => ({
    ...v,
    visualAnchor: cleanGenPromptBuzzwords(v.visualAnchor || `${visualAnchor}；本造型着装：${v.description}`),
  }));

  return {
    id: ent.id,
    kind: ent.kind,
    name: ent.canonicalName,
    aliases,
    role: roleLabelMap[ent.roleTier] || (ent.kind === 'character' ? '出场角色' : ent.kind === 'scene' ? '剧情场景' : '关键道具'),
    roleTier: ent.roleTier,
    summary: ent.summary || `出场 ${ent.appearances?.length || 0} 场`,
    visualAnchor,
    genPrompt,
    turnaroundSpec:
      ent.kind === 'character'
        ? '正/侧/背三视图锁脸参考，保持五官与发型跨镜头一致'
        : ent.kind === 'scene'
          ? '广角定场图 + 核心机位空间参考'
          : '高细节微距参考图',
    outfits: outfitVariants.map((v) => v.name),
    outfitVariants,
    stateTimeline: ent.featureEvents || [],
    appearances: ent.appearances || [],
    profile: {
      gender: ent.gender || '',
      ageStage: ent.ageStage || '',
      occupation: ent.occupation || '',
      identityNote: ent.identityNote || '',
      personalityNote: ent.personalityNote || '',
      spaceType: ent.spaceType || '',
      timeVariants: ent.timeVariants instanceof Set ? [...ent.timeVariants] : [],
      atmosphere: ent.atmosphere || '',
    },
    voiceProfile:
      ent.voiceProfile ||
      (ent.kind === 'character' ? '中文自然影视对白音色，情绪克制清晰' : ''),
    previewUrl: ent.previewUrl || '',
    ownership: ent.existingOwnership === 'locked' ? 'locked' : 'agent_draft',
  };
}

/**
 * Full 5-Stage Asset Compiler Preview (never mutates `state.assets` directly!).
 */
export async function compileAssetsPreview({
  state,
  scope = 'episode',
  episodeId = '',
  brain = 'auto',
  agentConfig = null,
  cliAgentId = '',
  brainRunner = null,
  concurrency = 3,
  onProgress = null,
} = {}) {
  if (!state || typeof state !== 'object') {
    return { ok: false, error: '缺少有效项目状态 state' };
  }

  const allEpisodes = Array.isArray(state.episodes) ? state.episodes : [];
  const activeEp =
    allEpisodes.find((e) => e.id === (episodeId || state.project?.activeEpisodeId)) || allEpisodes[0];

  const targetEpisodes =
    scope === 'all'
      ? allEpisodes.filter((e) => e && String(e.scriptMd || '').trim())
      : activeEp && String(activeEp.scriptMd || '').trim()
        ? [activeEp]
        : [];

  if (targetEpisodes.length === 0) {
    return { ok: false, error: '当前没有可供编译资产的剧本内容，请先编写或导入剧本' };
  }

  // Ensure every target episode has up-to-date first-class SceneEntity[]
  for (const ep of targetEpisodes) {
    ensureEpisodeScenes(ep, state.assets || []);
  }

  const wsDir = state?.project?.workspaceDir || '';
  const workspacesBase = wsDir ? path.dirname(wsDir) : '';
  const visualBible = String(state?.bible?.visualBible || state?.project?.styleBible || '').trim();

  const mapSkill = composeSpecialistPrompt({
    roleId: 'asset_extractor',
    stageId: 'asset_map',
    project: state.project,
    bible: state.bible,
    memoryMd: state.memoryMd || '',
    stateSkills: state.skills || [],
    workspaceDir: wsDir,
    workspacesBase,
    targetModel: state?.providers?.defaultImageModel || 'seedream',
    extraContract:
      '严格只输出一个 JSON 对象，不要输出其他任何说明：{"entities":[{"kind":"character|scene|prop","canonicalName":"规范名","aliases":["别名"],"appearanceNote":"简短外貌/材质线索","personalityNote":"性格线索","gender":"","ageStage":"","occupation":"","baselineOutfit":"默认常服(<=18字)","spaceType":"interior|exterior|int_ext","atmosphere":"光影氛围","summary":"叙事定位"}],"scenes":[{"sceneCode":"1-1","presentNames":["出场角色/场景/道具名"],"outfitChanges":[{"entityName":"角色名","outfit":"具体服装描述","mode":"until_changed|scene_only"}],"stateChanges":[{"entityName":"角色名","operation":"set|clear","scope":"persistent|scene_only","durability":"short_term|permanent|momentary","category":"costume_damage|injury|hair_makeup|weather_wet|prop_state","stateLabel":"状态短名","appearance":"状态后可见视觉外观(禁写动词原文)","triggerQuote":"场内触发该状态的剧本原句"}]}],"timeSkips":[{"sceneCode":"1-2","marker":"三年后/次日"}]}',
  });

  const mergeSkill = composeSpecialistPrompt({
    roleId: 'asset_extractor',
    stageId: 'asset_merge',
    project: state.project,
    bible: state.bible,
    memoryMd: state.memoryMd || '',
    stateSkills: state.skills || [],
    workspaceDir: wsDir,
    workspacesBase,
  });

  const enrichSkill = composeSpecialistPrompt({
    roleId: 'asset_extractor',
    stageId: 'asset_enrich',
    project: state.project,
    bible: state.bible,
    memoryMd: state.memoryMd || '',
    stateSkills: state.skills || [],
    workspaceDir: wsDir,
    workspacesBase,
    targetModel: state?.providers?.defaultImageModel || 'seedream',
    extraContract:
      '严格输出 JSON：{"enriched":[{"id":"实体id","visualAnchor":"五要素视觉锚点(年龄骨相+发型发色+核心服装面料+标志配饰+典型光影质感)","genPrompt":"可直接用于生图的去废词精炼提示词","voiceProfile":"音域+语速+情绪底色(仅角色)"}]}',
  });

  const gateSkill = composeSpecialistPrompt({
    roleId: 'asset_extractor',
    stageId: 'asset_gate',
    project: state.project,
    bible: state.bible,
    memoryMd: state.memoryMd || '',
    stateSkills: state.skills || [],
    workspaceDir: wsDir,
    workspacesBase,
  });

  const mergedGateConfig = {
    ...(mapSkill.gateConfig || {}),
    ...(mergeSkill.gateConfig || {}),
    ...(enrichSkill.gateConfig || {}),
    ...(gateSkill.gateConfig || {}),
  };

  const appliedSkillsMap = new Map();
  for (const s of [
    ...(mapSkill.appliedSkills || []),
    ...(mergeSkill.appliedSkills || []),
    ...(enrichSkill.appliedSkills || []),
    ...(gateSkill.appliedSkills || []),
  ]) {
    appliedSkillsMap.set(s.name, s);
  }

  const resolvedBrain = resolveBrainMode({ requested: brain, agentConfig, cliAgentId, brainRunner });
  if (!resolvedBrain.available) {
    return { ok: false, error: resolvedBrain.error };
  }

  const emitProgress = (stage, total, done, detail = '') => {
    if (typeof onProgress === 'function') {
      try {
        onProgress({ stage, total, done, detail });
      } catch {
        // non-fatal progress callback
      }
    }
  };

  // Stage 2: Parallel Map Extraction per episode (with scene-boundary windowing for long scripts)
  emitProgress('MAPPING', targetEpisodes.length, 0, `开始提取 ${targetEpisodes.length} 集语义资产`);
  const extractions = [];
  const failedEpisodes = [];
  let completedMap = 0;

  await mapWithConcurrency(targetEpisodes, concurrency, async (ep) => {
    const epIndex = Math.max(1, allEpisodes.findIndex((x) => x.id === ep.id) + 1);
    if (resolvedBrain.mode === 'offline') {
      extractions.push(extractEpisodeOffline(ep, epIndex));
      completedMap += 1;
      emitProgress('MAPPING', targetEpisodes.length, completedMap, `${ep.code} 离线规则抽取完成`);
      return;
    }

    const windows = buildEpisodeWindows(ep, 4500);
    const epEntities = [];
    const epScenes = [];
    const epTimeSkips = [];
    let windowError = '';

    for (let wIdx = 0; wIdx < windows.length; wIdx += 1) {
      const win = windows[wIdx];
      const sceneListHint = win.scenes.map((s) => `${s.sceneCode} (${s.location})`).join('、');
      const userPrompt = `【剧集】${ep.code} ${ep.title || ''}（第 ${wIdx + 1}/${windows.length} 段）\n【场次列表】${sceneListHint || '自动识别'}\n\n${win.text}`;

      const res = await runStructuredJsonExtraction({
        brain,
        agentConfig,
        cliAgentId,
        brainRunner,
        systemPrompt: mapSkill.systemPrompt,
        userPrompt,
        maxTokens: 3200,
        stageTag: `asset_map:${ep.code}:${wIdx + 1}`,
        validator: (obj) => (!Array.isArray(obj.entities) ? 'JSON 缺少 entities 数组' : ''),
      });

      if (!res.ok) {
        windowError = res.error || '资产 Map 提取失败';
        break;
      }

      const payload = res.data;
      if (Array.isArray(payload.entities)) epEntities.push(...payload.entities);
      if (Array.isArray(payload.scenes)) {
        for (const sc of payload.scenes) {
          const matchedScene =
            win.scenes.find((s) => s.sceneCode === sc.sceneCode) ||
            win.scenes.find((s) => sc.location && s.location.includes(sc.location)) ||
            win.scenes[0];
          epScenes.push({
            episodeId: ep.id,
            episodeCode: ep.code,
            episodeIndex: epIndex,
            sceneId: matchedScene?.id || '',
            sceneIndex: matchedScene?.sceneNumber || Number(sc.sceneNumber || epScenes.length + 1),
            sceneCode: matchedScene?.sceneCode || sc.sceneCode || `${epIndex}-${epScenes.length + 1}`,
            location: matchedScene?.location || sc.location || '',
            timeOfDay: matchedScene?.timeOfDay || sc.timeOfDay || '',
            presentNames: Array.isArray(sc.presentNames) ? sc.presentNames : [],
            outfitChanges: Array.isArray(sc.outfitChanges) ? sc.outfitChanges : [],
            stateChanges: Array.isArray(sc.stateChanges) ? sc.stateChanges : [],
          });
        }
      }
      if (Array.isArray(payload.timeSkips)) {
        for (const ts of payload.timeSkips) {
          const matchedScene = win.scenes.find((s) => s.sceneCode === ts.sceneCode) || win.scenes[0];
          epTimeSkips.push({
            episodeIndex: epIndex,
            sceneIndex: matchedScene?.sceneNumber || 1,
            sceneCode: matchedScene?.sceneCode || ts.sceneCode || '',
            marker: ts.marker || '时间跳跃',
          });
        }
      }
    }

    if (windowError) {
      failedEpisodes.push({ episodeId: ep.id, episodeCode: ep.code, error: windowError });
    } else {
      extractions.push({
        episodeId: ep.id,
        episodeCode: ep.code,
        episodeIndex: epIndex,
        entities: epEntities,
        scenes: epScenes,
        timeSkips: epTimeSkips,
      });
    }

    completedMap += 1;
    emitProgress('MAPPING', targetEpisodes.length, completedMap, `${ep.code} Map 完成`);
  });

  if (extractions.length === 0) {
    return {
      ok: false,
      error: `全部 ${failedEpisodes.length} 集提取失败：${failedEpisodes[0]?.error || '未知错误'}`,
      failedEpisodes,
      brainMode: resolvedBrain.mode,
    };
  }

  // Stage 3: Deterministic Merge & State Timeline
  emitProgress('MERGING', 1, 0, '执行确定性跨集归并、造型展开与时间线回放');
  const existingForMerge = scope === 'all' ? state.assets || [] : state.assets || [];
  const merged = deterministicMergeExtractions({
    extractions,
    existingAssets: existingForMerge,
    gateConfig: mergedGateConfig,
  });
  emitProgress('MERGING', 1, 1, `归并完成：共 ${merged.entities.length} 个实体`);

  // Stage 4: Selective Enrich (only touched non-locked key entities when AI brain active)
  const toEnrich = merged.entities.filter(
    (e) =>
      e.touchedByCompile &&
      e.existingOwnership !== 'locked' &&
      (e.roleTier === 'lead' || e.roleTier === 'supporting' || e.roleTier === 'location_primary' || e.kind === 'prop')
  );

  if (resolvedBrain.mode !== 'offline' && toEnrich.length > 0) {
    const batchSize = 8;
    const batches = [];
    for (let i = 0; i < toEnrich.length; i += batchSize) {
      batches.push(toEnrich.slice(i, i + batchSize));
    }
    emitProgress('ENRICHING', batches.length, 0, `正在丰富 ${toEnrich.length} 个核心实体视觉锚点`);
    let enrichDone = 0;

    await mapWithConcurrency(batches, 2, async (batch) => {
      const compactInput = batch.map((e) => ({
        id: e.id,
        kind: e.kind,
        name: e.canonicalName,
        roleTier: e.roleTier,
        aliases: [...e.aliases],
        clues: [e.gender, e.ageStage, e.occupation, e.appearanceNote, e.baselineOutfit, e.atmosphere, e.summary]
          .filter(Boolean)
          .join('；'),
      }));

      const res = await runStructuredJsonExtraction({
        brain,
        agentConfig,
        cliAgentId,
        brainRunner,
        systemPrompt: enrichSkill.systemPrompt,
        userPrompt: `全剧视觉基准：${visualBible || '电影级自然光影与真实肤质'}\n请为以下核心实体补全视觉锚点、去废词生图提示词和声线特征：\n${JSON.stringify(compactInput, null, 2)}`,
        maxTokens: 2600,
        stageTag: 'asset_enrich',
        validator: (obj) => (!Array.isArray(obj.enriched) ? 'JSON 缺少 enriched 数组' : ''),
      });

      if (res.ok && Array.isArray(res.data?.enriched)) {
        for (const item of res.data.enriched) {
          const target = batch.find((x) => x.id === item.id);
          if (!target) continue;
          if (item.visualAnchor) target.appearanceNote = cleanGenPromptBuzzwords(item.visualAnchor);
          if (item.genPrompt) target.genPrompt = cleanGenPromptBuzzwords(item.genPrompt);
          if (item.voiceProfile && target.kind === 'character') target.voiceProfile = String(item.voiceProfile).trim();
        }
      }

      enrichDone += 1;
      emitProgress('ENRICHING', batches.length, enrichDone, `锚点丰富 ${enrichDone}/${batches.length}`);
    });
  }

  // Convert merged entities into reviewable AssetCard payloads & diff buckets
  const allCompiledCards = merged.entities.map((e) => toAssetCardPayload(e, visualBible));
  const added = [];
  const updated = [];
  const skippedLocked = [];

  for (let i = 0; i < merged.entities.length; i += 1) {
    const ent = merged.entities[i];
    const card = allCompiledCards[i];
    if (!ent.touchedByCompile && ent.existingId) continue;
    if (ent.existingId) {
      if (ent.existingOwnership === 'locked') {
        skippedLocked.push(card);
      } else {
        updated.push(card);
      }
    } else {
      added.push(card);
    }
  }

  // Stage 5: Deterministic Quality Gates + Suspect Candidate Scan + Optional Closed-Set Semantic Judge
  emitProgress('GATING', 1, 0, '运行硬门禁检查、并查集疑似重复扫描与语义闭集裁决');
  const gateViolations = checkAssetCompileGates({
    entities: merged.entities,
    failedEpisodes,
  });
  let proposals = scanSuspectAssetCandidates(merged.entities, mergedGateConfig);

  if (resolvedBrain.mode !== 'offline' && proposals.length > 0) {
    const judgeInput = proposals.map((p) => ({
      id: p.id,
      kind: p.kind,
      assetKind: p.assetKind,
      candidateNames: p.candidateNames,
      reason: p.reason,
    }));
    const judgeRes = await runStructuredJsonExtraction({
      brain,
      agentConfig,
      cliAgentId,
      brainRunner,
      systemPrompt: `${gateSkill.systemPrompt}\n\n你是资产编译质量裁判。请对下面代码并查集穷举出的疑似重复/撞名/废条目候选清单做逐项闭集裁决，剔除明显误报。严格输出 JSON：{"verdicts":[{"id":"提案id","verdict":"confirm|reject","confidence":0.85,"reason":"简短裁决依据"}]}`,
      userPrompt: `候选清单：\n${JSON.stringify(judgeInput, null, 2)}`,
      maxTokens: 1800,
      stageTag: 'asset_consolidate_judge',
      validator: (obj) => (!Array.isArray(obj.verdicts) ? '缺少 verdicts 数组' : ''),
    });
    if (judgeRes.ok && Array.isArray(judgeRes.data?.verdicts)) {
      const verdictMap = new Map(judgeRes.data.verdicts.map((v) => [v.id, v]));
      proposals = proposals
        .filter((p) => {
          const v = verdictMap.get(p.id);
          return !v || String(v.verdict || '').toLowerCase() !== 'reject';
        })
        .map((p) => {
          const v = verdictMap.get(p.id);
          if (!v) return p;
          return {
            ...p,
            confidence: Number.isFinite(Number(v.confidence)) ? Number(v.confidence) : p.confidence,
            reason: v.reason ? `${String(v.reason).trim()}（语义裁判已确认）` : p.reason,
          };
        });
    }
  }

  emitProgress('GATING', 1, 1, `扫描完成：${proposals.length} 条高置信提案，${gateViolations.length} 条门禁项`);

  return {
    ok: true,
    compileId: `ac_${Date.now().toString(36)}_${sha256Short(targetEpisodes.map((e) => e.id).join(','), 6)}`,
    scope,
    brainMode: resolvedBrain.mode,
    brainLabel: resolvedBrain.label,
    targetEpisodeCodes: targetEpisodes.map((e) => e.code),
    appliedSkills: [...appliedSkillsMap.values()],
    gateConfig: mergedGateConfig,
    added,
    updated,
    skippedLocked,
    proposals,
    gateViolations,
    failedEpisodes,
    stats: {
      totalCompiled: added.length + updated.length + skippedLocked.length,
      addedCount: added.length,
      updatedCount: updated.length,
      skippedLockedCount: skippedLocked.length,
      proposalCount: proposals.length,
      hardViolationCount: gateViolations.filter((v) => v.severity === 'hard').length,
      totalScenesAnalyzed: merged.totalScenesCount,
    },
  };
}

/**
 * Apply an approved AssetCompilePreview into `state.assets` atomically while
 * strictly preserving all `ownership === 'locked'` assets and executing any
 * user/agent-approved duplicate merges or placeholder drops.
 */
export function applyAssetCompilePreview({
  state,
  preview,
  acceptedIds = null,
  droppedIds = [],
  approvedMerges = [],
} = {}) {
  if (!state || !preview) return { ok: false, error: '缺少 state 或编译预览 preview' };
  if (!Array.isArray(state.assets)) state.assets = [];

  const dropSet = new Set(Array.isArray(droppedIds) ? droppedIds : []);
  const acceptSet = Array.isArray(acceptedIds) ? new Set(acceptedIds) : null;

  const candidates = [...(preview.added || []), ...(preview.updated || [])];
  let addedCount = 0;
  let updatedCount = 0;
  let skippedLockedCount = (preview.skippedLocked || []).length;

  for (const card of candidates) {
    if (!card?.id || dropSet.has(card.id)) continue;
    if (acceptSet && !acceptSet.has(card.id)) continue;

    const existingIdx = state.assets.findIndex(
      (a) => a.id === card.id || (a.kind === card.kind && normalizeEntityKey(a.name) === normalizeEntityKey(card.name))
    );

    if (existingIdx >= 0) {
      const existing = state.assets[existingIdx];
      if (existing.ownership === 'locked') {
        skippedLockedCount += 1;
        continue;
      }
      state.assets[existingIdx] = {
        ...existing,
        ...card,
        id: existing.id,
        previewUrl: existing.previewUrl || card.previewUrl || '',
        voiceId: existing.voiceId || card.voiceId,
        voiceProvider: existing.voiceProvider || card.voiceProvider,
        ownership: existing.ownership === 'user_edited' ? 'user_edited' : card.ownership || 'agent_draft',
      };
      updatedCount += 1;
    } else {
      state.assets.push(card);
      addedCount += 1;
    }
  }

  // Execute approved merges (e.g. from suspect duplicate proposals)
  let mergedCount = 0;
  for (const m of Array.isArray(approvedMerges) ? approvedMerges : []) {
    if (!m?.targetId || !Array.isArray(m?.sourceIds) || m.sourceIds.length === 0) continue;
    const res = mergeAssetEntities(state, { targetId: m.targetId, sourceIds: m.sourceIds });
    if (res.ok) mergedCount += res.mergedCount;
  }

  // Re-sync scene asset foreign keys & characterOutfitMap across all episodes
  for (const ep of state.episodes || []) {
    if (!Array.isArray(ep.scenes) || ep.scenes.length === 0) continue;
    for (const sc of ep.scenes) {
      const castIds = new Set(sc.castAssetIds || []);
      const propIds = new Set(sc.propAssetIds || []);
      const outfitMap = { ...(sc.characterOutfitMap || {}) };
      for (const a of state.assets) {
        const hitApp = (a.appearances || []).find(
          (ap) => (ap.sceneId && ap.sceneId === sc.id) || (ap.episodeId === ep.id && ap.sceneCode === sc.sceneCode)
        );
        if (!hitApp) continue;
        if (a.kind === 'character') {
          castIds.add(a.id);
          if (hitApp.outfitId) outfitMap[a.id] = hitApp.outfitId;
        } else if (a.kind === 'prop') {
          propIds.add(a.id);
        } else if (a.kind === 'scene' && !sc.locationAssetId) {
          sc.locationAssetId = a.id;
        }
      }
      sc.castAssetIds = [...castIds];
      sc.propAssetIds = [...propIds];
      sc.characterOutfitMap = outfitMap;
    }
  }

  return {
    ok: true,
    addedCount,
    updatedCount,
    mergedCount,
    skippedLockedCount,
    totalAssets: state.assets.length,
  };
}

/**
 * Merge duplicate asset entities into `targetId` and cascade-rewrite `@OldName -> @TargetName`,
 * `castIds`, `scenes` bindings, `aliases`, `outfitVariants`, and `appearances` across all episodes.
 */
export function mergeAssetEntities(state, { targetId, sourceIds = [] } = {}) {
  if (!state || !Array.isArray(state.assets)) return { ok: false, error: '无效项目状态' };
  const target = state.assets.find((a) => a.id === targetId);
  if (!target) return { ok: false, error: `目标资产不存在：${targetId}` };

  const sources = state.assets.filter((a) => sourceIds.includes(a.id) && a.id !== targetId);
  if (sources.length === 0) return { ok: false, error: '没有可合并的源资产' };

  const blockedLocked = sources.filter((s) => s.ownership === 'locked');
  if (blockedLocked.length > 0) {
    return {
      ok: false,
      error: `以下源资产已锁定（locked），请先解锁再合并：${blockedLocked.map((s) => s.name).join('、')}`,
    };
  }

  const aliasSet = new Set(Array.isArray(target.aliases) ? target.aliases : []);
  const outfitList = Array.isArray(target.outfitVariants) ? [...target.outfitVariants] : [];
  const appList = Array.isArray(target.appearances) ? [...target.appearances] : [];
  const sourceIdSet = new Set(sources.map((s) => s.id));
  const oldNames = [];

  for (const src of sources) {
    if (src.name && src.name !== target.name) {
      aliasSet.add(src.name);
      oldNames.push(src.name);
    }
    for (const al of src.aliases || []) {
      if (al && al !== target.name) aliasSet.add(al);
    }
    for (const ov of src.outfitVariants || []) {
      if (!outfitList.some((x) => x.id === ov.id || normalizeEntityKey(x.name) === normalizeEntityKey(ov.name))) {
        outfitList.push(ov);
      }
    }
    for (const ap of src.appearances || []) {
      if (!appList.some((x) => x.episodeId === ap.episodeId && x.sceneCode === ap.sceneCode)) {
        appList.push(ap);
      }
    }
    if (!target.previewUrl && src.previewUrl) target.previewUrl = src.previewUrl;
  }

  target.aliases = [...aliasSet];
  target.outfitVariants = outfitList;
  target.outfits = outfitList.map((v) => v.name);
  target.appearances = appList;

  // Remove merged sources from state.assets
  state.assets = state.assets.filter((a) => !sourceIdSet.has(a.id));

  // Cascade update across all episodes (shots & scenes)
  let updatedShots = 0;
  for (const ep of state.episodes || []) {
    for (const sc of ep.scenes || []) {
      if (sc.locationAssetId && sourceIdSet.has(sc.locationAssetId)) {
        sc.locationAssetId = target.id;
      }
      if (Array.isArray(sc.castAssetIds)) {
        sc.castAssetIds = [...new Set(sc.castAssetIds.map((id) => (sourceIdSet.has(id) ? target.id : id)))];
      }
      if (Array.isArray(sc.propAssetIds)) {
        sc.propAssetIds = [...new Set(sc.propAssetIds.map((id) => (sourceIdSet.has(id) ? target.id : id)))];
      }
    }
    for (const shot of ep.shots || []) {
      if (shot.ownership === 'locked') continue;
      let touched = false;
      if (Array.isArray(shot.castIds) && shot.castIds.some((id) => sourceIdSet.has(id))) {
        shot.castIds = [...new Set(shot.castIds.map((id) => (sourceIdSet.has(id) ? target.id : id)))];
        touched = true;
      }
      for (const oldName of oldNames) {
        const mention = `@${oldName}`;
        if (shot.visualPrompt && shot.visualPrompt.includes(mention)) {
          shot.visualPrompt = shot.visualPrompt.split(mention).join(`@${target.name}`);
          touched = true;
        }
        if (shot.videoPrompt && shot.videoPrompt.includes(mention)) {
          shot.videoPrompt = shot.videoPrompt.split(mention).join(`@${target.name}`);
          touched = true;
        }
      }
      if (touched) updatedShots += 1;
    }
  }

  return {
    ok: true,
    targetId: target.id,
    targetName: target.name,
    mergedCount: sources.length,
    updatedShots,
    totalAssets: state.assets.length,
  };
}

/**
 * Shot-level visual state resolver (SceneShotStateResolver):
 * Uses `triggerQuote` character offsets inside `scene.body` so mid-scene states
 * (e.g. getting drenched or injured halfway through a scene) ONLY activate on shots
 * at or after the trigger point, never leaking backward onto earlier shots in the same scene!
 */
export function resolveShotActiveStates({ scene, shot, epIndex = 1, assets = [] } = {}) {
  if (!scene || !shot) return [];
  const body = normalizeScriptText(scene.body || '');
  const assetList = Array.isArray(assets) ? assets : [];

  // Estimate shot's position in scene.body via dialogueIds -> dialogue text -> sourceExcerpt
  let shotOffset = -1;
  const baselineById = new Map((scene.dialogues || []).map((d) => [d.id, d]));
  for (const did of Array.isArray(shot.dialogueIds) ? shot.dialogueIds : []) {
    const base = baselineById.get(did);
    if (base && Number.isFinite(base.charOffset)) {
      shotOffset = shotOffset < 0 ? base.charOffset : Math.min(shotOffset, base.charOffset);
    }
  }
  if (shotOffset < 0 && shot.dialogue) {
    const idx = body.indexOf(String(shot.dialogue).trim());
    if (idx >= 0) shotOffset = idx;
  }
  if (shotOffset < 0 && shot.sourceExcerpt) {
    const idx = body.indexOf(String(shot.sourceExcerpt).trim().slice(0, 14));
    if (idx >= 0) shotOffset = idx;
  }

  const active = [];
  const castIdSet = new Set((shot.castIds || []).map(String));
  const disabledSet = new Set((shot.visualDisabledAssetIds || []).map(String));

  for (const asset of assetList) {
    if (!asset?.id || !castIdSet.has(String(asset.id)) || disabledSet.has(String(asset.id))) continue;
    const timeline = Array.isArray(asset.stateTimeline) ? asset.stateTimeline : [];
    if (timeline.length === 0) continue;

    // Collect states active at this scene from appearance record or prior-scene persistent events
    const app = (asset.appearances || []).find(
      (ap) => (ap.sceneId && ap.sceneId === scene.id) || ap.sceneCode === scene.sceneCode
    );
    const allowedIds = app?.activeStateIds ? new Set(app.activeStateIds) : null;

    for (const ev of timeline) {
      if (ev.operation === 'clear') continue;
      if (allowedIds && !allowedIds.has(ev.id)) continue;

      const isSameScene = ev.episodeIndex === epIndex && ev.sceneIndex === scene.sceneNumber;
      const isEarlierScene =
        ev.episodeIndex < epIndex ||
        (ev.episodeIndex === epIndex && ev.sceneIndex < scene.sceneNumber);

      if (isEarlierScene) {
        active.push({
          assetId: asset.id,
          assetName: asset.name,
          stateId: ev.id,
          stateLabel: ev.stateLabel,
          appearance: ev.appearance,
        });
      } else if (isSameScene) {
        if (!ev.triggerQuote || shotOffset < 0) {
          active.push({
            assetId: asset.id,
            assetName: asset.name,
            stateId: ev.id,
            stateLabel: ev.stateLabel,
            appearance: ev.appearance,
          });
        } else {
          const trigIdx = body.indexOf(ev.triggerQuote.slice(0, Math.min(12, ev.triggerQuote.length)));
          if (trigIdx < 0 || shotOffset >= trigIdx) {
            active.push({
              assetId: asset.id,
              assetName: asset.name,
              stateId: ev.id,
              stateLabel: ev.stateLabel,
              appearance: ev.appearance,
            });
          }
        }
      }
    }
  }

  return active;
}
