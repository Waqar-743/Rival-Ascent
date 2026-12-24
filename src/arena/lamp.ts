import * as T from 'three'

/** One moving light from the special moves. The ground picture reads it directly, the fighters through a point light. */
export const lamp = { at: { value: new T.Vector3(0, 1, 0) }, glow: { value: new T.Color(0, 0, 0) } }
/** 1 while stones, ice or petals lie about: then live shadows can fall anywhere, not only next to the fighters. */
export const debris = { value: 0 }
