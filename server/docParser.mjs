/**
 * Auteur — Pro Film/TV Document Parser (`server/docParser.mjs`)
 *
 * Pure Node.js (zero third-party npm dependencies; uses `node:zlib`, `node:fs`, `node:path`).
 * Supports:
 *   - ZIP archive reader (EOCD + Central Directory + Local File Header; Stored & Deflate)
 *   - `.docx` Word scripts (extracts `word/document.xml`, paragraphs, multi-episode splits)
 *   - `.xlsx` Excel stripboards / shot-lists (`xl/sharedStrings.xml` + first worksheet)
 *   - `.csv` / `.tsv` RFC-4180 spreadsheets (BOM strip, quoted commas & multiline cells)
 *   - `.srt` / `.vtt` / `.ass` / `.ssa` timed subtitle cues
 *   - `.fountain` / `.md` / `.txt` screenplays (scene headings + multi-episode splits)
 *   - Unified entry points: `parseDocumentBuffer(fileName, buffer)` and `parseLocalDocumentFile(absPath)`
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const EOCD_SIGNATURE = 0x06054b50;
const CD_FILE_HEADER_SIGNATURE = 0x02014b50;
const LOCAL_FILE_HEADER_SIGNATURE = 0x04034b50;

const XML_ENTITY_MAP = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

const CN_DIGITS = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};

const CN_UNITS = {
  十: 10,
  百: 100,
  千: 1000,
};

function stripBom(str) {
  const s = typeof str === 'string' ? str : String(str ?? '');
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}

function normalizeNewlines(str) {
  return stripBom(str).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

function decodeXmlEntities(str) {
  if (!str) return '';
  return String(str).replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g, (match, token) => {
    if (token in XML_ENTITY_MAP) return XML_ENTITY_MAP[token];
    if (token.startsWith('#x') || token.startsWith('#X')) {
      const code = Number.parseInt(token.slice(2), 16);
      if (Number.isFinite(code) && code >= 0 && code <= 0x10ffff) {
        return String.fromCodePoint(code);
      }
      return match;
    }
    if (token.startsWith('#')) {
      const code = Number.parseInt(token.slice(1), 10);
      if (Number.isFinite(code) && code >= 0 && code <= 0x10ffff) {
        return String.fromCodePoint(code);
      }
      return match;
    }
    return match;
  });
}

function parseChineseOrArabicNumber(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) {
    const n = Number.parseInt(s, 10);
    return Number.isFinite(n) ? n : null;
  }
  let total = 0;
  let current = 0;
  let seenAny = false;
  for (const ch of s) {
    if (ch in CN_DIGITS) {
      current = CN_DIGITS[ch];
      seenAny = true;
    } else if (ch in CN_UNITS) {
      const unit = CN_UNITS[ch];
      if (current === 0 && !seenAny && unit === 10) {
        current = 1;
      } else if (current === 0) {
        current = 1;
      }
      total += current * unit;
      current = 0;
      seenAny = true;
    } else {
      return null;
    }
  }
  if (!seenAny) return null;
  return total + current;
}

/**
 * Minimal standards-compliant ZIP reader (no npm dependencies).
 * Parses EOCD + Central Directory + Local File Header, handling stored (method=0)
 * and deflated (method=8) entries via `zlib.inflateRawSync`.
 *
 * @param {Buffer|Uint8Array} inputBuffer
 * @returns {Map<string, Buffer>} Map of normalized entry path -> uncompressed Buffer
 */
export function parseZipEntries(inputBuffer) {
  const buf = Buffer.isBuffer(inputBuffer) ? inputBuffer : Buffer.from(inputBuffer || []);
  if (buf.length < 22) {
    throw new Error('Invalid ZIP buffer: smaller than minimum EOCD size (22 bytes)');
  }

  // Scan backwards for End of Central Directory (EOCD) signature `PK\x05\x06`
  const minEocdPos = Math.max(0, buf.length - 65557);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= minEocdPos; i -= 1) {
    if (buf.readUInt32LE(i) === EOCD_SIGNATURE) {
      const commentLen = buf.readUInt16LE(i + 20);
      if (i + 22 + commentLen <= buf.length) {
        eocdOffset = i;
        break;
      }
    }
  }

  if (eocdOffset < 0) {
    throw new Error('Invalid ZIP archive: End of Central Directory (EOCD) signature not found');
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);

  if (cdOffset + cdSize > buf.length) {
    throw new Error('Invalid ZIP archive: Central Directory extends past end of buffer');
  }

  const entries = new Map();
  let pos = cdOffset;
  const cdEnd = cdOffset + cdSize;

  for (let i = 0; i < totalEntries && pos + 46 <= cdEnd; i += 1) {
    const sig = buf.readUInt32LE(pos);
    if (sig !== CD_FILE_HEADER_SIGNATURE) {
      throw new Error(`Invalid ZIP Central Directory header at offset ${pos}`);
    }

    const compressionMethod = buf.readUInt16LE(pos + 10);
    const compressedSize = buf.readUInt32LE(pos + 20);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localHeaderOffset = buf.readUInt32LE(pos + 42);

    const rawName = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    const entryName = rawName.replace(/\\/g, '/');
    pos += 46 + nameLen + extraLen + commentLen;

    // Skip directory entries
    if (!entryName || entryName.endsWith('/')) continue;

    if (localHeaderOffset + 30 > buf.length) {
      throw new Error(`Invalid ZIP Local File Header offset for entry "${entryName}"`);
    }
    if (buf.readUInt32LE(localHeaderOffset) !== LOCAL_FILE_HEADER_SIGNATURE) {
      throw new Error(`Invalid ZIP Local File Header signature for entry "${entryName}"`);
    }

    const lfhNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const lfhExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lfhNameLen + lfhExtraLen;
    const dataEnd = dataStart + compressedSize;

    if (dataEnd > buf.length) {
      throw new Error(`Invalid ZIP compressed data range for entry "${entryName}"`);
    }

    const compressedSlice = buf.subarray(dataStart, dataEnd);
    let content;
    if (compressionMethod === 0) {
      content = Buffer.from(compressedSlice);
    } else if (compressionMethod === 8) {
      content = zlib.inflateRawSync(compressedSlice);
    } else {
      throw new Error(
        `Unsupported ZIP compression method (${compressionMethod}) for entry "${entryName}"`
      );
    }

    entries.set(entryName, content);
  }

  return entries;
}

/**
 * Detect multi-episode headers (`第X集` / `EP 01` / `Episode 1`) and split screenplay text.
 *
 * @param {string} rawText
 * @returns {Array<{ index: number, code: string, title: string, text: string }>}
 */
export function detectEpisodeSplits(rawText) {
  const text = normalizeNewlines(rawText);
  const lines = text.split('\n');
  const markers = [];

  const cnEpisodeRe =
    /^(?:[#*>\s【\[]*)第\s*([一二三四五六七八九十百千零〇两0-9]+)\s*集(?:[\]】]*)(?:[\s：:.\-—–]*(.*))?$/;
  const enEpisodeRe =
    /^(?:[#*>\s【\[]*)(?:EP(?:ISODE)?)\s*[-_#.:：]?\s*(\d{1,4})(?:[\]】]*)(?:[\s：:.\-—–]*(.*))?$/i;

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.length > 100) continue;

    let match = trimmed.match(cnEpisodeRe);
    let epNum = null;
    let restTitle = '';

    if (match) {
      epNum = parseChineseOrArabicNumber(match[1]);
      restTitle = String(match[2] || '').replace(/[\]*#]+$/g, '').trim();
    } else {
      match = trimmed.match(enEpisodeRe);
      if (match) {
        epNum = Number.parseInt(match[1], 10);
        restTitle = String(match[2] || '').replace(/[\]*#]+$/g, '').trim();
      }
    }

    if (epNum !== null && epNum > 0) {
      const code = `EP${String(epNum).padStart(2, '0')}`;
      const cleanHeading = trimmed.replace(/^#+\s*/, '').replace(/^\*+|\*+$/g, '').trim();
      markers.push({
        lineIndex: i,
        index: epNum,
        code,
        title: restTitle || cleanHeading,
      });
    }
  }

  if (markers.length === 0) return [];

  const splits = [];
  for (let m = 0; m < markers.length; m += 1) {
    const cur = markers[m];
    const nextLine = m + 1 < markers.length ? markers[m + 1].lineIndex : lines.length;
    const body = lines.slice(cur.lineIndex, nextLine).join('\n').trim();
    splits.push({
      index: cur.index,
      code: cur.code,
      title: cur.title,
      text: body,
    });
  }

  return splits;
}

/**
 * Parse a `.docx` Word document buffer into UTF-8 text, paragraphs, and episode splits.
 *
 * @param {Buffer|Uint8Array} buffer
 * @returns {{ text: string, paragraphs: string[], episodeSplits: Array<{ index: number, code: string, title: string, text: string }> }}
 */
export function parseDocxBuffer(buffer) {
  const entries = parseZipEntries(buffer);
  const docBuf = entries.get('word/document.xml');
  if (!docBuf) {
    throw new Error('Invalid DOCX archive: missing word/document.xml');
  }

  // Strip tracked deletions so removed text doesn't leak into extracted script
  const xml = docBuf
    .toString('utf8')
    .replace(/<w:del\b[^>]*>[\s\S]*?<\/w:del>/g, '');

  const paragraphs = [];
  const pRegex = /<w:p(?:\s[^>]*)?(?:\/>|>([\s\S]*?)<\/w:p>)/g;
  const inlineRegex =
    /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab(?:\s[^>]*)?\/>|<w:(?:br|cr)(?:\s[^>]*)?\/>/g;

  let pMatch;
  while ((pMatch = pRegex.exec(xml)) !== null) {
    const inner = pMatch[1];
    if (!inner) {
      paragraphs.push('');
      continue;
    }

    let paraText = '';
    inlineRegex.lastIndex = 0;
    let tMatch;
    while ((tMatch = inlineRegex.exec(inner)) !== null) {
      const token = tMatch[0];
      if (tMatch[1] !== undefined) {
        paraText += decodeXmlEntities(tMatch[1]);
      } else if (token.startsWith('<w:tab')) {
        paraText += '\t';
      } else {
        paraText += '\n';
      }
    }

    paragraphs.push(paraText);
  }

  const trimmedParagraphs = paragraphs
    .map((p) => p.replace(/[ \t]+\n/g, '\n').trimEnd())
    .filter((p) => p.trim().length > 0);

  const text = trimmedParagraphs.join('\n');
  const episodeSplits = detectEpisodeSplits(text);

  return {
    text,
    paragraphs: trimmedParagraphs,
    episodeSplits,
  };
}

function excelColLettersToIndex(letters) {
  let idx = 0;
  const upper = String(letters || '').toUpperCase();
  for (let i = 0; i < upper.length; i += 1) {
    const code = upper.charCodeAt(i);
    if (code >= 65 && code <= 90) {
      idx = idx * 26 + (code - 64);
    }
  }
  return Math.max(0, idx - 1);
}

function parseSharedStringsXml(xml) {
  const strings = [];
  const siRegex = /<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g;
  const tRegex = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
  let siMatch;
  while ((siMatch = siRegex.exec(xml)) !== null) {
    const inner = siMatch[1] || '';
    let value = '';
    tRegex.lastIndex = 0;
    let tMatch;
    while ((tMatch = tRegex.exec(inner)) !== null) {
      value += decodeXmlEntities(tMatch[1]);
    }
    strings.push(value);
  }
  return strings;
}

function rowsToRecords(rows) {
  if (!Array.isArray(rows) || rows.length === 0) {
    return { headers: [], records: [] };
  }
  const headers = rows[0].map((cell, i) => {
    const h = String(cell ?? '').trim();
    return h || `col_${i + 1}`;
  });
  const records = [];
  for (let r = 1; r < rows.length; r += 1) {
    const row = rows[r];
    if (!row || row.every((c) => !String(c ?? '').trim())) continue;
    const obj = {};
    for (let c = 0; c < headers.length; c += 1) {
      obj[headers[c]] = String(row[c] ?? '').trim();
    }
    records.push(obj);
  }
  return { headers, records };
}

/**
 * Parse an `.xlsx` workbook buffer (reads `xl/sharedStrings.xml` + first worksheet).
 *
 * @param {Buffer|Uint8Array} buffer
 * @returns {{ rows: string[][], headers: string[], records: Array<Record<string, string>>, sheetName: string }}
 */
export function parseXlsxBuffer(buffer) {
  const entries = parseZipEntries(buffer);

  let sheetName = 'Sheet1';
  const workbookBuf = entries.get('xl/workbook.xml');
  if (workbookBuf) {
    const wbXml = workbookBuf.toString('utf8');
    const nameMatch = wbXml.match(/<sheet\b[^>]*\bname="([^"]+)"/);
    if (nameMatch?.[1]) {
      sheetName = decodeXmlEntities(nameMatch[1]);
    }
  }

  let sharedStrings = [];
  const ssBuf = entries.get('xl/sharedStrings.xml');
  if (ssBuf) {
    sharedStrings = parseSharedStringsXml(ssBuf.toString('utf8'));
  }

  let sheetBuf = entries.get('xl/worksheets/sheet1.xml');
  if (!sheetBuf) {
    const sheetKeys = [...entries.keys()]
      .filter((k) => /^xl\/worksheets\/sheet\d*\.xml$/i.test(k))
      .sort();
    if (sheetKeys.length > 0) {
      sheetBuf = entries.get(sheetKeys[0]);
    }
  }
  if (!sheetBuf) {
    throw new Error('Invalid XLSX archive: missing xl/worksheets/sheet1.xml');
  }

  const sheetXml = sheetBuf.toString('utf8');
  const rows = [];
  const rowRegex = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  const cellRegex = /<c\b([^>]*)(?:\/>|>([\s\S]*?)<\/c>)/g;

  let rowMatch;
  while ((rowMatch = rowRegex.exec(sheetXml)) !== null) {
    const rowInner = rowMatch[1] || '';
    const cells = [];
    let autoCol = 0;

    cellRegex.lastIndex = 0;
    let cMatch;
    while ((cMatch = cellRegex.exec(rowInner)) !== null) {
      const attrs = cMatch[1] || '';
      const cellInner = cMatch[2] || '';

      const refMatch = attrs.match(/\br="([A-Za-z]+)\d+"/);
      const colIdx = refMatch ? excelColLettersToIndex(refMatch[1]) : autoCol;
      autoCol = colIdx + 1;

      const typeMatch = attrs.match(/\bt="([^"]+)"/);
      const cellType = typeMatch ? typeMatch[1] : '';

      let val = '';
      if (cellType === 'inlineStr') {
        const tRegex = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
        let tm;
        while ((tm = tRegex.exec(cellInner)) !== null) {
          val += decodeXmlEntities(tm[1]);
        }
      } else {
        const vMatch = cellInner.match(/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/);
        const rawVal = vMatch ? decodeXmlEntities(vMatch[1]) : '';
        if (cellType === 's') {
          const ssIdx = Number.parseInt(rawVal, 10);
          val = Number.isFinite(ssIdx) && sharedStrings[ssIdx] !== undefined ? sharedStrings[ssIdx] : '';
        } else if (cellType === 'b') {
          val = rawVal === '1' ? 'TRUE' : 'FALSE';
        } else {
          val = rawVal;
        }
      }

      while (cells.length < colIdx) {
        cells.push('');
      }
      cells[colIdx] = val;
    }

    if (cells.some((c) => String(c || '').trim().length > 0)) {
      rows.push(cells);
    }
  }

  const maxCols = rows.reduce((m, r) => Math.max(m, r.length), 0);
  const normalizedRows = rows.map((r) => {
    const out = r.slice();
    while (out.length < maxCols) out.push('');
    return out;
  });

  const { headers, records } = rowsToRecords(normalizedRows);
  return {
    rows: normalizedRows,
    headers,
    records,
    sheetName,
  };
}

function detectCsvDelimiter(text) {
  const firstLine = text.split('\n').find((line) => line.trim().length > 0) || '';
  let inQuotes = false;
  let commas = 0;
  let tabs = 0;
  for (let i = 0; i < firstLine.length; i += 1) {
    const ch = firstLine[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (!inQuotes) {
      if (ch === ',') commas += 1;
      else if (ch === '\t') tabs += 1;
    }
  }
  return tabs > commas ? '\t' : ',';
}

/**
 * RFC-4180 compliant CSV/TSV parser.
 * Strips UTF-8 BOM and supports quoted delimiters, escaped quotes (`""`), and multiline fields.
 *
 * @param {string} rawText
 * @param {{ delimiter?: string }} [opts]
 * @returns {{ rows: string[][], headers: string[], records: Array<Record<string, string>> }}
 */
export function parseCsvText(rawText, opts = {}) {
  const text = normalizeNewlines(rawText);
  if (!text.trim()) {
    return { rows: [], headers: [], records: [] };
  }

  const delimiter = opts.delimiter || detectCsvDelimiter(text);
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && field.length === 0) {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  // Drop trailing completely-empty rows
  while (rows.length > 0 && rows[rows.length - 1].every((c) => c === '')) {
    rows.pop();
  }

  const { headers, records } = rowsToRecords(rows);
  return { rows, headers, records };
}

function parseTimestampToSec(raw) {
  const s = String(raw || '').trim();
  // HH:MM:SS,mmm or HH:MM:SS.mmm or HH:MM:SS.cc (ASS)
  let m = s.match(/^(\d{1,3}):(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?$/);
  if (m) {
    const h = Number.parseInt(m[1], 10);
    const min = Number.parseInt(m[2], 10);
    const sec = Number.parseInt(m[3], 10);
    const fracRaw = m[4] || '0';
    const frac = Number.parseInt(fracRaw.padEnd(3, '0').slice(0, 3), 10) / 1000;
    return Number((h * 3600 + min * 60 + sec + frac).toFixed(3));
  }
  // WebVTT short form MM:SS.mmm
  m = s.match(/^(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?$/);
  if (m) {
    const min = Number.parseInt(m[1], 10);
    const sec = Number.parseInt(m[2], 10);
    const fracRaw = m[3] || '0';
    const frac = Number.parseInt(fracRaw.padEnd(3, '0').slice(0, 3), 10) / 1000;
    return Number((min * 60 + sec + frac).toFixed(3));
  }
  return null;
}

/**
 * Parse `.srt`, `.vtt`, and `.ass`/`.ssa` subtitle text into timed cues.
 *
 * @param {string} rawText
 * @returns {{ cues: Array<{ index: number, startSec: number, endSec: number, text: string }>, fullText: string }}
 */
export function parseSrtOrAssText(rawText) {
  const text = normalizeNewlines(rawText);
  const cues = [];

  // ASS / SSA detection
  if (/^\[Events\]/m.test(text) || /^Dialogue\s*:/mi.test(text)) {
    const lines = text.split('\n');
    let formatCols = ['Layer', 'Start', 'End', 'Style', 'Name', 'MarginL', 'MarginR', 'MarginV', 'Effect', 'Text'];
    let inEvents = !/^\[Events\]/m.test(text);

    for (const line of lines) {
      const trimmed = line.trim();
      if (/^\[[^\]]+\]$/.test(trimmed)) {
        inEvents = /^\[Events\]$/i.test(trimmed);
        continue;
      }
      if (!inEvents) continue;

      if (/^Format\s*:/i.test(trimmed)) {
        formatCols = trimmed
          .slice(trimmed.indexOf(':') + 1)
          .split(',')
          .map((c) => c.trim());
        continue;
      }

      if (/^Dialogue\s*:/i.test(trimmed)) {
        const body = trimmed.slice(trimmed.indexOf(':') + 1).trimStart();
        const parts = [];
        let startIdx = 0;
        const maxSplits = Math.max(1, formatCols.length - 1);
        for (let k = 0; k < maxSplits; k += 1) {
          const commaIdx = body.indexOf(',', startIdx);
          if (commaIdx < 0) break;
          parts.push(body.slice(startIdx, commaIdx).trim());
          startIdx = commaIdx + 1;
        }
        parts.push(body.slice(startIdx));

        const startCol = formatCols.findIndex((c) => c.toLowerCase() === 'start');
        const endCol = formatCols.findIndex((c) => c.toLowerCase() === 'end');
        const textCol = formatCols.findIndex((c) => c.toLowerCase() === 'text');

        const startSec = parseTimestampToSec(parts[startCol >= 0 ? startCol : 1]);
        const endSec = parseTimestampToSec(parts[endCol >= 0 ? endCol : 2]);
        const rawDialogue = parts[textCol >= 0 ? textCol : parts.length - 1] || '';
        const cleaned = rawDialogue
          .replace(/\{[^}]*\}/g, '')
          .replace(/\\[Nn]/g, '\n')
          .replace(/\\h/g, ' ')
          .trim();

        if (startSec !== null && endSec !== null && cleaned) {
          cues.push({
            index: cues.length + 1,
            startSec,
            endSec,
            text: cleaned,
          });
        }
      }
    }

    return {
      cues,
      fullText: cues.map((c) => c.text).join('\n'),
    };
  }

  // SRT / WebVTT parser
  const blocks = text.split(/\n{2,}/);
  const timeLineRe =
    /^((?:\d{1,3}:)?\d{1,2}:\d{1,2}(?:[.,]\d{1,3})?)\s*-->\s*((?:\d{1,3}:)?\d{1,2}:\d{1,2}(?:[.,]\d{1,3})?)/;

  for (const block of blocks) {
    const blockLines = block
      .split('\n')
      .map((l) => l.trimEnd())
      .filter((l) => l.trim().length > 0);
    if (blockLines.length === 0) continue;

    const firstTrimmed = blockLines[0].trim();
    if (/^(?:WEBVTT|NOTE|STYLE|REGION)\b/i.test(firstTrimmed)) continue;

    let timeIdx = -1;
    let timeMatch = null;
    for (let i = 0; i < Math.min(2, blockLines.length); i += 1) {
      const m = blockLines[i].trim().match(timeLineRe);
      if (m) {
        timeIdx = i;
        timeMatch = m;
        break;
      }
    }
    if (timeIdx < 0 || !timeMatch) continue;

    const startSec = parseTimestampToSec(timeMatch[1]);
    const endSec = parseTimestampToSec(timeMatch[2]);
    if (startSec === null || endSec === null) continue;

    const cueText = blockLines
      .slice(timeIdx + 1)
      .join('\n')
      .replace(/<\/?(?:i|b|u|s|font|c|v|lang|ruby|rt)(?:[^>]*?)>/gi, '')
      .replace(/<\d{2}:\d{2}:\d{2}\.\d{3}>/g, '')
      .trim();

    if (cueText) {
      cues.push({
        index: cues.length + 1,
        startSec,
        endSec,
        text: cueText,
      });
    }
  }

  return {
    cues,
    fullText: cues.map((c) => c.text).join('\n'),
  };
}

/**
 * Parse Fountain / Markdown / plain-text screenplays into scene blocks and episode splits.
 *
 * @param {string} rawText
 * @returns {{ text: string, scenes: Array<{ index: number, heading: string, locationType: string, location: string, timeOfDay: string, lineNumber: number, text: string }>, episodeSplits: Array<{ index: number, code: string, title: string, text: string }> }}
 */
export function parseFountainOrText(rawText) {
  const text = normalizeNewlines(rawText);
  const lines = text.split('\n');
  const episodeSplits = detectEpisodeSplits(text);

  const fountainHeadingRe =
    /^(?:#{1,4}\s*)?(INT\.?\/EXT\.?|EXT\.?\/INT\.?|I\/E\.?|INT\.?|EXT\.?|EST\.?)\s+(.+)$/i;
  const forcedFountainRe = /^\.([^\s.].+)$/;
  const cnSceneRe =
    /^(?:#{1,4}\s*)?(?:第\s*[0-9一二三四五六七八九十百]+\s*场|场\s*次?\s*[0-9一二三四五六七八九十百]+|Scene\s*\d+|S\d{1,3})\b[\s：:.\-—–]*(.*)$/i;

  const sceneStarts = [];
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.length > 140) continue;

    let heading = null;
    let locationType = '';
    let location = '';
    let timeOfDay = '';

    let m = trimmed.match(fountainHeadingRe);
    if (m) {
      locationType = m[1].toUpperCase().replace(/\.$/, '');
      const rest = m[2].trim();
      const dashParts = rest.split(/\s+[-—–]\s+/);
      location = dashParts[0].trim();
      timeOfDay = dashParts.length > 1 ? dashParts.slice(1).join(' - ').trim() : '';
      heading = `${locationType}. ${rest}`;
    } else if ((m = trimmed.match(forcedFountainRe))) {
      heading = m[1].trim();
      location = heading;
    } else if ((m = trimmed.match(cnSceneRe))) {
      heading = trimmed.replace(/^#{1,4}\s*/, '').trim();
      const rest = String(m[1] || '').trim();
      const todMatch = rest.match(/(日|夜|晨|黄昏|清晨|深夜|白天|夜晚|傍晚)/);
      const locTypeMatch = rest.match(/(内外|内|外)/);
      locationType = locTypeMatch ? locTypeMatch[1] : '';
      timeOfDay = todMatch ? todMatch[1] : '';
      location = rest;
    }

    if (heading) {
      sceneStarts.push({
        lineNumber: i + 1,
        lineIndex: i,
        heading,
        locationType,
        location,
        timeOfDay,
      });
    }
  }

  const scenes = sceneStarts.map((s, idx) => {
    const nextIdx = idx + 1 < sceneStarts.length ? sceneStarts[idx + 1].lineIndex : lines.length;
    const blockText = lines.slice(s.lineIndex, nextIdx).join('\n').trim();
    return {
      index: idx + 1,
      heading: s.heading,
      locationType: s.locationType,
      location: s.location,
      timeOfDay: s.timeOfDay,
      lineNumber: s.lineNumber,
      text: blockText,
    };
  });

  return {
    text,
    scenes,
    episodeSplits,
  };
}

function buildSummary({ text, paragraphs, scenes, episodeSplits, cues, rows, headers }) {
  const safeText = String(text || '');
  return {
    charCount: safeText.length,
    lineCount: safeText ? safeText.split('\n').length : 0,
    paragraphCount: Array.isArray(paragraphs) ? paragraphs.length : 0,
    sceneCount: Array.isArray(scenes) ? scenes.length : 0,
    episodeCount: Array.isArray(episodeSplits) ? episodeSplits.length : 0,
    cueCount: Array.isArray(cues) ? cues.length : 0,
    rowCount: Array.isArray(rows) ? rows.length : 0,
    colCount: Array.isArray(headers) ? headers.length : 0,
  };
}

/**
 * Unified document buffer parser dispatching by file extension.
 *
 * @param {string} fileName
 * @param {Buffer|Uint8Array|string} buffer
 */
export function parseDocumentBuffer(fileName, buffer) {
  const safeName = String(fileName || 'document.txt').trim();
  const ext = path.extname(safeName).toLowerCase();
  const buf = Buffer.isBuffer(buffer)
    ? buffer
    : typeof buffer === 'string'
      ? Buffer.from(buffer, 'utf8')
      : Buffer.from(buffer || []);

  const baseResult = {
    ok: true,
    format: ext.replace(/^\./, '') || 'txt',
    fileName: safeName,
    text: '',
    paragraphs: [],
    scenes: [],
    episodeSplits: [],
    cues: [],
    rows: [],
    headers: [],
    records: [],
    sheetName: null,
  };

  try {
    if (ext === '.docx') {
      const parsed = parseDocxBuffer(buf);
      const sceneParsed = parseFountainOrText(parsed.text);
      const result = {
        ...baseResult,
        format: 'docx',
        text: parsed.text,
        paragraphs: parsed.paragraphs,
        scenes: sceneParsed.scenes,
        episodeSplits: parsed.episodeSplits,
      };
      return { ...result, summary: buildSummary(result) };
    }

    if (ext === '.xlsx') {
      const parsed = parseXlsxBuffer(buf);
      const previewText = parsed.rows.map((r) => r.join('\t')).join('\n');
      const result = {
        ...baseResult,
        format: 'xlsx',
        text: previewText,
        rows: parsed.rows,
        headers: parsed.headers,
        records: parsed.records,
        sheetName: parsed.sheetName,
      };
      return { ...result, summary: buildSummary(result) };
    }

    if (ext === '.csv' || ext === '.tsv') {
      const parsed = parseCsvText(buf.toString('utf8'), ext === '.tsv' ? { delimiter: '\t' } : {});
      const previewText = parsed.rows.map((r) => r.join('\t')).join('\n');
      const result = {
        ...baseResult,
        format: ext === '.tsv' ? 'tsv' : 'csv',
        text: previewText,
        rows: parsed.rows,
        headers: parsed.headers,
        records: parsed.records,
      };
      return { ...result, summary: buildSummary(result) };
    }

    if (ext === '.srt' || ext === '.vtt' || ext === '.ass' || ext === '.ssa') {
      const parsed = parseSrtOrAssText(buf.toString('utf8'));
      const result = {
        ...baseResult,
        format: ext.slice(1),
        text: parsed.fullText,
        cues: parsed.cues,
      };
      return { ...result, summary: buildSummary(result) };
    }

    if (ext === '.pdf') {
      // Lightweight pure-Node PDF literal text fallback (uncompressed text operators)
      const latin = buf.toString('latin1');
      const extracted = [];
      const tjRe = /\(([^()\\]{1,500})\)\s*Tj/g;
      let m;
      while ((m = tjRe.exec(latin)) !== null) {
        const chunk = m[1].replace(/[^\x20-\x7E\u4e00-\u9fff\n\t]/g, '').trim();
        if (chunk) extracted.push(chunk);
      }
      const text = extracted.join('\n');
      const sceneParsed = text ? parseFountainOrText(text) : { scenes: [], episodeSplits: [] };
      const result = {
        ...baseResult,
        format: 'pdf',
        text,
        scenes: sceneParsed.scenes,
        episodeSplits: sceneParsed.episodeSplits,
        note: text
          ? 'PDF text extracted from uncompressed streams'
          : 'PDF contains compressed/scanned streams; export as .docx or .txt for full fidelity',
      };
      return { ...result, summary: buildSummary(result) };
    }

    // Default: Fountain / Markdown / TXT screenplay
    const parsed = parseFountainOrText(buf.toString('utf8'));
    const paragraphs = parsed.text
      .split('\n')
      .map((l) => l.trimEnd())
      .filter((l) => l.trim().length > 0);
    const result = {
      ...baseResult,
      format: ext ? ext.slice(1) : 'txt',
      text: parsed.text,
      paragraphs,
      scenes: parsed.scenes,
      episodeSplits: parsed.episodeSplits,
    };
    return { ...result, summary: buildSummary(result) };
  } catch (err) {
    return {
      ...baseResult,
      ok: false,
      error: err?.message || String(err),
      summary: buildSummary(baseResult),
    };
  }
}

/**
 * Read a local document file from disk and parse it using `parseDocumentBuffer`.
 *
 * @param {string} absPath
 */
export function parseLocalDocumentFile(absPath) {
  const resolved = path.resolve(String(absPath || '').trim());
  if (!resolved || !fs.existsSync(resolved)) {
    return {
      ok: false,
      format: 'unknown',
      fileName: path.basename(resolved || ''),
      absPath: resolved,
      error: `File not found: ${resolved}`,
      text: '',
      paragraphs: [],
      scenes: [],
      episodeSplits: [],
      cues: [],
      rows: [],
      headers: [],
      records: [],
      sheetName: null,
      summary: buildSummary({}),
    };
  }
  const stat = fs.statSync(resolved);
  if (!stat.isFile()) {
    return {
      ok: false,
      format: 'unknown',
      fileName: path.basename(resolved),
      absPath: resolved,
      error: `Path is not a file: ${resolved}`,
      text: '',
      paragraphs: [],
      scenes: [],
      episodeSplits: [],
      cues: [],
      rows: [],
      headers: [],
      records: [],
      sheetName: null,
      summary: buildSummary({}),
    };
  }
  const buffer = fs.readFileSync(resolved);
  return {
    ...parseDocumentBuffer(path.basename(resolved), buffer),
    absPath: resolved,
    sizeBytes: stat.size,
  };
}
