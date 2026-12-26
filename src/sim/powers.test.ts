import test from 'node:test'
import assert from 'node:assert/strict'
import type { FighterId, Intent, GameEvent } from '../contract'
import { FIGHTER_ORDER, ladderRivals } from '../data'
import { createMatch } from './index'
import { neutral } from './cpu'

function setup(id: FighterId, range: number, rival: FighterId = 'ember') {
  const game = createMatch({mode:'versus', fighters:[id,rival], difficulty:2, target:1, roundSeconds:60, seed:37, arena:'shrine'})
  const [a,b] = game.state.fighters
  const events: GameEvent[] = []
  function run(n: number, x: Partial<Intent> = {}, y: Partial<Intent> = {}) {
    const left = {...neutral(), ...x}, right = {...neutral(), ...y}
    for(let i=0;i<n;i++){
      game.step(left,0,right)
      events.push(...game.drain())
    }
  }
  run(264)
  a.pos.x = 0
  b.pos.x = range
  a.energy = 100
  return {a,b,run,events}
}

test('lance travels, hits once and respects a sidestep or a held guard', () => {
  const direct = setup('rime', 4)
  direct.run(1,{special:true})
  direct.run(90)
  assert.equal(direct.b.hp,100)
  direct.run(80)
  assert.equal(direct.b.hp,75)
  assert.equal(direct.events.filter(e=>e.type==='hit').length,1)
  for(const y of [{y:1},{guard:true}]){
    const {run,b} = setup('rime',4)
    run(1,{special:true})
    run(160,{},y)
    assert.equal(b.hp,y.guard?94:100)
  }
})
test('bell only retaliates during its window, including against the ice lance',()=>{
  for(const [id, range] of [['ember',1],['rime',2]] as const){
    const {run,a,b} = setup('brass',range,id)
    b.energy = 100
    run(1,{special:true}, id==='rime'?{special:true}:{punch:true})
    run(160)
    assert.equal(a.hp,100)
    assert.ok(b.hp<100)
  }
  const idle=setup('brass',1)
  idle.run(1,{special:true})
  idle.run(150)
  assert.equal(idle.b.hp,100)
  const low=setup('brass',1,'kite')
  low.run(1,{special:true},{low:true})
  low.run(120)
  assert.ok(low.a.hp<100)
  assert.equal(low.b.hp,100)
})
test('bloom stays planted after recovery, arms late, triggers once and expires',()=>{
  const {run,a,b,events} = setup('pollen',1.38)
  run(1,{special:true})
  run(104)
  assert.equal(b.hp,100)
  assert.ok(a.bloom)
  run(100,{x:-1})
  assert.equal(a.bloom,undefined)
  assert.equal(b.hp,77)
  assert.equal(events.filter(e=>e.type==='hit').length,1)
  const escape=setup('pollen',1.4)
  escape.run(1,{special:true})
  escape.run(92)
  escape.run(1,{}, {jump:true})
  escape.run(270,{}, {y:1})
  assert.equal(escape.b.hp,100)
  assert.equal(escape.a.bloom,undefined)
})
test('snare reels in a standing target but respects timing and spacing',()=>{
  const {run,b}=setup('dusk',3.4)
  run(1,{special:true})
  run(111)
  assert.equal(b.mode,'stun')
  assert.ok(b.pos.x<1.16 && b.pos.x>0.72)
  for(const range of [3.4,4.5]){
    const miss=setup('dusk',range)
    miss.run(1,{special:true})
    miss.run(49)
    miss.run(41,{}, {guard:true})
    assert.equal(miss.b.hp,100)
    assert.ok(miss.b.pos.x>=range)
    assert.equal(miss.a.mode,range<4?'stun':'attack')
  }
})
test('the ninja cannot be hit while he is gone and comes back behind his rival, inside the ring',()=>{
  for(const at of [0,4.6]){
    const {run,a,b,events}=setup('veil',1.6)
    a.pos.x=at
    b.pos.x=at+0.9
    run(1,{special:true})
    run(76)
    assert.equal(a.attack?.slot,'special')
    // a blow lands on nothing but smoke
    run(1,{}, {punch:true})
    run(7)
    assert.equal(a.hp,100)
    if(!at) assert.ok(a.pos.x>b.pos.x+0.6)
    assert.ok(Math.hypot(a.pos.x,a.pos.z)<6)
    run(90)
    assert.equal(events.filter(e=>e.type==='hit'&&e.side===0).length,1)
    assert.ok(b.hp<75)
  }
  const step=setup('veil',1.6)
  step.run(1,{special:true})
  step.run(110)
  step.run(1,{}, {dodge:true,y:1})
  step.run(60)
  assert.equal(step.b.hp,100)
})
test('the red dragon is three straights and a flying kick; a held guard stops them all',()=>{
  const {run,b,events}=setup('flare',2)
  run(1,{special:true})
  run(200)
  const hits=events.flatMap(e=>e.type==='hit'?[e]:[])
  assert.deepEqual(hits.map(e=>e.slot),['punch','punch','punch','special'])
  assert.ok(b.hp<78 && b.hp>66)
  const guarded=setup('flare',2)
  guarded.run(1,{special:true},{guard:true})
  guarded.run(200,{}, {guard:true})
  assert.equal(guarded.b.hp,94)
  // the quick blows leave a last bit of health, only the kick can finish
  const weak=setup('flare',2)
  weak.b.hp=4
  weak.run(1,{special:true})
  weak.run(110)
  assert.ok(weak.b.hp>=1)
  weak.run(90)
  assert.equal(weak.b.hp,0)
})
test('the open hand turns a punch aside, but not a sweep',()=>{
  const {run,a,b,events}=setup('slate',1)
  run(1,{special:true})
  run(1,{}, {punch:true})
  run(160)
  assert.equal(a.hp,100)
  assert.ok(events.some(e=>e.type==='parry'&&e.side===0))
  assert.ok(b.hp<80)
  const low=setup('slate',1,'kite')
  low.run(1,{special:true},{low:true})
  low.run(100)
  assert.ok(low.a.hp<100)
})
test('the default ladder has four different opponents and the cast rotates through every rung',()=>{
  for(const id of FIGHTER_ORDER) assert.equal(new Set([id,...ladderRivals(id)]).size,5)
  for(let i=0;i<4;i++) assert.equal(new Set(FIGHTER_ORDER.map(id=>ladderRivals(id)[i])).size,12)
})
