import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { Camera, Link2, RotateCcw, RotateCw, Sun, X } from 'lucide-react';

type ScenePreset = 'harbor_pier' | 'palace_hall' | 'interrogation_room' | 'scifi_airlock';
type LightPreset = 'cyber' | 'golden' | 'studio';

interface Props {
  open: boolean;
  onClose: () => void;
  onCaptureToCanvas: (payload: {
    name: string;
    angleLabel: string;
    dataBase64: string;
    wireToVideo: boolean;
  }) => Promise<void>;
}

const PRESET_NAMES: Record<ScenePreset, string> = {
  harbor_pier: '雾港防波堤与灯塔',
  palace_hall: '唐风宫殿长廊与立柱',
  interrogation_room: '室内双人对峙（正反打）',
  scifi_airlock: '科幻太空舱气闸走廊',
};

const DEFAULT_ORBIT = { yaw: 0.72, pitch: 0.36, dist: 10.5 };

const DARK_BTN_STYLE: React.CSSProperties = {
  background: 'rgba(255, 255, 255, 0.09)',
  color: '#f2f3f5',
  border: '1px solid rgba(255, 255, 255, 0.14)',
};

export const Stage3DModal: React.FC<Props> = ({ open, onClose, onCaptureToCanvas }) => {
  const mountRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const orbitRef = useRef(DEFAULT_ORBIT);

  const [preset, setPreset] = useState<ScenePreset>('harbor_pier');
  const [lightMode, setLightMode] = useState<LightPreset>('cyber');
  const [angleLabel, setAngleLabel] = useState('Iso 全景');
  const [capturing, setCapturing] = useState(false);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ active: boolean; x: number; y: number; yaw: number; pitch: number }>({
    active: false,
    x: 0,
    y: 0,
    yaw: DEFAULT_ORBIT.yaw,
    pitch: DEFAULT_ORBIT.pitch,
  });

  // Self-contained Esc close
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !capturing) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, capturing, onClose]);

  // Build WebGL scene only when open / preset / lightMode changes (never rebuild on mouse drag!)
  useEffect(() => {
    if (!open || !mountRef.current) return;
    const container = mountRef.current;
    const width = container.clientWidth || 760;
    const height = container.clientHeight || 380;

    const scene = new THREE.Scene();
    const bgHex =
      lightMode === 'studio' ? 0xe5e7eb : lightMode === 'golden' ? 0x1a1310 : 0x0b101a;
    scene.background = new THREE.Color(bgHex);
    scene.fog = new THREE.Fog(bgHex, 12, 32);

    const camera = new THREE.PerspectiveCamera(45, width / Math.max(1, height), 0.1, 100);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const matPrimary = new THREE.MeshStandardMaterial({ color: 0x3b4252, roughness: 0.55, metalness: 0.3 });
    const matSecondary = new THREE.MeshStandardMaterial({ color: 0x7b8394, roughness: 0.75 });
    const matTrim = new THREE.MeshStandardMaterial({ color: 0x222732, roughness: 0.35, metalness: 0.7 });
    const matAccent = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.35 });
    const matActorA = new THREE.MeshStandardMaterial({ color: 0x0a84ff, roughness: 0.4 });
    const matActorB = new THREE.MeshStandardMaterial({ color: 0xff375f, roughness: 0.4 });
    const matEmissive = new THREE.MeshStandardMaterial({
      color: lightMode === 'golden' ? 0xffb340 : 0x38d9a9,
      emissive: lightMode === 'golden' ? 0xff9f0a : 0x0ea5e9,
      emissiveIntensity: 1.4,
    });

    const floor = new THREE.Mesh(new THREE.PlaneGeometry(32, 32), matSecondary);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);
    const grid = new THREE.GridHelper(24, 24, 0x4b5563, 0x262d3d);
    grid.position.y = 0.01;
    scene.add(grid);

    const makeActor = (x: number, z: number, mat: THREE.Material) => {
      const grp = new THREE.Group();
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.3, 1.25, 16), mat);
      body.position.y = 0.65;
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 16, 16), mat);
      head.position.y = 1.5;
      grp.add(body, head);
      grp.position.set(x, 0, z);
      return grp;
    };

    if (preset === 'harbor_pier') {
      const pier = new THREE.Mesh(new THREE.BoxGeometry(5.5, 0.5, 12), matPrimary);
      pier.position.set(0, 0.25, 0);
      scene.add(pier);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 4.2, 12), matTrim);
      pole.position.set(2.1, 2.3, -2.5);
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.26, 16, 16), matEmissive);
      lamp.position.set(2.1, 4.4, -2.5);
      const booth = new THREE.Mesh(new THREE.BoxGeometry(1.4, 2.6, 1.4), matTrim);
      booth.position.set(-1.6, 1.55, 1.2);
      const bollard = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.25, 0.6, 12), matAccent);
      bollard.position.set(2.1, 0.75, 2.5);
      scene.add(pole, lamp, booth, bollard, makeActor(-0.4, 1.4, matActorA), makeActor(0.8, -3.2, matActorB));
    } else if (preset === 'palace_hall') {
      for (const x of [-3.4, 3.4]) {
        for (const z of [-4, -1, 2, 5]) {
          const col = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, 4.6, 16), matAccent);
          col.position.set(x, 2.3, z);
          scene.add(col);
        }
      }
      const dais = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.6, 3.0), matPrimary);
      dais.position.set(0, 0.3, -4.4);
      const screen = new THREE.Mesh(new THREE.BoxGeometry(3.2, 2.6, 0.2), matTrim);
      screen.position.set(0, 1.9, -5.6);
      scene.add(dais, screen, makeActor(0, -3.5, matActorB), makeActor(0, 1.5, matActorA));
    } else if (preset === 'interrogation_room') {
      const backWall = new THREE.Mesh(new THREE.BoxGeometry(8, 3.6, 0.2), matPrimary);
      backWall.position.set(0, 1.8, -3.2);
      const mirror = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.5, 0.12), matEmissive);
      mirror.position.set(0, 1.9, -3.08);
      const table = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.12, 1.1), matTrim);
      table.position.set(0, 0.82, 0);
      scene.add(backWall, mirror, table, makeActor(0, -1.1, matActorA), makeActor(0, 1.1, matActorB));
    } else {
      for (const z of [-4.5, -1.5, 1.5, 4.5]) {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(2.8, 0.18, 12, 32), matPrimary);
        ring.position.set(0, 2.2, z);
        scene.add(ring);
      }
      const consoleBox = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.1, 0.7), matTrim);
      consoleBox.position.set(0, 0.55, -2.2);
      const holo = new THREE.Mesh(new THREE.OctahedronGeometry(0.45), matEmissive);
      holo.position.set(0, 1.8, -2.2);
      scene.add(consoleBox, holo, makeActor(0, 0.8, matActorA));
    }

    const ambient = new THREE.AmbientLight(0xffffff, lightMode === 'studio' ? 1.1 : 0.45);
    const keyLight = new THREE.DirectionalLight(
      lightMode === 'golden' ? 0xffb347 : lightMode === 'studio' ? 0xffffff : 0x64d2ff,
      2.2
    );
    keyLight.position.set(6, 9, 5);
    const rimLight = new THREE.PointLight(lightMode === 'golden' ? 0x64d2ff : 0xff9f0a, 6, 18);
    rimLight.position.set(-4, 4.5, -4);
    scene.add(ambient, keyLight, rimLight);

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            const w = container.clientWidth;
            const h = container.clientHeight;
            if (w > 0 && h > 0) {
              camera.aspect = w / h;
              camera.updateProjectionMatrix();
              renderer.setSize(w, h);
            }
          })
        : null;
    resizeObserver?.observe(container);

    let rafId = 0;
    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const c = cameraRef.current;
      const o = orbitRef.current;
      if (c) {
        const r = o.dist;
        c.position.set(
          Math.sin(o.yaw) * Math.cos(o.pitch) * r,
          Math.max(0.8, Math.sin(o.pitch) * r + 1.2),
          Math.cos(o.yaw) * Math.cos(o.pitch) * r
        );
        c.lookAt(0, 1.3, 0);
      }
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      resizeObserver?.disconnect();
      cancelAnimationFrame(rafId);
      renderer.dispose();
    };
  }, [open, preset, lightMode]);

  if (!open) return null;

  const setCameraPreset = (label: string, yaw: number, pitch: number, dist: number) => {
    setAngleLabel(label);
    orbitRef.current = { yaw, pitch, dist };
  };

  const handleCapture = async (wireToVideo: boolean) => {
    const canvas = rendererRef.current?.domElement;
    if (!canvas || capturing) return;
    setCapturing(true);
    setCaptureError(null);
    try {
      const dataUrl = canvas.toDataURL('image/png');
      await onCaptureToCanvas({
        name: PRESET_NAMES[preset],
        angleLabel,
        dataBase64: dataUrl,
        wireToVideo,
      });
      onClose();
    } catch (err) {
      setCaptureError((err as Error).message || '截帧导入画布失败，请重试');
    } finally {
      setCapturing(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      onClick={() => {
        if (!capturing) onClose();
      }}
    >
      <div
        className="theatre-modal"
        style={{
          width: 960,
          maxWidth: '96vw',
          maxHeight: '90vh',
          display: 'flex',
          flexDirection: 'column',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 10,
            flexWrap: 'wrap',
            padding: '13px 18px',
            borderBottom: '1px solid rgba(255,255,255,0.1)',
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <Camera size={16} color="#0a84ff" />
            <span style={{ fontWeight: 700, fontSize: 14.5, color: '#f5f5f7' }}>
              3D 白模导演台 · Spatial Previz Studio (Three.js)
            </span>
            <span className="shot-code-chip mono">{angleLabel}</span>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            disabled={capturing}
            style={DARK_BTN_STYLE}
            onClick={onClose}
            title="关闭 (Esc)"
          >
            <X size={14} />
            关闭
          </button>
        </div>

        {/* Scrollable Middle: Presets + 3D Viewport */}
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column' }}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 8,
              padding: '10px 18px',
              background: '#13151b',
              borderBottom: '1px solid rgba(255,255,255,0.08)',
              flexShrink: 0,
            }}
          >
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {(Object.entries(PRESET_NAMES) as Array<[ScenePreset, string]>).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  className={`btn btn-sm ${preset === k ? 'btn-primary' : ''}`}
                  style={preset === k ? undefined : DARK_BTN_STYLE}
                  onClick={() => setPreset(k)}
                >
                  {label}
                </button>
              ))}
            </div>

            <div style={{ display: 'flex', gap: 5, alignItems: 'center', flexWrap: 'wrap' }}>
              <Sun size={13} color="#ffb340" />
              {(
                [
                  ['cyber', '冷蓝雨夜'],
                  ['golden', '琥珀黄昏'],
                  ['studio', '棚拍白模'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  className={`btn btn-sm ${lightMode === k ? 'btn-primary' : ''}`}
                  style={lightMode === k ? undefined : DARK_BTN_STYLE}
                  onClick={() => setLightMode(k)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Interactive 3D Canvas */}
          <div
            style={{
              position: 'relative',
              width: '100%',
              height: 'min(420px, 46vh)',
              minHeight: 240,
              flex: '1 1 auto',
            }}
          >
            <div
              ref={mountRef}
              style={{
                width: '100%',
                height: '100%',
                cursor: dragging ? 'grabbing' : 'grab',
              }}
              onMouseDown={(e) => {
                setDragging(true);
                dragRef.current = {
                  active: true,
                  x: e.clientX,
                  y: e.clientY,
                  yaw: orbitRef.current.yaw,
                  pitch: orbitRef.current.pitch,
                };
              }}
              onMouseMove={(e) => {
                if (!dragRef.current.active) return;
                const dx = (e.clientX - dragRef.current.x) * 0.008;
                const dy = (e.clientY - dragRef.current.y) * 0.006;
                setAngleLabel('Custom 自由机位');
                orbitRef.current = {
                  ...orbitRef.current,
                  yaw: dragRef.current.yaw - dx,
                  pitch: Math.max(0.06, Math.min(1.35, dragRef.current.pitch + dy)),
                };
              }}
              onMouseUp={() => {
                dragRef.current.active = false;
                setDragging(false);
              }}
              onMouseLeave={() => {
                dragRef.current.active = false;
                setDragging(false);
              }}
              onWheel={(e) => {
                orbitRef.current = {
                  ...orbitRef.current,
                  dist: Math.max(4.5, Math.min(20, orbitRef.current.dist + e.deltaY * 0.008)),
                };
              }}
            />

            <div
              style={{
                position: 'absolute',
                left: 14,
                bottom: 12,
                padding: '4px 10px',
                borderRadius: 99,
                background: 'rgba(10, 12, 18, 0.72)',
                color: '#d1d5db',
                fontSize: 11,
                border: '1px solid rgba(255,255,255,0.12)',
                pointerEvents: 'none',
              }}
            >
              左键拖拽旋转机位 · 滚轮缩放景别
            </div>
          </div>

          {captureError && (
            <div
              style={{
                padding: '8px 18px',
                background: 'rgba(255, 69, 58, 0.16)',
                color: '#ff8a80',
                fontSize: 12,
                borderTop: '1px solid rgba(255, 69, 58, 0.25)',
              }}
            >
              {captureError}
            </div>
          )}
        </div>

        {/* Sticky Footer */}
        <div
          style={{
            padding: '12px 18px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 10,
            borderTop: '1px solid rgba(255,255,255,0.1)',
            background: '#0d0e12',
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <RotateCw size={13} color="#98989d" />
            {(
              [
                ['Front 正面', 'Front 正面机位', 0, 0.22, 9.5],
                ['Iso 等轴', 'Iso 等轴全景', 0.75, 0.42, 11],
                ['Left 左侧', 'Left 左侧反打', -1.4, 0.24, 9],
                ['Low 低仰拍', 'Low 低机位仰拍', 0.25, 0.08, 7.2],
                ['Top 俯视', 'Top 俯视调度', 0, 1.32, 12.5],
              ] as const
            ).map(([btnText, fullLabel, yaw, pitch, dist]) => (
              <button
                key={btnText}
                type="button"
                className="btn btn-sm"
                style={DARK_BTN_STYLE}
                onClick={() => setCameraPreset(fullLabel, yaw, pitch, dist)}
              >
                {btnText}
              </button>
            ))}
            <button
              type="button"
              className="btn btn-sm"
              style={DARK_BTN_STYLE}
              title="重置默认机位"
              onClick={() =>
                setCameraPreset('Iso 全景', DEFAULT_ORBIT.yaw, DEFAULT_ORBIT.pitch, DEFAULT_ORBIT.dist)
              }
            >
              <RotateCcw size={12} />
              重置
            </button>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-sm"
              style={DARK_BTN_STYLE}
              disabled={capturing}
              onClick={() => void handleCapture(false)}
            >
              仅截机位参考图
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={capturing}
              onClick={() => void handleCapture(true)}
            >
              <Link2 size={13} />
              {capturing ? '正在截帧连线…' : '截机位 + 自动连线生视频'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
