'use strict';
/* PhotoBooth · Sara Sofía XV
   Cabina desatendida: PWA offline, cámara frontal, montaje vertical 4x6
   con el template nuevo: las fotos se toman en 4:3 apaisado y se
   recortan a los dos huecos del template; el arte del template
   (medallón, flores, marco, texto) va encima como PNG transparente.
   Guardado e impresión vía Apple Shortcuts (el montaje viaja por el
   portapapeles: el Shortcut lo guarda en Fotos y/o lo imprime).
   Regla de oro: NINGÚN camino descarta la foto — los tres botones guardan.
   Modo invitado (?guest=1): el invitado abre la cabina en su propio
   teléfono desde un QR; no hay Shortcuts ni impresión — el montaje se
   guarda con Compartir o con descarga directa. Necesita internet en su
   teléfono, porque la página se sirve desde git.inriris.com. El flujo
   invitado es tipo selfie: sin pantalla de preview ni cuenta regresiva,
   directo a la cámara con un obturador abajo y la página dice si es la
   foto 1 o la 2. El botón "Enviar a Sara por WhatsApp" copia el montaje
   al portapapeles y abre el chat con el número ya puesto (wa.me); el
   invitado pega la foto en el chat y toca HD arriba para alta calidad
   (la descarga no sirve: en iOS va a Archivos, no al carrete). */

const $ = (s) => document.querySelector(s);
const PARAMS = new URLSearchParams(location.search);
// Modo selfie (?selfie); ?guest=1 queda como alias por el QR del letrero.
const GUEST = PARAMS.has('selfie') || PARAMS.get('guest') === '1';

const DEFAULTS = {
  event: { name: 'Sara Sofía', subtitle: 'Mis Quince Años', date: '1 de mayo de 2027', monogram: 'XV' },
  palette: { deep: '#465A43', sage: '#808867', blush: '#DACDAC', gold: '#A08E6A', ink: '#2E332E', paper: '#FBF7F1', rose: '#D1968C', peach: '#EFD9C9' },
  audio: {
    ambient: 'assets/audio/01-ambiente.mp3', ambientIntervalSeconds: 30,
    intro: 'assets/audio/02-intro.mp3', countdown: 'assets/audio/03-countdown.mp3',
    transition: 'assets/audio/04-transicion.mp3', final: 'assets/audio/05-final.mp3',
    gain: { ambient: 1.46, countdown: 1.6, final: 1.84, intro: 1, transition: 1.58 }
  },
  camera: { facingMode: 'user', width: 1920, height: 1080 },
  guest: { whatsappNumber: '17879221276', cloudName: 'p5gbisfr', uploadPreset: 'photobooth-selfie' },
  print: {
    width: 2400, height: 3733, renderWidth: 2400,
    captureWidth: 1440, captureHeight: 1080, // foto 4:3 apaisada
    overlay: 'assets/template-overlay.webp.b64',
    slots: [ // huecos del template, medidos del borde dorado; el marco
      // superior termina en y=1502 (el hueco anterior, h=1298, se salía
      // del marco y la foto de arriba se veía en el espacio entre fotos)
      { x: 292, y: 262, w: 1808, h: 1240 },
      { x: 292, y: 1562, w: 1808, h: 1194 }
    ]
  },
  shortcuts: { savePrint: 'Imprimir PB', saveOnly: 'Compartir PB' },
  timing: { countdownSeconds: 5.6, poseSeconds: 4, transitionSeconds: 3, autoResetSeconds: 90, returnDelaySeconds: 5, flashWarmupMs: 500 },
  texts: {
    attractTitle: 'Sara Sofía', attractSubtitle: 'Mis Quince Años · 1 de mayo de 2027',
    attractButton: 'Continuar', attractHint: 'Toca el botón y sonríe',
    capturing: 'Mírense en la pantalla…', secondReady: 'Prepárate para la segunda',
    previewWelcome: '¡Bienvenidos a la cabina! Mírense en la pantalla, acomódense y cuando estén listos toquen Toma tus fotos.',
    previewButton: '📸 Toma tus fotos',
    resultTitle: '¡Quedó brutal!',
    resultHint: 'Toca Continuar y elige Imprimir PB o Compartir PB',
    btnContinue: 'Continuar',
    guestAttractHint: 'Modo selfie · tu foto se guarda en tu teléfono y en el álbum de Sara',
    guestResultHint: 'Tu foto ya quedó en el álbum de Sara · guárdala también o envíasela por WhatsApp',
    guestSaveButton: 'Guardar foto',
    guestSaved: '¡Listo!',
    guestPhoto1: 'Foto 1 de 2 — toca el botón para tomarte la foto',
    guestPhoto1Done: 'Foto 2 de 2 — ¡una más!',
    guestWhatsappButton: 'Enviar a Sara por WhatsApp',
    guestWhatsappHint: 'Pega la foto en el chat y toca HD en la parte de arriba para que llegue en alta calidad',
    guestWhatsappMessage: 'Pega aquí la foto del portapapeles y toca HD arriba 📸',
    guestWhatsappMessageFallback: 'Adjunta la foto que descargaste y toca HD arriba 📸'
  }
};

let CFG = DEFAULTS;
let stream = null;
let photo1 = null; // canvas 1440x1080 (4:3)
let photo2 = null;
let compositeBlob = null;
let pendingReturn = false; // esperando el regreso tras abrir un Shortcut (plan B)
let state = 'attract';
let ambientTimer = null;
let audioUnlocked = false;
let wakeLock = null;
let resetTimer = null;

const screens = {
  attract: $('#screen-attract'),
  preview: $('#screen-preview'),
  camera: $('#screen-camera'),
  result: $('#screen-result')
};

function showScreen(name) {
  for (const [key, el] of Object.entries(screens)) el.classList.toggle('active', key === name);
  // Las flores del borde se esconden en el fotomontaje: se tragan el contenido.
  document.body.classList.toggle('on-result', name === 'result');
  state = name;
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function setStatus(t) { $('#camera-status').textContent = t; }

/* ---------- audio: WebAudio, la vía fiable en iOS ----------
   El <audio> de HTML en iOS solo suena dentro de la ventana corta tras
   el toque (por eso el intro sonaba y los demás no: llegan 5-20 s
   después, fuera de esa ventana). En cambio, un AudioContext retomado
   dentro del gesto queda corriendo y sus sonidos suenan cuando sea.
   Los mp3 se decodifican al cargar; si algo falla, cae al <audio>. */
let audioCtx = null;
const audioBuffers = {}; // key -> AudioBuffer decodificado
const audioCache = {};   // fallback: un <audio> por url
const activeSources = new Set(); // fuentes sonando: guardadas para que iOS no las descarte

function getAudioContext() {
  if (audioCtx) return audioCtx;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  audioCtx = new AC();
  return audioCtx;
}

function getAudio(url) {
  if (audioCache[url]) return audioCache[url];
  const a = new Audio();
  a.preload = 'auto';
  a.src = url;
  a.volume = 1;
  audioCache[url] = a;
  return a;
}

function preloadAudio() {
  const ctx = getAudioContext();
  for (const key of Object.keys(CFG.audio || {})) {
    const v = CFG.audio[key];
    if (typeof v !== 'string') continue;
    const a = getAudio(v);
    if (a) a.load(); // fallback <audio>, precargado
    if (ctx) {
      fetch(v).then((r) => r.arrayBuffer())
        .then((b) => ctx.decodeAudioData(b))
        .then((buf) => { audioBuffers[key] = buf; })
        .catch(() => {});
    }
  }
}

/* Suena un audio y resuelve cuando termina (nunca rechaza). La ganancia
   por audio está en CFG.audio.gain: los archivos no salieron todos al
   mismo nivel y así quedan parejos sin recortar. */
function playAudio(key) {
  const url = (CFG.audio && CFG.audio[key]) || key;
  const gain = (CFG.audio && CFG.audio.gain && CFG.audio.gain[key]) || 1;
  const buf = audioBuffers[key];
  if (buf && audioCtx) {
    try {
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const src = audioCtx.createBufferSource();
      src.buffer = buf;
      const g = audioCtx.createGain();
      g.gain.value = gain;
      src.connect(g);
      g.connect(audioCtx.destination);
      src.start(0);
      activeSources.add(src);
      return new Promise((resolve) => {
        let done = false;
        const finish = () => { if (done) return; done = true; activeSources.delete(src); resolve(); };
        src.onended = finish;
        setTimeout(finish, buf.duration * 1000 + 2000); // seguridad: nunca bloquear el flujo
      });
    } catch (e) { /* cae al fallback */ }
  }
  return new Promise((resolve) => {
    try {
      const a = getAudio(url);
      if (!a) { resolve(); return; }
      a.volume = Math.min(1, gain);
      try { a.currentTime = 0; } catch (e) { /* aún no cargado */ }
      const done = () => { a.removeEventListener('ended', done); resolve(); };
      a.addEventListener('ended', done);
      const p = a.play();
      if (p) p.catch(() => resolve());
      setTimeout(done, 12000); // seguridad
    } catch (e) { resolve(); }
  });
}

function unlockAudio() {
  if (audioUnlocked) return;
  audioUnlocked = true;
  const ctx = getAudioContext();
  if (ctx) {
    try {
      // Blip silencioso dentro del gesto: retoma el contexto y desbloquea el audio.
      if (ctx.state === 'suspended') ctx.resume();
      const buf = ctx.createBuffer(1, 1, 22050);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.start(0);
    } catch (e) { /* el <audio> igual intenta sonar */ }
  }
  startAmbientLoop(); // el primer toque desbloquea el audio en Safari
}

function startAmbientLoop() {
  if (ambientTimer) return;
  const play = () => { if (state === 'attract') playAudio('ambient'); };
  play();
  ambientTimer = setInterval(play, (CFG.audio.ambientIntervalSeconds || 30) * 1000);
}
function stopAmbientLoop() {
  if (ambientTimer) { clearInterval(ambientTimer); ambientTimer = null; }
}

/* ---------- cámara ---------- */
/* El marco del preview se mide con el viewport REAL (visualViewport):
   en iOS, tras volver de Compartir/Imprimir, el vh de CSS puede quedar
   desactualizado y el marco salía más estrecho que la foto: el video se
   veía con zoom out y barras negras a los lados. Se re-mide al mostrar
   la cámara, al volver a la página y al cambiar el tamaño. */
function fitStage() {
  const vv = window.visualViewport;
  const w = vv ? vv.width : window.innerWidth;
  const h = vv ? vv.height : window.innerHeight;
  if (!w || !h) return;
  const px = Math.max(120, Math.floor(Math.min(w * 0.92, h * 0.68)));
  document.documentElement.style.setProperty('--stage-w', px + 'px');
}

/* Al volver de Compartir, Imprimir o de otra app, iOS puede dejar el
   video desincronizado del stream: se vuelve a enganchar el video al
   stream y se reanuda si se pausó. Sin stream (inicio/resultado) no
   hace nada. */
function resyncVideo() {
  if (!stream) return;
  for (const id of ['#video-main', '#video-preview']) {
    const v = $(id);
    if (!v) continue;
    if (v.srcObject !== stream) v.srcObject = stream;
    if (v.paused) v.play().catch(() => {});
  }
}

async function ensureCamera() {
  if (stream) return stream;
  stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      facingMode: CFG.camera.facingMode || 'user',
      width: { ideal: CFG.camera.width || 1280 },
      height: { ideal: CFG.camera.height || 720 }
    }
  });
  for (const id of ['#video-main', '#video-preview']) {
    const v = $(id);
    v.srcObject = stream;
    try { await v.play(); } catch (e) { /* reintento en el siguiente frame */ }
  }
  /* Esperar a que el video tenga dimensiones reales antes de pintarlo:
     si se muestra antes de loadedmetadata, iOS lo pinta con el tamaño
     por defecto y se ve con zoom out y barras negras. */
  const pv = $('#video-preview');
  if (pv && pv.videoWidth === 0) {
    await Promise.race([
      new Promise((res) => pv.addEventListener('loadedmetadata', res, { once: true })),
      sleep(1500)
    ]);
  }
  return stream;
}

function releaseCamera() {
  if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
  for (const id of ['#video-main', '#video-preview']) $(id).srcObject = null;
}

async function requestWakeLock() {
  try {
    if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen');
  } catch (e) { wakeLock = null; }
}
function releaseWakeLock() {
  try { if (wakeLock) wakeLock.release(); } catch (e) {}
  wakeLock = null;
}

/* Flash blanco: se enciende ANTES de capturar y se espera a que la
   cámara se adapte a la luz y enfoque; luego se captura y se apaga.
   Antes se capturaba al mismo instante de encenderlo y en un cuarto
   oscuro la foto salía oscura: la cámara no había visto la luz. */
async function flashWarmup() {
  $('#flash').hidden = false;
  await sleep(CFG.timing.flashWarmupMs || 500);
}
function flashOff() { $('#flash').hidden = true; }

/* Captura un cuadro 4:3 apaisado (1440x1080), con el mismo recorte
   "cover" centrado del preview y espejado, para que la foto impresa
   sea lo que el invitado vio. En la composición se recorta a cada hueco. */
async function captureSlot() {
  await flashWarmup();
  const v = $('#video-main');
  const w = CFG.print.captureWidth || 1440;
  const h = CFG.print.captureHeight || 1080;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  const vw = v.videoWidth, vh = v.videoHeight;
  const scale = Math.max(w / vw, h / vh);
  const sw = w / scale, sh = h / scale;
  const sx = (vw - sw) / 2, sy = (vh - sh) / 2;
  ctx.save();
  ctx.translate(w, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(v, sx, sy, sw, sh, 0, 0, w, h);
  ctx.restore();
  flashOff();
  return c;
}

/* La cuenta regresiva va por temporizador (no por el audio): si Safari
   bloquea el audio, los números y la captura siguen en hora. El audio
   es el mismo para la foto 1 y la 2. */
async function runCountdown() {
  const total = (CFG.timing.countdownSeconds || 5.6) * 1000;
  const labels = ['3', '2', '1', '¡Sonríe!'];
  const cd = $('#countdown');
  playAudio('countdown');
  cd.textContent = '3';
  cd.hidden = false;
  const start = performance.now();
  await new Promise((resolve) => {
    function tick(now) {
      const el = now - start;
      const idx = Math.min(labels.length - 1, Math.floor(el / (total / labels.length)));
      cd.textContent = labels[idx];
      if (el >= total) resolve();
      else requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  });
  cd.hidden = true;
}

/* Pantalla intermedia: preview en vivo para prepararse y posar antes de
   la primera foto. El botón de inicio ahora dice Continuar y trae aquí;
   "Toma tus fotos" arranca la sesión. El ambiente sigue sonando aquí;
   se apaga al arrancar la sesión. */
async function showPreview() {
  clearResetTimer();
  $('#preview-welcome').textContent = CFG.texts.previewWelcome;
  try {
    /* La cámara se abre ANTES de mostrar la pantalla: así el video ya
       tiene dimensiones reales cuando pinta y no sale con zoom out. */
    await ensureCamera();
  } catch (e) {
    showScreen('preview');
    $('#preview-welcome').textContent = 'No pude abrir la cámara. Revisa el permiso y toca de nuevo.';
    await sleep(2500);
    showAttract();
    return;
  }
  showScreen('preview');
  fitStage();
  requestWakeLock();
  armResetTimer();
}

/* ---------- flujo invitado: selfie con obturador ---------- */
/* Sin pantalla de preview ni cuenta regresiva: del inicio va directo a
   la cámara con un obturador abajo. La página dice si es la foto 1 o
   la 2. Cada toque captura una foto; a la segunda sale el resultado. */
async function showGuestCamera() {
  clearResetTimer();
  photo1 = null; photo2 = null;
  try {
    await ensureCamera();
  } catch (e) {
    showScreen('camera');
    setStatus('No pude abrir la cámara. Revisa el permiso y toca de nuevo.');
    await sleep(2500);
    showAttract();
    return;
  }
  showScreen('camera');
  setStatus(CFG.texts.guestPhoto1);
  $('#btn-shutter').hidden = false;
  fitStage();
  requestWakeLock();
  armResetTimer();
}

async function guestShutter() {
  clearResetTimer();
  if (!photo1) {
    photo1 = await captureSlot();
    setStatus(CFG.texts.guestPhoto1Done);
    armResetTimer();
    return;
  }
  if (!photo2) {
    photo2 = await captureSlot();
    $('#btn-shutter').hidden = true;
    showResult();
    playAudio('final');
    armResetTimer();
  }
}

/* ---------- flujo de la sesión ---------- */
async function startSession() {
  clearResetTimer();
  stopAmbientLoop();
  try {
    await ensureCamera();
  } catch (e) {
    showScreen('camera');
    setStatus('No pude abrir la cámara. Revisa el permiso y toca de nuevo.');
    await sleep(2500);
    showAttract();
    return;
  }
  showScreen('camera');
  setStatus(CFG.texts.capturing);
  fitStage();
  requestWakeLock();
  await Promise.all([playAudio('intro'), sleep((CFG.timing.poseSeconds || 4) * 1000)]);
  await runCountdown();
  photo1 = await captureSlot();
  setStatus(CFG.texts.secondReady);
  await Promise.all([playAudio('transition'), sleep((CFG.timing.transitionSeconds || 3) * 1000)]);
  await runCountdown();
  photo2 = await captureSlot();
  showResult();
  playAudio('final');
  armResetTimer();
}

/* Los adornos (medallón, flores) viven como base64 igual que el overlay:
   el push al repo no admite binarios. Devuelve la URL del blob o null. */
async function loadB64Image(url) {
  try {
    const res = await fetch(url);
    const b64 = (await res.text()).trim();
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const blob = new Blob([bytes], { type: 'image/webp' });
    return URL.createObjectURL(blob);
  } catch (e) { return null; }
}

/* Medallón del 15 del template en la pantalla de inicio: reemplaza el
   "XV" de texto. Si no carga, queda el XV. */
async function preloadMedallion() {
  const url = await loadB64Image('assets/medallon-15.webp.b64');
  if (!url) return;
  const img = new Image();
  img.onload = () => {
    const el = $('#attract-medallion');
    el.src = url;
    el.hidden = false;
    $('#attract-monogram').hidden = true;
  };
  img.src = url;
}

/* Flores de borde: una franja arriba y otra abajo, a lo ancho de la
   página (los PNG que mandó Jorge, con el blanco quitado). */
async function preloadFlowers() {
  const [arriba, abajo] = await Promise.all([
    loadB64Image('assets/flores-arriba.webp.b64'),
    loadB64Image('assets/flores-abajo.webp.b64')
  ]);
  if (arriba) $('#flower-top').src = arriba;
  if (abajo) $('#flower-bottom').src = abajo;
}

/* ---------- montaje 4x6 ---------- */
/* Resolución de render: la composición sale a 2400×3733 (el tamaño del
   template; el techo del canvas en iOS es ~16.7 MP y 4096 px de lado).
   A 300 DPI eso es 8"×12.4", suficiente para imprimir 4x6 y 8x10. */
let RENDER = { width: 1800, height: 1200, scale: 1 };

function canvasSizeSupported(w, h) {
  try {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const x = c.getContext('2d');
    if (!x) return false;
    x.fillStyle = '#fff';
    x.fillRect(0, 0, 1, 1);
    return x.getImageData(0, 0, 1, 1).data[0] === 255;
  } catch (e) { return false; }
}

function computeRender() {
  const targetW = CFG.print.renderWidth || 2400;
  const targetH = Math.round(targetW * CFG.print.height / CFG.print.width);
  const ok = canvasSizeSupported(targetW, targetH);
  const W = ok ? targetW : CFG.print.width;
  const H = Math.round(W * CFG.print.height / CFG.print.width);
  RENDER = { width: W, height: H, scale: W / CFG.print.width };
}

/* ---------- montaje vertical 4x6 con el template nuevo ---------- */
/* Fondo blanco, las dos fotos 4:3 recortadas a sus huecos y el arte del
   template (medallón, flores, marco, texto) encima como PNG
   transparente. El overlay se precarga al arrancar; si no cargó, la
   composición sale sin él (las fotos solas, mejor que nada). */
/* El overlay es un WebP transparente de 2400×3733 (calidad 90: el texto
   y el medallón quedan nítidos y pesa 0.6 MB en vez de 4.3 MB del PNG).
   Como el push al repo no admite archivos binarios, vive como texto
   base64 (assets/template-overlay.webp.b64): se descarga, se decodifica
   y se convierte en imagen. */
let overlayImg = null;
async function preloadOverlay() {
  const url = (CFG.print && CFG.print.overlay) || 'assets/template-overlay.webp.b64';
  try {
    const res = await fetch(url);
    const b64 = (await res.text()).trim();
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const blob = new Blob([bytes], { type: 'image/webp' });
    const img = new Image();
    img.onload = () => { overlayImg = img; };
    img.onerror = () => { overlayImg = null; };
    img.src = URL.createObjectURL(blob);
  } catch (e) { overlayImg = null; }
}

/* Recorta la foto 4:3 al aspecto del hueco, centrada. */
function drawCover(x, photo, slot) {
  const pw = photo.width, ph = photo.height;
  const scale = Math.max(slot.w / pw, slot.h / ph);
  const sw = slot.w / scale, sh = slot.h / scale;
  const sx = (pw - sw) / 2, sy = (ph - sh) / 2;
  x.drawImage(photo, sx, sy, sw, sh, slot.x, slot.y, slot.w, slot.h);
}

function compose() {
  const P = CFG.print;
  const W = RENDER.width, H = RENDER.height, s = RENDER.scale;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const x = c.getContext('2d');
  const S = (v) => v * s;
  x.fillStyle = '#fff';
  x.fillRect(0, 0, W, H);
  const slots = P.slots || [];
  if (photo1 && slots[0]) {
    const sl = slots[0];
    drawCover(x, photo1, { x: S(sl.x), y: S(sl.y), w: S(sl.w), h: S(sl.h) });
  }
  if (photo2 && slots[1]) {
    const sl = slots[1];
    drawCover(x, photo2, { x: S(sl.x), y: S(sl.y), w: S(sl.w), h: S(sl.h) });
  }
  if (overlayImg) x.drawImage(overlayImg, 0, 0, W, H);
  return c;
}

/* Modo selfie: el montaje sube solo a Cloudinary (preset sin firmar,
   carpeta solo-escritura) para que la foto del invitado no se pierda
   aunque no la guarde ni la mande por WhatsApp. Silencioso, con un
   reintento; si falla, el flujo del invitado no se entera. */
let uploadedFor = null;
function uploadSelfie(canvas) {
  if (!GUEST || uploadedFor === canvas) return;
  uploadedFor = canvas;
  const g = CFG.guest || {};
  if (!g.cloudName || !g.uploadPreset) return;
  canvas.toBlob((jpg) => {
    if (!jpg) return;
    const send = (tries) => {
      const fd = new FormData();
      fd.append('file', jpg, 'sara-sofia-xv.jpg');
      fd.append('upload_preset', g.uploadPreset);
      fetch('https://api.cloudinary.com/v1_1/' + g.cloudName + '/image/upload',
            { method: 'POST', body: fd })
        .then((r) => { if (!r.ok) throw new Error(r.status); })
        .catch(() => { if (tries > 0) setTimeout(() => send(tries - 1), 5000); });
    };
    send(1);
  }, 'image/jpeg', 0.92);
}

function showResult() {
  const c = compose();
  uploadSelfie(c);
  $('#btn-continue').disabled = true;
  c.toBlob((blob) => {
    compositeBlob = blob;
    $('#result-img').src = URL.createObjectURL(blob);
    $('#btn-continue').disabled = false;
    $('#btn-continue').textContent = GUEST ? CFG.texts.guestSaveButton : CFG.texts.btnContinue;
  }, 'image/png');
  showScreen('result');
}

/* ---------- Compartir: un solo botón Continuar ---------- */
/* Al tocar Continuar: (1) copia el montaje al portapapeles como respaldo
   (escribir no pide aviso), (2) abre el share sheet con el PNG — ahí el
   invitado elige "Imprimir PB" (guarda e imprime) o "Compartir PB" (solo
   guarda). La foto llega como entrada directa del Shortcut, sin los
   avisos de iOS. El regreso (botón "¡Listo!" + 5 s) se dispara AL ABRIR
   la hoja, sin esperar la promesa de navigator.share: en iOS esa promesa
   puede quedarse pendiente para siempre con destinos que tardan o cambian
   de app (un Shortcut que imprime o que abre la cabina), y esperar por
   ella dejaba el botón activo sin cuenta atrás. Solo se cancela el regreso
   si el invitado cierra la hoja sin elegir nada. Plan B (si Compartir no
   está disponible): portapapeles + shortcuts:// con "Imprimir PB".
   En modo invitado no hay Shortcuts: shareGuest() guarda con el share
   sheet del teléfono o con descarga directa del PNG. */
async function shareGuest() {
  clearResetTimer();
  if (!compositeBlob) return;
  const btn = $('#btn-continue');
  const file = new File([compositeBlob], 'sara-sofia-xv.png', { type: 'image/png' });
  const returnTimer = () => setTimeout(() => showAttract(), (CFG.timing.returnDelaySeconds || 5) * 1000);
  if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
    btn.disabled = true;
    btn.textContent = CFG.texts.guestSaved || '¡Listo!';
    const t = returnTimer();
    navigator.share({ files: [file] }).catch(() => {
      clearTimeout(t);
      btn.disabled = false;
      btn.textContent = CFG.texts.guestSaveButton;
    });
    return;
  }
  // Sin Compartir: descarga directa del PNG.
  const a = document.createElement('a');
  a.href = URL.createObjectURL(compositeBlob);
  a.download = 'sara-sofia-xv.png';
  document.body.appendChild(a);
  a.click();
  a.remove();
  btn.disabled = true;
  btn.textContent = CFG.texts.guestSaved || '¡Listo!';
  returnTimer();
}

/* Botón "Enviar a Sara por WhatsApp" (solo modo invitado): copia el
   montaje al PORTAPAPELES y abre el chat de WhatsApp con el número ya
   puesto (wa.me no necesita que el número esté en contactos) y un mensaje
   que le dice al invitado que PEGUE la foto. La descarga no sirve para
   esto: en iOS Safari descarga a Archivos, no al carrete, y en WhatsApp
   la foto no aparece en la galería para adjuntarla. Al pegar, la foto
   entra como foto normal: el invitado toca HD arriba para alta calidad.
   WhatsApp no permite adjuntarla desde la página. Si el portapapeles
   falla (permiso o navegador viejo), cae al respaldo: descarga el PNG y
   el mensaje cambia para que la adjunte desde Archivos. */
async function shareToSara() {
  clearResetTimer();
  if (!compositeBlob) return;
  let copied = false;
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': compositeBlob })]);
    copied = true;
  } catch (e) { /* cae al respaldo: descarga */ }
  if (!copied) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(compositeBlob);
    a.download = 'sara-sofia-xv.png';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
  const num = (CFG.guest && CFG.guest.whatsappNumber) || '17879221276';
  const msg = copied ? CFG.texts.guestWhatsappMessage : CFG.texts.guestWhatsappMessageFallback;
  const text = encodeURIComponent(msg || 'Pega aquí la foto del portapapeles y toca HD arriba 📸');
  const url = 'https://wa.me/' + num + '?text=' + text;
  const w = window.open(url, '_blank');
  if (!w) window.location.href = url;
}

async function shareComposite() {
  if (GUEST) return shareGuest();
  clearResetTimer();
  if (!compositeBlob) return;
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': compositeBlob })]);
  } catch (e) { /* sin portapapeles: sigue con Compartir */ }
  const file = new File([compositeBlob], 'sara-sofia-xv.png', { type: 'image/png' });
  if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
    const btn = $('#btn-continue');
    btn.disabled = true;
    btn.textContent = '¡Listo!';
    const returnTimer = setTimeout(() => showAttract(), (CFG.timing.returnDelaySeconds || 5) * 1000);
    navigator.share({ files: [file] }).catch(() => {
      clearTimeout(returnTimer);
      btn.disabled = false;
      btn.textContent = CFG.texts.btnContinue;
    });
    return;
  }
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': compositeBlob })]);
  } catch (e) {
    window.print();
    return;
  }
  pendingReturn = true;
  window.location.href = 'shortcuts://run-shortcut?name=' + encodeURIComponent(CFG.shortcuts.savePrint) + '&input=clipboard';
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && pendingReturn) {
    pendingReturn = false;
    showAttract();
  }
  if (!document.hidden) {
    /* Al volver a la página (de Compartir, Imprimir o de otra app) el
       viewport y el video pueden quedar desincronizados: se re-mide el
       marco —dos veces, por si el viewport se asienta con retraso— y se
       re-engancha el video al stream. */
    fitStage();
    setTimeout(fitStage, 300);
    setTimeout(fitStage, 900);
    resyncVideo();
  }
});
window.addEventListener('pageshow', () => { fitStage(); resyncVideo(); });
window.addEventListener('resize', fitStage);
window.addEventListener('orientationchange', () => setTimeout(fitStage, 350));

/* ---------- reseteo y arranque ---------- */
function armResetTimer() {
  clearResetTimer();
  resetTimer = setTimeout(() => { showAttract(); }, (CFG.timing.autoResetSeconds || 90) * 1000);
}
function clearResetTimer() {
  if (resetTimer) { clearTimeout(resetTimer); resetTimer = null; }
}

function showAttract() {
  releaseCamera();
  releaseWakeLock();
  showScreen('attract');
  startAmbientLoop();
}

function applyTexts() {
  const t = CFG.texts;
  $('#attract-title').textContent = CFG.event.name;
  $('#attract-subtitle').textContent = t.attractSubtitle;
  $('#btn-start').textContent = t.attractButton;
  $('#attract-hint').textContent = GUEST ? (t.guestAttractHint || t.attractHint) : t.attractHint;
  $('#preview-welcome').textContent = t.previewWelcome;
  $('#btn-take-photos').textContent = t.previewButton;
  $('#result-title').textContent = t.resultTitle;
  $('#result-hint').textContent = GUEST ? (t.guestResultHint || t.resultHint) : t.resultHint;
  $('#btn-continue').textContent = GUEST ? (t.guestSaveButton || t.btnContinue) : t.btnContinue;
  if (GUEST) {
    const waBtn = $('#btn-whatsapp');
    waBtn.hidden = false;
    waBtn.textContent = t.guestWhatsappButton;
    const waHint = $('#whatsapp-hint');
    waHint.hidden = false;
    waHint.textContent = t.guestWhatsappHint;
  }
}

document.addEventListener('pointerdown', unlockAudio);
$('#btn-start').addEventListener('click', () => { unlockAudio(); if (GUEST) showGuestCamera(); else showPreview(); });
$('#btn-take-photos').addEventListener('click', () => { unlockAudio(); startSession(); });
$('#btn-shutter').addEventListener('click', () => { unlockAudio(); guestShutter(); });
$('#btn-continue').addEventListener('click', () => shareComposite());
$('#btn-whatsapp').addEventListener('click', () => shareToSara());

window.addEventListener('load', async () => {
  try {
    const res = await fetch('config.json');
    CFG = Object.assign({}, DEFAULTS, await res.json());
  } catch (e) { CFG = DEFAULTS; }
  computeRender();
  preloadAudio();
  preloadOverlay();
  preloadMedallion();
  preloadFlowers();
  fitStage();
  applyTexts();
  showAttract();
  if ('serviceWorker' in navigator) {
    try { await navigator.serviceWorker.register('sw.js'); } catch (e) { /* sin PWA offline, la página igual funciona */ }
  }
});
