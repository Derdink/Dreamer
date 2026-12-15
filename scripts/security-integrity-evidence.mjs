import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { verificationPackage } from './verification-package.mjs';

const root=process.cwd(), output=verificationPackage(root);
const files=[['Dreamer.exe',path.join(output,'Dreamer.exe')],['resources/app.asar',path.join(output,'resources','app.asar')],['resources/dreamer.ico',path.join(output,'resources','dreamer.ico')],['package-lock.json',path.join(root,'package-lock.json')]];
const digest=async file=>createHash('sha256').update(await fs.readFile(file)).digest('hex');
const evidence={generatedAt:new Date().toISOString(),purpose:'Disposable build integrity evidence',files:await Promise.all(files.map(async ([name,file])=>({name,sha256:await digest(file)})))};
const target=path.join(root,'fixtures','security','verification-checksums.json');
await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,JSON.stringify(evidence,null,2)+'\n');console.log(JSON.stringify(evidence,null,2));
