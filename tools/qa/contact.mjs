// From game: node tools/qa/contact.mjs [--ref=eb9bc4a] [--ids=ember,tide] [--no-pics] [--end-only] [--no-end]
// --motion adds 60 Hz and replay joint traces, eight-frame sheets and a paired update benchmark.
// --motion-only runs just those checks. --strips adds KO, timeout and draw sheets for each winner and the next rival in roster order.
// The ref pins TS/JSON in memory. Binary assets must still match the revision.
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'vite'
import sharp from 'sharp'
import { installTracker, motionPass, benchmark } from './strike-motion.mjs'
import { launch } from './browser.mjs'

const args = process.argv.slice(2), option = name => args.find(a=>a.startsWith('--'+name+'='))?.split('=')[1]
const ref = option('ref'), out = '.shots/contact', W = 384, H = 288
mkdirSync(out, {recursive:true})
const save = (name, data) => writeFileSync(out+'/'+name, data)
const git = (...a) => execFileSync('git', a, {encoding:'utf8',maxBuffer:8e6})
if(ref && git('diff','--name-only',ref,'--','src').trim().split('\n').some(f=>f && !/\.(ts|json)$/.test(f)))
  throw Error('Non-code assets differ from '+ref)
const root = process.cwd().replaceAll('\\','/')+'/'
const server = await createServer({configFile:false,server:{host:'127.0.0.1',hmr:false,watch:null},plugins:[{
  name:'contact', enforce:'pre',
  load(id){
    const f = id.slice(root.length)
    if(!id.startsWith(root) || !/^src\/.*\.(ts|json)$/.test(f)) return
    if(ref) return git('show',ref+':'+f)
  },
  transform(code,id){
    if(id.endsWith('/src/fighters/skin.ts')) return code.replace('mesh.onBeforeRender = fill','globalThis.THREE_QA=T; mesh.userData.qa=pose; mesh.onBeforeRender = fill')
  }
}]})
let browser
try {
  await server.listen()
  browser = await launch()
  const page=await browser.newPage({viewport:{width:800,height:600}})
  page.on('pageerror',err=>console.error(err))
  page.on('console',msg=>{if(msg.type()==='error') console.error(msg.text().slice(0,300))})
  page.setDefaultTimeout(120000)
  await page.goto(server.resolvedUrls.local[0]+'#test')
  await page.waitForFunction(()=>window.__game?.flow==='title')
  await page.evaluate(()=>{window.requestAnimationFrame=()=>0; __game.stage.render=()=>{}; __game.stage.warm=async()=>{}})
  await page.keyboard.press('Enter')
  await page.evaluate(installTracker)
  const motionOnly=args.includes('--motion-only'), motion=motionOnly||args.includes('--motion')
  const pics=!args.includes('--no-pics')
  const roster=await page.evaluate(setup,{W,H,pics})
  const selection=option('ids')?.split(',')??roster
  if(motion){
    const costs=await page.evaluate(benchmark)
    console.log(costs)
    save('cost.json',JSON.stringify(costs,null,2))
    const all=[]
    for(const id of selection){
      const {rows,tiles}=await page.evaluate(motionPass,{id,pictures:pics})
      all.push(...rows)
      if(tiles.length){
        const cells=[]
        for(const [i,data] of tiles.entries()) cells.push({input:await sharp(Buffer.from(data,'base64')).resize(192).toBuffer(),left:i%8*192,top:Math.floor(i/8)*144})
        await sharp({create:{width:1536,height:144*rows.length,channels:3,background:'#151a22'}}).composite(cells).jpeg({quality:91}).toFile(out+'/'+id+'-strikes.jpg')
      }
    }
    save('jumps.json',JSON.stringify(all,(k,x)=>typeof x==='number'?+x.toFixed(4):x,2))
    for(const mode of ['normal','slow'])for(const phase of ['attack','contact','recoil']){
      const top=all.map(r=>({...r[mode][phase],move:r.move})).sort((a,b)=>b.jump-a.jump)
      console.log(mode,phase,top.slice(0,5).map(r=>r.joint+' '+r.move+' '+r.sec.toFixed(3)+'s '+r.jump.toFixed(2)+' m/s').join(', '))
    }
  }
  if(!motionOnly&&!args.includes('--no-end')) {
    const runs={},endStats={}
    for(const scenario of ['KO','roundKO','timeout','draw','quietKO','reverseKO','skipKO']){
      await page.evaluate(()=>void __game.begin({mode:'versus',difficulty:0,player:'ember',rival:'nova',arena:'shrine'}))
      await page.waitForFunction(()=>__game.flow==='walkout',null,{polling:50})
      const result=await page.evaluate(ending,{scenario,legacy:!!ref})
      runs[scenario]=result.frames
      endStats[scenario]=result.stats
    }
    save('ending-stats.json',JSON.stringify(endStats,null,2))
    save('motion.json', JSON.stringify(runs))
    save('motion.md', motionTable(runs))
    console.log('Endings measured')
    if(args.includes('--strips')){
      const ids=await page.evaluate(()=>Object.keys(__game.name)), stats={}
      const detail={}
      for(const player of option('ids')?.split(',')??ids){
        const rival=ids[(ids.indexOf(player)+1)%ids.length]
        const tiles=[]
        stats[player]={};detail[player]={}
        for(const [i,scenario] of ['KO','timeout','draw'].entries()){
          await page.evaluate(({player,rival})=>__game.begin({mode:'versus',difficulty:0,player,rival,arena:'shrine'}),{player,rival})
          await page.waitForFunction(()=>__game.flow==='walkout',null,{polling:50})
          const result=await page.evaluate(ending,{scenario,pics,close:true,legacy:!!ref})
          stats[player][scenario]=result.frames
          detail[player][scenario]=result.stats
          result.pictures.forEach((data,j)=>tiles.push({input:Buffer.from(data,'base64'),left:j%6*320,top:(2*i+Math.floor(j/6))*210}))
        }
        if(pics)await sharp({create:{width:1920,height:1260,channels:3,background:'#151a22'}}).composite(tiles).jpeg({quality:92}).toFile(out+'/'+player+'-ending.jpg')
        console.log(player,rival,'endings')
      }
      save('roster-stats.json',JSON.stringify(detail,null,2))
      save('roster-motion.md',Object.entries(stats).map(([id,runs])=>'## '+id+'\n\n'+motionTable(runs)).join('\n'))
    }
  }
  if(!motionOnly&&!args.includes('--end-only')){
    const ids=roster
    const rows=[],overview=[],examples=[]
    for(const id of option('ids')?.split(',')??ids){
      const result=await page.evaluate(id=>window.scan(id),id)
      rows.push(...result.rows)
      examples.push(...result.examples)
      if(result.images.length){
        const tiles=result.images.map((data,i)=>({input:Buffer.from(data,'base64'),left:(i%3)*W,top:Math.floor(i/3)*H}))
        const sheet=await sharp({create:{width:W*3,height:H*tiles.length/3,channels:3,background:'#161b24'}}).composite(tiles).jpeg({quality:92}).toBuffer()
        save(id+'.jpg',sheet)
        overview.push({input:await sharp(sheet).resize(360).toBuffer(),left:overview.length%4*360,top:Math.floor(overview.length/4)*1170})
      }
      console.log(id,result.rows.length)
    }
    if(overview.length===12) await sharp({create:{width:1440,height:3510,channels:3,background:'#151a22'}}).composite(overview).jpeg({quality:92}).toFile(out+'/overview.jpg')
    save('live.json',JSON.stringify(examples,null,2))
    const fields=Object.keys(rows[0])
    save('contact.csv',[fields,...rows.map(r=>fields.map(k=>r[k]))].map(a=>a.join(',')).join('\n')+'\n')
    const table=summary(rows)
    console.log(table)
    save('summary.md',table)
    if(!ref){
      if(!option('ids') && rows.length!==1080)throw Error('Incomplete contact grid')
      const outside=rows.filter(r=>r.gapCm>3||r.gapCm< -5)
      if(outside.length) throw Error('Contact tolerance exceeded')
      if(examples.some(r=>r.miss||r.gapCm>3||r.gapCm< -5||r.guardCm>22)) throw Error('Moving contact or guard missed')
    }
  }
} finally {
  await browser?.close()
  await server.close()
}

// Run the actual main loop one wall frame at a time. Track joint paths in world space, excluding cut jumps.
function ending(input){
  const {scenario,pics}=typeof input==='string'?{scenario:input}:input
  const g=__game, dt=1/60, tick=()=>g.advance(dt)
  const quiet=scenario==='quietKO'
  g.settings.reducedMotion=g.director.reducedMotion=quiet
  g.director.skip()
  while(g.match?.phase!=='fight') tick()
  const m=g.match,[a,b]=m.fighters
  const span=input.close&&!scenario.endsWith('KO')?(g.name[a.id].radius+g.name[b.id].radius)/2:.45
  a.pos.x=-span; b.pos.x=span
  for(let j=0;j<70;j++) tick()
  const side=scenario==='reverseKO'?1:0, winner=m.fighters[side], loser=m.fighters[1-side]
  if(scenario!=='roundKO') m.wins[side]=1
  if(scenario.endsWith('KO')){
    loser.hp=1
    const mv=g.name[winner.id].moves.punch
    Object.assign(winner,{mode:'attack',modeTime:0,modeDuration:mv.duration,attack:{slot:mv.slot,move:'punch',clip:mv.clip,travel:0,u:0,hit:mv.hit,power:0,chain:0,star:false,connected:false}})
  }else{
    if(scenario==='timeout') b.hp=60
    m.phaseTime=g.config.roundSeconds-1/120
  }
  const joints=g.views.map(v=>['Head','Chest','Hips','Fist1','Fist-1','Foot1','Foot-1','Fore1','Fore-1','Shin1','Shin-1'].map(n=>v.root.getObjectByName(n)))
  const sample=()=>joints.map(list=>list.map(b=>b.matrixWorld.elements.slice(12,15)))
  const tracker=window.jointTrace(g.views)
  const core=input.close?g.views.map(v=>{
    const rig=window.skinRig(v)
    const torso=rig.verts.filter(p=>/^(Head|Spine|Chest|Hips)$/.test(p.bone))
    const point=new window.THREE_QA.Vector3()
    const limitFor=(direction,all=false)=>{
      rig.refresh()
      let limit=-Infinity
      for(const v of all?rig.verts:torso)limit=Math.max(limit,direction*rig.vertex(v,point).x)
      return limit
    }
    // Recheck overlap in projection against posed triangles in 3D.
    return {limitFor,torso,rig}
  }):null
  const stats={jumps:tracker.maxima,minCoreCm:null}
  let last=sample(), prev='', result=0
  const frames=[],pictures=[]
  const moments=scenario==='KO'?[0,.34,.88,1.36,1.68,2.28,3.55,5.61,7.68,8.71,10.32,14.85]:
    scenario==='timeout'?[0,.22,.43,.69,.97,1.49,2.5,3.45,4.13,5.85,7.45,9.55]:
    Array.from({length:12},(_,i)=>i*.18)
  function picture(phase){
    const T=window.THREE_QA, scene=new T.Scene(), renderer=g.stage.renderer
    const hero=phase==='victory'||phase==='result'
    const camera=new T.OrthographicCamera(-2.12,2.12,1.39,-1.39,.1,20)
    const key=new T.DirectionalLight(0xfff8ee,2.6)
    key.position.set(3,6,4)
    scene.background=new T.Color(0x293341)
    scene.add(key,new T.HemisphereLight(0xf2f8ff,0xb6a596,1.75))
    const roots=g.views.map(v=>v.root),parents=roots.map(r=>r.parent)
    scene.add(...roots)
    const centre=roots[0].position.clone().lerp(roots[1].position,.5)
    centre.y=1.05
    camera.position.copy(centre).add(new T.Vector3(hero?-1:0,hero?2.6:.95,6))
    camera.lookAt(centre)
    const grid=new T.GridHelper(14,28,0x718aa6,0x51677a)
    scene.add(grid)
    renderer.setPixelRatio(1)
    renderer.setSize(320,210,false)
    renderer.setRenderTarget(null)
    renderer.render(scene,camera)
    const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d')
    canvas.width=320;canvas.height=210
    ctx.drawImage(renderer.domElement,0,0)
    ctx.fillStyle='#131b29';ctx.fillRect(0,0,320,19)
    ctx.fillStyle='#fff';ctx.font='bold 12px Arial'
    ctx.fillText([a.id,b.id,scenario,phase,(frames.length/60).toFixed(2)+'s'].join('   '),7,14)
    pictures.push(canvas.toDataURL('image/jpeg',.93).split(',')[1])
    roots.forEach((r,i)=>parents[i].add(r))
    grid.dispose()
  }
  for(let j=0;j<1800;j++){
    tick()
    const now=sample(), phase=g.flow==='match'?m.phase:g.flow==='ko'?'matchEnd':g.flow
    if(phase==='intro') break
    if(scenario==='skipKO' && phase!==prev && (phase==='replay'||phase==='victory'))
      document.querySelector('button[data-id="skip"]')?.click()
    if(!input.legacy && scenario.endsWith('KO') && (phase==='result'||phase==='victory') && now[1-side][2][1]>.56)
      throw Error('KO loser stood up: '+scenario+' '+loser.id)
    if(!input.legacy && phase==='replay' && !scenario.endsWith('KO')) throw Error('Unexpected replay: '+scenario)
    if(phase!=='fight'){
      tracker.read(phase,frames.length/60,prev!==phase && ['replay','victory'].includes(phase))
      if(core && !['victory','result','replay'].includes(phase)){
        const gap=100*(-core[1].limitFor(-1)-core[0].limitFor(1))
        stats.minCoreCm=Math.min(stats.minCoreCm??Infinity,gap)
        if(frames.length>=60 && !scenario.endsWith('KO')){
          const whole=100*(-core[1].limitFor(-1,true)-core[0].limitFor(1,true))
          stats.afterStepCm=Math.min(stats.afterStepCm??Infinity,whole)
        }
        if(gap<0){
          const V=window.THREE_QA.Vector3,p=new V()
          const result={gap:Infinity,body:new V(),strike:new V()}
          const query=window.skinSurface(core[1].rig)
          for(const v of core[0].torso)query(core[0].rig.vertex(v,p),result)
          stats.minSkinCm=Math.min(stats.minSkinCm??Infinity,result.gap*100)
        }
      }
      if(pics && frames.length/60>=moments[pictures.length])picture(phase)
      const speed=now.map((list,i)=>list.reduce((sum,p,k)=>sum+Math.hypot(...p.map((x,l)=>x-last[i][k][l])),0)*100/dt/list.length)
      if(prev!==phase && ['replay','victory'].includes(phase)) speed.fill(null)
      frames.push([phase,...speed.map(x=>x===null?null:+x.toFixed(4)),a.modeTime,b.modeTime])
      prev=phase
    }
    last=now
    if(phase==='result' && ++result===180) break
  }
  if(!frames.length || (result!==180 && m.phase!=='intro')) throw Error(scenario+' incomplete')
  if(!input.legacy && scenario==='skipKO' && frames.filter(r=>r[0]==='replay').length>35)throw Error('Skip failed')
  let still=0
  for(const [,x,y] of frames){
    still=x===0||y===0?still+1:0
    if(!input.legacy && still>10)throw Error('Body stopped: '+scenario+' '+a.id)
  }
  return {frames,pictures,stats}
}

function motionTable(runs){
  let text='Mean joint path in cm/s, P1/P2. Each cell spans one second or the remaining fraction. Holds show phase-local seconds under 1 cm/s for at least 0.15 s.\n\n'
  for(const [name,frames] of Object.entries(runs)){
    text+='### '+name+'\n\n|Phase|Start s|Length s|P1/P2 by second|P1 still|P2 still|\n|---|---:|---:|---|---|---|\n'
    let offset=0
    for(const phase of new Set(frames.map(f=>f[0]))){
      const part=frames.filter(f=>f[0]===phase), values=[]
      for(let n=0;n<part.length;n+=60) values.push([1,2].map(i=>{
        const a=part.slice(n,n+60).map(f=>f[i]).filter(x=>x!==null)
        return a.length?(a.reduce((s,x)=>s+x,0)/a.length).toFixed(1):'-'
      }).join('/'))
      const holds=[1,2].map(i=>{
        const windows=[]
        let from=0
        for(let j=0;j<=part.length;j++){
          if(j<part.length && part[j][i]!==null && part[j][i]<1) continue
          if(j-from>=9) windows.push((from/60).toFixed(2)+'–'+(j/60).toFixed(2))
          from=j+1
        }
        return windows.join(', ')||'—'
      })
      text+='|'+[phase,(offset/60).toFixed(2),(part.length/60).toFixed(2),values.join(' · '),...holds].join('|')+'|\n'
      offset+=part.length
    }
    text+='\n'
  }
  return text
}


async function setup({W,H,pics}){
  const T=window.THREE_QA,V=T.Vector3,defs=__game.name
  const {loadFighter}=await import('/src/fighters/index.ts')
  const {MOTIONS}=await import('/src/fighters/moves.ts')
  const {createMatch}=await import('/src/sim/index.ts')
  const {flurry}=await import('/src/sim/powers.ts')
  const {STEP:dt}=await import('/src/contract.ts')
  const {neutral}=await import('/src/sim/cpu.ts')
  const config=(a,b)=>({fighters:[a,b],arena:'shrine',difficulty:0,target:2,roundSeconds:60,mode:'versus',seed:29})
  const vec=(x=0,y=0,z=0)=>({x,y,z})
  let frame=-5
  // Match skin.ts, including packed positions and parent-aligned signs. Attached inverse cancels mesh.matrixWorld.
  function skin(view){
    const mesh=view.root.getObjectByProperty('isSkinnedMesh',true), {position,skinIndex:idx,skinWeight:wt}=mesh.geometry.attributes
    const bones=mesh.skeleton.bones, pose=mesh.userData.qa.value
    const verts=Array.from({length:position.count},(_,i)=>{
      let max=0, bone=''
      const w=[]
      for(let k=0;k<4;k++){
        const weight=wt.getComponent(i,k), j=idx.getComponent(i,k)
        if(weight>max){max=weight;bone=bones[j].name}
        if(weight)w.push([weight,pose[2*j],pose[2*j+1]])
      }
      return {base:new V().fromBufferAttribute(position,i).applyMatrix4(mesh.bindMatrix),w,bone}
    })
    const real=new T.Vector4(), dual=new T.Vector4(), q=new T.Quaternion(), tr=new V()
    function refresh(){
      view.root.updateMatrixWorld(true)
      mesh.skeleton.update()
      mesh.onBeforeRender({info:{render:{frame:frame--}}})
    }
    function vertex({base,w},out){
      real.set(0,0,0,0); dual.set(0,0,0,0)
      for(const [k,r,d] of w){real.addScaledVector(r,k);dual.addScaledVector(d,k)}
      const s=1/real.length()
      const {x,y,z,w:a}=real.multiplyScalar(s), b=dual.multiplyScalar(s)
      tr.set(a*b.x-b.w*x+y*b.z-z*b.y,a*b.y-b.w*y+z*b.x-x*b.z,a*b.z-b.w*z+x*b.y-y*b.x)
      return out.copy(base).applyQuaternion(q.set(x,y,z,a)).addScaledVector(tr,2)
    }
    function patch(type,limb){
      const sides=limb==='both'?['1','-1']:[limb.endsWith('R')?'1':'-1']
      const joint={knee:'Shin',elbow:'Fore',shoulder:'Arm'}[type]
      if(!joint) return verts.filter(v=>sides.some(s=>v.bone===type+s))
      const centres=sides.map(s=>new V().setFromMatrixPosition(mesh.skeleton.boneInverses[bones.findIndex(b=>b.name===joint+s)].clone().invert()))
      return verts.filter(v=>centres.some((c,i)=>v.base.distanceTo(c)<(type==='shoulder'?0.16:0.125) &&
        (v.bone.endsWith('1') && v.bone.endsWith('-1')===(sides[i]==='-1') || type==='shoulder' && v.bone==='Chest')))
    }
    return {verts,indices:mesh.geometry.index.array,vertex,refresh,patch}
  }
  // Static target acceleration tree. Use the closest triangle and test suspected overlaps
  // from multiple directions, since individual sheets of clothing needn't be watertight.
  function surface(rig){
    rig.refresh()
    const points=rig.verts.map(v=>rig.vertex(v,new V())), ix=rig.indices
    const triangles=[]
    for(let k=0;k<ix.length;k+=3){
      const t=new T.Triangle(points[ix[k]],points[ix[k+1]],points[ix[k+2]])
      if(t.getArea()<1e-10) continue
      t.centre=t.getMidpoint(new V());t.normal=t.getNormal(new V());triangles.push(t)
    }
    function tree(ts){
      const box=new T.Box3()
      for(const t of ts)box.expandByPoint(t.a).expandByPoint(t.b).expandByPoint(t.c)
      if(ts.length<=8)return {box,ts}
      const {x,y,z}=box.getSize(new V()), k=x>=y&&x>=z?'x':y>=z?'y':'z', n=ts.length>>1
      ts.sort((a,b)=>a.centre[k]-b.centre[k])
      return {box,l:tree(ts.slice(0,n)),r:tree(ts.slice(n))}
    }
    const root=tree(triangles), tmp=new V(), nearest=new V(), diff=new V()
    let best, normal
    function visit(n,p){
      if(n.ts){
        for(const t of n.ts){
          t.closestPointToPoint(p,tmp)
          const d=p.distanceToSquared(tmp)
          if(d<best){best=d;nearest.copy(tmp);normal=t.normal}
        }
      }else{
        const a=n.l.box.clampPoint(p,tmp).distanceToSquared(p), b=n.r.box.clampPoint(p,tmp).distanceToSquared(p)
        if(a<=b){if(a<best)visit(n.l,p);if(b<best)visit(n.r,p)}
        else {if(b<best)visit(n.r,p);if(a<best)visit(n.l,p)}
      }
    }
    const ray=new T.Ray(), directions=[new V(1,.013,.027),new V(-1,.021,-.01),new V(.03,.01,-1),new V(-.01,.04,1),new V(.02,1,.01)].map(d=>d.normalize())
    let front, distance
    function intersect(n){
      if(!ray.intersectsBox(n.box))return
      if(!n.ts){intersect(n.l);intersect(n.r);return}
      for(const t of n.ts)if(ray.intersectTriangle(t.a,t.b,t.c,false,tmp)){
        const d=tmp.distanceToSquared(ray.origin)
        if(d<distance){distance=d;front=t.normal.dot(ray.direction)>0}
      }
    }
    function inside(p){
      let yes=0,no=0
      for(const dir of directions){
        ray.set(p,dir);front=false;distance=Infinity;intersect(root)
        if(front)yes++;else no++
        if(yes===3||no===3)break
      }
      return yes>no
    }
    return (p,result)=>{
      best=Infinity;visit(root,p)
      const d=Math.sqrt(best)
      if(result.fx && d<=.005 && nearest.distanceTo(result.fx)<result.error){
        result.error=nearest.distanceTo(result.fx)
        result.touch.copy(nearest)
      }
      if(-d>=result.gap)return
      const signed=diff.subVectors(p,nearest).dot(normal)<0 && root.box.containsPoint(p) && inside(p)?-d:d
      if(signed<result.gap){result.gap=signed;result.body.copy(nearest);result.strike.copy(p)}
    }
  }

  // A contact vertex must not mask a buried neighbour. Exercise the
  // exact same nearest-triangle and sign test with known distances.
  const cube=new T.BoxGeometry(1,1,1)
  const boxQuery=surface({refresh(){},indices:cube.index.array,verts:Array.from({length:cube.attributes.position.count},(_,i)=>i),
    vertex:(i,p)=>p.fromBufferAttribute(cube.attributes.position,i)})
  const check={gap:Infinity,body:new V(),strike:new V()}
  for(const offset of [.083,0,-.147]){
    boxQuery(new V(.5+offset,.08,.03),check)
    if(Math.abs(check.gap-offset)>1e-6)throw Error('Signed distance check failed '+offset+' '+check.gap)
  }
  cube.dispose()
  window.skinSurface=surface
  const rivals=[]
  for(const id of ['nova','ember','basalt']){
    const view=await loadFighter(id,{variant:1})
    const [a,b]=createMatch(config('ember',id)).state.fighters
    a.pos=vec(0,0,-1);b.pos=vec();b.yaw=Math.PI
    for(let n=0;n<60;n++) view.update(b,a,1/60)
    rivals.push({id,view,query:surface(skin(view))})
  }
  const scene=new T.Scene(), camera=new T.OrthographicCamera(-1.68,1.68,1.26,-1.26,.1,20)
  const renderer=__game.stage.renderer
  scene.background=new T.Color(0x293341)
  const key=new T.DirectionalLight(0xfff8ee,2.6)
  key.position.set(-4,6,2)
  scene.add(key,new T.HemisphereLight(0xf2f8ff,0xb6a596,1.75))
  const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d')
  canvas.width=W;canvas.height=H
  if(pics){renderer.setPixelRatio(1);renderer.setSize(W*2,H*2,false)}
  function shot(v,r,row){
    if(renderer.domElement.width!==W*2)renderer.setSize(W*2,H*2,false)
    scene.add(v.root,r.root)
    const centre=row.rangeCm/200
    let top=1.93, half=1.6
    for(const view of [v,r])view.root.traverse(b=>{
      if(!b.isBone)return
      const p=new V().setFromMatrixPosition(b.matrixWorld)
      top=Math.max(top,p.y+.26);half=Math.max(half,Math.abs(p.z-centre)+.24)
    })
    camera.zoom=Math.min(1,2.21/top,1.65/half)
    camera.updateProjectionMatrix()
    const y=top*.55
    camera.position.set(-6,y,centre);camera.lookAt(0,y,centre)
    renderer.setRenderTarget(null);renderer.render(scene,camera)
    ctx.drawImage(renderer.domElement,0,0,W,H)
    ctx.fillStyle='#131b29';ctx.fillRect(0,0,W,24)
    ctx.fillStyle='#fff';ctx.font='bold 14px Arial'
    ctx.fillText(row.id+' / '+row.move+'   '+row.band+' '+row.rangeCm+' cm',8,17)
    ctx.fillStyle=row.gapCm>5?'#ffbf91':'#99f6d1'
    if(row.gapCm!==undefined)ctx.fillText((row.gapCm>0?'+':'')+row.gapCm.toFixed(2)+' cm',W-78,17)
    scene.remove(v.root,r.root)
    return canvas.toDataURL('image/jpeg',.96).split(',')[1]
  }
  window.motionRival=rivals[1].view
  window.strikeShot=shot
  window.skinRig=skin
  const cm=x=>+(100*x).toFixed(2)
  window.scan=async id=>{
    const view=await loadFighter(id), rig=skin(view),rows=[],images=[],examples=[]
    // Cross-check a handful of real button sequences with moving, reacting targets.
    // Use the first frame of the sim event and reconstruct both meshes in world coordinates.
    for(const [who,other,input,start,hitIndex,type,limb,guard=false] of [
      ['slate','nova','special',1.71,2,'elbow','fistR'],
      ['kite','basalt','low',1.25,1,'Foot','footL'],
      ['rime','ember','kickReleased',1.80,1,'Foot','footL'],
      ['basalt','nova','kickReleased',1.69,1,'shoulder','both'],
      ['ember','nova','punch',1.25,1,'Fist','fistR'],
      ['ember','nova','punch',1.25,1,'Fist','fistR',true],
      ['rime','ember','kickReleased',1.8,1,'Foot','footL',true]
    ]){
      if(id!==who)continue
      const target=await loadFighter(other),match=createMatch(config(id,other)),[s,o]=match.state.fighters
      s.pos=vec();o.pos=vec(0,0,start);s.yaw=0;o.yaw=Math.PI;s.energy=100
      match.state.phase='fight'
      let count=0
      for(let j=-120;j<300;j++){
        const command=neutral()
        if(j===0)command[input]=true
        match.step(command,0,{...neutral(),guard})
        target.update(o,s,dt);view.update(s,o,dt,target)
        const hit=match.drain().find(e=>e.type===(guard?'block':'hit'))
        if(!hit || (id==='slate' && hit.move!=='cross') || ++count!==hitIndex)continue
        const query=surface(skin(target)), result={gap:Infinity,body:new V(),strike:new V()}
        rig.refresh()
        for(const v of rig.patch(type,limb))query(rig.vertex(v,new V()),result)
        const guardCm=guard?cm(Math.min(...['fistL','fistR'].map(n=>target.socket(n,new V()).distanceTo(result.body)))):undefined
        examples.push({id,other,input,start,hitIndex,guardCm,frame:j,rangeCm:cm(Math.abs(o.pos.z-s.pos.z)),gapCm:cm(result.gap)})
        break
      }
      if(count<hitIndex) examples.push({id,other,input,start,hitIndex,miss:true})
      target.dispose()
    }
    for(const [key,m] of Object.entries(defs[id].moves)){
      if(key==='special' && ['basalt','rime','brass','pollen','dusk'].includes(id))continue
      const motion=MOTIONS[m.clip],beats=motion?.beats??[]
      const targets=[...beats,motion??m]
      for(const [i,beat] of targets.entries()){
        const tap=i<beats.length, range=tap?flurry[id].reach:m.range
        const type=beat.limb==='chest'?'shoulder':beat.joint?(beat.limb.startsWith('foot')?'knee':'elbow'):beat.limb.startsWith('foot')?'Foot':'Fist'
        const limb=type==='shoulder'||m.kind==='throw'||['twin-palms','dropkick'].includes(m.clip)?'both':beat.limb
        const patch=rig.patch(type,limb)
        if(!patch.length)throw Error(id+' '+key+' empty '+type)
        // Include triangle interiors and edge midpoints. Interpolate the
        // posed vertices as the rasterizer does, never the bind positions.
        const vertices=new Map(patch.map((v,i)=>[v,i])),faces=[],edges=new Set()
        const posed=patch.map(()=>new V())
        for(let t=0;t<rig.indices.length;t+=3){
          const a=vertices.get(rig.verts[rig.indices[t]]),b=vertices.get(rig.verts[rig.indices[t+1]]),c=vertices.get(rig.verts[rig.indices[t+2]])
          if(a===undefined||b===undefined||c===undefined)continue
          faces.push([a,b,c])
          for(const [l,r] of [[a,b],[b,c],[a,c]])edges.add(Math.min(l,r)*patch.length+Math.max(l,r))
        }
        // Repeatable, spatially stratified sub-sample for the time search.
        const grid=new Map()
        for(const v of patch)grid.set(v.base.toArray().map(x=>Math.floor(x/.023)).join(','),v)
        const probes=[...grid.values()].filter((_,j)=>j%Math.ceil(grid.size/70)===0)
        for(const rival of rivals){
          const min=defs[id].radius+defs[rival.id].radius
          for(const [band,d] of [['near',min],['mid',(min+range)/2],['far',range]]){
            const match=createMatch(config(id,rival.id)), [s,o]=match.state.fighters
            match.state.phase='fight'
            s.pos=vec();s.yaw=0;o.pos=vec(0,0,d);o.yaw=Math.PI
            // Force the contact separation, not the input distance. Isolate each hit from previous recoil.
            const duration=m.duration*(key==='kick'?.84:1),hit=tap?beat.hit:m.hit
            const attack={move:key,slot:m.slot,clip:m.clip,hit:m.hit,u:0,connected:false,travel:0,chain:0,star:key==='star',power:key==='star'?.8:0}
            rival.view.root.position.copy(o.pos)
            rival.view.root.updateMatrixWorld(true)
            view.update(s,o,.15)
            Object.assign(s,{mode:'attack',modeDuration:duration,attack})
            const jump=key==='air'
            if(jump){s.grounded=false;s.vel.y=4.85-14*dt;s.pos.y=s.vel.y*dt}
            let n=0
            while(s.modeTime+dt<hit*duration){
              n++;s.modeTime+=dt;attack.u=s.modeTime/duration
              if(jump){s.vel.y-=14*dt;s.pos.y+=s.vel.y*dt}
              if(s.modeTime+12*dt<hit*duration)view.update(s,o,dt,rival.view)
            }
            // Run both sides of the event in 120 Hz increments on the same attack object.
            const before=s.modeTime, preY=s.pos.y,preV=s.vel.y
            const windowSteps=Math.min(12,n-1)
            const measure=(samples,fx)=>{
              rig.refresh()
              const p=new V(), result={gap:Infinity,body:new V(),strike:new V(),fx,error:Infinity,touch:new V()}
              for(const v of samples){
                rig.vertex(v,p);p.z-=d;rival.query(p,result)
                if(samples===patch)posed[vertices.get(v)].copy(p)
              }
              if(samples===patch){
                result.vertexGap=result.gap
                for(const [a,b,c] of faces)rival.query(p.addVectors(posed[a],posed[b]).add(posed[c]).multiplyScalar(1/3),result)
                for(const e of edges)rival.query(p.lerpVectors(posed[Math.floor(e/patch.length)],posed[e%patch.length],.5),result)
              }
              if(!Number.isFinite(result.gap))throw Error('Invalid geometry '+id+' '+key)
              return result
            }
            let contact,event,maxHip=0,updateMs=0
            const hip=view.root.getObjectByName('Hips'),priorHip=new V(),nowHip=new V()
            const candidates=[]
            for(let k=-windowSteps;k<=12;k++){
              if(k===0){
                s.modeTime=before;attack.u=before/duration;s.pos.y=preY;s.vel.y=preV
                match.step(neutral(),0)
                event=match.drain().find(e=>e.type==='hit'||e.type==='grab')
                // tap() fires before integration, room() and separation in the same step.
                if(tap){s.pos=vec();o.pos=vec(0,0,d)}
                if(!event || event.type!==(m.kind==='throw'?'grab':'hit') || (tap && event.move!=='cross'))throw Error([id,key,i,rival.id,band,'missing event',attack.u,hit].join(' '))
              }else{
                s.modeTime=before+(k+1)*dt;attack.u=s.modeTime/duration
                if(jump){
                  s.pos.y=preY+(k+1)*dt*(preV-7*dt*(k+2))
                  s.vel.y=preV-14*(k+1)*dt
                }
              }
              const start=performance.now()
              view.update(s,o,dt,rival.view)
              updateMs+=performance.now()-start
              nowHip.setFromMatrixPosition(hip.matrixWorld)
              if(k>-windowSteps)maxHip=Math.max(maxHip,priorHip.distanceTo(nowHip))
              priorHip.copy(nowHip)
              if(k!==0){candidates.push({k,dist:measure(probes).gap,pose:view.capture()});continue}
              const pos=event.pos?new V().copy(view.contact??event.pos):null
              if(pos)pos.z-=d
              contact=measure(patch,pos)
              const seam=contact.gap<=0 && isFinite(contact.error)?contact.touch:contact.body
              // Same side-on lens at six metres. burst() moves the flash 2 cm down the view ray.
              const flash=pos?.clone().addScaledVector(new V(-6,1.05,-d/2).sub(pos).normalize(),'contact' in view ? .02 : .22)
              const row={id,move:tap?'special-'+(i+1):key,rival:rival.id,band,rangeCm:cm(d),type,limb,step:n+1,u:+attack.u.toFixed(6),gapCm:+(100*contact.gap).toFixed(5),
                strikeY:cm(contact.strike.y),bodyY:cm(contact.body.y),targetY:event.pos?cm(event.pos.y):null,deltaMs:null,fxCm:pos?cm(pos.distanceTo(seam)):null,flashCm:flash?cm(flash.distanceTo(seam)):null,sideCm:pos?cm(Math.hypot(pos.y-seam.y,pos.z-seam.z)):null,
                bestCm:null,gripToSlamMs:null,slamFxY:null,vertexCm:+(100*contact.vertexGap).toFixed(5),fxToDeepCm:pos?cm(pos.distanceTo(contact.body)):null}
              rows.push(row)
              if(pics && rival.id==='ember'){
                rival.view.root.position.copy(o.pos)
                images.push(shot(view,rival.view,row))
              }
            }
            // Refine the two strongest samples with the whole striking patch and include the exact event.
            let nearest=contact.gap,offset=0
            for(const {k,pose} of candidates.sort((a,b)=>a.dist-b.dist).slice(0,2)){
              view.apply(pose,pose,0)
              const gap=measure(patch).gap
              if(gap<nearest-.0001){nearest=gap;offset=k}
            }
            if(event.type==='grab'){
              let impact
              // Restore simulation time after the isolated pose scan. A slam has no second independent range.
              s.modeTime=before+dt;attack.u=s.modeTime/duration
              for(let j=1;j<=180;j++){
                match.step(neutral(),0)
                impact=match.drain().find(e=>e.type==='hit')
                if(!impact)continue
                rows.at(-1).gripToSlamMs=+(j*dt*1000).toFixed(1)
                rows.at(-1).slamFxY=cm(impact.pos.y)
                break
              }
              if(!impact)throw Error('Missing slam')
            }
            rows.at(-1).deltaMs=+(offset*dt*1000).toFixed(1)
            rows.at(-1).bestCm=+(100*nearest).toFixed(5)
            rows.at(-1).maxHipCmPerTick=cm(maxHip)
            rows.at(-1).meanUpdateMs=+(updateMs/(13+windowSteps)).toFixed(3)
          }
        }
      }
    }
    view.dispose()
    return {rows,images,examples}
  }
  return Object.keys(defs)
}

function summary(rows){
  const med=a=>{a=a.sort((u,v)=>u-v);return +((a[(a.length-1)>>1]+a[a.length>>1])/2).toFixed(2)}
  const line=(key,rs)=>{
    const hits=rs.filter(r=>r.fxCm!==null)
    const gaps=['near','mid','far'].map(b=>med(rs.filter(r=>r.band===b).map(r=>r.gapCm)))
    return '|'+[key,rs.length,...gaps,Math.min(...rs.map(r=>r.gapCm)).toFixed(3),Math.max(...rs.map(r=>r.gapCm)).toFixed(3),med(hits.map(r=>r.strikeY))+'/'+med(hits.map(r=>r.targetY)),med(hits.map(r=>Math.abs(r.strikeY-r.targetY))),med(rs.map(r=>Math.abs(r.deltaMs))),med(hits.map(r=>r.fxCm)),med(hits.map(r=>r.flashCm))].join('|')+'|'
  }
  return ['|Move|N|Near|Mid|Far|Min gap|Max gap|Y/aim|Abs Y|Abs ms|FX|Flash|','|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
    ...[...new Set(rows.map(r=>r.move.split('-')[0]))].map(k=>line(k,rows.filter(r=>r.move.split('-')[0]===k))),line('All',rows)].join('\n')+'\n'
}
