// Misa Dominica — app principal. Estática: calendario precalculado con Romcal
// (Puerto Rico) + lecturas en JSON. Sin servidor, funciona sin internet
// tras la primera carga (service worker).
(function () {
  'use strict';

  var DATA = 'data/';
  var COLORS = { PURPLE: '#6a1b9a', WHITE: '#8a6d00', RED: '#b71c1c', GREEN: '#2e7d32', ROSE: '#c2185b', BLACK: '#212121' };
  var VIGIL_HOUR = 18; // sábados (y vísperas) desde las 6:00 p.m.

  var cal = null;              // calendario.json: fecha -> celebración
  var cycles = {};             // 'a' | 'b' | 'c' -> JSON de lecturas
  var viewISO = null;          // fecha de la misa que se está viendo
  var voice = null;            // estado del seguimiento por voz activo

  // ---------- utilidades ----------

  function $(id) { return document.getElementById(id); }
  function isoOf(d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function parseISO(iso) {
    var p = iso.split('-');
    return new Date(+p[0], +p[1] - 1, +p[2]);
  }
  function addDays(d, n) { var c = new Date(d); c.setDate(c.getDate() + n); return c; }
  function fmtDate(iso) {
    return parseISO(iso).toLocaleDateString('es-PR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  }
  function dioceseDailyURL(iso) {
    var p = iso.split('-');
    return 'https://www.diocesisdecaguas.org/lectura-diaria/' + (+p[2]) + '-' + (+p[1]) + '-' + p[0];
  }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function loadJSON(path) {
    return fetch(path).then(function (r) {
      if (!r.ok) throw new Error('No se pudo cargar ' + path);
      return r.json();
    });
  }

  // ---------- resolución de la misa ----------

  // Dada una fecha/hora, devuelve la misa que corresponde:
  // { iso, day, key, cycle, kind } donde kind es today | vigil | nochebuena |
  // vigilia | next. Si la celebración no tiene lecturas en la fuente, key es
  // null y la interfaz muestra el aviso con la próxima misa.
  function massFor(now) {
    var iso = isoOf(now);
    var day = cal[iso];
    if (!day) return null;
    var hour = now.getHours();

    // Nochebuena: 24 de diciembre desde las 6:00 p.m. (Misa de medianoche).
    if (now.getMonth() === 11 && now.getDate() === 24 && hour >= VIGIL_HOUR) {
      var nav = cal[isoOf(addDays(now, 1))];
      return { iso: iso, day: day, key: 'nochebuena', cycle: nav ? nav.cycle : day.cycle, kind: 'nochebuena' };
    }
    // Vigilia Pascual: Sábado Santo desde las 6:00 p.m. (mañana es Pascua).
    var tomorrow = cal[isoOf(addDays(now, 1))];
    if (tomorrow && tomorrow.id === 'easter_sunday' && hour >= VIGIL_HOUR) {
      return { iso: iso, day: day, key: 'vigilia-pascual', cycle: tomorrow.cycle, kind: 'vigilia' };
    }
    // Vigilia dominical: sábado desde las 6:00 p.m. es ya la misa del domingo.
    if (day.dow === 6 && hour >= VIGIL_HOUR && tomorrow) {
      return { iso: isoOf(addDays(now, 1)), day: tomorrow, key: tomorrow.key, cycle: tomorrow.cycle, kind: 'vigil' };
    }
    // Hoy, si tiene lecturas.
    if (day.key) return { iso: iso, day: day, key: day.key, cycle: day.cycle, kind: 'today' };
    // Hoy no tiene misa con lecturas: busca la próxima.
    var next = nextMassISO(iso);
    if (!next) return { iso: iso, day: day, key: null, cycle: day.cycle, kind: 'none' };
    var nd = cal[next];
    return { iso: next, day: nd, key: nd.key, cycle: nd.cycle, kind: 'next', fromISO: iso };
  }

  function nextMassISO(fromISO) {
    var d = addDays(parseISO(fromISO), 1);
    var guard = 0;
    while (guard++ < 4000) {
      var iso = isoOf(d);
      var day = cal[iso];
      if (!day) return null;
      if (day.key) return iso;
      d = addDays(d, 1);
    }
    return null;
  }
  function prevMassISO(fromISO) {
    var d = addDays(parseISO(fromISO), -1);
    var guard = 0;
    while (guard++ < 4000) {
      var iso = isoOf(d);
      var day = cal[iso];
      if (!day) return null;
      if (day.key) return iso;
      d = addDays(d, -1);
    }
    return null;
  }

  // ---------- render ----------

  function cycleLetterName(c) { return c ? 'Ciclo ' + c.toUpperCase() : ''; }

  function renderMass(m) {
    viewISO = m.iso;
    var day = m.day;
    document.documentElement.style.setProperty('--accent', COLORS[day.color] || COLORS.GREEN);

    $('cel-date').textContent = fmtDate(m.iso);
    $('cel-name').textContent = day.name;
    var meta = [];
    if (m.cycle) meta.push(cycleLetterName(m.cycle));
    meta.push(day.rank === 'SUNDAY' ? 'Domingo' : day.rank === 'SOLEMNITY' ? 'Solemnidad' : day.rank === 'FEAST' ? 'Fiesta' : 'Celebración');
    if (day.holy) meta.push('día de precepto');
    $('cel-meta').textContent = meta.join(' · ');

    var note = $('cel-note');
    note.hidden = true;
    if (m.kind === 'vigil') { note.hidden = false; note.textContent = 'Misa de vigilia: esta es la misa del domingo.'; }
    if (m.kind === 'nochebuena') { note.hidden = false; note.textContent = 'Misa de Nochebuena (medianoche).'; }
    if (m.kind === 'vigilia') { note.hidden = false; note.textContent = 'Vigilia Pascual: la celebración de esta noche.'; }
    if (m.kind === 'next') {
      note.hidden = false;
      note.textContent = 'Hoy (' + fmtDate(m.fromISO) + ') no hay misa con lecturas en esta fuente. La próxima es esta.';
    }
    if (m.kind === 'none') {
      note.hidden = false;
      note.textContent = 'No hay más misas con lecturas en el calendario cargado.';
    }

    var box = $('readings');
    box.innerHTML = '';
    buildJumpNav(null);
    var fb = $('fallback');
    fb.hidden = true;
    fb.innerHTML = '';
    stopVoice();

    if (!m.key) {
      renderFallback(m, fb);
      updateNav();
      return;
    }
    loadCycle(m.cycle).then(function (cdata) {
      var cel = cdata.celebrations[m.key];
      if (!cel) { renderFallback(m, fb); updateNav(); return; }
      cel.readings.forEach(function (r, i) { box.appendChild(renderReading(r, i, cel.readings)); });
      buildJumpNav(cel.readings);
      updateNav();
    }).catch(function () {
      renderFallback(m, fb);
      updateNav();
    });
  }

  function renderFallback(m, fb) {
    fb.hidden = false;
    fb.appendChild(el('h3', null, 'Sin lecturas en esta fuente'));
    var day = m.day;
    fb.appendChild(el('p', null, 'Las lecturas de «' + day.name + '» (' + fmtDate(m.iso) + ') no están en los textos de la Diócesis de Caguas que usa esta app.'));
    var p = el('p', null, 'Puedes leerlas en la página diaria de la diócesis: ');
    var a = el('a', null, 'lectura del ' + fmtDate(m.iso));
    a.href = dioceseDailyURL(m.iso);
    a.target = '_blank';
    a.rel = 'noopener';
    p.appendChild(a);
    p.appendChild(document.createTextNode('.'));
    fb.appendChild(p);
    var next = nextMassISO(m.iso);
    if (next) {
      var nd = cal[next];
      fb.appendChild(el('p', null, 'Próxima misa con lecturas: ' + nd.name + ', ' + fmtDate(next) + '.'));
    }
  }

  function loadCycle(letter) {
    if (cycles[letter]) return Promise.resolve(cycles[letter]);
    return loadJSON(DATA + 'ciclo-' + letter + '.json').then(function (d) {
      cycles[letter] = d;
      return d;
    });
  }

  function renderReading(r, index, all) {
    var card = el('section', 'reading');
    card.id = 'reading-' + index;
    var labels = { first: 'Primera lectura', psalm: 'Salmo responsorial', second: 'Segunda lectura', gospel: 'Evangelio', acclamation: 'Aclamación' };
    var head = el('div', 'reading-head');
    var titles = el('div', 'reading-titles');
    titles.appendChild(el('h3', null, labels[r.type] || 'Lectura'));
    titles.appendChild(el('p', 'citation', r.citation || ''));
    head.appendChild(titles);
    var btn = null;
    if (r.type !== 'psalm') {
      btn = el('button', 'btn btn-primary', 'Seguir con la voz');
      btn.type = 'button';
      btn.onclick = function () { startVoice(card, r, btn); };
      head.appendChild(btn);
    }
    card.appendChild(head);
    if (r.type === 'psalm' && r.response) {
      var ribbon = el('div', 'psalm-response', 'R. ' + r.response);
      ribbon.setAttribute('aria-label', 'Responso: ' + r.response);
      card.appendChild(ribbon);
    }
    var body = el('div', 'reading-body');
    r.text.split(/\n+/).forEach(function (para) {
      if (para.trim()) body.appendChild(el('p', null, para.trim()));
    });
    card.appendChild(body);

    if (r.type === 'first' || r.type === 'second') {
      card.appendChild(el('p', 'response', 'Palabra de Dios.'));
    } else if (r.type === 'gospel') {
      card.appendChild(el('p', 'response', 'Palabra del Señor.'));
    }

    if (r.type === 'psalm') {
      card.appendChild(el('p', 'psalm-note', 'El salmo se proclama sin seguimiento de voz.'));
    } else {
      var controls = el('div', 'voice-controls');
      var status = el('span', 'voice-status', '');
      controls.appendChild(status);
      var prog = el('div', 'progress');
      prog.appendChild(el('span', null, ''));
      controls.appendChild(prog);
      card.appendChild(controls);
      card._voice = { btn: btn, status: status, prog: prog.firstChild, controls: controls, body: body, reading: r, index: index, all: all };
    }
    return card;
  }

  // Botones de salto a cada lectura, con la lectura visible marcada.
  var jumpObserver = null;
  function buildJumpNav(readings) {
    var nav = $('jump-nav');
    nav.innerHTML = '';
    if (jumpObserver) { jumpObserver.disconnect(); jumpObserver = null; }
    if (!readings || !readings.length) { nav.hidden = true; return; }
    var labels = { first: '1ª lectura', psalm: 'Salmo', second: '2ª lectura', gospel: 'Evangelio', acclamation: 'Aclamación' };
    var chips = [];
    readings.forEach(function (r, i) {
      var chip = el('button', 'chip', labels[r.type] || 'Lectura');
      chip.type = 'button';
      chip.addEventListener('click', function () {
        closeA11yPanel();
        var target = $('reading-' + i);
        if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        setActiveChip(i);
      });
      nav.appendChild(chip);
      chips.push(chip);
    });
    nav.hidden = false;
    if ('IntersectionObserver' in window) {
      jumpObserver = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          if (en.isIntersecting) {
            var idx = +en.target.id.replace('reading-', '');
            setActiveChip(idx);
          }
        });
      }, { rootMargin: '-20% 0px -70% 0px' });
      readings.forEach(function (r, i) {
        var card = $('reading-' + i);
        if (card) jumpObserver.observe(card);
      });
    }
    function setActiveChip(idx) {
      chips.forEach(function (c, i) { c.classList.toggle('active', i === idx); });
    }
    nav._setActiveChip = setActiveChip;
  }

  function closeA11yPanel() {
    var p = $('a11y-panel');
    if (p && !p.hidden) {
      p.hidden = true;
      $('btn-a11y').setAttribute('aria-expanded', 'false');
    }
  }

  // ---------- seguimiento por voz ----------

  var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  var VOICE_LANG = 'es-PR'; // probar luego 'es-US' si el reconocimiento falla
  var DEBUG_VOICE = /[?&]debug=1/.test(location.search);
  var wakeLock = null;
  function pedirWakeLock() {
    if (navigator.wakeLock && voice && !voice.stopped) {
      navigator.wakeLock.request('screen').then(function (wl) { wakeLock = wl; })
        .catch(function () { /* sin wake lock: la pantalla puede apagarse */ });
    }
  }
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') pedirWakeLock();
  });
  var ultimoScrollManual = 0;
  window.addEventListener('scroll', function () { ultimoScrollManual = Date.now(); }, { passive: true });

  function startVoice(card, reading, btn) {
    stopVoice();
    var tracker = new MisaVoice.VoiceTracker(reading.text);
    var v = card._voice;
    voice = { card: card, tracker: tracker, v: v, rec: null, fallosInmediatos: 0, inicioRec: 0, huboResultados: false, stopped: false, debugLog: [] };

    // Renderiza el texto como palabras con la línea por leer subrayada.
    var body = v.body;
    body.innerHTML = '';
    tracker.segments.forEach(function (seg, si) {
      var segEl = el('span', 'seg');
      segEl.dataset.seg = si;
      for (var i = seg.start; i < seg.end; i++) {
        var tok = tracker.tokens[i];
        var w = el('span', 'w', tok.word + ' ');
        w.dataset.idx = i;
        w.addEventListener('click', function () {
          if (!voice) return;
          voice.tracker.setPosition(+this.dataset.idx + 1);
          paintVoice();
        });
        segEl.appendChild(w);
      }
      body.appendChild(segEl);
      body.appendChild(document.createTextNode(' '));
    });
    btn.textContent = 'Detener';
    btn.onclick = function () { stopVoice(); };
    v.status.textContent = SR ? 'Escuchando… lee en voz alta.' : 'Sin reconocimiento de voz en este navegador: toca una palabra para saltar a ella.';
    paintVoice();

    if (!SR) return;
    pedirWakeLock();
    if (DEBUG_VOICE) {
      var dbgBtn = el('button', 'btn', 'Copiar registro');
      dbgBtn.type = 'button';
      dbgBtn.addEventListener('click', function () {
        var txt = JSON.stringify(voice.debugLog, null, 1);
        if (navigator.clipboard) navigator.clipboard.writeText(txt);
        v.status.textContent = 'Registro copiado (' + voice.debugLog.length + ' eventos).';
      });
      v.controls.appendChild(dbgBtn);
      voice.dbgBtn = dbgBtn;
    }
    var rec = new SR();
    voice.rec = rec;
    rec.lang = VOICE_LANG;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 3;
    rec.onresult = function (ev) {
      if (!voice || voice.stopped) return;
      voice.huboResultados = true;
      voice.fallosInmediatos = 0;
      var results = [];
      for (var i = 0; i < ev.results.length; i++) {
        var alts = [];
        for (var a = 0; a < ev.results[i].length; a++) alts.push(ev.results[i][a].transcript);
        results.push({
          transcript: alts[0] || '',
          alternatives: alts,
          isFinal: ev.results[i].isFinal,
          confidence: ev.results[i][0] ? ev.results[i][0].confidence : null
        });
      }
      voice.tracker.update(results);
      if (DEBUG_VOICE) {
        voice.debugLog.push({
          t: new Date().toISOString(), resultIndex: ev.resultIndex,
          results: results,
          cursor: voice.tracker.pos, committed: voice.tracker.committed
        });
      }
      paintVoice();
      if (voice.tracker.done()) {
        v.status.textContent = 'Lectura completada.';
        stopRec();
        var nextBtn = el('button', 'btn', 'Siguiente lectura');
        nextBtn.type = 'button';
        nextBtn.addEventListener('click', function () { gotoNextReading(card); });
        v.controls.appendChild(nextBtn);
        voice.nextBtn = nextBtn;
      }
    };
    rec.onerror = function (ev) {
      if (!voice) return;
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
        v.status.textContent = 'El micrófono no está permitido. Actívalo en los ajustes del navegador para usar el seguimiento por voz.';
        stopVoice();
      } else if (ev.error === 'network') {
        voice.reintentoRed = true; // onend reintenta con espera
      }
      // 'no-speech' y 'aborted': solo reinician en onend.
    };
    rec.onend = function () {
      if (!voice || voice.stopped || voice.tracker.done()) return;
      // Reinicio sin límite mientras la lectura esté activa; solo cuentan
      // los fallos inmediatos (< 1 s y sin resultados).
      var inmediato = Date.now() - voice.inicioRec < 1000 && !voice.huboResultados;
      voice.fallosInmediatos = inmediato ? voice.fallosInmediatos + 1 : 0;
      if (voice.fallosInmediatos >= 5) {
        v.status.textContent = 'El reconocimiento se detuvo. Toca «Seguir con la voz» para retomarlo.';
        return;
      }
      var espera = voice.reintentoRed ? 2000 : 250;
      voice.reintentoRed = false;
      setTimeout(function () {
        if (!voice || voice.stopped || voice.tracker.done()) return;
        voice.tracker.resetSession();
        voice.inicioRec = Date.now();
        voice.huboResultados = false;
        if (DEBUG_VOICE) voice.debugLog.push({ t: new Date().toISOString(), sessionStart: true, results: [] });
        try { rec.start(); } catch (e) { /* onend volverá a intentarlo */ }
      }, espera);
    };
    voice.inicioRec = Date.now();
    try { rec.start(); } catch (e) {
      v.status.textContent = 'No se pudo iniciar el reconocimiento en este navegador.';
    }
  }

  function stopRec() {
    if (voice && voice.rec) { try { voice.rec.stop(); } catch (e) {} }
  }

  function paintVoice() {
    if (!voice) return;
    var t = voice.tracker;
    var body = voice.v.body;
    var segIdx = t.currentSegmentIndex();
    var words = body.querySelectorAll('.w');
    words.forEach(function (w) {
      var i = +w.dataset.idx;
      w.classList.toggle('read', i < t.pos);
      w.classList.toggle('current', i === t.pos);
    });
    body.querySelectorAll('.seg').forEach(function (s) {
      s.classList.toggle('next-line', +s.dataset.seg === segIdx && !t.done());
    });
    voice.v.prog.style.width = Math.round(t.progress() * 100) + '%';
    // Auto-scroll suave: palabra actual en el tercio superior, salvo que
    // el usuario haya hecho scroll manual hace menos de 4 segundos.
    if (!t.done() && Date.now() - ultimoScrollManual > 4000) {
      var cur = body.querySelector('.w.current');
      if (cur) {
        var r = cur.getBoundingClientRect();
        if (r.top < window.innerHeight * 0.15 || r.top > window.innerHeight * 0.45) {
          window.scrollBy({ top: r.top - window.innerHeight / 3, behavior: 'smooth' });
          ultimoScrollManual = Date.now(); // no pelear con el propio scroll
        }
      }
    }
    if (!t.done() && SR) voice.v.status.textContent = 'Escuchando… ' + t.pos + ' de ' + t.total() + ' palabras.';
  }

  function gotoNextReading(card) {
    var idx = card._voice.index + 1;
    var all = card._voice.all;
    for (var i = idx; i < all.length; i++) {
      if (all[i].type !== 'psalm') {
        var next = $('reading-' + i);
        if (next) {
          next.scrollIntoView({ behavior: 'smooth', block: 'start' });
          var b = next.querySelector('.reading-head .btn-primary');
          if (b) b.click();
        }
        return;
      }
    }
  }

  function stopVoice() {
    if (!voice) return;
    voice.stopped = true;
    stopRec();
    var v = voice.v;
    var card = voice.card;
    if (voice.nextBtn && voice.nextBtn.parentNode) voice.nextBtn.parentNode.removeChild(voice.nextBtn);
    if (voice.dbgBtn && voice.dbgBtn.parentNode) voice.dbgBtn.parentNode.removeChild(voice.dbgBtn);
    if (wakeLock) { try { wakeLock.release(); } catch (e) {} wakeLock = null; }
    voice = null;
    // Restaura el texto plano de la lectura.
    var body = v.body;
    body.innerHTML = '';
    v.reading.text.split(/\n+/).forEach(function (para) {
      if (para.trim()) body.appendChild(el('p', null, para.trim()));
    });
    v.btn.textContent = 'Seguir con la voz';
    v.btn.onclick = function () { startVoice(card, v.reading, v.btn); };
    v.status.textContent = '';
    v.prog.style.width = '0';
  }

  // ---------- navegación ----------

  function updateNav() {
    $('nav-prev').disabled = !viewISO || !prevMassISO(viewISO);
    $('nav-next').disabled = !viewISO || !nextMassISO(viewISO);
  }
  function goTo(iso) {
    var day = cal[iso];
    if (!day) return;
    renderMass({ iso: iso, day: day, key: day.key, cycle: day.cycle, kind: 'today' });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // ---------- accesibilidad ----------

  var FONT_STEPS = ['1rem', '1.125rem', '1.25rem', '1.375rem', '1.5rem'];
  var settings = { font: 1, contrast: false, dyslexia: false, spacing: false, motion: false };

  function loadSettings() {
    try {
      var s = JSON.parse(localStorage.getItem('misa-dominica-a11y') || '{}');
      Object.keys(settings).forEach(function (k) { if (k in s) settings[k] = s[k]; });
    } catch (e) {}
  }
  function saveSettings() {
    try { localStorage.setItem('misa-dominica-a11y', JSON.stringify(settings)); } catch (e) {}
  }
  function applySettings() {
    document.documentElement.style.setProperty('--fs', FONT_STEPS[settings.font]);
    document.body.classList.toggle('high-contrast', !!settings.contrast);
    document.body.classList.toggle('dyslexia', !!settings.dyslexia);
    document.body.classList.toggle('spacing', !!settings.spacing);
    document.body.classList.toggle('reduce-motion', !!settings.motion);
    setSwitch('toggle-contrast', settings.contrast);
    setSwitch('toggle-dyslexia', settings.dyslexia);
    setSwitch('toggle-spacing', settings.spacing);
    setSwitch('toggle-motion', settings.motion);
  }
  function setSwitch(id, on) {
    var b = $(id);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
    b.textContent = on ? 'Encendido' : 'Apagado';
  }

  // ---------- inicio ----------

  function init() {
    loadSettings();
    applySettings();

    $('btn-a11y').addEventListener('click', function () {
      var p = $('a11y-panel');
      p.hidden = !p.hidden;
      this.setAttribute('aria-expanded', String(!p.hidden));
    });
    $('font-minus').addEventListener('click', function () {
      settings.font = Math.max(0, settings.font - 1); applySettings(); saveSettings();
    });
    $('font-plus').addEventListener('click', function () {
      settings.font = Math.min(FONT_STEPS.length - 1, settings.font + 1); applySettings(); saveSettings();
    });
    [['toggle-contrast', 'contrast'], ['toggle-dyslexia', 'dyslexia'], ['toggle-spacing', 'spacing'], ['toggle-motion', 'motion']].forEach(function (pair) {
      $(pair[0]).addEventListener('click', function () {
        settings[pair[1]] = !settings[pair[1]]; applySettings(); saveSettings();
      });
    });

    $('nav-prev').addEventListener('click', function () {
      var p = viewISO && prevMassISO(viewISO);
      if (p) goTo(p);
    });
    $('nav-next').addEventListener('click', function () {
      var n = viewISO && nextMassISO(viewISO);
      if (n) goTo(n);
    });
    $('nav-today').addEventListener('click', function () {
      var m = massFor(new Date());
      if (m) renderMass(m);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    loadJSON(DATA + 'calendario.json').then(function (c) {
      cal = c;
      var m = massFor(new Date());
      if (m) renderMass(m);
    }).catch(function () {
      $('cel-name').textContent = 'No se pudo cargar el calendario';
      $('cel-date').textContent = 'Revisa tu conexión y recarga la página.';
    });

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('sw.js').catch(function () {});
    }
  }

  // Expone la lógica de fechas para pruebas (node) y depuración.
  if (typeof window !== 'undefined') {
    window.MisaDominica = {
      massFor: massFor, nextMassISO: nextMassISO, prevMassISO: prevMassISO,
      _setCal: function (c) { cal = c; }
    };
  }

  document.addEventListener('DOMContentLoaded', init);
})();
