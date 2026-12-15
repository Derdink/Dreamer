import { createLivingLightEngine, mountLivingLight } from '../src/index.js';

const forms = ['01', '02', '15', '16', '17', '18'];
const host = document.querySelector('#bench-cards');
const rows = [];
const sampleWindow = 850;
const warmupWindow = 250;
let activeEngine = null;
let resourceCounters = null;
const runtimeErrors = [];
window.addEventListener('error', event => runtimeErrors.push(event.error?.stack || event.message || 'renderer error'));
window.addEventListener('unhandledrejection', event => runtimeErrors.push(event.reason?.stack || String(event.reason)));

function instrumentResources() {
  if (resourceCounters) return resourceCounters;
  const counts = { canvas2dCreated: 0, webglCreated: 0, webglActive: 0, resizeObserversCreated: 0, resizeObserversActive: 0, intersectionObserversCreated: 0, intersectionObserversActive: 0 };
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function(type, ...args) {
    const context = getContext.call(this, type, ...args);
    if (context && !this.dataset.benchContext) {
      this.dataset.benchContext = type;
      if (type === '2d') counts.canvas2dCreated++;
      if (/webgl/i.test(type)) {
        counts.webglCreated++; counts.webglActive++;
        this.addEventListener('webglcontextlost', () => counts.webglActive = Math.max(0, counts.webglActive - 1), { once: true });
      }
    }
    return context;
  };
  for (const [name, key] of [['ResizeObserver', 'resizeObservers'], ['IntersectionObserver', 'intersectionObservers']]) {
    const Native = window[name];
    if (!Native) continue;
    window[name] = class extends Native {
      constructor(...args) { super(...args); counts[`${key}Created`]++; counts[`${key}Active`]++; this.__benchActive = true; }
      disconnect() { if (this.__benchActive) { this.__benchActive = false; counts[`${key}Active`]--; } return super.disconnect(); }
    };
  }
  resourceCounters = counts;
  return counts;
}

const percentile = (values, p) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))];
};
const avg = values => values.length ? values.reduce((s, n) => s + n, 0) / values.length : 0;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function frameSample(ms) {
  const intervals = [];
  let prev = 0, end = performance.now() + ms;
  await new Promise(resolve => {
    const timeout = setTimeout(resolve, ms + 2000);
    const tick = now => {
      if (prev) intervals.push(now - prev);
      prev = now;
      if (now >= end) { clearTimeout(timeout); resolve(); } else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  return { samples: intervals.length, fps: intervals.length ? 1000 / avg(intervals) : 0, p50: percentile(intervals, .5), p95: percentile(intervals, .95), max: intervals.length ? Math.max(...intervals) : 0 };
}

function applyLayout(animate = false) {
  const cards = [...host.querySelectorAll('.bench-card')];
  const before = animate ? new Map(cards.map(card => [card, card.getBoundingClientRect()])) : new Map();
  const grid = cards.length >= 20;
  host.classList.toggle('grid', grid);
  host.replaceChildren();
  if (grid) host.append(...cards);
  else {
    const n = cards.length;
    let rowCount = n ? Math.min(7, Math.max(1, Math.ceil(Math.sqrt(n)) | 1)) : 0;
    while (rowCount > 1 && rowCount > n) rowCount -= 2;
    const weights = Array.from({ length: rowCount }, (_, i) => rowCount - Math.abs((rowCount - 1) / 2 - i));
    const total = weights.reduce((sum, value) => sum + value, 0);
    const sizes = weights.map(weight => Math.floor(n * weight / total));
    let left = n - sizes.reduce((sum, value) => sum + value, 0);
    for (let i = 0; i < left; i++) sizes[Math.floor(rowCount / 2) + (i % 2 ? -Math.ceil(i / 2) : Math.floor(i / 2))]++;
    let offset = 0;
    for (const size of sizes.filter(Boolean)) {
      const row = document.createElement('div'); row.className = 'app-row';
      row.append(...cards.slice(offset, offset + size)); host.append(row); offset += size;
    }
  }
  if (host.__livingLightCanvas) host.append(host.__livingLightCanvas);
  if (!animate) return Promise.resolve(0);
  const started = performance.now();
  return new Promise(resolve => requestAnimationFrame(() => {
    for (const card of cards) {
      const first = before.get(card); if (!first) continue;
      const last = card.getBoundingClientRect();
      const dx = first.left - last.left, dy = first.top - last.top;
      if (Math.abs(dx) + Math.abs(dy) > 1) card.animate([{ transform: `translate(${dx}px,${dy}px)` }, { transform: 'translate(0,0)' }], { duration: 320, easing: 'cubic-bezier(.2,.7,.2,1)' });
    }
    resolve(performance.now() - started);
  }));
}

function createCards(count, form, theme, staticOnly = false, forceVisible = true) {
  document.documentElement.dataset.theme = theme;
  const resources = instrumentResources();
  host.replaceChildren();
  host.className = '';
  const engine = staticOnly ? null : createLivingLightEngine({ forceVisible });
  engine?.attachCanvasLayer(host);
    for (let i = 0; i < count; i++) {
    const card = document.createElement('article');
    card.className = `bench-card${staticOnly ? ' static' : ''}`;
    const scene = document.createElement('div');
    card.append(scene);
    host.append(card);
    if (engine) {
      const runtime = mountLivingLight({ engine, scene, form: Array.isArray(form) ? form[i % form.length] : form, theme, index: i });
      scene.__dreamerRuntime = runtime;
    } else {
      scene.className = 'scene';
      scene.innerHTML = '<div class="identity"><div class="name">Dreamer</div><div class="kind">Development workspace</div></div>';
    }
  }
  applyLayout();
  activeEngine = engine;
  return { engine, resources };
}

async function benchmarkCase({ group, count = 0, form = '01', theme = 'dark', effect = 'full', staticOnly = false, layout = null, forceVisible = true }) {
  const { engine, resources } = createCards(count, form, theme, staticOnly, forceVisible);
  if (effect !== 'full') host.classList.add(`no-${effect}`);
  if (form === '01' && ['glow', 'blur'].includes(effect)) for (const scene of host.querySelectorAll('.scene')) scene.dataset[effect === 'glow' ? 'benchDisableHalo' : 'benchDisableHaloBlur'] = 'true';
  if (layout === 'diamond') host.classList.remove('grid'); else if (layout === 'grid') host.classList.add('grid');
  await wait(warmupWindow);
  const liveObserverTargetsBefore = resources.intersectionObserversActive;
  const beforeProcess = await performanceHost.processMetrics();
  const frames = await frameSample(sampleWindow);
  const afterProcess = await performanceHost.processMetrics();
  const engineStats = engine?.metrics() || {};
  const liveScenes = [...host.querySelectorAll('.scene')];
  const viewport = engine?.canvasLayer?.canvas.getBoundingClientRect() || { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
  const sceneCounts = {
    registered: engine?.cards.size || 0,
    visible: engine ? [...engine.cards].filter(card => card.visible).length : 0,
    viewportVisible: liveScenes.filter(scene => { const r = scene.getBoundingClientRect(); return r.right > viewport.left && r.left < viewport.right && r.bottom > viewport.top && r.top < viewport.bottom; }).length,
    active: engine ? [...engine.cards].filter(card => card.active).length : 0,
    dom: liveScenes.length,
    canvas2d: liveScenes.filter(scene => scene.querySelector('canvas[data-bench-context="2d"]')).length,
    svgPaths: liveScenes.reduce((sum, scene) => sum + scene.querySelectorAll('svg path').length, 0),
  };
  const processUse = summarizeProcesses(beforeProcess, afterProcess);
  const engineFrameCount = engine?.frameSamples.length || 0;
  const errors = runtimeErrors.splice(0);
  const result = { group, count, form: staticOnly ? 'static' : Array.isArray(form) ? 'mixed' : form, theme, effect, layout, frames, engine: engineStats, engineFrameCount, gpu: engine ? { orbital: Boolean(engine.canvasLayer?.orbitalGl), field: Boolean(engine.canvasLayer?.fieldProgram), harmonic: Boolean(engine.canvasLayer?.harmonicProgram), contour: Boolean(engine.canvasLayer?.contourProgram), signal: Boolean(engine.canvasLayer?.signalProgram), fieldError: engine.canvasLayer?.fieldProgramError || null, signalError: engine.canvasLayer?.signalProgramError || null } : null, errors, sceneCounts, process: processUse, observersBefore: liveObserverTargetsBefore, resources: { ...resources } };
  if (group === 'gpu-shader-probe') result.screenshot = await performanceHost.capture(`${form}-${theme}`);
  engine?.dispose();
  host.replaceChildren();
  activeEngine = null;
  await wait(40);
  result.resourcesAfterDispose = { ...resources };
  result.scenesAfterDispose = host.querySelectorAll('.scene').length;
  console.log('__DREAMER_PERF_PROGRESS__' + JSON.stringify({ group, count, form: result.form, theme, effect, fps: frames.fps, frameP95: frames.p95, workP95: engineStats.workP95 }));
  return result;
}

function summarizeProcesses(before, after) {
  const start = new Map(before.map(p => [p.type, p]));
  const groups = {};
  for (const p of after) {
    const prev = start.get(p.type);
    const group = groups[p.type] ||= { count: 0, cpuPercent: 0, workingSetMB: 0 };
    group.count++;
    group.cpuPercent += p.cpu?.percentCPUUsage || 0;
    group.workingSetMB += (p.memory?.workingSetSize || p.memory?.residentSet || 0) / 1024;
    if (prev && p.cpu && prev.cpu) group.cumulativeCpuDelta += Math.max(0, p.cpu.cumulativeCPUUsage - prev.cpu.cumulativeCPUUsage);
  }
  return groups;
}

async function transitionCase(theme) {
  const { engine, resources } = createCards(19, '01', theme);
  await wait(warmupWindow);
  const cycles = [];
  const transitionFrames = [];
  let samplingTransitions = true;
  let previous = performance.now();
  const sampleTransitionFrames = () => {
    const now = performance.now(); transitionFrames.push(now - previous); previous = now;
    if (samplingTransitions) requestAnimationFrame(sampleTransitionFrames);
  };
  requestAnimationFrame(sampleTransitionFrames);
  for (let cycle = 1; cycle <= 5; cycle++) {
    const add = document.createElement('article'); add.className = 'bench-card';
    const scene = document.createElement('div'); add.append(scene); host.append(add);
    const form = ['02', '15', '16', '17', '18'][cycle - 1];
    const addedRuntime = mountLivingLight({ engine, scene, form, theme, index: 19 });
    scene.__dreamerRuntime = addedRuntime;
    const layoutTo20Ms = await applyLayout(true);
    const to20 = await frameSample(360);
    engine.remove(addedRuntime); add.remove();
    const layoutTo19Ms = await applyLayout(true);
    const to19 = await frameSample(360);
    cycles.push({ cycle, addedForm: form, layoutTo20Ms, layoutTo19Ms, to20, to19, registeredAfterReturn: engine.cards.size, created: engine.registeredCount, disposed: engine.disposedCount, canvas2dActive: host.querySelectorAll('canvas[data-bench-context="2d"]').length, resizeObserversActive: resources.resizeObserversActive, intersectionObserversActive: resources.intersectionObserversActive });
  }
  samplingTransitions = false;
  const result = { group: 'transitions', theme, cycles, transitionFrameP50: percentile(transitionFrames, .5), transitionFrameP95: percentile(transitionFrames, .95), final: engine.metrics(), resources: { ...resources } };
  engine.dispose(); host.replaceChildren();
  await wait(100);
  result.resourcesAfterDispose = { ...resources };
  console.log('__DREAMER_PERF_PROGRESS__' + JSON.stringify({ group: 'transitions', theme, cycles: cycles.length, frameP95: result.transitionFrameP95, remaining: engine.cards.size }));
  return result;
}

async function run() {
  const themeSet = ['dark', 'light'];
  const results = [];
  const quick = new URLSearchParams(location.search).has('quick');
  const probe = new URLSearchParams(location.search).has('probe');
  if (probe) {
    for (const form of ['01','02','16','17','18']) for (const theme of themeSet) results.push(await benchmarkCase({ group: 'gpu-shader-probe', count: 20, form, theme }));
    await performanceHost.complete({ generatedAt: new Date().toISOString(), probe: true, results });
    return;
  }
  if (quick) {
    results.push(await benchmarkCase({ group: 'shell-background', theme: 'dark' }));
    results.push(await benchmarkCase({ group: 'static-cards', count: 20, theme: 'dark', staticOnly: true }));
    for (const form of forms) for (const theme of themeSet) results.push(await benchmarkCase({ group: 'living-light', count: 20, form, theme }));
    for (const theme of themeSet) results.push(await benchmarkCase({ group: 'mixed-form', count: 20, form: forms, theme }));
    for (const form of forms) for (const theme of themeSet) results.push(await benchmarkCase({ group: 'viewport-visible-only', count: 20, form, theme, forceVisible: false }));
    results.push(await benchmarkCase({ group: 'effect-disabled', count: 20, form: '01', theme: 'dark', effect: 'blur' }));
    results.push(await benchmarkCase({ group: 'effect-disabled', count: 20, form: '01', theme: 'dark', effect: 'glow' }));
    for (const theme of themeSet) results.push(await transitionCase(theme));
    const report = { generatedAt: new Date().toISOString(), quick: true, notes: { quick: 'Harness validation sample; not the full comparison matrix.' }, results };
    console.log('__DREAMER_PERF_RESULT__' + JSON.stringify(report));
    await performanceHost.complete(report);
    return;
  }
  for (const theme of themeSet) {
    results.push(await benchmarkCase({ group: 'shell-background', theme }));
    for (const count of [1, 7, 19, 20]) results.push(await benchmarkCase({ group: 'static-cards', count, theme, staticOnly: true }));
  }
  for (const form of forms) for (const theme of themeSet) for (const count of [1, 7, 19, 20]) results.push(await benchmarkCase({ group: 'living-light', form, count, theme }));
  for (const theme of themeSet) results.push(await benchmarkCase({ group: 'mixed-form', count: 20, form: forms, theme }));
  for (const form of forms) for (const theme of themeSet) results.push(await benchmarkCase({ group: 'viewport-visible-only', form, count: 20, theme, forceVisible: false }));
  for (const theme of themeSet) {
    for (const [form, effect] of [['02', 'svg-filter'], ['02', 'glow'], ['16', 'blur'], ['15', 'compositing']]) {
      results.push(await benchmarkCase({ group: 'effect-baseline', count: 20, form, theme }));
      results.push(await benchmarkCase({ group: 'effect-disabled', count: 20, form, theme, effect }));
    }
    results.push(await transitionCase(theme));
  }
  const report = {
    generatedAt: new Date().toISOString(),
    notes: { frameClock: 'Measured by independent renderer requestAnimationFrame timestamps; engine simulation dt remains capped at 50ms.', shellBackground: 'Current shell has no atmospheric image asset; this baseline measures its current flat themed background.', gpuMetrics: 'Electron process metrics include CPU/memory by process type; hardware GPU utilization is not exposed by Electron app.getAppMetrics().' },
    results,
  };
  await performanceHost.complete(report);
}

run().catch(error => {
  console.error('LIVING_LIGHT_BENCH_ERROR', error?.stack || error);
  performanceHost.complete({ error: error?.stack || String(error), results: [] });
});
