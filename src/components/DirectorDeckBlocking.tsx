import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Image as ImageIcon,
  Plus,
  RotateCw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { AssetCard } from '../types';
import { AppleSelect } from './AppleSelect';

export interface BlockingActor {
  id: string;
  assetId?: string;
  name: string;
  roleKind?: 'character' | 'prop' | 'product';
  x: number; // 0..100 left -> right
  y: number; // 0..100 background(0) -> foreground(100)
  facing: number; // degrees, 90 = towards camera (down), -90 = away
  color: string;
  previewUrl?: string;
}

export interface BlockingCamera {
  x: number;
  y: number;
  angle: number; // degrees, -90 = looking up toward background
  lens: '18mm' | '24mm' | '35mm' | '50mm' | '85mm' | '100mm';
  move: string;
}

export interface DeckBlockingState {
  enabled: boolean;
  description: string;
  camera: BlockingCamera;
  actors: BlockingActor[];
  snapshotUrl?: string;
}

const ACTOR_COLORS = ['#0a84ff', '#f59e0b', '#10b981', '#8b5cf6', '#ef4444', '#06b6d4'];

const LENS_OPTIONS: Array<{ value: BlockingCamera['lens']; label: string; fovRad: number }> = [
  { value: '18mm', label: '18mm 超广', fovRad: 0.62 },
  { value: '24mm', label: '24mm 广角', fovRad: 0.5 },
  { value: '35mm', label: '35mm 电影', fovRad: 0.38 },
  { value: '50mm', label: '50mm 标准', fovRad: 0.28 },
  { value: '85mm', label: '85mm 人像', fovRad: 0.2 },
  { value: '100mm', label: '100mm 长焦', fovRad: 0.15 },
];

const CAMERA_MOVE_PRESETS = ['固定', '缓推', '拉远', '横移', '跟拍', '环绕', '微仰'];

function horizontalZoneLabel(x: number): string {
  if (x < 28) return '画左';
  if (x < 43) return '居中偏左';
  if (x <= 57) return '居中';
  if (x <= 72) return '居中偏右';
  return '画右';
}

function depthZoneLabel(y: number): string {
  if (y < 33) return '背景';
  if (y < 67) return '中景';
  return '台前前景';
}

function facingLabel(deg: number): string {
  const norm = ((deg % 360) + 360) % 360;
  if (norm >= 45 && norm <= 135) return '面向镜头';
  if (norm >= 225 && norm <= 315) return '背对镜头';
  if (norm > 135 && norm < 225) return '侧身朝左';
  return '侧身朝右';
}

function cameraHorizontalLabel(x: number): string {
  if (x < 35) return '左侧机位';
  if (x > 65) return '右侧机位';
  return '中轴机位';
}

export function compileBlockingDescription(blocking: DeckBlockingState): string {
  const { actors, camera } = blocking;
  const sorted = [...actors].sort((a, b) => b.y - a.y || a.x - b.x);
  const parts: string[] = [];

  for (const actor of sorted) {
    const depth = depthZoneLabel(actor.y);
    const horiz = horizontalZoneLabel(actor.x);
    const face = facingLabel(actor.facing);
    parts.push(`${depth}${horiz}为 @${actor.name}（${face}）`);
  }

  const camPos = cameraHorizontalLabel(camera.x);
  const camDepth = camera.y > 75 ? '低前景贴近' : camera.y > 50 ? '中距标准' : '纵深高位';
  const camMoveText = camera.move && camera.move !== '固定' ? `${camera.move}运镜` : '固定机位稳定构图';
  parts.push(`${camera.lens} ${camPos}位于${camDepth}，采用${camMoveText}`);

  if (actors.length >= 2) {
    const dx = Math.abs(actors[0].x - actors[1].x);
    const dy = Math.abs(actors[0].y - actors[1].y);
    if (dx > 20 && dy < 18) {
      parts.push('严格保持 180° 对峙轴线');
    } else if (dy >= 22) {
      parts.push('形成前后纵深透视层次');
    }
  }

  return `${parts.join('，')}。`;
}

function renderBlockingCanvasDataUrl(blocking: DeckBlockingState, shotCode: string): string {
  const w = 960;
  const h = 540;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  // Clean high-contrast studio schematic dark-slate background
  ctx.fillStyle = '#12141a';
  ctx.fillRect(0, 0, w, h);

  // Depth zones
  const bandH = h / 3;
  ctx.fillStyle = 'rgba(99, 102, 241, 0.08)';
  ctx.fillRect(0, 0, w, bandH);
  ctx.fillStyle = 'rgba(10, 132, 255, 0.06)';
  ctx.fillRect(0, bandH, w, bandH);
  ctx.fillStyle = 'rgba(245, 158, 11, 0.08)';
  ctx.fillRect(0, bandH * 2, w, bandH);

  // Dashed horizontal & vertical rule-of-thirds guides
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = 1.5;
  ctx.setLineDash([6, 6]);
  for (let i = 1; i <= 2; i++) {
    ctx.beginPath();
    ctx.moveTo(0, bandH * i);
    ctx.lineTo(w, bandH * i);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo((w / 3) * i, 0);
    ctx.lineTo((w / 3) * i, h);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // Zone labels
  ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
  ctx.font = '600 14px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('背景区 · BACKGROUND', w - 18, 26);
  ctx.fillText('中景区 · MIDGROUND', w - 18, bandH + 26);
  ctx.fillText('前景区 · FOREGROUND', w - 18, bandH * 2 + 26);

  // Shot code badge
  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
  ctx.font = '700 15px ui-monospace, Menlo, monospace';
  ctx.fillText(`AUTEUR 2D BLOCKING · ${shotCode} · ${blocking.camera.lens} · ${blocking.camera.move}`, 18, 28);

  // 180-degree axis line
  if (blocking.actors.length >= 2) {
    const a0 = blocking.actors[0];
    const a1 = blocking.actors[1];
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.75)';
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.moveTo((a0.x / 100) * w, (a0.y / 100) * h);
    ctx.lineTo((a1.x / 100) * w, (a1.y / 100) * h);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Camera FOV Cone
  const camX = (blocking.camera.x / 100) * w;
  const camY = (blocking.camera.y / 100) * h;
  const lensMeta = LENS_OPTIONS.find((l) => l.value === blocking.camera.lens) || LENS_OPTIONS[2];
  const rad = (blocking.camera.angle * Math.PI) / 180;
  const coneLen = 300;
  const x1 = camX + Math.cos(rad - lensMeta.fovRad) * coneLen;
  const y1 = camY + Math.sin(rad - lensMeta.fovRad) * coneLen;
  const x2 = camX + Math.cos(rad + lensMeta.fovRad) * coneLen;
  const y2 = camY + Math.sin(rad + lensMeta.fovRad) * coneLen;

  const grad = ctx.createRadialGradient(camX, camY, 10, camX, camY, coneLen);
  grad.addColorStop(0, 'rgba(10, 132, 255, 0.36)');
  grad.addColorStop(1, 'rgba(10, 132, 255, 0.03)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(camX, camY);
  ctx.lineTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = 'rgba(10, 132, 255, 0.78)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Actors
  for (const actor of blocking.actors) {
    const ax = (actor.x / 100) * w;
    const ay = (actor.y / 100) * h;
    const fRad = (actor.facing * Math.PI) / 180;

    // Facing arrow
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(ax + Math.cos(fRad) * 34, ay + Math.sin(fRad) * 34);
    ctx.stroke();

    // Actor marker circle
    ctx.fillStyle = actor.color || '#0a84ff';
    ctx.beginPath();
    ctx.arc(ax, ay, 22, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3;
    ctx.stroke();

    // Label pill
    const label = `@${actor.name}`;
    ctx.font = '700 15px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    const textW = ctx.measureText(label).width;
    const pillW = textW + 20;
    const pillX = ax - pillW / 2;
    const pillY = ay + 28;

    ctx.fillStyle = 'rgba(18, 20, 26, 0.9)';
    ctx.strokeStyle = actor.color || '#0a84ff';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(pillX, pillY, pillW, 26, 13);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#f5f5f7';
    ctx.textAlign = 'center';
    ctx.fillText(label, ax, pillY + 18);
  }

  // Camera marker
  ctx.fillStyle = '#18181b';
  ctx.strokeStyle = '#0a84ff';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(camX - 44, camY - 18, 88, 36, 10);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.font = '700 14px ui-monospace, Menlo, monospace';
  ctx.textAlign = 'center';
  ctx.fillText(`CAM ${blocking.camera.lens}`, camX, camY + 5);

  return canvas.toDataURL('image/png');
}

interface Props {
  shotCode: string;
  blocking: DeckBlockingState;
  availableAssets: AssetCard[];
  onChange: (next: DeckBlockingState) => void;
  onCompileDescription: (compiledText: string, nextBlocking: DeckBlockingState) => void;
  onCaptureSnapshot: (dataUrl: string, nextBlocking: DeckBlockingState) => void;
}

export const DirectorDeckBlocking: React.FC<Props> = ({
  shotCode,
  blocking,
  availableAssets,
  onChange,
  onCompileDescription,
  onCaptureSnapshot,
}) => {
  const stageRef = useRef<HTMLDivElement>(null);
  const addMenuRef = useRef<HTMLDivElement>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [selectedActorId, setSelectedActorId] = useState<string | null>(
    blocking.actors[0]?.id || null
  );
  const [addMenuOpen, setAddMenuOpen] = useState(false);

  useEffect(() => {
    if (!addMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (addMenuRef.current && !addMenuRef.current.contains(e.target as Node)) {
        setAddMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAddMenuOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [addMenuOpen]);

  const lensMeta = useMemo(
    () => LENS_OPTIONS.find((l) => l.value === blocking.camera.lens) || LENS_OPTIONS[2],
    [blocking.camera.lens]
  );

  const selectedActor = useMemo(
    () => blocking.actors.find((a) => a.id === selectedActorId) || null,
    [blocking.actors, selectedActorId]
  );

  const updatePointerCoords = (clientX: number, clientY: number) => {
    if (!draggingId || !stageRef.current) return;
    const rect = stageRef.current.getBoundingClientRect();
    const x = Math.max(6, Math.min(94, Math.round(((clientX - rect.left) / rect.width) * 100)));
    const y = Math.max(8, Math.min(92, Math.round(((clientY - rect.top) / rect.height) * 100)));

    if (draggingId === '__camera__') {
      onChange({
        ...blocking,
        camera: { ...blocking.camera, x, y },
      });
    } else {
      onChange({
        ...blocking,
        actors: blocking.actors.map((a) => (a.id === draggingId ? { ...a, x, y } : a)),
      });
    }
  };

  const handleAddActor = (asset?: AssetCard) => {
    const idx = blocking.actors.length;
    const newActor: BlockingActor = {
      id: `blk_${Date.now().toString(36)}_${idx}`,
      assetId: asset?.id,
      name: asset?.name || `主体 ${idx + 1}`,
      roleKind: asset?.kind === 'prop' ? 'prop' : 'character',
      x: Math.min(82, 28 + (idx % 4) * 18),
      y: Math.min(76, 38 + Math.floor(idx / 4) * 18),
      facing: 90,
      color: ACTOR_COLORS[idx % ACTOR_COLORS.length],
      previewUrl: asset?.previewUrl,
    };
    onChange({
      ...blocking,
      actors: [...blocking.actors, newActor],
    });
    setSelectedActorId(newActor.id);
    setAddMenuOpen(false);
  };

  const handleRemoveActor = (id: string) => {
    const nextActors = blocking.actors.filter((a) => a.id !== id);
    onChange({ ...blocking, actors: nextActors });
    if (selectedActorId === id) {
      setSelectedActorId(nextActors[0]?.id || null);
    }
  };

  const handleRotateSelectedActor = () => {
    if (!selectedActor) return;
    const nextFacing = ((selectedActor.facing + 45 + 180) % 360) - 180;
    onChange({
      ...blocking,
      actors: blocking.actors.map((a) =>
        a.id === selectedActor.id ? { ...a, facing: nextFacing } : a
      ),
    });
  };

  const handleCompile = () => {
    const text = compileBlockingDescription(blocking);
    const next: DeckBlockingState = { ...blocking, description: text, enabled: true };
    onCompileDescription(text, next);
  };

  const handleCapture = () => {
    const dataUrl = renderBlockingCanvasDataUrl(blocking, shotCode);
    if (!dataUrl) return;
    const next: DeckBlockingState = { ...blocking, snapshotUrl: dataUrl };
    onCaptureSnapshot(dataUrl, next);
  };

  // Compute SVG camera FOV cone
  const rad = (blocking.camera.angle * Math.PI) / 180;
  const coneLen = 36;
  const x1 = blocking.camera.x + Math.cos(rad - lensMeta.fovRad) * coneLen;
  const y1 = blocking.camera.y + Math.sin(rad - lensMeta.fovRad) * coneLen;
  const x2 = blocking.camera.x + Math.cos(rad + lensMeta.fovRad) * coneLen;
  const y2 = blocking.camera.y + Math.sin(rad + lensMeta.fovRad) * coneLen;

  const stageableAssets = availableAssets.filter(
    (a) => a.kind !== 'voice' && !blocking.actors.some((act) => act.assetId === a.id)
  );

  return (
    <div className="dd-blocking-shell">
      <div className="dd-blocking-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <AppleSelect
            className="dd-mini-select mono"
            value={blocking.camera.lens}
            onChange={(val) =>
              onChange({
                ...blocking,
                camera: { ...blocking.camera, lens: val as BlockingCamera['lens'] },
              })
            }
            title="镜头焦段"
          >
            {LENS_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </AppleSelect>

          <AppleSelect
            className="dd-mini-select"
            value={blocking.camera.move}
            onChange={(val) =>
              onChange({
                ...blocking,
                camera: { ...blocking.camera, move: val },
              })
            }
            title="机位运动意图"
          >
            {CAMERA_MOVE_PRESETS.map((mv) => (
              <option key={mv} value={mv}>
                运镜：{mv}
              </option>
            ))}
          </AppleSelect>

          <div className="dd-popover-anchor" ref={addMenuRef}>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setAddMenuOpen((v) => !v)}
            >
              <Plus size={12} />
              放主体
            </button>
            {addMenuOpen && (
              <div className="dd-popover align-left" style={{ width: 220 }}>
                <div className="dd-popover-group-label">从项目资产放入舞台</div>
                {stageableAssets.length > 0 ? (
                  stageableAssets.map((asset) => (
                    <button
                      key={asset.id}
                      type="button"
                      className="dd-popover-item"
                      onClick={() => handleAddActor(asset)}
                    >
                      <span style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                        <span className="dd-popover-thumb">
                          {asset.previewUrl ? (
                            <img src={asset.previewUrl} alt={asset.name} />
                          ) : (
                            asset.name.slice(0, 1)
                          )}
                        </span>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {asset.name}
                        </span>
                      </span>
                      <span style={{ fontSize: 10, color: 'var(--ink-tertiary)' }}>
                        {asset.kind === 'character' ? '角色' : asset.kind === 'prop' ? '道具' : '场景'}
                      </span>
                    </button>
                  ))
                ) : (
                  <div style={{ fontSize: 11, color: 'var(--ink-tertiary)', padding: '4px 8px' }}>
                    暂无未上台的资产
                  </div>
                )}
                <div style={{ borderTop: '1px solid var(--border-hairline)', marginTop: 2, paddingTop: 4 }}>
                  <button
                    type="button"
                    className="dd-popover-item"
                    onClick={() => handleAddActor(undefined)}
                  >
                    <span>+ 自定义角色 / 商品站位</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-sm"
            onClick={handleCapture}
            title="将 2D 俯视站位图渲染为 PNG 参考帧并加入上方配方托盘"
          >
            <ImageIcon size={12} />
            截取站位参考帧
          </button>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={handleCompile}
            title="根据当前舞台坐标与机位参数自动编译精准开场站位文本"
          >
            <Sparkles size={12} />
            自动编译站位描述
          </button>
        </div>
      </div>

      {/* Interactive 2D Top-Down Stage */}
      <div
        ref={stageRef}
        className="dd-blocking-stage"
        onPointerMove={(e) => {
          if (draggingId) updatePointerCoords(e.clientX, e.clientY);
        }}
        onPointerUp={() => setDraggingId(null)}
        onPointerCancel={() => setDraggingId(null)}
      >
        <div className="dd-blocking-zone zone-bg">背景区 · BG</div>
        <div className="dd-blocking-zone zone-mid">中景区 · MID</div>
        <div className="dd-blocking-zone zone-fg">前景区 · FG</div>

        <div className="dd-blocking-grid-cols">
          <div className="dd-blocking-grid-col">画左</div>
          <div className="dd-blocking-grid-col">中轴</div>
          <div className="dd-blocking-grid-col">画右</div>
        </div>

        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', zIndex: 2 }}
        >
          {/* 180-degree axis reference */}
          {blocking.actors.length >= 2 && (
            <line
              x1={blocking.actors[0].x}
              y1={blocking.actors[0].y}
              x2={blocking.actors[1].x}
              y2={blocking.actors[1].y}
              stroke="#f59e0b"
              strokeDasharray="2 1.8"
              strokeWidth="0.65"
              opacity="0.78"
            />
          )}

          {/* Camera FOV Cone */}
          <polygon
            points={`${blocking.camera.x},${blocking.camera.y} ${x1},${y1} ${x2},${y2}`}
            fill="rgba(10, 132, 255, 0.16)"
            stroke="rgba(10, 132, 255, 0.72)"
            strokeWidth="0.55"
          />

          {/* Actor facing direction vectors */}
          {blocking.actors.map((actor) => {
            const fRad = (actor.facing * Math.PI) / 180;
            const fx = actor.x + Math.cos(fRad) * 7;
            const fy = actor.y + Math.sin(fRad) * 9;
            return (
              <line
                key={`dir_${actor.id}`}
                x1={actor.x}
                y1={actor.y}
                x2={fx}
                y2={fy}
                stroke={actor.color}
                strokeWidth="0.8"
                strokeLinecap="round"
              />
            );
          })}
        </svg>

        {blocking.actors.map((actor) => (
          <div
            key={actor.id}
            className={`dd-blocking-actor ${selectedActorId === actor.id ? 'selected' : ''}`}
            style={{ left: `${actor.x}%`, top: `${actor.y}%`, background: actor.color }}
            onPointerDown={(e) => {
              e.stopPropagation();
              (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
              setSelectedActorId(actor.id);
              setDraggingId(actor.id);
            }}
            title={`拖拽调整 @${actor.name} 位置 (${depthZoneLabel(actor.y)}·${horizontalZoneLabel(actor.x)})`}
          >
            <span className="dd-blocking-actor-dot">
              {actor.previewUrl ? (
                <img src={actor.previewUrl} alt={actor.name} />
              ) : (
                actor.name.slice(0, 1)
              )}
            </span>
            <span>@{actor.name}</span>
          </div>
        ))}

        <div
          className="dd-blocking-cam mono"
          style={{ left: `${blocking.camera.x}%`, top: `${blocking.camera.y}%` }}
          onPointerDown={(e) => {
            e.stopPropagation();
            (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
            setDraggingId('__camera__');
          }}
          title="拖拽调整摄影机机位"
        >
          <Camera size={11} />
          CAM {blocking.camera.lens}
        </div>
      </div>

      {/* Bottom Precision Controls */}
      <div className="dd-blocking-controls">
        <div className="dd-blocking-slider-group">
          <span className="mono" style={{ whiteSpace: 'nowrap' }}>
            机位朝向 {blocking.camera.angle}°
          </span>
          <input
            type="range"
            min={-180}
            max={180}
            value={blocking.camera.angle}
            onChange={(e) =>
              onChange({
                ...blocking,
                camera: { ...blocking.camera, angle: Number(e.target.value) },
              })
            }
            style={{ flex: 1 }}
          />
        </div>

        <div className="dd-blocking-actor-pills">
          {blocking.actors.map((actor) => (
            <span
              key={actor.id}
              className={`dd-blocking-actor-chip ${selectedActorId === actor.id ? 'selected' : ''}`}
              onClick={() => setSelectedActorId(actor.id)}
              style={{ cursor: 'pointer' }}
            >
              <span
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: '50%',
                  background: actor.color,
                  display: 'inline-block',
                }}
              />
              <input
                value={actor.name}
                onChange={(e) =>
                  onChange({
                    ...blocking,
                    actors: blocking.actors.map((a) =>
                      a.id === actor.id ? { ...a, name: e.target.value } : a
                    ),
                  })
                }
                style={{
                  width: Math.max(44, Math.min(86, actor.name.length * 12 + 12)),
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--ink-primary)',
                  fontSize: 11,
                  fontWeight: 600,
                  outline: 'none',
                  padding: 0,
                }}
              />
              {selectedActorId === actor.id && (
                <button
                  type="button"
                  className="btn btn-ghost btn-icon"
                  style={{ width: 18, height: 18 }}
                  title={`旋转朝向（当前：${facingLabel(actor.facing)}）`}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleRotateSelectedActor();
                  }}
                >
                  <RotateCw size={10} />
                </button>
              )}
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                style={{ width: 18, height: 18, color: 'var(--ink-tertiary)' }}
                title="从舞台移除"
                onClick={(e) => {
                  e.stopPropagation();
                  handleRemoveActor(actor.id);
                }}
              >
                <Trash2 size={10} />
              </button>
            </span>
          ))}
        </div>
      </div>
    </div>
  );
};
