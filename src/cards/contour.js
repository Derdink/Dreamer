import { CardRuntime, clamp } from '../engine.js';
import { CARD_MOTION_CONFIGS } from '../card-configs.js';

const COUNT = 24;
const POINTS = 200;
const TAU = Math.PI * 2;
const PALETTE = {
  dark: { core: '#f4f0e9', text: '#f4f4f6', sub: '#cfcfd6', halo: '#ffffff', violet: '#8f79ff' },
  light: { core: '#18191d', text: '#16171a', sub: '#595a61', halo: '#121316', violet: '#725eff' },
};
const rgb = value => (value.match(/[\da-f]{2}/gi) || []).slice(-3).map(part => parseInt(part, 16));

function createContour(root, theme, engine) {
  const variation = root.__dreamerVariation || [0, 0, 0, 0];
  const colors = PALETTE[theme];
  root.dataset.card = 'contour';
  const { canvas, identity } = root.__parts;
  identity.querySelector('.mark').style.color = colors.text;
  identity.querySelector('.name').style.color = colors.text;
  identity.querySelector('.kind').style.color = colors.sub;
  let ctx = engine.canvasContextFor(canvas);
  const sharedGlow = Boolean(engine.canvasLayer);
  const haloCtx = engine.canvasContextFor(canvas, sharedGlow ? 'glow' : 'main');
  let gpuContour = false;
  try {
    if ((!engine.reducedMotion.matches || engine.launchGpu) && engine.ensureSharedGpu()) {
      engine.createContourProgram();
      gpuContour = Boolean(engine.canvasLayer?.contourProgram);
    }
  } catch (error) {
    console.warn('Living Light contour GPU setup failed; using shared 2D fallback', error);
  }
  let canvasWidth = 0, canvasHeight = 0, frameCalls = 0;
  const resize = () => {
    if (!root.isConnected) return;
    const bounds = canvas.getBoundingClientRect(), dpr = Math.min(1.5, window.devicePixelRatio || 1);
    if (!bounds.width || !bounds.height) return;
    const width = Math.max(1, Math.round(bounds.width * dpr)), height = Math.max(1, Math.round(bounds.height * dpr));
    if (width === canvasWidth && height === canvasHeight) return;
    canvasWidth = canvas.width = width; canvasHeight = canvas.height = height;
  };
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(root);

  const points = Array.from({ length: COUNT }, (_, i) => {
    const q = i / (COUNT - 1), band = Math.sin(Math.PI * q);
    const ra = 112 - 28 * Math.pow(q, 1.14) + variation[0] * 7 * band, rb = 158 - 31 * Math.pow(q, 1.14) + variation[1] * 8 * band;
    const cx = new Float32Array(POINTS + 1), sy = new Float32Array(POINTS + 1), fold = new Float32Array(POINTS + 1), driftASin = new Float32Array(POINTS + 1), driftACos = new Float32Array(POINTS + 1), driftBSin = new Float32Array(POINTS + 1), driftBCos = new Float32Array(POINTS + 1), waveSin = new Float32Array(POINTS + 1), waveCos = new Float32Array(POINTS + 1), bendX = new Float32Array(POINTS + 1), bendY = new Float32Array(POINTS + 1);
    for (let k = 0; k <= POINTS; k++) {
      const t = k / POINTS * TAU, c = Math.cos(t), sn = Math.sin(t);
      const r = 1 / Math.pow(Math.abs(c) ** 5.5 + Math.abs(sn) ** 5.5, 1 / 5.5);
      const twist = t + (.12 + variation[2] * .045) * band * Math.sin(t * (2 + variation[3] * .22) + .75 + q * (2.1 + variation[3] * .42));
      cx[k] = r * Math.cos(twist); sy[k] = r * Math.sin(twist);
      fold[k] = band * ((7 + variation[0] * 2.3) * Math.sin(t * (3 + variation[2] * .30) + .65 + q * (3.5 + variation[1] * .38)) + (3.2 + variation[3] * 1.35) * Math.sin(t * (5 + variation[3] * .28) - q * (2.8 + variation[2] * .32)));
      const driftA = t * 3 + q * 3.5, driftB = t * 5 - q * 2.8, waveTerm = t * 3 + q * 5;
      driftASin[k] = Math.sin(driftA); driftACos[k] = Math.cos(driftA);
      driftBSin[k] = Math.sin(driftB); driftBCos[k] = Math.cos(driftB);
      waveSin[k] = Math.sin(waveTerm); waveCos[k] = Math.cos(waveTerm);
      bendX[k] = 4 + 7 * band * Math.sin(t + .5); bendY[k] = 4 + 7 * band * Math.cos(t - .4);
    }
    return { q, band, ra, rb, cx, sy, fold, driftASin, driftACos, driftBSin, driftBCos, waveSin, waveCos, bendX, bendY, base: .18 + .69 * Math.pow(Math.sin(Math.PI * (i + 1) / (COUNT + 2)), 1.2), width: .48 + .42 * Math.sin(Math.PI * (i + 1) / (COUNT + 1)) };
  });
  const framePaths = new Array(COUNT);
  const aberrations = new Float32Array(COUNT);
  let frameMotion = engine.motion;

  function draw(time, pointer, elapsed, active, motion) {
    if (!ctx || !canvasWidth || !canvasHeight) return false;
    if (gpuContour && engine.submitContourCard(canvas, time, pointer, elapsed, active, motion, {
      core: rgb(colors.core), violet: rgb(colors.violet), accent: rgb(motion.accentMode === 'custom' ? motion.accentColor : colors.violet),
    }, theme)) return active && elapsed < CARD_MOTION_CONFIGS.contour.duration * motion.drawDuration * motion.releaseDuration;
    ctx.setTransform(canvasWidth / 288, 0, 0, canvasHeight / 403.2, canvasWidth * 24 / 288, canvasHeight * 33.6 / 403.2);
    if (sharedGlow) haloCtx.setTransform(canvasWidth / 288, 0, 0, canvasHeight / 403.2, canvasWidth * 24 / 288, canvasHeight * 33.6 / 403.2);
    ctx.clearRect(-24, -33.6, 288, 403.2);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.filter = 'none';
    const duration = CARD_MOTION_CONFIGS.contour.duration * motion.drawDuration * motion.releaseDuration;
    const t = active ? clamp(elapsed / duration) : 1;
    const pulse = active ? Math.pow(Math.sin(Math.PI * t), 1.36) * motion.activationBrightness : 0;
    const phase = active ? t * 4 * motion.lightTravelSpeed : 0;
    const hoverX = pointer.x * 1.26 * motion.hoverResponse;
    const hoverY = pointer.y * 1.26 * motion.hoverResponse;
    const haloGain = CARD_MOTION_CONFIGS.contour.haloGain * motion.trailPersistence;
    const aberration = CARD_MOTION_CONFIGS.contour.aberration * motion.chromaticAberration;
    frameMotion = motion;
    const driftAOffset = time * .72, driftBOffset = time * .48, waveOffset = phase * 3;
    const sinA = Math.sin(driftAOffset), cosA = Math.cos(driftAOffset), sinB = Math.sin(driftBOffset), cosB = Math.cos(driftBOffset), sinWave = Math.sin(waveOffset), cosWave = Math.cos(waveOffset);
    frameCalls = 0;
    let pathIndex = 0;
    for (const p of points) {
      const currentIndex = pathIndex++;
      const path = new Path2D();
      for (let k = 0; k <= POINTS; k++) {
        const drift = p.band * (1.8 * (p.driftASin[k] * cosA - p.driftACos[k] * sinA) + .85 * (p.driftBSin[k] * cosB + p.driftBCos[k] * sinB));
        const wave = drift * (1 - .65 * pulse) + pulse * 1.2 * (12 + p.q * 21) * (.55 + .45 * (p.waveSin[k] * cosWave - p.waveCos[k] * sinWave));
        const px = 120 + (p.ra + p.fold[k] + wave) * p.cx[k] + hoverX * p.bendX[k];
        const py = 168 + (p.rb + p.fold[k] * 1.1 + wave) * p.sy[k] + hoverY * p.bendY[k];
        if (k) path.lineTo(px, py); else path.moveTo(px, py);
      }
      path.closePath();
      framePaths[currentIndex] = path;
      const glow = Math.max(0, pulse * (.18 + .42 * (1 - p.q)) * haloGain);
      const violetMix = pulse * (p.q < .55 ? 1 : 0) * .95;

      ctx.filter = 'none';
      ctx.strokeStyle = violetMix > .18 ? (motion.accentMode === 'custom' ? motion.accentColor : colors.violet) : colors.core;
      ctx.globalAlpha = clamp((p.base + glow * .22) * motion.ambientIntensity, 0, .98);
      ctx.lineWidth = p.width;
      ctx.stroke(path); frameCalls++;

      if (root.dataset.benchDisableHalo !== 'true') {
        const glowContext = sharedGlow ? haloCtx : ctx;
        if (sharedGlow) engine.canvasLayer.glowDirty = true;
        glowContext.filter = sharedGlow || root.dataset.benchDisableHaloBlur === 'true' ? 'none' : 'blur(1px)';
        glowContext.strokeStyle = colors.halo;
        glowContext.globalAlpha = clamp(((theme === 'dark' ? .10 : .055) + p.base * .05 + glow * .19) * motion.ambientIntensity, 0, .42);
        glowContext.lineWidth = p.width * 2.1;
        glowContext.stroke(path); frameCalls++;
      }
      aberrations[currentIndex] = clamp(aberration * pulse * (.35 + .65 * (1 - p.q)), 0, 1.2);
    }
    if (!sharedGlow) drawFringes();
    ctx.globalAlpha = 1; ctx.filter = 'none';
    return active && elapsed < duration;
  }

  function drawFringes() {
    ctx.setTransform(canvasWidth / 288, 0, 0, canvasHeight / 403.2, canvasWidth * 24 / 288, canvasHeight * 33.6 / 403.2);
    for (let i = 0; i < points.length; i++) {
      const p = points[i], path = framePaths[i], ab = aberrations[i];
      if (!ab || !path) continue;
      ctx.save(); ctx.translate(ab * .7, 0);
      ctx.strokeStyle = `rgba(255,92,156,${(ab * .12).toFixed(3)})`; ctx.lineWidth = p.width * .65; ctx.stroke(path); frameCalls++; ctx.restore();
      ctx.save(); ctx.translate(-ab * .6, 0);
      ctx.strokeStyle = `rgba(72,160,255,${(ab * .10).toFixed(3)})`; ctx.lineWidth = p.width * .65; ctx.stroke(path); frameCalls++; ctx.restore();
    }
  }

  return {
    get frameCalls() { return frameCalls; },
    shared2d: true,
    shared2DGlow: sharedGlow,
    resize,
    update: (time, _dt, motion, pointer, elapsed, active) => draw(time, pointer, elapsed, active, motion),
    renderStatic: (time, motion, pointer) => draw(time, pointer, 0, false, motion),
    canvas,
    glowCanvas: sharedGlow ? canvas : null,
    afterGlow: sharedGlow ? drawFringes : null,
    dispose: () => { resizeObserver.disconnect(); if (!canvas.__dreamerSharedCanvas) canvas.width = canvas.height = 0; ctx = null; },
  };
}

export function mountContour(card, scene, theme, index) {
  scene.dataset.instance = String(index);
  scene.__parts = { svg: scene.querySelector('svg.light'), identity: scene.querySelector('.identity') };
  const canvas = document.createElement('canvas');
  canvas.className = 'light contour-canvas';
  scene.__parts.svg.replaceWith(canvas);
  scene.__parts.canvas = canvas;
  scene.__parts.svg = null;
  const renderer = createContour(scene, theme, card.engine);
  return new CardRuntime(card.engine, scene, '01 Contour Field', renderer, index);
}
