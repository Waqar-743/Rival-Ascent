import { FIGHTER_ORDER } from '../data'
import type { FighterId } from '../contract'
const paths = {
  phones: 'M1 5H11V23H1ZM3 7V19H9V7ZM13 1H23V19H13ZM15 3V15H21V3Z',
  ladder: 'M1 21 15 2 23 21 14 13 14 17 11 14Z',
  single: 'M1 1 8 4 18 15 21 12 22 15 15 22 12 21 15 18 4 8ZM23 1 21 8 16 12 13 9ZM7 13 11 17 6 23 1 18Z',
  versus: 'M3 4H10V12H3ZM0 22 2 14H11V21ZM15 4H22V12H15ZM13 22V14H22L24 21Z',
  board: 'M9 2 15 1V22H9ZM1 9 7 8V22H1ZM17 12 23 11V22H17Z',
  training: 'M2 12 4 4 12 1 20 4 22 12 18 19 12 22 4 18ZM7 12 12 17 17 12 12 7Z',
  controls: 'M1 3 11 6V22L1 18ZM13 6 23 3V18L13 22Z',
  settings:
    'M10 1H15L16 5 20 4 23 9 20 12 23 16 20 20 16 19 14 23H9L8 19 4 20 1 16 4 12 1 9 4 4 8 5ZM8 12 12 16 16 12 12 8Z',
  punch: 'M2 6 7 2 19 1 23 6 21 14 16 17 6 16 1 12ZM6 18 18 19 17 23H6Z',
  kick: 'M8 1 16 2 15 11 22 14 24 19H7ZM7 20 24 20 23 23H7ZM1 4 6 5 5 7 0 7ZM2 10 6 10 5 12 1 13ZM0 16 5 15 5 18 1 18Z',
  low: 'M1 17 20 11 24 17 17 20ZM4 13 17 6 20 9Z',
  guard: 'M2 4 13 1 22 5 20 15 12 23 4 16ZM12 5V18L17 13 18 7Z',
  dodge: 'M1 6 12 12 0 19 5 12ZM11 3 24 12 10 21 16 12Z',
  sprint: 'M0 4 6 3 14 12 6 21 0 20 6 12ZM10 4 16 3 24 12 16 21 10 20 16 12Z',
  jump: 'M1 14 13 1 23 14 15 10 13 23 8 23 10 10Z',
  special: 'M13 0 15 8 24 8 17 14 20 23 12 18 3 23 7 14 0 9 9 8Z',
  pause: 'M5 3H11L9 21H3ZM15 3H21L19 21H13Z',
  back: 'M2 12 13 1 10 9 24 10 22 15 10 15 13 22Z',
  pad: 'M0 20 3 6 8 4 15 5 21 5 24 20 20 21 16 16H8L4 21ZM5 10V12H7V14H9V12H11V10H9V8H7V10ZM15 11H18V14H15ZM18 8H21V11H18Z',
  keys: 'M1 5 23 4V19L0 20ZM5 14V16H18V14ZM4 8V11H7V8ZM10 8V11H13V8ZM16 8V11H19V8Z',
  full: 'M2 2H10L5 5 2 11ZM22 2V11L19 5 13 2ZM2 22V13L5 19 11 22ZM22 22H13L19 19 22 13Z',
}
export const sprite = `<svg width="0" height="0" style="position:absolute" aria-hidden="true">${Object.entries(
  paths,
)
  .map(([k, p]) => `<symbol id="ra-${k}" viewBox="0 0 24 24"><path fill-rule="evenodd" d="${p}"/></symbol>`)
  .join('')}</svg>`
export const icon = (id: string) => `<svg class="glyph" aria-hidden="true"><use href="#ra-${id}"/></svg>`
export function face(id: FighterId) {
  const i = FIGHTER_ORDER.indexOf(id)
  if (i >= 5) return `<i class="face newcomer" style="background-position:${((i - 5) % 4) * 33.333}% ${i >= 9 ? 100 : 0}%"></i>`
  return `<i class="face" style="background-position:${(i % 3) * 50}% ${i > 2 ? 100 : 0}%"></i>`
}
export const logo = `<svg class="logo" viewBox="0 0 390 210" role="img" aria-label="Rival Ascent">
<circle cx="195" cy="98" r="96" fill="#d64229"/>
<path fill="#171821" d="M8 46 88 34 51 32 375 8 348 21 380 18 347 94 388 90 355 162 382 157 55 202 79 194 1 201 34 135 9 138 43 53Z"/>
<g transform="translate(74 43) skewX(-15) rotate(-5)" fill="#fff5db" fill-rule="evenodd">
<path d="M0 76V0H48L55 8V39L43 47 59 77 34 74 23 49H20V74ZM20 16V33H34V16ZM60 77V2L82 0V74ZM85 0H107L115 50 122 1 144 0 127 75 100 77ZM136 76 154 0H181L196 74 176 76 174 63H159L156 75ZM162 48H172L167 19ZM200 76V1L221 0V57H251L244 75Z"/>
<path transform="translate(-10 80) scale(.81 .91)" d="M0 76 15 1 44 0 59 76H38L36 62H22L20 75ZM24 47H34L29 17ZM62 74V57H95V46L63 36V9L73 1H117V18H84V26L116 36V66L106 76ZM122 67V11L132 1H176V19H144V57H177L172 76H131ZM182 76V1H234L231 18H203V29H228V45H203V58H235V75ZM240 76V0H261L277 37V1H297V76H277L260 38V73ZM302 1H366L358 19H343V76L321 80V19H302Z"/>
</g><path fill="#defa45" d="M7 205 305 165 248 178 366 164 165 199 206 188Z"/></svg>`
