import React, { useEffect, useState } from 'react';
import { Download, ExternalLink, Sparkles, X } from 'lucide-react';
import { api } from '../api';

const DISMISS_STORAGE_KEY = 'openstudio_dismissed_update_version';

export const UpdateBanner: React.FC = () => {
  const [info, setInfo] = useState<{
    currentVersion: string;
    latestVersion: string;
    latestTag?: string;
    hasUpdate: boolean;
    releaseUrl: string;
    platform: string;
    arch: string;
    recommendedAsset?: { name: string; downloadUrl: string; sizeBytes: number } | null;
  } | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      api
        .checkAppUpdate(false)
        .then((res) => {
          if (!res?.ok || !res.hasUpdate) return;
          const prevDismissed = window.localStorage.getItem(DISMISS_STORAGE_KEY);
          if (prevDismissed && prevDismissed === res.latestVersion) return;
          setInfo(res);
        })
        .catch(() => {
          // silent offline fallback
        });
    }, 2500);
    return () => window.clearTimeout(timer);
  }, []);

  if (!info || !info.hasUpdate || dismissed) return null;

  const handleDismiss = () => {
    try {
      window.localStorage.setItem(DISMISS_STORAGE_KEY, info.latestVersion);
    } catch {
      // ignore storage errors
    }
    setDismissed(true);
  };

  const platformLabel =
    info.platform === 'darwin'
      ? info.arch === 'arm64'
        ? 'macOS Apple Silicon DMG'
        : 'macOS Intel DMG'
      : info.platform === 'win32'
        ? 'Windows 安装包'
        : '最新版安装包';

  const downloadHref = info.recommendedAsset?.downloadUrl || info.releaseUrl;

  return (
    <div
      style={{
        position: 'fixed',
        right: 16,
        bottom: 16,
        zIndex: 95,
        maxWidth: 400,
        padding: '10px 13px',
        borderRadius: 12,
        background: 'var(--bg-elevated, #18181b)',
        border: '1px solid var(--accent)',
        boxShadow: '0 10px 28px rgba(0,0,0,0.28)',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        color: 'var(--ink-primary)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 12.5 }}>
          <Sparkles size={14} color="var(--accent)" />
          <span>
            发现 OpenStudio 新版本 v{info.latestVersion}
          </span>
        </div>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          style={{ padding: 2, minHeight: 22 }}
          onClick={handleDismiss}
          title="暂不提醒此版本"
        >
          <X size={13} />
        </button>
      </div>

      <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)', lineHeight: 1.45 }}>
        当前版本 <code className="mono">v{info.currentVersion}</code> · 覆盖安装不会丢失你的本地工程与加密密钥。
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <a
          href={downloadHref}
          target="_blank"
          rel="noreferrer"
          className="btn btn-primary btn-sm"
          style={{ textDecoration: 'none' }}
        >
          <Download size={12} />
          下载 {platformLabel}
        </a>
        <a
          href={info.releaseUrl}
          target="_blank"
          rel="noreferrer"
          className="btn btn-ghost btn-sm"
          style={{ textDecoration: 'none' }}
        >
          <ExternalLink size={12} />
          更新日志
        </a>
      </div>
    </div>
  );
};
