<div align="center">

# OpenStudio

### The Open-Source, Local-First **Cursor for Filmmaking & AI Video**

*Edit video projects like codebases — local Git-friendly workspace, infinite node canvas + storyboard, **51 MCP tools** for Claude Code / Cursor / Codex, hard `locked` shot protection, and **BYOK + Local ComfyUI `$0`** hybrid routing.*

[![Download Desktop](https://img.shields.io/badge/Download-macOS%20%2F%20Windows-0a84ff?style=for-the-badge)](https://wuzefang.github.io/openStudio/)
[![GitHub Release](https://img.shields.io/github/v/release/wuzefang/openStudio?style=for-the-badge&color=34d399)](https://github.com/wuzefang/openStudio/releases/latest)
[![CI](https://img.shields.io/github/actions/workflow/status/wuzefang/openStudio/ci.yml?style=for-the-badge&label=CI)](https://github.com/wuzefang/openStudio/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/License-Apache%202.0-f59e0b?style=for-the-badge)](./LICENSE)

**English** · [简体中文](./README.zh-CN.md) · [Download Page](https://wuzefang.github.io/openStudio/) · [Releases](https://github.com/wuzefang/openStudio/releases/latest)

</div>

---

## Why OpenStudio?

Closed web AI video platforms lock your media behind proprietary credits and single-vendor models. Raw ComfyUI gives you power, but no project structure for scripts, character consistency, cost tracking, or NLE delivery.

**OpenStudio bridges the gap — treat a film or series like a local software repository:**

| Capability | Closed Web SaaS (Runway / Kling / Dreamina) | Raw ComfyUI | **OpenStudio** |
| :--- | :---: | :---: | :---: |
| **100% Local Files & Git-Friendly Project** | ❌ | Partial | ✅ `workspace.json` + `script.md` + `AGENTS.md` |
| **Mix Multiple Video Models in One Project** | ❌ Locked to 1 vendor | Local only | ✅ Seedance 2.6 + Kling 4.0 + Veo 3.1 + ComfyUI `$0` |
| **Coding Agent Co-Editing (MCP)** | ❌ | ❌ | ✅ **51 MCP Tools** (Claude Code / Cursor / Codex / AGY) |
| **Hard `locked` Shot Redline & Approval Queue** | ❌ | ❌ | ✅ Agents can never overwrite human-locked finals |
| **Per-Shot Cost Ledger & Dirty Propagation** | ❌ | ❌ | ✅ Track spend/rerolls; asset edits flag downstream shots |
| **Zero-Setup Pro NLE Export** | MP4 only | Manual | ✅ **Bundled FFmpeg** + **FCPXML 1.11** (DaVinci/FCP) + **CapCut/Jianying** |

---

## Connect Claude Code / Cursor / Codex in 30 Seconds

Every OpenStudio workspace automatically maintains `STUDIO_CONTEXT.md` and `AGENTS.md`, and exposes **51 unified MCP (Model Context Protocol 2025-03-26)** tools over stdio or HTTP.

### Claude Code / Cursor / Antigravity (`mcpServers`)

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

Once connected, tell your coding agent:
> *"Read `STUDIO_CONTEXT.md`, split my outline into 3 episodes, lock a Neo-Noir style, route dialogue close-ups to Veo 3.1 and chase shots to Kling 4.0, then queue keyframe generation without touching any `locked` shots."*

---

## Architecture

```mermaid
flowchart LR
  H["Human Director\n(Desktop UI / Canvas / Deck)"] <--> Core["OpenStudio Local Core\n(Node 24 · SQLite · Batch Queue · Cost Ledger)"]
  A["External Agents\n(Claude Code · Cursor · Codex · AGY)"] <-->|"51 MCP Tools (stdio/HTTP)"| Core
  Core -->|"Smart Model Router"| Cloud["Cloud BYOK\n(Ark Seedance 2.6 · Veo 3.1 GA · Kling 4.0 · Fal · OpenAI)"]
  Core -->|"$0 Local Route"| Local["Local Runtime\n(ComfyUI Flux/Wan/LTX · Ollama · CosyVoice)"]
  Core -->|"Bundled Static FFmpeg"| Export["Pro Delivery\n(MP4 Master · FCPXML 1.11 · CapCut/Jianying)"]
```

---

## Desktop Installers (Zero CLI Required)

Every desktop installer bundles **Node 24 LTS** + **static FFmpeg & FFprobe** — double-click to launch, zero terminal setup required.

👉 **Landing Page:** [https://wuzefang.github.io/openStudio/](https://wuzefang.github.io/openStudio/)  
👉 **All Releases:** [https://github.com/wuzefang/openStudio/releases/latest](https://github.com/wuzefang/openStudio/releases/latest)

| Platform | Installer | Notes |
| :--- | :--- | :--- |
| **macOS (Apple Silicon M1–M6+)** | `OpenStudio-*-macos-arm64.dmg` | Native `arm64`, bundled Node 24 LTS + static FFmpeg/FFprobe |
| **macOS (Intel)** | `OpenStudio-*-macos-x64.dmg` | `x86_64`, bundled Node 24 LTS + static FFmpeg/FFprobe |
| **Windows (64-bit)** | `OpenStudio_*_x64-setup.exe` / `.msi` | Tauri v2 installer, bundled Node 24 LTS + static FFmpeg/FFprobe + DPAPI vault |

> **macOS first-launch note:** Community builds are unsigned. If macOS Gatekeeper warns on first open, right-click `OpenStudio.app` → **Open**, or run `xattr -cr /Applications/OpenStudio.app`.

---

## Core Capabilities

- **Dual Workspace Modes:** Switch seamlessly between **Series / Film Studio** (Script → Assets → Storyboard → Review → Timeline) and a distraction-free **Infinite Node Canvas** without losing project data.
- **Native 2026 Video Protocols:** First-class protocol adapters for **Volcengine Ark Seedance 2.6** (native `content[]` first/last frame vs multi-ref), **Google Veo 3.1 GA** (`veo-3.1-generate-001` LRO polling), **Kling 4.0** (auto HS256 JWT signing for `AccessKey:SecretKey` + native sound), **Fal.ai**, **OpenAI**, and **Local ComfyUI (`$0`)**.
- **Smart Shot Router & Cost Ledger:** Auto-assigns models per shot type (dialogue close-ups, action, establishing, `$0` local draft), tracks actual + reroll costs, and flags downstream shots dirty whenever a character or scene asset changes.
- **Cinema Studio Optical Stack & Multi-Take Compare:** 6 camera/film stocks, focal lengths, apertures, lighting presets, 12 DoP motion cards, side-by-side multi-take A/B compare, inpaint/reroll, and extend.
- **Novel-to-Episodes Splitter & 10 Visual Style Locks:** Paste chapters or outlines to generate multi-episode scripts, extracted characters, and shots with 1-click visual style locking.
- **Concurrent Batch Queue & Episode Dubbing:** Background worker queue for batch keyframes, batch video, and character-bound TTS dubbing with per-shot retry and cancel.
- **Pro NLE & Master Export:** Export **FCPXML 1.11** (DaVinci Resolve / Final Cut Pro / Premiere Pro), **CapCut / Jianying** self-contained drafts, 2-second draft animatics, or full **MP4 masters** via bundled FFmpeg.
- **Bilingual UI (`EN / 中文`):** Auto-detects system language with 1-click toggle in the top bar.

---

## Run from Source (Node 22+)

```bash
git clone https://github.com/wuzefang/openStudio.git
cd openStudio
pnpm install

# Development mode (UI: http://localhost:1420 · API: http://127.0.0.1:4789)
pnpm dev

# Production single-process mode (http://127.0.0.1:4789)
pnpm build && pnpm start
```

### Tests, Evals & Packaging

```bash
# Run unit test suite
pnpm test

# Type-check & production Vite build
pnpm build

# Run Native Creative Agent evaluation suite (8/8 checks)
node scripts/eval-agent.mjs

# Build standalone macOS .app & .dmg locally
pnpm build:mac

# Build cross-platform desktop installers via Tauri v2
pnpm tauri:build
```

---

## Contributing & License

Contributions, custom provider adapters, Skill packs, and MCP workflow integrations are welcome! See [CONTRIBUTING.md](./CONTRIBUTING.md) to get started.

Licensed under the [Apache-2.0 License](./LICENSE).
