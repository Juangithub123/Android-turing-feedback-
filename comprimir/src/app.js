import {
  Input, Output, Conversion, BlobSource, BufferTarget, ALL_FORMATS,
  Mp4OutputFormat, WebMOutputFormat, Mp3OutputFormat, OggOutputFormat, WavOutputFormat,
  Quality, canEncodeVideo, canEncodeAudio,
} from 'mediabunny';

// ---------- Presets ----------
const PRESETS = {
  video: [
    { id: 'wa', name: 'WhatsApp / mensajes', desc: 'MP4 · 720p · 30 fps · ~1,5 Mbps', short: 720, fps: 30, vbr: 1.5e6, abr: 96e3 },
    { id: 'ig', name: 'Instagram / Reels', desc: 'MP4 · 1080p · 30 fps · ~5 Mbps', short: 1080, fps: 30, vbr: 5e6, abr: 128e3 },
    { id: 'web', name: 'Web liviano', desc: 'MP4 · 480p · ~0,8 Mbps', short: 480, fps: 30, vbr: 8e5, abr: 64e3 },
    { id: 'min', name: 'Mínimo / email', desc: 'MP4 · 360p · 24 fps · audio mono', short: 360, fps: 24, vbr: 3.5e5, abr: 48e3, ch: 1 },
    { id: 'arch', name: 'Archivo (calidad)', desc: 'MP4 · 1080p · ~8 Mbps', short: 1080, vbr: 8e6, abr: 192e3 },
    { id: 'vj', name: 'VJ / loop', desc: 'MP4 · 720p · sin audio · keyframe c/0,5 s (scrub fluido)', short: 720, fps: 30, vbr: 6e6, noAudio: true, kfi: 0.5 },
    { id: 'webm', name: 'WebM VP9', desc: 'WebM · 720p · para web', container: 'webm', short: 720, vbr: 1.2e6, abr: 96e3 },
    { id: 'custom', name: 'Personalizado', desc: 'Elegís lado corto y bitrate', custom: true },
  ],
  image: [
    { id: 'wa', name: 'WhatsApp / compartir', desc: 'JPEG · 1600 px · calidad 82', max: 1600, type: 'image/jpeg', q: 0.82 },
    { id: 'ig', name: 'Instagram', desc: 'JPEG · 1080 px de ancho · calidad 90', maxW: 1080, type: 'image/jpeg', q: 0.9 },
    { id: 'web', name: 'Web', desc: 'WebP · 1280 px · calidad 75', max: 1280, type: 'image/webp', q: 0.75 },
    { id: 'min', name: 'Máxima compresión', desc: 'WebP · 1024 px · calidad 60', max: 1024, type: 'image/webp', q: 0.6 },
    { id: 'thumb', name: 'Miniatura', desc: 'WebP · 400 px', max: 400, type: 'image/webp', q: 0.7 },
    { id: 'full', name: 'Tamaño original', desc: 'JPEG · misma resolución · calidad 85', max: 0, type: 'image/jpeg', q: 0.85 },
    { id: 'png', name: 'Sin pérdida (PNG)', desc: 'PNG · para editar', max: 0, type: 'image/png' },
    { id: 'custom', name: 'Personalizado', desc: 'Elegís tamaño, formato y calidad', custom: true },
  ],
  audio: [
    { id: 'mp3', name: 'MP3 128k', desc: 'Universal · estéreo', container: 'mp3', abr: 128e3 },
    { id: 'mp3hq', name: 'MP3 320k', desc: 'Máxima calidad MP3', container: 'mp3', abr: 320e3 },
    { id: 'voz', name: 'Nota de voz', desc: 'Opus · mono · 32k (.ogg)', container: 'ogg', abr: 32e3, ch: 1 },
    { id: 'm4a', name: 'AAC 128k', desc: '.m4a · celulares y Apple', container: 'm4a', abr: 128e3 },
    { id: 'wav', name: 'WAV para editar', desc: '16 bit · 48 kHz · sin compresión', container: 'wav', sr: 48000 },
    { id: 'custom', name: 'Personalizado', desc: 'Elegís formato y bitrate', custom: true },
  ],
};

// ---------- State ----------
const $ = (s) => document.querySelector(s);
let mode = 'video';
let preset = { video: 'wa', image: 'wa', audio: 'mp3' };
let queue = []; // {file, id, status, out, el}
let running = false;
let current = null; // active Conversion
let mp3Ready = null;
let nextId = 1;

// ---------- UI ----------
const tabs = document.querySelectorAll('.tab');
tabs.forEach((t) => t.addEventListener('click', () => setMode(t.dataset.mode)));

function setMode(m) {
  mode = m;
  tabs.forEach((t) => t.classList.toggle('on', t.dataset.mode === m));
  $('#pick').accept = m === 'image' ? 'image/*' : m === 'video' ? 'video/*' : 'audio/*,video/*';
  $('#pickLabel').textContent = m === 'image' ? 'Elegir fotos' : m === 'video' ? 'Elegir videos' : 'Elegir audios (o videos)';
  renderPresets();
}

function renderPresets() {
  const box = $('#presets');
  box.innerHTML = '';
  for (const p of PRESETS[mode]) {
    const b = document.createElement('button');
    b.className = 'preset' + (preset[mode] === p.id ? ' on' : '');
    b.innerHTML = `<b>${p.name}</b><span>${p.desc}</span>`;
    b.onclick = () => { preset[mode] = p.id; renderPresets(); };
    box.appendChild(b);
  }
  document.querySelectorAll('.custom').forEach((c) => c.hidden = true);
  if (preset[mode] === 'custom') $('#custom-' + mode).hidden = false;
}

$('#pick').addEventListener('change', (e) => { addFiles([...e.target.files]); e.target.value = ''; });

function kindOf(f) {
  if (f.type.startsWith('image/')) return 'image';
  if (f.type.startsWith('video/')) return 'video';
  if (f.type.startsWith('audio/')) return 'audio';
  return /\.(jpe?g|png|webp|gif|bmp)$/i.test(f.name) ? 'image' : /\.(mp3|wav|ogg|opus|m4a|aac|flac)$/i.test(f.name) ? 'audio' : 'video';
}

function addFiles(files) {
  if (!files.length) return;
  // Si llegan archivos de otro tipo que la pestaña actual, cambiar de pestaña
  const k = kindOf(files[0]);
  if (!(mode === 'audio' && k === 'video') && k !== mode) setMode(k);
  for (const f of files) {
    const item = { file: f, id: nextId++, status: 'pendiente', mode, preset: currentPreset() };
    item.el = document.createElement('div');
    item.el.className = 'item';
    $('#list').prepend(item.el);
    queue.push(item);
    drawItem(item);
  }
  $('#go').disabled = false;
  updateGo();
}

function currentPreset() {
  const p = { ...PRESETS[mode].find((x) => x.id === preset[mode]) };
  if (!p.custom) return p;
  if (mode === 'video') {
    return { ...p, name: 'Personalizado', short: +$('#cvShort').value, vbr: +$('#cvBr').value * 1e6, fps: +$('#cvFps').value || undefined, abr: $('#cvAudio').value === 'no' ? 0 : +$('#cvAudio').value * 1e3, noAudio: $('#cvAudio').value === 'no', container: $('#cvCont').value };
  }
  if (mode === 'image') {
    return { ...p, name: 'Personalizado', max: +$('#ciMax').value, type: $('#ciType').value, q: +$('#ciQ').value / 100 };
  }
  return { ...p, name: 'Personalizado', container: $('#caCont').value, abr: +$('#caBr').value * 1e3, ch: +$('#caCh').value || undefined };
}
['#ciQ', '#cvBr', '#caBr'].forEach((s) => $(s).addEventListener('input', (e) => $(s + 'V').textContent = e.target.value));

const fmt = (n) => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(0) + ' KB' : (n / 1048576).toFixed(1) + ' MB';

function drawItem(it) {
  const pct = it.progress != null ? Math.round(it.progress * 100) : null;
  let right = '';
  if (it.status === 'listo') {
    const saved = Math.round((1 - it.out.size / it.file.size) * 100);
    right = `<div class="res">${fmt(it.file.size)} → <b>${fmt(it.out.size)}</b> <em class="${saved >= 0 ? 'ok' : 'bad'}">${saved >= 0 ? '−' + saved : '+' + -saved}%</em></div>
      <div class="acts"><button data-a="share">Compartir</button><button data-a="dl">Guardar</button></div>`;
  } else if (it.status === 'error') {
    right = `<div class="err">${it.err}</div>`;
  } else {
    right = `<div class="bar"><i style="width:${pct || 0}%"></i></div><small>${it.status}${pct != null ? ' · ' + pct + '%' : ''}</small>`;
  }
  it.el.innerHTML = `<div class="name">${escapeHtml(it.file.name)}</div><div class="meta">${it.preset.name} · ${fmt(it.file.size)}</div>${right}`;
  it.el.querySelectorAll('button').forEach((b) => b.onclick = () => b.dataset.a === 'share' ? share(it) : download(it));
}
const escapeHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function updateGo() {
  const pending = queue.filter((q) => q.status === 'pendiente').length;
  $('#go').textContent = running ? 'Cancelar' : pending ? `Comprimir (${pending})` : 'Comprimir';
  $('#go').disabled = !running && !pending;
  $('#go').classList.toggle('stop', running);
}

$('#go').addEventListener('click', () => running ? cancelAll() : runQueue());
$('#clear').addEventListener('click', () => {
  queue = queue.filter((q) => { if (q.status === 'pendiente' || q.status === 'listo' || q.status === 'error') { if (!running || q.status !== 'pendiente') { q.el.remove(); return false; } } return true; });
  $('#shareAll').hidden = !queue.some((q) => q.status === 'listo');
  updateGo();
});

// ---------- Download / share ----------
function download(it) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(it.out);
  a.download = it.out.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
async function share(it) {
  const data = { files: [it.out] };
  if (navigator.canShare && navigator.canShare(data)) {
    try { await navigator.share(data); } catch (e) { /* cancelado */ }
  } else download(it);
}
$('#shareAll').addEventListener('click', async () => {
  const files = queue.filter((q) => q.status === 'listo').map((q) => q.out);
  if (!files.length) return;
  if (navigator.canShare && navigator.canShare({ files })) { try { await navigator.share({ files }); } catch (e) {} }
  else queue.filter((q) => q.status === 'listo').forEach(download);
});

// ---------- Queue ----------
let cancelled = false;
async function runQueue() {
  running = true; cancelled = false; updateGo();
  await keepAlive.start();
  await wakeLock.request();
  const todo = queue.filter((q) => q.status === 'pendiente');
  let i = 0;
  for (const it of todo) {
    if (cancelled) break;
    i++;
    it.status = 'procesando'; it.progress = 0; drawItem(it);
    keepAlive.label(`${i}/${todo.length} · ${it.file.name}`);
    try {
      const t0 = performance.now();
      it.out = it.mode === 'image' ? await doImage(it) : await doMedia(it);
      it.secs = (performance.now() - t0) / 1000;
      it.status = 'listo';
    } catch (e) {
      if (cancelled) { it.status = 'pendiente'; it.progress = null; }
      else { it.status = 'error'; it.err = (e && e.message) || String(e); console.error(e); }
    }
    drawItem(it);
  }
  running = false; current = null;
  keepAlive.stop(); wakeLock.release();
  updateGo();
  const done = todo.filter((t) => t.status === 'listo').length;
  $('#shareAll').hidden = !queue.some((q) => q.status === 'listo');
  if (!cancelled) notify(`Listo: ${done} de ${todo.length} archivos comprimidos`);
}
function cancelAll() { cancelled = true; if (current) current.cancel().catch(() => {}); }

// ---------- Images ----------
async function doImage(it) {
  const p = it.preset;
  const bmp = await createImageBitmap(it.file, { imageOrientation: 'from-image' });
  let w = bmp.width, h = bmp.height;
  let s = 1;
  if (p.maxW) s = Math.min(1, p.maxW / w);
  else if (p.max) s = Math.min(1, p.max / Math.max(w, h));
  w = Math.max(1, Math.round(w * s)); h = Math.max(1, Math.round(h * s));
  const c = new OffscreenCanvas(w, h);
  const ctx = c.getContext('2d');
  if (p.type === 'image/jpeg') { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); }
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  it.progress = 0.7; drawItem(it);
  let blob = await c.convertToBlob({ type: p.type, quality: p.q });
  if (blob.type !== p.type) blob = await c.convertToBlob({ type: 'image/jpeg', quality: p.q }); // sin soporte WebP → JPEG
  const ext = { 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/png': 'png' }[blob.type] || 'jpg';
  return new File([blob], outName(it.file.name, p, ext), { type: blob.type });
}

// ---------- Video / audio ----------
const even = (n) => Math.max(2, Math.round(n / 2) * 2);

async function doMedia(it) {
  const p = it.preset;
  const audioOnly = it.mode === 'audio';
  let format, ext, mime;
  if (audioOnly) {
    if (p.container === 'mp3') { await loadMp3(); format = new Mp3OutputFormat(); ext = 'mp3'; mime = 'audio/mpeg'; }
    else if (p.container === 'ogg') { format = new OggOutputFormat(); ext = 'ogg'; mime = 'audio/ogg'; }
    else if (p.container === 'wav') { format = new WavOutputFormat(); ext = 'wav'; mime = 'audio/wav'; }
    else { format = new Mp4OutputFormat({ fastStart: 'in-memory' }); ext = 'm4a'; mime = 'audio/mp4'; }
  } else if (p.container === 'webm') { format = new WebMOutputFormat(); ext = 'webm'; mime = 'video/webm'; }
  else { format = new Mp4OutputFormat({ fastStart: 'in-memory' }); ext = 'mp4'; mime = 'video/mp4'; }

  const input = new Input({ source: new BlobSource(it.file), formats: ALL_FORMATS });
  const target = new BufferTarget();
  const output = new Output({ format, target });

  // Audio codec
  let acodec;
  if (audioOnly) {
    acodec = { mp3: 'mp3', ogg: 'opus', wav: 'pcm-s16', m4a: 'aac' }[p.container];
    if (acodec === 'aac' && !(await canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: 48000, bitrate: p.abr }))) {
      throw new Error('Este teléfono no codifica AAC. Probá MP3 u Opus.');
    }
  } else if (!p.noAudio) {
    const cands = ext === 'webm' ? ['opus'] : ['aac', 'opus'];
    for (const c of cands) if (await canEncodeAudio(c, { numberOfChannels: p.ch || 2, sampleRate: 48000, bitrate: p.abr })) { acodec = c; break; }
  }

  const conv = await Conversion.init({
    input, output,
    video: audioOnly ? { discard: true } : async (track) => {
      let w = track.displayWidth, h = track.displayHeight;
      const short = Math.min(w, h);
      const s = p.short && short > p.short ? p.short / short : 1;
      w = even(w * s); h = even(h * s);
      const cands = ext === 'webm' ? ['vp9', 'vp8'] : ['avc', 'hevc', 'vp9'];
      let vcodec;
      for (const c of cands) if (await canEncodeVideo(c, { width: w, height: h, bitrate: p.vbr })) { vcodec = c; break; }
      if (!vcodec) throw new Error('No hay codificador de video disponible para ' + w + '×' + h);
      const o = { width: w, height: h, fit: 'contain', codec: vcodec, quality: new Quality({ bitrate: p.vbr }), forceTranscode: true };
      if (p.fps) {
        // no subir fps: sólo limitar
        try { const st = await track.computePacketStats(60); if (st.averagePacketRate && st.averagePacketRate > p.fps + 1) o.frameRate = p.fps; } catch (e) { o.frameRate = p.fps; }
      }
      if (p.kfi) o.keyFrameInterval = p.kfi;
      return o;
    },
    audio: (p.noAudio || (!audioOnly && !acodec)) ? { discard: true } : {
      codec: acodec,
      ...(acodec !== 'pcm-s16' ? { quality: new Quality({ bitrate: p.abr }) } : {}),
      ...(p.ch ? { numberOfChannels: p.ch } : {}),
      ...(p.sr ? { sampleRate: p.sr } : acodec === 'opus' ? { sampleRate: 48000 } : {}),
      forceTranscode: true,
    },
  });
  if (!conv.isValid) {
    const why = conv.discardedTracks.map((d) => `${d.track.type}: ${d.reason}`).join(', ');
    throw new Error('No se puede convertir (' + why + ')');
  }
  current = conv;
  let last = 0;
  conv.onProgress = (pr) => {
    it.progress = pr;
    const now = performance.now();
    if (now - last > 250) { last = now; drawItem(it); keepAlive.progress(pr); }
  };
  await conv.execute();
  current = null;
  return new File([target.buffer], outName(it.file.name, p, ext), { type: mime });
}

function outName(name, p, ext) {
  const base = name.replace(/\.[^.]+$/, '');
  return `${base}_${p.id}.${ext}`;
}

async function loadMp3() {
  if (!mp3Ready) mp3Ready = import('./mp3.js').then((m) => m.registerMp3Encoder());
  return mp3Ready;
}

// ---------- Segundo plano ----------
// Chrome Android congela pestañas en segundo plano, pero no las que reproducen audio.
// Reproducimos un loop casi silencioso mientras hay trabajo, con controles en la notificación de medios.
const keepAlive = (() => {
  let audio = null;
  function silentWav() {
    const sr = 8000, n = sr; const b = new ArrayBuffer(44 + n * 2); const v = new DataView(b);
    const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
    w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, sr, true);
    v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, (i % 2 ? 1 : -1), true); // ruido ínfimo, inaudible
    return URL.createObjectURL(new Blob([b], { type: 'audio/wav' }));
  }
  let lbl = '';
  return {
    async start() {
      if (!$('#bg').checked) return;
      if (!audio) { audio = new Audio(silentWav()); audio.loop = true; audio.volume = 0.01; }
      try { await audio.play(); } catch (e) { console.warn('keepalive', e); }
      if ('mediaSession' in navigator) {
        navigator.mediaSession.metadata = new MediaMetadata({ title: 'Comprimiendo…', artist: 'Compresor', artwork: [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' }] });
        navigator.mediaSession.setActionHandler('pause', () => cancelAll());
      }
    },
    label(t) { lbl = t; this.progress(0); },
    progress(p) {
      if (audio && 'mediaSession' in navigator && navigator.mediaSession.metadata) {
        navigator.mediaSession.metadata.title = `Comprimiendo ${Math.round(p * 100)}%`;
        navigator.mediaSession.metadata.artist = lbl;
      }
      document.title = running ? `${Math.round(p * 100)}% · Compresor` : 'Compresor';
    },
    stop() { if (audio) audio.pause(); document.title = 'Compresor'; if ('mediaSession' in navigator) navigator.mediaSession.metadata = null; },
  };
})();

const wakeLock = (() => {
  let lock = null;
  document.addEventListener('visibilitychange', async () => { if (running && document.visibilityState === 'visible' && $('#awake').checked) try { lock = await navigator.wakeLock.request('screen'); } catch (e) {} });
  return {
    async request() { if ($('#awake').checked && 'wakeLock' in navigator) try { lock = await navigator.wakeLock.request('screen'); } catch (e) {} },
    release() { if (lock) lock.release().catch(() => {}); lock = null; },
  };
})();

$('#bg').addEventListener('change', async (e) => {
  if (e.target.checked && 'Notification' in window && Notification.permission === 'default') await Notification.requestPermission();
});
async function notify(msg) {
  if (!document.hidden || !('Notification' in window) || Notification.permission !== 'granted') return;
  try { const reg = await navigator.serviceWorker.ready; reg.showNotification('Compresor', { body: msg, icon: 'icon-192.png', tag: 'compresor' }); } catch (e) {}
}

// ---------- Recibir archivos compartidos desde la galería ----------
async function loadShared() {
  if (!location.search.includes('shared')) return;
  const cache = await caches.open('shared-files');
  const keys = await cache.keys();
  const files = [];
  for (const k of keys) {
    const r = await cache.match(k);
    const blob = await r.blob();
    files.push(new File([blob], decodeURIComponent(r.headers.get('x-name') || 'archivo'), { type: blob.type }));
    await cache.delete(k);
  }
  history.replaceState(null, '', location.pathname);
  addFiles(files);
}

// ---------- Init ----------
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
$('#noWC').hidden = 'VideoEncoder' in window;
setMode('video');
loadShared();
