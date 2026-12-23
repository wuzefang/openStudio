import React from 'react';
import { Code2, Film, Scissors } from 'lucide-react';
import { ReviewStudio } from './ReviewStudio';
import { TimelineEditor } from './TimelineEditor';

export type ReviewSubTab = 'review' | 'timeline';

export interface ReviewEditHubProps {
  activeSubTab: ReviewSubTab;
  onChangeSubTab: (tab: ReviewSubTab) => void;
  openReviewCount: number;
  shotCount: number;
  onOpenCodeMotion?: () => void;
  reviewProps: Omit<React.ComponentProps<typeof ReviewStudio>, 'onOpenTimeline'> & {
    onOpenTimeline?: () => void;
  };
  timelineProps: React.ComponentProps<typeof TimelineEditor>;
}

export const ReviewEditHub: React.FC<ReviewEditHubProps> = ({
  activeSubTab,
  onChangeSubTab,
  openReviewCount,
  shotCount,
  onOpenCodeMotion,
  reviewProps,
  timelineProps,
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
        aria-label="审片与精剪切换"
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
            aria-selected={activeSubTab === 'review'}
            data-testid="review-subtab-review"
            className={`seg-btn ${activeSubTab === 'review' ? 'active' : ''}`}
            onClick={() => onChangeSubTab('review')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '4px 10px',
            }}
          >
            <Film size={13} />
            <span>审片预演</span>
            {openReviewCount > 0 && (
              <span
                className="mono"
                title={`${openReviewCount} 条待处理审片批注`}
                style={{
                  fontSize: 10.5,
                  fontWeight: 600,
                  lineHeight: '16px',
                  padding: '0 6px',
                  borderRadius: 99,
                  background: 'var(--status-locked-bg)',
                  color: 'var(--status-locked)',
                }}
              >
                {openReviewCount}
              </span>
            )}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeSubTab === 'timeline'}
            data-testid="review-subtab-timeline"
            className={`seg-btn ${activeSubTab === 'timeline' ? 'active' : ''}`}
            onClick={() => onChangeSubTab('timeline')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '4px 10px',
            }}
          >
            <Scissors size={13} />
            <span>时间线精剪</span>
            <span
              className="mono"
              style={{
                fontSize: 10.5,
                lineHeight: '16px',
                padding: '0 5px',
                borderRadius: 99,
                background: activeSubTab === 'timeline' ? 'var(--bg-subtle)' : 'transparent',
                color: activeSubTab === 'timeline' ? 'var(--ink-secondary)' : 'var(--ink-tertiary)',
              }}
            >
              {shotCount}
            </span>
          </button>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            minWidth: 0,
            flexShrink: 0,
          }}
        >
          <span
            style={{
              fontSize: 11.5,
              color: 'var(--ink-tertiary)',
              whiteSpace: 'nowrap',
            }}
          >
            快速预演审片 · 5轨时间线精剪导出
          </span>

          {onOpenCodeMotion && activeSubTab === 'timeline' && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              data-testid="review-open-codemotion"
              onClick={onOpenCodeMotion}
              title="Code-to-Video 零幻觉代码动效字卡 · 本地 FFmpeg 渲染 MP4 ($0)"
              style={{
                border: '1px solid var(--border-hairline)',
                background: 'var(--bg-surface)',
                color: 'var(--ink-secondary)',
                height: 26,
                padding: '0 9px',
                borderRadius: 7,
                fontSize: 11.5,
              }}
            >
              <Code2 size={13} />
              <span>代码动效字卡</span>
              <span
                className="mono"
                style={{
                  fontSize: 10.5,
                  color: 'var(--status-edited)',
                  fontWeight: 600,
                }}
              >
                $0
              </span>
            </button>
          )}
        </div>
      </div>

      <div
        className="studio-subview-body"
        style={{
          flex: 1,
          minHeight: 0,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        {activeSubTab === 'review' ? (
          <ReviewStudio
            {...reviewProps}
            onOpenCodeMotion={reviewProps.onOpenCodeMotion ?? onOpenCodeMotion}
            onOpenTimeline={() => onChangeSubTab('timeline')}
          />
        ) : (
          <TimelineEditor {...timelineProps} />
        )}
      </div>
    </div>
  );
};
