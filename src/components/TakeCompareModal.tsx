import React, { useEffect, useState } from 'react';
import { Check, Columns2, Film, Layers, Loader2, Lock, Paintbrush, Scissors, Sparkles, Unlock, X } from 'lucide-react';
import { api } from '../api';
import { useI18n } from '../i18n';
import type { HybridQcChecklist, NodeTake, Shot, WorkspaceState } from '../types';

interface TakeCompareModalProps {
  open: boolean;
  episodeId: string;
  shot: Shot | null;
  takes: NodeTake[];
  activeTakeIndex: number;
  initialTab?: 'wipe' | 'takes';
  onClose: () => void;
  onWorkspaceUpdated?: (next: WorkspaceState) => void;
}

const QC_ITEMS: Array<{ key: keyof HybridQcChecklist; zh: string; en: string }> = [
  { key: 'lightingMatch', zh: '光影匹配', en: 'Lighting' },
  { key: 'skinFaceStable', zh: '人脸演技', en: 'Face / Acting' },
  { key: 'edgesClean', zh: '边缘干净', en: 'Edges' },
  { key: 'grainLensMatch', zh: '颗粒一致', en: 'Film Grain' },
];

export const TakeCompareModal: React.FC<TakeCompareModalProps> = ({
  open,
  episodeId,
  shot,
  takes,
  activeTakeIndex,
  initialTab,
  onClose,
  onWorkspaceUpdated,
}) => {
  const { t } = useI18n();
  const [tab, setTab] = useState<'wipe' | 'takes'>('takes');
  const [wipePct, setWipePct] = useState(50);
  const [mode, setMode] = useState<'reroll' | 'inpaint' | 'extend'>('reroll');
  const [editPrompt, setEditPrompt] = useState('');
  const [count, setCount] = useState(2);
  const [busy, setBusy] = useState(false);
  const [qcBusy, setQcBusy] = useState(false);
  const [trimBusy, setTrimBusy] = useState(false);
  const [tcIn, setTcIn] = useState('00:00:00:00');
  const [tcOut, setTcOut] = useState('');
  const [handlesFrames, setHandlesFrames] = useState(8);
  const [slateTake, setSlateTake] = useState('');
  const [logColorSpace, setLogColorSpace] = useState('Rec.709');
  const [cleanPlateUrl, setCleanPlateUrl] = useState('');
  const [grayBallRefUrl, setGrayBallRefUrl] = useState('');
  const [trimNotice, setTrimNotice] = useState('');
  const [error, setError] = useState('');

  const hasPlateCompare = Boolean(
    shot?.sourcePlateUrl && shot?.previewUrl && shot.sourcePlateUrl !== shot.previewUrl
  );

  useEffect(() => {
    if (!open || !shot) return;
    if (initialTab) {
      setTab(initialTab);
    } else {
      setTab(hasPlateCompare ? 'wipe' : 'takes');
    }
    setWipePct(50);
    setTcIn(shot.plateMeta?.timecodeIn || '00:00:00:00');
    setTcOut(shot.plateMeta?.timecodeOut || '');
    setHandlesFrames(shot.plateMeta?.handlesFrames ?? 8);
    setSlateTake(shot.plateMeta?.slateTake || '');
    setLogColorSpace(shot.plateMeta?.logColorSpace || shot.plateMeta?.colorSpace || 'Rec.709');
    setCleanPlateUrl(shot.plateMeta?.cleanPlateUrl || '');
    setGrayBallRefUrl(shot.plateMeta?.grayBallRefUrl || shot.plateMeta?.lightingRefUrl || '');
    setTrimNotice('');
    setError('');
  }, [open, shot?.id, hasPlateCompare, initialTab]);

  if (!open || !shot) return null;

  const qcState: HybridQcChecklist = {
    lightingMatch: Boolean(shot.hybridQc?.lightingMatch),
    skinFaceStable: Boolean(shot.hybridQc?.skinFaceStable),
    edgesClean: Boolean(shot.hybridQc?.edgesClean),
    grainLensMatch: Boolean(shot.hybridQc?.grainLensMatch),
  };
  const qcPassedCount = QC_ITEMS.filter((it) => qcState[it.key]).length;
  const isLocked = shot.ownership === 'locked';

  const displayTakes: NodeTake[] =
    takes.length > 0
      ? takes
      : shot.previewUrl
        ? [
            {
              id: 'current',
              label: t('当前版本', 'Current'),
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
      setError((err as Error).message || t('生成失败', 'Generation failed'));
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
      setError((err as Error).message || t('切换失败', 'Switch failed'));
    }
  };

  const handleToggleQc = async (key: keyof HybridQcChecklist) => {
    setQcBusy(true);
    try {
      const nextQc: HybridQcChecklist = { ...qcState, [key]: !qcState[key] };
      const allPass = QC_ITEMS.every((it) => nextQc[it.key]);
      const res = await api.updateShot(shot.id, {
        hybridQc: nextQc,
        qcStatus: allPass ? 'pass' : 'pending',
      });
      if (res?.state) onWorkspaceUpdated?.(res.state);
    } catch (err) {
      setError((err as Error).message || t('更新质检失败', 'QC update failed'));
    } finally {
      setQcBusy(false);
    }
  };

  const handleToggleLock = async () => {
    setQcBusy(true);
    try {
      const res = await api.updateShot(shot.id, {
        ownership: isLocked ? 'user_edited' : 'locked',
        qcStatus: isLocked ? shot.qcStatus : 'pass',
      });
      if (res?.state) onWorkspaceUpdated?.(res.state);
    } catch (err) {
      setError((err as Error).message || t('锁定状态更新失败', 'Lock update failed'));
    } finally {
      setQcBusy(false);
    }
  };

  const handleTrimPlate = async () => {
    setTrimBusy(true);
    setError('');
    setTrimNotice('');
    try {
      const res = await api.trimHybridPlate({
        episodeId,
        shotId: shot.id,
        timecodeIn: tcIn.trim() || undefined,
        timecodeOut: tcOut.trim() || undefined,
        handlesFrames: Number(handlesFrames) || 0,
        durationSec: shot.durationSec || 4,
      });
      if (res?.state) onWorkspaceUpdated?.(res.state);
      const w = res?.trimmed?.window;
      setTrimNotice(
        w
          ? t(
              `已裁切含 ±${w.handlesFrames}f 余帧底片 (${w.paddedTimecodeIn} → ${w.paddedTimecodeOut}, ${w.trimDurationSec.toFixed(2)}s)`,
              `Trimmed plate with ±${w.handlesFrames}f handles (${w.paddedTimecodeIn} → ${w.paddedTimecodeOut}, ${w.trimDurationSec.toFixed(2)}s)`
            )
          : t('已完成 Handles 底片裁切', 'Plate trimmed with handles')
      );
    } catch (err) {
      setError((err as Error).message || t('底片裁切失败', 'Plate trim failed'));
    } finally {
      setTrimBusy(false);
    }
  };

  const rawUrl = shot.sourcePlateUrl || shot.previewUrl || '';
  const compUrl = shot.previewUrl || rawUrl;
  const isRawVideo = /\.(mp4|mov|webm)(\?|$)/i.test(rawUrl);
  const isCompVideo = /\.(mp4|mov|webm)(\?|$)/i.test(compUrl);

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
          width: 'min(920px, 100%)',
          maxHeight: '88vh',
          overflow: 'auto',
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          padding: 18,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 15 }}>
            <Layers size={16} color="var(--accent)" />
            <span>
              {shot.code} · {shot.title}
            </span>
            {shot.productionMode && (
              <span className="runtime-pill mono" style={{ fontSize: 11 }}>
                {shot.productionMode}
                {shot.vfxOp ? ` · ${shot.vfxOp}` : ''}
              </span>
            )}
          </div>

          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <button
              type="button"
              className={`btn btn-sm ${tab === 'wipe' ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => setTab('wipe')}
            >
              <Columns2 size={12} />
              {t('底片擦除质检', 'Wipe QC')}
            </button>
            <button
              type="button"
              className={`btn btn-sm ${tab === 'takes' ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => setTab('takes')}
            >
              <Layers size={12} />
              {t('多版抽卡', 'Takes')} ({displayTakes.length})
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
              <X size={15} />
            </button>
          </div>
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

        {tab === 'wipe' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {/* Interactive Raw Plate <-> AI Comp Wipe Stage */}
            <div
              style={{
                position: 'relative',
                width: '100%',
                aspectRatio: '16 / 9',
                maxHeight: 420,
                borderRadius: 12,
                overflow: 'hidden',
                background: '#05070B',
                border: '1px solid var(--border-hairline)',
                userSelect: 'none',
              }}
            >
              {/* Base Layer: Raw Plate (V1) */}
              {rawUrl ? (
                isRawVideo ? (
                  <video
                    src={rawUrl}
                    muted
                    loop
                    autoPlay
                    playsInline
                    style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }}
                  />
                ) : (
                  <img
                    src={rawUrl}
                    alt="Raw Plate"
                    style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }}
                  />
                )
              ) : null}

              {/* Top Overlay Layer: AI Comp (V2) clipped at wipePct */}
              {compUrl ? (
                <div
                  style={{
                    position: 'absolute',
                    inset: 0,
                    clipPath: `inset(0 ${100 - wipePct}% 0 0)`,
                  }}
                >
                  {isCompVideo ? (
                    <video
                      src={compUrl}
                      muted
                      loop
                      autoPlay
                      playsInline
                      style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                    />
                  ) : (
                    <img
                      src={compUrl}
                      alt="AI Comp"
                      style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                    />
                  )}
                </div>
              ) : null}

              {/* Vertical Wipe Line */}
              <div
                style={{
                  position: 'absolute',
                  top: 0,
                  bottom: 0,
                  left: `${wipePct}%`,
                  width: 2,
                  background: '#22D3EE',
                  boxShadow: '0 0 12px rgba(34, 211, 238, 0.85)',
                  pointerEvents: 'none',
                }}
              />

              {/* Corner Labels */}
              <span
                className="mono"
                style={{
                  position: 'absolute',
                  top: 10,
                  left: 10,
                  padding: '3px 8px',
                  borderRadius: 6,
                  background: 'rgba(6, 10, 18, 0.78)',
                  color: '#22D3EE',
                  fontSize: 11,
                  fontWeight: 600,
                }}
              >
                V2 · {t('AI 合成', 'AI Comp')} ({wipePct}%)
              </span>
              <span
                className="mono"
                style={{
                  position: 'absolute',
                  top: 10,
                  right: 10,
                  padding: '3px 8px',
                  borderRadius: 6,
                  background: 'rgba(6, 10, 18, 0.78)',
                  color: '#E2E8F0',
                  fontSize: 11,
                  fontWeight: 600,
                }}
              >
                V1 · {t('实拍底片', 'Raw Plate')}
              </span>
            </div>

            {/* Wipe Slider Bar */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <button type="button" className="btn btn-ghost btn-sm mono" onClick={() => setWipePct(0)}>
                0% {t('底片', 'Raw')}
              </button>
              <input
                type="range"
                min={0}
                max={100}
                value={wipePct}
                aria-label={t('底片与AI合成擦除滑块', 'Raw Plate vs AI Comp Wipe Slider')}
                onChange={(e) => setWipePct(Number(e.target.value))}
                style={{ flex: 1, accentColor: 'var(--accent)', cursor: 'ew-resize' }}
              />
              <button type="button" className="btn btn-ghost btn-sm mono" onClick={() => setWipePct(50)}>
                50%
              </button>
              <button type="button" className="btn btn-ghost btn-sm mono" onClick={() => setWipePct(100)}>
                100% AI
              </button>
            </div>

            {/* Source In/Out + Handles Precision FFmpeg Trimmer */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                flexWrap: 'wrap',
                padding: '8px 12px',
                borderRadius: 10,
                background: 'var(--bg-canvas)',
                border: '1px solid var(--border-hairline)',
              }}
            >
              <span className="mono" style={{ fontSize: 11, fontWeight: 600, color: 'var(--ink-secondary)' }}>
                {t('底片余帧裁切', 'Plate Handles')}
              </span>
              <input
                type="text"
                className="mono"
                value={tcIn}
                onChange={(e) => setTcIn(e.target.value)}
                placeholder="TC In 00:00:00:00"
                style={{
                  width: 112,
                  height: 28,
                  padding: '0 8px',
                  borderRadius: 6,
                  border: '1px solid var(--border-subtle)',
                  background: 'var(--bg-surface)',
                  color: 'var(--ink-primary)',
                  fontSize: 11.5,
                }}
              />
              <input
                type="text"
                className="mono"
                value={tcOut}
                onChange={(e) => setTcOut(e.target.value)}
                placeholder="TC Out (auto)"
                style={{
                  width: 112,
                  height: 28,
                  padding: '0 8px',
                  borderRadius: 6,
                  border: '1px solid var(--border-subtle)',
                  background: 'var(--bg-surface)',
                  color: 'var(--ink-primary)',
                  fontSize: 11.5,
                }}
              />
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11.5, color: 'var(--ink-secondary)' }}>
                ±
                <input
                  type="number"
                  min={0}
                  max={48}
                  value={handlesFrames}
                  onChange={(e) => setHandlesFrames(Number(e.target.value))}
                  style={{
                    width: 48,
                    height: 28,
                    padding: '0 6px',
                    borderRadius: 6,
                    border: '1px solid var(--border-subtle)',
                    background: 'var(--bg-surface)',
                    color: 'var(--ink-primary)',
                    fontSize: 11.5,
                  }}
                />
                f
              </label>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={trimBusy || !rawUrl}
                onClick={() => void handleTrimPlate()}
              >
                {trimBusy ? <Loader2 size={12} className="spin" /> : <Scissors size={12} />}
                {t('FFmpeg 裁切余帧送 V2V', 'Trim Plate (+Handles)')}
              </button>
              {shot.plateMeta?.trimmedPlateUrl && (
                <span className="runtime-pill mono" style={{ fontSize: 10.5 }}>
                  ✓ {t('已备裁切底片', 'Trimmed ready')}
                </span>
              )}
              {trimNotice && (
                <span style={{ fontSize: 11, color: 'var(--status-approved, #10b981)', flexBasis: '100%' }}>
                  {trimNotice}
                </span>
              )}
            </div>

            {/* On-Set Plate Pack (Slate / Log Color Space / Clean Plate / Gray-Ball Ref) */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                flexWrap: 'wrap',
                padding: '8px 12px',
                borderRadius: 10,
                background: 'var(--bg-canvas)',
                border: '1px solid var(--border-hairline)',
              }}
            >
              <span className="mono" style={{ fontSize: 11, fontWeight: 600, color: 'var(--ink-secondary)' }}>
                {t('现场数据包', 'On-Set Pack')}
              </span>
              <input
                type="text"
                className="mono"
                value={slateTake}
                onChange={(e) => setSlateTake(e.target.value)}
                placeholder={t('场记板 Slate/Take', 'Slate / Take')}
                style={{
                  width: 110,
                  height: 28,
                  padding: '0 8px',
                  borderRadius: 6,
                  border: '1px solid var(--border-subtle)',
                  background: 'var(--bg-surface)',
                  color: 'var(--ink-primary)',
                  fontSize: 11,
                }}
              />
              <select
                value={logColorSpace}
                onChange={(e) => setLogColorSpace(e.target.value)}
                style={{
                  height: 28,
                  padding: '0 8px',
                  borderRadius: 6,
                  border: '1px solid var(--border-subtle)',
                  background: 'var(--bg-surface)',
                  color: 'var(--ink-primary)',
                  fontSize: 11,
                }}
              >
                <option value="Rec.709">Rec.709</option>
                <option value="ARRI LogC4">ARRI LogC4</option>
                <option value="RED IPP2">RED IPP2</option>
                <option value="Sony S-Log3">Sony S-Log3</option>
                <option value="ACEScct">ACEScct</option>
              </select>
              <input
                type="text"
                className="mono"
                value={cleanPlateUrl}
                onChange={(e) => setCleanPlateUrl(e.target.value)}
                placeholder={t('空景 Clean Plate URL', 'Clean Plate URL')}
                style={{
                  flex: 1,
                  minWidth: 130,
                  height: 28,
                  padding: '0 8px',
                  borderRadius: 6,
                  border: '1px solid var(--border-subtle)',
                  background: 'var(--bg-surface)',
                  color: 'var(--ink-primary)',
                  fontSize: 11,
                }}
              />
              <input
                type="text"
                className="mono"
                value={grayBallRefUrl}
                onChange={(e) => setGrayBallRefUrl(e.target.value)}
                placeholder={t('灰球/色卡 Ref URL', 'Gray-Ball Ref URL')}
                style={{
                  flex: 1,
                  minWidth: 130,
                  height: 28,
                  padding: '0 8px',
                  borderRadius: 6,
                  border: '1px solid var(--border-subtle)',
                  background: 'var(--bg-surface)',
                  color: 'var(--ink-primary)',
                  fontSize: 11,
                }}
              />
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={qcBusy}
                onClick={async () => {
                  setQcBusy(true);
                  try {
                    const res = await api.updateShot(shot.id, {
                      plateMeta: {
                        ...(shot.plateMeta || {}),
                        slateTake: slateTake.trim() || undefined,
                        logColorSpace,
                        colorSpace: logColorSpace,
                        cleanPlateUrl: cleanPlateUrl.trim() || undefined,
                        grayBallRefUrl: grayBallRefUrl.trim() || undefined,
                      },
                    });
                    if (res?.state) onWorkspaceUpdated?.(res.state);
                    setTrimNotice(t('已保存单镜现场数据包（Slate / Log / Clean Plate / 灰球）', 'Saved On-Set Plate Pack metadata'));
                  } finally {
                    setQcBusy(false);
                  }
                }}
              >
                <Check size={12} />
                {t('保存数据包', 'Save Pack')}
              </button>
            </div>

            {/* 4-Item Hybrid QC Checklist + Lock Final */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                flexWrap: 'wrap',
                padding: '10px 12px',
                borderRadius: 10,
                background: 'var(--bg-canvas)',
                border: '1px solid var(--border-hairline)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <span className="runtime-pill mono" style={{ fontSize: 11 }}>
                  QC {qcPassedCount}/4
                </span>
                {QC_ITEMS.map((item) => {
                  const checked = qcState[item.key];
                  return (
                    <button
                      key={item.key}
                      type="button"
                      disabled={qcBusy}
                      className={`btn btn-sm ${checked ? 'btn-primary' : 'btn-ghost'}`}
                      onClick={() => void handleToggleQc(item.key)}
                    >
                      {checked && <Check size={11} />}
                      {t(item.zh, item.en)}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                disabled={qcBusy}
                className={`btn btn-sm ${isLocked ? 'btn-secondary' : 'btn-primary'}`}
                onClick={() => void handleToggleLock()}
              >
                {isLocked ? <Unlock size={12} /> : <Lock size={12} />}
                {isLocked ? t('解除锁定', 'Unlock') : t('锁定定稿', 'Lock Final')}
              </button>
            </div>
          </div>
        ) : (
          <>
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
                  {t('抽多版', 'Reroll')}
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${mode === 'inpaint' ? 'btn-primary' : 'btn-ghost'}`}
                  onClick={() => setMode('inpaint')}
                >
                  <Paintbrush size={12} />
                  {t('局部重绘', 'Inpaint')}
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${mode === 'extend' ? 'btn-primary' : 'btn-ghost'}`}
                  onClick={() => setMode('extend')}
                >
                  <Film size={12} />
                  {t('视频延展', 'Extend')}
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
                      {n} {t('版', 'x')}
                    </button>
                  ))}
                </div>
              ) : (
                <input
                  type="text"
                  className="apple-input"
                  style={{ flex: '1 1 220px', height: 30, fontSize: 12 }}
                  placeholder={
                    mode === 'inpaint'
                      ? t('描述要修改的局部细节…', 'Describe the local edit…')
                      : t('描述延展后的动作走向…', 'Describe the extended motion…')
                  }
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
                {busy ? t('生成中…', 'Running…') : t('执行', 'Run')}
              </button>
            </div>

            {/* A/B Take Grid */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))',
                gap: 12,
              }}
            >
              {displayTakes.map((tk, idx) => {
                const isActive = idx === activeTakeIndex || (takes.length === 0 && idx === 0);
                const isVideo = /\.mp4(\?|$)/i.test(tk.previewUrl);
                return (
                  <div
                    key={tk.id}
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
                          src={tk.previewUrl}
                          controls
                          muted
                          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                        />
                      ) : (
                        <img
                          src={tk.previewUrl}
                          alt={tk.label}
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
                          {t('当前选用', 'Active')}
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
                      <span style={{ fontWeight: 600 }}>{tk.label}</span>
                      <span className="mono" style={{ fontSize: 11, color: 'var(--ink-tertiary)' }}>
                        {tk.costUsd > 0 ? `$${tk.costUsd.toFixed(2)}` : tk.model || ''}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
