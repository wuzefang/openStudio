import React from 'react';
import { ArrowRight, BookOpen, Layers, Wand2 } from 'lucide-react';
import { AdaptationLabView } from './AdaptationLab';
import { SeriesMatrixView } from './SeriesMatrix';
import { ScriptView } from './WorkspaceViews';

export type ScriptSubTab = 'script' | 'matrix' | 'adapt';

export interface ScriptRoomProps {
  activeSubTab: ScriptSubTab;
  onChangeSubTab: (tab: ScriptSubTab) => void;
  isEpisodicLens?: boolean;
  sceneCount: number;
  episodeCount: number;
  adaptationCount: number;
  onNextStage?: () => void;
  scriptProps: React.ComponentProps<typeof ScriptView>;
  matrixProps: React.ComponentProps<typeof SeriesMatrixView>;
  adaptProps: React.ComponentProps<typeof AdaptationLabView>;
}

export const ScriptRoom: React.FC<ScriptRoomProps> = ({
  activeSubTab,
  onChangeSubTab,
  isEpisodicLens = true,
  sceneCount,
  episodeCount,
  adaptationCount,
  onNextStage,
  scriptProps,
  matrixProps,
  adaptProps,
}) => {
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
        aria-label="剧本工作区导航"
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
        <div className="segmented" style={{ flexShrink: 0 }}>
          <button
            type="button"
            role="tab"
            aria-selected={activeSubTab === 'script'}
            data-testid="script-subtab-script"
            className={`seg-btn ${activeSubTab === 'script' ? 'active' : ''}`}
            onClick={() => onChangeSubTab('script')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '4px 10px',
            }}
          >
            <BookOpen size={13} />
            <span>剧本正文</span>
            {sceneCount > 0 && (
              <span
                className="mono"
                style={{
                  fontSize: 10.5,
                  lineHeight: '16px',
                  padding: '0 5px',
                  borderRadius: 99,
                  background: activeSubTab === 'script' ? 'var(--bg-subtle)' : 'transparent',
                  color: activeSubTab === 'script' ? 'var(--ink-secondary)' : 'var(--ink-tertiary)',
                }}
              >
                {sceneCount} 场
              </span>
            )}
          </button>

          {isEpisodicLens && (
            <button
              type="button"
              role="tab"
              aria-selected={activeSubTab === 'matrix'}
              data-testid="script-subtab-matrix"
              className={`seg-btn ${activeSubTab === 'matrix' ? 'active' : ''}`}
              onClick={() => onChangeSubTab('matrix')}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '4px 10px',
              }}
            >
              <Layers size={13} />
              <span>分集与顺场表</span>
              <span
                className="mono"
                style={{
                  fontSize: 10.5,
                  lineHeight: '16px',
                  padding: '0 5px',
                  borderRadius: 99,
                  background: activeSubTab === 'matrix' ? 'var(--bg-subtle)' : 'transparent',
                  color: activeSubTab === 'matrix' ? 'var(--ink-secondary)' : 'var(--ink-tertiary)',
                }}
              >
                {episodeCount} 集
              </span>
            </button>
          )}

          <button
            type="button"
            role="tab"
            aria-selected={activeSubTab === 'adapt'}
            data-testid="script-subtab-adapt"
            className={`seg-btn ${activeSubTab === 'adapt' ? 'active' : ''}`}
            onClick={() => onChangeSubTab('adapt')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '4px 10px',
            }}
          >
            <Wand2 size={13} />
            <span>参考视频扒片</span>
            {adaptationCount > 0 && (
              <span
                className="mono"
                style={{
                  fontSize: 10.5,
                  lineHeight: '16px',
                  padding: '0 5px',
                  borderRadius: 99,
                  background: activeSubTab === 'adapt' ? 'var(--bg-subtle)' : 'transparent',
                  color: activeSubTab === 'adapt' ? 'var(--ink-secondary)' : 'var(--ink-tertiary)',
                }}
              >
                {adaptationCount}
              </span>
            )}
          </button>
        </div>

        {onNextStage && (
          <button
            type="button"
            className="os-next-cta"
            data-testid="script-next-stage"
            onClick={onNextStage}
          >
            <span>下一步：提取资产</span>
            <ArrowRight size={13} />
          </button>
        )}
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
        {activeSubTab === 'script' && <ScriptView {...scriptProps} />}
        {activeSubTab === 'matrix' && <SeriesMatrixView {...matrixProps} />}
        {activeSubTab === 'adapt' && <AdaptationLabView {...adaptProps} />}
      </div>
    </div>
  );
};
