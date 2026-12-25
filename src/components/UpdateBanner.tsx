import React, { useEffect, useState } from 'react';
import { Download, Sparkles, X } from 'lucide-react';
import { api } from '../api';
import { useI18n } from '../i18n';

const DISMISS_STORAGE_KEY = 'openstudio_dismissed_update_version';

export const UpdateBanner: React.FC = () => {
  const { t } = useI18n();
  const [info, setInfo] = useState<{
    latestVersion: string;
    hasUpdate: boolean;
    releaseUrl: string;
    recommendedAsset?: { downloadUrl: string } | null;
  } | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      api
        .checkAppUpdate(false)
        .then((res) => {
          if (!res?.ok || !res.hasUpdate) return;
          if (window.localStorage.getItem(DISMISS_STORAGE_KEY) === res.latestVersion) return;
          setInfo(res);
        })
        .catch(() => {});
    }, 2500);
    return () => window.clearTimeout(timer);
  }, []);

  if (!info || !info.hasUpdate || dismissed) return null;

  const handleDismiss = () => {
    try {
      window.localStorage.setItem(DISMISS_STORAGE_KEY, info.latestVersion);
    } catch {
      // ignore
    }
    setDismissed(true);
  };

  return (
    <div
      style={{
        position: 'fixed',
        right: 16,
        bottom: 16,
        zIndex: 95,
        padding: '8px 12px',
        borderRadius: 999,
        background: 'var(--bg-elevated, #18181b)',
        border: '1px solid var(--accent)',
        boxShadow: '0 8px 24px rgba(0,0,0,0.25)',
        display: 'inline-flex',
        alignItems: 'center',
        gap: 10,
        color: 'var(--ink-primary)',
        fontSize: 12.5,
      }}
    >
      <Sparkles size={13} color="var(--accent)" />
      <span style={{ fontWeight: 600 }}>v{info.latestVersion} {t('可用', 'available')}</span>
      <a
        href={info.recommendedAsset?.downloadUrl || info.releaseUrl}
        target="_blank"
        rel="noreferrer"
        className="btn btn-primary btn-sm"
        style={{ textDecoration: 'none', borderRadius: 999 }}
      >
        <Download size={12} />
        {t('更新', 'Update')}
      </a>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        style={{ padding: 2, minHeight: 20 }}
        onClick={handleDismiss}
        title={t('暂不提醒', 'Dismiss')}
      >
        <X size={13} />
      </button>
    </div>
  );
};
