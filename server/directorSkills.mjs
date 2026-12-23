/**
 * Auteur 3.0 — Built-in Director Methodology Skills (`directorSkills.mjs`)
 *
 * 7 concise, production-ready AIGC director methodologies injected dynamically
 * into the Director Agent system prompt based on `workspaceLens`, user prompt
 * intent, and user-enabled workspace skills.
 *
 * Zero third-party dependencies. Pure Node 22 ESM.
 */

export const DIRECTOR_SKILLS = Object.freeze({
  image_design: Object.freeze({
    id: 'image_design',
    title: '视觉生图与角色锁脸规范 (Image Design)',
    lenses: ['image_design', 'free_canvas'],
    keywords: [
      '生图', '海报', '主视觉', 'kv', '封面', '插画', '构图', '光影', '三视图',
      '锁脸', '角色设计', '定妆', '摄影', '质感', '留白', '精修', 'poster', 'image', 'turnaround',
    ],
    rules: [
      '构图明确主视觉焦点与前景/中景/背景景深层次；商业海报与封面须在顶部或底部预留干净的标题与文案安全留白区。',
      '提示词必须显式写清镜头焦段与机位（如 35mm 纪实 / 85mm 人像浅景深 / 俯拍微距）、主辅光方向与色温对比（如冷青轮廓光 + 暖琥珀主光）。',
      '多镜头复用角色或产品时，先建 `character_turnaround` 三视图（正/侧/背 + 固定发型/服装/材质锚点）并锁定，再派生下游场景图。',
    ],
  }),

  commercial_promo: Object.freeze({
    id: 'commercial_promo',
    title: '15~30s 商业宣传片 / TVC 方法论 (Commercial Promo)',
    lenses: ['short_film', 'free_canvas'],
    keywords: [
      '宣传片', '广告', 'tvc', '带货', '产品片', '品牌片', '商业', '种草', '卖点',
      '转化', '口播', '落版', 'cta', 'promo', 'commercial', 'ugc', 'ad',
    ],
    rules: [
      '严格遵循 4 段黄金转化节奏：0~3s 强痛点/视觉奇观钩子 → 4~12s 产品微距质感与核心场景价值 → 13~22s 口播背书/对比验证/字幕强化 → 尾 3s 品牌 Slogan + 行动号召 CTA 落版。',
      '禁止掺杂无关虚构剧情或短剧角色；画面聚焦真实使用场景、材质微距、光影高级感与清晰的卖点递进。',
      '单镜头 2.5~4s 保持高信息密度；配音口播干脆利落，CTA 画面预留 Logo 与引导文案区域。',
    ],
  }),

  music_mv: Object.freeze({
    id: 'music_mv',
    title: '音乐 MV 与音画节拍编排 (Music MV)',
    lenses: ['audio_mv'],
    keywords: [
      'mv', '音乐', '节拍', 'bpm', '副歌', '主歌', '鼓点', '卡点', '歌词',
      '旋律', 'drop', '配乐', 'music', 'song', 'beat', 'rhythm',
    ],
    rules: [
      '先定主音轨与 BPM 节拍结构（Intro / Verse 主歌 / Pre-Chorus / Chorus 副歌 / Drop / Outro），镜头时长按拍数对齐（如 120BPM 下 4 拍=2s、8 拍=4s）。',
      '主歌保持克制氛围、低饱和/慢推镜头营造呼吸感；副歌与 Drop 爆发强烈光色反差、大幅度运镜与密集卡点切镜。',
      '音频节点作为上游时间基准，画面节奏、光影闪烁与转场严格对齐音乐情绪峰值。',
    ],
  }),

  short_film: Object.freeze({
    id: 'short_film',
    title: '短片叙事与电影视听语言 (Short Film)',
    lenses: ['short_film'],
    keywords: [
      '短片', '微电影', '纪录片', '三幕', '电影感', '视听', '轴线', '景别',
      '运镜', '转场', '光色', 'short film', 'cinema', 'cinematic',
    ],
    rules: [
      '以视觉三幕组织情绪弧光：起（建立空间与人物处境）→ 承转（核心冲突递进与视角反转）→ 合（情绪落点与余韵留白）。',
      '景别交替推进：大远景/全景定空间 → 中景推进动作与互动 → 特写承载核心情绪与关键道具，避免连续同景别单调平铺。',
      '守住 180° 轴线规则与相邻镜头的光源方向、主色调连续性，转场优先动作匹配剪辑或声音先行（J-Cut / L-Cut）。',
    ],
  }),

  short_drama: Object.freeze({
    id: 'short_drama',
    title: '短剧 / 精品剧集工业制片规范 (Short Drama & Series)',
    lenses: ['short_drama', 'cinema_series'],
    keywords: [
      '短剧', '漫剧', '剧集', '长剧', '分集', '爽点', '反转', '悬念', '卡点',
      '剧本', '分镜', '集尾', '连载', 'drama', 'series', 'episode', 'cliffhanger',
    ],
    rules: [
      '前 3 秒必须抛出强视觉/强台词黄金钩子；每 15~25 秒埋设一次信息揭露或情绪反转，集尾定格高悬念卡点。',
      '资产先行：先建立角色三视图与核心场景锚点并开启 `consistencyLock`，再批量生成分镜与视频，严防人脸与场景漂移。',
      '成本分层选模：3s 钩子、情绪大特写与口型对白用高精度旗舰模型；过渡空镜与中远景选用高性价比快速模型。',
    ],
  }),

  audio_voiceover: Object.freeze({
    id: 'audio_voiceover',
    title: '多轨配音、SFX 与混音闪避规范 (Audio & Voiceover)',
    lenses: ['audio_mv', 'short_film', 'short_drama', 'cinema_series'],
    keywords: [
      '配音', '口播', '台词', '旁白', '音效', 'sfx', 'bgm', '混音', '闪避',
      '音频', '音色', 'tts', 'voice', 'audio', 'dialogue', 'dubbing',
    ],
    rules: [
      '对白与口播按中文 3.5~4.5 字/秒精确匹配镜头时长，提示词中注明语气、语速与停顿情绪（如压低语速/克制/激昂）。',
      '坚持三层声音架构：A1 清晰人声对白/口播 + A2 空间环境底噪与动作 SFX（脚步/金属/雨声/转场 Whoosh）+ A3 情绪 BGM。',
      '混音闪避规范：有人声对白覆盖的区段，BGM 音量必须压低（ducking）至 0.25 以下，保证人声穿透力与主次分明。',
    ],
  }),

  canvas_wiring_audit: Object.freeze({
    id: 'canvas_wiring_audit',
    title: '无限画布原子搭图与连线审计 (Canvas Wiring Audit)',
    lenses: ['free_canvas', 'image_design', 'audio_mv', 'short_film', 'short_drama', 'cinema_series'],
    keywords: [
      '画布', '工作流', '搭', '连线', '节点', '流程', '流水线', '拓扑', '排布',
      '批量', '重做', '检查', '审计', 'canvas', 'workflow', 'dag', 'pipeline', 'batch',
    ],
    rules: [
      '搭建 2 个以上节点的完整工作流时，优先单次调用 `canvas_batch_build` 原子创建全部节点、连线并自动排布，严禁逐个低效循环建节点。',
      '连线遵循数据流防断线：文/脚本 → 关键帧生图 → 生视频（`first_frame`/`ref_image`）+ 音频（`audio_in`）→ 剪辑输出（`editor`），不留孤立断头节点。',
      '触发 `canvas_run_node` 扣费执行前，先核查系统上下文中的多模态 Provider 就绪状态；若对应通道未配真实 Key，先完善提示词与拓扑并诚实提示用户配置网关。',
    ],
  }),
});

const LENS_PRIMARY_SKILLS = Object.freeze({
  free_canvas: ['canvas_wiring_audit', 'image_design'],
  image_design: ['image_design', 'canvas_wiring_audit'],
  audio_mv: ['music_mv', 'audio_voiceover', 'canvas_wiring_audit'],
  short_film: ['short_film', 'commercial_promo', 'canvas_wiring_audit'],
  short_drama: ['short_drama', 'audio_voiceover', 'canvas_wiring_audit'],
  cinema_series: ['short_drama', 'short_film', 'canvas_wiring_audit'],
});

const BUILD_INTENT_RE =
  /搭|构建|建一套|创建|生成|工作流|画布|流程|流水线|连线|节点|方案|workflow|pipeline|canvas|dag|batch/i;

export const MODEL_PROMPT_SKILLS = Object.freeze({
  seedance: Object.freeze({
    id: 'seedance',
    title: 'Seedance 2.x 视频提示词规范 (Seedance 2.0 / 2.5 / 2.6)',
    keywords: ['seedance', '即梦', '豆包视频', 'doubao-seedance'],
    rules: [
      '多参考主体绑定严格使用 `@主体名` 语法（与资产库名称一致），明确主体位置、服装与相对空间关系，避免代词漂移。',
      '用具体运镜动词写清镜头轨迹与幅度（如“低机位缓推至中近景”“手持跟拍右移”），并显式标注动作力度（克制微动 / 爆发加速）。',
      '原生音画同步场景直接内嵌清晰台词与环境声/动作音效线索（如“轻声说‘……’，背景伴随雨滴打窗与远处闷雷”）。',
    ],
  }),

  minimax_h3: Object.freeze({
    id: 'minimax_h3',
    title: 'MiniMax H3 / 海螺视频规范 (MiniMax H3 / Hailuo)',
    keywords: ['minimax h3', 'minimax-h3', 'minimax_h3', 'hailuo', '海螺', 'ref2v', 'h3'],
    rules: [
      'Ref2V 主体锚定优先绑定正面清晰三视图/定妆参考图，提示词中保持主体关键视觉特征与参考图完全一致、不互相矛盾。',
      '面向 6s~10s 连续长镜头设计单一段落物理动作链（起势 → 过程 → 落点），确保肢体惯性、衣物重力与景物透视连续自然。',
      '锁定主光源方向、色温与环境介质（雾气/雨丝/反光），避免同一镜头中途光色跳变。',
    ],
  }),

  happywan: Object.freeze({
    id: 'happywan',
    title: 'HappyWan / Wan 2.x 首尾帧插值规范 (HappyWan / Wan)',
    keywords: ['happywan', 'wan2', 'wan 2', 'wan-2', '通义万相', '万相', 'first-last-frame', '首尾帧'],
    rules: [
      '首尾帧插值（First-Last Frame）必须明确起点到终点的空间位移与姿态变化量（Start → End Delta），让过渡路径唯一且物理可达。',
      '保持提示词单一核心动作聚焦，严禁在单条 4~5s 提示词内塞入 3 个以上复杂并发动作或剧烈场景跳切。',
      '描述清晰的背景稳定锚点与运动方向，降低插值过程中的背景形变与鬼影伪影。',
    ],
  }),

  flux_image: Object.freeze({
    id: 'flux_image',
    title: 'FLUX / Nano Banana / Seedream 生图提示词规范 (Flux Image)',
    keywords: ['flux', 'nano banana', 'nano-banana', 'nanobanana', 'seedream', '生图模型'],
    rules: [
      '显式指定光学镜头焦段与光圈景深（如 35mm f/2.0 纪实 / 85mm f/1.4 浅景深特写 / 100mm 微距），确立画面透视感。',
      '分层刻画主光与轮廓光分离（Key Light / Rim Light 方向与色温差）及材质微纹理（皮肤毛孔、拉丝金属、粗织布料、湿润反光）。',
      '采用无否定词的正向构图表达（直接写清想要的元素、留白与纯净背景，避免堆砌“不要/no/without”类负面词）。',
    ],
  }),
});

function matchModelPromptSkills(promptText, activeModels = []) {
  const modelTokens = (Array.isArray(activeModels) ? activeModels : [activeModels])
    .map((m) => (typeof m === 'string' ? m : m?.model || m?.name || m?.id || ''))
    .filter(Boolean)
    .join(' ');
  const haystack = `${String(promptText || '')} ${modelTokens}`.toLowerCase();
  if (!haystack.trim()) return [];

  const matched = [];
  for (const skill of Object.values(MODEL_PROMPT_SKILLS)) {
    let hits = 0;
    for (const kw of skill.keywords) {
      const lowerKw = kw.toLowerCase();
      if (lowerKw.length <= 3 && /^[a-z0-9]+$/.test(lowerKw)) {
        if (new RegExp(`(?<![</a-z0-9])${lowerKw}(?![a-z0-9>])`, 'i').test(haystack)) hits += 1;
      } else if (haystack.includes(lowerKw)) {
        hits += 1;
      }
    }
    if (hits > 0) {
      matched.push({ skill, hits });
    }
  }
  return matched
    .sort((a, b) => b.hits - a.hits)
    .slice(0, 2)
    .map((m) => m.skill);
}

/**
 * List all built-in director methodology skills and model-family prompt skills.
 */
export function listAvailableSkills() {
  const directorList = Object.values(DIRECTOR_SKILLS).map((s) => ({
    id: s.id,
    category: 'director',
    title: s.title,
    lenses: [...s.lenses],
    keywords: [...s.keywords],
    ruleCount: s.rules.length,
  }));
  const modelList = Object.values(MODEL_PROMPT_SKILLS).map((s) => ({
    id: s.id,
    category: 'model',
    title: s.title,
    lenses: [],
    keywords: [...s.keywords],
    ruleCount: s.rules.length,
  }));
  return [...directorList, ...modelList];
}

/**
 * Retrieve the full playbook for a specific director or model-family skill by ID.
 */
export function getSkillPlaybook(skillId) {
  const id = String(skillId || '').trim();
  if (!id) return null;
  if (DIRECTOR_SKILLS[id]) {
    const s = DIRECTOR_SKILLS[id];
    return {
      id: s.id,
      category: 'director',
      title: s.title,
      lenses: [...s.lenses],
      keywords: [...s.keywords],
      rules: [...s.rules],
    };
  }
  if (MODEL_PROMPT_SKILLS[id]) {
    const s = MODEL_PROMPT_SKILLS[id];
    return {
      id: s.id,
      category: 'model',
      title: s.title,
      lenses: [],
      keywords: [...s.keywords],
      rules: [...s.rules],
    };
  }
  return null;
}

/**
 * Dynamically select the 2~3 most relevant built-in director skills for the current
 * `workspaceLens` and user `prompt`, auto-inject matching model-family prompt playbooks
 * from `prompt` / `activeModels`, and merge with user-enabled workspace skills.
 *
 * @param {{ lens?: string, prompt?: string, enabledWorkspaceSkills?: Array<{ name?: string, description?: string, content?: string, enabled?: boolean }>, activeModels?: Array<string | { model?: string, name?: string, id?: string }> }} opts
 * @returns {{ selectedIds: string[], modelSkillIds: string[], skills: Array<{ id: string, title: string, rules: string[] }>, workspaceSkills: Array<{ name: string, summary: string }>, promptSection: string, toString: () => string }}
 */
export function selectDirectorSkills({
  lens = 'free_canvas',
  prompt = '',
  enabledWorkspaceSkills = [],
  activeModels = [],
} = {}) {
  const normLens = String(lens || 'free_canvas').trim();
  const lowerPrompt = String(prompt || '').toLowerCase();

  const scores = new Map();
  for (const id of Object.keys(DIRECTOR_SKILLS)) {
    scores.set(id, 0);
  }

  // 1) Score by lens affinity
  const primaryForLens = LENS_PRIMARY_SKILLS[normLens] || LENS_PRIMARY_SKILLS.free_canvas;
  primaryForLens.forEach((id, idx) => {
    if (scores.has(id)) {
      scores.set(id, scores.get(id) + (idx === 0 ? 5 : idx === 1 ? 3 : 2));
    }
  });

  // 2) Score by prompt keyword matches (explicit user intent overrides default lens)
  for (const skill of Object.values(DIRECTOR_SKILLS)) {
    let hit = 0;
    for (const kw of skill.keywords) {
      if (lowerPrompt.includes(kw.toLowerCase())) {
        hit += 1;
      }
    }
    if (hit > 0) {
      scores.set(skill.id, scores.get(skill.id) + Math.min(12, hit * 4));
    }
  }

  // Boost canvas_wiring_audit whenever building/wiring a workflow is implied
  if (BUILD_INTENT_RE.test(lowerPrompt)) {
    scores.set('canvas_wiring_audit', (scores.get('canvas_wiring_audit') || 0) + 5);
  }

  // Pick top 3 (always at least 2, max 3)
  const ranked = [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .filter(([, score], idx) => idx < 2 || (idx < 3 && score > 0))
    .slice(0, 3)
    .map(([id]) => DIRECTOR_SKILLS[id]);

  // 3) Auto-inject matching model-family prompt skills from prompt / activeModels
  const matchedModels = matchModelPromptSkills(prompt, activeModels);
  const combinedSkills = [...ranked, ...matchedModels];

  // Merge user-enabled workspace skills cleanly
  const workspaceSkills = (Array.isArray(enabledWorkspaceSkills) ? enabledWorkspaceSkills : [])
    .filter((s) => s && s.enabled !== false && (s.name || s.description || s.content))
    .slice(0, 6)
    .map((s) => {
      const desc = String(s.description || '').trim();
      const snippet = String(s.content || '')
        .replace(/^#+\s*/gm, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 140);
      return {
        name: String(s.name || s.id || '自定义技能').trim(),
        summary: desc && snippet && !snippet.includes(desc) ? `${desc}（${snippet}）` : desc || snippet,
      };
    });

  const lines = ['## 导演专业方法论（动态加载 Skills）'];
  for (const sk of combinedSkills) {
    lines.push(`### ${sk.title}`);
    for (const r of sk.rules) {
      lines.push(`- ${r}`);
    }
  }

  if (workspaceSkills.length > 0) {
    lines.push('### 用户自定义启用技能');
    for (const ws of workspaceSkills) {
      lines.push(`- **${ws.name}**：${ws.summary}`);
    }
  }

  const promptSection = lines.join('\n');
  return {
    selectedIds: combinedSkills.map((s) => s.id),
    modelSkillIds: matchedModels.map((s) => s.id),
    skills: combinedSkills.map((s) => ({ id: s.id, title: s.title, rules: [...s.rules] })),
    workspaceSkills,
    promptSection,
    toString() {
      return promptSection;
    },
  };
}
