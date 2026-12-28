import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import {
  createTarGzBuffer,
  createTarGzFromDir,
  createZipFromDir,
  extractTarGz,
  validateArchiveEntryPath
} from '../lib/tar-archive.mjs';

function makeRawTarEntry({ name, typeflag = '0', data = Buffer.alloc(0) }) {
  const header = Buffer.alloc(512, 0);
  Buffer.from(name, 'utf8').copy(header, 0, 0, Math.min(100, Buffer.byteLength(name)));
  Buffer.from('0000644\0', 'utf8').copy(header, 100);
  Buffer.from('0000000\0', 'utf8').copy(header, 108);
  Buffer.from('0000000\0', 'utf8').copy(header, 116);
  Buffer.from(`${data.length.toString(8).padStart(11, '0')}\0`, 'utf8').copy(header, 124);
  Buffer.from('00000000000\0', 'utf8').copy(header, 136);
  header.fill(0x20, 148, 156);
  header[156] = typeflag.charCodeAt(0);
  Buffer.from('ustar\0', 'utf8').copy(header, 257);
  Buffer.from('00', 'utf8').copy(header, 263);
  let sum = 0;
  for (let i = 0; i < 512; i++) sum += header[i];
  Buffer.from(`${sum.toString(8).padStart(6, '0')}\0 `, 'utf8').copy(header, 148);
  const padLen = data.length % 512 === 0 ? 0 : 512 - (data.length % 512);
  return gzipSync(Buffer.concat([header, data, Buffer.alloc(padLen), Buffer.alloc(1024)]));
}

test('validateArchiveEntryPath blocks traversal, absolute paths, and Windows drive letters', () => {
  assert.equal(validateArchiveEntryPath('agy-quota/lib/index.mjs'), 'agy-quota/lib/index.mjs');
  assert.equal(validateArchiveEntryPath('./nested/file.json'), 'nested/file.json');
  assert.throws(() => validateArchiveEntryPath('../escape.txt'), /path traversal/i);
  assert.throws(() => validateArchiveEntryPath('a/b/../../escape.txt'), /path traversal/i);
  assert.throws(() => validateArchiveEntryPath('/etc/passwd'), /absolute path/i);
  assert.throws(() => validateArchiveEntryPath('C:\\Windows\\system32\\cmd.exe'), /drive letter/i);
  assert.throws(() => validateArchiveEntryPath('foo\0bar'), /null byte/i);
});

test('createTarGzFromDir and extractTarGz round-trip nested files, long names, and permissions', () => {
  const work = mkdtempSync(join(tmpdir(), 'agy-tar-test-'));
  try {
    const src = join(work, 'src');
    const out = join(work, 'out');
    const deepDir = join(src, 'very', 'long', 'nested', 'directory', 'segment-alpha-beta-gamma-delta-epsilon-zeta-eta-theta-iota');
    mkdirSync(deepDir, { recursive: true });
    writeFileSync(join(src, 'plugin.json'), JSON.stringify({ name: 'agy-quota', version: '1.2.0' }));
    writeFileSync(join(src, 'install.sh'), '#!/usr/bin/env sh\necho ok\n');
    chmodSync(join(src, 'install.sh'), 0o755);
    writeFileSync(join(deepDir, '说明-payload-file-with-very-long-name-to-trigger-pax-header.txt'), 'hello utf8 世界');

    const tarPath = join(work, 'bundle.tar.gz');
    createTarGzFromDir(src, tarPath, { prefix: 'agy-quota-v1.2.0' });
    const res = extractTarGz(tarPath, out);

    assert.equal(res.files.length, 3);
    assert.equal(
      readFileSync(join(out, 'agy-quota-v1.2.0', 'plugin.json'), 'utf8'),
      JSON.stringify({ name: 'agy-quota', version: '1.2.0' })
    );
    assert.equal(
      readFileSync(
        join(out, 'agy-quota-v1.2.0', 'very', 'long', 'nested', 'directory', 'segment-alpha-beta-gamma-delta-epsilon-zeta-eta-theta-iota', '说明-payload-file-with-very-long-name-to-trigger-pax-header.txt'),
        'utf8'
      ),
      'hello utf8 世界'
    );
    if (process.platform !== 'win32') {
      const mode = statSync(join(out, 'agy-quota-v1.2.0', 'install.sh')).mode & 0o111;
      assert.ok(mode !== 0, 'install.sh should retain executable bit');
    }

    const zipPath = join(work, 'bundle.zip');
    const zipBuf = createZipFromDir(src, zipPath, { prefix: 'agy-quota-v1.2.0' });
    assert.equal(existsSync(zipPath), true);
    assert.equal(zipBuf.readUInt32LE(0), 0x04034b50); // ZIP local file header
    assert.equal(zipBuf.readUInt32LE(zipBuf.length - 22), 0x06054b50); // ZIP EOCD
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test('extractTarGz rejects malicious traversal, symlinks, and oversized archives', () => {
  const work = mkdtempSync(join(tmpdir(), 'agy-tar-sec-'));
  try {
    const evilTraversal = makeRawTarEntry({ name: '../evil.txt', data: Buffer.from('bad') });
    assert.throws(() => extractTarGz(evilTraversal, join(work, 'd1')), /path traversal/i);

    const evilSymlink = makeRawTarEntry({ name: 'link', typeflag: '2' });
    assert.throws(() => extractTarGz(evilSymlink, join(work, 'd2')), /links are not permitted/i);

    const validSmall = createTarGzBuffer([{ name: 'a.txt', type: 'file', data: Buffer.from('1234567890') }]);
    assert.throws(
      () => extractTarGz(validSmall, join(work, 'd3'), { maxTotalBytes: 5 }),
      /maximum size limit/i
    );
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
