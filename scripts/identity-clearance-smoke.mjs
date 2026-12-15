import assert from 'node:assert/strict';
import { installIdentityClearance } from '../src/identity-clearance.js';
import { LaunchGpu } from '../src/launch-states.js';

class Observer {
  static all = [];
  constructor(callback) { this.callback = callback; this.nodes = new Set(); Observer.all.push(this); }
  observe(node) { this.nodes.add(node); }
  unobserve(node) { this.nodes.delete(node); }
  disconnect() { this.nodes.clear(); }
}
class ResizeObserverMock extends Observer {}
class MutationObserverMock extends Observer {}
class Element {
  constructor(name = '') { this.name = name; this.children = []; this.attributes = {}; this.style = {}; this.dataset = {}; this.classList = { contains: value => value === this.name }; }
  setAttribute(key, value) { this.attributes[key] = String(value); }
  append(...nodes) { for (const node of nodes) node.parentElement = this; this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; for (const node of nodes) node.parentElement = this; }
  addEventListener() {}
  removeEventListener() {}
  remove() { this.removed = true; this.parentElement?.replaceChildren(...this.parentElement.children.filter(node => node !== this)); }
  closest(selector) { return selector === '.app-card' ? this.appCard : selector.startsWith('.scene') ? this.scene : null; }
}
const nextFrame = callback => setTimeout(callback, 0);
const settle = () => new Promise(resolve => setTimeout(resolve, 15));

function makeScene({ form, name, tagline, logoSize = [29, 29], logoNatural = null, theme = 'dark', left = 0 }) {
  const position = { left };
  const rect = () => ({ left: position.left, top: 60, width: 280, height: 390, right: position.left + 280, bottom: 450 });
  const scene = new Element('scene');
  const surfaceClass = ({ '01': 'contour-canvas', '02': 'signal-canvas', '15': 'orbital-canvas' })[form] || 'field-canvas';
  scene.dataset = { face: 'front', dreamerForm: form, theme, card: ({ '01': 'contour', '02': 'signal', '15': 'orbital' })[form] || 'field' };
  const surface = new Element('canvas');
  surface.name = surfaceClass;
  surface.getBoundingClientRect = rect;
  surface.closest = () => scene;
  const appCard = new Element('app-card'); appCard.dataset.appId = `${form}-${name}`; scene.appCard = appCard;
  const identity = new Element('identity');
  const logo = new Element('mark'), title = new Element('name'), kind = new Element('kind');
  if (logoNatural) { logo.tagName = 'IMG'; logo.complete = true; [logo.naturalWidth, logo.naturalHeight] = logoNatural; }
  identity.scene = scene; logo.scene = title.scene = kind.scene = scene;
  logo.parentElement = title.parentElement = kind.parentElement = identity;
  logo.getBoundingClientRect = () => logoSize[0] && logoSize[1]
    ? ({ left: position.left + (280 - logoSize[0]) / 2, top: 175, width: logoSize[0], height: logoSize[1], right: position.left + (280 + logoSize[0]) / 2, bottom: 175 + logoSize[1] })
    : ({ left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 });
  title.getBoundingClientRect = () => {
    const width = Math.min(252, Math.max(16, name.length * 9));
    const height = name.length > 24 ? 54 : 31;
    return { left: position.left + 140 - width / 2, top: 214, width, height, right: position.left + 140 + width / 2, bottom: 214 + height };
  };
  kind.getBoundingClientRect = () => {
    const width = Math.min(252, Math.max(16, tagline.length * 6));
    const height = tagline.length > 38 ? 32 : 15;
    return tagline ? { left: position.left + 140 - width / 2, top: 250, width, height, right: position.left + 140 + width / 2, bottom: 250 + height }
      : { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 };
  };
  identity.querySelector = selector => selector.includes('.mark') ? logo : selector.includes('.name') ? title : selector.includes('.kind') ? kind : null;
  identity.querySelectorAll = () => [logo, title, kind];
  scene.querySelector = selector => selector.includes('.identity') ? identity : null;
  scene.querySelectorAll = selector => selector.includes('canvas') ? [surface] : selector.includes('.mark') ? [logo, title, kind] : [];
  scene.getBoundingClientRect = rect;
  return { scene, surface, identity, logo, title, kind, rect, position };
}

const forms = ['01', '02', '15', '16', '17', '18'];
const cases = [
  { name: 'Luma', tagline: 'Short', logoSize: [29, 29] },
  { name: 'Audio Filter', tagline: 'Index a folder of sound', logoSize: [36, 24], logoNatural: [120, 20] },
  { name: 'An Impossibly Long Dream Application', tagline: '', logoSize: [18, 34] },
];
const entries = [];
let x = 40;
for (const theme of ['dark', 'light']) for (const form of forms) for (const identity of cases) {
  entries.push(makeScene({ form, ...identity, theme, left: x }));
  x += 300;
}
const appRoot = new Element('apps');
appRoot.closest = () => ({ addEventListener() {}, removeEventListener() {} });
appRoot.querySelectorAll = selector => selector.includes('.scene[') ? entries.map(entry => entry.scene) : [];
const body = new Element('body');
globalThis.document = { createElementNS: (_ns, name) => new Element(name), body, fonts: { ready: Promise.resolve(), addEventListener() {}, removeEventListener() {} } };
globalThis.window = { dreamer: { development: false }, innerWidth: 1000, addEventListener() {}, removeEventListener() {} };
globalThis.location = { search: '?identityClearanceDebug=1' };
globalThis.getComputedStyle = () => ({ display: 'block', visibility: 'visible', objectFit: 'contain' });
globalThis.ResizeObserver = ResizeObserverMock; globalThis.MutationObserver = MutationObserverMock;
globalThis.requestAnimationFrame = nextFrame; globalThis.cancelAnimationFrame = clearTimeout;
let wakes = 0;
const clearance = installIdentityClearance({ canvasLayer: {}, wake() { wakes++; } }, appRoot);
await settle();

for (const entry of entries) {
  const shapes = entry.surface.__dreamerIdentityClearance.shapes;
  assert.equal(shapes.length, entry.kind.name ? (entry.kind.getBoundingClientRect().width ? 3 : 2) : 3, 'each rendered logo, name and nonempty tagline adds one independent shape');
  assert.equal(entry.surface.__dreamerIdentityClearance.size[0], 280, 'per-card shader cache is sized in measured CSS pixels');
  assert.ok(shapes.every(shape => shape.center.length === 2 && shape.half.length === 2), 'shader receives normalized measured bounds');
}

const sameFormLuma = entries.find(e => e.scene.dataset.dreamerForm === '01' && e.scene.dataset.theme === 'dark' && e.title.getBoundingClientRect().width < 60);
const sameFormMusic = entries.find(e => e.scene.dataset.dreamerForm === '01' && e.scene.dataset.theme === 'dark' && e.title.getBoundingClientRect().width > 100);
assert.ok(sameFormMusic.surface.__dreamerIdentityClearance.shapes[1].half[0] > sameFormLuma.surface.__dreamerIdentityClearance.shapes[1].half[0], 'same form: Audio Filter has a wider name clearance than Luma');
const musicTag = sameFormMusic.surface.__dreamerIdentityClearance.shapes[2];
assert.ok(musicTag.half[0] > sameFormMusic.surface.__dreamerIdentityClearance.shapes[1].half[0], 'tagline width contributes independently when wider than the name');
const noTagline = entries.find(e => e.scene.dataset.dreamerForm === '17' && e.scene.dataset.theme === 'light' && e.kind.getBoundingClientRect().width === 0);
assert.equal(noTagline.surface.__dreamerIdentityClearance.shapes.length, 2, 'empty tagline reserves no clearance');
const logo = entries.find(e => e.scene.dataset.dreamerForm === '02' && e.scene.dataset.theme === 'dark' && e.logo.getBoundingClientRect().width > 30).surface.__dreamerIdentityClearance.shapes[0];
const smallLogo = entries.find(e => e.scene.dataset.dreamerForm === '18' && e.scene.dataset.theme === 'dark').surface.__dreamerIdentityClearance.shapes[0];
assert.ok(logo.half[0] > smallLogo.half[0], 'measured logo dimensions independently change its clearance');
const fittedLogo = sameFormMusic.surface.__dreamerIdentityClearance.shapes[0];
assert.equal(Math.round(fittedLogo.half[1] * 2 * 390), 16, 'logo clearance follows the visible fitted image dimensions instead of transparent image-box space');

const firstRevision = sameFormLuma.surface.__dreamerIdentityClearance.revision;
const siblingRevision = sameFormMusic.surface.__dreamerIdentityClearance.revision;
sameFormLuma.title.textContent = 'An application title changed after mount';
const identityObserver = Observer.all.find(observer => observer instanceof MutationObserverMock && observer.nodes.has(sameFormLuma.identity));
identityObserver.callback([{ target: { nodeType: 3, parentElement: sameFormLuma.title } }]);
await settle();
assert.ok(sameFormLuma.surface.__dreamerIdentityClearance.revision > firstRevision, 'identity mutation recalculates its own cached shapes');
assert.equal(sameFormMusic.surface.__dreamerIdentityClearance.revision, siblingRevision, 'editing one card leaves a sibling cache untouched');
const beforePanelShift = sameFormLuma.surface.__dreamerIdentityClearance.shapes.map(shape => ({ center: [...shape.center], half: [...shape.half] }));
sameFormLuma.position.left += 148;
clearance.refresh(); await settle();
assert.deepEqual(sameFormLuma.surface.__dreamerIdentityClearance.shapes.map(shape => ({ center: [...shape.center], half: [...shape.half] })), beforePanelShift, 'opening a side panel that shifts the card preserves clearance at its local identity position');

const beforeMasks = entries.flatMap(entry => [entry.surface]).every(surface => !('maskImage' in surface.style));
assert.ok(beforeMasks, 'no canvas mask or clearance texture is created');
assert.ok(wakes > 0, 'cache changes wake the shared scheduler');

const gpu = Object.create(LaunchGpu.prototype); gpu.uniforms = new Map(); gpu.colorContext = {};
const writtenUniforms = new Map();
const gl = {
  VERTEX_SHADER: 1, FRAGMENT_SHADER: 2,
  getUniformLocation: (_program, name) => name,
  uniform4f(name, ...values) { writtenUniforms.set(name, values); },
  uniform2f(name, ...values) { writtenUniforms.set(name, values); },
  uniform3f() {}, uniform1f(name, value) { writtenUniforms.set(name, value); }, uniform1i(name, value) { writtenUniforms.set(name, value); },
};
const shader = gpu.shader(gl.FRAGMENT_SHADER, '#version 300 es\nout vec4 outColor;void main(){outColor=vec4(1.);}', gl);
assert.match(shader, /uniform vec4 uIdentity0/);
assert.match(shader, /identityBoxDistance/);
assert.match(shader, /uniform float uIdentityBirthReveal/);
assert.match(shader, /mix\(1\.,smoothstep\(0\.,5\.,distanceToIdentity\),clamp\(uIdentityBirthReveal,0\.,1\.\)\)/);
assert.match(shader, /outColor\*=identityOpacity/);
assert.match(shader, /launchEmission\*=identityOpacity/);
assert.ok(shader.indexOf('outColor*=identityOpacity') > shader.indexOf('outColor.rgb *= 1. + uBirthEcho'), 'light attenuation is applied after light-state effects');
gpu.card(gl, {}, sameFormLuma.surface, [0, 0, 280, 390]);
assert.equal(writtenUniforms.get('uIdentityCount'), 3, 'cached independent logo/name/tagline bounds are passed per card draw');
assert.deepEqual(writtenUniforms.get('uIdentity1'), [...sameFormLuma.surface.__dreamerIdentityClearance.shapes[1].center, ...sameFormLuma.surface.__dreamerIdentityClearance.shapes[1].half]);
assert.equal(writtenUniforms.get('uIdentityBirthReveal'), 1, 'settled cards retain the approved full-strength clearance');
sameFormLuma.surface.__dreamerBirth = { active: true, elapsed: 0, identityReveal: 0 };
gpu.card(gl, {}, sameFormLuma.surface, [0, 0, 280, 390]);
assert.equal(writtenUniforms.get('uIdentityBirthReveal'), 0, 'before identity materialisation the shader receives a neutral mask');
sameFormLuma.surface.__dreamerBirth = { active: true, elapsed: 2, identityReveal: .5 };
gpu.card(gl, {}, sameFormLuma.surface, [0, 0, 280, 390]);
assert.equal(writtenUniforms.get('uIdentityBirthReveal'), .5, 'progressive materialisation attenuates the mask by the existing birth reveal');
sameFormLuma.surface.__dreamerBirth = { active: false, elapsed: 4.4, identityReveal: 1 };
gpu.card(gl, {}, sameFormLuma.surface, [0, 0, 280, 390]);
assert.equal(writtenUniforms.get('uIdentityBirthReveal'), 1, 'completion restores unchanged resting clearance');
const engineSource = await (await import('node:fs/promises')).readFile(new URL('../src/engine.js', import.meta.url), 'utf8');
assert.ok(engineSource.indexOf('this.launchGpu?.finish') < engineSource.indexOf('this.atmosphere.compose'), 'atmosphere remains a separate later composite behind transparent clearance');

clearance.dispose();
assert.ok(entries.every(entry => !entry.surface.__dreamerIdentityClearance && !entry.scene.__frontClearanceRects), 'disposal releases per-card cached bounds');
assert.equal(body.children.length, 0, 'production context keeps the debug overlay disabled even when its query is present');
window.dreamer.development = true;
const debugClearance = installIdentityClearance({ canvasLayer: {}, wake() {} }, appRoot);
await settle();
const overlay = body.children.find(node => node.attributes['data-identity-clearance-debug'] !== undefined);
assert.ok(overlay && overlay.children.length > 0, 'unpackaged development query draws measured boxes and clearance shapes');
debugClearance.dispose();
assert.equal(body.children.length, 0, 'debug overlay is removed when its renderer is disposed');
console.log('Identity clearance smoke: 36 form/theme/content cases and 26 aggregate assertions passed.');
