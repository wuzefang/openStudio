/**
 * OpenStudio — Bundled & System FFmpeg/FFprobe Binary Resolver (`server/ffmpegBinary.mjs`)
 *
 * Resolution priority:
 *   1. Explicit env override (`OPENSTUDIO_FFMPEG_BIN` / `OPENSTUDIO_FFPROBE_BIN`)
 *   2. Desktop app bundled binary (`../ffmpeg/ffmpeg(.exe)`, `../../ffmpeg/ffmpeg(.exe)`,
 *      or `resources/ffmpeg/ffmpeg(.exe)` relative to server/ or process.execPath)
 *   3. System PATH fallback (`ffmpeg` / `ffprobe`)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const IS_WIN = process.platform === 'win32';

function isExecutableFile(fp) {
  if (!fp) return false;
  try {
    const st = fs.statSync(fp);
    return st.isFile() && st.size > 0;
  } catch {
    return false;
  }
}

export function resolveMediaBinary(kind = 'ffmpeg') {
  const baseName = kind === 'ffprobe' ? 'ffprobe' : 'ffmpeg';
  const fileName = IS_WIN ? `${baseName}.exe` : baseName;
  const envKey = kind === 'ffprobe' ? 'OPENSTUDIO_FFPROBE_BIN' : 'OPENSTUDIO_FFMPEG_BIN';
  const envVal = String(process.env[envKey] || '').trim();
  if (envVal && isExecutableFile(envVal)) {
    return envVal;
  }

  const execDir = path.dirname(process.execPath);
  const candidates = [
    // macOS .app bundle: Contents/Resources/app/server -> Contents/Resources/ffmpeg/ffmpeg
    path.resolve(__dirname, '..', '..', 'ffmpeg', fileName),
    // Tauri Windows bundle: resources/app/server -> resources/ffmpeg/ffmpeg.exe
    path.resolve(__dirname, '..', '..', 'resources', 'ffmpeg', fileName),
    // Project local bin cache
    path.resolve(__dirname, '..', 'bin', fileName),
    // Relative to bundled node executable (Resources/node/bin/node -> Resources/ffmpeg/ffmpeg)
    path.resolve(execDir, '..', '..', 'ffmpeg', fileName),
    // Relative to bundled node.exe (resources/node/node.exe -> resources/ffmpeg/ffmpeg.exe)
    path.resolve(execDir, '..', 'ffmpeg', fileName),
  ];

  for (const candidate of candidates) {
    if (isExecutableFile(candidate)) {
      return candidate;
    }
  }

  return baseName;
}

export function getFfmpegBin() {
  return resolveMediaBinary('ffmpeg');
}

export function getFfprobeBin() {
  return resolveMediaBinary('ffprobe');
}
