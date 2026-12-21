// Reproduce un registro JSON de depuración (?debug=1) y muestra el cursor
// por evento. Uso: node test/replay.js registro.json "texto de la lectura"
// El registro es una lista de eventos {t, resultIndex, results:[{transcript,
// isFinal, confidence}], cursor, committed} tal como los guarda app.js.
'use strict';
var fs = require('fs');
var V = require('../voice.js');
var log = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
var tracker = new V.VoiceTracker(process.argv[3] || '');
log.forEach(function (ev, i) {
  if (ev.sessionStart) tracker.resetSession();
  tracker.update(ev.results || []);
  var word = tracker.tokens[tracker.pos] ? tracker.tokens[tracker.pos].word : '(fin)';
  console.log(i, ev.t || '', 'cursor=' + tracker.pos, 'committed=' + tracker.committed,
    'próxima: ' + word,
    (ev.cursor !== undefined && ev.cursor !== tracker.pos) ? '  [grabado: ' + ev.cursor + ']' : '');
});
