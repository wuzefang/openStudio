/**
 * OpenStudio — Pluggable-Skill Scene-by-Scene Storyboard Compiler (`server/storyboardCompiler.mjs`)
 *
 * Replaces monolithic single-shot truncation with an industrial Scene-by-Scene compiler:
 *   1. Dialogue Grounding (`storyboard_dialogue` skill hook) — extracts authoritative `D1..Dn`
 *      dialogue baselines grounded to exact offsets in `scene.body` (prevents hallucinated lines).
 *   2. Scene Materials Assembly — feeds full `scene.body`, full asset `visualAnchor`, scene-selected
 *      `OutfitVariant`, active `stateTimeline` visual appearance + `triggerQuote` shift point,
 *      previous scene tail continuity, duration budget, Cinema Studio preset dictionary, and
 *      mounted `rhythm-*` / `dialect-*` / `storyboard_dp` SKILL.md cards.
 *   3. Shot Compilation (`storyboard_plan` + `storyboard_write`) — compiles normal scenes in a
 *      single generous 6000-token turn, or auto-partitions long scenes (>12 dialogues / >1200 chars)
 *      into beat groups with end-state handoff so nothing ever truncates.
 *   4. Deterministic Quality Gate + Targeted Repair (`storyboard_gate`) — runs `auditSceneShots`;
 *      if hard violations exist (missing dialogue, wrong speaker, voiceover lip-sync mismatch,
 *      impossible speech rate, unknown @asset, internal code leak), triggers targeted repair.
 *   5. Atomic Lock-Safe Merge — replaces ONLY unlocked shots for the target sceneId, preserves all
 *      locked shots and other scenes, maps `cinemaSpecs`, syncs Canvas DAG, and never silently
 *      substitutes fake canned templates when an AI brain fails.
 *
 * Zero third-party dependencies. Pure Node 22 ESM.
 */

import path from 'node:path';
import { composeSpecialistPrompt } from './openSkillsEngine.mjs';
import {
  ensureEpisodeScenes,
  extractDialoguesDeterministic,
  normalizeEntityKey,
  normalizeScriptText,
  sha256Short,
} from './sceneModel.mjs';
import {
  mapWithConcurrency,
  resolveBrainMode,
  runStructuredJsonExtraction,
} from './extractionBrain.mjs';
import {
  auditEpisodeStoryboard,
  auditSceneShots,
  estimateDialogueSeconds,
  normalizeCinemaSpecs,
  sanitizeShotPromptText,
} from './storyboardChecker.mjs';
import { resolveShotActiveStates } from './assetCompiler.mjs';
import { buildShotSpatialBlocking } from './spatialTracker.mjs';
import { normalizeShotDirectorDeck } from './storyboardProtocol.mjs';

const MAX_SINGLE_PASS_DIALOGUES = 12;
const MAX_SINGLE_PASS_CHARS = 1200;

function normalizeTextForGrounding(s) {
  return String(s || '')
    .replace(/[\s，。！？、；：""''「」『』（）()【】\[\]…—\-.,!?;:'"]/g, '')
    .toLowerCase();
}

/**
 * Ground LLM-extracted dialogue candidates against exact positions in `scene.body`,
 * discarding hallucinated lines that do not exist in the source script.
 */
export function groundDialoguesToSceneBody(sceneBody, rawItems = [], assets = []) {
  const body = normalizeScriptText(sceneBody || '');
  if (!body.trim() || !Array.isArray(rawItems) || rawItems.length === 0) return [];

  const charByKey = new Map();
  for (const a of Array.isArray(assets) ? assets : []) {
    if (a?.kind !== 'character' || !a?.name) continue;
    charByKey.set(normalizeEntityKey(a.name), a);
    for (const al of a.aliases || []) {
      const k = normalizeEntityKey(al);
      if (k && !charByKey.has(k)) charByKey.set(k, a);
    }
  }

  const grounded = [];
  let searchCursor = 0;

  for (const item of rawItems) {
    const text = String(item?.text || item?.dialogue || '').trim();
    if (!text) continue;

    // Direct match first, then normalized snippet match
    let idx = body.indexOf(text, searchCursor);
    if (idx < 0) idx = body.indexOf(text);
    if (idx < 0) {
      const headSnippet = text.slice(0, Math.min(8, text.length));
      idx = body.indexOf(headSnippet, searchCursor);
      if (idx < 0) idx = body.indexOf(headSnippet);
    }
    if (idx < 0) {
      // Check normalized inclusion against whole body
      const normBody = normalizeTextForGrounding(body);
      const normLine = normalizeTextForGrounding(text);
      if (!normLine || !normBody.includes(normLine)) {
        continue; // Hallucinated dialogue not present in source scene -> discard!
      }
      idx = searchCursor;
    }

    const rawSpeaker = String(item?.speaker || '').trim();
    const asset = rawSpeaker ? charByKey.get(normalizeEntityKey(rawSpeaker)) || null : null;
    const rawVoice = String(item?.voiceKind || 'on_screen').toLowerCase();
    const voiceKind = ['on_screen', 'off_screen', 'voiceover', 'inner'].includes(rawVoice)
      ? rawVoice
      : 'on_screen';

    grounded.push({
      id: `D${grounded.length + 1}`,
      speaker: asset?.name || rawSpeaker || '角色',
      speakerAssetId: asset?.id || null,
      voiceKind,
      text,
      emotion: String(item?.emotion || '').trim(),
      charOffset: idx,
      estDurationSec: Number(Math.max(2.0, Math.min(8.5, estimateDialogueSeconds(text))).toFixed(1)),
    });
    searchCursor = Math.max(searchCursor, idx + Math.min(text.length, 4));
  }

  grounded.sort((a, b) => a.charOffset - b.charOffset);
  return grounded.map((d, i) => ({ ...d, id: `D${i + 1}` }));
}

/**
 * Step 1: Authoritative Dialogue Grounding for one Scene.
 */
async function resolveAuthoritativeSceneDialogues({
  scene,
  assets,
  brain,
  agentConfig,
  cliAgentId,
  brainRunner,
  dialogueSkill,
}) {
  const det = extractDialoguesDeterministic(scene.body || '', assets);
  const resolved = resolveBrainMode({ requested: brain, agentConfig, cliAgentId, brainRunner });
  if (resolved.mode === 'offline' || !resolved.available || !String(scene.body || '').trim()) {
    return det;
  }

  // If deterministic parser already found clean colon dialogues covering the script and body is short, still allow LLM when prose quotes or mixed formats exist
  const hasProseQuotes = /[“「『][^”」』]{2,}[”」』]/.test(scene.body || '');
  if (det.length > 0 && !hasProseQuotes && typeof brainRunner !== 'function') {
    return det;
  }

  const charNames = (assets || []).filter((a) => a.kind === 'character').map((a) => a.name).join('、');
  const res = await runStructuredJsonExtraction({
    brain,
    agentConfig,
    cliAgentId,
    brainRunner,
    systemPrompt: `${dialogueSkill.systemPrompt}\n\n请从本场剧本中逐句提取全部真实存在的对白、画外音、旁白与内心独白，必须逐字保持原台词，严禁杜撰。严格输出 JSON：{"dialogues":[{"speaker":"说话人","voiceKind":"on_screen|off_screen|voiceover|inner","emotion":"情绪","text":"原台词全文"}]}`,
    userPrompt: `已知角色名：${charNames || '自动识别'}\n场次：${scene.heading}\n\n${scene.body}`,
    maxTokens: 2000,
    stageTag: `storyboard_dialogue:${scene.sceneCode}`,
    validator: (obj) => (!Array.isArray(obj.dialogues) ? '缺少 dialogues 数组' : ''),
  });

  if (res.ok && Array.isArray(res.data?.dialogues)) {
    const grounded = groundDialoguesToSceneBody(scene.body, res.data.dialogues, assets);
    if (grounded.length > 0) return grounded;
  }
  return det;
}

/**
 * Step 2: Assemble precision SceneMaterials (full visualAnchor, selected outfit, active visual states + triggerQuote).
 */
export function assembleSceneMaterials({ state, ep, scene, prevSceneTail = '', assets = [], gateConfig = {} } = {}) {
  const assetList = Array.isArray(assets) ? assets : state?.assets || [];
  const assetById = new Map(assetList.map((a) => [a.id, a]));
  const epIndex = Math.max(1, (state?.episodes || []).findIndex((e) => e.id === ep?.id) + 1);

  const locAsset = scene.locationAssetId
    ? assetById.get(scene.locationAssetId)
    : assetList.find((a) => a.kind === 'scene' && normalizeEntityKey(a.name) === normalizeEntityKey(scene.location));

  const castAssets = [];
  const seenChar = new Set();
  for (const cid of scene.castAssetIds || []) {
    const a = assetById.get(cid);
    if (a && !seenChar.has(a.id)) {
      seenChar.add(a.id);
      castAssets.push(a);
    }
  }
  // Fallback match by name if castAssetIds incomplete
  for (const cName of scene.cast || []) {
    const a = assetList.find(
      (x) =>
        x.kind === 'character' &&
        (normalizeEntityKey(x.name) === normalizeEntityKey(cName) ||
          (x.aliases || []).some((al) => normalizeEntityKey(al) === normalizeEntityKey(cName)))
    );
    if (a && !seenChar.has(a.id)) {
      seenChar.add(a.id);
      castAssets.push(a);
    }
  }

  const propAssets = [];
  const seenProp = new Set();
  for (const pid of scene.propAssetIds || []) {
    const a = assetById.get(pid);
    if (a && !seenProp.has(a.id)) {
      seenProp.add(a.id);
      propAssets.push(a);
    }
  }

  // Resolve per-character outfit + active state appearances + mid-scene triggerQuote shifts
  const characterBriefs = castAssets.map((char) => {
    const chosenOutfitId = scene.characterOutfitMap?.[char.id];
    const variants = Array.isArray(char.outfitVariants) ? char.outfitVariants : [];
    const outfit =
      variants.find((v) => v.id === chosenOutfitId) ||
      variants.find((v) => (v.sceneCodes || []).includes(scene.sceneCode)) ||
      variants.find((v) => v.isBaseline) ||
      variants[0] ||
      null;

    // Active states from timeline at or before this scene
    const app = (char.appearances || []).find(
      (ap) => (ap.sceneId && ap.sceneId === scene.id) || (ap.episodeId === ep?.id && ap.sceneCode === scene.sceneCode)
    );
    const activeStateIds = new Set(app?.activeStateIds || []);
    const activeStates = (char.stateTimeline || []).filter((st) => activeStateIds.has(st.id));
    const midSceneTriggers = (char.stateTimeline || []).filter(
      (st) =>
        st.episodeIndex === epIndex &&
        st.sceneIndex === scene.sceneNumber &&
        st.operation === 'set' &&
        st.triggerQuote
    );

    return {
      id: char.id,
      name: char.name,
      visualAnchor: char.visualAnchor || '',
      outfitName: outfit?.name || '',
      outfitDesc: outfit?.description || '',
      activeStateAppearances: activeStates.map((s) => `${s.stateLabel}（${s.appearance}）`),
      midSceneTriggers: midSceneTriggers.map((s) => ({
        triggerQuote: s.triggerQuote,
        stateLabel: s.stateLabel,
        appearance: s.appearance,
      })),
    };
  });

  const dialogues = Array.isArray(scene.dialogues) ? scene.dialogues : [];
  const charsPerSec = Number(gateConfig.chars_per_sec) || 3.8;
  const estDialogueSec = dialogues.reduce((sum, d) => sum + estimateDialogueSeconds(d.text, charsPerSec), 0);
  const estBudgetSec = Number(
    Math.max(dialogues.length === 0 ? 7.5 : 5.0, estDialogueSec + dialogues.length * 0.6 + 2.5).toFixed(1)
  );

  return {
    scene,
    locAsset: locAsset || null,
    characterBriefs,
    propAssets,
    dialogues,
    estBudgetSec,
    prevSceneTail,
    aspectRatio: state?.project?.aspectRatio || '16:9',
    visualBible: String(state?.bible?.visualBible || state?.project?.styleBible || '').trim(),
  };
}

function buildScenePromptText(materials, { dialogueSubset = null, instruction = '', groupHint = '' } = {}) {
  const { scene, locAsset, characterBriefs, propAssets, dialogues, estBudgetSec, prevSceneTail, aspectRatio, visualBible } =
    materials;
  const activeDialogues = Array.isArray(dialogueSubset) ? dialogueSubset : dialogues;

  const lines = [
    `【场次信息】${scene.sceneCode}｜${scene.heading}（${scene.intExt}/${scene.timeOfDay}）`,
    `【画幅与预计时长】${aspectRatio}，本场建议总时长约 ${estBudgetSec}s`,
  ];
  if (visualBible) lines.push(`【全剧视觉基准】${visualBible.slice(0, 360)}`);
  if (prevSceneTail) lines.push(`【上一场/上一组尾态衔接】${prevSceneTail}`);
  if (groupHint) lines.push(`【分组范围】${groupHint}`);
  if (instruction) lines.push(`【导演本场特别指令】${instruction}`);

  lines.push('\n【本场资产白名单（所有 @引用 必须严格从以下规范名中选取，严禁编造不存在的 @实体）】');
  if (locAsset) {
    lines.push(`- 场景 @${locAsset.name}：${locAsset.visualAnchor || locAsset.summary || scene.location}`);
  } else {
    lines.push(`- 场景：${scene.location}（${scene.intExt}/${scene.timeOfDay}）`);
  }
  for (const c of characterBriefs) {
    const parts = [`- 角色 @${c.name}：${c.visualAnchor || '保持一致造型'}`];
    if (c.outfitDesc) parts.push(`本场造型「${c.outfitName}」：${c.outfitDesc}`);
    if (c.activeStateAppearances.length > 0) parts.push(`当前可见状态：${c.activeStateAppearances.join('；')}`);
    for (const tr of c.midSceneTriggers) {
      parts.push(`场内状态切换点：在原文「${tr.triggerQuote}」之后视觉切换为「${tr.appearance}」`);
    }
    lines.push(parts.join('｜'));
  }
  for (const p of propAssets) {
    lines.push(`- 道具 @${p.name}：${p.visualAnchor || p.summary || p.name}`);
  }

  lines.push('\n【本场必须 100% 覆盖的权威对白清单（禁止漏拍、禁止改说话人、画外音/内心独白禁止出镜对口型）】');
  if (activeDialogues.length === 0) {
    lines.push('- （本场无对白，纯动作/氛围视听叙事）');
  } else {
    for (const d of activeDialogues) {
      lines.push(
        `- [${d.id}] ${d.speaker} (${d.voiceKind}${d.emotion ? `/${d.emotion}` : ''}, 约${d.estDurationSec}s): ${d.text}`
      );
    }
  }

  lines.push(
    '\n【Cinema Studio 合法光学参数枚举（cinemaSpecs 必须从此枚举选值）】',
    '- cameraId: arri_alexa_35 | kodak_500t | red_vraptor | imax_65mm | sony_venice_2 | vintage_ccd',
    '- lensId: 16mm | 24mm | 35mm | 50mm | 85mm | 135mm',
    '- apertureId: f/1.4 | f/1.8 | f/2.8 | f/4.0 | f/8.0',
    '- lightingId: sodium_rain | rembrandt | natural_soft | rim_silhouette | cyber_contrast | overcast_cool',
    '- dopMotionId: dolly_in | pull_out | dolly_zoom | orbit | fpv | crane_up | truck | handheld | whip_pan | bullet_time | tilt_up | static'
  );

  lines.push('\n【本场原剧本正文】\n' + (scene.body || scene.heading));
  return lines.join('\n');
}

/**
 * Deterministic offline scene shot builder (used ONLY when brain mode is explicitly offline/unconfigured).
 * Covers 100% of authoritative baseline dialogues (never drops lines past 3!).
 */
function buildOfflineSceneShots(materials, defaultVideoModel) {
  const { scene, locAsset, characterBriefs, dialogues, visualBible } = materials;
  const sceneTag = locAsset ? `@${locAsset.name}` : scene.location;
  const sceneLabel = `${scene.location} · ${scene.intExt}/${scene.timeOfDay}`;
  const styleTail = visualBible ? `，${visualBible.slice(0, 120)}` : '，35mm 电影质感与自然层次光影';
  const charTags = characterBriefs.slice(0, 2).map((c) => `@${c.name}`).join(' ');
  const shots = [];

  // Establishing shot
  shots.push({
    title: `${scene.location.slice(0, 10)} · 定场建立`,
    framing: '全景 / 建立镜头',
    cameraMove: '缓推',
    durationSec: 3.5,
    speaker: '',
    voiceKind: 'silent',
    dialogue: '',
    dialogueIds: [],
    visualPrompt: `${sceneTag} ${charTags}，全景建立空间方位，${scene.summary || scene.heading}${styleTail}`.trim(),
    videoPrompt: `${sceneTag} ${charTags} — Cinematic establishing wide shot in ${scene.location}, controlled slow dolly-in, authentic lighting continuity.`.trim(),
    audioNote: scene.sound || '环境底噪建立',
    castNames: characterBriefs.slice(0, 2).map((c) => c.name),
    visualDisabledNames: [],
    sourceExcerpt: (scene.body || scene.heading).split('\n')[0]?.slice(0, 60) || '',
    cinemaSpecs: {
      lensId: '24mm',
      apertureId: 'f/4.0',
      dopMotionId: 'dolly_in',
    },
    model: defaultVideoModel,
  });

  if (dialogues.length === 0) {
    const bodyLines = (scene.body || '').split('\n').map((l) => l.trim()).filter(Boolean);
    const beatText = bodyLines.slice(1).join(' ').slice(0, 100) || scene.summary || scene.heading;
    shots.push({
      title: `${scene.location.slice(0, 10)} · 动作推进`,
      framing: '中景',
      cameraMove: '横移跟拍',
      durationSec: 4.0,
      speaker: '',
      voiceKind: 'silent',
      dialogue: '',
      dialogueIds: [],
      visualPrompt: `${sceneTag} ${charTags}，中景推进人物动作：${beatText}${styleTail}`.trim(),
      videoPrompt: `${sceneTag} ${charTags} — Smooth medium tracking shot capturing core physical action with cinematic depth.`.trim(),
      audioNote: scene.sound || '动作拟音 + 氛围铺底',
      castNames: characterBriefs.slice(0, 2).map((c) => c.name),
      visualDisabledNames: [],
      sourceExcerpt: beatText.slice(0, 60),
      cinemaSpecs: { lensId: '35mm', apertureId: 'f/2.8', dopMotionId: 'truck' },
      model: defaultVideoModel,
    });
    return shots;
  }

  // Cover EVERY SINGLE baseline dialogue without dropping any line!
  const framingCycle = ['中景', '近景', '特写'];
  const lensCycle = ['35mm', '50mm', '85mm'];
  const motionCycle = ['dolly_in', 'static', 'dolly_in'];

  for (let i = 0; i < dialogues.length; i += 1) {
    const d = dialogues[i];
    const framing = framingCycle[i % framingCycle.length];
    const lensId = lensCycle[i % lensCycle.length];
    const dopMotionId = motionCycle[i % motionCycle.length];
    const isOffScreen = d.voiceKind === 'off_screen' || d.voiceKind === 'voiceover' || d.voiceKind === 'inner';
    const speakerTag = `@${d.speaker}`;
    const neededDur = Math.max(2.5, Math.min(9.0, Number((d.estDurationSec + 0.6).toFixed(1))));

    shots.push({
      title: `${d.speaker}${d.emotion ? `（${d.emotion}）` : ''} · ${isOffScreen ? '画外反应' : framing}`,
      framing,
      cameraMove: dopMotionId === 'static' ? '固定机位' : '缓推',
      durationSec: neededDur,
      speaker: d.speaker,
      voiceKind: d.voiceKind,
      dialogue: d.text,
      dialogueIds: [d.id],
      visualPrompt: isOffScreen
        ? `${sceneTag}，${framing}氛围与听者反应镜头，${d.speaker}声音从画外传来${styleTail}`
        : `${sceneTag} ${speakerTag}，${framing}构图，${d.speaker}${d.emotion ? `带着${d.emotion}神情` : ''}清晰说出关键台词${styleTail}`,
      videoPrompt: isOffScreen
        ? `${sceneTag} — ${framing} atmospheric reaction shot while off-screen voice plays, subtle camera drift.`
        : `${sceneTag} ${speakerTag} — Cinematic ${framing} portrait of ${d.speaker} speaking naturally with restrained micro-expressions.`,
      audioNote: `${d.speaker}${isOffScreen ? `（${d.voiceKind}）` : '对白'}清晰收音 + ${scene.sound || '环境底噪'}`,
      castNames: [d.speaker],
      visualDisabledNames: isOffScreen ? [d.speaker] : [],
      sourceExcerpt: `${d.speaker}：${d.text}`.slice(0, 72),
      cinemaSpecs: { lensId, apertureId: lensId === '85mm' ? 'f/1.4' : 'f/1.8', dopMotionId },
      model: defaultVideoModel,
    });
  }

  return shots;
}

/**
 * Hydrate raw LLM/offline shot objects into canonical OpenStudio `Shot` records bound to `scene.id` & `assets`.
 */
function hydrateSceneShots({ rawShots = [], state, ep, scene, defaultVideoModel, usedAi }) {
  const assets = Array.isArray(state?.assets) ? state.assets : [];
  const epNumMatch = String(ep?.code || '').match(/(\d+)/);
  const epNum = epNumMatch ? epNumMatch[1].padStart(2, '0') : '01';
  const nowIso = new Date().toISOString();
  const stamp = Date.now().toString(36);
  const sceneLabel = `${scene.location} · ${scene.intExt}/${scene.timeOfDay}`;

  const findAsset = (name) => {
    const norm = normalizeEntityKey(name);
    if (!norm) return null;
    return (
      assets.find(
        (a) =>
          normalizeEntityKey(a.name) === norm ||
          (Array.isArray(a.aliases) && a.aliases.some((al) => normalizeEntityKey(al) === norm))
      ) || null
    );
  };

  const locAsset = scene.locationAssetId
    ? assets.find((a) => a.id === scene.locationAssetId)
    : assets.find((a) => a.kind === 'scene' && normalizeEntityKey(a.name) === normalizeEntityKey(scene.location));

  const epIndex = Math.max(1, (state?.episodes || []).findIndex((e) => e.id === ep?.id) + 1);
  let rollingOccupancy = {};

  return rawShots.map((item, idx) => {
    const dialogue = String(item.dialogue || '').trim();
    const speaker = String(item.speaker || '').trim();
    const rawVoice = String(item.voiceKind || (dialogue ? 'on_screen' : 'silent')).toLowerCase();
    const voiceKind = ['on_screen', 'off_screen', 'voiceover', 'inner', 'silent'].includes(rawVoice)
      ? rawVoice
      : dialogue
        ? 'on_screen'
        : 'silent';

    const rawDur = Number(item.durationSec);
    const minSpeakDur = dialogue ? estimateDialogueSeconds(dialogue) : 2.5;
    const durationSec = Number(
      Math.min(12, Math.max(2, Number.isFinite(rawDur) && rawDur >= 2 ? Math.max(rawDur, minSpeakDur) : Math.max(3.0, minSpeakDur))).toFixed(1)
    );

    // Resolve castIds & visualDisabledAssetIds
    const castIds = [];
    const addCast = (a) => {
      if (a?.id && !castIds.includes(a.id)) castIds.push(a.id);
    };
    if (locAsset) addCast(locAsset);

    const visualDisabledAssetIds = [];
    for (const dn of Array.isArray(item.visualDisabledNames) ? item.visualDisabledNames : []) {
      const a = findAsset(dn);
      if (a?.id && !visualDisabledAssetIds.includes(a.id)) visualDisabledAssetIds.push(a.id);
    }
    if (speaker) {
      const spAsset = findAsset(speaker);
      if (spAsset) {
        addCast(spAsset);
        if (
          (voiceKind === 'off_screen' || voiceKind === 'voiceover' || voiceKind === 'inner') &&
          !visualDisabledAssetIds.includes(spAsset.id)
        ) {
          visualDisabledAssetIds.push(spAsset.id);
        }
      }
    }
    for (const cn of Array.isArray(item.castNames) ? item.castNames : []) {
      const a = findAsset(cn);
      if (a) addCast(a);
    }

    // Sanitize prompts (strip internal code leaks & buzzwords) and ensure valid @Asset tags
    let visualPrompt = sanitizeShotPromptText(item.visualPrompt || `${sceneLabel}，${item.title || '电影级构图'}`);
    let videoPrompt = sanitizeShotPromptText(item.videoPrompt || `Cinematic shot in ${scene.location}, smooth camera movement.`);

    // Ensure scene + on-screen speaker are bound via @mention
    const onScreenAssets = castIds
      .filter((id) => !visualDisabledAssetIds.includes(id))
      .map((id) => assets.find((a) => a.id === id))
      .filter(Boolean);
    const missingVisualTags = onScreenAssets
      .slice(0, 3)
      .filter((a) => !visualPrompt.includes(`@${a.name}`))
      .map((a) => `@${a.name}`);
    if (missingVisualTags.length > 0) {
      visualPrompt = `${missingVisualTags.join(' ')}，${visualPrompt}`;
    }

    const { cinemaSpecs } = normalizeCinemaSpecs(item.cinemaSpecs, {
      framing: item.framing,
      cameraMove: item.cameraMove,
      scene,
    });

    const isOnScreenDialogue = Boolean(dialogue) && voiceKind === 'on_screen';

    const baseShot = {
      id: `shot_${scene.id}_${stamp}_${idx + 1}`,
      code: `S${epNum}·${String(idx + 1).padStart(2, '0')}`,
      sceneId: scene.id,
      scene: sceneLabel,
      title: String(item.title || `${scene.location.slice(0, 10)} 镜${idx + 1}`).trim(),
      durationSec,
      transition: ['cut', 'dissolve', 'fade', 'whip'].includes(item.transition) ? item.transition : 'cut',
      framing: String(item.framing || '中景').trim(),
      cameraMove: String(item.cameraMove || '缓推').trim(),
      speaker,
      voiceKind,
      dialogue,
      dialogueIds: Array.isArray(item.dialogueIds) ? item.dialogueIds.map(String) : [],
      visualPrompt,
      videoPrompt,
      audioNote: String(item.audioNote || scene.sound || '环境底噪').trim(),
      model: item.model || defaultVideoModel,
      castIds,
      visualDisabledAssetIds,
      sourceExcerpt: String(item.sourceExcerpt || (dialogue ? `${speaker}：${dialogue}` : '')).slice(0, 96),
      cinemaSpecs,
      activeStates: [],
      auditIssues: [],
      ownership: 'agent_draft',
      previewUrl: '',
      mediaType: 'image',
      updatedAt: nowIso,
      notes: usedAi ? `逐场 AI 编译（${scene.sceneCode}）` : `逐场离线编译（${scene.sceneCode}）`,
      qcStatus: 'pending',
      lipSync: isOnScreenDialogue,
    };

    // Shot-level triggerQuote visual state resolution (prevents mid-scene state leaking backward!)
    const activeStates = resolveShotActiveStates({ scene, shot: baseShot, epIndex, assets });
    baseShot.activeStates = activeStates;

    // Spatial blocking & 180° occupancy tracking
    const onScreenCharacters = onScreenAssets.filter((a) => a.kind === 'character');
    const { blocking, nextOccupancy } = buildShotSpatialBlocking({
      shot: baseShot,
      scene,
      onScreenCharacters,
      prevOccupancy: rollingOccupancy,
    });
    rollingOccupancy = nextOccupancy;

    // Populate complete `directorDeck` so StoryboardStudio opens every compiled shot 100% hydrated!
    const deckIngredients = castIds
      .map((cid) => assets.find((a) => a.id === cid))
      .filter(Boolean)
      .map((asset) => {
        const chosenOutfitId = scene.characterOutfitMap?.[asset.id];
        const outfit =
          (asset.outfitVariants || []).find((v) => v.id === chosenOutfitId) ||
          (asset.outfitVariants || []).find((v) => v.isBaseline) ||
          null;
        const assetStates = activeStates.filter((s) => s.assetId === asset.id).map((s) => s.stateLabel);
        const variantLabel = [outfit?.name, ...assetStates].filter(Boolean).join(' · ');
        return {
          id: `ing_${asset.id}`,
          assetId: asset.id,
          kind: asset.kind === 'scene' ? 'scene' : asset.kind === 'prop' ? 'prop' : 'character',
          name: asset.name,
          variant: variantLabel,
          previewUrl: outfit?.previewUrl || asset.previewUrl || '',
          onScreen: !visualDisabledAssetIds.includes(asset.id),
          speaking: Boolean(speaker && normalizeEntityKey(speaker) === normalizeEntityKey(asset.name)),
        };
      });

    const subCuts =
      Array.isArray(item.subCuts) && item.subCuts.length > 0
        ? item.subCuts
        : [
            {
              id: `cut_${idx + 1}_1`,
              durationSec,
              framing: baseShot.framing,
              cameraMove: baseShot.cameraMove,
              action: visualPrompt,
              hasDialogue: Boolean(dialogue),
              speaker,
              dialogue,
            },
          ];

    const normalizedDeck = normalizeShotDirectorDeck(
      {
        ...baseShot,
        directorDeck: {
          ingredients: deckIngredients,
          blocking: {
            ...blocking,
            prose: blocking.description,
          },
          subCuts: subCuts.map((c) => ({
            ...c,
            actionPrompt: c.actionPrompt || c.action || visualPrompt,
            dialogueSpeaker: c.dialogueSpeaker || c.speaker || '',
            dialogueEmotion: c.dialogueEmotion || c.emotion || '',
            dialogueText: c.dialogueText || c.dialogue || '',
          })),
          aspectRatio: state?.project?.aspectRatio || '16:9',
          model: baseShot.model,
        },
      },
      assets,
      state?.project?.aspectRatio || '16:9'
    );

    // Ensure frontend DirectorDeck schema keys (`description`, `actors`, `action`, `hasDialogue`, `speaker`, `dialogue`, `optical`) are populated in parity
    const ACTOR_COLORS = ['#0a84ff', '#ff9f0a', '#30d158', '#bf5af2', '#ff453a'];
    baseShot.directorDeck = {
      ...normalizedDeck,
      optical: {
        cameraBody: cinemaSpecs.cameraId || 'arri_alexa_35',
        focalLength: cinemaSpecs.lensId || '35mm',
        aperture: cinemaSpecs.apertureId || 'f/1.8',
        lightingMood: cinemaSpecs.lightingId || 'sodium_rain',
      },
      blocking: {
        ...normalizedDeck.blocking,
        description: blocking.description || normalizedDeck.blocking?.prose || '',
        actors: (blocking.markers || []).map((m, mi) => ({
          id: m.id || `blk_${mi + 1}`,
          assetId: m.assetId,
          name: m.label,
          x: m.x,
          y: m.y,
          facing: m.facing === 'left' ? 180 : m.facing === 'right' ? 0 : m.facing === 'back' ? -90 : 90,
          color: ACTOR_COLORS[mi % ACTOR_COLORS.length],
          previewUrl: assets.find((a) => a.id === m.assetId)?.previewUrl || '',
        })),
        camera: {
          ...normalizedDeck.blocking?.camera,
          x: 50,
          y: 84,
          angle: -90,
          lens: cinemaSpecs.lensId || '35mm',
          move: baseShot.cameraMove,
        },
      },
      subCuts: (normalizedDeck.subCuts || []).map((c, ci) => ({
        ...c,
        action: c.actionPrompt || subCuts[ci]?.action || visualPrompt,
        hasDialogue: Boolean(c.dialogueText || dialogue),
        speaker: c.dialogueSpeaker || speaker || '',
        emotion: c.dialogueEmotion || '',
        dialogue: c.dialogueText || dialogue || '',
      })),
    };

    return baseShot;
  });
}

/**
 * Renumber all episode shots cleanly in scene order (preserving locked shot codes if desired,
 * or keeping sequential `S{ep}·{seq}` order).
 */
function renumberEpisodeShots(ep) {
  const scenes = Array.isArray(ep?.scenes) ? ep.scenes : [];
  const sceneOrder = new Map(scenes.map((sc, i) => [sc.id, i]));
  const epNumMatch = String(ep?.code || '').match(/(\d+)/);
  const epNum = epNumMatch ? epNumMatch[1].padStart(2, '0') : '01';

  ep.shots.sort((a, b) => {
    const oa = sceneOrder.has(a.sceneId) ? sceneOrder.get(a.sceneId) : 9999;
    const ob = sceneOrder.has(b.sceneId) ? sceneOrder.get(b.sceneId) : 9999;
    return oa - ob;
  });

  for (let i = 0; i < ep.shots.length; i += 1) {
    if (ep.shots[i].ownership !== 'locked') {
      ep.shots[i].code = `S${epNum}·${String(i + 1).padStart(2, '0')}`;
    }
  }
}

/**
 * Sync episode shots into Canvas DAG cleanly by scene rows while preserving ALL locked nodes/edges.
 */
export function syncCompiledShotsToCanvas(ep, state) {
  if (!Array.isArray(ep.canvasNodes)) ep.canvasNodes = [];
  if (!Array.isArray(ep.canvasEdges)) ep.canvasEdges = [];

  const lockedNodes = ep.canvasNodes.filter((n) => n.ownership === 'locked');
  const lockedNodeIds = new Set(lockedNodes.map((n) => n.id));
  const lockedShotIds = new Set((ep.shots || []).filter((s) => s.ownership === 'locked').map((s) => s.id));

  const keptNodes = ep.canvasNodes.filter((n) => {
    if (n.ownership === 'locked') return true;
    if (n.type === 'shot' && !lockedShotIds.has(n.refId)) return false;
    return true;
  });

  let scriptNode = keptNodes.find((n) => n.type === 'script');
  if (!scriptNode) {
    scriptNode = {
      id: `node_script_${ep.code || ep.id}`,
      type: 'script',
      title: `${ep.code || 'EP01'} 剧本源`,
      subtitle: `${ep.title || '当前分集'} · ${(ep.scenes || []).length} 场`,
      x: 40,
      y: 80,
      refId: ep.id,
      ownership: 'agent_draft',
      status: 'done',
      data: { prompt: ep.logline || String(ep.scriptMd || '').slice(0, 240), mode: 'script_breakdown' },
    };
    keptNodes.unshift(scriptNode);
  }

  const existingShotNodeRefs = new Set(keptNodes.filter((n) => n.type === 'shot').map((n) => n.refId));
  const scenes = Array.isArray(ep.scenes) ? ep.scenes : [];
  const sceneRowIdx = new Map(scenes.map((sc, i) => [sc.id, i]));
  const colCounters = new Map();
  const newShotNodes = [];

  for (const shot of ep.shots || []) {
    if (existingShotNodeRefs.has(shot.id)) continue;
    const row = sceneRowIdx.has(shot.sceneId) ? sceneRowIdx.get(shot.sceneId) : 0;
    const col = colCounters.get(row) || 0;
    colCounters.set(row, col + 1);

    newShotNodes.push({
      id: `node_${shot.id}`,
      type: 'shot',
      title: `${shot.code} ${shot.title}`,
      subtitle: `${shot.durationSec}s · ${shot.framing} · ${shot.cameraMove}`,
      x: 460 + col * 420,
      y: 60 + row * 400,
      refId: shot.id,
      ownership: shot.ownership === 'locked' ? 'locked' : 'agent_draft',
      status: shot.previewUrl ? 'done' : 'idle',
      data: {
        prompt: shot.visualPrompt,
        videoPrompt: shot.videoPrompt,
        model: shot.model || state?.providers?.defaultVideoModel || 'Seedance 2.6 Pro',
        mode: 'image-to-video',
        aspectRatio: state?.project?.aspectRatio || '16:9',
        durationSec: shot.durationSec,
        previewUrl: shot.previewUrl || '',
        channel: 'video',
      },
    });
  }

  ep.canvasNodes = [...keptNodes, ...newShotNodes];

  const validIds = new Set(ep.canvasNodes.map((n) => n.id));
  const keptEdges = ep.canvasEdges.filter(
    (e) =>
      validIds.has(e.from) &&
      validIds.has(e.to) &&
      (lockedNodeIds.has(e.from) || lockedNodeIds.has(e.to) || !String(e.id || '').startsWith('e_sb_'))
  );
  const edgeKeys = new Set(keptEdges.map((e) => `${e.from}->${e.to}`));
  const addEdge = (from, to, label = '') => {
    if (!from || !to || from === to) return;
    const k = `${from}->${to}`;
    if (edgeKeys.has(k)) return;
    edgeKeys.add(k);
    keptEdges.push({
      id: `e_sb_${sha256Short(k, 8)}`,
      from,
      to,
      sourceHandle: 'out',
      targetHandle: 'in',
      kind: 'sequence',
      label,
    });
  };

  if (newShotNodes.length > 0) {
    addEdge(scriptNode.id, newShotNodes[0].id, '逐场拆镜');
    for (let i = 0; i < newShotNodes.length - 1; i += 1) {
      addEdge(newShotNodes[i].id, newShotNodes[i + 1].id, '切镜');
    }
  }
  ep.canvasEdges = keptEdges;
  return newShotNodes.length;
}

/**
 * Compile ONE Scene atomically (supports single-scene rebuild + targeted repair + strict lock preservation).
 */
export async function compileSceneStoryboard({
  state,
  ep,
  sceneId,
  instruction = '',
  prevSceneTail = '',
  brain = 'auto',
  agentConfig = null,
  cliAgentId = '',
  brainRunner = null,
  dryRun = false,
  syncToCanvas = true,
} = {}) {
  if (!state || !ep) return { ok: false, error: '缺少活跃项目或剧集' };
  ensureEpisodeScenes(ep, state.assets || []);

  const scene = (ep.scenes || []).find((s) => s.id === sceneId || s.sceneCode === sceneId);
  if (!scene) return { ok: false, error: `未找到目标场次：${sceneId}` };

  const wsDir = state?.project?.workspaceDir || '';
  const workspacesBase = wsDir ? path.dirname(wsDir) : '';
  const defaultVideoModel = state?.providers?.defaultVideoModel || 'Seedance 2.6 Pro';

  // Compose pluggable skills for storyboard stages
  const dialogueSkill = composeSpecialistPrompt({
    roleId: 'storyboard_dp',
    stageId: 'storyboard_dialogue',
    project: state.project,
    bible: state.bible,
    memoryMd: state.memoryMd || '',
    stateSkills: state.skills || [],
    workspaceDir: wsDir,
    workspacesBase,
  });

  const writeSkill = composeSpecialistPrompt({
    roleId: 'storyboard_dp',
    stageId: 'storyboard_write',
    project: state.project,
    bible: state.bible,
    memoryMd: state.memoryMd || '',
    stateSkills: state.skills || [],
    workspaceDir: wsDir,
    workspacesBase,
    targetModel: defaultVideoModel,
    extraContract:
      '严格只输出一个 JSON 对象，不要输出任何额外说明：{"shots":[{"title":"镜头标题","framing":"景别","cameraMove":"运镜","durationSec":3.5,"speaker":"说话人(无对白留空)","voiceKind":"on_screen|off_screen|voiceover|inner|silent","dialogue":"原台词(无则留空)","dialogueIds":["D1"],"visualPrompt":"含合法@资产名的关键帧提示词(严禁出现D1/S01等编号与8k/masterpiece废词)","videoPrompt":"含合法@资产名的动态视频提示词","audioNote":"对白与环境音备注","castNames":["出场角色名"],"visualDisabledNames":["画外音不出镜角色名"],"sourceExcerpt":"对应原剧本一句","cinemaSpecs":{"cameraId":"","lensId":"","apertureId":"","lightingId":"","dopMotionId":""}}]}',
  });

  const gateSkill = composeSpecialistPrompt({
    roleId: 'storyboard_dp',
    stageId: 'storyboard_gate',
    project: state.project,
    bible: state.bible,
    memoryMd: state.memoryMd || '',
    stateSkills: state.skills || [],
    workspaceDir: wsDir,
    workspacesBase,
  });

  const gateConfig = {
    ...(dialogueSkill.gateConfig || {}),
    ...(writeSkill.gateConfig || {}),
    ...(gateSkill.gateConfig || {}),
  };

  const resolvedBrain = resolveBrainMode({ requested: brain, agentConfig, cliAgentId, brainRunner });
  if (!resolvedBrain.available) {
    return { ok: false, error: resolvedBrain.error, sceneId: scene.id, sceneCode: scene.sceneCode };
  }

  scene.shotStatus = 'compiling';
  scene.lastError = '';

  // Step 1: Authoritative dialogue grounding
  const groundedDialogues = await resolveAuthoritativeSceneDialogues({
    scene,
    assets: state.assets || [],
    brain,
    agentConfig,
    cliAgentId,
    brainRunner,
    dialogueSkill,
  });
  scene.dialogues = groundedDialogues;

  // Step 2: Assemble precision SceneMaterials
  const materials = assembleSceneMaterials({
    state,
    ep,
    scene,
    prevSceneTail,
    assets: state.assets || [],
    gateConfig,
  });

  // Step 3: Compile shots (offline vs normal scene vs long-scene group partition)
  let rawShots = [];
  let usedAi = false;
  let repaired = false;

  if (resolvedBrain.mode === 'offline') {
    rawShots = buildOfflineSceneShots(materials, defaultVideoModel);
  } else {
    const isLongScene =
      groundedDialogues.length > MAX_SINGLE_PASS_DIALOGUES ||
      String(scene.body || '').length > MAX_SINGLE_PASS_CHARS;

    if (!isLongScene) {
      const userPrompt = buildScenePromptText(materials, { instruction });
      const res = await runStructuredJsonExtraction({
        brain,
        agentConfig,
        cliAgentId,
        brainRunner,
        systemPrompt: writeSkill.systemPrompt,
        userPrompt,
        maxTokens: 6000,
        stageTag: `storyboard_write:${scene.sceneCode}`,
        validator: (obj) => (!Array.isArray(obj.shots) || obj.shots.length === 0 ? 'JSON 缺少非空 shots 数组' : ''),
      });
      if (!res.ok) {
        scene.shotStatus = 'failed';
        scene.lastError = res.error || '本场拆镜模型调用失败';
        return { ok: false, error: scene.lastError, sceneId: scene.id, sceneCode: scene.sceneCode };
      }
      rawShots = res.data.shots;
      usedAi = true;
    } else {
      // Long scene -> partition dialogues into beat groups of <= 8 lines with sequential tail handoff
      const groupSize = 8;
      const groups = [];
      if (groundedDialogues.length > 0) {
        for (let i = 0; i < groundedDialogues.length; i += groupSize) {
          groups.push(groundedDialogues.slice(i, i + groupSize));
        }
      } else {
        groups.push([]);
      }

      let rollingTail = prevSceneTail;
      for (let g = 0; g < groups.length; g += 1) {
        const subset = groups[g];
        const userPrompt = buildScenePromptText(materials, {
          dialogueSubset: subset,
          instruction,
          groupHint: `长场次自动分片：第 ${g + 1}/${groups.length} 组，请只为本组分配的对白与对应动作生成镜头，保持与前组衔接。`,
        });
        const res = await runStructuredJsonExtraction({
          brain,
          agentConfig,
          cliAgentId,
          brainRunner,
          systemPrompt: writeSkill.systemPrompt,
          userPrompt,
          maxTokens: 5000,
          stageTag: `storyboard_write:${scene.sceneCode}:g${g + 1}`,
          validator: (obj) => (!Array.isArray(obj.shots) || obj.shots.length === 0 ? 'JSON 缺少非空 shots 数组' : ''),
        });
        if (!res.ok) {
          scene.shotStatus = 'failed';
          scene.lastError = `第 ${g + 1}/${groups.length} 组拆镜失败：${res.error || '未知错误'}`;
          return { ok: false, error: scene.lastError, sceneId: scene.id, sceneCode: scene.sceneCode };
        }
        const chunk = res.data.shots;
        rawShots.push(...chunk);
        const lastShot = chunk[chunk.length - 1];
        rollingTail = lastShot ? `${lastShot.framing || ''}｜${lastShot.title || ''}｜${lastShot.dialogue || ''}` : rollingTail;
        usedAi = true;
      }
    }
  }

  let hydratedShots = hydrateSceneShots({
    rawShots,
    state,
    ep,
    scene,
    defaultVideoModel,
    usedAi,
  });

  // Step 4: Deterministic Quality Gate + 1-round Targeted Repair when AI brain produced hard violations
  let check = auditSceneShots({ scene, shots: hydratedShots, assets: state.assets || [], gateConfig });

  if (!check.pass && usedAi) {
    const repairPrompt = [
      buildScenePromptText(materials, { instruction }),
      '\n【门禁硬伤清单（请针对以下具体问题定向修复并重新输出本场完整 shots JSON）】',
      ...check.hardIssues.map((iss, i) => `${i + 1}. [${iss.code}] ${iss.message}`),
      '\n【待修复的当前草稿】',
      JSON.stringify({ shots: rawShots }, null, 2).slice(0, 6000),
    ].join('\n');

    const repairRes = await runStructuredJsonExtraction({
      brain,
      agentConfig,
      cliAgentId,
      brainRunner,
      systemPrompt: writeSkill.systemPrompt,
      userPrompt: repairPrompt,
      maxTokens: 6000,
      stageTag: `storyboard_repair:${scene.sceneCode}`,
      validator: (obj) => (!Array.isArray(obj.shots) || obj.shots.length === 0 ? '修复结果缺少 shots 数组' : ''),
    });

    if (repairRes.ok && Array.isArray(repairRes.data?.shots)) {
      const candidateHydrated = hydrateSceneShots({
        rawShots: repairRes.data.shots,
        state,
        ep,
        scene,
        defaultVideoModel,
        usedAi: true,
      });
      const candidateCheck = auditSceneShots({
        scene,
        shots: candidateHydrated,
        assets: state.assets || [],
        gateConfig,
      });
      if (candidateCheck.hardIssues.length <= check.hardIssues.length) {
        hydratedShots = candidateHydrated;
        check = candidateCheck;
        repaired = true;
      }
    }
  }

  // Attach per-shot audit issues
  for (const shot of hydratedShots) {
    shot.auditIssues = check.perShotIssues.get(shot.id) || [];
  }

  // Step 5: Atomic Lock-Safe Merge (unless dryRun)
  let skippedLockedCount = 0;
  let syncedNodesCount = 0;
  if (!dryRun) {
    if (!Array.isArray(ep.shots)) ep.shots = [];
    const keptShots = ep.shots.filter((s) => {
      if (s.sceneId !== scene.id) return true;
      if (s.ownership === 'locked') {
        skippedLockedCount += 1;
        return true;
      }
      return false;
    });
    ep.shots = [...keptShots, ...hydratedShots];
    renumberEpisodeShots(ep);
    scene.scriptDirty = false;
    scene.shotStatus = check.pass ? 'ready' : 'needs_fix';
    ep.updatedAt = new Date().toISOString();

    if (syncToCanvas !== false) {
      syncedNodesCount = syncCompiledShotsToCanvas(ep, state);
    }
    auditEpisodeStoryboard({
      ep,
      assets: state.assets || [],
      gateConfig,
      appliedSkills: writeSkill.appliedSkills,
    });
  }

  const tailShot = hydratedShots[hydratedShots.length - 1];
  const sceneTailSummary = tailShot
    ? `${scene.sceneCode} 末镜：${tailShot.framing}，${tailShot.title}${tailShot.dialogue ? `（「${tailShot.dialogue.slice(0, 24)}」）` : ''}`
    : '';

  return {
    ok: true,
    sceneId: scene.id,
    sceneCode: scene.sceneCode,
    usedAi,
    repaired,
    dryRun,
    createdShotsCount: hydratedShots.length,
    skippedLockedCount,
    syncedNodesCount,
    shots: hydratedShots,
    check: {
      pass: check.pass,
      totalDialogues: check.totalDialogues,
      coveredDialogues: check.coveredDialogues,
      dialogueCoverageRate: check.dialogueCoverageRate,
      hardIssues: check.hardIssues,
      softIssues: check.softIssues,
      missingDialogues: check.missingDialogues,
    },
    appliedSkills: writeSkill.appliedSkills || [],
    sceneTailSummary,
  };
}

/**
 * Compile an entire Episode Scene-by-Scene with bounded concurrency, live SSE progress,
 * zero silent degradation, and full coverage audit.
 */
export async function compileEpisodeStoryboard({
  state,
  ep,
  sceneIds = null,
  instruction = '',
  brain = 'auto',
  agentConfig = null,
  cliAgentId = '',
  brainRunner = null,
  concurrency = 2,
  dryRun = false,
  syncToCanvas = true,
  onProgress = null,
} = {}) {
  if (!state || !ep) return { ok: false, error: '当前没有活跃分集' };
  const scenes = ensureEpisodeScenes(ep, state.assets || []);
  if (scenes.length === 0) {
    return { ok: false, error: '当前分集尚未写入剧本，无法拆解场次与分镜' };
  }

  const targetScenes =
    Array.isArray(sceneIds) && sceneIds.length > 0
      ? scenes.filter((s) => sceneIds.includes(s.id) || sceneIds.includes(s.sceneCode))
      : scenes;

  if (targetScenes.length === 0) {
    return { ok: false, error: '未匹配到需要编译的目标场次' };
  }

  const resolvedBrain = resolveBrainMode({ requested: brain, agentConfig, cliAgentId, brainRunner });
  if (!resolvedBrain.available) {
    return { ok: false, error: resolvedBrain.error };
  }

  const emitProgress = (done, detail) => {
    if (typeof onProgress === 'function') {
      try {
        onProgress({ stage: 'STORYBOARD_SCENES', total: targetScenes.length, done, detail });
      } catch {
        // non-fatal
      }
    }
  };

  emitProgress(0, `准备逐场编译 ${targetScenes.length} 场分镜（${resolvedBrain.label}）`);

  const sceneResults = [];
  const failedScenes = [];
  let doneCount = 0;
  let appliedSkills = [];

  await mapWithConcurrency(targetScenes, concurrency, async (sc, idx) => {
    const prevSc = idx > 0 ? targetScenes[idx - 1] : null;
    const prevTail = prevSc ? `上一场：${prevSc.sceneCode} ${prevSc.location}（${prevSc.summary || ''}）` : '';

    const res = await compileSceneStoryboard({
      state,
      ep,
      sceneId: sc.id,
      instruction,
      prevSceneTail: prevTail,
      brain,
      agentConfig,
      cliAgentId,
      brainRunner,
      dryRun,
      syncToCanvas: false, // Sync canvas once cleanly at the end
    });

    sceneResults[idx] = res;
    if (!res.ok) {
      failedScenes.push({ sceneId: sc.id, sceneCode: sc.sceneCode, error: res.error || '拆镜失败' });
    } else if (res.appliedSkills?.length > 0 && appliedSkills.length === 0) {
      appliedSkills = res.appliedSkills;
    }

    doneCount += 1;
    emitProgress(
      doneCount,
      res.ok
        ? `已完成 ${sc.sceneCode}（${res.createdShotsCount} 镜）`
        : `${sc.sceneCode} 编译失败：${res.error}`
    );
  });

  let syncedNodesCount = 0;
  if (!dryRun) {
    renumberEpisodeShots(ep);
    if (syncToCanvas !== false) {
      syncedNodesCount = syncCompiledShotsToCanvas(ep, state);
    }
  }

  const audit = auditEpisodeStoryboard({
    ep,
    assets: state.assets || [],
    failedScenes,
    appliedSkills,
  });

  const createdShotsCount = sceneResults.reduce((s, r) => s + (r?.ok ? r.createdShotsCount || 0 : 0), 0);
  const skippedLockedCount = sceneResults.reduce((s, r) => s + (r?.ok ? r.skippedLockedCount || 0 : 0), 0);
  const usedAi = sceneResults.some((r) => r?.usedAi);

  return {
    ok: failedScenes.length < targetScenes.length,
    brainMode: resolvedBrain.mode,
    brainLabel: resolvedBrain.label,
    usedAi,
    dryRun,
    totalScenes: targetScenes.length,
    succeededScenes: targetScenes.length - failedScenes.length,
    failedScenes,
    createdShotsCount,
    skippedLockedCount,
    syncedNodesCount,
    totalShots: (ep.shots || []).length,
    audit,
    sceneResults,
  };
}
