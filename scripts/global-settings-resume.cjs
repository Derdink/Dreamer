// Second process of the disposable Global Settings acceptance run.
module.exports = async function resume({w,app,fs,path,root,readRegistry,preferencesPath}) {
  const evidence=path.join(root,'fixtures','global-settings-acceptance','evidence');
  const results=[];
  const record=(name,pass,detail)=>{const item={name,status:pass?'PASS':'FAIL',detail};results.push(item);console.log('__GLOBAL_SETTINGS_RESUME__'+JSON.stringify(item))};
  try {
    await w.webContents.executeJavaScript('window.__dreamerStartup');
    const preferences=JSON.parse(await fs.readFile(preferencesPath(),'utf8'));
    const renderer=await w.webContents.executeJavaScript('JSON.stringify({theme:document.documentElement.dataset.theme,motion:document.documentElement.dataset.motion,settingsNavigation:!!document.querySelector("#titlebar [data-destination=settings]")})');
    const state=JSON.parse(renderer);
    record('full process restart restores appearance',preferences.theme==='light'&&preferences.reducedMotion==='always'&&state.theme==='light'&&state.motion==='reduce',JSON.stringify(state));
    record('full process restart retains general preferences',preferences.restoreOnboarding===false&&preferences.newProjectLocation.endsWith('global-settings-acceptance\\projects'),JSON.stringify({restoreOnboarding:preferences.restoreOnboarding,newProjectLocation:preferences.newProjectLocation}));
    record('full process restart retains fixture library', (await readRegistry()).length===4, 'Four disposable Dreams remain in the isolated profile.');
    await w.webContents.executeJavaScript('document.querySelector("#titlebar [data-destination=settings]").click()');
    for(let i=0;i<60;i++){
      if(await w.webContents.executeJavaScript('!!document.querySelector("#global-settings-panel [data-tab=Appearance]")'))break;
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    await w.webContents.executeJavaScript('document.querySelector("#global-settings-panel [data-tab=Appearance]").click()');
    await new Promise(resolve=>setTimeout(resolve,650));
    await fs.writeFile(path.join(evidence,'appearance-restarted.png'),(await w.webContents.capturePage()).toPNG());
    await w.webContents.executeJavaScript('document.querySelector("#global-settings-panel [data-tab=System]").click()');
    const persistedSystem=await w.webContents.executeJavaScript('document.querySelector("#global-settings-panel .global-settings-scroll").textContent');
    record('system results persist across restart',persistedSystem.includes('Node.js')&&persistedSystem.includes('Local check:'),'Stored tool results displayed after reopening System.');
    await fs.writeFile(path.join(evidence,'system-restarted.png'),(await w.webContents.capturePage()).toPNG());
    await w.webContents.executeJavaScript('document.querySelector("#global-settings-panel [data-run-checks]").click()');
    for(let i=0;i<240;i++){
      if(await w.webContents.executeJavaScript('!document.querySelector("#global-settings-panel [data-run-checks]").disabled'))break;
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    const snapshot=JSON.parse(await fs.readFile(path.join(path.dirname(preferencesPath()),'system-checks.json'),'utf8'));
    record('release timestamp survives local rescan',Boolean(snapshot.releaseCheckedAt),snapshot.releaseCheckedAt||'No previous release check');
    const compact=['node','npm','pnpm','python','pip','uv','git','dotnet'].every(id=>{const row=snapshot.tools.find(tool=>tool.id===id);return row?.state==='missing'||row?.installed===null||/^\d+\.\d+(?:\.\d+)?(?:\.windows\.\d+)?$/.test(row?.installed||'')});
    record('installed versions remain compact',compact,snapshot.tools.map(row=>`${row.id}:${row.installed||row.state}`).join(', '));
    await fs.writeFile(path.join(evidence,'system-checked.png'),(await w.webContents.capturePage()).toPNG());
    const owner=await w.webContents.executeJavaScript(`window.dreamer.globalSettings.portOwner(${process.pid})`);
    record('process ownership inspection',owner.ProcessId===process.pid&&Boolean(owner.Name),JSON.stringify(owner));
    const metrics=await w.webContents.executeJavaScript('window.__livingLightMetrics?.()');
    record('shared renderer retained',metrics?.sharedWebglContexts===1&&metrics?.total===4,JSON.stringify({scenes:metrics?.total,contexts:metrics?.sharedWebglContexts,p95WorkMs:metrics?.workP95}));
    await fs.writeFile(path.join(evidence,'restart-results.json'),JSON.stringify({results},null,2));
    setTimeout(()=>app.quit(),200);
  } catch(error) {
    await fs.writeFile(path.join(evidence,'restart-results.json'),JSON.stringify({results,error:error?.stack||String(error)},null,2));
    throw error;
  }
};
