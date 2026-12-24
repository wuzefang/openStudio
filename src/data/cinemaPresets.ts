/**
 * OpenStudio — Cinema Studio Optical Stack, DoP Visual Motion Cards & Model-Dialect Compiler
 *
 * Replaces raw prompt guesswork with tactile film-set cinematography controls
 * (Camera Body / Film Stock, Focal Length, Lighting Mood, and 12 visual DoP motion cards)
 * compiled cleanly into model-aware director prompts.
 */

export interface OpticalStackConfig {
  cameraBody: string;
  focalLength: string;
  aperture: string;
  lightingMood: string;
}

export interface OpticalOption {
  id: string;
  label: string;
  badge: string;
  promptEn: string;
  promptZh: string;
}

export interface DopMotionCard {
  id: string;
  label: string;
  enTag: string;
  cameraMoveValue: string;
  hint: string;
  promptEn: string;
  /** Compact 64x36 SVG path preview depicting camera trajectory */
  svgType:
    | 'dolly_in'
    | 'pull_out'
    | 'dolly_zoom'
    | 'orbit'
    | 'fpv'
    | 'crane_up'
    | 'truck'
    | 'handheld'
    | 'whip_pan'
    | 'bullet_time'
    | 'tilt_up'
    | 'static';
}

export const DEFAULT_OPTICAL_STACK: OpticalStackConfig = {
  cameraBody: 'arri_alexa_35',
  focalLength: '35mm',
  aperture: 'f/1.8',
  lightingMood: 'sodium_rain',
};

export const CAMERA_BODY_PRESETS: OpticalOption[] = [
  {
    id: 'arri_alexa_35',
    label: 'ARRI Alexa 35',
    badge: '电影数字',
    promptEn: 'Shot on ARRI Alexa 35, anamorphic cinema sensor, rich dynamic range, natural skin texture',
    promptZh: 'ARRI Alexa 35 电影机质感，宽动态范围，真实自然皮肤纹理',
  },
  {
    id: 'kodak_500t',
    label: '35mm Kodak 500T',
    badge: '胶片颗粒',
    promptEn: 'Shot on Kodak Vision3 500T 35mm film, fine organic halation and subtle film grain, tungsten cinema color',
    promptZh: '35mm Kodak 500T 胶片质感，细腻光晕与自然颗粒，电影钨丝色调',
  },
  {
    id: 'red_vraptor',
    label: 'RED V-Raptor 8K',
    badge: '锐利商业',
    promptEn: 'Shot on RED V-Raptor 8K VV, crisp micro-contrast, high-end commercial cinema grading',
    promptZh: 'RED V-Raptor 8K 锐利商业大片质感，高反差微细节',
  },
  {
    id: 'imax_65mm',
    label: 'IMAX 65mm',
    badge: '史诗画幅',
    promptEn: 'Shot on IMAX 65mm large format, monumental spatial depth, ultra-clean theatrical resolution',
    promptZh: 'IMAX 65mm 大画幅史诗空间纵深，院线级细节',
  },
  {
    id: 'sony_venice_2',
    label: 'Sony Venice 2',
    badge: '夜景暗光',
    promptEn: 'Shot on Sony Venice 2 dual-base ISO, clean low-light shadow roll-off, authentic nocturnal cinema',
    promptZh: 'Sony Venice 2 暗光夜景映画，通透暗部层次',
  },
  {
    id: 'vintage_ccd',
    label: '复古 DV / CCD',
    badge: '千禧纪实',
    promptEn: 'Shot on early-2000s handheld CCD digital camera, nostalgic flash bloom, candid raw realism',
    promptZh: '千禧复古 CCD 纪实质感，真实抓拍光感',
  },
];

export const FOCAL_LENGTH_PRESETS: OpticalOption[] = [
  { id: '16mm', label: '16mm', badge: '超广张力', promptEn: '16mm ultra-wide lens with dramatic spatial perspective', promptZh: '16mm 超广角强透视张力' },
  { id: '24mm', label: '24mm', badge: '广角环境', promptEn: '24mm wide-angle cinema lens establishing environment depth', promptZh: '24mm 广角交代环境纵深' },
  { id: '35mm', label: '35mm', badge: '人文叙事', promptEn: '35mm prime anamorphic lens, balanced storytelling perspective', promptZh: '35mm 变形宽银幕叙事焦段' },
  { id: '50mm', label: '50mm', badge: '标准人眼', promptEn: '50mm standard cinema prime, natural proportions and soft bokeh', promptZh: '50mm 标准定焦自然比例' },
  { id: '85mm', label: '85mm', badge: '人像浅景深', promptEn: '85mm portrait telephoto lens, creamy shallow depth of field isolating subject', promptZh: '85mm 人像中长焦奶油浅景深' },
  { id: '135mm', label: '135mm', badge: '长焦压缩', promptEn: '135mm telephoto compression, stacked background layers and tight emotional focus', promptZh: '135mm 长焦空间压缩情绪聚焦' },
];

export const APERTURE_PRESETS = ['f/1.4', 'f/1.8', 'f/2.8', 'f/4.0', 'f/8.0'] as const;

export const LIGHTING_MOOD_PRESETS: OpticalOption[] = [
  {
    id: 'sodium_rain',
    label: '钠灯冷暖雨夜',
    badge: '悬疑黑色',
    promptEn: 'wet asphalt reflections, warm amber sodium streetlight against cold steel-blue mist, neo-noir chiaroscuro',
    promptZh: '湿润沥青反光，暖琥珀钠灯与冷钢蓝海雾对撞，新黑色明暗',
  },
  {
    id: 'rembrandt',
    label: '伦勃朗明暗',
    badge: '戏剧人像',
    promptEn: 'Rembrandt directional key light with sculpted facial shadows, restrained moody contrast',
    promptZh: '伦勃朗侧逆主光，雕塑感面部明暗对比',
  },
  {
    id: 'natural_soft',
    label: '自然电影柔光',
    badge: '写实通透',
    promptEn: 'soft diffused window daylight, natural volumetric air, gentle highlight roll-off',
    promptZh: '自然柔和漫射光，空气通透感与克制高光过渡',
  },
  {
    id: 'rim_silhouette',
    label: '逆光轮廓剪影',
    badge: '强情绪',
    promptEn: 'strong golden-hour or spotlight rim backlight carving crisp silhouette edges through atmospheric haze',
    promptZh: '强烈逆光勾勒人物轮廓边缘，空气微尘体积光',
  },
  {
    id: 'cyber_contrast',
    label: '霓虹冷暖对撞',
    badge: '赛博都市',
    promptEn: 'controlled teal-and-magenta urban practical neon reflections, atmospheric depth haze',
    promptZh: '克制青橙/霓虹实景反光，层次雾气纵深',
  },
  {
    id: 'overcast_cool',
    label: '清冷阴天散射',
    badge: '文艺克制',
    promptEn: 'overcast desaturated cool daylight, soft shadowless realism, Nordic cinema palette',
    promptZh: '低饱和清冷阴天散射光，克制写实电影调色',
  },
];

export const DOP_MOTION_CARDS: DopMotionCard[] = [
  {
    id: 'dolly_in',
    label: '缓推',
    enTag: 'DOLLY IN',
    cameraMoveValue: '缓推',
    hint: '匀速贴近主体，放大情绪张力',
    promptEn: 'smooth slow dolly-in toward the subject, building quiet dramatic tension',
    svgType: 'dolly_in',
  },
  {
    id: 'pull_out',
    label: '缓拉',
    enTag: 'PULL OUT',
    cameraMoveValue: '缓拉',
    hint: '缓缓后撤揭示全局与孤独感',
    promptEn: 'controlled slow dolly pull-out revealing the surrounding environment',
    svgType: 'pull_out',
  },
  {
    id: 'dolly_zoom',
    label: '希区柯克变焦',
    enTag: 'DOLLY ZOOM',
    cameraMoveValue: '希区柯克变焦',
    hint: '推轨反拉焦，瞬间制造眩晕冲击',
    promptEn: 'cinematic Hitchcock dolly zoom (vertigo effect), background warping while subject stays locked in frame',
    svgType: 'dolly_zoom',
  },
  {
    id: 'orbit',
    label: '环绕',
    enTag: 'ORBIT 360°',
    cameraMoveValue: '环绕',
    hint: '平滑弧线绕拍，突出英雄/对峙气场',
    promptEn: 'fluid orbital arc camera movement sweeping smoothly around the subject',
    svgType: 'orbit',
  },
  {
    id: 'fpv',
    label: 'FPV 穿越',
    enTag: 'FPV DIVE',
    cameraMoveValue: 'FPV 穿越',
    hint: '高速低空穿梭，强烈临场冲击',
    promptEn: 'dynamic low-altitude FPV drone fly-through with smooth banking momentum',
    svgType: 'fpv',
  },
  {
    id: 'crane_up',
    label: '摇臂升降',
    enTag: 'CRANE UP',
    cameraMoveValue: '摇臂升降',
    hint: '高空俯瞰起幅或宏大落幅',
    promptEn: 'sweeping cinema crane ascent transitioning from eye-level to elevated overlook',
    svgType: 'crane_up',
  },
  {
    id: 'truck',
    label: '横移跟拍',
    enTag: 'TRUCK FOLLOW',
    cameraMoveValue: '横移',
    hint: '侧向轨道同步跟拍前景视差',
    promptEn: 'lateral tracking truck shot sliding parallel to subject with rich foreground parallax',
    svgType: 'truck',
  },
  {
    id: 'handheld',
    label: '手持呼吸',
    enTag: 'HANDHELD',
    cameraMoveValue: '手持跟拍',
    hint: '贴身微晃纪实感，增强紧迫情绪',
    promptEn: 'intimate shoulder-mounted handheld camera with subtle organic breathing motion',
    svgType: 'handheld',
  },
  {
    id: 'whip_pan',
    label: '甩镜转场',
    enTag: 'WHIP PAN',
    cameraMoveValue: '甩镜',
    hint: '高速横甩带动态模糊切入下一视线',
    promptEn: 'energetic whip pan with crisp directional motion blur snapping onto the focal subject',
    svgType: 'whip_pan',
  },
  {
    id: 'bullet_time',
    label: '子弹时间',
    enTag: 'BULLET TIME',
    cameraMoveValue: '子弹时间',
    hint: '主体极慢定格同时机位高速弧掠',
    promptEn: 'hyper-slow-motion bullet-time freeze while the camera rapidly sweeps around suspended droplets and debris',
    svgType: 'bullet_time',
  },
  {
    id: 'tilt_up',
    label: '慢仰揭示',
    enTag: 'TILT UP',
    cameraMoveValue: '仰摇',
    hint: '自下而上缓慢抬镜揭示压迫感',
    promptEn: 'deliberate upward cinema tilt revealing vertical scale and presence',
    svgType: 'tilt_up',
  },
  {
    id: 'static',
    label: '锁定静帧',
    enTag: 'LOCKED STATIC',
    cameraMoveValue: '固定',
    hint: '三脚架纹丝不动，全靠画面表演叙事',
    promptEn: 'locked-off tripod static frame, zero camera shake, disciplined composition',
    svgType: 'static',
  },
];

export function findOpticalOption(list: OpticalOption[], id?: string): OpticalOption {
  return list.find((o) => o.id === id) || list[0];
}

export function findDopMotionByValue(moveValue?: string): DopMotionCard {
  const clean = String(moveValue || '').trim().toLowerCase();
  if (!clean) return DOP_MOTION_CARDS[0];
  return (
    DOP_MOTION_CARDS.find(
      (c) =>
        c.id === clean ||
        c.cameraMoveValue.toLowerCase() === clean ||
        c.label.toLowerCase() === clean ||
        c.enTag.toLowerCase() === clean
    ) ||
    DOP_MOTION_CARDS.find((c) => clean.includes(c.label.toLowerCase()) || c.cameraMoveValue.toLowerCase().includes(clean)) ||
    DOP_MOTION_CARDS[0]
  );
}

/**
 * Compile Cinema Studio Optical Stack + DoP Motion Card into model-aware prompt syntax.
 * Automatically adapts phrasing dialect for Seedance / Kling / Veo / Wan / Sora / generic models.
 */
export function compileCinemaOpticalPrompt({
  optical,
  cameraMove,
  targetModel = '',
}: {
  optical?: Partial<OpticalStackConfig> | null;
  cameraMove?: string;
  targetModel?: string;
}): {
  visualTag: string;
  videoDirective: string;
  hudSummary: string;
} {
  const merged: OpticalStackConfig = {
    cameraBody: optical?.cameraBody || DEFAULT_OPTICAL_STACK.cameraBody,
    focalLength: optical?.focalLength || DEFAULT_OPTICAL_STACK.focalLength,
    aperture: optical?.aperture || DEFAULT_OPTICAL_STACK.aperture,
    lightingMood: optical?.lightingMood || DEFAULT_OPTICAL_STACK.lightingMood,
  };

  const body = findOpticalOption(CAMERA_BODY_PRESETS, merged.cameraBody);
  const focal = findOpticalOption(FOCAL_LENGTH_PRESETS, merged.focalLength);
  const lighting = findOpticalOption(LIGHTING_MOOD_PRESETS, merged.lightingMood);
  const dop = findDopMotionByValue(cameraMove);
  const modelLower = String(targetModel || '').toLowerCase();

  const hudSummary = `${body.label} · ${focal.label} ${merged.aperture} · ${dop.enTag}`;

  // Visual / keyframe prompt segment (Chinese-friendly + optical anchors)
  const visualTag = `[光学:${body.label} ${focal.label} ${merged.aperture} | 布光:${lighting.label}] ${body.promptZh}，${focal.promptZh}，${lighting.promptZh}`;

  // Video motion directive adapted by target video model dialect
  let videoDirective: string;
  if (modelLower.includes('seedance') || modelLower.includes('jimeng') || modelLower.includes('doubao')) {
    // Seedance responds best to crisp Chinese cinematography & single clear camera path
    videoDirective = `[电影机:${body.label} ${focal.label} ${merged.aperture} · 运镜:${dop.label}(${dop.enTag}) · 布光:${lighting.label}] ${dop.hint}，单一稳定镜头轨迹，${lighting.promptZh}。`;
  } else if (modelLower.includes('kling') || modelLower.includes('可灵')) {
    videoDirective = `[Camera: ${dop.enTag} | Lens: ${focal.label} ${merged.aperture} | Look: ${body.label}] ${dop.promptEn}; ${lighting.promptEn}.`;
  } else if (modelLower.includes('veo') || modelLower.includes('sora') || modelLower.includes('runway')) {
    videoDirective = `${body.promptEn}, ${focal.promptEn} at ${merged.aperture}. Camera motion: ${dop.promptEn}. Lighting: ${lighting.promptEn}.`;
  } else {
    videoDirective = `[${body.label} · ${focal.label} ${merged.aperture} · ${dop.enTag}] ${dop.promptEn}, ${lighting.promptZh}.`;
  }

  return { visualTag, videoDirective, hudSummary };
}
