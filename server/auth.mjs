/**
 * OpenStudio — Local Auth, Origin/Host Guard & Session Cookie Helper (`server/auth.mjs`)
 *
 * Zero-dependency Node 22 ESM security layer protecting the local HTTP/MCP control plane
 * against malicious-webpage CSRF/RCE and DNS rebinding while keeping local UI, CLI,
 * and MCP clients frictionless.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { writeTextAtomic } from './storage/atomicFs.mjs';

export const AUTH_COOKIE_NAME = 'openstudio_token';
export const AUTH_TOKEN_FILENAME = '.studio_auth_token';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const BASE_ALLOWED_METHODS = 'GET,POST,PATCH,DELETE,OPTIONS';
const BASE_ALLOWED_HEADERS =
  'Content-Type,Authorization,X-OpenStudio-Token,X-Auteur-Actor,Mcp-Session-Id,x-file-name';

export function getAuthTokenFilePath(workspacesBase) {
  return path.join(path.resolve(workspacesBase), AUTH_TOKEN_FILENAME);
}

/**
 * Load or generate a persistent 256-bit local auth token.
 * Priority: OPENSTUDIO_AUTH_TOKEN / AUTEUR_AUTH_TOKEN env -> `<workspacesBase>/.studio_auth_token` -> generate new.
 */
export function loadOrCreateAuthToken(workspacesBase) {
  const envToken = String(process.env.OPENSTUDIO_AUTH_TOKEN || process.env.AUTEUR_AUTH_TOKEN || '').trim();
  if (envToken) {
    return { token: envToken, source: 'env', tokenFile: null };
  }

  const tokenFile = getAuthTokenFilePath(workspacesBase);
  try {
    if (fs.existsSync(tokenFile)) {
      const existing = fs.readFileSync(tokenFile, 'utf8').trim();
      if (existing.length >= 32) {
        return { token: existing, source: 'file', tokenFile };
      }
    }
  } catch {
    // fall through to regenerate
  }

  const fresh = crypto.randomBytes(32).toString('hex');
  persistTokenFile(tokenFile, fresh);
  return { token: fresh, source: 'file', tokenFile };
}

export function rotateAuthToken(workspacesBase) {
  const tokenFile = getAuthTokenFilePath(workspacesBase);
  const fresh = crypto.randomBytes(32).toString('hex');
  persistTokenFile(tokenFile, fresh);
  return { token: fresh, tokenFile };
}

function persistTokenFile(tokenFile, token) {
  fs.mkdirSync(path.dirname(tokenFile), { recursive: true });
  writeTextAtomic(tokenFile, `${token}\n`);
  try {
    fs.chmodSync(tokenFile, 0o600);
  } catch {
    // chmod may be a no-op on Windows
  }
}

/**
 * Read local token for CLI / MCP stdio bridges without creating one.
 */
export function readLocalAuthToken(projectRoot) {
  const envToken = String(process.env.OPENSTUDIO_AUTH_TOKEN || process.env.AUTEUR_AUTH_TOKEN || '').trim();
  if (envToken) return envToken;
  const tokenFile = getAuthTokenFilePath(path.join(path.resolve(projectRoot), 'workspaces'));
  try {
    if (fs.existsSync(tokenFile)) {
      return fs.readFileSync(tokenFile, 'utf8').trim();
    }
  } catch {
    // ignore
  }
  return '';
}

function normalizeOrigin(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.protocol === 'tauri:') return 'tauri://localhost';
    return `${u.protocol}//${u.host}`.toLowerCase();
  } catch {
    return s.replace(/\/+$/, '').toLowerCase();
  }
}

export function buildAllowedOrigins(port = 4789) {
  const safePort = Number(port) || 4789;
  const set = new Set([
    'http://localhost:1420',
    'http://127.0.0.1:1420',
    'http://[::1]:1420',
    `http://localhost:${safePort}`,
    `http://127.0.0.1:${safePort}`,
    `http://[::1]:${safePort}`,
    'tauri://localhost',
    'http://tauri.localhost',
    'https://tauri.localhost',
  ]);
  const extra = String(process.env.OPENSTUDIO_ALLOWED_ORIGINS || '').trim();
  if (extra) {
    for (const part of extra.split(',')) {
      const norm = normalizeOrigin(part);
      if (norm) set.add(norm);
    }
  }
  return set;
}

/**
 * Guard against DNS rebinding: only loopback Host headers are accepted.
 */
export function isAllowedHostHeader(hostHeader) {
  const raw = String(hostHeader || '').trim().toLowerCase();
  if (!raw) return true;
  if (raw.startsWith('[')) {
    const closeIdx = raw.indexOf(']');
    if (closeIdx === -1) return false;
    const hostPart = raw.slice(0, closeIdx + 1);
    const portPart = raw.slice(closeIdx + 1);
    if (portPart && !/^:\d{1,5}$/.test(portPart)) return false;
    return LOOPBACK_HOSTS.has(hostPart);
  }
  const [hostPart, portPart, extra] = raw.split(':');
  if (extra !== undefined) return false;
  if (portPart && !/^\d{1,5}$/.test(portPart)) return false;
  return LOOPBACK_HOSTS.has(hostPart);
}

/**
 * Evaluate the Origin header against the local allowlist.
 * Returns `{ allowed: true, origin }` (origin is '' when no Origin header was sent)
 * or `{ allowed: false, origin }` when an untrusted browser origin is present.
 */
export function evaluateOrigin(req, port = 4789) {
  const rawOrigin = String(req?.headers?.origin || '').trim();
  if (!rawOrigin) {
    return { allowed: true, origin: '' };
  }
  const norm = normalizeOrigin(rawOrigin);
  const allowlist = buildAllowedOrigins(port);
  if (allowlist.has(norm)) {
    return { allowed: true, origin: rawOrigin };
  }
  return { allowed: false, origin: rawOrigin };
}

export function buildCorsHeaders(req, port = 4789) {
  const { allowed, origin } = evaluateOrigin(req, port);
  const headers = {
    'Access-Control-Allow-Methods': BASE_ALLOWED_METHODS,
    'Access-Control-Allow-Headers': BASE_ALLOWED_HEADERS,
    Vary: 'Origin',
  };
  if (allowed && origin) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Credentials'] = 'true';
  }
  return headers;
}

export function parseCookieHeader(cookieHeader) {
  const map = {};
  const raw = String(cookieHeader || '');
  if (!raw) return map;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (!k) continue;
    try {
      map[k] = decodeURIComponent(v);
    } catch {
      map[k] = v;
    }
  }
  return map;
}

function timingSafeEqualStr(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function extractRequestToken(req) {
  const auth = String(req?.headers?.authorization || '').trim();
  if (/^bearer\s+/i.test(auth)) {
    return auth.replace(/^bearer\s+/i, '').trim();
  }
  const customHeader = String(req?.headers?.['x-openstudio-token'] || '').trim();
  if (customHeader) return customHeader;
  const cookies = parseCookieHeader(req?.headers?.cookie);
  if (cookies[AUTH_COOKIE_NAME]) return cookies[AUTH_COOKIE_NAME];
  return '';
}

export function isRequestAuthorized(req, expectedToken) {
  if (!expectedToken) return false;
  const candidate = extractRequestToken(req);
  return timingSafeEqualStr(candidate, expectedToken);
}

/**
 * Only trusted same-origin / allowlisted local UI contexts may bootstrap a session cookie.
 * Cross-site browser requests (Sec-Fetch-Site: cross-site or untrusted Origin/Referer) are rejected.
 */
export function canBootstrapLocalSession(req, port = 4789) {
  const secFetchSite = String(req?.headers?.['sec-fetch-site'] || '').trim().toLowerCase();
  if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    return false;
  }

  const originCheck = evaluateOrigin(req, port);
  if (!originCheck.allowed) return false;

  const referer = String(req?.headers?.referer || '').trim();
  if (referer) {
    const refOrigin = normalizeOrigin(referer);
    const allowlist = buildAllowedOrigins(port);
    if (!allowlist.has(refOrigin)) return false;
  }

  return true;
}

export function buildAuthCookieHeader(token) {
  return `${AUTH_COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/`;
}
