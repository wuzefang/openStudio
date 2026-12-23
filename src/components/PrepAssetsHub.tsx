import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  Compass,
  Layers,
  Plus,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import { AdaptationLabView } from './AdaptationLab';
import { DevelopmentBibleView } from './DevelopmentBible';
import { SeriesMatrixView } from './SeriesMatrix';
import { AssetsView, ScriptView } from './WorkspaceViews';

export type PrepSubTab = 'assets' | 'script' | 'bible' | 'matrix' | 'adapt';

export interface PrepAssetsHubProps {
  activeSubTab: PrepSubTab;
  onChangeSubTab: (tab: PrepSubTab) => void;
  isEpisodicLens: boolean;
  assetCount: number;
  sceneCount: number;
  beatCount: number;
  episodeCount: number;
  adaptationCount: number;
  assetsProps: React.ComponentProps<typeof AssetsView>;
  scriptProps: React.ComponentProps<typeof ScriptView>;
  bibleProps: React.ComponentProps<typeof DevelopmentBibleView>;
  matrixProps: React.ComponentProps<typeof SeriesMatrixView>;
  adaptProps: React.ComponentProps<typeof AdaptationLabView>;
}

interface SubTabItem {
  id: PrepSubTab;
  label: string;
  count: number;
  icon: React.ReactNode;
}

const EXTRA_EPISODIC_TABS: ReadonlySet<PrepSubTab> = new Set(['matrix', 'bible']);

export const PrepAssetsHub: React.FC<PrepAssetsHubProps> = ({
  activeSubTab,
  onChangeSubTab,
  isEpisodicLens,
  assetCount,
  sceneCount,
  beatCount,
  episodeCount,
  adaptationCount,
  assetsProps,
  scriptProps,
  bibleProps,
  matrixProps,
  adaptProps,
}) => {
  const [showMatrixTabs, setShowMatrixTabs] = useState(false);

  const isExtraEpisodicActive = EXTRA_EPISODIC_TABS.has(activeSubTab);
  const matrixVisible = isEpisodicLens || showMatrixTabs || isExtraEpisodicActive;

  const tabs = useMemo<SubTabItem[]>(() => {
    const scriptTab: SubTabItem = {
      id: 'script',
      label: '剧本与流程',
      count: sceneCount,
      icon: <BookOpen size={13} />,
    };
    const assetsTab: SubTabItem = {
      id: 'assets',
      label: '资产与媒体池',
      count: assetCount,
      icon: <Users size={13} />,
    };
    const matrixTab: SubTabItem = {
      id: 'matrix',
      label: '分集与顺场表',
      count: episodeCount,
      icon: <Layers size={13} />,
    };
    const adaptTab: SubTabItem = {
      id: 'adapt',
      label: '扒片参考',
      count: adaptationCount,
      icon: <Wand2 size={13} />,
    };

    if (isEpisodicLens) {
      return [scriptTab, assetsTab, matrixTab, adaptTab];
    }

    if (matrixVisible) {
      return [assetsTab, scriptTab, matrixTab, adaptTab];
    }

    return [assetsTab, scriptTab, adaptTab];
  }, [assetCount, sceneCount, episodeCount, adaptationCount, isEpisodicLens, matrixVisible]);

  return (
    <div
      className="studio-hub-shell"
      style={{
        flex: 1,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
      }}
    >
      <div
        className="studio-subbar"
        role="tablist"
        aria-label="资产与前期筹备导航"
        style={{
          height: 42,
          padding: '0 16px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          borderBottom: '1px solid var(--border-hairline)',
          background: 'var(--bg-surface-2)',
          flexShrink: 0,
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            minWidth: 0,
            overflowX: 'auto',
          }}
        >
          <div className="segmented" style={{ flexShrink: 0 }}>
            {tabs.map((tab) => {
              const active = activeSubTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`prep-subtab-${tab.id}`}
                  className={`seg-btn ${active ? 'active' : ''}`}
                  onClick={() => onChangeSubTab(tab.id)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '4px 10px',
                  }}
                >
                  {tab.icon}
                  <span>{tab.label}</span>
                  <span
                    className="mono"
                    style={{
                      fontSize: 10.5,
                      lineHeight: '16px',
                      padding: '0 5px',
                      borderRadius: 99,
                      background: active ? 'var(--bg-subtle)' : 'transparent',
                      color: active ? 'var(--ink-secondary)' : 'var(--ink-tertiary)',
                    }}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          {!isEpisodicLens && !matrixVisible && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              data-testid="prep-expand-episodic"
              onClick={() => setShowMatrixTabs(true)}
              style={{
                borderRadius: 99,
                border: '1px dashed var(--border-strong)',
                color: 'var(--ink-tertiary)',
                fontSize: 11.5,
                padding: '0 10px',
                height: 26,
                flexShrink: 0,
              }}
            >
              <Plus size={12} />
              <span>分集与顺场表</span>
            </button>
          )}

          {matrixVisible && (
            <button
              type="button"
              role="tab"
              aria-selected={activeSubTab === 'bible'}
              data-testid="prep-subtab-bible"
              className="btn btn-ghost btn-sm"
              onClick={() => onChangeSubTab('bible')}
              title="查看或编辑完整独立版策划圣经"
              style={{
                borderRadius: 99,
                border:
                  activeSubTab === 'bible'
                    ? '1px solid var(--accent)'
                    : '1px solid var(--border-hairline)',
                background: activeSubTab === 'bible' ? 'var(--accent-soft)' : 'transparent',
                color: activeSubTab === 'bible' ? 'var(--accent)' : 'var(--ink-tertiary)',
                fontSize: 11.5,
                padding: '0 10px',
                height: 26,
                flexShrink: 0,
              }}
            >
              <Compass size={12} />
              <span>策划圣经</span>
              {beatCount > 0 && (
                <span className="mono" style={{ fontSize: 10.5, opacity: 0.85 }}>
                  {beatCount}
                </span>
              )}
            </button>
          )}

          {!isEpisodicLens && showMatrixTabs && !isExtraEpisodicActive && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              data-testid="prep-collapse-episodic"
              onClick={() => setShowMatrixTabs(false)}
              title="收起分集与顺场表标签"
              style={{
                borderRadius: 99,
                color: 'var(--ink-tertiary)',
                fontSize: 11,
                padding: '0 8px',
                height: 24,
                flexShrink: 0,
              }}
            >
              <X size={11} />
              <span>收起</span>
            </button>
          )}
        </div>
      </div>

      <div
        className="studio-subview-body"
        style={{
          flex: 1,
          minHeight: 0,
          overflow: 'auto',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        {activeSubTab === 'assets' && <AssetsView {...assetsProps} />}
        {activeSubTab === 'script' && <ScriptView {...scriptProps} />}
        {activeSubTab === 'bible' && <DevelopmentBibleView {...bibleProps} />}
        {activeSubTab === 'matrix' && <SeriesMatrixView {...matrixProps} />}
        {activeSubTab === 'adapt' && <AdaptationLabView {...adaptProps} />}
      </div>
    </div>
  );
};
