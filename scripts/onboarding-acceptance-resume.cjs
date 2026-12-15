// Second Electron process: verify persistence, recovery and registry integrity.
module.exports=async function resume({w,app,dialog,fs,path,root,readRegistry,readIncubations,registryPath}){
 const base=path.join(root,'fixtures','onboarding-acceptance'),evidence=path.join(base,'evidence');
 const results=[];const record=(name,pass,detail)=>{const row={name,status:pass?'PASS':'FAIL',detail};results.push(row);console.log('__ACCEPTANCE_RESUME__'+JSON.stringify(row))};
 const js=code=>w.webContents.executeJavaScript(code,true);
 const act=code=>js(`(async()=>{${code}})()`);
 const wait=async(code,timeout=12000)=>{const started=Date.now();while(Date.now()-started<timeout){const value=await js(code);if(value)return value;await new Promise(r=>setTimeout(r,80))}throw Error('Timed out: '+code)};
 const shot=async name=>fs.writeFile(path.join(evidence,name+'.png'),(await w.webContents.capturePage()).toPNG());
 try {
  await js('window.__dreamerStartup');
  await act("window.__acceptanceAlerts=[];window.alert=x=>window.__acceptanceAlerts.push(String(x));window.confirm=()=>true");
  const before=await readRegistry(),incubations=await readIncubations();
  const pending=incubations.find(x=>x.name==='PersistAfterRestart');
  record('full Electron restart preserves library',before.length>=21&&before.some(x=>x.name==='ManagedProcess')&&before.some(x=>x.name==='ReducedMotion'),`registry=${before.length}, first=${before[0]?.name}`);
  const oldBirth=await js(`document.querySelector('[data-app-id=${JSON.stringify(before[0]?.id)}] .scene')?.dataset.birthState||'none'`);
  record('birth does not replay after restart',oldBirth==='none'||oldBirth==='settled',`birthState=${oldBirth}`);
  record('full Electron restart preserves incubation',pending?.status==='incubating',JSON.stringify({name:pending?.name,status:pending?.status}));
  await act("document.querySelector('#add-another').click()");
  const resumeButton=await wait("[...document.querySelectorAll('[data-resume]')].find(x=>x.textContent.includes('PersistAfterRestart'))?.dataset.resume");
  await act(`document.querySelector('[data-resume=${JSON.stringify(resumeButton)}]').click()`);
  const resumed=await wait("document.querySelector('[data-onboarding-state]')?.dataset.onboardingState==='incubation'",4000).catch(()=>false);
  record('resume opens actual Incubation screen',!!resumed,'resume button opened persisted project');
  const manifest={manifestVersion:1,name:'PersistAfterRestart',tagline:'Disposable restart fixture',defaultLauncherId:'live',targets:[{id:'live',name:'Live',stage:'live',kind:'hosted',url:'https://example.com/restart'}]};
  await fs.writeFile(path.join(pending.path,'dreamer.json'),JSON.stringify(manifest,null,2));
  await act("document.querySelector('[data-recheck]').click()");
  await wait("document.querySelector('[data-onboarding-state]')?.dataset.onboardingState==='ready'");
  await act("document.querySelector('[data-welcome]').click()");
  await wait("!document.querySelector('#onboarding').open");
  const after=await readRegistry();
  record('post-restart Ready and birth',after[0]?.name==='PersistAfterRestart'&&after.length===before.length+1,`first=${after[0]?.name}, count=${after.length}`);
  record('prior identities and order retained',before.every((item,i)=>after[i+1]?.id===item.id&&after[i+1]?.name===item.name),'all prior IDs and names remained in order');
  await shot('restart-birth-dark');

  // Fail a real owned launch by changing only a disposable fixture script.
  const managed=after.find(x=>x.name==='ManagedProcess');
  const script=path.join(managed.path,'server.cjs');const original=await fs.readFile(script,'utf8');
  await fs.writeFile(script,"console.error('DREAMER_FIXTURE_INTENTIONAL_FAILURE');process.exit(1);\n");
  let approvals=0;
  try {
   await act(`window.__failureLaunchPromise=dreamer.run(${JSON.stringify(managed.id)},${JSON.stringify(managed.targets.find(x=>x.id==='live'))},true).then(value=>(window.__failureLaunchResult=value)).catch(error=>(window.__failureLaunchError=error.message))`);
   const approval=await wait("document.querySelector('.dreamer-dialog[open] h2')?.textContent==='Approve application launch'",6000);
   if(approval){approvals++;await act("[...document.querySelectorAll('.dreamer-dialog[open] button')].find(x=>x.textContent.trim()==='Run once').click()");}
   else throw Error('Expected the in-app launcher approval dialog.');
   await wait(`document.querySelector('[data-app-id=${JSON.stringify(managed.id)}] .scene')?.__dreamerRuntime?.launch?.faultMode==='failed'`,5000);
   const fault=await js(`(()=>{const scene=document.querySelector('[data-app-id=${JSON.stringify(managed.id)}] .scene');return {state:scene?.dataset.applicationState,mode:scene?.__dreamerRuntime?.launch?.faultMode,reason:scene?.__dreamerRuntime?.launch?.faultReason}})()`);
   const sessions=await js(`dreamer.runtimeSessions(${JSON.stringify(managed.id)})`);
   const failedLog=await js(`dreamer.runtimeSession(${JSON.stringify(managed.id)},${JSON.stringify(sessions?.[0]?.id)})`);
   record('failed launch enters fault state',fault.mode==='failed'&&failedLog?.entries?.some(x=>x.text.includes('DREAMER_FIXTURE_INTENTIONAL_FAILURE')),JSON.stringify({fault,approvals,session:sessions?.[0]?.state}));
   await shot('fault-dark');
  } catch(error){record('failed launch enters fault state',false,error.message)}
  finally {await fs.writeFile(script,original)}

  // The Application tab's actual recheck action must clear the fault after repair.
  await act(`const scene=document.querySelector('[data-app-id=${JSON.stringify(managed.id)}] .scene');scene.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}))`);
  await new Promise(r=>setTimeout(r,500));
  await act(`document.querySelector('[data-app-id=${JSON.stringify(managed.id)}] [data-open-settings]')?.click()`);
  const settings=await js("document.body.classList.contains('settings-open')");
  if(settings){await act("document.querySelector('[data-redetect-launchers]')?.click()");await wait("document.querySelector('[data-redetect-message]')?.textContent?.includes('Redetection complete')",7000).catch(()=>{});}
  const recovery=await js(`(()=>{const scene=document.querySelector('[data-app-id=${JSON.stringify(managed.id)}] .scene');return {mode:scene?.__dreamerRuntime?.launch?.faultMode,state:scene?.dataset.applicationState,message:document.querySelector('[data-redetect-message]')?.textContent}})()`);
  record('revalidation starts fault recovery',settings&&['recovering','none'].includes(recovery.mode)&&recovery.state==='launchable',JSON.stringify(recovery));
  const recoverySettled=await wait(`document.querySelector('[data-app-id=${JSON.stringify(managed.id)}] .scene')?.__dreamerRuntime?.launch?.faultMode==='none'`,5000).catch(()=>false);
  const recovered=await js(`document.querySelector('[data-app-id=${JSON.stringify(managed.id)}] .scene')?.__dreamerRuntime?.launch?.faultMode`);
  record('fault animation returns to idle',recovered==='none'&&recoverySettled,`faultMode=${recovered}`);
  const recoveredStatus=await js(`document.querySelector('[data-app-id=${JSON.stringify(managed.id)}] .scene')?.dataset.applicationState`);
  record('revalidated status is launchable',recoveredStatus==='launchable',`applicationState=${recoveredStatus}`);
  if(settings)await act("document.querySelector('#settings-close').click()");
  await act(`document.querySelector('[data-app-id=${JSON.stringify(managed.id)}] .scene')?.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}))`);
  await new Promise(r=>setTimeout(r,520));
  try {
   await act(`document.querySelector('[data-app-id=${JSON.stringify(managed.id)}] .scene')?.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,cancelable:true}))`);
   const approval=await wait("document.querySelector('.dreamer-dialog[open] h2')?.textContent==='Approve application launch'",6000).catch(()=>false);
   if(approval)await act("[...document.querySelectorAll('.dreamer-dialog[open] button')].find(x=>x.textContent.trim()==='Run once').click()");
   const launchedAgain=await wait(`document.querySelector('[data-app-id=${JSON.stringify(managed.id)}] .scene')?.dataset.applicationState==='running'`,8000).catch(()=>false);
   record('recovered card launches by double-click',!!launchedAgain,`running=${launchedAgain}`);
   if(launchedAgain){await act(`document.querySelector('[data-app-id=${JSON.stringify(managed.id)}] .scene')?.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,cancelable:true}))`);const idle=await wait(`document.querySelector('[data-app-id=${JSON.stringify(managed.id)}] .scene')?.dataset.applicationState==='idle'`,12000).catch(()=>false);record('running card stops by double-click',!!idle,`idle=${idle}`)}
  }catch(error){record('recovered card interaction',false,error.message)}
  finally{}
  const metrics=await js("window.__livingLightMetrics?.()");
  record('shared WebGL2 survives full restart',metrics?.sharedWebglContexts===1&&metrics.total===metrics.created-metrics.disposed,JSON.stringify(metrics));
  await fs.writeFile(path.join(evidence,'restart-results.json'),JSON.stringify({results,registryPath:registryPath(),metrics},null,2));
 }catch(error){record('resume harness continuation',false,error?.stack||String(error));await fs.writeFile(path.join(evidence,'restart-results.json'),JSON.stringify({results,error:error?.stack||String(error)},null,2))}
 finally{setTimeout(()=>app.quit(),200)}
};
