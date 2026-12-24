import React, { useState } from 'react';
import { Check, Film, Layers, Loader2, Paintbrush, Sparkles, X } from 'lucide-react';
import { api } from '../api';
import type { NodeTake, Shot, WorkspaceState } from '../types';

interface TakeCompareModalProps {
  open: boolean;
  episodeId: string;
  shot: Shot | null;
  takes: NodeTake[];
  activeTakeIndex: number;
  onClose: () => void;
  onWorkspaceUpdated?: (next: WorkspaceState) => void;
}

export const TakeCompareModal: React.FC<TakeCompareModalProps> = ({
  open,
  episodeId,
  shot,
  takes,
  activeTakeIndex,
  onClose,
  onWorkspaceUpdated,
}) => {
  const [mode, setMode] = useState<'reroll' | 'inpaint' | 'extend'>('reroll');
  const [editPrompt, setEditPrompt] = useState('');
  const [count, setCount] = useState(2);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (!open || !shot) return null;

  const displayTakes: NodeTake[] =
    takes.length > 0
      ? takes
      : shot.previewUrl
        ? [
            {
              id: 'current',
              label: '当前版本',
              previewUrl: shot.previewUrl,
              model: shot.model || '',
              costUsd: Number(shot.costUsd || 0),
              createdAt: shot.updatedAt || '',
            },
          ]
        : [];

  const handleRun = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await api.runShotInpaintOrExtend({
        episodeId,
        shotId: shot.id,
        mode,
        editPrompt: editPrompt.trim() || undefined,
        count: mode === 'reroll' ? count : 1,
      });
      if (res.state) onWorkspaceUpdated?.(res.state);
      setEditPrompt('');
    } catch (err) {
      setError((err as Error).message || '生成失败');
    } finally {
      setBusy(false);
    }
  };

  const handlePick = async (idx: number) => {
    if (takes.length === 0) return;
    try {
      const res = await api.selectShotTake({ episodeId, shotId: shot.id, takeIndex: idx });
      if (res.state) onWorkspaceUpdated?.(res.state);
    } catch (err) {
      setError((err as Error).message || '切换失败');
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 120,
        background: 'rgba(0,0,0,0.58)',
        backdropFilter: 'blur(6px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20,
      }}
      onClick={onClose}
    >
      <div
        className="surface-card"
        style={{
          width: 'min(880px, 100%)',
          maxHeight: '86vh',
          overflow: 'auto',
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
          padding: 18,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 15 }}>
            <Layers size={16} color="var(--accent)" />
            <span>
              {shot.code} · {shot.title}
            </span>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        {/* Action Bar */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            flexWrap: 'wrap',
            padding: 10,
            borderRadius: 10,
            background: 'var(--bg-canvas)',
            border: '1px solid var(--border-hairline)',
          }}
        >
          <div style={{ display: 'inline-flex', gap: 4 }}>
            <button
              type="button"
              className={`btn btn-sm ${mode === 'reroll' ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => setMode('reroll')}
            >
              <Sparkles size={12} />
              抽多版
            </button>
            <button
              type="button"
              className={`btn btn-sm ${mode === 'inpaint' ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => setMode('inpaint')}
            >
              <Paintbrush size={12} />
              局部重绘
            </button>
            <button
              type="button"
              className={`btn btn-sm ${mode === 'extend' ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => setMode('extend')}
            >
              <Film size={12} />
              视频延展
            </button>
          </div>

          {mode === 'reroll' ? (
            <div style={{ display: 'inline-flex', gap: 4 }}>
              {[2, 3, 4].map((n) => (
                <button
                  key={n}
                  type="button"
                  className={`btn btn-sm ${count === n ? 'btn-secondary' : 'btn-ghost'}`}
                  onClick={() => setCount(n)}
                >
                  {n} 版
                </button>
              ))}
            </div>
          ) : (
            <input
              type="text"
              className="apple-input"
              style={{ flex: '1 1 220px', height: 30, fontSize: 12 }}
              placeholder={mode === 'inpaint' ? '描述要修改的局部细节…' : '描述延展后的动作走向…'}
              value={editPrompt}
              onChange={(e) => setEditPrompt(e.target.value)}
            />
          )}

          <button
            type="button"
            className="btn btn-primary btn-sm"
            style={{ marginLeft: 'auto' }}
            disabled={busy}
            onClick={() => void handleRun()}
          >
            {busy ? <Loader2 size={12} className="studio-spin" /> : <Sparkles size={12} />}
            {busy ? '生成中…' : '执行'}
          </button>
        </div>

        {error && (
          <div
            style={{
              padding: '7px 10px',
              borderRadius: 8,
              background: 'var(--danger-bg)',
              color: 'var(--danger)',
              fontSize: 12,
            }}
          >
            {error}
          </div>
        )}

        {/* A/B Take Grid */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))',
            gap: 12,
          }}
        >
          {displayTakes.map((t, idx) => {
            const isActive = idx === activeTakeIndex || (takes.length === 0 && idx === 0);
            const isVideo = /\.mp4(\?|$)/i.test(t.previewUrl);
            return (
              <div
                key={t.id}
                onClick={() => void handlePick(idx)}
                style={{
                  borderRadius: 12,
                  overflow: 'hidden',
                  cursor: 'pointer',
                  background: 'var(--bg-canvas)',
                  border: isActive ? '2px solid var(--accent)' : '1px solid var(--border-hairline)',
                  display: 'flex',
                  flexDirection: 'column',
                }}
              >
                <div style={{ aspectRatio: '16/9', maxHeight: 240, background: '#000', position: 'relative' }}>
                  {isVideo ? (
                    <video
                      src={t.previewUrl}
                      controls
                      muted
                      style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                    />
                  ) : (
                    <img
                      src={t.previewUrl}
                      alt={t.label}
                      style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                    />
                  )}
                  {isActive && (
                    <span
                      style={{
                        position: 'absolute',
                        top: 8,
                        right: 8,
                        padding: '2px 7px',
                        borderRadius: 999,
                        background: 'var(--accent)',
                        color: '#fff',
                        fontSize: 11,
                        fontWeight: 600,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                      }}
                    >
                      <Check size={11} />
                      当前选用
                    </span>
                  )}
                </div>
                <div
                  style={{
                    padding: '8px 10px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    fontSize: 12,
                  }}
                >
                  <span style={{ fontWeight: 600 }}>{t.label}</span>
                  <span className="mono" style={{ fontSize: 11, color: 'var(--ink-tertiary)' }}>
                    {t.costUsd > 0 ? `$${t.costUsd.toFixed(2)}` : t.model || ''}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
