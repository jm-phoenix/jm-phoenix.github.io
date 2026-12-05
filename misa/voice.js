// voice.js — lógica pura del seguimiento por voz (sin DOM).
// Se puede probar en Node: `node -e "const V=require('./voice.js'); ..."`
// En el navegador expone window.VoiceTracker.
(function (root) {
  'use strict';

  // Normaliza una palabra para compararla: minúsculas, sin tildes ni signos.
  function normalize(word) {
    return (word || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9ñü]/g, '');
  }

  // Divide el texto en palabras conservando la forma original para mostrarla.
  function tokenize(text) {
    return text
      .split(/\s+/)
      .filter(Boolean)
      .map(function (w) { return { word: w, norm: normalize(w) }; });
  }

  // Divide el texto en segmentos ("líneas"): párrafos y luego oraciones.
  // Devuelve { tokens, segments } con índices de palabra por segmento.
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

  // Seguidor de lectura: avanza palabra por palabra según lo reconocido.
  // Ventana de 5 palabras: si una palabra no se entiende (ruido o mala
  // pronunciación), se salta y se sigue con la próxima. Nunca retrocede.
  function VoiceTracker(text, lookahead) {
    var parts = segmentText(text);
    this.tokens = parts.tokens;
    this.segments = parts.segments;
    this.pos = 0; // índice de la próxima palabra esperada
    this.lookahead = lookahead || 5;
  }

  VoiceTracker.prototype.total = function () { return this.tokens.length; };
  VoiceTracker.prototype.done = function () { return this.pos >= this.tokens.length; };
  VoiceTracker.prototype.progress = function () {
    if (!this.tokens.length) return 1;
    return this.pos / this.tokens.length;
  };

  // Índice del segmento ("línea") que contiene la palabra por leer.
  VoiceTracker.prototype.currentSegmentIndex = function () {
    for (var i = 0; i < this.segments.length; i++) {
      if (this.pos >= this.segments[i].start && this.pos < this.segments[i].end) return i;
    }
    return this.segments.length - 1;
  };

  // Alimenta palabras reconocidas (de un resultado parcial o final).
  // Devuelve true si la posición avanzó.
  VoiceTracker.prototype.advance = function (transcript) {
    var words = tokenize(transcript).map(function (t) { return t.norm; }).filter(Boolean);
    var moved = false;
    for (var w = 0; w < words.length; w++) {
      var word = words[w];
      var windowEnd = Math.min(this.pos + this.lookahead, this.tokens.length);
      for (var j = this.pos; j < windowEnd; j++) {
        if (this.tokens[j].norm && this.tokens[j].norm === word) {
          this.pos = j + 1;
          moved = true;
          break;
        }
      }
      // Sin coincidencia en la ventana: se ignora la palabra (ruido).
    }
    return moved;
  };

  VoiceTracker.prototype.reset = function () { this.pos = 0; };
  VoiceTracker.prototype.setPosition = function (i) {
    this.pos = Math.max(0, Math.min(i, this.tokens.length));
  };

  var api = { normalize: normalize, tokenize: tokenize, segmentText: segmentText, VoiceTracker: VoiceTracker };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.VoiceTracker = VoiceTracker;
    root.MisaVoice = api;
  }
})(typeof self !== 'undefined' ? self : this);
