/*
 * Niveles de dificultad: la sala solo elige el nivel y todo lo demás sale de esta tabla.
 * Valores de docs/MOTION_SPEC.md, sección "Dificultad fija". La partida es una sola, de roundTime segundos.
 */
'use strict';

// Arena apaisada de 16:9 (64 × 36 celdas): llena las pantallas anchas y se juega con el teléfono en
// horizontal. Tiene casi la misma superficie que la de 600 × 600 de antes (−8 %), así la comida y
// los tiempos de cada nivel siguen valiendo.
const ARENA_W = 768;
const ARENA_H = 432;
const SEGMENT = 12;
// Los niveles se ajustaron cruzando 50 celdas: el paso del servidor sale de esa referencia
const SPEED_CELLS = 50;

const DEFAULT_DIFFICULTY = 'medium';
// Duración de la partida, en segundos, si ROUND_TIME no dice otra cosa (index.js). Era de 2 minutos:
// con los bots que pelean y menos comida, a Martín se le hacía largo.
const DEFAULT_ROUND_TIME = 60;

// crossSeconds: lo que tarda la serpiente en recorrer 50 celdas (el lado de la arena cuadrada de antes)
// projectileCells: celdas que avanza un disparo por paso
// foodExtra: comida en la arena = jugadores + foodExtra. Con los bots de ocho rumbos sobraba (crecer
// costaba poco y el frenesí casi no se notaba): es el 70 % de lo que había (24, 20 y 18)
// shieldEvery / shieldLasts: cada cuántos segundos aparece el escudo y cuánto dura (s)
// turnDegrees: cuánto puede girar la serpiente por paso. Como avanza una celda por paso, fija
// el radio de giro: 45° da unos 16 px (1,3 cuerpos), un giro de 90° en 2 pasos y una vuelta en U
// de 4. Es la separación entre los ocho rumbos: la serpiente va siempre en uno de ellos, también
// a mitad de una curva (docs/GAMEPLAY_SPEC.md, etapa 6).
// shotCooldownMs: pausa mínima entre dos disparos del mismo jugador (docs/GAMEPLAY_SPEC.md)
// hitDamage: segmentos que quita un impacto, de la cola; sin segmentos, la serpiente queda fuera
// spawnShield: segundos de escudo al "¡Ya!"; mientras dura bloquea todos los disparos sin gastarse
const LEVELS = {
  easy:   { crossSeconds: 3.5, projectileCells: 3, foodExtra: 17, shieldEvery: 6,  shieldLasts: 5, turnDegrees: 45, shotCooldownMs: 200, hitDamage: 3, spawnShield: 3 },
  medium: { crossSeconds: 3.3, projectileCells: 3, foodExtra: 14, shieldEvery: 8, shieldLasts: 4, turnDegrees: 45, shotCooldownMs: 200, hitDamage: 3, spawnShield: 3 },
  hard:   { crossSeconds: 3.0, projectileCells: 3, foodExtra: 13,  shieldEvery: 10, shieldLasts: 3, turnDegrees: 45, shotCooldownMs: 200, hitDamage: 3, spawnShield: 3 }
};

// Poderes (docs/GAMEPLAY_SPEC.md): por ahora iguales en los tres niveles. Para ajustar uno por
// nivel, pasarlo a LEVELS.
// bigMouth / fan: aparecen cada spawnInterval s. La boca grande dura duration s; el abanico da
//   shots ráfagas, que duran hasta usarlas (con la eliminación, 6 s de ráfagas sin límite decidían
//   la partida: docs/GAMEPLAY_SPEC.md, etapa 5)
// bigMouthReach: alcance para comer con la boca grande, en celdas (el normal es 0,85)
// fanDegrees: apertura de cada disparo lateral del abanico
// frenzy: en los últimos lastSeconds de la partida la comida base sube foodBoost (1 = el doble). En una
//   partida de un minuto, 15 s con el doble de comida es un cierre corto e intenso (antes, 20 s con
//   50 % más en partidas de dos minutos)
const POWERS = {
  bigMouth: { spawnInterval: 12, duration: 6 },
  fan: { spawnInterval: 12, shots: 3 },
  bigMouthReach: 2.55,
  fanDegrees: 12,
  frenzy: { lastSeconds: 15, foodBoost: 1 }
};

// Cuántos consumibles de un tipo puede haber a la vez en el mapa
function consumableLimit(type, playerCount) {
  switch (type) {
    case 'immunity': return Math.max(3, playerCount + 1);
    case 'bigMouth':
    case 'fan': return playerCount >= 5 ? 2 : 1;
    default: return 0;
  }
}

function buildRoomConfig(difficulty, opts) {
  const key = typeof difficulty === 'string' && Object.prototype.hasOwnProperty.call(LEVELS, difficulty)
    ? difficulty
    : DEFAULT_DIFFICULTY;
  const level = LEVELS[key];
  return {
    difficulty: key,
    maxPlayers: 8,
    minPlayers: 2,
    gameSpeed: Math.round(level.crossSeconds * 1000 / SPEED_CELLS),
    canvasWidth: ARENA_W,
    canvasHeight: ARENA_H,
    segmentSize: SEGMENT,
    startLength: 3,
    attacksEnabled: true,
    roundTime: opts.roundTime,
    projectileCells: level.projectileCells,
    foodExtra: level.foodExtra,
    turnDegrees: level.turnDegrees,
    shotCooldownMs: level.shotCooldownMs,
    hitDamage: level.hitDamage,
    spawnShield: level.spawnShield,
    bigMouthReach: POWERS.bigMouthReach,
    fanDegrees: POWERS.fanDegrees,
    frenzy: { ...POWERS.frenzy },
    consumables: {
      immunity: { enabled: true, spawnInterval: level.shieldEvery, duration: level.shieldLasts },
      bigMouth: { enabled: true, ...POWERS.bigMouth },
      fan: { enabled: true, ...POWERS.fan }
    }
  };
}

module.exports = { buildRoomConfig, consumableLimit, DEFAULT_DIFFICULTY, DEFAULT_ROUND_TIME };
