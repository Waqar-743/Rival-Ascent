/** The film curve shared by the photographic backdrops (baked in colab/py/arena.py) and everything lit in real time. */
export const film = /* glsl */ `
vec3 film(vec3 x){
  const float m=.22, s0=.532, k=2.136752;
  x=max(x,0.);
  vec3 a=1.-smoothstep(vec3(0.),vec3(m),x), b=step(vec3(s0),x);
  vec3 toe=m*pow(max(x/m,vec3(1e-6)),vec3(1.22)), shoulder=1.-(1.-s0)*exp(-k*(x-s0));
  return toe*a+x*(1.-a)*(1.-b)+shoulder*b;
}`
