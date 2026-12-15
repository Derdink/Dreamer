const { app, BrowserWindow, ipcMain, dialog, shell, clipboard } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const fsSync = require('node:fs');
const { spawn, spawnSync } = require('node:child_process');
const { randomUUID, createHash } = require('node:crypto');
const { fileURLToPath } = require('node:url');
const { discoverDirectory } = require('./launcher-manifest.cjs');
const { validateCloneUrl, validateAgentGitUrl, cloneFolderName, safeOpenUrl } = require('./security-boundaries.cjs');
const { safeProjectLogo } = require('./security-boundaries.cjs');
const { extractGitArchive } = require('./git-archive.cjs');
const { validateImageBuffer } = require('./image-safety.cjs');
const { windowsTool, resolveSystemExecutable } = require('./windows-tools.cjs');
const { discoverProject, detectPackageManager, inferLauncherReadiness } = require('./launcher-discovery.cjs');
const { createLauncherRuntime, resolveInvocation } = require('./launcher-runtime.cjs');
const ports = require('./port-registry.cjs');
const { detectExternal } = require('./external-running.cjs');
const { defaultLauncherReason, invalidLauncherReason, persistLauncherAcceptance, reconcileLaunchers, reconcileSavedTargets, requiresExplicitAcceptance } = require('./launcher-reconcile.cjs');
const globalSettings = require('./global-settings.cjs');
const { createAgentLibrary } = require('./agent-library.cjs');
const { readList, writeList } = require('./persistent-list.cjs');
const ipcHandle = ipcMain.handle.bind(ipcMain), ipcOn = ipcMain.on.bind(ipcMain);
const trustedRendererFiles = new Set([path.resolve(__dirname, 'index.html'), path.resolve(__dirname, 'performance-harness.html')].map(file => process.platform === 'win32' ? file.toLowerCase() : file));
function isTrustedRenderer(event) {
  const frame = event?.senderFrame;
  if (!frame || frame !== event.sender?.mainFrame) return false;
  try {
    const url = new URL(frame.url);
    if (url.protocol !== 'file:') return false;
    const file = path.resolve(fileURLToPath(url));
    return trustedRendererFiles.has(process.platform === 'win32' ? file.toLowerCase() : file);
  } catch { return false; }
}
function registerIpcHandle(channel, handler) {
  return ipcHandle(channel, (event, ...args) => {
    if (!isTrustedRenderer(event)) throw new Error('Untrusted renderer IPC request was rejected.');
    return handler(event, ...args);
  });
}
function registerIpcOn(channel, listener) {
  return ipcOn(channel, (event, ...args) => {
    if (isTrustedRenderer(event)) return listener(event, ...args);
  });
}
let activeBuildInfoPromise;
function activeBuildInfo() {
  if (!activeBuildInfoPromise) activeBuildInfoPromise = (async () => {
    const applicationPath = app.getAppPath();
    const digest = createHash('sha256');
    let sourceFiles = [];
    if (/\.asar$/i.test(applicationPath)) {
      digest.update(await fs.readFile(applicationPath));
    } else {
      sourceFiles = ['desktop/main.cjs', 'desktop/app.js', 'src/engine.js', 'src/launch-states.js', 'src/identity-clearance.js'];
      for (const relative of sourceFiles) {
        digest.update(relative); digest.update('\0');
        digest.update(await fs.readFile(path.join(applicationPath, relative)));
      }
    }
    const fingerprint = digest.digest('hex');
    return { fingerprint, buildId: fingerprint.slice(0, 16), packageType: /\.asar$/i.test(applicationPath) ? 'packaged' : 'development', applicationPath, sourceFiles };
  })();
  return activeBuildInfoPromise;
}
if (process.platform === 'win32') app.setAppUserModelId('com.dreamer.desktop');

const pendingLaunches = new Map();
const pendingLaunchApprovals = new Map();
const lastFailedTargets = new Map(), activeAttemptTargets = new Map(), externalStates = new Map();
const performanceHarness = process.argv.includes('--dreamer-performance-harness');
// README captures use fictional fixture data in an isolated profile and are
// available only from the unpackaged development checkout.
const readmeDemo = !app.isPackaged && process.argv.includes('--dreamer-readme-demo');
const readmeDemoTheme = process.argv.find(arg => arg.startsWith('--dreamer-readme-theme='))?.split('=')[1] === 'light' ? 'light' : 'dark';
const performanceShellHidden = process.argv.includes('--dreamer-performance-shell-hidden');
const performanceShell = process.argv.includes('--dreamer-performance-shell') || performanceShellHidden;
const onboardingPreview = process.argv.find(arg => arg.startsWith('--dreamer-onboarding-preview='))?.split('=')[1] || '';
const birthPreview = process.argv.find(arg => arg.startsWith('--dreamer-birth-preview='))?.split('=')[1] || '';
const birthPreviewMatrix = process.argv.includes('--dreamer-birth-preview-matrix');
const arrivalPreview = Number(process.argv.find(arg => arg.startsWith('--dreamer-arrival-preview='))?.split('=')[1] || 0);
const acceptanceResume = process.argv.includes('--dreamer-onboarding-acceptance-resume');
const acceptanceRun = process.argv.includes('--dreamer-onboarding-acceptance') || acceptanceResume;
const settingsResume = process.argv.includes('--dreamer-global-settings-resume');
const settingsAcceptance = process.argv.includes('--dreamer-global-settings-acceptance') || settingsResume;
// Keep clipboard acceptance isolated from the user's Windows clipboard. This adapter
// still exercises the renderer -> preload -> IPC path used by production.
const acceptanceClipboard = settingsAcceptance || acceptanceRun ? {
  value: '',
  failNext: false,
  writeText(value) { if (this.failNext) { this.failNext = false; throw new Error('Fixture clipboard write denied'); } this.value = String(value); },
  readText() { return this.value; }
} : clipboard;
const agentsAcceptance = process.argv.includes('--dreamer-agents-acceptance');
const atmosphereAcceptance = process.argv.includes('--dreamer-atmosphere-acceptance');
const functionalAcceptance = process.argv.includes('--dreamer-functional-acceptance');
const atmospherePreview = process.argv.includes('--dreamer-atmosphere-preview');
const livingLightFixtureRoot = app.isPackaged
  ? path.join(path.dirname(process.execPath), 'dreamer-security-fixtures', 'living-light-performance')
  : path.join(__dirname, '..', 'fixtures', 'living-light-performance');
const performanceMode = performanceHarness || performanceShell || acceptanceRun || settingsAcceptance || agentsAcceptance || atmosphereAcceptance || functionalAcceptance || atmospherePreview || readmeDemo || Boolean(onboardingPreview || birthPreview || birthPreviewMatrix || arrivalPreview);
if (performanceHarness) console.log(`Dreamer performance harness main process argv=${JSON.stringify(process.argv)}`);
let localRoot = readmeDemo ? path.join(__dirname, '..', 'fixtures', 'readme-demo', 'profile') : performanceHarness ? path.join(livingLightFixtureRoot, 'runtime-data') : performanceShell ? path.join(livingLightFixtureRoot, 'desktop-shell-runtime') : acceptanceRun ? path.join(__dirname, '..', 'fixtures', 'onboarding-acceptance', 'profile') : settingsAcceptance ? path.join(__dirname, '..', 'fixtures', 'global-settings-acceptance', 'profile') : agentsAcceptance ? path.join(__dirname, '..', 'fixtures', 'agents-acceptance', `profile-${process.pid}`) : atmosphereAcceptance || atmospherePreview ? path.join(__dirname, '..', 'fixtures', 'atmosphere-acceptance', `profile-${process.pid}`) : arrivalPreview ? path.join(os.tmpdir(), 'Dreamer-arrival-preview', String(process.pid)) : birthPreview || birthPreviewMatrix ? path.join(os.tmpdir(), 'Dreamer-onboarding-preview', `birth-${process.pid}`) : onboardingPreview ? path.join(os.tmpdir(), 'Dreamer-onboarding-preview') : path.join(process.env.LOCALAPPDATA || path.dirname(app.getPath('userData')), 'Dreamer', 'Dreamer V1');
const agentsProfileSuffix = process.env.DREAMER_ACCEPTANCE_PROFILE || '';
if (agentsAcceptance && /^[A-Za-z0-9_-]{1,48}$/.test(agentsProfileSuffix)) localRoot = path.join(__dirname, '..', 'fixtures', 'agents-acceptance', 'profile-' + agentsProfileSuffix);
const settingsProfileSuffix=process.env.DREAMER_ACCEPTANCE_PROFILE||'';
if(settingsAcceptance&&/^[A-Za-z0-9_-]{1,48}$/.test(settingsProfileSuffix))localRoot=path.join(__dirname,'..','fixtures','global-settings-acceptance','profile-'+settingsProfileSuffix);
else if(settingsAcceptance&&!settingsResume)localRoot=path.join(__dirname,'..','fixtures','global-settings-acceptance',`profile-${process.pid}`);
const acceptanceProfileSuffix=process.env.DREAMER_ACCEPTANCE_PROFILE||'';
if (acceptanceRun && /^[A-Za-z0-9_-]{1,48}$/.test(acceptanceProfileSuffix)) localRoot=path.join(__dirname,'..','fixtures','onboarding-acceptance',`profile-${acceptanceProfileSuffix}`);
else if (acceptanceRun && !acceptanceResume) localRoot = path.join(__dirname, '..', 'fixtures', 'onboarding-acceptance', `profile-${process.pid}`);
if (functionalAcceptance) localRoot = path.join(__dirname, '..', 'fixtures', 'functional-completion', 'profile-' + process.pid);
if (performanceHarness) app.setPath('userData', localRoot);
else if (performanceShell) app.setPath('userData', path.join(livingLightFixtureRoot, 'desktop-shell-profile'));
else if (onboardingPreview || birthPreview || birthPreviewMatrix) app.setPath('userData', path.join(localRoot, 'Cache', 'dreamer-v1'));
else app.setPath('userData', path.join(localRoot, 'Cache', 'dreamer-v1'));
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) app.quit();
else {
  // The LocalAppData profile is authoritative. The older Roaming profile is left untouched; no automatic merge occurs.
  const sessionRoot = path.join(localRoot, 'Session');
  const cacheRoot = path.join(localRoot, 'Cache');
  fsSync.mkdirSync(sessionRoot, { recursive: true });
  fsSync.mkdirSync(cacheRoot, { recursive: true });
  app.setPath('sessionData', sessionRoot);
  app.setPath('cache', cacheRoot);
  app.on('second-instance', () => { const w = BrowserWindow.getAllWindows()[0]; if (w) { if (w.isMinimized()) w.restore(); w.focus(); } });
}
const registryPath = () => path.join(app.getPath('userData'), 'applications.json');
const portRegistryPath = () => path.join(app.getPath('userData'), 'ports.json');
const preferencesPath = () => path.join(app.getPath('userData'), 'global-settings.json');
const systemSnapshotPath = () => path.join(app.getPath('userData'), 'system-checks.json');
const incubationPath = () => path.join(app.getPath('userData'), 'incubations.json');
const readIncubations = () => readList(incubationPath());
const saveIncubations = rows => writeList(incubationPath(), rows);
const readRegistry = () => readList(registryPath());
// Hidden acceptance can inject a verified host Git path when its test runner
// intentionally supplies a reduced PATH. Normal app launches always use the
// restrictive system Git resolver.
const acceptanceGitPath = !app.isPackaged && (agentsAcceptance || functionalAcceptance || acceptanceRun) ? process.env.DREAMER_ACCEPTANCE_GIT_EXE : '';
function verifiedAcceptanceGitPath(blockedRoots=[]){if(!acceptanceGitPath)return null;const candidate=path.resolve(acceptanceGitPath),stat=fsSync.lstatSync(candidate),real=fsSync.realpathSync(candidate);if(!stat.isFile()||stat.isSymbolicLink()||!path.isAbsolute(real)||!real.toLowerCase().endsWith('\\git.exe')||[path.join(__dirname,'..'),...blockedRoots].some(root=>root&&isWithin(root,real)))throw Error('Acceptance Git executable must be a regular system Git binary outside project folders.');return real}
const agents = createAgentLibrary({projectRoot:path.join(__dirname,'..'),profile:app.getPath('userData'),readRegistry,resolveGitExecutable:acceptanceGitPath ? () => verifiedAcceptanceGitPath() : undefined});
const saveRegistry = items => writeList(registryPath(), items);
const runtimeLogPath=()=>path.join(app.getPath('userData'),'runtime-logs.json');
const runtimeSessions=new Map(),activeLogSessions=new Map();
try{for(const session of JSON.parse(fsSync.readFileSync(runtimeLogPath(),'utf8')))if(session?.id&&session.applicationId){const list=runtimeSessions.get(session.applicationId)||[];list.push(session);runtimeSessions.set(session.applicationId,list);if(!session.endedAt){session.endedAt=new Date().toISOString();session.state='interrupted';session.entries.push({timestamp:session.endedAt,stream:'event',level:'warning',text:'Dreamer closed before this launch session reported an exit.'})}}}catch{}
for(const list of runtimeSessions.values())list.sort((a,b)=>b.startedAt.localeCompare(a.startedAt));
let logSaveTimer=0;
function persistRuntimeLogs(){clearTimeout(logSaveTimer);logSaveTimer=setTimeout(()=>{const snapshot=JSON.stringify([...runtimeSessions.values()].flat().sort((a,b)=>a.startedAt.localeCompare(b.startedAt)).slice(-100));fs.mkdir(path.dirname(runtimeLogPath()),{recursive:true}).then(()=>fs.writeFile(runtimeLogPath(),snapshot)).catch(()=>{})},250)}
function flushRuntimeLogs(){clearTimeout(logSaveTimer);try{fsSync.mkdirSync(path.dirname(runtimeLogPath()),{recursive:true});fsSync.writeFileSync(runtimeLogPath(),JSON.stringify([...runtimeSessions.values()].flat().sort((a,b)=>a.startedAt.localeCompare(b.startedAt)).slice(-100)))}catch{}}
function trimRuntimeLogStore(){let all=[...runtimeSessions.values()].flat().sort((a,b)=>a.startedAt.localeCompare(b.startedAt));while(all.length>100){const oldest=all.findIndex(session=>session.endedAt);if(oldest<0)break;const removed=all.splice(oldest,1)[0],list=runtimeSessions.get(removed.applicationId)||[];runtimeSessions.set(removed.applicationId,list.filter(session=>session.id!==removed.id))}}
function createRuntimeSession(id,target){const rawCommand=String(target?.command||'');const hosted=target?.kind==='hosted'||(!target?.kind&&target?.url);const session={id:randomUUID(),applicationId:id,startedAt:new Date().toISOString(),endedAt:null,state:'launching',targetId:target?.id||null,targetName:String(target?.name||'Unnamed launcher').slice(0,160),commandName:path.basename(rawCommand.split(/\s/)[0]||'Hosted URL').slice(0,80),outputAvailable:!hosted,runtime:{dreamer:app.getVersion(),electron:process.versions.electron,node:process.versions.node,platform:process.platform},entries:[]};const list=runtimeSessions.get(id)||[];list.unshift(session);runtimeSessions.set(id,list.slice(0,20));activeLogSessions.set(id,session.id);trimRuntimeLogStore();appendRuntimeEntry(session,'event','Launch requested');persistRuntimeLogs();return session}
function appendRuntimeEntry(session,stream,text,level){if(!session)return null;const value=String(text||'').slice(0,12000),inferred=level||(/\b(warn(?:ing)?)\b/i.test(value)?'warning':(/\b(error|exception|fatal|failed)\b/i.test(value)||stream==='stderr'?'error':'info'));const entry={timestamp:new Date().toISOString(),stream,level:inferred,text:value};session.entries.push(entry);while(session.entries.length>1200||session.entries.reduce((sum,item)=>sum+item.text.length,0)>280000)session.entries.shift();persistRuntimeLogs();return entry}
function runtimeLogSessions(id){return (runtimeSessions.get(id)||[]).map(session=>({id:session.id,applicationId:id,startedAt:session.startedAt,endedAt:session.endedAt,state:session.state,targetName:session.targetName,commandName:session.commandName,entryCount:session.entries.length,errorCount:session.entries.filter(item=>item.level==='error').length,warningCount:session.entries.filter(item=>item.level==='warning').length}))}
function runtimeLogSession(id,sessionId){return (runtimeSessions.get(id)||[]).find(session=>session.id===sessionId)||null}
function window() {
  const w = new BrowserWindow({ width: 1240, height: 820, show: !performanceHarness && !performanceShellHidden && !acceptanceRun && !settingsAcceptance && !agentsAcceptance && !atmosphereAcceptance && !functionalAcceptance && !readmeDemo, minWidth: 720, minHeight: 500, frame:false, autoHideMenuBar:true, roundedCorners:true, icon:path.join(__dirname,'..','assets','identity','dreamer.ico'), backgroundColor:'#111014', webPreferences: { additionalArguments: app.isPackaged ? [] : ['--dreamer-development'], preload: path.join(__dirname, performanceHarness ? 'performance-preload.cjs' : 'preload.cjs'), contextIsolation: true, nodeIntegration: false, webSecurity: true, allowRunningInsecureContent: false, experimentalFeatures: false, webviewTag: false, devTools: !app.isPackaged, sandbox: true, autoplayPolicy: 'no-user-gesture-required', offscreen:performanceShellHidden || acceptanceRun || settingsAcceptance || agentsAcceptance || atmosphereAcceptance || functionalAcceptance || readmeDemo, backgroundThrottling: !(performanceHarness || performanceShell || acceptanceRun || settingsAcceptance || agentsAcceptance || atmosphereAcceptance || functionalAcceptance || readmeDemo) } });
  if (readmeDemo) {
    const diagnostic = (label, value = '') => { try { fsSync.appendFileSync(path.join(app.getPath('userData'), 'readme-demo-startup.log'), `${new Date().toISOString()} ${label} ${String(value)}\n`); } catch {} };
    w.webContents.on('did-fail-load', (_event, code, description, url) => diagnostic('did-fail-load', `${code} ${description} ${url}`));
    w.webContents.on('render-process-gone', (_event, detail) => diagnostic('render-process-gone', JSON.stringify(detail)));
    w.webContents.on('console-message', (...args) => { const event = args.find(value => value && typeof value === 'object' && typeof value.message === 'string'); if (event && (event.level ?? 0) >= 2) diagnostic('renderer-console', event.message); });
    w.webContents.on('did-finish-load', () => diagnostic('did-finish-load', w.webContents.getURL()));
    w.on('closed', () => diagnostic('window-closed'));
  }
  w.setMenuBarVisibility(false);
  const allowedDocuments = new Set([path.resolve(__dirname, 'index.html'), ...(performanceHarness ? [path.resolve(__dirname, 'performance-harness.html')] : [])].map(file => process.platform === 'win32' ? file.toLowerCase() : file));
  const isAllowedDocumentUrl = value => {
    try {
      const url = new URL(value);
      if (url.protocol !== 'file:') return false;
      const file = path.resolve(fileURLToPath(url));
      return allowedDocuments.has(process.platform === 'win32' ? file.toLowerCase() : file);
    } catch { return false; }
  };
  w.webContents.on('will-navigate', (event, url) => { if (!isAllowedDocumentUrl(url)) event.preventDefault(); });
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.webContents.on('will-attach-webview', event => event.preventDefault());
  w.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  w.webContents.session.setPermissionCheckHandler(() => false);
  if (agentsAcceptance) { w.webContents.on('did-fail-load',(_e,code,description,url)=>console.error('__AGENTS_LOAD__',code,description,url));w.webContents.on('render-process-gone',(_e,detail)=>console.error('__AGENTS_RENDER_GONE__',JSON.stringify(detail)));w.webContents.on('console-message',(...args)=>{const detail=args.find(x=>x&&typeof x==='object'&&typeof x.message==='string');if(detail&&(detail.level??0)>=2)console.error('__AGENTS_RENDER__',detail.message)}); }
  if (settingsAcceptance) w.webContents.on('console-message', (...args) => { const detail=args.find(value=>value&&typeof value==='object'&&typeof value.message==='string'); const message=detail?.message||args.find(value=>typeof value==='string'); if(message&&(detail?.level>=2||/error|exception/i.test(message)))console.error('[global settings renderer]',message); });
  if (performanceHarness) {
    w.webContents.on('console-message', (...args) => {
      const event = args.find(value => value && typeof value === 'object' && typeof value.message === 'string');
      const message = event?.message || args.find(value => typeof value === 'string');
      if (typeof message === 'string' && (message.startsWith('__DREAMER_PERF_') || (event?.level ?? event?.type) >= 2)) console.log(message);
    });
    w.webContents.on('did-finish-load', () => { console.log('Dreamer performance harness document loaded'); w.showInactive(); });
    w.webContents.on('did-fail-load', (_event, code, description, url) => console.error(`Performance harness load failed (${code}) ${description}: ${url}`));
    w.webContents.on('render-process-gone', (_event, details) => console.error(`Performance harness renderer exited: ${JSON.stringify(details)}`));
      w.loadFile(path.join(__dirname, 'performance-harness.html'), { query: process.argv.includes('--dreamer-performance-quick') ? { quick: '1' } : process.argv.includes('--dreamer-performance-probe') ? { probe: '1' } : {} });
  } else {
    if (performanceShell) {
      w.webContents.on('console-message', (...args) => { const event=args.find(value=>value&&typeof value==='object'&&typeof value.message==='string'); if(event&&(event.level??0)>=2)console.error(`[shell renderer] ${event.message}`); });
      w.webContents.on('did-finish-load', () => setTimeout(async () => {
        try {
          await w.webContents.executeJavaScript("if(document.documentElement.dataset.theme!=='dark')document.querySelector('#titlebar .topnav button:nth-child(3)')?.click();const s=document.createElement('style');s.id='dreamer-shell-zoom';s.textContent='#apps{zoom:.5!important}';document.head.append(s)");
          const waitForSteady=async theme=>{await w.webContents.executeJavaScript(`new Promise(resolve=>{const end=Date.now()+10000;function check(){const m=window.__livingLightMetrics?.();if(m?.pendingFrames&&m.frameP95>0&&document.documentElement.dataset.theme==='${theme}')resolve(true);else if(Date.now()>end)resolve(false);else setTimeout(check,100)}check()})`);await new Promise(resolve=>setTimeout(resolve,1600));};
          await waitForSteady('dark');
          const interaction=await w.webContents.executeJavaScript("const scene=document.querySelector('.scene'),r=scene.getBoundingClientRect();scene.dispatchEvent(new PointerEvent('pointermove',{clientX:r.left+r.width*.8,clientY:r.top+r.height*.5,pointerType:'mouse',bubbles:true}));const hover=!!scene.__livingLightCard&&Math.abs(scene.__livingLightCard.pointer.tx)>.1;const content=document.querySelector('#content'),zoom=document.querySelector('#dreamer-shell-zoom');zoom.textContent='#apps{zoom:1!important}';void document.querySelector('#apps').offsetHeight;content.scrollTop=content.scrollHeight-content.clientHeight;const scrolled=content.scrollTop>0;zoom.textContent='#apps{zoom:.5!important}';content.scrollTop=0;({hover,scrolled})");
          const before=await w.webContents.executeJavaScript('window.__livingLightMetrics?.()||null');
          let minimized={skipped:true,reason:'Hidden offscreen measurement does not verify visible-window minimization.'};
          if (!performanceShellHidden) {
            w.minimize(); await new Promise(resolve=>setTimeout(resolve,350));
            minimized=await w.webContents.executeJavaScript('({hidden:document.hidden,metrics:window.__livingLightMetrics?.()||null})');
            w.restore(); await waitForSteady('dark');
          }
          const after=await w.webContents.executeJavaScript('window.__livingLightMetrics?.()||null');
          const target=path.join(livingLightFixtureRoot,'desktop-shell.png');
          await fs.writeFile(target,(await w.webContents.capturePage()).toPNG());
          await w.webContents.executeJavaScript("document.querySelector('#titlebar .topnav button:nth-child(3)')?.click()");
          await waitForSteady('light');
          const light=await w.webContents.executeJavaScript('window.__livingLightMetrics?.()||null');
          const lightTarget=path.join(livingLightFixtureRoot,'desktop-shell-light.png');
          await fs.writeFile(lightTarget,(await w.webContents.capturePage()).toPNG());
          console.log('__DREAMER_SHELL_RESULT__'+JSON.stringify({interaction,before,minimized,after,light,screenshot:target,lightScreenshot:lightTarget}));
        } catch(error) { console.error('__DREAMER_SHELL_ERROR__'+(error?.stack||error)); }
        setTimeout(()=>w.close(),100);
      },1800));
    }
    const loaded = w.loadFile(path.join(__dirname, 'index.html'),readmeDemo?{query:{previewTheme:readmeDemoTheme}}:atmospherePreview||atmosphereAcceptance||agentsAcceptance||acceptanceRun&&!app.isPackaged?{query:{...(atmospherePreview||atmosphereAcceptance?{atmospherePreview:'1'}:{}),...(agentsAcceptance?{feedbackAcceptance:'1',atmospherePreview:'1',identityClearanceDebug:'1'}:{}),...(acceptanceRun&&!app.isPackaged?{onboardingAcceptance:'1'}:{})}}:{});
    void loaded.catch(error=>{const log=path.join(app.getPath('userData'),'startup.log');const detail=`[${new Date().toISOString()}] Main window failed to load: ${error?.stack||error}\n`;try{fsSync.mkdirSync(path.dirname(log),{recursive:true});fsSync.appendFileSync(log,detail)}catch{}dialog.showErrorBox('Dreamer could not load',`Dreamer could not open its main window. Details were saved to:\n${log}\n\n${error?.message||String(error)}`)});
    if (readmeDemo) void loaded.then(async () => require('../scripts/readme-demo-capture.cjs').capture({w,app,root:path.join(__dirname,'..'),theme:readmeDemoTheme})).catch(error=>{const detail=`readme-capture-failed ${error?.stack||error}\n`;try{fsSync.appendFileSync(path.join(app.getPath('userData'),'readme-demo-startup.log'),detail)}catch{}console.error('__DREAMER_README_DEMO_ERROR__',error?.stack||error);app.exit(1)});
    if (acceptanceRun) w.webContents.on('console-message',(...args)=>{const event=args.find(value=>value&&typeof value==='object'&&typeof value.message==='string');if(event&&(event.level??0)>=2)console.error('[acceptance renderer]',event.message)});
    if (acceptanceRun) void loaded.then(() => require(acceptanceResume?'../scripts/onboarding-acceptance-resume.cjs':'../scripts/onboarding-acceptance.cjs')({w,app,dialog,clipboard:acceptanceClipboard,fs,path,root:path.join(__dirname,'..'),readRegistry,readIncubations,registryPath,incubationPath})).catch(error=>{console.error('__DREAMER_ACCEPTANCE_ERROR__',error?.stack||error);app.exit(1)});
    if (settingsAcceptance) void loaded.then(() => require(settingsResume?'../scripts/global-settings-resume.cjs':'../scripts/global-settings-acceptance.cjs')({w,app,dialog,clipboard:acceptanceClipboard,fs,path,root:path.join(__dirname,'..'),readRegistry,registryPath,preferencesPath,portRegistryPath})).catch(error=>{console.error('__GLOBAL_SETTINGS_ACCEPTANCE_ERROR__',error?.stack||error);app.exit(1)});
    if (agentsAcceptance) void loaded.then(() => require('../scripts/agents-acceptance.cjs')({w,app,dialog,fs,path,root:path.join(__dirname,'..'),readRegistry,saveRegistry,registryPath,agents})).catch(error=>{console.error('__AGENTS_ACCEPTANCE_ERROR__',error?.stack||error);app.exit(1)});
    if (atmosphereAcceptance) void loaded.then(() => require('../scripts/atmosphere-acceptance.cjs')({w,app,fs,path,dialog,root:path.join(__dirname,'..'),saveRegistry,preferencesPath})).catch(error=>{console.error('__ATMOSPHERE_ACCEPTANCE_ERROR__',error?.stack||error);app.exit(1)});
    if (functionalAcceptance) void loaded.then(() => require('../scripts/functional-acceptance.cjs')({w,app,fs,path,dialog,root:path.join(__dirname,'..'),readRegistry,saveRegistry,registryPath,readIncubations})).catch(error=>{console.error('__FUNCTIONAL_ACCEPTANCE_ERROR__',error?.stack||error);app.exit(1)});
    if (arrivalPreview) void loaded.then(async () => {
      await w.webContents.executeJavaScript('window.__dreamerStartup');
      const theme=process.argv.includes('--dreamer-onboarding-light')?'light':'dark';
      const form=process.argv.find(arg=>arg.startsWith('--dreamer-arrival-form='))?.split('=')[1]||'02';
      if(process.argv.includes('--dreamer-arrival-reduced')){
        w.webContents.debugger.attach('1.3');
        await w.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
      }
      await w.webContents.executeJavaScript(`window.__dreamerArrivalPreview(${JSON.stringify(arrivalPreview)},${JSON.stringify(theme)},${JSON.stringify(form)})`);
      const initialLayout=await w.webContents.executeJavaScript("({layout:document.querySelector('#apps').className,cards:document.querySelectorAll('#apps .app-card').length,addInside:document.querySelector('#apps').contains(document.querySelector('#add-another'))})");
      w.showInactive();
      if(!process.argv.includes('--dreamer-arrival-capture'))return;
      await w.webContents.executeJavaScript("document.querySelector('[data-arrival-welcome]').click()");
      const dir=path.join(__dirname,'..','fixtures','onboarding-previews','arrival');await fs.mkdir(dir,{recursive:true});
      const suffix=`${arrivalPreview}-${form}-${theme}${process.argv.includes('--dreamer-arrival-reduced')?'-reduced':''}`;
      await w.webContents.executeJavaScript("new Promise((resolve,reject)=>{const deadline=Date.now()+15000;function check(){if(document.querySelector('[data-app-id=arrival-newborn]'))resolve(true);else if(Date.now()>deadline)reject(Error('Newborn card did not enter the library.'));else setTimeout(check,50)}check()})");
      const motionMetrics={};
      for(const [name,delay] of [['transition',600],['mid',900],['settled',3100]]){
        await new Promise(resolve=>setTimeout(resolve,delay));
        motionMetrics[name]=await w.webContents.executeJavaScript("({birth:document.querySelector('[data-app-id=arrival-newborn] .scene')?.dataset.birthState,metrics:window.__livingLightMetrics?.()})");
        const png=(await w.webContents.capturePage()).toPNG();
        if(!png.length)throw Error('Electron returned an empty Arrival screenshot.');
        await fs.writeFile(path.join(dir,`${suffix}-${name}.png`),png);
      }
      const result=await w.webContents.executeJavaScript("({order:[...document.querySelectorAll('#apps .app-card')].map(card=>card.dataset.appId),layout:document.querySelector('#apps').className,birth:document.querySelector('[data-app-id=arrival-newborn] .scene')?.dataset.birthState,metrics:window.__livingLightMetrics?.()})");
      await fs.writeFile(path.join(dir,`${suffix}-metrics.json`),JSON.stringify({theme,form,count:arrivalPreview,initialLayout,...result,motionMetrics},null,2));
      console.log('__DREAMER_ARRIVAL_RESULT__'+JSON.stringify({theme,form,count:arrivalPreview,initialLayout,...result}));
      if(process.argv.includes('--dreamer-arrival-replay-check')){
        await w.webContents.executeJavaScript("document.querySelector('[data-arrival-replay]').click();document.querySelector('[data-arrival-welcome]').click()");
        await new Promise(resolve=>setTimeout(resolve,5500));
        const replay=await w.webContents.executeJavaScript("({order:[...document.querySelectorAll('#apps .app-card')].map(card=>card.dataset.appId),birth:document.querySelector('[data-app-id=arrival-newborn] .scene')?.dataset.birthState,metrics:window.__livingLightMetrics?.()})");
        await fs.writeFile(path.join(dir,`${suffix}-replay.json`),JSON.stringify(replay,null,2));
        console.log('__DREAMER_ARRIVAL_REPLAY__'+JSON.stringify(replay));
      }
      w.close();
    }).catch(error=>{console.error('__DREAMER_ARRIVAL_ERROR__'+(error?.stack||error));w.close()});
    if (birthPreview || birthPreviewMatrix) {
      void loaded.then(async () => {
      const previewTheme = process.argv.includes('--dreamer-onboarding-light') ? 'light' : 'dark';
      const forms = ['01','02','15','16','17','18'];
      if (birthPreviewMatrix) {
        w.showInactive();
        const dir=path.join(__dirname,'..','fixtures','onboarding-previews','births'); await fs.mkdir(dir,{recursive:true});
        for (const theme of ['dark','light']) for (const form of forms) {
          await w.webContents.executeJavaScript(`window.__dreamerBirthPreview(${JSON.stringify(form)},${JSON.stringify(theme)})`);
          await new Promise(resolve=>setTimeout(resolve,4100));
          const png=(await w.webContents.capturePage()).toPNG(); if(!png.length)throw Error(`Empty screenshot for ${form} ${theme}.`);
          const target=path.join(dir,`${form}-${theme}.png`); await fs.writeFile(target,png); console.log(`[Dreamer birth preview] captured ${path.basename(target)} (${png.length} bytes)`);
        }
        w.close(); return;
      }
      await w.webContents.executeJavaScript(`window.__dreamerBirthPreview(${JSON.stringify(birthPreview)},${JSON.stringify(previewTheme)})`);
      if (!process.argv.includes('--dreamer-onboarding-capture')) return;
      try { const dir=path.join(__dirname,'..','fixtures','onboarding-previews','births'); await fs.mkdir(dir,{recursive:true}); const png=(await w.webContents.capturePage()).toPNG(); if(!png.length)throw Error('Electron returned an empty screenshot.'); const suffix=previewTheme==='light'?'-light':''; await fs.writeFile(path.join(dir,`${birthPreview}${suffix}.png`),png); console.log(`[Dreamer birth preview] captured ${birthPreview}${suffix}.png (${png.length} bytes)`); } catch(error) { console.error('Dreamer birth preview capture:',error.message); } finally { w.close(); }
      }).catch(error => console.error('Dreamer birth preview load:', error.message));
    }
    if (onboardingPreview) void loaded.then(async () => {
      const previewTheme = process.argv.includes('--dreamer-onboarding-light') ? 'light' : 'dark';
      await w.webContents.executeJavaScript(`window.__dreamerOnboardingPreview(${JSON.stringify(onboardingPreview)},${JSON.stringify(previewTheme)})`);
      if (!process.argv.includes('--dreamer-onboarding-capture')) return;
      w.showInactive(); await new Promise(resolve => setTimeout(resolve, 900));
      try { const dir=path.join(__dirname,'..','fixtures','onboarding-previews'); await fs.mkdir(dir,{recursive:true}); const png=(await w.webContents.capturePage()).toPNG(); if(!png.length)throw Error('Electron returned an empty screenshot.'); const suffix=previewTheme==='light'?'-light':''; await fs.writeFile(path.join(dir,`${onboardingPreview}${suffix}.png`),png); console.log(`[Dreamer onboarding preview] captured ${onboardingPreview}${suffix}.png (${png.length} bytes)`); } catch(error) { console.error('Onboarding preview capture:',error.message); } finally { w.close(); }
    }).catch(error => console.error('Onboarding preview load:', error.message));
  }
}
if (performanceHarness) {
  registerIpcHandle('performance:process-metrics', () => app.getAppMetrics());
  registerIpcHandle('performance:capture', async (event, name) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const safe = String(name || 'preview').replace(/[^a-z0-9_-]/gi, '-');
    const target = path.join(__dirname, '..', 'fixtures', 'living-light-performance', `gpu-${safe}.png`);
    const image = await win.webContents.capturePage();
    await fs.writeFile(target, image.toPNG());
    return target;
  });
  registerIpcHandle('performance:complete', (_event, report) => {
    console.log('__DREAMER_PERF_RESULT__' + JSON.stringify(report));
    setTimeout(() => app.quit(), 100);
    return true;
  });
}
app.whenReady().then(async () => { if(readmeDemo) await require('../scripts/readme-demo-capture.cjs').prepare({root:path.join(__dirname,'..'),userData:app.getPath('userData'),theme:readmeDemoTheme}); window(); if (!performanceMode) { setTimeout(() => void scanRunningApplications().catch(error => console.warn('Startup application scan:', error.message)), 500); app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) window(); }); } }).catch(error=>{const log=path.join(app.getPath('userData'),'startup.log');try{fsSync.mkdirSync(path.dirname(log),{recursive:true});fsSync.appendFileSync(log,`[${new Date().toISOString()}] Startup failed: ${error?.stack||error}\n`)}catch{}if(readmeDemo){try{fsSync.appendFileSync(path.join(app.getPath('userData'),'readme-demo-startup.log'),`startup-failed ${error?.stack||error}\n`)}catch{}}dialog.showErrorBox('Dreamer could not start',`Dreamer could not initialize. Details were saved to:\n${log}\n\n${error?.message||String(error)}`);app.quit()});
let closingForManagedProcesses = false;
app.on('window-all-closed', () => { if (process.platform === 'darwin' || closingForManagedProcesses) return; closingForManagedProcesses = true; Promise.all(launcherRuntime.activeIds().map(id => stop(id))).finally(() => app.quit()); });

registerIpcHandle('registry:list', async () => { const items=await readRegistry(); for(const item of items) await ports.syncApplication(portRegistryPath(),item); return items.map(item=>({...item,launcherReview:launcherReviewFor(item,item.launcherDiscovery)})); });
registerIpcHandle('runtime:sessions',(_e,id)=>runtimeLogSessions(String(id||'')));
registerIpcHandle('runtime:session',(_e,id,sessionId)=>runtimeLogSession(String(id||''),String(sessionId||'')));
registerIpcHandle('runtime:snapshot',()=>Object.fromEntries(externalStates));
registerIpcHandle('runtime:recheck',(_e,id)=>scanRunningApplications(String(id)));
registerIpcOn('window:minimize',e=>BrowserWindow.fromWebContents(e.sender)?.minimize());
registerIpcOn('window:toggle-maximize',e=>{const w=BrowserWindow.fromWebContents(e.sender);if(w)w.isMaximized()?w.unmaximize():w.maximize()});
registerIpcOn('window:close',e=>BrowserWindow.fromWebContents(e.sender)?.close());
registerIpcHandle('global-settings:read',()=>globalSettings.readPreferences(preferencesPath()));
registerIpcHandle('app:info',async()=>({name:'Dreamer',version:app.getVersion(),electron:process.versions.electron,updateSource:'unconfigured',...await activeBuildInfo()}));
registerIpcHandle('app-updates:check',()=>({state:'unavailable',checkedAt:new Date().toISOString(),message:'No approved HTTPS release feed or signing identity is configured for this build. Update checks and downloads are unavailable.'}));
registerIpcHandle('app:license',async(_e,name)=>{const files={'syne':'assets/fonts/Syne/OFL.txt','space-mono':'assets/fonts/Space_Mono/OFL.txt'};const relative=files[String(name)];if(!relative)throw Error('Unknown bundled licence.');const result=await shell.openPath(path.join(__dirname,'..',relative));if(result)throw Error(result);return true});
registerIpcHandle('agents:list',()=>agents.list());
registerIpcHandle('agents:detail',(_e,id)=>agents.detail(String(id)));
registerIpcHandle('agents:pick-files',async()=>{const result=await dialog.showOpenDialog({properties:['openFile','multiSelections'],filters:[{name:'Markdown instructions',extensions:['md']}]});return result.canceled?[]:result.filePaths});
registerIpcHandle('agents:pick-folder',async()=>{const result=await dialog.showOpenDialog({properties:['openDirectory']});return result.canceled?null:result.filePaths[0]});
registerIpcHandle('agents:stage-local',(_e,paths)=>agents.stageLocal(Array.isArray(paths)?paths.slice(0,120):[]));
registerIpcHandle('agents:stage-git',(_e,url,ref)=>agents.stageGit(url,ref));
registerIpcHandle('agents:import',(_e,token,ids)=>agents.importSelected(String(token),ids));
registerIpcHandle('agents:edit',(_e,id,expectedHash,content)=>agents.edit(String(id),String(expectedHash),String(content)));
registerIpcHandle('agents:check-update',(_e,id)=>agents.checkUpdate(String(id)));
registerIpcHandle('agents:accept-update',(_e,id,current,incoming)=>agents.acceptUpdate(String(id),String(current),String(incoming)));
registerIpcHandle('agents:attachments',async(_e,id)=>{const item=(await readRegistry()).find(x=>x.id===String(id));if(!item)throw Error('Dream not registered.');return agents.attachmentState(item)});
registerIpcHandle('agents:review-attach',async(_e,id,ids)=>{const item=(await readRegistry()).find(x=>x.id===String(id));if(!item)throw Error('Dream not registered.');return agents.previewAttach(item,ids)});
registerIpcHandle('agents:commit-attach',async(_e,id,token)=>{const item=(await readRegistry()).find(x=>x.id===String(id));if(!item)throw Error('Dream not registered.');return agents.commitAttach(String(token),item)});
registerIpcHandle('global-settings:save',(_e,draft)=>globalSettings.savePreferences(preferencesPath(),draft,app));
registerIpcHandle('global-settings:ports',async()=>globalSettings.scanPorts(portRegistryPath(),await readRegistry(),ports));
registerIpcHandle('global-settings:port-owner',(_e,pid)=>globalSettings.inspectPortPid(Number(pid)));
registerIpcHandle('global-settings:system',()=>globalSettings.readSnapshot(systemSnapshotPath()));
registerIpcHandle('global-settings:run-checks',async()=>{const previous=await globalSettings.readSnapshot(systemSnapshotPath()),result=await globalSettings.checkLocalTools(await readRegistry(),previous);await globalSettings.writeAtomic(systemSnapshotPath(),result);return result});
registerIpcHandle('global-settings:check-updates',async()=>{const previous=await globalSettings.readSnapshot(systemSnapshotPath())||await globalSettings.checkLocalTools(await readRegistry()),result=await globalSettings.checkUpdates(previous);await globalSettings.writeAtomic(systemSnapshotPath(),result);return result});
let storageAuditController=null,storageAuditResult=null;
registerIpcHandle('global-settings:audit',async(event)=>{if(storageAuditController)throw Error('A storage audit is already running.');const controller=new AbortController();storageAuditController=controller;try{storageAuditResult=await globalSettings.auditStorage(app.getPath('userData'),await readRegistry(),progress=>{if(!event.sender.isDestroyed())event.sender.send('global-settings:audit-progress',progress)},controller.signal);return storageAuditResult}finally{storageAuditController=null}});
registerIpcHandle('global-settings:cancel-audit',()=>{storageAuditController?.abort();return true});
registerIpcHandle('global-settings:export',async(event,sections)=>{const allowed=new Set(['preferences','applications','system','ports','storage']),selected=new Set(Array.isArray(sections)?sections.filter(x=>allowed.has(x)):[]);if(!selected.size)throw Error('Choose at least one diagnostic section.');const parent=BrowserWindow.fromWebContents(event.sender),choice=await dialog.showSaveDialog(parent,{title:'Export Dreamer diagnostics',defaultPath:path.join(app.getPath('downloads'),'dreamer-diagnostics.json'),filters:[{name:'JSON',extensions:['json']}]});if(choice.canceled||!choice.filePath)return null;const all=globalSettings.redactedDiagnostic({preferences:await globalSettings.readPreferences(preferencesPath()),system:await globalSettings.readSnapshot(systemSnapshotPath()),ports:selected.has('ports')?await globalSettings.scanPorts(portRegistryPath(),await readRegistry(),ports):null,audit:storageAuditResult,registry:await readRegistry()});const exportData={generatedAt:all.generatedAt,dreamer:all.dreamer};for(const section of selected)exportData[section]=all[section];await fs.writeFile(choice.filePath,JSON.stringify(exportData,null,2));return choice.filePath});
registerIpcHandle('registry:save', async (_e, item) => { const items = await readRegistry(); const duplicate=items.find(x=>x.path.toLowerCase()===item.path.toLowerCase()&&x.id!==item.id); if(duplicate) throw Error('This project is already registered.'); const i = items.findIndex(x => x.id === item.id); if (i < 0) items.unshift(item); else { item={...item,targets:items[i].targets,launcherDiscovery:items[i].launcherDiscovery}; delete item.launcherReview; delete item.invalidLaunchers; items[i] = item; } await saveRegistry(items); await ports.syncApplication(portRegistryPath(), item); return items; });
registerIpcHandle('registry:reorder', async (_e, ids) => { const items=await readRegistry(); if(!Array.isArray(ids)||ids.length!==items.length||new Set(ids).size!==items.length)throw Error('The library changed while cards were being rearranged. Refresh and try again.'); const byId=new Map(items.map(item=>[item.id,item])); if(ids.some(id=>typeof id!=='string'||!byId.has(id)))throw Error('The library changed while cards were being rearranged. Refresh and try again.'); const ordered=ids.map(id=>byId.get(id)); await saveRegistry(ordered); return ordered.map(item=>item.id); });
registerIpcHandle('registry:remove', async (_e, id) => { if(launcherRuntime.has(String(id)))await stop(id);externalStates.delete(String(id));lastFailedTargets.delete(String(id));activeAttemptTargets.delete(String(id));const items = (await readRegistry()).filter(x => x.id !== id); await saveRegistry(items); await ports.removeApplication(portRegistryPath(), id); return items; });
registerIpcHandle('project:pick', async () => { const r = await dialog.showOpenDialog({ properties: ['openDirectory'] }); return r.canceled ? null : inspect(r.filePaths[0]); });
registerIpcHandle('project:pick-logo', async () => { const r = await dialog.showOpenDialog({ properties: ['openFile'], filters: [{ name: 'Application logo', extensions: ['png','jpg','jpeg','webp','svg','ico'] }] });if(r.canceled||!r.filePaths[0])return null;const file=r.filePaths[0],info=await fs.lstat(file).catch(()=>null);if(!info?.isFile()||info.isSymbolicLink()||info.size>4*1024*1024)throw Error('Choose a regular image file no larger than 4 MB.');const bytes=await fs.readFile(file),checked=validateImageBuffer(bytes,path.extname(file));if(!checked.ok)throw Error(checked.reason);return file; });
registerIpcHandle('project:inspect', (_e, dir) => inspect(dir));
registerIpcHandle('incubation:list',()=>readIncubations());
registerIpcHandle('incubation:spec',()=>fs.readFile(path.join(__dirname,'..','docs','dreamer-launcher-spec-v1.md'),'utf8'));
registerIpcHandle('incubation:inspect',async(event,dir)=>{
 const selectedRoot=path.resolve(String(dir||'')),stat=await fs.lstat(selectedRoot).catch(()=>null);if(!stat?.isDirectory()||stat.isSymbolicLink())throw Error('Choose an accessible project folder without a symbolic link or junction.');const root=await fs.realpath(selectedRoot);if(!samePath(root,selectedRoot))throw Error('Project folder resolves through a link. Choose its real folder location.');
 const registry=await readRegistry(),existing=registry.find(item=>item.path.toLowerCase()===root.toLowerCase());if(existing)throw Error(`${existing.name} is already in your library.`);
 const rows=await readIncubations();let row=rows.find(item=>item.path.toLowerCase()===root.toLowerCase());
 const forms=['01','02','15','16','17','18'],used=new Set([...registry.map(item=>item.background),...rows.filter(item=>item.id!==row?.id).map(item=>item.background)]),assignedForm=row?.background||forms.find(form=>!used.has(form))||forms[rows.length%forms.length];
 let manifest={};try{manifest=JSON.parse(await readProjectFile(root,'dreamer.json',256*1024))}catch{}let pkg={};try{pkg=JSON.parse(await readProjectFile(root,'package.json',1024*1024))}catch{}
 const detectedName=typeof manifest.name==='string'&&manifest.name.trim()?manifest.name:pkg.name||path.basename(root),createdAt=row?.createdAt||new Date().toISOString();
 row={id:row?.id||randomUUID(),path:root,name:detectedName,architecture:pkg.name?'Node.js':'Unknown',background:assignedForm,createdAt,checkedAt:new Date().toISOString(),status:'checking',issues:row?.issues||[],discovery:row?.discovery||null,application:row?.application||{name:detectedName,path:root}};
 const index=rows.findIndex(item=>item.id===row.id);if(index<0)rows.push(row);else rows[index]=row;await saveIncubations(rows);
 const sendProgress=progress=>{if(!event.sender.isDestroyed())event.sender.send('incubation:progress',{id:row.id,path:root,name:detectedName,background:assignedForm,...progress})};
 sendProgress({completed:[],details:{name:detectedName}});
 const discovery=await discoverProject(root,{onProgress:sendProgress});const appInfo=await inspect(root,discovery);
 const issues=[];if(!discovery.manifest||discovery.manifest.manifestVersion!==1)issues.push('A valid Dreamer V1 dreamer.json manifest is required.');if(!(discovery.targets||[]).length)issues.push(...(discovery.problems||['No verified one-click launcher was found.']));if((discovery.errors||[]).length)issues.push(...discovery.errors.map(e=>`${e.field}: ${e.message}`));
 for(const target of discovery.targets||[]){if(target.kind!=='hosted'&&!target.readiness)issues.push(`${target.name}: readiness is not configured.`);if(target.kind==='process'&&target.shutdown?.mode!=='process-tree')issues.push(`${target.name}: process-tree shutdown is not configured.`);if(target.detached)issues.push(`${target.name}: detached launchers cannot be safely managed.`);if(target.interactive)issues.push(`${target.name}: interactive launchers cannot start with one click.`)}
 const uniqueIssues=[...new Set(issues)],runtimeRequirements=discovery.runtimeRequirements||[];
 const createdAtFinal=row.createdAt;row={...row,name:appInfo.name,architecture:discovery.architecture||'Unknown',background:assignedForm,createdAt:createdAtFinal,checkedAt:new Date().toISOString(),status:uniqueIssues.length?'incubating':'ready',issues:uniqueIssues,discovery,application:appInfo,runtimeRequirements};
 const finalIndex=rows.findIndex(item=>item.id===row.id);if(finalIndex<0)rows.push(row);else rows[finalIndex]=row;await saveIncubations(rows);return row;
});
registerIpcHandle('incubation:create',async(_e,name,dest,initGit,agentIds)=>{
 const title=String(name||'').trim();if(!title)throw Error('Enter a project name.');const safe=title.replace(/[<>:"/\\|?*\x00-\x1f]/g,'-').replace(/[. ]+$/,'');if(!safe)throw Error('Choose a valid project name.');const selectedParent=path.resolve(String(dest||'')),parentInfo=await fs.lstat(selectedParent).catch(()=>null),parent=await fs.realpath(selectedParent).catch(()=>null);if(!parentInfo?.isDirectory()||parentInfo.isSymbolicLink()||!parent||!samePath(parent,selectedParent))throw Error('Choose an accessible destination folder without a symbolic link or junction.');const root=path.join(parent,safe);try{await fs.lstat(root);throw Error('That destination already exists. Dreamer will not overwrite it.')}catch(error){if(error.code!=='ENOENT')throw error}
 await fs.mkdir(root,{recursive:false});try{await fs.mkdir(path.join(root,'.dreamer'),{recursive:false});await agents.scaffold(root,agentIds);await fs.writeFile(path.join(root,'README.md'),`# ${title}\n\nNew Dream project. Add project purpose, architecture, setup, and verified run instructions here.\n`,{flag:'wx'});await fs.writeFile(path.join(root,'dreamer.example.json'),JSON.stringify({manifestVersion:1,name:title,defaultLauncherId:'live',targets:[{id:'live',name:'Live',stage:'live',kind:'process',cwd:'.',command:'',args:[],readiness:{type:'process',stableForMs:1000,timeoutMs:30000},shutdown:{mode:'process-tree',gracePeriodMs:8000}}]},null,2)+'\n',{flag:'wx'});await fs.copyFile(path.join(__dirname,'..','docs','dreamer-launcher-spec-v1.md'),path.join(root,'.dreamer','launcher-spec.md'),fsSync.constants.COPYFILE_EXCL);if(initGit){const result=spawnSync('git',['init',root],{encoding:'utf8',windowsHide:true,shell:false,timeout:15000,maxBuffer:65536,env:{...process.env,GIT_TERMINAL_PROMPT:'0',GIT_OPTIONAL_LOCKS:'0'}});if(result.error)throw result.error;if(result.status!==0)throw Error(result.stderr||'Git initialisation failed.')}return true}catch(error){throw Error(`Project creation stopped; files already created at ${root} were preserved for review. ${error.message}`)}
});
registerIpcHandle('incubation:birth',async(_e,id)=>{const rows=await readIncubations(),row=rows.find(item=>item.id===String(id));if(!row||row.status!=='ready')throw Error('Recheck this project and resolve all blocking requirements before adding it to the library.');const current=await discoverProject(row.path);if(current.manifestStatus!=='valid'||JSON.stringify(current.manifest)!==JSON.stringify(row.discovery.manifest)||JSON.stringify(current.targets)!==JSON.stringify(row.discovery.targets))throw Error('The project launcher configuration changed after validation. Check the project again before welcoming it.');const items=await readRegistry();if(items.some(item=>item.path.toLowerCase()===row.path.toLowerCase()))throw Error('This project is already registered.');const record={...row.application,id:randomUUID(),path:row.path,name:row.discovery.manifest?.name||row.name,tagline:row.discovery.manifest?.tagline||'',logo:row.application.logo||'',brandColor:row.discovery.manifest?.brandColor||'#a48aff',background:row.background||'01',targets:row.discovery.targets.map(target=>({...target,dreamerAccepted:false,requiresApproval:true}))};items.unshift(record);await saveRegistry(items);await ports.syncApplication(portRegistryPath(),record);await saveIncubations(rows.filter(item=>item.id!==row.id));return record;});
registerIpcHandle('launcher:discover', async (_e, id) => {
 const original=(await readRegistry()).find(item=>item.id===String(id));
 if(!original)throw Error('This application is not in Dreamer’s registry.');
 const discovery=await discoverProject(original.path);
 const items=await readRegistry(),application=items.find(item=>item.id===String(id));
 if(!application||application.path!==original.path)throw Error('The registered project changed during discovery. Recheck it again.');
 const reconciled=reconcileSavedTargets(application,discovery);
 if(reconciled.reliable){application.targets=reconciled.targets;application.portServices=discovery.ports||[]}
 application.launcherDiscovery=discovery;
 await saveRegistry(items);
 if(reconciled.reliable){await ports.syncApplication(portRegistryPath(),application);await ports.pruneLauncherAssignments(portRegistryPath(),application.id,reconciled.removed.map(target=>target.id))}
 return {discovery,review:launcherReviewFor(application,discovery),removed:reconciled.removed.map(target=>({id:target.id||null,name:target.name||'Unnamed launcher'})),reliable:reconciled.reliable};
});
registerIpcHandle('launcher:accept', async (_e, id, targetId, makeDefault=false) => {
 const items=await readRegistry(),application=items.find(item=>item.id===String(id));
 if(!application)throw Error('This application is not in Dreamer’s registry.');
 const discovery=await discoverProject(application.path),proposal=(discovery.targets||[]).find(item=>item.id===String(targetId));
 if(!proposal)throw Error('This launcher is no longer present in read-only discovery. Redetect and review the current project configuration.');
 const accepted=launcherReviewFor(application,discovery).accepted;
 if(makeDefault){const reason=defaultLauncherReason(proposal,accepted,application.path);if(reason)throw Error(reason)}
 const saved=await persistLauncherAcceptance(registryPath(),String(id),proposal,discovery,Boolean(makeDefault),accepted);
 await ports.syncApplication(portRegistryPath(),saved);
 return {...saved,launcherReview:launcherReviewFor(saved,discovery)};
});
registerIpcHandle('launcher:set-default', async (_e, id, targetId) => {
 const items=await readRegistry(),application=items.find(item=>item.id===String(id));
 if(!application)throw Error('This application is not in Dreamer’s registry.');
 const target=(application.targets||[]).find(item=>item.id===String(targetId));
 if(!target||invalidLauncherReason(target,application.path)||!launcherReviewFor(application,application.launcherDiscovery).accepted.some(item=>item.id===target.id))throw Error('Only a valid accepted launcher can be selected as default.');
 const reason=defaultLauncherReason(target,launcherReviewFor(application,application.launcherDiscovery).accepted,application.path);if(reason)throw Error(reason);
 application.targets=application.targets.map(item=>({...item,default:item.id===target.id}));
 await saveRegistry(items);
 return {...application,launcherReview:launcherReviewFor(application,application.launcherDiscovery)};
});
registerIpcHandle('project:ports', async (_e, id) => { const item=(await readRegistry()).find(x=>x.id===String(id)); if(!item) throw Error('Application is not registered.'); return ports.inspectApplicationPorts(portRegistryPath(),item); });
registerIpcHandle('project:clone', async (_e, value, destination) => {
 const fixtureFileClone=!app.isPackaged&&acceptanceRun&&/^file:\/\//i.test(String(value||''));
 const url=fixtureFileClone?validateAgentGitUrl(value):validateCloneUrl(value), parent=path.resolve(String(destination||''));
 const parentInfo=await fs.lstat(parent).catch(()=>null),parentReal=await fs.realpath(parent).catch(()=>null);
 if(!parentInfo?.isDirectory()||parentInfo.isSymbolicLink()||!parentReal||!samePath(parentReal,parent))throw Error('Choose an accessible destination folder without a symbolic link or junction.');
 const name=cloneFolderName(url),dest=path.join(parentReal,name);
 if(!isWithin(parentReal,dest))throw Error('Repository destination is invalid.');
 try{await fs.lstat(dest);throw Error('The clone destination already exists. Dreamer will not overwrite it.')}catch(error){if(error.code!=='ENOENT')throw error}
   const registered=await readRegistry(),excludedRoots=[parentReal,...registered.map(item=>item.path).filter(Boolean)],gitEnv=Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^GIT_/i.test(key)));
   gitEnv.PATH=(gitEnv.PATH||'').split(path.delimiter).filter(entry=>entry&&!excludedRoots.some(root=>isWithin(root,path.isAbsolute(entry)?entry:path.resolve(parentReal,entry)))).join(path.delimiter);
   Object.assign(gitEnv,{GIT_TERMINAL_PROMPT:'0',GIT_OPTIONAL_LOCKS:'0'});
   const gitExecutable=acceptanceRun&&acceptanceGitPath?verifiedAcceptanceGitPath(excludedRoots):resolveSystemExecutable('git.exe',{env:gitEnv,excludedRoots});
   const runGit=(args,{cwd,stdout=null,timeoutMs=120_000}={})=>new Promise((resolve,reject)=>{
     let child,output='',settled=false,timedOut=false,timer,streamTask=Promise.resolve();
     const finish=error=>{if(settled)return;settled=true;clearTimeout(timer);error?reject(error):resolve()};
     try{child=spawn(gitExecutable,args,{cwd,shell:false,windowsHide:true,stdio:['ignore',stdout?'pipe':'ignore','pipe'],env:gitEnv})}catch(error){finish(error);return}
     const cap=chunk=>{output=(output+String(chunk)).slice(-24_000)};child.stderr.on('data',cap);
     if(stdout){child.stdout.on('error',finish);streamTask=Promise.resolve().then(()=>stdout(child.stdout));streamTask.catch(error=>{try{child.kill()}catch{}finish(error)})}
     timer=setTimeout(()=>{timedOut=true;try{child.kill()}catch{}finish(Error(`Git ${args.includes('clone')?'clone':'archive'} timed out. Any partial destination was left for review.`))},timeoutMs);
     child.on('error',error=>finish(error));child.on('close',code=>{if(code!==0){finish(Error(timedOut?'Git operation timed out.':output.trim()||`Git operation exited ${code}.`));return}streamTask.then(()=>finish(),finish)});
   });
   await runGit(['-c','protocol.allow=never','-c','protocol.https.allow=always','-c','protocol.ssh.allow=always',...(fixtureFileClone?['-c','protocol.file.allow=always']:[]),'-c','protocol.ext.allow=never','-c','core.hooksPath=NUL','clone','--no-checkout','--depth=1','--no-recurse-submodules',url,dest],{cwd:parentReal});
   const clonedReal=await fs.realpath(dest),clonedInfo=await fs.lstat(dest);
   if(!clonedInfo.isDirectory()||clonedInfo.isSymbolicLink()||!isWithin(parentReal,clonedReal))throw Error('Git created an unexpected destination.');
   await runGit(['-C',clonedReal,'-c','core.hooksPath=NUL','archive','--format=tar','HEAD'],{cwd:parentReal,stdout:stream=>extractGitArchive(stream,clonedReal)});
   const finalReal=await fs.realpath(dest),finalInfo=await fs.lstat(dest);
   if(!finalInfo.isDirectory()||finalInfo.isSymbolicLink()||!isWithin(parentReal,finalReal))throw Error('The repository created an unexpected destination. It was not imported.');
   return await inspect(finalReal);
});
registerIpcHandle('dialog:folder', async () => { const r = await dialog.showOpenDialog({ properties: ['openDirectory','createDirectory'] }); return r.canceled ? null : r.filePaths[0]; });
registerIpcHandle('project:run', async (event, appId, target, confirmed) => { if (!confirmed) throw Error('Execution confirmation required'); return launch(appId,target,event.sender); });
registerIpcHandle('project:retry', async (event,id) => { const key=String(id),target=lastFailedTargets.get(key);if(!target)throw Error('No failed launcher is available to retry.');return launch(key,target,event.sender); });
registerIpcHandle('launcher:approval-response', async (event,requestId,choice) => { const pending=pendingLaunchApprovals.get(String(requestId));if(!pending||pending.sender!==event.sender)throw Error('This launcher approval request is no longer active.');if(!['cancel','once','always'].includes(choice))throw Error('Invalid launcher approval choice.');pending.finish(choice);return true; });
registerIpcHandle('project:stop', (_e,id) => stop(id));
async function registeredProjectPath(value){if(typeof value!=='string'||value.length>4096||!path.isAbsolute(value))throw Error('Project path must be absolute.');const items=await readRegistry(),entry=items.find(item=>typeof item.path==='string'&&samePath(item.path,value));if(!entry)throw Error('This operation is limited to a registered Dream.');const real=await fs.realpath(value),info=await fs.lstat(value);if(!info.isDirectory()||info.isSymbolicLink()||!samePath(real,value))throw Error('Registered project path changed or is not a real folder.');return real}
registerIpcHandle('project:git', async (_e,dir) => gitInfo(await registeredProjectPath(dir)));
registerIpcHandle('project:open-folder', async (_e, dir) => { if(typeof dir!=='string'||!path.isAbsolute(dir))throw Error('Project folder path must be absolute');const info=await fs.stat(dir);if(!info.isDirectory())throw Error('Project folder is unavailable');const error=await shell.openPath(dir);if(error)throw Error(error);return {status:'opened'}; });
registerIpcHandle('project:updates', async (_e,dir) => dependencyInfo(await registeredProjectPath(dir)));
registerIpcHandle('shell:open', (_e,value) => {const url=safeOpenUrl(value);if(!url)throw Error('Only secure HTTPS links or local HTTP links are allowed.');return shell.openExternal(url); });
registerIpcHandle('clipboard:write', (_e,value) => { acceptanceClipboard.writeText(String(value||'')); return true; });

async function inspect(dir,knownDiscovery) {
 const root=await fs.realpath(path.resolve(String(dir||''))),discovery=knownDiscovery||await discoverProject(root),manifest=discovery.manifest||{};
 let files=[],pkg={};try{files=await fs.readdir(root);const packageText=await readProjectFile(root,'package.json',1024*1024);if(packageText)pkg=JSON.parse(packageText)}catch{}
 const targets=(discovery.targets||[]).map(target=>({...target,dreamerAccepted:true}));
 const proposedLogo=typeof manifest.logo==='string'&&safeProjectLogo(manifest.logo)?manifest.logo:'';
 const fallbackLogo=['logo.svg','logo.png','icon.png','public/logo.svg','public/logo.png'].find(x=>files.includes(x)||x.includes('/')&&fsSync.existsSync(path.join(root,x)));
 const logo=await safeProjectImage(root,proposedLogo||fallbackLogo||'');
 const git=await gitInfo(root).catch(()=>({available:false,tag:'',branch:'',status:'unavailable',remote:'',checkedAt:new Date().toISOString()}));
 const version=git.tag||manifest.version||pkg.version||'';
 const launcherDiscovery={...discovery,manifest:manifest||{},targets,defaultLauncherId:discovery.defaultLauncherId||targets.find(t=>t.default)?.id||null};
 return { id:randomUUID(), path:root, name:manifest.name||pkg.name||path.basename(root), version, logo, brandColor:manifest.brandColor||'#a48aff', dependencies:pkg.dependencies||{}, devDependencies:pkg.devDependencies||{}, targets, manifest, launcherDiscovery, portServices:discovery.ports||[], git, warnings:[] };
 }
function sendRuntime(channel,payload){const enriched={...payload};const applicationId=String(payload.id||'');let session=runtimeLogSession(applicationId,payload.sessionId||activeLogSessions.get(applicationId));if(channel==='runtime:status'&&session)enriched.targetName=session.targetName;if(channel==='runtime:log'){session=session||runtimeSessions.get(applicationId)?.[0];if(session){enriched.sessionId=session.id;const entry=appendRuntimeEntry(session,payload.stream||'output',payload.text,payload.level);enriched.entry=entry}}else if(channel==='runtime:status'){if(session){enriched.sessionId=session.id;session.state=payload.status;if(['opened','cancelled','stopped','failed','error','blocked'].includes(payload.status))session.endedAt=new Date().toISOString();const entry=appendRuntimeEntry(session,'event',`${payload.status}${payload.code!==undefined&&payload.code!==null?` · exit ${payload.code}`:''}${payload.signal?` · ${payload.signal}`:''}${payload.error?` · ${payload.error}`:''}`);enriched.entry=entry}if(['stopped','failed','error','blocked','opened','cancelled'].includes(payload.status))ports.releaseTargetPorts(applicationId);if(['failed','error','blocked'].includes(payload.status)){const target=activeAttemptTargets.get(applicationId);if(target)lastFailedTargets.set(applicationId,target)}if(payload.status==='running')lastFailedTargets.delete(applicationId)}const w=BrowserWindow.getAllWindows()[0];if(w&&!w.isDestroyed())w.webContents.send(channel,enriched)}

const launcherRuntime=createLauncherRuntime({platform:process.platform,env:process.env,spawnImpl:spawn,onLog:payload=>sendRuntime('runtime:log',payload),onStatus:payload=>sendRuntime('runtime:status',payload),openExternal:url=>shell.openExternal(url)});
async function scanRunningApplications(applicationId=null){
 const items=(await readRegistry()).filter(item=>!applicationId||item.id===applicationId);
 const portData=await ports.read(portRegistryPath());
 for(const application of items){
  if(pendingLaunches.has(application.id)||launcherRuntime.has(application.id))continue;
  let detected=null,unverifiedReason='';const confirmed=[];
  for(const target of application.targets||[]){
   if(invalidLauncherReason(target,application.path)||target.kind==='hosted')continue;
   const candidate=target.readiness?target:{...target,readiness:await inferLauncherReadiness(application.path,target).catch(()=>null)};
   const assigned=portData.applications.find(item=>item.id===application.id)?.services?.find(item=>item.id===`launcher-${target.id}`)?.assignment;
   const checkedTarget=assigned&&assigned!==ports.targetPort(candidate)&&ports.validPortBinding(candidate)?ports.withPort(candidate,assigned):candidate;
   const result=await detectExternal(application,checkedTarget);
   if(result.status==='external-running')confirmed.push(result);
   if(result.status==='external-unverified'&&!detected)detected=result;
   if(result.status==='unverified'&&!unverifiedReason)unverifiedReason=result.reason;
  }
  if(confirmed.length===1)detected=confirmed[0];
  else if(confirmed.length>1)detected={status:'external-unverified',reason:`A responding service belongs to ${application.name}, but multiple launchers match its process. The active build cannot be verified.`};
  if(!detected&&unverifiedReason)detected={status:'startup-unverified',reason:unverifiedReason};
  if(detected)externalStates.set(application.id,detected);
  else externalStates.delete(application.id);
  const w=BrowserWindow.getAllWindows()[0];
  if(w&&!w.isDestroyed()&&detected)w.webContents.send('runtime:status',{id:application.id,...detected,ownership:'external',error:detected.reason||null});
  else if(w&&!w.isDestroyed()&&applicationId)w.webContents.send('runtime:status',{id:application.id,status:'idle',ownership:'external-cleared'});
 }
 return Object.fromEntries(externalStates);
}
app.on('before-quit',event=>{flushRuntimeLogs();if(closingForManagedProcesses||!launcherRuntime.activeIds().length)return;event.preventDefault();closingForManagedProcesses=true;Promise.all(launcherRuntime.activeIds().map(id=>stop(id))).finally(()=>app.quit())});

function launcherFingerprint(application,target,invocation){let identity=null;try{const stat=fsSync.statSync(invocation?.command);if(stat.isFile())identity={size:stat.size,mtimeMs:stat.mtimeMs,ino:stat.ino||0}}catch{}return createHash('sha256').update(JSON.stringify({applicationId:application.id,projectPath:path.resolve(application.path),id:target.id||'',stage:target.stage||'',kind:target.kind||'process',command:target.command||'',args:Array.isArray(target.args)?target.args:[],cwd:path.resolve(target.cwd||application.path),url:target.url||'',readiness:target.readiness||null,shutdown:target.shutdown||null,openUrl:target.openUrl||'',portBinding:target.portBinding||null,sharedKey:target.sharedKey||'',scriptPath:target.scriptPath||'',scriptHash:target.scriptHash||'',packageScript:target.packageScript||'',scriptCommand:target.scriptCommand||'',resolvedCommand:invocation?.command||'',resolvedArgs:invocation?.args||[],resolvedShim:invocation?.shimPath||'',resolvedShimHash:invocation?.shimHash||'',resolvedExecutableIdentity:identity})).digest('hex')}
function previouslyApproved(application,target){try{if(target.kind==='hosted'||(!target.kind&&target.url))return false;const invocation=resolveInvocation(target.command,Array.isArray(target.args)?target.args:[],{platform:process.platform,env:process.env});return readLaunchApprovals().has(launcherFingerprint(application,target,invocation))}catch{return false}}
function launcherReviewFor(application,discovery){return reconcileLaunchers(application,discovery,target=>previouslyApproved(application,target))}
function stableValue(value){if(Array.isArray(value))return value.map(stableValue);if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(key=>[key,stableValue(value[key])]));return value}
function targetEquivalent(saved,requested){const fields=['id','name','stage','kind','command','args','cwd','url','readiness','shutdown','openUrl','portBinding','sharedKey','packageScript','scriptCommand','scriptPath','scriptHash','detached'];return fields.every(field=>JSON.stringify(stableValue(saved?.[field]??null))===JSON.stringify(stableValue(requested?.[field]??null)))}
function isWithin(root,candidate){const relative=path.relative(path.resolve(root),path.resolve(candidate));return relative===''||(!relative.startsWith(`..${path.sep}`)&&relative!=='..'&&!path.isAbsolute(relative))}
function samePath(a,b){const left=path.resolve(a),right=path.resolve(b);return process.platform==='win32'?left.toLowerCase()===right.toLowerCase():left===right}
async function readProjectFile(root,relative,maxBytes=1024*1024){const rootReal=await fs.realpath(root),file=path.resolve(rootReal,relative);if(!isWithin(rootReal,file))return '';const info=await fs.lstat(file).catch(error=>error.code==='ENOENT'?null:Promise.reject(error));if(!info||info.isSymbolicLink()||!info.isFile()||info.size>maxBytes)return '';const real=await fs.realpath(file).catch(()=>null);if(!real||!isWithin(rootReal,real))return '';return fs.readFile(real,'utf8')}
async function safeProjectImage(root,relative){if(!relative||!safeProjectLogo(relative))return '';const rootReal=await fs.realpath(root),file=path.resolve(rootReal,relative);if(!isWithin(rootReal,file))return '';const info=await fs.lstat(file).catch(()=>null);if(!info?.isFile()||info.isSymbolicLink()||info.size>4*1024*1024)return '';const real=await fs.realpath(file).catch(()=>null);if(!real||!isWithin(rootReal,real))return '';const checked=validateImageBuffer(await fs.readFile(real),path.extname(real));return checked.ok?relative:''}
let launchApprovals=null;
function approvalFile(){return path.join(app.getPath('userData'),'launcher-approvals.json')}
function readLaunchApprovals(){if(launchApprovals)return launchApprovals;try{const values=JSON.parse(fsSync.readFileSync(approvalFile(),'utf8'));launchApprovals=new Set(Array.isArray(values)?values.filter(value=>typeof value==='string'):[])}catch{launchApprovals=new Set()}return launchApprovals}
function persistLaunchApprovals(){const file=approvalFile(),temp=`${file}.${process.pid}.tmp`;fsSync.mkdirSync(path.dirname(file),{recursive:true});fsSync.writeFileSync(temp,JSON.stringify([...readLaunchApprovals()]));fsSync.renameSync(temp,file)}
async function approveFirstLaunch(application,target,invocation,sender){
 const fingerprint=launcherFingerprint(application,target,invocation),approvals=readLaunchApprovals();if(approvals.has(fingerprint))return true;
 const cwd=path.resolve(target.cwd||application.path),args=(Array.isArray(target.args)?target.args:[]).map(value=>JSON.stringify(value)).join(' '),discovery=target.discoverySource||'Saved Dreamer configuration',script=target.scriptPath||target.packageScript||'',scriptCommand=target.scriptCommand||'';
 const detail=`Project: ${application.path}\nDiscovery source: ${discovery}\nStage: ${target.stage||'Legacy'}\nCommand: ${target.command}\nResolved executable: ${invocation.command}\nResolved arguments: ${(invocation.args||[]).map(value=>JSON.stringify(value)).join(' ')||'(none)'}\nArguments: ${args||'(none)'}\nWorking directory: ${cwd}${script?`\nStartup script: ${script}`:''}${scriptCommand?`\nConfigured script command: ${scriptCommand}`:''}\n\nThis exact launcher and discovered script content will be approved. A change to its executable, arguments, script or working directory requires approval again.`;
 if(!sender||sender.isDestroyed())return false;
 return new Promise(resolve=>{
  const requestId=randomUUID();let settled=false;const finish=choice=>{if(settled)return;settled=true;clearTimeout(timer);pendingLaunchApprovals.delete(requestId);sender.removeListener('destroyed',onDestroyed);if(choice==='always'){approvals.add(fingerprint);persistLaunchApprovals()}resolve(choice!=='cancel')};
  const onDestroyed=()=>finish('cancel'),timer=setTimeout(()=>finish('cancel'),120000);
  pendingLaunchApprovals.set(requestId,{sender,finish});sender.once('destroyed',onDestroyed);
  try{sender.send('launcher:approval-request',{requestId,title:'Approve application launch',message:`Allow Dreamer to run ${target.name||application.name}?`,detail})}catch{finish('cancel')}
 });
}
async function checkLaunchPrerequisites(application,target,invocation){
 const projectRoot=await fs.realpath(application.path).catch(()=>null);
 if(!projectRoot)return 'Project folder is unavailable.';
 const ensureContainedFile=async(file)=>{
  const absolute=path.resolve(application.path,file);
  if(!isWithin(application.path,absolute))return false;
  const info=await fs.lstat(absolute).catch(()=>null);
  if(!info?.isFile()||info.isSymbolicLink())return false;
  const real=await fs.realpath(absolute).catch(()=>null);
  return Boolean(real&&isWithin(projectRoot,real));
 };
 if(target.scriptPath){
  const script=path.resolve(application.path,target.scriptPath);
  if(!await ensureContainedFile(target.scriptPath))return `Startup script is unavailable or resolves outside the project: ${script}`;
  if(target.scriptHash){
   const chain=Array.isArray(target.scriptChain)&&target.scriptChain.length?target.scriptChain:[script],body=[];
   for(const file of chain){const full=path.resolve(application.path,file);if(!await ensureContainedFile(file))return `Startup chain leaves the project or is unavailable: ${full}`;const content=await fs.readFile(full,'utf8').catch(()=>null);if(content===null)return `Startup chain file is unavailable: ${full}`;body.push(content)}
   const hash=createHash('sha256').update(body.join('\n')).digest('hex');if(hash!==target.scriptHash)return `Startup script changed since launcher acceptance: ${script}. Redetect and accept the changed launcher.`
  }
 }
 if(target.packageScript){
  let pkg;try{pkg=JSON.parse(await fs.readFile(path.join(application.path,'package.json'),'utf8'))}catch{return 'package.json is unavailable for the accepted package script.'}
  if(typeof pkg.scripts?.[target.packageScript]!=='string')return `Package script ${target.packageScript} is missing.`;
  if(target.scriptCommand&&pkg.scripts[target.packageScript]!==target.scriptCommand)return `Package script ${target.packageScript} changed since acceptance. Redetect and accept the changed launcher.`;
 }
 if(path.isAbsolute(invocation.command)&&!(await fs.stat(invocation.command).catch(()=>null))?.isFile())return `Launcher executable is unavailable: ${invocation.command}`;
 return null;
}
async function launch(id,requested,sender){
 const key=String(id);
 if(pendingLaunches.has(key))return pendingLaunches.get(key);
 const operation=(async()=>{
  const items=await readRegistry(),application=items.find(item=>item.id===key);
  if(!application)throw Error('This application is not in Dreamer’s registry.');
  const saved=(application.targets||[]).find(target=>target.id&&requested?.id?target.id===requested.id:targetEquivalent(target,requested));
  if(!saved||!targetEquivalent(saved,requested))throw Error('The selected launcher is not in the accepted registry configuration. Redetect and explicitly accept it before running.');
  if(externalStates.get(key)?.status==='external-running')return {status:'external-running',error:'This application is running outside Dreamer. Recheck the application after stopping it with its original launcher.'};
  if(launcherRuntime.has(key))return {status:launcherRuntime.state(key)};
  activeAttemptTargets.set(key,saved);
  const invalidReason=invalidLauncherReason(saved,application.path);
  if(invalidReason)return failedLaunch(key,saved,new Error(`Invalid saved launcher will not be executed: ${invalidReason} Review a discovered launcher and accept it first.`),'blocked');
  if(requiresExplicitAcceptance(saved,previouslyApproved(application,saved)))return failedLaunch(key,saved,new Error('This discovered launcher has not been explicitly accepted. Review it in Application settings before running.'),'blocked');
  const hosted=saved.kind==='hosted'||(!saved.kind&&saved.url);
  let executionTarget=saved,invocation=null,portPlan=null;
  if(!hosted){
   if(typeof saved.command!=='string'||!saved.command.trim())return failedLaunch(key,saved,new Error('No launch command configured.'));
   if(saved.detached)return failedLaunch(key,saved,new Error('This launcher detaches from Dreamer, so Dreamer cannot safely own or stop its process tree.'),'blocked');
   if((saved.manifestVersion===1||application.manifest?.manifestVersion===1)&&!isWithin(application.path,saved.cwd||application.path))return failedLaunch(key,saved,new Error('V1 launch working directory must remain inside the project folder.'));
   const cwd=path.resolve(saved.cwd||application.path),info=await fs.lstat(cwd).catch(()=>null),rootReal=await fs.realpath(application.path).catch(()=>null),cwdReal=await fs.realpath(cwd).catch(()=>null);
   if(!info?.isDirectory()||info.isSymbolicLink()||!cwdReal||!rootReal||((saved.manifestVersion===1||application.manifest?.manifestVersion===1)&&!isWithin(rootReal,cwdReal)))return failedLaunch(key,saved,new Error('The launcher working directory is unavailable or resolves outside the project.'));
   executionTarget={...saved,cwd};
   if(!executionTarget.readiness && application.manifest?.manifestVersion!==1)executionTarget.readiness=await inferLauncherReadiness(application.path,executionTarget);
   try{invocation=resolveInvocation(executionTarget.command,Array.isArray(executionTarget.args)?executionTarget.args:[],{platform:process.platform,env:process.env})}
   catch(error){const session=createRuntimeSession(key,executionTarget);sendRuntime('runtime:log',{id:key,sessionId:session.id,stream:'stderr',text:`Launcher resolution error: ${error.message}`,level:'error'});sendRuntime('runtime:status',{id:key,sessionId:session.id,status:'blocked',code:null,error:error.message});return {status:'blocked',error:error.message}}
   const prerequisite=await checkLaunchPrerequisites(application,executionTarget,invocation);
   if(prerequisite)return failedLaunch(key,saved,new Error(prerequisite),'blocked');
   const plan=await ports.prepareTargetPorts(portRegistryPath(),application,executionTarget);
   portPlan=plan;
   if(plan.conflicts.length){const message=plan.conflicts.map(item=>`Port ${item.port}: ${item.reason}${item.recommendation?` Suggested replacement: ${item.recommendation}.`:''}`).join('\n');return failedLaunch(key,saved,new Error(message),'blocked',plan.conflicts)}
   executionTarget=plan.target;
   if(plan.reassigned)invocation={...invocation,args:ports.validPortBinding(saved)?.argumentIndex!==undefined?resolveInvocation(executionTarget.command,executionTarget.args,{platform:process.platform,env:process.env}).args:invocation.args};
   if(saved.portBinding?.env)invocation.env={...process.env,[saved.portBinding.env]:String(plan.selectedPort)};
   if(!await approveFirstLaunch(application,executionTarget,invocation,sender)){
    ports.releaseTargetPorts(key);
    const session=createRuntimeSession(key,saved);
    sendRuntime('runtime:status',{id:key,sessionId:session.id,status:'cancelled',code:null});
    return {status:'cancelled'};
   }
  }
  const session=createRuntimeSession(key,executionTarget);
  if(!hosted&&portPlan?.reassigned)sendRuntime('runtime:log',{id:key,sessionId:session.id,stream:'event',text:`Port ${portPlan.originalPort} → ${portPlan.selectedPort}. ${portPlan.reason} Readiness and browser URL were updated together.`});
  const result=await launcherRuntime.start(key,executionTarget,session.id,invocation);
  if(result.status==='running'&&executionTarget.portBinding&&ports.validPortBinding(saved))await ports.saveTargetAssignment(portRegistryPath(),application,saved,portPlan?.selectedPort||executionTarget.portBinding.port,portPlan?.reason||'').catch(error=>sendRuntime('runtime:log',{id:key,sessionId:session.id,stream:'event',text:`Port assignment could not be saved: ${error.message}`,level:'warning'}));
  return result;
 })();
 pendingLaunches.set(key,operation);
 try{return await operation}finally{pendingLaunches.delete(key)}
}
function stop(id){if(externalStates.get(String(id))?.status==='external-running')throw Error('This application was started outside Dreamer. Stop it using its original launcher.');return launcherRuntime.stop(String(id))}
function failedLaunch(id,target,error,state='error',details=[]){const message=error instanceof Error?error.message:String(error),session=createRuntimeSession(String(id),target);sendRuntime('runtime:log',{id:String(id),sessionId:session.id,stream:'stderr',text:`Launch ${state}: ${message}`,level:'error'});for(const item of details)sendRuntime('runtime:log',{id:String(id),sessionId:session.id,stream:'event',text:`Port ${item.port}: ${item.reason}`,level:'warning'});sendRuntime('runtime:status',{id:String(id),sessionId:session.id,status:state,code:null,error:message});return {status:state,error:message,details}}
async function gitCommand(dir,args){let env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^GIT_/i.test(key)));const registered=await readRegistry().catch(()=>[]),blocked=[dir,...registered.map(item=>item.path)].filter(Boolean);env.PATH=(env.PATH||'').split(path.delimiter).filter(entry=>entry&&!blocked.some(root=>isWithin(root,path.isAbsolute(entry)?entry:path.resolve(dir,entry)))).join(path.delimiter);Object.assign(env,{GIT_TERMINAL_PROMPT:'0',GIT_OPTIONAL_LOCKS:'0'});let executable;try{executable=acceptanceGitPath?verifiedAcceptanceGitPath(blocked):resolveSystemExecutable('git.exe',{env,excludedRoots:blocked})}catch{return null}return new Promise(resolve=>{let p,output='',settled=false,timer;const done=value=>{if(settled)return;settled=true;clearTimeout(timer);resolve(value)};const stop=()=>{if(process.platform==='win32'&&Number.isInteger(p?.pid)){try{spawnSync(windowsTool('taskkill.exe',env),['/pid',String(p.pid),'/t','/f'],{windowsHide:true,shell:false,stdio:'ignore',timeout:2500,env})}catch{}}try{p?.kill()}catch{}};try{p=spawn(executable,['-c','core.hooksPath=NUL','-c','core.fsmonitor=false','-c','core.untrackedCache=false','-c','core.pager=cat','-C',dir,...args],{windowsHide:true,shell:false,stdio:['ignore','pipe','ignore'],env})}catch{return done(null)}timer=setTimeout(()=>{stop();done(null)},6000);p.on('error',()=>done(null));p.stdout.on('data',d=>{output+=d;if(output.length>65536){stop();done(null)}});p.on('close',code=>done(code===0?output.trim():null))})}
async function gitInfo(dir){const [tag,commit,branch,worktree,remote]=await Promise.all([gitCommand(dir,['describe','--tags','--abbrev=0']),gitCommand(dir,['rev-parse','--short','HEAD']),gitCommand(dir,['branch','--show-current']),gitCommand(dir,['status','--short']),gitCommand(dir,['remote','get-url','origin'])]);return {available:[tag,commit,branch,worktree,remote].some(value=>value!==null),commit:commit||'',tag:tag||'',branch:branch||'',status:worktree===null?'unavailable':worktree?'modified':'clean',remote:remote||'',checkedAt:new Date().toISOString()}}
function resolveReadOnlyInvocation(command,args,cwd){const env=globalSettings.safeCheckEnvironment();const safeArgs=command==='python'?['-I',...args]:args;if(process.platform!=='win32')return {command,args:safeArgs,env};if(!['node','npm','pnpm','yarn','bun'].includes(command))throw Error(`Unsupported read-only audit tool: ${command}`);let found;try{found=spawnSync(windowsTool('where.exe',env),[command],{encoding:'utf8',windowsHide:true,env,shell:false,timeout:3000,maxBuffer:32768})}catch{}const paths=(found?.stdout||'').split(/\r?\n/).map(x=>x.trim()).filter(Boolean).filter(file=>!globalSettings.isUnderProject(file,[cwd]));const selected=paths.find(x=>/\.(?:cmd|bat)$/i.test(x))||paths.find(x=>/\.exe$/i.test(x));if(!selected)throw Error(`No trusted system ${command} executable was found outside the project.`);const cleanPath=(env.PATH||'').split(path.delimiter).filter(entry=>entry&&!globalSettings.isUnderProject(path.resolve(cwd,entry),[cwd]));env.PATH=cleanPath.join(path.delimiter);const invocation=resolveInvocation(selected,safeArgs,{platform:'win32',env});return {...invocation,env}}
function runReadOnlyCommand(command,args,cwd,timeoutMs=12000,maxBytes=512*1024){return new Promise(resolve=>{let child,stdout='',stderr='',spawnError='',finished=false,timer;const done=value=>{if(finished)return;finished=true;clearTimeout(timer);resolve(value)};let invocation;try{invocation=resolveReadOnlyInvocation(command,args,cwd)}catch(error){done({code:null,stdout,stderr,error:error.message});return}const env=invocation.env||process.env;try{child=spawn(invocation.command,invocation.args,{cwd,shell:false,windowsHide:true,env,stdio:['ignore','pipe','pipe']})}catch(error){done({code:null,stdout,stderr,error:error.message});return}const stopTree=()=>{if(process.platform==='win32'&&Number.isInteger(child.pid)){try{spawnSync(windowsTool('taskkill.exe',env),['/pid',String(child.pid),'/t','/f'],{windowsHide:true,shell:false,env,timeout:3000,stdio:'ignore'})}catch{}}try{child.kill()}catch{}};const collect=(current,chunk)=>{const next=current+chunk.toString('utf8');if(Buffer.byteLength(next,'utf8')>maxBytes){stopTree();done({code:null,stdout:stdout.slice(0,12000),stderr:stderr.slice(0,12000),error:'Read-only check output exceeded the safe limit.'});return current}return next};timer=setTimeout(()=>{stopTree();done({code:null,stdout,stderr,error:'Read-only check timed out.'})},timeoutMs);child.stdout.on('data',chunk=>{stdout=collect(stdout,chunk)});child.stderr.on('data',chunk=>{stderr=collect(stderr,chunk)});child.on('error',error=>{spawnError=error.message;done({code:null,stdout,stderr,error:spawnError})});child.on('close',code=>done({code,stdout,stderr,error:spawnError||''}))})}
function packageManager(dir){const exists=x=>fsSync.existsSync(path.join(dir,x));let pkg={};try{pkg=JSON.parse(fsSync.readFileSync(path.join(dir,'package.json'),'utf8'))}catch{}return detectPackageManager(pkg,['pnpm-lock.yaml','yarn.lock','bun.lock','bun.lockb','package-lock.json'].filter(exists))}
function semverParts(value){const m=String(value||'').match(/v?(\d+)\.(\d+)\.(\d+)/);return m?[+m[1],+m[2],+m[3]]:null}
function compareVersions(a,b){for(let i=0;i<3;i++)if(a[i]!==b[i])return a[i]<b[i]?-1:1;return 0}
function runtimeSatisfies(version,range){const actual=semverParts(version);if(!actual||!range)return null;const alternatives=String(range).split('||');for(const alternative of alternatives){const tokens=alternative.replace(/,/g,' ').trim().split(/\s+/).filter(Boolean);let valid=true;for(const token of tokens){let op='',raw=token;if(/^(>=|<=|>|<|=|\^|~)/.test(raw)){op=raw.match(/^(>=|<=|>|<|=|\^|~)/)[0];raw=raw.slice(op.length)}const expected=semverParts(raw);if(!expected){const major=/^(\d+)(?:\.x|\.\*)?$/.exec(raw);if(major&&actual[0]===+major[1])continue;valid=false;break}const cmp=compareVersions(actual,expected);if(op==='>='&&cmp<0||op==='>'&&cmp<=0||op==='<='&&cmp>0||op==='<'&&cmp>=0||op==='='&&cmp!==0){valid=false;break}if(op==='^'){const upper=expected[0]>0?[expected[0]+1,0,0]:expected[1]>0?[0,expected[1]+1,0]:[0,0,expected[2]+1];if(cmp<0||compareVersions(actual,upper)>=0){valid=false;break}}if(op==='~'){const upper=[expected[0],expected[1]+1,0];if(cmp<0||compareVersions(actual,upper)>=0){valid=false;break}}if(!op&&cmp!==0){valid=false;break}}if(valid)return true}return false}
async function dependencyInfo(dir){const checkedAt=new Date().toISOString();let pkg={};try{pkg=JSON.parse(await fs.readFile(path.join(dir,'package.json'),'utf8'))}catch{return {available:false,missing:[],conflicts:[],conflictStatus:'unavailable',updates:[],updateStatus:'unavailable',warnings:['Project package.json is unavailable; dependency and runtime requirements could not be checked.'],runtimes:[],packageManager:'unavailable',checkedAt}}
 const pm=packageManager(dir),declared={...pkg.dependencies,...pkg.devDependencies,...pkg.peerDependencies},missing=[];for(const name of Object.keys(declared)){try{await fs.access(path.join(dir,'node_modules',name))}catch{missing.push({name,required:declared[name]})}}
 const conflicts=[];for(const name of new Set([...Object.keys(pkg.dependencies||{}),...Object.keys(pkg.devDependencies||{}),...Object.keys(pkg.peerDependencies||{})])){const ranges=[pkg.dependencies?.[name],pkg.devDependencies?.[name],pkg.peerDependencies?.[name]].filter(Boolean);if(new Set(ranges).size>1)conflicts.push({name,reason:'Declared with different version ranges in this project',required:ranges.join(' / ')})}
 let conflictStatus='unavailable',conflictMessage='Installed dependency conflict inspection is unavailable for this package manager.';if(pm==='npm'){const tree=await runReadOnlyCommand(pm,['ls','--json','--depth=0'],dir);let data=null;try{data=JSON.parse(tree.stdout||'')}catch{}if(data){conflictStatus='checked';conflictMessage='Installed dependency tree checked without running project scripts.';for(const problem of data.problems||[])if(/^(?:invalid|missing|peer|extraneous):/i.test(problem))conflicts.push({name:(problem.match(/^(?:invalid|missing|peer|extraneous):\s*([^@\s]+)/i)||[])[1]||'Dependency',reason:problem});for(const [name,detail]of Object.entries(data.dependencies||{}))if(detail?.invalid||detail?.missing||detail?.problems?.length)conflicts.push({name,reason:(detail.problems||[]).join('; ')||detail.invalid&&'Installed version does not satisfy the project range'||'Required package is missing',required:detail.required||'',installed:detail.version||''})}else{conflictMessage=tree.error||'Could not read npm’s dependency tree.'}}
 const runtimeNames={node:'Node.js',npm:'npm',pnpm:'pnpm',yarn:'Yarn',bun:'Bun'},runtimeTools=new Set(['node','npm',pm]),requirements={...(pkg.engines||{})};if(pkg.packageManager){const m=/^(npm|pnpm|yarn|bun)@(.+)$/.exec(pkg.packageManager);if(m)requirements[m[1]]=requirements[m[1]]||m[2]}
 const toolNames=new Set([...Object.keys(requirements).filter(x=>runtimeNames[x]),...runtimeTools]),runtimes=[];for(const tool of toolNames){const required=requirements[tool]||'';const result=await runReadOnlyCommand(tool,['--version'],dir),installed=result.code===0?String(result.stdout||result.stderr).trim().split(/\r?\n/)[0]:'';const compatible=required?runtimeSatisfies(installed,required):null;const state=!installed?'unavailable':!required?'unchecked':compatible===null?'unavailable':compatible?'healthy':'error';runtimes.push({name:runtimeNames[tool]||tool,tool,required:required||'Not specified',installed:installed||'Unavailable',state,explanation:!installed?'Runtime was not found on Dreamer’s PATH.':!required?'Project does not declare a version constraint.':compatible===null?'Version constraint could not be compared automatically.':compatible?'Installed version satisfies the project constraint.':`Installed version does not satisfy ${required}.`})}
 let updates=[],updateStatus='unavailable',updateMessage='Package update review is unavailable.';const outdated=await runReadOnlyCommand(pm,pm==='npm'?['outdated','--json','--ignore-scripts']:['outdated','--json'],dir);let updateData=null;try{updateData=JSON.parse(outdated.stdout||outdated.stderr||'{}')}catch{}if(updateData&&typeof updateData==='object'&&!Array.isArray(updateData)){updates=Object.entries(updateData).map(([name,x])=>({name,current:x.current||'',wanted:x.wanted||'',latest:x.latest||'',compatible:Boolean(x.wanted)}));updateStatus='checked';updateMessage='Updates reflect the project’s declared ranges and existing package manager.'}else updateMessage=outdated.error||outdated.stderr?.trim()||'Package manager did not return a readable update report.'
 const warnings=[];for(const runtime of runtimes)if(runtime.state==='error')warnings.push(runtime.explanation);else if(runtime.state==='unavailable'&&runtime.required!=='Not specified')warnings.push(`${runtime.name}: ${runtime.explanation}`);return {available:true,missing,conflicts,conflictStatus,conflictMessage,updates,updateStatus,updateMessage,warnings,runtimes,packageManager:pm,checkedAt}}
