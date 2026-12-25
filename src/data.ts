/** Roster and arena facts. Numbers of a fighter's own clips come from colab/data/clips. */
import type { ArenaDef, ArenaId, FighterDef, FighterId, HitKind, MoveDef, MoveSlot, Socket } from './contract'
import motions from './fighters/moves/moves.json'

/** A move with its own clip in the fighter's file. */
const move = (slot: MoveSlot, name: string, clip: number, duration: number, hit: number, range: number, damage: number, kind: HitKind, limb: Socket): MoveDef =>
  ({ slot, name, clip, duration, hit, range, near: 0, damage, kind, limb })
/** A recorded move. tempo stretches it, 1 = as fast as it was cut. */
function act(slot: MoveSlot, name: string, clip: keyof typeof motions, range: number, damage: number, kind: HitKind, tempo = 1): MoveDef {
  const m = motions[clip]
  return { slot, name, clip, duration: +(m.time * tempo).toFixed(3), hit: m.hit, range, near: Math.max(0.74, Math.min(range - 0.05, m.far * 0.9 + 0.1)), damage, kind, limb: m.limb as Socket }
}

/* Bones carry a side suffix: '-1' is L here, '1' is R (Fist-1 = fistL). */
export const FIGHTERS: Record<FighterId, FighterDef> = {
  ember: {
    id: 'ember', name: 'Ember', style: 'Boxing', tagline: 'Chain quick punches, then close the gap with a blazing straight.',
    color: '#ff8848', speed: 1.97, radius: 0.37, stats: { power: 4, speed: 3, reach: 3, guard: 3 }, guardClip: 6, stanceClip: 0,
    moves: {
      punch: act('punch', 'Jab', 'jab', 1.05, 7, 'high', 1.08),
      cross: act('punch', 'Cross', 'cross', 1.1, 7, 'high', 0.94),
      heavy: act('heavy', 'Hook', 'hook', 1.08, 17, 'mid', 1.2),
      kick: act('kick', 'Push kick', 'push-kick', 1.35, 13, 'mid', 1.1),
      star: act('kick', 'High roundhouse', 'head-kick', 1.42, 25, 'high', 0.92),
      low: act('low', 'Body roundhouse', 'body-kick', 1.42, 16, 'mid', 1.18),
      spin: act('heavy', 'Turning heel', 'back-kick', 1.42, 16, 'mid', 1.04),
      air: act('kick', 'Leaping kick', 'air-front-kick', 1.35, 12, 'high'),
      dash: act('heavy', 'Superman punch', 'superman', 1.3, 15, 'high'),
      special: act('special', 'Inferno Fist', 'one-two', 1.6, 29, 'mid', 1.14),
    },
  },
  tide: {
    id: 'tide', name: 'Tide', style: 'Freestyle', tagline: 'Slip past an attack and counter with a wave of afterimages.',
    color: '#50f4ec', speed: 2.35, radius: 0.35, stats: { power: 2, speed: 5, reach: 3, guard: 3 }, guardClip: 6, stanceClip: 0,
    moves: {
      punch: act('punch', 'Backfist', 'backfist', 1.12, 6, 'high', 1.1),
      cross: act('punch', 'Low cross', 'body-cross', 1.12, 6, 'mid'),
      heavy: act('heavy', 'Rising tide', 'rear-uppercut', 1.08, 17, 'mid', 1.05),
      kick: act('kick', 'Whip kick', 'mawashi', 1.4, 14, 'high'),
      star: act('kick', 'Breaker heel', 'spin-crescent', 1.46, 26, 'high', 0.9),
      low: act('low', 'Reef sweep', 'cut-sweep', 1.38, 13, 'low', 1.05),
      spin: act('heavy', 'Whirlpool', 'hook-kick', 1.42, 15, 'high', 0.96),
      air: act('kick', 'Riptide heel', 'air-spin-kick', 1.35, 12, 'high'),
      dash: act('heavy', 'Flying knee', 'flying-knee', 1.2, 15, 'mid'),
      special: move('special', 'Tidal Phantom', 7, 1.21, 0.54, 1.6, 27, 'mid', 'fistL'),
    },
  },
  nova: {
    id: 'nova', name: 'Nova', style: 'Taekwondo', tagline: 'Control the distance with long kicks and a spinning lightning strike.',
    color: '#d0a0ff', speed: 2.13, radius: 0.34, stats: { power: 3, speed: 4, reach: 5, guard: 2 }, guardClip: 6, stanceClip: 0,
    moves: {
      punch: act('punch', 'Lead side kick', 'lead-side-kick', 1.25, 8, 'mid', 0.78),
      cross: act('punch', 'Snap kick', 'front-kick', 1.35, 7, 'mid', 0.78),
      heavy: act('heavy', '360\u00b0 hook kick', 'hook-kick', 1.42, 18, 'high'),
      kick: act('kick', 'Side kick', 'side-kick', 1.44, 13, 'mid', 0.96),
      star: act('kick', 'Tornado kick', 'tornado', 1.5, 25, 'high', 0.86),
      low: act('low', 'Axe kick', 'axe-kick', 1.28, 16, 'high', 1.06),
      spin: act('heavy', 'Orbit kick', 'spin-crescent', 1.46, 15, 'high', 0.94),
      air: act('kick', 'Falling axe', 'air-axe-kick', 1.35, 13, 'high'),
      dash: act('heavy', 'Flying side kick', 'flying-side-kick', 1.5, 16, 'high'),
      special: act('special', 'Thunder Cyclone', 'twist-kick', 1.75, 29, 'mid', 1.45),
    },
  },
  basalt: {
    id: 'basalt', name: 'Basalt', style: 'Wrestling', tagline: 'Absorb pressure, then shake the ground with a two-fist slam.',
    color: '#ffba53', speed: 1.59, radius: 0.48, stats: { power: 5, speed: 1, reach: 3, guard: 5 }, guardClip: 6, stanceClip: 0,
    moves: {
      punch: act('punch', 'Lariat', 'rear-hook', 1.4, 11, 'high', 1.04),
      cross: act('punch', 'Forearm smash', 'elbow', 1.3, 11, 'high', 1.2),
      heavy: move('heavy', 'Press slam', 5, 1.31, 0.21, 1.05, 22, 'throw', 'fistR'),
      kick: act('kick', 'Shoulder charge', 'shoulder', 1.38, 15, 'mid', 1.05),
      star: act('kick', 'Dropkick', 'dropkick', 1.5, 27, 'high', 0.9),
      low: move('low', 'Bear hug', 3, 1.01, 0.27, 1.08, 19, 'throw', 'fistR'),
      spin: act('heavy', 'Millstone kick', 'hook-kick', 1.42, 19, 'high', 1.14),
      air: act('kick', 'Avalanche kick', 'air-side-kick', 1.36, 15, 'high', 1.08),
      dash: act('heavy', 'Big boot', 'front-kick', 1.45, 18, 'high', 1.12),
      special: move('special', 'Earthbreaker', 7, 1.5, 0.63, 2.4, 32, 'quake', 'fistR'),
    },
  },
  kite: {
    id: 'kite', name: 'Kite', style: 'Kung fu', tagline: 'Sweep low and launch a flying kick through a trail of wind.',
    color: '#c3fc56', speed: 2.43, radius: 0.34, stats: { power: 3, speed: 5, reach: 4, guard: 1 }, guardClip: 6, stanceClip: 0,
    moves: {
      punch: act('punch', 'Twin palms', 'twin-palms', 1.14, 9, 'mid', 0.88),
      cross: act('punch', 'Crane beak', 'backfist', 1.16, 9, 'high', 1.05),
      heavy: act('heavy', 'Butterfly kick', 'butterfly', 1.47, 20, 'high', 0.96),
      kick: act('kick', 'Flying side kick', 'flying-side-kick', 1.6, 16, 'high', 0.92),
      star: act('kick', 'Dragon tail', 'twist-kick', 1.56, 28, 'high', 0.86),
      low: act('low', 'Silk sweep', 'spin-sweep', 1.36, 13, 'low', 0.84),
      spin: act('heavy', 'Lotus wheel', 'spin-crescent', 1.46, 16, 'high', 0.92),
      air: act('kick', 'Falling crane', 'air-side-kick', 1.4, 13, 'high'),
      dash: act('heavy', 'Tornado kick', 'tornado', 1.5, 16, 'high'),
      special: move('special', 'Wind Mirage', 7, 1.37, 0.56, 1.85, 27, 'mid', 'footL'),
    },
  },
  rime: {
    id: 'rime', name: 'Rime', style: 'Savate', tagline: 'Fire an ice lance down a straight lane. Sidestep or guard.',
    color: '#79dfff', speed: 2.12, radius: 0.35, stats: { power: 3, speed: 4, reach: 5, guard: 2 }, guardClip: 6, stanceClip: 0,
    moves: {
      punch: act('punch', 'Lead straight', 'lunge-jab', 1.1, 7, 'high'),
      cross: act('punch', 'Reverse straight', 'reverse-punch', 1.15, 7, 'high', 0.92),
      heavy: act('heavy', 'Crescent heel', 'crescent', 1.37, 18, 'high', 1.1),
      kick: act('kick', 'Chass\u00e9', 'side-kick', 1.49, 14, 'mid', 0.96),
      star: act('kick', 'Double fouett\u00e9', 'double-kick', 1.5, 26, 'high', 0.84),
      low: act('low', 'Shin scrape', 'low-kick', 1.34, 13, 'low', 1.1),
      spin: act('heavy', 'Revers tournant', 'hook-kick', 1.44, 16, 'high', 0.98),
      air: act('kick', 'Glacier drop', 'air-front-kick', 1.4, 12, 'high'),
      dash: act('heavy', 'Flying front kick', 'flying-front-kick', 1.5, 16, 'high'),
      special: move('special', 'Ice Lance', 5, 1.29, 0.34, 5.4, 25, 'mid', 'fistL'),
    },
  },
  brass: {
    id: 'brass', name: 'Brass', style: 'Sumo', tagline: 'Return high and mid strikes. Wait it out, sweep or throw.',
    color: '#ff9c59', speed: 1.72, radius: 0.42, stats: { power: 5, speed: 2, reach: 2, guard: 5 }, guardClip: 6, stanceClip: 0,
    moves: {
      punch: act('punch', 'Palm thrust', 'twin-palms', 1.15, 8, 'mid', 1.08),
      cross: act('punch', 'Bell palm', 'cross', 1.18, 8, 'high', 1.1),
      heavy: act('heavy', 'Gate crash', 'rear-elbow', 1.35, 20, 'mid', 1.45),
      kick: act('kick', 'Overstep', 'shoulder', 1.29, 14, 'mid', 1.03),
      star: act('kick', 'Mountain stomp', 'axe-kick', 1.4, 26, 'high', 0.9),
      low: move('low', 'Belt lift', 4, 1.03, 0.31, 1.06, 16, 'throw', 'fistL'),
      spin: act('heavy', 'Turning gate', 'back-kick', 1.4, 18, 'mid', 1.12),
      air: act('kick', 'Falling bell', 'air-front-kick', 1.32, 14, 'high', 1.1),
      dash: act('heavy', 'Tachiai', 'shoulder', 1.35, 17, 'mid', 0.95),
      special: move('special', 'Bell Return', 5, 1.12, 0.62, 5.5, 22, 'mid', 'chest'),
    },
  },
  pollen: {
    id: 'pollen', name: 'Pollen', style: 'Capoeira', tagline: 'Plant a flower that bursts underfoot. Jump or circle away.',
    color: '#ff86bb', speed: 2.31, radius: 0.34, stats: { power: 2, speed: 5, reach: 4, guard: 2 }, guardClip: 6, stanceClip: 0,
    moves: {
      punch: act('punch', 'Heel tap', 'lead-side-kick', 1.21, 7, 'mid', 0.75),
      cross: act('punch', 'Ponteira', 'front-kick', 1.3, 7, 'mid', 0.78),
      heavy: act('heavy', 'Meia lua', 'meia-lua', 1.41, 18, 'high', 0.96),
      kick: act('kick', 'Queixada', 'crescent', 1.46, 15, 'high', 1.06),
      star: act('kick', 'A\u00fa batido', 'handstand-kick', 1.5, 26, 'high', 0.82),
      low: act('low', 'Rasteira', 'cut-sweep', 1.31, 12, 'low', 0.98),
      spin: act('heavy', 'Armada', 'spin-crescent', 1.44, 15, 'high', 0.92),
      air: act('kick', 'Parafuso', 'air-spin-kick', 1.35, 12, 'high'),
      dash: act('heavy', 'Cartwheel kick', 'cartwheel', 1.45, 15, 'high', 0.94),
      special: move('special', 'Late Bloom', 5, 0.79, 0.49, 1.4, 23, 'low', 'fistR'),
    },
  },
  dusk: {
    id: 'dusk', name: 'Dusk', style: 'Silat', tagline: 'Draw a rival into striking range. Guard or step off the line.',
    color: '#c698ff', speed: 2.04, radius: 0.36, stats: { power: 3, speed: 3, reach: 4, guard: 3 }, guardClip: 6, stanceClip: 0,
    moves: {
      punch: act('punch', 'Knife hand', 'backfist', 1.18, 8, 'high', 1.04),
      cross: act('punch', 'Short elbow', 'elbow', 1.12, 8, 'high', 0.94),
      heavy: act('heavy', 'Rising knee', 'knee', 1.17, 18, 'mid', 1.18),
      kick: act('kick', 'Sickle kick', 'body-kick', 1.42, 14, 'mid', 1.1),
      star: act('kick', 'Eclipse kick', 'back-kick', 1.46, 26, 'mid', 0.86),
      low: act('low', 'Ankle hook', 'spin-sweep', 1.35, 13, 'low', 0.86),
      spin: act('heavy', 'Full moon', 'hook-kick', 1.42, 16, 'high', 0.98),
      air: act('kick', 'Night drop', 'air-side-kick', 1.4, 12, 'high'),
      dash: act('heavy', 'Flying knee', 'flying-knee', 1.2, 15, 'mid'),
      special: move('special', 'Moon Snare', 5, 0.99, 0.48, 3.85, 19, 'mid', 'fistR'),
    },
  },
  veil: {
    id: 'veil', name: 'Veil', style: 'Ninjutsu', tagline: 'Vanish in smoke and kick from the other side. Watch for the red sash.',
    color: '#e0476f', speed: 2.42, radius: 0.34, stats: { power: 3, speed: 5, reach: 3, guard: 2 }, guardClip: 1, stanceClip: 0,
    moves: {
      punch: act('punch', 'Quiet knock', 'body-jab', 1.14, 7, 'mid', 0.98),
      cross: act('punch', 'Blind corner', 'elbow', 1.12, 7, 'high', 0.92),
      heavy: act('heavy', 'Shadow heel', 'back-kick', 1.44, 18, 'mid', 0.98),
      kick: act('kick', 'Door bolt', 'lead-head-kick', 1.42, 14, 'high', 1.04),
      star: act('kick', 'Nightfall', 'tornado', 1.5, 26, 'high', 0.86),
      low: act('low', 'Loose thread', 'spin-sweep', 1.33, 12, 'low', 0.88),
      spin: act('heavy', 'Night wheel', 'twist-kick', 1.5, 15, 'high', 0.94),
      air: act('kick', 'Falling leaf', 'air-axe-kick', 1.35, 12, 'high'),
      dash: act('heavy', 'Silent entry', 'flying-side-kick', 1.5, 15, 'high'),
      special: act('special', 'Other Side', 'other-side', 1.7, 27, 'mid'),
    },
  },
  flare: {
    id: 'flare', name: 'Flare', style: 'Jeet Kune Do', tagline: 'Catch a step with fast straights and finish with a flying side kick.',
    color: '#ff5148', speed: 2.24, radius: 0.35, stats: { power: 4, speed: 4, reach: 4, guard: 1 }, guardClip: 1, stanceClip: 0,
    moves: {
      punch: act('punch', 'First bell', 'lunge-jab', 1.1, 6, 'high', 1.06),
      cross: act('punch', 'Second bell', 'reverse-punch', 1.12, 6, 'high', 0.94),
      heavy: act('heavy', 'Backdraft', 'hook-kick', 1.42, 18, 'high', 0.98),
      kick: act('kick', 'Switchback', 'lead-side-kick', 1.34, 13, 'mid', 1.18),
      star: act('kick', 'Double take', 'double-kick', 1.5, 26, 'high', 0.84),
      low: act('low', 'Speed bump', 'low-kick', 1.3, 12, 'low', 1.12),
      spin: act('heavy', 'Turntable', 'tornado', 1.48, 15, 'high', 0.92),
      air: act('kick', 'Rooftop drop', 'air-side-kick', 1.4, 12, 'high'),
      dash: act('heavy', 'Skip beat', 'flying-front-kick', 1.5, 16, 'high'),
      special: act('special', 'Red Dragon', 'red-dragon', 1.66, 21, 'mid'),
    },
  },
  slate: {
    id: 'slate', name: 'Slate', style: 'Hapkido', tagline: 'Wipe a strike aside, then answer with jumping and spinning kicks.',
    color: '#c4d2e2', speed: 2.1, radius: 0.37, stats: { power: 4, speed: 3, reach: 4, guard: 3 }, guardClip: 1, stanceClip: 0,
    moves: {
      punch: act('punch', 'Receipt', 'jab', 1.08, 8, 'high', 1.16),
      cross: act('punch', 'Countersign', 'rear-elbow', 1.14, 8, 'high', 0.98),
      heavy: act('heavy', 'Closing time', 'back-kick', 1.44, 18, 'mid', 1),
      kick: act('kick', 'Clearance', 'side-kick', 1.46, 13, 'mid', 0.98),
      star: act('kick', 'Final notice', 'twist-kick', 1.54, 27, 'high', 0.88),
      spin: act('heavy', 'Revolving door', 'tornado', 1.5, 16, 'high', 0.9),
      low: act('low', 'Floor check', 'spin-sweep', 1.36, 13, 'low', 0.88),
      air: act('kick', 'Overtime', 'air-spin-kick', 1.38, 13, 'high'),
      dash: act('heavy', 'Hard stop', 'flying-side-kick', 1.52, 16, 'high', 0.98),
      special: act('special', 'Marked', 'marked', 1.5, 19, 'high'),
    },
  },
}
export const FIGHTER_ORDER: FighterId[] = ['ember', 'tide', 'nova', 'basalt', 'kite', 'rime', 'brass', 'pollen', 'dusk', 'veil', 'flare', 'slate']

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
