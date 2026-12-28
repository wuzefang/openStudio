/**
 * OpenStudio — Pre-Script Concept Art, Moodboard, Multi-Version Lookdev Approval,
 * Lookbook Pitch Export & Grouped On-Set Stripboard Engine
 * (`server/conceptLookdevService.mjs`)
 *
 * Zero third-party dependencies; pure Node 22 ESM.
 * Enables real film/TV art departments & directors to start BEFORE a script exists:
 *   1. Moodboard & Location Scouting Wall (categorized visual reference cards + color palette)
 *   2. Multi-Version Asset Lookdev Approval (v1 / v2 / v3 snapshots + Approve & Lock)
 *   3. One-Click Lookbook Pitch Deck Export (standalone print-to-PDF dark cinema HTML + Markdown)
 *   4. Grouped On-Set Stripboard (auto-grouped by Location × Day/Night × Green-Screen/VFX)
 */

import fs from 'node:fs';
import path from 'node:path';

export const CONCEPT_CATEGORIES = Object.freeze([
  { id: 'mood', zh: '情绪氛围', en: 'Mood & Tone' },
  { id: 'location', zh: '堪景选址', en: 'Location Scouting' },
  { id: 'character', zh: '角色定妆', en: 'Character Lookdev' },
  { id: 'lighting', zh: '光影色卡', en: 'Lighting & Palette' },
  { id: 'prop', zh: '核心道具', en: 'Hero Props' },
]);

export function ensureConceptBoard(state) {
  if (!state.conceptBoard || typeof state.conceptBoard !== 'object') {
    state.conceptBoard = {
      pitchTitle: state.project?.title || '',
      pitchLogline: state.bible?.logline || '',
      paletteHex: ['#0F172A', '#1E293B', '#38BDF8', '#F59E0B', '#E2E8F0'],
      cards: [],
      updatedAt: new Date().toISOString(),
    };
  }
  if (!Array.isArray(state.conceptBoard.cards)) state.conceptBoard.cards = [];
  if (!Array.isArray(state.conceptBoard.paletteHex)) {
    state.conceptBoard.paletteHex = ['#0F172A', '#1E293B', '#38BDF8', '#F59E0B', '#E2E8F0'];
  }
  return state.conceptBoard;
}

export function addConceptCard(state, payload = {}) {
  const board = ensureConceptBoard(state);
  const now = new Date().toISOString();
  const card = {
    id: String(payload.id || `con_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`),
    category: ['mood', 'location', 'character', 'lighting', 'prop'].includes(payload.category)
      ? payload.category
      : 'mood',
    title: String(payload.title || 'Untitled Concept').trim(),
    imageUrl: String(payload.imageUrl || '').trim(),
    note: String(payload.note || '').trim(),
    locationTag: String(payload.locationTag || '').trim(),
    timeOfDay: String(payload.timeOfDay || '').trim(),
    colorHex: String(payload.colorHex || '').trim(),
    status: ['draft', 'approved', 'rejected'].includes(payload.status) ? payload.status : 'draft',
    createdAt: now,
    updatedAt: now,
  };
  board.cards.unshift(card);
  board.updatedAt = now;
  return card;
}

export function updateConceptCard(state, cardId, patch = {}) {
  const board = ensureConceptBoard(state);
  const card = board.cards.find((c) => c.id === cardId);
  if (!card) return null;
  const fields = ['category', 'title', 'imageUrl', 'note', 'locationTag', 'timeOfDay', 'colorHex', 'status'];
  for (const f of fields) {
    if (patch[f] !== undefined) card[f] = patch[f];
  }
  card.updatedAt = new Date().toISOString();
  board.updatedAt = card.updatedAt;
  return card;
}

export function deleteConceptCard(state, cardId) {
  const board = ensureConceptBoard(state);
  const before = board.cards.length;
  board.cards = board.cards.filter((c) => c.id !== cardId);
  board.updatedAt = new Date().toISOString();
  return board.cards.length < before;
}

/**
 * Promotes an approved (or draft) Concept Art card directly into a formal project AssetCard
 * with full visual anchor & preview image, closing the Pre-Script Concept -> Formal Lookdev loop.
 */
export function promoteConceptCardToAsset(state, cardId, { kindOverride } = {}) {
  const board = ensureConceptBoard(state);
  const card = board.cards.find((c) => c.id === cardId);
  if (!card) throw new Error('Concept card not found');
  if (!Array.isArray(state.assets)) state.assets = [];

  const kindMap = {
    character: 'character',
    location: 'scene',
    prop: 'prop',
    mood: 'style',
    lighting: 'style',
  };
  const assetKind = ['character', 'scene', 'prop', 'style', 'voice'].includes(kindOverride)
    ? kindOverride
    : kindMap[card.category] || 'scene';

  const now = new Date().toISOString();
  const existing = card.promotedAssetId
    ? state.assets.find((a) => a.id === card.promotedAssetId)
    : state.assets.find(
        (a) => a.kind === assetKind && String(a.name || '').trim().toLowerCase() === card.title.toLowerCase()
      );

  if (existing) {
    if (card.imageUrl && !existing.previewUrl) existing.previewUrl = card.imageUrl;
    if (card.note && !existing.visualAnchor) existing.visualAnchor = card.note;
    existing.updatedAt = now;
    card.status = 'approved';
    card.promotedAssetId = existing.id;
    card.updatedAt = now;
    board.updatedAt = now;
    return { asset: existing, card, created: false };
  }

  const asset = {
    id: `asset_con_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
    kind: assetKind,
    name: card.title || '未命名资产',
    role: card.locationTag || (assetKind === 'character' ? '概念定妆角色' : assetKind === 'scene' ? '概念核心场景' : '概念资产'),
    summary: card.note || `由概念美术「${card.title}」定调转入`,
    visualAnchor: [card.note, card.locationTag ? `场景：${card.locationTag}` : '', card.timeOfDay ? `光效：${card.timeOfDay}` : '']
      .filter(Boolean)
      .join(' · ') || card.title,
    previewUrl: card.imageUrl || '',
    ownership: 'user_edited',
    outfits: [],
    outfitVariants: [],
    stateTimeline: [],
    updatedAt: now,
  };
  state.assets.unshift(asset);
  card.status = 'approved';
  card.promotedAssetId = asset.id;
  card.updatedAt = now;
  board.updatedAt = now;
  return { asset, card, created: true };
}

/**
 * Adds a versioned Lookdev snapshot (v1/v2/v3) onto an existing AssetCard, or approves & locks a version.
 */
export function recordAssetLookdevVersion(asset, { imageUrl = '', prompt = '', note = '', status = 'draft', approveAndLock = false } = {}) {
  if (!asset) throw new Error('Asset not found');
  if (!Array.isArray(asset.lookdevVersions)) asset.lookdevVersions = [];
  const nextVer = asset.lookdevVersions.length + 1;
  const now = new Date().toISOString();
  const entry = {
    id: `lv_${Date.now().toString(36)}_${nextVer}`,
    version: nextVer,
    label: `v${nextVer}`,
    imageUrl: String(imageUrl || asset.previewUrl || asset.referenceUrl || '').trim(),
    prompt: String(prompt || asset.visualAnchor || asset.visualPrompt || asset.summary || '').trim(),
    note: String(note || '').trim(),
    status: approveAndLock ? 'approved' : status,
    createdAt: now,
  };
  if (approveAndLock) {
    for (const prev of asset.lookdevVersions) {
      if (prev.status === 'approved') prev.status = 'draft';
    }
    if (entry.imageUrl) {
      asset.previewUrl = entry.imageUrl;
      asset.referenceUrl = entry.imageUrl;
    }
    if (entry.prompt) {
      asset.visualAnchor = entry.prompt;
      asset.visualPrompt = entry.prompt;
    }
    asset.ownership = 'locked';
  }
  asset.lookdevVersions.push(entry);
  asset.activeLookdevVersion = nextVer;
  asset.updatedAt = now;
  return entry;
}

export function approveAssetLookdevVersion(asset, versionId, { lockAsset = true } = {}) {
  if (!asset || !Array.isArray(asset.lookdevVersions)) {
    throw new Error('Asset has no lookdev versions');
  }
  const target = asset.lookdevVersions.find((v) => v.id === versionId || v.label === versionId);
  if (!target) throw new Error('Lookdev version not found');
  for (const v of asset.lookdevVersions) {
    v.status = v.id === target.id ? 'approved' : v.status === 'rejected' ? 'rejected' : 'draft';
  }
  if (target.imageUrl) {
    asset.previewUrl = target.imageUrl;
    asset.referenceUrl = target.imageUrl;
  }
  if (target.prompt) {
    asset.visualAnchor = target.prompt;
    asset.visualPrompt = target.prompt;
  }
  asset.activeLookdevVersion = target.version;
  if (lockAsset) asset.ownership = 'locked';
  asset.updatedAt = new Date().toISOString();
  return target;
}

/**
 * Groups an episode's shots into an on-set Production Stripboard organized by:
 *   Location × Day/Night × Green-Screen / Practical VFX requirement.
 */
export function buildGroupedStripboard(episode, project = {}) {
  const shots = episode?.shots || [];
  const groupsMap = new Map();

  const detectDayNight = (text) => {
    if (/夜|凌晨|晚|午夜|night|midnight|dusk|evening|neon/i.test(text)) return 'NIGHT';
    if (/黄昏|黎明|晨|dawn|sunset|golden hour/i.test(text)) return 'DUSK/DAWN';
    return 'DAY';
  };

  const detectIntExt = (text) => {
    if (/内景|室内|棚|走廊|房间|车内|int\.|interior|studio|room|hallway/i.test(text)) return 'INT';
    if (/外景|室外|天台|街头|海边|码头|ext\.|exterior|rooftop|street|harbor/i.test(text)) return 'EXT';
    return 'INT/EXT';
  };

  for (const shot of shots) {
    const rawScene = String(shot.scene || 'Unassigned Set').trim();
    const combined = `${rawScene} ${shot.title || ''} ${shot.visualPrompt || ''} ${shot.notes || ''}`;
    const intExt = detectIntExt(combined);
    const dayNight = detectDayNight(combined);
    const mode = shot.productionMode || 'pure_ai';
    const isGreenScreen =
      mode === 'hybrid_v2v' && ['replace_bg', 'set_extension'].includes(shot.vfxOp || '')
        ? true
        : /绿幕|green screen|bluescreen|chroma/i.test(combined);
    const setupType =
      mode === 'pure_ai' || mode === 'ai_pickup'
        ? 'AI_STAGE'
        : isGreenScreen
          ? 'GREEN_SCREEN'
          : 'PRACTICAL_SET';

    const cleanLoc = rawScene
      .replace(/^(INT\.|EXT\.|INT\/EXT\.?|内景|外景)\s*/i, '')
      .replace(/[-–—]\s*(DAY|NIGHT|DUSK|DAWN|日|夜|黄昏).*$/i, '')
      .trim() || 'Stage A';

    const groupKey = `${setupType}::${intExt}::${cleanLoc.toLowerCase()}::${dayNight}`;
    if (!groupsMap.has(groupKey)) {
      groupsMap.set(groupKey, {
        id: `strip_${groupsMap.size + 1}`,
        location: cleanLoc,
        intExt,
        dayNight,
        setupType,
        needsGreenScreen: setupType === 'GREEN_SCREEN',
        needsGrayBall: mode === 'hybrid_v2v',
        shotCount: 0,
        totalDurationSec: 0,
        castSet: new Set(),
        lensesSet: new Set(),
        shots: [],
      });
    }
    const g = groupsMap.get(groupKey);
    g.shotCount += 1;
    g.totalDurationSec = Number((g.totalDurationSec + Number(shot.durationSec || 3)).toFixed(2));
    if (shot.speaker) g.castSet.add(shot.speaker);
    if (shot.plateMeta?.cameraLens) g.lensesSet.add(shot.plateMeta.cameraLens);
    if (mode === 'hybrid_v2v') g.needsGrayBall = true;
    g.shots.push({
      id: shot.id,
      code: shot.code,
      title: shot.title,
      durationSec: Number(shot.durationSec || 3),
      productionMode: mode,
      vfxOp: shot.vfxOp || '',
      slateTake: shot.plateMeta?.slateTake || '',
      logColorSpace: shot.plateMeta?.logColorSpace || '',
      hasCleanPlate: Boolean(shot.plateMeta?.cleanPlateUrl),
      hasGrayBall: Boolean(shot.plateMeta?.grayBallRefUrl || shot.plateMeta?.lightingRefUrl),
      ownership: shot.ownership,
    });
  }

  // Sort: Practical sets first, then Green Screen, then AI stage; within each group by Day then Night
  const rankSetup = { PRACTICAL_SET: 0, GREEN_SCREEN: 1, AI_STAGE: 2 };
  const rankTime = { DAY: 0, 'DUSK/DAWN': 1, NIGHT: 2 };
  const groups = Array.from(groupsMap.values())
    .sort((a, b) => {
      const ds = (rankSetup[a.setupType] ?? 9) - (rankSetup[b.setupType] ?? 9);
      if (ds !== 0) return ds;
      const dt = (rankTime[a.dayNight] ?? 9) - (rankTime[b.dayNight] ?? 9);
      if (dt !== 0) return dt;
      return b.shotCount - a.shotCount;
    })
    .map((g, idx) => ({
      order: idx + 1,
      id: g.id,
      location: g.location,
      intExt: g.intExt,
      dayNight: g.dayNight,
      setupType: g.setupType,
      needsGreenScreen: g.needsGreenScreen,
      needsGrayBall: g.needsGrayBall,
      shotCount: g.shotCount,
      totalDurationSec: g.totalDurationSec,
      cast: Array.from(g.castSet),
      lenses: Array.from(g.lensesSet),
      shots: g.shots,
    }));

  const csvCell = (v) => {
    const s = String(v ?? '').replace(/\r?\n/g, ' ');
    return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const header = ['Block', 'SetupType', 'INT_EXT', 'Location', 'DayNight', 'ShotCount', 'DurationSec', 'GreenScreen', 'GrayBallRef', 'Cast', 'Shots'];
  const csv = [
    header.map(csvCell).join(','),
    ...groups.map((g) =>
      [
        `#${g.order}`,
        g.setupType,
        g.intExt,
        g.location,
        g.dayNight,
        g.shotCount,
        g.totalDurationSec,
        g.needsGreenScreen ? 'YES' : 'NO',
        g.needsGrayBall ? 'YES' : 'NO',
        g.cast.join(' / '),
        g.shots.map((s) => s.code).join(' '),
      ]
        .map(csvCell)
        .join(',')
    ),
  ].join('\n');

  const md = [
    `# Grouped Shooting Stripboard — ${project?.title || 'OpenStudio'} (${episode?.code || 'EP01'})`,
    '',
    `Total Shoot Blocks: **${groups.length}** · Total Shots: **${shots.length}**`,
    '',
    '| Block | Setup | INT/EXT | Location | Time | Shots | Dur | Green Screen | Gray Ball | Cast |',
    '| :---: | :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :--- |',
    ...groups.map(
      (g) =>
        `| #${g.order} | \`${g.setupType}\` | ${g.intExt} | ${g.location} | ${g.dayNight} | ${g.shotCount} (${g.shots.map((s) => s.code).join(', ')}) | ${g.totalDurationSec}s | ${g.needsGreenScreen ? 'YES' : '—'} | ${g.needsGrayBall ? 'YES' : '—'} | ${g.cast.join(', ') || '—'} |`
    ),
  ].join('\n');

  return { totalBlocks: groups.length, totalShots: shots.length, groups, csv, markdown: md };
}

function escHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Generates a self-contained dark-cinema Lookbook Pitch Pack (HTML + Markdown)
 * combining Concept Moodboards, Color Palette, Location Scouting, and Approved Lookdev Assets.
 */
export function buildLookbookPack(state) {
  const board = ensureConceptBoard(state);
  const title = board.pitchTitle || state.project?.title || 'OpenStudio Lookbook';
  const logline = board.pitchLogline || state.bible?.logline || '';
  const palette = board.paletteHex || [];
  const cards = board.cards || [];
  const assets = state.assets || [];
  const generatedAt = new Date().toISOString();

  const mdLines = [
    `# Lookbook & Concept Pitch — ${title}`,
    '',
    logline ? `> ${logline}` : '',
    '',
    `Generated: ${generatedAt} · Color Palette: ${palette.join(' ')}`,
    '',
    `## Concept & Location Board (${cards.length})`,
    ...cards.map(
      (c) =>
        `- **[${c.category.toUpperCase()}] ${c.title}** (${c.status})${c.locationTag ? ` · @${c.locationTag}` : ''}${c.timeOfDay ? ` · ${c.timeOfDay}` : ''}${c.note ? ` — ${c.note}` : ''}`
    ),
    '',
    `## Approved Character / Set / Prop Lookdev (${assets.length})`,
    ...assets.map(
      (a) =>
        `- **${a.name}** (\`${a.kind || a.type || 'asset'}\` · ${a.ownership}${a.activeLookdevVersion ? ` · v${a.activeLookdevVersion}` : ''}): ${a.visualAnchor || a.visualPrompt || a.summary || a.description || '—'}`
    ),
  ];

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escHtml(title)} — OpenStudio Lookbook</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; background: #090c12; color: #e8edf5; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; padding: 40px 28px; }
  .wrap { max-width: 1120px; margin: 0 auto; }
  header { border-bottom: 1px solid rgba(255,255,255,0.1); padding-bottom: 24px; margin-bottom: 32px; }
  h1 { margin: 0; font-size: 34px; letter-spacing: -0.02em; }
  .sub { margin-top: 10px; color: #94a3b8; font-size: 15px; line-height: 1.6; }
  .swatches { display: flex; gap: 10px; margin-top: 18px; flex-wrap: wrap; }
  .swatch { display: inline-flex; align-items: center; gap: 8px; padding: 6px 10px; border-radius: 999px; background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.1); font-size: 12px; font-family: monospace; }
  .dot { width: 14px; height: 14px; border-radius: 50%; border: 1px solid rgba(255,255,255,0.2); }
  h2 { font-size: 18px; margin: 32px 0 14px; color: #38bdf8; letter-spacing: 0.02em; text-transform: uppercase; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 16px; }
  .card { background: #111622; border: 1px solid rgba(255,255,255,0.09); border-radius: 14px; overflow: hidden; }
  .thumb { height: 180px; background: #182032; display: flex; align-items: center; justify-content: center; color: #64748b; font-size: 12px; }
  .thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .card-body { padding: 14px; }
  .badge { display: inline-block; font-size: 10px; font-family: monospace; padding: 2px 7px; border-radius: 99px; background: rgba(56,189,248,0.15); color: #38bdf8; margin-right: 6px; text-transform: uppercase; }
  .badge.ok { background: rgba(16,185,129,0.16); color: #34d399; }
  .title { font-weight: 700; font-size: 15px; margin: 6px 0 4px; }
  .note { font-size: 12.5px; color: #94a3b8; line-height: 1.5; }
  footer { margin-top: 44px; padding-top: 16px; border-top: 1px solid rgba(255,255,255,0.08); font-size: 12px; color: #64748b; }
</style>
</head>
<body>
  <div class="wrap">
    <header>
      <h1>${escHtml(title)}</h1>
      <div class="sub">${escHtml(logline || 'Pre-Script Concept Art, Moodboard & Visual Lookdev Pitch Deck')}</div>
      <div class="swatches">
        ${palette.map((hex) => `<span class="swatch"><span class="dot" style="background:${escHtml(hex)}"></span>${escHtml(hex)}</span>`).join('')}
      </div>
    </header>
    <h2>Moodboard &amp; Location Scouting (${cards.length})</h2>
    <div class="grid">
      ${
        cards.length
          ? cards
              .map(
                (c) => `<div class="card">
          <div class="thumb">${c.imageUrl ? `<img src="${escHtml(c.imageUrl)}" alt="${escHtml(c.title)}" />` : escHtml(c.category.toUpperCase())}</div>
          <div class="card-body">
            <span class="badge">${escHtml(c.category)}</span>
            <span class="badge ${c.status === 'approved' ? 'ok' : ''}">${escHtml(c.status)}</span>
            <div class="title">${escHtml(c.title)}</div>
            <div class="note">${escHtml([c.locationTag, c.timeOfDay, c.note].filter(Boolean).join(' · ') || '—')}</div>
          </div>
        </div>`
              )
              .join('')
          : '<div class="note">No moodboard cards yet.</div>'
      }
    </div>
    <h2>Character · Set · Prop Lookdev (${assets.length})</h2>
    <div class="grid">
      ${assets
        .map(
          (a) => `<div class="card">
        <div class="thumb">${a.previewUrl || a.referenceUrl ? `<img src="${escHtml(a.previewUrl || a.referenceUrl)}" alt="${escHtml(a.name)}" />` : escHtml(a.kind || a.type || 'ASSET')}</div>
        <div class="card-body">
          <span class="badge">${escHtml(a.kind || a.type || 'asset')}</span>
          <span class="badge ${a.ownership === 'locked' ? 'ok' : ''}">${escHtml(a.ownership)}${a.activeLookdevVersion ? ` · v${a.activeLookdevVersion}` : ''}</span>
          <div class="title">${escHtml(a.name)}</div>
          <div class="note">${escHtml(a.visualAnchor || a.visualPrompt || a.summary || a.description || '—')}</div>
        </div>
      </div>`
        )
        .join('')}
    </div>
    <footer>Generated by OpenStudio · ${escHtml(generatedAt)} · Print to PDF via browser Cmd/Ctrl+P</footer>
  </div>
</body>
</html>`;

  return {
    title,
    cardCount: cards.length,
    assetCount: assets.length,
    html,
    markdown: mdLines.join('\n'),
  };
}
