/**
 * OpenStudio — Zero-Cloud LAN Frame-Accurate Review Engine &
 * DaVinci Resolve / Premiere Timeline Markers Exporter
 * (`server/lanReviewService.mjs`)
 *
 * Zero third-party dependencies; pure Node 22 ESM.
 * Local-first Frame.io + SyncSketch alternative:
 *   1. Real LAN IPv4 discovery + PIN-protected, scoped review sessions (never exposes host auth token)
 *   2. Self-contained mobile/iPad/desktop HTML5 frame-accurate reviewer (J/K/L SMPTE + Canvas Draw-on-Frame + V1/V2 Compare)
 *   3. DaVinci Resolve Markers CSV + CMX 3600 EDL (* LOC: markers) exporter
 */

import os from 'node:os';
import crypto from 'node:crypto';
import { secondsToSmpte } from './hybridPipeline.mjs';

const activeSessions = new Map();

export function detectLanIpv4Addresses() {
  const ifaces = os.networkInterfaces();
  const addrs = [];
  for (const [name, list] of Object.entries(ifaces || {})) {
    for (const info of list || []) {
      if (info && info.family === 'IPv4' && !info.internal && info.address) {
        addrs.push({ interface: name, address: info.address });
      }
    }
  }
  return addrs;
}

export function createLanReviewSession({
  projectId,
  projectTitle,
  episodeId,
  episodeCode,
  port = 4789,
  customPin = '',
  ttlMinutes = 480,
  watermarkEnabled = true,
  watermarkLabel = '',
} = {}) {
  const token = crypto.randomBytes(12).toString('hex');
  const pin = /^\d{4,8}$/.test(String(customPin || '').trim())
    ? String(customPin).trim()
    : String(Math.floor(100000 + Math.random() * 900000));
  const pinHash = crypto.createHash('sha256').update(`${token}:${pin}`).digest('hex');
  const now = Date.now();
  const expiresAt = new Date(now + Math.max(15, Number(ttlMinutes) || 480) * 60 * 1000).toISOString();
  const lanIps = detectLanIpv4Addresses();
  const primaryIp = lanIps[0]?.address || '127.0.0.1';

  const session = {
    token,
    pin,
    pinHash,
    projectId: String(projectId || ''),
    projectTitle: String(projectTitle || 'OpenStudio'),
    episodeId: String(episodeId || ''),
    episodeCode: String(episodeCode || 'EP01'),
    port: Number(port) || 4789,
    lanUrl: `http://${primaryIp}:${Number(port) || 4789}/lan-review/${token}`,
    localUrl: `http://127.0.0.1:${Number(port) || 4789}/lan-review/${token}`,
    lanIps,
    watermarkEnabled: watermarkEnabled !== false,
    watermarkLabel: String(watermarkLabel || '').trim(),
    createdAt: new Date(now).toISOString(),
    expiresAt,
    noteCount: 0,
  };
  activeSessions.set(token, session);
  return session;
}

export function getLanReviewSession(token) {
  const s = activeSessions.get(String(token || ''));
  if (!s) return null;
  if (Date.now() > Date.parse(s.expiresAt)) {
    activeSessions.delete(s.token);
    return null;
  }
  return s;
}

export function listActiveLanReviewSessions() {
  const now = Date.now();
  const out = [];
  for (const [token, s] of activeSessions.entries()) {
    if (now > Date.parse(s.expiresAt)) {
      activeSessions.delete(token);
      continue;
    }
    out.push(s);
  }
  return out;
}

export function revokeLanReviewSession(token) {
  if (!token) {
    const count = activeSessions.size;
    activeSessions.clear();
    return count;
  }
  return activeSessions.delete(String(token)) ? 1 : 0;
}

export function verifyLanReviewPin(token, pinOrProof) {
  const s = getLanReviewSession(token);
  if (!s) return { ok: false, reason: 'Session expired or not found' };
  const candidate = String(pinOrProof || '').trim();
  if (!candidate) return { ok: false, reason: 'PIN required' };
  if (candidate === s.pin || candidate === s.pinHash) {
    return { ok: true, session: s, proof: s.pinHash };
  }
  return { ok: false, reason: 'Invalid PIN' };
}

function csvCell(v) {
  const s = String(v ?? '').replace(/\r?\n/g, ' ');
  return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * Exports all shot dailiesNotes & reviewAnnotations into:
 *   1. DaVinci Resolve Timeline Markers CSV
 *   2. CMX 3600 EDL with `* LOC:` timeline markers (DaVinci Resolve / Premiere Pro / Avid)
 */
export function buildNleMarkersExport(project, episode, { fps = 24, reviewAnnotations = [] } = {}) {
  const safeFps = Math.max(1, Number(fps) || 24);
  const shots = episode?.shots || [];
  const markers = [];

  let timelineCursorSec = 0;
  const shotStartMap = new Map();
  for (const shot of shots) {
    shotStartMap.set(shot.id, timelineCursorSec);
    const dur = Math.max(0.5, Number(shot.durationSec || 3));
    const notes = Array.isArray(shot.dailiesNotes) ? shot.dailiesNotes : [];
    for (const n of notes) {
      const localSec = Number(n.timecodeSec || 0);
      const recSec = Number((timelineCursorSec + Math.min(dur, Math.max(0, localSec))).toFixed(3));
      const recOutSec = Number((recSec + 1 / safeFps).toFixed(3));
      markers.push({
        shotCode: shot.code,
        shotTitle: shot.title || '',
        recInSec: recSec,
        recInTc: secondsToSmpte(recSec, safeFps),
        recOutTc: secondsToSmpte(recOutSec, safeFps),
        color: n.resolved ? 'Green' : n.drawingDataUrl ? 'Red' : 'Cyan',
        author: n.author || 'Director',
        comment: String(n.comment || '').trim(),
        hasDrawing: Boolean(n.drawingDataUrl),
        resolved: Boolean(n.resolved),
      });
    }
    timelineCursorSec += dur;
  }

  for (const ann of reviewAnnotations || []) {
    if (!ann || !ann.comment) continue;
    const baseSec = shotStartMap.get(ann.shotId) ?? 0;
    const localSec = Number(ann.timecodeSec || 0);
    const recSec = Number((baseSec + Math.max(0, localSec)).toFixed(3));
    const recOutSec = Number((recSec + 1 / safeFps).toFixed(3));
    markers.push({
      shotCode: ann.shotCode || 'EP',
      shotTitle: '',
      recInSec: recSec,
      recInTc: secondsToSmpte(recSec, safeFps),
      recOutTc: secondsToSmpte(recOutSec, safeFps),
      color: ann.status === 'applied' ? 'Green' : 'Yellow',
      author: ann.author || 'Review',
      comment: String(ann.comment || '').trim(),
      hasDrawing: false,
      resolved: ann.status === 'applied',
    });
  }

  markers.sort((a, b) => a.recInSec - b.recInSec);

  // 1. DaVinci Resolve Markers CSV
  const csvHeader = ['Record In', 'Record Out', 'Color', 'Name', 'Notes', 'Duration', 'FPS', 'Status'];
  const resolveCsv = [
    csvHeader.map(csvCell).join(','),
    ...markers.map((m) =>
      [
        m.recInTc,
        m.recOutTc,
        m.color,
        `${m.shotCode} · ${m.author}${m.hasDrawing ? ' [DRAW]' : ''}`,
        m.comment,
        '00:00:00:01',
        safeFps,
        m.resolved ? 'Resolved' : 'Open',
      ]
        .map(csvCell)
        .join(',')
    ),
  ].join('\n');

  // 2. CMX 3600 EDL with Resolve/Premiere/Avid * LOC: Markers
  const edlLines = [
    `TITLE: ${(project?.title || 'OPENSTUDIO').toUpperCase()} ${(episode?.code || 'EP01').toUpperCase()} MARKERS`,
    'FCM: NON-DROP FRAME',
    '',
  ];
  markers.forEach((m, i) => {
    const idxStr = String(i + 1).padStart(3, '0');
    const colorMap = { Red: 'RED', Cyan: 'CYAN', Green: 'GREEN', Yellow: 'YELLOW' };
    const edlColor = colorMap[m.color] || 'CYAN';
    edlLines.push(
      `${idxStr}  001      V     C        ${m.recInTc} ${m.recOutTc} ${m.recInTc} ${m.recOutTc}`
    );
    edlLines.push(`* FROM CLIP NAME: ${m.shotCode} ${m.shotTitle}`.trim());
    edlLines.push(`* LOC: ${m.recInTc} ${edlColor} [${m.author}] ${m.comment.replace(/\r?\n/g, ' ')}`);
    edlLines.push('');
  });

  return {
    count: markers.length,
    fps: safeFps,
    markers,
    resolveCsv,
    edl: edlLines.join('\n'),
  };
}

/**
 * Renders the zero-dependency, mobile/iPad/desktop responsive LAN Frame-Accurate Review HTML5 app.
 * Features: PIN lock gate, J/K/L SMPTE frame stepping, Canvas draw-on-frame, V1/V2 plate compare.
 */
export function renderLanReviewHtml(session) {
  const esc = (s) =>
    String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
<title>${esc(session.projectTitle)} · ${esc(session.episodeCode)} — OpenStudio LAN Review</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; background: #0a0d14; color: #e2e8f0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
  .top { display: flex; align-items: center; justify-content: space-between; padding: 12px 16px; border-bottom: 1px solid #1e293b; background: #0f1420; }
  .brand { font-weight: 700; font-size: 14px; display: flex; gap: 8px; align-items: center; }
  .pill { font-family: monospace; font-size: 11px; padding: 2px 8px; border-radius: 99px; background: rgba(16,185,129,0.16); color: #34d399; }
  .gate { max-width: 360px; margin: 14vh auto; padding: 24px; background: #111827; border: 1px solid #1f2937; border-radius: 16px; text-align: center; }
  .gate input { width: 100%; font-size: 24px; letter-spacing: 8px; text-align: center; padding: 12px; border-radius: 10px; border: 1px solid #334155; background: #0b1120; color: #f8fafc; margin: 14px 0; }
  .btn { border: 1px solid #334155; background: #1e293b; color: #e2e8f0; border-radius: 8px; padding: 8px 12px; font-size: 12.5px; cursor: pointer; }
  .btn.primary { background: #2563eb; border-color: #3b82f6; color: #fff; font-weight: 600; }
  .layout { display: grid; grid-template-columns: 240px 1fr 300px; min-height: calc(100vh - 49px); }
  @media (max-width: 900px) { .layout { grid-template-columns: 1fr; } }
  .list { border-right: 1px solid #1e293b; padding: 10px; overflow-y: auto; max-height: calc(100vh - 49px); }
  .shot-item { width: 100%; text-align: left; padding: 9px 10px; margin-bottom: 6px; border-radius: 9px; border: 1px solid #1e293b; background: #111827; color: #e2e8f0; cursor: pointer; }
  .shot-item.active { border-color: #38bdf8; background: rgba(56,189,248,0.12); }
  .stage { padding: 14px; display: flex; flex-direction: column; gap: 10px; }
  .viewer { position: relative; width: 100%; aspect-ratio: 16 / 9; background: #020617; border-radius: 12px; overflow: hidden; border: 1px solid #1e293b; }
  .viewer video, .viewer img { width: 100%; height: 100%; object-fit: contain; display: block; }
  .viewer canvas { position: absolute; inset: 0; width: 100%; height: 100%; touch-action: none; cursor: crosshair; z-index: 3; }
  .wm-layer { position: absolute; inset: 0; pointer-events: none; z-index: 2; overflow: hidden; user-select: none; }
  .wm-diag { position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%) rotate(-18deg); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: clamp(13px, 2vw, 22px); font-weight: 700; letter-spacing: 0.08em; color: rgba(248, 250, 252, 0.22); text-shadow: 0 1px 4px rgba(0, 0, 0, 0.6); white-space: nowrap; }
  .wm-corner { position: absolute; right: 12px; top: 10px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; padding: 3px 8px; border-radius: 6px; background: rgba(2, 6, 23, 0.52); color: rgba(241, 245, 249, 0.72); border: 1px solid rgba(148, 163, 184, 0.22); }
  .controls { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .tc { font-family: monospace; font-size: 13px; padding: 4px 10px; border-radius: 7px; background: #0f172a; color: #38bdf8; border: 1px solid #1e293b; }
  .notes { border-left: 1px solid #1e293b; padding: 12px; display: flex; flex-direction: column; gap: 10px; }
  .note-card { padding: 8px 10px; border-radius: 9px; background: #111827; border: 1px solid #1e293b; font-size: 12px; }
  textarea, input.text { width: 100%; background: #0f172a; color: #e2e8f0; border: 1px solid #334155; border-radius: 8px; padding: 8px; font-size: 12.5px; }
</style>
</head>
<body>
<div class="top">
  <div class="brand">OpenStudio LAN Review · ${esc(session.projectTitle)} (${esc(session.episodeCode)})</div>
  <span class="pill">ZERO-CLOUD · LOCAL LAN</span>
</div>
<div id="gate" class="gate">
  <h3 style="margin:0 0 6px">输入 6 位剧组审片 PIN</h3>
  <div style="font-size:12px;color:#94a3b8">素材仅在局域网内流式传输，绝不上传云端</div>
  <input id="pinInput" type="password" inputmode="numeric" maxlength="8" placeholder="••••••" />
  <button id="unlockBtn" class="btn primary" style="width:100%">解锁审片房间</button>
  <div id="gateErr" style="color:#f87171;font-size:12px;margin-top:8px"></div>
</div>
<div id="app" class="layout" style="display:none">
  <div class="list" id="shotList"></div>
  <div class="stage">
    <div class="viewer" id="viewer">
      <video id="vid" playsinline muted style="display:none"></video>
      <img id="img" style="display:none" />
      <div class="wm-layer" id="wmLayer" style="display:${session.watermarkEnabled !== false ? 'block' : 'none'}">
        <div class="wm-diag" id="wmDiag"></div>
        <div class="wm-corner" id="wmCorner"></div>
      </div>
      <canvas id="drawCanvas"></canvas>
    </div>
    <div class="controls">
      <button class="btn" id="btnPrevF">-1f (,)</button>
      <button class="btn primary" id="btnPlay">Play / Pause (K)</button>
      <button class="btn" id="btnNextF">+1f (.)</button>
      <span class="tc" id="tcLabel">00:00:00:00</span>
      <button class="btn" id="btnTogglePlate">V1/V2 切换</button>
      <button class="btn" id="btnColor" style="color:#ef4444">● 画笔</button>
      <button class="btn" id="btnClear">清空涂鸦</button>
    </div>
  </div>
  <div class="notes">
    <input id="authorInput" class="text" placeholder="审片人姓名（如 导演 / 制片）" value="Crew Reviewer" />
    <textarea id="commentInput" rows="3" placeholder="输入当前帧修改意见（将附带精确 SMPTE 时间码与画面涂鸦）…"></textarea>
    <button id="submitNote" class="btn primary">提交当前帧批注</button>
    <div id="noteFeed" style="display:flex;flex-direction:column;gap:8px;overflow-y:auto;flex:1"></div>
  </div>
</div>
<script>
const TOKEN = ${JSON.stringify(session.token)};
const WM_ENABLED = ${session.watermarkEnabled !== false ? 'true' : 'false'};
const WM_PROJECT = ${JSON.stringify(session.projectTitle || 'OpenStudio')};
const WM_EP = ${JSON.stringify(session.episodeCode || 'EP01')};
const WM_LABEL = ${JSON.stringify(session.watermarkLabel || '')};
let pinProof = '';
let shots = [];
let activeIdx = 0;
let showRawPlate = false;
let brushColor = '#ef4444';
let hasStroke = false;
const FPS = 24;

function updateForensicWatermark(tcOverride) {
  if (!WM_ENABLED) return;
  const shot = shots[activeIdx];
  const authorVal = (document.getElementById('authorInput')?.value || '').trim() || 'Crew Reviewer';
  const who = WM_LABEL ? (WM_LABEL + ' / ' + authorVal) : authorVal;
  const code = shot?.code || WM_EP;
  const tc = tcOverride || document.getElementById('tcLabel')?.textContent || '00:00:00:00';
  const nowStr = new Date().toISOString().slice(0, 16).replace('T', ' ');
  const stamp = WM_PROJECT + ' · ' + who + ' · ' + code + ' · ' + tc + ' · ' + nowStr + ' · #' + TOKEN.slice(0, 6).toUpperCase();
  const diagEl = document.getElementById('wmDiag');
  const cornerEl = document.getElementById('wmCorner');
  if (diagEl) diagEl.textContent = stamp;
  if (cornerEl) cornerEl.textContent = 'FORENSIC · ' + who + ' · ' + code + ' · ' + tc;
}

function toSmpte(sec) {
  const total = Math.max(0, Math.round((sec || 0) * FPS));
  const f = total % FPS;
  const sTot = Math.floor(total / FPS);
  const s = sTot % 60;
  const m = Math.floor(sTot / 60) % 60;
  const h = Math.floor(sTot / 3600);
  const p = (n) => String(n).padStart(2, '0');
  return p(h) + ':' + p(m) + ':' + p(s) + ':' + p(f);
}

const canvas = document.getElementById('drawCanvas');
const ctx = canvas.getContext('2d');
let drawing = false;
function resizeCanvas() {
  const r = canvas.getBoundingClientRect();
  canvas.width = Math.max(320, Math.round(r.width));
  canvas.height = Math.max(180, Math.round(r.height));
}
window.addEventListener('resize', resizeCanvas);
function getPos(e) {
  const r = canvas.getBoundingClientRect();
  const pt = e.touches ? e.touches[0] : e;
  return { x: ((pt.clientX - r.left) / r.width) * canvas.width, y: ((pt.clientY - r.top) / r.height) * canvas.height };
}
function startDraw(e) { drawing = true; hasStroke = true; const p = getPos(e); ctx.beginPath(); ctx.moveTo(p.x, p.y); }
function moveDraw(e) { if (!drawing) return; e.preventDefault(); const p = getPos(e); ctx.strokeStyle = brushColor; ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.lineTo(p.x, p.y); ctx.stroke(); }
function endDraw() { drawing = false; }
canvas.addEventListener('mousedown', startDraw); canvas.addEventListener('mousemove', moveDraw); window.addEventListener('mouseup', endDraw);
canvas.addEventListener('touchstart', startDraw, { passive: false }); canvas.addEventListener('touchmove', moveDraw, { passive: false }); window.addEventListener('touchend', endDraw);

function renderShot() {
  const shot = shots[activeIdx];
  if (!shot) return;
  document.querySelectorAll('.shot-item').forEach((el, i) => el.classList.toggle('active', i === activeIdx));
  const vid = document.getElementById('vid');
  const img = document.getElementById('img');
  const url = (showRawPlate && shot.sourcePlateUrl) ? shot.sourcePlateUrl : (shot.previewUrl || shot.sourcePlateUrl || '');
  const isVid = /\\.(mp4|mov|webm)(\\?|$)/i.test(url);
  if (isVid && url) {
    img.style.display = 'none'; vid.style.display = 'block'; vid.src = url;
  } else {
    vid.pause(); vid.style.display = 'none'; img.style.display = url ? 'block' : 'none'; img.src = url;
  }
  ctx.clearRect(0, 0, canvas.width, canvas.height); hasStroke = false;
  document.getElementById('tcLabel').textContent = '00:00:00:00';
  updateForensicWatermark('00:00:00:00');
  const feed = document.getElementById('noteFeed');
  feed.innerHTML = (shot.dailiesNotes || []).map((n) =>
    '<div class="note-card"><div style="font-family:monospace;color:#38bdf8;font-size:11px">' + toSmpte(n.timecodeSec || 0) + ' · ' + (n.author || 'Crew') + '</div><div style="margin-top:4px">' + (n.comment || '').replace(/</g, '&lt;') + '</div></div>'
  ).join('') || '<div style="font-size:12px;color:#64748b">暂无批注</div>';
}

document.getElementById('vid').addEventListener('timeupdate', (e) => {
  const tc = toSmpte(e.target.currentTime || 0);
  document.getElementById('tcLabel').textContent = tc;
  updateForensicWatermark(tc);
});
document.getElementById('authorInput').addEventListener('input', () => updateForensicWatermark());
document.getElementById('btnPlay').onclick = () => {
  const v = document.getElementById('vid');
  if (v.style.display !== 'none') { if (v.paused) v.play(); else v.pause(); }
};
document.getElementById('btnPrevF').onclick = () => {
  const v = document.getElementById('vid');
  if (v.style.display !== 'none') { v.pause(); v.currentTime = Math.max(0, v.currentTime - 1 / FPS); }
};
document.getElementById('btnNextF').onclick = () => {
  const v = document.getElementById('vid');
  if (v.style.display !== 'none') { v.pause(); v.currentTime = v.currentTime + 1 / FPS; }
};
document.getElementById('btnTogglePlate').onclick = () => { showRawPlate = !showRawPlate; renderShot(); };
document.getElementById('btnColor').onclick = (e) => {
  const palette = ['#ef4444', '#22d3ee', '#facc15'];
  brushColor = palette[(palette.indexOf(brushColor) + 1) % palette.length];
  e.target.style.color = brushColor;
};
document.getElementById('btnClear').onclick = () => { ctx.clearRect(0, 0, canvas.width, canvas.height); hasStroke = false; };

window.addEventListener('keydown', (e) => {
  if (['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName || '')) return;
  const v = document.getElementById('vid');
  if (e.key === 'k' || e.key === 'K' || e.key === ' ') { e.preventDefault(); document.getElementById('btnPlay').click(); }
  if (e.key === 'j' || e.key === 'J' || e.key === ',') { document.getElementById('btnPrevF').click(); }
  if (e.key === 'l' || e.key === 'L' || e.key === '.') { document.getElementById('btnNextF').click(); }
});

document.getElementById('unlockBtn').onclick = async () => {
  const pin = document.getElementById('pinInput').value.trim();
  const res = await fetch('/api/lan-review/' + TOKEN + '/unlock', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin })
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    document.getElementById('gateErr').textContent = data.error || 'PIN 错误';
    return;
  }
  pinProof = data.proof;
  shots = data.shots || [];
  document.getElementById('gate').style.display = 'none';
  document.getElementById('app').style.display = 'grid';
  resizeCanvas();
  const list = document.getElementById('shotList');
  list.innerHTML = shots.map((s, i) => '<button class="shot-item" data-idx="' + i + '"><b>' + s.code + '</b> · ' + (s.title || '').replace(/</g, '&lt;') + '</button>').join('');
  list.querySelectorAll('.shot-item').forEach((btn) => { btn.onclick = () => { activeIdx = Number(btn.dataset.idx); renderShot(); }; });
  renderShot();
};

document.getElementById('submitNote').onclick = async () => {
  const shot = shots[activeIdx];
  const comment = document.getElementById('commentInput').value.trim();
  if (!shot || !comment) return;
  const v = document.getElementById('vid');
  const timecodeSec = v.style.display !== 'none' ? Number((v.currentTime || 0).toFixed(3)) : 0;
  const drawingDataUrl = hasStroke ? canvas.toDataURL('image/png') : '';
  const res = await fetch('/api/lan-review/' + TOKEN + '/note', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Lan-Pin': pinProof },
    body: JSON.stringify({ shotId: shot.id, author: document.getElementById('authorInput').value.trim() || 'Crew', timecodeSec, comment, drawingDataUrl })
  });
  const data = await res.json();
  if (data.ok && data.note) {
    shot.dailiesNotes = [data.note, ...(shot.dailiesNotes || [])];
    document.getElementById('commentInput').value = '';
    ctx.clearRect(0, 0, canvas.width, canvas.height); hasStroke = false;
    renderShot();
  }
};
</script>
</body>
</html>`;
}
