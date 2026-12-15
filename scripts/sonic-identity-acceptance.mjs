import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSonicIdentity } from '../desktop/sonic-identity.js';
import { LaunchState } from '../src/launch-states.js';
import { resonanceTimeAtAudioTime } from '../src/resonance-v6.js';
import rendererCueMap from '../src/cue-map.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cueMap = JSON.parse(await fsp.readFile(path.join(root, 'assets/sounds/cue-map.json'), 'utf8'));
const checks = [];
const check = async (name, fn) => { await fn(); checks.push(name); };

await check('renderer cue module exactly mirrors the approved JSON without file fetches', async () => {
  assert.deepEqual(rendererCueMap, cueMap);
  const rendererSource = await fsp.readFile(path.join(root, 'src', 'resonance-v6.js'), 'utf8');
  assert.match(rendererSource, /from '\.\/cue-map\.js'/);
  assert.doesNotMatch(rendererSource, /assets\/sounds\/cue-map\.json|fetch\s*\(/);
});

await check('final WAVs are bundled unchanged at native 48 kHz stereo duration', async () => {
  for (const [name, expectedHash] of Object.entries(cueMap.audioFiles)) {
    const bytes = await fsp.readFile(path.join(root, 'assets/sounds', name));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), expectedHash);
    assert.equal(bytes.readUInt16LE(22), 2, `${name} channel count`);
    assert.equal(bytes.readUInt32LE(24), 48000, `${name} sample rate`);
    assert.equal(bytes.readUInt16LE(34), 16, `${name} bit depth`);
    const duration = bytes.readUInt32LE(40) / bytes.readUInt32LE(28);
    assert.ok(Math.abs(duration - (name === 'dreamer-intro.wav' ? 3.6 : 1.1)) < .002);
  }
});

await check('cue-map interpolation exactly aligns ignition and the three-point resolution', () => {
  assert.equal(resonanceTimeAtAudioTime(cueMap.ignitionSeconds), .96);
  assert.equal(resonanceTimeAtAudioTime(3.12), 2.4);
  assert.equal(resonanceTimeAtAudioTime(cueMap.introDurationSeconds), 2.45);
  let previous = -1;
  for (let ms = 0; ms <= 3600; ms++) {
    const value = resonanceTimeAtAudioTime(ms / 1000);
    assert.ok(value >= previous, `non-monotone cue at ${ms} ms`);
    previous = value;
  }
  for (const [audioTime, v6Time] of cueMap.audioToV6Seconds) assert.ok(Math.abs(resonanceTimeAtAudioTime(audioTime) - v6Time) < 1e-9);
});

await check('sound preferences mute, independently toggle and preview local cues without speed changes', async () => {
  class FakeAudio {
    constructor(src) { this.src = src; this.currentTime = 0; this.playbackRate = 1; this.volume = 1; this.events = {}; }
    load() {}
    pause() {}
    addEventListener(name, fn) { this.events[name] = fn; }
    play() { return Promise.resolve(); }
  }
  const sonic = createSonicIdentity({ AudioCtor: FakeAudio });
  sonic.setPreferences({ soundMuted: true, soundVolume: 46 });
  assert.equal(sonic.playStartup(), null, 'global mute suppresses the startup cue');
  assert.equal(sonic.playReady(), null, 'global mute suppresses the confirmed-launch cue');
  assert.equal(sonic.previewStartup(), null, 'global mute suppresses previews too');
  sonic.setPreferences({ soundMuted: false });
  sonic.setPreferences({ soundVolume: 0, startupSoundEnabled: true, dreamReadySoundEnabled: true });
  assert.equal(sonic.playStartup(), null, 'zero master volume is silent');
  sonic.setPreferences({ soundVolume: 46, startupSoundEnabled: false, dreamReadySoundEnabled: false });
  assert.equal(sonic.playStartup(), null);
  assert.equal(sonic.playReady(), null);
  const preview = sonic.previewStartup();
  assert.equal(await preview.started, true, 'preview is available when startup playback is toggled off');
  assert.equal(preview.audio.playbackRate, 1);
  assert.ok(Math.abs(preview.audio.volume - .46) < 1e-9);
  preview.audio.currentTime = 1.2;
  assert.equal(preview.elapsed(), 1.2);
  sonic.setPreferences({ soundVolume: 22 });
  assert.ok(Math.abs(preview.audio.volume - .22) < 1e-9);
  preview.release();
  sonic.setPreferences({ dreamReadySoundEnabled: true });
  const ready = sonic.playReady();
  assert.equal(await ready.started, true);
  assert.match(ready.audio.src, /dream-ready\.wav$/);
  ready.release();
  sonic.dispose();
});

await check('concurrent launches are mixed below the master level and playback errors fall back safely', async () => {
  class FakeAudio {
    constructor(src) { this.src = src; this.currentTime = 0; this.playbackRate = 1; this.volume = 1; }
    load() {}
    pause() {}
    addEventListener() {}
    play() { return Promise.resolve(); }
  }
  const mixed = createSonicIdentity({ AudioCtor: FakeAudio });
  mixed.setPreferences({ soundVolume: 60 });
  const one = mixed.playReady(), two = mixed.playReady();
  await Promise.all([one.started, two.started]);
  assert.ok(one.audio.volume < .6 && two.audio.volume < .6);
  one.release(); two.release(); mixed.dispose();
  class FailedAudio extends FakeAudio { play() { return Promise.reject(new Error('blocked')); } }
  let reported = false;
  const failed = createSonicIdentity({ AudioCtor: FailedAudio, onError: () => { reported = true; } });
  const clock = failed.playStartup();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(await clock.started, false);
  assert.equal(reported, true);
  assert.ok(clock.elapsed() >= .01, 'silent monotonic clock proceeds after playback failure');
  clock.release(); failed.dispose();
});

await check('global Sound settings and launch transition deduplication are wired to persistent preferences', async () => {
  const settingsSource = await fsp.readFile(path.join(root, 'desktop/global-settings.js'), 'utf8');
  const appSource = await fsp.readFile(path.join(root, 'desktop/app.js'), 'utf8');
  const packageJson = JSON.parse(await fsp.readFile(path.join(root, 'package.json'), 'utf8'));
  assert.match(settingsSource, /<h2>Sound<\/h2>/);
  assert.match(settingsSource, /toggle\('soundMuted','Mute all sounds'/, 'General settings exposes the global mute switch');
  assert.match(settingsSource, /\["soundMuted","startupSoundEnabled","dreamReadySoundEnabled"\]/, 'mute preview updates immediately');
  assert.match(settingsSource, /data-sound-volume/);
  assert.match(settingsSource, /data-preview-sound="startup"/);
  assert.match(settingsSource, /data-preview-sound="ready"/);
  assert.match(appSource, /globalSettingsController\.ready\.then\(\(\)=>\{const intro=sonicIdentity\.playStartup\(\)/, 'startup cue is invoked once settings are loaded');
  assert.match(appSource, /runtimeReadySoundSessions/);
  assert.match(appSource, /x\.status==='running'&&runtimeOwnership\.get\(x\.id\)==='dreamer'/);
  assert.match(appSource, /sonicIdentity\.playReady\(\)/);
  assert.ok(packageJson.build.files.includes('assets/sounds/**/*'));
  const require = createRequire(import.meta.url);
  const settings = require('../desktop/global-settings.cjs');
  const defaults = await settings.readPreferences(path.join(root, 'fixtures/sonic-identity/no-settings.json'));
  assert.deepEqual([defaults.soundVolume, defaults.soundMuted, defaults.startupSoundEnabled, defaults.dreamReadySoundEnabled], [70, false, true, true]);
  assert.match(await fsp.readFile(path.join(root, 'desktop/main.cjs'), 'utf8'), /autoplayPolicy:\s*'no-user-gesture-required'/, 'startup cue is allowed to play without an interaction');
});

await check('sound preferences save and reload from a disposable profile with range validation', async () => {
  const require = createRequire(import.meta.url), settings = require('../desktop/global-settings.cjs');
  const profile = path.join(root, 'fixtures/sonic-identity/profile-test');
  const file = path.join(profile, 'global-settings.json');
  const saved = await settings.savePreferences(file, { soundVolume: 37, soundMuted: true, startupSoundEnabled: false, dreamReadySoundEnabled: true }, {});
  assert.deepEqual([saved.soundVolume, saved.soundMuted, saved.startupSoundEnabled, saved.dreamReadySoundEnabled], [37, true, false, true]);
  const loaded = await settings.readPreferences(file);
  assert.deepEqual([loaded.soundVolume, loaded.soundMuted, loaded.startupSoundEnabled, loaded.dreamReadySoundEnabled], [37, true, false, true]);
  await assert.rejects(settings.savePreferences(file, { soundVolume: 101 }, {}), /Sound preference is invalid/);
  assert.deepEqual(await settings.readPreferences(file), loaded, 'invalid preferences do not replace the saved state');
});

await check('startup cover suppresses fixed shared card canvases until the library fade begins', async () => {
  const engine = await fsp.readFile(path.join(root, 'src/engine.js'), 'utf8');
  const resonance = await fsp.readFile(path.join(root, 'src/resonance-v6.js'), 'utf8');
  const compactEngine = engine.replace(/\s+/g, ''), compactResonance = resonance.replace(/\s+/g, '');
  assert.match(compactEngine, /resonanceCoveringLibrary/);
  assert.match(compactEngine, /!resonanceCoveringLibrary&&card\.visible/);
  assert.match(compactEngine, /if\(resonanceCoveringLibrary\)\{const\{orbitalGl:gl,orbitalCanvas:canvas\}=this\.canvasLayer;if\(gl&&canvas\)\{gl\.disable\(gl\.SCISSOR_TEST\);gl\.viewport\(0,0,canvas\.width,canvas\.height\);gl\.clearColor\(0,0,0,0\);gl\.clear\(gl\.COLOR_BUFFER_BIT\)/);
  assert.match(compactResonance, /clearGpu\(\);engine\.clearCanvasLayer\?\.\(\)/);
  assert.match(compactEngine, /if\(resonanceCoveringLibrary\)[\s\S]*?this\.resonanceV6\.draw[\s\S]*?\}else\{/);
});

await check('external running cards enter brand lighting and rechecked failures leave stale charging state', async () => {
  const runtime = { scene: { dataset: { card: 'orbital' } }, engine: { clock: 0, reducedMotion: { matches: false }, wake() {} } };
  const launch = new LaunchState(runtime, '#2f78d1');
  assert.equal(launch.set('running'), true, 'a verified external process can transition from idle to running');
  launch.update(0, .1, { ambientSpeed: 1, drawDuration: 1, releaseEnergy: 1, drawStrength: 1, trailPersistence: 1, lightTravelSpeed: 1 });
  assert.ok(launch.colour > 0, 'running state activates the brand-coloured Living Light');
  assert.equal(launch.set('stopping'), true);
  assert.equal(launch.set('idle'), true);
  assert.equal(launch.set('launching'), true);
  assert.equal(launch.set('idle'), true, 'a reliable recheck can end an orphaned startup state');
  assert.equal(launch.set('failed'), true);
  assert.equal(launch.set('idle'), true, 'a verified recheck can clear a failed card');
  assert.equal(launch.set('running'), true, 'a later verified running state restores its light after recheck');
  launch.update(0, .1, { ambientSpeed: 1, drawDuration: 1, releaseEnergy: 1, drawStrength: 1, trailPersistence: 1, lightTravelSpeed: 1 });
  assert.ok(launch.colour > 0, 'the recovered running state ramps back to brand colour');
  assert.equal(launch.set('idle'), true, 'external-cleared/idle status can fade running colour away');
  const appSource = (await fsp.readFile(path.join(root, 'desktop/app.js'), 'utf8')).replace(/\s+/g, '');
  assert.match(appSource, /x\.status==='error'\|\|x\.status==='failed'\?'failed'/);
  assert.match(appSource, /stopping:'stopping',idle:'idle',stopped:'idle'/);
  assert.match(appSource, /syncCardLaunchState\(a\.id,card\.launch\)/, 'remount restores the last verified runtime state');
  assert.match(appSource, /if\(x\.status==='idle'\|\|x\.status==='stopped'\|\|x\.ownership==='external-cleared'\)/);
  assert.match(appSource, /syncCardLaunchState\(x\.id,launch\)/, 'runtime events use the same visual-state reconciliation');
  assert.match(appSource, /if\(launch&&\['launching','failed'\]\.includes\(launch\.state\)\)launch\.set\('idle'\)/);
});

console.log(JSON.stringify({ passed: checks.length, checks }, null, 2));
