import { RenderEngine, makeCardMarkup, dreamIdentityVariation } from './engine.js';
import { mountContour } from './cards/contour.js';
import { mountSignal } from './cards/signal-lattice.js';
import { mountOrbitalCard } from './cards/orbital.js';
import { mountFieldForm } from './cards/field-forms.js';

export { CardRuntime, RenderEngine, MOTION_DEFAULTS, makeCardMarkup } from './engine.js';
export { mountContour } from './cards/contour.js';
export { mountSignal } from './cards/signal-lattice.js';
export { mountOrbitalCard } from './cards/orbital.js';
export { mountFieldForm, FORM, DEFAULTS } from './cards/field-forms.js';
export { CARD_MOTION_VERSION, CARD_MOTION_CONFIGS } from './card-configs.js';

const forms = new Map([
  ['01', (engine, scene, theme, index) => mountContour({ engine }, scene, theme, index)],
  ['02', (engine, scene, theme, index) => mountSignal({ engine }, scene, theme, index)],
  ['15', (engine, scene, theme, index) => mountOrbitalCard({ engine }, scene, theme, index)],
  ['16', (engine, scene, theme, index) => mountFieldForm({ engine }, scene, theme, 'harmonic', index)],
  ['17', (engine, scene, theme, index) => mountFieldForm({ engine }, scene, theme, 'resonance', index)],
  ['18', (engine, scene, theme, index) => mountFieldForm({ engine }, scene, theme, 'interference', index)],
]);

export function mountLivingLight({ engine, scene, form, theme = 'dark', index = 0, dreamId = '' }) {
  const mount = forms.get(String(form));
  if (!mount) throw new RangeError(`Unknown Living Light form: ${form}`);
  if (!engine || !scene) throw new TypeError('mountLivingLight requires an engine and a scene element.');
  if (theme !== 'dark' && theme !== 'light') throw new RangeError(`Unknown Living Light theme: ${theme}`);
  if (dreamId) scene.dataset.dreamId = String(dreamId);
  const identity = scene.dataset.dreamId || `${form}:preview:${index}`;
  scene.__dreamerVariation = dreamIdentityVariation(identity).shape;
  makeCardMarkup(scene, { theme });
  return mount(engine, scene, theme, index);
}

export function createLivingLightEngine(options) {
  return new RenderEngine(options);
}

export { MOTION_DEFAULTS as DEFAULT_MOTION } from './engine.js';
