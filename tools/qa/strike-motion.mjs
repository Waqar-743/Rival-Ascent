// Browser-side measurements. Run via contact.mjs --motion (or --motion-only).
export function installTracker(){
  window.jointTrace=views=>{
    const joints=views.flatMap((v,i)=>['Head','Chest','Hips','Fist1','Fist-1','Foot1','Foot-1','Fore1','Fore-1','Shin1','Shin-1'].map(name=>({
      name:v.id+i+'.'+name,b:v.root.getObjectByName(name),p:new THREE_QA.Vector3(),speed:0,
    })))
    const maxima={},now=new THREE_QA.Vector3()
    let frames=0
    function read(phase,t,cut=false){
      if(cut) frames=0
      for(const j of joints){
        now.setFromMatrixPosition(j.b.matrixWorld)
        const speed=now.distanceTo(j.p)*60
        const jump=Math.abs(speed-j.speed)
        if(frames>=2 && !(maxima[phase]?.jump>=jump)) maxima[phase]={jump,joint:j.name,sec:t,speed,prior:j.speed}
        j.speed=speed
        j.p.copy(now)
      }
      frames++
    }
    return {read,maxima}
  }
}

export async function benchmark(){
  const {loadFighter}=await import('/src/fighters/index.ts')
  const {createMatch}=await import('/src/sim/index.ts')
  const fighters=['basalt','brass'],views=[]
  for(const id of fighters)views.push(await loadFighter(id))
  const states=createMatch({fighters,arena:'shrine',mode:'versus',target:2,roundSeconds:60,seed:29,difficulty:0}).state.fighters
  const moves=['kick','low','heavy','punch','star','dash','spin','air','cross']
  const stats={all:[],impact:[],prepare:[]}
  for(let round=0;round<5;round++) for(const move of moves){
    for(const [i,s] of states.entries()){
      const m=__game.name[s.id].moves[move]
      s.pos.x=i? .56:-.56
      s.yaw=i?-Math.PI/2:Math.PI/2
      s.mode='attack'
      s.modeDuration=m.duration
      s.attack={slot:m.slot,move,clip:m.clip,travel:0,u:0,hit:m.hit,power:0,chain:0,star:move==='star',connected:false}
    }
    for(let k=-12;k<=8;k++){
      for(const s of states){
        s.modeTime=Math.max(0,s.modeDuration*s.attack.hit+k/60+1e-8)
        s.attack.u=s.modeTime/s.modeDuration
      }
      const start=performance.now()
      views[0].update(states[0],states[1],1/60,views[1])
      views[1].update(states[1],states[0],1/60,views[0])
      const elapsed=performance.now()-start
      if(round>0){
        stats.all.push(elapsed)
        if(k===0)stats.impact.push(elapsed)
        if(k===-12)stats.prepare.push(elapsed)
      }
    }
  }
  for(const view of views)view.dispose()
  for(const [key,a] of Object.entries(stats)){
    a.sort((u,v)=>u-v)
    const q=p=>+a[Math.floor((a.length-1)*p)].toFixed(3)
    stats[key]={frames:a.length,mean:+(a.reduce((s,x)=>s+x,0)/a.length).toFixed(3),median:q(.5),p95:q(.95),max:q(1)}
  }
  return stats
}

export async function motionPass({id,pictures}){
  const {createMatch}=await import('/src/sim/index.ts')
  const {MOTIONS}=await import('/src/fighters/moves.ts')
  const {loadFighter}=await import('/src/fighters/index.ts')
  const {recorder}=await import('/src/cine/replay.ts')
  const view=await loadFighter(id),rival=window.motionRival,views=[view,rival]
  const tape=recorder(),rows=[],tiles=[]
  const defs=__game.name,other=rival.id
  for(const [key,m] of Object.entries(defs[id].moves)){
    if(key==='special' && ['basalt','rime','brass','pollen','dusk'].includes(id))continue
    const beats=MOTIONS[m.clip]?.beats??[]
    for(const [index,beat] of [...beats,m].entries()){
      const move=index<beats.length?'special-'+(index+1):key
      const {state}=createMatch({fighters:[id,other],arena:'shrine',mode:'versus',target:2,roundSeconds:60,seed:29,difficulty:0})
      const [s,o]=state.fighters,d=(defs[id].radius+defs[other].radius+m.range)/2
      Object.assign(s,{pos:{x:0,y:0,z:0},yaw:0})
      Object.assign(o,{pos:{x:0,y:0,z:d},yaw:Math.PI})
      rival.root.position.copy(o.pos)
      rival.root.updateMatrixWorld(true)
      const duration=m.duration*(key==='kick'?.84:1),hit=Math.ceil(beat.hit*duration*120)/120
      const trace=window.jointTrace([view]),slow=window.jointTrace([view])
      tape.reset(view,rival)
      const attack={slot:m.slot,move:key,clip:m.clip,travel:0,u:0,hit:m.hit,power:key==='star'?.8:0,chain:0,star:key==='star',connected:false}
      const phase=t=>t<-.05?'attack':t<=.05?'contact':'recoil'
      // Fixed separation isolates the pose. Align one 60 Hz frame exactly with the crossing tick.
      for(let j=-Math.ceil(hit*60)-16;j<=Math.ceil((duration-hit+.18)*60);j++){
        const t=j/60,u=hit+t
        if(u>=0 && u<=duration){
          Object.assign(s,{mode:'attack',modeDuration:duration,modeTime:u,attack})
          attack.u=u/duration
          if(key==='air'){
            s.vel.y=4.85-14*(u+1/120)
            s.pos.y=Math.max(0,(u+1/120)*(4.85-7*(u+2/120)))
            s.grounded=!s.pos.y
          }
        }else if(u>duration)Object.assign(s,{mode:'free',attack:null,modeTime:u-duration})
        view.update(s,o,1/60,rival)
        state.time=u+1
        if(j===0)tape.push({type:'hit'})
        tape.record(state,views)
        if(u>=-.05)trace.read(phase(t),t)
      }
      // Use the director's time curve and the game's actual pose interpolator.
      for(let j=0;j<=87+Math.ceil((duration-hit+.24)/.46*60);j++){
        const wall=j/60,x=wall/1.45
        const t=j<87?tape.lead*(x*(1.55-.55*x)-1):Math.max(0,wall-1.53)*.46
        tape.sample(t,views,()=>{})
        if(t>=-hit-.05)slow.read(phase(t),t)
        if(pictures && [73,78,83,87,95,99,104,110].includes(j)){
          tiles.push(window.strikeShot(view,rival,{id,move,band:Math.round(t*1000)+' ms',rangeCm:Math.round(d*100)}))
        }
      }
      rows.push({id,move,normal:trace.maxima,slow:slow.maxima})
    }
  }
  view.dispose()
  return {rows,tiles}
}
