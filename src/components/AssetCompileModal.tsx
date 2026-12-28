import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  GitMerge,
  Layers,
  Loader2,
  Lock,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { AssetCard, AssetMergeProposal, WorkspaceState } from '../types';

export interface AssetCompileModalProps {
  open: boolean;
  episodeId?: string;
  episodeCode?: string;
  episodeCount: number;
  onClose: () => void;
  onApplied: (nextState: WorkspaceState, summary: string) => void;
  onJumpToStoryboard?: () => void;
}

type CompileScope = 'episode' | 'all' | 'episode_patch';
type BrainChoice = 'auto' | 'api' | 'cli' | 'offline';

interface PreviewState {
  compileId?: string;
  scope?: string;
  brainMode?: string;
  brainLabel?: string;
  targetEpisodeCodes?: string[];
  appliedSkills?: Array<{ name: string; title: string; kind: string; source: string }>;
  added: AssetCard[];
  updated: AssetCard[];
  skippedLocked: AssetCard[];
  proposals: AssetMergeProposal[];
  gateViolations: Array<{ code: string; severity: string; assetId?: string; message: string }>;
  failedEpisodes: Array<{ episodeId: string; episodeCode: string; error: string }>;
  stats?: {
    totalCompiled: number;
    addedCount: number;
    updatedCount: number;
    skippedLockedCount: number;
    proposalCount: number;
    hardViolationCount: number;
    totalScenesAnalyzed: number;
  };
}

const KIND_LABELS: Record<string, string> = {
  character: '角色',
  scene: '场景',
  prop: '道具',
};

const TIER_LABELS: Record<string, string> = {
  lead: '主角',
  supporting: '配角',
  minor: '次要',
  location_primary: '主场景',
  location_secondary: '场景',
  prop_key: '道具',
};

export const AssetCompileModal: React.FC<AssetCompileModalProps> = ({
  open,
  episodeId,
  episodeCode = 'EP01',
  episodeCount,
  onClose,
  onApplied,
  onJumpToStoryboard,
}) => {
  const [scope, setScope] = useState<CompileScope>(episodeCount > 1 ? 'episode_patch' : 'episode');
  const [brain, setBrain] = useState<BrainChoice>('auto');
  const [running, setRunning] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [approvedProposalIds, setApprovedProposalIds] = useState<Set<string>>(new Set());
  const [appliedDone, setAppliedDone] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setAppliedDone(null);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !running && !applying) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, running, applying, onClose]);

  if (!open) return null;

  const runCompile = async (nextScope = scope, nextBrain = brain) => {
    setRunning(true);
    setError(null);
    setAppliedDone(null);
    try {
      const res = await api.compileAssetsPreview({
        scope: nextScope,
        episodeId,
        brain: nextBrain,
      });
      if (!res.ok) {
        setError(res.error || '资产编译失败');
        setPreview(null);
        return;
      }
      const nextPreview: PreviewState = {
        compileId: res.compileId,
        scope: res.scope,
        brainMode: res.brainMode,
        brainLabel: res.brainLabel,
        targetEpisodeCodes: res.targetEpisodeCodes || [],
        appliedSkills: res.appliedSkills || [],
        added: res.added || [],
        updated: res.updated || [],
        skippedLocked: res.skippedLocked || [],
        proposals: res.proposals || [],
        gateViolations: res.gateViolations || [],
        failedEpisodes: res.failedEpisodes || [],
        stats: res.stats,
      };
      setPreview(nextPreview);
      const initSelected = new Set<string>([
        ...nextPreview.added.map((a) => a.id),
        ...nextPreview.updated.map((a) => a.id),
      ]);
      // Pre-select placeholder drop proposals by default; keep duplicate merges opt-in (conservative)
      const initApprovedProps = new Set<string>(
        nextPreview.proposals.filter((p) => p.kind === 'drop_placeholder').map((p) => p.id)
      );
      setSelectedIds(initSelected);
      setApprovedProposalIds(initApprovedProps);
    } catch (err: any) {
      setError(err?.message || '资产编译请求异常');
    } finally {
      setRunning(false);
    }
  };

  const handleApply = async () => {
    if (!preview) return;
    setApplying(true);
    setError(null);
    try {
      const droppedIds: string[] = [];
      const approvedMerges: Array<{ targetId: string; sourceIds: string[] }> = [];

      for (const prop of preview.proposals) {
        if (!approvedProposalIds.has(prop.id)) continue;
        if (prop.kind === 'drop_placeholder') {
          droppedIds.push(...prop.candidateIds);
        } else if (prop.kind === 'merge_duplicate' && prop.suggestedTargetId) {
          const sources = prop.candidateIds.filter((id) => id !== prop.suggestedTargetId);
          if (sources.length > 0) {
            approvedMerges.push({ targetId: prop.suggestedTargetId, sourceIds: sources });
          }
        }
      }

      const res = await api.applyAssetCompile({
        compileId: preview.compileId,
        preview,
        acceptedIds: [...selectedIds],
        droppedIds,
        approvedMerges,
      });

      if (!res.ok) {
        setError(res.error || '应用编译结果失败');
        return;
      }

      const msg =
        res.summary ||
        `已落库：新增 ${res.addedCount || 0}、更新 ${res.updatedCount || 0}、合并 ${res.mergedCount || 0}、保护锁定 ${res.skippedLockedCount || 0}`;
      setAppliedDone(msg);
      if (res.state) {
        onApplied(res.state, msg);
      }
    } catch (err: any) {
      setError(err?.message || '落库请求异常');
    } finally {
      setApplying(false);
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleProposal = (id: string) => {
    setApprovedProposalIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const renderAssetRow = (a: AssetCard, tag: '新增' | '更新' | '已锁定') => {
    const isLocked = tag === '已锁定';
    const checked = selectedIds.has(a.id);
    const outfits = a.outfitVariants || [];
    const states = a.stateTimeline || [];
    return (
      <label
        key={a.id}
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          gap: 10,
          padding: '10px 12px',
          borderRadius: 10,
          border: '1px solid var(--border-hairline)',
          background: isLocked
            ? 'color-mix(in srgb, var(--status-locked) 6%, var(--bg-surface))'
            : checked
              ? 'var(--bg-surface)'
              : 'var(--bg-canvas)',
          opacity: !isLocked && !checked ? 0.55 : 1,
          cursor: isLocked ? 'default' : 'pointer',
        }}
      >
        {isLocked ? (
          <Lock size={14} color="var(--status-locked)" style={{ marginTop: 3, flexShrink: 0 }} />
        ) : (
          <input
            type="checkbox"
            checked={checked}
            onChange={() => toggleSelect(a.id)}
            style={{ marginTop: 3, flexShrink: 0 }}
          />
        )}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span style={{ fontWeight: 700, fontSize: 13 }}>{a.name}</span>
            <span className="pill" style={{ fontSize: 10.5, padding: '1px 7px' }}>
              {KIND_LABELS[a.kind] || a.kind}
            </span>
            {a.roleTier && (
              <span className="pill" style={{ fontSize: 10.5, padding: '1px 7px', color: 'var(--accent)' }}>
                {TIER_LABELS[a.roleTier] || a.roleTier}
              </span>
            )}
            <span
              className="mono"
              style={{
                fontSize: 10.5,
                color:
                  tag === '新增'
                    ? 'var(--status-edited)'
                    : tag === '已锁定'
                      ? 'var(--status-locked)'
                      : 'var(--ink-secondary)',
              }}
            >
              {tag} · 出场 {a.appearances?.length || 0} 场
            </span>
            {Array.isArray(a.aliases) && a.aliases.length > 0 && (
              <span style={{ fontSize: 11, color: 'var(--ink-tertiary)' }}>
                别名：{a.aliases.join(' / ')}
              </span>
            )}
          </div>
          <div
            style={{
              fontSize: 12,
              color: 'var(--ink-secondary)',
              marginTop: 4,
              lineHeight: 1.5,
            }}
          >
            {a.visualAnchor || a.summary}
          </div>
          {(outfits.length > 0 || states.length > 0) && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
              {outfits.map((ov) => (
                <span
                  key={ov.id}
                  style={{
                    fontSize: 10.5,
                    padding: '2px 7px',
                    borderRadius: 999,
                    background: 'var(--bg-subtle)',
                    color: 'var(--ink-secondary)',
                  }}
                >
                  服饰：{ov.name} ({ov.sceneCodes.length}场)
                </span>
              ))}
              {states.slice(0, 4).map((st) => (
                <span
                  key={st.id}
                  style={{
                    fontSize: 10.5,
                    padding: '2px 7px',
                    borderRadius: 999,
                    background: 'rgba(245, 166, 35, 0.14)',
                    color: '#f5a623',
                  }}
                >
                  状态：{st.stateLabel} ({st.sceneCode})
                </span>
              ))}
            </div>
          )}
        </div>
      </label>
    );
  };

  return (
    <div
      className="modal-backdrop"
      onClick={() => {
        if (!running && !applying) onClose();
      }}
    >
      <div
        className="surface-card"
        style={{
          width: 780,
          maxWidth: '95vw',
          maxHeight: '88vh',
          padding: 0,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          boxShadow: 'var(--shadow-float)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          style={{
            padding: '15px 20px',
            borderBottom: '1px solid var(--border-hairline)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 15.5 }}>
              <Wand2 size={16} color="var(--accent)" />
              <span>智能资产编译器 2.0 · 预览与合并审核台</span>
            </div>
            <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginTop: 2 }}>
              按集语义抽取 → 确定性归并（宁拆不并 + 服饰状态时间线）→ 并查集疑似重复扫描 → 审核后安全落库
            </div>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-icon btn-sm"
            disabled={running || applying}
            onClick={onClose}
            aria-label="关闭弹窗"
          >
            <X size={15} />
          </button>
        </div>

        {/* Config Bar */}
        <div
          style={{
            padding: '12px 20px',
            borderBottom: '1px solid var(--border-hairline)',
            background: 'var(--bg-surface-2)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <div className="segmented">
              <button
                type="button"
                className={`seg-btn ${scope === 'episode' ? 'active' : ''}`}
                onClick={() => setScope('episode')}
              >
                当前集 ({episodeCode})
              </button>
              <button
                type="button"
                className={`seg-btn ${scope === 'episode_patch' ? 'active' : ''}`}
                onClick={() => setScope('episode_patch')}
                title="仅提取当前集并与现有资产库做增量归并，不动其他集"
              >
                单集增量补丁
              </button>
              <button
                type="button"
                className={`seg-btn ${scope === 'all' ? 'active' : ''}`}
                onClick={() => setScope('all')}
              >
                全剧 ({episodeCount} 集)
              </button>
            </div>

            <div className="segmented">
              {(
                [
                  ['auto', '自动大脑'],
                  ['api', 'API 模型'],
                  ['cli', '本机 CLI'],
                  ['offline', '离线规则'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={`seg-btn ${brain === id ? 'active' : ''}`}
                  onClick={() => setBrain(id)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={running || applying}
            onClick={() => void runCompile()}
          >
            {running ? <Loader2 size={13} className="studio-spin" /> : <Sparkles size={13} />}
            {running ? '编译分析中…' : preview ? '重新编译预览' : '开始编译预览'}
          </button>
        </div>

        {/* Body */}
        <div
          style={{
            padding: '16px 20px',
            overflowY: 'auto',
            flex: 1,
            minHeight: 240,
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
          }}
        >
          {error && (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 10,
                background: 'rgba(255, 69, 58, 0.12)',
                border: '1px solid rgba(255, 69, 58, 0.35)',
                color: '#ff6961',
                fontSize: 12.5,
                display: 'flex',
                alignItems: 'center',
                gap: 8,
              }}
            >
              <AlertTriangle size={14} />
              <span>{error}</span>
            </div>
          )}

          {appliedDone && (
            <div
              style={{
                padding: '12px 14px',
                borderRadius: 10,
                background: 'rgba(52, 211, 153, 0.12)',
                border: '1px solid rgba(52, 211, 153, 0.35)',
                color: '#34d399',
                fontSize: 12.5,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Check size={14} />
                {appliedDone}
              </span>
              {onJumpToStoryboard && (
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => {
                    onClose();
                    onJumpToStoryboard();
                  }}
                >
                  去分镜台拆镜
                  <ArrowRight size={12} />
                </button>
              )}
            </div>
          )}

          {!preview && !running && !error && (
            <div
              style={{
                margin: 'auto',
                textAlign: 'center',
                maxWidth: 460,
                color: 'var(--ink-secondary)',
                padding: '28px 0',
              }}
            >
              <Layers size={28} color="var(--accent)" style={{ marginBottom: 10, opacity: 0.9 }} />
              <div style={{ fontWeight: 650, fontSize: 14, color: 'var(--ink-primary)' }}>
                点击右上角「开始编译预览」
              </div>
              <p style={{ fontSize: 12.5, marginTop: 6, lineHeight: 1.6 }}>
                先预览再落库，绝不直接覆写已锁定资产。支持自动挂载项目 <code>./skills</code> 中的外挂 <code>SKILL.md</code> 抽取规则，并列出疑似同人异名与占位词清理建议。
              </p>
            </div>
          )}

          {preview && (
            <>
              {/* Summary + Applied Skills */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: 8,
                  padding: '8px 12px',
                  borderRadius: 10,
                  background: 'var(--bg-subtle)',
                  fontSize: 12,
                }}
              >
                <div className="mono" style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                  <span>引擎：{preview.brainLabel}</span>
                  <span>新增 {preview.added.length}</span>
                  <span>更新 {preview.updated.length}</span>
                  <span>锁定保护 {preview.skippedLocked.length}</span>
                  <span>分析 {preview.stats?.totalScenesAnalyzed || 0} 场</span>
                </div>
                {preview.appliedSkills && preview.appliedSkills.length > 0 && (
                  <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                    {preview.appliedSkills.map((sk) => (
                      <span
                        key={sk.name}
                        className="pill"
                        style={{ fontSize: 10.5, padding: '1px 7px' }}
                        title={`来源：${sk.source}`}
                      >
                        Skill: {sk.title}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Gate Violations & Failed Episodes */}
              {(preview.gateViolations.length > 0 || preview.failedEpisodes.length > 0) && (
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 10,
                    background: 'rgba(245, 166, 35, 0.1)',
                    border: '1px solid rgba(245, 166, 35, 0.35)',
                    fontSize: 12,
                  }}
                >
                  <div style={{ fontWeight: 650, color: '#f5a623', marginBottom: 4 }}>
                    质量门禁提示（{preview.gateViolations.length}）
                  </div>
                  {preview.gateViolations.map((v, i) => (
                    <div key={i} style={{ color: 'var(--ink-secondary)', marginTop: 2 }}>
                      • [{v.code}] {v.message}
                    </div>
                  ))}
                </div>
              )}

              {/* Suspect Merge / Drop Proposals */}
              {preview.proposals.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ fontWeight: 650, fontSize: 12.5, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <GitMerge size={13} color="var(--accent)" />
                    <span>疑似重复 / 撞名 / 废条目提案（{preview.proposals.length}，勾选后落库时自动执行）</span>
                  </div>
                  {preview.proposals.map((prop) => {
                    const checked = approvedProposalIds.has(prop.id);
                    return (
                      <label
                        key={prop.id}
                        style={{
                          display: 'flex',
                          alignItems: 'flex-start',
                          gap: 9,
                          padding: '8px 12px',
                          borderRadius: 9,
                          border: '1px solid var(--border-hairline)',
                          background: checked ? 'rgba(10, 132, 255, 0.08)' : 'var(--bg-surface)',
                          cursor: 'pointer',
                          fontSize: 12,
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleProposal(prop.id)}
                          style={{ marginTop: 2 }}
                        />
                        <div style={{ flex: 1 }}>
                          <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                            {prop.kind === 'drop_placeholder' ? (
                              <Trash2 size={12} color="#ff6961" />
                            ) : (
                              <GitMerge size={12} color="var(--accent)" />
                            )}
                            <span>
                              {prop.kind === 'drop_placeholder'
                                ? `剔除疑似占位词：${prop.candidateNames.join('、')}`
                                : `合并至「${prop.suggestedTargetName}」← ${prop.candidateNames
                                    .filter((n) => n !== prop.suggestedTargetName)
                                    .join('、')}`}
                            </span>
                          </div>
                          <div style={{ color: 'var(--ink-secondary)', marginTop: 2 }}>{prop.reason}</div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}

              {/* Added & Updated Assets */}
              {preview.added.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ fontWeight: 650, fontSize: 12.5 }}>
                    新增资产（{preview.added.length}）
                  </div>
                  {preview.added.map((a) => renderAssetRow(a, '新增'))}
                </div>
              )}

              {preview.updated.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ fontWeight: 650, fontSize: 12.5 }}>
                    增量更新资产（{preview.updated.length}）
                  </div>
                  {preview.updated.map((a) => renderAssetRow(a, '更新'))}
                </div>
              )}

              {preview.skippedLocked.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ fontWeight: 650, fontSize: 12.5, color: 'var(--status-locked)' }}>
                    已锁定跳过（{preview.skippedLocked.length}，严禁覆写）
                  </div>
                  {preview.skippedLocked.map((a) => renderAssetRow(a, '已锁定'))}
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div
          style={{
            padding: '12px 20px',
            borderTop: '1px solid var(--border-hairline)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            background: 'var(--bg-surface)',
          }}
        >
          <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
            {preview
              ? `已勾选 ${selectedIds.size} 项入库 · ${approvedProposalIds.size} 条提案待执行`
              : '支持随时 Undo 撤销落库操作'}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-sm" disabled={running || applying} onClick={onClose}>
              {appliedDone ? '完成并关闭' : '关闭'}
            </button>
            {appliedDone && onJumpToStoryboard ? (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => {
                  onClose();
                  onJumpToStoryboard();
                }}
              >
                去分镜台拆镜
                <ArrowRight size={12} />
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={!preview || running || applying || selectedIds.size === 0}
                onClick={() => void handleApply()}
              >
                {applying ? <Loader2 size={13} className="studio-spin" /> : <Check size={13} />}
                {applying ? '正在安全落库…' : `确认落库 (${selectedIds.size})`}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
