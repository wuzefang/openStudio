/**
 * OpenStudio — Open `SKILL.md` Engine & 4-Layer Transparent Skill Composer (`server/openSkillsEngine.mjs`)
 *
 * Implements the open `agentskills.io` SKILL.md standard with zero framework lock-in:
 *   - Multi-source discovery: Project `./skills` > Mounted NAS/External dirs (`~/.claude/skills`, `~/.codex/skills`, NAS) > Workspace `state.skills` > Built-in Crew Roles
 *   - 3 user freedom modes per crew role: `append` (stack on defaults), `override` (user skills replace defaults), `bypass` (zero framework rules)
 *   - 4 decoupled composable layers: Role Protocol + User Rhythm/Craft Cards + Project Bible & MEMORY.md + 2026 Model Dialect
 *   - Full Prompt Inspector transparency: returns exact compiled `systemPrompt` and `appliedSkills` manifest
 *
 * Zero third-party dependencies. Pure Node 22 ESM.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const BUILTIN_SKILLS_DIR = path.join(__dirname, 'skills', 'builtin');

export const CREW_ROLES = Object.freeze([
  {
    id: 'script_breakdown',
    zh: '剧本统筹 & 顺场拆解',
    en: 'Script Breakdown & 1st AD',
    defaultSkill: 'script-breakdown',
  },
  {
    id: 'concept_art',
    zh: '美术指导 & 概念设计',
    en: 'Production Design & Concept Art',
    defaultSkill: 'concept-art',
  },
  {
    id: 'asset_extractor',
    zh: '资产提取 & 选角定妆',
    en: 'Asset Extractor & Casting',
    defaultSkill: 'asset-extractor',
  },
  {
    id: 'storyboard_dp',
    zh: '分镜导演 & 摄影指导 (DP)',
    en: 'Storyboard Director & DP',
    defaultSkill: 'storyboard-dp',
  },
  {
    id: 'hybrid_vfx',
    zh: '实拍+AI 混制 & V2V 视效',
    en: 'Hybrid Live-Action + AI VFX',
    defaultSkill: 'hybrid-vfx',
  },
  {
    id: 'editorial_sound',
    zh: '剪辑节奏 & 声音设计',
    en: 'Editorial Pacing & Sound',
    defaultSkill: 'editorial-sound',
  },
  {
    id: 'review_critic',
    zh: '审片监制 & 连戏 Critic',
    en: 'Dailies Review & Critic',
    defaultSkill: 'review-critic',
  },
]);

const VALID_MODES = new Set(['append', 'override', 'bypass']);
const VALID_KINDS = new Set(['role', 'rhythm', 'dialect', 'custom']);

function stripQuotes(v) {
  const s = String(v ?? '').trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1);
  }
  return s;
}

function parseInlineArray(raw) {
  const inner = String(raw || '').trim().replace(/^\[/, '').replace(/\]$/, '').trim();
  if (!inner) return [];
  return inner
    .split(',')
    .map((x) => stripQuotes(x))
    .filter(Boolean);
}

/**
 * Lightweight zero-dependency YAML frontmatter parser for `SKILL.md` files.
 */
export function parseSkillMarkdown(rawText, meta = {}) {
  const text = String(rawText || '').replace(/\r\n/g, '\n');
  const fmMatch = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  const frontmatter = {};
  let body = text.trim();

  if (fmMatch) {
    const fmLines = fmMatch[1].split('\n');
    body = fmMatch[2].trim();
    let currentKey = null;
    let currentSubMap = null;

    for (const rawLine of fmLines) {
      if (!rawLine.trim() || rawLine.trim().startsWith('#')) continue;

      // Indented array item: "  - foo"
      const listItem = rawLine.match(/^\s+-\s+(.+)$/);
      if (listItem && currentKey) {
        if (!Array.isArray(frontmatter[currentKey])) frontmatter[currentKey] = [];
        frontmatter[currentKey].push(stripQuotes(listItem[1]));
        continue;
      }

      // Indented sub-object entry (e.g. pacing: \n  avg_shot_sec: 3.2)
      const subKv = rawLine.match(/^\s{2,}([a-zA-Z0-9_-]+):\s*(.*)$/);
      if (subKv && currentKey && currentSubMap) {
        const val = stripQuotes(subKv[2]);
        currentSubMap[subKv[1]] = val === 'true' ? true : val === 'false' ? false : Number.isFinite(Number(val)) && val !== '' ? Number(val) : val;
        continue;
      }

      // Top-level key: value
      const kv = rawLine.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
      if (kv) {
        const key = kv[1];
        const valRaw = kv[2].trim();
        currentKey = key;
        currentSubMap = null;
        if (!valRaw) {
          if (key === 'pacing' || key === 'gates') {
            frontmatter[key] = {};
            currentSubMap = frontmatter[key];
          } else {
            frontmatter[key] = [];
          }
        } else if (valRaw.startsWith('[') && valRaw.endsWith(']')) {
          frontmatter[key] = parseInlineArray(valRaw);
        } else if (valRaw === 'true' || valRaw === 'false') {
          frontmatter[key] = valRaw === 'true';
        } else {
          frontmatter[key] = stripQuotes(valRaw);
        }
      }
    }
  }

  const fallbackSlug = meta.fallbackSlug || `skill_${Date.now().toString(36)}`;
  const name = String(frontmatter.name || fallbackSlug)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '') || fallbackSlug;

  const headingMatch = body.match(/^#\s+(.+)$/m);
  const title = String(frontmatter.title || (headingMatch ? headingMatch[1].trim() : name)).trim();
  const titleEn = String(frontmatter.title_en || frontmatter.titleEn || title).trim();
  const rawKind = String(frontmatter.kind || '').toLowerCase();
  const kind = VALID_KINDS.has(rawKind)
    ? rawKind
    : name.startsWith('rhythm-')
      ? 'rhythm'
      : name.startsWith('dialect-')
        ? 'dialect'
        : 'custom';
  const roles = Array.isArray(frontmatter.roles)
    ? frontmatter.roles.map((r) => String(r).trim()).filter(Boolean)
    : typeof frontmatter.roles === 'string' && frontmatter.roles
      ? [frontmatter.roles]
      : [];
  const models = Array.isArray(frontmatter.models)
    ? frontmatter.models.map((m) => String(m).trim().toLowerCase()).filter(Boolean)
    : [];
  const stages = Array.isArray(frontmatter.stages)
    ? frontmatter.stages.map((s) => String(s).trim().toLowerCase()).filter(Boolean)
    : typeof frontmatter.stages === 'string' && frontmatter.stages
      ? [frontmatter.stages.trim().toLowerCase()]
      : [];
  const rawMode = String(frontmatter.mode || 'append').toLowerCase();
  const mode = rawMode === 'override' ? 'override' : 'append';
  const enabledByDefault = frontmatter.enabled_by_default !== false;
  const pacing =
    frontmatter.pacing && typeof frontmatter.pacing === 'object' && !Array.isArray(frontmatter.pacing)
      ? frontmatter.pacing
      : null;
  const gates =
    frontmatter.gates && typeof frontmatter.gates === 'object' && !Array.isArray(frontmatter.gates)
      ? frontmatter.gates
      : null;

  return {
    id: `${meta.source || 'project'}:${name}`,
    name,
    slug: name,
    title,
    titleEn,
    description: String(frontmatter.description || '').trim(),
    kind,
    roles,
    models,
    stages,
    mode,
    enabledByDefault,
    pacing,
    gates,
    content: body,
    rawMarkdown: text,
    source: meta.source || 'project',
    sourceLabel: meta.sourceLabel || meta.source || 'project',
    filePath: meta.filePath || '',
    editable: Boolean(meta.editable),
  };
}

/**
 * Serializes structured fields into a clean `agentskills.io` SKILL.md document.
 */
export function serializeSkillMarkdown({
  name,
  title,
  titleEn,
  kind = 'custom',
  roles = [],
  models = [],
  stages = [],
  mode = 'append',
  enabledByDefault = true,
  pacing = null,
  gates = null,
  description = '',
  content = '',
}) {
  const safeName = String(name || 'custom-skill')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'custom-skill';

  const lines = [
    '---',
    `name: ${safeName}`,
    `title: ${String(title || safeName).replace(/\r?\n/g, ' ')}`,
  ];
  if (titleEn && titleEn !== title) {
    lines.push(`title_en: ${String(titleEn).replace(/\r?\n/g, ' ')}`);
  }
  lines.push(`kind: ${VALID_KINDS.has(kind) ? kind : 'custom'}`);
  if (Array.isArray(roles) && roles.length > 0) {
    lines.push('roles:');
    for (const r of roles) lines.push(`  - ${String(r).trim()}`);
  }
  if (Array.isArray(models) && models.length > 0) {
    lines.push('models:');
    for (const m of models) lines.push(`  - ${String(m).trim()}`);
  }
  if (Array.isArray(stages) && stages.length > 0) {
    lines.push('stages:');
    for (const st of stages) lines.push(`  - ${String(st).trim()}`);
  }
  lines.push(`mode: ${mode === 'override' ? 'override' : 'append'}`);
  if (enabledByDefault === false) {
    lines.push('enabled_by_default: false');
  }
  if (pacing && typeof pacing === 'object' && Object.keys(pacing).length > 0) {
    lines.push('pacing:');
    for (const [k, v] of Object.entries(pacing)) {
      if (v === undefined || v === null || v === '') continue;
      lines.push(`  ${k}: ${String(v).replace(/\r?\n/g, ' ')}`);
    }
  }
  if (gates && typeof gates === 'object' && Object.keys(gates).length > 0) {
    lines.push('gates:');
    for (const [k, v] of Object.entries(gates)) {
      if (v === undefined || v === null || v === '') continue;
      lines.push(`  ${k}: ${String(v).replace(/\r?\n/g, ' ')}`);
    }
  }
  lines.push(`description: ${String(description || '').replace(/\r?\n/g, ' ')}`);
  lines.push('---', '', String(content || '').trim(), '');
  return lines.join('\n');
}

function getPrefsPath(workspacesBase) {
  return path.join(workspacesBase, '.openstudio_skill_prefs.json');
}

export function getDefaultExternalSkillDirs() {
  const home = os.homedir();
  const candidates = [
    { id: 'user_openstudio', label: '~/.openstudio/skills', dir: path.join(home, '.openstudio', 'skills'), key: 'mountUserSkills' },
    { id: 'claude_skills', label: '~/.claude/skills', dir: path.join(home, '.claude', 'skills'), key: 'mountClaudeSkills' },
    { id: 'codex_skills', label: '~/.codex/skills', dir: path.join(home, '.codex', 'skills'), key: 'mountCodexSkills' },
  ];
  return candidates.map((c) => ({
    ...c,
    exists: fs.existsSync(c.dir),
  }));
}

export function loadSkillPreferences(workspacesBase) {
  const defaults = {
    mountedDirs: [],
    mountUserSkills: true,
    mountClaudeSkills: false,
    mountCodexSkills: false,
    roleModes: {},
    skillToggles: {},
  };
  if (!workspacesBase) return defaults;
  const p = getPrefsPath(workspacesBase);
  if (!fs.existsSync(p)) return defaults;
  try {
    const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
    return {
      mountedDirs: Array.isArray(parsed.mountedDirs) ? parsed.mountedDirs.filter((d) => typeof d === 'string' && d.trim()) : [],
      mountUserSkills: parsed.mountUserSkills !== false,
      mountClaudeSkills: Boolean(parsed.mountClaudeSkills),
      mountCodexSkills: Boolean(parsed.mountCodexSkills),
      roleModes: parsed.roleModes && typeof parsed.roleModes === 'object' ? parsed.roleModes : {},
      skillToggles: parsed.skillToggles && typeof parsed.skillToggles === 'object' ? parsed.skillToggles : {},
    };
  } catch {
    return defaults;
  }
}

export function saveSkillPreferences(workspacesBase, patch = {}) {
  const current = loadSkillPreferences(workspacesBase);
  const next = {
    mountedDirs: Array.isArray(patch.mountedDirs)
      ? [...new Set(patch.mountedDirs.map((d) => String(d).trim()).filter(Boolean))]
      : current.mountedDirs,
    mountUserSkills:
      typeof patch.mountUserSkills === 'boolean' ? patch.mountUserSkills : current.mountUserSkills,
    mountClaudeSkills:
      typeof patch.mountClaudeSkills === 'boolean' ? patch.mountClaudeSkills : current.mountClaudeSkills,
    mountCodexSkills:
      typeof patch.mountCodexSkills === 'boolean' ? patch.mountCodexSkills : current.mountCodexSkills,
    roleModes: { ...current.roleModes },
    skillToggles: { ...current.skillToggles },
  };
  if (patch.roleModes && typeof patch.roleModes === 'object') {
    for (const [roleId, mode] of Object.entries(patch.roleModes)) {
      if (VALID_MODES.has(mode)) next.roleModes[roleId] = mode;
    }
  }
  if (patch.skillToggles && typeof patch.skillToggles === 'object') {
    for (const [skillName, enabled] of Object.entries(patch.skillToggles)) {
      if (typeof enabled === 'boolean') next.skillToggles[skillName] = enabled;
    }
  }
  if (workspacesBase) {
    fs.mkdirSync(workspacesBase, { recursive: true });
    fs.writeFileSync(getPrefsPath(workspacesBase), JSON.stringify(next, null, 2), 'utf8');
  }
  return next;
}

/**
 * Scans a directory up to depth 3 for `<folder>/SKILL.md` (or direct `*.skill.md`).
 */
export function scanSkillDirectory(rootDir, { source = 'mounted', sourceLabel = '', editable = false, maxDepth = 3 } = {}) {
  const found = [];
  if (!rootDir || !fs.existsSync(rootDir)) return found;

  const walk = (dir, depth) => {
    if (depth > maxDepth) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') && entry.name !== '.claude' && entry.name !== '.codex') continue;
      if (entry.name === 'node_modules') continue;
      const fullPath = path.join(dir, entry.name);
      if (entry.isFile() && (/^SKILL\.md$/i.test(entry.name) || /\.skill\.md$/i.test(entry.name))) {
        try {
          const raw = fs.readFileSync(fullPath, 'utf8');
          const parentSlug = /^SKILL\.md$/i.test(entry.name)
            ? path.basename(path.dirname(fullPath))
            : entry.name.replace(/\.skill\.md$/i, '');
          found.push(
            parseSkillMarkdown(raw, {
              fallbackSlug: parentSlug,
              source,
              sourceLabel: sourceLabel || rootDir,
              filePath: fullPath,
              editable,
            })
          );
        } catch {
          // skip unreadable skill
        }
      } else if (entry.isDirectory()) {
        walk(fullPath, depth + 1);
      }
    }
  };

  walk(rootDir, 0);
  return found;
}

/**
 * Discovers and merges all skills across Project, Mounted NAS/External dirs, Legacy state.skills, and Built-in library.
 */
export function discoverAllOpenSkills({ workspaceDir = '', workspacesBase = '', stateSkills = [] } = {}) {
  const prefs = loadSkillPreferences(workspacesBase);
  const externalPresets = getDefaultExternalSkillDirs();

  const buckets = [];

  // 1. Project-local ./skills (highest priority)
  if (workspaceDir) {
    const projSkillsDir = path.join(workspaceDir, 'skills');
    buckets.push(
      ...scanSkillDirectory(projSkillsDir, {
        source: 'project',
        sourceLabel: 'Project ./skills',
        editable: true,
      })
    );
  }

  // 2. Mounted external & NAS directories
  const activeExternalDirs = [];
  for (const preset of externalPresets) {
    if (prefs[preset.key] && preset.exists) {
      activeExternalDirs.push({ dir: preset.dir, label: preset.label });
    }
  }
  for (const customDir of prefs.mountedDirs) {
    if (fs.existsSync(customDir)) {
      activeExternalDirs.push({ dir: customDir, label: customDir });
    }
  }
  for (const ext of activeExternalDirs) {
    buckets.push(
      ...scanSkillDirectory(ext.dir, {
        source: 'mounted',
        sourceLabel: ext.label,
        editable: false,
      })
    );
  }

  // 3. Legacy workspace state.skills (keep 100% compatibility with existing SkillPackPanel & workspace skills)
  for (const s of Array.isArray(stateSkills) ? stateSkills : []) {
    if (!s || !s.content) continue;
    const slug = String(s.id || s.name || 'workspace-skill')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'workspace-skill';
    buckets.push({
      id: `workspace:${slug}`,
      name: slug,
      slug,
      title: String(s.name || slug),
      titleEn: String(s.name || slug),
      description: String(s.description || '').trim(),
      kind: 'custom',
      roles: [],
      models: [],
      mode: 'append',
      enabledByDefault: s.enabled !== false,
      pacing: null,
      content: String(s.content || '').trim(),
      rawMarkdown: String(s.content || '').trim(),
      source: 'workspace_state',
      sourceLabel: 'Workspace Skills',
      filePath: '',
      editable: false,
    });
  }

  // 4. Built-in Crew Specialist & Starter Library (lowest priority — always overridable!)
  const builtinList = scanSkillDirectory(BUILTIN_SKILLS_DIR, {
    source: 'builtin',
    sourceLabel: 'Built-in Default',
    editable: false,
  });
  const builtinNames = new Set(builtinList.map((s) => s.name));
  buckets.push(...builtinList);

  // Merge by `name`, preserving highest-priority winner
  const byName = new Map();
  for (const sk of buckets) {
    if (!byName.has(sk.name)) {
      const hasExplicitToggle = Object.prototype.hasOwnProperty.call(prefs.skillToggles, sk.name);
      const enabled = hasExplicitToggle ? Boolean(prefs.skillToggles[sk.name]) : sk.enabledByDefault !== false;
      byName.set(sk.name, {
        ...sk,
        enabled,
        overridesBuiltin: sk.source !== 'builtin' && builtinNames.has(sk.name),
      });
    }
  }

  const skills = Array.from(byName.values());
  return {
    skills,
    roles: CREW_ROLES,
    preferences: prefs,
    externalPresets,
  };
}

/**
 * Saves or forks a portable `SKILL.md` file into `<workspaceDir>/skills/<slug>/SKILL.md`.
 */
export function saveProjectSkillFile({ workspaceDir, slug, rawMarkdown, ...fields }) {
  if (!workspaceDir) throw new Error('workspaceDir is required');
  const safeSlug = String(slug || fields.name || 'custom-skill')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!safeSlug || safeSlug === '.' || safeSlug === '..') {
    throw new Error('Invalid skill name/slug');
  }
  const targetDir = path.join(workspaceDir, 'skills', safeSlug);
  const resolvedBase = path.resolve(path.join(workspaceDir, 'skills'));
  const resolvedTarget = path.resolve(targetDir);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new Error('Skill path escapes workspace skills directory');
  }
  fs.mkdirSync(targetDir, { recursive: true });
  const mdText =
    typeof rawMarkdown === 'string' && rawMarkdown.trim().startsWith('---')
      ? rawMarkdown
      : serializeSkillMarkdown({ ...fields, name: safeSlug });
  const outFile = path.join(targetDir, 'SKILL.md');
  fs.writeFileSync(outFile, mdText, 'utf8');
  return parseSkillMarkdown(mdText, {
    fallbackSlug: safeSlug,
    source: 'project',
    sourceLabel: 'Project ./skills',
    filePath: outFile,
    editable: true,
  });
}

/**
 * Deletes a project-local `<workspaceDir>/skills/<slug>` folder (never touches built-in or external mounted skills).
 */
export function deleteProjectSkillFile({ workspaceDir, slug }) {
  if (!workspaceDir) throw new Error('workspaceDir is required');
  const safeSlug = String(slug || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!safeSlug) throw new Error('Invalid skill slug');
  const targetDir = path.join(workspaceDir, 'skills', safeSlug);
  const resolvedBase = path.resolve(path.join(workspaceDir, 'skills'));
  const resolvedTarget = path.resolve(targetDir);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new Error('Skill path escapes workspace skills directory');
  }
  if (!fs.existsSync(targetDir)) return { ok: false, error: 'Project skill not found' };
  fs.rmSync(targetDir, { recursive: true, force: true });
  return { ok: true, slug: safeSlug };
}

function matchesRole(skill, roleId) {
  if (!roleId) return true;
  if (!Array.isArray(skill.roles) || skill.roles.length === 0) return true;
  return skill.roles.includes(roleId);
}

function matchesModel(skill, targetModel) {
  if (!Array.isArray(skill.models) || skill.models.length === 0) return true;
  const probe = String(targetModel || '').toLowerCase();
  if (!probe) return false;
  return skill.models.some((m) => probe.includes(m.toLowerCase()));
}

function matchesStage(skill, stageId) {
  if (!stageId) return true;
  if (!Array.isArray(skill.stages) || skill.stages.length === 0) return true;
  return skill.stages.includes(String(stageId).toLowerCase());
}

/**
 * 4-Layer Transparent Skill Composer (+ Pluggable Compiler Stage Hooks & Gate Overrides):
 *   Layer 1: Crew Role Protocol (`kind === 'role'`)
 *   Layer 2: User Rhythm & Craft Cards (`kind === 'rhythm' | 'custom'`)
 *   Layer 3: Project Visual Bible & Director `MEMORY.md`
 *   Layer 4: Target Model Dialect (`kind === 'dialect'`)
 *
 * Honors `append`, `override`, and `bypass` freedom modes per role, filters by
 * optional `stageId` (`asset_map` | `asset_merge` | `asset_enrich` | `asset_gate` |
 * `storyboard_dialogue` | `storyboard_plan` | `storyboard_write` | `storyboard_gate`),
 * and aggregates structured `gateConfig` parameters declared in mounted `SKILL.md` files.
 */
export function composeSpecialistPrompt({
  roleId = 'storyboard_dp',
  stageId = '',
  project = null,
  bible = null,
  memoryMd = '',
  stateSkills = [],
  workspaceDir = '',
  workspacesBase = '',
  targetModel = '',
  modeOverride = '',
  extraContract = '',
} = {}) {
  const { skills, preferences } = discoverAllOpenSkills({
    workspaceDir,
    workspacesBase,
    stateSkills,
  });

  const roleInfo = CREW_ROLES.find((r) => r.id === roleId) || CREW_ROLES[3];
  const rawMode = String(modeOverride || preferences.roleModes?.[roleId] || 'append').toLowerCase();
  const mode = VALID_MODES.has(rawMode) ? rawMode : 'append';
  const appliedSkills = [];
  const sections = [];
  let pacingSummary = null;
  const gateConfig = {};

  // Mode 1: BYPASS — zero framework rules, bare minimum contract only
  if (mode === 'bypass') {
    sections.push(`# ${roleInfo.zh} (${roleInfo.en}) — Direct Mode (Bypass)`);
    if (extraContract) sections.push(`## Output Contract\n${extraContract.trim()}`);
    const systemPrompt = sections.join('\n\n');
    return {
      roleId,
      stageId,
      roleTitle: roleInfo.zh,
      mode: 'bypass',
      systemPrompt,
      appliedSkills: [],
      pacingSummary: null,
      gateConfig: {},
      charCount: systemPrompt.length,
    };
  }

  const enabledSkills = skills.filter((s) => s.enabled);

  // Check if any user-authored skill explicitly specifies `mode: override` for this role
  const userSkillsForRole = enabledSkills.filter(
    (s) => s.source !== 'builtin' && matchesRole(s, roleId) && matchesStage(s, stageId)
  );
  const effectiveOverride =
    mode === 'override' || userSkillsForRole.some((s) => s.mode === 'override');

  // Layer 1: Role Protocol
  const roleSkills = enabledSkills.filter((s) => {
    if (s.kind !== 'role' || !matchesRole(s, roleId) || !matchesStage(s, stageId)) return false;
    if (effectiveOverride && s.source === 'builtin') return false;
    return true;
  });

  // Layer 2: User Rhythm & Custom Craft Skills
  const craftSkills = enabledSkills.filter((s) => {
    if (s.kind !== 'rhythm' && s.kind !== 'custom') return false;
    if (effectiveOverride && s.source === 'builtin') return false;
    return matchesRole(s, roleId) && matchesStage(s, stageId);
  });

  // Layer 4: Target Model Dialect
  const effectiveModel = String(targetModel || project?.defaultVideoModel || '').trim();
  const dialectSkills = enabledSkills.filter((s) => {
    if (s.kind !== 'dialect') return false;
    if (effectiveOverride && s.source === 'builtin') return false;
    return matchesRole(s, roleId) && matchesStage(s, stageId) && matchesModel(s, effectiveModel);
  });

  for (const sk of [...roleSkills, ...craftSkills, ...dialectSkills]) {
    appliedSkills.push({
      id: sk.id,
      name: sk.name,
      title: sk.title,
      titleEn: sk.titleEn,
      kind: sk.kind,
      source: sk.source,
      sourceLabel: sk.sourceLabel,
      mode: sk.mode,
      stages: sk.stages || [],
    });
    if (sk.pacing && !pacingSummary) {
      pacingSummary = { skill: sk.name, ...sk.pacing };
    }
    if (sk.gates && typeof sk.gates === 'object') {
      Object.assign(gateConfig, sk.gates);
    }
  }

  if (roleSkills.length > 0) {
    sections.push(roleSkills.map((s) => s.content).join('\n\n'));
  } else if (effectiveOverride && craftSkills.length === 0) {
    sections.push(`# ${roleInfo.zh} (${roleInfo.en})`);
  }

  if (craftSkills.length > 0) {
    const craftBody = craftSkills
      .map((s) => {
        const paceNote = s.pacing
          ? `\n> 节奏参数: ${Object.entries(s.pacing).map(([k, v]) => `${k}=${v}`).join(' | ')}`
          : '';
        return `### [${s.kind.toUpperCase()}] ${s.title}${paceNote}\n${s.content}`;
      })
      .join('\n\n');
    sections.push(`## 导演个人节奏与挂载技巧 (User Rhythm & Craft Skills)\n${craftBody}`);
  }

  // Layer 3: Project Visual Bible & Director Memory
  const bibleBits = [];
  if (bible?.logline) bibleBits.push(`- 梗概: ${String(bible.logline).trim()}`);
  if (bible?.worldBible) bibleBits.push(`- 世界观: ${String(bible.worldBible).trim().slice(0, 400)}`);
  const visual = String(bible?.visualBible || project?.styleBible || '').trim();
  if (visual) bibleBits.push(`- 视觉与摄影基准: ${visual.slice(0, 500)}`);
  if (bibleBits.length > 0) {
    sections.push(`## 全剧视觉圣经 (Project Bible)\n${bibleBits.join('\n')}`);
  }
  const cleanMem = String(memoryMd || '').trim();
  if (cleanMem) {
    sections.push(`## 导演个人审美记忆 (MEMORY.md)\n${cleanMem.slice(0, 900)}`);
  }

  if (dialectSkills.length > 0) {
    sections.push(
      `## 目标模型提示词方言 (${effectiveModel || 'Auto'})\n${dialectSkills.map((s) => s.content).join('\n\n')}`
    );
  }

  if (extraContract) {
    sections.push(`## 严格输出协议 (Output Schema Contract)\n${extraContract.trim()}`);
  }

  const systemPrompt = sections.join('\n\n');
  return {
    roleId,
    stageId,
    roleTitle: roleInfo.zh,
    mode: effectiveOverride ? 'override' : 'append',
    systemPrompt,
    appliedSkills,
    pacingSummary,
    gateConfig,
    charCount: systemPrompt.length,
  };
}
