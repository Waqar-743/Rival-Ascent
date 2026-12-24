/** Roster and arena facts. Numbers come from the fight clips in colab/data/clips. */
import type { ArenaDef, ArenaId, FighterDef, FighterId, HitKind, MoveDef, MoveSlot, Socket } from './contract'

const move = (slot: MoveSlot, name: string, clip: number, duration: number, hit: number, range: number, damage: number, kind: HitKind, limb: Socket): MoveDef =>
  ({ slot, name, clip, duration, hit, range, damage, kind, limb })

/* Bones carry a side suffix: '-1' is L here, '1' is R (Fist-1 = fistL). */
export const FIGHTERS: Record<FighterId, FighterDef> = {
  ember: {
    id: 'ember', name: 'Ember', style: 'Boxing', tagline: 'Chain quick punches, then close the gap with a blazing straight.',
    color: '#ff8848', speed: 1.97, radius: 0.37, stats: { power: 4, speed: 3, reach: 3, guard: 3 }, guardClip: 6, stanceClip: 0,
    moves: {
      punch: move('punch', 'Jab', 1, 0.39, 0.44, 1.05, 7, 'high', 'fistR'),
      kick: move('kick', 'Front kick', 4, 0.71, 0.47, 1.35, 13, 'mid', 'footR'),
      heavy: move('heavy', 'Hook', 3, 0.68, 0.45, 1.08, 17, 'mid', 'fistR'),
      low: move('low', 'Roundhouse', 5, 0.86, 0.46, 1.42, 16, 'high', 'footL'),
      special: move('special', 'Inferno Fist', 7, 1.26, 0.606, 1.6, 29, 'mid', 'fistL'),
    },
  },
  tide: {
    id: 'tide', name: 'Tide', style: 'Freestyle', tagline: 'Slip past an attack and counter with a wave of afterimages.',
    color: '#50f4ec', speed: 2.35, radius: 0.35, stats: { power: 2, speed: 5, reach: 3, guard: 3 }, guardClip: 6, stanceClip: 0,
    moves: {
      punch: move('punch', 'Double jab', 1, 0.63, 0.23, 1.12, 5, 'high', 'fistR'),
      kick: move('kick', 'Whip kick', 5, 0.8, 0.47, 1.4, 14, 'high', 'footL'),
      heavy: move('heavy', 'Rising tide', 2, 0.65, 0.5, 1.08, 17, 'mid', 'fistL'),
      low: move('low', 'Reef sweep', 4, 0.78, 0.48, 1.38, 13, 'low', 'footL'),
      special: move('special', 'Tidal Phantom', 7, 1.21, 0.54, 1.6, 27, 'mid', 'fistL'),
    },
  },
  nova: {
    id: 'nova', name: 'Nova', style: 'Taekwondo', tagline: 'Control the distance with long kicks and a spinning lightning strike.',
    color: '#d0a0ff', speed: 2.13, radius: 0.34, stats: { power: 3, speed: 4, reach: 5, guard: 2 }, guardClip: 6, stanceClip: 0,
    moves: {
      punch: move('punch', 'Snap kick', 1, 0.49, 0.43, 1.25, 8, 'mid', 'footL'),
      kick: move('kick', 'Side kick', 2, 0.7, 0.47, 1.46, 13, 'mid', 'footL'),
      heavy: move('heavy', '360° hook kick', 4, 0.98, 0.56, 1.42, 19, 'high', 'footL'),
      low: move('low', 'Axe kick', 3, 0.89, 0.5, 1.28, 16, 'mid', 'footL'),
      special: move('special', 'Thunder Cyclone', 7, 1.43, 0.56, 1.75, 29, 'mid', 'footL'),
    },
  },
  basalt: {
    id: 'basalt', name: 'Basalt', style: 'Wrestling', tagline: 'Absorb pressure, then shake the ground with a two-fist slam.',
    color: '#ffba53', speed: 1.59, radius: 0.48, stats: { power: 5, speed: 1, reach: 3, guard: 5 }, guardClip: 6, stanceClip: 0,
    moves: {
      punch: move('punch', 'Lariat', 1, 0.6, 0.44, 1.4, 11, 'high', 'fistR'),
      kick: move('kick', 'Shoulder charge', 2, 0.84, 0.48, 1.38, 15, 'mid', 'chest'),
      heavy: move('heavy', 'Press slam', 5, 1.31, 0.21, 1.05, 22, 'throw', 'fistR'),
      low: move('low', 'Bear hug', 3, 1.01, 0.27, 1.08, 19, 'throw', 'fistR'),
      special: move('special', 'Earthbreaker', 7, 1.5, 0.63, 2.4, 32, 'quake', 'fistR'),
    },
  },
  kite: {
    id: 'kite', name: 'Kite', style: 'Kung fu', tagline: 'Sweep low and launch a flying kick through a trail of wind.',
    color: '#c3fc56', speed: 2.43, radius: 0.34, stats: { power: 3, speed: 5, reach: 4, guard: 1 }, guardClip: 6, stanceClip: 0,
    moves: {
      punch: move('punch', 'Twin palms', 1, 0.46, 0.36, 1.12, 8, 'high', 'fistR'),
      kick: move('kick', 'Flying side kick', 3, 0.86, 0.49, 1.56, 16, 'high', 'footL'),
      heavy: move('heavy', 'Butterfly kick', 4, 0.94, 0.48, 1.47, 18, 'high', 'footL'),
      low: move('low', 'Silk sweep', 2, 0.68, 0.48, 1.33, 12, 'low', 'footL'),
      special: move('special', 'Wind Mirage', 7, 1.37, 0.56, 1.85, 27, 'mid', 'footL'),
    },
  },
  rime: {
    id: 'rime', name: 'Rime', style: 'Savate', tagline: 'Fire an ice lance down a straight lane. Sidestep or guard.',
    color: '#79dfff', speed: 2.12, radius: 0.35, stats: { power: 3, speed: 4, reach: 5, guard: 2 }, guardClip: 6, stanceClip: 0,
    moves: {
      punch: move('punch', 'Lead straight', 1, 0.43, 0.44, 1.1, 7, 'high', 'fistR'),
      kick: move('kick', 'Chass\u00e9', 2, 0.74, 0.46, 1.49, 14, 'mid', 'footL'),
      heavy: move('heavy', 'Crescent heel', 3, 0.83, 0.48, 1.37, 18, 'high', 'footR'),
      low: move('low', 'Shin scrape', 4, 0.77, 0.45, 1.34, 13, 'low', 'footR'),
      special: move('special', 'Ice Lance', 5, 1.29, 0.34, 5.4, 25, 'mid', 'fistL'),
    },
  },
  brass: {
    id: 'brass', name: 'Brass', style: 'Sumo', tagline: 'Return high and mid strikes. Wait it out, sweep or throw.',
    color: '#ff9c59', speed: 1.72, radius: 0.42, stats: { power: 5, speed: 2, reach: 2, guard: 5 }, guardClip: 6, stanceClip: 0,
    moves: {
      punch: move('punch', 'Palm thrust', 1, 0.56, 0.45, 1.15, 8, 'mid', 'fistR'),
      kick: move('kick', 'Overstep', 2, 0.83, 0.49, 1.29, 14, 'mid', 'chest'),
      heavy: move('heavy', 'Gate crash', 3, 0.83, 0.5, 1.35, 20, 'mid', 'fistL'),
      low: move('low', 'Belt lift', 4, 1.03, 0.31, 1.06, 16, 'throw', 'fistL'),
      special: move('special', 'Bell Return', 5, 1.12, 0.62, 5.5, 22, 'mid', 'chest'),
    },
  },
  pollen: {
    id: 'pollen', name: 'Pollen', style: 'Capoeira', tagline: 'Plant a flower that bursts underfoot. Jump or circle away.',
    color: '#ff86bb', speed: 2.31, radius: 0.34, stats: { power: 2, speed: 5, reach: 4, guard: 2 }, guardClip: 6, stanceClip: 0,
    moves: {
      punch: move('punch', 'Heel tap', 1, 0.48, 0.43, 1.21, 7, 'mid', 'footR'),
      kick: move('kick', 'Queixada', 2, 0.79, 0.49, 1.46, 15, 'high', 'footL'),
      heavy: move('heavy', 'Meia lua', 3, 0.88, 0.52, 1.41, 18, 'high', 'footR'),
      low: move('low', 'Rasteira', 4, 0.72, 0.46, 1.31, 12, 'low', 'footL'),
      special: move('special', 'Late Bloom', 5, 0.79, 0.49, 1.4, 23, 'low', 'fistR'),
    },
  },
  dusk: {
    id: 'dusk', name: 'Dusk', style: 'Silat', tagline: 'Draw a rival into striking range. Guard or step off the line.',
    color: '#c698ff', speed: 2.04, radius: 0.36, stats: { power: 3, speed: 3, reach: 4, guard: 3 }, guardClip: 6, stanceClip: 0,
    moves: {
      punch: move('punch', 'Knife hand', 1, 0.45, 0.44, 1.18, 8, 'high', 'fistL'),
      kick: move('kick', 'Sickle kick', 2, 0.77, 0.48, 1.42, 14, 'mid', 'footR'),
      heavy: move('heavy', 'Raking palm', 3, 0.72, 0.49, 1.17, 18, 'mid', 'fistR'),
      low: move('low', 'Ankle hook', 4, 0.72, 0.47, 1.35, 13, 'low', 'footL'),
      special: move('special', 'Moon Snare', 5, 0.99, 0.48, 3.85, 19, 'mid', 'fistR'),
    },
  },
}
export const FIGHTER_ORDER: FighterId[] = ['ember', 'tide', 'nova', 'basalt', 'kite', 'rime', 'brass', 'pollen', 'dusk']

export function ladderRivals(id: FighterId) {
  const start = FIGHTER_ORDER.indexOf(id)
  return [1, 3, 4, 2].map(offset => FIGHTER_ORDER[(start + offset) % FIGHTER_ORDER.length])
}

export const ARENAS: Record<ArenaId, ArenaDef> = {
  shrine: { id: 'shrine', name: 'Sunshaft Shrine', blurb: 'Mossy stone gates and drifting cherry blossoms.', accent: '#b9e769', radius: 6 },
  fuji: { id: 'fuji', name: 'Fuji Express', blurb: 'A red train beneath the snowline of Mount Fuji.', accent: '#7cc6ff', radius: 6 },
  falls: { id: 'falls', name: 'Amber Falls', blurb: 'Golden mist above a waterfall at sunset.', accent: '#ffb35c', radius: 6 },
  bluff: { id: 'bluff', name: 'Seabreeze Bluff', blurb: 'Open skies and wild grass on the ocean cliffs.', accent: '#8ff0c8', radius: 6 },
  cinder: { id: 'cinder', name: 'Cinder Pass', blurb: 'A crimson moon above the volcanic valley.', accent: '#ff5a3c', radius: 6 },
  relay: { id: 'relay', name: 'Dune Relay', blurb: 'Striped balloons ride the thermals over red mesas.', accent: '#ffcb48', radius: 6 },
  spire: { id: 'spire', name: 'Skyline Spin', blurb: 'Morning lights on the wheel above the city.', accent: '#ff9ab5', radius: 6 },
  floe: { id: 'floe', name: 'Orca Sound', blurb: 'An orca breaches under dancing northern lights.', accent: '#55ffde', radius: 6 },
  harvest: { id: 'harvest', name: 'Saffron Vale', blurb: 'Windmills turn above a sea of sunflowers.', accent: '#ffce3d', radius: 6 },
}
export const ARENA_ORDER: ArenaId[] = ['shrine', 'fuji', 'falls', 'bluff', 'cinder', 'relay', 'spire', 'floe', 'harvest']
export const DIFFICULTIES = ['Easy', 'Intermediate', 'Hard', 'Expert', 'Nightmare'] as const
