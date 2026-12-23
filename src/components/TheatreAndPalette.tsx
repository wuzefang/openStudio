import React, { useEffect, useMemo, useState } from 'react';
import {
  Command,
  Download,
  Film,
  Layers,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Volume2,
  X,
} from 'lucide-react';
import type { CanvasNode, Shot } from '../types';

interface TheatrePlayItem {
  id: string;
  code: string;
  title: string;
  durationSec: number;
  previewUrl: string;
  mediaType: 'video' | 'image' | 'audio';
  badgeText: string;
  dialogue?: string;
}

const VISUAL_NODE_TYPES = new Set(['video', 'image', 'shot', 'stage3d']);

const DARK_MODAL_BTN_STYLE: React.CSSProperties = {
  background: 'rgba(255, 255, 255, 0.1)',
  color: '#f5f5f7',
  border: '1px solid rgba(255, 255, 255, 0.14)',
};

function resolveCanvasNodePreview(node: CanvasNode): string {
  const nd = node.data || {};
  const takes = nd.takeHistory || [];
  const activeIdx = Math.min(nd.activeTakeIndex ?? 0, Math.max(0, takes.length - 1));
  return takes[activeIdx]?.previewUrl || nd.previewUrl || '';
}

function isRealVideoUrl(url: string): boolean {
  if (!url) return false;
  if (url.startsWith('data:video/')) return true;
  if (url.startsWith('data:image/')) return false;
  if (/\.(png|jpe?g|webp|gif|svg)($|\?)/i.test(url)) return false;
  return /\.(mp4|mov|webm|mkv|m4v)($|\?)/i.test(url);
}

function isRealAudioUrl(url: string): boolean {
  if (!url) return false;
  if (url.startsWith('data:image/')) return false;
  if (/\.svg($|\?)/i.test(url)) return false;
  return true;
}

export const TheatreModal: React.FC<{
  open: boolean;
  projectTitle: string;
  shots: Shot[];
  canvasNodes?: CanvasNode[];
  lastExportedVideoUrl?: string | null;
  aspectRatio?: string;
  onClose: () => void;
}> = ({
  open,
  projectTitle,
  shots,
  canvasNodes,
  lastExportedVideoUrl,
  aspectRatio,
  onClose,
}) => {
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [playbackMode, setPlaybackMode] = useState<'slides' | 'master'>('slides');

  const items = useMemo<TheatrePlayItem[]>(() => {
    if (shots.length > 0) {
      return shots.map((s) => ({
        id: s.id,
        code: s.code,
        title: s.title,
        durationSec: Math.max(1, Number(s.durationSec || 3)),
        previewUrl: s.previewUrl,
        mediaType: s.mediaType === 'video' ? 'video' : 'image',
        badgeText: [s.framing, s.cameraMove].filter(Boolean).join(' · ') || s.title,
        dialogue: s.dialogue,
      }));
    }

    const sortedNodes = [...(canvasNodes || [])].sort((a, b) => a.x - b.x || a.y - b.y);
    const visualNodes = sortedNodes.filter(
      (n) => VISUAL_NODE_TYPES.has(n.type) && Boolean(resolveCanvasNodePreview(n))
    );

    if (visualNodes.length > 0) {
      return visualNodes.map((n, idx) => {
        const previewUrl = resolveCanvasNodePreview(n);
        const mediaType = n.type === 'video' && isRealVideoUrl(previewUrl) ? 'video' : 'image';
        return {
          id: n.id,
          code: `C${String(idx + 1).padStart(2, '0')}`,
          title: n.title || `画布节点 ${idx + 1}`,
          durationSec: Math.max(1, Number(n.data?.durationSec || (n.type === 'video' ? 5 : 3))),
          previewUrl,
          mediaType,
          badgeText: `${n.type.toUpperCase()} · ${n.data?.aspectRatio || aspectRatio || '16:9'}`,
          dialogue: n.data?.prompt ? n.data.prompt.slice(0, 120) : undefined,
        };
      });
    }

    const audioNodes = sortedNodes.filter(
      (n) => n.type === 'audio' && isRealAudioUrl(resolveCanvasNodePreview(n))
    );
    return audioNodes.map((n, idx) => ({
      id: n.id,
      code: `A${String(idx + 1).padStart(2, '0')}`,
      title: n.title || `音频节点 ${idx + 1}`,
      durationSec: Math.max(3, Number(n.data?.durationSec || 6)),
      previewUrl: resolveCanvasNodePreview(n),
      mediaType: 'audio',
      badgeText: `AUDIO · ${n.data?.mode || 'track'}`,
      dialogue: n.data?.prompt || n.subtitle,
    }));
  }, [shots, canvasNodes, aspectRatio]);

  const hasMasterVideo = Boolean(lastExportedVideoUrl);
  const isCanvasSource = shots.length === 0 && items.length > 0;

  useEffect(() => {
    if (!open) return;
    setIndex(0);
    setPlaying(true);
    setPlaybackMode(items.length === 0 && hasMasterVideo ? 'master' : 'slides');
  }, [open, items.length, hasMasterVideo]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === ' ' && playbackMode !== 'master' && items.length > 0) {
        e.preventDefault();
        setPlaying((v) => !v);
      } else if (e.key === 'ArrowLeft' && playbackMode !== 'master' && items.length > 1) {
        e.preventDefault();
        setIndex((prev) => (prev - 1 + items.length) % items.length);
      } else if (e.key === 'ArrowRight' && playbackMode !== 'master' && items.length > 1) {
        e.preventDefault();
        setIndex((prev) => (prev + 1) % items.length);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose, playbackMode, items.length]);

  useEffect(() => {
    if (!open || !playing || playbackMode === 'master' || items.length <= 1) return;
    const item = items[index] || items[0];
    if (item?.mediaType === 'audio') return;
    const ms = Math.max(1200, Math.round((item?.durationSec || 3) * 1000));
    const timer = setTimeout(() => {
      setIndex((prev) => (prev + 1) % items.length);
    }, ms);
    return () => clearTimeout(timer);
  }, [open, playing, playbackMode, index, items]);

  if (!open) return null;

  const safeIndex = items.length > 0 ? Math.min(index, items.length - 1) : 0;
  const current = items[safeIndex] || null;
  const showMaster = Boolean(playbackMode === 'master' && hasMasterVideo && lastExportedVideoUrl);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="theatre-modal"
        style={{
          maxHeight: '90vh',
          display: 'flex',
          flexDirection: 'column',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            flexWrap: 'wrap',
            padding: '14px 20px',
            borderBottom: '1px solid rgba(255,255,255,0.1)',
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ fontWeight: 700, fontSize: 14, color: '#f5f5f7' }}>{projectTitle}</span>
            <span className="mono" style={{ fontSize: 12, color: '#a1a1aa' }}>
              {showMaster
                ? 'FFMPEG MASTER MP4'
                : current
                  ? `${isCanvasSource ? 'CANVAS PREVIEW' : 'THEATRE PREVIEW'} · ${current.code} (${safeIndex + 1}/${items.length})`
                  : 'THEATRE PREVIEW'}
            </span>
            {aspectRatio && <span className="mono theatre-aspect-pill">{aspectRatio}</span>}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {hasMasterVideo && lastExportedVideoUrl && (
              <>
                <button
                  type="button"
                  className={`btn btn-sm theatre-mode-btn ${showMaster ? 'btn-primary' : ''}`}
                  disabled={showMaster && items.length === 0}
                  style={showMaster ? undefined : DARK_MODAL_BTN_STYLE}
                  onClick={() => {
                    if (showMaster && items.length === 0) return;
                    setPlaybackMode((m) => (m === 'master' ? 'slides' : 'master'));
                  }}
                >
                  {showMaster ? <Layers size={13} /> : <Film size={13} />}
                  {showMaster
                    ? items.length > 0
                      ? '切回画布/分镜连播'
                      : '正在播放真成片'
                    : '播放 FFmpeg 真成片 MP4'}
                </button>
                <a
                  href={lastExportedVideoUrl}
                  download
                  className="btn btn-sm theatre-download-btn"
                  style={{
                    background: 'rgba(48,209,88,0.18)',
                    color: '#6ee7b7',
                    border: '1px solid rgba(48,209,88,0.35)',
                    textDecoration: 'none',
                  }}
                >
                  <Download size={13} />
                  下载 MP4
                </a>
              </>
            )}

            <button
              type="button"
              className="btn btn-sm"
              style={DARK_MODAL_BTN_STYLE}
              onClick={onClose}
              title="关闭 (Esc)"
            >
              <X size={14} />
              关闭
            </button>
          </div>
        </div>

        <div
          className="theatre-stage-body"
          style={{
            position: 'relative',
            height: 'min(520px, 58vh)',
            minHeight: 260,
            flex: '1 1 auto',
            background: '#06070a',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            overflow: 'hidden',
          }}
        >
          {showMaster && lastExportedVideoUrl ? (
            <video
              key={lastExportedVideoUrl}
              src={lastExportedVideoUrl}
              controls
              autoPlay
              playsInline
              className="theatre-master-video"
              style={{ maxHeight: '100%', maxWidth: '100%', objectFit: 'contain' }}
            />
          ) : current ? (
            <>
              {current.mediaType === 'video' ? (
                <video
                  key={current.id}
                  src={current.previewUrl}
                  autoPlay
                  loop
                  muted
                  playsInline
                  style={{ maxHeight: '100%', maxWidth: '100%', objectFit: 'contain' }}
                />
              ) : current.mediaType === 'audio' ? (
                <div
                  className="theatre-audio-stage"
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 14,
                    padding: 28,
                    maxWidth: 460,
                    width: '90%',
                    color: '#f5f5f7',
                  }}
                >
                  <Volume2 size={42} color="#32d74b" />
                  <div style={{ fontWeight: 700, fontSize: 16, textAlign: 'center' }}>{current.title}</div>
                  {current.dialogue && (
                    <div style={{ fontSize: 12.5, color: '#d1d5db', textAlign: 'center', lineHeight: 1.5 }}>
                      {current.dialogue}
                    </div>
                  )}
                  <audio
                    key={current.id}
                    controls
                    autoPlay
                    src={current.previewUrl}
                    style={{ width: '100%' }}
                  />
                </div>
              ) : (
                <img
                  key={current.id}
                  src={current.previewUrl}
                  alt={current.title}
                  style={{ maxHeight: '100%', maxWidth: '100%', objectFit: 'contain' }}
                />
              )}

              <div
                style={{
                  position: 'absolute',
                  top: 16,
                  left: 18,
                  padding: '5px 11px',
                  borderRadius: 99,
                  background: 'rgba(10,12,18,0.76)',
                  backdropFilter: 'blur(12px)',
                  fontSize: 12,
                  color: '#e5e7eb',
                  border: '1px solid rgba(255,255,255,0.12)',
                }}
              >
                {current.badgeText}
              </div>

              {current.dialogue && current.mediaType !== 'audio' && (
                <div
                  style={{
                    position: 'absolute',
                    bottom: 24,
                    left: '50%',
                    transform: 'translateX(-50%)',
                    maxWidth: '80%',
                    padding: '9px 18px',
                    borderRadius: 12,
                    background: 'rgba(0,0,0,0.76)',
                    backdropFilter: 'blur(12px)',
                    fontSize: 14.5,
                    letterSpacing: '0.02em',
                    textAlign: 'center',
                    color: '#ffffff',
                    border: '1px solid rgba(255,255,255,0.1)',
                  }}
                >
                  {current.dialogue}
                </div>
              )}
            </>
          ) : (
            <div
              className="theatre-empty-state"
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 10,
                color: '#a1a1aa',
                textAlign: 'center',
                padding: 24,
              }}
            >
              <Film size={36} opacity={0.45} />
              <div style={{ fontWeight: 600, fontSize: 15, color: '#f5f5f7' }}>
                当前画布暂无可预览的媒体素材
              </div>
              <div style={{ fontSize: 12.5, maxWidth: 380, lineHeight: 1.6 }}>
                先在画布中拖入图片 / 视频 / 音频，或运行节点生成预览画面后即可全屏试映，也可直接导出 FFmpeg 真成片 MP4。
              </div>
            </div>
          )}
        </div>

        {!showMaster && items.length > 0 && (
          <div
            style={{
              padding: '13px 20px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              borderTop: '1px solid rgba(255,255,255,0.1)',
              flexShrink: 0,
            }}
          >
            <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
              <button
                type="button"
                className="btn btn-sm"
                disabled={items.length <= 1}
                style={DARK_MODAL_BTN_STYLE}
                title="上一镜 (←)"
                aria-label="上一镜"
                onClick={() => setIndex((prev) => (prev - 1 + items.length) % items.length)}
              >
                <SkipBack size={13} />
              </button>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={items.length <= 1 && current?.mediaType !== 'video'}
                title="播放 / 暂停 (Space)"
                onClick={() => setPlaying((v) => !v)}
              >
                {playing ? <Pause size={13} /> : <Play size={13} />}
                {playing ? '暂停' : '播放'}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={items.length <= 1}
                style={DARK_MODAL_BTN_STYLE}
                title="下一镜 (→)"
                aria-label="下一镜"
                onClick={() => setIndex((prev) => (prev + 1) % items.length)}
              >
                <SkipForward size={13} />
              </button>
            </div>
            <div style={{ display: 'flex', gap: 5, flex: 1, overflowX: 'auto' }}>
              {items.map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setIndex(idx)}
                  className="mono"
                  title={item.title}
                  style={{
                    border: 'none',
                    borderRadius: 7,
                    padding: '5px 10px',
                    fontSize: 11,
                    cursor: 'pointer',
                    background: idx === safeIndex ? '#0a84ff' : 'rgba(255,255,255,0.1)',
                    color: '#fff',
                    flexShrink: 0,
                  }}
                >
                  {item.code}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export interface PaletteCommand {
  id: string;
  label: string;
  hint: string;
  run: () => void;
}

export const CommandPaletteModal: React.FC<{
  open: boolean;
  commands: PaletteCommand[];
  onClose: () => void;
}> = ({ open, commands, onClose }) => {
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);

  const filtered = useMemo(
    () =>
      commands.filter(
        (c) =>
          c.label.toLowerCase().includes(query.toLowerCase()) ||
          c.hint.toLowerCase().includes(query.toLowerCase())
      ),
    [commands, query]
  );

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIdx(0);
    }
  }, [open]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown' && filtered.length > 0) {
        e.preventDefault();
        setActiveIdx((prev) => (prev + 1) % filtered.length);
      } else if (e.key === 'ArrowUp' && filtered.length > 0) {
        e.preventDefault();
        setActiveIdx((prev) => (prev - 1 + filtered.length) % filtered.length);
      } else if (e.key === 'Enter' && filtered.length > 0) {
        e.preventDefault();
        const target = filtered[Math.min(activeIdx, filtered.length - 1)];
        if (target) {
          target.run();
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose, filtered, activeIdx]);

  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="cmd-palette"
        style={{
          maxHeight: '80vh',
          display: 'flex',
          flexDirection: 'column',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '13px 16px',
            borderBottom: '1px solid var(--border-hairline)',
            flexShrink: 0,
          }}
        >
          <Command size={16} color="var(--ink-secondary)" />
          <input
            autoFocus
            style={{
              flex: 1,
              border: 'none',
              background: 'transparent',
              color: 'var(--ink-primary)',
              fontSize: 14,
              outline: 'none',
            }}
            placeholder="输入创作命令：新建节点、切暗房模式、导出成片、打开连接中心…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button
              type="button"
              className="btn btn-ghost btn-icon btn-sm"
              onClick={() => setQuery('')}
              title="清空搜索"
            >
              <X size={13} />
            </button>
          )}
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{ height: 24, padding: '0 8px', fontSize: 11 }}
            onClick={onClose}
            title="关闭命令面板 (Esc)"
          >
            <span className="mono">ESC</span>
            <X size={12} />
          </button>
        </div>

        <div style={{ padding: 8, flex: 1, minHeight: 0, overflowY: 'auto' }}>
          {filtered.map((cmd, idx) => {
            const isActive = idx === activeIdx;
            return (
              <button
                key={cmd.id}
                type="button"
                className="cmd-item"
                style={
                  isActive
                    ? { background: 'var(--accent-soft)', color: 'var(--accent)', fontWeight: 600 }
                    : undefined
                }
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => {
                  cmd.run();
                  onClose();
                }}
              >
                <span style={{ textAlign: 'left' }}>{cmd.label}</span>
                <span
                  className="mono"
                  style={{
                    fontSize: 11,
                    color: isActive ? 'var(--accent)' : 'var(--ink-tertiary)',
                    flexShrink: 0,
                  }}
                >
                  {cmd.hint}
                </span>
              </button>
            );
          })}
          {filtered.length === 0 && (
            <div style={{ padding: 22, textAlign: 'center', color: 'var(--ink-secondary)', fontSize: 13 }}>
              没有匹配「{query}」的命令
            </div>
          )}
        </div>

        <div
          style={{
            padding: '8px 14px',
            borderTop: '1px solid var(--border-hairline)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            fontSize: 11,
            color: 'var(--ink-tertiary)',
            flexShrink: 0,
          }}
        >
          <span>↑↓ 选择命令 · Enter 立即执行</span>
          <span className="mono">Esc 关闭</span>
        </div>
      </div>
    </div>
  );
};
