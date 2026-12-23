import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  AudioLines,
  Check,
  FileSpreadsheet,
  FileText,
  Film,
  Folder,
  FolderOpen,
  FolderPlus,
  Globe,
  HardDrive,
  Image as ImageIcon,
  Layers,
  Link2,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Subtitles,
  Trash2,
  Unlink,
  Upload,
  WifiOff,
  X,
} from 'lucide-react';
import { AppleSelect } from './AppleSelect';

export type MediaPoolScope = 'project' | 'shared';

export interface MediaPoolFolder {
  id: string;
  projectId: string;
  label: string;
  rootPath: string;
  online: boolean;
  fileCount: number;
  totalBytes: number;
  lastScannedAt?: string;
  scope?: MediaPoolScope;
}

export interface MediaPoolItem {
  id: string;
  projectId: string;
  folderId: string;
  relPath: string;
  absPath: string;
  name: string;
  ext: string;
  kind: 'video' | 'image' | 'audio' | 'script' | 'subtitle' | 'spreadsheet' | 'other';
  sizeBytes: number;
  mtimeMs: number;
  durationSec?: number | null;
  width?: number | null;
  height?: number | null;
  codec?: string | null;
  thumbUrl?: string | null;
  streamUrl: string;
  online: boolean;
  scope?: MediaPoolScope;
}

export interface MediaPoolPanelProps {
  mode: 'full' | 'drawer';
  folders: MediaPoolFolder[];
  items: MediaPoolItem[];
  loading?: boolean;
  onRefresh: () => Promise<void>;
  onMountFolder: (folderPath: string, label?: string) => Promise<void>;
  onUnmountFolder: (folderId: string) => Promise<void>;
  onRescanFolder: (folderId: string) => Promise<void>;
  onCheckOnline: () => Promise<void>;
  onRelinkFolder: (folderId: string, newFolderPath: string) => Promise<void>;
  onStreamUploadFiles: (files: File[]) => Promise<void>;
  onAddItemsToCanvas: (items: MediaPoolItem[]) => Promise<void>;
  onImportItemsAsAssets: (items: MediaPoolItem[]) => Promise<void>;
  onImportDocumentItem: (item: MediaPoolItem) => Promise<void>;
}

type ScopeFilter = 'all' | MediaPoolScope;

type CategoryFilter =
  | 'all'
  | 'video'
  | 'image'
  | 'audio'
  | 'script'
  | 'subtitle_sheet'
  | 'offline';

const SHARED_LABEL_PREFIX = '[共享]';

const WAVE_BAR_HEIGHTS = [16, 30, 22, 38, 28, 42, 18, 34, 26, 40, 20, 32, 24, 14];

const MOUNT_PATH_EXAMPLES = [
  { path: 'D:\\影视素材\\EP01', label: 'EP01 实拍素材' },
  { path: 'E:\\素材库\\分镜参考', label: '分镜参考图' },
  { path: 'D:\\剧本文档\\第一季', label: '剧本文档库' },
];

function getFolderScope(folder?: MediaPoolFolder): MediaPoolScope {
  if (!folder) return 'project';
  if (folder.scope === 'shared') return 'shared';
  if (folder.scope === 'project') return 'project';
  const trimmed = (folder.label || '').trim();
  if (
    trimmed.startsWith(SHARED_LABEL_PREFIX) ||
    trimmed.startsWith('【共享】') ||
    trimmed.toLowerCase().startsWith('[shared]')
  ) {
    return 'shared';
  }
  return 'project';
}

function getItemScope(
  item: MediaPoolItem,
  folderMap: Map<string, MediaPoolFolder>,
): MediaPoolScope {
  if (item.scope === 'shared' || item.scope === 'project') return item.scope;
  return getFolderScope(folderMap.get(item.folderId));
}

function stripSharedPrefix(label: string): string {
  const trimmed = (label || '').trim();
  if (trimmed.startsWith(SHARED_LABEL_PREFIX)) {
    return trimmed.slice(SHARED_LABEL_PREFIX.length).trim() || trimmed;
  }
  if (trimmed.startsWith('【共享】')) {
    return trimmed.slice('【共享】'.length).trim() || trimmed;
  }
  if (trimmed.toLowerCase().startsWith('[shared]')) {
    return trimmed.slice('[shared]'.length).trim() || trimmed;
  }
  return trimmed;
}

function inferFolderBasename(folderPath: string): string {
  const normalized = folderPath.replace(/[\\/]+$/, '');
  const parts = normalized.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || normalized;
}

const DOCUMENT_EXTS = new Set([
  'docx',
  'doc',
  'pdf',
  'fountain',
  'fdx',
  'md',
  'txt',
  'srt',
  'vtt',
  'ass',
  'xlsx',
  'xls',
  'csv',
]);

function normalizeExt(ext: string, name: string): string {
  const cleaned = (ext || '').replace(/^\./, '').trim().toLowerCase();
  if (cleaned) return cleaned;
  const idx = name.lastIndexOf('.');
  return idx >= 0 ? name.slice(idx + 1).toLowerCase() : '';
}

function isDocumentItem(item: MediaPoolItem): boolean {
  if (item.kind === 'script' || item.kind === 'subtitle' || item.kind === 'spreadsheet') {
    return true;
  }
  const ext = normalizeExt(item.ext, item.name);
  return DOCUMENT_EXTS.has(ext);
}

function getFormatBadge(item: MediaPoolItem): string {
  const ext = normalizeExt(item.ext, item.name);
  if (ext) return ext.toUpperCase();
  if (item.kind === 'video') return 'VIDEO';
  if (item.kind === 'image') return 'IMAGE';
  if (item.kind === 'audio') return 'AUDIO';
  if (item.kind === 'script') return 'SCRIPT';
  if (item.kind === 'subtitle') return 'SRT';
  if (item.kind === 'spreadsheet') return 'SHEET';
  return 'FILE';
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  if (idx === 0) return `${Math.round(val)} B`;
  const digits = val >= 100 ? 0 : val >= 10 ? 1 : 2;
  return `${val.toFixed(digits)} ${units[idx]}`;
}

function formatDuration(sec?: number | null): string | null {
  if (sec == null || !Number.isFinite(sec) || sec <= 0) return null;
  const total = Math.round(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

function formatResolution(width?: number | null, height?: number | null): string | null {
  if (!width || !height || width <= 0 || height <= 0) return null;
  return `${width}×${height}`;
}

function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim()) return err.message;
  if (typeof err === 'string' && err.trim()) return err;
  return fallback;
}

export const MediaPoolPanel: React.FC<MediaPoolPanelProps> = ({
  mode,
  folders,
  items,
  loading = false,
  onRefresh,
  onMountFolder,
  onUnmountFolder,
  onRescanFolder,
  onCheckOnline,
  onRelinkFolder,
  onStreamUploadFiles,
  onAddItemsToCanvas,
  onImportItemsAsAssets,
  onImportDocumentItem,
}) => {
  const [query, setQuery] = useState('');
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>('all');
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [activeFolderId, setActiveFolderId] = useState<string>('all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [brokenThumbs, setBrokenThumbs] = useState<Record<string, true>>({});

  // Action busy states
  const [refreshing, setRefreshing] = useState(false);
  const [checkingOnline, setCheckingOnline] = useState(false);
  const [busyFolderId, setBusyFolderId] = useState<string | null>(null);
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [batchBusy, setBatchBusy] = useState<'canvas' | 'assets' | null>(null);
  const [uploadingInfo, setUploadingInfo] = useState<{
    count: number;
    totalBytes: number;
  } | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const dragDepthRef = useRef(0);

  // Notice toast inside panel
  const [notice, setNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  // Modals
  const [mountModalOpen, setMountModalOpen] = useState(false);
  const [mountPath, setMountPath] = useState('');
  const [mountLabel, setMountLabel] = useState('');
  const [mountScope, setMountScope] = useState<MediaPoolScope>('project');
  const [mountBusy, setMountBusy] = useState(false);
  const [mountError, setMountError] = useState<string | null>(null);

  const [relinkFolderId, setRelinkFolderId] = useState<string | null>(null);
  const [relinkPath, setRelinkPath] = useState('');
  const [relinkBusy, setRelinkBusy] = useState(false);
  const [relinkError, setRelinkError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mountInputRef = useRef<HTMLInputElement | null>(null);
  const relinkInputRef = useRef<HTMLInputElement | null>(null);

  const showNotice = useCallback((tone: 'ok' | 'err', text: string) => {
    setNotice({ tone, text });
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setNotice(null);
      noticeTimerRef.current = null;
    }, 3600);
  }, []);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  // Keep selectedIds synced with available items
  useEffect(() => {
    if (selectedIds.length === 0) return;
    const valid = new Set(items.map((it) => it.id));
    setSelectedIds((prev) => {
      const next = prev.filter((id) => valid.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [items, selectedIds.length]);

  // Reset activeFolderId if folder was unmounted
  useEffect(() => {
    if (activeFolderId !== 'all' && !folders.some((f) => f.id === activeFolderId)) {
      setActiveFolderId('all');
    }
  }, [activeFolderId, folders]);

  // Escape dismissal for modals
  useEffect(() => {
    if (!mountModalOpen && !relinkFolderId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (relinkFolderId && !relinkBusy) {
          setRelinkFolderId(null);
          setRelinkError(null);
        } else if (mountModalOpen && !mountBusy) {
          setMountModalOpen(false);
          setMountError(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mountModalOpen, mountBusy, relinkFolderId, relinkBusy]);

  // Auto-focus modal input
  useEffect(() => {
    if (mountModalOpen) {
      window.setTimeout(() => mountInputRef.current?.focus(), 30);
    }
  }, [mountModalOpen]);

  useEffect(() => {
    if (relinkFolderId) {
      window.setTimeout(() => relinkInputRef.current?.focus(), 30);
    }
  }, [relinkFolderId]);

  const folderMap = useMemo(() => {
    const map = new Map<string, MediaPoolFolder>();
    for (const f of folders) map.set(f.id, f);
    return map;
  }, [folders]);

  const visibleFolders = useMemo(() => {
    if (scopeFilter === 'all') return folders;
    return folders.filter((f) => getFolderScope(f) === scopeFilter);
  }, [folders, scopeFilter]);

  useEffect(() => {
    if (activeFolderId !== 'all' && !visibleFolders.some((f) => f.id === activeFolderId)) {
      setActiveFolderId('all');
    }
  }, [activeFolderId, visibleFolders]);

  const scopeCounts = useMemo(() => {
    let project = 0;
    let shared = 0;
    for (const it of items) {
      if (getItemScope(it, folderMap) === 'shared') shared += 1;
      else project += 1;
    }
    return { all: items.length, project, shared };
  }, [items, folderMap]);

  const offlineFolders = useMemo(() => folders.filter((f) => !f.online), [folders]);
  const offlineItemsCount = useMemo(() => items.filter((it) => !it.online).length, [items]);
  const hasOffline = offlineFolders.length > 0 || offlineItemsCount > 0;

  const totalBytesAll = useMemo(() => {
    const fromFolders = folders.reduce((acc, f) => acc + (f.totalBytes || 0), 0);
    if (fromFolders > 0) return fromFolders;
    return items.reduce((acc, it) => acc + (it.sizeBytes || 0), 0);
  }, [folders, items]);

  // Items scoped by scopeFilter + active folder (for category counts)
  const scopeFilteredItems = useMemo(() => {
    if (scopeFilter === 'all') return items;
    return items.filter((it) => getItemScope(it, folderMap) === scopeFilter);
  }, [items, scopeFilter, folderMap]);

  const folderScopedItems = useMemo(() => {
    if (activeFolderId === 'all') return scopeFilteredItems;
    return scopeFilteredItems.filter((it) => it.folderId === activeFolderId);
  }, [scopeFilteredItems, activeFolderId]);

  const categoryCounts = useMemo(() => {
    const counts: Record<CategoryFilter, number> = {
      all: folderScopedItems.length,
      video: 0,
      image: 0,
      audio: 0,
      script: 0,
      subtitle_sheet: 0,
      offline: 0,
    };
    for (const it of folderScopedItems) {
      if (it.kind === 'video') counts.video += 1;
      else if (it.kind === 'image') counts.image += 1;
      else if (it.kind === 'audio') counts.audio += 1;
      else if (it.kind === 'script') counts.script += 1;
      else if (it.kind === 'subtitle' || it.kind === 'spreadsheet') counts.subtitle_sheet += 1;
      if (!it.online) counts.offline += 1;
    }
    return counts;
  }, [folderScopedItems]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return folderScopedItems.filter((it) => {
      if (category === 'video' && it.kind !== 'video') return false;
      if (category === 'image' && it.kind !== 'image') return false;
      if (category === 'audio' && it.kind !== 'audio') return false;
      if (category === 'script' && it.kind !== 'script') return false;
      if (
        category === 'subtitle_sheet' &&
        it.kind !== 'subtitle' &&
        it.kind !== 'spreadsheet'
      ) {
        return false;
      }
      if (category === 'offline' && it.online) return false;

      if (!q) return true;
      const folder = folderMap.get(it.folderId);
      return (
        it.name.toLowerCase().includes(q) ||
        it.relPath.toLowerCase().includes(q) ||
        it.ext.toLowerCase().includes(q) ||
        (it.codec || '').toLowerCase().includes(q) ||
        (folder?.label || '').toLowerCase().includes(q)
      );
    });
  }, [folderScopedItems, category, query, folderMap]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedItems = useMemo(
    () => items.filter((it) => selectedSet.has(it.id)),
    [items, selectedSet],
  );

  const openMountModal = useCallback(() => {
    setMountPath('');
    setMountLabel('');
    setMountScope(scopeFilter === 'shared' ? 'shared' : 'project');
    setMountError(null);
    setMountModalOpen(true);
  }, [scopeFilter]);

  const openRelinkModal = useCallback(
    (targetFolderId?: string) => {
      const target =
        (targetFolderId ? folderMap.get(targetFolderId) : undefined) ||
        offlineFolders[0] ||
        folders[0];
      if (!target) {
        openMountModal();
        return;
      }
      setRelinkFolderId(target.id);
      setRelinkPath(target.rootPath);
      setRelinkError(null);
    },
    [folderMap, offlineFolders, folders, openMountModal],
  );

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await onRefresh();
    } catch (err) {
      showNotice('err', getErrorMessage(err, '刷新素材列表失败'));
    } finally {
      setRefreshing(false);
    }
  };

  const handleCheckOnline = async () => {
    if (checkingOnline) return;
    setCheckingOnline(true);
    try {
      await onCheckOnline();
      showNotice('ok', '已完成本地目录在线状态与断链检测');
    } catch (err) {
      showNotice('err', getErrorMessage(err, '断链检测失败'));
    } finally {
      setCheckingOnline(false);
    }
  };

  const handleRescan = async (folderId: string) => {
    if (busyFolderId) return;
    setBusyFolderId(folderId);
    try {
      await onRescanFolder(folderId);
      showNotice('ok', '目录重新扫描完成');
    } catch (err) {
      showNotice('err', getErrorMessage(err, '重新扫描目录失败'));
    } finally {
      setBusyFolderId(null);
    }
  };

  const handleUnmount = async (folder: MediaPoolFolder) => {
    if (busyFolderId) return;
    setBusyFolderId(folder.id);
    try {
      await onUnmountFolder(folder.id);
      showNotice('ok', `已解除挂载：${folder.label}`);
    } catch (err) {
      showNotice('err', getErrorMessage(err, '解除挂载失败'));
    } finally {
      setBusyFolderId(null);
    }
  };

  const handleStreamUpload = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList).filter((f) => f && f.name);
    if (files.length === 0 || uploadingInfo) return;
    const totalBytes = files.reduce((acc, f) => acc + (f.size || 0), 0);
    setUploadingInfo({ count: files.length, totalBytes });
    try {
      await onStreamUploadFiles(files);
      showNotice('ok', `已上传 ${files.length} 个文件（${formatBytes(totalBytes)}）`);
    } catch (err) {
      showNotice('err', getErrorMessage(err, '上传文件失败'));
    } finally {
      setUploadingInfo(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleMountSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedPath = mountPath.trim();
    if (!cleanedPath) {
      setMountError('请输入本地目录的绝对路径');
      return;
    }
    const rawLabel = stripSharedPrefix(mountLabel);
    const finalLabel =
      mountScope === 'shared'
        ? `${SHARED_LABEL_PREFIX} ${rawLabel || inferFolderBasename(cleanedPath)}`
        : rawLabel || undefined;

    setMountBusy(true);
    setMountError(null);
    try {
      await onMountFolder(cleanedPath, finalLabel);
      setMountModalOpen(false);
      showNotice('ok', `已挂载本地目录：${finalLabel || cleanedPath}`);
    } catch (err) {
      setMountError(getErrorMessage(err, '挂载本地目录失败，请确认路径存在且可读'));
    } finally {
      setMountBusy(false);
    }
  };

  const handleRelinkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!relinkFolderId) return;
    const cleanedPath = relinkPath.trim();
    if (!cleanedPath) {
      setRelinkError('请输入迁移后的新目录绝对路径');
      return;
    }
    setRelinkBusy(true);
    setRelinkError(null);
    try {
      await onRelinkFolder(relinkFolderId, cleanedPath);
      setRelinkFolderId(null);
      showNotice('ok', '离线目录路径已重连');
    } catch (err) {
      setRelinkError(getErrorMessage(err, '重连路径失败，请检查新路径是否存在'));
    } finally {
      setRelinkBusy(false);
    }
  };

  const toggleSelectItem = (itemId: string) => {
    setSelectedIds((prev) =>
      prev.includes(itemId) ? prev.filter((id) => id !== itemId) : [...prev, itemId],
    );
  };

  const toggleSelectAllVisible = () => {
    const visibleOnlineIds = filteredItems.filter((it) => it.online).map((it) => it.id);
    if (visibleOnlineIds.length === 0) return;
    const allSelected = visibleOnlineIds.every((id) => selectedSet.has(id));
    if (allSelected) {
      setSelectedIds((prev) => prev.filter((id) => !visibleOnlineIds.includes(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...visibleOnlineIds])));
    }
  };

  const handleSingleAddToCanvas = async (item: MediaPoolItem) => {
    if (busyItemId || !item.online) return;
    setBusyItemId(item.id);
    try {
      await onAddItemsToCanvas([item]);
      showNotice('ok', `已加入导演画布：${item.name}`);
    } catch (err) {
      showNotice('err', getErrorMessage(err, '加入画布失败'));
    } finally {
      setBusyItemId(null);
    }
  };

  const handleSingleImportAsset = async (item: MediaPoolItem) => {
    if (busyItemId || !item.online) return;
    setBusyItemId(item.id);
    try {
      await onImportItemsAsAssets([item]);
      showNotice('ok', `已转入资产库：${item.name}`);
    } catch (err) {
      showNotice('err', getErrorMessage(err, '转入资产库失败'));
    } finally {
      setBusyItemId(null);
    }
  };

  const handleImportDocument = async (item: MediaPoolItem) => {
    if (busyItemId || !item.online) return;
    setBusyItemId(item.id);
    try {
      await onImportDocumentItem(item);
      showNotice('ok', `已解析导入文档：${item.name}`);
    } catch (err) {
      showNotice('err', getErrorMessage(err, '解析导入文档失败'));
    } finally {
      setBusyItemId(null);
    }
  };

  const handleBatchAddToCanvas = async () => {
    const targets = selectedItems.filter((it) => it.online);
    if (targets.length === 0 || batchBusy) return;
    setBatchBusy('canvas');
    try {
      await onAddItemsToCanvas(targets);
      setSelectedIds([]);
      showNotice('ok', `已批量加入画布（${targets.length} 项）`);
    } catch (err) {
      showNotice('err', getErrorMessage(err, '批量加入画布失败'));
    } finally {
      setBatchBusy(null);
    }
  };

  const handleBatchImportAssets = async () => {
    const targets = selectedItems.filter((it) => it.online);
    if (targets.length === 0 || batchBusy) return;
    setBatchBusy('assets');
    try {
      await onImportItemsAsAssets(targets);
      setSelectedIds([]);
      showNotice('ok', `已批量转入资产库（${targets.length} 项）`);
    } catch (err) {
      showNotice('err', getErrorMessage(err, '批量转入资产库失败'));
    } finally {
      setBatchBusy(null);
    }
  };

  // Drag & drop handlers for GB-scale streaming upload
  const handleDragEnter = (e: React.DragEvent) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current += 1;
    setDragActive(true);
  };

  const handleDragOver = (e: React.DragEvent) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setDragActive(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setDragActive(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void handleStreamUpload(e.dataTransfer.files);
    }
  };

  const renderDocIcon = (kind: MediaPoolItem['kind'], size = 16) => {
    if (kind === 'spreadsheet') return <FileSpreadsheet size={size} />;
    if (kind === 'subtitle') return <Subtitles size={size} />;
    return <FileText size={size} />;
  };

  const renderModals = () => {
    const activeRelinkFolder = relinkFolderId ? folderMap.get(relinkFolderId) : undefined;

    return (
      <>
        {mountModalOpen && (
          <div
            className="mp-modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="挂载本地目录"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget && !mountBusy) {
                setMountModalOpen(false);
                setMountError(null);
              }
            }}
          >
            <form className="mp-modal" onSubmit={(e) => void handleMountSubmit(e)}>
              <div className="mp-modal-head">
                <div className="mp-modal-title-wrap">
                  <FolderPlus size={16} color="var(--accent)" />
                  <h3 className="mp-modal-title">挂载本地素材目录</h3>
                </div>
                <button
                  type="button"
                  className="mp-icon-btn"
                  disabled={mountBusy}
                  aria-label="关闭"
                  onClick={() => {
                    setMountModalOpen(false);
                    setMountError(null);
                  }}
                >
                  <X size={15} />
                </button>
              </div>
              <div className="mp-modal-body">
                <div className="mp-field">
                  <span className="mp-field-label">素材归属范围</span>
                  <div className="mp-scope-seg is-full" role="radiogroup" aria-label="素材归属范围">
                    <button
                      type="button"
                      role="radio"
                      aria-checked={mountScope === 'project'}
                      className={`mp-scope-seg-btn${mountScope === 'project' ? ' active' : ''}`}
                      disabled={mountBusy}
                      onClick={() => setMountScope('project')}
                    >
                      <Lock size={12} />
                      本项目独享
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={mountScope === 'shared'}
                      className={`mp-scope-seg-btn is-shared${
                        mountScope === 'shared' ? ' active' : ''
                      }`}
                      disabled={mountBusy}
                      onClick={() => setMountScope('shared')}
                    >
                      <Globe size={12} />
                      系统共享
                    </button>
                  </div>
                  <span className="mp-scope-hint">
                    {mountScope === 'shared'
                      ? '将自动标记为 [共享] 分类，适合音效、公用参考图、通用素材库。'
                      : '仅归类在本项目独享范围内，适合当前剧集的实拍与分镜素材。'}
                  </span>
                </div>
                <div className="mp-field">
                  <label className="mp-field-label" htmlFor="mp-mount-path-input">
                    本地文件夹路径（支持视频、图片、音频、DOCX/PDF/Fountain/SRT/XLSX）
                  </label>
                  <input
                    id="mp-mount-path-input"
                    ref={mountInputRef}
                    type="text"
                    className="mp-input mono"
                    placeholder="例如：D:\影视素材\EP01"
                    value={mountPath}
                    onChange={(e) => setMountPath(e.target.value)}
                    disabled={mountBusy}
                  />
                </div>
                <div className="mp-field">
                  <label className="mp-field-label" htmlFor="mp-mount-label-input">
                    目录别名（可选，默认使用目录名）
                  </label>
                  <input
                    id="mp-mount-label-input"
                    type="text"
                    className="mp-input"
                    placeholder={
                      mountScope === 'shared' ? '例如：通用音效与参考图库' : '例如：EP01 实拍素材'
                    }
                    value={mountLabel}
                    onChange={(e) => setMountLabel(e.target.value)}
                    disabled={mountBusy}
                  />
                </div>
                <div className="mp-examples">
                  <span className="mp-examples-label">常见 Windows 路径示例（点击填入）：</span>
                  <div className="mp-example-chips">
                    {MOUNT_PATH_EXAMPLES.map((ex) => (
                      <button
                        key={ex.path}
                        type="button"
                        className="mp-example-chip mono"
                        disabled={mountBusy}
                        onClick={() => {
                          setMountPath(ex.path);
                          if (!mountLabel.trim()) setMountLabel(ex.label);
                        }}
                      >
                        {ex.path}
                      </button>
                    ))}
                  </div>
                </div>
                {mountError && <div className="mp-modal-error">{mountError}</div>}
              </div>
              <div className="mp-modal-foot">
                <button
                  type="button"
                  className="btn"
                  disabled={mountBusy}
                  onClick={() => {
                    setMountModalOpen(false);
                    setMountError(null);
                  }}
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={mountBusy || !mountPath.trim()}
                >
                  {mountBusy ? <Loader2 size={13} className="mp-spin" /> : <FolderPlus size={13} />}
                  {mountBusy ? '扫描挂载中…' : '确认挂载'}
                </button>
              </div>
            </form>
          </div>
        )}

        {relinkFolderId && (
          <div
            className="mp-modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="重连路径"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget && !relinkBusy) {
                setRelinkFolderId(null);
                setRelinkError(null);
              }
            }}
          >
            <form className="mp-modal" onSubmit={(e) => void handleRelinkSubmit(e)}>
              <div className="mp-modal-head">
                <div className="mp-modal-title-wrap">
                  <Link2 size={16} color="var(--danger)" />
                  <h3 className="mp-modal-title">重连离线目录路径</h3>
                </div>
                <button
                  type="button"
                  className="mp-icon-btn"
                  disabled={relinkBusy}
                  aria-label="关闭"
                  onClick={() => {
                    setRelinkFolderId(null);
                    setRelinkError(null);
                  }}
                >
                  <X size={15} />
                </button>
              </div>
              <div className="mp-modal-body">
                {folders.length > 1 && (
                  <div className="mp-field">
                    <label className="mp-field-label" htmlFor="mp-relink-folder-select">
                      选择要重连的目录
                    </label>
                    <AppleSelect
                      id="mp-relink-folder-select"
                      className="mp-select"
                      value={relinkFolderId}
                      disabled={relinkBusy}
                      onChange={(nextId) => {
                        setRelinkFolderId(nextId);
                        const nextFolder = folderMap.get(nextId);
                        if (nextFolder) setRelinkPath(nextFolder.rootPath);
                        setRelinkError(null);
                      }}
                    >
                      {folders.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.online ? '● ' : '✕ [离线] '}
                          {f.label} ({f.rootPath})
                        </option>
                      ))}
                    </AppleSelect>
                  </div>
                )}

                {activeRelinkFolder && (
                  <div className="mp-field">
                    <span className="mp-field-label">原挂载路径</span>
                    <div
                      className="mono"
                      style={{
                        fontSize: 11.5,
                        color: 'var(--ink-secondary)',
                        padding: '7px 10px',
                        borderRadius: 8,
                        background: 'var(--bg-subtle)',
                        wordBreak: 'break-all',
                      }}
                    >
                      {activeRelinkFolder.rootPath}
                    </div>
                  </div>
                )}

                <div className="mp-field">
                  <label className="mp-field-label" htmlFor="mp-relink-path-input">
                    迁移后的新目录路径
                  </label>
                  <input
                    id="mp-relink-path-input"
                    ref={relinkInputRef}
                    type="text"
                    className="mp-input mono"
                    placeholder="例如：F:\新硬盘\影视素材\EP01"
                    value={relinkPath}
                    onChange={(e) => setRelinkPath(e.target.value)}
                    disabled={relinkBusy}
                  />
                </div>
                <div className="mp-examples">
                  <span className="mp-examples-label">路径示例：</span>
                  <div className="mp-example-chips">
                    {MOUNT_PATH_EXAMPLES.map((ex) => (
                      <button
                        key={ex.path}
                        type="button"
                        className="mp-example-chip mono"
                        disabled={relinkBusy}
                        onClick={() => setRelinkPath(ex.path)}
                      >
                        {ex.path}
                      </button>
                    ))}
                  </div>
                </div>
                {relinkError && <div className="mp-modal-error">{relinkError}</div>}
              </div>
              <div className="mp-modal-foot">
                <button
                  type="button"
                  className="btn"
                  disabled={relinkBusy}
                  onClick={() => {
                    setRelinkFolderId(null);
                    setRelinkError(null);
                  }}
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={relinkBusy || !relinkPath.trim()}
                >
                  {relinkBusy ? <Loader2 size={13} className="mp-spin" /> : <Link2 size={13} />}
                  {relinkBusy ? '重连校验中…' : '立即重连'}
                </button>
              </div>
            </form>
          </div>
        )}
      </>
    );
  };

  // Hidden shared streaming upload input
  const hiddenFileInput = (
    <input
      ref={fileInputRef}
      type="file"
      multiple
      style={{ display: 'none' }}
      onChange={(e) => {
        if (e.target.files && e.target.files.length > 0) {
          void handleStreamUpload(e.target.files);
        }
      }}
    />
  );

  // =========================================================================
  // COMPACT CANVAS DRAWER MODE
  // =========================================================================
  if (mode === 'drawer') {
    const drawerFilters: Array<{ id: CategoryFilter; label: string }> = [
      { id: 'all', label: `全部 ${categoryCounts.all}` },
      { id: 'video', label: `视频 ${categoryCounts.video}` },
      { id: 'image', label: `图片 ${categoryCounts.image}` },
      { id: 'audio', label: `音频 ${categoryCounts.audio}` },
      { id: 'script', label: `剧本 ${categoryCounts.script}` },
      { id: 'subtitle_sheet', label: `字幕/表 ${categoryCounts.subtitle_sheet}` },
      ...(categoryCounts.offline > 0
        ? [{ id: 'offline' as CategoryFilter, label: `离线 ${categoryCounts.offline}` }]
        : []),
    ];

    return (
      <div
        className="mp-drawer"
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        {hiddenFileInput}

        <div className="mp-drawer-controls">
          <div className="mp-drawer-quick-row">
            <button
              type="button"
              className="mp-drawer-quick-btn"
              disabled={Boolean(uploadingInfo)}
              onClick={() => fileInputRef.current?.click()}
              title="批量上传大文件"
            >
              {uploadingInfo ? <Loader2 size={12} className="mp-spin" /> : <Upload size={12} />}
              + 传大文件
            </button>
            <button
              type="button"
              className="mp-drawer-quick-btn"
              onClick={openMountModal}
              title="挂载本地素材文件夹"
            >
              <FolderPlus size={12} />
              + 挂目录
            </button>
          </div>

          <div className="mp-drawer-scope-row" role="tablist" aria-label="素材范围筛选">
            <button
              type="button"
              role="tab"
              aria-selected={scopeFilter === 'all'}
              className={`mp-drawer-scope-btn${scopeFilter === 'all' ? ' active' : ''}`}
              onClick={() => setScopeFilter('all')}
            >
              全部素材
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={scopeFilter === 'project'}
              className={`mp-drawer-scope-btn${scopeFilter === 'project' ? ' active' : ''}`}
              onClick={() => setScopeFilter('project')}
            >
              <Lock size={10} />
              本项目
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={scopeFilter === 'shared'}
              className={`mp-drawer-scope-btn${scopeFilter === 'shared' ? ' active' : ''}`}
              onClick={() => setScopeFilter('shared')}
            >
              <Globe size={10} />
              系统共享
            </button>
          </div>

          <div className="mp-drawer-search">
            <span className="mp-search-icon">
              <Search size={12} />
            </span>
            <input
              type="text"
              className="mp-search-input"
              placeholder="搜素材、格式、编码…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button
                type="button"
                className="mp-search-clear"
                aria-label="清除搜索"
                onClick={() => setQuery('')}
              >
                <X size={11} />
              </button>
            )}
          </div>

          <div className="mp-drawer-pills">
            {drawerFilters.map((pill) => (
              <button
                key={pill.id}
                type="button"
                className={`mp-drawer-pill${category === pill.id ? ' active' : ''}${
                  pill.id === 'offline' ? ' is-offline' : ''
                }`}
                onClick={() => setCategory(pill.id)}
              >
                {pill.label}
              </button>
            ))}
          </div>
        </div>

        {uploadingInfo && (
          <div className="mp-upload-banner" style={{ margin: '6px 10px 0', padding: '7px 9px' }}>
            <div className="mp-upload-banner-head">
              <span className="mp-upload-banner-left" style={{ fontSize: 11 }}>
                <Loader2 size={12} className="mp-spin" />
                正在上传 {uploadingInfo.count} 个文件 ({formatBytes(uploadingInfo.totalBytes)})
              </span>
            </div>
            <div className="mp-upload-track">
              <div className="mp-upload-bar" />
            </div>
          </div>
        )}

        {hasOffline && (
          <div className="mp-drawer-offline-strip">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <WifiOff size={12} />
              素材离线 ({offlineFolders.length || offlineItemsCount})
            </span>
            <button
              type="button"
              className="btn btn-sm"
              style={{ height: 22, padding: '0 7px', fontSize: 10.5 }}
              onClick={() => openRelinkModal()}
            >
              重连路径
            </button>
          </div>
        )}

        {notice && (
          <div
            className={`mp-notice-banner ${notice.tone === 'ok' ? 'is-ok' : 'is-err'}`}
            style={{ margin: '6px 10px 0', padding: '6px 9px', fontSize: 11 }}
          >
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {notice.text}
            </span>
            <button
              type="button"
              className="mp-icon-btn"
              style={{ width: 18, height: 18 }}
              onClick={() => setNotice(null)}
            >
              <X size={11} />
            </button>
          </div>
        )}

        <div className="mp-drawer-list">
          {loading && items.length === 0 ? (
            <div className="mp-drawer-empty">
              <Loader2 size={18} className="mp-spin" />
              <span>正在读取本地素材…</span>
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="mp-drawer-empty">
              <HardDrive size={20} opacity={0.45} />
              <span>{items.length === 0 ? '尚未挂载或上传本地素材' : '没有匹配的素材'}</span>
              {query || category !== 'all' || scopeFilter !== 'all' ? (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    setQuery('');
                    setCategory('all');
                    setScopeFilter('all');
                  }}
                >
                  清除筛选
                </button>
              ) : null}
            </div>
          ) : (
            filteredItems.map((item) => {
              const isDoc = isDocumentItem(item);
              const dur = formatDuration(item.durationSec);
              const res = formatResolution(item.width, item.height);
              const thumbSrc =
                !brokenThumbs[item.id] &&
                (item.thumbUrl || (item.kind === 'image' ? item.streamUrl : null));
              const isBusy = busyItemId === item.id;

              return (
                <button
                  key={item.id}
                  type="button"
                  className={`mp-drawer-item${!item.online ? ' is-offline' : ''}`}
                  disabled={isBusy}
                  title={
                    !item.online
                      ? `${item.name}（素材离线，点击重连路径）`
                      : isDoc
                        ? `点击解析导入：${item.name}`
                        : `点击加入导演画布：${item.name}`
                  }
                  onClick={() => {
                    if (!item.online) {
                      openRelinkModal(item.folderId);
                      return;
                    }
                    if (isDoc) {
                      void handleImportDocument(item);
                    } else {
                      void handleSingleAddToCanvas(item);
                    }
                  }}
                >
                  <div
                    className={`mp-drawer-thumb${
                      item.kind === 'audio' || isDoc ? ' is-soft' : ''
                    }`}
                  >
                    {thumbSrc ? (
                      <img
                        src={thumbSrc}
                        alt={item.name}
                        loading="lazy"
                        onError={() =>
                          setBrokenThumbs((prev) => ({ ...prev, [item.id]: true }))
                        }
                      />
                    ) : item.kind === 'audio' ? (
                      <AudioLines size={16} color="var(--accent)" />
                    ) : isDoc ? (
                      renderDocIcon(item.kind, 16)
                    ) : item.kind === 'video' ? (
                      <Film size={16} />
                    ) : (
                      <ImageIcon size={16} />
                    )}
                    {!item.online && (
                      <div className="mp-drawer-thumb-offline">
                        <WifiOff size={13} />
                      </div>
                    )}
                  </div>

                  <div className="mp-drawer-info">
                    <div className="mp-drawer-name">{item.name}</div>
                    <div className="mp-drawer-sub">
                      {!item.online ? (
                        <span className="mp-drawer-offline-badge">素材离线</span>
                      ) : (
                        <>
                          <span>{getFormatBadge(item)}</span>
                          {dur && <span>· {dur}</span>}
                          {res && <span>· {res}</span>}
                          <span>· {formatBytes(item.sizeBytes)}</span>
                        </>
                      )}
                    </div>
                  </div>

                  <span className="mp-drawer-cta">
                    {isBusy ? (
                      <Loader2 size={12} className="mp-spin" />
                    ) : !item.online ? (
                      <Link2 size={12} color="var(--danger)" />
                    ) : isDoc ? (
                      <Sparkles size={12} />
                    ) : (
                      <Plus size={12} />
                    )}
                  </span>
                </button>
              );
            })
          )}
        </div>

        {dragActive && (
          <div className="mp-drop-overlay" style={{ inset: 6 }}>
            <Upload size={22} />
            <div className="mp-drop-overlay-title" style={{ fontSize: 13 }}>
              松开批量上传大文件
            </div>
            <div className="mp-drop-overlay-sub" style={{ fontSize: 11 }}>
              支持视频、图片、音频与剧本文档
            </div>
          </div>
        )}

        {renderModals()}
      </div>
    );
  }

  // =========================================================================
  // FULL WORKSPACE MODE (DaVinci Resolve Media Pool + macOS Finder)
  // =========================================================================
  const fullCategoryPills: Array<{ id: CategoryFilter; label: string; count: number }> = [
    { id: 'all', label: '全部', count: categoryCounts.all },
    { id: 'video', label: '视频', count: categoryCounts.video },
    { id: 'image', label: '图片', count: categoryCounts.image },
    { id: 'audio', label: '音频', count: categoryCounts.audio },
    { id: 'script', label: '剧本文档', count: categoryCounts.script },
    { id: 'subtitle_sheet', label: '字幕与表格', count: categoryCounts.subtitle_sheet },
    { id: 'offline', label: '离线', count: categoryCounts.offline },
  ];

  const activeFolder = activeFolderId === 'all' ? null : folderMap.get(activeFolderId) || null;
  const visibleOnlineCount = filteredItems.filter((it) => it.online).length;
  const allVisibleOnlineSelected =
    visibleOnlineCount > 0 &&
    filteredItems.filter((it) => it.online).every((it) => selectedSet.has(it.id));

  return (
    <div
      className="mp-root"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {hiddenFileInput}

      {/* Top Toolbar */}
      <header className="mp-toolbar">
        <div className="mp-toolbar-row">
          <div className="mp-toolbar-title-group">
            <div className="mp-toolbar-icon">
              <HardDrive size={17} />
            </div>
            <div>
              <h1 className="mp-toolbar-title">本地素材管理</h1>
              <p className="mp-toolbar-subtitle">
                挂载本机目录或拖拽大文件导入，支持按项目独享与系统共享分类 · {folders.length}{' '}
                个目录 · {items.length} 项素材 · 共 {formatBytes(totalBytesAll)}
              </p>
            </div>
          </div>

          <div className="mp-toolbar-actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={Boolean(uploadingInfo)}
              onClick={() => fileInputRef.current?.click()}
            >
              {uploadingInfo ? <Loader2 size={13} className="mp-spin" /> : <Upload size={13} />}
              批量上传大文件
            </button>
            <button type="button" className="btn" onClick={openMountModal}>
              <FolderPlus size={13} />
              挂载本地目录
            </button>
            <button
              type="button"
              className="btn"
              disabled={checkingOnline}
              onClick={() => void handleCheckOnline()}
            >
              {checkingOnline ? <Loader2 size={13} className="mp-spin" /> : <Link2 size={13} />}
              检查断链
            </button>
            <button
              type="button"
              className="btn"
              disabled={refreshing || loading}
              onClick={() => void handleRefresh()}
            >
              <RefreshCw size={13} className={refreshing || loading ? 'mp-spin' : undefined} />
              刷新
            </button>
          </div>
        </div>

        <div className="mp-filter-row">
          <div className="mp-scope-seg" role="tablist" aria-label="素材归属筛选">
            <button
              type="button"
              role="tab"
              aria-selected={scopeFilter === 'all'}
              className={`mp-scope-seg-btn${scopeFilter === 'all' ? ' active' : ''}`}
              onClick={() => setScopeFilter('all')}
            >
              <span>全部素材</span>
              <span className="mp-scope-seg-count">{scopeCounts.all}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={scopeFilter === 'project'}
              className={`mp-scope-seg-btn${scopeFilter === 'project' ? ' active' : ''}`}
              onClick={() => setScopeFilter('project')}
            >
              <Lock size={11} />
              <span>本项目</span>
              <span className="mp-scope-seg-count">{scopeCounts.project}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={scopeFilter === 'shared'}
              className={`mp-scope-seg-btn is-shared${scopeFilter === 'shared' ? ' active' : ''}`}
              onClick={() => setScopeFilter('shared')}
            >
              <Globe size={11} />
              <span>系统共享</span>
              <span className="mp-scope-seg-count">{scopeCounts.shared}</span>
            </button>
          </div>

          <div className="mp-search-wrap">
            <span className="mp-search-icon">
              <Search size={13} />
            </span>
            <input
              type="text"
              className="mp-search-input"
              placeholder="搜索文件名、子路径、格式、编码…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button
                type="button"
                className="mp-search-clear"
                aria-label="清除搜索"
                onClick={() => setQuery('')}
              >
                <X size={12} />
              </button>
            )}
          </div>

          <div className="mp-pill-strip" role="tablist" aria-label="媒体分类筛选">
            {fullCategoryPills.map((pill) => (
              <button
                key={pill.id}
                type="button"
                role="tab"
                aria-selected={category === pill.id}
                className={`mp-pill${category === pill.id ? ' active' : ''}${
                  pill.id === 'offline' ? ' is-offline' : ''
                }`}
                onClick={() => setCategory(pill.id)}
              >
                <span>{pill.label}</span>
                <span className="mp-pill-count">{pill.count}</span>
              </button>
            ))}
          </div>
        </div>
      </header>

      {/* Banners: Upload Progress / Offline Alert / Action Notice */}
      {(uploadingInfo || hasOffline || notice) && (
        <div className="mp-banner-stack">
          {uploadingInfo && (
            <div className="mp-upload-banner">
              <div className="mp-upload-banner-head">
                <span className="mp-upload-banner-left">
                  <Loader2 size={14} className="mp-spin" />
                  正在上传 {uploadingInfo.count} 个文件（共{' '}
                  {formatBytes(uploadingInfo.totalBytes)}）…
                </span>
                <span className="mono" style={{ fontSize: 11, color: 'var(--ink-secondary)' }}>
                  大文件直传中
                </span>
              </div>
              <div className="mp-upload-track">
                <div className="mp-upload-bar" />
              </div>
            </div>
          )}

          {hasOffline && (
            <div className="mp-offline-banner" role="alert">
              <div className="mp-offline-banner-left">
                <AlertTriangle size={16} style={{ flexShrink: 0 }} />
                <div className="mp-offline-banner-text">
                  <span className="mp-offline-banner-title">
                    检测到 {offlineFolders.length} 个目录 / {offlineItemsCount} 项素材离线
                  </span>
                  <span className="mp-offline-banner-sub">
                    本地硬盘盘符变更或文件夹已移动，点击右侧按钮即可重连路径并保留画布引用。
                  </span>
                </div>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                style={{
                  borderColor: 'var(--danger)',
                  color: 'var(--danger)',
                  background: 'var(--bg-surface)',
                }}
                onClick={() => openRelinkModal(offlineFolders[0]?.id)}
              >
                <Link2 size={12} />
                重连路径
              </button>
            </div>
          )}

          {notice && (
            <div className={`mp-notice-banner ${notice.tone === 'ok' ? 'is-ok' : 'is-err'}`}>
              <span>{notice.text}</span>
              <button
                type="button"
                className="mp-icon-btn"
                aria-label="关闭提示"
                onClick={() => setNotice(null)}
              >
                <X size={13} />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Body: Left Folder Sidebar + Right Media Grid */}
      <div className="mp-body">
        <aside className="mp-sidebar" aria-label="本地目录列表">
          <div className="mp-sidebar-head">
            <span className="mp-sidebar-label">素材目录 ({visibleFolders.length})</span>
            <button
              type="button"
              className="mp-icon-btn"
              title="挂载新的本地目录"
              onClick={openMountModal}
            >
              <Plus size={14} />
            </button>
          </div>

          <div className="mp-sidebar-list">
            {/* All Folders Row */}
            <div
              role="button"
              tabIndex={0}
              className={`mp-bin-item${activeFolderId === 'all' ? ' active' : ''}`}
              onClick={() => setActiveFolderId('all')}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setActiveFolderId('all');
                }
              }}
            >
              <div className="mp-bin-top">
                <div className="mp-bin-name-wrap">
                  <FolderOpen size={14} color="var(--accent)" style={{ flexShrink: 0 }} />
                  <span className="mp-bin-name">
                    {scopeFilter === 'shared'
                      ? '全部共享目录'
                      : scopeFilter === 'project'
                        ? '全部本项目目录'
                        : '全部素材目录'}
                  </span>
                </div>
              </div>
              <div className="mp-bin-meta">
                <span>{scopeFilteredItems.length} 个文件</span>
                <span className="mono">
                  {formatBytes(
                    scopeFilter === 'all'
                      ? totalBytesAll
                      : scopeFilteredItems.reduce((acc, it) => acc + (it.sizeBytes || 0), 0),
                  )}
                </span>
              </div>
            </div>

            {visibleFolders.length === 0 ? (
              <div className="mp-sidebar-empty">
                <Folder size={20} opacity={0.45} />
                <span>
                  {folders.length === 0
                    ? '还没有挂载本地目录，可按项目独享或系统共享分类管理硬盘素材。'
                    : scopeFilter === 'shared'
                      ? '当前没有系统共享目录，可在挂载目录时选择「系统共享」。'
                      : '当前没有本项目独享目录。'}
                </span>
                <button type="button" className="btn btn-sm" onClick={openMountModal}>
                  <FolderPlus size={12} />
                  挂载本地目录
                </button>
              </div>
            ) : (
              visibleFolders.map((folder) => {
                const isBusy = busyFolderId === folder.id;
                const folderScope = getFolderScope(folder);
                const displayName = stripSharedPrefix(folder.label) || folder.label;
                return (
                  <div
                    key={folder.id}
                    role="button"
                    tabIndex={0}
                    className={`mp-bin-item${activeFolderId === folder.id ? ' active' : ''}${
                      !folder.online ? ' is-offline' : ''
                    }`}
                    onClick={() => setActiveFolderId(folder.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setActiveFolderId(folder.id);
                      }
                    }}
                  >
                    <div className="mp-bin-top">
                      <div className="mp-bin-name-wrap">
                        <span
                          className={`mp-status-dot ${folder.online ? 'online' : 'offline'}`}
                          title={folder.online ? '在线' : '素材离线'}
                        />
                        <span className="mp-bin-name" title={folder.label}>
                          {displayName}
                        </span>
                      </div>

                      <div
                        className="mp-bin-hover-actions"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          className="mp-icon-btn"
                          title="重新扫描"
                          disabled={isBusy}
                          onClick={() => void handleRescan(folder.id)}
                        >
                          <RefreshCw size={12} className={isBusy ? 'mp-spin' : undefined} />
                        </button>
                        <button
                          type="button"
                          className={`mp-icon-btn${!folder.online ? ' is-relink' : ''}`}
                          title="重连路径"
                          disabled={isBusy}
                          onClick={() => openRelinkModal(folder.id)}
                        >
                          <Link2 size={12} />
                        </button>
                        <button
                          type="button"
                          className="mp-icon-btn is-danger"
                          title="解除挂载"
                          disabled={isBusy}
                          onClick={() => void handleUnmount(folder)}
                        >
                          <Unlink size={12} />
                        </button>
                      </div>
                    </div>

                    <div className="mp-bin-path mono" title={folder.rootPath}>
                      {folder.rootPath}
                    </div>

                    <div className="mp-bin-meta">
                      <span>
                        {folder.fileCount} 项 · {formatBytes(folder.totalBytes)}
                      </span>
                      {!folder.online ? (
                        <span className="mp-bin-offline-tag">离线</span>
                      ) : folderScope === 'shared' ? (
                        <span className="scope-badge-shared">
                          <Globe size={9} />
                          共享
                        </span>
                      ) : (
                        <span className="scope-badge-project">
                          <Lock size={9} />
                          本项目
                        </span>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* Main Media Grid Pane */}
        <section className="mp-main" aria-label="媒体素材网格">
          <div className="mp-main-subbar">
            <div className="mp-main-subbar-left">
              <strong style={{ color: 'var(--ink-primary)' }}>
                {activeFolder
                  ? stripSharedPrefix(activeFolder.label) || activeFolder.label
                  : scopeFilter === 'shared'
                    ? '系统共享素材'
                    : scopeFilter === 'project'
                      ? '本项目独享素材'
                      : '全部素材'}
              </strong>
              {activeFolder &&
                (getFolderScope(activeFolder) === 'shared' ? (
                  <span className="scope-badge-shared">
                    <Globe size={10} />
                    系统共享
                  </span>
                ) : (
                  <span className="scope-badge-project">
                    <Lock size={10} />
                    本项目
                  </span>
                ))}
              <span>
                显示 {filteredItems.length} / {folderScopedItems.length} 项
              </span>
              {activeFolder && (
                <span
                  className="mono"
                  style={{
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    color: 'var(--ink-tertiary)',
                  }}
                >
                  {activeFolder.rootPath}
                </span>
              )}
            </div>
            <div className="mp-main-subbar-right">
              {visibleOnlineCount > 0 && (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={toggleSelectAllVisible}
                >
                  {allVisibleOnlineSelected ? '取消全选当前' : `全选当前 (${visibleOnlineCount})`}
                </button>
              )}
            </div>
          </div>

          <div className="mp-grid-scroll">
            {loading && items.length === 0 ? (
              <div className="mp-empty-state">
                <div className="mp-empty-icon">
                  <Loader2 size={22} className="mp-spin" />
                </div>
                <div className="mp-empty-title">正在读取素材列表…</div>
                <div className="mp-empty-desc">正在同步已挂载目录的缩略图、时长与分辨率信息。</div>
              </div>
            ) : filteredItems.length === 0 ? (
              <div className="mp-empty-state">
                <div className="mp-empty-icon">
                  <FolderOpen size={22} />
                </div>
                <div className="mp-empty-title">
                  {items.length === 0 ? '还没有本地素材' : '当前筛选条件下没有素材'}
                </div>
                <div className="mp-empty-desc">
                  {items.length === 0
                    ? '直接将视频、图片、音频或剧本文档拖入此处上传，或挂载本机目录并按项目/共享分类管理。'
                    : '尝试切换归属范围、左侧素材目录、清除关键词或切换媒体分类。'}
                </div>
                <div className="mp-empty-actions">
                  {items.length === 0 ? (
                    <>
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => fileInputRef.current?.click()}
                      >
                        <Upload size={13} />
                        批量上传大文件
                      </button>
                      <button type="button" className="btn" onClick={openMountModal}>
                        <FolderPlus size={13} />
                        挂载本地目录
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="btn"
                      onClick={() => {
                        setQuery('');
                        setCategory('all');
                        setScopeFilter('all');
                        setActiveFolderId('all');
                      }}
                    >
                      重置所有筛选
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className={`mp-grid${selectedIds.length > 0 ? ' has-selection' : ''}`}>
                {filteredItems.map((item) => {
                  const isSelected = selectedSet.has(item.id);
                  const isDoc = isDocumentItem(item);
                  const dur = formatDuration(item.durationSec);
                  const res = formatResolution(item.width, item.height);
                  const extBadge = getFormatBadge(item);
                  const isBusy = busyItemId === item.id;
                  const thumbSrc =
                    !brokenThumbs[item.id] &&
                    (item.thumbUrl || (item.kind === 'image' ? item.streamUrl : null));

                  return (
                    <article
                      key={item.id}
                      className={`mp-card${isSelected ? ' is-selected' : ''}${
                        !item.online ? ' is-offline' : ''
                      }`}
                    >
                      <div
                        className={`mp-card-thumb${
                          item.kind === 'audio'
                            ? ' is-audio-stage'
                            : isDoc
                              ? ' is-doc-stage'
                              : ''
                        }`}
                        onClick={() => {
                          if (!item.online) {
                            openRelinkModal(item.folderId);
                            return;
                          }
                          toggleSelectItem(item.id);
                        }}
                      >
                        {/* Multi-select checkbox */}
                        {item.online && (
                          <button
                            type="button"
                            className={`mp-card-check${isSelected ? ' checked' : ''}`}
                            aria-label={isSelected ? `取消选中 ${item.name}` : `选中 ${item.name}`}
                            aria-pressed={isSelected}
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleSelectItem(item.id);
                            }}
                          >
                            {isSelected && <Check size={13} strokeWidth={3} />}
                          </button>
                        )}

                        {/* Top-right format / codec pill */}
                        <span className="mp-card-badge-top-right mono">
                          {extBadge}
                          {item.codec ? ` · ${item.codec}` : ''}
                        </span>

                        {/* Stage body by media kind */}
                        {item.kind === 'audio' ? (
                          <div className="mp-audio-stage">
                            <div className="mp-waveform" aria-hidden="true">
                              {WAVE_BAR_HEIGHTS.map((h, i) => (
                                <span
                                  key={i}
                                  className="mp-wave-bar"
                                  style={{ height: h }}
                                />
                              ))}
                            </div>
                            <div className="mp-audio-label">
                              <AudioLines size={13} color="var(--accent)" />
                              <span>音频轨</span>
                            </div>
                          </div>
                        ) : isDoc ? (
                          <div className="mp-doc-stage">
                            <div
                              className={`mp-doc-badge kind-${
                                item.kind === 'script' ||
                                item.kind === 'subtitle' ||
                                item.kind === 'spreadsheet'
                                  ? item.kind
                                  : 'script'
                              }`}
                            >
                              {renderDocIcon(item.kind, 15)}
                              <span>{extBadge}</span>
                            </div>
                            <span className="mp-doc-hint">
                              {item.kind === 'spreadsheet'
                                ? '分镜通告表 / 表格文档'
                                : item.kind === 'subtitle'
                                  ? '时间轴字幕文件'
                                  : '剧本文档'}
                            </span>
                          </div>
                        ) : thumbSrc ? (
                          <img
                            src={thumbSrc}
                            alt={item.name}
                            loading="lazy"
                            onError={() =>
                              setBrokenThumbs((prev) => ({ ...prev, [item.id]: true }))
                            }
                          />
                        ) : (
                          <div className="mp-card-thumb-fallback">
                            {item.kind === 'video' ? (
                              <Film size={26} opacity={0.7} />
                            ) : (
                              <ImageIcon size={26} opacity={0.7} />
                            )}
                            <span>{extBadge}</span>
                          </div>
                        )}

                        {/* Bottom overlays: resolution & duration */}
                        {(res || dur) && item.online && (
                          <div className="mp-card-thumb-bottom">
                            {res ? <span className="mp-thumb-chip mono">{res}</span> : <span />}
                            {dur && <span className="mp-thumb-chip mono">{dur}</span>}
                          </div>
                        )}

                        {/* Media Offline Red Overlay */}
                        {!item.online && (
                          <div className="mp-offline-overlay">
                            <span className="mp-offline-stamp">
                              <WifiOff size={12} />
                              素材离线
                            </span>
                            <button
                              type="button"
                              className="mp-offline-relink-btn"
                              onClick={(e) => {
                                e.stopPropagation();
                                openRelinkModal(item.folderId);
                              }}
                            >
                              <Link2 size={11} />
                              重连路径
                            </button>
                          </div>
                        )}
                      </div>

                      <div className="mp-card-body">
                        <div className="mp-card-name" title={item.name}>
                          {item.name}
                        </div>
                        <div className="mp-card-meta">
                          <span className="mp-card-meta-path mono" title={item.relPath}>
                            {item.relPath || folderMap.get(item.folderId)?.label || '已上传'}
                          </span>
                          <span className="mono" style={{ flexShrink: 0 }}>
                            {formatBytes(item.sizeBytes)}
                          </span>
                        </div>

                        <div className="mp-card-actions">
                          {isDoc ? (
                            <>
                              <button
                                type="button"
                                className="mp-card-btn is-primary"
                                disabled={!item.online || isBusy}
                                onClick={() => void handleImportDocument(item)}
                              >
                                {isBusy ? (
                                  <Loader2 size={11} className="mp-spin" />
                                ) : (
                                  <Sparkles size={11} />
                                )}
                                解析导入剧本/分镜
                              </button>
                              <button
                                type="button"
                                className="mp-card-btn"
                                style={{ flex: '0 0 auto', padding: '0 8px' }}
                                title="作为节点加入画布"
                                disabled={!item.online || isBusy}
                                onClick={() => void handleSingleAddToCanvas(item)}
                              >
                                <Plus size={12} />
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                className="mp-card-btn is-primary"
                                disabled={!item.online || isBusy}
                                onClick={() => void handleSingleAddToCanvas(item)}
                              >
                                {isBusy ? (
                                  <Loader2 size={11} className="mp-spin" />
                                ) : (
                                  <Plus size={11} />
                                )}
                                加入画布
                              </button>
                              <button
                                type="button"
                                className="mp-card-btn"
                                disabled={!item.online || isBusy}
                                onClick={() => void handleSingleImportAsset(item)}
                              >
                                <Layers size={11} />
                                转资产库
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>

          {/* Floating Batch Action Bar */}
          {selectedIds.length > 0 && (
            <div className="mp-batch-bar" role="region" aria-label="批量操作栏">
              <span className="mp-batch-count">已选 {selectedIds.length} 项</span>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={batchBusy !== null}
                onClick={() => void handleBatchAddToCanvas()}
              >
                {batchBusy === 'canvas' ? (
                  <Loader2 size={12} className="mp-spin" />
                ) : (
                  <Plus size={12} />
                )}
                批量加入画布 ({selectedIds.length})
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={batchBusy !== null}
                onClick={() => void handleBatchImportAssets()}
              >
                {batchBusy === 'assets' ? (
                  <Loader2 size={12} className="mp-spin" />
                ) : (
                  <Layers size={12} />
                )}
                批量转资产库 ({selectedIds.length})
              </button>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                disabled={batchBusy !== null}
                onClick={() => setSelectedIds([])}
              >
                <Trash2 size={12} />
                取消选择
              </button>
            </div>
          )}
        </section>

        {/* Full-area Drag & Drop Upload Overlay */}
        {dragActive && (
          <div className="mp-drop-overlay">
            <Upload size={30} />
            <div className="mp-drop-overlay-title">释放文件即可批量上传</div>
            <div className="mp-drop-overlay-sub">
              支持 MP4 / MOV / PNG / JPG / WAV / MP3 / DOCX / PDF / Fountain / SRT / XLSX / CSV
            </div>
          </div>
        )}
      </div>

      {renderModals()}
    </div>
  );
};

export default MediaPoolPanel;
