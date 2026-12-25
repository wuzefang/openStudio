---
name: dialect-kling-o1-4
title: 模型方言 · Kling 4.0 / O1（物理动作链 + Edit-First V2V）
title_en: Dialect · Kling 4.0 / O1 (Physics & Edit-First V2V)
kind: dialect
roles:
  - storyboard_dp
  - hybrid_vfx
models:
  - kling
  - kling-v4
  - kling-video-o1
mode: append
description: 面向可灵 Kling 4.0 与 O1 V2V 的提示词方言：连续物理动作链、肢体惯性与实拍底片精准局部编辑。
---

# 模型方言：Kling 4.0 / O1

- **物理动作三段链**：将 5–10 秒镜头写成一个连续物理动作弧（起势 → 过程惯性/衣物重力反应 → 落点定格），避免瞬间跳变。
- **Kling O1 Edit-First V2V**：输入实拍底片 `video_list` 时，以明确编辑动词开头（换景/扩景/添群演/去穿帮），显式声明保留原始人物表演、口型与原始同期声。
- **参考图锚定**：多参考模式下清晰指明前景人物参考与背景环境参考的对应关系。
