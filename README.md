# OpenStudio

> 支持无限画布的短剧 · 影视剧 · 影片级本地创作工作室  
> *Local-first AI-Native Desktop Creative Workstation for Short Dramas, Film/TV Production & Infinite Canvas Workflows.*

OpenStudio 是一个本地优先、Human + Agent 同权的桌面级 AIGC 视听创作工作台，基于 **React + TypeScript + Vite + React Flow** 前端与 **Node / Tauri v2 (Rust)** 本地双引擎构建。

## 核心架构与特性

### 1. 经典桌面工作台（剧集流 vs 自由画布清晰分流）
- **剧集 / 影视项目**：左侧可折叠经典专业工作台导航栏，包含 **剧本与分集（剧本正文 / 分集与顺场表 / 扒片参考）**、**资产库**、**分镜台**、**无限画布**、**审片与剪辑**、**本地素材**、**导出管理**，并自带多集树与快速新建分集。
- **自由画布项目**：零剧集干扰的纯净沉浸工作台，仅保留顶栏 `画布 | 本地素材 | 导出管理` 与极简 3 图标画布栏（`+ 添加 / 素材 / 图层`），支持自由节点编排与多模态实验。

### 2. 全链路 AI 上下文注入 + 外部 Agent 协议（BYOK & BYOA）
- 剧本策划大纲（`Logline`、`世界观`、`视觉圣经`）实时注入内置 AI 助手、角色/场景资产抽取与分镜生成全链路。
- 每次工程保存自动在工作区根目录同步生成 `STUDIO_CONTEXT.md` 与 `AGENTS.md`，使 **Claude Code、Codex CLI、Grok、Antigravity (AGY)、Cursor** 等外部 Agent 打开项目即可掌握设定、规则与锁保护红线。
- 完整暴露 **49 个 Headless MCP JSON-RPC 工具**（`http://127.0.0.1:4789/api/mcp/rpc`），支持 OpenAI / Anthropic / Gemini / DeepSeek / Grok (xAI) / OpenRouter / Ollama 及任意自定义模型接入。
- 内置原生 Creative Agent Harness：真实 Token/Thinking SSE 流式输出、随时中断、工具上下文预算落盘、Co-pilot 暂停审批与原地恢复、10 项确定性导演审计与自动修复闭环。

### 3. 资产作用域隔离与共享（项目独享 vs 系统共享）
- 每个角色、场景、道具、视觉参考与音频资产均支持明确的 `🔒 项目独享` 与 `🌐 系统共享` 作用域。
- 支持一键提升资产到全局共享库（`workspaces/_shared_assets/`），或在任意新项目中**引用共享资产** / **复制为本项目独享**。

### 4. 本地优先存储与所有权保护
- **混合本地存储**：项目状态以纯文本 JSON/Markdown（`workspace.json`、`script.md`、`STUDIO_CONTEXT.md`、`AGENTS.md`）落盘，同时通过 SQLite 索引支撑百集大工程与任务/用量检索。
- **锁定护栏**：锁定（`locked`）的镜头与资产严格受服务端与 MCP 护栏保护，任何内置或外部 Agent 均不可覆盖人工定稿内容。

### 5. 本地素材管理与统一导出交付中心
- **本地素材**：支持挂载本机目录、大文件导入、按本项目/系统共享筛选及断链重连。
- **导出管理**：一键导出成片 MP4、2 秒动态分镜预演、分镜图包、混音 MP3、剪映草稿（`draft_content.json`）及 Final Cut Pro（`FCPXML 1.11`），自动记录历史交付清单并支持在线预览、下载与一键定位系统文件夹。

## 快速启动（Node 22+）

```bash
pnpm install
pnpm dev
```

启动后访问 `http://localhost:1420`（本地服务默认监听 `http://127.0.0.1:4789`）。

## 验证与构建

```bash
# 生产构建（TypeScript 类型检查 + Vite 打包）
pnpm build

# 运行原生 Creative Agent 评测套件（8 项核心能力）
node scripts/eval-agent.mjs
```

## 桌面端打包（Tauri v2 + Rust）

安装 Rust (`rustup`) 与对应平台构建工具链后：

```bash
pnpm tauri:dev
pnpm tauri:build
```

Rust 原生桌面核心模块位于 `src-tauri/src/`。
