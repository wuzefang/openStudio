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
import { useI18n } from '../i18n';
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
  const { t } = useI18n();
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
      onToast?.(
        t(
          `已为 ${res.routes?.length || 0} 个分镜分配最优模型`,
          `Smart-routed ${res.routes?.length || 0} shots`
        )
      );
      void refreshBudget();
    } catch (err) {
      onToast?.(`${t('选模失败', 'Route failed')}: ${(err as Error).message}`);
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
      onToast?.(t(`${selectedShot.code} 配音已生成`, `${selectedShot.code} voiceover ready`));
      void refreshBudget();
    } catch (err) {
      onToast?.(`${t('配音失败', 'TTS failed')}: ${(err as Error).message}`);
    } finally {
      setTtsBusy(false);
    }
  };

  const handleBatchTts = async () => {
    setBatchTtsBusy(true);
    try {
      const res = await api.enqueueBatchTts({ episodeId });
      triggerBatchJobsRefresh();
      onToast?.(
        t(
          `全集配音已入队（${res.job?.total || 0} 镜）`,
          `Queued episode dubbing (${res.job?.total || 0} shots)`
        )
      );
    } catch (err) {
      onToast?.(`${t('全集配音失败', 'Batch dubbing failed')}: ${(err as Error).message}`);
    } finally {
      setBatchTtsBusy(false);
    }
  };

  const handleEnqueueBatch = async (kind: 'image' | 'video') => {
    setQueueBusy(kind);
    try {
      const res = await api.enqueueBatchShots({ episodeId, kind });
      triggerBatchJobsRefresh();
      onToast?.(
        t(
          `已入队并发生成 ${res.job?.total || 0} 个${kind === 'image' ? '关键帧' : '视频'}`,
          `Queued ${res.job?.total || 0} ${kind === 'image' ? 'keyframes' : 'videos'}`
        )
      );
    } catch (err) {
      onToast?.(`${t('入队失败', 'Enqueue failed')}: ${(err as Error).message}`);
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
      onToast?.(t(`已锁定画风：${name}`, `Style locked: ${name}`));
    } catch (err) {
      onToast?.(`${t('画风锁定失败', 'Style lock failed')}: ${(err as Error).message}`);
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
      onToast?.(t(`${selectedShot.code} 对口型已完成`, `${selectedShot.code} lip-sync complete`));
      void refreshBudget();
    } catch (err) {
      onToast?.(`${t('对口型失败', 'Lip-sync failed')}: ${(err as Error).message}`);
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
                title={t(
                  `已花 $${summary.actualSpentUsd.toFixed(2)} · 返工 $${summary.rerollCostUsd.toFixed(2)} · 预算 $${summary.budgetCapUsd}`,
                  `Spent $${summary.actualSpentUsd.toFixed(2)} · Rerolls $${summary.rerollCostUsd.toFixed(2)} · Cap $${summary.budgetCapUsd}`
                )}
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
                title={t('关联角色或场景资产已更新', 'Linked character or scene asset updated')}
              >
                <AlertTriangle size={11} />
                {dirtyCount} {t('镜需复核', 'dirty')}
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
                  title={t('多版本抽卡对比、局部重绘与视频延展', 'Multi-take A/B compare, inpaint & extend')}
                >
                  <Layers size={12} />
                  {t('多版对比', 'Takes')}{takes.length > 1 ? ` (${takes.length})` : ''}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={ttsBusy || !selectedShot.dialogue?.trim()}
                  onClick={() => void handleSynthesizeTts()}
                  title={t('生成角色对白配音', 'Synthesize character voiceover')}
                >
                  {ttsBusy ? <Loader2 size={12} className="studio-spin" /> : <Mic size={12} />}
                  {t('配音', 'TTS')}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={lipBusy || !selectedShot.previewUrl}
                  onClick={() => void handleRunLipSync()}
                  title={t('驱动对口型视频', 'Run lip-sync video')}
                >
                  {lipBusy ? <Loader2 size={12} className="studio-spin" /> : <AudioLines size={12} />}
                  {t('对口型', 'Lip-Sync')}
                </button>
              </>
            )}

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={batchTtsBusy || dialogueShotsCount === 0}
              onClick={() => void handleBatchTts()}
              title={t('按角色声线并发生成本集全部对白配音', 'Batch dub all dialogue shots in episode')}
            >
              {batchTtsBusy ? <Loader2 size={12} className="studio-spin" /> : <Mic size={12} />}
              {t('全集配音', 'Batch Dub')}
            </button>

            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={routing || shots.length === 0}
              onClick={() => void handleSmartRouteEpisode()}
              title={t('按镜头类型自动分配最优视频模型', 'Auto-route optimal model per shot')}
            >
              {routing ? <Loader2 size={12} className="studio-spin" /> : <Sparkles size={12} />}
              {t('智能选模', 'Smart Route')}
            </button>

            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setExpanded((v) => !v)}
              title={t('展开画风锁、并发队列、档位策略与首尾帧设置', 'Expand style lock, batch queue, routing tier & end-frame')}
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
              {t('已复核', 'Mark Reviewed')}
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
                    {m === 'draft' ? t('草稿', 'Draft') : m === 'balanced' ? t('均衡', 'Balanced') : t('旗舰', 'Cinema')}
                  </button>
                ))}
                <button
                  type="button"
                  className={`btn btn-sm ${preferLocal ? 'btn-primary' : 'btn-ghost'}`}
                  onClick={() => setPreferLocal((v) => !v)}
                >
                  {t('本机 $0', 'Local $0')}
                </button>
              </div>

              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={queueBusy !== null || shots.length === 0}
                  onClick={() => void handleEnqueueBatch('image')}
                  title={t('将本集未锁定分镜送入后台并发队列出关键帧', 'Queue unlocked shots for keyframe generation')}
                >
                  {queueBusy === 'image' ? <Loader2 size={11} className="studio-spin" /> : <ImageIcon size={11} />}
                  {t('队列出图', 'Queue Frames')}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={queueBusy !== null || shots.length === 0}
                  onClick={() => void handleEnqueueBatch('video')}
                  title={t('将本集未锁定分镜送入后台并发队列转视频', 'Queue unlocked shots for video generation')}
                >
                  {queueBusy === 'video' ? <Loader2 size={11} className="studio-spin" /> : <Video size={11} />}
                  {t('队列转视频', 'Queue Video')}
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
                    {t('原生音画', 'Native Audio')}
                  </label>

                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flex: '1 1 180px' }}>
                    <Film size={12} color="var(--ink-tertiary)" />
                    <input
                      type="text"
                      className="apple-input mono"
                      style={{ height: 28, fontSize: 11.5 }}
                      placeholder={t('尾帧图 URL', 'End-frame URL')}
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
