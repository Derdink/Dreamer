import { CARD_MOTION_CONFIGS } from './card-configs.js';

const approach = (value, target, dt, rate) => target + (value - target) * Math.exp(-dt * rate);
const ease = x => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };

// Launch state is advanced by CardRuntime's existing frame scheduler.
export class LaunchState {
  constructor(runtime, brand = '#9c72ff') {
    this.runtime = runtime;
    this.state = 'idle';
    this.charge = this.colour = this.burst = this.speed = 0;
    this.clock = runtime.engine.clock;
    this.age = 0;
    this.brand = brand;
    this.motion = {};
    this.enteredAt = performance.now();
    this.frame = {};
    this.brandKey = '';
    this.faultMode = 'none';
    this.faultReason = '';
    this.faultLevel = 0;
    this.glitch = 0;
    this.faultClock = Math.random() * 37;
    this.faultSeed = Math.random() * 1000;
    this.faultPulseAt = performance.now() + 3000 + Math.random() * 3000;
    this.faultPulseStart = 0;
    this.recoveryStart = 0;
    this.recoveryFrom = 0;
    this.interactionBurst = null;
  }

  playInteractionBurst(brand = this.brand) {
    if (this.runtime.engine.reducedMotion.matches || this.faultMode !== 'none') return false;
    this.brand = brand || this.brand;
    this.brandKey = '';
    this.interactionBurst = { startedAt: performance.now(), duration: .82 };
    this.runtime.engine.wake();
    return true;
  }

  setFault(mode = 'none', reason = '') {
    const now = performance.now();
    if ((mode === 'failed' ? 'failed' : 'unable') === this.faultMode && mode !== 'recovering' && mode !== 'none') {
      this.faultReason = reason || this.faultReason;
      return;
    }
    if (mode === 'recovering' || mode === 'none') {
      if (this.faultMode === 'none') return;
      this.faultMode = 'recovering';
      this.faultReason = '';
      this.recoveryStart = now;
      this.recoveryFrom = this.faultLevel || 1;
      this.runtime.scene.dataset.faultState = 'recovering';
    } else {
      this.faultMode = mode === 'failed' ? 'failed' : 'unable';
      this.faultReason = reason || '';
      this.faultLevel = 1;
      this.faultPulseAt = now + 3000 + Math.random() * 3000;
      this.faultPulseStart = 0;
      this.runtime.scene.dataset.faultState = this.faultMode;
    }
    this.runtime.engine.wake();
  }

  set(state) {
    const allowed = { idle: ['launching', 'running', 'failed'], launching: ['running', 'stopping', 'failed', 'idle'], running: ['stopping', 'failed', 'idle'], stopping: ['idle', 'running'], failed: ['idle', 'running'] };
    if (!allowed[this.state]?.includes(state)) return false;
    this.state = state;
    this.age = 0;
    this.enteredAt = performance.now();
    this.runtime.scene.dataset.launchState = state;
    this.runtime.engine.wake();
    return true;
  }

  get needsFrame() {
    if (this.interactionBurst) return true;
    if (this.faultMode === 'recovering') return true;
    if (this.faultMode === 'unable' || this.faultMode === 'failed') return !this.runtime.engine.reducedMotion.matches;
    // Keep the fully charged form alive while the real process is starting.
    if (this.state === 'launching') return true;
    if (this.state === 'running') return this.age < 3 || this.colour < .999;
    return this.state === 'stopping' || this.state === 'failed';
  }

  update(time, dt, base) {
    this.age = (performance.now() - this.enteredAt) / 1000;
    if (this.state === 'launching' && this.simulation && this.age >= this.simulation.after) {
      const outcome = this.simulation.outcome;
      this.simulation = null;
      this.set(outcome === 'success' ? 'running' : 'failed');
    }
    const reduced = this.runtime.engine.reducedMotion.matches;
    this.faultClock += dt;
    if (this.faultMode === 'unable') {
      const now = performance.now();
      if (!reduced && now >= this.faultPulseAt) {
        this.faultPulseStart = now;
        this.faultPulseAt = now + 3000 + Math.random() * 3000;
      }
      const pulseAge = this.faultPulseStart ? (now - this.faultPulseStart) / 1000 : 10;
      this.glitch = reduced ? 0 : pulseAge < .72 ? Math.sin(Math.PI * pulseAge / .72) ** .55 : 0;
      this.faultLevel = 1;
    } else if (this.faultMode === 'failed') {
      const t = this.faultClock + this.faultSeed;
      this.glitch = reduced ? 0 : .28 + .35 * (Math.sin(t * 4.7) * .5 + .5) + .32 * (Math.sin(t * 11.3 + Math.sin(t * 1.9)) * .5 + .5);
      this.faultLevel = 1;
    } else if (this.faultMode === 'recovering') {
      const p = Math.min(1, (performance.now() - this.recoveryStart) / 620);
      this.faultLevel = this.recoveryFrom * (1 - ease(p));
      this.glitch = reduced ? 0 : (1 - p) * .18;
      if (p >= 1) {
        this.faultMode = 'none'; this.faultLevel = 0; this.glitch = 0;
        this.runtime.scene.dataset.faultState = 'none';
      }
    } else { this.faultLevel = 0; this.glitch = 0; }
    const charging = this.state === 'launching';
    const running = this.state === 'running';
    let interaction = 0, interactionAge = 0;
    if (this.interactionBurst) {
      interactionAge = Math.max(0, (performance.now() - this.interactionBurst.startedAt) / 1000);
      if (interactionAge >= this.interactionBurst.duration) this.interactionBurst = null;
      else interaction = Math.pow(Math.max(0, Math.sin(Math.PI * interactionAge / this.interactionBurst.duration)), .62);
    }
    const ramp = ease(this.age / 1.1);
    this.charge = approach(this.charge, charging ? .2 + .8 * ramp : 0, dt, charging ? 6.5 : 2.8);
    this.colour = approach(this.colour, running ? 1 : 0, dt, running ? 6 : 2.5);
    this.burst = Math.max(running && !reduced ? Math.pow(Math.max(0, Math.sin(Math.PI * Math.min(1, this.age / 1.2))), .45) : 0, reduced ? 0 : interaction);
    this.speed = approach(this.speed, reduced ? 0 : charging ? 8 * this.charge * this.charge : running ? 4 * Math.exp(-this.age * 1.7) : 0, dt, 5);
    if (!reduced) this.clock += dt * base.ambientSpeed * (1 + this.speed);
    if ((this.state === 'failed' || this.state === 'stopping') && this.age > 2.8) this.set('idle');
    const motion = this.motion;
    Object.assign(motion, base);
    const orbital = this.runtime.scene.dataset.card === 'orbital';
    // Each form consumes these existing controls through its own geometry.
    if (!reduced && (charging || running && this.age < 3)) {
      // Orbital already accelerates its travelling heads inside its own integrator.
      // Scaling both its dt and light speed again made heads jump whole revolutions.
      if (!orbital) motion.lightTravelSpeed *= 1 + this.speed;
      motion.releaseEnergy *= 1 + this.burst * 1.6;
      motion.drawStrength *= 1 + this.charge * .35 + this.burst * .35;
      // Brightness is amplified in the shared light pass. Some approved forms also
      // use activationBrightness for displacement, so keep that geometry control intact.
      motion.trailPersistence *= 1 + this.burst * .75;
    }
    const config = CARD_MOTION_CONFIGS[this.runtime.scene.dataset.card] || {};
    const draw = (config.charge ?? config.draw ?? .18) * base.drawDuration;
    let active = false, elapsed = 0;
    if (!reduced && charging) { active = true; elapsed = draw * .86 * this.charge; }
    if (!reduced && running && this.age < 3) { active = true; elapsed = draw + this.age; }
    Object.assign(this.frame, { time: this.clock, dt: orbital ? dt : dt * (1 + this.speed), motion, active, elapsed });
    return this.frame;
  }
}

// Shared light attachments, a half-resolution separable glow and a final composite.
// No per-card filters, contexts, textures, timers, or animation loops.
export class LaunchGpu {
  constructor(engine) { this.engine = engine; this.uniforms = new Map(); this.active = false; this.colorContext = document.createElement('canvas').getContext('2d'); this.identityMaskDebug = window.dreamer?.development === true && new URLSearchParams(location.search).get('identityClearanceDebug') === 'mask'; }

  shader(type, source, gl) {
    // Base Living Light shaders now consume per-card variation directly. Declare
    // it alongside their own uniforms before the original main function so GLSL
    // sees it while compiling that function. Wrapper uniforms are referenced
    // only by the appended wrapper main and may remain below the base function.
    const variedSource = source.replace('precision highp float;', 'precision highp float; uniform vec4 uVariation;');
    if (type === gl.VERTEX_SHADER) {
      return variedSource.replace('void main()', 'void livingLightMain()') + `
        uniform vec4 uLaunch; uniform vec4 uLaunchRect; uniform vec4 uFault;
        void main(){livingLightMain();if(uFault.x>.001&&uFault.y>.001){
          float slice=floor((gl_Position.y+1.)*42.);
          float noise=fract(sin(slice*127.1+uFault.z*31.7+uFault.w*11.3)*43758.5453);
          float gate=step(.58,fract(sin(slice*19.19+uFault.z*8.7+uFault.w)*24634.6345));
          gl_Position.x+=(noise-.5)*gate*uFault.y*.11;
        }if(uLaunch.w>0.){
          vec2 centre=vec2((uLaunchRect.x+uLaunchRect.z*.5)/uViewport.x*2.-1.,1.-(uLaunchRect.y+uLaunchRect.w*.5)/uViewport.y*2.);
          gl_Position.xy=centre+(gl_Position.xy-centre)*(1.+uLaunch.w*.42);
        }}`;
    }
    return variedSource.replace('out vec4 outColor;', 'layout(location=0) out vec4 outColor;')
      .replace('void main()', 'void livingLightMain()') + `
      uniform vec4 uLaunch; uniform vec4 uFault; uniform vec3 uBrand; uniform vec4 uLaunchRect; uniform vec2 uViewport; uniform float uLaunchBack; uniform float uBirthEcho; uniform float uIdentityBirthReveal; uniform float uDrop;
      uniform vec4 uIdentity0; uniform vec4 uIdentity1; uniform vec4 uIdentity2; uniform int uIdentityCount; uniform vec2 uIdentitySize; uniform int uIdentityDebug;
      layout(location=1) out vec4 launchEmission;
      float identityBoxDistance(vec2 point,vec4 shape){
        // Clearance centres are normalised from the card's top-left origin.
        // Match localPx below, which is also measured from that origin.
        vec2 centre=shape.xy*uIdentitySize;
        vec2 halfSize=shape.zw*uIdentitySize;
        vec2 delta=abs(point-centre);
        if(any(greaterThan(delta,halfSize+vec2(5.))))return 1e6;
        float radius=min(6.,min(halfSize.x,halfSize.y)*.38);
        vec2 q=delta-halfSize+radius;
        return length(max(q,vec2(0.)))+min(max(q.x,q.y),0.)-radius;
      }
      void main(){livingLightMain();launchEmission=vec4(0.);
        float energy=max(uLaunch.x,max(uLaunch.y,uLaunch.w));
        float backClearance=1.;
        if(uLaunchBack>.5){
          vec2 p=(vec2(gl_FragCoord.x,uViewport.y-gl_FragCoord.y)-uLaunchRect.xy)/uLaunchRect.zw*vec2(288.,403.2)-vec2(24.,33.6);
          vec2 box=abs(p-vec2(120.,168.))-vec2(102.,94.);
          backClearance=smoothstep(1.12,2.32,1.+length(max(box,vec2(0.)))/8.);
        }
        if(energy>.0001){
          float a=outColor.a;
          vec3 original=outColor.rgb/max(a,.00001);
          float colour=clamp(uLaunch.y+uLaunch.w,0.,1.);
          vec3 ink=mix(original,uBrand,colour);
          float clearance=backClearance;
          float gain=1.+uLaunch.x*4.+uLaunch.y*3.2+uLaunch.w*4.4;
          float opacity=1.-pow(max(0.,1.-a),gain);
          opacity*=clearance;
          outColor=vec4(ink*opacity,opacity);
          float glow=(uLaunch.x*2.+uLaunch.y*1.5+uLaunch.w*2.8)*uLaunch.z;
          launchEmission=vec4(ink*a*glow,a*glow)*clearance;
        }else if(uLaunchBack>.5){outColor*=backClearance;}
        float fault=uFault.x,glitch=uFault.y;
        if(fault>.0001){
          float a=outColor.a;
          if(a>.0001){
            vec3 original=outColor.rgb/max(a,.00001);
            float detail=clamp(dot(original,vec3(.30,.59,.11)),.14,1.);
            vec3 red=uFault.w>.5?vec3(.68,.018,.035):vec3(1.,.012,.025);
            float tear=step(.72,fract(sin(floor(gl_FragCoord.y/3.)*17.13+uFault.z*7.1)*43758.5453));
            float fragment=1.-tear*glitch*.17;
            vec3 ink=red*(.64+.62*detail);
            float chroma=glitch*.035;
            ink=vec3(min(1.,ink.r+chroma),ink.g*(1.-chroma*.7),min(1.,ink.b+chroma*.35));
            float opacity=a*fragment;
            outColor=vec4(ink*opacity,opacity);
            float emission=glitch*detail*.72*backClearance;
            launchEmission=vec4(ink*opacity*emission,opacity*emission);
          }
        }
        outColor.rgb *= 1. + uBirthEcho;
        // Each front-face surface receives up to three cached, independently
        // measured logo/name/tagline regions. Attenuate only Living Light
        // output here; the atmosphere is composited later on its own layer.
        if(uLaunchBack<.5&&uIdentityCount>0){
          vec2 localPx=(vec2(gl_FragCoord.x,uViewport.y-gl_FragCoord.y)-uLaunchRect.xy)/uLaunchRect.zw*uIdentitySize;
          float distanceToIdentity=1e6;
          if(uIdentityCount>0)distanceToIdentity=min(distanceToIdentity,identityBoxDistance(localPx,uIdentity0));
          if(uIdentityCount>1)distanceToIdentity=min(distanceToIdentity,identityBoxDistance(localPx,uIdentity1));
          if(uIdentityCount>2)distanceToIdentity=min(distanceToIdentity,identityBoxDistance(localPx,uIdentity2));
          float identityOpacity=mix(1.,smoothstep(0.,5.,distanceToIdentity),clamp(uIdentityBirthReveal,0.,1.));
          if(uIdentityDebug==1){outColor=vec4(vec3(identityOpacity),1.);launchEmission=vec4(0.);}
          else{outColor*=identityOpacity;launchEmission*=identityOpacity;}
        }
        outColor*=1.-uDrop*.56;
        launchEmission*=1.-uDrop*.56;
      }`;
  }

  card(gl, program, canvas, rect) {
    let u = this.uniforms.get(program);
    if (!u) {
      u = Object.fromEntries(['uLaunch', 'uFault', 'uBrand', 'uLaunchRect', 'uLaunchBack', 'uBirth', 'uBirthEcho', 'uIdentityBirthReveal', 'uIdentity0', 'uIdentity1', 'uIdentity2', 'uIdentityCount', 'uIdentitySize', 'uIdentityDebug', 'uVariation', 'uDrop'].map(n => [n, gl.getUniformLocation(program, n)]));
      this.uniforms.set(program, u);
    }
    const launch = canvas?.__dreamerLaunch;
    const light = canvas?.closest('.scene')?.dataset.theme === 'light';
    gl.uniform4f(u.uLaunch, launch?.charge || 0, launch?.colour || 0, light ? .3 : 1, launch?.burst || 0);
    gl.uniform4f(u.uFault, launch?.faultLevel || 0, launch?.glitch || 0, launch?.faultClock || 0, light ? 1 : 0);
    const birth = canvas?.__dreamerBirth;
    gl.uniform4f(u.uBirth, birth?.elapsed || 0, birth?.active ? 1 : 0, 0, 0);
    gl.uniform1f(u.uBirthEcho, canvas?.__dreamerBirthEcho || 0);
    const birthClearance = birth ? (Number.isFinite(birth.identityReveal) ? birth.identityReveal : birth.active ? 0 : 1) : 1;
    gl.uniform1f(u.uIdentityBirthReveal, Math.max(0, Math.min(1, birthClearance)));
    const hex = launch?.brand || '#9c72ff';
    if (launch && launch.brandKey !== hex) {
      const color = this.colorContext;
      color.fillStyle = '#000000';
      color.fillStyle = hex;
      const value = color.fillStyle;
      const longHex = /^#([\da-f]{6})$/i.exec(value)?.[1];
      const shortHex = /^#([\da-f])([\da-f])([\da-f])$/i.exec(value);
      const rgb = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(value);
      const channels = longHex ? [0, 2, 4].map(i => parseInt(longHex.slice(i, i + 2), 16) / 255)
        : shortHex ? shortHex.slice(1).map(x => parseInt(x + x, 16) / 255)
          : rgb ? rgb.slice(1, 4).map(x => Math.max(0, Math.min(255, Number(x))) / 255) : [164 / 255, 138 / 255, 1];
      launch.brandChannels = channels;
      launch.brandKey = hex;
    }
    const channels = launch?.brandChannels || [0, 0, 0];
    // Scale all channels together, preserving the brand's hue in both themes.
    const scale = light ? .68 : 1;
    gl.uniform3f(u.uBrand, channels[0] * scale, channels[1] * scale, channels[2] * scale);
    gl.uniform4f(u.uLaunchRect, ...rect);
    gl.uniform4f(u.uVariation, ...(canvas?.__dreamerVariation || [0, 0, 0, 0]));
    gl.uniform1f(u.uDrop, canvas?.__dreamerDrop || 0);
    const identity = canvas?.__dreamerIdentityClearance;
    const shapes = identity?.shapes || [];
    gl.uniform1i(u.uIdentityCount, Math.min(shapes.length, 3));
    gl.uniform2f(u.uIdentitySize, ...(identity?.size || [1, 1]));
    gl.uniform1i(u.uIdentityDebug, this.identityMaskDebug ? 1 : 0);
    for (let i = 0; i < 3; i++) gl.uniform4f(u[`uIdentity${i}`], ...(shapes[i] ? [...shapes[i].center, ...shapes[i].half] : [0, 0, 0, 0]));
    const signalOwnsBackClearance = canvas?.closest('.scene')?.dataset.card === 'signal';
    gl.uniform1f(u.uLaunchBack, canvas?.__dreamerBackFace && !signalOwnsBackClearance ? 1 : 0);
  }

  createIdentityDebug(gl) {
    if (this.identityDebugProgram) return;
    const compile=(type,source)=>{const shader=gl.createShader(type);gl.shaderSource(shader,source);gl.compileShader(shader);if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader));return shader;};
    const vs=compile(gl.VERTEX_SHADER,`#version 300 es
      precision highp float;uniform vec2 uViewport;uniform vec4 uRect;void main(){vec2 q[6]=vec2[6](vec2(0.,0.),vec2(0.,1.),vec2(1.,1.),vec2(0.,0.),vec2(1.,1.),vec2(1.,0.));vec2 p=uRect.xy+q[gl_VertexID%6]*uRect.zw;gl_Position=vec4(p.x/uViewport.x*2.-1.,1.-p.y/uViewport.y*2.,0.,1.);}`);
    const fs=compile(gl.FRAGMENT_SHADER,`#version 300 es
      precision highp float;uniform vec2 uViewport,uIdentitySize;uniform vec4 uRect,uIdentity0,uIdentity1,uIdentity2;uniform int uIdentityCount;out vec4 outColor;
      float boxDistance(vec2 point,vec4 shape){vec2 centre=shape.xy*uIdentitySize,halfSize=shape.zw*uIdentitySize,delta=abs(point-centre);if(any(greaterThan(delta,halfSize+vec2(5.))))return 1e6;float radius=min(6.,min(halfSize.x,halfSize.y)*.38);vec2 q=delta-halfSize+radius;return length(max(q,vec2(0.)))+min(max(q.x,q.y),0.)-radius;}
      void main(){vec2 localPx=(vec2(gl_FragCoord.x,uViewport.y-gl_FragCoord.y)-uRect.xy)/uRect.zw*uIdentitySize;float d=1e6;if(uIdentityCount>0)d=min(d,boxDistance(localPx,uIdentity0));if(uIdentityCount>1)d=min(d,boxDistance(localPx,uIdentity1));if(uIdentityCount>2)d=min(d,boxDistance(localPx,uIdentity2));float mask=uIdentityCount>0?smoothstep(0.,5.,d):1.;outColor=vec4(vec3(mask),1.);}`);
    const program=gl.createProgram();gl.attachShader(program,vs);gl.attachShader(program,fs);gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));gl.deleteShader(vs);gl.deleteShader(fs);
    this.identityDebugProgram=program;this.identityDebugVao=gl.createVertexArray();this.identityDebugUniforms=Object.fromEntries(['uViewport','uRect','uIdentitySize','uIdentity0','uIdentity1','uIdentity2','uIdentityCount'].map(n=>[n,gl.getUniformLocation(program,n)]));
  }

  renderIdentityMaskDebug(gl,canvas){
    if(!this.identityMaskDebug)return;
    this.createIdentityDebug(gl);const u=this.identityDebugUniforms,layer=this.engine.canvasLayer,dpr=layer.dpr,root=layer.frameRootRect||layer.canvas.getBoundingClientRect();
    // The development diagnostic is an opaque grayscale mask view. Clear the
    // shared surface first so sampling it cannot be contaminated by atmosphere
    // pixels or the Living Light content drawn earlier in this frame.
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,canvas.width,canvas.height);gl.disable(gl.SCISSOR_TEST);gl.disable(gl.DEPTH_TEST);gl.disable(gl.BLEND);gl.clearColor(1,1,1,1);gl.clear(gl.COLOR_BUFFER_BIT);gl.useProgram(this.identityDebugProgram);gl.bindVertexArray(this.identityDebugVao);gl.uniform2f(u.uViewport,canvas.width,canvas.height);
    for(const card of this.engine.cards){if(!card.visible||!card.renderer.canvas||card.scene.dataset.face==='back')continue;const source=card.renderer.canvas,identity=source.__dreamerIdentityClearance;if(!identity?.size?.[0]||!identity?.size?.[1])continue;const rect=layer.frameRects?.get(source)||source.getBoundingClientRect(),r=[(rect.left-root.left)*dpr,(rect.top-root.top)*dpr,rect.width*dpr,rect.height*dpr],shapes=identity.shapes||[];gl.uniform4f(u.uRect,...r);gl.uniform2f(u.uIdentitySize,...identity.size);gl.uniform1i(u.uIdentityCount,Math.min(3,shapes.length));for(let i=0;i<3;i++)gl.uniform4f(u[`uIdentity${i}`],...(shapes[i]?[...shapes[i].center,...shapes[i].half]:[0,0,0,0]));gl.drawArrays(gl.TRIANGLES,0,6);}
    gl.bindVertexArray(null);
  }

  begin(gl, canvas) {
    this.active = false;
    for (const card of this.engine.cards) if (card.visible && card.launch && (Math.max(card.launch.charge, card.launch.colour, card.launch.burst) > .001 || card.launch.faultLevel > .001 && card.launch.glitch > .04)) { this.active = true; break; }
    if (!this.active) { gl.bindFramebuffer(gl.FRAMEBUFFER, null); return; }
    if (!this.framebuffer) this.create(gl);
    if (this.width !== canvas.width || this.height !== canvas.height) {
      this.width = canvas.width; this.height = canvas.height;
      this.blurWidth = Math.ceil(this.width / 2); this.blurHeight = Math.ceil(this.height / 2);
      this.textures.forEach((texture, i) => { gl.bindTexture(gl.TEXTURE_2D, texture); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, i < 2 ? this.width : this.blurWidth, i < 2 ? this.height : this.blurHeight, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); });
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.framebuffer);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('Launch glow framebuffer is incomplete');
  }

  create(gl) {
    const compile = (type, source) => { const s = gl.createShader(type); gl.shaderSource(s, source); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const vs = compile(gl.VERTEX_SHADER, `#version 300 es
      precision highp float;out vec2 uv;void main(){vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));uv=p;gl_Position=vec4(p*2.-1.,0.,1.);}`);
    const fs = compile(gl.FRAGMENT_SHADER, `#version 300 es
      precision highp float;in vec2 uv;uniform sampler2D image,emission;out vec4 outColor;
      void main(){vec4 core=texture(image,uv);vec4 halo=texture(emission,uv)*(1.-core.a);outColor=core+halo;}`);
    this.program = gl.createProgram(); gl.attachShader(this.program, vs); gl.attachShader(this.program, fs); gl.linkProgram(this.program);
    if (!gl.getProgramParameter(this.program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(this.program));
    const blur = compile(gl.FRAGMENT_SHADER, `#version 300 es
      precision highp float;in vec2 uv;uniform sampler2D source;uniform vec2 stepSize;out vec4 outColor;
      void main(){outColor=texture(source,uv)*.227027;
        outColor+=(texture(source,uv+stepSize*1.384615)+texture(source,uv-stepSize*1.384615))*.316216;
        outColor+=(texture(source,uv+stepSize*3.230769)+texture(source,uv-stepSize*3.230769))*.070270;}`);
    this.blurProgram = gl.createProgram(); gl.attachShader(this.blurProgram, vs); gl.attachShader(this.blurProgram, blur); gl.linkProgram(this.blurProgram);
    if (!gl.getProgramParameter(this.blurProgram, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(this.blurProgram));
    gl.deleteShader(vs); gl.deleteShader(fs); gl.deleteShader(blur);
    this.vao = gl.createVertexArray(); this.framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.framebuffer);
    this.textures = [0, 1].map(i => {
      const texture = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, texture, 0); return texture;
    });
    this.blurFbos = [0, 1].map(() => {
      const framebuffer = gl.createFramebuffer(), texture = gl.createTexture();
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer); gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      this.textures.push(texture); return framebuffer;
    });
    this.locations = Object.fromEntries(['image', 'emission'].map(n => [n, gl.getUniformLocation(this.program, n)]));
    this.blurLocations = Object.fromEntries(['source', 'stepSize'].map(n => [n, gl.getUniformLocation(this.blurProgram, n)]));
  }

  finish(gl, canvas) {
    if (!this.active) return;
    gl.disable(gl.SCISSOR_TEST); gl.disable(gl.BLEND); gl.bindVertexArray(this.vao);
    gl.useProgram(this.blurProgram); gl.activeTexture(gl.TEXTURE0); gl.uniform1i(this.blurLocations.source, 0);
    const dpr = this.engine.canvasLayer.dpr;
    gl.viewport(0, 0, this.blurWidth, this.blurHeight);
    for (let pass = 0; pass < 2; pass++) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.blurFbos[pass]);
      gl.bindTexture(gl.TEXTURE_2D, this.textures[pass + 1]);
      gl.uniform2f(this.blurLocations.stepSize, pass === 0 ? 3 * dpr / canvas.width : 0, pass === 1 ? 3 * dpr / canvas.height : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(this.program);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.textures[0]);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.textures[3]);
    gl.uniform1i(this.locations.image, 0); gl.uniform1i(this.locations.emission, 1);
    gl.drawArrays(gl.TRIANGLES, 0, 3); gl.activeTexture(gl.TEXTURE0);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  dispose(gl) {
    for (const texture of this.textures || []) gl.deleteTexture(texture);
    if (this.framebuffer) gl.deleteFramebuffer(this.framebuffer);
    if (this.program) gl.deleteProgram(this.program);
    if (this.blurProgram) gl.deleteProgram(this.blurProgram);
    if (this.identityDebugProgram) gl.deleteProgram(this.identityDebugProgram);
    if (this.identityDebugVao) gl.deleteVertexArray(this.identityDebugVao);
    for (const framebuffer of this.blurFbos || []) gl.deleteFramebuffer(framebuffer);
    if (this.vao) gl.deleteVertexArray(this.vao);
    this.uniforms.clear();
  }
}
