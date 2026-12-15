import fs from 'node:fs/promises';
import path from 'node:path';

const roots = ['src', 'desktop', 'scripts', 'docs', 'assets'];
const rootFiles = ['README.md', 'BRAND.md', 'SECURITY.md', 'SECURITY-REMEDIATION.md', 'NETWORK-BOUNDARIES.md', 'THREAT-MODEL.md'];
const textExtensions = new Set(['.js', '.cjs', '.mjs', '.json', '.html', '.css', '.md', '.txt', '.ps1', '.yml', '.yaml', '.xml', '.svg']);
const personal = [/[A-Z]:[\\/]+Users[\\/]+[^\\/\s]+/i, /[A-Z]:[\\/]+APPS[\\/]+[^\\/\s]+/i];
const credential = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bsk-[A-Za-z0-9]{24,}\b/,
];
const files = [...rootFiles.map((file) => path.join(process.cwd(), file))];
async function visit(dir) {
  for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const absolute = path.join(dir, entry.name);
    if (entry.isDirectory()) await visit(absolute);
    else if (entry.isFile() && textExtensions.has(path.extname(entry.name).toLowerCase())) files.push(absolute);
  }
}
for (const dir of roots) await visit(path.join(process.cwd(), dir));
let personalFiles = 0;
let credentialFiles = 0;
let scanned = 0;
for (const file of new Set(files)) {
  const content = await fs.readFile(file, 'utf8').catch(() => null);
  if (content === null) continue;
  scanned++;
  if (personal.some((pattern) => pattern.test(content))) personalFiles++;
  if (credential.some((pattern) => pattern.test(content))) credentialFiles++;
}
const report = {
  status: personalFiles || credentialFiles ? 'REVIEW REQUIRED' : 'PASS',
  scannedTextFiles: scanned,
  machineSpecificPathMatches: personalFiles,
  credentialPatternMatches: credentialFiles,
  scope: 'source, scripts, documentation, brand files, and packaged source assets; excludes disposable fixtures and generated build output',
};
console.log(JSON.stringify(report, null, 2));
if (personalFiles || credentialFiles) process.exitCode = 1;
