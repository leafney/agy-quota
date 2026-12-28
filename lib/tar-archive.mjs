import { chmodSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, relative, resolve, sep } from 'node:path';
import { deflateRawSync, gunzipSync, gzipSync } from 'node:zlib';

const TAR_BLOCK_SIZE = 512;
const DEFAULT_MAX_TOTAL_BYTES = 20 * 1024 * 1024;
const DEFAULT_MAX_FILES = 500;

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(buffer) {
  let c = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    c = CRC32_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export function validateArchiveEntryPath(rawPath) {
  if (typeof rawPath !== 'string' || !rawPath.trim()) {
    throw new Error('Archive entry has empty path');
  }
  if (rawPath.includes('\0')) {
    throw new Error(`Archive entry path contains null byte: ${rawPath}`);
  }
  const normalizedSlashes = rawPath.replace(/\\/g, '/');
  if (normalizedSlashes.startsWith('/')) {
    throw new Error(`Archive entry must not use absolute path: ${rawPath}`);
  }
  if (/^[a-zA-Z]:/.test(normalizedSlashes)) {
    throw new Error(`Archive entry must not use drive letter path: ${rawPath}`);
  }
  const parts = normalizedSlashes.split('/').filter(part => part.length > 0 && part !== '.');
  if (!parts.length) return '';
  for (const part of parts) {
    if (part === '..') {
      throw new Error(`Archive entry contains path traversal: ${rawPath}`);
    }
  }
  return parts.join('/');
}

function writeStringField(buf, offset, length, value) {
  const bytes = Buffer.from(String(value || ''), 'utf8');
  bytes.copy(buf, offset, 0, Math.min(bytes.length, length));
}

function writeOctalField(buf, offset, length, value) {
  const octal = Math.max(0, Math.floor(Number(value) || 0)).toString(8);
  const str = `${octal.padStart(length - 1, '0')}\0`;
  writeStringField(buf, offset, length, str);
}

function buildTarHeader({ name, size = 0, mode = 0o644, mtime = 0, typeflag = '0' }) {
  const header = Buffer.alloc(TAR_BLOCK_SIZE, 0);
  const nameBytes = Buffer.from(name, 'utf8');
  if (nameBytes.length <= 100) {
    nameBytes.copy(header, 0);
  } else {
    const splitIdx = name.lastIndexOf('/');
    const prefix = splitIdx > 0 ? name.slice(0, splitIdx) : '';
    const base = splitIdx > 0 ? name.slice(splitIdx + 1) : name;
    const prefixBytes = Buffer.from(prefix, 'utf8');
    const baseBytes = Buffer.from(base, 'utf8');
    if (prefixBytes.length <= 155 && baseBytes.length <= 100) {
      baseBytes.copy(header, 0);
      prefixBytes.copy(header, 345);
    } else {
      // Fallback truncated name when PAX header carries full path
      baseBytes.copy(header, 0, 0, Math.min(baseBytes.length, 100));
    }
  }

  writeOctalField(header, 100, 8, mode & 0o777);
  writeOctalField(header, 108, 8, 0);
  writeOctalField(header, 116, 8, 0);
  writeOctalField(header, 124, 12, size);
  writeOctalField(header, 136, 12, Math.floor(mtime));
  header.fill(0x20, 148, 156); // checksum placeholder spaces
  header[156] = String(typeflag).charCodeAt(0);
  writeStringField(header, 257, 6, 'ustar\0');
  writeStringField(header, 263, 2, '00');

  let checksum = 0;
  for (let i = 0; i < TAR_BLOCK_SIZE; i++) checksum += header[i];
  const chkStr = `${checksum.toString(8).padStart(6, '0')}\0 `;
  writeStringField(header, 148, 8, chkStr);
  return header;
}

function buildPaxRecord(key, value) {
  const body = ` ${key}=${value}\n`;
  let totalLen = Buffer.byteLength(body, 'utf8') + 1;
  while (true) {
    const candidate = `${totalLen}${body}`;
    const actualLen = Buffer.byteLength(candidate, 'utf8');
    if (actualLen === totalLen) return Buffer.from(candidate, 'utf8');
    totalLen = actualLen;
  }
}

function padTarData(data) {
  const remainder = data.length % TAR_BLOCK_SIZE;
  if (remainder === 0) return data;
  return Buffer.concat([data, Buffer.alloc(TAR_BLOCK_SIZE - remainder, 0)]);
}

function parseOctal(buf, offset, length) {
  const raw = buf.toString('utf8', offset, offset + length).replace(/\0.*$/, '').trim();
  if (!raw) return 0;
  const parsed = parseInt(raw, 8);
  return Number.isFinite(parsed) ? parsed : 0;
}

function parseString(buf, offset, length) {
  return buf.toString('utf8', offset, offset + length).replace(/\0.*$/, '');
}

function parsePaxRecords(data) {
  const records = {};
  const text = data.toString('utf8');
  let idx = 0;
  while (idx < text.length) {
    const sp = text.indexOf(' ', idx);
    if (sp < 0) break;
    const len = Number(text.slice(idx, sp));
    if (!Number.isInteger(len) || len <= 0) break;
    const line = text.slice(sp + 1, idx + len).replace(/\n$/, '');
    const eq = line.indexOf('=');
    if (eq > 0) {
      records[line.slice(0, eq)] = line.slice(eq + 1);
    }
    idx += len;
  }
  return records;
}

function isZeroBlock(buf, offset) {
  for (let i = 0; i < TAR_BLOCK_SIZE; i++) {
    if (buf[offset + i] !== 0) return false;
  }
  return true;
}

export function collectDirectoryEntries(sourceDir, { prefix = '' } = {}) {
  const absRoot = resolve(sourceDir);
  const cleanPrefix = prefix ? validateArchiveEntryPath(prefix) : '';
  const entries = [];

  function walk(currentDir) {
    const items = readdirSync(currentDir, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const item of items) {
      const fullPath = join(currentDir, item.name);
      const rel = relative(absRoot, fullPath).split(sep).join('/');
      const entryPath = cleanPrefix ? `${cleanPrefix}/${rel}` : rel;
      const st = statSync(fullPath);
      if (item.isDirectory()) {
        entries.push({
          name: `${entryPath}/`,
          type: 'directory',
          mode: 0o755,
          mtime: Math.floor(st.mtimeMs / 1000),
          data: Buffer.alloc(0)
        });
        walk(fullPath);
      } else if (item.isFile()) {
        const executable = (st.mode & 0o111) !== 0 || entryPath.endsWith('.sh');
        entries.push({
          name: entryPath,
          type: 'file',
          mode: executable ? 0o755 : 0o644,
          mtime: Math.floor(st.mtimeMs / 1000),
          data: readFileSync(fullPath)
        });
      }
    }
  }

  walk(absRoot);
  return entries;
}

export function createTarGzBuffer(entries = []) {
  const chunks = [];
  for (const entry of entries) {
    const safeName = validateArchiveEntryPath(entry.name);
    if (!safeName) continue;
    const isDir = entry.type === 'directory' || String(entry.name).endsWith('/');
    const tarName = isDir ? `${safeName}/` : safeName;
    const data = isDir ? Buffer.alloc(0) : Buffer.from(entry.data || Buffer.alloc(0));
    const mode = entry.mode ?? (isDir ? 0o755 : 0o644);
    const mtime = entry.mtime ?? Math.floor(Date.now() / 1000);

    const needsPax = Buffer.byteLength(tarName, 'utf8') > 100 || /[^\x20-\x7e]/.test(tarName);
    if (needsPax) {
      const paxData = buildPaxRecord('path', tarName);
      chunks.push(buildTarHeader({
        name: `PaxHeader/${posix.basename(safeName).slice(0, 80)}`,
        size: paxData.length,
        mode: 0o644,
        mtime,
        typeflag: 'x'
      }));
      chunks.push(padTarData(paxData));
    }

    chunks.push(buildTarHeader({
      name: tarName,
      size: data.length,
      mode,
      mtime,
      typeflag: isDir ? '5' : '0'
    }));
    if (data.length > 0) {
      chunks.push(padTarData(data));
    }
  }
  chunks.push(Buffer.alloc(TAR_BLOCK_SIZE * 2, 0));
  return gzipSync(Buffer.concat(chunks), { level: 9 });
}

export function createTarGzFromDir(sourceDir, outputFile, { prefix = '' } = {}) {
  const entries = collectDirectoryEntries(sourceDir, { prefix });
  const gz = createTarGzBuffer(entries);
  if (outputFile) {
    mkdirSync(dirname(outputFile), { recursive: true });
    writeFileSync(outputFile, gz);
  }
  return gz;
}

export function extractTarGz(tarGzInput, destDir, {
  maxTotalBytes = DEFAULT_MAX_TOTAL_BYTES,
  maxFiles = DEFAULT_MAX_FILES,
  platform = process.platform
} = {}) {
  const gzBuf = Buffer.isBuffer(tarGzInput) ? tarGzInput : readFileSync(tarGzInput);
  const tarBuf = gunzipSync(gzBuf);
  const absDest = resolve(destDir);
  mkdirSync(absDest, { recursive: true });

  let offset = 0;
  let fileCount = 0;
  let totalBytes = 0;
  let nextPax = null;
  let nextLongName = null;
  const extractedFiles = [];

  while (offset + TAR_BLOCK_SIZE <= tarBuf.length) {
    if (isZeroBlock(tarBuf, offset)) break;

    const rawName = parseString(tarBuf, offset, 100);
    const mode = parseOctal(tarBuf, offset + 100, 8);
    const size = parseOctal(tarBuf, offset + 124, 12);
    const typeflag = String.fromCharCode(tarBuf[offset + 156] || 0x30);
    const prefix = parseString(tarBuf, offset + 345, 155);
    const dataStart = offset + TAR_BLOCK_SIZE;
    const dataEnd = dataStart + size;
    if (dataEnd > tarBuf.length) {
      throw new Error('Truncated tar archive entry');
    }
    const dataSlice = tarBuf.subarray(dataStart, dataEnd);
    const paddedBlocks = Math.ceil(size / TAR_BLOCK_SIZE) * TAR_BLOCK_SIZE;
    offset = dataStart + paddedBlocks;

    if (typeflag === 'x') {
      nextPax = parsePaxRecords(dataSlice);
      continue;
    }
    if (typeflag === 'g') {
      continue;
    }
    if (typeflag === 'L') {
      nextLongName = dataSlice.toString('utf8').replace(/\0.*$/, '');
      continue;
    }

    const fullName = nextPax?.path
      || nextLongName
      || (prefix ? `${prefix}/${rawName}` : rawName);
    nextPax = null;
    nextLongName = null;

    if (typeflag === '1' || typeflag === '2') {
      throw new Error(`Archive links are not permitted: ${fullName}`);
    }
    if (typeflag !== '0' && typeflag !== '\0' && typeflag !== '5') {
      throw new Error(`Unsupported tar entry type "${typeflag}": ${fullName}`);
    }

    const safeRel = validateArchiveEntryPath(fullName);
    if (!safeRel) continue;

    const targetPath = resolve(absDest, ...safeRel.split('/'));
    if (targetPath !== absDest && !targetPath.startsWith(absDest + sep)) {
      throw new Error(`Archive entry escapes destination directory: ${fullName}`);
    }

    if (typeflag === '5' || fullName.endsWith('/')) {
      mkdirSync(targetPath, { recursive: true });
      continue;
    }

    fileCount += 1;
    if (fileCount > maxFiles) {
      throw new Error(`Archive exceeds maximum file limit (${maxFiles})`);
    }
    totalBytes += size;
    if (totalBytes > maxTotalBytes) {
      throw new Error(`Archive exceeds maximum size limit (${maxTotalBytes} bytes)`);
    }

    mkdirSync(dirname(targetPath), { recursive: true });
    writeFileSync(targetPath, dataSlice);
    if (platform !== 'win32' && (mode & 0o111) !== 0) {
      try { chmodSync(targetPath, 0o755); } catch {}
    }
    extractedFiles.push(safeRel);
  }

  return { destDir: absDest, files: extractedFiles, totalBytes };
}

function dosDateTime(unixSec) {
  const d = new Date((unixSec || Math.floor(Date.now() / 1000)) * 1000);
  const year = Math.max(1980, d.getUTCFullYear());
  const dosTime = ((d.getUTCHours() & 0x1f) << 11) | ((d.getUTCMinutes() & 0x3f) << 5) | ((d.getUTCSeconds() >> 1) & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | (((d.getUTCMonth() + 1) & 0x0f) << 5) | (d.getUTCDate() & 0x1f);
  return { dosTime, dosDate };
}

export function createZipBuffer(entries = []) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const safeName = validateArchiveEntryPath(entry.name);
    if (!safeName) continue;
    const isDir = entry.type === 'directory' || String(entry.name).endsWith('/');
    const zipName = isDir ? `${safeName}/` : safeName;
    const nameBuf = Buffer.from(zipName, 'utf8');
    const rawData = isDir ? Buffer.alloc(0) : Buffer.from(entry.data || Buffer.alloc(0));
    const compressed = isDir ? Buffer.alloc(0) : deflateRawSync(rawData, { level: 9 });
    const method = isDir ? 0 : 8;
    const checksum = isDir ? 0 : crc32(rawData);
    const { dosTime, dosDate } = dosDateTime(entry.mtime);
    const unixMode = isDir ? (0o040755 << 16) : (((0o100000 | ((entry.mode ?? 0o644) & 0o777)) << 16) >>> 0);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 flag
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(rawData.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE((3 << 8) | 20, 4); // Unix + v2.0
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(rawData.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(unixMode >>> 0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const entryCount = centralParts.length / 2;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entryCount, 8);
  eocd.writeUInt16LE(entryCount, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

export function createZipFromDir(sourceDir, outputFile, { prefix = '' } = {}) {
  const entries = collectDirectoryEntries(sourceDir, { prefix });
  const zip = createZipBuffer(entries);
  if (outputFile) {
    mkdirSync(dirname(outputFile), { recursive: true });
    writeFileSync(outputFile, zip);
  }
  return zip;
}
