import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  RotateCcw,
  SlidersHorizontal,
  Star,
  X,
} from 'lucide-react';
import type { WorkbenchConfig, WorkbenchModuleId } from '../types';
import {
  WORKBENCH_MODULES,
  WORKBENCH_PRESETS,
  normalizeWorkbenchConfig,
  saveUserDefaultWorkbench,
} from '../data/workbenchPresets';

export interface WorkbenchCustomizerModalProps {
  open: boolean;
  currentConfig: WorkbenchConfig;
  onClose: () => void;
  onSave: (nextConfig: WorkbenchConfig) => Promise<void>;
  onSavedGlobalDefault?: (msg: string) => void;
}

export const WorkbenchCustomizerModal: React.FC<WorkbenchCustomizerModalProps> = ({
  open,
  currentConfig,
  onClose,
  onSave,
  onSavedGlobalDefault,
}) => {
  const [draft, setDraft] = useState<WorkbenchConfig>(() => normalizeWorkbenchConfig(currentConfig));
  const [saving, setSaving] = useState(false);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setDraft(normalizeWorkbenchConfig(currentConfig));
    }
    wasOpenRef.current = open;
  }, [open, currentConfig]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, saving, onClose]);

  if (!open) return null;

  // Ordered display list: enabled modules in exact order first, then disabled modules
  const orderedIds: WorkbenchModuleId[] = [
    ...draft.enabledModules,
    ...WORKBENCH_MODULES.map((m) => m.id).filter((id) => !draft.enabledModules.includes(id)),
  ];

  const toggleModule = (id: WorkbenchModuleId) => {
    setDraft((prev) => {
      const exists = prev.enabledModules.includes(id);
      if (exists) {
        if (prev.enabledModules.length <= 1) return prev; // Keep at least 1 module active
        const nextEnabled = prev.enabledModules.filter((m) => m !== id);
        return {
          ...prev,
          presetId: 'custom',
          enabledModules: nextEnabled,
          defaultModule: nextEnabled.includes(prev.defaultModule) ? prev.defaultModule : nextEnabled[0],
        };
      }
      return {
        ...prev,
        presetId: 'custom',
        enabledModules: [...prev.enabledModules, id],
      };
    });
  };

  const moveEnabled = (id: WorkbenchModuleId, delta: -1 | 1) => {
    setDraft((prev) => {
      const idx = prev.enabledModules.indexOf(id);
      if (idx < 0) return prev;
      const target = idx + delta;
      if (target < 0 || target >= prev.enabledModules.length) return prev;
      const next = [...prev.enabledModules];
      const [item] = next.splice(idx, 1);
      next.splice(target, 0, item);
      return { ...prev, presetId: 'custom', enabledModules: next };
    });
  };

  const setDefaultModule = (id: WorkbenchModuleId) => {
    setDraft((prev) => {
      const enabled = prev.enabledModules.includes(id)
        ? prev.enabledModules
        : [...prev.enabledModules, id];
      return { ...prev, presetId: 'custom', enabledModules: enabled, defaultModule: id };
    });
  };

  const handleApply = async () => {
    setSaving(true);
    try {
      await onSave(normalizeWorkbenchConfig(draft));
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      onClick={() => {
        if (!saving) onClose();
      }}
    >
      <div
        className="surface-card"
        style={{
          width: 720,
          maxWidth: '95vw',
          maxHeight: '88vh',
          padding: 0,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          boxShadow: 'var(--shadow-float)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          style={{
            padding: '15px 20px',
            borderBottom: '1px solid var(--border-hairline)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 15.5 }}>
              <SlidersHorizontal size={16} color="var(--accent)" />
              <span>自定义工作台（自由拼装模块与顺序）</span>
            </div>
            <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginTop: 2 }}>
              每个项目完全自由：随时开关模块、调整导航顺序、设定默认入口页，也可存为你的全局默认工作台
            </div>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-icon btn-sm"
            disabled={saving}
            onClick={onClose}
            aria-label="关闭弹窗"
          >
            <X size={15} />
          </button>
        </div>

        {/* Body */}
        <div
          style={{
            padding: '16px 20px',
            overflowY: 'auto',
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
          }}
        >
          {/* 1. Quick Presets */}
          <div>
            <div style={{ fontSize: 12, fontWeight: 650, color: 'var(--ink-secondary)', marginBottom: 8 }}>
              一键套用预设（套用后仍可任意微调）
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 8 }}>
              {WORKBENCH_PRESETS.map((preset) => {
                const active = draft.presetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setDraft(normalizeWorkbenchConfig(preset.config))}
                    style={{
                      textAlign: 'left',
                      padding: '9px 11px',
                      borderRadius: 10,
                      border: active
                        ? '1.5px solid var(--accent)'
                        : '1px solid var(--border-hairline)',
                      background: active ? 'var(--accent-soft)' : 'var(--bg-canvas)',
                      cursor: 'pointer',
                    }}
                  >
                    <div
                      style={{
                        fontSize: 12.5,
                        fontWeight: 650,
                        color: active ? 'var(--accent)' : 'var(--ink-primary)',
                      }}
                    >
                      {preset.name}
                    </div>
                    <div
                      style={{
                        fontSize: 11,
                        color: 'var(--ink-secondary)',
                        marginTop: 2,
                        lineHeight: 1.4,
                      }}
                    >
                      {preset.tagline}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. Module toggles + ordering + default entry */}
          <div>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: 8,
              }}
            >
              <span style={{ fontSize: 12, fontWeight: 650, color: 'var(--ink-secondary)' }}>
                自由勾选模块 &amp; 调整侧栏顺序（已开启 {draft.enabledModules.length}/{WORKBENCH_MODULES.length}）
              </span>
              <span style={{ fontSize: 11, color: 'var(--ink-tertiary)' }}>
                点击星标设为「进入项目默认页」
              </span>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {orderedIds.map((id) => {
                const meta = WORKBENCH_MODULES.find((m) => m.id === id);
                if (!meta) return null;
                const enabledIdx = draft.enabledModules.indexOf(id);
                const enabled = enabledIdx >= 0;
                const isDefault = draft.defaultModule === id;

                return (
                  <div
                    key={id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      padding: '8px 12px',
                      borderRadius: 10,
                      border: '1px solid var(--border-hairline)',
                      background: enabled ? 'var(--bg-surface)' : 'var(--bg-canvas)',
                      opacity: enabled ? 1 : 0.58,
                    }}
                  >
                    <label
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        flex: 1,
                        minWidth: 0,
                        cursor: 'pointer',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={enabled}
                        disabled={enabled && draft.enabledModules.length <= 1}
                        onChange={() => toggleModule(id)}
                      />
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span style={{ fontWeight: 650, fontSize: 13 }}>{meta.label}</span>
                          {isDefault && (
                            <span
                              style={{
                                fontSize: 10,
                                padding: '1px 6px',
                                borderRadius: 99,
                                background: 'var(--accent-soft)',
                                color: 'var(--accent)',
                                fontWeight: 700,
                              }}
                            >
                              默认首页
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)', marginTop: 1 }}>
                          {meta.desc}
                        </div>
                      </div>
                    </label>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                      <button
                        type="button"
                        className={`btn btn-ghost btn-icon btn-sm`}
                        style={{
                          width: 26,
                          height: 26,
                          color: isDefault ? '#f5a623' : 'var(--ink-tertiary)',
                        }}
                        title="设为打开本项目时的默认落脚页"
                        onClick={() => setDefaultModule(id)}
                      >
                        <Star size={13} fill={isDefault ? '#f5a623' : 'none'} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon btn-sm"
                        style={{ width: 26, height: 26 }}
                        disabled={!enabled || enabledIdx === 0}
                        title="上移"
                        onClick={() => moveEnabled(id, -1)}
                      >
                        <ArrowUp size={13} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon btn-sm"
                        style={{ width: 26, height: 26 }}
                        disabled={!enabled || enabledIdx === draft.enabledModules.length - 1}
                        title="下移"
                        onClick={() => moveEnabled(id, 1)}
                      >
                        <ArrowDown size={13} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 3. Structural toggles */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
              gap: 8,
              padding: '10px 12px',
              borderRadius: 10,
              background: 'var(--bg-canvas)',
              border: '1px solid var(--border-hairline)',
              fontSize: 12,
            }}
          >
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={draft.showEpisodeList}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, presetId: 'custom', showEpisodeList: e.target.checked }))
                }
              />
              <span>显示左侧「剧集目录」（多集剧适用）</span>
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={draft.showSceneAnchors}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, presetId: 'custom', showSceneAnchors: e.target.checked }))
                }
              />
              <span>显示场次锚点与按场分组</span>
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={Boolean(draft.compactSidebar)}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, presetId: 'custom', compactSidebar: e.target.checked }))
                }
              />
              <span>默认收起左侧栏（大屏模式）</span>
            </label>
          </div>
        </div>

        {/* Footer */}
        <div
          style={{
            padding: '12px 20px',
            borderTop: '1px solid var(--border-hairline)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            flexWrap: 'wrap',
            background: 'var(--bg-surface)',
          }}
        >
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              disabled={saving}
              onClick={() => {
                saveUserDefaultWorkbench(draft);
                onSavedGlobalDefault?.('已将当前工作台布局设为新建项目的全局默认模板');
              }}
            >
              设为我的默认模板
            </button>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              disabled={saving}
              onClick={() => setDraft(normalizeWorkbenchConfig(WORKBENCH_PRESETS[0].config))}
            >
              <RotateCcw size={12} />
              恢复全功能默认
            </button>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-sm" disabled={saving} onClick={onClose}>
              取消
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={saving}
              onClick={() => void handleApply()}
            >
              <Check size={13} />
              {saving ? '保存中…' : '应用到当前项目'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
