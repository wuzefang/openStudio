import React, { useEffect, useRef, useState } from 'react';
import {
  Columns2,
  Eraser,
  Layers,
  Loader2,
  Paintbrush,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { Shot, ShotCompLayers, WorkspaceState } from '../types';

type RetouchOp = 'inpaint' | 'cleanup' | 'relight' | 'replace_bg' | 'set_extension';

const OP_ITEMS: Array<{ id: RetouchOp; label: string; placeholder: string }> = [
  { id: 'inpaint', label: '局部精修', placeholder: '描述涂抹区域要修改的内容（如：修复手部细节、替换衣领纹理）…' },
  { id: 'cleanup', label: '去威亚/穿帮', placeholder: '描述要擦除的穿帮物（如：清除威亚钢丝、脚手架与穿帮灯架）…' },
  { id: 'relight', label: '重打光', placeholder: '描述目标光效与色温（如：右侧补琥珀暖轮廓光，暗部压冷青）…' },
  { id: 'replace_bg', label: '白棚/绿幕换景', placeholder: '描述要替换的新环境背景（如：唐风暴雨夜酒楼大堂，保留人物表演）…' },
  { id: 'set_extension', label: '实景扩景', placeholder: '描述向外延展的场景建筑与大气透视（如：向远景延伸整座雾中古城）…' },
];

interface Props {
  episodeId: string;
  shot: Shot;
  onClose: () => void;
  onWorkspaceUpdated?: (next: WorkspaceState) => void;
  onToast?: (msg: string) => void;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export const ShotRetouchModal: React.FC<Props> = ({
  episodeId,
  shot,
  onClose,
  onWorkspaceUpdated,
  onToast,
}) => {
  const initialLayers: ShotCompLayers = {
    plateUrl: shot.compLayers?.plateUrl || shot.sourcePlateUrl || shot.previewUrl || '',
    cleanPlateUrl: shot.compLayers?.cleanPlateUrl || shot.plateMeta?.cleanPlateUrl || '',
    maskDataUrl: shot.compLayers?.maskDataUrl || '',
    aiCompUrl: shot.compLayers?.aiCompUrl || '',
    finalCompUrl: shot.compLayers?.finalCompUrl || shot.previewUrl || '',
    activeOperation: shot.compLayers?.activeOperation || 'inpaint',
    inpaintPrompt: shot.compLayers?.inpaintPrompt || '',
  };

  const [layers, setLayers] = useState<ShotCompLayers>(initialLayers);
  const [activeLayerKey, setActiveLayerKey] = useState<'plate' | 'clean' | 'mask' | 'ai' | 'final'>('plate');
  const [wipeMode, setWipeMode] = useState(false);
  const [wipePct, setWipePct] = useState(50);

  const [tool, setTool] = useState<'brush' | 'eraser'>('brush');
  const [brushSize, setBrushSize] = useState(34);
  const [operation, setOperation] = useState<RetouchOp>(initialLayers.activeOperation || 'inpaint');
  const [prompt, setPrompt] = useState(initialLayers.inpaintPrompt || '');
  const [hasPaintedMask, setHasPaintedMask] = useState(Boolean(initialLayers.maskDataUrl));

  const [running, setRunning] = useState(false);
  const [uploadingLayer, setUploadingLayer] = useState<'plate' | 'clean' | null>(null);
  const [needsSandboxHint, setNeedsSandboxHint] = useState(false);
  const [breakerPrompt, setBreakerPrompt] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawingRef = useRef(false);
  const lastPtRef = useRef<{ x: number; y: number } | null>(null);
  const plateUploadRef = useRef<HTMLInputElement>(null);
  const cleanUploadRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !running) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, running]);

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(1, rect.width);
    const scaleY = canvas.height / Math.max(1, rect.height);
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (wipeMode) return;
    const pt = getCanvasPoint(e);
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!pt || !ctx) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    lastPtRef.current = pt;

    ctx.save();
    ctx.globalCompositeOperation = tool === 'eraser' ? 'destination-out' : 'source-over';
    ctx.fillStyle = 'rgba(255, 69, 58, 0.62)';
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, brushSize / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    if (tool === 'brush') setHasPaintedMask(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current || wipeMode) return;
    const pt = getCanvasPoint(e);
    const prev = lastPtRef.current;
    const ctx = canvasRef.current?.getContext('2d');
    if (!pt || !prev || !ctx) return;

    ctx.save();
    ctx.globalCompositeOperation = tool === 'eraser' ? 'destination-out' : 'source-over';
    ctx.strokeStyle = 'rgba(255, 69, 58, 0.62)';
    ctx.lineWidth = brushSize;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(prev.x, prev.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    ctx.restore();
    lastPtRef.current = pt;
    if (tool === 'brush') setHasPaintedMask(true);
  };

  const handlePointerUp = () => {
    drawingRef.current = false;
    lastPtRef.current = null;
  };

  const handleClearMask = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (canvas && ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    setHasPaintedMask(false);
    setLayers((prev) => ({ ...prev, maskDataUrl: '' }));
  };

  const exportBinaryMaskDataUrl = (): string | undefined => {
    const src = canvasRef.current;
    if (!src || !hasPaintedMask) return undefined;
    const out = document.createElement('canvas');
    out.width = src.width;
    out.height = src.height;
    const octx = out.getContext('2d');
    if (!octx) return undefined;
    octx.fillStyle = '#000000';
    octx.fillRect(0, 0, out.width, out.height);
    octx.drawImage(src, 0, 0);
    // Convert non-black painted alpha regions to crisp white mask for AI inpaint models
    const imgData = octx.getImageData(0, 0, out.width, out.height);
    const d = imgData.data;
    let paintedPixels = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i] > 12 || d[i + 1] > 12 || d[i + 2] > 12) {
        d[i] = 255;
        d[i + 1] = 255;
        d[i + 2] = 255;
        d[i + 3] = 255;
        paintedPixels += 1;
      }
    }
    if (paintedPixels === 0) return undefined;
    octx.putImageData(imgData, 0, 0);
    return out.toDataURL('image/png');
  };

  const handleUploadLayerFile = async (which: 'plate' | 'clean', file: File) => {
    setUploadingLayer(which);
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const res = await api.updateShotCompLayers(shot.id, {
        episodeId,
        ...(which === 'plate' ? { plateUrl: dataUrl } : { cleanPlateUrl: dataUrl }),
      });
      if (res.ok && res.compLayers) {
        setLayers(res.compLayers);
        if (res.state) onWorkspaceUpdated?.(res.state);
        setNotice(which === 'plate' ? '已更新 L1 实拍底板' : '已上传 L2 干净空底板 (Clean Plate)');
      }
    } catch (err: any) {
      setNotice(err?.message || '上传通道图层失败');
    } finally {
      setUploadingLayer(null);
    }
  };

  const handleRunInpaint = async (opts: { sandboxMode?: boolean; overrideCircuitBreaker?: boolean } = {}) => {
    setRunning(true);
    setNeedsSandboxHint(false);
    setBreakerPrompt(null);
    setNotice(null);
    try {
      const maskDataUrl = exportBinaryMaskDataUrl();
      const res = await api.runShotInpaint(shot.id, {
        episodeId,
        operation,
        prompt: prompt.trim() || OP_ITEMS.find((o) => o.id === operation)?.label || '局部精修',
        maskDataUrl,
        baseImageUrl: layers.plateUrl || shot.previewUrl || '',
        sandboxMode: opts.sandboxMode,
        overrideCircuitBreaker: opts.overrideCircuitBreaker,
      });
      if (!res.ok) {
        if (res.circuitBreakerTripped) {
          setBreakerPrompt(res.error || '已触发单镜算力熔断');
          return;
        }
        if (res.needsProviderConfig) {
          setNeedsSandboxHint(true);
          return;
        }
        setNotice(res.error || '局部精修执行失败');
        return;
      }
      if (res.compLayers) setLayers(res.compLayers);
      if (res.state) onWorkspaceUpdated?.(res.state);
      setActiveLayerKey('ai');
      if (res.compLayers?.plateUrl && res.compLayers?.aiCompUrl) {
        setWipeMode(true);
      }
      const msg = res.sandboxUsed
        ? `已完成 $0 沙盒局部精修，已写入 L4 AI 层与 L5 合成成片`
        : `局部精修完成，已写入 L4 AI 层与 L5 合成成片`;
      setNotice(msg);
      onToast?.(msg);
    } catch (err: any) {
      setNotice(err?.message || '局部精修异常');
    } finally {
      setRunning(false);
    }
  };

  const activeDisplayUrl =
    activeLayerKey === 'plate'
      ? layers.plateUrl
      : activeLayerKey === 'clean'
        ? layers.cleanPlateUrl
        : activeLayerKey === 'mask'
          ? layers.maskDataUrl
          : activeLayerKey === 'ai'
            ? layers.aiCompUrl
            : layers.finalCompUrl;

  const canWipe = Boolean(layers.plateUrl && (layers.aiCompUrl || layers.finalCompUrl));
  const currentOpMeta = OP_ITEMS.find((o) => o.id === operation) || OP_ITEMS[0];

  const layerRows: Array<{
    key: 'plate' | 'clean' | 'mask' | 'ai' | 'final';
    code: string;
    title: string;
    url?: string;
    hint: string;
  }> = [
    { key: 'plate', code: 'L1', title: '实拍底板 (Plate)', url: layers.plateUrl, hint: '原片或基础关键帧' },
    { key: 'clean', code: 'L2', title: '干净空底 (Clean Plate)', url: layers.cleanPlateUrl, hint: '去人物/去威亚空镜底' },
    { key: 'mask', code: 'L3', title: '蒙版遮罩 (Mask)', url: layers.maskDataUrl, hint: hasPaintedMask ? '已绘制局部涂抹区域' : '在右侧直接涂抹区域' },
    { key: 'ai', code: 'L4', title: 'AI 精修 / 换景层', url: layers.aiCompUrl, hint: '局部重绘 / 重打光输出' },
    { key: 'final', code: 'L5', title: '合成成片 (Final Comp)', url: layers.finalCompUrl, hint: '当前分镜主输出画面' },
  ];

  return (
    <div className="modal-backdrop" onClick={() => !running && onClose()}>
      <div
        className="surface-card"
        data-testid="shot-retouch-modal"
        style={{
          width: 1080,
          maxWidth: '95vw',
          height: '86vh',
          padding: 0,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          boxShadow: 'var(--shadow-float)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div
          style={{
            padding: '13px 18px',
            borderBottom: '1px solid var(--border-hairline)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            <Layers size={16} color="var(--accent)" />
            <span style={{ fontWeight: 650, fontSize: 15 }}>
              五层混制通道与局部精修 · <span className="mono">{shot.code}</span>
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              className={`btn btn-sm ${wipeMode ? 'btn-primary' : ''}`}
              disabled={!canWipe}
              onClick={() => setWipeMode((v) => !v)}
              title="A/B 卷帘拉杆对比：L1 实拍底板 ↔ L4 AI 精修层"
            >
              <Columns2 size={12} />
              {wipeMode ? '退出 A/B 对比' : 'A/B 卷帘对比'}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-icon btn-sm"
              disabled={running}
              onClick={onClose}
              aria-label="关闭"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {/* Main 2-Column Stage */}
        <div style={{ display: 'flex', flex: 1, minHeight: 0, overflow: 'hidden' }}>
          {/* Left: 5-Layer Compositing Stack Tree */}
          <aside
            style={{
              width: 268,
              flexShrink: 0,
              borderRight: '1px solid var(--border-hairline)',
              background: 'var(--bg-surface-2)',
              padding: 12,
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              overflowY: 'auto',
            }}
          >
            <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--ink-tertiary)', padding: '2px 4px' }}>
              单镜头五层通道树
            </div>
            <input
              ref={plateUploadRef}
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleUploadLayerFile('plate', f);
                e.target.value = '';
              }}
            />
            <input
              ref={cleanUploadRef}
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleUploadLayerFile('clean', f);
                e.target.value = '';
              }}
            />
            {layerRows.map((row) => {
              const active = activeLayerKey === row.key && !wipeMode;
              const populated = Boolean(row.url) || (row.key === 'mask' && hasPaintedMask);
              return (
                <div
                  key={row.key}
                  onClick={() => {
                    setWipeMode(false);
                    setActiveLayerKey(row.key);
                  }}
                  style={{
                    padding: '9px 10px',
                    borderRadius: 10,
                    border: active ? '1px solid var(--accent)' : '1px solid var(--border-hairline)',
                    background: active ? 'var(--accent-soft)' : 'var(--bg-surface)',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                      <span
                        className="mono"
                        style={{
                          fontSize: 10,
                          fontWeight: 700,
                          padding: '1px 5px',
                          borderRadius: 4,
                          background: populated ? 'var(--status-edited-bg)' : 'var(--bg-subtle)',
                          color: populated ? 'var(--status-edited)' : 'var(--ink-tertiary)',
                        }}
                      >
                        {row.code}
                      </span>
                      <span style={{ fontSize: 12, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {row.title}
                      </span>
                    </div>
                    {row.key === 'plate' && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ height: 22, padding: '0 6px', fontSize: 10.5 }}
                        disabled={uploadingLayer === 'plate'}
                        onClick={(e) => {
                          e.stopPropagation();
                          plateUploadRef.current?.click();
                        }}
                      >
                        <Upload size={10} />
                      </button>
                    )}
                    {row.key === 'clean' && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ height: 22, padding: '0 6px', fontSize: 10.5 }}
                        disabled={uploadingLayer === 'clean'}
                        onClick={(e) => {
                          e.stopPropagation();
                          cleanUploadRef.current?.click();
                        }}
                      >
                        <Upload size={10} />
                      </button>
                    )}
                    {row.key === 'mask' && hasPaintedMask && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ height: 22, padding: '0 6px', fontSize: 10.5, color: 'var(--danger)' }}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleClearMask();
                        }}
                        title="清空蒙版"
                      >
                        <Trash2 size={10} />
                      </button>
                    )}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    {row.url ? (
                      <img
                        src={row.url}
                        alt={row.title}
                        style={{
                          width: 44,
                          height: 26,
                          borderRadius: 5,
                          objectFit: 'cover',
                          border: '1px solid var(--border-hairline)',
                          flexShrink: 0,
                        }}
                      />
                    ) : null}
                    <span style={{ fontSize: 11, color: 'var(--ink-tertiary)' }}>{row.hint}</span>
                  </div>
                </div>
              );
            })}
          </aside>

          {/* Right: Interactive Mask Canvas or A/B Wipe Comparator */}
          <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', background: '#07080b' }}>
            {/* Brush Toolbar */}
            <div
              style={{
                padding: '8px 14px',
                borderBottom: '1px solid var(--border-hairline)',
                background: 'var(--bg-surface)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                flexWrap: 'wrap',
              }}
            >
              {wipeMode ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1 }}>
                  <span style={{ fontSize: 12, fontWeight: 600 }}>A/B 卷帘拉杆：L1 底板 ↔ L4 AI 精修层</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={wipePct}
                    onChange={(e) => setWipePct(Number(e.target.value))}
                    style={{ width: 180 }}
                  />
                  <span className="mono" style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>
                    {wipePct}%
                  </span>
                </div>
              ) : (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <div className="segmented">
                    <button
                      type="button"
                      className={`seg-btn ${tool === 'brush' ? 'active' : ''}`}
                      onClick={() => setTool('brush')}
                    >
                      <Paintbrush size={11} style={{ marginRight: 4, verticalAlign: -1 }} />
                      涂抹蒙版
                    </button>
                    <button
                      type="button"
                      className={`seg-btn ${tool === 'eraser' ? 'active' : ''}`}
                      onClick={() => setTool('eraser')}
                    >
                      <Eraser size={11} style={{ marginRight: 4, verticalAlign: -1 }} />
                      橡皮擦
                    </button>
                  </div>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--ink-secondary)' }}>
                    <span>笔刷</span>
                    <input
                      type="range"
                      min={12}
                      max={84}
                      value={brushSize}
                      onChange={(e) => setBrushSize(Number(e.target.value))}
                      style={{ width: 92 }}
                    />
                    <span className="mono">{brushSize}px</span>
                  </label>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    disabled={!hasPaintedMask}
                    onClick={handleClearMask}
                  >
                    <RotateCcw size={11} />
                    清空蒙版
                  </button>
                </div>
              )}
              <span className="mono" style={{ fontSize: 11, color: 'var(--ink-tertiary)' }}>
                {wipeMode ? 'Wipe Compare' : `正在查看 ${activeLayerKey.toUpperCase()} · 可直接在画面上涂抹精修区域`}
              </span>
            </div>

            {/* Viewport Stage */}
            <div
              style={{
                flex: 1,
                minHeight: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: 16,
                overflow: 'hidden',
              }}
            >
              {wipeMode && canWipe ? (
                <div
                  data-testid="ab-wipe-viewport"
                  style={{
                    position: 'relative',
                    width: '100%',
                    maxWidth: 720,
                    aspectRatio: '16 / 9',
                    borderRadius: 10,
                    overflow: 'hidden',
                    border: '1px solid var(--border-strong)',
                    background: '#0c0e13',
                  }}
                >
                  <img
                    src={layers.aiCompUrl || layers.finalCompUrl}
                    alt="AI Comp"
                    style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain' }}
                  />
                  <div
                    style={{
                      position: 'absolute',
                      inset: 0,
                      clipPath: `inset(0 ${100 - wipePct}% 0 0)`,
                    }}
                  >
                    <img
                      src={layers.plateUrl}
                      alt="Original Plate"
                      style={{ width: '100%', height: '100%', objectFit: 'contain' }}
                    />
                  </div>
                  <div
                    style={{
                      position: 'absolute',
                      top: 0,
                      bottom: 0,
                      left: `${wipePct}%`,
                      width: 2,
                      background: 'var(--accent)',
                      pointerEvents: 'none',
                    }}
                  />
                  <span className="dd-hud-pill mono" style={{ position: 'absolute', top: 10, left: 10 }}>
                    L1 底板
                  </span>
                  <span className="dd-hud-pill mono" style={{ position: 'absolute', top: 10, right: 10 }}>
                    L4 AI 精修层
                  </span>
                </div>
              ) : (
                <div
                  style={{
                    position: 'relative',
                    width: '100%',
                    maxWidth: 720,
                    aspectRatio: '16 / 9',
                    borderRadius: 10,
                    overflow: 'hidden',
                    border: '1px solid var(--border-strong)',
                    background: '#0c0e13',
                  }}
                >
                  {activeDisplayUrl ? (
                    <img
                      src={activeDisplayUrl}
                      alt={shot.title}
                      style={{
                        position: 'absolute',
                        inset: 0,
                        width: '100%',
                        height: '100%',
                        objectFit: 'contain',
                        pointerEvents: 'none',
                        userSelect: 'none',
                      }}
                    />
                  ) : (
                    <div
                      style={{
                        position: 'absolute',
                        inset: 0,
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 8,
                        color: 'var(--ink-tertiary)',
                        fontSize: 12.5,
                      }}
                    >
                      <span>该通道暂无图像，可直接涂抹蒙版并执行局部精修或上传 L1 底板</span>
                    </div>
                  )}
                  <canvas
                    ref={canvasRef}
                    width={960}
                    height={540}
                    data-testid="retouch-mask-canvas"
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    onPointerLeave={handlePointerUp}
                    style={{
                      position: 'absolute',
                      inset: 0,
                      width: '100%',
                      height: '100%',
                      cursor: tool === 'eraser' ? 'cell' : 'crosshair',
                      touchAction: 'none',
                    }}
                  />
                </div>
              )}
            </div>

            {/* Alerts (Sandbox Opt-In / Circuit Breaker / Status) */}
            {needsSandboxHint && (
              <div
                style={{
                  margin: '0 16px 8px',
                  padding: '8px 12px',
                  borderRadius: 9,
                  background: 'rgba(16, 185, 129, 0.14)',
                  border: '1px solid rgba(16, 185, 129, 0.35)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  fontSize: 12,
                }}
              >
                <span>未配置生图模型 API Key，可用「$0 沙盒模式」先跑通局部蒙版精修与 A/B 通道对比：</span>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  style={{ background: '#10b981', borderColor: '#10b981' }}
                  disabled={running}
                  onClick={() => void handleRunInpaint({ sandboxMode: true })}
                >
                  $0 沙盒局部精修
                </button>
              </div>
            )}

            {breakerPrompt && (
              <div
                style={{
                  margin: '0 16px 8px',
                  padding: '8px 12px',
                  borderRadius: 9,
                  background: 'rgba(255, 69, 58, 0.12)',
                  border: '1px solid rgba(255, 69, 58, 0.35)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  fontSize: 12,
                }}
              >
                <span>{breakerPrompt}</span>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={running}
                  onClick={() => void handleRunInpaint({ overrideCircuitBreaker: true })}
                >
                  解除本镜熔断并继续
                </button>
              </div>
            )}

            {notice && (
              <div
                style={{
                  margin: '0 16px 8px',
                  padding: '7px 12px',
                  borderRadius: 8,
                  background: 'var(--bg-surface)',
                  border: '1px solid var(--border-hairline)',
                  fontSize: 12,
                  color: 'var(--ink-primary)',
                }}
              >
                {notice}
              </div>
            )}

            {/* Bottom Prompt & Operation Bar */}
            <div
              style={{
                padding: '12px 16px',
                borderTop: '1px solid var(--border-hairline)',
                background: 'var(--bg-surface)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {OP_ITEMS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`take-chip ${operation === item.id ? 'active' : ''}`}
                    onClick={() => setOperation(item.id)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  className="apple-input"
                  style={{ flex: 1 }}
                  placeholder={currentOpMeta.placeholder}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !running) {
                      e.preventDefault();
                      void handleRunInpaint();
                    }
                  }}
                />
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={running}
                  onClick={() => void handleRunInpaint()}
                >
                  {running ? <Loader2 size={13} className="studio-spin" /> : <Sparkles size={13} />}
                  {running ? '精修中…' : '执行局部精修'}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
