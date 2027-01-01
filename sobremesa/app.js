/* Sobremesa — lógica del juego (Vanilla JS, sin build, 100% offline).
   Las preguntas viven en questions.js (archivo aparte, fácil de actualizar). */
'use strict';

const CATEGORIES = window.SOBREMESA_CATEGORIES || [];
const QUESTIONS = window.SOBREMESA_QUESTIONS || [];
const byId = new Map(QUESTIONS.map((q) => [q.id, q]));
const byCategory = new Map(CATEGORIES.map((c) => [c.id, QUESTIONS.filter((q) => q.category === c.id)]));

const MOTIFS = {
  navidad: '#motif-snow', accion_de_gracias: '#motif-leaf',
  velorios_homenajes: '#motif-candle', san_valentin: '#motif-heart',
  ano_nuevo_reyes: '#motif-star', madres_padres: '#motif-botanical',
  cumpleanos_otras: '#motif-confetti', sobremesa_reir: '#motif-cup',
  sobremesa_recuerdos: '#motif-frame', sobremesa_quien: '#motif-people',
  sobremesa_corazon: '#motif-heart', sobremesa_agradecer: '#motif-heart'
};

/* Partida de 4 rondas: escalera de intimidad tipo Aron (1997) + cierre. */
const ROUNDS = [
  { level: 1, name: 'Para reír', sub: 'apertura' },
  { level: 2, name: 'Para recordar', sub: 'personal' },
  { level: 3, name: 'Para conectar', sub: 'íntimo' },
  { level: 4, name: 'Para agradecer', sub: 'cierre' }
];

const LS_KEY = 'sobremesa:v1';
const $ = (s) => document.querySelector(s);
const els = {
  splash: $('#splash'), tabs: $('#tabs'), card: $('#card'),
  cardCategory: $('#cardCategory'), question: $('#questionText'),
  status: $('#cardStatus'), mainBtn: $('#mainBtn'), prevBtn: $('#prevBtn'),
  ttsBtn: $('#ttsBtn'), passBtn: $('#passBtn'), roundInfo: $('#roundInfo'),
  downloadBtn: $('#downloadBtn'),
  recordBtn: $('#recordBtn'), recStatus: $('#recStatus'), recTime: $('#recTime'),
  note: $('#toolNote'),
  themeBtn: $('#themeBtn'), a11yBtn: $('#a11yBtn'), dialog: $('#a11yDialog'),
  menuBtn: $('#menuBtn'), menu: $('#mainMenu'),
  instructionsBtn: $('#instructionsBtn'), instructionsDialog: $('#instructionsDialog'),
  video: $('#keepAwake'), hint: $('#categoryHint')
};

/* ---------- Estado persistente ---------- */
function defaultState() {
  return {
    activeCategory: CATEGORIES[0] ? CATEGORIES[0].id : 'navidad',
    theme: null, // null = seguir prefers-color-scheme la primera vez
    settings: { dyslexia: false, fontScale: 1, highContrast: false, noMotion: false },
    categories: {} // por categoría: {served:[ids], lastServedId, previousCard, history:[ids], historyIndex}
  };
}
let state = defaultState();
try {
  const raw = localStorage.getItem(LS_KEY);
  if (raw) {
    const saved = JSON.parse(raw);
    state = Object.assign(defaultState(), saved);
    state.settings = Object.assign(defaultState().settings, saved.settings || {});
    state.categories = saved.categories || {};
  }
} catch (e) { /* localStorage no disponible: se juega en memoria */ }

function save() {
  try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch (e) {}
}
function catState(cat) {
  if (!state.categories[cat]) {
    state.categories[cat] = { served: [], lastServedId: null, previousCard: null, history: [], historyIndex: -1 };
  }
  return state.categories[cat];
}

/* ---------- Aleatorio ---------- */
function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/* Arma el pool de 5 de la sección (categoría × nivel de la ronda):
   - Si quedan >=5 sin servir en la sección: pool sale de las no servidas.
   - Si quedan <5: se reintegran las de la sección, pero las últimas 4
     servidas quedan fuera de esta selección (y siguen marcadas, así no
     se repiten hasta agotar el resto). Cada sección tiene 15+. */
function buildPool(cat, level) {
  const section = (byCategory.get(cat) || []).filter((q) => q.level === level);
  const cs = catState(cat);
  const servedSet = new Set(cs.served.filter((id) => byId.has(id)));
  let candidates = section.filter((q) => !servedSet.has(q.id));
  if (candidates.length < 5) {
    const sectionServed = cs.served.filter((id) => {
      const q = byId.get(id); return q && q.category === cat && q.level === level;
    });
    const last4 = sectionServed.slice(-4);
    const keep = new Set(last4);
    cs.served = cs.served.filter((id) => {
      const q = byId.get(id);
      return !(q && q.category === cat && q.level === level) || keep.has(id);
    });
    candidates = section.filter((q) => !keep.has(q.id));
    save();
  }
  return shuffle(candidates).slice(0, Math.min(5, candidates.length));
}

/* ---------- Ruleta ---------- */
let spinning = false;
let spinTimer = null;
let pool = [];
let poolIndex = 0;
let current = null; // pregunta revelada en la tarjeta
let recording = false;
let lastRecording = null; // {url, filename} de la última grabación
let ttsSpeaking = false;
let round = 1; // ronda actual de la partida (1-4)
let phase = 'ready'; // ready | spinning | revealed | finished

function updateRoundUI() {
  const dots = ROUNDS.map((r, i) => (i < round ? '●' : '○')).join(' ');
  const r = ROUNDS[round - 1];
  els.roundInfo.textContent = phase === 'finished'
    ? '● ● ● ●  Partida terminada'
    : dots + '  Ronda ' + round + ' de 4 · ' + r.name + ' (' + r.sub + ')';
}

function reducedMotion() {
  return state.settings.noMotion ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function startRoulette() {
  stopTTS();
  /* Si está grabando, se detiene antes de girar: el nombre del archivo
     es la pregunta grabada y no puede quedar hablando de otra. */
  if (recording) stopRecording();
  pool = buildPool(state.activeCategory, ROUNDS[round - 1].level);
  if (!pool.length) { els.status.textContent = 'No hay preguntas en esta ronda.'; return; }
  if (reducedMotion()) { reveal(pool[0]); return; }
  spinning = true;
  phase = 'spinning';
  els.card.setAttribute('aria-live', 'off');
  poolIndex = 0;
  els.card.classList.add('spinning');
  els.mainBtn.textContent = '¡Detener!';
  els.status.textContent = 'Ronda ' + round + ': ' + ROUNDS[round - 1].name + '. Girando… toca «Detener» cuando quieras.';
  updateRoundUI(); updateControls();
  els.question.textContent = pool[0].text;
  clearInterval(spinTimer);
  spinTimer = setInterval(() => {
    poolIndex = (poolIndex + 1) % pool.length;
    els.question.textContent = pool[poolIndex].text;
  }, 150);
}

function stopRoulette() {
  clearInterval(spinTimer);
  spinning = false;
  els.card.classList.remove('spinning');
  reveal(pool[poolIndex]);
}

function reveal(q) {
  if (!q) return;
  els.card.setAttribute('aria-live', 'polite');
  current = q;
  const cs = catState(q.category);
  if (!cs.served.includes(q.id)) cs.served.push(q.id);
  cs.previousCard = cs.lastServedId;
  cs.lastServedId = q.id;
  // Historial para «Volver a la anterior» (si veníamos navegando atrás, se corta el futuro)
  cs.history = cs.history.slice(0, cs.historyIndex + 1);
  if (cs.history[cs.history.length - 1] !== q.id) cs.history.push(q.id);
  cs.historyIndex = cs.history.length - 1;
  save();
  phase = 'revealed';
  const status = round < 4
    ? 'A conversar. Quien pregunta, también responde. Cuando quieran, la próxima ronda.'
    : 'Última ronda. A agradecer, y aterrizamos suave.';
  showQuestion(q, status);
}

function showQuestion(q, statusText) {
  current = q;
  els.question.textContent = q.text;
  els.status.textContent = statusText || '';
  if (phase === 'revealed') {
    els.mainBtn.textContent = round < 4
      ? 'Siguiente ronda: ' + ROUNDS[round].name + ' →'
      : 'Terminar partida';
  } else if (phase === 'finished') {
    els.mainBtn.textContent = 'Nueva partida';
  } else {
    els.mainBtn.textContent = 'Girar la ruleta';
  }
  updateRoundUI();
  updateControls();
}

function showWelcome(statusText) {
  current = null;
  const label = (CATEGORIES.find((c) => c.id === state.activeCategory) || {}).label || '';
  els.question.textContent = 'Bienvenidos a la sobremesa de ' + label + '.';
  els.status.textContent = statusText ||
    'Partida de 4 rondas: reír, recordar, conectar y agradecer. Gira la ruleta para empezar.';
  els.mainBtn.textContent = 'Girar la ruleta';
  updateRoundUI();
  updateControls();
}

function mainAction() {
  if (spinning) { stopRoulette(); return; }
  if (phase === 'revealed') {
    if (round < 4) { round++; phase = 'ready'; startRoulette(); }
    else {
      phase = 'finished';
      if (recording) stopRecording();
      stopTTS();
      round = 1; phase = 'ready';
      showWelcome('Partida terminada. Cuando quieran, otra sobremesa: gira la ruleta.');
    }
    return;
  }
  startRoulette();
}

function updateControls() {
  const cs = catState(state.activeCategory);
  els.prevBtn.disabled = spinning || cs.historyIndex <= 0;
  els.ttsBtn.disabled = !ttsSupported ? true : (ttsSpeaking ? false : (!current || spinning));
  els.recordBtn.disabled = recording ? false : (!current || spinning);
  els.downloadBtn.disabled = !lastRecording;
  els.passBtn.disabled = spinning || phase !== 'revealed';
}

/* ---------- Pestañas ---------- */
function renderTabs() {
  els.tabs.innerHTML = '';
  CATEGORIES.forEach((c) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.role = 'tab';
    b.id = 'tab-' + c.id;
    b.dataset.category = c.id;
    b.setAttribute('aria-controls', 'card');
    b.textContent = c.label;
    b.setAttribute('aria-selected', c.id === state.activeCategory ? 'true' : 'false');
    b.tabIndex = c.id === state.activeCategory ? 0 : -1;
    b.addEventListener('click', () => selectCategory(c.id, true));
    els.tabs.appendChild(b);
  });
}

function selectCategory(cat, focusTab) {
  if (recording) stopRecording();
  if (spinning) { clearInterval(spinTimer); spinning = false; els.card.classList.remove('spinning'); }
  stopTTS();
  state.activeCategory = cat;
  save();
  document.body.dataset.category = cat;
  const label = (CATEGORIES.find((c) => c.id === cat) || {}).label || cat;
  els.cardCategory.textContent = label;
  els.hint.textContent = label;
  const motif = MOTIFS[cat] || '#motif-cup';
  ['decorUseA', 'decorUseB', 'decorUseC'].forEach((id) => {
    const u = document.getElementById(id);
    if (u) u.setAttribute('href', motif);
  });
  renderTabs();
  round = 1; phase = 'ready';
  showWelcome();
  if (focusTab) {
    const tab = document.getElementById('tab-' + cat);
    if (tab) tab.scrollIntoView({ block: 'nearest', inline: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
  }
}

/* ---------- Tema claro/oscuro ---------- */
function applyTheme() {
  const dark = state.theme ? state.theme === 'dark'
    : window.matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  els.themeBtn.textContent = dark ? 'Tema claro' : 'Tema oscuro';
  els.themeBtn.setAttribute('aria-pressed', dark ? 'true' : 'false');
}
els.themeBtn.addEventListener('click', () => {
  const dark = document.documentElement.dataset.theme === 'dark';
  state.theme = dark ? 'light' : 'dark';
  save(); applyTheme();
});

/* ---------- Accesibilidad ---------- */
function applySettings() {
  const s = state.settings;
  document.body.classList.toggle('dyslexia', !!s.dyslexia);
  document.body.classList.toggle('high-contrast', !!s.highContrast);
  document.body.classList.toggle('no-motion', !!s.noMotion);
  document.documentElement.style.setProperty('--font-scale', s.fontScale);
  $('#dyslexiaToggle').checked = !!s.dyslexia;
  $('#contrastToggle').checked = !!s.highContrast;
  $('#motionToggle').checked = !!s.noMotion;
  $('#fontRange').value = s.fontScale;
  $('#fontValue').textContent = Number(s.fontScale).toFixed(1) + '×';
  scheduleMeasure();
}
function bindSetting(id, key) {
  $(id).addEventListener('change', (e) => {
    state.settings[key] = e.target.checked; save(); applySettings();
  });
}
bindSetting('#dyslexiaToggle', 'dyslexia');
bindSetting('#contrastToggle', 'highContrast');
bindSetting('#motionToggle', 'noMotion');
function setFont(v) {
  state.settings.fontScale = Math.min(1.6, Math.max(0.9, Math.round(v * 10) / 10));
  save(); applySettings();
}
$('#fontRange').addEventListener('input', (e) => setFont(parseFloat(e.target.value)));
$('#fontMinus').addEventListener('click', () => setFont(state.settings.fontScale - 0.1));
$('#fontPlus').addEventListener('click', () => setFont(state.settings.fontScale + 0.1));
function closeMenu() {
  els.menu.hidden = true;
  els.menuBtn.setAttribute('aria-expanded', 'false');
}
els.menuBtn.addEventListener('click', () => {
  const open = els.menu.hidden;
  els.menu.hidden = !open;
  els.menuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
  if (open) els.instructionsBtn.focus();
});
document.addEventListener('click', (e) => {
  if (!els.menu.hidden && !els.menu.contains(e.target) && e.target !== els.menuBtn) closeMenu();
});
els.instructionsBtn.addEventListener('click', () => {
  closeMenu();
  if (typeof els.instructionsDialog.showModal === 'function') els.instructionsDialog.showModal();
  else els.instructionsDialog.setAttribute('open', '');
});
els.themeBtn.addEventListener('click', closeMenu);
els.a11yBtn.addEventListener('click', () => {
  closeMenu();
  if (typeof els.dialog.showModal === 'function') els.dialog.showModal();
  else els.dialog.setAttribute('open', '');
});

/* ---------- TTS (lectura en voz alta) ---------- */
const ttsSupported = 'speechSynthesis' in window;
if (!ttsSupported) {
  els.ttsBtn.disabled = true;
  els.note.textContent = 'Este navegador no puede leer en voz alta.';
}
function spanishVoice() {
  const voices = window.speechSynthesis.getVoices();
  return voices.find((v) => /^es[-_]PR/i.test(v.lang)) ||
         voices.find((v) => /^es/i.test(v.lang)) || null;
}
if (ttsSupported && window.speechSynthesis.onvoiceschanged !== undefined) {
  window.speechSynthesis.onvoiceschanged = () => {};
}
function stopTTS() {
  if (ttsSupported) window.speechSynthesis.cancel();
  ttsSpeaking = false;
  els.ttsBtn.textContent = 'Escuchar pregunta';
  updateControls();
}
els.ttsBtn.addEventListener('click', () => {
  if (!ttsSupported || !current) return;
  if (ttsSpeaking) { stopTTS(); return; }
  stopTTS();
  const u = new SpeechSynthesisUtterance(current.text);
  const v = spanishVoice();
  if (v) { u.voice = v; u.lang = v.lang; } else { u.lang = 'es-PR'; }
  u.rate = 0.95;
  u.onend = u.onerror = () => {
    ttsSpeaking = false;
    els.ttsBtn.textContent = 'Escuchar pregunta';
    updateControls();
  };
  ttsSpeaking = true;
  els.ttsBtn.textContent = 'Detener lectura';
  updateControls();
  window.speechSynthesis.speak(u);
});

/* ---------- Grabación de audio ---------- */
let recorder = null, recChunks = [], recStream = null;
let recStart = 0, recTimer = null, recQuestion = null, recMime = '';
let downloadUrl = null;

function sanitizeFilename(text) {
  const clean = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[¿?¡!.,;:()"«»“”'’]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  return (clean.slice(0, 80).replace(/_+$/, '') || 'pregunta');
}
function stamp(d) {
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
    '_' + p(d.getHours()) + '-' + p(d.getMinutes()) + '-' + p(d.getSeconds());
}
function pickMime() {
  if (typeof MediaRecorder === 'undefined') return null;
  const candidates = ['audio/mp4', 'video/mp4', 'audio/webm;codecs=opus', 'audio/webm', ''];
  for (const m of candidates) {
    if (m === '' || MediaRecorder.isTypeSupported(m)) return m;
  }
  return '';
}

async function startRecording() {
  if (!current) return;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === 'undefined') {
    els.note.textContent = 'Este navegador no permite grabar audio aquí.';
    return;
  }
  try {
    recStream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (e) {
    els.note.textContent = 'Sin permiso de micrófono no se puede grabar. Revisa los permisos del navegador.';
    return;
  }
  recMime = pickMime();
  try {
    recorder = recMime ? new MediaRecorder(recStream, { mimeType: recMime }) : new MediaRecorder(recStream);
  } catch (e) {
    recorder = new MediaRecorder(recStream);
    recMime = recorder.mimeType || '';
  }
  recChunks = [];
  recQuestion = current;
  recorder.ondataavailable = (e) => { if (e.data && e.data.size) recChunks.push(e.data); };
  recorder.onstop = finishRecording;
  recorder.start(1000);
  recording = true;
  recStart = Date.now();
  els.recordBtn.textContent = '■ Detener grabación';
  els.recordBtn.disabled = false;
  els.recStatus.hidden = false;
  els.note.textContent = '';
  const tick = () => {
    const s = Math.floor((Date.now() - recStart) / 1000);
    els.recTime.textContent = String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  };
  tick();
  clearInterval(recTimer); recTimer = setInterval(tick, 500);
}
function stopRecording() {
  if (recorder && recorder.state !== 'inactive') recorder.stop();
  if (recStream) recStream.getTracks().forEach((t) => t.stop());
}
function finishRecording() {
  recording = false;
  clearInterval(recTimer);
  els.recStatus.hidden = true;
  els.recordBtn.textContent = '● Grabar';
  updateControls();
  const type = recMime || (recorder && recorder.mimeType) || 'audio/mp4';
  const ext = /webm/.test(type) ? 'webm' : 'mp4';
  const blob = new Blob(recChunks, { type });
  const filename = sanitizeFilename(recQuestion ? recQuestion.text : 'pregunta') +
    '_' + stamp(new Date()) + '.' + ext;
  if (downloadUrl) URL.revokeObjectURL(downloadUrl);
  downloadUrl = URL.createObjectURL(blob);
  lastRecording = { url: downloadUrl, filename };
  updateControls(); // habilita el botón amarillo de descarga
  const auto = document.createElement('a');
  auto.href = downloadUrl; auto.download = filename;
  document.body.appendChild(auto); auto.click(); auto.remove();
  els.note.textContent = 'Grabación lista: ' + filename;
}
els.recordBtn.addEventListener('click', () => { recording ? stopRecording() : startRecording(); });
els.downloadBtn.addEventListener('click', () => {
  if (!lastRecording) return;
  const a = document.createElement('a');
  a.href = lastRecording.url; a.download = lastRecording.filename;
  document.body.appendChild(a); a.click(); a.remove();
});

/* ---------- Mantener pantalla encendida (video 2×2 + Wake Lock si existe) ---------- */
/* Video MP4 silencioso mínimo (16×16, se muestra a 2×2 px) en Data URI: offline garantizado. */
const KEEPAWAKE_SRC = 'data:video/mp4;base64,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';
let wakeLock = null, awakeStarted = false;
async function startKeepAwake() {
  if (awakeStarted) return;
  awakeStarted = true;
  try {
    els.video.src = KEEPAWAKE_SRC;
    await els.video.play();
  } catch (e) { /* se intenta Wake Lock abajo */ }
  try {
    if ('wakeLock' in navigator) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    }
  } catch (e) { /* el video sigue siendo el método principal */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && awakeStarted) {
    els.video.play().catch(() => {});
    if (!wakeLock && 'wakeLock' in navigator) {
      navigator.wakeLock.request('screen').then((w) => { wakeLock = w; }).catch(() => {});
    }
  }
});

/* ---------- Controles principales ---------- */
els.mainBtn.addEventListener('click', mainAction);
els.passBtn.addEventListener('click', () => {
  if (phase !== 'revealed' || spinning) return;
  phase = 'ready';
  startRoulette(); // Pasar sin castigo: otra pregunta de la misma ronda
});
els.card.addEventListener('click', (e) => {
  if (spinning && e.target !== els.mainBtn) stopRoulette();
});
els.prevBtn.addEventListener('click', () => {
  if (recording) stopRecording();
  const cs = catState(state.activeCategory);
  if (cs.historyIndex > 0) {
    cs.historyIndex--;
    save();
    const q = byId.get(cs.history[cs.historyIndex]);
    if (q) showQuestion(q, 'Pregunta anterior.');
  }
});

/* ---------- Teclado ---------- */
document.addEventListener('keydown', (e) => {
  const tag = (e.target.tagName || '').toLowerCase();
  if (e.key === 'Escape' && !els.menu.hidden) { closeMenu(); els.menuBtn.focus(); return; }
  if (els.dialog.open || els.instructionsDialog.open) return;
  if (e.key === ' ' || e.key === 'Enter') {
    if (tag === 'button' || tag === 'input' || tag === 'a') return; // el botón enfocado manda
    e.preventDefault();
    mainAction();
  } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    if (e.target.getAttribute && e.target.getAttribute('role') === 'tab') {
      e.preventDefault();
      const i = CATEGORIES.findIndex((c) => c.id === state.activeCategory);
      const n = (i + (e.key === 'ArrowRight' ? 1 : -1) + CATEGORIES.length) % CATEGORIES.length;
      selectCategory(CATEGORIES[n].id, true);
      const tab = document.getElementById('tab-' + CATEGORIES[n].id);
      if (tab) tab.focus();
    }
  } else if (e.key === 'Home' && e.target.getAttribute && e.target.getAttribute('role') === 'tab') {
    e.preventDefault(); selectCategory(CATEGORIES[0].id, true);
    document.getElementById('tab-' + CATEGORIES[0].id).focus();
  } else if (e.key === 'End' && e.target.getAttribute && e.target.getAttribute('role') === 'tab') {
    e.preventDefault();
    const last = CATEGORIES[CATEGORIES.length - 1];
    selectCategory(last.id, true);
    document.getElementById('tab-' + last.id).focus();
  }
});

/* Primer toque: keep-awake + cerrar splash */
function firstTouch() { startKeepAwake(); hideSplash(); }
document.addEventListener('pointerdown', firstTouch, { once: false });
document.addEventListener('keydown', firstTouch, { once: false });

/* ---------- Splash ---------- */
let splashHidden = false;
function hideSplash() {
  if (splashHidden) return;
  splashHidden = true;
  els.splash.classList.add('hide');
  setTimeout(() => { els.splash.style.display = 'none'; }, 500);
}
setTimeout(hideSplash, 1400);
els.splash.addEventListener('click', hideSplash);


/* ---------- Tamaño fijo de tarjeta ----------
   Se mide la pregunta más larga del banco + 3 palabras esdrújulas de
   colchón («rápidamente, cálidamente, mágicamente») en el equipo y con
   los ajustes actuales, y esa altura se reserva para TODAS las tarjetas.
   Así el botón «¡Detener!» no brinca de sitio durante la ruleta.
   Se miden las 15 más largas por si el ajuste de líneas de otra
   pregunta alta diera una tarjeta mayor que la más larga en caracteres. */
const ESDRUJULAS = ' rápidamente, cálidamente, mágicamente.';
function measureCardHeight() {
  if (!QUESTIONS.length || !els.question) return;
  const cardStyle = getComputedStyle(els.card);
  const innerWidth = els.card.clientWidth -
    parseFloat(cardStyle.paddingLeft) - parseFloat(cardStyle.paddingRight);
  const clone = els.question.cloneNode(false);
  clone.removeAttribute('id');
  clone.setAttribute('aria-hidden', 'true');
  /* Ancho interior de la tarjeta; el max-width en ch de la clase .question
     sigue aplicando al clon, igual que a la pregunta visible. */
  clone.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;' +
    'min-height:0;height:auto;width:' + innerWidth + 'px;';
  els.card.appendChild(clone);
  const candidates = QUESTIONS.slice()
    .sort((a, b) => b.text.length - a.text.length).slice(0, 15);
  let tallest = 0;
  for (const q of candidates) {
    clone.textContent = q.text + ESDRUJULAS;
    tallest = Math.max(tallest, clone.offsetHeight);
  }
  clone.remove();
  if (tallest > 0) {
    document.documentElement.style.setProperty('--question-min-height', tallest + 'px');
  }
}
let measureTimer = null;
function scheduleMeasure() {
  clearTimeout(measureTimer);
  measureTimer = setTimeout(measureCardHeight, 120);
}
window.addEventListener('resize', scheduleMeasure);
window.addEventListener('orientationchange', scheduleMeasure);
if (document.fonts && document.fonts.ready) document.fonts.ready.then(scheduleMeasure);

/* ---------- Arranque ---------- */
applyTheme();
applySettings();
if (!byCategory.has(state.activeCategory)) state.activeCategory = CATEGORIES[0].id;
selectCategory(state.activeCategory, false);
measureCardHeight();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  });
}
