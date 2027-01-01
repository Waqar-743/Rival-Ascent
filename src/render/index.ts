import * as T from 'three'
import type { Stage } from '../contract'
import { measured } from '../assets'
import { phone, touchScreen } from '../device'
import { initialStep, phoneTier, testTier, type Lite } from './tier'
import { meter, countDraw } from './meter'
import { steps, Pace } from './pace'
import { PhonePace } from './phone'

interface GameStage extends Stage {
  pacing?: PhonePace
  observe(fighting: boolean): void
  cut(): void
}

export function createStage(canvas: HTMLCanvasElement, initial: Parameters<Stage['setQuality']>[0] = 'auto'): GameStage {
  // The GPU name is only available after WebGL has fixed the sample count.
  // Reuse the last classification instead of opening a second context. Leave
  // the emergency rung and full-quality finishing quad single-sampled.
  const forced = testTier(location.hash)
  const hint = 'rival-ascent:picture:hardware'
  let antialias = forced === 1 && initial !== 'high'
  if (forced === undefined && phone && initial !== 'high') {
    try {
      antialias = localStorage.getItem(hint) === '1' &&
        (initial !== 'auto' || localStorage.getItem('rival-ascent:picture:lite1') !== '-1')
    } catch { /* storage blocked */ }
  }
  const renderer = new T.WebGLRenderer({ canvas, powerPreference: 'high-performance', antialias, stencil: false, preserveDrawingBuffer: false })
  const gl = renderer.getContext() as WebGL2RenderingContext
  const unusedDepth = [gl.DEPTH_ATTACHMENT]
  const debug = gl.getExtension('WEBGL_debug_renderer_info')
  meter.gpu = gl.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : gl.RENDERER)
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(38, 1, 0.055, 240)
  const hardware = forced ?? phoneTier(phone, meter.gpu, navigator.hardwareConcurrency,
    (navigator as Navigator & { deviceMemory?: number }).deviceMemory)
  if (phone && forced === undefined) {
    try { if (localStorage.getItem(hint) !== String(hardware)) localStorage.setItem(hint, String(hardware)) }
    catch { /* storage blocked */ }
  }
  let lite: Lite = hardware
  scene.userData.lite = lite
  renderer.info.autoReset = false
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFShadowMap
  const fx = { focus: 0, aperture: 0, letterbox: 0, fade: 0, radialBlur: 0, saturation: 0, flash: 0 }
  const sheetOf = () => new T.WebGLRenderTarget(1, 1, { depthTexture: new T.DepthTexture(1, 1), colorSpace: T.SRGBColorSpace, resolveDepthBuffer: false })
  const target = sheetOf(),
    /** Without smooth edges, but its depth can always be read: for films on drivers that cannot copy a smoothed depth. */
    plain = sheetOf()
  /** The smooth-edged picture keeps its depth apart. Copying both in one go gives a black screen on some Android graphics
   *  drivers, and only the soft background of the films needs the depth at all. */
  function copyDepth() {
    const { __webglMultisampledFramebuffer: from, __webglFramebuffer: to } = renderer.properties.get(target) as Record<string, WebGLFramebuffer>
    if (!target.samples || !from) return
    const { width: w, height: h } = target
    renderer.state.bindFramebuffer(gl.READ_FRAMEBUFFER, from)
    renderer.state.bindFramebuffer(gl.DRAW_FRAMEBUFFER, to)
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.DEPTH_BUFFER_BIT, gl.NEAREST)
    renderer.state.bindFramebuffer(gl.READ_FRAMEBUFFER, null)
    renderer.state.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null)
  }
  // a quarter-size copy (and ever smaller ones) for everything soft; from it the glow around bright things, on an even smaller picture
  const copy = new T.WebGLRenderTarget(1, 1, { depthBuffer: false, colorSpace: T.SRGBColorSpace, generateMipmaps: true, minFilter: T.LinearMipmapLinearFilter }),
    glow = new T.WebGLRenderTarget(1, 1, { depthBuffer: false, colorSpace: T.SRGBColorSpace })
  const u = {
    frame: { value: target.texture },
    small: { value: copy.texture },
    glow: { value: glow.texture },
    depth: { value: target.depthTexture },
    pixel: { value: new T.Vector2() },
    lens: { value: new T.Vector4() },
    grade: { value: new T.Vector4() },
    blur: { value: 0 },
    seed: { value: 0 },
    budget: { value: 0 },
  }
  const vertexShader = 'varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}'
  const sheet = new T.PlaneGeometry(2, 2)
  /** four samples around the point, r pixels away */
  const step = (map: string, main: string) => {
    const m = new T.Mesh(
      sheet,
      new T.ShaderMaterial({
        uniforms: { map: map === 'frame' ? u.frame : u.small, pixel: u.pixel },
        depthTest: false,
        depthWrite: false,
        vertexShader,
        fragmentShader: `
 varying vec2 v;
 uniform sampler2D map;
 uniform vec2 pixel;
 vec3 soft(float lod,float r){
 vec2 d=pixel*r;
 return (textureLod(map,v+d,lod).rgb+textureLod(map,v-d,lod).rgb+textureLod(map,v+vec2(d.x,-d.y),lod).rgb+textureLod(map,v+vec2(-d.x,d.y),lod).rgb)*.25;
 }
 void main(){${main}}`,
      }),
    )
    m.frustumCulled = false
    return m
  }
  const shrink = step('frame', 'gl_FragColor=vec4(soft(0.,1.),1.);'),
    halo = step('small', 'vec3 g=soft(1.6,7.),h=soft(3.6,30.);gl_FragColor=vec4(sqrt((g*g+h*h)*.5),1.);')
  // Only films and impacts sample neighbouring pixels. Keep coordinates
  // and depth high precision, with half precision for bounded colours.
  const simple = new T.Mesh(sheet, new T.ShaderMaterial({
    uniforms: u, vertexShader, depthTest: false, depthWrite: false,
    fragmentShader: `
 varying vec2 v;
 uniform sampler2D frame;
 uniform highp sampler2D depth;
 uniform vec4 lens;
 uniform vec2 pixel;
 uniform mediump vec4 grade;
 uniform mediump float blur;
 void main(){
   vec2 p=v-.5;
   if(abs(p.y)>.5-.122*clamp(grade.x,0.,1.)){gl_FragColor=vec4(0.,0.,0.,1.);return;}
   mediump vec3 c=texture2D(frame,v).rgb;
   float r=0.;
   if(lens.w>0. && lens.z>0.){
     float z=lens.x*lens.y/(lens.y-texture2D(depth,v).x*(lens.y-lens.x));
     r=min(4.,abs(1.-lens.z/z)*lens.w*10.);
   }
   if(r>.2 || blur>0.){
     vec2 d=pixel*r, b=p*blur*.14;
     mediump vec3 soft=texture2D(frame,v+d-b*.25).rgb
       +texture2D(frame,v+vec2(-d.x,d.y)-b*.6).rgb
       +texture2D(frame,v-vec2(0.,d.y)-b).rgb;
     c=mix(c,soft/3.,max(.75*step(.001,blur),min(.8,r)));
   }
   c=mix(vec3(dot(c,vec3(.2126,.7152,.0722))),c,max(0.,1.+grade.z));
   gl_FragColor=vec4(mix(c,vec3(1.),grade.w),1.);
   #include <colorspace_fragment>
   gl_FragColor.rgb*=1.-grade.y;
 }`,
  }))
  simple.frustumCulled = false
  /** From the drawn scene to the finished picture on the screen, or in `to`. */
  function finish(to: T.WebGLRenderTarget | null) {
    if (lite) {
      renderer.setRenderTarget(to)
      renderer.render(simple, camera)
      return
    }
    const low = !to && stage.quality === 'low'
    u.budget.value = low ? 2 : !to && stage.quality === 'medium' ? 1 : 0
    if (!low || fx.aperture || fx.radialBlur) {
      renderer.setRenderTarget(copy)
      renderer.render(shrink, camera)
    }
    if (!low) {
      renderer.setRenderTarget(glow)
      renderer.render(halo, camera)
    }
    renderer.setRenderTarget(to)
    renderer.render(quad, camera)
  }
  // Graphics drivers of phones have surprises. Once, behind the loading screen, a white card goes through the whole chain;
  // if it comes out dark, the edges are no longer smoothed, and if that does not help either, the scene is drawn directly.
  let smooth = 4,
    depthCopies = true,
    chain = true,
    tried = false
  function tryOut() {
    tried = true
    // The probe needs the actual formats and sample count, not a full-size frame.
    target.setSize(64, 64)
    copy.setSize(16, 16)
    glow.setSize(8, 8)
    u.pixel.value.set(1 / 64, 1 / 64)
    // the card stands at a quarter of the depth
    const card = new T.Mesh(sheet, new T.ShaderMaterial({ depthFunc: T.AlwaysDepth, vertexShader: vertexShader.replace('0.,1.)', '-.5,1.)'), fragmentShader: 'void main(){gl_FragColor=vec4(1.);}' })),
      ruler = new T.Mesh(sheet, new T.ShaderMaterial({ uniforms: { depth: u.depth }, depthTest: false, vertexShader, fragmentShader: 'varying vec2 v;uniform sampler2D depth;void main(){gl_FragColor=vec4(texture2D(depth,v).x);}' })),
      probe = new T.WebGLRenderTarget(4, 4, { depthBuffer: false }),
      pixel = new Uint8Array(4)
    card.frustumCulled = ruler.frustumCulled = false
    const comesOut = (samples: number) => {
      if (target.samples !== samples) { target.dispose(); target.samples = samples }
      renderer.setRenderTarget(target)
      renderer.render(card, camera)
      u.lens.value.set(camera.near, camera.far, 0, 0)
      u.grade.value.set(0, 0, 0, 0)
      finish(probe)
      renderer.readRenderTargetPixels(probe, 2, 2, 1, 1, pixel)
      return pixel[1] > 100
    }
    smooth = (lite ? [0] : [4, 2, 0]).find(comesOut) ?? -1
    chain = smooth >= 0
    if (smooth > 0) {
      renderer.setRenderTarget(target)
      renderer.render(card, camera)
      copyDepth()
      renderer.setRenderTarget(probe)
      renderer.render(ruler, camera)
      renderer.readRenderTargetPixels(probe, 2, 2, 1, 1, pixel)
      depthCopies = Math.abs(pixel[1] - 64) < 8
    }
    renderer.setRenderTarget(null)
    probe.dispose()
    for (const m of [card, ruler]) (m.material as T.Material).dispose()
    resize()
  }
  const quad = new T.Mesh(
    sheet,
    new T.ShaderMaterial({
      uniforms: u,
      depthTest: false,
      depthWrite: false,
      vertexShader,
      fragmentShader: `
 varying vec2 v;
 uniform sampler2D frame,small,depth,glow;
 uniform vec2 pixel;
 uniform vec4 lens,grade;
 uniform float blur,seed,budget;
 void main(){
 vec2 p=v-.5;
 if(abs(p.y)>.5-.122*clamp(grade.x,0.,1.)){gl_FragColor=vec4(0.,0.,0.,1.);return;}
 vec3 c=texture2D(frame,v).rgb;
 float coc=0.;
 if(lens.w>0. && lens.z>0.){
 float z=lens.x*lens.y/(lens.y-texture2D(depth,v).x*(lens.y-lens.x));
 coc=min(12.,abs(1.-lens.z/z)*lens.w*20.);
 }
 vec3 b=vec3(0.);
 if(coc>.35||blur>0.){
 // ten wide taps, each from a copy as coarse as the gap to the next one: creamy, no dots
 float lod=max(0.,log2(coc*.7+.001)-2.);
 float taps=budget>1.5?3.:budget>.5?6.:10.;
 for(int i=1;i<=10;i++){
 if(float(i)>taps)break;
 float t=float(i)/taps;
 vec2 d=vec2(cos(24.*t),sin(24.*t))*sqrt(t)*coc*pixel;
 b+=textureLod(small,v+d-p*t*blur*.14,lod).rgb;
 }
 c=mix(c,b/taps,coc>.35?min(1.,.5+coc*.3):.87);
 }else if(budget<1.5){
 // crisp like a good lens: sharpen by local contrast, never past the neighbours' range
 vec3 n=textureLod(frame,v+vec2(0.,pixel.y),0.).rgb,s=textureLod(frame,v-vec2(0.,pixel.y),0.).rgb,e=textureLod(frame,v+vec2(pixel.x,0.),0.).rgb,w=textureLod(frame,v-vec2(pixel.x,0.),0.).rgb;
 float lo=min(c.g,min(min(n.g,s.g),min(e.g,w.g))),hi=max(c.g,max(max(n.g,s.g),max(e.g,w.g)));
 float k=-.13*sqrt(clamp(min(lo,1.-hi)/max(hi,.001),0.,1.));
 c=(c+(n+s+e+w)*k)/(1.+4.*k);
 }
 if(budget<1.5){
 vec3 g=texture2D(glow,v).rgb;
 c+=g*g*.1;
 }
 c=mix(vec3(dot(c,vec3(.2126,.7152,.0722))),c,max(0.,1.03+grade.z));
 c=max(c*1.02+.012*sqrt(max(c,0.)),0.)*(1.-.36*dot(p,p));
 gl_FragColor=vec4(mix(c,vec3(1.),grade.w),1.);
 #include <colorspace_fragment>
 // a trace of sensor grain, which also hides steps in smooth skies
 gl_FragColor.rgb+=(fract(52.9829189*fract(dot(gl_FragCoord.xy+seed,vec2(.06711056,.00583715))))-.5)*.014;
 gl_FragColor.rgb*=1.-grade.y;
 }`,
    }),
  )
  quad.frustumCulled = false
  // A full renderer's saved step (including 1.4.1) says little about a
  // different lighting path. Start a separate profile once per lite tier.
  const key = () => 'rival-ascent:picture' + (lite ? ':lite' + lite : '')
  const home = () => initialStep(lite, touchScreen, null)
  function settled() {
    try { return initialStep(lite, touchScreen, localStorage.getItem(key())) }
    catch { return home() }
  }
  function remember(n: number) { try { localStorage.setItem(key(), String(n - 1)) } catch { /* storage blocked */ } }
  let auto = true, lost = false, rung = home(), pace = new Pace()
  // Remember a failed 60 Hz attempt across launches, without synchronous
  // storage writes in combat. The weakest tier starts at 30 regardless.
  let savedLock = false
  // Old locks included phones running at 50-56 Hz. Give them a fresh trial.
  const lockKey = key() + ':lock30-v2'
  if (hardware === 1 && forced === undefined) {
    try { savedLock = localStorage.getItem(lockKey) === '1' } catch { /* storage blocked */ }
  }
  const sharpness = (n: number) => {
    const w = canvas.clientWidth || innerWidth,
      h = canvas.clientHeight || innerHeight
    return Math.min(devicePixelRatio, steps[n][1] * Math.sqrt(9 / 16 / (w * h)))
  }
  const resize = () => {
    const w = canvas.clientWidth || innerWidth,
      h = canvas.clientHeight || innerHeight
    const q = stage.quality,
      s = sharpness(rung)
    const width = Math.round(w * s), height = Math.round(h * s)
    if (canvas.width !== width || canvas.height !== height) renderer.setSize(width, height, false)
    scene.userData.emergency = rung === 0
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    const samples = Math.max(0, Math.min(smooth, lite || q === 'low' || (auto && rung === 2) ? 0 : q === 'medium' ? 2 : 4))
    if (target.samples !== samples) {
      target.dispose()
      target.samples = samples
    }
    target.setSize(canvas.width, canvas.height)
    if (!depthCopies) plain.setSize(canvas.width, canvas.height)
    copy.setSize(Math.ceil(canvas.width / 4), Math.ceil(canvas.height / 4))
    glow.setSize(Math.ceil(canvas.width / 8), Math.ceil(canvas.height / 8))
    u.pixel.value.set(1 / canvas.width, 1 / canvas.height)
  }
  function changeStep(next: number) {
    if (!auto || next === rung) return
    const start = performance.now()
    rung = next
    stage.quality = steps[rung][0]
    remember(rung)
    resize()
    measured('picture-resize', start)
  }
  const stage: GameStage = {
    observe(fighting) {
      stage.pacing?.observe(meter, rung, fighting)
    },
    cut() {
      if (!stage.pacing) return
      changeStep(stage.pacing.next(rung, true))
      if (auto && hardware === 1 && forced === undefined && savedLock !== stage.pacing.limited) {
        savedLock = stage.pacing.limited
        try { localStorage.setItem(lockKey, savedLock ? '1' : '0') } catch { /* storage blocked */ }
      }
    },
    renderer,
    scene,
    camera,
    fx,
    quality: steps[rung][0],
    resize,
    setQuality(q) {
      auto = q === 'auto'
      const next = q === 'high' ? 0 : hardware
      if (lite !== next) tried = false
      meter.lite = scene.userData.lite = lite = next
      rung = q === 'low' ? 1 : q === 'high' ? 5 : auto ? settled() : 4
      stage.quality = steps[rung][0]
      pace = new Pace()
      stage.pacing = phone || forced !== undefined ? new PhonePace(hardware, savedLock, auto) : undefined
      resize()
    },
    async warm() {
      if (!tried) tryOut()
      if (!lite) renderer.initRenderTarget(copy) // the first blur must not allocate it in a fight
      const start = performance.now()
      // Three builds different programs for the linear target and the sRGB
      // canvas. Warm both (including the veiled costume) before a match.
      const bodies: T.Mesh[] = [], hidden: T.Object3D[] = []
      scene.traverse(o => { if (o.userData.spare) bodies.push(o as T.Mesh) })
      const fight = bodies.length > 1
      if (fight) for (const o of scene.children) o.userData.prepareFight?.()
      const page = chain ? target : null
      const subjects = new T.Group()
      if (!fight) scene.traverseVisible(o => { if (o instanceof T.Mesh) subjects.children.push(o) })
      const original = bodies.map(o => o.material)
      let done: Promise<unknown>
      try {
        if (fight) for (const o of bodies) o.material = [o.material as T.Material, o.userData.spare]
        renderer.setRenderTarget(page)
        const objects = fight ? scene : subjects
        done = renderer.compileAsync(objects, camera, scene)
        if (lite && page) {
          renderer.setRenderTarget(null)
          done = Promise.all([done, renderer.compileAsync(objects, camera, scene), renderer.compileAsync(simple, camera)])
        }
      } finally {
        bodies.forEach((o, i) => { o.material = original[i] })
        renderer.setRenderTarget(null)
      }
      await done
      measured('compile', start)
      const upload = performance.now()
      // Prime geometry, textures and depth programs once behind the loader.
      // Scissor the scene, leaving the shadow pass alone.
      try {
        if (fight) scene.traverse(o => { if (!o.visible) { hidden.push(o); o.visible = true } })
        if (page) {
          page.scissorTest = true
          page.scissor.set(0, 0, 1, 1)
        }
        renderer.setRenderTarget(page)
        renderer.render(scene, camera)
      } finally {
        if (page) page.scissorTest = false
        renderer.setRenderTarget(null)
        for (const o of hidden) o.visible = false
      }
      measured('warm-draw', upload)
      pace.restart()
    },
    render(dt) {
      if (lost) return
      const begin = performance.now()
      if (auto && dt > 0) changeStep(stage.pacing ? stage.pacing.next(rung, false) : pace.sample(rung, dt))
      renderer.info.reset()
      // Most fight frames need neither colour nor depth as a texture.
      const post = chain && (!lite || fx.aperture > 0 || fx.radialBlur > 0 ||
        fx.letterbox > 0 || fx.fade > 0 || fx.flash > 0 || fx.saturation !== 0)
      const page = fx.aperture && target.samples && !depthCopies ? plain : target
      renderer.setRenderTarget(post ? page : null)
      renderer.render(scene, camera)
      if (post) {
        // Discard depth while the offscreen FBO is still bound, before
        // a tile renderer has to write it out. Never discard film depth.
        if (lite && !fx.aperture) gl.invalidateFramebuffer(gl.FRAMEBUFFER, unusedDepth)
        if (fx.aperture && page === target) copyDepth()
        u.frame.value = page.texture
        u.depth.value = page.depthTexture
        u.lens.value.set(camera.near, camera.far, fx.focus, fx.aperture)
        u.grade.value.set(fx.letterbox, fx.fade, fx.saturation, fx.flash)
        u.blur.value = fx.radialBlur
        u.seed.value = (u.seed.value + 37.7) % 997
        finish(null)
      }
      const info = renderer.info.render
      countDraw(begin, rung, scene.userData.lite ?? 0, canvas, info.calls, info.triangles)
    },
  }
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault()
    lost = true
    if (auto && rung > home()) remember(home()) // perhaps too much for this graphics chip: start lighter next time
  })
  canvas.addEventListener('webglcontextrestored', () => {
    target.dispose()
    plain.dispose()
    copy.dispose()
    glow.dispose()
    tried = false
    resize()
    void Promise.resolve(stage.restored?.()).finally(() => (lost = false))
  })
  stage.setQuality(initial)
  return stage
}
