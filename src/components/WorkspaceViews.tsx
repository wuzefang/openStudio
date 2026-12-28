import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  FolderOpen,
  GitMerge,
  Globe,
  Image as ImageIcon,
  Layers,
  Link2,
  Loader2,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Search,
  Share2,
  Sparkles,
  Trash2,
  Unlock,
  Upload,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import { AppleSelect } from './AppleSelect';
import { MediaPoolPanel, type MediaPoolPanelProps } from './MediaPoolPanel';
import { NovelSplitterModal } from './NovelSplitterModal';
import { AssetCompileModal } from './AssetCompileModal';
import { SkillPackPanel } from './SkillPackPanel';
import { useI18n } from '../i18n';
import { api } from '../api';
import type {
  AssetCard,
  AssetStateEvent,
  Episode,
  MarketplaceSkill,
  OutfitVariant,
  ProviderConfig,
  SkillDoc,
  WorkspaceState,
} from '../types';

const SAMPLE_SCRIPT_TEMPLATE = `### 场1 · 内/夜 · 工作室
主角坐在台灯下端详桌上物证，窗外雨点敲打玻璃。
主角：这枚印记绝不是巧合。

### 场2 · 外/夜 · 街头巷口
冷雨霓虹倒映在湿滑路面，一道黑影迅速转过街角。
`;

const IMAGE_MODEL_SUGGESTIONS = [
  'Nano Banana 3 / Edit',
  'Seedream 5.0',
  'Local ComfyUI (Flux / Wan)',
];

const VIDEO_MODEL_SUGGESTIONS = [
  'Seedance 2.6 Pro',
  'MiniMax H3 Developer',
  'HappyWan 2.5',
  'Kling 2.1 Master',
];

const ASSET_KIND_LABELS: Record<string, string> = {
  character: '角色',
  scene: '场景',
  prop: '道具',
  style: '风格',
  voice: '声线',
};

export interface GlobalAssetItem {
  uid: string;
  projectId: string;
  projectTitle: string;
  assetId: string;
  name: string;
  kind: string;
  role: string;
  visualAnchor: string;
  previewUrl: string;
  ownership: string;
}

function readImageFileAsOptimizedDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读取图片文件失败'));
    reader.onload = () => {
      const rawUrl = String(reader.result || '');
      if (!rawUrl.startsWith('data:image/') || file.type === 'image/svg+xml' || file.size <= 450 * 1024) {
        resolve(rawUrl);
        return;
      }
      const img = new Image();
      img.onload = () => {
        try {
          const maxSide = 960;
          const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(rawUrl);
            return;
          }
          ctx.drawImage(img, 0, 0, w, h);
          const compressed = canvas.toDataURL('image/jpeg', 0.86);
          resolve(compressed.length < rawUrl.length ? compressed : rawUrl);
        } catch {
          resolve(rawUrl);
        }
      };
      img.onerror = () => resolve(rawUrl);
      img.src = rawUrl;
    };
    reader.readAsDataURL(file);
  });
}

export const ScriptView: React.FC<{
  episode: Episode;
  workspaceDir: string;
  onSave: (scriptMd: string, syncShots: boolean) => Promise<void>;
  onExtractBreakdown: () => Promise<void>;
  project?: WorkspaceState['project'];
  bible?: WorkspaceState['bible'];
  episodeCount?: number;
  assetCount?: number;
  onUploadScriptFile?: (file: File, opts: { splitEpisodes: boolean; autoUnderstand: boolean }) => Promise<void>;
  onIngestCurrentScript?: (rawText: string, opts: { splitEpisodes: boolean; autoUnderstand: boolean }) => Promise<void>;
  onExtractAssets?: (scope: 'episode' | 'all') => Promise<void>;
  onGenerateStoryboard?: (opts: { syncToCanvas: boolean }) => Promise<void>;
  onBatchGenerateVideo?: () => Promise<void>;
  onSaveBible?: (patch: Partial<WorkspaceState['bible']>) => Promise<void>;
  onNavigateStage?: (stage: 'assets' | 'matrix' | 'studio' | 'canvas' | 'review') => void;
  onAskAgent?: (prefillPrompt: string) => void;
  onWorkspaceUpdated?: (next: WorkspaceState) => void;
  onToast?: (msg: string) => void;
}> = ({
  episode,
  workspaceDir,
  onSave,
  onExtractBreakdown,
  project,
  bible,
  episodeCount,
  assetCount,
  onUploadScriptFile,
  onIngestCurrentScript,
  onExtractAssets,
  onGenerateStoryboard,
  onBatchGenerateVideo,
  onSaveBible,
  onNavigateStage,
  onAskAgent,
  onWorkspaceUpdated,
  onToast,
}) => {
  const { t } = useI18n();
  const [draft, setDraft] = useState(episode.scriptMd);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [splitEpisodes, setSplitEpisodes] = useState(true);
  const [uploadingScript, setUploadingScript] = useState(false);
  const [understanding, setUnderstanding] = useState(false);
  const [dragOverScript, setDragOverScript] = useState(false);
  const [novelModalOpen, setNovelModalOpen] = useState(false);
  const [pipelineNotice, setPipelineNotice] = useState<{
    tone: 'info' | 'error';
    text: string;
    jumpStage?: 'assets' | 'matrix' | 'studio' | 'canvas' | 'review';
    jumpLabel?: string;
  } | null>(null);

  const bibleThemeValue =
    ((bible as (WorkspaceState['bible'] & { theme?: string }) | undefined)?.theme ??
      bible?.worldBible ??
      '');
  const [bibleOpen, setBibleOpen] = useState<boolean>(
    Boolean(bible?.logline?.trim() || bible?.visualBible?.trim() || bibleThemeValue.trim())
  );
  const [bibleLogline, setBibleLogline] = useState(bible?.logline || '');
  const [bibleTheme, setBibleTheme] = useState(bibleThemeValue);
  const [bibleVisual, setBibleVisual] = useState(bible?.visualBible || '');
  const [bibleDirty, setBibleDirty] = useState(false);
  const [savingBible, setSavingBible] = useState(false);

  const scriptFileInputRef = useRef<HTMLInputElement>(null);
  const breakdownSectionRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setDraft(episode.scriptMd);
    setDirty(false);
  }, [episode.scriptMd]);

  useEffect(() => {
    setBibleLogline(bible?.logline || '');
    setBibleTheme(
      (bible as (WorkspaceState['bible'] & { theme?: string }) | undefined)?.theme ??
        bible?.worldBible ??
        ''
    );
    setBibleVisual(bible?.visualBible || '');
    setBibleDirty(false);
  }, [bible]);

  const breakdownRows = episode.breakdown || [];
  const isEpisodic =
    project?.workspaceLens === 'short_drama' ||
    project?.workspaceLens === 'cinema_series' ||
    (episodeCount ?? 1) > 1;
  const hasScript = Boolean(draft.trim());
  const isPipelineBusy = uploadingScript || understanding || extracting;

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await onSave(draft, false);
      setDirty(false);
    } finally {
      setSaving(false);
    }
  };

  const handleExtract = async () => {
    if (extracting) return;
    setExtracting(true);
    setPipelineNotice(null);
    try {
      if (dirty && draft.trim()) {
        await onSave(draft, false);
        setDirty(false);
      }
      await onExtractBreakdown();
      setPipelineNotice({
        tone: 'info',
        text: '已完成顺场与场次拆解表提取。',
        jumpStage: onNavigateStage ? 'matrix' : undefined,
        jumpLabel: '查看分集与顺场表',
      });
    } catch (err) {
      setPipelineNotice({ tone: 'error', text: (err as Error).message || '场次拆解失败' });
    } finally {
      setExtracting(false);
    }
  };

  const handleScriptFile = async (file: File) => {
    if (uploadingScript) return;
    const validExt = /\.(docx|txt|md|fountain|pdf)$/i.test(file.name);
    if (!validExt) {
      setPipelineNotice({
        tone: 'error',
        text: '暂不支持该格式，请上传 .docx、.txt、.md、.fountain 或 .pdf 剧本文件。',
      });
      return;
    }
    setUploadingScript(true);
    setPipelineNotice(null);
    try {
      if (onUploadScriptFile) {
        await onUploadScriptFile(file, { splitEpisodes, autoUnderstand: true });
        setBibleOpen(true);
        setPipelineNotice({
          tone: 'info',
          text: `已导入《${file.name}》并完成剧本解析与拆场。`,
          jumpStage: onNavigateStage ? 'matrix' : undefined,
          jumpLabel: '查看分集与顺场表',
        });
      } else if (/\.(txt|md|fountain)$/i.test(file.name)) {
        const text = await file.text();
        setDraft(text);
        setDirty(true);
        setPipelineNotice({
          tone: 'info',
          text: `已载入《${file.name}》文本内容，请点击「保存剧本」或「AI 理解并分集/拆场」。`,
        });
      } else {
        setPipelineNotice({
          tone: 'error',
          text: '当前入口未挂载文档解析服务，请使用 .txt/.md/.fountain 或粘贴正文。',
        });
      }
    } catch (err) {
      setPipelineNotice({ tone: 'error', text: (err as Error).message || '上传并解析剧本失败' });
    } finally {
      setUploadingScript(false);
    }
  };

  const handleIngestCurrent = async () => {
    if (!draft.trim() || understanding) return;
    setUnderstanding(true);
    setPipelineNotice(null);
    try {
      if (onIngestCurrentScript) {
        await onIngestCurrentScript(draft, { splitEpisodes, autoUnderstand: true });
        setDirty(false);
        setBibleOpen(true);
        setPipelineNotice({
          tone: 'info',
          text: splitEpisodes
            ? '已完成 AI 剧本理解、自动分集与顺场拆解。'
            : '已完成当前集剧本理解与场次拆解。',
          jumpStage: onNavigateStage ? 'matrix' : undefined,
          jumpLabel: '查看分集与顺场表',
        });
      } else {
        await handleExtract();
      }
    } catch (err) {
      setPipelineNotice({ tone: 'error', text: (err as Error).message || 'AI 剧本理解与拆解失败' });
    } finally {
      setUnderstanding(false);
    }
  };

  const handleSaveBibleInline = async () => {
    if (!onSaveBible || savingBible || !bibleDirty) return;
    setSavingBible(true);
    try {
      await onSaveBible({
        logline: bibleLogline.trim(),
        worldBible: bibleTheme.trim(),
        visualBible: bibleVisual.trim(),
      });
      setBibleDirty(false);
    } finally {
      setSavingBible(false);
    }
  };

  const buildContextAgentPrompt = () => {
    const title = project?.title ? `《${project.title}》` : '当前项目';
    if (!hasScript) {
      return `请围绕${title}，帮我起草 ${episode.code} 的标准剧本（含场头、动作与对白），写完后自动拆出场次与顺场表。`;
    }
    return `请帮我深度理解和润色${title}（${episode.code}）的剧本，完善故事大纲与视觉风格，${isEpisodic && splitEpisodes ? '自动分集并' : ''}提取完整场次拆解表。`;
  };

  void workspaceDir;
  void assetCount;
  void onExtractAssets;
  void onGenerateStoryboard;
  void onBatchGenerateVideo;

  return (
    <>
      <div className="stage-header">
        <div>
          <h1 className="stage-title">{t('剧本正文', 'Script')} ({episode.code})</h1>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <button
            type="button"
            className="btn btn-secondary"
            data-testid="open-novel-splitter"
            onClick={() => setNovelModalOpen(true)}
            title={t('粘贴小说章节或大纲，一键拆分多集、角色与分镜', 'Paste chapters or outline to split into episodes, assets & shots')}
          >
            <BookOpen size={13} color="var(--accent)" />
            {t('小说拆剧', 'Split Story')}
          </button>
          {onAskAgent && (
            <button
              type="button"
              className="btn"
              onClick={() => onAskAgent(buildContextAgentPrompt())}
              title={t('打开 AI 助手协助写剧本、润色或拆分集数', 'Ask AI Director to write, polish, or break down scenes')}
            >
              <Sparkles size={13} color="var(--accent)" />
              {t('AI 帮写 / 拆场', 'AI Assist')}
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary"
            disabled={!dirty || saving}
            onClick={() => void handleSave()}
          >
            <Save size={13} />
            {saving ? t('保存中…', 'Saving…') : dirty ? t('保存剧本', 'Save') : t('已保存', 'Saved')}
          </button>
        </div>
      </div>

      <NovelSplitterModal
        open={novelModalOpen}
        onClose={() => setNovelModalOpen(false)}
        onSuccess={(nextState, summary) => {
          onWorkspaceUpdated?.(nextState);
          onToast?.(summary);
          setPipelineNotice({
            tone: 'info',
            text: summary,
            jumpStage: onNavigateStage ? 'matrix' : undefined,
            jumpLabel: t('查看分集表', 'View Episodes'),
          });
        }}
      />

      <div className="stage-scroll" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <input
          ref={scriptFileInputRef}
          type="file"
          accept=".docx,.txt,.md,.fountain,.pdf"
          style={{ display: 'none' }}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void handleScriptFile(file);
          }}
        />

        {/* Unified Clean Script Editor Workspace (drag-and-drop script upload + compact inline toolbar) */}
        <div
          className="surface-card"
          onDragOver={(e) => {
            e.preventDefault();
            if (!dragOverScript) setDragOverScript(true);
          }}
          onDragLeave={() => setDragOverScript(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOverScript(false);
            const file = e.dataTransfer.files?.[0];
            if (file) void handleScriptFile(file);
          }}
          style={{
            padding: '14px 18px',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            border: dragOverScript
              ? '1.5px dashed var(--accent)'
              : '1px solid var(--border-hairline)',
            background: dragOverScript ? 'var(--accent-soft)' : undefined,
            transition: 'border-color 0.15s ease, background 0.15s ease',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              flexWrap: 'wrap',
              paddingBottom: 10,
              borderBottom: '1px solid var(--border-hairline)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={isPipelineBusy}
                onClick={() => scriptFileInputRef.current?.click()}
              >
                {uploadingScript ? <Loader2 size={13} /> : <Upload size={13} />}
                {uploadingScript ? t('解析中…', 'Parsing…') : t('导入剧本', 'Import Script')}
              </button>

              <button
                type="button"
                className="btn btn-sm"
                disabled={isPipelineBusy || !draft.trim()}
                title={!draft.trim() ? t('请先输入或导入剧本正文', 'Write or upload a script first') : t('解析剧本并切分场次', 'Parse script into scenes')}
                onClick={() => void handleIngestCurrent()}
              >
                {understanding || extracting ? <Loader2 size={13} /> : <Wand2 size={13} />}
                {understanding ? t('拆场中…', 'Splitting…') : t('切分场次', 'Split Scenes')}
              </button>

              {!draft.trim() && (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => {
                    setDraft(SAMPLE_SCRIPT_TEMPLATE);
                    setDirty(true);
                  }}
                >
                  <Sparkles size={12} />
                  插入示例场次
                </button>
              )}

              {(bible || onSaveBible) && (
                <button
                  type="button"
                  className={`btn btn-sm ${bibleOpen ? 'btn-primary' : 'btn-ghost'}`}
                  onClick={() => setBibleOpen((v) => !v)}
                >
                  <BookOpen size={12} />
                  策划与视觉圣经
                  {bibleOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                </button>
              )}
            </div>

            {isEpisodic && (
              <label
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 11.5,
                  color: splitEpisodes ? 'var(--accent)' : 'var(--ink-tertiary)',
                  cursor: 'pointer',
                  userSelect: 'none',
                }}
              >
                <input
                  type="checkbox"
                  checked={splitEpisodes}
                  onChange={(e) => setSplitEpisodes(e.target.checked)}
                  style={{ accentColor: 'var(--accent)', margin: 0 }}
                />
                <span>自动拆多集</span>
              </label>
            )}
          </div>

          {pipelineNotice && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                flexWrap: 'wrap',
                padding: '7px 11px',
                borderRadius: 9,
                fontSize: 12,
                background:
                  pipelineNotice.tone === 'error' ? 'var(--danger-bg)' : 'var(--status-edited-bg)',
                color: pipelineNotice.tone === 'error' ? 'var(--danger)' : 'var(--status-edited)',
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                {pipelineNotice.tone === 'error' ? (
                  <AlertCircle size={13} />
                ) : (
                  <CheckCircle2 size={13} />
                )}
                {pipelineNotice.text}
              </span>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                {pipelineNotice.jumpStage && onNavigateStage && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ height: 24, fontSize: 11.5 }}
                    onClick={() => onNavigateStage(pipelineNotice.jumpStage!)}
                  >
                    {pipelineNotice.jumpLabel || '立即查看'}
                    <ChevronRight size={12} />
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-ghost btn-icon"
                  style={{ width: 20, height: 20, padding: 0 }}
                  aria-label="关闭提示"
                  onClick={() => setPipelineNotice(null)}
                >
                  <X size={12} />
                </button>
              </div>
            </div>
          )}

          {bibleOpen && (bible || onSaveBible) && (
            <div
              style={{
                padding: '12px 14px',
                borderRadius: 10,
                background: 'var(--bg-canvas)',
                border: '1px solid var(--border-hairline)',
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-secondary)' }}>
                  策划大纲与视觉圣经（自动注入资产与分镜编译器）
                </span>
                {onSaveBible && bibleDirty && (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={savingBible}
                    onClick={() => void handleSaveBibleInline()}
                  >
                    <Save size={12} />
                    {savingBible ? '保存中…' : '保存圣经'}
                  </button>
                )}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
                <div className="field-group">
                  <label className="field-label">一句话梗概 (Logline)</label>
                  <textarea
                    className="apple-textarea"
                    style={{ minHeight: 62, fontSize: 12 }}
                    readOnly={!onSaveBible}
                    placeholder="核心冲突、主角目标与悬念钩子…"
                    value={bibleLogline}
                    onChange={(e) => {
                      setBibleLogline(e.target.value);
                      setBibleDirty(true);
                    }}
                  />
                </div>
                <div className="field-group">
                  <label className="field-label">题材与世界观</label>
                  <textarea
                    className="apple-textarea"
                    style={{ minHeight: 62, fontSize: 12 }}
                    readOnly={!onSaveBible}
                    placeholder="时代背景、规则设定与情绪基调…"
                    value={bibleTheme}
                    onChange={(e) => {
                      setBibleTheme(e.target.value);
                      setBibleDirty(true);
                    }}
                  />
                </div>
                <div className="field-group">
                  <label className="field-label">视觉圣经与影调</label>
                  <textarea
                    className="apple-textarea"
                    style={{ minHeight: 62, fontSize: 12 }}
                    readOnly={!onSaveBible}
                    placeholder="美术风格、镜头语言、色温光影…"
                    value={bibleVisual}
                    onChange={(e) => {
                      setBibleVisual(e.target.value);
                      setBibleDirty(true);
                    }}
                  />
                </div>
              </div>
            </div>
          )}

          {project?.workbenchConfig?.showSceneAnchors !== false &&
            Array.isArray(episode.scenes) &&
            episode.scenes.length > 0 && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                flexWrap: 'wrap',
                padding: '6px 10px',
                borderRadius: 9,
                background: 'var(--bg-canvas)',
                border: '1px solid var(--border-hairline)',
              }}
            >
              <span className="mono" style={{ fontSize: 11, color: 'var(--ink-tertiary)', fontWeight: 600 }}>
                场次锚点 ({episode.scenes.length})
              </span>
              {episode.scenes.map((sc) => (
                <span
                  key={sc.id}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    padding: '2px 8px',
                    borderRadius: 999,
                    fontSize: 11.5,
                    background: sc.scriptDirty
                      ? 'rgba(245, 166, 35, 0.14)'
                      : 'var(--bg-surface)',
                    border: sc.scriptDirty
                      ? '1px solid rgba(245, 166, 35, 0.4)'
                      : '1px solid var(--border-hairline)',
                    color: sc.scriptDirty ? '#f5a623' : 'var(--ink-secondary)',
                  }}
                  title={`第 ${sc.lineStart}-${sc.lineEnd} 行 · ${sc.intExt}/${sc.timeOfDay} · ${sc.dialogues?.length || 0} 句对白`}
                >
                  <strong className="mono">{sc.sceneCode}</strong>
                  <span>{sc.location}</span>
                  <span className="mono" style={{ fontSize: 10, opacity: 0.75 }}>
                    {sc.dialogues?.length || 0}词
                  </span>
                  {sc.scriptDirty && (
                    <span style={{ fontSize: 10, fontWeight: 700 }}>已变更</span>
                  )}
                </span>
              ))}
            </div>
          )}

          <textarea
            className="script-editor"
            style={{ minHeight: 420 }}
            placeholder={`直接在这里开始写剧本、粘贴小说或拖入 .docx / .txt / .md 文件…\n\n（支持标准场头如「1-1 外 雾港码头 夜」，也支持直接写纯文本段落，系统都会自动切分场次）`}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              setDirty(true);
            }}
          />
        </div>

        {breakdownRows.length > 0 && (
        <div ref={breakdownSectionRef} className="surface-card" style={{ flexShrink: 0 }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              flexWrap: 'wrap',
              marginBottom: 10,
            }}
          >
            <div style={{ fontWeight: 700, fontSize: 14.5 }}>
              工业场次拆解通告表 (Breakdown Sheet · {breakdownRows.length} 场)
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <button
                type="button"
                className="btn btn-sm"
                disabled={extracting || !draft.trim()}
                onClick={() => void handleExtract()}
              >
                <RefreshCw size={12} />
                {extracting ? '拆解提取中…' : '重新提取场次表'}
              </button>
              {onNavigateStage && breakdownRows.length > 0 && (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => onNavigateStage('matrix')}
                >
                  <Layers size={12} />
                  打开全剧顺场表
                </button>
              )}
            </div>
          </div>
          {breakdownRows.length === 0 ? (
            <div
              style={{
                padding: '26px 16px',
                borderRadius: 12,
                background: 'var(--bg-canvas)',
                border: '1px dashed var(--border-strong)',
                textAlign: 'center',
                color: 'var(--ink-secondary)',
                fontSize: 12.5,
              }}
            >
              暂无场次拆解记录 · 在上方上传或编写带「场1 · 内/夜 · 场景」的剧本后，点击「AI 理解并分集/拆场」即可生成并同步至顺场表。
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="apple-table">
                <thead>
                  <tr>
                    <th>场号</th>
                    <th>场头（内/外 · 场景 · 日/夜）</th>
                    <th>出场角色</th>
                    <th>核心道具</th>
                    <th>视效 / 氛围需求</th>
                    <th>声效需求</th>
                  </tr>
                </thead>
                <tbody>
                  {breakdownRows.map((row) => (
                    <tr key={row.id}>
                      <td className="mono" style={{ fontWeight: 700 }}>{row.sceneCode}</td>
                      <td style={{ fontWeight: 600 }}>{row.heading}</td>
                      <td>{(row.cast || []).join('、') || '—'}</td>
                      <td>{(row.props || []).join('、') || '—'}</td>
                      <td style={{ color: 'var(--ink-secondary)' }}>{row.vfx || '—'}</td>
                      <td style={{ color: 'var(--ink-secondary)' }}>{row.sound || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        )}
      </div>
    </>
  );
};

export const AssetsView: React.FC<{
  assets: AssetCard[];
  onCreateAsset: (asset: Partial<AssetCard>) => Promise<void>;
  onUpdateAsset: (id: string, patch: Partial<AssetCard>) => Promise<void>;
  sharedAssets?: AssetCard[];
  onPromoteToShared?: (assetId: string) => Promise<void>;
  onUseSharedAsset?: (sharedId: string, mode: 'reference' | 'fork') => Promise<void>;
  onDeleteSharedAsset?: (sharedId: string) => Promise<void>;
  onCreateSharedAsset?: (asset: Partial<AssetCard>) => Promise<void>;
  onSearchGlobalAssets?: (q: string, kind: string) => Promise<GlobalAssetItem[]>;
  onImportGlobalAsset?: (sourceProjectId: string, assetId: string) => Promise<void>;
  onExtractFromScript?: () => Promise<void>;
  onAskAgent?: (prompt: string) => void;
  episode?: Episode;
  episodeCount?: number;
  onWorkspaceUpdated?: (next: WorkspaceState) => void;
  onNextStage?: () => void;
  mediaPool?: Omit<MediaPoolPanelProps, 'mode'>;
}> = ({
  assets,
  onCreateAsset,
  onUpdateAsset,
  sharedAssets,
  onPromoteToShared,
  onUseSharedAsset,
  onDeleteSharedAsset,
  onCreateSharedAsset,
  onSearchGlobalAssets,
  onImportGlobalAsset,
  onExtractFromScript,
  onAskAgent,
  episode,
  episodeCount = 1,
  onWorkspaceUpdated,
  onNextStage,
  mediaPool,
}) => {
  void onSearchGlobalAssets;
  void onImportGlobalAsset;

  const [scopeTab, setScopeTab] = useState<'project' | 'shared' | 'all' | 'pool'>('project');
  const [extractingFromScript, setExtractingFromScript] = useState(false);
  const [compileModalOpen, setCompileModalOpen] = useState(false);
  const [sceneFilter, setSceneFilter] = useState<string>('ALL');
  const [editingAnchorId, setEditingAnchorId] = useState<string | null>(null);
  const [generatingPortraitKey, setGeneratingPortraitKey] = useState<string | null>(null);
  const [pendingSandboxOpts, setPendingSandboxOpts] = useState<{
    assetId?: string;
    outfitId?: string;
    batchMissing?: boolean;
  } | null>(null);
  const [mergeMode, setMergeMode] = useState(false);
  const [mergeSelectedIds, setMergeSelectedIds] = useState<string[]>([]);
  const [mergeTargetId, setMergeTargetId] = useState<string>('');
  const [merging, setMerging] = useState(false);
  const [addingOutfitAssetId, setAddingOutfitAssetId] = useState<string | null>(null);
  const [newOutfitName, setNewOutfitName] = useState('');
  const [newOutfitScenes, setNewOutfitScenes] = useState('');
  const [newOutfitDesc, setNewOutfitDesc] = useState('');
  const [addingStateAssetId, setAddingStateAssetId] = useState<string | null>(null);
  const [newStateScene, setNewStateScene] = useState('1-1');
  const [newStateLabel, setNewStateLabel] = useState('');
  const [newStateAppearance, setNewStateAppearance] = useState('');
  const [sharedQuery, setSharedQuery] = useState('');
  const [promotingId, setPromotingId] = useState<string | null>(null);
  const [usingSharedKey, setUsingSharedKey] = useState<string | null>(null);
  const [deletingSharedId, setDeletingSharedId] = useState<string | null>(null);
  const [scopeNotice, setScopeNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [createScope, setCreateScope] = useState<'project' | 'shared'>('project');
  const [kindFilter, setKindFilter] = useState<string>('all');
  const [name, setName] = useState('');
  const [kind, setKind] = useState('character');
  const [role, setRole] = useState('');
  const [summary, setSummary] = useState('');
  const [visualAnchor, setVisualAnchor] = useState('');
  const [voiceProfile, setVoiceProfile] = useState('');
  const [previewDataUrl, setPreviewDataUrl] = useState('');
  const [previewFileName, setPreviewFileName] = useState('');
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [dragOverModalDrop, setDragOverModalDrop] = useState(false);
  const [dragOverCardId, setDragOverCardId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [anchorDrafts, setAnchorDrafts] = useState<Record<string, string>>({});

  const modalFileInputRef = useRef<HTMLInputElement>(null);
  const cardFileInputRef = useRef<HTMLInputElement>(null);
  const outfitFileInputRef = useRef<HTMLInputElement>(null);
  const activeUploadAssetIdRef = useRef<string | null>(null);
  const activeUploadOutfitRef = useRef<{ assetId: string; outfitId: string } | null>(null);

  const missingPortraitCount = useMemo(
    () => assets.filter((a) => a.ownership !== 'locked' && !String(a.previewUrl || '').trim()).length,
    [assets]
  );

  const handleGeneratePortrait = async (opts: {
    assetId?: string;
    outfitId?: string;
    batchMissing?: boolean;
    sandboxMode?: boolean;
  }) => {
    const key = opts.batchMissing
      ? 'batch'
      : `${opts.assetId || ''}:${opts.outfitId || ''}`;
    setGeneratingPortraitKey(key);
    setPendingSandboxOpts(null);
    try {
      const res = await api.generateAssetPortrait(opts);
      if (res.state) onWorkspaceUpdated?.(res.state);
      if (res.needsProviderConfig) {
        setPendingSandboxOpts({
          assetId: opts.assetId,
          outfitId: opts.outfitId,
          batchMissing: opts.batchMissing,
        });
        setScopeNotice({
          tone: 'err',
          text: '尚未配置生图模型 API Key，可在右上角「设置」配置，或点下方按钮用沙盒演练模式（$0）先生成定妆参考图。',
        });
        return;
      }
      if (!res.ok) {
        setScopeNotice({ tone: 'err', text: res.errors?.join('；') || res.note || '定妆图生成失败' });
        return;
      }
      setScopeNotice({
        tone: 'ok',
        text: res.generatedCount
          ? `已生成 ${res.generatedCount} 张定妆参考图并自动绑定至资产库`
          : res.note || '所有未锁定资产均已有参考图',
      });
    } catch (err) {
      setScopeNotice({ tone: 'err', text: (err as Error).message || '定妆图生成异常' });
    } finally {
      setGeneratingPortraitKey(null);
    }
  };

  const handleToggleMergeId = (assetId: string) => {
    setMergeSelectedIds((prev) => {
      const exists = prev.includes(assetId);
      const next = exists ? prev.filter((id) => id !== assetId) : [...prev, assetId];
      if (!next.includes(mergeTargetId)) {
        setMergeTargetId(next[0] || '');
      }
      return next;
    });
  };

  const handleExecuteManualMerge = async () => {
    if (mergeSelectedIds.length < 2) return;
    const targetId = mergeTargetId && mergeSelectedIds.includes(mergeTargetId) ? mergeTargetId : mergeSelectedIds[0];
    const sourceIds = mergeSelectedIds.filter((id) => id !== targetId);
    if (sourceIds.length === 0) return;
    setMerging(true);
    try {
      const res = await api.mergeAssets({ targetId, sourceIds });
      if (res.state) onWorkspaceUpdated?.(res.state);
      if (!res.ok) {
        setScopeNotice({ tone: 'err', text: res.error || '合并资产失败' });
        return;
      }
      setMergeMode(false);
      setMergeSelectedIds([]);
      setMergeTargetId('');
      setScopeNotice({
        tone: 'ok',
        text: `已合并 ${sourceIds.length} 个重复资产至主资产，并自动迁移别名、造型与分镜引用`,
      });
    } catch (err) {
      setScopeNotice({ tone: 'err', text: (err as Error).message || '合并资产请求异常' });
    } finally {
      setMerging(false);
    }
  };

  const handleAddOutfitVariant = async (asset: AssetCard) => {
    const cleanName = newOutfitName.trim();
    if (!cleanName) return;
    const sceneCodes = newOutfitScenes
      .split(/[,，、\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const nextVariant: OutfitVariant = {
      id: `outfit_${Date.now().toString(36)}`,
      name: cleanName,
      description: newOutfitDesc.trim() || cleanName,
      visualAnchor: newOutfitDesc.trim() || cleanName,
      sceneCodes,
      isBaseline: (asset.outfitVariants || []).length === 0,
    };
    const nextVariants = [...(asset.outfitVariants || []), nextVariant];
    const nextOutfits = Array.from(new Set([...(asset.outfits || []), cleanName]));
    await onUpdateAsset(asset.id, { outfitVariants: nextVariants, outfits: nextOutfits });
    setAddingOutfitAssetId(null);
    setNewOutfitName('');
    setNewOutfitScenes('');
    setNewOutfitDesc('');
  };

  const handleDeleteOutfitVariant = async (asset: AssetCard, outfitId: string) => {
    const nextVariants = (asset.outfitVariants || []).filter((o) => o.id !== outfitId);
    await onUpdateAsset(asset.id, {
      outfitVariants: nextVariants,
      outfits: nextVariants.map((o) => o.name),
    });
  };

  const handleAddStateEvent = async (asset: AssetCard) => {
    const label = newStateLabel.trim();
    if (!label) return;
    const epNum = Math.max(1, Number((episode?.code || '1').replace(/\D+/g, '')) || 1);
    const scParts = (newStateScene.trim() || `${epNum}-1`).split('-');
    const scNum = Math.max(1, Number(scParts[scParts.length - 1]) || 1);
    const nextEvent: AssetStateEvent = {
      id: `state_${Date.now().toString(36)}`,
      episodeIndex: epNum,
      sceneIndex: scNum,
      sceneCode: newStateScene.trim() || `${epNum}-1`,
      operation: 'set',
      scope: 'scene_only',
      durability: 'short_term',
      category: 'costume_damage',
      stateLabel: label,
      appearance: newStateAppearance.trim() || label,
      triggerQuote: '',
    };
    const nextTimeline = [...(asset.stateTimeline || []), nextEvent];
    await onUpdateAsset(asset.id, { stateTimeline: nextTimeline });
    setAddingStateAssetId(null);
    setNewStateLabel('');
    setNewStateAppearance('');
  };

  const handleDeleteStateEvent = async (asset: AssetCard, stateId: string) => {
    const nextTimeline = (asset.stateTimeline || []).filter((s) => s.id !== stateId);
    await onUpdateAsset(asset.id, { stateTimeline: nextTimeline });
  };
  // POST /api/assets currently defaults previewUrl to a placeholder; auto-PATCH newly created asset with real uploaded image (or empty string)
  const pendingCreatedPreviewRef = useRef<{
    prevIds: Set<string>;
    previewUrl: string;
  } | null>(null);

  useEffect(() => {
    const pending = pendingCreatedPreviewRef.current;
    if (!pending) return;
    const newlyAdded = [...assets].reverse().find((a) => !pending.prevIds.has(a.id));
    if (!newlyAdded) return;
    pendingCreatedPreviewRef.current = null;
    if (newlyAdded.previewUrl !== pending.previewUrl) {
      void onUpdateAsset(newlyAdded.id, { previewUrl: pending.previewUrl });
    }
  }, [assets, onUpdateAsset]);

  useEffect(() => {
    if (!modalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        e.preventDefault();
        setModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modalOpen, submitting]);

  const sharedList = useMemo(() => sharedAssets ?? [], [sharedAssets]);
  const projectOnlyAssets = useMemo(
    () => assets.filter((a) => a.scope !== 'shared'),
    [assets]
  );
  const referencedSharedIds = useMemo(() => {
    const ids = new Set<string>();
    for (const a of assets) {
      if (a.scope === 'shared') {
        if (a.sharedId) ids.add(a.sharedId);
        ids.add(a.id);
      }
    }
    return ids;
  }, [assets]);
  const unreferencedSharedAssets = useMemo(
    () => sharedList.filter((s) => !referencedSharedIds.has(s.id)),
    [sharedList, referencedSharedIds]
  );

  const projectOnlyCount = projectOnlyAssets.length;
  const sharedCount = sharedList.length;
  const allCount = assets.length + unreferencedSharedAssets.length;

  const filteredProjectOnlyAssets = useMemo(() => {
    const matchesScene = (a: AssetCard) => {
      if (sceneFilter === 'ALL') return true;
      const sc = (episode?.scenes || []).find((s) => s.id === sceneFilter);
      if (!sc) return true;
      if (sc.locationAssetId === a.id) return true;
      if ((sc.castAssetIds || []).includes(a.id) || (sc.propAssetIds || []).includes(a.id)) return true;
      if ((a.appearances || []).some((ap) => ap.sceneId === sc.id || (ap.episodeId === episode?.id && ap.sceneCode === sc.sceneCode))) {
        return true;
      }
      return (sc.cast || []).includes(a.name) || (sc.props || []).includes(a.name) || sc.location === a.name;
    };
    const list = projectOnlyAssets.filter(matchesScene);
    if (kindFilter === 'all') return list;
    return list.filter((a) => a.kind === kindFilter);
  }, [projectOnlyAssets, kindFilter, sceneFilter, episode]);

  const filteredAllProjectAssets = useMemo(() => {
    const matchesScene = (a: AssetCard) => {
      if (sceneFilter === 'ALL') return true;
      const sc = (episode?.scenes || []).find((s) => s.id === sceneFilter);
      if (!sc) return true;
      if (sc.locationAssetId === a.id) return true;
      if ((sc.castAssetIds || []).includes(a.id) || (sc.propAssetIds || []).includes(a.id)) return true;
      if ((a.appearances || []).some((ap) => ap.sceneId === sc.id || (ap.episodeId === episode?.id && ap.sceneCode === sc.sceneCode))) {
        return true;
      }
      return (sc.cast || []).includes(a.name) || (sc.props || []).includes(a.name) || sc.location === a.name;
    };
    const list = assets.filter(matchesScene);
    if (kindFilter === 'all') return list;
    return list.filter((a) => a.kind === kindFilter);
  }, [assets, kindFilter, sceneFilter, episode]);

  const assetReadiness = useMemo(() => {
    const countKind = (k: string) => {
      const subset = assets.filter((a) => a.kind === k);
      const ready = subset.filter((a) => Boolean(a.previewUrl && !a.previewUrl.endsWith('.svg'))).length;
      return { ready, total: subset.length };
    };
    return {
      character: countKind('character'),
      scene: countKind('scene'),
      prop: countKind('prop'),
    };
  }, [assets]);

  const filteredSharedAssets = useMemo(() => {
    const q = sharedQuery.trim().toLowerCase();
    return sharedList.filter((item) => {
      if (kindFilter !== 'all' && item.kind !== kindFilter) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        (item.role || '').toLowerCase().includes(q) ||
        (item.visualAnchor || '').toLowerCase().includes(q) ||
        (item.summary || '').toLowerCase().includes(q)
      );
    });
  }, [sharedList, kindFilter, sharedQuery]);

  const filteredUnreferencedShared = useMemo(() => {
    if (kindFilter === 'all') return unreferencedSharedAssets;
    return unreferencedSharedAssets.filter((a) => a.kind === kindFilter);
  }, [unreferencedSharedAssets, kindFilter]);

  const resetModal = () => {
    setName('');
    setRole('');
    setSummary('');
    setVisualAnchor('');
    setVoiceProfile('');
    setPreviewDataUrl('');
    setPreviewFileName('');
    setUploadError(null);
    setDragOverModalDrop(false);
  };

  const openModalWithKind = (initialKind = 'character', initialScope?: 'project' | 'shared') => {
    resetModal();
    setKind(initialKind);
    const desiredScope =
      initialScope ?? (scopeTab === 'shared' && onCreateSharedAsset ? 'shared' : 'project');
    setCreateScope(desiredScope === 'shared' && onCreateSharedAsset ? 'shared' : 'project');
    setModalOpen(true);
  };

  const handleModalImageFile = async (file: File) => {
    if (!file.type.startsWith('image/') && !/\.(png|jpe?g|webp|gif|svg|avif)$/i.test(file.name)) {
      setUploadError('请选择图片文件（PNG / JPG / WebP / GIF / SVG）');
      return;
    }
    setUploadError(null);
    try {
      const dataUrl = await readImageFileAsOptimizedDataUrl(file);
      setPreviewDataUrl(dataUrl);
      setPreviewFileName(file.name);
    } catch (err) {
      setUploadError((err as Error).message || '读取参考图失败');
    }
  };

  const handleCardImageFile = async (assetId: string, file: File) => {
    if (!file.type.startsWith('image/') && !/\.(png|jpe?g|webp|gif|svg|avif)$/i.test(file.name)) {
      return;
    }
    const dataUrl = await readImageFileAsOptimizedDataUrl(file);
    await onUpdateAsset(assetId, { previewUrl: dataUrl });
  };

  const handlePromote = async (asset: AssetCard) => {
    if (!onPromoteToShared || promotingId) return;
    setPromotingId(asset.id);
    setScopeNotice(null);
    try {
      await onPromoteToShared(asset.id);
      setScopeNotice({ tone: 'ok', text: `已将「${asset.name}」设为系统共享资产，全项目均可引用。` });
    } catch (err) {
      setScopeNotice({ tone: 'err', text: (err as Error).message || `共享「${asset.name}」失败` });
    } finally {
      setPromotingId(null);
    }
  };

  const handleUseShared = async (item: AssetCard, mode: 'reference' | 'fork') => {
    if (!onUseSharedAsset || usingSharedKey) return;
    const key = `${item.id}:${mode}`;
    setUsingSharedKey(key);
    setScopeNotice(null);
    try {
      await onUseSharedAsset(item.id, mode);
      setScopeNotice({
        tone: 'ok',
        text:
          mode === 'reference'
            ? `已将系统共享资产「${item.name}」引用到当前项目。`
            : `已将「${item.name}」复制为当前项目的独享资产（修改互不影响）。`,
      });
    } catch (err) {
      setScopeNotice({ tone: 'err', text: (err as Error).message || `操作「${item.name}」失败` });
    } finally {
      setUsingSharedKey(null);
    }
  };

  const handleDeleteShared = async (item: AssetCard) => {
    if (!onDeleteSharedAsset || deletingSharedId) return;
    setDeletingSharedId(item.id);
    setScopeNotice(null);
    try {
      await onDeleteSharedAsset(item.id);
      setScopeNotice({ tone: 'ok', text: `已从系统共享库移除「${item.name}」。` });
    } catch (err) {
      setScopeNotice({ tone: 'err', text: (err as Error).message || `删除「${item.name}」失败` });
    } finally {
      setDeletingSharedId(null);
    }
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || submitting) return;
    setSubmitting(true);
    try {
      const payload: Partial<AssetCard> = {
        name: name.trim(),
        kind,
        role: role.trim() || ASSET_KIND_LABELS[kind] || '自定义资产',
        summary: summary.trim(),
        visualAnchor: visualAnchor.trim(),
        voiceProfile: voiceProfile.trim(),
        previewUrl: previewDataUrl || '',
        scope: createScope,
      };
      if (createScope === 'shared' && onCreateSharedAsset) {
        await onCreateSharedAsset(payload);
        setScopeNotice({ tone: 'ok', text: `已存入系统共享库：「${name.trim()}」` });
        if (scopeTab === 'project') setScopeTab('shared');
      } else {
        pendingCreatedPreviewRef.current = {
          prevIds: new Set(assets.map((a) => a.id)),
          previewUrl: previewDataUrl || '',
        };
        await onCreateAsset(payload);
        if (scopeTab === 'shared') setScopeTab('project');
      }
      resetModal();
      setModalOpen(false);
    } catch (err) {
      pendingCreatedPreviewRef.current = null;
      setUploadError((err as Error).message || '保存资产失败');
    } finally {
      setSubmitting(false);
    }
  };

  const renderProjectAssetCard = (asset: AssetCard) => {
    const isDragTarget = dragOverCardId === asset.id;
    const isSharedScoped = asset.scope === 'shared';
    const isPromoting = promotingId === asset.id;
    const draftAnchor =
      anchorDrafts[asset.id] !== undefined ? anchorDrafts[asset.id] : asset.visualAnchor;
    const anchorModified =
      anchorDrafts[asset.id] !== undefined && anchorDrafts[asset.id] !== asset.visualAnchor;

    return (
      <div key={asset.id} className="surface-card" style={{ padding: 0, overflow: 'hidden' }}>
        <div
          style={{
            height: 162,
            background: 'var(--bg-canvas)',
            position: 'relative',
            borderBottom: '1px solid var(--border-hairline)',
            outline: isDragTarget ? '2px solid var(--accent)' : undefined,
            outlineOffset: -2,
          }}
          onDragOver={(e) => {
            e.preventDefault();
            if (dragOverCardId !== asset.id) setDragOverCardId(asset.id);
          }}
          onDragLeave={() => setDragOverCardId(null)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOverCardId(null);
            const file = e.dataTransfer.files?.[0];
            if (file) void handleCardImageFile(asset.id, file);
          }}
        >
          {asset.previewUrl ? (
            <img
              src={asset.previewUrl}
              alt={asset.name}
              style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
            />
          ) : (
            <button
              type="button"
              onClick={() => {
                activeUploadAssetIdRef.current = asset.id;
                cardFileInputRef.current?.click();
              }}
              style={{
                width: '100%',
                height: '100%',
                border: 'none',
                background: 'transparent',
                color: 'var(--ink-secondary)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                cursor: 'pointer',
                fontSize: 12,
              }}
            >
              <ImageIcon size={24} opacity={0.5} />
              <span>点击或拖入上传参考图</span>
            </button>
          )}

          {isDragTarget && (
            <div className="shot-drop-hint">
              <Upload size={18} />
              <span>松手更新参考图</span>
            </div>
          )}

          <div
            style={{
              position: 'absolute',
              top: 10,
              left: 10,
              right: 10,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              pointerEvents: 'none',
            }}
          >
            <button
              type="button"
              style={{
                pointerEvents: 'auto',
                height: 26,
                padding: '0 9px',
                borderRadius: 99,
                border: '1px solid rgba(255,255,255,0.2)',
                background: 'rgba(14,15,20,0.72)',
                color: '#f5f5f7',
                backdropFilter: 'blur(10px)',
                fontSize: 11,
                fontWeight: 500,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                cursor: 'pointer',
              }}
              onClick={() => {
                activeUploadAssetIdRef.current = asset.id;
                cardFileInputRef.current?.click();
              }}
              title="从本地选择参考图"
            >
              <Upload size={11} />
              {asset.previewUrl ? '更换参考图' : '上传参考图'}
            </button>

            <button
              type="button"
              className={`shot-lock-btn ${asset.ownership === 'locked' ? 'locked' : ''}`}
              title={
                asset.ownership === 'locked'
                  ? '已锁定：Agent 禁止覆写（点击解锁）'
                  : '点击锁定为一致性基准'
              }
              onClick={() =>
                void onUpdateAsset(asset.id, {
                  ownership: asset.ownership === 'locked' ? 'user_edited' : 'locked',
                })
              }
            >
              {asset.ownership === 'locked' ? <Lock size={12} /> : <Unlock size={12} />}
            </button>
          </div>
        </div>

        <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 8, flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: 14.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {asset.name}
              </div>
              <div
                style={{
                  fontSize: 12,
                  color: 'var(--ink-secondary)',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {asset.role || ASSET_KIND_LABELS[asset.kind] || '自定义资产'}
              </div>
            </div>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flexShrink: 0, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
              <span
                className={isSharedScoped ? 'scope-badge-shared' : 'scope-badge-project'}
                title={
                  isSharedScoped
                    ? '来自系统共享库：全项目通用'
                    : '本项目独享：与其他项目完全隔离'
                }
              >
                {isSharedScoped ? '🌐 系统共享' : '🔒 项目独享'}
              </span>
              {asset.ownership === 'locked' && (
                <span className="own-pill own-locked" title="已锁定为一致性基准">
                  <Lock size={10} />
                  已锁
                </span>
              )}
              <span className="runtime-pill mono">{ASSET_KIND_LABELS[asset.kind] || asset.kind}</span>
            </div>
          </div>

          {editingAnchorId === asset.id ? (
            <div className="field-group" style={{ gap: 6 }}>
              <textarea
                className="apple-textarea"
                style={{ minHeight: 62, fontSize: 12 }}
                placeholder="填写发型、服装、材质、配色等固定视觉锚点…"
                value={draftAnchor}
                autoFocus
                onChange={(e) =>
                  setAnchorDrafts((prev) => ({ ...prev, [asset.id]: e.target.value }))
                }
              />
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => {
                    setAnchorDrafts((prev) => {
                      const next = { ...prev };
                      delete next[asset.id];
                      return next;
                    });
                    setEditingAnchorId(null);
                  }}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={async () => {
                    if (anchorModified) {
                      await onUpdateAsset(asset.id, { visualAnchor: draftAnchor });
                    }
                    setAnchorDrafts((prev) => {
                      const next = { ...prev };
                      delete next[asset.id];
                      return next;
                    });
                    setEditingAnchorId(null);
                  }}
                >
                  保存锚点
                </button>
              </div>
            </div>
          ) : (
            <div
              style={{
                padding: '8px 10px',
                borderRadius: 9,
                background: 'var(--bg-canvas)',
                border: '1px solid var(--border-hairline)',
                fontSize: 12,
                lineHeight: 1.48,
                color: asset.visualAnchor ? 'var(--ink-secondary)' : 'var(--ink-tertiary)',
                minHeight: 36,
              }}
              title={asset.visualAnchor || '点击「编辑锚点」补充视觉一致性特征'}
            >
              <div
                style={{
                  display: '-webkit-box',
                  WebkitLineClamp: 2,
                  WebkitBoxOrient: 'vertical',
                  overflow: 'hidden',
                }}
              >
                {asset.visualAnchor || '暂未填写视觉锚点（发型、服化道、光影材质等）'}
              </div>
            </div>
          )}

          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 'auto', paddingTop: 4 }}>
            {mergeMode && !isSharedScoped && (
              <label
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  height: 26,
                  padding: '0 8px',
                  borderRadius: 7,
                  fontSize: 11.5,
                  fontWeight: 600,
                  cursor: 'pointer',
                  background: mergeSelectedIds.includes(asset.id) ? 'var(--accent-soft)' : 'var(--bg-canvas)',
                  border: mergeSelectedIds.includes(asset.id) ? '1px solid var(--accent)' : '1px solid var(--border-hairline)',
                  color: mergeSelectedIds.includes(asset.id) ? 'var(--accent)' : 'var(--ink-secondary)',
                }}
              >
                <input
                  type="checkbox"
                  checked={mergeSelectedIds.includes(asset.id)}
                  onChange={() => handleToggleMergeId(asset.id)}
                />
                <span>选中合并</span>
              </label>
            )}
            {!asset.previewUrl && asset.ownership !== 'locked' && (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                style={{ height: 26, fontSize: 11.5 }}
                disabled={Boolean(generatingPortraitKey)}
                onClick={() => void handleGeneratePortrait({ assetId: asset.id })}
              >
                {generatingPortraitKey === `${asset.id}:` ? (
                  <Loader2 size={11} className="studio-spin" />
                ) : (
                  <ImageIcon size={11} />
                )}
                生成定妆图
              </button>
            )}
            {editingAnchorId !== asset.id && (
              <button
                type="button"
                className="btn btn-sm"
                style={{ height: 26, fontSize: 11.5 }}
                onClick={() => setEditingAnchorId(asset.id)}
              >
                <Pencil size={11} />
                编辑锚点
              </button>
            )}
            {!isSharedScoped && onPromoteToShared && (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                style={{ height: 26, fontSize: 11.5 }}
                disabled={Boolean(promotingId)}
                title="将该资产提升至系统共享库，供其他项目引用或复制"
                onClick={() => void handlePromote(asset)}
              >
                {isPromoting ? <Loader2 size={11} className="studio-spin" /> : <Share2 size={11} />}
                {isPromoting ? '共享中…' : '设为系统共享'}
              </button>
            )}
            {onAskAgent && (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                style={{ height: 26, fontSize: 11.5 }}
                onClick={() =>
                  onAskAgent(
                    `请结合剧本精修资产「${asset.name}」（${ASSET_KIND_LABELS[asset.kind] || asset.kind}）：补全或打磨其一致性视觉锚点、三视图规范、服装造型演变与声线参数。`
                  )
                }
              >
                <Sparkles size={11} color="var(--accent)" />
                Agent 精修
              </button>
            )}
          </div>

          <details
            style={{
              borderTop: '1px solid var(--border-hairline)',
              paddingTop: 8,
              fontSize: 11.5,
            }}
          >
            <summary
              style={{
                cursor: 'pointer',
                color: 'var(--ink-secondary)',
                fontWeight: 600,
                userSelect: 'none',
              }}
            >
              造型变体 ({asset.outfitVariants?.length || 0}) · 状态时间线 ({asset.stateTimeline?.length || 0}) · 参数管理
            </summary>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
              {asset.summary && (
                <div style={{ color: 'var(--ink-secondary)', lineHeight: 1.5 }}>{asset.summary}</div>
              )}

              {asset.turnaroundSpec && (
                <div style={{ color: 'var(--ink-secondary)', lineHeight: 1.45 }}>
                  <strong>三视图 / 多机位：</strong>
                  {asset.turnaroundSpec}
                </div>
              )}

              {/* Interactive Multi-Outfit Manager */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <span className="mono" style={{ fontSize: 10.5, fontWeight: 700, color: 'var(--ink-tertiary)' }}>
                    多套造型变体（{asset.outfitVariants?.length || 0} 套）
                  </span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ height: 22, padding: '0 6px', fontSize: 11 }}
                    onClick={() =>
                      setAddingOutfitAssetId((cur) => (cur === asset.id ? null : asset.id))
                    }
                  >
                    <Plus size={11} />
                    新增造型
                  </button>
                </div>

                {addingOutfitAssetId === asset.id && (
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                      padding: 8,
                      borderRadius: 9,
                      background: 'var(--bg-canvas)',
                      border: '1px solid var(--accent)',
                    }}
                  >
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px', gap: 6 }}>
                      <input
                        className="apple-input"
                        style={{ height: 28, fontSize: 11.5 }}
                        placeholder="造型名称（如：战损黑风衣 / 晚宴礼服）"
                        value={newOutfitName}
                        onChange={(e) => setNewOutfitName(e.target.value)}
                      />
                      <input
                        className="apple-input mono"
                        style={{ height: 28, fontSize: 11 }}
                        placeholder="场次 1-2"
                        value={newOutfitScenes}
                        onChange={(e) => setNewOutfitScenes(e.target.value)}
                      />
                    </div>
                    <input
                      className="apple-input"
                      style={{ height: 28, fontSize: 11.5 }}
                      placeholder="服饰外观细节描写（材质、配色、配饰）…"
                      value={newOutfitDesc}
                      onChange={(e) => setNewOutfitDesc(e.target.value)}
                    />
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ height: 24, fontSize: 11 }}
                        onClick={() => setAddingOutfitAssetId(null)}
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        style={{ height: 24, fontSize: 11 }}
                        disabled={!newOutfitName.trim()}
                        onClick={() => void handleAddOutfitVariant(asset)}
                      >
                        保存造型
                      </button>
                    </div>
                  </div>
                )}

                {asset.outfitVariants && asset.outfitVariants.length > 0 ? (
                  asset.outfitVariants.map((ov) => (
                    <div
                      key={ov.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        fontSize: 11,
                        padding: '6px 8px',
                        borderRadius: 8,
                        background: 'var(--bg-canvas)',
                        border: '1px solid var(--border-hairline)',
                      }}
                    >
                      {ov.previewUrl ? (
                        <img
                          src={ov.previewUrl}
                          alt={ov.name}
                          style={{ width: 34, height: 34, borderRadius: 6, objectFit: 'cover', flexShrink: 0 }}
                        />
                      ) : (
                        <span
                          style={{
                            width: 34,
                            height: 34,
                            borderRadius: 6,
                            flexShrink: 0,
                            display: 'grid',
                            placeItems: 'center',
                            background: 'var(--bg-subtle)',
                            color: 'var(--ink-tertiary)',
                            fontSize: 10,
                          }}
                        >
                          无图
                        </span>
                      )}
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, fontWeight: 600 }}>
                          <span>
                            {ov.name} {ov.isBaseline ? '(常服)' : ''}
                          </span>
                          <span className="mono" style={{ fontSize: 10, color: 'var(--ink-tertiary)' }}>
                            {ov.sceneCodes.join(', ') || '全集'}
                          </span>
                        </div>
                        <div style={{ color: 'var(--ink-secondary)', marginTop: 2 }}>{ov.description}</div>
                      </div>
                      <div style={{ display: 'inline-flex', gap: 4, flexShrink: 0 }}>
                        <button
                          type="button"
                          className="btn btn-sm"
                          style={{ height: 24, padding: '0 7px', fontSize: 11 }}
                          title="上传该造型专属参考图"
                          onClick={() => {
                            activeUploadOutfitRef.current = { assetId: asset.id, outfitId: ov.id };
                            outfitFileInputRef.current?.click();
                          }}
                        >
                          <Upload size={11} />
                          传图
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          style={{ height: 24, padding: '0 7px', fontSize: 11 }}
                          title="一键生成该造型参考图"
                          disabled={Boolean(generatingPortraitKey)}
                          onClick={() =>
                            void handleGeneratePortrait({ assetId: asset.id, outfitId: ov.id })
                          }
                        >
                          {generatingPortraitKey === `${asset.id}:${ov.id}` ? (
                            <Loader2 size={11} className="studio-spin" />
                          ) : (
                            <Sparkles size={11} color="var(--accent)" />
                          )}
                          生图
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon btn-sm"
                          style={{ width: 24, height: 24, color: 'var(--danger)' }}
                          title="删除该造型"
                          onClick={() => void handleDeleteOutfitVariant(asset, ov.id)}
                        >
                          <X size={12} />
                        </button>
                      </div>
                    </div>
                  ))
                ) : asset.outfits && asset.outfits.length > 0 ? (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                    {asset.outfits.map((o) => (
                      <span key={o} className="runtime-pill">
                        {o}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>

              {/* Interactive State Timeline Manager */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <span className="mono" style={{ fontSize: 10.5, fontWeight: 700, color: 'var(--ink-tertiary)' }}>
                    局部状态时间线（湿身 / 战损 / 受伤）
                  </span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ height: 22, padding: '0 6px', fontSize: 11 }}
                    onClick={() =>
                      setAddingStateAssetId((cur) => (cur === asset.id ? null : asset.id))
                    }
                  >
                    <Plus size={11} />
                    新增状态
                  </button>
                </div>

                {addingStateAssetId === asset.id && (
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                      padding: 8,
                      borderRadius: 9,
                      background: 'var(--bg-canvas)',
                      border: '1px solid #f5a623',
                    }}
                  >
                    <div style={{ display: 'grid', gridTemplateColumns: '76px 1fr', gap: 6 }}>
                      <input
                        className="apple-input mono"
                        style={{ height: 28, fontSize: 11 }}
                        placeholder="场次 1-2"
                        value={newStateScene}
                        onChange={(e) => setNewStateScene(e.target.value)}
                      />
                      <input
                        className="apple-input"
                        style={{ height: 28, fontSize: 11.5 }}
                        placeholder="状态标签（如：暴雨湿透 / 眉角擦伤）"
                        value={newStateLabel}
                        onChange={(e) => setNewStateLabel(e.target.value)}
                      />
                    </div>
                    <input
                      className="apple-input"
                      style={{ height: 28, fontSize: 11.5 }}
                      placeholder="外貌变化提示词（选填，生图时自动叠加）…"
                      value={newStateAppearance}
                      onChange={(e) => setNewStateAppearance(e.target.value)}
                    />
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ height: 24, fontSize: 11 }}
                        onClick={() => setAddingStateAssetId(null)}
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        style={{ height: 24, fontSize: 11 }}
                        disabled={!newStateLabel.trim()}
                        onClick={() => void handleAddStateEvent(asset)}
                      >
                        保存状态
                      </button>
                    </div>
                  </div>
                )}

                {asset.stateTimeline && asset.stateTimeline.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                    {asset.stateTimeline.map((st) => (
                      <span
                        key={st.id}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                          fontSize: 10.5,
                          padding: '2px 7px',
                          borderRadius: 999,
                          background: 'rgba(245, 166, 35, 0.14)',
                          color: '#f5a623',
                        }}
                        title={st.appearance}
                      >
                        <span>{st.sceneCode} · {st.stateLabel}</span>
                        <button
                          type="button"
                          style={{
                            border: 'none',
                            background: 'transparent',
                            color: 'inherit',
                            cursor: 'pointer',
                            padding: 0,
                            display: 'inline-flex',
                          }}
                          title="删除状态"
                          onClick={() => void handleDeleteStateEvent(asset, st.id)}
                        >
                          <X size={10} />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {asset.appearances && asset.appearances.length > 0 && (
                <div className="mono" style={{ fontSize: 10.5, color: 'var(--ink-tertiary)' }}>
                  出场场次：{asset.appearances.map((a) => a.sceneCode).slice(0, 10).join(' · ')}
                  {asset.appearances.length > 10 ? ` 等 ${asset.appearances.length} 场` : ''}
                </div>
              )}

              {asset.episodeStates && asset.episodeStates.length > 0 && (
                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                    padding: '7px 9px',
                    borderRadius: 9,
                    background: 'var(--bg-canvas)',
                    border: '1px solid var(--border-hairline)',
                  }}
                >
                  <div className="mono" style={{ fontSize: 10, fontWeight: 700, color: 'var(--ink-tertiary)' }}>
                    跨集造型演变状态表（连戏防穿帮）
                  </div>
                  {asset.episodeStates.map((st, idx) => (
                    <div key={idx} style={{ fontSize: 11, display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                      <span className="mono" style={{ color: 'var(--accent)', fontWeight: 600 }}>
                        {st.episodeRange}
                      </span>
                      <span style={{ color: 'var(--ink-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {st.outfit} · {st.condition}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              <div
                className="mono"
                style={{
                  fontSize: 11,
                  color: 'var(--accent)',
                  padding: '5px 8px',
                  borderRadius: 8,
                  background: 'var(--bg-canvas)',
                  border: '1px solid var(--border-hairline)',
                }}
              >
                SEED/LoRA: {asset.consistencySeed || 'LOCK-ANCHOR'} · 声线：{asset.voiceProfile || '未指定'}
              </div>
              {asset.kind === 'character' && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4 }}>
                  <span style={{ fontSize: 11, color: 'var(--ink-secondary)', whiteSpace: 'nowrap' }}>
                    音色 ID
                  </span>
                  <input
                    type="text"
                    className="apple-input mono"
                    style={{ height: 26, fontSize: 11 }}
                    placeholder="绑定 TTS 音色 ID"
                    defaultValue={asset.voiceId || ''}
                    onBlur={(e) => {
                      const nextId = e.target.value.trim();
                      if (nextId !== (asset.voiceId || '')) {
                        void onUpdateAsset(asset.id, { voiceId: nextId });
                      }
                    }}
                  />
                </div>
              )}
            </div>
          </details>
        </div>
      </div>
    );
  };

  const renderSharedAssetCard = (item: AssetCard) => {
    const isReferenced = referencedSharedIds.has(item.id);
    const isRefBusy = usingSharedKey === `${item.id}:reference`;
    const isForkBusy = usingSharedKey === `${item.id}:fork`;
    const isDeleting = deletingSharedId === item.id;
    const isCardBusy = Boolean(usingSharedKey) || isDeleting;

    return (
      <div
        key={`shared-${item.id}`}
        className="surface-card"
        style={{
          padding: 0,
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        <div
          style={{
            height: 152,
            background: 'var(--bg-canvas)',
            position: 'relative',
            borderBottom: '1px solid var(--border-hairline)',
          }}
        >
          {item.previewUrl ? (
            <img
              src={item.previewUrl}
              alt={item.name}
              style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
            />
          ) : (
            <div
              style={{
                width: '100%',
                height: '100%',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 5,
                color: 'var(--ink-tertiary)',
                fontSize: 11.5,
              }}
            >
              <ImageIcon size={22} opacity={0.45} />
              <span>无参考图</span>
            </div>
          )}
          <div
            style={{
              position: 'absolute',
              top: 10,
              left: 10,
              right: 10,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <span className="scope-badge-shared">🌐 系统共享</span>
            <span className="shot-code-chip mono">
              {ASSET_KIND_LABELS[item.kind] || item.kind}
            </span>
          </div>
        </div>

        <div
          style={{
            padding: 14,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            flex: 1,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
            <div style={{ minWidth: 0 }}>
              <div
                style={{
                  fontWeight: 700,
                  fontSize: 14.5,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {item.name}
              </div>
              <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginTop: 1 }}>
                {item.role || ASSET_KIND_LABELS[item.kind] || '系统共享资产'}
              </div>
            </div>
            {isReferenced && (
              <span
                className="runtime-pill"
                style={{
                  background: 'var(--status-edited-bg)',
                  color: 'var(--status-edited)',
                  borderColor: 'transparent',
                  flexShrink: 0,
                }}
              >
                <Check size={10} style={{ marginRight: 3, verticalAlign: -1 }} />
                已引用
              </span>
            )}
          </div>

          <div
            style={{
              padding: '8px 10px',
              borderRadius: 9,
              background: 'var(--bg-canvas)',
              border: '1px solid var(--border-hairline)',
              fontSize: 12,
              color: item.visualAnchor ? 'var(--ink-secondary)' : 'var(--ink-tertiary)',
              lineHeight: 1.48,
              flex: 1,
              display: '-webkit-box',
              WebkitLineClamp: 3,
              WebkitBoxOrient: 'vertical',
              overflow: 'hidden',
            }}
            title={item.visualAnchor || '暂无视觉锚点描述'}
          >
            {item.visualAnchor || item.summary || '该共享资产尚未填写一致性视觉锚点'}
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 6,
              paddingTop: 4,
              flexWrap: 'wrap',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <button
                type="button"
                className={isReferenced ? 'btn btn-sm' : 'btn btn-sm btn-primary'}
                disabled={isCardBusy || !onUseSharedAsset || isReferenced}
                title={isReferenced ? '当前项目已引用该共享资产' : '以共享引用方式加入本项目'}
                onClick={() => void handleUseShared(item, 'reference')}
              >
                {isRefBusy ? (
                  <Loader2 size={12} className="studio-spin" />
                ) : isReferenced ? (
                  <Check size={12} />
                ) : (
                  <Link2 size={12} />
                )}
                {isRefBusy ? '引用中…' : isReferenced ? '已引用到本项目' : '引用到本项目'}
              </button>

              <button
                type="button"
                className="btn btn-sm"
                disabled={isCardBusy || !onUseSharedAsset}
                title="深拷贝为当前项目的独享副本，后续修改不影响系统共享库"
                onClick={() => void handleUseShared(item, 'fork')}
              >
                {isForkBusy ? <Loader2 size={12} className="studio-spin" /> : <Copy size={12} />}
                {isForkBusy ? '复制中…' : '复制为独享'}
              </button>
            </div>

            {onDeleteSharedAsset && (
              <button
                type="button"
                className="btn btn-sm btn-ghost btn-icon"
                style={{ color: 'var(--danger)' }}
                disabled={isCardBusy}
                title="从系统共享库删除"
                aria-label={`删除共享资产 ${item.name}`}
                onClick={() => void handleDeleteShared(item)}
              >
                {isDeleting ? <Loader2 size={12} className="studio-spin" /> : <Trash2 size={12} />}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <>
      <div className="stage-header">
        <div>
          <h1 className="stage-title">资产库</h1>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <div className="segmented" role="tablist" aria-label="资产库范围切换">
            <button
              type="button"
              role="tab"
              aria-selected={scopeTab === 'project'}
              className={`seg-btn ${scopeTab === 'project' ? 'active' : ''}`}
              onClick={() => setScopeTab('project')}
            >
              本项目 ({projectOnlyCount})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={scopeTab === 'shared'}
              className={`seg-btn ${scopeTab === 'shared' ? 'active' : ''}`}
              onClick={() => setScopeTab('shared')}
            >
              共享库 ({sharedCount})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={scopeTab === 'all'}
              className={`seg-btn ${scopeTab === 'all' ? 'active' : ''}`}
              onClick={() => setScopeTab('all')}
            >
              全部 ({allCount})
            </button>
            {mediaPool && (
              <button
                type="button"
                role="tab"
                aria-selected={scopeTab === 'pool'}
                className={`seg-btn ${scopeTab === 'pool' ? 'active' : ''}`}
                onClick={() => setScopeTab('pool')}
                data-testid="assets-media-pool-tab"
              >
                <FolderOpen size={12} style={{ marginRight: 4, verticalAlign: -2 }} />
                媒体池 ({mediaPool.items.length})
              </button>
            )}
          </div>
          {scopeTab !== 'pool' && Array.isArray(episode?.scenes) && episode.scenes.length > 0 && (
            <select
              className="apple-select"
              aria-label="按场次筛选资产"
              value={sceneFilter}
              onChange={(e) => setSceneFilter(e.target.value)}
              style={{ height: 30, fontSize: 12, padding: '0 8px', width: 'auto', minWidth: 118 }}
            >
              <option value="ALL">全部场次 ({episode.scenes.length})</option>
              {episode.scenes.map((sc) => (
                <option key={sc.id} value={sc.id}>
                  {sc.sceneCode} · {sc.location}
                </option>
              ))}
            </select>
          )}
          {scopeTab !== 'pool' && (
            <div className="segmented">
              {(
                [
                  ['all', '全部'],
                  ['character', `角色 ${assetReadiness.character.ready}/${assetReadiness.character.total}`],
                  ['scene', `场景 ${assetReadiness.scene.ready}/${assetReadiness.scene.total}`],
                  ['prop', `道具 ${assetReadiness.prop.ready}/${assetReadiness.prop.total}`],
                  ['style', '风格'],
                  ['voice', '声线'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  className={`seg-btn ${kindFilter === k ? 'active' : ''}`}
                  onClick={() => setKindFilter(k)}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          {(scopeTab === 'project' || scopeTab === 'all') && missingPortraitCount > 0 && (
            <button
              type="button"
              className="btn"
              disabled={Boolean(generatingPortraitKey)}
              onClick={() => void handleGeneratePortrait({ batchMissing: true })}
              title="为所有缺少参考图的未锁定资产批量生成定妆图（角色三视图 / 场景定场图 / 道具图）"
            >
              {generatingPortraitKey === 'batch' ? (
                <Loader2 size={13} className="studio-spin" />
              ) : (
                <ImageIcon size={13} color="var(--accent)" />
              )}
              {generatingPortraitKey === 'batch'
                ? '批量定妆中…'
                : `批量定妆生图 (${missingPortraitCount})`}
            </button>
          )}
          {(scopeTab === 'project' || scopeTab === 'all') && projectOnlyAssets.length >= 2 && (
            <button
              type="button"
              className={`btn ${mergeMode ? 'btn-primary' : ''}`}
              onClick={() => {
                setMergeMode((v) => !v);
                setMergeSelectedIds([]);
                setMergeTargetId('');
              }}
              title="手动勾选合并同义/重复资产，自动迁移别名、造型与分镜引用"
            >
              <GitMerge size={13} />
              {mergeMode ? '退出合并' : '合并重复资产'}
            </button>
          )}
          {(scopeTab === 'project' || scopeTab === 'all') && (
            <button
              type="button"
              className="btn"
              disabled={extractingFromScript}
              onClick={() => {
                if (onWorkspaceUpdated) {
                  setCompileModalOpen(true);
                } else if (onExtractFromScript && !extractingFromScript) {
                  setExtractingFromScript(true);
                  void onExtractFromScript().finally(() => setExtractingFromScript(false));
                }
              }}
              title="多阶段资产编译器 2.0：按集语义抽取 + 服饰状态时间线 + 并查集疑似重复审核"
            >
              {extractingFromScript ? <Loader2 size={13} className="studio-spin" /> : <Wand2 size={13} />}
              {extractingFromScript ? '抽取资产中…' : '智能编译资产'}
            </button>
          )}
          {(scopeTab === 'project' || scopeTab === 'all') && onAskAgent && (
            <button
              type="button"
              className="btn"
              onClick={() =>
                onAskAgent(
                  assets.length > 0
                    ? `请检查当前项目现有的 ${assets.length} 张资产卡，为缺失视觉锚点、三视图规范、服装造型或声线设定的未锁定资产补全一致且可直接生图的设定。`
                    : '请阅读当前项目剧本，自动抽取核心角色、主场景与关键道具资产卡，并补全可直接用于生图的一致性视觉锚点与声线配置。'
                )
              }
            >
              <Sparkles size={13} color="var(--accent)" />
              Agent 补全设定
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary"
            onClick={() =>
              openModalWithKind(
                kindFilter === 'all' ? 'character' : kindFilter,
                scopeTab === 'shared' ? 'shared' : 'project'
              )
            }
          >
            <Plus size={14} />
            新建资产卡
          </button>
        </div>
      </div>

      <div className="stage-scroll">
        <input
          ref={cardFileInputRef}
          type="file"
          accept="image/*,.png,.jpg,.jpeg,.webp,.gif,.svg"
          style={{ display: 'none' }}
          onChange={async (e) => {
            const f = e.target.files?.[0];
            const targetId = activeUploadAssetIdRef.current;
            e.target.value = '';
            if (f && targetId) {
              await handleCardImageFile(targetId, f);
            }
          }}
        />
        <input
          ref={outfitFileInputRef}
          type="file"
          accept="image/*,.png,.jpg,.jpeg,.webp,.gif,.svg"
          style={{ display: 'none' }}
          onChange={async (e) => {
            const f = e.target.files?.[0];
            const ref = activeUploadOutfitRef.current;
            e.target.value = '';
            if (!f || !ref) return;
            const asset = assets.find((a) => a.id === ref.assetId);
            if (!asset) return;
            try {
              const dataUrl = await readImageFileAsOptimizedDataUrl(f);
              const nextVariants = (asset.outfitVariants || []).map((ov) =>
                ov.id === ref.outfitId ? { ...ov, previewUrl: dataUrl } : ov
              );
              await onUpdateAsset(asset.id, {
                outfitVariants: nextVariants,
                ...(!asset.previewUrl ? { previewUrl: dataUrl } : {}),
              });
              setScopeNotice({ tone: 'ok', text: `已为「${asset.name}」造型上传专属参考图` });
            } catch (err) {
              setScopeNotice({ tone: 'err', text: (err as Error).message || '造型图上传失败' });
            }
          }}
        />

        {pendingSandboxOpts && (
          <div
            style={{
              marginBottom: 12,
              padding: '9px 14px',
              borderRadius: 10,
              background: 'rgba(16, 185, 129, 0.12)',
              border: '1px solid rgba(16, 185, 129, 0.35)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              flexWrap: 'wrap',
              fontSize: 12,
            }}
          >
            <span>未配置生图 API Key，可用「沙盒演练模式 ($0)」立即生成定妆参考图跑通全流程：</span>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                style={{ background: '#10b981', borderColor: '#10b981' }}
                disabled={Boolean(generatingPortraitKey)}
                onClick={() =>
                  void handleGeneratePortrait({ ...pendingSandboxOpts, sandboxMode: true })
                }
              >
                {pendingSandboxOpts.outfitId
                  ? '用沙盒模式 ($0) 生成该造型图'
                  : pendingSandboxOpts.assetId
                    ? '用沙盒模式 ($0) 生成该资产定妆图'
                    : `用沙盒模式 ($0) 立即出定妆图 (${missingPortraitCount})`}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => setPendingSandboxOpts(null)}
              >
                关闭
              </button>
            </div>
          </div>
        )}

        {mergeMode && (
          <div
            style={{
              marginBottom: 12,
              padding: '10px 14px',
              borderRadius: 12,
              background: 'var(--bg-surface)',
              border: '1px solid var(--accent)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              flexWrap: 'wrap',
              fontSize: 12,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <GitMerge size={14} color="var(--accent)" />
              <strong>合并重复资产模式</strong>
              <span style={{ color: 'var(--ink-secondary)' }}>
                请在下方勾选 2 张及以上重复资产（已选 {mergeSelectedIds.length} 项）
              </span>
              {mergeSelectedIds.length >= 2 && (
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <span>保留为主资产：</span>
                  <select
                    className="apple-select"
                    style={{ height: 28, fontSize: 12, padding: '0 8px' }}
                    value={mergeTargetId}
                    onChange={(e) => setMergeTargetId(e.target.value)}
                  >
                    {mergeSelectedIds.map((id) => {
                      const a = assets.find((x) => x.id === id);
                      return (
                        <option key={id} value={id}>
                          {a?.name || id}
                        </option>
                      );
                    })}
                  </select>
                </label>
              )}
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setMergeMode(false);
                  setMergeSelectedIds([]);
                }}
              >
                取消
              </button>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={merging || mergeSelectedIds.length < 2}
                onClick={() => void handleExecuteManualMerge()}
              >
                {merging ? '合并中…' : `确认合并 (${mergeSelectedIds.length})`}
              </button>
            </div>
          </div>
        )}

        {scopeNotice && scopeTab !== 'pool' && (
          <div
            className="surface-card"
            style={{
              marginBottom: 14,
              padding: '9px 14px',
              background: scopeNotice.tone === 'err' ? 'var(--danger-bg)' : 'var(--status-edited-bg)',
              color: scopeNotice.tone === 'err' ? 'var(--danger)' : 'var(--status-edited)',
              borderColor: 'transparent',
              fontSize: 12.5,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
              {scopeNotice.tone === 'err' ? <AlertCircle size={14} /> : <CheckCircle2 size={14} />}
              <span>{scopeNotice.text}</span>
            </span>
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              style={{ width: 20, height: 20, padding: 0 }}
              aria-label="关闭提示"
              onClick={() => setScopeNotice(null)}
            >
              <X size={12} />
            </button>
          </div>
        )}

        {scopeTab === 'pool' && mediaPool ? (
          <MediaPoolPanel mode="full" {...mediaPool} />
        ) : scopeTab === 'shared' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {sharedList.length > 0 && (
              <div
                className="surface-card"
                style={{
                  padding: '10px 14px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  flexWrap: 'wrap',
                }}
              >
                <div
                  className="home-search-wrap"
                  style={{ flex: '1 1 260px', maxWidth: 420, minWidth: 200 }}
                >
                  <Search size={13} color="var(--ink-tertiary)" />
                  <input
                    type="text"
                    className="home-search-input"
                    placeholder="搜索系统共享资产名称、角色定位或视觉锚点…"
                    value={sharedQuery}
                    onChange={(e) => setSharedQuery(e.target.value)}
                  />
                  {sharedQuery && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon"
                      style={{ width: 20, height: 20, padding: 0 }}
                      title="清空搜索"
                      onClick={() => setSharedQuery('')}
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>
                <span className="runtime-pill mono">{filteredSharedAssets.length} 项共享资产</span>
              </div>
            )}

            {sharedList.length === 0 ? (
              <div
                className="surface-card"
                style={{
                  maxWidth: 560,
                  margin: '24px auto',
                  padding: '34px 24px',
                  textAlign: 'center',
                  color: 'var(--ink-secondary)',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 12,
                }}
              >
                <Globe size={26} color="var(--accent)" opacity={0.75} />
                <div style={{ fontWeight: 700, color: 'var(--ink-primary)', fontSize: 15 }}>
                  系统共享库暂无资产
                </div>
                <div style={{ fontSize: 12.5, lineHeight: 1.6, maxWidth: 420 }}>
                  系统共享库独立于单个工程保存，适合沉淀品牌形象、常驻主角、通用场景与专属声线。你可以在新建资产时选择「存入系统共享库」，或将本项目独享资产一键「设为系统共享」。
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                  {onCreateSharedAsset && (
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => openModalWithKind('character', 'shared')}
                    >
                      <Plus size={13} />
                      新建系统共享资产
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setScopeTab('project')}
                  >
                    返回本项目独享 ({projectOnlyCount})
                  </button>
                </div>
              </div>
            ) : filteredSharedAssets.length === 0 ? (
              <div
                className="surface-card"
                style={{
                  maxWidth: 480,
                  margin: '24px auto',
                  padding: '28px 20px',
                  textAlign: 'center',
                  color: 'var(--ink-secondary)',
                }}
              >
                <div>当前筛选条件下暂无匹配的系统共享资产</div>
                <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 12 }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      setSharedQuery('');
                      setKindFilter('all');
                    }}
                  >
                    重置筛选
                  </button>
                </div>
              </div>
            ) : (
              <div className="assets-grid">
                {filteredSharedAssets.map((item) => renderSharedAssetCard(item))}
              </div>
            )}
          </div>
        ) : scopeTab === 'all' ? (
          allCount === 0 ? (
            <div
              className="surface-card"
              style={{
                maxWidth: 640,
                margin: '28px auto',
                padding: '36px 28px',
                textAlign: 'center',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 14,
              }}
            >
              <div
                style={{
                  width: 52,
                  height: 52,
                  borderRadius: 16,
                  background: 'var(--accent-soft)',
                  color: 'var(--accent)',
                  display: 'grid',
                  placeItems: 'center',
                }}
              >
                <Users size={24} />
              </div>
              <div>
                <div style={{ fontWeight: 700, fontSize: 16 }}>暂无项目独享或系统共享资产</div>
                <p
                  style={{
                    margin: '6px 0 0',
                    fontSize: 13,
                    color: 'var(--ink-secondary)',
                    maxWidth: 460,
                    lineHeight: 1.6,
                  }}
                >
                  可从剧本一键抽取当前项目独享资产，或创建全项目通用的系统共享资产。
                </p>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => openModalWithKind('character', 'project')}
                >
                  <Plus size={13} />
                  新建资产卡
                </button>
              </div>
            </div>
          ) : filteredAllProjectAssets.length === 0 && filteredUnreferencedShared.length === 0 ? (
            <div
              className="surface-card"
              style={{
                maxWidth: 480,
                margin: '28px auto',
                padding: '28px 20px',
                textAlign: 'center',
                color: 'var(--ink-secondary)',
              }}
            >
              <div>当前分类下暂无「{ASSET_KIND_LABELS[kindFilter] || kindFilter}」资产</div>
              <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 12 }}>
                <button type="button" className="btn btn-sm" onClick={() => setKindFilter('all')}>
                  查看全部资产
                </button>
              </div>
            </div>
          ) : (
            <div className="assets-grid">
              {filteredAllProjectAssets.map((asset) => renderProjectAssetCard(asset))}
              {filteredUnreferencedShared.map((item) => renderSharedAssetCard(item))}
            </div>
          )
        ) : projectOnlyAssets.length === 0 ? (
          <div
            className="surface-card"
            style={{
              maxWidth: 640,
              margin: '28px auto',
              padding: '36px 28px',
              textAlign: 'center',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 14,
            }}
          >
            <div
              style={{
                width: 52,
                height: 52,
                borderRadius: 16,
                background: 'var(--accent-soft)',
                color: 'var(--accent)',
                display: 'grid',
                placeItems: 'center',
              }}
            >
              <Users size={24} />
            </div>
            <div>
              <div style={{ fontWeight: 600, fontSize: 15 }}>暂无资产</div>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
              {onExtractFromScript && (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={extractingFromScript}
                  onClick={async () => {
                    if (extractingFromScript) return;
                    setExtractingFromScript(true);
                    try {
                      await onExtractFromScript();
                    } finally {
                      setExtractingFromScript(false);
                    }
                  }}
                >
                  {extractingFromScript ? <Loader2 size={13} className="studio-spin" /> : <Wand2 size={13} />}
                  {extractingFromScript ? '抽取中…' : '从剧本抽取'}
                </button>
              )}
              <button
                type="button"
                className={onExtractFromScript ? 'btn' : 'btn btn-primary'}
                onClick={() => openModalWithKind('character', 'project')}
              >
                <Plus size={13} />
                新建角色卡
              </button>
              <button type="button" className="btn" onClick={() => openModalWithKind('scene', 'project')}>
                <Plus size={13} />
                新建场景卡
              </button>
              <button type="button" className="btn" onClick={() => openModalWithKind('prop', 'project')}>
                <Plus size={13} />
                新建道具卡
              </button>
              {sharedCount > 0 && (
                <button type="button" className="btn" onClick={() => setScopeTab('shared')}>
                  <Globe size={13} />
                  浏览系统共享库 ({sharedCount})
                </button>
              )}
              {onAskAgent && (
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    onAskAgent(
                      '请阅读当前项目剧本，自动抽取核心角色、主场景与关键道具资产卡，并补全视觉锚点与声线设定。'
                    )
                  }
                >
                  <Sparkles size={13} color="var(--accent)" />
                  Agent 补全设定
                </button>
              )}
            </div>
          </div>
        ) : filteredProjectOnlyAssets.length === 0 ? (
          <div
            className="surface-card"
            style={{
              maxWidth: 480,
              margin: '28px auto',
              padding: '28px 20px',
              textAlign: 'center',
              color: 'var(--ink-secondary)',
            }}
          >
            <div>当前分类下暂无「{ASSET_KIND_LABELS[kindFilter] || kindFilter}」独享资产</div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 12 }}>
              <button type="button" className="btn btn-sm" onClick={() => setKindFilter('all')}>
                查看全部独享资产
              </button>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => openModalWithKind(kindFilter, 'project')}
              >
                <Plus size={12} />
                新建{ASSET_KIND_LABELS[kindFilter] || ''}资产
              </button>
            </div>
          </div>
        ) : (
          <div className="assets-grid">
            {filteredProjectOnlyAssets.map((asset) => renderProjectAssetCard(asset))}
          </div>
        )}
      </div>

      {/* Asset Compiler 2.0 Preview & Merge Review Modal */}
      <AssetCompileModal
        open={compileModalOpen}
        episodeId={episode?.id}
        episodeCode={episode?.code || 'EP01'}
        episodeCount={episodeCount}
        onClose={() => setCompileModalOpen(false)}
        onApplied={(nextState, summary) => {
          onWorkspaceUpdated?.(nextState);
          setScopeNotice({ tone: 'ok', text: summary });
        }}
        onJumpToStoryboard={onNextStage}
      />

      {/* Create Asset Modal (Backdrop close + Esc close + Internal Scroll + Sticky Footer) */}
      {modalOpen && (
        <div
          className="modal-backdrop"
          onClick={() => {
            if (!submitting) setModalOpen(false);
          }}
        >
          <form
            onSubmit={handleAdd}
            className="surface-card"
            style={{
              width: 560,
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
            <div
              style={{
                padding: '15px 20px',
                borderBottom: '1px solid var(--border-hairline)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexShrink: 0,
              }}
            >
              <div>
                <div style={{ fontWeight: 700, fontSize: 15.5 }}>新建资产卡</div>
                <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginTop: 1 }}>
                  可上传本地参考图并选择「项目独享」或「系统共享」归属
                </div>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-icon btn-sm"
                disabled={submitting}
                onClick={() => setModalOpen(false)}
                title="关闭 (Esc)"
                aria-label="关闭弹窗"
              >
                <X size={15} />
              </button>
            </div>

            <div
              style={{
                padding: '16px 20px',
                overflowY: 'auto',
                flex: 1,
                minHeight: 0,
                display: 'flex',
                flexDirection: 'column',
                gap: 12,
              }}
            >
              {/* Asset Scope 2-Way Toggle */}
              <div className="field-group">
                <label className="field-label">资产归属与隔离范围</label>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                    gap: 8,
                  }}
                >
                  <button
                    type="button"
                    onClick={() => setCreateScope('project')}
                    style={{
                      padding: '9px 11px',
                      borderRadius: 10,
                      border:
                        createScope === 'project'
                          ? '1.5px solid var(--accent)'
                          : '1px solid var(--border-hairline)',
                      background:
                        createScope === 'project' ? 'var(--accent-soft)' : 'var(--bg-canvas)',
                      color:
                        createScope === 'project' ? 'var(--accent)' : 'var(--ink-secondary)',
                      fontSize: 12,
                      fontWeight: createScope === 'project' ? 650 : 500,
                      cursor: 'pointer',
                      textAlign: 'left',
                      transition: 'border-color 140ms ease, background 140ms ease',
                    }}
                  >
                    🔒 仅本项目独享（完全隔离）
                  </button>
                  <button
                    type="button"
                    disabled={!onCreateSharedAsset}
                    title={!onCreateSharedAsset ? '当前环境未挂载系统共享库写入接口' : '保存到系统共享库，全项目通用'}
                    onClick={() => setCreateScope('shared')}
                    style={{
                      padding: '9px 11px',
                      borderRadius: 10,
                      border:
                        createScope === 'shared'
                          ? '1.5px solid var(--accent)'
                          : '1px solid var(--border-hairline)',
                      background:
                        createScope === 'shared' ? 'var(--accent-soft)' : 'var(--bg-canvas)',
                      color:
                        createScope === 'shared' ? 'var(--accent)' : 'var(--ink-secondary)',
                      fontSize: 12,
                      fontWeight: createScope === 'shared' ? 650 : 500,
                      cursor: onCreateSharedAsset ? 'pointer' : 'not-allowed',
                      opacity: onCreateSharedAsset ? 1 : 0.5,
                      textAlign: 'left',
                      transition: 'border-color 140ms ease, background 140ms ease',
                    }}
                  >
                    🌐 存入系统共享库（全项目通用）
                  </button>
                </div>
              </div>

              {/* Local Reference Image Upload Dropzone */}
              <div className="field-group">
                <label className="field-label">
                  <span>本地参考图（可选 · 支持点击选择或拖拽上传）</span>
                  {previewDataUrl && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      style={{ height: 20, padding: '0 6px', fontSize: 11, color: 'var(--danger)' }}
                      onClick={() => {
                        setPreviewDataUrl('');
                        setPreviewFileName('');
                      }}
                    >
                      <Trash2 size={11} />
                      移除图片
                    </button>
                  )}
                </label>

                <input
                  ref={modalFileInputRef}
                  type="file"
                  accept="image/*,.png,.jpg,.jpeg,.webp,.gif,.svg"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) void handleModalImageFile(f);
                  }}
                />

                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOverModalDrop(true);
                  }}
                  onDragLeave={() => setDragOverModalDrop(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOverModalDrop(false);
                    const f = e.dataTransfer.files?.[0];
                    if (f) void handleModalImageFile(f);
                  }}
                  onClick={() => modalFileInputRef.current?.click()}
                  style={{
                    borderRadius: 12,
                    border: `1.5px dashed ${dragOverModalDrop ? 'var(--accent)' : 'var(--border-strong)'}`,
                    background: dragOverModalDrop ? 'var(--accent-soft)' : 'var(--bg-canvas)',
                    padding: previewDataUrl ? 10 : '18px 14px',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 12,
                    transition: 'border-color 140ms ease, background 140ms ease',
                  }}
                >
                  {previewDataUrl ? (
                    <>
                      <img
                        src={previewDataUrl}
                        alt="参考图预览"
                        style={{
                          width: 88,
                          height: 66,
                          borderRadius: 8,
                          objectFit: 'cover',
                          border: '1px solid var(--border-hairline)',
                          flexShrink: 0,
                        }}
                      />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 600, fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {previewFileName || '已载入本地参考图'}
                        </div>
                        <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)', marginTop: 2 }}>
                          点击或重新拖入可替换参考图
                        </div>
                      </div>
                    </>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 5, color: 'var(--ink-secondary)', textAlign: 'center' }}>
                      <Upload size={18} color="var(--accent)" />
                      <div style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--ink-primary)' }}>
                        点击选择本地参考图，或将图片拖入此处
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--ink-tertiary)' }}>
                        支持 PNG / JPG / WebP / SVG（留空则保持空白封面，不填假图）
                      </div>
                    </div>
                  )}
                </div>

                {uploadError && (
                  <div style={{ fontSize: 11.5, color: 'var(--danger)' }}>{uploadError}</div>
                )}
              </div>

              <div className="grid-2" style={{ gap: 10 }}>
                <div className="field-group">
                  <label className="field-label">资产名称 *</label>
                  <input
                    className="apple-input"
                    autoFocus
                    placeholder="如：女主定妆 / 赛博茶室 / 怀表"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label className="field-label">资产类型</label>
                  <AppleSelect className="apple-select" value={kind} onChange={(val) => setKind(val)}>
                    <option value="character">角色 Character</option>
                    <option value="scene">场景 World</option>
                    <option value="prop">核心道具 Prop</option>
                    <option value="voice">声线 Voice</option>
                  </AppleSelect>
                </div>
              </div>

              <div className="grid-2" style={{ gap: 10 }}>
                <div className="field-group">
                  <label className="field-label">定位 / 标签</label>
                  <input
                    className="apple-input"
                    placeholder="如：主角 / 夜景主场景 / 关键线索"
                    value={role}
                    onChange={(e) => setRole(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label className="field-label">专属声线 / 音色（可选）</label>
                  <input
                    className="apple-input"
                    placeholder="如：冷静御姐音 / 低沉男中音"
                    value={voiceProfile}
                    onChange={(e) => setVoiceProfile(e.target.value)}
                  />
                </div>
              </div>

              <div className="field-group">
                <label className="field-label">简要说明（可选）</label>
                <input
                  className="apple-input"
                  placeholder="角色背景、场景氛围或道具功能简述"
                  value={summary}
                  onChange={(e) => setSummary(e.target.value)}
                />
              </div>

              <div className="field-group">
                <label className="field-label">一致性视觉锚点</label>
                <textarea
                  className="apple-textarea"
                  style={{ minHeight: 72 }}
                  placeholder="描述发型、服装、材质、标志细节与主色调，供生图/视频模型与 Agent 保持统一…"
                  value={visualAnchor}
                  onChange={(e) => setVisualAnchor(e.target.value)}
                />
              </div>
            </div>

            <div
              style={{
                padding: '12px 20px',
                borderTop: '1px solid var(--border-hairline)',
                display: 'flex',
                justifyContent: 'flex-end',
                gap: 8,
                flexShrink: 0,
                background: 'var(--bg-surface)',
              }}
            >
              <button
                type="button"
                className="btn"
                disabled={submitting}
                onClick={() => setModalOpen(false)}
              >
                取消
              </button>
              <button type="submit" className="btn btn-primary" disabled={!name.trim() || submitting}>
                <Save size={13} />
                {submitting ? '正在存入…' : '存入资产库'}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
};

export const SkillsMemoryView: React.FC<{
  state: WorkspaceState;
  marketplaceSkills: MarketplaceSkill[];
  onSaveMemory: (md: string) => Promise<void>;
  onUpdateSkill: (id: string, patch: Partial<SkillDoc>) => Promise<void>;
  onCreateSkill: (skill: Partial<SkillDoc>) => Promise<void>;
  onSaveProviders: (patch: Partial<ProviderConfig>) => Promise<void>;
}> = ({ state, marketplaceSkills, onSaveMemory, onUpdateSkill, onCreateSkill, onSaveProviders }) => {
  const [memory, setMemory] = useState(state.memoryMd);
  const [memoryDirty, setMemoryDirty] = useState(false);
  const [savingMemory, setSavingMemory] = useState(false);

  const [providers, setProviders] = useState(state.providers);
  const [providersDirty, setProvidersDirty] = useState(false);
  const [savingProviders, setSavingProviders] = useState(false);

  const [newSkillName, setNewSkillName] = useState('');
  const [creatingSkill, setCreatingSkill] = useState(false);
  const [skillDrafts, setSkillDrafts] = useState<Record<string, string>>({});

  useEffect(() => {
    setMemory(state.memoryMd);
    setMemoryDirty(false);
  }, [state.memoryMd]);

  useEffect(() => {
    setProviders(state.providers);
    setProvidersDirty(false);
  }, [state.providers]);

  const handleSaveMemory = async () => {
    if (savingMemory) return;
    setSavingMemory(true);
    try {
      await onSaveMemory(memory);
      setMemoryDirty(false);
    } finally {
      setSavingMemory(false);
    }
  };

  const handleSaveProviders = async () => {
    if (savingProviders) return;
    setSavingProviders(true);
    try {
      await onSaveProviders(providers);
      setProvidersDirty(false);
    } finally {
      setSavingProviders(false);
    }
  };

  const handleCreateCustomSkill = async () => {
    if (!newSkillName.trim() || creatingSkill) return;
    setCreatingSkill(true);
    try {
      await onCreateSkill({ name: newSkillName.trim() });
      setNewSkillName('');
    } finally {
      setCreatingSkill(false);
    }
  };

  return (
    <>
      <div className="stage-header">
        <div>
          <h1 className="stage-title">个人记忆、导演 Skills 与模型网关</h1>
          <p className="stage-subtitle">
            让 Auteur 成为「你的」Personal Agent：所有规则热加载自本地 Markdown，修改即时生效
          </p>
        </div>
      </div>

      <div className="stage-scroll" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div className="auto-grid-2">
          <div className="surface-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: 14.5 }}>
                  Personal Memory (<code className="mono">memory.md</code>)
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>
                  记录你的审美偏好、常用模型路由、预算红线
                </div>
              </div>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={!memoryDirty || savingMemory}
                onClick={() => void handleSaveMemory()}
              >
                <Save size={12} />
                {savingMemory ? '保存中…' : memoryDirty ? '保存记忆' : '已保存'}
              </button>
            </div>
            <textarea
              className="apple-textarea mono"
              style={{ minHeight: 240, fontSize: 12 }}
              placeholder="# 个人创作偏好\n- 画面偏好：自然胶片质感、避免过度磨皮\n- 默认模型路由：先出图确认风格，再转视频"
              value={memory}
              onChange={(e) => {
                setMemory(e.target.value);
                setMemoryDirty(true);
              }}
            />
          </div>

          <div className="surface-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: 14.5 }}>BYOK 模型网关（可选直连）</div>
                <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>
                  留空 Key 即走本地离线导演引擎；填入即接入任意 OpenAI 兼容模型
                </div>
              </div>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={!providersDirty || savingProviders}
                onClick={() => void handleSaveProviders()}
              >
                <Save size={12} />
                {savingProviders ? '应用中…' : providersDirty ? '应用配置' : '已生效'}
              </button>
            </div>
            <div className="field-group">
              <label className="field-label">LLM Base URL</label>
              <input
                className="apple-input mono"
                value={providers.llmBaseUrl}
                onChange={(e) => {
                  setProviders({ ...providers, llmBaseUrl: e.target.value });
                  setProvidersDirty(true);
                }}
              />
            </div>
            <div className="grid-2">
              <div className="field-group">
                <label className="field-label">LLM Model</label>
                <input
                  className="apple-input mono"
                  value={providers.llmModel}
                  onChange={(e) => {
                    setProviders({ ...providers, llmModel: e.target.value });
                    setProvidersDirty(true);
                  }}
                />
              </div>
              <div className="field-group">
                <label className="field-label">单集预算上限 ($)</label>
                <input
                  className="apple-input mono"
                  type="number"
                  min="1"
                  value={providers.budgetCapUsd}
                  onChange={(e) => {
                    setProviders({ ...providers, budgetCapUsd: Math.max(1, Number(e.target.value) || 15) });
                    setProvidersDirty(true);
                  }}
                />
              </div>
            </div>
            <div className="field-group">
              <label className="field-label">API Key（仅存本机）</label>
              <input
                className="apple-input mono"
                type="password"
                placeholder="sk-...（留空使用本地离线导演引擎）"
                value={providers.llmApiKey}
                onChange={(e) => {
                  setProviders({ ...providers, llmApiKey: e.target.value });
                  setProvidersDirty(true);
                }}
              />
            </div>
            <div className="grid-2">
              <div className="field-group">
                <label className="field-label">默认生图模型</label>
                <input
                  className="apple-input"
                  list="auteur-default-image-models"
                  value={providers.defaultImageModel}
                  onChange={(e) => {
                    setProviders({ ...providers, defaultImageModel: e.target.value });
                    setProvidersDirty(true);
                  }}
                />
                <datalist id="auteur-default-image-models">
                  {IMAGE_MODEL_SUGGESTIONS.map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
              </div>
              <div className="field-group">
                <label className="field-label">默认视频模型</label>
                <input
                  className="apple-input"
                  list="auteur-default-video-models"
                  value={providers.defaultVideoModel}
                  onChange={(e) => {
                    setProviders({ ...providers, defaultVideoModel: e.target.value });
                    setProvidersDirty(true);
                  }}
                />
                <datalist id="auteur-default-video-models">
                  {VIDEO_MODEL_SUGGESTIONS.map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
              </div>
            </div>
            <div className="field-group">
              <label className="field-label">本地 ComfyUI Endpoint（可选挂载）</label>
              <input
                className="apple-input mono"
                value={providers.comfyUiUrl || 'http://127.0.0.1:8188'}
                onChange={(e) => {
                  setProviders({ ...providers, comfyUiUrl: e.target.value });
                  setProvidersDirty(true);
                }}
              />
            </div>
          </div>
        </div>

        <SkillPackPanel />

        <div className="surface-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <div>
              <div style={{ fontWeight: 700, fontSize: 14.5 }}>
                导演技能包 (<code className="mono">skills/*.md</code>)
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>
                随时启停或改写你的分镜原则、运镜词典、防覆写守卫
              </div>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                className="apple-input"
                style={{ width: 210 }}
                placeholder="新建技能名（如：MV 卡点规范）"
                value={newSkillName}
                onChange={(e) => setNewSkillName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleCreateCustomSkill();
                  }
                }}
              />
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={!newSkillName.trim() || creatingSkill}
                onClick={() => void handleCreateCustomSkill()}
              >
                <Plus size={13} />
                {creatingSkill ? '创建中…' : '新建'}
              </button>
            </div>
          </div>

          {state.skills.length === 0 ? (
            <div
              style={{
                padding: '26px 16px',
                borderRadius: 12,
                background: 'var(--bg-canvas)',
                border: '1px dashed var(--border-strong)',
                textAlign: 'center',
                color: 'var(--ink-secondary)',
                fontSize: 12.5,
              }}
            >
              当前工作区尚未配置导演技能包 · 可在右上角输入名称新建，或从下方「技能广场」一键安装。
            </div>
          ) : (
            <div className="auto-grid-2">
              {state.skills.map((skill) => {
                const draftContent =
                  skillDrafts[skill.id] !== undefined ? skillDrafts[skill.id] : skill.content;
                const isModified =
                  skillDrafts[skill.id] !== undefined && skillDrafts[skill.id] !== skill.content;

                const commitSkill = async () => {
                  if (!isModified) return;
                  await onUpdateSkill(skill.id, { content: draftContent });
                  setSkillDrafts((prev) => {
                    const next = { ...prev };
                    delete next[skill.id];
                    return next;
                  });
                };

                return (
                  <div
                    key={skill.id}
                    style={{
                      padding: 13,
                      borderRadius: 13,
                      border: '1px solid var(--border-hairline)',
                      background: 'var(--bg-canvas)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 600, fontSize: 13.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {skill.name}
                        </div>
                        <div className="mono" style={{ fontSize: 11, color: 'var(--ink-tertiary)' }}>
                          skills/{skill.id}.md · {skill.scope}
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 5, flexShrink: 0 }}>
                        {isModified && (
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            onClick={() => void commitSkill()}
                          >
                            <Save size={11} />
                            保存
                          </button>
                        )}
                        <button
                          type="button"
                          className={`btn btn-sm ${skill.enabled ? 'btn-primary' : ''}`}
                          onClick={() => void onUpdateSkill(skill.id, { enabled: !skill.enabled })}
                        >
                          {skill.enabled ? '已启用' : '已停用'}
                        </button>
                      </div>
                    </div>
                    <textarea
                      className="apple-textarea mono"
                      style={{ minHeight: 82, fontSize: 11.5 }}
                      value={draftContent}
                      onChange={(e) =>
                        setSkillDrafts((prev) => ({ ...prev, [skill.id]: e.target.value }))
                      }
                      onBlur={() => void commitSkill()}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Skills Marketplace */}
        <div className="surface-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <div style={{ fontWeight: 700, fontSize: 14.5 }}>技能广场 · Skills Marketplace</div>
            <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>
              一键安装面向视觉设计、短片 / MV、短剧与影视工业化的 Agent 技能包到当前工程 <code className="mono">skills/</code> 目录
            </div>
          </div>
          {marketplaceSkills.length === 0 ? (
            <div
              style={{
                padding: '22px 16px',
                borderRadius: 12,
                background: 'var(--bg-canvas)',
                border: '1px dashed var(--border-strong)',
                textAlign: 'center',
                color: 'var(--ink-secondary)',
                fontSize: 12.5,
              }}
            >
              暂无可用广场技能包，可在上方直接创建自定义本地技能 Markdown。
            </div>
          ) : (
            <div className="auto-grid-3">
              {marketplaceSkills.map((ms) => {
                const installed = state.skills.some((s) => s.id === ms.id);
                return (
                  <div
                    key={ms.id}
                    style={{
                      padding: 13,
                      borderRadius: 14,
                      background: 'var(--bg-canvas)',
                      border: '1px solid var(--border-hairline)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 7,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span className="own-pill own-agent_draft">{ms.category}</span>
                      <span className="mono" style={{ fontSize: 10.5, color: 'var(--ink-tertiary)' }}>
                        {ms.author}
                      </span>
                    </div>
                    <div style={{ fontWeight: 700, fontSize: 13.5 }}>{ms.name}</div>
                    <div style={{ fontSize: 12, color: 'var(--ink-secondary)', flex: 1 }}>
                      {ms.description}
                    </div>
                    <button
                      type="button"
                      className={`btn btn-sm ${installed ? '' : 'btn-primary'}`}
                      disabled={installed}
                      onClick={() =>
                        void onCreateSkill({
                          id: ms.id,
                          name: ms.name,
                          scope: ms.scope,
                          description: ms.description,
                          content: ms.content,
                        })
                      }
                    >
                      {installed ? '已安装至工作区' : '一键安装技能'}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </>
  );
};
