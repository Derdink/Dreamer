import assert from 'node:assert/strict';
import { makeNodes } from '../src/cards/signal-lattice.js';
import { visibility } from '../src/cards/field-forms.js';
import fs from 'node:fs/promises';

const lattice=makeNodes();
assert.ok(lattice.some(node=>Math.abs(node.u)<.001&&Math.abs(node.v-1/22)<.001),'Signal Lattice keeps geometry inside the former default tagline hole');
assert.ok(visibility(120,134)>.95,'field-form geometry reaches the former logo region');
assert.ok(visibility(120,169)>.95,'field-form geometry reaches the former name region');
assert.ok(visibility(120,193)>.95,'field-form geometry reaches the former tagline region');
const launchShader=await fs.readFile(new URL('../src/launch-states.js',import.meta.url),'utf8');
assert.ok(!launchShader.includes('vec2(120.,134.)'),'launch overlay no longer applies a fixed front identity clearance');
assert.match(launchShader,/identityBoxDistance/,'launch overlay computes soft shape distances for measured identity parts');
assert.match(launchShader,/outColor\*=identityOpacity/,'front identity attenuates Living Light pixels rather than painting a background');
assert.match(launchShader,/launchEmission\*=identityOpacity/,'launch glow respects each measured front identity');
assert.ok(!launchShader.includes('uIdentityClearanceMask'),'clearance does not allocate or sample a mask texture');
console.log('Form clearance smoke: 8 assertions passed.');
