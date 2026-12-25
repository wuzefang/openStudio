<div align="center">

# OpenStudio

### 开源、本地优先的 **「视频界 Cursor」—— AI 影视 / 漫剧 / 无限画布制片工作台**

*像管理代码仓库一样管理影视工程：本地 Git 友好工程目录、无限节点画布 + 分镜台、**51 个 MCP 工具**（原生接入 Claude Code / Cursor / Codex / Antigravity）、硬性 `locked` 定稿保护、**BYOK 云端多模型 + 本机 ComfyUI `$0`** 混编路由。*

[![下载桌面版](https://img.shields.io/badge/Download-macOS%20%2F%20Windows-0a84ff?style=for-the-badge)](https://wuzefang.github.io/openStudio/)
[![GitHub Release](https://img.shields.io/github/v/release/wuzefang/openStudio?style=for-the-badge&color=34d399)](https://github.com/wuzefang/openStudio/releases/latest)
[![CI](https://img.shields.io/github/actions/workflow/status/wuzefang/openStudio/ci.yml?style=for-the-badge&label=CI)](https://github.com/wuzefang/openStudio/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/License-Apache%202.0-f59e0b?style=for-the-badge)](./LICENSE)

[English](./README.md) · **简体中文** · [下载官网](https://wuzefang.github.io/openStudio/) · [全部安装包](https://github.com/wuzefang/openStudio/releases/latest)

</div>

---

## 为什么做 OpenStudio？

闭源网页生视频平台（Runway / 可灵 / 即梦）把你的素材锁死在单一模型和积分体系里；裸跑 ComfyUI 虽然自由，却缺少剧本、分集、角色一致性、成本账本和 NLE 交付结构。

**OpenStudio 把整部片子变成一个本地工程仓库，让人与 AI Agent 同权协作：**

- **100% 本地优先 & Git 友好**：工程数据（`workspace.json`、`script.md`、`STUDIO_CONTEXT.md`、`AGENTS.md`）与 SQLite 索引全部留在本地，API Key 经系统保险箱加密。
- **51 个统一 MCP 工具（Coding Agent 通用协同）**：一键把 **Claude Code、Cursor、Codex CLI、Antigravity (AGY)** 接入你的影视工程协同改剧本、拆镜、连节点；严格执行 `locked` 定稿红线与 Co-pilot 审批队列。
- **BYOK 多模型混编 + 本机 ComfyUI `$0` 智能路由**：同一部剧按镜头类型自动选模（打戏用可灵 Kling 4.0、对白用 Google Veo 3.1 GA、主镜用火山方舟 Seedance 2.6、草稿用本机 ComfyUI `$0`），实时追踪每镜开销与返工成本。
- **内置静态 FFmpeg + 专业剪辑交付**：桌面版开箱内置 Node 24 LTS 与静态 FFmpeg/FFprobe，一键输出 **MP4 成片**、**FCPXML 1.11（DaVinci Resolve / Final Cut Pro / Premiere）** 与 **剪映 / CapCut 自包含草稿**。

---

## 30 秒接入 Claude Code / Cursor / Codex

```json
{
  "mcpServers": {
    "openstudio": {
      "command": "node",
      "args": ["/path/to/openStudio/server/mcp-stdio.mjs"],
      "env": {
        "AUTEUR_URL": "http://127.0.0.1:4789"
      }
    }
  }
}
```

接入后可直接向你的 Coding Agent 下令：
> *「读取 `STUDIO_CONTEXT.md`，把当前大纲拆成 3 集并锁定新黑色悬疑画风，对白特写路由给 Veo 3.1，动作戏路由给 Kling 4.0，跳过所有 `locked` 定稿镜头后将未锁定镜头入队生成关键帧。」*

---

## 一键下载桌面安装包（零命令行门槛）

👉 **双语官网**：[https://wuzefang.github.io/openStudio/](https://wuzefang.github.io/openStudio/)  
👉 **GitHub Releases**：[https://github.com/wuzefang/openStudio/releases/latest](https://github.com/wuzefang/openStudio/releases/latest)

| 平台 | 安装包 | 说明 |
| :--- | :--- | :--- |
| **macOS (Apple Silicon M1–M6+)** | `OpenStudio-*-macos-arm64.dmg` | 原生 `arm64`，内置 Node 24 LTS + 静态 FFmpeg/FFprobe |
| **macOS (Intel)** | `OpenStudio-*-macos-x64.dmg` | 适配 Intel Mac，内置 Node 24 LTS + 静态 FFmpeg/FFprobe |
| **Windows (64-bit)** | `OpenStudio_*_x64-setup.exe` / `.msi` | Tauri v2 安装包，内置 Node 24 LTS + 静态 FFmpeg/FFprobe + DPAPI 密钥保险箱 |

> **macOS 首次启动提示**：开源社区版暂未附带付费 Apple 公证签名。若系统拦截，右键 `OpenStudio.app` 选择「打开」，或在终端运行 `xattr -cr /Applications/OpenStudio.app`。

---

## 核心特性一览

- **原生 2026 官方视频协议**：火山方舟 `volc_ark` 原生 `content[]`（首尾帧/多图参考互斥）、Google Veo 3.1 GA（`veo-3.1-generate-001` LRO 轮询）、可灵 Kling 4.0（`AccessKey:SecretKey` 自动签发 HS256 JWT + 原生音画）、Fal.ai、OpenAI 与本机 ComfyUI。
- **剧集工作台 & 自由无限画布双形态**：支持小说一键拆剧、10 套漫剧/短剧/电影画风锁、Cinema Studio 光学与 12 套 DoP 视觉运镜卡、多版本抽卡 A/B 对比与重绘延展。
- **并发渲染队列 & 全集角色配音**：后台并发队列执行批量出图、批量转视频与角色绑定 TTS 配音，支持单镜重试与取消。
- **应用内 `EN / 中文` 实时双语切换**：自动识别系统语言，顶栏一键切换。

---

## 开发者从源码运行（Node 22+）

```bash
git clone https://github.com/wuzefang/openStudio.git
cd openStudio
pnpm install

# 开发模式（UI: http://localhost:1420 · API: http://127.0.0.1:4789）
pnpm dev

# 生产单进程启动（http://127.0.0.1:4789）
pnpm build && pnpm start

# 测试与评测
pnpm test && node scripts/eval-agent.mjs
```

欢迎提交 PR、模型适配器和 Skill 包！详见 [CONTRIBUTING.md](./CONTRIBUTING.md)，基于 [Apache-2.0 协议](./LICENSE) 开源。
