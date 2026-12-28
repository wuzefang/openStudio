/**
 * Industrial 100-Episode Series Engine, Stripboard Aggregator,
 * Adaptation Lab (拉片拆解 -> 3方向改编 -> 一键编译画布),
 * and OpenTV-parity Model Capabilities Registry.
 */

export const MODEL_CAPABILITIES = [
  { id: 'seedance-2.6', name: 'Seedance 2.6 Pro', kind: 'video', tier: 'flagship', costPerUnit: 0.125, unit: 's', modes: ['image-to-video', 'first-last-frame', 'reference-to-video'], note: '旗舰 4K 电影质感 · 适合卡前 1-10 集精雕' },
  { id: 'minimax-h3-dev', name: 'MiniMax H3 Developer', kind: 'video', tier: 'budget-10x', costPerUnit: 0.015, unit: 's', modes: ['image-to-video', 'reference-to-video'], note: '1/8 旗舰成本 · 百集卡后量产主力' },
  { id: 'happywan-2.5', name: 'HappyWan 2.5', kind: 'video', tier: 'standard', costPerUnit: 0.045, unit: 's', modes: ['image-to-video', 'first-last-frame', 'extend'], note: '支持首尾帧与视频延长 · 动作稳定' },
  { id: 'kling-2.1', name: 'Kling 2.1 Master', kind: 'video', tier: 'flagship', costPerUnit: 0.08, unit: 's', modes: ['image-to-video', 'first-last-frame'], note: '微距文字与焦点切换极稳' },
  { id: 'veed-lipsync', name: 'VEED / Sync LipSync v3', kind: 'video', tier: 'specialty', costPerUnit: 0.013, unit: 'clip', modes: ['lipsync'], note: '近景对白精准对口型（视频 + 音频双输入）' },
  { id: 'video-upscaler-4k', name: '4K Cinema Upscaler', kind: 'video', tier: 'specialty', costPerUnit: 0.018, unit: 'clip', modes: ['upscale'], note: '去除油腻感与闪烁 · 超分插帧' },
  { id: 'nano-banana-3', name: 'Nano Banana 3 / Edit', kind: 'image', tier: 'budget-10x', costPerUnit: 0.017, unit: 'img', modes: ['text-to-image', 'multi_ref_i2i', 'character_turnaround'], note: '多图参考锁脸与角色三视图主力' },
  { id: 'seedream-5', name: 'Seedream 5.0', kind: 'image', tier: 'standard', costPerUnit: 0.025, unit: 'img', modes: ['text-to-image', 'multi_ref_i2i'], note: '写实光影与国风漫剧高表现力' },
  { id: 'comfyui-local', name: 'Local ComfyUI (Flux / Wan)', kind: 'image', tier: 'free-local', costPerUnit: 0.0, unit: 'local', modes: ['text-to-image', 'multi_ref_i2i', 'upscale'], note: '零 API 成本本地算力 · 自由接管精修' },
  { id: 'minimax-speech-02', name: 'MiniMax Speech-02', kind: 'audio', tier: 'standard', costPerUnit: 0.004, unit: 'line', modes: ['voiceover'], note: '高情感中文对白与专属角色声线克隆' },
  { id: 'elevenlabs-sfx', name: 'SFX & BGM Score Engine', kind: 'audio', tier: 'standard', costPerUnit: 0.01, unit: 'stem', modes: ['sfx', 'bgm'], note: '环境拟音与自动压低 0.25 闪避 BGM' },
];

const ARC_TEMPLATES = [
  { range: [1, 10], arc: '第一卷 · 免费引流卡前（黄金钩子）', tier: 'hook_free', budget: 2.4 },
  { range: [11, 12], arc: '付费卡点爆破集（核心反转）', tier: 'paywall_gate', budget: 2.8 },
  { range: [13, 40], arc: '第二卷 · 身份博弈与线索升级', tier: 'batch_scale', budget: 0.65 },
  { range: [41, 75], arc: '第三卷 · 阵营反转与高能反杀', tier: 'batch_scale', budget: 0.72 },
  { range: [76, 100], arc: '第四卷 · 终极揭秘与情绪回收', tier: 'premium_cinema', budget: 1.45 },
];

const SCENE_POOL = [
  '雾港九号码头 · 夜/暴雨',
  '声学修复工作室 · 内/夜',
  '港务档案室走廊 · 内/夜',
  '临海旧电话亭 · 外/夜',
  '海事局审讯室 · 内/冷光',
  '废弃渡轮残骸舱 · 内/暗调',
];

const HOOK_TEMPLATES = [
  '发现隐藏十年的新物证，推翻上集结论',
  '关键证人当场反水，主角陷入孤立倒计时',
  '黑影幕后人首次露声，揭示意想不到的熟人身份',
  '高能专业操作逆转绝境，观众情绪强爽点释放',
  '集尾突发意外来电/来客，强悬念黑场卡点',
];

export function generateBatchEpisodes(
  existingEpisodes,
  targetCount = 60,
  projectTitle = '',
  options = {}
) {
  const clamped = Math.max(1, Math.min(120, Number(targetCount) || 60));
  const result = [...(existingEpisodes || [])];
  const now = new Date().toISOString();
  const isDemoMode = options?.demoMode === true || options?.blankMode === false;

  for (let n = result.length + 1; n <= clamped; n++) {
    const code = `EP${String(n).padStart(2, '0')}`;
    const id = n === 1 ? 'ep_01' : `ep_${String(n).padStart(3, '0')}`;
    const arcDef =
      ARC_TEMPLATES.find((a) => n >= a.range[0] && n <= a.range[1]) ||
      ARC_TEMPLATES[ARC_TEMPLATES.length - 1];

    if (!isDemoMode) {
      result.push({
        id,
        code,
        title: `第 ${n} 集`,
        arc: '',
        productionTier: arcDef.tier,
        reviewStatus: 'draft',
        estimatedCostUsd: 0,
        primaryLocation: '',
        logline: '',
        subtitleStyle: options?.subtitleStyle || 'cinema',
        colorGrade: '',
        scriptMd: '',
        breakdown: [],
        shots: [],
        canvasNodes: [],
        canvasEdges: [],
        audioClips: [],
        consistencyLock: {
          locked: false,
          characterIds: [],
          sceneIds: [],
          stylePrompt: '',
        },
        updatedAt: now,
      });
      continue;
    }

    const demoTitle = projectTitle || '雾港回声';
    const primaryScene = SCENE_POOL[(n - 1) % SCENE_POOL.length];
    const secondScene = SCENE_POOL[(n + 1) % SCENE_POOL.length];
    const hookText = HOOK_TEMPLATES[(n - 1) % HOOK_TEMPLATES.length];
    const status =
      n <= 3
        ? 'approved'
        : n <= 10
        ? 'review'
        : n <= 24
        ? 'rendering'
        : n <= 50
        ? 'scripting'
        : 'draft';

    result.push({
      id,
      code,
      title: `第 ${n} 集 · ${hookText.slice(0, 9)}`,
      arc: arcDef.arc,
      productionTier: arcDef.tier,
      reviewStatus: status,
      estimatedCostUsd: arcDef.budget,
      primaryLocation: primaryScene,
      logline: `《${demoTitle}》${code}：在${primaryScene.split('·')[0].trim()}展开交锋——${hookText}。`,
      subtitleStyle: 'cinema',
      colorGrade: 'Anamorphic Teal & Amber',
      scriptMd: `# ${code} · 第 ${n} 集\n\n> 分卷：${arcDef.arc} · 商业分级：${arcDef.tier}\n\n## 场 1 · ${primaryScene}\n\n剧情承接上一集结尾悬念，主角围绕核心线索步步紧逼。\n\n**林雾（冷静）**：这一步，他们早就料到了。\n\n## 场 2 · ${secondScene}\n\n${hookText}。\n`,
      breakdown: [
        {
          id: `bd_${code}_1`,
          sceneCode: `${code}-SC01`,
          heading: primaryScene,
          cast: ['林雾', n % 3 === 0 ? '周船长（声源）' : '神秘伞影'],
          props: n % 2 === 0 ? ['复古监听耳机', '航运舱单'] : ['海事雷达屏', '旧手机'],
          vfx: '延续全剧冷暖影调圣经',
          sound: '场景环境底噪 + 悬疑低音',
        },
        {
          id: `bd_${code}_2`,
          sceneCode: `${code}-SC02`,
          heading: secondScene,
          cast: ['林雾'],
          props: ['关键物证'],
          vfx: '集尾强悬念焦点切换',
          sound: '心跳骤停卡点',
        },
      ],
      shots: [],
      canvasNodes: [],
      canvasEdges: [],
      audioClips: [],
      consistencyLock: {
        locked: true,
        characterIds: ['asset_linwu'],
        sceneIds: ['asset_harbor'],
        stylePrompt: '35mm 变形宽银幕，钠灯琥珀暖光与海雾冷蓝对撞，延续全剧资产锚点',
      },
      updatedAt: now,
    });
  }

  return result;
}

/**
 * Hydrates a lightweight planned episode into a demo canvas DAG ONLY when
 * explicitly running inside a demo template (`options.isDemoTemplate === true`).
 * Real / blank projects are returned untouched with zero mock data injection.
 */
export function hydrateEpisodeIfEmpty(ep, defaultVideoModel = 'Seedance 1.5 Pro', options = {}) {
  if (!ep || options?.isDemoTemplate !== true) {
    return ep;
  }
  if (ep.shots && ep.shots.length > 0 && ep.canvasNodes && ep.canvasNodes.length > 0) {
    return ep;
  }
  const now = new Date().toISOString();
  const epNum = ep.code.replace(/^EP/i, '');
  const s1Id = `shot_${ep.id}_01`;
  const s2Id = `shot_${ep.id}_02`;
  const s3Id = `shot_${ep.id}_03`;
  const modelForTier =
    ep.productionTier === 'batch_scale' ? 'MiniMax H3 Developer' : defaultVideoModel;

  ep.shots = [
    {
      id: s1Id,
      code: `S${epNum}·01`,
      scene: ep.primaryLocation || '主场次 · 夜',
      title: '承接上集 · 开篇 3 秒钩子',
      durationSec: 3.5,
      transition: 'cut',
      framing: '近景特写',
      cameraMove: '缓慢前推 Dolly In',
      speaker: '林雾',
      dialogue: '他们以为把证据沉进海里，就没人听得见了。',
      visualPrompt: `${ep.primaryLocation || '雾港'}，电影级 9:16 构图，主角林雾冷静直视线索，35mm 光学景深。`,
      videoPrompt: 'Cinematic close-up push-in, calm determined eyes in rainy amber-blue rim lighting, smooth controlled motion.',
      audioNote: '环境雨声 + 极克制对白',
      model: modelForTier,
      castIds: ['asset_linwu'],
      ownership: 'agent_draft',
      previewUrl: '/media/shot_02.svg',
      mediaType: 'image',
      updatedAt: now,
      notes: `自动按 ${ep.productionTier || 'standard'} 分级路由至 ${modelForTier}`,
      qcStatus: 'pending',
      lipSync: true,
      dailiesNotes: [],
    },
    {
      id: s2Id,
      code: `S${epNum}·02`,
      scene: ep.primaryLocation || '主场次 · 动作展开',
      title: '冲突升级与关键证据特写',
      durationSec: 4.0,
      transition: 'dissolve',
      framing: '微距特写',
      cameraMove: '横向滑轨平滑扫过',
      speaker: '周船长（残声）',
      dialogue: '快走，他们已经查到九号档案室了！',
      visualPrompt: '暗室台面关键证据与频谱示波微距，高反差工业精密感。',
      videoPrompt: 'Macro tracking shot across glowing evidence display and wet documents, subtle rack focus.',
      audioNote: '无线电失真警告 + 低频心跳',
      model: modelForTier,
      castIds: ['asset_zhou'],
      ownership: 'agent_draft',
      previewUrl: '/media/shot_03.svg',
      mediaType: 'image',
      updatedAt: now,
      notes: '可挂载 A/B 双模型对比分支',
      qcStatus: 'pending',
      lipSync: false,
      dailiesNotes: [],
    },
    {
      id: s3Id,
      code: `S${epNum}·03`,
      scene: '集尾反转 · 卡点留白',
      title: '集尾强悬念卡点',
      durationSec: 3.5,
      transition: 'cut',
      framing: '越肩焦点切换',
      cameraMove: '焦点从前景切到身后黑影',
      speaker: '林雾',
      dialogue: '终于等到你亲自现身了。',
      visualPrompt: '雨窗玻璃前景水珠，焦点后移浮现神秘黑影轮廓，强悬疑留白。',
      videoPrompt: 'Rack focus from foreground raindrops to dark silhouette emerging in doorway, dramatic cliffhanger freeze.',
      audioNote: '配乐骤停 + 门锁咔哒声',
      model: modelForTier,
      castIds: ['asset_linwu'],
      ownership: 'agent_draft',
      previewUrl: '/media/shot_06.svg',
      mediaType: 'image',
      updatedAt: now,
      notes: '卡点收尾，承接下一集首帧',
      qcStatus: 'pending',
      lipSync: true,
      dailiesNotes: [],
    },
  ];

  // Build OpenTV-grade 6-column DAG (Text/Script -> 3D Stage & Character Anchor -> Keyframes -> Videos/LipSync -> Audio -> Editor)
  ep.canvasNodes = [
    {
      id: `n_script_${ep.id}`,
      type: 'script',
      title: `${ep.code} 剧本与导演指令`,
      subtitle: ep.title,
      x: 40,
      y: 80,
      ownership: 'user_edited',
      status: 'done',
      data: {
        prompt: ep.logline,
        model: 'BYOK LLM',
        mode: 'script_breakdown',
      },
    },
    {
      id: `n_3d_${ep.id}`,
      type: 'stage3d',
      title: '3D 白模导演台 · 机位锁定',
      subtitle: ep.primaryLocation || '雾港九号码头',
      x: 40,
      y: 350,
      ownership: 'locked',
      status: 'done',
      data: {
        scenePreset: 'harbor_pier',
        cameraAngle: 'iso',
        previewUrl: '/media/asset_harbor.svg',
      },
    },
    {
      id: `n_char_${ep.id}`,
      type: 'image',
      title: '角色三视图锚点 · 林雾',
      subtitle: 'Consistency Lock · Nano Banana 3',
      x: 380,
      y: 80,
      refId: 'asset_linwu',
      ownership: 'locked',
      status: 'done',
      data: {
        model: 'Nano Banana 3 / Edit',
        mode: 'character_turnaround',
        aspectRatio: '9:16',
        prompt: '齐耳湿感黑短发、深灰机能防风衣、复古银色监听耳机，正/侧/背三视图锁脸参考。',
        activeTakeIndex: 0,
        takeHistory: [
          { id: 't1', label: 'v1 定稿三视图', previewUrl: '/media/asset_linwu.svg', model: 'Nano Banana 3', costUsd: 0.017, createdAt: now },
        ],
      },
    },
    ...ep.shots.map((s, idx) => ({
      id: `n_img_${s.id}`,
      type: 'image',
      title: `${s.code} 关键帧 · ${s.title}`,
      subtitle: 'multi_ref_i2i · Nano Banana 3',
      x: 740,
      y: 40 + idx * 300,
      refId: s.id,
      ownership: s.ownership,
      status: 'done',
      data: {
        model: 'Nano Banana 3 / Edit',
        mode: 'multi_ref_i2i',
        aspectRatio: '9:16',
        prompt: s.visualPrompt,
        activeTakeIndex: 0,
        takeHistory: [
          { id: `ti_${idx}_1`, label: 'v1 基准关键帧', previewUrl: s.previewUrl, model: 'Nano Banana 3', costUsd: 0.017, createdAt: now },
        ],
      },
    })),
    ...ep.shots.map((s, idx) => ({
      id: `n_vid_${s.id}`,
      type: 'video',
      title: `${s.code} 视频镜头 · ${modelForTier.split(' ')[0]}`,
      subtitle: `${s.durationSec}s · ${idx === 1 ? 'first-last-frame' : 'image-to-video'}`,
      x: 1120,
      y: 40 + idx * 300,
      refId: s.id,
      ownership: s.ownership,
      status: 'idle',
      data: {
        model: modelForTier,
        mode: idx === 1 ? 'first-last-frame' : 'image-to-video',
        durationSec: s.durationSec,
        prompt: s.videoPrompt,
        activeTakeIndex: 0,
        takeHistory: [
          { id: `tv_${idx}_1`, label: 'v1 预演样片', previewUrl: s.previewUrl, model: modelForTier, costUsd: Number((s.durationSec * 0.045).toFixed(3)), createdAt: now },
        ],
      },
    })),
    {
      id: `n_lipsync_${ep.id}`,
      type: 'video',
      title: `${ep.code} 近景口型同步 (LipSync)`,
      subtitle: 'VEED / Sync LipSync v3',
      x: 1500,
      y: 60,
      refId: s1Id,
      ownership: 'agent_draft',
      status: 'idle',
      data: {
        model: 'VEED / Sync LipSync v3',
        mode: 'lipsync',
        durationSec: 3.5,
        prompt: '仅说话人口型自然微动，保持冷光与眼部表情一致。',
        activeTakeIndex: 0,
        takeHistory: [],
      },
    },
    {
      id: `n_audio_${ep.id}`,
      type: 'audio',
      title: `${ep.code} 多角色对白 TTS + BGM`,
      subtitle: 'MiniMax Speech-02 · 自动闪避 0.25',
      x: 1500,
      y: 360,
      ownership: 'agent_draft',
      status: 'done',
      data: {
        model: 'MiniMax Speech-02',
        audioTrackKind: 'voiceover',
        voiceId: 'linwu_calm_cn',
        prompt: ep.shots.map((s) => s.dialogue).filter(Boolean).join(' / '),
      },
    },
    {
      id: `n_editor_${ep.id}`,
      type: 'editor',
      title: `${ep.code} 成片拼装与 SRT 压制`,
      subtitle: 'FFmpeg / 剪映 / FCPXML 母版输出',
      x: 1880,
      y: 210,
      ownership: 'user_edited',
      status: 'done',
      data: {
        exportFormat: 'mp4_srt',
        bgmDucking: 0.25,
      },
    },
  ];

  ep.canvasEdges = [
    { id: `e_${ep.id}_1`, from: `n_script_${ep.id}`, to: `n_char_${ep.id}`, kind: 'sequence', label: '实体提取' },
    { id: `e_${ep.id}_2`, from: `n_3d_${ep.id}`, to: `n_img_${s1Id}`, kind: 'consistency', label: '3D 机位锁定' },
    { id: `e_${ep.id}_3`, from: `n_char_${ep.id}`, to: `n_img_${s1Id}`, kind: 'consistency', label: '锁脸参考' },
    { id: `e_${ep.id}_4`, from: `n_char_${ep.id}`, to: `n_img_${s3Id}`, kind: 'consistency', label: '锁脸参考' },
    ...ep.shots.map((s, idx) => ({
      id: `e_${ep.id}_i2v_${idx}`,
      from: `n_img_${s.id}`,
      to: `n_vid_${s.id}`,
      targetHandle: 'first_frame',
      kind: 'sequence',
      label: idx === 1 ? 'first_frame' : 'I2V',
    })),
    { id: `e_${ep.id}_endf`, from: `n_img_${s3Id}`, to: `n_vid_${s2Id}`, targetHandle: 'end_frame', kind: 'task', label: 'end_frame' },
    { id: `e_${ep.id}_ls_v`, from: `n_vid_${s1Id}`, to: `n_lipsync_${ep.id}`, targetHandle: 'video_in', kind: 'sequence', label: '视频流' },
    { id: `e_${ep.id}_ls_a`, from: `n_audio_${ep.id}`, to: `n_lipsync_${ep.id}`, targetHandle: 'audio_in', kind: 'audio', label: '对白音轨' },
    { id: `e_${ep.id}_ed_1`, from: `n_lipsync_${ep.id}`, to: `n_editor_${ep.id}`, kind: 'sequence', label: '口型成片' },
    { id: `e_${ep.id}_ed_2`, from: `n_vid_${s2Id}`, to: `n_editor_${ep.id}`, kind: 'sequence' },
    { id: `e_${ep.id}_ed_3`, from: `n_vid_${s3Id}`, to: `n_editor_${ep.id}`, kind: 'sequence' },
    { id: `e_${ep.id}_ed_a`, from: `n_audio_${ep.id}`, to: `n_editor_${ep.id}`, kind: 'audio', label: '混音+SRT' },
  ];

  ep.audioClips = [
    { id: `aud_${ep.id}_1`, track: 'dialogue', title: '林雾 · 开篇对白', shotId: s1Id, startSec: 0.3, durationSec: 3.0, volume: 0.94, muted: false, voiceOrSource: 'MiniMax · linwu_calm_cn', text: ep.shots[0].dialogue },
    { id: `aud_${ep.id}_2`, track: 'dialogue', title: '周船长 · 警告残声', shotId: s2Id, startSec: 3.8, durationSec: 3.2, volume: 0.86, muted: false, voiceOrSource: 'Radio 1.8kHz', text: ep.shots[1].dialogue },
    { id: `aud_${ep.id}_3`, track: 'sfx', title: '雾港暴雨环境底噪', shotId: s1Id, startSec: 0, durationSec: 7.5, volume: 0.5, muted: false, voiceOrSource: 'Foley · Rain' },
    { id: `aud_${ep.id}_4`, track: 'bgm', title: 'Suspense Cello Pulse', shotId: null, startSec: 0, durationSec: 11.0, volume: 0.25, muted: false, voiceOrSource: 'Auto-Duck 0.25' },
  ];

  return ep;
}

export const SCENE_PRODUCTION_ROUTES = Object.freeze([
  { id: 'pure_ai', label: '纯 AI 制作', shotMode: 'pure_ai', vfxOp: undefined },
  { id: 'white_stage_hybrid', label: '白棚混制', shotMode: 'hybrid_v2v', vfxOp: 'replace_bg' },
  { id: 'green_screen_hybrid', label: '绿幕混制', shotMode: 'hybrid_v2v', vfxOp: 'replace_bg' },
  { id: 'set_extension', label: '实景扩景', shotMode: 'hybrid_v2v', vfxOp: 'set_extension' },
  { id: 'live_plate', label: '纯实拍', shotMode: 'live_plate', vfxOp: undefined },
]);

export function mapSceneRouteToShotConfig(routeMode = 'pure_ai') {
  return SCENE_PRODUCTION_ROUTES.find((r) => r.id === routeMode) || SCENE_PRODUCTION_ROUTES[0];
}

/**
 * Industry 8-Color Breakdown extraction for a scene (Cast, Props, Wardrobe, Set Dressing, VFX, Sound, Stunts, Notes).
 */
export function extractScene8ColorElements(scene = {}, assets = []) {
  const existing = scene?.elements8;
  const text = `${scene.heading || ''} ${scene.location || ''} ${scene.summary || ''} ${scene.body || ''}`;
  const cast = Array.isArray(existing?.cast)
    ? existing.cast
    : Array.isArray(scene.cast)
      ? [...scene.cast]
      : [];
  const props = Array.isArray(existing?.props)
    ? existing.props
    : Array.isArray(scene.props)
      ? [...scene.props]
      : [];

  const uniq = (arr) => Array.from(new Set(arr.map((s) => String(s || '').trim()).filter(Boolean)));
  const extractMatches = (re) => {
    const out = [];
    let m;
    while ((m = re.exec(text)) !== null) {
      if (m[0]) out.push(m[0].trim());
    }
    return uniq(out);
  };

  const wardrobe = Array.isArray(existing?.wardrobe)
    ? existing.wardrobe
    : uniq([
        ...extractMatches(/(?:黑|白|红|蓝|灰|湿透|战损|古装|铠甲|长袍|西装|礼服|风衣|大衣|披风|斗篷|制服|官服|道袍|戏服)[^\s，。；、,.;!?]{0,4}/g),
        ...(Array.isArray(assets)
          ? assets
              .filter((a) => a.kind === 'character' && cast.includes(a.name))
              .flatMap((a) => (a.outfitVariants || []).filter((o) => (o.sceneCodes || []).includes(scene.sceneCode)).map((o) => `${a.name}:${o.name}`))
          : []),
      ]).slice(0, 8);

  const setDressing = Array.isArray(existing?.setDressing)
    ? existing.setDressing
    : uniq([
        scene.location ? `${scene.intExt ? `${scene.intExt}/` : ''}${scene.location}` : '',
        ...extractMatches(/(?:霓虹|路灯|大雨|暴雨|大雪|雾气|烛火|废墟|客栈|码头|宫殿|酒楼|船舱|街道|屋顶|绿幕|白棚)/g),
      ]).slice(0, 6);

  const vfx = Array.isArray(existing?.vfx)
    ? existing.vfx
    : uniq([
        ...(scene.vfx ? [scene.vfx] : []),
        ...extractMatches(/(?:特效|法术|魔法|火焰|雷电|爆炸|飞船|巨兽|坍塌|扩景|换景|威亚|绿幕|白棚|重打光|机甲|航拍全景)/g),
      ]).slice(0, 6);

  const sound = Array.isArray(existing?.sound)
    ? existing.sound
    : uniq([
        ...(scene.sound ? [scene.sound] : []),
        ...extractMatches(/(?:雷声|雨声|风声|脚步声|枪声|警笛|电话铃|心跳|爆炸声|剑鸣|海浪|钟声|配乐)/g),
      ]).slice(0, 6);

  const stunts = Array.isArray(existing?.stunts)
    ? existing.stunts
    : extractMatches(/(?:打斗|搏斗|追逐|跳楼|坠落|飞身|吊威亚|爆破|飙车|翻滚|剑斗|武打|刺杀)/g).slice(0, 6);

  const notes = Array.isArray(existing?.notes)
    ? existing.notes
    : scene.scriptDirty
      ? ['剧本飞页已修订，待同步下游镜头']
      : [];

  return {
    cast: uniq(cast),
    props: uniq(props),
    wardrobe,
    setDressing,
    vfx,
    sound,
    stunts,
    notes,
  };
}

export function recommendSceneProductionRoute(scene = {}, sceneShots = []) {
  const explicit = scene?.productionMode;
  if (explicit && SCENE_PRODUCTION_ROUTES.some((r) => r.id === explicit)) {
    return explicit;
  }
  const text = `${scene.heading || ''} ${scene.location || ''} ${scene.summary || ''} ${scene.body || ''} ${scene.vfx || ''}`.toLowerCase();
  if (/白棚|苹果箱|折叠桌|white stage/.test(text)) return 'white_stage_hybrid';
  if (/绿幕|蓝幕|green screen|chroma/.test(text)) return 'green_screen_hybrid';
  if (/扩景|威亚|穿帮|横店|实景延伸|set extension|wire/.test(text)) return 'set_extension';
  if (Array.isArray(sceneShots) && sceneShots.length > 0) {
    if (sceneShots.some((s) => s.productionMode === 'hybrid_v2v')) return 'set_extension';
    if (sceneShots.every((s) => s.productionMode === 'live_plate')) return 'live_plate';
  }
  if (/实拍|live plate/.test(text)) return 'live_plate';
  return 'pure_ai';
}

/**
 * Builds the Film Production Routing Board (顺场表路由中枢):
 * per-scene 8-color breakdown + production route + shot counts + call sheet markdown.
 */
export function buildSceneRoutingBoard(episodes = [], assets = []) {
  const routes = [];
  const counts = {
    pure_ai: 0,
    white_stage_hybrid: 0,
    green_screen_hybrid: 0,
    set_extension: 0,
    live_plate: 0,
  };

  for (const ep of Array.isArray(episodes) ? episodes : []) {
    const scenes =
      Array.isArray(ep.scenes) && ep.scenes.length > 0
        ? ep.scenes
        : (ep.breakdown || []).map((b, idx) => ({
            id: b.id || `sc_${ep.id}_${idx + 1}`,
            episodeId: ep.id,
            sceneNumber: idx + 1,
            sceneCode: b.sceneCode || `${ep.code}-${idx + 1}`,
            heading: b.heading || b.location || `场${idx + 1}`,
            location: b.location || b.heading || '未命名场景',
            intExt: b.intExt || '内',
            timeOfDay: b.timeOfDay || '日',
            summary: b.summary || '',
            body: '',
            cast: b.cast || [],
            props: b.props || [],
            vfx: b.vfx || '',
            sound: b.sound || '',
            productionMode: b.productionMode,
            elements8: b.elements8,
            scriptDirty: Boolean(b.scriptDirty),
          }));

    for (const sc of scenes) {
      const sceneShots = (ep.shots || []).filter(
        (s) => s.sceneId === sc.id || (sc.sceneCode && s.scene && s.scene.includes(sc.sceneCode))
      );
      const productionMode = recommendSceneProductionRoute(sc, sceneShots);
      counts[productionMode] = (counts[productionMode] || 0) + 1;
      const elements8 = extractScene8ColorElements(sc, assets);
      const lockedShotCount = sceneShots.filter((s) => s.ownership === 'locked').length;
      const dirtyShotCount = sceneShots.filter((s) => Boolean(s.dirtyReason)).length;
      const totalDurationSec = Number(
        sceneShots.reduce((acc, s) => acc + Math.max(0, Number(s.durationSec || 0)), 0).toFixed(1)
      );

      routes.push({
        sceneId: sc.id,
        episodeId: ep.id,
        episodeCode: ep.code,
        sceneCode: sc.sceneCode,
        heading: sc.heading || `${sc.intExt || ''}/${sc.timeOfDay || ''} · ${sc.location || ''}`,
        location: sc.location || sc.heading || '未命名场景',
        intExt: sc.intExt || '',
        timeOfDay: sc.timeOfDay || '',
        productionMode,
        scriptDirty: Boolean(sc.scriptDirty),
        shotCount: sceneShots.length,
        lockedShotCount,
        dirtyShotCount,
        totalDurationSec,
        elements8,
      });
    }
  }

  const totalScenes = routes.length;
  const aiOrHybrid =
    counts.pure_ai + counts.white_stage_hybrid + counts.green_screen_hybrid + counts.set_extension;

  return {
    routes,
    summary: {
      totalScenes,
      counts,
      aiOrHybridPct: totalScenes > 0 ? Math.round((aiOrHybrid / totalScenes) * 100) : 0,
      dirtySceneCount: routes.filter((r) => r.scriptDirty || r.dirtyShotCount > 0).length,
    },
  };
}

export function buildCallSheetMarkdown(project = {}, routingBoard = { routes: [], summary: {} }) {
  const modeLabel = (id) => SCENE_PRODUCTION_ROUTES.find((r) => r.id === id)?.label || id;
  const lines = [
    `# 日通告与顺场分流单 · 《${project.title || 'OpenStudio'}》`,
    '',
    `总场次：**${routingBoard.routes.length}** · 纯AI：**${routingBoard.summary?.counts?.pure_ai || 0}** · 白棚混制：**${routingBoard.summary?.counts?.white_stage_hybrid || 0}** · 绿幕混制：**${routingBoard.summary?.counts?.green_screen_hybrid || 0}** · 实景扩景：**${routingBoard.summary?.counts?.set_extension || 0}** · 纯实拍：**${routingBoard.summary?.counts?.live_plate || 0}**`,
    '',
    '| 集/场次 | 场景与内外日夜 | 制作路由 | 镜头数 | 角色 | 服装/道具 | 特效/动作 | 飞页状态 |',
    '| :--- | :--- | :---: | :---: | :--- | :--- | :--- | :---: |',
    ...routingBoard.routes.map((r) => {
      const wardProps = [...(r.elements8.wardrobe || []), ...(r.elements8.props || [])].slice(0, 4).join('、') || '—';
      const vfxStunt = [...(r.elements8.vfx || []), ...(r.elements8.stunts || [])].slice(0, 4).join('、') || '—';
      return `| ${r.episodeCode} · ${r.sceneCode} | ${r.intExt ? `${r.intExt}/${r.timeOfDay} · ` : ''}${r.location} | ${modeLabel(r.productionMode)} | ${r.shotCount}镜 (${r.totalDurationSec}s) | ${r.elements8.cast.join('、') || '—'} | ${wardProps} | ${vfxStunt} | ${r.scriptDirty ? '⚠ 飞页修订' : '正常'} |`;
    }),
  ];
  return lines.join('\n');
}

/**
 * Stripboard (顺场表): aggregates scenes across all 100 episodes by location & lighting
 * so production teams reuse locked 3D sets, scene anchors, and cast outfits maximally.
 */
export function buildStripboard(episodes) {
  const map = new Map();
  for (const ep of episodes || []) {
    const hasBreakdown = ep.breakdown && ep.breakdown.length > 0;
    const hasLocation = Boolean(ep.primaryLocation && ep.primaryLocation.trim());
    if (!hasBreakdown && !hasLocation) continue;
    const rows = hasBreakdown
      ? ep.breakdown
      : [
          {
            sceneCode: `${ep.code}-SC01`,
            heading: ep.primaryLocation.trim(),
            cast: [],
            props: [],
            vfx: '',
            sound: '',
          },
        ];

    for (const row of rows) {
      const key = (row.heading || '未命名场景').trim();
      if (!map.has(key)) {
        map.set(key, {
          location: key,
          sceneCount: 0,
          episodes: [],
          castSet: new Set(),
          propsSet: new Set(),
          tiers: new Set(),
        });
      }
      const bucket = map.get(key);
      bucket.sceneCount += 1;
      if (!bucket.episodes.includes(ep.code)) bucket.episodes.push(ep.code);
      for (const c of row.cast || []) bucket.castSet.add(c);
      for (const p of row.props || []) bucket.propsSet.add(p);
      bucket.tiers.add(ep.productionTier || 'hook_free');
    }
  }

  return Array.from(map.values())
    .map((b) => ({
      location: b.location,
      sceneCount: b.sceneCount,
      episodeCount: b.episodes.length,
      episodes: b.episodes,
      cast: Array.from(b.castSet),
      props: Array.from(b.propsSet),
      reuseRatio: Number(((b.sceneCount / Math.max(1, episodes.length)) * 100).toFixed(1)),
      hasPaywallHook: b.tiers.has('hook_free') || b.tiers.has('paywall_gate'),
    }))
    .sort((a, b) => b.sceneCount - a.sceneCount);
}

/**
 * Format seconds as MM:SS.t timecode for extracted shot skeletons.
 */
function formatSkeletonTimecode(sec) {
  const safe = Math.max(0, Number(sec) || 0);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  const whole = Math.floor(rem);
  const tenth = Math.floor((rem - whole) * 10);
  return `${String(mins).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${tenth}`;
}

/**
 * Adaptation & Deconstruction Structurer:
 * Clearly distinguishes:
 *  1. Real FFmpeg-extracted audiovisual skeletons (`analysisMode: 'ffmpeg_deconstruct'`)
 *     produced from local video files (real keyframes, cut timecodes, pacing rhythm).
 *  2. Pure text-outline heuristic structuring (`analysisMode: 'text_outline'`)
 *     that structures the user's own text beats without fabricating fake video analysis.
 */
export function analyzeAdaptationReference(sourceInput, sourceType = 'text') {
  const nowIso = new Date().toISOString();

  // Mode 1: Real FFmpeg-extracted video skeleton object
  if (sourceInput && typeof sourceInput === 'object' && Array.isArray(sourceInput.shots)) {
    const rawShots = sourceInput.shots;
    const totalDuration = Number(
      sourceInput.durationSec ||
        rawShots.reduce((sum, s) => sum + (Number(s.durationSec) || 0), 0)
    );
    const title = String(sourceInput.title || sourceInput.sourceTitle || '本地视频扒片骨架').trim();
    const shotCount = rawShots.length;
    const avgShotSec = shotCount > 0 ? Number((totalDuration / shotCount).toFixed(1)) : 0;
    const isVertical =
      Number(sourceInput.height || 0) > Number(sourceInput.width || 0) &&
      Number(sourceInput.width || 0) > 0;
    const aspectLabel = isVertical ? '9:16 竖屏' : '16:9 横屏';

    const causalityChain = rawShots.slice(0, 8).map((shot, idx) => {
      const startTc = formatSkeletonTimecode(shot.startSec ?? 0);
      const endTc = formatSkeletonTimecode(
        shot.endSec ?? Number(shot.startSec || 0) + Number(shot.durationSec || 0)
      );
      const role = shot.pacingRole || `镜头 #${idx + 1}`;
      const framing = shot.framingHint ? `景别建议：${shot.framingHint}。` : '';
      const promptHint = shot.suggestedPrompt ? `画面结构：${shot.suggestedPrompt}` : '可替换为当前项目角色/场景资产重拍。';
      return {
        beat: `S${String(idx + 1).padStart(2, '0')} · ${startTc}–${endTc} (${role})`,
        observation: `${framing}${promptHint}`.trim(),
      };
    });

    return {
      id: sourceInput.id || `adapt_${Date.now().toString(36)}`,
      analysisMode: 'ffmpeg_deconstruct',
      sourceTitle: title,
      sourceType: 'local_video',
      sourceRaw: String(sourceInput.sourcePath || title),
      sourcePath: sourceInput.sourcePath || '',
      durationSec: Number(totalDuration.toFixed(2)),
      width: Number(sourceInput.width || 0) || undefined,
      height: Number(sourceInput.height || 0) || undefined,
      fps: Number(sourceInput.fps || 0) || undefined,
      shots: rawShots,
      createdAt: sourceInput.createdAt || nowIso,
      causalityChain,
      directions: [
        {
          id: 'dir_asset_swap_clone',
          title: `方向 A · 等节奏资产换核复刻（${shotCount} 镜 · ${totalDuration.toFixed(1)}s）`,
          genre: `实测节奏复刻 · ${aspectLabel}`,
          keptStructure: `1:1 锁定 FFmpeg 实测 ${shotCount} 镜切点与平均 ${avgShotSec}s 镜头时长`,
          worldPivot: '保留原片视听剪辑节奏，逐镜映射替换为当前项目的角色、场景与道具一致性资产。',
        },
        {
          id: 'dir_hybrid_real_ai',
          title: '方向 B · 实拍混剪 + AI 局部补镜',
          genre: `增强真实混剪 · ${aspectLabel}`,
          keptStructure: `沿用原片开场钩子与高潮切点密度，混排 MediaPool 实拍与 AI 生成镜头`,
          worldPivot: '关键节奏位使用本机实拍素材，过场与特效空镜交由视频模型或代码动效字卡补齐。',
        },
        {
          id: 'dir_tight_hook_cut',
          title: '方向 C · 紧凑快剪提速版（高留存节奏）',
          genre: `高密度快剪 · ${aspectLabel}`,
          keptStructure: '压缩铺垫镜头时长，前置最具视觉冲击力的景别切点',
          worldPivot: '适合预告片、信息流投放或 15s–25s 强钩子版本，一键编译入画布精修。',
        },
      ],
    };
  }

  // Mode 2: Pure text-outline heuristic structuring (no fake video analysis)
  const clean = String(sourceInput || '').trim();
  const isUrl = /^https?:\/\//i.test(clean);

  if (isUrl) {
    let host = '外部链接';
    try {
      host = new URL(clean).hostname || host;
    } catch {
      host = '外部链接';
    }
    return {
      id: `adapt_${Date.now().toString(36)}`,
      analysisMode: 'text_outline',
      sourceTitle: `来源记录 (${host}) · 未抓取视频流`,
      sourceType: 'url_note',
      sourceRaw: clean,
      shots: [],
      createdAt: nowIso,
      causalityChain: [
        {
          beat: '提示 · 未执行远程视频扒片',
          observation:
            '当前输入为外部网页链接，本地纯文本拆解不会伪造该视频的镜头内容；请下载视频到本地或从「本地媒体池」选择 .mp4/.mov/.mkv 文件，使用「真机 FFmpeg 逐镜扒片」提取真实关键帧与切点。',
        },
        {
          beat: '替代方案 · 粘贴文字拉片笔记',
          observation:
            '若暂不方便下载视频，可直接粘贴你的文字拉片笔记或剧情梗概（按句号/换行分段），系统会按你的实际文本切分为结构化节拍。',
        },
      ],
      directions: [
        {
          id: 'dir_text_outline_base',
          title: '方向 A · 基于当前项目资产新建结构草稿',
          genre: '纯文本骨架占位',
          keptStructure: '仅保留基础起承转合 4 节拍框架，等待补充本地参考视频或文字细纲',
          worldPivot: '编译后将使用当前项目已配置的世界观与角色资产初始化画布节点。',
        },
      ],
    };
  }

  const effectiveText = clean || '空白文本梗概';
  const topic = effectiveText.replace(/\s+/g, ' ').slice(0, 28);
  const rawClauses = effectiveText
    .split(/[\r\n。！？!?；;]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const stageNames = [
    '节拍 1 · 开场建立 / 视觉钩子',
    '节拍 2 · 冲突升级 / 信息推进',
    '节拍 3 · 关键转折 / 动作高潮',
    '节拍 4 · 情绪落点 / 收尾钩子',
  ];

  const causalityChain = [];
  if (rawClauses.length === 0) {
    causalityChain.push({
      beat: stageNames[0],
      observation: '尚未提供具体文本内容；请输入按句分段的剧情梗概，或切换至「真机 FFmpeg 扒片」导入本地参考视频。',
    });
  } else if (rawClauses.length <= 4) {
    rawClauses.forEach((clause, idx) => {
      causalityChain.push({
        beat: stageNames[idx] || `节拍 ${idx + 1}`,
        observation: clause,
      });
    });
  } else {
    // Group user's own clauses evenly across 4 narrative beats without inventing unrelated plot
    const chunkSize = Math.ceil(rawClauses.length / 4);
    for (let i = 0; i < 4; i++) {
      const slice = rawClauses.slice(i * chunkSize, (i + 1) * chunkSize);
      if (slice.length > 0) {
        causalityChain.push({
          beat: stageNames[i],
          observation: slice.join('；'),
        });
      }
    }
  }

  return {
    id: `adapt_${Date.now().toString(36)}`,
    analysisMode: 'text_outline',
    sourceTitle: `文本骨架 · ${topic}${effectiveText.length > 28 ? '…' : ''}`,
    sourceType: sourceType === 'url' ? 'url_note' : (sourceType || 'text'),
    sourceRaw: effectiveText,
    shots: [],
    createdAt: nowIso,
    causalityChain,
    directions: [
      {
        id: 'dir_text_faithful',
        title: `方向 A · 忠实文本骨架编排（${causalityChain.length} 节拍）`,
        genre: '文本结构映射 · 原比例',
        keptStructure: `按你输入的 ${causalityChain.length} 段核心内容顺序生成镜头节点，不掺杂无关剧情`,
        worldPivot: `围绕「${topic}」绑定当前项目资产库中的角色、场景与风格设定编译画布。`,
      },
      {
        id: 'dir_text_fast_hook',
        title: '方向 B · 强钩子快节奏改编',
        genre: '短片 / 信息流节奏',
        keptStructure: '将最高冲突句前置至开场 3 秒，压缩过渡段，强化特写与动作切点',
        worldPivot: `基于「${topic}」重排叙事顺序，适合高完播率竖屏短片或预告开场。`,
      },
      {
        id: 'dir_text_cinematic',
        title: '方向 C · 电影感视听展开版',
        genre: '电影叙事节奏',
        keptStructure: '为每段文本补充环境建立镜头（Establishing）与反应特写（Reaction）',
        worldPivot: `以「${topic}」为核心骨架，拉长情绪铺垫并预留代码动效字卡与音轨空间。`,
      },
    ],
  };
}
