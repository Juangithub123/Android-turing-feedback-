// Editor de punto y de objetos (pantalla completa sobre el video): imagen con lo detectado o trackeado encima,
// línea de tiempo con la confianza de cada muestra, keyframes, trackear hacia adelante o atrás, cortar, corregir y deshacer.
// Trabaja sobre el <video> de la app y dibuja en su propio lienzo 2D (#edView); la app le pasa el contexto (ctx).
import { $, clamp, hex3, fmtS, toast } from "./util.js";
import { seekEl } from "./media.js";
import * as ML from "./ml.js";
import { env, SEEK, motionOf, viewAt, toOut, toSrc, drawView, gridT, gridK, gridRange, trackOf, trackA, trackCover, trackRun, effSearch, searchGain, bumpRev } from "./motion.js";
import { objsOf, chooseDets, linksOf, detectHere, slim, scanLeft, scanObjs, subCol } from "./objects.js";
import { cutOf, cutT, cutK, cutRange, cutCover, decodeKey, encodeAt, isEncoded, trackCut, cutAway, setCutStep, CUT_STEPS } from "./cutout.js";

// ctx: { item(), clones() → p de la capa Clones, persist(), syncUI(), wake(), onClose() }
export const ctx = { item: () => null, clones: () => ({ target: "person", conf: 0.35, res: 480 }), persist() { }, syncUI() { }, wake() { }, onClose() { } };
export let editMode = null; // null | "track" | "objs" | "cut"
let dirty = true;
export const markDirty = () => { dirty = true; };
const edv = $("edView"), vctx = edv.getContext("2d");
const ed={sign:1,busy:false,key:-1,k:0,zoom:1,undo:[],run:false,stop:false,drag:null,cur:null,active:null,msg:"",want:null,seeking:false,det:false,again:false,live:null};
const edStep=it=>editMode==="track"?trackOf(it).step:objsOf(it).step;
const isCut=()=>editMode==="cut", isVid=it=>it.kind==="vid";
const edOff=it=>editMode==="track"?trackOf(it).off:0, edT=(it,k)=>isCut()?cutT(it,k):gridT(it,k,edStep(it),edOff(it)), edK=(it,t)=>isCut()?cutK(it,t):gridK(t,edStep(it),edOff(it));
const edRange=it=>isCut()?cutRange(it):editMode==="track"?gridRange(it,trackOf(it).step,trackOf(it).n,trackOf(it).off):gridRange(it,objsOf(it).step,objsOf(it).n);
const isKey=(it,k)=>isCut()?cutOf(it).keys.has(k):!!trackOf(it).key[k];
function openEdit(mode){
  const it0=ctx.item(); if(!it0||(it0.kind!=="vid"&&!(mode==="cut"&&it0.kind==="img"))){ toast(mode==="cut"?"Primero abrí una foto o un video.":"Primero abrí un video."); return; }
  const it=ctx.item(); env.video.pause(); editMode=mode;
  Object.assign(ed,{busy:false,key:-1,zoom:1,undo:[],run:false,stop:false,drag:null,cur:null,active:null,msg:"",want:null,live:null});
  document.body.classList.add("editing"); $("panel-edit").scrollTop=0; history.pushState({ed:1},"");
  ctx.syncUI(); edGo(edK(it,env.video.currentTime));
}
async function closeEdit(){
  if(!editMode) return; ed.stop=true; while(ed.run) await new Promise(r=>setTimeout(r,30));
  editMode=null; env.video.pause(); document.body.classList.remove("editing"); ed.cur=null; dirty=true; ctx.onClose();
}
$("edDone").addEventListener("click",()=>{ if(history.state&&history.state.ed) history.back(); else closeEdit(); });
window.addEventListener("popstate",closeEdit); // el botón Atrás del teléfono cierra el editor, no la app
async function edGo(k){
  const it=ctx.item(), [a,b]=edRange(it); ed.k=ed.want=clamp(k,a,b); dirty=true; edSync();
  if(!isVid(it)){ ed.want=null; return; }
  if(ed.seeking) return; ed.seeking=true;
  while(ed.want!=null&&editMode){ const w=ed.want; ed.want=null; await seekEl(env.video,edT(it,w)); dirty=true; }
  ed.seeking=false; if(editMode==="objs") edDetect();
}
async function edDetect(){
  if(ed.det){ ed.again=true; return; } ed.det=true;
  try{ do{ ed.again=false; const it=ctx.item();
      if(ML.model("seg").state!=="ready"){ ed.msg="Cargando el modelo de detección (12 MB la primera vez)…"; edSync(); await ML.model("seg").load(); ed.msg=""; }
      if(editMode!=="objs"||ed.run||ed.seeking||!env.video.paused) break;
      const k=ed.k, o=objsOf(it), key=o.key, R=await detectHere(it,gridT(it,k,o.step));
      if(objsOf(it).key!==key){ ed.again=true; continue; }
      o.fr.set(k,slim(R)); o.rev++; if(k===ed.k) ed.cur={k,key,R}; else ed.again=true;
      dirty=true; edSync();
    }while(ed.again); }
  catch(e){ console.error(e); ed.msg="No se pudo cargar el modelo: "+(e.message||e); edSync(); }
  ed.det=false;
}
function edUndoPush(){ const it=ctx.item();
  if(editMode==="track"){ const T=trackOf(it), c={...T,x:T.x.slice(),y:T.y.slice(),s:T.s.slice(),key:T.key.slice(),A:null,from:null}, tr=motionOf(it).trate; ed.undo.push(()=>{ c.rev=c.rev0=bumpRev(); it.track=c; motionOf(it).trate=tr; }); }
  else if(isCut()){ const c=cutOf(it), keys=new Map([...c.keys].map(([k,v])=>[k,v.map(p=>({...p}))])), fr=new Map(c.fr), low=new Map(c.low), st=c.step; ed.undo.push(()=>{ Object.assign(c,{keys,fr,low,step:st}); c.rev++; cutOf(it); }); }
  else { const o=objsOf(it), s=o.subs.map(x=>({...x})), g=ctx.clones().target; ed.undo.push(()=>{ o.subs=s; o.rev++; ctx.clones().target=g; }); }
  if(ed.undo.length>20) ed.undo.shift(); }
$("edUndo").addEventListener("click",()=>{ const f=ed.undo.pop(); if(f&&!ed.run){ f(); ed.msg=""; ed.active=null; ctx.persist(); dirty=true; ctx.syncUI(); } });

// encuadre del editor: en el punto se ve el cuadro original entero (o ampliado alrededor del punto); en objetos, el encuadre de salida
function edView(it){
  if(ed.drag&&ed.drag.V) return ed.drag.V;
  if(editMode==="objs") return viewAt(it,edT(it,ed.k),env.fmt,env.fps);
  if(isCut()){ const sw=it.w/ed.zoom, sh=it.h/ed.zoom, c=ed.focus||{x:it.w/2,y:it.h/2}; return {cx:clamp(c.x,sw/2,it.w-sw/2),cy:clamp(c.y,sh/2,it.h-sh/2),sw,sh,angle:0}; }
  const sw=it.w/ed.zoom, sh=it.h/ed.zoom, p=ed.live||edPoint(it); return {cx:clamp(p.x,sw/2,it.w-sw/2),cy:clamp(p.y,sh/2,it.h-sh/2),sw,sh,angle:0};
}
function edPoint(it){ const T=trackOf(it), k=ed.k; if(!isNaN(T.x[k])) return {x:T.x[k],y:T.y[k],ok:true,s:T.s[k],key:!!T.key[k]};
  const A=trackA(it); if(A) return {x:A.track.x[k],y:A.track.y[k],ok:false,mid:k>A.first&&k<A.last}; return {x:it.w/2,y:it.h/2,ok:false,none:true}; }
function edGeom(it,V,W,H){ const m=motionOf(it), p=ed.live||edPoint(it), o=toOut(V,W,H,p), b=m.tbox*Math.min(it.w,it.h)/2*W/V.sw, s=b*effSearch(it), q=edPx();
  const h=r=>({x:clamp(o.x+r,12*q,W-12*q),y:clamp(o.y+r,12*q,H-12*q)}); return {p,o,b,s,hb:h(b),hs:h(s)}; }
function edPx(){ const r=edv.getBoundingClientRect(); return 1/Math.max(0.01,Math.min(r.width/edv.width,r.height/edv.height)); } // px del lienzo por px de pantalla
function drawEdit(it){
  const V=edView(it), st=$("stage"), dpr=Math.min(2,devicePixelRatio||1), k=Math.min(st.clientWidth*dpr/V.sw,st.clientHeight*dpr/V.sh,1280/Math.max(V.sw,V.sh)), W=2*Math.round(V.sw*k/2), H=2*Math.round(V.sh*k/2);
  if(edv.width!==W||edv.height!==H){ edv.width=W; edv.height=H; }
  drawView(vctx,isVid(it)?env.frame||env.video:it.bitmap,W,H,V); vctx.save(); (isCut()?drawEdCut:editMode==="track"?drawEdTrack:drawEdObjs)(vctx,it,V,W,H,edPx()); vctx.restore(); drawTl(it);
}
function edText(x,s,X,Y,q,col,W){ x.font=`500 ${10.5*q}px "Martian Mono",ui-monospace,monospace`; x.textBaseline="middle"; x.textAlign="left"; const w=x.measureText(s).width+10*q; X=clamp(X,2*q,W-w-2*q); Y=Math.max(Y,10*q);
  x.fillStyle="rgba(7,8,10,.82)"; x.fillRect(X,Y-9*q,w,18*q); x.fillStyle=col; x.fillText(s,X+5*q,Y+q*0.5); }
const ampel=(s,m)=>s>=Math.max(0.75,m.tmin+0.1)?"#4fd1c5":"#ffb547";
function drawEdTrack(x,it,V,W,H,q){
  const g=edGeom(it,V,W,H), m=motionOf(it), T=trackOf(it), {o,b,s,p}=g, col=p.ok||ed.live?(p.key?"#ece8dd":ampel(p.s,m)):p.mid?"#c78bff":"#ff4d3d";
  // oscurecer lo que queda fuera del área de búsqueda
  x.fillStyle="rgba(7,8,10,.42)"; x.beginPath(); x.rect(0,0,W,H); x.rect(o.x-s,o.y-s,2*s,2*s); x.fill("evenodd");
  // recorrido alrededor de este momento
  const n=Math.max(6,Math.round(2/T.step)), PA=trackA(it); for(let k=Math.max(0,ed.k-n);k<=Math.min(T.n-1,ed.k+n);k++){
    if(isNaN(T.x[k])){ if(PA&&k>PA.first&&k<PA.last){ const a=toOut(V,W,H,{x:PA.track.x[k],y:PA.track.y[k]}); x.globalAlpha=0.9-0.7*Math.abs(k-ed.k)/n; x.fillStyle="#c78bff"; x.fillRect(a.x-1.5*q,a.y-1.5*q,3*q,3*q); } continue; }
    const a=toOut(V,W,H,{x:T.x[k],y:T.y[k]});
    x.globalAlpha=0.9-0.7*Math.abs(k-ed.k)/n; x.fillStyle=T.key[k]?"#ece8dd":ampel(T.s[k],m); const r=(T.key[k]?3.2:1.5)*q; x.fillRect(a.x-r,a.y-r,2*r,2*r); } x.globalAlpha=1;
  x.lineWidth=1.2*q; x.strokeStyle="rgba(236,232,221,.75)"; x.setLineDash([5*q,4*q]); x.strokeRect(o.x-s,o.y-s,2*s,2*s);
  x.strokeStyle=col; x.lineWidth=2*q; x.setLineDash(p.ok||ed.live?[]:[4*q,4*q]); x.strokeRect(o.x-b,o.y-b,2*b,2*b); x.setLineDash([]);
  x.beginPath(); const c=Math.min(b*0.5,9*q); x.moveTo(o.x-c,o.y); x.lineTo(o.x+c,o.y); x.moveTo(o.x,o.y-c); x.lineTo(o.x,o.y+c); x.lineWidth=1.4*q; x.stroke();
  if(!ed.run){ for(const [h,f] of [[g.hs,"#ece8dd"],[g.hb,col]]){ x.beginPath(); x.arc(h.x,h.y,6.5*q,0,7); x.fillStyle=f; x.fill(); x.lineWidth=2*q; x.strokeStyle="#07080a"; x.stroke(); } }
  edText(x,"ÁREA DE BÚSQUEDA",o.x-s,o.y-s-10*q,q,"#ece8dd",W);
  edText(x,p.none?"TOCÁ QUÉ SEGUIR":p.ok||ed.live?(p.key?"PUESTO A MANO":Math.round(Math.max(0,p.s)*100)+"%"):p.mid?"INTERPOLADO":"SIN PUNTO ACÁ",o.x-b,o.y+b+12*q,q,col,W);
  if(ed.drag&&ed.drag.mode==="pt"){ // lupa: el dedo tapa el punto
    const R=52*q, lx=ed.drag.o.x<W/2?W-R-10*q:R+10*q, ly=R+10*q, z=3*W/V.sw; x.save(); x.beginPath(); x.arc(lx,ly,R,0,7); x.fillStyle="#000"; x.fill(); x.clip();
    x.setTransform(z,0,0,z,lx-p.x*z,ly-p.y*z); x.drawImage(env.video,0,0,it.w,it.h); x.restore();
    x.strokeStyle="#ffb547"; x.lineWidth=2*q; x.beginPath(); x.arc(lx,ly,R,0,7); x.stroke(); x.lineWidth=q; x.beginPath(); x.moveTo(lx-R,ly); x.lineTo(lx+R,ly); x.moveTo(lx,ly-R); x.lineTo(lx,ly+R); x.stroke(); }
}
function edDets(it){ const o=objsOf(it), c=ed.cur&&ed.cur.k===ed.k&&ed.cur.key===o.key&&env.video.paused&&!ed.run?ed.cur.R:null; return {R:c,dets:c?c.dets:(o.fr.get(ed.k)||[])}; }
function drawEdObjs(x,it,V,W,H,q){
  const {R,dets}=edDets(it), t=edT(it,ed.k), sel=chooseDets(it,dets,t);
  x.fillStyle="rgba(7,8,10,.38)"; x.fillRect(0,0,W,H);
  const geo=d=>{ const a=toOut(V,W,H,{x:d.b[0],y:d.b[1]}), b=toOut(V,W,H,{x:d.b[2],y:d.b[3]}); return [a.x,a.y,b.x-a.x,b.y-a.y]; };
  for(const d of dets){ const on=sel.includes(d), col=on?(d.sub?subCol(d.sub):"#ffb547"):"#ece8dd";
    if(R&&on){ const c=maskCanvas(R,d,col), f=W/R.W; x.globalAlpha=0.55; x.imageSmoothingEnabled=true; x.drawImage(c.c,c.x*f,c.y*f,c.w*f,c.h*f); x.globalAlpha=1; } }
  for(const d of dets){ const on=sel.includes(d), act=on&&d.sub&&d.sub.id===ed.active, col=on?(d.sub?subCol(d.sub):"#ffb547"):"rgba(236,232,221,.75)", [X,Y,w,h]=geo(d);
    x.strokeStyle=col; x.lineWidth=(act?3.5:on?2:1)*q; x.setLineDash(on?[]:[4*q,4*q]); x.strokeRect(X,Y,w,h); x.setLineDash([]);
    edText(x,(on?"✓ ":"+ ")+ML.COCO[d.cls]+" "+Math.round(d.score*100)+"%",X,Y-9*q,q,on?col:"#ece8dd",W); }
}
// recorte: la máscara pintada encima, lo de afuera más oscuro, y los puntos tocados (+ suma, − resta)
const mcv=document.createElement("canvas"), mcx=mcv.getContext("2d"); let mcId=null;
function cutCanvas(m,id){ if(mcId===id) return mcv; mcv.width=m.w; mcv.height=m.h; const im=mcx.createImageData(m.w,m.h);
  for(let i=0;i<m.a.length;i++){ const v=m.a[i]; im.data[i*4]=255; im.data[i*4+1]=181; im.data[i*4+2]=71; im.data[i*4+3]=v>127?120:v*0.6; } mcx.putImageData(im,0,0); mcId=id; return mcv; }
function drawEdCut(x,it,V,W,H,q){
  const c=cutOf(it), m=ed.live||c.fr.get(ed.k), k=W/V.sw, X=W/2-V.cx*k, Y=H/2-V.cy*k;
  x.fillStyle="rgba(7,8,10,"+(m?0.45:0.2)+")"; x.fillRect(0,0,W,H);
  if(m){ x.imageSmoothingEnabled=true; x.globalCompositeOperation="source-over"; x.drawImage(cutCanvas(m,(ed.live?"live":ed.k)+":"+c.rev+":"+m.iou),X,Y,it.w*k,it.h*k); }
  for(const p of c.keys.get(ed.k)||[]){ const o=toOut(V,W,H,p), r=9*q; x.beginPath(); x.arc(o.x,o.y,r,0,7); x.fillStyle=p.l?"#4fd1c5":"#ff4d3d"; x.fill(); x.lineWidth=2*q; x.strokeStyle="#07080a"; x.stroke();
    x.strokeStyle="#07080a"; x.lineWidth=2.2*q; x.beginPath(); x.moveTo(o.x-r*0.5,o.y); x.lineTo(o.x+r*0.5,o.y); if(p.l){ x.moveTo(o.x,o.y-r*0.5); x.lineTo(o.x,o.y+r*0.5); } x.stroke(); }
  if(m&&!ed.live) edText(x,(c.keys.has(ed.k)?"◆ PUESTO A MANO ":"SEGUIDO ")+Math.round(Math.min(1,m.iou)*100)+"%",8*q,14*q,q,c.keys.has(ed.k)?"#ece8dd":ampel(m.iou,{tmin:0.6}),W);
  if(ed.busy) edText(x,ed.busy,8*q,H-14*q,q,"#ffb547",W);
}
function maskCanvas(R,d,col){
  if(d.mc&&d.mcol===col) return d.mc; const m=d.mask, c=document.createElement("canvas"); c.width=Math.max(1,m.w); c.height=Math.max(1,m.h);
  const x=c.getContext("2d"), im=x.createImageData(c.width,c.height), [r,g,b]=hex3(col); for(let i=0;i<m.a.length;i++){ im.data[i*4]=r*255; im.data[i*4+1]=g*255; im.data[i*4+2]=b*255; im.data[i*4+3]=m.a[i]; }
  x.putImageData(im,0,0); const f=R.S/R.MW; d.mcol=col; return d.mc={c,x:(m.x0*f-R.dx)/R.r,y:(m.y0*f-R.dy)/R.r,w:c.width*f/R.r,h:c.height*f/R.r};
}

/* línea de tiempo del editor: el tramo elegido en la pestaña Video */
const tl=$("tl"), tlx=tl.getContext("2d");
function edBad(it,k){
  if(isCut()){ const m=cutOf(it).fr.get(k); return !m||m.iou<0.75; }
  if(editMode==="track"){ const T=trackOf(it); return isNaN(T.x[k])||T.s[k]<motionOf(it).tmin+0.08; }
  const o=objsOf(it), ds=o.fr.get(k); if(!ds) return false; const t=k*o.step+SEEK;
  if(ctx.clones().target==="pick") return o.subs.length?o.subs.every(s=>!linksOf(o).get(s.id).has(k)):false;
  return !chooseDets(it,ds,t).length;
}
function drawTl(it){
  const q=Math.min(2,devicePixelRatio||1), W=Math.round(tl.clientWidth*q), H=Math.round(tl.clientHeight*q); if(!W) return; if(tl.width!==W||tl.height!==H){ tl.width=W; tl.height=H; }
  const x=tlx, [a,b]=edRange(it), n=b-a+1, p=8*q, w=W-2*p, X=k=>p+(k-a+0.5)/n*w, bw=Math.max(1,w/n); x.clearRect(0,0,W,H); x.fillStyle="rgba(232,226,210,.06)"; x.fillRect(p,0,w,H);
  if(isCut()){ const c=cutOf(it), base=H-4*q, hh=H-22*q;
    for(let k=a;k<=b;k++){ const m=c.fr.get(k); if(!m) continue; const s=clamp(m.iou,0.1,1); x.fillStyle=c.keys.has(k)?"#ece8dd":ampel(m.iou,{tmin:0.6}); x.fillRect(X(k)-bw/2,base-hh*s,bw+0.5,hh*s); }
    for(const k of c.keys.keys()) if(k>=a&&k<=b){ const cx=X(k), r=4.5*q; x.fillStyle="#ece8dd"; x.beginPath(); x.moveTo(cx,2*q); x.lineTo(cx+r,2*q+r); x.lineTo(cx,2*q+2*r); x.lineTo(cx-r,2*q+r); x.fill(); }
  } else if(editMode==="track"){ const T=trackOf(it), m=motionOf(it), base=H-4*q, hh=H-22*q, PA=trackA(it), org=m.tfrom==="cursor"?-1:edOrigin(it);
    for(let c=0;c<w;c+=Math.max(bw,q)){ const k0=a+Math.floor(c/w*n), k1=Math.max(k0,Math.min(b,a+Math.ceil((c+q)/w*n)-1)); let s=1, gap=false; for(let k=k0;k<=k1;k++){ if(isNaN(T.x[k])) gap=true; else s=Math.min(s,T.s[k]); }
      if(gap){ const mid=PA&&k0>=PA.first&&k1<=PA.last; x.fillStyle=mid?"#c78bff":"rgba(255,77,61,.5)"; x.fillRect(p+c,base-(mid?8:3)*q,Math.max(bw,q)+0.5,(mid?8:3)*q); } else { x.fillStyle=ampel(s,m); x.fillRect(p+c,base-hh*clamp(s,0.1,1),Math.max(bw,q)+0.5,hh*clamp(s,0.1,1)); } }
    for(let k=a;k<=b;k++) if(T.key[k]){ const c=X(k), r=(k===org?6.5:4.5)*q; x.fillStyle=k===org?"#ffb547":"#ece8dd"; x.beginPath(); x.moveTo(c,2*q); x.lineTo(c+r,2*q+r); x.lineTo(c,2*q+2*r); x.lineTo(c-r,2*q+r); x.fill(); }
  } else { const o=objsOf(it), pick=ctx.clones().target==="pick", rows=pick?o.subs:[null], rh=Math.min(12*q,(H-12*q)/Math.max(1,rows.length));
    for(let k=a;k<=b;k++) if(o.fr.has(k)){ x.fillStyle="rgba(236,232,221,.45)"; x.fillRect(X(k)-bw/2,2*q,bw+0.5,3*q);
      if(!pick&&chooseDets(it,o.fr.get(k),k*o.step).length){ x.fillStyle="#ffb547"; x.fillRect(X(k)-bw/2,10*q,bw+0.5,rh*0.8); } }
    if(pick){ const lk=linksOf(o); rows.forEach((s,i)=>{ const y=10*q+i*rh; x.fillStyle=subCol(s); x.globalAlpha=ed.active==null||ed.active===s.id?1:0.5; for(const k of lk.get(s.id).keys()) if(k>=a&&k<=b) x.fillRect(X(k)-bw/2,y,bw+0.5,rh*0.75); x.globalAlpha=1; }); } }
  const c=X(ed.k); x.fillStyle="#07080a"; x.fillRect(c-2*q,0,4*q,H); x.fillStyle="#fff"; x.fillRect(c-q,0,2*q,H);
}
let tlDown=false; const tlAt=e=>{ const it=ctx.item(), r=tl.getBoundingClientRect(), [a,b]=edRange(it); edGo(a+Math.floor(clamp((e.clientX-r.left-8)/(r.width-16),0,0.9999)*(b-a+1))); };
tl.addEventListener("pointerdown",e=>{ if(ed.run) return; tlDown=true; tl.setPointerCapture(e.pointerId); env.video.pause(); ed.msg="";
  if(editMode==="track"||isCut()){ const it=ctx.item(), r=tl.getBoundingClientRect(), [a,b]=edRange(it), w=r.width-16; let best=-1, bd=14; // tocar un rombo lo elige
    if(e.clientY-r.top<24) for(let k=a;k<=b;k++) if(isKey(it,k)){ const d=Math.abs(r.left+8+(k-a+0.5)/(b-a+1)*w-e.clientX); if(d<bd){ bd=d; best=k; } }
    if(best>=0){ ed.key=best; tlDown=false; edGo(best); return; } }
  tlAt(e); });
tl.addEventListener("pointermove",e=>{ if(tlDown) tlAt(e); });
["pointerup","pointercancel"].forEach(n=>tl.addEventListener(n,()=>{ tlDown=false; }));

/* gestos sobre la imagen */
function edXY(e){ const r=edv.getBoundingClientRect(), q=edPx(); return {x:(e.clientX-r.left-(r.width-edv.width/q)/2)*q,y:(e.clientY-r.top-(r.height-edv.height/q)/2)*q}; }
function edDown(e){
  if(ed.run||ed.drag) return; const it=ctx.item(); if(!env.video.paused){ env.video.pause(); edGo(edK(it,env.video.currentTime)); return; }
  const o=edXY(e), V=edView(it), W=edv.width, H=edv.height, q=edPx(); if(o.x<-20*q||o.y<-20*q||o.x>W+20*q||o.y>H+20*q) return;
  $("stage").setPointerCapture(e.pointerId);
  if(editMode==="objs"||isCut()){ ed.drag={mode:"tap",o,V}; return; }
  const g=edGeom(it,V,W,H), D=h=>Math.hypot(h.x-o.x,h.y-o.y), dc0=D(g.o), db=D(g.hb), ds=D(g.hs);
  const mode=ds<24*q&&ds<=db&&ds<dc0?"search":db<22*q&&db<dc0?"box":"pt", near=dc0<Math.max(g.b,26*q);
  ed.drag={mode,o,V,id:e.pointerId,off:mode==="pt"&&near&&!g.p.none?{x:g.o.x-o.x,y:g.o.y-o.y}:{x:0,y:0},c:g.o};
  if(mode==="pt"){ edUndoPush(); ed.msg=""; edPut(it,o); }
}
function edPut(it,o){ const d=ed.drag, T=trackOf(it), p=toSrc(d.V,edv.width,edv.height,{x:o.x+d.off.x,y:o.y+d.off.y}), k=ed.k; T.x[k]=clamp(p.x,0,it.w); T.y[k]=clamp(p.y,0,it.h); T.s[k]=1; T.key[k]=1; T.last=ed.key=k; T.rev++; dirty=true; }
function edMove(e){
  const d=ed.drag; if(!d) return; const it=ctx.item(), m=motionOf(it), o=edXY(e);
  if(d.mode==="tap") return; if(d.mode!=="pt"&&!d.moved){ if(Math.hypot(o.x-d.o.x,o.y-d.o.y)<6*edPx()) return; d.moved=true; } d.o=o; if(d.mode==="pt"){ edPut(it,o); return; }
  const r=Math.max(o.x-d.c.x,o.y-d.c.y,2)*d.V.sw/edv.width*2/Math.min(it.w,it.h);
  if(d.mode==="box") m.tbox=clamp(r,0.03,0.4); else m.tsearch=clamp(r/m.tbox/searchGain(it),1.5,8); dirty=true;
}
function edUp(e,ok){
  const d=ed.drag; if(!d) return;
  if(ok&&(d.mode==="box"||d.mode==="search")&&!d.moved){ d.off={x:0,y:0}; edUndoPush(); ed.msg=""; edPut(ctx.item(),d.o); } // tocar sin arrastrar siempre pone el punto
  ed.drag=null; dirty=true; if(d.mode==="tap"&&ok){ const o=edXY(e); if(Math.hypot(o.x-d.o.x,o.y-d.o.y)<14*edPx()) (isCut()?edCutTap:edTapObj)(o,d.V); } ctx.syncUI();
}
// tocar en el recorte: suma o resta un punto en este cuadro (tocar un punto que ya está lo quita) y recalcula
async function edCutTap(o,V){
  const it=ctx.item(); if(ed.busy){ toast("Esperá: todavía está recortando.",1400); return; }
  const c=cutOf(it), k=ed.k, p=toSrc(V,edv.width,edv.height,o), pts=(c.keys.get(k)||[]).slice(), r=14*edPx()*V.sw/edv.width;
  const near=pts.findIndex(q=>Math.hypot(q.x-p.x,q.y-p.y)<r);
  edUndoPush(); if(near>=0) pts.splice(near,1); else pts.push({x:clamp(p.x,0,it.w),y:clamp(p.y,0,it.h),l:ed.sign});
  c.keys.set(k,pts); ed.msg=""; await edCutRun(it,k);
}
async function edCutRun(it,k){
  ed.busy=isEncoded(it,k)?"RECORTANDO…":"LEYENDO EL CUADRO… (la primera vez baja 45 MB)"; dirty=true; edSync();
  try{ await decodeKey(it,k); ed.key=cutOf(it).keys.has(k)?k:-1; }
  catch(e){ console.error(e); toast("No se pudo recortar: "+(e.message||e),5000); }
  ed.busy=false; dirty=true; ctx.persist(); ctx.syncUI();
  if(isVid(it)&&editMode) await edGo(ed.k); // la lectura movió el video: volver al cuadro
}
function edTapObj(o,V){
  const it=ctx.item(), {R,dets}=edDets(it); if(!R){ toast("Esperá un segundo: todavía está detectando.",1500); return; }
  const p=toSrc(V,edv.width,edv.height,o), hit=dets.filter(d=>p.x>=d.b[0]&&p.x<=d.b[2]&&p.y>=d.b[1]&&p.y<=d.b[3]).map(d=>{ // gana el que tiene máscara bajo el dedo; a igualdad, el más chico
    const f=R.MW/R.S, m=d.mask, mx=Math.floor((o.x*R.W/edv.width*R.r+R.dx)*f)-m.x0, my=Math.floor((o.y*R.H/edv.height*R.r+R.dy)*f)-m.y0, on=mx>=0&&my>=0&&mx<m.w&&my<m.h&&m.a[my*m.w+mx]>90;
    return {d,on,a:(d.b[2]-d.b[0])*(d.b[3]-d.b[1])}; }).sort((a,b)=>b.on-a.on||a.a-b.a)[0];
  if(!hit){ ed.active=null; return; }
  const ob=objsOf(it), t=gridT(it,ed.k,ob.step), sel=chooseDets(it,dets,t), d=hit.d;
  const add=q=>{ const s={id:ob.nid++,t,b:q.b,sig:Float32Array.from(q.sig),cls:q.cls,from:-1,to:1e9}; ob.subs.push(s); ob.rev++; return s; };
  if(ctx.clones().target!=="pick"){ // pasa a elección manual partiendo de lo que ya estaba marcado
    edUndoPush(); ob.subs=[]; const was=sel.includes(d); for(const q of sel) if(q!==d) add(q); ctx.clones().target="pick"; ed.active=was?null:add(d).id; ob.rev++; ctx.persist(); }
  else if(d.sub) ed.active=ed.active===d.sub.id?null:d.sub.id;
  else { edUndoPush(); ed.active=add(d).id; }
  ed.msg="";
}

/* keyframes: los puntos puestos a mano. De dónde arranca el trackeo lo decide m.tfrom */
function edOrigin(it){
  const T=trackOf(it), [a,b]=edRange(it), m=motionOf(it), ok=k=>k>=a&&k<=b&&!!T.key[k]; if(m.tfrom==="cursor") return ed.k;
  if(m.tfrom==="sel") return ok(ed.key)?ed.key:ok(ed.k)?ed.k:-1;
  if(ok(T.last)) return T.last; let best=-1; for(let k=a;k<=b;k++) if(T.key[k]&&(best<0||Math.abs(k-ed.k)<Math.abs(best-ed.k))) best=k; return best; }
function edKeyJump(dir){ const it=ctx.item(); if(ed.run) return; const [a,b]=edRange(it); env.video.pause(); for(let k=ed.k+dir;k>=a&&k<=b;k+=dir) if(isKey(it,k)){ ed.key=k; ed.msg=""; edGo(k); return; } toast(dir>0?"No hay más keyframes adelante.":"No hay más keyframes atrás.",1500); }
$("edKeyP").addEventListener("click",()=>edKeyJump(-1)); $("edKeyN").addEventListener("click",()=>edKeyJump(1));
$("edKeyX").addEventListener("click",()=>{ const it=ctx.item(), T=trackOf(it), k=ed.k;
  if(isCut()){ const c=cutOf(it); if(ed.run||ed.busy||!c.keys.has(k)) return; edUndoPush(); c.keys.delete(k); c.fr.delete(k); c.low.delete(k); c.rev++; if(ed.key===k) ed.key=-1; ed.msg="Keyframe borrado."; dirty=true; ctx.persist(); ctx.syncUI(); return; } if(ed.run||!T.key[k]) return; edUndoPush(); T.key[k]=0; T.x[k]=T.y[k]=NaN; T.s[k]=0; if(T.last===k) T.last=-1; if(ed.key===k) ed.key=-1; T.rev++; ed.msg=""; dirty=true; ctx.syncUI(); });

/* botones del editor */
$("edPrev").addEventListener("click",()=>{ if(!ed.run){ env.video.pause(); edGo(ed.k-1); } });
$("edNext").addEventListener("click",()=>{ if(!ed.run){ env.video.pause(); edGo(ed.k+1); } });
$("edPlay").addEventListener("click",()=>{ if(ed.run) return; const it=ctx.item(); if(env.video.paused){ const [,b]=edRange(it); if(ed.k>=b) env.video.currentTime=it.trim[0]; env.video.play().catch(()=>{}); } else { env.video.pause(); edGo(edK(it,env.video.currentTime)); } edSync(); });
$("edBadBtn").addEventListener("click",()=>{ if(ed.run) return; const it=ctx.item(), [a,b]=edRange(it); env.video.pause();
  for(let i=1;i<=b-a+1;i++){ const k=a+(ed.k-a+i)%(b-a+1); if(edBad(it,k)&&(k===a||!edBad(it,k-1))){ ed.msg=""; edGo(k); return; } } toast("No hay tramos dudosos.",1800); });
async function edCutTrack(dir){
  const it=ctx.item(), c=cutOf(it); if(ed.run||ed.busy||!isVid(it)) return; env.video.pause();
  let from=c.fr.has(ed.k)?ed.k:-1; if(from<0){ let bd=1e9; for(const k of c.fr.keys()) if((k-ed.k)*dir<=0&&Math.abs(k-ed.k)<bd){ bd=Math.abs(k-ed.k); from=k; } }
  if(from<0){ toast("Primero tocá la imagen para elegir qué recortar."); return; }
  ed.want=null; while(ed.seeking) await new Promise(r=>setTimeout(r,20));
  edUndoPush(); ed.run=true; ed.stop=false; ed.msg=""; ctx.wake(); edSync(); let r=null; const t0=performance.now();
  try{ ed.k=from; r=await trackCut(it,from,dir,(k,m,lost)=>{ ed.k=k; ed.live=lost?m:null; drawEdit(it); $("edTime").textContent=fmtS(cutT(it,k)); const n=Math.abs(k-from), s=(performance.now()-t0)/1000/n; $("edNote").textContent="Siguiendo… "+n+" cuadros · "+s.toFixed(1)+" s por cuadro. Si se corre, tocá Detener, corregí y seguí."; },()=>ed.stop); }
  catch(e){ console.error(e); toast("No se pudo seguir: "+(e.message||e),5000); }
  ed.run=false; ed.live=null; ctx.persist(); if(!r||!editMode){ ctx.syncUI(); return; }
  ed.msg=r.why==="lost"?"Se perdió en "+fmtS(cutT(it,r.k))+": cambió demasiado o quedó tapado. Tocá la imagen para corregir el recorte en este cuadro y seguí trackeando.":
    r.why==="key"?"Llegó hasta el keyframe que ya estaba.":r.why==="end"?(dir>0?"Llegó al final del tramo.":"Llegó al principio del tramo."):r.why==="none"?"No hay recorte de donde arrancar.":"Detenido. Si se corrió, corregí tocando la imagen y seguí.";
  await edGo(r.k); ctx.syncUI();
}
async function edTrack(dir){
  if(isCut()) return edCutTrack(dir);
  const it=ctx.item(); if(ed.run||!it) return; const T=trackOf(it); env.video.pause();
  const from=edOrigin(it);
  if(from<0||isNaN(T.x[from])){ toast(motionOf(it).tfrom==="cursor"?"En el cursor no hay punto: tocá la imagen para ponerlo.":motionOf(it).tfrom==="sel"&&T.key.includes(1)?"Elegí un keyframe: tocá un rombo en la línea de tiempo.":"Todavía no hay keyframes: tocá la imagen para poner el punto."); return; }
  ed.want=null; while(ed.seeking) await new Promise(r=>setTimeout(r,20));
  edUndoPush(); ed.run=true; ed.stop=false; ed.msg=""; ctx.wake(); edSync(); let r=null;
  try{ ed.k=from; r=await trackRun(it,from,dir,(k,f,pr,lost)=>{ ed.k=k; ed.live=lost?{x:pr[0],y:pr[1],s:f.score}:null; drawEdit(it); $("edTime").textContent=fmtS(T.off+k*T.step); },()=>ed.stop); }
  catch(e){ console.error(e); toast("No se pudo seguir: "+(e.message||e),5000); }
  ed.run=false; ed.live=null; if(!r||!editMode) { ctx.syncUI(); return; }
  const low=r.flat?" El punto tiene poco contraste: probá con un borde o una esquina.":"";
  const gp=r.gaps?" Se perdió "+r.gaps+(r.gaps===1?" vez":" veces")+" y se interpoló.":"";
  ed.msg=r.why==="lost"?"Se perdió en "+fmtS(T.off+r.k*T.step)+". Tocá la imagen donde está ahora y volvé a Trackear; si está tapado, avanzá hasta que reaparezca: el hueco se completa solo."+low
    :r.why==="key"?"Llegó hasta el keyframe que ya estaba."+gp:r.why==="end"?(dir>0?"Llegó al final del tramo.":"Llegó al principio del tramo.")+gp
    :r.why==="tail"?"Desde "+fmtS(T.off+r.k*T.step)+" no lo volvió a encontrar."+gp+(isNaN(T.x[r.k])?" Poné un keyframe más "+(dir>0?"adelante":"atrás")+" y el hueco se interpola.":" Ahí quedó el trackeo que ya tenías.")+low:"Detenido. Si se corrió, volvé atrás, corregí el punto y seguí.";
  await edGo(r.k); ctx.syncUI();
}
$("edFwd").addEventListener("click",()=>edTrack(1)); $("edBack").addEventListener("click",()=>edTrack(-1));
$("edStop").addEventListener("click",()=>{ ed.stop=true; });
function edCut(dir){
  const it=ctx.item(); if(ed.run) return;
  if(isCut()){ if(ed.busy) return; edUndoPush(); cutAway(it,ed.k,dir); ed.msg=dir>0?"Borrado el recorte desde acá en adelante.":"Borrado el recorte desde el principio hasta acá."; ctx.persist(); }
  else if(editMode==="track"){ const T=trackOf(it); edUndoPush(); for(let k=ed.k;dir>0?k<T.n:k>=0;k+=dir){ T.x[k]=T.y[k]=NaN; T.s[k]=0; T.key[k]=0; } T.rev++; ed.msg=dir>0?"Borrado desde acá en adelante. Poné el punto y seguí.":"Borrado desde el principio hasta acá."; }
  else { const o=objsOf(it), s=o.subs.find(q=>q.id===ed.active); if(!s){ toast("Primero tocá uno de los elegidos."); return; } edUndoPush(); const t=ed.k*o.step+SEEK;
    if(dir>0) s.to=t-o.step/2; else s.from=t+o.step/2; if(s.to<=s.from||s.t>s.to||s.t<s.from){ // el cuadro donde se tocó quedó del lado cortado: se reubica en lo que queda
      const ks=[...linksOf(o).get(s.id).entries()].filter(([k])=>k*o.step+SEEK>=s.from&&k*o.step+SEEK<=s.to).sort((a,b)=>dir>0?b[0]-a[0]:a[0]-b[0])[0];
      if(ks){ s.t=ks[0]*o.step+SEEK; s.b=ks[1]; } else o.subs=o.subs.filter(q=>q!==s); }
    o.rev++; ed.active=null; ed.msg="Cortado. Si el objeto correcto está en la imagen, tocalo para sumarlo."; }
  dirty=true; ctx.syncUI();
}
$("edCutF").addEventListener("click",()=>edCut(1)); $("edCutB").addEventListener("click",()=>edCut(-1));
$("edZoom").addEventListener("click",()=>{ ed.zoom=ed.zoom>=4?1:ed.zoom*2; if(isCut()){ const it=ctx.item(), p=(cutOf(it).keys.get(ed.k)||[]).slice(-1)[0]; ed.focus=p?{x:p.x,y:p.y}:null; } dirty=true; edSync(); });
// rueda del mouse: zoom del editor (en el recorte, alrededor del cursor)
$("stage").addEventListener("wheel",e=>{
  if(!editMode||editMode==="objs"||ed.run||ed.drag) return; e.preventDefault(); const it=ctx.item(); if(!it) return;
  const z=e.deltaY<0?Math.min(8,ed.zoom*2):Math.max(1,ed.zoom/2); if(z===ed.zoom) return;
  if(isCut()){ const V=edView(it), o=edXY(e), fx=o.x/edv.width, fy=o.y/edv.height, px=V.cx-V.sw/2+fx*V.sw, py=V.cy-V.sh/2+fy*V.sh, sw=it.w/z, sh=it.h/z;
    ed.focus=z===1?null:{x:px-(fx-0.5)*sw,y:py-(fy-0.5)*sh}; }
  ed.zoom=z; dirty=true; edSync();
},{passive:false});
$("edDrop").addEventListener("click",()=>{ const o=objsOf(ctx.item()); if(ed.run||ed.active==null) return; edUndoPush(); o.subs=o.subs.filter(s=>s.id!==ed.active); o.rev++; ed.active=null; dirty=true; ctx.syncUI(); });
$("edScan").addEventListener("click",async()=>{
  const it=ctx.item(); if(ed.run) return; env.video.pause(); while(ed.det||ed.seeking) await new Promise(r=>setTimeout(r,30));
  if(ML.model("seg").state!=="ready"||editMode!=="objs") return; if(!scanLeft(it)){ toast("Ya está todo detectado: recorré la línea de tiempo para revisarlo."); return; }
  const back=ed.k; ed.run=true; ed.stop=false; ctx.wake(); edSync(); let ok=false;
  try{ ok=await scanObjs(it,(k,f,i,n)=>{ ed.k=k; drawEdit(it); ed.msg="Detectando "+i+" de "+n+"…"; $("edNote").textContent=ed.msg; $("edTime").textContent=fmtS(edT(it,k)); },()=>ed.stop); }
  catch(e){ console.error(e); toast("No se pudo detectar: "+(e.message||e),5000); }
  ed.run=false; ed.msg=ok?"Listo. Recorré la línea de tiempo: lo pintado es lo que se va a clonar.":"Detenido: lo que ya se detectó queda guardado."; if(editMode){ await edGo(back); ctx.syncUI(); }
});
function edSync(){
  if(!editMode||!ctx.item()) return; const it=ctx.item(), tr=editMode==="track", run=ed.run;
  if(isCut()) return cutSync(it);
  $("edCutBox").hidden=true; for(const id of ["edPrev","edNext","edPlay","edBadBtn"]) $(id).disabled=false;
  $("edTitle").textContent=tr?"Punto":"Qué se clona"; $("edTrackBox").hidden=!tr; $("edObjsBox").hidden=tr; $("edTime").textContent=fmtS(edT(it,ed.k)); $("edPlay").textContent=env.video.paused?"▶":"❚❚";
  $("edUndo").disabled=run||!ed.undo.length; $("edStop").hidden=!run; $("edFwd").hidden=$("edBack").hidden=run||!tr; $("edScan").hidden=run||tr||!scanLeft(it); $("edZoom").hidden=$("edKeyP").hidden=$("edKeyN").hidden=!tr||run; $("edFromRow").hidden=!tr; $("edKeyX").hidden=!tr||run||!trackOf(it).key[ed.k]; $("edZoom").textContent="Zoom "+ed.zoom+"×";
  const act=!tr&&ed.active!=null; $("edCutB").hidden=$("edCutF").hidden=run||(!tr&&!act); $("edDrop").hidden=run||!act;
  let s=ed.msg||(run&&tr?"Siguiendo… Si ves que se corre, tocá Detener, corregí y seguí.":"");
  if(!s&&tr){ const T=trackOf(it), p=edPoint(it); s=p.none?"Tocá la imagen sobre lo que querés seguir. Conviene algo con contraste: un borde, una esquina, un cartel.":"Trackeado "+Math.round(trackCover(it)*100)+"% del tramo. "+(p.ok?"Arrastrá el punto para agregar un keyframe acá.":p.mid?"Acá está interpolado: arrastrá el punto si querés corregirlo.":"Acá no hay punto: tocá la imagen para ponerlo."); }
  if(!s&&!tr){ const o=objsOf(it), {R,dets}=edDets(it), n=R||dets.length?chooseDets(it,dets,gridT(it,ed.k,o.step)).length:0, left=scanLeft(it);
    s=act?"Elegido: "+ML.COCO[(o.subs.find(q=>q.id===ed.active)||{cls:0}).cls]+". Podés quitarlo, o cortarlo si desde acá (o hasta acá) agarra otra cosa."
      :!R&&!dets.length?(ed.det?"Detectando…":"Sin objetos detectados en este cuadro.")
      :"En este cuadro: "+dets.length+" detectados, "+n+" se clonan. Tocá un objeto para sumarlo o elegirlo."+(left?" Falta detectar parte del video.":""); }
  $("edNote").textContent=s;
}
// interfaz del recorte (comparte línea de tiempo, transporte y botones con el punto)
function cutSync(it){
  const run=ed.run, v=isVid(it), c=cutOf(it), m=c.fr.get(ed.k);
  $("edTitle").textContent="Recorte"; $("edTrackBox").hidden=true; $("edObjsBox").hidden=true; $("edCutBox").hidden=false; $("edFromRow").hidden=true;
  $("edTime").textContent=v?fmtS(cutT(it,ed.k)):"Foto"; $("edPlay").textContent=env.video.paused?"▶":"❚❚";
  for(const id of ["edPrev","edNext","edPlay","edBadBtn"]) $(id).disabled=!v||run;
  $("edUndo").disabled=run||!!ed.busy||!ed.undo.length; $("edStop").hidden=!run; $("edFwd").hidden=$("edBack").hidden=run||!v; $("edScan").hidden=true; $("edDrop").hidden=true;
  $("edZoom").hidden=run; $("edZoom").textContent="Zoom "+ed.zoom+"×"; $("edKeyP").hidden=$("edKeyN").hidden=!v||run; $("edKeyX").hidden=run||!c.keys.has(ed.k); $("edCutB").hidden=$("edCutF").hidden=run||!v;
  for(const b of $("edSign").children) b.setAttribute("aria-pressed",String(+b.dataset.v===ed.sign));
  $("edCutStepRow").hidden=!v; for(const b of $("edCutStep").children) b.setAttribute("aria-pressed",String(Math.abs(+b.dataset.v-c.step)<1e-4));
  let s=ed.msg||(run?"Siguiendo…":"");
  if(!s) s=ed.busy?"Recortando…":!c.fr.size?"Tocá lo que querés recortar. Con Restar, tocá lo que sobra. Tocar un punto lo quita.":
    m?(c.keys.has(ed.k)?"Keyframe: sumá o restá puntos para afinarlo."+(v?" Después, Trackear lleva el recorte por el video.":""):"Seguido automáticamente ("+Math.round(Math.min(1,m.iou)*100)+"%). Si está mal, tocá para corregirlo: queda como keyframe.")+(v?" Recortado "+Math.round(cutCover(it)*100)+"% del tramo.":""):
    "Acá no hay recorte: tocá la imagen o trackeá desde un keyframe.";
  $("edNote").textContent=s;
}
$("edSign").addEventListener("click",e=>{ const b=e.target.closest("button"); if(!b) return; ed.sign=+b.dataset.v; edSync(); });
$("edCutStep").addEventListener("click",e=>{ const b=e.target.closest("button"), it=ctx.item(); if(!b||ed.run||ed.busy||!it) return; const c=cutOf(it), s=+b.dataset.v; if(Math.abs(s-c.step)<1e-4) return;
  if(c.fr.size&&!confirm("Cambiar cada cuánto se recorta borra el recorte de este video. ¿Seguir?")) return; edUndoPush(); setCutStep(it,s); ed.msg=""; ctx.persist(); edGo(cutK(it,env.video.currentTime)); });
$("edCutClear").addEventListener("click",()=>{ const it=ctx.item(); if(ed.run||ed.busy||!it) return; edUndoPush(); const c=cutOf(it); c.keys=new Map(); c.fr=new Map(); c.low=new Map(); c.rev++; ed.msg="Recorte borrado."; dirty=true; ctx.persist(); ctx.syncUI(); });
for(const [v,l] of CUT_STEPS){ const b=document.createElement("button"); b.className="chip"; b.dataset.v=v; b.textContent=l; $("edCutStep").appendChild(b); }
function editLoop(it){
  if(isCut()&&!isVid(it)){ if(dirty){ dirty=false; drawEdit(it); } return; }
  if(ed.run) return; if(!env.video.paused||env.video.seeking) dirty=true;
  if(!env.video.paused){ if(env.video.currentTime>=it.trim[1]-0.02) env.video.currentTime=it.trim[0]; const [a,b]=edRange(it), k=clamp(edK(it,env.video.currentTime),a,b); if(k!==ed.k){ ed.k=k; $("edTime").textContent=fmtS(env.video.currentTime); } }
  if(env.video.playbackRate!==1) env.video.playbackRate=1;
  if(!dirty||env.video.readyState<2) return; dirty=false;
  if(editMode==="objs"&&env.video.paused&&!ed.det&&!ed.seeking&&ed.cur&&ed.cur.key!==objsOf(it).key) edDetect(); // cambió la confianza o la resolución
  const [a,b]=edRange(it); ed.k=clamp(ed.k,a,b); drawEdit(it);
}


export { openEdit, closeEdit, edDown, edMove, edUp, edSync, editLoop, edGo };
export const isRunning = () => ed.run;
// cambiar "qué cuadros trackear" con el editor abierto: se remuestrea y se vuelve al mismo instante
export function regrid(fn) {
  const it = ctx.item(); if (editMode !== "track" || !it) { fn(); return; }
  const t = edT(it, ed.k), tk = ed.key >= 0 ? edT(it, ed.key) : -1; edUndoPush(); fn(); ed.key = tk < 0 ? -1 : edK(it, tk); edGo(edK(it, t));
}
