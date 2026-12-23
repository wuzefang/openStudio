import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  Download,
  Film,
  Image as ImageIcon,
  Lock,
  Music,
  Pause,
  Play,
  Plus,
  Shield,
  SkipBack,
  SkipForward,
  Subtitles,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { AudioClip, CanvasNode, Episode, Shot } from '../types';
import { AppleSelect } from './AppleSelect';

const PX_PER_SEC = 44;

type ExtendedAudioClip = AudioClip & { fileUrl?: string };

interface TimelineVisualClip {
  id: string;
  source: 'shot' | 'canvas';
  code: string;
  title: string;
  durationSec: number;
  transition?: Shot['transition'];
  dialogue?: string;
  previewUrl?: string;
  mediaType: 'video' | 'image';
  ownership?: string;
  rawShot?: Shot;
  rawNode?: CanvasNode;
}

interface Props {
  episode: Episode;
  aspectRatio: string;
  onUpdateShot: (shotId: string, patch: Partial<Shot>) => Promise<void>;
  onUpdateEpisodeMeta: (patch: { subtitleStyle?: string }) => Promise<void>;
  onUpdateAudioClip: (clipId: string, patch: Partial<AudioClip>) => Promise<void>;
  onAddAudioClip: (clip: Partial<AudioClip>) => Promise<void>;
  onExport: (format: 'jianying' | 'fcpxml' | 'ffmpeg') => Promise<void>;
  onUploadAudioClip?: (track: 'dialogue' | 'sfx' | 'bgm', file: File) => Promise<void>;
}

const CANVAS_MEDIA_TYPES = new Set(['video', 'image', 'shot', 'stage3d']);

function resolveNodePreviewUrl(node: CanvasNode): string {
  const nd = node.data || {};
  const takes = nd.takeHistory || [];
  const activeIdx = Math.min(nd.activeTakeIndex ?? 0, Math.max(0, takes.length - 1));
  return takes[activeIdx]?.previewUrl || nd.previewUrl || '';
}

function isVideoMediaUrl(url: string): boolean {
  if (!url) return false;
  if (url.startsWith('data:video/')) return true;
  if (url.startsWith('data:image/')) return false;
  if (/\.(png|jpe?g|webp|gif|svg)($|\?)/i.test(url)) return false;
  return /\.(mp4|mov|webm|mkv|m4v)($|\?)/i.test(url);
}

function probeAudioDuration(url: string): Promise<number | null> {
  return new Promise((resolve) => {
    const audio = new Audio();
    const timer = window.setTimeout(() => resolve(null), 2000);
    audio.onloadedmetadata = () => {
      window.clearTimeout(timer);
      resolve(Number.isFinite(audio.duration) && audio.duration > 0 ? Number(audio.duration.toFixed(1)) : null);
    };
    audio.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    audio.src = url;
  });
}

function resolveMonitorAspect(ratio: string): {
  cssAspect: string;
  safeLabel: string;
  wrapWidth: number;
  monitorHeight: number;
} {
  const normalized = (ratio || '16:9').trim();
  switch (normalized) {
    case '16:9':
      return { cssAspect: '16 / 9', safeLabel: '16:9 横屏安全框', wrapWidth: 340, monitorHeight: 192 };
    case '9:16':
      return { cssAspect: '9 / 16', safeLabel: '9:16 竖屏安全框', wrapWidth: 186, monitorHeight: 290 };
    case '1:1':
      return { cssAspect: '1 / 1', safeLabel: '1:1 方形安全框', wrapWidth: 240, monitorHeight: 240 };
    case '3:4':
      return { cssAspect: '3 / 4', safeLabel: '3:4 竖版安全框', wrapWidth: 204, monitorHeight: 272 };
    case '4:5':
      return { cssAspect: '4 / 5', safeLabel: '4:5 社媒安全框', wrapWidth: 216, monitorHeight: 270 };
    case '2.39:1':
      return { cssAspect: '2.39 / 1', safeLabel: '2.39:1 院线宽银幕安全框', wrapWidth: 380, monitorHeight: 160 };
    default: {
      const parts = normalized.split(':').map(Number);
      if (parts.length === 2 && parts[0] > 0 && parts[1] > 0) {
        const isWide = parts[0] >= parts[1];
        return {
          cssAspect: `${parts[0]} / ${parts[1]}`,
          safeLabel: `${normalized} 安全框`,
          wrapWidth: isWide ? 340 : 200,
          monitorHeight: isWide ? 196 : 280,
        };
      }
      return { cssAspect: '16 / 9', safeLabel: `${normalized} 安全框`, wrapWidth: 340, monitorHeight: 192 };
    }
  }
}

export const TimelineEditor: React.FC<Props> = ({
  episode,
  aspectRatio,
  onUpdateShot,
  onUpdateEpisodeMeta,
  onUpdateAudioClip,
  onAddAudioClip,
  onExport,
  onUploadAudioClip,
}) => {
  const [playhead, setPlayhead] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [safeGuide, setSafeGuide] = useState(true);
  const [voicePreview, setVoicePreview] = useState(false);
  const [uploadingTrack, setUploadingTrack] = useState<'dialogue' | 'sfx' | 'bgm' | null>(null);
  const [exportingFmt, setExportingFmt] = useState<'jianying' | 'fcpxml' | 'ffmpeg' | null>(null);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [auditioningClipId, setAuditioningClipId] = useState<string | null>(null);
  const [selectedAudioClipId, setSelectedAudioClipId] = useState<string | null>(null);
  const [scrubbingRuler, setScrubbingRuler] = useState(false);
  const [scrolledToEnd, setScrolledToEnd] = useState(false);

  const visualClips = useMemo<TimelineVisualClip[]>(() => {
    if (episode.shots.length > 0) {
      return episode.shots.map((s) => ({
        id: s.id,
        source: 'shot',
        code: s.code,
        title: s.title,
        durationSec: Math.max(1, Number(s.durationSec || 3)),
        transition: s.transition,
        dialogue: s.dialogue,
        previewUrl: s.previewUrl,
        mediaType: s.mediaType === 'video' ? 'video' : 'image',
        ownership: s.ownership,
        rawShot: s,
      }));
    }

    const mediaNodes = (episode.canvasNodes || [])
      .filter((n) => CANVAS_MEDIA_TYPES.has(n.type))
      .sort((a, b) => a.x - b.x || a.y - b.y);

    return mediaNodes.map((n, idx) => {
      const previewUrl = resolveNodePreviewUrl(n);
      const isVid = n.type === 'video' && isVideoMediaUrl(previewUrl);
      return {
        id: n.id,
        source: 'canvas',
        code: `C${String(idx + 1).padStart(2, '0')}`,
        title: n.title || `画布节点 ${idx + 1}`,
        durationSec: Math.max(1, Number(n.data?.durationSec || (n.type === 'video' ? 5 : 3))),
        transition: 'cut',
        dialogue: '',
        previewUrl,
        mediaType: isVid ? 'video' : 'image',
        ownership: n.ownership,
        rawNode: n,
      };
    });
  }, [episode.shots, episode.canvasNodes]);

  const isCanvasFallback = episode.shots.length === 0 && visualClips.length > 0;
  const [selectedClipId, setSelectedClipId] = useState<string | null>(visualClips[0]?.id || null);

  useEffect(() => {
    if (!visualClips.length) {
      setSelectedClipId(null);
      return;
    }
    if (!selectedClipId || !visualClips.some((c) => c.id === selectedClipId)) {
      setSelectedClipId(visualClips[0].id);
    }
  }, [visualClips, selectedClipId]);

  const lastSpokenKeyRef = useRef<string | null>(null);
  const audioPoolRef = useRef<Map<string, { url: string; el: HTMLAudioElement }>>(new Map());
  const auditionAudioRef = useRef<{ clipId: string; el: HTMLAudioElement } | null>(null);
  const createdBlobUrlsRef = useRef<string[]>([]);
  const rulerRef = useRef<HTMLDivElement>(null);
  const exportMenuRef = useRef<HTMLDivElement>(null);
  const dialogueFileRef = useRef<HTMLInputElement>(null);
  const sfxFileRef = useRef<HTMLInputElement>(null);
  const bgmFileRef = useRef<HTMLInputElement>(null);

  const clipRanges = useMemo(() => {
    let cursor = 0;
    return visualClips.map((clip) => {
      const start = cursor;
      const dur = Math.max(1, Number(clip.durationSec || 3));
      cursor += dur;
      return { clip, start, end: cursor, dur };
    });
  }, [visualClips]);

  const audioClips = useMemo(
    () => (episode.audioClips || []) as ExtendedAudioClip[],
    [episode.audioClips]
  );

  const selectedAudioClip = useMemo(
    () => audioClips.find((c) => c.id === selectedAudioClipId) || null,
    [audioClips, selectedAudioClipId]
  );

  const maxAudioEnd = useMemo(
    () =>
      audioClips.reduce(
        (maxEnd, c) => Math.max(maxEnd, Number(c.startSec || 0) + Math.max(0.5, Number(c.durationSec || 3))),
        0
      ),
    [audioClips]
  );

  const hasAnyContent = visualClips.length > 0 || audioClips.length > 0;

  const totalSec = Math.max(
    clipRanges.length ? clipRanges[clipRanges.length - 1].end : 0,
    maxAudioEnd,
    10
  );

  useEffect(() => {
    setScrolledToEnd(false);
  }, [totalSec]);

  const activeRange =
    clipRanges.find((r) => playhead >= r.start && playhead < r.end) || clipRanges[0];
  const selectedClip =
    visualClips.find((c) => c.id === selectedClipId) || activeRange?.clip || null;

  const monitorSpec = useMemo(() => resolveMonitorAspect(aspectRatio), [aspectRatio]);

  const seekFromClientX = useCallback(
    (clientX: number) => {
      const el = rulerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const sec = Math.max(0, Math.min(totalSec, (clientX - rect.left) / PX_PER_SEC));
      setPlayhead(Number(sec.toFixed(2)));
    },
    [totalSec]
  );

  useEffect(() => {
    if (!scrubbingRuler) return;
    const onMove = (e: MouseEvent) => seekFromClientX(e.clientX);
    const onUp = () => setScrubbingRuler(false);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [scrubbingRuler, seekFromClientX]);

  const stopAllPooledAudio = useCallback(() => {
    for (const entry of audioPoolRef.current.values()) {
      try {
        entry.el.pause();
      } catch {
        // noop
      }
    }
  }, []);

  useEffect(() => {
    return () => {
      for (const entry of audioPoolRef.current.values()) {
        try {
          entry.el.pause();
          entry.el.src = '';
        } catch {
          // noop
        }
      }
      audioPoolRef.current.clear();
      if (auditionAudioRef.current) {
        try {
          auditionAudioRef.current.el.pause();
          auditionAudioRef.current.el.src = '';
        } catch {
          // noop
        }
        auditionAudioRef.current = null;
      }
      for (const blobUrl of createdBlobUrlsRef.current) {
        try {
          URL.revokeObjectURL(blobUrl);
        } catch {
          // noop
        }
      }
      createdBlobUrlsRef.current = [];
      try {
        window.speechSynthesis?.cancel();
      } catch {
        // noop
      }
    };
  }, []);

  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => {
      setPlayhead((prev) => {
        const next = prev + 0.1;
        return next >= totalSec ? 0 : Number(next.toFixed(2));
      });
    }, 100);
    return () => clearInterval(id);
  }, [playing, totalSec]);

  useEffect(() => {
    const pool = audioPoolRef.current;

    if (!playing) {
      stopAllPooledAudio();
      lastSpokenKeyRef.current = null;
      try {
        window.speechSynthesis?.cancel();
      } catch {
        // noop
      }
      return;
    }

    if (auditionAudioRef.current) {
      try {
        auditionAudioRef.current.el.pause();
      } catch {
        // noop
      }
      auditionAudioRef.current = null;
      setAuditioningClipId(null);
    }

    const activeClipIds = new Set(audioClips.map((c) => c.id));
    for (const [id, entry] of pool.entries()) {
      if (!activeClipIds.has(id)) {
        try {
          entry.el.pause();
          entry.el.src = '';
        } catch {
          // noop
        }
        pool.delete(id);
      }
    }

    let hasActiveRealDialogueAudio = false;

    for (const clip of audioClips) {
      if (!clip.fileUrl) continue;
      const start = Number(clip.startSec || 0);
      const end = start + Math.max(0.2, Number(clip.durationSec || 3));
      const inRange = !clip.muted && playhead >= start && playhead < end;

      let entry = pool.get(clip.id);
      if (inRange) {
        if (clip.track === 'dialogue') {
          hasActiveRealDialogueAudio = true;
        }
        if (!entry || entry.url !== clip.fileUrl) {
          if (entry) {
            try {
              entry.el.pause();
            } catch {
              // noop
            }
          }
          const el = new Audio(clip.fileUrl);
          el.preload = 'auto';
          entry = { url: clip.fileUrl, el };
          pool.set(clip.id, entry);
        }
        const el = entry.el;
        el.volume = Math.max(0, Math.min(1, Number.isFinite(clip.volume) ? clip.volume : 1));
        const desiredTime = Math.max(0, playhead - start);
        if (el.paused) {
          try {
            if (Number.isFinite(el.duration) && desiredTime < el.duration) {
              el.currentTime = desiredTime;
            } else if (el.readyState >= 1) {
              el.currentTime = desiredTime;
            }
          } catch {
            // ignore seek before metadata ready
          }
          void el.play().catch(() => {});
        } else if (Math.abs(el.currentTime - desiredTime) > 0.65) {
          try {
            el.currentTime = desiredTime;
          } catch {
            // noop
          }
        }
      } else if (entry && !entry.el.paused) {
        try {
          entry.el.pause();
        } catch {
          // noop
        }
      }
    }

    if (!hasActiveRealDialogueAudio && voicePreview) {
      const activeTextDialogueClip = audioClips.find(
        (c) =>
          c.track === 'dialogue' &&
          !c.muted &&
          !c.fileUrl &&
          Boolean(c.text) &&
          playhead >= Number(c.startSec || 0) &&
          playhead < Number(c.startSec || 0) + Math.max(0.5, Number(c.durationSec || 3))
      );

      const textToSpeak = activeTextDialogueClip?.text || activeRange?.clip.dialogue || '';
      const spokenKey = activeTextDialogueClip
        ? `clip:${activeTextDialogueClip.id}`
        : activeRange?.clip.dialogue
          ? `shot:${activeRange.clip.id}`
          : null;

      if (textToSpeak && spokenKey && lastSpokenKeyRef.current !== spokenKey) {
        lastSpokenKeyRef.current = spokenKey;
        try {
          window.speechSynthesis?.cancel();
          const u = new SpeechSynthesisUtterance(textToSpeak);
          u.lang = 'zh-CN';
          u.rate = 1.05;
          window.speechSynthesis?.speak(u);
        } catch {
          // ignore unavailable browser TTS
        }
      }
    }
  }, [playing, playhead, audioClips, voicePreview, activeRange, stopAllPooledAudio]);

  const speakLine = (clipId: string, text?: string) => {
    if (!text) return;
    try {
      window.speechSynthesis?.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'zh-CN';
      u.onend = () => setAuditioningClipId((cur) => (cur === clipId ? null : cur));
      u.onerror = () => setAuditioningClipId((cur) => (cur === clipId ? null : cur));
      setAuditioningClipId(clipId);
      window.speechSynthesis?.speak(u);
    } catch {
      setAuditioningClipId(null);
    }
  };

  const handleAuditionClip = (clip: ExtendedAudioClip) => {
    setSelectedAudioClipId(clip.id);
    if (clip.fileUrl) {
      if (auditionAudioRef.current) {
        const prev = auditionAudioRef.current;
        try {
          prev.el.pause();
        } catch {
          // noop
        }
        auditionAudioRef.current = null;
        if (prev.clipId === clip.id) {
          setAuditioningClipId(null);
          return;
        }
      }
      const el = new Audio(clip.fileUrl);
      el.volume = Math.max(0, Math.min(1, Number.isFinite(clip.volume) ? clip.volume : 1));
      el.onended = () => {
        if (auditionAudioRef.current?.clipId === clip.id) {
          auditionAudioRef.current = null;
        }
        setAuditioningClipId((cur) => (cur === clip.id ? null : cur));
      };
      auditionAudioRef.current = { clipId: clip.id, el };
      setAuditioningClipId(clip.id);
      void el.play().catch(() => {
        setAuditioningClipId(null);
      });
      return;
    }

    if (clip.track === 'dialogue' && clip.text) {
      if (auditioningClipId === clip.id) {
        try {
          window.speechSynthesis?.cancel();
        } catch {
          // noop
        }
        setAuditioningClipId(null);
        return;
      }
      speakLine(clip.id, clip.text);
    }
  };

  const handleTrackFileUpload = async (track: 'dialogue' | 'sfx' | 'bgm', file: File) => {
    setUploadingTrack(track);
    try {
      if (onUploadAudioClip) {
        await onUploadAudioClip(track, file);
      } else {
        const blobUrl = URL.createObjectURL(file);
        createdBlobUrlsRef.current.push(blobUrl);
        const probed = await probeAudioDuration(blobUrl);
        const clipPayload: Partial<ExtendedAudioClip> = {
          track,
          title: file.name.replace(/\.[^.]+$/, ''),
          startSec: Number(playhead.toFixed(1)),
          durationSec: probed || 5.0,
          volume: track === 'bgm' ? 0.55 : 0.95,
          muted: false,
          voiceOrSource: file.name,
          fileUrl: blobUrl,
        };
        await onAddAudioClip(clipPayload);
      }
    } finally {
      setUploadingTrack(null);
    }
  };

  const handleExportClick = async (fmt: 'jianying' | 'fcpxml' | 'ffmpeg') => {
    if (exportingFmt || !hasAnyContent) return;
    setExportMenuOpen(false);
    setExportingFmt(fmt);
    try {
      await onExport(fmt);
    } finally {
      setExportingFmt(null);
    }
  };

  useEffect(() => {
    if (!exportMenuOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setExportMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [exportMenuOpen]);

  const dialogueClips = audioClips.filter((c) => c.track === 'dialogue');
  const sfxClips = audioClips.filter((c) => c.track === 'sfx');
  const bgmClips = audioClips.filter((c) => c.track === 'bgm');
  const trackWidth = Math.max(760, Math.ceil(totalSec * PX_PER_SEC) + 120);

  return (
    <div className="timeline-editor-root">
      {/* Upper Stage: Final Cut style Monitor + Clip Quick Controls */}
      <div className="fcp-upper">
        <div
          className="fcp-monitor-wrap"
          style={{ width: monitorSpec.wrapWidth, maxWidth: '100%' }}
        >
          <div
            className="fcp-monitor"
            style={{
              aspectRatio: monitorSpec.cssAspect,
              height: monitorSpec.monitorHeight,
              maxHeight: '34vh',
            }}
          >
            {activeRange?.clip.previewUrl ? (
              activeRange.clip.mediaType === 'video' ? (
                <video
                  key={activeRange.clip.id}
                  src={activeRange.clip.previewUrl}
                  muted
                  loop
                  autoPlay
                  playsInline
                />
              ) : (
                <img
                  key={activeRange.clip.id}
                  src={activeRange.clip.previewUrl}
                  alt={activeRange.clip.title}
                />
              )
            ) : (
              <div className="tl-monitor-empty">
                <Film size={24} opacity={0.45} />
                <span>暂无画面素材</span>
              </div>
            )}

            {safeGuide && (
              <div className="safe-zone-overlay" aria-hidden="true">
                <span className="safe-tag mono">{monitorSpec.safeLabel}</span>
              </div>
            )}

            {activeRange?.clip.dialogue && (
              <div className={`monitor-sub sub-${episode.subtitleStyle || 'cinema'}`}>
                {activeRange.clip.dialogue}
              </div>
            )}
          </div>
        </div>

        <div className="fcp-side-controls">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div>
              <div className="mono" style={{ fontSize: 11, color: 'var(--ink-tertiary)', display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <span>MULTITRACK MASTER · {episode.code} · {aspectRatio || '16:9'}</span>
                {isCanvasFallback && (
                  <span className="tl-source-badge">画布媒体直剪 ({visualClips.length})</span>
                )}
              </div>
              <div style={{ fontWeight: 700, fontSize: 16, marginTop: 2 }}>
                {activeRange
                  ? `${activeRange.clip.code} · ${activeRange.clip.title}`
                  : '空白多轨时间线（在画布添加媒体或在下方轨道上传音频）'}
              </div>
            </div>
            <span className="runtime-pill mono">
              {playhead.toFixed(1)}s / {totalSec.toFixed(1)}s
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-sm btn-icon"
              disabled={!hasAnyContent}
              onClick={() => setPlayhead(0)}
              title="回到开头"
            >
              <SkipBack size={13} />
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={!hasAnyContent}
              title={!hasAnyContent ? '请先添加画面或上传音轨后再播放' : playing ? '暂停监看' : '播放多轨成片'}
              onClick={() => setPlaying((p) => !p)}
            >
              {playing ? <Pause size={13} /> : <Play size={13} />}
              {playing ? '暂停监看' : '播放成片'}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-icon"
              disabled={!hasAnyContent}
              onClick={() => setPlayhead(Math.max(0, Number((totalSec - 0.5).toFixed(1))))}
              title="跳到结尾"
            >
              <SkipForward size={13} />
            </button>

            <button
              type="button"
              className={`btn btn-sm ${safeGuide ? 'btn-primary' : ''}`}
              onClick={() => setSafeGuide((v) => !v)}
              title="显示/隐藏画面安全框参考线"
            >
              <Shield size={12} />
              安全框
            </button>
            <button
              type="button"
              className={`btn btn-sm ${voicePreview ? 'btn-primary' : ''}`}
              onClick={() => setVoicePreview((v) => !v)}
              title="对无音频文件的纯文本对白启用浏览器语音合成试听"
            >
              <Volume2 size={12} />
              文本朗读回退
            </button>
          </div>

          <div className="surface-card" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 9 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontWeight: 600, fontSize: 12.5, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Subtitles size={13} />
                字幕视觉风格
              </span>
              <div className="segmented">
                {(
                  [
                    ['cinema', '电影暗条'],
                    ['viral_vertical', '爆款卡点'],
                    ['minimal', '极简留白'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={`seg-btn ${(episode.subtitleStyle || 'cinema') === key ? 'active' : ''}`}
                    onClick={() => void onUpdateEpisodeMeta({ subtitleStyle: key })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {selectedClip && selectedClip.source === 'shot' && selectedClip.rawShot && (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingTop: 6, borderTop: '1px solid var(--border-hairline)', flexWrap: 'wrap' }}>
                <div style={{ fontSize: 12 }}>
                  选中 <strong className="mono">{selectedClip.code}</strong> · 转场与时长微调
                </div>
                <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
                  <AppleSelect
                    className="apple-select"
                    style={{ width: 112, padding: '4px 8px', fontSize: 11.5 }}
                    value={selectedClip.transition || 'cut'}
                    onChange={(val) =>
                      void onUpdateShot(selectedClip.id, {
                        transition: val as Shot['transition'],
                      })
                    }
                  >
                    <option value="cut">硬切 Cut</option>
                    <option value="dissolve">叠化 Dissolve</option>
                    <option value="whip">甩镜 Whip</option>
                    <option value="fade">淡入 Fade</option>
                  </AppleSelect>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={selectedClip.durationSec <= 1}
                    title={selectedClip.durationSec <= 1 ? '最短 1.0 秒' : '减少 0.5 秒'}
                    onClick={() =>
                      void onUpdateShot(selectedClip.id, {
                        durationSec: Math.max(1, Number((selectedClip.durationSec - 0.5).toFixed(1))),
                      })
                    }
                  >
                    -0.5s
                  </button>
                  <span className="mono" style={{ fontSize: 11.5, minWidth: 34, textAlign: 'center' }}>
                    {selectedClip.durationSec.toFixed(1)}s
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={selectedClip.durationSec >= 60}
                    title={selectedClip.durationSec >= 60 ? '单镜最长 60 秒' : '增加 0.5 秒'}
                    onClick={() =>
                      void onUpdateShot(selectedClip.id, {
                        durationSec: Math.min(60, Number((selectedClip.durationSec + 0.5).toFixed(1))),
                      })
                    }
                  >
                    +0.5s
                  </button>
                </div>
              </div>
            )}

            {selectedClip && selectedClip.source === 'canvas' && (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingTop: 6, borderTop: '1px solid var(--border-hairline)', fontSize: 12, color: 'var(--ink-secondary)' }}>
                <span>
                  画布片段 <strong className="mono" style={{ color: 'var(--ink-primary)' }}>{selectedClip.code}</strong> · {selectedClip.title}
                </span>
                <span className="mono">
                  {selectedClip.mediaType === 'video' ? 'VIDEO' : 'IMAGE'} · {selectedClip.durationSec.toFixed(1)}s
                </span>
              </div>
            )}

            {selectedAudioClip && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  paddingTop: 6,
                  borderTop: '1px solid var(--border-hairline)',
                  flexWrap: 'wrap',
                  fontSize: 12,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                  <span className="runtime-pill mono">{selectedAudioClip.track.toUpperCase()}</span>
                  <strong style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 160 }}>
                    {selectedAudioClip.title}
                  </strong>
                  {!selectedAudioClip.fileUrl && (
                    <span style={{ fontSize: 11, color: 'var(--status-locked)' }}>
                      {selectedAudioClip.track === 'dialogue' && selectedAudioClip.text
                        ? '纯文本对白（支持朗读）'
                        : '占位标记（建议上传音频）'}
                    </span>
                  )}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ fontSize: 11, color: 'var(--ink-secondary)' }}>音量</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={Math.round((selectedAudioClip.volume ?? 0.8) * 100)}
                    onChange={(e) =>
                      void onUpdateAudioClip(selectedAudioClip.id, {
                        volume: Number(e.target.value) / 100,
                      })
                    }
                    style={{ width: 78 }}
                  />
                  <span className="mono" style={{ fontSize: 11, width: 32 }}>
                    {Math.round((selectedAudioClip.volume ?? 0.8) * 100)}%
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost btn-icon"
                    onClick={() => setSelectedAudioClipId(null)}
                    title="收起音轨参数"
                  >
                    <X size={12} />
                  </button>
                </div>
              </div>
            )}
          </div>

          <div ref={exportMenuRef} style={{ position: 'relative', display: 'inline-flex' }}>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={!hasAnyContent || exportingFmt !== null}
              aria-haspopup="menu"
              aria-expanded={exportMenuOpen}
              title={!hasAnyContent ? '时间线为空，请先添加素材' : '选择导出成片格式'}
              onClick={() => setExportMenuOpen((v) => !v)}
            >
              <Download size={12} />
              {exportingFmt === 'jianying'
                ? '导出剪映中…'
                : exportingFmt === 'fcpxml'
                  ? '导出 FCPXML 中…'
                  : exportingFmt === 'ffmpeg'
                    ? 'FFmpeg 合成中…'
                    : '导出成片'}
              <ChevronDown size={12} />
            </button>

            {exportMenuOpen && (
              <div
                role="menu"
                aria-label="导出成片选项"
                style={{
                  position: 'absolute',
                  top: 'calc(100% + 6px)',
                  left: 0,
                  minWidth: 212,
                  padding: 5,
                  borderRadius: 12,
                  background: 'var(--bg-glass-strong)',
                  backdropFilter: 'blur(18px)',
                  WebkitBackdropFilter: 'blur(18px)',
                  border: '1px solid var(--border-strong)',
                  boxShadow: 'var(--shadow-float)',
                  zIndex: 60,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 2,
                }}
              >
                <button
                  type="button"
                  role="menuitem"
                  className="cmd-item"
                  style={{ width: '100%', border: 'none', background: 'transparent', justifyContent: 'space-between', padding: '7px 10px', fontSize: 12.5 }}
                  onClick={() => void handleExportClick('jianying')}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                    <Download size={13} />
                    导出剪映草稿
                  </span>
                  <span className="mono" style={{ fontSize: 10.5, color: 'var(--ink-tertiary)' }}>Jianying</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="cmd-item"
                  style={{ width: '100%', border: 'none', background: 'transparent', justifyContent: 'space-between', padding: '7px 10px', fontSize: 12.5 }}
                  onClick={() => void handleExportClick('fcpxml')}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                    <Download size={13} />
                    FCPXML 1.11
                  </span>
                  <span className="mono" style={{ fontSize: 10.5, color: 'var(--ink-tertiary)' }}>Final Cut</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="cmd-item"
                  style={{ width: '100%', border: 'none', background: 'transparent', justifyContent: 'space-between', padding: '7px 10px', fontSize: 12.5 }}
                  onClick={() => void handleExportClick('ffmpeg')}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                    <Film size={13} />
                    FFmpeg 合成 MP4
                  </span>
                  <span className="mono" style={{ fontSize: 10.5, color: 'var(--ink-tertiary)' }}>MP4</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Lower Stage: 5-Track Nonlinear Timeline */}
      <div className="fcp-tracks-shell">
        <div className="fcp-tracks-head" style={{ gap: 8, flexWrap: 'wrap' }}>
          <span style={{ fontWeight: 700, fontSize: 12.5 }}>
            5 轨非线性时间线 · 按住时间标尺左右拖拽定位 · 点击音轨片段可试听与调音量
          </span>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-sm"
              disabled={uploadingTrack !== null}
              onClick={() => bgmFileRef.current?.click()}
            >
              <Upload size={12} />
              {uploadingTrack === 'bgm' ? '上传 BGM 中…' : '上传 BGM 音频'}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() =>
                void onAddAudioClip({
                  track: 'sfx',
                  title: 'SFX 标记 / 氛围音',
                  startSec: Number(playhead.toFixed(1)),
                  durationSec: 3.0,
                })
              }
            >
              <Plus size={12} />
              插入声效标记
            </button>
          </div>
        </div>

        <div className="fcp-tracks-viewport">
          <div
            className="fcp-tracks-scroll"
            onScroll={(e) => {
              const el = e.currentTarget;
              const atEnd = el.scrollLeft + el.clientWidth >= el.scrollWidth - 12;
              setScrolledToEnd(atEnd);
            }}
          >
            <div className="fcp-timeline-grid" style={{ width: trackWidth + 148 }}>
            {/* Timecode Ruler (supports click + drag scrubbing) */}
            <div className="fcp-row fcp-ruler-row">
              <div className="fcp-track-label mono">TIMECODE</div>
              <div
                ref={rulerRef}
                className="fcp-track-lane fcp-ruler"
                style={{ width: trackWidth, userSelect: 'none' }}
                onMouseDown={(e) => {
                  setScrubbingRuler(true);
                  seekFromClientX(e.clientX);
                }}
              >
                {Array.from({ length: Math.ceil(totalSec) + 1 }).map((_, sec) => (
                  <div
                    key={sec}
                    className="ruler-tick mono"
                    style={{ left: sec * PX_PER_SEC }}
                  >
                    {sec % 2 === 0 ? `${sec}s` : ''}
                  </div>
                ))}
                <div
                  className="playhead-line"
                  style={{ left: playhead * PX_PER_SEC }}
                />
              </div>
            </div>

            {/* V1 Video / Visual Track */}
            <div className="fcp-row">
              <div className="fcp-track-label">
                <span className="mono" style={{ color: 'var(--accent)', fontWeight: 700 }}>V1</span>
                <span>{isCanvasFallback ? '画布媒体轨' : '主画面轨'}</span>
              </div>
              <div className="fcp-track-lane" style={{ width: trackWidth, height: 58 }}>
                {clipRanges.length === 0 ? (
                  <div className="tl-lane-empty">
                    暂无画面片段 · 在无限画布添加图片 / 视频 / 3D 节点或在分镜台新建镜头后自动入轨
                  </div>
                ) : (
                  clipRanges.map(({ clip, start, dur }) => (
                    <button
                      key={clip.id}
                      type="button"
                      className={`tl-clip tl-video ${selectedClip?.id === clip.id ? 'selected' : ''}`}
                      style={{ left: start * PX_PER_SEC, width: Math.max(44, dur * PX_PER_SEC - 3) }}
                      onClick={() => {
                        setSelectedClipId(clip.id);
                        setPlayhead(start);
                      }}
                    >
                      {clip.previewUrl ? (
                        clip.mediaType === 'video' ? (
                          <video src={clip.previewUrl} muted className="tl-clip-thumb" />
                        ) : (
                          <img src={clip.previewUrl} alt="" className="tl-clip-thumb" />
                        )
                      ) : (
                        <span className="tl-clip-thumb-fallback">
                          <ImageIcon size={13} />
                        </span>
                      )}
                      <div className="tl-clip-info">
                        <span className="mono" style={{ fontWeight: 700 }}>
                          {clip.code}
                        </span>
                        <span>{clip.title}</span>
                      </div>
                      {clip.ownership === 'locked' && <Lock size={11} color="var(--status-locked)" />}
                    </button>
                  ))
                )}
                <div className="playhead-line" style={{ left: playhead * PX_PER_SEC }} />
              </div>
            </div>

            {/* T1 Subtitle Track */}
            <div className="fcp-row">
              <div className="fcp-track-label">
                <span className="mono" style={{ color: 'var(--status-agent)', fontWeight: 700 }}>T1</span>
                <span>字幕轨</span>
              </div>
              <div className="fcp-track-lane" style={{ width: trackWidth, height: 34 }}>
                {clipRanges.filter((r) => r.clip.dialogue).length === 0 ? (
                  <div className="tl-lane-empty">
                    暂无字幕 · 为镜头填写台词后自动生成同步字幕条
                  </div>
                ) : (
                  clipRanges
                    .filter((r) => r.clip.dialogue)
                    .map(({ clip, start, dur }) => (
                      <div
                        key={`sub_${clip.id}`}
                        className="tl-clip tl-sub"
                        style={{
                          left: start * PX_PER_SEC,
                          width: Math.max(40, dur * PX_PER_SEC - 4),
                          padding: '0 8px',
                        }}
                        title={clip.dialogue}
                        onClick={() => setPlayhead(start)}
                      >
                        <span className="tl-sub-label">{clip.dialogue}</span>
                      </div>
                    ))
                )}
                <div className="playhead-line" style={{ left: playhead * PX_PER_SEC }} />
              </div>
            </div>

            {/* A1 Dialogue / Voiceover Track */}
            <div className="fcp-row">
              <div className="fcp-track-label tl-audio-track-label">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
                  <span className="mono" style={{ color: 'var(--status-edited)', fontWeight: 700 }}>A1</span>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>对白</span>
                </span>
                <button
                  type="button"
                  className="tl-track-upload-btn"
                  title={uploadingTrack === 'dialogue' ? '正在上传…' : '上传本地对白/配音音频至 A1 轨'}
                  disabled={uploadingTrack !== null}
                  onClick={() => dialogueFileRef.current?.click()}
                >
                  <Upload size={11} />
                </button>
                <input
                  ref={dialogueFileRef}
                  type="file"
                  accept="audio/*,.mp3,.wav,.m4a,.ogg,.flac,.aac"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      void handleTrackFileUpload('dialogue', f);
                      e.target.value = '';
                    }
                  }}
                />
              </div>
              <div className="fcp-track-lane" style={{ width: trackWidth, height: 42 }}>
                {dialogueClips.length === 0 ? (
                  <div className="tl-lane-empty">
                    点击左侧上传图标添加对白 / 旁白音频（支持 MP3 / WAV / M4A）
                  </div>
                ) : (
                  dialogueClips.map((clip) => (
                    <div
                      key={clip.id}
                      className={`tl-clip tl-dialogue ${clip.muted ? 'muted' : ''} ${clip.fileUrl ? 'has-real-audio' : ''}`}
                      style={{
                        left: clip.startSec * PX_PER_SEC,
                        width: Math.max(60, clip.durationSec * PX_PER_SEC - 4),
                        boxShadow:
                          selectedAudioClipId === clip.id || auditioningClipId === clip.id
                            ? '0 0 0 2px var(--accent)'
                            : undefined,
                      }}
                      onClick={() => handleAuditionClip(clip)}
                      title={
                        clip.fileUrl
                          ? auditioningClipId === clip.id
                            ? '正在播放 · 点击停止'
                            : '点击播放真实音频并调节音量'
                          : '点击浏览器 TTS 试听文本对白'
                      }
                    >
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>
                        {auditioningClipId === clip.id ? '▶ ' : clip.fileUrl ? '♪ ' : ''}
                        {clip.title}
                      </span>
                      <button
                        type="button"
                        className="tl-mute-btn"
                        title={clip.muted ? '取消静音' : '静音此片段'}
                        onClick={(e) => {
                          e.stopPropagation();
                          void onUpdateAudioClip(clip.id, { muted: !clip.muted });
                        }}
                      >
                        {clip.muted ? <VolumeX size={11} /> : <Volume2 size={11} />}
                      </button>
                    </div>
                  ))
                )}
                <div className="playhead-line" style={{ left: playhead * PX_PER_SEC }} />
              </div>
            </div>

            {/* A2 SFX Track */}
            <div className="fcp-row">
              <div className="fcp-track-label tl-audio-track-label">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
                  <span className="mono" style={{ color: 'var(--status-import)', fontWeight: 700 }}>A2</span>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>SFX</span>
                </span>
                <button
                  type="button"
                  className="tl-track-upload-btn"
                  title={uploadingTrack === 'sfx' ? '正在上传…' : '上传本地环境音效至 A2 轨'}
                  disabled={uploadingTrack !== null}
                  onClick={() => sfxFileRef.current?.click()}
                >
                  <Upload size={11} />
                </button>
                <input
                  ref={sfxFileRef}
                  type="file"
                  accept="audio/*,.mp3,.wav,.m4a,.ogg,.flac,.aac"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      void handleTrackFileUpload('sfx', f);
                      e.target.value = '';
                    }
                  }}
                />
              </div>
              <div className="fcp-track-lane" style={{ width: trackWidth, height: 40 }}>
                {sfxClips.length === 0 ? (
                  <div className="tl-lane-empty">
                    点击左侧上传图标添加环境音效 / 拟音素材
                  </div>
                ) : (
                  sfxClips.map((clip) => (
                    <div
                      key={clip.id}
                      className={`tl-clip tl-bgm ${clip.muted ? 'muted' : ''} ${clip.fileUrl ? 'has-real-audio' : ''}`}
                      style={{
                        left: clip.startSec * PX_PER_SEC,
                        width: Math.max(70, clip.durationSec * PX_PER_SEC - 4),
                        boxShadow:
                          selectedAudioClipId === clip.id || auditioningClipId === clip.id
                            ? '0 0 0 2px var(--accent)'
                            : undefined,
                      }}
                      onClick={() => handleAuditionClip(clip)}
                      title={
                        clip.fileUrl
                          ? auditioningClipId === clip.id
                            ? '正在播放 · 点击停止'
                            : '点击播放真实音效并调节音量'
                          : '点击选中并调节参数（占位声效无音频文件）'
                      }
                    >
                      <Music size={11} />
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>
                        {auditioningClipId === clip.id ? '▶ ' : clip.fileUrl ? '♪ ' : ''}
                        {clip.title}
                      </span>
                      <span className="mono" style={{ fontSize: 10, opacity: 0.8 }}>
                        {Math.round(clip.volume * 100)}%
                      </span>
                      <button
                        type="button"
                        className="tl-mute-btn"
                        title={clip.muted ? '取消静音' : '静音此片段'}
                        onClick={(e) => {
                          e.stopPropagation();
                          void onUpdateAudioClip(clip.id, { muted: !clip.muted });
                        }}
                      >
                        {clip.muted ? <VolumeX size={11} /> : <Volume2 size={11} />}
                      </button>
                    </div>
                  ))
                )}
                <div className="playhead-line" style={{ left: playhead * PX_PER_SEC }} />
              </div>
            </div>

            {/* A3 BGM Score Track */}
            <div className="fcp-row">
              <div className="fcp-track-label tl-audio-track-label">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
                  <span className="mono" style={{ color: 'var(--status-locked)', fontWeight: 700 }}>A3</span>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>BGM</span>
                </span>
                <button
                  type="button"
                  className="tl-track-upload-btn"
                  title={uploadingTrack === 'bgm' ? '正在上传…' : '上传本地配乐/歌曲至 A3 轨'}
                  disabled={uploadingTrack !== null}
                  onClick={() => bgmFileRef.current?.click()}
                >
                  <Upload size={11} />
                </button>
                <input
                  ref={bgmFileRef}
                  type="file"
                  accept="audio/*,.mp3,.wav,.m4a,.ogg,.flac,.aac"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      void handleTrackFileUpload('bgm', f);
                      e.target.value = '';
                    }
                  }}
                />
              </div>
              <div className="fcp-track-lane" style={{ width: trackWidth, height: 38 }}>
                {bgmClips.length === 0 ? (
                  <div className="tl-lane-empty">
                    点击左侧上传图标添加配乐 / MV 主曲，支持与 V1 同步监看
                  </div>
                ) : (
                  bgmClips.map((clip) => (
                    <div
                      key={clip.id}
                      className={`tl-clip tl-bgm-score ${clip.muted ? 'muted' : ''} ${clip.fileUrl ? 'has-real-audio' : ''}`}
                      style={{
                        left: clip.startSec * PX_PER_SEC,
                        width: Math.max(90, clip.durationSec * PX_PER_SEC - 4),
                        boxShadow:
                          selectedAudioClipId === clip.id || auditioningClipId === clip.id
                            ? '0 0 0 2px var(--accent)'
                            : undefined,
                      }}
                      onClick={() => handleAuditionClip(clip)}
                      title={
                        clip.fileUrl
                          ? auditioningClipId === clip.id
                            ? '正在播放 · 点击停止'
                            : '点击播放真实配乐并调节音量'
                          : '点击选中并调节参数'
                      }
                    >
                      <Music size={11} style={{ flexShrink: 0 }} />
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>
                        {auditioningClipId === clip.id ? '▶ ' : clip.fileUrl ? '♪ ' : ''}
                        {clip.title}
                      </span>
                      <span className="mono" style={{ fontSize: 10 }}>
                        {Math.round(clip.volume * 100)}%
                      </span>
                      <button
                        type="button"
                        className="tl-mute-btn"
                        title={clip.muted ? '取消静音' : '静音此片段'}
                        onClick={(e) => {
                          e.stopPropagation();
                          void onUpdateAudioClip(clip.id, { muted: !clip.muted });
                        }}
                      >
                        {clip.muted ? <VolumeX size={11} /> : <Volume2 size={11} />}
                      </button>
                    </div>
                  ))
                )}
                <div className="playhead-line" style={{ left: playhead * PX_PER_SEC }} />
              </div>
            </div>
          </div>
          </div>
          {totalSec > 16 && !scrolledToEnd && (
            <div className="fcp-scroll-hint-fade" aria-hidden="true">
              <span className="fcp-scroll-hint-pill mono">横向滚动 →</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
