/**
 * Auteur 3.0 — Industrial Multimodal Storyboard Shot-Group Protocol (`storyboardProtocol.mjs`)
 *
 * Universal structured shot-group protocol for ALL AIGC video/visual formats:
 *   - Short Drama / Motion Comic (短剧 / 漫剧)
 *   - Cinema / TV Series (影视长剧)
 *   - 15s Commercial / Product Ad (商业宣传片)
 *   - Music Video (MV) & Short Film (短片)
 *
 * Guarantees 100% schema & compilation parity across:
 *   - Human Director Deck UI (`StoryboardStudio.tsx`)
 *   - List / Outline View
 *   - Infinite Canvas DAG (`ep.canvasNodes` / `ep.canvasEdges`)
 *   - Built-in Agent, External MCP (Claude Code / Codex / AGY / Cursor), and CLI
 *
 * Zero third-party dependencies. Pure Node 22 ESM.
 */

export const INGREDIENT_KINDS = Object.freeze([
  'character',
  'product',
  'scene',
  'prop',
  'voiceover',
  'continuity',
  'blocking_frame',
]);

export const FACING_DIRECTIONS = Object.freeze(['left', 'right', 'front', 'back']);

export const CONTINUITY_MODES = Object.freeze(['none', 'prev_tail_frame', 'blocking_frame']);

export const STYLE_PRESETS = Object.freeze([
  '电影超写实',
  '35mm 胶片',
  '国风漫剧',
  '商业微距',
  '赛博霓虹',
  '纪录片自然光',
]);

export const MULTIMODAL_QUOTA_LIMITS = Object.freeze({
  maxImages: 16,
  maxVideos: 6,
  maxAudios: 6,
});

const VOICEOVER_NAME_RE = /^(旁白|画外音|解说|内心独白|独白|画外|voiceover|narrator|vo)$/i;
const VIDEO_EXT_RE = /\.(mp4|mov|webm|mkv|m4v)(\?|#|$)/i;
const AUDIO_EXT_RE = /\.(mp3|wav|m4a|aac|ogg|flac)(\?|#|$)/i;

// =========================================================================
// Internal Utility Helpers
// =========================================================================

function round1(n) {
  return Math.round(n * 10) / 10;
}

function clamp(val, min, max, fallback) {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function stripAtPrefix(name) {
  return String(name ?? '').trim().replace(/^@+/, '').trim();
}

function formatAtMention(name) {
  const clean = stripAtPrefix(name);
  return clean ? `@${clean}` : '';
}

function sanitizeKey(str) {
  return String(str ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32) || 'item';
}

function normalizeIngredientKind(rawKind) {
  const k = String(rawKind ?? '').trim().toLowerCase();
  if (INGREDIENT_KINDS.includes(k)) return k;
  if (k === 'voice' || k === 'audio' || k === 'narrator' || k === 'vo') return 'voiceover';
  if (k === 'location' || k === 'background' || k === 'env' || k === 'environment') return 'scene';
  if (k === 'object' || k === 'item') return 'prop';
  if (k === 'tail_frame' || k === 'prev_tail_frame') return 'continuity';
  if (k === 'blocking' || k === 'stage' || k === 'layout') return 'blocking_frame';
  return 'character';
}

function normalizeFacing(rawFacing) {
  const f = String(rawFacing ?? '').trim().toLowerCase();
  if (FACING_DIRECTIONS.includes(f)) return f;
  if (f === '左' || f === 'l') return 'left';
  if (f === '右' || f === 'r') return 'right';
  if (f === '背' || f === '后' || f === 'away') return 'back';
  return 'front';
}

function isVideoUrl(url) {
  const s = String(url ?? '').trim();
  if (!s) return false;
  return VIDEO_EXT_RE.test(s) || s.startsWith('data:video/');
}

function isAudioUrl(url) {
  const s = String(url ?? '').trim();
  if (!s) return false;
  return AUDIO_EXT_RE.test(s) || s.startsWith('data:audio/');
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function textMentionsName(corpus, name) {
  const clean = stripAtPrefix(name);
  if (!clean || !corpus) return false;
  // Exact @name mention (case-insensitive)
  const lowerCorpus = corpus.toLowerCase();
  const lowerName = clean.toLowerCase();
  if (lowerCorpus.includes(`@${lowerName}`)) return true;

  // For short ASCII names (<= 2 chars), require word boundary to avoid false positives
  if (/^[a-z0-9_-]{1,2}$/i.test(clean)) {
    const re = new RegExp(`(^|[^a-z0-9_])${escapeRegExp(clean)}([^a-z0-9_]|$)`, 'i');
    return re.test(corpus);
  }
  return lowerCorpus.includes(lowerName);
}

function findPrevShotInList(shot, allShots) {
  if (!shot || !Array.isArray(allShots) || allShots.length === 0) return null;
  const idx = allShots.findIndex((s) => s && (s.id === shot.id || (shot.code && s.code === shot.code)));
  if (idx > 0) return allShots[idx - 1];
  return null;
}

function resolveShotPreviewUrl(shot) {
  if (!shot) return '';
  if (shot.previewUrl) return String(shot.previewUrl);
  const takes = shot.directorDeck?.takes;
  if (Array.isArray(takes) && takes.length > 0) {
    const selected = takes.find((t) => t?.selected && t?.previewUrl) || takes[takes.length - 1];
    if (selected?.previewUrl) return String(selected.previewUrl);
  }
  return '';
}

function findAssetMatch(assets, { assetId, name, kind } = {}) {
  const list = Array.isArray(assets) ? assets : [];
  if (assetId) {
    const byId = list.find((a) => a && a.id === assetId);
    if (byId) return byId;
  }
  const cleanName = stripAtPrefix(name).toLowerCase();
  if (!cleanName) return null;
  if (kind) {
    const normalizedKind = normalizeIngredientKind(kind);
    const exactKindMatch = list.find(
      (a) => a && stripAtPrefix(a.name).toLowerCase() === cleanName && normalizeIngredientKind(a.kind) === normalizedKind
    );
    if (exactKindMatch) return exactKindMatch;
  }
  return list.find((a) => a && stripAtPrefix(a.name).toLowerCase() === cleanName) || null;
}

function detectCoordScale(markers, camera) {
  let maxVal = 0;
  for (const m of markers || []) {
    if (!m) continue;
    const x = Number(m.x);
    const y = Number(m.y);
    if (Number.isFinite(x)) maxVal = Math.max(maxVal, Math.abs(x));
    if (Number.isFinite(y)) maxVal = Math.max(maxVal, Math.abs(y));
  }
  if (camera) {
    const cx = Number(camera.x);
    const cy = Number(camera.y);
    if (Number.isFinite(cx)) maxVal = Math.max(maxVal, Math.abs(cx));
    if (Number.isFinite(cy)) maxVal = Math.max(maxVal, Math.abs(cy));
  }
  return maxVal > 1.05 ? 100 : 1;
}

// =========================================================================
// 1. 2D Blocking Board -> Natural Cinematic Chinese Prose Compiler
// =========================================================================

/**
 * Compile natural, cinematic Chinese opening-blocking prose from 2D stage markers & camera.
 * Supports both normalized (0..1) and percentage (0..100) coordinate systems automatically.
 *
 * @param {Array<{ id?: string, assetId?: string, label: string, kind?: string, x: number, y: number, facing?: 'left'|'right'|'front'|'back' }>} markers
 * @param {{ x?: number, y?: number, angle?: number, lens?: string } | null} camera
 * @returns {string}
 */
export function compileBlockingProseFromMarkers(markers = [], camera = null) {
  const validMarkers = Array.isArray(markers)
    ? markers.filter((m) => m && stripAtPrefix(m.label))
    : [];

  if (validMarkers.length === 0 && !camera) {
    return '';
  }

  const scale = detectCoordScale(validMarkers, camera);
  const norm = (val, fallback) => clamp(Number(val) / scale, 0, 1, fallback);

  const camX = camera && camera.x !== undefined ? norm(camera.x, 0.5) : 0.5;
  const camY = camera && camera.y !== undefined ? norm(camera.y, 0.88) : 0.88;
  const cameraAtBottom = camY >= 0.45;

  const horizontalZone = (nx) => {
    if (nx < 0.27) return '画左';
    if (nx < 0.43) return '居中偏左';
    if (nx <= 0.57) return '画面居中';
    if (nx <= 0.73) return '居中偏右';
    return '画右';
  };

  const depthZone = (ny) => {
    // Distance from camera along depth axis: 0 = closest foreground, 1 = deepest background
    const depth = cameraAtBottom ? 1 - ny : ny;
    if (depth < 0.34) return '前景';
    if (depth < 0.67) return '中景';
    return '纵深背景';
  };

  const facingLabel = (facing) => {
    switch (normalizeFacing(facing)) {
      case 'left':
        return '面朝画左';
      case 'right':
        return '面朝画右';
      case 'back':
        return '背对镜头';
      case 'front':
      default:
        return '面向镜头';
    }
  };

  // Sort markers from foreground to background, then left to right
  const positioned = validMarkers
    .map((m) => {
      const nx = norm(m.x, 0.5);
      const ny = norm(m.y, 0.5);
      const depth = cameraAtBottom ? 1 - ny : ny;
      return {
        label: stripAtPrefix(m.label),
        kind: normalizeIngredientKind(m.kind || 'character'),
        nx,
        ny,
        depth,
        facing: m.facing ? normalizeFacing(m.facing) : null,
      };
    })
    .sort((a, b) => {
      const depthDiff = Math.round(a.depth * 3) - Math.round(b.depth * 3);
      if (depthDiff !== 0) return depthDiff;
      return a.nx - b.nx;
    });

  const markerPhrases = positioned.map((m) => {
    const pos = `${horizontalZone(m.nx)}${depthZone(m.ny)}`;
    const mention = formatAtMention(m.label);
    if (m.kind === 'scene') {
      return `${pos}展开 ${mention} 空间层次`;
    }
    if (m.kind === 'prop' || m.kind === 'product') {
      return `${pos}置有 ${mention}${m.facing ? `（${facingLabel(m.facing)}）` : ''}`;
    }
    const faceDesc = m.facing ? `（${facingLabel(m.facing)}）` : '';
    return `${pos}为 ${mention}${faceDesc}`;
  });

  // Camera clause
  let cameraPhrase = '';
  if (camera && typeof camera === 'object') {
    const camPos =
      camX < 0.35 ? '画左前侧' : camX > 0.65 ? '画右前侧' : '中轴正前';
    const rawAngle = Number(camera.angle);
    let angleDesc = '平视取景';
    if (Number.isFinite(rawAngle)) {
      const normAngle = ((rawAngle % 360) + 360) % 360;
      if (normAngle >= 15 && normAngle <= 75) angleDesc = '向右微摇斜切取景';
      else if (normAngle >= 285 && normAngle <= 345) angleDesc = '向左微摇斜切取景';
      else if (normAngle > 75 && normAngle < 165) angleDesc = '右侧斜角切入';
      else if (normAngle > 195 && normAngle < 285) angleDesc = '左侧斜角切入';
      else if (normAngle >= 165 && normAngle <= 195) angleDesc = '反向过肩取景';
    }
    const lens = String(camera.lens || '').trim();
    const lensDesc = lens ? `${lens} 镜头，` : '';
    cameraPhrase = `机位位于${camPos}（${lensDesc}${angleDesc}）`;
  }

  if (markerPhrases.length === 0) {
    return cameraPhrase ? `开场机位：${cameraPhrase}。` : '';
  }

  const body = markerPhrases.join('，');
  return cameraPhrase ? `开场站位：${body}；${cameraPhrase}。` : `开场站位：${body}。`;
}

// =========================================================================
// 2. Idempotent Shot -> DirectorDeck Normalizer
// =========================================================================

/**
 * Idempotently upgrades any existing `shot` (legacy flat shot or partial directorDeck)
 * into a complete, canonical `directorDeck` object without mutating or destroying
 * original `visualPrompt`, `videoPrompt`, or `dialogue` fields on `shot`.
 *
 * @param {Record<string, any>} shot
 * @param {Array<Record<string, any>>} [assets=[]]
 * @param {Array<Record<string, any>>} [allShots=[]]
 * @returns {Record<string, any>}
 */
export function normalizeShotDirectorDeck(shot = {}, assets = [], allShots = []) {
  const safeShot = shot && typeof shot === 'object' ? shot : {};
  const assetList = Array.isArray(assets) ? assets : [];
  const rawDeck =
    safeShot.directorDeck && typeof safeShot.directorDeck === 'object'
      ? safeShot.directorDeck
      : {};
  const shotKey = sanitizeKey(safeShot.id || safeShot.code || 'shot');
  const prevShot = findPrevShotInList(safeShot, allShots);
  const prevPreviewUrl = resolveShotPreviewUrl(prevShot);

  // --- 1) stylePreset ---
  const stylePreset = String(rawDeck.stylePreset || '电影超写实').trim() || '电影超写实';

  // --- 2) continuityMode ---
  let continuityMode = String(rawDeck.continuityMode || '').trim();
  if (!CONTINUITY_MODES.includes(continuityMode)) {
    const hasContinuityIng = Array.isArray(rawDeck.ingredients)
      && rawDeck.ingredients.some((i) => normalizeIngredientKind(i?.kind) === 'continuity' && i?.onScreen !== false);
    continuityMode =
      rawDeck.tailFrameContinuity === true || hasContinuityIng
        ? 'prev_tail_frame'
        : 'none';
  }

  // --- 3) ingredients ---
  const ingredientMap = new Map();
  const upsertIngredient = (rawItem, fallbackIdx) => {
    if (!rawItem || typeof rawItem !== 'object') return;
    const rawKind = normalizeIngredientKind(rawItem.kind);
    const matchedAsset = findAssetMatch(assetList, {
      assetId: rawItem.assetId,
      name: rawItem.name,
      kind: rawKind,
    });
    const resolvedName = stripAtPrefix(rawItem.name || matchedAsset?.name || '');
    if (!resolvedName && rawKind !== 'continuity' && rawKind !== 'blocking_frame') return;

    const finalName =
      resolvedName ||
      (rawKind === 'continuity' ? '上一镜尾帧' : '开场站位参考帧');
    const finalKind = matchedAsset
      ? normalizeIngredientKind(matchedAsset.kind)
      : rawKind;
    const assetId = rawItem.assetId || matchedAsset?.id || undefined;
    const dedupeKey = assetId
      ? `asset:${assetId}`
      : `${finalKind}:${finalName.toLowerCase()}`;

    const previewUrl = String(
      rawItem.previewUrl ||
        matchedAsset?.previewUrl ||
        (finalKind === 'continuity' ? prevPreviewUrl : '') ||
        ''
    ).trim();
    const audioUrl = String(
      rawItem.audioUrl ||
        (isAudioUrl(matchedAsset?.previewUrl) ? matchedAsset.previewUrl : '') ||
        ''
    ).trim();
    const variant = String(rawItem.variant || '').trim();
    const onScreen =
      rawItem.onScreen !== undefined
        ? Boolean(rawItem.onScreen)
        : finalKind !== 'voiceover';
    const speaking =
      rawItem.speaking !== undefined
        ? Boolean(rawItem.speaking)
        : finalKind === 'voiceover';

    const existing = ingredientMap.get(dedupeKey);
    if (existing) {
      if (!existing.previewUrl && previewUrl) existing.previewUrl = previewUrl;
      if (!existing.audioUrl && audioUrl) existing.audioUrl = audioUrl;
      if (!existing.variant && variant) existing.variant = variant;
      existing.onScreen = existing.onScreen || onScreen;
      existing.speaking = existing.speaking || speaking;
      return;
    }

    const deterministicId = String(
      rawItem.id ||
        (assetId
          ? `ing_${sanitizeKey(assetId)}`
          : `ing_${finalKind}_${sanitizeKey(finalName)}_${fallbackIdx + 1}`)
    );

    const entry = {
      id: deterministicId,
      ...(assetId ? { assetId } : {}),
      kind: finalKind,
      name: finalName,
      ...(variant ? { variant } : {}),
      ...(previewUrl ? { previewUrl } : {}),
      ...(audioUrl ? { audioUrl } : {}),
      onScreen,
      speaking,
    };
    ingredientMap.set(dedupeKey, entry);
  };

  if (Array.isArray(rawDeck.ingredients)) {
    rawDeck.ingredients.forEach((item, idx) => upsertIngredient(item, idx));
  } else {
    // Legacy shot upgrade: seed ingredients from castIds, speaker, and scene asset match
    const castIds = Array.isArray(safeShot.castIds) ? safeShot.castIds : [];
    const speakerName = stripAtPrefix(safeShot.speaker || '');
    castIds.forEach((cid, idx) => {
      const asset = assetList.find((a) => a && a.id === cid);
      if (asset) {
        const isSpeaking = Boolean(
          speakerName && stripAtPrefix(asset.name).toLowerCase() === speakerName.toLowerCase()
        );
        upsertIngredient(
          {
            id: `ing_${sanitizeKey(asset.id)}`,
            assetId: asset.id,
            kind: normalizeIngredientKind(asset.kind),
            name: asset.name,
            previewUrl: asset.previewUrl || '',
            onScreen: normalizeIngredientKind(asset.kind) !== 'voiceover',
            speaking: isSpeaking || normalizeIngredientKind(asset.kind) === 'voiceover',
          },
          idx
        );
      }
    });

    if (speakerName) {
      const isVo = VOICEOVER_NAME_RE.test(speakerName);
      const speakerAsset = findAssetMatch(assetList, { name: speakerName });
      upsertIngredient(
        {
          assetId: speakerAsset?.id,
          kind: isVo ? 'voiceover' : normalizeIngredientKind(speakerAsset?.kind || 'character'),
          name: speakerAsset?.name || speakerName,
          previewUrl: speakerAsset?.previewUrl || '',
          onScreen: !isVo,
          speaking: true,
        },
        ingredientMap.size
      );
    }

    if (safeShot.scene) {
      const sceneStr = String(safeShot.scene).toLowerCase();
      const matchedScene = assetList.find(
        (a) =>
          a &&
          normalizeIngredientKind(a.kind) === 'scene' &&
          stripAtPrefix(a.name) &&
          sceneStr.includes(stripAtPrefix(a.name).toLowerCase())
      );
      if (matchedScene) {
        upsertIngredient(
          {
            assetId: matchedScene.id,
            kind: 'scene',
            name: matchedScene.name,
            previewUrl: matchedScene.previewUrl || '',
            onScreen: true,
            speaking: false,
          },
          ingredientMap.size
        );
      }
    }
  }

  const ingredients = [...ingredientMap.values()];

  // --- 4) blocking (accepts `blocking`, `openingBlocking`, or legacy `shot.previz`) ---
  const rawBlocking =
    (rawDeck.blocking && typeof rawDeck.blocking === 'object' ? rawDeck.blocking : null) ||
    (rawDeck.openingBlocking && typeof rawDeck.openingBlocking === 'object'
      ? rawDeck.openingBlocking
      : null) ||
    (safeShot.openingBlocking && typeof safeShot.openingBlocking === 'object'
      ? safeShot.openingBlocking
      : null);

  const legacyPreviz =
    !rawBlocking && safeShot.previz && typeof safeShot.previz === 'object'
      ? safeShot.previz
      : null;

  const rawMarkers = Array.isArray(rawBlocking?.markers)
    ? rawBlocking.markers
    : Array.isArray(legacyPreviz?.actors)
      ? legacyPreviz.actors
      : [];

  const rawCamera = rawBlocking?.camera || legacyPreviz?.camera || {};
  const coordScale = detectCoordScale(rawMarkers, rawCamera);
  const toUnitCoord = (val, fallback) =>
    round1(clamp(Number(val) / coordScale, 0, 1, fallback) * 100) / 100;

  const markers = rawMarkers
    .filter((m) => m && stripAtPrefix(m.label || m.name))
    .map((m, idx) => {
      const label = stripAtPrefix(m.label || m.name);
      const matchedAsset = findAssetMatch(assetList, { assetId: m.assetId, name: label });
      const kind = normalizeIngredientKind(m.kind || matchedAsset?.kind || 'character');
      const assetId = m.assetId || matchedAsset?.id || undefined;
      return {
        id: String(m.id || `mk_${shotKey}_${idx + 1}`),
        ...(assetId ? { assetId } : {}),
        label,
        kind,
        x: toUnitCoord(m.x, 0.5),
        y: toUnitCoord(m.y, 0.5),
        facing: normalizeFacing(m.facing || 'front'),
      };
    });

  const camera = {
    x: toUnitCoord(rawCamera.x, 0.5),
    y: toUnitCoord(rawCamera.y, 0.88),
    angle: Number.isFinite(Number(rawCamera.angle)) ? Number(rawCamera.angle) : 0,
    lens: String(rawCamera.lens || '35mm').trim() || '35mm',
  };

  let prose =
    rawBlocking && rawBlocking.prose !== undefined
      ? String(rawBlocking.prose)
      : markers.length > 0
        ? compileBlockingProseFromMarkers(markers, camera)
        : '';
  prose = prose.trim();

  const snapshotUrl = String(rawBlocking?.snapshotUrl || '').trim();
  const blockingEnabled =
    rawBlocking?.enabled !== undefined
      ? Boolean(rawBlocking.enabled)
      : markers.length > 0 || Boolean(prose) || Boolean(snapshotUrl);
  const blockingSendWithVideo =
    rawBlocking?.sendWithVideo !== undefined
      ? Boolean(rawBlocking.sendWithVideo)
      : blockingEnabled;

  const blocking = {
    enabled: blockingEnabled,
    sendWithVideo: blockingSendWithVideo,
    prose,
    ...(snapshotUrl ? { snapshotUrl } : {}),
    markers,
    camera,
  };

  // --- 5) subCuts ---
  const rawSubCuts = Array.isArray(rawDeck.subCuts) ? rawDeck.subCuts : [];
  let subCuts;
  if (rawSubCuts.length > 0) {
    subCuts = rawSubCuts
      .filter((c) => c && typeof c === 'object')
      .map((c, idx) => {
        const dialogueSpeaker = stripAtPrefix(c.dialogueSpeaker || '');
        const dialogueEmotion = String(c.dialogueEmotion || '').trim();
        const dialogueText = String(c.dialogueText || '').trim();
        return {
          id: String(c.id || `cut_${shotKey}_${idx + 1}`),
          durationSec: round1(clamp(c.durationSec, 0.5, 30, 3.5)),
          framing: String(c.framing || safeShot.framing || '中近景').trim(),
          cameraMove: String(c.cameraMove || safeShot.cameraMove || '固定').trim(),
          actionPrompt: String(c.actionPrompt ?? '').trim(),
          ...(dialogueSpeaker ? { dialogueSpeaker } : {}),
          ...(dialogueEmotion ? { dialogueEmotion } : {}),
          ...(dialogueText ? { dialogueText } : {}),
        };
      });
  } else {
    const legacySpeaker = stripAtPrefix(safeShot.speaker || '');
    const legacyDialogue = String(safeShot.dialogue || '').trim();
    subCuts = [
      {
        id: `cut_${shotKey}_1`,
        durationSec: round1(clamp(safeShot.durationSec, 0.5, 30, 3.5)),
        framing: String(safeShot.framing || '中近景').trim(),
        cameraMove: String(safeShot.cameraMove || '缓慢前推 Dolly In').trim(),
        actionPrompt: String(
          safeShot.videoPrompt || safeShot.visualPrompt || safeShot.title || ''
        ).trim(),
        ...(legacySpeaker ? { dialogueSpeaker: legacySpeaker } : {}),
        ...(legacyDialogue ? { dialogueText: legacyDialogue } : {}),
      },
    ];
  }

  // --- 6) takes ---
  const rawTakes = Array.isArray(rawDeck.takes) ? rawDeck.takes : [];
  let takes = [];
  if (rawTakes.length > 0) {
    takes = rawTakes
      .filter((t) => t && typeof t === 'object')
      .map((t, idx) => ({
        id: String(t.id || `take_${shotKey}_${idx + 1}`),
        version: Number.isFinite(Number(t.version)) ? Number(t.version) : idx + 1,
        model: String(t.model || safeShot.model || 'Seedance 2.6 Pro'),
        previewUrl: String(t.previewUrl || ''),
        mediaType: t.mediaType === 'video' || isVideoUrl(t.previewUrl) ? 'video' : 'image',
        selected: Boolean(t.selected),
        paramsSummary: String(
          t.paramsSummary ||
            [safeShot.framing, safeShot.cameraMove, `${safeShot.durationSec || 3.5}s`]
              .filter(Boolean)
              .join(' · ')
        ),
        createdAt: String(t.createdAt || safeShot.updatedAt || ''),
      }));
    const selectedIndices = takes
      .map((t, i) => (t.selected ? i : -1))
      .filter((i) => i >= 0);
    if (selectedIndices.length === 0) {
      takes[takes.length - 1].selected = true;
    } else if (selectedIndices.length > 1) {
      const keepIdx = selectedIndices[selectedIndices.length - 1];
      takes.forEach((t, i) => {
        t.selected = i === keepIdx;
      });
    }
  } else if (safeShot.previewUrl) {
    takes = [
      {
        id: `take_${shotKey}_1`,
        version: 1,
        model: String(safeShot.model || 'Seedance 2.6 Pro'),
        previewUrl: String(safeShot.previewUrl),
        mediaType:
          safeShot.mediaType === 'video' || isVideoUrl(safeShot.previewUrl)
            ? 'video'
            : 'image',
        selected: true,
        paramsSummary: [
          safeShot.framing,
          safeShot.cameraMove,
          `${round1(clamp(safeShot.durationSec, 0.5, 30, 3.5))}s`,
        ]
          .filter(Boolean)
          .join(' · '),
        createdAt: String(safeShot.updatedAt || ''),
      },
    ];
  }

  return {
    stylePreset,
    continuityMode,
    ingredients,
    blocking,
    subCuts,
    takes,
  };
}

// =========================================================================
// 3. Smart Text / Mention / Speaker -> Ingredients Auto-Binder
// =========================================================================

function computeQuotasForIngredients(ingredients, deck = null, continuityFrameUrl = null) {
  let images = 0;
  let videos = 0;
  let audios = 0;
  let hasContinuityEntry = false;
  let hasBlockingFrameEntry = false;

  for (const ing of ingredients || []) {
    if (!ing) continue;
    const kind = normalizeIngredientKind(ing.kind);
    if (kind === 'continuity') hasContinuityEntry = true;
    if (kind === 'blocking_frame') hasBlockingFrameEntry = true;

    if (ing.onScreen && kind !== 'voiceover') {
      if (isVideoUrl(ing.previewUrl)) videos += 1;
      else images += 1;
    }
    if (ing.speaking || kind === 'voiceover') {
      audios += 1;
    }
  }

  if (continuityFrameUrl && !hasContinuityEntry) {
    if (isVideoUrl(continuityFrameUrl)) videos += 1;
    else images += 1;
  }

  if (
    deck?.blocking?.enabled &&
    deck?.blocking?.sendWithVideo &&
    deck?.blocking?.snapshotUrl &&
    !hasBlockingFrameEntry
  ) {
    images += 1;
  }

  return {
    images,
    maxImages: MULTIMODAL_QUOTA_LIMITS.maxImages,
    videos,
    maxVideos: MULTIMODAL_QUOTA_LIMITS.maxVideos,
    audios,
    maxAudios: MULTIMODAL_QUOTA_LIMITS.maxAudios,
  };
}

function inferKindFromMentionName(name) {
  if (VOICEOVER_NAME_RE.test(name)) return 'voiceover';
  if (/(码头|房间|大厅|街道|办公室|走廊|雪夜|港口|宫殿|广场|地铁|咖啡馆|天台|实验室|影棚|场景)$/i.test(name)) {
    return 'scene';
  }
  if (/(耳机|手机|手表|香水|瓶|杯|汽车|电脑|相机|产品|Pro|Max|Ultra)/i.test(name)) {
    return 'product';
  }
  if (/(钥匙|信封|武器|刀|剑|书|卷轴|雷达|磁带|照片|灯|道具)$/i.test(name)) {
    return 'prop';
  }
  return 'character';
}

/**
 * Scans `blocking.prose` / `openingBlocking.prose`, `blocking.markers`, `subCuts[].actionPrompt`,
 * `subCuts[].dialogueSpeaker`, legacy prompt fields, and `@名称` mentions to automatically
 * populate and toggle `onScreen` & `speaking` on `ingredients[]` (covering character, product,
 * scene, prop, and voiceover).
 *
 * @param {Record<string, any>} shot
 * @param {Array<Record<string, any>>} [assets=[]]
 * @returns {{
 *   ingredients: Array<Record<string, any>>,
 *   addedIds: string[],
 *   matchedAssetIds: string[],
 *   mentions: string[],
 *   speakers: string[],
 *   quotas: { images: number, maxImages: number, videos: number, maxVideos: number, audios: number, maxAudios: number }
 * }}
 */
export function autoBindIngredientsFromText(shot = {}, assets = []) {
  const safeShot = shot && typeof shot === 'object' ? shot : {};
  const assetList = Array.isArray(assets) ? assets.filter(Boolean) : [];
  const deck = normalizeShotDirectorDeck(safeShot, assetList);

  const blockingProse = String(
    deck.blocking?.prose ||
      safeShot.directorDeck?.openingBlocking?.prose ||
      safeShot.openingBlocking?.prose ||
      ''
  );
  const markerLabels = (deck.blocking?.markers || [])
    .map((m) => stripAtPrefix(m?.label))
    .filter(Boolean);

  const subCutActionTexts = (deck.subCuts || [])
    .map((c) => String(c?.actionPrompt || ''))
    .filter(Boolean);

  const visualCorpusParts = [
    blockingProse,
    ...markerLabels.map((l) => `@${l}`),
    ...subCutActionTexts,
  ];
  // Include legacy fields when subCuts didn't already carry them
  if (safeShot.visualPrompt) visualCorpusParts.push(String(safeShot.visualPrompt));
  if (safeShot.videoPrompt && subCutActionTexts.length === 0) {
    visualCorpusParts.push(String(safeShot.videoPrompt));
  }
  const visualCorpus = visualCorpusParts.join('\n');
  const sceneCorpus = [safeShot.scene || '', safeShot.title || '', visualCorpus].join('\n');

  // Gather speakers from subCuts + legacy shot.speaker + inline speaker cues
  const speakerSet = new Set();
  for (const c of deck.subCuts || []) {
    const sp = stripAtPrefix(c?.dialogueSpeaker || '');
    if (sp) speakerSet.add(sp);
  }
  if (safeShot.speaker && (safeShot.dialogue || deck.subCuts.every((c) => !c.dialogueSpeaker))) {
    const sp = stripAtPrefix(safeShot.speaker);
    if (sp) speakerSet.add(sp);
  }

  const allDialogueCorpus = [
    ...(deck.subCuts || []).map((c) => String(c?.dialogueText || '')),
    String(safeShot.dialogue || ''),
  ].join('\n');

  // Detect inline speaker cues inside actionPrompt/blockingProse like `@林雾说：“...”` or `旁白：...`
  const fullText = [visualCorpus, allDialogueCorpus].join('\n');
  const inlineSpeakerRe = /@?([\u4e00-\u9fa5A-Za-z0-9_·]{1,16})(?:（[^）]{1,12}）|\([^)]{1,12}\))?\s*(?:说|道|低声说|冷声道|喊道)?\s*[：:]\s*[“"「]/g;
  for (const match of fullText.matchAll(inlineSpeakerRe)) {
    const candidate = stripAtPrefix(match[1]);
    if (candidate && candidate.length <= 16) {
      speakerSet.add(candidate);
    }
  }

  // Extract explicit `@名称` mentions (longest-asset-name-first, masking consumed spans
  // so multi-word asset names like `@Silence Pro` do not also emit a truncated `@Silence`)
  const mentionSet = new Set();
  const sortedAssets = [...assetList].sort(
    (a, b) => stripAtPrefix(b.name).length - stripAtPrefix(a.name).length
  );
  let remainingForMentions = fullText;
  for (const asset of sortedAssets) {
    const aName = stripAtPrefix(asset.name);
    if (!aName) continue;
    const re = new RegExp(`@${escapeRegExp(aName)}`, 'gi');
    if (re.test(remainingForMentions)) {
      mentionSet.add(aName);
      remainingForMentions = remainingForMentions.replace(re, ' ');
    }
  }
  const mentionTokenRe = /@([\u4e00-\u9fa5A-Za-z0-9_\-·]{1,24})/g;
  for (const m of remainingForMentions.matchAll(mentionTokenRe)) {
    const token = stripAtPrefix(m[1]);
    if (token) mentionSet.add(token);
  }

  // Build mutable ingredient index starting from normalized ingredients
  const existingByKey = new Map();
  const initialIds = new Set();
  const resultList = [];

  const getKey = (item) =>
    item.assetId
      ? `asset:${item.assetId}`
      : `${normalizeIngredientKind(item.kind)}:${stripAtPrefix(item.name).toLowerCase()}`;

  for (const ing of deck.ingredients) {
    const copy = { ...ing };
    const key = getKey(copy);
    existingByKey.set(key, copy);
    initialIds.add(copy.id);
    resultList.push(copy);
  }

  const addedIds = [];
  const matchedAssetIds = new Set();

  const ensureIngredient = ({ asset, name, kind, onScreen, speaking }) => {
    const finalName = stripAtPrefix(asset?.name || name);
    if (!finalName) return;
    const finalKind = asset ? normalizeIngredientKind(asset.kind) : normalizeIngredientKind(kind);
    const assetId = asset?.id || undefined;

    // Look up by assetId first, then by name across compatible kinds
    let existing = assetId ? existingByKey.get(`asset:${assetId}`) : null;
    if (!existing) {
      existing = resultList.find(
        (i) => stripAtPrefix(i.name).toLowerCase() === finalName.toLowerCase()
      );
    }

    if (existing) {
      if (assetId && !existing.assetId) {
        existing.assetId = assetId;
        existingByKey.set(`asset:${assetId}`, existing);
      }
      if (asset?.previewUrl && !existing.previewUrl) {
        existing.previewUrl = asset.previewUrl;
      }
      if (asset && isAudioUrl(asset.previewUrl) && !existing.audioUrl) {
        existing.audioUrl = asset.previewUrl;
      }
      if (onScreen) existing.onScreen = true;
      if (speaking) existing.speaking = true;
      if (assetId) matchedAssetIds.add(assetId);
      return;
    }

    const id = assetId
      ? `ing_${sanitizeKey(assetId)}`
      : `ing_${finalKind}_${sanitizeKey(finalName)}`;
    const newItem = {
      id,
      ...(assetId ? { assetId } : {}),
      kind: finalKind,
      name: finalName,
      ...(asset?.previewUrl ? { previewUrl: String(asset.previewUrl) } : {}),
      ...(asset && isAudioUrl(asset.previewUrl) ? { audioUrl: String(asset.previewUrl) } : {}),
      onScreen: finalKind === 'voiceover' ? false : Boolean(onScreen),
      speaking: finalKind === 'voiceover' ? true : Boolean(speaking),
    };
    const key = getKey(newItem);
    existingByKey.set(key, newItem);
    resultList.push(newItem);
    if (!initialIds.has(id)) addedIds.push(id);
    if (assetId) matchedAssetIds.add(assetId);
  };

  // Helper to check if a name is among detected speakers
  const isNameSpeaking = (name) => {
    const target = stripAtPrefix(name).toLowerCase();
    for (const sp of speakerSet) {
      const spLower = sp.toLowerCase();
      if (spLower === target || spLower.includes(target) || target.includes(spLower)) {
        return true;
      }
    }
    return false;
  };

  // Pass 1: Scan all project assets (longest name first) for visual & speaker matches
  for (const asset of sortedAssets) {
    const aName = stripAtPrefix(asset.name);
    if (!aName) continue;
    const kind = normalizeIngredientKind(asset.kind);
    const inVisual =
      kind === 'scene'
        ? textMentionsName(sceneCorpus, aName)
        : textMentionsName(visualCorpus, aName);
    const inSpeaker = isNameSpeaking(aName);

    if (kind === 'voiceover') {
      if (inSpeaker || textMentionsName(fullText, aName)) {
        ensureIngredient({ asset, kind: 'voiceover', onScreen: false, speaking: true });
      }
      continue;
    }

    if (kind === 'scene' || kind === 'prop' || kind === 'product') {
      if (inVisual) {
        ensureIngredient({ asset, kind, onScreen: true, speaking: false });
      }
      continue;
    }

    // Character asset: dual-state onScreen / speaking
    if (inVisual || inSpeaker) {
      ensureIngredient({
        asset,
        kind: 'character',
        onScreen: inVisual,
        speaking: inSpeaker,
      });
    }
  }

  // Pass 2: Handle unmatched explicit `@名称` mentions
  for (const mention of mentionSet) {
    const alreadyExists = resultList.some(
      (i) => stripAtPrefix(i.name).toLowerCase() === mention.toLowerCase()
    );
    const matchedAsset = findAssetMatch(assetList, { name: mention });
    const inVisual = textMentionsName(visualCorpus, mention);
    const inSpeaker = isNameSpeaking(mention);

    if (alreadyExists) {
      const target = resultList.find(
        (i) => stripAtPrefix(i.name).toLowerCase() === mention.toLowerCase()
      );
      if (target) {
        if (inVisual && target.kind !== 'voiceover') target.onScreen = true;
        if (inSpeaker) target.speaking = true;
      }
      continue;
    }

    const inferredKind = matchedAsset
      ? normalizeIngredientKind(matchedAsset.kind)
      : inferKindFromMentionName(mention);
    ensureIngredient({
      asset: matchedAsset,
      name: mention,
      kind: inferredKind,
      onScreen: inferredKind !== 'voiceover' && (inVisual || !inSpeaker),
      speaking: inferredKind === 'voiceover' || inSpeaker,
    });
  }

  // Pass 3: Handle unmatched speakers (e.g. "旁白" or newly introduced speaker)
  for (const sp of speakerSet) {
    const matchedAsset = findAssetMatch(assetList, { name: sp });
    const isVo = VOICEOVER_NAME_RE.test(sp) || matchedAsset?.kind === 'voice';
    const inVisual = !isVo && textMentionsName(visualCorpus, sp);
    ensureIngredient({
      asset: matchedAsset,
      name: sp,
      kind: isVo ? 'voiceover' : normalizeIngredientKind(matchedAsset?.kind || 'character'),
      onScreen: inVisual,
      speaking: true,
    });
  }

  // Also ensure any pre-existing ingredients match current speaking state cleanly
  for (const ing of resultList) {
    if (ing.kind === 'character' && isNameSpeaking(ing.name)) {
      ing.speaking = true;
    }
    if (ing.kind === 'voiceover') {
      ing.onScreen = false;
      ing.speaking = true;
    }
  }

  const quotas = computeQuotasForIngredients(resultList, deck, null);

  return {
    ingredients: resultList,
    addedIds,
    matchedAssetIds: [...matchedAssetIds],
    mentions: [...mentionSet],
    speakers: [...speakerSet],
    quotas,
  };
}

// =========================================================================
// 4. Multimodal Payload Compiler (Universal Image/Video Model Input)
// =========================================================================

/**
 * Compiles a structured shot group into a standardized multimodal payload ready
 * for any video/image generation model (Seedance / Kling / MiniMax H3 / Runway / Veo / Sora).
 *
 * @param {Record<string, any>} shot
 * @param {Array<Record<string, any>>} [assets=[]]
 * @param {Record<string, any> | null} [prevShot=null]
 * @returns {{
 *   compiledPrompt: string,
 *   totalDurationSec: number,
 *   referenceImages: Array<Record<string, any>>,
 *   referenceVideos: Array<Record<string, any>>,
 *   referenceAudios: Array<Record<string, any>>,
 *   continuityFrameUrl: string | null,
 *   quotas: { images: number, maxImages: number, videos: number, maxVideos: number, audios: number, maxAudios: number }
 * }}
 */
export function compileShotMultimodalPayload(shot = {}, assets = [], prevShot = null) {
  const safeShot = shot && typeof shot === 'object' ? shot : {};
  const assetList = Array.isArray(assets) ? assets.filter(Boolean) : [];
  const allShots = prevShot ? [prevShot, safeShot] : [safeShot];
  const deck = normalizeShotDirectorDeck(safeShot, assetList, allShots);

  // 1) Total duration from subCuts
  const rawSum = (deck.subCuts || []).reduce((acc, c) => acc + Number(c.durationSec || 0), 0);
  const totalDurationSec = round1(
    rawSum > 0 ? rawSum : clamp(safeShot.durationSec, 0.5, 60, 3.5)
  );

  // 2) Continuity frame resolution
  const continuityIng = (deck.ingredients || []).find(
    (i) => normalizeIngredientKind(i.kind) === 'continuity' && i.onScreen !== false
  );
  const blockingFrameIng = (deck.ingredients || []).find(
    (i) => normalizeIngredientKind(i.kind) === 'blocking_frame' && i.onScreen !== false
  );
  const prevPreview = resolveShotPreviewUrl(prevShot);

  let continuityFrameUrl = null;
  if (deck.continuityMode === 'prev_tail_frame' || continuityIng) {
    continuityFrameUrl = continuityIng?.previewUrl || prevPreview || null;
  } else if (deck.continuityMode === 'blocking_frame') {
    continuityFrameUrl = deck.blocking?.snapshotUrl || blockingFrameIng?.previewUrl || null;
  }

  // 3) Partition ingredients into referenceImages / referenceVideos / referenceAudios
  const referenceImages = [];
  const referenceVideos = [];
  const referenceAudios = [];
  const seenImageKeys = new Set();
  const seenVideoKeys = new Set();
  const seenAudioKeys = new Set();

  const pushImageRef = (entry) => {
    const key = entry.url ? `url:${entry.url}` : `id:${entry.ingredientId || entry.name}`;
    if (seenImageKeys.has(key)) return;
    seenImageKeys.add(key);
    referenceImages.push(entry);
  };

  const pushVideoRef = (entry) => {
    const key = entry.url ? `url:${entry.url}` : `id:${entry.ingredientId || entry.name}`;
    if (seenVideoKeys.has(key)) return;
    seenVideoKeys.add(key);
    referenceVideos.push(entry);
  };

  const pushAudioRef = (entry) => {
    const key = entry.url ? `url:${entry.url}` : `id:${entry.ingredientId || entry.name}`;
    if (seenAudioKeys.has(key)) return;
    seenAudioKeys.add(key);
    referenceAudios.push(entry);
  };

  for (const ing of deck.ingredients || []) {
    const kind = normalizeIngredientKind(ing.kind);
    const matchedAsset = findAssetMatch(assetList, {
      assetId: ing.assetId,
      name: ing.name,
      kind,
    });
    const mediaUrl = String(
      ing.previewUrl ||
        matchedAsset?.previewUrl ||
        (kind === 'continuity' ? continuityFrameUrl || '' : '') ||
        ''
    ).trim();
    const audioUrl = String(
      ing.audioUrl ||
        (isAudioUrl(matchedAsset?.previewUrl) ? matchedAsset.previewUrl : '') ||
        ''
    ).trim();

    if (ing.onScreen && kind !== 'voiceover') {
      const refObj = {
        ingredientId: ing.id,
        ...(ing.assetId ? { assetId: ing.assetId } : {}),
        kind,
        name: ing.name,
        ...(ing.variant ? { variant: ing.variant } : {}),
        url: mediaUrl,
        role:
          kind === 'continuity'
            ? 'tail_frame_continuity'
            : kind === 'blocking_frame'
              ? 'opening_blocking'
              : `${kind}_reference`,
      };
      if (isVideoUrl(mediaUrl)) {
        pushVideoRef(refObj);
      } else {
        pushImageRef(refObj);
      }
    }

    if (ing.speaking || kind === 'voiceover') {
      pushAudioRef({
        ingredientId: ing.id,
        ...(ing.assetId ? { assetId: ing.assetId } : {}),
        kind,
        name: ing.name,
        url: audioUrl,
        voiceProfile: String(matchedAsset?.voiceProfile || ''),
        role: kind === 'voiceover' ? 'voiceover' : 'character_dialogue',
      });
    }
  }

  // Ensure continuity frame is attached when continuityMode is enabled even without explicit ingredient
  if (continuityFrameUrl) {
    const contRef = {
      ingredientId: continuityIng?.id || 'ing_continuity_auto',
      kind: 'continuity',
      name: prevShot ? `上一镜尾帧 (${prevShot.code || prevShot.id})` : '上一镜尾帧',
      url: continuityFrameUrl,
      role: 'tail_frame_continuity',
    };
    if (isVideoUrl(continuityFrameUrl)) pushVideoRef(contRef);
    else pushImageRef(contRef);
  }

  // Ensure blocking snapshot is attached when enabled & sendWithVideo is true
  if (deck.blocking?.enabled && deck.blocking?.sendWithVideo && deck.blocking?.snapshotUrl) {
    pushImageRef({
      ingredientId: blockingFrameIng?.id || 'ing_blocking_frame_auto',
      kind: 'blocking_frame',
      name: '开场 2D 站位参考帧',
      url: deck.blocking.snapshotUrl,
      role: 'opening_blocking',
    });
  }

  const quotas = {
    images: referenceImages.length,
    maxImages: MULTIMODAL_QUOTA_LIMITS.maxImages,
    videos: referenceVideos.length,
    maxVideos: MULTIMODAL_QUOTA_LIMITS.maxVideos,
    audios: referenceAudios.length,
    maxAudios: MULTIMODAL_QUOTA_LIMITS.maxAudios,
  };

  // 4) Compile clean, industrial-grade Chinese multimodal prompt
  const promptLines = [];

  const headerBits = [
    `风格：${deck.stylePreset}`,
    safeShot.scene ? `场次：${safeShot.scene}` : '',
    `总时长：${totalDurationSec}s（${deck.subCuts.length} 切镜）`,
  ].filter(Boolean);
  promptLines.push(`【镜头组规格】${headerBits.join(' · ')}`);

  if (deck.continuityMode === 'prev_tail_frame') {
    promptLines.push(
      `【尾帧续画】严格承接${prevShot?.code ? ` ${prevShot.code} ` : '上一镜'}尾帧构图、色调与主体位置自然延续。`
    );
  }

  const onScreenSummary = (deck.ingredients || [])
    .filter((i) => i.onScreen && !['voiceover', 'continuity', 'blocking_frame'].includes(i.kind))
    .map((i) => {
      const asset = findAssetMatch(assetList, { assetId: i.assetId, name: i.name, kind: i.kind });
      const details = [i.variant, asset?.visualAnchor].filter(Boolean).join('，');
      return `${formatAtMention(i.name)}${details ? `（${details}）` : ''}`;
    });
  if (onScreenSummary.length > 0) {
    promptLines.push(`【出镜配方】${onScreenSummary.join('；')}`);
  }

  if (deck.blocking?.enabled && deck.blocking?.sendWithVideo) {
    const blockingText =
      deck.blocking.prose ||
      compileBlockingProseFromMarkers(deck.blocking.markers, deck.blocking.camera);
    if (blockingText) {
      const normalizedBlocking = blockingText.startsWith('开场站位') || blockingText.startsWith('开场机位')
        ? blockingText
        : `开场站位：${blockingText}`;
      promptLines.push(`【${normalizedBlocking.slice(0, 4)}】${normalizedBlocking.slice(5).trim()}`);
    }
  }

  let cursor = 0;
  (deck.subCuts || []).forEach((cut, idx) => {
    const start = round1(cursor);
    const dur = round1(clamp(cut.durationSec, 0.5, 30, 3.5));
    const end = round1(start + dur);
    cursor = end;

    const cutHeader = `[切镜${idx + 1} · ${start}s-${end}s · ${cut.framing || '中近景'} · ${cut.cameraMove || '固定'}]`;
    const action = cut.actionPrompt || safeShot.title || '';
    const dialoguePart = cut.dialogueText
      ? ` ｜ 对白：${cut.dialogueSpeaker ? formatAtMention(cut.dialogueSpeaker) : '角色'}${
          cut.dialogueEmotion ? `（${cut.dialogueEmotion}）` : ''
        }：“${cut.dialogueText}”`
      : '';
    promptLines.push(`${cutHeader} ${action}${dialoguePart}`.trim());
  });

  if (referenceAudios.length > 0) {
    const voiceDesc = referenceAudios
      .map((a) => `${formatAtMention(a.name)}${a.voiceProfile ? `（${a.voiceProfile}）` : ''}`)
      .join('、');
    promptLines.push(`【声线绑定】${voiceDesc}`);
  }

  if (safeShot.audioNote) {
    promptLines.push(`【声景备注】${safeShot.audioNote}`);
  }

  const compiledPrompt = promptLines.join('\n');

  return {
    compiledPrompt,
    totalDurationSec,
    referenceImages,
    referenceVideos,
    referenceAudios,
    continuityFrameUrl,
    quotas,
  };
}

// =========================================================================
// 5. Three-View Single Source of Truth Sync (Director Deck <-> List <-> Canvas)
// =========================================================================

const KIND_NODE_LABEL = Object.freeze({
  character: '角色锚点',
  product: '商品锚点',
  scene: '场景锚点',
  prop: '道具锚点',
  voiceover: '声线锚点',
});

function computeColumnY(nodes, targetX, fallbackY = 40) {
  const sameCol = (nodes || []).filter((n) => Math.abs((n.x || 0) - targetX) < 220);
  if (sameCol.length === 0) return fallbackY;
  const maxY = sameCol.reduce((m, n) => Math.max(m, Number(n.y || 0)), -280);
  return maxY + 320;
}

/**
 * Cleanly and idempotently synchronizes a structured shot group and its bound assets
 * into `ep.canvasNodes` and `ep.canvasEdges` so Director Deck, List, and Infinite Canvas
 * stay 100% single-source-of-truth. Strictly respects `ownership === 'locked'` nodes.
 *
 * @param {Record<string, any>} ep
 * @param {Record<string, any>} shot
 * @param {Array<Record<string, any>>} [assets=[]]
 * @returns {{
 *   shotNodeId: string,
 *   assetNodeIds: string[],
 *   edgeIds: string[],
 *   removedEdgeIds: string[],
 *   touchedNodeIds: string[],
 *   skippedLockedNodeIds: string[]
 * }}
 */
export function syncShotGroupToCanvas(ep, shot, assets = []) {
  if (!ep || !shot) {
    return {
      shotNodeId: '',
      assetNodeIds: [],
      edgeIds: [],
      removedEdgeIds: [],
      touchedNodeIds: [],
      skippedLockedNodeIds: [],
    };
  }

  if (!Array.isArray(ep.canvasNodes)) ep.canvasNodes = [];
  if (!Array.isArray(ep.canvasEdges)) ep.canvasEdges = [];

  const assetList = Array.isArray(assets) ? assets.filter(Boolean) : [];
  const allShots = Array.isArray(ep.shots) ? ep.shots : [shot];
  const prevShot = findPrevShotInList(shot, allShots);
  const deck = normalizeShotDirectorDeck(shot, assetList, allShots);
  const payload = compileShotMultimodalPayload(shot, assetList, prevShot);

  const touchedNodeIds = [];
  const skippedLockedNodeIds = [];
  const assetNodeIds = [];

  // 1) Upsert shot group node (column 2: x = 760)
  let shotNode =
    ep.canvasNodes.find((n) => n.refId === shot.id) ||
    ep.canvasNodes.find((n) => n.id === `node_${shot.id}`);

  const shotTitle = `${shot.code || 'SHOT'} ${shot.title || '镜头组'}`.trim();
  const shotSubtitle = `${payload.totalDurationSec}s · ${deck.subCuts.length}切镜 · ${deck.stylePreset}`;
  const shotMode =
    deck.continuityMode === 'prev_tail_frame' ? 'first-last-frame' : 'image-to-video';

  if (shotNode) {
    if (shotNode.ownership === 'locked') {
      skippedLockedNodeIds.push(shotNode.id);
    } else {
      shotNode.title = shotTitle;
      shotNode.subtitle = shotSubtitle;
      if (!shotNode.data) shotNode.data = {};
      shotNode.data.prompt = payload.compiledPrompt || shot.videoPrompt || shot.visualPrompt || '';
      shotNode.data.model = shot.model || shotNode.data.model || 'Seedance 2.6 Pro';
      shotNode.data.mode = shotMode;
      shotNode.data.durationSec = payload.totalDurationSec;
      if (shot.previewUrl) {
        shotNode.data.previewUrl = shot.previewUrl;
        shotNode.status = 'done';
      }
      shotNode.data.directorDeckSummary = {
        stylePreset: deck.stylePreset,
        continuityMode: deck.continuityMode,
        subCutCount: deck.subCuts.length,
        ingredientCount: deck.ingredients.length,
        quotas: payload.quotas,
      };
      touchedNodeIds.push(shotNode.id);
    }
  } else {
    const shotX = 760;
    const shotY = computeColumnY(ep.canvasNodes, shotX, 40);
    shotNode = {
      id: `node_${shot.id}`,
      type: 'shot',
      title: shotTitle,
      subtitle: shotSubtitle,
      x: shotX,
      y: shotY,
      refId: shot.id,
      ownership: shot.ownership || 'agent_draft',
      status: shot.previewUrl ? 'done' : 'idle',
      data: {
        prompt: payload.compiledPrompt || shot.videoPrompt || shot.visualPrompt || '',
        model: shot.model || 'Seedance 2.6 Pro',
        mode: shotMode,
        durationSec: payload.totalDurationSec,
        ...(shot.previewUrl ? { previewUrl: shot.previewUrl } : {}),
        takeHistory: [],
        activeTakeIndex: 0,
        directorDeckSummary: {
          stylePreset: deck.stylePreset,
          continuityMode: deck.continuityMode,
          subCutCount: deck.subCuts.length,
          ingredientCount: deck.ingredients.length,
          quotas: payload.quotas,
        },
      },
    };
    ep.canvasNodes.push(shotNode);
    touchedNodeIds.push(shotNode.id);
  }

  // 2) Upsert bound asset nodes (column 1: x = 400) & collect desired synced edges
  const desiredEdges = [];

  for (const ing of deck.ingredients || []) {
    const kind = normalizeIngredientKind(ing.kind);
    if (kind === 'continuity' || kind === 'blocking_frame') continue;
    if (!ing.onScreen && !ing.speaking) continue;

    const matchedAsset = findAssetMatch(assetList, {
      assetId: ing.assetId,
      name: ing.name,
      kind,
    });
    const assetRefId = matchedAsset?.id || ing.assetId || null;
    if (!assetRefId && !matchedAsset) continue;

    let assetNode =
      ep.canvasNodes.find((n) => n.type === 'asset' && n.refId === assetRefId) ||
      ep.canvasNodes.find(
        (n) =>
          n.type === 'asset' &&
          n.id === `node_${assetRefId.startsWith('asset_') ? assetRefId : `asset_${assetRefId}`}`
      );

    const kindLabel = KIND_NODE_LABEL[kind] || '资产锚点';
    const previewUrl = matchedAsset?.previewUrl || ing.previewUrl || '';

    if (!assetNode) {
      const assetX = 400;
      const assetY = computeColumnY(ep.canvasNodes, assetX, 40);
      const nodeId = `node_${assetRefId.startsWith('asset_') ? assetRefId : `asset_${assetRefId}`}`;
      assetNode = {
        id: nodeId,
        type: 'asset',
        title: `${kindLabel} · ${matchedAsset?.name || ing.name}`,
        subtitle: String(
          matchedAsset?.role || ing.variant || matchedAsset?.visualAnchor?.slice(0, 28) || kindLabel
        ),
        x: assetX,
        y: assetY,
        refId: assetRefId,
        ownership: matchedAsset?.ownership || 'agent_draft',
        status: previewUrl ? 'done' : 'idle',
        data: {
          prompt: String(matchedAsset?.visualAnchor || matchedAsset?.summary || ''),
          model: kind === 'character' ? 'Nano Banana 3 / Edit' : 'Seedream 5.0',
          mode: kind === 'character' ? 'character_turnaround' : 'text-to-image',
          ...(previewUrl ? { previewUrl } : {}),
          takeHistory: [],
          activeTakeIndex: 0,
        },
      };
      ep.canvasNodes.push(assetNode);
      touchedNodeIds.push(assetNode.id);
    } else if (assetNode.ownership !== 'locked') {
      if (previewUrl && !assetNode.data?.previewUrl) {
        if (!assetNode.data) assetNode.data = {};
        assetNode.data.previewUrl = previewUrl;
        assetNode.status = 'done';
        touchedNodeIds.push(assetNode.id);
      }
    }

    if (!assetNodeIds.includes(assetNode.id)) {
      assetNodeIds.push(assetNode.id);
    }

    if (ing.onScreen && kind !== 'voiceover') {
      desiredEdges.push({
        id: `e_sync_${assetNode.id}_${shotNode.id}_ref`,
        from: assetNode.id,
        to: shotNode.id,
        sourceHandle: 'out',
        targetHandle: 'ref_image',
        kind: 'consistency',
        label: ing.variant ? `${ing.name}(${ing.variant})` : `${ing.name}出镜`,
      });
    }

    if (ing.speaking || kind === 'voiceover') {
      desiredEdges.push({
        id: `e_sync_${assetNode.id}_${shotNode.id}_aud`,
        from: assetNode.id,
        to: shotNode.id,
        sourceHandle: 'out',
        targetHandle: 'audio_in',
        kind: 'audio',
        label: `${ing.name}配音`,
      });
    }
  }

  // 3) Continuity sequence edge from previous shot node when tail-frame continuity is enabled
  if (deck.continuityMode === 'prev_tail_frame' && prevShot) {
    const prevShotNode =
      ep.canvasNodes.find((n) => n.refId === prevShot.id) ||
      ep.canvasNodes.find((n) => n.id === `node_${prevShot.id}`);
    if (prevShotNode && prevShotNode.id !== shotNode.id) {
      desiredEdges.push({
        id: `e_sync_${prevShotNode.id}_${shotNode.id}_cont`,
        from: prevShotNode.id,
        to: shotNode.id,
        sourceHandle: 'out',
        targetHandle: 'first_frame',
        kind: 'sequence',
        label: '尾帧续画',
      });
    }
  }

  // 4) Reconcile edges idempotently: prune stale `e_sync_*` edges targeting this shotNode,
  //    then upsert desired edges without duplicating manually created edges.
  const desiredIdSet = new Set(desiredEdges.map((e) => e.id));
  const removedEdgeIds = [];
  ep.canvasEdges = ep.canvasEdges.filter((e) => {
    const isAutoSyncedForShot =
      typeof e.id === 'string' && e.id.startsWith('e_sync_') && e.to === shotNode.id;
    if (isAutoSyncedForShot && !desiredIdSet.has(e.id)) {
      removedEdgeIds.push(e.id);
      return false;
    }
    return true;
  });

  const edgeIds = [];
  for (const edge of desiredEdges) {
    const existing = ep.canvasEdges.find(
      (e) =>
        e.id === edge.id ||
        (e.from === edge.from &&
          e.to === edge.to &&
          (e.targetHandle || 'in') === edge.targetHandle)
    );
    if (existing) {
      if (existing.id === edge.id) {
        existing.label = edge.label;
        existing.kind = edge.kind;
      }
      edgeIds.push(existing.id);
    } else {
      ep.canvasEdges.push(edge);
      edgeIds.push(edge.id);
    }
  }

  return {
    shotNodeId: shotNode.id,
    assetNodeIds,
    edgeIds,
    removedEdgeIds,
    touchedNodeIds: [...new Set(touchedNodeIds)],
    skippedLockedNodeIds,
  };
}
