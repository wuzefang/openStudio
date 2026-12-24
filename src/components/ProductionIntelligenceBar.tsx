import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  AudioLines,
  ChevronDown,
  ChevronUp,
  Coins,
  Film,
  Loader2,
  Mic,
  RefreshCw,
  Route,
  Sparkles,
  Volume2,
} from 'lucide-react';
import { api } from '../api';
import type { Shot, WorkspaceState } from '../types';

interface ProductionIntelligenceBarProps {
  episodeId: string;
  shots: Shot[];
  selectedShot: Shot | null;
  onPatchShot: (shotId: string, patch: Partial<Shot>) => Promise<void> | void;
  onWorkspaceUpdated?: (next: WorkspaceState) => void;
  onToast?: (msg: string) => void;
}

export const ProductionIntelligenceBar: React.FC<ProductionIntelligenceBarProps> = ({
  episodeId,
  shots,
  selectedShot,
  onPatchShot,
  onWorkspaceUpdated,
  onToast,
}) => {
  const [expanded, setExpanded] = useState(true);
  const [budgetMode, setBudgetMode] = useState<'draft' | 'balanced' | 'cinema'>('balanced');
  const [preferLocal, setPreferLocal] = useState(false);
  const [routing, setRouting] = useState(false);
  const [ttsBusy, setTtsBusy] = useState(false);
  const [lipBusy, setLipBusy] = useState(false);
  const [summary, setSummary] = useState<{
    budgetCapUsd: number;
    actualSpentUsd: number;
    rerollCostUsd: number;
    estimatedRemainingUsd: number;
    projectedTotalUsd: number;
    utilizationPct: number;
    overBudget: boolean;
    dirtyShotCount: number;
  } | null>(null);
  const [lastRouteNote, setLastRouteNote] = useState('');

  const refreshBudget = useCallback(async () => {
    try {
      const res = await api.getBudgetSummary(episodeId);
      if (res?.ok && res.summary) setSummary(res.summary);
    } catch {
      // non-fatal
    }
  }, [episodeId]);

  useEffect(() => {
    void refreshBudget();
  }, [refreshBudget, shots.length, selectedShot?.updatedAt, selectedShot?.costUsd, selectedShot?.dirtyReason]);

  const handleSmartRouteEpisode = async () => {
    setRouting(true);
    setLastRouteNote('');
    try {
      const res = await api.smartRouteShots({
        episodeId,
        budgetMode,
        preferLocal,
        apply: true,
      });
      if (res.state && onWorkspaceUpdated) onWorkspaceUpdated(res.state);
      const count = res.routes?.length || 0;
      const msg = `已按「${preferLocal ? '本机 $0' : budgetMode === 'draft' ? '草稿省钱' : budgetMode === 'cinema' ? '电影旗舰' : '均衡制作'}」为 ${count} 个分镜智能分配 2026 模型`;
      setLastRouteNote(msg);
      onToast?.(msg);
      void refreshBudget();
    } catch (err) {
      onToast?.(`智能路由失败：${(err as Error).message}`);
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
      if (res.state && onWorkspaceUpdated) onWorkspaceUpdated(res.state);
      onToast?.(
        `已为 ${selectedShot.code} 生成角色配音（${res.result?.provider || 'TTS'} · ${res.result?.voiceId || '默认音色'}）`
      );
      void refreshBudget();
    } catch (err) {
      onToast?.(`配音失败：${(err as Error).message}`);
    } finally {
      setTtsBusy(false);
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
      if (res.state && onWorkspaceUpdated) onWorkspaceUpdated(res.state);
      onToast?.(`已完成 ${selectedShot.code} 对口型成片（${res.result?.model || 'Lip-Sync'}）`);
      void refreshBudget();
    } catch (err) {
      onToast?.(`对口型失败：${(err as Error).message}`);
    } finally {
      setLipBusy(false);
    }
  };

  const dirtyCount = shots.filter((s) => Boolean(s.dirtyReason)).length;
  const pct = Math.min(100, summary?.utilizationPct || 0);

  return (
    <div
      className="surface-card"
      style={{
        marginBottom: 12,
        padding: '10px 14px',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      }}
    >
      {/* Top Summary Strip */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 13 }}>
            <Coins size={14} color={summary?.overBudget ? 'var(--danger)' : 'var(--accent)'} />
            制片成本 & 智能路由台
          </span>
          {summary && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--ink-secondary)', flexWrap: 'wrap' }}>
              <span className="runtime-pill mono">
                已花 ${summary.actualSpentUsd.toFixed(2)}
              </span>
              {summary.rerollCostUsd > 0 && (
                <span className="runtime-pill mono" title="多 Take 重抽产生的返工费用">
                  返工 ${summary.rerollCostUsd.toFixed(2)}
                </span>
              )}
              <span
                className="runtime-pill mono"
                style={summary.overBudget ? { color: 'var(--danger)', borderColor: 'var(--danger)' } : undefined}
              >
                预计总计 ${summary.projectedTotalUsd.toFixed(2)} / ${summary.budgetCapUsd.toFixed(0)} ({summary.utilizationPct}%)
              </span>
            </div>
          )}
          {dirtyCount > 0 && (
            <span
              className="runtime-pill"
              style={{ color: '#d97706', background: 'rgba(245, 158, 11, 0.12)', borderColor: 'rgba(245, 158, 11, 0.35)' }}
            >
              <AlertTriangle size={11} />
              {dirtyCount} 个镜头关联资产已更新
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => void refreshBudget()}
            title="刷新成本估算"
          >
            <RefreshCw size={12} />
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            {expanded ? '收起' : '展开'}
          </button>
        </div>
      </div>

      {/* Budget Progress Bar */}
      {summary && (
        <div
          style={{
            height: 4,
            borderRadius: 999,
            background: 'var(--bg-subtle)',
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              width: `${pct}%`,
              height: '100%',
              background: summary.overBudget ? 'var(--danger)' : 'var(--accent)',
              transition: 'width 200ms ease',
            }}
          />
        </div>
      )}

      {expanded && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {/* Row 1: Smart Multi-Model Router */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              flexWrap: 'wrap',
              padding: '8px 10px',
              borderRadius: 10,
              background: 'var(--bg-canvas)',
              border: '1px solid var(--border-hairline)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <Route size={13} color="var(--accent)" />
              <span style={{ fontSize: 12, fontWeight: 600 }}>智能选模策略：</span>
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
                  {m === 'draft' ? '草稿省钱档' : m === 'balanced' ? '均衡制作' : '电影旗舰'}
                </button>
              ))}
              <button
                type="button"
                className={`btn btn-sm ${preferLocal ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => setPreferLocal((v) => !v)}
              >
                $0 本机 LTX-2.5
              </button>
            </div>

            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={routing || shots.length === 0}
              onClick={() => void handleSmartRouteEpisode()}
            >
              {routing ? <Loader2 size={12} className="studio-spin" /> : <Sparkles size={12} />}
              一键为本集分镜分配最优模型
            </button>
          </div>

          {lastRouteNote && (
            <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>{lastRouteNote}</div>
          )}

          {/* Row 2: Selected Shot 2026 Controls (End-Frame, Native Audio, TTS + Lip-Sync, Dirty Banner) */}
          {selectedShot && (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                padding: '9px 10px',
                borderRadius: 10,
                background: 'var(--bg-canvas)',
                border: '1px solid var(--border-hairline)',
              }}
            >
              {selectedShot.dirtyReason && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    padding: '6px 9px',
                    borderRadius: 8,
                    background: 'rgba(245, 158, 11, 0.12)',
                    color: '#b45309',
                    fontSize: 12,
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <AlertTriangle size={13} />
                    {selectedShot.dirtyReason}
                  </span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => void onPatchShot(selectedShot.id, { dirtyReason: '', dirtyAt: '' })}
                  >
                    标记已复核
                  </button>
                </div>
              )}

              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 12, fontWeight: 700 }}>
                  当前镜头 {selectedShot.code} · 2026 增强控制
                </span>

                {/* Native Audio Toggle */}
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
                  原生音画同出 (Seedance 2.6 / Kling 4 / Veo 3.1)
                </label>

                {/* Explicit End-Frame URL */}
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flex: '1 1 220px' }}>
                  <Film size={12} color="var(--ink-tertiary)" />
                  <input
                    type="text"
                    className="apple-input mono"
                    style={{ height: 28, fontSize: 11.5 }}
                    placeholder="显式尾帧图 URL（可选，如 /media/xxx.png，用于首尾帧插值）"
                    value={selectedShot.endFrameUrl || ''}
                    onChange={(e) => void onPatchShot(selectedShot.id, { endFrameUrl: e.target.value })}
                  />
                </div>

                {/* TTS & Lip-Sync Actions */}
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={ttsBusy || !selectedShot.dialogue?.trim()}
                    onClick={() => void handleSynthesizeTts()}
                    title="使用角色绑定音色生成对白配音并挂入时间线"
                  >
                    {ttsBusy ? <Loader2 size={12} className="studio-spin" /> : <Mic size={12} />}
                    角色配音
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={lipBusy || !selectedShot.previewUrl}
                    onClick={() => void handleRunLipSync()}
                    title="使用当前镜头画面与配音音频驱动对口型视频"
                  >
                    {lipBusy ? <Loader2 size={12} className="studio-spin" /> : <AudioLines size={12} />}
                    驱动对口型
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
