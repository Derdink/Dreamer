'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { TextDecoder } = require('node:util');

const decoder = new TextDecoder('utf-8', { fatal: true });
function textField(buffer) { const end = buffer.indexOf(0); return decoder.decode(end < 0 ? buffer : buffer.subarray(0, end)); }
function safeRelative(name) {
  if (typeof name !== 'string' || !name || name.length > 1024 || name.includes('\\') || /[\u0000-\u001f\u007f]/.test(name) || name.startsWith('/') || /^[A-Za-z]:/.test(name)) return null;
  const parts = name.replace(/\/+$/, '').split('/');
  if (!parts.length || parts.some(part => !part || part === '.' || part === '..')) return null;
  return parts.join(path.sep);
}
function readOctal(buffer, start, end) {
  const value = buffer.subarray(start, end).toString('ascii').replace(/\0.*$/, '').trim();
  if (!value) return 0;
  if (!/^[0-7]+$/.test(value)) throw Error('Git archive contains an unsupported file size.');
  const result = parseInt(value, 8);
  if (!Number.isSafeInteger(result) || result < 0) throw Error('Git archive contains an invalid file size.');
  return result;
}
function verifyHeader(header) {
  const expected = readOctal(header, 148, 156); let sum = 0;
  for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : header[i];
  if (sum !== expected) throw Error('Git archive contains an invalid tar header.');
}
function parsePax(data) {
  const result = {}; let offset = 0;
  while (offset < data.length) {
    const space = data.indexOf(32, offset); if (space < 0) throw Error('Git archive contains invalid extended metadata.');
    const lengthText = data.subarray(offset, space).toString('ascii');
    if (!/^\d+$/.test(lengthText)) throw Error('Git archive contains invalid extended metadata.');
    const length = Number(lengthText), end = offset + length;
    if (length < space - offset + 4 || end > data.length || data[end - 1] !== 10) throw Error('Git archive contains invalid extended metadata.');
    const row = data.subarray(space + 1, end - 1).toString('utf8'), equal = row.indexOf('=');
    if (equal > 0) result[row.slice(0, equal)] = row.slice(equal + 1);
    offset = end;
  }
  return result;
}
function pathInside(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

class TarReader {
  constructor(readable) { this.iterator = readable[Symbol.asyncIterator](); this.buffer = Buffer.alloc(0); this.done = false; }
  async ensure(length) {
    while (this.buffer.length < length && !this.done) {
      const item = await this.iterator.next(); this.done = item.done;
      if (!item.done && item.value?.length) this.buffer = this.buffer.length ? Buffer.concat([this.buffer, item.value]) : Buffer.from(item.value);
    }
    return this.buffer.length >= length;
  }
  async read(length) {
    if (!await this.ensure(length)) throw Error('Git archive ended unexpectedly.');
    const value = this.buffer.subarray(0, length); this.buffer = this.buffer.subarray(length); return value;
  }
  async copyTo(handle, length, account) {
    let remaining = length;
    while (remaining) {
      if (!await this.ensure(1)) throw Error('Git archive ended inside a file.');
      const count = Math.min(remaining, this.buffer.length, 64 * 1024), chunk = this.buffer.subarray(0, count);
      let offset = 0;
      while (offset < chunk.length) { const written = await handle.write(chunk, offset, chunk.length - offset, null); if (!written.bytesWritten) throw Error('Could not write an imported file.'); offset += written.bytesWritten; }
      this.buffer = this.buffer.subarray(count); remaining -= count; account(count);
    }
  }
}

async function extractGitArchive(readable, destination, { maxEntries = 100_000, maxFileBytes = 256 * 1024 * 1024, maxTotalBytes = 2 * 1024 * 1024 * 1024 } = {}) {
  const root = path.resolve(destination), rootReal = await fs.realpath(root), rootInfo = await fs.lstat(root);
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink() || rootReal !== root) throw Error('Git archive destination must be a real directory.');
  const reader = new TarReader(readable); let entries = 0, total = 0, writtenFiles = 0, pendingPax = null, ended = false;
  while (!ended) {
    if (!await reader.ensure(512)) throw Error('Git archive ended before its terminator.');
    const header = await reader.read(512);
    if (header.every(byte => byte === 0)) { ended = true; break; }
    verifyHeader(header); if (++entries > maxEntries) throw Error('Git archive exceeds the 100,000 entry limit.');
    const name = textField(header.subarray(0, 100)), prefix = textField(header.subarray(345, 500));
    const rawName = prefix ? `${prefix}/${name}` : name, type = String.fromCharCode(header[156] || 48), size = readOctal(header, 124, 136);
    if (type === 'g') {
      // Git's standard tar writer emits a global PAX comment header. Validate
      // and consume it, but deliberately ignore global path/size/link metadata
      // so it can never redirect or reshape extracted entries.
      if (size > 64 * 1024) throw Error('Git archive global metadata exceeds the safe limit.');
      const global = parsePax(await reader.read(size));
      if (global.path !== undefined || global.linkpath !== undefined || global.size !== undefined) throw Error('Git archive global path metadata is not accepted.');
      await reader.read((512 - size % 512) % 512); continue;
    }
    if (type === 'x') {
      if (size > 64 * 1024) throw Error('Git archive extended metadata exceeds the safe limit.');
      pendingPax = parsePax(await reader.read(size)); await reader.read((512 - size % 512) % 512); continue;
    }
    const pax = pendingPax || {}; pendingPax = null;
    const entryName = typeof pax.path === 'string' ? pax.path : rawName;
    if (pax.size !== undefined && Number(pax.size) !== size) throw Error('Git archive contains inconsistent file metadata.');
    const relative = safeRelative(entryName);
    if (!relative) throw Error('Git archive contains a path that is not safely inside the project.');
    const file = path.resolve(root, relative);
    if (!pathInside(root, file)) throw Error('Git archive path escapes its destination.');
    if (type === '5') {
      if (size) throw Error('Git archive directory entry contains unexpected data.');
      const dirInfo = await fs.lstat(file).catch(error => error.code === 'ENOENT' ? null : Promise.reject(error));
      if (dirInfo?.isSymbolicLink() || (dirInfo && !dirInfo.isDirectory())) throw Error('Git archive conflicts with an existing path.');
      await fs.mkdir(file, { recursive: true }); continue;
    }
    if (type !== '0' && type !== '\0') throw Error('Git archive contains a link or special file; Dreamer does not extract those entries.');
    if (size > maxFileBytes || total + size > maxTotalBytes) throw Error('Git archive exceeds its safe extraction limit.');
    await fs.mkdir(path.dirname(file), { recursive: true });
    const parentReal = await fs.realpath(path.dirname(file));
    if (!pathInside(rootReal, parentReal)) throw Error('Git archive parent resolves outside the project.');
    const handle = await fs.open(file, 'wx');
    try { await reader.copyTo(handle, size, count => { total += count; }); } finally { await handle.close(); }
    await reader.read((512 - size % 512) % 512); writtenFiles++;
  }
  if (pendingPax || !writtenFiles) throw Error('Git archive did not contain a complete project.');
  while (await reader.ensure(1)) { if (reader.buffer.some(byte => byte !== 0)) throw Error('Git archive contains trailing data.'); reader.buffer = Buffer.alloc(0); }
  return { entries, writtenFiles, totalBytes: total };
}

module.exports = { extractGitArchive, safeRelative, parsePax };
