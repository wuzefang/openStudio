import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Box,
  CheckCircle2,
  ClipboardList,
  Compass,
  Download,
  Eye,
  FileCode2,
  FileSpreadsheet,
  Film,
  FolderOpen,
  GitBranch,
  Image as ImageIcon,
  Loader2,
  type LucideIcon,
  Music,
  Palette,
  RefreshCw,
  Scissors,
  Shield,
  ShieldCheck,
  Sliders,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import { useI18n } from '../i18n';
import type { ExportRecord } from '../types';

export type DeliverableFormat =
  | 'ffmpeg'
  | 'images'
  | 'audio'
  | 'audio_stems'
  | 'camera_dispatch'
  | 'blender_script'
  | 'jianying'
  | 'fcpxml'
  | 'otio'
  | 'vfx_pull_sheet'
  | 'shooting_list'
  | 'ai_provenance'
  | 'lookbook'
  | 'stripboard_grouped'
  | 'nle_markers'
  | 'bible_pack';

export interface ExportManagerViewProps {
  projectTitle: string;
  episodeCode: string;
  shotCount: number;
  nodeCount: number;
  exportsList: ExportRecord[];
  exportsDir: string;
  showLutName?: string;
  showLutSize?: number;
  loading?: boolean;
  onRefresh: () => Promise<void>;
  onExportDeliverable: (
    format: DeliverableFormat,
    options?: { useShowLut?: boolean; watermarkText?: string }
  ) => Promise<any>;
  onUploadShowLut?: (fileName: string, content: string) => Promise<any>;
  onClearShowLut?: () => Promise<any>;
  onImportNle?: (fileName: string, content: string) => Promise<any>;
  onCompileDraftAnimatic?: () => Promise<any>;
  onDeleteExport: (id: string) => Promise<void>;
  onRevealPath: (filePath?: string) => Promise<void>;
}

interface ExportCardSpec {
  id: string;
  titleZh: string;
  titleEn: string;
  descZh: string;
  descEn: string;
  badge: string;
  icon: LucideIcon;
  format?: DeliverableFormat;
  isAnimatic?: boolean;
}

const EXPORT_CARDS: ExportCardSpec[] = [
  {
    id: 'ffmpeg',
    titleZh: '高清成片 MP4',
    titleEn: 'HD Master MP4',
    descZh: 'FFmpeg 音画合成成片',
    descEn: 'Bundled FFmpeg video + audio mix',
    badge: 'MP4',
    icon: Film,
    format: 'ffmpeg',
  },
  {
    id: 'animatic',
    titleZh: '2 秒快速预演 ($0)',
    titleEn: '2s Draft Animatic ($0)',
    descZh: '极速 480p 定节奏预演',
    descEn: 'Instant 480p pacing preview',
    badge: 'DRAFT',
    icon: Zap,
    isAnimatic: true,
  },
  {
    id: 'otio',
    titleZh: 'OpenTimelineIO 双轨工程',
    titleEn: 'OpenTimelineIO (.otio)',
    descZh: 'V1 实拍底片 + V2 AI 合成（DaVinci / Nuke）',
    descEn: 'Dual-track V1 Raw Plates + V2 AI Comp',
    badge: 'OTIO',
    icon: GitBranch,
    format: 'otio',
  },
  {
    id: 'fcpxml',
    titleZh: 'DaVinci / 双轨 FCPXML 1.11',
    titleEn: 'DaVinci / Dual-Track FCPXML',
    descZh: 'V1 实拍 + V2 合成直导 Resolve / FCP / PR',
    descEn: 'V1 Plates + V2 AI Comp for Resolve / FCP / PR',
    badge: 'FCPXML',
    icon: FileCode2,
    format: 'fcpxml',
  },
  {
    id: 'nle_markers',
    titleZh: 'Resolve / PR 审片 Markers',
    titleEn: 'Resolve / PR Timeline Markers',
    descZh: '局域网审片意见与帧码一键回批 CSV + CMX 3600 EDL',
    descEn: 'Export frame-accurate review notes to CSV + EDL Markers',
    badge: 'MARKERS',
    icon: ClipboardList,
    format: 'nle_markers',
  },
  {
    id: 'vfx_pull_sheet',
    titleZh: 'AI-VFX 拉片单 (CSV)',
    titleEn: 'AI-VFX Pull Sheet (CSV)',
    descZh: '卷号、时间码、余帧与 V2V 保留约束清单',
    descEn: 'Reel, TC, handles & V2V keep constraints',
    badge: 'VFX CSV',
    icon: FileSpreadsheet,
    format: 'vfx_pull_sheet',
  },
  {
    id: 'stripboard_grouped',
    titleZh: '顺场分组通告单 (CSV/MD)',
    titleEn: 'Grouped Stripboard (CSV/MD)',
    descZh: '按景地 / 日夜 / 绿幕自动聚合剧组拍摄块',
    descEn: 'Auto-grouped shoot blocks by Set × Day/Night × Green-Screen',
    badge: 'STRIP',
    icon: ClipboardList,
    format: 'stripboard_grouped',
  },
  {
    id: 'lookbook',
    titleZh: '概念美术 Lookbook 提案包',
    titleEn: 'Concept Lookbook Deck (HTML)',
    descZh: '情绪板、堪景墙、色卡与锁版资产提案（可打印 PDF）',
    descEn: 'Moodboard, scouting, palette & locked assets pitch deck',
    badge: 'LOOKBOOK',
    icon: ImageIcon,
    format: 'lookbook',
  },
  {
    id: 'shooting_list',
    titleZh: '剧组实拍/绿幕通告单',
    titleEn: 'Live Shooting List (MD)',
    descZh: '实拍镜头、绿幕标注、镜头焦段与灰球打光备注',
    descEn: 'On-set live & green-screen camera/lighting list',
    badge: 'SHOOT',
    icon: ClipboardList,
    format: 'shooting_list',
  },
  {
    id: 'ai_provenance',
    titleZh: '2026 AI 溯源合规披露表',
    titleEn: '2026 AI Provenance Report',
    descZh: '实拍/混制/AI 占比、模型清单与 SHA256 指纹 (JSON/CSV/MD)',
    descEn: 'Live vs AI breakdown, models & SHA256 audit manifest',
    badge: 'AUDIT',
    icon: ShieldCheck,
    format: 'ai_provenance',
  },
  {
    id: 'jianying',
    titleZh: 'CapCut / 剪映专业版草稿',
    titleEn: 'CapCut / JianYing Draft',
    descZh: '带轨道与字幕直导',
    descEn: 'Self-contained draft with tracks & subtitles',
    badge: 'CAPCUT',
    icon: Scissors,
    format: 'jianying',
  },
  {
    id: 'images',
    titleZh: '批量图片资产包',
    titleEn: 'Keyframe Image Pack',
    descZh: '导出所有画布/分镜定稿图',
    descEn: 'Export all storyboard & canvas frames',
    badge: 'IMG',
    icon: ImageIcon,
    format: 'images',
  },
  {
    id: 'audio',
    titleZh: '混音纯音频 MP3',
    titleEn: 'Mixed Audio MP3',
    descZh: '多轨对白/音效/BGM 混音',
    descEn: 'Multi-track dialogue, SFX & BGM mix',
    badge: 'MP3',
    icon: Music,
    format: 'audio',
  },
  {
    id: 'audio_stems',
    titleZh: '4 轨专业声音 Stems',
    titleEn: '4-Track Audio Stems (48k/24b)',
    descZh: 'DX 对白 + Foley + 环境音 + BGM + FullMix 48kHz/24-bit WAV',
    descEn: 'Separate 48kHz 24-bit PCM WAV stems for Fairlight / Pro Tools',
    badge: '48K WAV',
    icon: Sliders,
    format: 'audio_stems',
  },
  {
    id: 'camera_dispatch',
    titleZh: '现场机位调度包',
    titleEn: 'On-Set Camera Dispatch Pack',
    descZh: '每镜 2D 俯视机位/FOV 站位图、焦段、绿幕与打光通告 (HTML/PDF)',
    descEn: 'Printable HTML/PDF blocking diagrams, lens FOV & lighting notes',
    badge: 'DISPATCH',
    icon: Compass,
    format: 'camera_dispatch',
  },
  {
    id: 'blender_script',
    titleZh: 'Blender 3D 机位脚本 (Beta)',
    titleEn: 'Blender Camera Script (Beta)',
    descZh: '生成 Blender 4.x Python 机位与 24fps 时间线标记（建议 3D 组复核）',
    descEn: 'Blender 4.x bpy camera & marker script (Beta · verify crop/scale)',
    badge: 'BETA .PY',
    icon: Box,
    format: 'blender_script',
  },
];

const FORMAT_LABELS: Record<string, string> = {
  ffmpeg: 'MP4 Master',
  animatic: 'Draft Animatic',
  draft_animatic: 'Draft Animatic',
  images: 'Image Pack',
  audio: 'Audio Mix MP3',
  audio_stems: '4-Track Stems (48k/24b)',
  camera_dispatch: 'Camera Dispatch Pack',
  blender_script: 'Blender Script (Beta)',
  jianying: 'CapCut / 剪映',
  fcpxml: 'Dual-Track FCPXML',
  otio: 'OpenTimelineIO (.otio)',
  nle_markers: 'Resolve / PR Markers',
  vfx_pull_sheet: 'AI-VFX Pull Sheet',
  stripboard_grouped: 'Grouped Stripboard',
  lookbook: 'Lookbook Pitch Deck',
  shooting_list: 'Shooting List',
  ai_provenance: '2026 AI Provenance',
  bible_pack: 'Bible Pack',
};

function formatBytes(bytes?: number): string {
  if (bytes === undefined || bytes === null || Number.isNaN(bytes) || bytes < 0) return '—';
  if (bytes === 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatDuration(sec?: number): string {
  if (sec === undefined || sec === null || !Number.isFinite(sec) || sec <= 0) return '';
  if (sec < 60) return `${sec.toFixed(sec >= 10 ? 0 : 1)}s`;
  const mins = Math.floor(sec / 60);
  const rem = Math.round(sec % 60);
  return `${mins}m ${String(rem).padStart(2, '0')}s`;
}

function formatTimestamp(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function getPreviewKind(record: ExportRecord): 'video' | 'audio' | 'image' | null {
  if (!record.downloadUrl) return null;
  const probe = `${record.fileName || ''} ${record.downloadUrl}`.toLowerCase();
  if (/\.(mp4|webm|mov)(\?|$|\s)/.test(probe)) return 'video';
  if (/\.(mp3|wav|m4a|ogg|aac)(\?|$|\s)/.test(probe)) return 'audio';
  if (/\.(png|jpe?g|webp|gif|svg)(\?|$|\s)/.test(probe)) return 'image';
  return null;
}

export const ExportManagerView: React.FC<ExportManagerViewProps> = ({
  projectTitle,
  episodeCode,
  shotCount,
  nodeCount,
  exportsList,
  exportsDir,
  showLutName,
  showLutSize,
  loading = false,
  onRefresh,
  onExportDeliverable,
  onUploadShowLut,
  onClearShowLut,
  onImportNle,
  onCompileDraftAnimatic,
  onDeleteExport,
  onRevealPath,
}) => {
  const { t } = useI18n();
  const nleInputRef = useRef<HTMLInputElement | null>(null);
  const lutInputRef = useRef<HTMLInputElement | null>(null);
  const [busyCardId, setBusyCardId] = useState<string | null>(null);
  const [importingNle, setImportingNle] = useState(false);
  const [uploadingLut, setUploadingLut] = useState(false);
  const [useShowLut, setUseShowLut] = useState(true);
  const [watermarkEnabled, setWatermarkEnabled] = useState(false);
  const [watermarkText, setWatermarkText] = useState('CONFIDENTIAL SCREENER');
  const [refreshing, setRefreshing] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [revealingKey, setRevealingKey] = useState<string | null>(null);
  const [previewRecord, setPreviewRecord] = useState<ExportRecord | null>(null);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (!previewRecord) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setPreviewRecord(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewRecord]);

  const handleRefresh = async () => {
    if (refreshing || loading) return;
    setRefreshing(true);
    try {
      await onRefresh();
    } catch (err) {
      setNotice({ tone: 'err', text: (err as Error).message || t('刷新导出清单失败', 'Failed to refresh exports') });
    } finally {
      setRefreshing(false);
    }
  };

  const handleNleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onImportNle) return;
    setImportingNle(true);
    setNotice(null);
    try {
      const content = await file.text();
      const res = await onImportNle(file.name, content);
      const count = res?.importedCount ?? 0;
      setNotice({
        tone: 'ok',
        text: t(
          `已从 ${file.name} 回导 ${count} 个分镜片段`,
          `Imported ${count} timeline clips from ${file.name}`
        ),
      });
    } catch (err) {
      setNotice({ tone: 'err', text: (err as Error).message || t('导入 NLE 时间线失败', 'NLE import failed') });
    } finally {
      setImportingNle(false);
    }
  };

  const handleLutFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onUploadShowLut) return;
    setUploadingLut(true);
    setNotice(null);
    try {
      const content = await file.text();
      const res = await onUploadShowLut(file.name, content);
      if (res?.ok === false) {
        setNotice({ tone: 'err', text: res.error || t('LUT 解析失败', 'Invalid .cube LUT') });
      } else {
        setUseShowLut(true);
        setNotice({
          tone: 'ok',
          text: t(
            `已挂载全剧 Show LUT：${res?.lut?.fileName || file.name} (${res?.lut?.size || 0}³ 3D LUT)`,
            `Attached Show LUT: ${res?.lut?.fileName || file.name}`
          ),
        });
      }
    } catch (err) {
      setNotice({ tone: 'err', text: (err as Error).message || t('上传 .cube LUT 失败', 'LUT upload failed') });
    } finally {
      setUploadingLut(false);
    }
  };

  const handleTriggerCard = async (card: ExportCardSpec) => {
    if (busyCardId) return;
    if (card.isAnimatic && !onCompileDraftAnimatic) return;
    setBusyCardId(card.id);
    setNotice(null);
    const title = t(card.titleZh, card.titleEn);
    try {
      const exportOpts =
        card.format === 'ffmpeg'
          ? {
              useShowLut: Boolean(useShowLut && showLutName),
              watermarkText: watermarkEnabled ? watermarkText.trim() || 'CONFIDENTIAL SCREENER' : '',
            }
          : undefined;
      const res = card.isAnimatic
        ? await onCompileDraftAnimatic!()
        : await onExportDeliverable(card.format!, exportOpts);
      const errMsg = res?.error || res?.result?.error;
      if (res?.ok === false || res?.result?.ok === false) {
        setNotice({ tone: 'err', text: errMsg || `${title} ${t('导出失败', 'export failed')}` });
      } else {
        const noteText = res?.result?.note || res?.note || `${title} ${t('已生成', 'exported')}`;
        setNotice({ tone: 'ok', text: noteText });
        await onRefresh().catch(() => {});
      }
    } catch (err) {
      setNotice({ tone: 'err', text: (err as Error).message || `${title} ${t('导出失败', 'export failed')}` });
    } finally {
      setBusyCardId(null);
    }
  };

  const handleReveal = async (filePath?: string, key = '__root__') => {
    if (revealingKey) return;
    setRevealingKey(key);
    try {
      await onRevealPath(filePath);
    } catch (err) {
      setNotice({ tone: 'err', text: (err as Error).message || t('打开本地目录失败', 'Failed to reveal folder') });
    } finally {
      setRevealingKey(null);
    }
  };

  const handleDelete = async (rec: ExportRecord) => {
    if (deletingId) return;
    setDeletingId(rec.id);
    setNotice(null);
    try {
      await onDeleteExport(rec.id);
      if (previewRecord?.id === rec.id) setPreviewRecord(null);
    } catch (err) {
      setNotice({ tone: 'err', text: (err as Error).message || `Delete failed: ${rec.fileName}` });
    } finally {
      setDeletingId(null);
    }
  };

  const previewKind = previewRecord ? getPreviewKind(previewRecord) : null;

  return (
    <>
      <div className="stage-header">
        <div style={{ minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <h1 className="stage-title">{t('导出与交付管理', 'Exports & NLE Roundtrip')}</h1>
            <span className="runtime-pill mono">
              {projectTitle} · {episodeCode} · {shotCount} {t('镜', 'shots')} / {nodeCount} {t('节点', 'nodes')}
            </span>
          </div>
          <p
            className="stage-subtitle mono"
            title={exportsDir || 'exports/'}
            style={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              maxWidth: '100%',
            }}
          >
            {exportsDir || 'exports/'}
          </p>
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexShrink: 0, flexWrap: 'wrap' }}>
          {onImportNle && (
            <>
              <input
                ref={nleInputRef}
                type="file"
                accept=".otio,.fcpxml,.xml,.json"
                style={{ display: 'none' }}
                onChange={(e) => void handleNleFileSelected(e)}
              />
              <button
                type="button"
                className="btn btn-primary"
                disabled={importingNle}
                onClick={() => nleInputRef.current?.click()}
              >
                {importingNle ? <Loader2 size={13} className="studio-spin" /> : <Upload size={13} />}
                {t('导入 NLE (.otio/.fcpxml)', 'Import NLE (.otio/.fcpxml)')}
              </button>
            </>
          )}
          <button
            type="button"
            className="btn"
            disabled={revealingKey === '__root__'}
            onClick={() => void handleReveal(undefined, '__root__')}
          >
            {revealingKey === '__root__' ? (
              <Loader2 size={13} className="studio-spin" />
            ) : (
              <FolderOpen size={13} />
            )}
            {t('打开目录', 'Open Folder')}
          </button>
          <button
            type="button"
            className="btn"
            disabled={loading || refreshing}
            onClick={() => void handleRefresh()}
          >
            <RefreshCw size={13} className={loading || refreshing ? 'studio-spin' : undefined} />
            {t('刷新', 'Refresh')}
          </button>
        </div>
      </div>

      <div className="stage-scroll" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {notice && (
          <div
            className="surface-card"
            style={{
              padding: '9px 14px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              fontSize: 12.5,
              borderColor: 'transparent',
              background: notice.tone === 'err' ? 'var(--danger-bg)' : 'var(--status-edited-bg)',
              color: notice.tone === 'err' ? 'var(--danger)' : 'var(--status-edited)',
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
              {notice.tone === 'err' ? (
                <AlertCircle size={14} style={{ flexShrink: 0 }} />
              ) : (
                <CheckCircle2 size={14} style={{ flexShrink: 0 }} />
              )}
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{notice.text}</span>
            </span>
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              style={{ width: 22, height: 22, padding: 0, flexShrink: 0 }}
              aria-label="关闭通知"
              onClick={() => setNotice(null)}
            >
              <X size={12} />
            </button>
          </div>
        )}

        {/* Show LUT (.cube) & Forensic Watermark Master Controls */}
        <div
          className="surface-card"
          data-testid="delivery-color-security-bar"
          style={{
            padding: '10px 14px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 14,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 600 }}>
              <Palette size={14} />
              {t('全剧 Show LUT (.cube)', 'Show LUT (.cube)')}
            </span>
            {onUploadShowLut && (
              <>
                <input
                  ref={lutInputRef}
                  data-testid="show-lut-file-input"
                  type="file"
                  accept=".cube"
                  style={{ display: 'none' }}
                  onChange={(e) => void handleLutFileSelected(e)}
                />
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={uploadingLut}
                  onClick={() => lutInputRef.current?.click()}
                >
                  {uploadingLut ? <Loader2 size={12} className="studio-spin" /> : <Upload size={12} />}
                  {showLutName ? t('更换 .cube', 'Replace .cube') : t('挂载 .cube LUT', 'Attach .cube LUT')}
                </button>
              </>
            )}
            {showLutName ? (
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                <input
                  type="checkbox"
                  checked={useShowLut}
                  onChange={(e) => setUseShowLut(e.target.checked)}
                />
                <span
                  className="runtime-pill mono"
                  data-testid="active-lut-pill"
                  style={{ fontSize: 11, whiteSpace: 'nowrap', flexShrink: 0 }}
                >
                  {showLutName}
                  {showLutSize ? ` · ${showLutSize}³` : ''}
                </span>
                {onClearShowLut && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon"
                    style={{ width: 20, height: 20, padding: 0 }}
                    title={t('移除 Show LUT', 'Clear Show LUT')}
                    onClick={() => void onClearShowLut()}
                  >
                    <X size={11} />
                  </button>
                )}
              </label>
            ) : (
              <span style={{ fontSize: 11.5, color: 'var(--ink-tertiary)' }}>
                {t('未挂载（MP4 母带导出时自动套用 FFmpeg lut3d）', 'None attached (applied via FFmpeg lut3d on MP4 export)')}
              </span>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, cursor: 'pointer' }}>
              <input
                type="checkbox"
                data-testid="export-watermark-toggle"
                checked={watermarkEnabled}
                onChange={(e) => setWatermarkEnabled(e.target.checked)}
              />
              <Shield size={13} />
              <span>{t('成片烧录取证水印', 'Burn Forensic Watermark')}</span>
            </label>
            {watermarkEnabled && (
              <input
                type="text"
                className="input"
                data-testid="export-watermark-input"
                value={watermarkText}
                onChange={(e) => setWatermarkText(e.target.value)}
                placeholder={t('审片对象 / 剧组标识', 'Recipient / Screener ID')}
                style={{ width: 190, height: 28, fontSize: 12, padding: '0 8px' }}
              />
            )}
          </div>
        </div>

        {/* 1-Click Export Cards */}
        <div className="exp-grid">
          {EXPORT_CARDS.map((card) => {
            const Icon = card.icon;
            const isBusy = busyCardId === card.id;
            const isDisabled = Boolean(busyCardId) || (card.isAnimatic && !onCompileDraftAnimatic);
            return (
              <button
                key={card.id}
                type="button"
                className="surface-card exp-card"
                disabled={isDisabled}
                onClick={() => void handleTriggerCard(card)}
                style={{
                  textAlign: 'left',
                  padding: '14px 16px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                  cursor: isDisabled ? 'not-allowed' : 'pointer',
                  opacity: isDisabled && !isBusy ? 0.62 : 1,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    width: '100%',
                  }}
                >
                  <span
                    style={{
                      width: 32,
                      height: 32,
                      borderRadius: 9,
                      background: isBusy ? 'var(--accent-soft)' : 'var(--bg-subtle)',
                      color: isBusy ? 'var(--accent)' : 'var(--ink-primary)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    {isBusy ? <Loader2 size={15} className="studio-spin" /> : <Icon size={15} />}
                  </span>
                  <span className="runtime-pill mono" style={{ fontSize: 10.5 }}>
                    {isBusy ? t('生成中…', 'Exporting…') : card.badge}
                  </span>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                  <div
                    style={{
                      fontSize: 13.5,
                      fontWeight: 650,
                      color: 'var(--ink-primary)',
                      letterSpacing: '-0.01em',
                    }}
                  >
                    {t(card.titleZh, card.titleEn)}
                  </div>
                  <div
                    style={{
                      fontSize: 12,
                      color: 'var(--ink-secondary)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {t(card.descZh, card.descEn)}
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Local Export History Table */}
        <div className="surface-card exp-history-card" style={{ padding: 0, overflow: 'hidden' }}>
          <div
            style={{
              padding: '13px 16px',
              borderBottom: '1px solid var(--border-hairline)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontWeight: 700, fontSize: 14 }}>本地导出历史记录</span>
              <span className="runtime-pill mono">{exportsList.length} 份</span>
            </div>
            {loading && (
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 12,
                  color: 'var(--ink-tertiary)',
                }}
              >
                <Loader2 size={12} className="studio-spin" />
                加载中…
              </span>
            )}
          </div>

          {exportsList.length === 0 ? (
            <div
              style={{
                padding: '38px 20px',
                textAlign: 'center',
                color: 'var(--ink-secondary)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 8,
              }}
            >
              <Film size={24} opacity={0.38} />
              <div style={{ fontWeight: 600, fontSize: 14, color: 'var(--ink-primary)' }}>
                暂无导出产物记录
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--ink-tertiary)' }}>
                点击上方任意一张导出卡片，即可一键生成成片、预演、素材包或非编工程并自动归档至此处。
              </div>
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="apple-table" style={{ margin: 0 }}>
                <thead>
                  <tr>
                    <th>格式</th>
                    <th>文件名</th>
                    <th>集数</th>
                    <th>大小</th>
                    <th>规格</th>
                    <th>生成时间</th>
                    <th style={{ textAlign: 'right' }}>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {exportsList.map((rec) => {
                    const kind = getPreviewKind(rec);
                    const durationText = formatDuration(rec.durationSec);
                    const countText =
                      typeof rec.itemCount === 'number' && rec.itemCount > 0
                        ? `${rec.itemCount} 项`
                        : '';
                    const specText = [durationText, countText].filter(Boolean).join(' · ') || '—';
                    const isDeleting = deletingId === rec.id;
                    const isRevealing = revealingKey === rec.id;
                    const missing = rec.exists === false;

                    return (
                      <tr key={rec.id}>
                        <td>
                          <span className="runtime-pill mono" style={{ fontWeight: 600 }}>
                            {rec.label || FORMAT_LABELS[rec.format] || rec.format}
                          </span>
                        </td>
                        <td style={{ maxWidth: 280 }}>
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: 6,
                              minWidth: 0,
                            }}
                          >
                            <span
                              style={{
                                fontWeight: 600,
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                              title={rec.filePath || rec.fileName}
                            >
                              {rec.fileName}
                            </span>
                            {missing && (
                              <span
                                className="runtime-pill"
                                style={{
                                  fontSize: 10,
                                  color: 'var(--danger)',
                                  background: 'var(--danger-bg)',
                                  borderColor: 'transparent',
                                }}
                              >
                                文件已移走
                              </span>
                            )}
                          </div>
                          {rec.note && (
                            <div
                              style={{
                                fontSize: 11,
                                color: 'var(--ink-tertiary)',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                                marginTop: 1,
                              }}
                              title={rec.note}
                            >
                              {rec.note}
                            </div>
                          )}
                        </td>
                        <td className="mono" style={{ color: 'var(--ink-secondary)' }}>
                          {rec.episodeCode || '—'}
                        </td>
                        <td className="mono" style={{ color: 'var(--ink-secondary)' }}>
                          {formatBytes(rec.sizeBytes)}
                        </td>
                        <td className="mono" style={{ color: 'var(--ink-secondary)' }}>
                          {specText}
                        </td>
                        <td className="mono" style={{ color: 'var(--ink-tertiary)', fontSize: 11.5 }}>
                          {formatTimestamp(rec.createdAt)}
                        </td>
                        <td>
                          <div
                            style={{
                              display: 'flex',
                              justifyContent: 'flex-end',
                              alignItems: 'center',
                              gap: 5,
                              flexWrap: 'nowrap',
                            }}
                          >
                            {kind && !missing && (
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => setPreviewRecord(rec)}
                              >
                                <Eye size={12} />
                                预览
                              </button>
                            )}
                            {rec.downloadUrl && !missing && (
                              <a
                                href={rec.downloadUrl}
                                download={rec.fileName}
                                className="btn btn-sm"
                                style={{ textDecoration: 'none' }}
                              >
                                <Download size={12} />
                                下载
                              </a>
                            )}
                            <button
                              type="button"
                              className="btn btn-sm btn-ghost"
                              disabled={isRevealing}
                              title={rec.filePath || '在文件管理器中显示'}
                              onClick={() => void handleReveal(rec.filePath, rec.id)}
                            >
                              {isRevealing ? (
                                <Loader2 size={12} className="studio-spin" />
                              ) : (
                                <FolderOpen size={12} />
                              )}
                              打开位置
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-ghost"
                              style={{ color: 'var(--danger)' }}
                              disabled={isDeleting}
                              title="删除导出记录"
                              onClick={() => void handleDelete(rec)}
                            >
                              {isDeleting ? (
                                <Loader2 size={12} className="studio-spin" />
                              ) : (
                                <Trash2 size={12} />
                              )}
                              删除
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Inline Media Preview Modal */}
      {previewRecord && previewRecord.downloadUrl && previewKind && (
        <div className="modal-backdrop" onClick={() => setPreviewRecord(null)}>
          <div
            className="surface-card"
            style={{
              width: previewKind === 'audio' ? 520 : 820,
              maxWidth: '94vw',
              maxHeight: '88vh',
              padding: 0,
              overflow: 'hidden',
              display: 'flex',
              flexDirection: 'column',
              boxShadow: 'var(--shadow-float)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              style={{
                padding: '13px 18px',
                borderBottom: '1px solid var(--border-hairline)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
              }}
            >
              <div style={{ minWidth: 0 }}>
                <div
                  style={{
                    fontWeight: 700,
                    fontSize: 14.5,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {previewRecord.fileName}
                </div>
                <div className="mono" style={{ fontSize: 11, color: 'var(--ink-tertiary)', marginTop: 2 }}>
                  {previewRecord.label || FORMAT_LABELS[previewRecord.format] || previewRecord.format}
                  {' · '}
                  {formatBytes(previewRecord.sizeBytes)}
                  {previewRecord.durationSec ? ` · ${formatDuration(previewRecord.durationSec)}` : ''}
                </div>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-icon btn-sm"
                aria-label="关闭预览"
                onClick={() => setPreviewRecord(null)}
              >
                <X size={15} />
              </button>
            </div>

            <div
              style={{
                padding: previewKind === 'audio' ? '28px 24px' : 16,
                background: previewKind === 'audio' ? 'var(--bg-canvas)' : '#090a0d',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flex: 1,
                minHeight: previewKind === 'audio' ? 120 : 280,
                overflow: 'auto',
              }}
            >
              {previewKind === 'video' && (
                <video
                  src={previewRecord.downloadUrl}
                  controls
                  autoPlay
                  style={{
                    maxWidth: '100%',
                    maxHeight: '62vh',
                    borderRadius: 10,
                    outline: 'none',
                  }}
                />
              )}
              {previewKind === 'audio' && (
                <audio
                  src={previewRecord.downloadUrl}
                  controls
                  autoPlay
                  style={{ width: '100%' }}
                />
              )}
              {previewKind === 'image' && (
                <img
                  src={previewRecord.downloadUrl}
                  alt={previewRecord.fileName}
                  style={{
                    maxWidth: '100%',
                    maxHeight: '62vh',
                    objectFit: 'contain',
                    borderRadius: 10,
                  }}
                />
              )}
            </div>

            <div
              style={{
                padding: '11px 18px',
                borderTop: '1px solid var(--border-hairline)',
                background: 'var(--bg-surface)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
              }}
            >
              <span
                className="mono"
                style={{
                  fontSize: 11,
                  color: 'var(--ink-tertiary)',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  minWidth: 0,
                }}
                title={previewRecord.filePath}
              >
                {previewRecord.filePath}
              </span>
              <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void handleReveal(previewRecord.filePath, previewRecord.id)}
                >
                  <FolderOpen size={12} />
                  打开位置
                </button>
                <a
                  href={previewRecord.downloadUrl}
                  download={previewRecord.fileName}
                  className="btn btn-sm btn-primary"
                  style={{ textDecoration: 'none' }}
                >
                  <Download size={12} />
                  下载文件
                </a>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
