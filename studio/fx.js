/* Efectos de tiempo, movimiento, profundidad y pixel sorting de Turing Studio.
   StudioFX(gl) devuelve { run, reset, needs, setDepth }. run() recibe el cuadro ya encuadrado (textura con mipmaps) y lo pasa por
   tiempo (slit-scan + desplazamiento) → movimiento → estelas → profundidad → pixel sorting. Todas las texturas tienen la fila 0 arriba.

   Estado entre cuadros (se borra con reset(), al cambiar el tamaño o si el tiempo salta):
     hist  últimos cuadros para slit-scan y desplazamiento, en una textura con capas
     low   lo mismo en chico, para comparar contra "hace un rato"
     bg    fondo aprendido, o el primer cuadro
     acc   lo que se movió: rgb = color en el momento del movimiento, a = máscara (con su fade)
     tr    estelas y exposición
   Cada estado acumulado guarda {prev, cur}: si se vuelve a dibujar el mismo cuadro (pausa), cur se recalcula desde prev y no avanza. */
(() => {
"use strict";
const VS=`#version 300 es
out vec2 vUv; void main(){ vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2); vUv=p; gl_Position=vec4(p*2.0-1.0,0.0,1.0); }`;
// 0 todo · 1 lo que se mueve · 2 lo quieto · 3 cerca · 4 lejos
const MASK_GLSL=`
uniform sampler2D uMot,uDep; uniform float uMotOk,uDepOk,uDepK,uDepS;
float mk(int m,vec2 p){
  if(m==0) return 1.0;
  if(m<3){ if(uMotOk<0.5) return 1.0; float a=texture(uMot,p).a; return m==1?a:1.0-a; }
  if(uDepOk<0.5) return 1.0;
  float n=smoothstep(uDepK-uDepS,uDepK+uDepS,texture(uDep,p).r); return m==3?n:1.0-n;
}`;
const HEAD=`#version 300 es
precision highp float; precision highp sampler2DArray;
in vec2 vUv; out vec4 o; uniform sampler2D uA,uB,uC; uniform vec2 uRes;
float luma(vec3 c){ return dot(c,vec3(0.2126,0.7152,0.0722)); }`+MASK_GLSL+`
uniform sampler2DArray uRing; uniform float uN,uHead,uCnt,uDt,uAge;
vec3 lay(vec2 p,float i){ return texture(uRing,vec3(p,mod(uHead-i+uN,uN))).rgb; }
vec3 past(vec2 p,float d,vec3 now){ // el cuadro de hace d segundos, interpolando entre los dos más cercanos
  if(uCnt<0.5||d<=0.0) return now;
  if(d<uAge) return mix(now,lay(p,0.0),d/uAge);
  float f=min((d-uAge)/uDt,uCnt-1.0), i=floor(f+0.001); return mix(lay(p,i),lay(p,min(i+1.0,uCnt-1.0)),clamp(f-i,0.0,1.0));
}
`;
const FS={
copy:`void main(){ o=vec4(texture(uA,vUv).rgb,1.0); }`,
// diferencia contra la referencia, promediada en un vecindario para que el ruido no cuente como movimiento
// Con uHole compara también contra momentos más viejos y se queda con la menor diferencia: si el píxel ya estuvo así, es fondo que
// quedó al descubierto y no algo que se mueve (si no, el hueco que deja una persona borra su propia estela).
diff:`uniform float uUseBg,uCmp,uSpan,uHole,uThr,uSoft,uClean; void main(){
  float best=9.0; int n=uUseBg>0.5||uHole<0.5?1:8;
  for(int k=0;k<n;k++){ float q=float(k)/7.0, d=mix(uCmp,uSpan,q*q), s=0.0;
    for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){ vec2 p=vUv+vec2(i,j)*uClean/uRes; vec3 c=texture(uA,p).rgb, r=uUseBg>0.5?texture(uB,p).rgb:past(p,d,c), e=abs(c-r); s+=max(e.r,max(e.g,e.b)); }
    best=min(best,s/9.0); if(best<uThr) break; }
  o=vec4(vec3(smoothstep(uThr,uThr+uSoft+0.004,best)),1.0); }`,
// r = máscara (agrandada o suavizada) · g = solo el interior seguro: es lo único que pisa color ya acumulado, para que el borde trasero no tape la estela con fondo
grow:`uniform float uGrow,uClean; void main(){ float c=texture(uA,vUv).r, m=c, b=c, e=c; for(int i=0;i<8;i++){ float a=float(i)*0.7854; vec2 q=vec2(cos(a),sin(a))/uRes; m=max(m,texture(uA,vUv+q*uGrow*1.5).r); b+=texture(uA,vUv+q*1.2).r; e=min(e,texture(uA,vUv+q*(uClean+1.0)).r); }
  o=vec4(uGrow>0.0?m:b/9.0,e,0.0,1.0); }`,
bg:`uniform float uK,uFirst; void main(){ vec3 c=texture(uA,vUv).rgb; if(uFirst>0.5){ o=vec4(c,1.0); return; } o=vec4(mix(texture(uB,vUv).rgb,c,uK*(1.0-0.9*texture(uC,vUv).r)),1.0); }`,
acc:`uniform float uFade,uFirst; uniform int uMix; void main(){
  vec3 c=texture(uA,vUv).rgb; vec2 k=texture(uC,vUv).rg; float m=k.r; vec4 p=uFirst>0.5?vec4(0.0):texture(uB,vUv); float a=max(0.0,p.a-uFade);
  vec3 n=uMix==1?max(p.rgb,c):uMix==2?min(p.rgb,c):c; n=a<0.004?c:mix(p.rgb,n,k.g);
  o=vec4(n,max(a,m)); }`,
view:`uniform int uView,uBg; uniform vec3 uCol; void main(){
  vec3 c=texture(uA,vUv).rgb; vec4 m=texture(uMot,vUv); vec3 b=uBg==0?vec3(0.0):uBg==1?vec3(1.0):uBg==2?c:texture(uB,vUv).rgb;
  o=vec4(mix(b,uView==0?uCol:uView==1?c:m.rgb,m.a),1.0); }`,
time:`uniform float uSOn,uSDur,uSInv,uSBands,uSPos,uDOn,uDDur,uDBands; uniform int uSMode,uSAx,uSMask,uDBy,uDMask;
float h(vec2 p){ vec3 q=fract(vec3(p.xyx)*0.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
float vn(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
float bands(float v,float n){ return n<1.5?v:min(floor(v*n),n-1.0)/(n-1.0); }
void main(){
  vec2 p=vUv; vec3 c=texture(uA,p).rgb; float d=0.0;
  if(uSOn>0.5){ float s=uSAx==0?vUv.y:uSAx==1?vUv.x:uSAx==2?(vUv.x+vUv.y)*0.5:clamp(length((vUv-0.5)*uRes)/length(uRes*0.5),0.0,1.0);
    if(uSInv>0.5) s=1.0-s; float m=mk(uSMask,vUv); d+=uSDur*bands(s,uSBands)*m;
    if(uSMode==1&&m>0.5){ if(uSAx==0) p.y=uSPos; else p.x=uSPos; c=texture(uA,p).rgb; } } // rendija: siempre la misma línea, desplegada en el tiempo
  if(uDOn>0.5){ float z=uDepOk>0.5?texture(uDep,vUv).r:1.0, l=luma(textureLod(uA,vUv,3.0).rgb);
    float v=uDBy==0?1.0-z:uDBy==1?z:uDBy==2?l:uDBy==3?1.0-l:uDBy==4?(uMotOk>0.5?texture(uMot,vUv).a:0.0):vn(vUv*uRes/min(uRes.x,uRes.y)*4.0);
    d+=uDDur*bands(clamp(v,0.0,1.0),uDBands)*mk(uDMask,vUv); }
  o=vec4(past(p,d,c),1.0); }`,
// estado de las estelas: 0 de movimiento · 1 exposición (promedio) · 2 luces · 3 claras · 4 oscuras
trail:`uniform int uMode,uMask; uniform float uDec,uFade,uThr,uFirst; void main(){
  vec3 c=texture(uA,vUv).rgb; vec4 p=texture(uB,vUv); bool f=uFirst>0.5; float m=mk(uMask,vUv);
  if(uMode==0){ vec2 k=texture(uC,vUv).rg*m; float a=f?0.0:max(0.0,p.a-uFade); o=vec4(a<0.004?c:mix(p.rgb,c,k.g),max(a,k.r)); }
  else if(uMode==1) o=vec4(f?c:mix(c,p.rgb,uDec),1.0);
  else if(uMode==2){ vec3 s=c*smoothstep(uThr-0.08,uThr+0.08,max(c.r,max(c.g,c.b)))*m; o=vec4(f?s:max(s,p.rgb*uDec),1.0); }
  else if(uMode==3) o=vec4(f?c*m:max(c*m,p.rgb*uDec),1.0);
  else { vec3 s=mix(vec3(1.0),c,m); o=vec4(f?s:min(s,mix(vec3(1.0),p.rgb,uDec)),1.0); } }`,
trailOut:`uniform int uMode,uMask; uniform float uAmt,uGain; void main(){
  vec3 c=texture(uA,vUv).rgb,r; vec4 t=texture(uB,vUv);
  if(uMode==0) r=mix(c,min(t.rgb*uGain,1.0),t.a*(1.0-texture(uC,vUv).r));
  else if(uMode==1) r=mix(c,min(t.rgb*uGain,1.0),mk(uMask,vUv));
  else if(uMode==2) r=1.0-(1.0-c)*(1.0-min(t.rgb*uGain,1.0));
  else r=uMode==3?max(c,t.rgb*uGain):min(c,t.rgb);
  o=vec4(mix(c,clamp(r,0.0,1.0),uAmt),1.0); }`,
depth:`uniform int uFx; uniform float uAmt,uFocus,uRange,uLines,uSpeed,uTime,uPal; uniform vec3 uCol; uniform sampler2D uPalT;
float dep(vec2 p){ return texture(uDep,p).r; }
vec3 cmap(float t){ return texture(uPalT,vec2(clamp(t,0.0,1.0)*(31.0/32.0)+0.5/32.0,(uPal+0.5)/6.0)).rgb; }
vec3 blur(vec2 p,float r){ if(r<0.6) return texture(uA,p).rgb; float lod=log2(max(1.0,r*0.4)); vec3 a=textureLod(uA,p,lod).rgb; float w=1.0;
  for(int i=0;i<24;i++){ float k=sqrt((float(i)+0.5)/24.0), g=float(i)*2.39996; a+=textureLod(uA,p+vec2(cos(g),sin(g))*k*r/uRes,lod).rgb; w+=1.0; } return a/w; }
void main(){
  vec2 p=vUv; float d=dep(p), u=min(uRes.x,uRes.y)/1080.0; vec3 c=texture(uA,p).rgb, q=c;
  if(uFx==0) q=mix(c,uCol,smoothstep(uFocus-uRange*0.5,uFocus+uRange*0.5+0.01,1.0-d)*uAmt);
  else if(uFx==1) q=blur(p,uAmt*46.0*u*smoothstep(0.0,max(uRange*0.5,0.01),abs(d-uFocus)));
  else if(uFx==2){ float v=d*uLines-uTime*uSpeed, w=min(fwidth(v),0.35), g=abs(fract(v+0.5)-0.5); q=mix(c*(1.0-0.7*uAmt),cmap(d)*1.2,1.0-smoothstep(w*0.8,w*2.2,g)); }
  else if(uFx==3) q=mix(c,cmap(d),uAmt);
  else if(uFx==4) q=mix(c,mix(uCol,c,smoothstep(uFocus-uRange*0.12-0.005,uFocus+uRange*0.12+0.005,d)),uAmt);
  else if(uFx==5){ vec2 e=1.5/vec2(textureSize(uDep,0)); float s=20.0+uRange*280.0; vec3 n=normalize(vec3(-(dep(p+vec2(e.x,0))-dep(p-vec2(e.x,0)))*s,(dep(p+vec2(0,e.y))-dep(p-vec2(0,e.y)))*s,1.0));
    float a=uTime*uSpeed*1.5+0.9; float h=max(dot(n,normalize(vec3(cos(a),sin(a),0.8))),0.0); q=mix(c,c*(0.15+1.25*h)+pow(h,16.0)*0.4,uAmt); }
  else { float ph=uSpeed>0.0?1.0-fract(uTime*uSpeed*0.35):uFocus, b=exp(-pow((d-ph)/max(uRange*0.12,0.004),2.0)); q=c*(1.0-0.7*uAmt)+cmap(d)*(b*1.6+0.1*uAmt); }
  o=vec4(clamp(q,0.0,1.0),1.0); }`,
pack:`uniform int uMask; void main(){ o=vec4(texture(uA,vUv).rgb,mk(uMask,vUv)); }`
};
const PAL_HEX={inferno:"0000040403120b0724150b37230c4c310a5c3e09664c0c6b5a116e67166e741a6e801f6c8f24699b2964a82e5fb43359c13a50cc4248d74b3fe05536e9612bef6e21f57b17f8890cfb9906fca80dfbb81df9c72ff5d949f2e865f3f586fcffa4",turbo:"30123b392a734040a24456c7476ee64682f84196ff35abf825c0e71ad2d218e0bd22ebaa3cf58e59fb7379fe5996fe44affa37c3f134d7e535e7d739f5c53afcb336fe9e2ffc8725f66c19ed5510e2430ad43305c12302ac1701950d017a0403",viridis:"440154470d6048186a482374472e7c4538824241863e4a893a548c365d8d32658e2e6d8e2b758e287d8e25848e228c8d1f948c1e9c8920a38625ab822eb37c3aba7648c16e58c7656ccd5a7fd34e93d741a8db34c0df25d5e21aeae51afde725",magma:"0000040303120a0822130d341e11492a115c38106c45107754137d6018806d1d81792282882781942c80a1307eae347bbd3977ca3e72d6456ce24d66ec5860f3655cf8745cfb835ffd9467fea36ffeb27afec185fed194fde0a1fceeb0fcfdbf",plasma:"0d08872206903105973f049c4e02a25b01a56700a87401a88104a78d0ba59814a0a21d9aad2793b6308bbf3984c7427ccf4c74d6556ddd5e66e3685fe97257ef7c51f3874af79143fa9e3bfca934fdb52efdc229fcd025f9dd25f5eb27f0f921",gray:"0000000808081010101818182121212929293131313939394242424a4a4a5252525a5a5a6363636b6b6b7373737b7b7b8484848c8c8c9494949c9c9ca5a5a5adadadb5b5b5bdbdbdc6c6c6cececed6d6d6dededee7e7e7efefeff7f7f7ffffff"};
const MASKS={none:0,motion:1,still:2,near:3,far:4}, ix=(l,v)=>Math.max(0,l.indexOf(v));

/* pixel sorting: en cada línea, los tramos cuya clave cae entre lo y hi (y dentro de la máscara, que viene en alfa) se ordenan por esa clave */
let sKey=null, sV=null, sK=null; const cnt=new Int32Array(257);
function sortPixels(px,W,H,p){
  const n=W*H, P=new Uint32Array(px.buffer,px.byteOffset,n); if(!sKey||sKey.length<n) sKey=new Uint8Array(n);
  const M=Math.max(W,H); if(!sV||sV.length<M){ sV=new Uint32Array(M); sK=new Uint8Array(M); }
  for(let i=0,j=0;i<n;i++,j+=4){ const r=px[j],g=px[j+1],b=px[j+2]; let k;
    if(p.key==="luma") k=(r*54+g*183+b*19)>>8;
    else { const mx=r>g?(r>b?r:b):(g>b?g:b), mn=r<g?(r<b?r:b):(g<b?g:b), d=mx-mn;
      if(p.key==="sat") k=mx?255*d/mx:0; else { let h=d===0?0:mx===r?((g-b)/d+6)%6:mx===g?(b-r)/d+2:(r-g)/d+4; k=h*42.5; } }
    sKey[i]=k; }
  const vert=p.dir==="down"||p.dir==="up", rev=p.dir==="up"||p.dir==="left", lines=vert?W:H, len=vert?H:W, st=vert?W:1, lo=Math.min(p.lo,p.hi)*255, hi=Math.max(p.lo,p.hi)*255, maxL=Math.max(2,p.len*len);
  for(let l=0;l<lines;l++){
    const base=vert?l:l*W; let i=0, seed=(l*2654435761)>>>0;
    while(i<len){
      let o=base+i*st; if(sKey[o]<lo||sKey[o]>hi||px[o*4+3]<128){ i++; continue; }
      seed=(Math.imul(seed^(seed>>>15),2246822519)+i)>>>0; const lim=Math.max(2,maxL*(1-p.rnd*(seed%1000)/1000)); let m=0;
      while(i+m<len&&m<lim){ o=base+(i+m)*st; const k=sKey[o]; if(k<lo||k>hi||px[o*4+3]<128) break; sV[m]=P[o]; sK[m]=k; m++; }
      if(m>2){
        if(m<24){ for(let a=1;a<m;a++){ const v=sV[a],k=sK[a]; let b=a-1; while(b>=0&&sK[b]>k){ sV[b+1]=sV[b]; sK[b+1]=sK[b]; b--; } sV[b+1]=v; sK[b+1]=k; }
          for(let a=0;a<m;a++) P[base+(i+(rev?m-1-a:a))*st]=sV[a]; }
        else { cnt.fill(0); for(let a=0;a<m;a++) cnt[sK[a]+1]++; for(let a=0;a<256;a++) cnt[a+1]+=cnt[a]; for(let a=0;a<m;a++){ const q=cnt[sK[a]]++; P[base+(i+(rev?m-1-q:q))*st]=sV[a]; } }
      }
      i+=Math.max(1,m);
    }
  }
  for(let i=0;i<n;i++) P[i]|=0xff000000;
}

window.StudioFX=function(gl){
  const hf=!!gl.getExtension("EXT_color_buffer_float")||!!gl.getExtension("EXT_color_buffer_half_float"), progs={};
  const fbo=gl.createFramebuffer();
  function P(name){ if(progs[name]) return progs[name]; const pr=gl.createProgram();
    for(const [t,s] of [[gl.VERTEX_SHADER,VS],[gl.FRAGMENT_SHADER,HEAD+FS[name]]]){ const x=gl.createShader(t); gl.shaderSource(x,s); gl.compileShader(x); if(!gl.getShaderParameter(x,gl.COMPILE_STATUS)) throw new Error(name+": "+gl.getShaderInfoLog(x)); gl.attachShader(pr,x); }
    gl.linkProgram(pr); if(!gl.getProgramParameter(pr,gl.LINK_STATUS)) throw new Error(name+": "+gl.getProgramInfoLog(pr));
    const u=[]; for(let i=0,n=gl.getProgramParameter(pr,gl.ACTIVE_UNIFORMS);i<n;i++){ const a=gl.getActiveUniform(pr,i); u.push([a.name,a.type,gl.getUniformLocation(pr,a.name)]); }
    return progs[name]={pr,u}; }
  function par(T,min){ gl.texParameteri(T,gl.TEXTURE_MIN_FILTER,min||gl.LINEAR); gl.texParameteri(T,gl.TEXTURE_MAG_FILTER,gl.LINEAR); gl.texParameteri(T,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE); gl.texParameteri(T,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE); }
  function tex2(w,h,half,mip){ const t=gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,t); gl.texStorage2D(gl.TEXTURE_2D,mip?Math.floor(Math.log2(Math.max(w,h)))+1:1,half&&hf?gl.RGBA16F:gl.RGBA8,w,h); par(gl.TEXTURE_2D,mip?gl.LINEAR_MIPMAP_LINEAR:0); return {t,w,h}; }
  const black=tex2(1,1), noRing=gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D_ARRAY,noRing); gl.texStorage3D(gl.TEXTURE_2D_ARRAY,1,gl.RGBA8,1,1,1); par(gl.TEXTURE_2D_ARRAY);
  const dep=gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D,dep); par(gl.TEXTURE_2D); let depOk=false;
  const pal=gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D,pal); par(gl.TEXTURE_2D);
  { const d=new Uint8Array(32*6*4).fill(255); Object.values(PAL_HEX).slice(0,6).forEach((h,r)=>{ for(let i=0;i<32;i++) for(let c=0;c<3;c++) d[(r*32+i)*4+c]=parseInt(h.substr((i*3+c)*2,2),16); }); gl.pixelStorei(gl.UNPACK_ALIGNMENT,4); gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,32,6,0,gl.RGBA,gl.UNSIGNED_BYTE,d); }
  // dibuja un programa en dst ({t,w,h} o {ring,layer}). Los valores con nombre de sampler son texturas; el resto, números o vectores
  function pass(name,dst,v){
    const p=P(name); gl.useProgram(p.pr); gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);
    if(dst.ring) gl.framebufferTextureLayer(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,dst.ring.t,0,dst.layer); else gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,dst.t,0);
    const w=dst.ring?dst.ring.w:dst.w, h=dst.ring?dst.ring.h:dst.h; gl.viewport(0,0,w,h); let unit=0;
    for(const [n,type,loc] of p.u){ let x=v[n]; if(x===undefined) x=com[n]; if(x===undefined&&n==="uRes") x=[w,h];
      if(type===gl.SAMPLER_2D){ gl.activeTexture(gl.TEXTURE0+unit); gl.bindTexture(gl.TEXTURE_2D,x?(x.t||x):black.t); gl.uniform1i(loc,unit++); }
      else if(type===gl.SAMPLER_2D_ARRAY){ gl.activeTexture(gl.TEXTURE0+unit); gl.bindTexture(gl.TEXTURE_2D_ARRAY,x?x.t:noRing); gl.uniform1i(loc,unit++); }
      else if(type===gl.INT) gl.uniform1i(loc,x|0); else if(type===gl.FLOAT) gl.uniform1f(loc,+x||0); else if(type===gl.FLOAT_VEC2) gl.uniform2fv(loc,x||[0,0]); else if(type===gl.FLOAT_VEC3) gl.uniform3fv(loc,x||[0,0,0]); }
    gl.drawArrays(gl.TRIANGLES,0,3); }
  let com={}, S={W:0,H:0}, lastT=null;
  const free=x=>{ if(x) for(const t of [x.t,x.prev&&x.prev.t,x.cur&&x.cur.t]) if(t) gl.deleteTexture(t); };
  function wipe(){ for(const k in S) if(S[k]&&typeof S[k]==="object") free(S[k]); S={W:0,H:0}; }
  function reset(){ lastT=null; for(const k of ["hist","low"]) if(S[k]) S[k].n=0; for(const k of ["bg","acc","tr"]) if(S[k]) S[k].fresh=true; }
  // historial circular. Guarda un cuadro cada dt; si el pedido no entra en memoria, baja la resolución
  function ring(key,W,H,dur,fps,budget){
    const need=Math.ceil(dur*fps)+2, N=[8,16,32,64,96,128].find(n=>n>=need)||128, dt=Math.max(1/fps,dur/(N-2)), q=Math.min(1,Math.sqrt(budget/(4*N*W*H))); let w=Math.max(8,Math.round(W*q)), h=Math.max(8,Math.round(H*q)), r=S[key];
    if(!r||r.N!==N||r.w0!==w||r.h0!==h){ free(r); while(gl.getError()); r={N,w0:w,h0:h,n:0,head:0,last:0};
      for(let i=0;i<4;i++){ r.t=gl.createTexture(); r.w=w; r.h=h; gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY,r.t); gl.texStorage3D(gl.TEXTURE_2D_ARRAY,1,gl.RGBA8,w,h,N); par(gl.TEXTURE_2D_ARRAY); if(gl.getError()!==gl.OUT_OF_MEMORY) break; gl.deleteTexture(r.t); w=Math.max(8,w>>1); h=Math.max(8,h>>1); }
      S[key]=r; }
    if(Math.abs((r.dt||0)-dt)>1e-6){ r.dt=dt; r.n=0; } return r; }
  function push(r,src,t){ if(r.n&&t<r.last+r.dt*0.98) return; r.head=r.n?(r.head+1)%r.N:0; pass("copy",{ring:r,layer:r.head},{uA:src}); r.n=Math.min(r.N,r.n+1); r.last=r.n>1&&t-r.last<r.dt*1.5?r.last+r.dt:t; }
  const ringU=(r,t)=>({uRing:r,uN:r.N,uHead:r.head,uCnt:r.n,uDt:r.dt,uAge:Math.max(0,t-r.last)});
  function pair(key,w,h){ let s=S[key]; if(!s||s.prev.w!==w||s.prev.h!==h){ free(s); s=S[key]={prev:tex2(w,h,true),cur:tex2(w,h,true),fresh:true}; } return s; }
  // avanza un estado acumulado: en un cuadro nuevo lo que era actual pasa a ser el anterior
  function step(s,isNew,name,v){ if(s.fresh) s.init=true; else if(isNew){ const a=s.prev; s.prev=s.cur; s.cur=a; s.init=false; } s.fresh=false; pass(name,s.cur,{...v,uB:s.prev,uFirst:s.init?1:0}); return s.cur; }

  const LAY=["grade","film","riso","slit","tdisp","trails","sort"];
  function needs(L){
    const on=(a,b)=>LAY.some(k=>L[k].on&&(L[k].mask===a||L[k].mask===b));
    return {motion:L.motion.on||on("motion","still")||(L.trails.on&&L.trails.mode==="move")||(L.tdisp.on&&L.tdisp.by==="motion"),
      depth:L.depth.on||on("near","far")||(L.tdisp.on&&(L.tdisp.by==="far"||L.tdisp.by==="near")),
      any:["motion","slit","tdisp","trails","depth","sort"].some(k=>L[k].on)||on("motion","still")||on("near","far")}; }

  /* o = {tex, W, H, look, t (segundos de salida; null en fotos y miniaturas), fps, budget (bytes para el historial), useDepth, cols:{motion,depth}}
     Devuelve {tex, uni}: la imagen final (con mipmaps) y lo que necesita el shader del look para sus máscaras */
  function run(o){
    const L=o.look, N=needs(L), {W,H}=o, time=o.t!=null, t=o.t||0; if(S.W!==W||S.H!==H){ wipe(); S.W=W; S.H=H; lastT=null; }
    if(time&&lastT!=null&&(t<lastT-1e-4||t-lastT>(o.gap||0.6))) reset();
    const isNew=time&&(lastT==null||t>lastT+1e-4), dt=lastT==null?1/o.fps:Math.min(0.6,t-lastT); if(isNew){ S.dt=dt; lastT=t; }
    const d=S.dt||1/o.fps, D=L.depth; gl.disable(gl.BLEND);
    com={uDep:dep,uDepOk:o.useDepth&&depOk?1:0,uDepK:D.focus,uDepS:0.02+D.range*0.25,uMotOk:0};
    if(!S.a){ S.a=tex2(W,H,false,true); S.b=tex2(W,H,false,true); }
    let cur={t:o.tex,w:W,h:H}, flip=false; const raw=cur, next=()=>{ flip=!flip; return flip?S.a:S.b; }, mips=x=>{ gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,x.t); gl.generateMipmap(gl.TEXTURE_2D); };
    const step1=(name,v)=>{ const x=next(); pass(name,x,{uA:cur,...v}); cur=x; };
    if(N.motion&&time){
      const m=L.motion, q=Math.min(1,480/Math.max(W,H)), lw=Math.round(W*q), lh=Math.round(H*q), useBg=m.ref!=="ago", span=m.hole&&!useBg?Math.max(2.5,m.cmp*3):m.cmp, wantBg=useBg||m.bg==="still";
      if(!S.now||S.now.w!==lw||S.now.h!==lh){ free(S.now); free(S.d1); free(S.d2); S.now=tex2(lw,lh); S.d1=tex2(lw,lh); S.d2=tex2(lw,lh); }
      pass("copy",S.now,{uA:raw}); const r=ring("low",lw,lh,span,o.fps,60e6), bg=wantBg?pair("bg",W,H):null;
      const ref=!bg||bg.fresh?raw:isNew?bg.cur:bg.init?raw:bg.prev; // el fondo tal como estaba antes de este cuadro
      pass("diff",S.d1,{uA:S.now,uB:ref,...ringU(r,t),uUseBg:useBg?1:0,uCmp:m.cmp,uSpan:span,uHole:m.hole?1:0,uThr:m.thr,uSoft:m.soft,uClean:m.clean}); pass("grow",S.d2,{uA:S.d1,uGrow:m.grow,uClean:m.clean});
      if(bg) step(bg,isNew,"bg",{uA:raw,uC:S.d2,uK:m.ref==="first"?0:1-Math.exp(-d/Math.max(0.2,m.ref==="bg"?m.cmp*4:4))});
      if(isNew) push(r,S.now,t);
      const A=step(pair("acc",W,H),isNew,"acc",{uA:raw,uC:S.d2,uFade:m.inf?0:d/Math.max(0.02,m.fade),uMix:ix(["normal","light","dark"],m.mix)}); com.uMot=A; com.uMotOk=1;
    }
    if(time&&(L.slit.on||L.tdisp.on)){
      const s=L.slit, e=L.tdisp, r=ring("hist",W,H,(s.on?s.dur:0)+(e.on?e.dur:0),o.fps,o.budget);
      step1("time",{...ringU(r,t),uSOn:s.on?1:0,uSDur:s.dur,uSInv:s.inv?1:0,uSBands:s.bands,uSPos:s.pos,uSMode:s.mode==="slit"?1:0,uSAx:ix(["v","h","diag","radial"],s.axis),uSMask:MASKS[s.mask],
        uDOn:e.on?1:0,uDDur:e.dur,uDBands:e.bands,uDBy:ix(["far","near","light","dark","motion","noise"],e.by),uDMask:MASKS[e.mask]});
      if(isNew) push(r,raw,t); }
    if(L.motion.on&&time&&L.motion.view!=="none") step1("view",{uB:S.bg?S.bg.cur:null,uView:ix(["mask","now","accum"],L.motion.view),uBg:ix(["black","white","video","still"],L.motion.bg),uCol:o.cols.motion});
    if(L.trails.on&&time){ const r=L.trails, mode=ix(["move","long","light","max","min"],r.mode), v={uA:cur,uC:mode===0?S.d2:null,uMode:mode,uMask:MASKS[r.mask]};
      const tr=pair("tr",W,H); if(tr.mode!==mode){ tr.mode=mode; tr.fresh=true; } if(tr.fresh) tr.n=1; else if(isNew) tr.n++;
      const dec=r.inf?(mode===1?(tr.n-1)/tr.n:1):Math.exp(-d/Math.max(0.02,r.dur*(mode===1?0.5:0.4))); // exposición infinita = promedio de todo lo visto
      const T=step(tr,isNew,"trail",{...v,uThr:r.thr,uFade:r.inf?0:d/Math.max(0.05,r.dur),uDec:dec});
      step1("trailOut",{uB:T,uC:v.uC,uMode:mode,uMask:v.uMask,uAmt:r.amt,uGain:r.gain}); }
    if(D.on&&com.uDepOk){ if(D.fx==="focus"&&cur!==raw) mips(cur); step1("depth",{uPalT:pal,uPal:ix(Object.keys(PAL_HEX),D.pal),uFx:ix(["fog","focus","lines","map","cut","relief","scan"],D.fx),uAmt:D.amt,uFocus:D.fx==="fog"?1-D.focus:D.focus,uRange:D.range,uLines:D.lines,uSpeed:D.speed,uTime:t,uCol:o.cols.depth}); }
    if(L.sort.on){ step1("pack",{uMask:MASKS[L.sort.mask]}); if(!S.px||S.px.length!==W*H*4) S.px=new Uint8Array(W*H*4);
      gl.pixelStorei(gl.PACK_ALIGNMENT,4); gl.readPixels(0,0,W,H,gl.RGBA,gl.UNSIGNED_BYTE,S.px); sortPixels(S.px,W,H,L.sort);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,cur.t); gl.pixelStorei(gl.UNPACK_ALIGNMENT,4); gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,W,H,gl.RGBA,gl.UNSIGNED_BYTE,S.px); }
    if(cur!==raw) mips(cur);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null); return {tex:cur.t,uni:com};
  }
  function setDepth(data,w,h){ depOk=!!data; if(!data) return; gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,dep); gl.pixelStorei(gl.UNPACK_ALIGNMENT,1); gl.texImage2D(gl.TEXTURE_2D,0,gl.R16F,w,h,0,gl.RED,gl.FLOAT,data); gl.pixelStorei(gl.UNPACK_ALIGNMENT,4); }
  return {run,reset,needs,setDepth,black:black.t,state:()=>S};
};
window.StudioFX.MASK_GLSL=MASK_GLSL; window.StudioFX.MASKS=MASKS; window.StudioFX.sortPixels=sortPixels;
})();
