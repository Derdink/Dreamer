// Disposable end-to-end exercise of the actual Electron renderer and IPC bridge.
module.exports = async function runAcceptance({w,app,dialog,clipboard,fs,path,root,readRegistry,readIncubations,registryPath,incubationPath}) {
  const {spawnSync} = require('node:child_process');
  const {pathToFileURL} = require('node:url');
  const base=path.join(root,'fixtures','onboarding-acceptance');
  const projectRoot=path.join(base,`projects-${process.pid}`);
  const evidence=path.join(base,'evidence');
  await fs.mkdir(projectRoot,{recursive:true});
  await fs.mkdir(evidence,{recursive:true});
  const results=[];const fsSync=require('node:fs');const checkpoint=x=>fsSync.appendFileSync(path.join(base,'progress.log'),new Date().toISOString()+' '+x+'\n');
  const record=(name,pass,detail)=>{results.push({name,status:pass?'PASS':'FAIL',detail}); checkpoint(name+' '+(pass?'PASS':'FAIL')); console.log('__ACCEPTANCE__'+JSON.stringify(results.at(-1)))};
  const untested=(name,detail)=>results.push({name,status:'UNTESTED',detail});
  const js=code=>w.webContents.executeJavaScript(code,true);
  const act=code=>js(`(async()=>{${code}})()`);
  const wait=async(code,timeout=12000)=>{const started=Date.now();while(Date.now()-started<timeout){const value=await js(code);if(value)return value;await new Promise(r=>setTimeout(r,70))}throw Error('Timed out waiting for '+code)};
  const visibleClick=async selector=>{const rect=await js(`(()=>{const e=document.querySelector(${JSON.stringify(selector)}),r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);w.webContents.debugger.attach('1.3');try{await w.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',x:rect.x,y:rect.y});await w.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mousePressed',x:rect.x,y:rect.y,button:'left',buttons:1,clickCount:1});await w.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseReleased',x:rect.x,y:rect.y,button:'left',buttons:0,clickCount:1})}finally{w.webContents.debugger.detach()}};
  const pressEscape=async()=>{w.webContents.debugger.attach('1.3');try{await w.webContents.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await w.webContents.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27})}finally{w.webContents.debugger.detach()}};
  const pressTab=async()=>{w.webContents.debugger.attach('1.3');try{await w.webContents.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await w.webContents.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9})}finally{w.webContents.debugger.detach()}};
  const shot=async(name)=>{const png=(await w.webContents.capturePage()).toPNG();if(png.length)await fs.writeFile(path.join(evidence,name+'.png'),png);return png.length};
  const overflowDebug=()=>js("(()=>{const host=document.querySelector('#content'),box=host.getBoundingClientRect();return [...host.querySelectorAll('*')].map(e=>{const r=e.getBoundingClientRect(),c=getComputedStyle(e);return {node:e.id?'#'+e.id:e.tagName.toLowerCase()+(e.classList?.length?'.'+[...e.classList].join('.'):''),left:+r.left.toFixed(1),right:+r.right.toFixed(1),scroll:e.scrollWidth,client:e.clientWidth,position:c.position,opacity:c.opacity,shared:e.dataset?.dreamerShared||''}}).filter(e=>e.left<box.left-.5||e.right>box.right+.5||e.scroll>e.client+1).slice(0,20)})()");
  const manifest=(name,form)=>({manifestVersion:1,name,tagline:'Disposable acceptance fixture',brandColor:'#9362cf',defaultLauncherId:'live',targets:[{id:'live',name:'Live',stage:'live',kind:'hosted',url:'https://example.com/'+name.toLowerCase()}]});
  const fixture=async(name,valid=true)=>{const dir=path.join(projectRoot,name);await fs.mkdir(dir,{recursive:true});await fs.writeFile(path.join(dir,'README.md'),`# ${name}\nDisposable fixture.\n`);if(valid)await fs.writeFile(path.join(dir,'dreamer.json'),JSON.stringify(manifest(name),null,2));return dir};
  const open=async(type)=>{await act("document.querySelector('#add-another').click();");await wait("document.querySelector('#onboarding')?.open").catch(()=>{});if(type)await act(`document.querySelector('[data-entry=${JSON.stringify(type)}]').click()`)};
  const state=()=>js("document.querySelector('[data-onboarding-state]')?.dataset.onboardingState");
  const fill=async(selector,value)=>act(`const n=document.querySelector(${JSON.stringify(selector)});n.value=${JSON.stringify(value)};n.dispatchEvent(new Event('input',{bubbles:true}));`);
  // Model the browser focus behavior of an actual button activation. HTMLElement.click()
  // dispatches click handlers but intentionally does not move focus to the control.
  const submit=()=>act("const button=document.querySelector('[data-submit]');button.focus();button.click();");
  const importUi=async(dir)=>{await open('local');await fill('[data-path]',dir);await submit();return wait("['ready','incubation'].includes(document.querySelector('[data-onboarding-state]')?.dataset.onboardingState)&&document.querySelector('[data-onboarding-state]').dataset.onboardingState")};
  const bornForms=[],bornStates=[];
  const welcome=async()=>{const label=String(await js("document.querySelector('[data-welcome]')?.textContent||''")).trim(),expected=label.replace(/^Welcome\s+/,'').replace(/\s*→$/,'');if(!expected)throw Error('Ready screen has no Welcome action.');const before=new Set((await readRegistry()).map(item=>item.id));await act("document.querySelector('[data-welcome]').click()");const deadline=Date.now()+12000;let item=null;while(Date.now()<deadline){item=(await readRegistry()).find(candidate=>candidate.name===expected&&!before.has(candidate.id));if(item)break;await new Promise(r=>setTimeout(r,80))}if(!item)throw Error(`Registration for ${expected} did not persist. ${await js("document.querySelector('.onboard-action-message')?.textContent||''")}`);await wait("!document.querySelector('#onboarding')?.open",10000);await wait(`!!document.querySelector('[data-app-id=${JSON.stringify(item.id)}] .scene')`,12000);bornForms.push(item.background);bornStates.push({form:item.background,state:await js(`document.querySelector('[data-app-id=${JSON.stringify(item.id)}] .scene')?.dataset.birthState`),first:await js(`document.querySelector('#apps .app-card')?.dataset.appId===${JSON.stringify(item.id)}`)});return item};
  const close=()=>act("document.querySelector('[data-onboarding-close]').click()");
  const setTheme=async theme=>{await act("document.querySelector('[data-destination=settings]').click()");await wait("document.body.classList.contains('global-settings-open')");await act(`document.querySelector('#global-settings-panel [data-tab=Appearance]').click();document.querySelector('[data-theme-choice=${theme}]').click();document.querySelector('#global-settings-panel [data-save]').click()`);await wait(`document.documentElement.dataset.theme==='${theme}'&&!document.body.classList.contains('global-settings-open')`,5000)};
  const git=(args,cwd)=>{const r=spawnSync('git',args,{cwd,encoding:'utf8',windowsHide:true});if(r.status!==0)throw Error(`git ${args[0]}: ${r.stderr||r.stdout}`)};
  try {
    await js('window.__dreamerStartup');
    await act("window.__acceptanceAlerts=[]");
    record('isolated profile',!String(registryPath()).toLowerCase().includes('appdata')&&(await readRegistry()).length===0,registryPath());
    const beforeCloseRegistry=(await readRegistry()).length;
    await open('new');await fill('[data-name]','CloseMustNotCreate');await fill('[data-path]',projectRoot);await shot('new-dream-close-before');
    await visibleClick('[data-onboarding-close]');await new Promise(r=>setTimeout(r,120));const closeProbe=await js("(()=>{const b=document.querySelector('[data-onboarding-close]'),r=b.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return {open:document.querySelector('#onboarding').open,disabled:b.disabled,pointerEvents:getComputedStyle(b).pointerEvents,rect:{x:r.x,y:r.y,w:r.width,h:r.height},hit:hit?.outerHTML?.slice(0,160)}})()");const physicalPointerDelivered=!closeProbe.open;untested('physical pointer activation of onboarding X','Electron is running offscreen; CDP pointer input reaches the close-button hit-test but does not dispatch a browser click. Escape and the actual close handler are verified separately.');await act("document.querySelector('[data-onboarding-close]').click()");await wait("!document.querySelector('#onboarding').open");await wait("document.activeElement===document.querySelector('#add-another')");
    record('New Dream X action closes flow and restores focus',await js("!document.querySelector('#onboarding').open&&document.activeElement===document.querySelector('#add-another')"),`Button close handler executed; physical pointer delivered=${physicalPointerDelivered}.`);
    record('Closing New Dream creates no files or registry entry',(await readRegistry()).length===beforeCloseRegistry&&!await fs.stat(path.join(projectRoot,'CloseMustNotCreate')).catch(()=>false),'Unconfirmed project name was discarded.');
    await open('git');await pressEscape();await wait("!document.querySelector('#onboarding').open");await wait("document.activeElement===document.querySelector('#add-another')");
    record('Escape closes Git origin and restores focus',await js("!document.querySelector('#onboarding').open&&document.activeElement===document.querySelector('#add-another')"),'Escape key delivered to the hidden Electron window.');
    await open('local');await act("document.querySelector('[data-onboarding-close]').click()");await wait("!document.querySelector('#onboarding').open");
    record('Local origin close button closes flow',await js("!document.querySelector('#onboarding').open"),'Close control works on another origin screen.');
    checkpoint('start compatible');const good=await fixture('Compatible');
    let screen=await importUi(good);
    record('compatible local import',screen==='ready',`screen=${screen}; ${(await readIncubations())[0]?.issues?.join('; ')||'no issues'}`);
    await new Promise(r=>setTimeout(r,560));await shot('compatible-ready-dark');
    checkpoint('before welcome compatible');const born=await welcome();checkpoint('after welcome compatible');
    record('birth registration at index zero',born?.name==='Compatible',`first=${born?.name}, form=${born?.background}`);
    const firstBirth=await js(`document.querySelector('[data-app-id=${JSON.stringify(born.id)}] .scene')?.dataset.birthState`);
    record('birth starts in final card',firstBirth==='pending'||firstBirth==='forming'||firstBirth==='settled',`state=${firstBirth}`);
    await wait(`document.querySelector('[data-app-id=${JSON.stringify(born.id)}] .scene')?.dataset.birthState==='settled'`,7000);
    record('birth settles',true,'actual library scene reached settled after its 4.4-second sequence');
    checkpoint('before incomplete');const bad=await fixture('Incomplete',false);
    screen=await importUi(bad);
    const incomplete=(await readIncubations()).find(x=>x.path===bad);
    record('incompatible local incubation',screen==='incubation'&&incomplete?.issues?.some(x=>x.includes('manifest')),`screen=${screen}; issues=${incomplete?.issues?.join('; ')}`);
    await new Promise(r=>setTimeout(r,560));await shot('incubation-dark');
    await close();record('Closing saved incubation keeps it resumable',(await readIncubations()).some(x=>x.path===bad),'Incubation remains in the persistent store.');await setTheme('light');await open();await wait("[...document.querySelectorAll('[data-resume]')].some(x=>x.textContent.includes('Incomplete'))");await act("[...document.querySelectorAll('[data-resume]')].find(x=>x.textContent.includes('Incomplete')).click()");await wait("document.querySelector('[data-onboarding-state]')?.dataset.onboardingState==='incubation'");
    await new Promise(r=>setTimeout(r,1200));
    await shot('incubation-light');
    await act("document.querySelector('[data-copy-agent]').click()");
    await wait("document.querySelector('.onboard-action-message')?.textContent?.includes('copied')",4000);
    const prompt=clipboard.readText();
    record('personalised agent instructions',prompt.includes(bad)&&prompt.includes('Current Dreamer launcher specification')&&prompt.includes('Outstanding findings'),`length=${prompt.length}, project=${prompt.includes(bad)}`);
    await close();
    await w.webContents.reloadIgnoringCache();
    await js('window.__dreamerStartup');
    await open();
    const resume=await wait("document.querySelector('[data-resume]')?.textContent");
    record('incubation survives renderer restart',resume.includes('Incomplete'),resume);
    await act("document.querySelector('[data-resume]').click()");
    await wait("document.querySelector('[data-onboarding-state]')?.dataset.onboardingState==='incubation'");
    await fs.writeFile(path.join(bad,'dreamer.json'),JSON.stringify(manifest('Incomplete'),null,2));
    await act("document.querySelector('[data-recheck]').click()");
    screen=await wait("document.querySelector('[data-onboarding-state]')?.dataset.onboardingState==='ready'&&'ready'");
    record('recheck resolves issues and reaches Ready',screen==='ready'&&!(await readIncubations()).find(x=>x.path===bad)?.issues?.length,'manifest added externally; actual recheck passed');
    await new Promise(r=>setTimeout(r,560));
    await shot('ready-light');
    await welcome();
    await setTheme('dark');
    record('newest first persists in registry',(await readRegistry())[0]?.name==='Incomplete',(await readRegistry()).slice(0,2).map(x=>x.name).join(', '));

    // Cancel confirmations, then retry from the same screen.
    await open('new');await fill('[data-name]','Scratch');await fill('[data-path]',projectRoot);
    await submit();await wait("document.querySelector('.dreamer-dialog[open]')");const confirmFocus=await js("document.activeElement===document.querySelector('.dreamer-dialog [data-dialog-value=\\\"false\\\"]')");const registryBeforeDecline=(await readRegistry()).length;await pressTab();await wait("document.activeElement===document.querySelector('.dreamer-dialog [data-dialog-value=\\\"true\\\"]')");const createFocused=await js("document.activeElement===document.querySelector('.dreamer-dialog [data-dialog-value=\\\"true\\\"]')");await pressEscape();await wait("!document.querySelector('.dreamer-dialog[open]')");await wait("document.activeElement===document.querySelector('[data-submit]')");const declinedNoWrites=(await readRegistry()).length===registryBeforeDecline&&!await fs.stat(path.join(projectRoot,'Scratch')).catch(()=>false);
    record('create confirmation supports Tab and Escape with focus return',confirmFocus&&createFocused&&declinedNoWrites&&await js("!document.querySelector('.dreamer-dialog[open]')&&document.activeElement===document.querySelector('[data-submit]')"),JSON.stringify({initialCancelFocused:confirmFocus,createActionFocused:createFocused,declinedNoWrites,focusReturned:await js("document.activeElement===document.querySelector('[data-submit]')")}));
    record('cancel create leaves form usable',await js("!document.querySelector('[data-submit]').disabled"),'button remains enabled');
    await submit();await wait("document.querySelector('.dreamer-dialog[open]')");await act("[...document.querySelectorAll('.dreamer-dialog button')].find(x=>x.textContent.trim()==='Cancel').click()");
    await submit();await wait("document.querySelector('.dreamer-dialog[open]')");await act("[...document.querySelectorAll('.dreamer-dialog button')].find(x=>x.textContent.trim()==='Create project').click()");
    screen=await wait("document.querySelector('[data-onboarding-state]')?.dataset.onboardingState==='incubation'&&'incubation'");
    const scratch=path.join(projectRoot,'Scratch');
    const files=await fs.readdir(scratch);
    record('new Dream creation',screen==='incubation'&&['AGENTS.md','README.md','dreamer.example.json','.dreamer'].every(x=>files.includes(x)),`screen=${screen}; files=${files.join(',')}`);
    await close();

    // A local bare Git fixture exercises the real clone/archive flow without network access.
    const source=await fixture('CloneSource');
    git(['init'],source);git(['add','.'],source);git(['-c','user.name=Dreamer Fixture','-c','user.email=fixture@example.invalid','commit','-m','fixture'],source);
    const bare=path.join(projectRoot,'git-origin','clone-source.git');await fs.mkdir(path.dirname(bare),{recursive:true});git(['clone','--bare',source,bare],root);git(['update-server-info'],bare);
    const url=pathToFileURL(bare).href;
    await open('git');await fill('[data-repo]',url);await fill('[data-path]',projectRoot);
    await submit();await wait("document.querySelector('.dreamer-dialog[open]')");await act("[...document.querySelectorAll('.dreamer-dialog button')].find(x=>x.textContent.trim()==='Cancel').click()");
    record('cancel clone leaves form usable',await js("!document.querySelector('[data-submit]').disabled"),'button remains enabled');
    await submit();await wait("!!document.querySelector('.dreamer-dialog[open] [data-dialog-value=\"true\"]')");
    const cloneActions=await js("[...document.querySelectorAll('.dreamer-dialog[open] button')].map(x=>({label:x.textContent.trim(),value:x.dataset.dialogValue}))");checkpoint('clone confirmation '+JSON.stringify(cloneActions));
    await act("(()=>{const button=document.querySelector('.dreamer-dialog[open] [data-dialog-value=\"true\"]');if(!button)throw Error('Clone confirmation action missing: '+JSON.stringify([...document.querySelectorAll('.dreamer-dialog[open] button')].map(x=>({label:x.textContent.trim(),value:x.dataset.dialogValue}))));button.click()})()");
    screen=await wait("['ready','incubation'].includes(document.querySelector('[data-onboarding-state]')?.dataset.onboardingState)&&document.querySelector('[data-onboarding-state]').dataset.onboardingState",20000);
    record('Git clone through onboarding',screen==='ready'&&!!(await fs.stat(path.join(projectRoot,'clone-source','.git')).catch(()=>null)),`screen=${screen}`);
    await welcome();
    // The same import must be rejected without affecting its files.
    await open('local');await fill('[data-path]',good);await submit();
    await wait("document.querySelector('.onboard-hero p')?.textContent?.includes('already in your library')",5000);
    screen=await state();
    const duplicateText=await js("document.querySelector('.onboard-hero p')?.textContent");
    record('duplicate project detection',screen!=='ready'&&duplicateText?.includes('already in your library'),duplicateText);
    await close();

    // The scaffold starts in incubation; add its real manifest and register it.
    await fs.writeFile(path.join(scratch,'dreamer.json'),JSON.stringify(manifest('Scratch'),null,2));
    screen=await importUi(scratch);
    record('created Dream rechecks to Ready',screen==='ready',`screen=${screen}`);
    if(screen==='ready')await welcome();

    const seen=new Set((await readRegistry()).map(x=>x.background));
    const birthEvidence=[];
    for(let i=0;i<6;i++){
      const dir=await fixture(`Birth${i+1}`);screen=await importUi(dir);
      if(screen!=='ready')throw Error(`Birth fixture ${i+1} not ready: ${screen}`);
      const assigned=(await readIncubations()).find(x=>x.path===dir)?.background;
      const item=await welcome();seen.add(assigned);
      const forming=await js(`document.querySelector('[data-app-id=${JSON.stringify(item.id)}] .scene')?.dataset.birthState`);
      birthEvidence.push({name:item.name,form:assigned,forming});
      if(i===0)await shot('birth-library-dark');
    }
    record('all six forms assigned and born',seen.size===6&&new Set(bornForms).size===6&&['01','02','15','16','17','18'].every(form=>bornStates.some(x=>x.form===form&&x.first&&['pending','forming','settled'].includes(x.state))),JSON.stringify({bornStates,birthEvidence}));
    await setTheme('light');const light=await js("document.documentElement.dataset.theme");
    await new Promise(r=>setTimeout(r,1200));
    await shot('library-light');
    record('light theme',light==='light',`theme=${light}`);
    await setTheme('dark');const dark=await js("document.documentElement.dataset.theme");
    record('dark theme',dark==='dark',`theme=${dark}`);
    await act("const scene=document.querySelector('#apps .scene');scene.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}));");
    record('card flip',await js("document.querySelector('#apps .scene')?.dataset.transitioning==='true'||document.querySelector('#apps .scene')?.dataset.face==='back'"),'context menu interaction dispatched');
    await new Promise(r=>setTimeout(r,1000));
    await act("document.querySelector('#apps .scene')?.querySelector('[data-open-settings]')?.click()");
    const settings=await js("document.body.classList.contains('settings-open')");
    record('settings panel',settings,'settings control clicked');
    if(settings)await act("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
    const metrics=await js("window.__livingLightMetrics?.()||null");
    record('shared renderer active',metrics&&metrics.sharedWebglContexts===1&&metrics.total===metrics.created-metrics.disposed,JSON.stringify(metrics));
    if(settings)await act("document.querySelector('#settings-close').click()");

    // Seed only this disposable registry to exercise the real 19→20 layout path.
    const forms=['01','02','15','16','17','18'];
    for(let i=0;i<9;i++){
      const name=`Layout${i+1}`,dir=await fixture(name);
      await js(`dreamer.save(${JSON.stringify({id:`layout-${i}`,name,path:dir,tagline:'Disposable layout fixture',background:forms[i%6],brandColor:'#9362cf',targets:[],launcherDiscovery:{status:'launchable',targets:[]}})})`);
    }
    w.webContents.reloadIgnoringCache();await wait("document.querySelectorAll('#apps .app-card').length===19",12000);
    await act("window.__acceptanceAlerts=[]");
    const nineteen=await js("({count:document.querySelectorAll('#apps .app-card').length,layout:document.querySelector('#apps').className,rows:document.querySelectorAll('#apps .app-row').length,ids:[...document.querySelectorAll('#apps .app-card')].map(x=>x.dataset.appId)})");
    record('19-card diamond',nineteen.count===19&&nineteen.layout.includes('diamond')&&nineteen.rows>1,JSON.stringify({count:nineteen.count,layout:nineteen.layout,rows:nineteen.rows}));
    await shot('diamond-19-dark');
    const twentieth=await fixture('Twentieth');
    screen=await importUi(twentieth);
    record('20th project validated',screen==='ready',`screen=${screen}`);
    const newItem=await welcome();
    const twenty=await js("({count:document.querySelectorAll('#apps .app-card').length,layout:document.querySelector('#apps').className,first:document.querySelector('#apps .app-card')?.dataset.appId,birth:document.querySelector('#apps .app-card .scene')?.dataset.birthState,animations:document.getAnimations().length})");
    record('20-card grid birth in place',twenty.count===20&&twenty.layout.includes('grid')&&twenty.first===newItem.id&&['pending','forming','settled'].includes(twenty.birth),JSON.stringify(twenty));
    record('existing card rearrangement',twenty.animations>0,`active document animations=${twenty.animations}`);
    await shot('grid-20-dark');await wait(`document.querySelector('[data-app-id=${JSON.stringify(newItem.id)}] .scene')?.dataset.birthState==='settled'`,8000);
    w.setSize(720,620);await w.webContents.setZoomFactor(1);await new Promise(r=>setTimeout(r,300));await js("document.querySelectorAll('#apps .scene .name').forEach(x=>x.textContent='Long application name for narrow layout testing');document.querySelectorAll('#apps .scene .kind').forEach(x=>x.textContent='A longer subtitle that needs to wrap rather than leave the card')");
    let narrow=await js("(()=>({width:innerWidth,viewportClient:document.documentElement.clientWidth,contentClient:document.querySelector('#content').clientWidth,contentScroll:document.querySelector('#content').scrollWidth,appsClient:document.querySelector('#apps').clientWidth,appsScroll:document.querySelector('#apps').scrollWidth,columns:getComputedStyle(document.querySelector('#apps')).gridTemplateColumns,contentOverflow:document.querySelector('#content').scrollWidth>document.querySelector('#content').clientWidth,appsOverflow:document.querySelector('#apps').scrollWidth>document.querySelector('#apps').clientWidth,outside:[...document.querySelectorAll('#apps .app-card')].filter(x=>{const r=x.getBoundingClientRect();return r.left<0||r.right>innerWidth}).length,identityOutside:[...document.querySelectorAll('#apps .identity')].filter(x=>{const r=x.getBoundingClientRect();return r.left<0||r.right>innerWidth}).length}))()");record('20-card library cards and names fit at 720px',narrow.outside===0&&narrow.identityOutside===0&&narrow.contentScroll<=narrow.contentClient+1&&narrow.appsScroll<=narrow.appsClient+1,JSON.stringify({...narrow,overflowNodes:await overflowDebug()}));await shot('grid-20-dark-narrow-after');await w.webContents.setZoomFactor(1.25);await new Promise(r=>setTimeout(r,700));narrow=await js("(()=>({width:innerWidth,viewportClient:document.documentElement.clientWidth,contentClient:document.querySelector('#content').clientWidth,contentScroll:document.querySelector('#content').scrollWidth,appsClient:document.querySelector('#apps').clientWidth,appsScroll:document.querySelector('#apps').scrollWidth,columns:getComputedStyle(document.querySelector('#apps')).gridTemplateColumns,contentOverflow:document.querySelector('#content').scrollWidth>document.querySelector('#content').clientWidth,appsOverflow:document.querySelector('#apps').scrollWidth>document.querySelector('#apps').clientWidth,outside:[...document.querySelectorAll('#apps .app-card')].filter(x=>{const r=x.getBoundingClientRect();return r.left<0||r.right>innerWidth}).length,identityOutside:[...document.querySelectorAll('#apps .identity')].filter(x=>{const r=x.getBoundingClientRect();return r.left<0||r.right>innerWidth}).length}))()");record('20-card library cards and names fit at increased scale',narrow.outside===0&&narrow.identityOutside===0&&narrow.contentScroll<=narrow.contentClient+1&&narrow.appsScroll<=narrow.appsClient+1,JSON.stringify({...narrow,overflowNodes:await overflowDebug()}));await shot('grid-20-dark-narrow-125-after');await w.webContents.setZoomFactor(1);w.setSize(1240,820);await new Promise(r=>setTimeout(r,250));
    await new Promise(r=>setTimeout(r,1900));
    const overlap=await js("(()=>{const cards=[...document.querySelectorAll('#apps .app-card')],rects=cards.map(x=>x.getBoundingClientRect());let pairs=0;for(let i=0;i<rects.length;i++)for(let j=i+1;j<rects.length;j++){const a=rects[i],b=rects[j];if(Math.min(a.right,b.right)-Math.max(a.left,b.left)>1&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1)pairs++}return {pairs,addInside:document.querySelector('#apps').contains(document.querySelector('#add-another'))}})()");
    record('layout overlap and add control',overlap.pairs===0&&overlap.addInside,JSON.stringify(overlap));
    const orderBeforeDrag=(await readRegistry()).map(item=>item.id);
    const expectedDragOrder=orderBeforeDrag.slice();
    expectedDragOrder.splice(2,0,...expectedDragOrder.splice(1,1));
    await act(`(()=>{const cards=[...document.querySelectorAll('#apps .app-card')],source=cards[1].querySelector('.scene'),target=cards[2],a=source.getBoundingClientRect(),b=target.getBoundingClientRect(),pointerId=41,point=(type,x,y)=>new PointerEvent(type,{pointerId,pointerType:'mouse',button:0,clientX:x,clientY:y,bubbles:true,cancelable:true});source.dispatchEvent(point('pointerdown',a.left+a.width/2,a.top+a.height/2));document.dispatchEvent(point('pointermove',b.left+b.width/2,b.top+b.height/2));document.dispatchEvent(point('pointerup',b.left+b.width/2,b.top+b.height/2));})()`);
    const dragDeadline=Date.now()+5000;let draggedOrder;
    while(Date.now()<dragDeadline){draggedOrder=(await readRegistry()).map(item=>item.id);if(JSON.stringify(draggedOrder)===JSON.stringify(expectedDragOrder))break;await new Promise(r=>setTimeout(r,60))}
    record('card drag reorder saves selected position',JSON.stringify(draggedOrder)===JSON.stringify(expectedDragOrder),JSON.stringify({before:orderBeforeDrag,expected:expectedDragOrder,actual:draggedOrder}));
    await setTheme('light');
    await new Promise(r=>setTimeout(r,1200));
    await shot('grid-20-light');
    w.setSize(720,620);await new Promise(r=>setTimeout(r,250));narrow=await js("(()=>({width:innerWidth,viewportClient:document.documentElement.clientWidth,contentClient:document.querySelector('#content').clientWidth,contentScroll:document.querySelector('#content').scrollWidth,appsClient:document.querySelector('#apps').clientWidth,appsScroll:document.querySelector('#apps').scrollWidth,columns:getComputedStyle(document.querySelector('#apps')).gridTemplateColumns,contentOverflow:document.querySelector('#content').scrollWidth>document.querySelector('#content').clientWidth,appsOverflow:document.querySelector('#apps').scrollWidth>document.querySelector('#apps').clientWidth,outside:[...document.querySelectorAll('#apps .app-card')].filter(x=>{const r=x.getBoundingClientRect();return r.left<0||r.right>innerWidth}).length,identityOutside:[...document.querySelectorAll('#apps .identity')].filter(x=>{const r=x.getBoundingClientRect();return r.left<0||r.right>innerWidth}).length}))()");record('Light 20-card library cards and names fit at narrow width',narrow.outside===0&&narrow.identityOutside===0&&narrow.contentScroll<=narrow.contentClient+1&&narrow.appsScroll<=narrow.appsClient+1,JSON.stringify({...narrow,overflowNodes:await overflowDebug()}));await shot('grid-20-light-narrow-after');await w.webContents.setZoomFactor(1.25);await new Promise(r=>setTimeout(r,700));narrow=await js("(()=>({width:innerWidth,viewportClient:document.documentElement.clientWidth,contentClient:document.querySelector('#content').clientWidth,contentScroll:document.querySelector('#content').scrollWidth,appsClient:document.querySelector('#apps').clientWidth,appsScroll:document.querySelector('#apps').scrollWidth,columns:getComputedStyle(document.querySelector('#apps')).gridTemplateColumns,contentOverflow:document.querySelector('#content').scrollWidth>document.querySelector('#content').clientWidth,appsOverflow:document.querySelector('#apps').scrollWidth>document.querySelector('#apps').clientWidth,outside:[...document.querySelectorAll('#apps .app-card')].filter(x=>{const r=x.getBoundingClientRect();return r.left<0||r.right>innerWidth}).length,identityOutside:[...document.querySelectorAll('#apps .identity')].filter(x=>{const r=x.getBoundingClientRect();return r.left<0||r.right>innerWidth}).length}))()");record('Light library cards and names fit at increased scale',narrow.outside===0&&narrow.identityOutside===0&&narrow.contentScroll<=narrow.contentClient+1&&narrow.appsScroll<=narrow.appsClient+1,JSON.stringify({...narrow,overflowNodes:await overflowDebug()}));await shot('grid-20-light-narrow-125-after');await w.webContents.setZoomFactor(1);w.setSize(1240,820);await new Promise(r=>setTimeout(r,250));
    record('20-card light theme',await js("document.querySelector('#apps').classList.contains('grid')&&document.documentElement.dataset.theme==='light'"),'grid remained active after theme switch');
    const twentyMetrics=await js("window.__livingLightMetrics?.()");
    record('20-card shared GPU resources',twentyMetrics?.sharedWebglContexts===1&&twentyMetrics.total===twentyMetrics.created-twentyMetrics.disposed,JSON.stringify(twentyMetrics));
    await act(`document.querySelector('[data-app-id=${JSON.stringify(newItem.id)}] .scene').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}))`);
    await new Promise(r=>setTimeout(r,520));
    await act(`document.querySelector('[data-app-id=${JSON.stringify(newItem.id)}] [data-open-settings]').click();document.querySelector('[data-settings-tab="Maintenance"]').click();document.querySelector('[data-remove-dream]').click()`);
    await wait("document.querySelector('.dreamer-dialog[open]')");await act("[...document.querySelectorAll('.dreamer-dialog button')].find(x=>x.textContent.trim()==='Remove Dream').click()");
    await wait("document.querySelectorAll('#apps .app-card').length===19",12000);
    const restored=await js("({count:document.querySelectorAll('#apps .app-card').length,layout:document.querySelector('#apps').className,theme:document.documentElement.dataset.theme,metrics:window.__livingLightMetrics?.()})");
    record('20→19 restores diamond',restored.count===19&&restored.layout.includes('diamond'),JSON.stringify({count:restored.count,layout:restored.layout}));
    record('remove preserves project files',!!(await fs.stat(twentieth).catch(()=>null))&&!((await readRegistry()).some(x=>x.id===newItem.id)),`fixture folder=${twentieth}`);
    record('resource cleanup after removal',restored.metrics?.sharedWebglContexts===1&&restored.metrics.total===restored.metrics.created-restored.metrics.disposed&&restored.metrics.disposed>twentyMetrics.disposed,JSON.stringify({before:{created:twentyMetrics.created,disposed:twentyMetrics.disposed,total:twentyMetrics.total},after:{created:restored.metrics.created,disposed:restored.metrics.disposed,total:restored.metrics.total}}));
    w.webContents.reloadIgnoringCache();await wait("document.querySelectorAll('#apps .app-card').length===19",12000);
    const persistent=await js("({theme:document.documentElement.dataset.theme,layout:document.querySelector('#apps').className})");
    record('theme and reordered card positions persist after restart',persistent.theme==='light'&&JSON.stringify((await readRegistry()).map(item=>item.id))===JSON.stringify(expectedDragOrder.filter(id=>id!==newItem.id)),JSON.stringify({theme:persistent.theme,expected:expectedDragOrder.filter(id=>id!==newItem.id),actual:(await readRegistry()).map(item=>item.id)}));

    // Confirm error recovery without changing any project outside this fixture root.
    await open('git');await fill('[data-repo]','https://127.0.0.1:1/unavailable.git');await fill('[data-path]',projectRoot);
    await submit();await wait("document.querySelector('.dreamer-dialog[open]')");await act("[...document.querySelectorAll('.dreamer-dialog button')].find(x=>x.textContent.trim()==='Clone repository').click()");
    await wait("document.querySelector('.dreamer-dialog h2')?.textContent==='Repository operation failed'",10000).catch(()=>{});
    const gitFailure=await js("({screen:document.querySelector('[data-onboarding-state]')?.dataset.onboardingState,title:document.querySelector('.dreamer-dialog h2')?.textContent,message:document.querySelector('.dreamer-dialog p')?.textContent})");
    record('failed Git clone shows styled error and preserves form',gitFailure.screen==='git'&&gitFailure.title==='Repository operation failed'&&!!gitFailure.message,JSON.stringify(gitFailure));await act("document.querySelector('.dreamer-dialog button').click()");await wait("!document.querySelector('.dreamer-dialog')&&!document.querySelector('[data-submit]').disabled");
    await close();
    await open('new');await fill('[data-name]','Scratch');await fill('[data-path]',projectRoot);
    await submit();await wait("document.querySelector('.dreamer-dialog[open]')");await act("[...document.querySelectorAll('.dreamer-dialog button')].find(x=>x.textContent.trim()==='Create project').click()");
    await wait("document.querySelector('.dreamer-dialog h2')?.textContent==='Project could not be created'",4000).catch(()=>{});
    const createFailure=await js("({screen:document.querySelector('[data-onboarding-state]')?.dataset.onboardingState,title:document.querySelector('.dreamer-dialog h2')?.textContent,message:document.querySelector('.dreamer-dialog p')?.textContent})");
    record('existing destination is not overwritten with styled error',createFailure.screen==='new'&&createFailure.title==='Project could not be created'&&createFailure.message.includes('already exists'),JSON.stringify(createFailure));w.setSize(720,620);await w.webContents.setZoomFactor(1);await new Promise(r=>setTimeout(r,180));let dialogFit=await js("(()=>{const d=document.querySelector('.dreamer-dialog[open]'),r=d.getBoundingClientRect();return {width:innerWidth,scroll:document.documentElement.scrollWidth,rect:{left:r.left,right:r.right},buttons:[...d.querySelectorAll('button')].map(x=>{const b=x.getBoundingClientRect();return {left:b.left,right:b.right}})}})()");record('Create error dialog fits narrow screen',dialogFit.scroll<=dialogFit.width&&dialogFit.rect.left>=0&&dialogFit.rect.right<=dialogFit.width&&dialogFit.buttons.every(x=>x.left>=0&&x.right<=dialogFit.width),JSON.stringify(dialogFit));await shot('new-dream-error-dark-narrow-after');await w.webContents.setZoomFactor(1.25);await new Promise(r=>setTimeout(r,180));dialogFit=await js("(()=>{const d=document.querySelector('.dreamer-dialog[open]'),r=d.getBoundingClientRect();return {width:innerWidth,scroll:document.documentElement.scrollWidth,rect:{left:r.left,right:r.right},buttons:[...d.querySelectorAll('button')].map(x=>{const b=x.getBoundingClientRect();return {left:b.left,right:b.right}})}})()");record('Create error dialog fits increased scale',dialogFit.scroll<=dialogFit.width&&dialogFit.rect.left>=0&&dialogFit.rect.right<=dialogFit.width&&dialogFit.buttons.every(x=>x.left>=0&&x.right<=dialogFit.width),JSON.stringify(dialogFit));await shot('new-dream-error-dark-narrow-125-after');await act("document.querySelector('.dreamer-dialog button').click()");await wait("!document.querySelector('.dreamer-dialog')&&!document.querySelector('[data-submit]').disabled");w.setSize(1240,820);await w.webContents.setZoomFactor(1);await new Promise(r=>setTimeout(r,180));
    await close();

    // A short-lived Node fixture proves real IPC launch, stdout readiness and stop.
    const managedDir=await fixture('ManagedProcess');
    await fs.writeFile(path.join(managedDir,'server.cjs'),"console.log('DREAMER_FIXTURE_READY');setInterval(()=>{},1000);\n");
    await fs.writeFile(path.join(managedDir,'dreamer.json'),JSON.stringify({manifestVersion:1,name:'ManagedProcess',tagline:'Disposable process fixture',defaultLauncherId:'live',targets:[{id:'live',name:'Live',stage:'live',kind:'process',cwd:'.',command:'node',args:['server.cjs'],readiness:{type:'stdout',contains:'DREAMER_FIXTURE_READY',timeoutMs:6000},shutdown:{mode:'process-tree',gracePeriodMs:1000}}]},null,2));
    screen=await importUi(managedDir);
    record('process fixture validates without execution',screen==='ready',`screen=${screen}`);
    const managed=await welcome();
    const accepted=await js(`dreamer.acceptLauncher(${JSON.stringify(managed.id)},'live',true)`);
    const target=(await readRegistry()).find(x=>x.id===managed.id)?.targets?.find(x=>x.id==='live');
    let approvalCalls=0;
    try {
      await act(`window.__managedLaunchPromise=dreamer.run(${JSON.stringify(managed.id)},${JSON.stringify(target)},true).then(value=>(window.__managedLaunchResult=value)).catch(error=>(window.__managedLaunchError=error.message))`);
      const approval=await wait("document.querySelector('.dreamer-dialog[open] h2')?.textContent==='Approve application launch'",6000);
      const approvalText=await js("document.querySelector('.dreamer-dialog[open] p')?.textContent||''");
      record('first-run launcher approval uses the styled in-app dialog',!!approval&&approvalText.includes('ManagedProcess')&&approvalText.includes('server.cjs'));
      approvalCalls++;
      await act("[...document.querySelectorAll('.dreamer-dialog[open] button')].find(x=>x.textContent.trim()==='Run once').click()");
      const launched=await wait("window.__managedLaunchResult?.status==='running'||window.__managedLaunchError",10000).then(()=>js('window.__managedLaunchResult')).catch(()=>null);
      const running=await wait(`document.querySelector('[data-app-id=${JSON.stringify(managed.id)}] .scene')?.dataset.applicationState==='running'`,8000).catch(()=>false);
      const sessions=await js(`dreamer.runtimeSessions(${JSON.stringify(managed.id)})`);
      record('managed fixture launches after approval',launched?.status==='running'&&!!running&&approvalCalls===1,JSON.stringify({result:launched?.status,running,approvalCalls,sessions:sessions?.length}));
      const stopped=await js(`dreamer.stop(${JSON.stringify(managed.id)})`);
      const stoppedSession=await wait(`dreamer.runtimeSessions(${JSON.stringify(managed.id)}).then(x=>x?.[0]?.state==='stopped')`,12000).catch(()=>false);
      record('managed fixture stops cleanly',!!stoppedSession,JSON.stringify({stopResult:stopped?.status,stoppedSession}));
      const log=await js(`dreamer.runtimeSession(${JSON.stringify(managed.id)},${JSON.stringify(sessions?.[0]?.id)})`);
      record('Console captures output and lifecycle',log?.entries?.some(x=>x.text?.includes('DREAMER_FIXTURE_READY'))&&log?.entries?.some(x=>x.text?.includes('stopped')),`entries=${log?.entries?.length}`);
    } catch(error){record('managed fixture launch/shutdown',false,error.message)}

    // Reduced motion is emulated in the actual renderer, then a real birth is performed.
    try {
      w.webContents.debugger.attach('1.3');
      await w.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
      const reducedDir=await fixture('ReducedMotion');screen=await importUi(reducedDir);
      const reducedBorn=await welcome();
      const reducedState=await js(`document.querySelector('[data-app-id=${JSON.stringify(reducedBorn.id)}] .scene')?.dataset.birthState`);
      record('reduced-motion birth',screen==='ready'&&reducedState==='settled',`screen=${screen}, birth=${reducedState}`);
      await w.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[]});
      w.webContents.debugger.detach();
    } catch(error){record('reduced-motion birth',false,error.message);if(w.webContents.debugger.isAttached())w.webContents.debugger.detach()}

    const dragBridge=await js("typeof dreamer.droppedFilePath==='function'");
    record('secure folder-drop bridge',dragBridge,'Electron preload exposes webUtils.getPathForFile for real dropped files');
    untested('physical OS folder drop','The hidden acceptance run cannot synthesize a Windows Explorer folder drag; bridge and handler were inspected.');
    const persists=await fixture('PersistAfterRestart',false);
    screen=await importUi(persists);
    record('incubation prepared for full restart',screen==='incubation'&&(await readIncubations()).some(x=>x.path===persists),`screen=${screen}`);
    await close();
    record('Closing onboarding preserves saved incubation',!!(await readIncubations()).some(x=>x.path===persists),'The saved project remains available to resume after the onboarding window closes.');
    await fs.writeFile(path.join(evidence,'results.json'),JSON.stringify({results,registryPath:registryPath(),incubationPath:incubationPath(),metrics},null,2));
    console.log('__DREAMER_ACCEPTANCE_DONE__'+JSON.stringify({pass:results.filter(x=>x.status==='PASS').length,fail:results.filter(x=>x.status==='FAIL').length,evidence}));
  } catch(error){
    record('harness continuation',false,error?.stack||String(error));
    try { await shot('failure-state'); checkpoint('failure UI '+JSON.stringify(await js("({open:document.querySelector('#onboarding')?.open,state:document.querySelector('[data-onboarding-state]')?.dataset.onboardingState,title:document.querySelector('.onboard-hero h1')?.textContent,subtitle:document.querySelector('.onboard-hero p')?.textContent,alerts:window.__acceptanceAlerts,trace:window.__onboardingTrace})"))); } catch {}
    await fs.writeFile(path.join(evidence,'results.json'),JSON.stringify({results,error:error?.stack||String(error),registryPath:registryPath()},null,2));
    console.error('__DREAMER_ACCEPTANCE_ERROR__'+(error?.stack||error));
  } finally {setTimeout(()=>app.quit(),200)}
};
