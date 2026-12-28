/**
 * OpenStudio — Deterministic Storyboard Quality Checker & Cinema Specs Normalizer (`server/storyboardChecker.mjs`)
 *
 * Pure deterministic, zero-LLM quality gate shared by:
 *   - `server/storyboardCompiler.mjs` (post-compile gate & targeted repair trigger)
 *   - MCP tool `storyboard_audit_episode` (instant zero-cost self-audit for external Agents)
 *   - UI Storyboard Audit Bar (`台词覆盖率 / 硬伤 / 软建议`)
 *
 * All threshold knobs (`chars_per_sec`, `rate_tolerance`, `min_seg_sec`, `max_same_framing`)
 * can be overridden dynamically by user-mounted `SKILL.md` frontmatter `gates:`.
 *
 * Zero third-party dependencies. Pure Node 22 ESM.
 */

import { normalizeEntityKey } from './sceneModel.mjs';
import { checkSceneSpatialContinuity } from './spatialTracker.mjs';

export const VALID_CAMERA_IDS = new Set([
  'arri_alexa_35',
  'kodak_500t',
  'red_vraptor',
  'imax_65mm',
  'sony_venice_2',
  'vintage_ccd',
]);

export const VALID_LENS_IDS = new Set(['16mm', '24mm', '35mm', '50mm', '85mm', '135mm']);
export const VALID_APERTURE_IDS = new Set(['f/1.4', 'f/1.8', 'f/2.8', 'f/4.0', 'f/8.0']);
export const VALID_LIGHTING_IDS = new Set([
  'sodium_rain',
  'rembrandt',
  'natural_soft',
  'rim_silhouette',
  'cyber_contrast',
  'overcast_cool',
]);
export const VALID_DOP_MOTION_IDS = new Set([
  'dolly_in',
  'pull_out',
  'dolly_zoom',
  'orbit',
  'fpv',
  'crane_up',
  'truck',
  'handheld',
  'whip_pan',
  'bullet_time',
  'tilt_up',
  'static',
]);

const INTERNAL_CODE_LEAK_RE = /(?<![A-Za-z0-9_])(?:(?:NORTH|SOUTH|EAST|WEST)-(?:LEFT|RIGHT)|\[?D[1-9]\d?\]?(?=\s*[：:｜|])|S0?\d+·\d+)(?![A-Za-z0-9_])/g;
const LOW_SIGNAL_BUZZWORDS_RE = /\b(?:8k|4k|masterpiece|ultra\s*detailed|best\s*quality|trending\s*on\s*artstation|award\s*winning)\b[，,\s]*/gi;
const MENTION_RE = /@([^\s@，。！？、；：""''（）()【】\[\],.!?;:<>]+)/g;

function normalizeDialogueCompare(text) {
  return String(text || '')
    .replace(/[\s，。！？、；：""''「」『』（）()【】\[\]…—\-.,!?;:'"]/g, '')
    .toLowerCase();
}

function normalizeFramingBucket(framing) {
  const s = String(framing || '').toLowerCase();
  if (/大特写|特写|close[- ]?up|ecu|cu/.test(s)) return 'closeup';
  if (/近景|mcu/.test(s)) return 'medium_close';
  if (/中景|过肩|ots|medium|ms/.test(s)) return 'medium';
  if (/全景|远景|建立|定场|wide|est|ws/.test(s)) return 'wide';
  return s.slice(0, 8) || 'medium';
}

/**
 * Strip leaked internal dialogue/coordinate tags and low-signal AI buzzwords from prompts.
 */
export function sanitizeShotPromptText(text) {
  return String(text || '')
    .replace(INTERNAL_CODE_LEAK_RE, '')
    .replace(LOW_SIGNAL_BUZZWORDS_RE, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[,，、\s]+|[,，、\s]+$/g, '')
    .trim();
}

/**
 * Normalize & infer valid Cinema Studio `cinemaSpecs` from raw model output + framing/cameraMove/scene context.
 */
export function normalizeCinemaSpecs(rawSpecs = {}, { framing = '', cameraMove = '', scene = null } = {}) {
  const spec = rawSpecs && typeof rawSpecs === 'object' ? rawSpecs : {};
  const issues = [];

  // Camera body
  let cameraId = String(spec.cameraId || '').trim();
  if (cameraId && !VALID_CAMERA_IDS.has(cameraId)) {
    issues.push({ code: 'E_CINEMA_INVALID', severity: 'soft', message: `未知机身预设 ${cameraId}，已自动规范` });
    cameraId = '';
  }
  if (!cameraId) {
    cameraId = scene?.timeOfDay === '夜' ? 'sony_venice_2' : 'arri_alexa_35';
  }

  // Lens
  let lensId = String(spec.lensId || '').trim();
  if (lensId && !VALID_LENS_IDS.has(lensId)) {
    issues.push({ code: 'E_CINEMA_INVALID', severity: 'soft', message: `未知焦段预设 ${lensId}，已自动规范` });
    lensId = '';
  }
  if (!lensId) {
    const f = String(framing || '');
    if (/特写|close/i.test(f)) lensId = '85mm';
    else if (/近景/i.test(f)) lensId = '50mm';
    else if (/全景|远景|建立|wide/i.test(f)) lensId = '24mm';
    else lensId = '35mm';
  }

  // Aperture
  let apertureId = String(spec.apertureId || '').trim();
  if (apertureId && !VALID_APERTURE_IDS.has(apertureId)) {
    apertureId = apertureId.startsWith('f') && !apertureId.includes('/') ? apertureId.replace(/^f/i, 'f/') : '';
  }
  if (!VALID_APERTURE_IDS.has(apertureId)) {
    apertureId = lensId === '85mm' || lensId === '135mm' ? 'f/1.4' : lensId === '24mm' || lensId === '16mm' ? 'f/4.0' : 'f/1.8';
  }

  // Lighting mood
  let lightingId = String(spec.lightingId || '').trim();
  if (lightingId && !VALID_LIGHTING_IDS.has(lightingId)) {
    lightingId = '';
  }
  if (!lightingId) {
    const combined = `${scene?.timeOfDay || ''} ${scene?.vfx || ''} ${scene?.heading || ''}`;
    if (/雨|夜/.test(combined)) lightingId = 'sodium_rain';
    else if (/霓虹|赛博/.test(combined)) lightingId = 'cyber_contrast';
    else if (/黄昏|逆光/.test(combined)) lightingId = 'rim_silhouette';
    else if (/阴/.test(combined)) lightingId = 'overcast_cool';
    else lightingId = 'natural_soft';
  }

  // DoP motion card
  let dopMotionId = String(spec.dopMotionId || '').trim();
  if (dopMotionId && !VALID_DOP_MOTION_IDS.has(dopMotionId)) {
    dopMotionId = '';
  }
  if (!dopMotionId) {
    const mv = String(cameraMove || '').toLowerCase();
    if (/拉远|pull/.test(mv)) dopMotionId = 'pull_out';
    else if (/希区柯克|变焦|dolly.?zoom/.test(mv)) dopMotionId = 'dolly_zoom';
    else if (/环绕|orbit/.test(mv)) dopMotionId = 'orbit';
    else if (/跟拍|横移|track|truck/.test(mv)) dopMotionId = 'truck';
    else if (/手持|handheld/.test(mv)) dopMotionId = 'handheld';
    else if (/甩镜|whip/.test(mv)) dopMotionId = 'whip_pan';
    else if (/升|crane/.test(mv)) dopMotionId = 'crane_up';
    else if (/仰|tilt/.test(mv)) dopMotionId = 'tilt_up';
    else if (/固定|static/.test(mv)) dopMotionId = 'static';
    else dopMotionId = 'dolly_in';
  }

  return {
    cinemaSpecs: { cameraId, lensId, apertureId, lightingId, dopMotionId },
    issues,
  };
}

/**
 * Estimate minimum natural speaking duration in seconds for a line of dialogue.
 */
export function estimateDialogueSeconds(text, charsPerSec = 3.8) {
  const clean = normalizeDialogueCompare(text);
  if (!clean) return 0;
  const isMostlyLatin = /^[a-z0-9]+$/i.test(clean);
  if (isMostlyLatin) {
    const words = String(text || '').trim().split(/\s+/).filter(Boolean).length;
    return Number((words / 2.6 + 0.6).toFixed(2));
  }
  return Number((clean.length / Math.max(2.0, charsPerSec) + 0.6).toFixed(2));
}

/**
 * Audit all shots belonging to a single Scene against authoritative dialogues, assets, and pacing rules.
 * Returns deterministic hardIssues, softIssues, perShotIssues map, and missingDialogues.
 */
export function auditSceneShots({
  scene,
  shots = [],
  assets = [],
  gateConfig = {},
} = {}) {
  const charsPerSec = Number(gateConfig.chars_per_sec) || 3.8;
  const rateTolerance = Number(gateConfig.rate_tolerance) || 1.4;
  const minSegSec = Number(gateConfig.min_seg_sec) || 2.0;
  const maxSameFraming = Math.max(2, Number(gateConfig.max_same_framing) || 3);

  const baselineDialogues = Array.isArray(scene?.dialogues) ? scene.dialogues : [];
  const assetList = Array.isArray(assets) ? assets : [];

  // Build known asset surface whitelist (canonical + aliases)
  const knownSurfaces = new Map();
  for (const a of assetList) {
    if (!a?.name) continue;
    knownSurfaces.set(normalizeEntityKey(a.name), a);
    for (const al of a.aliases || []) {
      const k = normalizeEntityKey(al);
      if (k && !knownSurfaces.has(k)) knownSurfaces.set(k, a);
    }
  }

  const hardIssues = [];
  const softIssues = [];
  const perShotIssues = new Map(); // shotId -> ShotAuditIssue[]
  const addShotIssue = (shotId, issue) => {
    const list = perShotIssues.get(shotId) || [];
    list.push(issue);
    perShotIssues.set(shotId, list);
    if (issue.severity === 'hard') hardIssues.push({ ...issue, shotId });
    else softIssues.push({ ...issue, shotId });
  };

  // Track which baseline dialogues are covered
  const coveredDialogueIds = new Set();
  const baselineById = new Map(baselineDialogues.map((d) => [d.id, d]));

  // Check each shot
  let consecutiveShortCount = 0;
  let lastFramingBucket = '';
  let sameFramingRun = 0;

  for (const shot of shots) {
    const sid = shot.id || shot.code || 'shot';
    const dur = Number(shot.durationSec || 0);
    const shotNormDlg = normalizeDialogueCompare(shot.dialogue);

    // 1) Dialogue coverage & speaker/voice checks
    const declaredIds = Array.isArray(shot.dialogueIds) ? shot.dialogueIds : [];
    for (const did of declaredIds) {
      const base = baselineById.get(did);
      if (!base) continue;
      coveredDialogueIds.add(did);

      if (base.speaker && shot.speaker && normalizeEntityKey(base.speaker) !== normalizeEntityKey(shot.speaker)) {
        addShotIssue(sid, {
          code: 'E_DIAL_SPEAKER',
          severity: 'hard',
          dialogueId: did,
          message: `对白 ${did} 说话人不一致：原剧本为「${base.speaker}」，分镜写成「${shot.speaker}」`,
        });
      }

      if (
        (base.voiceKind === 'voiceover' || base.voiceKind === 'inner' || base.voiceKind === 'off_screen') &&
        shot.lipSync === true &&
        (!Array.isArray(shot.visualDisabledAssetIds) ||
          (base.speakerAssetId && !shot.visualDisabledAssetIds.includes(base.speakerAssetId)))
      ) {
        addShotIssue(sid, {
          code: 'E_DIAL_VOICE',
          severity: 'hard',
          dialogueId: did,
          message: `对白 ${did} 为${base.voiceKind === 'inner' ? '内心独白' : '画外音/旁白'}，不应开启出镜对口型`,
        });
      }
    }

    // Also match baseline dialogues by normalized text inclusion (in case shot didn't populate dialogueIds)
    if (shotNormDlg) {
      for (const base of baselineDialogues) {
        if (coveredDialogueIds.has(base.id)) continue;
        const baseNorm = normalizeDialogueCompare(base.text);
        if (baseNorm.length >= 2 && (shotNormDlg.includes(baseNorm) || baseNorm.includes(shotNormDlg))) {
          coveredDialogueIds.add(base.id);
        }
      }
    }

    // 2) Speaking rate check (can the actor actually say this line within durationSec?)
    if (shotNormDlg) {
      const neededSec = estimateDialogueSeconds(shot.dialogue, charsPerSec);
      if (dur > 0 && neededSec > dur * rateTolerance) {
        addShotIssue(sid, {
          code: 'E_DIAL_RATE',
          severity: 'hard',
          message: `台词偏长（预估需 ${neededSec}s），当前镜头仅 ${dur}s 说不完，请拉长时长或拆镜`,
        });
      }
    }

    // 3) Unknown @Asset mentions check (only when project actually has assets)
    if (knownSurfaces.size > 0) {
      const combinedPrompt = `${shot.visualPrompt || ''}\n${shot.videoPrompt || ''}`;
      MENTION_RE.lastIndex = 0;
      let m;
      const unknownFound = new Set();
      while ((m = MENTION_RE.exec(combinedPrompt)) !== null) {
        const rawMention = String(m[1] || '').trim();
        const norm = normalizeEntityKey(rawMention);
        if (norm && !knownSurfaces.has(norm) && !unknownFound.has(rawMention)) {
          unknownFound.add(rawMention);
          addShotIssue(sid, {
            code: 'E_ASSET_UNKNOWN',
            severity: 'hard',
            message: `提示词引用了资产库中不存在的实体 @${rawMention}`,
          });
        }
      }
    }

    // 4) Internal code leak check
    const combinedPrompt = `${shot.visualPrompt || ''} ${shot.videoPrompt || ''}`;
    INTERNAL_CODE_LEAK_RE.lastIndex = 0;
    const leak = combinedPrompt.match(INTERNAL_CODE_LEAK_RE);
    if (leak && leak.length > 0) {
      addShotIssue(sid, {
        code: 'E_CODE_LEAK',
        severity: 'hard',
        message: `分镜提示词泄漏了内部编号/坐标代号：${[...new Set(leak)].join('、')}`,
      });
    }

    // 5) Soft: multi-speaker dialogue crammed into a single shot
    const distinctSpeakers = new Set();
    for (const did of declaredIds) {
      const base = baselineById.get(did);
      if (base?.speaker) distinctSpeakers.add(normalizeEntityKey(base.speaker));
    }
    if (distinctSpeakers.size >= 2) {
      addShotIssue(sid, {
        code: 'E_SEG_MULTI_SPEAKER',
        severity: 'soft',
        message: `单镜塞入了 ${distinctSpeakers.size} 名说话人的来回对白，视频模型容易张冠李戴，建议拆成正反打`,
      });
    }

    // 6) Soft: fragmented short cuts
    if (dur > 0 && dur < minSegSec) {
      consecutiveShortCount += 1;
      if (consecutiveShortCount >= 2) {
        addShotIssue(sid, {
          code: 'E_SEG_FRAGMENTED',
          severity: 'soft',
          message: `连续出现 ${consecutiveShortCount} 个短于 ${minSegSec}s 的过碎镜头，建议合并节奏`,
        });
      }
    } else {
      consecutiveShortCount = 0;
    }

    // 7) Soft: flat repeated framing
    const bucket = normalizeFramingBucket(shot.framing);
    if (bucket === lastFramingBucket) {
      sameFramingRun += 1;
      if (sameFramingRun >= maxSameFraming) {
        addShotIssue(sid, {
          code: 'E_FRAMING_FLAT',
          severity: 'soft',
          message: `已连续 ${sameFramingRun} 镜使用相同景别（${shot.framing}），建议交替切景别拉开层次`,
        });
      }
    } else {
      lastFramingBucket = bucket;
      sameFramingRun = 1;
    }
  }

  // 8) Deterministic 180° spatial axis continuity check (E_SPATIAL soft issue)
  for (const spIssue of checkSceneSpatialContinuity({ shots, assets: assetList })) {
    addShotIssue(spIssue.shotId, {
      code: spIssue.code,
      severity: spIssue.severity,
      message: spIssue.message,
    });
  }

  // 9) Missing baseline dialogues -> hard issue!
  const missingDialogues = [];
  for (const base of baselineDialogues) {
    if (!coveredDialogueIds.has(base.id)) {
      missingDialogues.push({
        sceneId: scene?.id || '',
        sceneCode: scene?.sceneCode || '',
        dialogueId: base.id,
        speaker: base.speaker,
        text: base.text,
      });
      hardIssues.push({
        code: 'E_DIAL_MISS',
        severity: 'hard',
        dialogueId: base.id,
        message: `漏拍原剧本对白 ${base.id}（${base.speaker}：「${base.text.slice(0, 28)}」）`,
      });
    }
  }

  const totalDialogues = baselineDialogues.length;
  const coveredCount = totalDialogues - missingDialogues.length;

  return {
    pass: hardIssues.length === 0,
    totalDialogues,
    coveredDialogues: coveredCount,
    dialogueCoverageRate: totalDialogues > 0 ? Number((coveredCount / totalDialogues).toFixed(4)) : 1,
    missingDialogues,
    hardIssues,
    softIssues,
    perShotIssues,
  };
}

/**
 * Full-episode zero-cost deterministic audit across all scenes & shots.
 */
export function auditEpisodeStoryboard({ ep, assets = [], gateConfig = {}, failedScenes = [], appliedSkills = [] } = {}) {
  const scenes = Array.isArray(ep?.scenes) ? ep.scenes : [];
  const shots = Array.isArray(ep?.shots) ? ep.shots : [];

  let totalDialogues = 0;
  let coveredDialogues = 0;
  let hardIssueCount = 0;
  let softIssueCount = 0;
  const missingDialogues = [];

  for (const sc of scenes) {
    const scShots = shots.filter((s) => s.sceneId === sc.id);
    const res = auditSceneShots({ scene: sc, shots: scShots, assets, gateConfig });
    totalDialogues += res.totalDialogues;
    coveredDialogues += res.coveredDialogues;
    hardIssueCount += res.hardIssues.length;
    softIssueCount += res.softIssues.length;
    missingDialogues.push(...res.missingDialogues);

    for (const shot of scShots) {
      shot.auditIssues = res.perShotIssues.get(shot.id) || [];
    }
    if (sc.shotStatus !== 'failed') {
      sc.shotStatus = scShots.length === 0 ? 'empty' : res.hardIssues.length > 0 ? 'needs_fix' : 'ready';
    }
  }

  const estimatedTotalSec = Number(
    shots.reduce((sum, s) => sum + (Number(s.durationSec) || 0), 0).toFixed(1)
  );

  const audit = {
    checkedAt: new Date().toISOString(),
    totalDialogues,
    coveredDialogues,
    dialogueCoverageRate: totalDialogues > 0 ? Number((coveredDialogues / totalDialogues).toFixed(4)) : 1,
    missingDialogues,
    hardIssueCount,
    softIssueCount,
    failedScenes: Array.isArray(failedScenes) ? failedScenes : [],
    estimatedTotalSec,
    appliedSkills: (appliedSkills || []).map((s) => ({
      name: s.name,
      title: s.title,
      kind: s.kind,
      source: s.source,
    })),
  };

  if (ep && typeof ep === 'object') {
    ep.storyboardAudit = audit;
  }
  return audit;
}
