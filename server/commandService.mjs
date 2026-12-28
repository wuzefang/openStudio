/**
 * Auteur 3.0 — Unified Control Plane (`commandService.mjs`)
 *
 * Single source of truth for ALL actions across:
 *   - Human UI (REST / Direct)
 *   - Built-in Director Agent (`agentRuntime.mjs`)
 *   - External MCP Clients (`mcpProtocol.mjs` -> Claude Code / Codex / AGY / Cursor)
 *   - Local CLI (`cli.mjs`)
 *
 * Enforces backend Agent + Human Parity Governance:
 *   1. Optimistic locking via `expectedRevision` vs `state.revision`
 *   2. Hard 3-tier mode enforcement (`auto` | `copilot` | `manual`)
 *      - `manual`: hard-blocks all non-human mutations (`MODE_MANUAL_BLOCKED`)
 *      - `copilot`: queues paid / destructive / human-edited-overwrite ops into `state.pendingApprovals[]`
 *      - `auto`: executes unlocked mutations directly
 *   3. Full-chain `locked` ownership guard (blocks modify/delete/run on locked entities in ALL modes;
 *      only `human` can unlock via `canvas_set_lock`)
 *   4. Structured receipts, monotonic `state.revision`, `lastActor` / `touchedNodeIds` presence,
 *      undo snapshot, workspace disk flush, and SSE broadcast.
 *
 * Zero third-party npm dependencies. Pure Node 22 ESM.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  compileBlockingProseFromMarkers,
  normalizeShotDirectorDeck,
  autoBindIngredientsFromText,
  compileShotMultimodalPayload,
  syncShotGroupToCanvas,
} from './storyboardProtocol.mjs';
import { parseLocalDocumentFile } from './docParser.mjs';
import {
  probeLocalMediaFile,
  deconstructLocalVideo,
  compileFastDraftAnimatic,
  renderCodeMotionGraphic,
} from './localOsTools.mjs';
import { runCreativeAudit } from './agent/creativeVerifier.mjs';
import { notifyApprovalResolved } from './agent/toolExecutor.mjs';
import {
  analyzeReviewAnnotationWithVision,
  enrichVideoSkeletonWithVision,
} from './agent/visionReview.mjs';
import {
  extractIndustrialBreakdown,
  ingestAndSplitScript,
  extractAssetsFromScripts,
  generateStoryboardFromScript,
} from './scriptPipeline.mjs';
import {
  compileAssetsPreview,
  applyAssetCompilePreview,
  mergeAssetEntities,
} from './assetCompiler.mjs';
import {
  compileEpisodeStoryboard,
  compileSceneStoryboard,
} from './storyboardCompiler.mjs';
import { auditEpisodeStoryboard } from './storyboardChecker.mjs';
import { ensureEpisodeScenes } from './sceneModel.mjs';

const ASSET_PREVIEW_CACHE = new Map();
const MAX_ASSET_PREVIEW_CACHE = 20;

function cacheAssetPreview(preview) {
  if (!preview?.compileId) return;
  ASSET_PREVIEW_CACHE.set(preview.compileId, preview);
  while (ASSET_PREVIEW_CACHE.size > MAX_ASSET_PREVIEW_CACHE) {
    const oldest = ASSET_PREVIEW_CACHE.keys().next().value;
    if (oldest) ASSET_PREVIEW_CACHE.delete(oldest);
    else break;
  }
}

export const WORKSPACE_LENSES = Object.freeze([
  'free_canvas',
  'image_design',
  'audio_mv',
  'short_film',
  'short_drama',
  'cinema_series',
]);

export const LENS_DEFAULTS = Object.freeze({
  free_canvas: { aspectRatio: '16:9', targetEpisodes: 1, tier: '自由创作档', formatType: 'free_canvas' },
  image_design: { aspectRatio: '1:1', targetEpisodes: 1, tier: '视觉设计档', formatType: 'image_design' },
  audio_mv: { aspectRatio: '16:9', targetEpisodes: 1, tier: '音频MV档', formatType: 'audio_mv' },
  short_film: { aspectRatio: '16:9', targetEpisodes: 1, tier: '短片宣传档', formatType: 'short_film' },
  short_drama: { aspectRatio: '9:16', targetEpisodes: 60, tier: '量产精品档', formatType: 'short_drama' },
  cinema_series: { aspectRatio: '16:9', targetEpisodes: 12, tier: '精品电影档', formatType: 'cinema_series' },
});

export const COMMAND_CATALOG = [
  // =========================================================================
  // 1. 项目与工作台 (Project & Workspace)
  // =========================================================================
  {
    name: 'project_list',
    category: 'project',
    stage: '项目总控',
    mutates: false,
    incursCost: false,
    description: '列出所有本地 Auteur 创作项目及其当前活跃项目 ID（支持自由画布、生图设计、音频/MV、短片、短剧与长剧）。',
    inputSchema: {
      type: 'object',
      properties: {},
      required: [],
    },
  },
  {
    name: 'project_create',
    category: 'project',
    stage: '项目总控',
    mutates: true,
    incursCost: false,
    description: '创建并切换到一个新的本地创作项目，默认创建零污染空白工程，支持 6 种创作形态（workspaceLens）。',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: '项目名称' },
        workspaceLens: {
          type: 'string',
          enum: ['free_canvas', 'image_design', 'audio_mv', 'short_film', 'short_drama', 'cinema_series'],
          description: '创作形态：free_canvas(自由画布) / image_design(生图海报) / audio_mv(音频MV) / short_film(短片宣传片) / short_drama(短剧漫剧) / cinema_series(精品长剧影视)',
        },
        aspectRatio: {
          type: 'string',
          enum: ['16:9', '9:16', '1:1', '3:4', '4:5', '2.39:1'],
          description: '画幅比例（可选，默认随 workspaceLens 自动匹配）',
        },
        blank: { type: 'boolean', description: '是否创建纯净空白工程（默认 true）' },
        templateId: { type: 'string', description: '可选：显式指定演示模板 ID（仅当 blank 为 false 时生效）' },
        targetEpisodes: { type: 'number', description: '规划集数（仅短剧/长剧形态适用）' },
        genre: { type: 'string', description: '题材或风格标签（可选）' },
        logline: { type: 'string', description: '一句话创意描述 / 需求简报（可选）' },
        importedText: { type: 'string', description: '可选：导入的脚本文本或创意大纲' },
      },
      required: ['title'],
    },
  },
  {
    name: 'project_switch',
    category: 'project',
    stage: '项目总控',
    mutates: true,
    incursCost: false,
    description: '切换当前活跃的本地创作项目工作区。',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: '目标项目 ID（可从 project_list 获取）' },
      },
      required: ['projectId'],
    },
  },
  {
    name: 'workspace_overview',
    category: 'project',
    stage: '项目总控',
    mutates: false,
    incursCost: false,
    description: '读取当前工作区完整实时状态，包括 revision 乐观锁版本号、自治模式 mode、形态 lens、画布节点（含 previewUrl/takeHistory/activeTakeIndex）、连线、资产库、音频轨、任务队列与待审批列表。',
    inputSchema: {
      type: 'object',
      properties: {
        includeScript: { type: 'boolean', description: '是否返回完整剧本正文（默认返回前 2000 字）' },
      },
      required: [],
    },
  },

  // =========================================================================
  // 2. 无限画布 (Infinite Canvas — 100% Agent + Human Parity)
  // =========================================================================
  {
    name: 'canvas_get',
    category: 'canvas',
    stage: '无限画布',
    mutates: false,
    incursCost: false,
    description: '读取当前画布完整 DAG（所有节点含 previewUrl/takeHistory/activeTakeIndex/ownership、连线、一致性锁与 revision）。',
    inputSchema: {
      type: 'object',
      properties: {},
      required: [],
    },
  },
  {
    name: 'canvas_add_node',
    category: 'canvas',
    stage: '无限画布',
    mutates: true,
    incursCost: false,
    description: '在无限画布上新增节点（text/script/director/stage3d/asset/shot/image/video/audio/editor/custom_task/output），支持自动与上游 connectFrom 或下游 connectTo 连线。',
    inputSchema: {
      type: 'object',
      properties: {
        type: {
          type: 'string',
          enum: ['text', 'script', 'director', 'stage3d', 'asset', 'shot', 'image', 'video', 'audio', 'editor', 'custom_task', 'output'],
          description: '节点类型',
        },
        title: { type: 'string', description: '节点标题' },
        subtitle: { type: 'string', description: '节点副标题或参数摘要（可选）' },
        prompt: { type: 'string', description: '生成提示词或文本内容（可选）' },
        model: { type: 'string', description: '指定模型名称（可选）' },
        mode: { type: 'string', description: '生成模式，如 text-to-image / multi_ref_i2i / image-to-video / first-last-frame / lipsync / voiceover / bgm / sfx' },
        aspectRatio: { type: 'string', description: '画幅比例，如 16:9 / 9:16 / 1:1 / 3:4 / 4:5 / 2.39:1' },
        durationSec: { type: 'number', description: '时长（秒，视频/音频适用）' },
        voiceId: { type: 'string', description: '音频节点音色 ID（可选）' },
        audioTrackKind: { type: 'string', enum: ['voiceover', 'bgm', 'sfx'], description: '音频节点轨道类型（可选）' },
        x: { type: 'number', description: '可选画布 X 坐标（未传则按列自动排布）' },
        y: { type: 'number', description: '可选画布 Y 坐标' },
        connectFrom: { type: 'string', description: '可选上游源节点 ID，创建后自动连线 connectFrom -> 新节点' },
        connectTo: { type: 'string', description: '可选下游目标节点 ID，创建后自动连线 新节点 -> connectTo' },
        sourceHandle: { type: 'string', description: '可选源端口句柄（默认 out）' },
        targetHandle: { type: 'string', description: '可选目标端口句柄（如 first_frame / end_frame / ref_image / audio_in / in）' },
        edgeLabel: { type: 'string', description: '自动连线的标签文本（可选）' },
        edgeKind: { type: 'string', enum: ['sequence', 'consistency', 'audio', 'task'], description: '自动连线的语义类型（可选）' },
        expectedRevision: { type: 'number', description: '可选乐观锁版本号' },
      },
      required: ['type', 'title'],
    },
  },
  {
    name: 'canvas_update_node',
    category: 'canvas',
    stage: '无限画布',
    mutates: true,
    incursCost: false,
    description: '修改画布节点的标题、提示词、模型、模式、画幅、时长或坐标。严格拒绝修改 ownership=locked 的锁定节点；Co-pilot 模式下覆写人类已编辑节点将进入审批。',
    inputSchema: {
      type: 'object',
      properties: {
        nodeId: { type: 'string', description: '目标节点 ID' },
        title: { type: 'string', description: '新标题（可选）' },
        subtitle: { type: 'string', description: '新副标题（可选）' },
        prompt: { type: 'string', description: '新提示词或文本（可选）' },
        model: { type: 'string', description: '新模型名（可选）' },
        mode: { type: 'string', description: '新生成模式（可选）' },
        aspectRatio: { type: 'string', description: '新画幅比例（可选）' },
        durationSec: { type: 'number', description: '新时长秒数（可选）' },
        voiceId: { type: 'string', description: '新音色 ID（可选）' },
        audioTrackKind: { type: 'string', description: '音频轨道类型 voiceover/bgm/sfx（可选）' },
        x: { type: 'number', description: '新 X 坐标（可选）' },
        y: { type: 'number', description: '新 Y 坐标（可选）' },
        expectedRevision: { type: 'number', description: '可选乐观锁版本号' },
      },
      required: ['nodeId'],
    },
  },
  {
    name: 'canvas_delete_node',
    category: 'canvas',
    stage: '无限画布',
    mutates: true,
    incursCost: false,
    description: '删除指定非锁定画布节点及其关联连线（或传 clearAll: true 清空全部非锁定节点）。锁定节点绝对不可删除；Co-pilot 模式下非人类删除将进入人类审批。',
    inputSchema: {
      type: 'object',
      properties: {
        nodeId: { type: 'string', description: '要删除的节点 ID（与 clearAll 二选一）' },
        clearAll: { type: 'boolean', description: '为 true 时清空当前画布所有非锁定节点' },
        expectedRevision: { type: 'number', description: '可选乐观锁版本号' },
      },
      required: [],
    },
  },
  {
    name: 'canvas_batch_build',
    category: 'canvas',
    stage: '无限画布',
    mutates: true,
    incursCost: false,
    description: '单次原子批量搭建完整多节点工作流 DAG 与有向连线，并默认执行清晰拓扑排布。若 replaceUnlocked=true 则仅清理未锁定旧节点，严格保护所有 ownership=locked 定稿节点。',
    inputSchema: {
      type: 'object',
      properties: {
        nodes: {
          type: 'array',
          description: '要批量创建的节点列表，每个节点通过唯一 key 供 edges 引用',
          items: {
            type: 'object',
            properties: {
              key: { type: 'string', description: '批内唯一引用键（如 script_1 / img_hook / vid_1 / cut_out）' },
              type: {
                type: 'string',
                enum: ['text', 'script', 'image', 'video', 'audio', 'stage3d', 'editor', 'custom_task'],
                description: '节点类型',
              },
              title: { type: 'string', description: '节点标题' },
              subtitle: { type: 'string', description: '节点副标题或参数摘要（可选）' },
              prompt: { type: 'string', description: '生成提示词或文本内容（可选）' },
              model: { type: 'string', description: '指定模型名称（可选）' },
              mode: { type: 'string', description: '生成模式，如 text-to-image / character_turnaround / multi_ref_i2i / image-to-video / voiceover / bgm / sfx / mp4_srt' },
              aspectRatio: { type: 'string', description: '画幅比例（可选，默认继承项目画幅）' },
              durationSec: { type: 'number', description: '时长秒数（可选，视频/音频适用）' },
              voiceId: { type: 'string', description: '音频节点音色 ID（可选）' },
              audioTrackKind: { type: 'string', enum: ['voiceover', 'bgm', 'sfx'], description: '音频轨道类型（可选）' },
              x: { type: 'number', description: '可选画布 X 坐标（autoLayout=false 时生效）' },
              y: { type: 'number', description: '可选画布 Y 坐标（autoLayout=false 时生效）' },
            },
            required: ['key', 'type', 'title'],
          },
        },
        edges: {
          type: 'array',
          description: '节点间有向连线列表，通过 fromKey / toKey 引用本次 nodes 的 key 或画布已有节点 ID',
          items: {
            type: 'object',
            properties: {
              fromKey: { type: 'string', description: '源节点 key（或画布已有节点 ID）' },
              toKey: { type: 'string', description: '目标节点 key（或画布已有节点 ID）' },
              sourceHandle: { type: 'string', description: '源端口句柄（默认 out）' },
              targetHandle: { type: 'string', description: '目标端口句柄（可选，如 first_frame / ref_image / audio_in / in）' },
              label: { type: 'string', description: '连线标签（可选）' },
              kind: { type: 'string', enum: ['sequence', 'consistency', 'audio', 'task'], description: '连线语义类别（可选）' },
            },
            required: ['fromKey', 'toKey'],
          },
        },
        autoLayout: { type: 'boolean', description: '建完是否自动按拓扑层次排布（默认 true）' },
        replaceUnlocked: { type: 'boolean', description: '是否先清空画布上所有未锁定旧节点再建图（默认 false；绝不触碰 locked 节点）' },
        expectedRevision: { type: 'number', description: '可选乐观锁版本号' },
      },
      required: ['nodes'],
    },
  },
  {
    name: 'canvas_connect',
    category: 'canvas',
    stage: '无限画布',
    mutates: true,
    incursCost: false,
    description: '在两个画布节点间建立有向连线（支持精确句柄如 first_frame / end_frame / ref_image / audio_in / video_in）。',
    inputSchema: {
      type: 'object',
      properties: {
        fromNodeId: { type: 'string', description: '源节点 ID' },
        toNodeId: { type: 'string', description: '目标节点 ID' },
        sourceHandle: { type: 'string', description: '源端口（默认 out）' },
        targetHandle: { type: 'string', description: '目标端口（如 first_frame / end_frame / ref_image / audio_in / in）' },
        label: { type: 'string', description: '连线标签（可选）' },
        kind: { type: 'string', enum: ['sequence', 'consistency', 'audio', 'task'], description: '连线语义类别' },
        expectedRevision: { type: 'number', description: '可选乐观锁版本号' },
      },
      required: ['fromNodeId', 'toNodeId'],
    },
  },
  {
    name: 'canvas_disconnect',
    category: 'canvas',
    stage: '无限画布',
    mutates: true,
    incursCost: false,
    description: '断开画布上的一条连线（按 edgeId 或按 fromNodeId + toNodeId 匹配）。',
    inputSchema: {
      type: 'object',
      properties: {
        edgeId: { type: 'string', description: '要删除的连线 ID（优先匹配）' },
        fromNodeId: { type: 'string', description: '按起止节点断开时的源节点 ID' },
        toNodeId: { type: 'string', description: '按起止节点断开时的目标节点 ID' },
        targetHandle: { type: 'string', description: '可选：限定目标端口句柄' },
        expectedRevision: { type: 'number', description: '可选乐观锁版本号' },
      },
      required: [],
    },
  },
  {
    name: 'canvas_auto_layout',
    category: 'canvas',
    stage: '无限画布',
    mutates: true,
    incursCost: false,
    description: '对当前画布节点执行整洁的拓扑列排布（非人类调用时自动保留已锁定节点位置）。',
    inputSchema: {
      type: 'object',
      properties: {
        expectedRevision: { type: 'number', description: '可选乐观锁版本号' },
      },
      required: [],
    },
  },
  {
    name: 'canvas_run_node',
    category: 'canvas',
    stage: '无限画布',
    mutates: true,
    incursCost: true,
    description: '调用真实多模态模型网关执行单个节点（传 nodeId）或全部未锁定可执行节点（传 runAll: true），并将真实产物写入 takeHistory。未配置模型 Provider 时诚实报错绝不假成功；Co-pilot 模式下非人类触发会进入人类审批。',
    inputSchema: {
      type: 'object',
      properties: {
        nodeId: { type: 'string', description: '要运行的单个节点 ID（runAll 为 true 时可省略）' },
        runAll: { type: 'boolean', description: '为 true 时运行全部未锁定的 image/video/audio/shot/custom_task 节点' },
        idempotencyKey: { type: 'string', description: '可选幂等键，防止网络重试重复扣费' },
        expectedRevision: { type: 'number', description: '可选乐观锁版本号' },
      },
      required: [],
    },
  },
  {
    name: 'canvas_select_take',
    category: 'canvas',
    stage: '无限画布',
    mutates: true,
    incursCost: false,
    description: '在节点的 takeHistory 多版本历史中切换当前激活版本（同步更新 previewUrl）。锁定节点不可切换。',
    inputSchema: {
      type: 'object',
      properties: {
        nodeId: { type: 'string', description: '目标节点 ID' },
        takeIndex: { type: 'number', description: '目标版本索引（0-based）' },
        takeId: { type: 'string', description: '目标版本 ID（可替代 takeIndex）' },
        expectedRevision: { type: 'number', description: '可选乐观锁版本号' },
      },
      required: ['nodeId'],
    },
  },
  {
    name: 'canvas_spawn_ab',
    category: 'canvas',
    stage: '无限画布',
    mutates: true,
    incursCost: false,
    description: '基于源节点派生 A/B 双模型对比分支节点并自动连线（创建干净的待执行节点，绝不伪造假产物）。',
    inputSchema: {
      type: 'object',
      properties: {
        sourceNodeId: { type: 'string', description: '上游源节点 ID' },
        modelA: { type: 'string', description: 'A 分支模型名称（默认 MiniMax H3 Developer）' },
        modelB: { type: 'string', description: 'B 分支模型名称（默认 Seedance 2.6 Pro）' },
        nodeType: { type: 'string', enum: ['image', 'video', 'audio'], description: 'A/B 分支节点类型（默认 video）' },
        promptA: { type: 'string', description: '可选 A 分支覆盖提示词' },
        promptB: { type: 'string', description: '可选 B 分支覆盖提示词' },
        expectedRevision: { type: 'number', description: '可选乐观锁版本号' },
      },
      required: ['sourceNodeId'],
    },
  },
  {
    name: 'canvas_set_lock',
    category: 'canvas',
    stage: '人机治理',
    mutates: true,
    incursCost: false,
    description: '锁定或解锁画布节点、分镜或资产。注意：仅人类导演（actor=human）可解除已有 locked 状态，任何 Agent 不可越权解锁。',
    inputSchema: {
      type: 'object',
      properties: {
        entityType: {
          type: 'string',
          enum: ['node', 'shot', 'asset'],
          description: '目标实体类型（默认 node）',
        },
        entityId: { type: 'string', description: '节点 ID、分镜 ID/编号或资产 ID' },
        locked: { type: 'boolean', description: 'true 为锁定定稿（locked），false 为解锁恢复为 user_edited' },
        expectedRevision: { type: 'number', description: '可选乐观锁版本号' },
      },
      required: ['entityId', 'locked'],
    },
  },
  {
    name: 'canvas_set_consistency_lock',
    category: 'canvas',
    stage: '无限画布',
    mutates: true,
    incursCost: false,
    description: '配置当前画布的一致性锁（角色 ID、场景 ID 与统一视觉风格提示词）。',
    inputSchema: {
      type: 'object',
      properties: {
        locked: { type: 'boolean', description: '是否启用一致性锁' },
        characterIds: { type: 'array', items: { type: 'string' }, description: '锁定的角色资产 ID 列表' },
        sceneIds: { type: 'array', items: { type: 'string' }, description: '锁定的场景资产 ID 列表' },
        stylePrompt: { type: 'string', description: '全局风格锁定提示词' },
        expectedRevision: { type: 'number', description: '可选乐观锁版本号' },
      },
      required: [],
    },
  },

  // =========================================================================
  // 3. 资产与内容 (Assets, Bible, Script, Shots, Episodes)
  // =========================================================================
  {
    name: 'asset_list',
    category: 'asset',
    stage: '资产库',
    mutates: false,
    incursCost: false,
    description: '读取项目资产库（角色/场景/道具/商品/声线），可按 kind 筛选。',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', description: '可选类型筛选：character / scene / prop / voice / product' },
      },
      required: [],
    },
  },
  {
    name: 'asset_upsert',
    category: 'asset',
    stage: '资产库',
    mutates: true,
    incursCost: false,
    description: '创建或更新资产卡片（角色/场景/道具/声线/商品）。严格拒绝覆写 locked 资产。',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '已有资产 ID（更新时可选，也可通过 name + kind 匹配）' },
        kind: { type: 'string', enum: ['character', 'scene', 'prop', 'voice', 'product'], description: '资产类别' },
        name: { type: 'string', description: '资产名称' },
        role: { type: 'string', description: '定位或功能描述' },
        summary: { type: 'string', description: '简介/小传/卖点描述' },
        visualAnchor: { type: 'string', description: '一致性外观与光影锚点' },
        turnaroundSpec: { type: 'string', description: '三视图或构图规范' },
        outfits: { type: 'array', items: { type: 'string' }, description: '造型/包装变体列表' },
        voiceProfile: { type: 'string', description: '专属声线与情绪语态' },
        previewUrl: { type: 'string', description: '参考图路径或 URL（可选）' },
        expectedRevision: { type: 'number', description: '可选乐观锁版本号' },
      },
      required: ['kind', 'name'],
    },
  },
  {
    name: 'asset_delete',
    category: 'asset',
    stage: '资产库',
    mutates: true,
    incursCost: false,
    description: '删除指定非锁定资产卡片。锁定资产不可删除；Co-pilot 模式下非人类删除会进入审批。',
    inputSchema: {
      type: 'object',
      properties: {
        assetId: { type: 'string', description: '资产 ID' },
        expectedRevision: { type: 'number', description: '可选乐观锁版本号' },
      },
      required: ['assetId'],
    },
  },
  {
    name: 'bible_update',
    category: 'content',
    stage: '策划圣经',
    mutates: true,
    incursCost: false,
    description: '更新项目元数据与策划/品牌创意圣经（标题、卖点、世界观、视觉风格、目标受众、商业规格、人物关系与节拍）。',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: '项目名称（可选）' },
        subtitle: { type: 'string', description: '副标题（可选）' },
        genre: { type: 'string', description: '题材/品类型号标签（可选）' },
        aspectRatio: { type: 'string', description: '画幅比例（可选）' },
        logline: { type: 'string', description: '一句话核心创意/卖点' },
        targetAudience: { type: 'string', description: '目标受众' },
        episodePlanCount: { type: 'number', description: '规划总集数' },
        targetRuntimeSec: { type: 'number', description: '目标成片时长（秒）' },
        worldBible: { type: 'string', description: '世界观/背景设定' },
        visualBible: { type: 'string', description: '视觉与光影风格规范' },
        complianceNotes: { type: 'string', description: '审核与合规备注' },
        commercialSpec: { type: 'string', description: '商业化或投放规格说明' },
        expectedRevision: { type: 'number', description: '可选乐观锁版本号' },
      },
      required: [],
    },
  },
  {
    name: 'script_update',
    category: 'content',
    stage: '剧本分镜',
    mutates: true,
    incursCost: false,
    description: '写入或更新当前工作单元/剧集的 Markdown 剧本或创意脚本（scriptMd），自动提取场次拆解表。',
    inputSchema: {
      type: 'object',
      properties: {
        scriptMd: { type: 'string', description: 'Markdown 格式脚本正文' },
        title: { type: 'string', description: '可选更新当前剧集/工作台标题' },
        logline: { type: 'string', description: '可选更新单集梗概' },
        syncBreakdown: { type: 'boolean', description: '是否自动从 ## 场次标题提取拆解表（默认 true）' },
        expectedRevision: { type: 'number', description: '可选乐观锁版本号' },
      },
      required: ['scriptMd'],
    },
  },
  {
    name: 'shot_upsert',
    category: 'content',
    stage: '剧本分镜',
    mutates: true,
    incursCost: false,
    description: '创建或更新分镜表中的单个镜头（含景别、运镜、对白、画面与视频提示词），可选同步到画布。严格拦截对 locked 镜头的覆写。',
    inputSchema: {
      type: 'object',
      properties: {
        shotId: { type: 'string', description: '已有镜头 ID（传入则更新，不传则新建）' },
        code: { type: 'string', description: '镜头编号，如 S01·01（更新时也可按 code 匹配）' },
        scene: { type: 'string', description: '所属场次' },
        title: { type: 'string', description: '镜头标题' },
        durationSec: { type: 'number', description: '镜头时长（秒）' },
        transition: { type: 'string', enum: ['cut', 'dissolve', 'fade', 'whip'], description: '转场方式' },
        framing: { type: 'string', description: '景别' },
        cameraMove: { type: 'string', description: '运镜方式' },
        speaker: { type: 'string', description: '说话角色' },
        dialogue: { type: 'string', description: '对白台词' },
        visualPrompt: { type: 'string', description: '关键帧生图提示词' },
        videoPrompt: { type: 'string', description: '生视频动态提示词' },
        audioNote: { type: 'string', description: '声效/配乐备注' },
        model: { type: 'string', description: '视频模型名称' },
        lipSync: { type: 'boolean', description: '是否需要口型同步' },
        qcStatus: { type: 'string', enum: ['pending', 'pass', 'needs_fix'], description: '审片状态' },
        notes: { type: 'string', description: '导演备注' },
        addToCanvas: { type: 'boolean', description: '新建镜头时是否同步在画布创建 shot 节点（默认 false）' },
        expectedRevision: { type: 'number', description: '可选乐观锁版本号' },
      },
      required: [],
    },
  },
  {
    name: 'shot_delete',
    category: 'content',
    stage: '剧本分镜',
    mutates: true,
    incursCost: false,
    description: '删除指定非锁定分镜及其关联画布节点。锁定分镜绝对不可删除；Co-pilot 模式下非人类删除会进入审批。',
    inputSchema: {
      type: 'object',
      properties: {
        shotId: { type: 'string', description: '镜头 ID 或编号' },
        expectedRevision: { type: 'number', description: '可选乐观锁版本号' },
      },
      required: ['shotId'],
    },
  },
  {
    name: 'storyboard_compose_shot_group',
    category: 'content',
    stage: '剧本分镜',
    mutates: true,
    incursCost: false,
    description: '创建或更新工业级多模态结构化镜头组（含配方托盘 ingredients、开场 2D 站位 blocking、一镜多切 subCuts、尾帧续画 continuityMode 与风格预设 stylePreset），自动汇总总时长、编译多模态提示词并同步到无限画布。严格拦截 locked 镜头覆写。',
    inputSchema: {
      type: 'object',
      properties: {
        shotId: { type: 'string', description: '已有镜头 ID（传入则更新，不传则按 code 匹配或新建）' },
        code: { type: 'string', description: '镜头组编号，如 S01·01（更新时也可按 code 匹配）' },
        scene: { type: 'string', description: '所属场次 / 商业段落 / MV 乐段' },
        title: { type: 'string', description: '镜头组标题' },
        stylePreset: { type: 'string', description: '风格预设，如 电影超写实 / 35mm 胶片 / 国风漫剧 / 商业微距 / 赛博霓虹' },
        continuityMode: {
          type: 'string',
          enum: ['none', 'prev_tail_frame', 'blocking_frame'],
          description: '连续性锚点模式：none(无) / prev_tail_frame(上一镜尾帧续画) / blocking_frame(站位参考帧)',
        },
        ingredients: {
          type: 'array',
          description: '镜头组绑定配方列表（角色/商品/场景/道具/画外配音/尾帧续画/站位参考帧，含 onScreen 与 speaking 双态开关）',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              assetId: { type: 'string' },
              kind: {
                type: 'string',
                enum: ['character', 'product', 'scene', 'prop', 'voiceover', 'continuity', 'blocking_frame'],
              },
              name: { type: 'string' },
              variant: { type: 'string' },
              previewUrl: { type: 'string' },
              audioUrl: { type: 'string' },
              onScreen: { type: 'boolean' },
              speaking: { type: 'boolean' },
            },
            required: ['kind', 'name'],
          },
        },
        blocking: {
          type: 'object',
          description: '开场站位与 2D 俯视站位板数据（传 markers 且未传 prose 时自动编译专业中文站位描述）',
          properties: {
            enabled: { type: 'boolean' },
            sendWithVideo: { type: 'boolean' },
            prose: { type: 'string' },
            snapshotUrl: { type: 'string' },
            markers: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  assetId: { type: 'string' },
                  label: { type: 'string' },
                  kind: { type: 'string' },
                  x: { type: 'number' },
                  y: { type: 'number' },
                  facing: { type: 'string', enum: ['left', 'right', 'front', 'back'] },
                },
                required: ['label', 'x', 'y'],
              },
            },
            camera: {
              type: 'object',
              properties: {
                x: { type: 'number' },
                y: { type: 'number' },
                angle: { type: 'number' },
                lens: { type: 'string' },
              },
            },
          },
        },
        subCuts: {
          type: 'array',
          description: '一镜多切子镜头序列（每切含时长、景别、运镜、动作描述与可选台词）',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              durationSec: { type: 'number' },
              framing: { type: 'string' },
              cameraMove: { type: 'string' },
              actionPrompt: { type: 'string' },
              dialogueSpeaker: { type: 'string' },
              dialogueEmotion: { type: 'string' },
              dialogueText: { type: 'string' },
            },
            required: ['durationSec', 'actionPrompt'],
          },
        },
        model: { type: 'string', description: '目标多模态视频/图像模型名称' },
        audioNote: { type: 'string', description: '可选声景/音效备注' },
        transition: { type: 'string', enum: ['cut', 'dissolve', 'fade', 'whip'], description: '转场方式' },
        notes: { type: 'string', description: '导演备注' },
        autoBind: { type: 'boolean', description: '是否同时执行文本资产智能绑定（未传 ingredients 时默认 true）' },
        syncToCanvas: { type: 'boolean', description: '是否同步镜头组与绑定资产连线到无限画布（默认 true）' },
        expectedRevision: { type: 'number', description: '可选乐观锁版本号' },
      },
      required: [],
    },
  },
  {
    name: 'storyboard_auto_bind_assets',
    category: 'content',
    stage: '剧本分镜',
    mutates: true,
    incursCost: false,
    description: '扫描指定镜头（或整集所有未锁定镜头）的开场站位、切镜动作、台词说话人与 @资产 提及，自动勾选/补齐 ingredients 的 onScreen/speaking 双态开关并返回多模态参考配额 quotas。',
    inputSchema: {
      type: 'object',
      properties: {
        shotId: { type: 'string', description: '可选：指定单个镜头 ID 或编号；省略则扫描整集所有未锁定镜头' },
        code: { type: 'string', description: '可选：按镜头编号匹配单个镜头' },
        syncToCanvas: { type: 'boolean', description: '绑定后是否同步资产连线到无限画布（默认 false）' },
        expectedRevision: { type: 'number', description: '可选乐观锁版本号' },
      },
      required: [],
    },
  },
  {
    name: 'episode_create_batch',
    category: 'content',
    stage: '百集剧控',
    mutates: true,
    incursCost: false,
    description: '批量扩展剧集矩阵至 targetCount，并完整保留 specs/episodes 数组中每一集的标题、梗概、分卷与商业分级规划。',
    inputSchema: {
      type: 'object',
      properties: {
        targetCount: { type: 'number', description: '目标总集数（1~120）' },
        specs: {
          type: 'array',
          description: '为新增剧集指定的结构化规划列表（按新增顺序逐一精确落盘）',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string', description: '分集标题' },
              logline: { type: 'string', description: '单集梗概与集尾钩子' },
              arc: { type: 'string', description: '所属分卷阶段' },
              primaryLocation: { type: 'string', description: '核心场景地点' },
              scriptMd: { type: 'string', description: '可选初始剧本文本' },
              productionTier: {
                type: 'string',
                enum: ['hook_free', 'paywall_gate', 'batch_scale', 'premium_cinema'],
                description: '商业分级',
              },
            },
          },
        },
        episodes: {
          type: 'array',
          description: 'specs 的兼容别名（同样完整保留每集字段）',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              logline: { type: 'string' },
              arc: { type: 'string' },
              primaryLocation: { type: 'string' },
              scriptMd: { type: 'string' },
              productionTier: { type: 'string' },
            },
          },
        },
        expectedRevision: { type: 'number', description: '可选乐观锁版本号' },
      },
      required: ['targetCount'],
    },
  },
  {
    name: 'episode_switch',
    category: 'content',
    stage: '百集剧控',
    mutates: true,
    incursCost: false,
    description: '切换当前活跃的剧集或画布工作单元（按 episodeId 或 code 如 EP02）。',
    inputSchema: {
      type: 'object',
      properties: {
        episodeId: { type: 'string', description: '剧集 ID 或编号（如 ep_01 或 EP02）' },
      },
      required: ['episodeId'],
    },
  },

  // =========================================================================
  // 4. 音频 / 任务 / 协作治理 / 交付 (Audio, Jobs, Governance, Delivery)
  // =========================================================================
  {
    name: 'audio_clip_upsert',
    category: 'audio',
    stage: '多轨音频',
    mutates: true,
    incursCost: false,
    description: '在 5 轨时间线中新增或更新音频片段（A1 对白 dialogue / A2 音效 sfx / A3 配乐 bgm），支持绑定真实音频 fileUrl。',
    inputSchema: {
      type: 'object',
      properties: {
        clipId: { type: 'string', description: '已有音频片段 ID（更新时传入）' },
        track: { type: 'string', enum: ['dialogue', 'sfx', 'bgm'], description: '轨道类型' },
        title: { type: 'string', description: '音频片段标题' },
        shotId: { type: 'string', description: '关联镜头 ID（可选）' },
        startSec: { type: 'number', description: '入点时间（秒）' },
        durationSec: { type: 'number', description: '持续时长（秒）' },
        volume: { type: 'number', description: '音量 0~1（默认 0.8）' },
        muted: { type: 'boolean', description: '是否静音' },
        voiceOrSource: { type: 'string', description: '音色名或音源描述' },
        text: { type: 'string', description: '对白文本或音效描述' },
        fileUrl: { type: 'string', description: '本地真实音频路径（如 /media/xxx.mp3）' },
        expectedRevision: { type: 'number', description: '可选乐观锁版本号' },
      },
      required: ['track', 'title'],
    },
  },
  {
    name: 'job_list',
    category: 'job',
    stage: '任务队列',
    mutates: false,
    incursCost: false,
    description: '查询当前工作区的异步任务总线队列状态与进度。',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', description: '可选按状态筛选：queued / running / done / failed / cancelled / waiting_external' },
        limit: { type: 'number', description: '返回条数上限（默认 30）' },
      },
      required: [],
    },
  },
  {
    name: 'job_action',
    category: 'job',
    stage: '任务队列',
    mutates: true,
    incursCost: false,
    description: '对任务队列中的指定任务执行操作：cancel（取消）、retry（重试，可指定新模型）、mark_done（标记外部完成）。',
    inputSchema: {
      type: 'object',
      properties: {
        jobId: { type: 'string', description: '任务 ID' },
        action: { type: 'string', enum: ['cancel', 'retry', 'mark_done'], description: '任务操作类型' },
        model: { type: 'string', description: 'retry 时可选更换模型' },
        expectedRevision: { type: 'number', description: '可选乐观锁版本号' },
      },
      required: ['jobId', 'action'],
    },
  },
  {
    name: 'approval_resolve',
    category: 'governance',
    stage: '人机治理',
    mutates: true,
    incursCost: false,
    description: '处理 Co-pilot 审批队列中的待决操作（批准执行或拒绝拦截）。注意：仅人类导演可批准（approve=true），Agent 严禁自批。',
    inputSchema: {
      type: 'object',
      properties: {
        approvalId: { type: 'string', description: '待审批项 ID' },
        approve: { type: 'boolean', description: 'true 为批准并立即执行原操作；false 为拒绝拦截' },
        note: { type: 'string', description: '可选审批备注' },
      },
      required: ['approvalId', 'approve'],
    },
  },
  {
    name: 'workspace_undo',
    category: 'governance',
    stage: '人机治理',
    mutates: true,
    incursCost: false,
    description: '撤销上一次工作区变更（回滚 Undo 快照栈）。',
    inputSchema: {
      type: 'object',
      properties: {},
      required: [],
    },
  },
  {
    name: 'workspace_redo',
    category: 'governance',
    stage: '人机治理',
    mutates: true,
    incursCost: false,
    description: '重做最近一次撤销的工作区变更（Redo 快照栈）。',
    inputSchema: {
      type: 'object',
      properties: {},
      required: [],
    },
  },
  {
    name: 'export_deliverable',
    category: 'delivery',
    stage: '多形态交付',
    mutates: true,
    incursCost: false,
    description: '导出多形态真实交付物：mp4（真 FFmpeg 音画成片）、images（图片资产包）、audio（FFmpeg 混音 MP3）、jianying（剪映草稿）、fcpxml（Final Cut Pro XML）、bible_pack（制作圣经文档）。',
    inputSchema: {
      type: 'object',
      properties: {
        format: {
          type: 'string',
          enum: ['mp4', 'ffmpeg', 'images', 'audio', 'jianying', 'fcpxml', 'bible_pack'],
          description: '交付格式',
        },
        burnSubtitles: { type: 'boolean', description: '导出 mp4 时是否硬烧录字幕（默认 false）' },
      },
      required: ['format'],
    },
  },

  // =========================================================================
  // 5. 本地创作操作系统 & 审片即创作 (Local Creative OS & Review-as-Creation)
  // =========================================================================
  {
    name: 'media_pool_list',
    category: 'local_os',
    stage: '本地媒体池',
    mutates: false,
    incursCost: false,
    description: '列出或搜索当前项目的本地媒体池挂载目录与素材条目（零拷贝索引，含在线状态、分辨率、时长与流地址）。',
    inputSchema: {
      type: 'object',
      properties: {
        folderId: { type: 'string', description: '可选：按挂载目录 ID 筛选' },
        kind: {
          type: 'string',
          enum: ['video', 'image', 'audio', 'script', 'subtitle', 'spreadsheet', 'other'],
          description: '可选：按素材类别筛选',
        },
        search: { type: 'string', description: '可选：按文件名或路径关键字搜索' },
        onlineOnly: { type: 'boolean', description: '是否仅返回在线可用文件（默认 false）' },
        limit: { type: 'number', description: '返回素材条数上限（默认 100，最大 1000）' },
      },
      required: [],
    },
  },
  {
    name: 'media_pool_mount',
    category: 'local_os',
    stage: '本地媒体池',
    mutates: true,
    incursCost: false,
    description: '将本机磁盘文件夹挂载到项目媒体池并递归扫描索引（绝不复制或删除用户源文件）。',
    inputSchema: {
      type: 'object',
      properties: {
        folderPath: { type: 'string', description: '本机磁盘绝对目录路径（如 D:\\素材库\\实拍）' },
        label: { type: 'string', description: '可选目录显示名称' },
        expectedRevision: { type: 'number', description: '可选乐观锁版本号' },
      },
      required: ['folderPath'],
    },
  },
  {
    name: 'media_pool_to_canvas',
    category: 'local_os',
    stage: '本地媒体池',
    mutates: true,
    incursCost: false,
    description: '零拷贝将本地媒体池中选定的视频/图像/音频素材直接导入当前无限画布节点（可选自动排布或同步建分镜）。',
    inputSchema: {
      type: 'object',
      properties: {
        itemIds: {
          type: 'array',
          items: { type: 'string' },
          description: '要导入画布的媒体池条目 ID 列表',
        },
        autoLayout: { type: 'boolean', description: '导入后是否自动拓扑排布（默认 false）' },
        createShots: { type: 'boolean', description: '是否为导入的视频/图像同步追加分镜行（默认 false）' },
        expectedRevision: { type: 'number', description: '可选乐观锁版本号' },
      },
      required: ['itemIds'],
    },
  },
  {
    name: 'local_doc_parse',
    category: 'local_os',
    stage: '本地文档解析',
    mutates: false,
    incursCost: false,
    description: '纯本地解析任意 .docx / .xlsx / .csv / .tsv / .srt / .ass / .fountain / .md / .txt 文档，提取剧本文本、场次、分集或表格记录。',
    inputSchema: {
      type: 'object',
      properties: {
        absPath: { type: 'string', description: '本地文档绝对路径（与 mediaPoolItemId 二选一）' },
        mediaPoolItemId: { type: 'string', description: '媒体池中已索引的文档条目 ID（与 absPath 二选一）' },
        maxTextChars: { type: 'number', description: '可选：限制返回正文最大字符数' },
      },
      required: [],
    },
  },
  {
    name: 'local_media_probe',
    category: 'local_os',
    stage: '本地媒体探测',
    mutates: false,
    incursCost: false,
    description: '调用本机 ffprobe 精准探测任意本地视频或音频文件的时长、分辨率、帧率、音视频编码与流信息。',
    inputSchema: {
      type: 'object',
      properties: {
        absPath: { type: 'string', description: '本地媒体文件绝对路径（与 mediaPoolItemId 二选一）' },
        mediaPoolItemId: { type: 'string', description: '媒体池条目 ID（与 absPath 二选一）' },
      },
      required: [],
    },
  },
  {
    name: 'local_video_deconstruct',
    category: 'local_os',
    stage: '真机扒片拆解',
    mutates: true,
    incursCost: false,
    description: '使用本机真实 FFmpeg + ffprobe 对本地视频或媒体池视频进行逐镜扒片，抽取真实关键帧 PNG 与结构化视听骨架并存入 state.adaptations，可选一键编译到画布与分镜台。',
    inputSchema: {
      type: 'object',
      properties: {
        absPath: { type: 'string', description: '本地视频绝对路径（与 mediaPoolItemId 二选一）' },
        mediaPoolItemId: { type: 'string', description: '媒体池视频条目 ID（与 absPath 二选一）' },
        maxShots: { type: 'number', description: '最大抽帧镜头数（默认 8，范围 1~24）' },
        title: { type: 'string', description: '可选参考视频标题' },
        compileToCanvas: { type: 'boolean', description: '是否立即将扒出的镜头骨架编译为画布节点序列（默认 false）' },
        createShots: { type: 'boolean', description: 'compileToCanvas 为 true 时是否同步写入分镜表（默认 true）' },
        expectedRevision: { type: 'number', description: '可选乐观锁版本号' },
      },
      required: [],
    },
  },
  {
    name: 'review_add_annotation',
    category: 'review',
    stage: '审片即创作',
    mutates: true,
    incursCost: false,
    description: '在审片播放器画面上添加帧级定位画圈/图钉批注（记录时间码、画面百分比坐标、半径与修改意见），自动关联对应镜头并镜像到 dailiesNotes。',
    inputSchema: {
      type: 'object',
      properties: {
        timeSec: { type: 'number', description: '批注所在时间码（秒）' },
        shotId: { type: 'string', description: '可选目标镜头 ID 或编号（省略时按时间码自动定位）' },
        xPct: { type: 'number', description: '画面水平百分比坐标（0~100）' },
        yPct: { type: 'number', description: '画面垂直百分比坐标（0~100）' },
        radiusPct: { type: 'number', description: '画圈半径百分比（4~25，默认 10）' },
        note: { type: 'string', description: '导演审片批注内容' },
        expectedRevision: { type: 'number', description: '可选乐观锁版本号' },
      },
      required: ['note'],
    },
  },
  {
    name: 'review_digest_annotations',
    category: 'review',
    stage: '审片即创作',
    mutates: true,
    incursCost: false,
    description: '一键消化当前分集的待处理审片批注（或指定 annotationId/annotationIds），严格尊重 locked 锁定保护，自动修订未锁定镜头/节点的提示词、景别、运镜或时长，并记录 Before/After Diff 供审片室采纳或一键回退。',
    inputSchema: {
      type: 'object',
      properties: {
        annotationId: { type: 'string', description: '可选：仅消化单条指定批注 ID' },
        annotationIds: {
          type: 'array',
          items: { type: 'string' },
          description: '可选：批量指定要消化的批注 ID 列表（均省略则消化全部 open 批注）',
        },
        revisionNotes: { type: 'string', description: '可选补充修订指导' },
        expectedRevision: { type: 'number', description: '可选乐观锁版本号' },
      },
      required: [],
    },
  },
  {
    name: 'animatic_compile_draft',
    category: 'review',
    stage: '先草稿后编译',
    mutates: true,
    incursCost: false,
    description: '使用本机 FFmpeg ultrafast 480p 极速编译 2 秒草稿动态预演 MP4（$0 成本，无图镜头自动渲染文字场记板，支持混入本地音轨），写入 ep.draftAnimaticUrl 供审片定节奏。',
    inputSchema: {
      type: 'object',
      properties: {
        expectedRevision: { type: 'number', description: '可选乐观锁版本号' },
      },
      required: [],
    },
  },
  {
    name: 'code_motion_render',
    category: 'local_os',
    stage: '代码动效渲染',
    mutates: true,
    incursCost: false,
    description: '零幻觉 Code-to-Video 代码动效渲染器：生成高清矢量 SVG 与真实可播放 H.264 MP4（支持 title_card / lower_third / stat_bars / product_callout 四套模板），并直接送上无限画布。',
    inputSchema: {
      type: 'object',
      properties: {
        template: {
          type: 'string',
          enum: ['title_card', 'lower_third', 'stat_bars', 'product_callout'],
          description: '动效模板类型',
        },
        title: { type: 'string', description: '主标题文本' },
        subtitle: { type: 'string', description: '副标题或说明文案（可选）' },
        items: {
          type: 'array',
          description: '数据项或卖点列表（stat_bars / product_callout 适用）',
          items: {
            type: 'object',
            properties: {
              label: { type: 'string' },
              value: { type: 'string' },
            },
            required: ['label', 'value'],
          },
        },
        accentColor: { type: 'string', description: '主题强调色 Hex（如 #3b82f6）' },
        aspectRatio: { type: 'string', description: '画幅比例（默认继承项目画幅）' },
        durationSec: { type: 'number', description: '视频时长秒数（默认 3.5s）' },
        addToCanvas: { type: 'boolean', description: '渲染完成后是否自动在画布创建可用视频节点（默认 true）' },
        connectTo: { type: 'string', description: '可选下游目标节点 ID（自动连线）' },
        expectedRevision: { type: 'number', description: '可选乐观锁版本号' },
      },
      required: ['title'],
    },
  },

  // =========================================================================
  // 6. 视听确定性质量自检 (Deterministic Creative Audit)
  // =========================================================================
  {
    name: 'creative_audit',
    category: 'audit',
    stage: '视听质量自检',
    mutates: false,
    incursCost: false,
    description: '执行确定性零成本导演级视听质量自检：审计画布 DAG 拓扑（断链/有向环/空提示词）、模型与节点类型兼容性、画幅漂移、台词语速溢出、资产引用失效、一致性锁锚点及本地媒体文件完整性，返回 0~100 评分与可执行修复建议。',
    inputSchema: {
      type: 'object',
      properties: {},
      required: [],
    },
  },
  // =========================================================================
  // 8. 剧本直通成片流水线 (Script-to-Screen Production Pipeline)
  // =========================================================================
  {
    name: 'script_ingest_and_split',
    category: 'script',
    stage: '剧本上传与分集',
    mutates: true,
    incursCost: false,
    description: '导入并解析剧本文本或工作区内本地剧本文件（.docx/.txt/.md/.fountain），自动分集、提取工业级顺场表（场次/内外景/日夜/角色/道具/视效/音效）并更新策划圣经。严格保护所有 ownership=locked 镜头与画布节点。',
    inputSchema: {
      type: 'object',
      properties: {
        rawText: { type: 'string', description: '原始剧本正文（与 localFilePath 二选一）' },
        localFilePath: { type: 'string', description: '项目工作区内的本地剧本文件路径（与 rawText 二选一，受工作区沙箱限制）' },
        fileName: { type: 'string', description: '剧本文件名（如 script.docx / ep1_3.md，可选）' },
        splitEpisodes: { type: 'boolean', description: '是否自动识别分集或按段落拆集（默认 true）' },
        autoUnderstand: { type: 'boolean', description: '是否自动生成策划圣经与分集梗概理解（默认 true）' },
        expectedRevision: { type: 'number', description: '可选乐观锁版本号' },
      },
      required: [],
    },
  },
  {
    name: 'script_extract_assets',
    category: 'asset',
    stage: '剧本资产抽取',
    mutates: true,
    incursCost: false,
    description: '从当前分集或全剧剧本与顺场表中自动抽取角色、场景与关键道具资产并合并入资产库（有外部 LLM 时自动补全视觉锚点与声线）。严格跳过 ownership=locked 锁定资产。',
    inputSchema: {
      type: 'object',
      properties: {
        scope: {
          type: 'string',
          enum: ['episode', 'all'],
          description: '抽取范围：episode（仅当前分集，默认）或 all（全部剧集）',
        },
        expectedRevision: { type: 'number', description: '可选乐观锁版本号' },
      },
      required: [],
    },
  },
  {
    name: 'script_generate_storyboard',
    category: 'storyboard',
    stage: '剧本自动分镜',
    mutates: true,
    incursCost: false,
    description: '基于当前分集剧本、顺场表与资产库自动拆解分镜表（自动计算对白语速时长与 @角色/@场景 资产绑定），可选同步构建画布分镜工作流 DAG。严格保留所有 ownership=locked 锁定分镜与节点。',
    inputSchema: {
      type: 'object',
      properties: {
        targetShotCount: { type: 'number', description: '期望镜头数量（0 或省略表示按场次节拍自动决定）' },
        syncToCanvas: { type: 'boolean', description: '是否同步更新画布剧本源与分镜节点连线（默认 true）' },
        expectedRevision: { type: 'number', description: '可选乐观锁版本号' },
      },
      required: [],
    },
  },
  // =========================================================================
  // 9. 高层垂直编排与态势诊断 (High-Level Vertical Director Orchestration)
  // =========================================================================
  {
    name: 'director_production_brief',
    category: 'workspace',
    stage: '导演生产态势总览',
    mutates: false,
    incursCost: false,
    description: '外部或内置通用 Agent 接入后的首选只读总览工具：一次性返回当前项目与分集的剧本就绪度、资产定妆/锁定覆盖率、分镜与画布真实出图进度、未出图镜头清单、确定性视听自检评分与明确推荐的下一步动作，避免多轮零散探查。',
    inputSchema: {
      type: 'object',
      properties: {
        includeAuditIssues: { type: 'boolean', description: '是否附带完整审计问题列表（默认 true）' },
      },
      required: [],
    },
  },
  {
    name: 'episode_bootstrap_pipeline',
    category: 'script',
    stage: '整集一键垂直编排',
    mutates: true,
    incursCost: false,
    description: '高层垂直制片流水线：按顺序执行「导入/更新剧本(可选) -> 抽取缺失角色/场景资产 -> (可选 stopAfterAssets 停在资产定妆等人类锁定) -> 生成分镜并同步画布 -> 执行确定性视听自检」。全程严格遵守 locked 锁定红线，支持 dryRun 预演计划。',
    inputSchema: {
      type: 'object',
      properties: {
        scriptMd: { type: 'string', description: '可选新剧本正文（留空则直接使用当前分集已有剧本）' },
        fileName: { type: 'string', description: '可选剧本文件名（配合 scriptMd 使用）' },
        stopAfterAssets: { type: 'boolean', description: '抽取完资产后是否暂停，等待人类导演审核定妆图并锁定后再拆镜（默认 false）' },
        targetShotCount: { type: 'number', description: '期望分镜数（0 或省略表示按剧本节拍自动决定）' },
        syncToCanvas: { type: 'boolean', description: '是否同步生成/更新画布分镜工作流（默认 true）' },
        dryRun: { type: 'boolean', description: '设为 true 时仅返回编排计划预览，不改动任何数据' },
        expectedRevision: { type: 'number', description: '可选乐观锁版本号' },
      },
      required: [],
    },
  },
  // =========================================================================
  // 10. 外挂 Skill 驱动的工业级资产编译器 & 逐场分镜编译器 (Compiler 2.0)
  // =========================================================================
  {
    name: 'asset_compile_preview',
    category: 'assets',
    stage: '多阶段资产编译预览',
    mutates: false,
    incursCost: false,
    description: '运行 5 阶段外挂 Skill 资产编译器（Map -> 确定性 Merge/服装状态时间线 -> 按档 Enrich -> 硬门禁 & 并查集疑似重复/别名撞名/废条目扫描），返回可审核的 Preview Diff（不直接覆写资产库）。支持全剧、当前集或单集增量补丁。',
    inputSchema: {
      type: 'object',
      properties: {
        scope: { type: 'string', enum: ['episode', 'all', 'episode_patch'], description: '编译范围（默认 episode）' },
        episodeId: { type: 'string', description: '指定目标集 ID（留空使用当前活跃集）' },
        brain: { type: 'string', enum: ['auto', 'api', 'cli', 'offline'], description: '执行大脑（auto/api/cli/offline）' },
      },
      required: [],
    },
  },
  {
    name: 'asset_compile_apply',
    category: 'assets',
    stage: '应用资产编译结果',
    mutates: true,
    incursCost: false,
    description: '将 asset_compile_preview 产出的编译预览安全落库，严格保护所有 locked 资产不被覆写，同时支持按审核结果勾选 acceptedIds、丢弃 droppedIds、执行疑似重复合并 approvedMerges，并同步全剧场次资产绑定。',
    inputSchema: {
      type: 'object',
      properties: {
        compileId: { type: 'string', description: 'asset_compile_preview 返回的 compileId' },
        preview: { type: 'object', description: '可选直接传入完整 preview 对象' },
        acceptedIds: { type: 'array', items: { type: 'string' }, description: '勾选接收的资产 ID（留空表示除 droppedIds 外全接收）' },
        droppedIds: { type: 'array', items: { type: 'string' }, description: '丢弃的占位/噪音资产 ID 列表' },
        approvedMerges: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              targetId: { type: 'string' },
              sourceIds: { type: 'array', items: { type: 'string' } },
            },
          },
          description: '确认执行的同物/同人异名合并清单',
        },
        expectedRevision: { type: 'number', description: '可选乐观锁版本号' },
      },
      required: [],
    },
  },
  {
    name: 'asset_merge_entities',
    category: 'assets',
    stage: '合并重复资产并级联重写引用',
    mutates: true,
    incursCost: false,
    description: '将 sourceIds 指向的同类型重复资产安全合并至 targetId，自动归并别名/服装变体/出场场次，并级联重写全剧分镜的 castIds 与 @旧名 -> @主名（严禁合并已锁定源资产）。',
    inputSchema: {
      type: 'object',
      properties: {
        targetId: { type: 'string', description: '保留的目标主资产 ID' },
        sourceIds: { type: 'array', items: { type: 'string' }, description: '待合并并删除的源资产 ID 列表' },
        expectedRevision: { type: 'number', description: '可选乐观锁版本号' },
      },
      required: ['targetId', 'sourceIds'],
    },
  },
  {
    name: 'storyboard_compile_episode',
    category: 'storyboard',
    stage: '整集逐场精拆编译',
    mutates: true,
    incursCost: false,
    description: '按场次（Scene-by-Scene）逐场并发编译整集分镜：自动完成对白原文 Grounding、精准备料（完整 visualAnchor + 选定造型 + 状态时间线 + 节奏/方言 Skill）、超长场分片、确定性硬/软门禁与定向修复、Cinema Studio 光学参数落地与画布同步。严格保护 locked 镜头，绝不静默降级。',
    inputSchema: {
      type: 'object',
      properties: {
        episodeId: { type: 'string', description: '目标分集 ID（留空使用当前活跃集）' },
        sceneIds: { type: 'array', items: { type: 'string' }, description: '可选仅编译指定场次 ID/场号列表' },
        instruction: { type: 'string', description: '可选导演整体风格或节奏指令' },
        brain: { type: 'string', enum: ['auto', 'api', 'cli', 'offline'], description: '执行大脑' },
        dryRun: { type: 'boolean', description: '设为 true 仅预览拆镜与门禁结果不落库' },
        syncToCanvas: { type: 'boolean', description: '是否同步更新画布分镜节点链（默认 true）' },
        expectedRevision: { type: 'number', description: '可选乐观锁版本号' },
      },
      required: [],
    },
  },
  {
    name: 'storyboard_compile_scene',
    category: 'storyboard',
    stage: '单场精拆 / 重拆',
    mutates: true,
    incursCost: false,
    description: '以单场（Scene）为原子单元精拆或重拆本场分镜：仅替换该场次下未锁定的镜头，完全不动其他场次与全部 locked 镜头；支持附带单场导演指令（如“这场加快节奏多给特写”）与 dryRun 预览。',
    inputSchema: {
      type: 'object',
      properties: {
        episodeId: { type: 'string', description: '目标分集 ID（留空使用当前活跃集）' },
        sceneId: { type: 'string', description: '目标场次 ID 或场号（如 sc_ep01_01 或 1-1）' },
        instruction: { type: 'string', description: '可选本场导演补充指令' },
        brain: { type: 'string', enum: ['auto', 'api', 'cli', 'offline'], description: '执行大脑' },
        dryRun: { type: 'boolean', description: '仅预览不落库' },
        syncToCanvas: { type: 'boolean', description: '是否同步画布（默认 true）' },
        expectedRevision: { type: 'number', description: '可选乐观锁版本号' },
      },
      required: ['sceneId'],
    },
  },
  {
    name: 'storyboard_audit_episode',
    category: 'storyboard',
    stage: '分镜确定性体检（零成本）',
    mutates: false,
    incursCost: false,
    description: '零 LLM 成本运行当前分集全量确定性分镜体检：逐场核对原剧本对白覆盖率（精准列出漏拍台词 D 编号）、说话人一致性、画外音口型冲突、语速时长可行性、未知 @资产引用、内部代号泄漏与景别/碎镜节奏提醒。',
    inputSchema: {
      type: 'object',
      properties: {
        episodeId: { type: 'string', description: '目标分集 ID（留空使用当前活跃集）' },
      },
      required: [],
    },
  },
];

export const COMMAND_BY_NAME = new Map(COMMAND_CATALOG.map((cmd) => [cmd.name, cmd]));

// =========================================================================
// Internal Helpers
// =========================================================================

function resolveState(ctx) {
  if (typeof ctx?.getState === 'function') return ctx.getState();
  return ctx?.state || null;
}

function resolveEpisode(ctx, state) {
  if (typeof ctx?.getActiveEpisode === 'function') return ctx.getActiveEpisode();
  if (!state || !Array.isArray(state.episodes) || state.episodes.length === 0) return null;
  return state.episodes.find((e) => e.id === state.project?.activeEpisodeId) || state.episodes[0];
}

function defaultAutoLayout(ep, { skipLocked = false } = {}) {
  if (!ep.canvasNodes) ep.canvasNodes = [];
  const colOrder = {
    text: 0,
    script: 0,
    director: 0,
    stage3d: 0,
    asset: 1,
    image: 2,
    shot: 2,
    video: 3,
    custom_task: 3,
    audio: 4,
    editor: 5,
    output: 5,
  };
  const cols = [[], [], [], [], [], []];
  const skippedLocked = [];
  for (const n of ep.canvasNodes) {
    if (skipLocked && n.ownership === 'locked') {
      skippedLocked.push(n.id);
      continue;
    }
    const isCharSheet = n.type === 'image' && n.data?.mode === 'character_turnaround';
    const idx = isCharSheet ? 1 : (colOrder[n.type] ?? 3);
    cols[idx].push(n);
  }
  const colX = [40, 400, 760, 1140, 1520, 1900];
  cols.forEach((items, cIdx) => {
    items.forEach((n, rIdx) => {
      n.x = colX[cIdx];
      n.y = 40 + rIdx * 320;
    });
  });
  return skippedLocked;
}

function topologicalAutoLayout(ep, { skipLocked = true } = {}) {
  if (!Array.isArray(ep.canvasNodes)) ep.canvasNodes = [];
  if (!Array.isArray(ep.canvasEdges)) ep.canvasEdges = [];

  const unlockedNodes = [];
  const skippedLocked = [];
  const lockedBoundsMaxY = new Map();

  for (const n of ep.canvasNodes) {
    if (skipLocked && n.ownership === 'locked') {
      skippedLocked.push(n.id);
      const approxCol = Math.max(0, Math.round(((n.x || 0) - 40) / 380));
      lockedBoundsMaxY.set(approxCol, Math.max(lockedBoundsMaxY.get(approxCol) ?? -280, (n.y || 0)));
    } else {
      unlockedNodes.push(n);
    }
  }
  if (unlockedNodes.length === 0) return skippedLocked;

  const unlockedIds = new Set(unlockedNodes.map((n) => n.id));
  const incoming = new Map();
  const outgoing = new Map();
  const inDegree = new Map();

  for (const n of unlockedNodes) {
    incoming.set(n.id, []);
    outgoing.set(n.id, []);
    inDegree.set(n.id, 0);
  }

  for (const e of ep.canvasEdges) {
    if (!unlockedIds.has(e.from) || !unlockedIds.has(e.to) || e.from === e.to) continue;
    outgoing.get(e.from).push(e.to);
    incoming.get(e.to).push(e.from);
    inDegree.set(e.to, (inDegree.get(e.to) || 0) + 1);
  }

  const fallbackRank = (n) => {
    if (n.type === 'image' && n.data?.mode === 'character_turnaround') return 1;
    const map = {
      text: 0,
      script: 0,
      director: 0,
      stage3d: 0,
      asset: 1,
      image: 1,
      shot: 1,
      video: 2,
      custom_task: 2,
      audio: 2,
      editor: 3,
      output: 3,
    };
    return map[n.type] ?? 1;
  };

  // Kahn topological longest-path layering with cycle safety
  const level = new Map();
  const queue = [];
  for (const n of unlockedNodes) {
    if ((inDegree.get(n.id) || 0) === 0) {
      const hasEdges = (outgoing.get(n.id) || []).length > 0;
      level.set(n.id, hasEdges ? 0 : fallbackRank(n));
      queue.push(n.id);
    }
  }

  const visited = new Set();
  while (queue.length > 0) {
    const cur = queue.shift();
    if (visited.has(cur)) continue;
    visited.add(cur);
    const curLevel = level.get(cur) ?? 0;
    for (const nextId of outgoing.get(cur) || []) {
      level.set(nextId, Math.max(level.get(nextId) ?? 0, curLevel + 1));
      const rem = (inDegree.get(nextId) || 1) - 1;
      inDegree.set(nextId, rem);
      if (rem <= 0) queue.push(nextId);
    }
  }

  // Fallback for any nodes in cycles
  for (const n of unlockedNodes) {
    if (!level.has(n.id)) {
      level.set(n.id, fallbackRank(n));
    }
  }

  // Push terminal editor/output nodes to the rightmost column if they sit behind peers
  let maxLevel = 0;
  for (const v of level.values()) maxLevel = Math.max(maxLevel, v);
  for (const n of unlockedNodes) {
    if ((n.type === 'editor' || n.type === 'output') && (outgoing.get(n.id) || []).length === 0) {
      level.set(n.id, Math.max(level.get(n.id) ?? 0, maxLevel));
    }
  }

  // Group into columns preserving creation order
  const colMap = new Map();
  for (const n of unlockedNodes) {
    const col = level.get(n.id) ?? 0;
    if (!colMap.has(col)) colMap.set(col, []);
    colMap.get(col).push(n);
  }

  const sortedCols = [...colMap.keys()].sort((a, b) => a - b);
  sortedCols.forEach((colIdx, denseIdx) => {
    const items = colMap.get(colIdx);
    const x = 40 + denseIdx * 380;
    const lockedFloor = lockedBoundsMaxY.has(denseIdx) ? lockedBoundsMaxY.get(denseIdx) + 320 : 40;
    items.forEach((n, rowIdx) => {
      n.x = x;
      n.y = lockedFloor + rowIdx * 320;
    });
  });

  return skippedLocked;
}

function computeNextNodePos(ep, type, mode) {
  const colOrder = {
    text: 0,
    script: 0,
    director: 0,
    stage3d: 0,
    asset: 1,
    image: 2,
    shot: 2,
    video: 3,
    custom_task: 3,
    audio: 4,
    editor: 5,
    output: 5,
  };
  const colX = [40, 400, 760, 1140, 1520, 1900];
  const colIdx = type === 'image' && mode === 'character_turnaround' ? 1 : (colOrder[type] ?? 2);
  const x = colX[colIdx];
  const sameCol = (ep.canvasNodes || []).filter((n) => Math.abs((n.x || 0) - x) < 220);
  const maxY = sameCol.reduce((m, n) => Math.max(m, n.y || 0), -280);
  return { x, y: maxY + 320 };
}

function extractBreakdownFromScript(ep, state) {
  void state;
  const scenes = extractIndustrialBreakdown(ep?.scriptMd || '');
  if (scenes.length > 0) {
    ep.breakdown = scenes;
    if (!ep.primaryLocation && scenes[0]?.location) {
      ep.primaryLocation = scenes[0].location;
    }
  } else if (!Array.isArray(ep.breakdown)) {
    ep.breakdown = [];
  }
  return ep.breakdown;
}

function getNodeActivePreview(node) {
  const nd = node?.data || {};
  const takes = Array.isArray(nd.takeHistory) ? nd.takeHistory : [];
  if (takes.length > 0) {
    const idx = Math.min(Math.max(0, Number(nd.activeTakeIndex ?? takes.length - 1)), takes.length - 1);
    if (takes[idx]?.previewUrl) return takes[idx].previewUrl;
  }
  return nd.previewUrl || null;
}

function serializeNode(n) {
  const nd = n?.data || {};
  const takes = Array.isArray(nd.takeHistory) ? nd.takeHistory : [];
  const activeTakeIndex = takes.length > 0
    ? Math.min(Math.max(0, Number(nd.activeTakeIndex ?? takes.length - 1)), takes.length - 1)
    : 0;
  return {
    id: n.id,
    type: n.type,
    title: n.title,
    subtitle: n.subtitle || '',
    x: n.x ?? 0,
    y: n.y ?? 0,
    refId: n.refId ?? null,
    ownership: n.ownership || 'agent_draft',
    status: n.status || 'idle',
    model: nd.model || '',
    mode: nd.mode || '',
    aspectRatio: nd.aspectRatio || '',
    durationSec: nd.durationSec ?? null,
    prompt: String(nd.prompt || ''),
    previewUrl: getNodeActivePreview(n),
    activeTakeIndex,
    takeHistory: takes,
    data: nd,
  };
}

export function buildWorkspaceOverview(state, ep, { includeScript = false } = {}) {
  const scriptText = String(ep?.scriptMd || '');
  const revision = Number(state?.revision || 0);
  const mode = state?.project?.mode || 'copilot';
  const lens = state?.project?.workspaceLens || state?.project?.formatType || 'short_drama';
  const pendingApprovals = Array.isArray(state?.pendingApprovals) ? state.pendingApprovals : [];
  const audioClips = Array.isArray(ep?.audioClips) ? ep.audioClips : [];

  return {
    ok: true,
    revision,
    mode,
    lens,
    lastActor: state?.lastActor || null,
    lastTool: state?.lastTool || null,
    touchedNodeIds: Array.isArray(state?.touchedNodeIds) ? state.touchedNodeIds : [],
    canUndo: Boolean(state?.canUndo),
    canRedo: Boolean(state?.canRedo),
    project: {
      id: state?.project?.id || '',
      title: state?.project?.title || '',
      subtitle: state?.project?.subtitle || '',
      genre: state?.project?.genre || '',
      formatType: state?.project?.formatType || lens,
      workspaceLens: lens,
      tier: state?.project?.tier || '',
      aspectRatio: state?.project?.aspectRatio || '16:9',
      styleBible: state?.project?.styleBible || '',
      mode,
      activeEpisodeId: state?.project?.activeEpisodeId || '',
      updatedAt: state?.project?.updatedAt || '',
    },
    bible: {
      logline: state?.bible?.logline || '',
      targetAudience: state?.bible?.targetAudience || '',
      episodePlanCount: state?.bible?.episodePlanCount || (state?.episodes || []).length,
      targetRuntimeSec: state?.bible?.targetRuntimeSec || 90,
      worldBible: state?.bible?.worldBible || '',
      visualBible: state?.bible?.visualBible || '',
      commercialSpec: state?.bible?.commercialSpec || '',
      complianceNotes: state?.bible?.complianceNotes || '',
      beatsCount: (state?.bible?.beats || []).length,
      relationshipsCount: (state?.bible?.relationships || []).length,
    },
    jobs: (state?.jobs || []).slice(0, 30),
    pendingApprovals,
    assets: (state?.assets || []).map((a) => ({
      id: a.id,
      kind: a.kind,
      name: a.name,
      role: a.role || '',
      summary: a.summary || '',
      ownership: a.ownership || 'agent_draft',
      visualAnchor: a.visualAnchor || '',
      voiceProfile: a.voiceProfile || '',
      previewUrl: a.previewUrl || '',
      outfits: a.outfits || [],
    })),
    audioClips,
    episodes: (state?.episodes || []).slice(0, 50).map((e) => ({
      id: e.id,
      code: e.code,
      title: e.title,
      logline: e.logline || '',
      arc: e.arc || '',
      productionTier: e.productionTier || 'hook_free',
      reviewStatus: e.reviewStatus || 'draft',
      shotsCount: (e.shots || []).length,
      nodesCount: (e.canvasNodes || []).length,
      audioClipsCount: (e.audioClips || []).length,
    })),
    totalEpisodeCount: (state?.episodes || []).length,
    activeEpisode: ep
      ? {
          id: ep.id,
          code: ep.code,
          title: ep.title,
          logline: ep.logline || '',
          scriptMd: includeScript ? scriptText : scriptText.slice(0, 2000),
          consistencyLock: ep.consistencyLock || null,
          shots: (ep.shots || []).map((s) => ({
            id: s.id,
            code: s.code,
            title: s.title,
            scene: s.scene,
            durationSec: s.durationSec,
            transition: s.transition || 'cut',
            framing: s.framing,
            cameraMove: s.cameraMove,
            speaker: s.speaker,
            dialogue: s.dialogue,
            ownership: s.ownership,
            model: s.model,
            previewUrl: s.previewUrl || '',
            mediaType: s.mediaType || 'image',
            qcStatus: s.qcStatus || 'pending',
            ...(s.directorDeck ? { directorDeck: s.directorDeck } : {}),
          })),
          canvasNodes: (ep.canvasNodes || []).map(serializeNode),
          canvasEdges: (ep.canvasEdges || []).map((e) => ({
            id: e.id,
            from: e.from,
            to: e.to,
            sourceHandle: e.sourceHandle || 'out',
            targetHandle: e.targetHandle || 'in',
            label: e.label || '',
            kind: e.kind || 'sequence',
          })),
          audioClips,
          draftAnimaticUrl: ep.draftAnimaticUrl || null,
          reviewAnnotations: Array.isArray(ep.reviewAnnotations) ? ep.reviewAnnotations : [],
          reviewDiffs: Array.isArray(ep.reviewDiffs) ? ep.reviewDiffs : [],
        }
      : null,
  };
}

// =========================================================================
// Governance Guards: Lock & Co-pilot Approval Evaluation
// =========================================================================

function findTargetNode(ep, nodeId) {
  if (!ep || !nodeId) return null;
  return (ep.canvasNodes || []).find((n) => n.id === nodeId) || null;
}

function findTargetShot(ep, shotId, code) {
  if (!ep) return null;
  const shots = ep.shots || [];
  if (shotId) {
    const byId = shots.find((s) => s.id === shotId || s.code === shotId);
    if (byId) return byId;
  }
  if (code) {
    return shots.find((s) => s.code === code) || null;
  }
  return null;
}

function findTargetAsset(state, id, name, kind) {
  const assets = state?.assets || [];
  if (id) {
    const byId = assets.find((a) => a.id === id);
    if (byId) return byId;
  }
  if (name) {
    const lower = String(name).trim().toLowerCase();
    return assets.find((a) => String(a.name || '').trim().toLowerCase() === lower && (!kind || a.kind === kind)) || null;
  }
  return null;
}

/**
 * Full-chain Ownership Lock Guard.
 * Applies across ALL modes (`auto`, `copilot`, `manual`) for modifying, deleting, or running locked entities.
 * Only `human` explicitly calling `canvas_set_lock` may unlock a locked entity.
 */
function checkLockGuard(toolName, args, actor, state, ep) {
  const lockedErr = (entityType, entityId, label) => ({
    ok: false,
    code: 'LOCKED_ENTITY',
    status: 'skipped_locked',
    entityType,
    entityId,
    error: `已拦截：${label} 处于锁定定稿状态 (ownership=locked)，禁止修改、删除或运行。仅人类导演可先通过 canvas_set_lock 解锁。`,
  });

  if (toolName === 'canvas_update_node' || toolName === 'canvas_select_take') {
    const node = findTargetNode(ep, args.nodeId);
    if (node && node.ownership === 'locked') {
      return lockedErr('node', node.id, `画布节点「${node.title}」`);
    }
  }

  if (toolName === 'canvas_delete_node' && args.nodeId && !args.clearAll) {
    const node = findTargetNode(ep, args.nodeId);
    if (node && node.ownership === 'locked') {
      return lockedErr('node', node.id, `画布节点「${node.title}」`);
    }
  }

  if (toolName === 'canvas_run_node' && args.nodeId && !args.runAll) {
    const node = findTargetNode(ep, args.nodeId);
    if (node && node.ownership === 'locked') {
      return lockedErr('node', node.id, `画布节点「${node.title}」`);
    }
  }

  if (toolName === 'canvas_set_lock') {
    const entityType = args.entityType || 'node';
    let target = null;
    if (entityType === 'node') target = findTargetNode(ep, args.entityId);
    else if (entityType === 'shot') target = findTargetShot(ep, args.entityId);
    else if (entityType === 'asset') target = findTargetAsset(state, args.entityId);

    if (target && target.ownership === 'locked' && args.locked === false && actor !== 'human') {
      return {
        ok: false,
        code: 'LOCKED_ENTITY',
        status: 'skipped_locked',
        entityType,
        entityId: target.id,
        error: `已拦截：非人类角色 (${actor}) 禁止解锁已锁定的 ${entityType}「${target.title || target.name || target.id}」。仅人类导演可执行解锁。`,
      };
    }
  }

  if (toolName === 'shot_upsert' || toolName === 'storyboard_compose_shot_group') {
    const shot = findTargetShot(ep, args.shotId, args.code);
    if (shot && shot.ownership === 'locked') {
      return lockedErr('shot', shot.id, `分镜「${shot.code} ${shot.title}」`);
    }
  }

  if (toolName === 'storyboard_auto_bind_assets' && (args.shotId || args.code)) {
    const shot = findTargetShot(ep, args.shotId, args.code);
    if (shot && shot.ownership === 'locked') {
      return lockedErr('shot', shot.id, `分镜「${shot.code} ${shot.title}」`);
    }
  }

  if (toolName === 'shot_delete') {
    const shot = findTargetShot(ep, args.shotId);
    if (shot && shot.ownership === 'locked') {
      return lockedErr('shot', shot.id, `分镜「${shot.code} ${shot.title}」`);
    }
    const linkedNode = shot ? (ep?.canvasNodes || []).find((n) => n.refId === shot.id) : null;
    if (linkedNode && linkedNode.ownership === 'locked') {
      return lockedErr('node', linkedNode.id, `分镜关联节点「${linkedNode.title}」`);
    }
  }

  if (toolName === 'asset_upsert') {
    const asset = findTargetAsset(state, args.id, args.name, args.kind);
    if (asset && asset.ownership === 'locked') {
      return lockedErr('asset', asset.id, `资产「${asset.name}」`);
    }
  }

  if (toolName === 'asset_delete') {
    const asset = findTargetAsset(state, args.assetId);
    if (asset && asset.ownership === 'locked') {
      return lockedErr('asset', asset.id, `资产「${asset.name}」`);
    }
  }

  return null;
}

const HUMAN_OWNED_STATES = new Set(['user_edited', 'external_import']);

/**
 * Evaluate whether an operation requires Human Approval under Co-pilot mode.
 */
function evaluateCopilotApproval(tool, args, actor, state, ep) {
  const mode = state?.project?.mode || 'copilot';
  if (mode !== 'copilot') return null;
  if (actor === 'human') return null;
  if (args._approved === true) return null;

  // 1) Cost-incurring operations
  if (tool.incursCost) {
    const targetNode = args.nodeId ? findTargetNode(ep, args.nodeId) : null;
    const label = args.runAll
      ? '批量运行全部未锁定画布节点'
      : targetNode
        ? `运行画布节点「${targetNode.title}」(${targetNode.type})`
        : `运行节点 ${args.nodeId || ''}`;
    return {
      reason: 'incurs_cost',
      incursCost: true,
      targetIds: targetNode ? [targetNode.id] : [],
      summary: `[${actor}] 请求${label}（可能产生模型生成费用）`,
    };
  }

  // 2) Job retry (may incur cost)
  if (tool.name === 'job_action' && args.action === 'retry') {
    return {
      reason: 'incurs_cost',
      incursCost: true,
      targetIds: [],
      summary: `[${actor}] 请求重试任务 ${args.jobId}${args.model ? ` (模型: ${args.model})` : ''}`,
    };
  }

  // 3) Destructive operations (delete node / clear canvas / delete shot / delete asset)
  if (tool.name === 'canvas_delete_node') {
    if (args.clearAll) {
      return {
        reason: 'destructive_clear',
        incursCost: false,
        targetIds: (ep?.canvasNodes || []).filter((n) => n.ownership !== 'locked').map((n) => n.id),
        summary: `[${actor}] 请求清空当前画布所有非锁定节点`,
      };
    }
    const targetNode = findTargetNode(ep, args.nodeId);
    return {
      reason: 'destructive_delete',
      incursCost: false,
      targetIds: targetNode ? [targetNode.id] : [],
      summary: `[${actor}] 请求删除画布节点「${targetNode?.title || args.nodeId}」`,
    };
  }

  if (tool.name === 'shot_delete') {
    const shot = findTargetShot(ep, args.shotId);
    return {
      reason: 'destructive_delete',
      incursCost: false,
      targetIds: [],
      summary: `[${actor}] 请求删除分镜「${shot ? `${shot.code} ${shot.title}` : args.shotId}」`,
    };
  }

  if (tool.name === 'asset_delete') {
    const asset = findTargetAsset(state, args.assetId);
    return {
      reason: 'destructive_delete',
      incursCost: false,
      targetIds: [],
      summary: `[${actor}] 请求删除资产「${asset?.name || args.assetId}」`,
    };
  }

  // 4) Overwriting human-edited or external-imported entities
  if (tool.name === 'canvas_update_node' || tool.name === 'canvas_select_take') {
    const node = findTargetNode(ep, args.nodeId);
    if (node && HUMAN_OWNED_STATES.has(node.ownership)) {
      return {
        reason: 'overwrite_human_owned',
        incursCost: false,
        targetIds: [node.id],
        summary: `[${actor}] 请求修改人类归属(${node.ownership})节点「${node.title}」`,
      };
    }
  }

  if (tool.name === 'shot_upsert' || tool.name === 'storyboard_compose_shot_group') {
    const shot = findTargetShot(ep, args.shotId, args.code);
    if (shot && HUMAN_OWNED_STATES.has(shot.ownership)) {
      return {
        reason: 'overwrite_human_owned',
        incursCost: false,
        targetIds: [],
        summary: `[${actor}] 请求修改人类归属(${shot.ownership})分镜「${shot.code} ${shot.title}」`,
      };
    }
  }

  if (tool.name === 'storyboard_auto_bind_assets' && (args.shotId || args.code)) {
    const shot = findTargetShot(ep, args.shotId, args.code);
    if (shot && HUMAN_OWNED_STATES.has(shot.ownership)) {
      return {
        reason: 'overwrite_human_owned',
        incursCost: false,
        targetIds: [],
        summary: `[${actor}] 请求自动重写人类归属(${shot.ownership})分镜「${shot.code} ${shot.title}」的资产绑定`,
      };
    }
  }

  if (tool.name === 'asset_upsert') {
    const asset = findTargetAsset(state, args.id, args.name, args.kind);
    if (asset && HUMAN_OWNED_STATES.has(asset.ownership)) {
      return {
        reason: 'overwrite_human_owned',
        incursCost: false,
        targetIds: [],
        summary: `[${actor}] 请求修改人类归属(${asset.ownership})资产「${asset.name}」`,
      };
    }
  }

  if (tool.name === 'review_digest_annotations' && ep) {
    const openAnns = (ep.reviewAnnotations || []).filter((a) => a && a.status === 'open');
    const wantedIds = Array.isArray(args.annotationIds) && args.annotationIds.length > 0
      ? new Set(args.annotationIds.map(String))
      : args.annotationId
        ? new Set([String(args.annotationId)])
        : null;
    const targets = wantedIds ? openAnns.filter((a) => wantedIds.has(a.id)) : openAnns;
    const humanShots = [];
    for (const ann of targets) {
      const shot = ann.shotId ? findTargetShot(ep, ann.shotId, ann.shotCode) : null;
      if (shot && HUMAN_OWNED_STATES.has(shot.ownership)) {
        humanShots.push(shot);
      }
    }
    if (humanShots.length > 0) {
      return {
        reason: 'overwrite_human_owned',
        incursCost: false,
        targetIds: humanShots.map((s) => s.id),
        summary: `[${actor}] 请求消化 ${targets.length} 条审片批注（涉及 ${humanShots.length} 个已人工编辑分镜）`,
      };
    }
  }

  return null;
}

// =========================================================================
// Built-in Exporters Fallback (when ctx.exportDeliverable is not injected)
// =========================================================================

function fallbackExportJianYing(state, ep, workspaceDir) {
  const outDir = path.join(workspaceDir, 'exports', `${state.project.id}_${ep.code}_jianying`);
  fs.mkdirSync(outDir, { recursive: true });
  let cursorUs = 0;
  const videoSegments = [];
  const textSegments = [];
  const materials = [];
  const items = (ep.shots && ep.shots.length > 0)
    ? ep.shots
    : (ep.canvasNodes || [])
        .filter((n) => ['video', 'image', 'shot', 'stage3d'].includes(n.type))
        .map((n, idx) => ({
          id: n.id,
          code: `N${String(idx + 1).padStart(2, '0')}`,
          title: n.title,
          durationSec: Number(n.data?.durationSec || 3.5),
          previewUrl: getNodeActivePreview(n) || '',
          mediaType: n.type === 'video' ? 'video' : 'image',
          framing: '',
          cameraMove: '',
          transition: 'cut',
          speaker: '',
          dialogue: '',
        }));

  for (let i = 0; i < items.length; i++) {
    const shot = items[i];
    const durUs = Math.round(Number(shot.durationSec || 3.5) * 1_000_000);
    materials.push({
      id: shot.id,
      path: String(shot.previewUrl || '').startsWith('/media/')
        ? path.join(workspaceDir, shot.previewUrl.slice(1))
        : shot.previewUrl || '',
      type: shot.mediaType === 'video' ? 'video' : 'photo',
      duration: durUs,
      material_name: `${shot.code}_${shot.title}`,
    });
    videoSegments.push({
      id: `seg_v_${i + 1}`,
      material_id: shot.id,
      target_timerange: { start: cursorUs, duration: durUs },
      source_timerange: { start: 0, duration: durUs },
      extra_info: { code: shot.code, framing: shot.framing, cameraMove: shot.cameraMove, transition: shot.transition || 'cut' },
    });
    if (shot.dialogue && shot.dialogue.trim()) {
      textSegments.push({
        id: `seg_t_${i + 1}`,
        content: `${shot.speaker ? `${shot.speaker}：` : ''}${shot.dialogue}`,
        target_timerange: { start: cursorUs, duration: durUs },
      });
    }
    cursorUs += durUs;
  }

  const ratioMap = { '9:16': [1080, 1920], '1:1': [1080, 1080], '3:4': [1080, 1440], '4:5': [1080, 1350], '2.39:1': [1920, 804] };
  const [w, h] = ratioMap[state.project.aspectRatio] || [1920, 1080];
  const outFile = path.join(outDir, 'draft_content.json');
  fs.writeFileSync(
    outFile,
    JSON.stringify(
      {
        canvas_config: { width: w, height: h, ratio: state.project.aspectRatio },
        duration: cursorUs,
        name: `${state.project.title} - ${ep.title}`,
        materials: { videos: materials },
        tracks: [
          { id: 'track_video_main', type: 'video', segments: videoSegments },
          { id: 'track_subtitle_main', type: 'text', segments: textSegments },
        ],
      },
      null,
      2
    ),
    'utf8'
  );
  fs.writeFileSync(
    path.join(outDir, 'draft_meta_info.json'),
    JSON.stringify({ draft_name: `${state.project.title}_${ep.code}`, tm_duration: cursorUs, generated_by: 'Auteur 3.0' }, null, 2),
    'utf8'
  );
  return {
    ok: true,
    format: 'jianying',
    path: outFile,
    downloadUrl: `/exports/${state.project.id}_${ep.code}_jianying/draft_content.json`,
    shotCount: items.length,
    note: `已导出剪映草稿（${items.length} 段素材）`,
  };
}

function fallbackExportFcpxml(state, ep, workspaceDir) {
  const outDir = path.join(workspaceDir, 'exports');
  fs.mkdirSync(outDir, { recursive: true });
  const fileName = `${state.project.id}_${ep.code}.fcpxml`;
  const outFile = path.join(outDir, fileName);
  const shots = ep.shots || [];
  const totalSec = shots.reduce((acc, s) => acc + Number(s.durationSec || 3), 0);
  let offset = 0;
  const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const ratioMap = { '9:16': [1080, 1920], '1:1': [1080, 1080], '3:4': [1080, 1440], '4:5': [1080, 1350], '2.39:1': [1920, 804] };
  const [w, h] = ratioMap[state.project.aspectRatio] || [1920, 1080];
  const clipsXml = shots
    .map((shot) => {
      const dur = Number(shot.durationSec || 3);
      const node = `          <gap name="${esc(shot.code)} - ${esc(shot.title)}" offset="${offset.toFixed(2)}s" duration="${dur.toFixed(2)}s">\n            <note>${esc(shot.framing)} | ${esc(shot.cameraMove)} | ${esc(shot.dialogue)}</note>\n          </gap>`;
      offset += dur;
      return node;
    })
    .join('\n');
  fs.writeFileSync(
    outFile,
    `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE fcpxml>\n<fcpxml version="1.11">\n  <resources>\n    <format id="r1" name="FFVideoFormat1080p24" frameDuration="100/2400s" width="${w}" height="${h}"/>\n  </resources>\n  <library>\n    <event name="${esc(state.project.title)}">\n      <project name="${esc(ep.title)}">\n        <sequence format="r1" duration="${totalSec.toFixed(2)}s">\n          <spine>\n${clipsXml}\n          </spine>\n        </sequence>\n      </project>\n    </event>\n  </library>\n</fcpxml>\n`,
    'utf8'
  );
  return {
    ok: true,
    format: 'fcpxml',
    path: outFile,
    downloadUrl: `/exports/${fileName}`,
    shotCount: shots.length,
    note: `已导出 FCPXML 1.11（${shots.length} 镜）`,
  };
}

function fallbackExportBiblePack(state, ep, workspaceDir) {
  const outDir = path.join(workspaceDir, 'exports');
  fs.mkdirSync(outDir, { recursive: true });
  const fileName = `${state.project.id}_production_bible.md`;
  const outFile = path.join(outDir, fileName);
  const b = state.bible || {};
  const md = [
    `# 《${state.project.title}》创意圣经与工程交付包`,
    '',
    `- **创作形态**：${state.project.workspaceLens || state.project.formatType || 'free_canvas'} · 画幅 ${state.project.aspectRatio}`,
    `- **核心卖点**：${b.logline || ''}`,
    `- **视觉与光影圣经**：${b.visualBible || state.project.styleBible || ''}`,
    '',
    '## 一、世界观 / 创意设定',
    b.worldBible || '',
    '',
    '## 二、资产库',
    ...(state.assets || []).map((a) => `- **${a.name}** (${a.kind} · ${a.ownership})：${a.visualAnchor || a.summary || ''}`),
    '',
    `## 三、${ep?.title || '主画布'} 节点与分镜`,
    ...(ep?.shots || []).map((s) => `- **${s.code}** [${s.durationSec}s · ${s.ownership}] ${s.title} — ${s.dialogue || '无台词'}`),
    ...(ep?.canvasNodes || []).map((n) => `- [${n.type} · ${n.ownership || 'agent_draft'}] **${n.title}** (${n.data?.model || '-'})`),
  ].join('\n');
  fs.writeFileSync(outFile, md, 'utf8');
  return {
    ok: true,
    format: 'bible_pack',
    path: outFile,
    downloadUrl: `/exports/${fileName}`,
    shotCount: (ep?.shots || []).length,
    nodeCount: (ep?.canvasNodes || []).length,
    note: '已导出完整制作圣经 Markdown',
  };
}

// =========================================================================
// Main Unified Command Executor
// =========================================================================

/**
 * Execute any command in `COMMAND_CATALOG` through the unified governance plane.
 *
 * @param {string} toolName
 * @param {Record<string, any>} rawArgs
 * @param {Record<string, any>} ctx
 * @returns {Promise<Record<string, any>>}
 */
export async function executeCommand(toolName, rawArgs = {}, ctx = {}) {
  const tool = COMMAND_BY_NAME.get(toolName);
  if (!tool) {
    return {
      ok: false,
      code: 'UNKNOWN_TOOL',
      error: `未知工具: ${toolName}`,
    };
  }

  const args = rawArgs && typeof rawArgs === 'object' ? { ...rawArgs } : {};
  const actor = ['human', 'agent', 'mcp', 'cli'].includes(ctx.actor) ? ctx.actor : 'human';
  const state = resolveState(ctx);
  if (!state && !['project_list', 'project_create', 'project_switch'].includes(toolName)) {
    return {
      ok: false,
      code: 'STATE_UNAVAILABLE',
      error: '当前工作区状态未就绪',
    };
  }

  if (state) {
    if (typeof state.revision !== 'number') state.revision = 0;
    if (!Array.isArray(state.pendingApprovals)) state.pendingApprovals = [];
  }

  // 1) Optimistic lock check
  const expectedRevision = ctx.expectedRevision ?? args.expectedRevision;
  if (state && expectedRevision !== undefined && expectedRevision !== null) {
    const expNum = Number(expectedRevision);
    const curNum = Number(state.revision || 0);
    if (Number.isFinite(expNum) && expNum !== curNum) {
      return {
        ok: false,
        code: 'REVISION_CONFLICT',
        currentRevision: curNum,
        expectedRevision: expNum,
        error: `乐观锁版本冲突：expectedRevision=${expNum}，当前工作区 revision=${curNum}。请先读取最新状态后重试。`,
      };
    }
  }

  // 2) Manual mode hard block
  const mode = state?.project?.mode || 'copilot';
  if (mode === 'manual' && actor !== 'human' && tool.mutates) {
    return {
      ok: false,
      code: 'MODE_MANUAL_BLOCKED',
      mode: 'manual',
      actor,
      tool: toolName,
      currentRevision: state?.revision || 0,
      error: `当前工作区处于 Manual（纯人工）模式，后端已硬拦截来自 ${actor} 的写操作「${toolName}」。请由人类切回 Co-pilot 或 Auto 模式后再执行。`,
    };
  }

  // 2b) Human-only approval enforcement
  if (toolName === 'approval_resolve' && args.approve !== false && actor !== 'human') {
    return {
      ok: false,
      code: 'HUMAN_APPROVAL_REQUIRED',
      actor,
      error: 'Co-pilot 门禁：仅人类导演（human）可以批准待审批操作，Agent / MCP / CLI 禁止自批。',
    };
  }

  const ep = state ? resolveEpisode(ctx, state) : null;

  // 3) Full-chain Ownership Lock Guard (all modes: auto / copilot / manual)
  const lockBlock = checkLockGuard(toolName, args, actor, state, ep);
  if (lockBlock) {
    return {
      ...lockBlock,
      revision: state?.revision || 0,
      actor,
    };
  }

  // 4) Co-pilot approval interception
  const approvalCheck = !ctx._approvedByHuman
    ? evaluateCopilotApproval(tool, args, actor, state, ep)
    : null;

  if (approvalCheck && state) {
    const approvalId = `appr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const cleanArgs = { ...args };
    delete cleanArgs._approved;
    const item = {
      id: approvalId,
      tool: toolName,
      args: cleanArgs,
      actor,
      summary: approvalCheck.summary,
      reason: approvalCheck.reason,
      incursCost: approvalCheck.incursCost,
      targetIds: approvalCheck.targetIds,
      createdAt: new Date().toISOString(),
    };
    state.pendingApprovals.unshift(item);
    ctx.flushWorkspace?.();
    ctx.broadcastState?.('approval_requested', {
      actor,
      toolName,
      approvalId,
      touchedNodeIds: approvalCheck.targetIds,
      revision: state.revision || 0,
    });
    return {
      ok: true,
      pendingApproval: true,
      approvalId,
      summary: item.summary,
      incursCost: item.incursCost,
      revision: state.revision || 0,
      actor,
      message: `Co-pilot 审批拦截：已将操作挂入人类审批队列 (${approvalId})，等待人类在灵动岛点击「批准执行」。`,
    };
  }

  // Helper to commit mutations consistently
  const commitMutation = (resultPayload, touchedNodeIds = []) => {
    const latest = resolveState(ctx) || state;
    if (latest) {
      latest.revision = Number(latest.revision || 0) + 1;
      latest.lastActor = actor;
      latest.lastTool = toolName;
      latest.lastUpdatedAt = new Date().toISOString();
      latest.touchedNodeIds = touchedNodeIds;
    }
    ctx.flushWorkspace?.();
    ctx.broadcastState?.(`cmd_${toolName}`, {
      actor,
      toolName,
      touchedNodeIds,
      revision: latest?.revision || 0,
    });
    return {
      ...resultPayload,
      revision: latest?.revision || 0,
      actor,
      touchedNodeIds,
    };
  };

  // =========================================================================
  // Tool Dispatch — 100% Real Executable Logic
  // =========================================================================
  switch (toolName) {
    // --- Project & Workspace ---
    case 'project_list': {
      if (typeof ctx.listProjects === 'function') {
        const listed = await ctx.listProjects();
        return { ok: true, ...listed, revision: state?.revision || 0 };
      }
      return {
        ok: true,
        activeProjectId: state?.project?.id || '',
        projects: state?.project
          ? [{ id: state.project.id, title: state.project.title, aspectRatio: state.project.aspectRatio, workspaceLens: state.project.workspaceLens || state.project.formatType }]
          : [],
        revision: state?.revision || 0,
      };
    }

    case 'project_create': {
      if (typeof ctx.createProject !== 'function') {
        return { ok: false, code: 'CALLBACK_MISSING', error: 'project_create 未挂载后端处理器 (ctx.createProject)' };
      }
      const lens = WORKSPACE_LENSES.includes(args.workspaceLens) ? args.workspaceLens : 'free_canvas';
      const defaults = LENS_DEFAULTS[lens];
      const useBlank = args.blank === true || (args.blank !== false && !args.templateId);
      const created = await ctx.createProject({
        title: String(args.title || '未命名创作项目').trim(),
        workspaceLens: lens,
        formatType: defaults.formatType,
        aspectRatio: args.aspectRatio || defaults.aspectRatio,
        blank: useBlank,
        templateId: useBlank ? undefined : args.templateId,
        targetEpisodes: args.targetEpisodes ?? defaults.targetEpisodes,
        tier: args.tier || defaults.tier,
        genre: args.genre || '',
        logline: args.logline || '',
        importedText: args.importedText || '',
      });
      const nextState = resolveState(ctx) || created?.state;
      if (nextState?.project) {
        nextState.project.workspaceLens = lens;
      }
      return commitMutation({
        ok: true,
        projectId: created?.projectId || nextState?.project?.id,
        title: nextState?.project?.title,
        workspaceLens: lens,
        aspectRatio: nextState?.project?.aspectRatio,
        blank: useBlank,
      });
    }

    case 'project_switch': {
      if (!args.projectId) {
        return { ok: false, code: 'INVALID_PARAMS', error: 'projectId 不能为空' };
      }
      if (typeof ctx.switchProject !== 'function') {
        return { ok: false, code: 'CALLBACK_MISSING', error: 'project_switch 未挂载后端处理器 (ctx.switchProject)' };
      }
      try {
        const next = await ctx.switchProject(String(args.projectId));
        return {
          ok: true,
          activeProjectId: next?.project?.id || String(args.projectId),
          title: next?.project?.title || '',
          workspaceLens: next?.project?.workspaceLens || next?.project?.formatType || 'short_drama',
          revision: Number(next?.revision || 0),
          actor,
        };
      } catch (err) {
        return { ok: false, code: 'NOT_FOUND', error: err?.message || `项目不存在: ${args.projectId}` };
      }
    }

    case 'workspace_overview': {
      return buildWorkspaceOverview(state, ep, { includeScript: Boolean(args.includeScript) });
    }

    // --- Infinite Canvas ---
    case 'canvas_get': {
      if (!ep) return { ok: false, code: 'NO_ACTIVE_EPISODE', error: '当前没有活跃工作单元/画布' };
      return {
        ok: true,
        revision: Number(state.revision || 0),
        mode: state.project?.mode || 'copilot',
        lens: state.project?.workspaceLens || state.project?.formatType || 'short_drama',
        episodeId: ep.id,
        episodeCode: ep.code,
        consistencyLock: ep.consistencyLock || null,
        nodes: (ep.canvasNodes || []).map(serializeNode),
        edges: (ep.canvasEdges || []).map((e) => ({
          id: e.id,
          from: e.from,
          to: e.to,
          sourceHandle: e.sourceHandle || 'out',
          targetHandle: e.targetHandle || 'in',
          label: e.label || '',
          kind: e.kind || 'sequence',
        })),
      };
    }

    case 'canvas_add_node': {
      if (!ep) return { ok: false, code: 'NO_ACTIVE_EPISODE', error: '当前没有活跃工作单元/画布' };
      ctx.pushUndo?.();
      if (!Array.isArray(ep.canvasNodes)) ep.canvasNodes = [];
      if (!Array.isArray(ep.canvasEdges)) ep.canvasEdges = [];

      const nodeType = String(args.type || 'image');
      const defaultModel =
        nodeType === 'video'
          ? state.providers?.defaultVideoModel || 'Seedance 2.6 Pro'
          : nodeType === 'audio'
            ? state.providers?.defaultTtsModel || 'MiniMax Speech-02'
            : nodeType === 'image'
              ? state.providers?.defaultImageModel || 'Nano Banana 3 / Edit'
              : '';
      const defaultMode =
        nodeType === 'video'
          ? 'image-to-video'
          : nodeType === 'audio'
            ? args.audioTrackKind || 'voiceover'
            : nodeType === 'image'
              ? 'text-to-image'
              : nodeType === 'editor'
                ? 'mp4_srt'
                : 'script_breakdown';

      const pos = computeNextNodePos(ep, nodeType, args.mode || defaultMode);
      const node = {
        id: `n_${nodeType}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
        type: nodeType,
        title: String(args.title || `${nodeType} 节点`),
        subtitle: String(
          args.subtitle ||
            (nodeType === 'video'
              ? `${args.durationSec || 4}s · ${args.mode || defaultMode}`
              : args.model || defaultModel || (actor === 'human' ? '新建节点' : `${actor} 创建`))
        ),
        x: Number.isFinite(Number(args.x)) ? Number(args.x) : pos.x,
        y: Number.isFinite(Number(args.y)) ? Number(args.y) : pos.y,
        refId: args.refId ?? null,
        ownership: actor === 'human' ? 'user_edited' : 'agent_draft',
        status: ['text', 'script', 'editor', 'stage3d', 'director'].includes(nodeType) ? 'done' : 'idle',
        data: {
          ...(args.data && typeof args.data === 'object' ? args.data : {}),
          prompt: String(args.prompt ?? args.data?.prompt ?? ''),
          model: String(args.model ?? args.data?.model ?? defaultModel),
          mode: String(args.mode ?? args.data?.mode ?? defaultMode),
          aspectRatio: String(args.aspectRatio ?? args.data?.aspectRatio ?? state.project?.aspectRatio ?? '16:9'),
          durationSec: Number(args.durationSec ?? args.data?.durationSec ?? 4),
          ...(args.voiceId ? { voiceId: String(args.voiceId) } : {}),
          ...(args.audioTrackKind ? { audioTrackKind: String(args.audioTrackKind) } : {}),
          takeHistory: Array.isArray(args.data?.takeHistory) ? args.data.takeHistory : [],
          activeTakeIndex: Number(args.data?.activeTakeIndex ?? 0),
        },
      };
      ep.canvasNodes.push(node);

      const addedEdges = [];
      if (args.connectFrom) {
        const src = findTargetNode(ep, args.connectFrom);
        if (src) {
          const edge = {
            id: `e_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
            from: src.id,
            to: node.id,
            sourceHandle: args.sourceHandle || 'out',
            targetHandle: args.targetHandle || (node.type === 'video' ? 'first_frame' : 'in'),
            kind: args.edgeKind || (node.type === 'audio' ? 'audio' : 'sequence'),
            label: args.edgeLabel || undefined,
          };
          ep.canvasEdges.push(edge);
          addedEdges.push(edge);
        }
      }
      if (args.connectTo) {
        const dst = findTargetNode(ep, args.connectTo);
        if (dst) {
          const edge = {
            id: `e_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
            from: node.id,
            to: dst.id,
            sourceHandle: args.sourceHandle || 'out',
            targetHandle: args.targetHandle || (dst.type === 'video' ? 'first_frame' : 'in'),
            kind: args.edgeKind || (node.type === 'audio' ? 'audio' : 'sequence'),
            label: args.edgeLabel || undefined,
          };
          ep.canvasEdges.push(edge);
          addedEdges.push(edge);
        }
      }

      return commitMutation(
        {
          ok: true,
          nodeId: node.id,
          node: serializeNode(node),
          edgesAdded: addedEdges.length,
          edges: addedEdges,
        },
        [node.id]
      );
    }

    case 'canvas_update_node': {
      if (!ep) return { ok: false, code: 'NO_ACTIVE_EPISODE', error: '当前没有活跃工作单元/画布' };
      const node = findTargetNode(ep, args.nodeId);
      if (!node) return { ok: false, code: 'NOT_FOUND', error: `未找到画布节点: ${args.nodeId}` };

      ctx.pushUndo?.();
      if (!node.data) node.data = {};
      if (args.title !== undefined) node.title = String(args.title);
      if (args.subtitle !== undefined) node.subtitle = String(args.subtitle);
      if (args.x !== undefined && Number.isFinite(Number(args.x))) node.x = Number(args.x);
      if (args.y !== undefined && Number.isFinite(Number(args.y))) node.y = Number(args.y);
      if (args.prompt !== undefined) node.data.prompt = String(args.prompt);
      if (args.model !== undefined) node.data.model = String(args.model);
      if (args.mode !== undefined) node.data.mode = String(args.mode);
      if (args.aspectRatio !== undefined) node.data.aspectRatio = String(args.aspectRatio);
      if (args.durationSec !== undefined && Number.isFinite(Number(args.durationSec))) {
        node.data.durationSec = Number(args.durationSec);
      }
      if (args.voiceId !== undefined) node.data.voiceId = String(args.voiceId);
      if (args.audioTrackKind !== undefined) node.data.audioTrackKind = String(args.audioTrackKind);
      if (args.previewUrl !== undefined) node.data.previewUrl = String(args.previewUrl);
      if (args.data && typeof args.data === 'object') {
        node.data = { ...node.data, ...args.data };
      }
      if (actor === 'human' && node.ownership === 'agent_draft') {
        node.ownership = 'user_edited';
      }

      return commitMutation(
        { ok: true, nodeId: node.id, node: serializeNode(node) },
        [node.id]
      );
    }

    case 'canvas_delete_node': {
      if (!ep) return { ok: false, code: 'NO_ACTIVE_EPISODE', error: '当前没有活跃工作单元/画布' };
      if (!Array.isArray(ep.canvasNodes)) ep.canvasNodes = [];
      if (!Array.isArray(ep.canvasEdges)) ep.canvasEdges = [];

      if (args.clearAll === true) {
        ctx.pushUndo?.();
        const lockedNodes = ep.canvasNodes.filter((n) => n.ownership === 'locked');
        const lockedIds = new Set(lockedNodes.map((n) => n.id));
        const deletedIds = ep.canvasNodes.filter((n) => !lockedIds.has(n.id)).map((n) => n.id);
        ep.canvasNodes = lockedNodes;
        const beforeEdges = ep.canvasEdges.length;
        ep.canvasEdges = ep.canvasEdges.filter((e) => lockedIds.has(e.from) && lockedIds.has(e.to));
        return commitMutation(
          {
            ok: true,
            cleared: true,
            deletedCount: deletedIds.length,
            deletedNodeIds: deletedIds,
            preservedLockedCount: lockedNodes.length,
            removedEdges: beforeEdges - ep.canvasEdges.length,
          },
          deletedIds
        );
      }

      if (!args.nodeId) {
        return { ok: false, code: 'INVALID_PARAMS', error: '请提供 nodeId 或设置 clearAll: true' };
      }
      const node = findTargetNode(ep, args.nodeId);
      if (!node) return { ok: false, code: 'NOT_FOUND', error: `未找到画布节点: ${args.nodeId}` };

      ctx.pushUndo?.();
      ep.canvasNodes = ep.canvasNodes.filter((n) => n.id !== node.id);
      const beforeEdges = ep.canvasEdges.length;
      ep.canvasEdges = ep.canvasEdges.filter((e) => e.from !== node.id && e.to !== node.id);

      return commitMutation(
        {
          ok: true,
          deletedNodeId: node.id,
          removedEdges: beforeEdges - ep.canvasEdges.length,
        },
        [node.id]
      );
    }

    case 'canvas_batch_build': {
      if (!ep) return { ok: false, code: 'NO_ACTIVE_EPISODE', error: '当前没有活跃工作单元/画布' };
      const specNodes = Array.isArray(args.nodes) ? args.nodes : [];
      if (specNodes.length === 0) {
        return { ok: false, code: 'INVALID_PARAMS', error: 'nodes 不能为空数组，请至少提供一个节点定义' };
      }
      const specEdges = Array.isArray(args.edges) ? args.edges : [];
      const shouldAutoLayout = args.autoLayout !== false;
      const shouldReplaceUnlocked = args.replaceUnlocked === true;

      ctx.pushUndo?.();
      if (!Array.isArray(ep.canvasNodes)) ep.canvasNodes = [];
      if (!Array.isArray(ep.canvasEdges)) ep.canvasEdges = [];

      let removedUnlockedCount = 0;
      let skippedLockedCount = 0;
      const touched = [];

      if (shouldReplaceUnlocked) {
        const lockedNodes = ep.canvasNodes.filter((n) => n.ownership === 'locked');
        const lockedIds = new Set(lockedNodes.map((n) => n.id));
        const unlockedNodes = ep.canvasNodes.filter((n) => !lockedIds.has(n.id));
        removedUnlockedCount = unlockedNodes.length;
        skippedLockedCount = lockedNodes.length;
        for (const u of unlockedNodes) touched.push(u.id);
        ep.canvasNodes = lockedNodes;
        ep.canvasEdges = ep.canvasEdges.filter((e) => lockedIds.has(e.from) && lockedIds.has(e.to));
      } else {
        skippedLockedCount = ep.canvasNodes.filter((n) => n.ownership === 'locked').length;
      }

      const validTypes = new Set([
        'text', 'script', 'director', 'stage3d', 'asset', 'shot',
        'image', 'video', 'audio', 'editor', 'custom_task', 'output',
      ]);
      const keyToNode = new Map();
      const createdNodes = [];
      const tsBase = Date.now().toString(36);

      specNodes.forEach((spec, idx) => {
        if (!spec || typeof spec !== 'object') return;
        const nodeType = validTypes.has(spec.type) ? spec.type : 'image';
        const key = String(spec.key || `node_${idx + 1}`).trim();
        const defaultModel =
          nodeType === 'video'
            ? state.providers?.defaultVideoModel || 'Seedance 2.6 Pro'
            : nodeType === 'audio'
              ? state.providers?.defaultTtsModel || 'MiniMax Speech-02'
              : nodeType === 'image'
                ? state.providers?.defaultImageModel || 'Nano Banana 3 / Edit'
                : '';
        const defaultMode =
          nodeType === 'video'
            ? 'image-to-video'
            : nodeType === 'audio'
              ? spec.audioTrackKind || 'voiceover'
              : nodeType === 'image'
                ? 'text-to-image'
                : nodeType === 'editor'
                  ? 'mp4_srt'
                  : 'script_breakdown';

        const pos = computeNextNodePos(ep, nodeType, spec.mode || defaultMode);
        const nodeId = `n_${nodeType}_${tsBase}_${idx}_${Math.random().toString(36).slice(2, 5)}`;
        const resolvedMode = String(spec.mode || defaultMode);
        const resolvedModel = String(spec.model || defaultModel);
        const resolvedDuration = Number.isFinite(Number(spec.durationSec)) ? Number(spec.durationSec) : 4;

        const node = {
          id: nodeId,
          type: nodeType,
          title: String(spec.title || `${nodeType} 节点 ${idx + 1}`),
          subtitle: String(
            spec.subtitle ||
              (nodeType === 'video'
                ? `${resolvedDuration}s · ${resolvedMode}`
                : nodeType === 'audio'
                  ? `${resolvedDuration}s · ${resolvedMode}`
                  : resolvedModel || (actor === 'human' ? '新建节点' : `${actor} 批量搭建`))
          ),
          x: Number.isFinite(Number(spec.x)) ? Number(spec.x) : pos.x,
          y: Number.isFinite(Number(spec.y)) ? Number(spec.y) : pos.y,
          refId: spec.refId ?? null,
          ownership: actor === 'human' ? 'user_edited' : 'agent_draft',
          status: ['text', 'script', 'editor', 'stage3d', 'director', 'output'].includes(nodeType) ? 'done' : 'idle',
          data: {
            prompt: String(spec.prompt ?? ''),
            model: resolvedModel,
            mode: resolvedMode,
            aspectRatio: String(spec.aspectRatio || state.project?.aspectRatio || '16:9'),
            durationSec: resolvedDuration,
            ...(spec.voiceId ? { voiceId: String(spec.voiceId) } : {}),
            ...(spec.audioTrackKind ? { audioTrackKind: String(spec.audioTrackKind) } : {}),
            takeHistory: [],
            activeTakeIndex: 0,
          },
        };

        ep.canvasNodes.push(node);
        keyToNode.set(key, node);
        createdNodes.push({ key, id: node.id, title: node.title, type: node.type });
        touched.push(node.id);
      });

      const createdEdges = [];
      specEdges.forEach((edgeSpec, idx) => {
        if (!edgeSpec || typeof edgeSpec !== 'object') return;
        const fromRef = String(edgeSpec.fromKey || edgeSpec.from || '').trim();
        const toRef = String(edgeSpec.toKey || edgeSpec.to || '').trim();
        if (!fromRef || !toRef) return;

        const srcNode = keyToNode.get(fromRef) || findTargetNode(ep, fromRef);
        const dstNode = keyToNode.get(toRef) || findTargetNode(ep, toRef);
        if (!srcNode || !dstNode || srcNode.id === dstNode.id) return;

        const inferredHandle =
          edgeSpec.targetHandle ||
          (dstNode.type === 'video' && (srcNode.type === 'image' || srcNode.type === 'stage3d')
            ? 'first_frame'
            : srcNode.type === 'audio' && (dstNode.type === 'editor' || dstNode.type === 'video')
              ? 'audio_in'
              : 'in');

        const dup = ep.canvasEdges.some(
          (e) => e.from === srcNode.id && e.to === dstNode.id && (e.targetHandle || 'in') === inferredHandle
        );
        if (dup) return;

        const edge = {
          id: `e_batch_${tsBase}_${idx}_${Math.random().toString(36).slice(2, 5)}`,
          from: srcNode.id,
          to: dstNode.id,
          sourceHandle: edgeSpec.sourceHandle || 'out',
          targetHandle: inferredHandle,
          kind:
            edgeSpec.kind ||
            (srcNode.type === 'audio'
              ? 'audio'
              : srcNode.type === 'asset' || (srcNode.type === 'image' && srcNode.data?.mode === 'character_turnaround')
                ? 'consistency'
                : 'sequence'),
          label: edgeSpec.label || undefined,
        };
        ep.canvasEdges.push(edge);
        createdEdges.push(edge);
      });

      if (shouldAutoLayout) {
        topologicalAutoLayout(ep, { skipLocked: true });
      }

      return commitMutation(
        {
          ok: true,
          createdNodes,
          createdEdgesCount: createdEdges.length,
          createdEdges,
          removedUnlockedCount,
          skippedLockedCount,
          totalNodes: ep.canvasNodes.length,
          totalEdges: ep.canvasEdges.length,
          autoLaidOut: shouldAutoLayout,
        },
        [...new Set(touched)]
      );
    }

    case 'canvas_connect': {
      if (!ep) return { ok: false, code: 'NO_ACTIVE_EPISODE', error: '当前没有活跃工作单元/画布' };
      const fromNode = findTargetNode(ep, args.fromNodeId);
      const toNode = findTargetNode(ep, args.toNodeId);
      if (!fromNode || !toNode) {
        return {
          ok: false,
          code: 'NOT_FOUND',
          error: `连线失败：找不到节点 (${args.fromNodeId} -> ${args.toNodeId})`,
        };
      }
      if (fromNode.id === toNode.id) {
        return { ok: false, code: 'INVALID_PARAMS', error: '禁止将节点连接到自身' };
      }
      if (!Array.isArray(ep.canvasEdges)) ep.canvasEdges = [];
      const targetHandle = args.targetHandle || (toNode.type === 'video' ? 'first_frame' : 'in');
      const existing = ep.canvasEdges.find(
        (e) => e.from === fromNode.id && e.to === toNode.id && (e.targetHandle || 'in') === targetHandle
      );
      if (existing) {
        return {
          ok: true,
          alreadyConnected: true,
          edgeId: existing.id,
          edge: existing,
          revision: Number(state.revision || 0),
          actor,
        };
      }
      ctx.pushUndo?.();
      const edge = {
        id: `e_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
        from: fromNode.id,
        to: toNode.id,
        sourceHandle: args.sourceHandle || 'out',
        targetHandle,
        kind: args.kind || (fromNode.type === 'audio' ? 'audio' : 'sequence'),
        label: args.label || undefined,
      };
      ep.canvasEdges.push(edge);
      return commitMutation(
        { ok: true, edgeId: edge.id, edge },
        [fromNode.id, toNode.id]
      );
    }

    case 'canvas_disconnect': {
      if (!ep) return { ok: false, code: 'NO_ACTIVE_EPISODE', error: '当前没有活跃工作单元/画布' };
      if (!Array.isArray(ep.canvasEdges)) ep.canvasEdges = [];
      const before = ep.canvasEdges.length;
      let removed = [];
      if (args.edgeId) {
        removed = ep.canvasEdges.filter((e) => e.id === args.edgeId);
        ep.canvasEdges = ep.canvasEdges.filter((e) => e.id !== args.edgeId);
      } else if (args.fromNodeId && args.toNodeId) {
        const matchFn = (e) =>
          e.from === args.fromNodeId &&
          e.to === args.toNodeId &&
          (!args.targetHandle || (e.targetHandle || '') === args.targetHandle);
        removed = ep.canvasEdges.filter(matchFn);
        ep.canvasEdges = ep.canvasEdges.filter((e) => !matchFn(e));
      } else {
        return { ok: false, code: 'INVALID_PARAMS', error: '请提供 edgeId，或同时提供 fromNodeId 与 toNodeId' };
      }

      if (removed.length === 0) {
        return { ok: false, code: 'NOT_FOUND', error: '未找到匹配的连线' };
      }
      ctx.pushUndo?.();
      const touched = [...new Set(removed.flatMap((e) => [e.from, e.to]))];
      return commitMutation(
        { ok: true, removedCount: before - ep.canvasEdges.length, removedEdgeIds: removed.map((e) => e.id) },
        touched
      );
    }

    case 'canvas_auto_layout': {
      if (!ep) return { ok: false, code: 'NO_ACTIVE_EPISODE', error: '当前没有活跃工作单元/画布' };
      ctx.pushUndo?.();
      let skippedLocked = [];
      if (actor === 'human' && typeof ctx.autoLayout === 'function') {
        ctx.autoLayout(ep);
      } else {
        skippedLocked = defaultAutoLayout(ep, { skipLocked: actor !== 'human' });
      }
      const touched = (ep.canvasNodes || [])
        .filter((n) => !skippedLocked.includes(n.id))
        .map((n) => n.id);
      return commitMutation(
        { ok: true, nodeCount: (ep.canvasNodes || []).length, skippedLocked },
        touched
      );
    }

    case 'canvas_run_node': {
      if (!ep) return { ok: false, code: 'NO_ACTIVE_EPISODE', error: '当前没有活跃工作单元/画布' };
      if (typeof ctx.executeMediaNode !== 'function') {
        return {
          ok: false,
          code: 'MEDIA_EXECUTOR_UNAVAILABLE',
          error: '多模态媒体执行网关未挂载 (ctx.executeMediaNode missing)，已拒绝假执行。',
        };
      }

      const runnableTypes = new Set(['image', 'video', 'audio', 'shot', 'custom_task', 'asset', 'text', 'script', 'director']);
      let targetNodes = [];
      const skippedLocked = [];

      const topoSortSubset = (subsetNodes) => {
        const subsetIds = new Set(subsetNodes.map((n) => n.id));
        const inDeg = new Map();
        const adj = new Map();
        for (const n of subsetNodes) {
          inDeg.set(n.id, 0);
          adj.set(n.id, []);
        }
        for (const e of ep.canvasEdges || []) {
          if (subsetIds.has(e.from) && subsetIds.has(e.to)) {
            adj.get(e.from).push(e.to);
            inDeg.set(e.to, (inDeg.get(e.to) || 0) + 1);
          }
        }
        const byId = new Map(subsetNodes.map((n) => [n.id, n]));
        const queue = subsetNodes.filter((n) => (inDeg.get(n.id) || 0) === 0);
        const ordered = [];
        const visited = new Set();
        while (queue.length > 0) {
          const cur = queue.shift();
          if (visited.has(cur.id)) continue;
          visited.add(cur.id);
          ordered.push(cur);
          for (const nextId of adj.get(cur.id) || []) {
            const d = (inDeg.get(nextId) || 1) - 1;
            inDeg.set(nextId, d);
            if (d <= 0 && !visited.has(nextId)) {
              const nextNode = byId.get(nextId);
              if (nextNode) queue.push(nextNode);
            }
          }
        }
        for (const n of subsetNodes) {
          if (!visited.has(n.id)) ordered.push(n);
        }
        return ordered;
      };

      if (args.downstreamOf) {
        const root = findTargetNode(ep, args.downstreamOf);
        if (!root) return { ok: false, code: 'NOT_FOUND', error: `未找到起始节点: ${args.downstreamOf}` };
        const byId = new Map((ep.canvasNodes || []).map((n) => [n.id, n]));
        const adj = new Map();
        for (const e of ep.canvasEdges || []) {
          if (!adj.has(e.from)) adj.set(e.from, []);
          adj.get(e.from).push(e.to);
        }
        const reachableIds = new Set();
        const bfs = [root.id];
        while (bfs.length > 0) {
          const curId = bfs.shift();
          if (reachableIds.has(curId)) continue;
          reachableIds.add(curId);
          for (const nxt of adj.get(curId) || []) {
            if (!reachableIds.has(nxt)) bfs.push(nxt);
          }
        }
        const rawSubset = [];
        for (const id of reachableIds) {
          const n = byId.get(id);
          if (!n || !runnableTypes.has(n.type)) continue;
          if (n.ownership === 'locked') {
            skippedLocked.push({ id: n.id, title: n.title });
            continue;
          }
          rawSubset.push(n);
        }
        targetNodes = topoSortSubset(rawSubset);
        if (targetNodes.length === 0) {
          return {
            ok: false,
            code: 'NO_RUNNABLE_NODES',
            skippedLocked,
            error: '该节点及下游分支没有可执行（非锁定）的节点。',
          };
        }
      } else if (args.groupId) {
        const rawSubset = [];
        for (const n of ep.canvasNodes || []) {
          if (n.groupId !== args.groupId || !runnableTypes.has(n.type)) continue;
          if (n.ownership === 'locked') {
            skippedLocked.push({ id: n.id, title: n.title });
            continue;
          }
          rawSubset.push(n);
        }
        targetNodes = topoSortSubset(rawSubset);
        if (targetNodes.length === 0) {
          return {
            ok: false,
            code: 'NO_RUNNABLE_NODES',
            skippedLocked,
            error: '该分组内没有可执行的（非锁定）节点。',
          };
        }
      } else if (args.runAll || !args.nodeId) {
        const rawSubset = [];
        for (const n of ep.canvasNodes || []) {
          if (!runnableTypes.has(n.type)) continue;
          if (n.ownership === 'locked') {
            skippedLocked.push({ id: n.id, title: n.title });
            continue;
          }
          rawSubset.push(n);
        }
        targetNodes = topoSortSubset(rawSubset);
        if (targetNodes.length === 0) {
          return {
            ok: false,
            code: 'NO_RUNNABLE_NODES',
            skippedLocked,
            error: skippedLocked.length
              ? '当前画布可执行节点均已锁定 (locked)，无未锁定节点可运行。'
              : '当前画布没有可运行的图像/视频/音频节点。',
          };
        }
      } else {
        const node = findTargetNode(ep, args.nodeId);
        if (!node) return { ok: false, code: 'NOT_FOUND', error: `未找到画布节点: ${args.nodeId}` };
        targetNodes = [node];
      }

      ctx.pushUndo?.();
      const outcomes = [];
      const touched = [];

      for (const node of targetNodes) {
        node.status = 'running';
        ctx.broadcastState?.('node_running', { actor, toolName, touchedNodeIds: [node.id] });

        let execRes;
        try {
          execRes = await ctx.executeMediaNode({
            node,
            episode: ep,
            project: state.project,
            workspaceDir: ctx.workspaceDir || state.project?.workspaceDir,
            workspacesBase: ctx.workspacesBase,
            idempotencyKey: args.idempotencyKey
              ? `${args.idempotencyKey}_${node.id}`
              : `${node.id}_${Date.now().toString(36)}`,
          });
        } catch (err) {
          execRes = { ok: false, error: err?.message || String(err) };
        }

        if (!execRes || !execRes.ok) {
          node.status = 'idle';
          outcomes.push({
            ok: false,
            nodeId: node.id,
            title: node.title,
            needsProviderConfig: Boolean(execRes?.needsProviderConfig),
            channel: execRes?.channel || node.type,
            error: execRes?.error || '模型执行失败',
          });
          continue;
        }

        if (!node.data) node.data = {};
        if (!Array.isArray(node.data.takeHistory)) node.data.takeHistory = [];
        const nextVer = node.data.takeHistory.length + 1;
        const previewUrl = execRes.previewUrl || execRes.fileUrl || execRes.mediaUrl || execRes.url || '';
        const modelName = execRes.model || node.data.model || 'BYOK Provider';
        const costUsd = Number(execRes.costUsd ?? 0);
        const take =
          execRes.take && typeof execRes.take === 'object'
            ? {
                id: execRes.take.id || `take_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
                label: execRes.take.label || `v${nextVer} · ${String(modelName).split(' ')[0]}`,
                previewUrl: execRes.take.previewUrl || previewUrl,
                ...(execRes.take.outputText ? { outputText: execRes.take.outputText } : {}),
                model: execRes.take.model || modelName,
                costUsd: Number(execRes.take.costUsd ?? costUsd),
                createdAt: execRes.take.createdAt || new Date().toISOString(),
              }
            : {
                id: execRes.takeId || `take_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
                label: execRes.label || `v${nextVer} · ${String(modelName).split(' ')[0]}`,
                previewUrl,
                ...(execRes.outputText ? { outputText: execRes.outputText } : {}),
                model: modelName,
                costUsd,
                createdAt: new Date().toISOString(),
              };
        node.data.takeHistory.push(take);
        node.data.activeTakeIndex = node.data.takeHistory.length - 1;
        if (previewUrl) node.data.previewUrl = previewUrl;
        if (typeof execRes.outputText === 'string' && execRes.outputText.trim()) {
          node.data.outputText = execRes.outputText;
        }
        if (Array.isArray(execRes.scriptShots) && execRes.scriptShots.length > 0) {
          node.data.scriptShots = execRes.scriptShots;
        }
        if (execRes.usedModel || execRes.model) {
          node.data.lastModel = execRes.usedModel || execRes.model;
        }
        if (execRes.fileUrl || (node.type === 'audio' && previewUrl)) {
          node.data.fileUrl = execRes.fileUrl || previewUrl;
        }
        node.status = 'done';

        // Sync linked shot if any (respecting shot lock!)
        if (node.refId) {
          const linkedShot = (ep.shots || []).find((s) => s.id === node.refId);
          if (linkedShot && linkedShot.ownership !== 'locked' && previewUrl) {
            const resolvedMediaType = execRes.mediaType || (node.type === 'video' ? 'video' : 'image');
            linkedShot.previewUrl = previewUrl;
            linkedShot.mediaType = resolvedMediaType;
            linkedShot.updatedAt = new Date().toISOString();
            if (linkedShot.directorDeck && typeof linkedShot.directorDeck === 'object') {
              if (!Array.isArray(linkedShot.directorDeck.takes)) linkedShot.directorDeck.takes = [];
              const nextTakeVer = linkedShot.directorDeck.takes.length + 1;
              const shotTakeId = take.id || `take_${Date.now().toString(36)}`;
              linkedShot.directorDeck.takes.push({
                id: shotTakeId,
                version: nextTakeVer,
                label: `V${nextTakeVer}`,
                previewUrl,
                mediaType: resolvedMediaType,
                model: modelName,
                kind: resolvedMediaType === 'video' ? 'video' : 'image',
                createdAt: take.createdAt || new Date().toISOString(),
                selected: true,
              });
              linkedShot.directorDeck.activeTakeId = shotTakeId;
            }
          }
        }

        // Record real completed job entry
        if (!Array.isArray(state.jobs)) state.jobs = [];
        const nowIso = new Date().toISOString();
        state.jobs.unshift({
          id: execRes.jobId || `job_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
          title: `${node.title} (v${nextVer})`,
          kind: node.type === 'image' ? 'image' : node.type === 'audio' ? 'audio' : 'video',
          origin: actor,
          shotId: node.refId || null,
          nodeId: node.id,
          model: modelName,
          status: 'done',
          progress: 100,
          costUsd,
          detail: execRes.detail || `${modelName} 真实生成完成 · 已落盘 ${previewUrl}`,
          createdAt: nowIso,
          updatedAt: nowIso,
        });

        touched.push(node.id);
        outcomes.push({
          ok: true,
          nodeId: node.id,
          title: node.title,
          take,
          previewUrl,
          fileUrl: execRes.fileUrl || previewUrl,
          model: modelName,
          costUsd,
          idempotentHit: Boolean(execRes.idempotentHit || execRes.reusedReceipt),
        });
      }

      const succeeded = outcomes.filter((o) => o.ok);
      const failed = outcomes.filter((o) => !o.ok);

      if (succeeded.length === 0) {
        ctx.flushWorkspace?.();
        ctx.broadcastState?.('node_run_failed', { actor, toolName, touchedNodeIds: targetNodes.map((n) => n.id) });
        const firstErr = failed[0] || {};
        return {
          ok: false,
          code: firstErr.needsProviderConfig ? 'PROVIDER_UNCONFIGURED' : 'EXECUTION_FAILED',
          needsProviderConfig: Boolean(firstErr.needsProviderConfig),
          channel: firstErr.channel,
          error: firstErr.error || '节点执行失败',
          outcomes,
          skippedLocked,
          revision: Number(state.revision || 0),
          actor,
        };
      }

      return commitMutation(
        {
          ok: true,
          succeededCount: succeeded.length,
          failedCount: failed.length,
          outcomes,
          skippedLocked,
        },
        touched
      );
    }

    case 'canvas_select_take': {
      if (!ep) return { ok: false, code: 'NO_ACTIVE_EPISODE', error: '当前没有活跃工作单元/画布' };
      const node = findTargetNode(ep, args.nodeId);
      if (!node) return { ok: false, code: 'NOT_FOUND', error: `未找到画布节点: ${args.nodeId}` };
      const takes = Array.isArray(node.data?.takeHistory) ? node.data.takeHistory : [];
      if (takes.length === 0) {
        return { ok: false, code: 'NO_TAKES', error: `节点「${node.title}」当前没有可选的 Take 版本历史` };
      }

      let idx = -1;
      if (args.takeId) {
        idx = takes.findIndex((t) => t.id === args.takeId);
      } else if (args.takeIndex !== undefined) {
        idx = Number(args.takeIndex);
      }
      if (!Number.isInteger(idx) || idx < 0 || idx >= takes.length) {
        return {
          ok: false,
          code: 'INVALID_PARAMS',
          error: `无效的 Take 索引/ID，有效范围 0..${takes.length - 1}`,
        };
      }

      ctx.pushUndo?.();
      node.data.activeTakeIndex = idx;
      if (takes[idx]?.previewUrl) {
        node.data.previewUrl = takes[idx].previewUrl;
      }
      return commitMutation(
        {
          ok: true,
          nodeId: node.id,
          activeTakeIndex: idx,
          activeTake: takes[idx],
          previewUrl: node.data.previewUrl || null,
        },
        [node.id]
      );
    }

    case 'canvas_spawn_ab': {
      if (!ep) return { ok: false, code: 'NO_ACTIVE_EPISODE', error: '当前没有活跃工作单元/画布' };
      const src = findTargetNode(ep, args.sourceNodeId);
      if (!src) return { ok: false, code: 'NOT_FOUND', error: `未找到源节点: ${args.sourceNodeId}` };

      ctx.pushUndo?.();
      if (!Array.isArray(ep.canvasNodes)) ep.canvasNodes = [];
      if (!Array.isArray(ep.canvasEdges)) ep.canvasEdges = [];

      const branchType = ['image', 'video', 'audio'].includes(args.nodeType) ? args.nodeType : 'video';
      const modelA = String(args.modelA || (branchType === 'image' ? 'Nano Banana 3 / Edit' : 'MiniMax H3 Developer'));
      const modelB = String(args.modelB || (branchType === 'image' ? 'Seedream 5.0' : 'Seedance 2.6 Pro'));
      const ts = Date.now().toString(36);
      const idA = `n_ab_a_${ts}`;
      const idB = `n_ab_b_${ts}`;
      const baseX = (src.x || 400) + 380;
      const baseY = Math.max(40, (src.y || 120) - 80);
      const basePrompt = src.data?.prompt || src.subtitle || '';
      const mode = branchType === 'video' ? 'image-to-video' : branchType === 'audio' ? 'voiceover' : 'multi_ref_i2i';

      const nodeA = {
        id: idA,
        type: branchType,
        title: `A 组对比 · ${modelA}`,
        subtitle: `${mode} · 待执行`,
        x: baseX,
        y: baseY,
        refId: src.refId || null,
        ownership: actor === 'human' ? 'user_edited' : 'agent_draft',
        status: 'idle',
        data: {
          model: modelA,
          mode,
          aspectRatio: src.data?.aspectRatio || state.project?.aspectRatio || '16:9',
          durationSec: src.data?.durationSec || 4,
          prompt: String(args.promptA ?? basePrompt),
          activeTakeIndex: 0,
          takeHistory: [],
        },
      };
      const nodeB = {
        id: idB,
        type: branchType,
        title: `B 组对比 · ${modelB}`,
        subtitle: `${mode} · 待执行`,
        x: baseX,
        y: baseY + 320,
        refId: src.refId || null,
        ownership: actor === 'human' ? 'user_edited' : 'agent_draft',
        status: 'idle',
        data: {
          model: modelB,
          mode,
          aspectRatio: src.data?.aspectRatio || state.project?.aspectRatio || '16:9',
          durationSec: src.data?.durationSec || 4,
          prompt: String(args.promptB ?? basePrompt),
          activeTakeIndex: 0,
          takeHistory: [],
        },
      };
      ep.canvasNodes.push(nodeA, nodeB);
      ep.canvasEdges.push(
        {
          id: `e_ab_a_${ts}`,
          from: src.id,
          to: idA,
          sourceHandle: 'out',
          targetHandle: branchType === 'video' ? 'first_frame' : 'in',
          kind: 'task',
          label: `A 组 · ${modelA}`,
        },
        {
          id: `e_ab_b_${ts}`,
          from: src.id,
          to: idB,
          sourceHandle: 'out',
          targetHandle: branchType === 'video' ? 'first_frame' : 'in',
          kind: 'consistency',
          label: `B 组 · ${modelB}`,
        }
      );

      return commitMutation(
        {
          ok: true,
          sourceNodeId: src.id,
          nodeA: serializeNode(nodeA),
          nodeB: serializeNode(nodeB),
        },
        [idA, idB]
      );
    }

    case 'canvas_set_lock': {
      const entityType = args.entityType || 'node';
      const locked = Boolean(args.locked);
      const nextOwnership = locked ? 'locked' : 'user_edited';
      let target = null;
      const touched = [];

      if (entityType === 'node') {
        target = findTargetNode(ep, args.entityId);
        if (!target) return { ok: false, code: 'NOT_FOUND', error: `未找到画布节点: ${args.entityId}` };
        ctx.pushUndo?.();
        target.ownership = nextOwnership;
        touched.push(target.id);
        if (target.refId) {
          const linkedShot = (ep?.shots || []).find((s) => s.id === target.refId);
          if (linkedShot) linkedShot.ownership = nextOwnership;
        }
      } else if (entityType === 'shot') {
        target = findTargetShot(ep, args.entityId);
        if (!target) return { ok: false, code: 'NOT_FOUND', error: `未找到分镜: ${args.entityId}` };
        ctx.pushUndo?.();
        target.ownership = nextOwnership;
        const linkedNode = (ep?.canvasNodes || []).find((n) => n.refId === target.id);
        if (linkedNode) {
          linkedNode.ownership = nextOwnership;
          touched.push(linkedNode.id);
        }
      } else if (entityType === 'asset') {
        target = findTargetAsset(state, args.entityId);
        if (!target) return { ok: false, code: 'NOT_FOUND', error: `未找到资产: ${args.entityId}` };
        ctx.pushUndo?.();
        target.ownership = nextOwnership;
      } else {
        return { ok: false, code: 'INVALID_PARAMS', error: `不支持的 entityType: ${entityType}` };
      }

      return commitMutation(
        {
          ok: true,
          entityType,
          entityId: target.id,
          ownership: nextOwnership,
          locked,
        },
        touched
      );
    }

    case 'canvas_set_consistency_lock': {
      if (!ep) return { ok: false, code: 'NO_ACTIVE_EPISODE', error: '当前没有活跃工作单元/画布' };
      ctx.pushUndo?.();
      const prev = ep.consistencyLock || { locked: false, characterIds: [], sceneIds: [], stylePrompt: '' };
      ep.consistencyLock = {
        locked: args.locked !== undefined ? Boolean(args.locked) : prev.locked,
        characterIds: Array.isArray(args.characterIds) ? args.characterIds.map(String) : prev.characterIds,
        sceneIds: Array.isArray(args.sceneIds) ? args.sceneIds.map(String) : prev.sceneIds,
        stylePrompt: args.stylePrompt !== undefined ? String(args.stylePrompt) : prev.stylePrompt,
      };
      return commitMutation({ ok: true, consistencyLock: ep.consistencyLock });
    }

    // --- Assets & Content ---
    case 'asset_list': {
      const all = Array.isArray(state.assets) ? state.assets : [];
      const filtered = args.kind ? all.filter((a) => a.kind === args.kind) : all;
      return { ok: true, count: filtered.length, assets: filtered, revision: Number(state.revision || 0) };
    }

    case 'asset_upsert': {
      if (!Array.isArray(state.assets)) state.assets = [];
      const kind = String(args.kind || 'character');
      const name = String(args.name || '').trim();
      if (!name) return { ok: false, code: 'INVALID_PARAMS', error: '资产名称 name 不能为空' };

      const existing = findTargetAsset(state, args.id, name, kind);
      ctx.pushUndo?.();

      if (existing) {
        if (args.role !== undefined) existing.role = String(args.role);
        if (args.summary !== undefined) existing.summary = String(args.summary);
        if (args.visualAnchor !== undefined) existing.visualAnchor = String(args.visualAnchor);
        if (args.turnaroundSpec !== undefined) existing.turnaroundSpec = String(args.turnaroundSpec);
        if (Array.isArray(args.outfits)) existing.outfits = args.outfits.map(String);
        if (Array.isArray(args.episodeStates)) existing.episodeStates = args.episodeStates;
        if (args.voiceProfile !== undefined) existing.voiceProfile = String(args.voiceProfile);
        if (args.previewUrl !== undefined) existing.previewUrl = String(args.previewUrl);
        if (actor === 'human' && existing.ownership === 'agent_draft') existing.ownership = 'user_edited';
        return commitMutation({ ok: true, action: 'updated', assetId: existing.id, asset: existing });
      }

      const newAsset = {
        id: args.id || `asset_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
        kind,
        name,
        role: String(args.role || (kind === 'character' ? '核心角色' : kind === 'scene' ? '主场景' : '关键资产')),
        summary: String(args.summary || ''),
        visualAnchor: String(args.visualAnchor || ''),
        turnaroundSpec: String(args.turnaroundSpec || '正/侧/背三视图基准描述'),
        outfits: Array.isArray(args.outfits) && args.outfits.length ? args.outfits.map(String) : ['默认主装'],
        episodeStates: Array.isArray(args.episodeStates) ? args.episodeStates : [],
        consistencySeed: args.consistencySeed || `SEED-${Math.floor(10000 + Math.random() * 89999)}`,
        voiceProfile: String(args.voiceProfile || ''),
        ownership: actor === 'human' ? 'user_edited' : 'agent_draft',
        previewUrl: String(args.previewUrl || ''),
      };
      state.assets.push(newAsset);
      return commitMutation({ ok: true, action: 'created', assetId: newAsset.id, asset: newAsset });
    }

    case 'asset_delete': {
      if (!args.assetId) return { ok: false, code: 'INVALID_PARAMS', error: 'assetId 不能为空' };
      const existing = findTargetAsset(state, args.assetId);
      if (!existing) return { ok: false, code: 'NOT_FOUND', error: `未找到资产: ${args.assetId}` };
      ctx.pushUndo?.();
      state.assets = (state.assets || []).filter((a) => a.id !== existing.id);
      return commitMutation({ ok: true, deletedAssetId: existing.id, name: existing.name });
    }

    case 'bible_update': {
      ctx.pushUndo?.();
      if (!state.bible) state.bible = {};
      const updated = [];
      const bibleFields = [
        'logline',
        'targetAudience',
        'episodePlanCount',
        'targetRuntimeSec',
        'worldBible',
        'visualBible',
        'complianceNotes',
        'commercialSpec',
        'colorPalette',
        'distributionChannels',
        'relationships',
        'beats',
      ];
      for (const f of bibleFields) {
        if (args[f] !== undefined) {
          state.bible[f] = args[f];
          updated.push(f);
        }
      }
      if (args.visualBible !== undefined) state.project.styleBible = String(args.visualBible);
      if (args.genre !== undefined) {
        state.project.genre = String(args.genre);
        updated.push('genre');
      }
      if (args.title !== undefined) {
        state.project.title = String(args.title);
        updated.push('title');
      }
      if (args.subtitle !== undefined) {
        state.project.subtitle = String(args.subtitle);
        updated.push('subtitle');
      }
      if (args.aspectRatio !== undefined) {
        state.project.aspectRatio = String(args.aspectRatio);
        updated.push('aspectRatio');
      }
      return commitMutation({ ok: true, updatedFields: updated, bible: state.bible });
    }

    case 'script_update': {
      if (!ep) return { ok: false, code: 'NO_ACTIVE_EPISODE', error: '当前没有活跃工作单元/剧集' };
      ctx.pushUndo?.();
      ep.scriptMd = String(args.scriptMd ?? '');
      if (args.title !== undefined) ep.title = String(args.title);
      if (args.logline !== undefined) ep.logline = String(args.logline);
      let scenes = ep.breakdown || [];
      if (args.syncBreakdown !== false) {
        scenes = extractBreakdownFromScript(ep, state);
      }
      return commitMutation({
        ok: true,
        episodeId: ep.id,
        episodeCode: ep.code,
        scriptLength: ep.scriptMd.length,
        sceneCount: scenes.length,
      });
    }

    case 'shot_upsert': {
      if (!ep) return { ok: false, code: 'NO_ACTIVE_EPISODE', error: '当前没有活跃工作单元/剧集' };
      if (!Array.isArray(ep.shots)) ep.shots = [];
      const existing = findTargetShot(ep, args.shotId, args.code);
      ctx.pushUndo?.();

      if (existing) {
        const updatable = [
          'code', 'scene', 'title', 'transition', 'framing', 'cameraMove',
          'speaker', 'dialogue', 'visualPrompt', 'videoPrompt', 'audioNote',
          'model', 'notes', 'qcStatus', 'previewUrl', 'mediaType',
        ];
        for (const k of updatable) {
          if (args[k] !== undefined) existing[k] = String(args[k]);
        }
        if (args.durationSec !== undefined && Number.isFinite(Number(args.durationSec))) {
          existing.durationSec = Number(args.durationSec);
        }
        if (args.lipSync !== undefined) existing.lipSync = Boolean(args.lipSync);
        if (Array.isArray(args.castIds)) existing.castIds = args.castIds.map(String);
        if (actor === 'human' && existing.ownership === 'agent_draft') {
          existing.ownership = 'user_edited';
        }
        existing.updatedAt = new Date().toISOString();

        const touched = [];
        const linkedNode = (ep.canvasNodes || []).find((n) => n.refId === existing.id);
        if (linkedNode && linkedNode.ownership !== 'locked') {
          linkedNode.title = `${existing.code} ${existing.title}`;
          linkedNode.subtitle = `${existing.durationSec}s · ${existing.cameraMove}`;
          if (!linkedNode.data) linkedNode.data = {};
          linkedNode.data.prompt = existing.visualPrompt || existing.videoPrompt || linkedNode.data.prompt;
          linkedNode.data.model = existing.model;
          linkedNode.data.durationSec = existing.durationSec;
          touched.push(linkedNode.id);
        }
        return commitMutation({ ok: true, action: 'updated', shotId: existing.id, shot: existing }, touched);
      }

      const epNum = String(ep.code || 'EP01').replace(/^EP/i, '') || '01';
      const seq = String(ep.shots.length + 1).padStart(2, '0');
      const shot = {
        id: args.shotId || `shot_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
        code: String(args.code || `S${epNum}·${seq}`),
        scene: String(args.scene || `${ep.code} 场次`),
        title: String(args.title || `镜头 ${seq}`),
        durationSec: Number(args.durationSec || 3.5),
        transition: args.transition || 'cut',
        framing: String(args.framing || '中近景'),
        cameraMove: String(args.cameraMove || '缓慢前推 Dolly In'),
        speaker: String(args.speaker || ''),
        dialogue: String(args.dialogue || ''),
        visualPrompt: String(args.visualPrompt || ''),
        videoPrompt: String(args.videoPrompt || ''),
        audioNote: String(args.audioNote || '自然环境音'),
        model: String(args.model || state.providers?.defaultVideoModel || 'Seedance 2.6 Pro'),
        castIds: Array.isArray(args.castIds) ? args.castIds.map(String) : [],
        ownership: actor === 'human' ? 'user_edited' : 'agent_draft',
        previewUrl: String(args.previewUrl || ''),
        mediaType: String(args.mediaType || 'image'),
        updatedAt: new Date().toISOString(),
        notes: String(args.notes || ''),
        qcStatus: args.qcStatus || 'pending',
        lipSync: Boolean(args.lipSync),
      };
      ep.shots.push(shot);

      const touched = [];
      if (args.addToCanvas === true) {
        if (!Array.isArray(ep.canvasNodes)) ep.canvasNodes = [];
        const pos = computeNextNodePos(ep, 'shot');
        const shotNode = {
          id: `node_${shot.id}`,
          type: 'shot',
          title: `${shot.code} ${shot.title}`,
          subtitle: `${shot.durationSec}s · ${shot.cameraMove}`,
          x: pos.x,
          y: pos.y,
          refId: shot.id,
          ownership: shot.ownership,
          status: 'idle',
          data: {
            prompt: shot.visualPrompt || shot.videoPrompt,
            model: shot.model,
            durationSec: shot.durationSec,
            takeHistory: [],
            activeTakeIndex: 0,
          },
        };
        ep.canvasNodes.push(shotNode);
        touched.push(shotNode.id);
      }

      return commitMutation({ ok: true, action: 'created', shotId: shot.id, shot }, touched);
    }

    case 'shot_delete': {
      if (!ep) return { ok: false, code: 'NO_ACTIVE_EPISODE', error: '当前没有活跃工作单元/剧集' };
      const shot = findTargetShot(ep, args.shotId);
      if (!shot) return { ok: false, code: 'NOT_FOUND', error: `未找到分镜: ${args.shotId}` };
      ctx.pushUndo?.();
      ep.shots = (ep.shots || []).filter((s) => s.id !== shot.id);
      const removedNodes = (ep.canvasNodes || []).filter((n) => n.refId === shot.id).map((n) => n.id);
      ep.canvasNodes = (ep.canvasNodes || []).filter((n) => n.refId !== shot.id);
      ep.canvasEdges = (ep.canvasEdges || []).filter((e) => !removedNodes.includes(e.from) && !removedNodes.includes(e.to));
      return commitMutation({ ok: true, deletedShotId: shot.id, removedNodes }, removedNodes);
    }

    case 'storyboard_compose_shot_group': {
      if (!ep) return { ok: false, code: 'NO_ACTIVE_EPISODE', error: '当前没有活跃工作单元/剧集' };
      if (!Array.isArray(ep.shots)) ep.shots = [];
      const assets = Array.isArray(state.assets) ? state.assets : [];
      const existing = findTargetShot(ep, args.shotId, args.code);
      ctx.pushUndo?.();

      const nowIso = new Date().toISOString();
      let shot = existing;
      let action = 'updated';

      if (!shot) {
        action = 'created';
        const epNum = String(ep.code || 'EP01').replace(/^EP/i, '') || '01';
        const seq = String(ep.shots.length + 1).padStart(2, '0');
        shot = {
          id: args.shotId || `shot_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
          code: String(args.code || `S${epNum}·${seq}`),
          scene: String(args.scene || `${ep.code} 场次`),
          title: String(args.title || `镜头组 ${seq}`),
          durationSec: 3.5,
          transition: args.transition || 'cut',
          framing: '中近景',
          cameraMove: '缓慢前推 Dolly In',
          speaker: '',
          dialogue: '',
          visualPrompt: '',
          videoPrompt: '',
          audioNote: String(args.audioNote || '自然环境音'),
          model: String(args.model || state.providers?.defaultVideoModel || 'Seedance 2.6 Pro'),
          castIds: [],
          ownership: actor === 'human' ? 'user_edited' : 'agent_draft',
          previewUrl: String(args.previewUrl || ''),
          mediaType: String(args.mediaType || 'image'),
          updatedAt: nowIso,
          notes: String(args.notes || ''),
          qcStatus: 'pending',
          lipSync: false,
        };
        ep.shots.push(shot);
      } else {
        if (args.code !== undefined) shot.code = String(args.code);
        if (args.scene !== undefined) shot.scene = String(args.scene);
        if (args.title !== undefined) shot.title = String(args.title);
        if (args.model !== undefined) shot.model = String(args.model);
        if (args.audioNote !== undefined) shot.audioNote = String(args.audioNote);
        if (args.transition !== undefined) shot.transition = String(args.transition);
        if (args.notes !== undefined) shot.notes = String(args.notes);
        if (args.previewUrl !== undefined) shot.previewUrl = String(args.previewUrl);
        if (args.mediaType !== undefined) shot.mediaType = String(args.mediaType);
        if (actor === 'human' && shot.ownership === 'agent_draft') {
          shot.ownership = 'user_edited';
        }
      }

      // Merge incoming directorDeck patches with existing normalized deck
      const baseDeck = normalizeShotDirectorDeck(shot, assets, ep.shots);
      const rawBlockingInput = args.blocking ?? args.openingBlocking;
      let mergedBlocking = baseDeck.blocking;
      if (rawBlockingInput && typeof rawBlockingInput === 'object') {
        const nextMarkers = Array.isArray(rawBlockingInput.markers)
          ? rawBlockingInput.markers
          : baseDeck.blocking.markers;
        const nextCamera = rawBlockingInput.camera
          ? { ...baseDeck.blocking.camera, ...rawBlockingInput.camera }
          : baseDeck.blocking.camera;
        const nextProse =
          rawBlockingInput.prose !== undefined
            ? String(rawBlockingInput.prose)
            : nextMarkers.length > 0
              ? compileBlockingProseFromMarkers(nextMarkers, nextCamera)
              : baseDeck.blocking.prose;
        mergedBlocking = {
          ...baseDeck.blocking,
          ...rawBlockingInput,
          markers: nextMarkers,
          camera: nextCamera,
          prose: nextProse,
        };
      }

      shot.directorDeck = {
        ...baseDeck,
        ...(args.stylePreset !== undefined ? { stylePreset: String(args.stylePreset) } : {}),
        ...(args.continuityMode !== undefined ? { continuityMode: String(args.continuityMode) } : {}),
        ...(Array.isArray(args.ingredients) ? { ingredients: args.ingredients } : {}),
        blocking: mergedBlocking,
        ...(Array.isArray(args.subCuts) ? { subCuts: args.subCuts } : {}),
        ...(Array.isArray(args.takes) ? { takes: args.takes } : {}),
      };

      // Normalize idempotently
      shot.directorDeck = normalizeShotDirectorDeck(shot, assets, ep.shots);

      // Auto-bind ingredients from text when requested or when ingredients were not manually supplied
      const shouldAutoBind =
        args.autoBind === true || (args.autoBind !== false && !Array.isArray(args.ingredients));
      if (shouldAutoBind) {
        const bound = autoBindIngredientsFromText(shot, assets);
        shot.directorDeck.ingredients = bound.ingredients;
      }

      // Resolve previous shot & compile multimodal payload
      const shotIdx = ep.shots.findIndex((s) => s.id === shot.id);
      const prevShot = shotIdx > 0 ? ep.shots[shotIdx - 1] : null;
      const compiledPayload = compileShotMultimodalPayload(shot, assets, prevShot);

      // Sync flat legacy shot fields cleanly from structured deck & compiled payload
      shot.durationSec = compiledPayload.totalDurationSec;
      shot.videoPrompt = compiledPayload.compiledPrompt;
      if (args.visualPrompt !== undefined) {
        shot.visualPrompt = String(args.visualPrompt);
      } else if (!shot.visualPrompt || action === 'created') {
        const firstAction = shot.directorDeck.subCuts[0]?.actionPrompt || shot.title;
        const blockingLead =
          shot.directorDeck.blocking?.enabled && shot.directorDeck.blocking?.prose
            ? `${shot.directorDeck.blocking.prose} `
            : '';
        shot.visualPrompt = `${blockingLead}${firstAction}（${shot.directorDeck.stylePreset}）`.trim();
      }

      const firstCut = shot.directorDeck.subCuts[0];
      if (firstCut) {
        if (firstCut.framing) shot.framing = firstCut.framing;
        if (firstCut.cameraMove) shot.cameraMove = firstCut.cameraMove;
      }

      const dialogueCuts = shot.directorDeck.subCuts.filter((c) => c.dialogueText);
      if (dialogueCuts.length > 0) {
        shot.speaker = dialogueCuts[0].dialogueSpeaker || shot.speaker || '';
        shot.dialogue = dialogueCuts
          .map((c) =>
            dialogueCuts.length > 1 && c.dialogueSpeaker
              ? `${c.dialogueSpeaker}：${c.dialogueText}`
              : c.dialogueText
          )
          .join(' / ');
      }

      const boundCharAssetIds = shot.directorDeck.ingredients
        .filter((i) => i.kind === 'character' && i.assetId)
        .map((i) => i.assetId);
      if (boundCharAssetIds.length > 0) {
        shot.castIds = [...new Set(boundCharAssetIds)];
      }
      shot.lipSync =
        args.lipSync !== undefined
          ? Boolean(args.lipSync)
          : shot.directorDeck.ingredients.some((i) => i.onScreen && i.speaking);
      shot.updatedAt = nowIso;

      let canvasSync = null;
      let touched = [];
      if (args.syncToCanvas !== false) {
        canvasSync = syncShotGroupToCanvas(ep, shot, assets);
        touched = canvasSync.touchedNodeIds;
      }

      return commitMutation(
        {
          ok: true,
          action,
          shotId: shot.id,
          shot,
          compiledPayload,
          ...(canvasSync ? { canvasSync } : {}),
        },
        touched
      );
    }

    case 'storyboard_auto_bind_assets': {
      if (!ep) return { ok: false, code: 'NO_ACTIVE_EPISODE', error: '当前没有活跃工作单元/剧集' };
      if (!Array.isArray(ep.shots)) ep.shots = [];
      const assets = Array.isArray(state.assets) ? state.assets : [];
      const singleTargetMode = Boolean(args.shotId || args.code);

      let targets = [];
      const skippedLocked = [];

      if (singleTargetMode) {
        const shot = findTargetShot(ep, args.shotId, args.code);
        if (!shot) {
          return {
            ok: false,
            code: 'NOT_FOUND',
            error: `未找到分镜: ${args.shotId || args.code}`,
          };
        }
        targets = [shot];
      } else {
        for (const s of ep.shots) {
          if (s.ownership === 'locked') {
            skippedLocked.push({ id: s.id, code: s.code, title: s.title });
            continue;
          }
          targets.push(s);
        }
        if (targets.length === 0) {
          return {
            ok: true,
            scope: 'episode',
            updatedCount: 0,
            skippedLocked,
            results: [],
            ingredients: [],
            quotas: { images: 0, maxImages: 16, videos: 0, maxVideos: 6, audios: 0, maxAudios: 6 },
            revision: Number(state.revision || 0),
            actor,
          };
        }
      }

      ctx.pushUndo?.();
      const nowIso = new Date().toISOString();
      const results = [];
      const touched = [];

      for (const shot of targets) {
        const shotIdx = ep.shots.findIndex((s) => s.id === shot.id);
        const prevShot = shotIdx > 0 ? ep.shots[shotIdx - 1] : null;
        shot.directorDeck = normalizeShotDirectorDeck(shot, assets, ep.shots);
        const bindRes = autoBindIngredientsFromText(shot, assets);
        shot.directorDeck.ingredients = bindRes.ingredients;

        const boundCharIds = bindRes.ingredients
          .filter((i) => i.kind === 'character' && i.assetId)
          .map((i) => i.assetId);
        if (boundCharIds.length > 0) {
          shot.castIds = [...new Set(boundCharIds)];
        }
        shot.lipSync = bindRes.ingredients.some((i) => i.onScreen && i.speaking);

        const compiledPayload = compileShotMultimodalPayload(shot, assets, prevShot);
        if (compiledPayload.compiledPrompt) {
          shot.videoPrompt = compiledPayload.compiledPrompt;
        }
        shot.updatedAt = nowIso;

        if (args.syncToCanvas === true) {
          const syncRes = syncShotGroupToCanvas(ep, shot, assets);
          touched.push(...syncRes.touchedNodeIds);
        }

        results.push({
          shotId: shot.id,
          code: shot.code,
          title: shot.title,
          ingredients: bindRes.ingredients,
          addedIds: bindRes.addedIds,
          matchedAssetIds: bindRes.matchedAssetIds,
          mentions: bindRes.mentions,
          speakers: bindRes.speakers,
          quotas: compiledPayload.quotas,
        });
      }

      if (singleTargetMode) {
        const one = results[0];
        return commitMutation(
          {
            ok: true,
            scope: 'shot',
            shotId: one.shotId,
            code: one.code,
            ingredients: one.ingredients,
            quotas: one.quotas,
            addedIds: one.addedIds,
            matchedAssetIds: one.matchedAssetIds,
            mentions: one.mentions,
            speakers: one.speakers,
          },
          [...new Set(touched)]
        );
      }

      // Episode-wide aggregate summary
      const seenIng = new Map();
      let totalImages = 0;
      let totalVideos = 0;
      let totalAudios = 0;
      for (const r of results) {
        totalImages += r.quotas.images;
        totalVideos += r.quotas.videos;
        totalAudios += r.quotas.audios;
        for (const ing of r.ingredients) {
          const key = ing.assetId ? `asset:${ing.assetId}` : `${ing.kind}:${ing.name}`;
          if (!seenIng.has(key)) seenIng.set(key, ing);
        }
      }

      return commitMutation(
        {
          ok: true,
          scope: 'episode',
          updatedCount: results.length,
          skippedLocked,
          results,
          ingredients: [...seenIng.values()],
          quotas: {
            images: totalImages,
            maxImages: 16,
            videos: totalVideos,
            maxVideos: 6,
            audios: totalAudios,
            maxAudios: 6,
          },
        },
        [...new Set(touched)]
      );
    }

    case 'episode_create_batch': {
      const target = Math.max(1, Math.min(120, Math.round(Number(args.targetCount) || 12)));
      const specs = Array.isArray(args.specs)
        ? args.specs
        : Array.isArray(args.episodes)
          ? args.episodes
          : [];
      ctx.pushUndo?.();
      if (!Array.isArray(state.episodes)) state.episodes = [];
      const before = state.episodes.length;
      const now = new Date().toISOString();

      let specIdx = 0;
      for (let n = before + 1; n <= target; n++) {
        const code = `EP${String(n).padStart(2, '0')}`;
        const spec = specs[specIdx++] || {};
        const tier =
          spec.productionTier ||
          (n <= 10 ? 'hook_free' : n <= 12 ? 'paywall_gate' : n <= 75 ? 'batch_scale' : 'premium_cinema');
        const arc =
          spec.arc ||
          (n <= 10
            ? '第一卷 · 免费引流卡前'
            : n <= 12
              ? '付费卡点爆破集'
              : n <= 40
                ? '第二卷 · 冲突升级'
                : '第三卷 · 高潮回收');
        const epTitle = spec.title
          ? (String(spec.title).startsWith('第') ? String(spec.title) : `第 ${n} 集 · ${spec.title}`)
          : `第 ${n} 集`;
        const epLogline = String(spec.logline || '');
        const epScriptMd =
          spec.scriptMd !== undefined
            ? String(spec.scriptMd)
            : (spec.title || epLogline ? `# ${code} · ${spec.title || `第 ${n} 集`}\n\n${epLogline ? `> ${epLogline}\n` : ''}` : '');

        state.episodes.push({
          id: n === 1 ? 'ep_01' : `ep_${String(n).padStart(3, '0')}`,
          code,
          title: epTitle,
          arc,
          productionTier: tier,
          reviewStatus: 'draft',
          estimatedCostUsd: 0,
          primaryLocation: String(spec.primaryLocation || ''),
          logline: epLogline,
          scriptMd: epScriptMd,
          subtitleStyle: 'cinema',
          colorGrade: state.episodes[0]?.colorGrade || '',
          breakdown: [],
          shots: [],
          canvasNodes: [],
          canvasEdges: [],
          audioClips: [],
          consistencyLock: {
            locked: false,
            characterIds: [],
            sceneIds: [],
            stylePrompt: state.project?.styleBible || '',
          },
          updatedAt: now,
        });
      }

      if (state.bible && state.episodes.length > (state.bible.episodePlanCount || 0)) {
        state.bible.episodePlanCount = state.episodes.length;
      }

      const added = Math.max(0, state.episodes.length - before);
      return commitMutation({
        ok: true,
        totalEpisodes: state.episodes.length,
        addedCount: added,
        appliedSpecsCount: Math.min(added, specs.length),
        addedEpisodes: state.episodes.slice(before).map((e) => ({
          id: e.id,
          code: e.code,
          title: e.title,
          logline: e.logline,
          arc: e.arc,
          productionTier: e.productionTier,
        })),
      });
    }

    case 'episode_switch': {
      const q = String(args.episodeId || '').trim();
      if (!q) return { ok: false, code: 'INVALID_PARAMS', error: 'episodeId 不能为空' };
      const found = (state.episodes || []).find(
        (e) => e.id === q || String(e.code || '').toLowerCase() === q.toLowerCase()
      );
      if (!found) return { ok: false, code: 'NOT_FOUND', error: `未找到剧集: ${q}` };
      state.project.activeEpisodeId = found.id;
      return commitMutation({
        ok: true,
        activeEpisodeId: found.id,
        episodeCode: found.code,
        title: found.title,
      });
    }

    // --- Audio / Jobs / Governance / Delivery ---
    case 'audio_clip_upsert': {
      if (!ep) return { ok: false, code: 'NO_ACTIVE_EPISODE', error: '当前没有活跃工作单元/剧集' };
      if (!Array.isArray(ep.audioClips)) ep.audioClips = [];
      ctx.pushUndo?.();

      const existing = args.clipId ? ep.audioClips.find((c) => c.id === args.clipId) : null;
      if (existing) {
        if (args.track !== undefined) existing.track = String(args.track);
        if (args.title !== undefined) existing.title = String(args.title);
        if (args.shotId !== undefined) existing.shotId = args.shotId;
        if (args.startSec !== undefined) existing.startSec = Number(args.startSec);
        if (args.durationSec !== undefined) existing.durationSec = Number(args.durationSec);
        if (args.volume !== undefined) existing.volume = Number(args.volume);
        if (args.muted !== undefined) existing.muted = Boolean(args.muted);
        if (args.voiceOrSource !== undefined) existing.voiceOrSource = String(args.voiceOrSource);
        if (args.text !== undefined) existing.text = String(args.text);
        if (args.fileUrl !== undefined) existing.fileUrl = String(args.fileUrl);
        return commitMutation({ ok: true, action: 'updated', clipId: existing.id, clip: existing });
      }

      const clip = {
        id: args.clipId || `aud_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
        track: ['dialogue', 'sfx', 'bgm'].includes(args.track) ? args.track : 'sfx',
        title: String(args.title || '新增音频片段'),
        shotId: args.shotId || null,
        startSec: Number(args.startSec ?? 0),
        durationSec: Number(args.durationSec ?? 3.5),
        volume: Number(args.volume ?? (args.track === 'bgm' ? 0.35 : 0.85)),
        muted: Boolean(args.muted),
        voiceOrSource: String(args.voiceOrSource || 'Custom Audio'),
        text: String(args.text || ''),
        ...(args.fileUrl ? { fileUrl: String(args.fileUrl) } : {}),
      };
      ep.audioClips.push(clip);
      return commitMutation({ ok: true, action: 'created', clipId: clip.id, clip });
    }

    case 'job_list': {
      let list = Array.isArray(state.jobs) ? state.jobs : [];
      if (args.status) list = list.filter((j) => j.status === args.status);
      const limit = Math.max(1, Math.min(100, Number(args.limit) || 30));
      return {
        ok: true,
        total: list.length,
        jobs: list.slice(0, limit),
        pendingApprovals: state.pendingApprovals || [],
        revision: Number(state.revision || 0),
      };
    }

    case 'job_action': {
      const jobId = String(args.jobId || '');
      const action = String(args.action || '');
      if (!jobId || !['cancel', 'retry', 'mark_done'].includes(action)) {
        return { ok: false, code: 'INVALID_PARAMS', error: '需提供有效的 jobId 与 action (cancel/retry/mark_done)' };
      }
      if (typeof ctx.jobAction === 'function') {
        const res = await ctx.jobAction({ jobId, action, model: args.model });
        if (res && res.ok === false) return res;
        return commitMutation({ ok: true, jobId, action, detail: res });
      }
      const job = (state.jobs || []).find((j) => j.id === jobId);
      if (!job) return { ok: false, code: 'NOT_FOUND', error: `未找到任务: ${jobId}` };
      if (action === 'cancel') job.status = 'cancelled';
      else if (action === 'retry') {
        if (args.model) job.model = String(args.model);
        job.status = 'queued';
        job.progress = 0;
      } else if (action === 'mark_done') {
        job.status = 'done';
        job.progress = 100;
        job.detail = '已确认任务完成';
      }
      job.updatedAt = new Date().toISOString();
      return commitMutation({ ok: true, jobId: job.id, status: job.status, job });
    }

    case 'approval_resolve': {
      const approvalId = String(args.approvalId || '');
      const approve = Boolean(args.approve);
      const idx = (state.pendingApprovals || []).findIndex((p) => p.id === approvalId);
      if (idx === -1) {
        return { ok: false, code: 'NOT_FOUND', error: `未找到待审批项: ${approvalId}` };
      }
      const [item] = state.pendingApprovals.splice(idx, 1);

      if (!approve) {
        const rejectRes = commitMutation({
          ok: true,
          approvalId,
          decision: 'rejected',
          rejectedTool: item.tool,
          note: args.note || '人类导演已拒绝该操作',
        });
        try {
          notifyApprovalResolved(approvalId, {
            approved: false,
            result: rejectRes,
            note: args.note || '人类导演已拒绝该操作',
          });
        } catch {
          // best-effort live waiter wake-up
        }
        return rejectRes;
      }

      // Approved by human -> execute the deferred command with `_approved: true`
      let execResult;
      try {
        execResult = await executeCommand(
          item.tool,
          { ...(item.args || {}), _approved: true },
          { ...ctx, actor: item.actor || 'agent', _approvedByHuman: true }
        );
      } catch (execErr) {
        execResult = {
          ok: false,
          code: 'APPROVED_EXEC_FAILED',
          error: execErr?.message || String(execErr),
        };
      }
      ctx.flushWorkspace?.();
      ctx.broadcastState?.('approval_resolved', {
        actor: 'human',
        toolName: item.tool,
        approvalId,
        touchedNodeIds: execResult?.touchedNodeIds || [],
        revision: resolveState(ctx)?.revision || state.revision || 0,
      });
      try {
        notifyApprovalResolved(approvalId, {
          approved: true,
          result: execResult,
          note: args.note,
        });
      } catch {
        // best-effort live waiter wake-up
      }
      return {
        ok: Boolean(execResult?.ok),
        approvalId,
        decision: 'approved',
        executedTool: item.tool,
        executionResult: execResult,
        revision: resolveState(ctx)?.revision || state.revision || 0,
      };
    }

    case 'workspace_undo': {
      if (typeof ctx.undo !== 'function') {
        return { ok: false, code: 'UNDO_UNAVAILABLE', error: '撤销处理器未挂载 (ctx.undo)' };
      }
      const res = await ctx.undo();
      if (res && res.ok === false) return res;
      const latest = resolveState(ctx);
      return {
        ok: true,
        canUndo: Boolean(latest?.canUndo),
        canRedo: Boolean(latest?.canRedo),
        revision: Number(latest?.revision || 0),
        actor,
      };
    }

    case 'workspace_redo': {
      if (typeof ctx.redo !== 'function') {
        return { ok: false, code: 'REDO_UNAVAILABLE', error: '重做处理器未挂载 (ctx.redo)' };
      }
      const res = await ctx.redo();
      if (res && res.ok === false) return res;
      const latest = resolveState(ctx);
      return {
        ok: true,
        canUndo: Boolean(latest?.canUndo),
        canRedo: Boolean(latest?.canRedo),
        revision: Number(latest?.revision || 0),
        actor,
      };
    }

    case 'export_deliverable': {
      if (!ep) return { ok: false, code: 'NO_ACTIVE_EPISODE', error: '当前没有活跃工作单元/画布' };
      const rawFmt = String(args.format || 'mp4').toLowerCase();
      const format = rawFmt === 'ffmpeg' ? 'mp4' : rawFmt;
      const validFormats = new Set(['mp4', 'images', 'audio', 'jianying', 'fcpxml', 'bible_pack']);
      if (!validFormats.has(format)) {
        return { ok: false, code: 'INVALID_PARAMS', error: `不支持的导出格式: ${args.format}` };
      }

      let exportRes;
      if (typeof ctx.exportDeliverable === 'function') {
        exportRes = await ctx.exportDeliverable({
          format,
          episode: ep,
          project: state.project,
          workspaceDir: ctx.workspaceDir || state.project?.workspaceDir,
          burnSubtitles: Boolean(args.burnSubtitles),
        });
      } else {
        const wsDir = ctx.workspaceDir || state.project?.workspaceDir;
        if (!wsDir) {
          return { ok: false, code: 'WORKSPACE_DIR_MISSING', error: '缺少 workspaceDir，无法落盘导出文件' };
        }
        if (format === 'jianying') {
          exportRes = fallbackExportJianYing(state, ep, wsDir);
        } else if (format === 'fcpxml') {
          exportRes = fallbackExportFcpxml(state, ep, wsDir);
        } else if (format === 'bible_pack') {
          exportRes = fallbackExportBiblePack(state, ep, wsDir);
        } else {
          // Dynamically invoke ffmpegExporter.mjs if available
          const exporter = await import('./ffmpegExporter.mjs');
          if (format === 'mp4') {
            exportRes = await exporter.exportRealFfmpegMp4({
              episode: ep,
              workspaceDir: wsDir,
              project: state.project,
              burnSubtitles: Boolean(args.burnSubtitles),
            });
          } else if (format === 'images' && typeof exporter.exportImageBundle === 'function') {
            exportRes = await exporter.exportImageBundle({ episode: ep, workspaceDir: wsDir });
          } else if (format === 'audio' && typeof exporter.exportAudioBundle === 'function') {
            exportRes = await exporter.exportAudioBundle({ episode: ep, workspaceDir: wsDir });
          } else {
            return { ok: false, code: 'EXPORTER_UNAVAILABLE', error: `导出器不支持 ${format}` };
          }
        }
      }

      if (!exportRes || exportRes.ok === false) {
        return {
          ok: false,
          code: 'EXPORT_FAILED',
          format,
          error: exportRes?.error || `导出 ${format} 失败`,
          export: exportRes,
        };
      }

      if (!Array.isArray(state.jobs)) state.jobs = [];
      const nowIso = new Date().toISOString();
      state.jobs.unshift({
        id: `job_exp_${Date.now().toString(36)}`,
        title: `导出 ${format.toUpperCase()} (${ep.code})`,
        kind: 'export',
        origin: actor,
        shotId: null,
        nodeId: null,
        model: 'Auteur Local Delivery Engine',
        status: 'done',
        progress: 100,
        costUsd: 0,
        detail: exportRes.note || exportRes.downloadUrl || exportRes.path || exportRes.filePath || '导出完成',
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      return commitMutation({
        ok: true,
        format,
        export: exportRes,
      });
    }

    // --- Local Creative OS & Review-as-Creation ---
    case 'media_pool_list': {
      const projectId = String(state?.project?.id || '').trim();
      if (!ctx.storage || typeof ctx.storage.listMediaPoolFolders !== 'function' || typeof ctx.storage.listMediaPoolItems !== 'function') {
        return {
          ok: false,
          code: 'STORAGE_UNAVAILABLE',
          error: '本地媒体池存储适配器未挂载 (ctx.storage)',
        };
      }
      const folders = ctx.storage.listMediaPoolFolders(projectId) || [];
      const limit = Math.max(1, Math.min(1000, Math.floor(Number(args.limit) || 100)));
      const items = ctx.storage.listMediaPoolItems(projectId, {
        ...(args.folderId ? { folderId: String(args.folderId) } : {}),
        ...(args.kind ? { kind: String(args.kind) } : {}),
        ...(args.search ? { search: String(args.search) } : {}),
        ...(args.onlineOnly === true ? { onlineOnly: true } : {}),
        limit,
      }) || [];
      return {
        ok: true,
        projectId,
        folderCount: folders.length,
        itemCount: items.length,
        folders,
        items: items.map((it) => ({
          ...it,
          streamUrl: `/api/media-pool/stream/${it.id}`,
          thumbUrl: it.thumbRel ? `/api/media-pool/thumb/${encodeURIComponent(it.thumbRel)}` : null,
        })),
        revision: Number(state?.revision || 0),
      };
    }

    case 'media_pool_mount': {
      const folderPath = String(args.folderPath || '').trim();
      if (!folderPath) {
        return { ok: false, code: 'INVALID_PARAMS', error: 'folderPath 不能为空' };
      }
      if (!ctx.mediaPool || typeof ctx.mediaPool.mountFolder !== 'function') {
        return {
          ok: false,
          code: 'MEDIA_POOL_UNAVAILABLE',
          error: '本地媒体池服务未挂载 (ctx.mediaPool)',
        };
      }
      const projectId = String(state?.project?.id || '').trim();
      const wsDir = ctx.workspaceDir || state?.project?.workspaceDir;
      try {
        const mounted = ctx.mediaPool.mountFolder({
          projectId,
          projectRootDir: wsDir,
          folderPath,
          label: args.label ? String(args.label).trim() : undefined,
        });
        return commitMutation({
          ok: true,
          folder: mounted.folder,
          stats: mounted.stats,
          itemCount: Array.isArray(mounted.items) ? mounted.items.length : 0,
          items: (mounted.items || []).slice(0, 50).map((it) => ({
            ...it,
            streamUrl: `/api/media-pool/stream/${it.id}`,
          })),
        });
      } catch (err) {
        return {
          ok: false,
          code: 'MOUNT_FAILED',
          error: err?.message || `挂载目录失败: ${folderPath}`,
        };
      }
    }

    case 'media_pool_to_canvas': {
      if (!ep) return { ok: false, code: 'NO_ACTIVE_EPISODE', error: '当前没有活跃工作单元/画布' };
      if (!ctx.storage || typeof ctx.storage.getMediaPoolItem !== 'function') {
        return {
          ok: false,
          code: 'STORAGE_UNAVAILABLE',
          error: '本地媒体池存储适配器未挂载 (ctx.storage)',
        };
      }
      const rawIds = Array.isArray(args.itemIds)
        ? args.itemIds.map((x) => String(x || '').trim()).filter(Boolean)
        : args.itemId
          ? [String(args.itemId).trim()]
          : [];
      if (rawIds.length === 0) {
        return { ok: false, code: 'INVALID_PARAMS', error: 'itemIds 不能为空，请至少选择一个媒体池素材 ID' };
      }

      if (!Array.isArray(ep.canvasNodes)) ep.canvasNodes = [];
      if (!Array.isArray(ep.canvasEdges)) ep.canvasEdges = [];
      if (!Array.isArray(ep.shots)) ep.shots = [];

      const createdNodes = [];
      const createdShotIds = [];
      const missingIds = [];
      const touched = [];
      const tsBase = Date.now().toString(36);
      const nowIso = new Date().toISOString();

      let pushedUndo = false;
      for (let i = 0; i < rawIds.length; i += 1) {
        const itemId = rawIds[i];
        const item = ctx.storage.getMediaPoolItem(itemId);
        if (!item) {
          missingIds.push(itemId);
          continue;
        }
        if (!pushedUndo) {
          ctx.pushUndo?.();
          pushedUndo = true;
        }

        const nodeType = item.kind === 'video'
          ? 'video'
          : item.kind === 'image'
            ? 'image'
            : item.kind === 'audio'
              ? 'audio'
              : 'text';
        const streamUrl = `/api/media-pool/stream/${item.id}`;
        const pos = computeNextNodePos(ep, nodeType, 'local_import');
        const durSec = Number(item.durationSec) > 0 ? Number(item.durationSec) : (nodeType === 'image' ? 3 : 4);
        const nodeId = `n_mp_${tsBase}_${i}_${Math.random().toString(36).slice(2, 5)}`;

        let refShotId = null;
        if (args.createShots === true && (nodeType === 'video' || nodeType === 'image')) {
          const epNum = String(ep.code || 'EP01').replace(/^EP/i, '') || '01';
          const seq = String(ep.shots.length + 1).padStart(2, '0');
          const shot = {
            id: `shot_mp_${tsBase}_${i}`,
            code: `S${epNum}·${seq}`,
            scene: `${ep.code} 实拍素材`,
            title: item.name,
            durationSec: durSec,
            transition: 'cut',
            framing: '实拍素材',
            cameraMove: '原片镜头',
            speaker: '',
            dialogue: '',
            visualPrompt: `本地实拍素材：${item.name}`,
            videoPrompt: `本地实拍素材：${item.name}`,
            audioNote: '原片音轨',
            model: 'Local Media Pool',
            castIds: [],
            ownership: actor === 'human' ? 'external_import' : 'agent_draft',
            previewUrl: streamUrl,
            mediaType: nodeType === 'video' ? 'video' : 'image',
            updatedAt: nowIso,
            notes: `零拷贝导入自 ${item.absPath}`,
            qcStatus: 'pass',
            lipSync: false,
          };
          ep.shots.push(shot);
          refShotId = shot.id;
          createdShotIds.push(shot.id);
        }

        const take = {
          id: `take_mp_${tsBase}_${i}`,
          label: 'v1 · 本地实拍',
          previewUrl: streamUrl,
          model: 'Local Media Pool',
          costUsd: 0,
          createdAt: nowIso,
        };

        const node = {
          id: nodeId,
          type: nodeType,
          title: item.name,
          subtitle: `${item.kind.toUpperCase()}${item.width && item.height ? ` · ${item.width}x${item.height}` : ''}${item.durationSec ? ` · ${Number(item.durationSec).toFixed(1)}s` : ''}`,
          x: pos.x,
          y: pos.y,
          refId: refShotId,
          ownership: actor === 'human' ? 'external_import' : 'agent_draft',
          status: 'done',
          data: {
            prompt: `本地零拷贝素材：${item.name}`,
            model: 'Local Media Pool',
            mode: 'local_import',
            aspectRatio: item.width && item.height && item.height > item.width ? '9:16' : (state.project?.aspectRatio || '16:9'),
            durationSec: durSec,
            previewUrl: streamUrl,
            ...(nodeType === 'audio' ? { fileUrl: streamUrl, audioTrackKind: 'sfx' } : {}),
            mediaPoolItemId: item.id,
            absPath: item.absPath,
            takeHistory: [take],
            activeTakeIndex: 0,
          },
        };

        ep.canvasNodes.push(node);
        createdNodes.push(serializeNode(node));
        touched.push(node.id);
      }

      if (createdNodes.length === 0) {
        return {
          ok: false,
          code: 'NOT_FOUND',
          missingIds,
          error: `未找到可导入的媒体池素材 (${missingIds.join(', ')})`,
        };
      }

      if (args.autoLayout === true) {
        topologicalAutoLayout(ep, { skipLocked: true });
      }

      return commitMutation(
        {
          ok: true,
          importedCount: createdNodes.length,
          nodes: createdNodes,
          createdShotIds,
          missingIds,
        },
        touched
      );
    }

    case 'local_doc_parse': {
      let targetPath = String(args.absPath || '').trim();
      if (!targetPath && args.mediaPoolItemId && ctx.storage?.getMediaPoolItem) {
        const item = ctx.storage.getMediaPoolItem(String(args.mediaPoolItemId));
        if (item?.absPath) targetPath = item.absPath;
      }
      if (!targetPath) {
        return { ok: false, code: 'INVALID_PARAMS', error: '请提供本地文档 absPath 或 mediaPoolItemId' };
      }

      const parsed = parseLocalDocumentFile(targetPath);
      if (!parsed.ok) {
        return { ok: false, code: 'DOC_PARSE_FAILED', ...parsed, revision: Number(state?.revision || 0) };
      }
      const maxChars = Number(args.maxTextChars);
      const out = Number.isFinite(maxChars) && maxChars > 0 && parsed.text.length > maxChars
        ? { ...parsed, text: parsed.text.slice(0, maxChars), textTruncated: true }
        : parsed;
      return {
        ...out,
        revision: Number(state?.revision || 0),
      };
    }

    case 'local_media_probe': {
      let targetPath = String(args.absPath || '').trim();
      if (!targetPath && args.mediaPoolItemId && ctx.storage?.getMediaPoolItem) {
        const item = ctx.storage.getMediaPoolItem(String(args.mediaPoolItemId));
        if (item?.absPath) targetPath = item.absPath;
      }
      if (!targetPath) {
        return { ok: false, code: 'INVALID_PARAMS', error: '请提供本地媒体 absPath 或 mediaPoolItemId' };
      }

      const probed = await probeLocalMediaFile(targetPath);
      if (!probed.ok) {
        return { ok: false, code: 'PROBE_FAILED', ...probed, revision: Number(state?.revision || 0) };
      }
      return {
        ...probed,
        revision: Number(state?.revision || 0),
      };
    }

    case 'local_video_deconstruct': {
      const wsDir = ctx.workspaceDir || state?.project?.workspaceDir;
      if (!wsDir) {
        return { ok: false, code: 'WORKSPACE_DIR_MISSING', error: '缺少 workspaceDir，无法保存扒片关键帧' };
      }
      let targetPath = String(args.absPath || '').trim();
      let inferredTitle = String(args.title || '').trim();
      if (!targetPath && args.mediaPoolItemId && ctx.storage?.getMediaPoolItem) {
        const item = ctx.storage.getMediaPoolItem(String(args.mediaPoolItemId));
        if (item?.absPath) {
          targetPath = item.absPath;
          if (!inferredTitle && item.name) inferredTitle = item.name;
        }
      }
      if (!targetPath) {
        return { ok: false, code: 'INVALID_PARAMS', error: '请提供本地视频 absPath 或 mediaPoolItemId' };
      }

      const deconstructRes = await deconstructLocalVideo({
        absPath: targetPath,
        workspaceDir: wsDir,
        maxShots: Number(args.maxShots) || 8,
        title: inferredTitle || undefined,
      });

      if (!deconstructRes.ok || !deconstructRes.skeleton) {
        return {
          ok: false,
          code: 'DECONSTRUCT_FAILED',
          error: deconstructRes.error || '本机 FFmpeg 扒片失败',
        };
      }

      const skel = {
        ...deconstructRes.skeleton,
        analysisMode: 'ffmpeg_deconstruct',
        visionEnriched: false,
        visualSummary: '',
      };

      if (ctx.agentConfig && ctx.agentConfig.provider !== 'local') {
        try {
          const enrichRes = await enrichVideoSkeletonWithVision({
            skeleton: skel,
            state,
            workspaceDir: wsDir,
            agentConfig: ctx.agentConfig,
          });
          skel.visionEnriched = Boolean(enrichRes?.enriched);
          skel.visualSummary = enrichRes?.visualSummary || '';
        } catch {
          // non-fatal vision enrichment failure
        }
      }

      ctx.pushUndo?.();
      if (!Array.isArray(state.adaptations)) state.adaptations = [];

      const isVertical = Boolean(skel.height && skel.width && skel.height > skel.width);
      const ratioLabel = isVertical ? '9:16' : '16:9';
      const adaptationEntry = {
        id: skel.id,
        analysisMode: skel.visionEnriched ? 'ffmpeg_vision_deconstruct' : 'ffmpeg_deconstruct',
        visionEnriched: Boolean(skel.visionEnriched),
        visualSummary: skel.visualSummary || '',
        sourceTitle: skel.title,
        sourceType: 'local_video',
        sourceRaw: skel.sourcePath,
        createdAt: skel.createdAt,
        durationSec: skel.durationSec,
        width: skel.width,
        height: skel.height,
        fps: skel.fps,
        shots: skel.shots,
        skeleton: skel,
        causalityChain: skel.shots.map((s) => ({
          beat: `${s.startSec.toFixed(1)}s–${s.endSec.toFixed(1)}s · ${s.pacingRole}`,
          observation: `${s.framingHint}｜${s.suggestedPrompt}`,
        })),
        directions: [
          {
            id: `dir_reskin_project_${skel.id.slice(-4)}`,
            title: `保节奏换核 · 映射至当前项目资产（${skel.shots.length} 镜 · ${skel.durationSec}s）`,
            genre: `${state.project?.genre || '原创视觉'} · ${ratioLabel}`,
            keptStructure: `完整复刻实测 ${skel.shots.length} 镜时间码切点与视听节奏骨架`,
            worldPivot: '将每个抽帧槽位替换为当前项目资产库角色/商品/场景，零成本直出可编辑分镜与画布。',
          },
          {
            id: `dir_hybrid_real_${skel.id.slice(-4)}`,
            title: '实拍增强混剪 · 保留关键构图 + AI 局部补镜',
            genre: `增强真实混剪 · ${ratioLabel}`,
            keptStructure: '保留原片节奏呼吸与景别变化，混合本机媒体池实拍与 AI 补镜节点',
            worldPivot: '关键卖点/高光镜使用 AI 增强或代码动效包装，规避纯 AI 塑料感。',
          },
        ],
      };

      state.adaptations.unshift(adaptationEntry);

      const createdNodeIds = [];
      const createdShotIds = [];
      if (args.compileToCanvas === true && ep) {
        if (!Array.isArray(ep.canvasNodes)) ep.canvasNodes = [];
        if (!Array.isArray(ep.canvasEdges)) ep.canvasEdges = [];
        if (!Array.isArray(ep.shots)) ep.shots = [];

        const tsBase = Date.now().toString(36);
        const nowIso = new Date().toISOString();
        const shouldCreateShots = args.createShots !== false;
        let prevNodeId = null;

        skel.shots.forEach((s, idx) => {
          let shotId = null;
          if (shouldCreateShots) {
            const epNum = String(ep.code || 'EP01').replace(/^EP/i, '') || '01';
            const seq = String(ep.shots.length + 1).padStart(2, '0');
            const shot = {
              id: `shot_dec_${tsBase}_${idx}`,
              code: `S${epNum}·${seq}`,
              scene: `扒片骨架 · ${skel.title}`,
              title: `${s.pacingRole}`,
              durationSec: s.durationSec,
              transition: 'cut',
              framing: s.framingHint,
              cameraMove: s.cameraMove || '参考原片运镜',
              speaker: '',
              dialogue: '',
              visualPrompt: s.suggestedPrompt,
              videoPrompt: s.suggestedPrompt,
              audioNote: '参考原片节奏声效',
              model: state.providers?.defaultVideoModel || 'Seedance 2.6 Pro',
              castIds: [],
              ownership: actor === 'human' ? 'user_edited' : 'agent_draft',
              previewUrl: s.keyframeUrl || '',
              mediaType: 'image',
              updatedAt: nowIso,
              notes: `FFmpeg 扒片 ${s.startSec}s–${s.endSec}s`,
              qcStatus: 'pending',
              lipSync: false,
            };
            ep.shots.push(shot);
            shotId = shot.id;
            createdShotIds.push(shot.id);
          }

          const nodeId = `n_dec_${tsBase}_${idx}`;
          const node = {
            id: nodeId,
            type: 'shot',
            title: `#${s.index} ${s.pacingRole}`,
            subtitle: `${s.startSec.toFixed(1)}s→${s.endSec.toFixed(1)}s (${s.durationSec}s) · ${s.framingHint}`,
            x: 80 + (idx % 4) * 360,
            y: 80 + Math.floor(idx / 4) * 320,
            refId: shotId,
            ownership: actor === 'human' ? 'user_edited' : 'agent_draft',
            status: s.keyframeUrl ? 'done' : 'idle',
            data: {
              prompt: s.suggestedPrompt,
              model: state.providers?.defaultVideoModel || 'Seedance 2.6 Pro',
              mode: 'image-to-video',
              aspectRatio: ratioLabel,
              durationSec: s.durationSec,
              previewUrl: s.keyframeUrl || '',
              takeHistory: s.keyframeUrl
                ? [
                    {
                      id: `take_dec_${tsBase}_${idx}`,
                      label: `原片参考帧 #${s.index}`,
                      previewUrl: s.keyframeUrl,
                      model: 'FFmpeg Deconstruct',
                      costUsd: 0,
                      createdAt: nowIso,
                    },
                  ]
                : [],
              activeTakeIndex: 0,
            },
          };
          ep.canvasNodes.push(node);
          createdNodeIds.push(nodeId);

          if (prevNodeId) {
            ep.canvasEdges.push({
              id: `e_dec_${tsBase}_${idx}`,
              from: prevNodeId,
              to: nodeId,
              sourceHandle: 'out',
              targetHandle: 'in',
              kind: 'sequence',
              label: `${s.durationSec}s`,
            });
          }
          prevNodeId = nodeId;
        });
      }

      return commitMutation(
        {
          ok: true,
          adaptationId: adaptationEntry.id,
          skeleton: skel,
          adaptation: adaptationEntry,
          createdNodeIds,
          createdShotIds,
        },
        createdNodeIds
      );
    }

    case 'review_add_annotation': {
      if (!ep) return { ok: false, code: 'NO_ACTIVE_EPISODE', error: '当前没有活跃工作单元/剧集' };
      const note = String(args.note || '').trim();
      if (!note) {
        return { ok: false, code: 'INVALID_PARAMS', error: '审片批注内容 note 不能为空' };
      }

      ctx.pushUndo?.();
      if (!Array.isArray(ep.reviewAnnotations)) ep.reviewAnnotations = [];
      const timeSec = Math.max(0, Number.isFinite(Number(args.timeSec)) ? Number(args.timeSec) : 0);
      const xPct = Math.min(100, Math.max(0, Number.isFinite(Number(args.xPct)) ? Number(args.xPct) : 50));
      const yPct = Math.min(100, Math.max(0, Number.isFinite(Number(args.yPct)) ? Number(args.yPct) : 50));
      const radiusPct = Math.min(25, Math.max(4, Number.isFinite(Number(args.radiusPct)) ? Number(args.radiusPct) : 10));

      // Locate target shot by explicit shotId OR cumulative timecode across ep.shots
      let targetShot = args.shotId ? findTargetShot(ep, args.shotId) : null;
      if (!targetShot && Array.isArray(ep.shots) && ep.shots.length > 0) {
        let cursor = 0;
        for (const s of ep.shots) {
          const dur = Math.max(0.5, Number(s.durationSec) || 3);
          if (timeSec >= cursor && timeSec < cursor + dur) {
            targetShot = s;
            break;
          }
          cursor += dur;
        }
        if (!targetShot) {
          targetShot = ep.shots[ep.shots.length - 1];
        }
      }

      const nowIso = new Date().toISOString();
      const annotation = {
        id: `rann_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
        timeSec: Number(timeSec.toFixed(2)),
        shotId: targetShot?.id || (args.shotId ? String(args.shotId) : null),
        shotCode: targetShot?.code || '',
        xPct: Number(xPct.toFixed(1)),
        yPct: Number(yPct.toFixed(1)),
        radiusPct: Number(radiusPct.toFixed(1)),
        note,
        status: 'open',
        createdAt: nowIso,
      };
      ep.reviewAnnotations.push(annotation);

      // Mirror onto target shot's dailiesNotes (respecting locked protection on qcStatus)
      if (targetShot) {
        if (!Array.isArray(targetShot.dailiesNotes)) targetShot.dailiesNotes = [];
        targetShot.dailiesNotes.push({
          id: annotation.id,
          timeSec: annotation.timeSec,
          xPct: annotation.xPct,
          yPct: annotation.yPct,
          radiusPct: annotation.radiusPct,
          note,
          author: actor,
          createdAt: nowIso,
        });
        if (targetShot.ownership !== 'locked') {
          targetShot.qcStatus = 'needs_fix';
          targetShot.updatedAt = nowIso;
        }
      }

      return commitMutation({
        ok: true,
        annotation,
        shotId: targetShot?.id || null,
        shotLocked: targetShot?.ownership === 'locked',
        totalAnnotations: ep.reviewAnnotations.length,
      });
    }

    case 'review_digest_annotations': {
      if (!ep) return { ok: false, code: 'NO_ACTIVE_EPISODE', error: '当前没有活跃工作单元/剧集' };
      if (!Array.isArray(ep.reviewAnnotations)) ep.reviewAnnotations = [];
      if (!Array.isArray(ep.reviewDiffs)) ep.reviewDiffs = [];

      const wantedIds = Array.isArray(args.annotationIds) && args.annotationIds.length > 0
        ? new Set(args.annotationIds.map(String))
        : args.annotationId
          ? new Set([String(args.annotationId)])
          : null;

      const candidates = ep.reviewAnnotations.filter(
        (a) => a && a.status === 'open' && (!wantedIds || wantedIds.has(a.id))
      );

      if (candidates.length === 0) {
        return {
          ok: true,
          digestedCount: 0,
          skippedLocked: [],
          diffs: [],
          message: '当前没有待消化的 open 审片批注。',
          revision: Number(state.revision || 0),
          actor,
        };
      }

      const applyNoteToShotOrNode = (noteText, extraHint, shot, node) => {
        const combined = [String(noteText || '').trim(), String(extraHint || '').trim()].filter(Boolean).join('；');
        const changes = [];

        // Framing cues
        const framingRules = [
          [/极特写|大特写/, '极特写 ECU'],
          [/特写|近一点|推近/, '特写 Close-Up'],
          [/中近景/, '中近景 MCU'],
          [/中景/, '中景 Medium'],
          [/全景|广角|拉远/, '全景 Wide'],
          [/航拍|俯拍/, '俯拍 High Angle'],
        ];
        let nextFraming = shot?.framing || '';
        for (const [re, val] of framingRules) {
          if (re.test(combined)) {
            nextFraming = val;
            changes.push(`景别→${val}`);
            break;
          }
        }

        // Camera move cues
        const moveRules = [
          [/推镜|前推/, '缓慢前推 Dolly In'],
          [/拉镜|后拉/, '缓慢拉远 Dolly Out'],
          [/跟拍|手持/, '手持动势跟拍 Handheld'],
          [/环绕|绕拍/, '360° 环绕 Orbit'],
          [/摇镜|横移/, '水平摇移 Pan'],
          [/固定|稳住/, '固定机位 Static'],
        ];
        let nextCameraMove = shot?.cameraMove || '';
        for (const [re, val] of moveRules) {
          if (re.test(combined)) {
            nextCameraMove = val;
            changes.push(`运镜→${val}`);
            break;
          }
        }

        // Duration adjustment cues
        const baseDur = Number(shot?.durationSec ?? node?.data?.durationSec ?? 3.5);
        let nextDuration = baseDur;
        const shortenMatch = combined.match(/(?:剪短|缩短|减短|快一点)\s*(\d+(?:\.\d+)?)\s*(?:秒|s)?/i);
        const lengthenMatch = combined.match(/(?:加长|延长|拉长|慢一点)\s*(\d+(?:\.\d+)?)\s*(?:秒|s)?/i);
        if (shortenMatch) {
          const delta = Number(shortenMatch[1]) || 1;
          nextDuration = Number(Math.max(1.0, baseDur - delta).toFixed(2));
          changes.push(`时长 ${baseDur}s→${nextDuration}s`);
        } else if (/太慢|节奏慢|剪短|缩短/.test(combined)) {
          nextDuration = Number(Math.max(1.2, baseDur * 0.72).toFixed(2));
          changes.push(`时长 ${baseDur}s→${nextDuration}s`);
        } else if (lengthenMatch) {
          const delta = Number(lengthenMatch[1]) || 1;
          nextDuration = Number(Math.min(15.0, baseDur + delta).toFixed(2));
          changes.push(`时长 ${baseDur}s→${nextDuration}s`);
        }

        const directiveSuffix = `[审片修订: ${combined}]`;
        const baseVisual = String(shot?.visualPrompt || node?.data?.prompt || shot?.title || node?.title || '').trim();
        const nextVisual = baseVisual.includes(directiveSuffix)
          ? baseVisual
          : (baseVisual ? `${baseVisual} ${directiveSuffix}` : directiveSuffix);
        const baseVideo = String(shot?.videoPrompt || baseVisual).trim();
        const nextVideo = baseVideo.includes(directiveSuffix)
          ? baseVideo
          : (baseVideo ? `${baseVideo} ${directiveSuffix}` : directiveSuffix);

        if (changes.length === 0) {
          changes.push('提示词定点精修');
        }

        return {
          nextFraming,
          nextCameraMove,
          nextDuration,
          nextVisual,
          nextVideo,
          summary: `${changes.join(' · ')}（依据批注：「${String(noteText).slice(0, 48)}」）`,
        };
      };

      const skippedLocked = [];
      const createdDiffs = [];
      const touched = [];
      const nowIso = new Date().toISOString();
      let pushedUndo = false;

      for (const ann of candidates) {
        let shot = ann.shotId ? findTargetShot(ep, ann.shotId, ann.shotCode) : null;
        if (!shot && Array.isArray(ep.shots) && ep.shots.length > 0) {
          let cursor = 0;
          for (const s of ep.shots) {
            const dur = Math.max(0.5, Number(s.durationSec) || 3);
            if (ann.timeSec >= cursor && ann.timeSec < cursor + dur) {
              shot = s;
              break;
            }
            cursor += dur;
          }
          if (!shot) shot = ep.shots[0];
        }

        let linkedNode = shot
          ? (ep.canvasNodes || []).find((n) => n.refId === shot.id) || null
          : null;
        if (!shot && !linkedNode && Array.isArray(ep.canvasNodes) && ep.canvasNodes.length > 0) {
          linkedNode = ep.canvasNodes.find((n) => ['video', 'image', 'shot'].includes(n.type)) || null;
        }

        // Strict locked protection on BOTH shot and linked node!
        if (shot && shot.ownership === 'locked') {
          skippedLocked.push({
            annotationId: ann.id,
            entityType: 'shot',
            entityId: shot.id,
            code: shot.code,
            title: shot.title,
            reason: 'ownership=locked',
          });
          continue;
        }
        if (linkedNode && linkedNode.ownership === 'locked') {
          skippedLocked.push({
            annotationId: ann.id,
            entityType: 'node',
            entityId: linkedNode.id,
            title: linkedNode.title,
            reason: 'ownership=locked',
          });
          continue;
        }

        if (!pushedUndo) {
          ctx.pushUndo?.();
          pushedUndo = true;
        }

        const beforeSnapshot = {
          shotId: shot?.id || null,
          nodeId: linkedNode?.id || null,
          framing: shot?.framing || '',
          cameraMove: shot?.cameraMove || '',
          durationSec: Number(shot?.durationSec ?? linkedNode?.data?.durationSec ?? 3.5),
          visualPrompt: String(shot?.visualPrompt || linkedNode?.data?.prompt || ''),
          videoPrompt: String(shot?.videoPrompt || ''),
          previewUrl: String(shot?.previewUrl || (linkedNode ? getNodeActivePreview(linkedNode) : '') || ''),
          notes: String(shot?.notes || ''),
        };

        let visionRes = {
          ok: false,
          usedVision: false,
          frameUrl: '',
          fallbackReason: '未配置外部多模态视觉模型',
        };
        try {
          visionRes = await analyzeReviewAnnotationWithVision({
            annotation: args.revisionNotes
              ? { ...ann, note: `${String(ann.note || '').trim()}；${String(args.revisionNotes).trim()}` }
              : ann,
            shot,
            node: linkedNode,
            ep,
            state,
            workspaceDir: ctx.workspaceDir || state?.project?.workspaceDir || '',
            agentConfig: ctx.agentConfig || null,
          });
        } catch (visionErr) {
          visionRes = {
            ok: false,
            usedVision: false,
            frameUrl: '',
            fallbackReason: visionErr?.message || String(visionErr),
          };
        }

        let rev;
        let analysisMode = 'rule_fallback';
        const annotatedFrameUrl = visionRes?.frameUrl || '';
        let visualObservation = '';
        let fallbackReason = '';

        if (visionRes && visionRes.ok) {
          const ruleFallback = applyNoteToShotOrNode(ann.note, args.revisionNotes, shot, linkedNode);
          const parsedDur = Number(visionRes.nextDuration);
          rev = {
            nextFraming: visionRes.nextFraming || ruleFallback.nextFraming,
            nextCameraMove: visionRes.nextCameraMove || ruleFallback.nextCameraMove,
            nextDuration: Number.isFinite(parsedDur) && parsedDur > 0 ? parsedDur : ruleFallback.nextDuration,
            nextVisual: visionRes.nextVisual || ruleFallback.nextVisual,
            nextVideo: visionRes.nextVideo || visionRes.nextVisual || ruleFallback.nextVideo,
            summary: visionRes.summary || ruleFallback.summary,
          };
          analysisMode = visionRes.usedVision ? 'vision_llm' : 'text_llm';
          visualObservation = visionRes.visualObservation || '';
        } else {
          rev = applyNoteToShotOrNode(ann.note, args.revisionNotes, shot, linkedNode);
          analysisMode = 'rule_fallback';
          fallbackReason = visionRes?.fallbackReason || '未配置外部多模态视觉模型';
        }

        if (shot) {
          if (rev.nextFraming) shot.framing = rev.nextFraming;
          if (rev.nextCameraMove) shot.cameraMove = rev.nextCameraMove;
          shot.durationSec = rev.nextDuration;
          shot.visualPrompt = rev.nextVisual;
          shot.videoPrompt = rev.nextVideo;
          shot.notes = shot.notes
            ? `${shot.notes}\n[已消化批注 @${ann.timeSec}s] ${ann.note}`
            : `[已消化批注 @${ann.timeSec}s] ${ann.note}`;
          shot.qcStatus = 'pending';
          shot.updatedAt = nowIso;
        }

        if (linkedNode) {
          if (!linkedNode.data) linkedNode.data = {};
          linkedNode.data.prompt = rev.nextVisual;
          linkedNode.data.durationSec = rev.nextDuration;
          linkedNode.subtitle = `${rev.nextDuration}s · ${rev.nextCameraMove || linkedNode.data.mode || '已按批注修订'}`;
          touched.push(linkedNode.id);
        }

        const afterSnapshot = {
          shotId: shot?.id || null,
          nodeId: linkedNode?.id || null,
          framing: shot?.framing || '',
          cameraMove: shot?.cameraMove || '',
          durationSec: rev.nextDuration,
          visualPrompt: rev.nextVisual,
          videoPrompt: rev.nextVideo,
          previewUrl: beforeSnapshot.previewUrl,
          notes: String(shot?.notes || ''),
        };

        const diffItem = {
          id: `rdiff_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
          annotationId: ann.id,
          shotId: shot?.id || null,
          shotCode: shot?.code || ann.shotCode || '',
          nodeId: linkedNode?.id || null,
          summary: rev.summary,
          analysisMode,
          annotatedFrameUrl,
          ...(analysisMode === 'rule_fallback'
            ? { fallbackReason }
            : { visualObservation }),
          beforePrompt: beforeSnapshot.visualPrompt || beforeSnapshot.videoPrompt,
          afterPrompt: afterSnapshot.visualPrompt || afterSnapshot.videoPrompt,
          beforePreviewUrl: beforeSnapshot.previewUrl,
          afterPreviewUrl: afterSnapshot.previewUrl,
          beforeSnapshot,
          afterSnapshot,
          status: 'pending_accept',
          createdAt: nowIso,
        };

        ep.reviewDiffs.unshift(diffItem);
        ann.status = 'digested';
        ann.digestedAt = nowIso;
        ann.diffId = diffItem.id;
        createdDiffs.push(diffItem);
      }

      if (createdDiffs.length === 0 && skippedLocked.length > 0) {
        return {
          ok: false,
          code: 'LOCKED_ENTITY',
          status: 'skipped_locked',
          digestedCount: 0,
          skippedLocked,
          error: `已拦截：目标批注所关联的 ${skippedLocked.length} 个镜头/节点均处于锁定定稿状态 (ownership=locked)，未做任何修改。请先由人类解锁。`,
          revision: Number(state.revision || 0),
          actor,
        };
      }

      return commitMutation(
        {
          ok: true,
          digestedCount: createdDiffs.length,
          skippedLocked,
          diffs: createdDiffs,
        },
        [...new Set(touched)]
      );
    }

    case 'animatic_compile_draft': {
      if (!ep) return { ok: false, code: 'NO_ACTIVE_EPISODE', error: '当前没有活跃工作单元/剧集' };
      const wsDir = ctx.workspaceDir || state?.project?.workspaceDir;
      if (!wsDir) {
        return { ok: false, code: 'WORKSPACE_DIR_MISSING', error: '缺少 workspaceDir，无法编译草稿预演' };
      }

      const draftRes = await compileFastDraftAnimatic({
        episode: ep,
        project: state.project,
        workspaceDir: wsDir,
      });
      if (!draftRes.ok) {
        return {
          ok: false,
          code: 'ANIMATIC_COMPILE_FAILED',
          error: draftRes.error || '草稿预演编译失败',
          elapsedMs: draftRes.elapsedMs,
        };
      }

      ctx.pushUndo?.();
      const nowIso = new Date().toISOString();
      ep.draftAnimaticUrl = draftRes.downloadUrl;
      ep.draftAnimaticUpdatedAt = nowIso;

      if (!Array.isArray(state.jobs)) state.jobs = [];
      state.jobs.unshift({
        id: `job_draft_${Date.now().toString(36)}`,
        title: `2秒草稿预演 (${ep.code})`,
        kind: 'export',
        origin: actor,
        shotId: null,
        nodeId: null,
        model: 'FFmpeg Ultrafast 480p ($0)',
        status: 'done',
        progress: 100,
        costUsd: 0,
        detail: `${draftRes.segmentCount} 段 · ${draftRes.durationSec}s · 耗时 ${draftRes.elapsedMs}ms`,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      return commitMutation({
        ok: true,
        ...draftRes,
        draftAnimaticUrl: ep.draftAnimaticUrl,
      });
    }

    case 'code_motion_render': {
      if (!ep) return { ok: false, code: 'NO_ACTIVE_EPISODE', error: '当前没有活跃工作单元/画布' };
      const wsDir = ctx.workspaceDir || state?.project?.workspaceDir;
      if (!wsDir) {
        return { ok: false, code: 'WORKSPACE_DIR_MISSING', error: '缺少 workspaceDir，无法输出代码动效文件' };
      }

      const title = String(args.title || '').trim();
      if (!title) {
        return { ok: false, code: 'INVALID_PARAMS', error: '代码动效标题 title 不能为空' };
      }

      const aspectRatio = String(args.aspectRatio || state.project?.aspectRatio || '16:9');
      const renderRes = await renderCodeMotionGraphic({
        template: String(args.template || 'title_card'),
        title,
        subtitle: String(args.subtitle || ''),
        items: Array.isArray(args.items) ? args.items : [],
        accentColor: String(args.accentColor || '#3b82f6'),
        aspectRatio,
        durationSec: Number(args.durationSec) || 3.5,
        workspaceDir: wsDir,
      });

      if (!renderRes.ok) {
        return {
          ok: false,
          code: 'CODE_MOTION_FAILED',
          error: renderRes.error || '代码动效渲染失败',
        };
      }

      // Best-effort registration into Media Pool if storage is mounted
      let mediaPoolItem = null;
      if (
        ctx.storage &&
        typeof ctx.storage.listMediaPoolFolders === 'function' &&
        typeof ctx.storage.upsertMediaPoolFolder === 'function' &&
        typeof ctx.storage.upsertMediaPoolItems === 'function'
      ) {
        try {
          const pid = String(state.project?.id || '').trim();
          const mediaDir = path.resolve(wsDir, 'media');
          const folders = ctx.storage.listMediaPoolFolders(pid) || [];
          const normDir = process.platform === 'win32' ? mediaDir.toLowerCase() : mediaDir;
          let folder = folders.find(
            (f) => (process.platform === 'win32' ? path.resolve(f.rootPath).toLowerCase() : path.resolve(f.rootPath)) === normDir
          );
          const nowIso = new Date().toISOString();
          if (!folder) {
            const fid = `mpf_${crypto.createHash('sha256').update(`${pid}::${normDir}`).digest('hex').slice(0, 14)}`;
            folder = ctx.storage.upsertMediaPoolFolder({
              id: fid,
              projectId: pid,
              label: 'Project Media',
              rootPath: mediaDir,
              online: true,
              fileCount: 1,
              totalBytes: renderRes.sizeBytes,
              lastScannedAt: nowIso,
              createdAt: nowIso,
            });
          }
          const fileName = path.basename(renderRes.filePath);
          const itemId = `mpi_${crypto.createHash('sha256').update(`${folder.id}::${fileName.toLowerCase()}`).digest('hex').slice(0, 16)}`;
          const stat = fs.statSync(renderRes.filePath);
          mediaPoolItem = {
            id: itemId,
            projectId: pid,
            folderId: folder.id,
            relPath: fileName,
            absPath: renderRes.filePath,
            name: fileName,
            ext: '.mp4',
            kind: 'video',
            sizeBytes: stat.size,
            mtimeMs: Math.floor(stat.mtimeMs),
            durationSec: renderRes.durationSec,
            width: renderRes.width,
            height: renderRes.height,
            codec: 'h264',
            thumbRel: null,
            online: true,
            sha256Head: null,
            updatedAt: nowIso,
          };
          ctx.storage.upsertMediaPoolItems([mediaPoolItem]);
        } catch {
          // non-fatal if media pool tables unavailable
        }
      }

      ctx.pushUndo?.();
      let createdNode = null;
      const touched = [];
      const nowIso = new Date().toISOString();

      if (args.addToCanvas !== false) {
        if (!Array.isArray(ep.canvasNodes)) ep.canvasNodes = [];
        if (!Array.isArray(ep.canvasEdges)) ep.canvasEdges = [];
        const pos = computeNextNodePos(ep, 'video', 'code_motion');
        const nodeId = `n_motion_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
        const take = {
          id: `take_motion_${Date.now().toString(36)}`,
          label: `v1 · ${renderRes.template}`,
          previewUrl: renderRes.mp4Url,
          model: 'Code-to-Video (Local FFmpeg)',
          costUsd: 0,
          createdAt: nowIso,
        };
        createdNode = {
          id: nodeId,
          type: 'video',
          title: `动效字卡 · ${title}`,
          subtitle: `${renderRes.durationSec}s · ${renderRes.template} · $0`,
          x: pos.x,
          y: pos.y,
          refId: null,
          ownership: actor === 'human' ? 'user_edited' : 'agent_draft',
          status: 'done',
          data: {
            prompt: `${renderRes.template}: ${title}${args.subtitle ? ` — ${args.subtitle}` : ''}`,
            model: 'Code-to-Video (Local FFmpeg)',
            mode: 'code_motion',
            template: renderRes.template,
            aspectRatio,
            durationSec: renderRes.durationSec,
            previewUrl: renderRes.mp4Url,
            mp4Url: renderRes.mp4Url,
            svgUrl: renderRes.svgUrl,
            takeHistory: [take],
            activeTakeIndex: 0,
          },
        };
        ep.canvasNodes.push(createdNode);
        touched.push(createdNode.id);

        if (args.connectTo) {
          const dst = findTargetNode(ep, args.connectTo);
          if (dst) {
            ep.canvasEdges.push({
              id: `e_motion_${Date.now().toString(36)}`,
              from: createdNode.id,
              to: dst.id,
              sourceHandle: 'out',
              targetHandle: 'in',
              kind: 'sequence',
              label: '代码动效',
            });
          }
        }
      }

      if (!Array.isArray(state.jobs)) state.jobs = [];
      state.jobs.unshift({
        id: `job_motion_${Date.now().toString(36)}`,
        title: `代码动效 · ${title}`,
        kind: 'video',
        origin: actor,
        shotId: null,
        nodeId: createdNode?.id || null,
        model: 'Code-to-Video (Local FFmpeg)',
        status: 'done',
        progress: 100,
        costUsd: 0,
        detail: `${renderRes.template} · ${renderRes.width}x${renderRes.height} · ${renderRes.durationSec}s · $0`,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      return commitMutation(
        {
          ok: true,
          ...renderRes,
          nodeId: createdNode?.id || null,
          node: createdNode ? serializeNode(createdNode) : null,
          mediaPoolItemId: mediaPoolItem?.id || null,
        },
        touched
      );
    }

    case 'creative_audit': {
      const audit = runCreativeAudit({
        state,
        ep,
        workspaceDir: ctx.workspaceDir || state?.project?.workspaceDir || '',
      });
      return {
        ...audit,
        auditOk: audit.ok,
        ok: true,
        audit,
        revision: Number(state.revision || 0),
        actor,
      };
    }

    case 'script_ingest_and_split': {
      const wsDir = ctx.workspaceDir || state?.project?.workspaceDir || '';
      let buffer = null;
      let fileName = String(args.fileName || '').trim();
      const rawText = String(args.rawText || '');

      if (args.localFilePath) {
        if (!wsDir) {
          return {
            ok: false,
            code: 'WORKSPACE_DIR_MISSING',
            error: '缺少 workspaceDir，无法校验 localFilePath 工作区安全边界',
          };
        }
        const rootAbs = path.resolve(wsDir);
        const rawPath = String(args.localFilePath).trim();
        const candidate = path.isAbsolute(rawPath)
          ? path.resolve(rawPath)
          : path.resolve(rootAbs, rawPath);
        const normRoot = process.platform === 'win32' ? rootAbs.toLowerCase() : rootAbs;
        const normCand = process.platform === 'win32' ? candidate.toLowerCase() : candidate;
        const inWorkspace = normCand === normRoot || normCand.startsWith(normRoot + path.sep);
        if (!inWorkspace) {
          return {
            ok: false,
            code: 'WORKSPACE_CONTAINMENT_VIOLATION',
            error: `安全拦截：localFilePath 必须位于当前项目工作区内 (${rootAbs})`,
          };
        }
        if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) {
          return {
            ok: false,
            code: 'NOT_FOUND',
            error: `未找到工作区内剧本文件: ${rawPath}`,
          };
        }
        buffer = fs.readFileSync(candidate);
        if (!fileName) fileName = path.basename(candidate);
      } else if (!rawText.trim()) {
        return {
          ok: false,
          code: 'INVALID_PARAMS',
          error: '请提供 rawText 剧本正文或工作区内的 localFilePath',
        };
      }

      ctx.pushUndo?.();
      const result = await ingestAndSplitScript({
        fileName: fileName || 'script.txt',
        buffer,
        rawText,
        state,
        splitEpisodes: args.splitEpisodes !== false,
        autoUnderstand: args.autoUnderstand !== false,
        agentConfig: ctx.agentConfig || null,
        workspaceDir: wsDir,
      });
      if (!result.ok) {
        return {
          ...result,
          code: 'SCRIPT_INGEST_FAILED',
          revision: Number(state.revision || 0),
          actor,
        };
      }
      return commitMutation(result);
    }

    case 'script_extract_assets': {
      const scope = args.scope === 'all' ? 'all' : 'episode';
      ctx.pushUndo?.();
      const result = await extractAssetsFromScripts({
        state,
        ep,
        scope,
        agentConfig: ctx.agentConfig || null,
      });
      if (!result.ok) {
        return {
          ...result,
          code: 'ASSET_EXTRACT_FAILED',
          revision: Number(state.revision || 0),
          actor,
        };
      }
      return commitMutation(result);
    }

    case 'script_generate_storyboard': {
      if (!ep) {
        return { ok: false, code: 'NO_ACTIVE_EPISODE', error: '当前没有活跃工作单元/剧集' };
      }
      if (!String(ep.scriptMd || '').trim() && (!Array.isArray(ep.breakdown) || ep.breakdown.length === 0)) {
        return {
          ok: false,
          code: 'EMPTY_SCRIPT',
          error: '当前分集尚未写入剧本，请先上传或填写剧本',
        };
      }
      ctx.pushUndo?.();
      const result = await generateStoryboardFromScript({
        state,
        ep,
        targetShotCount: Number(args.targetShotCount) || 0,
        syncToCanvas: args.syncToCanvas !== false,
        agentConfig: ctx.agentConfig || null,
      });
      if (!result.ok) {
        return {
          ...result,
          code: 'STORYBOARD_GENERATE_FAILED',
          revision: Number(state.revision || 0),
          actor,
        };
      }
      const touched = (ep.canvasNodes || [])
        .filter((n) => n.ownership !== 'locked' && (n.type === 'shot' || n.type === 'script'))
        .map((n) => n.id);
      return commitMutation(result, touched);
    }

    case 'director_production_brief': {
      const wsDir = ctx.workspaceDir || state.project?.workspaceDir || '';
      const assets = Array.isArray(state.assets) ? state.assets : [];
      const shots = Array.isArray(ep?.shots) ? ep.shots : [];
      const nodes = Array.isArray(ep?.canvasNodes) ? ep.canvasNodes : [];
      const edges = Array.isArray(ep?.canvasEdges) ? ep.canvasEdges : [];

      const isRasterMedia = (url) => /\.(png|jpe?g|webp|mp4|mov|webm)(\?|$)/i.test(String(url || ''));
      const lockedAssets = assets.filter((a) => a.ownership === 'locked');
      const rasterAssets = assets.filter((a) => isRasterMedia(a.previewUrl));
      const lockedShots = shots.filter((s) => s.ownership === 'locked');
      const unrenderedShots = shots
        .filter((s) => !isRasterMedia(s.previewUrl))
        .map((s) => ({ id: s.id, code: s.code, title: s.title, ownership: s.ownership }));

      const audit = runCreativeAudit({ state, ep, workspaceDir: wsDir });

      const recommendedNextSteps = [];
      if (!String(ep?.scriptMd || '').trim()) {
        recommendedNextSteps.push({
          priority: 1,
          stage: 'script',
          action: '当前分集尚未有剧本正文，先导入或编写剧本',
          suggestedTool: 'episode_bootstrap_pipeline',
        });
      }
      if (assets.length === 0) {
        recommendedNextSteps.push({
          priority: 2,
          stage: 'assets',
          action: '从剧本抽取核心角色/场景资产并建立视觉锚点',
          suggestedTool: 'script_extract_assets',
        });
      } else if (lockedAssets.length === 0 || rasterAssets.length === 0) {
        recommendedNextSteps.push({
          priority: 2,
          stage: 'assets',
          action: '为关键角色/场景生成定妆参考图并由人类导演锁定，确保出图出片一致性',
          suggestedTool: 'asset_upsert',
        });
      }
      if (shots.length === 0 && String(ep?.scriptMd || '').trim()) {
        recommendedNextSteps.push({
          priority: 3,
          stage: 'storyboard',
          action: '基于当前剧本与资产生成分镜表并同步无限画布',
          suggestedTool: 'script_generate_storyboard',
        });
      } else if (unrenderedShots.length > 0) {
        recommendedNextSteps.push({
          priority: 3,
          stage: 'render',
          action: `尚有 ${unrenderedShots.length} 个镜头未生成真实画面/视频（将自动注入 @资产 多图参考）`,
          suggestedTool: 'canvas_run_node',
        });
      }
      if (audit.errorCount > 0) {
        recommendedNextSteps.push({
          priority: 1,
          stage: 'audit',
          action: `视听自检发现 ${audit.errorCount} 项 ERROR，建议先修复再出片交付`,
          suggestedTool: 'creative_audit',
        });
      }
      if (shots.length > 0 && audit.errorCount === 0) {
        recommendedNextSteps.push({
          priority: 4,
          stage: 'export',
          action: '导出自包含剪映专业版草稿或成片 MP4',
          suggestedTool: 'export_deliverable',
        });
      }

      return {
        ok: true,
        revision: Number(state.revision || 0),
        actor,
        project: {
          id: state.project?.id,
          title: state.project?.title,
          workspaceLens: state.project?.workspaceLens,
          aspectRatio: state.project?.aspectRatio,
          mode: state.project?.mode || 'copilot',
          activeEpisodeCode: ep?.code || null,
          activeEpisodeTitle: ep?.title || null,
        },
        readiness: {
          hasScript: Boolean(String(ep?.scriptMd || '').trim()),
          scriptCharCount: String(ep?.scriptMd || '').trim().length,
          sceneCount: Array.isArray(ep?.breakdown) ? ep.breakdown.length : 0,
          assetCount: assets.length,
          lockedAssetCount: lockedAssets.length,
          rasterAssetRefCount: rasterAssets.length,
          shotCount: shots.length,
          lockedShotCount: lockedShots.length,
          renderedShotCount: shots.length - unrenderedShots.length,
          unrenderedShotCount: unrenderedShots.length,
          canvasNodeCount: nodes.length,
          canvasEdgeCount: edges.length,
          consistencyLockActive: Boolean(ep?.consistencyLock?.locked),
        },
        unrenderedShots: unrenderedShots.slice(0, 20),
        pendingApprovalCount: Array.isArray(state.pendingApprovals) ? state.pendingApprovals.length : 0,
        audit: {
          ok: audit.ok,
          score: audit.score,
          errorCount: audit.errorCount,
          warningCount: audit.warningCount,
          ...(args.includeAuditIssues !== false ? { issues: audit.issues } : {}),
        },
        recommendedNextSteps,
      };
    }

    case 'episode_bootstrap_pipeline': {
      const wsDir = ctx.workspaceDir || state.project?.workspaceDir || '';
      const stopAfterAssets = Boolean(args.stopAfterAssets);
      const syncToCanvas = args.syncToCanvas !== false;
      const dryRun = Boolean(args.dryRun);
      const incomingScript = typeof args.scriptMd === 'string' && args.scriptMd.trim() ? args.scriptMd.trim() : '';

      const existingScript = String(ep?.scriptMd || '').trim();
      if (!incomingScript && !existingScript) {
        return {
          ok: false,
          code: 'EMPTY_SCRIPT',
          error: '当前分集无剧本正文，请传入 scriptMd 或先在剧本室输入剧本。',
        };
      }

      const lockedAssetsCount = (state.assets || []).filter((a) => a.ownership === 'locked').length;
      const lockedShotsCount = (ep?.shots || []).filter((s) => s.ownership === 'locked').length;
      const lockedNodesCount = (ep?.canvasNodes || []).filter((n) => n.ownership === 'locked').length;

      const plannedSteps = [
        ...(incomingScript ? ['1. 导入/拆解新剧本并提取顺场表'] : ['1. 复用当前分集剧本正文']),
        `2. 抽取并补齐缺失角色/场景资产（严格跳过 ${lockedAssetsCount} 个已锁定资产）`,
        ...(stopAfterAssets
          ? ['3. 暂停在资产定妆阶段，等待人类导演审核定妆图并锁定']
          : [
              `3. 生成分镜表${syncToCanvas ? '并同步无限画布' : ''}（严格保护 ${lockedShotsCount} 个锁定镜头与 ${lockedNodesCount} 个锁定节点）`,
              '4. 执行确定性视听自检 (creative_audit)',
            ]),
      ];

      if (dryRun) {
        return {
          ok: true,
          dryRun: true,
          revision: Number(state.revision || 0),
          actor,
          plannedSteps,
          protectedLocked: {
            assets: lockedAssetsCount,
            shots: lockedShotsCount,
            canvasNodes: lockedNodesCount,
          },
        };
      }

      ctx.pushUndo?.();
      const stageReports = [];

      if (incomingScript) {
        const ingestRes = await ingestAndSplitScript({
          fileName: String(args.fileName || 'script.md'),
          buffer: null,
          rawText: incomingScript,
          state,
          splitEpisodes: false,
          autoUnderstand: true,
          agentConfig: ctx.agentConfig || null,
          workspaceDir: wsDir,
        });
        if (!ingestRes.ok) {
          return {
            ...ingestRes,
            code: 'PIPELINE_SCRIPT_INGEST_FAILED',
            revision: Number(state.revision || 0),
            actor,
          };
        }
        stageReports.push({ stage: 'script_ingest', ok: true, summary: ingestRes.summary || '剧本解析完成' });
      }

      const activeEp = resolveEpisode(ctx, state);
      const assetRes = await extractAssetsFromScripts({
        state,
        ep: activeEp,
        scope: 'episode',
        agentConfig: ctx.agentConfig || null,
      });
      if (!assetRes.ok) {
        return {
          ...assetRes,
          code: 'PIPELINE_ASSET_EXTRACT_FAILED',
          stageReports,
          revision: Number(state.revision || 0),
          actor,
        };
      }
      stageReports.push({
        stage: 'asset_extract',
        ok: true,
        addedCount: assetRes.addedCount ?? assetRes.createdCount ?? 0,
        summary: assetRes.summary || '资产抽取完成',
      });

      let touched = [];
      if (!stopAfterAssets) {
        const sbRes = await generateStoryboardFromScript({
          state,
          ep: activeEp,
          targetShotCount: Number(args.targetShotCount) || 0,
          syncToCanvas,
          agentConfig: ctx.agentConfig || null,
        });
        if (!sbRes.ok) {
          return {
            ...sbRes,
            code: 'PIPELINE_STORYBOARD_FAILED',
            stageReports,
            revision: Number(state.revision || 0),
            actor,
          };
        }
        stageReports.push({
          stage: 'storyboard_generate',
          ok: true,
          shotCount: activeEp?.shots?.length || 0,
          summary: sbRes.summary || '分镜与画布同步完成',
        });
        touched = (activeEp?.canvasNodes || [])
          .filter((n) => n.ownership !== 'locked' && (n.type === 'shot' || n.type === 'script'))
          .map((n) => n.id);
      }

      const audit = runCreativeAudit({ state, ep: activeEp, workspaceDir: wsDir });
      stageReports.push({
        stage: 'creative_audit',
        ok: audit.ok,
        score: audit.score,
        errorCount: audit.errorCount,
        warningCount: audit.warningCount,
      });

      return commitMutation(
        {
          ok: true,
          stoppedAfterAssets: stopAfterAssets,
          stageReports,
          audit: {
            ok: audit.ok,
            score: audit.score,
            errorCount: audit.errorCount,
            warningCount: audit.warningCount,
            summaryForAgent: audit.summaryForAgent,
          },
          summary: stopAfterAssets
            ? '已完成剧本解析与资产抽取，已暂停等待人类导演审核定妆图并锁定。'
            : `整集垂直编排完成：当前 ${activeEp?.shots?.length || 0} 镜，视听自检 ${audit.score}/100。`,
        },
        touched
      );
    }

    case 'asset_compile_preview': {
      const preview = await compileAssetsPreview({
        state,
        scope: ['all', 'episode_patch'].includes(args.scope) ? args.scope : 'episode',
        episodeId: args.episodeId || ep?.id || '',
        brain: args.brain || 'auto',
        agentConfig: ctx.agentConfig || null,
        cliAgentId: args.cliAgentId || '',
        onProgress: ctx.onCompilerProgress || null,
      });
      if (!preview.ok) {
        return { ...preview, code: 'ASSET_COMPILE_FAILED', revision: Number(state.revision || 0), actor };
      }
      cacheAssetPreview(preview);
      return {
        ...preview,
        revision: Number(state.revision || 0),
        actor,
        summary: `资产编译预览完成（${preview.brainLabel}）：新增 ${preview.stats.addedCount}、更新 ${preview.stats.updatedCount}、跳过锁定 ${preview.stats.skippedLockedCount}、疑似提案 ${preview.stats.proposalCount} 条。`,
      };
    }

    case 'asset_compile_apply': {
      const preview = args.preview || (args.compileId ? ASSET_PREVIEW_CACHE.get(args.compileId) : null);
      if (!preview) {
        return {
          ok: false,
          code: 'PREVIEW_NOT_FOUND',
          error: '未找到对应的资产编译预览（请先运行 asset_compile_preview 或直接传入 preview 对象）',
          revision: Number(state.revision || 0),
          actor,
        };
      }
      ctx.pushUndo?.();
      const applied = applyAssetCompilePreview({
        state,
        preview,
        acceptedIds: Array.isArray(args.acceptedIds) ? args.acceptedIds : null,
        droppedIds: Array.isArray(args.droppedIds) ? args.droppedIds : [],
        approvedMerges: Array.isArray(args.approvedMerges) ? args.approvedMerges : [],
      });
      if (!applied.ok) {
        return { ...applied, code: 'ASSET_APPLY_FAILED', revision: Number(state.revision || 0), actor };
      }
      if (args.compileId) ASSET_PREVIEW_CACHE.delete(args.compileId);
      return commitMutation(
        {
          ...applied,
          summary: `资产编译已落库：新增 ${applied.addedCount}、更新 ${applied.updatedCount}、合并 ${applied.mergedCount}、跳过锁定 ${applied.skippedLockedCount}（当前共 ${applied.totalAssets} 项资产）。`,
        },
        []
      );
    }

    case 'asset_merge_entities': {
      ctx.pushUndo?.();
      const merged = mergeAssetEntities(state, {
        targetId: String(args.targetId || ''),
        sourceIds: Array.isArray(args.sourceIds) ? args.sourceIds.map(String) : [],
      });
      if (!merged.ok) {
        return { ...merged, code: 'ASSET_MERGE_FAILED', revision: Number(state.revision || 0), actor };
      }
      return commitMutation(
        {
          ...merged,
          summary: `已将 ${merged.mergedCount} 项重复资产合并至「${merged.targetName}」，级联更新了 ${merged.updatedShots} 个镜头引用。`,
        },
        []
      );
    }

    case 'storyboard_compile_episode': {
      const targetEp =
        (args.episodeId && (state.episodes || []).find((e) => e.id === args.episodeId || e.code === args.episodeId)) ||
        ep;
      if (!targetEp) {
        return { ok: false, code: 'EPISODE_NOT_FOUND', error: '未找到目标分集', revision: Number(state.revision || 0), actor };
      }
      const dryRun = Boolean(args.dryRun);
      if (!dryRun) ctx.pushUndo?.();

      const res = await compileEpisodeStoryboard({
        state,
        ep: targetEp,
        sceneIds: Array.isArray(args.sceneIds) ? args.sceneIds : null,
        instruction: String(args.instruction || ''),
        brain: args.brain || 'auto',
        agentConfig: ctx.agentConfig || null,
        cliAgentId: args.cliAgentId || '',
        dryRun,
        syncToCanvas: args.syncToCanvas !== false,
        onProgress: ctx.onCompilerProgress || null,
      });

      if (dryRun) {
        return { ...res, revision: Number(state.revision || 0), actor };
      }

      const touched = (targetEp.canvasNodes || [])
        .filter((n) => n.ownership !== 'locked' && (n.type === 'shot' || n.type === 'script'))
        .map((n) => n.id);

      return commitMutation(
        {
          ...res,
          summary: `逐场分镜编译完成（${res.brainLabel}）：成功 ${res.succeededScenes}/${res.totalScenes} 场、共 ${res.totalShots} 镜，对白覆盖率 ${Math.round((res.audit?.dialogueCoverageRate ?? 1) * 100)}%。`,
        },
        touched
      );
    }

    case 'storyboard_compile_scene': {
      const targetEp =
        (args.episodeId && (state.episodes || []).find((e) => e.id === args.episodeId || e.code === args.episodeId)) ||
        ep;
      if (!targetEp) {
        return { ok: false, code: 'EPISODE_NOT_FOUND', error: '未找到目标分集', revision: Number(state.revision || 0), actor };
      }
      const dryRun = Boolean(args.dryRun);
      if (!dryRun) ctx.pushUndo?.();

      const res = await compileSceneStoryboard({
        state,
        ep: targetEp,
        sceneId: String(args.sceneId || ''),
        instruction: String(args.instruction || ''),
        brain: args.brain || 'auto',
        agentConfig: ctx.agentConfig || null,
        cliAgentId: args.cliAgentId || '',
        dryRun,
        syncToCanvas: args.syncToCanvas !== false,
      });
      if (!res.ok) {
        return { ...res, code: 'SCENE_COMPILE_FAILED', revision: Number(state.revision || 0), actor };
      }
      if (dryRun) {
        return { ...res, revision: Number(state.revision || 0), actor };
      }
      const touched = (targetEp.canvasNodes || [])
        .filter((n) => n.ownership !== 'locked' && n.type === 'shot')
        .map((n) => n.id);
      return commitMutation(
        {
          ...res,
          summary: `单场 ${res.sceneCode} 拆镜完成：产出 ${res.createdShotsCount} 镜（保留锁定 ${res.skippedLockedCount} 镜），对白覆盖率 ${Math.round((res.check?.dialogueCoverageRate ?? 1) * 100)}%。`,
        },
        touched
      );
    }

    case 'storyboard_audit_episode': {
      const targetEp =
        (args.episodeId && (state.episodes || []).find((e) => e.id === args.episodeId || e.code === args.episodeId)) ||
        ep;
      if (!targetEp) {
        return { ok: false, code: 'EPISODE_NOT_FOUND', error: '未找到目标分集', revision: Number(state.revision || 0), actor };
      }
      ensureEpisodeScenes(targetEp, state.assets || []);
      const audit = auditEpisodeStoryboard({ ep: targetEp, assets: state.assets || [] });
      return {
        ok: true,
        episodeId: targetEp.id,
        episodeCode: targetEp.code,
        audit,
        revision: Number(state.revision || 0),
        actor,
        summary: `分镜确定性体检完成：对白覆盖 ${audit.coveredDialogues}/${audit.totalDialogues}（${Math.round(audit.dialogueCoverageRate * 100)}%），硬伤 ${audit.hardIssueCount} 条，软建议 ${audit.softIssueCount} 条，预估总时长 ${audit.estimatedTotalSec}s。`,
      };
    }

    default:
      return { ok: false, code: 'UNKNOWN_TOOL', error: `未知工具: ${toolName}` };
  }
}
