/**
 * OpenStudio — Production Visual Style Preset Library (`server/stylePresets.mjs`)
 *
 * One-click visual style lock for AI comic drama (漫剧), short drama (短剧),
 * commercial spots, and cinematic film workflows.
 */

export const VISUAL_STYLE_PRESETS = Object.freeze([
  {
    id: 'guoman_thick',
    name: '国漫厚涂',
    category: '漫剧',
    accent: '#e11d48',
    stylePrompt:
      'Chinese donghua thick-paint anime aesthetic, crisp cel-shaded lineart with rich painterly volumetric lighting, dramatic rim light, high-detail silk and armor textures, consistent character face proportions, 4K master',
  },
  {
    id: 'jp_cel_anime',
    name: '日漫赛璐璐',
    category: '漫剧',
    accent: '#2563eb',
    stylePrompt:
      'High-budget theatrical Japanese 2D cel animation style, Makoto Shinkai atmospheric sky lighting, clean ink outlines, expressive anime eyes, vivid color harmony, film grain subtlety, zero 3D plastic look',
  },
  {
    id: 'kr_webtoon',
    name: '韩漫都市',
    category: '漫剧',
    accent: '#9333ea',
    stylePrompt:
      'Korean webtoon manhwa vertical comic style, sharp glamorous character facial features, clean fashion silhouette, soft studio gradient shading, glossy highlights, modern urban drama mood',
  },
  {
    id: 'ue5_xianxia',
    name: '3D 虚幻国风',
    category: '漫剧',
    accent: '#0891b2',
    stylePrompt:
      'Unreal Engine 5 Chinese xianxia 3D CG animation, subsurface skin scattering, intricate embroidered hanfu fabric simulation, ethereal mist and volumetric god rays, cinematic shallow depth of field',
  },
  {
    id: 'cinema_35mm',
    name: '35mm 电影实拍',
    category: '短剧',
    accent: '#d97706',
    stylePrompt:
      '35mm Kodak Vision3 500T film cinematography, ARRI Alexa 35 natural skin tone, anamorphic lens bokeh, motivated practical lighting, restrained cinematic color grading, lifelike photorealism',
  },
  {
    id: 'neo_noir',
    name: '新黑色悬疑',
    category: '短剧',
    accent: '#475569',
    stylePrompt:
      'Neo-noir thriller cinematography, wet asphalt neon reflections, high-contrast teal shadows and warm sodium amber highlights, moody rain haze, dramatic chiaroscuro key light',
  },
  {
    id: 'cyber_neon',
    name: '赛博霓虹',
    category: '影视',
    accent: '#06b6d4',
    stylePrompt:
      'Cyberpunk megacity cinema look, rain-slicked futuristic streets, magenta and cyan holographic reflections, volumetric fog, sharp lens flares, ultra-detailed sci-fi materials',
  },
  {
    id: 'ink_wuxia',
    name: '水墨武侠',
    category: '漫剧',
    accent: '#334155',
    stylePrompt:
      'Chinese ink-wash martial arts cinema, expressive sumi-e brush strokes blended with misty mountain atmosphere, muted parchment palette with crimson accent splashes, poetic negative space',
  },
  {
    id: 'pixar_3d',
    name: '3D 治愈动画',
    category: '影视',
    accent: '#16a34a',
    stylePrompt:
      'Feature-film 3D stylized animation, appealing expressive character proportions, warm global illumination, tactile cloth and fur micro-details, rich cinematic bounce light',
  },
  {
    id: 'commercial_macro',
    name: '商业大片微距',
    category: '商业',
    accent: '#ea580c',
    stylePrompt:
      'Luxury commercial tabletop cinematography, 100mm macro lens crispness, studio softbox specular rim lighting, ultra-clean product surface fidelity, high-contrast editorial look',
  },
]);

export function findStylePreset(id) {
  return VISUAL_STYLE_PRESETS.find((p) => p.id === id) || null;
}
