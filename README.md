# OpenStudio

> 支持无限画布的短剧 · 影视剧 · 影片级本地创作工作室  
> *Local-first AI-Native Desktop Creative Workstation for Short Dramas, Film/TV Production & Infinite Canvas Workflows.*

[![Download Desktop](https://img.shields.io/badge/Download-macOS%20%2F%20Windows-0a84ff?style=for-the-badge)](https://wuzefang.github.io/openStudio/)
[![GitHub Releases](https://img.shields.io/github/v/release/wuzefang/openStudio?style=for-the-badge&color=34d399)](https://github.com/wuzefang/openStudio/releases/latest)

OpenStudio 是一个 **本地优先、Human + Agent 同权** 的开源桌面级 AI 视听创作工作台——既支持普通创作者**直接下载桌面安装包开箱即用**，也支持开发者拉取源码二次开发。

## 一键下载桌面版（推荐创作者）

👉 **下载官网页**：[https://wuzefang.github.io/openStudio/](https://wuzefang.github.io/openStudio/)  
👉 **GitHub Releases 全部安装包**：[https://github.com/wuzefang/openStudio/releases/latest](https://github.com/wuzefang/openStudio/releases/latest)

| 平台 | 安装包 | 说明 |
| :--- | :--- | :--- |
| **macOS (Apple Silicon 全系)** | `OpenStudio-*-macos-arm64.dmg` | 原生 `arm64` 支持 M1–M6 及后续全系 M 芯片（含 macOS 27），内置 Node 24 LTS 运行时，拖入「应用程序」双击即用 |
| **macOS (Intel)** | `OpenStudio-*-macos-x64.dmg` | 适配 Intel 芯片 Mac，内置 Node 24 LTS 运行时 |
| **Windows (64-bit)** | `OpenStudio_*_x64-setup.exe` / `.msi` | Tauri v2 桌面安装包，内置 Node 24 LTS 与 DPAPI 密钥保险箱 |

> **macOS 首次启动提示**：开源社区版未附带付费 Apple 公证签名。若系统拦截，右键 `OpenStudio.app` 选择「打开」，或在终端运行一次 `xattr -cr /Applications/OpenStudio.app`。

---

## 核心架构与特性

### 1. 剧集工作台 vs 自由画布清晰分流
- **剧集 / 影片工作台**：左侧可折叠经典桌面工作台导航栏，打通 **剧本与分集（剧本正文 / 分集与顺场表 / 扒片参考）**、**资产库**、**分镜台**、**无限画布**、**审片与剪辑**、**本地素材**、**导出管理**，并自带多集目录与快速新建分集。
- **自由画布工作台**：零剧集干扰的纯净沉浸工作台，支持多模态节点自由连线与实验。

### 2. Cinema Studio 光学栈 + 12 张 DoP 视觉运镜卡 + Popcorn 两阶段并发出片
- **Cinema Studio 导演光学台**：6 款电影机身/胶片（ARRI Alexa 35、35mm Kodak 500T、RED V-Raptor 等）、6 档定焦镜段、5 档光圈、6 套片场布光，搭配 **12 张带矢量轨迹图的 DoP 视觉运镜卡**（缓推、希区柯克变焦、360° 环绕、FPV 穿越、子弹时间等），按目标视频模型方言自动编译提示词。
- **Popcorn 两阶段并发出片 + `@资产` 多图锁脸**：第 1 阶段批量并发出关键静帧（自动注入上游图 + `@角色/@场景` 多图参考，最多 4 张）→ 人类审图锁定定稿 → 第 2 阶段自动带入关键帧作为首帧批量转视频。

### 3. 1 分钟快速接入 6 大主流模型 + 通用 Agent 控制面（51 个 MCP 工具）
- **1 分钟快速接入**：内置火山方舟（Seedream / Seedance）、Google Gemini（Nano Banana 原生多图参考）、可灵 Kling、OpenAI / OneAPI 中转、Fal.ai 与本机 `$0` ComfyUI 预设，选厂商填 1 个 Key 即可出片；同时保留折叠式开发者高级自定义 REST / JSON 模板中心。
- **外部 Agent 通用协同**：每次工程保存自动同步 `STUDIO_CONTEXT.md` 与 `AGENTS.md`，完整暴露 **51 个统一 MCP JSON-RPC 工具**（含 `director_production_brief`、`episode_bootstrap_pipeline` 高层垂直导演入口），支持 **Claude Code、Codex CLI、Antigravity (AGY)、Cursor** 一键接入，并严格守护 `locked` 定稿红线与 Co-pilot 审批队列。

### 4. 本地优先存储与自包含专业交付
- **本地存储 + 会话鉴权**：所有工程文件（`workspace.json`、`script.md`、`STUDIO_CONTEXT.md`、`AGENTS.md`）与 SQLite 索引 100% 落在本地，API Key 经本机保险箱加密落盘；本地 HTTP/MCP 控制面默认开启会话令牌与严格 Origin/Host 护栏。
- **自包含专业交付**：一键导出 **剪映专业版草稿**（含 `draft_content.json`、`draft_meta_info.json`、`draft_settings` 及 `Resources/` 素材包，未出图镜头自动生成标准 PNG 占位卡）、**FCPXML 1.11**、成片 MP4、2 秒动态预演、分镜图包与混音 MP3。

---

## 开发者从源码运行（Node 22+）

```bash
git clone https://github.com/wuzefang/openStudio.git
cd openStudio
pnpm install

# 开发模式（UI: http://localhost:1420 · API: http://127.0.0.1:4789）
pnpm dev
```

生产单进程启动（前后端合一，访问 `http://127.0.0.1:4789`）：

```bash
pnpm build
pnpm start
```

## 验证与桌面端本地打包

```bash
# 生产构建（TypeScript 类型检查 + Vite 打包）
pnpm build

# 运行原生 Creative Agent 评测套件（8 项核心能力）
node scripts/eval-agent.mjs

# macOS 本地一键打包独立 OpenStudio.app 与可拖拽安装的 .dmg（无需 Rust）
pnpm build:mac

# Tauri v2 跨平台打包（需安装 Rust 工具链）
pnpm tauri:build
```
