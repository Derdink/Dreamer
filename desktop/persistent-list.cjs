const fs = require('node:fs/promises');
const path = require('node:path');

async function parseList(file) {
  const value = JSON.parse(await fs.readFile(file, 'utf8'));
  if (!Array.isArray(value)) throw new Error(`${path.basename(file)} must contain a list.`);
  return value;
}

async function readList(file) {
  try { return await parseList(file); }
  catch (primaryError) {
    try { return await parseList(`${file}.bak`); }
    catch (backupError) {
      if (primaryError.code === 'ENOENT' && backupError.code === 'ENOENT') return [];
      throw new Error(`Could not read ${path.basename(file)} or its recovery copy: ${primaryError.message}; ${backupError.message}`);
    }
  }
}

async function writeList(file, rows) {
  if (!Array.isArray(rows)) throw new Error(`${path.basename(file)} must contain a list.`);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  const backupTemporary = `${file}.${process.pid}.bak.tmp`;
  try {
    try {
      await parseList(file);
      await fs.copyFile(file, backupTemporary);
      await fs.rename(backupTemporary, `${file}.bak`);
    } catch (error) { if (error.code !== 'ENOENT' && !(error instanceof SyntaxError) && !/must contain a list/.test(error.message)) throw error; }
    await fs.writeFile(temporary, JSON.stringify(rows, null, 2));
    await fs.rename(temporary, file);
  } finally {
    await Promise.allSettled([fs.rm(temporary, { force: true }), fs.rm(backupTemporary, { force: true })]);
  }
}

module.exports = { readList, writeList };
