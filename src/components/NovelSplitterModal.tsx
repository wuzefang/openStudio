import React, { useEffect, useState } from 'react';
import { BookOpen, Loader2, Sparkles, X } from 'lucide-react';
import { api } from '../api';
import { useI18n } from '../i18n';
import type { WorkspaceState } from '../types';

type StylePreset = {
  id: string;
  name: string;
  category: string;
  accent: string;
  stylePrompt: string;
};

interface NovelSplitterModalProps {
  open: boolean;
  onClose: () => void;
  onSuccess: (state: WorkspaceState, summary: string) => void;
}

export const NovelSplitterModal: React.FC<NovelSplitterModalProps> = ({
  open,
  onClose,
  onSuccess,
}) => {
  const { t } = useI18n();
  const [sourceText, setSourceText] = useState('');
  const [episodeCount, setEpisodeCount] = useState(3);
  const [shotsPerEpisode, setShotsPerEpisode] = useState(5);
  const [stylePresetId, setStylePresetId] = useState('guoman_thick');
  const [replaceExisting, setReplaceExisting] = useState(false);
  const [presets, setPresets] = useState<StylePreset[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open || presets.length > 0) return;
    api
      .getStylePresets()
      .then((res) => {
        if (res?.ok && Array.isArray(res.presets)) setPresets(res.presets);
      })
      .catch(() => {});
  }, [open, presets.length]);

  if (!open) return null;

  const handleSubmit = async () => {
    if (!sourceText.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await api.splitNovelToEpisodes({
        sourceText: sourceText.trim(),
        episodeCount,
        shotsPerEpisode,
        stylePresetId,
        replaceExisting,
      });
      if (!res?.ok || !res.state) {
        throw new Error(t('拆剧失败', 'Split failed'));
      }
      const modeTag = res.mode === 'llm' ? 'AI' : t('结构化', 'Structured');
      onSuccess(
        res.state,
        t(
          `${modeTag}拆剧完成：${res.episodesCreated} 集 · ${res.assetsCreated} 项资产`,
          `${modeTag} split complete: ${res.episodesCreated} eps · ${res.assetsCreated} assets`
        )
      );
      setSourceText('');
      onClose();
    } catch (err) {
      setError((err as Error).message || t('拆剧失败', 'Split failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={t('小说一键拆剧', 'Split Story to Episodes')}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 120,
        background: 'rgba(0,0,0,0.52)',
        backdropFilter: 'blur(6px)',
        display: 'grid',
        placeItems: 'center',
        padding: 16,
      }}
    >
      <div
        className="surface-card"
        style={{
          width: '100%',
          maxWidth: 640,
          padding: 18,
          borderRadius: 16,
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
          maxHeight: '88vh',
          overflowY: 'auto',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 15, fontWeight: 600 }}>
            <BookOpen size={16} color="var(--accent)" />
            {t('小说一键拆剧', 'Split Story to Episodes')}
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={busy}
            onClick={onClose}
            title={t('关闭', 'Close')}
          >
            <X size={15} />
          </button>
        </div>

        <textarea
          className="apple-input"
          value={sourceText}
          onChange={(e) => setSourceText(e.target.value)}
          placeholder={t(
            '粘贴小说正文、章节或故事大纲，将自动分集、抽角色与生成分镜…',
            'Paste novel chapters or story outline to auto-split episodes, characters, and shots…'
          )}
          style={{
            minHeight: 170,
            resize: 'vertical',
            fontSize: 13,
            lineHeight: 1.6,
            padding: 12,
          }}
        />

        {/* Compact Settings Row */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', fontSize: 12.5 }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span style={{ color: 'var(--ink-secondary)' }}>{t('集数', 'Eps')}</span>
            {[2, 3, 5, 8].map((n) => (
              <button
                key={n}
                type="button"
                className={`btn btn-sm ${episodeCount === n ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => setEpisodeCount(n)}
              >
                {n} {t('集', 'ep')}
              </button>
            ))}
          </div>

          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span style={{ color: 'var(--ink-secondary)' }}>{t('每集', 'Shots/ep')}</span>
            {[4, 6, 8].map((n) => (
              <button
                key={n}
                type="button"
                className={`btn btn-sm ${shotsPerEpisode === n ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => setShotsPerEpisode(n)}
              >
                {n} {t('镜', 'sh')}
              </button>
            ))}
          </div>

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer', marginLeft: 'auto' }}>
            <input
              type="checkbox"
              checked={replaceExisting}
              onChange={(e) => setReplaceExisting(e.target.checked)}
            />
            <span>{t('替换已有分集', 'Replace existing')}</span>
          </label>
        </div>

        {/* 1-Click Style Lock Presets */}
        {presets.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {presets.map((p) => {
              const active = stylePresetId === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  className={`btn btn-sm ${active ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => setStylePresetId(p.id)}
                  title={p.stylePrompt}
                  style={{ gap: 5 }}
                >
                  <span
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: 99,
                      background: p.accent,
                      border: active ? '1.5px solid rgba(255,255,255,0.9)' : 'none',
                      display: 'inline-block',
                      flexShrink: 0,
                    }}
                  />
                  {p.name}
                </button>
              );
            })}
          </div>
        )}

        {error && (
          <div style={{ fontSize: 12, color: 'var(--danger)' }}>{error}</div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}>
            {t('取消', 'Cancel')}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || sourceText.trim().length < 10}
            onClick={() => void handleSubmit()}
          >
            {busy ? <Loader2 size={14} className="studio-spin" /> : <Sparkles size={14} />}
            {busy ? t('拆剧中…', 'Splitting…') : t('开始拆剧', 'Split Story')}
          </button>
        </div>
      </div>
    </div>
  );
};
