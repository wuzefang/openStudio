import React, { useEffect, useState } from 'react';
import { ArrowRight, FolderOpen, Palette, Users } from 'lucide-react';
import { ConceptLookdevPanel } from './ConceptLookdevPanel';
import { MediaPoolPanel, type MediaPoolPanelProps } from './MediaPoolPanel';
import { AssetsView } from './WorkspaceViews';
import { useI18n } from '../i18n';
import type { AssetCard, WorkspaceState } from '../types';

export type AssetsSubTab = 'assets' | 'media';

export interface AssetsRoomProps {
  activeSubTab: AssetsSubTab;
  onChangeSubTab: (tab: AssetsSubTab) => void;
  assetCount: number;
  mediaCount: number;
  onNextStage?: () => void;
  onWorkspaceUpdated?: (next: WorkspaceState) => void;
  assetsProps: React.ComponentProps<typeof AssetsView>;
  mediaPoolProps: Omit<MediaPoolPanelProps, 'mode'>;
  sharedAssets?: AssetCard[];
  onPromoteToShared?: (assetId: string) => Promise<void>;
  onUseSharedAsset?: (sharedId: string, mode: 'reference' | 'fork') => Promise<void>;
  onDeleteSharedAsset?: (sharedId: string) => Promise<void>;
  onCreateSharedAsset?: (asset: Partial<AssetCard>) => Promise<void>;
}

export const AssetsRoom: React.FC<AssetsRoomProps> = ({
  activeSubTab,
  onChangeSubTab,
  assetCount,
  mediaCount,
  onNextStage,
  onWorkspaceUpdated,
  assetsProps,
  mediaPoolProps,
  sharedAssets,
  onPromoteToShared,
  onUseSharedAsset,
  onDeleteSharedAsset,
  onCreateSharedAsset,
}) => {
  const { t } = useI18n();
  const [conceptOpen, setConceptOpen] = useState(false);

  useEffect(() => {
    setConceptOpen(false);
  }, [activeSubTab]);

  const mergedAssetsProps: React.ComponentProps<typeof AssetsView> = {
    ...assetsProps,
    sharedAssets: sharedAssets ?? assetsProps.sharedAssets,
    onPromoteToShared: onPromoteToShared ?? assetsProps.onPromoteToShared,
    onUseSharedAsset: onUseSharedAsset ?? assetsProps.onUseSharedAsset,
    onDeleteSharedAsset: onDeleteSharedAsset ?? assetsProps.onDeleteSharedAsset,
    onCreateSharedAsset: onCreateSharedAsset ?? assetsProps.onCreateSharedAsset,
    onWorkspaceUpdated: onWorkspaceUpdated ?? assetsProps.onWorkspaceUpdated,
    onNextStage: onNextStage ?? assetsProps.onNextStage,
    mediaPool: undefined,
  };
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
        aria-label="资产与本地素材导航"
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
            aria-selected={!conceptOpen && activeSubTab === 'assets'}
            data-testid="assets-subtab-assets"
            className={`seg-btn ${!conceptOpen && activeSubTab === 'assets' ? 'active' : ''}`}
            onClick={() => {
              setConceptOpen(false);
              onChangeSubTab('assets');
            }}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '4px 10px',
            }}
          >
            <Users size={13} />
            <span>{t('角色 · 场景 · 道具', 'Cast · Sets · Props')}</span>
            <span
              className="mono"
              style={{
                fontSize: 10.5,
                lineHeight: '16px',
                padding: '0 5px',
                borderRadius: 99,
                background: !conceptOpen && activeSubTab === 'assets' ? 'var(--bg-subtle)' : 'transparent',
                color: !conceptOpen && activeSubTab === 'assets' ? 'var(--ink-secondary)' : 'var(--ink-tertiary)',
              }}
            >
              {assetCount}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={conceptOpen}
            data-testid="assets-subtab-concept"
            className={`seg-btn ${conceptOpen ? 'active' : ''}`}
            onClick={() => setConceptOpen(true)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '4px 10px',
            }}
          >
            <Palette size={13} />
            <span>{t('概念美术 & 顺场通告', 'Concept · Lookdev · Stripboard')}</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={!conceptOpen && activeSubTab === 'media'}
            data-testid="assets-subtab-media"
            className={`seg-btn ${!conceptOpen && activeSubTab === 'media' ? 'active' : ''}`}
            onClick={() => {
              setConceptOpen(false);
              onChangeSubTab('media');
            }}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '4px 10px',
            }}
          >
            <FolderOpen size={13} />
            <span>{t('本地素材', 'Media Pool')}</span>
            <span
              className="mono"
              style={{
                fontSize: 10.5,
                lineHeight: '16px',
                padding: '0 5px',
                borderRadius: 99,
                background: !conceptOpen && activeSubTab === 'media' ? 'var(--bg-subtle)' : 'transparent',
                color: !conceptOpen && activeSubTab === 'media' ? 'var(--ink-secondary)' : 'var(--ink-tertiary)',
              }}
            >
              {mediaCount}
            </span>
          </button>
        </div>

        {onNextStage && (
          <button
            type="button"
            className="os-next-cta"
            data-testid="assets-next-stage"
            onClick={onNextStage}
          >
            <span>{t('下一步：拆解分镜', 'Next: Storyboard')}</span>
            <ArrowRight size={13} />
          </button>
        )}
      </div>

      <div
        className="studio-subview-body"
        style={{
          flex: 1,
          minHeight: 0,
          overflow: !conceptOpen && activeSubTab === 'media' ? 'hidden' : 'auto',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        {conceptOpen ? (
          <ConceptLookdevPanel onWorkspaceUpdated={onWorkspaceUpdated} />
        ) : activeSubTab === 'assets' ? (
          <AssetsView {...mergedAssetsProps} />
        ) : (
          <MediaPoolPanel mode="full" {...mediaPoolProps} />
        )}
      </div>
    </div>
  );
};
