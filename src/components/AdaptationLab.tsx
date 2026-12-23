import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Clapperboard,
  Clock,
  FileText,
  Film,
  FolderOpen,
  GitBranch,
  HardDrive,
  Layers,
  Loader2,
  Scissors,
  Sparkles,
  Upload,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import type { AdaptationAnalysis, AssetCard } from '../types';
import type { MediaPoolItem } from './MediaPoolPanel';
import { AppleSelect } from './AppleSelect';

export interface ExtractedReferenceShot {
  index?: number;
  startSec: number;
  endSec: number;
  durationSec: number;
  keyframeUrl?: string;
  framingHint?: string;
  pacingRole?: string;
  suggestedPrompt?: string;
}

export type AdaptationRecord = AdaptationAnalysis & {
  analysisMode?: 'ffmpeg_deconstruct' | 'text_outline' | string;
  mode?: 'ffmpeg_deconstruct' | 'text_outline' | string;
  sourcePath?: string;
  durationSec?: number;
  width?: number;
  height?: number;
  fps?: number;
  shots?: ExtractedReferenceShot[];
  skeleton?: {
    sourcePath?: string;
    durationSec?: number;
    width?: number;
    height?: number;
    fps?: number;
    shots?: ExtractedReferenceShot[];
  };
};

interface Props {
  adaptations: AdaptationRecord[];
  onAnalyze: (sourceInput: string, sourceType: string) => Promise<void>;
  onBuildCanvas: (analysisId: string, directionId: string) => Promise<void>;
  mediaPoolItems?: MediaPoolItem[];
  assets?: AssetCard[];
  onDeconstructLocalVideo?: (payload: {
    mediaPoolItemId?: string;
    localFilePath?: string;
    file?: File;
    maxShots?: number;
  }) => Promise<void>;
}

type InputTab = 'video' | 'text';
type VideoSourceMode = 'pool' | 'upload' | 'path';

const RHYTHM_PALETTE = [
  '#0071e3',
  '#5b5bd6',
  '#0ea5e9',
  '#10b981',
  '#f59e0b',
  '#ec4899',
  '#8b5cf6',
  '#14b8a6',
];

function formatTimecode(sec?: number | null): string {
  const safe = Math.max(0, Number(sec) || 0);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  const whole = Math.floor(rem);
  const tenth = Math.floor((rem - whole) * 10);
  return `${String(mins).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${tenth}`;
}

function formatDurationShort(sec?: number | null): string {
  if (sec == null || !Number.isFinite(sec) || sec <= 0) return '0.0s';
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const m = Math.floor(sec / 60);
  const s = (sec % 60).toFixed(1).padStart(4, '0');
  return `${m}:${s}`;
}

function formatFileSize(bytes?: number | null): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function getExtractedShots(item: AdaptationRecord | null): ExtractedReferenceShot[] {
  if (!item) return [];
  if (Array.isArray(item.shots) && item.shots.length > 0) return item.shots;
  if (Array.isArray(item.skeleton?.shots) && item.skeleton.shots.length > 0) {
    return item.skeleton.shots;
  }
  return [];
}

function isRealFfmpegAnalysis(item: AdaptationRecord | null): boolean {
  if (!item) return false;
  return (
    getExtractedShots(item).length > 0 ||
    item.analysisMode === 'ffmpeg_deconstruct' ||
    item.mode === 'ffmpeg_deconstruct' ||
    item.sourceType === 'local_video' ||
    item.sourceType === 'ffmpeg_video'
  );
}

export const AdaptationLabView: React.FC<Props> = ({
  adaptations,
  onAnalyze,
  onBuildCanvas,
  mediaPoolItems = [],
  assets = [],
  onDeconstructLocalVideo,
}) => {
  const [inputTab, setInputTab] = useState<InputTab>('video');
  const [videoSourceMode, setVideoSourceMode] = useState<VideoSourceMode>('pool');
  const [selectedPoolId, setSelectedPoolId] = useState<string>('');
  const [localFilePath, setLocalFilePath] = useState<string>('');
  const [pickedFile, setPickedFile] = useState<File | null>(null);
  const [maxShots, setMaxShots] = useState<string>('8');
  const [dragActive, setDragActive] = useState(false);

  const [textInput, setTextInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [buildingDirId, setBuildingDirId] = useState<string | null>(null);
  const [selectedAnalysisId, setSelectedAnalysisId] = useState<string | null>(null);
  const [highlightedShotIdx, setHighlightedShotIdx] = useState<number | null>(null);
  const [brokenThumbs, setBrokenThumbs] = useState<Record<string, true>>({});
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const videoPoolItems = useMemo(
    () => mediaPoolItems.filter((it) => it.kind === 'video'),
    [mediaPoolItems]
  );

  const effectivePoolId = useMemo(() => {
    if (selectedPoolId && videoPoolItems.some((v) => v.id === selectedPoolId)) {
      return selectedPoolId;
    }
    const firstOnline = videoPoolItems.find((v) => v.online);
    return firstOnline?.id || videoPoolItems[0]?.id || '';
  }, [selectedPoolId, videoPoolItems]);

  const selectedPoolVideo = useMemo(
    () => videoPoolItems.find((v) => v.id === effectivePoolId) || null,
    [videoPoolItems, effectivePoolId]
  );

  const poolSelectOptions = useMemo(
    () =>
      videoPoolItems.map((v) => {
        const metaParts: string[] = [];
        if (v.width && v.height) metaParts.push(`${v.width}×${v.height}`);
        if (v.durationSec) metaParts.push(formatDurationShort(v.durationSec));
        if (v.sizeBytes) metaParts.push(formatFileSize(v.sizeBytes));
        if (!v.online) metaParts.push('离线');
        return {
          value: v.id,
          label: v.name,
          description: metaParts.join(' · ') || v.relPath,
          disabled: !v.online,
        };
      }),
    [videoPoolItems]
  );

  const maxShotsOptions = useMemo(
    () => [
      { value: '4', label: '4 镜（快剪概览）' },
      { value: '6', label: '6 镜（短视频标准）' },
      { value: '8', label: '8 镜（推荐精细骨架）' },
      { value: '12', label: '12 镜（长片深度逐镜）' },
    ],
    []
  );

  const activeAnalysis: AdaptationRecord | null =
    adaptations.find((a) => a.id === selectedAnalysisId) || adaptations[0] || null;

  const activeShots = useMemo(() => getExtractedShots(activeAnalysis), [activeAnalysis]);
  const activeIsFfmpeg = isRealFfmpegAnalysis(activeAnalysis);

  const totalSkeletonDuration = useMemo(() => {
    if (!activeAnalysis) return 0;
    const explicit = Number(
      activeAnalysis.durationSec ?? activeAnalysis.skeleton?.durationSec ?? 0
    );
    if (explicit > 0) return explicit;
    return activeShots.reduce((sum, s) => sum + (Number(s.durationSec) || 0), 0);
  }, [activeAnalysis, activeShots]);

  const videoWidth = activeAnalysis?.width ?? activeAnalysis?.skeleton?.width;
  const videoHeight = activeAnalysis?.height ?? activeAnalysis?.skeleton?.height;
  const videoFps = activeAnalysis?.fps ?? activeAnalysis?.skeleton?.fps;
  const videoSourcePath = activeAnalysis?.sourcePath ?? activeAnalysis?.skeleton?.sourcePath;

  const canRunDeconstruct = useMemo(() => {
    if (busy || !onDeconstructLocalVideo) return false;
    if (videoSourceMode === 'pool') return Boolean(effectivePoolId && selectedPoolVideo?.online);
    if (videoSourceMode === 'upload') return Boolean(pickedFile);
    if (videoSourceMode === 'path') return Boolean(localFilePath.trim());
    return false;
  }, [busy, onDeconstructLocalVideo, videoSourceMode, effectivePoolId, selectedPoolVideo, pickedFile, localFilePath]);

  const handleDeconstruct = async () => {
    if (!onDeconstructLocalVideo || !canRunDeconstruct) return;
    setBusy(true);
    setErrorMsg(null);
    setHighlightedShotIdx(null);
    try {
      const limit = Number(maxShots) || 8;
      if (videoSourceMode === 'pool') {
        await onDeconstructLocalVideo({
          mediaPoolItemId: effectivePoolId,
          maxShots: limit,
        });
      } else if (videoSourceMode === 'upload' && pickedFile) {
        await onDeconstructLocalVideo({
          file: pickedFile,
          maxShots: limit,
        });
      } else if (videoSourceMode === 'path') {
        await onDeconstructLocalVideo({
          localFilePath: localFilePath.trim(),
          maxShots: limit,
        });
      }
      setSelectedAnalysisId(null);
    } catch (err) {
      setErrorMsg((err as Error).message || '真机 FFmpeg 扒片失败，请检查视频文件与 FFmpeg 环境');
    } finally {
      setBusy(false);
    }
  };

  const handleAnalyzeText = async () => {
    if (!textInput.trim() || busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await onAnalyze(textInput.trim(), 'text');
      setSelectedAnalysisId(null);
    } catch (err) {
      setErrorMsg((err as Error).message || '文本骨架拆解失败，请重试');
    } finally {
      setBusy(false);
    }
  };

  const handleBuild = async (analysisId: string, directionId: string) => {
    if (buildingDirId) return;
    setBuildingDirId(directionId);
    setErrorMsg(null);
    try {
      await onBuildCanvas(analysisId, directionId);
    } catch (err) {
      setErrorMsg((err as Error).message || '编译画布失败，请重试');
    } finally {
      setBuildingDirId(null);
    }
  };

  const acceptPickedFile = (file: File | null | undefined) => {
    if (!file) return;
    setPickedFile(file);
    setVideoSourceMode('upload');
    setErrorMsg(null);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) {
      acceptPickedFile(file);
    }
  };

  const primaryDirectionId = activeAnalysis?.directions?.[0]?.id || 'dir_asset_swap_clone';

  return (
    <>
      <div className="stage-header">
        <div>
          <h1 className="stage-title">真·本地扒片与视听骨架复刻 · Video Deconstructor</h1>
          <p className="stage-subtitle">
            真机 FFmpeg 逐镜抽取真实关键帧与切点时间码 → 可视化视听节奏骨架 → 绑定当前项目资产一键换核编译进画布与分镜台
          </p>
        </div>
        <div className="segmented" role="tablist" aria-label="拆解模式">
          <button
            type="button"
            role="tab"
            aria-selected={inputTab === 'video'}
            className={`seg-btn ${inputTab === 'video' ? 'active' : ''}`}
            onClick={() => setInputTab('video')}
          >
            <Film size={12} style={{ marginRight: 4, verticalAlign: -1 }} />
            真机视频扒片 (FFmpeg)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={inputTab === 'text'}
            className={`seg-btn ${inputTab === 'text' ? 'active' : ''}`}
            onClick={() => setInputTab('text')}
          >
            <FileText size={12} style={{ marginRight: 4, verticalAlign: -1 }} />
            文本梗概拆解
          </button>
        </div>
      </div>

      <div className="stage-scroll" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {/* Input Bar */}
        {inputTab === 'video' ? (
          <div className="surface-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 10,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <div
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: 9,
                    background: 'var(--accent-soft)',
                    color: 'var(--accent)',
                    display: 'grid',
                    placeItems: 'center',
                  }}
                >
                  <Scissors size={14} />
                </div>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 14.5 }}>本地参考视频输入源</div>
                  <div style={{ fontSize: 11.5, color: 'var(--ink-tertiary)' }}>
                    零云端上传 · 直接调用本机 FFmpeg / ffprobe 真实抽帧拆切点
                  </div>
                </div>
              </div>

              <div className="segmented" aria-label="视频来源切换">
                <button
                  type="button"
                  className={`seg-btn ${videoSourceMode === 'pool' ? 'active' : ''}`}
                  onClick={() => setVideoSourceMode('pool')}
                >
                  <FolderOpen size={12} style={{ marginRight: 4, verticalAlign: -1 }} />
                  本地媒体池 ({videoPoolItems.length})
                </button>
                <button
                  type="button"
                  className={`seg-btn ${videoSourceMode === 'upload' ? 'active' : ''}`}
                  onClick={() => setVideoSourceMode('upload')}
                >
                  <Upload size={12} style={{ marginRight: 4, verticalAlign: -1 }} />
                  拖放 / 选择文件
                </button>
                <button
                  type="button"
                  className={`seg-btn ${videoSourceMode === 'path' ? 'active' : ''}`}
                  onClick={() => setVideoSourceMode('path')}
                >
                  <HardDrive size={12} style={{ marginRight: 4, verticalAlign: -1 }} />
                  本机磁盘路径
                </button>
              </div>
            </div>

            {/* Source Input Body */}
            {videoSourceMode === 'pool' && (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'minmax(0, 1fr) 210px',
                  gap: 10,
                  alignItems: 'center',
                }}
              >
                <AppleSelect
                  value={effectivePoolId}
                  options={poolSelectOptions}
                  placeholder={
                    videoPoolItems.length === 0
                      ? '媒体池暂无视频（请先在媒体池挂载/上传，或切换至「拖放文件 / 磁盘路径」）'
                      : '选择本地媒体池中的参考视频…'
                  }
                  disabled={busy || videoPoolItems.length === 0}
                  onChange={(val) => setSelectedPoolId(val)}
                  style={{ width: '100%' }}
                />
                <AppleSelect
                  value={maxShots}
                  options={maxShotsOptions}
                  disabled={busy}
                  onChange={(val) => setMaxShots(val)}
                  style={{ width: '100%' }}
                />
              </div>
            )}

            {videoSourceMode === 'upload' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div
                  onDragEnter={(e) => {
                    e.preventDefault();
                    setDragActive(true);
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'copy';
                    setDragActive(true);
                  }}
                  onDragLeave={(e) => {
                    e.preventDefault();
                    setDragActive(false);
                  }}
                  onDrop={handleDrop}
                  onClick={() => fileInputRef.current?.click()}
                  style={{
                    borderRadius: 14,
                    border: `1.5px dashed ${dragActive ? 'var(--accent)' : 'var(--border-strong)'}`,
                    background: dragActive ? 'var(--accent-soft)' : 'var(--bg-canvas)',
                    padding: '18px 16px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    cursor: 'pointer',
                    transition: 'border-color 140ms ease, background 140ms ease',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                    <div
                      style={{
                        width: 38,
                        height: 38,
                        borderRadius: 11,
                        background: 'var(--bg-surface)',
                        border: '1px solid var(--border-hairline)',
                        display: 'grid',
                        placeItems: 'center',
                        color: 'var(--accent)',
                        flexShrink: 0,
                      }}
                    >
                      <Upload size={17} />
                    </div>
                    <div style={{ minWidth: 0 }}>
                      {pickedFile ? (
                        <>
                          <div
                            style={{
                              fontWeight: 600,
                              fontSize: 13.5,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {pickedFile.name}
                          </div>
                          <div className="mono" style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>
                            {formatFileSize(pickedFile.size)} · 已就绪，将二进制流式传入本机 FFmpeg 扒片
                          </div>
                        </>
                      ) : (
                        <>
                          <div style={{ fontWeight: 600, fontSize: 13.5 }}>
                            拖放本地视频到这里，或点击选择{' '}
                            <code className="inline-code">.mp4</code> /{' '}
                            <code className="inline-code">.mov</code> /{' '}
                            <code className="inline-code">.mkv</code> /{' '}
                            <code className="inline-code">.webm</code>
                          </div>
                          <div style={{ fontSize: 11.5, color: 'var(--ink-tertiary)' }}>
                            支持直接流式上传到本机工作区并立即运行 FFmpeg 关键帧提取
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                    {pickedFile && (
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        onClick={(e) => {
                          e.stopPropagation();
                          setPickedFile(null);
                          if (fileInputRef.current) fileInputRef.current.value = '';
                        }}
                      >
                        <X size={13} />
                        清除
                      </button>
                    )}
                    <span className="btn btn-sm">选择视频</span>
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".mp4,.mov,.mkv,.webm,video/*"
                    style={{ display: 'none' }}
                    onChange={(e) => acceptPickedFile(e.target.files?.[0])}
                  />
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <div style={{ width: 210 }}>
                    <AppleSelect
                      value={maxShots}
                      options={maxShotsOptions}
                      disabled={busy}
                      onChange={(val) => setMaxShots(val)}
                      style={{ width: '100%' }}
                    />
                  </div>
                </div>
              </div>
            )}

            {videoSourceMode === 'path' && (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'minmax(0, 1fr) 210px',
                  gap: 10,
                  alignItems: 'center',
                }}
              >
                <input
                  type="text"
                  className="apple-input mono"
                  placeholder="粘贴本机绝对路径，例如：D:\参考片\tvc_demo.mp4"
                  value={localFilePath}
                  disabled={busy}
                  onChange={(e) => setLocalFilePath(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && canRunDeconstruct) {
                      void handleDeconstruct();
                    }
                  }}
                />
                <AppleSelect
                  value={maxShots}
                  options={maxShotsOptions}
                  disabled={busy}
                  onChange={(val) => setMaxShots(val)}
                  style={{ width: '100%' }}
                />
              </div>
            )}

            {/* Selected video meta + Primary Action */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 10,
                paddingTop: 4,
                borderTop: '1px solid var(--border-hairline)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 12, color: 'var(--ink-secondary)' }}>
                {videoSourceMode === 'pool' && selectedPoolVideo && (
                  <>
                    <span className="runtime-pill mono">
                      {selectedPoolVideo.width && selectedPoolVideo.height
                        ? `${selectedPoolVideo.width}×${selectedPoolVideo.height}`
                        : selectedPoolVideo.ext.toUpperCase()}
                    </span>
                    {selectedPoolVideo.durationSec ? (
                      <span className="runtime-pill mono">
                        时长 {formatDurationShort(selectedPoolVideo.durationSec)}
                      </span>
                    ) : null}
                    <span className="mono" style={{ fontSize: 11.5, color: 'var(--ink-tertiary)' }}>
                      {selectedPoolVideo.relPath}
                    </span>
                  </>
                )}
                {videoSourceMode === 'path' && (
                  <span style={{ fontSize: 11.5, color: 'var(--ink-tertiary)' }}>
                    零拷贝直读本机磁盘视频文件，不复制原片，仅在工作区输出轻量关键帧 PNG
                  </span>
                )}
                {videoSourceMode === 'upload' && (
                  <span style={{ fontSize: 11.5, color: 'var(--ink-tertiary)' }}>
                    支持 <code className="inline-code">.mp4</code> /{' '}
                    <code className="inline-code">.mov</code> /{' '}
                    <code className="inline-code">.mkv</code> /{' '}
                    <code className="inline-code">.webm</code>
                  </span>
                )}
                {!onDeconstructLocalVideo && (
                  <span style={{ color: 'var(--status-locked)', fontSize: 11.5 }}>
                    当前宿主尚未注入真机扒片回调
                  </span>
                )}
              </div>

              <button
                type="button"
                className="btn btn-primary"
                disabled={!canRunDeconstruct}
                onClick={() => void handleDeconstruct()}
              >
                {busy ? <Loader2 size={14} className="mp-spin" /> : <Zap size={14} />}
                {busy ? '正在运行本机 FFmpeg 逐镜抽帧…' : '真机 FFmpeg 逐镜扒片拆骨架'}
              </button>
            </div>
          </div>
        ) : (
          <div className="surface-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontWeight: 700, fontSize: 14.5, display: 'flex', alignItems: 'center', gap: 7 }}>
              <FileText size={15} color="var(--accent)" />
              文本梗概 / 拉片笔记结构拆解（无参考视频时使用）
            </div>
            <textarea
              className="apple-textarea"
              style={{ minHeight: 88 }}
              placeholder="按句号或换行输入你的剧情梗概或文字拉片笔记，系统将按你的原文切分节拍，不伪造视频画面分析…"
              value={textInput}
              onChange={(e) => setTextInput(e.target.value)}
            />
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <span style={{ fontSize: 11.5, color: 'var(--ink-tertiary)' }}>
                如需真实关键帧与精确切点时间码，请切换回左侧「真机视频扒片 (FFmpeg)」
              </span>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!textInput.trim() || busy}
                onClick={() => void handleAnalyzeText()}
              >
                <Sparkles size={14} />
                {busy ? '正在拆解文本骨架…' : '拆解文本节拍骨架'}
              </button>
            </div>
          </div>
        )}

        {/* Error Toast */}
        {errorMsg && (
          <div
            className="surface-card"
            style={{
              padding: '10px 14px',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              background: 'var(--danger-bg)',
              color: 'var(--danger)',
              fontSize: 12.5,
            }}
          >
            <AlertCircle size={14} />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* History Switcher */}
        {adaptations.length > 1 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>扒片 / 骨架记录：</span>
            {adaptations.map((a) => {
              const realVideo = isRealFfmpegAnalysis(a);
              const shotCnt = getExtractedShots(a).length;
              return (
                <button
                  key={a.id}
                  type="button"
                  className={`btn btn-sm ${activeAnalysis?.id === a.id ? 'btn-primary' : ''}`}
                  onClick={() => {
                    setSelectedAnalysisId(a.id);
                    setHighlightedShotIdx(null);
                  }}
                >
                  {realVideo ? <Film size={11} /> : <FileText size={11} />}
                  <span>{a.sourceTitle}</span>
                  {shotCnt > 0 && <span className="mono" style={{ opacity: 0.8 }}>({shotCnt}镜)</span>}
                </button>
              );
            })}
          </div>
        )}

        {/* Active Result */}
        {activeAnalysis ? (
          <>
            {/* Real FFmpeg Extracted Visual Skeleton */}
            {activeShots.length > 0 && (
              <div className="surface-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 10,
                  }}
                >
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <div style={{ fontWeight: 700, fontSize: 15, display: 'flex', alignItems: 'center', gap: 8 }}>
                      <Clapperboard size={16} color="var(--accent)" />
                      <span>实测视听骨架 · {activeAnalysis.sourceTitle}</span>
                      <span
                        className="runtime-pill"
                        style={{
                          background: 'var(--status-edited-bg)',
                          color: 'var(--status-edited)',
                          borderColor: 'transparent',
                          fontWeight: 600,
                        }}
                      >
                        <CheckCircle2 size={11} style={{ marginRight: 3, verticalAlign: -1 }} />
                        FFmpeg 真机抽帧
                      </span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 11.5, color: 'var(--ink-secondary)' }}>
                      <span className="runtime-pill mono">
                        <Clock size={10} style={{ marginRight: 3, verticalAlign: -1 }} />
                        总时长 {formatDurationShort(totalSkeletonDuration)}
                      </span>
                      <span className="runtime-pill mono">{activeShots.length} 个实测切镜</span>
                      {videoWidth && videoHeight ? (
                        <span className="runtime-pill mono">
                          {videoWidth}×{videoHeight}
                        </span>
                      ) : null}
                      {videoFps ? (
                        <span className="runtime-pill mono">{Number(videoFps).toFixed(1)} fps</span>
                      ) : null}
                      {videoSourcePath ? (
                        <span
                          className="mono"
                          style={{
                            color: 'var(--ink-tertiary)',
                            maxWidth: 360,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                          title={videoSourcePath}
                        >
                          {videoSourcePath}
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={buildingDirId !== null}
                    onClick={() => void handleBuild(activeAnalysis.id, primaryDirectionId)}
                  >
                    {buildingDirId !== null ? (
                      <Loader2 size={14} className="mp-spin" />
                    ) : (
                      <Wand2 size={14} />
                    )}
                    {buildingDirId !== null
                      ? '正在编译进画布 & 分镜台…'
                      : '一键换核编译进画布 & 分镜台'}
                    <ArrowRight size={14} />
                  </button>
                </div>

                {/* Pacing Rhythm Bar */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11.5, color: 'var(--ink-secondary)' }}>
                    <span style={{ fontWeight: 600 }}>视听节奏比例条（点击定位镜头）</span>
                    <span className="mono">
                      00:00.0 → {formatTimecode(totalSkeletonDuration)}
                    </span>
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      gap: 3,
                      height: 28,
                      padding: 3,
                      borderRadius: 10,
                      background: 'var(--bg-canvas)',
                      border: '1px solid var(--border-hairline)',
                      overflow: 'hidden',
                    }}
                  >
                    {activeShots.map((shot, idx) => {
                      const dur = Math.max(0.4, Number(shot.durationSec) || 1);
                      const color = RHYTHM_PALETTE[idx % RHYTHM_PALETTE.length];
                      const isActive = highlightedShotIdx === idx;
                      return (
                        <button
                          key={`${shot.index ?? idx}-${shot.startSec}`}
                          type="button"
                          title={`S${String(idx + 1).padStart(2, '0')} · ${formatTimecode(shot.startSec)} → ${formatTimecode(shot.endSec)} (${dur.toFixed(1)}s) · ${shot.pacingRole || ''}`}
                          onClick={() =>
                            setHighlightedShotIdx((prev) => (prev === idx ? null : idx))
                          }
                          style={{
                            flex: `${dur} 1 0%`,
                            minWidth: 22,
                            border: isActive ? '1.5px solid var(--ink-primary)' : 'none',
                            borderRadius: 6,
                            background: color,
                            opacity: highlightedShotIdx === null || isActive ? 0.92 : 0.35,
                            color: '#fff',
                            fontSize: 10.5,
                            fontWeight: 600,
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 4,
                            padding: '0 4px',
                            overflow: 'hidden',
                            whiteSpace: 'nowrap',
                            transition: 'opacity 140ms ease, transform 120ms ease',
                          }}
                        >
                          <span className="mono">#{idx + 1}</span>
                          {dur >= 1.8 && (
                            <span className="mono" style={{ opacity: 0.85, fontSize: 10 }}>
                              {dur.toFixed(1)}s
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Shot Filmstrip Grid */}
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
                    gap: 12,
                  }}
                >
                  {activeShots.map((shot, idx) => {
                    const shotNo = `S${String(shot.index ?? idx + 1).padStart(2, '0')}`;
                    const color = RHYTHM_PALETTE[idx % RHYTHM_PALETTE.length];
                    const isHighlighted = highlightedShotIdx === idx;
                    const thumbKey = `${activeAnalysis.id}-${idx}-${shot.keyframeUrl || ''}`;
                    const hasThumb = Boolean(shot.keyframeUrl && !brokenThumbs[thumbKey]);
                    const startTc = formatTimecode(shot.startSec);
                    const endTc = formatTimecode(
                      shot.endSec ?? Number(shot.startSec || 0) + Number(shot.durationSec || 0)
                    );

                    return (
                      <div
                        key={thumbKey}
                        onClick={() =>
                          setHighlightedShotIdx((prev) => (prev === idx ? null : idx))
                        }
                        style={{
                          borderRadius: 14,
                          background: 'var(--bg-canvas)',
                          border: isHighlighted
                            ? `1.5px solid ${color}`
                            : '1px solid var(--border-hairline)',
                          overflow: 'hidden',
                          display: 'flex',
                          flexDirection: 'column',
                          cursor: 'pointer',
                          boxShadow: isHighlighted ? 'var(--shadow-node-active)' : 'none',
                          transition: 'border-color 140ms ease, box-shadow 140ms ease',
                        }}
                      >
                        {/* Real Extracted Keyframe Thumbnail */}
                        <div
                          style={{
                            position: 'relative',
                            aspectRatio:
                              videoHeight && videoWidth && videoHeight > videoWidth ? '9 / 12' : '16 / 9',
                            maxHeight: 170,
                            background: '#0d0e12',
                            overflow: 'hidden',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          {hasThumb ? (
                            <img
                              src={shot.keyframeUrl}
                              alt={`${shotNo} 关键帧`}
                              loading="lazy"
                              onError={() =>
                                setBrokenThumbs((prev) => ({ ...prev, [thumbKey]: true }))
                              }
                              style={{
                                width: '100%',
                                height: '100%',
                                objectFit: 'cover',
                                display: 'block',
                              }}
                            />
                          ) : (
                            <div
                              style={{
                                display: 'flex',
                                flexDirection: 'column',
                                alignItems: 'center',
                                gap: 4,
                                color: 'rgba(255,255,255,0.45)',
                                fontSize: 11,
                              }}
                            >
                              <Film size={20} />
                              <span className="mono">{shotNo}</span>
                            </div>
                          )}

                          {/* Top-left shot badge */}
                          <span
                            className="mono"
                            style={{
                              position: 'absolute',
                              top: 8,
                              left: 8,
                              padding: '2px 7px',
                              borderRadius: 6,
                              background: color,
                              color: '#fff',
                              fontSize: 10.5,
                              fontWeight: 700,
                              boxShadow: '0 2px 6px rgba(0,0,0,0.35)',
                            }}
                          >
                            {shotNo}
                          </span>

                          {/* Bottom timecode overlay */}
                          <span
                            className="mono"
                            style={{
                              position: 'absolute',
                              bottom: 7,
                              right: 7,
                              padding: '2px 7px',
                              borderRadius: 6,
                              background: 'rgba(10, 11, 15, 0.78)',
                              color: '#f5f5f7',
                              fontSize: 10.5,
                              backdropFilter: 'blur(6px)',
                            }}
                          >
                            {startTc} → {endTc}
                          </span>
                        </div>

                        {/* Metadata */}
                        <div style={{ padding: '10px 11px', display: 'flex', flexDirection: 'column', gap: 6, flex: 1 }}>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                            <span
                              style={{
                                fontSize: 12,
                                fontWeight: 700,
                                color: 'var(--ink-primary)',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {shot.pacingRole || `节拍 #${idx + 1}`}
                            </span>
                            <span className="runtime-pill mono" style={{ fontSize: 10.5 }}>
                              {Number(shot.durationSec || 0).toFixed(1)}s
                            </span>
                          </div>

                          {shot.framingHint && (
                            <div style={{ fontSize: 11.5, color: 'var(--accent)', fontWeight: 500 }}>
                              {shot.framingHint}
                            </div>
                          )}

                          {shot.suggestedPrompt && (
                            <div
                              style={{
                                fontSize: 11.5,
                                color: 'var(--ink-secondary)',
                                lineHeight: 1.45,
                                display: '-webkit-box',
                                WebkitLineClamp: 2,
                                WebkitBoxOrient: 'vertical',
                                overflow: 'hidden',
                              }}
                              title={shot.suggestedPrompt}
                            >
                              {shot.suggestedPrompt}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Project Assets Binding Strip */}
                {assets.length > 0 && (
                  <div
                    style={{
                      padding: '10px 12px',
                      borderRadius: 12,
                      background: 'var(--bg-canvas)',
                      border: '1px solid var(--border-hairline)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                      gap: 10,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <Layers size={14} color="var(--accent)" />
                      <span style={{ fontSize: 12, fontWeight: 600 }}>
                        换核将自动绑定当前项目资产（{assets.length} 项）：
                      </span>
                      {assets.slice(0, 6).map((asset) => (
                        <span
                          key={asset.id}
                          className="runtime-pill"
                          style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                        >
                          {asset.previewUrl ? (
                            <img
                              src={asset.previewUrl}
                              alt={asset.name}
                              style={{
                                width: 14,
                                height: 14,
                                borderRadius: 4,
                                objectFit: 'cover',
                              }}
                            />
                          ) : null}
                          {asset.name}
                        </span>
                      ))}
                      {assets.length > 6 && (
                        <span style={{ fontSize: 11.5, color: 'var(--ink-tertiary)' }}>
                          +{assets.length - 6} 项
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Causality / Structure Beats */}
            {activeAnalysis.causalityChain && activeAnalysis.causalityChain.length > 0 && (
              <div className="surface-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 10,
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ fontWeight: 700, fontSize: 14.5, display: 'flex', alignItems: 'center', gap: 7 }}>
                    <Clapperboard size={15} color="var(--status-locked)" />
                    {activeIsFfmpeg ? '实测切点节拍表' : '文本启发式结构骨架'} · {activeAnalysis.sourceTitle}
                  </div>
                  <span className="runtime-pill">
                    {activeIsFfmpeg ? 'FFmpeg 实测提取 · 零伪造' : '纯文本启发式切分'}
                  </span>
                </div>

                <div className="auto-grid-2">
                  {activeAnalysis.causalityChain.map((item) => (
                    <div
                      key={item.beat}
                      style={{
                        padding: 13,
                        borderRadius: 12,
                        background: 'var(--bg-canvas)',
                        border: '1px solid var(--border-hairline)',
                      }}
                    >
                      <div className="own-pill own-agent_draft mono" style={{ marginBottom: 6 }}>
                        {item.beat}
                      </div>
                      <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)', lineHeight: 1.55 }}>
                        {item.observation}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Compile Directions */}
            {activeAnalysis.directions && activeAnalysis.directions.length > 0 && (
              <div className="surface-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 10,
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ fontWeight: 700, fontSize: 14.5, display: 'flex', alignItems: 'center', gap: 7 }}>
                    <GitBranch size={15} color="var(--accent)" />
                    选择复刻策略并一键换核编译进画布 & 分镜台
                  </div>
                  <span style={{ fontSize: 11.5, color: 'var(--ink-tertiary)' }}>
                    编译后将保留当前节奏骨架，映射为可编辑画布节点与分镜表
                  </span>
                </div>
                <div className="auto-grid-3">
                  {activeAnalysis.directions.map((dir) => {
                    const isBuilding = buildingDirId === dir.id;
                    return (
                      <div
                        key={dir.id}
                        style={{
                          padding: 15,
                          borderRadius: 15,
                          background: 'var(--bg-canvas)',
                          border: '1px solid var(--border-hairline)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 8,
                        }}
                      >
                        <span className="runtime-pill mono" style={{ alignSelf: 'flex-start' }}>
                          {dir.genre}
                        </span>
                        <div style={{ fontWeight: 700, fontSize: 14 }}>{dir.title}</div>
                        <div style={{ fontSize: 12, color: 'var(--ink-secondary)', lineHeight: 1.55 }}>
                          <strong style={{ color: 'var(--ink-primary)' }}>锁定骨架：</strong>
                          {dir.keptStructure}
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--ink-secondary)', flex: 1, lineHeight: 1.55 }}>
                          <strong style={{ color: 'var(--ink-primary)' }}>资产换核：</strong>
                          {dir.worldPivot}
                        </div>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={buildingDirId !== null}
                          onClick={() => void handleBuild(activeAnalysis.id, dir.id)}
                        >
                          <Wand2 size={12} />
                          {isBuilding ? '正在编译画布与分镜…' : '一键换核编译进画布 & 分镜台'}
                          <ArrowRight size={12} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        ) : (
          <div
            className="surface-card"
            style={{
              padding: '34px 24px',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 14,
              textAlign: 'center',
            }}
          >
            <div
              style={{
                width: 48,
                height: 48,
                borderRadius: 14,
                background: 'var(--accent-soft)',
                color: 'var(--accent)',
                display: 'grid',
                placeItems: 'center',
              }}
            >
              <Film size={22} />
            </div>
            <div style={{ fontWeight: 700, fontSize: 15.5 }}>开始真机 FFmpeg 本地扒片</div>
            <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)', maxWidth: 520, lineHeight: 1.65 }}>
              从项目「本地媒体池」选一条参考片、拖入{' '}
              <code className="inline-code">.mp4</code> /{' '}
              <code className="inline-code">.mov</code> /{' '}
              <code className="inline-code">.mkv</code>{' '}
              文件，或直接粘贴磁盘路径，点击「真机 FFmpeg 逐镜扒片拆骨架」即可提取真实关键帧与剪辑节奏条，并一键套拍到你的画布与分镜台。
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
              <span className="runtime-pill">1. 选本地参考视频</span>
              <span className="runtime-pill">2. 真机 FFmpeg 逐镜抽帧</span>
              <span className="runtime-pill">3. 一键换核编译进画布</span>
            </div>
          </div>
        )}
      </div>
    </>
  );
};
