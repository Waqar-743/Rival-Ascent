import * as T from 'three'
import type { Quality, Stage } from '../contract'

export function createStage(canvas: HTMLCanvasElement): Stage {
  const renderer = new T.WebGLRenderer({ canvas, powerPreference: 'high-performance', antialias: false })
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(38, 1, 0.055, 240)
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
    const gl = renderer.getContext() as WebGL2RenderingContext, { width: w, height: h } = target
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
  /** From the drawn scene to the finished picture on the screen, or in `to`. */
  function finish(to: T.WebGLRenderTarget | null) {
    renderer.setRenderTarget(copy)
    renderer.render(shrink, camera)
    renderer.setRenderTarget(glow)
    renderer.render(halo, camera)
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
    smooth = [4, 2, 0].find(comesOut) ?? -1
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
 uniform float blur,seed;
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
 for(int i=1;i<=10;i++){
 float t=float(i)*.1;
 vec2 d=vec2(cos(24.*t),sin(24.*t))*sqrt(t)*coc*pixel;
 b+=textureLod(small,v+d-p*t*blur*.14,lod).rgb;
 }
 c=mix(c,b*.1,coc>.35?min(1.,.5+coc*.3):.87);
 }else{
 // crisp like a good lens: sharpen by local contrast, never past the neighbours' range
 vec3 n=textureLod(frame,v+vec2(0.,pixel.y),0.).rgb,s=textureLod(frame,v-vec2(0.,pixel.y),0.).rgb,e=textureLod(frame,v+vec2(pixel.x,0.),0.).rgb,w=textureLod(frame,v-vec2(pixel.x,0.),0.).rgb;
 float lo=min(c.g,min(min(n.g,s.g),min(e.g,w.g))),hi=max(c.g,max(max(n.g,s.g),max(e.g,w.g)));
 float k=-.13*sqrt(clamp(min(lo,1.-hi)/max(hi,.001),0.,1.));
 c=(c+(n+s+e+w)*k)/(1.+4.*k);
 }
 vec3 g=texture2D(glow,v).rgb;
 c+=g*g*.1;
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
  // Automatic quality walks up and down these steps: look and picture width in pixels (for 16:9; other shapes get as many
  // pixels). A step that failed twice is left alone. The last one is for sharp phone screens and big monitors.
  const steps: [Quality, number][] = [['low', 864], ['medium', 992], ['medium', 1120], ['medium', 1280], ['high', 1920], ['high', 2400]]
  const home = 3
  const RUNG = 'rival-ascent:picture'
  /** where this device settled last time, so the next start is as sharp at once */
  function settled() {
    try { const n = Number(localStorage.getItem(RUNG) ?? home); return steps[n] ? n : home } catch { return home }
  }
  function remember(n: number) { try { localStorage.setItem(RUNG, String(n)) } catch { /* storage blocked */ } }
  let auto = true,
    lost = false,
    slow = 0,
    fast = 0,
    rung = settled(),
    failed = steps.map(() => 0)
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
    renderer.setSize(Math.round(w * s), Math.round(h * s), false)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    const samples = Math.max(0, Math.min(smooth, q === 'low' ? 0 : q === 'medium' ? 2 : 4))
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
  const stage: Stage = {
    renderer,
    scene,
    camera,
    fx,
    quality: steps[rung][0],
    resize,
    setQuality(q) {
      auto = q === 'auto'
      rung = q === 'low' ? 0 : q === 'high' ? 4 : auto ? settled() : home
      stage.quality = steps[rung][0]
      failed = steps.map(() => 0)
      slow = fast = 0
      resize()
    },
    /** Compile every material for both the direct and the post-processed path. */
    async warm() {
      // a body also has a see-through version for when it stands in front of the lens
      const spare: T.Mesh[] = []
      scene.traverse((o) => { if (o.userData.spare) spare.push(o as T.Mesh) })
      const swap = () => { for (const o of spare) [o.material, o.userData.spare] = [o.userData.spare, o.material] }
      for (let pass = 0; pass < 2; pass++) {
        for (const t of [null, target]) {
          renderer.setRenderTarget(t)
          const done = renderer.compileAsync(scene, camera)
          renderer.setRenderTarget(null)
          await done
        }
        swap()
      }
      // Draw once with nothing hidden, behind the loading screen, so effects never upload mid-fight.
      const hidden: T.Object3D[] = []
      scene.traverse((o) => { if (!o.visible) { hidden.push(o); o.visible = true } })
      for (let pass = 0; pass < 2; pass++) {
        for (const t of [target, null]) {
          renderer.setRenderTarget(t)
          renderer.render(scene, camera)
        }
        swap()
      }
      for (const o of hidden) o.visible = false
      if (!tried) tryOut()
    },
    render(dt) {
      if (lost) return
      if (auto && dt > 0 && dt < 0.2) {
        // High is a bonus: a few seconds of ~5% dropped frames end it. The other steps give way below ~52 frames a second.
        const high = stage.quality === 'high'
        slow = Math.max(0, slow + (dt > 0.021 ? 1 : high ? -0.04 : -0.25))
        fast = dt < 0.0185 ? fast + dt : Math.max(0, fast - 0.25)
        const down = rung > 0 && slow > (high ? 10 : 30),
          next = steps[rung + 1],
          up = !down && fast > 12 && !!next && failed[rung + 1] < (next[0] === 'high' ? 1 : 2) &&
            (next[0] !== stage.quality || sharpness(rung + 1) > sharpness(rung) * 1.04)
        if (down || up) {
          if (down) failed[rung]++
          rung += down ? -1 : 1
          stage.quality = steps[rung][0]
          slow = fast = 0
          remember(rung)
          resize()
        }
      }
      renderer.info.reset()
      const post = chain && (
        stage.quality !== 'low' ||
        fx.aperture ||
        fx.letterbox ||
        fx.fade ||
        fx.flash ||
        fx.radialBlur ||
        fx.saturation)
      const page = fx.aperture && target.samples && !depthCopies ? plain : target
      renderer.setRenderTarget(post ? page : null)
      renderer.render(scene, camera)
      if (post) {
        if (fx.aperture && page === target) copyDepth()
        u.frame.value = page.texture
        u.depth.value = page.depthTexture
        u.lens.value.set(camera.near, camera.far, fx.focus, fx.aperture)
        u.grade.value.set(fx.letterbox, fx.fade, fx.saturation, fx.flash)
        u.blur.value = fx.radialBlur
        u.seed.value = (u.seed.value + 37.7) % 997
        finish(null)
      }
    },
  }
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault()
    lost = true
    if (auto && rung > home) remember(home) // perhaps too much for this graphics chip: start lighter next time
  })
  canvas.addEventListener('webglcontextrestored', () => {
    target.dispose()
    plain.dispose()
    copy.dispose()
    glow.dispose()
    resize()
    void Promise.resolve(stage.restored?.()).finally(() => (lost = false))
  })
  resize()
  return stage
}
