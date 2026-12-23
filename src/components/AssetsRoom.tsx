import React from 'react';
import { ArrowRight, FolderOpen, Users } from 'lucide-react';
import { MediaPoolPanel, type MediaPoolPanelProps } from './MediaPoolPanel';
import { AssetsView } from './WorkspaceViews';
import type { AssetCard } from '../types';

export type AssetsSubTab = 'assets' | 'media';

export interface AssetsRoomProps {
  activeSubTab: AssetsSubTab;
  onChangeSubTab: (tab: AssetsSubTab) => void;
  assetCount: number;
  mediaCount: number;
  onNextStage?: () => void;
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
  assetsProps,
  mediaPoolProps,
  sharedAssets,
  onPromoteToShared,
  onUseSharedAsset,
  onDeleteSharedAsset,
  onCreateSharedAsset,
}) => {
  const mergedAssetsProps: React.ComponentProps<typeof AssetsView> = {
    ...assetsProps,
    sharedAssets: sharedAssets ?? assetsProps.sharedAssets,
    onPromoteToShared: onPromoteToShared ?? assetsProps.onPromoteToShared,
    onUseSharedAsset: onUseSharedAsset ?? assetsProps.onUseSharedAsset,
    onDeleteSharedAsset: onDeleteSharedAsset ?? assetsProps.onDeleteSharedAsset,
    onCreateSharedAsset: onCreateSharedAsset ?? assetsProps.onCreateSharedAsset,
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
            aria-selected={activeSubTab === 'assets'}
            data-testid="assets-subtab-assets"
            className={`seg-btn ${activeSubTab === 'assets' ? 'active' : ''}`}
            onClick={() => onChangeSubTab('assets')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '4px 10px',
            }}
          >
            <Users size={13} />
            <span>角色 · 场景 · 道具</span>
            <span
              className="mono"
              style={{
                fontSize: 10.5,
                lineHeight: '16px',
                padding: '0 5px',
                borderRadius: 99,
                background: activeSubTab === 'assets' ? 'var(--bg-subtle)' : 'transparent',
                color: activeSubTab === 'assets' ? 'var(--ink-secondary)' : 'var(--ink-tertiary)',
              }}
            >
              {assetCount}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeSubTab === 'media'}
            data-testid="assets-subtab-media"
            className={`seg-btn ${activeSubTab === 'media' ? 'active' : ''}`}
            onClick={() => onChangeSubTab('media')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '4px 10px',
            }}
          >
            <FolderOpen size={13} />
            <span>本地素材</span>
            <span
              className="mono"
              style={{
                fontSize: 10.5,
                lineHeight: '16px',
                padding: '0 5px',
                borderRadius: 99,
                background: activeSubTab === 'media' ? 'var(--bg-subtle)' : 'transparent',
                color: activeSubTab === 'media' ? 'var(--ink-secondary)' : 'var(--ink-tertiary)',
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
            <span>下一步：拆解分镜</span>
            <ArrowRight size={13} />
          </button>
        )}
      </div>

      <div
        className="studio-subview-body"
        style={{
          flex: 1,
          minHeight: 0,
          overflow: activeSubTab === 'media' ? 'hidden' : 'auto',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        {activeSubTab === 'assets' ? (
          <AssetsView {...mergedAssetsProps} />
        ) : (
          <MediaPoolPanel mode="full" {...mediaPoolProps} />
        )}
      </div>
    </div>
  );
};
