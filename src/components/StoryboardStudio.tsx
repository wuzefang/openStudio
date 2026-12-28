import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  AtSign,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Columns2,
  Compass,
  Download,
  Eye,
  Film,
  Image as ImageIcon,
  ImagePlus,
  Layers,
  Link2,
  List,
  Lock,
  MessageSquare,
  Mic,
  Play,
  Plus,
  Sparkles,
  Trash2,
  Unlock,
  Upload,
  Video,
  Volume2,
  Wand2,
  X,
} from 'lucide-react';
import { api } from '../api';
import type {
  AssetCard,
  CanvasNode,
  Episode,
  ModelCapability,
  NleRoundtripDiff,
  Ownership,
  PrevizBlocking,
  Shot,
  WorkspaceState,
} from '../types';
import {
  DirectorDeckBlocking,
  type BlockingActor,
  type BlockingCamera,
  type DeckBlockingState,
} from './DirectorDeckBlocking';
import { AppleSelect } from './AppleSelect';
import { CinemaOpticalBar } from './CinemaOpticalBar';
import { ProductionIntelligenceBar } from './ProductionIntelligenceBar';
import { ShotRetouchModal } from './ShotRetouchModal';
import {
  DEFAULT_OPTICAL_STACK,
  type OpticalStackConfig,
  compileCinemaOpticalPrompt,
} from '../data/cinemaPresets';
import '../styles/director-deck.css';

/* ============================================================================
   Director Deck Data Model (Persisted cleanly on shot.directorDeck)
   ============================================================================ */

export interface DeckIngredient {
  id: string;
  assetId?: string;
  kind: 'character' | 'scene' | 'prop' | 'voice' | 'last_frame' | 'blocking_frame';
  name: string;
  variant?: string;
  previewUrl?: string;
  onScreen: boolean; // 出镜 -> 参考图配额
  speaking: boolean; // 说话 -> 参考音频配额
  isVideoRef?: boolean; // 参考视频配额
  voiceProfile?: string;
}

export interface DeckSubCut {
  id: string;
  durationSec: number; // 1..15
  framing: string;
  cameraMove: string;
  action: string;
  hasDialogue: boolean;
  speaker: string;
  emotion: string;
  dialogue: string;
}

export interface DeckTake {
  id: string;
  version: number;
  label: string;
  previewUrl: string;
  mediaType: 'image' | 'video' | string;
  model: string;
  kind: 'image' | 'video' | 'import';
  createdAt: string;
  selected?: boolean;
}

export interface DirectorDeckData {
  stylePreset: string;
  optical?: OpticalStackConfig;
  continuityMode: 'none' | 'last_frame' | 'blocking_frame';
  genWorkflow: 'keyframe_first' | 'direct_video';
  aspectRatio?: string;
  videoMode?: string;
  ingredients: DeckIngredient[];
  blocking: DeckBlockingState;
  subCuts: DeckSubCut[];
  takes: DeckTake[];
  activeTakeId?: string;
}

type ShotWithDeck = Shot & { directorDeck?: DirectorDeckData };

/* ============================================================================
   Constants & Presets
   ============================================================================ */

const OWNERSHIP_LABELS: Record<Ownership, string> = {
  locked: '定稿锁定',
  user_edited: '人工精修',
  external_import: '外部素材',
  agent_draft: 'Agent 草案',
};

const STYLE_PRESETS = [
  '电影超写实',
  '35mm 胶片',
  '国风漫剧',
  '商业微距',
  '赛博霓虹',
  '纪录片自然光',
  '日系赛璐珞',
] as const;

const FRAMING_OPTIONS = [
  '大远景',
  '全景',
  '中景',
  '中近景',
  '近景',
  '特写',
  '大特写',
  '微距',
] as const;

const CAMERA_MOVE_OPTIONS = [
  '固定',
  '缓推',
  '缓拉',
  '拉远',
  '横移',
  '跟拍',
  '环绕',
  '希区柯克变焦',
  'FPV 穿越',
  '摇臂升降',
  '手持跟拍',
  '微仰',
  '仰摇',
  '手持',
  '甩镜',
  '子弹时间',
] as const;

const ASPECT_RATIO_OPTIONS = ['16:9', '9:16', '1:1', '3:4', '4:5', '2.39:1'] as const;

const VIDEO_MODE_OPTIONS = [
  { value: 'reference-to-video', label: '多图参考' },
  { value: 'first-last-frame', label: '首尾帧' },
  { value: 'image-to-video', label: '图生视频' },
  { value: 'text-to-video', label: '文生视频' },
] as const;

const DEFAULT_FALLBACK_VIDEO_MODELS = [
  'Seedance 2.6 Pro',
  'MiniMax H3 Developer',
  'HappyWan 2.5',
  'Kling 2.1 Master',
  'VEED / Sync LipSync v3',
  '4K Cinema Upscaler',
  'Local ComfyUI (Flux / Wan)',
];

const DEFAULT_FALLBACK_IMAGE_MODELS = [
  'Nano Banana 3 / Edit',
  'Seedream 5.0',
  'FLUX 3 Pro',
  'GPT Image 2.6',
  'Local ComfyUI (Flux / Wan)',
];

const KIND_LABELS: Record<DeckIngredient['kind'], string> = {
  character: '角色',
  scene: '场景',
  prop: '道具',
  voice: '画外音',
  last_frame: '尾帧续画',
  blocking_frame: '站位参考',
};

const QUOTA_LIMITS = {
  image: 16,
  video: 6,
  audio: 6,
};

const VISUAL_CANVAS_TYPES = new Set(['image', 'video', 'stage3d', 'shot']);
const ACTOR_COLORS = ['#0a84ff', '#f59e0b', '#10b981', '#8b5cf6', '#ef4444', '#06b6d4'];

/* ============================================================================
   Pure Helpers
   ============================================================================ */

function isVideoUrl(url: string): boolean {
  if (!url) return false;
  if (url.startsWith('data:video/')) return true;
  if (url.startsWith('data:image/')) return false;
  return /\.(mp4|mov|webm|mkv|m4v)($|\?)/i.test(url);
}

function resolveCanvasNodePreview(node: CanvasNode): string {
  const nd = node.data || {};
  const takes = nd.takeHistory || [];
  const activeIdx = Math.min(nd.activeTakeIndex ?? 0, Math.max(0, takes.length - 1));
  return takes[activeIdx]?.previewUrl || nd.previewUrl || '';
}

function formatClock(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const mins = Math.floor(safe / 60);
  const rem = Math.round(safe - mins * 60);
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function normalizeFraming(raw: string): string {
  if (!raw) return '中景';
  for (const opt of FRAMING_OPTIONS) {
    if (raw.includes(opt)) return opt;
  }
  return raw;
}

function normalizeCameraMove(raw: string): string {
  if (!raw) return '固定';
  for (const opt of CAMERA_MOVE_OPTIONS) {
    if (raw.includes(opt)) return opt;
  }
  if (/推|dolly in|push/i.test(raw)) return '缓推';
  if (/拉|dolly out/i.test(raw)) return '拉远';
  if (/横|pan|track/i.test(raw)) return '横移';
  if (/跟/i.test(raw)) return '跟拍';
  if (/环绕|orbit/i.test(raw)) return '环绕';
  if (/仰|low angle/i.test(raw)) return '微仰';
  return '固定';
}

function normalizeLens(raw?: string): BlockingCamera['lens'] {
  if (raw === '18mm' || raw === '24mm' || raw === '35mm' || raw === '50mm' || raw === '85mm' || raw === '100mm') {
    return raw;
  }
  return '35mm';
}

function parseDialogueEmotion(raw: string): { emotion: string; text: string } {
  const trimmed = (raw || '').trim();
  const match = trimmed.match(/^[（(]([^）)]{1,16})[）)]\s*(.*)$/);
  if (match) {
    return { emotion: match[1].trim(), text: match[2].trim() };
  }
  return { emotion: '', text: trimmed };
}

function hydrateDirectorDeck(
  rawShot: Shot,
  assets: AssetCard[],
  defaultAspectRatio: string
): DirectorDeckData {
  const shot = rawShot as ShotWithDeck;
  const existing = shot.directorDeck;

  if (existing && typeof existing === 'object') {
    const takes = Array.isArray(existing.takes) ? [...existing.takes] : [];
    // If shot.previewUrl was updated externally (job completion / import), sync into takes list
    if (shot.previewUrl && !takes.some((t) => t.previewUrl === shot.previewUrl)) {
      const nextVer = takes.reduce((m, t) => Math.max(m, t.version), 0) + 1;
      const newTake: DeckTake = {
        id: `take_${shot.id}_v${nextVer}`,
        version: nextVer,
        label: `V${nextVer}`,
        previewUrl: shot.previewUrl,
        mediaType: shot.mediaType || (isVideoUrl(shot.previewUrl) ? 'video' : 'image'),
        model: shot.model || 'Director Deck',
        kind: shot.ownership === 'external_import' ? 'import' : shot.mediaType === 'video' ? 'video' : 'image',
        createdAt: shot.updatedAt || new Date().toISOString(),
        selected: true,
      };
      takes.push(newTake);
    }

    const activeTakeId =
      existing.activeTakeId && takes.some((t) => t.id === existing.activeTakeId)
        ? existing.activeTakeId
        : takes.find((t) => t.previewUrl === shot.previewUrl)?.id || takes[takes.length - 1]?.id;

    const rawBlocking: any = existing.blocking || {};
    const hydratedActors: BlockingActor[] = Array.isArray(rawBlocking.actors)
      ? rawBlocking.actors
      : Array.isArray(rawBlocking.markers)
        ? rawBlocking.markers.map((m: any, idx: number) => {
            const matchedAsset = assets.find((as) => as.id === m.assetId || as.name === m.label);
            const rawX = Number(m.x);
            const rawY = Number(m.y);
            const x = Number.isFinite(rawX) ? (rawX <= 1.05 ? Math.round(rawX * 100) : rawX) : 34 + idx * 24;
            const y = Number.isFinite(rawY) ? (rawY <= 1.05 ? Math.round(rawY * 100) : rawY) : 52;
            const facing =
              typeof m.facing === 'number'
                ? m.facing
                : m.facing === 'left'
                  ? 180
                  : m.facing === 'right'
                    ? 0
                    : m.facing === 'back'
                      ? -90
                      : 90;
            return {
              id: String(m.id || `blk_${idx + 1}`),
              assetId: m.assetId || matchedAsset?.id,
              name: String(m.name || m.label || `角色 ${idx + 1}`),
              x,
              y,
              facing,
              color: m.color || ACTOR_COLORS[idx % ACTOR_COLORS.length],
              previewUrl: m.previewUrl || matchedAsset?.previewUrl,
            };
          })
        : [];

    const hydratedSubCuts: DeckSubCut[] =
      Array.isArray(existing.subCuts) && existing.subCuts.length > 0
        ? existing.subCuts.map((c: any, idx: number) => {
            const dlg = String(c.dialogue ?? c.dialogueText ?? '').trim();
            const spk = String(c.speaker ?? c.dialogueSpeaker ?? '').trim();
            return {
              id: String(c.id || `cut_${shot.id}_${idx + 1}`),
              durationSec: Number(c.durationSec) || Number(shot.durationSec) || 3.5,
              framing: String(c.framing || shot.framing || '中景'),
              cameraMove: String(c.cameraMove || shot.cameraMove || '缓推'),
              action: String(c.action ?? c.actionPrompt ?? shot.visualPrompt ?? ''),
              hasDialogue: typeof c.hasDialogue === 'boolean' ? c.hasDialogue : Boolean(dlg),
              speaker: spk,
              emotion: String(c.emotion ?? c.dialogueEmotion ?? ''),
              dialogue: dlg,
            };
          })
        : [createSubCutFromShot(shot)];

    const derivedOptical: OpticalStackConfig = {
      ...DEFAULT_OPTICAL_STACK,
      ...(shot.cinemaSpecs?.cameraId ? { cameraBody: shot.cinemaSpecs.cameraId } : {}),
      ...(shot.cinemaSpecs?.lensId ? { focalLength: shot.cinemaSpecs.lensId } : {}),
      ...(shot.cinemaSpecs?.apertureId ? { aperture: shot.cinemaSpecs.apertureId } : {}),
      ...(shot.cinemaSpecs?.lightingId ? { lightingMood: shot.cinemaSpecs.lightingId } : {}),
      ...(existing.optical || {}),
    };

    return {
      stylePreset: existing.stylePreset || STYLE_PRESETS[0],
      optical: derivedOptical,
      continuityMode: existing.continuityMode || 'none',
      genWorkflow: existing.genWorkflow || 'direct_video',
      aspectRatio: existing.aspectRatio || defaultAspectRatio,
      videoMode: existing.videoMode || 'reference-to-video',
      ingredients: Array.isArray(existing.ingredients) ? existing.ingredients : [],
      blocking: {
        enabled: rawBlocking.enabled ?? true,
        description: String(rawBlocking.description ?? rawBlocking.prose ?? ''),
        snapshotUrl: rawBlocking.snapshotUrl,
        camera: {
          x: rawBlocking.camera?.x != null ? (rawBlocking.camera.x <= 1.05 ? Math.round(rawBlocking.camera.x * 100) : rawBlocking.camera.x) : 50,
          y: rawBlocking.camera?.y != null ? (rawBlocking.camera.y <= 1.05 ? Math.round(rawBlocking.camera.y * 100) : rawBlocking.camera.y) : 82,
          angle: rawBlocking.camera?.angle ?? -90,
          lens: normalizeLens(rawBlocking.camera?.lens || shot.cinemaSpecs?.lensId),
          move: rawBlocking.camera?.move || normalizeCameraMove(shot.cameraMove),
        },
        actors: hydratedActors,
      },
      subCuts: hydratedSubCuts,
      takes,
      activeTakeId,
    };
  }

  // Fresh hydration from standard Shot fields
  const ingredients: DeckIngredient[] = [];
  const addedAssetIds = new Set<string>();

  for (const cid of shot.castIds || []) {
    const asset = assets.find((a) => a.id === cid || a.name === cid);
    if (asset && !addedAssetIds.has(asset.id)) {
      addedAssetIds.add(asset.id);
      const isSpeaker = Boolean(shot.speaker && shot.speaker.includes(asset.name));
      ingredients.push({
        id: `ing_${asset.id}`,
        assetId: asset.id,
        kind: (asset.kind === 'scene' || asset.kind === 'prop' || asset.kind === 'voice'
          ? asset.kind
          : 'character') as DeckIngredient['kind'],
        name: asset.name,
        variant: asset.outfits?.[0] || '',
        previewUrl: asset.previewUrl,
        onScreen: asset.kind !== 'voice',
        speaking: isSpeaker || asset.kind === 'voice',
        voiceProfile: asset.voiceProfile,
      });
    }
  }

  // Also infer speaker if not already in ingredients
  if (shot.speaker && !ingredients.some((i) => i.name === shot.speaker)) {
    const matched = assets.find((a) => a.name === shot.speaker);
    if (matched) {
      ingredients.push({
        id: `ing_${matched.id}`,
        assetId: matched.id,
        kind: matched.kind === 'voice' ? 'voice' : 'character',
        name: matched.name,
        variant: matched.outfits?.[0] || '',
        previewUrl: matched.previewUrl,
        onScreen: matched.kind !== 'voice',
        speaking: true,
        voiceProfile: matched.voiceProfile,
      });
    }
  }

  const previzActors: BlockingActor[] =
    shot.previz?.actors && shot.previz.actors.length > 0
      ? shot.previz.actors.map((a, idx) => {
          const matchedAsset = assets.find((as) => as.name === a.label);
          return {
            id: a.id,
            assetId: matchedAsset?.id,
            name: a.label,
            x: a.x,
            y: a.y,
            facing: 90,
            color: a.color || ACTOR_COLORS[idx % ACTOR_COLORS.length],
            previewUrl: matchedAsset?.previewUrl,
          };
        })
      : ingredients
          .filter((i) => i.kind === 'character' || i.kind === 'prop')
          .slice(0, 3)
          .map((ing, idx) => ({
            id: `blk_${ing.id}`,
            assetId: ing.assetId,
            name: ing.name,
            x: 34 + idx * 24,
            y: 44 + (idx % 2) * 14,
            facing: 90,
            color: ACTOR_COLORS[idx % ACTOR_COLORS.length],
            previewUrl: ing.previewUrl,
          }));

  if (previzActors.length === 0) {
    previzActors.push({
      id: 'blk_default_1',
      name: shot.speaker || '主角',
      x: 50,
      y: 46,
      facing: 90,
      color: ACTOR_COLORS[0],
    });
  }

  const takes: DeckTake[] = shot.previewUrl
    ? [
        {
          id: `take_${shot.id}_v1`,
          version: 1,
          label: 'V1',
          previewUrl: shot.previewUrl,
          mediaType: shot.mediaType || (isVideoUrl(shot.previewUrl) ? 'video' : 'image'),
          model: shot.model || 'Seedance 2.6 Pro',
          kind: shot.ownership === 'external_import' ? 'import' : shot.mediaType === 'video' ? 'video' : 'image',
          createdAt: shot.updatedAt || new Date().toISOString(),
          selected: true,
        },
      ]
    : [];

  return {
    stylePreset: STYLE_PRESETS[0],
    continuityMode: 'none',
    genWorkflow: 'direct_video',
    aspectRatio: defaultAspectRatio,
    videoMode: 'reference-to-video',
    ingredients,
    blocking: {
      enabled: Boolean(shot.previz || shot.visualPrompt),
      description: shot.visualPrompt || '',
      camera: {
        x: shot.previz?.camera?.x ?? 50,
        y: shot.previz?.camera?.y ?? 82,
        angle: shot.previz?.camera?.angle ?? -90,
        lens: normalizeLens(shot.previz?.camera?.lens),
        move: normalizeCameraMove(shot.cameraMove),
      },
      actors: previzActors,
    },
    subCuts: [createSubCutFromShot(shot)],
    takes,
    activeTakeId: takes[0]?.id,
  };
}

function createSubCutFromShot(shot: Shot): DeckSubCut {
  const parsed = parseDialogueEmotion(shot.dialogue || '');
  return {
    id: `cut_${shot.id}_1`,
    durationSec: Math.max(1, Math.min(15, Number(shot.durationSec || 4))),
    framing: normalizeFraming(shot.framing),
    cameraMove: normalizeCameraMove(shot.cameraMove),
    action: shot.videoPrompt || shot.visualPrompt || '',
    hasDialogue: Boolean(shot.dialogue || shot.speaker),
    speaker: shot.speaker || '',
    emotion: parsed.emotion,
    dialogue: parsed.text,
  };
}

function compileDeckToShotPatch(
  deck: DirectorDeckData,
  extraPatch?: Partial<Shot>
): Partial<Shot> {
  const totalSec = Number(
    deck.subCuts.reduce((acc, c) => acc + Math.max(1, Math.min(15, Number(c.durationSec || 3))), 0).toFixed(1)
  );
  const firstCut = deck.subCuts[0];

  const onScreenItems = deck.ingredients.filter((i) => i.onScreen && i.kind !== 'voice');
  const ingredientDesc = onScreenItems
    .map((i) => (i.variant?.trim() ? `@${i.name}(${i.variant.trim()})` : `@${i.name}`))
    .join('、');

  const cinemaCompiled = compileCinemaOpticalPrompt({
    optical: deck.optical,
    cameraMove: firstCut?.cameraMove,
    targetModel: extraPatch?.model,
  });

  const visualParts: string[] = [];
  if (deck.stylePreset) visualParts.push(`[风格:${deck.stylePreset}]`);
  if (cinemaCompiled.visualTag) visualParts.push(cinemaCompiled.visualTag);
  if (deck.blocking.enabled && deck.blocking.description.trim()) {
    visualParts.push(`开场站位：${deck.blocking.description.trim()}`);
  }
  if (firstCut) {
    visualParts.push(`${firstCut.framing}·${firstCut.cameraMove}：${firstCut.action.trim()}`);
  }
  if (ingredientDesc) {
    visualParts.push(`出镜锚点：${ingredientDesc}`);
  }
  const compiledVisualPrompt = visualParts.filter(Boolean).join(' ');

  const videoParts: string[] = [];
  if (deck.stylePreset) videoParts.push(`[${deck.stylePreset}]`);
  if (cinemaCompiled.videoDirective) videoParts.push(cinemaCompiled.videoDirective);
  if (deck.continuityMode === 'last_frame') videoParts.push('[尾帧续画衔接上一镜]');
  if (deck.blocking.enabled && deck.blocking.description.trim()) {
    videoParts.push(`开场站位：${deck.blocking.description.trim()}`);
  }
  let cursor = 0;
  deck.subCuts.forEach((cut, idx) => {
    const dur = Math.max(1, Math.min(15, Number(cut.durationSec || 3)));
    const start = cursor.toFixed(1);
    const end = (cursor + dur).toFixed(1);
    cursor += dur;
    const dial =
      cut.hasDialogue && cut.dialogue.trim()
        ? ` | 台词：${cut.speaker || '画外音'}${cut.emotion ? `(${cut.emotion})` : ''}「${cut.dialogue.trim()}」`
        : '';
    videoParts.push(
      `[切镜${idx + 1} ${start}-${end}s ${cut.framing}/${cut.cameraMove}] ${cut.action.trim()}${dial}`
    );
  });
  const compiledVideoPrompt = videoParts.filter(Boolean).join('\n');

  const dialogueCuts = deck.subCuts.filter((c) => c.hasDialogue && c.dialogue.trim());
  const combinedSpeaker = dialogueCuts[0]?.speaker || '';
  const combinedDialogue = dialogueCuts
    .map((c) => `${c.emotion ? `（${c.emotion}）` : ''}${c.dialogue.trim()}`)
    .join(' / ');

  const castIds = Array.from(
    new Set(
      deck.ingredients
        .filter((i) => (i.onScreen || i.speaking) && i.assetId)
        .map((i) => i.assetId as string)
    )
  );

  const syncedPreviz: PrevizBlocking = {
    camera: {
      x: deck.blocking.camera.x,
      y: deck.blocking.camera.y,
      angle: deck.blocking.camera.angle,
      lens: deck.blocking.camera.lens,
    },
    actors: deck.blocking.actors.map((a) => ({
      id: a.id,
      label: a.name,
      x: a.x,
      y: a.y,
      color: a.color,
    })),
  };

  return {
    durationSec: Math.max(1, totalSec),
    framing: firstCut?.framing || '中景',
    cameraMove: firstCut?.cameraMove || '固定',
    speaker: combinedSpeaker,
    dialogue: combinedDialogue,
    visualPrompt: compiledVisualPrompt,
    videoPrompt: compiledVideoPrompt,
    castIds,
    previz: syncedPreviz,
    ...extraPatch,
    directorDeck: deck,
  } as Partial<Shot>;
}

function computeQuotas(ingredients: DeckIngredient[]) {
  let image = 0;
  let video = 0;
  let audio = 0;
  for (const ing of ingredients) {
    if (ing.kind === 'last_frame' || ing.kind === 'blocking_frame') {
      if (ing.isVideoRef) video += 1;
      else if (ing.onScreen) image += 1;
      continue;
    }
    if (ing.onScreen && ing.kind !== 'voice') image += 1;
    if (ing.isVideoRef) video += 1;
    if (ing.speaking || ing.kind === 'voice') audio += 1;
  }
  return { image, video, audio };
}

function parseAtMentions(
  text: string,
  ingredients: DeckIngredient[],
  assets: AssetCard[]
): Array<{ name: string; previewUrl?: string; isVoice?: boolean }> {
  if (!text) return [];
  const matches = text.match(/@([^\s，。！？,.;:：()（）「」【】\[\]]+)/g) || [];
  const seen = new Set<string>();
  const result: Array<{ name: string; previewUrl?: string; isVoice?: boolean }> = [];

  for (const raw of matches) {
    const token = raw.slice(1).trim();
    if (!token || seen.has(token)) continue;
    seen.add(token);
    const ing = ingredients.find((i) => i.name === token || token.startsWith(i.name));
    const asset = assets.find((a) => a.name === token || token.startsWith(a.name));
    result.push({
      name: ing?.name || asset?.name || token,
      previewUrl: ing?.previewUrl || asset?.previewUrl,
      isVoice: ing?.kind === 'voice' || asset?.kind === 'voice',
    });
  }
  return result;
}

/* ============================================================================
   Props (100% Backwards-Compatible + Optional Director Deck Props)
   ============================================================================ */

interface Props {
  episode: Episode;
  selectedShotId: string | null;
  onSelectShot: (id: string) => void;
  onUpdateShot: (shotId: string, patch: Partial<Shot>) => Promise<void>;
  onCreateShot: () => Promise<void>;
  onDeleteShot: (shotId: string) => Promise<void>;
  onReorderShots: (orderedIds: string[]) => Promise<void>;
  onImportMedia: (shotId: string, file: File) => Promise<void>;
  onRunShotJob: (shot: Shot, kind: 'image' | 'video') => Promise<void>;
  onAskAgentAboutShot: (shot: Shot) => void;
  onAddDailiesNote: (shotId: string, comment: string) => Promise<void>;
  onOpenTheatre: () => void;
  onQuickExport: (fmt: 'jianying' | 'fcpxml') => Promise<void>;
  // New optional props for Director Deck integration
  assets?: AssetCard[];
  models?: ModelCapability[];
  aspectRatio?: string;
  viewSwitcher?: React.ReactNode;
  onNextStage?: () => void;
  onOpenCanvas?: () => void;
  onOpenTimeline?: () => void;
  onGenerateFromScript?: () => Promise<void>;
  onBatchRunPipeline?: (kind: 'image' | 'video', shotIds: string[]) => Promise<void>;
  onWorkspaceUpdated?: (next: WorkspaceState) => void;
  onToast?: (msg: string) => void;
}

/* ============================================================================
   Main Component: Auteur Director Deck
   ============================================================================ */

export const StoryboardStudio: React.FC<Props> = ({
  episode,
  selectedShotId,
  onSelectShot,
  onUpdateShot,
  onCreateShot,
  onDeleteShot,
  onReorderShots,
  onImportMedia,
  onRunShotJob,
  onAskAgentAboutShot,
  onAddDailiesNote,
  onOpenTheatre,
  onQuickExport,
  assets = [],
  models = [],
  aspectRatio = '16:9',
  viewSwitcher,
  onNextStage,
  onOpenTimeline,
  onGenerateFromScript,
  onBatchRunPipeline,
  onWorkspaceUpdated,
  onToast,
}) => {
  const [viewMode, setViewMode] = useState<'deck' | 'list'>('deck');
  const [activeSceneFilter, setActiveSceneFilter] = useState<string>('ALL');
  const [scriptDrawerOpen, setScriptDrawerOpen] = useState(false);
  const [blockingOpen, setBlockingOpen] = useState(false);
  const [cinemaOpen, setCinemaOpen] = useState(true);
  const [comparePrevOpen, setComparePrevOpen] = useState(false);
  const [retouchModalOpen, setRetouchModalOpen] = useState(false);
  const [dailiesOpen, setDailiesOpen] = useState(false);
  const [compiledPromptOpen, setCompiledPromptOpen] = useState(false);
  const [addIngOpen, setAddIngOpen] = useState(false);
  const [atPickerCutId, setAtPickerCutId] = useState<string | null>(null);
  const [dailiesInput, setDailiesInput] = useState('');
  const [creatingShot, setCreatingShot] = useState(false);
  const [generatingFromScript, setGeneratingFromScript] = useState(false);
  const [importingFromCanvas, setImportingFromCanvas] = useState(false);
  const [runningJobKind, setRunningJobKind] = useState<'image' | 'video' | null>(null);
  const [batchRunning, setBatchRunning] = useState(false);
  const [exportingFmt, setExportingFmt] = useState<'jianying' | 'fcpxml' | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [dragTargetId, setDragTargetId] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const nleFileInputRef = useRef<HTMLInputElement>(null);
  const addIngAnchorRef = useRef<HTMLDivElement>(null);
  const [rebuildingSceneId, setRebuildingSceneId] = useState<string | null>(null);
  const [auditingEpisode, setAuditingEpisode] = useState(false);
  const [importingNle, setImportingNle] = useState(false);
  const [nleDiffModal, setNleDiffModal] = useState<{
    fileName: string;
    content: string;
    timelineName: string;
    diff: NleRoundtripDiff;
    removeCutShots: boolean;
  } | null>(null);
  const [applyingNleDiff, setApplyingNleDiff] = useState(false);
  const [auditDrawerOpen, setAuditDrawerOpen] = useState(false);
  const [patchingAssetId, setPatchingAssetId] = useState<string | null>(null);
  const [sandboxPatchPrompt, setSandboxPatchPrompt] = useState<{
    ingId: string;
    asset: AssetCard;
    outfitId?: string;
  } | null>(null);

  const saveTimerRef = useRef<number | null>(null);
  const pendingSaveRef = useRef<{ shotId: string; patch: Partial<Shot> } | null>(null);

  // Scene groups for top filter pills & bottom filmstrip (backed by first-class episode.scenes)
  const sceneGroups = useMemo(() => {
    const scenesList = Array.isArray(episode.scenes) ? episode.scenes : [];
    const sceneById = new Map(scenesList.map((sc) => [sc.id, sc]));
    const map = new Map<
      string,
      {
        scene: string;
        sceneId: string;
        sceneCode: string;
        scriptDirty: boolean;
        shotStatus: string;
        lastError: string;
        shots: Shot[];
        totalSec: number;
      }
    >();

    // Seed groups from first-class scenes so empty/failed scenes still show up for single-scene compile
    for (const sc of scenesList) {
      const label = `${sc.sceneCode} · ${sc.location}`;
      map.set(sc.id, {
        scene: label,
        sceneId: sc.id,
        sceneCode: sc.sceneCode,
        scriptDirty: Boolean(sc.scriptDirty),
        shotStatus: sc.shotStatus || 'empty',
        lastError: sc.lastError || '',
        shots: [],
        totalSec: 0,
      });
    }

    for (const shot of episode.shots) {
      const matchedScene = shot.sceneId ? sceneById.get(shot.sceneId) : null;
      const key = matchedScene ? matchedScene.id : (shot.scene || '').trim() || '未分组';
      const entry = map.get(key) || {
        scene: (shot.scene || '').trim() || '未分组',
        sceneId: shot.sceneId || '',
        sceneCode: '',
        scriptDirty: false,
        shotStatus: 'ready',
        lastError: '',
        shots: [],
        totalSec: 0,
      };
      entry.shots.push(shot);
      entry.totalSec += Number(shot.durationSec || 0);
      map.set(key, entry);
    }

    const list = Array.from(map.values());
    // When shots exist, hide purely empty unmatched groups unless they are dirty/failed or no shots exist
    return list.filter((g) => g.shots.length > 0 || g.scriptDirty || g.shotStatus === 'failed' || episode.shots.length === 0);
  }, [episode.shots, episode.scenes]);

  const handleCompileSingleScene = async (sceneId: string, sceneLabel?: string) => {
    if (!sceneId || rebuildingSceneId) return;
    setRebuildingSceneId(sceneId);
    setStatusNotice(`正在精拆场次「${sceneLabel || sceneId}」并核对原剧本台词…`);
    try {
      const res = await api.compileStoryboardScene({
        episodeId: episode.id,
        sceneId,
        syncToCanvas: true,
      });
      if (res.state && onWorkspaceUpdated) onWorkspaceUpdated(res.state);
      if (!res.ok) {
        setStatusNotice(`场次「${sceneLabel || sceneId}」拆镜失败：${res.error || '请检查模型配置后重试'}`);
      } else {
        setStatusNotice(res.summary || `场次「${sceneLabel || sceneId}」已重拆完成`);
        onToast?.(res.summary || `场次 ${res.sceneCode} 拆镜完成`);
      }
    } catch (err: any) {
      setStatusNotice(`单场拆镜异常：${err?.message || '网络错误'}`);
    } finally {
      setRebuildingSceneId(null);
    }
  };

  const handleAuditStoryboard = async () => {
    if (auditingEpisode) return;
    setAuditingEpisode(true);
    try {
      const res = await api.auditStoryboardEpisode({ episodeId: episode.id });
      if (res.state && onWorkspaceUpdated) onWorkspaceUpdated(res.state);
      if (res.summary) setStatusNotice(res.summary);
    } catch (err: any) {
      setStatusNotice(`体检失败：${err?.message || '请求异常'}`);
    } finally {
      setAuditingEpisode(false);
    }
  };

  // Reset filter if current scene no longer exists
  useEffect(() => {
    if (activeSceneFilter !== 'ALL' && !sceneGroups.some((g) => g.scene === activeSceneFilter)) {
      setActiveSceneFilter('ALL');
    }
  }, [activeSceneFilter, sceneGroups]);

  const visibleShots = useMemo(() => {
    if (activeSceneFilter === 'ALL') return episode.shots;
    const grp = sceneGroups.find((g) => g.scene === activeSceneFilter);
    if (grp) return grp.shots;
    return episode.shots.filter(
      (s) => ((s.scene || '').trim() || '未分组') === activeSceneFilter
    );
  }, [episode.shots, activeSceneFilter, sceneGroups]);

  const selectedShot = useMemo(() => {
    const exact = visibleShots.find((s) => s.id === selectedShotId);
    return exact || visibleShots[0] || episode.shots[0] || null;
  }, [visibleShots, episode.shots, selectedShotId]);

  const selectedGlobalIndex = selectedShot
    ? episode.shots.findIndex((s) => s.id === selectedShot.id)
    : -1;
  const prevShot = selectedGlobalIndex > 0 ? episode.shots[selectedGlobalIndex - 1] : null;

  // Local reactive draft for snappy typing without cursor lag
  const [deckDraft, setDeckDraft] = useState<DirectorDeckData | null>(() =>
    selectedShot ? hydrateDirectorDeck(selectedShot, assets, aspectRatio) : null
  );
  const [titleDraft, setTitleDraft] = useState<string>(selectedShot?.title || '');
  const [sceneDraft, setSceneDraft] = useState<string>(selectedShot?.scene || '');

  // Flush any pending debounced edit safely (e.g. before switching shots or unmounting)
  const flushPendingSave = useCallback(() => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (pendingSaveRef.current) {
      const { shotId, patch } = pendingSaveRef.current;
      pendingSaveRef.current = null;
      void onUpdateShot(shotId, patch);
    }
  }, [onUpdateShot]);

  // Re-hydrate full local draft ONLY when switching to a different shot
  const activeShotId = selectedShot?.id || null;
  useEffect(() => {
    flushPendingSave();
    if (!selectedShot) {
      setDeckDraft(null);
      setTitleDraft('');
      setSceneDraft('');
      return;
    }
    setDeckDraft(hydrateDirectorDeck(selectedShot, assets, aspectRatio));
    setTitleDraft(selectedShot.title || '');
    setSceneDraft(selectedShot.scene || '');
    setConfirmDeleteId(null);
  }, [activeShotId]); // eslint-disable-line react-hooks/exhaustive-deps

  // When external media arrives for the CURRENT shot (e.g. generation job / file import),
  // append it cleanly into takes without clobbering active typing in the compiler
  const activeShotPreview = selectedShot?.previewUrl || '';
  const activeShotMediaType = selectedShot?.mediaType || 'image';
  useEffect(() => {
    if (!selectedShot || !activeShotPreview) return;
    setDeckDraft((prev) => {
      if (!prev) return prev;
      if (prev.takes.some((t) => t.previewUrl === activeShotPreview)) return prev;
      const nextVer = prev.takes.reduce((m, t) => Math.max(m, t.version), 0) + 1;
      const newTake: DeckTake = {
        id: `take_${selectedShot.id}_v${nextVer}_${Date.now().toString(36)}`,
        version: nextVer,
        label: `V${nextVer}`,
        previewUrl: activeShotPreview,
        mediaType: activeShotMediaType || (isVideoUrl(activeShotPreview) ? 'video' : 'image'),
        model: selectedShot.model || 'Director Deck',
        kind:
          selectedShot.ownership === 'external_import'
            ? 'import'
            : activeShotMediaType === 'video'
              ? 'video'
              : 'image',
        createdAt: selectedShot.updatedAt || new Date().toISOString(),
        selected: true,
      };
      return {
        ...prev,
        takes: [...prev.takes.map((t) => ({ ...t, selected: false })), newTake],
        activeTakeId: newTake.id,
      };
    });
  }, [activeShotId, activeShotPreview, activeShotMediaType]); // eslint-disable-line react-hooks/exhaustive-deps

  // Flush pending edit on unmount
  useEffect(() => {
    return () => {
      flushPendingSave();
    };
  }, [flushPendingSave]);

  // Close popovers on outside click or Esc
  useEffect(() => {
    if (!addIngOpen && !atPickerCutId && !scriptDrawerOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (
        addIngOpen &&
        addIngAnchorRef.current &&
        !addIngAnchorRef.current.contains(e.target as Node)
      ) {
        setAddIngOpen(false);
      }
      if (atPickerCutId && !(e.target as HTMLElement)?.closest?.('.dd-at-picker-wrap')) {
        setAtPickerCutId(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAddIngOpen(false);
        setAtPickerCutId(null);
        setScriptDrawerOpen(false);
      }
    };
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [addIngOpen, atPickerCutId, scriptDrawerOpen]);

  const flashNotice = useCallback((msg: string) => {
    setStatusNotice(msg);
    window.setTimeout(() => {
      setStatusNotice((prev) => (prev === msg ? null : prev));
    }, 3400);
  }, []);

  // Persist deck edits immediately or debounced
  const persistDeck = useCallback(
    (
      nextDeck: DirectorDeckData,
      options?: { immediate?: boolean; extraPatch?: Partial<Shot> }
    ) => {
      if (!selectedShot) return;
      setDeckDraft(nextDeck);
      const patch = compileDeckToShotPatch(nextDeck, options?.extraPatch);
      if (pendingSaveRef.current && pendingSaveRef.current.shotId !== selectedShot.id) {
        flushPendingSave();
      }
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (options?.immediate) {
        pendingSaveRef.current = null;
        void onUpdateShot(selectedShot.id, patch);
      } else {
        const targetId = selectedShot.id;
        pendingSaveRef.current = { shotId: targetId, patch };
        saveTimerRef.current = window.setTimeout(() => {
          pendingSaveRef.current = null;
          saveTimerRef.current = null;
          void onUpdateShot(targetId, patch);
        }, 360);
      }
    },
    [selectedShot, onUpdateShot, flushPendingSave]
  );

  // Importable canvas nodes for blank workspace onboarding
  const importableCanvasNodes = useMemo(() => {
    const existingRefIds = new Set(episode.shots.map((s) => s.id));
    return [...(episode.canvasNodes || [])]
      .filter((n) => VISUAL_CANVAS_TYPES.has(n.type) && !(n.refId && existingRefIds.has(n.refId)))
      .sort((a, b) => a.x - b.x || a.y - b.y);
  }, [episode.canvasNodes, episode.shots]);

  // Dynamic model list prioritizing optional `models` prop with multi-category & custom ★ support
  const filteredModels = useMemo(() => {
    const targetKind = deckDraft?.genWorkflow === 'keyframe_first' ? 'image' : 'video';
    if (models && models.length > 0) {
      const matched = models.filter((m) => {
        if (m.kind === targetKind) return true;
        if (!Array.isArray(m.categories) || m.categories.length === 0) return false;
        const norm = m.categories.map((c) => String(c).toLowerCase());
        if (norm.includes(targetKind) || norm.includes('all') || norm.includes('multimodal')) {
          return true;
        }
        if (targetKind === 'video' && (norm.includes('lipsync') || norm.includes('upscale'))) {
          return true;
        }
        if (targetKind === 'image' && norm.includes('upscale')) {
          return true;
        }
        return false;
      });
      if (matched.length > 0) return matched;
      return models;
    }
    const fallbackNames =
      targetKind === 'image' ? DEFAULT_FALLBACK_IMAGE_MODELS : DEFAULT_FALLBACK_VIDEO_MODELS;
    return fallbackNames.map<ModelCapability>((name, idx) => ({
      id: `fallback_${targetKind}_${idx}`,
      name,
      kind: targetKind,
      tier: 'standard',
      costPerUnit: targetKind === 'video' ? 0.18 : 0.04,
      unit: 'run',
      modes: [],
      note: '',
    }));
  }, [models, deckDraft?.genWorkflow]);

  const quotas = useMemo(
    () => (deckDraft ? computeQuotas(deckDraft.ingredients) : { image: 0, video: 0, audio: 0 }),
    [deckDraft]
  );

  const readyCount = useMemo(
    () => episode.shots.filter((s) => Boolean(s.previewUrl)).length,
    [episode.shots]
  );

  const totalEpisodeSec = useMemo(
    () => episode.shots.reduce((acc, s) => acc + Number(s.durationSec || 0), 0),
    [episode.shots]
  );

  const activeTake = useMemo(() => {
    if (!deckDraft || deckDraft.takes.length === 0) return null;
    return (
      deckDraft.takes.find((t) => t.id === deckDraft.activeTakeId) ||
      deckDraft.takes[deckDraft.takes.length - 1]
    );
  }, [deckDraft]);

  const activePreviewUrl = activeTake?.previewUrl || selectedShot?.previewUrl || '';
  const activeMediaType =
    activeTake?.mediaType ||
    selectedShot?.mediaType ||
    (isVideoUrl(activePreviewUrl) ? 'video' : 'image');

  /* ── Handlers: Ingredients ──────────────────────────────────────────── */

  const handleAddAssetIngredient = (asset: AssetCard) => {
    if (!deckDraft) return;
    const exists = deckDraft.ingredients.find(
      (i) => i.assetId === asset.id || i.name === asset.name
    );
    if (exists) {
      flashNotice(`「${asset.name}」已在当前镜头关联素材中`);
      setAddIngOpen(false);
      return;
    }
    const kind: DeckIngredient['kind'] =
      asset.kind === 'scene' || asset.kind === 'prop' || asset.kind === 'voice'
        ? asset.kind
        : 'character';
    const nextIng: DeckIngredient = {
      id: `ing_${asset.id}_${Date.now().toString(36)}`,
      assetId: asset.id,
      kind,
      name: asset.name,
      variant: asset.outfits?.[0] || '',
      previewUrl: asset.previewUrl,
      onScreen: kind !== 'voice',
      speaking: kind === 'voice',
      voiceProfile: asset.voiceProfile,
    };
    persistDeck(
      { ...deckDraft, ingredients: [...deckDraft.ingredients, nextIng] },
      { immediate: true }
    );
    setAddIngOpen(false);
  };

  const handleAddVoiceoverIngredient = () => {
    if (!deckDraft) return;
    const count = deckDraft.ingredients.filter((i) => i.kind === 'voice').length + 1;
    const nextIng: DeckIngredient = {
      id: `ing_voice_${Date.now().toString(36)}`,
      kind: 'voice',
      name: count === 1 ? '画外旁白' : `画外配音 ${count}`,
      variant: '沉稳叙事音色',
      onScreen: false,
      speaking: true,
    };
    persistDeck(
      { ...deckDraft, ingredients: [...deckDraft.ingredients, nextIng] },
      { immediate: true }
    );
    setAddIngOpen(false);
  };

  const handleToggleLastFrameContinuity = () => {
    if (!deckDraft) return;
    const hasAnchor = deckDraft.ingredients.some((i) => i.kind === 'last_frame');
    if (hasAnchor) {
      persistDeck(
        {
          ...deckDraft,
          continuityMode: deckDraft.continuityMode === 'last_frame' ? 'none' : deckDraft.continuityMode,
          ingredients: deckDraft.ingredients.filter((i) => i.kind !== 'last_frame'),
        },
        { immediate: true }
      );
      flashNotice('已关闭尾帧续画连续锚点');
      return;
    }
    if (!prevShot) {
      flashNotice('当前是首个镜头，无上一镜尾帧可续画');
      return;
    }
    const anchorIng: DeckIngredient = {
      id: `ing_lastframe_${prevShot.id}`,
      kind: 'last_frame',
      name: `承接 ${prevShot.code} 尾帧`,
      variant: prevShot.title,
      previewUrl: prevShot.previewUrl || '',
      onScreen: true,
      speaking: false,
      isVideoRef: prevShot.mediaType === 'video' && isVideoUrl(prevShot.previewUrl),
    };
    persistDeck(
      {
        ...deckDraft,
        continuityMode: 'last_frame',
        ingredients: [anchorIng, ...deckDraft.ingredients.filter((i) => i.kind !== 'last_frame')],
      },
      { immediate: true }
    );
    flashNotice(`已关联上一镜 ${prevShot.code} 作为尾帧续画锚点`);
    setAddIngOpen(false);
  };

  const handleToggleBlockingFrameAnchor = () => {
    if (!deckDraft) return;
    const hasAnchor = deckDraft.ingredients.some((i) => i.kind === 'blocking_frame');
    if (hasAnchor) {
      persistDeck(
        {
          ...deckDraft,
          continuityMode:
            deckDraft.continuityMode === 'blocking_frame' ? 'none' : deckDraft.continuityMode,
          ingredients: deckDraft.ingredients.filter((i) => i.kind !== 'blocking_frame'),
        },
        { immediate: true }
      );
      return;
    }
    if (!deckDraft.blocking.snapshotUrl) {
      setBlockingOpen(true);
      setAddIngOpen(false);
      flashNotice('请先在 2D 站位板中点击「截取站位参考帧」');
      return;
    }
    const snapIng: DeckIngredient = {
      id: `ing_blocking_${Date.now().toString(36)}`,
      kind: 'blocking_frame',
      name: '2D 站位参考帧',
      variant: `${deckDraft.blocking.camera.lens} · ${deckDraft.blocking.camera.move}`,
      previewUrl: deckDraft.blocking.snapshotUrl,
      onScreen: true,
      speaking: false,
    };
    persistDeck(
      {
        ...deckDraft,
        continuityMode: 'blocking_frame',
        ingredients: [snapIng, ...deckDraft.ingredients],
      },
      { immediate: true }
    );
    setAddIngOpen(false);
  };

  const handleImportNleFile = async (file: File) => {
    setImportingNle(true);
    try {
      const content = await file.text();
      // If episode already has shots, compute Bidirectional NLE Roundtrip Diff first so director sees cut/extended/locked impact!
      if ((episode.shots || []).length > 0) {
        const diffRes = await api.diffNleTimeline({
          episodeId: episode.id,
          fileName: file.name,
          content,
        });
        if (!diffRes.ok || !diffRes.diff) {
          setStatusNotice(`粗剪回批解析失败：${diffRes.error || '无法解析文件'}`);
          onToast?.(diffRes.error || '粗剪回批失败');
          return;
        }
        setNleDiffModal({
          fileName: file.name,
          content,
          timelineName: diffRes.timelineName || file.name,
          diff: diffRes.diff,
          removeCutShots: false,
        });
        return;
      }

      const res = await api.importNleTimeline({
        episodeId: episode.id,
        fileName: file.name,
        content,
      });
      if (!res.ok) {
        setStatusNotice(`粗剪时间线导入失败：${res.error || '无法解析文件'}`);
        onToast?.(res.error || '粗剪导入失败');
        return;
      }
      if (res.state) onWorkspaceUpdated?.(res.state);
      const msg = `已导入粗剪 ${file.name}（${res.importedCount || 0} 条实拍片段）`;
      setStatusNotice(msg);
      onToast?.(msg);
    } catch (err: any) {
      setStatusNotice(`粗剪导入异常：${err?.message || '未知错误'}`);
    } finally {
      setImportingNle(false);
    }
  };

  const handleConfirmApplyNleDiff = async () => {
    if (!nleDiffModal || applyingNleDiff) return;
    setApplyingNleDiff(true);
    try {
      const res = await api.applyNleDiff({
        episodeId: episode.id,
        fileName: nleDiffModal.fileName,
        content: nleDiffModal.content,
        removeCutShots: nleDiffModal.removeCutShots,
      });
      if (!res.ok) {
        setStatusNotice(`应用回批失败：${res.error || '未知错误'}`);
        return;
      }
      if (res.state) onWorkspaceUpdated?.(res.state);
      const s = res.diff?.summary;
      const msg = s
        ? `剪辑回批完成：新增 ${s.addedCount} · 删镜停算 ${s.removedCount}（省 $${s.estimatedSavedCostUsd.toFixed(2)}）· 改时长 ${s.durationChangedCount} · 锁定保持 ${s.lockedProtectedCount}`
        : `已应用剪辑回批 ${nleDiffModal.fileName}`;
      setStatusNotice(msg);
      onToast?.(msg);
      setNleDiffModal(null);
    } catch (err: any) {
      setStatusNotice(`应用回批异常：${err?.message || '未知错误'}`);
    } finally {
      setApplyingNleDiff(false);
    }
  };

  const handleSelectIngredientOutfit = (
    ing: DeckIngredient,
    matchedAsset: AssetCard,
    nextOutfitId: string
  ) => {
    if (!selectedShot || !deckDraft) return;
    const outfit = (matchedAsset.outfitVariants || []).find((o) => o.id === nextOutfitId);
    const nextPreviewUrl = outfit?.previewUrl || matchedAsset.previewUrl || ing.previewUrl;
    const nextVariant = outfit ? outfit.name : '';
    const nextMap: Record<string, string> = {
      ...(selectedShot.selectedOutfitByAssetId || {}),
    };
    if (nextOutfitId) {
      nextMap[matchedAsset.id] = nextOutfitId;
    } else {
      delete nextMap[matchedAsset.id];
    }
    const nextIngredients = deckDraft.ingredients.map((i) =>
      i.id === ing.id ? { ...i, previewUrl: nextPreviewUrl, variant: nextVariant } : i
    );
    persistDeck(
      { ...deckDraft, ingredients: nextIngredients },
      { immediate: true, extraPatch: { selectedOutfitByAssetId: nextMap } }
    );
    setStatusNotice(
      outfit
        ? `已将本镜「${matchedAsset.name}」切换为造型「${outfit.name}」`
        : `已将本镜「${matchedAsset.name}」恢复为默认主装`
    );
  };

  const handleQuickPatchAssetPortrait = async (
    ingId: string,
    matchedAsset: AssetCard,
    outfitId?: string,
    sandboxMode?: boolean
  ) => {
    setPatchingAssetId(matchedAsset.id);
    try {
      const res = await api.generateAssetPortrait({
        assetId: matchedAsset.id,
        outfitId,
        sandboxMode,
      });
      if (!res.ok) {
        if (res.needsProviderConfig) {
          setSandboxPatchPrompt({ ingId, asset: matchedAsset, outfitId });
          setStatusNotice(`未配置生图 API Key，可点击下方「$0 沙盒补图」为 ${matchedAsset.name} 生成定妆图`);
          return;
        }
        setStatusNotice(res.errors?.[0] || res.note || '补图失败');
        return;
      }
      setSandboxPatchPrompt(null);
      if (res.state) onWorkspaceUpdated?.(res.state);
      const updatedAsset = res.state?.assets?.find((a) => a.id === matchedAsset.id);
      const updatedOutfit = outfitId
        ? updatedAsset?.outfitVariants?.find((o) => o.id === outfitId)
        : undefined;
      const previewUrl = updatedOutfit?.previewUrl || updatedAsset?.previewUrl;
      if (previewUrl && deckDraft) {
        const nextIngredients = deckDraft.ingredients.map((i) =>
          i.id === ingId || i.assetId === matchedAsset.id ? { ...i, previewUrl } : i
        );
        persistDeck({ ...deckDraft, ingredients: nextIngredients }, { immediate: true });
      }
      const msg = sandboxMode
        ? `已用 $0 沙盒为「${matchedAsset.name}」补齐定妆参考图`
        : `已为「${matchedAsset.name}」生成定妆参考图`;
      setStatusNotice(msg);
      onToast?.(msg);
    } catch (err: any) {
      setStatusNotice(`补图失败：${err?.message || '未知错误'}`);
    } finally {
      setPatchingAssetId(null);
    }
  };

  const handleUpdateIngredient = (
    ingId: string,
    patch: Partial<DeckIngredient>,
    immediate = true
  ) => {
    if (!deckDraft) return;
    const nextIngredients = deckDraft.ingredients.map((i) =>
      i.id === ingId ? { ...i, ...patch } : i
    );
    persistDeck({ ...deckDraft, ingredients: nextIngredients }, { immediate });
    // Sync off-screen / speaking toggles onto canonical Shot fields for assetReferenceResolver & lipSync
    if (selectedShot && (patch.onScreen !== undefined || patch.speaking !== undefined)) {
      const visualDisabledAssetIds = nextIngredients
        .filter((i) => i.assetId && i.kind !== 'voice' && !i.onScreen)
        .map((i) => String(i.assetId));
      const anyOnScreenSpeaker = nextIngredients.some((i) => i.speaking && i.onScreen);
      void onUpdateShot(selectedShot.id, {
        visualDisabledAssetIds,
        ...(patch.speaking !== undefined ? { lipSync: anyOnScreenSpeaker } : {}),
      });
    }
  };

  const handleRemoveIngredient = (ingId: string) => {
    if (!deckDraft) return;
    const target = deckDraft.ingredients.find((i) => i.id === ingId);
    const nextIngredients = deckDraft.ingredients.filter((i) => i.id !== ingId);
    let nextContinuity = deckDraft.continuityMode;
    if (target?.kind === 'last_frame' && nextContinuity === 'last_frame') nextContinuity = 'none';
    if (target?.kind === 'blocking_frame' && nextContinuity === 'blocking_frame') {
      nextContinuity = 'none';
    }
    persistDeck(
      { ...deckDraft, continuityMode: nextContinuity, ingredients: nextIngredients },
      { immediate: true }
    );
  };

  /* ── Handler: Smart Asset Binding (智能绑定资产) ─────────────────────── */

  const handleSmartBindAssets = () => {
    if (!selectedShot || !deckDraft) return;
    const visualCorpus = [
      titleDraft,
      deckDraft.blocking.description,
      ...deckDraft.subCuts.map((c) => c.action),
      selectedShot.visualPrompt || '',
      selectedShot.videoPrompt || '',
    ].join('\n');

    const speakerNames = new Set(
      deckDraft.subCuts
        .filter((c) => c.hasDialogue && c.speaker.trim())
        .map((c) => c.speaker.trim())
    );
    if (selectedShot.speaker?.trim()) speakerNames.add(selectedShot.speaker.trim());

    const explicitAtTokens = new Set(
      (visualCorpus.match(/@([^\s，。！？,.;:：()（）「」【】\[\]]+)/g) || []).map((m) =>
        m.slice(1).trim()
      )
    );

    const nextIngredients = [...deckDraft.ingredients];
    let addedCount = 0;
    let updatedCount = 0;

    for (const asset of assets) {
      const mentionedVisually =
        explicitAtTokens.has(asset.name) || visualCorpus.includes(asset.name);
      const isSpeaking =
        speakerNames.has(asset.name) ||
        Array.from(speakerNames).some((sp) => sp.includes(asset.name));

      if (!mentionedVisually && !isSpeaking) continue;

      const idx = nextIngredients.findIndex(
        (i) => i.assetId === asset.id || i.name === asset.name
      );
      if (idx >= 0) {
        const curr = nextIngredients[idx];
        const nextOnScreen = curr.onScreen || (mentionedVisually && asset.kind !== 'voice');
        const nextSpeaking = curr.speaking || isSpeaking || asset.kind === 'voice';
        if (nextOnScreen !== curr.onScreen || nextSpeaking !== curr.speaking) {
          nextIngredients[idx] = {
            ...curr,
            onScreen: nextOnScreen,
            speaking: nextSpeaking,
          };
          updatedCount += 1;
        }
      } else {
        const kind: DeckIngredient['kind'] =
          asset.kind === 'scene' || asset.kind === 'prop' || asset.kind === 'voice'
            ? asset.kind
            : 'character';
        nextIngredients.push({
          id: `ing_${asset.id}_${Date.now().toString(36)}`,
          assetId: asset.id,
          kind,
          name: asset.name,
          variant: asset.outfits?.[0] || '',
          previewUrl: asset.previewUrl,
          onScreen: mentionedVisually && kind !== 'voice',
          speaking: isSpeaking || kind === 'voice',
          voiceProfile: asset.voiceProfile,
        });
        addedCount += 1;
      }
    }

    // Also add custom speakers not found in project assets as voice/character bindings
    for (const sp of speakerNames) {
      if (!sp) continue;
      const exists = nextIngredients.find((i) => i.name === sp);
      if (exists) {
        if (!exists.speaking) {
          exists.speaking = true;
          updatedCount += 1;
        }
      } else {
        nextIngredients.push({
          id: `ing_sp_${Date.now().toString(36)}_${sp}`,
          kind: sp.includes('旁白') || sp.includes('画外') ? 'voice' : 'character',
          name: sp,
          onScreen: !(sp.includes('旁白') || sp.includes('画外')),
          speaking: true,
        });
        addedCount += 1;
      }
    }

    if (addedCount === 0 && updatedCount === 0) {
      flashNotice('当前镜头文本中的资产与说话人已全部精准绑定');
      return;
    }
    persistDeck({ ...deckDraft, ingredients: nextIngredients }, { immediate: true });
    flashNotice(`智能绑定完成：新增 ${addedCount} 项素材，自动更新 ${updatedCount} 项出镜/说话状态`);
  };

  /* ── Handlers: Multi-Cut Sequence ───────────────────────────────────── */

  const handleAddSubCut = () => {
    if (!deckDraft) return;
    const last = deckDraft.subCuts[deckDraft.subCuts.length - 1];
    const nextCut: DeckSubCut = {
      id: `cut_${Date.now().toString(36)}_${deckDraft.subCuts.length + 1}`,
      durationSec: 3.5,
      framing: last?.framing === '全景' ? '中近景' : '特写',
      cameraMove: '缓推',
      action: '',
      hasDialogue: false,
      speaker: deckDraft.ingredients.find((i) => i.speaking)?.name || '',
      emotion: '',
      dialogue: '',
    };
    persistDeck({ ...deckDraft, subCuts: [...deckDraft.subCuts, nextCut] }, { immediate: true });
  };

  const handleUpdateSubCut = (
    cutId: string,
    patch: Partial<DeckSubCut>,
    immediate = false
  ) => {
    if (!deckDraft) return;
    const nextCuts = deckDraft.subCuts.map((c) => (c.id === cutId ? { ...c, ...patch } : c));
    persistDeck({ ...deckDraft, subCuts: nextCuts }, { immediate });
  };

  const handleDeleteSubCut = (cutId: string) => {
    if (!deckDraft || deckDraft.subCuts.length <= 1) return;
    persistDeck(
      { ...deckDraft, subCuts: deckDraft.subCuts.filter((c) => c.id !== cutId) },
      { immediate: true }
    );
  };

  const handleMoveSubCut = (cutId: string, dir: -1 | 1) => {
    if (!deckDraft) return;
    const idx = deckDraft.subCuts.findIndex((c) => c.id === cutId);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= deckDraft.subCuts.length) return;
    const nextCuts = [...deckDraft.subCuts];
    [nextCuts[idx], nextCuts[target]] = [nextCuts[target], nextCuts[idx]];
    persistDeck({ ...deckDraft, subCuts: nextCuts }, { immediate: true });
  };

  const handleInsertAtAssetToCut = (cutId: string, assetName: string) => {
    if (!deckDraft) return;
    const cut = deckDraft.subCuts.find((c) => c.id === cutId);
    if (!cut) return;
    const prefix = cut.action.trim();
    const nextAction = prefix ? `${prefix} @${assetName} ` : `@${assetName} `;
    handleUpdateSubCut(cutId, { action: nextAction }, true);
    setAtPickerCutId(null);
  };

  /* ── Handlers: Generation, Takes, Import, Reorder, Export ───────────── */

  const handleRunCurrentShot = async () => {
    if (!selectedShot || !deckDraft || runningJobKind) return;
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    pendingSaveRef.current = null;
    const kind: 'image' | 'video' =
      deckDraft.genWorkflow === 'keyframe_first' ? 'image' : 'video';
    setRunningJobKind(kind);
    try {
      const compiledPatch = compileDeckToShotPatch(deckDraft, {
        title: titleDraft,
        scene: sceneDraft,
      });
      await onUpdateShot(selectedShot.id, compiledPatch);
      const compiledShot: Shot = {
        ...selectedShot,
        ...compiledPatch,
      };
      await onRunShotJob(compiledShot, kind);
      flashNotice(
        `已派发 ${selectedShot.code} 的${kind === 'image' ? '关键静帧锁定' : '镜头视频生成'}任务`
      );
    } finally {
      setRunningJobKind(null);
    }
  };

  const handleBatchGenerate = async (explicitKind?: 'image' | 'video') => {
    if (batchRunning) return;
    const targets = visibleShots.filter((s) => s.ownership !== 'locked');
    if (targets.length === 0) {
      flashNotice('当前筛选范围内没有可生成的未锁定镜头（已保护所有定稿锁定镜头）');
      return;
    }
    setBatchRunning(true);
    try {
      const kind: 'image' | 'video' =
        explicitKind || (deckDraft?.genWorkflow === 'keyframe_first' ? 'image' : 'video');
      if (onBatchRunPipeline) {
        await onBatchRunPipeline(
          kind,
          targets.map((s) => s.id)
        );
      } else {
        for (const shot of targets) {
          await onRunShotJob(shot, kind);
        }
        flashNotice(
          `已批量派发 ${targets.length} 个镜头组的${kind === 'image' ? '关键静帧' : '视频'}生成任务（已自动跳过定稿锁定镜头）`
        );
      }
    } finally {
      setBatchRunning(false);
    }
  };

  const handleSelectTake = (take: DeckTake) => {
    if (!deckDraft || !selectedShot) return;
    const nextTakes = deckDraft.takes.map((t) => ({
      ...t,
      selected: t.id === take.id,
    }));
    const nextDeck: DirectorDeckData = {
      ...deckDraft,
      takes: nextTakes,
      activeTakeId: take.id,
    };
    persistDeck(nextDeck, {
      immediate: true,
      extraPatch: {
        previewUrl: take.previewUrl,
        mediaType: take.mediaType,
      },
    });
    flashNotice(`已切换并选用 ${selectedShot.code} · ${take.label}`);
  };

  const handleDropMedia = async (e: React.DragEvent, shot: Shot) => {
    e.preventDefault();
    setDragTargetId(null);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      await onImportMedia(shot.id, file);
      flashNotice(`已导入本地素材至 ${shot.code}`);
    }
  };

  const handleToggleLock = async (shot: Shot) => {
    const next: Ownership = shot.ownership === 'locked' ? 'user_edited' : 'locked';
    await onUpdateShot(shot.id, { ownership: next });
    flashNotice(next === 'locked' ? `${shot.code} 已锁定定稿` : `${shot.code} 已解锁编辑`);
  };

  const handleMoveShot = async (shot: Shot, dir: -1 | 1) => {
    const idx = episode.shots.findIndex((s) => s.id === shot.id);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= episode.shots.length) return;
    const ids = episode.shots.map((s) => s.id);
    [ids[idx], ids[target]] = [ids[target], ids[idx]];
    await onReorderShots(ids);
  };

  const handleCreateShotClick = async () => {
    if (creatingShot) return;
    setCreatingShot(true);
    try {
      await onCreateShot();
      setActiveSceneFilter('ALL');
    } finally {
      setCreatingShot(false);
    }
  };

  const handleImportFromCanvas = async () => {
    if (importingFromCanvas || importableCanvasNodes.length === 0) return;
    setImportingFromCanvas(true);
    try {
      let firstCreatedId: string | null = null;
      let lastCreated: { id: string; patch: Partial<Shot> } | null = null;
      for (let i = 0; i < importableCanvasNodes.length; i++) {
        const node = importableCanvasNodes[i];
        const previewUrl = resolveCanvasNodePreview(node);
        const isVid = node.type === 'video' && isVideoUrl(previewUrl);
        const prompt = node.data?.prompt || '';
        const model = node.data?.model || DEFAULT_FALLBACK_VIDEO_MODELS[0];
        const durationSec = Math.max(1, Number(node.data?.durationSec || (isVid ? 5 : 3.5)));
        const created = await api.createShot({
          title: node.title || `画布镜头 ${i + 1}`,
          durationSec,
          visualPrompt: prompt || '继承自无限画布节点的参考画面。',
          videoPrompt: prompt || 'Controlled cinematic camera move matching canvas keyframe.',
          model,
          notes: `从画布节点 ${node.title || node.id} 导入`,
        });
        if (!firstCreatedId) firstCreatedId = created.shot.id;
        const patch: Partial<Shot> = {
          previewUrl: previewUrl || '',
          mediaType: isVid ? 'video' : 'image',
          ownership: node.ownership || 'user_edited',
        };
        if (i < importableCanvasNodes.length - 1) {
          await api.updateShot(created.shot.id, patch);
        } else {
          lastCreated = { id: created.shot.id, patch };
        }
      }
      if (lastCreated) await onUpdateShot(lastCreated.id, lastCreated.patch);
      if (firstCreatedId) onSelectShot(firstCreatedId);
      flashNotice(`已从画布导入 ${importableCanvasNodes.length} 个媒体节点为导演分镜`);
    } catch (err) {
      flashNotice(`从画布导入失败：${(err as Error).message}`);
    } finally {
      setImportingFromCanvas(false);
    }
  };

  const handleSubmitDailies = async () => {
    if (!selectedShot || !dailiesInput.trim()) return;
    await onAddDailiesNote(selectedShot.id, dailiesInput.trim());
    setDailiesInput('');
  };

  const handleExportClick = async (fmt: 'jianying' | 'fcpxml') => {
    if (exportingFmt) return;
    setExportingFmt(fmt);
    try {
      await onQuickExport(fmt);
    } finally {
      setExportingFmt(null);
    }
  };

  const hasShots = episode.shots.length > 0;
  const totalShotDur = deckDraft
    ? deckDraft.subCuts.reduce((acc, c) => acc + Math.max(1, Number(c.durationSec || 0)), 0)
    : Number(selectedShot?.durationSec || 0);

  const blockingMentions = useMemo(
    () =>
      deckDraft
        ? parseAtMentions(deckDraft.blocking.description, deckDraft.ingredients, assets)
        : [],
    [deckDraft?.blocking.description, deckDraft?.ingredients, assets]
  );

  // Merge available assets + tray ingredients for quick `@` insertion
  const mentionableCatalog = useMemo(() => {
    const map = new Map<string, { name: string; previewUrl?: string; kind: string }>();
    for (const ing of deckDraft?.ingredients || []) {
      if (ing.kind === 'last_frame' || ing.kind === 'blocking_frame') continue;
      map.set(ing.name, { name: ing.name, previewUrl: ing.previewUrl, kind: ing.kind });
    }
    for (const a of assets) {
      if (!map.has(a.name)) {
        map.set(a.name, { name: a.name, previewUrl: a.previewUrl, kind: a.kind });
      }
    }
    return Array.from(map.values());
  }, [deckDraft?.ingredients, assets]);

  return (
    <div className="dd-root">
      {/* ── 1. Top Minimalist Workflow Bar ────────────────────────────────── */}
      <header className="dd-topbar">
        <div className="dd-topbar-left">
          <div className="dd-scene-strip" role="tablist" aria-label="场次与段落筛选">
            <button
              type="button"
              className={`dd-scene-pill ${activeSceneFilter === 'ALL' ? 'active' : ''}`}
              onClick={() => setActiveSceneFilter('ALL')}
            >
              <span>全部</span>
              <span className="dd-scene-pill-count mono">{episode.shots.length}</span>
            </button>
            {sceneGroups.map((group) => (
              <button
                key={group.scene}
                type="button"
                className={`dd-scene-pill ${activeSceneFilter === group.scene ? 'active' : ''}`}
                title={`${group.scene} (${group.shots.length})`}
                onClick={() => {
                  setActiveSceneFilter(group.scene);
                  if (group.shots[0] && selectedShot?.scene !== group.scene) {
                    onSelectShot(group.shots[0].id);
                  }
                }}
              >
                <span className="dd-scene-pill-label">{group.scene}</span>
                <span className="dd-scene-pill-count mono">{group.shots.length}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="dd-topbar-center">
          {viewSwitcher ? (
            viewSwitcher
          ) : (
            <div className="segmented" role="tablist" aria-label="工作台视图切换">
              <button
                type="button"
                className={`seg-btn ${viewMode === 'deck' ? 'active' : ''}`}
                onClick={() => setViewMode('deck')}
              >
                <Clapperboard size={12} style={{ marginRight: 4, verticalAlign: -2 }} />
                导演台
              </button>
              <button
                type="button"
                className={`seg-btn ${viewMode === 'list' ? 'active' : ''}`}
                onClick={() => setViewMode('list')}
              >
                <List size={12} style={{ marginRight: 4, verticalAlign: -2 }} />
                列表大纲
              </button>
            </div>
          )}
        </div>

        <div className="dd-topbar-right">
          {viewSwitcher && (
            <button
              type="button"
              className={`btn btn-sm ${viewMode === 'list' ? 'btn-primary' : ''}`}
              onClick={() => setViewMode((m) => (m === 'list' ? 'deck' : 'list'))}
              title={viewMode === 'list' ? '返回分镜导演台' : '切换为列表大纲视图'}
            >
              {viewMode === 'list' ? <Clapperboard size={12} /> : <List size={12} />}
              {viewMode === 'list' ? '分镜台' : '列表'}
            </button>
          )}
          <button
            type="button"
            className={`btn btn-sm ${scriptDrawerOpen ? 'btn-primary' : ''}`}
            onClick={() => setScriptDrawerOpen((v) => !v)}
            title="展开或收起当前集剧本对照抽屉"
          >
            <BookOpen size={12} />
            对照剧本
          </button>

          {onGenerateFromScript && (
            <button
              type="button"
              className="btn btn-sm"
              disabled={generatingFromScript}
              onClick={async () => {
                if (generatingFromScript) return;
                setGeneratingFromScript(true);
                try {
                  await onGenerateFromScript();
                } finally {
                  setGeneratingFromScript(false);
                }
              }}
              title="从当前剧本生成分镜"
            >
              <Wand2 size={12} />
              {generatingFromScript ? '拆镜中…' : '剧本拆镜'}
            </button>
          )}

          <input
            ref={nleFileInputRef}
            type="file"
            accept=".otio,.fcpxml,.xml,.json"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleImportNleFile(f);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            className="btn btn-sm"
            disabled={importingNle}
            onClick={() => nleFileInputRef.current?.click()}
            title="导入 .otio / .fcpxml 粗剪时间线"
          >
            <Upload size={12} />
            {importingNle ? '导入中…' : '导入粗剪'}
          </button>

          <button
            type="button"
            className="btn btn-sm"
            disabled={!selectedShot || !deckDraft}
            onClick={handleSmartBindAssets}
            title="自动匹配并绑定本镜资产"
          >
            <Wand2 size={12} />
            绑定资产
          </button>

          <button
            type="button"
            className="btn btn-sm"
            disabled={creatingShot}
            onClick={() => void handleCreateShotClick()}
          >
            <Plus size={12} />
            {creatingShot ? '创建中…' : '新建镜头'}
          </button>

          <button
            type="button"
            className="btn btn-sm"
            disabled={!hasShots || batchRunning}
            onClick={() => void handleBatchGenerate('image')}
            title="批量生成关键静帧（跳过已锁定镜头）"
          >
            <ImagePlus size={12} />
            {batchRunning ? '执行中…' : '出关键帧'}
          </button>

          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={!hasShots || batchRunning}
            onClick={() => void handleBatchGenerate('video')}
            title="将关键帧批量转为视频（跳过已锁定镜头）"
          >
            <Sparkles size={12} />
            {batchRunning ? '执行中…' : '批量视频'}
          </button>
        </div>
      </header>

      {/* Compact Storyboard Audit & Coverage Bar (Dialogue Grounding + Hard/Soft Gates + Skills) */}
      {(episode.storyboardAudit || (episode.scenes && episode.scenes.length > 0)) && hasShots && (() => {
        const shotAuditRows = episode.shots.flatMap((s) =>
          (s.auditIssues || []).map((iss, idx) => ({
            key: `${s.id}-${iss.code}-${idx}`,
            shotId: s.id,
            shotCode: s.code,
            shotTitle: s.title,
            sceneId: s.sceneId,
            scene: s.scene,
            severity: iss.severity,
            code: iss.code,
            message: iss.message,
          }))
        );
        const totalAuditItems =
          (episode.storyboardAudit?.missingDialogues?.length || 0) +
          (episode.storyboardAudit?.failedScenes?.length || 0) +
          shotAuditRows.length;
        return (
          <div
            style={{
              borderBottom: '1px solid var(--border-hairline)',
              background: 'var(--bg-surface-2)',
              flexShrink: 0,
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                padding: '5px 14px',
                fontSize: 11.5,
                flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                {episode.storyboardAudit ? (
                  <>
                    <span
                      className="mono"
                      style={{
                        fontWeight: 700,
                        color:
                          episode.storyboardAudit.missingDialogues.length === 0
                            ? '#34d399'
                            : '#ff6961',
                      }}
                    >
                      台词覆盖 {episode.storyboardAudit.coveredDialogues}/{episode.storyboardAudit.totalDialogues} (
                      {Math.round(episode.storyboardAudit.dialogueCoverageRate * 100)}%)
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost mono"
                      style={{
                        height: 22,
                        fontSize: 11,
                        padding: '0 7px',
                        color:
                          episode.storyboardAudit.hardIssueCount > 0 ? '#ff6961' : 'var(--ink-secondary)',
                      }}
                      onClick={() => setAuditDrawerOpen((v) => !v)}
                      title="展开查看全部硬伤、软建议与漏词定位"
                    >
                      硬伤 {episode.storyboardAudit.hardIssueCount} · 软建议 {episode.storyboardAudit.softIssueCount}
                      {auditDrawerOpen ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
                    </button>
                    {episode.storyboardAudit.missingDialogues.length > 0 && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        style={{
                          height: 22,
                          fontSize: 11,
                          padding: '0 8px',
                          borderColor: 'rgba(255, 69, 58, 0.4)',
                          color: '#ff6961',
                        }}
                        disabled={Boolean(rebuildingSceneId)}
                        onClick={() => {
                          const firstMiss = episode.storyboardAudit?.missingDialogues?.[0];
                          if (firstMiss?.sceneId) {
                            void handleCompileSingleScene(firstMiss.sceneId, firstMiss.sceneCode);
                          }
                        }}
                        title={`漏拍 ${episode.storyboardAudit.missingDialogues[0]?.dialogueId}：${episode.storyboardAudit.missingDialogues[0]?.text}`}
                      >
                        漏词 {episode.storyboardAudit.missingDialogues.length} 句 · 重拆该场
                      </button>
                    )}
                    {episode.storyboardAudit.appliedSkills && episode.storyboardAudit.appliedSkills.length > 0 && (
                      <span style={{ color: 'var(--ink-tertiary)' }}>
                        Skill: {episode.storyboardAudit.appliedSkills.map((s) => s.title).slice(0, 3).join(' + ')}
                      </span>
                    )}
                  </>
                ) : (
                  <span style={{ color: 'var(--ink-tertiary)' }}>
                    已切分 {episode.scenes?.length || 0} 个场次 · 点击右侧「确定性体检」核对对白覆盖与节奏门禁
                  </span>
                )}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                {episode.storyboardAudit && totalAuditItems > 0 && (
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    style={{ height: 22, fontSize: 11, padding: '0 8px' }}
                    onClick={() => setAuditDrawerOpen((v) => !v)}
                  >
                    {auditDrawerOpen ? '收起问题清单' : `查看 ${totalAuditItems} 项问题`}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  style={{ height: 22, fontSize: 11, padding: '0 8px' }}
                  disabled={auditingEpisode}
                  onClick={() => void handleAuditStoryboard()}
                >
                  {auditingEpisode ? '体检中…' : '确定性体检'}
                </button>
              </div>
            </div>

            {auditDrawerOpen && episode.storyboardAudit && (
              <div
                style={{
                  borderTop: '1px solid var(--border-hairline)',
                  padding: '8px 14px 10px',
                  maxHeight: 210,
                  overflowY: 'auto',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                  fontSize: 11.5,
                  background: 'var(--bg-surface)',
                }}
              >
                {totalAuditItems === 0 ? (
                  <div style={{ color: '#34d399', fontWeight: 600 }}>
                    全部对白已覆盖，未检出硬伤或软建议。
                  </div>
                ) : (
                  <>
                    {episode.storyboardAudit.missingDialogues.map((miss) => (
                      <div
                        key={`miss-${miss.dialogueId}`}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          padding: '5px 8px',
                          borderRadius: 6,
                          background: 'rgba(255, 69, 58, 0.08)',
                          border: '1px solid rgba(255, 69, 58, 0.25)',
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <span
                            className="mono"
                            style={{ color: '#ff6961', fontWeight: 700, marginRight: 6 }}
                          >
                            [漏词 · {miss.sceneCode}]
                          </span>
                          <span>
                            {miss.speaker ? `${miss.speaker}：` : ''}
                            {miss.text}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="btn btn-sm"
                          style={{ height: 22, fontSize: 11, flexShrink: 0 }}
                          disabled={Boolean(rebuildingSceneId)}
                          onClick={() => void handleCompileSingleScene(miss.sceneId, miss.sceneCode)}
                        >
                          重拆本场
                        </button>
                      </div>
                    ))}
                    {episode.storyboardAudit.failedScenes.map((fs) => (
                      <div
                        key={`fail-${fs.sceneId}`}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          padding: '5px 8px',
                          borderRadius: 6,
                          background: 'rgba(255, 69, 58, 0.08)',
                          border: '1px solid rgba(255, 69, 58, 0.25)',
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <span
                            className="mono"
                            style={{ color: '#ff6961', fontWeight: 700, marginRight: 6 }}
                          >
                            [拆场失败 · {fs.sceneCode}]
                          </span>
                          <span>{fs.error}</span>
                        </div>
                        <button
                          type="button"
                          className="btn btn-sm"
                          style={{ height: 22, fontSize: 11, flexShrink: 0 }}
                          disabled={Boolean(rebuildingSceneId)}
                          onClick={() => void handleCompileSingleScene(fs.sceneId, fs.sceneCode)}
                        >
                          重试拆场
                        </button>
                      </div>
                    ))}
                    {shotAuditRows.map((row) => (
                      <div
                        key={row.key}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          padding: '5px 8px',
                          borderRadius: 6,
                          background:
                            row.severity === 'hard'
                              ? 'rgba(255, 69, 58, 0.07)'
                              : 'rgba(255, 159, 10, 0.08)',
                          border:
                            row.severity === 'hard'
                              ? '1px solid rgba(255, 69, 58, 0.24)'
                              : '1px solid rgba(255, 159, 10, 0.24)',
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <span
                            className="mono"
                            style={{
                              fontWeight: 700,
                              marginRight: 6,
                              color: row.severity === 'hard' ? '#ff6961' : '#f59e0b',
                            }}
                          >
                            [{row.severity === 'hard' ? '硬伤' : '软建议'} · {row.shotCode}]
                          </span>
                          <span>{row.message}</span>
                        </div>
                        <button
                          type="button"
                          className="btn btn-sm"
                          style={{ height: 22, fontSize: 11, flexShrink: 0 }}
                          onClick={() => {
                            setActiveSceneFilter('ALL');
                            onSelectShot(row.shotId);
                            setViewMode('deck');
                          }}
                        >
                          定位该镜
                        </button>
                      </div>
                    ))}
                  </>
                )}
              </div>
            )}
          </div>
        );
      })()}

      {/* Floating Status Toast */}
      {statusNotice && (
        <div className="dd-notice-bar" role="status">
          <Sparkles size={13} color="var(--accent)" />
          <span>{statusNotice}</span>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            style={{ width: 20, height: 20 }}
            onClick={() => setStatusNotice(null)}
            aria-label="关闭提示"
          >
            <X size={12} />
          </button>
        </div>
      )}

      {/* ── Main Content Body ─────────────────────────────────────────────── */}
      {!hasShots ? (
        <div className="dd-empty-stage">
          <div className="dd-empty-card">
            <div className="dd-empty-icon">
              <Clapperboard size={24} />
            </div>
            <div>
              <div style={{ fontWeight: 650, fontSize: 15.5 }}>
                {episode.title || `${episode.code} 分镜台`}
              </div>
              <p
                style={{
                  margin: '5px 0 0',
                  fontSize: 12.5,
                  color: 'var(--ink-secondary)',
                }}
              >
                从剧本生成分镜、新建镜头，或导入粗剪时间线开始编排。
              </p>
            </div>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
              {onGenerateFromScript && (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={generatingFromScript}
                  onClick={async () => {
                    if (generatingFromScript) return;
                    setGeneratingFromScript(true);
                    try {
                      await onGenerateFromScript();
                    } finally {
                      setGeneratingFromScript(false);
                    }
                  }}
                >
                  <Sparkles size={14} />
                  {generatingFromScript ? '拆镜生成中…' : '从剧本生成分镜'}
                </button>
              )}
              <button
                type="button"
                className={onGenerateFromScript ? 'btn' : 'btn btn-primary'}
                disabled={creatingShot}
                onClick={() => void handleCreateShotClick()}
              >
                <Plus size={14} />
                {creatingShot ? '创建中…' : '新建首个镜头组'}
              </button>
              <button
                type="button"
                className="btn"
                disabled={importingNle}
                onClick={() => nleFileInputRef.current?.click()}
              >
                <Upload size={13} />
                {importingNle ? '导入中…' : '导入粗剪时间线 (.otio/.fcpxml)'}
              </button>
              {importableCanvasNodes.length > 0 && (
                <button
                  type="button"
                  className="btn"
                  disabled={importingFromCanvas}
                  onClick={() => void handleImportFromCanvas()}
                >
                  <Sparkles size={13} />
                  {importingFromCanvas
                    ? '正在从画布导入…'
                    : `从画布导入 ${importableCanvasNodes.length} 个媒体节点`}
                </button>
              )}
              {importableCanvasNodes.length > 0 && (
                <button type="button" className="btn" onClick={onOpenTheatre}>
                  <Play size={13} />
                  直接试映画布素材
                </button>
              )}
            </div>
          </div>
        </div>
      ) : viewMode === 'list' ? (
        /* ── List Outline View ──────────────────────────────────────────── */
        <div className="dd-list-wrap">
          <div className="surface-card" style={{ flexShrink: 0 }}>
            <div style={{ overflowX: 'auto' }}>
            <table className="apple-table">
              <thead>
                <tr>
                  <th>预览</th>
                  <th>镜号 / 场次</th>
                  <th>镜头组与切镜大纲</th>
                  <th>景别 / 运镜</th>
                  <th>模型</th>
                  <th>质检</th>
                  <th>归属</th>
                </tr>
              </thead>
              <tbody>
                {visibleShots.map((shot) => {
                  const deck = (shot as ShotWithDeck).directorDeck;
                  const cutCount = deck?.subCuts?.length || 1;
                  const isSel = selectedShot?.id === shot.id;
                  return (
                    <tr
                      key={shot.id}
                      style={{
                        cursor: 'pointer',
                        background: isSel ? 'var(--accent-soft)' : undefined,
                      }}
                      onClick={() => {
                        onSelectShot(shot.id);
                        setViewMode('deck');
                      }}
                    >
                      <td>
                        <div className="dd-list-thumb">
                          {shot.previewUrl ? (
                            shot.mediaType === 'video' ? (
                              <video src={shot.previewUrl} muted playsInline />
                            ) : (
                              <img src={shot.previewUrl} alt={shot.title} loading="lazy" />
                            )
                          ) : (
                            <Film size={14} />
                          )}
                        </div>
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <div className="mono" style={{ fontWeight: 700 }}>
                          {shot.code}
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--ink-tertiary)' }}>
                          {shot.scene || '未分组'} · {Number(shot.durationSec || 0).toFixed(1)}s · {cutCount}切
                        </div>
                      </td>
                      <td>
                        <div style={{ fontWeight: 600 }}>{shot.title}</div>
                        <div
                          style={{
                            fontSize: 12,
                            color: 'var(--ink-secondary)',
                            maxWidth: 420,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {shot.dialogue
                            ? `${shot.speaker ? `${shot.speaker}：` : ''}${shot.dialogue}`
                            : shot.videoPrompt || shot.visualPrompt || '点击进入导演台编排'}
                        </div>
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <div>{shot.framing || '中景'}</div>
                        <div style={{ fontSize: 11, color: 'var(--ink-secondary)' }}>
                          {shot.cameraMove || '固定'}
                        </div>
                      </td>
                      <td className="mono" style={{ fontSize: 11.5, whiteSpace: 'nowrap' }}>
                        {shot.model}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={(e) => {
                            e.stopPropagation();
                            void onUpdateShot(shot.id, {
                              qcStatus: shot.qcStatus === 'pass' ? 'needs_fix' : 'pass',
                            });
                          }}
                        >
                          <CheckCircle2
                            size={11}
                            color={
                              shot.qcStatus === 'pass'
                                ? 'var(--status-edited)'
                                : 'var(--status-locked)'
                            }
                          />
                          {shot.qcStatus === 'pass'
                            ? '质检通过'
                            : shot.qcStatus === 'needs_fix'
                              ? '需返修'
                              : '待质检'}
                        </button>
                      </td>
                      <td>
                        <span className={`own-pill own-${shot.ownership}`}>
                          {OWNERSHIP_LABELS[shot.ownership]}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
          </div>
        </div>
      ) : selectedShot && deckDraft ? (
        /* ── Main Director Deck Split Stage (54% Compiler / 46% Monitor) ── */
        <div className="dd-main">
          {/* LEFT 54%: Director Shot Compiler */}
          <section className="dd-compiler-col" aria-label="Director Shot Compiler">
            <div className="dd-compiler-scroll">
              {/* Shot Identity Strip */}
              <div className="dd-shot-header">
                <div className="dd-shot-header-main">
                  <span className="dd-code-badge mono">{selectedShot.code}</span>
                  <input
                    className="dd-title-input"
                    value={titleDraft}
                    title={titleDraft || '镜头组标题'}
                    placeholder="镜头组标题…"
                    onChange={(e) => {
                      const val = e.target.value;
                      setTitleDraft(val);
                      persistDeck(deckDraft, { extraPatch: { title: val } });
                    }}
                  />
                  <input
                    className="dd-scene-input"
                    value={sceneDraft}
                    placeholder="场次/段落"
                    title={sceneDraft || '场次或段落分组名（如 S01 / P01 / 副歌A）'}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSceneDraft(val);
                      persistDeck(deckDraft, { extraPatch: { scene: val } });
                    }}
                  />
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                  <span className={`own-pill own-${selectedShot.ownership}`}>
                    {OWNERSHIP_LABELS[selectedShot.ownership]}
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => onAskAgentAboutShot(selectedShot)}
                    title="交给 AI 导演搭子润色当前镜头组"
                  >
                    <Sparkles size={11} />
                    Agent 润色
                  </button>
                </div>
              </div>

              {/* ── MODULE A: Ingredients Tray ──────────────────────────── */}
              <div className="dd-section">
                <div className="dd-section-head">
                  <div className="dd-section-title">
                    <Layers size={13} color="var(--accent)" />
                    <span>本镜关联素材</span>
                  </div>

                  <div className="dd-section-actions">
                    <div className="dd-quota-pill mono" title="多模态参考配额实时统计">
                      <span
                        className={`dd-quota-item ${
                          quotas.image > QUOTA_LIMITS.image
                            ? 'is-over'
                            : quotas.image >= 13
                              ? 'is-warn'
                              : ''
                        }`}
                      >
                        参考图 {quotas.image}/{QUOTA_LIMITS.image}
                      </span>
                      <span className="dd-quota-dot">·</span>
                      <span
                        className={`dd-quota-item ${
                          quotas.video > QUOTA_LIMITS.video
                            ? 'is-over'
                            : quotas.video >= 5
                              ? 'is-warn'
                              : ''
                        }`}
                      >
                        参考视频 {quotas.video}/{QUOTA_LIMITS.video}
                      </span>
                      <span className="dd-quota-dot">·</span>
                      <span
                        className={`dd-quota-item ${
                          quotas.audio > QUOTA_LIMITS.audio
                            ? 'is-over'
                            : quotas.audio >= 5
                              ? 'is-warn'
                              : ''
                        }`}
                      >
                        参考音频 {quotas.audio}/{QUOTA_LIMITS.audio}
                      </span>
                    </div>

                    <div className="dd-popover-anchor" ref={addIngAnchorRef}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => setAddIngOpen((v) => !v)}
                      >
                        <Plus size={12} />
                        添加素材
                      </button>

                      {addIngOpen && (
                        <div className="dd-popover" role="menu">
                          <div className="dd-popover-group-label">连续锚点与画外音</div>
                          <button
                            type="button"
                            className="dd-popover-item"
                            onClick={handleAddVoiceoverIngredient}
                          >
                            <span style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                              <Mic size={13} color="var(--status-locked)" />
                              <span>+ 画外配音 / 旁白音色</span>
                            </span>
                            <span style={{ fontSize: 10, color: 'var(--ink-tertiary)' }}>音频</span>
                          </button>

                          <button
                            type="button"
                            className={`dd-popover-item ${
                              deckDraft.ingredients.some((i) => i.kind === 'last_frame')
                                ? 'is-active'
                                : ''
                            }`}
                            onClick={handleToggleLastFrameContinuity}
                          >
                            <span style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                              <Link2 size={13} color="var(--accent)" />
                              <span>
                                {deckDraft.ingredients.some((i) => i.kind === 'last_frame')
                                  ? '取消尾帧续画锚点'
                                  : `尾帧续画${prevShot ? ` (${prevShot.code})` : ''}`}
                              </span>
                            </span>
                            {deckDraft.ingredients.some((i) => i.kind === 'last_frame') && (
                              <Check size={12} />
                            )}
                          </button>

                          <button
                            type="button"
                            className={`dd-popover-item ${
                              deckDraft.ingredients.some((i) => i.kind === 'blocking_frame')
                                ? 'is-active'
                                : ''
                            }`}
                            onClick={handleToggleBlockingFrameAnchor}
                          >
                            <span style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                              <Compass size={13} color="var(--accent)" />
                              <span>
                                {deckDraft.ingredients.some((i) => i.kind === 'blocking_frame')
                                  ? '移除站位参考帧'
                                  : '站位参考帧 (2D 俯视图)'}
                              </span>
                            </span>
                            {deckDraft.ingredients.some((i) => i.kind === 'blocking_frame') && (
                              <Check size={12} />
                            )}
                          </button>

                          <div
                            className="dd-popover-group-label"
                            style={{
                              marginTop: 4,
                              paddingTop: 6,
                              borderTop: '1px solid var(--border-hairline)',
                            }}
                          >
                            项目资产库 ({assets.length})
                          </div>

                          {assets.length > 0 ? (
                            assets.map((asset) => {
                              const already = deckDraft.ingredients.some(
                                (i) => i.assetId === asset.id || i.name === asset.name
                              );
                              return (
                                <button
                                  key={asset.id}
                                  type="button"
                                  className={`dd-popover-item ${already ? 'is-active' : ''}`}
                                  onClick={() => handleAddAssetIngredient(asset)}
                                >
                                  <span
                                    style={{
                                      display: 'flex',
                                      alignItems: 'center',
                                      gap: 7,
                                      minWidth: 0,
                                    }}
                                  >
                                    <span className="dd-popover-thumb">
                                      {asset.previewUrl ? (
                                        <img src={asset.previewUrl} alt={asset.name} />
                                      ) : asset.kind === 'voice' ? (
                                        <Volume2 size={12} />
                                      ) : (
                                        asset.name.slice(0, 1)
                                      )}
                                    </span>
                                    <span
                                      style={{
                                        overflow: 'hidden',
                                        textOverflow: 'ellipsis',
                                        whiteSpace: 'nowrap',
                                      }}
                                    >
                                      {asset.name}
                                    </span>
                                  </span>
                                  <span
                                    style={{
                                      fontSize: 10,
                                      color: already ? 'var(--accent)' : 'var(--ink-tertiary)',
                                      flexShrink: 0,
                                    }}
                                  >
                                    {already
                                      ? '已绑定'
                                      : asset.kind === 'character'
                                        ? '角色'
                                        : asset.kind === 'scene'
                                          ? '场景'
                                          : asset.kind === 'prop'
                                            ? '道具'
                                            : '音色'}
                                  </span>
                                </button>
                              );
                            })
                          ) : (
                            <div
                              style={{
                                fontSize: 11.5,
                                color: 'var(--ink-tertiary)',
                                padding: '6px 8px',
                                lineHeight: 1.5,
                              }}
                            >
                              项目资产库暂无卡片，可前往「资产库」添加角色、商品或场景，或点击上方「+ 画外配音」直接绑定。
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                <div className="dd-ingredients-strip">
                  {deckDraft.ingredients.length === 0 ? (
                    <div className="dd-ing-empty">
                      <span>尚未绑定角色 / 商品 / 场景或画外音</span>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => setAddIngOpen(true)}
                      >
                        <Plus size={11} />
                        从资产库添加
                      </button>
                    </div>
                  ) : (
                    deckDraft.ingredients.map((ing) => {
                      const matchedAsset = assets.find((a) => a.id === ing.assetId);
                      const selectedOutfitId =
                        matchedAsset && selectedShot?.selectedOutfitByAssetId
                          ? selectedShot.selectedOutfitByAssetId[matchedAsset.id]
                          : undefined;
                      const selectedOutfit = selectedOutfitId
                        ? (matchedAsset?.outfitVariants || []).find((o) => o.id === selectedOutfitId)
                        : undefined;
                      const effectivePreviewUrl =
                        selectedOutfit?.previewUrl || ing.previewUrl || matchedAsset?.previewUrl;
                      const isAnchor =
                        ing.kind === 'last_frame' || ing.kind === 'blocking_frame';
                      const datalistId = matchedAsset?.outfits?.length
                        ? `dd-outfits-${ing.id}`
                        : undefined;
                      return (
                        <div
                          key={ing.id}
                          className={`dd-ing-card ${isAnchor ? 'kind-anchor' : ''}`}
                        >
                          <button
                            type="button"
                            className="dd-ing-remove"
                            onClick={() => handleRemoveIngredient(ing.id)}
                            title="移出关联素材"
                            aria-label={`移除 ${ing.name}`}
                          >
                            <X size={11} />
                          </button>

                          <div className="dd-ing-thumb">
                            {effectivePreviewUrl ? (
                              isVideoUrl(effectivePreviewUrl) ? (
                                <video src={effectivePreviewUrl} muted playsInline />
                              ) : (
                                <img src={effectivePreviewUrl} alt={ing.name} />
                              )
                            ) : ing.kind === 'voice' ? (
                              <Volume2 size={20} color="var(--status-locked)" />
                            ) : ing.kind === 'last_frame' ? (
                              <Link2 size={18} color="var(--accent)" />
                            ) : (
                              <ImageIcon size={18} />
                            )}
                            <span className="dd-ing-kind-tag">{KIND_LABELS[ing.kind]}</span>
                            {!effectivePreviewUrl && ing.kind !== 'voice' && !isAnchor && (
                              matchedAsset ? (
                                <button
                                  type="button"
                                  disabled={patchingAssetId === matchedAsset.id}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleQuickPatchAssetPortrait(
                                      ing.id,
                                      matchedAsset,
                                      selectedShot?.selectedOutfitByAssetId?.[matchedAsset.id]
                                    );
                                  }}
                                  style={{
                                    position: 'absolute',
                                    top: 4,
                                    left: 4,
                                    fontSize: 9.5,
                                    fontWeight: 700,
                                    padding: '2px 6px',
                                    borderRadius: 4,
                                    border: 'none',
                                    cursor: 'pointer',
                                    background: 'rgba(255, 69, 58, 0.9)',
                                    color: '#fff',
                                  }}
                                  title="点击直接生成定妆图，立即补齐该资产送模参考图"
                                >
                                  {patchingAssetId === matchedAsset.id ? '生成中…' : '无图 · 补图'}
                                </button>
                              ) : (
                                <span
                                  style={{
                                    position: 'absolute',
                                    top: 4,
                                    left: 4,
                                    fontSize: 9.5,
                                    fontWeight: 700,
                                    padding: '1px 5px',
                                    borderRadius: 4,
                                    background: 'rgba(255, 69, 58, 0.86)',
                                    color: '#fff',
                                  }}
                                  title="该关联资产暂无参考图，请前往资产库上传或生成定妆图"
                                >
                                  无图
                                </span>
                              )
                            )}
                          </div>

                          <div className="dd-ing-name" title={ing.name}>
                            {ing.name}
                          </div>

                          {matchedAsset?.outfitVariants && matchedAsset.outfitVariants.length > 0 ? (
                            <select
                              className="dd-ing-variant"
                              aria-label={`${ing.name} 造型选择`}
                              value={
                                (selectedShot?.selectedOutfitByAssetId &&
                                  selectedShot.selectedOutfitByAssetId[matchedAsset.id]) ||
                                ''
                              }
                              onChange={(e) =>
                                handleSelectIngredientOutfit(ing, matchedAsset, e.target.value)
                              }
                            >
                              <option value="">默认主装 ({matchedAsset.name})</option>
                              {matchedAsset.outfitVariants.map((ov) => (
                                <option key={ov.id} value={ov.id}>
                                  {ov.name}
                                  {ov.sceneCodes && ov.sceneCodes.length > 0
                                    ? ` · ${ov.sceneCodes.slice(0, 2).join('/')}`
                                    : ''}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <input
                              className="dd-ing-variant"
                              list={datalistId}
                              value={ing.variant || ''}
                              placeholder={
                                ing.kind === 'voice'
                                  ? '音色/情绪备注…'
                                  : isAnchor
                                    ? '连续性备注…'
                                    : '造型/服饰变体…'
                              }
                              onChange={(e) =>
                                handleUpdateIngredient(ing.id, { variant: e.target.value }, false)
                              }
                            />
                          )}
                          {datalistId && matchedAsset?.outfits && (
                            <datalist id={datalistId}>
                              {matchedAsset.outfits.map((outfit) => (
                                <option key={outfit} value={outfit} />
                              ))}
                            </datalist>
                          )}

                          <div className="dd-ing-switches">
                            <button
                              type="button"
                              className={`dd-micro-toggle ${ing.onScreen ? 'active-screen' : ''}`}
                              disabled={ing.kind === 'voice'}
                              onClick={() =>
                                handleUpdateIngredient(ing.id, { onScreen: !ing.onScreen }, true)
                              }
                              title="出镜：作为视觉参考图下发给生成模型"
                            >
                              <Eye size={10} />
                              出镜
                            </button>
                            <button
                              type="button"
                              className={`dd-micro-toggle ${ing.speaking ? 'active-speak' : ''}`}
                              disabled={isAnchor}
                              onClick={() =>
                                handleUpdateIngredient(ing.id, { speaking: !ing.speaking }, true)
                              }
                              title="说话：作为音色/口型参考音频下发"
                            >
                              <Mic size={10} />
                              说话
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Explicit opt-in $0 sandbox fallback prompt when patching missing portrait */}
                {sandboxPatchPrompt && (
                  <div
                    style={{
                      marginTop: 8,
                      padding: '7px 10px',
                      borderRadius: 8,
                      background: 'rgba(245, 158, 11, 0.1)',
                      border: '1px solid rgba(245, 158, 11, 0.35)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      fontSize: 11.5,
                      flexWrap: 'wrap',
                    }}
                  >
                    <span>
                      尚未配置生图模型 API Key，可先用 <strong>$0 沙盒模式</strong> 为「
                      {sandboxPatchPrompt.asset.name}」生成本地定妆图以验证送模队列。
                    </span>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        style={{ height: 24, fontSize: 11 }}
                        disabled={patchingAssetId === sandboxPatchPrompt.asset.id}
                        onClick={() =>
                          void handleQuickPatchAssetPortrait(
                            sandboxPatchPrompt.ingId,
                            sandboxPatchPrompt.asset,
                            sandboxPatchPrompt.outfitId,
                            true
                          )
                        }
                      >
                        $0 沙盒补图
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        style={{ height: 24, fontSize: 11 }}
                        onClick={() => setSandboxPatchPrompt(null)}
                      >
                        取消
                      </button>
                    </div>
                  </div>
                )}

                {/* WYSIWYG Actual Model Reference Queue Preview */}
                {deckDraft.ingredients.length > 0 && (() => {
                  const enriched = deckDraft.ingredients.map((ing) => {
                    const matched = assets.find((a) => a.id === ing.assetId);
                    const selOutfitId =
                      matched && selectedShot?.selectedOutfitByAssetId
                        ? selectedShot.selectedOutfitByAssetId[matched.id]
                        : undefined;
                    const selOutfit = selOutfitId
                      ? (matched?.outfitVariants || []).find((o) => o.id === selOutfitId)
                      : undefined;
                    return {
                      ...ing,
                      previewUrl: selOutfit?.previewUrl || ing.previewUrl || matched?.previewUrl,
                      variant: selOutfit?.name || ing.variant,
                    };
                  });
                  const activeVisualRefs = enriched.filter(
                    (i) => i.onScreen && i.kind !== 'voice' && Boolean(i.previewUrl)
                  );
                  const missingVisualRefs = enriched.filter(
                    (i) => i.onScreen && i.kind !== 'voice' && !i.previewUrl
                  );
                  const offScreenRefs = enriched.filter(
                    (i) => !i.onScreen && i.kind !== 'voice'
                  );
                  return (
                    <div
                      data-testid="wysiwyg-ref-queue"
                      style={{
                        marginTop: 8,
                        padding: '6px 10px',
                        borderRadius: 8,
                        background: 'var(--bg-surface-2)',
                        border: '1px solid var(--border-hairline)',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        flexWrap: 'wrap',
                        fontSize: 11,
                      }}
                    >
                      <span
                        className="mono"
                        style={{ fontWeight: 700, color: 'var(--ink-secondary)', flexShrink: 0 }}
                        title="所见即所得：点击生图/生视频时，系统按此精确顺序将参考图发送给模型"
                      >
                        送模参考图队列 ({activeVisualRefs.length})
                      </span>
                      {activeVisualRefs.length === 0 ? (
                        <span style={{ color: 'var(--ink-tertiary)' }}>
                          暂无可送模的参考图（请为出镜资产补齐定妆图）
                        </span>
                      ) : (
                        activeVisualRefs.map((refIng, idx) => (
                          <span
                            key={`q-${refIng.id}`}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 5,
                              padding: '2px 7px 2px 3px',
                              borderRadius: 999,
                              background: 'var(--bg-surface)',
                              border: '1px solid var(--border-subtle)',
                              color: 'var(--ink-primary)',
                            }}
                          >
                            <img
                              src={refIng.previewUrl}
                              alt={refIng.name}
                              style={{
                                width: 18,
                                height: 18,
                                borderRadius: '50%',
                                objectFit: 'cover',
                              }}
                            />
                            <span className="mono" style={{ fontSize: 10, color: 'var(--accent)' }}>
                              #{idx + 1}
                            </span>
                            <span>
                              {refIng.name}
                              {refIng.variant ? `·${refIng.variant}` : ''}
                            </span>
                          </span>
                        ))
                      )}
                      {missingVisualRefs.map((missIng) => (
                        <span
                          key={`q-miss-${missIng.id}`}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                            padding: '2px 7px',
                            borderRadius: 999,
                            background: 'rgba(245, 158, 11, 0.12)',
                            border: '1px solid rgba(245, 158, 11, 0.35)',
                            color: '#f59e0b',
                          }}
                        >
                          ⚠ {missIng.name} 无图跳过
                        </span>
                      ))}
                      {offScreenRefs.map((offIng) => (
                        <span
                          key={`q-off-${offIng.id}`}
                          style={{
                            padding: '2px 7px',
                            borderRadius: 999,
                            background: 'transparent',
                            border: '1px dashed var(--border-subtle)',
                            color: 'var(--ink-tertiary)',
                          }}
                        >
                          不出镜跳过: {offIng.name}
                        </span>
                      ))}
                    </div>
                  );
                })()}
              </div>

              {/* ── MODULE B: Opening Blocking + Interactive 2D Stage ──── */}
              <div className="dd-section">
                <div className="dd-section-head">
                  <div className="dd-section-title">
                    <Compass size={13} color="var(--accent)" />
                    <span>开场站位与空间调度</span>
                    <span className="dd-section-meta">
                      {deckDraft.blocking.camera.lens} · {deckDraft.blocking.camera.move}
                    </span>
                  </div>

                  <div className="dd-section-actions">
                    <button
                      type="button"
                      className={`dd-switch-pill ${deckDraft.blocking.enabled ? 'on' : ''}`}
                      onClick={() =>
                        persistDeck(
                          {
                            ...deckDraft,
                            blocking: {
                              ...deckDraft.blocking,
                              enabled: !deckDraft.blocking.enabled,
                            },
                          },
                          { immediate: true }
                        )
                      }
                      title="开启后将开场站位编译写入视频与静帧提示词"
                    >
                      <span className="dd-switch-dot" />
                      随视频下发
                    </button>

                    <button
                      type="button"
                      className={`btn btn-sm ${blockingOpen ? 'btn-primary' : ''}`}
                      onClick={() => setBlockingOpen((v) => !v)}
                    >
                      <Compass size={12} />
                      2D 站位板
                      {blockingOpen ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                    </button>
                  </div>
                </div>

                {blockingOpen && (
                  <DirectorDeckBlocking
                    key={selectedShot.id}
                    shotCode={selectedShot.code}
                    blocking={deckDraft.blocking}
                    availableAssets={assets}
                    onChange={(nextBlocking) =>
                      persistDeck({ ...deckDraft, blocking: nextBlocking }, { immediate: false })
                    }
                    onCompileDescription={(compiledText, nextBlocking) => {
                      persistDeck(
                        { ...deckDraft, blocking: nextBlocking },
                        { immediate: true }
                      );
                      flashNotice(`已根据 2D 舞台坐标编译开场站位：${compiledText.slice(0, 28)}…`);
                    }}
                    onCaptureSnapshot={(dataUrl, nextBlocking) => {
                      const snapIng: DeckIngredient = {
                        id: `ing_blocking_${selectedShot.id}`,
                        kind: 'blocking_frame',
                        name: '2D 站位参考帧',
                        variant: `${nextBlocking.camera.lens} · ${nextBlocking.camera.move}`,
                        previewUrl: dataUrl,
                        onScreen: true,
                        speaking: false,
                      };
                      const nextIngredients = [
                        snapIng,
                        ...deckDraft.ingredients.filter((i) => i.kind !== 'blocking_frame'),
                      ];
                      persistDeck(
                        {
                          ...deckDraft,
                          continuityMode: 'blocking_frame',
                          blocking: nextBlocking,
                          ingredients: nextIngredients,
                        },
                        { immediate: true }
                      );
                      flashNotice('已截取 2D 站位参考帧 PNG 并加入本镜关联素材');
                    }}
                  />
                )}

                <textarea
                  className="dd-cut-textarea"
                  style={{ minHeight: 48 }}
                  value={deckDraft.blocking.description}
                  placeholder="描述开场瞬间的人物/商品空间位置、朝向与机位关系，可使用 @资产名（如：台前居中偏右为 @主角，画左前景为 @咖啡杯，35mm 机位中轴缓推）…"
                  onChange={(e) =>
                    persistDeck(
                      {
                        ...deckDraft,
                        blocking: { ...deckDraft.blocking, description: e.target.value },
                      },
                      { immediate: false }
                    )
                  }
                />

                {blockingMentions.length > 0 && (
                  <div className="dd-at-strip">
                    {blockingMentions.map((m) => (
                      <span
                        key={m.name}
                        className={`dd-at-chip ${m.isVoice ? 'is-voice' : ''}`}
                        title={`站位已引用 @${m.name}`}
                      >
                        <span className="dd-at-chip-avatar">
                          {m.previewUrl ? (
                            <img src={m.previewUrl} alt={m.name} />
                          ) : (
                            m.name.slice(0, 1)
                          )}
                        </span>
                        @{m.name}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* ── MODULE B1.5: 2026 Production Intelligence (Budget, Smart Router, End-Frame, TTS & Lip-Sync) ── */}
              <ProductionIntelligenceBar
                episodeId={episode.id}
                shots={episode.shots}
                canvasNodes={episode.canvasNodes}
                selectedShot={selectedShot}
                onPatchShot={onUpdateShot}
                onWorkspaceUpdated={onWorkspaceUpdated}
                onToast={onToast}
              />

              {/* ── MODULE B2: Cinema Studio Optical Stack & DoP Visual Motion Cards ── */}
              <CinemaOpticalBar
                optical={deckDraft.optical}
                cameraMove={deckDraft.subCuts[0]?.cameraMove || selectedShot.cameraMove || '缓推'}
                targetModel={selectedShot.model}
                expanded={cinemaOpen}
                onToggleExpanded={() => setCinemaOpen((v) => !v)}
                onChangeOptical={(nextOptical) => {
                  persistDeck(
                    {
                      ...deckDraft,
                      optical: nextOptical,
                      blocking: {
                        ...deckDraft.blocking,
                        camera: {
                          ...deckDraft.blocking.camera,
                          lens: normalizeLens(nextOptical.focalLength),
                        },
                      },
                    },
                    { immediate: true }
                  );
                }}
                onSelectMotion={(card) => {
                  const nextCuts = deckDraft.subCuts.map((c, idx) =>
                    idx === 0 ? { ...c, cameraMove: card.cameraMoveValue } : c
                  );
                  persistDeck(
                    {
                      ...deckDraft,
                      subCuts: nextCuts,
                      blocking: {
                        ...deckDraft.blocking,
                        camera: {
                          ...deckDraft.blocking.camera,
                          move: card.cameraMoveValue,
                        },
                      },
                    },
                    { immediate: true }
                  );
                  flashNotice(`已应用 DoP 运镜：${card.label} (${card.enTag})`);
                }}
              />

              {/* ── MODULE C: Multi-Cut Sequence (一镜多切 · 镜头组序列) ─ */}
              <div className="dd-section">
                <div className="dd-section-head">
                  <div className="dd-section-title">
                    <Film size={13} color="var(--accent)" />
                    <span>一镜多切 · 镜头组序列</span>
                    <span className="dd-section-meta mono">
                      {selectedShot.code} · 共 {totalShotDur.toFixed(1)}s · {deckDraft.subCuts.length} 切镜
                    </span>
                  </div>

                  <button type="button" className="btn btn-sm" onClick={handleAddSubCut}>
                    <Plus size={12} />
                    新增切镜
                  </button>
                </div>

                <div className="dd-cut-list">
                  {deckDraft.subCuts.map((cut, idx) => {
                    const cutMentions = parseAtMentions(
                      cut.action,
                      deckDraft.ingredients,
                      assets
                    );
                    const isAtOpen = atPickerCutId === cut.id;
                    return (
                      <div key={cut.id} className="dd-cut-card">
                        <div className="dd-cut-head">
                          <div className="dd-cut-controls">
                            <span className="dd-cut-badge mono">切镜 {idx + 1}</span>

                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                              <input
                                type="number"
                                className="dd-mini-number mono"
                                min={1}
                                max={15}
                                step={0.5}
                                value={cut.durationSec}
                                onChange={(e) =>
                                  handleUpdateSubCut(
                                    cut.id,
                                    {
                                      durationSec: Math.max(
                                        1,
                                        Math.min(15, Number(e.target.value) || 3)
                                      ),
                                    },
                                    false
                                  )
                                }
                                title="本切镜时长（1~15 秒）"
                              />
                              <span className="mono" style={{ fontSize: 11, color: 'var(--ink-tertiary)' }}>
                                s
                              </span>
                            </div>

                            <AppleSelect
                              className="dd-mini-select"
                              value={cut.framing}
                              onChange={(val) =>
                                handleUpdateSubCut(cut.id, { framing: val }, true)
                              }
                              title="景别"
                            >
                              {!FRAMING_OPTIONS.includes(
                                cut.framing as (typeof FRAMING_OPTIONS)[number]
                              ) && <option value={cut.framing}>{cut.framing}</option>}
                              {FRAMING_OPTIONS.map((f) => (
                                <option key={f} value={f}>
                                  {f}
                                </option>
                              ))}
                            </AppleSelect>

                            <AppleSelect
                              className="dd-mini-select"
                              value={cut.cameraMove}
                              onChange={(val) =>
                                handleUpdateSubCut(cut.id, { cameraMove: val }, true)
                              }
                              title="运镜方式"
                            >
                              {!CAMERA_MOVE_OPTIONS.includes(
                                cut.cameraMove as (typeof CAMERA_MOVE_OPTIONS)[number]
                              ) && <option value={cut.cameraMove}>{cut.cameraMove}</option>}
                              {CAMERA_MOVE_OPTIONS.map((mv) => (
                                <option key={mv} value={mv}>
                                  {mv}
                                </option>
                              ))}
                            </AppleSelect>

                            <div className="dd-popover-anchor dd-at-picker-wrap">
                              <button
                                type="button"
                                className="btn btn-sm"
                                style={{ height: 25, padding: '0 7px' }}
                                onClick={() => setAtPickerCutId(isAtOpen ? null : cut.id)}
                                title="快捷插入 @资产 引用芯片"
                              >
                                <AtSign size={11} />
                                引用资产
                              </button>
                              {isAtOpen && (
                                <div className="dd-popover align-left" style={{ width: 220 }}>
                                  <div className="dd-popover-group-label">插入 @资产到本切镜</div>
                                  {mentionableCatalog.length > 0 ? (
                                    mentionableCatalog.map((item) => (
                                      <button
                                        key={item.name}
                                        type="button"
                                        className="dd-popover-item"
                                        onClick={() => handleInsertAtAssetToCut(cut.id, item.name)}
                                      >
                                        <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                          <span className="dd-popover-thumb">
                                            {item.previewUrl ? (
                                              <img src={item.previewUrl} alt={item.name} />
                                            ) : (
                                              item.name.slice(0, 1)
                                            )}
                                          </span>
                                          <span>@{item.name}</span>
                                        </span>
                                      </button>
                                    ))
                                  ) : (
                                    <div
                                      style={{
                                        fontSize: 11,
                                        color: 'var(--ink-tertiary)',
                                        padding: '4px 6px',
                                      }}
                                    >
                                      请先在上方本镜关联素材或资产库添加主体
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>

                            <button
                              type="button"
                              className={`dd-micro-toggle ${cut.hasDialogue ? 'active-speak' : ''}`}
                              style={{ height: 25, padding: '0 8px' }}
                              onClick={() =>
                                handleUpdateSubCut(
                                  cut.id,
                                  { hasDialogue: !cut.hasDialogue },
                                  true
                                )
                              }
                            >
                              <Mic size={10} />
                              {cut.hasDialogue ? '含台词' : '+ 台词'}
                            </button>
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                            <button
                              type="button"
                              className="btn btn-ghost btn-icon"
                              style={{ width: 24, height: 24 }}
                              disabled={idx === 0}
                              onClick={() => handleMoveSubCut(cut.id, -1)}
                              title="上移切镜"
                            >
                              <ArrowUp size={12} />
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-icon"
                              style={{ width: 24, height: 24 }}
                              disabled={idx === deckDraft.subCuts.length - 1}
                              onClick={() => handleMoveSubCut(cut.id, 1)}
                              title="下移切镜"
                            >
                              <ArrowDown size={12} />
                            </button>
                            {deckDraft.subCuts.length > 1 && (
                              <button
                                type="button"
                                className="btn btn-ghost btn-icon"
                                style={{ width: 24, height: 24, color: 'var(--danger)' }}
                                onClick={() => handleDeleteSubCut(cut.id)}
                                title="删除该切镜"
                              >
                                <Trash2 size={12} />
                              </button>
                            )}
                          </div>
                        </div>

                        <textarea
                          className="dd-cut-textarea"
                          value={cut.action}
                          placeholder="描述该切镜的主体表演、光线变化、商品质感或动态细节（支持 @资产名）…"
                          onChange={(e) =>
                            handleUpdateSubCut(cut.id, { action: e.target.value }, false)
                          }
                        />

                        {cutMentions.length > 0 && (
                          <div className="dd-at-strip">
                            {cutMentions.map((m) => (
                              <span
                                key={m.name}
                                className={`dd-at-chip ${m.isVoice ? 'is-voice' : ''}`}
                              >
                                <span className="dd-at-chip-avatar">
                                  {m.previewUrl ? (
                                    <img src={m.previewUrl} alt={m.name} />
                                  ) : (
                                    m.name.slice(0, 1)
                                  )}
                                </span>
                                @{m.name}
                              </span>
                            ))}
                          </div>
                        )}

                        {cut.hasDialogue && (
                          <div className="dd-dialogue-row">
                            <input
                              className="dd-dialogue-speaker"
                              list={`dd-speakers-${cut.id}`}
                              value={cut.speaker}
                              placeholder="说话人"
                              onChange={(e) =>
                                handleUpdateSubCut(cut.id, { speaker: e.target.value }, false)
                              }
                            />
                            <datalist id={`dd-speakers-${cut.id}`}>
                              {deckDraft.ingredients
                                .filter((i) => i.speaking || i.kind === 'character' || i.kind === 'voice')
                                .map((i) => (
                                  <option key={i.id} value={i.name} />
                                ))}
                            </datalist>

                            <input
                              className="dd-dialogue-emotion"
                              value={cut.emotion}
                              placeholder="（语气情绪）"
                              onChange={(e) =>
                                handleUpdateSubCut(cut.id, { emotion: e.target.value }, false)
                              }
                            />

                            <input
                              className="dd-dialogue-text"
                              value={cut.dialogue}
                              placeholder="输入对白或画外旁白内容…"
                              onChange={(e) =>
                                handleUpdateSubCut(cut.id, { dialogue: e.target.value }, false)
                              }
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* ── MODULE D: Unified Launchpad Footer ─────────────────── */}
            <div className="dd-launchpad">
              <div className="dd-launchpad-row dd-launchpad-bar">
                <div className="dd-launchpad-controls">
                  <AppleSelect
                    className="dd-launch-select dd-launch-select--style"
                    value={deckDraft.stylePreset}
                    onChange={(val) =>
                      persistDeck(
                        { ...deckDraft, stylePreset: val },
                        { immediate: true }
                      )
                    }
                    title="视觉风格预设"
                  >
                    {STYLE_PRESETS.map((preset) => (
                      <option key={preset} value={preset}>
                        风格：{preset}
                      </option>
                    ))}
                  </AppleSelect>

                  <AppleSelect
                    className="dd-launch-select dd-launch-select--model"
                    value={selectedShot.model || filteredModels[0]?.name || ''}
                    onChange={(val) =>
                      void onUpdateShot(selectedShot.id, { model: val })
                    }
                    title="选择生成模型（自动兼容自定义多渠道模型）"
                  >
                    {selectedShot.model &&
                      !filteredModels.some((m) => m.name === selectedShot.model) && (
                        <option value={selectedShot.model}>{selectedShot.model}</option>
                      )}
                    {filteredModels.map((m) => {
                      const label = m.isCustom
                        ? `★ ${m.name}${m.channelName ? ` · ${m.channelName}` : ''}`
                        : m.name;
                      return (
                        <option key={m.id} value={m.name}>
                          {label}
                        </option>
                      );
                    })}
                  </AppleSelect>

                  <AppleSelect
                    className="dd-launch-select dd-launch-select--ratio mono"
                    value={deckDraft.aspectRatio || aspectRatio}
                    onChange={(val) =>
                      persistDeck(
                        { ...deckDraft, aspectRatio: val },
                        { immediate: true }
                      )
                    }
                    title="画幅比例"
                  >
                    {ASPECT_RATIO_OPTIONS.map((ar) => (
                      <option key={ar} value={ar}>
                        {ar}
                      </option>
                    ))}
                  </AppleSelect>

                  {deckDraft.genWorkflow === 'direct_video' && (
                    <AppleSelect
                      className="dd-launch-select dd-launch-select--mode"
                      value={deckDraft.videoMode || 'reference-to-video'}
                      onChange={(val) =>
                        persistDeck(
                          { ...deckDraft, videoMode: val },
                          { immediate: true }
                        )
                      }
                      title="视频生成模式"
                    >
                      {VIDEO_MODE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </AppleSelect>
                  )}

                  <button
                    type="button"
                    className={`dd-switch-pill ${
                      deckDraft.continuityMode === 'last_frame' ? 'on' : ''
                    }`}
                    onClick={handleToggleLastFrameContinuity}
                    title={
                      prevShot
                        ? `开启后自动关联上一镜 ${prevShot.code} 预览帧进行续画`
                        : '当前为首个镜头，无上一镜可续画'
                    }
                  >
                    <span className="dd-switch-dot" />
                    尾帧续画
                  </button>
                </div>
              </div>

              <div className="dd-launchpad-row">
                <div className="segmented">
                  <button
                    type="button"
                    className={`seg-btn ${
                      deckDraft.genWorkflow === 'keyframe_first' ? 'active' : ''
                    }`}
                    onClick={() =>
                      persistDeck(
                        { ...deckDraft, genWorkflow: 'keyframe_first' },
                        { immediate: true }
                      )
                    }
                  >
                    <ImagePlus size={11} style={{ marginRight: 4, verticalAlign: -1 }} />
                    先锁关键静帧
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${
                      deckDraft.genWorkflow === 'direct_video' ? 'active' : ''
                    }`}
                    onClick={() =>
                      persistDeck(
                        { ...deckDraft, genWorkflow: 'direct_video' },
                        { immediate: true }
                      )
                    }
                  >
                    <Video size={11} style={{ marginRight: 4, verticalAlign: -1 }} />
                    直接出视频
                  </button>
                </div>

                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={runningJobKind !== null}
                  onClick={() => void handleRunCurrentShot()}
                >
                  {deckDraft.genWorkflow === 'keyframe_first' ? (
                    <ImagePlus size={13} />
                  ) : (
                    <Film size={13} />
                  )}
                  {runningJobKind
                    ? '任务派发中…'
                    : deckDraft.genWorkflow === 'keyframe_first'
                      ? '生成关键静帧'
                      : `生成镜头视频 (${totalShotDur.toFixed(1)}s)`}
                </button>
              </div>
            </div>
          </section>

          {/* RIGHT 46%: Frame.io / FCP Cinema Monitor & Take Shelf */}
          <section className="dd-monitor-col" aria-label="Cinema Monitor and Take Shelf">
            {/* Monitor Top Bar */}
            <div className="dd-monitor-bar">
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <span className="mono" style={{ fontWeight: 700, fontSize: 12 }}>
                  {selectedShot.code}
                </span>
                {activeTake && (
                  <span className="own-pill own-user_edited mono">
                    {activeTake.label} · 已选用
                  </span>
                )}
                <span className="mono" style={{ fontSize: 11, color: 'var(--ink-tertiary)' }}>
                  {deckDraft.aspectRatio || aspectRatio}
                </span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className={`btn btn-sm ${comparePrevOpen ? 'btn-primary' : ''}`}
                  onClick={() => {
                    if (!prevShot) {
                      flashNotice('当前是首个镜头，暂无上一镜尾帧可对比');
                      return;
                    }
                    setComparePrevOpen((v) => !v);
                  }}
                  title="对比上一镜尾帧与当前镜头的视觉衔接"
                >
                  <Columns2 size={12} />
                  衔接预览
                </button>

                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setRetouchModalOpen(true)}
                  title="打开五层混制通道树与局部无损精修画板（Mask Inpaint / 去威亚 / 重打光 / A/B 卷帘对比）"
                >
                  <Layers size={12} />
                  通道精修
                </button>

                <button
                  type="button"
                  className="btn btn-sm"
                  style={
                    selectedShot.ownership === 'locked'
                      ? {
                          background: 'var(--status-locked-bg)',
                          color: 'var(--status-locked)',
                          borderColor: 'var(--status-locked)',
                        }
                      : undefined
                  }
                  onClick={() => void handleToggleLock(selectedShot)}
                  title={
                    selectedShot.ownership === 'locked'
                      ? '已锁定定稿（点击解锁）'
                      : '锁定定稿防止被批量覆盖'
                  }
                >
                  {selectedShot.ownership === 'locked' ? <Lock size={12} /> : <Unlock size={12} />}
                  {selectedShot.ownership === 'locked' ? '已定稿' : '锁定'}
                </button>

                <button
                  type="button"
                  className={`btn btn-sm ${dailiesOpen ? 'btn-primary' : ''}`}
                  onClick={() => setDailiesOpen((v) => !v)}
                  title="展开或收起审片批注抽屉"
                >
                  <MessageSquare size={12} />
                  审片批注
                  {(selectedShot.dailiesNotes?.length || 0) > 0 && (
                    <span className="mono">({selectedShot.dailiesNotes?.length})</span>
                  )}
                </button>

                <button
                  type="button"
                  className="btn btn-sm btn-icon"
                  onClick={() => fileInputRef.current?.click()}
                  title="导入本机图片或视频替换当前镜头"
                >
                  <Upload size={12} />
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*,video/*"
                  style={{ display: 'none' }}
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (f && selectedShot) {
                      await onImportMedia(selectedShot.id, f);
                      flashNotice(`已导入本机素材至 ${selectedShot.code}`);
                      e.target.value = '';
                    }
                  }}
                />

                {confirmDeleteId === selectedShot.id ? (
                  <div style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{
                        background: 'var(--danger)',
                        color: '#fff',
                        borderColor: 'transparent',
                      }}
                      onClick={async () => {
                        setConfirmDeleteId(null);
                        await onDeleteShot(selectedShot.id);
                      }}
                    >
                      确认删除
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() => setConfirmDeleteId(null)}
                    >
                      取消
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost btn-icon"
                    style={{ color: 'var(--danger)' }}
                    onClick={() => setConfirmDeleteId(selectedShot.id)}
                    title="删除当前镜头组"
                  >
                    <Trash2 size={12} />
                  </button>
                )}
              </div>
            </div>

            {/* Monitor Body: Cinema Viewport + Vertical Take Rail */}
            <div className="dd-monitor-body">
              <div className="dd-viewport-wrap">
                <div
                  className={`dd-cinema-frame ${
                    dragTargetId === 'monitor' ? 'drag-over' : ''
                  }`}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (dragTargetId !== 'monitor') setDragTargetId('monitor');
                  }}
                  onDragLeave={() => setDragTargetId(null)}
                  onDrop={(e) => void handleDropMedia(e, selectedShot)}
                >
                  {comparePrevOpen && prevShot ? (
                    <div className="dd-cinema-compare">
                      <div className="dd-cinema-compare-pane">
                        <span className="dd-cinema-compare-label mono">
                          上一镜尾帧 · {prevShot.code}
                        </span>
                        {prevShot.previewUrl ? (
                          prevShot.mediaType === 'video' ? (
                            <video src={prevShot.previewUrl} muted loop playsInline controls />
                          ) : (
                            <img src={prevShot.previewUrl} alt={prevShot.title} />
                          )
                        ) : (
                          <span style={{ fontSize: 12, color: '#71717a' }}>上一镜暂无画面</span>
                        )}
                      </div>

                      <div className="dd-cinema-compare-pane">
                        <span className="dd-cinema-compare-label mono">
                          当前镜头 · {selectedShot.code}
                        </span>
                        {activePreviewUrl ? (
                          activeMediaType === 'video' ? (
                            <video src={activePreviewUrl} muted loop playsInline controls />
                          ) : (
                            <img src={activePreviewUrl} alt={selectedShot.title} />
                          )
                        ) : (
                          <span style={{ fontSize: 12, color: '#71717a' }}>当前镜头待生成</span>
                        )}
                      </div>
                    </div>
                  ) : activePreviewUrl ? (
                    <>
                      <div className="dd-cinema-hud-top">
                        <span className="dd-hud-pill mono">
                          {activeMediaType === 'video' ? <Video size={11} /> : <ImageIcon size={11} />}
                          {selectedShot.code} · {totalShotDur.toFixed(1)}s
                        </span>
                        {activeTake && (
                          <span className="dd-hud-pill mono">
                            {activeTake.label} · {activeTake.model}
                          </span>
                        )}
                      </div>
                      <div className="dd-cinema-hud-bottom">
                        <span className="dd-hud-pill dd-hud-optical mono">
                          {
                            compileCinemaOpticalPrompt({
                              optical: deckDraft.optical,
                              cameraMove: deckDraft.subCuts[0]?.cameraMove || selectedShot.cameraMove,
                              targetModel: selectedShot.model,
                            }).hudSummary
                          }
                        </span>
                      </div>
                      {activeMediaType === 'video' ? (
                        <video
                          key={activePreviewUrl}
                          className="dd-cinema-media"
                          src={activePreviewUrl}
                          controls
                          loop
                          playsInline
                        />
                      ) : (
                        <img
                          className="dd-cinema-media"
                          src={activePreviewUrl}
                          alt={selectedShot.title}
                        />
                      )}
                    </>
                  ) : (
                    <div className="dd-cinema-empty">
                      <Film size={28} opacity={0.55} />
                      <div style={{ fontSize: 13, fontWeight: 600, color: '#e4e4e7' }}>
                        {selectedShot.code} 尚未生成画面
                      </div>
                      <div style={{ fontSize: 11.5, maxWidth: 260, lineHeight: 1.55 }}>
                        拖拽本机图片或视频到此监视器接管，或在左侧编排配方与切镜后直接生成。
                      </div>
                      <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => fileInputRef.current?.click()}
                        >
                          <Upload size={11} />
                          导入本地素材
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          disabled={runningJobKind !== null}
                          onClick={() => void handleRunCurrentShot()}
                        >
                          <Sparkles size={11} />
                          立即生成
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Monitor Meta Bar */}
                <div className="dd-monitor-meta">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() =>
                        void onUpdateShot(selectedShot.id, {
                          qcStatus: selectedShot.qcStatus === 'pass' ? 'needs_fix' : 'pass',
                        })
                      }
                    >
                      <CheckCircle2
                        size={11}
                        color={
                          selectedShot.qcStatus === 'pass'
                            ? 'var(--status-edited)'
                            : 'var(--status-locked)'
                        }
                      />
                      {selectedShot.qcStatus === 'pass'
                        ? '质检通过'
                        : selectedShot.qcStatus === 'needs_fix'
                          ? '需返修'
                          : '待质检'}
                    </button>

                    <button
                      type="button"
                      className={`btn btn-sm ${compiledPromptOpen ? 'btn-primary' : ''}`}
                      onClick={() => setCompiledPromptOpen((v) => !v)}
                    >
                      查看提示词
                    </button>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <button
                      type="button"
                      className="btn btn-sm btn-icon"
                      disabled={selectedGlobalIndex <= 0}
                      onClick={() => void handleMoveShot(selectedShot, -1)}
                      title="在胶片带中前移镜头"
                    >
                      <ArrowLeft size={12} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-icon"
                      disabled={
                        selectedGlobalIndex < 0 ||
                        selectedGlobalIndex >= episode.shots.length - 1
                      }
                      onClick={() => void handleMoveShot(selectedShot, 1)}
                      title="在胶片带中后移镜头"
                    >
                      <ArrowRight size={12} />
                    </button>
                  </div>
                </div>

                {compiledPromptOpen && (
                  <div className="dd-compiled-preview mono">
                    {compileDeckToShotPatch(deckDraft).videoPrompt || '（暂无编译提示词）'}
                  </div>
                )}

                {dailiesOpen && (
                  <div className="dd-dailies-drawer">
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                      }}
                    >
                      <span style={{ fontSize: 12, fontWeight: 650 }}>
                        审片批注（局部返修记录）
                      </span>
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon"
                        style={{ width: 22, height: 22 }}
                        onClick={() => setDailiesOpen(false)}
                      >
                        <X size={12} />
                      </button>
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <input
                        className="apple-input"
                        style={{ padding: '6px 9px', fontSize: 12 }}
                        placeholder="输入返修意见（Enter 提交）…"
                        value={dailiesInput}
                        onChange={(e) => setDailiesInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            void handleSubmitDailies();
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        disabled={!dailiesInput.trim()}
                        onClick={() => void handleSubmitDailies()}
                      >
                        提交
                      </button>
                    </div>
                    {(selectedShot.dailiesNotes || []).length === 0 ? (
                      <div style={{ fontSize: 11.5, color: 'var(--ink-tertiary)' }}>
                        暂无审片批注
                      </div>
                    ) : (
                      (selectedShot.dailiesNotes || []).map((dn) => (
                        <div key={dn.id} className="dd-dailies-item">
                          <strong className="mono">
                            [{dn.timecode}] {dn.author}：
                          </strong>
                          {dn.comment}
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>

              {/* Rightmost Vertical Version History Rail (V1 / V2 / V3) */}
              <aside className="dd-take-rail" aria-label="生成版本历史">
                <div className="dd-take-rail-title">生成版本</div>

                {deckDraft.takes.length === 0 ? (
                  <div
                    style={{
                      fontSize: 10.5,
                      color: 'var(--ink-tertiary)',
                      textAlign: 'center',
                      padding: '8px 2px',
                      lineHeight: 1.4,
                    }}
                  >
                    暂无版本
                  </div>
                ) : (
                  deckDraft.takes.map((take) => {
                    const isActive = activeTake?.id === take.id;
                    return (
                      <button
                        key={take.id}
                        type="button"
                        className={`dd-take-card ${isActive ? 'active' : ''}`}
                        onClick={() => handleSelectTake(take)}
                        title={`切换至 ${take.label} (${take.model})`}
                      >
                        <div className="dd-take-thumb">
                          {take.previewUrl ? (
                            take.mediaType === 'video' ? (
                              <video src={take.previewUrl} muted playsInline />
                            ) : (
                              <img src={take.previewUrl} alt={take.label} />
                            )
                          ) : (
                            <Film size={13} />
                          )}
                        </div>
                        <div className="dd-take-footer mono">
                          <span>{take.label}</span>
                          {take.mediaType === 'video' ? (
                            <Video size={10} />
                          ) : (
                            <ImageIcon size={10} />
                          )}
                        </div>
                        {isActive && <div className="dd-take-selected-tag">已选用</div>}
                      </button>
                    );
                  })
                )}

                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ width: '100%', padding: 0, marginTop: 'auto' }}
                  onClick={() => fileInputRef.current?.click()}
                  title="导入本地文件作为新版本"
                >
                  <Plus size={12} />
                </button>
              </aside>
            </div>
          </section>

          {/* Script Reference Slide-over Drawer */}
          {scriptDrawerOpen && (
            <aside className="dd-script-drawer" aria-label="剧本对照抽屉">
              <div className="dd-script-drawer-head">
                <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                  <BookOpen size={14} color="var(--accent)" />
                  <strong style={{ fontSize: 13 }}>
                    {episode.code} 剧本对照 · {episode.title}
                  </strong>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-icon btn-sm"
                  onClick={() => setScriptDrawerOpen(false)}
                  title="收起 (Esc)"
                >
                  <X size={14} />
                </button>
              </div>
              <div className="dd-script-drawer-body">
                {episode.breakdown && episode.breakdown.length > 0 && (
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      gap: 5,
                      marginBottom: 12,
                      paddingBottom: 10,
                      borderBottom: '1px solid var(--border-hairline)',
                    }}
                  >
                    {episode.breakdown.map((b) => (
                      <span
                        key={b.id}
                        className="dd-scene-pill"
                        style={{ height: 22, fontSize: 10.5, cursor: 'default' }}
                      >
                        <strong className="mono">{b.sceneCode}</strong>
                        <span>{b.heading}</span>
                      </span>
                    ))}
                  </div>
                )}
                {episode.scriptMd?.trim()
                  ? episode.scriptMd
                  : '当前集暂无剧本正文。可在「剧本与拆解」中撰写或粘贴剧本，此处将实时对照显示。'}
              </div>
            </aside>
          )}
        </div>
      ) : null}

      {/* ── 4. Bottom Scene/Section Grouped Filmstrip ────────────────────── */}
      <footer className="dd-filmstrip-bar">
        <div className="dd-filmstrip-scroll">
          {!hasShots ? (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                fontSize: 12,
                color: 'var(--ink-tertiary)',
              }}
            >
              暂无胶片带镜头 · 新建镜头组或从画布导入后自动按场次/段落分组排布
            </div>
          ) : (
            sceneGroups.map((group) => (
              <div key={group.scene} className="dd-film-group">
                <div className="dd-film-group-head">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <span>{group.scene}</span>
                    {group.scriptDirty && (
                      <span
                        style={{
                          fontSize: 9.5,
                          padding: '1px 5px',
                          borderRadius: 99,
                          background: 'rgba(245, 166, 35, 0.2)',
                          color: '#f5a623',
                          fontWeight: 700,
                        }}
                        title="本场剧本已修改，建议重拆本场分镜"
                      >
                        已改
                      </span>
                    )}
                    {group.shotStatus === 'failed' && (
                      <span
                        style={{
                          fontSize: 9.5,
                          padding: '1px 5px',
                          borderRadius: 99,
                          background: 'rgba(255, 69, 58, 0.2)',
                          color: '#ff6961',
                          fontWeight: 700,
                        }}
                        title={group.lastError || '本场拆镜失败，点击重拆重试'}
                      >
                        失败
                      </span>
                    )}
                  </span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <span className="dd-film-group-meta mono">
                      {group.shots.length}镜 · {group.totalSec.toFixed(1)}s
                    </span>
                    {group.sceneId && (
                      <button
                        type="button"
                        className="btn btn-ghost"
                        style={{
                          height: 18,
                          padding: '0 6px',
                          fontSize: 10,
                          borderRadius: 6,
                          color: group.scriptDirty || group.shotStatus === 'failed' ? '#f5a623' : 'var(--ink-secondary)',
                        }}
                        disabled={Boolean(rebuildingSceneId)}
                        onClick={() => void handleCompileSingleScene(group.sceneId, group.scene)}
                        title="仅重拆本场未锁定分镜，不影响其他场次与已锁定镜头"
                      >
                        {rebuildingSceneId === group.sceneId ? '拆镜中…' : '重拆本场'}
                      </button>
                    )}
                  </span>
                </div>
                <div className="dd-film-cards">
                  {group.shots.map((shot) => {
                    const isSel = selectedShot?.id === shot.id;
                    const shotDeck = (shot as ShotWithDeck).directorDeck;
                    const takeCount =
                      shotDeck?.takes?.length || (shot.previewUrl ? 1 : 0);
                    return (
                      <button
                        key={shot.id}
                        type="button"
                        className={`dd-film-card ${isSel ? 'selected' : ''} ${
                          dragTargetId === shot.id ? 'drag-over' : ''
                        }`}
                        onClick={() => onSelectShot(shot.id)}
                        onDragOver={(e) => {
                          e.preventDefault();
                          if (dragTargetId !== shot.id) setDragTargetId(shot.id);
                        }}
                        onDragLeave={() => setDragTargetId(null)}
                        onDrop={(e) => void handleDropMedia(e, shot)}
                        title={`${shot.code} · ${shot.title}（支持拖入本地素材）`}
                      >
                        <div className="dd-film-thumb">
                          {shot.previewUrl ? (
                            shot.mediaType === 'video' ? (
                              <video src={shot.previewUrl} muted playsInline />
                            ) : (
                              <img src={shot.previewUrl} alt={shot.title} loading="lazy" />
                            )
                          ) : (
                            <Film size={14} opacity={0.5} />
                          )}
                          <span
                            className={`dd-film-status-dot ${
                              shot.previewUrl ? 'ready' : 'pending'
                            }`}
                            title={shot.previewUrl ? '已就绪' : '待生成'}
                          />
                          {takeCount > 0 && (
                            <span className="dd-film-take-badge mono">
                              {takeCount}T
                            </span>
                          )}
                        </div>
                        <div className="dd-film-info mono">
                          <span style={{ fontWeight: 700 }}>{shot.code}</span>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                            {shot.ownership === 'locked' && (
                              <Lock size={9} color="var(--status-locked)" />
                            )}
                            <span style={{ color: 'var(--ink-tertiary)' }}>
                              {Number(shot.durationSec || 0).toFixed(1)}s
                            </span>
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>

        <div className="dd-filmstrip-dock">
          <div className="dd-dock-stats mono">
            已就绪 {readyCount}/{episode.shots.length} · 总时长 {formatClock(totalEpisodeSec)}
          </div>
          <div className="dd-dock-actions">
            <button
              type="button"
              className="btn btn-sm"
              disabled={!hasShots || exportingFmt !== null}
              onClick={() => void handleExportClick('jianying')}
              title="Export CapCut / 剪映 Draft"
            >
              <Download size={11} />
              {exportingFmt === 'jianying' ? '…' : 'CapCut / 剪映'}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={!hasShots || exportingFmt !== null}
              onClick={() => void handleExportClick('fcpxml')}
              title="Export FCPXML 1.11 (DaVinci Resolve / Final Cut Pro / Premiere)"
            >
              FCPXML
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={!hasShots}
              onClick={onOpenTheatre}
              title="全屏影院试映"
            >
              <Play size={11} />
              试映
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => {
                if (onNextStage) onNextStage();
                else if (onOpenTimeline) onOpenTimeline();
                else onOpenTheatre();
              }}
            >
              下一步：成片 →
            </button>
          </div>
        </div>
      </footer>

      {retouchModalOpen && selectedShot && (
        <ShotRetouchModal
          episodeId={episode.id}
          shot={selectedShot}
          onClose={() => setRetouchModalOpen(false)}
          onWorkspaceUpdated={onWorkspaceUpdated}
          onToast={onToast}
        />
      )}

      {/* Bidirectional NLE Roundtrip Diff Modal (PR / DaVinci .otio & .fcpxml) */}
      {nleDiffModal && (
        <div
          className="modal-backdrop"
          onClick={() => !applyingNleDiff && setNleDiffModal(null)}
        >
          <div
            className="surface-card"
            data-testid="nle-diff-modal"
            style={{
              width: 640,
              maxWidth: '94vw',
              maxHeight: '84vh',
              padding: 0,
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              boxShadow: 'var(--shadow-float)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              style={{
                padding: '15px 20px',
                borderBottom: '1px solid var(--border-hairline)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
              }}
            >
              <div>
                <div style={{ fontWeight: 650, fontSize: 15 }}>
                  NLE 双向工程回批 Diff · {nleDiffModal.timelineName}
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginTop: 2 }}>
                  自动比对剪辑删镜（停算省算力）、时长增减（标记 Handles 补帧）与定稿锁定保护
                </div>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-icon btn-sm"
                disabled={applyingNleDiff}
                onClick={() => setNleDiffModal(null)}
                aria-label="关闭"
              >
                <X size={15} />
              </button>
            </div>

            <div
              style={{
                padding: '12px 20px',
                borderBottom: '1px solid var(--border-hairline)',
                display: 'grid',
                gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
                gap: 8,
                background: 'var(--bg-surface-2)',
              }}
            >
              <div style={{ padding: '8px 10px', borderRadius: 9, background: 'var(--bg-surface)', border: '1px solid var(--border-hairline)' }}>
                <div style={{ fontSize: 11, color: 'var(--ink-tertiary)' }}>新增镜头</div>
                <div className="mono" style={{ fontSize: 16, fontWeight: 700, color: '#34d399', marginTop: 2 }}>
                  +{nleDiffModal.diff.summary.addedCount}
                </div>
              </div>
              <div style={{ padding: '8px 10px', borderRadius: 9, background: 'var(--bg-surface)', border: '1px solid var(--border-hairline)' }}>
                <div style={{ fontSize: 11, color: 'var(--ink-tertiary)' }}>删镜停算</div>
                <div className="mono" style={{ fontSize: 16, fontWeight: 700, color: '#ff6961', marginTop: 2 }}>
                  -{nleDiffModal.diff.summary.removedCount}
                  <span style={{ fontSize: 11, fontWeight: 500, marginLeft: 5 }}>
                    (省 ${nleDiffModal.diff.summary.estimatedSavedCostUsd.toFixed(2)})
                  </span>
                </div>
              </div>
              <div style={{ padding: '8px 10px', borderRadius: 9, background: 'var(--bg-surface)', border: '1px solid var(--border-hairline)' }}>
                <div style={{ fontSize: 11, color: 'var(--ink-tertiary)' }}>改时长 / 补帧</div>
                <div className="mono" style={{ fontSize: 16, fontWeight: 700, color: '#f59e0b', marginTop: 2 }}>
                  {nleDiffModal.diff.summary.durationChangedCount}
                </div>
              </div>
              <div style={{ padding: '8px 10px', borderRadius: 9, background: 'var(--bg-surface)', border: '1px solid var(--border-hairline)' }}>
                <div style={{ fontSize: 11, color: 'var(--ink-tertiary)' }}>定稿锁定保持</div>
                <div className="mono" style={{ fontSize: 16, fontWeight: 700, color: 'var(--accent)', marginTop: 2 }}>
                  {nleDiffModal.diff.summary.lockedProtectedCount}
                </div>
              </div>
            </div>

            <div
              style={{
                padding: '12px 20px',
                overflowY: 'auto',
                flex: 1,
                minHeight: 0,
                display: 'flex',
                flexDirection: 'column',
                gap: 7,
                fontSize: 12,
              }}
            >
              {nleDiffModal.diff.removed.map((item) => (
                <div
                  key={`rem-${item.shotId}`}
                  style={{
                    padding: '7px 10px',
                    borderRadius: 8,
                    background: 'rgba(255, 69, 58, 0.09)',
                    border: '1px solid rgba(255, 69, 58, 0.25)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: 8,
                  }}
                >
                  <span>
                    <strong className="mono" style={{ color: '#ff6961', marginRight: 6 }}>
                      [删镜·停算] {item.code}
                    </strong>
                    {item.title}
                  </span>
                  <span className="mono" style={{ color: '#ff6961', flexShrink: 0 }}>
                    省 ${item.estimatedSavedCostUsd.toFixed(2)}
                  </span>
                </div>
              ))}
              {nleDiffModal.diff.durationChanged.map((item) => (
                <div
                  key={`dur-${item.shotId}`}
                  style={{
                    padding: '7px 10px',
                    borderRadius: 8,
                    background: 'rgba(245, 158, 11, 0.09)',
                    border: '1px solid rgba(245, 158, 11, 0.25)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: 8,
                  }}
                >
                  <span>
                    <strong className="mono" style={{ color: '#f59e0b', marginRight: 6 }}>
                      [改时长] {item.code}
                    </strong>
                    {item.title}
                  </span>
                  <span className="mono" style={{ color: '#f59e0b', flexShrink: 0 }}>
                    {item.oldDurationSec}s → {item.newDurationSec}s ({item.deltaFrames > 0 ? '+' : ''}
                    {item.deltaFrames}f)
                  </span>
                </div>
              ))}
              {nleDiffModal.diff.added.map((item, idx) => (
                <div
                  key={`add-${idx}`}
                  style={{
                    padding: '7px 10px',
                    borderRadius: 8,
                    background: 'rgba(52, 211, 153, 0.09)',
                    border: '1px solid rgba(52, 211, 153, 0.25)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: 8,
                  }}
                >
                  <span>
                    <strong className="mono" style={{ color: '#34d399', marginRight: 6 }}>
                      [新增] {item.code}
                    </strong>
                    {item.title}
                  </span>
                  <span className="mono" style={{ color: '#34d399', flexShrink: 0 }}>
                    {item.durationSec}s
                  </span>
                </div>
              ))}
              {nleDiffModal.diff.removed.length === 0 &&
                nleDiffModal.diff.durationChanged.length === 0 &&
                nleDiffModal.diff.added.length === 0 && (
                  <div style={{ color: 'var(--ink-secondary)', padding: '16px 0', textAlign: 'center' }}>
                    时间线与当前分镜完全一致（仅检查排序或定稿状态，无需改动）。
                  </div>
                )}
            </div>

            <div
              style={{
                padding: '12px 20px',
                borderTop: '1px solid var(--border-hairline)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                flexWrap: 'wrap',
              }}
            >
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--ink-secondary)', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={!nleDiffModal.removeCutShots}
                  onChange={(e) =>
                    setNleDiffModal((prev) =>
                      prev ? { ...prev, removeCutShots: !e.target.checked } : prev
                    )
                  }
                />
                <span>已删镜标为归档停算（保留历史记录，不物理删除）</span>
              </label>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={applyingNleDiff}
                  onClick={() => setNleDiffModal(null)}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={applyingNleDiff}
                  onClick={() => void handleConfirmApplyNleDiff()}
                >
                  {applyingNleDiff ? '应用中…' : '确认应用回批'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
