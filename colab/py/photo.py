"""Puts the photographs back onto the model.   python3 photo.py <bake dir> <photo dir> [ids]
The front view of the baked model is matched to the full-length photograph and to the portrait with dense optical flow;
every texel that faces the lens takes its colour from the photograph, the rest of the skin is graded to match."""
import sys, os, glob, json, re
import numpy as np, cv2
from scipy import ndimage
from cpu3d import raster, tap, unit, frames, png, say, view
from PIL import Image

def load(p): return np.asarray(Image.open(p).convert('RGB'), np.float32) / 255
def lin(c): return np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4)
def gam(c): c = np.clip(c, 0, 1); return np.where(c <= .0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - .055)
def step(a, b, x): t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)
def subject(img):
    """The person: everything that is not the white backdrop connected to the picture's edge."""
    bg = (img.min(2) > .955) & (img.max(2) - img.min(2) < .03); lab = ndimage.label(bg)[0]; edge = np.unique(np.r_[lab[0], lab[:, 0], lab[:, -1], lab[-1]]); m = ~np.isin(lab, edge[edge > 0]); m = ndimage.binary_opening(m, iterations=2); lab, n = ndimage.label(m); return lab == 1 + np.argmax(ndimage.sum(m, lab, np.arange(1, n + 1)))

class Front:
    """Flat front view of the model: which triangle is at each pixel."""
    def __init__(s, m, x0, y0, k, W, H):
        s.x0, s.y0, s.k, s.W, s.H = x0, y0, k, W, H; v = m['v']; s.tri = np.full((H, W), -1, np.int32); s.bar = np.zeros((H, W, 3), np.float32); s.dep = np.full((H, W), -1e9, np.float32); px, py = s.at(v); raster(px.astype(np.float32), py.astype(np.float32), v[:, 2].astype(np.float32), m['f'].astype(np.int32), W, H, s.tri, s.bar, s.dep); s.mask = s.tri >= 0
        r, c = np.nonzero(s.mask); t = s.tri[r, c]; b = s.bar[r, c][..., None]; f = m['f']; s.rc = (r, c); s.uv = (m['uv'][f[t]] * b).sum(1); s.N = unit((m['n'][f[t]] * b).sum(1)); s.t = t
    def at(s, p): return (p[:, 0] - s.x0) * s.k + s.W / 2 - .5, s.H / 2 - .5 - (p[:, 1] - s.y0) * s.k
    def paint(s, tex, bg=1., shade=None):
        a = tap(tex, s.uv); a = a if shade is None else a * shade[:, None]; img = np.full((s.H, s.W, a.shape[-1]), bg, np.float32); img[s.rc] = a; return img

def tone(img, mask):
    g = cv2.cvtColor(np.clip(img, 0, 1).astype(np.float32), cv2.COLOR_RGB2LAB); L = g[..., 0] / 100; return np.clip(L * 255, 0, 255).astype(np.uint8), np.clip(g[..., 1] * 1.6 + 128, 0, 255).astype(np.uint8), np.clip(g[..., 2] * 1.4 + 128, 0, 255).astype(np.uint8)
def flow(a, b, ma, mb, coarse=2):
    """Dense match a -> b. Lightness first, then colour edges get a say."""
    H, W = a.shape[:2]; A, B = tone(a, ma), tone(b, mb); d = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM); d.setPatchSize(12); d.setPatchStride(4); d.setFinestScale(1); d.setGradientDescentIterations(24); d.setVariationalRefinementIterations(8); d.setVariationalRefinementAlpha(22); d.setVariationalRefinementGamma(12); d.setVariationalRefinementDelta(5)
    mix = lambda T: np.clip(.62 * T[0].astype(np.float32) + .24 * T[1] + .14 * T[2], 0, 255).astype(np.uint8); I, J = mix(A), mix(B); s = 1 / coarse; f = d.calc(cv2.resize(I, None, fx=s, fy=s, interpolation=cv2.INTER_AREA), cv2.resize(J, None, fx=s, fy=s, interpolation=cv2.INTER_AREA), None); f = cv2.resize(f, (W, H)) * coarse; f = cv2.medianBlur(f.astype(np.float32), 5); f = d.calc(I, J, f.astype(np.float32)); return f
def smooth(f, m, s):
    w = cv2.GaussianBlur(m.astype(np.float32), (0, 0), s); return np.stack([cv2.GaussianBlur(f[..., i] * m, (0, 0), s) / np.maximum(w, 1e-4) for i in range(f.shape[2])], -1)
def warp(img, f):
    H, W = f.shape[:2]; y, x = np.mgrid[0:H, 0:W].astype(np.float32); return cv2.remap(img, x + f[..., 0], y + f[..., 1], cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)

def grade(src, dst, w):
    """Colour matrix (with offset) that takes the model's colours to the photograph's."""
    A = np.c_[src, src ** 2, np.ones(len(src))]; W = np.sqrt(w)[:, None]; lam = 4e-3 * len(src); R = np.zeros((7, 7)); R[range(7), range(7)] = lam * np.r_[1, 1, 1, 6, 6, 6, 1]; I = np.zeros((7, 3)); I[:3] = np.eye(3); X = np.linalg.solve((A * W).T @ (A * W) + R, (A * W).T @ (dst * W) + R @ I); return lambda c: np.clip(np.concatenate([c, c ** 2, np.ones_like(c[..., :1])], -1) @ X, 0, 1)

def lab(c): return cv2.cvtColor(np.clip(c, 0, 1).astype(np.float32)[None], cv2.COLOR_RGB2LAB)[0]
def rgb(l): return np.clip(cv2.cvtColor(l.astype(np.float32)[None], cv2.COLOR_LAB2RGB)[0], 0, 1)
def recolour(base, C, w, high, first, K=16):
    """Every colour family of the model moves to the colour the same family has in the photograph.
    Families the camera never saw follow their closest relative."""
    L = lab(base); r = np.random.default_rng(1); pick = r.choice(len(L), min(len(L), 90000), replace=False); X = L[pick] * [.8, 1, 1]; cv2.setRNGSeed(3); _, _, ctr = cv2.kmeans(X.astype(np.float32), K, None, (3, 50, .2), 4, cv2.KMEANS_PP_CENTERS); P = lab(C); G = lab(first); out = np.empty_like(L)
    d = lambda a: ((a[:, None] * np.float32([.8, 1, 1]) - ctr[None]) ** 2).sum(-1); own = np.concatenate([d(L[a:a + 200000]).argmin(1) for a in range(0, len(L), 200000)]); info = []
    for k in range(K):
        a = own == k; s = a & (w > .6); n = int(s.sum()); mm = L[a].mean(0) if a.any() else np.zeros(3); top = float(high[a].mean()) if a.any() else 0
        if n > 1200: q = P[s]; mid = np.median(q, 0); t = np.abs(q - mid).sum(1); q = q[t <= np.quantile(t, .8)].mean(0); sc = np.clip((P[s].std(0) + 1) / (L[s].std(0) + 1), .35, 1.2); info.append([n, mm, q, sc, top, L[s].mean(0)])
        else: info.append([0, mm, None, None, top, None])
    good = [k for k in range(K) if info[k][0]]
    for k in range(K):
        if info[k][0]: continue
        q = min(good, key=lambda j: np.linalg.norm((info[j][1] - info[k][1]) * [.5, 1, 1]) + 45 * abs(info[j][4] - info[k][4])); e = info[k][1] - info[q][1]; far = np.linalg.norm(e[1:]); info[k][2:] = [info[q][2] + e * [.55, .25, .25], np.array([.8, .5, .5]), info[k][4], info[k][1]]; say('   family', k, info[k][1].round(), '->', info[k][2].round(), 'like', q)
    for a in range(0, len(L), 200000):
        z = L[a:a + 200000]; q = d(z); m = np.exp(-(q - q.min(1, keepdims=True)) / 90); m /= m.sum(1, keepdims=True); o = 0
        for k in range(K): o = o + m[:, k:k + 1] * (info[k][2] + (z - info[k][5]) * info[k][3])
        out[a:a + 200000] = o
    return rgb(out)
SHAPES = {'eyes': ['M-.94,.166 Q-.5,-.02 -.09,-.297 Q-.3,-.43 -.55,-.40 Q-.86,-.30 -.94,.166', '+', 'M.94,.166 Q.5,-.02 .09,-.297 Q.3,-.43 .55,-.40 Q.86,-.30 .94,.166'],
    'flame': ["M0,-.95 Q-.62,-.9 -.72,-.3 Q-.76,.1 -.55,.55 Q-.5,.3 -.34,.2 Q-.3,.65 .08,1 Q.02,.6 .26,.3 Q.42,.4 .46,.62 Q.72,.2 .7,-.28 Q.62,-.9 0,-.95", "M.02,-.8 Q-.3,-.76 -.32,-.42 Q-.3,-.12 -.02,.12 Q-.02,-.1 .14,-.22 Q.34,-.34 .3,-.56 Q.24,-.78 .02,-.8"]}
def shape(name, N=512):
    """Emblem drawn from curves: first outline filled, the next ones cut out."""
    im = np.zeros((N * 2, N * 2), np.uint8)
    if name == 'moon': cv2.circle(im, (N, N), int(.94 * N), 255, -1, cv2.LINE_AA); cv2.circle(im, (N, int(.62 * N)), int(.7 * N), 0, -1, cv2.LINE_AA); return cv2.resize(im, (N, N), interpolation=cv2.INTER_AREA).astype(np.float32) / 255
    add = True
    for j, d in enumerate(SHAPES[name]):
        if d == '+': add = True; continue
        num = [float(q) for q in re.findall(r'-?\d*\.?\d+', d)]; P = np.array(num).reshape(-1, 2); pts = [P[0]]; t = np.linspace(0, 1, 24)[1:, None]
        for a in range(1, len(P) - 1, 2): p0 = pts[-1]; pts.extend((1 - t) ** 2 * p0 + 2 * t * (1 - t) * P[a] + t * t * P[a + 1])
        q = np.array([[(x * .5 + .5) * 2 * N, (.5 - y * .5) * 2 * N] for x, y in pts]); cv2.fillPoly(im, [(q * 16).astype(np.int32)], 255 if add else 0, cv2.LINE_AA, 4); add = False
    return cv2.resize(im, (N, N), interpolation=cv2.INTER_AREA).astype(np.float32) / 255
def grain(q):
    """Soft random lumps, -1..1, one per unit: stands in for close-cropped hair."""
    c = np.floor(q); t = q - c; t = t * t * (3 - 2 * t); o = 0
    for k in range(8):
        e = np.array([k & 1, k >> 1 & 1, k >> 2 & 1]); h = np.sin((c + e) @ np.array([127.1, 311.7, 74.7])) * 43758.5453; o = o + (h - np.floor(h)) * np.where(e, t, 1 - t).prod(1)
    return (o - .5) * 2.4
def fix(ops, p, n, out, orm=None, raw=None, bumps=None):
    """Small repairs read off the pictures. Every rule has a box (model units), an optional facing and colour test.
    With "raw" the colour test looks at the model before the photograph went on: hair and skin are further apart there."""
    for o in ops:
        if 'decal' in o:
            g = o.get('dir', 1); M = shape(o['decal']); r = o['size']; side = np.where(p[:, 0] < 0, -1, 1) if o.get('mirror') else 1; a = (p[:, 0] * side - o['at'][0]) * g / r; b = (p[:, 1] - o['at'][1]) / r; ca, sa = np.cos(np.radians(o.get('turn', 0))), np.sin(np.radians(o.get('turn', 0))); u = (a * ca + b * sa) * .5 + .5; v = .5 - (b * ca - a * sa) * .5; k = tile(M, u * 512 - .5, v * 512 - .5) * (np.abs(u - .5) < .5) * (np.abs(v - .5) < .5) * step(.15, .4, n[:, 2] * g); s = k > .01
            if o.get('deep'): # only the nearest layer, not what shows behind it
                for h in (p[:, 0] < 0, p[:, 0] >= 0): k = np.where(h & (p[:, 2] < p[h & s, 2].max(initial=-9) - o['deep']), 0, k)
                s = k > .01
            c = np.float32(o['to']) / 255; c = c * (.72 + .28 * step(.4, 1, tile(cv2.GaussianBlur(M, (0, 0), 14), u[s] * 512 - .5, v[s] * 512 - .5)))[:, None] if o.get('edge') else c; out[s] = out[s] * (1 - k[s, None]) + c * k[s, None]
            if orm is not None: orm[s, 1] += (o.get('rough', .45) - orm[s, 1]) * k[s]; orm[s, 2] += (o.get('metal', 0) - orm[s, 2]) * k[s]
            say('   emblem', o['decal'], int(s.sum())); continue
        lo, hi = np.float32(o.get('box', [[-9] * 3, [9] * 3])); e = o.get('soft', .006); q = np.minimum((p - lo) / e, (hi - p) / e).min(1) + .5
        if o.get('mirror'): lo2, hi2 = lo.copy(), hi.copy(); lo2[0], hi2[0] = -hi[0], -lo[0]; q = np.maximum(q, np.minimum((p - lo2) / e, (hi2 - p) / e).min(1) + .5)
        k = np.clip(q, 0, 1); pa = p * np.float32([1, 1, 1]); pa[:, 0] = np.abs(p[:, 0]) if o.get('mirror') else p[:, 0]
        if 'above' in o: a = np.float32(o['above']); k = k * step(a[3] - .003, a[3] + .003, p @ a[:3])
        if 'ball' in o: b = np.float32(o['ball']); k = k * step(1.12, 1.03, np.linalg.norm((pa - b[:3]) / b[3:6], axis=1))
        if 'ring' in o: b = np.float32(o['ring']); k = k * (np.abs(np.hypot(p[:, 2] - b[2], p[:, 1] - b[1]) - b[3]) < b[4]) * (pa[:, 0] > b[0])
        q = k
        if 'face' in o: f = np.float32(o['face']); d = n @ f[:3] / np.linalg.norm(f[:3]); d = np.maximum(d, (n * [-1, 1, 1]) @ f[:3] / np.linalg.norm(f[:3])) if o.get('mirror') else d; k = k * step(f[3] - .12, f[3] + .12, d)
        L = lab(raw if o.get('raw') else out); C = np.hypot(L[:, 1], L[:, 2]); H = np.degrees(np.arctan2(L[:, 2], L[:, 1])) % 360
        if 'hue' in o: a, b = o['hue']; h = (H - a) % 360; k = k * ((h <= (b - a) % 360) & (C > o.get('chroma', [6])[0]))
        if 'chroma' in o: a = o['chroma']; k = k * (C > a[0]) * (C < (a[1] if len(a) > 1 else 999))
        if 'light' in o: k = k * (L[:, 0] > o['light'][0]) * (L[:, 0] < o['light'][1])
        s = k > .02
        if o.get('grow'): # specks between chosen texels join in
            from scipy.spatial import cKDTree
            t = cKDTree(p[s][::3]); dd, _ = t.query(p, distance_upper_bound=o['grow'], workers=2); k = np.maximum(k, (dd < o['grow']) * np.clip(q, 0, 1)); s = k > .02
        if not s.any(): say('   nothing to fix', o); continue
        if o.get('surface'): new = out[s] # only how it shines changes
        elif 'even' in o: new = evenly(p[s], n[s], L[s], o['even'], o.get('keep', .3), o.get('calm', 1)) # one skin tone: shadows the generator painted under the arms go
        elif 'to' in o: # new colour, folds kept
            t = lab(np.float32(o['to'])[None] / 255)[0]; z = L[s]; m = o.get('mid', z[:, 0].mean()); new = np.stack([lab(out[s])[:, 0] if o.get('tint') else t[0] + (z[:, 0] - m) * o.get('keep', .6), np.full(s.sum(), t[1]), np.full(s.sum(), t[2])], 1)
            if o.get('grain'): new[:, 0] += o['grain'][0] * grain(p[s] / o['grain'][1])
            if o.get('hold'): new[:, 1:] += (z[:, 1:] - z[:, 1:].mean(0)) * o['hold']
            new = rgb(new)
        else: # filled in from the skin around it
            from scipy.spatial import cKDTree
            r = o.get('reach', .05); a = ~s & (np.abs(p - (lo + hi) / 2) < (hi - lo) / 2 + r).all(1)
            if 'face' in o: a &= (n @ f[:3] / np.linalg.norm(f[:3])) > .2
            a = np.nonzero(a)[0][::7]; La = L[a]; a = a[np.linalg.norm(La - np.median(La, 0), axis=1) < o.get('like', 24)]; t = cKDTree(p[a]); dd, ii = t.query(p[s], k=60, workers=2); ww = 1 / (dd + .004) ** 2; new = (out[a][ii] * ww[..., None]).sum(1) / ww.sum(1)[:, None]
        out[s] = out[s] * (1 - k[s, None]) + new * k[s, None]
        if orm is not None and 'rough' in o: orm[s, 1] = orm[s, 1] * (1 - k[s]) + o['rough'] * k[s]
        if orm is not None and 'metal' in o: orm[s, 2] = orm[s, 2] * (1 - k[s]) + o['metal'] * k[s]
        if orm is not None and 'open' in o: orm[s, 0] += (1 - orm[s, 0]) * o['open'] * k[s] # shade that is only there while the arms hang
        if bumps is not None and 'bump' in o: # hair with strands pointing everywhere is laid down
            t = (bumps[s, :2] * 2 - 1) * (1 - k[s, None] * (1 - o['bump'])); bumps[s] = np.concatenate([t, np.sqrt(np.maximum(1 - (t * t).sum(1, keepdims=True), .01))], 1) * .5 + .5
        say('   fixed', int(s.sum()), 'texels', {a: b for a, b in o.items() if a in ('box', 'to')})
    return out
def smooth_shape(m, ops):
    """Small spikes the generator left on the shape are drawn in. Corners that share a place move together, so no seam opens."""
    v = m['v'].astype(np.float64); u, inv = np.unique(np.round(v, 5), axis=0, return_inverse=True); inv = inv.ravel(); f = inv[m['f']]; e = np.vstack([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]); e = e[e[:, 0] != e[:, 1]]; e = np.unique(np.vstack([e, e[:, ::-1]]), axis=0); d = np.maximum(np.bincount(e[:, 0], minlength=len(u)), 1)[:, None]
    for o in ops:
        lo, hi = np.float32(o['smooth']); k = np.clip(np.minimum((u - lo) / .008, (hi - u) / .008).min(1), 0, 1)[:, None]
        for _ in range(o.get('times', 6)):
            for a in (.55, -.5): u = u + k * a * (np.stack([np.bincount(e[:, 0], u[e[:, 1], j], minlength=len(u)) for j in range(3)], 1) / d - u)
        say('   smoothed', int((k > 0).sum()), 'corners')
    x = u[inv]; t = x[m['f']]; c = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]); n = np.stack([np.bincount(f.ravel(), np.repeat(c[:, j], 3), minlength=len(u)) for j in range(3)], 1); moved = np.linalg.norm(x - v, axis=1) > 1e-5
    q = m['n'].copy(); q[moved] = unit(n[inv][moved]); return x.astype(np.float32), q.astype(np.float32)
TONE = {}
def evenly(p, n, L, sigma, keep, calm):
    """Takes the slow changes out of a colour, on the surface of the body, and leaves pores, veins and folds."""
    from scipy.spatial import cKDTree
    a = np.random.default_rng(2).permutation(len(p))[:40000]; t = cKDTree(p[a]); low = np.empty((len(a), 3), np.float32)
    for q in range(0, len(a), 2000):
        d, j = t.query(p[a[q:q + 2000]], k=600, distance_upper_bound=sigma * 2.4, workers=2); g = j < len(a); j = np.where(g, j, 0); w = np.exp(-.5 * (np.where(g, d, 9) / sigma) ** 2) * np.maximum((n[a][j] * n[a[q:q + 2000]][:, None]).sum(-1), 0) + 1e-9 * g; low[q:q + 2000] = (L[a][j] * w[..., None]).sum(1) / w.sum(1)[:, None]
    front = n[a][:, 2] > .55; TONE['skin'] = aim = np.median(L[a][front], 0) if front.mean() > .1 else TONE['skin']; say('   skin tone', aim.round(1)); out = np.empty_like(L) # hidden skin takes the tone of the chest before it
    for q in range(0, len(p), 100000):
        d, j = t.query(p[q:q + 100000], k=10, workers=2); w = np.maximum((n[a][j] * n[q:q + 100000][:, None]).sum(-1), .02) / (d + .001) ** 2; l = (low[j] * w[..., None]).sum(1) / w.sum(1)[:, None]; out[q:q + 100000] = aim + (l - aim) * keep + (L[q:q + 100000] - l) * calm
    return rgb(out)
def match(m, photo, x0, y0, k, blur, dbg=None, it=2, face=None):
    """Photograph seen from the model's front view, plus how far to trust it."""
    H, W = photo.shape[:2]; F = Front(m, x0, y0, k, W, H); pm = subject(photo); sh = .80 + .16 * F.N[:, 1] + .14 * np.maximum(F.N[:, 2], 0) - .06 * np.abs(F.N[:, 0]); A = gam(lin(F.paint(m['albedo'])) ); A[F.rc] = gam(lin(A[F.rc]) * sh[:, None]); f = np.zeros((H, W, 2), np.float32)
    P = np.where(pm[..., None], photo, 1.)
    f = flow(A, P, F.mask, pm); g = smooth(f, F.mask, blur)
    Q = warp(P, g); r = Q - A
    if it > 1: # grade the model view first, match again: colours now agree
        w = F.mask & warp(pm.astype(np.float32), g).astype(bool); G = grade(A[w], Q[w], np.ones(w.sum())); A2 = np.where(F.mask[..., None], G(A), 1.).astype(np.float32); f = flow(A2, P, F.mask, pm); g = smooth(f, F.mask, blur * .7); Q = warp(P, g); r = Q - A2; A = A2
    fit = np.exp(-(cv2.GaussianBlur(np.abs(r).mean(2), (0, 0), 4) / .17) ** 2)
    ok = fit * ndimage.binary_erosion(warp(pm.astype(np.float32), g) > .98, iterations=3); bend = np.linalg.norm(np.stack(np.gradient(g, axis=(0, 1)), -1).reshape(H, W, -1), axis=-1); ok = ok * np.exp(-(bend / .55) ** 2)
    if face: gy, gx = np.mgrid[0:H, 0:W].astype(np.float32); X = (gx + .5 - W / 2) / k + x0; Y = y0 - (gy + .5 - H / 2) / k; ok = np.maximum(ok, step(1.08, .86, np.hypot((X - face[0]) / face[2], (Y - face[1]) / face[3])) * ndimage.binary_erosion(warp(pm.astype(np.float32), g) > .98, iterations=3))
    if dbg: png(np.concatenate([A, P, np.where(F.mask[..., None], Q, 1.), np.repeat((ok * F.mask)[..., None], 3, 2), np.repeat(np.clip(np.linalg.norm(g, axis=-1, keepdims=True) / 40, 0, 1), 3, 2)], 1)).resize((W * 5 * 2 // 3, H * 2 // 3)).save(dbg, quality=88)
    return F, P, g, ok.astype(np.float32)

def lay(m, F, P, g, ok, tex, texmap, sheen):
    """Photograph colour for every texel seen from the front, with its weight."""
    p, n, vis = texmap; H, W = P.shape[:2]; x, y = F.at(p); xi, yi = np.clip(x.round().astype(int), 0, W - 1), np.clip(y.round().astype(int), 0, H - 1); inside = (x > 1) & (y > 1) & (x < W - 2) & (y < H - 2); far = cv2.dilate(np.where(F.mask, F.dep, -1e9).astype(np.float32), np.ones((3, 3))); seen = inside & (p[:, 2] > cv2.erode(np.where(F.mask, F.dep, 1e9).astype(np.float32), np.ones((3, 3)))[yi, xi] - .006)
    fx, fy, tr = (tile(q, x, y) for q in (g[..., 0], g[..., 1], ok))
    c = np.stack([tile(P[..., i], x + fx, y + fy) for i in range(3)], -1); w = seen * step(.30, .62, n[:, 2]) * tr; return np.clip(c, 0, 1), w.astype(np.float32)
def tile(img, x, y, n=30000):
    out = np.empty(len(x), np.float32)
    for a in range(0, len(x), n): out[a:a + n] = cv2.remap(img.astype(np.float32), x[a:a + n][None].astype(np.float32), y[a:a + n][None].astype(np.float32), cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)[0]
    return out

def texels(m, T):
    tri = np.full((T, T), -1, np.int32); bar = np.zeros((T, T, 3), np.float32); uv = m['uv']; raster(uv[:, 0] * T, uv[:, 1] * T, np.zeros(len(uv), np.float32), m['f'].astype(np.int32), T, T, tri, bar, np.full((T, T), -1, np.float32)); r, c = np.nonzero(tri >= 0); t = tri[r, c]; b = bar[r, c][..., None]; f = m['f']; return (r, c), (m['v'][f[t]] * b).sum(1), unit((m['n'][f[t]] * b).sum(1))

def dress(i, src, photos, fit=None):
    z = np.load(f'{src}/{i}.npz'); m = {k: z[k] for k in ('v', 'f', 'uv', 'n')}; name = i.split('_')[0]; ops = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fixes.json'))).get(name, []); bend = [o for o in ops if 'smooth' in o]; ops = [o for o in ops if 'smooth' not in o]
    if bend or 'v0' in z: # always from the first shape, so a second run changes nothing
        m['v'], m['n'] = (z['v0'], z['n0']) if 'v0' in z else (m['v'], m['n']); first = {'v0': m['v'], 'n0': m['n']}; new = smooth_shape(m, bend) if bend else (m['v'], m['n']) # the photograph still goes on by the first shape
        np.savez_compressed(f'{src}/{i}.npz', **{**{k: z[k] for k in z.files}, **first, 'v': new[0], 'n': new[1]})
    for k in ('albedo', 'normal', 'orm'): m[k] = load(f'{src}/{i}_{k}.png')
    T = m['albedo'].shape[0]; rc, p, n = texels(m, T); base = tap(m['albedo'], np.stack([(rc[1] + .5) / T, (rc[0] + .5) / T], 1)); v = m['v']; say(i, len(p), 'texels')
    full = load(f'{photos}/full/{name}.webp'); pm = subject(full); r = np.nonzero(pm.any(1))[0]; c = np.nonzero(pm.any(0))[0]; k = (r[-1] - r[0]) / (v[:, 1].max() - v[:, 1].min()); cx = (c[0] + c[-1]) / 2; x0 = (v[:, 0].max() + v[:, 0].min()) / 2 - (cx - full.shape[1] / 2) / k; y0 = v[:, 1].max() + (r[0] - full.shape[0] / 2) / k
    F, P, g, ok = match(m, full, x0, y0, k, 9, f'{src}/{i}_full.jpg'); C, w = lay(m, F, P, g, ok, None, (p, n, None), None); say('  full length laid on,', f'{(w > .5).mean() * 100:.0f}% of the skin')
    s = (w > .75); G = grade(base[s], C[s], np.ones(s.sum())); graded = G(base); say('  colour error', f'{np.abs(base[s] - C[s]).mean():.3f} -> {np.abs(graded[s] - C[s]).mean():.3f}')
    head = load(f'{photos}/head/{name}.webp'); hm = subject(head); Y = v[:, 1].max(); neck = (fit or {}).get('neck', Y - .165)
    # the portrait: find its scale and place by sliding the model's own head over it
    best = (-1,)
    hh = np.nonzero(hm.any(1))[0][0]; top = Y
    for hs in np.linspace(.50, .98, 25):
        kk = head.shape[0] * hs / (Y - neck); S = 256 / head.shape[0]; h = int((Y - neck) * kk * S); W = int(min(.26 * kk * S, 250)) // 2 * 2
        if h < 40 or h >= 256: continue
        f2 = Front({**m, 'albedo': m['albedo']}, x0 * 0 + (v[v[:, 1] > neck][:, 0].mean()), (Y + neck) / 2, kk * S, W, h); a = f2.paint(gam(lin(G(m['albedo'])))); a = cv2.GaussianBlur(a, (0, 0), 1); im = cv2.resize(np.where(hm[..., None], head, 1.).astype(np.float32), (256, 256), interpolation=cv2.INTER_AREA)
        if W >= 256: continue
        q = sum(cv2.matchTemplate(im[..., j].astype(np.float32), a[..., j].astype(np.float32), cv2.TM_CCOEFF_NORMED) for j in range(3)) / 3; _, sc, _, (X0, Y0) = cv2.minMaxLoc(q)
        if sc > best[0]: best = (sc, kk, (X0 + W / 2) / S, (Y0 + h / 2) / S, f2.x0)
    sc, kk, ux, uy, fx0 = best; say('  portrait scale', f'{kk:.0f} px, match {sc:.2f}'); m2 = {**m, 'albedo': G(m['albedo']).astype(np.float32)}
    hx, hy = fx0 - (ux - head.shape[1] / 2) / kk, (Y + neck) / 2 + (uy - head.shape[0] / 2) / kk; tie = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'faces.json'))).get(name); face = None; soft = 11
    if isinstance(tie, dict): d = tie['tie'][0][1] - tie['tie'][1][1]; face = (tie['tie'][0][0], tie['tie'][0][1] - .28 * d, tie.get('wide', .62) * d, tie.get('tall', .98) * d); soft = tie.get('blur', 40); tie = tie['tie']
    if tie: (mx, ma), (_, mb), (qx, qa), (_, qb) = tie; kk = (qb - qa) / (ma - mb); hx, hy = mx - (qx - head.shape[1] / 2) / kk, ma + (qa - head.shape[0] / 2) / kk; say('  portrait tied at two points,', f'{kk:.0f} px')
    F2, P2, g2, ok2 = match(m2, head, hx, hy, kk, soft, f'{src}/{i}_head.jpg', face=face); C2, w2 = lay(m2, F2, P2, g2, ok2, None, (p, n, None), None); w2 = w2 * step(neck - .01, neck + .03, p[:, 1])
    if w2.sum() > 100: D = grade(C2[w2 > .5], np.where((w > .3)[:, None], C, graded)[w2 > .5], np.ones((w2 > .5).sum())); C2 = .5 * C2 + .5 * D(C2)
    # large soft shading of the studio lamps goes, folds and fine detail stay
    even = lambda F, P, g, C, sig: evened(m2, F, P, g, C, p, sig)
    C = even(F, P, g, C, .035 * k); C2 = even(F2, P2, g2, C2, .035 * kk); w = np.where(m['orm'][rc][:, 1] < .22, w * .35, w); w2 = np.where((m['orm'][rc][:, 1] < .22) & ~(np.hypot((p[:, 0] - face[0]) / face[2], (p[:, 1] - face[1]) / face[3]) < 1 if face else False), w2 * .35, w2) # shiny things keep their own colour, but not the eyes
    ow = np.maximum(w, w2); best2 = np.where((w2 > w)[:, None], C2, C); high = step(neck - .02, neck + .02, p[:, 1]); graded = recolour(base, best2, ow, high, graded); say('  families', f'{np.abs(graded[ow > .6] - best2[ow > .6]).mean():.3f}'); out = graded * (1 - w[:, None]) + C * w[:, None]; out = out * (1 - w2[:, None]) + C2 * w2[:, None]
    o3 = m['orm'][rc].copy(); b3 = m['normal'][rc].copy(); out = fix(ops, p, n, np.clip(out, 0, 1).astype(np.float32), o3, base, b3); l = lin(out); y1 = l @ np.array([.2126, .7152, .0722]); out = gam(l * np.where(y1 > .6, (.6 + .22 * (1 - np.exp(-(y1 - .6) / .22))) / np.maximum(y1, 1e-5), 1)[:, None])
    from cpu3d import pull_push
    for k, q in (('orm', o3), ('normal', b3)):
        if ops and np.abs(q - m[k][rc]).max() > 0: im = np.zeros((T, T, 3), np.float32); im[rc] = q; mk = np.zeros((T, T), bool); mk[rc] = True; m[k] = pull_push(im, mk); png(m[k]).save(f'{src}/{i}_{k}2.png')
    img = np.zeros((T, T, 3), np.float32); img[rc] = out; mk = np.zeros((T, T), bool); mk[rc] = True; m['albedo'] = pull_push(img, mk); png(m['albedo']).save(f'{src}/{i}_photo.png'); from cpu3d import sheet; sheet(m, f'{src}/{i}_look.jpg'); say(i, 'photo done')
def evened(m, F, P, g, C, p, sig):
    A = F.paint(m['albedo']); L = lambda c: lin(c) @ np.array([.2126, .7152, .0722]); a = L(A); b = L(np.clip(warp(P, g), 0, 1)); w = cv2.GaussianBlur(F.mask.astype(np.float32), (0, 0), sig) + 1e-4; q = (cv2.GaussianBlur((a * F.mask).astype(np.float32), (0, 0), sig) / w + .004) / (cv2.GaussianBlur((b * F.mask).astype(np.float32), (0, 0), sig) / w + .004); q = np.clip(q, .7, 1.45) ** .75; x, y = F.at(p); r = tile(q, x, y); hi = tile(a, x, y) * 1.9 + .06; l = lin(C) * r[:, None]; y1 = l @ np.array([.2126, .7152, .0722]); k = np.where(y1 > hi, (hi + (y1 - hi) * .25) / np.maximum(y1, 1e-5), 1); return gam(l * k[:, None])

if __name__ == '__main__':
    src, photos = sys.argv[1:3]; ids = sys.argv[3].split(',') if len(sys.argv) > 3 else [os.path.basename(p)[:-4] for p in sorted(glob.glob(f'{src}/*.npz'))]
    for i in ids: dress(i, src, photos)
    say('PHOTO_OK', len(ids))
