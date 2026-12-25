/**
 * Auteur — Industrial Script-to-Screen Production Pipeline (`server/scriptPipeline.mjs`)
 *
 * End-to-end deterministic + optional BYOK LLM pipeline:
 *   1. `extractIndustrialBreakdown(scriptMd)` — Multi-format CN/EN/Markdown scene breakdown
 *   2. `ingestAndSplitScript(...)`            — Upload/parse -> episode splitting -> bible understanding -> breakdown
 *   3. `extractAssetsFromScripts(...)`        — Character / Scene / Prop extraction with lock protection
 *   4. `generateStoryboardFromScript(...)`    — Beat-by-beat shotlist + @asset binding + canvas DAG sync
 *
 * Zero third-party npm dependencies. Pure Node 22 ESM.
 * Strictly honors `ownership === 'locked'` at every stage.
 */

import fs from 'node:fs';
import path from 'node:path';
import { parseDocumentBuffer } from './docParser.mjs';
import { callSingleTurnVision } from './agent/providers.mjs';
import { composeSpecialistPrompt } from './openSkillsEngine.mjs';

const NON_SPEAKER_LABELS = new Set([
  '场次', '场景', '时间', '地点', '人物', '角色', '演员', '出镜', '道具', '服装', '服化道',
  '音效', '声音', '配乐', '音乐', '特效', '视觉', '光影', '镜头', '景别', '运镜', '画面',
  '动作', '说明', '备注', '注', '提示', '字幕', '标题', '分卷', '梗概', '大纲', '主题',
  '类型', '风格', '氛围', '转场', '时长', '旁白', '画外音', '内景', '外景', '内外景',
  'vfx', 'sfx', 'bgm', 'os', 'vo', 'note', 'notes', 'action', 'scene', 'title', 'time', 'location',
]);

const COMMON_PROP_KEYWORDS = [
  '手机', '旧手机', '耳机', '监听耳机', '频谱', '雷达', '铁门', '黑伞', '雨伞', '星图',
  '飞剑', '芯片', '手电', '手电筒', '舱单', '文件', '档案', '酒杯', '香槟', '红酒',
  '戒指', '钥匙', '车钥匙', '匕首', '手枪', '照片', '信封', '电脑', '笔记本', 'U盘',
  '合同', '监控', '怀表', '玉佩', '折扇', '药瓶', '行李箱', '手提箱', '密码箱', '录音笔',
  '胶片', '相机', '项链', '玫瑰', '护照', '账本', '面具', '手铐', '名片', '手表',
  '烟盒', '打火机', '地图', '古籍', '书信', '令牌', '长剑', '折刀', '咖啡杯', '请柬',
];

const VFX_KEYWORDS = [
  { kw: '暴雨', label: '暴雨雨幕粒子' },
  { kw: '大雨', label: '大雨水花动态' },
  { kw: '浓雾', label: '浓雾体积光' },
  { kw: '海雾', label: '海雾氛围层' },
  { kw: '雾', label: '薄雾体积光' },
  { kw: '霓虹', label: '霓虹潮湿反光' },
  { kw: '爆炸', label: '爆炸火光冲击' },
  { kw: '火花', label: '飞溅电火花' },
  { kw: '闪电', label: '冷蓝闪电瞬光' },
  { kw: '全息', label: '全息投影 UI' },
  { kw: '粒子', label: '悬浮尘埃粒子' },
  { kw: '光束', label: '丁达尔光束' },
  { kw: '雪', label: '飘雪景深粒子' },
  { kw: '飞剑', label: '御剑流光特效' },
  { kw: '火焰', label: '火焰热浪光效' },
  { kw: '烟雾', label: '烟雾扩散层次' },
];

const SFX_KEYWORDS = [
  { kw: '雨声', label: '雨声环境底噪' },
  { kw: '雷声', label: '低频闷雷' },
  { kw: '警笛', label: '远处警笛声' },
  { kw: '脚步', label: '脚步回响' },
  { kw: '玻璃', label: '玻璃碎裂声' },
  { kw: '枪声', label: '枪声与回声' },
  { kw: '心跳', label: '低频心跳脉动' },
  { kw: '电话', label: '电话铃声' },
  { kw: '海浪', label: '海浪拍岸声' },
  { kw: '门锁', label: '门锁咔哒声' },
  { kw: '推门', label: '推门铰链声' },
  { kw: '掌声', label: '宴会掌声与喧哗' },
  { kw: '酒杯', label: '玻璃酒杯轻碰' },
  { kw: '风声', label: '夜风呼啸' },
  { kw: '车灯', label: '引擎轰鸣与刹车' },
  { kw: '键盘', label: '键盘敲击声' },
];

const GENRE_RULES = [
  { genre: '悬疑推理', keywords: ['悬疑', '凶手', '侦探', '线索', '失踪', '谋杀', '尸', '密室', '审讯', '档案', '警', '证据', '秘密', '真相'] },
  { genre: '都市商战', keywords: ['总裁', '集团', '股权', '董事会', '收购', '酒店', '宴会', '合同', '豪门', '财阀', '公司', '资本', '项目'] },
  { genre: '古装仙侠', keywords: ['仙', '剑', '皇上', '王爷', '朝堂', '江湖', '宗门', '长老', '玉佩', '宫殿', '世子', '侯府', '灵气', '剑气'] },
  { genre: '科幻赛博', keywords: ['飞船', '星际', '全息', '赛博', '芯片', 'AI', '实验室', '量子', '机甲', '外星', '时空', '克隆'] },
  { genre: '都市情感', keywords: ['婚礼', '前任', '告白', '离婚', '暧昧', '心动', '恋爱', '分手', '重逢', '咖啡馆', '玫瑰'] },
  { genre: '惊悚动作', keywords: ['追杀', '爆破', '逃亡', '雇佣兵', '搏斗', '特工', '狙击', '潜入', '暗杀', '血迹'] },
];

function isLoopbackUrl(url) {
  const s = String(url || '').toLowerCase();
  return s.includes('127.0.0.1') || s.includes('localhost') || s.includes('[::1]');
}

function hasExternalLlm(agentConfig) {
  if (!agentConfig || typeof agentConfig !== 'object') return false;
  if (!agentConfig.provider || agentConfig.provider === 'local') return false;
  if (!String(agentConfig.model || '').trim()) return false;
  return Boolean(String(agentConfig.apiKey || '').trim() || isLoopbackUrl(agentConfig.baseUrl));
}

function normalizeText(raw) {
  return String(raw ?? '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');
}

function extractJsonObject(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

function normalizeAssetKey(name) {
  return String(name || '')
    .trim()
    .replace(/[（(][^）)]*[）)]/g, '')
    .replace(/\s+/g, '')
    .toLowerCase();
}

/**
 * Combine project styleBible, bible.visualBible, and bible.worldBible into a
 * live directive injected into asset extraction & storyboard generation prompts.
 */
export function buildBibleStyleDirective(state) {
  const styleBible = String(state?.project?.styleBible || '').trim();
  const visualBible = String(state?.bible?.visualBible || '').trim();
  const worldBible = String(state?.bible?.worldBible || '').trim();
  const logline = String(state?.bible?.logline || '').trim();

  const visualText = [...new Set([visualBible, styleBible].filter(Boolean))].join('；');
  const promptLines = [];
  if (logline) promptLines.push(`核心梗概：${logline}`);
  if (worldBible) promptLines.push(`题材主题与世界观：${worldBible}`);
  if (visualText) promptLines.push(`视觉与摄影风格基准：${visualText}`);

  const compactParts = [];
  if (visualText) compactParts.push(visualText);
  if (worldBible) compactParts.push(`世界观基调：${worldBible.slice(0, 140)}`);

  return {
    styleBible,
    visualBible,
    worldBible,
    visualText,
    promptBlock: promptLines.join('\n'),
    compactDirective: compactParts.join('；') || '35mm 电影质感，自然层次光影',
    hasDirective: Boolean(visualText || worldBible),
  };
}

function cleanSpeakerName(raw) {
  const cleaned = String(raw || '')
    .replace(/^\*+|\*+$/g, '')
    .replace(/[（(][^）)]*[）)]/g, '')
    .replace(/^[【\[]|[】\]]$/g, '')
    .trim();
  if (!cleaned || cleaned.length > 14) return '';
  if (/^\d+$/.test(cleaned)) return '';
  if (/[，。！？、；""''《》\/\\]/.test(cleaned)) return '';
  if (/^第[\d一二三四五六七八九十百]+[场集幕章回]/.test(cleaned)) return '';
  if (/^(?:场|场景|场次)\s*[\d一二三四五六七八九十百]+/.test(cleaned)) return '';
  if (NON_SPEAKER_LABELS.has(cleaned.toLowerCase())) return '';
  return cleaned;
}

function parseDialogueLine(line) {
  const trimmed = String(line || '').trim();
  if (!trimmed || /^#{1,4}\s/.test(trimmed) || /^>/.test(trimmed)) return null;

  // Pattern 1: **林雾（冷静）**：台词  or **林雾**：台词
  let m = trimmed.match(/^\*\*([^*：:]{1,22})\*\*\s*[：:]\s*(.+)$/);
  if (!m) {
    // Pattern 2: 林雾（笑）：台词  or  林雾：台词  or  林雾(压低声音): 台词
    m = trimmed.match(/^([^\s：:【\[#*>-][^：:]{0,18}?)\s*[：:]\s*(.+)$/);
  }
  if (!m) return null;

  const rawHead = m[1].trim();
  const dialogue = m[2].trim().replace(/^["“「『]|["”」』]$/g, '').trim();
  if (!dialogue) return null;

  const emotionMatch = rawHead.match(/[（(]([^）)]{1,14})[）)]/);
  const emotion = emotionMatch ? emotionMatch[1].trim() : '';
  const speaker = cleanSpeakerName(rawHead);
  if (!speaker) return null;

  return { speaker, emotion, dialogue };
}

function parseSceneHeaderLine(line) {
  const trimmed = String(line || '').trim();
  if (!trimmed || trimmed.length > 140) return null;

  // Skip episode headings so they don't get mistaken for scene headings
  if (/^(?:#{1,3}\s*)?(?:【?\s*第\s*[一二三四五六七八九十百千\d]+\s*集\s*】?|EP\s*0?\d+\b|Episode\s*\d+\b)/i.test(trimmed)) {
    return null;
  }

  let heading = '';
  let bodyPart = '';

  // 1) English Fountain: INT. / EXT. / INT./EXT. / I/E.
  let m = trimmed.match(/^(?:#{1,4}\s*)?(INT\.?\/EXT\.?|EXT\.?\/INT\.?|I\/E\.?|INT\.?|EXT\.?|EST\.?)\s+(.+)$/i);
  if (m) {
    const ieRaw = m[1].toUpperCase();
    const rest = m[2].trim();
    heading = `${ieRaw.replace(/\.$/, '')}. ${rest}`;
    bodyPart = `${ieRaw} ${rest}`;
    return { heading, bodyPart };
  }

  // 2) Chinese screenplay numeric header: "1-1 内 酒店宴会厅 日" / "1. 外 雾港码头 夜" / "1、内外 走廊 黄昏"
  m = trimmed.match(/^(?:#{1,4}\s*)?(?:\d+[-—–]\d+|\d+[.、])\s*(.+)$/);
  if (m) {
    const rest = m[1].trim();
    // Require screenplay markers (内/外/日/夜/黄昏/黎明/场) or short header (not long prose list items)
    if (/(?:内外|内景|外景|\b内\b|\b外\b|[内外]\s|[\s·\/\-](?:内|外|日|夜|黄昏|黎明|清晨|深夜|白天|夜晚|傍晚)\b|[日夜]$|场)/.test(rest) && rest.length <= 70) {
      heading = trimmed.replace(/^#{1,4}\s*/, '').trim();
      bodyPart = rest;
      return { heading, bodyPart };
    }
  }

  // 3) Chinese explicit scene header: 第1场 / 场1：/ 【场1】/ 场景1 / Scene 1
  m = trimmed.match(/^(?:#{1,4}\s*)?(?:【\s*(?:第\s*[0-9一二三四五六七八九十百]+\s*场|场\s*次?\s*[0-9一二三四五六七八九十百]+|场景\s*[0-9一二三四五六七八九十百]+)\s*】|第\s*[0-9一二三四五六七八九十百]+\s*场|场\s*次?\s*[0-9一二三四五六七八九十百]+|场景\s*[0-9一二三四五六七八九十百]+|Scene\s*\d+)[\s：:·.\-—–]*(.*)$/i);
  if (m) {
    heading = trimmed.replace(/^#{1,4}\s*/, '').trim();
    bodyPart = (m[1] || heading).trim();
    return { heading, bodyPart };
  }

  // 4) Markdown ## / ### scene heading
  m = trimmed.match(/^#{2,3}\s+(.+)$/);
  if (m) {
    const rest = m[1].trim();
    heading = rest;
    bodyPart = rest;
    return { heading, bodyPart };
  }

  return null;
}

function parseIntExtAndTime(headerText, bodyText) {
  const combinedHeader = String(headerText || '');
  const body = String(bodyText || '');

  let intExt = '';
  if (/(?:INT\.?\/EXT\.?|EXT\.?\/INT\.?|I\/E|内外景|内外)/i.test(combinedHeader)) {
    intExt = '内外';
  } else if (/(?:\bEXT\.?\b|外景|(?:^|[\s·\/\-（(])外(?:$|[\s·\/\-）)]))/i.test(combinedHeader)) {
    intExt = '外';
  } else if (/(?:\bINT\.?\b|内景|(?:^|[\s·\/\-（(])内(?:$|[\s·\/\-）)]))/i.test(combinedHeader)) {
    intExt = '内';
  } else if (/(?:码头|街头|马路|广场|天台|室外|公路|港口|森林|海边|荒野|院子|胡同)/.test(combinedHeader)) {
    intExt = '外';
  } else {
    intExt = '内';
  }

  let timeOfDay = '';
  if (/(?:\bDAWN\b|\bSUNRISE\b|黎明|清晨|拂晓|晨光|早晨)/i.test(combinedHeader)) {
    timeOfDay = '黎明';
  } else if (/(?:\bDUSK\b|\bSUNSET\b|黄昏|傍晚|夕阳|日落)/i.test(combinedHeader)) {
    timeOfDay = '黄昏';
  } else if (/(?:\bNIGHT\b|\bMIDNIGHT\b|深夜|夜晚|雨夜|午夜|黑夜|(?:^|[\s·\/\-（(])夜(?:$|[\s·\/\-）)]))/i.test(combinedHeader)) {
    timeOfDay = '夜';
  } else if (/(?:\bDAY\b|\bNOON\b|白天|正午|午后|上午|下午|(?:^|[\s·\/\-（(])日(?:$|[\s·\/\-）)]))/i.test(combinedHeader)) {
    timeOfDay = '日';
  } else if (/(?:雨夜|夜色|深夜|午夜|霓虹|月光|路灯)/.test(body)) {
    timeOfDay = '夜';
  } else if (/(?:黄昏|夕阳|晚霞|傍晚)/.test(body)) {
    timeOfDay = '黄昏';
  } else if (/(?:黎明|晨雾|清晨|朝霞)/.test(body)) {
    timeOfDay = '黎明';
  } else {
    timeOfDay = '日';
  }

  return { intExt, timeOfDay };
}

function normalizeLocationFromHeader(heading, bodyPart) {
  let loc = String(bodyPart || heading || '').trim();

  // Strip leading scene numbering & Fountain INT/EXT prefixes
  loc = loc
    .replace(/^(?:【\s*(?:第\s*[0-9一二三四五六七八九十百]+\s*场|场\s*次?\s*[0-9一二三四五六七八九十百]+|场景\s*[0-9一二三四五六七八九十百]+)\s*】)/, '')
    .replace(/^(?:第\s*[0-9一二三四五六七八九十百]+\s*场|场\s*次?\s*[0-9一二三四五六七八九十百]+|场景\s*[0-9一二三四五六七八九十百]+|Scene\s*\d+|\d+[-—–]\d+|\d+[.、])[\s：:·.\-—–]*/i, '')
    .replace(/^(?:INT\.?\/EXT\.?|EXT\.?\/INT\.?|I\/E\.?|INT\.?|EXT\.?|EST\.?)\s+/i, '');

  // Strip English time-of-day suffix like "- NIGHT"
  loc = loc.replace(/\s*[-—–]\s*(?:DAY|NIGHT|DUSK|DAWN|SUNSET|SUNRISE|MORNING|EVENING|LATER|CONTINUOUS)\b.*$/i, '');

  // Split by delimiters and remove pure int/ext or time tokens
  const parts = loc
    .split(/[\s·\/|｜\-—–,，]+/)
    .map((p) => p.replace(/^[（(【\[]|[）)】\]]$/g, '').trim())
    .filter(Boolean)
    .filter(
      (p) =>
        !/^(?:内|外|内外|内景|外景|内外景|日|夜|白天|夜晚|深夜|雨夜|黄昏|傍晚|黎明|清晨|晨|午|晚|暴雨|晴|雨|雪|阴)$/i.test(
          p
        )
    );

  const clean = parts.join(' ').trim();
  if (clean) return clean.slice(0, 32);

  const fallback = String(heading || '')
    .replace(/^#{1,4}\s*/, '')
    .trim();
  return fallback.slice(0, 32) || '未命名场景';
}

function extractPropsFromBlock(blockText) {
  const props = [];
  const addProp = (p) => {
    const clean = String(p || '')
      .replace(/^[【\[（(]|[】\]）)]$/g, '')
      .replace(/^(?:道具|手持|拿着|掏出|递过|摆着|桌上放着|亮出)[：:\s]*/g, '')
      .trim();
    if (!clean || clean.length < 2 || clean.length > 16) return;
    if (NON_SPEAKER_LABELS.has(clean.toLowerCase())) return;
    if (!props.includes(clean)) props.push(clean);
  };

  // Explicit prop metadata lines: 道具：黑伞、监听耳机
  for (const line of blockText.split('\n')) {
    const m = line.trim().match(/^(?:\*\*)?(?:道具|关键道具|随身物品)(?:\*\*)?[：:]\s*(.+)$/);
    if (m) {
      for (const item of m[1].split(/[、,，/｜|；;]+/)) {
        addProp(item);
      }
    }
  }

  // Bracketed prop cues: 【道具：旧手机】 or [手持黑伞]
  const bracketMatches = blockText.matchAll(/[【\[](?:道具[：:]\s*)?([^】\]]{2,14})[】\]]/g);
  for (const m of bracketMatches) {
    const token = m[1].trim();
    if (/^(?:第.*场|场\d+|特写|全景|中景|近景|画外音|旁白|OS|VO|音效|特效|BGM)/i.test(token)) continue;
    if (/道具|手持|拿出|递出/.test(token) || COMMON_PROP_KEYWORDS.some((kw) => token.includes(kw))) {
      addProp(token);
    }
  }

  // Common screenplay prop keywords
  for (const kw of COMMON_PROP_KEYWORDS) {
    if (blockText.includes(kw)) addProp(kw);
  }

  return props.slice(0, 12);
}

function extractVfxAndSfx(blockText) {
  const vfxList = [];
  const sfxList = [];

  for (const line of blockText.split('\n')) {
    const t = line.trim();
    const vm = t.match(/^(?:\*\*)?(?:特效|VFX|视觉效果)(?:\*\*)?[：:]\s*(.+)$/i);
    if (vm && vm[1].trim()) vfxList.push(vm[1].trim());
    const sm = t.match(/^(?:\*\*)?(?:音效|SFX|声音|配乐|BGM)(?:\*\*)?[：:]\s*(.+)$/i);
    if (sm && sm[1].trim()) sfxList.push(sm[1].trim());
  }

  for (const { kw, label } of VFX_KEYWORDS) {
    if (blockText.includes(kw) && !vfxList.includes(label)) vfxList.push(label);
  }
  for (const { kw, label } of SFX_KEYWORDS) {
    if (blockText.includes(kw) && !sfxList.includes(label)) sfxList.push(label);
  }

  return {
    vfx: vfxList.length > 0 ? vfxList.slice(0, 3).join(' / ') : '自然电影光影 / 氛围渲染',
    sfx: sfxList.length > 0 ? sfxList.slice(0, 3).join(' + ') : '环境底噪 + 对白',
  };
}

function extractCastFromBlock(blockText) {
  const cast = [];
  const addCast = (name) => {
    const clean = cleanSpeakerName(name);
    if (clean && !cast.includes(clean)) cast.push(clean);
  };

  for (const line of blockText.split('\n')) {
    const t = line.trim();
    if (!t) continue;
    // Explicit cast metadata line: 人物：林雾、苏然
    const cm = t.match(/^(?:\*\*)?(?:人物|角色|出场人物|演员)(?:\*\*)?[：:]\s*(.+)$/);
    if (cm) {
      for (const item of cm[1].split(/[、,，/｜|；;\s]+/)) {
        addCast(item);
      }
      continue;
    }
    const dlg = parseDialogueLine(t);
    if (dlg) addCast(dlg.speaker);
  }

  return cast;
}

function buildSceneSummary(bodyLines) {
  const joined = bodyLines
    .map((l) => l.trim())
    .filter((l) => l && !/^>/.test(l) && !/^(?:\*\*)?(?:人物|道具|时间|地点)[：:]/.test(l))
    .join(' ')
    .replace(/\*\*/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!joined) return '场次动作展开';
  return joined.length > 90 ? `${joined.slice(0, 89)}…` : joined;
}

function splitScriptIntoSceneBlocks(scriptMd) {
  const text = normalizeText(scriptMd).trim();
  if (!text) return [];
  const lines = text.split('\n');
  const markers = [];

  for (let i = 0; i < lines.length; i += 1) {
    const parsed = parseSceneHeaderLine(lines[i]);
    if (parsed) {
      markers.push({ lineIndex: i, heading: parsed.heading, bodyPart: parsed.bodyPart });
    }
  }

  if (markers.length > 0) {
    return markers.map((m, idx) => {
      const endIdx = idx + 1 < markers.length ? markers[idx + 1].lineIndex : lines.length;
      const bodyLines = lines.slice(m.lineIndex + 1, endIdx);
      return {
        heading: m.heading,
        bodyPart: m.bodyPart,
        bodyLines,
        blockText: lines.slice(m.lineIndex, endIdx).join('\n').trim(),
      };
    });
  }

  // Fallback when script has NO explicit scene headings: split into 1–3 logical scenes by double-newline blocks
  const paragraphs = text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter((p) => p && !/^#\s+/.test(p));

  if (paragraphs.length === 0) {
    return [
      {
        heading: '场 1 · 主场次',
        bodyPart: '主场次',
        bodyLines: lines,
        blockText: text,
      },
    ];
  }

  const bucketCount = paragraphs.length >= 6 ? 3 : paragraphs.length >= 3 ? 2 : 1;
  const perBucket = Math.ceil(paragraphs.length / bucketCount);
  const blocks = [];

  for (let b = 0; b < bucketCount; b += 1) {
    const slice = paragraphs.slice(b * perBucket, (b + 1) * perBucket);
    if (slice.length === 0) continue;
    const blockText = slice.join('\n\n');
    const firstSentence = slice[0].replace(/\*\*/g, '').split(/[。！？\n]/)[0].trim().slice(0, 18);
    const heading = `场 ${blocks.length + 1} · ${firstSentence || '剧情段落'}`;
    blocks.push({
      heading,
      bodyPart: firstSentence || `主场次 ${blocks.length + 1}`,
      bodyLines: blockText.split('\n'),
      blockText,
    });
  }

  return blocks;
}

/**
 * 1. Industrial Breakdown Extractor
 * Recognizes Markdown, Chinese screenplay (`1-1 内 酒店宴会厅 日`, `第1场`, `【场1】`, `场景1`),
 * English Fountain (`INT. ... - NIGHT`), and paragraph-block fallback.
 */
export function extractIndustrialBreakdown(scriptMd) {
  const blocks = splitScriptIntoSceneBlocks(scriptMd);
  if (blocks.length === 0) return [];

  const stamp = Date.now().toString(36).slice(-4);
  return blocks.map((blk, idx) => {
    const { intExt, timeOfDay } = parseIntExtAndTime(blk.heading, blk.blockText);
    const location = normalizeLocationFromHeader(blk.heading, blk.bodyPart);
    const cast = extractCastFromBlock(blk.blockText);
    const props = extractPropsFromBlock(blk.blockText);
    const { vfx, sfx } = extractVfxAndSfx(blk.blockText);
    const summary = buildSceneSummary(blk.bodyLines);

    return {
      id: `bd_${idx + 1}_${stamp}`,
      sceneCode: `SC-${String(idx + 1).padStart(2, '0')}`,
      heading: blk.heading,
      location,
      intExt,
      timeOfDay,
      cast,
      props,
      vfx,
      sfx,
      sound: sfx,
      summary,
    };
  });
}

// =========================================================================
// 2. Script Ingestion, Auto Episode Splitting & Bible Understanding
// =========================================================================

const CUSTOM_EPISODE_HEADER_RE =
  /^(?:#{1,3}\s*|\*\*\s*)?(?:【\s*第\s*[一二三四五六七八九十百千\d]+\s*集[^】]*】|第\s*[一二三四五六七八九十百千\d]+\s*集|EP\s*0?\d+\b|Episode\s*\d+\b)[\s：:·.\-—–]*(.*)$/i;

function splitTextByCustomEpisodeHeaders(text) {
  const lines = normalizeText(text).split('\n');
  const starts = [];

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.length > 90) continue;
    const m = trimmed.match(CUSTOM_EPISODE_HEADER_RE);
    if (!m) continue;
    const rawHeader = trimmed.replace(/^#{1,3}\s*/, '').replace(/\*\*/g, '').trim();
    const tail = String(m[1] || '').replace(/\*\*/g, '').trim();
    starts.push({
      lineIndex: i,
      rawHeader,
      title: tail || rawHeader,
    });
  }

  if (starts.length < 2) return [];

  return starts.map((s, idx) => {
    const endIdx = idx + 1 < starts.length ? starts[idx + 1].lineIndex : lines.length;
    const epText = lines.slice(s.lineIndex, endIdx).join('\n').trim();
    return {
      index: idx + 1,
      code: `EP${String(idx + 1).padStart(2, '0')}`,
      title: s.title || `第 ${idx + 1} 集`,
      text: epText,
    };
  });
}

function splitLongTextByBoundaries(text, maxEpisodes = 30, targetChunkChars = 1500) {
  const clean = normalizeText(text).trim();
  const blocks = clean.split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
  if (blocks.length <= 1) {
    const lines = clean.split('\n').map((l) => l.trim()).filter(Boolean);
    blocks.length = 0;
    blocks.push(...lines);
  }

  const effectiveTarget = Math.max(targetChunkChars, Math.ceil(clean.length / maxEpisodes));
  const chunks = [];
  let current = [];
  let currentLen = 0;

  for (const blk of blocks) {
    const isSceneBoundary = Boolean(parseSceneHeaderLine(blk.split('\n')[0]));
    const shouldBreak =
      current.length > 0 &&
      chunks.length < maxEpisodes - 1 &&
      (currentLen + blk.length > effectiveTarget * 1.15 ||
        (isSceneBoundary && currentLen >= effectiveTarget * 0.75));

    if (shouldBreak) {
      chunks.push(current.join('\n\n'));
      current = [blk];
      currentLen = blk.length;
    } else {
      current.push(blk);
      currentLen += blk.length + 2;
    }
  }

  if (current.length > 0) {
    chunks.push(current.join('\n\n'));
  }

  return chunks.map((chunkText, idx) => {
    const firstLine = chunkText.split('\n').find((l) => l.trim()) || '';
    const snippet = firstLine.replace(/^#+\s*/, '').replace(/\*\*/g, '').trim().slice(0, 16);
    return {
      index: idx + 1,
      code: `EP${String(idx + 1).padStart(2, '0')}`,
      title: `第 ${idx + 1} 集${snippet ? ` · ${snippet}` : ''}`,
      text: chunkText,
    };
  });
}

function inferProjectTitleFromScript(fileName, text) {
  const baseName = path.basename(String(fileName || ''), path.extname(String(fileName || ''))).trim();
  if (baseName && !/^(script|document|untitled|draft|text|剧本|未命名)$/i.test(baseName)) {
    return baseName.slice(0, 40);
  }
  const bookTitle = String(text || '').match(/《([^》]{2,28})》/);
  if (bookTitle) return bookTitle[1].trim();
  const h1 = normalizeText(text).split('\n').find((l) => /^#\s+/.test(l.trim()));
  if (h1) {
    const clean = h1.replace(/^#\s+/, '').replace(/^EP\d+[\s·:：-]*/i, '').trim();
    if (clean && !/^第[一二三四五六七八九十百\d]+集$/.test(clean)) return clean.slice(0, 40);
  }
  return '';
}

function inferGenreFromText(text) {
  const sample = String(text || '').slice(0, 8000);
  let best = { genre: '精品短剧', score: 0 };
  for (const rule of GENRE_RULES) {
    let score = 0;
    for (const kw of rule.keywords) {
      if (sample.includes(kw)) score += 1;
    }
    if (score > best.score) best = { genre: rule.genre, score };
  }
  return best.genre;
}

function isUnnamedProjectTitle(title) {
  const t = String(title || '').trim();
  return !t || /^(未命名|空白工程|新项目|Untitled|New Project|默认项目)/i.test(t);
}

function hasLockedContent(ep) {
  if (!ep || typeof ep !== 'object') return false;
  const lockedShot = (ep.shots || []).some((s) => s.ownership === 'locked');
  const lockedNode = (ep.canvasNodes || []).some((n) => n.ownership === 'locked');
  return lockedShot || lockedNode;
}

function sanitizeSafeFileName(fileName) {
  const base = path.basename(String(fileName || 'script.txt').trim() || 'script.txt');
  const cleaned = base.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/^\.+/, '');
  return cleaned || 'script.txt';
}

function buildFreshEpisode(num, split, breakdown, nowIso) {
  const code = `EP${String(num).padStart(2, '0')}`;
  const id = num === 1 ? 'ep_01' : `ep_${String(num).padStart(3, '0')}`;
  const primaryLocation = breakdown[0]?.location || breakdown[0]?.heading || '';
  const summaryLogline =
    split.logline ||
    breakdown
      .slice(0, 2)
      .map((s) => s.summary)
      .filter(Boolean)
      .join('；')
      .slice(0, 120);

  return {
    id,
    code,
    title: split.title || `第 ${num} 集`,
    arc: num <= 10 ? '第一卷 · 开篇立钩' : num <= 30 ? '第二卷 · 冲突升级' : '第三卷 · 高潮反转',
    productionTier: num <= 10 ? 'hook_free' : num <= 12 ? 'paywall_gate' : 'batch_scale',
    reviewStatus: 'scripting',
    estimatedCostUsd: 0,
    primaryLocation,
    logline: summaryLogline,
    subtitleStyle: 'cinema',
    colorGrade: '',
    scriptMd: split.text,
    breakdown,
    shots: [],
    canvasNodes: [],
    canvasEdges: [],
    audioClips: [],
    consistencyLock: { locked: false, characterIds: [], sceneIds: [], stylePrompt: '' },
    updatedAt: nowIso,
  };
}

/**
 * 2. Script Ingestion, Auto Episode Splitting & Understanding
 */
export async function ingestAndSplitScript({
  fileName = 'script.txt',
  buffer = null,
  rawText = '',
  state,
  splitEpisodes = true,
  autoUnderstand = true,
  agentConfig = null,
  workspaceDir = '',
}) {
  if (!state || typeof state !== 'object') {
    return { ok: false, error: '缺少有效项目状态 state' };
  }

  const safeName = sanitizeSafeFileName(fileName);
  const inputBuf =
    buffer && (Buffer.isBuffer(buffer) || buffer instanceof Uint8Array)
      ? Buffer.from(buffer)
      : Buffer.from(String(rawText || ''), 'utf8');

  const parsed = parseDocumentBuffer(safeName, inputBuf);
  const text = normalizeText(parsed?.text || '').trim();
  if (!parsed?.ok || !text) {
    return {
      ok: false,
      error: '剧本内容为空或无法解析该文件格式（请上传 .docx / .txt / .md / .fountain）',
    };
  }

  // Step A: Episode splitting
  let splits = [];
  if (splitEpisodes !== false) {
    if (Array.isArray(parsed.episodeSplits) && parsed.episodeSplits.length >= 2) {
      splits = parsed.episodeSplits.map((sp, i) => ({
        index: i + 1,
        code: `EP${String(i + 1).padStart(2, '0')}`,
        title: String(sp.title || `第 ${i + 1} 集`).trim(),
        text: normalizeText(sp.text || '').trim(),
      })).filter((sp) => sp.text);
    }
    if (splits.length < 2) {
      splits = splitTextByCustomEpisodeHeaders(text);
    }
    if (splits.length < 2 && text.length > 2600) {
      splits = splitLongTextByBoundaries(text, 30, 1500);
    }
  }

  if (splits.length === 0) {
    const inferredSingleTitle =
      inferProjectTitleFromScript(safeName, text) ||
      (state.episodes?.[0]?.title && !/^第\s*1\s*集$/.test(state.episodes[0].title)
        ? state.episodes[0].title
        : '第 1 集');
    splits = [
      {
        index: 1,
        code: 'EP01',
        title: inferredSingleTitle,
        text,
      },
    ];
  }

  // Step B: Deterministic understanding baseline
  const inferredTitle = inferProjectTitleFromScript(safeName, text);
  const inferredGenre = inferGenreFromText(text);
  const firstBreakdown = extractIndustrialBreakdown(splits[0].text);
  const nightRatio =
    firstBreakdown.length > 0
      ? firstBreakdown.filter((s) => s.timeOfDay === '夜').length / firstBreakdown.length
      : 0;
  const deterministicVisualBible =
    nightRatio >= 0.5
      ? '电影级低照度夜景光影，高反差冷暖氛围，35mm 镜头景深与真实肤质层次。'
      : '电影级自然光影与空间层次，稳定人物造型与场景色温，35mm 电影构图。';
  const deterministicLogline =
    firstBreakdown
      .slice(0, 2)
      .map((s) => `${s.location}：${s.summary}`)
      .join(' ')
      .slice(0, 140) || text.slice(0, 120);

  let understanding = {
    logline: deterministicLogline,
    genre: inferredGenre,
    theme: '',
    visualBible: state.bible?.visualBible || deterministicVisualBible,
    episodeSummaries: [],
  };

  // Step C: Optional LLM understanding enrichment (never blocks upload!)
  let usedAi = false;
  if (autoUnderstand !== false && hasExternalLlm(agentConfig)) {
    try {
      const epPreview = splits
        .slice(0, 20)
        .map((sp, i) => `【第${i + 1}集 ${sp.title}】\n${sp.text.slice(0, 420)}`)
        .join('\n\n---\n\n')
        .slice(0, 7500);

      const wsDir = state?.project?.workspaceDir || '';
      const composedBreakdown = composeSpecialistPrompt({
        roleId: 'script_breakdown',
        project: state?.project,
        bible: state?.bible,
        memoryMd: state?.memoryMd || '',
        stateSkills: state?.skills || [],
        workspaceDir: wsDir,
        workspacesBase: wsDir ? path.dirname(wsDir) : '',
        extraContract:
          '请根据输入剧本严格输出 JSON，不要输出任何额外说明或 Markdown 以外的文字。JSON 结构：{"logline":"一句话核心故事梗概(<=90字)","genre":"题材类型(如悬疑推理/都市商战/古装仙侠)","theme":"核心主题","visualBible":"视觉影调与镜头风格规范(<=120字)","episodeSummaries":[{"index":1,"title":"分集标题","logline":"单集梗概与钩子(<=70字)","primaryLocation":"主场景名"}]}',
      });

      const aiRes = await callSingleTurnVision({
        cfg: agentConfig,
        systemPrompt: composedBreakdown.systemPrompt,
        userText: `共 ${splits.length} 集，文件名：${safeName}\n\n${epPreview}`,
        images: [],
        maxTokens: 1600,
      });

      if (aiRes?.ok && aiRes.text) {
        const parsedJson = extractJsonObject(aiRes.text);
        if (parsedJson && typeof parsedJson === 'object') {
          usedAi = true;
          if (typeof parsedJson.logline === 'string' && parsedJson.logline.trim()) {
            understanding.logline = parsedJson.logline.trim();
          }
          if (typeof parsedJson.genre === 'string' && parsedJson.genre.trim()) {
            understanding.genre = parsedJson.genre.trim();
          }
          if (typeof parsedJson.theme === 'string' && parsedJson.theme.trim()) {
            understanding.theme = parsedJson.theme.trim();
          }
          if (typeof parsedJson.visualBible === 'string' && parsedJson.visualBible.trim()) {
            understanding.visualBible = parsedJson.visualBible.trim();
          }
          if (Array.isArray(parsedJson.episodeSummaries)) {
            understanding.episodeSummaries = parsedJson.episodeSummaries;
          }
        }
      }
    } catch {
      usedAi = false;
    }
  }

  // Apply AI episode summaries onto split entries
  const aiSummaryByIdx = new Map();
  for (const item of understanding.episodeSummaries || []) {
    const idx = Number(item?.index);
    if (Number.isInteger(idx) && idx >= 1) aiSummaryByIdx.set(idx, item);
  }

  const nowIso = new Date().toISOString();
  const existingEpisodes = Array.isArray(state.episodes) ? state.episodes : [];
  let totalScenes = 0;

  if (splits.length === 1) {
    // Update active episode cleanly while preserving ALL locked shots/nodes
    const activeEp =
      existingEpisodes.find((e) => e.id === state.project?.activeEpisodeId) ||
      existingEpisodes[0];
    const sp = splits[0];
    const aiEp = aiSummaryByIdx.get(1);
    const breakdown = extractIndustrialBreakdown(sp.text);
    totalScenes = breakdown.length;

    if (activeEp) {
      activeEp.scriptMd = sp.text;
      activeEp.breakdown = breakdown;
      activeEp.primaryLocation =
        aiEp?.primaryLocation || breakdown[0]?.location || breakdown[0]?.heading || activeEp.primaryLocation || '';
      if (aiEp?.title) activeEp.title = aiEp.title;
      else if (!activeEp.title || /^第\s*1\s*集$/.test(activeEp.title)) activeEp.title = sp.title;
      if (aiEp?.logline) activeEp.logline = aiEp.logline;
      else if (!activeEp.logline) activeEp.logline = understanding.logline;
      activeEp.updatedAt = nowIso;
      // Preserve existing shots & canvasNodes (especially locked ones) untouched
    } else {
      const fresh = buildFreshEpisode(
        1,
        { ...sp, title: aiEp?.title || sp.title, logline: aiEp?.logline || understanding.logline },
        breakdown,
        nowIso
      );
      if (aiEp?.primaryLocation) fresh.primaryLocation = aiEp.primaryLocation;
      state.episodes = [fresh];
    }
  } else {
    // Multi-episode ingestion: preserve locked shots/nodes on any existing episodes!
    const nextEpisodes = [];
    for (let i = 0; i < splits.length; i += 1) {
      const sp = splits[i];
      const aiEp = aiSummaryByIdx.get(i + 1);
      const breakdown = extractIndustrialBreakdown(sp.text);
      totalScenes += breakdown.length;
      const existing = existingEpisodes[i];

      if (existing && hasLockedContent(existing)) {
        // Strictly retain all locked shots & locked canvas nodes on this episode
        existing.scriptMd = sp.text;
        existing.breakdown = breakdown;
        existing.primaryLocation =
          aiEp?.primaryLocation || breakdown[0]?.location || breakdown[0]?.heading || existing.primaryLocation || '';
        existing.title = aiEp?.title || sp.title || existing.title;
        existing.logline =
          aiEp?.logline ||
          breakdown.slice(0, 2).map((s) => s.summary).filter(Boolean).join('；').slice(0, 120) ||
          existing.logline;
        existing.shots = (existing.shots || []).filter((s) => s.ownership === 'locked');
        existing.canvasNodes = (existing.canvasNodes || []).filter((n) => n.ownership === 'locked');
        const lockedNodeIds = new Set(existing.canvasNodes.map((n) => n.id));
        existing.canvasEdges = (existing.canvasEdges || []).filter(
          (e) => lockedNodeIds.has(e.from) && lockedNodeIds.has(e.to)
        );
        existing.updatedAt = nowIso;
        nextEpisodes.push(existing);
      } else {
        const fresh = buildFreshEpisode(
          i + 1,
          { ...sp, title: aiEp?.title || sp.title, logline: aiEp?.logline || '' },
          breakdown,
          nowIso
        );
        if (aiEp?.primaryLocation) fresh.primaryLocation = aiEp.primaryLocation;
        nextEpisodes.push(fresh);
      }
    }

    // Never drop any trailing existing episode that contains locked shots/nodes
    for (let j = splits.length; j < existingEpisodes.length; j += 1) {
      if (hasLockedContent(existingEpisodes[j])) {
        nextEpisodes.push(existingEpisodes[j]);
      }
    }

    state.episodes = nextEpisodes;
  }

  // Update project & bible metadata
  if (!state.project) state.project = {};
  if (isUnnamedProjectTitle(state.project.title) && inferredTitle) {
    state.project.title = inferredTitle;
  }
  if (!state.project.genre && understanding.genre) {
    state.project.genre = understanding.genre;
  }
  state.project.activeEpisodeId = state.episodes[0]?.id || state.project.activeEpisodeId;
  state.project.targetEpisodes = Math.max(Number(state.project.targetEpisodes || 0), state.episodes.length);
  state.project.updatedAt = nowIso;

  if (!state.bible || typeof state.bible !== 'object') state.bible = {};
  state.bible.logline = understanding.logline || state.bible.logline || '';
  state.bible.genre = understanding.genre || state.bible.genre || '';
  if (understanding.theme) state.bible.theme = understanding.theme;
  state.bible.visualBible = understanding.visualBible || state.bible.visualBible || '';
  state.bible.episodePlanCount = Math.max(Number(state.bible.episodePlanCount || 0), state.episodes.length);
  state.bible.beats = state.episodes.slice(0, 30).map((e, idx) => ({
    id: `beat_ep_${idx + 1}`,
    act: e.arc || `EP${String(idx + 1).padStart(2, '0')}`,
    title: e.title,
    summary: e.logline || e.breakdown?.[0]?.summary || '',
  }));

  // Save raw uploaded script to <workspaceDir>/scripts/<safeFileName>
  const targetWsDir = workspaceDir || state.project?.workspaceDir || '';
  let savedScriptPath = '';
  if (targetWsDir && fs.existsSync(targetWsDir)) {
    try {
      const scriptsDir = path.join(targetWsDir, 'scripts');
      fs.mkdirSync(scriptsDir, { recursive: true });
      savedScriptPath = path.join(scriptsDir, safeName);
      fs.writeFileSync(savedScriptPath, inputBuf);
    } catch {
      savedScriptPath = '';
    }
  }

  const summary = `已导入《${safeName}》（${parsed.format.toUpperCase()}，${text.length} 字），拆分为 ${state.episodes.length} 集 / ${totalScenes} 场，并自动完成顺场表与策划圣经理解${usedAi ? '（AI 增强）' : '（本地解析）'}。`;

  return {
    ok: true,
    format: parsed.format,
    fileName: safeName,
    totalChars: text.length,
    episodesCount: state.episodes.length,
    totalScenes,
    usedAi,
    savedScriptPath,
    summary,
  };
}

// =========================================================================
// 3. Asset Extraction from Scripts (Characters / Scenes / Props)
// =========================================================================

function findFirstContextSnippet(texts, keyword) {
  for (const t of texts) {
    const lines = normalizeText(t).split('\n');
    for (const line of lines) {
      const clean = line.trim().replace(/\*\*/g, '');
      if (clean && clean.includes(keyword)) {
        return clean.slice(0, 100);
      }
    }
  }
  return '';
}

/**
 * 3. Extract Characters, Scenes & Props into `state.assets` with strict lock protection.
 */
export async function extractAssetsFromScripts({
  state,
  ep = null,
  scope = 'episode',
  agentConfig = null,
}) {
  if (!state || typeof state !== 'object') {
    return { ok: false, error: '缺少有效项目状态 state' };
  }
  const allEpisodes = Array.isArray(state.episodes) ? state.episodes : [];
  const targetEpisodes =
    scope === 'all'
      ? allEpisodes.filter((e) => e && (e.scriptMd || (e.breakdown && e.breakdown.length > 0)))
      : [ep || allEpisodes.find((e) => e.id === state.project?.activeEpisodeId) || allEpisodes[0]].filter(Boolean);

  if (targetEpisodes.length === 0) {
    return { ok: false, error: '当前没有可供抽取资产的剧集或剧本内容' };
  }

  const charStats = new Map();
  const sceneStats = new Map();
  const propStats = new Map();
  const scriptTexts = [];

  for (const itemEp of targetEpisodes) {
    const md = String(itemEp.scriptMd || '');
    if (md) scriptTexts.push(md);
    if (!Array.isArray(itemEp.breakdown) || itemEp.breakdown.length === 0) {
      if (md.trim()) itemEp.breakdown = extractIndustrialBreakdown(md);
      else itemEp.breakdown = [];
    }

    // Count dialogue speakers directly from scriptMd
    for (const line of normalizeText(md).split('\n')) {
      const dlg = parseDialogueLine(line);
      if (!dlg) continue;
      const key = normalizeAssetKey(dlg.speaker);
      if (!key) continue;
      const cur = charStats.get(key) || { name: dlg.speaker, count: 0, snippet: '' };
      cur.count += 1;
      if (!cur.snippet) cur.snippet = `${dlg.speaker}：「${dlg.dialogue.slice(0, 50)}」`;
      charStats.set(key, cur);
    }

    // Aggregate from breakdown (cast, locations, props)
    for (const sc of itemEp.breakdown || []) {
      for (const name of sc.cast || []) {
        const clean = cleanSpeakerName(name);
        const key = normalizeAssetKey(clean);
        if (!key) continue;
        const cur = charStats.get(key) || { name: clean, count: 0, snippet: '' };
        cur.count += 1;
        if (!cur.snippet) cur.snippet = findFirstContextSnippet([md], clean) || sc.summary || '';
        charStats.set(key, cur);
      }

      const locName = String(sc.location || sc.heading || '').trim();
      const locKey = normalizeAssetKey(locName);
      if (locKey && locName !== '未命名场景') {
        const cur = sceneStats.get(locKey) || {
          name: locName,
          count: 0,
          intExt: sc.intExt || '内',
          timeOfDay: sc.timeOfDay || '日',
          snippet: sc.summary || '',
        };
        cur.count += 1;
        if (!cur.snippet && sc.summary) cur.snippet = sc.summary;
        sceneStats.set(locKey, cur);
      }

      for (const propName of sc.props || []) {
        const cleanProp = String(propName || '').trim();
        const propKey = normalizeAssetKey(cleanProp);
        if (!propKey) continue;
        const cur = propStats.get(propKey) || { name: cleanProp, count: 0, snippet: '' };
        cur.count += 1;
        if (!cur.snippet) cur.snippet = findFirstContextSnippet([md], cleanProp) || sc.summary || '';
        propStats.set(propKey, cur);
      }
    }
  }

  const candidateChars = [...charStats.values()].sort((a, b) => b.count - a.count).slice(0, 18);
  const candidateScenes = [...sceneStats.values()].sort((a, b) => b.count - a.count).slice(0, 15);
  const candidateProps = [...propStats.values()].sort((a, b) => b.count - a.count).slice(0, 12);
  const bibleDirective = buildBibleStyleDirective(state);

  // Optional LLM enrichment for role / visualAnchor / voiceProfile
  let usedAi = false;
  const aiMap = new Map();
  if (
    hasExternalLlm(agentConfig) &&
    (candidateChars.length > 0 || candidateScenes.length > 0 || candidateProps.length > 0)
  ) {
    try {
      const excerpt = scriptTexts.join('\n\n---\n\n').slice(0, 6000);
      const directiveHeader = bibleDirective.promptBlock
        ? `【全剧世界观与视觉基准（所有资产 visualAnchor 必须严格继承）】\n${bibleDirective.promptBlock}\n\n`
        : '';
      const wsDir = state?.project?.workspaceDir || '';
      const composedAsset = composeSpecialistPrompt({
        roleId: 'asset_extractor',
        project: state?.project,
        bible: state?.bible,
        memoryMd: state?.memoryMd || '',
        stateSkills: state?.skills || [],
        workspaceDir: wsDir,
        workspacesBase: wsDir ? path.dirname(wsDir) : '',
        targetModel: state?.providers?.defaultImageModel || 'seedream',
        extraContract:
          '严格输出 JSON，不要输出额外说明：{"characters":[{"name":"","role":"","summary":"","visualAnchor":"外貌、服装、气质、标志性配饰","voiceProfile":"声线质感与情绪语态"}],"scenes":[{"name":"","role":"","summary":"","visualAnchor":"空间建筑、材质、主光影色温"}],"props":[{"name":"","role":"","summary":"","visualAnchor":"材质细节与戏剧功能"}]}',
      });
      const aiRes = await callSingleTurnVision({
        cfg: agentConfig,
        systemPrompt: composedAsset.systemPrompt,
        userText: `${directiveHeader}候选角色：${candidateChars.map((c) => c.name).join('、') || '无'}\n候选场景：${candidateScenes.map((s) => s.name).join('、') || '无'}\n候选道具：${candidateProps.map((p) => p.name).join('、') || '无'}\n\n剧本节选：\n${excerpt}`,
        images: [],
        maxTokens: 1800,
      });

      if (aiRes?.ok && aiRes.text) {
        const parsedJson = extractJsonObject(aiRes.text);
        if (parsedJson && typeof parsedJson === 'object') {
          usedAi = true;
          for (const [groupKey, kind] of [
            ['characters', 'character'],
            ['scenes', 'scene'],
            ['props', 'prop'],
          ]) {
            for (const entry of Array.isArray(parsedJson[groupKey]) ? parsedJson[groupKey] : []) {
              const k = normalizeAssetKey(entry?.name);
              if (k) aiMap.set(`${kind}:${k}`, entry);
            }
          }
        }
      }
    } catch {
      usedAi = false;
    }
  }

  if (!Array.isArray(state.assets)) state.assets = [];

  const desiredAssets = [
    ...candidateChars.map((c, idx) => {
      const ai = aiMap.get(`character:${normalizeAssetKey(c.name)}`);
      return {
        kind: 'character',
        name: c.name,
        role: ai?.role || (idx === 0 ? '核心主角' : idx <= 2 ? '主要角色' : '出场角色'),
        summary: ai?.summary || `出场/对白 ${c.count} 次。${c.snippet || ''}`.trim(),
        visualAnchor:
          ai?.visualAnchor ||
          `固定面部特征与服装造型，严格遵循全剧视觉与世界观基准：${bibleDirective.compactDirective}。`,
        turnaroundSpec: '正/侧/背三视图锁脸参考，保持五官与发型跨镜头一致',
        voiceProfile: ai?.voiceProfile || '中文自然影视对白音色，情绪克制清晰',
      };
    }),
    ...candidateScenes.map((s, idx) => {
      const ai = aiMap.get(`scene:${normalizeAssetKey(s.name)}`);
      return {
        kind: 'scene',
        name: s.name,
        role: ai?.role || (idx === 0 ? '主场景（高频复用）' : '剧情场景'),
        summary: ai?.summary || `${s.intExt}景 · ${s.timeOfDay}（出现 ${s.count} 场）。${s.snippet || ''}`.trim(),
        visualAnchor:
          ai?.visualAnchor ||
          `${s.name}，${s.intExt}景${s.timeOfDay}，稳定空间格局与一致环境光影色温，遵循：${bibleDirective.compactDirective}。`,
        turnaroundSpec: '广角定场图 + 核心机位空间参考',
        voiceProfile: '',
      };
    }),
    ...candidateProps.map((p) => {
      const ai = aiMap.get(`prop:${normalizeAssetKey(p.name)}`);
      return {
        kind: 'prop',
        name: p.name,
        role: ai?.role || '关键剧情道具',
        summary: ai?.summary || `剧本提及 ${p.count} 次。${p.snippet || ''}`.trim(),
        visualAnchor:
          ai?.visualAnchor ||
          `${p.name}，清晰材质纹理与标志性细节，特写镜头保持外形一致，契合：${bibleDirective.compactDirective}。`,
        turnaroundSpec: '高细节微距参考图',
        voiceProfile: '',
      };
    }),
  ];

  let addedCount = 0;
  let updatedCount = 0;
  let skippedLockedCount = 0;
  const addedNames = [];
  const nowStamp = Date.now().toString(36).slice(-4);

  for (let i = 0; i < desiredAssets.length; i += 1) {
    const item = desiredAssets[i];
    const normKey = normalizeAssetKey(item.name);
    const existing = state.assets.find((a) => normalizeAssetKey(a.name) === normKey);

    if (existing) {
      if (existing.ownership === 'locked') {
        skippedLockedCount += 1;
        continue;
      }
      let changed = false;
      if (!existing.role && item.role) {
        existing.role = item.role;
        changed = true;
      }
      if ((!existing.summary || usedAi) && item.summary) {
        existing.summary = item.summary;
        changed = true;
      }
      if ((!existing.visualAnchor || usedAi) && item.visualAnchor) {
        existing.visualAnchor = item.visualAnchor;
        changed = true;
      }
      if (item.voiceProfile && (!existing.voiceProfile || usedAi)) {
        existing.voiceProfile = item.voiceProfile;
        changed = true;
      }
      if (!existing.turnaroundSpec && item.turnaroundSpec) {
        existing.turnaroundSpec = item.turnaroundSpec;
        changed = true;
      }
      if (changed) updatedCount += 1;
      continue;
    }

    state.assets.push({
      id: `asset_${item.kind.slice(0, 4)}_${nowStamp}_${i + 1}`,
      kind: item.kind,
      name: item.name,
      role: item.role,
      summary: item.summary,
      visualAnchor: item.visualAnchor,
      turnaroundSpec: item.turnaroundSpec,
      outfits: [],
      voiceProfile: item.voiceProfile,
      previewUrl: '',
      ownership: 'agent_draft',
    });
    addedCount += 1;
    addedNames.push(item.name);
  }

  return {
    ok: true,
    addedCount,
    updatedCount,
    skippedLockedCount,
    totalAssets: state.assets.length,
    addedNames,
    usedAi,
  };
}

// =========================================================================
// 4. Storyboard Generation from Script + Canvas DAG Sync
// =========================================================================

function calcDialogueDurationSec(dialogue, fallback = 3.5) {
  const clean = String(dialogue || '').replace(/[\s，。！？、；：""''（）()【】\[\]…—\-]/g, '');
  if (!clean) return fallback;
  return Math.max(2.5, Math.min(8, Math.ceil(clean.length / 3.8)));
}

function resolveCastBindings({ state, scene, speaker, castNames = [], visualPrompt = '', videoPrompt = '', dialogue = '' }) {
  const assets = Array.isArray(state?.assets) ? state.assets : [];
  const castIds = [];
  const charNames = [];
  let matchedSceneAsset = null;

  const combinedText = `${scene || ''} ${speaker || ''} ${castNames.join(' ')} ${visualPrompt || ''} ${videoPrompt || ''} ${dialogue || ''}`;

  for (const a of assets) {
    if (!a?.name) continue;
    const isExplicit =
      (speaker && normalizeAssetKey(speaker) === normalizeAssetKey(a.name)) ||
      castNames.some((n) => normalizeAssetKey(n) === normalizeAssetKey(a.name));
    const isMentioned = combinedText.includes(a.name);

    if (a.kind === 'scene') {
      if (!matchedSceneAsset && (String(scene || '').includes(a.name) || isMentioned)) {
        matchedSceneAsset = a;
        if (!castIds.includes(a.id)) castIds.push(a.id);
      }
      continue;
    }

    if (isExplicit || isMentioned) {
      if (!castIds.includes(a.id)) castIds.push(a.id);
      if (a.kind === 'character' && !charNames.includes(a.name)) {
        charNames.push(a.name);
      }
    }
  }

  let nextVisual = String(visualPrompt || '').trim();
  let nextVideo = String(videoPrompt || '').trim();
  const tags = [];
  if (matchedSceneAsset && !nextVisual.includes(`@${matchedSceneAsset.name}`)) {
    tags.push(`@${matchedSceneAsset.name}`);
  }
  for (const cn of charNames.slice(0, 3)) {
    if (!nextVisual.includes(`@${cn}`)) tags.push(`@${cn}`);
  }
  if (tags.length > 0) {
    nextVisual = `${tags.join(' ')}，${nextVisual}`;
  }

  const videoTags = [];
  if (matchedSceneAsset && !nextVideo.includes(`@${matchedSceneAsset.name}`)) {
    videoTags.push(`@${matchedSceneAsset.name}`);
  }
  for (const cn of charNames.slice(0, 3)) {
    if (!nextVideo.includes(`@${cn}`)) videoTags.push(`@${cn}`);
  }
  if (videoTags.length > 0) {
    nextVideo = `${videoTags.join(' ')} — ${nextVideo}`;
  }

  return { castIds, visualPrompt: nextVisual, videoPrompt: nextVideo };
}

function buildDeterministicShotsForEpisode({ state, ep, targetShotCount = 0 }) {
  const blocks = splitScriptIntoSceneBlocks(ep.scriptMd);
  const breakdown = Array.isArray(ep.breakdown) && ep.breakdown.length > 0
    ? ep.breakdown
    : extractIndustrialBreakdown(ep.scriptMd);
  const bibleDirective = buildBibleStyleDirective(state);
  const visualStyle = bibleDirective.compactDirective;
  const videoStyleSuffix = bibleDirective.hasDirective
    ? ` Style & Worldview: ${bibleDirective.compactDirective.slice(0, 180)}.`
    : '';
  const draftShots = [];

  for (let i = 0; i < breakdown.length; i += 1) {
    const sc = breakdown[i];
    const blk = blocks[i];
    const bodyLines = blk ? blk.bodyLines : [];
    const dialogueBeats = [];
    const actionLines = [];

    for (const line of bodyLines) {
      const dlg = parseDialogueLine(line);
      if (dlg) {
        dialogueBeats.push(dlg);
      } else {
        const cleanAction = line.trim().replace(/\*\*/g, '');
        if (cleanAction && !/^>/.test(cleanAction) && !/^(?:人物|道具|特效|音效)[：:]/.test(cleanAction)) {
          actionLines.push(cleanAction);
        }
      }
    }

    const locLabel = sc.location || sc.heading;
    const sceneLabel = `${locLabel} · ${sc.intExt || '内'}/${sc.timeOfDay || '日'}`;
    const sceneCast = sc.cast || [];
    const primaryAction = actionLines[0] || sc.summary || `${locLabel}环境建立`;

    // Shot 1: Establishing Wide
    const estCast = sceneCast.slice(0, 2);
    draftShots.push({
      scene: sceneLabel,
      title: `${locLabel.slice(0, 10)} · 定场建立`,
      framing: '全景 / 建立镜头',
      cameraMove: '缓慢前推 Dolly In',
      durationSec: 3.5,
      speaker: '',
      dialogue: '',
      visualPrompt: `${sceneLabel}全景构图，${primaryAction}，${visualStyle}`,
      videoPrompt: `Cinematic establishing wide shot of ${locLabel}, ${sc.intExt}/${sc.timeOfDay} atmosphere, slow controlled dolly-in, ${sc.vfx || 'realistic lighting'}.${videoStyleSuffix}`,
      audioNote: sc.sfx || sc.sound || '环境底噪建立',
      castNames: estCast,
    });

    if (dialogueBeats.length === 0) {
      // Silent action beat -> Medium + Close-up
      const secondAction = actionLines.slice(1).join(' ').slice(0, 90) || primaryAction;
      draftShots.push({
        scene: sceneLabel,
        title: `${locLabel.slice(0, 10)} · 动作推进`,
        framing: '中景',
        cameraMove: '平稳跟拍 Tracking',
        durationSec: 4.0,
        speaker: '',
        dialogue: '',
        visualPrompt: `${sceneLabel}中景动态，${secondAction}，${visualStyle}`,
        videoPrompt: `Medium tracking shot capturing key action in ${locLabel}, natural motion continuity, crisp cinematic depth of field.${videoStyleSuffix}`,
        audioNote: sc.sfx || '动作拟音 + 氛围铺底',
        castNames: sceneCast.slice(0, 2),
      });
    } else {
      // Map dialogue beats cleanly into Medium -> Close-Up shots (cap per scene unless targetShotCount asks for more)
      const maxDialogueShots = dialogueBeats.length <= 2 ? dialogueBeats.length : Math.min(dialogueBeats.length, 3);
      for (let d = 0; d < maxDialogueShots; d += 1) {
        const beat = dialogueBeats[d];
        const isFinalBeat = d === maxDialogueShots - 1;
        const mergedDialogue =
          isFinalBeat && dialogueBeats.length > maxDialogueShots
            ? dialogueBeats
                .slice(d)
                .filter((b) => b.speaker === beat.speaker)
                .slice(0, 2)
                .map((b) => b.dialogue)
                .join(' ')
            : beat.dialogue;
        const durationSec = calcDialogueDurationSec(mergedDialogue, 3.5);
        const framing = d === 0 ? '中景 / 过肩构图' : '近景特写';
        const cameraMove = d === 0 ? '缓慢推进 Dolly In' : '微推固定特写 Subtle Push-in';
        const emotionCue = beat.emotion ? `（${beat.emotion}）` : '';

        draftShots.push({
          scene: sceneLabel,
          title: `${beat.speaker}${emotionCue} · ${isFinalBeat ? '情绪特写' : '对白交锋'}`,
          framing,
          cameraMove,
          durationSec,
          speaker: beat.speaker,
          dialogue: mergedDialogue,
          visualPrompt: `${sceneLabel}${framing}，${beat.speaker}${emotionCue}正视对手说出关键台词，表情细腻清晰，${visualStyle}`,
          videoPrompt: `${d === 0 ? 'Medium cinematic shot' : 'Emotional close-up'} of ${beat.speaker} speaking with subtle facial expression and natural lip motion, ${cameraMove}, shallow depth of field.${videoStyleSuffix}`,
          audioNote: `${beat.speaker}对白清晰收音 + ${sc.sfx || '克制环境底噪'}`,
          castNames: [beat.speaker, ...sceneCast.filter((c) => c !== beat.speaker).slice(0, 1)],
        });
      }
    }
  }

  // Respect optional targetShotCount softly (trim excess or pad a closing reaction shot)
  const wanted = Number(targetShotCount);
  if (Number.isFinite(wanted) && wanted > 0) {
    if (draftShots.length > wanted) {
      return draftShots.slice(0, wanted);
    }
  }
  return draftShots;
}

function getMaxLockedShotSeq(lockedShots) {
  let maxSeq = 0;
  for (const s of lockedShots) {
    const m = String(s.code || '').match(/(\d+)\s*$/);
    if (m) maxSeq = Math.max(maxSeq, Number.parseInt(m[1], 10));
  }
  return maxSeq;
}

function syncGeneratedShotsToCanvas(ep, createdShots, state) {
  if (!Array.isArray(ep.canvasNodes)) ep.canvasNodes = [];
  if (!Array.isArray(ep.canvasEdges)) ep.canvasEdges = [];

  const lockedNodes = ep.canvasNodes.filter((n) => n.ownership === 'locked');
  const lockedNodeIds = new Set(lockedNodes.map((n) => n.id));
  const lockedShotIds = new Set((ep.shots || []).filter((s) => s.ownership === 'locked').map((s) => s.id));

  // Keep locked nodes + any non-shot/non-script unlocked nodes (e.g. stage3d/asset/editor)
  const keptNodes = ep.canvasNodes.filter((n) => {
    if (n.ownership === 'locked') return true;
    if (n.type === 'shot') return false;
    if (n.type === 'script' && String(n.id || '').startsWith('node_script_')) return false;
    return true;
  });

  // Update or create script source node
  let scriptNode = keptNodes.find((n) => n.type === 'script');
  let syncedNodesCount = 0;
  if (!scriptNode) {
    scriptNode = {
      id: `node_script_${ep.code || ep.id}`,
      type: 'script',
      title: `${ep.code || 'EP01'} 剧本源`,
      subtitle: `${ep.title || '当前分集'} · ${(ep.breakdown || []).length} 场`,
      x: 40,
      y: 80,
      refId: ep.id,
      ownership: 'agent_draft',
      status: 'done',
      data: {
        prompt: ep.logline || String(ep.scriptMd || '').slice(0, 240),
        mode: 'script_breakdown',
      },
    };
    keptNodes.unshift(scriptNode);
    syncedNodesCount += 1;
  } else if (scriptNode.ownership !== 'locked') {
    scriptNode.subtitle = `${ep.title || '当前分集'} · ${(ep.breakdown || []).length} 场`;
    if (!scriptNode.data) scriptNode.data = {};
    scriptNode.data.prompt = ep.logline || String(ep.scriptMd || '').slice(0, 240);
    syncedNodesCount += 1;
  }

  // Compute safe Y starting below any locked shot-column nodes
  const lockedShotColMaxY = lockedNodes
    .filter((n) => (n.x || 0) >= 300 && (n.x || 0) <= 650)
    .reduce((m, n) => Math.max(m, n.y || 0), -200);
  const startY = lockedShotColMaxY >= 0 ? lockedShotColMaxY + 260 : 60;

  const newShotNodes = createdShots.map((shot, idx) => ({
    id: `node_${shot.id}`,
    type: 'shot',
    title: `${shot.code} ${shot.title}`,
    subtitle: `${shot.durationSec}s · ${shot.framing} · ${shot.cameraMove}`,
    x: 460 + (idx % 3) * 420,
    y: startY + Math.floor(idx / 3) * 380,
    refId: shot.id,
    ownership: 'agent_draft',
    status: 'idle',
    data: {
      prompt: shot.visualPrompt,
      videoPrompt: shot.videoPrompt,
      model: shot.model || state.providers?.defaultVideoModel || 'Seedance 2.6 Pro',
      mode: 'image-to-video',
      aspectRatio: state.project?.aspectRatio || '16:9',
      durationSec: shot.durationSec,
      channel: 'video',
    },
  }));

  syncedNodesCount += newShotNodes.length;
  ep.canvasNodes = [...keptNodes, ...newShotNodes];

  // Clean dangling edges while preserving locked edges
  const validNodeIds = new Set(ep.canvasNodes.map((n) => n.id));
  const keptEdges = ep.canvasEdges.filter(
    (e) =>
      validNodeIds.has(e.from) &&
      validNodeIds.has(e.to) &&
      (lockedNodeIds.has(e.from) || lockedNodeIds.has(e.to) || !String(e.id || '').startsWith('e_sb_'))
  );

  const edgeKeys = new Set(keptEdges.map((e) => `${e.from}->${e.to}`));
  const addEdge = (from, to, label = '') => {
    if (!from || !to || from === to) return;
    const key = `${from}->${to}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    keptEdges.push({
      id: `e_sb_${Date.now().toString(36)}_${keptEdges.length + 1}`,
      from,
      to,
      sourceHandle: 'out',
      targetHandle: 'in',
      kind: 'sequence',
      label,
    });
  };

  // Wire script -> first shot & sequence chain across newly created shots
  if (newShotNodes.length > 0) {
    addEdge(scriptNode.id, newShotNodes[0].id, '分镜拆解');
    for (let i = 0; i < newShotNodes.length - 1; i += 1) {
      addEdge(newShotNodes[i].id, newShotNodes[i + 1].id, '切镜');
    }
  }

  // Keep locked shot nodes untouched (already preserved in keptNodes)
  void lockedShotIds;
  ep.canvasEdges = keptEdges;
  return syncedNodesCount;
}

/**
 * 4. Generate Storyboard Shots from Episode Script + optional Canvas Sync.
 */
export async function generateStoryboardFromScript({
  state,
  ep,
  targetShotCount = 0,
  syncToCanvas = true,
  agentConfig = null,
}) {
  if (!state || !ep) {
    return { ok: false, error: '当前没有活跃分集，无法生成分镜' };
  }

  const scriptMd = String(ep.scriptMd || '').trim();
  const hasBreakdown = Array.isArray(ep.breakdown) && ep.breakdown.length > 0;
  if (!scriptMd && !hasBreakdown) {
    return { ok: false, error: '当前分集尚未写入剧本，请先上传或填写剧本' };
  }

  if (!hasBreakdown && scriptMd) {
    ep.breakdown = extractIndustrialBreakdown(scriptMd);
  }

  const defaultVideoModel = state.providers?.defaultVideoModel || 'Seedance 2.6 Pro';
  const epNumMatch = String(ep.code || '').match(/(\d+)/);
  const epNum = epNumMatch ? epNumMatch[1].padStart(2, '0') : '01';
  let rawShots = [];
  let usedAi = false;

  // LLM path when external LLM is configured
  const bibleDirective = buildBibleStyleDirective(state);
  if (hasExternalLlm(agentConfig)) {
    try {
      const charList = (state.assets || []).filter((a) => a.kind === 'character').map((a) => `@${a.name}`).join('、');
      const sceneList = (state.assets || []).filter((a) => a.kind === 'scene').map((a) => `@${a.name}`).join('、');
      const countHint =
        Number(targetShotCount) > 0
          ? `请生成约 ${Number(targetShotCount)} 个镜头。`
          : '每场生成 2~3 个高质量镜头（定场全景 -> 对白/动作中景 -> 情绪特写）。';
      const directiveHeader = bibleDirective.promptBlock
        ? `【全剧世界观与视觉基准（所有镜头提示词必须严格继承）】\n${bibleDirective.promptBlock}\n`
        : '';

      const wsDir = state?.project?.workspaceDir || '';
      const composedStoryboard = composeSpecialistPrompt({
        roleId: 'storyboard_dp',
        project: state?.project,
        bible: state?.bible,
        memoryMd: state?.memoryMd || '',
        stateSkills: state?.skills || [],
        workspaceDir: wsDir,
        workspacesBase: wsDir ? path.dirname(wsDir) : '',
        targetModel: state?.providers?.defaultVideoModel || 'doubao-seedance-2-6-pro',
        extraContract:
          '严格输出 JSON，不要输出额外说明：{"shots":[{"scene":"所属场次","title":"镜头标题","framing":"景别","cameraMove":"运镜","durationSec":3.5,"speaker":"说话人(无对白留空)","dialogue":"台词(无则留空)","visualPrompt":"含@角色名和@场景名的关键帧提示词","videoPrompt":"含@角色名和@场景名的视频动态提示词","audioNote":"音效与对白备注","castNames":["角色名"]}]}。',
      });

      const aiRes = await callSingleTurnVision({
        cfg: agentConfig,
        systemPrompt: composedStoryboard.systemPrompt,
        userText: `${directiveHeader}项目画幅：${state.project?.aspectRatio || '16:9'}\n已有角色资产：${charList || '无'}\n已有场景资产：${sceneList || '无'}\n${countHint}\n\n本集剧本（${ep.code} ${ep.title}）：\n${scriptMd.slice(0, 7000)}`,
        images: [],
        maxTokens: 2400,
      });

      if (aiRes?.ok && aiRes.text) {
        const parsedJson = extractJsonObject(aiRes.text);
        if (parsedJson && Array.isArray(parsedJson.shots) && parsedJson.shots.length > 0) {
          rawShots = parsedJson.shots;
          usedAi = true;
        }
      }
    } catch {
      rawShots = [];
      usedAi = false;
    }
  }

  // Deterministic fallback path (zero API key, always produces usable shots)
  if (rawShots.length === 0) {
    rawShots = buildDeterministicShotsForEpisode({ state, ep, targetShotCount });
  }

  // Strict lock protection: preserve ALL locked shots
  const existingShots = Array.isArray(ep.shots) ? ep.shots : [];
  const lockedShots = existingShots.filter((s) => s.ownership === 'locked');
  const skippedLockedCount = lockedShots.length;
  const startSeq = getMaxLockedShotSeq(lockedShots);
  const nowIso = new Date().toISOString();
  const stamp = Date.now().toString(36);

  const createdShots = rawShots.map((item, idx) => {
    const seq = String(startSeq + idx + 1).padStart(2, '0');
    const dialogue = String(item.dialogue || '').trim();
    const speaker = String(item.speaker || '').trim();
    const rawDuration = Number(item.durationSec);
    const minDialogueDur = dialogue ? calcDialogueDurationSec(dialogue, 3.5) : 3.5;
    const durationSec = Number.isFinite(rawDuration) && rawDuration >= 2
      ? Math.max(rawDuration, dialogue ? minDialogueDur : rawDuration)
      : minDialogueDur;

    const bound = resolveCastBindings({
      state,
      scene: item.scene,
      speaker,
      castNames: Array.isArray(item.castNames) ? item.castNames : [],
      visualPrompt: item.visualPrompt || `${item.scene || ''}，${item.title || '电影级画面'}`,
      videoPrompt: item.videoPrompt || `Cinematic motion for ${item.title || 'shot'}, smooth camera movement.`,
      dialogue,
    });

    return {
      id: `shot_${stamp}_${idx + 1}`,
      code: `S${epNum}·${seq}`,
      scene: String(item.scene || ep.primaryLocation || '主场次').trim(),
      title: String(item.title || `镜头 ${seq}`).trim(),
      durationSec: Number(Math.min(12, Math.max(2, durationSec)).toFixed(1)),
      transition: 'cut',
      framing: String(item.framing || '中景').trim(),
      cameraMove: String(item.cameraMove || '缓慢前推 Dolly In').trim(),
      speaker,
      dialogue,
      visualPrompt: bound.visualPrompt,
      videoPrompt: bound.videoPrompt,
      audioNote: String(item.audioNote || '环境底噪 + 对白').trim(),
      model: defaultVideoModel,
      castIds: bound.castIds,
      ownership: 'agent_draft',
      previewUrl: '',
      mediaType: 'image',
      updatedAt: nowIso,
      notes: usedAi ? '剧本 AI 自动拆镜' : '剧本规则自动拆镜',
      qcStatus: 'pending',
      lipSync: Boolean(dialogue),
    };
  });

  ep.shots = [...lockedShots, ...createdShots];
  ep.updatedAt = nowIso;

  let syncedNodesCount = 0;
  if (syncToCanvas !== false) {
    syncedNodesCount = syncGeneratedShotsToCanvas(ep, createdShots, state);
  }

  return {
    ok: true,
    createdShotsCount: createdShots.length,
    skippedLockedCount,
    syncedNodesCount,
    totalShots: ep.shots.length,
    usedAi,
  };
}
