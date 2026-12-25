import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  AudioLines,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Coins,
  Columns2,
  Film,
  Image as ImageIcon,
  Layers,
  Link2,
  Loader2,
  Mic,
  Palette,
  Route,
  Sparkles,
  Video,
  Volume2,
  Wand2,
} from 'lucide-react';
import { api } from '../api';
import { useI18n } from '../i18n';
import type { CanvasNode, HybridVfxOp, Shot, ShotProductionMode, WorkspaceState } from '../types';
import { triggerBatchJobsRefresh } from './BatchQueueDrawer';
import { TakeCompareModal } from './TakeCompareModal';

const PRODUCTION_MODES: Array<{ id: ShotProductionMode; zh: string; en: string }> = [
  { id: 'live_plate', zh: '实拍', en: 'Live' },
  { id: 'hybrid_v2v', zh: '混制 V2V', en: 'Hybrid V2V' },
  { id: 'pure_ai', zh: '纯 AI', en: 'Pure AI' },
  { id: 'ai_pickup', zh: 'AI 补拍', en: 'Pickup' },
];

const VFX_OP_OPTIONS: Array<{ id: HybridVfxOp; zh: string; en: string }> = [
  { id: 'replace_bg', zh: '换景/绿幕', en: 'Replace BG' },
  { id: 'set_extension', zh: '扩景延伸', en: 'Set Extension' },
  { id: 'relight', zh: '视频重打光', en: 'Relight' },
  { id: 'weather_time', zh: '改天气/昼夜', en: 'Weather/Time' },
  { id: 'cleanup', zh: '去威亚/穿帮', en: 'Cleanup' },
  { id: 'add_extras', zh: '添群演', en: 'Add Extras' },
  { id: 'alt_angle', zh: '衍生新机位', en: 'Alt Angle' },
  { id: 'face_age', zh: '修脸/减龄', en: 'Face/De-Age' },
  { id: 'live_bridge', zh: '首尾桥接', en: 'Live Bridge' },
];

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
  const [compareInitialTab, setCompareInitialTab] = useState<'wipe' | 'takes' | undefined>(undefined);
  const [budgetMode, setBudgetMode] = useState<'draft' | 'balanced' | 'cinema'>('balanced');
  const [preferLocal, setPreferLocal] = useState(false);
  const [routing, setRouting] = useState(false);
  const [triaging, setTriaging] = useState(false);
  const [v2vBusy, setV2vBusy] = useState(false);
  const [bridgeBusy, setBridgeBusy] = useState(false);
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
  const hasPlateWipe = Boolean(
    selectedShot?.sourcePlateUrl &&
      selectedShot?.previewUrl &&
      selectedShot.sourcePlateUrl !== selectedShot.previewUrl
  );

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

  const handleHybridTriage = async () => {
    setTriaging(true);
    try {
      const res = await api.triageHybridShots({ episodeId, apply: true });
      if (res.state) onWorkspaceUpdated?.(res.state);
      const c = res.report?.counts;
      onToast?.(
        t(
          `混制分流完成：实拍 ${c?.live_plate || 0} · 混制 ${c?.hybrid_v2v || 0} · 纯AI ${c?.pure_ai || 0} · 补拍 ${c?.ai_pickup || 0}`,
          `Hybrid triage: Live ${c?.live_plate || 0} · V2V ${c?.hybrid_v2v || 0} · AI ${c?.pure_ai || 0} · Pickup ${c?.ai_pickup || 0}`
        )
      );
      void refreshBudget();
    } catch (err) {
      onToast?.(`${t('混制分流失败', 'Triage failed')}: ${(err as Error).message}`);
    } finally {
      setTriaging(false);
    }
  };

  const handleRunV2v = async () => {
    if (!selectedShot) return;
    setV2vBusy(true);
    try {
      const res = await api.runHybridV2v({
        episodeId,
        shotId: selectedShot.id,
        vfxOp: selectedShot.vfxOp || 'set_extension',
        keepPrompt: selectedShot.vfxKeepPrompt || '',
      });
      if (res.state) onWorkspaceUpdated?.(res.state);
      onToast?.(t(`${selectedShot.code} V2V 混制完成`, `${selectedShot.code} V2V complete`));
      void refreshBudget();
    } catch (err) {
      onToast?.(`${t('V2V 执行提示', 'V2V notice')}: ${(err as Error).message}`);
    } finally {
      setV2vBusy(false);
    }
  };

  const handleBridgeFrames = async () => {
    if (!selectedShot) return;
    setBridgeBusy(true);
    try {
      const res = await api.extractLiveBridgeFrames({ episodeId, shotId: selectedShot.id });
      if (res.state) onWorkspaceUpdated?.(res.state);
      onToast?.(
        t(
          `已提取前后镜桥接帧 (${res.prevShotCode || '—'} → ${res.nextShotCode || '—'})`,
          `Extracted bridge frames (${res.prevShotCode || '—'} → ${res.nextShotCode || '—'})`
        )
      );
    } catch (err) {
      onToast?.(`${t('提取桥接帧失败', 'Bridge failed')}: ${(err as Error).message}`);
    } finally {
      setBridgeBusy(false);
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
                {hasPlateWipe && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => {
                      setCompareInitialTab('wipe');
                      setCompareOpen(true);
                    }}
                  >
                    <Columns2 size={12} />
                    {t('擦除质检', 'Wipe QC')}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    setCompareInitialTab('takes');
                    setCompareOpen(true);
                  }}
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
              disabled={triaging || shots.length === 0}
              onClick={() => void handleHybridTriage()}
              title={t('按实拍/混制V2V/纯AI/补拍自动分流全集分镜', 'Auto-triage episode shots across Live, V2V, AI & Pickup')}
            >
              {triaging ? <Loader2 size={12} className="studio-spin" /> : <Clapperboard size={12} />}
              {t('混制分流', 'Triage')}
            </button>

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

        {/* Compact Single-Row Live-Action + AI Hybrid Controls for Selected Shot */}
        {selectedShot && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              flexWrap: 'wrap',
              paddingTop: 6,
              borderTop: '1px solid var(--border-hairline)',
            }}
          >
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
              {PRODUCTION_MODES.map((m) => {
                const active = (selectedShot.productionMode || 'pure_ai') === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    className={`btn btn-sm ${active ? 'btn-primary' : 'btn-ghost'}`}
                    style={{ padding: '2px 8px', fontSize: 11.5 }}
                    onClick={() =>
                      void onPatchShot(selectedShot.id, {
                        productionMode: m.id,
                        ...(m.id === 'hybrid_v2v' && !selectedShot.vfxOp ? { vfxOp: 'set_extension' } : {}),
                        ...(m.id === 'ai_pickup' && !selectedShot.vfxOp ? { vfxOp: 'live_bridge' } : {}),
                      })
                    }
                  >
                    {t(m.zh, m.en)}
                  </button>
                );
              })}
            </div>

            {selectedShot.productionMode === 'hybrid_v2v' && (
              <>
                <select
                  className="apple-input"
                  style={{ width: 'auto', height: 28, fontSize: 11.5, padding: '0 8px' }}
                  value={selectedShot.vfxOp || 'set_extension'}
                  onChange={(e) =>
                    void onPatchShot(selectedShot.id, { vfxOp: e.target.value as HybridVfxOp })
                  }
                >
                  {VFX_OP_OPTIONS.map((op) => (
                    <option key={op.id} value={op.id}>
                      {t(op.zh, op.en)}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  className="apple-input"
                  style={{ flex: '1 1 180px', height: 28, fontSize: 11.5 }}
                  placeholder={t('保留约束（如：保留演员面部与动作）', 'Keep constraint (e.g. preserve actor face & motion)')}
                  value={selectedShot.vfxKeepPrompt || ''}
                  onChange={(e) =>
                    void onPatchShot(selectedShot.id, { vfxKeepPrompt: e.target.value })
                  }
                />
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={v2vBusy || selectedShot.ownership === 'locked'}
                  onClick={() => void handleRunV2v()}
                >
                  {v2vBusy ? <Loader2 size={11} className="studio-spin" /> : <Wand2 size={11} />}
                  {t('运行 V2V', 'Run V2V')}
                </button>
              </>
            )}

            {selectedShot.productionMode === 'ai_pickup' && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={bridgeBusy || selectedShot.ownership === 'locked'}
                onClick={() => void handleBridgeFrames()}
              >
                {bridgeBusy ? <Loader2 size={11} className="studio-spin" /> : <Link2 size={11} />}
                {t('桥接前后镜', 'Bridge Plates')}
              </button>
            )}
          </div>
        )}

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
        initialTab={compareInitialTab}
        onClose={() => setCompareOpen(false)}
        onWorkspaceUpdated={onWorkspaceUpdated}
      />
    </>
  );
};
