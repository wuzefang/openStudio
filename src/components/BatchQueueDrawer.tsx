import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Layers,
  Loader2,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import { api } from '../api';
import { useI18n } from '../i18n';

type BatchJob = Awaited<ReturnType<typeof api.getBatchJobs>>['jobs'][number];

export const JOBS_REFRESH_EVENT = 'openstudio:jobs-refresh';

export function triggerBatchJobsRefresh() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(JOBS_REFRESH_EVENT));
  }
}

interface BatchQueueDrawerProps {
  onWorkspaceRefresh?: () => void;
  onToast?: (msg: string) => void;
}

export const BatchQueueDrawer: React.FC<BatchQueueDrawerProps> = ({
  onWorkspaceRefresh,
  onToast,
}) => {
  const { t } = useI18n();
  const [jobs, setJobs] = useState<BatchJob[]>([]);
  const [open, setOpen] = useState(false);
  const [busyJobId, setBusyJobId] = useState<string | null>(null);

  const fetchJobs = useCallback(async () => {
    try {
      const res = await api.getBatchJobs();
      if (res?.ok && Array.isArray(res.jobs)) {
        setJobs(res.jobs);
      }
    } catch {
      // silent
    }
  }, []);

  useEffect(() => {
    void fetchJobs();
    const onRefresh = () => {
      void fetchJobs();
      setOpen(true);
    };
    window.addEventListener(JOBS_REFRESH_EVENT, onRefresh);
    return () => window.removeEventListener(JOBS_REFRESH_EVENT, onRefresh);
  }, [fetchJobs]);

  const hasActive = jobs.some((j) => j.status === 'running' || j.status === 'queued');

  useEffect(() => {
    if (!hasActive) return;
    const timer = window.setInterval(() => {
      void fetchJobs();
      onWorkspaceRefresh?.();
    }, 1800);
    return () => window.clearInterval(timer);
  }, [hasActive, fetchJobs, onWorkspaceRefresh]);

  if (jobs.length === 0) return null;

  const totalItems = jobs.reduce((acc, j) => acc + (j.total || 0), 0);
  const doneItems = jobs.reduce((acc, j) => acc + (j.doneCount || 0), 0);
  const errorItems = jobs.reduce((acc, j) => acc + (j.errorCount || 0), 0);

  const handleRetry = async (jobId: string, itemId?: string) => {
    setBusyJobId(jobId);
    try {
      const res = await api.retryBatchJob(jobId, itemId);
      if (res?.jobs) setJobs(res.jobs);
      onToast?.(t('已重新入队重试', 'Re-queued for retry'));
    } catch (err) {
      onToast?.(`${t('重试失败', 'Retry failed')}: ${(err as Error).message}`);
    } finally {
      setBusyJobId(null);
    }
  };

  const handleCancel = async (jobId: string) => {
    setBusyJobId(jobId);
    try {
      const res = await api.cancelBatchJob(jobId);
      if (res?.jobs) setJobs(res.jobs);
      onToast?.(t('已取消排队任务', 'Cancelled queued items'));
    } catch (err) {
      onToast?.(`${t('取消失败', 'Cancel failed')}: ${(err as Error).message}`);
    } finally {
      setBusyJobId(null);
    }
  };

  return (
    <div
      data-testid="batch-queue-drawer"
      style={{
        position: 'fixed',
        left: 16,
        bottom: 16,
        zIndex: 94,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-start',
        gap: 8,
      }}
    >
      {open && (
        <div
          className="surface-card"
          style={{
            width: 340,
            maxHeight: 360,
            overflowY: 'auto',
            padding: 12,
            borderRadius: 14,
            boxShadow: '0 12px 32px rgba(0,0,0,0.28)',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontSize: 12.5, fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Layers size={13} color="var(--accent)" />
              {t('渲染队列', 'Render Queue')} ({jobs.length})
            </span>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ padding: '2px 6px' }}
              onClick={() => setOpen(false)}
              title={t('收起队列', 'Collapse')}
            >
              <ChevronDown size={13} />
            </button>
          </div>

          {jobs.slice(0, 6).map((job) => {
            const pct = job.total > 0 ? Math.round(((job.doneCount + job.errorCount) / job.total) * 100) : 0;
            const isRunning = job.status === 'running' || job.status === 'queued';
            return (
              <div
                key={job.id}
                style={{
                  padding: 9,
                  borderRadius: 10,
                  border: '1px solid var(--border-hairline)',
                  background: 'var(--bg-subtle)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <span style={{ fontSize: 12, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {job.title}
                  </span>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                    <span className="mono" style={{ fontSize: 11, color: 'var(--ink-secondary)' }}>
                      {job.doneCount}/{job.total}
                    </span>
                    {job.errorCount > 0 && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ padding: '2px 5px' }}
                        disabled={busyJobId === job.id}
                        onClick={() => void handleRetry(job.id)}
                        title={t('重试失败项', 'Retry failed')}
                      >
                        <RotateCcw size={11} />
                      </button>
                    )}
                    {isRunning && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ padding: '2px 5px', color: 'var(--danger)' }}
                        disabled={busyJobId === job.id}
                        onClick={() => void handleCancel(job.id)}
                        title={t('取消未开始任务', 'Cancel queued')}
                      >
                        <XCircle size={11} />
                      </button>
                    )}
                  </div>
                </div>

                <div
                  style={{
                    height: 4,
                    borderRadius: 99,
                    background: 'var(--border-hairline)',
                    overflow: 'hidden',
                  }}
                >
                  <div
                    style={{
                      width: `${pct}%`,
                      height: '100%',
                      background: job.errorCount > 0 && !isRunning ? '#d97706' : 'var(--accent)',
                      transition: 'width 200ms ease',
                    }}
                  />
                </div>

                {job.items && job.items.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 3, maxHeight: 120, overflowY: 'auto' }}>
                    {job.items.map((item) => (
                      <div
                        key={item.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 6,
                          fontSize: 11,
                          color: item.status === 'error' ? 'var(--danger)' : 'var(--ink-secondary)',
                        }}
                      >
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 5,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                          title={item.error || item.label}
                        >
                          {item.status === 'running' ? (
                            <Loader2 size={10} className="studio-spin" />
                          ) : item.status === 'done' ? (
                            <CheckCircle2 size={10} color="#16a34a" />
                          ) : item.status === 'error' ? (
                            <AlertCircle size={10} color="var(--danger)" />
                          ) : (
                            <span style={{ width: 6, height: 6, borderRadius: 99, background: 'var(--ink-tertiary)', display: 'inline-block' }} />
                          )}
                          {item.label}
                        </span>
                        {item.status === 'error' && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            style={{ padding: '1px 4px', fontSize: 10.5 }}
                            onClick={() => void handleRetry(job.id, item.id)}
                            title={item.error || t('重试该项', 'Retry item')}
                          >
                            {t('重试', 'Retry')}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        style={{
          padding: '7px 12px',
          borderRadius: 999,
          background: 'var(--bg-elevated, var(--bg-surface))',
          border: `1px solid ${errorItems > 0 ? '#d97706' : hasActive ? 'var(--accent)' : 'var(--border-strong)'}`,
          boxShadow: '0 8px 24px rgba(0,0,0,0.22)',
          display: 'inline-flex',
          alignItems: 'center',
          gap: 8,
          color: 'var(--ink-primary)',
          fontSize: 12,
          fontWeight: 600,
          cursor: 'pointer',
        }}
      >
        {hasActive ? (
          <Loader2 size={13} className="studio-spin" color="var(--accent)" />
        ) : errorItems > 0 ? (
          <AlertCircle size={13} color="#d97706" />
        ) : (
          <CheckCircle2 size={13} color="#16a34a" />
        )}
        <span className="mono">
          {t('队列', 'Queue')} {doneItems}/{totalItems}
        </span>
        {errorItems > 0 && (
          <span style={{ color: '#d97706', fontSize: 11 }}>({errorItems} {t('失败', 'err')})</span>
        )}
        {open ? <ChevronDown size={12} /> : <ChevronUp size={12} />}
      </button>
    </div>
  );
};
