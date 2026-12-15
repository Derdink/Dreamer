import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const evidence=path.join(root,'fixtures','acceptance');
const logs=path.join(evidence,'logs');
const electron=process.env.DREAMER_ACCEPTANCE_ELECTRON?path.resolve(process.env.DREAMER_ACCEPTANCE_ELECTRON):path.join(root,'node_modules','electron','dist','electron.exe');
const node=process.execPath;
const id=randomUUID().slice(0,8);
const groupArg=process.argv.find(x=>x.startsWith('--group='))?.slice(8)||'quick';
const timeoutArg=Number(process.argv.find(x=>x.startsWith('--timeout-ms='))?.slice(13)||120_000);
const groups={
  quick:[['security',[node,'scripts/security-regression.mjs'],30_000],['process',[node,'scripts/security-process-acceptance.mjs'],30_000],['identity',[node,'scripts/identity-distribution-acceptance.mjs'],30_000],['sonic',[node,'scripts/sonic-identity-acceptance.mjs'],30_000],['ports',[node,'scripts/port-registry-retry-smoke.mjs'],30_000]],
  comprehensive:[
    ['security',[node,'scripts/security-regression.mjs'],30_000],['process',[node,'scripts/security-process-acceptance.mjs'],30_000],['identity',[node,'scripts/identity-distribution-acceptance.mjs'],30_000],['sonic',[node,'scripts/sonic-identity-acceptance.mjs'],30_000],['ports',[node,'scripts/port-registry-retry-smoke.mjs'],30_000],
    ['launcher-discovery',[node,'scripts/launcher-reconciliation-smoke.mjs'],30_000],['web-readiness',[node,'scripts/web-url-readiness-smoke.mjs'],30_000],['identity-clearance',[node,'scripts/identity-clearance-smoke.mjs'],30_000],['form-clearance',[node,'scripts/card-clearance-smoke.mjs'],30_000],['living-light-contract',[node,'scripts/interaction-living-light-contract.mjs'],30_000],
    ['startup-matrix',[node,'scripts/security-startup-matrix.mjs'],timeoutArg],
    ['agents',[electron,'.','--dreamer-agents-acceptance'],timeoutArg],
    ['onboarding',[electron,'.','--dreamer-onboarding-acceptance'],timeoutArg],
    ['onboarding-resume',[electron,'.','--dreamer-onboarding-acceptance-resume'],timeoutArg],
    ['global-settings',[electron,'.','--dreamer-global-settings-acceptance'],timeoutArg],
    ['global-settings-restart',[electron,'.','--dreamer-global-settings-resume'],timeoutArg],
    ['atmosphere',[electron,'.','--dreamer-atmosphere-acceptance'],timeoutArg],
    ['functional',[electron,'.','--dreamer-functional-acceptance'],timeoutArg],
    ['package',[node,'scripts/package-security-acceptance.mjs'],timeoutArg]
  ],
  extended:[]
};
groups.extended=[['functional-repeat-1',[electron,'.','--dreamer-functional-acceptance'],timeoutArg],['functional-repeat-2',[electron,'.','--dreamer-functional-acceptance'],timeoutArg],['offscreen-shell-benchmark',[node,'scripts/benchmark-desktop-shell.mjs','--hidden'],timeoutArg]];
for(const row of groups.comprehensive)if(!groups[row[0]])groups[row[0]]=[row];
groups.onboarding=groups.comprehensive.filter(row=>row[0].startsWith('onboarding'));
groups['global-settings']=groups.comprehensive.filter(row=>row[0].startsWith('global-settings'));
if(!groups[groupArg]){console.error('Usage: node scripts/run-acceptance.mjs --group=quick|comprehensive|extended|<test-group> [--timeout-ms=120000]');process.exit(2)}
await fs.mkdir(logs,{recursive:true});
const gitProbe=process.platform==='win32'&&process.env.SystemRoot?spawnSync(path.join(process.env.SystemRoot,'System32','where.exe'),['git.exe'],{encoding:'utf8',windowsHide:true,timeout:3000}):null;
const gitExe=gitProbe?.status===0?(gitProbe.stdout||'').split(/\r?\n/).map(x=>x.trim()).find(x=>/\\git\.exe$/i.test(x)):'';
const results=[];
function parseCases(output){const cases=[],summaries=[];for(const line of output.split(/\r?\n/)){const summary=line.match(/__[A-Z0-9_]+_RESULT__(\{.*\})/);if(summary){try{summaries.push(JSON.parse(summary[1]))}catch{}continue}const marker=line.match(/__[A-Z0-9_]+__(\{.*\})/);if(marker){try{const item=JSON.parse(marker[1]);if(typeof item.status==='string')cases.push(item)}catch{}}}return {cases,summaries}}
async function killOwnedTree(pid){if(!Number.isInteger(pid))return;if(process.platform==='win32'){await new Promise(resolve=>{const taskkill=spawn(path.join(process.env.SystemRoot||process.env.WINDIR,'System32','taskkill.exe'),['/pid',String(pid),'/t','/f'],{windowsHide:true,stdio:'ignore'});taskkill.once('error',resolve);taskkill.once('exit',resolve);setTimeout(resolve,4000).unref()})}else{try{process.kill(-pid,'SIGTERM')}catch{try{process.kill(pid,'SIGTERM')}catch{}}}}
async function run(name,command,limit){
 const outFile=path.join(logs,`${id}-${name}.stdout.log`),errFile=path.join(logs,`${id}-${name}.stderr.log`),started=Date.now();let out='',err='',timedOut=false;
 const env={...process.env,DREAMER_ACCEPTANCE_PROFILE:`runner-${id}`,ELECTRON_ENABLE_LOGGING:'1'};if(gitExe)env.DREAMER_ACCEPTANCE_GIT_EXE=gitExe;delete env.ELECTRON_RUN_AS_NODE;
 const child=spawn(command[0],command.slice(1),{cwd:root,env,windowsHide:true,stdio:['ignore','pipe','pipe'],detached:process.platform!=='win32'});
 child.stdout.on('data',chunk=>{const value=chunk.toString();out=(out+value).slice(-6_000_000)});child.stderr.on('data',chunk=>{err=(err+chunk.toString()).slice(-2_000_000)});
 for(const stream of [child.stdout,child.stderr])stream.on('error',error=>{if(error.code!=='EPIPE')err+=`${error.message}\n`});
 let exitCode=null,signal=null,spawnError=null,done;const ended=new Promise(resolve=>{done=resolve});let settled=false;const finish=()=>{if(!settled){settled=true;done()}};
 child.once('error',error=>{spawnError=error.message;finish()});child.once('exit',(code,sig)=>{exitCode=code;signal=sig;finish()});
 const timer=setTimeout(()=>{timedOut=true;void killOwnedTree(child.pid).finally(()=>setTimeout(finish,1500))},limit);await ended;clearTimeout(timer);await Promise.all([fs.writeFile(outFile,out),fs.writeFile(errFile,err)]);
 const {cases,summaries}=parseCases(out),caseFail=cases.filter(x=>x.status==='FAIL').length,summaryFail=summaries.some(x=>Number(x.failed)>0||Number.isFinite(x.total)&&Number.isFinite(x.passed)&&Number.isFinite(x.failed)&&(Number(x.passed)+(Number(x.failed)||0)+(Number(x.untested)||0)!==Number(x.total))),status=timedOut?'BLOCKED':exitCode===0&&!caseFail&&!summaryFail?'PASS':'FAIL';
 const result={name,status,durationMs:Date.now()-started,timeoutMs:limit,exitCode,signal,spawnError,caseCount:cases.length,casePass:cases.filter(x=>x.status==='PASS').length,caseFail,caseUntested:cases.filter(x=>x.status==='UNTESTED').length,cases,summaries,stdout:path.relative(root,outFile),stderr:path.relative(root,errFile),tail:out.split(/\r?\n/).filter(Boolean).slice(-5)};
 results.push(result);console.log(`${status.padEnd(7)} ${name} (${result.durationMs} ms; ${result.casePass}/${result.caseCount} marked cases)`);
}
for(const [name,command,limit] of groups[groupArg])await run(name,command,limit);
const runStarted=results[0]?.durationMs?Date.now()-results.reduce((n,x)=>n+x.durationMs,0):Date.now();
const summary={schemaVersion:1,runId:id,group:groupArg,startedAt:new Date(runStarted).toISOString(),finishedAt:new Date().toISOString(),durationMs:results.reduce((n,x)=>n+x.durationMs,0),passed:results.filter(x=>x.status==='PASS').length,failed:results.filter(x=>x.status==='FAIL').length,blocked:results.filter(x=>x.status==='BLOCKED').length,groups:results};
await fs.writeFile(path.join(evidence,`${id}-results.json`),JSON.stringify(summary,null,2));
await fs.writeFile(path.join(evidence,'latest-results.json'),JSON.stringify(summary,null,2));
console.log(JSON.stringify({runId:id,group:groupArg,passed:summary.passed,failed:summary.failed,blocked:summary.blocked,report:path.relative(root,path.join(evidence,'latest-results.json'))},null,2));
if(summary.failed||summary.blocked)process.exitCode=1;
