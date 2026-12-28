/**
 * OpenStudio — First-Class Scene Entity Model (`server/sceneModel.mjs`)
 *
 * Single source of truth for the `Episode -> Scene -> Shot` hierarchy:
 *   - `Episode.scriptMd` remains the single text source of truth.
 *   - `sliceScriptToScenes(...)` slices `scriptMd` by exact line ranges (`lineStart`..`lineEnd`)
 *     without dropping or rewriting any characters, preserves existing `scene.id` across edits,
 *     and marks `scriptDirty` per-scene using SHA-256 `scriptHash`.
 *   - Gracefully handles both standard CN/EN screenplay headings AND unstructured prose/outlines.
 *   - Projects backward-compatible `ep.breakdown` from `ep.scenes` and binds legacy `shot.sceneId`.
 *
 * Zero third-party dependencies. Pure Node 22 ESM.
 */

import crypto from 'node:crypto';

const NON_SPEAKER_LABELS = new Set([
  '场次', '场景', '时间', '地点', '人物', '角色', '演员', '出镜', '道具', '服装', '服化道',
  '音效', '声音', '配乐', '音乐', '特效', '视觉', '光影', '镜头', '景别', '运镜', '画面',
  '动作', '说明', '备注', '注', '提示', '字幕', '标题', '分卷', '梗概', '大纲', '主题',
  '类型', '风格', '氛围', '转场', '时长', '旁白', '画外音', '内景', '外景', '内外景',
  'vfx', 'sfx', 'bgm', 'os', 'vo', 'note', 'notes', 'action', 'scene', 'title', 'time', 'location',
]);

const VFX_HINTS = [
  ['暴雨', '暴雨雨幕粒子'],
  ['大雨', '大雨水花动态'],
  ['浓雾', '浓雾体积光'],
  ['海雾', '海雾氛围层'],
  ['霓虹', '霓虹潮湿反光'],
  ['爆炸', '爆炸火光冲击'],
  ['闪电', '冷蓝闪电瞬光'],
  ['全息', '全息投影 UI'],
  ['飘雪', '飘雪景深粒子'],
  ['火焰', '火焰热浪光效'],
  ['烟雾', '烟雾扩散层次'],
];

const SFX_HINTS = [
  ['雨声', '雨声环境底噪'],
  ['雷声', '低频闷雷'],
  ['警笛', '远处警笛声'],
  ['脚步', '脚步回响'],
  ['玻璃', '玻璃碎裂声'],
  ['枪声', '枪声与回声'],
  ['心跳', '低频心跳脉动'],
  ['电话', '电话铃声'],
  ['海浪', '海浪拍岸声'],
  ['门锁', '门锁咔哒声'],
  ['风声', '夜风呼啸'],
  ['门铃', '清脆门铃声'],
];

export function normalizeScriptText(raw) {
  return String(raw ?? '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');
}

export function sha256Short(text, len = 12) {
  return crypto.createHash('sha256').update(String(text || ''), 'utf8').digest('hex').slice(0, len);
}

export function normalizeEntityKey(name) {
  return String(name || '')
    .trim()
    .replace(/[（(][^）)]*[）)]/g, '')
    .replace(/\s+/g, '')
    .toLowerCase();
}

function cleanSpeakerName(raw) {
  const cleaned = String(raw || '')
    .replace(/^\*+|\*+$/g, '')
    .replace(/[（(][^）)]*[）)]/g, '')
    .replace(/^[【\[]|[】\]]$/g, '')
    .trim();
  if (!cleaned || cleaned.length > 16) return '';
  if (/^\d+$/.test(cleaned)) return '';
  if (/[，。！？、；""''《》\/\\]/.test(cleaned)) return '';
  if (/^第[\d一二三四五六七八九十百]+[场集幕章回]/.test(cleaned)) return '';
  if (/^(?:场|场景|场次)\s*[\d一二三四五六七八九十百]+/.test(cleaned)) return '';
  if (NON_SPEAKER_LABELS.has(cleaned.toLowerCase())) return '';
  return cleaned;
}

export function parseDialogueLineStrict(line) {
  const trimmed = String(line || '').trim();
  if (!trimmed || /^#{1,4}\s/.test(trimmed) || /^>/.test(trimmed)) return null;

  let m = trimmed.match(/^\*\*([^*：:]{1,28})\*\*\s*[：:]\s*(.+)$/);
  if (!m) {
    m = trimmed.match(/^([^\s：:【\[#*>-][^：:]{0,24}?)\s*[：:]\s*(.+)$/);
  }
  if (!m) return null;

  const rawHead = m[1].trim();
  const dialogue = m[2].trim().replace(/^["“「『]|["”」』]$/g, '').trim();
  if (!dialogue) return null;

  const parenMatch = rawHead.match(/[（(]([^）)]{1,20})[）)]/);
  const qualifier = parenMatch ? parenMatch[1].trim() : '';
  const speaker = cleanSpeakerName(rawHead);
  if (!speaker) return null;

  let voiceKind = 'on_screen';
  if (/内心|独白|OS|心想|混响|心理/i.test(qualifier)) {
    voiceKind = 'inner';
  } else if (/旁白|画外|VO|电话|广播|喇叭|对讲|门外|声/i.test(qualifier)) {
    voiceKind = /旁白|VO/i.test(qualifier) ? 'voiceover' : 'off_screen';
  }

  return { speaker, emotion: qualifier, voiceKind, text: dialogue };
}

export function parseSceneHeaderLine(line) {
  const trimmed = String(line || '').trim();
  if (!trimmed || trimmed.length > 140) return null;

  // Never treat episode titles as scene headers
  if (/^(?:#{1,3}\s*)?(?:【?\s*第\s*[一二三四五六七八九十百千\d]+\s*集\s*】?|EP\s*0?\d+\b|Episode\s*\d+\b)/i.test(trimmed)) {
    return null;
  }

  // 1) English Fountain: INT. / EXT. / INT./EXT. / I/E.
  let m = trimmed.match(/^(?:#{1,4}\s*)?(INT\.?\/EXT\.?|EXT\.?\/INT\.?|I\/E\.?|INT\.?|EXT\.?|EST\.?)\s+(.+)$/i);
  if (m) {
    const ieRaw = m[1].toUpperCase();
    const rest = m[2].trim();
    return { heading: `${ieRaw.replace(/\.$/, '')}. ${rest}`, bodyPart: `${ieRaw} ${rest}` };
  }

  // 2) Numeric screenplay slug: "1-1 外 雾港码头 夜" / "1. 内 酒店 日"
  m = trimmed.match(/^(?:#{1,4}\s*)?(?:\d+[-—–]\d+|\d+[.、])\s*(.+)$/);
  if (m) {
    const rest = m[1].trim();
    if (
      /(?:内外|内景|外景|\b内\b|\b外\b|[内外]\s|[\s·\/\-](?:内|外|日|夜|黄昏|黎明|清晨|深夜|白天|夜晚|傍晚)\b|[日夜]$|场)/.test(
        rest
      ) &&
      rest.length <= 72
    ) {
      return { heading: trimmed.replace(/^#{1,4}\s*/, '').trim(), bodyPart: rest };
    }
  }

  // 3) Explicit Chinese/English scene marker: 第1场 / 场1 / 【场次1】 / Scene 1
  m = trimmed.match(
    /^(?:#{1,4}\s*)?(?:【\s*(?:第\s*[0-9一二三四五六七八九十百]+\s*场|场\s*次?\s*[0-9一二三四五六七八九十百]+|场景\s*[0-9一二三四五六七八九十百]+)\s*】|第\s*[0-9一二三四五六七八九十百]+\s*场|场\s*次?\s*[0-9一二三四五六七八九十百]+|场景\s*[0-9一二三四五六七八九十百]+|Scene\s*\d+)[\s：:·.\-—–]*(.*)$/i
  );
  if (m) {
    const heading = trimmed.replace(/^#{1,4}\s*/, '').trim();
    return { heading, bodyPart: (m[1] || heading).trim() };
  }

  // 4) Markdown ## / ### scene heading
  m = trimmed.match(/^#{2,3}\s+(.+)$/);
  if (m) {
    const rest = m[1].trim();
    return { heading: rest, bodyPart: rest };
  }

  return null;
}

function parseIntExtAndTime(headerText, bodyText) {
  const header = String(headerText || '');
  const body = String(bodyText || '');

  let intExt = '内';
  if (/(?:INT\.?\/EXT\.?|EXT\.?\/INT\.?|I\/E|内外景|内外)/i.test(header)) {
    intExt = '内外';
  } else if (/(?:\bEXT\.?\b|外景|(?:^|[\s·\/\-（(])外(?:$|[\s·\/\-）)]))/i.test(header)) {
    intExt = '外';
  } else if (/(?:\bINT\.?\b|内景|(?:^|[\s·\/\-（(])内(?:$|[\s·\/\-）)]))/i.test(header)) {
    intExt = '内';
  } else if (/(?:码头|街头|马路|广场|天台|室外|公路|港口|森林|海边|荒野|院子|胡同)/.test(header)) {
    intExt = '外';
  }

  let timeOfDay = '日';
  if (/(?:\bDAWN\b|\bSUNRISE\b|黎明|清晨|拂晓|晨光|早晨)/i.test(header)) {
    timeOfDay = '黎明';
  } else if (/(?:\bDUSK\b|\bSUNSET\b|黄昏|傍晚|夕阳|日落)/i.test(header)) {
    timeOfDay = '黄昏';
  } else if (/(?:\bNIGHT\b|\bMIDNIGHT\b|深夜|夜晚|雨夜|午夜|黑夜|(?:^|[\s·\/\-（(])夜(?:$|[\s·\/\-）)]))/i.test(header)) {
    timeOfDay = '夜';
  } else if (/(?:\bDAY\b|\bNOON\b|白天|正午|午后|上午|下午|(?:^|[\s·\/\-（(])日(?:$|[\s·\/\-）)]))/i.test(header)) {
    timeOfDay = '日';
  } else if (/(?:雨夜|夜色|深夜|午夜|霓虹|月光|路灯)/.test(body)) {
    timeOfDay = '夜';
  } else if (/(?:黄昏|夕阳|晚霞|傍晚)/.test(body)) {
    timeOfDay = '黄昏';
  } else if (/(?:黎明|晨雾|清晨|朝霞)/.test(body)) {
    timeOfDay = '黎明';
  }

  return { intExt, timeOfDay };
}

function normalizeLocationFromHeader(heading, bodyPart) {
  let loc = String(bodyPart || heading || '').trim();
  loc = loc
    .replace(/^(?:【\s*(?:第\s*[0-9一二三四五六七八九十百]+\s*场|场\s*次?\s*[0-9一二三四五六七八九十百]+|场景\s*[0-9一二三四五六七八九十百]+)\s*】)/, '')
    .replace(/^(?:第\s*[0-9一二三四五六七八九十百]+\s*场|场\s*次?\s*[0-9一二三四五六七八九十百]+|场景\s*[0-9一二三四五六七八九十百]+|Scene\s*\d+|\d+[-—–]\d+|\d+[.、])[\s：:·.\-—–]*/i, '')
    .replace(/^(?:INT\.?\/EXT\.?|EXT\.?\/INT\.?|I\/E\.?|INT\.?|EXT\.?|EST\.?)\s+/i, '')
    .replace(/\s*[-—–]\s*(?:DAY|NIGHT|DUSK|DAWN|SUNSET|SUNRISE|MORNING|EVENING|LATER|CONTINUOUS)\b.*$/i, '');

  const parts = loc
    .split(/[\s·\/|｜\-—–,，]+/)
    .map((p) => p.replace(/^[（(【\[]|[）)】\]]$/g, '').trim())
    .filter(Boolean)
    .filter(
      (p) =>
        !/^(?:内|外|内外|内景|外景|内外景|日|夜|白天|夜晚|深夜|雨夜|黄昏|傍晚|黎明|清晨|晨|午|晚|暴雨|晴|雨|雪|阴)$/i.test(
          p
        )
    );

  const clean = parts.join(' ').trim();
  return clean ? clean.slice(0, 32) : String(heading || '主场景').slice(0, 32);
}

/**
 * Deterministic scene-level dialogue extraction with exact charOffset grounding.
 */
export function extractDialoguesDeterministic(sceneBody, assets = []) {
  const body = normalizeScriptText(sceneBody);
  const lines = body.split('\n');
  const results = [];
  let cursor = 0;

  const charByKey = new Map();
  for (const a of Array.isArray(assets) ? assets : []) {
    if (a?.kind !== 'character' || !a?.name) continue;
    charByKey.set(normalizeEntityKey(a.name), a);
    for (const alias of a.aliases || []) {
      const k = normalizeEntityKey(alias);
      if (k && !charByKey.has(k)) charByKey.set(k, a);
    }
  }

  for (const line of lines) {
    const parsed = parseDialogueLineStrict(line);
    if (parsed) {
      const asset = charByKey.get(normalizeEntityKey(parsed.speaker)) || null;
      const cleanChars = parsed.text.replace(/[\s，。！？、；：""''（）()【】\[\]…—\-]/g, '');
      const estDurationSec = Number(Math.max(2.0, Math.min(8.5, cleanChars.length / 3.8 + 0.8)).toFixed(1));
      results.push({
        id: `D${results.length + 1}`,
        speaker: asset?.name || parsed.speaker,
        speakerAssetId: asset?.id || null,
        voiceKind: parsed.voiceKind,
        text: parsed.text,
        emotion: parsed.emotion || '',
        charOffset: cursor,
        estDurationSec,
      });
    }
    cursor += line.length + 1;
  }

  // Fallback for prose quotes: 「…」/“…” when no screenplay colon dialogues were found
  if (results.length === 0) {
    const quoteRe = /(?:([一-龥A-Za-z]{1,8})(?:说|道|问|喊|低声|冷笑|轻声|咬牙)[^“「『\n]{0,12})?[“「『]([^”」』\n]{2,160})[”」』]/g;
    let m;
    while ((m = quoteRe.exec(body)) !== null) {
      const rawSpeaker = cleanSpeakerName(m[1] || '');
      const text = String(m[2] || '').trim();
      if (!text) continue;
      const asset = rawSpeaker ? charByKey.get(normalizeEntityKey(rawSpeaker)) || null : null;
      const cleanChars = text.replace(/[\s，。！？、；：""''（）()【】\[\]…—\-]/g, '');
      results.push({
        id: `D${results.length + 1}`,
        speaker: asset?.name || rawSpeaker || '角色',
        speakerAssetId: asset?.id || null,
        voiceKind: 'on_screen',
        text,
        emotion: '',
        charOffset: m.index,
        estDurationSec: Number(Math.max(2.0, Math.min(8.5, cleanChars.length / 3.8 + 0.8)).toFixed(1)),
      });
    }
  }

  return results;
}

/**
 * Slice raw episode `scriptMd` into first-class `SceneEntity[]`.
 * Preserves existing `scene.id` and `shotStatus` where headings/locations match,
 * and flags `scriptDirty: true` only on scenes whose text hash changed.
 */
export function sliceScriptToScenes(
  scriptMd,
  {
    episodeId = 'ep_01',
    episodeCode = 'EP01',
    existingScenes = [],
    assets = [],
  } = {}
) {
  const normalized = normalizeScriptText(scriptMd);
  const trimmed = normalized.trim();
  if (!trimmed) return [];

  const lines = normalized.split('\n');
  const rawBlocks = [];
  let current = null;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const header = parseSceneHeaderLine(line);
    if (header) {
      if (current) {
        current.lineEnd = i; // 1-based inclusive end of previous block
        rawBlocks.push(current);
      }
      current = {
        heading: header.heading,
        bodyPart: header.bodyPart,
        lineStart: i + 1,
        lineEnd: lines.length,
        bodyLines: [],
      };
    } else if (current) {
      current.bodyLines.push(line);
    } else if (line.trim() && !/^#\s+/.test(line.trim()) && !/^>/.test(line.trim())) {
      // Preamble content before first scene header (e.g. prose/outline without scene headings)
      current = {
        heading: `${episodeCode} 主场次`,
        bodyPart: `${episodeCode} 主场次`,
        lineStart: i + 1,
        lineEnd: lines.length,
        bodyLines: [line],
        isImplicit: true,
      };
    }
  }
  if (current) {
    current.lineEnd = lines.length;
    rawBlocks.push(current);
  }

  // If unstructured long prose produced 1 huge implicit block (> 1800 chars), split softly on blank lines
  const finalBlocks = [];
  for (const blk of rawBlocks) {
    const bodyStr = blk.bodyLines.join('\n').trim();
    if (blk.isImplicit && bodyStr.length > 1800) {
      const paras = bodyStr.split(/\n\s*\n/).filter((p) => p.trim());
      let acc = [];
      let accLen = 0;
      let cursorLine = blk.lineStart;
      for (const p of paras) {
        const pLines = p.split('\n').length;
        if (accLen + p.length > 1200 && acc.length > 0) {
          const textChunk = acc.join('\n\n');
          const chunkLines = textChunk.split('\n').length;
          finalBlocks.push({
            heading: `场 ${finalBlocks.length + 1} · 剧情段落`,
            bodyPart: `场 ${finalBlocks.length + 1}`,
            lineStart: cursorLine,
            lineEnd: cursorLine + chunkLines - 1,
            bodyLines: textChunk.split('\n'),
          });
          cursorLine += chunkLines + 1;
          acc = [p];
          accLen = p.length;
        } else {
          acc.push(p);
          accLen += p.length;
        }
      }
      if (acc.length > 0) {
        const textChunk = acc.join('\n\n');
        finalBlocks.push({
          heading: `场 ${finalBlocks.length + 1} · 剧情段落`,
          bodyPart: `场 ${finalBlocks.length + 1}`,
          lineStart: cursorLine,
          lineEnd: blk.lineEnd,
          bodyLines: textChunk.split('\n'),
        });
      }
    } else {
      finalBlocks.push(blk);
    }
  }

  const prevList = Array.isArray(existingScenes) ? existingScenes : [];
  const usedPrevIds = new Set();
  const assetList = Array.isArray(assets) ? assets : [];
  const epNumMatch = String(episodeCode || '').match(/(\d+)/);
  const epNum = epNumMatch ? Number.parseInt(epNumMatch[1], 10) : 1;

  const findMatchingPrev = (sceneCode, location, idx) => {
    const normLoc = normalizeEntityKey(location);
    let hit = prevList.find((p) => p && !usedPrevIds.has(p.id) && p.sceneCode === sceneCode);
    if (!hit && normLoc) {
      hit = prevList.find(
        (p) => p && !usedPrevIds.has(p.id) && normalizeEntityKey(p.location || p.heading) === normLoc
      );
    }
    if (!hit && prevList[idx] && !usedPrevIds.has(prevList[idx].id)) {
      hit = prevList[idx];
    }
    if (hit) usedPrevIds.add(hit.id);
    return hit || null;
  };

  return finalBlocks.map((blk, idx) => {
    const sceneNumber = idx + 1;
    const sceneCode = `${epNum}-${sceneNumber}`;
    const body = blk.bodyLines.join('\n').trim();
    const { intExt, timeOfDay } = parseIntExtAndTime(blk.heading, body);
    const location = normalizeLocationFromHeader(blk.heading, blk.bodyPart);
    const fullText = `${blk.heading}\n${body}`.trim();
    const scriptHash = sha256Short(fullText, 12);

    const prev = findMatchingPrev(sceneCode, location, idx);
    const id = prev?.id || `sc_${String(episodeId || 'ep01').replace(/[^a-zA-Z0-9_]/g, '_')}_${String(sceneNumber).padStart(2, '0')}`;
    const scriptDirty = prev ? Boolean(prev.scriptHash && prev.scriptHash !== scriptHash) : false;

    // Extract dialogues & cast
    const dialogues = extractDialoguesDeterministic(body, assetList);
    const castSet = new Set(dialogues.map((d) => d.speaker).filter(Boolean));
    const castAssetIds = new Set(dialogues.map((d) => d.speakerAssetId).filter(Boolean));
    const propSet = new Set();
    const propAssetIds = new Set();
    let locationAssetId = prev?.locationAssetId || null;

    for (const a of assetList) {
      if (!a?.name) continue;
      const names = [a.name, ...(Array.isArray(a.aliases) ? a.aliases : [])].filter(Boolean);
      if (a.kind === 'scene') {
        if (
          !locationAssetId &&
          names.some((n) => location.includes(n) || n.includes(location) || blk.heading.includes(n))
        ) {
          locationAssetId = a.id;
        }
      } else if (a.kind === 'character') {
        if (names.some((n) => fullText.includes(n))) {
          castSet.add(a.name);
          castAssetIds.add(a.id);
        }
      } else if (a.kind === 'prop') {
        if (names.some((n) => fullText.includes(n))) {
          propSet.add(a.name);
          propAssetIds.add(a.id);
        }
      }
    }

    // Resolve per-scene character outfit selections from AssetCard.outfitVariants
    const characterOutfitMap = { ...(prev?.characterOutfitMap || {}) };
    const epSceneKey = `${episodeCode}-S${String(sceneNumber).padStart(2, '0')}`;
    for (const charId of castAssetIds) {
      if (characterOutfitMap[charId]) continue;
      const charAsset = assetList.find((a) => a.id === charId);
      const variants = Array.isArray(charAsset?.outfitVariants) ? charAsset.outfitVariants : [];
      const matchedVariant =
        variants.find((v) => Array.isArray(v.sceneCodes) && (v.sceneCodes.includes(sceneCode) || v.sceneCodes.includes(epSceneKey))) ||
        variants.find((v) => v.isBaseline) ||
        variants[0];
      if (matchedVariant?.id) {
        characterOutfitMap[charId] = matchedVariant.id;
      }
    }

    // Build compact summary from first action/dialogue line
    const firstNarrative = blk.bodyLines
      .map((l) => l.trim().replace(/\*\*/g, ''))
      .find((l) => l && !/^>/.test(l)) || '';
    const summary = firstNarrative.slice(0, 120) || `${location}（${intExt}/${timeOfDay}）`;

    const vfx = VFX_HINTS.filter(([kw]) => fullText.includes(kw)).map(([, label]) => label).join('、');
    const sound = SFX_HINTS.filter(([kw]) => fullText.includes(kw)).map(([, label]) => label).join('、') || '环境底噪';

    return {
      id,
      episodeId,
      sceneNumber,
      sceneCode,
      heading: blk.heading,
      location,
      intExt,
      timeOfDay,
      body,
      lineStart: blk.lineStart,
      lineEnd: blk.lineEnd,
      scriptHash,
      scriptDirty,
      summary,
      locationAssetId,
      cast: [...castSet],
      castAssetIds: [...castAssetIds],
      props: [...propSet],
      propAssetIds: [...propAssetIds],
      characterOutfitMap,
      dialogues,
      vfx,
      sound,
      shotStatus: prev?.shotStatus || 'empty',
      lastError: scriptDirty ? '' : prev?.lastError || '',
    };
  });
}

/**
 * Project backward-compatible `SceneBreakdown[]` from first-class `SceneEntity[]`.
 */
export function projectBreakdownFromScenes(scenes) {
  return (Array.isArray(scenes) ? scenes : []).map((sc) => ({
    id: sc.id,
    sceneCode: sc.sceneCode,
    heading: sc.heading,
    location: sc.location,
    intExt: sc.intExt,
    timeOfDay: sc.timeOfDay,
    summary: sc.summary,
    cast: Array.isArray(sc.cast) ? sc.cast : [],
    props: Array.isArray(sc.props) ? sc.props : [],
    vfx: sc.vfx || '',
    sound: sc.sound || '',
  }));
}

/**
 * Ensure an episode has synchronized `scenes[]`, `breakdown[]`, and `shot.sceneId` foreign keys.
 */
export function ensureEpisodeScenes(ep, assets = []) {
  if (!ep || typeof ep !== 'object') return [];
  const currentHash = sha256Short(normalizeScriptText(ep.scriptMd || ''), 16);
  const hasScenes = Array.isArray(ep.scenes) && ep.scenes.length > 0;

  if ((!hasScenes || ep.scriptContentHash !== currentHash) && String(ep.scriptMd || '').trim()) {
    ep.scenes = sliceScriptToScenes(ep.scriptMd, {
      episodeId: ep.id || 'ep_01',
      episodeCode: ep.code || 'EP01',
      existingScenes: hasScenes ? ep.scenes : ep.breakdown || [],
      assets,
    });
    ep.scriptContentHash = currentHash;
    ep.scenesUpdatedAt = new Date().toISOString();
    ep.breakdown = projectBreakdownFromScenes(ep.scenes);
  } else if (!Array.isArray(ep.scenes)) {
    ep.scenes = [];
  }

  bindLegacyShotsToScenes(ep);
  refreshSceneShotStatuses(ep);
  return ep.scenes;
}

/**
 * Backfill `shot.sceneId` for legacy shots that only stored a string `shot.scene`.
 */
export function bindLegacyShotsToScenes(ep) {
  const scenes = Array.isArray(ep?.scenes) ? ep.scenes : [];
  const shots = Array.isArray(ep?.shots) ? ep.shots : [];
  if (scenes.length === 0 || shots.length === 0) return;

  const validIds = new Set(scenes.map((s) => s.id));
  for (const shot of shots) {
    if (!shot || (shot.sceneId && validIds.has(shot.sceneId))) continue;
    const raw = normalizeEntityKey(shot.scene || '');
    const hit =
      scenes.find((sc) => raw && (raw.includes(normalizeEntityKey(sc.location)) || normalizeEntityKey(sc.heading).includes(raw))) ||
      scenes[0];
    if (hit) {
      shot.sceneId = hit.id;
    }
  }
}

/**
 * Keep each Scene's `shotStatus` in sync with actual shots belonging to that scene.
 */
export function refreshSceneShotStatuses(ep) {
  const scenes = Array.isArray(ep?.scenes) ? ep.scenes : [];
  const shots = Array.isArray(ep?.shots) ? ep.shots : [];
  for (const sc of scenes) {
    if (sc.shotStatus === 'compiling' || sc.shotStatus === 'failed') continue;
    const sceneShots = shots.filter((s) => s.sceneId === sc.id);
    if (sceneShots.length === 0) {
      sc.shotStatus = 'empty';
    } else if (sceneShots.some((s) => Array.isArray(s.auditIssues) && s.auditIssues.some((i) => i.severity === 'hard'))) {
      sc.shotStatus = 'needs_fix';
    } else {
      sc.shotStatus = 'ready';
    }
  }
}

/**
 * Verify that sliced scenes reconstruct 100% of non-empty non-heading script lines.
 */
export function verifySceneCoverage(scriptMd, scenes) {
  const lines = normalizeScriptText(scriptMd).split('\n');
  const covered = new Set();
  for (const sc of Array.isArray(scenes) ? scenes : []) {
    const start = Math.max(1, Number(sc.lineStart || 1));
    const end = Math.min(lines.length, Number(sc.lineEnd || start));
    for (let ln = start; ln <= end; ln += 1) covered.add(ln);
  }
  const missingLines = [];
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed || /^#\s+/.test(trimmed) || /^>/.test(trimmed)) continue;
    if (!covered.has(i + 1)) missingLines.push({ lineNumber: i + 1, text: trimmed });
  }
  return {
    ok: missingLines.length === 0,
    totalLines: lines.length,
    coveredCount: covered.size,
    missingLines,
  };
}
