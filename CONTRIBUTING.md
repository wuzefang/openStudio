# Contributing to OpenStudio

Thank you for your interest in contributing to **OpenStudio** — the open-source, local-first Cursor for Filmmaking & AI Video!

## Development Setup

Requirements: **Node.js 22+** and **pnpm 10+**.

```bash
git clone https://github.com/wuzefang/openStudio.git
cd openStudio
pnpm install
pnpm dev
```

- Frontend (Vite): `http://localhost:1420`
- Local Core & MCP API: `http://127.0.0.1:4789`

## Before Submitting a Pull Request

Run the full verification suite locally (the same checks enforced by GitHub Actions CI):

```bash
pnpm test
pnpm build
node scripts/eval-agent.mjs
```

## Core Architecture Redlines

1. **Respect `locked` Shot & Asset Ownership**: Automated agents, batch pipelines, and MCP tools must never overwrite any shot or asset with `ownership === 'locked'`.
2. **No Fake Media / Mock Claims**: Media adapters in `server/mediaProvider.mjs` and `server/lipsyncProvider.mjs` must return clear, honest provider configuration guidance when credentials are missing.
3. **Zero-Clutter, Behavior-First UI**: Keep components crisp, scannable, and action-first; avoid verbose small-text commentary paragraphs under headings or buttons.
4. **Bilingual Parity (`EN / 中文`)**: Use `useI18n()` (`src/i18n.tsx`) for new top-level navigation, modal titles, and primary actions.

## High-Impact Areas Welcome for PRs

- New native video/image/audio model protocol adapters (`server/mediaProvider.mjs`)
- Curated Director Skill packs (`server/skillPackService.mjs`) & visual style presets (`server/stylePresets.mjs`)
- ComfyUI workflow templates & NLE exporter improvements (FCPXML / Resolve / Premiere / CapCut)
- Additional MCP workflows and integrations for coding agents
