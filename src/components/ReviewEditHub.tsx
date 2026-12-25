import React, { useEffect, useState } from 'react';
import { Code2, Film, Radio, Scissors } from 'lucide-react';
import { LanReviewPanel } from './LanReviewPanel';
import { ReviewStudio } from './ReviewStudio';
import { TimelineEditor } from './TimelineEditor';
import { useI18n } from '../i18n';
import type { WorkspaceState } from '../types';

export type ReviewSubTab = 'review' | 'timeline';

export interface ReviewEditHubProps {
  activeSubTab: ReviewSubTab;
  onChangeSubTab: (tab: ReviewSubTab) => void;
  openReviewCount: number;
  shotCount: number;
  onOpenCodeMotion?: () => void;
  onWorkspaceUpdated?: (next: WorkspaceState) => void;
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
  onWorkspaceUpdated,
  reviewProps,
  timelineProps,
}) => {
  const { t } = useI18n();
  const [lanReviewOpen, setLanReviewOpen] = useState(false);

  useEffect(() => {
    setLanReviewOpen(false);
  }, [activeSubTab]);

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
            aria-selected={!lanReviewOpen && activeSubTab === 'review'}
            data-testid="review-subtab-review"
            className={`seg-btn ${!lanReviewOpen && activeSubTab === 'review' ? 'active' : ''}`}
            onClick={() => {
              setLanReviewOpen(false);
              onChangeSubTab('review');
            }}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '4px 10px',
            }}
          >
            <Film size={13} />
            <span>{t('审片预演', 'Dailies Review')}</span>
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
            aria-selected={lanReviewOpen}
            data-testid="review-subtab-lan"
            className={`seg-btn ${lanReviewOpen ? 'active' : ''}`}
            onClick={() => setLanReviewOpen(true)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '4px 10px',
            }}
          >
            <Radio size={13} />
            <span>{t('局域网帧级审片 (LAN)', 'LAN Frame Review')}</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={!lanReviewOpen && activeSubTab === 'timeline'}
            data-testid="review-subtab-timeline"
            className={`seg-btn ${!lanReviewOpen && activeSubTab === 'timeline' ? 'active' : ''}`}
            onClick={() => {
              setLanReviewOpen(false);
              onChangeSubTab('timeline');
            }}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '4px 10px',
            }}
          >
            <Scissors size={13} />
            <span>{t('时间线精剪', 'Timeline')}</span>
            <span
              className="mono"
              style={{
                fontSize: 10.5,
                lineHeight: '16px',
                padding: '0 5px',
                borderRadius: 99,
                background: !lanReviewOpen && activeSubTab === 'timeline' ? 'var(--bg-subtle)' : 'transparent',
                color: !lanReviewOpen && activeSubTab === 'timeline' ? 'var(--ink-secondary)' : 'var(--ink-tertiary)',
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
          {onOpenCodeMotion && !lanReviewOpen && activeSubTab === 'timeline' && (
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
              <span>{t('代码动效字卡', 'Code Motion')}</span>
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
        {lanReviewOpen ? (
          <LanReviewPanel
            episodeId={reviewProps.episode?.id || ''}
            shots={reviewProps.episode?.shots || []}
            onWorkspaceUpdated={onWorkspaceUpdated}
          />
        ) : activeSubTab === 'review' ? (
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
