// Actual Electron IPC and renderer checks using a disposable PID-specific profile.
for (const stream of [process.stdout, process.stderr]) stream.on('error', error => { if (error.code !== 'EPIPE') throw error; });
module.exports = async function run({ w, app, fs, path, dialog, root, readRegistry, saveRegistry, registryPath }) {
  const { spawnSync } = require('node:child_process');
  const base = path.join(root, 'fixtures', 'functional-completion');
  const evidence = path.join(base, 'evidence');
  const projects = path.join(base, 'projects-' + process.pid);
  await fs.mkdir(projects, { recursive: true });
  await fs.mkdir(evidence, { recursive: true });
  const results = [], errors = [], measurements = [];
  const record = (name, pass, detail = '') => {
    const result = { name, status: pass ? 'PASS' : 'FAIL', detail: String(detail) };
    results.push(result);
    console.log('__FUNCTIONAL_TEST__' + JSON.stringify(result));
  };
  const recordUntested = (name, detail = '') => {
    const result = { name, status: 'UNTESTED', detail: String(detail) };
    results.push(result);
    console.log('__FUNCTIONAL_TEST__' + JSON.stringify(result));
  };
  w.webContents.on('console-message', (...args) => {
    const item = args.find(value => value && typeof value === 'object' && typeof value.message === 'string');
    if (item && (item.level ?? 0) >= 2) errors.push(item.message);
  });
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const js = async code => {
    for (let attempt = 0; attempt < 4; attempt++) {
      try { return await w.webContents.executeJavaScript(code, true); }
      catch (error) {
        if (!/Script failed to execute/.test(error.message) || attempt === 3) throw error;
        await sleep(120);
      }
    }
  };
  const wait = async (code, ms = 8000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const value = await js(code);
      if (value) return value;
      await sleep(80);
    }
    throw Error('Timed out waiting for ' + code);
  };
  const originalDialog = dialog.showMessageBox;
  dialog.showMessageBox = async (...args) => {
    const options = args.at(-1);
    if (options?.title === 'Approve application launch') return { response: 1 };
    return originalDialog.apply(dialog, args);
  };
  try {
    await js('window.__dreamerStartup');
    record('isolated Electron profile', (await readRegistry()).length === 0 && !registryPath().toLowerCase().includes('appdata'), registryPath());
    const versionProject = path.join(projects, 'version');
    await fs.mkdir(versionProject);
    await fs.writeFile(path.join(versionProject, 'dreamer.json'), JSON.stringify({ manifestVersion: 1, name: 'Version Fixture', version: '1.0.0', defaultLauncherId: 'live', targets: [{ id: 'live', name: 'Live', stage: 'live', kind: 'hosted', url: 'https://example.invalid/version' }] }));
    const git = args => { const result = spawnSync('git', args, { cwd: versionProject, windowsHide: true, encoding: 'utf8' }); if (result.status !== 0) throw Error(result.stderr || 'Git fixture failed.'); };
    git(['init']); git(['add', '.']); git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'fixture']); git(['tag', 'v2.3.4']);
    const detectedVersion = await js('dreamer.inspect(' + JSON.stringify(versionProject) + ')');
    record('Git tag precedes manifest version', detectedVersion.version === 'v2.3.4', detectedVersion.version);
    const manifest = { manifestVersion: 1, name: 'Completion Fixture', defaultLauncherId: 'live', targets: [{ id: 'live', name: 'Live', stage: 'live', kind: 'hosted', url: 'https://example.invalid/one' }] };
    const project = path.join(projects, 'hosted');
    await fs.mkdir(project);
    await fs.writeFile(path.join(project, 'dreamer.json'), JSON.stringify(manifest));
    const initial = await js('dreamer.incubate(' + JSON.stringify(project) + ')');
    record('compatible fixture reaches Ready', initial.status === 'ready', initial.issues?.join('; '));
    manifest.targets[0].url = 'https://example.invalid/two';
    await fs.writeFile(path.join(project, 'dreamer.json'), JSON.stringify(manifest));
    let staleRejected = false;
    try { await js('dreamer.birth(' + JSON.stringify(initial.id) + ')'); } catch (error) { staleRejected = /changed|check the project/i.test(error.message); }
    record('changed launcher cannot enter library', staleRejected && (await readRegistry()).length === 0);
    const rechecked = await js('dreamer.incubate(' + JSON.stringify(project) + ')');
    const born = await js('dreamer.birth(' + JSON.stringify(rechecked.id) + ')');
    record('recheck and birth', born.name === manifest.name && (await readRegistry())[0]?.id === born.id);
    await w.loadFile(path.join(root, 'desktop', 'index.html'));
    await js('window.__dreamerStartup');
    record('registered identity survives renderer restart', await js('Array.from(document.querySelectorAll("[data-app-id]")).some(element=>element.getAttribute("data-app-id")===' + JSON.stringify(born.id) + ')'));
    await js('dreamer.remove(' + JSON.stringify(born.id) + ')');
    record('remove keeps project files', (await readRegistry()).length === 0 && !!(await fs.stat(path.join(project, 'dreamer.json')).catch(() => null)));
    const appProject = path.join(projects, 'runtime');
    await fs.mkdir(appProject);
    const script = path.join(appProject, 'server.cjs');
    await fs.writeFile(script, "process.stderr.write('INTENTIONAL_FAILURE\\n');process.exit(3);");
    const target = { id: 'live', name: 'Live', stage: 'live', kind: 'process', command: 'node', args: [script], cwd: appProject, readiness: { type: 'stdout', contains: 'FIXTURE_READY', timeoutMs: 5000 }, shutdown: { mode: 'process-tree', gracePeriodMs: 800 }, default: true, dreamerAccepted: true };
    const managed = { id: 'functional-runtime', name: 'Managed Fixture', path: appProject, background: '02', brandColor: '#9370cf', targets: [target] };
    await saveRegistry([managed]);
    await w.loadFile(path.join(root, 'desktop', 'index.html'));
    await js('window.__dreamerStartup');
    await js("window.__acceptanceApprovalOff?.();window.__acceptanceApprovalOff=window.dreamer.onLaunchApproval(request=>window.dreamer.respondLaunchApproval(request.requestId,'once').catch(error=>console.error('Acceptance approval response failed',error)));true");
    const failed = await js('dreamer.run("functional-runtime",' + JSON.stringify(target) + ',true)');
    await wait('dreamer.runtimeSessions("functional-runtime").then(rows=>rows.some(row=>row.state==="failed"))');
    const firstSession = (await js('dreamer.runtimeSessions("functional-runtime")'))[0];
    const failure = await js('dreamer.runtimeSession("functional-runtime",' + JSON.stringify(firstSession.id) + ')');
    record('failed launch logs stderr and exit code', failed.status === 'failed' && failure.entries.some(row => row.text.includes('INTENTIONAL_FAILURE')) && failure.entries.some(row => row.text.includes('exit 3')));
    await fs.writeFile(script, "console.log('FIXTURE_READY');setInterval(()=>{},500);");
    const retried = await js('dreamer.retry("functional-runtime")');
    record('retry exact launcher reaches readiness', retried.status === 'running');
    const sessions = await js('dreamer.runtimeSessions("functional-runtime")');
    record('retry keeps earlier failure session', sessions.length === 2 && sessions.some(row => row.id === firstSession.id && row.state === 'failed'));
    const stopped = await js('dreamer.stop("functional-runtime")');
    await wait('dreamer.runtimeSessions("functional-runtime").then(rows=>rows[0]?.state==="stopped")', 7000);
    record('managed shutdown returns to stopped', stopped.status === 'stopped');
    await w.loadFile(path.join(root, 'desktop', 'index.html'));
    await js('window.__dreamerStartup');
    const retained = await js('dreamer.runtimeSessions("functional-runtime")');
    record('Console sessions survive renderer restart', retained.length === 2 && retained[0].state === 'stopped');
    record('Agents and global Settings bridge available', await js('Promise.all([dreamer.agents.list(),dreamer.globalSettings.read()]).then(([agents,prefs])=>agents.length>=2&&prefs.version===1)'));
    record('shared renderer stays singular', await js('window.__livingLightMetrics().sharedWebglContexts===1'));
    const forms = ['01', '02', '15', '16', '17', '18'];
    const twenty = Array.from({ length: 20 }, (_, index) => ({
      id: 'perf-' + index, name: 'Performance ' + index, path: appProject,
      background: forms[index % forms.length], brandColor: ['#e3518a','#2575d0','#ee9f30','#53a784'][index % 4], targets: []
    }));
    await saveRegistry(twenty);
    await w.loadFile(path.join(root, 'desktop', 'index.html'), { query: { feedbackAcceptance: '1' } });
    await js('window.__dreamerStartup');
    // The supported startup sequence intentionally hides the library while the
    // Resonance identity forms. Renderer assertions must wait until the real
    // library is exposed; otherwise they observe the deliberately hidden DOM
    // and an idle shared GPU surface rather than card state.
    await wait('!document.documentElement.classList.contains("dreamer-starting")', 6000);
    await wait('window.__dreamerFeedbackAcceptance?.engine?.cards?.size===20');
    await sleep(350);
    const runtimeDiagnostics = await js(`(()=>({visibility:document.visibilityState,hidden:document.hidden,ready:document.readyState,cardCount:document.querySelectorAll('#apps .app-card').length,rendererCount:window.__dreamerFeedbackAcceptance.engine.cards.size,scenes:[...document.querySelectorAll('#apps .scene[data-dreamer-form]')].slice(0,4).map(scene=>({id:scene.dataset.dreamId,form:scene.dataset.dreamerForm,sceneRect:(()=>{const r=scene.getBoundingClientRect();return {w:r.width,h:r.height}})(),identity:(()=>{const n=scene.querySelector('.identity');const r=n?.getBoundingClientRect();return {display:n&&getComputedStyle(n).display,visibility:n&&getComputedStyle(n).visibility,w:r?.width||0,h:r?.height||0,parts:[...scene.querySelectorAll('.mark,.name,.kind')].map(part=>{const b=part.getBoundingClientRect();return {className:part.className,text:part.textContent,w:b.width,h:b.height,visibility:getComputedStyle(part).visibility}})}})(),surfaces:[...scene.querySelectorAll('canvas.field-canvas,canvas.orbital-canvas,canvas.contour-canvas,canvas.signal-canvas')].map(surface=>{const r=surface.getBoundingClientRect();return {className:surface.className,w:r.width,h:r.height,cache:surface.__dreamerIdentityClearance||null}})})),metrics:window.__livingLightMetrics()}))()`);
    record('renderer runtime visibility diagnostic', true, JSON.stringify(runtimeDiagnostics));
    const fullscreenPointer = await js(`(()=>{
      const root=document.querySelector('#apps'),scene=document.querySelector('#apps [data-app-id="perf-0"] .scene');
      window.__dreamerFeedbackAcceptance.clearance.refresh();
      const original=Element.prototype.getBoundingClientRect;let reads=0;
      Element.prototype.getBoundingClientRect=function(){reads++;return original.call(this)};
      const bounds=original.call(scene),started=performance.now();
      for(let i=0;i<3000;i++)scene.dispatchEvent(new PointerEvent('pointermove',{pointerType:'mouse',clientX:bounds.left+(i%100)/100*bounds.width,clientY:bounds.top+bounds.height*.52,bubbles:true}));
      const dispatchMs=performance.now()-started;Element.prototype.getBoundingClientRect=original;
      return {synchronousLayoutReads:reads,dispatchMs,events:3000};
    })()`);
    await w.setBounds({ x: 0, y: 0, width: 2560, height: 1440 });
    await sleep(650);
    const fullMetrics = await js('window.__livingLightMetrics()');
    record('fullscreen pointer samples coalesce without event-time layout reads', fullscreenPointer.synchronousLayoutReads === 0 && fullscreenPointer.events === 3000, JSON.stringify({ ...fullscreenPointer, rendering: 'hidden offscreen; 2560x1440 viewport', resolution: fullMetrics.sharedResolution, frameWorkP95: fullMetrics.workP95, frameP95: fullMetrics.frameP95 }));
    record('GPU submission queues remain bounded to the current frame', Object.values(fullMetrics.gpuQueueCounts || {}).reduce((sum, count) => sum + count, 0) <= 20, JSON.stringify(fullMetrics.gpuQueueCounts));
    const bindingHook = await js(`(()=>{
      const engine=window.__dreamerFeedbackAcceptance.engine,gpu=engine.launchGpu,original=gpu.card;
      window.__dreamerOriginalGpuCard=original;
      window.__dreamerRendererBindings=[];
      window.__dreamerBirthClearanceUniforms=new Map();
      gpu.card=function(gl,program,canvas,rect){
        const scene=canvas?.closest?.('.scene');
        window.__dreamerRendererBindings.push({id:scene?.dataset.dreamId||'',state:canvas?.__dreamerLaunch?.state||'idle',brand:canvas?.__dreamerLaunch?.brand||'',colour:canvas?.__dreamerLaunch?.colour||0,form:scene?.dataset.dreamerForm||'',clearance:canvas?.__dreamerIdentityClearance?.shapes?.map(shape=>shape.part)||[]});
        const result=original.call(this,gl,program,canvas,rect);
        const location=this.uniforms.get(program)?.uIdentityBirthReveal;
        if(scene?.dataset.dreamId&&location)window.__dreamerBirthClearanceUniforms.set(scene.dataset.dreamId,gl.getUniform(program,location));
        return result;
      };
      return true;
    })()`);
    record('renderer regression instrumentation attaches', bindingHook === true);
    const clearanceAssertions = await js(`(()=>{
      const {engine,runtimeCards,cardMounts,clearance}=window.__dreamerFeedbackAcceptance;
      const scenes=[...document.querySelectorAll('#apps .scene[data-dreamer-form]')];
      const firstByForm=new Map();
      for(const scene of scenes){const form=scene.dataset.dreamerForm;if(!firstByForm.has(form))firstByForm.set(form,scene)}
      for(const form of ['01','02','15','16','17','18']){
        const pair=scenes.filter(scene=>scene.dataset.dreamerForm===form).slice(0,2);if(pair.length<2)continue;
        const [short,long]=pair;short.querySelector('.name').textContent='Luma';short.querySelector('.kind').textContent='A concise note';
        long.querySelector('.name').textContent='A Longer Application Name';long.querySelector('.kind').textContent='A deliberately wider tagline beneath the shorter name';
        short.querySelector('.mark').style.width='18px';short.querySelector('.mark').style.height='18px';
        long.querySelector('.mark').style.width='34px';long.querySelector('.mark').style.height='34px';
      }
      clearance.refresh();return true;
    })()`);
    await sleep(220);
    const clearanceResults = await js(`(()=>{
      const {runtimeCards}=window.__dreamerFeedbackAcceptance,forms=['01','02','15','16','17','18'];
      const rows=forms.map(form=>{
        const pair=[...runtimeCards.values()].filter(card=>card.scene.dataset.dreamerForm===form).slice(0,2);
        return {form,count:pair.length,gpuShapeCounts:pair.map(card=>card.renderer.canvas.__dreamerIdentityClearance?.shapes?.length||0),nameWidths:pair.map(card=>card.scene.__frontClearanceRects?.find(shape=>shape.part==='name')?.w||0),taglineWidths:pair.map(card=>card.scene.__frontClearanceRects?.find(shape=>shape.part==='tagline')?.w||0)};
      });return rows;
    })()`);
    record('dynamic identity clearances reach all six current GPU surfaces', clearanceAssertions === true && clearanceResults.length === 6 && clearanceResults.every(row => row.count === 2 && row.gpuShapeCounts.every(count => count === 3) && row.nameWidths[0] !== row.nameWidths[1] && row.taglineWidths[0] !== row.taglineWidths[1]), JSON.stringify(clearanceResults));
    const birthIds = await js(`(()=>{
      const {runtimeCards}=window.__dreamerFeedbackAcceptance,forms=['01','02','15','16','17','18'],ids=[];
      for(const form of forms){const card=[...runtimeCards.values()].find(item=>item.scene.dataset.dreamerForm===form);if(!card)return [];card.scene.dataset.birthState='pending';card.playBirth(true);ids.push(card.scene.dataset.dreamId)}
      return ids;
    })()`);
    await sleep(140);
    const birthBefore = await js(`(()=>{
      const {runtimeCards}=window.__dreamerFeedbackAcceptance;
      return ${JSON.stringify(birthIds)}.map(id=>{const card=runtimeCards.get(id),identity=card.scene.querySelector('.identity');return {id,form:card.scene.dataset.dreamerForm,progress:card.renderer.canvas.__dreamerBirth?.identityReveal,uniform:window.__dreamerBirthClearanceUniforms.get(id),identityOpacity:Number(identity.style.opacity),active:card.renderer.canvas.__dreamerBirth?.active}})
    })()`);
    record('birth starts with uninterrupted light and neutral GPU clearance on all six forms', birthBefore.length === 6 && birthBefore.every(row => row.active && row.progress === 0 && row.uniform === 0 && row.identityOpacity === 0), JSON.stringify(birthBefore));
    await sleep(2150);
    const birthMid = await js(`(()=>${JSON.stringify(birthIds)}.map(id=>{const card=window.__dreamerFeedbackAcceptance.runtimeCards.get(id),identity=card.scene.querySelector('.identity');return {id,form:card.scene.dataset.dreamerForm,progress:card.renderer.canvas.__dreamerBirth?.identityReveal,uniform:window.__dreamerBirthClearanceUniforms.get(id),identityOpacity:Number(identity.style.opacity),active:card.renderer.canvas.__dreamerBirth?.active}}))()`);
    record('birth clearance and identity reveal progress together without a snapped mask', birthMid.length === 6 && birthMid.every(row => row.active && row.progress > 0.05 && row.progress < 1 && Math.abs(row.progress-row.uniform) < 0.015 && Math.abs(row.progress-row.identityOpacity) < 0.015), JSON.stringify(birthMid));
    await sleep(2250);
    const birthSettled = await js(`(()=>${JSON.stringify(birthIds)}.map(id=>{const card=window.__dreamerFeedbackAcceptance.runtimeCards.get(id);return {id,form:card.scene.dataset.dreamerForm,progress:card.renderer.canvas.__dreamerBirth?.identityReveal,uniform:window.__dreamerBirthClearanceUniforms.get(id),active:card.renderer.canvas.__dreamerBirth?.active,state:card.scene.dataset.birthState}}))()`);
    record('settled birth restores the approved full individual clearance', birthSettled.length === 6 && birthSettled.every(row => !row.active && row.progress === 1 && row.uniform === 1 && row.state === 'settled'), JSON.stringify(birthSettled));
    const consecutiveSetup = await js(`(()=>{
      const hook=window.__dreamerFeedbackAcceptance,host=document.querySelector('#apps'),cards=[...host.querySelectorAll('.app-card')];
      document.documentElement.dataset.theme='light';for(const scene of document.querySelectorAll('#apps .scene'))scene.dataset.theme='light';
      hook.layoutCards(host,cards.slice(0,19),{appCount:19});
      window.__dreamerBirthPriorVisibility=new Map();
      for(const form of ['01','02','15','16','17','18']){const item=[...hook.runtimeCards.values()].find(card=>card.scene.dataset.dreamerForm===form&&card.scene.isConnected);if(item){window.__dreamerBirthPriorVisibility.set(item.scene.dataset.dreamId,item.visible);item.visible=true;item.scene.dataset.visible='true'}}
      const active=hook.runtimeCards.get('perf-6'),neighbour=hook.runtimeCards.get('perf-7');
      active.launch?.playInteractionBurst?.('#e3518a');neighbour.activate();
      const ids=[];for(const form of ['01','02','15','16','17','18']){const card=[...hook.runtimeCards.values()].find(item=>item.scene.dataset.dreamerForm===form&&item.scene.isConnected);if(!card)return {ids:[],layout:host.className};card.playBirth(true);ids.push(card.scene.dataset.dreamId)}
      return {ids,layout:host.className,count:host.querySelectorAll('.app-card').length,neighbourAnimating:neighbour.active||!!neighbour.launch?.active};
    })()`);
    await sleep(140);
    await wait(`window.__dreamerBirthClearanceUniforms&&${JSON.stringify(consecutiveSetup.ids)}.every(id=>window.__dreamerBirthClearanceUniforms.get(id)===0)`,3000);
    const consecutiveStart = await js(`(()=>${JSON.stringify(consecutiveSetup.ids)}.map(id=>{const card=window.__dreamerFeedbackAcceptance.runtimeCards.get(id);return {id,progress:card.renderer.canvas.__dreamerBirth?.identityReveal,uniform:window.__dreamerBirthClearanceUniforms.get(id),state:card.scene.dataset.birthState}}))()`);
    record('consecutive births start neutral in light-theme diamond layout during neighbouring motion', consecutiveSetup.ids.length===6&&consecutiveSetup.count===19&&consecutiveSetup.layout.includes('diamond')&&consecutiveSetup.neighbourAnimating&&consecutiveStart.every(row=>row.progress===0&&row.uniform===0),JSON.stringify({setup:consecutiveSetup,start:consecutiveStart}));
    await sleep(2150);
    const consecutiveMid = await js(`(()=>${JSON.stringify(consecutiveSetup.ids)}.map(id=>{const card=window.__dreamerFeedbackAcceptance.runtimeCards.get(id);return {id,form:card.scene.dataset.dreamerForm,progress:card.renderer.canvas.__dreamerBirth?.identityReveal,uniform:window.__dreamerBirthClearanceUniforms.get(id),active:card.renderer.canvas.__dreamerBirth?.active}}))()`);
    record('diamond-layout repeat births reveal clearance with each identity',consecutiveMid.length===6&&consecutiveMid.every(row=>row.active&&row.progress>.05&&row.progress<1&&Math.abs(row.progress-row.uniform)<.015),JSON.stringify(consecutiveMid));
    await sleep(2250);
    const consecutiveSettled = await js(`(()=>${JSON.stringify(consecutiveSetup.ids)}.map(id=>{const card=window.__dreamerFeedbackAcceptance.runtimeCards.get(id);return {id,progress:card.renderer.canvas.__dreamerBirth?.identityReveal,uniform:window.__dreamerBirthClearanceUniforms.get(id),active:card.renderer.canvas.__dreamerBirth?.active,state:card.scene.dataset.birthState}}))()`);
    record('consecutive diamond births settle into full clearance without residual mask',consecutiveSettled.length===6&&consecutiveSettled.every(row=>!row.active&&row.progress===1&&row.uniform===1&&row.state==='settled'),JSON.stringify(consecutiveSettled));
    await js(`(()=>{const prior=window.__dreamerBirthPriorVisibility,hook=window.__dreamerFeedbackAcceptance;for(const [id,visible]of prior||[]){const card=hook.runtimeCards.get(id);if(card){card.visible=visible;card.scene.dataset.visible=String(visible)}}window.__dreamerBirthPriorVisibility=null;return true})()`);
    await js(`(()=>{const hook=window.__dreamerFeedbackAcceptance,host=document.querySelector('#apps'),cards=[...new Set([...hook.runtimeCards.values()].map(card=>card.scene.closest('.app-card')).filter(Boolean))];document.documentElement.dataset.theme='dark';for(const scene of document.querySelectorAll('#apps .scene'))scene.dataset.theme='dark';hook.layoutCards(host,cards,{appCount:20});return true})()`);
    await js(`(()=>{const hook=window.__dreamerFeedbackAcceptance;hook.runtimeCards.get('perf-0').launch.set('running');hook.runtimeCards.get('perf-6').launch.set('running');hook.runtimeCards.get('perf-1').launch.set('running');return true})()`);
    await sleep(320);
    const runningBindings = await js(`(()=>{
      const current=new Map();for(const row of window.__dreamerRendererBindings)if(row.id)current.set(row.id,row);
      return ['perf-0','perf-1','perf-6','perf-2'].map(id=>({id,expected:window.__dreamerFeedbackAcceptance.runtimeCards.get(id)?.launch?.state,observed:current.get(id)?.state,expectedBrand:window.__dreamerFeedbackAcceptance.runtimeCards.get(id)?.launch?.brand,observedBrand:current.get(id)?.brand,clearance:current.get(id)?.clearance}));
    })()`);
    record('same-form and mixed-form Dream launch state and brand stay with their own card', runningBindings.filter(row => row.id !== 'perf-2').every(row => row.expected === 'running' && row.observed === 'running' && row.expectedBrand === row.observedBrand) && runningBindings.find(row => row.id === 'perf-2')?.expected === 'idle' && runningBindings.find(row => row.id === 'perf-2')?.observed === 'idle', JSON.stringify(runningBindings));
    await js(`(()=>{
      const hook=window.__dreamerFeedbackAcceptance;hook.runtimeCards.get('perf-0').launch.set('idle');
      const root=document.querySelector('#apps');root.append(root.firstElementChild);
      hook.cardMounts.get('perf-6')('17');return true;
    })()`);
    await sleep(320);
    const reorderBindings = await js(`(()=>{
      const bindings=new Map();for(const row of window.__dreamerRendererBindings)if(row.id)bindings.set(row.id,row);
      const {runtimeCards}=window.__dreamerFeedbackAcceptance;
      return ['perf-0','perf-1','perf-6','perf-2'].map(id=>({id,form:runtimeCards.get(id)?.scene.dataset.dreamerForm,state:runtimeCards.get(id)?.launch.state,observedForm:bindings.get(id)?.form,observedState:bindings.get(id)?.state,parts:bindings.get(id)?.clearance||[]}));
    })()`);
    record('running cards retain independent state through stop, reorder and form remount', reorderBindings.every(row => row.form === row.observedForm && row.state === row.observedState) && reorderBindings.find(row => row.id === 'perf-1')?.state === 'running' && reorderBindings.find(row => row.id === 'perf-0')?.state === 'idle', JSON.stringify(reorderBindings));
    await js('window.__dreamerFeedbackAcceptance.engine.launchGpu.card=window.__dreamerOriginalGpuCard;delete window.__dreamerOriginalGpuCard;window.__dreamerRendererBindings.length=0;true');
    await js(`(()=>{const {cardMounts,runtimeCards}=window.__dreamerFeedbackAcceptance;document.documentElement.dataset.theme='light';for(const mount of cardMounts.values())mount();return true})()`);
    await sleep(240);
    const lightClearances = await js(`(()=>({theme:document.documentElement.dataset.theme,missing:[...window.__dreamerFeedbackAcceptance.runtimeCards.values()].filter(card=>!card.renderer.canvas.__dreamerIdentityClearance?.shapes?.length).map(card=>card.scene.dataset.dreamId),queues:window.__livingLightMetrics().gpuQueueCounts}))()`);
    record('light-theme remount refreshes clearance and renderer bindings', lightClearances.theme === 'light' && lightClearances.missing.length === 0 && Object.values(lightClearances.queues).reduce((sum,count)=>sum+count,0) <= 20, JSON.stringify(lightClearances));
    await w.setBounds({ x: 40, y: 40, width: 1240, height: 820 });
    await js('document.head.insertAdjacentHTML("beforeend","<style id=acceptance-zoom>#apps{zoom:.5!important}</style>")');
    for (const theme of ['dark', 'light']) for (const mode of ['off', 'fold', 'dust', 'spectrum', 'infinite']) {
      await js('dreamer.globalSettings.read().then(p=>dreamer.globalSettings.save({...p,theme:' + JSON.stringify(theme) + ',atmosphere:' + JSON.stringify(mode) + '}))');
      await w.loadFile(path.join(root, 'desktop', 'index.html'));
      await js('window.__dreamerStartup');
      await wait('!document.documentElement.classList.contains("dreamer-starting")', 6000);
      await js('document.head.insertAdjacentHTML("beforeend","<style id=acceptance-zoom>#apps{zoom:.5!important}</style>")');
      await sleep(1600);
      const metrics = await js('window.__livingLightMetrics()');
      measurements.push({ theme, mode, metrics });
      record('20 cards ' + theme + ' ' + mode, metrics.total === 20 && metrics.visible === 20 && metrics.sharedWebglContexts === 1 && metrics.atmosphere.mode === mode && !metrics.atmosphere.error, 'FPS ' + metrics.fps.toFixed(1) + ', p95 ' + metrics.frameP95.toFixed(1) + ' ms');
    }
    const offscreenAtmospheres=measurements.filter(row=>row.mode!=='off'),offModeRows=measurements.filter(row=>row.mode==='off');
    record('disabled atmosphere releases GPU resources and active modes remain valid',offModeRows.every(row=>row.metrics.atmosphere.programs===0&&row.metrics.atmosphere.textures===0)&&offscreenAtmospheres.every(row=>row.metrics.atmosphere.mode===row.mode&&row.metrics.atmosphere.programs>0&&!row.metrics.atmosphere.error),JSON.stringify({visibility:'hidden/offscreen BrowserWindow',documentVisibility:await js('document.visibilityState'),disabled:offModeRows.map(row=>({theme:row.theme,programs:row.metrics.atmosphere.programs,textures:row.metrics.atmosphere.textures})),active:offscreenAtmospheres.map(row=>({theme:row.theme,mode:row.mode,gpuPrograms:row.metrics.atmosphere.programs,error:row.metrics.atmosphere.error}))}));
    recordUntested('minimized-window atmosphere suspension', 'The offscreen acceptance BrowserWindow has document.visibilityState="' + await js('document.visibilityState') + '" with background throttling disabled; this run cannot verify actual minimized/hidden-window suspension.');
    await saveRegistry([managed]);
    await saveRegistry(await readRegistry());
    await fs.writeFile(registryPath(), '{invalid');
    const recovered = await js('dreamer.list()');
    record('damaged library recovers prior copy', recovered.length === 1 && recovered[0].id === 'functional-runtime');
    await fs.writeFile(registryPath() + '.bak', '{invalid');
    let invalidRejected = false;
    try { await js('dreamer.list()'); } catch { invalidRejected = true; }
    record('two damaged copies report error', invalidRejected);
    await w.loadFile(path.join(root, 'desktop', 'index.html'));
    await sleep(200);
    record('unrecoverable library shows visible error', await js('document.querySelector("#apps")?.textContent.includes("could not load the saved library")'));
    await fs.writeFile(path.join(evidence, 'results.json'), JSON.stringify({ results, measurements, errors }, null, 2));
    console.log('__FUNCTIONAL_RESULT__' + JSON.stringify({ passed: results.filter(row => row.status === 'PASS').length, failed: results.filter(row => row.status === 'FAIL').length, untested: results.filter(row => row.status === 'UNTESTED').length, total: results.length, errors }));
    setTimeout(() => app.exit(results.some(row => row.status === 'FAIL') ? 1 : 0), 200);
  } catch (error) {
    await fs.writeFile(path.join(evidence, 'results.json'), JSON.stringify({ results, measurements, errors, error: error?.stack || String(error) }, null, 2));
    throw error;
  } finally {
    dialog.showMessageBox = originalDialog;
  }
};
