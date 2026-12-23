import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Compass,
  Download,
  GitBranch,
  Plus,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  CharacterRelation,
  DevelopmentBible,
  ProjectMeta,
  StoryBeat,
} from '../types';
import { AppleSelect } from './AppleSelect';

const TIER_OPTIONS = [
  { value: '自由创意 / 视觉设计', label: '自由创意 / 视觉设计（海报 · 概念图 · 社媒）' },
  { value: '短片 / 宣传片 / TVC', label: '短片 / 宣传片 / TVC（品牌广告 · 剧情短片）' },
  { value: '音乐 MV / 音画短片', label: '音乐 MV / 音画短片（节奏卡点 · 演唱视觉）' },
  { value: '极速测试档', label: '极速测试档（轻量化投流 / 快速验证）' },
  { value: '量产精品档', label: '量产精品档（日更竖屏短剧 / 漫剧）' },
  { value: '精品电影档', label: '精品电影档（分账中剧 / 精品剧）' },
  { value: '院线工业档', label: '院线工业档（影视长片 / Pitch Reel）' },
];

const ASPECT_OPTIONS = [
  { value: '16:9', label: '16:9 横屏视频 / 短片 / MV' },
  { value: '9:16', label: '9:16 竖屏短剧 / 短视频' },
  { value: '1:1', label: '1:1 方形海报 / 社媒封面' },
  { value: '3:4', label: '3:4 小红书 / 竖版图文' },
  { value: '4:5', label: '4:5 社媒信息流 / 广告' },
  { value: '2.39:1', label: '2.39:1 变形宽银幕电影' },
];

interface Props {
  project: ProjectMeta;
  bible: DevelopmentBible;
  onSaveBible: (patch: Partial<DevelopmentBible>) => Promise<void>;
  onUpdateProject: (patch: Partial<ProjectMeta>) => Promise<void>;
  onExportBiblePack: () => Promise<void>;
  onNextStage: () => void;
}

export const DevelopmentBibleView: React.FC<Props> = ({
  project,
  bible,
  onSaveBible,
  onUpdateProject,
  onExportBiblePack,
  onNextStage,
}) => {
  const [draft, setDraft] = useState<DevelopmentBible>(bible);
  const [projTitle, setProjTitle] = useState(project.title);
  const [projAspect, setProjAspect] = useState(project.aspectRatio || '16:9');
  const [projTier, setProjTier] = useState(project.tier || '短片 / 宣传片 / TVC');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    setDraft(bible);
    setDirty(false);
  }, [bible]);

  useEffect(() => {
    setProjTitle(project.title);
    setProjAspect(project.aspectRatio || '16:9');
    setProjTier(project.tier || '短片 / 宣传片 / TVC');
    setDirty(false);
  }, [project]);

  const aspectChoices = useMemo(() => {
    if (projAspect && !ASPECT_OPTIONS.some((o) => o.value === projAspect)) {
      return [{ value: projAspect, label: `${projAspect} 自定义画幅` }, ...ASPECT_OPTIONS];
    }
    return ASPECT_OPTIONS;
  }, [projAspect]);

  const tierChoices = useMemo(() => {
    if (projTier && !TIER_OPTIONS.some((o) => o.value === projTier)) {
      return [{ value: projTier, label: projTier }, ...TIER_OPTIONS];
    }
    return TIER_OPTIONS;
  }, [projTier]);

  const palette = draft.colorPalette && draft.colorPalette.length > 0
    ? draft.colorPalette
    : ['#0E1726', '#192940', '#FFAE42'];

  const patchDraft = (patch: Partial<DevelopmentBible>) => {
    setDraft((prev) => ({ ...prev, ...patch }));
    setDirty(true);
  };

  const handleSaveAll = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await onUpdateProject({
        title: projTitle.trim() || project.title,
        aspectRatio: projAspect,
        tier: projTier,
        styleBible: draft.visualBible,
      });
      await onSaveBible(draft);
      setDirty(false);
    } finally {
      setSaving(false);
    }
  };

  const handleExportPack = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      await onExportBiblePack();
    } finally {
      setExporting(false);
    }
  };

  const addRelation = () => {
    const next: CharacterRelation = {
      id: `rel_${Date.now().toString(36)}`,
      from: '',
      to: '',
      tension: '',
      arc: '',
    };
    patchDraft({ relationships: [...(draft.relationships || []), next] });
  };

  const addBeat = () => {
    const idx = (draft.beats || []).length + 1;
    const next: StoryBeat = {
      id: `beat_${Date.now().toString(36)}`,
      episodeCode: 'EP01',
      stage: `节拍 ${String(idx).padStart(2, '0')}`,
      title: '',
      summary: '',
      hookType: '关键转折',
    };
    patchDraft({ beats: [...(draft.beats || []), next] });
  };

  const updateSwatch = (index: number, hex: string) => {
    const next = [...palette];
    next[index] = hex.toUpperCase();
    patchDraft({ colorPalette: next });
  };

  const addSwatch = () => {
    if (palette.length >= 8) return;
    patchDraft({ colorPalette: [...palette, '#38BDF8'] });
  };

  const removeSwatch = (index: number) => {
    if (palette.length <= 1) return;
    patchDraft({ colorPalette: palette.filter((_, i) => i !== index) });
  };

  return (
    <>
      <div className="stage-header">
        <div>
          <h1 className="stage-title">策划立项与创作圣经</h1>
          <p className="stage-subtitle">
            适用于自由画布、视觉设计、短片 / TVC、MV 与长短剧集——先锚定项目规格、影调调色规范、关系结构与叙事节拍
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn"
            disabled={exporting}
            onClick={() => void handleExportPack()}
          >
            <Download size={13} />
            {exporting ? '打包导出中…' : '导出圣经包'}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={saving}
            onClick={() => void handleSaveAll()}
          >
            <Save size={13} />
            {saving ? '保存中…' : dirty ? '保存立项圣经 *' : '保存立项圣经'}
          </button>
          <button type="button" className="btn" onClick={onNextStage}>
            下一步：剧本拆解
            <ArrowRight size={13} />
          </button>
        </div>
      </div>

      <div className="stage-scroll" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
        {/* Row 1: Project Specs & Visual Bible */}
        <div className="auto-grid-2" style={{ gap: 16 }}>
          <div className="surface-card" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 15 }}>
              <Compass size={16} color="var(--accent)" />
              项目规格与创作定位
            </div>

            <div className="grid-2" style={{ gap: 12 }}>
              <div className="field-group">
                <label className="field-label">项目名称</label>
                <input
                  className="apple-input"
                  placeholder="输入项目名（作品 / 品牌片 / MV / 剧集）"
                  value={projTitle}
                  onChange={(e) => {
                    setProjTitle(e.target.value);
                    setDirty(true);
                  }}
                />
              </div>
              <div className="field-group">
                <label className="field-label">创作形态与制作档位</label>
                <AppleSelect
                  className="apple-select"
                  value={projTier}
                  onChange={(val) => {
                    setProjTier(val);
                    setDirty(true);
                  }}
                >
                  {tierChoices.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </AppleSelect>
              </div>
            </div>

            <div className="grid-2" style={{ gap: 12 }}>
              <div className="field-group">
                <label className="field-label">主画幅比例</label>
                <AppleSelect
                  className="apple-select"
                  value={projAspect}
                  onChange={(val) => {
                    setProjAspect(val);
                    setDirty(true);
                  }}
                >
                  {aspectChoices.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </AppleSelect>
              </div>
              <div className="grid-2" style={{ gap: 8 }}>
                <div className="field-group">
                  <label className="field-label">单元 / 集数</label>
                  <input
                    className="apple-input mono"
                    type="number"
                    min="1"
                    max="200"
                    value={draft.episodePlanCount || 1}
                    onChange={(e) =>
                      patchDraft({ episodePlanCount: Math.max(1, Number(e.target.value) || 1) })
                    }
                  />
                </div>
                <div className="field-group">
                  <label className="field-label">目标时长 (秒)</label>
                  <input
                    className="apple-input mono"
                    type="number"
                    min="5"
                    max="7200"
                    value={draft.targetRuntimeSec || 60}
                    onChange={(e) =>
                      patchDraft({ targetRuntimeSec: Math.max(5, Number(e.target.value) || 60) })
                    }
                  />
                </div>
              </div>
            </div>

            <div className="field-group">
              <label className="field-label">一句话核心创意 / 卖点 (Logline)</label>
              <textarea
                className="apple-textarea"
                style={{ minHeight: 72 }}
                placeholder="用 1–2 句话说明核心视觉概念、故事钩子或商业传播目标…"
                value={draft.logline || ''}
                onChange={(e) => patchDraft({ logline: e.target.value })}
              />
            </div>

            <div className="field-group">
              <label className="field-label">目标受众与发布平台</label>
              <input
                className="apple-input"
                placeholder="例如：小红书图文 / B站横屏短片 / 抖音竖屏 / 品牌官网主视觉"
                value={draft.targetAudience || ''}
                onChange={(e) => patchDraft({ targetAudience: e.target.value })}
              />
            </div>
          </div>

          <div className="surface-card" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 15 }}>
                <Sparkles size={16} color="var(--status-locked)" />
                世界观 & 视觉摄影圣经
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                {palette.map((hex, i) => (
                  <div
                    key={`${hex}-${i}`}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 3,
                      padding: '2px 5px',
                      borderRadius: 99,
                      background: 'var(--bg-subtle)',
                      border: '1px solid var(--border-hairline)',
                    }}
                  >
                    <input
                      type="color"
                      value={/^#[0-9a-f]{6}$/i.test(hex) ? hex : '#0E1726'}
                      onChange={(e) => updateSwatch(i, e.target.value)}
                      title={`调整色板 ${hex}`}
                      style={{
                        width: 16,
                        height: 16,
                        padding: 0,
                        border: 'none',
                        background: 'transparent',
                        cursor: 'pointer',
                      }}
                    />
                    <span className="mono" style={{ fontSize: 10, color: 'var(--ink-secondary)' }}>
                      {hex}
                    </span>
                    {palette.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeSwatch(i)}
                        title="移除色块"
                        style={{
                          border: 'none',
                          background: 'transparent',
                          color: 'var(--ink-tertiary)',
                          cursor: 'pointer',
                          padding: 0,
                          display: 'grid',
                          placeItems: 'center',
                        }}
                      >
                        <X size={10} />
                      </button>
                    )}
                  </div>
                ))}
                {palette.length < 8 && (
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    style={{ height: 22, padding: '0 6px', fontSize: 11 }}
                    onClick={addSwatch}
                    title="新增调色主色"
                  >
                    <Plus size={11} />
                  </button>
                )}
              </div>
            </div>

            <div className="field-group">
              <label className="field-label">世界观设定 / 创意背景 (World Bible)</label>
              <textarea
                className="apple-textarea"
                style={{ minHeight: 92 }}
                placeholder="描述时代背景、空间气质、品牌理念或核心戏剧规则…"
                value={draft.worldBible || ''}
                onChange={(e) => patchDraft({ worldBible: e.target.value })}
              />
            </div>

            <div className="field-group">
              <label className="field-label">视觉影调、镜头焦段与调色规范 (Visual Bible)</label>
              <textarea
                className="apple-textarea"
                style={{ minHeight: 80 }}
                placeholder="例如：35mm 电影胶片质感、低饱和青灰暗部配暖琥珀高光、自然柔光主灯…"
                value={draft.visualBible || ''}
                onChange={(e) => patchDraft({ visualBible: e.target.value })}
              />
            </div>

            <div className="field-group">
              <label className="field-label">
                <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                  <ShieldCheck size={12} color="var(--status-edited)" />
                  合规审查与版权前置基线
                </span>
              </label>
              <input
                className="apple-input"
                placeholder="例如：全员原创形象、商用音乐授权确认、品牌 Logo 使用规范…"
                value={draft.complianceNotes || ''}
                onChange={(e) => patchDraft({ complianceNotes: e.target.value })}
              />
            </div>
          </div>
        </div>

        {/* Row 2: Character / Entity Relationship Matrix */}
        <div className="surface-card" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <div>
              <div style={{ fontWeight: 700, fontSize: 15, display: 'flex', alignItems: 'center', gap: 8 }}>
                <GitBranch size={15} color="var(--accent)" />
                人物 / 主体关系与戏剧张力矩阵
              </div>
              <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginTop: 2 }}>
                梳理角色对立、人物弧光，或短片 / 广告中核心主体与场景元素的对照关系
              </div>
            </div>
            <button type="button" className="btn btn-sm" onClick={addRelation}>
              <Plus size={12} />
              新增关系行
            </button>
          </div>

          {(draft.relationships || []).length === 0 ? (
            <div
              style={{
                padding: '24px 16px',
                borderRadius: 14,
                border: '1px dashed var(--border-strong)',
                background: 'var(--bg-canvas)',
                textAlign: 'center',
                color: 'var(--ink-secondary)',
                fontSize: 12.5,
              }}
            >
              <div>尚未添加人物或主体关系</div>
              <button
                type="button"
                className="btn btn-sm"
                style={{ marginTop: 10 }}
                onClick={addRelation}
              >
                <Plus size={12} />
                添加第一组关系
              </button>
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="apple-table">
                <thead>
                  <tr>
                    <th style={{ width: '18%' }}>主体 / 人物 A</th>
                    <th style={{ width: '18%' }}>主体 / 人物 B</th>
                    <th style={{ width: '30%' }}>核心张力 / 关联设定</th>
                    <th style={{ width: '28%' }}>演变弧光 / 节奏变化</th>
                    <th style={{ width: '6%' }} />
                  </tr>
                </thead>
                <tbody>
                  {(draft.relationships || []).map((rel) => (
                    <tr key={rel.id}>
                      <td>
                        <input
                          className="apple-input"
                          placeholder="如：主角 / 产品"
                          value={rel.from}
                          onChange={(e) =>
                            patchDraft({
                              relationships: draft.relationships.map((r) =>
                                r.id === rel.id ? { ...r, from: e.target.value } : r
                              ),
                            })
                          }
                        />
                      </td>
                      <td>
                        <input
                          className="apple-input"
                          placeholder="如：对手 / 场景"
                          value={rel.to}
                          onChange={(e) =>
                            patchDraft({
                              relationships: draft.relationships.map((r) =>
                                r.id === rel.id ? { ...r, to: e.target.value } : r
                              ),
                            })
                          }
                        />
                      </td>
                      <td>
                        <input
                          className="apple-input"
                          placeholder="隐藏冲突、情感羁绊或视觉反差"
                          value={rel.tension}
                          onChange={(e) =>
                            patchDraft({
                              relationships: draft.relationships.map((r) =>
                                r.id === rel.id ? { ...r, tension: e.target.value } : r
                              ),
                            })
                          }
                        />
                      </td>
                      <td>
                        <input
                          className="apple-input"
                          placeholder="从开场到高潮的变化路径"
                          value={rel.arc}
                          onChange={(e) =>
                            patchDraft({
                              relationships: draft.relationships.map((r) =>
                                r.id === rel.id ? { ...r, arc: e.target.value } : r
                              ),
                            })
                          }
                        />
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon btn-sm"
                          style={{ color: 'var(--danger)' }}
                          title="删除该关系行"
                          onClick={() =>
                            patchDraft({
                              relationships: draft.relationships.filter((r) => r.id !== rel.id),
                            })
                          }
                        >
                          <Trash2 size={13} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Row 3: Beat Sheet & Hook Planner */}
        <div className="surface-card" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <div>
              <div style={{ fontWeight: 700, fontSize: 15 }}>
                叙事节拍表 & 黄金钩子设计 (Beat Sheet)
              </div>
              <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginTop: 2 }}>
                适用于广告分段、MV 副歌高潮、短片起承转合及剧集前 3 秒钩子，所有节拍可被外部 Agent 经 `bible_get` 读取
              </div>
            </div>
            <button type="button" className="btn btn-sm btn-primary" onClick={addBeat}>
              <Plus size={12} />
              新增节拍
            </button>
          </div>

          {(draft.beats || []).length === 0 ? (
            <div
              style={{
                padding: '26px 16px',
                borderRadius: 14,
                border: '1px dashed var(--border-strong)',
                background: 'var(--bg-canvas)',
                textAlign: 'center',
                color: 'var(--ink-secondary)',
                fontSize: 12.5,
              }}
            >
              <div>尚未规划叙事节拍表</div>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                style={{ marginTop: 10 }}
                onClick={addBeat}
              >
                <Plus size={12} />
                创建首个叙事节拍
              </button>
            </div>
          ) : (
            <div className="auto-grid-3" style={{ gap: 14 }}>
              {(draft.beats || []).map((beat) => (
                <div
                  key={beat.id}
                  style={{
                    padding: 14,
                    borderRadius: 14,
                    background: 'var(--bg-canvas)',
                    border: '1px solid var(--border-hairline)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 9,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                    <input
                      className="apple-input mono"
                      style={{ padding: '4px 7px', fontSize: 11, flex: 1 }}
                      placeholder="阶段（如 0-3s 开场）"
                      value={beat.stage}
                      onChange={(e) =>
                        patchDraft({
                          beats: draft.beats.map((b) =>
                            b.id === beat.id ? { ...b, stage: e.target.value } : b
                          ),
                        })
                      }
                    />
                    <input
                      className="apple-input"
                      style={{ padding: '4px 7px', fontSize: 11, width: 92 }}
                      placeholder="钩子类型"
                      value={beat.hookType}
                      onChange={(e) =>
                        patchDraft({
                          beats: draft.beats.map((b) =>
                            b.id === beat.id ? { ...b, hookType: e.target.value } : b
                          ),
                        })
                      }
                    />
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon btn-sm"
                      style={{ color: 'var(--danger)', flexShrink: 0 }}
                      title="删除该节拍"
                      onClick={() =>
                        patchDraft({
                          beats: draft.beats.filter((b) => b.id !== beat.id),
                        })
                      }
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                  <input
                    className="apple-input"
                    style={{ fontWeight: 600 }}
                    placeholder="节拍标题（如：视觉冲击开场 / 情绪反转）"
                    value={beat.title}
                    onChange={(e) =>
                      patchDraft({
                        beats: draft.beats.map((b) =>
                          b.id === beat.id ? { ...b, title: e.target.value } : b
                        ),
                      })
                    }
                  />
                  <textarea
                    className="apple-textarea"
                    style={{ minHeight: 68, fontSize: 12 }}
                    placeholder="描述该节拍的画面动作、信息增量或情绪起伏…"
                    value={beat.summary}
                    onChange={(e) =>
                      patchDraft({
                        beats: draft.beats.map((b) =>
                          b.id === beat.id ? { ...b, summary: e.target.value } : b
                        ),
                      })
                    }
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  );
};
