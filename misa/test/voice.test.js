// Pruebas del seguimiento por voz: node test/voice.test.js
'use strict';
var assert = require('assert');
var V = require('../voice.js');
var n = 0;
function eq(a, b, msg) { assert.strictEqual(a, b, msg + ' (' + a + ' !== ' + b + ')'); n++; }
function ok(c, msg) { assert.ok(c, msg); n++; }

// Texto con «que» y «es» repetidos cerca.
var TEXTO = 'El Señor es mi pastor y nada me falta. ' +
  'Dichoso el hombre que confía en el Señor, porque el Señor es bueno ' +
  'y su misericordia es eterna. El que camina en la luz no tropieza, ' +
  'porque la luz es vida y la vida es de Dios. ' +
  'En el día tercero Dios hizo la tierra y vio que era bueno. ' +
  'Los cielos cuentan la gloria de Dios y el firmamento anuncia su obra.';
var toks = V.tokenize(TEXTO);
function idxOf(word, from) {
  for (var i = from || 0; i < toks.length; i++) if (toks[i].norm === word) return i;
  return -1;
}

// (a) el cursor cae en el «que» correcto (el segundo, tras «Dichoso el hombre»)
var t = new V.VoiceTracker(TEXTO);
t.update([{ transcript: 'el señor es mi pastor y nada me falta dichoso el hombre', isFinal: true }]);
eq(toks[t.pos].norm, 'que', '(a) cursor en el que correcto');
eq(t.pos, idxOf('que', 10), '(a) es el que de dichoso');

// (b) el mismo evento dos veces da la misma posición
var ev = [{ transcript: 'dichoso el hombre que confia en el señor porque el señor', isFinal: false }];
var p1 = (t.update(ev), t.pos), c1 = t.committed;
t.update(ev);
eq(t.pos, p1, '(b) idempotente pos');
eq(t.committed, c1, '(b) idempotente committed');

// (c) parcial y luego final del mismo texto no avanzan doble
var t2 = new V.VoiceTracker(TEXTO);
t2.update([{ transcript: 'el señor es mi pastor y nada', isFinal: false }]);
var pp = t2.pos;
t2.update([{ transcript: 'el señor es mi pastor y nada', isFinal: true }]);
eq(t2.pos, pp, '(c) final no avanza doble');
eq(t2.committed, t2.pos, '(c) final confirma completo');

// (d) transcript acumulado no avanza de más
var t3 = new V.VoiceTracker(TEXTO);
t3.update([{ transcript: 'el señor es mi pastor', isFinal: true }]);
t3.update([
  { transcript: 'el señor es mi pastor', isFinal: true },
  { transcript: 'el señor es mi pastor y nada me falta dichoso', isFinal: false }
]);
eq(t3.pos, idxOf('dichoso') + 1, '(d) acumulado no salta');

// (e) el reconocedor omite un «que» y el cursor sigue bien
var t4 = new V.VoiceTracker(TEXTO);
t4.setPosition(idxOf('dichoso'));
t4.update([{ transcript: 'dichoso el hombre confia en el señor porque el señor es bueno', isFinal: true }]);
eq(toks[t4.pos].norm, 'y', '(e) sigue tras omitir que');

// (f) palabra con contenido mal reconocida no pierde el hilo
var t5 = new V.VoiceTracker(TEXTO);
t5.update([{ transcript: 'el señor es mi pastor y nada me falta dichoso el ombre que confia', isFinal: true }]);
ok(t5.pos > idxOf('que', 10), '(f) ombre difuso no pierde hilo');

// (g) el lector se salta una oración y se relocaliza en <= 3 eventos
var t6 = new V.VoiceTracker(TEXTO);
t6.update([{ transcript: 'el señor es mi pastor y nada me falta', isFinal: true }]);
var salto = 'en el dia tercero dios hizo la tierra';
for (var i = 0; i < 3; i++) t6.update([
  { transcript: 'el señor es mi pastor y nada me falta', isFinal: true },
  { transcript: salto, isFinal: false }]);
eq(t6.pos, idxOf('tierra') + 1, '(g) relocalizado tras salto');

// (h) pausa sin eventos no mueve el cursor
var antes = t6.pos;
eq(t6.update([]), false, '(h) sin eventos no mueve');
eq(t6.pos, antes, '(h) cursor quieto');

// (i) invariante de avance máximo
var t7 = new V.VoiceTracker(TEXTO);
t7.update([{ transcript: 'el señor es mi pastor y nada me falta dichoso el hombre que confia en el señor porque el señor es bueno y su misericordia es eterna el que camina', isFinal: false }]);
ok(t7.pos - t7.committed <= 25 + 3, '(i) invariante cursor-committed');

// (j) tocar una palabra fija la posición
t7.setPosition(5);
eq(t7.pos, 5, '(j) setPosition pos');
eq(t7.committed, 5, '(j) setPosition committed');

// (k) números y s final aspirada
var t8 = new V.VoiceTracker(TEXTO);
t8.setPosition(idxOf('en', 40));
t8.update([{ transcript: 'en el dia 3 dios hizo la tierra y vio que era bueno los cielo cuentan la gloria', isFinal: true }]);
eq(t8.pos, idxOf('gloria') + 1, '(k) numero 3 y cielo sin s');

console.log('OK — ' + n + ' pruebas del seguimiento por voz');

// --- Ajuste v2: el cursor no va tarde ---
var ROM = 'Hermanos: Al que puede fortaleceros según el Evangelio que yo proclamo, ' +
  'predicando a Cristo Jesús, revelación del misterio mantenido en secreto durante ' +
  'siglos eternos y manifestado ahora en los escritos proféticos, dado a conocer ' +
  'por decreto del Dios eterno, para traer a todas las naciones a la obediencia ' +
  'de la fe al Dios, único sabio, por Jesucristo, la gloria por los siglos de los siglos. Amén';
var romToks = V.tokenize(ROM);
var tr = new V.VoiceTracker(ROM);
// Parciales palabra por palabra tras pausa: atraso máximo 1.
var parcial = '';
for (var w = 0; w < romToks.length; w++) {
  parcial += (parcial ? ' ' : '') + romToks[w].norm;
  tr.update([{ transcript: parcial, isFinal: false }]);
  ok(tr.pos >= w, 'v2 atraso <=1 en palabra ' + w + ' pos=' + tr.pos);
  ok(tr.pos <= w + 2, 'v2 adelanto <=1 en palabra ' + w + ' pos=' + tr.pos);
}
// Final corto con 1 palabra de contenido confirma («De la fe»).
var tr2 = new V.VoiceTracker(ROM);
var feIdx = romToks.findIndex(function (x) { return x.norm === 'obediencia'; });
tr2.setPosition(feIdx);
tr2.update([{ transcript: 'de la fe', isFinal: true }]);
eq(tr2.committed, feIdx + 4, 'v2 final De la fe confirma');
// Amén cierra la lectura.
tr2 = new V.VoiceTracker(ROM);
tr2.setPosition(romToks.length - 2);
tr2.update([{ transcript: 'siglos amen', isFinal: false }]);
eq(tr2.pos, romToks.length, 'v2 Amen lleva a total');
ok(tr2.done(), 'v2 done tras Amen');
console.log('OK v2 — atraso, final corto y Amén');

// --- Fixture real Rom 16, 25-27 (126 eventos, lectura de Jorge) ---
var fs = require('fs');
var log = JSON.parse(fs.readFileSync(__dirname + '/fixtures/rom16-25-27.json', 'utf8'));
var INTRO = 'Lectura de la carta del apóstol San Pablo a los romanos ';
var tf = new V.VoiceTracker(INTRO + ROM);
var hitos = { 18: 12, 22: 15, 37: 22, 65: 36, 97: 62, 118: 77 };
log.forEach(function (ev, i) {
  if (ev.sessionStart) tf.resetSession();
  tf.update(ev.results || []);
  ok(tf.pos >= ev.cursor, 'fixture evento ' + i + ' no va detrás de lo grabado');
  if (hitos[i] !== undefined) eq(tf.pos, hitos[i], 'fixture hito evento ' + i);
});
eq(tf.pos, 77, 'fixture termina en total');
ok(tf.done(), 'fixture done');
console.log('OK fixture — hitos 12/15/22/36/62/77');
