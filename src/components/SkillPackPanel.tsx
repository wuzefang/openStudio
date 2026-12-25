import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Download,
  Eye,
  FolderPlus,
  GitFork,
  Loader2,
  PackagePlus,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../api';
import { useI18n } from '../i18n';
import type { WorkspaceState } from '../types';

interface SkillPackPanelProps {
  onWorkspaceUpdated?: (next: WorkspaceState) => void;
  onToast?: (msg: string) => void;
}

type OpenSkillItem = {
  id: string;
  name: string;
  slug: string;
  title: string;
  titleEn: string;
  description: string;
  kind: 'role' | 'rhythm' | 'dialect' | 'custom';
  roles: string[];
  models: string[];
  mode: 'append' | 'override';
  enabled: boolean;
  overridesBuiltin: boolean;
  pacing?: Record<string, string | number | boolean> | null;
  content: string;
  rawMarkdown: string;
  source: 'project' | 'mounted' | 'workspace_state' | 'builtin';
  sourceLabel: string;
  filePath: string;
  editable: boolean;
};

type CrewRole = { id: string; zh: string; en: string; defaultSkill: string };
type FreedomMode = 'append' | 'override' | 'bypass';

export const SkillPackPanel: React.FC<SkillPackPanelProps> = ({ onWorkspaceUpdated, onToast }) => {
  const { t, lang } = useI18n();
  const [skills, setSkills] = useState<OpenSkillItem[]>([]);
  const [roles, setRoles] = useState<CrewRole[]>([]);
  const [prefs, setPrefs] = useState<{
    mountedDirs: string[];
    mountUserSkills: boolean;
    mountClaudeSkills: boolean;
    mountCodexSkills: boolean;
    roleModes: Record<string, FreedomMode>;
    skillToggles: Record<string, boolean>;
  } | null>(null);
  const [presets, setPresets] = useState<
    Array<{ id: string; label: string; dir: string; key: string; exists: boolean }>
  >([]);
  const [packs, setPacks] = useState<
    Array<{ id: string; name: string; category: string; description: string }>
  >([]);

  const [kindFilter, setKindFilter] = useState<'all' | 'role' | 'rhythm' | 'dialect' | 'custom'>('all');
  const [selectedRoleId, setSelectedRoleId] = useState<string>('storyboard_dp');
  const [newMountPath, setNewMountPath] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [feedback, setFeedback] = useState('');

  // Editor modal state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editSlug, setEditSlug] = useState('');
  const [editTitle, setEditTitle] = useState('');
  const [editKind, setEditKind] = useState<'role' | 'rhythm' | 'dialect' | 'custom'>('rhythm');
  const [editMode, setEditMode] = useState<'append' | 'override'>('append');
  const [editRoles, setEditRoles] = useState<string[]>(['storyboard_dp']);
  const [editAvgSec, setEditAvgSec] = useState('');
  const [editHookRule, setEditHookRule] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editContent, setEditContent] = useState('');
  const [savingSkill, setSavingSkill] = useState(false);

  // Prompt Inspector modal state
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorRoleId, setInspectorRoleId] = useState('storyboard_dp');
  const [inspectorModel, setInspectorModel] = useState('doubao-seedance-2-6-pro');
  const [inspectorLoading, setInspectorLoading] = useState(false);
  const [inspectorData, setInspectorData] = useState<{
    mode: FreedomMode;
    systemPrompt: string;
    appliedSkills: Array<{ id: string; name: string; title: string; kind: string; source: string }>;
    charCount: number;
  } | null>(null);

  const fileRef = useRef<HTMLInputElement | null>(null);

  const applyCatalog = useCallback((cat: any) => {
    if (!cat) return;
    if (Array.isArray(cat.skills)) setSkills(cat.skills);
    if (Array.isArray(cat.roles)) setRoles(cat.roles);
    if (cat.preferences) setPrefs(cat.preferences);
    if (Array.isArray(cat.externalPresets)) setPresets(cat.externalPresets);
  }, []);

  const refreshOpenSkills = useCallback(async () => {
    try {
      const res = await api.getOpenSkills();
      if (res?.ok) applyCatalog(res);
    } catch {
      // silent
    }
  }, [applyCatalog]);

  useEffect(() => {
    void refreshOpenSkills();
    api
      .getSkillPacks()
      .then((res) => {
        if (res?.ok && Array.isArray(res.packs)) setPacks(res.packs);
      })
      .catch(() => {});
  }, [refreshOpenSkills]);

  const filteredSkills = useMemo(() => {
    if (kindFilter === 'all') return skills;
    if (kindFilter === 'custom') {
      return skills.filter((s) => s.source !== 'builtin' || s.kind === 'custom');
    }
    return skills.filter((s) => s.kind === kindFilter);
  }, [skills, kindFilter]);

  const currentRoleMode: FreedomMode = prefs?.roleModes?.[selectedRoleId] || 'append';

  const handleToggleSkill = async (skill: OpenSkillItem) => {
    setBusyId(`toggle:${skill.name}`);
    try {
      const res = await api.updateOpenSkillSources({
        skillToggles: { [skill.name]: !skill.enabled },
      });
      if (res?.catalog) applyCatalog(res.catalog);
    } catch (err) {
      setFeedback((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const handleSetRoleMode = async (roleId: string, mode: FreedomMode) => {
    setBusyId(`mode:${roleId}`);
    try {
      const res = await api.updateOpenSkillSources({
        roleModes: { [roleId]: mode },
      });
      if (res?.catalog) applyCatalog(res.catalog);
      const msg = t(`已切换工种模式为 ${mode.toUpperCase()}`, `Role mode set to ${mode.toUpperCase()}`);
      setFeedback(msg);
      onToast?.(msg);
    } catch (err) {
      setFeedback((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleExternalPreset = async (key: string, currentVal: boolean) => {
    setBusyId(`preset:${key}`);
    try {
      const res = await api.updateOpenSkillSources({ [key]: !currentVal } as any);
      if (res?.catalog) applyCatalog(res.catalog);
    } catch (err) {
      setFeedback((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const handleAddMountedDir = async () => {
    const dir = newMountPath.trim();
    if (!dir) return;
    setBusyId('mount_add');
    try {
      const nextDirs = [...(prefs?.mountedDirs || []), dir];
      const res = await api.updateOpenSkillSources({ mountedDirs: nextDirs });
      if (res?.catalog) applyCatalog(res.catalog);
      setNewMountPath('');
      setFeedback(t(`已挂载目录：${dir}`, `Mounted: ${dir}`));
    } catch (err) {
      setFeedback((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const handleRemoveMountedDir = async (dir: string) => {
    setBusyId(`mount_rm:${dir}`);
    try {
      const nextDirs = (prefs?.mountedDirs || []).filter((d) => d !== dir);
      const res = await api.updateOpenSkillSources({ mountedDirs: nextDirs });
      if (res?.catalog) applyCatalog(res.catalog);
    } catch (err) {
      setFeedback((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const openNewSkillEditor = () => {
    setEditSlug(`rhythm-custom-${Date.now().toString(36).slice(-4)}`);
    setEditTitle(t('我的个人导演节奏卡', 'My Custom Directing Rhythm'));
    setEditKind('rhythm');
    setEditMode('append');
    setEditRoles(['storyboard_dp']);
    setEditAvgSec('3.0');
    setEditHookRule('');
    setEditDesc(t('自定义剪辑节奏、运镜与提示词技巧', 'Custom pacing, camera craft & prompt rules'));
    setEditContent(
      t(
        '# 我的节奏与技巧规范\n\n- 单镜节奏控制在 2.5~4 秒，禁止连续同景别平铺。\n- 关键情绪停顿 0.5 秒留白给环境声。',
        '# Custom Directing & Pacing Rules\n\n- Keep shots between 2.5–4s; alternate framing scales.\n- Leave 0.5s breathing beat before emotional dialogue.'
      )
    );
    setEditorOpen(true);
  };

  const openForkOrEditSkill = (sk: OpenSkillItem) => {
    setEditSlug(sk.slug);
    setEditTitle(lang === 'en' ? sk.titleEn || sk.title : sk.title);
    setEditKind(sk.kind);
    setEditMode(sk.mode);
    setEditRoles(sk.roles.length > 0 ? sk.roles : []);
    setEditAvgSec(sk.pacing?.avg_shot_sec ? String(sk.pacing.avg_shot_sec) : '');
    setEditHookRule(sk.pacing?.hook_rule ? String(sk.pacing.hook_rule) : '');
    setEditDesc(sk.description || '');
    setEditContent(sk.content || '');
    setEditorOpen(true);
  };

  const handleSaveSkillFile = async () => {
    if (!editSlug.trim() || !editContent.trim()) return;
    setSavingSkill(true);
    try {
      const pacing =
        editAvgSec.trim() || editHookRule.trim()
          ? {
              ...(editAvgSec.trim() ? { avg_shot_sec: Number(editAvgSec) || editAvgSec.trim() } : {}),
              ...(editHookRule.trim() ? { hook_rule: editHookRule.trim() } : {}),
            }
          : null;
      const res = await api.saveOpenSkill({
        slug: editSlug.trim(),
        name: editSlug.trim(),
        title: editTitle.trim() || editSlug.trim(),
        kind: editKind,
        roles: editRoles,
        mode: editMode,
        description: editDesc.trim(),
        pacing,
        content: editContent,
      });
      if (res?.catalog) applyCatalog(res.catalog);
      setEditorOpen(false);
      const msg = t(`已保存至 ./skills/${res.skill?.slug}/SKILL.md`, `Saved ./skills/${res.skill?.slug}/SKILL.md`);
      setFeedback(msg);
      onToast?.(msg);
    } catch (err) {
      setFeedback((err as Error).message);
    } finally {
      setSavingSkill(false);
    }
  };

  const handleDeleteProjectSkill = async (slug: string) => {
    setBusyId(`del:${slug}`);
    try {
      const res = await api.deleteOpenSkill(slug);
      if (res?.catalog) applyCatalog(res.catalog);
      setFeedback(t(`已删除项目技能 ${slug}`, `Deleted project skill ${slug}`));
    } catch (err) {
      setFeedback((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const loadPromptPreview = useCallback(async (roleId: string, model: string, modeOverride?: FreedomMode) => {
    setInspectorLoading(true);
    try {
      const res = await api.previewSpecialistPrompt({
        roleId,
        targetModel: model,
        ...(modeOverride ? { modeOverride } : {}),
      });
      if (res?.ok) {
        setInspectorData({
          mode: res.mode,
          systemPrompt: res.systemPrompt,
          appliedSkills: res.appliedSkills || [],
          charCount: res.charCount || 0,
        });
      }
    } catch {
      // silent
    } finally {
      setInspectorLoading(false);
    }
  }, []);

  const openInspectorForRole = (roleId: string) => {
    setInspectorRoleId(roleId);
    setInspectorOpen(true);
    void loadPromptPreview(roleId, inspectorModel);
  };

  const handleInstallPack = async (packId: string, packName: string) => {
    setBusyId(packId);
    setFeedback('');
    try {
      const res = await api.importSkillPack({ packId });
      if (res.state) onWorkspaceUpdated?.(res.state);
      void refreshOpenSkills();
      const msg = t(`已安装「${packName}」`, `Installed "${packName}"`);
      setFeedback(msg);
      onToast?.(msg);
    } catch (err) {
      setFeedback((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      const pack = await api.exportSkillPack();
      const blob = new Blob([JSON.stringify(pack, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(pack.sourceProject || 'openstudio').replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, '_')}.openstudio-skill.json`;
      a.click();
      URL.revokeObjectURL(url);
      setFeedback(t(`已导出 ${pack.skills.length} 条技能`, `Exported ${pack.skills.length} skills`));
    } catch (err) {
      setFeedback((err as Error).message);
    } finally {
      setExporting(false);
    }
  };

  const handleFileImport = async (evt: React.ChangeEvent<HTMLInputElement>) => {
    const file = evt.target.files?.[0];
    evt.target.value = '';
    if (!file) return;
    setBusyId('file');
    try {
      const raw = await file.text();
      if (/\.md$/i.test(file.name)) {
        const slug = file.name.replace(/\.md$/i, '').replace(/SKILL/i, '') || `imported-${Date.now().toString(36)}`;
        const res = await api.saveOpenSkill({ slug, rawMarkdown: raw });
        if (res?.catalog) applyCatalog(res.catalog);
        setFeedback(t(`已导入 SKILL.md：${res.skill?.name}`, `Imported SKILL.md: ${res.skill?.name}`));
      } else {
        const parsed = JSON.parse(raw);
        const res = await api.importSkillPack(parsed);
        if (res.state) onWorkspaceUpdated?.(res.state);
        void refreshOpenSkills();
        setFeedback(t(`已导入 ${res.added + res.updated} 条技能`, `Imported ${res.added + res.updated} skills`));
      }
    } catch (err) {
      setFeedback((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="surface-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* Header Row */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
        <div style={{ fontWeight: 700, fontSize: 14.5, display: 'flex', alignItems: 'center', gap: 7 }}>
          <PackagePlus size={15} color="var(--accent)" />
          <span>{t('开放 SKILL.md 引擎 · 剧组工种与节奏卡', 'Open SKILL.md Engine · Crew Roles & Rhythm')}</span>
          <span className="runtime-pill mono" style={{ fontSize: 11 }}>
            {skills.filter((s) => s.enabled).length}/{skills.length}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-primary btn-sm" onClick={openNewSkillEditor}>
            <Plus size={12} />
            {t('新建节奏/工种 SKILL.md', 'New SKILL.md')}
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => openInspectorForRole(selectedRoleId)}
          >
            <Eye size={12} />
            {t('检视最终 Prompt', 'Inspect Prompt')}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".md,.json,.openstudio-skill.json"
            style={{ display: 'none' }}
            onChange={(e) => void handleFileImport(e)}
          />
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={busyId === 'file'}
            onClick={() => fileRef.current?.click()}
          >
            {busyId === 'file' ? <Loader2 size={12} className="studio-spin" /> : <Upload size={12} />}
            {t('导入', 'Import')}
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={exporting}
            onClick={() => void handleExport()}
          >
            {exporting ? <Loader2 size={12} className="studio-spin" /> : <Download size={12} />}
            {t('导出', 'Export')}
          </button>
        </div>
      </div>

      {/* External Directory Mount Strip (~/.claude/skills, ~/.codex/skills, NAS dir) */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          flexWrap: 'wrap',
          padding: '8px 10px',
          borderRadius: 10,
          background: 'var(--bg-canvas)',
          border: '1px solid var(--border-hairline)',
        }}
      >
        {presets.map((p) => {
          const active = Boolean((prefs as any)?.[p.key]);
          return (
            <button
              key={p.id}
              type="button"
              className={`btn btn-sm mono ${active ? 'btn-primary' : 'btn-ghost'}`}
              style={{ fontSize: 11 }}
              disabled={busyId === `preset:${p.key}`}
              onClick={() => void handleToggleExternalPreset(p.key, active)}
              title={p.dir}
            >
              {active && <Check size={11} />}
              {p.label}
            </button>
          );
        })}

        {(prefs?.mountedDirs || []).map((dir) => (
          <span
            key={dir}
            className="runtime-pill mono"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11 }}
          >
            {dir}
            <button
              type="button"
              style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', padding: 0 }}
              onClick={() => void handleRemoveMountedDir(dir)}
              aria-label={`Remove ${dir}`}
            >
              <X size={11} />
            </button>
          </span>
        ))}

        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flex: '1 1 200px' }}>
          <input
            type="text"
            className="apple-input mono"
            style={{ height: 28, fontSize: 11.5 }}
            placeholder={t('挂载外部/NAS 技能目录路径…', 'Mount local or NAS SKILL.md directory…')}
            value={newMountPath}
            onChange={(e) => setNewMountPath(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleAddMountedDir();
            }}
          />
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={!newMountPath.trim() || busyId === 'mount_add'}
            onClick={() => void handleAddMountedDir()}
          >
            <FolderPlus size={12} />
            {t('挂载', 'Mount')}
          </button>
        </div>
      </div>

      {/* Per-Role Freedom Mode Control (Append / Override / Bypass) */}
      {roles.length > 0 && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            flexWrap: 'wrap',
            padding: '8px 10px',
            borderRadius: 10,
            background: 'var(--bg-canvas)',
            border: '1px solid var(--border-hairline)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
            {roles.map((r) => (
              <button
                key={r.id}
                type="button"
                className={`btn btn-sm ${selectedRoleId === r.id ? 'btn-primary' : 'btn-ghost'}`}
                style={{ fontSize: 11.5, padding: '2px 8px' }}
                onClick={() => setSelectedRoleId(r.id)}
              >
                {t(r.zh, r.en)}
              </button>
            ))}
          </div>

          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            {(['append', 'override', 'bypass'] as const).map((m) => (
              <button
                key={m}
                type="button"
                disabled={busyId === `mode:${selectedRoleId}`}
                className={`btn btn-sm ${currentRoleMode === m ? 'btn-primary' : 'btn-ghost'}`}
                style={{ fontSize: 11, padding: '2px 8px' }}
                onClick={() => void handleSetRoleMode(selectedRoleId, m)}
              >
                {m === 'append'
                  ? t('叠加 Append', 'Append')
                  : m === 'override'
                    ? t('替换 Override', 'Override')
                    : t('裸奔 Bypass', 'Bypass')}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Filter Tabs */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
        {([
          { id: 'all', zh: '全部', en: 'All' },
          { id: 'role', zh: '7大工种', en: 'Crew Roles' },
          { id: 'rhythm', zh: '节奏与技巧', en: 'Rhythm & Craft' },
          { id: 'dialect', zh: '模型方言', en: 'Model Dialects' },
          { id: 'custom', zh: '自定义/挂载', en: 'Custom / Mounted' },
        ] as const).map((tab) => (
          <button
            key={tab.id}
            type="button"
            className={`btn btn-sm ${kindFilter === tab.id ? 'btn-secondary' : 'btn-ghost'}`}
            style={{ fontSize: 11.5 }}
            onClick={() => setKindFilter(tab.id)}
          >
            {t(tab.zh, tab.en)}
          </button>
        ))}
      </div>

      {/* Skill Cards Grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 8 }}>
        {filteredSkills.map((sk) => (
          <div
            key={sk.id}
            style={{
              padding: '10px 12px',
              borderRadius: 10,
              background: 'var(--bg-canvas)',
              border: sk.enabled ? '1px solid var(--accent)' : '1px solid var(--border-hairline)',
              opacity: sk.enabled ? 1 : 0.65,
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
            title={sk.description}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
              <span style={{ fontWeight: 650, fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {lang === 'en' ? sk.titleEn || sk.title : sk.title}
              </span>
              <span className="runtime-pill mono" style={{ fontSize: 10, flexShrink: 0 }}>
                {sk.source === 'project'
                  ? 'PROJECT'
                  : sk.source === 'mounted'
                    ? 'MOUNTED'
                    : sk.kind.toUpperCase()}
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <button
                  type="button"
                  className={`btn btn-sm ${sk.enabled ? 'btn-primary' : 'btn-ghost'}`}
                  style={{ fontSize: 11, padding: '1px 7px' }}
                  disabled={busyId === `toggle:${sk.name}`}
                  onClick={() => void handleToggleSkill(sk)}
                >
                  {sk.enabled ? t('已启用', 'ON') : t('已关闭', 'OFF')}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{ fontSize: 11, padding: '1px 7px' }}
                  onClick={() => openForkOrEditSkill(sk)}
                >
                  <GitFork size={11} />
                  {sk.source === 'project' ? t('编辑', 'Edit') : t('Fork 定制', 'Fork')}
                </button>
              </div>
              {sk.source === 'project' && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{ padding: '2px 5px', color: 'var(--danger)' }}
                  disabled={busyId === `del:${sk.slug}`}
                  onClick={() => void handleDeleteProjectSkill(sk.slug)}
                  aria-label={`Delete ${sk.slug}`}
                >
                  <Trash2 size={11} />
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Legacy Community Packs Compact Row */}
      {packs.length > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', paddingTop: 4, borderTop: '1px solid var(--border-hairline)' }}>
          <Sparkles size={12} color="var(--ink-tertiary)" />
          {packs.map((p) => (
            <button
              key={p.id}
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ fontSize: 11.5 }}
              disabled={busyId === p.id}
              title={p.description}
              onClick={() => void handleInstallPack(p.id, p.name)}
            >
              {busyId === p.id ? <Loader2 size={11} className="studio-spin" /> : <Plus size={11} />}
              {p.name}
            </button>
          ))}
        </div>
      )}

      {feedback && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--status-edited)' }}>
          <Check size={13} />
          <span>{feedback}</span>
        </div>
      )}

      {/* SKILL.md Editor Modal */}
      {editorOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 130,
            background: 'rgba(0,0,0,0.58)',
            backdropFilter: 'blur(6px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 20,
          }}
          onClick={() => setEditorOpen(false)}
        >
          <div
            className="surface-card"
            style={{ width: 'min(720px, 100%)', maxHeight: '86vh', overflow: 'auto', padding: 18, display: 'flex', flexDirection: 'column', gap: 10 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <strong style={{ fontSize: 15 }}>
                {t('编写开放 SKILL.md（保存至项目 ./skills/）', 'Edit Portable SKILL.md (Saves to ./skills/)')}
              </strong>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditorOpen(false)}>
                <X size={15} />
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <input
                type="text"
                className="apple-input mono"
                placeholder="slug (e.g. my-noir-rhythm)"
                value={editSlug}
                onChange={(e) => setEditSlug(e.target.value)}
              />
              <input
                type="text"
                className="apple-input"
                placeholder={t('技能标题', 'Skill Title')}
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
              />
              <select
                className="apple-input"
                value={editKind}
                onChange={(e) => setEditKind(e.target.value as any)}
              >
                <option value="rhythm">{t('节奏与技巧卡 (rhythm)', 'Rhythm & Craft')}</option>
                <option value="role">{t('工种协议 (role)', 'Crew Role')}</option>
                <option value="dialect">{t('模型方言 (dialect)', 'Model Dialect')}</option>
                <option value="custom">{t('通用规则 (custom)', 'Custom')}</option>
              </select>
              <select
                className="apple-input"
                value={editMode}
                onChange={(e) => setEditMode(e.target.value as any)}
              >
                <option value="append">{t('Append · 叠加在内置规则之上', 'Append to defaults')}</option>
                <option value="override">{t('Override · 完全替换内置工种规则', 'Override defaults')}</option>
              </select>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
              {roles.map((r) => {
                const active = editRoles.includes(r.id);
                return (
                  <button
                    key={r.id}
                    type="button"
                    className={`btn btn-sm ${active ? 'btn-primary' : 'btn-ghost'}`}
                    style={{ fontSize: 11 }}
                    onClick={() =>
                      setEditRoles((prev) =>
                        prev.includes(r.id) ? prev.filter((x) => x !== r.id) : [...prev, r.id]
                      )
                    }
                  >
                    {t(r.zh, r.en)}
                  </button>
                );
              })}
            </div>

            {editKind === 'rhythm' && (
              <div style={{ display: 'grid', gridTemplateColumns: '140px 1fr', gap: 8 }}>
                <input
                  type="text"
                  className="apple-input mono"
                  placeholder={t('均镜秒数 (如 3.2)', 'Avg sec (3.2)')}
                  value={editAvgSec}
                  onChange={(e) => setEditAvgSec(e.target.value)}
                />
                <input
                  type="text"
                  className="apple-input"
                  placeholder={t('开场钩子/剪辑节奏规则…', 'Hook / cut cadence rule…')}
                  value={editHookRule}
                  onChange={(e) => setEditHookRule(e.target.value)}
                />
              </div>
            )}

            <textarea
              className="apple-input mono"
              rows={10}
              style={{ height: 'auto', padding: 10, fontSize: 12, lineHeight: 1.55 }}
              value={editContent}
              onChange={(e) => setEditContent(e.target.value)}
            />

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditorOpen(false)}>
                {t('取消', 'Cancel')}
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={savingSkill || !editSlug.trim() || !editContent.trim()}
                onClick={() => void handleSaveSkillFile()}
              >
                {savingSkill ? <Loader2 size={12} className="studio-spin" /> : <Check size={12} />}
                {t('保存 SKILL.md', 'Save SKILL.md')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Transparent Prompt Inspector Modal */}
      {inspectorOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 130,
            background: 'rgba(0,0,0,0.58)',
            backdropFilter: 'blur(6px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 20,
          }}
          onClick={() => setInspectorOpen(false)}
        >
          <div
            className="surface-card"
            style={{ width: 'min(820px, 100%)', maxHeight: '86vh', overflow: 'auto', padding: 18, display: 'flex', flexDirection: 'column', gap: 10 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <strong style={{ fontSize: 15, display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                <Eye size={15} color="var(--accent)" />
                {t('透明 Prompt 检视器 (4 层拼装结果)', 'Transparent Prompt Inspector')}
              </strong>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setInspectorOpen(false)}>
                <X size={15} />
              </button>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <select
                className="apple-input"
                style={{ width: 'auto', height: 30, fontSize: 12 }}
                value={inspectorRoleId}
                onChange={(e) => {
                  const nextRole = e.target.value;
                  setInspectorRoleId(nextRole);
                  void loadPromptPreview(nextRole, inspectorModel);
                }}
              >
                {roles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {t(r.zh, r.en)}
                  </option>
                ))}
              </select>

              <select
                className="apple-input mono"
                style={{ width: 'auto', height: 30, fontSize: 12 }}
                value={inspectorModel}
                onChange={(e) => {
                  const nextModel = e.target.value;
                  setInspectorModel(nextModel);
                  void loadPromptPreview(inspectorRoleId, nextModel);
                }}
              >
                <option value="doubao-seedance-2-6-pro">Seedance 2.6 Pro</option>
                <option value="kling-video-o1">Kling O1 / 4.0</option>
                <option value="veo-3.1-generate-001">Google Veo 3.1 GA</option>
                <option value="doubao-seedream-5-0">Seedream 5.0 / FLUX.2</option>
              </select>

              {(['append', 'override', 'bypass'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`btn btn-sm ${inspectorData?.mode === m ? 'btn-primary' : 'btn-ghost'}`}
                  onClick={() => void loadPromptPreview(inspectorRoleId, inspectorModel, m)}
                >
                  {m.toUpperCase()}
                </button>
              ))}

              {inspectorData && (
                <span className="runtime-pill mono" style={{ marginLeft: 'auto', fontSize: 11 }}>
                  {inspectorData.charCount} chars
                </span>
              )}
            </div>

            {inspectorLoading ? (
              <div style={{ padding: 24, textAlign: 'center', color: 'var(--ink-secondary)' }}>
                <Loader2 size={18} className="studio-spin" />
              </div>
            ) : inspectorData ? (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                  {inspectorData.appliedSkills.length === 0 ? (
                    <span className="runtime-pill mono" style={{ fontSize: 11 }}>
                      {t('0 条规则生效（纯裸奔模式）', '0 skills active (Bypass)')}
                    </span>
                  ) : (
                    inspectorData.appliedSkills.map((sk) => (
                      <span key={sk.id} className="runtime-pill mono" style={{ fontSize: 11 }}>
                        [{sk.kind}] {sk.name} ({sk.source})
                      </span>
                    ))
                  )}
                </div>
                <pre
                  className="mono"
                  style={{
                    margin: 0,
                    padding: 12,
                    borderRadius: 10,
                    background: 'var(--bg-canvas)',
                    border: '1px solid var(--border-hairline)',
                    whiteSpace: 'pre-wrap',
                    fontSize: 12,
                    lineHeight: 1.55,
                    maxHeight: 380,
                    overflow: 'auto',
                  }}
                >
                  {inspectorData.systemPrompt}
                </pre>
              </>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
};
