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

  // Palabras comunes que no sirven de ancla: artículos, preposiciones,
  // conjunciones, pronombres, demostrativos y formas de ser/estar/haber.
  // Si el seguimiento las igualara, saltaría de un «que» a otro «que»
  // o de un «de» a otro «de». Se ignoran en lo que se escucha y en el
  // texto: el seguimiento avanza solo por las palabras con contenido.
  // Formas ya normalizadas (sin tildes), como las devuelve normalize().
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

  // Seguidor de lectura: avanza palabra por palabra según lo reconocido.
  // Ventana de 5 palabras CON CONTENIDO: si una palabra no se entiende
  // (ruido o mala pronunciación), se salta y se sigue con la próxima.
  // Las palabras comunes no consumen ventana. Nunca retrocede.
  function VoiceTracker(text, lookahead) {
    var parts = segmentText(text);
    this.tokens = parts.tokens;
    this.segments = parts.segments;
    this.pos = 0; // índice de la próxima palabra esperada
    this.lookahead = lookahead || 5;
    this.skipStopwords(); // la posición descansa en una palabra con contenido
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

  // Mueve la posición por encima de las palabras comunes que siguen:
  // la posición siempre descansa en una palabra con contenido (o al final).
  VoiceTracker.prototype.skipStopwords = function () {
    while (this.pos < this.tokens.length && isStopword(this.tokens[this.pos].norm)) this.pos++;
  };

  // Alimenta palabras reconocidas (de un resultado parcial o final).
  // Devuelve true si la posición avanzó. Las palabras comunes del
  // reconocimiento se ignoran: solo las palabras con contenido intentan
  // igualar, dentro de una ventana de 5 palabras con contenido.
  VoiceTracker.prototype.advance = function (transcript) {
    var words = tokenize(transcript).map(function (t) { return t.norm; }).filter(Boolean);
    var moved = false;
    for (var w = 0; w < words.length; w++) {
      var word = words[w];
      if (isStopword(word)) continue;
      var count = 0;
      for (var j = this.pos; j < this.tokens.length && count < this.lookahead; j++) {
        if (isStopword(this.tokens[j].norm)) continue;
        count++;
        if (this.tokens[j].norm === word) {
          this.pos = j + 1;
          this.skipStopwords();
          moved = true;
          break;
        }
      }
      // Sin coincidencia en la ventana: se ignora la palabra (ruido).
    }
    return moved;
  };

  VoiceTracker.prototype.reset = function () { this.pos = 0; this.skipStopwords(); };
  VoiceTracker.prototype.setPosition = function (i) {
    this.pos = Math.max(0, Math.min(i, this.tokens.length));
    this.skipStopwords();
  };

  var api = { normalize: normalize, tokenize: tokenize, segmentText: segmentText, VoiceTracker: VoiceTracker, isStopword: isStopword };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.VoiceTracker = VoiceTracker;
    root.MisaVoice = api;
  }
})(typeof self !== 'undefined' ? self : this);
