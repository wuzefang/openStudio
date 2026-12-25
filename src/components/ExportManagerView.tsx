import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Eye,
  FileCode2,
  Film,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  type LucideIcon,
  Music,
  RefreshCw,
  Scissors,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import type { ExportRecord } from '../types';

export type DeliverableFormat =
  | 'ffmpeg'
  | 'images'
  | 'audio'
  | 'jianying'
  | 'fcpxml'
  | 'bible_pack';

export interface ExportManagerViewProps {
  projectTitle: string;
  episodeCode: string;
  shotCount: number;
  nodeCount: number;
  exportsList: ExportRecord[];
  exportsDir: string;
  loading?: boolean;
  onRefresh: () => Promise<void>;
  onExportDeliverable: (format: DeliverableFormat) => Promise<any>;
  onCompileDraftAnimatic?: () => Promise<any>;
  onDeleteExport: (id: string) => Promise<void>;
  onRevealPath: (filePath?: string) => Promise<void>;
}

interface ExportCardSpec {
  id: string;
  title: string;
  description: string;
  badge: string;
  icon: LucideIcon;
  format?: DeliverableFormat;
  isAnimatic?: boolean;
}

const EXPORT_CARDS: ExportCardSpec[] = [
  {
    id: 'ffmpeg',
    title: '高清成片 MP4',
    description: 'FFmpeg 音画合成成片',
    badge: 'MP4',
    icon: Film,
    format: 'ffmpeg',
  },
  {
    id: 'animatic',
    title: '2 秒快速预演 ($0)',
    description: '极速 480p 定节奏预演',
    badge: 'DRAFT',
    icon: Zap,
    isAnimatic: true,
  },
  {
    id: 'images',
    title: '批量图片资产包',
    description: '导出所有画布/分镜定稿图',
    badge: 'IMG',
    icon: ImageIcon,
    format: 'images',
  },
  {
    id: 'audio',
    title: '混音纯音频 MP3',
    description: '多轨对白/音效/BGM 混音',
    badge: 'MP3',
    icon: Music,
    format: 'audio',
  },
  {
    id: 'jianying',
    title: 'CapCut / 剪映专业版草稿',
    description: 'Self-contained draft with tracks & subtitles · 带轨道与字幕直导',
    badge: 'CAPCUT',
    icon: Scissors,
    format: 'jianying',
  },
  {
    id: 'fcpxml',
    title: 'DaVinci / FCPXML 1.11',
    description: 'DaVinci Resolve / Final Cut Pro / Premiere Pro',
    badge: 'FCPXML',
    icon: FileCode2,
    format: 'fcpxml',
  },
];

const FORMAT_LABELS: Record<string, string> = {
  ffmpeg: 'MP4 Master',
  animatic: 'Draft Animatic',
  draft_animatic: 'Draft Animatic',
  images: 'Image Pack',
  audio: 'Audio Mix MP3',
  jianying: 'CapCut / 剪映',
  fcpxml: 'DaVinci / FCPXML',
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
  loading = false,
  onRefresh,
  onExportDeliverable,
  onCompileDraftAnimatic,
  onDeleteExport,
  onRevealPath,
}) => {
  const [busyCardId, setBusyCardId] = useState<string | null>(null);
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
      setNotice({ tone: 'err', text: (err as Error).message || '刷新导出清单失败' });
    } finally {
      setRefreshing(false);
    }
  };

  const handleTriggerCard = async (card: ExportCardSpec) => {
    if (busyCardId) return;
    if (card.isAnimatic && !onCompileDraftAnimatic) return;
    setBusyCardId(card.id);
    setNotice(null);
    try {
      const res = card.isAnimatic
        ? await onCompileDraftAnimatic!()
        : await onExportDeliverable(card.format!);
      const errMsg = res?.error || res?.result?.error;
      if (res?.ok === false || res?.result?.ok === false) {
        setNotice({ tone: 'err', text: errMsg || `${card.title}导出失败` });
      } else {
        const noteText = res?.result?.note || res?.note || `${card.title}已生成并写入本地输出目录`;
        setNotice({ tone: 'ok', text: noteText });
        await onRefresh().catch(() => {});
      }
    } catch (err) {
      setNotice({ tone: 'err', text: (err as Error).message || `${card.title}导出失败` });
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
      setNotice({ tone: 'err', text: (err as Error).message || '打开本地目录失败' });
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
      setNotice({ tone: 'err', text: (err as Error).message || `删除「${rec.fileName}」失败` });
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
            <h1 className="stage-title">导出与交付管理</h1>
            <span className="runtime-pill mono">
              {projectTitle} · {episodeCode} · {shotCount} 镜 / {nodeCount} 节点
            </span>
          </div>
          <p
            className="stage-subtitle mono"
            title={exportsDir || '尚未设置输出目录'}
            style={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              maxWidth: '100%',
            }}
          >
            输出目录：{exportsDir || '本地工程 exports/'}
          </p>
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexShrink: 0 }}>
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
            打开输出文件夹
          </button>
          <button
            type="button"
            className="btn"
            disabled={loading || refreshing}
            onClick={() => void handleRefresh()}
          >
            <RefreshCw size={13} className={loading || refreshing ? 'studio-spin' : undefined} />
            刷新清单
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

        {/* 6 Crisp 1-Click Export Cards */}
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
                    {isBusy ? '生成中…' : card.badge}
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
                    {card.title}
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
                    {card.description}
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
