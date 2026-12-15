import { CardRuntime, clamp } from '../engine.js';
import { CARD_MOTION_CONFIGS } from '../card-configs.js';

const TAU = Math.PI * 2;
const DEFAULTS = CARD_MOTION_CONFIGS;
const FORM = {
  harmonic: { id: '16', title: 'Harmonic Traces', accent: '#e8f4e9' },
  resonance: { id: '17', title: 'Topography', accent: '#f4e9ed' },
  interference: { id: '18', title: 'Interference', accent: '#f1f1de' },
};
const smoothRange = (a, b, value) => { const t = clamp((value - a) / (b - a)); return t * t * (3 - 2 * t); };
const gauss = (value, width) => Math.exp(-((value / width) ** 2));
const rgb = value => { const parts=value.match(/[\da-f]{2}/gi)||[]; return parts.slice(-3).map(part=>parseInt(part,16)); };

function mountForm(scene, form, theme, engine) {
  const variation = scene.__dreamerVariation || [0, 0, 0, 0];
  const config = DEFAULTS[form], colors = theme === 'light'
    ? { base: '#15151a', accent: '#6243dd' }
    : { base: FORM[form].accent, accent: '#a48aff' };
  const { identity } = scene.__parts;
  scene.dataset.card = form;
  const canvas = document.createElement('canvas');
  canvas.className = 'field-canvas';
  scene.querySelector('svg.light').replaceWith(canvas);
  const useGpuField = (!engine.reducedMotion.matches || engine.launchGpu) && engine.ensureSharedGpu() && (form === 'harmonic' ? Boolean(engine.canvasLayer?.harmonicProgram) : Boolean(engine.canvasLayer?.fieldProgram));
  let ctx = engine.canvasContextFor(canvas);
  identity.querySelector('.mark').style.color = theme === 'light' ? '#15151a' : '#e5e5e5';
  identity.querySelector('.name').style.color = theme === 'light' ? '#171717' : '#eee';
  identity.querySelector('.kind').style.color = theme === 'light' ? '#444' : '#b0b0b0';
  const count = 12, accentCount = 8;
  let canvasWidth = 0, canvasHeight = 0, contextLost = false, frameCalls = 0;
  const resize = () => {
    if (!scene.isConnected) return;
    const box = canvas.getBoundingClientRect(), dpr = Math.min(1.5, window.devicePixelRatio || 1);
    if (!box.width || !box.height) return;
    const width = Math.max(1, Math.round(box.width * dpr)), height = Math.max(1, Math.round(box.height * dpr));
    if (width === canvasWidth && height === canvasHeight) return;
    canvasWidth = canvas.width = width; canvasHeight = canvas.height = height;
  };
  const observer = new ResizeObserver(resize);
  observer.observe(scene);
  resize();
  canvas.addEventListener('contextlost', event => { event.preventDefault(); contextLost = true; });
  canvas.addEventListener('contextrestored', () => { ctx = canvas.getContext('2d', { alpha: true, desynchronized: true }); contextLost = false; resize(); });
  const nodes = [];
  if (form === 'resonance' || form === 'interference') {
    for (let j = 0; j <= 58; j++) for (let i = 0; i <= 40; i++) {
      const u = (i / 40 * 2 - 1) * 1.10, v = (j / 58 * 2 - 1) * 1.10;
      const px = 120 + u * 109, py = 168 + v * 157;
      nodes.push({ u, v, px, py, visible: visibility(px, py) });
    }
  }
  const groupCount = count + accentCount;
  const paths = new Array(groupCount);
  const maxPoints = 4800, gridWidth = 41, gridHeight = 59;
  const vertexCount = gridWidth * gridHeight;
  const horizontalCount = (gridHeight) * (gridWidth - 1);
  const edgeCount = horizontalCount + (gridHeight - 1) * gridWidth;
  const segmentLimit = 40 * 58 * 2;
  const cellCount = 40 * 58, bucketCapacity = cellCount * 8;
  const bucketHead = new Int32Array(128), bucketCell = new Int32Array(bucketCapacity), bucketNext = new Int32Array(bucketCapacity);
  const edgeX = new Float32Array(edgeCount), edgeY = new Float32Array(edgeCount);
  const adjacentA = new Int32Array(edgeCount), adjacentB = new Int32Array(edgeCount);
  const segmentA = new Int32Array(segmentLimit), segmentB = new Int32Array(segmentLimit), segmentUsed = new Uint8Array(segmentLimit);
  const rawX = new Float32Array(maxPoints), rawY = new Float32Array(maxPoints), rawW = new Float32Array(maxPoints);
  const pointX = new Float32Array(maxPoints), pointY = new Float32Array(maxPoints), pointLength = new Float32Array(maxPoints);
  const fieldValues = new Float32Array(nodes.length);
  let contourSegmentCount = 0;
  let charge = 0, fire = 0, echo = 0, moving = 0, drawTime = 0, active = false;

  const beginFrame = () => {
    if (!ctx || contextLost || !canvasWidth || !canvasHeight) return false;
    ctx.setTransform(canvasWidth / 288, 0, 0, canvasHeight / 403.2, canvasWidth * 24 / 288, canvasHeight * 33.6 / 403.2);
    ctx.clearRect(-24, -33.6, 288, 403.2);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (let i = 0; i < groupCount; i++) paths[i] = new Path2D();
    frameCalls = 0;
    return true;
  };
  const addContourSegment = (a, b) => {
    const index = contourSegmentCount++;
    segmentA[index] = a; segmentB[index] = b;
    if (adjacentA[a] < 0) adjacentA[a] = index; else adjacentB[a] = index;
    if (adjacentA[b] < 0) adjacentA[b] = index; else adjacentB[b] = index;
  };
  const setEdge = (edge, aIndex, bIndex, va, vb, level) => {
    const A = nodes[aIndex], B = nodes[bIndex], t = (level - va) / (vb - va);
    edgeX[edge] = A.px + (B.px - A.px) * t;
    edgeY[edge] = A.py + (B.py - A.py) * t;
  };
  const add = (ax, ay, bx, by, weight) => {
    if (weight < .035) return;
    const index = clamp(Math.floor(weight * (count - 1) * 1.18), 0, count - 1);
    paths[index].moveTo(ax, ay); paths[index].lineTo(bx, by);
  };
  function transformX(x, y, pointer, scale) { return 120 + (x - 120) * scale * (1 + variation[0] * .025) + variation[2] * 2.2 * Math.sin((y - 168) / 88) + pointer.x * (2 + Math.abs(y - 168) / 65); }
  function transformY(x, y, pointer, scale) { return 168 + (y - 168) * scale * (1 + variation[1] * .025) + variation[3] * 2.4 * Math.sin((x - 120) / 92) + pointer.y * (2 + Math.abs(x - 120) / 52); }
  function renderCurveData(xs, ys, weights, pointCount, seed, pointer, time, motion) {
    if (pointCount < 2) return;
    let length = 0;
    const scale = form === 'resonance' ? 1 : 1 - config.pull * motion.drawStrength * charge + .035 * fire;
    for (let i = 0; i < pointCount; i++) {
      const x = transformX(xs[i], ys[i], pointer, scale), y = transformY(xs[i], ys[i], pointer, scale);
      if (i) length += Math.hypot(x - pointX[i - 1], y - pointY[i - 1]);
      pointX[i] = x; pointY[i] = y; pointLength[i] = length;
    }
    const total = length || 1;
    const travel = Math.pow(clamp(drawTime * motion.lightTravelSpeed / (config.release * motion.releaseDuration + config.settle * motion.reverberation)), .92);
    const delay = .055 * (.5 + .5 * Math.sin(seed * 2.4));
    const head = -.25 + (1.65 + delay) * travel - delay;
    const echoHead = -.48 + 1.85 * travel - delay;
    for (let i = 1; i < pointCount; i++) {
      const ax = pointX[i - 1], ay = pointY[i - 1], bx = pointX[i], by = pointY[i];
      const q = (pointLength[i] + pointLength[i - 1]) * .5 / total;
      const visible = (visibility(ax, ay) + visibility(bx, by)) * .5;
      const idle = .13 * Math.pow(.5 + .5 * Math.cos(q * TAU * 1.8 - time * 1.9 * config.speed + seed * .91), 6);
      const d = q - head, primary = Math.exp(-((d / (d < 0 ? .20 : .075)) ** 2));
      const secondary = Math.exp(-(((q - echoHead) / .12) ** 2));
      const strength = active && drawTime > 0 ? Math.pow(Math.max(0, 1 - travel), .42) * (primary + .52 * secondary * motion.trailPersistence) : 0;
      const gathering = charge * .22 * Math.pow(.5 + .5 * Math.cos(q * TAU - seed * .3), 2);
      const weight = (weights[i - 1] + weights[i]) * .5;
      const lum = clamp((strength + gathering) * config.light * motion.ambientIntensity * motion.activationBrightness, 0, 1);
      if (lum > .045 && visible > .02) {
        const index = count + clamp(Math.floor(lum * visible * 8), 0, accentCount - 1);
        paths[index].moveTo(ax, ay); paths[index].lineTo(bx, by);
      } else add(ax, ay, bx, by, (weight + idle) * visible);
    }
  }
  function trace(xAt, yAt, steps, weightAt, seed, pointer, time, motion) {
    const pointCount = steps + 1;
    for (let k = 0; k < pointCount; k++) {
      const t = k / steps;
      rawX[k] = xAt(t); rawY[k] = yAt(t); rawW[k] = weightAt(t);
    }
    renderCurveData(rawX, rawY, rawW, pointCount, seed, pointer, time, motion);
  }

  function contours(values, interval, offset, weightFn, secondary, pointer, time, motion) {
    let fieldMin = Infinity, fieldMax = -Infinity;
    for (let i = 0; i < values.length; i++) { fieldMin = Math.min(fieldMin, values[i]); fieldMax = Math.max(fieldMax, values[i]); }
    const firstLevel = Math.ceil((fieldMin - offset) / interval), lastLevel = Math.floor((fieldMax - offset) / interval);
    const scale = form === 'resonance' ? 1 : 1 - config.pull * motion.drawStrength * charge + .035 * fire;
    const levelCount = Math.min(bucketHead.length, lastLevel - firstLevel + 1);
    bucketHead.fill(-1, 0, levelCount);
    let entryCount = 0;
    for (let cell = 0; cell < cellCount; cell++) {
      const row = (cell / 40) | 0, col = cell - row * 40, index = row * gridWidth + col;
      const v0 = values[index], v1 = values[index + 1], v2 = values[index + gridWidth + 1], v3 = values[index + gridWidth];
      const low = Math.ceil((Math.min(v0, v1, v2, v3) - offset) / interval);
      const high = Math.floor((Math.max(v0, v1, v2, v3) - offset) / interval);
      for (let level = low; level <= high; level++) {
        const bucket = level - firstLevel;
        if (bucket < 0 || bucket >= levelCount || entryCount >= bucketCapacity) continue;
        bucketCell[entryCount] = cell;
        bucketNext[entryCount] = bucketHead[bucket];
        bucketHead[bucket] = entryCount++;
      }
    }
    for (let levelIndex = 0; levelIndex < levelCount; levelIndex++) {
      const level = firstLevel + levelIndex;
      const z = level * interval + offset;
      adjacentA.fill(-1); adjacentB.fill(-1);
      contourSegmentCount = 0;
      for (let entry = bucketHead[levelIndex]; entry >= 0; entry = bucketNext[entry]) {
        const cell = bucketCell[entry], row = (cell / 40) | 0, col = cell - row * 40;
        const index = row * gridWidth + col, i1 = index + 1, i2 = index + gridWidth + 1, i3 = index + gridWidth;
        const v0 = values[index], v1 = values[i1], v2 = values[i2], v3 = values[i3];
        const cross0 = (v0 < z) !== (v1 < z), cross1 = (v1 < z) !== (v2 < z);
        const cross2 = (v2 < z) !== (v3 < z), cross3 = (v3 < z) !== (v0 < z);
        const hits = (cross0 ? 1 : 0) + (cross1 ? 1 : 0) + (cross2 ? 1 : 0) + (cross3 ? 1 : 0);
        if (hits < 2) continue;
        const e0 = row * 40 + col;
        const e1 = horizontalCount + row * 41 + col + 1;
        const e2 = (row + 1) * 40 + col;
        const e3 = horizontalCount + row * 41 + col;
        if (cross0) setEdge(e0, index, i1, v0, v1, z);
        if (cross1) setEdge(e1, i1, i2, v1, v2, z);
        if (cross2) setEdge(e2, i2, i3, v2, v3, z);
        if (cross3) setEdge(e3, i3, index, v3, v0, z);
        if (hits === 4 && ((v0 + v1 + v2 + v3) * .25 < z) === (v0 < z)) {
          addContourSegment(e0, e1); addContourSegment(e2, e3);
        } else if (hits === 4) {
          addContourSegment(e0, e3); addContourSegment(e1, e2);
        } else if (hits === 2) {
          let first = -1, second = -1;
          if (cross0) first = e0; if (cross1) { if (first < 0) first = e1; else second = e1; }
          if (cross2) { if (first < 0) first = e2; else second = e2; }
          if (cross3) { if (first < 0) first = e3; else second = e3; }
          addContourSegment(first, second);
        }
      }
      segmentUsed.fill(0, 0, contourSegmentCount);
      const emitLine = (startEdge, initialSegment) => {
        let edge = startEdge, segment = initialSegment, pointCount = 0;
        rawX[pointCount] = edgeX[edge]; rawY[pointCount] = edgeY[edge];
        rawW[pointCount] = weightFn(level, (rawX[pointCount] - 120) / 109, (rawY[pointCount] - 168) / 157);
        pointCount++;
        while (segment >= 0 && !segmentUsed[segment]) {
          segmentUsed[segment] = 1;
          const nextEdge = segmentA[segment] === edge ? segmentB[segment] : segmentA[segment];
          rawX[pointCount] = edgeX[nextEdge]; rawY[pointCount] = edgeY[nextEdge];
          rawW[pointCount] = weightFn(level, (rawX[pointCount] - 120) / 109, (rawY[pointCount] - 168) / 157);
          pointCount++;
          edge = nextEdge;
          const a = adjacentA[edge], b = adjacentB[edge];
          segment = a >= 0 && !segmentUsed[a] ? a : b >= 0 && !segmentUsed[b] ? b : -1;
        }
        if (pointCount < 2) return;
        if (!secondary) {
          renderCurveData(rawX, rawY, rawW, pointCount, level, pointer, time, motion);
          return;
        }
        for (let i = 1; i < pointCount; i++) {
          const ax = transformX(rawX[i - 1], rawY[i - 1], pointer, scale), ay = transformY(rawX[i - 1], rawY[i - 1], pointer, scale);
          const bx = transformX(rawX[i], rawY[i], pointer, scale), by = transformY(rawX[i], rawY[i], pointer, scale);
          const visible = (visibility(ax, ay) + visibility(bx, by)) * .5;
          if (rawW[i - 1] * visible > .035) { paths[0].moveTo(ax, ay); paths[0].lineTo(bx, by); }
        }
      };
      for (let edge = 0; edge < edgeCount; edge++) {
        if (adjacentA[edge] >= 0 && adjacentB[edge] < 0 && !segmentUsed[adjacentA[edge]]) emitLine(edge, adjacentA[edge]);
      }
      for (let edge = 0; edge < edgeCount; edge++) {
        const segment = adjacentA[edge] >= 0 && !segmentUsed[adjacentA[edge]] ? adjacentA[edge] : adjacentB[edge] >= 0 && !segmentUsed[adjacentB[edge]] ? adjacentB[edge] : -1;
        if (segment >= 0) emitLine(edge, segment);
      }
    }
  }

  function draw(time, motion, pointer, elapsed, isActive) {
    const palette = { base: rgb(colors.base), accent: motion.accentMode === 'custom' ? rgb(motion.accentColor) : rgb(colors.accent) };
    const gpuSubmitted = useGpuField && (!engine.reducedMotion.matches || engine.launchGpu) && (form === 'harmonic'
      ? engine.submitHarmonicCard(canvas,time,pointer,elapsed,isActive,motion,palette,config)
      : engine.submitFieldCard(canvas, form, time, pointer, elapsed, isActive, motion, palette, config));
    if (gpuSubmitted) {
      frameCalls = 1;
      const duration = config.draw * motion.drawDuration + config.release * motion.releaseDuration + config.settle * motion.reverberation;
      return isActive && elapsed < duration;
    }
    if (!beginFrame()) return false;
    const cfg = {
      draw: config.draw * motion.drawDuration,
      release: config.release * motion.releaseDuration,
      settle: config.settle * motion.reverberation,
      pull: config.pull * motion.drawStrength,
      energy: config.energy * motion.releaseEnergy,
      light: config.light * motion.ambientIntensity,
      speed: config.speed * motion.lightTravelSpeed,
    };
    active = isActive;
    const total = cfg.draw + cfg.release + cfg.settle;
    const progress = active ? clamp(elapsed / total) : 0;
    charge = active && elapsed < cfg.draw ? smoothRange(0, cfg.draw, elapsed) : 0;
    const releaseProgress = (elapsed - cfg.draw) / cfg.release;
    const rest = (elapsed - cfg.draw - cfg.release) / cfg.settle;
    fire = active && releaseProgress >= 0 ? (releaseProgress < 1 ? Math.pow(Math.sin(Math.PI * clamp(releaseProgress + .12)), .65) : 0) : 0;
    echo = active && rest >= 0 ? Math.exp(-rest * 4) * (1 - clamp(rest)) : 0;
    drawTime = active ? Math.max(0, elapsed - cfg.draw) : 0;
    moving = active ? progress : 0;
    const pulse = cfg.energy * (fire + echo * .36 * Math.sin(rest * 12) ** 2);
    if (form === 'harmonic') {
      for (let j = 0; j < 18; j++) {
        const base = 32 + j * (16 + variation[0] * 2.2) + variation[1] * 7 * Math.sin(j * .43), amplitude = (7.5 + 7.5 * (.5 + .5 * Math.sin(j * .9))) * (1 + variation[0] * .20 + variation[3] * .055);
        const travel = clamp(drawTime / (cfg.release + cfg.settle));
        const centre = -.28 + 1.65 * travel - (j - 8.5) * .012;
        const packet = t => active ? Math.exp(-(((t - centre) / .20) ** 2)) * Math.pow(1 - travel, .48) : 0;
        trace(t => 6 + 228 * t, t => {
          const p = packet(t);
          return base + amplitude * Math.sin(t * TAU * (.70 + .08 * Math.cos(j * .34) + variation[1] * .10) + j * (.52 + variation[2] * .14) + time * .22) + 3.5 * (1 + variation[3] * .18) * Math.sin(t * TAU * (1.35 + variation[3] * .18) + j * .28 - time * .18) + p * 19 * cfg.energy * Math.sin((t - centre) * 17 + j * .42) + p * 3 * Math.sin(t * TAU * 2.1 + j * .46 - drawTime * 15);
        }, 220, t => clamp(.15 + .36 * Math.pow(Math.sin(Math.PI * t), .72) * (.45 + .55 * Math.cos(t * 4.5 + j * .55 + time * .12) ** 2) + packet(t) * .24, 0, .65), j, pointer, time, motion);
      }
      for (let j = 0; j < 18; j++) {
        const t = (j * .618) % 1, px = 28 + 184 * t, py = 40 + ((j * 89) % 252) + 1.1 * Math.sin(time * .37 + j);
        add(px, py, px + .45, py, .22 * motion.ambientIntensity);
      }
    } else {
      const values = fieldValues;
      if (form === 'resonance') {
        const G = (u, v, cx, cy, sx, sy) => Math.exp(-(((u - cx) / sx) ** 2 + ((v - cy) / sy) ** 2));
        for (let i = 0; i < nodes.length; i++) {
          const { u, v } = nodes[i], a = time * .18;
          let z = .28 * u - .18 * v;
          z += (.95 - charge * cfg.pull * .7 + fire * .10 * cfg.energy + echo * .035) * G(u, v, -.58 + .028 * Math.sin(a) + variation[0] * .15, -.60 + variation[1] * .13, .78 + variation[2] * .10, .62 + variation[3] * .09);
          z += (.82 - charge * cfg.pull * .5 + fire * .075 * cfg.energy + echo * .025) * G(u, v, .56 + variation[1] * .12, -.26 + .026 * Math.cos(a * .8) + variation[2] * .12, .76 + variation[3] * .09, .58 + variation[0] * .09);
          z += (.98 - charge * cfg.pull * .8 + fire * .12 * cfg.energy + echo * .04) * G(u, v, -.10 + variation[2] * .12, .60 + .03 * Math.sin(a * .7) + variation[0] * .12, .86 + variation[1] * .09, .64 + variation[3] * .09);
          z -= .44 * G(u, v, -.56 + variation[3] * .09, .12 + variation[0] * .09, .58 + variation[2] * .08, .72 + variation[1] * .08);
          z -= .22 * G(u, v, .44 + variation[2] * .08, .54 + variation[1] * .07, .62 + variation[0] * .07, .48 + variation[3] * .07);
          z += .08 * Math.sin(4.2 * u + 1.8 * v + a * .28) * Math.cos(2.3 * v - .2 * u + a * .2);
          values[i] = z;
        }
        const interval = .102 + variation[3] * .006;
        contours(values, interval, .051 + variation[1] * .012, (level, u, v) => .08 + .035 * Math.sin(level * (.7 + variation[0] * .045) + u * 2 + v + time * .22), true, pointer, time, motion);
        contours(values, interval, variation[1] * .012, (level, u, v) => clamp(.18 + .22 * (.5 + .5 * Math.sin(level * (.82 + variation[2] * .05) + v * .9 - u * .45)) + .05 * (level % 4 === 0) + pulse * .09, 0, .52), false, pointer, time, motion);
      } else {
        const angle = -.58 + variation[0] * .18, co = Math.cos(angle), si = Math.sin(angle), aspect = 1.42 + variation[1] * .12;
        const phase = clamp(drawTime / (cfg.release + cfg.settle)), envelope = active ? Math.sin(Math.PI * phase) ** .8 : 0;
        const wave = envelope * cfg.energy * .30, a = time * .22, h = .60 + .025 * Math.sin(a), k = .54 + .04 * Math.cos(a * .8);
        for (let i = 0; i < nodes.length; i++) {
          const { u, v } = nodes[i];
          let X = u * co - v * aspect * si, Y = u * si + v * aspect * co;
          const ox = X, oy = Y;
          X += wave * Math.sin(2.8 * oy - TAU * phase * 1.2) * Math.cos(ox * .8);
          Y += wave * .75 * Math.sin(2.4 * ox + TAU * phase) * Math.cos(oy * .7);
          let z = (1.15 + variation[2] * .16) * X + (.48 + variation[3] * .12) * (Math.hypot(X - h, Y + k, .11) - Math.hypot(X + h, Y - k, .11)) + .13 * Math.sin(Y * (2.1 + variation[1] * .18) + a * .3);
          if (active) {
            const A = -1.9 + 3.8 * moving, B = -A;
            const p = Math.exp(-(((Y - A) / .40) ** 2)), q = Math.exp(-(((Y - B) / .40) ** 2));
            z += envelope * cfg.energy * .09 * (p * Math.sin(X * 4 + moving * 6) - q * Math.sin(X * 4 - moving * 6));
          }
          values[i] = z;
        }
        const interval = .105 + variation[3] * .006, offset = .022 * Math.sin(time * (.30 + variation[2] * .035));
        contours(values, interval, .0525 + offset, (level, u, v) => .075 + .035 * Math.cos(level * (.55 + variation[0] * .04) + v * 2 + time * .24), true, pointer, time, motion);
        contours(values, interval, offset, (level, u, v) => clamp(.24 + .28 * (.5 + .5 * Math.cos(level * (.43 + variation[1] * .04) + v * .8 + time * .15)) + .07 * (level % 5 === 0) + pulse * .08, 0, .65), false, pointer, time, motion);
      }
    }
    for (let i = 0; i < groupCount; i++) {
      if (i < count) {
        ctx.strokeStyle = colors.base;
        ctx.globalAlpha = Math.min(1, (.09 + .88 * Math.pow(i / (count - 1), 1.1)) * motion.ambientIntensity);
        ctx.lineWidth = form === 'harmonic' ? .55 + i * .055 : .8 + i * .065;
      } else {
        const j = i - count;
        ctx.strokeStyle = motion.accentMode === 'custom' ? motion.accentColor : colors.accent;
        ctx.globalAlpha = (j + 1) / accentCount;
        ctx.lineWidth = .55 + j * .10;
      }
      ctx.stroke(paths[i]);
      frameCalls++;
    }
    return active && elapsed < total;
  }
  return {
    canvas,
    get shared2d() { return !useGpuField || engine.reducedMotion.matches; },
    get frameCalls() { return frameCalls; },
    resize,
    update: (time, _dt, motion, pointer, elapsed, active) => draw(time, motion, pointer, elapsed, active),
    renderStatic: (time, motion, pointer) => draw(time, motion, pointer, 0, false),
    dispose: () => observer.disconnect(),
  };
}

function visibility(x, y) {
  const u = (x - 120) / 109, v = (y - 168) / 157;
  const edge = 1 - smoothRange(.92, 1.075, Math.abs(u) ** 7 + Math.abs(v) ** 7);
  // Keep the approved outer silhouette here. The old shared text-shaped hole
  // used fixed coordinates, so its size ignored each card's actual copy.
  return edge;
}

export function mountFieldForm(card, scene, theme, form, index) {
  scene.dataset.instance = String(index);
  scene.__parts = { svg: scene.querySelector('svg.light'), identity: scene.querySelector('.identity') };
  return new CardRuntime(card.engine, scene, FORM[form].title, mountForm(scene, form, theme, card.engine), index);
}

export { FORM, DEFAULTS, visibility };
