import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getMaxReferenceImagesForModel,
  resolveSmartModelRoute,
} from '../server/smartRouter.mjs';
import {
  estimateShotCost,
  summarizeEpisodeBudget,
  markDependentShotsDirty,
} from '../server/costTracker.mjs';
import { buildVideoGenerationPayload, signKlingJwtToken } from '../server/mediaProvider.mjs';
import {
  resolveCharacterVoiceBinding,
  probeLocalOnboardingEnv,
} from '../server/lipsyncProvider.mjs';
import {
  BUILTIN_SKILL_PACKS,
  SKILL_PACK_SCHEMA,
  exportSkillPack,
  validateAndNormalizeSkillPack,
  mergeSkillsIntoList,
} from '../server/skillPackService.mjs';
import { resolveMediaBinary } from '../server/ffmpegBinary.mjs';
import { createBatchJobQueue } from '../server/jobQueue.mjs';
import { VISUAL_STYLE_PRESETS, findStylePreset } from '../server/stylePresets.mjs';
import { splitNovelDeterministically } from '../server/novelSplitter.mjs';

describe('2026 Smart Shot Router (server/smartRouter.mjs)', () => {
  it('returns model-aware reference limits up to 12 for Seedance 2.x and 10 for Kling 4.0', () => {
    assert.equal(getMaxReferenceImagesForModel('doubao-seedance-2-6-pro'), 12);
    assert.equal(getMaxReferenceImagesForModel('doubao-seedance-2-0-pro'), 12);
    assert.equal(getMaxReferenceImagesForModel('doubao-seedream-5-0'), 10);
    assert.equal(getMaxReferenceImagesForModel('kling-v4-pro'), 10);
    assert.equal(getMaxReferenceImagesForModel('kling-v3-pro'), 6);
    assert.equal(getMaxReferenceImagesForModel('unknown-legacy-model'), 4);
  });

  it('routes dialogue closeup / lipSync shots to Veo 3.1 GA', () => {
    const route = resolveSmartModelRoute({
      framing: '特写',
      dialogue: '你早就知道真相，对不对？',
      lipSync: true,
      durationSec: 5,
    });
    assert.equal(route.recommendedModel, 'veo-3.1-generate-001');
    assert.equal(route.supportsNativeAudio, true);
    assert.equal(route.needsLipSync, true);
  });

  it('routes high-action shots to Kling 4.0 Pro', () => {
    const route = resolveSmartModelRoute({
      framing: '全景',
      cameraMove: 'FPV 高速穿越跟拍',
      visualPrompt: '雨夜屋顶追逐打斗',
      durationSec: 6,
    });
    assert.equal(route.recommendedModel, 'kling-v4-pro');
  });

  it('routes draft budget mode to low-cost Flash / Turbo tiers', () => {
    const route = resolveSmartModelRoute(
      { framing: '中景', visualPrompt: '咖啡馆对话', durationSec: 5 },
      { budgetMode: 'draft' }
    );
    assert.equal(route.recommendedModel, 'doubao-seedance-2-0-fast');
    assert.equal(route.tier, 'draft');
    assert.ok(route.estimatedCostUsd <= 0.5);
  });

  it('routes local zero-cost mode to ComfyUI LTX-2.5 with $0 cost', () => {
    const route = resolveSmartModelRoute({ durationSec: 5 }, { preferLocal: true });
    assert.equal(route.recommendedModel, 'comfyui-ltx-2.5');
    assert.equal(route.estimatedCostUsd, 0);
  });
});

describe('2026 Video Payload Builder & Kling JWT (server/mediaProvider.mjs)', () => {
  it('uses explicit endFrameBase64 without hijacking referenceImages[1] and sets native audio + multi-shot', () => {
    const payload = buildVideoGenerationPayload({
      chCfg: { provider: 'kling_compat' },
      usedModel: 'kling-v3-pro',
      ctx: {
        prompt: 'Cyberpunk rain chase',
        durationSec: 6,
        aspectRatio: '16:9',
        referenceImageBase64: 'data:image/png;base64,FIRST',
        referenceImages: [
          { dataUrl: 'data:image/png;base64,REF1' },
          { dataUrl: 'data:image/png;base64,REF2' },
        ],
        endFrameBase64: 'data:image/png;base64,EXPLICIT_END',
        generateAudio: true,
        multiShotCount: 3,
      },
    });
    assert.equal(payload.image_tail, 'data:image/png;base64,EXPLICIT_END');
    assert.equal(payload.last_frame_image, 'data:image/png;base64,EXPLICIT_END');
    assert.equal(payload.generate_audio, true);
    assert.equal(payload.with_audio, true);
    assert.equal(payload.sound, 'on');
    assert.equal(payload.multi_shot, true);
    assert.equal(payload.shot_count, 3);
    assert.deepEqual(payload.reference_images, ['data:image/png;base64,REF1', 'data:image/png;base64,REF2']);
  });

  it('does not set image_tail when endFrameBase64 is absent even if multiple referenceImages exist', () => {
    const payload = buildVideoGenerationPayload({
      chCfg: { provider: 'kling_compat' },
      usedModel: 'kling-v3-pro',
      ctx: {
        prompt: 'Two characters talking',
        referenceImages: [
          { dataUrl: 'data:image/png;base64,CHAR_A' },
          { dataUrl: 'data:image/png;base64,CHAR_B' },
        ],
      },
    });
    assert.equal(payload.image_tail, undefined);
    assert.equal(payload.reference_images.length, 2);
  });

  it('builds Volcengine Ark Seedance native content[] payload for first/last frame vs reference_image modes', () => {
    const firstLast = buildVideoGenerationPayload({
      chCfg: { provider: 'volc_ark' },
      usedModel: 'doubao-seedance-2-6-pro',
      ctx: {
        prompt: '雨夜霓虹街景推镜',
        durationSec: 5,
        aspectRatio: '9:16',
        referenceImageBase64: 'data:image/png;base64,FIRST',
        endFrameBase64: 'data:image/png;base64,LAST',
        generateAudio: true,
      },
    });
    assert.equal(firstLast.model, 'doubao-seedance-2-6-pro');
    assert.equal(firstLast.ratio, '9:16');
    assert.equal(firstLast.generate_audio, true);
    assert.equal(firstLast.watermark, false);
    assert.ok(Array.isArray(firstLast.content));
    assert.equal(firstLast.content.find((c) => c.role === 'first_frame')?.image_url?.url, 'data:image/png;base64,FIRST');
    assert.equal(firstLast.content.find((c) => c.role === 'last_frame')?.image_url?.url, 'data:image/png;base64,LAST');
    assert.equal(firstLast.content.filter((c) => c.role === 'reference_image').length, 0);

    const multiRef = buildVideoGenerationPayload({
      chCfg: { provider: 'volc_ark' },
      usedModel: 'doubao-seedance-2-6-pro',
      ctx: {
        prompt: '角色同框对话',
        referenceImages: [
          { dataUrl: 'data:image/png;base64,C1' },
          { dataUrl: 'data:image/png;base64,C2' },
        ],
      },
    });
    assert.equal(multiRef.content.filter((c) => c.role === 'reference_image').length, 2);
    assert.equal(multiRef.content.filter((c) => c.role === 'first_frame').length, 0);
  });

  it('builds Google Veo native instances[]/parameters payload without unsupported generateAudio', () => {
    const payload = buildVideoGenerationPayload({
      chCfg: { provider: 'veo' },
      usedModel: 'veo-3.1-generate-001',
      ctx: {
        prompt: 'Cinematic sunrise over mountains',
        durationSec: 8,
        aspectRatio: '16:9',
        referenceImageBase64: 'data:image/png;base64,STARTIMG',
        endFrameBase64: 'data:image/jpeg;base64,ENDIMG',
        generateAudio: true,
      },
    });
    assert.equal(payload.instances.length, 1);
    assert.equal(payload.instances[0].prompt, 'Cinematic sunrise over mountains');
    assert.equal(payload.instances[0].image.bytesBase64Encoded, 'STARTIMG');
    assert.equal(payload.instances[0].lastFrame.bytesBase64Encoded, 'ENDIMG');
    assert.equal(payload.parameters.aspectRatio, '16:9');
    assert.equal(payload.parameters.durationSeconds, 8);
    assert.equal(payload.parameters.generateAudio, undefined);
  });

  it('signs valid HS256 JWT token for Kling AccessKey:SecretKey credentials', () => {
    const token = signKlingJwtToken('ak_test_123', 'sk_secret_456', 1700000000);
    const parts = token.split('.');
    assert.equal(parts.length, 3);
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    const body = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    assert.equal(header.alg, 'HS256');
    assert.equal(header.typ, 'JWT');
    assert.equal(body.iss, 'ak_test_123');
    assert.equal(body.nbf, 1700000000 - 5);
    assert.equal(body.exp, 1700000000 + 1800);
  });
});

describe('Cost Tracker & Asset Dirty Propagation (server/costTracker.mjs)', () => {
  it('summarizes actual spend, reroll waste, and remaining estimates accurately', () => {
    const ep = {
      budgetCapUsd: 10,
      shots: [
        { id: 's1', code: 'S01', title: '开场', model: 'doubao-seedance-2-0-pro', durationSec: 5, mediaType: 'video', previewUrl: '/media/s1.mp4', costUsd: 1.1 },
        { id: 's2', code: 'S02', title: '对白', model: 'veo-3.1-generate-001', durationSec: 5, mediaType: 'image', previewUrl: '/media/s2.png', lipSync: true },
      ],
      canvasNodes: [
        {
          id: 'n1',
          refId: 's1',
          data: {
            activeTakeIndex: 1,
            takeHistory: [
              { id: 't1', model: 'doubao-seedance-2-0-pro', costUsd: 1.1 },
              { id: 't2', model: 'doubao-seedance-2-0-pro', costUsd: 1.1 },
            ],
          },
        },
      ],
    };
    const summary = summarizeEpisodeBudget(ep);
    assert.equal(summary.actualSpentUsd, 2.2);
    assert.equal(summary.rerollCostUsd, 1.1);
    assert.ok(summary.estimatedRemainingUsd > 0);
    assert.equal(summary.shotCount, 2);
  });

  it('marks dependent shots dirty across episodes by castIds or @mention without unlocking locked shots', () => {
    const episodes = [
      {
        id: 'ep1',
        shots: [
          { id: 's1', castIds: ['char_1'], visualPrompt: '普通镜头', ownership: 'locked' },
          { id: 's2', castIds: [], visualPrompt: '@林晚 推开雨夜的门', ownership: 'agent_draft' },
          { id: 's3', castIds: [], visualPrompt: '空镜雨滴', ownership: 'agent_draft' },
        ],
      },
    ];
    const res = markDependentShotsDirty(episodes, { id: 'char_1', name: '林晚' });
    assert.deepEqual(res.affectedShotIds, ['s1', 's2']);
    assert.equal(episodes[0].shots[0].ownership, 'locked');
    assert.ok(episodes[0].shots[0].dirtyReason.includes('林晚'));
    assert.equal(episodes[0].shots[2].dirtyReason, undefined);
  });

  it('estimates $0 for local ComfyUI models', () => {
    assert.equal(estimateShotCost({ model: 'comfyui-ltx-2.3', durationSec: 6 }, { stage: 'video' }), 0);
  });
});

describe('Voice Binding, Skill Packs & Local Probe', () => {
  it('resolves character-bound voiceId from assets by speaker name', () => {
    const binding = resolveCharacterVoiceBinding(
      { speaker: '林晚', castIds: [] },
      [{ id: 'a1', kind: 'character', name: '林晚', voiceId: 'female-shaonv', voiceProvider: 'minimax_tts' }]
    );
    assert.equal(binding.voiceId, 'female-shaonv');
    assert.equal(binding.assetId, 'a1');
  });

  it('exports, validates, and merges skill packs cleanly', () => {
    assert.ok(BUILTIN_SKILL_PACKS.length >= 4);
    const exported = exportSkillPack({
      projectTitle: 'Demo',
      skills: [{ id: 's1', name: '轴线规范', content: '# Rule\n- 180 deg' }],
    });
    assert.equal(exported.schema, SKILL_PACK_SCHEMA);
    const validated = validateAndNormalizeSkillPack(exported);
    const merged = mergeSkillsIntoList(
      [{ id: 's0', name: '旧规范', content: 'old' }],
      validated.skills
    );
    assert.equal(merged.added, 1);
    assert.equal(merged.skills.length, 2);
  });

  it('probes local onboarding environment without throwing', async () => {
    const probe = await probeLocalOnboardingEnv({
      comfyuiUrl: 'http://127.0.0.1:19999',
      ollamaUrl: 'http://127.0.0.1:19998',
    });
    assert.equal(typeof probe.ffmpeg.available, 'boolean');
    assert.equal(typeof probe.comfyui.available, 'boolean');
    assert.equal(typeof probe.ollama.available, 'boolean');
  });
});

describe('Bundled FFmpeg Resolver, Batch Job Queue, Style Presets & Novel Splitter', () => {
  it('resolves media binary gracefully to string path or PATH name', () => {
    const ffmpegBin = resolveMediaBinary('ffmpeg');
    const ffprobeBin = resolveMediaBinary('ffprobe');
    assert.equal(typeof ffmpegBin, 'string');
    assert.ok(ffmpegBin.includes('ffmpeg'));
    assert.ok(ffprobeBin.includes('ffprobe'));
  });

  it('runs concurrent batch queue items, tracks failures, and supports retryFailed', async () => {
    const queue = createBatchJobQueue({ concurrency: 2 });
    let failOnce = true;
    const job = queue.enqueue({
      title: '测试并发批次',
      kind: 'image',
      episodeId: 'ep1',
      items: [
        { id: 's1', label: 'S01' },
        { id: 's2', label: 'S02' },
        { id: 's3', label: 'S03' },
      ],
      runner: async (item) => {
        if (item.id === 's2' && failOnce) {
          failOnce = false;
          throw new Error('simulated transient error');
        }
        return { previewUrl: `/media/${item.id}.png` };
      },
    });
    await new Promise((r) => setTimeout(r, 80));
    const snap1 = queue.get(job.id);
    assert.equal(snap1.doneCount, 2);
    assert.equal(snap1.errorCount, 1);
    assert.equal(snap1.status, 'partial');

    queue.retryFailed(job.id, 's2');
    await new Promise((r) => setTimeout(r, 80));
    const snap2 = queue.get(job.id);
    assert.equal(snap2.doneCount, 3);
    assert.equal(snap2.errorCount, 0);
    assert.equal(snap2.status, 'done');
  });

  it('provides curated visual style presets with lookup', () => {
    assert.ok(VISUAL_STYLE_PRESETS.length >= 8);
    const preset = findStylePreset('guoman_thick');
    assert.ok(preset);
    assert.ok(preset.stylePrompt.length > 10);
  });

  it('splits novel prose deterministically into episodes and dialogue-aware shots', () => {
    const result = splitNovelDeterministically({
      sourceText:
        '第一章 雨夜归来\n林晚推开霓虹酒馆的木门，雨滴顺着风衣滑落。\n林晚：“顾沉，你藏了三年的钥匙在哪？”\n顾沉冷笑一声，将一枚铜徽章拍在吧台上。\n\n第二章 地下金库\n两人穿过潮湿的隧道，警报灯突然闪烁。\n顾沉：“没时间了，快走！”',
      episodeCount: 2,
      shotsPerEpisode: 4,
      stylePresetId: 'guoman_thick',
    });
    assert.equal(result.mode, 'deterministic');
    assert.equal(result.episodes.length, 2);
    assert.equal(result.stylePreset?.id, 'guoman_thick');
    assert.equal(result.episodes[0].shots.length, 4);
    assert.ok(result.episodes[0].shots.some((s) => s.dialogue.includes('钥匙')));
    assert.ok(result.episodes[0].scriptMd.length > 10);
  });
});

describe('In-App Update Checker (server/appUpdater.mjs)', async () => {
  const { compareSemver, pickReleaseAssetForPlatform } = await import('../server/appUpdater.mjs');

  it('compares semantic versions accurately', () => {
    assert.equal(compareSemver('0.1.2', '0.1.1'), 1);
    assert.equal(compareSemver('v0.2.0', '0.1.9'), 1);
    assert.equal(compareSemver('0.1.2', 'v0.1.2'), 0);
    assert.equal(compareSemver('0.1.1', '0.1.2'), -1);
    assert.equal(compareSemver('0.2.0-beta.1', '0.2.0'), -1);
  });

  it('picks the exact installer asset for macOS arm64, macOS x64, and Windows x64', () => {
    const assets = [
      { name: 'OpenStudio-0.1.2-macos-arm64.dmg', browser_download_url: 'https://example.com/arm64.dmg', size: 100 },
      { name: 'OpenStudio-0.1.2-macos-x64.dmg', browser_download_url: 'https://example.com/x64.dmg', size: 100 },
      { name: 'OpenStudio_0.1.2_x64-setup.exe', browser_download_url: 'https://example.com/win.exe', size: 100 },
      { name: 'OpenStudio_0.1.2_x64_en-US.msi', browser_download_url: 'https://example.com/win.msi', size: 100 },
    ];
    assert.equal(pickReleaseAssetForPlatform(assets, 'darwin', 'arm64')?.name, 'OpenStudio-0.1.2-macos-arm64.dmg');
    assert.equal(pickReleaseAssetForPlatform(assets, 'darwin', 'x64')?.name, 'OpenStudio-0.1.2-macos-x64.dmg');
    assert.equal(pickReleaseAssetForPlatform(assets, 'win32', 'x64')?.name, 'OpenStudio_0.1.2_x64-setup.exe');
  });
});

describe('Global English Starter Templates (server/templates.mjs)', async () => {
  const { PROJECT_TEMPLATES, buildTemplateSeedData } = await import('../server/templates.mjs');

  it('includes Cyberpunk Noir Trailer (with locked hero shot) and ComfyUI $0 Indie Short', () => {
    assert.ok(PROJECT_TEMPLATES.some((t) => t.id === 'tpl_cyberpunk_noir_en'));
    assert.ok(PROJECT_TEMPLATES.some((t) => t.id === 'tpl_comfyui_indie_en'));

    const noir = buildTemplateSeedData('tpl_cyberpunk_noir_en');
    assert.equal(noir.projectMeta.aspectRatio, '2.39:1');
    assert.ok(noir.episode.shots.some((s) => s.ownership === 'locked'));
    assert.ok(noir.episode.shots.some((s) => s.model === 'veo-3.1-generate-001'));
    assert.ok(noir.episode.shots.some((s) => s.model === 'kling-v4-pro'));

    const local = buildTemplateSeedData('tpl_comfyui_indie_en');
    assert.equal(local.episode.estimatedCostUsd, 0);
    assert.ok(local.episode.shots.every((s) => s.model.startsWith('comfyui-')));

    // Invariant across ALL templates: must include providers, memoryMd, and valid breakdown IDs
    for (const tpl of PROJECT_TEMPLATES) {
      const seed = buildTemplateSeedData(tpl.id);
      assert.equal(typeof seed.memoryMd, 'string', `${tpl.id} missing memoryMd`);
      assert.equal(typeof seed.providers?.defaultVideoModel, 'string', `${tpl.id} missing providers.defaultVideoModel`);
      assert.equal(typeof seed.providers?.budgetCapUsd, 'number', `${tpl.id} missing providers.budgetCapUsd`);
      for (const row of seed.episode.breakdown || []) {
        assert.ok(row.id && row.sceneCode, `${tpl.id} breakdown row missing id/sceneCode`);
      }
    }
  });
});

describe('Live-Action + AI Hybrid Film Workflow (server/hybridPipeline.mjs)', async () => {
  const {
    HYBRID_VFX_OPS,
    triageEpisodeHybridShots,
    compileHybridV2vPrompt,
    buildVfxPullSheet,
    buildShootingList,
    buildDualTrackFcpxml,
    buildOpenTimelineIo,
    parseNleTimelineToShots,
  } = await import('../server/hybridPipeline.mjs');
  const { PROJECT_TEMPLATES, buildTemplateSeedData } = await import('../server/templates.mjs');

  it('exposes 9 industrial VFX ops and routes live_plate ($0) & hybrid_v2v (Aleph / Kling O1)', () => {
    assert.equal(HYBRID_VFX_OPS.length, 9);

    const liveRoute = resolveSmartModelRoute({ productionMode: 'live_plate', durationSec: 5 });
    assert.equal(liveRoute.recommendedModel, 'live-plate-only');
    assert.equal(liveRoute.estimatedCostUsd, 0);

    const relightRoute = resolveSmartModelRoute({
      productionMode: 'hybrid_v2v',
      vfxOp: 'relight',
      durationSec: 5,
    });
    assert.equal(relightRoute.recommendedModel, 'gen4_aleph');

    const bgRoute = resolveSmartModelRoute({
      productionMode: 'hybrid_v2v',
      vfxOp: 'replace_bg',
      durationSec: 5,
    });
    assert.equal(bgRoute.recommendedModel, 'kling-video-o1');
  });

  it('builds Edit-First V2V payloads for Runway Gen-4 Aleph and Kling O1 V2V', () => {
    const aleph = buildVideoGenerationPayload({
      chCfg: { provider: 'runway_aleph' },
      usedModel: 'gen4_aleph',
      ctx: {
        prompt: 'Relight hallway to storm blue-hour',
        sourceVideoUrl: 'https://cdn.example.com/plate_01.mp4',
        aspectRatio: '16:9',
        referenceImages: [{ dataUrl: 'https://cdn.example.com/ref.png' }],
      },
    });
    assert.equal(aleph.model, 'gen4_aleph');
    assert.equal(aleph.videoUri, 'https://cdn.example.com/plate_01.mp4');
    assert.equal(aleph.ratio, '1280:720');
    assert.equal(aleph.references.length, 1);

    const klingV2v = buildVideoGenerationPayload({
      chCfg: { provider: 'kling_compat' },
      usedModel: 'kling-video-o1',
      ctx: {
        prompt: 'Replace green screen with rainy neon rooftop',
        sourceVideoUrl: 'https://cdn.example.com/green_plate.mp4',
        durationSec: 5,
        aspectRatio: '16:9',
        referenceImages: [{ dataUrl: 'https://cdn.example.com/skyline.png' }],
      },
    });
    assert.equal(klingV2v.video_list?.[0]?.video_url, 'https://cdn.example.com/green_plate.mp4');
    assert.equal(klingV2v.video_list?.[0]?.refer_type, 'base');
    assert.equal(klingV2v.image_list?.length, 1);
  });

  it('triages episode shots, compiles Edit-First V2V prompts, and exports Pull Sheet + Shooting List', () => {
    const shots = [
      { id: 's1', code: 'S01·01', title: 'Actor dialogue', framing: '特写', dialogue: '别动', ownership: 'locked' },
      { id: 's2', code: 'S01·02', title: '绿幕屋顶换景', visualPrompt: '绿幕雨夜换景', sourcePlateUrl: '/media/p2.mp4', plateMeta: { reelName: 'A001', timecodeIn: '01:00:01:00', lightingNote: 'Cyan top key' } },
      { id: 's3', code: 'S01·03', title: '航拍全城大远景', visualPrompt: '航拍太空飞船俯瞰全城' },
      { id: 's4', code: 'S01·04', title: '实拍转场桥接补拍', visualPrompt: '桥接前后镜头' },
    ];
    const report = triageEpisodeHybridShots(shots);
    assert.equal(report.totalShots, 4);
    assert.equal(report.counts.live_plate, 1);
    assert.equal(report.counts.hybrid_v2v, 1);
    assert.equal(report.counts.pure_ai, 1);
    assert.equal(report.counts.ai_pickup, 1);

    const compiled = compileHybridV2vPrompt(shots[1], { vfxOp: 'replace_bg', editPrompt: 'storm megacity' });
    assert.ok(compiled.includes('Replace the background'));
    assert.ok(compiled.includes('Cyan top key'));
    assert.ok(compiled.includes('STRICT PRESERVE:'));

    const hydratedShots = shots.map((s, i) => ({
      ...s,
      productionMode: report.triage[i].productionMode,
      vfxOp: report.triage[i].vfxOp,
    }));
    const pull = buildVfxPullSheet({ title: 'HybridTest' }, { code: 'EP01', shots: hydratedShots });
    assert.equal(pull.count, 3);
    assert.ok(pull.csv.includes('A001'));

    const shoot = buildShootingList({ title: 'HybridTest' }, { code: 'EP01', shots: hydratedShots });
    assert.equal(shoot.count, 2);
    assert.ok(shoot.markdown.includes('YES'));
  });

  it('roundtrips Dual-Track OpenTimelineIO (.otio) and FCPXML 1.11 preserving V1 plates and V2 AI comps', () => {
    assert.ok(PROJECT_TEMPLATES.some((t) => t.id === 'tpl_hybrid_live_en'));
    const seed = buildTemplateSeedData('tpl_hybrid_live_en');
    assert.equal(seed.episode.shots.length, 4);
    assert.equal(seed.episode.shots[0].productionMode, 'live_plate');
    assert.equal(seed.episode.shots[0].ownership, 'locked');
    assert.notEqual(seed.episode.shots[1].sourcePlateUrl, seed.episode.shots[1].previewUrl);

    const otio = buildOpenTimelineIo({
      project: { id: 'p_hyb', title: seed.projectMeta.title, aspectRatio: '2.39:1' },
      episode: seed.episode,
      workspaceDir: '/tmp/openstudio-hybrid-test',
    });
    assert.equal(otio.OTIO_SCHEMA, 'Timeline.1');
    assert.equal(otio.tracks.children.length, 2);
    assert.equal(otio.tracks.children[0].name, 'V1_Live_Plates');
    assert.equal(otio.tracks.children[1].name, 'V2_AI_VFX_Comp');

    const importedOtio = parseNleTimelineToShots(JSON.stringify(otio), 'cut.otio');
    assert.equal(importedOtio.format, 'otio');
    assert.equal(importedOtio.shots.length, 4);
    assert.equal(importedOtio.shots[0].productionMode, 'live_plate');
    assert.equal(importedOtio.shots[1].productionMode, 'hybrid_v2v');
    assert.notEqual(importedOtio.shots[1].sourcePlateUrl, importedOtio.shots[1].previewUrl);

    const { xml, shotCount, v2CompCount } = buildDualTrackFcpxml({
      project: { id: 'p_hyb', title: seed.projectMeta.title, aspectRatio: '2.39:1' },
      episode: seed.episode,
      workspaceDir: '/tmp/openstudio-hybrid-test',
    });
    assert.equal(shotCount, 4);
    assert.ok(v2CompCount >= 2);
    assert.ok(xml.includes('lane="1"'));

    const importedXml = parseNleTimelineToShots(xml, 'cut.fcpxml');
    assert.equal(importedXml.format, 'fcpxml');
    assert.equal(importedXml.shots.length, 4);
    assert.equal(importedXml.shots[1].productionMode, 'hybrid_v2v');
  });
});

describe('Open SKILL.md Engine & 4-Layer Prompt Composer (server/openSkillsEngine.mjs)', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const {
    CREW_ROLES,
    parseSkillMarkdown,
    serializeSkillMarkdown,
    discoverAllOpenSkills,
    saveProjectSkillFile,
    deleteProjectSkillFile,
    saveSkillPreferences,
    composeSpecialistPrompt,
  } = await import('../server/openSkillsEngine.mjs');

  it('discovers all 14 built-in SKILL.md files (7 roles, 3 rhythm, 4 dialect) with rhythm cards opt-in', () => {
    assert.equal(CREW_ROLES.length, 7);
    const cat = discoverAllOpenSkills();
    const roles = cat.skills.filter((s) => s.kind === 'role');
    const rhythms = cat.skills.filter((s) => s.kind === 'rhythm');
    const dialects = cat.skills.filter((s) => s.kind === 'dialect');
    assert.equal(roles.length, 7);
    assert.equal(rhythms.length, 3);
    assert.equal(dialects.length, 4);
    assert.ok(rhythms.every((r) => r.enabled === false), 'rhythm cards must be opt-in by default');
  });

  it('roundtrips YAML frontmatter with pacing block and supports project override, external mount & append/override/bypass modes', () => {
    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'openstudio-skills-'));
    const wsDir = path.join(tmpBase, 'proj_a');
    const extDir = path.join(tmpBase, 'nas_skills', 'wong-kar-wai');
    fs.mkdirSync(wsDir, { recursive: true });
    fs.mkdirSync(extDir, { recursive: true });

    // External mounted NAS/Claude skill
    const md = serializeSkillMarkdown({
      name: 'wong-kar-wai-pace',
      title: '王家卫抽帧慢镜节奏',
      kind: 'rhythm',
      roles: ['storyboard_dp'],
      mode: 'append',
      pacing: { avg_shot_sec: 4.5, hook_rule: '霓虹雨夜慢镜切入' },
      description: '香港电影抽帧与独白节奏',
      content: '# 王家卫节奏\n- 使用 18fps 抽帧慢镜与霓虹拖影。',
    });
    const reparsed = parseSkillMarkdown(md);
    assert.equal(reparsed.name, 'wong-kar-wai-pace');
    assert.equal(reparsed.pacing?.avg_shot_sec, 4.5);
    assert.equal(reparsed.pacing?.hook_rule, '霓虹雨夜慢镜切入');
    fs.writeFileSync(path.join(extDir, 'SKILL.md'), md, 'utf8');

    // Mount external dir
    saveSkillPreferences(tmpBase, { mountedDirs: [path.join(tmpBase, 'nas_skills')] });

    // 1. Append mode: combines builtin storyboard-dp + mounted rhythm + project bible + memoryMd + Seedance dialect
    const app = composeSpecialistPrompt({
      roleId: 'storyboard_dp',
      project: { styleBible: '35mm Kodak Vision3' },
      memoryMd: '导演偏好克制冷暖对比',
      workspaceDir: wsDir,
      workspacesBase: tmpBase,
      targetModel: 'doubao-seedance-2-6-pro',
      modeOverride: 'append',
    });
    assert.equal(app.mode, 'append');
    assert.ok(app.appliedSkills.some((s) => s.name === 'storyboard-dp'));
    assert.ok(app.appliedSkills.some((s) => s.name === 'wong-kar-wai-pace' && s.source === 'mounted'));
    assert.ok(app.appliedSkills.some((s) => s.name === 'dialect-seedance-2'));
    assert.ok(app.systemPrompt.includes('王家卫抽帧慢镜节奏'));
    assert.ok(app.systemPrompt.includes('导演偏好克制冷暖对比'));

    // 2. Override mode: excludes built-in skills, uses ONLY user's custom skills
    const ovr = composeSpecialistPrompt({
      roleId: 'storyboard_dp',
      workspaceDir: wsDir,
      workspacesBase: tmpBase,
      targetModel: 'doubao-seedance-2-6-pro',
      modeOverride: 'override',
    });
    assert.equal(ovr.mode, 'override');
    assert.ok(ovr.appliedSkills.every((s) => s.source !== 'builtin'));
    assert.ok(ovr.appliedSkills.some((s) => s.name === 'wong-kar-wai-pace'));

    // 3. Bypass mode: zero skills applied, bare contract only
    const byp = composeSpecialistPrompt({
      roleId: 'storyboard_dp',
      workspaceDir: wsDir,
      workspacesBase: tmpBase,
      modeOverride: 'bypass',
      extraContract: '{"shots":[]}',
    });
    assert.equal(byp.mode, 'bypass');
    assert.equal(byp.appliedSkills.length, 0);
    assert.ok(byp.systemPrompt.includes('{"shots":[]}'));

    // 4. Project-local save & delete
    const saved = saveProjectSkillFile({
      workspaceDir: wsDir,
      slug: 'asset-extractor',
      title: '团队自定义资产提取规范',
      kind: 'role',
      roles: ['asset_extractor'],
      content: '# 自定义资产提取\n- 仅输出写实风格角色锚点。',
    });
    assert.equal(saved.source, 'project');
    const afterSave = discoverAllOpenSkills({ workspaceDir: wsDir, workspacesBase: tmpBase });
    const overridden = afterSave.skills.find((s) => s.name === 'asset-extractor');
    assert.equal(overridden?.source, 'project');
    assert.equal(overridden?.overridesBuiltin, true);

    const del = deleteProjectSkillFile({ workspaceDir: wsDir, slug: 'asset-extractor' });
    assert.equal(del.ok, true);
    fs.rmSync(tmpBase, { recursive: true, force: true });
  });
});

describe('NAS Path Mapping, 5-Tier Studio Tree, Handles Trimmer & 2026 AI Provenance (Phase 2)', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { execFileSync } = await import('node:child_process');
  const { getFfmpegBin } = await import('../server/ffmpegBinary.mjs');
  const {
    STUDIO_DIRECTORY_TIERS,
    loadNasConfig,
    saveNasConfig,
    translateNasPath,
    initStudioDirectoryTree,
    scanWatchFolder,
  } = await import('../server/nasStorageService.mjs');
  const {
    parseTimecodeToSeconds,
    secondsToSmpte,
    computeHandleTrimWindow,
    trimPlateWithHandles,
    buildOpenTimelineIo,
    parseNleTimelineToShots,
    buildAiProvenanceReport,
  } = await import('../server/hybridPipeline.mjs');

  it('translates NAS paths cleanly across macOS, Windows, Linux & file:// URIs', () => {
    const mappings = [
      {
        id: 'm1',
        label: 'ShowNAS',
        mac: '/Volumes/ShowNAS',
        win: 'Z:\\ShowNAS',
        linux: '/mnt/shownas',
        enabled: true,
      },
    ];
    const macToWin = translateNasPath('file:///Volumes/ShowNAS/02_RAW_PLATES/A001.mov', mappings, 'win');
    assert.equal(macToWin.matched, true);
    assert.equal(macToWin.fsPath, 'Z:\\ShowNAS\\02_RAW_PLATES\\A001.mov');
    assert.ok(macToWin.translatedPath.startsWith('file:///Z:/ShowNAS/02_RAW_PLATES/A001.mov'));

    const winToLinux = translateNasPath('Z:\\ShowNAS\\02_RAW_PLATES\\Camera_A\\A002.mp4', mappings, 'linux');
    assert.equal(winToLinux.matched, true);
    assert.equal(winToLinux.fsPath, '/mnt/shownas/02_RAW_PLATES/Camera_A/A002.mp4');

    const linuxToMac = translateNasPath('/mnt/shownas/00_SKILLS/noir/SKILL.md', mappings, 'mac');
    assert.equal(linuxToMac.matched, true);
    assert.equal(linuxToMac.fsPath, '/Volumes/ShowNAS/00_SKILLS/noir/SKILL.md');
  });

  it('initializes the 5-tier (+ 00_SKILLS) studio directory tree idempotently and persists NAS config', () => {
    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'openstudio-nas-'));
    const tree = initStudioDirectoryTree(tmpBase, { showName: 'Midnight_Cut' });
    assert.equal(STUDIO_DIRECTORY_TIERS.length, 6);
    assert.ok(fs.existsSync(tree.skillsDir));
    assert.ok(fs.existsSync(tree.rawPlatesDir));
    assert.ok(fs.existsSync(tree.proxiesDir));
    assert.ok(fs.existsSync(tree.aiVfxDir));
    assert.ok(fs.existsSync(tree.deliverablesDir));
    assert.ok(tree.createdCount >= 6);

    // Second run must be idempotent
    const second = initStudioDirectoryTree(tmpBase, { showName: 'Midnight_Cut' });
    assert.equal(second.createdCount, 0);

    saveNasConfig(tmpBase, {
      pathMappings: [{ label: 'StageNAS', mac: '/Volumes/StageNAS', win: 'Y:\\StageNAS', linux: '/mnt/stagenas' }],
    });
    const loaded = loadNasConfig(tmpBase);
    assert.equal(loaded.pathMappings.length, 1);
    assert.equal(loaded.pathMappings[0].label, 'StageNAS');

    fs.rmSync(tmpBase, { recursive: true, force: true });
  });

  it('computes Source In/Out + Handles trim window and runs real FFmpeg Handles trim + 720p Proxy scan', async () => {
    assert.equal(secondsToSmpte(1.5, 24), '00:00:01:12');
    assert.equal(parseTimecodeToSeconds('00:00:01:12', 24), 1.5);

    const win = computeHandleTrimWindow({
      timecodeIn: '00:00:01:00',
      timecodeOut: '00:00:02:00',
      handlesFrames: 6,
      fps: 24,
    });
    assert.equal(win.trimStartSec, 0.75);
    assert.equal(win.trimEndSec, 2.25);
    assert.equal(win.trimDurationSec, 1.5);

    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'openstudio-ffmpeg-phase2-'));
    const rawDir = path.join(tmpBase, '02_RAW_PLATES');
    const proxyDir = path.join(tmpBase, '03_PROXIES');
    const wsDir = path.join(tmpBase, 'ws');
    fs.mkdirSync(rawDir, { recursive: true });
    fs.mkdirSync(wsDir, { recursive: true });

    const sampleMp4 = path.join(rawDir, 'A001_C001.mp4');
    const ffmpegBin = getFfmpegBin();
    let hasFfmpeg = false;
    try {
      execFileSync(
        ffmpegBin,
        ['-y', '-f', 'lavfi', '-i', 'color=c=blue:s=320x180:d=3', '-r', '24', '-pix_fmt', 'yuv420p', sampleMp4],
        { stdio: 'ignore', timeout: 15000 }
      );
      hasFfmpeg = fs.existsSync(sampleMp4);
    } catch {
      hasFfmpeg = false;
    }

    if (hasFfmpeg) {
      // Test real FFmpeg Handles trim
      const trimmed = await trimPlateWithHandles({
        sourcePlateUrl: sampleMp4,
        workspaceDir: wsDir,
        shotCode: 'S01_02',
        plateMeta: { timecodeIn: '00:00:00:12', timecodeOut: '00:00:01:12', handlesFrames: 6, fps: 24 },
        durationSec: 1,
      });
      assert.equal(trimmed.ok, true);
      assert.equal(trimmed.skipped, false);
      assert.ok(trimmed.trimmedUrl.startsWith('/media/plate_trim_S01_02_h6_'));
      assert.ok(fs.existsSync(trimmed.absOutputPath));
      assert.ok(trimmed.sizeBytes > 1000);

      // Test Watch Folder scan + 720p proxy generation + cache hit
      const scan1 = await scanWatchFolder({
        folderPath: rawDir,
        proxyOutputDir: proxyDir,
        generateProxies: true,
        probeMetadata: true,
      });
      assert.equal(scan1.totalVideos, 1);
      assert.equal(scan1.proxiesCreated, 1);
      assert.equal(scan1.items[0].proxyStatus, 'created');
      assert.ok(fs.existsSync(scan1.items[0].proxyPath));

      const scan2 = await scanWatchFolder({
        folderPath: rawDir,
        proxyOutputDir: proxyDir,
        generateProxies: true,
        probeMetadata: true,
      });
      assert.equal(scan2.proxiesSkipped, 1);
      assert.equal(scan2.items[0].proxyStatus, 'cached');
    }

    // Test OTIO NAS remapping + Source In/Out timecode preservation
    const mappings = [{ id: 'n1', label: 'ShowNAS', mac: '/Volumes/ShowNAS', win: 'Z:\\ShowNAS', linux: rawDir, enabled: true }];
    const otio = buildOpenTimelineIo({
      project: { id: 'p_nas', title: 'NAS Hybrid Cut', aspectRatio: '16:9' },
      episode: {
        id: 'ep1',
        code: 'EP01',
        shots: [
          {
            id: 's1',
            code: 'S01·01',
            title: 'Live Shot',
            durationSec: 2,
            productionMode: 'live_plate',
            sourcePlateUrl: '/Volumes/ShowNAS/A001_C001.mp4',
            previewUrl: '/Volumes/ShowNAS/A001_C001.mp4',
            plateMeta: { sourceInSec: 0.5, handlesFrames: 8 },
            ownership: 'locked',
          },
          {
            id: 's2',
            code: 'S01·02',
            title: 'VFX Extension',
            durationSec: 3,
            productionMode: 'hybrid_v2v',
            vfxOp: 'set_extension',
            model: 'kling-video-o1',
            sourcePlateUrl: '/Volumes/ShowNAS/A001_C001.mp4',
            previewUrl: '/media/comp_02.mp4',
            costUsd: 0.42,
            ownership: 'agent_draft',
          },
        ],
      },
      workspaceDir: wsDir,
      pathMappings: mappings,
      targetPlatform: 'mac',
    });
    const parsedBack = parseNleTimelineToShots(JSON.stringify(otio), 'cut.otio', {
      pathMappings: mappings,
      targetPlatform: 'linux',
    });
    assert.equal(parsedBack.shots.length, 2);
    assert.equal(parsedBack.nasRemappedCount, 2);
    assert.equal(parsedBack.shots[0].sourcePlateUrl, path.join(rawDir, 'A001_C001.mp4'));
    assert.equal(parsedBack.shots[0].plateMeta.sourceInSec, 0.5);
    assert.equal(parsedBack.shots[0].plateMeta.timecodeIn, '00:00:00:12');

    // Test 2026 AI Provenance & Compliance Disclosure Report
    const provenance = buildAiProvenanceReport(
      { id: 'p_nas', title: 'NAS Hybrid Cut' },
      { id: 'ep1', code: 'EP01', shots: parsedBack.shots },
      { workspaceDir: wsDir, pathMappings: mappings }
    );
    assert.equal(provenance.summary.complianceStandard, 'OpenStudio-AI-Provenance-2026.1');
    assert.equal(provenance.summary.totalShots, 2);
    assert.equal(provenance.summary.liveActionPct, 50);
    assert.equal(provenance.summary.hybridVfxPct, 50);
    assert.ok(provenance.csv.includes('AIClassification'));
    assert.ok(provenance.markdown.includes('AI Provenance & Compliance Disclosure Report'));
    if (hasFfmpeg) {
      assert.ok(provenance.records[0].plateSha256Head.length === 16);
    }

    fs.rmSync(tmpBase, { recursive: true, force: true });
  });
});

describe('Pre-Script Concept Art, Multi-Version Lookdev, Lookbook & Grouped Stripboard (Phase 3)', async () => {
  const {
    ensureConceptBoard,
    addConceptCard,
    updateConceptCard,
    deleteConceptCard,
    recordAssetLookdevVersion,
    approveAssetLookdevVersion,
    buildGroupedStripboard,
    buildLookbookPack,
  } = await import('../server/conceptLookdevService.mjs');

  it('manages pre-script moodboard cards, multi-version v1/v2 asset approval locks, and Lookbook HTML/MD pitch deck', () => {
    const mockState = {
      project: { id: 'p_look', title: 'Neon Harbor' },
      bible: { logline: 'Rain-soaked detective neo-noir' },
      assets: [
        { id: 'a1', name: 'Lin Wu', type: 'character', ownership: 'agent_draft', visualPrompt: 'Charcoal coat' },
      ],
    };

    const board = ensureConceptBoard(mockState);
    assert.equal(board.cards.length, 0);

    const card = addConceptCard(mockState, {
      category: 'location',
      title: 'Pier 9 Wet Asphalt',
      locationTag: 'Pier 9',
      timeOfDay: 'NIGHT',
      note: 'Sodium streetlamp reflections',
    });
    assert.equal(board.cards.length, 1);
    updateConceptCard(mockState, card.id, { status: 'approved' });
    assert.equal(board.cards[0].status, 'approved');

    // Multi-version Lookdev v1 -> v2 -> Approve & Lock
    const v1 = recordAssetLookdevVersion(mockState.assets[0], { prompt: 'Coat v1', note: 'Draft 1' });
    const v2 = recordAssetLookdevVersion(mockState.assets[0], { prompt: 'Wet trench coat v2', note: 'Director pick' });
    assert.equal(v1.label, 'v1');
    assert.equal(v2.label, 'v2');
    approveAssetLookdevVersion(mockState.assets[0], v2.id, { lockAsset: true });
    assert.equal(mockState.assets[0].ownership, 'locked');
    assert.equal(mockState.assets[0].activeLookdevVersion, 2);

    const pack = buildLookbookPack(mockState);
    assert.equal(pack.cardCount, 1);
    assert.equal(pack.assetCount, 1);
    assert.ok(pack.html.includes('Pier 9 Wet Asphalt'));
    assert.ok(pack.html.includes('Lin Wu'));
    assert.ok(pack.markdown.includes('Lookbook & Concept Pitch'));

    assert.equal(deleteConceptCard(mockState, card.id), true);
    assert.equal(board.cards.length, 0);
  });

  it('groups episode shots into a production Stripboard by Setup Type × INT/EXT × Location × Day/Night', () => {
    const ep = {
      code: 'EP01',
      shots: [
        { id: 's1', code: 'S01·01', scene: 'EXT. Rooftop - NIGHT', title: 'Dialogue', durationSec: 4, productionMode: 'live_plate', speaker: 'Lin' },
        { id: 's2', code: 'S01·02', scene: 'EXT. Rooftop - NIGHT', title: 'Reaction', durationSec: 3, productionMode: 'live_plate', speaker: 'Chen' },
        { id: 's3', code: 'S01·03', scene: 'INT. Studio Green Screen - NIGHT', title: 'Skyline VFX', durationSec: 5, productionMode: 'hybrid_v2v', vfxOp: 'replace_bg' },
        { id: 's4', code: 'S01·04', scene: 'EXT. Harbor Drone - DAY', title: 'Establishing', durationSec: 4, productionMode: 'pure_ai' },
      ],
    };
    const sb = buildGroupedStripboard(ep, { title: 'Neon Harbor' });
    assert.equal(sb.totalShots, 4);
    assert.equal(sb.totalBlocks, 3);
    assert.equal(sb.groups[0].setupType, 'PRACTICAL_SET');
    assert.equal(sb.groups[0].shotCount, 2);
    assert.equal(sb.groups[1].setupType, 'GREEN_SCREEN');
    assert.equal(sb.groups[1].needsGreenScreen, true);
    assert.equal(sb.groups[1].needsGrayBall, true);
    assert.equal(sb.groups[2].setupType, 'AI_STAGE');
    assert.ok(sb.csv.includes('GREEN_SCREEN'));
    assert.ok(sb.markdown.includes('Grouped Shooting Stripboard'));
  });
});

describe('Zero-Cloud LAN Frame Review & Resolve/Premiere Markers (Phase 4)', async () => {
  const {
    createLanReviewSession,
    getLanReviewSession,
    verifyLanReviewPin,
    revokeLanReviewSession,
    renderLanReviewHtml,
    buildNleMarkersExport,
  } = await import('../server/lanReviewService.mjs');

  it('creates PIN-protected LAN review session, enforces PIN check, renders standalone HTML5 reviewer, and revokes cleanly', () => {
    const sess = createLanReviewSession({
      projectId: 'p_lan',
      projectTitle: 'Midnight Rooftop',
      episodeId: 'ep_1',
      episodeCode: 'EP01',
      port: 4789,
      customPin: '246810',
    });
    assert.ok(sess.token.length >= 24);
    assert.equal(sess.pin, '246810');
    assert.ok(sess.lanUrl.includes(`/lan-review/${sess.token}`));
    assert.ok(getLanReviewSession(sess.token));

    // Wrong PIN rejected, right PIN accepted
    assert.equal(verifyLanReviewPin(sess.token, '000000').ok, false);
    const verified = verifyLanReviewPin(sess.token, '246810');
    assert.equal(verified.ok, true);
    assert.ok(verified.proof);
    assert.equal(verifyLanReviewPin(sess.token, verified.proof).ok, true);

    const html = renderLanReviewHtml(sess);
    assert.ok(html.includes('OpenStudio LAN Review'));
    assert.ok(html.includes('drawCanvas'));

    assert.equal(revokeLanReviewSession(sess.token), 1);
    assert.equal(getLanReviewSession(sess.token), null);
  });

  it('exports DaVinci Resolve Markers CSV and CMX 3600 EDL with accurate timeline record timecodes', () => {
    const ep = {
      code: 'EP01',
      shots: [
        {
          id: 's1',
          code: 'S01·01',
          title: 'Opening',
          durationSec: 4,
          dailiesNotes: [
            { id: 'n1', author: 'Director', timecodeSec: 1.5, comment: 'Tighten sky exposure', resolved: false },
          ],
        },
        {
          id: 's2',
          code: 'S01·02',
          title: 'Skyline Comp',
          durationSec: 5,
          dailiesNotes: [
            {
              id: 'n2',
              author: 'VFX Sup',
              timecodeSec: 2.0,
              comment: 'Clean green spill on collar',
              drawingDataUrl: 'data:image/png;base64,AAA',
              resolved: false,
            },
          ],
        },
      ],
    };
    const out = buildNleMarkersExport({ title: 'Midnight Rooftop' }, ep, { fps: 24 });
    assert.equal(out.count, 2);
    assert.equal(out.markers[0].recInTc, '00:00:01:12');
    assert.equal(out.markers[1].recInTc, '00:00:06:00');
    assert.equal(out.markers[1].color, 'Red');
    assert.ok(out.resolveCsv.includes('Record In,Record Out,Color,Name,Notes'));
    assert.ok(out.resolveCsv.includes('[DRAW]'));
    assert.ok(out.edl.includes('* LOC: 00:00:06:00 RED [VFX Sup] Clean green spill on collar'));
  });
});




