/**
 * OpenStudio — Live-Action + AI Hybrid Film Production Engine (`server/hybridPipeline.mjs`)
 *
 * Implements the 2026 industrial hybrid film/TV pipeline:
 *   1. Shot Production Triage (`live_plate` | `hybrid_v2v` | `pure_ai` | `ai_pickup`)
 *   2. Edit-First V2V Prompt Compiler (action verbs + strict preservation + plate lighting)
 *   3. Crew Deliverables: Shooting List (Live/Green-Screen) & AI-VFX Pull Sheet (CSV/MD)
 *   4. NLE Roundtrip: Dual-Track FCPXML 1.11 + OpenTimelineIO (.otio) Export & Import
 *   5. Bundled FFmpeg Live-to-AI Bridge Frame Extractor (prev tail frame -> next head frame)
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { getFfmpegBin } from './ffmpegBinary.mjs';

const execFileAsync = promisify(execFile);

export const HYBRID_VFX_OPS = Object.freeze([
  { id: 'replace_bg', zh: '绿幕/实景换景', en: 'Replace BG', verb: 'Replace the background environment cleanly with' },
  { id: 'set_extension', zh: '场景延伸扩景', en: 'Set Extension', verb: 'Extend the physical set and architectural horizon seamlessly with' },
  { id: 'relight', zh: '视频重打光', en: 'Relight', verb: 'Relight the scene while preserving actor facial micro-expressions and wardrobe:' },
  { id: 'weather_time', zh: '改天气/昼夜', en: 'Weather / Time', verb: 'Transform the time of day and atmospheric weather naturally to' },
  { id: 'cleanup', zh: '去威亚/穿帮', en: 'Cleanup / Paint', verb: 'Cleanly remove unwanted rigs, wires, crew gear, or distractions:' },
  { id: 'add_extras', zh: '添群演/人群', en: 'Add Extras', verb: 'Add natural, non-repetitive background extras matching perspective and motion:' },
  { id: 'alt_angle', zh: '衍生新机位', en: 'Alt Angle', verb: 'Re-shoot the exact same performance from a new complementary camera angle:' },
  { id: 'face_age', zh: '减龄/替身修脸', en: 'Face / De-Age', verb: 'Subtly adjust actor age or likeness while preserving exact eye-line and speech motion:' },
  { id: 'live_bridge', zh: '实拍首尾桥接', en: 'Live Bridge', verb: 'Seamlessly bridge the live-action outgoing and incoming frames with continuous motion:' },
]);

export function findHybridVfxOp(opId) {
  return HYBRID_VFX_OPS.find((o) => o.id === opId) || HYBRID_VFX_OPS[0];
}

/**
 * Classifies an episode's shots into live_plate, hybrid_v2v, pure_ai, or ai_pickup.
 * Respects existing locked shots and preserves any manually assigned sourcePlateUrl.
 */
export function triageEpisodeHybridShots(shots = []) {
  const results = [];
  const counts = { live_plate: 0, hybrid_v2v: 0, pure_ai: 0, ai_pickup: 0 };

  for (const shot of shots) {
    const text = `${shot.scene || ''} ${shot.title || ''} ${shot.framing || ''} ${shot.cameraMove || ''} ${shot.visualPrompt || ''} ${shot.videoPrompt || ''} ${shot.notes || ''}`.toLowerCase();
    const hasDialogue = Boolean(String(shot.dialogue || '').trim());
    const hasPlate = Boolean(shot.sourcePlateUrl);

    let recommendedMode = 'live_plate';
    let recommendedVfxOp = shot.vfxOp || '';
    let reason = '核心人物表演/情感镜头，建议真人实拍保留真实演技';

    const pureAiSignals =
      /航拍|俯瞰全城|宏观|大远景|太空|飞船|巨兽|坍塌|灾难|爆炸全景|空镜|aerial|establishing|drone wide|spaceship|creature|destruction|cg landscape/i;
    const hybridSignals =
      /绿幕|威亚|跳伞|换景|扩景|重打光|日转夜|雨雪|暴雨|群演|人群|减龄|替身|特效|魔法|机甲|霓虹街|set extension|green screen|relight|crowd|wire|weather|vfx|cyberpunk/i;
    const pickupSignals =
      /桥接|过渡|转场|延展|补拍|bridge|pickup|extend|transition|insert/i;

    if (shot.productionMode && ['live_plate', 'hybrid_v2v', 'pure_ai', 'ai_pickup'].includes(shot.productionMode)) {
      recommendedMode = shot.productionMode;
      reason = '已手动标定生产模式';
    } else if (pickupSignals.test(text)) {
      recommendedMode = 'ai_pickup';
      recommendedVfxOp = recommendedVfxOp || 'live_bridge';
      reason = '过渡/补拍镜头，可用实拍首尾帧 AI 桥接免重新进组';
    } else if (pureAiSignals.test(text) && !hasDialogue && !hasPlate) {
      recommendedMode = 'pure_ai';
      reason = '高成本大远景/奇观/空镜，纯 AI 生成可省去外景与搭景费用';
    } else if (hybridSignals.test(text) || hasPlate) {
      recommendedMode = 'hybrid_v2v';
      if (/绿幕|green screen/i.test(text)) recommendedVfxOp = recommendedVfxOp || 'replace_bg';
      else if (/威亚|穿帮|wire|cleanup/i.test(text)) recommendedVfxOp = recommendedVfxOp || 'cleanup';
      else if (/群演|人群|crowd|extras/i.test(text)) recommendedVfxOp = recommendedVfxOp || 'add_extras';
      else if (/雨|雪|夜|weather|dusk|night/i.test(text)) recommendedVfxOp = recommendedVfxOp || 'weather_time';
      else if (/光|relight/i.test(text)) recommendedVfxOp = recommendedVfxOp || 'relight';
      else recommendedVfxOp = recommendedVfxOp || 'set_extension';
      reason = '真人棚内/可控实拍表演 + AI 换景/扩景/特效混制，兼顾演技与成本';
    } else if (hasDialogue || /特写|近景|中景|close|medium/i.test(text)) {
      recommendedMode = 'live_plate';
      reason = '真人对白与细腻表演镜头，实拍优先并建议定稿后锁定';
    } else {
      recommendedMode = 'pure_ai';
      reason = '非表演类环境/氛围镜头，适合 AI 辅助生成';
    }

    counts[recommendedMode] += 1;
    results.push({
      shotId: shot.id,
      code: shot.code,
      title: shot.title,
      locked: shot.ownership === 'locked',
      productionMode: recommendedMode,
      vfxOp: recommendedVfxOp || undefined,
      needsGreenScreen: recommendedMode === 'hybrid_v2v' && ['replace_bg', 'set_extension'].includes(recommendedVfxOp),
      needsLightingRef: recommendedMode === 'hybrid_v2v',
      reason,
    });
  }

  const total = Math.max(1, shots.length);
  const aiAssistedCount = counts.hybrid_v2v + counts.pure_ai + counts.ai_pickup;
  const estimatedLocationSavingsPct = Math.min(65, Math.round(((counts.pure_ai * 1.0 + counts.hybrid_v2v * 0.55 + counts.ai_pickup * 0.8) / total) * 100));

  return {
    totalShots: shots.length,
    counts,
    aiAssistedPct: Math.round((aiAssistedCount / total) * 100),
    estimatedLocationSavingsPct,
    triage: results,
  };
}

/**
 * Compiles a structured Edit-First V2V prompt for Runway Gen-4 Aleph / Kling O1 / ComfyUI V2V.
 */
export function compileHybridV2vPrompt(shot, { editPrompt = '', vfxOp = '', keepPrompt = '' } = {}) {
  const op = findHybridVfxOp(vfxOp || shot?.vfxOp || 'set_extension');
  const changeText = String(editPrompt || shot?.videoPrompt || shot?.visualPrompt || '').trim();
  const keepText = String(
    keepPrompt ||
      shot?.vfxKeepPrompt ||
      'Preserve the original live-action actor performance, facial likeness, hand movements, eye-line, and camera motion exactly.'
  ).trim();
  const lighting = String(shot?.plateMeta?.lightingNote || '').trim();
  const lens = String(shot?.plateMeta?.cameraLens || '').trim();

  const parts = [`${op.verb} ${changeText}`.trim()];
  if (lighting) parts.push(`Match live-action plate lighting: ${lighting}.`);
  if (lens) parts.push(`Match camera/lens characteristics: ${lens}.`);
  if (keepText) parts.push(`STRICT PRESERVE: ${keepText}`);
  return parts.join(' ');
}

function csvCell(v) {
  const s = String(v ?? '').replace(/\r?\n/g, ' ');
  return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * Builds an industry-standard AI-VFX Pull Sheet (CSV + Markdown) for hybrid_v2v & ai_pickup shots.
 */
export function buildVfxPullSheet(project, episode) {
  const targetShots = (episode?.shots || []).filter((s) =>
    ['hybrid_v2v', 'ai_pickup', 'pure_ai'].includes(s.productionMode || 'pure_ai')
  );
  const header = [
    'ShotCode',
    'ProductionMode',
    'VfxOp',
    'Reel',
    'TC_In',
    'TC_Out',
    'Handles',
    'DurationSec',
    'SourcePlate',
    'KeepConstraint',
    'Model',
    'Status',
  ];
  const rows = targetShots.map((s) => {
    const pm = s.plateMeta || {};
    return [
      s.code,
      s.productionMode || 'pure_ai',
      s.vfxOp || '',
      pm.reelName || '',
      pm.timecodeIn || '',
      pm.timecodeOut || '',
      pm.handlesFrames ?? 8,
      s.durationSec || 4,
      s.sourcePlateUrl || '',
      s.vfxKeepPrompt || '',
      s.model || '',
      s.ownership || 'agent_draft',
    ];
  });

  const csv = [header.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\n');
  const mdLines = [
    `# AI-VFX Pull Sheet — ${project?.title || 'OpenStudio'} (${episode?.code || 'EP01'})`,
    '',
    `Total AI / Hybrid shots: **${targetShots.length}**`,
    '',
    '| Shot | Mode | VFX Op | Reel / TC | Handles | Source Plate | Keep Constraint | Status |',
    '| :--- | :--- | :--- | :--- | :---: | :--- | :--- | :--- |',
    ...targetShots.map((s) => {
      const pm = s.plateMeta || {};
      const tc = pm.reelName || pm.timecodeIn ? `${pm.reelName || ''} ${pm.timecodeIn || ''}`.trim() : '—';
      return `| ${s.code} | \`${s.productionMode || 'pure_ai'}\` | ${s.vfxOp || '—'} | ${tc} | ${pm.handlesFrames ?? 8}f | ${s.sourcePlateUrl || '—'} | ${s.vfxKeepPrompt || '—'} | ${s.ownership} |`;
    }),
  ];

  return { count: targetShots.length, csv, markdown: mdLines.join('\n') };
}

/**
 * Builds an On-Set Live-Action Shooting List (Markdown + CSV) for live_plate & hybrid_v2v shots.
 */
export function buildShootingList(project, episode) {
  const shootShots = (episode?.shots || []).filter((s) =>
    ['live_plate', 'hybrid_v2v'].includes(s.productionMode || '')
  );
  const mdLines = [
    `# Live-Action Shooting List — ${project?.title || 'OpenStudio'} (${episode?.code || 'EP01'})`,
    '',
    `Total on-set shots: **${shootShots.length}**`,
    '',
    '| Shot | Scene | Mode | Green Screen / BG | Camera & Lens | Lighting / Gray-Ball Note | Dialogue / Action |',
    '| :--- | :--- | :--- | :---: | :--- | :--- | :--- |',
    ...shootShots.map((s) => {
      const pm = s.plateMeta || {};
      const needsGs = s.productionMode === 'hybrid_v2v' && ['replace_bg', 'set_extension'].includes(s.vfxOp || '');
      return `| ${s.code} | ${s.scene || '—'} | \`${s.productionMode}\` | ${needsGs ? 'YES' : 'Practical'} | ${pm.cameraLens || s.framing || '—'} | ${pm.lightingNote || (s.productionMode === 'hybrid_v2v' ? 'Record gray-ball ref' : '—')} | ${s.dialogue || s.title || '—'} |`;
    }),
  ];
  return { count: shootShots.length, markdown: mdLines.join('\n') };
}

function resolveLocalFileUri(relOrAbsUrl, workspaceDir) {
  if (!relOrAbsUrl || typeof relOrAbsUrl !== 'string') return '';
  if (relOrAbsUrl.startsWith('file://')) return relOrAbsUrl;
  if (/^https?:\/\//i.test(relOrAbsUrl)) return relOrAbsUrl;
  let absPath = relOrAbsUrl;
  if (relOrAbsUrl.startsWith('/media/')) {
    absPath = path.join(workspaceDir, 'media', relOrAbsUrl.slice('/media/'.length));
  } else if (relOrAbsUrl.startsWith('/exports/')) {
    absPath = path.join(workspaceDir, 'exports', relOrAbsUrl.slice('/exports/'.length));
  } else if (!path.isAbsolute(relOrAbsUrl)) {
    absPath = path.join(workspaceDir, relOrAbsUrl);
  }
  try {
    return pathToFileURL(absPath).href;
  } catch {
    return absPath;
  }
}

/**
 * Dual-Track FCPXML 1.11 generator:
 *   - V1 primary spine: raw live-action plates (`sourcePlateUrl`, or fallback `previewUrl`)
 *   - V2 connected lane="1": AI-VFX / Hybrid Comp renders (`previewUrl` when different from plate)
 */
export function buildDualTrackFcpxml({ project, episode, workspaceDir }) {
  const esc = (s) =>
    String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  const ratioMap = {
    '9:16': [1080, 1920],
    '1:1': [1080, 1080],
    '3:4': [1080, 1440],
    '4:5': [1080, 1350],
    '2.39:1': [1920, 804],
  };
  const [w, h] = ratioMap[project?.aspectRatio] || [1920, 1080];
  const shots = episode?.shots || [];
  const totalSec = shots.reduce((acc, s) => acc + Number(s.durationSec || 3), 0);

  const assetDefs = [];
  const assetIdBySrc = new Map();
  let nextResId = 2;

  const ensureAsset = (url, name, durSec) => {
    const srcUri = resolveLocalFileUri(url, workspaceDir);
    if (!srcUri) return null;
    if (assetIdBySrc.has(srcUri)) return assetIdBySrc.get(srcUri);
    const id = `r${nextResId++}`;
    assetIdBySrc.set(srcUri, id);
    const isVideo = /\.(mp4|mov|webm|mkv|mxf)(\?|$)/i.test(srcUri);
    assetDefs.push(
      `    <asset id="${id}" name="${esc(name)}" start="0s" duration="${Number(durSec || 4).toFixed(2)}s" hasVideo="1" format="r1"${isVideo ? ' hasAudio="1"' : ''}>\n      <media-rep kind="original-media" src="${esc(srcUri)}"/>\n    </asset>`
    );
    return id;
  };

  let offset = 0;
  let v2Count = 0;
  const spineItems = shots
    .map((shot) => {
      const dur = Number(shot.durationSec || 3);
      const plateUrl = shot.sourcePlateUrl || shot.previewUrl || '';
      const compUrl = shot.previewUrl && shot.sourcePlateUrl && shot.previewUrl !== shot.sourcePlateUrl ? shot.previewUrl : '';
      const v1Ref = ensureAsset(plateUrl, `${shot.code}_PLATE`, dur);
      const v2Ref = compUrl ? ensureAsset(compUrl, `${shot.code}_AI_COMP`, dur) : null;

      const noteText = `[${shot.productionMode || 'pure_ai'}${shot.vfxOp ? `:${shot.vfxOp}` : ''}] ${shot.framing || ''} | ${shot.cameraMove || ''} | ${shot.dialogue || ''}`;
      const v2Child = v2Ref
        ? (() => {
            v2Count += 1;
            return `\n              <asset-clip lane="1" name="${esc(shot.code)}_AI_VFX" ref="${v2Ref}" offset="0s" duration="${dur.toFixed(2)}s" format="r1"/>`;
          })()
        : '';

      const item = v1Ref
        ? `          <asset-clip name="${esc(shot.code)} - ${esc(shot.title)}" ref="${v1Ref}" offset="${offset.toFixed(2)}s" duration="${dur.toFixed(2)}s" format="r1">\n            <note>${esc(noteText)}</note>${v2Child}\n          </asset-clip>`
        : `          <gap name="${esc(shot.code)} - ${esc(shot.title)}" offset="${offset.toFixed(2)}s" duration="${dur.toFixed(2)}s">\n            <note>${esc(noteText)}</note>${v2Child}\n          </gap>`;

      offset += dur;
      return item;
    })
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE fcpxml>
<fcpxml version="1.11">
  <resources>
    <format id="r1" name="FFVideoFormat1080p24" frameDuration="100/2400s" width="${w}" height="${h}"/>
${assetDefs.join('\n')}
  </resources>
  <library>
    <event name="${esc(project?.title || 'OpenStudio')}">
      <project name="${esc(episode?.title || episode?.code || 'EP01')}">
        <sequence format="r1" duration="${totalSec.toFixed(2)}s">
          <spine>
${spineItems}
          </spine>
        </sequence>
      </project>
    </event>
  </library>
</fcpxml>
`;

  return { xml, shotCount: shots.length, v2CompCount: v2Count };
}

/**
 * OpenTimelineIO (OTIO) Timeline.1 JSON exporter (DaVinci Resolve 21 / OpenRV / Nuke native interchange).
 * Places Raw Live-Action Plates on V1 and AI-VFX / Hybrid Comp renders on V2.
 */
export function buildOpenTimelineIo({ project, episode, workspaceDir, fps = 24 }) {
  const shots = episode?.shots || [];
  const makeRange = (durSec) => ({
    OTIO_SCHEMA: 'TimeRange.1',
    start_time: { OTIO_SCHEMA: 'RationalTime.1', value: 0, rate: fps },
    duration: { OTIO_SCHEMA: 'RationalTime.1', value: Math.round(Number(durSec || 3) * fps), rate: fps },
  });

  const v1Children = [];
  const v2Children = [];

  for (const shot of shots) {
    const dur = Number(shot.durationSec || 3);
    const mode = shot.productionMode || 'pure_ai';
    const plateUrl = shot.sourcePlateUrl || shot.previewUrl || '';
    const hasDistinctComp = Boolean(shot.previewUrl && shot.sourcePlateUrl && shot.previewUrl !== shot.sourcePlateUrl);

    v1Children.push({
      OTIO_SCHEMA: 'Clip.2',
      name: `${shot.code} - ${shot.title || 'Shot'}`,
      source_range: makeRange(dur),
      media_reference: plateUrl
        ? {
            OTIO_SCHEMA: 'ExternalReference.1',
            target_url: resolveLocalFileUri(plateUrl, workspaceDir),
            available_range: makeRange(dur),
          }
        : { OTIO_SCHEMA: 'MissingReference.1' },
      metadata: {
        openstudio: {
          shotId: shot.id,
          code: shot.code,
          productionMode: mode,
          vfxOp: shot.vfxOp || null,
          ownership: shot.ownership,
          plateMeta: shot.plateMeta || null,
        },
      },
    });

    if (hasDistinctComp || mode === 'hybrid_v2v' || mode === 'ai_pickup') {
      const compUrl = hasDistinctComp ? shot.previewUrl : '';
      v2Children.push(
        compUrl
          ? {
              OTIO_SCHEMA: 'Clip.2',
              name: `${shot.code}_AI_COMP`,
              source_range: makeRange(dur),
              media_reference: {
                OTIO_SCHEMA: 'ExternalReference.1',
                target_url: resolveLocalFileUri(compUrl, workspaceDir),
                available_range: makeRange(dur),
              },
              metadata: {
                openstudio: {
                  shotId: shot.id,
                  code: shot.code,
                  productionMode: mode,
                  vfxOp: shot.vfxOp || null,
                  vfxKeepPrompt: shot.vfxKeepPrompt || '',
                  model: shot.model || '',
                },
              },
            }
          : {
              OTIO_SCHEMA: 'Gap.1',
              name: `${shot.code}_VFX_PENDING`,
              source_range: makeRange(dur),
              metadata: { openstudio: { shotId: shot.id, pendingVfx: true } },
            }
      );
    } else {
      v2Children.push({
        OTIO_SCHEMA: 'Gap.1',
        name: `${shot.code}_GAP`,
        source_range: makeRange(dur),
      });
    }
  }

  return {
    OTIO_SCHEMA: 'Timeline.1',
    name: `${project?.title || 'OpenStudio'} · ${episode?.code || 'EP01'}`,
    metadata: {
      openstudio: {
        projectId: project?.id || '',
        episodeId: episode?.id || '',
        aspectRatio: project?.aspectRatio || '16:9',
        exportedAt: new Date().toISOString(),
      },
    },
    tracks: {
      OTIO_SCHEMA: 'Stack.1',
      name: 'tracks',
      children: [
        { OTIO_SCHEMA: 'Track.1', name: 'V1_Live_Plates', kind: 'Video', children: v1Children },
        { OTIO_SCHEMA: 'Track.1', name: 'V2_AI_VFX_Comp', kind: 'Video', children: v2Children },
      ],
    },
  };
}

function parseFcpxmlSeconds(raw) {
  const s = String(raw || '').trim();
  if (!s) return 4;
  const frac = s.match(/^(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)s$/i);
  if (frac) {
    const den = Number(frac[2]) || 1;
    return Math.max(1, Number((Number(frac[1]) / den).toFixed(2)));
  }
  const sec = s.match(/^(\d+(?:\.\d+)?)s$/i);
  if (sec) return Math.max(1, Number(Number(sec[1]).toFixed(2)));
  return 4;
}

/**
 * Parses an imported OpenTimelineIO (.otio JSON) or FCPXML 1.11 file into structured hybrid Shot drafts.
 * Marks V1 live clips as `live_plate` (or `hybrid_v2v` when tagged with VFX/AI or overlaid on V2).
 */
export function parseNleTimelineToShots(rawContent, fileName = 'timeline.otio') {
  const text = String(rawContent || '').trim();
  if (!text) throw new Error('NLE timeline file is empty');
  const now = new Date().toISOString();

  // 1. OpenTimelineIO (.otio JSON)
  if (text.startsWith('{') || /\.otio$/i.test(fileName)) {
    const parsed = JSON.parse(text);
    const tracks = parsed?.tracks?.children || [];
    const videoTracks = tracks.filter((tr) => String(tr?.kind || '').toLowerCase() === 'video');
    const v1 = videoTracks[0]?.children || [];
    const v2 = videoTracks[1]?.children || [];

    const clips = v1.filter((c) => String(c?.OTIO_SCHEMA || '').startsWith('Clip'));
    const shots = clips.map((clip, idx) => {
      const rate = Number(clip?.source_range?.duration?.rate || 24);
      const val = Number(clip?.source_range?.duration?.value || rate * 4);
      const durSec = Math.max(1, Math.min(30, Number((val / rate).toFixed(2))));
      const targetUrl = clip?.media_reference?.target_url || '';
      const meta = clip?.metadata?.openstudio || {};
      const v2Item = v2[idx];
      const hasV2 = v2Item && String(v2Item?.OTIO_SCHEMA || '').startsWith('Clip');
      const v2Url = hasV2 ? v2Item?.media_reference?.target_url || '' : '';
      const isVfxMarked = Boolean(hasV2 || meta.vfxOp || /vfx|ai|green|comp/i.test(clip.name || ''));

      const productionMode =
        meta.productionMode || (isVfxMarked ? 'hybrid_v2v' : targetUrl ? 'live_plate' : 'pure_ai');

      return {
        id: `shot_nle_${Date.now().toString(36)}_${idx + 1}`,
        code: meta.code || `S01·${String(idx + 1).padStart(2, '0')}`,
        scene: parsed.name || 'NLE Import',
        title: String(clip.name || `Shot ${idx + 1}`).replace(/^S\d+·\d+\s*-\s*/, ''),
        durationSec: durSec,
        framing: 'Medium',
        cameraMove: 'Plate Motion',
        speaker: '',
        dialogue: '',
        visualPrompt: clip.name || '',
        videoPrompt: '',
        audioNote: '',
        model: productionMode === 'hybrid_v2v' ? 'kling-video-o1' : 'doubao-seedance-2-6-pro',
        castIds: [],
        ownership: productionMode === 'live_plate' ? 'locked' : 'external_import',
        previewUrl: v2Url || targetUrl || '',
        sourcePlateUrl: targetUrl || '',
        sourcePlateType: /\.(mp4|mov|webm|mxf)(\?|$)/i.test(targetUrl) ? 'video' : 'image',
        mediaType: /\.(mp4|mov|webm|mxf)(\?|$)/i.test(v2Url || targetUrl) ? 'video' : 'image',
        productionMode,
        vfxOp: meta.vfxOp || (productionMode === 'hybrid_v2v' ? 'set_extension' : undefined),
        vfxKeepPrompt: meta.vfxKeepPrompt || '',
        plateMeta: meta.plateMeta || { handlesFrames: 8 },
        notes: `Imported from OTIO (${fileName})`,
        updatedAt: now,
      };
    });

    return { format: 'otio', timelineName: parsed.name || fileName, shots };
  }

  // 2. FCPXML 1.11 XML
  if (text.includes('<fcpxml') || /\.fcpxml$/i.test(fileName)) {
    const assetMap = new Map();
    const assetRegex = /<asset\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/asset>/gi;
    let am;
    while ((am = assetRegex.exec(text)) !== null) {
      const srcMatch = am[2].match(/\bsrc="([^"]+)"/i);
      if (srcMatch) assetMap.set(am[1], srcMatch[1]);
    }

    const shots = [];
    const clipRegex = /<(asset-clip|gap)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/gi;
    let cm;
    let idx = 0;
    while ((cm = clipRegex.exec(text)) !== null) {
      const attrs = cm[2] || '';
      const inner = cm[3] || '';
      // Skip nested lane clips (captured as V2 comp inside parent V1)
      if (/\blane="/i.test(attrs)) continue;
      idx += 1;
      const name = (attrs.match(/\bname="([^"]+)"/i) || [])[1] || `Shot ${idx}`;
      const ref = (attrs.match(/\bref="([^"]+)"/i) || [])[1] || '';
      const durStr = (attrs.match(/\bduration="([^"]+)"/i) || [])[1] || '4s';
      const durSec = parseFcpxmlSeconds(durStr);
      const plateUrl = ref ? assetMap.get(ref) || '' : '';
      const note = ((inner.match(/<note>([\s\S]*?)<\/note>/i) || [])[1] || '').trim();
      const v2Match = inner.match(/<asset-clip\b[^>]*\blane="1"[^>]*\bref="([^"]+)"/i);
      const v2Url = v2Match ? assetMap.get(v2Match[1]) || '' : '';
      const isHybrid = Boolean(v2Url || /hybrid_v2v|vfx|green|ai_comp/i.test(`${name} ${note}`));
      const productionMode = isHybrid ? 'hybrid_v2v' : plateUrl ? 'live_plate' : 'pure_ai';

      shots.push({
        id: `shot_xml_${Date.now().toString(36)}_${idx}`,
        code: `S01·${String(idx).padStart(2, '0')}`,
        scene: 'FCPXML Import',
        title: name.replace(/^S\d+·\d+\s*-\s*/, ''),
        durationSec: durSec,
        framing: 'Medium',
        cameraMove: 'Plate Motion',
        speaker: '',
        dialogue: '',
        visualPrompt: note || name,
        videoPrompt: '',
        audioNote: '',
        model: productionMode === 'hybrid_v2v' ? 'kling-video-o1' : 'doubao-seedance-2-6-pro',
        castIds: [],
        ownership: productionMode === 'live_plate' ? 'locked' : 'external_import',
        previewUrl: v2Url || plateUrl || '',
        sourcePlateUrl: plateUrl || '',
        sourcePlateType: /\.(mp4|mov|webm|mxf)(\?|$)/i.test(plateUrl) ? 'video' : 'image',
        mediaType: /\.(mp4|mov|webm|mxf)(\?|$)/i.test(v2Url || plateUrl) ? 'video' : 'image',
        productionMode,
        vfxOp: productionMode === 'hybrid_v2v' ? 'set_extension' : undefined,
        plateMeta: { handlesFrames: 8 },
        notes: note || `Imported from FCPXML (${fileName})`,
        updatedAt: now,
      });
    }

    return { format: 'fcpxml', timelineName: fileName, shots };
  }

  throw new Error('Unsupported timeline format. Please upload .otio or .fcpxml');
}

/**
 * Extracts the tail frame of the outgoing live-action clip and head frame of the incoming clip
 * via bundled static FFmpeg so an AI pickup shot bridges two real shots seamlessly.
 */
export async function extractLiveBridgeFrames({ prevUrl, nextUrl, workspaceDir, shotCode = 'BRIDGE' }) {
  const mediaDir = path.join(workspaceDir, 'media');
  fs.mkdirSync(mediaDir, { recursive: true });
  const ffmpegBin = getFfmpegBin();

  const resolveAbs = (u) => {
    if (!u || typeof u !== 'string') return '';
    if (u.startsWith('/media/')) return path.join(mediaDir, u.slice('/media/'.length));
    if (u.startsWith('file://')) return decodeURIComponent(u.replace(/^file:\/\//, ''));
    return path.isAbsolute(u) ? u : '';
  };

  const extractOne = async (url, position, suffix) => {
    if (!url) return '';
    if (/\.(png|jpe?g|webp|svg)(\?|$)/i.test(url)) return url;
    const abs = resolveAbs(url);
    if (!abs || !fs.existsSync(abs)) return '';
    const outName = `bridge_${shotCode.replace(/[^a-zA-Z0-9_-]/g, '_')}_${suffix}_${Date.now().toString(36)}.png`;
    const outPath = path.join(mediaDir, outName);
    const args =
      position === 'tail'
        ? ['-y', '-sseof', '-0.12', '-i', abs, '-vframes', '1', '-q:v', '2', outPath]
        : ['-y', '-ss', '0.04', '-i', abs, '-vframes', '1', '-q:v', '2', outPath];
    try {
      await execFileAsync(ffmpegBin, args, { timeout: 20000 });
      if (fs.existsSync(outPath)) return `/media/${outName}`;
    } catch {
      // fallback silently if ffmpeg unavailable in headless env
    }
    return '';
  };

  const [firstFrameUrl, endFrameUrl] = await Promise.all([
    extractOne(prevUrl, 'tail', 'first'),
    extractOne(nextUrl, 'head', 'last'),
  ]);

  return { firstFrameUrl, endFrameUrl };
}
