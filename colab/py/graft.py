"""Gives a raw body another head.   python3 graft.py <raw_dir> <id>
Dusk was modelled with a jackal's head and two long ribbons. Both go, and a man's head is set on the same shoulders: the
shape of another fighter's head, brought to the proportions of Dusk's own portrait. His face comes from that portrait
later, in photo.py. The body stays as it was, so its photograph still fits.
Numbers are in the units of the raw body: height 1, y up, facing +z."""
import os, sys
import numpy as np
from scipy.interpolate import PchipInterpolator, RBFInterpolator
from scipy.ndimage import distance_transform_edt, gaussian_filter, median_filter
from scipy.spatial import cKDTree
from cpu3d import hash_build, trilinear, compact, say

HEADS = {'dusk': dict(
    # whose head, and its heights (shirt collar, chin, lips, nose, eyes, top of the hair) with where they belong on the body
    donor='slate_42', marks=[(.3153, .2775), (.363, .3112), (.3885, .3352), (.4062, .349), (.4325, .3748), (.4985, .4417)], wide=[(.30, .93), (.325, .96), (.345, 1.03), (.36, 1.064)], deep=.95, z=.0215,
    # everything under this line (depth -> height, of the donor) is his collar and stays with him
    collar=[(-.08, .391), (-.065, .389), (-.04, .380), (-.02, .370), (0, .358), (.01, .350), (.03, .345), (.06, .345)],
    # under the beard the chin lies too far back and the upper lip too far out: height -> how far forward, all of it at the front of the face
    chin=[(.293, 0), (.300, .0015), (.306, .0060), (.311, .0092), (.316, .0092), (.3205, .0083), (.3255, .0064), (.3305, .0046), (.3350, .0030), (.3385, .0004), (.3410, -.0016), (.3440, -.0018), (.3475, -.0006), (.3500, 0)], ahead=(.004, .050),
    # his grey hair turns black, his beard goes: it is what is grey in front of the ears and below the eyes (depth, height)
    beard=(-.022, .432), shave=.003,
    # colours of the new skin and hair
    skin=(196, 138, 104), hair=(26, 24, 26),
    # the neck runs on under the scarf: height, half width, front, back
    neck=[(.300, .0375, .0375, -.036), (.286, .046, .0410, -.040), (.268, .054, .0450, -.044), (.255, .056, .0440, -.044)],
    # ribbons: height -> depth of the body surface in front of or behind which nothing may hang
    behind=[(-.2, -.069), (.02, -.069), (.04, -.061), (.2, -.061), (.22, -.068), (.235, -.072), (.245, -.076), (.262, -.067), (.270, -.0605), (.285, -.0445), (.300, -.040)],
    before=[(.205, .088), (.220, .080), (.245, .066), (.255, .055), (.262, .045), (.270, .034), (.285, .019), (.300, .010)],
    # what shows between scarf and shoulder plates where the ribbons went through
    yoke=[(.304, .058, .030, -.046), (.288, .074, .034, -.054), (.270, .090, .036, -.060)],
    # a hole one of them left in the back: left, right, bottom, top
    hole=(-.082, -.042, .184, .240))}

def load(p): z = np.load(p); return z['v'], z['f'], z['coords'].astype(np.int64), z['attrs'], int(z['res'])
def seen(co, at, res, p):
    """Colour, metal, roughness and alpha at points of a raw mesh."""
    return trilinear(np.stack([p[:, 0], -p[:, 2], p[:, 1]], 1).astype(np.float32), *hash_build(co, res), at, res)

def clear(v, f, co, at, res, o):
    """Which faces of the body stay: no old head, no ribbons."""
    c = v[f].mean(1); x, y, z = np.abs(c[:, 0]), c[:, 1], c[:, 2]; line = lambda k: np.interp(y, *np.array(o[k]).T)
    head = (y > .345) | ((y > .316) & (c[:, 2] > .056)) | ((y > .306) & (c[:, 2] > .076)); near = (x < .062) & (y > .272) & (y <= .345) & (z < .062) & (z > -.05); i = np.nonzero(near)[0]; q = seen(co, at, res, c[i])
    skin = (q[:, 2] < q[:, 1] * 1.12).astype(np.float32); t = cKDTree(c[i]); k = min(48, len(i)); skin = np.concatenate([skin[t.query(c[i[a:a + 200000]], k=k, workers=-1)[1]].mean(1) for a in range(0, len(i), 200000)]); head[i[skin > .5]] = True
    band = (y > .212) & (y < .305) & (x > .053) & (x < .083); back = ((y > -.2) & (y <= .235) & (x > np.where(y < .03, .085, .052)) & (z < line('behind'))) | (band & (z < line('behind'))); front = band & (z > line('before')); strap = (y > .291) & (y < .32) & (x > .0625) & (x < .08); leaf = (y < .03) & (y > -.2) & (c[:, 0] > .0325) & (c[:, 0] < .075) & (z < -.0585)
    say('  old head', int(head.sum()), 'ribbons', int((back | front | strap).sum()), 'loose leaf', int(leaf.sum()), 'faces go'); return ~(head | back | front | strap | leaf)

def tube(rings, n=160, m=60, top=None):
    """Closed at neither end: the head covers the top, the scarf the bottom. Each ring: height, half width, front, back.
    With a top (one point per direction) the tube grows out of that line."""
    r = np.asarray(rings); ys = np.linspace(r[0, 0], r[-1, 0], m); soft = lambda a: np.convolve(np.pad(a, 4, 'edge'), np.ones(9) / 9, 'valid'); rings = np.stack([ys] + [soft(np.interp(-ys, -r[:, 0], r[:, k])) for k in (1, 2, 3)], 1); a = np.arange(n) / n * 2 * np.pi; v = []
    for y, w, fr, bk in rings: m, d = (fr + bk) / 2, (fr - bk) / 2; v.append(np.stack([np.sin(a) * w, np.full(n, y), m + np.cos(a) * d], 1))
    if top is not None: v = [top + [0, .010, 0], top + [0, .004, 0]] + [top * (1 - t) + v[0] * t for t in (np.arange(24) / 24) ** 1.0] + v
    k, q = np.arange(n), np.roll(np.arange(n), -1); f = [np.stack([i * n + k, i * n + q, (i + 1) * n + q, (i + 1) * n + k], 1) for i in range(len(v) - 1)]; f = np.concatenate(f); return np.concatenate(v).astype(np.float32), np.concatenate([f[:, [0, 1, 2]], f[:, [0, 2, 3]]]).astype(np.int32)
def darn(v, box, e=.001):
    """A piece of cloth behind a hole in the back, bent like the cloth around it and a hair's breadth under it."""
    x0, x1, y0, y1 = box; q = v[(v[:, 0] > x0) & (v[:, 0] < x1) & (v[:, 1] > y0) & (v[:, 1] < y1) & (v[:, 2] < 0)]; W, H = int((x1 - x0) / e), int((y1 - y0) / e); k = np.minimum(((q[:, 1] - y0) / e).astype(int), H - 1) * W + np.minimum(((q[:, 0] - x0) / e).astype(int), W - 1); back = np.zeros(W * H); np.minimum.at(back, k, q[:, 2]); g = back < 0
    X, Y = np.meshgrid(x0 + (np.arange(W) + .5) * e, y0 + (np.arange(H) + .5) * e); p = np.stack([X.ravel(), Y.ravel()], 1); a, b = ((p - p.mean(0)) / .02).T; M = np.stack([a ** i * b ** j for i in range(4) for j in range(4 - i)], 1)
    for _ in range(8): c = np.linalg.lstsq(M[g], back[g], rcond=None)[0]; g &= np.abs(M @ c - back) < max(.0025, 2.2 * np.abs((M @ c - back)[g]).std()) # what lies deeper is the wall of the hole
    i = np.nonzero(g)[0]; i = i[np.random.default_rng(1).permutation(len(i))[:900]]; z = RBFInterpolator(p[i], back[i], smoothing=.002, neighbors=120)(p) + .0007; i = np.arange(W * H).reshape(H, W); c = [i[:-1, :-1].ravel(), i[:-1, 1:].ravel(), i[1:, 1:].ravel(), i[1:, :-1].ravel()]
    say('  darned', W, 'x', H, 'from', int(g.sum()), 'cells'); return np.stack([p[:, 0], p[:, 1], z], 1).astype(np.float32), np.concatenate([np.stack([c[0], c[2], c[1]], 1), np.stack([c[0], c[3], c[2]], 1)]).astype(np.int32)
class Fit:
    """Brings the donor's head to the proportions of the portrait, height by height, and back."""
    def __init__(s, o):
        a, b = np.array(o['marks']).T; k = PchipInterpolator(a, b); s.a = np.linspace(a[0] - .1, a[-1] + .05, 3000); s.b = np.where(s.a < a[0], b[0] + (s.a - a[0]) * k(a[0], 1), np.where(s.a > a[-1], b[-1] + (s.a - a[-1]) * k(a[-1], 1), k(np.clip(s.a, a[0], a[-1])))); s.w = np.array(o['wide']).T; s.d, s.z = o['deep'], o['z']
    def to(s, p): y = np.interp(p[:, 1], s.a, s.b); return np.stack([p[:, 0] * np.interp(y, *s.w), y, p[:, 2] * s.d + s.z], 1).astype(np.float32)
    def back(s, p): return np.stack([p[:, 0] / np.interp(p[:, 1], *s.w), np.interp(p[:, 1], s.b, s.a), (p[:, 2] - s.z) / s.d], 1).astype(np.float32)
def jaw(p, o):
    """Brings the chin forward and the jaw with it, less and less towards the ears."""
    q = p.copy(); t = np.clip((p[:, 2] - o['ahead'][0]) / (o['ahead'][1] - o['ahead'][0]), 0, 1); k = np.array(o['chin']).T; q[:, 2] += PchipInterpolator(*k)(np.clip(p[:, 1], k[0][0], k[0][-1])) * t * t * (3 - 2 * t); return q.astype(np.float32)
def unjaw(p, o):
    q = p.copy()
    for _ in range(12): q[:, 2] -= (jaw(q, o) - p)[:, 2]
    return q
def rim(p, line, n=160):
    """Where the head ends, one point per direction, a hair's breadth under its skin."""
    m = np.abs(p[:, 1] - np.interp(p[:, 2], *line)) < .0035; q = p[m]; c = (q[:, 2].min() + q[:, 2].max()) / 2; a = np.arctan2(q[:, 0], q[:, 2] - c) % (2 * np.pi); r = np.hypot(q[:, 0], q[:, 2] - c); k = (a / (2 * np.pi) * n).astype(int) % n; R = np.array([np.percentile(r[k == i], 85) if (k == i).sum() > 3 else np.nan for i in range(n)]); g = ~np.isnan(R); i = np.arange(n); R = np.interp(i, i[g], R[g], period=n)
    for _ in range(3): R = np.minimum(np.median([np.roll(R, j) for j in range(-4, 5)], 0), R + .0004)
    R = np.mean([np.roll(R, j) for j in range(-3, 4)], 0) - .0007; a = (i + .5) / n * 2 * np.pi; x, z = np.sin(a) * R, c + np.cos(a) * R; return np.stack([x, np.interp(z, *line), z], 1)
def grey(p, a, o):
    """How much of the donor's hair is at a point, on the head and in the beard."""
    c = a[:, :3]; g = 1 - np.clip(((c[:, 0] - c[:, 2]) / np.maximum(c[:, 0], .05) - .16) / .14, 0, 1); b = (p[:, 2] > o['beard'][0]) & (p[:, 1] < o['beard'][1]); return g * ~b, g * b
def shave(v, f, a, o):
    """Takes the beard off. It is a sponge of small walls, so its skin is made anew: seen from the middle of the head, the
    outer surface is evened out and lies a little deeper. The lips keep their shape."""
    C, e = np.float32([0, .390, -.012]), .75; q = v - C; r = np.linalg.norm(q, axis=1); X = ((np.degrees(np.arctan2(q[:, 0], q[:, 2])) + 115) / e).astype(int); Y = ((np.degrees(np.arcsin(q[:, 1] / r)) + 78) / e).astype(int); W, H = int(230 / e), int(125 / e); ok = (X >= 0) & (X < W) & (Y >= 0) & (Y < H); k = np.where(ok, Y * W + X, 0)
    most = np.zeros(W * H); np.maximum.at(most, k[ok], r[ok]); most[most == 0] = np.nan; out = ok & (r > most[k] - .004); add = lambda w: np.bincount(k[out], w[out], W * H); n = add(np.ones(len(v))); full = n > 0; near = distance_transform_edt(~full.reshape(H, W), return_indices=True, return_distances=False); fill = lambda g: np.where(full, g, 0).reshape(H, W)[tuple(near)]; R = fill(add(r) / np.maximum(n, 1)); G = fill(add(grey(v, a, o)[1]) / np.maximum(n, 1)); blur = lambda g, d: gaussian_filter(g, d / e, mode='nearest')
    x, y = (np.arange(W) + .5) * e - 115, (np.arange(H) + .5) * e - 78; az, el = np.radians(np.meshgrid(x, y)); D = np.stack([np.sin(az) * np.cos(el), np.sin(el), np.cos(az) * np.cos(el)], -1); P = C + D * R[..., None]; G[(np.abs(P[..., 0]) < .032) & (P[..., 1] < .4045) & (P[..., 1] > .372) & (P[..., 2] > .01)] = 1
    ramp = lambda x, a, b: np.clip((x - a) / (b - a), 0, 1); G = G * np.maximum(ramp(P[..., 2], -.015, -.007) * ramp(P[..., 1], .430, .422), ramp(P[..., 1], .400, .392)) # not at the ears
    m = np.clip(blur(G, 1.6) * 2.2 - .5, 0, 1); m = blur(m * m * (3 - 2 * m), 1.2)
    R = np.where(blur(G, 1.6) > .01, median_filter(R, 11), R); lips = median_filter(R, 5) # single walls and holes of the sponge do not count
    P = C + D * blur(R, 3)[..., None]; lip = np.exp(-((P[..., 0] / .019) ** 4 + ((P[..., 1] - .3885) / .0085) ** 4))
    w = m + .02; own = blur(R * w, 4.5) / blur(w, 4.5); thin = np.clip((blur(m, 5) - .5) / .4, 0, 1); thin = thin * thin * (3 - 2 * thin) # the nose does not count, and the beard gets thinner towards its edge
    T = blur(R, .9) * (1 - m) + ((own - o['shave'] * thin) * (1 - lip) + (blur(lips, 1.3) - .0006) * lip) * m
    nose = blur(((np.abs(P[..., 0]) < .0145) & (P[..., 1] > .4035)).astype(float), 1); wide = np.clip(blur(m, 3.5) * 5, 0, 1) * (1 - nose) * (1 - lip) * ramp(P[..., 1], .374, .386) * ramp(P[..., 1], .424, .416); T = T * (1 - wide) + blur(T * (1.001 - nose), 4) / blur(1.001 - nose, 4) * wide; m = np.maximum(m, wide * (blur(m, 3.5) > .02)) # no crease where cheek and new skin meet
    gone = ok & (m.ravel()[k] > .1) & (r > R.ravel()[k] - .018); keep = f[gone[f].sum(1) < 2]
    g = m > .004; i = np.arange(W * H).reshape(H, W); s = g[:-1, :-1] & g[1:, :-1] & g[:-1, 1:] & g[1:, 1:]; c = [i[:-1, :-1][s], i[:-1, 1:][s], i[1:, 1:][s], i[1:, :-1][s]]; pv = (C + D * (T - .0003 * (1 - m))[..., None]).reshape(-1, 3).astype(np.float32); pf = np.concatenate([np.stack([c[0], c[1], c[2]], 1), np.stack([c[0], c[2], c[3]], 1)])
    say(f'  beard: {len(f) - len(keep)} faces off, {len(pf)} of new skin'); return compact(np.concatenate([v, pv]).astype(np.float32), np.concatenate([keep, pf + len(v)]).astype(np.int32))
def repaint(p, a, o):
    """New skin and hair for the donor's head: light and dark within each stay, the beard turns to skin."""
    c = a[:, :3]; hair, beard = grey(p, a, o); t = cKDTree(p); j = t.query(p, k=60, workers=-1)[1]; beard = beard[j].mean(1); hair = np.clip((hair[j].mean(1) - .3) / .4, 0, 1); L = c.mean(1); out = np.zeros_like(a); L = np.where((beard > .04) | ((np.abs(p[:, 0]) < .036) & (p[:, 1] < .403) & (p[:, 2] > 0)), np.median(L[(hair < .1) & (beard < .04) & (np.abs(p[:, 1] - .418) < .012)]), L)
    for w, tone, e in ((hair, o['hair'], .5), (1 - hair, o['skin'], .25)): m = np.median(L[w > .5]); out[:, :3] += w[:, None] * np.float32(tone) / 255 * np.clip((L / m)[:, None], .5, 1.6) ** e
    say(f'  hair on {hair.mean() * 100:.0f}% of the head'); out[:, 3], out[:, 4], out[:, 5] = 0, np.where(hair > .5, .5, .56), 1; return out

def dense(v, f, e):
    """Points all over a surface, no further apart than e."""
    out = []
    for t in v[f]:
        n = int(np.ceil(max(np.linalg.norm(t[1] - t[0]), np.linalg.norm(t[2] - t[0]), np.linalg.norm(t[2] - t[1])) / e)) + 1; a, b = np.meshgrid(np.linspace(0, 1, n), np.linspace(0, 1, n)); m = a + b <= 1.0001; out.append(t[0] + a[m][:, None] * (t[1] - t[0]) + b[m][:, None] * (t[2] - t[0]))
    return np.concatenate(out)
CORNERS = np.array([[a, b, c] for a in (0, 1) for b in (0, 1) for c in (0, 1)])
def cells(p, res):
    """The eight colour cells around every point, as numbers. Cells run x, -z, y."""
    q = np.floor((np.stack([p[:, 0], -p[:, 2], p[:, 1]], 1) + .5) * res - .5).astype(np.int64)[:, None] + CORNERS; q = np.clip(q, 0, res - 1).reshape(-1, 3); return np.unique((q[:, 0] * res + q[:, 1]) * res + q[:, 2])
def split(k, res): return np.stack([k // (res * res), k // res % res, k % res], 1)
def middle(k, res): c = (split(k, res) + .5) / res - .5; return np.stack([c[:, 0], c[:, 2], -c[:, 1]], 1)

def graft(raw, i):
    name = i.split('_')[0]; o = HEADS[name]; v, f, co, at, res = load(f'{raw}/{i}.raw.npz'); keep = clear(v, f, co, at, res, o); hv, hf, hco, hat, hres = load(f"{raw}/{o['donor']}.raw.npz")
    fit = Fit(o); c = hv[hf].mean(1); line = np.array(o['collar']).T; wv, wf = compact(hv, hf[(c[:, 1] > np.interp(c[:, 2], *line)) & (np.abs(c[:, 0]) < .075)]); top = fit.to(rim(wv, line).astype(np.float32)); wv, wf = shave(wv, wf, seen(hco, hat, hres, wv), o); wv = jaw(fit.to(wv), o); top = jaw(top, o); say('  head', wv.min(0).round(4), wv.max(0).round(4), 'ends', top.min(0).round(4), top.max(0).round(4))
    tv, tf = tube(o['neck'], top=top); yv, yf = tube(o['yoke']); bv, bf = compact(v, f[keep]); dv, df = darn(bv, o['hole']); at0 = np.cumsum([0, len(bv), len(wv), len(tv), len(yv)]); V = np.concatenate([bv, wv, tv, yv, dv]).astype(np.float32); F = np.concatenate([q + a for q, a in zip((bf, wf, tf, yf, df), at0)]).astype(np.int32)
    # one table of colours for everything: the body's cells without what went, then the head's, then plain skin for the neck and scarf for the shoulders
    flat = (co[:, 0] * res + co[:, 1]) * res + co[:, 2]; stay = ~np.isin(flat, cells(v[f[~keep]].reshape(-1, 3), res)) | np.isin(flat, cells(bv, res)); K, A = [flat[stay]], [at[stay]]
    k = cells(dense(wv, wf, .8 / res), res); p = fit.back(unjaw(middle(k, res), o)); a = repaint(p, seen(hco, hat, hres, p), o); tone = np.r_[np.float32(o['skin']) / 255, 0, .56, 1]; g = middle(flat, res); g = (np.abs(np.abs(g[:, 0]) - .05) < .008) & (np.abs(g[:, 1] - .30) < .008) & (at[:, 2] > at[:, 1] * 1.25); cloth = np.median(at[g], 0) / 255; say('  scarf', (cloth * 255).round()); n, y, d = (cells(dense(*q, .8 / res), res) for q in ((tv, tf), (yv, yf), (dv, df)))
    m = middle(n, res); bare = m[:, 1] > np.where(m[:, 2] > 0, np.interp(np.abs(m[:, 0]), [0, .036], [.262, .306]), .322); neck = np.where(bare[:, None], tone, np.r_[cloth[:3], 0, .8, 1]) # skin only where the scarf leaves it open
    for q, c in ((k, a), (n, neck), (y, np.tile(cloth, (len(y), 1))), (d, np.tile(cloth, (len(d), 1)))): m = ~np.isin(q, np.concatenate(K)); K.append(q[m]); A.append((np.clip(c[m], 0, 1) * 255 + .5).astype(np.uint8))
    np.savez(f'{raw}/{i}.tmp.npz', v=V, f=F, coords=split(np.concatenate(K), res).astype(np.int16), attrs=np.concatenate(A), res=res); os.replace(f'{raw}/{i}.raw.npz', f'{raw}/{i}.before.npz'); os.replace(f'{raw}/{i}.tmp.npz', f'{raw}/{i}.raw.npz'); say('GRAFT_OK', i, len(V), 'verts', len(F), 'faces')
if __name__ == '__main__': graft(sys.argv[1], sys.argv[2])
