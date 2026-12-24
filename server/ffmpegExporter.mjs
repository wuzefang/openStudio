import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { getFfmpegBin, getFfprobeBin } from './ffmpegBinary.mjs';

const VIDEO_EXTS = new Set(['.mp4', '.mov', '.webm', '.mkv', '.m4v']);
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp']);
const BUNDLE_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.svg']);
const AUDIO_EXTS = new Set(['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac', '.opus', '.webm']);
const SLATE_PALETTE = ['#0f172a', '#131c31', '#162033', '#111b2c', '#182236', '#0d1829'];
const FPS = 24;

function resolveTargetResolution(aspectRatio) {
  switch (String(aspectRatio || '').trim()) {
    case '9:16':
      return { width: 720, height: 1280 };
    case '3:4':
      return { width: 720, height: 960 };
    case '4:5':
      return { width: 768, height: 960 };
    case '1:1':
      return { width: 960, height: 960 };
    case '2.39:1':
      return { width: 1280, height: 536 };
    default:
      return { width: 1280, height: 720 };
  }
}

function sanitizeFileToken(raw, fallback = 'canvas') {
  const cleaned = String(raw || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
  return cleaned || fallback;
}

function clampNumber(raw, minVal, maxVal, fallback) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(maxVal, Math.max(minVal, n));
}

function clampDuration(raw, minSec = 2, maxSec = 15, fallback = 3) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(maxSec, Math.max(minSec, n));
}

function formatSrtTime(sec) {
  const totalMs = Math.max(0, Math.round(sec * 1000));
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const s = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const m = totalMin % 60;
  const h = Math.floor(totalMin / 60);
  const pad2 = (v) => String(v).padStart(2, '0');
  const pad3 = (v) => String(v).padStart(3, '0');
  return `${pad2(h)}:${pad2(m)}:${pad2(s)},${pad3(ms)}`;
}

function getNodeBestPreviewUrl(node) {
  const nd = node?.data || {};
  const takes = Array.isArray(nd.takeHistory) ? nd.takeHistory : [];
  if (takes.length > 0) {
    const idx = Math.min(Math.max(0, Number(nd.activeTakeIndex ?? 0)), takes.length - 1);
    if (takes[idx]?.previewUrl) return takes[idx].previewUrl;
  }
  return nd.previewUrl || nd.fileUrl || null;
}

function resolveDiskMediaPath(previewUrl, workspaceDir) {
  if (!previewUrl || typeof previewUrl !== 'string' || !workspaceDir) return null;
  const cleaned = previewUrl.split('?')[0].split('#')[0].trim();
  if (!cleaned || cleaned.startsWith('data:') || /^https?:\/\//i.test(cleaned)) {
    return null;
  }
  const baseName = path.basename(cleaned);
  if (!baseName) return null;

  const mediaCandidate = path.join(workspaceDir, 'media', baseName);
  if (fs.existsSync(mediaCandidate) && fs.statSync(mediaCandidate).isFile()) {
    return mediaCandidate;
  }

  // Also allow local /exports/ references safely scoped inside workspaceDir/exports
  if (cleaned.startsWith('/exports/') || cleaned.startsWith('exports/')) {
    const exportCandidate = path.join(workspaceDir, 'exports', baseName);
    if (fs.existsSync(exportCandidate) && fs.statSync(exportCandidate).isFile()) {
      return exportCandidate;
    }
  }
  return null;
}

function classifyMediaFile(filePath) {
  if (!filePath) return 'slate';
  const ext = path.extname(filePath).toLowerCase();
  if (VIDEO_EXTS.has(ext)) return 'video';
  if (IMAGE_EXTS.has(ext)) return 'image';
  // .svg placeholders or unsupported formats render via safe lavfi cinema slate
  return 'slate';
}

function sortNodesByPosition(nodes) {
  return [...nodes].sort((a, b) => {
    const dx = (Number(a?.x) || 0) - (Number(b?.x) || 0);
    if (dx !== 0) return dx;
    return (Number(a?.y) || 0) - (Number(b?.y) || 0);
  });
}

function collectVisualClips(episode, workspaceDir) {
  const shots = Array.isArray(episode?.shots) ? episode.shots : [];
  const nodes = Array.isArray(episode?.canvasNodes) ? episode.canvasNodes : [];

  if (shots.length > 0) {
    const nodesByRefId = new Map();
    for (const n of nodes) {
      if (n.refId) nodesByRefId.set(n.refId, n);
    }
    return shots.map((shot, idx) => {
      let previewUrl = shot.previewUrl || null;
      const linkedNode = nodesByRefId.get(shot.id);
      const nodePreview = linkedNode ? getNodeBestPreviewUrl(linkedNode) : null;
      const shotDisk = resolveDiskMediaPath(previewUrl, workspaceDir);
      const shotKind = classifyMediaFile(shotDisk);
      if (shotKind === 'slate' && nodePreview) {
        const nodeDisk = resolveDiskMediaPath(nodePreview, workspaceDir);
        if (classifyMediaFile(nodeDisk) !== 'slate') {
          previewUrl = nodePreview;
        }
      }
      const diskPath = resolveDiskMediaPath(previewUrl, workspaceDir);
      const kind = classifyMediaFile(diskPath);
      const durationSec =
        kind === 'image'
          ? clampDuration(shot.durationSec, 2, 6, 3)
          : clampDuration(shot.durationSec, 1.5, 15, 3);
      return {
        index: idx,
        code: shot.code || `S${String(idx + 1).padStart(2, '0')}`,
        title: shot.title || shot.code || `Shot ${idx + 1}`,
        framing: shot.framing || '',
        cameraMove: shot.cameraMove || '',
        speaker: shot.speaker || '',
        dialogue: shot.dialogue || '',
        diskPath,
        kind,
        durationSec,
      };
    });
  }

  // Fallback for single-canvas / short film / commercial projects: collect visual canvasNodes sorted by X
  const visualTypes = new Set(['video', 'image', 'shot', 'stage3d']);
  const allVisual = sortNodesByPosition(nodes.filter((n) => visualTypes.has(n?.type)));
  const withPreview = allVisual.filter((n) => Boolean(getNodeBestPreviewUrl(n)));
  const chosenNodes = withPreview.length > 0 ? withPreview : allVisual;

  return chosenNodes.map((n, idx) => {
    const previewUrl = getNodeBestPreviewUrl(n);
    const diskPath = resolveDiskMediaPath(previewUrl, workspaceDir);
    const kind = classifyMediaFile(diskPath);
    const durationSec =
      kind === 'image'
        ? clampDuration(n.data?.durationSec, 2, 6, 3)
        : clampDuration(n.data?.durationSec, 2, 12, 3.5);
    return {
      index: idx,
      title: n.title || `Node ${idx + 1}`,
      speaker: String(n.data?.speaker || ''),
      dialogue: String(n.data?.dialogue || n.data?.subtitleText || ''),
      diskPath,
      kind,
      durationSec,
    };
  });
}

function hasAudioStream(filePath) {
  try {
    const out = execFileSync(
      getFfprobeBin(),
      [
        '-v',
        'error',
        '-select_streams',
        'a',
        '-show_entries',
        'stream=index',
        '-of',
        'csv=p=0',
        filePath,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'], timeout: 10000, windowsHide: true }
    );
    return out.toString('utf8').trim().length > 0;
  } catch {
    return false;
  }
}

function probeDurationSec(filePath) {
  try {
    const out = execFileSync(
      getFfprobeBin(),
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        filePath,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'], timeout: 10000, windowsHide: true }
    );
    const parsed = Number(out.toString('utf8').trim());
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

function runFfmpeg(args, options = {}) {
  const timeoutMs = typeof options === 'number' ? options : (options.timeoutMs ?? 90000);
  const cwd = typeof options === 'object' ? options.cwd : undefined;
  execFileSync(getFfmpegBin(), args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: timeoutMs,
    windowsHide: true,
    ...(cwd ? { cwd } : {}),
  });
}

function collectRealAudioTracks(episode, workspaceDir) {
  const tracks = [];
  const seenDiskPaths = new Set();

  const audioClips = Array.isArray(episode?.audioClips) ? episode.audioClips : [];
  for (let i = 0; i < audioClips.length; i++) {
    const clip = audioClips[i];
    if (!clip || clip.muted) continue;
    const rawUrl = clip.fileUrl || clip.previewUrl || clip.url || '';
    const diskPath = resolveDiskMediaPath(rawUrl, workspaceDir);
    if (!diskPath) continue;
    const ext = path.extname(diskPath).toLowerCase();
    if (!AUDIO_EXTS.has(ext) || !hasAudioStream(diskPath)) continue;

    const probedDur = probeDurationSec(diskPath);
    const clipDur = Number(clip.durationSec);
    const durationSec = Number.isFinite(clipDur) && clipDur > 0 ? clipDur : probedDur;
    tracks.push({
      id: clip.id || `clip_${i}`,
      track: ['dialogue', 'sfx', 'bgm'].includes(clip.track) ? clip.track : 'sfx',
      title: clip.title || `Audio ${i + 1}`,
      startSec: Math.max(0, Number(clip.startSec) || 0),
      durationSec,
      volume: clampNumber(clip.volume, 0, 2, clip.track === 'bgm' ? 0.35 : 0.9),
      diskPath,
      text: String(clip.text || ''),
    });
    seenDiskPaths.add(diskPath);
  }

  // Also pick up real canvas `audio` nodes (for single-canvas / MV / audio workflows)
  const audioNodes = sortNodesByPosition(
    (Array.isArray(episode?.canvasNodes) ? episode.canvasNodes : []).filter((n) => n?.type === 'audio')
  );
  for (let i = 0; i < audioNodes.length; i++) {
    const node = audioNodes[i];
    const url = getNodeBestPreviewUrl(node);
    const diskPath = resolveDiskMediaPath(url, workspaceDir);
    if (!diskPath || seenDiskPaths.has(diskPath)) continue;
    const ext = path.extname(diskPath).toLowerCase();
    if (!AUDIO_EXTS.has(ext) || !hasAudioStream(diskPath)) continue;

    const nd = node.data || {};
    const mode = String(nd.mode || '').toLowerCase();
    const inferredTrack = mode.includes('bgm') || mode.includes('music')
      ? 'bgm'
      : mode.includes('sfx')
        ? 'sfx'
        : 'dialogue';
    const probedDur = probeDurationSec(diskPath);
    const explicitDur = Number(nd.durationSec);
    const durationSec = Number.isFinite(explicitDur) && explicitDur > 0 ? explicitDur : probedDur;

    tracks.push({
      id: node.id || `aud_node_${i}`,
      track: inferredTrack,
      title: node.title || `Audio Node ${i + 1}`,
      startSec: Math.max(0, Number(nd.startSec) || 0),
      durationSec,
      volume: clampNumber(nd.volume, 0, 2, inferredTrack === 'bgm' ? 0.35 : 0.95),
      diskPath,
      text: String(nd.prompt || nd.text || ''),
    });
    seenDiskPaths.add(diskPath);
  }

  return tracks;
}

function buildDialogueDuckIntervals(tracks) {
  const raw = tracks
    .filter((t) => t.track === 'dialogue' && t.durationSec > 0)
    .map((t) => [t.startSec, t.startSec + t.durationSec])
    .sort((a, b) => a[0] - b[0]);

  if (raw.length === 0) return [];

  const merged = [raw[0]];
  for (let i = 1; i < raw.length; i++) {
    const prev = merged[merged.length - 1];
    const cur = raw[i];
    if (cur[0] <= prev[1] + 0.35) {
      prev[1] = Math.max(prev[1], cur[1]);
    } else {
      merged.push(cur);
    }
  }
  return merged.slice(0, 48);
}

function buildTrackFilterChain({ inputIdx, track, outputLabel, dialogueIntervals }) {
  const filters = ['aresample=44100', 'aformat=sample_fmts=fltp:channel_layouts=stereo'];

  if (track.durationSec > 0) {
    filters.push(`atrim=0:${track.durationSec.toFixed(3)}`, 'asetpts=PTS-STARTPTS');
  }

  const delayMs = Math.max(0, Math.round(track.startSec * 1000));
  if (delayMs > 0) {
    filters.push(`adelay=${delayMs}:all=1`);
  }

  const baseVol = clampNumber(track.volume, 0, 2, 1);
  if (track.track === 'bgm' && dialogueIntervals.length > 0) {
    const duckVol = Math.max(0.05, baseVol * 0.28);
    const cond = dialogueIntervals
      .map(([s, e]) => `between(t,${s.toFixed(2)},${e.toFixed(2)})`)
      .join('+');
    filters.push(`volume='if(gt(${cond},0),${duckVol.toFixed(3)},${baseVol.toFixed(3)})':eval=frame`);
  } else {
    filters.push(`volume=${baseVol.toFixed(3)}`);
  }

  return `[${inputIdx}:a]${filters.join(',')}[${outputLabel}]`;
}

function renderVideoSegment({ clip, outPath, width, height }) {
  const dur = clip.durationSec;
  const fadeDur = Math.min(0.35, Math.max(0.15, dur / 6));
  const fadeOutStart = Math.max(0, dur - fadeDur).toFixed(2);
  const vf = [
    `scale=${width}:${height}:force_original_aspect_ratio=decrease`,
    `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=#0b101b`,
    'setsar=1',
    `fps=${FPS}`,
    `fade=t=in:st=0:d=${fadeDur.toFixed(2)}`,
    `fade=t=out:st=${fadeOutStart}:d=${fadeDur.toFixed(2)}`,
    'format=yuv420p',
  ].join(',');

  const withAudio = hasAudioStream(clip.diskPath);
  const args = withAudio
    ? [
        '-y',
        '-i',
        clip.diskPath,
        '-t',
        dur.toFixed(2),
        '-vf',
        vf,
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '22',
        '-pix_fmt',
        'yuv420p',
        '-r',
        String(FPS),
        '-c:a',
        'aac',
        '-ar',
        '44100',
        '-ac',
        '2',
        '-b:a',
        '128k',
        '-shortest',
        outPath,
      ]
    : [
        '-y',
        '-i',
        clip.diskPath,
        '-f',
        'lavfi',
        '-i',
        'anullsrc=channel_layout=stereo:sample_rate=44100',
        '-t',
        dur.toFixed(2),
        '-map',
        '0:v:0',
        '-map',
        '1:a:0',
        '-vf',
        vf,
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '22',
        '-pix_fmt',
        'yuv420p',
        '-r',
        String(FPS),
        '-c:a',
        'aac',
        '-ar',
        '44100',
        '-ac',
        '2',
        '-b:a',
        '128k',
        '-shortest',
        outPath,
      ];

  runFfmpeg(args);
  return withAudio;
}

function renderImageSegment({ clip, outPath, width, height }) {
  const dur = clampDuration(clip.durationSec, 2, 6, 3);
  const fadeDur = Math.min(0.4, Math.max(0.18, dur / 6));
  const fadeOutStart = Math.max(0, dur - fadeDur).toFixed(2);
  const totalFrames = Math.max(FPS, Math.round(dur * FPS));

  const zoomW = width * 2;
  const zoomH = height * 2;
  const vf = [
    `scale=${zoomW}:${zoomH}:force_original_aspect_ratio=decrease`,
    `pad=${zoomW}:${zoomH}:(ow-iw)/2:(oh-ih)/2:color=#0b101b`,
    `zoompan=z='min(zoom+0.0007,1.06)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${totalFrames}:s=${width}x${height}:fps=${FPS}`,
    'setsar=1',
    `fade=t=in:st=0:d=${fadeDur.toFixed(2)}`,
    `fade=t=out:st=${fadeOutStart}:d=${fadeDur.toFixed(2)}`,
    'format=yuv420p',
  ].join(',');

  const args = [
    '-y',
    '-loop',
    '1',
    '-i',
    clip.diskPath,
    '-f',
    'lavfi',
    '-i',
    'anullsrc=channel_layout=stereo:sample_rate=44100',
    '-t',
    dur.toFixed(2),
    '-map',
    '0:v:0',
    '-map',
    '1:a:0',
    '-vf',
    vf,
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '22',
    '-pix_fmt',
    'yuv420p',
    '-r',
    String(FPS),
    '-c:a',
    'aac',
    '-ar',
    '44100',
    '-ac',
    '2',
    '-b:a',
    '128k',
    '-shortest',
    outPath,
  ];

  runFfmpeg(args);
}

function renderSlateSegment({ clip, outPath, width, height }) {
  const dur = clampDuration(clip.durationSec, 1.5, 10, 3);
  const fadeDur = Math.min(0.4, Math.max(0.18, dur / 6));
  const fadeOutStart = Math.max(0, dur - fadeDur).toFixed(2);
  const slateColor = SLATE_PALETTE[clip.index % SLATE_PALETTE.length];

  const vf = [
    'vignette=PI/4.5',
    `fade=t=in:st=0:d=${fadeDur.toFixed(2)}`,
    `fade=t=out:st=${fadeOutStart}:d=${fadeDur.toFixed(2)}`,
    'format=yuv420p',
  ].join(',');

  const args = [
    '-y',
    '-f',
    'lavfi',
    '-i',
    `color=c=${slateColor}:s=${width}x${height}:d=${dur.toFixed(2)}:r=${FPS}`,
    '-f',
    'lavfi',
    '-i',
    'anullsrc=channel_layout=stereo:sample_rate=44100',
    '-t',
    dur.toFixed(2),
    '-map',
    '0:v:0',
    '-map',
    '1:a:0',
    '-vf',
    vf,
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '23',
    '-pix_fmt',
    'yuv420p',
    '-r',
    String(FPS),
    '-c:a',
    'aac',
    '-ar',
    '44100',
    '-ac',
    '2',
    '-b:a',
    '128k',
    '-shortest',
    outPath,
  ];

  runFfmpeg(args);
}

function writeMatchingSrt(clips, audioClips, srtPath) {
  const cues = [];
  let cursor = 0;
  for (const clip of clips) {
    const start = cursor;
    const end = cursor + clip.durationSec;
    const text = String(clip.dialogue || '').trim();
    if (text) {
      const line = clip.speaker ? `${clip.speaker}：${text}` : text;
      cues.push(`${cues.length + 1}\n${formatSrtTime(start)} --> ${formatSrtTime(end)}\n${line}`);
    }
    cursor = end;
  }

  // Fallback: derive subtitles from dialogue audioClips if visual clips carry no dialogue
  if (cues.length === 0 && Array.isArray(audioClips)) {
    const dlgClips = audioClips
      .filter((c) => c && !c.muted && c.track === 'dialogue' && String(c.text || '').trim())
      .sort((a, b) => (Number(a.startSec) || 0) - (Number(b.startSec) || 0));
    for (const c of dlgClips) {
      const start = Math.max(0, Number(c.startSec) || 0);
      const dur = Math.max(0.8, Number(c.durationSec) || 3);
      cues.push(`${cues.length + 1}\n${formatSrtTime(start)} --> ${formatSrtTime(start + dur)}\n${String(c.text).trim()}`);
    }
  }

  if (cues.length === 0) return false;
  fs.writeFileSync(srtPath, `${cues.join('\n\n')}\n`, 'utf8');
  return true;
}

/**
 * Stitch episode shots (or fallback X-sorted visual canvasNodes) into a real playable H.264 MP4 via host FFmpeg,
 * with real multi-track audio mixing (A1 dialogue / A2 sfx / A3 bgm + automatic BGM ducking) and optional SRT burn-in.
 *
 * @param {{ episode: any, workspaceDir: string, project?: any, burnSubtitles?: boolean }} params
 */
export async function exportRealFfmpegMp4({ episode, workspaceDir, project, burnSubtitles = false }) {
  const exportsDir = path.join(workspaceDir, 'exports');
  fs.mkdirSync(exportsDir, { recursive: true });

  const clips = collectVisualClips(episode, workspaceDir);
  if (clips.length === 0) {
    return {
      ok: false,
      error: '当前分集或画布尚无镜头与视觉素材节点，请先在画布或分镜台添加素材后再导出成片。',
      fileName: null,
      filePath: null,
      downloadUrl: null,
      srtUrl: null,
      durationSec: 0,
      segmentCount: 0,
      sizeBytes: 0,
      usedFfmpeg: false,
      audioTrackCount: 0,
      hasRealAudioMix: false,
      burnedSubtitles: false,
    };
  }

  const { width, height } = resolveTargetResolution(project?.aspectRatio);
  const epCode = sanitizeFileToken(episode?.code, 'canvas');
  const fileName = `${epCode}_master.mp4`;
  const srtFileName = `${epCode}_master.srt`;
  const outMp4Path = path.join(exportsDir, fileName);
  const outSrtPath = path.join(exportsDir, srtFileName);
  const tmpDir = path.join(exportsDir, `.tmp_stitch_${epCode}_${Date.now().toString(36)}`);

  fs.mkdirSync(tmpDir, { recursive: true });

  try {
    const segmentPaths = [];
    let totalDurationSec = 0;
    let hasEmbeddedVideoAudio = false;

    for (let i = 0; i < clips.length; i++) {
      const clip = clips[i];
      const segPath = path.join(tmpDir, `seg_${String(i).padStart(3, '0')}.mp4`);

      if (clip.kind === 'video') {
        const hadAudio = renderVideoSegment({ clip, outPath: segPath, width, height });
        if (hadAudio) hasEmbeddedVideoAudio = true;
      } else if (clip.kind === 'image') {
        renderImageSegment({ clip, outPath: segPath, width, height });
      } else {
        renderSlateSegment({ clip, outPath: segPath, width, height });
      }

      segmentPaths.push(segPath);
      totalDurationSec += clip.durationSec;
    }

    const concatListPath = path.join(tmpDir, 'concat_list.txt');
    const concatContent = segmentPaths
      .map((segPath) => `file '${segPath.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`)
      .join('\n');
    fs.writeFileSync(concatListPath, `${concatContent}\n`, 'utf8');

    const realAudioTracks = collectRealAudioTracks(episode, workspaceDir);
    const hasSrt = writeMatchingSrt(clips, episode?.audioClips, outSrtPath);
    const shouldBurn = Boolean(burnSubtitles && hasSrt);
    const needsPostPass = realAudioTracks.length > 0 || shouldBurn;

    const stitchedPath = needsPostPass ? path.join(tmpDir, 'stitched_base.mp4') : outMp4Path;

    runFfmpeg(
      [
        '-y',
        '-f',
        'concat',
        '-safe',
        '0',
        '-i',
        concatListPath,
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '22',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-ar',
        '44100',
        '-ac',
        '2',
        '-b:a',
        '128k',
        '-movflags',
        '+faststart',
        stitchedPath,
      ],
      180000
    );

    let burnedSubtitles = false;
    if (needsPostPass) {
      const postArgs = ['-y', '-i', stitchedPath];
      const filterParts = [];
      const mixLabels = [];

      if (realAudioTracks.length > 0) {
        const dialogueIntervals = buildDialogueDuckIntervals(realAudioTracks);
        if (hasEmbeddedVideoAudio) {
          filterParts.push('[0:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo[a_vid]');
          mixLabels.push('[a_vid]');
        }
        for (let i = 0; i < realAudioTracks.length; i++) {
          const track = realAudioTracks[i];
          postArgs.push('-i', track.diskPath);
          const label = `a_trk_${i}`;
          filterParts.push(
            buildTrackFilterChain({
              inputIdx: i + 1,
              track,
              outputLabel: label,
              dialogueIntervals,
            })
          );
          mixLabels.push(`[${label}]`);
        }

        const durFixed = Math.max(0.5, totalDurationSec).toFixed(3);
        if (mixLabels.length === 1) {
          filterParts.push(
            `${mixLabels[0]}atrim=0:${durFixed},apad=whole_dur=${durFixed},alimiter=limit=0.95[aout]`
          );
        } else {
          filterParts.push(
            `${mixLabels.join('')}amix=inputs=${mixLabels.length}:duration=longest:dropout_transition=0:normalize=0,atrim=0:${durFixed},apad=whole_dur=${durFixed},alimiter=limit=0.95[aout]`
          );
        }
      }

      let videoMap = '0:v:0';
      if (shouldBurn) {
        // Copy SRT into tmpDir and execute with cwd=tmpDir to avoid Windows drive-letter escaping issues in libass
        const localSrtName = 'subs.srt';
        fs.copyFileSync(outSrtPath, path.join(tmpDir, localSrtName));
        const subStyle =
          'FontSize=18,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BorderStyle=1,Outline=2,Shadow=1,MarginV=24';
        filterParts.push(`[0:v]subtitles=${localSrtName}:force_style='${subStyle}'[vout]`);
        videoMap = '[vout]';
      }

      if (filterParts.length > 0) {
        postArgs.push('-filter_complex', filterParts.join(';'));
      }

      postArgs.push('-map', videoMap);
      postArgs.push('-map', realAudioTracks.length > 0 ? '[aout]' : '0:a:0');

      if (shouldBurn) {
        postArgs.push(
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-crf',
          '22',
          '-pix_fmt',
          'yuv420p'
        );
      } else {
        postArgs.push('-c:v', 'copy');
      }

      if (realAudioTracks.length > 0) {
        postArgs.push('-c:a', 'aac', '-ar', '44100', '-ac', '2', '-b:a', '160k');
      } else {
        postArgs.push('-c:a', 'copy');
      }

      postArgs.push('-movflags', '+faststart', '-shortest', outMp4Path);

      runFfmpeg(postArgs, { timeoutMs: 180000, cwd: tmpDir });
      burnedSubtitles = shouldBurn;
    }

    const stat = fs.statSync(outMp4Path);
    const probedDur = probeDurationSec(outMp4Path);

    return {
      ok: true,
      fileName,
      filePath: outMp4Path,
      downloadUrl: `/exports/${fileName}`,
      srtUrl: hasSrt ? `/exports/${srtFileName}` : null,
      durationSec: Number((probedDur || totalDurationSec).toFixed(2)),
      segmentCount: segmentPaths.length,
      sizeBytes: stat.size,
      usedFfmpeg: true,
      audioTrackCount: realAudioTracks.length,
      hasRealAudioMix: realAudioTracks.length > 0,
      burnedSubtitles,
      resolution: { width, height },
    };
  } catch (err) {
    const stderrText = err?.stderr ? String(err.stderr).trim().slice(-600) : '';
    const detail = stderrText || err?.message || String(err);
    return {
      ok: false,
      error: `FFmpeg 成片拼接失败：${detail}`,
      fileName: null,
      filePath: null,
      downloadUrl: null,
      srtUrl: null,
      durationSec: 0,
      segmentCount: 0,
      sizeBytes: 0,
      usedFfmpeg: false,
      audioTrackCount: 0,
      hasRealAudioMix: false,
      burnedSubtitles: false,
    };
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup failures
    }
  }
}

/**
 * Collect all real image files (.png/.jpg/.jpeg/.webp/.svg) from current canvas/shots,
 * export them into `exports/<code_or_canvas>_images/` with a manifest JSON, and return downloadable entries.
 *
 * @param {{ episode: any, workspaceDir: string }} params
 */
export async function exportImageBundle({ episode, workspaceDir }) {
  const exportsDir = path.join(workspaceDir, 'exports');
  fs.mkdirSync(exportsDir, { recursive: true });

  const candidates = [];
  const seenPaths = new Set();

  const tryPush = (rawUrl, meta) => {
    const diskPath = resolveDiskMediaPath(rawUrl, workspaceDir);
    if (!diskPath || seenPaths.has(diskPath)) return;
    const ext = path.extname(diskPath).toLowerCase();
    if (!BUNDLE_IMAGE_EXTS.has(ext)) return;
    seenPaths.add(diskPath);
    candidates.push({ diskPath, ext, ...meta });
  };

  // 1. Collect from shots in sequence
  for (const shot of Array.isArray(episode?.shots) ? episode.shots : []) {
    tryPush(shot?.previewUrl, {
      sourceType: 'shot',
      sourceId: shot?.id || '',
      title: shot?.code ? `${shot.code}_${shot.title || ''}` : (shot?.title || 'shot'),
    });
  }

  // 2. Collect from X-sorted canvasNodes
  const sortedNodes = sortNodesByPosition(Array.isArray(episode?.canvasNodes) ? episode.canvasNodes : []);
  for (const node of sortedNodes) {
    tryPush(getNodeBestPreviewUrl(node), {
      sourceType: 'canvas_node',
      sourceId: node?.id || '',
      title: node?.title || node?.type || 'image',
    });
  }

  if (candidates.length === 0) {
    return {
      ok: false,
      bundleName: null,
      outputDir: null,
      manifestPath: null,
      manifestUrl: null,
      downloadUrl: null,
      count: 0,
      totalBytes: 0,
      files: [],
      error: '当前画布或分镜中尚无可导出的真实图片文件（.png/.jpg/.webp/.svg）。',
    };
  }

  const codeToken = sanitizeFileToken(episode?.code, 'canvas');
  const bundleName = `${codeToken}_images`;
  const outputDir = path.join(exportsDir, bundleName);
  fs.mkdirSync(outputDir, { recursive: true });

  const files = [];
  let totalBytes = 0;

  for (let i = 0; i < candidates.length; i++) {
    const item = candidates[i];
    const idxStr = String(i + 1).padStart(2, '0');
    const safeTitle = sanitizeFileToken(item.title, `img_${idxStr}`).slice(0, 48);
    const outFileName = `${idxStr}_${safeTitle}${item.ext}`;
    const outFilePath = path.join(outputDir, outFileName);
    fs.copyFileSync(item.diskPath, outFilePath);
    const stat = fs.statSync(outFilePath);
    totalBytes += stat.size;
    files.push({
      index: i + 1,
      title: item.title,
      sourceType: item.sourceType,
      sourceId: item.sourceId,
      fileName: outFileName,
      filePath: outFilePath,
      ext: item.ext,
      sizeBytes: stat.size,
      downloadUrl: `/exports/${bundleName}/${outFileName}`,
    });
  }

  const manifestPath = path.join(outputDir, 'manifest.json');
  const manifestData = {
    ok: true,
    bundleName,
    episodeCode: episode?.code || 'canvas',
    exportedAt: new Date().toISOString(),
    count: files.length,
    totalBytes,
    files: files.map(({ filePath: _omit, ...pub }) => pub),
  };
  fs.writeFileSync(manifestPath, JSON.stringify(manifestData, null, 2), 'utf8');

  return {
    ok: true,
    bundleName,
    outputDir,
    manifestPath,
    manifestUrl: `/exports/${bundleName}/manifest.json`,
    downloadUrl: `/exports/${bundleName}/manifest.json`,
    count: files.length,
    totalBytes,
    files,
    error: null,
  };
}

/**
 * Collect real audio files from `episode.audioClips` and canvas `audio` nodes,
 * transcode (single track) or mix via FFmpeg `amix` (multi-track with BGM ducking),
 * and output `exports/<code_or_canvas>_audio.mp3`.
 *
 * @param {{ episode: any, workspaceDir: string }} params
 */
export async function exportAudioBundle({ episode, workspaceDir }) {
  const exportsDir = path.join(workspaceDir, 'exports');
  fs.mkdirSync(exportsDir, { recursive: true });

  const tracks = collectRealAudioTracks(episode, workspaceDir);
  if (tracks.length === 0) {
    return {
      ok: false,
      fileName: null,
      filePath: null,
      downloadUrl: null,
      durationSec: 0,
      trackCount: 0,
      sizeBytes: 0,
      error: '当前时间线与画布中尚无可导出的真实音频文件，请先上传或生成音频素材。',
    };
  }

  const codeToken = sanitizeFileToken(episode?.code, 'canvas');
  const fileName = `${codeToken}_audio.mp3`;
  const outMp3Path = path.join(exportsDir, fileName);

  try {
    if (tracks.length === 1) {
      const only = tracks[0];
      const filters = ['aresample=44100', 'aformat=sample_fmts=fltp:channel_layouts=stereo'];
      if (only.durationSec > 0) {
        filters.push(`atrim=0:${only.durationSec.toFixed(3)}`, 'asetpts=PTS-STARTPTS');
      }
      const delayMs = Math.max(0, Math.round(only.startSec * 1000));
      if (delayMs > 0) {
        filters.push(`adelay=${delayMs}:all=1`);
      }
      filters.push(`volume=${clampNumber(only.volume, 0, 2, 1).toFixed(3)}`);

      runFfmpeg(
        [
          '-y',
          '-i',
          only.diskPath,
          '-af',
          filters.join(','),
          '-c:a',
          'libmp3lame',
          '-ar',
          '44100',
          '-ac',
          '2',
          '-b:a',
          '192k',
          outMp3Path,
        ],
        120000
      );
    } else {
      const dialogueIntervals = buildDialogueDuckIntervals(tracks);
      const args = ['-y'];
      const filterParts = [];
      const mixLabels = [];

      for (let i = 0; i < tracks.length; i++) {
        const track = tracks[i];
        args.push('-i', track.diskPath);
        const label = `a_${i}`;
        filterParts.push(
          buildTrackFilterChain({
            inputIdx: i,
            track,
            outputLabel: label,
            dialogueIntervals,
          })
        );
        mixLabels.push(`[${label}]`);
      }

      filterParts.push(
        `${mixLabels.join('')}amix=inputs=${mixLabels.length}:duration=longest:dropout_transition=0:normalize=0,alimiter=limit=0.95[aout]`
      );

      args.push(
        '-filter_complex',
        filterParts.join(';'),
        '-map',
        '[aout]',
        '-c:a',
        'libmp3lame',
        '-ar',
        '44100',
        '-ac',
        '2',
        '-b:a',
        '192k',
        outMp3Path
      );

      runFfmpeg(args, 180000);
    }

    const stat = fs.statSync(outMp3Path);
    const probedDur = probeDurationSec(outMp3Path);
    const computedDur = tracks.reduce((acc, t) => Math.max(acc, t.startSec + (t.durationSec || 0)), 0);

    return {
      ok: true,
      fileName,
      filePath: outMp3Path,
      downloadUrl: `/exports/${fileName}`,
      durationSec: Number((probedDur || computedDur).toFixed(2)),
      trackCount: tracks.length,
      sizeBytes: stat.size,
      error: null,
    };
  } catch (err) {
    const stderrText = err?.stderr ? String(err.stderr).trim().slice(-600) : '';
    const detail = stderrText || err?.message || String(err);
    return {
      ok: false,
      fileName: null,
      filePath: null,
      downloadUrl: null,
      durationSec: 0,
      trackCount: tracks.length,
      sizeBytes: 0,
      error: `FFmpeg 音频混音导出失败：${detail}`,
    };
  }
}

// ============================================================================
// JianYing (CapCut CN) Pro Self-Contained Draft Bundle Exporter
// ============================================================================

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32Buf(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makePngChunk(typeStr, dataBuf) {
  const typeBuf = Buffer.from(typeStr, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(dataBuf.length, 0);
  const crcInput = Buffer.concat([typeBuf, dataBuf]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32Buf(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, dataBuf, crcBuf]);
}

function hexToRgb(hex) {
  const clean = String(hex || '#131c31').replace(/^#/, '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean.padEnd(6, '0');
  return [
    parseInt(full.slice(0, 2), 16) || 19,
    parseInt(full.slice(2, 4), 16) || 28,
    parseInt(full.slice(4, 6), 16) || 49,
  ];
}

/**
 * Pure-Node zero-dependency standard RGB PNG slate generator so unrendered/SVG shots
 * are exported as real PNG images that JianYing Pro can import without black-screen errors.
 */
export function generateSlatePngBuffer(width, height, hexColor = '#131c31') {
  const w = Math.max(64, Math.min(1920, Math.round(Number(width) || 540)));
  const h = Math.max(64, Math.min(1920, Math.round(Number(height) || 960)));
  const [baseR, baseG, baseB] = hexToRgb(hexColor);
  const rowStride = 1 + w * 3;
  const raw = Buffer.alloc(rowStride * h);
  const barTop = Math.floor(h * 0.08);
  const barBottom = Math.floor(h * 0.92);

  for (let y = 0; y < h; y += 1) {
    const rowOff = y * rowStride;
    raw[rowOff] = 0; // PNG filter type: None
    const isLetterbox = y < barTop || y >= barBottom;
    const grad = Math.round((y / h) * 18);
    const r = isLetterbox ? Math.max(8, baseR - 10) : Math.min(255, baseR + grad);
    const g = isLetterbox ? Math.max(10, baseG - 10) : Math.min(255, baseG + grad);
    const b = isLetterbox ? Math.max(16, baseB - 8) : Math.min(255, baseB + grad + 8);
    for (let x = 0; x < w; x += 1) {
      const px = rowOff + 1 + x * 3;
      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type: Truecolor RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function makeJyUuid() {
  return crypto.randomUUID().toUpperCase();
}

/**
 * Export a self-contained JianYing Pro (CapCut CN) draft directory containing:
 *   - `draft_content.json` (standard v360000 schema with videos, audios, texts, speeds, canvases & tracks)
 *   - `draft_meta_info.json` (required by JianYing Pro draft browser)
 *   - `draft_settings` (INI header)
 *   - `Resources/` (copied real raster/video/audio media + auto-generated PNG slates for unrendered/SVG shots)
 */
export function exportJianyingDraftBundle({ project, episode, workspaceDir }) {
  const projId = sanitizeFileToken(project?.id || 'project', 'project');
  const epCode = sanitizeFileToken(episode?.code || 'EP01', 'EP01');
  const folderName = `${projId}_${epCode}_jianying`;
  const outDir = path.join(workspaceDir, 'exports', folderName);
  const resourcesDir = path.join(outDir, 'Resources');
  fs.mkdirSync(resourcesDir, { recursive: true });

  const ratioMap = {
    '9:16': [1080, 1920],
    '1:1': [1080, 1080],
    '3:4': [1080, 1440],
    '4:5': [1080, 1350],
    '2.39:1': [1920, 804],
  };
  const ratio = String(project?.aspectRatio || '16:9').trim();
  const [canvasW, canvasH] = ratioMap[ratio] || [1920, 1080];
  const slateW = Math.round(canvasW / 2);
  const slateH = Math.round(canvasH / 2);

  const clips = collectVisualClips(episode, workspaceDir);
  const draftId = makeJyUuid();
  const nowSec = Math.floor(Date.now() / 1000);
  const nowUs = Date.now() * 1000;

  const videoMaterials = [];
  const textMaterials = [];
  const audioMaterials = [];
  const speedMaterials = [];
  const canvasMaterials = [];
  const soundChannelMaterials = [];
  const metaVideoEntries = [];
  const metaAudioEntries = [];

  const videoSegments = [];
  const textSegments = [];
  const audioSegments = [];

  let cursorUs = 0;
  let realAssetCount = 0;
  let placeholderCount = 0;
  const placeholderShotCodes = [];

  for (let i = 0; i < clips.length; i += 1) {
    const clip = clips[i];
    const durUs = Math.round(Number(clip.durationSec || 3.5) * 1_000_000);
    const matId = makeJyUuid();
    const speedId = makeJyUuid();
    const canvasId = makeJyUuid();
    const soundMapId = makeJyUuid();
    const safeCode = sanitizeFileToken(clip.code || `S${String(i + 1).padStart(2, '0')}`, `S${i + 1}`);

    let finalPath = '';
    let jyType = 'photo';
    let isRealMedia = false;
    const clipDiskPath = clip.diskPath || clip.filePath || null;

    if ((clip.kind === 'video' || clip.kind === 'image') && clipDiskPath && fs.existsSync(clipDiskPath)) {
      const ext = path.extname(clipDiskPath).toLowerCase();
      const targetName = `${String(i + 1).padStart(2, '0')}_${safeCode}${ext}`;
      finalPath = path.join(resourcesDir, targetName);
      fs.copyFileSync(clipDiskPath, finalPath);
      jyType = clip.kind === 'video' ? 'video' : 'photo';
      isRealMedia = true;
      realAssetCount += 1;
    } else {
      const targetName = `${String(i + 1).padStart(2, '0')}_${safeCode}_slate.png`;
      finalPath = path.join(resourcesDir, targetName);
      const pngBuf = generateSlatePngBuffer(slateW, slateH, SLATE_PALETTE[i % SLATE_PALETTE.length]);
      fs.writeFileSync(finalPath, pngBuf);
      jyType = 'photo';
      placeholderCount += 1;
      placeholderShotCodes.push(clip.code || `S${String(i + 1).padStart(2, '0')}`);
    }

    const materialName = `${clip.code || `S${i + 1}`}_${clip.title || '镜头'}`.slice(0, 64);

    videoMaterials.push({
      id: matId,
      path: finalPath,
      type: jyType,
      duration: durUs,
      width: isRealMedia ? canvasW : slateW,
      height: isRealMedia ? canvasH : slateH,
      material_name: materialName,
      category_name: 'local',
      has_audio: jyType === 'video',
    });
    metaVideoEntries.push({
      create_time: nowSec,
      duration: durUs,
      extra_info: materialName,
      file_Path: finalPath,
      height: isRealMedia ? canvasH : slateH,
      id: matId,
      import_time: nowSec,
      metetype: jyType,
      type: 0,
      width: isRealMedia ? canvasW : slateW,
    });

    speedMaterials.push({ id: speedId, mode: 0, speed: 1.0, type: 'speed' });
    canvasMaterials.push({
      id: canvasId,
      type: 'canvas_color',
      color: '#000000',
      blur: 0.0,
    });
    soundChannelMaterials.push({
      id: soundMapId,
      audio_channel_mapping: 0,
      is_config_open: false,
      type: 'none',
    });

    videoSegments.push({
      id: makeJyUuid(),
      material_id: matId,
      extra_material_refs: [speedId, canvasId, soundMapId],
      target_timerange: { start: cursorUs, duration: durUs },
      source_timerange: { start: 0, duration: durUs },
      render_index: 0,
      speed: 1.0,
      volume: 1.0,
      visible: true,
      enable_adjust: true,
      clip: {
        alpha: 1.0,
        flip: { horizontal: false, vertical: false },
        rotation: 0.0,
        scale: { x: 1.0, y: 1.0 },
        transform: { x: 0.0, y: 0.0 },
      },
      extra_info: {
        code: clip.code,
        framing: clip.framing,
        cameraMove: clip.cameraMove,
        isPlaceholder: !isRealMedia,
      },
    });

    if (clip.dialogue && clip.dialogue.trim()) {
      const textMatId = makeJyUuid();
      const subtitleLine = `${clip.speaker ? `${clip.speaker}：` : ''}${clip.dialogue.trim()}`;
      const jyRichText = JSON.stringify({
        styles: [
          {
            fill: {
              alpha: 1.0,
              content: { render_type: 'solid', solid: { alpha: 1.0, color: [1.0, 1.0, 1.0] } },
            },
            size: 7.0,
            useLetterColor: true,
            range: [0, subtitleLine.length],
          },
        ],
        text: subtitleLine,
      });

      textMaterials.push({
        id: textMatId,
        type: 'subtitle',
        content: jyRichText,
        font_size: 7.0,
        alignment: 1,
        text_color: '#FFFFFF',
        background_alpha: 0.45,
        background_color: '#000000',
      });
      textSegments.push({
        id: makeJyUuid(),
        material_id: textMatId,
        extra_material_refs: [],
        target_timerange: { start: cursorUs, duration: durUs },
        source_timerange: { start: 0, duration: durUs },
        render_index: 14000,
        visible: true,
        clip: {
          alpha: 1.0,
          flip: { horizontal: false, vertical: false },
          rotation: 0.0,
          scale: { x: 1.0, y: 1.0 },
          transform: { x: 0.0, y: -0.78 },
        },
      });
    }

    cursorUs += durUs;
  }

  // Real local audio clips copied into Resources/ (does not require ffprobe to be installed)
  const rawAudioTracks = [];
  const seenAudioPaths = new Set();
  for (let i = 0; i < (Array.isArray(episode?.audioClips) ? episode.audioClips.length : 0); i += 1) {
    const c = episode.audioClips[i];
    if (!c || c.muted) continue;
    const diskPath = resolveDiskMediaPath(c.fileUrl || c.previewUrl || c.url || '', workspaceDir);
    if (!diskPath || seenAudioPaths.has(diskPath)) continue;
    if (!AUDIO_EXTS.has(path.extname(diskPath).toLowerCase())) continue;
    seenAudioPaths.add(diskPath);
    rawAudioTracks.push({
      track: c.track || 'audio',
      title: c.title || `Audio ${i + 1}`,
      startSec: Math.max(0, Number(c.startSec) || 0),
      durationSec: Math.max(0.5, Number(c.durationSec) || 3),
      volume: clampNumber(c.volume, 0, 2, c.track === 'bgm' ? 0.35 : 0.9),
      diskPath,
    });
  }
  for (const n of Array.isArray(episode?.canvasNodes) ? episode.canvasNodes : []) {
    if (n?.type !== 'audio') continue;
    const diskPath = resolveDiskMediaPath(getNodeBestPreviewUrl(n), workspaceDir);
    if (!diskPath || seenAudioPaths.has(diskPath)) continue;
    if (!AUDIO_EXTS.has(path.extname(diskPath).toLowerCase())) continue;
    seenAudioPaths.add(diskPath);
    rawAudioTracks.push({
      track: String(n.data?.audioTrackKind || 'audio'),
      title: n.title || 'Audio Node',
      startSec: Math.max(0, Number(n.data?.startSec) || 0),
      durationSec: Math.max(0.5, Number(n.data?.durationSec) || 3),
      volume: clampNumber(n.data?.volume, 0, 2, 0.9),
      diskPath,
    });
  }

  for (let i = 0; i < rawAudioTracks.length; i += 1) {
    const tr = rawAudioTracks[i];
    const audioDiskPath = tr.diskPath || tr.filePath || null;
    if (!audioDiskPath || !fs.existsSync(audioDiskPath)) continue;
    const ext = path.extname(audioDiskPath).toLowerCase() || '.mp3';
    const targetName = `audio_${String(i + 1).padStart(2, '0')}_${sanitizeFileToken(tr.track, 'audio')}${ext}`;
    const finalAudioPath = path.join(resourcesDir, targetName);
    fs.copyFileSync(audioDiskPath, finalAudioPath);

    const startUs = Math.round(Number(tr.startSec || 0) * 1_000_000);
    const durUs = Math.round(Math.max(0.5, Number(tr.durationSec || 3)) * 1_000_000);
    const audMatId = makeJyUuid();
    const audSpeedId = makeJyUuid();
    const audSoundMapId = makeJyUuid();

    audioMaterials.push({
      id: audMatId,
      path: finalAudioPath,
      type: 'extract_music',
      duration: durUs,
      name: tr.title || targetName,
      category_name: 'local',
    });
    metaAudioEntries.push({
      create_time: nowSec,
      duration: durUs,
      extra_info: tr.title || targetName,
      file_Path: finalAudioPath,
      height: 0,
      id: audMatId,
      import_time: nowSec,
      metetype: 'music',
      type: 0,
      width: 0,
    });
    speedMaterials.push({ id: audSpeedId, mode: 0, speed: 1.0, type: 'speed' });
    soundChannelMaterials.push({
      id: audSoundMapId,
      audio_channel_mapping: 0,
      is_config_open: false,
      type: 'none',
    });
    audioSegments.push({
      id: makeJyUuid(),
      material_id: audMatId,
      extra_material_refs: [audSpeedId, audSoundMapId],
      target_timerange: { start: startUs, duration: durUs },
      source_timerange: { start: 0, duration: durUs },
      render_index: 0,
      speed: 1.0,
      volume: Number(tr.volume ?? 1),
      visible: true,
    });
  }

  const tracks = [
    { id: makeJyUuid(), type: 'video', attribute: 0, flag: 0, segments: videoSegments },
  ];
  if (textSegments.length > 0) {
    tracks.push({ id: makeJyUuid(), type: 'text', attribute: 0, flag: 0, segments: textSegments });
  }
  if (audioSegments.length > 0) {
    tracks.push({ id: makeJyUuid(), type: 'audio', attribute: 0, flag: 0, segments: audioSegments });
  }

  const draftName = `${project?.title || 'OpenStudio'} - ${episode?.title || epCode}`;
  const draftContent = {
    id: draftId,
    version: 360000,
    new_version: '110.0.0',
    fps: 30.0,
    duration: cursorUs,
    name: draftName,
    canvas_config: { width: canvasW, height: canvasH, ratio },
    materials: {
      videos: videoMaterials,
      audios: audioMaterials,
      texts: textMaterials,
      speeds: speedMaterials,
      canvases: canvasMaterials,
      sound_channel_mappings: soundChannelMaterials,
      effects: [],
      transitions: [],
      stickers: [],
    },
    tracks,
    platform: { os: process.platform === 'darwin' ? 'mac' : 'windows', app_source: 'openstudio' },
  };

  const draftMetaInfo = {
    draft_id: draftId,
    draft_name: draftName,
    draft_fold_path: outDir,
    draft_root_path: path.dirname(outDir),
    draft_removable_storage_device: '',
    draft_cover: videoMaterials[0]?.path || '',
    tm_draft_create: nowUs,
    tm_draft_modified: nowUs,
    tm_duration: cursorUs,
    draft_materials: [
      { type: 0, value: metaVideoEntries },
      { type: 1, value: metaAudioEntries },
    ],
    generated_by: 'OpenStudio',
  };

  const draftSettingsIni = `[General]\ndraft_last_edit_time=${nowSec}\n`;

  const outFile = path.join(outDir, 'draft_content.json');
  fs.writeFileSync(outFile, JSON.stringify(draftContent, null, 2), 'utf8');
  fs.writeFileSync(path.join(outDir, 'draft_meta_info.json'), JSON.stringify(draftMetaInfo, null, 2), 'utf8');
  fs.writeFileSync(path.join(outDir, 'draft_settings'), draftSettingsIni, 'utf8');

  const noteParts = [`真实素材 ${realAssetCount} 段`];
  if (placeholderCount > 0) {
    noteParts.push(`PNG 占位卡 ${placeholderCount} 段（未出图：${placeholderShotCodes.slice(0, 6).join(', ')}${placeholderShotCodes.length > 6 ? '…' : ''}）`);
  }
  if (audioSegments.length > 0) {
    noteParts.push(`音轨 ${audioSegments.length} 段`);
  }

  return {
    ok: true,
    path: outFile,
    draftDir: outDir,
    downloadUrl: `/exports/${folderName}/draft_content.json`,
    format: 'jianying',
    shotCount: clips.length,
    realAssetCount,
    placeholderCount,
    placeholderShotCodes,
    audioTrackCount: audioSegments.length,
    durationSec: Number((cursorUs / 1_000_000).toFixed(2)),
    note: `已导出自包含剪映专业版草稿（${noteParts.join(' · ')}，含 draft_meta_info.json 与 Resources/）`,
  };
}
