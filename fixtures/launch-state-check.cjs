const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const profile = path.join(__dirname, 'launch-check-profile-' + process.pid);
fs.mkdirSync(profile, { recursive: true });
app.setPath('userData', profile);
app.setPath('sessionData', profile);
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 2160, height: 760, show: false, webPreferences: { backgroundThrottling: false } });
  win.showInactive();
  const errors = [];
  win.webContents.on('console-message', event => { if (event.level === 'error' || event.level === 3) errors.push(event.message); });
  win.webContents.on('render-process-gone', (_event, details) => errors.push(JSON.stringify(details)));
  const run = code => win.webContents.executeJavaScript(code);
  await win.loadFile(path.join(__dirname, '..', 'signal-lattice-card-prototype.html'));
  await delay(1200);
  if (process.argv.includes('--reduced')) {
    win.webContents.debugger.attach('1.3');
    await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await delay(200);
  }
  const results = [];
  if (process.argv.includes('--interaction')) {
    const front = `document.querySelector('.scene')`;
    await run(`${front}.dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`);
    await delay(4000);
    results.push(await run(`({check:'double-click launch',state:dreamerLaunchPrototype.cards()[0].state})`));
    await run(`${front}.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}))`);
    await delay(700);
    await run(`${front}.dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`);
    results.push(await run(`({check:'back ignores double-click',state:dreamerLaunchPrototype.cards()[0].state,face:${front}.dataset.face})`));
    await run(`${front}.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}))`);
    await delay(700);
    await run(`${front}.dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`);
    results.push(await run(`({check:'double-click stop',state:dreamerLaunchPrototype.cards()[0].state})`));
    await delay(3000);
    results.push(await run(`({check:'stop settles',state:dreamerLaunchPrototype.cards()[0].state})`));
    await run(`${front}.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,shiftKey:true}))`);
    await delay(3700);
    results.push(await run(`({check:'shift double-click failure',state:dreamerLaunchPrototype.cards()[0].state,burst:[...dreamerLaunchPrototype.engine.cards][0].launch.burst})`));
    await delay(3000);
    results.push(await run(`({check:'failure settles',state:dreamerLaunchPrototype.cards()[0].state})`));
    // Repeated states must reuse the same shared framebuffer and textures.
    results.push(await run(`(()=>{const e=dreamerLaunchPrototype.engine,g=e.launchGpu,textures=g.textures.slice(),fbo=g.framebuffer;for(let i=0;i<5;i++){for(const c of e.cards){c.launch.set('launching');c.launch.set('running');c.launch.colour=1;}e.pauseClock();e.frame(performance.now());for(const c of e.cards){c.launch.set('stopping');c.launch.set('idle');c.launch.colour=0;c.launch.charge=0;c.launch.burst=0;}}return {check:'five resource cycles',reused:g.framebuffer===fbo&&g.textures.every((t,i)=>t===textures[i]),textures:g.textures.length,programs:g.uniforms.size,contexts:1,gl:e.canvasLayer.orbitalGl.getError()}})()`));
    fs.writeFileSync(path.join(__dirname,'launch-interaction-results.json'),JSON.stringify({results,errors},null,2));
    console.log(JSON.stringify({results,errors}));win.destroy();app.quit();return;
  }
  for (const theme of ['dark', 'light']) {
    if (theme === 'light') await run(`document.querySelector('#theme-toggle').click()`);
    await delay(200);
    await run(`for(const {form} of dreamerLaunchPrototype.cards())dreamerLaunchPrototype.launch(form,'pending')`);
    await delay(3200);
    results.push(await run(`({theme:'${theme}',stage:'charge',cards:dreamerLaunchPrototype.cards(),gl:dreamerLaunchPrototype.engine.canvasLayer.orbitalGl.getError()})`));
    await run(`for(const {form} of dreamerLaunchPrototype.cards())dreamerLaunchPrototype.resolve(form,true)`);
    await delay(400);
    fs.writeFileSync(path.join(__dirname, 'launch-'+theme+'-burst.png'), (await win.webContents.capturePage()).toPNG());
    await delay(2800);
    await run(`dreamerLaunchPrototype.engine.frameSamples.length=0`);
    await delay(1200);
    results.push(await run(`(()=>{const e=dreamerLaunchPrototype.engine,a=e.frameSamples.slice().sort((a,b)=>a-b);return {theme:'${theme}',stage:'running',cards:dreamerLaunchPrototype.cards(),gl:e.canvasLayer.orbitalGl.getError(),fps:1000/(a.reduce((s,x)=>s+x,0)/a.length),p95:a[Math.floor(a.length*.95)]}})()`));
    fs.writeFileSync(path.join(__dirname, 'launch-'+theme+'-running.png'), (await win.webContents.capturePage()).toPNG());
    await run(`document.querySelector('.scene').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}))`);
    await delay(700);
    results.push(await run(`({theme:'${theme}',stage:'back',face:document.querySelector('.scene').dataset.face})`));
    await run(`for(const {form} of dreamerLaunchPrototype.cards())dreamerLaunchPrototype.stop(form)`);
    await delay(3000);
    await run(`for(const {form} of dreamerLaunchPrototype.cards())dreamerLaunchPrototype.launch(form,'failure',.2)`);
    await delay(3200);
    results.push(await run(`({theme:'${theme}',stage:'failure-reset',cards:dreamerLaunchPrototype.cards(),gl:dreamerLaunchPrototype.engine.canvasLayer.orbitalGl.getError()})`));
  }
  if (process.argv.includes('--performance')) {
    for (const theme of ['dark', 'light']) for (const mode of ['baseline', 'idle', 'running']) {
      await run(`(async()=>{
        (window.bench?.engine || dreamerLaunchPrototype.engine).dispose();
        document.documentElement.dataset.theme='${theme}';
        document.body.innerHTML='<div id="bench" style="display:grid;grid-template-columns:repeat(10,180px);gap:8px"></div>';
        const {createLivingLightEngine,mountLivingLight}=await import('./src/index.js');
        const host=document.querySelector('#bench');
        const engine=createLivingLightEngine({forceVisible:true,launchStates:${mode !== 'baseline'}});engine.attachCanvasLayer(host);
        const cards=[];
        for(let i=0;i<20;i++) {const scene=document.createElement('div');scene.style.cssText='width:180px;height:252px';host.append(scene);const card=mountLivingLight({engine,scene,form:['01','02','15','16','17','18'][i%6],theme:'${theme}',index:i});cards.push(card);
          if('${mode}'!=='baseline'){const launch=card.enableLaunch('#9767f5');if('${mode}'==='running'){launch.set('launching');launch.set('running');launch.age=5;launch.enteredAt=performance.now()-5000;launch.colour=1;}}
        }
        window.bench={engine,cards};
      })()`);
      await delay(1200);
      await run(`bench.engine.frameSamples.length=0;bench.engine.workSamples.length=0`);
      await delay(1600);
      results.push(await run(`(()=>{const e=bench.engine,a=e.frameSamples.slice().sort((a,b)=>a-b),g=e.launchGpu;return {theme:'${theme}',mode:'${mode}',count:20,visible:e.metrics().visible,fps:1000/(a.reduce((s,x)=>s+x,0)/a.length),p95:a[Math.floor(a.length*.95)],workP95:e.metrics().workP95,textures:g?.textures?.length||0,programs:g?.uniforms.size||0,gl:e.canvasLayer.orbitalGl.getError()}})()`));
    }
  }
  console.log(JSON.stringify({results,errors}));
  fs.writeFileSync(path.join(__dirname,'launch-state-results.json'),JSON.stringify({results,errors},null,2));
  win.destroy(); app.quit();
}).catch(error => { console.error(error); app.exit(1); });
