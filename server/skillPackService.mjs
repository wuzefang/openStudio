/**
 * OpenStudio — Shareable Director Skill Pack Service (`server/skillPackService.mjs`)
 *
 * Enables one-click export and import of reusable `.openstudio-skill.json` director skill packs,
 * plus curated built-in community workflow packs (180° axis suspense drama, anime pacing, 15s UGC, smart cost routing).
 */

export const SKILL_PACK_SCHEMA = 'openstudio.skillpack.v1';

export const BUILTIN_SKILL_PACKS = Object.freeze([
  {
    id: 'pack_suspense_180_axis',
    name: '悬疑短剧 · 180° 轴线与黄金 3 秒钩子',
    category: 'short_drama',
    description: '强制守住正反打 180° 轴线、人物站位连续性与前 3 秒视觉强钩子，显著降低短剧跨镜头跳轴返工率。',
    skills: [
      {
        id: 'skill_suspense_180_axis',
        name: '180° 轴线与空间站位铁律',
        category: 'directing',
        enabled: true,
        content:
          '# Skill: 180° 轴线与空间站位铁律\n\n' +
          '- 每场戏开头必须用广角定场镜锁定角色左右站位（如主角在画面左侧、反派在右侧）。\n' +
          '- 正反打切镜严禁越轴；若需越轴，必须插入过肩移动镜头或空镜缓冲。\n' +
          '- 前 3 秒直接切入冲突最高点，禁止冗长空镜开场；每 18~25 秒埋设一次信息反转。',
      },
    ],
  },
  {
    id: 'pack_anime_drama_pacing',
    name: 'AI 漫剧 · 三视图锁形与爽点卡点规范',
    category: 'anime_drama',
    description: '面向二次元/国漫短剧：强制三视图资产锚定、统一画风词尾、对话特写对口型与爽点变速运镜。',
    skills: [
      {
        id: 'skill_anime_turnaround_lock',
        name: '漫剧角色三视图锁形 + 爽点卡点',
        category: 'consistency',
        enabled: true,
        content:
          '# Skill: 漫剧角色三视图锁形 + 爽点卡点\n\n' +
          '- 所有主要角色必须先生成并锁定正/侧/背三视图，下游镜头统一使用 `@角色名` 绑定参考。\n' +
          '- 爽点爆发镜头采用「0.8s 静态蓄力特写 → 2.5s 极速推镜/希区柯克变焦 → 1.5s 反应镜头」三连切。\n' +
          '- 人物对白特写强制标记 `lipSync: true` 并绑定角色专属音色。',
      },
    ],
  },
  {
    id: 'pack_ecommerce_ugc_15s',
    name: '15s 电商口播 · 产品微距与高转化节奏',
    category: 'commercial',
    description: '标准 4 段式 15 秒商业口播与产品大片结构，适合品牌种草、独立开发者产品发布与信息流投放。',
    skills: [
      {
        id: 'skill_ecommerce_15s_formula',
        name: '15s 商业转化四段式模板',
        category: 'commercial',
        enabled: true,
        content:
          '# Skill: 15s 商业转化四段式模板\n\n' +
          '- 0~3s 视觉奇观/痛点直击（快节奏特写 + 强钩子口播）。\n' +
          '- 3~9s 产品 100mm 微距材质展示 + 核心使用场景实拍感。\n' +
          '- 9~12s 对比验证 / 角色口播背书（启用对口型与 BGM 闪避）。\n' +
          '- 12~15s 品牌落版 + CTA 引导（顶部/底部预留 20% 字幕安全区）。',
      },
    ],
  },
  {
    id: 'pack_smart_cost_routing',
    name: '多模型智能路由 · 控本提质制片策略',
    category: 'production',
    description: '按镜头类型自动分级调度模型：草稿用 Turbo/Flash 省钱试错，对白走 Veo 3.1，打戏走 Kling 4.0，实拍混制走 Kling O1 / Aleph，多角锁脸走 Seedance 2.6。',
    skills: [
      {
        id: 'skill_smart_cost_routing',
        name: '多模型分级路由与预算红线',
        category: 'production',
        enabled: true,
        content:
          '# Skill: 多模型分级路由与预算红线\n\n' +
          '- 批量出片前先执行草稿档静帧审图，未锁定的分镜禁止直接跑 4K 视频。\n' +
          '- 对白近景/口型镜头优先路由 Veo 3.1 或配音+LipSync；高动态打戏路由 Kling 4.0；实拍混制路由 Kling O1 / Runway Aleph；多角色锁脸路由 Seedance 2.6。\n' +
          '- 单集预计超出预算上限（budgetCapUsd）时自动切换非关键空镜为 Turbo/Flash 档位。',
      },
    ],
  },
]);

/**
 * Export workspace skills into a clean, shareable `.openstudio-skill.json` payload.
 */
export function exportSkillPack({ projectTitle = 'OpenStudio', skills = [] } = {}) {
  const list = Array.isArray(skills) ? skills : [];
  return {
    schema: SKILL_PACK_SCHEMA,
    exportedAt: new Date().toISOString(),
    sourceProject: String(projectTitle || 'OpenStudio').slice(0, 120),
    skills: list
      .filter((s) => s && (s.name || s.content))
      .map((s, idx) => ({
        id: String(s.id || `skill_${idx + 1}`).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 64),
        name: String(s.name || `Skill ${idx + 1}`).trim().slice(0, 120),
        category: String(s.category || 'directing').trim().slice(0, 40),
        enabled: s.enabled !== false,
        content: String(s.content || '').trim().slice(0, 12000),
      })),
  };
}

/**
 * Validate and normalize an imported skill pack JSON payload or built-in pack ID.
 */
export function validateAndNormalizeSkillPack(rawPayload) {
  if (!rawPayload || typeof rawPayload !== 'object') {
    throw new Error('Skill 包格式无效：必须是 JSON 对象');
  }

  const rawSkills = Array.isArray(rawPayload.skills)
    ? rawPayload.skills
    : rawPayload.name && rawPayload.content
      ? [rawPayload]
      : null;

  if (!rawSkills || rawSkills.length === 0) {
    throw new Error('Skill 包中未包含有效的 skills 数组');
  }
  if (rawSkills.length > 50) {
    throw new Error('单次最多导入 50 条 Skill');
  }

  const normalized = [];
  for (let i = 0; i < rawSkills.length; i += 1) {
    const item = rawSkills[i];
    if (!item || typeof item !== 'object') continue;
    const name = String(item.name || '').trim().slice(0, 120);
    const content = String(item.content || '').trim().slice(0, 12000);
    if (!name || !content) continue;
    const id =
      String(item.id || `imported_skill_${Date.now().toString(36)}_${i}`)
        .replace(/[^a-zA-Z0-9._-]/g, '_')
        .slice(0, 64) || `imported_skill_${i}`;
    normalized.push({
      id,
      name,
      category: String(item.category || 'directing').trim().slice(0, 40) || 'directing',
      enabled: item.enabled !== false,
      content,
    });
  }

  if (normalized.length === 0) {
    throw new Error('未解析出任何包含 name 和 content 的有效 Skill');
  }

  return {
    schema: rawPayload.schema || SKILL_PACK_SCHEMA,
    skills: normalized,
  };
}

/**
 * Merge imported skills into existing workspace skills (updates matching IDs, appends new ones).
 */
export function mergeSkillsIntoList(existingSkills = [], incomingSkills = []) {
  const result = Array.isArray(existingSkills) ? existingSkills.map((s) => ({ ...s })) : [];
  let added = 0;
  let updated = 0;

  for (const inc of Array.isArray(incomingSkills) ? incomingSkills : []) {
    const idx = result.findIndex((s) => s.id === inc.id || s.name === inc.name);
    if (idx >= 0) {
      result[idx] = { ...result[idx], ...inc };
      updated += 1;
    } else {
      result.push({ ...inc });
      added += 1;
    }
  }

  return { skills: result, added, updated };
}
