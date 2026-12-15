import { CardRuntime, clamp, mod } from '../engine.js';
import { CARD_MOTION_CONFIGS } from '../card-configs.js';

const TAU = Math.PI * 2;
const D = CARD_MOTION_CONFIGS.orbital;
const smooth = value => { const t = clamp(value); return t * t * (3 - 2 * t); };
const signedPower = (value, exponent) => Math.sign(value) * Math.abs(value) ** exponent;

function mountOrbital(scene, theme, engine) {
  scene.dataset.card = 'orbital';
  const svg = scene.querySelector('svg.light');
  const canvas = document.createElement('canvas');
  canvas.className = 'orbital-canvas';
  svg.replaceWith(canvas);
  let ctx = engine.canvasContextFor(canvas);
  const tracks = [];
  const variation = scene.__dreamerVariation || [0, 0, 0, 0];
  for (let j = 0; j < 8; j++) {
    const q = (j - 3.5) / 3.5;
    tracks.push({ group: 'outer', cx: (j - 3.5) * 3.1 + variation[0] * (j - 3.5) * 2.2 + variation[2] * Math.sin(j * .81) * 5, cy: Math.sin(j * 1.7) * 3.2 + variation[1] * Math.cos(j * .73) * 8 + variation[3] * q * 4, rx: (120 + 7 * Math.sin(j * .69 + .4) ** 2) * (1 + variation[2] * .06 + variation[0] * q * .025), ry: (190 - 6 * Math.cos(j * .83)) * (1 + variation[3] * .065 + variation[1] * q * .025), sk: (j - 3.5) * (2.2 + variation[1] * .65) + variation[2] * 5, exp: .39 + variation[0] * .055 + variation[3] * q * .03, dir: j % 2 ? 1 : -1 });
  }
  for (const [angle, tilt, dir, track] of [[-.70, .32, 1, 0], [.68, -.34, -1, 1], [.12, .68, 1, 2]]) tracks.push({ group: 'inner', cx: 0, cy: 0, rx: 120, ry: 188, sk: 0, exp: 1, angle: angle + variation[0] * .16 + variation[2] * (track - 1) * .07, tilt: tilt + variation[1] * .14 + variation[3] * (track - 1) * .055, dir });
  // The larger, near-peer resting footprint makes the original 180-step
  // curves visibly faceted on high-density cards. A denser shared line mesh
  // smooths the silhouette without increasing canvas resolution or creating
  // another rendering surface.
  const samples = 256;
  const pathSamples = tracks.map(track => {
    const values = new Float32Array((samples + 1) * 2);
    for (let k = 0; k <= samples; k++) {
      const angle = k / samples * TAU;
      values[k * 2] = signedPower(Math.cos(angle), track.exp);
      values[k * 2 + 1] = signedPower(Math.sin(angle), track.exp);
    }
    return values;
  });
  const heads = tracks.map((_, j) => mod(.15 + j * .173 + .09 * Math.sin(j * 3.7) + variation[3] * .085 + variation[0] * Math.sin(j * 1.31) * .035));
  const neutral = theme === 'light' ? [15, 15, 18] : [231, 238, 253];
  const violet = theme === 'light' ? [103, 75, 213] : [160, 136, 255];
  let width = 0, height = 0, lost = false, frameCalls = 0;
  const resize = () => {
    if (!scene.isConnected) return;
    const bounds = canvas.getBoundingClientRect(), dpr = Math.min(1.5, window.devicePixelRatio || 1);
    if (!bounds.width || !bounds.height) return;
    const nextWidth = Math.max(1, Math.round(bounds.width * dpr)), nextHeight = Math.max(1, Math.round(bounds.height * dpr));
    if (nextWidth === width && nextHeight === height) return;
    width = canvas.width = nextWidth; height = canvas.height = nextHeight;
    draw(engine.clock, 0, { x: 0, y: 0 }, false, 0, engine.motion);
  };
  const observer = new ResizeObserver(resize);
  observer.observe(scene);
  canvas.addEventListener('contextlost', event => { event.preventDefault(); lost = true; });
  canvas.addEventListener('contextrestored', () => { ctx = canvas.getContext('2d', { alpha: true, desynchronized: true }); lost = false; resize(); engine.wake(); });

  function draw(time, dt, pointer, active, elapsed, motion, birth = null) {
    if (!ctx || lost || width === 0 || height === 0) return;
    if (engine.canvasLayer) engine.beginOrbitalCard(canvas);
    let strokeCount = 0;
    const chargeTime = D.charge * motion.drawDuration;
    const releaseTime = D.release * motion.releaseDuration;
    const coastTime = D.coast * motion.reverberation;
    const life = chargeTime + releaseTime + coastTime + D.stagger;
    const age = active ? elapsed : 100;
    const birthTime = birth?.elapsed || 0, birthActive = Boolean(birth?.active);
    ctx.setTransform(width / 336, 0, 0, height / 470.4, width * 48 / 336, height * 67.2 / 470.4);
    ctx.clearRect(-48, -67.2, 336, 470.4);
    ctx.lineCap = 'round';
    const x = pointer.x, y = pointer.y;
    const accent = motion.accentMode === 'custom' ? motion.accentColor.match(/[\da-f]{2}/gi).map(value => parseInt(value, 16)) : violet;
    for (let j = 0; j < tracks.length; j++) {
      const track = tracks[j];
      const birthAge = birthTime - j * .10;
      const birthBuild = birthActive ? smooth(birthAge / 1.6) : 1;
      const birthEnergy = birthActive ? Math.exp(-(((birthAge - 1.65) / .58) ** 2)) * 1.1 + Math.exp(-(((birthAge - 2.6) / .30) ** 2)) * .6 : 0;
      const delay = D.stagger * (.5 + .5 * Math.sin(j * 2.4));
      const t = age - delay, charge = smooth(t / chargeTime);
      const u = (t - chargeTime) / releaseTime, coast = (t - chargeTime - releaseTime) / coastTime;
      const charging = t >= 0 && u < 0 ? charge : 0;
      const releaseEnergy = u < 0 ? 0 : u < 1 ? Math.exp(-u * .32) : Math.exp(-Math.max(0, coast) * 4.8) * (1 - smooth(coast));
      const fire = releaseEnergy, energy = Math.max(charging * .48 + fire, birthEnergy);
      // The resting orbital composition was wider and taller than the other
      // forms. Scale only its drawn paths around their own centre; identity,
      // card bounds and pointer response stay at the original size. The
      // temporary release/birth lift can still exceed the resting footprint.
      // The orbital canvas intentionally overdraws the face by 20% on every
      // edge to leave room for release motion. Keep the resting paths close
      // to the other families' visible footprint while preserving room for
      // release and birth expansion.
      const footprint = .80 + .20 * clamp(fire + birthEnergy);
      const trackWeight = track.group === 'outer' ? 1 : .62;
      const speed = 1 + D.acceleration * motion.lightTravelSpeed * trackWeight * (charging * .72 + fire * 3.8);
      heads[j] = mod(heads[j] + dt * track.dir * (.052 + .004 * (j % 4)) * speed);
      const birthDistance = 1.05 * smooth(birthAge / 1.6) + 2.6 * smooth((birthAge - .45) / 2.15);
      const head = birthActive ? mod(.15 + j * .173 + .09 * Math.sin(j * 3.7) + track.dir * (birthDistance + (.052 + .004 * (j % 4)) * birthTime)) : heads[j], sk = track.sk + 2.6 * Math.sin(time * .38 + j * .83);
      const drift = (track.group === 'outer' ? .036 : .02) * Math.sin(time * .36 + j * .74);
      const shapeWeight = track.group === 'outer' ? 1 : .42;
      const contraction = u < 0 ? D.pull * shapeWeight * charging : D.pull * shapeWeight * (1 - smooth(u * 1.55));
      const spring = u >= 0 ? D.overshoot * shapeWeight * Math.sin(Math.PI * clamp(u)) * Math.exp(-Math.max(0, u - 1) * 5) : 0;
      const scale = (1 - contraction + spring) * (birthActive ? .08 + .92 * birthBuild + .12 * Math.exp(-(((birthAge - 1.65) / .34) ** 2)) : 1);
      const trackSamples = pathSamples[j];
      const angle = track.group === 'inner' ? track.angle + .075 * Math.sin(time * .31 + j) : 0;
      const tilt = track.group === 'inner' ? track.tilt + .09 * Math.sin(time * .27 + j * 1.3) : 0;
      const cosA = Math.cos(angle), sinA = Math.sin(angle), cosT = Math.cos(tilt), sinT = Math.sin(tilt);
      let previousX = 0, previousY = 0, previousZ = 0;
      for (let k = 0; k <= samples; k++) {
        const c = trackSamples[k * 2], s = trackSamples[k * 2 + 1];
        let px, py, z = 0;
        if (track.group === 'inner') {
          const X = 91 * (c * cosA * cosT + s * sinA);
          const Y = 148 * (-c * sinA * cosT + s * cosA);
          z = 67 * c * sinT;
          const perspective = 440 / (440 - z * scale);
          px = 120 + X * scale * perspective * footprint + x * D.hover * motion.hoverResponse * 3;
          py = 168 + Y * scale * perspective * footprint + y * D.hover * motion.hoverResponse * 3;
        } else {
          px = 120 + (track.cx + track.rx * c + sk * s) * scale * footprint + x * D.hover * motion.hoverResponse * 3;
          py = 168 + (track.cy + track.ry * s + track.rx * c * drift) * scale * footprint + y * D.hover * motion.hoverResponse * 3;
        }
        if (k > 0) {
          const f = (k - .5) / samples;
          const distance = Math.min(Math.abs(f - head), 1 - Math.abs(f - head));
          const tail = mod((head - f) * track.dir);
          const glow = Math.exp(-distance * 16);
          const exposure = Math.exp(-tail / (.013 + .24 * D.trail * motion.trailPersistence * energy));
          const midZ = (previousZ + z) * .5;
          const depth = track.group === 'inner' ? .72 + .28 * smooth((midZ + 67) / 134) : 1;
          const base = (track.group === 'outer' ? .30 : .24) + .19 * (.5 + .5 * Math.cos(f * TAU * 1.8 + j * .82));
          const birthTrace = birthActive ? smooth((birthAge / 2.9 - f + .04) / .07) : 1;
          const bright = clamp((base * (1 - .2 * charging) + (.68 + .12 * (track.group === 'outer' ? 1 : 0)) * glow + energy * 1.85 * exposure) * depth * motion.ambientIntensity * motion.activationBrightness * birthTrace * (birthActive ? smooth(birthAge / .3) : 1));
          const tintMix = clamp(Math.max(energy * exposure * D.colour * (track.group === 'outer' ? 1.7 : 1.28) * motion.releaseEnergy, birthEnergy * exposure * .82));
          const r = Math.round(neutral[0] + (accent[0] - neutral[0]) * tintMix);
          const g = Math.round(neutral[1] + (accent[1] - neutral[1]) * tintMix);
          const b = Math.round(neutral[2] + (accent[2] - neutral[2]) * tintMix);
          if (bright > .025) {
            const aberration = energy * exposure * D.aberration * .28 * motion.chromaticAberration;
            if (aberration > .08) {
              if (!engine.orbitalSegment(canvas, previousX + aberration, previousY, px + aberration, py, .65, 120, 100, 255, bright * .12)) {
                ctx.strokeStyle = `rgba(120,100,255,${bright * .12})`; ctx.lineWidth = .65;
                ctx.beginPath(); ctx.moveTo(previousX + aberration, previousY); ctx.lineTo(px + aberration, py); ctx.stroke();
              }
              strokeCount++;
            }
            const lineWidth = .63 + .55 * glow + .85 * energy * exposure;
            if (!engine.orbitalSegment(canvas, previousX, previousY, px, py, lineWidth, r, g, b, bright)) {
              ctx.strokeStyle = `rgba(${r},${g},${b},${bright})`; ctx.lineWidth = lineWidth;
              ctx.beginPath(); ctx.moveTo(previousX, previousY); ctx.lineTo(px, py); ctx.stroke();
            }
            strokeCount++;
          }
        }
        previousX = px; previousY = py; previousZ = z;
      }
    }
    frameCalls = strokeCount;
  }

  const renderer = {
    canvas,
    get shared2d() { return !engine.canvasLayer?.orbitalGl; },
    get frameCalls() { return frameCalls; },
    resize,
    update: (time, dt, motion, pointer, elapsed, active, birth) => { draw(time, dt, pointer, active, elapsed, motion, birth); return active && elapsed < D.charge * motion.drawDuration + D.release * motion.releaseDuration + D.coast * motion.reverberation + D.stagger; },
    renderStatic: (time, motion, pointer) => draw(time, 0, pointer, false, 0, motion),
    dispose: () => observer.disconnect(),
  };
  identityStyle(scene, theme);
  return renderer;
}

function identityStyle(scene, theme) {
  scene.querySelector('.identity').style.color = theme === 'light' ? '#111' : '#eee';
}

export function mountOrbitalCard(card, scene, theme, index) {
  scene.dataset.instance = String(index);
  scene.__parts = { svg: scene.querySelector('svg.light'), identity: scene.querySelector('.identity') };
  return new CardRuntime(card.engine, scene, '15 Orbital Paths', mountOrbital(scene, theme, card.engine), index);
}
