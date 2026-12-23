import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Crosshair,
  Eye,
  Film,
  GitCompare,
  Layers,
  Loader2,
  Lock,
  MessageSquarePlus,
  Pause,
  Play,
  Sparkles,
  Trash2,
  Unlock,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import type { Episode, Shot } from '../types';
import { AppleSelect } from './AppleSelect';
import '../styles/review-studio.css';

/* ============================================================================
   Exported TypeScript Contracts
   ============================================================================ */

export interface ReviewAnnotation {
  id: string;
  timeSec: number;
  shotId?: string | null;
  shotCode?: string;
  xPct: number; // 0..100
  yPct: number; // 0..100
  radiusPct: number; // 4..25
  note: string;
  status: 'open' | 'digested' | 'accepted' | 'reverted';
  createdAt: string;
}

export interface ReviewDiffItem {
  id: string;
  annotationId: string;
  shotId?: string | null;
  shotCode?: string;
  summary: string;
  beforePrompt?: string;
  afterPrompt?: string;
  beforePreviewUrl?: string;
  afterPreviewUrl?: string;
  analysisMode?: 'vision_llm' | 'text_llm' | 'rule_fallback' | string;
  annotatedFrameUrl?: string;
  visualObservation?: string;
  fallbackReason?: string;
  status: 'pending_accept' | 'accepted' | 'reverted';
  createdAt: string;
}

export interface ReviewStudioProps {
  projectTitle: string;
  aspectRatio: string;
  episode: Episode;
  draftAnimaticUrl?: string | null;
  masterVideoUrl?: string | null;
  annotations: ReviewAnnotation[];
  diffs: ReviewDiffItem[];
  onCompileDraftAnimatic: () => Promise<{ downloadUrl?: string; durationSec?: number; elapsedMs?: number }>;
  onCompileMasterVideo: () => Promise<{ downloadUrl?: string; path?: string; note?: string }>;
  onAddAnnotation: (payload: {
    timeSec: number;
    shotId?: string | null;
    xPct: number;
    yPct: number;
    radiusPct: number;
    note: string;
  }) => Promise<void>;
  onDeleteAnnotation?: (annotationId: string) => Promise<void>;
  onDigestAnnotations: (annotationIds?: string[]) => Promise<void>;
  onResolveDiff: (diffId: string, action: 'accept' | 'revert') => Promise<void>;
  onToggleShotLock: (shot: Shot) => Promise<void>;
  onOpenCanvas: () => void;
  onOpenTimeline: () => void;
  onOpenCodeMotion?: () => void;
}

/* ============================================================================
   Internal Types & Pure Helpers
   ============================================================================ */

type PlaybackSource = 'draft' | 'master' | 'sequence';
type InspectorTab = 'queue' | 'diffs';
type QueueFilter = 'all' | 'open' | 'digested' | 'resolved';
type DiffFilter = 'all' | 'pending_accept' | 'accepted' | 'reverted';

interface ShotSpan {
  shot: Shot;
  startSec: number;
  endSec: number;
  durationSec: number;
}

interface DraftPinState {
  timeSec: number;
  shotId: string | null;
  shotCode: string;
  xPct: number;
  yPct: number;
  radiusPct: number;
  isDragging: boolean;
}

interface FeedbackBanner {
  kind: 'info' | 'ok' | 'error';
  message: string;
}

const QUICK_NOTE_CHIPS = [
  '换特写镜头',
  '节奏太慢剪短2秒',
  '人物表情再狠一点',
  '换实拍素材',
  '光影再压暗一点',
] as const;

const SPEED_OPTIONS = [
  { value: '0.5', label: '0.5×' },
  { value: '1', label: '1.0×' },
  { value: '1.25', label: '1.25×' },
  { value: '1.5', label: '1.5×' },
  { value: '2', label: '2.0×' },
];

const ANNOTATION_STATUS_LABEL: Record<ReviewAnnotation['status'], string> = {
  open: '待消化',
  digested: '已消化',
  accepted: '已采纳',
  reverted: '已回退',
};

const DIFF_STATUS_LABEL: Record<ReviewDiffItem['status'], string> = {
  pending_accept: '待验收',
  accepted: '已采纳',
  reverted: '已回退',
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function formatTimecode(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe - Math.floor(safe)) * 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

function parseAspectRatio(ratio: string): number {
  const normalized = (ratio || '16:9').trim();
  const parts = normalized.split(':').map((p) => Number(p.trim()));
  if (parts.length === 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1]) && parts[0] > 0 && parts[1] > 0) {
    return parts[0] / parts[1];
  }
  return 16 / 9;
}

function isVideoUrl(url?: string | null): boolean {
  if (!url) return false;
  if (url.startsWith('data:video/')) return true;
  if (url.startsWith('data:image/')) return false;
  if (/\.(png|jpe?g|webp|gif|svg)($|\?)/i.test(url)) return false;
  return /\.(mp4|mov|webm|mkv|m4v)($|\?)/i.test(url);
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.isContentEditable;
}

/* ============================================================================
   Main Component: ReviewStudio
   ============================================================================ */

export const ReviewStudio: React.FC<ReviewStudioProps> = ({
  projectTitle,
  aspectRatio,
  episode,
  draftAnimaticUrl,
  masterVideoUrl,
  annotations,
  diffs,
  onCompileDraftAnimatic,
  onCompileMasterVideo,
  onAddAnnotation,
  onDeleteAnnotation,
  onDigestAnnotations,
  onResolveDiff,
  onToggleShotLock,
  onOpenCanvas,
  onOpenCodeMotion,
}) => {
  /* ---- Source & Compilation State ---- */
  const [localDraftUrl, setLocalDraftUrl] = useState<string | null>(null);
  const [localMasterUrl, setLocalMasterUrl] = useState<string | null>(null);
  const [draftElapsedMs, setDraftElapsedMs] = useState<number | null>(null);
  const [compilingDraft, setCompilingDraft] = useState(false);
  const [compilingMaster, setCompilingMaster] = useState(false);

  const effectiveDraftUrl = draftAnimaticUrl || localDraftUrl || null;
  const effectiveMasterUrl = masterVideoUrl || localMasterUrl || null;

  const [source, setSource] = useState<PlaybackSource>(() => {
    if (draftAnimaticUrl) return 'draft';
    if (masterVideoUrl) return 'master';
    return 'sequence';
  });

  // Reset local URL overrides if switching episode
  useEffect(() => {
    setLocalDraftUrl(null);
    setLocalMasterUrl(null);
    setDraftElapsedMs(null);
  }, [episode.id]);

  /* ---- Transport & Playback State ---- */
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [videoDurationSec, setVideoDurationSec] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);

  /* ---- Frame Annotation Mode & Draft Pin ---- */
  const [annotateMode, setAnnotateMode] = useState(true);
  const [showAllPinsOnFrame, setShowAllPinsOnFrame] = useState(false);
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<string | null>(null);
  const [highlightedDiffId, setHighlightedDiffId] = useState<string | null>(null);
  const [draftPin, setDraftPin] = useState<DraftPinState | null>(null);
  const [draftNote, setDraftNote] = useState('');
  const [submittingNote, setSubmittingNote] = useState(false);

  /* ---- Inspector Tabs & Action Busy States ---- */
  const [activeTab, setActiveTab] = useState<InspectorTab>('queue');
  const [queueFilter, setQueueFilter] = useState<QueueFilter>('all');
  const [diffFilter, setDiffFilter] = useState<DiffFilter>('all');
  const [digestingIds, setDigestingIds] = useState<string | null>(null);
  const [resolvingDiffId, setResolvingDiffId] = useState<string | null>(null);
  const [togglingLockShotId, setTogglingLockShotId] = useState<string | null>(null);
  const [deletingAnnId, setDeletingAnnId] = useState<string | null>(null);
  const [banner, setBanner] = useState<FeedbackBanner | null>(null);

  /* ---- Layout / Refs ---- */
  const stageWrapRef = useRef<HTMLDivElement | null>(null);
  const frameBoxRef = useRef<HTMLDivElement | null>(null);
  const mainVideoRef = useRef<HTMLVideoElement | null>(null);
  const seqVideoRef = useRef<HTMLVideoElement | null>(null);
  const scrubberRef = useRef<HTMLDivElement | null>(null);
  const noteInputRef = useRef<HTMLTextAreaElement | null>(null);
  const isScrubbingRef = useRef(false);
  const dragOriginRef = useRef<{ xPct: number; yPct: number; moved: boolean } | null>(null);
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 800, h: 480 });

  /* ---- Shot Timeline Calculation ---- */
  const shotSpans = useMemo<ShotSpan[]>(() => {
    let cursor = 0;
    return (episode.shots || []).map((shot) => {
      const dur = Math.max(0.5, Number(shot.durationSec || 3));
      const span: ShotSpan = {
        shot,
        startSec: cursor,
        endSec: cursor + dur,
        durationSec: dur,
      };
      cursor += dur;
      return span;
    });
  }, [episode.shots]);

  const sequenceDurationSec = useMemo(
    () => shotSpans.reduce((acc, s) => acc + s.durationSec, 0),
    [shotSpans]
  );

  const activeVideoUrl = source === 'draft' ? effectiveDraftUrl : source === 'master' ? effectiveMasterUrl : null;
  const isRealVideoActive = (source === 'draft' || source === 'master') && Boolean(activeVideoUrl);

  const totalDurationSec = useMemo(() => {
    if (isRealVideoActive && videoDurationSec > 0) return videoDurationSec;
    return Math.max(0, sequenceDurationSec);
  }, [isRealVideoActive, videoDurationSec, sequenceDurationSec]);

  const findShotSpanAtTime = useCallback(
    (timeSec: number): ShotSpan | null => {
      if (shotSpans.length === 0) return null;
      const clamped = clamp(timeSec, 0, Math.max(0, sequenceDurationSec - 0.001));
      const found = shotSpans.find((s) => clamped >= s.startSec && clamped < s.endSec);
      return found || shotSpans[shotSpans.length - 1];
    },
    [shotSpans, sequenceDurationSec]
  );

  const activeShotSpan = useMemo(() => {
    if (shotSpans.length === 0) return null;
    if (isRealVideoActive && videoDurationSec > 0 && sequenceDurationSec > 0) {
      const mappedTime = (clamp(currentTimeSec, 0, videoDurationSec) / videoDurationSec) * sequenceDurationSec;
      return findShotSpanAtTime(mappedTime);
    }
    return findShotSpanAtTime(currentTimeSec);
  }, [shotSpans.length, isRealVideoActive, videoDurationSec, sequenceDurationSec, currentTimeSec, findShotSpanAtTime]);

  const activeShot = activeShotSpan?.shot || null;

  /* ---- Indexed Annotations & Shot Lookup ---- */
  const shotById = useMemo(() => {
    const map = new Map<string, Shot>();
    for (const s of episode.shots || []) map.set(s.id, s);
    return map;
  }, [episode.shots]);

  const shotByCode = useMemo(() => {
    const map = new Map<string, Shot>();
    for (const s of episode.shots || []) map.set(s.code, s);
    return map;
  }, [episode.shots]);

  const resolveAnnotationShot = useCallback(
    (ann: ReviewAnnotation): Shot | null => {
      if (ann.shotId && shotById.has(ann.shotId)) return shotById.get(ann.shotId) || null;
      if (ann.shotCode && shotByCode.has(ann.shotCode)) return shotByCode.get(ann.shotCode) || null;
      return findShotSpanAtTime(ann.timeSec)?.shot || null;
    },
    [shotById, shotByCode, findShotSpanAtTime]
  );

  const indexedAnnotations = useMemo(() => {
    const sorted = [...annotations].sort((a, b) => {
      if (a.timeSec !== b.timeSec) return a.timeSec - b.timeSec;
      return (a.createdAt || '').localeCompare(b.createdAt || '');
    });
    return sorted.map((ann, index) => ({
      ann,
      number: index + 1,
      shot: resolveAnnotationShot(ann),
    }));
  }, [annotations, resolveAnnotationShot]);

  const annotationIndexById = useMemo(() => {
    const map = new Map<string, number>();
    indexedAnnotations.forEach(({ ann, number }) => map.set(ann.id, number));
    return map;
  }, [indexedAnnotations]);

  const annotationById = useMemo(() => {
    const map = new Map<string, ReviewAnnotation>();
    annotations.forEach((a) => map.set(a.id, a));
    return map;
  }, [annotations]);

  const diffByAnnotationId = useMemo(() => {
    const map = new Map<string, ReviewDiffItem>();
    diffs.forEach((d) => map.set(d.annotationId, d));
    return map;
  }, [diffs]);

  /* ---- Counts & Filtered Lists ---- */
  const openAnnotations = useMemo(
    () => indexedAnnotations.filter((item) => item.ann.status === 'open'),
    [indexedAnnotations]
  );

  const openLockedCount = useMemo(
    () => openAnnotations.filter((item) => item.shot?.ownership === 'locked').length,
    [openAnnotations]
  );

  const pendingDiffCount = useMemo(
    () => diffs.filter((d) => d.status === 'pending_accept').length,
    [diffs]
  );

  const filteredQueue = useMemo(() => {
    return indexedAnnotations.filter(({ ann }) => {
      if (queueFilter === 'all') return true;
      if (queueFilter === 'open') return ann.status === 'open';
      if (queueFilter === 'digested') return ann.status === 'digested';
      return ann.status === 'accepted' || ann.status === 'reverted';
    });
  }, [indexedAnnotations, queueFilter]);

  const filteredDiffs = useMemo(() => {
    return diffs.filter((d) => {
      if (diffFilter === 'all') return true;
      return d.status === diffFilter;
    });
  }, [diffs, diffFilter]);

  /* ---- Observe Stage Size for Perfect Aspect-Ratio Frame Fitting ---- */
  useEffect(() => {
    const el = stageWrapRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      // Account for stage padding (horizontal 48px, vertical 82px)
      setStageSize({
        w: Math.max(200, rect.width - 48),
        h: Math.max(160, rect.height - 82),
      });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const frameBoxDimensions = useMemo(() => {
    const ar = parseAspectRatio(aspectRatio);
    const maxW = stageSize.w;
    const maxH = stageSize.h;
    let width = maxW;
    let height = width / ar;
    if (height > maxH) {
      height = maxH;
      width = height * ar;
    }
    return {
      width: Math.max(180, Math.floor(width)),
      height: Math.max(120, Math.floor(height)),
    };
  }, [aspectRatio, stageSize]);

  /* ---- Seek & Playback Mechanics ---- */
  const seekTo = useCallback(
    (targetSec: number) => {
      const maxT = Math.max(0, totalDurationSec);
      const clamped = clamp(targetSec, 0, maxT);
      setCurrentTimeSec(clamped);
      if (isRealVideoActive && mainVideoRef.current) {
        try {
          mainVideoRef.current.currentTime = clamped;
        } catch {
          // Ignore seek errors before metadata is loaded
        }
      }
    },
    [totalDurationSec, isRealVideoActive]
  );

  const pausePlayback = useCallback(() => {
    setIsPlaying(false);
    if (mainVideoRef.current && !mainVideoRef.current.paused) {
      mainVideoRef.current.pause();
    }
    if (seqVideoRef.current && !seqVideoRef.current.paused) {
      seqVideoRef.current.pause();
    }
  }, []);

  const togglePlay = useCallback(() => {
    if (totalDurationSec <= 0) return;
    setDraftPin(null);
    setIsPlaying((prev) => {
      if (prev) {
        if (mainVideoRef.current) mainVideoRef.current.pause();
        return false;
      }
      if (currentTimeSec >= totalDurationSec - 0.08) {
        seekTo(0);
      }
      return true;
    });
  }, [totalDurationSec, currentTimeSec, seekTo]);

  const stepTime = useCallback(
    (deltaSec: number) => {
      pausePlayback();
      seekTo(currentTimeSec + deltaSec);
    },
    [pausePlayback, seekTo, currentTimeSec]
  );

  // Sync real <video> play/pause/rate/mute
  useEffect(() => {
    const video = mainVideoRef.current;
    if (!isRealVideoActive || !video) return;
    video.muted = isMuted;
    video.playbackRate = playbackRate;
    if (isPlaying) {
      const p = video.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => setIsPlaying(false));
      }
    } else if (!video.paused) {
      video.pause();
    }
  }, [isRealVideoActive, isPlaying, isMuted, playbackRate, activeVideoUrl]);

  // Smooth rAF playhead sync for real <video>
  useEffect(() => {
    if (!isRealVideoActive || !isPlaying) return;
    let rafId = 0;
    const tick = () => {
      const v = mainVideoRef.current;
      if (v && !isScrubbingRef.current) {
        setCurrentTimeSec(v.currentTime);
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isRealVideoActive, isPlaying]);

  // Sequence mode timer via rAF
  useEffect(() => {
    if (isRealVideoActive || !isPlaying || sequenceDurationSec <= 0) return;
    let rafId = 0;
    let lastTs = performance.now();
    const tick = (now: number) => {
      const dt = ((now - lastTs) / 1000) * playbackRate;
      lastTs = now;
      setCurrentTimeSec((prev) => {
        const next = prev + dt;
        if (next >= sequenceDurationSec) {
          setIsPlaying(false);
          return sequenceDurationSec;
        }
        return next;
      });
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isRealVideoActive, isPlaying, sequenceDurationSec, playbackRate]);

  // Sync embedded shot <video> when in Sequence mode
  useEffect(() => {
    if (isRealVideoActive) return;
    const v = seqVideoRef.current;
    if (!v || !activeShotSpan) return;
    v.muted = isMuted;
    v.playbackRate = playbackRate;
    const localTime = Math.max(0, currentTimeSec - activeShotSpan.startSec);
    if (Math.abs(v.currentTime - localTime) > 0.35) {
      try {
        v.currentTime = localTime;
      } catch {
        // Ignore before metadata ready
      }
    }
    if (isPlaying) {
      const p = v.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } else if (!v.paused) {
      v.pause();
    }
  }, [isRealVideoActive, isPlaying, isMuted, playbackRate, activeShotSpan, currentTimeSec]);

  // Reset playback state cleanly when switching source
  const handleSelectSource = (nextSource: PlaybackSource) => {
    pausePlayback();
    setDraftPin(null);
    setSource(nextSource);
    setCurrentTimeSec(0);
    setVideoDurationSec(0);
  };

  /* ---- Global Keyboard Shortcuts (Space, ←/→, Esc) ---- */
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (draftPin) {
          e.preventDefault();
          setDraftPin(null);
          setDraftNote('');
        }
        return;
      }
      if (isEditableElement(e.target)) return;
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        stepTime(e.shiftKey ? -1.0 : -0.1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        stepTime(e.shiftKey ? 1.0 : 0.1);
      } else if (e.key === 'k' || e.key === 'K') {
        e.preventDefault();
        pausePlayback();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [draftPin, togglePlay, stepTime, pausePlayback]);

  // Autofocus note input whenever a draft pin finishes placement
  useEffect(() => {
    if (draftPin && !draftPin.isDragging) {
      window.setTimeout(() => noteInputRef.current?.focus(), 20);
    }
  }, [draftPin?.isDragging, draftPin?.xPct, draftPin?.yPct]);

  /* ---- On-Frame Circle Pin Drawing ---- */
  const getFrameCoords = (clientX: number, clientY: number) => {
    const rect = frameBoxRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    const xPct = clamp(((clientX - rect.left) / rect.width) * 100, 3, 97);
    const yPct = clamp(((clientY - rect.top) / rect.height) * 100, 3, 97);
    return { xPct, yPct, rect };
  };

  const handleFramePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    // Ignore clicks on existing pins or controls inside frame
    if ((e.target as HTMLElement).closest('[data-pin-interactive="true"]')) return;

    if (!annotateMode) {
      togglePlay();
      return;
    }

    // Do not draw pins onto an empty uncompiled video slate
    if ((source === 'draft' && !effectiveDraftUrl) || (source === 'master' && !effectiveMasterUrl)) {
      return;
    }

    const coords = getFrameCoords(e.clientX, e.clientY);
    if (!coords) return;

    pausePlayback();
    setSelectedAnnotationId(null);
    setDraftNote('');

    const matchedShot = activeShot;
    dragOriginRef.current = { xPct: coords.xPct, yPct: coords.yPct, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);

    setDraftPin({
      timeSec: round1(currentTimeSec),
      shotId: matchedShot?.id ?? null,
      shotCode: matchedShot?.code || '',
      xPct: round1(coords.xPct),
      yPct: round1(coords.yPct),
      radiusPct: 9,
      isDragging: true,
    });
  };

  const handleFramePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const origin = dragOriginRef.current;
    if (!origin) return;
    const coords = getFrameCoords(e.clientX, e.clientY);
    if (!coords) return;

    const dxPx = ((coords.xPct - origin.xPct) / 100) * coords.rect.width;
    const dyPx = ((coords.yPct - origin.yPct) / 100) * coords.rect.height;
    const distPx = Math.hypot(dxPx, dyPx);
    const minSide = Math.min(coords.rect.width, coords.rect.height);
    const distPct = (distPx / Math.max(1, minSide)) * 100;

    if (distPct > 2.2) {
      origin.moved = true;
      setDraftPin((prev) =>
        prev
          ? {
              ...prev,
              radiusPct: round1(clamp(distPct, 4, 25)),
            }
          : null
      );
    }
  };

  const handleFramePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const origin = dragOriginRef.current;
    if (!origin) return;
    dragOriginRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setDraftPin((prev) =>
      prev
        ? {
            ...prev,
            radiusPct: origin.moved ? clamp(prev.radiusPct, 4, 25) : 9,
            isDragging: false,
          }
        : null
    );
  };

  const handleDropCenterPin = () => {
    pausePlayback();
    setAnnotateMode(true);
    setSelectedAnnotationId(null);
    setDraftNote('');
    setDraftPin({
      timeSec: round1(currentTimeSec),
      shotId: activeShot?.id ?? null,
      shotCode: activeShot?.code || '',
      xPct: 50,
      yPct: 50,
      radiusPct: 10,
      isDragging: false,
    });
  };

  const handleSubmitDraftPin = async () => {
    if (!draftPin) return;
    const trimmed = draftNote.trim();
    if (!trimmed) {
      noteInputRef.current?.focus();
      return;
    }
    setSubmittingNote(true);
    setBanner(null);
    try {
      await onAddAnnotation({
        timeSec: draftPin.timeSec,
        shotId: draftPin.shotId,
        xPct: clamp(round1(draftPin.xPct), 0, 100),
        yPct: clamp(round1(draftPin.yPct), 0, 100),
        radiusPct: clamp(round1(draftPin.radiusPct), 4, 25),
        note: trimmed,
      });
      setDraftPin(null);
      setDraftNote('');
      setActiveTab('queue');
    } catch (err) {
      setBanner({
        kind: 'error',
        message: `保存批注失败：${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setSubmittingNote(false);
    }
  };

  /* ---- Compute Smart Floating Popover Position inside Stage ---- */
  const popoverStyle = useMemo<React.CSSProperties | null>(() => {
    if (!draftPin || draftPin.isDragging) return null;
    const stageEl = stageWrapRef.current;
    const frameEl = frameBoxRef.current;
    if (!stageEl || !frameEl) {
      return { right: 16, bottom: 16 };
    }
    const stageRect = stageEl.getBoundingClientRect();
    const frameRect = frameEl.getBoundingClientRect();
    const pinX = frameRect.left - stageRect.left + (draftPin.xPct / 100) * frameRect.width;
    const pinY = frameRect.top - stageRect.top + (draftPin.yPct / 100) * frameRect.height;

    const popW = 316;
    const popH = 260;
    const pad = 12;
    const offset = Math.max(24, (draftPin.radiusPct / 100) * Math.min(frameRect.width, frameRect.height) + 14);

    let left = pinX + offset;
    if (left + popW > stageRect.width - pad) {
      left = pinX - offset - popW;
    }
    left = clamp(left, pad, Math.max(pad, stageRect.width - popW - pad));

    let top = pinY - 48;
    if (top + popH > stageRect.height - pad) {
      top = stageRect.height - popH - pad;
    }
    top = clamp(top, 46, Math.max(46, stageRect.height - popH - pad));

    return { left, top };
  }, [draftPin, stageSize, frameBoxDimensions]);

  /* ---- Scrubber Drag-to-Seek ---- */
  const seekFromScrubberClientX = useCallback(
    (clientX: number) => {
      const el = scrubberRef.current;
      if (!el || totalDurationSec <= 0) return;
      const rect = el.getBoundingClientRect();
      const ratio = clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1);
      seekTo(ratio * totalDurationSec);
    },
    [totalDurationSec, seekTo]
  );

  const handleScrubberPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    isScrubbingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    seekFromScrubberClientX(e.clientX);
  };

  const handleScrubberPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isScrubbingRef.current) return;
    seekFromScrubberClientX(e.clientX);
  };

  const handleScrubberPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isScrubbingRef.current) return;
    isScrubbingRef.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  /* ---- Action Handlers ---- */
  const handleCompileDraft = async () => {
    setCompilingDraft(true);
    setBanner(null);
    const t0 = performance.now();
    try {
      const res = await onCompileDraftAnimatic();
      const elapsed = typeof res?.elapsedMs === 'number' ? res.elapsedMs : Math.round(performance.now() - t0);
      setDraftElapsedMs(elapsed);
      if (res?.downloadUrl) {
        setLocalDraftUrl(res.downloadUrl);
        pausePlayback();
        setSource('draft');
        setCurrentTimeSec(0);
      }
      const durText = typeof res?.durationSec === 'number' ? ` · ${res.durationSec.toFixed(1)}s` : '';
      setBanner({
        kind: 'ok',
        message: `2 秒零成本草稿预演编译完成（${elapsed}ms${durText} · $0），已切入审片播放。`,
      });
    } catch (err) {
      setBanner({
        kind: 'error',
        message: `编译草稿失败：${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setCompilingDraft(false);
    }
  };

  const handleCompileMaster = async () => {
    setCompilingMaster(true);
    setBanner(null);
    try {
      const res = await onCompileMasterVideo();
      if (res?.downloadUrl) {
        setLocalMasterUrl(res.downloadUrl);
        pausePlayback();
        setSource('master');
        setCurrentTimeSec(0);
      }
      setBanner({
        kind: 'ok',
        message: res?.note || '高清成片编译完成，已切换至 Master 审片源。',
      });
    } catch (err) {
      setBanner({
        kind: 'error',
        message: `编译高清成片失败：${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setCompilingMaster(false);
    }
  };

  const handleSelectAnnotation = (ann: ReviewAnnotation) => {
    pausePlayback();
    setDraftPin(null);
    setSelectedAnnotationId(ann.id);
    seekTo(ann.timeSec);
  };

  const handleDigest = async (annotationIds?: string[]) => {
    const key = annotationIds && annotationIds.length > 0 ? annotationIds.join(',') : '__all__';
    setDigestingIds(key);
    setBanner(null);
    try {
      await onDigestAnnotations(annotationIds);
      setActiveTab('diffs');
      setDiffFilter('all');
      setBanner({
        kind: 'ok',
        message: 'AI 助手已消化批注并生成修改方案，请在右侧「修改 Diff 验收」对比采纳或回退。',
      });
    } catch (err) {
      setBanner({
        kind: 'error',
        message: `Agent 消化批注失败：${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setDigestingIds(null);
    }
  };

  const handleResolveDiff = async (diffId: string, action: 'accept' | 'revert') => {
    setResolvingDiffId(`${diffId}:${action}`);
    setBanner(null);
    try {
      await onResolveDiff(diffId, action);
      setBanner({
        kind: 'ok',
        message: action === 'accept' ? '已采纳新版本并同步至分镜。' : '已一键回退至修改前版本。',
      });
    } catch (err) {
      setBanner({
        kind: 'error',
        message: `操作失败：${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setResolvingDiffId(null);
    }
  };

  const handleToggleLock = async (shot: Shot) => {
    setTogglingLockShotId(shot.id);
    try {
      await onToggleShotLock(shot);
    } catch (err) {
      setBanner({
        kind: 'error',
        message: `切换锁定状态失败：${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setTogglingLockShotId(null);
    }
  };

  const handleDeleteAnnotation = async (annotationId: string) => {
    if (!onDeleteAnnotation) return;
    setDeletingAnnId(annotationId);
    try {
      await onDeleteAnnotation(annotationId);
      if (selectedAnnotationId === annotationId) setSelectedAnnotationId(null);
    } catch (err) {
      setBanner({
        kind: 'error',
        message: `删除批注失败：${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setDeletingAnnId(null);
    }
  };

  /* ---- Visible Pins on Current Frame ---- */
  const visibleFramePins = useMemo(() => {
    return indexedAnnotations.filter(({ ann }) => {
      if (showAllPinsOnFrame) return true;
      if (ann.id === selectedAnnotationId) return true;
      if (Math.abs(ann.timeSec - currentTimeSec) <= 1.5) return true;
      if (activeShot && (ann.shotId === activeShot.id || (ann.shotCode && ann.shotCode === activeShot.code))) {
        return true;
      }
      return false;
    });
  }, [indexedAnnotations, showAllPinsOnFrame, selectedAnnotationId, currentTimeSec, activeShot]);

  const playheadPct = totalDurationSec > 0 ? clamp((currentTimeSec / totalDurationSec) * 100, 0, 100) : 0;

  const isActiveShotLocked = activeShot?.ownership === 'locked';
  const activeShotHasVideo = activeShot ? activeShot.mediaType === 'video' || isVideoUrl(activeShot.previewUrl) : false;

  return (
    <div className="rs-root">
      {/* ====================================================================
          1. COMPACT SINGLE-ROW HEADER (Playback Source + Compile Actions)
         ==================================================================== */}
      <header
        className="rs-topbar"
        style={{
          flexWrap: 'nowrap',
          minHeight: 42,
          padding: '5px 12px',
          gap: 8,
          overflowX: 'auto',
        }}
      >
        <div className="rs-topbar-left" style={{ flexWrap: 'nowrap', gap: 8, flexShrink: 0 }}>
          <span
            className="rs-ep-badge mono"
            title={`${projectTitle} · ${episode.title || episode.code}`}
          >
            {episode.code || 'EP01'}
          </span>

          <div className="rs-source-switcher" role="tablist" aria-label="审片播放源">
            <button
              type="button"
              role="tab"
              aria-selected={source === 'draft'}
              className={`rs-source-pill ${source === 'draft' ? 'is-active' : ''}`}
              style={{ height: 26, padding: '0 9px', fontSize: 11.5 }}
              onClick={() => handleSelectSource('draft')}
            >
              <span className={`rs-source-dot ${effectiveDraftUrl ? 'is-ready' : ''}`} />
              <span>⚡ 2秒草稿</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={source === 'master'}
              className={`rs-source-pill ${source === 'master' ? 'is-active' : ''}`}
              style={{ height: 26, padding: '0 9px', fontSize: 11.5 }}
              onClick={() => handleSelectSource('master')}
            >
              <span className={`rs-source-dot ${effectiveMasterUrl ? 'is-ready' : ''}`} />
              <span>🎬 高清成片</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={source === 'sequence'}
              className={`rs-source-pill ${source === 'sequence' ? 'is-active' : ''}`}
              style={{ height: 26, padding: '0 9px', fontSize: 11.5 }}
              onClick={() => handleSelectSource('sequence')}
            >
              <span className={`rs-source-dot ${shotSpans.length > 0 ? 'is-ready' : ''}`} />
              <span>🎞 分镜序列</span>
            </button>
          </div>
        </div>

        <div className="rs-topbar-right" style={{ flexWrap: 'nowrap', gap: 6, flexShrink: 0 }}>
          <button
            type="button"
            className="rs-btn rs-btn-sm rs-btn-draft"
            disabled={compilingDraft}
            onClick={handleCompileDraft}
            title="本地极速合成零成本草稿预演视频（$0）"
          >
            {compilingDraft ? <Loader2 size={12} className="rs-spin" /> : <Zap size={12} />}
            <span>{compilingDraft ? '编译草稿中…' : '编译 2秒草稿 ($0)'}</span>
            {draftElapsedMs !== null && !compilingDraft && (
              <span className="rs-elapsed-tag mono">{draftElapsedMs}ms</span>
            )}
          </button>

          <button
            type="button"
            className="rs-btn rs-btn-sm"
            disabled={compilingMaster}
            onClick={handleCompileMaster}
            title="编译输出高清成片"
          >
            {compilingMaster ? <Loader2 size={12} className="rs-spin" /> : <Clapperboard size={12} />}
            <span>{compilingMaster ? '编译成片中…' : '编译高清成片'}</span>
          </button>

          {onOpenCodeMotion && (
            <button
              type="button"
              className="rs-btn rs-btn-sm"
              onClick={onOpenCodeMotion}
              title="打开代码动效字卡工坊"
            >
              <Sparkles size={12} />
              <span>代码动效字卡</span>
            </button>
          )}
        </div>
      </header>

      {/* Transient Feedback Banner */}
      {banner && (
        <div className={`rs-banner ${banner.kind === 'error' ? 'is-error' : banner.kind === 'ok' ? 'is-ok' : ''}`}>
          <div className="rs-banner-left">
            {banner.kind === 'error' ? <AlertCircle size={14} /> : <CheckCircle2 size={14} />}
            <span>{banner.message}</span>
          </div>
          <button
            type="button"
            className="rs-banner-close"
            onClick={() => setBanner(null)}
            aria-label="关闭提示"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* ====================================================================
          2. MAIN 2-PANE BODY (Cinema Player + Review/Diff Inspector)
         ==================================================================== */}
      <div className="rs-body">
        {/* LEFT / CENTER: Cinema Viewport + Timeline Scrubber */}
        <section className="rs-center-col">
          <div className="rs-stage-wrap" ref={stageWrapRef}>
            {/* Top HUD Pills */}
            <div className="rs-stage-hud">
              <div className="rs-hud-group">
                <span className="rs-hud-pill">
                  <span className="rs-hud-mode-tag">
                    {source === 'draft' ? 'DRAFT $0' : source === 'master' ? 'MASTER' : '序列预演'}
                  </span>
                  <span className="mono">{aspectRatio || '16:9'}</span>
                  {activeShot && (
                    <>
                      <span>·</span>
                      <span className="mono" style={{ fontWeight: 700 }}>{activeShot.code}</span>
                      <span className="rs-hud-shot-title">{activeShot.title}</span>
                    </>
                  )}
                </span>

                {activeShot && (
                  <button
                    type="button"
                    className={`rs-hud-btn ${isActiveShotLocked ? 'is-locked' : ''}`}
                    disabled={togglingLockShotId === activeShot.id}
                    onClick={() => handleToggleLock(activeShot)}
                    title={isActiveShotLocked ? '点击解锁，允许 Agent 修改该镜头' : '锁定当前镜头，防止 Agent 覆盖'}
                  >
                    {togglingLockShotId === activeShot.id ? (
                      <Loader2 size={12} className="rs-spin" />
                    ) : isActiveShotLocked ? (
                      <Lock size={12} />
                    ) : (
                      <Unlock size={12} />
                    )}
                    <span>{isActiveShotLocked ? '已锁定' : '锁定此镜'}</span>
                  </button>
                )}
              </div>

              <div className="rs-hud-group">
                {annotations.length > 0 && (
                  <button
                    type="button"
                    className={`rs-hud-btn ${showAllPinsOnFrame ? 'is-active' : ''}`}
                    onClick={() => setShowAllPinsOnFrame((v) => !v)}
                    title="切换仅显示当前镜头/时间窗批注，或显示全部点位"
                  >
                    <Eye size={12} />
                    <span>{showAllPinsOnFrame ? `全部点位 (${annotations.length})` : `当前点位 (${visibleFramePins.length})`}</span>
                  </button>
                )}

                <button
                  type="button"
                  className={`rs-hud-btn ${annotateMode ? 'is-active' : ''}`}
                  onClick={() => setAnnotateMode((v) => !v)}
                  title="开启后，点击或拖拽画面直接画圈添加审片批注"
                >
                  <Crosshair size={12} />
                  <span>{annotateMode ? '画面圈选批注中' : '纯看片模式'}</span>
                </button>
              </div>
            </div>

            {/* Aspect-Ratio Cinema Frame */}
            <div
              ref={frameBoxRef}
              className={`rs-frame-box ${annotateMode ? 'is-annotating' : 'is-watching'}`}
              style={{
                width: frameBoxDimensions.width,
                height: frameBoxDimensions.height,
              }}
              onPointerDown={handleFramePointerDown}
              onPointerMove={handleFramePointerMove}
              onPointerUp={handleFramePointerUp}
            >
              {/* Mode A: Real <video> (Draft Animatic or Master) */}
              {isRealVideoActive && activeVideoUrl ? (
                <video
                  ref={mainVideoRef}
                  key={activeVideoUrl}
                  src={activeVideoUrl}
                  className="rs-media-el"
                  playsInline
                  preload="metadata"
                  onLoadedMetadata={(e) => {
                    const dur = e.currentTarget.duration;
                    if (Number.isFinite(dur) && dur > 0) {
                      setVideoDurationSec(dur);
                    }
                  }}
                  onTimeUpdate={(e) => {
                    if (!isScrubbingRef.current) {
                      setCurrentTimeSec(e.currentTarget.currentTime);
                    }
                  }}
                  onEnded={() => setIsPlaying(false)}
                />
              ) : source === 'draft' || source === 'master' ? (
                /* Mode A Empty Slate (Uncompiled Draft / Master) */
                <div className="rs-empty-video-slate" data-pin-interactive="true">
                  <div className="rs-empty-icon">
                    {source === 'draft' ? <Zap size={22} /> : <Film size={22} />}
                  </div>
                  <h3>
                    {source === 'draft' ? '尚未编译 2 秒零成本草稿预演' : '尚未编译高清成片 (Master)'}
                  </h3>
                  <p>
                    {source === 'draft'
                      ? '「先草稿、后编译」：0 成本极速把分镜与配音合成预演成片，先审节奏与构图再花钱精修。'
                      : '待草稿批注验收通过后，一键编译输出最终高清成片。'}
                  </p>
                  <div className="rs-empty-actions">
                    {source === 'draft' ? (
                      <button
                        type="button"
                        className="rs-btn rs-btn-primary"
                        disabled={compilingDraft}
                        onClick={handleCompileDraft}
                      >
                        {compilingDraft ? <Loader2 size={13} className="rs-spin" /> : <Zap size={13} />}
                        <span>立即编译 2秒草稿 ($0)</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="rs-btn rs-btn-primary"
                        disabled={compilingMaster}
                        onClick={handleCompileMaster}
                      >
                        {compilingMaster ? <Loader2 size={13} className="rs-spin" /> : <Clapperboard size={13} />}
                        <span>编译高清成片</span>
                      </button>
                    )}
                    <button
                      type="button"
                      className="rs-btn"
                      onClick={() => handleSelectSource('sequence')}
                    >
                      <span>先用分镜序列预览</span>
                    </button>
                  </div>
                </div>
              ) : activeShot ? (
                /* Mode B: Interactive Timed Shot-Sequence Preview */
                <>
                  {activeShot.previewUrl ? (
                    activeShotHasVideo ? (
                      <video
                        ref={seqVideoRef}
                        key={activeShot.previewUrl}
                        src={activeShot.previewUrl}
                        className="rs-media-el"
                        playsInline
                        preload="metadata"
                      />
                    ) : (
                      <img
                        src={activeShot.previewUrl}
                        alt={activeShot.title || activeShot.code}
                        className="rs-media-el"
                        draggable={false}
                      />
                    )
                  ) : (
                    <div className="rs-shot-slate">
                      <div className="rs-slate-top">
                        <span className="rs-slate-code mono">{activeShot.code}</span>
                        <span className="rs-slate-meta">
                          {[activeShot.framing, activeShot.cameraMove, `${activeShot.durationSec}s`]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      </div>
                      <div className="rs-slate-center">
                        <h3 className="rs-slate-title">{activeShot.title || '未命名镜头'}</h3>
                        <p className="rs-slate-prompt">
                          {activeShot.visualPrompt || activeShot.videoPrompt || '暂无画面描述，可在画面上直接画圈写下导演批注。'}
                        </p>
                      </div>
                      <div className="rs-slate-meta">
                        {activeShot.scene ? `场景：${activeShot.scene}` : '点击画面任意区域即可圈选批注'}
                      </div>
                    </div>
                  )}

                  {activeShot.dialogue && (
                    <div className="rs-subtitle-bar">
                      {activeShot.speaker && (
                        <span className="rs-subtitle-speaker">{activeShot.speaker}:</span>
                      )}
                      <span>{activeShot.dialogue}</span>
                    </div>
                  )}
                </>
              ) : (
                <div className="rs-empty-video-slate" data-pin-interactive="true">
                  <div className="rs-empty-icon">
                    <Film size={22} />
                  </div>
                  <h3>当前剧集暂无可审片的分镜</h3>
                  <p>先在导演画布或分镜台生成镜头，即可在此进行逐帧画圈审片与 Agent 一键改稿。</p>
                  <div className="rs-empty-actions">
                    <button type="button" className="rs-btn rs-btn-primary" onClick={onOpenCanvas}>
                      <Layers size={13} />
                      <span>前往导演画布</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Luminous Circle Pins Overlay */}
              <div className="rs-pin-layer">
                {visibleFramePins.map(({ ann, number }) => {
                  const isSelected = ann.id === selectedAnnotationId;
                  const isNearCurrent =
                    Math.abs(ann.timeSec - currentTimeSec) <= 1.5 ||
                    (activeShot && (ann.shotId === activeShot.id || (ann.shotCode && ann.shotCode === activeShot.code)));
                  const diameterPx =
                    (clamp(ann.radiusPct || 9, 4, 25) * 2 * Math.min(frameBoxDimensions.width, frameBoxDimensions.height)) /
                    100;

                  return (
                    <div
                      key={ann.id}
                      data-pin-interactive="true"
                      className={`rs-pin-ring status-${ann.status} ${isSelected ? 'is-selected' : ''} ${
                        !isNearCurrent && !isSelected ? 'is-dimmed' : ''
                      }`}
                      style={{
                        left: `${clamp(ann.xPct, 2, 98)}%`,
                        top: `${clamp(ann.yPct, 2, 98)}%`,
                        width: `${diameterPx}px`,
                        height: `${diameterPx}px`,
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleSelectAnnotation(ann);
                        setActiveTab('queue');
                      }}
                    >
                      <span className="rs-pin-badge mono">#{number}</span>
                      <div className="rs-pin-tooltip">
                        <div style={{ fontWeight: 700, marginBottom: 2 }}>
                          #{number} · {formatTimecode(ann.timeSec)}
                          {ann.shotCode ? ` · ${ann.shotCode}` : ''}
                        </div>
                        <div>{ann.note}</div>
                      </div>
                    </div>
                  );
                })}

                {/* Active Draft Ring (being drawn or awaiting note submission) */}
                {draftPin && (
                  <div
                    className="rs-pin-ring is-draft"
                    style={{
                      left: `${draftPin.xPct}%`,
                      top: `${draftPin.yPct}%`,
                      width: `${
                        (clamp(draftPin.radiusPct, 4, 25) * 2 * Math.min(frameBoxDimensions.width, frameBoxDimensions.height)) /
                        100
                      }px`,
                      height: `${
                        (clamp(draftPin.radiusPct, 4, 25) * 2 * Math.min(frameBoxDimensions.width, frameBoxDimensions.height)) /
                        100
                      }px`,
                    }}
                  >
                    <span className="rs-pin-crosshair" />
                    <span className="rs-pin-badge mono">
                      {draftPin.isDragging ? `${Math.round(draftPin.radiusPct)}%` : 'NEW'}
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* Inline Floating Note Popover (positioned in outer stage so 9:16 never clips!) */}
            {draftPin && !draftPin.isDragging && popoverStyle && (
              <div
                className="rs-note-popover"
                style={popoverStyle}
                onPointerDown={(e) => e.stopPropagation()}
              >
                <div className="rs-popover-head">
                  <div className="rs-popover-meta">
                    <span className="rs-popover-tc mono">{formatTimecode(draftPin.timeSec)}</span>
                    {draftPin.shotCode && <span className="rs-popover-shot mono">{draftPin.shotCode}</span>}
                    <span>画面批注</span>
                  </div>
                  <button
                    type="button"
                    className="rs-btn rs-btn-ghost rs-btn-icon rs-btn-sm"
                    onClick={() => {
                      setDraftPin(null);
                      setDraftNote('');
                    }}
                    aria-label="取消批注"
                  >
                    <X size={13} />
                  </button>
                </div>

                <div className="rs-quick-chips">
                  {QUICK_NOTE_CHIPS.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      className="rs-chip"
                      onClick={() => {
                        setDraftNote((prev) => (prev.trim() ? `${prev.trim()}；${chip}` : chip));
                        noteInputRef.current?.focus();
                      }}
                    >
                      {chip}
                    </button>
                  ))}
                </div>

                <textarea
                  ref={noteInputRef}
                  className="rs-note-input"
                  placeholder="写下你的修改意见…（Enter 提交，Shift+Enter 换行）"
                  value={draftNote}
                  onChange={(e) => setDraftNote(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void handleSubmitDraftPin();
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      setDraftPin(null);
                      setDraftNote('');
                    }
                  }}
                />

                <div className="rs-popover-radius">
                  <span>圈选半径</span>
                  <input
                    type="range"
                    min={4}
                    max={25}
                    step={0.5}
                    value={draftPin.radiusPct}
                    onChange={(e) =>
                      setDraftPin((prev) => (prev ? { ...prev, radiusPct: Number(e.target.value) } : null))
                    }
                  />
                  <span className="mono">{Math.round(draftPin.radiusPct)}%</span>
                </div>

                <div className="rs-popover-foot">
                  <span className="rs-popover-hint">
                    坐标 {Math.round(draftPin.xPct)}%, {Math.round(draftPin.yPct)}%
                  </span>
                  <button
                    type="button"
                    className="rs-btn rs-btn-primary rs-btn-sm"
                    disabled={submittingNote || !draftNote.trim()}
                    onClick={() => void handleSubmitDraftPin()}
                  >
                    {submittingNote ? <Loader2 size={12} className="rs-spin" /> : <Check size={12} />}
                    <span>添加批注</span>
                  </button>
                </div>
              </div>
            )}

            {/* Bottom Keyboard & Gesture Hint */}
            <div className="rs-stage-hint">
              <span>{annotateMode ? '点击或拖拽画面画圈打点' : '点击画面播放/暂停'}</span>
              <span>·</span>
              <span>
                <span className="rs-kbd">Space</span> 播放
              </span>
              <span>
                <span className="rs-kbd">←</span>
                <span className="rs-kbd">→</span> 逐帧微调
              </span>
            </div>
          </div>

          {/* ================================================================
              TRANSPORT BAR + PROPORTIONAL TIMELINE SCRUBBER STRIP
             ================================================================ */}
          <div className="rs-transport-panel">
            <div className="rs-transport-row">
              <div className="rs-transport-left">
                <button
                  type="button"
                  className="rs-play-btn"
                  onClick={togglePlay}
                  title={isPlaying ? '暂停 (Space)' : '播放 (Space)'}
                  aria-label={isPlaying ? '暂停' : '播放'}
                >
                  {isPlaying ? <Pause size={15} /> : <Play size={15} style={{ marginLeft: 2 }} />}
                </button>

                <button
                  type="button"
                  className="rs-btn rs-btn-icon rs-btn-sm"
                  onClick={() => stepTime(-0.1)}
                  title="后退一帧 (←)"
                  aria-label="后退一帧"
                >
                  <ChevronLeft size={14} />
                </button>
                <button
                  type="button"
                  className="rs-btn rs-btn-icon rs-btn-sm"
                  onClick={() => stepTime(0.1)}
                  title="前进一帧 (→)"
                  aria-label="前进一帧"
                >
                  <ChevronRight size={14} />
                </button>

                <div className="rs-timecode mono">
                  <span>{formatTimecode(currentTimeSec)}</span>
                  <span className="rs-timecode-total">/ {formatTimecode(totalDurationSec)}</span>
                </div>
              </div>

              <div className="rs-transport-right">
                <button
                  type="button"
                  className="rs-btn rs-btn-sm"
                  onClick={handleDropCenterPin}
                  disabled={(source === 'draft' && !effectiveDraftUrl) || (source === 'master' && !effectiveMasterUrl)}
                  title="在当前时间码画圈打点"
                >
                  <MessageSquarePlus size={13} />
                  <span>在当前帧打点</span>
                </button>

                <AppleSelect
                  value={String(playbackRate)}
                  options={SPEED_OPTIONS}
                  onChange={(val) => setPlaybackRate(Number(val) || 1)}
                  className="rs-speed-select"
                  aria-label="播放倍速"
                />

                <button
                  type="button"
                  className="rs-btn rs-btn-icon rs-btn-sm"
                  onClick={() => setIsMuted((m) => !m)}
                  title={isMuted ? '取消静音' : '静音'}
                  aria-label={isMuted ? '取消静音' : '静音'}
                >
                  {isMuted ? <VolumeX size={14} /> : <Volume2 size={14} />}
                </button>
              </div>
            </div>

            {/* Proportional Shot Scrubber + Colored Annotation Pin Dots */}
            <div
              ref={scrubberRef}
              className="rs-scrubber-wrap"
              onPointerDown={handleScrubberPointerDown}
              onPointerMove={handleScrubberPointerMove}
              onPointerUp={handleScrubberPointerUp}
            >
              {/* Colored Annotation Pins Row above Track */}
              <div className="rs-scrubber-pins">
                {indexedAnnotations.map(({ ann, number }) => {
                  const pct =
                    totalDurationSec > 0 ? clamp((ann.timeSec / totalDurationSec) * 100, 1, 99) : 0;
                  return (
                    <button
                      key={ann.id}
                      type="button"
                      className={`rs-scrubber-dot status-${ann.status} ${
                        selectedAnnotationId === ann.id ? 'is-selected' : ''
                      }`}
                      style={{ left: `${pct}%` }}
                      title={`#${number} · ${formatTimecode(ann.timeSec)} · ${ann.note}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleSelectAnnotation(ann);
                        setActiveTab('queue');
                      }}
                    />
                  );
                })}
              </div>

              {/* Shot Blocks Track */}
              <div className="rs-scrubber-track">
                {shotSpans.length > 0 ? (
                  shotSpans.map((span) => {
                    const widthPct =
                      sequenceDurationSec > 0 ? (span.durationSec / sequenceDurationSec) * 100 : 100 / shotSpans.length;
                    const isActive = activeShot?.id === span.shot.id;
                    const isLocked = span.shot.ownership === 'locked';
                    return (
                      <div
                        key={span.shot.id}
                        className={`rs-shot-block ${isActive ? 'is-active' : ''} ${isLocked ? 'is-locked' : ''}`}
                        style={{ width: `${widthPct}%` }}
                        title={`${span.shot.code} · ${span.shot.title} (${span.durationSec.toFixed(1)}s)${
                          isLocked ? ' · 🔒 已锁定' : ''
                        }`}
                      >
                        <div className="rs-shot-block-top">
                          <span className="rs-shot-block-code mono">{span.shot.code}</span>
                          {isLocked && <Lock size={9} className="rs-shot-block-lock" />}
                        </div>
                        <span className="rs-shot-block-dur mono">{span.durationSec.toFixed(1)}s</span>
                      </div>
                    );
                  })
                ) : (
                  <div className="rs-shot-block" style={{ width: '100%' }}>
                    <span className="rs-shot-block-dur">时间轴就绪（等待分镜或草稿轨道）</span>
                  </div>
                )}

                <div className="rs-scrubber-progress" style={{ width: `${playheadPct}%` }} />
              </div>

              {/* Playhead Needle */}
              <div className="rs-playhead" style={{ left: `${playheadPct}%` }} />
            </div>
          </div>
        </section>

        {/* ==================================================================
            3. RIGHT PANE: REVIEW QUEUE + AGENT DIGEST + BEFORE/AFTER DIFFS
           ================================================================== */}
        <aside className="rs-right-pane">
          {/* Segmented Tab Switcher */}
          <div className="rs-pane-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'queue'}
              className={`rs-tab-btn ${activeTab === 'queue' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('queue')}
            >
              <Crosshair size={13} />
              <span>批注队列</span>
              <span className={`rs-tab-count mono ${openAnnotations.length > 0 ? 'is-hot' : ''}`}>
                {openAnnotations.length > 0 ? openAnnotations.length : annotations.length}
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'diffs'}
              className={`rs-tab-btn ${activeTab === 'diffs' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('diffs')}
            >
              <GitCompare size={13} />
              <span>修改 Diff 验收</span>
              <span className={`rs-tab-count mono ${pendingDiffCount > 0 ? 'is-diff-hot' : ''}`}>
                {pendingDiffCount > 0 ? pendingDiffCount : diffs.length}
              </span>
            </button>
          </div>

          {activeTab === 'queue' ? (
            <>
              {/* Prominent One-Click Cowork Agent Digest CTA */}
              <div className="rs-digest-box">
                <button
                  type="button"
                  className="rs-digest-cta"
                  disabled={openAnnotations.length === 0 || digestingIds !== null}
                  onClick={() => void handleDigest()}
                >
                  {digestingIds === '__all__' ? (
                    <>
                      <Loader2 size={14} className="rs-spin" />
                      <span>AI 助手正在消化批注…</span>
                    </>
                  ) : (
                    <>
                      <Zap size={14} />
                      <span>让 AI 助手消化全部批注 ({openAnnotations.length})</span>
                    </>
                  )}
                </button>

                <div className="rs-digest-meta">
                  <span>共 {annotations.length} 条批注 · 待处理 {openAnnotations.length}</span>
                  {openLockedCount > 0 && (
                    <span className="rs-digest-warn">
                      <Lock size={11} />
                      {openLockedCount} 条锁定将跳过
                    </span>
                  )}
                </div>
              </div>

              {/* Queue Status Filters */}
              <div className="rs-filter-bar">
                {(
                  [
                    ['all', `全部 (${annotations.length})`],
                    ['open', `待消化 (${openAnnotations.length})`],
                    [
                      'digested',
                      `已消化 (${annotations.filter((a) => a.status === 'digested').length})`,
                    ],
                    [
                      'resolved',
                      `已完结 (${
                        annotations.filter((a) => a.status === 'accepted' || a.status === 'reverted').length
                      })`,
                    ],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={`rs-filter-pill ${queueFilter === key ? 'is-active' : ''}`}
                    onClick={() => setQueueFilter(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {/* Queue Cards */}
              <div className="rs-pane-scroll">
                {filteredQueue.length === 0 ? (
                  <div className="rs-pane-empty">
                    <div className="rs-pane-empty-icon">
                      <Crosshair size={20} />
                    </div>
                    <h4>{annotations.length === 0 ? '审片即创作，画圈即指令' : '当前筛选下无批注'}</h4>
                    <p>
                      {annotations.length === 0
                        ? '在左侧播放器任意画面位置点击或画圈，写下节奏、表情或构图意见，再一键交给 AI 助手精准修改镜头。'
                        : '切换上方状态筛选，查看其他批注记录。'}
                    </p>
                  </div>
                ) : (
                  filteredQueue.map(({ ann, number, shot }) => {
                    const isLocked = shot?.ownership === 'locked';
                    const isSelected = selectedAnnotationId === ann.id;
                    const linkedDiff = diffByAnnotationId.get(ann.id);

                    return (
                      <div
                        key={ann.id}
                        className={`rs-ann-card ${isSelected ? 'is-selected' : ''}`}
                        onClick={() => handleSelectAnnotation(ann)}
                      >
                        <div className="rs-ann-head">
                          <div className="rs-ann-left">
                            <span className={`rs-ann-num status-${ann.status} mono`}>#{number}</span>
                            <span className="rs-tc-badge mono">{formatTimecode(ann.timeSec)}</span>
                            {(ann.shotCode || shot?.code) && (
                              <span className="rs-shot-badge mono">{ann.shotCode || shot?.code}</span>
                            )}
                          </div>
                          <span className={`rs-status-badge status-${ann.status}`}>
                            {ANNOTATION_STATUS_LABEL[ann.status]}
                          </span>
                        </div>

                        {isLocked && shot && (
                          <div className="rs-lock-warning" onClick={(e) => e.stopPropagation()}>
                            <span className="rs-lock-warning-text">
                              <span>🔒 已锁定 · Agent 不会覆盖该镜头</span>
                            </span>
                            <button
                              type="button"
                              className="rs-btn rs-btn-sm"
                              disabled={togglingLockShotId === shot.id}
                              onClick={() => void handleToggleLock(shot)}
                            >
                              解锁
                            </button>
                          </div>
                        )}

                        <p className="rs-ann-note">{ann.note}</p>

                        <div className="rs-ann-foot">
                          <span className="rs-ann-coords mono">
                            ({Math.round(ann.xPct)}%, {Math.round(ann.yPct)}%) · r{Math.round(ann.radiusPct)}%
                          </span>

                          <div className="rs-ann-actions" onClick={(e) => e.stopPropagation()}>
                            {shot && !isLocked && (
                              <button
                                type="button"
                                className="rs-btn rs-btn-ghost rs-btn-icon rs-btn-sm"
                                title="锁定此镜头（防 Agent 覆盖）"
                                disabled={togglingLockShotId === shot.id}
                                onClick={() => void handleToggleLock(shot)}
                              >
                                <Lock size={12} />
                              </button>
                            )}

                            {ann.status === 'open' && (
                              <button
                                type="button"
                                className="rs-btn rs-btn-sm"
                                disabled={digestingIds !== null || isLocked}
                                title={isLocked ? '请先解锁该镜头' : '仅让 Agent 消化此条批注'}
                                onClick={() => void handleDigest([ann.id])}
                              >
                                {digestingIds === ann.id ? (
                                  <Loader2 size={11} className="rs-spin" />
                                ) : (
                                  <Zap size={11} />
                                )}
                                <span>消化</span>
                              </button>
                            )}

                            {linkedDiff && (
                              <button
                                type="button"
                                className="rs-btn rs-btn-sm"
                                onClick={() => {
                                  setActiveTab('diffs');
                                  setDiffFilter('all');
                                  setHighlightedDiffId(linkedDiff.id);
                                }}
                              >
                                <ArrowLeftRight size={11} />
                                <span>看 Diff</span>
                              </button>
                            )}

                            {onDeleteAnnotation && (
                              <button
                                type="button"
                                className="rs-btn rs-btn-ghost rs-btn-icon rs-btn-sm"
                                disabled={deletingAnnId === ann.id}
                                title="删除批注"
                                onClick={() => void handleDeleteAnnotation(ann.id)}
                              >
                                {deletingAnnId === ann.id ? (
                                  <Loader2 size={12} className="rs-spin" />
                                ) : (
                                  <Trash2 size={12} />
                                )}
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </>
          ) : (
            /* ================================================================
               TAB 2: BEFORE ↔ AFTER DIFF INSPECTOR
               ================================================================ */
            <>
              <div className="rs-filter-bar">
                {(
                  [
                    ['all', `全部 (${diffs.length})`],
                    ['pending_accept', `待验收 (${pendingDiffCount})`],
                    ['accepted', `已采纳 (${diffs.filter((d) => d.status === 'accepted').length})`],
                    ['reverted', `已回退 (${diffs.filter((d) => d.status === 'reverted').length})`],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={`rs-filter-pill ${diffFilter === key ? 'is-active' : ''}`}
                    onClick={() => setDiffFilter(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="rs-pane-scroll">
                {filteredDiffs.length === 0 ? (
                  <div className="rs-pane-empty">
                    <div className="rs-pane-empty-icon">
                      <GitCompare size={20} />
                    </div>
                    <h4>{diffs.length === 0 ? '暂无待验收的修改 Diff' : '当前筛选下无修改记录'}</h4>
                    <p>
                      {diffs.length === 0
                        ? '在「批注队列」点击「让 AI 助手消化全部批注」后，所有 Before ↔ After 对比与一键回退将出现在此处。'
                        : '切换上方状态筛选以查看其他修改记录。'}
                    </p>
                  </div>
                ) : (
                  filteredDiffs.map((diff) => {
                    const linkedAnn = annotationById.get(diff.annotationId);
                    const annNum = annotationIndexById.get(diff.annotationId);
                    const isPending = diff.status === 'pending_accept';
                    const hasPreviews = Boolean(diff.beforePreviewUrl || diff.afterPreviewUrl);
                    const hasPrompts = Boolean(diff.beforePrompt || diff.afterPrompt);
                    const isAccepting = resolvingDiffId === `${diff.id}:accept`;
                    const isReverting = resolvingDiffId === `${diff.id}:revert`;
                    const isBusy = resolvingDiffId !== null;

                    return (
                      <div
                        key={diff.id}
                        className={`rs-diff-card ${isPending ? 'is-pending' : ''} ${
                          highlightedDiffId === diff.id ? 'is-highlighted' : ''
                        }`}
                      >
                        <div className="rs-diff-head">
                          <div className="rs-ann-left">
                            {annNum !== undefined && (
                              <button
                                type="button"
                                className="rs-btn rs-btn-ghost rs-btn-sm mono"
                                style={{ padding: '0 6px', height: 22 }}
                                title="定位到原批注帧"
                                onClick={() => {
                                  if (linkedAnn) handleSelectAnnotation(linkedAnn);
                                }}
                              >
                                #{annNum}
                              </button>
                            )}
                            {diff.shotCode && <span className="rs-shot-badge mono">{diff.shotCode}</span>}
                            {linkedAnn && (
                              <span className="rs-tc-badge mono">{formatTimecode(linkedAnn.timeSec)}</span>
                            )}
                          </div>
                          <span className={`rs-status-badge status-${diff.status}`}>
                            {DIFF_STATUS_LABEL[diff.status]}
                          </span>
                        </div>

                        <p className="rs-diff-summary">{diff.summary}</p>

                        {diff.analysisMode && (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <span
                              title={
                                diff.analysisMode === 'rule_fallback'
                                  ? diff.fallbackReason || undefined
                                  : undefined
                              }
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 4,
                                fontSize: 10.5,
                                fontWeight: 600,
                                padding: '2px 8px',
                                borderRadius: 999,
                                border: '1px solid var(--border-hairline)',
                                background:
                                  diff.analysisMode === 'vision_llm'
                                    ? 'var(--status-import-bg, var(--accent-soft))'
                                    : diff.analysisMode === 'text_llm'
                                      ? 'var(--accent-soft)'
                                      : 'var(--bg-subtle)',
                                color:
                                  diff.analysisMode === 'vision_llm'
                                    ? 'var(--status-import, var(--accent))'
                                    : diff.analysisMode === 'text_llm'
                                      ? 'var(--accent)'
                                      : 'var(--ink-secondary)',
                              }}
                            >
                              {diff.analysisMode === 'vision_llm'
                                ? '👁 视觉模型看图修订'
                                : diff.analysisMode === 'text_llm'
                                  ? '✨ LLM 语义修订'
                                  : '⚙ 规则兜底修订'}
                            </span>
                          </div>
                        )}

                        {diff.annotatedFrameUrl && (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                            <span className="rs-diff-col-label">红圈标注采样帧</span>
                            <div
                              className="rs-diff-thumb"
                              style={{ maxHeight: 112, aspectRatio: '16 / 9' }}
                            >
                              <img
                                src={diff.annotatedFrameUrl}
                                alt="红圈标注采样帧"
                                style={{ objectFit: 'contain' }}
                              />
                            </div>
                          </div>
                        )}

                        {/* Visual Before ↔ After Preview Comparison */}
                        {hasPreviews && (
                          <div className="rs-diff-previews">
                            <div className="rs-diff-preview-col">
                              <span className="rs-diff-col-label">Before · 修改前</span>
                              <div className="rs-diff-thumb">
                                {diff.beforePreviewUrl ? (
                                  isVideoUrl(diff.beforePreviewUrl) ? (
                                    <video src={diff.beforePreviewUrl} muted playsInline preload="metadata" />
                                  ) : (
                                    <img src={diff.beforePreviewUrl} alt="Before" />
                                  )
                                ) : (
                                  <span className="rs-diff-thumb-empty">无原图</span>
                                )}
                              </div>
                            </div>

                            <div className="rs-diff-preview-col">
                              <span className="rs-diff-col-label is-after">After · 修改后</span>
                              <div className="rs-diff-thumb">
                                {diff.afterPreviewUrl ? (
                                  isVideoUrl(diff.afterPreviewUrl) ? (
                                    <video src={diff.afterPreviewUrl} muted playsInline preload="metadata" />
                                  ) : (
                                    <img src={diff.afterPreviewUrl} alt="After" />
                                  )
                                ) : (
                                  <span className="rs-diff-thumb-empty">待出图</span>
                                )}
                              </div>
                            </div>
                          </div>
                        )}

                        {diff.visualObservation && (
                          <div
                            style={{
                              padding: '6px 9px',
                              borderRadius: 8,
                              background: 'var(--bg-subtle)',
                              border: '1px solid var(--border-hairline)',
                              fontSize: 11.5,
                              lineHeight: 1.45,
                              color: 'var(--ink-secondary)',
                              display: '-webkit-box',
                              WebkitLineClamp: 2,
                              WebkitBoxOrient: 'vertical',
                              overflow: 'hidden',
                            }}
                            title={diff.visualObservation}
                          >
                            <strong style={{ color: 'var(--ink-primary)', fontWeight: 600 }}>
                              画面观察：
                            </strong>
                            {diff.visualObservation}
                          </div>
                        )}

                        {/* Prompt Before ↔ After Diff Blocks */}
                        {hasPrompts && (
                          <div className="rs-diff-prompts">
                            {diff.beforePrompt && (
                              <div className="rs-prompt-box is-before">
                                <span className="rs-prompt-tag">− Before Prompt</span>
                                {diff.beforePrompt}
                              </div>
                            )}
                            {diff.afterPrompt && (
                              <div className="rs-prompt-box is-after">
                                <span className="rs-prompt-tag">+ After Prompt</span>
                                {diff.afterPrompt}
                              </div>
                            )}
                          </div>
                        )}

                        {/* 1-Click Accept / Revert Actions */}
                        {isPending && (
                          <div className="rs-diff-actions">
                            <button
                              type="button"
                              className="rs-btn rs-btn-accept"
                              disabled={isBusy}
                              onClick={() => void handleResolveDiff(diff.id, 'accept')}
                            >
                              {isAccepting && <Loader2 size={13} className="rs-spin" />}
                              <span>✓ 采纳新版本</span>
                            </button>
                            <button
                              type="button"
                              className="rs-btn rs-btn-revert"
                              disabled={isBusy}
                              onClick={() => void handleResolveDiff(diff.id, 'revert')}
                            >
                              {isReverting && <Loader2 size={13} className="rs-spin" />}
                              <span>↺ 一键回退</span>
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </>
          )}
        </aside>
      </div>
    </div>
  );
};

export default ReviewStudio;
