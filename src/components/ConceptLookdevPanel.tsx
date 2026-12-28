import React, { useCallback, useEffect, useState } from 'react';
import {
  BookOpen,
  CalendarDays,
  Check,
  Download,
  Layers,
  Loader2,
  Lock,
  Palette,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { api } from '../api';
import { useI18n } from '../i18n';
import type { AssetCard, WorkspaceState } from '../types';

interface ConceptCard {
  id: string;
  category: 'mood' | 'location' | 'character' | 'lighting' | 'prop';
  title: string;
  imageUrl: string;
  note: string;
  locationTag: string;
  timeOfDay: string;
  colorHex: string;
  status: 'draft' | 'approved' | 'rejected';
  promotedAssetId?: string;
}

interface StripGroup {
  order: number;
  id: string;
  location: string;
  intExt: string;
  dayNight: string;
  setupType: string;
  needsGreenScreen: boolean;
  needsGrayBall: boolean;
  shotCount: number;
  totalDurationSec: number;
  cast: string[];
  shots: Array<{ id: string; code: string; title: string; durationSec: number; productionMode: string }>;
}

interface ConceptLookdevPanelProps {
  onWorkspaceUpdated?: (next: WorkspaceState) => void;
  onToast?: (msg: string) => void;
}

export const ConceptLookdevPanel: React.FC<ConceptLookdevPanelProps> = ({
  onWorkspaceUpdated,
  onToast,
}) => {
  const { t, lang } = useI18n();
  const [subMode, setSubMode] = useState<'moodboard' | 'lookdev' | 'stripboard'>('moodboard');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [categories, setCategories] = useState<Array<{ id: string; zh: string; en: string }>>([]);
  const [catFilter, setCatFilter] = useState<string>('all');
  const [cards, setCards] = useState<ConceptCard[]>([]);
  const [assets, setAssets] = useState<Array<AssetCard & { lookdevVersions?: any[]; activeLookdevVersion?: number }>>([]);
  const [paletteHex, setPaletteHex] = useState<string[]>(['#0F172A', '#1E293B', '#38BDF8', '#F59E0B', '#E2E8F0']);
  const [pitchTitle, setPitchTitle] = useState('');
  const [pitchLogline, setPitchLogline] = useState('');
  const [stripGroups, setStripGroups] = useState<StripGroup[]>([]);
  const [stripEpisodeCode, setStripEpisodeCode] = useState('EP01');

  // New card inputs
  const [newCat, setNewCat] = useState<'mood' | 'location' | 'character' | 'lighting' | 'prop'>('mood');
  const [newTitle, setNewTitle] = useState('');
  const [newImageUrl, setNewImageUrl] = useState('');
  const [newLocation, setNewLocation] = useState('');
  const [newTimeOfDay, setNewTimeOfDay] = useState('NIGHT');
  const [newNote, setNewNote] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [cb, sb] = await Promise.all([api.getConceptBoard(), api.getGroupedStripboard()]);
      if (cb?.ok) {
        setCategories(cb.categories || []);
        setCards(cb.board?.cards || []);
        setAssets(cb.assets || []);
        setPaletteHex(cb.board?.paletteHex || ['#0F172A', '#38BDF8', '#F59E0B']);
        setPitchTitle(cb.board?.pitchTitle || '');
        setPitchLogline(cb.board?.pitchLogline || '');
      }
      if (sb?.ok) {
        setStripGroups(sb.stripboard?.groups || []);
        setStripEpisodeCode(sb.episodeCode || 'EP01');
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleAddCard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    setBusy(true);
    try {
      const res = await api.addConceptCard({
        category: newCat,
        title: newTitle.trim(),
        imageUrl: newImageUrl.trim(),
        locationTag: newLocation.trim(),
        timeOfDay: newTimeOfDay.trim(),
        note: newNote.trim(),
      });
      if (res?.ok) {
        setCards(res.board?.cards || []);
        if (res.state) onWorkspaceUpdated?.(res.state);
        setNewTitle('');
        setNewImageUrl('');
        setNewLocation('');
        setNewNote('');
        onToast?.(t('已添加概念美术参考卡', 'Concept reference card added'));
      }
    } catch (err) {
      onToast?.((err as Error).message || t('添加失败', 'Failed to add card'));
    } finally {
      setBusy(false);
    }
  };

  const handleToggleApproveCard = async (card: ConceptCard) => {
    const nextStatus = card.status === 'approved' ? 'draft' : 'approved';
    const res = await api.updateConceptCard(card.id, { status: nextStatus });
    if (res?.ok) {
      setCards(res.board?.cards || []);
      if (res.state) onWorkspaceUpdated?.(res.state);
    }
  };

  const handleDeleteCard = async (cardId: string) => {
    const res = await api.deleteConceptCard(cardId);
    if (res?.ok) {
      setCards(res.board?.cards || []);
      if (res.state) onWorkspaceUpdated?.(res.state);
    }
  };

  const handlePromoteCardToAsset = async (card: ConceptCard) => {
    setBusy(true);
    try {
      const res = await api.promoteConceptCard(card.id);
      if (res?.ok) {
        setCards(res.board?.cards || []);
        if (res.state) {
          onWorkspaceUpdated?.(res.state);
          setAssets(res.state.assets || []);
        }
        onToast?.(
          res.created
            ? t(`已将「${card.title}」转为正式资产卡`, `Promoted "${card.title}" to Asset Library`)
            : t(`已同步更新正式资产「${card.title}」`, `Synced "${card.title}" in Asset Library`)
        );
      }
    } catch (err) {
      onToast?.((err as Error).message || t('转入资产库失败', 'Failed to promote to asset'));
    } finally {
      setBusy(false);
    }
  };

  const handleSnapshotAssetVersion = async (asset: AssetCard, approveAndLock = false) => {
    setBusy(true);
    try {
      const res = await api.recordAssetLookdevVersion(asset.id, {
        imageUrl: asset.previewUrl,
        prompt: asset.visualAnchor || asset.summary,
        note: approveAndLock ? t('审定锁版', 'Approved & locked') : t('概念定妆快照', 'Lookdev snapshot'),
        approveAndLock,
      });
      if (res?.ok) {
        if (res.state) {
          onWorkspaceUpdated?.(res.state);
          setAssets(res.state.assets || []);
        }
        onToast?.(
          approveAndLock
            ? t(`已批准并锁定 ${asset.name} ${res.version.label}`, `Approved & locked ${asset.name} ${res.version.label}`)
            : t(`已保存 ${asset.name} ${res.version.label}`, `Saved ${asset.name} ${res.version.label}`)
        );
      }
    } catch (err) {
      onToast?.((err as Error).message || t('保存版本失败', 'Version snapshot failed'));
    } finally {
      setBusy(false);
    }
  };

  const handleApproveAssetVersion = async (assetId: string, versionId: string) => {
    setBusy(true);
    try {
      const res = await api.approveAssetLookdevVersion(assetId, versionId, true);
      if (res?.ok) {
        if (res.state) {
          onWorkspaceUpdated?.(res.state);
          setAssets(res.state.assets || []);
        }
        onToast?.(t(`已批准并锁定 ${res.approved.label}`, `Approved & locked ${res.approved.label}`));
      }
    } catch (err) {
      onToast?.((err as Error).message || t('审批失败', 'Approval failed'));
    } finally {
      setBusy(false);
    }
  };

  const handleExport = async (fmt: 'lookbook' | 'stripboard_grouped') => {
    setBusy(true);
    try {
      const res = await api.exportDeliverable(fmt);
      const note = res?.result?.note || t('导出完成', 'Exported');
      onToast?.(note);
      if (res?.result?.downloadUrl) {
        window.open(res.result.downloadUrl, '_blank', 'noopener');
      }
    } catch (err) {
      onToast?.((err as Error).message || t('导出失败', 'Export failed'));
    } finally {
      setBusy(false);
    }
  };

  const visibleCards = catFilter === 'all' ? cards : cards.filter((c) => c.category === catFilter);

  const inputStyle: React.CSSProperties = {
    height: 32,
    padding: '0 10px',
    borderRadius: 8,
    border: '1px solid var(--border-strong)',
    background: 'var(--bg-surface)',
    color: 'var(--ink-primary)',
    fontSize: 12,
    minWidth: 0,
  };

  return (
    <div style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Top Toolbar */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
        <div className="segmented">
          <button
            type="button"
            className={`seg-btn ${subMode === 'moodboard' ? 'active' : ''}`}
            onClick={() => setSubMode('moodboard')}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 10px' }}
          >
            <Palette size={13} />
            {t('情绪板 & 堪景墙', 'Moodboard & Scouting')} ({cards.length})
          </button>
          <button
            type="button"
            className={`seg-btn ${subMode === 'lookdev' ? 'active' : ''}`}
            onClick={() => setSubMode('lookdev')}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 10px' }}
          >
            <Layers size={13} />
            {t('资产多版本审批 (v1/v2/v3)', 'Lookdev Versions')} ({assets.length})
          </button>
          <button
            type="button"
            className={`seg-btn ${subMode === 'stripboard' ? 'active' : ''}`}
            onClick={() => setSubMode('stripboard')}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 10px' }}
          >
            <CalendarDays size={13} />
            {t('顺场分组通告', 'Grouped Stripboard')} ({stripGroups.length})
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={busy}
            onClick={() => void handleExport('lookbook')}
          >
            <BookOpen size={13} />
            {t('导出 Lookbook 提案包', 'Export Lookbook (HTML)')}
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={busy}
            onClick={() => void handleExport('stripboard_grouped')}
          >
            <Download size={13} />
            {t('导出顺场通告 CSV', 'Export Stripboard')}
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void loadAll()} disabled={loading}>
            <RefreshCw size={12} className={loading ? 'spin' : ''} />
          </button>
        </div>
      </div>

      {/* Color Palette & Pitch Header */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          flexWrap: 'wrap',
          padding: '10px 14px',
          borderRadius: 12,
          border: '1px solid var(--border-hairline)',
          background: 'var(--bg-surface)',
        }}
      >
        <input
          style={{ ...inputStyle, width: 200, fontWeight: 600 }}
          value={pitchTitle}
          onChange={(e) => setPitchTitle(e.target.value)}
          placeholder={t('提案标题（无剧本也能开干）', 'Pitch / Lookbook Title')}
          onBlur={() => void api.saveConceptBoardMeta({ pitchTitle, pitchLogline, paletteHex })}
        />
        <input
          style={{ ...inputStyle, flex: 1, minWidth: 220 }}
          value={pitchLogline}
          onChange={(e) => setPitchLogline(e.target.value)}
          placeholder={t('视觉基调 / 色彩方向 / 影片一句话定位…', 'Visual tone, lens feel, or one-line pitch…')}
          onBlur={() => void api.saveConceptBoardMeta({ pitchTitle, pitchLogline, paletteHex })}
        />
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {paletteHex.map((hex, i) => (
            <span
              key={`${hex}-${i}`}
              className="mono"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                fontSize: 10.5,
                padding: '3px 7px',
                borderRadius: 99,
                border: '1px solid var(--border-hairline)',
                background: 'var(--bg-surface-2)',
              }}
            >
              <span
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: '50%',
                  background: hex,
                  border: '1px solid var(--border-strong)',
                  flexShrink: 0,
                }}
              />
              {hex}
            </span>
          ))}
        </div>
      </div>

      {/* SUBVIEW 1: MOODBOARD & LOCATION SCOUTING */}
      {subMode === 'moodboard' && (
        <>
          <form
            onSubmit={handleAddCard}
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
              gap: 8,
              alignItems: 'center',
              padding: 12,
              borderRadius: 12,
              border: '1px solid var(--border-subtle)',
              background: 'var(--bg-surface)',
            }}
          >
            <select
              style={inputStyle}
              value={newCat}
              onChange={(e) => setNewCat(e.target.value as any)}
            >
              {(categories.length
                ? categories
                : [
                    { id: 'mood', zh: '情绪氛围', en: 'Mood' },
                    { id: 'location', zh: '堪景选址', en: 'Location' },
                    { id: 'character', zh: '角色定妆', en: 'Character' },
                    { id: 'lighting', zh: '光影色卡', en: 'Lighting' },
                    { id: 'prop', zh: '核心道具', en: 'Prop' },
                  ]
              ).map((c) => (
                <option key={c.id} value={c.id}>
                  {lang === 'zh' ? c.zh : c.en}
                </option>
              ))}
            </select>
            <input
              style={inputStyle}
              placeholder={t('卡片标题（如：湿沥青钠灯码头堪景）', 'Card title (e.g. Rainy Harbor Location)')}
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
            />
            <input
              style={inputStyle}
              placeholder={t('参考图 URL 或 /media/...（选填）', 'Reference image URL (optional)')}
              value={newImageUrl}
              onChange={(e) => setNewImageUrl(e.target.value)}
            />
            <input
              style={inputStyle}
              placeholder={t('景地标签', 'Location tag')}
              value={newLocation}
              onChange={(e) => setNewLocation(e.target.value)}
            />
            <select style={inputStyle} value={newTimeOfDay} onChange={(e) => setNewTimeOfDay(e.target.value)}>
              <option value="DAY">DAY</option>
              <option value="DUSK">DUSK</option>
              <option value="NIGHT">NIGHT</option>
            </select>
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !newTitle.trim()}>
              {busy ? <Loader2 size={12} className="spin" /> : <Plus size={12} />}
              {t('添加', 'Add')}
            </button>
          </form>

          {/* Category filter pills */}
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`btn btn-sm ${catFilter === 'all' ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => setCatFilter('all')}
            >
              {t('全部', 'All')} ({cards.length})
            </button>
            {categories.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`btn btn-sm ${catFilter === c.id ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => setCatFilter(c.id)}
              >
                {lang === 'zh' ? c.zh : c.en}
              </button>
            ))}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 12 }}>
            {visibleCards.map((card) => (
              <div
                key={card.id}
                style={{
                  borderRadius: 12,
                  border: `1px solid ${card.status === 'approved' ? 'var(--status-approved, #10b981)' : 'var(--border-subtle)'}`,
                  background: 'var(--bg-surface)',
                  overflow: 'hidden',
                  display: 'flex',
                  flexDirection: 'column',
                }}
              >
                {card.imageUrl && (
                  <div style={{ height: 140, background: 'var(--bg-elevated)', overflow: 'hidden' }}>
                    <img
                      src={card.imageUrl}
                      alt={card.title}
                      style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                    />
                  </div>
                )}
                <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                    <span className="mono" style={{ fontSize: 10.5, padding: '2px 7px', borderRadius: 99, background: 'var(--bg-subtle)', color: 'var(--ink-secondary)', textTransform: 'uppercase' }}>
                      {card.category} {card.timeOfDay ? `· ${card.timeOfDay}` : ''}
                    </span>
                    <div style={{ display: 'flex', gap: 4 }}>
                      <button
                        type="button"
                        className={`btn btn-sm ${card.status === 'approved' ? 'btn-primary' : 'btn-ghost'}`}
                        onClick={() => void handleToggleApproveCard(card)}
                        style={{ padding: '2px 7px', fontSize: 11 }}
                      >
                        <Check size={11} />
                        {card.status === 'approved' ? t('已定稿', 'Approved') : t('定稿', 'Approve')}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={busy}
                        onClick={() => void handlePromoteCardToAsset(card)}
                        style={{ padding: '2px 7px', fontSize: 11 }}
                        title={t('将此概念定调直接转入正式项目资产库', 'Promote concept card into formal Asset Library')}
                      >
                        <Sparkles size={11} color="var(--accent)" />
                        {(card as any).promotedAssetId ? t('已入资产', 'In Assets') : t('转资产', 'To Asset')}
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => void handleDeleteCard(card.id)}
                        style={{ padding: '2px 6px' }}
                      >
                        <Trash2 size={11} />
                      </button>
                    </div>
                  </div>
                  <div style={{ fontWeight: 650, fontSize: 13.5 }}>{card.title}</div>
                  {(card.locationTag || card.note) && (
                    <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                      {[card.locationTag && `@${card.locationTag}`, card.note].filter(Boolean).join(' · ')}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {/* SUBVIEW 2: ASSET MULTI-VERSION LOOKDEV (v1 / v2 / v3) */}
      {subMode === 'lookdev' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(310px, 1fr))', gap: 12 }}>
          {assets.map((asset) => {
            const versions = Array.isArray(asset.lookdevVersions) ? asset.lookdevVersions : [];
            return (
              <div
                key={asset.id}
                style={{
                  padding: 14,
                  borderRadius: 12,
                  border: '1px solid var(--border-subtle)',
                  background: 'var(--bg-surface)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 14 }}>{asset.name}</div>
                    <div className="mono" style={{ fontSize: 11, color: 'var(--ink-tertiary)' }}>
                      {asset.kind} · {asset.ownership}
                      {asset.activeLookdevVersion ? ` · v${asset.activeLookdevVersion}` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={busy}
                    onClick={() => void handleSnapshotAssetVersion(asset, false)}
                  >
                    <Plus size={12} />
                    {t('存新版本', 'Snapshot v+1')}
                  </button>
                </div>

                {versions.length > 0 ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {versions.map((v: any) => (
                      <div
                        key={v.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          padding: '6px 9px',
                          borderRadius: 8,
                          background: 'var(--bg-elevated)',
                          border: `1px solid ${v.status === 'approved' ? 'var(--status-approved, #10b981)' : 'var(--border-subtle)'}`,
                          fontSize: 12,
                        }}
                      >
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <span className="mono" style={{ fontWeight: 700, marginRight: 6 }}>{v.label}</span>
                          <span style={{ color: 'var(--ink-secondary)' }}>{v.note || '—'}</span>
                        </div>
                        <button
                          type="button"
                          className={`btn btn-sm ${v.status === 'approved' ? 'btn-primary' : 'btn-ghost'}`}
                          disabled={busy}
                          onClick={() => void handleApproveAssetVersion(asset.id, v.id)}
                        >
                          <Lock size={11} />
                          {v.status === 'approved' ? t('已锁版', 'Locked') : t('批准锁版', 'Approve & Lock')}
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={busy}
                    onClick={() => void handleSnapshotAssetVersion(asset, true)}
                  >
                    <Lock size={12} />
                    {t('创建 v1 并批准锁定定妆', 'Create v1 & Lock Lookdev')}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* SUBVIEW 3: GROUPED ON-SET STRIPBOARD */}
      {subMode === 'stripboard' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink-secondary)' }}>
            {stripEpisodeCode} · {t(`按景地 / 日夜 / 绿幕自动聚合成 ${stripGroups.length} 个拍摄组`, `Grouped into ${stripGroups.length} shoot blocks by Set × Day/Night × Green-Screen`)}
          </div>
          {stripGroups.map((g) => (
            <div
              key={g.id}
              style={{
                padding: 12,
                borderRadius: 12,
                border: '1px solid var(--border-subtle)',
                background: 'var(--bg-surface)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span className="mono" style={{ fontWeight: 700, fontSize: 12, padding: '2px 8px', borderRadius: 6, background: 'var(--accent-soft, rgba(59,130,246,0.16))', color: 'var(--accent)' }}>
                    BLOCK #{g.order}
                  </span>
                  <span style={{ fontWeight: 700, fontSize: 14 }}>
                    {g.intExt} · {g.location}
                  </span>
                  <span className="mono" style={{ fontSize: 11, padding: '2px 7px', borderRadius: 99, background: 'var(--bg-subtle)' }}>
                    {g.dayNight}
                  </span>
                  <span
                    className="mono"
                    style={{
                      fontSize: 11,
                      padding: '2px 7px',
                      borderRadius: 99,
                      background:
                        g.setupType === 'GREEN_SCREEN'
                          ? 'rgba(16,185,129,0.16)'
                          : g.setupType === 'PRACTICAL_SET'
                            ? 'rgba(59,130,246,0.15)'
                            : 'rgba(168,85,247,0.16)',
                      color:
                        g.setupType === 'GREEN_SCREEN'
                          ? '#10b981'
                          : g.setupType === 'PRACTICAL_SET'
                            ? '#3b82f6'
                            : '#a855f7',
                    }}
                  >
                    {g.setupType}
                  </span>
                  {g.needsGrayBall && (
                    <span className="mono" style={{ fontSize: 10.5, color: '#f59e0b' }}>
                      ● {t('需灰球/打光参考', 'Gray-Ball Ref')}
                    </span>
                  )}
                </div>
                <span className="mono" style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                  {g.shotCount} {t('镜', 'shots')} · {g.totalDurationSec}s
                </span>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {g.shots.map((s) => (
                  <span
                    key={s.id}
                    className="mono"
                    style={{
                      fontSize: 11,
                      padding: '3px 8px',
                      borderRadius: 7,
                      background: 'var(--bg-elevated)',
                      border: '1px solid var(--border-subtle)',
                    }}
                  >
                    {s.code} · {s.title} ({s.durationSec}s)
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
