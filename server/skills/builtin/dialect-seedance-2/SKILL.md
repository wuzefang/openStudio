---
name: dialect-seedance-2
title: 模型方言 · Seedance 2.5 / 2.6（中文 8 维 + Constraints）
title_en: Dialect · Seedance 2.5 / 2.6 (8-Dim + Constraints)
kind: dialect
roles:
  - storyboard_dp
  - hybrid_vfx
models:
  - seedance
  - doubao-seedance
mode: append
description: 面向即梦/火山 Seedance 2.x 的高命中提示词方言：中文具象名词、@主体绑定、单一运镜动词与稳定约束尾缀。
---

# 模型方言：Seedance 2.5 / 2.6

- **8 维高信号结构**：`主体（@资产名） + 单一动作动词 + 具象场景 + 主辅光影 + 具体焦段与运镜轨迹 + 时代/胶片风格 + 物理连贯性 + Constraints 尾缀`。
- **中文具象优先**：Seedance 对中文具体视觉名词与动作力度描述响应极佳；**不要**堆砌欧美导演人名或 `cinematic, 8k, masterpiece` 等空泛英文废词。
- **Constraints 稳定尾缀**：动态复杂镜头末尾附加稳定约束（如：`稳定地平线、不抖动、人物五官不变形、不多余肢体、时间连贯流畅`）。
- **原生音画**：开启 `generateAudio` 时，在 `videoPrompt` 内直接写清引号台词与对应环境音效。
