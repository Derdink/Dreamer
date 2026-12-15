import { CARD_MOTION_CONFIGS } from './card-configs.js';
import { LaunchState, LaunchGpu } from './launch-states.js';
import { LivingAtmosphere } from './atmosphere.js';
import { createResonanceV6 } from './resonance-v6.js';

export const MOTION_DEFAULTS = Object.freeze({
  ambientSpeed: 1,
  ambientIntensity: 1,
  hoverResponse: 1,
  drawDuration: 1,
  drawStrength: 1,
  releaseDuration: 1,
  releaseEnergy: 1,
  lightTravelSpeed: 1,
  activationBrightness: 1,
  trailPersistence: 1,
  reverberation: 1,
  chromaticAberration: 1,
  accentMode: 'default',
  accentColor: '#a48aff',
});

export const clamp = (value, min = 0, max = 1) => Math.max(min, Math.min(max, value));
export const smooth = value => { const t = clamp(value); return t * t * (3 - 2 * t); };
export const mod = value => (value % 1 + 1) % 1;
export const NS = 'http://www.w3.org/2000/svg';

export function dreamIdentityVariation(identity = '') {
  let h = 2166136261;
  for (const code of String(identity)) { h ^= code.charCodeAt(0); h = Math.imul(h, 16777619); }
  let state = h >>> 0;
  const next = () => { state = (state + 0x6D2B79F5) >>> 0; let t = state; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  // Use the avalanche-mixed value rather than the raw FNV hash for the
  // animation rate. Sequential IDs otherwise produced nearly identical
  // speeds even though their phases and shape samples differed.
  const seed = next();
  return {
    // Stable per-Dream values. The phase spans the full ambient cycle; the
    // small rate offset makes same-family movement visibly de-synchronised.
    phase: next() * Math.PI * 2,
    seed,
    ambientSpeed: .94 + seed * .12,
    shape: [next() * 2 - 1, next() * 2 - 1, next() * 2 - 1, next() * 2 - 1],
  };
}

export function svgNode(tag, attributes = {}, parent = null) {
  const node = document.createElementNS(NS, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  parent?.append(node);
  return node;
}

export function makeCardMarkup(scene, { theme = 'dark', cardClass = '' } = {}) {
  scene.className = `scene ${cardClass}`.trim();
  scene.dataset.theme = theme;
  scene.innerHTML = `<svg class="light" viewBox="-24 -33.6 288 403.2" aria-hidden="true"></svg>
    <div class="identity" aria-label="Dreamer, Development workspace">
      <svg class="mark" viewBox="0 0 32 32" aria-hidden="true"><path d="M16 2C17.9 10.5 21.5 14.1 30 16C21.5 17.9 17.9 21.5 16 30C14.1 21.5 10.5 17.9 2 16C10.5 14.1 14.1 10.5 16 2Z" fill="none" stroke="currentColor" stroke-width="1.1"/></svg>
      <div class="name">Dreamer</div><div class="kind">Development workspace</div>
    </div>`;
  const svg = scene.querySelector('svg.light');
  return { svg, identity: scene.querySelector('.identity') };
}

export class RenderEngine {
  constructor({ forceVisible = false, launchStates = false } = {}) {
    this.cards = new Set();
    this.raf = 0;
    this.last = 0;
    this.clock = 0;
    this.disposed = false;
    this.forceVisible = forceVisible;
    this.registeredCount = 0;
    this.disposedCount = 0;
    this.frameDurations = [];
    this.sceneWorkSamples = [];
    this.themeWorkSamples = { dark: [], light: [] };
    this.canvasLayer = null;
    this.launchGpu = launchStates ? new LaunchGpu(this) : null;
    this.atmosphere = new LivingAtmosphere(this);
    this.resonanceV6 = createResonanceV6(this);
    this.gpuCards = { field: [], harmonic: [], contour: [], signal: [] };
    this.orbitalData = new Float32Array(800000);
    this.orbitalLength = 0;
    this.orbitalRuns = [];
    this.orbitalTransform = null;
    this.fieldData = new Float32Array(32 * 24);
    this.fieldLength = 0;
    this.harmonicData = new Float32Array(32 * 24);
    this.harmonicLength = 0;
    this.contourData = new Float32Array(32 * 24);
    this.contourLength = 0;
    this.signalData = new Float32Array(44 * 24);
    this.signalLength = 0;
    this.motion = { ...MOTION_DEFAULTS };
    this.frameSamples = [];
    this.workSamples = [];
    this.longTasks = [];
    this.metricsObserver = null;
    try {
      this.metricsObserver = new PerformanceObserver(list => {
        this.longTasks.push(...list.getEntries().map(entry => entry.duration));
        if (this.longTasks.length > 240) this.longTasks.splice(0, this.longTasks.length - 240);
      });
      this.metricsObserver.observe({ type: 'longtask', buffered: true });
    } catch {}
    this.systemReducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    this.motionPreference = 'system';
    const engine = this;
    this.reducedMotion = { get matches() { return engine.motionPreference === 'always' || engine.motionPreference !== 'never' && engine.systemReducedMotion.matches; }, addEventListener: (...args) => engine.systemReducedMotion.addEventListener?.(...args), removeEventListener: (...args) => engine.systemReducedMotion.removeEventListener?.(...args) };
    this.visibilityObserver = 'IntersectionObserver' in window
      ? new IntersectionObserver(entries => {
          for (const entry of entries) {
            const card = entry.target.__livingLightCard;
            if (!card) continue;
            card.visible = this.forceVisible || (entry.isIntersecting && entry.intersectionRatio > 0);
            card.scene.dataset.visible = String(card.visible);
            if (card.visible) {
              card.renderer.resize?.();
              this.wake();
            }
          }
        }, { threshold: 0.01 })
      : null;
    this.onVisibility = () => {
      if (document.hidden) this.pauseClock();
      else this.wake();
    };
    this.onReducedMotion = () => {
      this.resonanceV6?.reduce();
      if (this.reducedMotion.matches) {
        this.pauseClock();
        if (this.canvasLayer) this.clearCanvasLayer();
        for (const card of this.cards) card.renderStatic();
        if (this.launchGpu || this.atmosphere.active) this.wake();
      } else this.wake();
    };
    document.addEventListener('visibilitychange', this.onVisibility);
    this.reducedMotion.addEventListener?.('change', this.onReducedMotion);
  }

  register(card) {
    this.cards.add(card);
    this.registeredCount++;
    card.scene.__livingLightCard = card;
    card.scene.dataset.visible = 'true';
    this.visibilityObserver?.observe(card.scene);
    if (!this.visibilityObserver) card.visible = true;
    if (this.reducedMotion.matches) { card.renderStatic(); if (this.launchGpu) this.wake(); }
    else this.wake();
  }

  setReducedMotionPreference(value) {
    if (!['system', 'always', 'never'].includes(value) || value === this.motionPreference) return;
    this.motionPreference = value;
    this.onReducedMotion();
  }

  setAtmospherePreferences(value) { this.atmosphere.setPreferences(value); }
  setAtmosphereRunning(entries) { this.atmosphere.setRunning(entries); }
  releaseAtmosphere(origin,strength) { this.atmosphere.release(origin,strength); }

  updateMotion(next) {
    Object.assign(this.motion, next);
    for (const card of this.cards) card.renderer.settingsChanged?.(this.motion);
    this.wake();
  }

  attachCanvasLayer(container) {
    if (this.canvasLayer) return this.canvasLayer.canvas;
    const canvas = document.createElement('canvas');
    canvas.className = 'living-light-shared-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    // The transparent 2D layer is the visible fallback for any form whose GPU
    // program is unavailable. Keep it above the WebGL artwork canvas; #apps
    // itself is stacked above both so identity text remains crisp.
    Object.assign(canvas.style, { position: 'fixed', zIndex: '2', pointerEvents: 'none', margin: '0', padding: '0', border: '0' });
    const scrollHost = container.closest('#content');
    const viewport = scrollHost || document.documentElement;
    document.body.append(canvas);
    const ctx = canvas.getContext('2d', { alpha: true, desynchronized: true });
    const glowCanvas = document.createElement('canvas');
    const glowCtx = glowCanvas.getContext('2d', { alpha: true, desynchronized: true });
    const layer = this.canvasLayer = { container, viewport, canvas, ctx, glowCanvas, glowCtx, dpr: 1, resizeObserver: null, onResize: null, orbitalCanvas: null, orbitalGl: null, orbitalProgram: null, orbitalBuffer: null, orbitalAttribute: null };
    const resize = () => {
      const bounds = viewport === document.documentElement
        ? { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight }
        : viewport.getBoundingClientRect();
      const dpr = Math.min(1.5, window.devicePixelRatio || 1);
      const width = Math.max(1, Math.round(bounds.width * dpr)), height = Math.max(1, Math.round(bounds.height * dpr));
      Object.assign(canvas.style, { left: `${bounds.left}px`, top: `${bounds.top}px`, width: `${bounds.width}px`, height: `${bounds.height}px` });
      if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
      if (glowCanvas.width !== width || glowCanvas.height !== height) { glowCanvas.width = width; glowCanvas.height = height; }
      layer.dpr = dpr;
      layer.resizeOrbital?.();
    };
    layer.resizeObserver = new ResizeObserver(resize);
    layer.resizeObserver.observe(viewport);
    layer.onResize = resize;
    window.addEventListener('resize', resize);
    resize();
    return canvas;
  }

  orbitalSegment(canvas, x1, y1, x2, y2, width, r, g, b, alpha) {
    if (!this.canvasLayer || !canvas?.__dreamerSharedCanvas) return false;
    const layer = this.canvasLayer;
    if (!layer.orbitalGl) this.createOrbitalLayer();
    if (!layer.orbitalGl) return false;
    const transform = this.orbitalTransform?.canvas === canvas ? this.orbitalTransform : this.beginOrbitalCard(canvas);
    const { scaleX, scaleY, offsetX, offsetY } = transform;
    const px1 = offsetX + (x1 + 48) * scaleX, py1 = offsetY + (y1 + 67.2) * scaleY;
    const px2 = offsetX + (x2 + 48) * scaleX, py2 = offsetY + (y2 + 67.2) * scaleY;
    if (this.orbitalLength + 10 > this.orbitalData.length) { const next = new Float32Array(this.orbitalData.length * 2); next.set(this.orbitalData); this.orbitalData = next; }
    const i = this.orbitalLength;
    this.orbitalData[i]=px1; this.orbitalData[i+1]=py1; this.orbitalData[i+2]=px2; this.orbitalData[i+3]=py2; this.orbitalData[i+4]=width*scaleX;
    this.orbitalData[i+5]=r/255; this.orbitalData[i+6]=g/255; this.orbitalData[i+7]=b/255; this.orbitalData[i+8]=alpha; this.orbitalData[i+9]=0;
    this.orbitalLength += 10;
    return true;
  }

  submitFieldCard(canvas, form, time, pointer, elapsed, active, motion, palette, config) {
    if (!this.canvasLayer || !canvas?.__dreamerSharedCanvas) return false;
    const layer = this.canvasLayer;
    if (!layer.orbitalGl) this.createOrbitalLayer();
    if (!layer.orbitalGl || !layer.fieldProgram) return false;
    const rect = layer.frameRects?.get(canvas) || canvas.getBoundingClientRect(), root = layer.frameRootRect || layer.canvas.getBoundingClientRect(), dpr = layer.dpr;
    const i = this.fieldLength;
    if (i + 32 > this.fieldData.length) { const next = new Float32Array(this.fieldData.length * 2); next.set(this.fieldData); this.fieldData = next; }
    const c = this.fieldData;
    c[i]= (rect.left-root.left)*dpr; c[i+1]=(rect.top-root.top)*dpr; c[i+2]=rect.width*dpr; c[i+3]=rect.height*dpr;
    c[i+4]=form==='resonance'?17:18; c[i+5]=time; c[i+6]=elapsed; c[i+7]=active?1:0;
    c[i+8]=pointer.x; c[i+9]=pointer.y; c[i+10]=motion.ambientIntensity; c[i+11]=motion.activationBrightness;
    c[i+12]=motion.drawStrength; c[i+13]=motion.releaseEnergy; c[i+14]=motion.lightTravelSpeed; c[i+15]=motion.trailPersistence;
    c[i+16]=config.draw*motion.drawDuration; c[i+17]=config.release*motion.releaseDuration; c[i+18]=config.settle*motion.reverberation; c[i+19]=config.pull*motion.drawStrength;
    c[i+20]=config.energy*motion.releaseEnergy; c[i+21]=config.light*motion.ambientIntensity; c[i+22]=config.speed*motion.lightTravelSpeed; c[i+23]=motion.hoverResponse;
    for (let j=0;j<3;j++) { c[i+24+j]=palette.base[j]/255; c[i+28+j]=palette.accent[j]/255; }
    c[i+27]=1; c[i+31]=1; this.fieldLength+=32; this.gpuCards.field.push(canvas);
    return true;
  }

  submitHarmonicCard(canvas,time,pointer,elapsed,active,motion,palette,config){
    const layer=this.canvasLayer;if(!layer?.harmonicProgram||!canvas?.__dreamerSharedCanvas)return false;
    const rect=layer.frameRects?.get(canvas)||canvas.getBoundingClientRect(),root=layer.frameRootRect||layer.canvas.getBoundingClientRect(),dpr=layer.dpr,i=this.harmonicLength;
    if(i+32>this.harmonicData.length){const next=new Float32Array(this.harmonicData.length*2);next.set(this.harmonicData);this.harmonicData=next;}
    const c=this.harmonicData;c[i]=(rect.left-root.left)*dpr;c[i+1]=(rect.top-root.top)*dpr;c[i+2]=rect.width*dpr;c[i+3]=rect.height*dpr;
    c[i+4]=time;c[i+5]=elapsed;c[i+6]=active?1:0;c[i+7]=pointer.y;c[i+8]=pointer.x;c[i+9]=motion.ambientIntensity;c[i+10]=motion.activationBrightness;c[i+11]=motion.lightTravelSpeed;c[i+12]=motion.releaseEnergy;c[i+13]=motion.drawStrength;c[i+14]=motion.trailPersistence;c[i+15]=motion.hoverResponse;
    c[i+16]=config.draw*motion.drawDuration;c[i+17]=config.release*motion.releaseDuration;c[i+18]=config.settle*motion.reverberation;c[i+19]=config.pull*motion.drawStrength;c[i+20]=config.energy*motion.releaseEnergy;c[i+21]=config.light*motion.ambientIntensity;c[i+22]=config.speed;
    for(let j=0;j<3;j++){c[i+24+j]=palette.base[j]/255;c[i+28+j]=palette.accent[j]/255;}c[i+27]=1;c[i+31]=1;this.harmonicLength+=32; this.gpuCards.harmonic.push(canvas);
    this.beginOrbitalCard(canvas);
    const ox=(rect.left-root.left)*dpr,oy=(rect.top-root.top)*dpr,sx=rect.width/288*dpr,sy=rect.height/403.2*dpr;
    for(let j=0;j<18;j++){const t=(j*.618)%1,x=28+184*t,y=40+((j*89)%252)+1.1*Math.sin(time*.37+j),x1=ox+(x+24)*sx,y1=oy+(y+33.6)*sy,k=this.orbitalLength;if(k+10>this.orbitalData.length)break;this.orbitalData[k]=x1;this.orbitalData[k+1]=y1;this.orbitalData[k+2]=x1+.45*sx;this.orbitalData[k+3]=y1;this.orbitalData[k+4]=.22*sx;this.orbitalData[k+5]=palette.base[0]/255;this.orbitalData[k+6]=palette.base[1]/255;this.orbitalData[k+7]=palette.base[2]/255;this.orbitalData[k+8]=.22*motion.ambientIntensity;this.orbitalData[k+9]=0;this.orbitalLength+=10;}
    return true;
  }

  submitContourCard(canvas,time,pointer,elapsed,active,motion,palette,theme){
    const layer=this.canvasLayer;if(!layer?.contourProgram||!canvas?.__dreamerSharedCanvas)return false;const rect=layer.frameRects?.get(canvas)||canvas.getBoundingClientRect(),root=layer.frameRootRect||layer.canvas.getBoundingClientRect(),dpr=layer.dpr,i=this.contourLength;
    if(i+32>this.contourData.length){const next=new Float32Array(this.contourData.length*2);next.set(this.contourData);this.contourData=next;}
    const c=this.contourData;c[i]=(rect.left-root.left)*dpr;c[i+1]=(rect.top-root.top)*dpr;c[i+2]=rect.width*dpr;c[i+3]=rect.height*dpr;c[i+4]=time;c[i+5]=elapsed;c[i+6]=active?1:0;c[i+7]=pointer.x;c[i+8]=pointer.y;c[i+9]=motion.ambientIntensity;c[i+10]=motion.activationBrightness;c[i+11]=motion.hoverResponse;c[i+12]=motion.drawDuration;c[i+13]=motion.releaseDuration;c[i+14]=motion.lightTravelSpeed;c[i+15]=motion.trailPersistence;c[i+16]=motion.chromaticAberration;c[i+17]=CARD_MOTION_CONFIGS.contour.haloGain*motion.trailPersistence;c[i+18]=theme==='dark'?1:0;c[i+19]=motion.accentMode==='custom'?1:0;
    for(let j=0;j<3;j++){c[i+20+j]=palette.core[j]/255;c[i+24+j]=palette.violet[j]/255;c[i+28+j]=palette.accent[j]/255;}c[i+23]=c[i+27]=c[i+31]=1;this.contourLength+=32;this.gpuCards.contour.push(canvas);return true;
  }

  prepareSignal(nodes) {
    const layer=this.canvasLayer;
    if(!layer?.orbitalGl||layer.signalProgram)return Boolean(layer?.signalProgram);
    const gl=layer.orbitalGl,compile=(type,source)=>{const s=gl.createShader(type);gl.shaderSource(s,this.cardShaderSource(type,source,gl));gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(s));return s;};
    const vs=compile(gl.VERTEX_SHADER,`#version 300 es
      precision highp float;layout(location=0)in vec4 a0;layout(location=1)in vec4 a1;layout(location=2)in vec4 a2;uniform vec2 uViewport;uniform vec4 uRect,uClock,uMotionA,uMotionB,uConfig,uBase,uAccent,uBirth;uniform float uBackFace;out vec2 vLine;flat out float vLen,vRadius,vHalo,vFringe;flat out vec4 vColor;
      float sm(float x){x=clamp(x,0.,1.);return x*x*(3.-2.*x);}float bell(float x,float w){return exp(-pow(x/w,2.));}
      void main(){float u=a0.x,v=a0.y,seed=a0.z,seed2=a0.w,r=a2.y;float time=uClock.x,t=uClock.y,playing=uClock.z,bt=uBirth.x,ba=uBirth.y;float birthP=ba>.5?sm((bt-(.15+r*.8+seed*.15))/(2.3+r*.5-(.15+r*.8+seed*.15))):1.;float btravel=clamp((bt-3.2)/1.28,0.,1.),brad=-.07+1.34*(1.-pow(1.-btravel,1.25)),bgate=ba>.5?sm((bt-3.2)/.085)*(1.-sm((bt-4.32)/.30)):0.,bfront=bell(r-brad,.14)*bgate;float lead=.31*uMotionA.y;float travel=clamp((t-lead)/(1.18/uMotionB.x),0.,1.);float gate=sm((t-lead)/.085)*(1.-sm((t-lead-1.12*uBase.a)/.30));float echoT=clamp((t-lead-.49)/(1.40/uMotionB.x),0.,1.);float echo=sm((t-lead-.49)/.17)*(1.-sm((t-lead-1.64*uBase.a)/.38));float radial=-.07+1.34*(1.-pow(1.-travel,1.25)),echoRad=-.10+1.40*echoT;float front=playing>.5?bell(r-radial,.14)*gate:0.,tail=playing>.5?bell(r-radial+.22,.21)*gate*.72*uConfig.x:0.,echoBand=playing>.5?bell(r-echoRad,.115)*echo*.72*uConfig.x:0.;front=max(front,bfront);float f1=sin(5.*u+4.3*v-time*.95),f2=sin(4.6*v-2.7*u+time*.72);float ax=1.8*f1+1.15*f2,ay=2.1*f2+1.1*sin(u*4.1+v*2.3-time*.64);float shimmer=.9+.1*uMotionA.x*cos(5.6*u+4.6*v-time*1.05+.4*sin(v*2.));float inner=bell(r-.38,.34);vec2 pp=vec2((uClock.w+1.)*120.,(uMotionA.w+1.)*168.);float local=(abs(uClock.w)+abs(uMotionA.w)>.001?bell(length(vec2(120.+u*109.,168.+v*157.)-pp),39.)*uConfig.y:0.);float charge=playing>.5?sm(t/.31)*(1.-sm((t-.31)/.085)):0.;float gather=playing>.5?sm((t-(.014+.24*r+.15*a1.x))/.11)*(1.-sm((t-.31+.045*r+.026*a1.y)/.09)):0.;float uncoil=playing>.5?sm((t-.31-.018-.105*r-.04*(.5+.5*sin(atan(v,u)*2.+.65))- .019*seed2)/(.145*uMotionA.z)):0.;float stored=gather*(1.-uncoil);float fire=playing>.5?sm((t-.31-.018-.105*r-.04*(.5+.5*sin(atan(v,u)*2.+.65))-.019*seed2)/(.15*uMotionA.z))*(1.-sm((t-.31-.018-.105*r-.04*(.5+.5*sin(atan(v,u)*2.+.65))-.019*seed2-.15*uMotionA.y)/(.30*uMotionA.z))):0.;float energy=(front*1.25+tail*.45+echoBand*.58+stored*(.22+.43*inner)+fire*(.4+.6*seed)*inner*.65 )*uConfig.w;float weight=clamp(a1.w*shimmer*uMotionA.x+local*.34+energy*(.37+.47*a1.w)*uMotionB.y+bfront*1.25*(.37+.47*a1.w),0.,1.)*birthP;float squeeze=min(.39*uMotionB.y*(.91+.09*a1.y),.39)*(stored+.075*bell(t-.037,.029));float travelOffset=(front*(28.+18.*seed)+tail*11.+echoBand*(8.+6.*seed)+fire*(23.+8.*seed)+bfront*(28.+18.*seed))*uMotionB.z;float breath=1.+.012*sin(time*.8*uMotionB.w);float px=120.+u*(109.*breath*(1.-squeeze)+travelOffset)+a2.z+ax+uClock.w*local*3.,py=168.+v*(157.*breath*(1.-squeeze)+travelOffset)+a2.w+ay+uMotionA.w*local*3.;px+=(1.-birthP)*(sin(seed*81.+u*3.)*55.+u*32.);py+=(1.-birthP)*(cos(seed*67.+v*4.)*55.+v*32.);float fd=min(length(vec2((px-120.)/18.,(py-143.)/17.)),min(length(vec2((px-120.)/61.,(py-177.)/16.)),length(vec2((px-120.)/69.,(py-202.)/10.))));vec2 backBox=abs(vec2(px,py)-vec2(120.,168.))-vec2(102.,94.);float bd=1.+length(max(backBox,vec2(0.)))/8.;float d=mix(fd,bd,uBackFace);weight*=mix(min(1.,smoothstep(1.12,2.32,fd)/max(.018,a1.z)),smoothstep(1.12,2.32,bd),uBackFace);float len=.12+1.35*a2.x*pow(abs(v),1.3),streak=front*(2.3+4.5*seed)+fire*(1.4+2.5*seed)+echoBand*.9;vec2 delta=vec2(.001,0.);vec2 p=vec2(px,py),q=p-delta*.5;float chroma=clamp(front*.92+fire*.48*inner+tail*.43+echoBand*.64,0.,1.);float shade=chroma*.8;vec3 color=mix(uBase.rgb,uAccent.rgb,shade);float alpha=weight<.055?0.:min(1.,(.09+.88*pow(clamp(floor(weight*11.*1.22)/11.,0.,1.),1.1))*1.18);float radius=(.8+floor(weight*11.*1.22)*.065)*1.10*uRect.z/288.*.5;float off=uConfig.z*chroma*.8;int c=gl_VertexID%6;vec2 corners[6]=vec2[6](vec2(0.,-1.),vec2(0.,1.),vec2(1.,1.),vec2(0.,-1.),vec2(1.,1.),vec2(1.,-1.));vec2 corner=vec2(corners[c].x*2.-1.,corners[c].y);vec2 pt=vec2(px,py)+corner*(radius+1.2);vec2 xy=uRect.xy+vec2((pt.x+24.)*uRect.z/288.,(pt.y+33.6)*uRect.w/403.2);gl_Position=vec4(xy.x/uViewport.x*2.-1.,1.-xy.y/uViewport.y*2.,0.,1.);vLine=corner*(radius+1.2);vLen=0.;vRadius=radius;vHalo=alpha*.12;vFringe=off;vColor=vec4(color,alpha);}`);
    const fs=compile(gl.FRAGMENT_SHADER,`#version 300 es
      precision highp float;in vec2 vLine;flat in float vLen,vRadius,vHalo,vFringe;flat in vec4 vColor;out vec4 outColor;float cov(float x){return 1.-smoothstep(vRadius-.65,vRadius+.65,x);}void main(){float d=length(vLine),core=cov(d),halo=exp(-pow(d/max(vRadius+1.2,1.),2.))*vHalo;float fa=exp(-pow(length(vLine-vec2(vFringe,0.))/max(vRadius+1.,1.),2.))*vFringe*.06,fb=exp(-pow(length(vLine+vec2(vFringe,0.))/max(vRadius+1.,1.),2.))*vFringe*.05;float a=vColor.a*core+halo+fa+fb;vec3 col=vColor.rgb*vColor.a*core+vColor.rgb*halo+vec3(1.,.35,.59)*fa+vec3(.28,.62,1.)*fb;outColor=vec4(col,a);}`);
    const p=gl.createProgram();gl.attachShader(p,vs);gl.attachShader(p,fs);gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(p));
    const vao=gl.createVertexArray(),buffer=gl.createBuffer(),packed=new Float32Array(nodes.length*12);let i=0;for(const n of nodes){packed.set([n.u,n.v,n.seed,n.seed2,n.random,n.random2,n.feather,n.base,n.flow,n.r,n.bx,n.by],i);i+=12;}
    gl.bindVertexArray(vao);gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,packed,gl.STATIC_DRAW);for(const [loc,size,offset] of [[0,4,0],[1,4,4],[2,4,8]]){gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,size,gl.FLOAT,false,48,offset*4);gl.vertexAttribDivisor(loc,1);}
    layer.signalProgram=p;layer.signalVao=vao;layer.signalBuffer=buffer;layer.signalNodeCount=nodes.length;layer.signalUniforms=Object.fromEntries(['uViewport','uRect','uClock','uMotionA','uMotionB','uConfig','uBase','uAccent','uBackFace'].map(n=>[n,gl.getUniformLocation(p,n)]));return true;
  }

  submitSignalCard(canvas,time,pointer,elapsed,active,motion,palette,theme){
    const layer=this.canvasLayer;if(!layer?.signalProgram||!canvas?.__dreamerSharedCanvas)return false;const rect=layer.frameRects?.get(canvas)||canvas.getBoundingClientRect(),root=layer.frameRootRect||layer.canvas.getBoundingClientRect(),dpr=layer.dpr,i=this.signalLength;if(i+44>this.signalData.length){const b=new Float32Array(this.signalData.length*2);b.set(this.signalData);this.signalData=b;}const c=this.signalData;c[i]=(rect.left-root.left)*dpr;c[i+1]=(rect.top-root.top)*dpr;c[i+2]=rect.width*dpr;c[i+3]=rect.height*dpr;c[i+4]=time;c[i+5]=elapsed;c[i+6]=active?1:0;c[i+7]=pointer.x;c[i+8]=pointer.y;c[i+9]=motion.ambientIntensity;c[i+10]=motion.ambientSpeed;c[i+11]=motion.hoverResponse;c[i+12]=motion.drawDuration;c[i+13]=motion.drawStrength;c[i+14]=motion.releaseDuration;c[i+15]=motion.releaseEnergy;c[i+16]=motion.lightTravelSpeed;c[i+17]=motion.activationBrightness;c[i+18]=motion.trailPersistence;c[i+19]=motion.chromaticAberration;c[i+20]=theme==='dark'?1:0;c[i+32]=canvas.__dreamerBackFace?1:0;for(let j=0;j<3;j++){c[i+24+j]=palette.neutral[j]/255;c[i+28+j]=palette.accent[j]/255;}c[i+27]=motion.reverberation;c[i+31]=1;this.signalLength+=44;this.gpuCards.signal.push(canvas);return true;
  }

  beginOrbitalCard(canvas) {
    if (!this.canvasLayer.orbitalGl) this.createOrbitalLayer();
    if (!this.canvasLayer.orbitalCanvas) return null;
    if (this.orbitalTransform?.canvas === canvas) return this.orbitalTransform;
    this.orbitalRuns.push({ canvas, start: this.orbitalLength / 10 });
    const rect = this.canvasLayer.frameRects?.get(canvas) || canvas.getBoundingClientRect(), root = this.canvasLayer.frameRootRect || this.canvasLayer.orbitalCanvas.getBoundingClientRect(), dpr = this.canvasLayer.dpr;
    this.orbitalTransform = { canvas, scaleX: rect.width / 336 * dpr, scaleY: rect.height / 470.4 * dpr, offsetX: (rect.left-root.left)*dpr, offsetY: (rect.top-root.top)*dpr };
    return this.orbitalTransform;
  }

  createOrbitalLayer() {
    const layer = this.canvasLayer;
    if (!layer || layer.orbitalGl || layer.orbitalFailed) return;
    const canvas = document.createElement('canvas');
    canvas.className = 'living-light-orbital-canvas'; canvas.setAttribute('aria-hidden', 'true');
    Object.assign(canvas.style, { position: 'fixed', zIndex: '1', pointerEvents: 'none', margin: '0', padding: '0', border: '0' });
    document.body.append(canvas);
    const gl = canvas.getContext('webgl2', { alpha: true, antialias: true, premultipliedAlpha: true, desynchronized: true });
    if (!gl) { canvas.remove(); layer.orbitalFailed = true; return; }
    const compile = (type, source) => { const shader = gl.createShader(type); gl.shaderSource(shader, this.launchGpu ? this.launchGpu.shader(type, source, gl) : source); gl.compileShader(shader); if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader)); return shader; };
    try {
      const vertex = compile(gl.VERTEX_SHADER, `#version 300 es
        precision highp float;
        layout(location=0) in vec2 aStart; layout(location=1) in vec2 aEnd; layout(location=2) in float aWidth; layout(location=3) in vec4 aColor;
        uniform vec2 uViewport; out vec4 vColor; flat out vec2 vEnds; out vec2 vPoint; flat out float vRadius;
        void main(){ int c=gl_VertexID%6; vec2 corners[6]=vec2[6](vec2(0.,-1.),vec2(0.,1.),vec2(1.,1.),vec2(0.,-1.),vec2(1.,1.),vec2(1.,-1.)); vec2 d=aEnd-aStart; float len=max(length(d),0.0001); vec2 tangent=d/len; vec2 normal=vec2(-tangent.y,tangent.x); float along=corners[c].x; float side=corners[c].y; float pad=aWidth*.5+1.; vec2 p=mix(aStart,aEnd,along)+tangent*((along*2.-1.)*pad)+normal*(side*pad); gl_Position=vec4(p.x/uViewport.x*2.-1.,1.-p.y/uViewport.y*2.,0.,1.); vColor=aColor; vEnds=vec2(0.,len); vPoint=vec2(along*len+(along*2.-1.)*pad,side*pad); vRadius=aWidth*.5; }`);
      const fragment = compile(gl.FRAGMENT_SHADER, `#version 300 es
        precision highp float; in vec4 vColor; flat in vec2 vEnds; in vec2 vPoint; flat in float vRadius; out vec4 outColor;
        void main(){ float x=clamp(vPoint.x,0.,vEnds.y); float dist=length(vec2(vPoint.x-x,vPoint.y)); float aa=max(fwidth(dist),0.55); float cov=1.-smoothstep(vRadius-aa,vRadius+aa,dist); float a=vColor.a*cov; outColor=vec4(vColor.rgb*a,a); }`);
      const program = gl.createProgram(); gl.attachShader(program, vertex); gl.attachShader(program, fragment); gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
      const buffer = gl.createBuffer(), vao = gl.createVertexArray(); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      const stride = 10 * 4;
      for (const [location, size, offset] of [[0,2,0],[1,2,2],[2,1,4],[3,4,5]]) { gl.enableVertexAttribArray(location); gl.vertexAttribPointer(location,size,gl.FLOAT,false,stride,offset*4); gl.vertexAttribDivisor(location,1); }
      layer.orbitalCanvas = canvas; layer.orbitalGl = gl; layer.orbitalProgram = program; layer.orbitalBufferObject = buffer; layer.orbitalVao = vao; layer.orbitalViewport = gl.getUniformLocation(program, 'uViewport');
      layer.resizeOrbital = () => {
        if(canvas.width!==layer.canvas.width)canvas.width=layer.canvas.width;
        if(canvas.height!==layer.canvas.height)canvas.height=layer.canvas.height;
        const style={left:layer.canvas.style.left,top:layer.canvas.style.top,width:layer.canvas.style.width,height:layer.canvas.style.height};
        for(const [key,value]of Object.entries(style))if(canvas.style[key]!==value)canvas.style[key]=value;
      };
      layer.resizeOrbital();
      try { this.createFieldProgram(); this.createHarmonicProgram(); }
      catch (error) { layer.fieldProgramError = error?.message || String(error); console.error('Shared field shader initialization failed', error); }
    } catch (error) { console.error('Orbital renderer initialization failed', error); canvas.remove(); layer.orbitalGl = null; layer.orbitalFailed = true; }
  }

  createFieldProgram() {
    const layer=this.canvasLayer,gl=layer.orbitalGl;
    if (!gl || layer.fieldProgram) return;
    const compile=(type,source)=>{const shader=gl.createShader(type);gl.shaderSource(shader,this.cardShaderSource(type,source,gl));gl.compileShader(shader);if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(shader));return shader;};
    const vertex=compile(gl.VERTEX_SHADER,`#version 300 es
      precision highp float; layout(location=0)in vec4 aRect;layout(location=1)in vec4 aParams;layout(location=2)in vec4 aMotion;layout(location=3)in vec4 aEnergy;layout(location=4)in vec4 aConfig;layout(location=5)in vec4 aConfig2;layout(location=6)in vec4 aBase;layout(location=7)in vec4 aAccent;
      uniform vec2 uViewport;out vec2 vUv;flat out vec4 vParams;flat out vec4 vMotion;flat out vec4 vEnergy;flat out vec4 vConfig;flat out vec4 vConfig2;flat out vec4 vBase;flat out vec4 vAccent;
      void main(){vec2 q[6]=vec2[6](vec2(0,0),vec2(0,1),vec2(1,1),vec2(0,0),vec2(1,1),vec2(1,0));vec2 uv=q[gl_VertexID%6];vec2 p=aRect.xy+uv*aRect.zw;gl_Position=vec4(p.x/uViewport.x*2.-1.,1.-p.y/uViewport.y*2.,0.,1.);vUv=uv;vParams=aParams;vMotion=aMotion;vEnergy=aEnergy;vConfig=aConfig;vConfig2=aConfig2;vBase=aBase;vAccent=aAccent;}`);
    const fragment=compile(gl.FRAGMENT_SHADER,`#version 300 es
      precision highp float;in vec2 vUv;flat in vec4 vParams;flat in vec4 vMotion;flat in vec4 vEnergy;flat in vec4 vConfig;flat in vec4 vConfig2;flat in vec4 vBase;flat in vec4 vAccent;uniform vec4 uBirth;out vec4 outColor;
      float sm(float a,float b,float x){float t=clamp((x-a)/(b-a),0.,1.);return t*t*(3.-2.*t);}float G(vec2 p,vec2 c,vec2 s){vec2 q=(p-c)/s;return exp(-dot(q,q));}
      float vis(vec2 q){float u=(q.x-120.)/109.,v=(q.y-168.)/157.;float edge=1.-sm(.92,1.075,pow(abs(u),7.)+pow(abs(v),7.));float d=min(length(vec2((q.x-120.)/18.,(q.y-134.)/17.)),min(length(vec2((q.x-120.)/61.,(q.y-169.)/16.)),length(vec2((q.x-120.)/69.,(q.y-193.)/10.))));return edge*sm(1.06,1.91,d);}
      float coverage(float z,float interval,float offset,float width){float level=round((z-offset)/interval);vec2 gradient=vec2(dFdx(z),dFdy(z));float grad=max(length(gradient),.00003);float d=abs(z-(level*interval+offset))/grad;float footprint=max(fwidth(z)/grad,.0001);float halfWidth=(width+.75)*footprint*.5;return clamp((halfWidth+footprint*.5-d)/footprint,0.,1.);}
      void over(inout vec4 dst,vec3 color,float alpha,float cov){float a=clamp(alpha*cov,0.,1.);dst=vec4(color*a+dst.rgb*(1.-a),a+dst.a*(1.-a));}
      void main(){vec2 p=vec2(vUv.x*288.-24.,vUv.y*403.2-33.6);float t=vParams.y,elapsed=vParams.z,playing=vParams.w;float draw=vConfig.x,release=vConfig.y,settle=vConfig.z,pull=vConfig.w,energy=vConfig2.x,light=vConfig2.y,speed=vConfig2.z,form=vParams.x;
        float total=draw+release+settle,birthTime=uBirth.x,birthActive=uBirth.y,charge=playing>0.5&&elapsed<draw?sm(0.,draw,elapsed):0.;float rel=(elapsed-draw)/release,rest=(elapsed-draw-release)/settle;float fire=playing>0.5&&rel>=0.?(rel<1.?pow(max(0.,sin(3.14159265*clamp(rel+0.12,0.,1.12))),.65):0.):0.;float birthFire=birthActive>.5?(form<17.5?sin(3.14159265*clamp((birthTime-2.35)/1.60,0.,1.)):exp(-max(0.,birthTime-1.40)*2.6)*smoothstep(.12,.42,birthTime)):0.;fire=max(fire,birthFire);float echo=playing>0.5&&rest>=0.?exp(-rest*4.)*(1.-clamp(rest,0.,1.)):0.;float drawTime=playing>0.5?max(0.,elapsed-draw):0.;float moving=playing>0.5?clamp(elapsed/total,0.,1.):0.;float pulse=energy*(fire+echo*.36*pow(sin(rest*12.),2.));
        vec2 uv=vec2((p.x-120.)/109.,(p.y-168.)/157.);float scale=form>17.5?1.-pull*charge+.035*fire:1.;uv.x*=1.+uVariation.x*.035;uv.y*=1.+uVariation.y*.035;float birthScale=.08+.92*sm(0.,2.15,birthTime)+.12*exp(-pow((birthTime-1.25)/.36,2.));vec2 sampleUv=uv;if(birthActive>.5)sampleUv/=birthScale;for(int i=0;i<2;i++){float x=120.+sampleUv.x*109.,y=168.+sampleUv.y*157.;float tx=120.+(x-120.-vMotion.x*vConfig2.w*(2.+abs(y-168.)/65.))/scale;float ty=168.+(y-168.-vMotion.y*vConfig2.w*(2.+abs(x-120.)/52.))/scale;sampleUv=vec2((tx-120.)/109.,(ty-168.)/157.);}
        float u=sampleUv.x,v=sampleUv.y,z;float a=t*.18;
        if(form<17.5){z=.28*u-.18*v;z+=(.95-charge*pull*.7+fire*.10*energy+echo*.035)*G(vec2(u,v),vec2(-.58+.028*sin(a)+uVariation.x*.11,-.60+uVariation.y*.10),vec2(.78+uVariation.z*.075,.62+uVariation.w*.07));z+=(.82-charge*pull*.5+fire*.075*energy+echo*.025)*G(vec2(u,v),vec2(.56+uVariation.y*.10,-.26+.026*cos(a*.8)+uVariation.z*.09),vec2(.76+uVariation.w*.07,.58+uVariation.x*.065));z+=(.98-charge*pull*.8+fire*.12*energy+echo*.04)*G(vec2(u,v),vec2(-.10+uVariation.z*.09,.60+.03*sin(a*.7)+uVariation.x*.10),vec2(.86+uVariation.y*.06,.64+uVariation.w*.06));z-=.44*G(vec2(u,v),vec2(-.56+uVariation.w*.045,.12+uVariation.x*.045),vec2(.58,.72));z-=.22*G(vec2(u,v),vec2(.44+uVariation.z*.04,.54+uVariation.y*.04),vec2(.62,.48));z+=.08*sin((4.2+uVariation.x*.35)*u+(1.8+uVariation.y*.3)*v+a*.28)*cos((2.3+uVariation.z*.25)*v-.2*u+a*.2);
        }else{float ang=-.58+uVariation.x*.18,co=cos(ang),si=sin(ang);float phase=playing>0.5?clamp(drawTime/(release+settle),0.,1.):clamp((birthTime-.12)/1.28,0.,1.),birthEnvelope=birthActive>.5?exp(-max(0.,birthTime-1.40)*2.3)*(1.-smoothstep(3.25,3.55,birthTime)):0.,envelope=max(playing>0.5?pow(max(0.,sin(3.14159265*phase)),.8):0.,birthEnvelope),wave=envelope*energy*.30,aa=t*.22,h=.60+.025*sin(aa),k=.54+.04*cos(aa*.8);float aspect=1.42+uVariation.y*.12,X=u*co-v*aspect*si,Y=u*si+v*aspect*co,ox=X,oy=Y;X+=wave*sin((2.8+uVariation.w*.25)*oy-6.2831853*phase*1.2)*cos(ox*.8);Y+=wave*.75*sin((2.4+uVariation.z*.20)*ox+6.2831853*phase)*cos(oy*.7);z=(1.15+uVariation.z*.16)*X+(.48+uVariation.w*.12)*(length(vec3(X-h,Y+k,.11))-length(vec3(X+h,Y-k,.11)))+.13*sin(Y*(2.1+uVariation.x*.18)+aa*.3);if(playing>0.5||birthActive>.5){float fm=playing>0.5?moving:phase,A=-1.9+3.8*fm,B=-A,pp=exp(-pow((Y-A)/.40,2.)),qq=exp(-pow((Y-B)/.40,2.));z+=envelope*energy*.09*(pp*sin(X*4.+fm*6.)-qq*sin(X*4.-fm*6.));}}
        vec2 point=vec2(120.+uv.x*109.,168.+uv.y*157.);float visible=vis(point);float interval=form<17.5?.102:.105;float primaryOffset=form<17.5?0.:.022*sin(t*.30);float secondaryOffset=form<17.5?.051:.0525+.022*sin(t*.30);float level=round((z-primaryOffset)/interval);float weight=form<17.5?clamp(.18+.22*(.5+.5*sin(level*.82+v*.9-u*.45))+.05*(mod(abs(level),4.)<.5?1.:0.)+pulse*.09,0.,.52):clamp(.24+.28*(.5+.5*cos(level*.43+v*.8+t*.15))+.07*(mod(abs(level),5.)<.5?1.:0.)+pulse*.08,0.,.65);
        float bin=clamp(floor(weight*11.*1.18),0.,11.);float baseAlpha=min(1.,(.09+.88*pow(bin/11.,1.1))*vMotion.z)*(birthActive>.5?sm(.04,1.,birthScale):1.);float baseWidth=.8+bin*.065;float primary=coverage(z,interval,primaryOffset,baseWidth);float secondary=coverage(z,interval,secondaryOffset,1.);float lum=form<17.5?(.08+.035*sin(level*.7+u*2.+v+t*.22)):(.075+.035*cos(level*.55+v*2.+t*.24));lum=clamp(lum*light*vMotion.w,0.,1.);float chargeLum=playing>0.5?clamp((pulse*.55+.08*charge)*visible,0.,1.):clamp(birthFire*.32*visible,0.,1.);
        vec4 color=vec4(0.);over(color,vBase.rgb,baseAlpha,primary*visible);over(color,vBase.rgb,.09*vMotion.z,secondary*visible);float accentLum=max(lum,chargeLum);if(accentLum>.045&&visible>.02){float ab=clamp(floor(accentLum*visible*8.),0.,7.);float alpha=(ab+1.)/8.;float wid=.55+ab*.10;float aCov=coverage(z,interval,primaryOffset,wid);over(color,vAccent.rgb,alpha,aCov*visible);}outColor=color;
      }`);
    const program=gl.createProgram();gl.attachShader(program,vertex);gl.attachShader(program,fragment);gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(program));
    const buffer=gl.createBuffer(),vao=gl.createVertexArray();gl.bindVertexArray(vao);gl.bindBuffer(gl.ARRAY_BUFFER,buffer);const stride=32*4;for(const [loc,offset]of [[0,0],[1,4],[2,8],[3,12],[4,16],[5,20],[6,24],[7,28]]){gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,4,gl.FLOAT,false,stride,offset*4);gl.vertexAttribDivisor(loc,1);}layer.fieldProgram=program;layer.fieldBuffer=buffer;layer.fieldVao=vao;layer.fieldViewport=gl.getUniformLocation(program,'uViewport');
  }

  createHarmonicProgram(){
    const layer=this.canvasLayer,gl=layer.orbitalGl;if(!gl||layer.harmonicProgram)return;
    const compile=(type,source)=>{const s=gl.createShader(type);gl.shaderSource(s,this.cardShaderSource(type,source,gl));gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(s));return s;};
    const vs=compile(gl.VERTEX_SHADER,`#version 300 es
      precision highp float;uniform vec2 uViewport;uniform vec4 uRect;uniform vec4 uTime;uniform vec4 uMotion;uniform vec4 uConfig;uniform vec4 uConfig2;uniform vec4 uBase;uniform vec4 uAccent;uniform vec4 uBirth;out vec2 vPoint;flat out float vLength;flat out float vRadius;flat out vec4 vColor;
      float sm(float x){x=clamp(x,0.,1.);return x*x*(3.-2.*x);}float packet(float x,int j,float travel){float centre=-.28+1.65*travel-(float(j)-8.5)*.012;return uTime.z>.5?exp(-pow((x-centre)/.20,2.))*pow(max(0.,1.-travel),.48):0.;}
      vec2 pointAt(float x,int j,float travel,float drawTime,float charge,float fire){float line=float(j),base=32.+line*(16.+uVariation.x*2.2)+uVariation.y*7.*sin(line*.43),amp=(7.5+7.5*(.5+.5*sin(float(j)*.9)))*(1.+uVariation.x*.20+uVariation.w*.055),p=packet(x,j,travel);float y=base+amp*sin(x*6.2831853*(.70+.08*cos(float(j)*.34)+uVariation.y*.10)+float(j)*(.52+uVariation.z*.14)+uTime.x*.22)+3.5*(1.+uVariation.w*.18)*sin(x*6.2831853*(1.35+uVariation.w*.18)+float(j)*.28-uTime.x*.18)+p*19.*uConfig2.x*sin((x-(-.28+1.65*travel-(float(j)-8.5)*.012))*17.+float(j)*.42)+p*3.*sin(x*6.2831853*2.1+float(j)*.46-drawTime*15.);if(uBirth.y>.5){float bt=uBirth.x,bp=sm((bt-(.42+float(j)*.017))/(1.85+float(j)*.022-(.42+float(j)*.017))),impact=exp(-pow((bt-1.5)/.30,2.)),wave=sm((bt-1.55)/1.55),settle=sm((bt-3.5)/.9),centre=-.28+1.65*wave-(float(j)-6.)*.012,pkt=exp(-pow((x-centre)/.20,2.))*pow(max(0.,1.-wave),.48);float vibration=168.+27.*sin(x*6.2831853*5.-bt*22.)*sin(3.14159265*x);float v3Base=32.+float(j)*(18.7+uVariation.x*.75)+uVariation.y*7.*sin(float(j)*.43),birthY=v3Base+amp*sin(x*6.2831853*(.70+.08*cos(float(j)*.34)+uVariation.y*.10)+float(j)*(.52+uVariation.z*.14)+uTime.x*.22)+3.5*(1.+uVariation.w*.18)*sin(x*6.2831853*(1.35+uVariation.w*.18)+float(j)*.28-uTime.x*.18);float snap=impact*(float(j)-6.)*5.*sin(3.14159265*x);y=mix(vibration,mix(birthY,y,settle),bp)+snap+pkt*19.*1.55*sin((x-centre)*17.+float(j)*.42)+pkt*3.*sin(x*6.2831853*2.1+float(j)*.46-wave*15.);}float sx=uBirth.y>.5?.40+.60*sm(uBirth.x/.75):1.;return vec2(120.+(6.+228.*x-120.)*sx,y);}
      float vis(vec2 q){float u=(q.x-120.)/109.,v=(q.y-168.)/157.;float edge=1.-smoothstep(.92,1.075,pow(abs(u),7.)+pow(abs(v),7.));float d=min(length(vec2((q.x-120.)/18.,(q.y-134.)/17.)),min(length(vec2((q.x-120.)/61.,(q.y-169.)/16.)),length(vec2((q.x-120.)/69.,(q.y-193.)/10.))));return edge*smoothstep(1.06,1.91,d);}
      void main(){int inst=gl_InstanceID,j=inst/220,seg=inst%220,corner=gl_VertexID%6;float x0=float(seg)/220.,x1=float(seg+1)/220.;float draw=uConfig.x,release=uConfig.y,settle=uConfig.z,elapsed=uTime.y,playing=uTime.z;float travel=clamp(max(0.,elapsed-draw)*uMotion.w/(release+settle),0.,1.);float charge=playing>.5&&elapsed<draw?sm(elapsed/draw):0.;float rel=(elapsed-draw)/release,fire=playing>.5&&rel>=0.&&rel<1.?pow(max(0.,sin(3.14159265*clamp(rel+.12,0.,1.))),.65):0.;vec2 a=pointAt(x0,j,travel,max(0.,elapsed-draw),charge,fire),b=pointAt(x1,j,travel,max(0.,elapsed-draw),charge,fire);float scale=1.-uConfig.w*charge+.035*fire;vec2 pointer=vec2(uTime.w,uMotion.x);vec2 aa=vec2(120.+(a.x-120.)*scale+pointer.x*(2.+abs(a.y-168.)/65.),168.+(a.y-168.)*scale+pointer.y*(2.+abs(a.x-120.)/52.));vec2 bb=vec2(120.+(b.x-120.)*scale+pointer.x*(2.+abs(b.y-168.)/65.),168.+(b.y-168.)*scale+pointer.y*(2.+abs(b.x-120.)/52.));float q=(x0+x1)*.5,seed=float(j),pkt=packet(q,j,travel);float idle=.13*pow(.5+.5*cos(q*6.2831853*1.8-uTime.x*1.9*uConfig2.z+seed*.91),6.);float weight=clamp(.15+.36*pow(sin(3.14159265*q),.72)*(.45+.55*pow(cos(q*4.5+seed*.55+uTime.x*.12),2.))+pkt*.24+idle,0.,.65);float centre=-.28+1.65*travel-(seed-8.5)*.012,head=-.25+(1.65+.055*(.5+.5*sin(seed*2.4)))*travel-.055*(.5+.5*sin(seed*2.4)),echoHead=-.48+1.85*travel-.055*(.5+.5*sin(seed*2.4));float primary=exp(-pow((q-head)/(q<head?.20:.075),2.)),secondary=exp(-pow((q-echoHead)/.12,2.));float strength=playing>.5&&elapsed>draw?pow(max(0.,1.-travel),.42)*(primary+.52*secondary*uConfig2.w):0.;float gathering=charge*.22*pow(.5+.5*cos(q*6.2831853-seed*.3),2.);float lum=clamp((strength+gathering)*uConfig2.y*uMotion.y*uMotion.z,0.,1.);float visible=(vis(aa)+vis(bb))*.5;float alpha,width;vec4 color;if(lum>.045&&visible>.02){float bin=clamp(floor(lum*visible*8.),0.,7.);alpha=(bin+1.)/8.*visible;width=.55+bin*.10;color=uAccent;}else{float bin=clamp(floor(weight*11.*1.18),0.,11.);alpha=min(1.,(.09+.88*pow(bin/11.,1.1))*uMotion.y*visible);width=.55+bin*.055;color=uBase;}vec2 d=bb-aa;float len=max(length(d),.0001);vec2 tangent=d/len,normal=vec2(-tangent.y,tangent.x);vec2 qv[6]=vec2[6](vec2(0.,-1.),vec2(0.,1.),vec2(1.,1.),vec2(0.,-1.),vec2(1.,1.),vec2(1.,-1.));vec2 c=qv[corner];float radius=width*.5;float pad=radius+288./uRect.z;vec2 p=mix(aa,bb,c.x)+tangent*((c.x*2.-1.)*pad)+normal*c.y*pad;vec2 px=uRect.xy+vec2((p.x+24.)*uRect.z/288.,(p.y+33.6)*uRect.w/403.2);gl_Position=vec4(px.x/uViewport.x*2.-1.,1.-px.y/uViewport.y*2.,0.,1.);vPoint=vec2(c.x*len+(c.x*2.-1.)*pad,c.y*pad);vLength=len;vRadius=radius;vColor=vec4(color.rgb,alpha*(uBirth.y>.5&&j>=13?sm((uBirth.x-3.5)/.9):1.));}`);
    const fs=compile(gl.FRAGMENT_SHADER,`#version 300 es
      precision highp float;in vec2 vPoint;flat in float vLength;flat in float vRadius;flat in vec4 vColor;out vec4 outColor;void main(){float x=clamp(vPoint.x,0.,vLength);float dist=length(vec2(vPoint.x-x,vPoint.y));float aa=max(fwidth(dist),.0001);float cov=1.-smoothstep(vRadius-aa,vRadius+aa,dist);float a=vColor.a*cov;outColor=vec4(vColor.rgb*a,a);}`);
    const p=gl.createProgram();gl.attachShader(p,vs);gl.attachShader(p,fs);gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(p));layer.harmonicProgram=p;
    layer.harmonicUniforms=Object.fromEntries(['uViewport','uRect','uTime','uMotion','uConfig','uConfig2','uBase','uAccent'].map(n=>[n,gl.getUniformLocation(p,n)]));
  }

  createContourProgram(){
    const layer=this.canvasLayer,gl=layer.orbitalGl;if(!gl||layer.contourProgram)return;const compile=(type,source)=>{const s=gl.createShader(type);gl.shaderSource(s,this.cardShaderSource(type,source,gl));gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(s));return s;};
    const vs=compile(gl.VERTEX_SHADER,`#version 300 es
      precision highp float;uniform vec2 uViewport;uniform vec4 uRect,uClock,uMotionA,uMotionB,uMotionC,uCore,uViolet,uAccent,uBirth;out vec2 vPoint;flat out float vLength,vRadius;flat out vec4 vColor;
      float sm3(float a,float b,float x){float t=clamp((x-a)/(b-a),0.,1.);return t*t*(3.-2.*t);}
      vec2 curve(float ang,float q){float band=sin(3.14159265*q),c0=cos(ang),s0=sin(ang),power=5.5+uVariation.x*.75,rad=pow(pow(abs(c0),power)+pow(abs(s0),power),-1./power);float twist=ang+(.11+uVariation.y*.05)*band*sin(ang*(2.+uVariation.w*.12)+.75+q*(2.1+uVariation.z*.22)),cx=rad*cos(twist),sy=rad*sin(twist);float fold=band*((7.+uVariation.w*1.8)*sin(ang*(3.+uVariation.x*.16)+.65+q*(3.5+uVariation.y*.24))+(3.2+uVariation.z*.9)*sin(ang*(5.+uVariation.w*.15)-q*(2.8+uVariation.x*.20)));float time=uClock.x,phase=uClock.z>.5?clamp(uClock.y/(1.24*uMotionB.x*uMotionB.y),0.,1.)*4.*uMotionB.z:0.;float launchPulse=uClock.z>.5?pow(max(0.,sin(3.14159265*clamp(uClock.y/(1.24*uMotionB.x*uMotionB.y),0.,1.))),1.36)*uMotionA.z:0.;float birthPulse=uBirth.y>.5?exp(-pow((uBirth.x-3.65)/.43,2.)):0.;float pulse=max(launchPulse,birthPulse);float drift=band*(1.8*sin(ang*3.+q*3.5-time*.72)+.85*sin(ang*5.-q*2.8+time*.48));float wave=drift*(1.-.65*pulse)+pulse*1.2*(12.+q*21.)*(.55+.45*sin(ang*3.+q*5.-phase*3.-uBirth.x*9.));float asym=band*5.5*(uVariation.z*sin(ang+q*2.1)+uVariation.w*cos(ang*2.2-q*1.6));float ra=112.-28.*pow(q,1.14),rb=158.-31.*pow(q,1.14);float bx=4.+7.*band*sin(ang+.5),by=4.+7.*band*cos(ang-.4);vec2 point=vec2((ra+fold+wave+asym)*cx,(rb+fold*1.1+wave+asym*.72)*sy);if(uBirth.y>.5){float bp=sm3(.15+(1.-q)*.8,2.15+(1.-q)*.65,uBirth.x),scale=.22+.78*bp,rotation=(1.-bp)*(-.8+q*.7);float co=cos(rotation),si=sin(rotation);point=mat2(co,-si,si,co)*point*scale;}return vec2(120.+point.x+uClock.w*1.26*uMotionA.w*bx,168.+point.y+uMotionA.x*1.26*uMotionA.w*by);}
      void main(){int inst=gl_InstanceID,pass=inst/4800,j=(inst/200)%24,k=inst%200,corner=gl_VertexID%6;float q=float(j)/23.,a0=float(k)/200.*6.2831853,a1=float(k+1)/200.*6.2831853;vec2 p0=curve(a0,q),p1=curve(a1,q);float phase=uClock.z>.5?clamp(uClock.y/(1.24*uMotionB.x*uMotionB.y),0.,1.)*4.*uMotionB.z:0.;float launchPulse=uClock.z>.5?pow(max(0.,sin(3.14159265*clamp(uClock.y/(1.24*uMotionB.x*uMotionB.y),0.,1.))),1.36)*uMotionA.z:0.;float pulse=max(launchPulse,uBirth.y>.5?exp(-pow((uBirth.x-3.65)/.43,2.)):0.);float bp=sm3(.15+(1.-q)*.8,2.15+(1.-q)*.65,uBirth.x),birthAlpha=uBirth.y>.5?sm3(0.,.28,bp):1.;float base=.18+.69*pow(sin(3.14159265*float(j+1)/26.),1.2),width=.48+.42*sin(3.14159265*float(j+1)/25.);float glow=max(0.,pulse*(.18+.42*(1.-q))*uMotionC.y),violetMix=pulse*(q<.55?1.:0.)*.95,ab=clamp(uMotionC.x*pulse*(.35+.65*(1.-q)),0.,1.2);vec4 color;float alpha,scaleWidth=1.;if(pass==0){color=violetMix>.18?(uMotionC.w>.5?uAccent:uViolet):uCore;alpha=clamp((base+glow*.22)*uMotionA.y,0.,.98)*birthAlpha;}else if(pass==1){color=vec4(1.,1.,1.,1.);alpha=clamp(((uMotionC.z>.5?.10:.055)+base*.05+glow*.19)*uMotionA.y,0.,.42)*birthAlpha;scaleWidth=2.1;}else if(pass==2){color=vec4(1.,.36,.61,1.);alpha=ab*.12*birthAlpha;scaleWidth=.65;p0.x+=ab*.7;p1.x+=ab*.7;}else{color=vec4(.28,.63,1.,1.);alpha=ab*.10*birthAlpha;scaleWidth=.65;p0.x-=ab*.6;p1.x-=ab*.6;}vec2 d=p1-p0;float len=max(length(d),.0001);vec2 tangent=d/len,n=vec2(-tangent.y,tangent.x),corners[6]=vec2[6](vec2(0.,-1.),vec2(0.,1.),vec2(1.,1.),vec2(0.,-1.),vec2(1.,1.),vec2(1.,-1.));vec2 c=corners[corner];float radius=width*scaleWidth*.5;float pad=radius+288./uRect.z;vec2 p=mix(p0,p1,c.x)+tangent*((c.x*2.-1.)*pad)+n*c.y*pad;vec2 xy=uRect.xy+vec2((p.x+24.)*uRect.z/288.,(p.y+33.6)*uRect.w/403.2);gl_Position=vec4(xy.x/uViewport.x*2.-1.,1.-xy.y/uViewport.y*2.,0.,1.);vPoint=vec2(c.x*len+(c.x*2.-1.)*pad,c.y*pad);vLength=len;vRadius=radius;vColor=vec4(color.rgb,alpha);}`);
    const fs=compile(gl.FRAGMENT_SHADER,`#version 300 es
      precision highp float;in vec2 vPoint;flat in float vLength,vRadius;flat in vec4 vColor;out vec4 outColor;void main(){float x=clamp(vPoint.x,0.,vLength),d=length(vec2(vPoint.x-x,vPoint.y)),aa=max(fwidth(d),.0001),cov=1.-smoothstep(vRadius-aa,vRadius+aa,d),a=vColor.a*cov;outColor=vec4(vColor.rgb*a,a);}`);const p=gl.createProgram();gl.attachShader(p,vs);gl.attachShader(p,fs);gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(p));layer.contourProgram=p;layer.contourUniforms=Object.fromEntries(['uViewport','uRect','uClock','uMotionA','uMotionB','uMotionC','uCore','uViolet','uAccent'].map(n=>[n,gl.getUniformLocation(p,n)]));return true;
  }

  cardShaderSource(type, source, gl) { if (this.launchGpu) return this.launchGpu.shader(type, source, gl); return source.replace('precision highp float;', 'precision highp float; uniform vec4 uVariation;'); }

  ensureSharedGpu() { this.createOrbitalLayer(); return Boolean(this.canvasLayer?.orbitalGl); }

  startResonance(timeline, onFinish) { return this.resonanceV6?.start(timeline, onFinish) || false; }
  resolveResonance() { this.resonanceV6?.resolve(); this.wake(); }

  scissorCard(gl, canvas, x, y, width, height, sourceCanvas) {
    // Event energy belongs to the shared viewport and may radiate beyond a card.
    if (sourceCanvas?.__dreamerLaunch?.burst > .001) {
      gl.disable(gl.SCISSOR_TEST);
      return;
    }
    gl.enable(gl.SCISSOR_TEST);
    const left = Math.max(0, Math.floor(x));
    const top = Math.max(0, Math.floor(y));
    const right = Math.min(canvas.width, Math.ceil(x + width));
    const bottom = Math.min(canvas.height, Math.ceil(y + height));
    gl.scissor(left, canvas.height - bottom, Math.max(0, right - left), Math.max(0, bottom - top));
  }

  renderOrbitalBatch() {
    const layer = this.canvasLayer, gl = layer?.orbitalGl, canvas = layer?.orbitalCanvas;
    if (!gl || !canvas) { this.orbitalLength = 0; return; }
    try { this.atmosphere.updateField(gl,canvas,performance.now(),this.reducedMotion.matches); }
    catch (error) { this.atmosphere.fail(error,gl,canvas); }
    this.launchGpu?.begin(gl, canvas);
    gl.disable(gl.SCISSOR_TEST); gl.viewport(0,0,canvas.width,canvas.height); gl.clearColor(0,0,0,0); gl.clear(gl.COLOR_BUFFER_BIT);
    const count = this.orbitalLength / 10;
    if (count) {
      gl.useProgram(layer.orbitalProgram); gl.uniform2f(layer.orbitalViewport,canvas.width,canvas.height); gl.bindVertexArray(layer.orbitalVao); gl.bindBuffer(gl.ARRAY_BUFFER,layer.orbitalBufferObject);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA); gl.enable(gl.SCISSOR_TEST);
      for (let runIndex = 0; runIndex < this.orbitalRuns.length; runIndex++) {
        const run = this.orbitalRuns[runIndex];
        const start = run.start, end = this.orbitalRuns[runIndex + 1]?.start ?? count;
        if (end <= start) continue;
        const rect = layer.frameRects?.get(run.canvas) || run.canvas.getBoundingClientRect();
        const root = layer.frameRootRect || canvas.getBoundingClientRect();
        const x = (rect.left - root.left) * layer.dpr, y = (rect.top - root.top) * layer.dpr;
        this.scissorCard(gl, canvas, x, y, rect.width * layer.dpr, rect.height * layer.dpr, run.canvas);
        this.launchGpu?.card(gl, layer.orbitalProgram, run.canvas, [x, y, rect.width * layer.dpr, rect.height * layer.dpr]);
        gl.bufferData(gl.ARRAY_BUFFER, this.orbitalData.subarray(start * 10, end * 10), gl.DYNAMIC_DRAW);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, end - start);
      }
      gl.disable(gl.SCISSOR_TEST);
    }
    this.orbitalLength = 0; this.orbitalRuns.length = 0; this.orbitalTransform = null;
  }

  renderFieldBatch() {
    const layer=this.canvasLayer,gl=layer?.orbitalGl,canvas=layer?.orbitalCanvas;if(!gl||!canvas||!layer.fieldProgram){this.fieldLength=0;return;}
    const count=this.fieldLength/32;if(count){gl.useProgram(layer.fieldProgram);gl.uniform2f(layer.fieldViewport,canvas.width,canvas.height);gl.bindVertexArray(layer.fieldVao);gl.bindBuffer(gl.ARRAY_BUFFER,layer.fieldBuffer);gl.bufferData(gl.ARRAY_BUFFER,this.fieldData.subarray(0,this.fieldLength),gl.DYNAMIC_DRAW);gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);gl.enable(gl.SCISSOR_TEST);for(let i=0;i<this.fieldLength;i+=32){const a=this.fieldData;this.launchGpu?.card(gl,layer.fieldProgram,this.gpuCards.field[i/32],a.subarray(i,i+4));this.scissorCard(gl,canvas,a[i],a[i+1],a[i+2],a[i+3],this.gpuCards.field[i/32]);for(let location=0;location<8;location++)gl.vertexAttribPointer(location,4,gl.FLOAT,false,128,i*4+location*16);gl.drawArraysInstanced(gl.TRIANGLES,0,6,1);}gl.disable(gl.SCISSOR_TEST);}this.fieldLength=0;
  }

  renderHarmonicBatch(){
    const layer=this.canvasLayer,gl=layer?.orbitalGl,canvas=layer?.orbitalCanvas;if(!gl||!canvas||!layer.harmonicProgram){this.harmonicLength=0;return;}
    const u=layer.harmonicUniforms;gl.useProgram(layer.harmonicProgram);gl.uniform2f(u.uViewport,canvas.width,canvas.height);gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
    gl.enable(gl.SCISSOR_TEST);for(let i=0;i<this.harmonicLength;i+=32){const c=this.harmonicData;this.launchGpu?.card(gl,layer.harmonicProgram,this.gpuCards.harmonic[i/32],c.subarray(i,i+4));this.scissorCard(gl,canvas,c[i],c[i+1],c[i+2],c[i+3],this.gpuCards.harmonic[i/32]);gl.uniform4f(u.uRect,c[i],c[i+1],c[i+2],c[i+3]);gl.uniform4f(u.uTime,c[i+4],c[i+5],c[i+6],c[i+8]);gl.uniform4f(u.uMotion,c[i+7],c[i+9],c[i+10],c[i+11]);gl.uniform4f(u.uConfig,c[i+16],c[i+17],c[i+18],c[i+19]);gl.uniform4f(u.uConfig2,c[i+20],c[i+21],c[i+22],c[i+14]);gl.uniform4f(u.uBase,c[i+24],c[i+25],c[i+26],1);gl.uniform4f(u.uAccent,c[i+28],c[i+29],c[i+30],1);gl.drawArraysInstanced(gl.TRIANGLES,0,6,18*220);}gl.disable(gl.SCISSOR_TEST);
    this.harmonicLength=0;
  }

  renderContourBatch(){
    const layer=this.canvasLayer,gl=layer?.orbitalGl,canvas=layer?.orbitalCanvas;if(!gl||!canvas||!layer.contourProgram){this.contourLength=0;return;}const u=layer.contourUniforms;gl.useProgram(layer.contourProgram);gl.uniform2f(u.uViewport,canvas.width,canvas.height);gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
    gl.enable(gl.SCISSOR_TEST);for(let i=0;i<this.contourLength;i+=32){const c=this.contourData;this.launchGpu?.card(gl,layer.contourProgram,this.gpuCards.contour[i/32],c.subarray(i,i+4));this.scissorCard(gl,canvas,c[i],c[i+1],c[i+2],c[i+3],this.gpuCards.contour[i/32]);gl.uniform4f(u.uRect,c[i],c[i+1],c[i+2],c[i+3]);gl.uniform4f(u.uClock,c[i+4],c[i+5],c[i+6],c[i+7]);gl.uniform4f(u.uMotionA,c[i+8],c[i+9],c[i+10],c[i+11]);gl.uniform4f(u.uMotionB,c[i+12],c[i+13],c[i+14],c[i+15]);gl.uniform4f(u.uMotionC,c[i+16],c[i+17],c[i+18],c[i+19]);gl.uniform4f(u.uCore,c[i+20],c[i+21],c[i+22],1);gl.uniform4f(u.uViolet,c[i+24],c[i+25],c[i+26],1);gl.uniform4f(u.uAccent,c[i+28],c[i+29],c[i+30],1);gl.drawArraysInstanced(gl.TRIANGLES,0,6,24*200*4);}gl.disable(gl.SCISSOR_TEST);this.contourLength=0;
  }

  renderSignalBatch(){const l=this.canvasLayer,gl=l?.orbitalGl,c=l?.orbitalCanvas;if(!gl||!c||!l.signalProgram){this.signalLength=0;return;}const u=l.signalUniforms;gl.useProgram(l.signalProgram);gl.uniform2f(u.uViewport,c.width,c.height);gl.bindVertexArray(l.signalVao);gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);gl.enable(gl.SCISSOR_TEST);for(let i=0;i<this.signalLength;i+=44){const a=this.signalData;this.launchGpu?.card(gl,l.signalProgram,this.gpuCards.signal[i/44],a.subarray(i,i+4));this.scissorCard(gl,c,a[i],a[i+1],a[i+2],a[i+3],this.gpuCards.signal[i/44]);gl.uniform4f(u.uRect,a[i],a[i+1],a[i+2],a[i+3]);gl.uniform4f(u.uClock,a[i+4],a[i+5],a[i+6],a[i+7]);gl.uniform4f(u.uMotionA,a[i+9],a[i+12],a[i+14],a[i+8]);gl.uniform4f(u.uMotionB,a[i+16],a[i+13],a[i+15],a[i+10]);gl.uniform4f(u.uConfig,a[i+18],a[i+11],a[i+19],a[i+17]);gl.uniform4f(u.uBase,a[i+24],a[i+25],a[i+26],a[i+27]);gl.uniform4f(u.uAccent,a[i+28],a[i+29],a[i+30],1);gl.uniform1f(u.uBackFace,a[i+32]);gl.drawArraysInstanced(gl.TRIANGLES,0,6,l.signalNodeCount);}gl.disable(gl.SCISSOR_TEST);this.signalLength=0;}

  canvasContextFor(canvas, surface = 'main') {
    if (!this.canvasLayer) return canvas.getContext('2d', { alpha: true, desynchronized: true });
    const layer = this.canvasLayer, ctx = surface === 'glow' ? layer.glowCtx : layer.ctx;
    canvas.__dreamerSharedCanvas = true;
    canvas.__dreamerBreatheElapsed = 0;
    canvas.dataset.dreamerShared = 'true';
    return new Proxy(ctx, {
      get(target, property) {
        if (property === 'canvas') return canvas;
        const value = Reflect.get(target, property, target);
        if (property === 'setTransform') return (a, b, c, d, e, f) => {
          const rect = layer.frameRects?.get(canvas) || canvas.getBoundingClientRect(), root = layer.frameRootRect || layer.canvas.getBoundingClientRect(), dpr = layer.dpr;
          const baseWidth = canvas.width / dpr || rect.width, baseHeight = canvas.height / dpr || rect.height;
          const sx = rect.width / baseWidth, sy = rect.height / baseHeight;
          const scale = canvas.classList.contains('field-canvas') ? 1 + .006 * (1 - Math.cos(canvas.__dreamerBreatheElapsed * Math.PI * 2 / 7.8)) : 1;
          const xScale = sx * scale, yScale = sy * scale;
          target.setTransform(a * xScale, b * xScale, c * yScale, d * yScale, (rect.left - root.left) * dpr + e * xScale, (rect.top - root.top) * dpr + f * yScale);
        };
        if (property === 'clearRect') return surface === 'glow' ? value.bind(target) : () => {};
        return typeof value === 'function' ? value.bind(target) : value;
      },
      set(target, property, value) {
        if (property === 'globalAlpha' && canvas.classList.contains('field-canvas')) value *= .97 - .03 * Math.cos(canvas.__dreamerBreatheElapsed * Math.PI * 2 / 7.8);
        return Reflect.set(target, property, value, target);
      },
    });
  }

  beginCanvasCard(canvas, surface = 'main') {
    if (!this.canvasLayer || !canvas?.__dreamerSharedCanvas) return null;
    const { dpr, canvas: sharedCanvas } = this.canvasLayer;
    const ctx = surface === 'glow' ? this.canvasLayer.glowCtx : this.canvasLayer.ctx;
    const rect = this.canvasLayer.frameRects?.get(canvas) || canvas.getBoundingClientRect(), root = this.canvasLayer.frameRootRect || sharedCanvas.getBoundingClientRect();
    const x1 = Math.max(rect.left, root.left), y1 = Math.max(rect.top, root.top), x2 = Math.min(rect.right, root.right), y2 = Math.min(rect.bottom, root.bottom);
    const left = (x1 - root.left) * dpr, top = (y1 - root.top) * dpr;
    ctx.save();
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; ctx.filter = 'none';
    ctx.lineWidth = 1; ctx.strokeStyle = '#000'; ctx.fillStyle = '#000'; ctx.lineCap = 'butt'; ctx.lineJoin = 'miter';
    ctx.shadowBlur = 0; ctx.shadowColor = 'transparent'; ctx.setLineDash([]);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.beginPath(); ctx.rect(left, top, Math.max(0, x2 - x1) * dpr, Math.max(0, y2 - y1) * dpr); ctx.clip();
    return () => ctx.restore();
  }

  clearCanvasLayer() {
    if (!this.canvasLayer) return;
    const { ctx, canvas } = this.canvasLayer;
    this.canvasLayer.glowDirty = false;
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height); ctx.restore();
    const glowCtx = this.canvasLayer.glowCtx, glowCanvas = this.canvasLayer.glowCanvas;
    glowCtx.save(); glowCtx.setTransform(1, 0, 0, 1, 0, 0); glowCtx.clearRect(0, 0, glowCanvas.width, glowCanvas.height); glowCtx.restore();
  }

  compositeGlow() {
    if (!this.canvasLayer?.glowDirty) return;
    const { ctx, glowCanvas, canvas, glowCtx } = this.canvasLayer;
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.filter = 'blur(1px)'; ctx.drawImage(glowCanvas, 0, 0, canvas.width, canvas.height); ctx.restore();
    glowCtx.save(); glowCtx.setTransform(1, 0, 0, 1, 0, 0); glowCtx.clearRect(0, 0, glowCanvas.width, glowCanvas.height); glowCtx.restore();
    this.canvasLayer.glowDirty = false;
  }

  wake() {
    if (this.disposed || this.raf || document.hidden || this.reducedMotion.matches && !this.launchGpu && !this.atmosphere.active) return;
    this.raf = requestAnimationFrame(now => this.frame(now));
  }

  frame(now) {
    this.raf = 0;
    const frameStart = performance.now();
    // These arrays are the per-frame lookup table used to associate each GPU
    // submission with its source card. Retaining entries across frames made
    // their indices drift after a form/theme remount or card removal, and kept
    // detached canvases (and their LaunchState objects) alive indefinitely.
    // Rebuild the table from the cards actually submitted in this frame.
    for (const cards of Object.values(this.gpuCards)) cards.length = 0;
    // The shared card canvases are fixed to the window rather than descendants
    // of #content, so the startup overlay's visibility rule cannot cover them.
    // While the identity is on screen, render only Resonance into the shared
    // GPU canvas; restore the library renderer as soon as the exit fade starts.
    const resonanceState = this.resonanceV6?.state;
    const resonanceCoveringLibrary = Boolean(resonanceState && !resonanceState.exiting && (resonanceState.active || resonanceState.holding));
    const rawDt = this.last ? Math.max(0, (now - this.last) / 1000) : 0;
    const dt = Math.min(0.05, rawDt);
    this.last = now;
    if (rawDt) this.frameSamples.push(rawDt * 1000);
    this.clock += dt * this.motion.ambientSpeed;
    if (this.canvasLayer) {
      const layer = this.canvasLayer;
      layer.frameRootRect = layer.canvas.getBoundingClientRect();
      layer.frameRects = new Map();
      let hasShared2D = false;
      for (const card of this.cards) if (!resonanceCoveringLibrary && card.visible && !this.previewCardsHidden && card.renderer.canvas?.__dreamerSharedCanvas) {
        layer.frameRects.set(card.renderer.canvas, card.renderer.canvas.getBoundingClientRect());
        if (card.renderer.shared2d) hasShared2D = true;
      }
      layer.frameHasShared2D = resonanceCoveringLibrary ? false : hasShared2D;
      if (resonanceCoveringLibrary || hasShared2D || layer.has2DPixels) this.clearCanvasLayer();
    }
    let hasVisibleCards = false;
    let maxSceneWork = 0;
    for (const card of this.cards) {
      if (!resonanceCoveringLibrary && card.visible && !this.previewCardsHidden) {
        hasVisibleCards = true;
        const sceneStart = performance.now();
        if (card.renderer.canvas?.__dreamerSharedCanvas) card.renderer.canvas.__dreamerBreatheElapsed += dt;
        const restoreCanvasState = card.renderer.shared2d ? this.beginCanvasCard(card.renderer.canvas) : null;
        const restoreGlowState = card.renderer.shared2DGlow ? this.beginCanvasCard(card.renderer.canvas, 'glow') : null;
        try { card.update(this.clock, dt, this.motion, now); }
        finally { restoreGlowState?.(); restoreCanvasState?.(); }
        maxSceneWork = Math.max(maxSceneWork, performance.now() - sceneStart);
      }
    }
    if (this.canvasLayer) {
      if (resonanceCoveringLibrary) {
        const { orbitalGl: gl, orbitalCanvas: canvas } = this.canvasLayer;
        if (gl && canvas) {
          gl.disable(gl.SCISSOR_TEST); gl.viewport(0, 0, canvas.width, canvas.height);
          gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
          if (resonanceState.active) {
            try { this.resonanceV6.draw(gl, canvas, dt); }
            catch (error) { console.warn('Resonance frame failed; using static identity.', error); this.resonanceV6.reduce(); }
          }
        }
        for (const cards of Object.values(this.gpuCards)) cards.length = 0;
        this.orbitalLength = this.contourLength = this.harmonicLength = this.signalLength = this.fieldLength = 0;
        this.orbitalRuns.length = 0;
      } else {
        this.renderOrbitalBatch();
        this.renderContourBatch();
        this.renderHarmonicBatch();
        this.renderSignalBatch();
        this.renderFieldBatch();
        if (this.canvasLayer.orbitalGl) this.launchGpu?.finish(this.canvasLayer.orbitalGl, this.canvasLayer.orbitalCanvas);
        if (this.canvasLayer.orbitalGl) try { this.atmosphere.compose(this.canvasLayer.orbitalGl, this.canvasLayer.orbitalCanvas); }
        catch (error) { this.atmosphere.fail(error,this.canvasLayer.orbitalGl,this.canvasLayer.orbitalCanvas); }
        if (this.canvasLayer.orbitalGl) this.launchGpu?.renderIdentityMaskDebug(this.canvasLayer.orbitalGl,this.canvasLayer.orbitalCanvas);
        if (this.canvasLayer.orbitalGl && this.resonanceV6?.state.active) {
          try { this.resonanceV6.draw(this.canvasLayer.orbitalGl,this.canvasLayer.orbitalCanvas,dt); }
          catch (error) { console.warn('Resonance frame failed; using static identity.',error); this.resonanceV6.reduce(); }
        }
        if (this.canvasLayer.frameHasShared2D) this.compositeGlow();
        for (const card of this.cards) if (card.visible && card.renderer.afterGlow) {
          const restore = this.beginCanvasCard(card.renderer.canvas);
          try { card.renderer.afterGlow(); } finally { restore?.(); }
        }
      }
      if (this.canvasLayer.frameHasShared2D) this.canvasLayer.has2DPixels = true;
      else if (this.canvasLayer.has2DPixels) this.canvasLayer.has2DPixels = false;
      this.canvasLayer.frameRects = null;
      this.canvasLayer.frameRootRect = null;
    }
    const work = performance.now() - frameStart;
    this.workSamples.push(work);
    this.sceneWorkSamples.push(maxSceneWork);
    const themeSamples = this.themeWorkSamples[document.documentElement.dataset.theme] || this.themeWorkSamples.dark;
    themeSamples.push(work);
    this.frameDurations.push(now - (this.previousFrame ?? now));
    this.previousFrame = now;
    if (this.frameSamples.length > 240) this.frameSamples.shift();
    if (this.workSamples.length > 240) this.workSamples.shift();
    if (this.frameDurations.length > 240) this.frameDurations.shift();
    if (this.sceneWorkSamples.length > 240) this.sceneWorkSamples.shift();
    for (const samples of Object.values(this.themeWorkSamples)) if (samples.length > 240) samples.shift();
    let animate = !this.reducedMotion.matches;
    if (!animate && this.launchGpu) for (const card of this.cards) if (card.visible && card.launch?.needsFrame) { animate = true; break; }
    if ((hasVisibleCards || this.atmosphere.active || this.resonanceV6?.state.active) && animate) this.wake();
    else this.last = 0;
  }

  metrics() {
    const percentile = (values, p) => {
      const sorted = [...values].sort((a, b) => a - b);
      return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))] : 0;
    };
    const visible = [...this.cards].filter(card => card.visible);
    const frame = this.frameSamples;
    return {
      fps: frame.length ? 1000 / (frame.reduce((sum, value) => sum + value, 0) / frame.length) : 0,
      frameP50: percentile(frame, .5),
      frameP95: percentile(frame, .95),
      workP50: percentile(this.workSamples, .5),
      workP95: percentile(this.workSamples, .95),
      sceneWorkP95: percentile(this.sceneWorkSamples, .95),
      themeWorkP50: percentile(this.themeWorkSamples[document.documentElement.dataset.theme] || [], .5),
      themeWorkP95: percentile(this.themeWorkSamples[document.documentElement.dataset.theme] || [], .95),
      longTasks: this.longTasks.length,
      heap: performance.memory?.usedJSHeapSize ?? null,
      total: this.cards.size,
      visible: visible.length,
      active: visible.filter(card=>card.active).length,
      created: this.registeredCount,
      disposed: this.disposedCount,
      pendingFrames: Number(Boolean(this.raf)),
      frameIntervalP50: percentile(this.frameDurations,.5),
      frameIntervalP95: percentile(this.frameDurations,.95),
      canvases: visible.filter(card => card.scene.querySelector('canvas')).length,
      sharedCanvasLayers: Number(Boolean(this.canvasLayer)),
      sharedWebglContexts: Number(Boolean(this.canvasLayer?.orbitalGl)),
      sharedGpuPrograms: this.canvasLayer ? ['orbitalProgram','fieldProgram','harmonicProgram','contourProgram','signalProgram'].filter(key=>Boolean(this.canvasLayer[key])).length : 0,
      sharedGpuBuffers: this.canvasLayer ? ['orbitalBufferObject','fieldBuffer','signalBuffer'].filter(key=>Boolean(this.canvasLayer[key])).length : 0,
      gpuQueueCounts: Object.fromEntries(Object.entries(this.gpuCards).map(([form, cards]) => [form, cards.length])),
      sharedResolution: this.canvasLayer ? { dpr: this.canvasLayer.dpr, width: this.canvasLayer.orbitalCanvas?.width || this.canvasLayer.canvas.width, height: this.canvasLayer.orbitalCanvas?.height || this.canvasLayer.canvas.height } : null,
      atmosphere: this.atmosphere.metrics(),
      svgPaths: visible.reduce((sum, card) => sum + card.scene.querySelectorAll('svg path').length, 0),
      canvasStrokes: visible.reduce((sum, card) => sum + (card.renderer.frameCalls ?? 0), 0),
    };
  }

  pauseClock() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.last = 0;
  }

  remove(card) {
    if (!this.cards.has(card)) return;
    this.visibilityObserver?.unobserve(card.scene);
    this.cards.delete(card);
    card.dispose();
    this.disposedCount++;
    if (!this.cards.size && !this.atmosphere.active) this.pauseClock();
  }

  dispose() {
    this.pauseClock();
    this.visibilityObserver?.disconnect();
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.reducedMotion.removeEventListener?.('change', this.onReducedMotion);
    this.metricsObserver?.disconnect();
    for (const card of this.cards) card.dispose();
    this.cards.clear();
    this.canvasLayer?.resizeObserver.disconnect();
    if (this.canvasLayer?.onResize) window.removeEventListener('resize', this.canvasLayer.onResize);
    this.canvasLayer?.canvas.remove();
    const orbital = this.canvasLayer?.orbitalGl;
    if (orbital) {
      this.resonanceV6?.dispose();
      this.atmosphere.dispose(orbital);
      this.launchGpu?.dispose(orbital);
      orbital.deleteVertexArray(this.canvasLayer.orbitalVao);
      orbital.deleteBuffer(this.canvasLayer.orbitalBufferObject);
      orbital.deleteProgram(this.canvasLayer.orbitalProgram);
      if(this.canvasLayer.fieldProgram){orbital.deleteVertexArray(this.canvasLayer.fieldVao);orbital.deleteBuffer(this.canvasLayer.fieldBuffer);orbital.deleteProgram(this.canvasLayer.fieldProgram);}
      if(this.canvasLayer.harmonicProgram)orbital.deleteProgram(this.canvasLayer.harmonicProgram);
      if(this.canvasLayer.contourProgram)orbital.deleteProgram(this.canvasLayer.contourProgram);
      if(this.canvasLayer.signalProgram){orbital.deleteVertexArray(this.canvasLayer.signalVao);orbital.deleteBuffer(this.canvasLayer.signalBuffer);orbital.deleteProgram(this.canvasLayer.signalProgram);}
      orbital.getExtension('WEBGL_lose_context')?.loseContext();
    }
    this.canvasLayer?.orbitalCanvas?.remove();
    this.canvasLayer = null;
    this.disposed = true;
  }
}

export class CardRuntime {
  constructor(engine, scene, title, renderer, index) {
    this.engine = engine;
    this.scene = scene;
    this.title = title;
    this.renderer = renderer;
    this.index = index;
    const identity = scene.dataset.dreamId || scene.dataset.appId || `${scene.dataset.card || title}:${index}`;
    const variation = dreamIdentityVariation(identity);
    this.ambientPhase = variation.phase;
    this.ambientSpeed = variation.ambientSpeed;
    const geometryVariation = scene.dataset.card === 'signal' || scene.dataset.dreamerForm === '02' ? [0, 0, 0, 0] : variation.shape;
    scene.__dreamerVariation = geometryVariation;
    // The library's gentle CSS breathe uses the same stable per-Dream phase as
    // the shared renderer, so remounting a form never synchronises the cards.
    const breathePeriod = 8 / variation.ambientSpeed;
    const breathePhase = ((engine.clock + variation.phase / (Math.PI * 2) * breathePeriod) % breathePeriod + breathePeriod) % breathePeriod;
    scene.style.setProperty('--ambient-breathe-period', `${breathePeriod.toFixed(3)}s`);
    scene.style.setProperty('--ambient-breathe-delay', `${(-breathePhase).toFixed(3)}s`);
    if (renderer.canvas) renderer.canvas.__dreamerVariation = geometryVariation;
    this.visible = true;
    this.active = false;
    this.startedAt = 0;
    this.pointer = { x: 0, y: 0, tx: 0, ty: 0 };
    this.pointerClient = { x: 0, y: 0, inside: false };
    this.eventMotion = {};
    this.dropLevel = 0;
    this.abort = new AbortController();
    const signal = this.abort.signal;
    scene.addEventListener('click', event => {
      if (event.target.closest('[data-card-control]') || this.scene.dataset.launchEnabled === 'true') return;
      this.activate();
    }, { signal });
    scene.addEventListener('pointermove', event => {
      if (event.pointerType === 'touch' || engine.reducedMotion.matches) return;
      // Keep only the newest client-space sample. Layout reads and conversion
      // happen once in the shared frame, using its cached card rectangle.
      this.pointerClient.x = event.clientX;
      this.pointerClient.y = event.clientY;
      this.pointerClient.inside = true;
      engine.wake();
    }, { signal, passive: true });
    scene.addEventListener('pointerleave', () => {
      this.pointerClient.inside = false;
      this.pointer.tx = this.pointer.ty = 0;
      engine.wake();
    }, { signal, passive: true });
    this.engine.register(this);
  }

  enableLaunch(brand) {
    this.launch = new LaunchState(this, brand);
    this.scene.dataset.launchEnabled = 'true';
    this.scene.dataset.launchState = 'idle';
    if (this.renderer.canvas) this.renderer.canvas.__dreamerLaunch = this.launch;
    return this.launch;
  }

  playInteractionBurst(brand = this.launch?.brand) {
    if (!this.launch) return false;
    return this.launch.playInteractionBurst(brand);
  }

  playBirth(replay = false) {
    if (this.birthPlayed && !replay) return false;
    this.birthPlayed = true;
    const reduced = this.engine.reducedMotion.matches;
    this.birth = { active: !reduced, startedAt: 0, elapsed: reduced ? 4.4 : 0, duration: 4.4 };
    if (this.renderer.canvas) this.renderer.canvas.__dreamerBirth = { active: !reduced, elapsed: reduced ? 4.4 : 0, identityReveal: reduced ? 1 : 0 };
    this.scene.dataset.birthState = reduced ? 'settled' : 'pending';
    const identity = this.scene.querySelector('.identity');
    if (identity) { identity.style.opacity = reduced ? '' : '0'; identity.style.transform = reduced ? '' : 'translate(-50%,-50%) scale(.94)'; }
    this.engine.wake();
    return true;
  }

  reactToBirth(delaySeconds) {
    if (this.engine.reducedMotion.matches) return;
    this.birthEcho = { elapsed: 0, delay: delaySeconds };
    this.engine.wake();
  }

  activate() {
    if (this.engine.reducedMotion.matches) return;
    this.active = true;
    this.startedAt = performance.now();
    this.scene.dataset.playing = 'true';
    this.renderer.activate?.(this.engine.clock);
    this.launch?.playInteractionBurst?.(this.launch.brand);
    this.engine.wake();
  }

  update(time, dt, motion, now) {
    const dropTarget = this.scene.closest('.app-card')?.classList.contains('is-drop-target') ? 1 : 0;
    const reduced = this.engine.reducedMotion.matches;
    const dropRate = reduced ? 1 : 13;
    this.dropLevel = reduced ? dropTarget : this.dropLevel + (dropTarget - this.dropLevel) * (1 - Math.exp(-Math.max(0, dt) * dropRate));
    if (Math.abs(dropTarget - this.dropLevel) < .008) this.dropLevel = dropTarget;
    if (this.renderer.canvas) this.renderer.canvas.__dreamerDrop = this.dropLevel;
    if (this.pointerClient.inside) {
      const rect = this.engine.canvasLayer?.frameRects?.get(this.renderer.canvas);
      if (rect?.width > 0 && rect?.height > 0) {
        this.pointer.tx = clamp((this.pointerClient.x - rect.left) / rect.width * 2 - 1, -1, 1);
        this.pointer.ty = clamp((this.pointerClient.y - rect.top) / rect.height * 2 - 1, -1, 1);
      }
    }
    if (this.birthEcho) {
      this.birthEcho.elapsed += Math.max(0, Math.min(dt, .05));
      const phase = (this.birthEcho.elapsed - this.birthEcho.delay) / .32;
      if (this.renderer.canvas) this.renderer.canvas.__dreamerBirthEcho = phase > -3 && phase < 3 ? Math.exp(-phase * phase) * .22 : 0;
      if (phase >= 3) this.birthEcho = null;
    }
    const response = 1 - Math.exp(-14 * motion.hoverResponse * dt);
    this.pointer.x += (this.pointer.tx - this.pointer.x) * response;
    this.pointer.y += (this.pointer.ty - this.pointer.y) * response;
    const elapsed = this.active ? Math.max(0, (now - this.startedAt) / 1000) : 0;
    const launch = this.launch?.update(time, dt, motion);
    let birthState = null;
    let identityReveal = 1;
    if (this.birth) {
      if (this.birth.active && !this.birth.startedAt) {
        this.birth.startedAt = now;
        this.scene.dataset.birthState = 'forming';
      }
      if (this.birth.active) {
        // Advance only while the shared renderer is ticking. This lets birth
        // formation resume at the same point after Dreamer is minimised.
        this.birth.elapsed += Math.max(0, Math.min(dt, 0.05));
        if (this.birth.elapsed >= this.birth.duration) {
          this.birth.elapsed = this.birth.duration;
          this.birth.active = false;
          this.scene.dataset.birthState = 'settled';
          const identity = this.scene.querySelector('.identity');
          if (identity) { identity.style.opacity = ''; identity.style.transform = ''; }
        } else {
          const form = this.scene.dataset.dreamerForm || '01';
          const start = form === '01' || form === '02' ? 1.5 : 1.85;
          const end = form === '01' || form === '02' ? 2.9 : form === '17' ? 2.85 : 2.65;
          const p = Math.max(0, Math.min(1, (this.birth.elapsed - start) / (end - start)));
          const reveal = p * p * (3 - 2 * p);
          identityReveal = reveal;
          const identity = this.scene.querySelector('.identity');
          if (identity) { identity.style.opacity = String(reveal); identity.style.transform = `translate(-50%,-50%) scale(${.94 + .06 * reveal})`; }
        }
      }
      if (this.renderer.canvas) this.renderer.canvas.__dreamerBirth = { active: this.birth.active, elapsed: this.birth.elapsed, identityReveal: this.birth.active ? identityReveal : 1 };
      birthState = this.birth;
    }
    if (launch && this.engine.reducedMotion.matches) {
      this.renderer.renderStatic?.(time * (this.ambientSpeed || 1) + this.ambientPhase, motion, this.pointer);
      return;
    }
    const faceBurst = this.scene.dataset.transitioning === 'true';
    const launchBurst = launch?.active && !faceBurst;
    let renderMotion = launch && !faceBurst ? launch.motion : motion;
    if (this.active && this.launch && renderMotion) {
      Object.assign(this.eventMotion, renderMotion, { accentMode: 'custom', accentColor: this.launch.brand });
      renderMotion = this.eventMotion;
    }
    const ambientTime = time * (this.ambientSpeed || 1) + this.ambientPhase;
    const keepActive = this.renderer.update(ambientTime, launch && !faceBurst ? launch.dt : dt, renderMotion, this.pointer, launchBurst ? launch.elapsed : elapsed, launchBurst || this.active, birthState);
    if (!keepActive && this.active) {
      this.active = false;
      this.scene.dataset.playing = 'false';
    }
  }

  renderStatic() {
    this.active = false;
    this.scene.dataset.playing = 'false';
    const restore = this.renderer.shared2d ? this.engine.beginCanvasCard(this.renderer.canvas) : null;
    const restoreGlow = this.renderer.shared2DGlow ? this.engine.beginCanvasCard(this.renderer.canvas, 'glow') : null;
    try { this.renderer.renderStatic?.(this.engine.clock * (this.ambientSpeed || 1) + this.ambientPhase, this.engine.motion, this.pointer); }
    finally { restoreGlow?.(); restore?.(); }
    if (this.renderer.shared2DGlow) {
      this.engine.compositeGlow();
      const afterRestore = this.engine.beginCanvasCard(this.renderer.canvas);
      try { this.renderer.afterGlow?.(); } finally { afterRestore?.(); }
    }
  }

  dispose() {
    this.abort.abort();
    this.renderer.dispose?.();
  }
}
