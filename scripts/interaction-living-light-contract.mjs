import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CardRuntime, dreamIdentityVariation } from '../src/engine.js';
import { LaunchGpu, LaunchState } from '../src/launch-states.js';

const engineSource = fs.readFileSync(new URL('../src/engine.js', import.meta.url), 'utf8');
const launchSource = fs.readFileSync(new URL('../src/launch-states.js', import.meta.url), 'utf8');
const identitySource = fs.readFileSync(new URL('../src/identity-clearance.js', import.meta.url), 'utf8');
const appSource = fs.readFileSync(new URL('../desktop/app.js', import.meta.url), 'utf8');
const reorderSource = fs.readFileSync(new URL('../desktop/card-reorder.js', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../desktop/contour.css', import.meta.url), 'utf8');
const signalSource = fs.readFileSync(new URL('../src/cards/signal-lattice.js', import.meta.url), 'utf8');

const checks = [];
const check = (name, fn) => { fn(); checks.push(name); };

check('persistent dream identity produces deterministic independent phases, speeds and geometry', () => {
  const a = dreamIdentityVariation('dream-a');
  assert.deepEqual(dreamIdentityVariation('dream-a'), a);
  for (const id of ['dream-b', 'dream-c']) {
    const b = dreamIdentityVariation(id);
    assert.notEqual(b.phase, a.phase);
    assert.notEqual(b.ambientSpeed, a.ambientSpeed);
    assert.notDeepEqual(b.shape, a.shape);
    assert.ok(b.ambientSpeed >= .94 && b.ambientSpeed <= 1.06);
  }
});

check('ambient movement remains independently phased during launch without shifting event elapsed time', () => {
  assert.match(css, /--ambient-breathe-period/);
  assert.match(css, /--ambient-breathe-delay/);
  assert.match(engineSource, /scene\.style\.setProperty\('--ambient-breathe-delay'/);
  assert.match(engineSource, /time \* \(this\.ambientSpeed \|\| 1\) \+ this\.ambientPhase[\s\S]*launchBurst \? launch\.elapsed : elapsed/);
  const calls = [];
  const runtime = Object.create(CardRuntime.prototype);
  runtime.engine = { reducedMotion: { matches: false }, clock: 20 };
  runtime.scene = { dataset: {}, closest: () => null };
  runtime.renderer = { canvas: {}, update: (...args) => { calls.push(args); return false; } };
  runtime.pointer = { x: 0, y: 0, tx: 0, ty: 0 };
  runtime.pointerClient = { x: 0, y: 0, inside: false };
  runtime.ambientPhase = 1.25; runtime.ambientSpeed = 1.06; runtime.active = false; runtime.dropLevel = 0;
  runtime.update(8, .016, { hoverResponse: 1 }, 1000);
  assert.equal(calls[0][0], 9.73);
  assert.equal(calls[0][4], 0, 'ambient phase must not alter lifecycle elapsed time');
});

check('approved line forms apply stable per-Dream shape variation in GPU and CPU paths', () => {
  const orbital = fs.readFileSync(new URL('../src/cards/orbital.js', import.meta.url), 'utf8');
  const fieldForms = fs.readFileSync(new URL('../src/cards/field-forms.js', import.meta.url), 'utf8');
  assert.match(orbital, /variation\[0\].*variation\[1\].*variation\[2\].*variation\[3\]/s);
  assert.match(fieldForms, /variation\[0\].*variation\[1\].*variation\[2\].*variation\[3\]/s);
  assert.match(engineSource, /uVariation\.x\*\.20/);
  assert.match(engineSource, /uVariation\.y\*\.10/);
  assert.match(engineSource, /uVariation\.z\*\.14/);
  assert.match(engineSource, /ambientSpeed: \.94 \+ seed \* \.12/);
  assert.match(engineSource, /scene\.dataset\.card === 'signal'[\s\S]{0,100}\? \[0, 0, 0, 0\]/);
  assert.match(orbital, /const footprint = \.80 \+ \.20 \* clamp\(fire \+ birthEnergy\)/);
  assert.match(orbital, /X \* scale \* perspective \* footprint/);
  assert.match(orbital, /track\.ry \* s \+ track\.rx \* c \* drift\) \* scale \* footprint/);
  const shapes = ['dream-a', 'dream-b', 'dream-c'].map(id => dreamIdentityVariation(id).shape);
  assert.equal(new Set(shapes.map(shape => shape.join(','))).size, 3);
});

check('Signal Lattice keeps its point geometry while receiving independent ambient timing', () => {
  assert.match(engineSource, /scene\.dataset\.card === 'signal'[\s\S]{0,100}\? \[0, 0, 0, 0\]/);
  assert.match(engineSource, /ambientTime = time \* \(this\.ambientSpeed \|\| 1\) \+ this\.ambientPhase/);
  assert.match(signalSource, /time \* \.95/);
  assert.match(signalSource, /time \* 1\.05/);
  assert.match(engineSource, /local\*\.34/);
  assert.match(engineSource, /uClock\.w\*local\*3\./);
  assert.match(engineSource, /uMotionA\.w\*local\*3\./);
});

check('interaction burst is brand-coloured, transient, and does not change launch state', () => {
  const runtime = { engine: { clock: 0, reducedMotion: { matches: false }, wake() {} }, scene: { dataset: { card: 'contour' } } };
  const state = new LaunchState(runtime, '#3867e8');
  assert.equal(state.playInteractionBurst('#e65a42'), true);
  const base = { ambientSpeed: 1, drawDuration: 1, releaseDuration: 1, releaseEnergy: 1, drawStrength: 1, trailPersistence: 1, lightTravelSpeed: 1, activationBrightness: 1, reverberation: 1, chromaticAberration: 1 };
  const frame = state.update(0, .016, base);
  assert.equal(state.state, 'idle');
  assert.equal(state.brand, '#e65a42');
  assert.equal(frame.active, false);
  assert.ok(state.burst > 0);
  state.interactionBurst.startedAt = performance.now() - 1000;
  state.update(0, .016, base);
  assert.equal(state.interactionBurst, null);
  assert.equal(state.state, 'idle');
});

check('Orbital Paths use denser curves with antialiased shared line edges', () => {
  const orbital = fs.readFileSync(new URL('../src/cards/orbital.js', import.meta.url), 'utf8');
  assert.match(orbital, /const samples = 256/);
  assert.match(engineSource, /fwidth\(dist\)/);
  assert.match(engineSource, /smoothstep\(vRadius-aa,vRadius\+aa,dist\)/);
});

check('fault and reduced-motion states suppress decorative success bursts', () => {
  const runtime = { engine: { clock: 0, reducedMotion: { matches: false }, wake() {} }, scene: { dataset: { card: 'contour' } } };
  const faulted = new LaunchState(runtime);
  faulted.setFault('failed', 'fixture');
  assert.equal(faulted.playInteractionBurst('#ffffff'), false);
  const reducedRuntime = { engine: { clock: 0, reducedMotion: { matches: true }, wake() {} }, scene: { dataset: { card: 'contour' } } };
  assert.equal(new LaunchState(reducedRuntime).playInteractionBurst('#ffffff'), false);
});

check('identity clearance measures each visible logo, name, and tagline independently and attenuates only the light', () => {
  assert.match(identitySource, /IDENTITY_PARTS = \['\.mark', '\.name', '\.kind'\]/);
  assert.match(identitySource, /getBoundingClientRect\(\)/);
  assert.match(launchSource, /identityBoxDistance/);
  assert.match(launchSource, /vec2 centre=shape\.xy\*uIdentitySize/);
  assert.match(launchSource, /outColor\*=identityOpacity/);
  assert.doesNotMatch(launchSource, /outColor=vec4\(0\.,0\.,0\.,1\.\)/);
});

check('shared GPU submissions rebuild exact per-frame card ownership after remount and reorder', () => {
  const frameStart = engineSource.indexOf('for (const cards of Object.values(this.gpuCards)) cards.length = 0;');
  const updateLoop = engineSource.indexOf('for (const card of this.cards) {', frameStart);
  assert.ok(frameStart >= 0 && updateLoop > frameStart, 'GPU canvas ownership is cleared before current cards submit');
  assert.match(engineSource, /this\.gpuCards\.(field|harmonic|contour|signal)\.push\(canvas\)/);

  const gpu = Object.create(LaunchGpu.prototype);
  gpu.uniforms = new Map();
  gpu.colorContext = { _fill: '', set fillStyle(value) { this._fill = value; }, get fillStyle() { return this._fill; } };
  const writes = new Map();
  const gl = {
    getUniformLocation: (_program, name) => name,
    uniform4f: (location, ...values) => writes.set(location, values),
    uniform3f: (location, ...values) => writes.set(location, values),
    uniform2f: (location, ...values) => writes.set(location, values),
    uniform1f: (location, value) => writes.set(location, value),
    uniform1i: (location, value) => writes.set(location, value),
  };
  const makeCanvas = (id, brand, clearance) => ({
    __dreamerLaunch: { state: 'running', charge: 0, colour: 1, burst: .2, brand, brandKey: '', brandChannels: null },
    __dreamerIdentityClearance: { size: [280, 390], shapes: [{ center: [.5, .5], half: [clearance, .04] }] },
    __dreamerVariation: [0, 0, 0, 0],
    closest: () => ({ dataset: { dreamId: id, card: 'contour', theme: 'dark' } }),
  });
  const a = makeCanvas('dream-a', '#e3518a', .12), b = makeCanvas('dream-b', '#2575d0', .3);
  gpu.card(gl, {}, a, [0, 0, 280, 390]);
  const aLaunch = writes.get('uLaunch'), aBrand = writes.get('uBrand'), aClearance = writes.get('uIdentity0');
  gpu.card(gl, {}, b, [300, 0, 280, 390]);
  assert.deepEqual(writes.get('uLaunch'), aLaunch, 'both independently running cards submit their own lifecycle tuple');
  assert.notDeepEqual(writes.get('uBrand'), aBrand, 'each draw receives its own brand colour');
  assert.notDeepEqual(writes.get('uIdentity0'), aClearance, 'each draw receives its own cached identity clearance');
  assert.deepEqual(writes.get('uBrand').map(x => Math.round(x * 255)), [37, 117, 208]);
});

check('pointer movement coalesces into the scheduler and uses frame-cached layout bounds', () => {
  const pointerMove = engineSource.match(/scene\.addEventListener\('pointermove',[\s\S]{0,900}?\{ signal, passive: true \}\);/);
  assert.ok(pointerMove, 'CardRuntime has one passive pointer movement listener');
  assert.match(pointerMove[0], /pointerClient\.x = event\.clientX/);
  assert.match(pointerMove[0], /pointerClient\.y = event\.clientY/);
  assert.match(pointerMove[0], /engine\.wake\(\)/);
  assert.doesNotMatch(pointerMove[0], /getBoundingClientRect|devicePixelRatio|bufferData|createBuffer/);
  assert.match(engineSource, /frameRects\?\.get\(this\.renderer\.canvas\)/, 'coordinates are transformed from the current frame layout cache');
});

check('reorder dims the target, wakes the shared scheduler, and bursts only after persisted movement', () => {
  assert.match(reorderSource, /classList\.add\('is-drop-target'\)/);
  assert.match(reorderSource, /engine\?\.wake\(\)/);
  assert.match(reorderSource, /await save\(next\.map\(app => app\.id\)\)[\s\S]*playInteractionBurst/);
  assert.match(reorderSource, /if \(cancelled \|\| !target\)/);
  assert.match(css, /\.app-card\.is-drop-target \.scene\{opacity:\.7\}/);
  assert.match(launchSource, /__dreamerDrop \|\| 0/);
  assert.match(engineSource, /this\.dropLevel = reduced \? dropTarget/);
  let selected = true;
  const runtime = Object.create(CardRuntime.prototype);
  runtime.scene = { dataset: {}, closest: () => ({ classList: { contains: () => selected } }) };
  runtime.engine = { reducedMotion: { matches: false } };
  runtime.renderer = { canvas: {}, update: () => false };
  runtime.pointer = { x: 0, y: 0 };
  runtime.pointerClient = { x: 0, y: 0, inside: false };
  runtime.dropLevel = 0; runtime.active = false; runtime.ambientPhase = 0;
  runtime.update(0, .05, {}, 0);
  assert.ok(runtime.dropLevel > 0 && runtime.dropLevel < 1);
  assert.equal(runtime.renderer.canvas.__dreamerDrop, runtime.dropLevel);
  selected = false;
  const beforeReturn = runtime.dropLevel;
  runtime.update(0, .05, {}, 0);
  assert.ok(runtime.dropLevel < beforeReturn);
  runtime.engine.reducedMotion.matches = true;
  selected = true;
  runtime.update(0, .05, {}, 0);
  assert.equal(runtime.dropLevel, 1);
});

check('Identity previews render approved forms once without clipping or continuously animating extra library cards', () => {
  assert.match(appSource, /const previewEngine=createLivingLightEngine\(\{forceVisible:true\}\)/);
  assert.match(appSource, /scene\.classList\.add\('identity-form-preview'\);runtime\.renderer\.resize\?\.\(\);runtime\.renderStatic\(\);previewEngine\.remove\(runtime\)/);
  assert.doesNotMatch(appSource, /canvas\.style\.zIndex='7'|canvas\.style\.clipPath=`url\(/);
  assert.doesNotMatch(appSource, /createIdentityTextOverlay|identityTextOverlay|syncText/);
  assert.match(appSource, /function disposeIdentityPreviews\(\)[\s\S]*state\.grid\?\.querySelectorAll\('\.identity-form-preview'\)\.forEach\(scene=>scene\.remove\(\)\)/);
  assert.match(engineSource, /zIndex: '2'/);
  assert.match(appSource, /runtimeCards\.get\(settingsApp\.id\)\?\.playInteractionBurst/);
});

check('2D fallback lights stack above WebGL art while library text stays above both', () => {
  assert.match(engineSource, /living-light-shared-canvas[\s\S]{0,350}zIndex: '2'/);
  assert.match(engineSource, /living-light-orbital-canvas[\s\S]{0,350}zIndex: '1'/);
  assert.match(css, /#apps\{position:relative;z-index:3\}/);
  assert.match(css, /#apps \.scene \.identity\{z-index:3\}/);
});

check('Dreamer controls and checkboxes have explicit theme, state, and keyboard styling', () => {
  assert.match(css, /\.settings-launcher-meta button/);
  assert.match(css, /input\[type="checkbox"\]\{appearance:none/);
  assert.match(css, /input\[type="checkbox"\]:focus-visible/);
  assert.match(css, /:indeterminate/);
});

check('Add another dream exposes pointer-positioned violet potential without playing a card birth', () => {
  assert.match(reorderSource, /--potential-x/);
  assert.match(reorderSource, /--potential-y/);
  assert.match(css, /#apps #add-another\.potential-active::before/);
  assert.match(css, /#apps #add-another::before/);
});

console.log(JSON.stringify({ passed: checks.length, checks }, null, 2));
