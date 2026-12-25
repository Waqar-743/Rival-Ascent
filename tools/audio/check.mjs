import { strict as assert } from 'node:assert'
import { spawnSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { ff, format } from './pack.mjs'

const file = name => fileURLToPath(new URL('../../src/audio/'+name,import.meta.url))
const json = name => JSON.parse(readFileSync(file(name+'.json')))
const clips = json('voice'), calls = json('lines'), roles = json('takes')
const required = ['one','two','final','fight','perfect','time','draw','choose','ready','victory','defeat']
assert.deepEqual(Object.keys(calls).sort(),required.sort())
const playable = new Set(required)
for(const id of ['ember','tide','basalt','kite','nova']){
  assert.equal(roles[id].length,4)
  for(const pool of roles[id]){
    assert(new Set(pool).size>=2)
    for(const key of pool){
      assert(key.startsWith(id))
      playable.add(key)
    }
  }
}
for(const id of ['brass','pollen','rime','dusk','veil','flare','slate']){
  assert.equal(roles[id].length,4)
  for(const pool of roles[id]){
    assert(new Set(pool).size>=2)
    for(const key of pool)assert(playable.has(key),id+' '+key)
  }
}
assert.deepEqual(new Set(Object.keys(clips)),playable)
const R=24000
const bytes=ff(['-i',file('voice.mp3'),...format(R),'-'])
const samples=new Float32Array(bytes.buffer,bytes.byteOffset,bytes.length/4)
const db=x=>20*Math.log10(Math.max(x,1e-9))
const peak=a=>a.reduce((max,x)=>Math.max(max,Math.abs(x)),0)
let prev=0,maxLeak=0,guard=Infinity
for(const [key,[offset,duration]] of Object.entries(clips)){
  const start=Math.round(offset*R),end=Math.round((offset+duration)*R)
  assert(start>=prev && end<=samples.length,key)
  const a=samples.subarray(start,end)
  const p=peak(a)
  assert(p>.05&&p<1,key)
  const audible=x=>Math.abs(x)>.001
  const margin=Math.min(a.findIndex(audible),a.length-1-a.findLastIndex(audible))/R
  guard=Math.min(guard,margin)
  const leakage=peak(samples.subarray(Math.max(0,prev-240),start+240))
  maxLeak=Math.max(maxLeak,leakage)
  assert(leakage<.001 && margin>.01,key+' boundary')
  const onset=a.findIndex(x=>Math.abs(x)>p*.08)/R
  if(onset>.21)console.log('late onset',key,onset)
  prev=end
}
assert(peak(samples.subarray(prev))<.001)
console.log(playable.size,'unique recordings, minimum guard ms',Math.round(guard*1000),'max gap dBFS',db(maxLeak).toFixed(1))
const report=spawnSync('ffmpeg',['-hide_banner','-i',file('voice.mp3'),'-af','ebur128=peak=true','-f','null','-'],{stdio:['ignore','pipe','pipe']})
const summary=report.stderr.toString().split('Summary:').pop()
const loudness=Number(summary.match(/I:\s*(-?[\d.]+) LUFS/)?.[1])
const truePeak=Number(summary.match(/Peak:\s*(-?[\d.]+) dBFS/)?.[1])
console.log(loudness,'LUFS',truePeak,'dBTP')
assert(loudness>-22 && loudness<-12 && truePeak<=-1)
const size=name=>statSync(file(name+'.mp3')).size
const total=['beds','score','fx','voice'].reduce((s,k)=>s+size(k),0)
console.log('Voice bytes',size('voice'),'total audio bytes',total)
assert(size('voice')<=450000 && total<=1700000)
