/**
 * Shared contract. Owned by the lead. Do NOT edit from a module task: if something is missing,
 * say so in your final report and work around it inside your own folder.
 *
 * World units are metres, Y up, the floor of every arena is y = 0, arena centre is the origin.
 * yaw = 0 faces +Z (the direction the GLB fighters face); yaw grows counter-clockwise seen from
 * above, so forward = (sin yaw, 0, cos yaw).
 */
import type * as T from 'three'

export type FighterId = 'ember' | 'tide' | 'nova' | 'basalt' | 'kite' | 'rime' | 'brass' | 'pollen' | 'dusk' | 'veil' | 'flare' | 'slate'
export type ArenaId = 'shrine' | 'fuji' | 'falls' | 'bluff' | 'cinder' | 'relay' | 'spire' | 'floe' | 'harvest'
export type Quality = 'low' | 'medium' | 'high'
export type Difficulty = 0 | 1 | 2 | 3 | 4
export type Side = 0 | 1
export interface Vec3 { x: number; y: number; z: number }

/* ───────────── moves ───────────── */
/** What a move counts as: decides sounds, effects and what it does to the rival. */
export type MoveSlot = 'punch' | 'kick' | 'heavy' | 'low' | 'special'
/** Every move a fighter owns. cross = second hit of the chain, heavy = its finisher, star = a perfectly timed kick,
    spin = the 360° kick after a first kick, air = the jumping kick, dash = out of a sprint. */
export type MoveKey = MoveSlot | 'cross' | 'star' | 'spin' | 'air' | 'dash'
export type HitKind = 'high' | 'mid' | 'low' | 'throw' | 'quake'
export interface MoveDef {
  slot: MoveSlot
  name: string
  /** Name of a recorded move (fighters/moves), or index into the fighter's own GLB animation list. */
  clip: number | string
  /** Whole move length in seconds at timeScale 1. */
  duration: number
  /** Fraction 0..1 of the clip where the blow lands. */
  hit: number
  /** Reach in metres, centre to centre. */
  range: number
  /** Centre to centre distance where the blow lands with the limb stretched; the lunge aims for it. */
  near: number
  damage: number
  kind: HitKind
  /** The limb that lands, for trails and hit sparks. */
  limb: Socket
}
export type Socket = 'fistL' | 'fistR' | 'footL' | 'footR' | 'head' | 'chest' | 'hips'

export interface FighterDef {
  id: FighterId
  name: string
  style: string
  tagline: string
  /** Identity colour, CSS hex. */
  color: string
  /** Walk speed, m/s. */
  speed: number
  /** Body radius for pushing, m. */
  radius: number
  stats: { power: number; speed: number; reach: number; guard: number } // 1..5 for the select screen
  moves: Record<MoveKey, MoveDef>
  /** Clip index for the guard and the idle stance. */
  guardClip: number
  stanceClip: number
}
export interface ArenaDef { id: ArenaId; name: string; blurb: string; accent: string; /** Radius of the walkable circle, m. */ radius: number }

/* ───────────── input ───────────── */
/** One simulation step of intent. Direction is camera-relative: x right, y up/away on screen, |v| <= 1. */
export interface Intent {
  x: number
  y: number
  sprint: boolean
  guard: boolean
  /** Edge-triggered, true for one step. */
  punch: boolean
  low: boolean
  special: boolean
  jump: boolean
  dodge: boolean
  /** Kick is held to charge and fires on release, like a shot in a football game. */
  kickHeld: boolean
  kickReleased: boolean
}

/* ───────────── simulation state (plain data, no three.js objects, JSON-serialisable) ───────────── */
export type Phase = 'intro' | 'fight' | 'ko' | 'roundEnd' | 'matchEnd'
export type Mode =
  | 'free'      // idle, walking, running, guarding, charging, airborne
  | 'attack'
  | 'stun'      // hit reaction
  | 'grabbed'
  | 'down'      // knocked off the feet, on the floor
  | 'rising'
  | 'dodge'
  | 'win'
  | 'lose'
export interface AttackState {
  slot: MoveSlot
  move: MoveKey
  clip: number | string
  /** Metres of ground the lunge covers until the blow lands. */
  travel: number
  /** 0..1 progress through the clip. */
  u: number
  hit: number
  /** Kick charge 0..1; 0 when it was not charged. */
  power: number
  /** Released inside the green window. */
  star: boolean
  /** Step in the punch chain, 0-based. */
  chain: number
  connected: boolean
}
export interface FighterState {
  side: Side
  id: FighterId
  pos: Vec3
  vel: Vec3
  yaw: number
  hp: number // 0..100
  energy: number // 0..100, special needs 100
  stamina: number // 0..100, sprint and dodge spend it
  mode: Mode
  /** Seconds since mode was entered, and how long it lasts when it is timed. */
  modeTime: number
  modeDuration: number
  attack: AttackState | null
  guarding: boolean
  /** 0..1 charge of a held kick, -1 when not charging. */
  charge: number
  grounded: boolean
  /** Direction the last blow came from, world space unit vector, and how hard (0..1). */
  hitDir: Vec3
  hitForce: number
  hitKind: HitKind
  /** 1 = the blow came round from the right hand side of the attacker, -1 = from the left. */
  hitTurn: number
  /** Consecutive hits landed. */
  combo: number
  sprinting: boolean
  bloom?: { x: number; z: number; age: number }
}
export interface MatchState {
  time: number
  phase: Phase
  phaseTime: number
  round: number
  clock: number
  wins: [number, number]
  /** Winner of the round/match once decided; null while open or for a draw. */
  winner: Side | null
  fighters: [FighterState, FighterState]
}
export interface MatchConfig {
  fighters: [FighterId, FighterId]
  arena: ArenaId
  difficulty: Difficulty
  /** Rounds needed to win. */
  target: number
  roundSeconds: number
  /** Side 1 is a CPU unless 'versus'; 'demo' has two CPUs; 'training' never ends and refills health. */
  mode: 'cpu' | 'versus' | 'demo' | 'training'
  seed: number
}

/* ───────────── events: the simulation speaks, audio / vfx / camera / HUD listen ───────────── */
export type GameEvent =
  | { type: 'roundIntro'; round: number; final: boolean }
  | { type: 'fight' }
  | { type: 'step'; side: Side; pos: Vec3; running: boolean }
  | { type: 'jump' | 'land' | 'dodge'; side: Side; pos: Vec3 }
  | { type: 'chargeStart' | 'chargeFull' | 'chargeCancel'; side: Side }
  /** The limb starts to travel. */
  | { type: 'whoosh'; side: Side; slot: MoveSlot; move: MoveKey; power: number }
  | { type: 'specialStart'; side: Side; id: FighterId }
  | { type: 'hit'; side: Side; target: Side; slot: MoveSlot; move: MoveKey; kind: HitKind; damage: number; pos: Vec3; dir: Vec3; power: number; star: boolean; combo: number; counter: boolean; final: boolean }
  | { type: 'block'; side: Side; target: Side; slot: MoveSlot; pos: Vec3; dir: Vec3 }
  | { type: 'parry'; side: Side; target: Side; pos: Vec3 }
  | { type: 'miss'; side: Side; slot: MoveSlot }
  | { type: 'grab'; side: Side; target: Side }
  | { type: 'quake'; side: Side; pos: Vec3 }
  | { type: 'down' | 'rise'; side: Side; pos: Vec3 }
  | { type: 'energyFull' | 'lowHealth' | 'notReady'; side: Side }
  | { type: 'ko'; winner: Side; loser: Side; perfect: boolean }
  | { type: 'timeUp'; winner: Side | null }
  | { type: 'roundEnd'; winner: Side | null }
  | { type: 'matchEnd'; winner: Side }

/* ───────────── modules ───────────── */
/** src/sim/index.ts → export function createMatch(config: MatchConfig): Match */
export interface Match {
  readonly config: MatchConfig
  readonly state: MatchState
  /** Fixed step, 1/120 s. cameraYaw turns screen-relative intents into world motion. p2 only in versus. */
  step(p1: Intent, cameraYaw: number, p2?: Intent): void
  /** Returns and clears the events since the last call. */
  drain(): GameEvent[]
}
export const STEP = 1 / 120

/** src/sim/input.ts → export function createInput(target: Window): InputSource */
export type KeyScheme = 'arrows' | 'wasd'
export interface InputSource {
  scheme: KeyScheme
  /** Called once per simulation step; consumes edges. */
  read(player: Side): Intent
  /** Physical keyboard state for on-screen feedback. */
  held?(code: string): boolean
  /** The touch layer in the UI writes here. Buttons are 'down' until 'up'. */
  touch: { /** run: known from arrows, which cannot be pushed further like a stick */ stick(x: number, y: number, mouse?: boolean, side?: Side, run?: boolean): void; button(name: 'punch' | 'kick' | 'low' | 'special' | 'guard' | 'dodge' | 'jump' | 'sprint', down: boolean, mouseCode?: string, time?: number, side?: Side): void }
  /** What this player used last. */
  uses?(player: Side): InputSource['device']
  /** Last device used, for prompt glyphs. */
  readonly device: 'keyboard' | 'gamepad' | 'touch'
  /** Vibrates a pad or phone where supported. */
  rumble(strength: number, seconds: number): void
  /** Drop everything that is held (pause, blur). */
  clear(): void
}

/** src/fighters/index.ts → export function loadFighter(id: FighterId, opts?: { variant?: 0 | 1 }): Promise<FighterView>. variant 1 = recoloured outfit for mirror matches. */
export type Emote = 'walkout' | 'taunt' | 'victory' | 'defeat' | 'bow' | 'recover' | 'fallen'
export interface FighterView {
  readonly id: FighterId
  readonly root: T.Group
  /** Poses the body from the state. dt is already time-scaled, so slow motion slows cloth and blends too. */
  update(state: FighterState, opponent: FighterState | null, dt: number, rival?: FighterView): void
  /** World-space contact on the last posed body strike, null for ranged moves. */
  readonly contact: T.Vector3 | null
  /** Cinematics only: plays a procedural performance instead of a state. t in seconds. */
  perform(emote: Emote, t: number, dt: number): void
  /** Cinematics only: a raw move clip at u 0..1, blended with the previous pose over ~0.1 s. */
  pose(clip: number | string, u: number, dt: number): void
  /** World position of a limb, valid after update/perform/pose. */
  socket(name: Socket, out: T.Vector3): T.Vector3
  /** Full pose for replays. */
  capture(out?: Float32Array): Float32Array
  apply(a: Float32Array, b: Float32Array, mix: number): void
  /** 0..1 white/coloured flash on hit, rim light tint, ghost opacity. */
  setFlash(amount: number, color?: string): void
  /** 0 = solid, 1 = gone. Dithers the body away while it blocks a camera move. */
  setVeil(amount: number): void
  dispose(): void
}

/** src/render/index.ts → export function createStage(canvas): Stage */
export interface Stage {
  readonly renderer: T.WebGLRenderer
  readonly scene: T.Scene
  readonly camera: T.PerspectiveCamera
  quality: Quality
  /** 'auto' lowers quality after sustained slow frames. */
  setQuality(q: Quality | 'auto'): void
  /** Screen treatment. All optional, 0 = off. */
  fx: { focus: number; aperture: number; letterbox: number; fade: number; radialBlur: number; saturation: number; flash: number }
  resize(): void
  warm(): Promise<void>
  render(dt: number): void
  /** Called after the browser gave back a lost graphics context. Drawing waits for it. */
  restored?: () => Promise<void>
}
/** src/arena/index.ts → export function loadArena(id: ArenaId, stage: Stage): Promise<ArenaView> */
export interface ArenaView {
  readonly def: ArenaDef
  readonly group: T.Group
  /** t in seconds. excitement 0..1 drives crowd, banners, embers. */
  update(t: number, dt: number, camera: T.PerspectiveCamera, excitement: number): void
  /** Walkout path for the entrance film: from the gate to the ring edge, floor height included. */
  readonly entrance: { from: Vec3; to: Vec3 }
  /** Uploads its pictures again after the graphics card was reset. */
  refresh(): Promise<void>
  dispose(): void
}

/** src/cine/index.ts → export function createDirector(stage: Stage): Director */
export interface Director {
  /** Boot / title film. Loops. Returns nothing; reads views it is given. */
  startTitle(hero: FighterView, arena: ArenaView): void
  /** Pre-match walkout with both fighters. */
  startWalkout(a: FighterView, b: FighterView, arena: ArenaView): void
  startSelect(hero: FighterView): void
  /** Arena picker: slow wide beauty orbit that shows the place, with the hero small in it. */
  startArena?(hero: FighterView, arena: ArenaView): void
  /** Fractions of the screen covered by menu panels; films keep their subject centred in what is left. */
  inset?: { left: number; bottom: number }
  startMatch(a: FighterView, b: FighterView, arena: ArenaView, local?: Side): void
  /** Uses frames recorded by update() during the match. */
  startReplay(): void
  startVictory(winner: FighterView, loser: FighterView, knockout?: boolean): void
  /** Advance camera, vfx and the active film. rawDt is wall time. Returns the time scale the simulation should use. */
  update(rawDt: number, match: MatchState | null): number
  /** Finish the match frame after both poses and events are available. */
  present(match: MatchState, scale: number): void
  event(e: GameEvent): void
  /** True when a walkout / replay / victory film has finished, or after skip(). */
  readonly done: boolean
  skip(): void
  /** Captions a film wants on screen, e.g. fighter name cards. Null when none. */
  readonly caption: { kicker: string; title: string; detail: string; side: Side; color: string } | null
  /** Sound cues from films, drained by the lead into audio.cue(). */
  drainCues(): FilmCue[]
  /** Yaw that input uses so 'up' is away from the camera. */
  readonly cameraYaw: number
  shakeScale: number
  reducedMotion: boolean
}
export type FilmCue = 'step' | 'whoosh' | 'impact' | 'bass' | 'riser' | 'cloth' | 'breath'

/** src/audio/index.ts → export function createAudio(): AudioDirector */
export type MusicState = 'title' | 'select' | 'walkout' | 'fight' | 'final' | 'victory' | 'defeat' | 'off'
export interface AudioDirector {
  /** Must run inside a user gesture. */
  unlock(): Promise<void>
  setMusic(s: MusicState, arena?: ArenaId): void
  /** All simulation events go here; it decides sfx, crowd, grunts and announcer lines. */
  event(e: GameEvent, match: MatchState): void
  cue(c: FilmCue): void
  ui(s: 'move' | 'confirm' | 'back' | 'start' | 'error'): void
  announce(line: 'versus' | 'name' | 'choose' | 'ready' | 'victory' | 'defeat', fighter?: FighterId): void
  /** 1 normal, below 1 pitches and filters the world down during slow motion. */
  setTimeScale(s: number): void
  setListener(x: number, z: number, yaw: number): void
  volumes: { master: number; music: number; sfx: number; voice: number }
  muted: boolean
  /** Latest announcer line, for captions. */
  readonly caption: string | null
  update(dt: number, excitement: number): void
}

/** src/ui/index.ts → export function createUI(root: HTMLElement, host: UIHost): UI */
export interface Settings {
  quality: Quality | 'auto'
  master: number; music: number; sfx: number; voice: number
  scheme: KeyScheme
  captions: boolean
  shake: number // 0..1
  reducedMotion: boolean
  leftHanded: boolean
  onScreen?: boolean
  /** Walking on the screen: a round stick or four arrows. */
  walk?: 'stick' | 'arrows'
  /** Own places of the on-screen buttons, see ui/layout.ts. */
  layouts?: Record<string, Record<string, [number, number, number]>>
}
export interface FightChoice {
  mode: 'ladder' | 'single' | 'versus' | 'training'
  player: FighterId
  rival: FighterId
  arena: ArenaId
  difficulty: Difficulty
  rivals?: FighterId[]
}
export interface UIHost {
  settings: Settings
  input: InputSource
  /** Settings object was mutated. */
  settingsChanged(): void
  sound(s: 'move' | 'confirm' | 'back' | 'start' | 'error'): void
  /** Title was pressed; the first user gesture. */
  enter(): void
  /** The highlighted fighter/arena changed so the lead can swap the 3D scene behind the UI. */
  previewFighter(id: FighterId): void
  previewArena(id: ArenaId): void
  start(cfg: FightChoice): void
  pause(on: boolean): void
  rematch(): void
  next(): void
  quit(): void
  skip(): void
  fullscreen(): void
}
export type Screen = 'loading' | 'title' | 'menu' | 'fighter' | 'rival' | 'arena' | 'ladder' | 'film' | 'match' | 'result'
export interface ResultInfo {
  won: boolean; player: FighterId; rival: FighterId; score: [number, number]
  mode: FightChoice['mode']
  ladder: { index: number; rivals: FighterId[]; cleared: boolean } | null
  stats: { damage: number; bestCombo: number; stars: number; parries: number; seconds: number }
}
export interface UI {
  show(screen: Screen): void
  readonly screen: Screen
  /** Fractions of the viewport covered by the current menu panel (0 when none). */
  readonly inset?: { left: number; bottom: number }
  progress(fraction: number): void
  /** The Back button of a phone: closes a page, pauses a fight, skips a film. False when there is nothing left to close. */
  back(): boolean
  /** Opens the pause page if a fight is on the screen. */
  pause(): void
  /** Every rendered frame in a match. */
  hud(m: MatchState, cfg: MatchConfig, dt: number): void
  event(e: GameEvent, m: MatchState): void
  film(caption: Director['caption'], kind: 'title' | 'walkout' | 'replay' | 'victory'): void
  subtitle(text: string | null): void
  /** Sweeps the emblem across the screen to hide a cut between the fight and a film. */
  wipe(): void
  result(r: ResultInfo): void
  /** Menus, called each frame so pads can drive them. */
  update(dt: number): void
}
