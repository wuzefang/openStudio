import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  ChevronDown,
  Clapperboard,
  DollarSign,
  Download,
  Filter,
  GitBranch,
  Layers,
  MapPin,
  Network,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { api } from '../api';
import type {
  Episode,
  ProjectMeta,
  SceneProductionRoute,
  SceneRouteRow,
  StripboardRow,
} from '../types';
import { AppleSelect } from './AppleSelect';

const ROUTE_META: Record<
  SceneProductionRoute,
  { label: string; color: string; bg: string }
> = {
  pure_ai: { label: '纯 AI 制作', color: '#8e8cf7', bg: 'rgba(142, 140, 247, 0.14)' },
  white_stage_hybrid: { label: '白棚混制', color: '#38bdf8', bg: 'rgba(56, 189, 248, 0.14)' },
  green_screen_hybrid: { label: '绿幕混制', color: '#34d399', bg: 'rgba(52, 211, 153, 0.14)' },
  set_extension: { label: '实景扩景', color: '#f59e0b', bg: 'rgba(245, 158, 11, 0.14)' },
  live_plate: { label: '纯实拍', color: '#f472b6', bg: 'rgba(244, 114, 182, 0.14)' },
};

const EIGHT_COLOR_SPEC: Array<{
  key: keyof SceneRouteRow['elements8'];
  label: string;
  color: string;
}> = [
  { key: 'cast', label: '角色', color: '#f87171' },
  { key: 'wardrobe', label: '服装', color: '#c084fc' },
  { key: 'props', label: '道具', color: '#fb923c' },
  { key: 'setDressing', label: '置景', color: '#4ade80' },
  { key: 'vfx', label: '特效', color: '#38bdf8' },
  { key: 'sound', label: '声音', color: '#facc15' },
  { key: 'stunts', label: '动作', color: '#f472b6' },
];

const TIER_META: Record<string, { label: string; cls: string }> = {
  hook_free: { label: '卡前精雕 (免费引流)', cls: 'own-locked' },
  paywall_gate: { label: '付费卡点爆破集', cls: 'own-external_import' },
  batch_scale: { label: '卡后量产 (1/10成本)', cls: 'own-agent_draft' },
  premium_cinema: { label: '精品电影终章', cls: 'own-user_edited' },
};

const REVIEW_META: Record<string, string> = {
  draft: '大纲待拆',
  scripting: '剧本撰稿中',
  rendering: '批量渲染中',
  review: 'Dailies 审片中',
  approved: '已定稿可交付',
};

interface Props {
  project: ProjectMeta;
  episodes: Episode[];
  activeEpisodeId: string;
  stripboard: StripboardRow[];
  onRefreshStripboard: () => Promise<void>;
  onBatchGenerate: (count: number) => Promise<void>;
  onUpdateEpisode: (
    episodeId: string,
    patch: { productionTier?: string; reviewStatus?: string }
  ) => Promise<void>;
  onEnterEpisode: (episodeId: string, target: 'canvas' | 'script' | 'studio') => Promise<void>;
  onAskAgent?: (prompt: string) => void;
}

const BATCH_PLAN_PRESETS = [12, 30, 60, 100];

export const SeriesMatrixView: React.FC<Props> = ({
  project,
  episodes,
  activeEpisodeId,
  stripboard,
  onRefreshStripboard,
  onBatchGenerate,
  onUpdateEpisode,
  onEnterEpisode,
  onAskAgent,
}) => {
  const [tab, setTab] = useState<'matrix' | 'stripboard'>('matrix');
  const [stripSubView, setStripSubView] = useState<'routing' | 'locations'>('routing');
  const [routeFilter, setRouteFilter] = useState<'all' | SceneProductionRoute>('all');
  const [sceneRoutes, setSceneRoutes] = useState<SceneRouteRow[]>([]);
  const [routeCounts, setRouteCounts] = useState<Record<string, number>>({});
  const [callSheetMd, setCallSheetMd] = useState<string>('');
  const [routingSceneId, setRoutingSceneId] = useState<string | null>(null);
  const [routeToast, setRouteToast] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [tierFilter, setTierFilter] = useState('all');
  const [arcFilter, setArcFilter] = useState('all');
  const [generating, setGenerating] = useState(false);
  const [refreshingStripboard, setRefreshingStripboard] = useState(false);
  const [pendingExpandTarget, setPendingExpandTarget] = useState<number | null>(null);
  const [batchPickerOpen, setBatchPickerOpen] = useState(false);
  const batchPickerRef = useRef<HTMLDivElement>(null);

  const loadRoutingBoard = React.useCallback(async () => {
    try {
      const res = await api.getRoutingBoard();
      if (res.ok) {
        setSceneRoutes(res.routes || []);
        setRouteCounts(res.summary?.counts || {});
        setCallSheetMd(res.callSheetMd || '');
      }
    } catch {
      // fallback silently if server is offline
    }
  }, []);

  useEffect(() => {
    void onRefreshStripboard();
    void loadRoutingBoard();
  }, [episodes.length, onRefreshStripboard, loadRoutingBoard]);

  useEffect(() => {
    if (!batchPickerOpen) return;
    const onOutsideClick = (e: MouseEvent) => {
      if (batchPickerRef.current && !batchPickerRef.current.contains(e.target as Node)) {
        setBatchPickerOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setBatchPickerOpen(false);
    };
    window.addEventListener('mousedown', onOutsideClick);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onOutsideClick);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [batchPickerOpen]);

  useEffect(() => {
    if (pendingExpandTarget === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !generating) {
        e.preventDefault();
        setPendingExpandTarget(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingExpandTarget, generating]);

  const arcs = useMemo(() => {
    const set = new Set<string>();
    for (const ep of episodes) if (ep.arc) set.add(ep.arc);
    return Array.from(set);
  }, [episodes]);

  const filtered = useMemo(() => {
    return episodes.filter((ep) => {
      if (tierFilter !== 'all' && ep.productionTier !== tierFilter) return false;
      if (arcFilter !== 'all' && ep.arc !== arcFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        const hay = `${ep.code} ${ep.title} ${ep.logline || ''} ${ep.primaryLocation || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [episodes, tierFilter, arcFilter, search]);

  const stats = useMemo(() => {
    const totalBudget = episodes.reduce((a, e) => a + Number(e.estimatedCostUsd ?? 0), 0);
    const approved = episodes.filter((e) => e.reviewStatus === 'approved').length;
    const hookCount = episodes.filter(
      (e) => e.productionTier === 'hook_free' || e.productionTier === 'paywall_gate'
    ).length;
    const batchCount = episodes.filter((e) => e.productionTier === 'batch_scale').length;
    return { totalBudget, approved, hookCount, batchCount };
  }, [episodes]);

  const hasActiveFilters = Boolean(search.trim() || tierFilter !== 'all' || arcFilter !== 'all');

  const handleAddNextEpisode = async () => {
    if (generating) return;
    setGenerating(true);
    try {
      await onBatchGenerate(episodes.length + 1);
      await onRefreshStripboard();
    } finally {
      setGenerating(false);
    }
  };

  const handleExpandConfirmed = async (target: number) => {
    setGenerating(true);
    try {
      await onBatchGenerate(target);
      await onRefreshStripboard();
      setPendingExpandTarget(null);
    } finally {
      setGenerating(false);
    }
  };

  const availableBatchTargets = BATCH_PLAN_PRESETS.filter((n) => n > episodes.length);
  const isCompactMode = episodes.length <= 3;

  const handleRefreshStrip = async () => {
    if (refreshingStripboard) return;
    setRefreshingStripboard(true);
    try {
      await Promise.all([onRefreshStripboard(), loadRoutingBoard()]);
    } finally {
      setRefreshingStripboard(false);
    }
  };

  const handleChangeSceneRoute = async (sceneId: string, nextMode: SceneProductionRoute) => {
    setRoutingSceneId(sceneId);
    try {
      const res = await api.routeScene(sceneId, {
        productionMode: nextMode,
        propagateToShots: true,
      });
      if (res.ok) {
        await loadRoutingBoard();
        const label = ROUTE_META[nextMode]?.label || nextMode;
        setRouteToast(
          `已路由为「${label}」（同步更新 ${res.updatedShotCount} 个未锁定镜头${res.skippedLockedCount ? `，保留 ${res.skippedLockedCount} 个定稿锁定镜` : ''}）`
        );
      }
    } finally {
      setRoutingSceneId(null);
    }
  };

  const handleExportCallSheet = () => {
    if (!callSheetMd) return;
    const blob = new Blob([callSheetMd], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.title || 'OpenStudio'}_日通告与顺场分流单.md`;
    a.click();
    URL.revokeObjectURL(url);
    setRouteToast('已导出《日通告与顺场分流单.md》');
  };

  const filteredRoutes = useMemo(() => {
    if (routeFilter === 'all') return sceneRoutes;
    return sceneRoutes.filter((r) => r.productionMode === routeFilter);
  }, [sceneRoutes, routeFilter]);

  const resetFilters = () => {
    setSearch('');
    setTierFilter('all');
    setArcFilter('all');
  };

  return (
    <>
      <div className="stage-header">
        <div>
          <h1 className="stage-title">
            分集与顺场表 · 《{project.title}》 ({episodes.length} 集)
          </h1>
          <p className="stage-subtitle">
            管理剧集分集、商业卡点分级与跨集场景顺场表（Stripboard），同景复用防穿帮
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <div className="segmented">
            <button
              type="button"
              className={`seg-btn ${tab === 'matrix' ? 'active' : ''}`}
              onClick={() => setTab('matrix')}
            >
              <Layers size={12} style={{ marginRight: 4, verticalAlign: -2 }} />
              分集列表 ({episodes.length})
            </button>
            <button
              type="button"
              className={`seg-btn ${tab === 'stripboard' ? 'active' : ''}`}
              onClick={() => {
                setTab('stripboard');
                void handleRefreshStrip();
              }}
            >
              <MapPin size={12} style={{ marginRight: 4, verticalAlign: -2 }} />
              顺场表 ({stripboard.length} 景)
            </button>
          </div>

          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={generating}
            onClick={() => void handleAddNextEpisode()}
          >
            <Plus size={12} />
            {generating ? '新建中…' : '新建下一集'}
          </button>

          {availableBatchTargets.length > 0 && (
            <div ref={batchPickerRef} style={{ position: 'relative' }}>
              <button
                type="button"
                className="btn btn-sm"
                disabled={generating}
                onClick={() => setBatchPickerOpen((v) => !v)}
                aria-expanded={batchPickerOpen}
              >
                <span>批量规划集数</span>
                <ChevronDown size={12} />
              </button>
              {batchPickerOpen && (
                <div
                  className="surface-card"
                  style={{
                    position: 'absolute',
                    top: 'calc(100% + 6px)',
                    right: 0,
                    zIndex: 30,
                    minWidth: 168,
                    padding: 6,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 2,
                    boxShadow: 'var(--shadow-float)',
                  }}
                >
                  <div
                    style={{
                      fontSize: 10.5,
                      color: 'var(--ink-tertiary)',
                      padding: '4px 8px 6px',
                      borderBottom: '1px solid var(--border-hairline)',
                      marginBottom: 2,
                    }}
                  >
                    扩建空白剧集骨架
                  </div>
                  {availableBatchTargets.map((target) => (
                    <button
                      key={target}
                      type="button"
                      className="btn btn-ghost btn-sm"
                      style={{
                        justifyContent: 'space-between',
                        width: '100%',
                        padding: '6px 8px',
                        fontSize: 12,
                      }}
                      onClick={() => {
                        setBatchPickerOpen(false);
                        setPendingExpandTarget(target);
                      }}
                    >
                      <span>规划至 {target} 集</span>
                      <span className="mono" style={{ fontSize: 10.5, color: 'var(--ink-tertiary)' }}>
                        +{target - episodes.length}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {onAskAgent && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() =>
                onAskAgent(
                  `请结合《${project.title}》的剧本与策划圣经，帮我规划分集大纲、每集情绪钩子与卡点分级，并梳理跨集可复用的主场景顺场表。`
                )
              }
            >
              <Sparkles size={12} color="var(--accent)" />
              让 Agent 规划分集与顺场表
            </button>
          )}
        </div>
      </div>

      <div className="stage-scroll" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {/* Compact single-line telemetry for 1-3 episodes; full KPI strip for multi-episode series */}
        {isCompactMode ? (
          <div
            className="surface-card"
            style={{
              padding: '9px 14px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              flexWrap: 'wrap',
              fontSize: 12.5,
              color: 'var(--ink-secondary)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span>
                共 <strong className="mono" style={{ color: 'var(--ink-primary)' }}>{episodes.length}</strong> 集
              </span>
              <span style={{ opacity: 0.35 }}>·</span>
              <span>
                主场景 <strong className="mono" style={{ color: 'var(--ink-primary)' }}>{stripboard.length}</strong> 处
              </span>
              <span style={{ opacity: 0.35 }}>·</span>
              <span>
                预算 <strong className="mono" style={{ color: 'var(--ink-primary)' }}>${stats.totalBudget.toFixed(2)}</strong>
              </span>
              <span style={{ opacity: 0.35 }}>·</span>
              <span>
                定稿 <strong className="mono" style={{ color: 'var(--ink-primary)' }}>{stats.approved}/{episodes.length}</strong>
              </span>
            </div>
            {stripboard.length > 0 && (
              <span className="mono" style={{ fontSize: 11.5, color: 'var(--accent)' }}>
                高频复用：{stripboard[0]?.location}（{stripboard[0]?.sceneCount || 0} 场）
              </span>
            )}
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
            <div className="surface-card" style={{ padding: '13px 15px' }}>
              <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>规划集数规模</div>
              <div className="mono" style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>
                {episodes.length}{' '}
                <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--ink-tertiary)' }}>EP</span>
              </div>
              <div style={{ fontSize: 11, color: 'var(--status-edited)', marginTop: 2 }}>
                卡前精雕 {stats.hookCount} 集 · 卡后量产 {stats.batchCount} 集
              </div>
            </div>

            <div className="surface-card" style={{ padding: '13px 15px' }}>
              <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>全剧预估算力总预算</div>
              <div className="mono" style={{ fontSize: 22, fontWeight: 700, marginTop: 4, display: 'flex', alignItems: 'center', gap: 3 }}>
                <DollarSign size={16} />
                {stats.totalBudget.toFixed(2)}
              </div>
              <div style={{ fontSize: 11, color: 'var(--ink-tertiary)', marginTop: 2 }}>
                {stats.totalBudget > 0 && episodes.length > 1
                  ? '分级路由相比全旗舰直出可显著控本'
                  : '空白剧集默认 $0.00，拆解与生图后自动累计'}
              </div>
            </div>

            <div className="surface-card" style={{ padding: '13px 15px' }}>
              <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>成片定稿进度</div>
              <div className="mono" style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>
                {stats.approved} / {episodes.length}
              </div>
              <div className="progress-bar" style={{ marginTop: 6 }}>
                <div
                  className="progress-fill"
                  style={{ width: `${Math.round((stats.approved / Math.max(1, episodes.length)) * 100)}%` }}
                />
              </div>
            </div>

            <div className="surface-card" style={{ padding: '13px 15px' }}>
              <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>顺场表高频复用场景</div>
              <div className="mono" style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>
                {stripboard.length}{' '}
                <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--ink-tertiary)' }}>主场景</span>
              </div>
              <div style={{ fontSize: 11, color: stripboard.length > 0 ? 'var(--accent)' : 'var(--ink-tertiary)', marginTop: 2 }}>
                {stripboard.length > 0
                  ? `最高单景复用 ${stripboard[0]?.sceneCount || 0} 场次`
                  : '暂无跨集场景记录'}
              </div>
            </div>
          </div>
        )}

        {tab === 'matrix' ? (
          <>
            {/* Filter Bar */}
            <div
              className="surface-card"
              style={{
                padding: '10px 14px',
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 1, minWidth: 200 }}>
                <Search size={14} color="var(--ink-tertiary)" />
                <input
                  className="apple-input"
                  style={{ border: 'none', background: 'transparent', padding: '4px 2px' }}
                  placeholder="搜索集号（如 EP01）、标题、场景或大纲…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                {search && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon btn-sm"
                    onClick={() => setSearch('')}
                    title="清空搜索"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>

              <Filter size={13} color="var(--ink-tertiary)" />
              <AppleSelect
                className="apple-select"
                style={{ width: 170, padding: '5px 8px', fontSize: 12 }}
                value={tierFilter}
                onChange={(val) => setTierFilter(val)}
              >
                <option value="all">全部商业分级</option>
                <option value="hook_free">卡前精雕 (EP01–10)</option>
                <option value="paywall_gate">付费卡点爆破集</option>
                <option value="batch_scale">卡后量产 (1/10成本)</option>
                <option value="premium_cinema">精品电影终章</option>
              </AppleSelect>

              <AppleSelect
                className="apple-select"
                style={{ width: 200, padding: '5px 8px', fontSize: 12 }}
                value={arcFilter}
                onChange={(val) => setArcFilter(val)}
                disabled={arcs.length === 0}
              >
                <option value="all">全部分卷 ({arcs.length} 卷)</option>
                {arcs.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </AppleSelect>

              {hasActiveFilters && (
                <button type="button" className="btn btn-sm btn-ghost" onClick={resetFilters}>
                  重置筛选
                </button>
              )}

              <span className="mono" style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>
                显示 {filtered.length} / {episodes.length} 集
              </span>
            </div>

            {/* Compact Industrial Table */}
            <div className="surface-card" style={{ padding: 0, overflow: 'hidden' }}>
              {filtered.length === 0 ? (
                <div
                  style={{
                    padding: '44px 24px',
                    textAlign: 'center',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 10,
                    color: 'var(--ink-secondary)',
                  }}
                >
                  <Layers size={28} opacity={0.4} />
                  <div style={{ fontWeight: 600, fontSize: 14.5, color: 'var(--ink-primary)' }}>
                    {episodes.length === 0 ? '当前工程尚无剧集记录' : '没有符合筛选条件的剧集'}
                  </div>
                  <div style={{ fontSize: 12.5 }}>
                    {episodes.length === 0
                      ? '点击上方「+ 新建下一集」或「批量规划集数」即可创建干净的剧集骨架。'
                      : '尝试更换关键词或清除分级 / 分卷筛选条件。'}
                  </div>
                  {hasActiveFilters && (
                    <button type="button" className="btn btn-sm" onClick={resetFilters}>
                      清空全部筛选
                    </button>
                  )}
                </div>
              ) : (
                <div style={{ maxHeight: 520, overflowY: 'auto' }}>
                  <table className="apple-table">
                    <thead style={{ position: 'sticky', top: 0, background: 'var(--bg-surface)', zIndex: 3 }}>
                      <tr>
                        <th style={{ width: 78 }}>集号</th>
                        <th>剧集标题 & 核心钩子</th>
                        <th style={{ width: 176 }}>商业分级 / 算力档</th>
                        <th style={{ width: 140 }}>主场景复用</th>
                        <th style={{ width: 132 }}>审片状态</th>
                        <th style={{ width: 76 }}>预算</th>
                        <th style={{ width: 210 }}>进入单集工位</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filtered.map((ep) => {
                        const isActive = ep.id === activeEpisodeId;
                        const locText = (ep.primaryLocation || '').split('·')[0].trim();
                        return (
                          <tr
                            key={ep.id}
                            style={{
                              background: isActive ? 'var(--accent-soft)' : undefined,
                            }}
                          >
                            <td className="mono" style={{ fontWeight: 700 }}>
                              {ep.code}
                              {isActive && (
                                <div style={{ fontSize: 10, color: 'var(--accent)', marginTop: 2 }}>当前打开</div>
                              )}
                            </td>
                            <td>
                              <div style={{ fontWeight: 600 }}>{ep.title}</div>
                              <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)', marginTop: 2 }}>
                                {ep.logline || '（尚未填写本集大纲）'}
                              </div>
                            </td>
                            <td>
                              <AppleSelect
                                className="apple-select"
                                style={{ padding: '4px 7px', fontSize: 11.5 }}
                                value={ep.productionTier || 'hook_free'}
                                onChange={(val) =>
                                  void onUpdateEpisode(ep.id, { productionTier: val })
                                }
                              >
                                {Object.entries(TIER_META).map(([k, v]) => (
                                  <option key={k} value={k}>
                                    {v.label}
                                  </option>
                                ))}
                              </AppleSelect>
                            </td>
                            <td style={{ fontSize: 12, color: locText ? 'var(--ink-secondary)' : 'var(--ink-tertiary)' }}>
                              {locText || '待定场景'}
                            </td>
                            <td>
                              <AppleSelect
                                className="apple-select"
                                style={{ padding: '4px 7px', fontSize: 11.5 }}
                                value={ep.reviewStatus || 'draft'}
                                onChange={(val) =>
                                  void onUpdateEpisode(ep.id, { reviewStatus: val })
                                }
                              >
                                {Object.entries(REVIEW_META).map(([k, label]) => (
                                  <option key={k} value={k}>
                                    {label}
                                  </option>
                                ))}
                              </AppleSelect>
                            </td>
                            <td className="mono" style={{ fontSize: 12 }}>
                              ${Number(ep.estimatedCostUsd ?? 0).toFixed(2)}
                            </td>
                            <td>
                              <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-primary"
                                  onClick={() => void onEnterEpisode(ep.id, 'canvas')}
                                  title="打开该集无限画布"
                                >
                                  <Network size={11} />
                                  画布
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  onClick={() => void onEnterEpisode(ep.id, 'script')}
                                  title="打开该集剧本与拆解"
                                >
                                  <BookOpen size={11} />
                                  剧本
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  onClick={() => void onEnterEpisode(ep.id, 'studio')}
                                  title="打开该集分镜审片台"
                                >
                                  <Clapperboard size={11} />
                                  审片
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        ) : (
          /* Stripboard Routing Hub: 8-Color Scene Production Routing + Cross-Episode Location Aggregation */
          <div className="surface-card" style={{ padding: 0, overflow: 'hidden' }}>
            <div
              style={{
                padding: '14px 16px',
                borderBottom: '1px solid var(--border-hairline)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 10,
                flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <div style={{ fontWeight: 650, fontSize: 14.5, display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                  <GitBranch size={15} color="var(--accent)" />
                  顺场表路由中枢
                </div>
                <div className="segmented">
                  <button
                    type="button"
                    className={`seg-btn ${stripSubView === 'routing' ? 'active' : ''}`}
                    onClick={() => setStripSubView('routing')}
                  >
                    场次分流 &amp; 8色拆解 ({sceneRoutes.length})
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${stripSubView === 'locations' ? 'active' : ''}`}
                    onClick={() => setStripSubView('locations')}
                  >
                    同景跨集聚合 ({stripboard.length})
                  </button>
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                {sceneRoutes.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={handleExportCallSheet}
                    title="导出日通告与顺场分流单 (.md)"
                  >
                    <Download size={12} />
                    导出日通告
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={refreshingStripboard}
                  onClick={() => void handleRefreshStrip()}
                >
                  <RefreshCw size={12} />
                  {refreshingStripboard ? '刷新中…' : '刷新'}
                </button>
              </div>
            </div>

            {routeToast && (
              <div
                style={{
                  padding: '8px 16px',
                  fontSize: 12,
                  background: 'var(--accent-soft)',
                  color: 'var(--ink-primary)',
                  borderBottom: '1px solid var(--border-hairline)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <span>{routeToast}</span>
                <button
                  type="button"
                  className="btn btn-ghost btn-icon"
                  style={{ width: 20, height: 20 }}
                  onClick={() => setRouteToast(null)}
                >
                  <X size={12} />
                </button>
              </div>
            )}

            {stripSubView === 'routing' ? (
              sceneRoutes.length === 0 ? (
                <div
                  style={{
                    padding: '44px 24px',
                    textAlign: 'center',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 12,
                    color: 'var(--ink-secondary)',
                  }}
                >
                  <div
                    style={{
                      width: 44,
                      height: 44,
                      borderRadius: 12,
                      background: 'var(--accent-soft)',
                      color: 'var(--accent)',
                      display: 'grid',
                      placeItems: 'center',
                    }}
                  >
                    <GitBranch size={20} />
                  </div>
                  <div style={{ fontWeight: 600, fontSize: 14.5, color: 'var(--ink-primary)' }}>
                    尚未拆出可分流的场次
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                    {activeEpisodeId && (
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() => void onEnterEpisode(activeEpisodeId, 'script')}
                      >
                        <BookOpen size={12} />
                        前往剧本切分场次
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={refreshingStripboard}
                      onClick={() => void handleRefreshStrip()}
                    >
                      <RefreshCw size={12} />
                      重新扫描
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {/* 5-Route Filter & Telemetry Strip */}
                  <div
                    style={{
                      padding: '10px 16px',
                      borderBottom: '1px solid var(--border-hairline)',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      flexWrap: 'wrap',
                      background: 'var(--bg-surface-2)',
                    }}
                  >
                    <button
                      type="button"
                      className={`take-chip ${routeFilter === 'all' ? 'active' : ''}`}
                      onClick={() => setRouteFilter('all')}
                    >
                      全部 ({sceneRoutes.length})
                    </button>
                    {(Object.keys(ROUTE_META) as SceneProductionRoute[]).map((modeKey) => {
                      const meta = ROUTE_META[modeKey];
                      const cnt = routeCounts[modeKey] || 0;
                      const active = routeFilter === modeKey;
                      return (
                        <button
                          key={modeKey}
                          type="button"
                          className={`take-chip ${active ? 'active' : ''}`}
                          style={
                            active
                              ? undefined
                              : { borderColor: cnt > 0 ? meta.bg : undefined }
                          }
                          onClick={() => setRouteFilter(modeKey)}
                        >
                          <span
                            style={{
                              display: 'inline-block',
                              width: 6,
                              height: 6,
                              borderRadius: '50%',
                              background: meta.color,
                              marginRight: 5,
                            }}
                          />
                          {meta.label} ({cnt})
                        </button>
                      );
                    })}
                  </div>

                  <div style={{ overflowX: 'auto' }}>
                    <table className="apple-table">
                      <thead>
                        <tr>
                          <th style={{ width: 118 }}>集 / 场次</th>
                          <th style={{ width: 190 }}>场景与内外日夜</th>
                          <th>8 色制片要素拆解</th>
                          <th style={{ width: 156 }}>制作路由分流</th>
                          <th style={{ width: 92 }}>镜头 / 时长</th>
                          <th style={{ width: 122 }}>直达工坊</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredRoutes.map((row) => {
                          const meta = ROUTE_META[row.productionMode] || ROUTE_META.pure_ai;
                          return (
                            <tr key={`${row.episodeId}-${row.sceneId}`}>
                              <td className="mono" style={{ whiteSpace: 'nowrap' }}>
                                <div style={{ fontWeight: 700 }}>
                                  {row.episodeCode} · {row.sceneCode}
                                </div>
                                {row.scriptDirty && (
                                  <span
                                    style={{
                                      display: 'inline-block',
                                      marginTop: 3,
                                      fontSize: 10,
                                      padding: '1px 6px',
                                      borderRadius: 4,
                                      background: 'rgba(245, 158, 11, 0.16)',
                                      color: '#f59e0b',
                                      fontWeight: 600,
                                    }}
                                  >
                                    飞页修订
                                  </span>
                                )}
                              </td>
                              <td>
                                <div style={{ fontWeight: 600 }}>{row.location}</div>
                                <div style={{ fontSize: 11, color: 'var(--ink-tertiary)' }}>
                                  {[row.intExt, row.timeOfDay].filter(Boolean).join(' / ') || '—'}
                                </div>
                              </td>
                              <td>
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                                  {EIGHT_COLOR_SPEC.map(({ key, label, color }) => {
                                    const items = row.elements8[key] || [];
                                    if (items.length === 0) return null;
                                    return (
                                      <span
                                        key={key}
                                        style={{
                                          display: 'inline-flex',
                                          alignItems: 'center',
                                          gap: 4,
                                          fontSize: 11,
                                          padding: '2px 7px',
                                          borderRadius: 6,
                                          background: 'var(--bg-subtle)',
                                          border: '1px solid var(--border-hairline)',
                                          color: 'var(--ink-secondary)',
                                        }}
                                        title={`${label}：${items.join('、')}`}
                                      >
                                        <span
                                          style={{
                                            width: 6,
                                            height: 6,
                                            borderRadius: '50%',
                                            background: color,
                                            flexShrink: 0,
                                          }}
                                        />
                                        <strong style={{ color: 'var(--ink-primary)', fontWeight: 600 }}>
                                          {label}
                                        </strong>
                                        <span>
                                          {items.slice(0, 2).join('、')}
                                          {items.length > 2 ? `+${items.length - 2}` : ''}
                                        </span>
                                      </span>
                                    );
                                  })}
                                  {EIGHT_COLOR_SPEC.every(({ key }) => (row.elements8[key] || []).length === 0) && (
                                    <span style={{ fontSize: 11.5, color: 'var(--ink-tertiary)' }}>—</span>
                                  )}
                                </div>
                              </td>
                              <td>
                                <select
                                  className="apple-select"
                                  aria-label={`${row.sceneCode} 制作路由`}
                                  disabled={routingSceneId === row.sceneId}
                                  value={row.productionMode}
                                  style={{
                                    height: 28,
                                    fontSize: 11.5,
                                    padding: '0 8px',
                                    borderColor: meta.bg,
                                    color: meta.color,
                                    fontWeight: 600,
                                  }}
                                  onChange={(e) =>
                                    void handleChangeSceneRoute(
                                      row.sceneId,
                                      e.target.value as SceneProductionRoute
                                    )
                                  }
                                >
                                  {(Object.keys(ROUTE_META) as SceneProductionRoute[]).map((m) => (
                                    <option key={m} value={m}>
                                      {ROUTE_META[m].label}
                                    </option>
                                  ))}
                                </select>
                              </td>
                              <td className="mono" style={{ fontSize: 11.5, whiteSpace: 'nowrap' }}>
                                <div>{row.shotCount} 镜</div>
                                <div style={{ fontSize: 10.5, color: 'var(--ink-tertiary)' }}>
                                  {row.totalDurationSec}s
                                  {row.lockedShotCount > 0 ? ` · 锁${row.lockedShotCount}` : ''}
                                </div>
                              </td>
                              <td>
                                <div style={{ display: 'flex', gap: 4 }}>
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    style={{ height: 26, padding: '0 8px', fontSize: 11 }}
                                    onClick={() => void onEnterEpisode(row.episodeId, 'studio')}
                                  >
                                    分镜
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-ghost"
                                    style={{ height: 26, padding: '0 8px', fontSize: 11 }}
                                    onClick={() => void onEnterEpisode(row.episodeId, 'canvas')}
                                  >
                                    画布
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </>
              )
            ) : stripboard.length === 0 ? (
              <div
                style={{
                  padding: '44px 24px',
                  textAlign: 'center',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 12,
                  color: 'var(--ink-secondary)',
                }}
              >
                <div
                  style={{
                    width: 48,
                    height: 48,
                    borderRadius: 14,
                    background: 'var(--accent-soft)',
                    color: 'var(--accent)',
                    display: 'grid',
                    placeItems: 'center',
                  }}
                >
                  <MapPin size={22} />
                </div>
                <div style={{ fontWeight: 600, fontSize: 15, color: 'var(--ink-primary)' }}>
                  顺场表暂无可聚合的场景记录
                </div>
                <div style={{ fontSize: 12.5, maxWidth: 440, lineHeight: 1.6 }}>
                  当各集剧本包含标准场头（如「场1 · 内/夜 · 咖啡馆」）并完成场次拆解后，系统会自动按场景与光效跨集统计复用次数。
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                  {activeEpisodeId && (
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={() => void onEnterEpisode(activeEpisodeId, 'script')}
                    >
                      <BookOpen size={12} />
                      前往当前集编写剧本
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={refreshingStripboard}
                    onClick={() => void handleRefreshStrip()}
                  >
                    <RefreshCw size={12} />
                    重新扫描聚合
                  </button>
                </div>
              </div>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table className="apple-table">
                  <thead>
                    <tr>
                      <th>场景与光效（Location & Lighting）</th>
                      <th>累计场次</th>
                      <th>跨越集数（复用覆盖）</th>
                      <th>高频出场角色</th>
                      <th>核心复用道具</th>
                      <th>卡前优先级</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stripboard.map((row) => (
                      <tr key={row.location}>
                        <td style={{ fontWeight: 700 }}>{row.location}</td>
                        <td className="mono" style={{ fontWeight: 700, color: 'var(--accent)' }}>
                          {row.sceneCount} 场
                        </td>
                        <td>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                            {row.episodes.slice(0, 8).map((code) => (
                              <span key={code} className="runtime-pill mono">
                                {code}
                              </span>
                            ))}
                            {row.episodes.length > 8 && (
                              <span className="runtime-pill mono">+{row.episodes.length - 8} 集</span>
                            )}
                          </div>
                        </td>
                        <td>{row.cast.join('、') || '—'}</td>
                        <td style={{ color: 'var(--ink-secondary)' }}>{row.props.join('、') || '—'}</td>
                        <td>
                          {row.hasPaywallHook ? (
                            <span className="own-pill own-locked">
                              <CheckCircle2 size={11} />
                              含卡前精雕 · 优先锁 3D 景
                            </span>
                          ) : (
                            <span className="own-pill own-agent_draft">批量复用场景</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Confirm Bulk Expand Modal */}
      {pendingExpandTarget !== null && (
        <div
          className="modal-backdrop"
          onClick={() => {
            if (!generating) setPendingExpandTarget(null);
          }}
        >
          <div
            className="surface-card"
            style={{
              width: 460,
              maxWidth: '94vw',
              maxHeight: '86vh',
              display: 'flex',
              flexDirection: 'column',
              gap: 14,
              padding: 20,
              boxShadow: 'var(--shadow-float)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <div style={{ fontWeight: 700, fontSize: 15.5, display: 'flex', alignItems: 'center', gap: 8 }}>
                <Sparkles size={16} color="var(--accent)" />
                确认扩建至 {pendingExpandTarget} 集骨架
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-icon btn-sm"
                disabled={generating}
                onClick={() => setPendingExpandTarget(null)}
                aria-label="关闭弹窗"
              >
                <X size={14} />
              </button>
            </div>
            <div style={{ fontSize: 13, color: 'var(--ink-secondary)', lineHeight: 1.6, overflowY: 'auto' }}>
              当前已有 <strong className="mono">{episodes.length}</strong> 集，确认后将补齐至{' '}
              <strong className="mono">{pendingExpandTarget}</strong> 集：
              <ul style={{ margin: '8px 0 0', paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 4 }}>
                <li>已有剧集的剧本、分镜与画布内容将完整保留，不会被覆盖。</li>
                <li>新建集数会自动分配商业分级（卡前精雕 / 付费卡点 / 卡后量产 / 终章）。</li>
                <li>空白工程下新增集数为干净骨架，不会灌入示例假剧情。</li>
              </ul>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, paddingTop: 6, borderTop: '1px solid var(--border-hairline)' }}>
              <button
                type="button"
                className="btn"
                disabled={generating}
                onClick={() => setPendingExpandTarget(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={generating}
                onClick={() => void handleExpandConfirmed(pendingExpandTarget)}
              >
                <Sparkles size={13} />
                {generating ? '正在扩建…' : `确认扩建至 ${pendingExpandTarget} 集`}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
