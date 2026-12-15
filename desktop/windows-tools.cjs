'use strict';

const path = require('node:path');
const fsSync = require('node:fs');
const { spawnSync } = require('node:child_process');

function windowsTool(name, env = process.env) {
  if (process.platform !== 'win32') return name;
  const root = env.SystemRoot || env.WINDIR || process.env.SystemRoot || process.env.WINDIR;
  if (!root || !path.win32.isAbsolute(root)) throw Error('Windows system directory is unavailable.');
  const lower = String(name).toLowerCase();
  if (lower === 'powershell.exe') return path.win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  if (!['where.exe', 'netstat.exe', 'cmd.exe', 'taskkill.exe'].includes(lower)) throw Error('Unsupported Windows system executable.');
  return path.win32.join(root, 'System32', lower);
}

function inside(root, candidate) { const relative=path.win32.relative(path.win32.resolve(root),path.win32.resolve(candidate));return relative===''||(relative!=='..'&&!relative.startsWith('..\\')&&!path.win32.isAbsolute(relative)); }
function resolveSystemExecutable(name,{env=process.env,excludedRoots=[],platform=process.platform}={}) {
  if(platform!=='win32')return name.replace(/\.exe$/i,'');
  if(typeof name!=='string'||!/^[a-z0-9_.-]+$/i.test(name))throw Error('Invalid Windows system tool name.');
  const root=env.SystemRoot||env.WINDIR||process.env.SystemRoot||process.env.WINDIR;
  if(!root||!path.win32.isAbsolute(root))throw Error('Windows system directory is unavailable.');
  const where=path.win32.join(root,'System32','where.exe');
  const result=spawnSync(where,[name],{encoding:'utf8',windowsHide:true,shell:false,timeout:3000,maxBuffer:32768,cwd:path.win32.join(root,'System32'),env});
  if(result.error||result.status!==0)throw Error(`Windows could not locate ${name}.`);
  const blocked=excludedRoots.filter(Boolean),candidates=(result.stdout||'').split(/\r?\n/).map(value=>value.trim()).filter(value=>/\.exe$/i.test(value));
  for(const candidate of candidates){if(blocked.some(base=>inside(base,candidate)))continue;try{const info=fsSync.lstatSync(candidate),real=fsSync.realpathSync(candidate);if(!info.isFile()||info.isSymbolicLink()||blocked.some(base=>inside(base,real)))continue;return real}catch{}}
  throw Error(`No trusted system ${name} executable was found outside project folders.`);
}
module.exports = { windowsTool, resolveSystemExecutable, inside };
