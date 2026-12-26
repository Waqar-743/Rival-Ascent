// The moves, as cuts from the recordings. from / hit / to are frames of the recording, time is the length in the game,
// at is the moment of contact (0..1). See cut() in bake.mjs for the other settings.
const ONE = 'B0367-S01-E02-T01', FRONT = 'B0367-S02-E02-T01', LOW = 'B0367-S03-E02-T01', HIGH = 'B0367-S04-E02-T01', SPIN = 'B0367-S05-E02-T01'
const hop = (h, a, b) => [[0, 0], [a, 0], [(a + b) / 2, h], [b, 0], [1, 0]], hold = (a, b, c, d) => [[0, 0], [a, 0], [b, 1], [c, 1], [d, 0], [1, 0]]
export const MOVES = {
  // hands
  'jab': { src: 'E1_JabLeft', from: 30, hit: 35, to: 42, time: .36, at: .42, limb: 'left hand', snap: 1 },
  'cross': { src: 'E4_CrossRight', from: 14, hit: 21, to: 35, time: .48, at: .42, limb: 'right hand', snap: 1 },
  'hook': { src: 'E6_HookRight', from: 24, hit: 32, to: 46, time: .54, at: .44, limb: 'right hand', mirror: true },
  'rear-hook': { src: 'E5_HookLeft', from: 19, hit: 29, to: 46, time: .58, at: .46, limb: 'left hand', mirror: true },
  'uppercut': { src: 'E8_UppercutRight', from: 10, hit: 20, to: 32, time: .56, at: .46, limb: 'right hand', mirror: true },
  'rear-uppercut': { src: 'E7_UppercutLeft', from: 17, hit: 28, to: 44, time: .62, at: .46, limb: 'left hand', mirror: true },
  'body-hook': { src: 'E10_BodyHookRight', from: 13, hit: 22, to: 37, time: .54, at: .46, limb: 'right hand', mirror: true },
  'body-cross': { src: 'E14_BodyCrossRight', from: 21, hit: 30, to: 47, time: .52, at: .44, limb: 'right hand' },
  'body-jab': { src: 'E16_BodyJabLeft', from: 15, hit: 21, to: 32, time: .42, at: .42, limb: 'left hand', snap: 1 },
  'backfist': { src: 'E11_BackfistLeft', from: 12, hit: 19, to: 30, time: .44, at: .44, limb: 'left hand', snap: 1 },
  'lunge-jab': { src: ONE, from: 470, hit: 549, to: 492, time: .44, at: .46, limb: 'left hand', after: [[.58, 550]] },
  'reverse-punch': { src: ONE, from: 556, hit: 590, to: 700, time: .56, at: .36, limb: 'right hand', after: [[.5, 596]] },
  'elbow': { src: 'E6_HookRight', from: 25, hit: 32, to: 46, time: .5, at: .44, limb: 'right elbow', mirror: true, bend: [['right arm', 138, hold(.05, .3, .6, 1)]] },
  'rear-elbow': { src: 'E5_HookLeft', from: 20, hit: 29, to: 45, time: .56, at: .46, limb: 'left elbow', mirror: true, bend: [['left arm', 138, hold(.05, .32, .62, 1)]] },
  'one-two': { src: ONE, from: 470, hit: 590, to: 700, time: 1.1, at: .56, limb: 'right hand', keys: [[.4, 549]], after: [[.68, 597]] },
  'twin-palms': { src: 'keyed:twin-palms', from: 1, hit: 40, to: 95, time: .52, at: .42, limb: 'left hand', face: 'body' },
  'shoulder': { src: 'keyed:shoulder', from: 1, hit: 46, to: 95, time: .8, at: .48, limb: 'right hand', part: 'shoulder', socket: 'chest' },
  // knees
  'knee': { src: FRONT, from: 145, hit: 208, to: 335, time: .6, at: .44, limb: 'right knee', keys: [[.12, 168]], after: [[.6, 214], [.72, 290]], bend: [['right leg', 118, hold(.02, .2, .7, .9)]] },
  'flying-knee': { src: FRONT, from: 145, hit: 208, to: 335, time: .78, at: .46, limb: 'right knee', keys: [[.15, 170]], after: [[.62, 214], [.76, 290]], bend: [['right leg', 122, hold(.02, .2, .74, .92)], ['left leg', 46, hold(.2, .4, .55, .75)]], lift: hop(.3, .16, .78) },
  // straight kicks
  'front-kick': { src: FRONT, from: 137, hit: 237, to: 345, time: .7, at: .46, limb: 'right foot', snap: 4, keys: [[.16, 178]] },
  'push-kick': { src: 'G17_PushKickLeft', from: 64, hit: 88, to: 104, time: .64, at: .48, limb: 'left foot', snap: 1 },
  'side-kick': { src: '135_11', from: 850, hit: 886, to: 968, time: .78, at: .44, limb: 'right foot', snap: 3, after: [[.7, 922]] },
  'lead-side-kick': { src: 'G1_SidekickLeadingLeft', from: 20, hit: 33, to: 48, time: .64, at: .46, limb: 'left foot', snap: 1 },
  'back-kick': { src: 'G4_SpinningBackKick', from: 15, hit: 37, to: 55, time: .84, at: .52, limb: 'left foot', mirror: true, snap: 1 },
  // round kicks
  'low-kick': { src: LOW, from: 262, hit: 361, to: 478, time: .68, at: .46, limb: 'right foot', snap: 4, keys: [[.18, 306]] },
  'body-kick': { src: 'G15_RoundhouseBodyRight', from: 5, hit: 18, to: 38, time: .7, at: .44, limb: 'right foot' },
  'head-kick': { src: HIGH, from: 285, hit: 363, to: 505, time: .78, at: .45, limb: 'right foot', snap: 4 },
  'lead-head-kick': { src: 'G10_RoundhouseLeadingLeft', from: 12, hit: 24, to: 41, time: .7, at: .46, limb: 'left foot', snap: 1 },
  'mawashi': { src: '135_07', from: 72, hit: 115, to: 176, time: .82, at: .45, limb: 'right foot', snap: 2 },
  'double-kick': { src: 'G16_DoubleKick', from: 23, hit: 41, to: 60, time: .96, at: .56, limb: 'right foot', mirror: true, snap: 1 },
  'axe-kick': { src: 'G6_AxeKick', from: 40, hit: 57, to: 67, time: .82, at: .54, limb: 'right foot', keys: [[.4, 53]] },
  'crescent': { src: 'G13_CrescentRight', from: 14, hit: 28, to: 43, time: .74, at: .46, limb: 'right foot' },
  // turning and acrobatic kicks
  'hook-kick': { src: SPIN, from: 215, hit: 352, to: 660, time: 1, at: .46, limb: 'right foot', after: [[.6, 440]] },
  'spin-crescent': { src: 'G20_ReverseSpinCrescentRight', from: 10, hit: 31, to: 45, time: .92, at: .54, limb: 'right foot', snap: 1 },
  'meia-lua': { src: 'G7_Capoeira', from: 2, hit: 27, to: 42, time: .94, at: .56, limb: 'left foot' },
  'handstand-kick': { src: '85_05', from: 440, hit: 545, to: 446, time: 1.1, at: .5, limb: 'right foot', after: [[.6, 556]] },
  'butterfly': { src: '87_01', from: 188, hit: 246, to: 318, time: .98, at: .5, limb: 'right foot' },
  'twist-kick': { src: '88_06', from: 28, hit: 71, to: 112, time: .96, at: .5, limb: 'right foot' },
  'tornado': { src: '90_06', from: 386, hit: 436, to: 474, time: .94, at: .48, limb: 'left foot', wind: [180, .36], face: 'body' },
  'cartwheel': { src: '88_04', from: 436, hit: 499, to: 530, time: .96, at: .56, limb: 'right foot' },
  // jumps built on the kicks above
  'flying-side-kick': { src: 'G1_SidekickLeadingLeft', from: 19, hit: 33, to: 48, time: .84, at: .5, limb: 'left foot', snap: 1, lift: hop(.42, .14, .86), raise: [['right leg', 62, hold(.2, .42, .58, .84)]], bend: [['right leg', 112, hold(.16, .42, .6, .86)]] },
  'flying-front-kick': { src: FRONT, from: 140, hit: 237, to: 345, time: .84, at: .5, limb: 'right foot', snap: 4, lift: hop(.36, .14, .84), raise: [['left leg', 44, hold(.2, .42, .56, .82)]], bend: [['left leg', 92, hold(.16, .4, .58, .84)]] },
  'dropkick': { src: FRONT, from: 140, hit: 237, to: 345, time: .98, at: .48, limb: 'right foot', snap: 4, lift: hop(.3, .14, .84), raise: [['left leg', 92, hold(.2, .42, .56, .82)]] },
  'superman': { src: 'E4_CrossRight', from: 13, hit: 21, to: 36, time: .7, at: .5, limb: 'right hand', snap: 1, lift: hop(.24, .12, .8), bend: [['right leg', 84, hold(.1, .4, .55, .82)]] },
  // attacks out of a jump
  'air-side-kick': { src: 'G1_SidekickLeadingLeft', from: 22, hit: 33, to: 44, time: .56, at: .42, limb: 'left foot', snap: 1, air: true, raise: [['right leg', 62, hold(0, .3, .7, 1)]], bend: [['right leg', 112, hold(0, .3, .7, 1)]] },
  'air-front-kick': { src: FRONT, from: 170, hit: 237, to: 320, time: .54, at: .42, limb: 'right foot', snap: 4, air: true, raise: [['left leg', 44, hold(0, .3, .7, 1)]], bend: [['left leg', 92, hold(0, .3, .7, 1)]] },
  'air-punch': { src: 'E4_CrossRight', from: 15, hit: 21, to: 33, time: .48, at: .4, limb: 'right hand', snap: 1, air: true, raise: [['left leg', 40, hold(0, .3, .7, 1)]], bend: [['right leg', 84, hold(0, .3, .7, 1)], ['left leg', 60, hold(0, .3, .7, 1)]] },
  'air-axe-kick': { src: 'G6_AxeKick', from: 44, hit: 57, to: 66, time: .58, at: .5, limb: 'right foot', air: true, keys: [[.3, 52]], bend: [['left leg', 70, hold(0, .3, .7, 1)]] },
  'air-spin-kick': { src: 'G20_ReverseSpinCrescentRight', from: 15, hit: 31, to: 43, time: .6, at: .5, limb: 'right foot', snap: 1, air: true, bend: [['left leg', 84, hold(0, .3, .7, 1)]] },
  // along the floor
  'spin-sweep': { src: 'keyed:spin-sweep', from: 1, hit: 50, to: 95, time: .86, at: .52, limb: 'right foot' },
  // finishing combinations, joined from the cuts above
  'other-side': { chain: [['vanish', .04, 1, .66], ['back-kick', .06, 1, .84]], skip: ['vanish'] },
  'red-dragon': { chain: [['lunge-jab', .02, .72, .36], ['cross', .16, .66, .25], ['jab', .1, .74, .23], ['flying-side-kick', .1, 1, .8]] },
  'marked': { chain: [['parry', 0, .92, .42], ['cross', .16, .68, .27], ['elbow', .12, .7, .3], ['hook-kick', .12, .95, .8]], skip: ['parry'] },
  // The trials hold full extension. Retrace the delivery after a short pause, then lift both hands to guard in the rig.
  'zen-straight': { src: 'ID014_ZEN_T4', from: 713, hit: 755, after: [[.44, 758]], to: 714, time: .56, at: .36, limb: 'right hand' },
  'kok-straight': { src: 'ID004_KOK_T1', from: 688, hit: 729, after: [[.44, 732]], to: 689, time: .56, at: .36, limb: 'right hand' },
  'kib-palm': { src: 'ID014_KIB_T4', from: 654, hit: 695, after: [[.49, 698]], to: 655, time: .48, at: .42, limb: 'right hand' },
  'cut-sweep': { src: 'keyed:cut-sweep', from: 1, hit: 45, to: 95, time: .74, at: .47, limb: 'right foot' },
}
/** Only used inside combinations. */
export const PARTS = {
  'vanish': { src: 'keyed:vanish', from: 1, hit: 67, to: 95, time: .62, at: .7, limb: 'right hand', face: 'hips', turn: -35 },
  'parry': { src: 'keyed:parry', from: 1, hit: 48, to: 95, time: .46, at: .5, limb: 'left hand', face: 'hips', turn: -35 },
}
