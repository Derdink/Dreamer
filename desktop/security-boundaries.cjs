'use strict';

const path = require('node:path');

function validateCloneUrl(value) {
  if (typeof value !== 'string' || value.length > 2048 || /[\u0000-\u0020\u007f]/.test(value) || value.startsWith('-')) throw Error('Enter a valid HTTPS or SSH Git repository URL.');
  if (/^https:\/\//i.test(value)) {
    let url; try { url = new URL(value); } catch { throw Error('Enter a valid HTTPS Git repository URL.'); }
    if (url.protocol !== 'https:' || url.username || url.password || url.hash || !url.hostname) throw Error('Git HTTPS URLs must not contain credentials or fragments.');
    return url.href;
  }
  if (/^ssh:\/\//i.test(value)) {
    let url; try { url = new URL(value); } catch { throw Error('Enter a valid SSH Git repository URL.'); }
    if (url.protocol !== 'ssh:' || url.password || url.hash || !url.hostname || (url.username && url.username !== 'git')) throw Error('Git SSH URLs must use a host and optional git user, without password or fragment.');
    return url.href;
  }
  if (/^git@[A-Za-z0-9.-]+:[A-Za-z0-9._/-]+(?:\.git)?$/i.test(value) && !value.includes('..')) return value;
  throw Error('Only HTTPS and SSH Git repositories are supported. Local paths and custom Git protocols are not accepted.');
}

function validateAgentGitUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) throw Error('Enter a valid HTTPS, SSH, or local file Git URL.');
  if (/^file:\/\//i.test(value)) {
    let url; try { url = new URL(value); } catch { throw Error('Enter a valid local file Git URL.'); }
    if (url.protocol !== 'file:' || (url.hostname && url.hostname !== 'localhost') || url.search || url.hash || /[\u0000-\u001f\u007f]/.test(value)) throw Error('Local Git URLs must point to a local path without query or fragment.');
    return url.href;
  }
  return validateCloneUrl(value);
}

function validateGitRef(value) {
  if (value === '' || value === undefined || value === null) return '';
  if (typeof value !== 'string' || value.length > 256 || !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(value) || value.includes('..') || value.includes('//') || value.includes('@{') || value.endsWith('/') || value.endsWith('.') || value.split('/').some(part => !part || part === '.' || part === '..' || part.startsWith('.') || part.endsWith('.lock'))) throw Error('Enter a valid branch or tag name.');
  return value;
}

function cloneFolderName(value) {
  let source = value.startsWith('git@') ? value.split(':').pop() : new URL(value).pathname.split('/').filter(Boolean).pop() || '';
  try { source = decodeURIComponent(source); } catch {}
  source = source.replace(/\.git$/i, '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').replace(/[. ]+$/, '').trim();
  if (!source || source === '.' || source === '..' || /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i.test(source)) throw Error('Could not derive a safe folder name from that repository URL.');
  return source.slice(0, 100);
}

function safeOpenUrl(value) {
  if (typeof value !== 'string' || value.length > 2048 || /[\u0000-\u001f\u007f]/.test(value)) return null;
  let url; try { url = new URL(value); } catch { return null; }
  const local = ['localhost', '127.0.0.1', '[::1]', '::1'].includes(url.hostname.toLowerCase());
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) || url.username || url.password) return null;
  return url.href;
}

function safeProjectLogo(value) {
  if (typeof value !== 'string' || value.length > 1024 || /[\u0000-\u001f\u007f?#%]/.test(value) || value.includes('\\') || value.startsWith('/') || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(value)) return false;
  if (value.split('/').some(part => !part || part === '.' || part === '..')) return false;
  return /\.(?:png|jpe?g|webp|gif|svg|ico)$/i.test(value);
}

function isContained(root, candidate) {
  const relative = path.relative(path.resolve(root), path.resolve(candidate));
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

module.exports = { validateCloneUrl, validateAgentGitUrl, validateGitRef, cloneFolderName, safeOpenUrl, safeProjectLogo, isContained };
