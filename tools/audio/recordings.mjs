import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { ff, format, sprite } from './pack.mjs'

mkdirSync('raw', { recursive: true })
const sources = [
  ['k.zip', 'kenney_voiceoverFighter.zip', '368ac0711e59521aff965a833e22e2b5218c397cf8b059ce3cb72e8d13219ee2'],
  ['m.zip', 'yelling%20sounds.zip', 'e9100a4e3b9dcd146993089970dc6097dcf9935fa4683b196040012bad65d67a'],
  ['f.mp3', 'Grunts%20HD%20Deep.mp3', 'daeefd70df7aca60e654933488449cb15f62852a7c2d43c8d3c930f0c68acce3'],
]
for (const [file, remote, hash] of sources) {
  const path = 'raw/' + file
  if (!existsSync(path)) execFileSync('curl', ['-fLsS', 'https://opengameart.org/sites/default/files/' + remote, '-o', path])
  if (createHash('sha256').update(readFileSync(path)).digest('hex') !== hash) throw Error('Changed source ' + file)
  if (file.endsWith('.zip')) execFileSync('tar', ['-xf', path, '-C', 'raw', file === 'k.zip' ? 'Audio' : 'yelling sounds'])
}

const calls = {
  one: ['round_1','Round one!'], two: ['round_2','Round two!'], final: ['final_round','Final round!'],
  fight: ['fight','Fight!'], perfect: ['flawless_victory','Flawless victory!'],
  time: ['time','Time!'], draw: ["it's_a_tie","It's a tie!"], choose: ['choose_your_character','Choose your character!'],
  ready: ['ready','Ready?'], victory: ['you_win','You win!'], defeat: ['you_lose','You lose!'],
}
// Effort, hurt, knockdown, victory. Each row stays with one performer.
// Nonverbal yells are cast by length and pitch contour, not assembled from fragments.
const takes = {
  ember: [['3grunt4','3grunt1','3grunt5'],['3grunt3','3yell3','3yell4'],['3grunt6','3yell11'],['3yell7','3yell9']],
  tide: [['1yell1','1yell9','1yell15'],['1yell14','1yell6','1yell16'],['1yell3','1yell12','1yell13'],['1yell8','1yell5']],
  basalt: [['yell13','yell12'],['yell6','yell8'],['yell11','yell5'],['yell9','yell4']],
  kite: [['2yell1','2yell7'],['2yell10','2yell2','2yell9'],['2yell3','2yell8'],['2yell11','2yell4']],
  nova: [[1,4],[2,3],[5,3],[6,1]],
}
const R = 24000, bank = sprite('voice', R, 56)
const save = (name, obj) => writeFileSync('../../src/audio/'+name+'.json',JSON.stringify(obj,null,2)+'\n')
function decode(path) {
  const buf = ff(['-i','raw/'+path,'-af','highpass=f=58',...format(R),'-'])
  return new Float32Array(buf.buffer,buf.byteOffset,buf.length/4)
}
function add(key,a) {
  // Keep room on both sides of the detected activity, plus explicit codec guards.
  const threshold = a.reduce((p,x)=>Math.max(p,Math.abs(x)),0) * .012; const audible = x => Math.abs(x) > threshold
  const first=a.findIndex(audible), last=a.findLastIndex(audible)
  if(first<0)throw Error(key)
  const clip=a.slice(Math.max(0,first-.055*R),last+.105*R)
  const out=new Float32Array(clip.length+.12*R)
  let peak=0, power=0, count=0
  for(let i=0;i<clip.length;i+=1200){
    let sum=0
    for(const x of clip.subarray(i,i+1200)){peak=Math.max(peak,Math.abs(x));sum+=x*x}
    if(sum/1200>.00016){power+=sum;count+=1200}
  }
  const gain=Math.min(.725/peak,.157/Math.sqrt(power/count))
  for(let i=0;i<clip.length;i++)out[i+.06*R]=clip[i]*gain*Math.min(1,i/144,(clip.length-i)/360)
  bank.add(key,out)
}
for(const [key,[file]] of Object.entries(calls))add(key,decode('Audio/'+file+'.ogg'))
const female=decode('f.mp3'), cuts=[0,.74,1.47,2.39,3.11,4.37,4.92]
const groups={}
for(const [id,sets] of Object.entries(takes)){
  const used=new Map()
  groups[id]=sets.map((variants,n)=>variants.map((take,i)=>{
    if(used.has(take))return used.get(take)
    const key=id+n+(i?'_'+i:'')
    used.set(take,key)
    add(key,id==='nova'?female.slice(R*cuts[take-1],R*cuts[take]):decode('yelling sounds/'+take+'.wav'))
    return key
  }))
}
bank.save('Female Warrior Grunts by SkyRae, https://opengameart.org/content/female-warrior-grunts under CC BY 3.0 https://creativecommons.org/licenses/by/3.0/ (trimmed, filtered, level matched and encoded). CC0 recordings by Kenney.nl and HaelDB.')
save('lines',Object.fromEntries(Object.entries(calls).map(([key,[,caption]])=>[key,caption])))
// Reference the existing sprite offsets. No duplicate audio data.
Object.assign(groups, {
  veil: [['kite0_1','kite0'],['kite1_2','kite2_1'],['kite2','kite3'],['kite3','kite1']],
  flare: [['ember0_2','ember0'],['ember1_1','ember1'],['ember2_1','ember2'],['ember3_1','ember3']],
  slate: [['basalt1','basalt0'],['basalt2','basalt1_1'],['basalt3','basalt2_1'],['basalt0_1','basalt3_1']],
  dusk: [['kite0','kite1_1'],['kite2_1','kite1'],['kite3_1','kite2'],['kite0_1','kite3']],
  pollen: [['nova0','nova1'],['nova2','nova0_1'],['nova3','nova1_1'],['nova0_1','nova0']],
  brass: [['basalt0_1','basalt1'],['basalt0','basalt2_1'],['basalt1_1','basalt3'],['basalt3_1','basalt2']],
  rime: [['nova0_1','nova3'],['nova1_1','nova2'],['nova1','nova0'],['nova3','nova0_1']],
})
save('takes',groups)



