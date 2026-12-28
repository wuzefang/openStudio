import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Eraser,
  ExternalLink,
  Layers,
  Loader2,
  Pause,
  PenTool,
  Play,
  Radio,
  SkipBack,
  SkipForward,
  Square,
} from 'lucide-react';
import { api } from '../api';
import { useI18n } from '../i18n';
import type { Shot, WorkspaceState } from '../types';

interface LanSession {
  token: string;
  pin: string;
  projectTitle: string;
  episodeCode: string;
  lanUrl: string;
  localUrl: string;
  expiresAt: string;
  noteCount: number;
  watermarkEnabled?: boolean;
  watermarkLabel?: string;
}

interface LanReviewPanelProps {
  episodeId: string;
  shots: Shot[];
  onWorkspaceUpdated?: (next: WorkspaceState) => void;
  onToast?: (msg: string) => void;
}

const FPS = 24;

function toSmpte(sec: number): string {
  const total = Math.max(0, Math.round((sec || 0) * FPS));
  const f = total % FPS;
  const sTot = Math.floor(total / FPS);
  const s = sTot % 60;
  const m = Math.floor(sTot / 60) % 60;
  const h = Math.floor(sTot / 3600);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)}:${pad(f)}`;
}

export const LanReviewPanel: React.FC<LanReviewPanelProps> = ({
  episodeId,
  shots,
  onWorkspaceUpdated,
  onToast,
}) => {
  const { t } = useI18n();
  const [sessions, setSessions] = useState<LanSession[]>([]);
  const [lanIps, setLanIps] = useState<Array<{ interface: string; address: string }>>([]);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [watermarkEnabled, setWatermarkEnabled] = useState(true);
  const [watermarkLabel, setWatermarkLabel] = useState('');

  // Built-in desktop frame-accurate reviewer state
  const [activeShotId, setActiveShotId] = useState<string>(shots[0]?.id || '');
  const [showRawPlate, setShowRawPlate] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [currentSec, setCurrentSec] = useState(0);
  const [brushColor, setBrushColor] = useState('#ef4444');
  const [hasStroke, setHasStroke] = useState(false);
  const [author, setAuthor] = useState('Director');
  const [comment, setComment] = useState('');

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawingRef = useRef(false);

  const activeShot = shots.find((s) => s.id === activeShotId) || shots[0] || null;
  const activeSession = sessions[0] || null;

  useEffect(() => {
    if (!activeShotId && shots[0]?.id) setActiveShotId(shots[0].id);
  }, [activeShotId, shots]);

  const loadSessions = useCallback(async () => {
    try {
      const res = await api.getLanReviewSessions();
      if (res?.ok) {
        setSessions(res.sessions || []);
        setLanIps(res.lanIps || []);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  const clearCanvas = useCallback(() => {
    const c = canvasRef.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (ctx) ctx.clearRect(0, 0, c.width, c.height);
    setHasStroke(false);
  }, []);

  useEffect(() => {
    clearCanvas();
    setCurrentSec(0);
    setPlaying(false);
  }, [activeShot?.id, showRawPlate, clearCanvas]);

  const stepFrame = useCallback((deltaFrames: number) => {
    const v = videoRef.current;
    if (v && Number.isFinite(v.duration)) {
      v.pause();
      setPlaying(false);
      const next = Math.max(0, Math.min(v.duration || 999, (v.currentTime || 0) + deltaFrames / FPS));
      v.currentTime = next;
      setCurrentSec(next);
    } else {
      setCurrentSec((prev) => Math.max(0, Number((prev + deltaFrames / FPS).toFixed(3))));
    }
  }, []);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      void v.play().catch(() => {});
      setPlaying(true);
    } else {
      v.pause();
      setPlaying(false);
    }
  }, []);

  // J / K / L & , / . frame-accurate shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (document.activeElement?.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'k' || e.key === 'K') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'j' || e.key === 'J' || e.key === ',') {
        e.preventDefault();
        stepFrame(-1);
      } else if (e.key === 'l' || e.key === 'L' || e.key === '.') {
        e.preventDefault();
        stepFrame(1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [stepFrame, togglePlay]);

  const handleStartLan = async () => {
    setBusy(true);
    try {
      const res = await api.startLanReviewSession({
        episodeId,
        watermarkEnabled,
        watermarkLabel: watermarkLabel.trim(),
      });
      if (res?.ok) {
        setSessions(res.sessions || (res.session ? [res.session] : []));
        onToast?.(
          t(
            `局域网审片已开启 · PIN: ${res.session.pin}${res.session.watermarkEnabled !== false ? ' · 动态取证水印 ON' : ''}`,
            `LAN Review active · PIN: ${res.session.pin}`
          )
        );
      }
    } catch (err) {
      onToast?.((err as Error).message || t('开启失败', 'Failed to start LAN review'));
    } finally {
      setBusy(false);
    }
  };

  const handleStopLan = async (token?: string) => {
    setBusy(true);
    try {
      const res = await api.stopLanReviewSession(token);
      if (res?.ok) {
        setSessions(res.sessions || []);
        onToast?.(t('已关闭局域网审片链接', 'LAN review link revoked'));
      }
    } finally {
      setBusy(false);
    }
  };

  const handleExportMarkers = async () => {
    setBusy(true);
    try {
      const res = await api.exportNleMarkers({ episodeId, fps: FPS });
      if (res?.ok) {
        onToast?.(
          res.exported?.note ||
            t(
              `已导出 Resolve / Premiere Markers（${res.markers?.count || 0} 条）`,
              `Exported Resolve / Premiere Markers (${res.markers?.count || 0} notes)`
            )
        );
        if (res.exported?.downloadUrl) {
          window.open(res.exported.downloadUrl, '_blank', 'noopener');
        }
      }
    } catch (err) {
      onToast?.((err as Error).message || t('导出 Markers 失败', 'Markers export failed'));
    } finally {
      setBusy(false);
    }
  };

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = canvasRef.current;
    if (!c) return { x: 0, y: 0 };
    const rect = c.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / Math.max(1, rect.width)) * c.width,
      y: ((e.clientY - rect.top) / Math.max(1, rect.height)) * c.height,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = canvasRef.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx) return;
    drawingRef.current = true;
    setHasStroke(true);
    const p = getCanvasPoint(e);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const c = canvasRef.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx) return;
    const p = getCanvasPoint(e);
    ctx.strokeStyle = brushColor;
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
  };

  const handlePointerUp = () => {
    drawingRef.current = false;
  };

  const handleSaveFrameNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeShot || !comment.trim()) return;
    setBusy(true);
    try {
      const drawingDataUrl = hasStroke && canvasRef.current ? canvasRef.current.toDataURL('image/png') : undefined;
      const nextNote = {
        id: `frame_note_${Date.now().toString(36)}`,
        author: author.trim() || 'Director',
        role: 'director',
        timecode: toSmpte(currentSec),
        timecodeSec: Number(currentSec.toFixed(3)),
        comment: comment.trim(),
        drawingDataUrl,
        source: 'studio',
        resolved: false,
        createdAt: new Date().toISOString(),
      };
      const existing = Array.isArray(activeShot.dailiesNotes) ? activeShot.dailiesNotes : [];
      const res = await api.updateShot(activeShot.id, {
        dailiesNotes: [nextNote, ...existing],
      });
      if (res?.state) onWorkspaceUpdated?.(res.state);
      setComment('');
      clearCanvas();
      onToast?.(t(`已记录帧级批注 ${nextNote.timecode}`, `Saved frame note at ${nextNote.timecode}`));
    } catch (err) {
      onToast?.((err as Error).message || t('保存批注失败', 'Failed to save note'));
    } finally {
      setBusy(false);
    }
  };

  const mediaUrl =
    showRawPlate && activeShot?.sourcePlateUrl
      ? activeShot.sourcePlateUrl
      : activeShot?.previewUrl || activeShot?.sourcePlateUrl || '';
  const isVideo = /\.(mp4|mov|webm)(\?|$)/i.test(mediaUrl);

  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      {/* LAN Session Control Bar */}
      <div
        style={{
          padding: '10px 16px',
          borderBottom: '1px solid var(--border-hairline)',
          background: 'var(--bg-surface)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <Radio size={15} color={activeSession ? '#10b981' : 'var(--ink-tertiary)'} />
          <span style={{ fontWeight: 700, fontSize: 13.5 }}>
            {t('零云端局域网帧级审片 (LAN Review)', 'Zero-Cloud LAN Frame Review')}
          </span>
          {activeSession ? (
            <>
              <span
                className="mono"
                style={{
                  fontSize: 11.5,
                  padding: '3px 9px',
                  borderRadius: 99,
                  background: 'rgba(16,185,129,0.15)',
                  color: '#10b981',
                  fontWeight: 700,
                }}
              >
                PIN: {activeSession.pin}
              </span>
              {activeSession.watermarkEnabled !== false && (
                <span
                  className="mono"
                  data-testid="lan-watermark-active-pill"
                  style={{
                    fontSize: 11,
                    padding: '3px 8px',
                    borderRadius: 99,
                    background: 'rgba(56,189,248,0.14)',
                    color: '#38bdf8',
                    fontWeight: 600,
                  }}
                >
                  {t('动态取证水印 ON', 'FORENSIC WM ON')}
                </span>
              )}
              <span className="mono" style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>
                {activeSession.lanUrl}
              </span>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  void navigator.clipboard?.writeText(`${activeSession.lanUrl} (PIN: ${activeSession.pin})`);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1800);
                }}
              >
                {copied ? <Check size={12} /> : <Copy size={12} />}
                {copied ? t('已复制', 'Copied') : t('复制链接+PIN', 'Copy Link + PIN')}
              </button>
              <a
                href={activeSession.localUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-ghost btn-sm"
              >
                <ExternalLink size={12} />
                {t('打开审片房间', 'Open Room')}
              </a>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={busy}
                onClick={() => void handleStopLan(activeSession.token)}
              >
                <Square size={11} />
                {t('关闭链接', 'Revoke')}
              </button>
            </>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, color: 'var(--ink-secondary)', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  data-testid="lan-watermark-toggle"
                  checked={watermarkEnabled}
                  onChange={(e) => setWatermarkEnabled(e.target.checked)}
                />
                {t('动态取证水印', 'Forensic Watermark')}
              </label>
              {watermarkEnabled && (
                <input
                  type="text"
                  className="input"
                  value={watermarkLabel}
                  onChange={(e) => setWatermarkLabel(e.target.value)}
                  placeholder={t('审片水印标识（可选）', 'Watermark tag (optional)')}
                  style={{ width: 150, height: 27, fontSize: 11.5, padding: '0 8px' }}
                />
              )}
              <button
                type="button"
                className="btn btn-primary btn-sm"
                data-testid="lan-start-btn"
                disabled={busy}
                onClick={() => void handleStartLan()}
              >
                {busy ? <Loader2 size={12} className="spin" /> : <Radio size={12} />}
                {t('开启内网审片链接 (生成 PIN)', 'Start LAN Review Link (PIN)')}
              </button>
            </div>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {lanIps.length > 0 && !activeSession && (
            <span className="mono" style={{ fontSize: 11, color: 'var(--ink-tertiary)' }}>
              LAN {lanIps[0].address}
            </span>
          )}
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={busy}
            onClick={() => void handleExportMarkers()}
          >
            <Download size={12} />
            {t('导出 Resolve / PR Markers (CSV+EDL)', 'Export Resolve / PR Markers')}
          </button>
        </div>
      </div>

      {/* Main 3-Column Frame-Accurate Review Workbench */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          display: 'grid',
          gridTemplateColumns: '220px 1fr 300px',
          overflow: 'hidden',
        }}
      >
        {/* Left: Shot list */}
        <div
          style={{
            borderRight: '1px solid var(--border-hairline)',
            padding: 10,
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
          }}
        >
          {shots.map((s) => {
            const selected = activeShot?.id === s.id;
            const noteCount = (s.dailiesNotes || []).length;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => setActiveShotId(s.id)}
                style={{
                  textAlign: 'left',
                  padding: '8px 10px',
                  borderRadius: 9,
                  border: `1px solid ${selected ? 'var(--accent)' : 'var(--border-subtle)'}`,
                  background: selected ? 'var(--accent-soft, rgba(59,130,246,0.12))' : 'var(--bg-surface)',
                  color: 'var(--ink-primary)',
                  cursor: 'pointer',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span className="mono" style={{ fontSize: 11.5, fontWeight: 700 }}>{s.code}</span>
                  {noteCount > 0 && (
                    <span className="mono" style={{ fontSize: 10, padding: '1px 6px', borderRadius: 99, background: 'var(--bg-subtle)' }}>
                      {noteCount}
                    </span>
                  )}
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {s.title}
                </div>
              </button>
            );
          })}
        </div>

        {/* Center: Frame-accurate player + Canvas Draw-on-Frame */}
        <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10, overflowY: 'auto' }}>
          <div
            style={{
              position: 'relative',
              width: '100%',
              aspectRatio: '16 / 9',
              background: '#050810',
              borderRadius: 12,
              overflow: 'hidden',
              border: '1px solid var(--border-subtle)',
            }}
          >
            {mediaUrl ? (
              isVideo ? (
                <video
                  ref={videoRef}
                  src={mediaUrl}
                  playsInline
                  onTimeUpdate={(e) => setCurrentSec(e.currentTarget.currentTime || 0)}
                  style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }}
                />
              ) : (
                <img
                  src={mediaUrl}
                  alt={activeShot?.title || 'Frame'}
                  style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }}
                />
              )
            ) : (
              <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ink-tertiary)', fontSize: 13 }}>
                {t('当前镜头暂无媒体画面', 'No media on selected shot')}
              </div>
            )}

            <canvas
              ref={canvasRef}
              width={960}
              height={540}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerLeave={handlePointerUp}
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                cursor: 'crosshair',
                touchAction: 'none',
              }}
            />

            <span
              className="mono"
              style={{
                position: 'absolute',
                top: 10,
                left: 10,
                padding: '3px 8px',
                borderRadius: 6,
                background: 'rgba(5, 8, 16, 0.8)',
                color: '#38bdf8',
                fontSize: 11.5,
                fontWeight: 700,
              }}
            >
              {activeShot?.code || '—'} · {toSmpte(currentSec)} · {showRawPlate ? 'V1 PLATE' : 'V2 COMP'}
            </span>
          </div>

          {/* J/K/L Shuttle & Draw Controls */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => stepFrame(-1)} title="J / ,">
              <SkipBack size={13} /> -1f (J)
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={togglePlay} title="K">
              {playing ? <Pause size={13} /> : <Play size={13} />} {playing ? 'Pause (K)' : 'Play (K)'}
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => stepFrame(1)} title="L / .">
              +1f (L) <SkipForward size={13} />
            </button>
            <span className="mono" style={{ fontSize: 12, padding: '4px 9px', borderRadius: 7, background: 'var(--bg-subtle)', color: 'var(--accent)', fontWeight: 700 }}>
              {toSmpte(currentSec)}
            </span>
            {activeShot?.sourcePlateUrl && (
              <button
                type="button"
                className={`btn btn-sm ${showRawPlate ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => setShowRawPlate((p) => !p)}
              >
                <Layers size={12} />
                {showRawPlate ? t('看 V2 合成', 'View V2 Comp') : t('对比 V1 实拍底片', 'Compare V1 Plate')}
              </button>
            )}
            <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 5 }}>
              {['#ef4444', '#22d3ee', '#facc15'].map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setBrushColor(c)}
                  style={{
                    width: 22,
                    height: 22,
                    borderRadius: '50%',
                    background: c,
                    border: brushColor === c ? '2px solid var(--ink-primary)' : '1px solid transparent',
                    cursor: 'pointer',
                  }}
                  title={t('画笔颜色', 'Brush color')}
                />
              ))}
              <button type="button" className="btn btn-ghost btn-sm" onClick={clearCanvas}>
                <Eraser size={12} />
                {t('清涂鸦', 'Clear')}
              </button>
            </div>
          </div>
        </div>

        {/* Right: Frame Note Composer & Live Crew Feed */}
        <div
          style={{
            borderLeft: '1px solid var(--border-hairline)',
            padding: 12,
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            overflowY: 'auto',
          }}
        >
          <form onSubmit={handleSaveFrameNote} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <input
              className="apple-input"
              style={{ height: 32, fontSize: 12 }}
              value={author}
              onChange={(e) => setAuthor(e.target.value)}
              placeholder={t('审片人（导演 / 制片 / VFX）', 'Reviewer name')}
            />
            <textarea
              className="apple-textarea"
              rows={3}
              style={{ fontSize: 12 }}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder={t('在画面上直接涂鸦并写下修改意见，自动绑定 SMPTE 帧码…', 'Draw on frame & write frame-accurate review note…')}
            />
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !comment.trim() || !activeShot}>
              <PenTool size={12} />
              {t(`记录帧批注 (${toSmpte(currentSec)})`, `Post Frame Note (${toSmpte(currentSec)})`)}
            </button>
          </form>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {(activeShot?.dailiesNotes || []).map((n) => (
              <div
                key={n.id}
                style={{
                  padding: 9,
                  borderRadius: 9,
                  border: '1px solid var(--border-subtle)',
                  background: 'var(--bg-surface)',
                  fontSize: 12,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                  <span className="mono" style={{ fontSize: 11, color: 'var(--accent)', fontWeight: 700 }}>
                    {n.timecode || toSmpte(Number(n.timecodeSec || 0))} · {n.author}
                  </span>
                  {n.source === 'lan_review' && (
                    <span className="mono" style={{ fontSize: 9.5, padding: '1px 5px', borderRadius: 99, background: 'rgba(16,185,129,0.16)', color: '#10b981' }}>
                      LAN
                    </span>
                  )}
                </div>
                <div style={{ marginTop: 4, color: 'var(--ink-primary)', lineHeight: 1.45 }}>{n.comment}</div>
                {n.drawingDataUrl && (
                  <img
                    src={n.drawingDataUrl}
                    alt="Frame sketch"
                    style={{
                      marginTop: 6,
                      width: '100%',
                      borderRadius: 6,
                      border: '1px solid var(--border-subtle)',
                      background: '#050810',
                    }}
                  />
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
