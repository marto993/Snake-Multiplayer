# Diseño: poderes acumulables, cierre de la partida, controles, eliminación y ocho rumbos

Este documento define los cambios de juego pensados para que la partida tenga más decisiones y un final más intenso: una pausa mínima entre disparos, consumibles que se acumulan, dos consumibles nuevos (boca grande y abanico), más comida en los últimos 20 segundos (el frenesí) y una corona para la serpiente más larga. Suma un cambio de controles: el mouse deja de apuntar y se puede jugar con mando. Las etapas 1 a 4 no tocan las reglas de base (partida por tiempo, sin choques entre serpientes, gana la más larga). La etapa 5 sí: cada impacto quita 3 segmentos, la serpiente que se queda sin segmentos sale de la partida, y si queda una sola, gana ella sin esperar al final del tiempo. La etapa 6 deja ocho rumbos para todos (teclado, joystick táctil, mando y bots), rehace los bots para que jueguen como una persona con flechas y acorta la partida a un minuto, con menos comida.

Se probó también una habilidad defensiva, el ancla (frenar la serpiente 1,5 s y perder un solo segmento por impacto, con recarga), y se descartó: jugando no agregaba decisiones interesantes y sumaba un botón.

## Punto de partida

Disparar cuesta un segmento y no tiene más límite de cadencia que no tener un proyectil propio a menos de una celda de donde nacería el nuevo (`index.js:646`). Como el proyectil avanza tres celdas por paso y la cabeza una, al paso siguiente ya hay lugar: el tope es un disparo por paso, unos 15 por segundo. El cliente no filtra la repetición de la barra espaciadora (`public/SnakeGame.js:680`), así que mantenerla apretada dispara a ese ritmo. Leído en el código, sin medirlo en una partida.

La serpiente guarda un solo consumible activo, `activeConsumable` (`public/snakeClass.js:25`), y el único tipo que existe es el escudo. El servidor lo envía en cada frame (`index.js:200`) y en el estado inicial de los espectadores (`index.js:1277`). El cliente lo lee en seis lugares de `public/SnakeGame.js` (líneas 584, 988, 1093, 1296, 1493 y 1812), en la campana de la arena (`public/js/render/arena.js:2391`) y en el marcador y el indicador de escudo del HUD (`public/js/ui/scenes.js:725` y `:860`). Los consumibles aparecen con un temporizador por tipo y un máximo en el mapa por tipo (`index.js:499-577`), pero `initializeConsumableSystem` solo arranca el del escudo.

La comida base se mantiene en `jugadores + foodExtra`: cada vez que se come una, aparece otra (`respawnFood`, `index.js:847`). La partida termina cuando `roundTimeLeft` llega a 0 (`startRoundTimer`, `index.js:749`). El temporizador del HUD ya pasa a la fase de aviso a los 20 segundos (`phaseOf`, `public/js/ui/scenes.js:686`).

## Etapa 1. Pausa entre tiros y efectos acumulables

### Pausa entre tiros

Entre un disparo y el siguiente del mismo jugador pasan al menos 200 ms. El servidor guarda la hora del último disparo en la serpiente y rechaza el pedido si no pasó ese tiempo. Acepta uno que llega hasta 25 ms antes, porque el jitter de red adelanta algunos pedidos del disparo sostenido, pero lo cuenta como hecho a su hora: la cadencia nunca pasa de uno cada 200 ms. Mantener apretada la barra espaciadora, o el botón táctil, dispara entonces a 5 tiros por segundo. La regla de no tener un proyectil propio enfrente se mantiene. La pausa va en la tabla de dificultad (`shotCooldownMs`), con el mismo valor en los tres niveles.

### Efectos acumulables

`activeConsumable` se reemplaza por `effects`: un objeto con un vencimiento (hora del servidor, en ms) por tipo de efecto activo, por ejemplo `{ immunity: 1732300000000, fan: 1732300002500 }`. Cada efecto vence por su cuenta. Tomar un consumible de un tipo que ya está activo reinicia su tiempo a la duración completa; no se suma al que quedaba.

La clase `Snake` deja de exponer `consumeConsumable`, `getActiveConsumable` y `updateConsumables`, y pasa a tener:

- `addEffect(type, durationMs, now)`: activa o renueva un efecto.
- `hasEffect(type, now)`: si está activo.
- `removeEffect(type)`: lo quita (el escudo se quita al bloquear).
- `activeEffects(now)`: copia de los efectos vigentes, para serializar; borra los vencidos.

`hasImmunity()` y `useImmunity()` siguen existiendo sobre `effects`, porque `game/projectiles.js` y `moveProjectiles` las usan. El frame del servidor y el estado de los espectadores mandan `effects` en lugar de `activeConsumable`. En el cliente, cada lugar que hoy lee `activeConsumable` pasa a leer `effects.immunity`. Esta etapa no cambia nada visible: el escudo sigue siendo el único consumible.

## Etapa 2. Boca grande y abanico

### Aparición en el mapa

Los dos consumibles nuevos usan el sistema de temporizadores que ya existe. `initializeConsumableSystem` recorre todos los tipos habilitados de `room.config.consumables` en lugar de arrancar solo el escudo. Cada tipo nuevo aparece cada 12 s, con un máximo de uno en el mapa (dos con 5 jugadores o más), y dura 6 s una vez tomado. Los valores van en la tabla de dificultad, iguales en los tres niveles. Como el escudo, los dos aparecen en su máximo al empezar la partida.

En el mapa, cada consumible tiene silueta y color propios. Los tres comparten un pulso de baliza, cada uno en su color: es la seña de que algo se puede tomar. La boca grande es un agujero negro rosa (`#F29BC9`) visto de frente, con un disco de acreción en espiral. El abanico es una estrella triple coral (`#F0875F`). La comida son planetas que van de verde a ámbar, y el escudo es una aurora violeta, así que ninguno se confunde por forma. Las medidas exactas se agregan a `docs/VISUAL_SPEC.md`, en la sección de consumibles.

Al tomar uno, el jugador recibe un aviso como el del escudo: "Boca grande: comés desde más lejos" o "Abanico: disparás de a tres" (desde la etapa 5, "Abanico: tus próximos 3 disparos salen de a tres").

### Boca grande

Mientras está activa, la serpiente come desde 2,55 celdas, el triple del alcance normal (`EAT_REACH`, `index.js:420`). Vale para la comida base y para los restos, no para los consumibles. En la arena, un anillo tenue del color del agujero negro marca el alcance alrededor de la cabeza, con motas de polvo que caen en espiral hacia la boca. Una comida tomada desde lejos viaja hacia la boca en una estela corta antes de la ráfaga de comer, para que se entienda quién la comió.

### Abanico

Desde la etapa 5 el abanico no dura 6 s: da 3 ráfagas, que duran hasta usarlas (ver "Abanico: 3 ráfagas" en esa etapa). Mientras le quedan ráfagas, cada disparo sale de a tres: uno en el rumbo de la cabeza y dos abiertos 12° a cada lado. La ráfaga cuesta un segmento, como un disparo simple, y respeta la pausa entre tiros. Cada proyectil nace una celda delante de la cabeza en su propio rumbo y se resuelve por separado; dos de la misma ráfaga pueden cortar a la misma serpiente en el mismo paso. Los dos laterales viajan en `projectileEvents` con `spread: true`, y la arena no repite para ellos la gota de la cola ni el retroceso de la cabeza (`public/js/render/arena.js:2979`), porque el costo fue uno solo.

### HUD propio

El indicador del escudo del HUD (`public/js/ui/scenes.js:741-776`) pasa a ser una fila de indicadores, uno por efecto activo, cada uno con su icono y su tiempo restante. El marcador de jugadores sigue mostrando solo el escudo, que es lo que le importa a quien apunta. El tiempo restante se cuenta con la hora del servidor (la del instante dibujado), no con el reloj del cliente, que puede estar desfasado.

## Etapa 3. Frenesí final y corona

### Frenesí

Desde la etapa 6 son los últimos 15 segundos y la comida base se duplica. Lo que sigue describe la versión original. Cuando a la partida le quedan 20 segundos, la comida base sube un 50 %: de `jugadores + foodExtra` a `round((jugadores + foodExtra) × 1,5)`. Con dos jugadores en el nivel medio pasa de 22 a 33. La comida nueva aparece de a una por paso del servidor hasta llegar a la cantidad nueva, y desde ahí `respawnFood` la mantiene. Los valores de la comida no cambian, ni los restos. El servidor marca `gameState.frenzy` y lo manda en cada frame. Al empezar, el cliente muestra un aviso ("Frenesí: más comida hasta el final") y un pulso del fondo. El temporizador ya cambia de color a los 20 segundos.

Con `ROUND_TIME` de 20 o menos, el frenesí empieza en el primer segundo de la partida. La tabla de dificultad suma `frenzy: { lastSeconds, foodBoost }`, igual en los tres niveles.

### Corona

La serpiente más larga lleva una corona de luz sobre la cabeza, siempre derecha en la pantalla, como las etiquetas de nombre. La decide el servidor en cada paso con una función pura de `game/match.js` y la manda en `gameState.leaderId`, así todos ven la misma. Si hay empate en el largo máximo, la conserva quien ya la tenía; si no la tenía ninguno de los empatados, no la lleva nadie. Por eso no aparece al empezar, cuando todas miden 3, y no salta de una serpiente a otra en cada paso. Solo existe durante la partida: al empezar otra, el cliente olvida la corona de la anterior hasta que llega el primer frame nuevo.

## Etapa 4. Controles

### Sin mouse para apuntar

Con el mouse, la serpiente giraba hacia el puntero: apuntar era poner el puntero sobre el rival. Con el teclado, el joystick táctil o un stick se elige una dirección y el ángulo hay que calcularlo. Esa diferencia hacía mucho más fácil apuntar con el mouse, así que el mouse deja de girar la serpiente y desaparece la mira sobre la arena. El clic izquierdo sobre la arena sigue disparando, para quien juega con WASD y el mouse en la otra mano. En los menús, el mouse funciona como siempre.

### Mando

Se puede jugar con un mando por la Gamepad API del navegador. Con el mapeo estándar (mandos Xbox, PlayStation y la mayoría de los genéricos):

- **Stick izquierdo**: el rumbo, como el joystick táctil (empujar a la derecha es ir a la derecha). Por debajo de 0,3 de inclinación no cuenta.
- **Cruceta**: ocho rumbos, como las flechas (dos a la vez, en diagonal).
- **Disparo**: A (Cruz en PlayStation) o el gatillo derecho. Mantenerlo apretado dispara cada `shotCooldownMs`, como la barra espaciadora y el botón táctil.

Con un mando sin mapeo estándar se usan el primer par de ejes como stick y los cuatro primeros botones para disparar. El navegador muestra el mando recién cuando se aprieta un botón; ahí aparece un aviso ("Mando conectado"), y otro si se desconecta. Si el navegador lo permite (Chrome y Edge), el mando vibra al recibir un impacto, más fuerte si es en la cabeza. La Gamepad API solo funciona en contexto seguro: en producción (HTTPS) y en `localhost`, no al abrir el servidor de desarrollo por la IP de la red local.

La lectura del mando (ejes, zona muerta, cruceta y botones a un rumbo y un disparo) va en un módulo propio, `public/js/input/pad.js`, que también carga en Node para probarlo. `SnakeGame.js` lo consulta en cada cuadro, junto con el joystick táctil. Lee todos los mandos conectados, porque algunos teclados y receptores se anuncian como mando y pueden ocupar el primer lugar: el rumbo sale del primero que lo da y el disparo de cualquiera.

El stick y el joystick táctil empezaron dando cualquier ángulo, más precisión que las ocho direcciones del teclado. Desde la etapa 6 dan ocho rumbos, como todos, y `STICK_SNAP` desaparece.

## Etapa 5. Eliminación

### Punto de partida

Con las reglas de las etapas 1 a 4, el largo que una serpiente junta durante la partida casi no pesa en el resultado. Un impacto en el cuerpo corta desde el segmento tocado hasta la cola (`cutSnake`, `game/remains.js:15`), así que un disparo cerca de la cabeza le saca casi todo a una serpiente larga, y con `jugadores + foodExtra` comidas en la arena (22 con dos jugadores en el nivel medio) y el frenesí al final, volver a crecer es rápido. Ser larga es más un riesgo que una ventaja: el blanco es más grande y se puede perder de un tiro. Nadie puede quedar afuera, así que tampoco cuesta nada no jugar hasta el final.

Se midió con una copia de `tools/bot-duel.js` sobre las reglas de `main` (commit `e876c38`): 4 bots `hard`, de 100 a 200 partidas de 120 s por regla. En la tabla, "líder" es la serpiente más larga a los 110 s, y el "pasivo" es un bot que sigue derecho sin disparar hasta los últimos 10 s. Con 4 jugadores, el azar da 25 % en las dos columnas.

| Regla | Terminan antes de tiempo | El líder gana | El pasivo gana |
|---|---|---|---|
| Actual (corte hasta la cola, sin eliminación) | 0 % | 26 % | 26 % |
| 3 por impacto y eliminación | 2 % | 65 % | 21 % |
| 4 por impacto y eliminación | 18 % | 77 % | 11 % |
| 5 por impacto y eliminación | 37 % | 84 % | 7 % |

Con las reglas actuales, el largo a 10 s del final no anticipa nada, y no hacer nada rinde lo mismo que jugar. Con daño fijo el largo acumulado sí cuenta. Desde 4 por impacto, quedarse pasivo deja de convenir y una de cada cinco partidas termina antes de tiempo (una de cada cuatro en duelo). Bajar la comida a la mitad o sacar el frenesí casi no cambió cuántas partidas terminan antes (3 % y 2 % con 3 por impacto): la palanca es el daño. En esas mediciones los bots todavía calculaban el daño con la regla vieja y no salían a rematar a una serpiente corta; con personas, las partidas que terminan antes deberían ser más.

### Daño fijo

Cada impacto quita `hitDamage` segmentos (3) de la cola, toque donde toque. Lo que se pierde queda en el mapa como restos, igual que hoy (`dropRemains`). El impacto en la cabeza hace el mismo daño: `headshot` sigue viajando en `hitEvents` solo para el efecto visual y la vibración del mando. El escudo bloquea como siempre. Los disparos propios también lastiman a quien los tiró, como hoy.

`cutSnake(segments, damage)` deja de recibir el índice del segmento tocado y devuelve `{ kept, lost }` con los últimos `min(damage, largo)` segmentos en `lost`. Si `kept` queda vacío, la serpiente es eliminada.

El daño empezó en 4, el primer valor que en la medición del punto de partida dejaba de premiar la pasividad. Jugando contra los bots, con 4 era demasiado fácil quedar fuera contra `extreme` y demasiado fácil eliminar a los bots, así que bajó a 3. En el simulador, con un bot `hard` en el lugar de una persona contra tres bots del mismo nivel (40 partidas por caso):

| Tres bots… | Con 4, la "persona" queda fuera | Con 3, la "persona" queda fuera |
|---|---|---|
| `medium` | 2 de 40 | 0 de 40 |
| `hard` | 24 de 40, a los 43 s | 1 de 40 |
| `extreme` | 40 de 40, a los 30 s | 14 de 40, a los 51 s |

Con 3, entre rivales parejos casi nadie queda fuera: con 4 bots `hard`, ninguna de 100 partidas de 120 s termina antes de tiempo (con 4 por impacto, 27). La eliminación queda como un riesgo, sobre todo contra `extreme`, y casi todas las partidas se deciden por largo. Lo que la etapa vino a arreglar se mantiene: un bot que sigue derecho sin disparar hasta los últimos 10 s gana 0 de 100 (2 con 4 por impacto, 26 en `main`), porque con daño fijo el largo que se junta cuenta.

### Eliminación

Una serpiente eliminada pasa a `gameover`, se queda sin segmentos y sin efectos, y el servidor anota `eliminatedAt` (la hora del paso en que cayó). Sus últimos segmentos quedan como restos. Desde ahí no se mueve, no dispara, los proyectiles la ignoran y la corona la saltea; buena parte de esto ya existe en el servidor por el `gameover` del snake clásico (`index.js:1011`, `index.js:1362`, `index.js:1580`, `game/projectiles.js:33`, `game/match.js:60`). El evento del impacto lleva `eliminated: true`. Disparar no puede eliminar a nadie: hacen falta 2 segmentos para tirar y el tiro cuesta uno.

`Snake.GameOver()`, que no se usaba, se reemplaza por `eliminate(now)`. `reset()` vuelve `eliminatedAt` a `null`.

El jugador eliminado sigue en la sala y mira el resto de la partida en la misma escena. Los controles táctiles se ocultan.

### Fin de la partida

Al final de cada paso, después de mandar el frame (así todos ven el último impacto), el servidor revisa si la partida terminó: quedan una o ninguna serpiente viva, o entre las vivas no queda ninguna persona. Lo segundo cubre las salas con bots: si las personas quedaron afuera, nadie quiere mirar a los bots hasta el final. La función es pura y va en `game/match.js` (`matchOver(players)`). Si termina, llama a `endMatch` como cuando se acaba el tiempo.

También se revisa cuando alguien se va en plena partida. Si quedan menos de `minPlayers` jugadores, la partida se corta como hoy (`abortMatch`); si no, puede terminar por eliminación: irse equivale a quedar afuera.

`gameEnd` suma `ending`: `'time'` si se acabó el tiempo, `'elimination'` si terminó antes.

### Clasificación

Primero las serpientes vivas, de la más larga a la más corta; después las eliminadas, de la última en caer a la primera. En un empate se respeta el orden de la sala. Ganan las vivas más largas (en un empate, todas). Si no queda ninguna viva, porque las últimas cayeron en el mismo paso, ganan las que cayeron en ese paso.

Cada entrada de `ranking` suma `eliminated: true` si la serpiente cayó; su `length` es 0. En la base de datos, `finalScore` guarda ese largo y `won` sale de `winners`, como hoy. Las partidas con bots siguen sin contar para el ranking global.

### Escudo al nacer

Todas las serpientes nacen en columna a 3 celdas de distancia (`getPlayerSpawnPosition`, `index.js:436`) y con 3 segmentos, así que cualquier impacto en el arranque elimina. En la medición con 8 bots y 3 por impacto, la primera eliminación llegaba a los 7 s. Para no quedar afuera antes de poder moverse, al "¡Ya!" cada serpiente recibe el escudo por `spawnShield` segundos (3). Mientras dura, bloquea todos los disparos sin gastarse: `startGame` anota `gameState.spawnGuardUntil` y `moveProjectiles` no consume el escudo antes de esa hora. Después vence como cualquier escudo; si la serpiente tomó uno en el mapa mientras tanto, ese sí se gasta al bloquear. Se ve con la magnetosfera que ya existe (`docs/VISUAL_SPEC.md`, 5.7).

Un escudo que bloquea un solo disparo no alcanzaba: con el disparo sostenido (5 por segundo) o el abanico, el primer tiro lo rompe y el siguiente elimina. En el simulador, un bot `hard` quedaba fuera a los 1,2 s contra un `extreme`. Los bots saben que el escudo de nacer no se rompe (`world.guardUntil`) y no gastan tiros en él.

### Abanico: 3 ráfagas

Con la eliminación, el abanico decidía la partida. Una ráfaga cuesta un segmento y, con 4 por impacto, sacaba 12 si entraban los tres tiros; con el disparo sostenido salían 5 por segundo durante los 6 s que duraba. Se midió con 4 por impacto y 4 bots `hard`, 60 partidas por variante. Cada serpiente tenía el abanico un 11 % del tiempo y en ese rato hacía el 47 % de las eliminaciones: sacaba 2,7 veces más segmentos por segundo que sin él. Como los bots disparan menos que una persona, también se midió una variante en la que, con el abanico, el bot mantiene el disparo mientras tiene un rival a menos de 250 px: ahí sacaba 5,2 veces más por segundo, hacía el 64 % de las eliminaciones y el 85 % de las partidas terminaba antes de tiempo.

| Variante | Eliminaciones con abanico | Si mantiene el disparo |
|---|---|---|
| 6 s, ráfagas sin límite (antes) | 47 % | 64 % |
| Dura 3 s | 23 % | 53 % |
| Aparece cada 24 s en vez de 12 | 34 % | 61 % |
| Una ráfaga lastima una sola vez a cada serpiente | 30 % | 58 % |
| 5 ráfagas | | 30 % |
| 3 ráfagas que vencen a los 6 s | 28 % | 18 % |
| 3 ráfagas que duran hasta usarlas | 34 % | 18 % |

Acortarlo o hacerlo más escaso ayuda poco, porque lo que pesa es la cadencia: en 3 s con el disparo sostenido entran muchas ráfagas. Contar las ráfagas pone un tope al daño extra, dispare rápido o lento. Por eso el abanico da 3 ráfagas (`consumables.fan.shots` en la tabla) y no vence. Tomar otro mientras quedan ráfagas las repone a 3, no suma, como los demás efectos.

La cuenta va en la serpiente (`Snake.fanShots`, con `giveFanShots(n)` al tomarlo y `useFanShot()` al disparar), no en `effects`, porque no tiene vencimiento. El servidor la manda en cada jugador del frame (`fanShots`). El indicador del HUD muestra las ráfagas que quedan ("×3") en lugar del tiempo, y la barra baja con cada una.

### Bots

Los bots aprenden la regla nueva. `segmentsLost` (`game/bots.js:265`) devuelve `min(hitDamage, largo)` en vez del corte hasta la cola. Un disparo que elimina a un rival vale más que los segmentos que le saca, porque saca a un competidor de la partida. Un disparo que viene y me eliminaría pesa más al esquivar y al decidir si busco un escudo.

Los bots también dejan de dispararse encima. Deciden el tiro `delay` pasos antes de que salga (la reacción: 4 pasos en `medium`), y en ese tiempo la serpiente sigue girando; con un cuerpo largo que cruza un portal, la cola queda adelante en la misma fila. Con las reglas de `main`, un `medium` contra un `easy` perdía unos 56 segmentos por partida con sus propios disparos, y ganaba igual porque sus cortes eran mucho más grandes. Con daño fijo, eso lo dejaba perdiendo contra `easy`. Ahora, al salir el tiro, el bot revisa si su propio cuerpo quedó en la línea (`ownBodyInLine`) y, si es así, se lo aguanta.

`tools/bot-duel.js` repite las reglas nuevas del paso (daño fijo, eliminación, escudo al nacer, fin por eliminación) y su tabla suma cuántas veces quedó afuera cada bot. El orden de los niveles en partidas con semilla (`test/bots.test.js`) se tiene que mantener.

### En pantalla

Las medidas y los textos exactos van en `docs/VISUAL_SPEC.md`. En resumen:

- **Arena.** Una eliminación es un impacto con un final más grande: el cuerpo entero se desprende y se apaga como la cola de un impacto, la ráfaga es mayor, el texto flotante dice "Fuera" en lugar de "−3", y la sacudida y el pulso del fondo son más fuertes para la víctima.
- **Avisos.** La víctima recibe "Quedaste fuera: sigues mirando hasta el final". El resto ve "{atacante} dejó fuera a {víctima}", o "{víctima} quedó fuera" si se lastimó con su propio disparo.
- **Marcador.** La fila de una eliminada ya se atenúa (`.hud-row.is-out`); en lugar del largo muestra "fuera".
- **Meta.** La cuenta regresiva y el "¡Ya!" dicen "Gana la última en pie o la más larga"; la meta del HUD, "Última en pie o la más larga".
- **Final.** Las eliminadas muestran "fuera" en lugar del largo. Si la partida terminó por eliminación y quedó una sola, el mensaje es "Última en pie, con {n} segmentos."; si las últimas cayeron a la vez, "{A} y {B} caen a la vez."
- **Espectadores.** Quien entra a mirar una partida con eliminadas recibe serpientes sin segmentos: `createLocalSnake` (`public/SnakeGame.js:1073`) no puede leer `segments[0]` sin revisar que exista.

## Etapa 6. Ocho rumbos para todos y bots que juegan con teclado

### Punto de partida

El teclado da ocho rumbos (dos flechas a la vez para las diagonales). El joystick táctil, el stick del mando y los bots pedían cualquier ángulo y giraban hasta 40° por paso. Con cualquier ángulo se apunta mejor que con las flechas, por la misma razón por la que el mouse dejó de girar la serpiente (etapa 4): quien jugaba con teclado quedaba en desventaja.

Un primer intento redondeó el rumbo de todos y le agregó parches al cerebro de giro libre de los bots. Jugando, los bots se quedaban dando vueltas en círculo y hacían muchos giros cortos seguidos, que trazaban ángulos que con flechas no salen. En el simulador (`tools/bot-duel.js`, 4 bots del mismo nivel, 6 partidas de 120 s), un giro es una racha de pasos girando hacia el mismo lado, lo que para una persona es apretar una flecha:

| Bots del primer intento | Giros a 2 pasos o menos del anterior | Zigzag | Vueltas de 360° en 2 s o menos, por minuto |
|---|---|---|---|
| `medium` | 0 % | 5 % | 17 |
| `hard` | 64 % | 34 % | 29 |
| `extreme` | 32 % | 23 % | 4 |

Zigzag es un giro al lado contrario a 3 pasos o menos del anterior. Los bots de giro libre daban 16 a 32 vueltas por minuto en `medium` y `hard`. La causa era la misma en los dos cerebros: volvían a calcular el rumbo cada pocos pasos, cada vez tironeados por otra cosa (la comida, un tiro, un esquive), y lo aplicaban tarde por la reacción. Una persona elige un camino, aprieta en el momento justo y no cambia hasta que pasa algo.

### Las reglas

`Snake.steerTo` redondea todo rumbo pedido al más cercano de los ocho (`Snake.HEADINGS`, `Snake.snapHeading`), venga del evento `steer`, de las flechas de clientes viejos (`newMove`) o de un bot. El giro máximo pasa a 45° por paso (`turnDegrees`): la serpiente va siempre en uno de los ocho rumbos, también a mitad de una curva, y el tiro sale siempre por una de las ocho líneas (los laterales del abanico, a ±12° de esa línea). Un giro de 90° tarda 2 pasos (antes 3) y la vuelta en U, 4 (antes 5). Jugado contra 40° con el teclado, no se nota la diferencia.

El joystick táctil y el stick redondean antes de mandar, con 5° de margen en el borde entre dos rumbos (`PadInput.snapAngle(angle, steps, prev)`): un pulgar que tiembla justo ahí no hace zigzaguear a la serpiente.

La partida dura un minuto si `ROUND_TIME` no dice otra cosa (`DEFAULT_ROUND_TIME` en `game/difficulty.js`). Con los bots que pelean, dos minutos se hacían largos. La comida extra baja al 70 % (17, 14 y 13 según el nivel), porque crecer costaba poco. El frenesí son los últimos 15 s con el doble de comida base: en una partida de un minuto, 20 s eran un tercio de la partida.

### Cómo juegan los bots

El cerebro (`game/bots.js`) tiene dos capas: qué quiere el bot y cómo aprieta las flechas.

Cómo aprieta es un plan de teclas, una lista de flechas con el paso en que se aprietan, y un disparo programado. Para llegar a un punto, `game/route.js` resuelve en forma cerrada el camino más corto de uno o dos tramos rectos (un eje y una diagonal), o de tres si el punto queda dentro del radio de giro. Lo planea desde donde va a estar la cabeza cuando el plan empiece a correr, con el mismo redondeo que el servidor. Cada flecha sale con un error de tiempo del nivel (`pressError`) y nunca más seguido que la pausa mínima entre flechas (`pressGap`, el límite de un dedo; no cuenta para disparar). Mientras haya plan, el bot no vuelve a calcular rumbos.

Vuelve a decidir cuando pasa algo:

- su objetivo desapareció o, si estaba persiguiendo, llegó a donde iba;
- ya apretó todo y la línea recta no toca el objetivo: corrige con un toque antes de llegar, hasta dos veces y con giros de hasta 90°. Si la comida le quedó atrás, la deja y sigue;
- cada 8 pasos revisa si hay algo que valga claramente más (1,3 veces);
- ve venir un tiro que decidió esquivar (una vez por tiro, con la probabilidad del nivel) y le toca el camino. Compara seguir con las ocho flechas posibles, si la pausa entre flechas se lo permite a tiempo;
- se abre un buen disparo: tira con el rumbo que va a tener o gira a otro de los ocho y tira al quedar alineado. El error de puntería es un error en el momento de disparar (`aimError`, en pasos).

Para elegir, el bot tiene las preferencias de una persona con flechas, aplicadas a la comida, a la cadena de comidas, a apuntar y a perseguir:

- prefiere lo que tiene adelante: cada 45° de giro descuenta como 4,5 pasos de distancia;
- no cierra círculos: lo que lo haría girar 225° hacia el mismo lado en 30 pasos vale mucho menos;
- no vuelve para el otro lado en los 4 pasos siguientes a un giro.

Sin la primera y la segunda, con la arena llena de comida, barría círculos comiendo lo que tenía alrededor. Sin la tercera, después de girar para comer algo volvía enseguida al carril anterior, el zigzag que se veía en el primer intento.

Come como una persona. Mira la comida dentro de un radio (`sight`), nota tarde la que aparece (`notice`) y, sobre todo, tarda en elegir la siguiente (`hesitate`): mientras se decide, sigue con lo que tenía, y elige desde donde va a estar al terminar. El radio y la demora casi no cambian cuánto come, porque la arena está llena; la duda sí. Sin ella, los bots comían de 450 a 600 segmentos en dos minutos y terminaban con 150 a 230. Una persona, según Martín después de 20 o 30 partidas, no pasa de 100 a 120.

Pelea para eliminar. Un rival al que le faltan hasta 4 impactos para quedar fuera vale parte del valor de dejarlo fuera, más cuantos menos falten, y tirarle a un rival corto deja de valer menos si se lo puede rematar. Pegarle al más largo vale 1,5 veces. `hard` y `extreme` además persiguen (`hunt`). Pueden elegir como objetivo el punto por donde va a pasar un rival, con el valor de un par de impactos, y desde ahí apuntan como siempre. Sin perseguir, los tiros sueltos no alcanzaban para dejar fuera a nadie. Antes, un extremo solo dejaba fuera con cierta facilidad a quien no sabía esconderse y moverse bien, y eso volvió.

Los niveles se separan por rasgos de persona (`SKILLS`). Estos son los que más los distinguen:

| Nivel | Reacción / duda (pasos) | Pausa entre flechas (pasos) | Persigue |
|---|---|---|---|
| `easy` | 6 / 14 | 6 | no |
| `medium` | 4 / 10 | 4 | no |
| `hard` | 3 / 5 | 4 | 0,3 |
| `extreme` | 2 / 3 | 3 | 0,8 |

Un paso dura de 60 a 70 ms según el nivel de la sala.

### Cómo se calibró

`tools/bot-duel.js` mide además cómo se mueven los bots (`--record`: giros, zigzag, vueltas y pasadas de largo, con las definiciones de la tabla de arriba), cuánto cuesta pensar (promedio, p99 y máximo por paso, sin la primera partida) y cuánto le cuesta a una persona ganarle a cada nivel (`--curve`). Para esto último hay tres imitadores de una persona con teclado, `persona:novato`, `persona:casual` y `persona:bueno`: el mismo cerebro con valores de persona escritos en la herramienta, que no se tocan al calibrar los niveles. Al principio comían como bots, y se corrigieron con la duda de una persona: el bueno terminaba con unos 91 segmentos contra bots medios en dos minutos. No saben esconderse (no ponerse en la línea de tiro), y esquivar a reacción casi nunca sirve: un tiro llega en menos de lo que tarda en reaccionar una persona si sale a menos de unas 12 celdas.

Medido con las reglas de esta etapa (partidas de un minuto, 40 por caso salvo que se indique):

- **Orden.** Ganando solo, `medium` le gana a `easy` 40 partidas, `hard` a `medium` 39 y `extreme` a `hard` 33.
- **Contra una persona.** `persona:bueno`, uno contra uno, le gana al 100 % de los `easy`, al 60 % de los `medium`, al 8 % de los `hard` y al 3 % de los `extreme`.
- **Eliminación.** Uno contra uno, `extreme` deja fuera a `persona:novato` en el 73 % de las partidas, a `persona:casual` en el 48 % y a `persona:bueno` en el 43 %. En una sala para jugar solo con `persona:bueno` y tres `extreme` (20 partidas), el imitador queda fuera 13 veces y algún bot en 16. Con tres `hard`, el imitador queda fuera 4 veces y ningún bot.
- **Movimiento** (4 bots del mismo nivel, 12 partidas, promedio). Zigzag de 1,2 / 1,4 / 1,8 / 1,3 % y 1,1 / 0,3 / 0,1 / 0,4 vueltas por minuto, de `easy` a `extreme`.
- **CPU** (8 `extreme` en una sala difícil, en caliente, Ryzen 5 5600X). 0,10 ms promedio y 0,61 ms p99 por paso; con el cerebro de giro libre eran 1,26 y 3,60 ms. El máximo varía entre 1,5 y 4 ms según la corrida, por pausas del recolector de memoria. El cálculo de un bot no pasa de 1,4 ms.

Pensar cuesta poco porque el bot planea una vez y ejecuta muchos pasos, decide por eventos y resuelve los caminos sin simular paso por paso. Además, el encadenado de comidas calcula la geometría de cada par una vez por decisión y sin crear objetos, y descarta sin recorrerlos a los rivales cuya caja el tiro no toca.

## Valores

Los de juego van en `game/difficulty.js`, con el mismo valor en los tres niveles, para poder ajustarlos por nivel después sin tocar el resto del código. La zona muerta del stick va en `public/js/input/pad.js`.

| Valor | Cantidad |
|---|---|
| Pausa mínima entre disparos | 200 ms |
| Boca grande: dura / alcance | 6 s / 2,55 celdas |
| Abanico: ráfagas / apertura | 3, hasta usarlas (desde la etapa 5; antes, 6 s) / 12° a cada lado |
| Boca grande y abanico en el mapa | cada 12 s, máximo 1 (2 con 5 jugadores o más) |
| Frenesí: desde / comida base | últimos 15 s / el doble (desde la etapa 6; antes, 20 s / +50 %) |
| Duración de la partida | 60 s (desde la etapa 6; antes, 120) |
| Comida extra según el nivel | 17 / 14 / 13 (desde la etapa 6; antes, 24 / 20 / 18) |
| Rumbos que se pueden pedir / giro por paso | 8, para todos / 45° (desde la etapa 6; antes, cualquiera / 40°) |
| Stick y joystick táctil: margen en el borde entre dos rumbos | 5° |
| Stick del mando: zona muerta | 0,3 |
| Daño por impacto | 3 segmentos, desde la cola (empezó en 4) |
| Escudo al nacer | 3 s (bloquea todo sin gastarse) |

## Cómo se verifica

Cada etapa suma pruebas en `test/` para lo que carga en Node sin navegador:

- **Etapa 1**: efectos que vencen por separado y se renuevan sin sumar (`test/snake.test.js`); valores nuevos de la tabla (`test/difficulty.test.js`).
- **Etapa 2**: los rumbos del abanico (función pura en `game/projectiles.js`).
- **Etapa 3**: la cantidad de comida del frenesí y la corona con empates (`game/match.js`).
- **Etapa 4**: la lectura del mando: zona muerta, cruceta, prioridad entre stick y cruceta, botones de disparo y mandos sin mapeo estándar (`test/pad.test.js`).
- **Etapa 6**: que todo rumbo se redondea a uno de los ocho y que con 45° la serpiente va siempre en uno de ellos (`test/snake.test.js`); el margen del stick (`test/pad.test.js`); que el movimiento de `game/route.js` repite el paso del servidor, los caminos de uno a tres tramos y la línea recta (`test/route.test.js`); que los bots solo piden los ocho rumbos, no aprietan antes de la pausa, llegan a la comida sin dar vueltas, corrigen como mucho dos veces, miran, notan y dudan como una persona, disparan y apuntan por las ocho líneas, rematan, persiguen y esquivan si tienen la flecha libre, y el orden de los niveles en partidas de un minuto (`test/bots.test.js`); las métricas de movimiento y los imitadores (`test/bot-duel.test.js`); los valores nuevos de la tabla (`test/difficulty.test.js`).
- **Etapa 5**: el daño fijo y el impacto que deja sin segmentos (`test/remains.test.js`); la clasificación con eliminadas, el empate de las que caen en el mismo paso y `matchOver` con y sin personas vivas (`test/match.test.js`); `eliminate` y `reset` (`test/snake.test.js`); los valores nuevos de la tabla (`test/difficulty.test.js`); que un bot prefiera el disparo que elimina y que el orden de los niveles se mantenga (`test/bots.test.js`).

El juego se prueba a mano en cada etapa con `npm run dev` y dos ventanas (una en incógnito), y con `ROUND_TIME=30` para llegar rápido al frenesí. Lo que hay que mirar: que mantener el disparo dé 5 tiros por segundo (barra, botón táctil y mando), que el escudo siga bloqueando, que dos efectos se vean y venzan por separado, que mover el mouse no gire la serpiente y el clic dispare, que el mando gire y dispare, y que la consola no tenga errores.

Para la etapa 6: que el joystick táctil y el stick den solo ocho rumbos sin zigzaguear con el pulgar en el borde; que en una sala para jugar solo los bots se muevan como personas con flechas, sin vueltas ni giros cortos seguidos; que el extremo deje fuera a quien se descuida y que moviéndose bien se lo pueda sobrevivir; y que en un minuto, con menos comida, el frenesí se note.

Para la etapa 5: en una sala para jugar solo, dejarse eliminar y ver que la partida termina al instante con los bots arriba en la clasificación; con dos ventanas y un bot, que la eliminada siga mirando y que la partida termine cuando cae la otra persona; que una tercera ventana pueda entrar a mirar una partida con eliminadas; y que el escudo al nacer bloquee todos los disparos en los primeros 3 s.

## Pendiente de ajuste

Los valores son un punto de partida para ajustar jugando. Lo más probable es que haya que tocar la apertura del abanico.

Con los valores de `main`, contra `extreme` no había partida: un `hard` quedaba fuera a los 4 s en promedio (60 de 60 partidas), y repartir las salidas por la arena solo lo llevaba a 6 s. Ni 5 s de escudo al nacer lo cambiaban. Con reacción 0, puntería perfecta y 5 tiros por segundo, a 4 segmentos por impacto, una serpiente corta cae en menos de un segundo. Por eso `extreme` se ablandó un poco (`SKILLS` en `game/bots.js`): 2 pasos de reacción, 1,5° de error de puntería y 800 ms entre tiros propios. Contra un `hard` gana 55 de 60 partidas, que duran 31 s en promedio; contra tres `hard`, gana 25 de 30 y cada `hard` cae a los 34 s (antes, a los 10 s). `test/bots.test.js` pide que las partidas contra `hard` duren al menos 15 s en promedio. Con 3 por impacto, `extreme` le gana a un `hard` 44 de 60 partidas, que duran 79 s en promedio.

De la etapa 5 falta ver jugando tres cosas: si con 3 por impacto las eliminaciones entre personas son tan raras como entre bots parejos (el daño es un valor de la tabla); cuánto molesta quedar afuera temprano y mirar el resto de la partida (desde la etapa 6, como mucho un minuto); y si la serpiente más larga se escapa demasiado, porque con daño fijo cada impacto le pesa menos a quien tiene más segmentos. Si se extraña el tiro preciso, el impacto en la cabeza puede hacer más daño.

De la etapa 6 falta ver jugando cuánto puede esconderse una persona del extremo: los imitadores no saben hacerlo, y con menos comida el extremo deja fuera al bueno en casi la mitad de los uno contra uno. Si resulta demasiado, la perilla es cuánto persigue (`hunt` de `extreme`). Entre bots `hard` casi no hay eliminaciones, y `easy` da alrededor de una vuelta por minuto con menos comida a la vista. Falta también medir el costo de pensar en la CPU compartida de Fly.
