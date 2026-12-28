/**
 * OpenStudio — Deterministic Spatial Blocking & 180° Axis Continuity Tracker (`server/spatialTracker.mjs`)
 *
 * Tracks character screen-left / screen-right occupancy & facing direction across shots
 * within a single Scene, detects unmotivated 180° axis flips (`E_SPATIAL`), and builds
 * structured 2D stage blocking markers for `shot.directorDeck.blocking`.
 *
 * Zero third-party dependencies. Pure Node 22 ESM.
 */

import { normalizeEntityKey } from './sceneModel.mjs';

const LEFT_CUE_RE = /(?:画左|画面左侧|居左|左前景|左中景|左侧|screen[- ]?left|left\s+frame)/i;
const RIGHT_CUE_RE = /(?:画右|画面右侧|居右|右前景|右中景|右侧|screen[- ]?right|right\s+frame)/i;
const CENTER_CUE_RE = /(?:居中|画面中央|正中|center\s+frame)/i;
const MOTIVATED_AXIS_MOVE_RE = /(?:环绕|orbit|360|甩镜|whip|全景|定场|远景|建立|wide|establishing|越轴|过肩转换|反打切换|crane)/i;

/**
 * Infer screen side ('left' | 'center' | 'right' | null) for a character inside a shot's prose.
 */
export function inferCharacterScreenSide(text, charName) {
  const s = String(text || '');
  const name = String(charName || '').trim();
  if (!s || !name) return null;

  // Look in a 28-char window around each occurrence of charName
  let pos = s.indexOf(name);
  while (pos >= 0) {
    const windowStr = s.slice(Math.max(0, pos - 16), Math.min(s.length, pos + name.length + 22));
    if (LEFT_CUE_RE.test(windowStr)) return 'left';
    if (RIGHT_CUE_RE.test(windowStr)) return 'right';
    if (CENTER_CUE_RE.test(windowStr)) return 'center';
    pos = s.indexOf(name, pos + name.length);
  }
  return null;
}

/**
 * Compute deterministic 2D blocking markers (`x: 0..100, y: 0..100, facing`) for a shot's
 * on-screen characters, inheriting prior shot occupancy when a character's side isn't restated.
 */
export function buildShotSpatialBlocking({
  shot,
  scene,
  onScreenCharacters = [],
  prevOccupancy = {},
} = {}) {
  const prose = `${shot?.visualPrompt || ''} ${shot?.videoPrompt || ''} ${shot?.title || ''}`;
  const nextOccupancy = { ...prevOccupancy };
  const markers = [];

  const defaultSlots = [
    { side: 'left', x: 30, y: 58, facing: 'right' },
    { side: 'right', x: 70, y: 58, facing: 'left' },
    { side: 'center', x: 50, y: 46, facing: 'front' },
  ];

  const takenSides = new Set();

  for (let i = 0; i < onScreenCharacters.length; i += 1) {
    const ch = onScreenCharacters[i];
    const key = normalizeEntityKey(ch.name);
    const explicitSide = inferCharacterScreenSide(prose, ch.name);
    let side = explicitSide || nextOccupancy[key] || null;

    if (!side) {
      const slot = defaultSlots.find((sl) => !takenSides.has(sl.side)) || defaultSlots[i % defaultSlots.length];
      side = slot.side;
    }
    takenSides.add(side);
    nextOccupancy[key] = side;

    const x = side === 'left' ? 28 : side === 'right' ? 72 : 50;
    const y = i === 0 ? 58 : i === 1 ? 54 : 44;
    const facing = side === 'left' ? 'right' : side === 'right' ? 'left' : 'front';

    markers.push({
      id: `m_${ch.id || i}`,
      assetId: ch.id || undefined,
      label: ch.name,
      kind: 'character',
      x,
      y,
      facing,
    });
  }

  const sideText = markers
    .map((m) => `@${m.label} 位于画${m.x < 40 ? '左' : m.x > 60 ? '右' : '中'}`)
    .join('，');
  const locText = scene?.location ? `场景：@${scene.location}（${scene.intExt || '内'}/${scene.timeOfDay || '日'}）` : '';
  const description = [locText, sideText].filter(Boolean).join('；');

  return {
    blocking: {
      description,
      markers,
      camera: {
        x: 50,
        y: 86,
        angle: 0,
        lens: shot?.cinemaSpecs?.lensId || '35mm',
        move: shot?.cameraMove || '缓推',
      },
    },
    nextOccupancy,
  };
}

/**
 * Deterministic 180° Axis Continuity Audit across consecutive shots in the same Scene.
 * Detects unmotivated left<->right screen flips for the same interacting pair or same character.
 */
export function checkSceneSpatialContinuity({ shots = [], assets = [] } = {}) {
  const issues = [];
  const charAssets = (Array.isArray(assets) ? assets : []).filter((a) => a?.kind === 'character' && a?.name);
  if (charAssets.length === 0 || shots.length < 2) return issues;

  let prevSides = {};
  for (let i = 0; i < shots.length; i += 1) {
    const shot = shots[i];
    const prose = `${shot.visualPrompt || ''} ${shot.videoPrompt || ''} ${shot.directorDeck?.blocking?.description || ''}`;
    const currentSides = {};

    for (const ch of charAssets) {
      const side = inferCharacterScreenSide(prose, ch.name);
      if (side === 'left' || side === 'right') {
        currentSides[ch.name] = side;
      }
    }

    const motivated = MOTIVATED_AXIS_MOVE_RE.test(
      `${shot.framing || ''} ${shot.cameraMove || ''} ${shot.cinemaSpecs?.dopMotionId || ''} ${prose}`
    );

    if (!motivated && i > 0) {
      for (const [charName, side] of Object.entries(currentSides)) {
        const prev = prevSides[charName];
        if (prev && prev !== side) {
          issues.push({
            shotId: shot.id,
            code: 'E_SPATIAL',
            severity: 'soft',
            message: `疑似 180° 越轴：@${charName} 在上一镜位于画${prev === 'left' ? '左' : '右'}，本镜无环绕/全景过渡即跳至画${side === 'left' ? '左' : '右'}`,
          });
        }
      }
    }

    // Carry forward known positions
    prevSides = { ...prevSides, ...currentSides };
  }

  return issues;
}
