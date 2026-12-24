import React from 'react';
import { Aperture, Camera, ChevronDown, ChevronUp, Sparkles } from 'lucide-react';
import {
  APERTURE_PRESETS,
  CAMERA_BODY_PRESETS,
  DEFAULT_OPTICAL_STACK,
  DOP_MOTION_CARDS,
  FOCAL_LENGTH_PRESETS,
  LIGHTING_MOOD_PRESETS,
  type DopMotionCard,
  type OpticalStackConfig,
  compileCinemaOpticalPrompt,
  findDopMotionByValue,
  findOpticalOption,
} from '../data/cinemaPresets';
import { AppleSelect } from './AppleSelect';

interface CinemaOpticalBarProps {
  optical?: Partial<OpticalStackConfig> | null;
  cameraMove: string;
  targetModel?: string;
  expanded: boolean;
  onToggleExpanded: () => void;
  onChangeOptical: (next: OpticalStackConfig) => void;
  onSelectMotion: (card: DopMotionCard) => void;
}

const MotionTrajectorySvg: React.FC<{ type: DopMotionCard['svgType'] }> = ({ type }) => {
  switch (type) {
    case 'dolly_in':
      return (
        <svg viewBox="0 0 64 34" className="dd-dop-svg" aria-hidden="true">
          <rect x="44" y="9" width="12" height="16" rx="3" fill="none" stroke="currentColor" strokeOpacity="0.45" strokeWidth="1.4" />
          <path d="M10 17 H38 M32 12 L38 17 L32 22" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="10" cy="17" r="2.5" fill="currentColor" />
        </svg>
      );
    case 'pull_out':
      return (
        <svg viewBox="0 0 64 34" className="dd-dop-svg" aria-hidden="true">
          <rect x="44" y="10" width="11" height="14" rx="2.5" fill="none" stroke="currentColor" strokeOpacity="0.45" strokeWidth="1.4" />
          <path d="M38 17 H10 M16 12 L10 17 L16 22" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="38" cy="17" r="2.4" fill="currentColor" />
        </svg>
      );
    case 'dolly_zoom':
      return (
        <svg viewBox="0 0 64 34" className="dd-dop-svg" aria-hidden="true">
          <rect x="24" y="9" width="16" height="16" rx="3" fill="none" stroke="currentColor" strokeWidth="1.6" />
          <path d="M6 17 H20 M16 13 L20 17 L16 21" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          <path d="M58 17 H44 M48 13 L44 17 L48 21" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          <path d="M18 5 L12 5 L12 11 M46 5 L52 5 L52 11" fill="none" stroke="currentColor" strokeOpacity="0.45" strokeWidth="1.3" strokeLinecap="round" />
        </svg>
      );
    case 'orbit':
      return (
        <svg viewBox="0 0 64 34" className="dd-dop-svg" aria-hidden="true">
          <circle cx="32" cy="17" r="4" fill="currentColor" fillOpacity="0.35" stroke="currentColor" strokeWidth="1.4" />
          <ellipse cx="32" cy="17" rx="21" ry="10" fill="none" stroke="currentColor" strokeDasharray="3 2.5" strokeWidth="1.5" />
          <path d="M48 10 L53 15 L46 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'fpv':
      return (
        <svg viewBox="0 0 64 34" className="dd-dop-svg" aria-hidden="true">
          <path d="M8 27 C16 6, 30 28, 54 9" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
          <path d="M47 9 L54 9 L52 16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="8" cy="27" r="2.2" fill="currentColor" />
        </svg>
      );
    case 'crane_up':
      return (
        <svg viewBox="0 0 64 34" className="dd-dop-svg" aria-hidden="true">
          <path d="M14 27 Q20 12 46 8" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
          <path d="M40 5 L47 8 L42 14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          <line x1="10" y1="27" x2="54" y2="27" stroke="currentColor" strokeOpacity="0.35" strokeWidth="1.2" />
        </svg>
      );
    case 'truck':
      return (
        <svg viewBox="0 0 64 34" className="dd-dop-svg" aria-hidden="true">
          <circle cx="32" cy="11" r="3.5" fill="none" stroke="currentColor" strokeOpacity="0.5" strokeWidth="1.4" />
          <path d="M12 24 H52 M46 20 L52 24 L46 28 M18 20 L12 24 L18 28" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'handheld':
      return (
        <svg viewBox="0 0 64 34" className="dd-dop-svg" aria-hidden="true">
          <path d="M8 18 Q16 10 24 19 T40 16 T56 17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="56" cy="17" r="2.4" fill="currentColor" />
        </svg>
      );
    case 'whip_pan':
      return (
        <svg viewBox="0 0 64 34" className="dd-dop-svg" aria-hidden="true">
          <path d="M8 13 H42 M14 19 H54 M47 14 L55 19 L47 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M8 25 H30" stroke="currentColor" strokeOpacity="0.4" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );
    case 'bullet_time':
      return (
        <svg viewBox="0 0 64 34" className="dd-dop-svg" aria-hidden="true">
          <circle cx="32" cy="17" r="3.5" fill="currentColor" />
          <path d="M14 23 A20 11 0 1 1 50 23" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          <path d="M46 18 L51 23 L44 25" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'tilt_up':
      return (
        <svg viewBox="0 0 64 34" className="dd-dop-svg" aria-hidden="true">
          <circle cx="16" cy="24" r="3" fill="currentColor" />
          <path d="M22 24 L48 24 M22 22 L46 9" fill="none" stroke="currentColor" strokeOpacity="0.4" strokeWidth="1.3" strokeDasharray="2.5 2" />
          <path d="M45 23 A24 24 0 0 0 42 11 M37 14 L42 10 L46 15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 64 34" className="dd-dop-svg" aria-hidden="true">
          <rect x="20" y="7" width="24" height="20" rx="3" fill="none" stroke="currentColor" strokeWidth="1.7" />
          <path d="M32 12 V22 M27 17 H37" stroke="currentColor" strokeOpacity="0.55" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );
  }
};

export const CinemaOpticalBar: React.FC<CinemaOpticalBarProps> = ({
  optical,
  cameraMove,
  targetModel = '',
  expanded,
  onToggleExpanded,
  onChangeOptical,
  onSelectMotion,
}) => {
  const current: OpticalStackConfig = {
    cameraBody: optical?.cameraBody || DEFAULT_OPTICAL_STACK.cameraBody,
    focalLength: optical?.focalLength || DEFAULT_OPTICAL_STACK.focalLength,
    aperture: optical?.aperture || DEFAULT_OPTICAL_STACK.aperture,
    lightingMood: optical?.lightingMood || DEFAULT_OPTICAL_STACK.lightingMood,
  };

  const activeBody = findOpticalOption(CAMERA_BODY_PRESETS, current.cameraBody);
  const activeFocal = findOpticalOption(FOCAL_LENGTH_PRESETS, current.focalLength);
  const activeLight = findOpticalOption(LIGHTING_MOOD_PRESETS, current.lightingMood);
  const activeMotion = findDopMotionByValue(cameraMove);
  const compiled = compileCinemaOpticalPrompt({
    optical: current,
    cameraMove: activeMotion.cameraMoveValue,
    targetModel,
  });

  return (
    <div className="dd-module dd-cinema-module">
      <div className="dd-module-head">
        <div className="dd-module-title">
          <Camera size={14} color="var(--accent)" />
          <span>Cinema Studio · 光学与 DoP 运镜台</span>
          <span className="dd-cinema-telemetry mono">
            {activeBody.label} · {activeFocal.label} {current.aperture} · {activeMotion.enTag}
          </span>
        </div>

        <button
          type="button"
          className={`btn btn-sm ${expanded ? 'btn-primary' : ''}`}
          onClick={onToggleExpanded}
        >
          <Aperture size={12} />
          {expanded ? '收起运镜卡片' : '选运镜 / 光学'}
          {expanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
        </button>
      </div>

      {/* Always-visible compact Optical Stack bar */}
      <div className="dd-optical-strip">
        <AppleSelect
          className="dd-launch-select"
          value={current.cameraBody}
          onChange={(val) => onChangeOptical({ ...current, cameraBody: val })}
          title="电影机 / 胶片质感"
        >
          {CAMERA_BODY_PRESETS.map((opt) => (
            <option key={opt.id} value={opt.id}>
              {opt.label}
            </option>
          ))}
        </AppleSelect>

        <AppleSelect
          className="dd-launch-select mono"
          value={current.focalLength}
          onChange={(val) => onChangeOptical({ ...current, focalLength: val })}
          title="定焦镜段"
        >
          {FOCAL_LENGTH_PRESETS.map((opt) => (
            <option key={opt.id} value={opt.id}>
              {opt.label} {opt.badge}
            </option>
          ))}
        </AppleSelect>

        <AppleSelect
          className="dd-launch-select mono"
          value={current.aperture}
          onChange={(val) => onChangeOptical({ ...current, aperture: val })}
          title="光圈景深"
        >
          {APERTURE_PRESETS.map((ap) => (
            <option key={ap} value={ap}>
              {ap}
            </option>
          ))}
        </AppleSelect>

        <AppleSelect
          className="dd-launch-select"
          value={current.lightingMood}
          onChange={(val) => onChangeOptical({ ...current, lightingMood: val })}
          title="片场布光氛围"
        >
          {LIGHTING_MOOD_PRESETS.map((opt) => (
            <option key={opt.id} value={opt.id}>
              {opt.label}
            </option>
          ))}
        </AppleSelect>
      </div>

      {/* Expandable 12-card Visual DoP Camera Motion Grid (Higgsfield DoP style) */}
      {expanded && (
        <div className="dd-dop-panel">
          <div className="dd-dop-grid">
            {DOP_MOTION_CARDS.map((card) => {
              const isSelected = activeMotion.id === card.id;
              return (
                <button
                  key={card.id}
                  type="button"
                  className={`dd-dop-card ${isSelected ? 'active' : ''}`}
                  title={`${card.label} (${card.enTag}) — ${card.hint}`}
                  onClick={() => onSelectMotion(card)}
                >
                  <div className="dd-dop-visual">
                    <MotionTrajectorySvg type={card.svgType} />
                  </div>
                  <div className="dd-dop-meta">
                    <span className="dd-dop-label">{card.label}</span>
                    <span className="dd-dop-en mono">{card.enTag}</span>
                  </div>
                </button>
              );
            })}
          </div>

          <div className="dd-dop-compiled">
            <Sparkles size={12} color="var(--accent)" style={{ flexShrink: 0, marginTop: 2 }} />
            <div style={{ minWidth: 0 }}>
              <span className="dd-dop-compiled-tag mono">
                模型方言自动编译 ({targetModel || '通用电影语法'}) · {activeLight.label}
              </span>
              <div className="dd-dop-compiled-text">{compiled.videoDirective}</div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
