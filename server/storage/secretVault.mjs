/**
 * Auteur — L3 OS-Grade Secret Vault (`server/storage/secretVault.mjs`)
 *
 * Zero third-party npm dependencies; pure Node 22 ESM.
 * - Windows (`process.platform === 'win32'`): Native DPAPI (`ProtectedData::Protect/Unprotect`
 *   with `CurrentUser` scope) invoked via PowerShell over ASCII-Base64 stdin/stdout
 *   (never exposes secrets in process command-line arguments and avoids codepage issues).
 *   In-process bi-directional `Map` cache gives 0ms steady-state latency, plus batch calls.
 * - Fallback / Non-Windows: Machine + OS user fingerprint derived AES-256-GCM
 *   (`aes256gcm:<iv>:<tag>:<ct>`), ensuring API keys are never persisted in plaintext.
 */

import crypto from 'node:crypto';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { writeJsonAtomic } from './atomicFs.mjs';

const DPAPI_PREFIX = 'dpapi:';
const AES_PREFIX = 'aes256gcm:';
const VAULT_CONTEXT = 'auteur-studio-secret-vault-v1';

const plainToCipherCache = new Map();
const cipherToPlainCache = new Map();

let cachedBackend = null; // 'windows-dpapi' | 'aes-256-gcm'
let cachedAesKey = null;

const PS_PROTECT_SCRIPT = [
  'Add-Type -AssemblyName System.Security',
  '$raw = [Console]::In.ReadToEnd()',
  'if ([string]::IsNullOrEmpty($raw)) { exit 0 }',
  '$lines = $raw -split "`r?`n"',
  '$out = New-Object System.Collections.Generic.List[string]',
  'foreach ($line in $lines) {',
  '  if ([string]::IsNullOrWhiteSpace($line)) { continue }',
  '  $bytes = [Convert]::FromBase64String($line.Trim())',
  '  $enc = [System.Security.Cryptography.ProtectedData]::Protect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)',
  '  $out.Add([Convert]::ToBase64String($enc))',
  '}',
  '[Console]::Out.Write(($out -join "`n"))',
].join('; ');

const PS_UNPROTECT_SCRIPT = [
  'Add-Type -AssemblyName System.Security',
  '$raw = [Console]::In.ReadToEnd()',
  'if ([string]::IsNullOrEmpty($raw)) { exit 0 }',
  '$lines = $raw -split "`r?`n"',
  '$out = New-Object System.Collections.Generic.List[string]',
  'foreach ($line in $lines) {',
  '  if ([string]::IsNullOrWhiteSpace($line)) { continue }',
  '  $bytes = [Convert]::FromBase64String($line.Trim())',
  '  $plain = [System.Security.Cryptography.ProtectedData]::Unprotect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)',
  '  $out.Add([Convert]::ToBase64String($plain))',
  '}',
  '[Console]::Out.Write(($out -join "`n"))',
].join('; ');

function runDpapiBatch(mode, base64Lines) {
  if (!Array.isArray(base64Lines) || base64Lines.length === 0) return [];
  const script = mode === 'protect' ? PS_PROTECT_SCRIPT : PS_UNPROTECT_SCRIPT;
  const stdout = execFileSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
    {
      input: base64Lines.join('\n'),
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 15000,
      windowsHide: true,
    }
  );
  const lines = String(stdout || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length !== base64Lines.length) {
    throw new Error(`DPAPI ${mode} line count mismatch (${lines.length} vs ${base64Lines.length})`);
  }
  return lines;
}

function probeWindowsDpapi() {
  if (process.platform !== 'win32') return false;
  try {
    const sample = Buffer.from('auteur-dpapi-probe', 'utf8').toString('base64');
    const [protectedB64] = runDpapiBatch('protect', [sample]);
    const [unprotectedB64] = runDpapiBatch('unprotect', [protectedB64]);
    return unprotectedB64 === sample;
  } catch {
    return false;
  }
}

function deriveLocalAesKey() {
  if (cachedAesKey) return cachedAesKey;
  let username = '';
  try {
    username = os.userInfo().username || '';
  } catch {
    username = process.env.USERNAME || process.env.USER || 'local-user';
  }
  const fingerprint = [
    VAULT_CONTEXT,
    username,
    os.hostname(),
    os.homedir(),
    os.platform(),
    os.arch(),
    process.env.USERDOMAIN || '',
  ].join('|');
  const salt = crypto.createHash('sha256').update(`${VAULT_CONTEXT}:${os.hostname()}`).digest();
  cachedAesKey = crypto.scryptSync(fingerprint, salt, 32, { N: 16384, r: 8, p: 1 });
  return cachedAesKey;
}

function encryptAes256Gcm(plaintext) {
  const key = deriveLocalAesKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${AES_PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${ct.toString('base64')}`;
}

function decryptAes256Gcm(stored) {
  const body = stored.slice(AES_PREFIX.length);
  const parts = body.split(':');
  if (parts.length !== 3) {
    throw new Error('Malformed aes256gcm secret payload');
  }
  const [ivB64, tagB64, ctB64] = parts;
  const key = deriveLocalAesKey();
  const iv = Buffer.from(ivB64, 'base64');
  const tag = Buffer.from(tagB64, 'base64');
  const ct = Buffer.from(ctB64, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(ct), decipher.final()]);
  return plain.toString('utf8');
}

function cachePair(plaintext, encrypted) {
  if (!plaintext || !encrypted) return;
  plainToCipherCache.set(plaintext, encrypted);
  cipherToPlainCache.set(encrypted, plaintext);
}

/**
 * Returns the active secret vault backend (`'windows-dpapi'` or `'aes-256-gcm'`).
 */
export function getVaultBackendName() {
  if (cachedBackend) return cachedBackend;
  cachedBackend = probeWindowsDpapi() ? 'windows-dpapi' : 'aes-256-gcm';
  return cachedBackend;
}

/**
 * Returns `true` if `val` is an encrypted vault string (`dpapi:...` or `aes256gcm:...`).
 */
export function isEncryptedSecret(val) {
  if (typeof val !== 'string') return false;
  if (val.startsWith(DPAPI_PREFIX) && val.length > DPAPI_PREFIX.length) return true;
  if (val.startsWith(AES_PREFIX) && val.length > AES_PREFIX.length) return true;
  return false;
}

/**
 * Batch-encrypt multiple plaintext secrets (executes at most ONE DPAPI process call
 * for all cache misses). Empty strings remain `''`; already-encrypted strings pass through.
 */
export function encryptSecretsBatch(values) {
  if (!Array.isArray(values)) return [];
  const results = new Array(values.length).fill('');
  const pendingIndices = [];
  const pendingPlaintexts = [];

  for (let i = 0; i < values.length; i += 1) {
    const raw = values[i];
    if (raw === undefined || raw === null) {
      results[i] = '';
      continue;
    }
    const str = String(raw);
    if (!str.trim()) {
      results[i] = '';
      continue;
    }
    if (isEncryptedSecret(str)) {
      results[i] = str;
      continue;
    }
    const cached = plainToCipherCache.get(str);
    if (cached) {
      results[i] = cached;
      continue;
    }
    pendingIndices.push(i);
    pendingPlaintexts.push(str);
  }

  if (pendingPlaintexts.length === 0) return results;

  const backend = getVaultBackendName();
  if (backend === 'windows-dpapi') {
    try {
      const b64Inputs = pendingPlaintexts.map((p) => Buffer.from(p, 'utf8').toString('base64'));
      const b64Outputs = runDpapiBatch('protect', b64Inputs);
      for (let j = 0; j < pendingIndices.length; j += 1) {
        const encrypted = `${DPAPI_PREFIX}${b64Outputs[j]}`;
        cachePair(pendingPlaintexts[j], encrypted);
        results[pendingIndices[j]] = encrypted;
      }
      return results;
    } catch {
      cachedBackend = 'aes-256-gcm';
    }
  }

  for (let j = 0; j < pendingIndices.length; j += 1) {
    const encrypted = encryptAes256Gcm(pendingPlaintexts[j]);
    cachePair(pendingPlaintexts[j], encrypted);
    results[pendingIndices[j]] = encrypted;
  }
  return results;
}

/**
 * Batch-decrypt multiple stored secret values (executes at most ONE DPAPI process call
 * for all `dpapi:` cache misses). Legacy plaintext strings are returned unchanged.
 */
export function decryptSecretsBatch(values) {
  if (!Array.isArray(values)) return [];
  const results = new Array(values.length).fill('');
  const dpapiIndices = [];
  const dpapiPayloads = [];
  const dpapiOriginals = [];

  for (let i = 0; i < values.length; i += 1) {
    const raw = values[i];
    if (raw === undefined || raw === null) {
      results[i] = '';
      continue;
    }
    const str = String(raw);
    if (!str) {
      results[i] = '';
      continue;
    }
    if (!isEncryptedSecret(str)) {
      // Smooth backward-compatibility with legacy plaintext configs
      results[i] = str;
      continue;
    }
    const cached = cipherToPlainCache.get(str);
    if (cached !== undefined) {
      results[i] = cached;
      continue;
    }
    if (str.startsWith(AES_PREFIX)) {
      try {
        const plain = decryptAes256Gcm(str);
        cachePair(plain, str);
        results[i] = plain;
      } catch {
        results[i] = '';
      }
      continue;
    }
    if (str.startsWith(DPAPI_PREFIX)) {
      dpapiIndices.push(i);
      dpapiOriginals.push(str);
      dpapiPayloads.push(str.slice(DPAPI_PREFIX.length));
    }
  }

  if (dpapiPayloads.length > 0) {
    try {
      const plainB64List = runDpapiBatch('unprotect', dpapiPayloads);
      for (let j = 0; j < dpapiIndices.length; j += 1) {
        const plain = Buffer.from(plainB64List[j], 'base64').toString('utf8');
        cachePair(plain, dpapiOriginals[j]);
        results[dpapiIndices[j]] = plain;
      }
    } catch {
      for (let j = 0; j < dpapiIndices.length; j += 1) {
        results[dpapiIndices[j]] = '';
      }
    }
  }

  return results;
}

/**
 * Encrypt a single plaintext secret string.
 * Empty strings return `''`; already-encrypted strings are returned unchanged.
 */
export function encryptSecret(plaintext) {
  if (plaintext === undefined || plaintext === null) return '';
  const str = String(plaintext);
  if (!str.trim()) return '';
  if (isEncryptedSecret(str)) return str;
  const cached = plainToCipherCache.get(str);
  if (cached) return cached;
  return encryptSecretsBatch([str])[0];
}

/**
 * Decrypt a stored secret string.
 * Smoothly returns legacy plaintext values unchanged so existing configs keep working.
 */
export function decryptSecret(stored) {
  if (stored === undefined || stored === null) return '';
  const str = String(stored);
  if (!str) return '';
  if (!isEncryptedSecret(str)) return str;
  const cached = cipherToPlainCache.get(str);
  if (cached !== undefined) return cached;
  return decryptSecretsBatch([str])[0];
}

/**
 * Resolve all mutable `{ parent, key, value }` slots matching a dot/wildcard path.
 * Supported path syntax:
 *   - `'apiKey'`
 *   - `'image.apiKey'`
 *   - `'channels[].apiKey'` / `'channels.*.apiKey'` / `'*.apiKey'`
 */
function collectKeyPathSlots(root, keyPath) {
  const slots = [];
  if (!root || typeof root !== 'object') return slots;

  const rawTokens = String(keyPath || '')
    .split('.')
    .map((t) => t.trim())
    .filter(Boolean);
  if (rawTokens.length === 0) return slots;

  // Expand `channels[]` into `['channels', '*']`
  const tokens = [];
  for (const tok of rawTokens) {
    if (tok.endsWith('[]') && tok.length > 2) {
      tokens.push(tok.slice(0, -2), '*');
    } else if (tok === '[]') {
      tokens.push('*');
    } else {
      tokens.push(tok);
    }
  }

  function walk(node, idx) {
    if (!node || typeof node !== 'object') return;
    const token = tokens[idx];
    const isLast = idx === tokens.length - 1;

    if (token === '*') {
      if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i += 1) {
          if (isLast) {
            slots.push({ parent: node, key: i, value: node[i] });
          } else {
            walk(node[i], idx + 1);
          }
        }
      } else {
        for (const k of Object.keys(node)) {
          if (isLast) {
            slots.push({ parent: node, key: k, value: node[k] });
          } else {
            walk(node[k], idx + 1);
          }
        }
      }
      return;
    }

    if (!Object.prototype.hasOwnProperty.call(node, token)) return;
    if (isLast) {
      slots.push({ parent: node, key: token, value: node[token] });
    } else {
      walk(node[token], idx + 1);
    }
  }

  walk(root, 0);
  return slots;
}

/**
 * Transparently upgrade plaintext secrets inside `obj` at `keyPaths` into encrypted
 * vault ciphertext in-place (using a single batch DPAPI call).
 *
 * Optionally accepts a 3rd argument `filePathOrOptions`:
 *   - `string`: atomic write-back target file path (written only when `changed === true`)
 *   - `{ filePath?: string }`
 *
 * Returns `{ changed: boolean, migratedCount: number, backend: string, data: obj }`.
 */
export function migrateConfigSecrets(obj, keyPaths = [], filePathOrOptions = null) {
  if (!obj || typeof obj !== 'object') {
    return {
      changed: false,
      migratedCount: 0,
      backend: getVaultBackendName(),
      data: obj,
    };
  }

  const paths = Array.isArray(keyPaths) ? keyPaths : [keyPaths];
  const candidateSlots = [];

  for (const kp of paths) {
    for (const slot of collectKeyPathSlots(obj, kp)) {
      if (typeof slot.value !== 'string') continue;
      const trimmed = slot.value.trim();
      if (!trimmed || isEncryptedSecret(trimmed)) continue;
      candidateSlots.push(slot);
    }
  }

  let migratedCount = 0;
  if (candidateSlots.length > 0) {
    const encryptedValues = encryptSecretsBatch(candidateSlots.map((s) => s.value.trim()));
    for (let i = 0; i < candidateSlots.length; i += 1) {
      const slot = candidateSlots[i];
      const enc = encryptedValues[i];
      if (enc && enc !== slot.value) {
        slot.parent[slot.key] = enc;
        migratedCount += 1;
      }
    }
  }

  const changed = migratedCount > 0;
  const targetFile =
    typeof filePathOrOptions === 'string'
      ? filePathOrOptions
      : filePathOrOptions && typeof filePathOrOptions === 'object'
        ? filePathOrOptions.filePath
        : null;

  if (changed && targetFile) {
    writeJsonAtomic(targetFile, obj);
  }

  return {
    changed,
    migratedCount,
    backend: getVaultBackendName(),
    data: obj,
  };
}

/**
 * Convenience helper: return a deep-cloned copy of `obj` with encrypted secrets at
 * `keyPaths` decrypted in a single batch call (for in-memory runtime config loading).
 */
export function decryptConfigSecrets(obj, keyPaths = []) {
  if (!obj || typeof obj !== 'object') return obj;
  const clone = structuredClone(obj);
  const paths = Array.isArray(keyPaths) ? keyPaths : [keyPaths];
  const slots = [];

  for (const kp of paths) {
    for (const slot of collectKeyPathSlots(clone, kp)) {
      if (typeof slot.value === 'string' && isEncryptedSecret(slot.value)) {
        slots.push(slot);
      }
    }
  }

  if (slots.length > 0) {
    const plaintexts = decryptSecretsBatch(slots.map((s) => s.value));
    for (let i = 0; i < slots.length; i += 1) {
      slots[i].parent[slots[i].key] = plaintexts[i];
    }
  }
  return clone;
}
