import type { Difficulty, FighterId } from '../contract'
import { DIFFICULTIES, FIGHTERS, FIGHTER_ORDER } from '../data'
import { finalDifficulty, type Slots } from '../ladder'
import { face } from './art'

function card(id: FighterId | null, position: number) {
  const number = position ? `<b>${position}</b>` : ''
  return number + (id ? face(id) + `<span>${FIGHTERS[id].name}</span>` : '<i>+</i><span>Pick</span>')
}

export function buildOrder(slots: Slots, difficulty: Difficulty) {
  const count = slots.length
  const final = DIFFICULTIES[finalDifficulty(difficulty, count)]
  return `<div class="order">
    <strong>Opponents</strong>
    <button data-id="less" aria-label="Fewer opponents" ${count === 1 ? 'disabled' : ''}>−</button>
    <output>${count}</output>
    <button data-id="more" aria-label="More opponents" ${count === FIGHTER_ORDER.length ? 'disabled' : ''}>+</button>
    <button data-id="fill" ${slots.includes(null) ? '' : 'disabled'}>Fill for me</button>
  </div>
  <div class="lineup">${slots.map((id, i) =>
    `<button data-id="slot${i}" class="${id ? '' : 'empty'}">${card(id, i + 1)}</button>`).join('')}</div>
  <p>${count === 1 ? 'Win one fight.' : `Win ${count} fights. Final fight: ${final}.`} Pick a place to edit.</p>`
}

export function opponentGrid(slots: Slots, index: number) {
  return `<div class="lineup">${FIGHTER_ORDER.map(id => {
    const pos = slots.indexOf(id)
    return `<button data-id="${id}" class="${pos === index ? 'current' : ''}">${card(id, pos + 1)}</button>`
  }).join('')}</div>
  <p>Pick a numbered fighter to ${slots[index] ? 'swap places' : 'move them here'}.</p>`
}

export function progressMap(ids: FighterId[], wins: number) {
  return `<div class="lineup route">${ids.map((id, i) =>
    `<div class="${i < wins ? 'done' : i === wins ? 'now' : ''}">${card(id, i + 1)}${i < wins ? '<strong>✓</strong>' : ''}</div>`).join('')}</div>`
}
