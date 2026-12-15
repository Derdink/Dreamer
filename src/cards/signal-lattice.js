import { CardRuntime, clamp, svgNode } from '../engine.js';
import { CARD_MOTION_CONFIGS } from '../card-configs.js';

const PALETTE = {
  dark: { neutral: [239, 242, 250], accent: [174, 139, 246], base: '#edf2ff', halo: '#f0f2fa', fringeA: '#849dff', fringeB: '#eaa6ef' },
  light: { neutral: [17, 17, 19], accent: [99, 65, 166], base: '#151515', halo: '#171717', fringeA: '#4668c5', fringeB: '#ac469e' },
};
const sat = value => clamp(value);
const smoothRange = (a, b, value) => { const t = sat((value - a) / (b - a)); return t * t * (3 - 2 * t); };
const bell = (value, width) => Math.exp(-((value / width) ** 2));

export function makeNodes() {
  const nodes = [];
  for (let row = 0; row < 45; row++) for (let col = 0; col < 33; col++) {
    const u = (col - 16) / 16, v = (row - 22) / 22;
    if (Math.abs(u) ** 7 + Math.abs(v) ** 7 > 1.03) continue;
    const px = u * 109, py = v * 157;
    // Text/logo clearance is generated centrally from this card's measured
    // identity, after rendering. Do not bake a generic name-shaped hole into
    // Signal Lattice nodes; short and long identities need different spacing.
    const feather = 1;
    const seed = .5 + .5 * Math.sin(col * 19.19 + row * 83.77);
    const seed2 = .5 + .5 * Math.sin(col * 51.73 + row * 23.41);
    const hash = k => { const z = Math.sin(col * 127.1 + row * 311.7 + k * 74.7) * 43758.5453123; return z - Math.floor(z); };
    const random = hash(1), random2 = hash(2), flow = .73 + .27 * Math.cos(5.6 * u + 4.6 * v + .4 * Math.sin(v * 2));
    const density = .38 + .62 * Math.pow(Math.max(Math.abs(u), Math.abs(v)), 1.1);
    const base = feather * density * (.55 + .45 * flow) * (.76 + .24 * seed);
    nodes.push({ u, v, seed, seed2, random, random2, feather, base, flow, r: Math.hypot(u * .9, v) / 1.35, bx: 1.05 * Math.sin(v * 3.2 + u * 1.4), by: .85 * Math.sin(u * 3 - v * 2) });
  }
  return nodes;
}

const SIGNAL_NODES = makeNodes();
const backBoxClearance = (px, py) => 1 + Math.hypot(Math.max(0, Math.abs(px - 120) - 102), Math.max(0, Math.abs(py - 168) - 94)) / 8;
const rgb = value => (value.match(/[\da-f]{2}/gi) || []).slice(-3).map(part => parseInt(part, 16));

function makeEaseTable(x1, y1, x2, y2) {
  const table = new Float32Array(1025);
  for (let i = 0; i <= 1024; i++) {
    const x = i / 1024;
    let low = 0, high = 1;
    for (let k = 0; k < 13; k++) {
      const t = (low + high) * .5, q = 1 - t;
      const bx = 3 * q * q * t * x1 + 3 * q * t * t * x2 + t * t * t;
      if (bx < x) low = t; else high = t;
    }
    const t = (low + high) * .5, q = 1 - t;
    table[i] = 3 * q * q * t * y1 + 3 * q * t * t * y2 + t * t * t;
  }
  return table;
}

function createSignal(scene, theme, engine) {
  const colors = PALETTE[theme], { svg, identity } = scene.__parts;
  scene.dataset.card = 'signal';
  identity.querySelector('.mark').style.color = theme === 'dark' ? '#e5e5e5' : '#171719';
  identity.querySelector('.name').style.color = theme === 'dark' ? '#eee' : '#171719';
  identity.querySelector('.kind').style.color = theme === 'dark' ? '#b0b0b0' : '#555';
  try {
    if ((!engine.reducedMotion.matches || engine.launchGpu) && engine.ensureSharedGpu() && engine.prepareSignal(SIGNAL_NODES)) {
      const canvas = document.createElement('canvas'); canvas.className = 'light signal-canvas'; canvas.dataset.dreamerShared = 'true'; canvas.__dreamerSharedCanvas = true; canvas.setAttribute('aria-hidden','true');
      svg.replaceWith(canvas);
      const draw = (time, _dt, motion, pointer, elapsed, active) => engine.submitSignalCard(canvas,time,pointer,elapsed,active,motion,{neutral:colors.neutral,accent:motion.accentMode==='custom'?rgb(motion.accentColor):colors.accent},theme) && active && elapsed < CARD_MOTION_CONFIGS.signal.draw * motion.drawDuration + CARD_MOTION_CONFIGS.signal.lifetime * motion.reverberation;
      return { canvas, resize:()=>{}, update:draw, renderStatic:(time,motion,pointer)=>engine.submitSignalCard(canvas,time,pointer,0,false,motion,{neutral:colors.neutral,accent:colors.accent},theme), dispose:()=>{canvas.width=canvas.height=0;} };
    }
  } catch (error) { engine.canvasLayer.signalProgramError = error?.message || String(error); console.error('Living Light signal GPU setup failed; using SVG fallback', error); }
  svg.innerHTML = '';
  const defs = svgNode('defs', {}, svg);
  const filter = svgNode('filter', { id: `signal-halo-${scene.dataset.instance}`, x: '-70%', y: '-70%', width: '240%', height: '240%', 'color-interpolation-filters': 'sRGB' }, defs);
  svgNode('feGaussianBlur', { stdDeviation: 2.15 }, filter);
  const glowGroup = svgNode('g', { filter: `url(#signal-halo-${scene.dataset.instance})` }, svg);
  const fringeGroup = svgNode('g', {}, svg);
  const coreGroup = svgNode('g', {}, svg);
  const core = [], halo = [], fringeA = [], fringeB = [];
  const shades = 5, bins = 12;
  for (let shade = 0; shade < shades; shade++) for (let bin = 0; bin < bins; bin++) {
    const amount = shade / (shades - 1) * .8;
    const rgb = colors.neutral.map((value, index) => Math.round(value + (colors.accent[index] - value) * amount));
    const alpha = .09 + .88 * Math.pow(bin / 11, 1.1), width = (.8 + bin * .065) * 1.10;
    core.push(svgNode('path', { fill: 'none', stroke: `rgb(${rgb.join(',')})`, 'stroke-width': width, 'stroke-opacity': Math.min(1, alpha * 1.18), 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, coreGroup));
  }
  for (let i = 0; i < bins; i++) halo.push(svgNode('path', { fill: 'none', stroke: colors.halo, 'stroke-width': 2.6 + i * .13, 'stroke-opacity': .06 + .085 * i, 'stroke-linecap': 'round' }, glowGroup));
  for (let i = 0; i < 5; i++) {
    fringeA.push(svgNode('path', { fill: 'none', stroke: colors.fringeA, 'stroke-width': .95, 'stroke-opacity': .06 + i * .055, 'stroke-linecap': 'round' }, fringeGroup));
    fringeB.push(svgNode('path', { fill: 'none', stroke: colors.fringeB, 'stroke-width': .95, 'stroke-opacity': .06 + i * .055, 'stroke-linecap': 'round' }, fringeGroup));
  }
  const nodes = SIGNAL_NODES, nodeCount = nodes.length;
  const ds = new Array(shades * bins), hd = new Array(bins), ad = new Array(5), bd = new Array(5);
  const paths = [...core, ...halo, ...fringeA, ...fringeB], previous = new Array(paths.length).fill('');
  let easeKey = NaN, easeTable = makeEaseTable(.51, .04, .24, 1), lastAccent = '';
  const write = (group, strings, offset) => {
    for (let i = 0; i < strings.length; i++) {
      const d = strings[i];
      if (d !== previous[offset + i]) { group[i].setAttribute('d', d); previous[offset + i] = d; }
    }
  };
  function bez(value, x1 = .51, y1 = .04, x2 = .24, y2 = 1) {
    if (value <= 0) return 0; if (value >= 1) return 1;
    if (easeKey !== x1) { easeKey = x1; easeTable = makeEaseTable(x1, y1, x2, y2); }
    const pos = value * 1024, i = pos | 0;
    return easeTable[i] + (easeTable[i + 1] - easeTable[i]) * (pos - i);
  }
  function draw(time, pointer, elapsed, active, motion) {
    const lead = CARD_MOTION_CONFIGS.signal.draw * motion.drawDuration;
    const lifetime = lead + CARD_MOTION_CONFIGS.signal.lifetime * motion.reverberation;
    const t = active ? elapsed : 100;
    const playing = active && t < lifetime;
    const jar = bell(t - .037, .029);
    const charge = smoothRange(.015, lead, t) * (1 - smoothRange(lead, lead + .085, t));
    const travel = sat((t - lead) / (CARD_MOTION_CONFIGS.signal.travel / motion.lightTravelSpeed));
    const radial = -.07 + 1.34 * (1 - Math.pow(1 - travel, 1.25));
    const gate = smoothRange(lead, lead + .085, t) * (1 - smoothRange(lead + 1.12 * motion.reverberation, lead + 1.42 * motion.reverberation, t));
    const echoTravel = sat((t - lead - .49) / (1.40 / motion.lightTravelSpeed));
    const echoRadial = -.10 + 1.40 * echoTravel;
    const echoGate = smoothRange(lead + .49, lead + .66, t) * (1 - smoothRange(lead + 1.64 * motion.reverberation, lead + 2.02 * motion.reverberation, t));
    const recoil = smoothRange(lead + .24, lead + .43, t) * (1 - smoothRange(lead + .50, lead + .85, t));
    const breath = 1 + .012 * Math.sin(time * .8 * motion.ambientSpeed);
    ds.fill(''); hd.fill(''); ad.fill(''); bd.fill('');
    const mx = (pointer.x + 1) * 120, my = (pointer.y + 1) * 168;
    for (let nIndex = 0; nIndex < nodeCount; nIndex++) {
      const n = nodes[nIndex], { u, v, seed, seed2, random, random2, feather, base, flow, bx, by, r } = n;
      const f1 = Math.sin(5 * u + 4.3 * v - time * .95);
      const f2 = Math.sin(4.6 * v - 2.7 * u + time * .72);
      const ax = 1.8 * f1 + 1.15 * f2, ay = 2.1 * f2 + 1.1 * Math.sin(u * 4.1 + v * 2.3 - time * .64);
      const shimmer = .90 + .10 * motion.ambientIntensity * Math.cos(5.6 * u + 4.6 * v - time * 1.05 + .4 * Math.sin(v * 2));
      const front = gate ? bell(r - radial, .14) * gate : 0;
      const tail = gate ? bell(r - radial + .22, .21) * gate * (1 - front * .7) * motion.trailPersistence : 0;
      const echo = echoGate ? bell(r - echoRadial, .115) * echoGate * motion.trailPersistence : 0;
      const local = pointer.x || pointer.y ? bell(Math.hypot(120 + u * 109 - mx, 168 + v * 157 - my), 39) * motion.hoverResponse : 0;
      const inner = bell(r - .38, .34);
      const angle = Math.atan2(v, u), sector = .5 + .5 * Math.sin(angle * 2 + .65);
      const gatherLag = Math.min(lead * .65, .014 + .24 * r + .15 * random);
      const gatherEnd = Math.max(gatherLag + .08, lead - .083 + .045 * r + .026 * random2);
      const launchLag = .018 + .105 * r + .040 * sector + .019 * seed2;
      const wind = playing ? bez((t - gatherLag) / (gatherEnd - gatherLag)) : 0;
      const age = t - lead - launchLag;
      const uncoil = playing ? bez(age / (.145 * motion.releaseDuration), .20, .03, .25, 1) : 0;
      const stored = wind * (1 - uncoil);
      const launch = playing ? bez(age / (.15 * motion.releaseDuration), .25, .05, .23, 1) * (1 - bez((age - .15 * motion.releaseDuration) / (.30 * motion.releaseDuration), .22, .2, .42, 1)) : 0;
      const spark = launch * (.4 + .6 * seed) * inner;
      const energy = (front * 1.25 + tail * .45 + echo * .58 + stored * (.22 + .43 * inner) + spark * .65 + local * .34) * motion.activationBrightness;
      let weight = sat(base * shimmer * motion.ambientIntensity + energy * (.37 + .47 * base) * motion.drawStrength);
      const squeeze = Math.min(.39 * motion.drawStrength * (.91 + .09 * random2), .39) * (stored + jar * .075);
      const out = ((front * (28 + 18 * seed) + tail * 11 + echo * (8 + 6 * seed) - recoil * 5) * motion.releaseEnergy + launch * (23 + 8 * seed) * motion.releaseEnergy);
      const px = 120 + u * (109 * breath * (1 - squeeze) + out) + bx + ax;
      const py = 168 + v * (157 * breath * (1 - squeeze) + out) + by + ay;
      const d0 = Math.min(Math.hypot((px - 120) / 18, (py - 143) / 17), Math.hypot((px - 120) / 61, (py - 177) / 16), Math.hypot((px - 120) / 69, (py - 202) / 10));
      weight *= Math.min(1, smoothRange(1.12, 2.32, d0) / Math.max(.018, feather));
      if (scene.dataset.backMask === 'true') {
        weight *= smoothRange(1.12, 2.32, backBoxClearance(px, py));
      }
      if (weight < .055) continue;
      if (weight < .055) continue;
      const len = .12 + 1.35 * flow * Math.pow(Math.abs(v), 1.3);
      const streak = front * (2.3 + 4.5 * seed) + launch * (1.4 + 2.5 * seed) + echo * .9;
      const dx = .01, dy = .01;
      const chroma = sat(front * .92 + launch * .48 * inner + tail * .43 + echo * .64);
      const shade = Math.round(chroma * (shades - 1));
      const bin = clamp(Math.floor(weight * 11 * 1.22), 0, 11);
      const d = `M${(px - dx / 2).toFixed(2)},${(py - dy / 2).toFixed(2)}l${dx.toFixed(2)},${dy.toFixed(2)}`;
      ds[shade * bins + bin] += d;
      if (playing && motion.chromaticAberration > 0 && t < 1.04) {
        const radialSpeed = (wind * (1 - uncoil) - stored) * motion.drawStrength * 132 + launch * 27;
        const amount = sat(Math.abs(radialSpeed) / 2.8) * motion.chromaticAberration * (1 - smoothRange(.91, 1.04, t)) * sat(weight * 1.4);
        if (amount > .09) {
          const offset = .26 + .72 * amount, radius = Math.hypot(u, v) || 1, sign = radialSpeed < 0 ? -1 : 1;
          const fx = offset * u / radius * sign, fy = offset * v / radius * sign, fringe = Math.min(4, Math.floor(amount * 5));
          ad[fringe] += `M${(px - dx / 2 - fx).toFixed(2)},${(py - dy / 2 - fy).toFixed(2)}l${dx.toFixed(2)},${dy.toFixed(2)}`;
          bd[fringe] += `M${(px - dx / 2 + fx).toFixed(2)},${(py - dy / 2 + fy).toFixed(2)}l${dx.toFixed(2)},${dy.toFixed(2)}`;
        }
      }
      if (pointer.x || pointer.y) {
        const haze = bell(Math.hypot(px - mx, py - my), 38) * motion.hoverResponse * motion.trailPersistence;
        const hazeBin = clamp(Math.floor(haze * (.35 + .65 * weight) * 11), 0, 11);
        if (hazeBin > 0) hd[hazeBin] += d;
      }
    }
    write(core, ds, 0); write(halo, hd, ds.length); write(fringeA, ad, ds.length + hd.length); write(fringeB, bd, ds.length + hd.length + ad.length);
    const accentKey = `${motion.accentMode}:${motion.accentColor}`;
    if (accentKey !== lastAccent) {
      const accent = motion.accentMode === 'custom' ? motion.accentColor.match(/[\da-f]{2}/gi).map(v => parseInt(v, 16)) : colors.accent;
      for (let i = 0; i < core.length; i++) {
        const mix = Math.floor(i / bins) / (shades - 1) * .8;
        core[i].setAttribute('stroke', `rgb(${Math.round(colors.neutral[0] + (accent[0] - colors.neutral[0]) * mix)},${Math.round(colors.neutral[1] + (accent[1] - colors.neutral[1]) * mix)},${Math.round(colors.neutral[2] + (accent[2] - colors.neutral[2]) * mix)})`);
      }
      lastAccent = accentKey;
    }
    return active && elapsed < lifetime;
  }
  return { update: (time, _dt, motion, pointer, elapsed, active) => draw(time, pointer, elapsed, active, motion), renderStatic: (time, motion, pointer) => draw(time, pointer, 0, false, motion) };
}

export function mountSignal(card, scene, theme, index) {
  scene.dataset.instance = String(index);
  scene.__parts = { svg: scene.querySelector('svg.light'), identity: scene.querySelector('.identity') };
  return new CardRuntime(card.engine, scene, '02 Signal Lattice', createSignal(scene, theme, card.engine), index);
}
