// voice.js — lógica pura del seguimiento por voz (sin DOM).
// Alineación de secuencia: la hipótesis completa del reconocedor se alinea
// contra el texto conocido (programación dinámica semi-global), en vez de
// emparejar palabra por palabra. Así las palabras comunes («que», «es»)
// también se resaltan, y el contexto desambigua cuál «que» toca.
// Se puede probar en Node: `node test/voice.test.js`
// En el navegador expone window.VoiceTracker y window.MisaVoice.
(function (root) {
  'use strict';

  var CONFIG = {
    hypMaxWords: 25,        // últimas palabras de la hipótesis que se alinean
    windowBack: 10,         // ventana del texto: committed - windowBack
    windowForward: 30,      // ... a committed + hyp + windowForward
    weightStop: 0.3,        // peso de palabra común
    weightContent: 1.0,     // peso de palabra con contenido
    weightRare: 1.5,        // palabra larga (>= rareLen) o poco frecuente
    rareLen: 8,
    simThreshold: 0.75,     // similitud mínima para contar como coincidencia
    subPenalty: 0.5,        // sustitución: -subPenalty * peso
    extraPenalty: 0.3,      // palabra extra del reconocedor
    extraStopPenalty: 0.1,  // ... si es común
    skipPenalty: 0.3,       // palabra del texto omitida: -skipPenalty * peso
    skipStopPenalty: 0.05,  // ... si es común (valor absoluto, no por peso)
    minContentMatches: 2,   // confianza: coincidencias con contenido mínimas
    minAlignedRatio: 0.6,   // confianza: fracción del peso alineado
    confirmLag: 3,          // en parciales se confirma hasta cursor - confirmLag
    relocFailEvents: 2,     // eventos sin alinear antes de relocalizar
    relocMinWords: 4,       // palabras mínimas para contar un fallo
    relocTailWords: 8,      // últimas palabras usadas al buscar en todo el texto
    relocMargin: 1.5        // ventaja mínima del mejor lugar sobre el segundo
  };

  function normalize(word) {
    return (word || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9ñü]/g, '');
  }

  function tokenize(text) {
    return text.split(/\s+/).filter(Boolean)
      .map(function (w) { return { word: w, norm: normalize(w) }; });
  }

  function segmentText(text) {
    var tokens = tokenize(text);
    var segments = [];
    var idx = 0;
    var paras = text.split(/\n+/);
    for (var p = 0; p < paras.length; p++) {
      var para = paras[p];
      if (!para.trim()) continue;
      var sents = para.match(/[^.!?]+[.!?]+["»”)]*\s*|[^.!?]+$/g) || [para];
      for (var s = 0; s < sents.length; s++) {
        var n = tokenize(sents[s]).length;
        if (n === 0) continue;
        segments.push({ text: sents[s].trim(), start: idx, end: idx + n });
        idx += n;
      }
    }
    return { tokens: tokens, segments: segments };
  }

  // Palabras comunes: SOLO pesan menos en la alineación; ya no se ignoran.
  var STOPWORDS = new Set([
    'el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas', 'lo', 'al', 'del',
    'a', 'ante', 'bajo', 'con', 'contra', 'de', 'desde', 'durante', 'en',
    'entre', 'hacia', 'hasta', 'para', 'por', 'segun', 'sin', 'sobre', 'tras',
    'mediante', 'via',
    'y', 'e', 'o', 'u', 'ni', 'pero', 'mas', 'aunque', 'sino', 'pues',
    'porque', 'como', 'cuando', 'donde', 'si', 'no', 'que', 'cual', 'cuales',
    'quien', 'quienes', 'cuyo', 'cuya', 'cuyos', 'cuyas', 'cuanto', 'cuanta',
    'cuantos', 'cuantas', 'mientras', 'luego', 'entonces', 'asi', 'tambien',
    'tampoco', 'muy', 'menos', 'tan', 'tanto', 'tanta', 'tantos', 'tantas',
    'ya', 'aun', 'todavia', 'siempre', 'nunca', 'jamas', 'hoy', 'ayer',
    'manana', 'ahora', 'despues', 'antes', 'pronto', 'tarde', 'temprano',
    'aqui', 'ahi', 'alli', 'alla', 'aca', 'lejos', 'cerca', 'encima',
    'debajo', 'delante', 'detras', 'dentro', 'fuera', 'arriba', 'abajo',
    'ademas', 'incluso', 'solo', 'solamente', 'unicamente', 'cada', 'todo',
    'todos', 'toda', 'todas', 'otro', 'otra', 'otros', 'otras', 'mismo',
    'misma', 'mismos', 'mismas', 'alguno', 'alguna', 'algunos', 'algunas',
    'ninguno', 'ninguna', 'ningunos', 'ningunas', 'mucho', 'mucha', 'muchos',
    'muchas', 'poco', 'poca', 'pocos', 'pocas', 'bastante', 'varios',
    'varias', 'cierto', 'cierta', 'ciertos', 'ciertas', 'tal', 'tales',
    'cualquiera', 'cualesquiera', 'nada', 'nadie', 'alguien', 'algo',
    'yo', 'tu', 'el', 'ella', 'nosotros', 'nosotras', 'vosotros', 'vosotras',
    'ellos', 'ellas', 'me', 'te', 'se', 'nos', 'os', 'le', 'les', 'mi', 'mis',
    'tu', 'tus', 'su', 'sus', 'mio', 'mia', 'mios', 'mias', 'tuyo', 'tuya',
    'tuyos', 'tuyas', 'suyo', 'suya', 'suyos', 'suyas', 'nuestro', 'nuestra',
    'nuestros', 'nuestras', 'vuestro', 'vuestra', 'vuestros', 'vuestras',
    'este', 'esta', 'estos', 'estas', 'ese', 'esa', 'esos', 'esas', 'aquel',
    'aquella', 'aquellos', 'aquellas', 'conmigo', 'contigo', 'consigo',
    'ser', 'soy', 'eres', 'es', 'somos', 'sois', 'son', 'era', 'eras', 'eramos', 'erais', 'eran', 'fui',
    'fuiste', 'fue', 'fuimos', 'fuisteis', 'fueron', 'sere', 'seras', 'sera',
    'seremos', 'sereis', 'seran', 'seria', 'serias', 'seriamos', 'seriais',
    'serian', 'sea', 'seas', 'seamos', 'seais', 'sean', 'fuera', 'fueras',
    'fueramos', 'fuerais', 'fueran', 'fuese', 'fueses', 'fuesemos', 'fueseis',
    'fuesen', 'siendo', 'sido',
    'estar', 'estoy', 'estas', 'esta', 'estamos', 'estais', 'estan', 'estaba',
    'estabas', 'estabamos', 'estabais', 'estaban', 'estare', 'estaras',
    'estara', 'estaremos', 'estareis', 'estaran', 'estaria', 'estarias',
    'estariamos', 'estariais', 'estarian', 'este', 'estes', 'estemos',
    'esteis', 'esten', 'estuviera', 'estuvieras', 'estuvieramos',
    'estuvierais', 'estuvieran', 'estuviese', 'estuvieses', 'estuviesemos',
    'estuvieseis', 'estuviesen', 'estando', 'estado',
    'haber', 'he', 'has', 'ha', 'hemos', 'habeis', 'han', 'habia', 'habias',
    'habiamos', 'habiais', 'habian', 'habre', 'habras', 'habra', 'habremos',
    'habreis', 'habran', 'habria', 'habrias', 'habriamos', 'habriais',
    'habrian', 'haya', 'hayas', 'hayamos', 'hayais', 'hayan', 'hubiera',
    'hubieras', 'hubieramos', 'hubierais', 'hubieran', 'hubiese', 'hubieses',
    'hubiesemos', 'hubieseis', 'hubiesen', 'habiendo', 'habido', 'hay'
  ]);

  function isStopword(norm) { return STOPWORDS.has(norm); }

  // Clave fonética boricua: ll->y, v->b, z/c(e,i)->s, qu/c->k, h muda,
  // g(e,i)/j->x, s final aspirada (se quita).
  function phonetic(norm) {
    var w = norm;
    w = w.replace(/ll/g, 'y');
    w = w.replace(/qu/g, 'k').replace(/c([ei])/g, 's$1').replace(/c/g, 'k');
    w = w.replace(/z/g, 's');
    w = w.replace(/v/g, 'b');
    w = w.replace(/g([ei])/g, 'x$1').replace(/j/g, 'x');
    w = w.replace(/h/g, '');
    w = w.replace(/s$/, '');
    return w;
  }

  function levenshtein(a, b) {
    var m = a.length, n = b.length;
    if (!m) return n;
    if (!n) return m;
    var prev = [], cur = [], i, j;
    for (j = 0; j <= n; j++) prev[j] = j;
    for (i = 1; i <= m; i++) {
      cur[0] = i;
      for (j = 1; j <= n; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1,
          prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      var t = prev; prev = cur; cur = t;
    }
    return prev[n];
  }

  function similarity(a, b) {
    if (a === b) return 1;
    var pa = phonetic(a), pb = phonetic(b);
    if (pa === pb) return 0.95;
    var max = Math.max(pa.length, pb.length);
    if (!max) return 0;
    return 1 - levenshtein(pa, pb) / max;
  }

  // Enteros 0-9999 a palabras en español (la hipótesis trae "3", el texto "tres").
  var UNITS = ['cero','uno','dos','tres','cuatro','cinco','seis','siete','ocho','nueve',
    'diez','once','doce','trece','catorce','quince','dieciseis','diecisiete','dieciocho','diecinueve',
    'veinte','veintiuno','veintidos','veintitres','veinticuatro','veinticinco','veintiseis',
    'veintisiete','veintiocho','veintinueve'];
  var TENS = ['','','','treinta','cuarenta','cincuenta','sesenta','setenta','ochenta','noventa'];
  var HUNDREDS = ['','ciento','doscientos','trescientos','cuatrocientos','quinientos',
    'seiscientos','setecientos','ochocientos','novecientos'];
  function numberWords(n) {
    if (n < 30) return [UNITS[n]];
    if (n < 100) {
      var t = Math.floor(n / 10), u = n % 10;
      return u ? [TENS[t], 'y', UNITS[u]] : [TENS[t]];
    }
    if (n === 100) return ['cien'];
    if (n < 1000) {
      var h = Math.floor(n / 100), r = n % 100;
      return r ? [HUNDREDS[h]].concat(numberWords(r)) : [HUNDREDS[h]];
    }
    var th = Math.floor(n / 1000), rest = n % 1000;
    var head = th === 1 ? ['mil'] : numberWords(th).concat(['mil']);
    return rest ? head.concat(numberWords(rest)) : head;
  }

  // Palabras de la hipótesis normalizadas, con números convertidos.
  function hypWords(transcript) {
    var out = [];
    tokenize(transcript || '').forEach(function (t) {
      if (!t.norm) return;
      if (/^\d+$/.test(t.norm)) {
        var n = parseInt(t.norm, 10);
        if (n <= 9999) { out = out.concat(numberWords(n)); return; }
      }
      out.push(t.norm);
    });
    return out;
  }

  function weightOf(norm) {
    if (isStopword(norm)) return CONFIG.weightStop;
    return norm.length >= CONFIG.rareLen ? CONFIG.weightRare : CONFIG.weightContent;
  }

  // Alineación semi-global: inicio libre en el texto (primera fila en 0),
  // fin libre (máximo de la última fila). hyp: normas; toks: tokens del texto
  // (con .norm y .idx global). Devuelve puntaje, última palabra coincidente
  // (índice global), coincidencias con contenido y peso alineado/total.
  function align(hyp, toks) {
    var n = hyp.length, m = toks.length;
    var NEG = -1e9;
    var dp = [], bt = [], i, j;
    for (i = 0; i <= n; i++) { dp.push(new Array(m + 1)); bt.push(new Array(m + 1)); }
    for (j = 0; j <= m; j++) { dp[0][j] = 0; bt[0][j] = 'S'; } // inicio libre
    for (i = 1; i <= n; i++) {
      dp[i][0] = dp[i - 1][0] - (isStopword(hyp[i - 1]) ? CONFIG.extraStopPenalty : CONFIG.extraPenalty);
      bt[i][0] = 'E';
    }
    for (i = 1; i <= n; i++) {
      for (j = 1; j <= m; j++) {
        var w = weightOf(toks[j - 1].norm);
        var sim = similarity(hyp[i - 1], toks[j - 1].norm);
        var diag = dp[i - 1][j - 1] + (sim >= CONFIG.simThreshold
          ? w * sim : -CONFIG.subPenalty * w);
        var extra = dp[i - 1][j] - (isStopword(hyp[i - 1]) ? CONFIG.extraStopPenalty : CONFIG.extraPenalty);
        var skip = dp[i][j - 1] - (isStopword(toks[j - 1].norm) ? CONFIG.skipStopPenalty : CONFIG.skipPenalty * w);
        var best = diag, move = 'D';
        if (extra > best) { best = extra; move = 'E'; }
        if (skip > best) { best = skip; move = 'K'; }
        dp[i][j] = best; bt[i][j] = move;
      }
    }
    var bestJ = 0;
    for (j = 1; j <= m; j++) if (dp[n][j] > dp[n][bestJ]) bestJ = j;
    // Retroceso: recoger coincidencias.
    var matched = [], contentMatches = 0, alignedWeight = 0, totalWeight = 0;
    i = n; j = bestJ;
    while (i > 0 && j > 0) {
      var mv = bt[i][j];
      if (mv === 'D') {
        var sim2 = similarity(hyp[i - 1], toks[j - 1].norm);
        var w2 = weightOf(toks[j - 1].norm);
        totalWeight += w2;
        if (sim2 >= CONFIG.simThreshold) {
          matched.push(toks[j - 1].idx);
          alignedWeight += w2 * sim2;
          if (!isStopword(toks[j - 1].norm)) contentMatches++;
        }
        i--; j--;
      } else if (mv === 'E') { i--; }
      else { j--; } // 'K' omisión o 'S' inicio libre
    }
    matched.reverse();
    return {
      score: dp[n][bestJ],
      lastMatched: matched.length ? matched[matched.length - 1] : -1,
      firstMatched: matched.length ? matched[0] : -1,
      contentMatches: contentMatches,
      ratio: totalWeight ? alignedWeight / totalWeight : 0,
      matched: matched
    };
  }

  // Confianza según distancia del salto desde lo confirmado:
  // 0-2: basta 1 coincidencia (aunque sea común); 3-8: 1 con contenido;
  // >8: >=2 con contenido. Finales: >=1 con contenido confirma.
  function confident(a, committed, isFinal) {
    if (!a || a.lastMatched < 0 || !a.matched.length) return false;
    if (isFinal) return a.contentMatches >= 1;
    var salto = Math.abs((a.lastMatched + 1) - (committed || 0));
    if (salto <= 2) return a.matched.length >= 1;
    if (salto <= 8) return a.contentMatches >= 1 && a.ratio >= CONFIG.minAlignedRatio;
    return a.contentMatches >= CONFIG.minContentMatches &&
      a.ratio >= CONFIG.minAlignedRatio;
  }

  function VoiceTracker(text) {
    var parts = segmentText(text);
    this.tokens = parts.tokens;
    this.segments = parts.segments;
    this.committed = 0;
    this.cursor = 0;
    this.pos = 0;
    this.confirmedFinals = 0;
    this.failStreak = 0;
    this.relocCandidate = null;
    this._syncPos();
  }

  VoiceTracker.prototype.total = function () { return this.tokens.length; };
  VoiceTracker.prototype.done = function () { return this.cursor >= this.tokens.length; };
  VoiceTracker.prototype.progress = function () {
    return this.tokens.length ? this.cursor / this.tokens.length : 1;
  };
  VoiceTracker.prototype.currentSegmentIndex = function () {
    for (var i = 0; i < this.segments.length; i++) {
      if (this.cursor >= this.segments[i].start && this.cursor < this.segments[i].end) return i;
    }
    return this.segments.length - 1;
  };

  // El cursor nunca descansa en un token sin norma (signo suelto).
  VoiceTracker.prototype._realIndex = function (i) {
    i = Math.max(0, Math.min(i, this.tokens.length));
    while (i < this.tokens.length && !this.tokens[i].norm) i++;
    return i;
  };
  VoiceTracker.prototype._syncPos = function () {
    this.cursor = this._realIndex(this.cursor);
    if (this.committed > this.cursor) this.committed = this.cursor;
    this.pos = this.cursor;
  };

  VoiceTracker.prototype.setPosition = function (i) {
    this.committed = this.cursor = this._realIndex(i);
    this.failStreak = 0;
    this.relocCandidate = null;
    this._syncPos();
  };
  VoiceTracker.prototype.reset = function () {
    this.committed = this.cursor = 0;
    this.confirmedFinals = 0;
    this.failStreak = 0;
    this.relocCandidate = null;
    this._syncPos();
  };
  // Nueva sesión del reconocedor: ev.results empieza de nuevo.
  VoiceTracker.prototype.resetSession = function () { this.confirmedFinals = 0; };

  VoiceTracker.prototype._window = function (hypLen) {
    var from = Math.max(0, this.committed - CONFIG.windowBack);
    var to = Math.min(this.tokens.length,
      this.committed + hypLen + CONFIG.windowForward);
    var toks = [];
    for (var i = from; i < to; i++) {
      if (this.tokens[i].norm) toks.push({ norm: this.tokens[i].norm, idx: i });
    }
    return toks;
  };

  // Alinea una hipótesis (con alternativas) en la ventana actual.
  VoiceTracker.prototype._alignHyp = function (alternatives) {
    var best = null;
    for (var a = 0; a < alternatives.length; a++) {
      var words = alternatives[a].slice(-CONFIG.hypMaxWords);
      if (!words.length) continue;
      var r = align(words, this._window(words.length));
      r.hypLen = words.length;
      if (!best || r.score > best.score) best = r;
    }
    return best;
  };

  // Relocalización global: últimas palabras contra todo el texto.
  VoiceTracker.prototype._relocalize = function (words) {
    var tail = words.slice(-CONFIG.relocTailWords);
    var toks = [];
    for (var i = 0; i < this.tokens.length; i++) {
      if (this.tokens[i].norm) toks.push({ norm: this.tokens[i].norm, idx: i });
    }
    // Mejor y segundo mejor por posición de fin (separados > 10 palabras).
    var ends = [];
    for (var end = tail.length; end <= toks.length; end++) {
      var slice = toks.slice(Math.max(0, end - tail.length - 6), end);
      var r = align(tail, slice);
      if (r.lastMatched >= 0) ends.push({ pos: r.lastMatched + 1, score: r.score, r: r });
    }
    ends.sort(function (x, y) { return y.score - x.score; });
    if (!ends.length || ends[0].r.contentMatches < CONFIG.minContentMatches) return false;
    var second = null;
    for (var k = 1; k < ends.length; k++) {
      if (Math.abs(ends[k].pos - ends[0].pos) > 10) { second = ends[k]; break; }
    }
    if (second && ends[0].score - second.score < CONFIG.relocMargin) return false;
    var cand = ends[0].pos;
    if (this.relocCandidate !== null && Math.abs(cand - this.relocCandidate) <= 2) {
      this.committed = this.cursor = cand;
      this.failStreak = 0;
      this.relocCandidate = null;
      this._syncPos();
      return true;
    }
    this.relocCandidate = cand;
    return false;
  };

  // Procesa una hipótesis. isFinal confirma hasta el cursor; parcial
  // confirma hasta cursor - confirmLag. Devuelve true si el cursor se movió.
  VoiceTracker.prototype._feed = function (alternatives, isFinal) {
    var words = alternatives[0] || [];
    if (!words.length) return false;
    var before = this.cursor;
    var a = this._alignHyp(alternatives);
    // Alineación confiada pero detrás de lo confirmado: no es progreso,
    // cuenta como fallo (posible salto del lector -> relocalizar).
    if (a && confident(a, this.committed, isFinal) && a.lastMatched + 1 > this.committed) {
      this.failStreak = 0;
      this.relocCandidate = null;
      var target = a.lastMatched + 1;
      // Tope de avance solo con evidencia débil (<2 con contenido).
      if (a.contentMatches < 2) {
        target = Math.min(target, this.committed + a.hypLen + CONFIG.confirmLag);
      }
      target = Math.max(target, this.committed);
      this.cursor = target;
      // Fin: en las últimas 2 palabras, coincidir con la última cierra.
      if (this.cursor >= this.tokens.length - 2 &&
          a.matched.indexOf(this.tokens.length - 1) >= 0) {
        this.cursor = this.tokens.length;
      }
      var confirmTo = isFinal ? this.cursor : target - CONFIG.confirmLag;
      if (confirmTo > this.committed) this.committed = confirmTo;
      this._syncPos();
      return this.cursor !== before;
    }
    // Sin confianza: no mover; contar fallos para relocalizar.
    if (words.length >= CONFIG.relocMinWords) {
      this.failStreak++;
      if (this.failStreak >= CONFIG.relocFailEvents) {
        if (this._relocalize(words)) return this.cursor !== before;
      }
    }
    return false;
  };

  // results: lista completa de ev.results como {transcript, isFinal,
  // alternatives?: [transcript,...]}. Idempotente: el mismo evento dos
  // veces da la misma posición.
  VoiceTracker.prototype.update = function (results) {
    var moved = false;
    var i;
    // Finales nuevos, en orden: se confirman completos.
    for (i = this.confirmedFinals; i < results.length; i++) {
      if (!results[i].isFinal) break;
      var alts = (results[i].alternatives && results[i].alternatives.length
        ? results[i].alternatives : [results[i].transcript]).map(hypWords);
      if (this._feed(alts, true)) moved = true;
      this.confirmedFinals = i + 1;
    }
    // Hipótesis parcial: resultados aún no confirmados.
    var partialAlts = null;
    for (i = this.confirmedFinals; i < results.length; i++) {
      var alts2 = (results[i].alternatives && results[i].alternatives.length
        ? results[i].alternatives : [results[i].transcript]).map(hypWords);
      if (!partialAlts) partialAlts = alts2;
      else {
        // Concatenar por índice de alternativa (la 0 manda si faltan).
        partialAlts = partialAlts.map(function (base, ai) {
          return base.concat(alts2[ai] || alts2[0] || []);
        });
      }
    }
    if (partialAlts && this._feed(partialAlts, false)) moved = true;
    return moved;
  };

  // Compatibilidad: alimentar un transcript suelto como parcial.
  VoiceTracker.prototype.advance = function (transcript) {
    return this._feed([hypWords(transcript)], false);
  };

  var api = {
    CONFIG: CONFIG, normalize: normalize, tokenize: tokenize,
    segmentText: segmentText, VoiceTracker: VoiceTracker,
    isStopword: isStopword, phonetic: phonetic, similarity: similarity,
    hypWords: hypWords, align: align
  };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.VoiceTracker = VoiceTracker;
    root.MisaVoice = api;
  }
})(typeof self !== 'undefined' ? self : this);
