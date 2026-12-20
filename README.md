# Snake Multiplayer

[![Made with Node.js](https://img.shields.io/badge/Made%20with-Node.js-339933?style=flat-square&logo=node.js)](https://nodejs.org/)
[![Socket.IO](https://img.shields.io/badge/Real--time-Socket.IO-010101?style=flat-square&logo=socket.io)](https://socket.io/)
[![SQLite](https://img.shields.io/badge/Database-SQLite-003B57?style=flat-square&logo=sqlite)](https://sqlite.org/)
[![Deployed on Fly.io](https://img.shields.io/badge/Deployed-Fly.io-8B5CF6?style=flat-square)](https://fly.io/)

Snake multijugador en tiempo real. Hasta ocho serpientes comparten una arena: comen para crecer, se disparan para achicarse y gana la última en pie o la más larga cuando se cumple el minuto. Se juega en el navegador con teclado, mando o pantalla táctil, contra otras personas o contra bots.

Se puede jugar en [snake-multiplayer.fly.dev](https://snake-multiplayer.fly.dev).

## Cómo se juega

Una partida dura 60 segundos y la juegan de 2 a 8 serpientes. Termina antes si queda una sola en pie.

- **Moverse.** La serpiente avanza sola y gira en ocho rumbos. Los bordes de la arena son portales: lo que sale por un lado entra por el opuesto.
- **Comer.** Cada comida suma segmentos. En los últimos 15 segundos hay el doble de comida (el frenesí), y la serpiente más larga lleva una corona.
- **Disparar.** Cada disparo cuesta un segmento propio. Un impacto le quita tres segmentos a quien lo recibe, y lo que pierde queda en la arena como comida durante 10 segundos. La serpiente que se queda sin segmentos sale de la partida y sigue mirando.
- **Poderes.** Aparecen tres en la arena: el escudo bloquea un disparo, la boca grande deja comer desde más lejos durante 6 segundos y el abanico hace que los próximos tres disparos salgan de a tres.

La sala tiene tres niveles (fácil, medio y difícil) que cambian la velocidad y la cantidad de comida. Los bots tienen cuatro (fácil, medio, difícil y extremo) y se mueven como una persona con flechas. "Jugar contra bots" arma una sala con tres bots de nivel medio.

### Controles

| Con qué | Moverse | Disparar |
|---|---|---|
| Teclado | Flechas o WASD (dos a la vez, en diagonal) | Espacio o clic |
| Mando | Stick izquierdo o cruceta | A o gatillo derecho |
| Pantalla táctil | Joystick flotante, con el teléfono en horizontal | Botón de la derecha |

La tecla M cambia el sonido: efectos y música, solo efectos o apagado.

## Salas y perfiles

Cada sala tiene un código de 6 caracteres para compartir, y desde la sala se puede invitar a quien esté en línea. El anfitrión elige el nivel y suma o quita bots; si se va, la sala pasa a otro jugador. Entrar a una sala con la partida empezada es entrar a mirar.

El perfil guarda partidas jugadas, victorias, mejor puntaje y rachas. El ranking global se ve en la pantalla de Salas, sin abrir nada: ordena por efectividad (victorias sobre partidas jugadas) a quienes jugaron 5 partidas o más, y se actualiza solo cuando termina una partida. Las partidas con bots no cuentan para el ranking. El perfil queda guardado en el navegador y se retoma al volver.

## Imagen y sonido

El tema es el espacio: las serpientes son criaturas de gas, la comida son planetas y la paleta sale de la astronomía real. Todo se dibuja por código en un canvas. Las únicas imágenes son el favicon y la que acompaña el link al compartirlo, y también salen del código: la criatura del logo la genera `tools/brand/logo.js` y la imagen del link se dibuja con el renderer del juego (`npm run brand`, con Chromium).

El sonido también se sintetiza en el navegador, con Web Audio y sin archivos de audio. Hay ocho efectos y cada pantalla tiene su música con ritmo, más rápida durante la partida.

## Tecnologías

| Parte | Con qué |
|---|---|
| Servidor | Node.js, Express y Socket.IO |
| Datos | SQLite, con el módulo `node:sqlite` de Node |
| Cliente | JavaScript sin framework ni paso de build, Canvas 2D y Web Audio |
| Deploy | Fly.io, con GitHub Actions |

Son dos dependencias de producción: `express` y `socket.io`. La base usa `node:sqlite`, que viene con Node, así que no hay módulos nativos que compilar.

## Instalación

Usa Node.js 26 (LTS), la versión del `Dockerfile` y de la integración continua.

```bash
git clone https://github.com/marto993/Snake-Multiplayer.git
cd Snake-Multiplayer
npm install
```

```bash
npm run dev    # desarrollo, con recarga, en http://localhost:3000
npm start      # producción
npm test       # pruebas unitarias
npm run brand  # regenera la imagen del link y los íconos PNG (Chromium; CHROMIUM=/ruta si no está en el PATH)
```

La base de datos SQLite se crea sola. Para probar el multijugador en una sola máquina alcanza con dos ventanas, una de ellas en incógnito. `ROUND_TIME=10 npm run dev` acorta la partida a 10 segundos.

## Arquitectura

El servidor manda. Corre el bucle del juego (un paso cada 60 a 70 ms según el nivel), valida todo y emite el estado de cada paso. El cliente no predice: envía el rumbo y el disparo, y dibuja interpolando entre los dos últimos estados recibidos, un paso por detrás del más nuevo. Así la velocidad en pantalla es constante con cualquier tasa de refresco.

Cada estado viaja comprimido: como se parece mucho al anterior, pasa de unos 4,7 KB a unos 0,11 KB (medido). El estado de cada sala vive en memoria y la sala se borra cuando se va su último jugador.

### Estructura del proyecto

```
Snake-Multiplayer/
├── index.js            # servidor: salas, bucle del juego, bots
├── game/               # reglas puras: niveles, proyectiles, rutas, bots, resultado
├── lib/                # estadísticas en SQLite, archivos estáticos comprimidos y seguridad
├── public/
│   ├── index.html      # marcado de las escenas
│   ├── SnakeGame.js    # cliente: red, estado, controles
│   ├── snakeClass.js   # la serpiente (corre en el servidor y en el cliente)
│   ├── css/            # tema visual
│   └── js/             # interpolación, render, interfaz, mando y sonido
├── tools/
│   ├── bot-duel.js     # partidas de bots sin red, para comparar niveles
│   └── brand/          # logo, favicon e imagen para compartir el link
├── test/               # pruebas unitarias (node --test, sin dependencias)
├── docs/               # especificaciones
├── Dockerfile
└── fly.toml
```

### Base de datos

Una sola tabla, definida en `lib/stats.js`. En desarrollo el archivo es `game_stats.db`, en la raíz; en producción, `/app/data/game_stats.db`, sobre un volumen persistente.

```sql
players (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  games_played INTEGER,
  wins INTEGER,
  total_score INTEGER,
  best_score INTEGER,
  rounds_won INTEGER,
  current_streak INTEGER,
  best_streak INTEGER,
  created_at DATETIME,
  last_played DATETIME
)
```

## Documentación

Las decisiones de diseño, con sus valores y cómo se verifican, están en `docs/`:

- **`docs/GAMEPLAY_SPEC.md`**: disparos, poderes, frenesí, corona, controles, eliminación y bots.
- **`docs/MOTION_SPEC.md`**: niveles de dificultad y movimiento.
- **`docs/VISUAL_SPEC.md`**: paleta, tipografía, escenas y efectos.
- **`docs/SOUND_SPEC.md`**: efectos, mezcla y música de cada pantalla.

## Deploy

La app corre en Fly.io (`fly.toml`): región `gru` (San Pablo), 1 GB de RAM y una CPU compartida, con un volumen persistente en `/app/data` para la base. La máquina se detiene sola cuando no hay tráfico y arranca con el primer pedido.

Cada push a `main` corre las pruebas y, si pasan, despliega (`.github/workflows/deploy.yml`). Para desplegar a mano:

```bash
# Instalar Fly CLI
curl -L https://fly.io/install.sh | sh

# Deploy
fly deploy
```

## Variables de entorno

| Variable | Por defecto | Para qué |
|---|---|---|
| `PORT` | `3000` | Puerto del servidor |
| `NODE_ENV` | | Con `production`, la base va en `/app/data` |
| `ROUND_TIME` | `60` | Duración de la partida, en segundos |

## Contribuir

Las contribuciones son bienvenidas. Áreas de interés:

- Nuevos tipos de consumibles
- Modos de juego alternativos
- Optimizaciones de rendimiento
- Mejoras de UI/UX

## Licencia

MIT License - Uso libre para proyectos personales y comerciales.

---

<div align="center">

Si te resulta útil, considera darle una estrella

Issues y PRs son bienvenidos

---

**Desarrollado por [El Marto](https://github.com/marto993)**

[![GitHub](https://img.shields.io/badge/GitHub-marto993-100000?style=flat-square&logo=github)](https://github.com/marto993)
[![LinkedIn](https://img.shields.io/badge/LinkedIn-Contactar-0077B5?style=flat-square&logo=linkedin)](https://www.linkedin.com/in/martin-di-geronimo-29a06b17b)

</div>
