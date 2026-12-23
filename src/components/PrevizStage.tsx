import React, { useRef, useState } from 'react';
import { Camera, Plus, Save, Video } from 'lucide-react';
import type { PrevizBlocking, Shot } from '../types';
import { AppleSelect } from './AppleSelect';

const DEFAULT_BLOCKING: PrevizBlocking = {
  camera: { x: 50, y: 78, angle: -90, lens: '35mm' },
  actors: [
    { id: 'act_1', label: '主角', x: 48, y: 42, color: '#0a84ff' },
    { id: 'act_2', label: '对手/道具', x: 64, y: 28, color: '#ff9f0a' },
  ],
};

interface Props {
  shot: Shot;
  onSavePreviz: (previz: PrevizBlocking, generatedNote: string) => Promise<void>;
}

export const PrevizStage: React.FC<Props> = ({ shot, onSavePreviz }) => {
  const boardRef = useRef<HTMLDivElement>(null);
  const [blocking, setBlocking] = useState<PrevizBlocking>(shot.previz || DEFAULT_BLOCKING);
  const [dragging, setDragging] = useState<string | null>(null);

  const handlePointerMove = (e: React.MouseEvent) => {
    if (!dragging || !boardRef.current) return;
    const rect = boardRef.current.getBoundingClientRect();
    const x = Math.max(8, Math.min(92, Math.round(((e.clientX - rect.left) / rect.width) * 100)));
    const y = Math.max(10, Math.min(90, Math.round(((e.clientY - rect.top) / rect.height) * 100)));

    if (dragging === 'camera') {
      setBlocking((prev) => ({ ...prev, camera: { ...prev.camera, x, y } }));
    } else {
      setBlocking((prev) => ({
        ...prev,
        actors: prev.actors.map((a) => (a.id === dragging ? { ...a, x, y } : a)),
      }));
    }
  };

  const addActor = () => {
    const colors = ['#30d158', '#ff375f', '#5e5ce6', '#32ade6'];
    const idx = blocking.actors.length + 1;
    setBlocking((prev) => ({
      ...prev,
      actors: [
        ...prev.actors,
        {
          id: `act_${Date.now().toString(36)}`,
          label: `角色 ${idx}`,
          x: 32 + idx * 10,
          y: 36,
          color: colors[idx % colors.length],
        },
      ],
    }));
  };

  const buildSpatialSummary = () => {
    const cam = blocking.camera;
    const actorsStr = blocking.actors.map((a) => `${a.label}(${a.x}%,${a.y}%)`).join('、');
    return `[2D机位预演] 焦段 ${cam.lens}，机位(${cam.x}%,${cam.y}%) 朝向 ${cam.angle}°，调度站位：${actorsStr}`;
  };

  const rad = (blocking.camera.angle * Math.PI) / 180;
  const coneLen = 26;
  const x1 = blocking.camera.x + Math.cos(rad - 0.35) * coneLen;
  const y1 = blocking.camera.y + Math.sin(rad - 0.35) * coneLen;
  const x2 = blocking.camera.x + Math.cos(rad + 0.35) * coneLen;
  const y2 = blocking.camera.y + Math.sin(rad + 0.35) * coneLen;

  return (
    <div className="surface-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <div>
          <div style={{ fontWeight: 700, fontSize: 14, display: 'flex', alignItems: 'center', gap: 6 }}>
            <Video size={14} color="var(--accent)" />
            2D 俯视机位调度预演 · {shot.code} ({shot.title})
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>
            在花算力生视频前，拖动摄影机与人物站位锁定 180° 轴线与空间透视
          </div>
        </div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <AppleSelect
            className="apple-select"
            style={{ width: 92, padding: '4px 8px', fontSize: 11.5 }}
            value={blocking.camera.lens}
            onChange={(val) =>
              setBlocking({ ...blocking, camera: { ...blocking.camera, lens: val } })
            }
          >
            <option value="24mm">24mm 广角</option>
            <option value="35mm">35mm 电影</option>
            <option value="50mm">50mm 标准</option>
            <option value="85mm">85mm 特写</option>
          </AppleSelect>
          <button type="button" className="btn btn-sm" onClick={addActor}>
            <Plus size={12} />
            加站位
          </button>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => void onSavePreviz(blocking, buildSpatialSummary())}
          >
            <Save size={12} />
            锁定机位写入提示词
          </button>
        </div>
      </div>

      <div
        ref={boardRef}
        className="previz-board"
        onMouseMove={handlePointerMove}
        onMouseUp={() => setDragging(null)}
        onMouseLeave={() => setDragging(null)}
      >
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}>
          {/* 180-degree Axis reference line */}
          {blocking.actors.length >= 2 && (
            <line
              x1={blocking.actors[0].x}
              y1={blocking.actors[0].y}
              x2={blocking.actors[1].x}
              y2={blocking.actors[1].y}
              stroke="#ff9f0a"
              strokeDasharray="2 2"
              strokeWidth="0.6"
              opacity="0.7"
            />
          )}
          {/* Camera FOV Cone */}
          <polygon
            points={`${blocking.camera.x},${blocking.camera.y} ${x1},${y1} ${x2},${y2}`}
            fill="rgba(10, 132, 255, 0.2)"
            stroke="rgba(10, 132, 255, 0.7)"
            strokeWidth="0.5"
          />
        </svg>

        {blocking.actors.map((actor) => (
          <div
            key={actor.id}
            className="previz-marker"
            style={{ left: `${actor.x}%`, top: `${actor.y}%`, background: actor.color }}
            onMouseDown={(e) => {
              e.stopPropagation();
              setDragging(actor.id);
            }}
          >
            {actor.label}
          </div>
        ))}

        <div
          className="previz-marker mono"
          style={{
            left: `${blocking.camera.x}%`,
            top: `${blocking.camera.y}%`,
            background: '#1d1d1f',
            border: '1.5px solid #0a84ff',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
          }}
          onMouseDown={(e) => {
            e.stopPropagation();
            setDragging('camera');
          }}
        >
          <Camera size={11} />
          CAM {blocking.camera.lens}
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1 }}>
          <span style={{ fontSize: 11.5, color: 'var(--ink-secondary)', whiteSpace: 'nowrap' }}>
            机位朝向 ({blocking.camera.angle}°)
          </span>
          <input
            type="range"
            min={-180}
            max={180}
            value={blocking.camera.angle}
            onChange={(e) =>
              setBlocking({
                ...blocking,
                camera: { ...blocking.camera, angle: Number(e.target.value) },
              })
            }
            style={{ flex: 1 }}
          />
        </div>
        <span className="mono" style={{ fontSize: 11, color: 'var(--ink-tertiary)' }}>
          橙虚线 = 180° 轴线参考
        </span>
      </div>
    </div>
  );
};
