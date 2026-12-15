// Dreamer Living Atmosphere V2. Equations and seeded density follow the approved
// design-references/Dreamer-Living-Atmosphere/atmosphere-v2.js experiment.
const MODES = Object.freeze({ off: -1, fold: 0, dust: 1, spectrum: 2, infinite: 3 });
const FIELD_WIDTH=600, FIELD_HEIGHT=414;
const clamp = (value, low=0, high=1) => Math.max(low, Math.min(high, value));
const rgb = hex => {
  const value=String(hex||'').replace('#','');
  if (!/^[\da-f]{6}$/i.test(value)) return [.62,.45,1];
  return [0,2,4].map(index=>parseInt(value.slice(index,index+2),16)/255);
};
const VERTEX_FULL = `#version 300 es
precision highp float;
out vec2 vUv;
void main(){vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));vUv=p;gl_Position=vec4(p*2.-1.,0.,1.);}`;
const FRAGMENT_FIELD = `#version 300 es
precision highp float;
in vec2 vUv;out vec4 outColor;
uniform sampler2D uGrain;uniform float uTime,uIntensity,uLight,uActivity,uBurst,uCalm;
uniform vec2 uOrigin;uniform int uMode,uRunningCount;
uniform vec4 uDreamPos[20],uDreamColor[20];
float bell(float x,float w){float n=x/w;return exp(-n*n);}
float amt(float value){return clamp(value,0.,1.);}
void main(){
  vec2 resolution=vec2(textureSize(uGrain,0));vec2 xy=(gl_FragCoord.xy-vec2(.5))/(resolution-1.);float x=xy.x,y=1.-xy.y;
  if(uMode==1) { x=.5+(x-.5)*.86; y=.5+(y-.5)*.86; }
  if(uMode==2) { x=.5+(x-.5)*.88; y=.5+(y-.5)*.88; }
  float a=x+.10*sin(y*5.+uTime*.33),v=y+.15*sin(x*4.-uTime*.29);
  float ridge=v-.32-.26*sin(a*3.9+uTime*.23);
  float farRidge=v-.78+.22*sin(a*4.2-uTime*.18);
  float field=(1.03*bell(ridge,.18)+.58*bell(farRidge,.23)-.25*bell(ridge-.19,.09))*(.62+.38*sin(x*3.14159265359));
  // Light surfaces need clear separation from the near-white shell. These
  // theme-only gains make the four forms legible at the reference settings;
  // dark mode retains its approved values and particle size is unchanged.
  float factor=uMode==0?mix(1.,1.55,uLight):uMode==1?mix(.29,.62,uLight):uMode==2?mix(.33,.58,uLight):mix(.14,.32,uLight);
  float grain=texelFetch(uGrain,ivec2(int(gl_FragCoord.x),int(resolution.y)-1-int(gl_FragCoord.y)),0).r-.5;
  float power=uIntensity*uCalm,base=mix(11.,242.,uLight);
  float value=base+mix(1.,-1.,uLight)*power*(field*factor*94.)+grain*power*3.;
  vec3 colour=vec3(value/255.);
  if(uMode==2){
    float c1=bell(x-.16-.16*sin(uTime*.25+y*3.),.38)*bell(y-.70-.14*cos(uTime*.3+x*4.),.46);
    float c2=bell(x-.88-.12*sin(uTime*.22+y*3.),.37)*bell(y-.29+.13*sin(uTime*.27+x*4.),.38);
    float c3=bell(x-.55-.16*sin(uTime*.19),.28)*bell(y-.48,.50)*.55;
    float strength=power*(mix(.37,.62,uLight)+.48*uActivity+uBurst*.28);
    vec3 violet=mix(vec3(86.,56.,158.),vec3(112.,82.,171.),uLight)/255.;
    vec3 amber=mix(vec3(160.,75.,43.),vec3(190.,119.,71.),uLight)/255.;
    vec3 blue=mix(vec3(38.,82.,132.),vec3(91.,132.,174.),uLight)/255.;
    colour=mix(colour,violet,amt(c1*strength));
    colour=mix(colour,amber,amt(c2*strength));
    colour=mix(colour,blue,amt(c3*strength));
    for(int i=0;i<20;i++){
      if(i>=uRunningCount)break;
      vec2 delta=(vec2(x,y)-uDreamPos[i].xy)/vec2(.31,.38);
      float influence=exp(-dot(delta,delta))*uDreamPos[i].z*power*.26;
      vec3 brand=mix(uDreamColor[i].rgb,uDreamColor[i].rgb*.67,uLight);
      colour=mix(colour,brand,amt(influence));
    }
  }
  if(uBurst>0.){
    float distance=length((vec2(x,y)-uOrigin)*vec2(1.4,1.));
    float ripple=bell(distance-(1.-uBurst)*.9,.15)*uBurst*power*.17;
    colour=mix(colour,mix(vec3(146.,107.,255.),vec3(133.,101.,190.),uLight)/255.,amt(ripple));
  }
  outColor=vec4(clamp(colour,0.,1.),1.);
}`;
const FRAGMENT_COPY = `#version 300 es
precision highp float;in vec2 vUv;out vec4 outColor;uniform sampler2D uField,uGrain;uniform float uAlpha,uFineGrain;
void main(){vec3 colour=texture(uField,vUv).rgb;float grain=(texture(uGrain,vUv*vec2(3.1,3.0)).r-.5)*(.05*uFineGrain);colour=clamp(colour+vec3(grain),0.,1.);outColor=vec4(colour*uAlpha,uAlpha);}`;
const VERTEX_PARTICLES = `#version 300 es
precision highp float;
layout(location=0)in vec4 aSeed;layout(location=1)in float aR;
uniform vec2 uViewport,uOrigin;uniform float uTime,uIntensity,uBurst,uWeight,uLight,uCalm;
uniform int uKind;
out vec2 vLocal;flat out vec4 vColour;flat out float vRadius,vHalo,vKind;
float sm(float a,float b,float x){float p=clamp((x-a)/(b-a),0.,1.);return p*p*(3.-2.*p);}
float wrap(float x){return fract(x);}
float bell(float x,float w){float q=x/w;return exp(-q*q);}
void main(){
  float u=aSeed.x,v=aSeed.y,z=aSeed.z,phase=aSeed.w;
  float x,y,alpha,halfSize,halo=0.,radius=0.,kind=float(uKind);
  vec3 colour;
  if(uKind==1){
    u=wrap(u+uTime*.006*(.4+z));
    float centre=aR<.6?.34+.24*sin(u*4.4+uTime*.32):.76-.17*sin(u*5.-uTime*.28);
    v=centre+(v-.5)*(.17+.13*sin(u*3.14))+.025*sin(u*15.+uTime*.7+phase);
    float fade=sm(0.,.045,u)*sm(1.,.955,u);
    vec2 delta=(vec2(u,v)-uOrigin)*vec2(1000.,690.);float distance=max(length(delta),1.);
    float wave=uBurst*bell(distance-(1.-uBurst)*470.,110.);
    u+=(delta.x/distance)*wave*.035;v+=(delta.y/distance)*wave*(35./690.);
    float density=1.-.7*abs(aSeed.y-.5)*2.;
    alpha=uIntensity*uCalm*mix(1.,1.3,uLight)*(.18+.66*z)*density*fade*uWeight;
    radius=.24+z*.72;halfSize=radius+.65;
    colour=mix(vec3(215.,213.,224.),vec3(68.,67.,78.),uLight)/255.;
  }else{
    float near=pow(z,3.);u=wrap(u+uTime*.002*(.2+2.*z));v=wrap(v+uTime*.0009*(.25+z));
    float fade=sm(0.,.035,u)*sm(1.,.965,u)*sm(0.,.035,v)*sm(1.,.965,v);
    alpha=uIntensity*uCalm*mix(1.,1.3,uLight)*(.12+.72*near)*(.8+.2*sin(uTime*.65+phase))*fade*uWeight;
    radius=.22+near*.78;halo=z>.92&&aR>.70?3.+radius*1.4:0.;halfSize=max(radius+.65,halo);
    colour=mix(vec3(238.,238.,255.),vec3(54.,52.,67.),uLight)/255.;
  }
  int corner=gl_VertexID%6;vec2 q[6]=vec2[6](vec2(-1.,-1.),vec2(-1.,1.),vec2(1.,1.),vec2(-1.,-1.),vec2(1.,1.),vec2(1.,-1.));
  vec2 offset=q[corner];
  vec2 centre=vec2(u,v)*uViewport;vec2 size=vec2(halfSize);
  vec2 position=centre+offset*size;
  gl_Position=vec4(position.x/uViewport.x*2.-1.,1.-position.y/uViewport.y*2.,0.,1.);
  vLocal=offset*vec2(halfSize);vColour=vec4(colour,alpha);vRadius=radius;vHalo=halo;vKind=kind;
}`;
const FRAGMENT_PARTICLES = `#version 300 es
precision highp float;in vec2 vLocal;flat in vec4 vColour;flat in float vRadius,vHalo,vKind;out vec4 outColor;
void main(){
  float d=length(vLocal),a;
  if(vKind<1.5)a=vColour.a*(1.-smoothstep(max(0.,vRadius-.3),vRadius+.3,d));
  else{
    float core=1.-smoothstep(max(0.,vRadius-.55),vRadius+.55,d);
    float halo=vHalo>0.?max(0.,1.-d/vHalo)*.18:0.;
    a=vColour.a*core+halo*vColour.a;
  }
  outColor=vec4(vColour.rgb*a,a);
}`;
function compileProgram(gl,vertex,fragment){
  const shader=(kind,source)=>{const item=gl.createShader(kind);gl.shaderSource(item,source);gl.compileShader(item);if(!gl.getShaderParameter(item,gl.COMPILE_STATUS)){const error=gl.getShaderInfoLog(item);gl.deleteShader(item);throw Error(error)}return item};
  const vs=shader(gl.VERTEX_SHADER,vertex),fs=shader(gl.FRAGMENT_SHADER,fragment),program=gl.createProgram();
  gl.attachShader(program,vs);gl.attachShader(program,fs);gl.linkProgram(program);gl.deleteShader(vs);gl.deleteShader(fs);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS)){const error=gl.getProgramInfoLog(program);gl.deleteProgram(program);throw Error(error)}return program;
}

export class LivingAtmosphere {
  constructor(engine){
    this.engine=engine;this.mode='off';this.from='off';this.intensity=.65;this.movement=.55;
    this.transitionStart=0;this.transition=1;this.time=0;this.last=0;this.burst=0;this.origin=[.5,.5];
    this.running=new Map();this.runPos=new Float32Array(80);this.runColours=new Float32Array(80);
    this.gpu=null;this.error='';this.paused=false;
  }
  get active(){return this.mode!=='off'||this.from!=='off'&&this.transition<1}
  setPreferences(value={}){
    const mode=Object.hasOwn(MODES,value.mode)?value.mode:'off',intensity=clamp(Number(value.intensity??65)/100),movement=clamp(Number(value.movement??55)/100);
    if(mode!==this.mode){this.from=this.mode;this.mode=mode;this.transition=0;this.transitionStart=performance.now();}
    this.intensity=intensity;this.movement=movement;this.error='';
    if(this.gpu)for(const slot of this.gpu.slots)slot.updated=0;
    if(this.active){this.engine.ensureSharedGpu();this.engine.wake()}
    else this.engine.wake();
  }
  setRunning(entries){
    const wanted=new Set();
    for(const entry of entries.slice(0,20)){
      wanted.add(entry.id);const item=this.running.get(entry.id)||{level:0,target:0,x:.5,y:.5,colour:[.62,.45,1]};
      item.target=1;item.x=clamp(entry.x);item.y=clamp(entry.y);item.colour=rgb(entry.colour);this.running.set(entry.id,item);
    }
    for(const [id,item] of this.running)if(!wanted.has(id))item.target=0;
    if(this.active)this.engine.wake();
  }
  release(origin,strength=1){this.origin=[clamp(origin?.x??.5),clamp(origin?.y??.5)];this.burst=clamp(strength);if(this.active)this.engine.wake()}
  stopMotion(value){this.paused=Boolean(value);if(!this.paused&&this.active)this.engine.wake()}
  metrics(){return {mode:this.mode,transition:this.transition,programs:this.gpu?3:0,buffers:this.gpu?2:0,textures:this.gpu?3:0,framebuffers:this.gpu?2:0,particles:this.gpu?8040:0,runningInfluences:[...this.running.values()].filter(item=>item.level>.01).length,energy:this.burst,error:this.error}}
  ensure(gl){
    if(this.gpu)return;
    const gpu={gl,programs:[],buffers:[],textures:[],fbos:[],slots:[]};
    try{
      gpu.field=compileProgram(gl,VERTEX_FULL,FRAGMENT_FIELD);gpu.copy=compileProgram(gl,VERTEX_FULL,FRAGMENT_COPY);gpu.particles=compileProgram(gl,VERTEX_PARTICLES,FRAGMENT_PARTICLES);
      gpu.programs.push(gpu.field,gpu.copy,gpu.particles);gpu.vao=gl.createVertexArray();
      let seed=7813;const rnd=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296};
      const grain=new Uint8Array(FIELD_WIDTH*FIELD_HEIGHT);for(let i=0;i<grain.length;i++)grain[i]=Math.floor(rnd()*256);
      gpu.grain=gl.createTexture();gpu.textures.push(gpu.grain);gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,gpu.grain);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);gl.texImage2D(gl.TEXTURE_2D,0,gl.R8,FIELD_WIDTH,FIELD_HEIGHT,0,gl.RED,gl.UNSIGNED_BYTE,grain);
      for(const count of [7300,740]){const values=new Float32Array(count*5);for(let i=0;i<count;i++)for(let j=0;j<5;j++)values[i*5+j]=rnd();const buffer=gl.createBuffer();gpu.buffers.push(buffer);gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,values,gl.STATIC_DRAW)}
      for(let i=0;i<2;i++){
        const texture=gl.createTexture(),fbo=gl.createFramebuffer();gpu.textures.push(texture);gpu.fbos.push(fbo);
        gl.bindTexture(gl.TEXTURE_2D,texture);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,FIELD_WIDTH,FIELD_HEIGHT,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
        gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,texture,0);if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Atmosphere field buffer is incomplete');gpu.slots.push({texture,fbo,mode:'off',updated:0});
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER,null);gpu.fieldUniforms=Object.fromEntries(['uGrain','uTime','uIntensity','uLight','uActivity','uBurst','uCalm','uOrigin','uMode','uRunningCount','uDreamPos[0]','uDreamColor[0]'].map(name=>[name,gl.getUniformLocation(gpu.field,name)]));gpu.copyUniforms={field:gl.getUniformLocation(gpu.copy,'uField'),grain:gl.getUniformLocation(gpu.copy,'uGrain'),alpha:gl.getUniformLocation(gpu.copy,'uAlpha'),fineGrain:gl.getUniformLocation(gpu.copy,'uFineGrain')};gpu.particleUniforms=Object.fromEntries(['uViewport','uOrigin','uTime','uIntensity','uBurst','uWeight','uLight','uCalm','uKind'].map(name=>[name,gl.getUniformLocation(gpu.particles,name)]));this.gpu=gpu;
    }catch(error){this.disposeGpu(gl,gpu);this.error=error?.message||String(error);this.mode='off';this.from='off';console.warn('Living Atmosphere fell back to flat background:',this.error)}
  }
  advance(now,reduced){
    if(!this.active)return;
    const dt=this.last?Math.min(.1,Math.max(0,(now-this.last)/1000)):0;this.last=now;
    if(!reduced&&!this.paused){this.time+=dt*this.movement*1.5;this.burst=Math.max(0,this.burst-dt*.37);}
    for(const [id,item] of this.running){item.level+=(item.target-item.level)*(1-Math.exp(-dt*2.1));if(item.target===0&&item.level<.005)this.running.delete(id)}
    if(this.transition<1){this.transition=reduced?1:clamp((now-this.transitionStart)/520);if(this.transition===1)this.from='off'}
  }
  updateField(gl,canvas,now,reduced){
    if(!this.active)return;
    this.ensure(gl);if(!this.gpu)return;this.advance(now,reduced);if(!this.active){this.disposeGpu(gl);return}
    const modes=this.from!=='off'&&this.transition<1?[this.from,this.mode]:[this.mode];let count=0,activity=0;
    for(const item of this.running.values())if(count<20&&item.level>.002){const at=count*4;this.runPos.set([item.x,item.y,item.level,0],at);this.runColours.set([...item.colour,1],at);activity+=item.level;count++}
    const calm=(document.body.classList.contains('agents-open')||document.body.classList.contains('settings-open')||document.body.classList.contains('global-settings-open')) ? 0.42 : 1;
    const gpu=this.gpu,u=gpu.fieldUniforms;gl.disable(gl.SCISSOR_TEST);gl.disable(gl.BLEND);
    for(let index=0;index<modes.length;index++){
      const mode=modes[index];if(mode==='off')continue;const slot=gpu.slots[index];
      if(slot.mode===mode&&now-slot.updated<40&&!reduced)continue;
      gl.bindFramebuffer(gl.FRAMEBUFFER,slot.fbo);gl.viewport(0,0,FIELD_WIDTH,FIELD_HEIGHT);gl.useProgram(gpu.field);gl.bindVertexArray(gpu.vao);
      gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,gpu.grain);gl.uniform1i(u.uGrain,0);
      gl.uniform1f(u.uTime,this.time);gl.uniform1f(u.uIntensity,this.intensity);gl.uniform1f(u.uLight,document.documentElement.dataset.theme==='light'?1:0);gl.uniform1f(u.uActivity,clamp(activity/2));gl.uniform1f(u.uBurst,this.burst);gl.uniform1f(u.uCalm,calm);gl.uniform2f(u.uOrigin,this.origin[0],this.origin[1]);gl.uniform1i(u.uMode,MODES[mode]);gl.uniform1i(u.uRunningCount,count);gl.uniform4fv(u['uDreamPos[0]'],this.runPos);gl.uniform4fv(u['uDreamColor[0]'],this.runColours);gl.drawArrays(gl.TRIANGLES,0,3);slot.mode=mode;slot.updated=now;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,canvas.width,canvas.height);
  }
  compose(gl,canvas){
    if(!this.active||!this.gpu)return;
    const gpu=this.gpu,light=document.documentElement.dataset.theme==='light'?1:0,calm=(document.body.classList.contains('agents-open')||document.body.classList.contains('settings-open')||document.body.classList.contains('global-settings-open')) ? 0.42 : 1;
    const old=this.from!=='off'&&this.transition<1?this.from:'off',next=this.mode,t=this.transition;
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,canvas.width,canvas.height);gl.disable(gl.SCISSOR_TEST);gl.enable(gl.BLEND);gl.blendFuncSeparate(gl.ONE_MINUS_DST_ALPHA,gl.ONE,gl.ONE_MINUS_DST_ALPHA,gl.ONE);
    const particles=(mode,weight)=>{if(weight<=0||mode!=='dust'&&mode!=='infinite')return;const kind=mode==='dust'?1:3,index=kind===1?0:1,u=gpu.particleUniforms;gl.useProgram(gpu.particles);gl.bindVertexArray(gpu.vao);gl.bindBuffer(gl.ARRAY_BUFFER,gpu.buffers[index]);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,4,gl.FLOAT,false,20,0);gl.vertexAttribDivisor(0,1);gl.enableVertexAttribArray(1);gl.vertexAttribPointer(1,1,gl.FLOAT,false,20,16);gl.vertexAttribDivisor(1,1);gl.uniform2f(u.uViewport,canvas.width,canvas.height);gl.uniform2f(u.uOrigin,...this.origin);gl.uniform1f(u.uTime,this.time);gl.uniform1f(u.uIntensity,this.intensity);gl.uniform1f(u.uBurst,this.burst);gl.uniform1f(u.uWeight,weight);gl.uniform1f(u.uLight,light);gl.uniform1f(u.uCalm,calm);gl.uniform1i(u.uKind,kind);gl.drawArraysInstanced(gl.TRIANGLES,0,6,kind===1?7300:740)};
    particles(old,1-t);particles(next,old==='off'?t:t);
    const field=(mode,alpha)=>{if(mode==='off'||alpha<=0)return;const slot=gpu.slots.find(item=>item.mode===mode);if(!slot)return;gl.useProgram(gpu.copy);gl.bindVertexArray(gpu.vao);gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,slot.texture);gl.uniform1i(gpu.copyUniforms.field,0);gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,gpu.grain);gl.uniform1i(gpu.copyUniforms.grain,1);gl.uniform1f(gpu.copyUniforms.alpha,alpha);gl.uniform1f(gpu.copyUniforms.fineGrain,mode==='fold'?this.intensity:0);gl.drawArrays(gl.TRIANGLES,0,3)};
    field(old,1-t);field(next,old==='off'?t:1);
    gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);gl.activeTexture(gl.TEXTURE0);
    if(this.mode==='off'&&this.transition>=1)this.disposeGpu(gl);
  }
  fail(error,gl=this.gpu?.gl,canvas){
    try{if(gl){gl.bindFramebuffer(gl.FRAMEBUFFER,null);if(canvas)gl.viewport(0,0,canvas.width,canvas.height)}this.disposeGpu(gl)}catch{}finally{this.gpu=null}
    this.mode='off';this.from='off';this.transition=1;this.error=error?.message||String(error);
    console.warn('Living Atmosphere fell back to the flat background:',this.error);
  }
  disposeGpu(gl=this.gpu?.gl,gpu=this.gpu){if(!gpu||!gl)return;for(const item of gpu.fbos)gl.deleteFramebuffer(item);for(const item of gpu.textures)gl.deleteTexture(item);for(const item of gpu.buffers)gl.deleteBuffer(item);for(const item of gpu.programs)gl.deleteProgram(item);if(gpu.vao)gl.deleteVertexArray(gpu.vao);if(this.gpu===gpu)this.gpu=null}
  dispose(gl){this.disposeGpu(gl);this.running.clear();this.mode='off';this.from='off'}
}
