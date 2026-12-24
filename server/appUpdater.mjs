/**
 * OpenStudio — Cross-Platform In-App Update Checker (`server/appUpdater.mjs`)
 *
 * Pure Node 22 ESM module with zero third-party dependencies.
 * Queries GitHub Releases API (with 30-minute in-memory cache), compares semantic versions,
 * and picks the exact installer asset matching the user's OS & CPU architecture
 * (macOS arm64 M1–M6+, macOS Intel x64, Windows x64 .exe/.msi).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO = 'wuzefang/openStudio';
const CACHE_TTL_MS = 30 * 60 * 1000;

let cachedCheck = null;
let cachedAt = 0;

export function getLocalAppVersion() {
  try {
    const pkgPath = path.resolve(__dirname, '..', 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    return String(pkg?.version || '0.1.0').trim();
  } catch {
    return '0.1.0';
  }
}

function parseSemver(raw) {
  const cleaned = String(raw || '').trim().replace(/^v/i, '');
  const [core, prerelease = ''] = cleaned.split('-');
  const parts = core.split('.').map((n) => {
    const num = Number.parseInt(n, 10);
    return Number.isFinite(num) ? num : 0;
  });
  return {
    major: parts[0] || 0,
    minor: parts[1] || 0,
    patch: parts[2] || 0,
    prerelease,
  };
}

/**
 * Compare two semver strings. Returns 1 if a > b, -1 if a < b, 0 if equal.
 */
export function compareSemver(a, b) {
  const va = parseSemver(a);
  const vb = parseSemver(b);
  if (va.major !== vb.major) return va.major > vb.major ? 1 : -1;
  if (va.minor !== vb.minor) return va.minor > vb.minor ? 1 : -1;
  if (va.patch !== vb.patch) return va.patch > vb.patch ? 1 : -1;
  if (va.prerelease && !vb.prerelease) return -1;
  if (!va.prerelease && vb.prerelease) return 1;
  if (va.prerelease !== vb.prerelease) return va.prerelease > vb.prerelease ? 1 : -1;
  return 0;
}

/**
 * Pick the best installer asset from a GitHub Release assets array for the given platform & arch.
 */
export function pickReleaseAssetForPlatform(assets = [], platform = process.platform, arch = process.arch) {
  const list = Array.isArray(assets) ? assets.filter((a) => a && a.name && a.browser_download_url) : [];
  if (list.length === 0) return null;

  const findBy = (pred) => list.find((a) => pred(String(a.name).toLowerCase())) || null;
  let picked = null;

  if (platform === 'darwin') {
    if (arch === 'arm64') {
      picked = findBy((n) => n.endsWith('.dmg') && (n.includes('arm64') || n.includes('aarch64'))) ||
        findBy((n) => n.endsWith('.dmg') && !n.includes('x64') && !n.includes('x86_64'));
    } else {
      picked = findBy((n) => n.endsWith('.dmg') && (n.includes('x64') || n.includes('x86_64') || n.includes('intel')));
    }
  } else if (platform === 'win32') {
    picked =
      findBy((n) => n.endsWith('-setup.exe')) ||
      findBy((n) => n.endsWith('.exe')) ||
      findBy((n) => n.endsWith('.msi'));
  }

  if (!picked) return null;
  return {
    name: picked.name,
    downloadUrl: picked.browser_download_url,
    sizeBytes: Number(picked.size || 0),
  };
}

/**
 * Check GitHub Releases for a newer OpenStudio version.
 */
export async function checkAppUpdate({
  force = false,
  currentVersion = getLocalAppVersion(),
  platform = process.platform,
  arch = process.arch,
  repo = DEFAULT_REPO,
} = {}) {
  const now = Date.now();
  if (!force && cachedCheck && now - cachedAt < CACHE_TTL_MS) {
    return { ...cachedCheck, cached: true };
  }

  const releasePageFallback = `https://github.com/${repo}/releases/latest`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);

  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `OpenStudio/${currentVersion}`,
      },
      signal: ctrl.signal,
    });
    if (!res.ok) {
      return {
        ok: false,
        currentVersion,
        latestVersion: currentVersion,
        hasUpdate: false,
        releaseUrl: releasePageFallback,
        platform,
        arch,
        error: `GitHub Releases API HTTP ${res.status}`,
      };
    }

    const json = await res.json();
    const latestTag = String(json?.tag_name || '').trim();
    const latestVersion = latestTag.replace(/^v/i, '') || currentVersion;
    const hasUpdate = compareSemver(latestVersion, currentVersion) > 0;
    const recommendedAsset = pickReleaseAssetForPlatform(json?.assets || [], platform, arch);

    const result = {
      ok: true,
      currentVersion,
      latestVersion,
      latestTag: latestTag || `v${latestVersion}`,
      hasUpdate,
      releaseName: String(json?.name || `OpenStudio v${latestVersion}`),
      releaseUrl: String(json?.html_url || releasePageFallback),
      releaseNotes: String(json?.body || '').slice(0, 1200),
      publishedAt: String(json?.published_at || ''),
      platform,
      arch,
      recommendedAsset,
      checkedAt: new Date().toISOString(),
    };

    cachedCheck = result;
    cachedAt = now;
    return { ...result, cached: false };
  } catch (err) {
    return {
      ok: false,
      currentVersion,
      latestVersion: currentVersion,
      hasUpdate: false,
      releaseUrl: releasePageFallback,
      platform,
      arch,
      error: (err && err.message) || '检查更新超时或网络不可达',
    };
  } finally {
    clearTimeout(timer);
  }
}
