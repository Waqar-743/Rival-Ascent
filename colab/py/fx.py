"""Pictures for the special moves, made from simulated fire and lit three-dimensional smoke.
python3 fx.py <out dir> [names]  -> fx.png  (red = cover, green = light on it, blue = heat) + fx.json (where everything is)"""
import sys, os, json, math, time
import numpy as np, cv2
from scipy import fft, ndimage
out = sys.argv[1]; os.makedirs(out, exist_ok=True); only = sys.argv[2].split(',') if len(sys.argv) > 2 else None; T0 = time.time()
def say(*a): print(f'[{time.time() - T0:6.1f}s]', *a, flush=True)
def ss(a, b, x): t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)
def spectrum(shape, seed, power, lo=1., hi=1e9, stretch=None):
    """Seamless noise with a chosen spectrum, zero mean, unit deviation."""
    r = np.random.default_rng(seed); w = fft.rfftn(r.normal(size=shape).astype(np.float32), workers=2); f = [np.fft.fftfreq(n) * n for n in shape[:-1]] + [np.arange(shape[-1] // 2 + 1)]; k = np.sqrt(sum((q * s) ** 2 for q, s in zip(np.meshgrid(*f, indexing='ij'), stretch or [1] * len(shape)))); g = np.where(k > 0, np.maximum(k, 1e-6) ** -power, 0) * np.exp(-(k / hi) ** 4) * (1 - np.exp(-(k / lo) ** 4)); q = fft.irfftn(w * g, s=shape, workers=2); return ((q - q.mean()) / q.std()).astype(np.float32)

# ------------------------------------------------------------------ lit clouds
B3 = spectrum((96, 96, 96), 5, 1.2, 2.2, 6.); F3 = spectrum((96, 96, 96), 6, 1.9, 1.5, 30.)
def look(vol, q): return ndimage.map_coordinates(vol, (q * 96) % 96, order=1, mode='grid-wrap', prefilter=False)
def cloud(N, Nz, field, sigma, k=1., sun=(.55, -.35), amb=.26):
    """field(p) -> density, heat on a grid with x right, y up, z to the eye. Light falls from the upper left, a little from the front."""
    y, x = np.mgrid[0:N, 0:N].astype(np.float32); x, y = (x + .5) / N * 2 - 1, 1 - (y + .5) / N * 2; z = np.linspace(1, -1, Nz, dtype=np.float32); P = np.stack([np.broadcast_to(x, (Nz, N, N)), np.broadcast_to(y, (Nz, N, N)), np.broadcast_to(z[:, None, None], (Nz, N, N))]); D, H = field(P); dz = 2 / Nz; dy = 2 / N
    A = np.zeros_like(D); a = np.zeros((Nz, N), np.float32); M = np.float32([[1, 0, sun[0]], [0, 1, -sun[1] * Nz / N]])
    for i in range(1, N): a = cv2.warpAffine(a + D[:, i - 1] * dy, M, (N, Nz)); A[:, i] = a
    sky = ndimage.uniform_filter(D, (max(3, Nz // 8), N // 9, N // 9)); L = np.exp(-A * sigma * .34 * k) * .92 + amb * np.exp(-sky * 1.1) + .07
    t = np.ones((N, N), np.float32); c = np.zeros((N, N), np.float32); h = c.copy()
    for i in range(Nz): e = 1 - np.exp(-D[i] * sigma * dz); c += t * e * L[i]; h += t * e * H[i]; t *= 1 - e
    al = 1 - t; return np.stack([al, np.clip(c / np.maximum(al, 1e-3), 0, 1), np.clip(h, 0, 1)], -1)
def billow(q): return np.abs(look(B3, q)) + .5 * np.abs(look(B3, q * 2.03 + .37)) + .25 * np.abs(look(B3, q * 4.1 + .71))
def ball(t, seed, heat=0, flat=False, rough=.40, r0=.15, r1=.60, grow=3.2):
    R = r0 + (r1 - r0) * (1 - (1 - t) ** grow); o = np.float32([.13, .57, .31])[:, None, None, None] * (seed + 1)
    def f(p):
        if flat: s = np.float32([1 / (.98 * R), 1 / (.92 * R + .06), 1 / (.72 * R)])[:, None, None, None]; g = p - np.float32([0, -.88, 0])[:, None, None, None]; q = g * s
        else: q = (p - np.float32([0, .10 * t * t, 0])[:, None, None, None]) / R
        r = np.sqrt((q * q).sum(0)); live = r < 1.75; b = np.zeros_like(r); e = np.zeros_like(r); u = q[:, live] * (.21 if not flat else .19) * (1 + .15 * t) + o[:, 0, 0] - np.float32([0, .10 * t, 0])[:, None]; b[live] = billow(u); e[live] = look(F3, u * 1.7 + .2)
        s = 1 + rough * (b - .95) - r; soft = .05 + .30 * t; d = np.clip(s / soft, 0, 1); cut = -1.6 + 3.4 * max(0, t - .18) / .82; d = d * ss(cut - .45, cut + .45, e - .5 * (r - .6))
        if flat: d = d * ss(-.92, -.84, p[1])
        d = d * ss(1., .80, np.abs(p[0])) * ss(1., .82, p[1]) * (1 if flat else ss(-1., -.82, p[1]))
        w = np.clip(heat * (1.62 - 2.7 * t) + .34 * (1 - r) - .62 * (b - .7) * min(1, .25 + 2.2 * t), 0, 1) if heat else np.zeros_like(r); return d.astype(np.float32), w.astype(np.float32)
    return f
def blast(N=256, n=16): return [cloud(N, 96, ball((i + .7) / n, 3, 1.), 26 * (1 - .55 * i / n), .8) for i in range(n)]
def puff(N=128, n=16, seed=8): return [cloud(N, 72, ball((i + .8) / n, seed, rough=.44, r0=.18, r1=.66), 9.5 * (1 - .72 * i / n), 1.0) for i in range(n)]
def dust(N=128, n=16, seed=4): return [cloud(N, 72, ball((i + .8) / n, seed, flat=True, rough=.48, r0=.22, r1=.80, grow=2.6), 9. * (1 - .72 * i / n), 1.0) for i in range(n)]

# ------------------------------------------------------------------ flowing fire
class Flow:
    """Two-dimensional incompressible flow in a box that wraps round. Rows grow downwards."""
    def __init__(s, H, W, up): s.u = np.zeros((H, W), np.float32); s.v = np.full((H, W), -up, np.float32); s.Y, s.X = np.mgrid[0:H, 0:W].astype(np.float32); s.ky = (np.fft.fftfreq(H) * 2 * np.pi)[:, None].astype(np.float32); s.kx = (np.arange(W // 2 + 1) / W * 2 * np.pi)[None].astype(np.float32); s.k2 = s.kx ** 2 + s.ky ** 2; s.k2[0, 0] = 1
    def carry(s, f):
        m = lambda q, k: cv2.remap(q, s.X - k * s.u, s.Y - k * s.v, cv2.INTER_LINEAR, borderMode=cv2.BORDER_WRAP); a = m(f, 1); b = m(a, -1); k = np.ones((3, 3), np.uint8); return np.clip(a + .5 * (f - b), cv2.erode(a, k), cv2.dilate(a, k))
    def step(s): s.u, s.v = s.carry(s.u), s.carry(s.v)
    def curl(s, k):
        w = ndimage.sobel(s.v, 1) / 8 - ndimage.sobel(s.u, 0) / 8; g = cv2.GaussianBlur(np.abs(w), (0, 0), 1.); gx, gy = ndimage.sobel(g, 1) / 8, ndimage.sobel(g, 0) / 8; n = np.sqrt(gx * gx + gy * gy) + 1e-3; s.u += k * gy / n * w; s.v -= k * gx / n * w
    def project(s, div): U, V, D = (fft.rfft2(q, workers=2) for q in (s.u, s.v, div)); P = (1j * (s.kx * U + s.ky * V) - D) / -s.k2; P[0, 0] = 0; s.u, s.v = (fft.irfft2(q, s=s.u.shape, workers=2).astype(np.float32) for q in (U - 1j * s.kx * P, V - 1j * s.ky * P))
def flame(seed, H=512, W=256, warm=170, n=16, every=3, width=58, up=1.1):
    g = Flow(H, W, up); T = np.zeros((H, W), np.float32); r = np.random.default_rng(seed); ph = r.random(8) * 6.28; base = H - 58; N3 = spectrum((64, 128, 256), seed + 40, 1.0, 3, 24, (1, 2, 1)); G = spectrum((64, H // 4, W // 4), seed + 60, 1.2, 1.5, 6); sponge = np.clip(1 - np.minimum(np.arange(H), np.arange(H)[::-1]) / 34., 0, 1)[:, None] ** 2 * .3; side = np.clip(1 - np.minimum(np.arange(W), np.arange(W)[::-1]) / 26., 0, 1)[None] ** 2 * .2; frames = []
    for i in range(warm + (n + 6) * every):
        x = g.X - W / 2 - 9 * math.sin(i * .11 + ph[0]) - 5 * math.sin(i * .27 + ph[1]); wd = width * (.85 + .2 * math.sin(i * .19 + ph[2])); nz = np.zeros((H, W), np.float32); nz[base - 40:base + 24] = N3[(i // 2) % 64, :64]; src = np.exp(-(np.abs(x) / wd) ** 3) * np.exp(-((g.Y - base) / 10) ** 2) * np.clip(.72 + .5 * nz, 0, 1.25); T = np.maximum(T, src); g.step(); T = g.carry(T); T = np.clip(T - .0040 - .0105 * T * T, 0, 1.3); T = .86 * T + .14 * cv2.GaussianBlur(T, (0, 0), 1.3, borderType=cv2.BORDER_REPLICATE)
        gust = cv2.resize(G[(i // 3) % 64], (W, H), interpolation=cv2.INTER_CUBIC); g.v -= .26 * T; g.u += .10 * gust * np.clip(T * 3, 0, 1); g.curl(.10); g.v += (-up - g.v) * np.maximum(sponge, side); g.u *= 1 - np.maximum(sponge, side); T *= 1 - sponge * 2; g.project(.05 * src)
        if i >= warm and (i - warm) % every == 0: frames.append(T.copy())
    for k in range(6): a = (k + 1) / 7; frames[k] = frames[k] * a + frames[n + k] * (1 - a)
    say('   flame', seed, 'tip at', int(np.nonzero(np.mean(frames, 0).max(1) > .12)[0][0]), 'fastest', float(-g.v.min())); return frames[:n]
def flames():
    """Three sheets of fire behind each other look like a body of fire."""
    A, B, C = flame(1), flame(2, width=46), flame(3, width=50); o = []; H, W = A[0].shape; low = np.clip((H - 46 - np.arange(H)) / 16., 0, 1)[:, None]
    for i in range(16): f = [ss(.07, .80, cv2.GaussianBlur(np.roll(q, s, 1), (0, 0), 1.2)) for q, s in ((A[i], 0), (B[(i + 5) % 16][:, ::-1], 16), (C[(i + 11) % 16], -18))]; h = 1 - (1 - .82 * f[0]) * (1 - .55 * f[1]) * (1 - .55 * f[2]); h = h * low; o.append(np.stack([np.clip(h * 1.25, 0, 1), np.full_like(h, .5), h], -1)[:H - 40][-(H - 40):])
    return o

# ------------------------------------------------------------------ water, light, cracks
def splash(seed=4, N=128, n=16, q=4):
    r = np.random.default_rng(seed); J = 58; ja = r.normal(0, .42, J); js = r.uniform(.45, 1, J) * (.72 + .28 * np.cos(ja)); depth = r.uniform(.55, 1, J); m = 120; k = np.repeat(np.arange(J), m); f = 1 - .82 * r.random(J * m) ** .75; late = r.uniform(0, .20, J * m) ** 1.; a = ja[k] + r.normal(0, .035, J * m); sp = js[k] * f; size = np.clip(r.gamma(1.6, .55, J * m), .25, 3.2) * (1.25 - .55 * f) * depth[k]; vx, vy = np.sin(a) * sp * 2.5, np.cos(a) * sp * 5.0; x0 = r.normal(0, .07, J * m); S = N * q; o = []
    for i in range(n):
        t = (i + .8) / n * .98 - late; ok = t > 0; x = x0 + vx * t; y = -.86 + vy * t - 3.9 * t * t; ok &= y > -.88; im = np.zeros((S, S), np.float32); X = lambda q0: (q0 * .5 + .5) * S; Y = lambda q0: (.5 - q0 * .5) * S; bx, by = x - vx * .022, y - (vy - 7.4 * t) * .022
        for j in np.nonzero(ok)[0]: cv2.line(im, (int(X(bx[j]) * 16), int(Y(by[j]) * 16)), (int(X(x[j]) * 16), int(Y(y[j]) * 16)), 1., max(1, int(round(size[j] * q * .72))), cv2.LINE_AA, 4)
        thick = cv2.GaussianBlur(im, (0, 0), q * 1.1); mist = cv2.GaussianBlur(im, (0, 0), q * 5.) * .55; h = cv2.GaussianBlur(np.maximum(im * .6, thick), (0, 0), q * .5); gx, gy = ndimage.sobel(h, 1), ndimage.sobel(h, 0); li = np.clip(.60 - .42 * gx - .55 * gy, 0, 1); foam = np.clip(thick * 1.7 - .25, 0, 1); c = np.clip(np.maximum(im * .85, thick * .9) + mist * .5, 0, 1); w = np.minimum(1, (n - i) / 5.); down = lambda z: cv2.resize(z, (N, N), interpolation=cv2.INTER_AREA); C = down(c); o.append(np.stack([C * w, np.clip(down(li * c) / np.maximum(C, 1e-3), 0, 1), np.clip(down(foam * c) / np.maximum(C, 1e-3), 0, 1)], -1))
    return o
def bolt(seed, H=256, W=64):
    r = np.random.default_rng(seed); im = np.zeros((H * 2, W * 2), np.float32)
    def path(p, q, rough, w, v, depth=0):
        pts = [np.array(p, float), np.array(q, float)]
        for k in range(7): pts = [z for a, b in zip(pts, pts[1:]) for z in (a, (a + b) / 2 + r.normal(size=2) * rough * np.array([1, .35]) * .55 ** k)] + [pts[-1]]
        for a, b in zip(pts, pts[1:]): cv2.line(im, (int(a[0] * 16), int(a[1] * 16)), (int(b[0] * 16), int(b[1] * 16)), v, w, cv2.LINE_AA, 4)
        if depth < 2:
            for _ in range(4 - depth): i = r.integers(10, len(pts) - 20); a = pts[i]; path(a, a + np.array([r.normal() * W * .55, r.uniform(.1, .28) * H * 2]), rough * .5, 1, v * .55, depth + 1)
    path((W, 2), (W, H * 2 - 2), 27, 3, 1.); core = cv2.GaussianBlur(im, (0, 0), .9); glow = cv2.GaussianBlur(im, (0, 0), 5) * 1.6 + cv2.GaussianBlur(im, (0, 0), 14) * 1.7; d = lambda z: cv2.resize(z, (W, H), interpolation=cv2.INTER_AREA); q = d(np.clip(core + glow * .5, 0, 1)); e = np.minimum(1, np.minimum(np.arange(W), np.arange(W)[::-1]) / 9.)[None]; return np.stack([q * e, np.ones_like(q), np.clip(d(core) * 1.5, 0, 1) * e], -1)
def grid(N, M=None): M = M or N; y, x = np.mgrid[0:N, 0:M].astype(np.float32); return (x + .5) / M * 2 - 1, (y + .5) / N * 2 - 1
def simple(kind, N, M=None):
    x, y = grid(N, M); r = np.hypot(x, y); a = np.arctan2(y, x); one = np.ones_like(r); q = np.random.default_rng(3); S = lambda *c: np.clip(np.stack(c, -1), 0, 1)
    if kind == 'dot': g = np.clip(1 - r, 0, 1); return S(g ** 1.8, one, g ** 5)
    if kind == 'spark': g = np.exp(-(y / .11) ** 2) * np.clip(1 - np.abs(x), 0, 1) ** .7 * np.clip(.3 + .7 * (x + 1) / 2, 0, 1); return S(g, one, np.exp(-(y / .055) ** 2) * np.clip(1 - np.abs(x), 0, 1) ** .5)
    if kind == 'flash':
        s = 0
        for _ in range(70): w = np.cos(a - q.uniform(0, 6.283)); s = s + np.clip((w - 1) * q.uniform(200, 1500) + 1, 0, 1) * np.clip(1 - r / q.uniform(.35, 1), 0, 1) ** 1.6 * q.uniform(.3, 1)
        n = spectrum((N, N), 8, 1.4, 2, 40); g = np.exp(-(r / (.24 + .02 * n)) ** 2) + s * .55 + .22 * np.exp(-(r / .5) ** 2) * (1 + .3 * n); g = g * np.clip((1 - r) * 5, 0, 1); return S(g, one, np.exp(-(r / .19) ** 2) + s * .5)
    if kind == 'ring': n = spectrum((N, N), 9, 1.3, 3, 40); w = .045 * np.exp(.35 * n); g = np.exp(-(np.maximum(r - .83, 0) / .03) ** 2 - (np.minimum(r - .83, 0) / w) ** 2) * (.7 + .25 * n) + .30 * np.exp(-((r - .70) / .13) ** 2) * (.7 + .4 * n); return S(g * np.clip((1 - r) * 12, 0, 1), .7 + .2 * n, g * 1.1 - .3)
    if kind == 'crack':
        im = np.zeros((N * 2, N * 2), np.float32)
        def run(p, d0, w, L, depth):
            d = d0
            for s in range(L):
                d += q.normal() * .34 - .30 * (d - d0); e = p + np.array([math.cos(d), math.sin(d)]) * N * .030 * q.uniform(.6, 1.4); cv2.line(im, tuple(int(v * 16) for v in p), tuple(int(v * 16) for v in e), 1., max(1, int(round(w))), cv2.LINE_AA, 4); p = e; w *= .945
                if depth < 2 and q.random() < .20 and s > 1: run(p.copy(), d0 + q.choice([-1, 1]) * q.uniform(.45, 1.0), w * .6, int((L - s) * q.uniform(.4, .8)), depth + 1)
        for k in range(11): run(np.array([N, N], float) + q.normal(size=2) * 6, k / 11 * 6.283 + q.normal() * .16, q.uniform(6, 13), int(q.integers(20, 33)), 0)
        d2 = lambda z: cv2.resize(z, (N, N), interpolation=cv2.INTER_AREA); core = d2(cv2.GaussianBlur(im, (0, 0), 1.)); soft = d2(cv2.GaussianBlur(im, (0, 0), 9)); wide = d2(cv2.GaussianBlur(im, (0, 0), 26)); n = spectrum((N, N), 12, 1.2, 3, 60); f = np.clip((1 - r) * 4, 0, 1); lip = np.clip(ndimage.sobel(cv2.GaussianBlur(core, (0, 0), .8), 0) + ndimage.sobel(cv2.GaussianBlur(core, (0, 0), .8), 1), -1, 1); return S((core * 1.1 + soft * .55 * (.8 + .25 * n)) * f, .10 + .30 * np.clip(-lip, 0, 1), (core * 1.15 + soft * .4 + wide * .5) * f)
    if kind == 'wisp': n = spectrum((N, N), 21, 1.25, 1.5, 60, (1, 5.)); m = spectrum((N, N), 22, 1.5, 1.5, 12, (1, 3.)); e = np.clip(1 - np.abs(y) * (1.05 + .22 * m), 0, 1); g = e ** 1.5 * np.clip(.62 + .34 * n, 0, 1.3); return S(g, .75 + .2 * n, np.exp(-(y / .30) ** 2) * np.clip(.6 + .3 * n, 0, 1))
    if kind == 'stream':
        h = spectrum((N, N), 31, 1.7, 1.5, 40, (1, 3.2)); gx, gy = ndimage.sobel(h, 1, mode='wrap') / 8, ndimage.sobel(h, 0, mode='wrap') / 8; k = 1 / np.sqrt(1 + (gx * 9) ** 2 + (gy * 9) ** 2); sp = np.clip((-gy * 9 * .62 - gx * 9 * .3 + .72) * k, 0, 1) ** 14; m = spectrum((N, N), 33, 1.4, 2, 20, (1, 4.)); e = np.clip(1 - np.abs(y) * (1.0 + .16 * m), 0, 1); rim = np.exp(-((np.abs(y) * (1.0 + .16 * m) - .84) / .09) ** 2) * np.clip(.5 + .5 * m, 0, 1); body = ss(0, .22, e); return S(body * (.62 + .10 * h) + sp * .5 * body + rim * .6, .42 + .16 * h + sp, sp * .9 + rim * .8 + np.clip(m - 1.1, 0, 1) * .6 * body)
    if kind == 'moon':
        n = spectrum((N, N), 41, 1.8, 2, 60); z = np.sqrt(np.clip(1 - (r / .94) ** 2, 0, 1)); al = .80 - .22 * ss(.1, 1.1, spectrum((N, N), 42, 2.2, 1.2, 9)) + .05 * n; hgt = np.zeros_like(r)
        for _ in range(150): c = q.uniform(-.9, .9, 2); rad = .012 + .09 * q.random() ** 4; d = np.hypot(x - c[0], y - c[1]) / rad; hgt += (np.where(d < 1, d * d - 1, 0) + .5 * np.exp(-((d - 1) / .22) ** 2)) * rad * 1.5
        gx, gy = ndimage.sobel(hgt + n * .004, 1) * N / 16, ndimage.sobel(hgt + n * .004, 0) * N / 16; L = np.array([.95, -.20, -.06]); L /= np.linalg.norm(L); nx, ny = x / .94 - gx * .10, y / .94 - gy * .10; li = np.clip((nx * L[0] + ny * L[1] + z * L[2]) / np.sqrt(nx ** 2 + ny ** 2 + z ** 2 + 1e-6), 0, 1); m = ss(.945, .925, r); hal = np.exp(-np.clip(r - .93, 0, 1) / .025) * ss(-.3, .8, x * L[0] + y * L[1]) * .0; v = li ** .75 * al; return S(m * ss(.0, .10, li) + hal, v * 1.12, v * m)
    if kind == 'petal': Y = (y + 1) / 2; w = .62 * np.sin(np.pi * np.clip(Y, 0, 1) ** .62) * (1 - .10 * Y); notch = .16 * np.exp(-(x / .16) ** 2); m = ss(1.04, .96, np.abs(x) / np.maximum(w, 1e-3)) * ss(.985, .955, Y + notch * 1.0) * ss(.015, .05, Y); v = np.abs(np.sin(x / np.maximum(w, .05) * 7)) ** 6; return S(m, .62 + .34 * (1 - Y) * .3 + .22 * Y - .13 * v * (1 - Y * .5) - .10 * np.exp(-(x / .03) ** 2), .75 * np.exp(-(Y / .30) ** 2) * m)
    if kind == 'leaf': Y = (y + 1) / 2; w = .40 * np.sin(np.pi * np.clip(Y, 0, 1) ** .8); m = ss(1.05, .95, np.abs(x) / np.maximum(w, 1e-3)) * ss(.01, .05, Y) * ss(.99, .95, Y); v = np.exp(-(np.abs(((Y * 9 + np.abs(x) * 6) % 1) - .5) / .10) ** 2); return S(m, .60 + .16 * np.sign(x) * .5 - .18 * v * .6 + .22 * np.exp(-(x / .035) ** 2), 0 * x)
    if kind == 'rock': h = spectrum((N, N), 51, 1.7, 1.5, 80); wx, wy = (spectrum((N, N), 53 + i, 1.8, 2, 30) * .035 for i in range(2)); pt = q.random((13, 2)); d = np.sort(np.stack([np.hypot((x / 2 + .5 + wx - a0 + .5) % 1 - .5, (y / 2 + .5 + wy - b0 + .5) % 1 - .5) for a0, b0 in pt]), 0); c = d[1] - d[0]; h = h - 1.2 * np.exp(-(c / .014) ** 2); gx, gy = ndimage.sobel(h, 1, mode='wrap') / 8, ndimage.sobel(h, 0, mode='wrap') / 8; return S(one, .60 - 1.3 * gx - 1.7 * gy + .07 * h, np.exp(-(c / .010) ** 2))
    if kind == 'ice':
        p = q.random((26, 2)); d = np.sort(np.stack([np.hypot((x / 2 + .5 - a0 + .5) % 1 - .5, (y / 2 + .5 - b0 + .5) % 1 - .5) for a0, b0 in p]), 0); e = d[1] - d[0]; n = spectrum((N, N), 61, 1.6, 2, 50); c = .8 * np.exp(-(e / .005) ** 2) + .22 * np.exp(-(e / .045) ** 2); bub = np.clip(spectrum((N, N), 62, .4, 20, 60) - 2.1, 0, 1); return S(one, .52 + .13 * n + .55 * c + .5 * bub, c * .9 + .10 * np.clip(n, 0, 1) + bub)
    if kind == 'glint': g = np.exp(-(r / .10) ** 2) + np.exp(-np.abs(y) / .012) * np.clip(1 - np.abs(x), 0, 1) ** 3 * .9 + np.exp(-np.abs(x) / .012) * np.clip(1 - np.abs(y), 0, 1) ** 3 * .9 + .25 * np.exp(-(r / .30) ** 2) * np.clip((1 - r) * 4, 0, 1); return S(g, one, g * 1.1 - .1)
    if kind == 'drop': z = np.sqrt(np.clip(1 - (r / .86) ** 2, 0, 1)); m = ss(.90, .80, r); hi = np.exp(-(np.hypot(x + .32, y + .36) / .16) ** 2); lo = np.exp(-(np.hypot(x - .26, y - .42) / .30) ** 2); return S(m * (.38 + .5 * (1 - z) ** 1.3 + hi), .42 + .5 * lo + hi, (hi + .5 * lo) * m)
    if kind == 'flake': s = np.zeros_like(r)
    if kind == 'flake':
        for k in range(6):
            c, d = math.cos(k * np.pi / 3), math.sin(k * np.pi / 3); u, v = x * c + y * d, -x * d + y * c; s = np.maximum(s, np.exp(-(v / .035) ** 2) * (u > 0) * (u < .9))
            for b in (.35, .6, .8):
                for g in (1, -1): uu, vv = (u - b) * .5 + v * g * .866, -(u - b) * .866 * g + v * .5; s = np.maximum(s, np.exp(-(vv / .03) ** 2) * (uu > 0) * (uu < .30 * (1.1 - b)))
        return S(s, one, s)

S = 2048; sheet = np.zeros((S, S, 3), np.float32); where = {}; cur = [0, 0, 0]
def put(name, make, w, h):
    """Rows of equal cells, filled from the left. A thin empty edge keeps neighbours apart."""
    frames = make() if not only or name in only else []; n = len(frames) or COUNT[name]; x, y, tall = cur
    if x + w > S or (x and tall != h): x, y = 0, y + tall
    where[name] = [x, y, w, h, n]
    for i in range(n):
        if x + w > S: x, y = 0, y + h
        if frames: sheet[y:y + h, x:x + w] = cv2.resize(frames[i].astype(np.float32), (w, h), interpolation=cv2.INTER_AREA)
        x += w
    cur[:] = [x, y, h]; say(name)
    if not frames and last and name in last[1]:
        a, b, w0, h0, _ = last[1][name]; c, d = where[name][:2]
        if (w0, h0) == (w, h):
            for i in range(n): u, v = a + i * w, c + i * w; sheet[d + h * (v // S):d + h * (v // S) + h, v % S:v % S + w] = last[0][b + h * (u // S):b + h * (u // S) + h, u % S:u % S + w]
last = (np.asarray(cv2.imread(f'{out}/fx.png')[..., ::-1], np.float32) / 255, json.load(open(f'{out}/fx.json'))['cells']) if only and os.path.exists(f'{out}/fx.png') else None
COUNT = dict(flame=16, blast=16, puff=16, dust=16, splash=16, bolt=16)
put('flame', flames, 128, 256); put('blast', blast, 256, 256); put('puff', puff, 128, 128); put('dust', lambda: dust(256), 256, 128); put('splash', splash, 128, 128); put('bolt', lambda: [bolt(s) for s in range(16)], 64, 256)
for k, w, h in (('flash', 256, 256), ('ring', 256, 256), ('crack', 256, 256), ('wisp', 256, 256), ('stream', 256, 256), ('moon', 256, 256), ('rock', 256, 256), ('ice', 256, 256), ('petal', 128, 128), ('leaf', 128, 128), ('dot', 128, 128), ('glint', 128, 128), ('spark', 128, 128), ('drop', 128, 128), ('flake', 128, 128)): COUNT[k] = 1; put(k, lambda: [simple(k, max(w, h))], w, h)
say('used rows', cur[1] + cur[2]); cv2.imwrite(f'{out}/fx.png', (np.clip(sheet[..., ::-1], 0, 1) * 255 + .5).astype(np.uint8)); json.dump(dict(size=S, rows=cur[1] + cur[2], cells=where), open(f'{out}/fx.json', 'w')); print('FX_OK')
# a picture for people: how it looks over grey
def show(c, tint=(1, .45, .12)): al, li, he = (c[..., i:i + 1] for i in range(3)); ex = np.array([.9, 2.1, 4.4]); return np.clip(np.full((*c.shape[:2], 3), .32) * (1 - al) + al * li * .75 * (he < .02) + al * (he >= .02) * li * .16 + 1.7 * np.clip(he, 0, 1) ** ex, 0, 1)
v = show(sheet[:cur[1] + cur[2]]); cv2.imwrite(f'{out}/look.jpg', (v[..., ::-1] * 255).astype(np.uint8), [cv2.IMWRITE_JPEG_QUALITY, 90])
