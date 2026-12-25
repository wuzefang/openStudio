import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowRightLeft,
  Check,
  Film,
  FolderPlus,
  HardDrive,
  Loader2,
  Plus,
  RefreshCw,
  Server,
  Trash2,
  Zap,
} from 'lucide-react';
import { api } from '../api';
import { useI18n } from '../i18n';

interface NasMapping {
  id: string;
  label: string;
  mac: string;
  win: string;
  linux: string;
  enabled: boolean;
}

interface WatchFolder {
  id: string;
  label: string;
  path: string;
  autoProxy: boolean;
  enabled: boolean;
  lastScannedAt?: string | null;
  lastFileCount?: number;
}

interface StudioTier {
  id: string;
  folder: string;
  zh: string;
  en: string;
  subdirs: string[];
}

interface NasStoragePanelProps {
  onToast?: (msg: string) => void;
  onMediaPoolChanged?: () => void;
}

export const NasStoragePanel: React.FC<NasStoragePanelProps> = ({ onToast, onMediaPoolChanged }) => {
  const { t, lang } = useI18n();
  const [loading, setLoading] = useState(true);
  const [platform, setPlatform] = useState<string>('linux');
  const [tiers, setTiers] = useState<StudioTier[]>([]);
  const [mappings, setMappings] = useState<NasMapping[]>([]);
  const [watchFolders, setWatchFolders] = useState<WatchFolder[]>([]);
  const [busy, setBusy] = useState(false);

  // Add mapping form
  const [newLabel, setNewLabel] = useState('');
  const [newMac, setNewMac] = useState('/Volumes/ShowNAS');
  const [newWin, setNewWin] = useState('Z:\\ShowNAS');
  const [newLinux, setNewLinux] = useState('/mnt/shownas');

  // Live translator test
  const [testInput, setTestInput] = useState('file:///Volumes/ShowNAS/02_RAW_PLATES/A001_C004.mov');
  const [testTargetOs, setTestTargetOs] = useState<'mac' | 'win' | 'linux'>('win');
  const [testResult, setTestResult] = useState<{
    matched: boolean;
    translatedPath: string;
    fsPath: string;
    mappingLabel?: string;
  } | null>(null);

  // 5-tier tree initializer
  const [treeRoot, setTreeRoot] = useState('');
  const [showName, setShowName] = useState('');
  const [autoMountRaw, setAutoMountRaw] = useState(true);
  const [autoMountSkills, setAutoMountSkills] = useState(true);
  const [initResult, setInitResult] = useState<{
    rootPath: string;
    createdCount: number;
    existingCount: number;
    mountedSkillsDir?: boolean;
  } | null>(null);

  // Watch folder add & scan state
  const [watchInput, setWatchInput] = useState('');
  const [scanningPath, setScanningPath] = useState<string | null>(null);
  const [lastScan, setLastScan] = useState<{
    folderPath: string;
    totalVideos: number;
    proxiesCreated: number;
    proxiesSkipped: number;
    items: Array<{
      name: string;
      relPath: string;
      durationSec: number | null;
      width: number | null;
      height: number | null;
      fps: number;
      codec: string | null;
      timecode: string;
      proxyStatus: string;
    }>;
  } | null>(null);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getNasConfig();
      if (res?.ok) {
        setPlatform(res.platform || 'linux');
        setTiers(res.tiers || []);
        setMappings(res.config?.pathMappings || []);
        setWatchFolders(res.config?.watchFolders || []);
      }
    } catch {
      // ignore initial error
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const persistMappings = async (nextMappings: NasMapping[], toastMsg?: string) => {
    setBusy(true);
    try {
      const res = await api.saveNasConfig({ pathMappings: nextMappings });
      if (res?.ok) {
        setMappings(res.config?.pathMappings || nextMappings);
        if (toastMsg) onToast?.(toastMsg);
      }
    } catch (err) {
      onToast?.((err as Error).message || t('保存 NAS 映射失败', 'Failed to save NAS mapping'));
    } finally {
      setBusy(false);
    }
  };

  const handleAddMapping = async () => {
    if (!newMac.trim() && !newWin.trim() && !newLinux.trim()) return;
    const entry: NasMapping = {
      id: `nas_${Date.now().toString(36)}`,
      label: newLabel.trim() || `ShowNAS #${mappings.length + 1}`,
      mac: newMac.trim(),
      win: newWin.trim(),
      linux: newLinux.trim(),
      enabled: true,
    };
    await persistMappings([...mappings, entry], t('已添加跨平台 NAS 映射规则', 'NAS path mapping added'));
    setNewLabel('');
  };

  const handleDeleteMapping = async (id: string) => {
    await persistMappings(
      mappings.filter((m) => m.id !== id),
      t('已移除 NAS 映射规则', 'NAS mapping removed')
    );
  };

  const handleTestTranslate = async () => {
    if (!testInput.trim()) return;
    setBusy(true);
    try {
      const res = await api.translateNasPath({
        path: testInput.trim(),
        targetPlatform: testTargetOs,
        pathMappings: mappings,
      });
      if (res?.ok) {
        setTestResult(res.result);
      }
    } catch (err) {
      onToast?.((err as Error).message || t('路径转换失败', 'Translation failed'));
    } finally {
      setBusy(false);
    }
  };

  const handleInitTree = async () => {
    if (!treeRoot.trim()) return;
    setBusy(true);
    try {
      const res = await api.initNasStudioTree({
        rootPath: treeRoot.trim(),
        showName: showName.trim() || undefined,
        autoMountRawPlates: autoMountRaw,
        autoMountSkills,
        registerWatchFolder: true,
      });
      if (res?.ok) {
        setInitResult({
          rootPath: res.tree.rootPath,
          createdCount: res.tree.createdCount,
          existingCount: res.tree.existingCount,
          mountedSkillsDir: res.mountedSkillsDir,
        });
        setWatchFolders(res.config?.watchFolders || watchFolders);
        onMediaPoolChanged?.();
        onToast?.(
          t(
            `已初始化 5 级片场目录树（新建 ${res.tree.createdCount} 个目录）`,
            `Initialized studio tree (${res.tree.createdCount} dirs created)`
          )
        );
      }
    } catch (err) {
      onToast?.((err as Error).message || t('目录树初始化失败', 'Studio tree init failed'));
    } finally {
      setBusy(false);
    }
  };

  const handleAddWatchFolder = async () => {
    const p = watchInput.trim();
    if (!p) return;
    const next: WatchFolder[] = [
      ...watchFolders,
      {
        id: `watch_${Date.now().toString(36)}`,
        label: p.split(/[\\/]/).filter(Boolean).pop() || 'Watch Folder',
        path: p,
        autoProxy: true,
        enabled: true,
      },
    ];
    setBusy(true);
    try {
      const res = await api.saveNasConfig({ watchFolders: next });
      if (res?.ok) {
        setWatchFolders(res.config?.watchFolders || next);
        setWatchInput('');
        onToast?.(t('已添加监测目录', 'Watch folder added'));
      }
    } catch (err) {
      onToast?.((err as Error).message || t('添加失败', 'Failed to add watch folder'));
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveWatchFolder = async (id: string) => {
    const next = watchFolders.filter((w) => w.id !== id);
    const res = await api.saveNasConfig({ watchFolders: next });
    if (res?.ok) setWatchFolders(res.config?.watchFolders || next);
  };

  const handleScanWatch = async (folderPath: string, generateProxies: boolean) => {
    setScanningPath(folderPath);
    try {
      const res = await api.scanNasWatchFolder({
        folderPath,
        generateProxies,
        probeMetadata: true,
      });
      if (res?.ok) {
        setLastScan(res.scan);
        setWatchFolders(res.config?.watchFolders || watchFolders);
        onToast?.(
          generateProxies
            ? t(
                `扫描完成：${res.scan.totalVideos} 条视频，生成 ${res.scan.proxiesCreated} 条 720p 代理`,
                `Scanned ${res.scan.totalVideos} videos · ${res.scan.proxiesCreated} proxies built`
              )
            : t(
                `已探测 ${res.scan.totalVideos} 条实拍视频元数据`,
                `Probed ${res.scan.totalVideos} camera clips`
              )
        );
      }
    } catch (err) {
      onToast?.((err as Error).message || t('扫描监测目录失败', 'Watch folder scan failed'));
    } finally {
      setScanningPath(null);
    }
  };

  const inputStyle: React.CSSProperties = {
    height: 32,
    padding: '0 10px',
    borderRadius: 8,
    border: '1px solid var(--border-subtle)',
    background: 'var(--bg-subtle)',
    color: 'var(--ink-primary)',
    fontSize: 12,
    minWidth: 0,
  };

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 14,
        padding: 16,
        borderRadius: 14,
        border: '1px solid var(--border-subtle)',
        background: 'var(--bg-surface)',
      }}
    >
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Server size={16} color="var(--accent)" />
          <span style={{ fontWeight: 700, fontSize: 14 }}>
            {t('NAS 共享存储 · 跨平台路径映射与代理队列', 'NAS Shared Storage · Path Mapping & Proxy Queue')}
          </span>
          <span className="mono" style={{ fontSize: 11, padding: '2px 7px', borderRadius: 99, background: 'var(--bg-subtle)', color: 'var(--ink-secondary)' }}>
            OS: {platform}
          </span>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => void loadConfig()} disabled={loading}>
          <RefreshCw size={12} className={loading ? 'spin' : ''} />
          {t('刷新', 'Refresh')}
        </button>
      </div>

      {/* 1. Cross-Platform Path Mapping Table */}
      <div
        style={{
          padding: 12,
          borderRadius: 10,
          border: '1px solid var(--border-subtle)',
          background: 'var(--bg-elevated)',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 650, fontSize: 12.5 }}>
            <ArrowRightLeft size={13} color="var(--accent)" />
            {t('跨系统 NAS 路径映射（macOS ↔ Windows ↔ Linux 零断链）', 'Cross-Platform NAS Path Mapping (Zero Broken Links)')}
          </div>
          <span className="mono" style={{ fontSize: 11, color: 'var(--ink-tertiary)' }}>
            {mappings.length} {t('条规则', 'rules')}
          </span>
        </div>

        {/* Existing Mappings */}
        {mappings.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {mappings.map((m) => (
              <div
                key={m.id}
                style={{
                  display: 'grid',
                  gridTemplateColumns: '110px 1fr 1fr 1fr auto',
                  gap: 6,
                  alignItems: 'center',
                  padding: '6px 8px',
                  borderRadius: 8,
                  background: 'var(--bg-surface)',
                  border: '1px solid var(--border-subtle)',
                  fontSize: 11.5,
                }}
              >
                <span style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {m.label}
                </span>
                <span className="mono" style={{ color: 'var(--ink-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={m.mac}>
                  mac: {m.mac || '—'}
                </span>
                <span className="mono" style={{ color: 'var(--ink-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={m.win}>
                  win: {m.win || '—'}
                </span>
                <span className="mono" style={{ color: 'var(--ink-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={m.linux}>
                  linux: {m.linux || '—'}
                </span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => void handleDeleteMapping(m.id)}
                  title={t('删除映射', 'Delete mapping')}
                  style={{ padding: '4px 6px' }}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Add Mapping Row */}
        <div style={{ display: 'grid', gridTemplateColumns: '110px 1fr 1fr 1fr auto', gap: 6, alignItems: 'center' }}>
          <input
            style={inputStyle}
            placeholder={t('卷标名', 'Label')}
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
          />
          <input
            style={inputStyle}
            className="mono"
            placeholder="/Volumes/ShowNAS"
            value={newMac}
            onChange={(e) => setNewMac(e.target.value)}
          />
          <input
            style={inputStyle}
            className="mono"
            placeholder="Z:\ShowNAS"
            value={newWin}
            onChange={(e) => setNewWin(e.target.value)}
          />
          <input
            style={inputStyle}
            className="mono"
            placeholder="/mnt/shownas"
            value={newLinux}
            onChange={(e) => setNewLinux(e.target.value)}
          />
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void handleAddMapping()} disabled={busy}>
            <Plus size={12} />
            {t('添加', 'Add')}
          </button>
        </div>

        {/* Live Path Translation Tester */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', paddingTop: 4, borderTop: '1px dashed var(--border-subtle)' }}>
          <input
            style={{ ...inputStyle, flex: 1, minWidth: 220 }}
            className="mono"
            value={testInput}
            onChange={(e) => setTestInput(e.target.value)}
            placeholder={t('测试任意路径或 file:// URI 跨系统转换…', 'Test any NAS path or file:// URI translation…')}
          />
          <select
            style={{ ...inputStyle, width: 105 }}
            value={testTargetOs}
            onChange={(e) => setTestTargetOs(e.target.value as 'mac' | 'win' | 'linux')}
          >
            <option value="mac">→ macOS</option>
            <option value="win">→ Windows</option>
            <option value="linux">→ Linux</option>
          </select>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void handleTestTranslate()} disabled={busy}>
            {t('测试转换', 'Test')}
          </button>
        </div>

        {testResult && (
          <div
            className="mono"
            style={{
              fontSize: 11.5,
              padding: '6px 10px',
              borderRadius: 8,
              background: testResult.matched ? 'var(--status-approved-bg, rgba(16,185,129,0.12))' : 'var(--bg-subtle)',
              color: testResult.matched ? 'var(--status-approved, #10b981)' : 'var(--ink-secondary)',
              wordBreak: 'break-all',
            }}
          >
            {testResult.matched
              ? `✓ [${testResult.mappingLabel || 'Matched'}] ${testResult.translatedPath}`
              : `— ${t('未命中任何映射前缀，保持原路径', 'No mapping rule matched')}: ${testResult.translatedPath}`}
          </div>
        )}
      </div>

      {/* 2. 5-Tier Studio Directory Tree Initializer */}
      <div
        style={{
          padding: 12,
          borderRadius: 10,
          border: '1px solid var(--border-subtle)',
          background: 'var(--bg-elevated)',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 650, fontSize: 12.5 }}>
          <FolderPlus size={13} color="var(--accent)" />
          {t('一键初始化 5 级片场标准目录树（含 00_SKILLS）', 'Initialize 5-Tier Studio NAS Directory Tree')}
        </div>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {tiers.map((tier) => (
            <span
              key={tier.id}
              className="mono"
              style={{
                fontSize: 11,
                padding: '3px 8px',
                borderRadius: 6,
                background: 'var(--bg-surface)',
                border: '1px solid var(--border-subtle)',
                color: 'var(--ink-secondary)',
              }}
              title={lang === 'zh' ? tier.zh : tier.en}
            >
              {tier.folder}/
            </span>
          ))}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 160px auto', gap: 6, alignItems: 'center' }}>
          <input
            style={inputStyle}
            className="mono"
            placeholder={t('输入 NAS 或本地根目录路径，如 /mnt/shownas', 'NAS or local root path, e.g. /Volumes/ShowNAS')}
            value={treeRoot}
            onChange={(e) => setTreeRoot(e.target.value)}
          />
          <input
            style={inputStyle}
            placeholder={t('剧名子目录（可选）', 'Show folder (optional)')}
            value={showName}
            onChange={(e) => setShowName(e.target.value)}
          />
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => void handleInitTree()}
            disabled={busy || !treeRoot.trim()}
          >
            {busy ? <Loader2 size={12} className="spin" /> : <HardDrive size={12} />}
            {t('初始化目录树', 'Init Tree')}
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', fontSize: 11.5, color: 'var(--ink-secondary)' }}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
            <input type="checkbox" checked={autoMountRaw} onChange={(e) => setAutoMountRaw(e.target.checked)} />
            {t('自动挂载 02_RAW_PLATES 至媒体池', 'Auto-mount 02_RAW_PLATES to Media Pool')}
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
            <input type="checkbox" checked={autoMountSkills} onChange={(e) => setAutoMountSkills(e.target.checked)} />
            {t('自动挂载 00_SKILLS 至 SKILL.md 引擎', 'Auto-mount 00_SKILLS to SKILL.md Engine')}
          </label>
        </div>

        {initResult && (
          <div
            className="mono"
            style={{
              fontSize: 11.5,
              padding: '6px 10px',
              borderRadius: 8,
              background: 'var(--status-approved-bg, rgba(16,185,129,0.12))',
              color: 'var(--status-approved, #10b981)',
            }}
          >
            <Check size={12} style={{ display: 'inline', marginRight: 5 }} />
            {initResult.rootPath} · {t(`新建 ${initResult.createdCount} 项`, `${initResult.createdCount} created`)}
            {initResult.mountedSkillsDir ? ` · 00_SKILLS ${t('已挂载', 'mounted')}` : ''}
          </div>
        )}
      </div>

      {/* 3. Watch Folder & 720p H.264 Proxy Queue */}
      <div
        style={{
          padding: 12,
          borderRadius: 10,
          border: '1px solid var(--border-subtle)',
          background: 'var(--bg-elevated)',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 650, fontSize: 12.5 }}>
          <Film size={13} color="var(--accent)" />
          {t('Watch Folder 自动监测与 720p Proxy 代理转码队列', 'Watch Folder & 720p H.264 Proxy Queue')}
        </div>

        <div style={{ display: 'flex', gap: 6 }}>
          <input
            style={{ ...inputStyle, flex: 1 }}
            className="mono"
            placeholder={t('添加实拍素材监测目录，如 /mnt/shownas/02_RAW_PLATES', 'Add raw camera plates watch folder…')}
            value={watchInput}
            onChange={(e) => setWatchInput(e.target.value)}
          />
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => void handleAddWatchFolder()}
            disabled={busy || !watchInput.trim()}
          >
            <Plus size={12} />
            {t('添加监测', 'Add Watch')}
          </button>
        </div>

        {watchFolders.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {watchFolders.map((wf) => {
              const isScanning = scanningPath === wf.path;
              return (
                <div
                  key={wf.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    padding: '7px 10px',
                    borderRadius: 8,
                    background: 'var(--bg-surface)',
                    border: '1px solid var(--border-subtle)',
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: 12, fontWeight: 600 }}>{wf.label}</div>
                    <div className="mono" style={{ fontSize: 11, color: 'var(--ink-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {wf.path}
                      {wf.lastFileCount !== undefined ? ` · ${wf.lastFileCount} clips` : ''}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={isScanning}
                      onClick={() => void handleScanWatch(wf.path, false)}
                    >
                      {isScanning ? <Loader2 size={12} className="spin" /> : <RefreshCw size={12} />}
                      {t('探测入库', 'Probe')}
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={isScanning}
                      onClick={() => void handleScanWatch(wf.path, true)}
                    >
                      {isScanning ? <Loader2 size={12} className="spin" /> : <Zap size={12} />}
                      {t('生成 720p 代理', 'Build 720p Proxies')}
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => void handleRemoveWatchFolder(wf.id)}
                      style={{ padding: '4px 6px' }}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {lastScan && (
          <div
            style={{
              padding: 8,
              borderRadius: 8,
              background: 'var(--bg-surface)',
              border: '1px solid var(--border-subtle)',
              fontSize: 11.5,
              display: 'flex',
              flexDirection: 'column',
              gap: 4,
            }}
          >
            <div style={{ fontWeight: 600 }}>
              {t(
                `最近扫描：${lastScan.totalVideos} 条视频 · 新建代理 ${lastScan.proxiesCreated} · 命中缓存 ${lastScan.proxiesSkipped}`,
                `Last scan: ${lastScan.totalVideos} videos · ${lastScan.proxiesCreated} built · ${lastScan.proxiesSkipped} cached`
              )}
            </div>
            {lastScan.items.slice(0, 8).map((it) => (
              <div
                key={it.relPath}
                className="mono"
                style={{ display: 'flex', justifyContent: 'space-between', gap: 8, color: 'var(--ink-secondary)', fontSize: 11 }}
              >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{it.relPath}</span>
                <span style={{ flexShrink: 0 }}>
                  {it.width && it.height ? `${it.width}×${it.height}` : '—'} · {it.fps}fps ·{' '}
                  {it.durationSec ? `${it.durationSec}s` : '—'}
                  {it.timecode ? ` · TC ${it.timecode}` : ''} · [{it.proxyStatus}]
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
