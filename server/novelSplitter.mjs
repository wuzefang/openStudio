/**
 * OpenStudio — Real LLM Novel / Story Outline → Multi-Episode Script & Shot Splitter (`server/novelSplitter.mjs`)
 *
 * Turns raw novel chapters or story outlines into structured episodes, character/scene assets,
 * and shot lists using the user's configured Director LLM (OpenAI / Anthropic / Gemini / Ollama).
 * Falls back cleanly to deterministic structural chapter splitting when no LLM key is configured.
 */

import { streamProviderStep } from './agent/providers.mjs';
import { findStylePreset } from './stylePresets.mjs';

function extractJsonBlock(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : raw;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) return null;
  try {
    return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
  } catch {
    return null;
  }
}

/**
 * Deterministic structural splitter when no LLM API key is configured.
 * Splits user text into clean episodes & shots without fabricating unrelated demo characters.
 */
export function splitNovelDeterministically({
  sourceText = '',
  episodeCount = 3,
  shotsPerEpisode = 5,
  stylePresetId = '',
}) {
  const cleanText = String(sourceText || '').trim();
  const clampedEps = Math.max(1, Math.min(20, Number(episodeCount) || 3));
  const clampedShots = Math.max(2, Math.min(12, Number(shotsPerEpisode) || 5));
  const stylePreset = findStylePreset(stylePresetId);

  const paragraphs = cleanText
    .split(/\n\s*\n+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const chunks =
    paragraphs.length >= clampedEps
      ? paragraphs
      : cleanText
          .split(/[。！？!?]+/)
          .map((s) => s.trim())
          .filter(Boolean);

  const perEp = Math.max(1, Math.ceil(chunks.length / clampedEps));
  const episodes = [];
  const discoveredSpeakers = new Set();

  for (let i = 0; i < clampedEps; i += 1) {
    const slice = chunks.slice(i * perEp, (i + 1) * perEp);
    const epBody = slice.join('\n\n') || cleanText.slice(0, 240);
    const code = `EP${String(i + 1).padStart(2, '0')}`;
    const sentences = epBody
      .split(/(?<=[。！？!?])(?![”"」])|(?<=[。！？!?][”"」])|\n+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 1);

    const shots = [];
    for (let j = 0; j < clampedShots; j += 1) {
      const seg = sentences[j % Math.max(1, sentences.length)] || epBody.slice(0, 60) || `第 ${i + 1} 集镜头 ${j + 1}`;
      const dialogueMatch = seg.match(/[“"「]([^”"」]{2,80})[”"」]/);
      const dialogue = dialogueMatch ? dialogueMatch[1].trim() : '';
      const speakerMatch = seg.match(/^([\u4e00-\u9fa5A-Za-z]{2,6})\s*[:：]/);
      const speaker = dialogue ? (speakerMatch ? speakerMatch[1] : '主角') : '';
      if (speakerMatch) discoveredSpeakers.add(speakerMatch[1]);
      const framing = j === 0 ? '全景' : dialogue ? '特写' : j === clampedShots - 1 ? '近景' : '中景';
      shots.push({
        code: `S${String(i + 1).padStart(2, '0')}·${String(j + 1).padStart(2, '0')}`,
        scene: `${code} 主场景`,
        title: seg.slice(0, 18),
        durationSec: dialogue ? 5 : 4,
        framing,
        cameraMove: j === 0 ? '缓推' : j === clampedShots - 1 ? '特写定格' : '跟拍',
        speaker,
        dialogue,
        visualPrompt: stylePreset ? `${seg}，${stylePreset.name}` : seg,
        videoPrompt: `${framing}，${seg}`,
        lipSync: Boolean(dialogue),
      });
    }

    episodes.push({
      code,
      title: `第 ${i + 1} 集 · ${(sentences[0] || '新分集').slice(0, 14)}`,
      logline: (sentences[0] || epBody).slice(0, 90),
      scriptMd: `# ${code} 第 ${i + 1} 集\n\n${epBody}`,
      shots,
    });
  }

  const assets = [...discoveredSpeakers].slice(0, 8).map((name) => ({
    name,
    kind: 'character',
    role: '自动抽取角色',
    visualAnchor: stylePreset ? `${name}，${stylePreset.name}` : name,
  }));

  return {
    mode: 'deterministic',
    stylePreset: stylePreset || null,
    assets,
    episodes,
  };
}

/**
 * Split raw novel chapters or story outline into multi-episode scripts, assets, and shots.
 * Uses the user's configured Director LLM if available, otherwise falls back cleanly.
 */
export async function splitNovelWithLlm({
  sourceText = '',
  episodeCount = 3,
  shotsPerEpisode = 5,
  stylePresetId = '',
  agentConfig = null,
}) {
  const cleanText = String(sourceText || '').trim();
  if (!cleanText) {
    throw new Error('请输入小说章节或故事大纲');
  }

  const clampedEps = Math.max(1, Math.min(12, Number(episodeCount) || 3));
  const clampedShots = Math.max(3, Math.min(10, Number(shotsPerEpisode) || 5));
  const stylePreset = findStylePreset(stylePresetId);

  const hasLlm =
    agentConfig &&
    agentConfig.provider &&
    agentConfig.provider !== 'local' &&
    (agentConfig.apiKey || agentConfig.provider === 'ollama');

  if (!hasLlm) {
    return splitNovelDeterministically({
      sourceText: cleanText,
      episodeCount: clampedEps,
      shotsPerEpisode: clampedShots,
      stylePresetId,
    });
  }

  const systemPrompt =
    '你是资深短剧/漫剧总编剧与分镜导演。请严格输出一个合法 JSON 对象（不要输出额外解释），格式为：' +
    '{"assets":[{"kind":"character|scene|prop","name":"名称","role":"定位","visualAnchor":"固定外观特征","voiceProfile":"声线特点"}],"episodes":[{"code":"EP01","title":"标题","logline":"一句话梗概","scriptMd":"Markdown剧本","shots":[{"title":"镜头名","scene":"场次","framing":"全景|中景|近景|特写","cameraMove":"缓推|跟拍|环绕|固定","durationSec":4,"speaker":"说话人或空","dialogue":"台词或空","visualPrompt":"含@角色名的画面提示词","videoPrompt":"动态运镜提示词","lipSync":false}]}]}';

  const userPrompt =
    `请把以下文本拆解为 ${clampedEps} 集短剧/漫剧（每集 ${clampedShots} 个强节奏分镜，首镜 3 秒钩子，集尾留悬念）。` +
    (stylePreset ? `\n目标画风：${stylePreset.name}（${stylePreset.stylePrompt}）` : '') +
    `\n\n原文：\n${cleanText.slice(0, 12000)}`;

  try {
    const res = await streamProviderStep({
      cfg: agentConfig,
      staticSystemPrompt: systemPrompt,
      messages: [{ role: 'user', content: userPrompt }],
      tools: [],
    });
    const parsed = extractJsonBlock(res?.text || '');
    if (parsed && Array.isArray(parsed.episodes) && parsed.episodes.length > 0) {
      return {
        mode: 'llm',
        modelUsed: agentConfig.model || agentConfig.provider,
        stylePreset: stylePreset || null,
        assets: Array.isArray(parsed.assets) ? parsed.assets : [],
        episodes: parsed.episodes,
      };
    }
  } catch {
    // Fall back gracefully to deterministic splitter if LLM call fails
  }

  return splitNovelDeterministically({
    sourceText: cleanText,
    episodeCount: clampedEps,
    shotsPerEpisode: clampedShots,
    stylePresetId,
  });
}
