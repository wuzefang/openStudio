/**
 * OpenStudio — Vertical @Asset Multi-Reference & Visual Anchor Resolver (`server/assetReferenceResolver.mjs`)
 *
 * Zero-dependency Node 22 ESM module shared by `mediaProvider.mjs` and `customModelRegistry.mjs`.
 * Automatically resolves:
 *   1. Explicit upstream canvas image/asset nodes connected to the target node
 *   2. `@AssetName` mentions inside node / linked shot prompts
 *   3. Bound `castIds` & `episode.consistencyLock` anchored assets
 *
 * Returns deduplicated local reference images (PNG/JPG/WEBP, skipping SVG placeholders)
 * plus compact visual anchor text to enforce cross-shot character/scene consistency.
 */

import fs from 'node:fs';
import path from 'node:path';

const RASTER_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const ASSET_MENTION_RE = /(?:^|[^A-Za-z0-9._%+-])@([^\s@，。；;：:！？!?,、()（）\[\]【】"'`]{1,24})/g;

function normalizeAssetNameVariants(name) {
  const raw = String(name || '').trim().toLowerCase();
  if (!raw) return [];
  const variants = new Set([raw]);
  const base = raw.replace(/\s*[（(\[【].*?[）)\]】]\s*/g, '').trim();
  if (base) variants.add(base);
  return [...variants];
}

function extToMime(ext) {
  switch (String(ext || '').toLowerCase()) {
    case '.png':
      return 'image/png';
    case '.webp':
      return 'image/webp';
    default:
      return 'image/jpeg';
  }
}

function isContainedPath(rootDir, targetPath) {
  const root = path.resolve(rootDir);
  const full = path.resolve(targetPath);
  const cmpRoot = process.platform === 'win32' ? root.toLowerCase() : root;
  const cmpFull = process.platform === 'win32' ? full.toLowerCase() : full;
  return cmpFull.startsWith(cmpRoot + path.sep);
}

/**
 * Resolve a local previewUrl (`/media/...`, `/shared-assets-media/...`, `/project-media/<id>/...`, or filename)
 * to a verified existing raster image file on disk. Skips `.svg` placeholders.
 */
export function resolveRasterImageDiskPath(previewUrl, { workspaceDir = '', workspacesBase = '' } = {}) {
  const raw = String(previewUrl || '').trim();
  if (!raw || raw.startsWith('data:') || /^https?:\/\//i.test(raw)) return null;
  const cleaned = raw.split('?')[0].split('#')[0].trim();
  if (!cleaned) return null;

  const tryFile = (rootDir, relPath) => {
    if (!rootDir || !relPath) return null;
    const candidate = path.resolve(rootDir, relPath.replace(/^[/\\]+/, ''));
    if (!isContainedPath(rootDir, candidate)) return null;
    const ext = path.extname(candidate).toLowerCase();
    if (!RASTER_IMAGE_EXTS.has(ext)) return null;
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile() && fs.statSync(candidate).size > 0) {
        return candidate;
      }
    } catch {
      return null;
    }
    return null;
  };

  if (cleaned.startsWith('/shared-assets-media/')) {
    const base = path.basename(cleaned);
    const sharedBase = workspacesBase || (workspaceDir ? path.dirname(path.resolve(workspaceDir)) : '');
    if (sharedBase) {
      return tryFile(path.join(sharedBase, '_shared_assets', 'media'), base);
    }
    return null;
  }

  const projMatch = cleaned.match(/^\/project-media\/([^/]+)\/(.+)$/);
  if (projMatch) {
    const projId = decodeURIComponent(projMatch[1]).replace(/[^a-zA-Z0-9._-]/g, '');
    const baseRoot = workspacesBase || (workspaceDir ? path.dirname(path.resolve(workspaceDir)) : '');
    if (baseRoot && projId) {
      return tryFile(path.join(baseRoot, projId, 'media'), path.basename(projMatch[2]));
    }
    return null;
  }

  if (workspaceDir) {
    const base = path.basename(cleaned);
    const inMedia = tryFile(path.join(workspaceDir, 'media'), base);
    if (inMedia) return inMedia;
    if (cleaned.startsWith('/exports/') || cleaned.startsWith('exports/')) {
      return tryFile(path.join(workspaceDir, 'exports'), base);
    }
  }

  return null;
}

function readDiskImageEntry(filePath, meta) {
  try {
    const buf = fs.readFileSync(filePath);
    if (!buf || buf.length === 0) return null;
    const ext = path.extname(filePath).toLowerCase();
    const mimeType = extToMime(ext);
    const base64 = buf.toString('base64');
    return {
      ...meta,
      path: filePath,
      mimeType,
      base64,
      dataUrl: `data:${mimeType};base64,${base64}`,
    };
  } catch {
    return null;
  }
}

export function extractMentionedAssets(text, assets = []) {
  const list = Array.isArray(assets) ? assets.filter((a) => a && a.name) : [];
  if (!text || list.length === 0) return [];

  const byVariant = new Map();
  for (const asset of list) {
    for (const v of normalizeAssetNameVariants(asset.name)) {
      if (!byVariant.has(v)) byVariant.set(v, asset);
    }
    for (const alias of Array.isArray(asset.aliases) ? asset.aliases : []) {
      for (const v of normalizeAssetNameVariants(alias)) {
        if (!byVariant.has(v)) byVariant.set(v, asset);
      }
    }
  }

  const matched = [];
  const seenIds = new Set();
  ASSET_MENTION_RE.lastIndex = 0;
  let m;
  while ((m = ASSET_MENTION_RE.exec(String(text))) !== null) {
    const key = String(m[1] || '').trim().toLowerCase();
    if (!key) continue;
    const asset = byVariant.get(key);
    if (asset && !seenIds.has(asset.id)) {
      seenIds.add(asset.id);
      matched.push(asset);
    }
  }
  return matched;
}

/**
 * Resolve the highest-priority preview image & visualAnchor for an asset in a given shot/scene:
 * prefers the scene-selected OutfitVariant's `previewUrl` (costume continuity!) over parent `asset.previewUrl`.
 */
function resolveAssetVariantForShot(asset, linkedShot, episode) {
  if (!asset) return { previewUrl: '', visualAnchor: '', outfitName: '' };
  const variants = Array.isArray(asset.outfitVariants) ? asset.outfitVariants : [];
  if (variants.length === 0 || asset.kind !== 'character') {
    return {
      previewUrl: String(asset.previewUrl || '').trim(),
      visualAnchor: String(asset.visualAnchor || '').trim(),
      outfitName: '',
    };
  }
  const scene =
    linkedShot?.sceneId && Array.isArray(episode?.scenes)
      ? episode.scenes.find((s) => s.id === linkedShot.sceneId)
      : null;
  const chosenOutfitId =
    linkedShot?.selectedOutfitByAssetId?.[asset.id] ||
    scene?.characterOutfitMap?.[asset.id];
  const matched =
    (chosenOutfitId && variants.find((v) => v.id === chosenOutfitId)) ||
    (scene?.sceneCode && variants.find((v) => Array.isArray(v.sceneCodes) && v.sceneCodes.includes(scene.sceneCode))) ||
    variants.find((v) => v.isBaseline) ||
    null;

  return {
    previewUrl: String(matched?.imageUrl || matched?.previewUrl || asset.previewUrl || '').trim(),
    visualAnchor: String(matched?.visualAnchor || asset.visualAnchor || '').trim(),
    outfitName: matched?.name || '',
  };
}

/**
 * Collect multi-reference images and visual anchors for an image/video canvas node.
 * Respects `linkedShot.visualDisabledAssetIds` (off-screen / voiceover characters do not inject visual face refs)
 * and prefers scene-specific `OutfitVariant.previewUrl` when available.
 */
export function resolveNodeAssetReferences({
  node,
  episode,
  linkedShot = null,
  assets = [],
  incomingNodes = [],
  prompt = '',
  workspaceDir = '',
  workspacesBase = '',
  maxImages = 4,
} = {}) {
  const assetList = Array.isArray(assets) ? assets.filter(Boolean) : [];
  const assetById = new Map(assetList.map((a) => [String(a.id), a]));
  const visualDisabledIds = new Set(
    Array.isArray(linkedShot?.visualDisabledAssetIds) ? linkedShot.visualDisabledAssetIds.map(String) : []
  );

  const referenceImages = [];
  const seenDiskPaths = new Set();
  const matchedAssets = [];
  const seenAssetIds = new Set();

  const registerAsset = (asset, source) => {
    if (!asset || !asset.id || seenAssetIds.has(asset.id)) return;
    if (visualDisabledIds.has(String(asset.id))) return;
    seenAssetIds.add(asset.id);
    const variant = resolveAssetVariantForShot(asset, linkedShot, episode);
    matchedAssets.push({
      id: asset.id,
      name: asset.name,
      kind: asset.kind || 'character',
      ownership: asset.ownership || 'agent_draft',
      visualAnchor: variant.visualAnchor,
      outfitName: variant.outfitName,
      previewUrl: variant.previewUrl,
      source,
    });
  };

  const tryPushAssetImage = (asset, source, fallbackUrl = '') => {
    if (!asset || visualDisabledIds.has(String(asset.id))) return false;
    const variant = resolveAssetVariantForShot(asset, linkedShot, episode);
    return tryPushImage(variant.previewUrl || fallbackUrl, {
      assetId: asset.id,
      name: variant.outfitName ? `${asset.name}·${variant.outfitName}` : asset.name,
      kind: asset.kind || 'asset',
      source,
    });
  };

  const tryPushImage = (previewUrl, meta) => {
    if (referenceImages.length >= maxImages) return false;
    const diskPath = resolveRasterImageDiskPath(previewUrl, { workspaceDir, workspacesBase });
    if (!diskPath || seenDiskPaths.has(diskPath)) return false;
    const entry = readDiskImageEntry(diskPath, meta);
    if (!entry) return false;
    seenDiskPaths.add(diskPath);
    referenceImages.push(entry);
    return true;
  };

  // 0. Explicit first-frame / reference image set directly on node (e.g. Popcorn Stage-2 keyframe->video)
  const explicitNodeRef = node?.data?.referenceImageUrl || node?.data?.imageUrl || '';
  if (explicitNodeRef) {
    tryPushImage(explicitNodeRef, {
      assetId: null,
      nodeId: node?.id || null,
      name: `${node?.title || '关键帧'} (首帧)`,
      kind: 'keyframe',
      source: 'node_keyframe',
    });
  }

  // 1. Explicit upstream canvas nodes (highest priority — user explicitly wired them)
  for (const srcNode of Array.isArray(incomingNodes) ? incomingNodes : []) {
    if (!srcNode) continue;
    if (srcNode.type === 'asset' && srcNode.refId && assetById.has(String(srcNode.refId))) {
      const a = assetById.get(String(srcNode.refId));
      registerAsset(a, 'upstream_asset_node');
      tryPushAssetImage(a, 'upstream_asset_node', srcNode.data?.previewUrl);
      continue;
    }
    const candidateUrl =
      srcNode?.data?.previewUrl ||
      srcNode?.data?.takeHistory?.[srcNode?.data?.activeTakeIndex ?? 0]?.previewUrl ||
      '';
    tryPushImage(candidateUrl, {
      assetId: srcNode.refId || null,
      nodeId: srcNode.id,
      name: srcNode.title || srcNode.id,
      kind: srcNode.type || 'image',
      source: 'upstream_node',
    });
  }

  // 2. `@AssetName` mentions in node prompt + linked shot prompts
  const combinedPromptText = [
    prompt,
    linkedShot?.visualPrompt || '',
    linkedShot?.videoPrompt || '',
  ]
    .filter(Boolean)
    .join('\n');

  for (const asset of extractMentionedAssets(combinedPromptText, assetList)) {
    registerAsset(asset, 'prompt_mention');
    tryPushAssetImage(asset, 'prompt_mention');
  }

  // 3. Linked shot `castIds`
  if (Array.isArray(linkedShot?.castIds)) {
    for (const cid of linkedShot.castIds) {
      const asset = assetById.get(String(cid));
      if (!asset || visualDisabledIds.has(String(asset.id))) continue;
      registerAsset(asset, 'shot_cast');
      tryPushAssetImage(asset, 'shot_cast');
    }
  }

  // 4. Episode `consistencyLock` locked character/scene anchors (only when lock is active & room remains)
  if (episode?.consistencyLock?.locked) {
    const lockIds = [
      ...(Array.isArray(episode.consistencyLock.characterIds) ? episode.consistencyLock.characterIds : []),
      ...(Array.isArray(episode.consistencyLock.sceneIds) ? episode.consistencyLock.sceneIds : []),
    ];
    for (const lid of lockIds) {
      const asset = assetById.get(String(lid));
      if (!asset || visualDisabledIds.has(String(asset.id))) continue;
      if (seenAssetIds.has(asset.id)) continue;
      // Only pull consistencyLock assets if already mentioned or if we have no matched assets yet
      if (matchedAssets.length === 0) {
        registerAsset(asset, 'consistency_lock');
        tryPushAssetImage(asset, 'consistency_lock');
      }
    }
  }

  // Build concise visual anchor block (skip anchors already echoed in prompt)
  const promptLower = String(prompt || '').toLowerCase();
  const anchorLines = [];
  for (const a of matchedAssets) {
    if (!a.visualAnchor) continue;
    const probe = a.visualAnchor.slice(0, 14).toLowerCase();
    if (probe && promptLower.includes(probe)) continue;
    const stateSuffix = Array.isArray(linkedShot?.activeStates)
      ? linkedShot.activeStates
          .filter((st) => st.assetId === a.id && st.appearance)
          .map((st) => st.appearance)
          .join('；')
      : '';
    anchorLines.push(
      `@${a.name} (${a.kind}): ${a.visualAnchor}${stateSuffix ? `；当前可见状态：${stateSuffix}` : ''}`
    );
  }
  const anchorText = anchorLines.length > 0 ? anchorLines.join('；') : '';

  return {
    referenceImages,
    primaryImage: referenceImages[0] || null,
    matchedAssets,
    anchorText,
    summary: {
      refImageCount: referenceImages.length,
      refNames: referenceImages.map((r) => r.name),
      matchedAssetNames: matchedAssets.map((a) => `@${a.name}`),
    },
  };
}
