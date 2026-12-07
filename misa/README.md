# Misa Dominica

Lecturas de la misa dominical y festiva de Puerto Rico, con seguimiento por voz.

Vive en `https://git.inriris.com/misa/`. Página estática: sin servidor, funciona
sin internet tras la primera carga (service worker).

## Qué hace (v1)

- Muestra la misa que toca: domingos, sábados después de las 6:00 p. m.
  (vigilia), Nochebuena (24 dic después de las 6:00 p. m.), Vigilia Pascual
  (Sábado Santo después de las 6:00 p. m.) y días festivos litúrgicos.
  Otros días muestra la próxima misa.
- Navegación a la misa anterior / siguiente y botón «Hoy».
- Seguimiento por voz (Web Speech API): resalta el texto mientras se
  proclama, avanza palabra por palabra, subraya la línea por leer y se
  recupera con una ventana de 5 palabras si una se pierde por ruido o mala
  pronunciación. Nunca retrocede. El salmo queda fuera del seguimiento.
- Accesibilidad (base WCAG 2.1 AA): tamaño de letra, alto contraste, letra
  para dislexia (OpenDyslexic, OFL), más espacio entre líneas, reducir
  movimiento. Los ajustes se guardan en el dispositivo.
- Cinta del responso: si el salmo trae el campo `response` en los datos,
  se muestra en una cinta fija bajo el título «Salmo responsorial»,
  visible durante todo el salmo y que se va sola al llegar a la siguiente
  lectura. Sin `response` no se muestra nunca vacía. Solo 8 de los 234
  salmos traen el responso en la fuente de la diócesis (los demás se
  rellenan desde el misal, sin inventar texto); el script que los extrajo
  es `fill_responses.py`.

## Datos

- **Calendario:** Romcal v3 (`romcal@dev` + `@romcal/calendar.puerto-rico`),
  generado para 2026–2035 (3.652 días) en `data/calendario.json`.
  Opciones verificadas contra la Diócesis de Caguas: en Puerto Rico la
  **Epifanía es el 6 de enero** (no se traslada al domingo), Ascensión y
  Corpus Christi sí caen en domingo. El plugin de Romcal traía
  `epiphanyOnSunday: true` y se corrigió a `false`.
- **Lecturas:** Diócesis de Caguas, `misa-en-varios-idiomas/` (textos de la
  Conferencia Episcopal Española), ciclos A, B y C en
  `data/ciclo-a.json`, `data/ciclo-b.json`, `data/ciclo-c.json`
  (220 celebraciones, 896 lecturas). Huecos de la tabla rellenados desde el
  archivo diario de la misma diócesis (2025–2026) y copias entre ciclos
  para las fiestas sin ciclo.
- **Huecos sin fuente en v1** (la app lo dice claro, con enlace a la
  diócesis, sin inventar texto): X y XI domingo del Tiempo Ordinario y
  XXXI y VIII del ciclo B; XXXI del ciclo A; Transfiguración en A y B.
- Los scripts de generación viven fuera del repo
  (`~/workspace/misa-build/`: `calendario/generate.js`, `parse.py`,
  `parse_diaria.py`, `merge.py`, `gap-analysis.py`).

## Actualizar

- **Cambios de código:** subir `CACHE` en `sw.js` (v1 → v2 → v3…) en cada
  cambio, si no el navegador sirve la versión vieja para siempre.
- **Nuevas lecturas / correcciones:** re-correr la extracción y volver a
  subir los JSON de `data/`.
- **Calendario:** regenerar con `calendario/generate.js` cuando se acerque
  el fin de la cobertura (diciembre 2035).

## Atribución

Textos: Diócesis de Caguas (Conferencia Episcopal Española).
Calendario litúrgico: Romcal, calendario de Puerto Rico.
Fuente para dislexia: OpenDyslexic (Open Font License).
