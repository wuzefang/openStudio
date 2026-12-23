/**
 * Auteur — Native Creative Agent Harness: Tool Executor & Co-pilot Live Approval Suspend/Resume
 *
 * Responsibilities:
 *   1. Strict tool argument parsing & JSON-schema validation (`parseAndValidateToolArgs`)
 *   2. Co-pilot live approval waiter registry (`waitForApprovalDecision`, `notifyApprovalResolved`, ...)
 *   3. Human-readable tool start/result summaries & compact argument previews
 *   4. Mixed parallel (consecutive read-only) / sequential (mutating) batch execution with
 *      live Co-pilot suspend/resume, AbortSignal propagation, and creative-mutation tracking
 *
 * Zero third-party npm dependencies. Pure Node 22 ESM.
 */

const CREATIVE_MUTATION_EXACT_TOOLS = new Set([
  'review_digest_annotations',
  'local_video_deconstruct',
  'asset_upsert',
  'asset_delete',
  'media_pool_to_canvas',
  'code_motion_render',
]);

// ============================================================================
// 1. Co-pilot Approval Live Waiter Registry
// ============================================================================

/** @type {Map<string, Set<{ settle: (payload: object) => boolean }>>} */
const approvalWaiters = new Map();

/** Short-TTL buffer for resolutions that arrive right before a waiter registers (prevents lost-wakeup race). */
const recentResolvedDecisions = new Map();
const RECENT_DECISION_TTL_MS = 30000;

function pruneRecentDecisions() {
  const now = Date.now();
  for (const [key, rec] of recentResolvedDecisions.entries()) {
    if (now - rec.ts > RECENT_DECISION_TTL_MS) {
      recentResolvedDecisions.delete(key);
    }
  }
}

/**
 * Suspend the active agent turn until a human resolves `approvalId`, the timeout expires,
 * or `signal` is aborted. Always cleans up timers and abort listeners on settlement.
 *
 * @param {string} approvalId
 * @param {{ signal?: AbortSignal, timeoutMs?: number }} [options]
 * @returns {Promise<{ decision: 'approved' | 'rejected' | 'timeout' | 'aborted', result?: any, note?: string }>}
 */
export function waitForApprovalDecision(approvalId, { signal, timeoutMs = 300000 } = {}) {
  const id = String(approvalId || '').trim();
  if (!id) {
    return Promise.resolve({ decision: 'aborted', note: '缺少有效的 approvalId' });
  }
  if (signal?.aborted) {
    return Promise.resolve({ decision: 'aborted', note: '执行已被中止' });
  }
  pruneRecentDecisions();
  const buffered = recentResolvedDecisions.get(id);
  if (buffered) {
    recentResolvedDecisions.delete(id);
    return Promise.resolve(buffered.payload);
  }

  return new Promise((resolve) => {
    let settled = false;
    let timer = null;

    const entry = {
      settle(payload) {
        if (settled) return false;
        settled = true;
        cleanup();
        resolve(payload);
        return true;
      },
    };

    const onAbort = () => {
      entry.settle({ decision: 'aborted', note: '执行已被中止' });
    };

    const cleanup = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
      const bucket = approvalWaiters.get(id);
      if (bucket) {
        bucket.delete(entry);
        if (bucket.size === 0) {
          approvalWaiters.delete(id);
        }
      }
    };

    let bucket = approvalWaiters.get(id);
    if (!bucket) {
      bucket = new Set();
      approvalWaiters.set(id, bucket);
    }
    bucket.add(entry);

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
      timer = setTimeout(() => {
        entry.settle({
          decision: 'timeout',
          note: `等待人类审批超时 (${Math.round(timeoutMs / 1000)}s)`,
        });
      }, timeoutMs);
    }
  });
}

/**
 * Wake any live waiting agent turn(s) blocked on `approvalId`.
 *
 * @param {string} approvalId
 * @param {{ approved: boolean, result?: any, note?: string }} payload
 * @returns {boolean} Whether at least one live waiting turn was resumed
 */
export function notifyApprovalResolved(approvalId, { approved, result, note } = {}) {
  const id = String(approvalId || '').trim();
  if (!id) return false;

  const decisionPayload = {
    decision: approved ? 'approved' : 'rejected',
    ...(result !== undefined ? { result } : {}),
    ...(note !== undefined ? { note } : {}),
  };

  const bucket = approvalWaiters.get(id);
  if (!bucket || bucket.size === 0) {
    pruneRecentDecisions();
    recentResolvedDecisions.set(id, { ts: Date.now(), payload: decisionPayload });
    return false;
  }

  let resumed = 0;
  for (const entry of Array.from(bucket)) {
    if (entry.settle(decisionPayload)) {
      resumed += 1;
    }
  }
  return resumed > 0;
}

/**
 * @param {string} approvalId
 * @returns {boolean}
 */
export function hasPendingApprovalWaiter(approvalId) {
  const id = String(approvalId || '').trim();
  if (!id) return false;
  const bucket = approvalWaiters.get(id);
  return Boolean(bucket && bucket.size > 0);
}

/**
 * Release all currently waiting approval promises cleanly (e.g. on server shutdown or turn reset).
 *
 * @param {string} [reason='aborted']
 * @returns {number} Number of waiters released
 */
export function cancelAllApprovalWaiters(reason = 'aborted') {
  const decision = String(reason || 'aborted');
  const note = decision === 'aborted' ? '所有待审批等待已被取消' : `待审批等待已终止 (${decision})`;
  let released = 0;

  for (const bucket of Array.from(approvalWaiters.values())) {
    for (const entry of Array.from(bucket)) {
      if (entry.settle({ decision, note })) {
        released += 1;
      }
    }
  }
  approvalWaiters.clear();
  return released;
}

// ============================================================================
// 2. Argument Parsing & Schema Validation
// ============================================================================

function summarizeExpectedSchema(schema) {
  const props = schema?.properties && typeof schema.properties === 'object' ? schema.properties : {};
  const requiredSet = new Set(Array.isArray(schema?.required) ? schema.required : []);
  const parts = [];

  for (const [key, def] of Object.entries(props)) {
    const reqMark = requiredSet.has(key) ? '*' : '';
    const typeLabel =
      Array.isArray(def?.enum) && def.enum.length > 0
        ? `enum(${def.enum.join('|')})`
        : def?.type || 'any';
    parts.push(`${key}${reqMark}: ${typeLabel}`);
  }
  return parts.length > 0 ? parts.join(', ') : '(无参数)';
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Parse raw tool arguments and validate them strictly against the catalog command's `inputSchema`.
 * Never silently swallows malformed JSON into `{}`.
 *
 * @param {string} toolName
 * @param {unknown} rawArgs
 * @param {Map<string, any>} catalogByName
 */
export function parseAndValidateToolArgs(toolName, rawArgs, catalogByName) {
  const cmd = catalogByName?.get?.(toolName);
  if (!cmd) {
    return {
      ok: false,
      code: 'UNKNOWN_TOOL',
      error: `未知工具: ${toolName}`,
      hint: '请仅调用已声明的工具列表中的名称',
    };
  }

  const schema = cmd.inputSchema || {};
  const props = isPlainObject(schema.properties) ? schema.properties : {};
  const required = Array.isArray(schema.required) ? schema.required : [];

  let args;
  if (rawArgs === undefined || rawArgs === null) {
    args = {};
  } else if (typeof rawArgs === 'string') {
    const trimmed = rawArgs.trim();
    if (!trimmed) {
      args = {};
    } else {
      try {
        const parsed = JSON.parse(trimmed);
        if (!isPlainObject(parsed)) {
          return {
            ok: false,
            code: 'INVALID_JSON_ARGS',
            error: '工具参数 JSON 解析失败: 顶层参数必须为 JSON 对象',
            rawSnippet: rawArgs.slice(0, 240),
            expectedRequired: [...required],
          };
        }
        args = { ...parsed };
      } catch (err) {
        return {
          ok: false,
          code: 'INVALID_JSON_ARGS',
          error: `工具参数 JSON 解析失败: ${err?.message || String(err)}`,
          rawSnippet: rawArgs.slice(0, 240),
          expectedRequired: [...required],
        };
      }
    }
  } else if (isPlainObject(rawArgs)) {
    args = { ...rawArgs };
  } else {
    return {
      ok: false,
      code: 'INVALID_JSON_ARGS',
      error: `工具参数 JSON 解析失败: 期望对象或 JSON 字符串，实际收到 ${Array.isArray(rawArgs) ? 'array' : typeof rawArgs}`,
      rawSnippet: String(rawArgs).slice(0, 240),
      expectedRequired: [...required],
    };
  }

  const missingFields = [];
  for (const key of required) {
    const val = args[key];
    const propDef = props[key];
    const isEmptyRequiredString =
      typeof val === 'string' && val.trim() === '' && (!propDef?.type || propDef.type === 'string');
    if (val === undefined || val === null || isEmptyRequiredString) {
      missingFields.push(key);
    }
  }

  const typeErrors = [];
  for (const [key, val] of Object.entries(args)) {
    if (val === undefined || val === null) continue;
    const propDef = props[key];
    if (!propDef) continue;

    let typeOk = true;
    const expectedType = propDef.type;

    if (expectedType === 'string') {
      if (typeof val !== 'string') {
        typeOk = false;
        typeErrors.push(`${key}: 期望 string，实际为 ${Array.isArray(val) ? 'array' : typeof val}`);
      }
    } else if (expectedType === 'number' || expectedType === 'integer') {
      let numVal = val;
      if (typeof val === 'string' && val.trim() !== '') {
        const coerced = Number(val.trim());
        if (Number.isFinite(coerced)) {
          numVal = coerced;
          args[key] = coerced;
        }
      }
      if (typeof numVal !== 'number' || !Number.isFinite(numVal)) {
        typeOk = false;
        typeErrors.push(`${key}: 期望有限 ${expectedType}，实际为 ${JSON.stringify(val)}`);
      } else if (expectedType === 'integer' && !Number.isInteger(numVal)) {
        typeOk = false;
        typeErrors.push(`${key}: 期望整数 integer，实际为 ${numVal}`);
      }
    } else if (expectedType === 'boolean') {
      if (typeof val !== 'boolean') {
        typeOk = false;
        typeErrors.push(`${key}: 期望 boolean，实际为 ${Array.isArray(val) ? 'array' : typeof val}`);
      }
    } else if (expectedType === 'array') {
      if (!Array.isArray(val)) {
        typeOk = false;
        typeErrors.push(`${key}: 期望 array，实际为 ${typeof val}`);
      }
    } else if (expectedType === 'object') {
      if (!isPlainObject(val)) {
        typeOk = false;
        typeErrors.push(`${key}: 期望 object，实际为 ${Array.isArray(val) ? 'array' : typeof val}`);
      }
    }

    if (typeOk && Array.isArray(propDef.enum) && propDef.enum.length > 0) {
      if (!propDef.enum.includes(args[key])) {
        typeErrors.push(`${key}: 值 ${JSON.stringify(args[key])} 不在允许枚举 [${propDef.enum.join(', ')}] 中`);
      }
    }
  }

  if (missingFields.length > 0 || typeErrors.length > 0) {
    const fragments = [];
    if (missingFields.length > 0) {
      fragments.push(`缺少必填参数: ${missingFields.join(', ')}`);
    }
    if (typeErrors.length > 0) {
      fragments.push(`参数校验不通过: ${typeErrors.join('；')}`);
    }
    return {
      ok: false,
      code: 'INVALID_TOOL_ARGS',
      error: `${toolName} ${fragments.join('；')}`,
      missingFields,
      typeErrors,
      expectedSchemaSummary: summarizeExpectedSchema(schema),
    };
  }

  return { ok: true, args };
}

// ============================================================================
// 3. Compact Args Preview & Human-Readable Tool Summaries (All 45+ Tools)
// ============================================================================

function truncateText(text, maxLen) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (s.length <= maxLen) return s;
  return `${s.slice(0, Math.max(1, maxLen - 1))}…`;
}

function formatPreviewValue(val) {
  if (typeof val === 'string') {
    return JSON.stringify(truncateText(val, 44));
  }
  if (typeof val === 'number' || typeof val === 'boolean') {
    return String(val);
  }
  if (Array.isArray(val)) {
    if (val.length === 0) return '[]';
    const allShortPrimitives =
      val.length <= 3 &&
      val.every((v) => typeof v === 'number' || typeof v === 'boolean' || (typeof v === 'string' && v.length <= 18));
    if (allShortPrimitives) {
      return `[${val.map((v) => (typeof v === 'string' ? JSON.stringify(v) : String(v))).join(', ')}]`;
    }
    return `[${val.length}项]`;
  }
  if (isPlainObject(val)) {
    const keys = Object.keys(val);
    if (keys.length === 0) return '{}';
    return `{${keys.slice(0, 3).join(',')}${keys.length > 3 ? ',…' : ''}}`;
  }
  return String(val);
}

/**
 * Produce a concise single-line preview of tool arguments for trace / UI display.
 *
 * @param {unknown} args
 * @param {number} [maxLen=220]
 * @returns {string}
 */
export function compactArgsPreview(args, maxLen = 220) {
  if (args === undefined || args === null) return '';
  if (typeof args === 'string') {
    return truncateText(args, maxLen);
  }
  if (!isPlainObject(args)) {
    return truncateText(JSON.stringify(args), maxLen);
  }

  const pairs = [];
  for (const [key, val] of Object.entries(args)) {
    if (val === undefined || val === null || key.startsWith('_')) continue;
    pairs.push(`${key}=${formatPreviewValue(val)}`);
  }
  if (pairs.length === 0) return '';
  return truncateText(pairs.join(', '), maxLen);
}

export function formatToolStartSummary(name, args = {}) {
  switch (name) {
    // Project & Workspace
    case 'project_list':
      return '正在列出本地创作项目列表…';
    case 'project_create':
      return `正在新建 [${args?.workspaceLens || 'free_canvas'}] 项目「${args?.title || '未命名项目'}」…`;
    case 'project_switch':
      return `正在切换至项目 ${args?.projectId || ''}…`;
    case 'workspace_overview':
      return '正在读取当前工作区完整状态概览…';
    case 'workspace_undo':
      return '正在撤销上一步工作区变更…';
    case 'workspace_redo':
      return '正在重做工作区变更…';

    // Infinite Canvas
    case 'canvas_get':
      return '正在读取当前画布节点与连线拓扑…';
    case 'canvas_batch_build': {
      const nCount = Array.isArray(args?.nodes) ? args.nodes.length : 0;
      const eCount = Array.isArray(args?.edges) ? args.edges.length : 0;
      return `正在原子搭建 ${nCount} 节点 / ${eCount} 连线工作流…`;
    }
    case 'canvas_add_node':
      return `正在新增 [${args?.type || 'node'}]「${args?.title || '节点'}」…`;
    case 'canvas_update_node':
      return `正在优化节点 ${args?.nodeId || ''} 参数与提示词…`;
    case 'canvas_delete_node':
      return args?.clearAll ? '正在清空画布非锁定节点…' : `正在删除节点 ${args?.nodeId || ''}…`;
    case 'canvas_connect':
      return `正在连接节点 ${args?.from || ''} → ${args?.to || ''}…`;
    case 'canvas_disconnect':
      return `正在断开画布连线 ${args?.edgeId || `${args?.from || ''}→${args?.to || ''}`}…`;
    case 'canvas_auto_layout':
      return '正在重新整理画布拓扑排布…';
    case 'canvas_run_node':
      return args?.runAll ? '正在批量调度多模态模型执行画布节点…' : `正在调度模型运行节点 ${args?.nodeId || ''}…`;
    case 'canvas_select_take':
      return `正在为节点 ${args?.nodeId || ''} 切换定稿版本 Take #${Number(args?.takeIndex ?? 0) + 1}…`;
    case 'canvas_spawn_ab':
      return `正在从节点 ${args?.sourceNodeId || ''} 派生 A/B 对比分支…`;
    case 'canvas_set_lock':
      return `正在${args?.locked === false ? '解锁' : '锁定'} ${args?.entityType || 'node'} ${args?.entityId || ''}…`;
    case 'canvas_set_consistency_lock':
      return '正在更新画面风格与角色一致性锁…';

    // Assets, Bible, Script & Storyboard
    case 'asset_list':
      return `正在读取资产库${args?.kind ? ` (${args.kind})` : ''}…`;
    case 'asset_upsert':
      return `正在维护 [${args?.kind || 'asset'}] 资产「${args?.name || ''}」…`;
    case 'asset_delete':
      return `正在删除资产 ${args?.assetId || ''}…`;
    case 'bible_update':
      return '正在更新项目圣经与全局视觉设定…';
    case 'script_update':
      return `正在更新当前剧本正文${args?.title ? `「${args.title}」` : ''}…`;
    case 'shot_upsert':
      return `正在维护分镜 ${args?.code || args?.shotId || '新镜头'}…`;
    case 'shot_delete':
      return `正在删除分镜 ${args?.shotId || args?.code || ''}…`;
    case 'storyboard_compose_shot_group':
      return `正在编排镜头导演卡 ${args?.code || args?.shotId || ''}（多模态分镜组）…`;
    case 'storyboard_auto_bind_assets':
      return args?.shotId || args?.code
        ? `正在为分镜 ${args.code || args.shotId} 自动绑定参考资产…`
        : '正在为全集分镜自动绑定参考资产…';
    case 'episode_create_batch':
      return `正在批量创建 ${args?.count || args?.episodes?.length || 1} 个分集…`;
    case 'episode_switch':
      return `正在切换活跃分集 ${args?.episodeId || args?.code || ''}…`;

    // Audio, Jobs, Approvals & Export
    case 'audio_clip_upsert':
      return `正在维护 [${args?.track || 'audio'}] 音轨片段「${args?.title || ''}」…`;
    case 'job_list':
      return '正在查询后台生成任务与待审批队列…';
    case 'job_action':
      return `正在对任务 ${args?.jobId || ''} 执行 ${args?.action || '操作'}…`;
    case 'approval_resolve':
      return `正在${args?.approve ? '批准' : '拒绝'}审批项 ${args?.approvalId || ''}…`;
    case 'export_deliverable':
      return `正在导出 ${String(args?.format || 'mp4').toUpperCase()} 交付物…`;

    // Local Creative OS & Review-as-Creation
    case 'media_pool_list':
      return `正在检索本地媒体池${args?.search ? `「${truncateText(args.search, 24)}」` : ''}…`;
    case 'media_pool_mount':
      return `正在挂载并索引本地素材目录「${args?.label || truncateText(args?.folderPath || '', 36)}」…`;
    case 'media_pool_to_canvas': {
      const count = Array.isArray(args?.itemIds) ? args.itemIds.length : 0;
      return `正在将 ${count} 项媒体池素材零拷贝送入画布…`;
    }
    case 'local_doc_parse':
      return `正在解析本地文档 ${truncateText(args?.absPath || args?.mediaPoolItemId || '', 36)}…`;
    case 'local_media_probe':
      return `正在探测本地媒体编码与时长信息…`;
    case 'local_video_deconstruct':
      return `正在使用本机 FFmpeg 逐镜扒片拆解${args?.title ? `「${args.title}」` : ''}…`;
    case 'review_add_annotation':
      return `正在在 ${Number(args?.timeSec ?? 0).toFixed(1)}s 画面添加审片定位批注…`;
    case 'review_digest_annotations':
      return '正在消化审片批注并修订未锁定镜头与节点…';
    case 'animatic_compile_draft':
      return '正在极速编译 480p 草稿动态预演 MP4…';
    case 'code_motion_render':
      return `正在渲染 [${args?.template || 'title_card'}] 代码动效「${truncateText(args?.title || '', 28)}」…`;

    // Creative Critic / Audit
    case 'creative_audit':
      return '正在执行导演级创作质量与连贯性审计…';

    default:
      return `正在执行 ${name}…`;
  }
}

export function summarizeCommandResult(name, res) {
  if (!res) return { status: 'error', summary: `${name} 无返回结果` };

  if (res.code === 'APPROVAL_REJECTED') {
    return {
      status: 'rejected',
      summary: res.error || `人类已拒绝审批 (${name})`,
    };
  }
  if (res.code === 'ABORTED' || res.aborted) {
    return {
      status: 'aborted',
      summary: res.error || `操作已中止 (${name})`,
    };
  }
  if (res.pendingApproval) {
    const suffix = res.approvalTimedOut ? '（等待超时，仍保留在审批队列）' : '';
    return {
      status: 'pending_approval',
      summary: `Co-pilot 待人类审批 (${res.approvalId})：${res.summary || name}${suffix}`,
    };
  }
  if (res.code === 'LOCKED_ENTITY' || res.status === 'skipped_locked') {
    return {
      status: 'skipped_locked',
      summary: res.error || `跳过锁定项 (${name})`,
    };
  }
  if (res.code === 'MODE_MANUAL_BLOCKED') {
    return {
      status: 'blocked',
      summary: res.error || `Manual 模式拦截 (${name})`,
    };
  }
  if (!res.ok) {
    return {
      status: 'error',
      summary: `${name} 失败：${res.error || res.code || '未知错误'}`,
    };
  }

  switch (name) {
    // Project & Workspace
    case 'project_list':
      return {
        status: 'ok',
        summary: `列出 ${Array.isArray(res.projects) ? res.projects.length : 0} 个项目（当前 ${res.activeProjectId || '-'}）`,
      };
    case 'project_create':
      return {
        status: 'ok',
        summary: `新建项目「${res.title || res.projectId}」(${res.workspaceLens || '-'} · ${res.aspectRatio || '-'})`,
      };
    case 'project_switch':
      return {
        status: 'ok',
        summary: `切换至项目「${res.title || res.activeProjectId}」(rev ${res.revision ?? '-'})`,
      };
    case 'workspace_overview':
      return {
        status: 'ok',
        summary: `读取工作区概览 (rev ${res.revision} · ${res.lens} · ${res.activeEpisode?.canvasNodes?.length || 0} 节点)`,
      };
    case 'workspace_undo':
      return { status: 'ok', summary: `已撤销至 rev ${res.revision ?? '-'}` };
    case 'workspace_redo':
      return { status: 'ok', summary: `已重做至 rev ${res.revision ?? '-'}` };

    // Infinite Canvas
    case 'canvas_get':
      return {
        status: 'ok',
        summary: `读取画布拓扑 (${res.nodes?.length || 0} 节点 / ${res.edges?.length || 0} 连线 · rev ${res.revision ?? '-'})`,
      };
    case 'canvas_batch_build': {
      const nCount = Array.isArray(res.createdNodes) ? res.createdNodes.length : 0;
      const eCount = Number(res.createdEdgesCount || 0);
      const lockNote = res.skippedLockedCount ? `（完整保护 ${res.skippedLockedCount} 个锁定节点）` : '';
      return {
        status: 'ok',
        summary: `原子搭建 ${nCount} 个节点与 ${eCount} 条连线${lockNote}`,
      };
    }
    case 'canvas_add_node':
      return {
        status: 'ok',
        summary: `新增 [${res.node?.type || 'node'}]「${res.node?.title || res.nodeId}」${res.edgesAdded ? ` 并连线 ${res.edgesAdded} 条` : ''}`,
      };
    case 'canvas_update_node':
      return { status: 'ok', summary: `更新节点「${res.node?.title || res.nodeId}」` };
    case 'canvas_delete_node':
      return {
        status: 'ok',
        summary: res.cleared ? `清空画布 ${res.deletedCount} 个非锁定节点` : `删除节点 ${res.deletedNodeId}`,
      };
    case 'canvas_connect':
      return {
        status: 'ok',
        summary: res.alreadyConnected ? `连线已存在 (${res.edgeId})` : `已建立画布连线 ${res.edgeId || ''}`,
      };
    case 'canvas_disconnect':
      return { status: 'ok', summary: `已断开画布连线 (${res.removedCount ?? 1} 条)` };
    case 'canvas_auto_layout':
      return { status: 'ok', summary: `完成 ${res.nodeCount ?? 0} 个节点拓扑排布` };
    case 'canvas_run_node':
      return {
        status: 'ok',
        summary: `真实执行完成 ${res.succeededCount || 1} 个节点${res.failedCount ? `（${res.failedCount} 个失败）` : ''}`,
      };
    case 'canvas_select_take':
      return {
        status: 'ok',
        summary: `节点 ${res.nodeId} 已切换至 Take #${Number(res.activeTakeIndex ?? 0) + 1}`,
      };
    case 'canvas_spawn_ab':
      return {
        status: 'ok',
        summary: `已从 ${res.sourceNodeId} 派生 A/B 对比分支 (${res.nodeA?.id || 'A'} / ${res.nodeB?.id || 'B'})`,
      };
    case 'canvas_set_lock':
      return {
        status: 'ok',
        summary: `${res.entityType || 'entity'} ${res.entityId} 已${res.locked ? '锁定定稿' : '解除锁定'}`,
      };
    case 'canvas_set_consistency_lock':
      return { status: 'ok', summary: `已更新一致性锁配置 (rev ${res.revision ?? '-'})` };

    // Assets, Bible, Script & Storyboard
    case 'asset_list':
      return { status: 'ok', summary: `读取资产库共 ${res.count ?? res.assets?.length ?? 0} 项` };
    case 'asset_upsert':
      return {
        status: 'ok',
        summary: `${res.action === 'updated' ? '更新' : '创建'}资产「${res.asset?.name || res.assetId}」`,
      };
    case 'asset_delete':
      return { status: 'ok', summary: `删除资产「${res.name || res.deletedAssetId}」` };
    case 'bible_update':
      return {
        status: 'ok',
        summary: `更新项目圣经 ${Array.isArray(res.updatedFields) ? res.updatedFields.length : 0} 项设定`,
      };
    case 'script_update':
      return {
        status: 'ok',
        summary: `更新 ${res.episodeCode || '当前集'} 剧本 (${res.scriptLength ?? 0} 字 · ${res.sceneCount ?? 0} 场)`,
      };
    case 'shot_upsert':
      return {
        status: 'ok',
        summary: `${res.action === 'updated' ? '更新' : '新增'}分镜 ${res.shot?.code || res.shotId}`,
      };
    case 'shot_delete':
      return { status: 'ok', summary: `删除分镜 ${res.deletedShotId || ''}` };
    case 'storyboard_compose_shot_group': {
      const syncNote = res.canvasSync?.createdNodes?.length
        ? `（同步画布 ${res.canvasSync.createdNodes.length} 节点）`
        : '';
      return {
        status: 'ok',
        summary: `${res.action === 'updated' ? '更新' : '编排'}导演分镜卡 ${res.shot?.code || res.shotId}${syncNote}`,
      };
    }
    case 'storyboard_auto_bind_assets': {
      const skipped = Array.isArray(res.skippedLocked) && res.skippedLocked.length > 0
        ? `（跳过 ${res.skippedLocked.length} 个锁定项）`
        : '';
      return {
        status: 'ok',
        summary: `自动绑定参考资产完成，更新 ${res.updatedCount ?? 0} 个分镜${skipped}`,
      };
    }
    case 'episode_create_batch':
      return {
        status: 'ok',
        summary: `新增 ${res.addedCount ?? 0} 个分集（共 ${res.totalEpisodes ?? '-'} 集）`,
      };
    case 'episode_switch':
      return {
        status: 'ok',
        summary: `切换至分集 ${res.episodeCode || res.activeEpisodeId}${res.title ? `「${res.title}」` : ''}`,
      };

    // Audio, Jobs, Approvals & Export
    case 'audio_clip_upsert':
      return {
        status: 'ok',
        summary: `${res.action === 'updated' ? '更新' : '新增'} [${res.clip?.track || 'audio'}] 音频「${res.clip?.title || res.clipId}」`,
      };
    case 'job_list':
      return {
        status: 'ok',
        summary: `查询到 ${res.total ?? res.jobs?.length ?? 0} 个任务 · ${res.pendingApprovals?.length || 0} 条待审批`,
      };
    case 'job_action':
      return { status: 'ok', summary: `任务 ${res.jobId} 状态更新为 ${res.status || res.action || 'ok'}` };
    case 'approval_resolve':
      return {
        status: 'ok',
        summary: `审批 ${res.approvalId} 已${res.decision === 'approved' ? '批准执行' : '拒绝'}`,
      };
    case 'export_deliverable':
      return { status: 'ok', summary: `导出 ${String(res.format || '').toUpperCase()} 完成` };

    // Local Creative OS & Review-as-Creation
    case 'media_pool_list':
      return {
        status: 'ok',
        summary: `检索本地媒体池：${res.folderCount ?? 0} 个目录 / ${res.itemCount ?? 0} 项素材`,
      };
    case 'media_pool_mount':
      return {
        status: 'ok',
        summary: `挂载目录「${res.folder?.label || res.folder?.path || ''}」，索引 ${res.itemCount ?? 0} 项素材`,
      };
    case 'media_pool_to_canvas': {
      const shotNote = res.createdShotIds?.length ? ` 与 ${res.createdShotIds.length} 条分镜` : '';
      return {
        status: 'ok',
        summary: `零拷贝导入 ${res.importedCount ?? 0} 个画布节点${shotNote}`,
      };
    }
    case 'local_doc_parse':
      return {
        status: 'ok',
        summary: `解析文档完成 (${res.format || res.ext || 'doc'} · ${res.text?.length ?? 0} 字符)`,
      };
    case 'local_media_probe': {
      const resLabel = res.width && res.height ? `${res.width}x${res.height}` : '';
      const durLabel = Number.isFinite(Number(res.durationSec)) ? `${Number(res.durationSec).toFixed(1)}s` : '';
      const meta = [resLabel, durLabel].filter(Boolean).join(' · ');
      return {
        status: 'ok',
        summary: `媒体探测完成${meta ? ` (${meta})` : ''}`,
      };
    }
    case 'local_video_deconstruct': {
      const shotCount = res.skeleton?.shots?.length ?? 0;
      const nodeCount = res.createdNodeIds?.length ?? 0;
      return {
        status: 'ok',
        summary: `FFmpeg 扒片完成：提取 ${shotCount} 镜关键帧${nodeCount ? `，已编译 ${nodeCount} 个画布节点` : ''}`,
      };
    }
    case 'review_add_annotation':
      return {
        status: 'ok',
        summary: `已添加审片批注${res.shotId ? ` (关联 ${res.shotId})` : ''}，累计 ${res.totalAnnotations ?? 1} 条`,
      };
    case 'review_digest_annotations': {
      const skipped = Array.isArray(res.skippedLocked) && res.skippedLocked.length > 0
        ? `（保护 ${res.skippedLocked.length} 个锁定项）`
        : '';
      return {
        status: 'ok',
        summary:
          res.digestedCount === 0
            ? '当前无待消化的审片批注'
            : `已消化 ${res.digestedCount} 条审片批注并生成 Diff${skipped}`,
      };
    }
    case 'animatic_compile_draft':
      return {
        status: 'ok',
        summary: `草稿动态预演编译完成${res.elapsedMs ? ` (${(res.elapsedMs / 1000).toFixed(1)}s)` : ''}`,
      };
    case 'code_motion_render':
      return {
        status: 'ok',
        summary: `代码动效渲染完成${res.nodeId ? `，已落画布节点 ${res.nodeId}` : ''}`,
      };

    // Creative Critic / Audit
    case 'creative_audit': {
      const scorePart = res.score !== undefined ? `评分 ${res.score}` : '';
      const issueCount = Array.isArray(res.issues)
        ? res.issues.length
        : Array.isArray(res.findings)
          ? res.findings.length
          : res.issueCount;
      const issuePart = issueCount !== undefined ? `${issueCount} 项建议` : '';
      const detail = [scorePart, issuePart].filter(Boolean).join(' · ');
      return {
        status: 'ok',
        summary: res.summary || `创作质量审计完成${detail ? ` (${detail})` : ''}`,
      };
    }

    default:
      return { status: 'ok', summary: `${name} 执行成功 (rev ${res.revision ?? '-'})` };
  }
}

// ============================================================================
// 4. Tool Batch Executor (Parallel Read-Only + Sequential Mutating + Co-pilot Suspend)
// ============================================================================

function isCreativeMutationTool(name, cmd) {
  if (cmd && cmd.mutates === false) return false;
  return (
    name.startsWith('canvas_') ||
    name.startsWith('storyboard_') ||
    name.startsWith('shot_') ||
    CREATIVE_MUTATION_EXACT_TOOLS.has(name)
  );
}

function unwrapApprovedResult(rawResult, approvalId, note) {
  const inner =
    rawResult && typeof rawResult === 'object' && isPlainObject(rawResult.executionResult)
      ? rawResult.executionResult
      : rawResult;

  if (isPlainObject(inner)) {
    return {
      ...inner,
      approvedByHuman: true,
      approvalId,
    };
  }
  return {
    ok: true,
    approvedByHuman: true,
    approvalId,
    ...(note ? { note } : {}),
  };
}

function didCommandMutate(name, cmd, res) {
  if (cmd && cmd.mutates === false) return false;
  if (!res || !res.ok) return false;
  if (res.pendingApproval || res.aborted) return false;
  if (res.status === 'skipped_locked' || res.code === 'LOCKED_ENTITY' || res.code === 'MODE_MANUAL_BLOCKED') {
    return false;
  }
  if (name === 'review_digest_annotations' && res.digestedCount === 0) {
    return false;
  }
  if (name === 'canvas_connect' && res.alreadyConnected === true) {
    return false;
  }
  return true;
}

/**
 * Execute a round's tool calls with:
 *   - Strict argument parsing & schema validation
 *   - Parallel execution for consecutive read-only (`mutates === false`) valid calls
 *   - Strictly sequential execution for mutating calls
 *   - Live Co-pilot approval suspension & resumption via `waitForApprovalDecision`
 *   - Clean AbortSignal cancellation between/during calls
 *
 * @param {object} params
 * @param {Array<{ id: string, name: string, rawArguments?: unknown, arguments?: unknown }>} params.toolCalls
 * @param {number} [params.round=1]
 * @param {Map<string, any>} params.catalogByName
 * @param {(name: string, args: object, ctx: object) => Promise<any>} params.executeCommand
 * @param {object} params.unifiedCtx
 * @param {AbortSignal} [params.signal]
 * @param {boolean} [params.suspendOnApproval=true]
 * @param {number} [params.approvalTimeoutMs=300000]
 * @param {(evt: object) => void} [params.onEvent]
 */
export async function executeToolBatch({
  toolCalls = [],
  round = 1,
  catalogByName,
  executeCommand,
  unifiedCtx,
  signal,
  suspendOnApproval = true,
  approvalTimeoutMs = 300000,
  onEvent,
}) {
  const emit = (evt) => {
    try {
      onEvent?.(evt);
    } catch {
      // Never let telemetry observer errors break tool execution
    }
  };

  // Pre-validate & group consecutive valid read-only calls for parallel execution
  const prepared = toolCalls.map((tc, tIdx) => {
    const rawArgs = tc.rawArguments !== undefined ? tc.rawArguments : tc.arguments;
    const validation = parseAndValidateToolArgs(tc.name, rawArgs, catalogByName);
    const cmd = catalogByName?.get?.(tc.name) || null;
    const stepId = `r${round}_t${tIdx}_${tc.name}`;
    return {
      id: tc.id,
      name: tc.name,
      rawArgs,
      validation,
      cmd,
      stepId,
      isParallelReadOnly: Boolean(validation.ok && cmd && cmd.mutates === false),
    };
  });

  const groups = [];
  for (const item of prepared) {
    const prev = groups[groups.length - 1];
    if (item.isParallelReadOnly && prev?.parallel) {
      prev.items.push(item);
    } else {
      groups.push({ parallel: item.isParallelReadOnly, items: [item] });
    }
  }

  const results = [];
  const traces = [];
  let anyMutated = false;
  let anyCreativeMutation = false;
  let hadPendingUnresolvedApproval = false;

  const runPreparedItem = async (item) => {
    const startedAt = Date.now();
    const { id, name, rawArgs, validation, cmd, stepId } = item;

    if (!validation.ok) {
      const argsPreview = compactArgsPreview(rawArgs);
      emit({
        id: stepId,
        type: 'tool_start',
        phase: 'tool_start',
        round,
        tool: name,
        argsPreview,
        summary: formatToolStartSummary(name, isPlainObject(rawArgs) ? rawArgs : {}),
        status: 'running',
      });

      const durationMs = Date.now() - startedAt;
      const traceMeta = summarizeCommandResult(name, validation);
      emit({
        id: stepId,
        type: 'tool_done',
        phase: 'tool_done',
        round,
        tool: name,
        durationMs,
        argsPreview,
        status: traceMeta.status,
        summary: traceMeta.summary,
      });

      return {
        resultEntry: { id, name, status: traceMeta.status, result: validation, durationMs, mutated: false },
        traceEntry: { tool: name, status: traceMeta.status, summary: traceMeta.summary, durationMs, argsPreview },
        creativeMutated: false,
        unresolvedApproval: false,
      };
    }

    const args = validation.args;
    const argsPreview = compactArgsPreview(args);

    emit({
      id: stepId,
      type: 'tool_start',
      phase: 'tool_start',
      round,
      tool: name,
      argsPreview,
      summary: formatToolStartSummary(name, args),
      status: 'running',
    });

    let cmdRes;
    try {
      const ctxWithSignal = signal ? { ...unifiedCtx, signal } : unifiedCtx;
      cmdRes = await executeCommand(name, args, ctxWithSignal);
    } catch (toolErr) {
      cmdRes = {
        ok: false,
        code: 'TOOL_EXCEPTION',
        error: toolErr?.message || String(toolErr),
      };
    }

    let finalRes = cmdRes;
    let unresolvedApproval = false;

    if (cmdRes?.pendingApproval) {
      const approvalId = String(cmdRes.approvalId || '');
      if (suspendOnApproval && approvalId) {
        // Register waiter BEFORE emitting approval_required to prevent any lost-wakeup race
        const decisionPromise = waitForApprovalDecision(approvalId, {
          signal,
          timeoutMs: approvalTimeoutMs,
        });

        emit({
          id: stepId,
          type: 'approval_required',
          phase: 'approval_required',
          round,
          tool: name,
          approvalId,
          summary: cmdRes.summary || `等待人类审批：${name}`,
          argsPreview,
          status: 'waiting_approval',
        });

        const decision = await decisionPromise;

        if (decision.decision === 'approved') {
          finalRes = unwrapApprovedResult(decision.result, approvalId, decision.note);
          const resumedMeta = summarizeCommandResult(name, finalRes);
          emit({
            id: stepId,
            type: 'approval_resumed',
            phase: 'approval_resumed',
            round,
            tool: name,
            approvalId,
            decision: 'approved',
            summary: `人类已批准执行：${resumedMeta.summary}`,
            status: resumedMeta.status,
          });
        } else if (decision.decision === 'rejected') {
          finalRes = {
            ok: false,
            code: 'APPROVAL_REJECTED',
            approvalId,
            decision: 'rejected',
            error: decision.note || '人类导演已拒绝该操作',
          };
          emit({
            id: stepId,
            type: 'approval_resumed',
            phase: 'approval_resumed',
            round,
            tool: name,
            approvalId,
            decision: 'rejected',
            summary: `人类已拒绝该操作：${decision.note || cmdRes.summary || name}`,
            status: 'rejected',
          });
        } else if (decision.decision === 'timeout') {
          unresolvedApproval = true;
          finalRes = {
            ...cmdRes,
            approvalTimedOut: true,
            note: decision.note || '等待人类审批超时，审批单仍保留在队列中',
          };
          emit({
            id: stepId,
            type: 'approval_resumed',
            phase: 'approval_resumed',
            round,
            tool: name,
            approvalId,
            decision: 'timeout',
            summary: `等待人类审批超时 (${approvalId})：审批单仍保留在队列中`,
            status: 'pending_approval',
          });
        } else {
          unresolvedApproval = true;
          finalRes = {
            ...cmdRes,
            ok: false,
            code: 'ABORTED',
            aborted: true,
            error: decision.note || '等待审批期间任务已中止',
          };
          emit({
            id: stepId,
            type: 'approval_resumed',
            phase: 'approval_resumed',
            round,
            tool: name,
            approvalId,
            decision: decision.decision || 'aborted',
            summary: `等待审批期间已中止 (${approvalId})`,
            status: 'aborted',
          });
        }
      } else {
        unresolvedApproval = true;
      }
    }

    const durationMs = Date.now() - startedAt;
    const traceMeta = summarizeCommandResult(name, finalRes);
    const mutated = didCommandMutate(name, cmd, finalRes);
    const creativeMutated = mutated && isCreativeMutationTool(name, cmd);

    emit({
      id: stepId,
      type: 'tool_done',
      phase: 'tool_done',
      round,
      tool: name,
      durationMs,
      argsPreview,
      status: traceMeta.status,
      summary: traceMeta.summary,
    });

    return {
      resultEntry: { id, name, status: traceMeta.status, result: finalRes, durationMs, mutated },
      traceEntry: { tool: name, status: traceMeta.status, summary: traceMeta.summary, durationMs, argsPreview },
      creativeMutated,
      unresolvedApproval,
    };
  };

  for (const group of groups) {
    if (signal?.aborted) break;

    const outcomes = group.parallel
      ? await Promise.all(group.items.map((item) => runPreparedItem(item)))
      : [await runPreparedItem(group.items[0])];

    for (const out of outcomes) {
      results.push(out.resultEntry);
      traces.push(out.traceEntry);
      if (out.resultEntry.mutated) anyMutated = true;
      if (out.creativeMutated) anyCreativeMutation = true;
      if (out.unresolvedApproval) hadPendingUnresolvedApproval = true;
    }
  }

  return {
    results,
    traces,
    anyMutated,
    anyCreativeMutation,
    hadPendingUnresolvedApproval,
  };
}
