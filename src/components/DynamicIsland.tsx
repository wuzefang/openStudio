import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Check,
  CheckCircle2,
  Clock,
  Cpu,
  Layers,
  Plus,
  RefreshCw,
  ShieldAlert,
  Square,
  X,
} from 'lucide-react';
import type { JobItem, Shot, WorkspaceState } from '../types';
import { AppleSelect } from './AppleSelect';

export interface PendingApprovalItem {
  id: string;
  tool: string;
  summary: string;
  actor: string;
  incursCost?: boolean;
  createdAt: string;
}

export interface ActiveAgentPresence {
  actor: string;
  tool: string;
  label: string;
}

interface Props {
  state: WorkspaceState;
  agentBusy: boolean;
  open: boolean;
  compact?: boolean;
  onToggleOpen: () => void;
  shots: Shot[];
  pendingApprovals?: PendingApprovalItem[];
  onResolveApproval?: (approvalId: string, approve: boolean) => Promise<void>;
  activeAgentPresence?: ActiveAgentPresence | null;
  onEnqueueJob: (payload: {
    title: string;
    kind: string;
    origin: string;
    shotId?: string | null;
    model?: string;
    detail?: string;
    costUsd?: number;
  }) => Promise<void>;
  onJobAction: (jobId: string, action: 'cancel' | 'retry' | 'mark_done') => Promise<void>;
}

function formatShortTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mi}:${ss}`;
}

export const DynamicIsland: React.FC<Props> = ({
  state,
  agentBusy,
  open,
  compact = false,
  onToggleOpen,
  shots,
  pendingApprovals = [],
  onResolveApproval,
  activeAgentPresence = null,
  onEnqueueJob,
  onJobAction,
}) => {
  const [showAdd, setShowAdd] = useState(false);
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<'video' | 'image' | 'voice' | 'custom'>('video');
  const [origin, setOrigin] = useState<'manual' | 'external'>('manual');
  const [shotId, setShotId] = useState<string>(shots[0]?.id || '');
  const [model, setModel] = useState(state.providers?.defaultVideoModel || 'Seedance 2.6 Pro');
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  // Click-outside & Escape dismissal (native macOS / Apple popover behavior)
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        onToggleOpen();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onToggleOpen();
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, onToggleOpen]);

  const activeEpisode = useMemo(() => {
    return (
      state.episodes.find((ep) => ep.id === state.project.activeEpisodeId) ||
      state.episodes[0] ||
      null
    );
  }, [state.episodes, state.project.activeEpisodeId]);

  const canvasNodes = activeEpisode?.canvasNodes || [];
  const canvasNodeCount = canvasNodes.length;
  const lockedCanvasCount = canvasNodes.filter((n) => n.ownership === 'locked').length;

  const runningJobs = state.jobs.filter((j) => j.status === 'running' || j.status === 'queued');
  const waitingExternal = state.jobs.filter((j) => j.status === 'waiting_external');
  const lockedShotCount = shots.filter((s) => s.ownership === 'locked').length;
  const totalCost = state.jobs.reduce((acc, j) => acc + (j.costUsd || 0), 0);
  const hasApprovals = pendingApprovals.length > 0;
  const isActive = agentBusy || Boolean(activeAgentPresence) || runningJobs.length > 0;
  const leadJob = runningJobs[0];

  const handleResolve = async (approvalId: string, approve: boolean) => {
    if (!onResolveApproval || resolvingId) return;
    setResolvingId(approvalId);
    try {
      await onResolveApproval(approvalId, approve);
    } finally {
      setResolvingId(null);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetShot = shots.find((s) => s.id === shotId);
    const finalTitle =
      title.trim() ||
      `${targetShot ? targetShot.code : '自由画布'} ${origin === 'external' ? '外部精修待回填' : '手动生成任务'}`;
    await onEnqueueJob({
      title: finalTitle,
      kind,
      origin,
      shotId: shotId || null,
      model: origin === 'external' ? 'External · 手动拖入回填' : model,
      costUsd: origin === 'external' ? 0 : kind === 'video' ? 0.18 : 0.04,
    });
    setTitle('');
    setShowAdd(false);
  };

  return (
    <div ref={wrapRef} className={`dynamic-island-wrap${compact ? ' is-compact' : ''}`}>
      <button
        type="button"
        className={`dynamic-island ${compact ? 'is-compact' : ''} ${isActive ? 'is-active' : ''} ${hasApprovals ? 'has-approvals' : ''}`}
        onClick={onToggleOpen}
        title="展开统一任务总线与 Co-pilot 人机协同审批中心"
      >
        <span className="island-pulse" />
        {!compact && (
          <>
            <span className="island-title">{state.project.title}</span>
            <span className="island-sep">·</span>
          </>
        )}
        {activeAgentPresence ? (
          <span className="island-meta">
            <strong style={{ color: 'var(--status-agent)', fontWeight: 600 }}>
              {activeAgentPresence.actor}
            </strong>{' '}
            {activeAgentPresence.label || activeAgentPresence.tool}
          </span>
        ) : agentBusy ? (
          <span className="island-meta">{compact ? 'AI 调度中…' : 'Director Agent 正在调度工作区…'}</span>
        ) : leadJob ? (
          <>
            <span className="island-meta">{leadJob.title}</span>
            <span className="island-badge mono">{leadJob.progress}%</span>
          </>
        ) : compact ? (
          <span className="island-meta mono">
            {runningJobs.length > 0
              ? `${runningJobs.length} 运行中`
              : `${shots.length > 0 ? `${shots.length} 镜` : `${canvasNodeCount} 节点`} · $${totalCost.toFixed(2)}`}
          </span>
        ) : shots.length > 0 ? (
          <span className="island-meta mono">
            {shots.length} 镜 · {lockedShotCount} 锁 · ${totalCost.toFixed(2)}
          </span>
        ) : (
          <span className="island-meta mono">
            {canvasNodeCount} 节点
            {lockedCanvasCount > 0 ? ` · ${lockedCanvasCount} 锁` : ''} · ${totalCost.toFixed(2)}
          </span>
        )}
        {hasApprovals && (
          <span
            className="island-badge island-badge-approval mono"
            style={{
              background: 'var(--status-locked-bg)',
              color: 'var(--status-locked)',
              border: '1px solid var(--status-locked)',
            }}
          >
            {pendingApprovals.length} 待审批
          </span>
        )}
        {waitingExternal.length > 0 && !leadJob && !agentBusy && !hasApprovals && (
          <span className="island-badge">{waitingExternal.length} 待回填</span>
        )}
      </button>

      {open && (
        <div className="job-popover" role="dialog" aria-label="Unified Job Bus and Approvals">
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '14px 16px 10px',
              borderBottom: '1px solid var(--border-hairline)',
            }}
          >
            <div>
              <div style={{ fontWeight: 700, fontSize: 14, display: 'flex', alignItems: 'center', gap: 7 }}>
                <Activity size={15} />
                统一任务总线 & 协同审批
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)', marginTop: 2 }}>
                Agent 派发、手动插队、外部工具待回填共享队列 · 累计{' '}
                <span className="mono">${totalCost.toFixed(2)}</span> / $
                <span className="mono">{Number(state.providers?.budgetCapUsd ?? 25).toFixed(2)}</span>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setShowAdd((v) => !v)}
              >
                <Plus size={13} />
                手动插任务
              </button>
              <button type="button" className="btn btn-ghost btn-icon" onClick={onToggleOpen}>
                <X size={15} />
              </button>
            </div>
          </div>

          {/* Real-time Agent Presence Banner */}
          {activeAgentPresence && (
            <div
              className="island-presence-bar"
              style={{
                padding: '8px 16px',
                borderBottom: '1px solid var(--border-hairline)',
                background: 'var(--status-agent-bg)',
                color: 'var(--status-agent)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                fontSize: 12,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                <Cpu size={13} />
                <span style={{ fontWeight: 600 }}>{activeAgentPresence.actor}</span>
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {activeAgentPresence.label || `正在执行 ${activeAgentPresence.tool}`}
                </span>
              </div>
              <span className="runtime-pill mono">{activeAgentPresence.tool}</span>
            </div>
          )}

          {/* Co-pilot Human-in-the-Loop Approvals Section */}
          {hasApprovals && (
            <div
              className="island-approval-section"
              style={{
                padding: '12px 14px',
                borderBottom: '1px solid var(--border-hairline)',
                background: 'var(--status-locked-bg)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div
                  style={{
                    fontWeight: 700,
                    fontSize: 12.5,
                    color: 'var(--status-locked)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                  }}
                >
                  <ShieldAlert size={14} />
                  Co-pilot 人机协同审批 ({pendingApprovals.length})
                </div>
                <span className="mono" style={{ fontSize: 10.5, color: 'var(--ink-secondary)' }}>
                  人机同权门禁
                </span>
              </div>

              {pendingApprovals.map((item) => {
                const busy = resolvingId === item.id;
                return (
                  <div
                    key={item.id}
                    className="island-approval-card"
                    style={{
                      padding: '10px 12px',
                      borderRadius: 12,
                      background: 'var(--bg-surface)',
                      border: '1px solid var(--border-strong)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 7,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <span className="own-pill own-agent_draft">{item.actor}</span>
                        <span className="mono" style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--ink-primary)' }}>
                          {item.tool}
                        </span>
                        {item.incursCost && (
                          <span className="own-pill own-locked">可能扣费</span>
                        )}
                      </div>
                      <span className="mono" style={{ fontSize: 10.5, color: 'var(--ink-tertiary)' }}>
                        {formatShortTime(item.createdAt)}
                      </span>
                    </div>

                    <div style={{ fontSize: 12, color: 'var(--ink-secondary)', lineHeight: 1.45 }}>
                      {item.summary}
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        style={{ color: 'var(--danger)' }}
                        disabled={busy || !onResolveApproval}
                        onClick={() => void handleResolve(item.id, false)}
                      >
                        <X size={11} />
                        拒绝拦截
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        disabled={busy || !onResolveApproval}
                        onClick={() => void handleResolve(item.id, true)}
                      >
                        <Check size={11} />
                        {busy ? '执行中…' : '批准执行'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {showAdd && (
            <form
              onSubmit={handleCreate}
              style={{
                padding: '12px 16px',
                borderBottom: '1px solid var(--border-hairline)',
                background: 'var(--bg-subtle)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div className="grid-2">
                <input
                  className="apple-input"
                  placeholder="任务标题（如：高清海报重跑 / 宣传片镜头渲染）"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
                <AppleSelect
                  className="apple-select"
                  value={origin}
                  onChange={(val) => setOrigin(val as 'manual' | 'external')}
                >
                  <option value="manual">手动立即执行（AI / 本地）</option>
                  <option value="external">外部工具占位（拖入素材自动结单）</option>
                </AppleSelect>
              </div>
              <div className="grid-2">
                <AppleSelect
                  className="apple-select"
                  value={shotId}
                  onChange={(val) => setShotId(val)}
                >
                  <option value="">不绑定具体镜头（自由画布任务）</option>
                  {shots.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.code} · {s.title}
                    </option>
                  ))}
                </AppleSelect>
                <div style={{ display: 'flex', gap: 6 }}>
                  <AppleSelect
                    className="apple-select"
                    value={kind}
                    onChange={(val) => setKind(val as 'video' | 'image' | 'voice' | 'custom')}
                  >
                    <option value="video">生视频</option>
                    <option value="image">生图</option>
                    <option value="voice">配音 / 音频</option>
                    <option value="custom">自定义 / 外部</option>
                  </AppleSelect>
                  {origin === 'manual' && (
                    <input
                      className="apple-input"
                      value={model}
                      onChange={(e) => setModel(e.target.value)}
                      placeholder="模型"
                    />
                  )}
                </div>
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                <button type="button" className="btn btn-sm" onClick={() => setShowAdd(false)}>
                  取消
                </button>
                <button type="submit" className="btn btn-primary btn-sm">
                  加入队列
                </button>
              </div>
            </form>
          )}

          <div style={{ padding: 12, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
            {state.jobs.length === 0 ? (
              <div style={{ textAlign: 'center', padding: 24, color: 'var(--ink-secondary)' }}>
                当前无任务，你可以让 Agent 派发或点击右上角「手动插任务」。
              </div>
            ) : (
              state.jobs.map((job: JobItem) => (
                <div key={job.id} className="job-row">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                      {job.status === 'done' ? (
                        <CheckCircle2 size={14} color="var(--status-edited)" />
                      ) : job.status === 'waiting_external' ? (
                        <Layers size={14} color="var(--status-import)" />
                      ) : (
                        <Clock size={14} color="var(--accent)" />
                      )}
                      <span style={{ fontWeight: 600, fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {job.title}
                      </span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                      <span className={`own-pill ${job.origin === 'agent' ? 'own-agent_draft' : job.origin === 'external' ? 'own-external_import' : 'own-user_edited'}`}>
                        {job.origin === 'agent' ? 'Agent' : job.origin === 'external' ? '外部回填' : '手动'}
                      </span>
                      <span className="mono" style={{ fontSize: 11, color: 'var(--ink-secondary)' }}>
                        ${(job.costUsd || 0).toFixed(2)}
                      </span>
                    </div>
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>
                    {job.model} · {job.detail}
                  </div>
                  {job.status === 'running' && (
                    <div className="progress-bar">
                      <div className="progress-fill" style={{ width: `${job.progress}%` }} />
                    </div>
                  )}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 2 }}>
                    <span className="mono" style={{ fontSize: 11, color: 'var(--ink-tertiary)' }}>
                      {job.status} · {job.progress}%
                    </span>
                    <div style={{ display: 'flex', gap: 6 }}>
                      {job.status === 'running' && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => onJobAction(job.id, 'cancel')}
                        >
                          <Square size={11} />
                          暂停
                        </button>
                      )}
                      {job.status === 'waiting_external' && (
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => onJobAction(job.id, 'mark_done')}
                        >
                          标记已回填
                        </button>
                      )}
                      {(job.status === 'cancelled' || job.status === 'done' || job.status === 'failed') && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => onJobAction(job.id, 'retry')}
                        >
                          <RefreshCw size={11} />
                          重跑
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
