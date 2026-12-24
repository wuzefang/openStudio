import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  AudioLines,
  ChevronDown,
  ChevronUp,
  Coins,
  Film,
  Image as ImageIcon,
  Layers,
  Loader2,
  Mic,
  Palette,
  Route,
  Sparkles,
  Video,
  Volume2,
} from 'lucide-react';
import { api } from '../api';
import type { CanvasNode, Shot, WorkspaceState } from '../types';
import { triggerBatchJobsRefresh } from './BatchQueueDrawer';
import { TakeCompareModal } from './TakeCompareModal';

interface ProductionIntelligenceBarProps {
  episodeId: string;
  shots: Shot[];
  canvasNodes?: CanvasNode[];
  selectedShot: Shot | null;
  onPatchShot: (shotId: string, patch: Partial<Shot>) => Promise<void> | void;
  onWorkspaceUpdated?: (next: WorkspaceState) => void;
  onToast?: (msg: string) => void;
}

export const ProductionIntelligenceBar: React.FC<ProductionIntelligenceBarProps> = ({
  episodeId,
  shots,
  canvasNodes = [],
  selectedShot,
  onPatchShot,
  onWorkspaceUpdated,
  onToast,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [budgetMode, setBudgetMode] = useState<'draft' | 'balanced' | 'cinema'>('balanced');
  const [preferLocal, setPreferLocal] = useState(false);
  const [routing, setRouting] = useState(false);
  const [ttsBusy, setTtsBusy] = useState(false);
  const [batchTtsBusy, setBatchTtsBusy] = useState(false);
  const [queueBusy, setQueueBusy] = useState<'image' | 'video' | null>(null);
  const [lipBusy, setLipBusy] = useState(false);
  const [stylePresets, setStylePresets] = useState<
    Array<{ id: string; name: string; category: string; accent: string; stylePrompt: string }>
  >([]);
  const [activeStyleId, setActiveStyleId] = useState<string>('');
  const [applyingStyle, setApplyingStyle] = useState(false);
  const [summary, setSummary] = useState<{
    budgetCapUsd: number;
    actualSpentUsd: number;
    rerollCostUsd: number;
    projectedTotalUsd: number;
    utilizationPct: number;
    overBudget: boolean;
  } | null>(null);

  const refreshBudget = useCallback(async () => {
    try {
      const res = await api.getBudgetSummary(episodeId);
      if (res?.ok && res.summary) setSummary(res.summary);
    } catch {
      // silent
    }
  }, [episodeId]);

  useEffect(() => {
    void refreshBudget();
  }, [refreshBudget, shots.length, selectedShot?.updatedAt, selectedShot?.costUsd]);

  useEffect(() => {
    if (!expanded || stylePresets.length > 0) return;
    api
      .getStylePresets()
      .then((res) => {
        if (res?.ok && Array.isArray(res.presets)) setStylePresets(res.presets);
      })
      .catch(() => {});
  }, [expanded, stylePresets.length]);

  const linkedNode = useMemo(
    () => (selectedShot ? canvasNodes.find((n) => n.refId === selectedShot.id) || null : null),
    [canvasNodes, selectedShot]
  );
  const takes = Array.isArray(linkedNode?.data?.takeHistory) ? linkedNode!.data!.takeHistory! : [];
  const activeTakeIndex = Number(linkedNode?.data?.activeTakeIndex ?? Math.max(0, takes.length - 1));

  const handleSmartRouteEpisode = async () => {
    setRouting(true);
    try {
      const res = await api.smartRouteShots({ episodeId, budgetMode, preferLocal, apply: true });
      if (res.state) onWorkspaceUpdated?.(res.state);
      onToast?.(`已为 ${res.routes?.length || 0} 个分镜分配最优模型`);
      void refreshBudget();
    } catch (err) {
      onToast?.(`选模失败：${(err as Error).message}`);
    } finally {
      setRouting(false);
    }
  };

  const handleSynthesizeTts = async () => {
    if (!selectedShot) return;
    setTtsBusy(true);
    try {
      const res = await api.synthesizeShotDialogue({
        episodeId,
        shotId: selectedShot.id,
        text: selectedShot.dialogue,
        speaker: selectedShot.speaker,
      });
      if (res.state) onWorkspaceUpdated?.(res.state);
      onToast?.(`${selectedShot.code} 配音已生成`);
      void refreshBudget();
    } catch (err) {
      onToast?.(`配音失败：${(err as Error).message}`);
    } finally {
      setTtsBusy(false);
    }
  };

  const handleBatchTts = async () => {
    setBatchTtsBusy(true);
    try {
      const res = await api.enqueueBatchTts({ episodeId });
      triggerBatchJobsRefresh();
      onToast?.(`全集配音已入队（${res.job?.total || 0} 镜）`);
    } catch (err) {
      onToast?.(`全集配音失败：${(err as Error).message}`);
    } finally {
      setBatchTtsBusy(false);
    }
  };

  const handleEnqueueBatch = async (kind: 'image' | 'video') => {
    setQueueBusy(kind);
    try {
      const res = await api.enqueueBatchShots({ episodeId, kind });
      triggerBatchJobsRefresh();
      onToast?.(`已入队并发生成 ${res.job?.total || 0} 个${kind === 'image' ? '关键帧' : '视频'}`);
    } catch (err) {
      onToast?.(`入队失败：${(err as Error).message}`);
    } finally {
      setQueueBusy(null);
    }
  };

  const handleApplyStyle = async (presetId: string, name: string) => {
    setApplyingStyle(true);
    try {
      const res = await api.applyStylePreset({ presetId, applyAll: true });
      if (res.state) onWorkspaceUpdated?.(res.state);
      setActiveStyleId(presetId);
      onToast?.(`已锁定画风：${name}`);
    } catch (err) {
      onToast?.(`画风锁定失败：${(err as Error).message}`);
    } finally {
      setApplyingStyle(false);
    }
  };

  const handleRunLipSync = async () => {
    if (!selectedShot) return;
    setLipBusy(true);
    try {
      const res = await api.runShotLipSync({
        episodeId,
        shotId: selectedShot.id,
        sourceVisualUrl: selectedShot.previewUrl,
        audioUrl: selectedShot.dialogueAudioUrl,
        durationSec: selectedShot.durationSec,
      });
      if (res.state) onWorkspaceUpdated?.(res.state);
      onToast?.(`${selectedShot.code} 对口型已完成`);
      void refreshBudget();
    } catch (err) {
      onToast?.(`对口型失败：${(err as Error).message}`);
    } finally {
      setLipBusy(false);
    }
  };

  const dirtyCount = shots.filter((s) => Boolean(s.dirtyReason)).length;
  const dialogueShotsCount = shots.filter((s) => Boolean(s.dialogue?.trim())).length;

  return (
    <>
      <div
        className="surface-card"
        style={{
          marginBottom: 10,
          padding: '8px 12px',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
        }}
      >
        {/* Compact Single-Line Action Bar */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            {summary && (
              <span
                className="runtime-pill mono"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  ...(summary.overBudget ? { color: 'var(--danger)', borderColor: 'var(--danger)' } : {}),
                }}
                title={`已花 $${summary.actualSpentUsd.toFixed(2)} · 返工 $${summary.rerollCostUsd.toFixed(2)} · 预算 $${summary.budgetCapUsd}`}
              >
                <Coins size={11} style={{ flexShrink: 0 }} />
                <span>
                  ${summary.actualSpentUsd.toFixed(2)} / ${summary.projectedTotalUsd.toFixed(2)}
                </span>
              </span>
            )}
            {dirtyCount > 0 && (
              <span
                className="runtime-pill"
                style={{ color: '#d97706', background: 'rgba(245, 158, 11, 0.12)', borderColor: 'rgba(245, 158, 11, 0.35)' }}
                title="关联角色或场景资产已更新"
              >
                <AlertTriangle size={11} />
                {dirtyCount} 镜需复核
              </span>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            {selectedShot && (
              <>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setCompareOpen(true)}
                  title="多版本抽卡对比、局部重绘与视频延展"
                >
                  <Layers size={12} />
                  多版对比{takes.length > 1 ? ` (${takes.length})` : ''}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={ttsBusy || !selectedShot.dialogue?.trim()}
                  onClick={() => void handleSynthesizeTts()}
                  title="生成角色对白配音"
                >
                  {ttsBusy ? <Loader2 size={12} className="studio-spin" /> : <Mic size={12} />}
                  配音
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={lipBusy || !selectedShot.previewUrl}
                  onClick={() => void handleRunLipSync()}
                  title="驱动对口型视频"
                >
                  {lipBusy ? <Loader2 size={12} className="studio-spin" /> : <AudioLines size={12} />}
                  对口型
                </button>
              </>
            )}

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={batchTtsBusy || dialogueShotsCount === 0}
              onClick={() => void handleBatchTts()}
              title="按角色声线并发生成本集全部对白配音"
            >
              {batchTtsBusy ? <Loader2 size={12} className="studio-spin" /> : <Mic size={12} />}
              全集配音
            </button>

            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={routing || shots.length === 0}
              onClick={() => void handleSmartRouteEpisode()}
              title="按镜头类型自动分配最优视频模型"
            >
              {routing ? <Loader2 size={12} className="studio-spin" /> : <Sparkles size={12} />}
              智能选模
            </button>

            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setExpanded((v) => !v)}
              title="展开画风锁、并发队列、档位策略与首尾帧设置"
            >
              {expanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            </button>
          </div>
        </div>

        {/* Dirty alert for current shot only if needed */}
        {selectedShot?.dirtyReason && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              padding: '5px 9px',
              borderRadius: 8,
              background: 'rgba(245, 158, 11, 0.12)',
              color: '#b45309',
              fontSize: 12,
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <AlertTriangle size={12} />
              {selectedShot.dirtyReason}
            </span>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => void onPatchShot(selectedShot.id, { dirtyReason: '', dirtyAt: '' })}
            >
              已复核
            </button>
          </div>
        )}

        {/* Expandable Advanced Controls */}
        {expanded && (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              paddingTop: 6,
              borderTop: '1px solid var(--border-hairline)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <Route size={12} color="var(--ink-tertiary)" />
                {(['draft', 'balanced', 'cinema'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={`btn btn-sm ${!preferLocal && budgetMode === m ? 'btn-primary' : 'btn-ghost'}`}
                    onClick={() => {
                      setPreferLocal(false);
                      setBudgetMode(m);
                    }}
                  >
                    {m === 'draft' ? '草稿' : m === 'balanced' ? '均衡' : '旗舰'}
                  </button>
                ))}
                <button
                  type="button"
                  className={`btn btn-sm ${preferLocal ? 'btn-primary' : 'btn-ghost'}`}
                  onClick={() => setPreferLocal((v) => !v)}
                >
                  本机 $0
                </button>
              </div>

              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={queueBusy !== null || shots.length === 0}
                  onClick={() => void handleEnqueueBatch('image')}
                  title="将本集未锁定分镜送入后台并发队列出关键帧"
                >
                  {queueBusy === 'image' ? <Loader2 size={11} className="studio-spin" /> : <ImageIcon size={11} />}
                  队列出图
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={queueBusy !== null || shots.length === 0}
                  onClick={() => void handleEnqueueBatch('video')}
                  title="将本集未锁定分镜送入后台并发队列转视频"
                >
                  {queueBusy === 'video' ? <Loader2 size={11} className="studio-spin" /> : <Video size={11} />}
                  队列转视频
                </button>
              </div>

              {selectedShot && (
                <>
                  <label
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                      fontSize: 12,
                      cursor: 'pointer',
                      padding: '3px 8px',
                      borderRadius: 8,
                      background: selectedShot.generateAudio ? 'var(--accent-soft)' : 'var(--bg-subtle)',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={Boolean(selectedShot.generateAudio)}
                      onChange={(e) => void onPatchShot(selectedShot.id, { generateAudio: e.target.checked })}
                    />
                    <Volume2 size={12} />
                    原生音画
                  </label>

                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flex: '1 1 180px' }}>
                    <Film size={12} color="var(--ink-tertiary)" />
                    <input
                      type="text"
                      className="apple-input mono"
                      style={{ height: 28, fontSize: 11.5 }}
                      placeholder="尾帧图 URL"
                      value={selectedShot.endFrameUrl || ''}
                      onChange={(e) => void onPatchShot(selectedShot.id, { endFrameUrl: e.target.value })}
                    />
                  </div>
                </>
              )}
            </div>

            {stylePresets.length > 0 && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                <Palette size={12} color="var(--ink-tertiary)" />
                {stylePresets.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={applyingStyle}
                    className={`btn btn-sm ${activeStyleId === preset.id ? 'btn-primary' : 'btn-ghost'}`}
                    style={{ gap: 5, padding: '2px 8px', fontSize: 11.5 }}
                    title={preset.stylePrompt}
                    onClick={() => void handleApplyStyle(preset.id, preset.name)}
                  >
                    <span
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: 99,
                        background: preset.accent,
                        border: activeStyleId === preset.id ? '1.5px solid rgba(255,255,255,0.9)' : 'none',
                        display: 'inline-block',
                        flexShrink: 0,
                      }}
                    />
                    {preset.name}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <TakeCompareModal
        open={compareOpen}
        episodeId={episodeId}
        shot={selectedShot}
        takes={takes}
        activeTakeIndex={activeTakeIndex}
        onClose={() => setCompareOpen(false)}
        onWorkspaceUpdated={onWorkspaceUpdated}
      />
    </>
  );
};
