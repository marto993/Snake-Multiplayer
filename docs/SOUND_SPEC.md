# Sonido: efectos, música de cada pantalla y mezcla

Este documento define cómo suena el juego: ocho efectos, una música con ritmo para cada pantalla y las reglas que deciden qué se oye, a qué volumen y de qué lado. Todo se sintetiza en el navegador con Web Audio; no hay archivos de audio. El servidor no cambió: cada evento ya llegaba con lo que el sonido necesita.

El código está en `public/js/audio/`, repartido en cuatro archivos. Dos son lógica pura y tienen pruebas en Node (`mix.js` y `score.js`); los otros dos solo corren en un navegador (`engine.js` y `sound.js`). El panel de volumen está aparte, en `public/js/ui/sound-panel.js`.

## Decisiones de fondo

**Sintetizado, sin archivos.** `public/` no tiene ningún binario: todo lo que se ve se dibuja por código, y el sonido sigue la misma regla. No suma archivos ni licencias, no toca la CSP, cada sonido se puede variar en vivo (la altura, el paneo) y se puede medir sin escucharlo. Cada efecto es una receta de `engine.js`; si alguno necesitara un timbre que la síntesis no da, se puede cambiar esa receta por una muestra sin tocar el resto.

**Carácter.** Lo que se oye al pasar a audio las señales de radio del espacio: el disparo es un silbido que baja, comer es un chirrido que sube y los avisos son pulsos. Toda la salida pasa por un filtro que le quita brillo y lleva algo de cola. Quedan afuera el chiptune y los arpegios de sintetizador con onda de sierra.

**Una sola tonalidad.** Efectos y música salen de la pentatónica mayor de la (la, si, do#, mi, fa#). Cualquier efecto cae bien sobre cualquier música, en cualquier momento.

**Pocos efectos.** Son ocho. Una primera versión tenía quince (un sonido por poder, portal, corona, acierto distinto del impacto, derrota) y resultó demasiada variedad para un juego de este tamaño. Los eventos que no tienen sonido propio usan uno de los ocho o quedan en silencio.

**Música con ritmo en todas las pantallas.** Se probaron antes dos fondos sin ritmo y se descartaron. El primero era un zumbido grave continuo con ruido filtrado, que cansaba al rato. El segundo eran notas largas y sueltas, distintas en cada pantalla: funcionaban solas, pero junto a la música de la partida, que ya tenía ritmo, los menús quedaban desparejos.

## Los ocho efectos

Cada efecto es una función de `PATCHES` (`public/js/audio/engine.js:205`). Las frecuencias y tiempos son los del código.

- **Disparo** (`disparo`). Al disparar, con o sin abanico. Ruido de banda angosta y un seno tenue que bajan juntos de 2900 a 620 Hz en 170 ms, con un golpe grave corto. La altura varía un 5 % al azar para que dos disparos seguidos no suenen idénticos.
- **Comer** (`comer`). Cuando come la serpiente propia. Un seno que sube de 546 a 880 Hz en 55 ms y se apaga en 160 ms. Siempre la misma nota.
- **Impacto** (`impacto`). El mismo al dar y al recibir. Un triángulo que cae de 260 a 55 Hz, un chasquido de ruido y un soplo de ruido que se cierra en 300 ms.
- **Eliminación** (`eliminacion`). Cuando una serpiente queda fuera. Un tono que cae tres octavas en un segundo, con un temblor que se frena de 17 a 5 Hz, y la cola más larga de todos.
- **Poder** (`poder`). Al tomar cualquiera de los tres consumibles y cuando el escudo propio bloquea un disparo. Tres notas (mi, la, do#) a 75 ms una de otra.
- **Pulso** (`pulso`). La cuenta regresiva y los últimos 10 segundos. Un seno de 440 Hz de 240 ms con un toque de ruido. Con `high` es "¡Ya!": el mismo una octava arriba, más largo y al 72 % del nivel, porque más agudo se percibe más fuerte.
- **Final** (`final`). Al terminar la partida, igual para todos. Un arpegio que sube sobre el acorde de la y queda sonando casi dos segundos sobre un la grave.
- **Clic** (`clic`). Botones, enlaces y opciones de la interfaz. Un seno de 880 Hz de 60 ms.

Quedan en silencio el portal, la corona, el aviso del frenesí, los proyectiles que se pierden y las comidas y poderes de los rivales.

## Mezcla de los efectos de la partida

`SoundMix.frame(data, me, width)` (`public/js/audio/mix.js:48`) recibe un `gameLogicFrame` y devuelve los sonidos de ese frame. Lo propio suena a pleno y casi al centro; lo ajeno, más bajo y del lado donde ocurre.

| Evento | Volumen | Paneo |
|---|---|---|
| Mi disparo, mi comida, me pegan, tomo un poder | 1 | hasta 0,25 |
| Mi escudo bloquea un disparo | 0,7 | hasta 0,25 |
| Le pego a un rival | 0,8 | hasta 0,7 |
| Disparo de un rival | 0,35 | hasta 0,7 |
| Impacto entre rivales | 0,3 | hasta 0,7 |
| Eliminación en la que participo / en la que no | 1 / 0,8 | hasta 0,7 |

El paneo sale de la posición horizontal del evento en el mundo, de -1 a 1, multiplicada por ese tope. Si la eliminada es la serpiente propia, el tope es 0,25, como en cualquier impacto que recibe. Quien mira una partida oye todo como ajeno.

Hay tres reglas para que la partida no sea ruido constante:

- Como mucho un sonido por tipo en cada frame: si hay dos, queda el más fuerte. El abanico dispara tres proyectiles y suena una vez (los dos laterales llegan con `spread`).
- Las comidas y los poderes ajenos no suenan.
- El mismo sonido no vuelve a empezar antes de 30 ms (`MIN_GAP_MS`, `public/js/audio/sound.js:46`). Eso cubre el caso en que el render alcanza varios frames juntos.

Los números que justifican esas reglas salen del simulador de bots, con 12 partidas por caso: entre 8 y 10 eventos sonoros por segundo con 4 serpientes y unos 20 con 8, y seis de cada diez son comidas (12,6 por segundo con 8 serpientes en nivel difícil).

Los sonidos de un frame salen cuando el render lo alcanza, junto con sus efectos visuales (`dispatchTimelineFrame`, `public/SnakeGame.js:592`). El disparo propio suena entonces cuando aparece su destello, no al apretar la tecla. Ese atraso se estimó entre 100 y 180 ms a partir del paso del servidor y del margen de interpolación; no se midió.

## Música de cada pantalla

La partitura está en `public/js/audio/score.js`. `SoundScore.bar(scene, n, energy)` (línea 167) devuelve el compás `n` de una pantalla: 16 pasos y cinco voces posibles, que son el golpe, el bajo, el tic, el blip (notas cortas) y el pad (un acorde largo). En la tabla, el tempo está en negras por minuto.

| Pantalla | Tempo | Arreglo |
|---|---|---|
| Entrada (`login`) | 100 | Lo mínimo: un golpe por compás, dos notas de bajo y una nota larga |
| Menú (`lobby`) | 100 | Golpe en el primer tiempo y a contratiempo, tic en el segundo y el cuarto, bajo que se mueve y un motivo de cinco notas |
| Sala de espera (`room`) | 100 | El bajo insiste en el la, los tics corren como un reloj y, compás por medio, un eco de sonar rebota cada vez más bajo |
| Cuenta regresiva | | Silencio: solo los tres pulsos |
| Partida (`game`) | 120 | Golpe en los cuatro tiempos, bajo entre ellos, tics y el motivo |
| Final (`final`) | 100 | El del menú con más rebote y el motivo y el acorde una octava arriba |

El bajo recorre la, fa#, si y mi: cambia cada dos compases y vuelve a empezar a los ocho. El motivo de notas se elige con azar repetible a partir del número de par de compases, así cada par tiene el suyo y el mismo compás suena siempre igual. Va de 220 a 740 Hz, por debajo de la nota de comer (880 Hz), para que no se confundan.

En los menús, un acorde largo acompaña cada compás por debajo del ritmo. Crece al empezar el compás y se apaga antes de que termine (`padNote`, `public/js/audio/engine.js:418`), así no queda un tono fijo de fondo.

**De un menú a otro el ritmo no se corta.** Los cuatro menús comparten el paso (0,15 s). Al cambiar de pantalla, el reloj del compás sigue y solo cambia el arreglo (`setScene`, `public/js/audio/engine.js:372`). La música del final espera 2,4 s para dejar sonar el arpegio.

**La partida.** El ritmo arranca en el mismo instante que "¡Ya!". Los dos primeros compases (4 s, lo que dura el escudo al nacer más un segundo) son solo golpe y bajo. Con el frenesí (`gameState.frenzy`), los tics pasan a semicorcheas y se suma un segundo motivo.

**Los últimos 10 segundos.** El pulso de cada segundo llega del servidor por la red; el ritmo arrancó un minuto antes y corre con el reloj del audio. No se midió cuánto se separan, pero no hay nada que los mantenga juntos. Por eso, desde el primer pulso el ritmo deja de correr solo: cada pulso es el tiempo fuerte y trae el medio compás que le sigue, sin golpe ni bajo encima del pulso (`tick`, `public/js/audio/engine.js:491`, y `SoundScore.half`). El paso de la partida es 0,125 s para que ocho pasos sean un segundo.

Qué música suena lo decide `soundScene()` (`public/SnakeGame.js:2531`). La partida manda sobre la pantalla: su ritmo empieza con `gameStart` y no al entrar a la escena `game`, que se muestra desde la cuenta regresiva. El cambio se dispara cuando empieza el viaje a la pantalla nueva (un `MutationObserver` sobre `body[data-scene]`) y en cada cambio de estado de la partida.

## Salida y niveles

Cada voz pasa por su volumen de mezcla y su paneo, y va a la salida seca y, en parte, a la cola. La cola es un `ConvolverNode` con una respuesta generada (ruido que se apaga en 2,4 s y se va oscureciendo). Todo pasa después por un pasabajos de 6500 Hz, el volumen general y un limitador. La música tiene sus propias salidas por pantalla, con un nivel por pantalla (`SCENES`, `public/js/audio/score.js:42`) y un nivel general que la deja debajo de los efectos.

Los niveles se ajustaron midiendo. El método: renderizar con un `OfflineAudioContext` a 44,1 kHz y calcular el nivel con ponderación A en cuadros de 46 ms, que aproxima lo fuerte que se percibe. Los valores están en dB respecto del máximo de la salida. Para los efectos se da el cuadro más fuerte, con el sonido pedido un segundo después de crear el contexto (antes, el limitador todavía se está asentando y los sonidos cortos miden hasta 2 dB menos). Para la música se dan el percentil 90 y el cuadro más fuerte.

| Sonido | Nivel |
|---|---|
| Eliminación | -18 |
| Final, "¡Ya!" | -20 |
| Impacto | -21 |
| Disparo, pulso | -22,5 |
| Poder | -24 |
| Comer | -25 |
| Clic | -27,5 |
| Música del menú (percentil 90 / máximo) | -37 / -27 |
| Música de la partida, normal | -35 / -26 |
| Música de la partida, frenesí | -33 / -27 |

Una partida entera de 30 s con todos los efectos encima, con 4 u 8 serpientes, llega a picos de entre 0,65 y 0,76 sobre 1 según la corrida: no satura.

**El limitador y Firefox.** El limitador es un `DynamicsCompressorNode`, y Firefox lo deja inactivo cuando no le entra señal. Al volver a recibirla tarda en reaccionar: un tono de amplitud 0,2 que empieza después de un silencio sale a 0,088 en sus primeros 20 ms, contra 0,268 una vez asentado (10 dB menos). Pasa lo mismo cuando cambia la cantidad de canales que recibe, por ejemplo al llegar el primer sonido paneado. Chromium no lo hace. Sin corregirlo, en Firefox los efectos cortos (comer, pulso, clic) salían entre 10 y 13 dB más bajos cada vez que sonaban después de un silencio. El arreglo son dos cosas juntas (`public/js/audio/engine.js:89`): el limitador queda fijo en dos canales y recibe siempre una señal constante e inaudible (`ConstantSourceNode` con valor 0,00001). Cada una por separado no alcanza.

## Volumen y silencio

Quien juega elige dos volúmenes, Efectos y Música, y puede silenciar todo. Los volúmenes son enteros de 0 a 100 en pasos de 5 y empiezan en 100. Reemplazaron a tres modos que había antes: todo, solo efectos y apagado.

**La curva.** La ganancia es el porcentaje, en línea recta (`volumeGain`, `public/js/audio/mix.js:117`):

| Deslizador | Ganancia | Nivel |
|---|---|---|
| 100 % | 1 | 0 dB (los niveles medidos de este documento) |
| 50 % | 0,5 | -6 dB |
| 25 % | 0,25 | -12 dB |
| 10 % | 0,1 | -20 dB |
| 5 % | 0,05 | -26 dB |

Primero fue el porcentaje al cuadrado, que en teoría sigue mejor al oído (el 50 % bajaba 12 dB). Al usarlo, por debajo del 50 % casi no se oía nada. El motivo está en los niveles: los sonidos ya salen bajos (comer pica en -25 dB y la música del menú anda en -37), así que hay poco margen antes de que dejen de oírse. A -12 dB, comer queda al nivel de la música y ella lo tapa, y la música sola queda en -49 dB. Con la recta, ese punto pasa al 25 % y casi todo el recorrido del deslizador se oye. Del 100 % al 50 % el cambio es más suave (6 dB).

**En el motor.** `engine.setVolume(efectos, música)` (`public/js/audio/engine.js:513`) multiplica dos grupos de nodos con un cambio de 30 ms, para que mover un deslizador no haga chasquidos. Los efectos pasan por su salida seca y por un nodo de envío a la cola (`sfxSend`); la música, por el par seco y cola que ya la dejaba debajo de los efectos. El volumen general (`MASTER`) no cambia y sigue siendo el que usa el silencio para apagarse sin chasquido. Medido fuera de línea en Chromium y en Firefox, con ganancia 1 comer y la música del menú quedan a 0,2 dB de lo que daban antes de existir el volumen, y con ganancia 0,25 bajan 12 dB (11,6 la música en Firefox): el motor sigue la ganancia pedida.

**Silencio y suspensión.** Silenciar no toca los volúmenes: al volver se oyen como estaban. Mover un deslizador quita el silencio. Con silencio o con los dos volúmenes en 0, el contexto se suspende. Con la música en 0 no se agenda música, y con los efectos en 0 no se sintetizan. Quitar o poner el silencio con los dos volúmenes en 0 los devuelve a 100, para que la M siempre haga algo que se oye (`toggleMute`, `mix.js:122`).

**Lo guardado.** Se guarda en `localStorage`, con la misma clave que usaban los modos (`snakeSound`), como JSON: `{"sfx":80,"music":40,"muted":false}`. `readSettings` (`mix.js:104`) también entiende los valores viejos: `all` es todo en 100, `sfx` es la música en 0 y `off` es silencio. Lo que no se entiende vale 100 y 100 sin silencio. Si otra pestaña del juego cambia el sonido, esta la sigue (evento `storage`).

**El panel.** El botón de sonido abre un panel (`public/js/ui/sound-panel.js`) con Silenciar y los dos deslizadores. Silenciar es un botón con `aria-pressed`. Cada deslizador es un `<input type="range">` con su etiqueta y `aria-valuetext` ("80 %"), así que se maneja con flechas, Inicio y Fin, y el lector de pantalla dice el valor. Al soltar Efectos suena `comer` de muestra a ese volumen; la música se oye cambiar mientras se mueve. La M silencia o devuelve el sonido en cualquier pantalla, con un aviso de 1500 ms ("Sonido silenciado" o "Sonido activado"). Dónde está el botón y cómo se ve el panel está en `docs/VISUAL_SPEC.md`.

## Estado y ciclo de vida

`public/js/audio/sound.js` maneja cuándo hay audio. El navegador no deja sonar nada hasta el primer clic, toque o tecla, así que el `AudioContext` nace recién ahí (`wake`, línea 108). La intro, que corre antes de cualquier gesto, es muda.

Con la pestaña oculta, en silencio o con los dos volúmenes en 0, el contexto queda suspendido (`sync`, línea 86); en silencio, el primer gesto tampoco lo crea. La música se agenda cada 50 ms con un cuarto de segundo de adelanto. Si el temporizador se atrasa, los pasos vencidos se saltean en vez de sonar todos juntos, y el ritmo sigue en hora (`pump`, `public/js/audio/engine.js:476`).

El costo en el hilo principal se midió en Chromium sin interfaz, sumando el tiempo de cada llamada al motor: 0,7 ms por segundo en el menú y 1,2 ms por segundo en una partida contra tres bots, con 0,9 ms la llamada más larga. La síntesis misma corre en el hilo de audio del navegador y no entra en esa cuenta.

## Dónde está cada cosa

Los cuatro archivos del audio cargan en este orden, después de `pad.js`, y les siguen `sound-panel.js` y `SnakeGame.js`.

- **`public/js/audio/mix.js`** (`window.SoundMix`). Qué suena con cada frame, a qué volumen y de qué lado, y la lógica del volumen: lo guardado, la curva, el silencio y el icono del botón. Lógica pura.
- **`public/js/audio/score.js`** (`window.SoundScore`). La música de cada pantalla, compás por compás. Lógica pura.
- **`public/js/audio/engine.js`** (`window.SoundEngine`). El grafo de Web Audio, las recetas de los efectos y el que toca la partitura. Funciona sobre un `AudioContext` o un `OfflineAudioContext`.
- **`public/js/audio/sound.js`** (`window.Sound`). El estado: volúmenes y silencio guardados, desbloqueo con el primer gesto, pestaña oculta. `onChange` avisa cada cambio al panel. Es lo único del audio que llaman `SnakeGame.js` y el panel.
- **`public/js/ui/sound-panel.js`** (`window.SoundPanel`). El panel de volumen y los botones que lo abren. `place`, la posición junto al botón, es lógica pura y carga en Node.

En `public/SnakeGame.js`, los puntos de enganche son `dispatchTimelineFrame` (efectos del frame), `checkTension` (el pulso de cada segundo, `Sound.tick`), `checkFrenzy` (`Sound.setEnergy(2)`), los manejadores de `countdown` (que además cierra el panel), `gameStart` y `gameEnd`, `placeTouchSound` (el botón táctil sobre el del HUD) y el bloque de sonido cerca del final del archivo (música por pantalla, tecla M y clic de la interfaz).

## Valores

| Valor | Cantidad | Dónde |
|---|---|---|
| Volumen general | 0,64 | `engine.js:31` |
| Pasabajos de la salida | 6500 Hz | `engine.js:32` |
| Cola: largo / nivel | 2,4 s / 0,6 | `engine.js:33` |
| Música respecto de los efectos | 0,58 | `engine.js:35` |
| Limitador: umbral / relación | -6 dB / 12 a 1 | `engine.js:75` |
| Paso de los menús / de la partida | 0,15 s / 0,125 s | `score.js:45` |
| Nivel de la música: entrada, menú, sala, final, partida | 1,5 / 1,3 / 1,3 / 1,1 / 1,4 | `score.js:45` |
| Compases de arranque de la partida | 2 | `score.js:49` |
| Espera de la música del final | 2,4 s | `score.js:48` |
| Volúmenes y paneos de la mezcla | ver la tabla de mezcla | `mix.js:25` |
| Volumen de efectos y música: paso / inicio | 5 / 100 | `mix.js:87` |
| Curva del volumen | lineal: el 50 % baja 6 dB | `mix.js:117` |
| Cambio de volumen | 30 ms | `engine.js:513` |
| Pulso de los últimos 10 s | 0,7 | `sound.js:47` |
| Pausa mínima del mismo sonido | 30 ms | `sound.js:46` |
| Agendado de la música: cada / adelanto | 50 ms / 0,25 s | `sound.js:48` |

## Cómo se verifica

`npm test` cubre la lógica pura:

- **`test/mix.test.js`** (18 pruebas). El volumen y el paneo de cada tipo de evento, propio y ajeno; que el abanico suene una vez; un sonido por tipo y por frame; lo que oye quien mira; que el paneo nunca salga de rango ni quede sin número; lo guardado (los tres modos de antes, JSON, basura, redondeo y límites), la curva, el silencio con los dos volúmenes en 0 y el icono.
- **`test/sound-panel.test.js`** (6 pruebas). La posición del panel: debajo del botón, alineado con el borde del lado donde está, arriba si abajo no entra, siempre dentro de la ventana.
- **`test/score.test.js`** (17 pruebas). Que cada evento caiga en uno de los 16 pasos con nota válida y dentro de la escala; que todos los menús tengan golpe en el primer tiempo y bajo en cada compás; que compartan el paso; que cada pantalla suene distinto; el eco de la sala; y, en la partida, las tres intensidades, la repetición del motivo, el recorrido del bajo y el medio compás que sigue a un pulso.

El motor no tiene pruebas en `npm test` porque necesita un navegador. Se comprueba de dos maneras. La primera es renderizar fuera de línea: `SoundEngine.create(new OfflineAudioContext(2, 44100 * segundos, 44100))`, pedir los efectos con `play(nombre, { when })` o la música con `setScene(nombre, 0)` y `pump(segundos)`, y analizar el resultado de `startRendering()`. Así salieron los niveles de este documento. La segunda es jugar una partida en Chromium sin interfaz con `puppeteer-core`, envolviendo los métodos de `window.Sound` para registrar qué se pide y cuándo. Los scripts que hacen las dos cosas no están en el repositorio.

El mismo render fuera de línea sirve para comparar navegadores. Con Chromium 158 y Firefox 162, los ocho efectos dan el mismo nivel (hasta 0,3 dB de diferencia en el sonido entero y hasta 1,2 dB en sus primeros 30 ms). Si se cambia algo en la salida, conviene repetir esa comparación: el problema del limitador en Firefox no se ve en Chromium.

A mano, con `npm run dev`, lo que hay que escuchar: que el primer clic encienda el audio; que el ritmo no se corte al pasar del menú a la sala y del final a la sala; que la cuenta regresiva vaya en silencio y el ritmo de la partida arranque con "¡Ya!"; que el frenesí se note; que en los últimos 10 segundos el pulso y el ritmo vayan juntos; que los deslizadores bajen cada parte sin cortarla y que la M silencie; y que la elección siga después de recargar.

## Sin probar

Cinco cosas quedaron sin comprobar y conviene mirarlas con el juego en uso.

- No se probó en Safari, ni en Mac ni en iPhone. Su limitador es otra implementación y puede tener sus propias diferencias.
- No se probó en teléfonos de verdad, solo con la emulación táctil de Chromium (el botón del HUD y el panel en la partida). Falta confirmar cómo se comporta el audio en un iPhone con el interruptor de silencio puesto.
- Los niveles se ajustaron con mediciones y con una sola persona escuchando en un solo equipo. Con auriculares Bluetooth, el atraso propio de la conexión se suma al del disparo.
- El panel de volumen no se probó con un lector de pantalla de verdad: se comprobaron los atributos (`aria-valuetext`, `aria-pressed`, `aria-expanded`) y el recorrido con el teclado, no cómo los anuncian NVDA o VoiceOver.
- El atraso entre apretar y oír el disparo propio no se midió. Si al jugar se siente tarde, la salida prevista es sumar un clic inmediato al apretar, antes de que el servidor confirme.
