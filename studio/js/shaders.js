// Shaders GLSL (WebGL2). Convención: todas las texturas guardan la imagen con la fila 0 = arriba, y cada pasada
// usa uv = gl_FragCoord.xy / uRes sin invertir. Solo la pasada "present" invierte para mostrar en pantalla.
// Cada efecto define vec4 fx(vec2 uv, vec2 fc); la envoltura aplica mezcla, opacidad y máscara.

export const VS = `#version 300 es
void main(){ vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2); gl_Position=vec4(p*2.0-1.0,0.0,1.0); }`;

const HEAD = `#version 300 es
precision highp float; precision highp int;
uniform sampler2D uIn; uniform vec2 uRes; uniform float uU, uT, uSeed, uFrame;
out vec4 outColor;
float luma(vec3 c){ return dot(c,vec3(0.2126,0.7152,0.0722)); }
float h12(vec2 p){ vec3 q=fract(vec3(p.xyx)*0.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(h12(i),h12(i+vec2(1,0)),f.x),mix(h12(i+vec2(0,1)),h12(i+vec2(1,1)),f.x),f.y); }
vec3 rgb2hsv(vec3 c){ vec4 K=vec4(0.0,-1.0/3.0,2.0/3.0,-1.0); vec4 p=mix(vec4(c.bg,K.wz),vec4(c.gb,K.xy),step(c.b,c.g));
  vec4 q=mix(vec4(p.xyw,c.r),vec4(c.r,p.yzx),step(p.x,c.r)); float d=q.x-min(q.w,q.y); return vec3(abs(q.z+(q.w-q.y)/(6.0*d+1e-10)),d/(q.x+1e-10),q.x); }
vec3 hsv2rgb(vec3 c){ vec3 p=abs(fract(c.xxx+vec3(1.0,2.0/3.0,1.0/3.0))*6.0-3.0); return c.z*mix(vec3(1.0),clamp(p-1.0,0.0,1.0),c.y); }
vec3 tex(vec2 uv){ return texture(uIn,uv).rgb; }
vec3 screen(vec3 a, vec3 b){ return 1.0-(1.0-a)*(1.0-b); }
`;

// envoltura: mezcla con la entrada según modo, opacidad y máscara (guía, luz propia o nada)
const WRAP = `
uniform sampler2D uMaskTex; uniform float uMaskMode, uMaskLo, uMaskHi, uMaskSoft, uMaskInv, uOp, uBlend, uHasBase; uniform sampler2D uBase; // uBase: sobre qué se mezcla, cuando la capa lee otra imagen que la que viene de arriba
vec3 blendFn(vec3 b, vec3 s, float mode){ int m=int(mode+0.5);
  if(m==1) return screen(b,s);
  if(m==2) return b*s;
  if(m==3) return mix(2.0*b*s, 1.0-2.0*(1.0-b)*(1.0-s), step(0.5,b));
  if(m==4) return mix(2.0*b*s+b*b*(1.0-2.0*s), sqrt(max(b,0.0))*(2.0*s-1.0)+2.0*b*(1.0-s), step(0.5,s));
  if(m==5) return min(b+s,vec3(1.0));
  if(m==6) return max(b,s);
  if(m==7) return min(b,s);
  if(m==8) return abs(b-s);
  if(m==9){ vec3 hb=rgb2hsv(b), hs=rgb2hsv(s); return hsv2rgb(vec3(hs.x,hs.y,hb.z)); }
  if(m==10) return clamp(b+(luma(s)-luma(b)),0.0,1.0);
  return s; }
float maskAt(vec2 uv){
  if(uMaskMode<0.5) return 1.0;
  float v = uMaskMode<1.5 ? luma(texture(uMaskTex,uv).rgb) : luma(uHasBase>0.5?texture(uBase,uv).rgb:texture(uIn,uv).rgb);
  float s=max(uMaskSoft,0.001);
  float a = uMaskLo<=0.001 ? 1.0 : smoothstep(uMaskLo-s,uMaskLo+s,v);
  float b = uMaskHi>=0.999 ? 1.0 : 1.0-smoothstep(uMaskHi-s,uMaskHi+s,v);
  float m=a*b; return uMaskInv>0.5?1.0-m:m; }
void main(){ vec2 fc=gl_FragCoord.xy, uv=fc/uRes; /*MODS*/ vec4 base=uHasBase>0.5?texture(uBase,uv):texture(uIn,uv); vec4 f=fx(uv,fc);
  vec3 r=blendFn(base.rgb,clamp(f.rgb,0.0,1.0),uBlend); float m=clamp(uOp*maskAt(uv)*f.a,0.0,1.0);
  outColor=vec4(mix(base.rgb,r,m),1.0); }`;

// ---------- efectos de una pasada ----------
const FX = {
grade: `uniform float u_exp,u_con,u_hi,u_sh,u_wht,u_blk,u_temp,u_tint,u_sat,u_vib,u_fade,u_bw,u_bwf,u_split,u_bal; uniform vec3 u_shCol,u_hiCol;
vec4 fx(vec2 uv, vec2 fc){ vec3 c=tex(uv);
  c*=exp2(u_exp);
  c*=vec3(1.0+u_temp*0.12,1.0-u_tint*0.08,1.0-u_temp*0.14);
  float l=luma(c);
  c+=u_sh*0.22*(1.0-smoothstep(0.0,0.55,l));
  c+=u_hi*0.22*smoothstep(0.45,1.0,l);
  float bp=u_blk*0.08, wp=1.0-u_wht*0.15; c=(c-bp)/max(0.2,wp-bp);
  c=clamp(c,0.0,1.4);
  vec3 s=c*c*(3.0-2.0*c);
  c=u_con>=0.0?mix(c,s,u_con*1.4):mix(c,vec3(0.5)+(c-0.5)*0.5,-u_con);
  l=luma(c);
  if(u_bw>0.5){ int f=int(u_bwf+0.5); vec3 w=f==1?vec3(0.6,0.32,0.08):f==2?vec3(0.45,0.47,0.08):f==3?vec3(0.2,0.65,0.15):f==4?vec3(0.12,0.3,0.58):vec3(0.33,0.47,0.20); c=vec3(dot(c,w)); }
  else { c=mix(vec3(l),c,1.0+u_sat); vec3 hv=rgb2hsv(clamp(c,0.0,1.0)); c=mix(vec3(luma(c)),c,1.0+u_vib*(1.0-hv.y)); }
  l=luma(c); float b=u_bal*0.25;
  c+=(u_shCol-0.5)*u_split*0.35*(1.0-smoothstep(0.0,0.6+b,l));
  c+=(u_hiCol-0.5)*u_split*0.28*smoothstep(0.4+b,1.0,l);
  c=c*(1.0-u_fade*0.12)+u_fade*0.09;
  return vec4(clamp(c,0.0,1.0),1.0); }`,

grain: `uniform float u_amt,u_size,u_rough,u_chroma,u_resp,u_shad,u_anim;
vec4 fx(vec2 uv, vec2 fc){ vec3 c=tex(uv); float sz=max(0.5,u_size*uU);
  float sd=(u_anim>0.5?uFrame*0.618034:0.0)+uSeed; vec2 p=fc/sz;
  float n1=vnoise(p+sd*37.0), n2=vnoise(p*2.03+sd*11.0+5.3), n3=vnoise(p*4.1+sd*7.0+9.1);
  float g=n1-0.5+u_rough*(n2-0.5)*0.9+u_rough*u_rough*(n3-0.5)*0.6;
  vec3 gc=vec3(g);
  if(u_chroma>0.0){ vec3 cg=vec3(vnoise(p+sd*13.0+1.7),vnoise(p+sd*17.0+3.1),vnoise(p+sd*19.0+7.7))-0.5; gc=mix(gc,cg,u_chroma); }
  float l=luma(c), mid=1.0-abs(l-0.5)*2.0;
  float w=mix(1.0,mid,u_resp)+u_shad*(1.0-smoothstep(0.0,0.35,l))*0.6;
  return vec4(clamp(c+gc*u_amt*0.35*w,0.0,1.0),1.0); }`,

dispersion: `uniform float u_mode,u_amt,u_ang,u_center,u_steps,u_spec,u_x,u_y;
vec3 specW(float t){ return clamp(vec3(1.0-abs(t-0.1)*2.6, 1.0-abs(t-0.5)*2.6, 1.0-abs(t-0.9)*2.6),0.0,1.0)+0.02; }
vec4 fx(vec2 uv, vec2 fc){
  vec2 dir; float k=1.0;
  if(u_mode<0.5){ vec2 d=uv-vec2(u_x,u_y); vec2 da=d*vec2(uRes.x/uRes.y,1.0); float r=length(da)/0.7071; k=smoothstep(u_center*0.8,1.0+u_center*0.3,r)+0.15*(1.0-u_center); dir=d; }
  else { float a=radians(u_ang); dir=vec2(cos(a),sin(a))*0.5; }
  float amt=u_amt*0.06*k; int n=int(u_steps+0.5); vec3 acc=vec3(0.0), ws=vec3(0.0);
  for(int i=0;i<16;i++){ if(i>=n) break; float t=n>1?float(i)/float(n-1):0.5;
    vec3 w=u_spec>0.5?specW(t):(t<0.34?vec3(1,0,0):(t<0.67?vec3(0,1,0):vec3(0,0,1)));
    acc+=tex(uv+dir*amt*(t-0.5)*2.0)*w; ws+=w; }
  return vec4(acc/max(ws,vec3(1e-4)),1.0); }`,

vignette: `uniform float u_amt,u_size,u_soft,u_round; uniform vec3 u_col;
vec4 fx(vec2 uv, vec2 fc){ vec3 c=tex(uv); vec2 q=(uv-0.5)*2.0; float asp=uRes.x/uRes.y;
  // redondez 0: sigue la forma del cuadro; 1: círculo en píxeles
  q=mix(q,q*vec2(asp,1.0)/max(asp,1.0),u_round);
  float pw=mix(5.0,2.0,u_round); float d=pow(pow(abs(q.x),pw)+pow(abs(q.y),pw),1.0/pw);
  float st=0.25+u_size*0.9; float v=smoothstep(st,st+0.05+u_soft*1.1,d);
  if(u_amt>=0.0) c=mix(c,u_col*mix(1.0,luma(c)*1.5,step(0.01,luma(u_col))),v*u_amt); else c=c+(1.0-c)*v*(-u_amt)*0.8;
  return vec4(clamp(c,0.0,1.0),1.0); }`,

sharpen: `uniform float u_amt,u_rad,u_thr;
vec4 fx(vec2 uv, vec2 fc){ vec3 c=tex(uv); vec2 e=u_rad*max(uU,0.5)/uRes;
  vec3 b=(tex(uv+vec2(e.x,0.0))+tex(uv-vec2(e.x,0.0))+tex(uv+vec2(0.0,e.y))+tex(uv-vec2(0.0,e.y)))*0.18
        +(tex(uv+e)+tex(uv-e)+tex(uv+vec2(e.x,-e.y))+tex(uv+vec2(-e.x,e.y)))*0.07;
  vec3 d=c-b; float m=smoothstep(u_thr,u_thr*2.0+0.002,abs(luma(d)));
  return vec4(clamp(c+d*u_amt*1.8*m,0.0,1.0),1.0); }`,

riso: `uniform float u_mode,u_off,u_ang,u_dens,u_half,u_hsize,u_tex; uniform vec3 u_ink1,u_ink2,u_paper;
float dotScreen(float a,vec2 fc,float ang){ float s=sin(ang),co=cos(ang); vec2 p=mat2(co,-s,s,co)*fc/(u_hsize*uU);
  float d=length(fract(p)-0.5), r=sqrt(clamp(a,0.0,1.0))*0.72, aa=0.7/(u_hsize*uU); return 1.0-smoothstep(r-aa,r+aa,d); }
vec4 fx(vec2 uv, vec2 fc){ vec2 off=u_off*uU*vec2(cos(radians(u_ang)),sin(radians(u_ang)))/uRes;
  if(u_mode<0.5) return vec4(tex(uv+off).r,tex(uv).g,tex(uv-off).b,1.0);
  float l1=luma(tex(uv)), l2=luma(tex(uv+off));
  float a1=clamp((0.78-l1)*1.5*u_dens,0.0,1.0), a2=clamp((0.97-l2)*1.05*u_dens,0.0,1.0)*0.85;
  if(u_half>0.5){ a1=dotScreen(a1,fc,0.26); a2=dotScreen(a2,fc+off*uRes,1.31); }
  float pn=(vnoise(fc/(2.0*uU))*0.06+vnoise(fc/(40.0*uU))*0.05)*u_tex*2.0;
  return vec4(u_paper*(1.0-pn*0.5)*mix(vec3(1.0),u_ink1,a1)*mix(vec3(1.0),u_ink2,a2),1.0); }`,

dither: `uniform float u_mode,u_px,u_levels,u_colmode,u_bias,u_inv,uPalN,uGly,uDiff; uniform vec3 u_ink1,u_ink2; uniform sampler2D uPal,uG,uD;
vec3 nearest(vec3 c){ vec3 b=vec3(0.0); float bd=9.0; for(int i=0;i<8;i++){ if(float(i)>=uPalN) break; vec3 p=texelFetch(uPal,ivec2(i,0),0).rgb, d=c-p; float q=dot(d*d,vec3(0.3,0.59,0.11)); if(q<bd){ bd=q; b=p; } } return b; }
float bayer8(vec2 p){ ivec2 q=ivec2(mod(p,8.0)); int x=q.x, y=q.y, xr=x^y;
  int v=((xr&1)<<5)|((x&1)<<4)|((xr&2)<<2)|((x&2)<<1)|((xr&4)>>1)|((x&4)>>2); return (float(v)+0.5)/64.0; }
float bayer4(vec2 p){ ivec2 q=ivec2(mod(p,4.0)); int x=q.x, y=q.y, xr=x^y; int v=((xr&1)<<3)|((x&1)<<2)|(xr&2)|((x&2)>>1); return (float(v)+0.5)/16.0; }
// ruido azul aproximado: ruido blanco al que se le resta su promedio vecino
float bn(vec2 p){ float a=0.0; for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++) if(i!=0||j!=0) a+=h12(p+vec2(i,j)); return clamp(0.5+(h12(p)-a/8.0)*0.62,0.004,0.996); }
float ign(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(0.06711056,0.00583715)))); }
vec4 fx(vec2 uv, vec2 fc){ int m=int(u_mode+0.5); float s=max(1.0,u_px*max(uU,0.5));
  if(m==9){ vec2 cs=vec2(s*2.0,s*3.2), g=floor(fc/cs); vec3 k=tex((g+0.5)*cs/uRes); float l=clamp(luma(k)+u_bias,0.0,1.0); if(u_inv>0.5) l=1.0-l; float i=floor(pow(l,0.65)*(uGly-0.001)); vec2 q=fract(fc/cs); q.y=0.13+q.y*0.74; float a=texture(uG,vec2((i+q.x)/16.0,q.y)).r;
    vec3 hi=u_colmode<0.5?u_ink2:u_colmode<1.5?min(k/max(max(k.r,max(k.g,k.b)),0.05)*(0.6+0.4*l),1.0):nearest(k*1.15), lo=u_colmode<0.5?u_ink1:u_colmode<1.5?k*0.22:texelFetch(uPal,ivec2(0,0),0).rgb; return vec4(mix(lo,hi,a),1.0); }
  if(m==7||m==8){ if(uDiff<0.5) return vec4(tex(uv),1.0); vec3 q=texture(uD,uv).rgb; return vec4(u_colmode<0.5?mix(u_ink1,u_ink2,u_inv>0.5?1.0-q.r:q.r):u_inv>0.5?1.0-q:q,1.0); }
  vec2 cell=floor(fc/s); vec3 c=tex((cell+0.5)*s/uRes); float th;
  if(m==4) th=bn(cell); else if(m==5||m==6){ float w=s*3.0; c=tex((floor(fc/w)+0.5)*w/uRes); if(m==5) c=tex(uv); vec2 p=mat2(0.7071,-0.7071,0.7071,0.7071)*fc/w; if(m==5) th=0.5+0.25*(cos(p.x*6.2832)+cos(p.y*6.2832)); else { float l=luma(tex(uv))+u_bias, a=abs(fract(p.x)-0.5)*2.0, b=abs(fract(p.y)-0.5)*2.0; th=l<0.35?min(a,b)*0.7:l<0.7?0.35+a*0.35:0.7+a*0.3; c=tex(uv); } th=clamp(th,0.01,0.99); }
  else th=m==0?bayer4(cell):m==1?bayer8(cell):m==2?ign(cell):fract(cell.y*0.5+cell.x*0.125);
  if(u_inv>0.5) c=1.0-c; if(u_colmode>1.5) return vec4(nearest(clamp(c+u_bias+(th-0.5)*(1.6/uPalN+0.15),0.0,1.0)),1.0);
  float L=max(u_levels-1.0,1.0);
  if(u_colmode<0.5){ float l=clamp(luma(c)+u_bias,0.0,1.0); float q=clamp(floor(l*L+th)/L,0.0,1.0); return vec4(mix(u_ink1,u_ink2,q),1.0); }
  vec3 q=clamp(floor(clamp(c+u_bias,0.0,1.0)*L+th)/L,0.0,1.0); return vec4(q,1.0); }`,

glitch: `uniform sampler2D uGuide; uniform float uHasGuide,u_amt,u_block,u_shift,u_rgb,u_lines,u_noise,u_post,u_speed,u_seed;
vec4 fx(vec2 uv, vec2 fc){ float tt=floor(uT*u_speed)+u_seed*13.0; vec2 suv=uv;
  vec2 b=floor(uv/vec2(u_block*1.6,u_block)); float r=h12(b+tt*1.37); if(uHasGuide>0.5&&luma(texture(uGuide,clamp((b+0.5)*vec2(u_block*1.6,u_block),0.0,1.0)).rgb)<0.3) return vec4(tex(uv),1.0);
  if(r<u_amt*0.55){ suv.x+=(h12(b+tt+3.1)-0.5)*u_shift*0.35; suv.y+=(h12(b+tt+5.7)-0.5)*u_shift*0.04; }
  float row=floor(fc.y/(2.0*max(uU,0.5))); if(h12(vec2(row,tt))<u_lines*0.18*u_amt) suv.x+=(h12(vec2(row,tt+1.0))-0.5)*0.1*u_lines;
  vec2 ro=vec2(u_rgb*0.014*u_amt*(0.4+h12(vec2(tt,1.3))),0.0);
  vec3 c=vec3(tex(suv+ro).r,tex(suv).g,tex(suv-ro).b);
  float band=step(1.0-u_noise*0.35*u_amt,h12(vec2(floor(fc.y/(7.0*max(uU,0.5))),tt+7.0)));
  c=mix(c,vec3(h12(fc+tt)),band*0.85);
  if(u_post>0.0){ float lv=mix(48.0,3.0,u_post); c=floor(c*lv)/lv; }
  return vec4(c,1.0); }`,

displace: `uniform sampler2D uGuide,uFlow; uniform float uHasF,uHasGuide,u_amt,u_ang,u_mode,u_freq;
vec4 fx(vec2 uv, vec2 fc){ float g=uHasGuide>0.5?luma(texture(uGuide,uv).rgb):luma(tex(uv)); vec2 d=vec2(cos(radians(u_ang)),sin(radians(u_ang)));
  int m=int(u_mode+0.5); vec2 u2;
  if(m==0) u2=uv+d*(g-0.5)*u_amt*0.25;
  else if(m==1) u2=uv+d*sin(g*u_freq*6.2832+uT*2.0)*u_amt*0.03;
  else if(m==3){ vec2 e=2.5*max(uU,0.4)/uRes; vec2 k; if(uHasGuide>0.5) k=vec2(luma(texture(uGuide,uv+vec2(e.x,0.0)).rgb)-luma(texture(uGuide,uv-vec2(e.x,0.0)).rgb),luma(texture(uGuide,uv+vec2(0.0,e.y)).rgb)-luma(texture(uGuide,uv-vec2(0.0,e.y)).rgb)); else k=vec2(luma(tex(uv+vec2(e.x,0.0)))-luma(tex(uv-vec2(e.x,0.0))),luma(tex(uv+vec2(0.0,e.y)))-luma(tex(uv-vec2(0.0,e.y)))); u2=uv+k*u_amt*0.5; }
  else if(m==4) u2=uv+(uHasF>0.5?texture(uFlow,uv).xy:vec2(0.0))*u_amt*12.0;
  else u2=uv-d*g*u_amt*0.2;
  return vec4(tex(clamp(u2,0.0,1.0)),1.0); }`,

// uStep: con el cuadro anterior como entrada, el movimiento se mide por 1/30 de segundo
xform: `uniform float uStep,u_zoom,u_rot,u_x,u_y,u_sides,u_edge,u_hue;
vec4 fx(vec2 uv, vec2 fc){ vec2 asp=vec2(uRes.x/uRes.y,1.0), q=(uv-0.5-vec2(u_x,u_y)*uStep)*asp; float a=radians(-u_rot*uStep);
  q=mat2(cos(a),-sin(a),sin(a),cos(a))*q/pow(max(u_zoom,0.01),uStep);
  if(u_sides>1.5){ float w=6.2831853/floor(u_sides+0.5), g=atan(q.y,q.x), r=length(q); g=abs(mod(g,w)-w*0.5); q=r*vec2(cos(g),sin(g)); }
  vec2 p=q/asp+0.5; int e=int(u_edge+0.5); bool o=p.x<0.0||p.y<0.0||p.x>1.0||p.y>1.0;
  if(o){ if(e==0) return vec4(0.0); if(e==3) return vec4(0.0,0.0,0.0,1.0); p=e==1?1.0-abs(1.0-mod(p,2.0)):fract(p); }
  vec3 c=texture(uIn,p).rgb; if(u_hue!=0.0){ vec3 h=rgb2hsv(c); h.x=fract(h.x+u_hue*uStep/360.0); c=hsv2rgb(h); } return vec4(c,1.0); }`,

curves: `uniform float u_ch,u_p0,u_p1,u_p2,u_p3,u_p4;
float cv(float x){ float y[5]; y[0]=u_p0; y[1]=0.25+u_p1; y[2]=0.5+u_p2; y[3]=0.75+u_p3; y[4]=1.0+u_p4; float t=clamp(x,0.0,1.0)*4.0; int i=int(min(floor(t),3.0)); float u=t-float(i), a=y[i], b=y[i+1], ma=i>0?(b-y[i-1])*0.5:b-a, mb=i<3?(y[i+2]-a)*0.5:b-a, u2=u*u, u3=u2*u; return clamp((2.0*u3-3.0*u2+1.0)*a+(u3-2.0*u2+u)*ma+(3.0*u2-2.0*u3)*b+(u3-u2)*mb,0.0,1.0); }
vec4 fx(vec2 uv, vec2 fc){ vec3 c=tex(uv); int k=int(u_ch+0.5); if(k==0) c=vec3(cv(c.r),cv(c.g),cv(c.b)); else if(k==1){ float l=luma(c); c*=cv(l)/max(l,0.004); } else if(k==2) c.r=cv(c.r); else if(k==3) c.g=cv(c.g); else c.b=cv(c.b); return vec4(clamp(c,0.0,1.0),1.0); }`,
// separación en tintas: busca cuánta tinta de cada una, impresas una arriba de otra sobre el papel, se parece más al color
risosep: `uniform float u_n,u_off,u_screen,u_hsize,u_dens,u_tex; uniform vec3 u_ink1,u_ink2,u_ink3,u_ink4,u_paper;
vec4 sep(vec3 c){ vec3 K[4]; K[0]=1.0-u_ink1; K[1]=1.0-u_ink2; K[2]=1.0-u_ink3; K[3]=1.0-u_ink4; float a[4]; for(int i=0;i<4;i++) a[i]=0.3; int n=int(u_n+0.5); c*=u_paper;
  for(int s=0;s<7;s++) for(int i=0;i<4;i++){ if(i>=n) break; vec3 P=u_paper; for(int j=0;j<4;j++) if(j!=i&&j<n) P*=1.0-a[j]*K[j]; vec3 q=P*K[i]; a[i]=clamp((dot(P-c,q)-0.0002)/(dot(q,q)+0.0006),0.0,1.0); } return vec4(a[0],n>1?a[1]:0.0,n>2?a[2]:0.0,n>3?a[3]:0.0); }
float scr(float a,vec2 fc,float ang,float id){ int m=int(u_screen+0.5); if(m==0) return a; float h=u_hsize*max(uU,0.35); if(m==2) return smoothstep(-0.12,0.12,a-(vnoise(fc/max(h*0.28,1.0)+id*37.0)*0.55+h12(floor(fc/max(h*0.2,1.0))+id*11.0)*0.45)); float s=sin(ang),c=cos(ang); vec2 p=mat2(c,-s,s,c)*fc/h;
  if(m==3){ float d=abs(fract(p.x)-0.5)*2.0, w=0.8/h; return smoothstep(-w,w,a-d); } float d=length(fract(p)-0.5), r=sqrt(a)*0.72, w=0.7/h; return a<=0.004?0.0:1.0-smoothstep(r-w,r+w,d); }
vec4 fx(vec2 uv, vec2 fc){ vec2 o=u_off*uU/uRes; vec3 r=u_paper*(1.0-(vnoise(fc/(2.0*max(uU,0.4)))*0.05+vnoise(fc/(40.0*max(uU,0.4)))*0.04)*u_tex); int n=int(u_n+0.5);
  for(int i=0;i<4;i++){ if(i>=n) break; float f=float(i); vec2 d=i==0?vec2(0.0):vec2(cos(f*2.2),sin(f*2.2))*o; vec4 a=sep(tex(uv+d)); float v=clamp(a[i]*u_dens,0.0,1.0); v=scr(v,fc,i==0?0.26:i==1?1.31:i==2?0.0:0.785,f); v*=1.0-u_tex*0.35*vnoise(fc/(9.0*max(uU,0.4))+f*17.0); vec3 k=i==0?u_ink1:i==1?u_ink2:i==2?u_ink3:u_ink4; r*=mix(vec3(1.0),k,v); }
  return vec4(r,1.0); }`,
// recorre el campo de direcciones desde cada píxel, para los dos lados, y elige según la luz
fieldsort: `uniform sampler2D uGuide,uFlow; uniform float uHasGuide,uHasF,u_field,u_pick,u_len,u_smooth,u_lo,u_hi;
float lg(vec2 p){ return u_field>2.5&&uHasGuide>0.5?luma(texture(uGuide,p).rgb):luma(texture(uIn,p).rgb); }
vec2 dirAt(vec2 p){ if(u_field>1.5&&u_field<2.5){ vec2 v=uHasF>0.5?texture(uFlow,p).xy*uRes:vec2(0.0); float l=length(v); return l<0.05?vec2(0.0):v/l; } vec2 e=(1.5+u_smooth*9.0)*max(uU,0.35)/uRes, g=vec2(0.0);
  for(int i=-1;i<=1;i++){ float o=float(i); g.x+=lg(p+vec2(e.x,o*e.y))-lg(p+vec2(-e.x,o*e.y)); g.y+=lg(p+vec2(o*e.x,e.y))-lg(p+vec2(o*e.x,-e.y)); } float l=length(g); g=l<0.004?vec2(0.0,1.0):g/l; return u_field>0.5&&u_field<1.5?g:vec2(-g.y,g.x); }
vec4 fx(vec2 uv, vec2 fc){ vec3 c=tex(uv); float l0=luma(c); if(l0<u_lo||l0>u_hi) return vec4(c,1.0); float st=u_len*min(uRes.x,uRes.y)/10.0; vec3 sum=c,mx=c,mn=c; float w=1.0,lx=l0,ln=l0,rk=0.0,cn=1.0;
  for(int s=0;s<2;s++){ vec2 p=uv, d0=dirAt(uv)*(s==0?1.0:-1.0); for(int i=0;i<10;i++){ p+=d0*st/uRes; if(p.x<0.0||p.y<0.0||p.x>1.0||p.y>1.0) break; vec3 q=texture(uIn,p).rgb; float l=luma(q); if(l<u_lo||l>u_hi) break; sum+=q; w+=1.0; if(l>lx){ lx=l; mx=q; } if(l<ln){ ln=l; mn=q; } if(s==0) rk+=1.0; cn+=1.0; vec2 d=dirAt(p); d0=dot(d,d0)<0.0?-d:d; if(dot(d,d)<0.01) break; } }
  int k=int(u_pick+0.5); vec3 r=k==0?mx:k==1?mn:sum/w; if(k==3){ float t=rk/max(cn-1.0,1.0); r=t<0.5?mix(mn,sum/w,t*2.0):mix(sum/w,mx,t*2.0-1.0); } return vec4(r,1.0); }`,

// ---------- guías de una pasada (salida en gris) ----------
g_key: `uniform float u_mode,u_lo,u_hi,u_hue,u_htol,u_soft;
vec4 fx(vec2 uv, vec2 fc){ vec3 c=tex(uv); int m=int(u_mode+0.5); float v, s=max(u_soft,0.001);
  if(m==1){ vec3 h=rgb2hsv(c); float dh=abs(mod(h.x*360.0-u_hue+540.0,360.0)-180.0); v=(1.0-smoothstep(u_htol*(1.0-s),u_htol*(1.0+s)+1.0,dh))*smoothstep(0.08,0.25,h.y)*smoothstep(0.05,0.15,h.z); }
  else { float x=m==0?luma(c):rgb2hsv(c).y; v=(u_lo<=0.001?1.0:smoothstep(u_lo-s,u_lo+s,x))*(u_hi>=0.999?1.0:1.0-smoothstep(u_hi-s,u_hi+s,x)); }
  return vec4(vec3(v),1.0); }`,

g_edges: `uniform float u_gain,u_blur;
vec4 fx(vec2 uv, vec2 fc){ vec2 e=(1.0+u_blur*4.0)*max(uU,0.5)/uRes;
  float tl=luma(tex(uv+vec2(-e.x,-e.y))), t=luma(tex(uv+vec2(0,-e.y))), tr=luma(tex(uv+vec2(e.x,-e.y)));
  float l=luma(tex(uv+vec2(-e.x,0))), r=luma(tex(uv+vec2(e.x,0)));
  float bl=luma(tex(uv+vec2(-e.x,e.y))), b=luma(tex(uv+vec2(0,e.y))), br=luma(tex(uv+e));
  float gx=tr+2.0*r+br-tl-2.0*l-bl, gy=bl+2.0*b+br-tl-2.0*t-tr;
  return vec4(vec3(clamp(length(vec2(gx,gy))*u_gain*0.5,0.0,1.0)),1.0); }`,

g_grad: `uniform float u_type,u_ang,u_x,u_y,u_size,u_soft,u_noise,u_nspeed;
vec4 fx(vec2 uv, vec2 fc){ vec2 asp=vec2(uRes.x/uRes.y,1.0); vec2 p=(uv-vec2(u_x,u_y))*asp; int t=int(u_type+0.5); float v;
  float a=radians(u_ang); vec2 n=vec2(cos(a),sin(a));
  if(t==1){ float d=length(p); v=1.0-smoothstep(u_size*0.8,u_size*0.8+u_soft*0.8+0.001,d); }
  else if(t==2){ float d=abs(dot(p,vec2(-n.y,n.x))); v=1.0-smoothstep(u_size*0.5,u_size*0.5+u_soft*0.6+0.001,d); }
  else { float d=dot(p,n); v=smoothstep(-u_soft*0.5-0.001,u_soft*0.5+0.001,d-(u_size-0.5)*0.0); }
  if(u_noise>0.0){ float nz=vnoise(uv*vec2(uRes.x/uRes.y,1.0)*4.0+vec2(uT*u_nspeed,uT*u_nspeed*0.7))*0.66+vnoise(uv*13.0+uT*u_nspeed*1.3)*0.34; v=clamp(v+(nz-0.5)*u_noise*1.4,0.0,1.0); }
  return vec4(vec3(v),1.0); }`,
};

// ---------- pasadas internas ----------
const INTERNAL = {
// encuadre: toma el original con centro, escala y giro (y espejo para la cámara frontal)
view: `uniform sampler2D uSrc; uniform vec2 uSrcSize, uCenter; uniform float uK, uAng, uMirror, uFill;
void main(){ vec2 o=gl_FragCoord.xy-uRes*0.5; float c=cos(uAng), s=sin(uAng); vec2 d=o/uK;
  vec2 p=uCenter+vec2(c*d.x-s*d.y, s*d.x+c*d.y); if(uMirror>0.5) p.x=uSrcSize.x-p.x; vec2 suv=p/uSrcSize;
  bool out_=suv.x<0.0||suv.y<0.0||suv.x>1.0||suv.y>1.0;
  if(!out_){ outColor=vec4(texture(uSrc,suv).rgb,1.0); return; }
  if(uFill>1.5){ // desenfoque: el original entero "cubriendo" la salida, muy desenfocado
    float k=1.1*max(uRes.x/uSrcSize.x,uRes.y/uSrcSize.y); vec2 q=o/k/uSrcSize+0.5;
    outColor=vec4(textureLod(uSrc,q,5.0+log2(max(1.0,1.0/k))).rgb*0.85,1.0); return; }
  if(uFill>0.5){ suv=1.0-abs(1.0-mod(abs(suv),2.0)); outColor=vec4(texture(uSrc,suv).rgb,1.0); return; } // espejo
  outColor=vec4(0,0,0,1); }`,
// promedio progresivo (mezcla de cuadros del hyperlapse)
accum: `uniform sampler2D uA; uniform float uW; void main(){ vec2 uv=gl_FragCoord.xy/uRes; outColor=vec4(mix(texture(uA,uv).rgb,texture(uIn,uv).rgb,uW),1.0); }`,
present: `uniform float uDith; void main(){ vec2 uv=gl_FragCoord.xy/uRes; vec3 c=texture(uIn,vec2(uv.x,1.0-uv.y)).rgb; if(uDith>0.5) c+=(h12(gl_FragCoord.xy)-0.5)/255.0; outColor=vec4(c,1.0); }`,
copy: `void main(){ outColor=texture(uIn,gl_FragCoord.xy/uRes); }`,
rotate: `uniform float uRot; void main(){ vec2 p=gl_FragCoord.xy/uRes; int r=int(uRot+0.5); vec2 q=r==1?vec2(p.y,1.0-p.x):r==2?1.0-p:r==3?vec2(1.0-p.y,p.x):p; outColor=vec4(texture(uIn,q).rgb,1.0); }`,
flipy: `void main(){ vec2 uv=gl_FragCoord.xy/uRes; outColor=texture(uIn,vec2(uv.x,1.0-uv.y)); }`,
blocks: `void main(){ vec2 s=vec2(textureSize(uIn,0)); outColor=texelFetch(uIn,ivec2(min(gl_FragCoord.xy/uRes*s,s-1.0)),0); }`,
maskonly: `void main(){ float v=texture(uIn,gl_FragCoord.xy/uRes).r; outColor=vec4(vec3(smoothstep(0.35,0.65,v)),1.0); }`,
dim: `uniform float uK; void main(){ outColor=vec4(tex(gl_FragCoord.xy/uRes)*uK,1.0); }`,
solid: `uniform vec4 uC; void main(){ outColor=uC; }`,
// filtro dual de Kawase: bajar y subir
down: `uniform vec2 uHalf; void main(){ vec2 uv=gl_FragCoord.xy/uRes;
  vec3 s=tex(uv)*4.0+tex(uv-uHalf)+tex(uv+uHalf)+tex(uv+vec2(uHalf.x,-uHalf.y))+tex(uv-vec2(uHalf.x,-uHalf.y)); outColor=vec4(s/8.0,1.0); }`,
up: `uniform vec2 uHalf; uniform sampler2D uA; uniform float uHasA, uAddW;
void main(){ vec2 uv=gl_FragCoord.xy/uRes;
  vec3 s=tex(uv+vec2(-uHalf.x*2.0,0.0))+tex(uv+vec2(-uHalf.x,uHalf.y))*2.0+tex(uv+vec2(0.0,uHalf.y*2.0))+tex(uv+vec2(uHalf.x,uHalf.y))*2.0
        +tex(uv+vec2(uHalf.x*2.0,0.0))+tex(uv+vec2(uHalf.x,-uHalf.y))*2.0+tex(uv+vec2(0.0,-uHalf.y*2.0))+tex(uv+vec2(-uHalf.x,-uHalf.y))*2.0;
  vec3 r=s/12.0; if(uHasA>0.5) r+=texture(uA,uv).rgb*uAddW; outColor=vec4(r,1.0); }`,
// paso alto suave: lo que supera el umbral (con rodilla), en color o en gris
bright: `uniform float uThr, uKnee, uGray, uSat;
void main(){ vec2 uv=gl_FragCoord.xy/uRes; vec3 c=tex(uv); float l=max(max(c.r,c.g),c.b);
  float k=max(uKnee,1e-4); float soft=clamp(l-uThr+k,0.0,2.0*k); soft=soft*soft/(4.0*k);
  float w=max(soft,l-uThr)/max(l,1e-4); vec3 o=c*w; if(uGray>0.5) o=vec3(luma(o)); else o=mix(vec3(luma(o)),o,uSat);
  outColor=vec4(o,1.0); }`,
// desenfoque direccional o radial
blurdir: `uniform float uMode, uLen, uAng; uniform vec2 uC;
void main(){ vec2 uv=gl_FragCoord.xy/uRes; vec3 acc=vec3(0.0);
  vec2 d = uMode<1.5 ? vec2(cos(uAng),sin(uAng))*uLen*vec2(uRes.y/uRes.x,1.0) : (uv-uC)*uLen*2.0;
  for(int i=0;i<24;i++){ float t=float(i)/23.0-0.5; acc+=tex(uv+d*t); } outColor=vec4(acc/24.0,1.0); }`,
// estría anamórfica: desenfoque horizontal largo
streak: `uniform float uStep; void main(){ vec2 uv=gl_FragCoord.xy/uRes; vec3 a=vec3(0.0); float ws=0.0;
  for(int i=-6;i<=6;i++){ float w=exp(-float(i*i)/18.0); a+=tex(uv+vec2(float(i)*uStep/uRes.x,0.0))*w; ws+=w; } outColor=vec4(a/ws,1.0); }`,
// fantasmas y halo del destello (método de pantalla)
ghosts: `uniform float uGhosts, uSpacing, uHalo, uHaloR, uChroma;
vec3 chromaS(vec2 uv, vec2 dir, float d){ return vec3(texture(uIn,uv+dir*d).r, texture(uIn,uv).g, texture(uIn,uv-dir*d).b); }
void main(){ vec2 uv=gl_FragCoord.xy/uRes; vec2 tuv=1.0-uv; vec2 gv=(vec2(0.5)-tuv)*uSpacing; vec2 dn=normalize(gv+1e-5); float cd=uChroma*0.012;
  vec3 r=vec3(0.0);
  for(int i=0;i<8;i++){ if(float(i)>=uGhosts) break; vec2 o=fract(tuv+gv*float(i)); float w=pow(max(1.0-length(vec2(0.5)-o)/0.7071,0.0),10.0); r+=chromaS(o,dn,cd)*w; }
  vec2 hv=dn*uHaloR; vec2 ho=fract(tuv+hv); float hw=pow(max(1.0-length(vec2(0.5)-ho)/0.7071,0.0),5.0); r+=chromaS(ho,dn,cd*2.0)*hw*uHalo;
  outColor=vec4(r,1.0); }`,
};

// ---------- pixel sorting en la GPU ----------
// Se trabaja en un "espacio de líneas": x = posición a lo largo de la dirección de ordenamiento, y = número de línea.
// ps_prep arma cada elemento (color empaquetado, clave, comienzo de tramo), ps_scan propaga el comienzo del tramo
// (máximo acumulado, log2(N) pasadas), ps_key arma la clave compuesta tramo·1024 + clave (así un único ordenamiento
// de la línea entera ordena cada tramo por separado), ps_bit es una pasada del ordenamiento bitonic, ps_oe una de
// pares e impares (el modo progresivo) y ps_out vuelve a la imagen.
const PS_MAP = `uniform vec2 uImg, uLn, uD, uE;
ivec2 pixAt(float j, float li){ vec2 p=uImg*0.5+(j+0.5-uLn.x*0.5)*uD+(li+0.5-uLn.y*0.5)*uE; return ivec2(floor(p+1e-3)); }
bool insideP(ivec2 q){ return q.x>=0&&q.y>=0&&q.x<int(uImg.x+0.5)&&q.y<int(uImg.y+0.5); }
`;
Object.assign(INTERNAL, {
ps_prep: PS_MAP + `uniform sampler2D uGuide; uniform float uGKey, uGCut, uGPix, uKey, uCutKey, uSpan, uLo, uHi, uEdge, uDrift;
vec3 at(sampler2D s, ivec2 q){ return texture(s,(vec2(q)+0.5)/uImg).rgb; }
float keyOf(vec3 c, float m){ c=floor(c*255.0+0.5)/255.0; if(m<0.5) return floor(luma(c)*255.0)/255.0; vec3 h=rgb2hsv(c);
  if(m<1.5) return h.x; if(m<2.5) return h.y; if(m<3.5) return c.r; if(m<4.5) return c.g; return c.b; }
float cutV(float j, float li){ ivec2 q=pixAt(mod(j+uDrift,uLn.x),li); if(!insideP(q)) return 0.0; return keyOf(uGCut>0.5?at(uGuide,q):at(uIn,q), uGCut>0.5?0.0:uCutKey); }
bool inSpan(float j, float li, float cut){ if(!insideP(pixAt(j,li))) return false; return uSpan>0.5 || (cut>=uLo&&cut<=uHi); }
void main(){ float j=floor(gl_FragCoord.x), li=floor(gl_FragCoord.y);
  if(j>=uLn.x){ outColor=vec4(0.0,0.0,j,1.0); return; }
  ivec2 q=pixAt(j,li); bool ins=insideP(q);
  vec3 c=ins?(uGPix>0.5?at(uGuide,q):at(uIn,q)):vec3(0.0), kc=ins?(uGKey>0.5?at(uGuide,q):at(uIn,q)):vec3(0.0);
  float k=keyOf(kc,uGKey>0.5?0.0:uKey), packed=dot(floor(c*255.0+0.5),vec3(65536.0,256.0,1.0)), cut=cutV(j,li);
  if(!inSpan(j,li,cut)){ outColor=vec4(packed,k,j,1.0); return; }
  bool start=j<0.5;
  if(!start){ float pc=cutV(j-1.0,li); if(!inSpan(j-1.0,li,pc)) start=true; else if(abs(uSpan-1.0)<0.5 && abs(cut-pc)>uEdge) start=true; }
  outColor=vec4(packed,k,start?j:-1.0,0.0); }`,
ps_scan: `uniform float uStep; void main(){ ivec2 p=ivec2(gl_FragCoord.xy); vec4 a=texelFetch(uIn,p,0); int st=int(uStep);
  if(p.x>=st) a.b=max(a.b,texelFetch(uIn,ivec2(p.x-st,p.y),0).b); outColor=a; }`,
ps_key: `uniform float uBaseLen, uRand, uRev; void main(){ ivec2 p=ivec2(gl_FragCoord.xy); vec4 a=texelFetch(uIn,p,0); float j=float(p.x), li=float(p.y), comp;
  if(a.a>0.5) comp=j*1024.0;
  else { float s=a.b, ml=max(2.0,floor(uBaseLen*(1.0-uRand*h12(vec2(li+0.17,s*0.731)))+0.5)), cs=s+floor((j-s)/ml)*ml; float k=uRev>0.5?1.0-a.g:a.g; comp=cs*1024.0+floor(k*1023.0+0.5); }
  outColor=vec4(comp,a.r,0.0,1.0); }`,
ps_bit: `uniform float uK, uJ; void main(){ ivec2 p=ivec2(gl_FragCoord.xy); int k=int(uK), jj=int(uJ), px=p.x^jj;
  vec4 a=texelFetch(uIn,p,0), b=texelFetch(uIn,ivec2(px,p.y),0);
  bool aLess=a.r<b.r||(a.r==b.r&&a.g<b.g), keepMin=((p.x&k)==0)==(p.x<px);
  outColor=keepMin==aLess?a:b; }`,
ps_oe: `uniform float uPar, uN; void main(){ ivec2 p=ivec2(gl_FragCoord.xy); vec4 a=texelFetch(uIn,p,0); int par=int(uPar), px=((p.x-par)&1)==0?p.x+1:p.x-1;
  if(px<0||px>=int(uN)){ outColor=a; return; } vec4 b=texelFetch(uIn,ivec2(px,p.y),0);
  if(floor(a.r/1024.0)!=floor(b.r/1024.0)){ outColor=a; return; }
  bool aLess=a.r<b.r||(a.r==b.r&&a.g<b.g); outColor=(p.x<px)==aLess?a:b; }`,
ps_out: PS_MAP + `uniform sampler2D uS; uniform float uK;
void main(){ vec2 uv=gl_FragCoord.xy/uRes, p=gl_FragCoord.xy*uK-uImg*0.5; float j=floor(dot(p,uD)+uLn.x*0.5), li=floor(dot(p,uE)+uLn.y*0.5);
  if(j<0.0||li<0.0||j>=uLn.x||li>=uLn.y){ outColor=vec4(tex(uv),1.0); return; }
  float c=texelFetch(uS,ivec2(j,li),0).g; outColor=vec4(floor(c/65536.0),mod(floor(c/256.0),256.0),mod(c,256.0),255.0)/255.0; }`,
});

// composición de efectos de varias pasadas (uA = resultado desenfocado / destello, uB = extra)
const COMP = {
halation: `uniform sampler2D uA; uniform float u_amt,u_thr,u_ring,u_sat; uniform vec3 u_col;
vec4 fx(vec2 uv, vec2 fc){ vec3 c=tex(uv); float h=luma(texture(uA,uv).rgb); float core=smoothstep(u_thr,1.0,max(max(c.r,c.g),c.b));
  float hv=max(h*(1.0-u_ring*core),0.0); vec3 hc=mix(vec3(luma(u_col)),u_col,u_sat);
  return vec4(screen(c,hc*hv*u_amt*2.2),1.0); }`,
glow: `uniform sampler2D uA; uniform float u_mode,u_amt,u_sat; uniform vec3 u_tint;
vec4 fx(vec2 uv, vec2 fc){ vec3 c=tex(uv); vec3 b=texture(uA,uv).rgb; b=mix(vec3(luma(b)),b,u_sat)*u_tint; int m=int(u_mode+0.5);
  if(m==0) c=screen(c,b*u_amt*1.4);
  else if(m==1){ c=mix(c,max(c,b),u_amt*0.55); c=screen(c,b*b*u_amt*0.5); }
  else c=mix(c,b*1.05+0.06*u_tint,u_amt*0.5);
  return vec4(clamp(c,0.0,1.0),1.0); }`,
blur: `uniform sampler2D uA; vec4 fx(vec2 uv, vec2 fc){ return vec4(texture(uA,uv).rgb,1.0); }`,
flare: `uniform sampler2D uA, uB; uniform float u_amt,u_streak; uniform vec3 u_scol;
vec4 fx(vec2 uv, vec2 fc){ vec3 c=tex(uv); vec3 f=texture(uA,uv).rgb*u_amt*1.5+texture(uB,uv).rgb*u_scol*u_streak*u_amt*2.5; return vec4(screen(c,f),1.0); }`,
// destello procedural desde un punto
flarePoint: `uniform float u_x,u_y,u_amt,u_ghosts,u_spacing,u_gsize,u_halo,u_haloR,u_streak,u_slen,u_chroma,u_rays; uniform vec3 u_scol;
vec3 spec(float t){ return clamp(vec3(1.0-abs(t-0.15)*2.5,1.0-abs(t-0.5)*2.5,1.0-abs(t-0.85)*2.5),0.0,1.0); }
vec4 fx(vec2 uv, vec2 fc){ vec3 c=tex(uv); float asp=uRes.x/uRes.y; vec2 L=vec2(u_x,u_y); vec2 p=(uv-L)*vec2(asp,1.0); float r=length(p);
  vec3 f=vec3(1.0,0.95,0.85)*(exp(-r*18.0)*1.2+exp(-r*5.0)*0.25);
  f+=u_scol*exp(-abs(p.y)*90.0)*exp(-abs(p.x)/(u_slen*0.9+0.05))*u_streak*1.4;
  if(u_rays>0.5){ float an=atan(p.y,p.x); f+=vec3(1.0,0.9,0.8)*pow(abs(cos(an*u_rays*0.5)),60.0)*exp(-r*3.5)*0.7; }
  vec2 axis=vec2(0.5)-L;
  for(int i=0;i<8;i++){ if(float(i)>=u_ghosts) break; float fi=float(i); float s=-0.4+fi*u_spacing*0.55+h12(vec2(fi,3.0))*0.2;
    vec2 gc=L+axis*2.0*s; float gr=u_gsize*(0.03+0.12*h12(vec2(fi,7.0))); float d=length((uv-gc)*vec2(asp,1.0));
    float ring=smoothstep(gr,gr*0.75,d)*(0.35+0.65*smoothstep(gr*0.5,gr,d));
    vec3 gcol=mix(vec3(0.6,0.75,1.0),spec(fract(fi*0.37+0.2)),u_chroma); f+=gcol*ring*0.35; }
  float hd=abs(length((uv-vec2(0.5))*vec2(asp,1.0))-u_haloR*0.6); f+=spec(clamp(hd*12.0,0.0,1.0))*smoothstep(0.03,0.0,hd)*u_halo*0.25*u_chroma+vec3(0.8)*smoothstep(0.02,0.0,hd)*u_halo*0.1;
  return vec4(screen(c,f*u_amt),1.0); }`,
echo: `uniform sampler2D uA; uniform float uHasA,uStep,u_decay,u_mode,u_zoom,u_rot,u_dx,u_dy,u_hue; // uStep: cuántos treintavos de segundo pasaron
vec4 fx(vec2 uv, vec2 fc){ vec3 c=tex(uv); if(uHasA<0.5) return vec4(c,1.0);
  vec2 q=uv-0.5; q.x*=uRes.x/uRes.y; float a=radians(-u_rot*uStep), dk=pow(u_decay,uStep); q=mat2(cos(a),-sin(a),sin(a),cos(a))*q/pow(1.0+u_zoom,uStep); q.x/=uRes.x/uRes.y;
  vec2 pu=q+0.5-vec2(u_dx,u_dy)*uStep; vec3 pr=(pu.x<0.0||pu.y<0.0||pu.x>1.0||pu.y>1.0)?vec3(0.0):texture(uA,pu).rgb;
  if(u_hue!=0.0){ vec3 h=rgb2hsv(pr); h.x=fract(h.x+u_hue*uStep/360.0); pr=hsv2rgb(h); }
  int m=int(u_mode+0.5); vec3 r;
  if(m==0) r=mix(c,pr,dk); else if(m==1) r=max(c,pr*dk); else if(m==2) r=min(c,pr+(1.0-dk)); else r=abs(c-pr*dk);
  if(uStep<0.95) r+=(h12(fc+uFrame*7.0)-0.5)/255.0; // a más de 30 fps el paso es tan chico que en 8 bits se trabaría: redondeo con ruido
  return vec4(r,1.0); }`,
g_motion: `uniform sampler2D uA, uB; uniform float uHasA,uStep,u_gain,u_memory;
vec4 fx(vec2 uv, vec2 fc){ float cur=luma(tex(uv)); float prev=uHasA>0.5?luma(texture(uA,uv).rgb):cur; float acc=uHasA>0.5?texture(uB,uv).r:0.0;
  float d=clamp(abs(cur-prev)*u_gain,0.0,1.0); return vec4(vec3(max(d,acc*pow(u_memory,uStep))),1.0); }`,
// mapas de la IA (profundidad, segmentación): remapeo de rango y curva
g_map: `uniform sampler2D uA, uFlow; uniform vec4 uXf; uniform float uHasF, uTone, u_lo,u_hi,u_gamma,u_inv,uMode,u_soft,u_grow;
vec4 fx(vec2 uv, vec2 fc){ vec2 q=uHasF>0.5?clamp(uv+texture(uFlow,uv).xy,0.0,1.0):uv, m=q*uXf.xy+uXf.zw; vec2 t2=texture(uA,m).rg; float v=t2.r;
  if(uMode<0.5){ if(u_inv>0.5) v=1.0-v; v=clamp((v-u_lo)/max(u_hi-u_lo,1e-3),0.0,1.0); v=pow(v,u_gamma); }
  else { float s=0.02+u_soft*0.35, c=0.5-u_grow*0.4; v=smoothstep(c-s,c+s,v); if(uTone>0.5) v*=clamp(t2.g/max(t2.r,0.02),0.0,1.0); }
  return vec4(vec3(v),1.0); }`,
// movimiento con dirección como guía. uFlow: de dónde venía cada punto; el movimiento es lo contrario
g_flow: `uniform sampler2D uFlow; uniform float uHasF,uStep,u_mode,u_gain,u_ang;
vec4 fx(vec2 uv, vec2 fc){ vec2 v=uHasF>0.5?-texture(uFlow,uv).xy*vec2(uRes.x/uRes.y,1.0)/uStep:vec2(0.0); float s=length(v), k=clamp(s*u_gain,0.0,1.0); int m=int(u_mode+0.5); float r;
  if(m==0) r=k; else if(m==1){ float a=radians(u_ang); r=0.5+0.5*clamp(dot(v,vec2(cos(a),sin(a)))*u_gain,-1.0,1.0); }
  else if(m==2) r=k*fract(atan(v.y,v.x)/6.2831853+1.0); else { return vec4(hsv2rgb(vec3(fract(atan(v.y,v.x)/6.2831853+1.0),0.85,1.0))*k,1.0); }
  return vec4(vec3(r),1.0); }`,
// desenfoque real: cada punto se estira por donde se mueve
mblur: `uniform sampler2D uFlow; uniform float uHasF,uStep,u_amt,u_max;
vec4 fx(vec2 uv, vec2 fc){ if(uHasF<0.5) return vec4(tex(uv),1.0); vec2 v=texture(uFlow,uv).xy/uStep*u_amt; float l=length(v*vec2(uRes.x/uRes.y,1.0)); v*=min(1.0,u_max/max(l,1e-6));
  float j=h12(fc+uFrame*3.0)-0.5; vec3 a=vec3(0.0); for(int i=0;i<14;i++) a+=tex(uv+v*((float(i)+0.5+j)/14.0-0.5)); return vec4(a/14.0,1.0); }`,
datamosh: `uniform sampler2D uA; uniform float u_mix; vec4 fx(vec2 uv, vec2 fc){ return vec4(texture(uA,uv).rgb,1.0); }`,
// orientación de la superficie (a partir de una guía Profundidad) iluminada desde un ángulo
g_light: `uniform sampler2D uGuide; uniform float uHasGuide,u_ang,u_elev,u_relief,u_rad,u_shine;
float dg(vec2 p){ return luma(texture(uGuide,p).rgb); }
vec4 fx(vec2 uv, vec2 fc){ if(uHasGuide<0.5) return vec4(vec3(0.5),1.0); vec2 e=vec2(1.5+u_rad*18.0)*max(uU,0.4)/uRes; float gx=0.0, gy=0.0;
  for(int i=-1;i<=1;i++){ float o=float(i); gx+=dg(uv+vec2(e.x,o*e.y))-dg(uv+vec2(-e.x,o*e.y)); gy+=dg(uv+vec2(o*e.x,e.y))-dg(uv+vec2(o*e.x,-e.y)); }
  vec3 n=normalize(vec3(-gx*u_relief*14.0,-gy*u_relief*14.0,1.0)); float a=radians(u_ang), z=radians(u_elev); vec3 l=vec3(cos(a)*cos(z),sin(a)*cos(z),sin(z));
  float d=max(dot(n,l),0.0), sp=pow(max(dot(n,normalize(l+vec3(0.0,0.0,1.0))),0.0),40.0)*u_shine; return vec4(vec3(clamp(d+sp,0.0,1.0)),1.0); }`,
// relleno de una mancha: se dibuja solo dentro de su caja. uM: manchas a baja resolución (r: hay mancha, g: cuál)
blobfill: `uniform sampler2D uA, uM; uniform float uKind,uAmtB,uId,uUseM,uSpot; uniform vec4 uBox; uniform vec3 uCol;
float ml(vec2 p){ return luma(texture(uIn,p).rgb); }
vec4 fx(vec2 uv, vec2 fc){ vec3 c=tex(uv), r=c; int k=int(uKind+0.5); vec2 mid=uBox.xy+uBox.zw*0.5; float U=max(uU,0.3);
  float m=1.0; if(uUseM>0.5){ vec2 ms=vec2(textureSize(uM,0)), p=uv*ms-0.5, f=fract(p), b=floor(p); float s=0.0; for(int j=0;j<2;j++) for(int i=0;i<2;i++){ vec2 t=texelFetch(uM,ivec2(clamp(b+vec2(i,j),vec2(0.0),ms-1.0)),0).rg; s+=step(0.5,t.r)*step(abs(t.g*255.0-uId),0.5)*(i==0?1.0-f.x:f.x)*(j==0?1.0-f.y:f.y); } m=smoothstep(0.35,0.65,s); }
  if(k==1) r=1.0-c; else if(k==2){ float s=(4.0+uAmtB*56.0)*U; r=tex((floor(fc/s)+0.5)*s/uRes); } else if(k==3) r=mix(c,uCol*(0.35+luma(c)),0.25+uAmtB*0.6); else if(k==4) r=texture(uA,uv).rgb;
  else if(k==5){ float h=(uRes.y/(8.0+uAmtB*30.0)), y=floor(fc.y/h); float dx=(h12(vec2(y,floor(uFrame)))-0.5)*uAmtB*120.0*U/uRes.x; r=vec3(tex(uv+vec2(dx+0.006*uAmtB,0.0)).r,tex(uv+vec2(dx,0.0)).g,tex(uv+vec2(dx-0.006*uAmtB,0.0)).b); }
  else if(k==6) r=tex(mid+(uv-mid)/(1.6+uAmtB*2.4)); else if(k==8){ float s=max(1.0,(2.0+uAmtB*6.0)*U); vec2 q=floor(fc/s); ivec2 i=ivec2(mod(q,4.0)); int xr=i.x^i.y, v=((xr&1)<<3)|((i.x&1)<<2)|(xr&2)|((i.y&2)>>1); r=mix(uCol*0.12,uCol,step((float(v)+0.5)/16.0,luma(tex((q+0.5)*s/uRes)))); }
  else if(k==9) r=tex(vec2(2.0*mid.x-uv.x,uv.y)); else if(k==10){ vec2 e=1.5*U/uRes; float g=length(vec2(ml(uv+vec2(e.x,0.0))-ml(uv-vec2(e.x,0.0)),ml(uv+vec2(0.0,e.y))-ml(uv-vec2(0.0,e.y))))*(2.0+uAmtB*8.0); r=mix(c*0.15,uCol,clamp(g,0.0,1.0)); }
  return vec4(r,m); }`,
partmix: `uniform sampler2D uA; uniform float u_bg,u_pblend,uBr; vec4 fx(vec2 uv, vec2 fc){ vec4 p=texture(uA,uv); int b=int(u_bg+0.5); vec3 c=b==0?tex(uv):b==1?tex(uv)*0.3:vec3(0.0); p.rgb*=uBr; return vec4(u_pblend<0.5?screen(c,clamp(p.rgb,0.0,1.0)):c*(1.0-clamp(p.a,0.0,1.0))+p.rgb,1.0); }`,
lut: `uniform sampler2D uA; uniform float u_amt,uHasL; vec4 fx(vec2 uv, vec2 fc){ vec3 c=clamp(tex(uv),0.0,1.0); if(uHasL<0.5) return vec4(c,1.0); float N=17.0, b=c.b*(N-1.0), i=min(floor(b),N-2.0); vec2 q=vec2((c.r*(N-1.0)+0.5)/(N*N),(c.g*(N-1.0)+0.5)/N);
  vec3 r=mix(texture(uA,q+vec2(i/N,0.0)).rgb,texture(uA,q+vec2((i+1.0)/N,0.0)).rgb,b-i); return vec4(mix(c,r,u_amt),1.0); }`,
// superposiciones dibujadas en 2D y resultados de la CPU
over: `uniform sampler2D uA; vec4 fx(vec2 uv, vec2 fc){ return texture(uA,uv); }`,
};


// ---------- efectos de tiempo (historial de cuadros) y de profundidad ----------
const RING = `precision highp sampler2DArray;
uniform sampler2DArray uRing; uniform float uN, uHead, uCnt, uDt, uAge;
vec3 lay(vec2 p,float i){ return texture(uRing,vec3(p,mod(uHead-i+uN,uN))).rgb; }
vec3 past(vec2 p,float d,vec3 now){ // el cuadro de hace d segundos, interpolando entre los dos más cercanos
  if(uCnt<0.5||d<=0.0) return now;
  if(d<uAge) return mix(now,lay(p,0.0),d/uAge);
  float f=min((d-uAge)/uDt,uCnt-1.0), i=floor(f+0.001); return mix(lay(p,i),lay(p,min(i+1.0,uCnt-1.0)),clamp(f-i,0.0,1.0)); }
float shapeT(float v,float k,float g){ v=clamp(v,0.0,1.0); if(k>0.5&&k<1.5) v=v*v*(3.0-2.0*v); else if(k>1.5&&k<2.5) v=1.0-abs(v*2.0-1.0); else if(k>2.5&&k<3.5) v=0.5+0.5*sin(v*18.85); else if(k>3.5) v=h12(vec2(floor(v*24.0),7.0)); return pow(v,g); }
float bands(float v,float n){ return n<1.5?v:min(floor(v*n),n-1.0)/(n-1.0); }
`;
const refineSrc = r => `uniform sampler2D uA, uB; uniform float uEdge; void main(){ vec2 uv=gl_FragCoord.xy/uRes, ms=vec2(textureSize(uA,0)), p=uv*ms-0.5, b=floor(p+0.5), e=1.5/uRes; vec3 c=(texture(uIn,uv).rgb*2.0+texture(uIn,uv+e).rgb+texture(uIn,uv-e).rgb+texture(uIn,uv+vec2(e.x,-e.y)).rgb+texture(uIn,uv+vec2(-e.x,e.y)).rgb)/6.0; vec2 s=vec2(0.0); float w=1e-5, sg=mix(6.0,26.0,uEdge);
  for(int j=-${r};j<=${r};j++) for(int i=-${r};i<=${r};i++){ vec2 q=b+vec2(i,j), t=(q+0.5)/ms, d=q-p; vec3 e=texture(uB,t).rgb-c; float k=exp(-dot(d,d)*${r > 1 ? "0.45" : "0.7"}-sqrt(dot(e,e))*sg); s+=texture(uA,t).rg*k; w+=k; }
  vec2 v=mix(texture(uA,uv).rg,s/w,clamp(uEdge*2.0,0.0,1.0)*smoothstep(0.0,0.01,w)); outColor=vec4(v.r,v.g,v.r,1.0); }`;
const TIME = {
slitscan: RING + `uniform float u_axis,u_dur,u_bands,u_inv,u_mode,u_pos,u_shape,u_curve;
vec4 fx(vec2 uv, vec2 fc){ vec3 c=tex(uv); int ax=int(u_axis+0.5);
  float s=ax==0?uv.y:ax==1?uv.x:ax==2?(uv.x+uv.y)*0.5:clamp(length((uv-0.5)*uRes)/length(uRes*0.5),0.0,1.0); if(u_inv>0.5) s=1.0-s;
  vec2 p=uv; if(u_mode>0.5){ if(ax==0) p.y=u_pos; else p.x=u_pos; c=tex(p); } // rendija: siempre la misma línea, desplegada en el tiempo
  return vec4(past(p,u_dur*bands(shapeT(s,u_shape,u_curve),u_bands),c),1.0); }`,
tdisp: RING + `uniform sampler2D uGuide; uniform float uHasGuide,u_by,u_dur,u_bands,u_inv,u_shape,u_curve;
vec4 fx(vec2 uv, vec2 fc){ vec3 c=tex(uv); int b=int(u_by+0.5); float v;
  if(b==0) v=uHasGuide>0.5?1.0-luma(texture(uGuide,uv).rgb):0.0; // guía: lo oscuro (en Profundidad, lo lejano) llega más tarde
  else if(b==1) v=1.0-luma(c); else if(b==2) v=luma(c); else v=vnoise(uv*uRes/min(uRes.x,uRes.y)*4.0);
  if(u_inv>0.5) v=1.0-v; return vec4(past(uv,u_dur*bands(shapeT(v,u_shape,u_curve),u_bands),c),1.0); }`,
onlymove: `uniform sampler2D uMot, uB; uniform float uView, uBgMode; uniform vec3 uCol;
vec4 fx(vec2 uv, vec2 fc){ vec3 c=tex(uv); vec4 m=texture(uMot,uv); int bm=int(uBgMode+0.5), vw=int(uView+0.5);
  vec3 b=bm==0?vec3(0.0):bm==1?vec3(1.0):bm==2?c:texture(uB,uv).rgb; return vec4(mix(b,vw==1?uCol:vw==2?c:m.rgb,m.a),1.0); }`,
trails: `uniform sampler2D uB, uC; uniform float uMode, uAmt, uGain;
vec4 fx(vec2 uv, vec2 fc){ vec3 c=tex(uv),r; vec4 t=texture(uB,uv); int m=int(uMode+0.5);
  if(m==0) r=mix(c,min(t.rgb*uGain,1.0),t.a*(1.0-texture(uC,uv).r));
  else if(m==1) r=min(t.rgb*uGain,1.0);
  else if(m==2) r=1.0-(1.0-c)*(1.0-min(t.rgb*uGain,1.0));
  else r=m==3?max(c,t.rgb*uGain):min(c,t.rgb);
  return vec4(mix(c,clamp(r,0.0,1.0),uAmt),1.0); }`,
depthfx: `uniform sampler2D uGuide, uA, uPalT; uniform float u_fx,u_amt,u_focus,u_range,u_lines,u_speed,u_pal; uniform vec3 u_col;
float dep(vec2 p){ return luma(texture(uGuide,p).rgb); }
vec3 cmap(float t){ return texture(uPalT,vec2(clamp(t,0.0,1.0)*(31.0/32.0)+0.5/32.0,(u_pal+0.5)/6.0)).rgb; }
vec3 dblur(vec2 p,float r){ if(r<0.6) return texture(uA,p).rgb; float lod=log2(max(1.0,r*0.4)); vec3 a=textureLod(uA,p,lod).rgb; float w=1.0;
  for(int i=0;i<24;i++){ float k=sqrt((float(i)+0.5)/24.0), g=float(i)*2.39996; a+=textureLod(uA,p+vec2(cos(g),sin(g))*k*r/uRes,lod).rgb; w+=1.0; } return a/w; }
vec4 fx(vec2 p, vec2 fc){
  float d=dep(p); vec3 c=tex(p), q=c; int f=int(u_fx+0.5);
  if(f==0){ float fo=1.0-u_focus; q=mix(c,u_col,smoothstep(fo-u_range*0.5,fo+u_range*0.5+0.01,1.0-d)*u_amt); }
  else if(f==1) q=dblur(p,u_amt*46.0*uU*smoothstep(0.0,max(u_range*0.5,0.01),abs(d-u_focus)));
  else if(f==2){ float v=d*u_lines-uT*u_speed, w=min(fwidth(v),0.35), g=abs(fract(v+0.5)-0.5); q=mix(c*(1.0-0.7*u_amt),cmap(d)*1.2,1.0-smoothstep(w*0.8,w*2.2,g)); }
  else if(f==3) q=mix(c,cmap(d),u_amt);
  else if(f==4) q=mix(c,mix(u_col,c,smoothstep(u_focus-u_range*0.12-0.005,u_focus+u_range*0.12+0.005,d)),u_amt);
  else if(f==5){ vec2 e=1.5/vec2(textureSize(uGuide,0)); float s=20.0+u_range*280.0;
    vec3 n=normalize(vec3(-(dep(p+vec2(e.x,0))-dep(p-vec2(e.x,0)))*s,(dep(p+vec2(0,e.y))-dep(p-vec2(0,e.y)))*s,1.0));
    float a=uT*u_speed*1.5+0.9; float h=max(dot(n,normalize(vec3(cos(a),sin(a),0.8))),0.0); q=mix(c,c*(0.15+1.25*h)+pow(h,16.0)*0.4,u_amt); }
  else { float ph=u_speed>0.0?1.0-fract(uT*u_speed*0.35):u_focus, b=exp(-pow((d-ph)/max(u_range*0.12,0.004),2.0)); q=c*(1.0-0.7*u_amt)+cmap(d)*(b*1.6+0.1*u_amt); }
  return vec4(clamp(q,0.0,1.0),1.0); }`,
// Luz extrema: usa la profundidad (volumen, planos) y la segmentación (qué es sujeto) para looks muy gráficos.
// 0 cuartos de color (planos de luz saturada que se mezclan en los bordes; las personas quedan en silueta)
// 1 riso (sujeto con degradé de varios colores y punteado, sobre un fondo plano)
// 2 inflado brillante (volumen tipo cromo/globo con brillo especular, fondo plano con halo)
lightfx: `uniform sampler2D uGuide, uSeg; uniform float uHasD, uHasS;
uniform float u_style,u_amt,u_hue,u_spread,u_planes,u_relief,u_shine,u_thr,u_grain,u_speed,u_sil,u_glow; uniform vec3 u_bg;
float dep(vec2 p){ return uHasD>0.5 ? luma(texture(uGuide,p).rgb) : luma(texture(uIn,p).rgb); }
float sdep(vec2 p,float r){ vec2 e=r/uRes; float a=dep(p)*0.2; for(int i=0;i<8;i++){ float g=float(i)*0.785398; a+=dep(p+vec2(cos(g),sin(g))*e)*0.1; } return a; }
vec3 nrm(vec2 p,float r,float k){ vec2 e=vec2(max(r*0.6,1.5))/uRes;
  float dx=sdep(p+vec2(e.x,0.0),r)-sdep(p-vec2(e.x,0.0),r), dy=sdep(p+vec2(0.0,e.y),r)-sdep(p-vec2(0.0,e.y),r);
  return normalize(vec3(-dx*k,-dy*k,1.0)); }
float subj(vec2 p){ return uHasS>0.5 ? luma(texture(uSeg,p).rgb) : (u_thr<=0.001 ? 1.0 : smoothstep(u_thr-0.05,u_thr+0.05,dep(p))); }
float ssubj(vec2 p,float r){ vec2 e=r/uRes; float a=0.0; for(int i=0;i<12;i++){ float g=float(i)*0.5236; a+=subj(p+vec2(cos(g),sin(g))*e)+subj(p+vec2(cos(g+0.26),sin(g+0.26))*e*0.5); } return a/24.0; }
vec3 hue3(float h,float s,float v){ return hsv2rgb(vec3(fract(h),s,v)); }
vec4 fx(vec2 p, vec2 fc){
  vec3 c=tex(p), q=c; int st=int(u_style+0.5); float h0=u_hue/360.0+uT*u_speed*0.1, l=luma(c);
  vec3 L1=normalize(vec3(-0.45,-0.55,0.7));
  if(st==0){
    float d=sdep(p,3.0*uU); vec3 n=nrm(p,6.0*uU,30.0*u_relief+6.0);
    float pl=d*u_planes, fi=floor(pl), fr=smoothstep(0.3,0.7,fract(pl)), hn=dot(n.xy,vec2(0.8,0.35))*u_spread*0.6;
    vec3 a=hue3(h0+fi*u_spread*0.37+hn,0.9,1.0), b=hue3(h0+(fi+1.0)*u_spread*0.37+hn,0.9,1.0), col=mix(a,b,fr);
    q=col*(0.45+0.75*pow(l,0.6));
    q=screen(q,hue3(h0+0.5+hn*2.0,0.75,0.8)*(1.0-n.z)*1.5);      // luz de otro color que entra por las paredes inclinadas
    q*=0.75+0.35*d;
    if(uHasS>0.5&&u_sil>0.5){ float s=subj(p); q=mix(q,q*0.05+vec3(0.02),s); }
  } else if(st==1){
    float s=subj(p); vec3 n=nrm(p,4.0*uU,25.0*u_relief+5.0); float sh=0.5+0.5*dot(n,L1);
    float t=clamp(l*0.55+sh*0.6-0.12,0.0,1.0);
    // degradé de tintas: violeta en las sombras, rojo y naranja en los medios, rosa y verde en las luces (girado por Tono)
    float hh=h0+0.70+t*0.38*(0.5+u_spread)+n.x*0.35*u_spread;   // violeta → magenta → rojo → naranja; de costado, hacia el verde
    vec3 g=hue3(hh,0.88-0.25*t*t,0.42+0.58*t);
    float px=max(1.0,uU*1.6), gr=vnoise(fc/px*0.9+floor(uT*8.0*min(u_speed*4.0,1.0))*17.0)*0.5+h12(floor(fc/px))*0.5;
    vec3 dots=mix(g*0.8,min(g*1.1,1.0),step(gr,t));                  // punteado: más tinta donde es más oscuro
    vec3 sc=mix(g,dots,u_grain);
    float off=1.5*uU; float s2=subj(p+vec2(off,-off)/uRes);              // segunda tinta corrida (registro de riso)
    vec3 bg=mix(u_bg,u_bg*0.85,step(h12(floor(fc/px)+3.1),0.12*u_grain));
    q=mix(bg,sc,s); q=mix(q,q*hue3(h0+0.95,0.5,1.0),clamp(s2-s,0.0,1.0)*0.8);
  } else {
    float s=subj(p), r=10.0*uU*(0.4+u_relief); vec3 n=nrm(p,r,50.0*u_relief+8.0);
    vec3 hv=rgb2hsv(c), base=hue3(hv.x+h0*0.0+u_hue/360.0*step(0.001,u_hue),clamp(hv.y*1.5+0.35*u_spread,0.0,1.0),0.95);
    float dif=max(dot(n,L1),0.0); vec3 H=normalize(L1+vec3(0.0,0.0,1.0)); float sp=pow(max(dot(n,H),0.0),12.0+80.0*(1.0-u_shine))*u_shine*1.8;
    float rim=pow(1.0-n.z,1.3);
    vec3 obj=base*(0.08+1.0*dif); obj=mix(obj,obj*0.08,rim*0.7)+vec3(sp)+hue3(h0+0.85,0.6,1.0)*rim*0.25;
    float halo=ssubj(p,45.0*uU*(0.5+u_glow));
    vec3 bg=mix(u_bg,hue3(h0+0.6,0.85,1.0),smoothstep(0.02,0.6,halo)*u_glow);
    q=mix(bg,obj,s);
  }
  q+=(h12(fc+fract(uT*7.0)*vec2(97.0,13.0))-0.5)*u_grain*0.14;
  return vec4(clamp(mix(c,q,u_amt),0.0,1.0),1.0); }`,
};
// pasadas internas de "Solo lo que se mueve" y "Estelas" (sin mezcla ni máscara)
const TIME_INT = {
// ---------- flujo óptico ----------
// luz y su pendiente
fl_grad: `uniform float uMono; float L(vec2 p){ vec4 c=texture(uIn,p); return uMono>0.5?c.r:luma(c.rgb); }
void main(){ vec2 e=1.0/uRes, uv=gl_FragCoord.xy*e; outColor=vec4(L(uv),(L(uv+vec2(e.x,0.0))-L(uv-vec2(e.x,0.0)))*0.5,(L(uv+vec2(0.0,e.y))-L(uv-vec2(0.0,e.y)))*0.5,1.0); }`,
// un paso de Lucas-Kanade en una ventana de 5x5. uIn: este cuadro, uP: el anterior, uF: lo estimado hasta ahora
fl_lk: `uniform sampler2D uP, uF; uniform float uHasF; void main(){ vec2 e=1.0/uRes, uv=gl_FragCoord.xy*e, d=uHasF>0.5?texture(uF,uv).xy:vec2(0.0);
  float a=0.0,b=0.0,c=0.0,p=0.0,q=0.0,w=0.0,r=0.0;
  for(int j=-2;j<=2;j++) for(int i=-2;i<=2;i++){ vec2 o=vec2(i,j), x=uv+o*e; vec3 g=texture(uIn,x).xyz; float t=texture(uP,x+d).x-g.x, k=exp(-dot(o,o)/5.0); a+=k*g.y*g.y; b+=k*g.y*g.z; c+=k*g.z*g.z; p+=k*g.y*t; q+=k*g.z*t; r+=k*abs(t); w+=k; }
  a=a/w+6e-5; c=c/w+6e-5; b/=w; p/=w; q/=w; float det=a*c-b*b; vec2 s=-vec2(c*p-b*q,a*q-b*p)/max(det,1e-9); float l=length(s); if(l>2.0) s*=2.0/l;
  outColor=vec4(clamp(d+s*e,-0.6,0.6),r/w,min(a,c)); }`,
// promedio con los vecinos que se parecen en luz y que calzaron bien
fl_smooth: `uniform sampler2D uF; void main(){ vec2 e=1.0/uRes, uv=gl_FragCoord.xy*e; float l=texture(uIn,uv).x; vec2 s=vec2(0.0); float w=0.0, r=0.0;
  for(int j=-2;j<=2;j++) for(int i=-2;i<=2;i++){ vec2 x=uv+vec2(i,j)*e; vec4 f=texture(uF,x); float k=exp(-abs(texture(uIn,x).x-l)*10.0)*(0.004+f.w)/(0.01+f.z); s+=f.xy*k; r+=f.z*k; w+=k; }
  outColor=vec4(s/w,r/w,1.0); }`,
// suma el movimiento de este cuadro a lo acumulado
fl_add: `uniform sampler2D uA; uniform float uHasA; void main(){ vec2 uv=gl_FragCoord.xy/uRes, b=texture(uIn,uv).xy; if(uHasA>0.5) b+=texture(uA,clamp(uv+b,0.0,1.0)).xy; outColor=vec4(b,0.0,1.0); }`,
m_warp: `uniform sampler2D uFlow; uniform float uHasF; void main(){ vec2 uv=gl_FragCoord.xy/uRes; if(uHasF>0.5) uv=clamp(uv+texture(uFlow,uv).xy,0.0,1.0); outColor=texture(uIn,uv); }`,
m_commit: `uniform sampler2D uFlow,uFlow2,uOld; uniform vec4 uXf; uniform float uHasF,uHasG,uW; void main(){ vec2 uv=gl_FragCoord.xy/uRes, a=uHasF>0.5?clamp(uv+texture(uFlow,uv).xy,0.0,1.0):uv; vec4 n=texture(uIn,a*uXf.xy+uXf.zw);
  if(uW>0.0){ vec2 b=uHasG>0.5?clamp(uv+texture(uFlow2,uv).xy,0.0,1.0):uv; n=mix(n,texture(uOld,b),uW); } outColor=vec4(n.rgb,1.0); }`,
// lleva un mapa chico a los bordes de la imagen: promedia los vecinos cuyo color se parece al de este píxel (uB: la imagen al tamaño del mapa)
// el ajuste mira los colores punto por punto y deja el borde dentado: una pasada corta lo empareja
m_soft: `void main(){ vec2 uv=gl_FragCoord.xy/uRes, e=max(1.0,min(uRes.x,uRes.y)/360.0)*1.4/uRes; vec4 s=vec4(0.0); float w=0.0; for(int j=-2;j<=2;j++) for(int i=-2;i<=2;i++){ float k=exp(-float(i*i+j*j)/3.0); s+=texture(uIn,uv+vec2(i,j)*e)*k; w+=k; } outColor=s/w; }`,
m_refine: refineSrc(2), m_refine3: refineSrc(1),
// un paso de datamosh: la imagen guardada se corre con el movimiento, por bloques y en píxeles enteros
mosh: `uniform sampler2D uB, uFlow; uniform float uHasF,uFirst,uAmt,uBlock,uFresh,uReset; void main(){ vec2 fc=gl_FragCoord.xy, uv=fc/uRes; vec3 c=texture(uIn,uv).rgb; if(uFirst>0.5||uReset>0.5||uHasF<0.5){ outColor=vec4(c,1.0); return; }
  vec2 cell=floor(fc/uBlock), bc=(cell+0.5)*uBlock/uRes, d=texture(uFlow,clamp(bc,0.0,1.0)).xy*uAmt; vec2 px=floor(d*uRes+0.5+(h12(cell+uFrame*5.0)-0.5)*0.9);
  float n=h12(cell*1.7+uFrame*3.1); outColor=vec4(n<uFresh?c:texture(uB,clamp((fc+px)/uRes,0.0,1.0)).rgb,1.0); }`,
// diferencia contra la referencia, promediada en un vecindario. Con uHole compara también contra momentos más viejos y se queda
// con la menor diferencia: si el píxel ya estuvo así, es fondo que quedó al descubierto y no algo que se mueve
mdiff: RING + `uniform sampler2D uB; uniform float uUseBg,uCmp,uSpan,uHole,uThr,uSoft,uClean; void main(){ vec2 vUv=gl_FragCoord.xy/uRes;
  float best=9.0; int n=uUseBg>0.5||uHole<0.5?1:8;
  for(int k=0;k<n;k++){ float q=float(k)/7.0, d=mix(uCmp,uSpan,q*q), s=0.0;
    for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){ vec2 p=vUv+vec2(i,j)*uClean/uRes; vec3 c=texture(uIn,p).rgb, r=uUseBg>0.5?texture(uB,p).rgb:past(p,d,c), e=abs(c-r); s+=max(e.r,max(e.g,e.b)); }
    best=min(best,s/9.0); if(best<uThr) break; }
  outColor=vec4(vec3(smoothstep(uThr,uThr+uSoft+0.004,best)),1.0); }`,
// r = máscara agrandada o suavizada · g = solo el interior seguro (lo único que pisa color ya acumulado)
mgrow: `uniform float uGrow,uClean; void main(){ vec2 vUv=gl_FragCoord.xy/uRes; float c=texture(uIn,vUv).r, m=c, b=c, e=c;
  for(int i=0;i<8;i++){ float a=float(i)*0.7854; vec2 q=vec2(cos(a),sin(a))/uRes; m=max(m,texture(uIn,vUv+q*uGrow*1.5).r); b+=texture(uIn,vUv+q*1.2).r; e=min(e,texture(uIn,vUv+q*(uClean+1.0)).r); }
  outColor=vec4(uGrow>0.0?m:b/9.0,e,0.0,1.0); }`,
mbg: `uniform sampler2D uB, uC; uniform float uK,uFirst; void main(){ vec2 vUv=gl_FragCoord.xy/uRes; vec3 c=texture(uIn,vUv).rgb; if(uFirst>0.5){ outColor=vec4(c,1.0); return; }
  outColor=vec4(mix(texture(uB,vUv).rgb,c,uK*(1.0-0.9*texture(uC,vUv).r)),1.0); }`,
macc: `uniform sampler2D uB, uC; uniform float uFade,uFirst,uMix; void main(){ vec2 vUv=gl_FragCoord.xy/uRes; int mx=int(uMix+0.5);
  vec3 c=texture(uIn,vUv).rgb; vec2 k=texture(uC,vUv).rg; float m=k.r; vec4 p=uFirst>0.5?vec4(0.0):texture(uB,vUv); float a=max(0.0,p.a-uFade);
  vec3 n=mx==1?max(p.rgb,c):mx==2?min(p.rgb,c):c; n=a<0.004?c:mix(p.rgb,n,k.g); outColor=vec4(n,max(a,m)); }`,
// estado de las estelas: 0 de movimiento · 1 exposición (promedio) · 2 luces · 3 claras · 4 oscuras
trail: `uniform sampler2D uB, uC; uniform float uMode,uDec,uFade,uThr,uFirst,uHue; void main(){ vec2 vUv=gl_FragCoord.xy/uRes; int md=int(uMode+0.5);
  vec3 c=texture(uIn,vUv).rgb; vec4 p=texture(uB,vUv); bool f=uFirst>0.5; if(uHue!=0.0){ vec3 h=rgb2hsv(p.rgb); h.x=fract(h.x+uHue); p.rgb=hsv2rgb(h); }
  if(md==0){ vec2 k=texture(uC,vUv).rg; float a=f?0.0:max(0.0,p.a-uFade); outColor=vec4(a<0.004?c:mix(p.rgb,c,k.g),max(a,k.r)); }
  else if(md==1) outColor=vec4(f?c:mix(c,p.rgb,uDec),1.0);
  else if(md==2){ vec3 s=c*smoothstep(uThr-0.08,uThr+0.08,max(c.r,max(c.g,c.b))); outColor=vec4(f?s:max(s,p.rgb*uDec),1.0); }
  else if(md==3) outColor=vec4(f?c:max(c,p.rgb*uDec),1.0);
  else outColor=vec4(f?c:min(c,mix(vec3(1.0),p.rgb,uDec)),1.0); }`,
};
// paletas para los mapas de profundidad (32 colores cada una)
export const PAL_HEX = {inferno:"0000040403120b0724150b37230c4c310a5c3e09664c0c6b5a116e67166e741a6e801f6c8f24699b2964a82e5fb43359c13a50cc4248d74b3fe05536e9612bef6e21f57b17f8890cfb9906fca80dfbb81df9c72ff5d949f2e865f3f586fcffa4",turbo:"30123b392a734040a24456c7476ee64682f84196ff35abf825c0e71ad2d218e0bd22ebaa3cf58e59fb7379fe5996fe44affa37c3f134d7e535e7d739f5c53afcb336fe9e2ffc8725f66c19ed5510e2430ad43305c12302ac1701950d017a0403",viridis:"440154470d6048186a482374472e7c4538824241863e4a893a548c365d8d32658e2e6d8e2b758e287d8e25848e228c8d1f948c1e9c8920a38625ab822eb37c3aba7648c16e58c7656ccd5a7fd34e93d741a8db34c0df25d5e21aeae51afde725",magma:"0000040303120a0822130d341e11492a115c38106c45107754137d6018806d1d81792282882781942c80a1307eae347bbd3977ca3e72d6456ce24d66ec5860f3655cf8745cfb835ffd9467fea36ffeb27afec185fed194fde0a1fceeb0fcfdbf",plasma:"0d08872206903105973f049c4e02a25b01a56700a87401a88104a78d0ba59814a0a21d9aad2793b6308bbf3984c7427ccf4c74d6556ddd5e66e3685fe97257ef7c51f3874af79143fa9e3bfca934fdb52efdc229fcd025f9dd25f5eb27f0f921",gray:"0000000808081010101818182121212929293131313939394242424a4a4a5252525a5a5a6363636b6b6b7373737b7b7b8484848c8c8c9494949c9c9ca5a5a5adadadb5b5b5bdbdbdc6c6c6cececed6d6d6dededee7e7e7efefeff7f7f7ffffff"};
export const PAL_NAMES = Object.keys(PAL_HEX).slice(0, 6);

export function fxSource(name) {
  if (FX[name]) return HEAD + FX[name] + WRAP;
  if (COMP[name]) return HEAD + COMP[name] + WRAP;
  if (TIME[name]) return HEAD + TIME[name] + WRAP;
  if (TIME_INT[name]) return HEAD + TIME_INT[name];
  if (INTERNAL[name]) return HEAD + INTERNAL[name];
  throw new Error("shader desconocido: " + name);
}
export const hasFx = name => !!(FX[name] || COMP[name] || TIME[name]);

// ---------- controles manejados por un mapa ----------
// Variante de un efecto donde los controles `keys` dejan de ser un número y salen de una guía, píxel por píxel.
// uM_<clave>: la guía · uP_<clave>: (valor en 0, valor en 1, curva)
export function variantSource(name, keys) {
  let src = fxSource(name), decl = "", set = "";
  for (const k of keys) {
    const n = src.length; src = src.replace(/uniform float ([^;]+);/g, (all, l) => { const v = l.split(",").map(x => x.trim()), r = v.filter(x => x !== "u_" + k); return r.length === v.length ? all : r.length ? "uniform float " + r.join(",") + ";" : ""; });
    if (src.length === n) throw new Error("el control " + k + " no existe en " + name);
    decl += `uniform sampler2D uM_${k}; uniform vec3 uP_${k}; float u_${k};\n`;
    // punto del tramado: el mapa se lee por bloques y el tamaño se redondea a un divisor del bloque, así las celdas encajan
    if (name === "dither" && k === "px") set += `{ float B=max(uU,0.5)*24.0; vec2 bc=(floor(fc/B)+0.5)*B/uRes; float v=pow(clamp(luma(texture(uM_px,clamp(bc,0.0,1.0)).rgb),0.0,1.0),uP_px.z); v=mix(uP_px.x,uP_px.y,v); u_px=v<1.5?1.0:v<2.5?2.0:v<3.5?3.0:v<5.0?4.0:v<7.0?6.0:v<10.0?8.0:12.0; }`;
    else set += `u_${k}=mix(uP_${k}.x,uP_${k}.y,pow(clamp(luma(texture(uM_${k},uv).rgb),0.0,1.0),uP_${k}.z));`;
  }
  return src.replace("vec3 screen(vec3 a, vec3 b)", decl + "vec3 screen(vec3 a, vec3 b)").replace("/*MODS*/", set);
}
// ---------- varias capas en una sola pasada ----------
// Solo efectos que miran su propio píxel. Cada capa conserva su mezcla, opacidad y máscara; entre una y otra no se redondea.
export const FUSABLE = new Set(["grade", "vignette", "grain"]);
export function fusedSource(types) {
  let body = "", main = "";
  types.forEach((t, i) => {
    const f = FX[t].replace(/\bu_(\w+)/g, `u${i}_$1`).replace(/\buSeed\b/g, `u${i}S`).replace("vec4 fx(", `vec4 fx${i}(`).replace(/tex\(uv\)/g, "gC");
    body += `uniform float u${i}S,u${i}Op,u${i}Bl,u${i}Mm; uniform vec4 u${i}Mk; uniform sampler2D u${i}Mt;\n` + f + "\n";
    main += `{ vec3 b=gC; vec4 f=fx${i}(uv,fc); float m=u${i}Op*f.a; if(u${i}Mm>0.5) m*=msk(u${i}Mm<1.5?luma(texture(u${i}Mt,uv).rgb):luma(b),u${i}Mk); gC=mix(b,blendFn(b,clamp(f.rgb,0.0,1.0),u${i}Bl),clamp(m,0.0,1.0)); }\n`;
  });
  const bl = WRAP.slice(WRAP.indexOf("vec3 blendFn"), WRAP.indexOf("float maskAt"));
  return HEAD + "vec3 gC;\n" + bl + `float msk(float v, vec4 k){ float s=max(k.z,0.001), a=k.x<=0.001?1.0:smoothstep(k.x-s,k.x+s,v), b=k.y>=0.999?1.0:1.0-smoothstep(k.y-s,k.y+s,v), m=a*b; return k.w>0.5?1.0-m:m; }\n` + body +
    "uniform sampler2D uBase; uniform float uHasBase;\nvoid main(){ vec2 fc=gl_FragCoord.xy, uv=fc/uRes; gC=texture(uIn,uv).rgb;\n" + main + "outColor=vec4(gC,1.0); }";
}

// ---------- partículas ----------
// Estado en una textura: xy = posición (0..1), z = vida que le queda (1..0), w = azar. Cada píxel es una partícula.
TIME_INT.p_step = `uniform sampler2D uB,uS,uFlow; uniform float uFirst,uHasF,uDt,uLife,uCarry,uTurb,uScale,uSrcM; uniform vec2 uWind;
float src(vec2 p){ vec3 c=texture(uS,p).rgb; if(uSrcM<0.5) return uHasF>0.5?smoothstep(0.0012,0.012,length(texture(uFlow,p).xy)/max(uDt*30.0,0.2)):0.0; if(uSrcM<1.5) return smoothstep(0.62,0.95,luma(c)); if(uSrcM<2.5){ vec2 e=2.0/vec2(textureSize(uS,0)); return smoothstep(0.08,0.35,length(vec2(luma(texture(uS,p+vec2(e.x,0.0)).rgb)-luma(texture(uS,p-vec2(e.x,0.0)).rgb),luma(texture(uS,p+vec2(0.0,e.y)).rgb)-luma(texture(uS,p-vec2(0.0,e.y)).rgb)))); } if(uSrcM<3.5) return luma(c); return 1.0; }
void main(){ vec2 fc=gl_FragCoord.xy, uv=fc/uRes; vec4 p=texelFetch(uB,ivec2(fc),0); float r0=h12(fc*0.731+3.0);
  if(uFirst>0.5) p=vec4(-1.0,-1.0,-r0,r0);
  if(p.z<=0.0){ p.z+=uDt/uLife*0.6+0.0001; if(p.z>0.0||uFirst>0.5&&r0<0.05){ // le toca nacer: prueba lugares y se queda con uno donde la fuente sea fuerte
      p.z=-0.02; for(int i=0;i<5;i++){ float s=uFrame*7.13+float(i)*31.7+uSeed; vec2 q=vec2(h12(fc+s),h12(fc.yx*1.31+s+5.0)); if(src(q)>h12(fc*2.17+s+9.0)*0.95+0.03){ p=vec4(q,1.0,h12(fc+s+2.0)); break; } } } outColor=p; return; }
  vec2 asp=vec2(uRes.x/uRes.x,1.0); vec2 v=uWind; if(uHasF>0.5) v-=texture(uFlow,clamp(p.xy,0.0,1.0)).xy*uCarry/max(uDt,0.004);
  float k=mix(14.0,2.5,uScale), e=0.02; vec2 z=p.xy*k+vec2(uT*0.25,p.w*0.6); float n1=vnoise(z+vec2(0.0,e))-vnoise(z-vec2(0.0,e)), n2=vnoise(z+vec2(e,0.0))-vnoise(z-vec2(e,0.0)); v+=vec2(n1,-n2)/(2.0*e)*uTurb*0.22;
  p.xy+=v*uDt; p.z-=uDt/(uLife*(0.5+p.w)); if(p.x<-0.05||p.y<-0.05||p.x>1.05||p.y>1.05) p.z=-0.01; outColor=p; }`;
// los rellenos de manchas se pintan con mezcla: donde no hay mancha no tocan lo que ya estaba
TIME_INT.blobfill = COMP.blobfill + " void main(){ vec2 fc=gl_FragCoord.xy; outColor=clamp(fx(fc/uRes,fc),0.0,1.0); }"; delete COMP.blobfill;
TIME_INT.p_fade = `uniform sampler2D uB; uniform float uK; void main(){ outColor=max(texture(uB,gl_FragCoord.xy/uRes)*uK-1.0/512.0,0.0); }`;
export function pointSource(name) {
  const H = "#version 300 es\nprecision highp float; precision highp int; precision highp sampler2D;\nuniform vec2 uRes;\n";
  return [H + `uniform sampler2D uP,uC; uniform float uSize,uMode; uniform vec3 uCol; out vec4 vC; vec3 hue(float h){ return clamp(abs(fract(h+vec3(0.0,0.667,0.333))*6.0-3.0)-1.0,0.0,1.0); }
void main(){ ivec2 s=textureSize(uP,0); vec4 p=texelFetch(uP,ivec2(gl_VertexID%s.x,gl_VertexID/s.x),0); if(p.z<=0.0){ gl_Position=vec4(9.0,9.0,9.0,1.0); gl_PointSize=1.0; vC=vec4(0.0); return; }
  float a=smoothstep(0.0,0.25,p.z)*smoothstep(1.0,0.9,p.z); gl_Position=vec4(p.xy*2.0-1.0,0.0,1.0); gl_PointSize=max(1.0,uSize*(0.5+p.w)*(0.4+0.6*p.z)); vec3 c=uMode<0.5?texture(uC,clamp(p.xy,0.0,1.0)).rgb*1.1+0.03:uMode<1.5?hue(0.08+(1.0-p.z)*0.75):uCol; vC=vec4(c,a); }`,
  H + `in vec4 vC; uniform float uShape,uAdd; out vec4 o; void main(){ vec2 q=gl_PointCoord*2.0-1.0; float d=length(q), a=uShape<0.5?1.0-smoothstep(0.55,1.0,d):uShape<1.5?1.0:uShape<2.5?smoothstep(1.0,0.85,d)*smoothstep(0.5,0.68,d):max(1.0-d,0.0)*0.5+max(0.0,1.0-abs(q.x*q.y)*22.0)*max(1.0-d,0.0);
  a*=vC.a; if(a<0.004) discard; o=uAdd>0.5?vec4(vC.rgb*a,a):vec4(vC.rgb,a); }`];
}
