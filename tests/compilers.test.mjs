import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  flushProjectAtomic,
  loadProjectStateAtomic,
} from '../server/storage/atomicFs.mjs';
import { createLocalSqliteFsStorage } from '../server/storage/studioDb.mjs';
import {
  ensureEpisodeScenes,
  sliceScriptToScenes,
  verifySceneCoverage,
} from '../server/sceneModel.mjs';
import {
  applyAssetCompilePreview,
  areOutfitsMergeable,
  compileAssetsPreview,
  deterministicMergeExtractions,
  mergeAssetEntities,
  resolveShotActiveStates,
  scanSuspectAssetCandidates,
} from '../server/assetCompiler.mjs';
import { checkSceneSpatialContinuity } from '../server/spatialTracker.mjs';
import {
  buildSceneRoutingBoard,
  buildCallSheetMarkdown,
  extractScene8ColorElements,
} from '../server/series.mjs';
import { checkShotCircuitBreaker, summarizeEpisodeBudget } from '../server/costTracker.mjs';
import {
  diffNleTimelineAgainstEpisode,
  applyNleTimelineDiff,
} from '../server/hybridPipeline.mjs';
import { addConceptCard, promoteConceptCardToAsset } from '../server/conceptLookdevService.mjs';
import {
  auditSceneShots,
  normalizeCinemaSpecs,
  sanitizeShotPromptText,
} from '../server/storyboardChecker.mjs';
import {
  compileEpisodeStoryboard,
  compileSceneStoryboard,
  groundDialoguesToSceneBody,
} from '../server/storyboardCompiler.mjs';
import { resolveNodeAssetReferences } from '../server/assetReferenceResolver.mjs';
import { saveProjectSkillFile } from '../server/openSkillsEngine.mjs';
import { COMMAND_CATALOG, executeCommand } from '../server/commandService.mjs';
import { executeMediaNode } from '../server/mediaProvider.mjs';
import {
  parseCubeLut,
  applyCubeLutRgb,
  renderWatermarkPngBuffer,
  buildFfmpegPostPassPlan,
  exportAudioStemsWav,
  exportCameraDispatchPack,
  exportBlenderCameraScript,
} from '../server/ffmpegExporter.mjs';
import { createLanReviewSession, renderLanReviewHtml } from '../server/lanReviewService.mjs';

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

// =========================================================================
// 1. Multi-Episode Storage Scalability (100 Episodes + Episode-Scoped Undo)
// =========================================================================

test('Multi-episode sharded storage & episode-scoped Undo handle 100 episodes cleanly', () => {
  const root = makeTempDir('openstudio-100ep-');
  const projDir = path.join(root, 'mega-drama');
  try {
    const episodes = Array.from({ length: 100 }, (_, i) => ({
      id: `ep_${String(i + 1).padStart(3, '0')}`,
      code: `EP${String(i + 1).padStart(2, '0')}`,
      title: `第 ${i + 1} 集`,
      scriptMd: `1-1 外 雾港码头 夜\n林雾：第 ${i + 1} 集线索在这里。`,
      scenes: [],
      breakdown: [],
      shots: [
        {
          id: `shot_${i + 1}_1`,
          code: `S${String(i + 1).padStart(2, '0')}·01`,
          scene: '雾港码头 · 外/夜',
          title: '定场',
          durationSec: 3.5,
          framing: '全景',
          cameraMove: '缓推',
          speaker: '林雾',
          dialogue: `第 ${i + 1} 集线索在这里。`,
          visualPrompt: '@雾港码头 @林雾',
          videoPrompt: 'wide shot',
          audioNote: '雨声',
          model: 'Seedance 2.6 Pro',
          castIds: [],
          ownership: 'agent_draft',
          previewUrl: '',
          mediaType: 'image',
          updatedAt: new Date().toISOString(),
          notes: '',
        },
      ],
      canvasNodes: [],
      canvasEdges: [],
      audioClips: [],
    }));

    const state = {
      project: { id: 'mega-drama', title: '百集悬疑短剧', activeEpisodeId: 'ep_001', workspaceDir: projDir },
      bible: { logline: '百集测试' },
      assets: [],
      episodes,
      revision: 1,
    };

    const firstFlush = flushProjectAtomic(projDir, state);
    assert.equal(firstFlush.storageMode, 'sharded');
    assert.equal(firstFlush.flushedEpisodeIds.length, 100);

    // Slim workspace.json should NOT inline all 100 scripts/shots
    const manifestRaw = fs.readFileSync(path.join(projDir, 'workspace.json'), 'utf8');
    const manifest = JSON.parse(manifestRaw);
    assert.equal(manifest.storageMode, 'sharded');
    assert.equal(manifest.episodes[0]._sharded, true);
    assert.equal(manifest.episodes[0].scriptMd, undefined);

    // Dirty single-episode flush only writes 1 episode!
    state.episodes[0].title = '第 1 集 · 修改版';
    const t0 = performance.now();
    const secondFlush = flushProjectAtomic(projDir, state, { dirtyEpisodeIds: ['ep_001'] });
    const elapsedMs = performance.now() - t0;
    assert.deepEqual(secondFlush.flushedEpisodeIds, ['ep_001']);
    assert.ok(elapsedMs < 2000, `Single-episode flush took too long: ${elapsedMs}ms`);

    // Full roundtrip hydration restores all 100 episodes intact
    const hydrated = loadProjectStateAtomic(projDir);
    assert.equal(hydrated.episodes.length, 100);
    assert.equal(hydrated.episodes[0].title, '第 1 集 · 修改版');
    assert.equal(hydrated.episodes[99].shots[0].dialogue, '第 100 集线索在这里。');

    // Episode-scoped Undo preserves untouched episodes while restoring active episode
    const storage = createLocalSqliteFsStorage({ workspacesBase: root });
    storage.init();
    storage.pushUndoSnapshot('mega-drama', state, { reason: 'edit_ep1', revision: 1 });
    state.episodes[0].title = '第 1 集 · 误改';
    state.episodes[50].title = '第 51 集 · 其他修改';
    const undone = storage.popUndoSnapshot('mega-drama', state, { revision: 2 });
    assert.ok(undone?.state);
    assert.equal(undone.state.episodes[0].title, '第 1 集 · 修改版');
    assert.equal(undone.state.episodes[50].title, '第 51 集 · 其他修改');
    storage.close();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// =========================================================================
// 2. First-Class Scene Entity Model (Line Coverage + Dirty Detection)
// =========================================================================

test('SceneEntity slicing preserves 100% script coverage, stable IDs, and per-scene dirty detection', () => {
  const scriptV1 = [
    '# EP01 凌晨来电',
    '1-1 外 雾港九号码头 雨夜',
    '暴雨倾盆，路灯昏黄。',
    '林雾：你终于来了。',
    '周沉（画外音）：别回头。',
    '',
    '1-2 内 深夜便利店 夜',
    '货架泛着冷白光。',
    '林雾：给我一杯热咖啡。',
  ].join('\n');

  const scenesV1 = sliceScriptToScenes(scriptV1, { episodeId: 'ep_01', episodeCode: 'EP01' });
  assert.equal(scenesV1.length, 2);
  assert.equal(scenesV1[0].sceneCode, '1-1');
  assert.equal(scenesV1[0].location, '雾港九号码头');
  assert.equal(scenesV1[0].intExt, '外');
  assert.equal(scenesV1[0].timeOfDay, '夜');
  assert.equal(scenesV1[0].dialogues.length, 2);
  assert.equal(scenesV1[0].dialogues[1].voiceKind, 'off_screen');

  const cov = verifySceneCoverage(scriptV1, scenesV1);
  assert.equal(cov.ok, true);

  // Edit ONLY scene 2 -> scene 1 keeps exact ID & scriptDirty=false, scene 2 keeps exact ID & scriptDirty=true
  const scriptV2 = scriptV1.replace('给我一杯热咖啡。', '给我两杯美式，加冰。');
  const scenesV2 = sliceScriptToScenes(scriptV2, {
    episodeId: 'ep_01',
    episodeCode: 'EP01',
    existingScenes: scenesV1,
  });
  assert.equal(scenesV2[0].id, scenesV1[0].id);
  assert.equal(scenesV2[1].id, scenesV1[1].id);
  assert.equal(scenesV2[0].scriptDirty, false);
  assert.equal(scenesV2[1].scriptDirty, true);
});

// =========================================================================
// 3. Asset Compiler 2.0 (State-Word Guard, TimeSkip Barrier, Union-Find, Locked Protection)
// =========================================================================

test('Asset Compiler 2.0 enforces outfit state-word guard, time-skip barrier, suspect scan & locked protection', async () => {
  const wsDir = makeTempDir('openstudio-asset-compiler-');
  try {
    // Mount a custom project SKILL.md with custom gate parameters
    saveProjectSkillFile({
      workspaceDir: wsDir,
      name: 'custom-noir-asset-rules',
      title: '悬疑资产外挂规则',
      kind: 'custom',
      roles: ['asset_extractor'],
      stages: ['asset_map', 'asset_merge', 'asset_gate'],
      gates: { extra_state_words: '焦黑', extra_placeholder_words: '黑影甲' },
      description: '悬疑剧专用道具与状态词扩展',
      content: '优先保留所有案件物证类道具。',
    });

    // Outfit phrasing drift merges, but state words block merge!
    const stateRe = /破损|染血|湿透|焦黑/;
    assert.equal(areOutfitsMergeable('黑色长风衣', '长风衣', stateRe), true);
    assert.equal(areOutfitsMergeable('黑色长风衣', '破损染血黑色长风衣', stateRe), false);
    assert.equal(areOutfitsMergeable('米色大衣', '焦黑米色大衣', stateRe), false);

    // Deterministic merge: TimeSkip clears short_term wet state while preserving permanent scar
    const merged = deterministicMergeExtractions({
      extractions: [
        {
          episodeId: 'ep_01',
          episodeCode: 'EP01',
          episodeIndex: 1,
          entities: [
            { kind: 'character', canonicalName: '林雾', aliases: ['林警官'], baselineOutfit: '深灰长风衣' },
            { kind: 'prop', canonicalName: '旧怀表' },
            { kind: 'prop', canonicalName: '破损旧怀表' },
            { kind: 'character', canonicalName: '蒙太奇画面' },
          ],
          scenes: [
            {
              episodeId: 'ep_01',
              episodeCode: 'EP01',
              episodeIndex: 1,
              sceneId: 'sc_1',
              sceneIndex: 1,
              sceneCode: '1-1',
              presentNames: ['林雾', '旧怀表'],
              outfitChanges: [{ entityName: '林雾', outfit: '湿透深灰长风衣', mode: 'until_changed' }],
              stateChanges: [
                {
                  entityName: '林雾',
                  operation: 'set',
                  scope: 'persistent',
                  durability: 'short_term',
                  category: 'weather_wet',
                  stateLabel: '雨湿状态',
                  appearance: '肩头湿透贴肤',
                  triggerQuote: '暴雨浇透了她',
                },
                {
                  entityName: '林雾',
                  operation: 'set',
                  scope: 'persistent',
                  durability: 'permanent',
                  category: 'injury',
                  stateLabel: '左眉浅疤',
                  appearance: '左眉骨一道细白旧疤',
                  triggerQuote: '灯光照出左眉旧疤',
                },
              ],
            },
            {
              episodeId: 'ep_01',
              episodeCode: 'EP01',
              episodeIndex: 1,
              sceneId: 'sc_2',
              sceneIndex: 2,
              sceneCode: '1-2',
              presentNames: ['林雾'],
              outfitChanges: [],
              stateChanges: [],
            },
          ],
          timeSkips: [{ episodeIndex: 1, sceneIndex: 2, sceneCode: '1-2', marker: '三年后' }],
        },
      ],
    });

    const linwu = merged.entities.find((e) => e.canonicalName === '林雾');
    assert.ok(linwu);
    // State-word guard kept baseline and wet coat as 2 distinct outfit variants!
    assert.equal(linwu.outfitVariants.length, 2);
    // Scene 1 has BOTH states; Scene 2 (after "三年后" timeSkip) cleared short_term wet state but kept permanent scar!
    const appS1 = linwu.appearances.find((a) => a.sceneCode === '1-1');
    const appS2 = linwu.appearances.find((a) => a.sceneCode === '1-2');
    assert.equal(appS1.activeStateIds.length, 2);
    assert.equal(appS2.activeStateIds.length, 1);

    // Suspect scan detects duplicate prop pair & placeholder entity
    const proposals = scanSuspectAssetCandidates(merged.entities);
    assert.ok(proposals.some((p) => p.kind === 'merge_duplicate' && p.candidateNames.includes('旧怀表')));
    assert.ok(proposals.some((p) => p.kind === 'drop_placeholder' && p.candidateNames.includes('蒙太奇画面')));

    // Full preview + apply strictly protects locked existing asset & executes cascade merge
    const state = {
      project: { id: 'p1', title: '雾港', workspaceDir: wsDir, activeEpisodeId: 'ep_01' },
      bible: { visualBible: '冷暖钠灯雨夜写实' },
      assets: [
        {
          id: 'asset_locked_linwu',
          kind: 'character',
          name: '林雾',
          role: '锁定主角',
          summary: '人工定稿不可改',
          visualAnchor: 'LOCKED_ANCHOR_DO_NOT_TOUCH',
          voiceProfile: '低沉女中音',
          previewUrl: '/media/linwu.png',
          ownership: 'locked',
        },
      ],
      episodes: [
        {
          id: 'ep_01',
          code: 'EP01',
          title: '第1集',
          scriptMd: '1-1 外 雾港码头 夜\n林雾拿着旧怀表与破损旧怀表走向铁门。\n林雾：快走！',
          shots: [
            {
              id: 'sh_1',
              code: 'S01·01',
              scene: '雾港码头',
              title: '特写',
              durationSec: 3,
              framing: '特写',
              cameraMove: '缓推',
              speaker: '林雾',
              dialogue: '快走！',
              visualPrompt: '@林雾 举起 @破损旧怀表',
              videoPrompt: '@破损旧怀表 特写',
              audioNote: '',
              model: '',
              castIds: ['asset_locked_linwu'],
              ownership: 'agent_draft',
              previewUrl: '',
              mediaType: 'image',
              updatedAt: '',
              notes: '',
            },
          ],
        },
      ],
    };

    const preview = await compileAssetsPreview({
      state,
      scope: 'episode',
      brain: 'auto',
      brainRunner: async ({ stageTag }) => {
        if (stageTag.startsWith('asset_map:')) {
          return {
            ok: true,
            text: JSON.stringify({
              entities: [
                { kind: 'character', canonicalName: '林雾', appearanceNote: '试图覆写锁定资产' },
                { kind: 'prop', canonicalName: '旧怀表', summary: '银质怀表' },
                { kind: 'prop', canonicalName: '破损旧怀表', summary: '同一块裂纹怀表' },
                { kind: 'character', canonicalName: '黑影甲', summary: '测试外挂废词' },
              ],
              scenes: [{ sceneCode: '1-1', presentNames: ['林雾', '旧怀表', '破损旧怀表'] }],
            }),
          };
        }
        return { ok: true, text: JSON.stringify({ enriched: [] }) };
      },
    });

    assert.equal(preview.ok, true);
    assert.ok(preview.appliedSkills.some((s) => s.name === 'custom-noir-asset-rules'));
    assert.equal(preview.skippedLocked.length, 1);
    assert.ok(preview.proposals.some((p) => p.kind === 'drop_placeholder' && p.candidateNames.includes('黑影甲')));

    const dupProp = preview.proposals.find((p) => p.kind === 'merge_duplicate');
    assert.ok(dupProp);
    const dropProp = preview.proposals.find((p) => p.kind === 'drop_placeholder' && p.candidateNames.includes('黑影甲'));

    // Bind shot to duplicate prop ID before applying merge so cascade rewrite is verified
    const dupSourceId = dupProp.candidateIds.find((id) => id !== dupProp.suggestedTargetId);
    state.episodes[0].shots[0].castIds.push(dupSourceId);

    const applied = applyAssetCompilePreview({
      state,
      preview,
      droppedIds: dropProp.candidateIds,
      approvedMerges: [{ targetId: dupProp.suggestedTargetId, sourceIds: [dupSourceId] }],
    });
    assert.equal(applied.ok, true);
    // Locked asset completely untouched!
    assert.equal(state.assets.find((a) => a.id === 'asset_locked_linwu').visualAnchor, 'LOCKED_ANCHOR_DO_NOT_TOUCH');
    // Placeholder dropped!
    assert.equal(state.assets.some((a) => a.name === '黑影甲'), false);
    // Duplicate merged and shot @mention rewritten!
    const keptWatch = state.assets.find((a) => a.id === dupProp.suggestedTargetId);
    assert.ok(keptWatch);
    assert.ok(state.episodes[0].shots[0].visualPrompt.includes(`@${keptWatch.name}`));
  } finally {
    fs.rmSync(wsDir, { recursive: true, force: true });
  }
});

// =========================================================================
// 4. Storyboard Compiler 2.0, Quality Gates, Repair, No Silent Fallback & Outfit Ref Priority
// =========================================================================

test('Storyboard Checker catches hard/soft issues, Compiler runs targeted repair & never silently fakes failures', async () => {
  const body = '暴雨落下。\n林雾：把文件交出来！\n周沉（画外音）：你来晚了一步。';
  const grounded = groundDialoguesToSceneBody(
    body,
    [
      { speaker: '林雾', voiceKind: 'on_screen', text: '把文件交出来！' },
      { speaker: '周沉', voiceKind: 'off_screen', text: '你来晚了一步。' },
      { speaker: '幽灵', voiceKind: 'on_screen', text: '这是一句原文里不存在的幻觉台词' },
    ],
    [
      { id: 'c1', kind: 'character', name: '林雾' },
      { id: 'c2', kind: 'character', name: '周沉' },
    ]
  );
  // Hallucinated line discarded!
  assert.equal(grounded.length, 2);
  assert.equal(grounded[0].id, 'D1');
  assert.equal(grounded[1].voiceKind, 'off_screen');

  // Checker catches missing dialogue, unknown asset, internal code leak, and voiceover lipSync error
  const badAudit = auditSceneShots({
    scene: { id: 'sc_1', sceneCode: '1-1', dialogues: grounded },
    assets: [
      { id: 'c1', kind: 'character', name: '林雾' },
      { id: 'c2', kind: 'character', name: '周沉' },
    ],
    shots: [
      {
        id: 's1',
        durationSec: 2.0,
        framing: '特写',
        speaker: '周沉',
        dialogue: '你来晚了一步。',
        dialogueIds: ['D2'],
        lipSync: true,
        visualDisabledAssetIds: [],
        visualPrompt: '[D2] NORTH-LEFT @不存在的人 8k masterpiece',
        videoPrompt: 'close up',
      },
    ],
  });
  assert.equal(badAudit.pass, false);
  const codes = new Set(badAudit.hardIssues.map((i) => i.code));
  assert.ok(codes.has('E_DIAL_MISS'));
  assert.ok(codes.has('E_DIAL_VOICE'));
  assert.ok(codes.has('E_ASSET_UNKNOWN'));
  assert.ok(codes.has('E_CODE_LEAK'));
  assert.equal(sanitizeShotPromptText('NORTH-LEFT 8k masterpiece @林雾 侧脸'), '@林雾 侧脸');

  // Cinema specs normalizer
  const { cinemaSpecs } = normalizeCinemaSpecs({ cameraId: 'bogus', lensId: '85mm' }, { framing: '特写', cameraMove: '缓推' });
  assert.equal(cinemaSpecs.cameraId, 'arri_alexa_35');
  assert.equal(cinemaSpecs.lensId, '85mm');
  assert.equal(cinemaSpecs.dopMotionId, 'dolly_in');

  // Targeted repair loop + strict locked shot preservation on single-scene rebuild
  const state = {
    project: { id: 'p2', title: '雨夜案', aspectRatio: '9:16', activeEpisodeId: 'ep_01' },
    bible: { visualBible: '冷蓝雨夜' },
    providers: { defaultVideoModel: 'Seedance 2.6 Pro' },
    assets: [
      { id: 'c1', kind: 'character', name: '林雾', visualAnchor: '黑风衣女侦探' },
      { id: 'c2', kind: 'character', name: '周沉', visualAnchor: '冷峻男子' },
      { id: 'loc1', kind: 'scene', name: '雾港码头', visualAnchor: '潮湿石阶与钠灯' },
    ],
    episodes: [
      {
        id: 'ep_01',
        code: 'EP01',
        title: '第1集',
        scriptMd: `1-1 外 雾港码头 夜\n${body}\n\n1-2 内 咖啡馆 日\n林雾喝着咖啡沉默不语。`,
        shots: [],
        canvasNodes: [],
        canvasEdges: [],
      },
    ],
  };

  ensureEpisodeScenes(state.episodes[0], state.assets);
  const sc1Id = state.episodes[0].scenes[0].id;
  const sc2Id = state.episodes[0].scenes[1].id;

  // Put a locked hero shot in scene 1 and an existing shot in scene 2
  state.episodes[0].shots = [
    {
      id: 'shot_locked_hero',
      code: 'S01·00',
      sceneId: sc1Id,
      scene: '雾港码头 · 外/夜',
      title: '锁定英雄镜',
      durationSec: 4,
      framing: '全景',
      cameraMove: '缓推',
      speaker: '',
      dialogue: '',
      visualPrompt: '@雾港码头 @林雾',
      videoPrompt: 'hero',
      audioNote: '',
      model: 'Seedance 2.6 Pro',
      castIds: ['loc1', 'c1'],
      ownership: 'locked',
      previewUrl: '/media/hero.png',
      mediaType: 'image',
      updatedAt: '',
      notes: '',
    },
    {
      id: 'shot_sc2_untouched',
      code: 'S01·09',
      sceneId: sc2Id,
      scene: '咖啡馆 · 内/日',
      title: '第二场保留镜',
      durationSec: 3.5,
      framing: '中景',
      cameraMove: '固定',
      speaker: '',
      dialogue: '',
      visualPrompt: '@林雾',
      videoPrompt: 'cafe',
      audioNote: '',
      model: 'Seedance 2.6 Pro',
      castIds: ['c1'],
      ownership: 'agent_draft',
      previewUrl: '',
      mediaType: 'image',
      updatedAt: '',
      notes: '',
    },
  ];

  // First call deliberately omits D2 -> triggers targeted repair -> repair fixes D2!
  let writeCalls = 0;
  const compileRes = await compileSceneStoryboard({
    state,
    ep: state.episodes[0],
    sceneId: sc1Id,
    brain: 'auto',
    brainRunner: async ({ stageTag }) => {
      if (stageTag.startsWith('storyboard_dialogue:')) {
        return {
          ok: true,
          text: JSON.stringify({
            dialogues: [
              { speaker: '林雾', voiceKind: 'on_screen', text: '把文件交出来！' },
              { speaker: '周沉', voiceKind: 'off_screen', text: '你来晚了一步。' },
            ],
          }),
        };
      }
      writeCalls += 1;
      if (writeCalls === 1) {
        return {
          ok: true,
          text: JSON.stringify({
            shots: [
              {
                title: '林雾质问',
                framing: '近景',
                cameraMove: '缓推',
                durationSec: 3.5,
                speaker: '林雾',
                voiceKind: 'on_screen',
                dialogue: '把文件交出来！',
                dialogueIds: ['D1'],
                visualPrompt: '@雾港码头 @林雾 愤怒质问',
                videoPrompt: '@林雾 说话',
                castNames: ['林雾'],
                cinemaSpecs: { cameraId: 'sony_venice_2', lensId: '50mm', apertureId: 'f/1.8', lightingId: 'sodium_rain', dopMotionId: 'dolly_in' },
              },
            ],
          }),
        };
      }
      return {
        ok: true,
        text: JSON.stringify({
          shots: [
            {
              title: '林雾质问',
              framing: '近景',
              cameraMove: '缓推',
              durationSec: 3.5,
              speaker: '林雾',
              voiceKind: 'on_screen',
              dialogue: '把文件交出来！',
              dialogueIds: ['D1'],
              visualPrompt: '@雾港码头 @林雾 愤怒质问',
              videoPrompt: '@林雾 说话',
              castNames: ['林雾'],
              cinemaSpecs: { cameraId: 'sony_venice_2', lensId: '50mm', apertureId: 'f/1.8', lightingId: 'sodium_rain', dopMotionId: 'dolly_in' },
            },
            {
              title: '画外回应反应镜',
              framing: '特写',
              cameraMove: '固定',
              durationSec: 3.5,
              speaker: '周沉',
              voiceKind: 'off_screen',
              dialogue: '你来晚了一步。',
              dialogueIds: ['D2'],
              visualPrompt: '@雾港码头 @林雾 猛然回头听见画外音',
              videoPrompt: '@林雾 回头反应',
              castNames: ['林雾', '周沉'],
              visualDisabledNames: ['周沉'],
              cinemaSpecs: { cameraId: 'sony_venice_2', lensId: '85mm', apertureId: 'f/1.4', lightingId: 'sodium_rain', dopMotionId: 'static' },
            },
          ],
        }),
      };
    },
  });

  assert.equal(compileRes.ok, true);
  assert.equal(compileRes.repaired, true);
  assert.equal(compileRes.check.pass, true);
  assert.equal(compileRes.check.dialogueCoverageRate, 1);
  assert.equal(compileRes.skippedLockedCount, 1);
  // Locked hero shot & scene 2 shot both preserved intact!
  assert.ok(state.episodes[0].shots.some((s) => s.id === 'shot_locked_hero'));
  assert.ok(state.episodes[0].shots.some((s) => s.id === 'shot_sc2_untouched'));

  // Zero silent degradation when AI brain fails: scene marked failed & existing shots preserved!
  const beforeCount = state.episodes[0].shots.length;
  const failRes = await compileEpisodeStoryboard({
    state,
    ep: state.episodes[0],
    sceneIds: [sc2Id],
    brain: 'auto',
    brainRunner: async () => ({ ok: false, error: 'simulated upstream 503' }),
  });
  assert.equal(failRes.ok, false);
  assert.equal(failRes.failedScenes.length, 1);
  assert.equal(state.episodes[0].scenes[1].shotStatus, 'failed');
  assert.equal(state.episodes[0].shots.length, beforeCount);
});

test('assetReferenceResolver prefers scene-selected outfit image and skips visualDisabledAssetIds', () => {
  const wsDir = makeTempDir('openstudio-ref-outfit-');
  try {
    const mediaDir = path.join(wsDir, 'media');
    fs.mkdirSync(mediaDir, { recursive: true });
    // Write minimal valid 1x1 PNG buffers for parent vs outfit vs offscreen character
    const png1x1 = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
      'base64'
    );
    fs.writeFileSync(path.join(mediaDir, 'linwu_base.png'), png1x1);
    fs.writeFileSync(path.join(mediaDir, 'linwu_wet.png'), png1x1);
    fs.writeFileSync(path.join(mediaDir, 'zhou_base.png'), png1x1);

    const resolved = resolveNodeAssetReferences({
      node: { id: 'n1', title: '镜1', data: {} },
      episode: {
        id: 'ep_01',
        scenes: [
          {
            id: 'sc_1',
            sceneCode: '1-1',
            characterOutfitMap: { c1: 'outfit_wet' },
          },
        ],
      },
      linkedShot: {
        id: 'sh_1',
        sceneId: 'sc_1',
        castIds: ['c1', 'c2'],
        visualDisabledAssetIds: ['c2'], // c2 is off-screen voiceover!
        visualPrompt: '@林雾 回头听 @周沉 说话',
      },
      assets: [
        {
          id: 'c1',
          kind: 'character',
          name: '林雾',
          visualAnchor: '常服林雾',
          previewUrl: '/media/linwu_base.png',
          outfitVariants: [
            {
              id: 'outfit_wet',
              name: '湿透风衣',
              visualAnchor: '雨夜湿透风衣林雾',
              sceneCodes: ['1-1'],
              previewUrl: '/media/linwu_wet.png',
            },
          ],
        },
        {
          id: 'c2',
          kind: 'character',
          name: '周沉',
          visualAnchor: '冷峻男子',
          previewUrl: '/media/zhou_base.png',
        },
      ],
      prompt: '@林雾 回头',
      workspaceDir: wsDir,
    });

    assert.equal(resolved.referenceImages.length, 1);
    assert.ok(resolved.referenceImages[0].path.endsWith('linwu_wet.png'));
    assert.equal(resolved.matchedAssets.some((a) => a.id === 'c2'), false);
    assert.ok(resolved.anchorText.includes('雨夜湿透风衣林雾'));
  } finally {
    fs.rmSync(wsDir, { recursive: true, force: true });
  }
});

test('Deep alignment: closed-set judge, triggerQuote shot-level state isolation, 180-deg E_SPATIAL & full directorDeck hydration', async () => {
  // 1. Mid-scene triggerQuote isolation: state triggered mid-scene MUST NOT leak onto earlier shot!
  const scene = {
    id: 'sc_rain',
    sceneNumber: 1,
    sceneCode: '1-1',
    location: '雾港码头',
    intExt: '外',
    timeOfDay: '夜',
    body: '林雾干燥站在灯下。\n林雾：现在还安全。\n突然暴雨倾盆浇透了她的肩膀。\n林雾：快上船！',
    dialogues: [
      { id: 'D1', speaker: '林雾', voiceKind: 'on_screen', text: '现在还安全。', charOffset: 10 },
      { id: 'D2', speaker: '林雾', voiceKind: 'on_screen', text: '快上船！', charOffset: 37 },
    ],
  };
  const assets = [
    {
      id: 'c1',
      kind: 'character',
      name: '林雾',
      visualAnchor: '黑风衣女侦探',
      stateTimeline: [
        {
          id: 'st_wet',
          episodeIndex: 1,
          sceneIndex: 1,
          sceneCode: '1-1',
          operation: 'set',
          scope: 'persistent',
          durability: 'short_term',
          category: 'weather_wet',
          stateLabel: '雨湿状态',
          appearance: '双肩湿透发丝贴肤',
          triggerQuote: '突然暴雨倾盆浇透了她的肩膀',
        },
      ],
      appearances: [{ episodeId: 'ep_01', sceneId: 'sc_rain', sceneCode: '1-1', activeStateIds: ['st_wet'] }],
    },
  ];
  const beforeRain = resolveShotActiveStates({
    scene,
    epIndex: 1,
    assets,
    shot: { id: 'sh1', castIds: ['c1'], dialogueIds: ['D1'], dialogue: '现在还安全。' },
  });
  const afterRain = resolveShotActiveStates({
    scene,
    epIndex: 1,
    assets,
    shot: { id: 'sh2', castIds: ['c1'], dialogueIds: ['D2'], dialogue: '快上船！' },
  });
  assert.equal(beforeRain.length, 0);
  assert.equal(afterRain.length, 1);
  assert.equal(afterRain[0].stateLabel, '雨湿状态');

  // 2. Deterministic 180-degree axis flip check (E_SPATIAL)
  const spatialIssues = checkSceneSpatialContinuity({
    assets,
    shots: [
      { id: 'a1', framing: '近景', cameraMove: '固定', visualPrompt: '@林雾 居画左凝视远方' },
      { id: 'a2', framing: '近景', cameraMove: '固定', visualPrompt: '@林雾 居画右突然开口' },
      { id: 'a3', framing: '全景', cameraMove: '环绕', visualPrompt: '@林雾 居画左转身离开' },
    ],
  });
  assert.equal(spatialIssues.length, 1);
  assert.equal(spatialIssues[0].shotId, 'a2');
  assert.equal(spatialIssues[0].code, 'E_SPATIAL');

  // 3. Full directorDeck hydration on compiled shots
  const st = {
    project: { id: 'p3', title: '雨夜', aspectRatio: '9:16', activeEpisodeId: 'ep_01' },
    bible: { visualBible: '冷雨夜' },
    providers: { defaultVideoModel: 'Seedance 2.6 Pro' },
    assets,
    episodes: [
      {
        id: 'ep_01',
        code: 'EP01',
        title: '第1集',
        scriptMd: `1-1 外 雾港码头 夜\n${scene.body}`,
        shots: [],
        canvasNodes: [],
        canvasEdges: [],
      },
    ],
  };
  const sb = await compileEpisodeStoryboard({ state: st, ep: st.episodes[0], brain: 'offline' });
  assert.equal(sb.ok, true);
  const dialogueShot = st.episodes[0].shots.find((s) => s.dialogue.includes('快上船'));
  assert.ok(dialogueShot?.directorDeck);
  assert.ok(dialogueShot.directorDeck.ingredients.length >= 1);
  assert.ok(dialogueShot.directorDeck.blocking.markers.length >= 1);
  assert.ok(dialogueShot.directorDeck.subCuts.length >= 1);
});

test('MCP COMMAND_CATALOG registers all 6 new Compiler 2.0 tools (57 total)', () => {
  const names = new Set(COMMAND_CATALOG.map((c) => c.name));
  for (const required of [
    'asset_compile_preview',
    'asset_compile_apply',
    'asset_merge_entities',
    'storyboard_compile_episode',
    'storyboard_compile_scene',
    'storyboard_audit_episode',
  ]) {
    assert.ok(names.has(required), `Missing MCP tool: ${required}`);
  }
  assert.ok(COMMAND_CATALOG.length >= 57);
});

test('Canvas Pro: Sandbox media pipeline (image/video/audio) & topological downstream/group DAG run', async () => {
  const wsBase = fs.mkdtempSync(path.join(os.tmpdir(), 'sandbox-base-'));
  const wsDir = path.join(wsBase, 'proj_sandbox');
  fs.mkdirSync(wsDir, { recursive: true });
  try {
    const baseProject = { id: 'proj_sandbox', title: '沙盒测试', aspectRatio: '16:9', workspaceDir: wsDir };
    const imgNode = { id: 'n_img', type: 'image', title: '开场关键帧', groupId: 'grp_1', status: 'idle', ownership: 'user_edited', data: { prompt: '雾港雨夜码头' } };
    const vidNode = { id: 'n_vid', type: 'video', title: '动态镜头', groupId: 'grp_1', status: 'idle', ownership: 'user_edited', data: { prompt: '缓推镜头', durationSec: 2 } };
    const audNode = { id: 'n_aud', type: 'audio', title: '环境音', groupId: 'grp_1', status: 'idle', ownership: 'user_edited', data: { prompt: '雨夜海浪声', durationSec: 2 } };
    const lockedNode = { id: 'n_lock', type: 'image', title: '已定稿节点', groupId: 'grp_1', status: 'done', ownership: 'locked', data: { prompt: '别动' } };
    const unrelatedNode = { id: 'n_other', type: 'image', title: '无关节点', status: 'idle', ownership: 'user_edited', data: { prompt: '其他' } };

    // 1. Without sandboxMode & without API key -> strictly refuses fake success!
    const blocked = await executeMediaNode({
      node: imgNode,
      project: { ...baseProject, sandboxMode: false },
      workspaceDir: wsDir,
      workspacesBase: wsBase,
    });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.needsProviderConfig, true);

    // 2. With sandboxMode=true -> generates real SVG image, playable MP4 video, and PCM WAV audio on disk
    const sandProject = { ...baseProject, sandboxMode: true };
    const rImg = await executeMediaNode({ node: imgNode, project: sandProject, workspaceDir: wsDir, workspacesBase: wsBase });
    assert.equal(rImg.ok, true);
    assert.equal(rImg.sandbox, true);
    assert.ok(rImg.previewUrl && rImg.previewUrl.startsWith('/media/'));
    assert.ok(fs.existsSync(rImg.filePath));

    const rVid = await executeMediaNode({ node: vidNode, project: sandProject, workspaceDir: wsDir, workspacesBase: wsBase });
    assert.equal(rVid.ok, true);
    assert.ok(rVid.previewUrl && rVid.previewUrl.startsWith('/media/'));
    assert.ok(fs.existsSync(rVid.filePath));

    const rAud = await executeMediaNode({ node: audNode, project: sandProject, workspaceDir: wsDir, workspacesBase: wsBase });
    assert.equal(rAud.ok, true);
    assert.ok(rAud.previewUrl && rAud.previewUrl.endsWith('.wav'));
    assert.ok(fs.existsSync(rAud.filePath));

    // 3. Downstream DAG run executes n_img -> n_vid -> n_aud in topological order, skipping locked & unrelated!
    const ep = {
      id: 'ep01',
      code: 'EP01',
      shots: [],
      canvasNodes: [vidNode, audNode, imgNode, lockedNode, unrelatedNode],
      canvasEdges: [
        { id: 'e1', from: 'n_img', to: 'n_vid', targetHandle: 'first_frame' },
        { id: 'e2', from: 'n_vid', to: 'n_aud' },
        { id: 'e3', from: 'n_vid', to: 'n_lock' },
      ],
    };
    const executedOrder = [];
    const runDown = await executeCommand(
      'canvas_run_node',
      { downstreamOf: 'n_img' },
      {
        state: { project: sandProject, assets: [], episodes: [ep] },
        getActiveEpisode: () => ep,
        workspaceDir: wsDir,
        workspacesBase: wsBase,
        executeMediaNode: async ({ node }) => {
          executedOrder.push(node.id);
          return { ok: true, mediaUrl: `/media/${node.id}.png`, model: 'mock' };
        },
      }
    );
    assert.equal(runDown.ok, true);
    assert.deepEqual(executedOrder, ['n_img', 'n_vid', 'n_aud']);

    // 4. Group run executes only grp_1 unlocked members in topological order
    const grpOrder = [];
    const runGrp = await executeCommand(
      'canvas_run_node',
      { groupId: 'grp_1' },
      {
        state: { project: sandProject, assets: [], episodes: [ep] },
        getActiveEpisode: () => ep,
        workspaceDir: wsDir,
        workspacesBase: wsBase,
        executeMediaNode: async ({ node }) => {
          grpOrder.push(node.id);
          return { ok: true, mediaUrl: `/media/${node.id}.png`, model: 'mock' };
        },
      }
    );
    assert.equal(runGrp.ok, true);
    assert.deepEqual(grpOrder, ['n_img', 'n_vid', 'n_aud']);
  } finally {
    fs.rmSync(wsBase, { recursive: true, force: true });
  }
});

test('assetReferenceResolver lets shot.selectedOutfitByAssetId override scene default outfit', () => {
  const wsDir = makeTempDir('openstudio-ref-shot-override-');
  try {
    const mediaDir = path.join(wsDir, 'media');
    fs.mkdirSync(mediaDir, { recursive: true });
    const png1x1 = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
      'base64'
    );
    fs.writeFileSync(path.join(mediaDir, 'linwu_base.png'), png1x1);
    fs.writeFileSync(path.join(mediaDir, 'linwu_wet.png'), png1x1);
    fs.writeFileSync(path.join(mediaDir, 'linwu_battle.png'), png1x1);

    const resolved = resolveNodeAssetReferences({
      node: { id: 'n2', title: '镜2', data: {} },
      episode: {
        id: 'ep_01',
        scenes: [
          {
            id: 'sc_1',
            sceneCode: '1-1',
            characterOutfitMap: { c1: 'outfit_wet' },
          },
        ],
      },
      linkedShot: {
        id: 'sh_2',
        sceneId: 'sc_1',
        castIds: ['c1'],
        selectedOutfitByAssetId: { c1: 'outfit_battle' },
        visualPrompt: '@林雾 持枪对峙',
      },
      assets: [
        {
          id: 'c1',
          kind: 'character',
          name: '林雾',
          visualAnchor: '常服林雾',
          previewUrl: '/media/linwu_base.png',
          outfitVariants: [
            {
              id: 'outfit_wet',
              name: '湿透风衣',
              visualAnchor: '雨夜湿透风衣林雾',
              sceneCodes: ['1-1'],
              imageUrl: '/media/linwu_wet.png',
            },
            {
              id: 'outfit_battle',
              name: '战损风衣',
              visualAnchor: '战损沾泥黑色长风衣林雾',
              sceneCodes: ['1-1'],
              imageUrl: '/media/linwu_battle.png',
            },
          ],
        },
      ],
      prompt: '@林雾 持枪对峙',
      workspaceDir: wsDir,
    });

    assert.equal(resolved.referenceImages.length, 1);
    assert.ok(resolved.referenceImages[0].path.endsWith('linwu_battle.png'));
    assert.ok(resolved.anchorText.includes('战损沾泥黑色长风衣林雾'));
  } finally {
    fs.rmSync(wsDir, { recursive: true, force: true });
  }
});

test('Film Core Sprint A+B: 8-Color Stripboard Routing, Per-Shot Circuit Breaker & Bidirectional NLE Diff', () => {
  // 1. 8-Color Stripboard Routing Board & Call Sheet
  const episodes = [
    {
      id: 'ep_01',
      code: 'EP01',
      scenes: [
        {
          id: 'sc_1',
          sceneCode: '1-1',
          location: '古装酒楼大堂',
          intExt: '内',
          timeOfDay: '夜',
          body: '白棚内摆苹果箱走位，主角穿黑风衣挥剑搏斗，窗外雷声大作。',
          cast: ['林雾'],
          props: ['青铜剑'],
          vfx: '白棚换景重打光',
          sound: '雷声与剑鸣',
          scriptDirty: true,
        },
        {
          id: 'sc_2',
          sceneCode: '1-2',
          location: '横店城墙',
          intExt: '外',
          timeOfDay: '夜',
          body: '横店实景扩景并去威亚，主角飞身跃起。',
          cast: ['林雾'],
          props: [],
          vfx: '实景延伸去威亚',
          sound: '风声',
        },
      ],
      shots: [
        { id: 'sh_1', code: 'S01·01', sceneId: 'sc_1', scene: '1-1', title: '开场持剑', durationSec: 4, ownership: 'locked', model: 'kling-video-o1', costUsd: 0.8 },
        { id: 'sh_2', code: 'S01·02', sceneId: 'sc_1', scene: '1-1', title: '白棚搏斗', durationSec: 5, ownership: 'user_edited', model: 'kling-video-o1', costUsd: 1.0 },
        { id: 'sh_3', code: 'S01·03', sceneId: 'sc_2', scene: '1-2', title: '城墙跃起', durationSec: 6, ownership: 'agent_draft', model: 'doubao-seedance-2-6-pro', costUsd: 1.5 },
      ],
      canvasNodes: [],
    },
  ];
  const routing = buildSceneRoutingBoard(episodes, []);
  assert.equal(routing.routes.length, 2);
  assert.equal(routing.routes[0].productionMode, 'white_stage_hybrid');
  assert.equal(routing.routes[1].productionMode, 'set_extension');
  assert.equal(routing.summary.dirtySceneCount, 1);
  const el8 = extractScene8ColorElements(episodes[0].scenes[0], []);
  assert.ok(el8.wardrobe.length >= 1);
  assert.ok(el8.stunts.length >= 1);
  const callSheet = buildCallSheetMarkdown({ title: '测试剧组' }, routing);
  assert.ok(callSheet.includes('白棚混制'));
  assert.ok(callSheet.includes('飞页修订'));

  // 1b. Breakdown-only episode MUST preserve manual productionMode override
  const bdOnlyRouting = buildSceneRoutingBoard([
    {
      id: 'ep_bd',
      code: 'EP01',
      breakdown: [
        { id: 'bd_1', sceneCode: 'SC-01', heading: '白棚大堂', productionMode: 'green_screen_hybrid', cast: ['林雾'], props: [] },
      ],
      shots: [],
    },
  ]);
  assert.equal(bdOnlyRouting.routes[0].productionMode, 'green_screen_hybrid');
  assert.equal(bdOnlyRouting.summary.counts.green_screen_hybrid, 1);

  // 2. Per-Shot Reroll Circuit Breaker
  const heavyShot = {
    id: 'sh_heavy',
    code: 'S01·09',
    title: '反复抽卡镜头',
    durationSec: 5,
    costUsd: 3.4,
    directorDeck: { takes: [{}, {}, {}, {}, {}] },
  };
  const breaker = checkShotCircuitBreaker(heavyShot, episodes[0], { maxRerollsPerShot: 5, maxCostPerShotUsd: 3.0 });
  assert.equal(breaker.tripped, true);
  assert.ok(breaker.reason.includes('单镜算力熔断'));
  const budget = summarizeEpisodeBudget({ shots: [heavyShot], canvasNodes: [] }, { maxRerollsPerShot: 5, maxCostPerShotUsd: 3.0 });
  assert.equal(budget.trippedShotCount, 1);

  // 3. Bidirectional NLE Roundtrip Diff (1 locked unchanged, 1 duration extended +2s/+48f, 1 removed/cut saving cost, 1 added)
  const incomingCut = [
    { id: 'inc_1', code: 'S01·01', title: '开场持剑', durationSec: 4, plateMeta: { fps: 24 } },
    { id: 'inc_2', code: 'S01·02', title: '白棚搏斗', durationSec: 7, plateMeta: { fps: 24 } },
    { id: 'inc_4', code: 'S01·04', title: '新增特写补拍', durationSec: 3, productionMode: 'live_plate', plateMeta: { fps: 24 } },
  ];
  const diff = diffNleTimelineAgainstEpisode(episodes[0].shots, incomingCut);
  assert.equal(diff.summary.unchangedCount, 1);
  assert.equal(diff.summary.lockedProtectedCount, 1);
  assert.equal(diff.summary.durationChangedCount, 1);
  assert.equal(diff.durationChanged[0].deltaFrames, 48);
  assert.equal(diff.summary.removedCount, 1);
  assert.equal(diff.removed[0].shotId, 'sh_3');
  assert.ok(diff.summary.estimatedSavedCostUsd > 0);
  assert.equal(diff.summary.addedCount, 1);

  // Apply diff non-destructively
  const applied = applyNleTimelineDiff(episodes[0], { shots: incomingCut }, { removeCutShots: false });
  assert.deepEqual(applied.cancelledShotIds, ['sh_3']);
  const lockedAfter = episodes[0].shots.find((s) => s.id === 'sh_1');
  assert.equal(lockedAfter.ownership, 'locked');
  assert.equal(lockedAfter.dirtyReason, undefined);
  const extendedAfter = episodes[0].shots.find((s) => s.id === 'sh_2');
  assert.equal(extendedAfter.durationSec, 7);
  assert.ok(extendedAfter.dirtyReason.includes('+48f'));
  const cutAfter = episodes[0].shots.find((s) => s.id === 'sh_3');
  assert.equal(cutAfter.cutFromEdit, true);
  assert.equal(episodes[0].shots.some((s) => s.code === 'S01·04'), true);
});

test('Sprint C: promoteConceptCardToAsset converts approved concept card into formal AssetCard idempotently', () => {
  const st = { project: { title: '大漠风云' }, bible: {}, assets: [] };
  const card = addConceptCard(st, {
    category: 'character',
    title: '冷面剑客·沈孤舟',
    imageUrl: '/media/shen.png',
    note: '玄色斗篷，断眉疤痕，冷青轮廓光',
    timeOfDay: '夜',
  });
  const p1 = promoteConceptCardToAsset(st, card.id);
  assert.equal(p1.created, true);
  assert.equal(p1.asset.kind, 'character');
  assert.equal(p1.asset.previewUrl, '/media/shen.png');
  assert.equal(p1.card.status, 'approved');
  assert.equal(p1.card.promotedAssetId, p1.asset.id);
  assert.equal(st.assets.length, 1);

  // Promoting a second time updates idempotently without duplicating asset!
  const p2 = promoteConceptCardToAsset(st, card.id);
  assert.equal(p2.created, false);
  assert.equal(st.assets.length, 1);
});

test('Sprint D: .cube 3D Show LUT, RGBA PNG forensic watermark, 48k/24b WAV stems, Camera Dispatch HTML, Blender Beta script & LAN watermark', async () => {
  // 1. Parse valid 2x2x2 warm-shift .cube 3D LUT & verify trilinear RGB transform
  const cubeText = [
    'TITLE "TealAmber Show LUT"',
    'LUT_3D_SIZE 2',
    'DOMAIN_MIN 0.0 0.0 0.0',
    'DOMAIN_MAX 1.0 1.0 1.0',
    '0.0 0.0 0.0',
    '1.0 0.0 0.0',
    '0.0 0.85 0.0',
    '1.0 0.85 0.0',
    '0.0 0.0 0.65',
    '1.0 0.0 0.65',
    '0.0 0.85 0.65',
    '1.0 0.85 0.65',
  ].join('\n');
  const lut = parseCubeLut(cubeText);
  assert.equal(lut.ok, true);
  assert.equal(lut.title, 'TealAmber Show LUT');
  assert.equal(lut.size, 2);
  const shifted = applyCubeLutRgb(lut, 0.5, 0.5, 0.5);
  assert.deepEqual(shifted, [0.5, 0.425, 0.325]);

  // Reject malformed .cube LUT cleanly
  const badLut = parseCubeLut('LUT_3D_SIZE 4\n0 0 0\n');
  assert.equal(badLut.ok, false);

  // 2. Pure-Node RGBA PNG forensic watermark + FFmpeg post-pass filtergraph plan
  const wmPng = renderWatermarkPngBuffer('DIRECTOR SCREENER | EP01');
  assert.equal(wmPng.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(wmPng[25], 6); // PNG color type 6 = RGBA
  const plan = buildFfmpegPostPassPlan({
    hasLut: true,
    lutFileName: 'show.cube',
    hasWatermark: true,
    watermarkInputIdx: 1,
    shouldBurnSrt: true,
    localSrtName: 'subs.srt',
  });
  assert.equal(plan.requiresReencode, true);
  assert.equal(plan.finalVideoMap, '[v_sub]');
  assert.ok(plan.videoFilters.some((f) => f.includes('lut3d=file=show.cube')));
  assert.ok(plan.videoFilters.some((f) => f.includes('overlay=x=(W-w)/2')));
  assert.ok(plan.videoFilters.some((f) => f.includes('subtitles=subs.srt')));

  // 3. 4-Track 48kHz / 24-bit PCM WAV Audio Stems + FullMix
  const tmpDir = makeTempDir('openstudio-sprintd-');
  const project = {
    id: 'proj_sprintd',
    title: '夜雨回声',
    aspectRatio: '2.39:1',
    showLutName: 'TealAmber.cube',
  };
  const episode = {
    id: 'ep_1',
    code: 'EP01',
    title: '暴雨码头',
    shots: [
      {
        id: 'sh_1',
        code: 'S01·01',
        title: '码头全景雨夜',
        lens: '35mm',
        framing: '全景',
        cameraMove: '缓慢推轨',
        durationSec: 4,
        productionMode: 'live_vfx_ext',
        greenScreen: true,
        speaker: '林雾',
        dialogue: '这班渡轮不该在三点靠岸。',
        prompt: 'Anamorphic rain-slicked pier at night, green screen sky extension.',
        previz: { cameraX: 50, cameraY: 85, targetX: 50, targetY: 32, actors: [{ label: '林雾', x: 48, y: 36, color: '#38bdf8' }] },
      },
      {
        id: 'sh_2',
        code: 'S01·02',
        title: '特写证物箱',
        lens: '85mm',
        framing: '特写',
        cameraMove: '固定',
        durationSec: 2,
        productionMode: 'pure_live',
        prompt: '85mm macro close-up on wet metal case.',
      },
    ],
    audioClips: [],
    canvasNodes: [],
  };

  try {
    const stemsRes = await exportAudioStemsWav({ episode, workspaceDir: tmpDir });
    assert.equal(stemsRes.ok, true);
    assert.equal(stemsRes.sampleRate, 48000);
    assert.equal(stemsRes.bitDepth, 24);
    assert.equal(stemsRes.stems.length, 5);
    assert.ok(fs.existsSync(stemsRes.manifestPath));
    for (const s of stemsRes.stems) {
      assert.ok(fs.existsSync(s.filePath), `Missing stem ${s.fileName}`);
      const wav = fs.readFileSync(s.filePath);
      assert.equal(wav.subarray(0, 4).toString('ascii'), 'RIFF');
      assert.equal(wav.subarray(8, 12).toString('ascii'), 'WAVE');
      assert.equal(wav.readUInt16LE(20), 1); // PCM
      assert.equal(wav.readUInt16LE(22), 2); // Stereo
      assert.equal(wav.readUInt32LE(24), 48000); // 48kHz
      assert.equal(wav.readUInt32LE(28), 288000); // ByteRate = 48000 * 2 * 3
      assert.equal(wav.readUInt16LE(32), 6); // BlockAlign
      assert.equal(wav.readUInt16LE(34), 24); // 24-bit
      assert.equal(wav.readUInt32LE(40), 6 * 48000 * 6); // 6s * 48000 * 6 bytes
    }

    // 4. On-Set Camera Dispatch Pack (HTML + 2D Blocking SVG)
    const dispatch = exportCameraDispatchPack({ project, episode, workspaceDir: tmpDir });
    assert.equal(dispatch.ok, true);
    assert.equal(dispatch.shotCount, 2);
    const html = fs.readFileSync(dispatch.filePath, 'utf8');
    assert.ok(html.includes('<svg'));
    assert.ok(html.includes('GREEN / BLUE SCREEN CYC'));
    assert.ok(html.includes('CAM 35mm'));
    assert.ok(html.includes('CAM 85mm'));
    assert.ok(html.includes('TealAmber.cube'));
    assert.ok(html.includes('@media print'));

    // 5. Blender 4.x Camera Script (Beta)
    const blender = exportBlenderCameraScript({ project, episode, workspaceDir: tmpDir });
    assert.equal(blender.ok, true);
    assert.equal(blender.beta, true);
    const py = fs.readFileSync(blender.filePath, 'utf8');
    assert.ok(py.includes('import bpy'));
    assert.ok(py.includes('[BETA]'));
    assert.ok(py.includes('OpenStudio_EP01_Cameras'));
    assert.ok(py.includes('"lens_mm": 35'));
    assert.ok(py.includes('"lens_mm": 85'));
    assert.ok(py.includes('scene.timeline_markers.new'));

    // 6. LAN Review Dynamic Forensic Watermark
    const sessOn = createLanReviewSession({
      projectId: 'proj_sprintd',
      projectTitle: '夜雨回声',
      episodeId: 'ep_1',
      episodeCode: 'EP01',
      port: 4799,
      watermarkEnabled: true,
      watermarkLabel: '制片终审',
    });
    const htmlOn = renderLanReviewHtml(sessOn);
    assert.ok(htmlOn.includes('id="wmLayer"'));
    assert.ok(htmlOn.includes('const WM_ENABLED = true;'));
    assert.ok(htmlOn.includes('updateForensicWatermark'));
    assert.ok(htmlOn.includes('制片终审'));

    const sessOff = createLanReviewSession({
      projectId: 'proj_sprintd',
      projectTitle: '夜雨回声',
      episodeId: 'ep_1',
      episodeCode: 'EP01',
      port: 4799,
      watermarkEnabled: false,
    });
    const htmlOff = renderLanReviewHtml(sessOff);
    assert.ok(htmlOff.includes('const WM_ENABLED = false;'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
