"""TRELLIS.2 latents -> game-ready mesh on an ordinary processor. No CUDA extensions needed; a graphics card speeds up the decoder.
python cpu3d.py decode <latent_dir> <raw_dir> [--ids ember_42,nova_42]
python cpu3d.py bake   <raw_dir> <out_dir>    [--ids ...] [--faces 24000] [--tex 2048] [--grid 512]"""
import os, sys, json, time, glob, gc, argparse
import numpy as np, torch, numba as nb
import torch.nn.functional as F
from PIL import Image
CK = os.environ.get('T2_WEIGHTS', '/content/weights/t2') + '/ckpts'
DEV = 'cuda' if torch.cuda.is_available() else 'cpu'
_t0 = time.time()
def say(*a): print(f'[{time.time() - _t0:7.1f}s]', *a, flush=True)

# ---------------------------------------------------------------- the two decoder networks
@nb.njit(parallel=True, cache=True)
def child_table(pi, oc, n):
    t = np.full((n, 8), -1, np.int32)
    for i in nb.prange(len(pi)): t[pi[i], oc[i]] = i
    return t

@nb.njit(parallel=True, cache=True)
def child_map(pi, oc, tab, pn):
    """27 neighbours of every child voxel, read from the neighbours of its parent. Offsets run x, y, z from -1 to 1."""
    out = np.empty((len(pi), 27), np.int32)
    for i in nb.prange(len(pi)):
        p = pi[i]; s = oc[i]; k = 0
        for dx in (-1, 0, 1):
            x = (s & 1) + dx
            for dy in (-1, 0, 1):
                y = (s >> 1 & 1) + dy
                for dz in (-1, 0, 1):
                    z = (s >> 2 & 1) + dz
                    q = pn[p, ((x >> 1) + 1) * 9 + ((y >> 1) + 1) * 3 + (z >> 1) + 1]
                    out[i, k] = -1 if q < 0 else tab[q, (x & 1) | (y & 1) << 1 | (z & 1) << 2]
                    k += 1
    return out

def root_map(c, res):
    g = np.full((res + 2,) * 3, -1, np.int32); g[c[:, 0] + 1, c[:, 1] + 1, c[:, 2] + 1] = np.arange(len(c))
    return np.stack([g[c[:, 0] + 1 + x, c[:, 1] + 1 + y, c[:, 2] + 1 + z] for x in (-1, 0, 1) for y in (-1, 0, 1) for z in (-1, 0, 1)], 1)

def conv(x, nbr, K, b):
    """Sparse 3x3x3 convolution: one matrix product per direction, only over the voxels that have a neighbour there."""
    nbr = torch.from_numpy(nbr).to(DEV); out = b[None].repeat(len(nbr), 1)
    for k in range(27):
        q = nbr[:, k]; m = torch.nonzero(q >= 0)[:, 0]
        if len(m) == len(nbr): out.addmm_(x.index_select(0, q), K[k])
        elif len(m): out.index_add_(0, m, x.index_select(0, q[m]) @ K[k])
    return out

class Net:
    def __init__(s, name):
        from safetensors.torch import load_file
        j = glob.glob(f'{CK}/{name}*.json')[0]; s.cfg = json.load(open(j))['args']; s.sd = load_file(j[:-5] + '.safetensors')
        s.ch, s.nb = s.cfg['model_channels'], s.cfg['num_blocks']
    def w(s, k): b = s.sd.get(k + '.bias'); return s.sd[k + '.weight'].float().to(DEV), None if b is None else b.float().to(DEV)
    def k3(s, k): w, b = s.w(k); return w.reshape(w.shape[0], 27, w.shape[-1]).permute(1, 2, 0).contiguous(), b
    def next(s, p, x, nbr, step):
        K, b = s.k3(p + '.conv'); n = s.w(p + '.norm'); a, c = s.w(p + '.mlp.0'), s.w(p + '.mlp.2'); out = torch.empty_like(x)
        for i in range(0, len(x), step):
            h = F.layer_norm(conv(x, nbr[i:i + step], K, b), x.shape[1:], *n, 1e-6); out[i:i + step] = F.linear(F.silu(F.linear(h, *a), inplace=True), *c).add_(x[i:i + step])
        return out
    def up(s, p, x, nbr, sub, C, last, step):
        if sub is None: sub = (F.linear(x, *s.w(p + '.to_subdiv')) > 0).cpu().numpy()
        pi, oc = (a.astype(np.int32) for a in np.nonzero(sub)); first = np.r_[0, np.cumsum(sub.sum(1))]; n = s.w(p + '.norm1'); xn = torch.empty_like(x)
        for i in range(0, len(x), 200_000): xn[i:i + 200_000] = F.silu(F.layer_norm(x[i:i + 200_000], x.shape[1:], *n, 1e-6), inplace=True)
        K, b = s.k3(p + '.conv1'); h = torch.empty(len(pi), C, device=DEV); PI, OC = torch.from_numpy(pi).long().to(DEV), torch.from_numpy(oc).long().to(DEV)
        for i in range(0, len(x), step):
            e = min(i + step, len(x)); a, z = int(first[i]), int(first[e]); o = conv(xn, nbr[i:e], K, b).view(-1, C); h[a:z] = o.index_select(0, (PI[a:z] - i) * 8 + OC[a:z])
        del xn, K
        for i in range(0, len(h), 400_000): h[i:i + 400_000] = F.silu(F.layer_norm(h[i:i + 400_000], (C,), eps=1e-6), inplace=True)
        tab = child_table(pi, oc, len(x)); K, b = s.k3(p + '.conv2'); flat = x.reshape(len(x) * 8, -1); r = C // flat.shape[1]; o7 = s.w('output_layer') if last else None
        out = torch.empty(len(pi), o7[0].shape[0] if last else C, device=DEV); step = max(8192, 6_000_000 // C)
        for i in range(0, len(pi), step):
            o = conv(h, child_map(pi[i:i + step], oc[i:i + step], tab, nbr), K, b); o += flat.index_select(0, PI[i:i + step] * 8 + OC[i:i + step]).repeat_interleave(r, 1)
            out[i:i + step] = F.linear(F.layer_norm(o, (C,)), *o7) if last else o
        return out, sub, pi, oc, tab
    @torch.no_grad()
    def run(s, z, c, res, guide=None):
        h = F.linear(z.float().to(DEV), *s.w('from_latent')); nbr = root_map(c, res); subs = []
        for i, C in enumerate(s.ch[:-1]):
            t = time.time(); step = max(256, 3_000_000 // C)
            for j in range(s.nb[i]): h = s.next(f'blocks.{i}.{j}', h, nbr, step)
            last = i == len(s.ch) - 2; n = len(h); h, sub, pi, oc, tab = s.up(f'blocks.{i}.{s.nb[i]}', h, nbr, None if guide is None else guide[i], s.ch[i + 1], last, max(256, step // 4)); subs.append(sub)
            c = c[pi] * 2 + np.stack([oc & 1, oc >> 1 & 1, oc >> 2 & 1], 1); say(f'  level {i}: {n} -> {len(pi)} voxels, {time.time() - t:.0f}s')
            if not last: nbr = child_map(pi, oc, tab, nbr)
        return h.cpu(), c, subs, (pi, oc, tab, nbr)

def mesh(h, c, res, maps):
    """Flexible dual grid -> triangles (y up, facing +z)."""
    h = h.numpy(); sig = 1 / (1 + np.exp(-h[:, :3])); v = ((c + 2 * sig - .5) / res - .5).astype(np.float32); cut = h[:, 3:6] > 0; w = np.logaddexp(0, h[:, 6]); fs = []; pi, oc, tab, pn = maps
    for s in range(0, len(c), 1_000_000):
        m = child_map(pi[s:s + 1_000_000], oc[s:s + 1_000_000], tab, pn)
        for a, k in enumerate(((13, 14, 17, 16), (13, 22, 23, 14), (13, 16, 25, 22))):
            q = m[cut[s:s + 1_000_000, a]][:, k]; q = q[(q >= 0).all(1)]; d = w[q[:, 0]] * w[q[:, 2]] > w[q[:, 1]] * w[q[:, 3]]
            fs += [q[d][:, [0, 1, 2]], q[d][:, [0, 2, 3]], q[~d][:, [0, 1, 3]], q[~d][:, [3, 1, 2]]]
    return np.stack([v[:, 0], v[:, 2], -v[:, 1]], 1), np.concatenate(fs).astype(np.int32)

def decode(lat, out):
    d = torch.load(lat); res = int(d['res']); c = d['shape']['coords'].numpy().astype(np.int32)[:, 1:]; say(os.path.basename(lat), len(c), 'tokens at', res)
    h, co, subs, maps = Net('shape_dec').run(d['shape']['feats'], c, res // 16); v, f = mesh(h, co, res, maps); del h, maps; gc.collect(); say('  surface', len(v), 'verts', len(f), 'faces')
    t = d['tex']['coords'].numpy().astype(np.int32)[:, 1:]; assert (t == c).all()
    a = Net('tex_dec').run(d['tex']['feats'], c, res // 16, subs)[0]; a = ((a * .5 + .5).clamp(0, 1) * 255 + .5).byte().numpy()
    np.savez(out, v=v, f=f, coords=co.astype(np.int16), attrs=a, res=res); say('  saved', f'{os.path.getsize(out) / 1e6:.0f} MB')

# ---------------------------------------------------------------- geometry
@nb.njit(fastmath=True, cache=True)
def closest(px, py, pz, v, i, j, k):
    """Squared distance and barycentric coordinates of the nearest point on a triangle."""
    ax, ay, az = v[i, 0], v[i, 1], v[i, 2]; bx, by, bz = v[j, 0] - ax, v[j, 1] - ay, v[j, 2] - az; cx, cy, cz = v[k, 0] - ax, v[k, 1] - ay, v[k, 2] - az; x, y, z = px - ax, py - ay, pz - az
    d1 = bx * x + by * y + bz * z; d2 = cx * x + cy * y + cz * z; bb = bx * bx + by * by + bz * bz; bc = bx * cx + by * cy + bz * cz; cc = cx * cx + cy * cy + cz * cz
    d3, d4, d5, d6 = d1 - bb, d2 - bc, d1 - bc, d2 - cc
    if d1 <= 0 and d2 <= 0: s, t = 0., 0.
    elif d3 >= 0 and d4 <= d3: s, t = 1., 0.
    elif d6 >= 0 and d5 <= d6: s, t = 0., 1.
    else:
        vc, vb, va = d1 * d4 - d3 * d2, d5 * d2 - d1 * d6, d3 * d6 - d5 * d4
        if vc <= 0 and d1 >= 0 and d3 <= 0: s, t = d1 / (d1 - d3), 0.
        elif vb <= 0 and d2 >= 0 and d6 <= 0: s, t = 0., d2 / (d2 - d6)
        elif va <= 0 and d4 >= d3 and d5 >= d6: t = (d4 - d3) / ((d4 - d3) + (d5 - d6)); s = 1 - t
        else: q = 1 / (va + vb + vc); s, t = vb * q, vc * q
    x -= s * bx + t * cx; y -= s * by + t * cy; z -= s * bz + t * cz
    return x * x + y * y + z * z, s, t

@nb.njit(parallel=True, fastmath=True, cache=True)
def splat(g, f, n, R, d2, own):
    """Distance to the surface and the nearest triangle, on every grid node closer than R cells."""
    S = 32
    for s in nb.prange(S):
        x0, x1 = s * n // S, (s + 1) * n // S - 1
        for t in range(len(f)):
            i, j, k = f[t, 0], f[t, 1], f[t, 2]; a0 = max(int(np.ceil(min(g[i, 0], g[j, 0], g[k, 0]) - R)), x0); a1 = min(int(np.floor(max(g[i, 0], g[j, 0], g[k, 0]) + R)), x1)
            if a0 > a1: continue
            b0 = max(int(np.ceil(min(g[i, 1], g[j, 1], g[k, 1]) - R)), 0); b1 = min(int(np.floor(max(g[i, 1], g[j, 1], g[k, 1]) + R)), n - 1)
            c0 = max(int(np.ceil(min(g[i, 2], g[j, 2], g[k, 2]) - R)), 0); c1 = min(int(np.floor(max(g[i, 2], g[j, 2], g[k, 2]) + R)), n - 1)
            for x in range(a0, a1 + 1):
                for y in range(b0, b1 + 1):
                    for z in range(c0, c1 + 1):
                        q = closest(x, y, z, g, i, j, k)[0]
                        if q < d2[x, y, z]: d2[x, y, z] = q; own[x, y, z] = t

@nb.njit(parallel=True, fastmath=True, cache=True)
def nearest(p, g, f, own):
    """Nearest surface point for each p (grid units): triangle, barycentrics, distance."""
    m = len(p); T = np.full(m, -1, np.int32); B = np.zeros((m, 3), np.float32); D = np.full(m, 1e9, np.float32); n = own.shape[0]
    for q in nb.prange(m):
        x, y, z = int(p[q, 0]), int(p[q, 1]), int(p[q, 2]); r = 0
        while r < 9 and T[q] < 0:
            last = -1
            for a in range(max(x - r, 0), min(x + r + 2, n)):
                for b in range(max(y - r, 0), min(y + r + 2, n)):
                    for c in range(max(z - r, 0), min(z + r + 2, n)):
                        t = own[a, b, c]
                        if t < 0 or t == last: continue
                        last = t; d, u, w = closest(p[q, 0], p[q, 1], p[q, 2], g, f[t, 0], f[t, 1], f[t, 2])
                        if d < D[q]: D[q] = d; T[q] = t; B[q, 0] = 1 - u - w; B[q, 1] = u; B[q, 2] = w
            r += 1
        D[q] = np.sqrt(D[q])
    return T, B, D

def unit(a): return a / np.maximum(np.linalg.norm(a, axis=-1, keepdims=True), 1e-20)
def face_normals(v, f): return np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
def normals(v, f):
    g = face_normals(v, f).astype(np.float64); n = np.stack([sum(np.bincount(f[:, j], g[:, a], len(v)) for j in range(3)) for a in range(3)], 1); return unit(n).astype(np.float32)
def edges(f, n):
    from scipy.sparse import coo_matrix
    i = np.r_[f[:, 0], f[:, 1], f[:, 2]]; j = np.r_[f[:, 1], f[:, 2], f[:, 0]]; return coo_matrix((np.ones(len(i), np.float32), (i, j)), (n, n)).tocsr()
def relax(v, f, it=2, a=.5, b=-.53):
    """Taubin smoothing: takes the voxel steps out, keeps the volume."""
    A = edges(f, len(v)); A = A + A.T; deg = np.asarray(A.sum(1)); v = v.astype(np.float32)
    for _ in range(it):
        for k in (a, b): v = v + (A @ v / np.maximum(deg, 1) - v) * k
    return v.astype(np.float32)

@nb.njit(cache=True)
def grow(S, free, steps):
    """Lets the outside creep back into narrow gaps, a limited number of cells deep."""
    n = S.shape[0]; D = ((1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1)); q = []
    for x in range(1, n - 1):
        for y in range(1, n - 1):
            for z in range(1, n - 1):
                if free[x, y, z] and not S[x, y, z] and (S[x + 1, y, z] or S[x - 1, y, z] or S[x, y + 1, z] or S[x, y - 1, z] or S[x, y, z + 1] or S[x, y, z - 1]): q.append((x, y, z))
    for p in q: S[p] = True
    for _ in range(steps):
        r = []
        for x, y, z in q:
            for a, b, c in D:
                i, j, k = x + a, y + b, z + c
                if 0 <= i < n and 0 <= j < n and 0 <= k < n and free[i, j, k] and not S[i, j, k]: S[i, j, k] = True; r.append((i, j, k))
        q = r
        if not len(q): break
    return S
def exterior(phi, b, shut=1, k=4, steps=None):
    """Free space reached from outside when every hole narrower than about (2 shut + 1) k cells is plugged."""
    from scipy import ndimage
    n = phi.shape[0]; free = phi > b; m = -(-n // k); W = np.zeros((m * k,) * 3, bool); W[:n, :n, :n] = ~free; W = W.reshape(m, k, m, k, m, k).any((1, 3, 5)); W = np.pad(W, 2)
    if shut: W = ndimage.binary_dilation(W, iterations=shut)
    lab = ndimage.label(~W)[0]; O = (lab == lab[0, 0, 0])[2:-2, 2:-2, 2:-2]; S = O.repeat(k, 0).repeat(k, 1).repeat(k, 2)[:n, :n, :n] & free
    return grow(S, free, steps if steps is not None else (shut + 1) * k + 6)

class Surface:
    """Raw decoder output plus a distance grid around it."""
    def __init__(s, path, grid=512, R=2.3):
        z = np.load(path); s.v, s.f, s.coords, s.attrs, s.res = z['v'], z['f'], z['coords'], z['attrs'], int(z['res']); s.n = grid + 1; s.h = 1.04 / grid; s.o = -.52; s.g = ((s.v - s.o) / s.h).astype(np.float32)
        d2 = np.full((s.n,) * 3, 81, np.float32); s.own = np.full((s.n,) * 3, -1, np.int32); splat(s.g, s.f, s.n, R, d2, s.own); s.phi = np.sqrt(d2, out=d2); say('  distance grid', grid)
    def near(s, p): return nearest(((p - s.o) / s.h).astype(np.float32), s.g, s.f, s.own)
    def skin(s, b=.75, shut=1):
        """One closed outer sheet: outside found by flood fill, then surface nets on that side only, pulled back onto the raw surface."""
        n, grid, phi = s.n, s.n - 1, s.phi; S = s.S = exterior(phi, b, shut)
        while S.mean() > .99 and shut < 5: shut += 1; S = s.S = exterior(phi, b, shut); say('  the outside had leaked in, plugging wider holes', shut)
        val = np.where(S, phi, np.minimum(phi, b * .999) * (phi <= b))
        c = np.zeros((grid,) * 3, np.int8)
        for x in (0, 1):
            for y in (0, 1):
                for z in (0, 1): c += S[x:x + grid, y:y + grid, z:z + grid]
        cell = np.stack(np.nonzero((c > 0) & (c < 8)), 1); del c; flat = lambda q: (q[:, 0].astype(np.int64) * grid + q[:, 1]) * grid + q[:, 2]; key = flat(cell); acc = np.zeros((len(cell), 3), np.float32); num = np.zeros((len(cell), 1), np.float32)
        K = np.array([[a & 1, a >> 1 & 1, a >> 2 & 1] for a in range(8)]); V = np.stack([val[tuple((cell + k).T)] for k in K], 1)
        for a in range(8):
            for q in (1, 2, 4):
                if a & q: continue
                va, vb = V[:, a], V[:, a | q]; x = (va > b) != (vb > b); t = np.clip((b - va) / np.where(x, vb - va, 1), 0, 1)[:, None]; acc += x[:, None] * (K[a] + (K[a | q] - K[a]) * t); num += x[:, None]
        v = ((cell + acc / np.maximum(num, 1)) * s.h + s.o).astype(np.float32); fs = []
        for ax in range(3):
            e = np.eye(3, dtype=np.int64); u, w = e[(ax + 1) % 3], e[(ax + 2) % 3]; cut = lambda i: tuple(slice(i, i + grid) if q == ax else slice(None) for q in range(3))
            p = np.stack(np.nonzero(S[cut(0)] != S[cut(1)]), 1); p = p[(p[:, (ax + 1) % 3] > 0) & (p[:, (ax + 2) % 3] > 0)]; inside = ~S[tuple(p.T)]
            q = np.stack([np.searchsorted(key, flat(p - a)) for a in (u + w, w, 0 * u, u)], 1); fs.append(np.where(inside[:, None], q, q[:, ::-1]))
        q = np.concatenate(fs); d = np.linalg.norm(v[q[:, 0]] - v[q[:, 2]], axis=1) <= np.linalg.norm(v[q[:, 1]] - v[q[:, 3]], axis=1); A = np.where(d[:, None], q, np.roll(q, -1, 1)); f = np.concatenate([A[:, [0, 1, 2]], A[:, [0, 2, 3]]]).astype(np.int32)
        T, B, D = s.near(v); p = (s.v[s.f[T]] * B[..., None]).sum(1); v = np.where((D < 2.5)[:, None], p, v).astype(np.float32); say('  skin', len(v), 'verts', len(f), 'faces, outside', f'{S.mean() * 100:.1f}%'); return relax(v, f, 2), f
    def colours(s, p):
        """Colour, metal, roughness, alpha at any point: weighted mean of the voxels around it."""
        if not hasattr(s, 'tab'): s.tab = hash_build(s.coords.astype(np.int64), s.res)
        return trilinear(np.stack([p[:, 0], -p[:, 2], p[:, 1]], 1).astype(np.float32), *s.tab, s.attrs, s.res)

@nb.njit(cache=True)
def hash_build(c, res):
    size = 1
    while size < len(c) * 2: size *= 2
    K = np.full(size, -1, np.int64); V = np.zeros(size, np.int32); m = size - 1
    for i in range(len(c)):
        k = (c[i, 0] * res + c[i, 1]) * res + c[i, 2]; h = (k * 0x9E3779B1 >> 7) & m
        while K[h] >= 0: h = (h + 1) & m
        K[h] = k; V[h] = i
    return K, V

@nb.njit(parallel=True, fastmath=True, cache=True)
def trilinear(p, K, V, attrs, res):
    out = np.zeros((len(p), attrs.shape[1]), np.float32); m = len(K) - 1; A = attrs.shape[1]
    for q in nb.prange(len(p)):
        x, y, z = (p[q, 0] + .5) * res - .5, (p[q, 1] + .5) * res - .5, (p[q, 2] + .5) * res - .5; X, Y, Z = int(np.floor(x)), int(np.floor(y)), int(np.floor(z)); tot = 0.
        for r in range(4):
            for a in range(X - r, X + 2 + r):
                for b in range(Y - r, Y + 2 + r):
                    for c in range(Z - r, Z + 2 + r):
                        if a < 0 or b < 0 or c < 0 or a >= res or b >= res or c >= res: continue
                        k = (np.int64(a) * res + b) * res + c; h = (k * 0x9E3779B1 >> 7) & m
                        while K[h] >= 0 and K[h] != k: h = (h + 1) & m
                        if K[h] < 0: continue
                        w = max(1 - abs(x - a), 0) * max(1 - abs(y - b), 0) * max(1 - abs(z - c), 0) if r == 0 else 1 / (.01 + (x - a) ** 2 + (y - b) ** 2 + (z - c) ** 2)
                        tot += w
                        for e in range(A): out[q, e] += w * attrs[V[h], e]
            if tot > .02: break
        if tot > 0:
            for e in range(A): out[q, e] /= tot * 255
    return out

def parts(v, f, area=4e-5):
    """Drops tiny floating crumbs."""
    from scipy.sparse.csgraph import connected_components
    lab = connected_components(edges(f, len(v)), directed=False)[1][f[:, 0]]; a = np.bincount(lab, np.linalg.norm(face_normals(v, f), axis=1) / 2); return compact(v, f[a[lab] > area])
def swell(v, neck, k, back=False):
    """Blows the head up (or back down) so that it gets more faces and more of the picture than its size asks for."""
    if k == 1: return v
    c = np.array([0, neck, 0], np.float32); y = v[:, 1].astype(np.float64)
    def gain(y): t = np.clip((y - neck + .02) / .05, 0, 1); return 1 + (k - 1) * (t * t * (3 - 2 * t))
    if not back: return (c + (v - c) * gain(y)[:, None]).astype(np.float32)
    lo, hi = np.minimum(y, neck) - .06, np.maximum(y, neck)
    for _ in range(30): m = (lo + hi) / 2; up = neck + (m - neck) * gain(m) < y; lo = np.where(up, m, lo); hi = np.where(up, hi, m)
    return (c + (v - c) / gain((lo + hi) / 2)[:, None]).astype(np.float32)
def compact(v, f):
    u, i = np.unique(f, return_inverse=True); return v[u], i.reshape(-1, 3).astype(np.int32)

def simplify(v, f, faces):
    import meshoptimizer as mo
    if len(f) > faces * 6:
        out = np.zeros(f.size, np.uint32); n = mo.simplify(out, f.ravel().astype(np.uint32), v.astype(np.float32), target_index_count=faces * 18, target_error=1e-2); v, f = compact(v, out[:n].reshape(-1, 3).astype(np.int32)); say('  first pass', len(f), 'faces')
    try:
        import pymeshlab as ml
        m = ml.MeshSet(); m.add_mesh(ml.Mesh(v.astype(np.float64), f)); m.meshing_decimation_quadric_edge_collapse(targetfacenum=int(faces), qualitythr=.4, preservenormal=True, preservetopology=True, optimalplacement=True, planarquadric=True, planarweight=.002); q = m.current_mesh(); v, f = q.vertex_matrix().astype(np.float32), q.face_matrix().astype(np.int32)
    except ImportError:
        import fast_simplification as fs
        v, f = fs.simplify(v, f, target_count=int(faces), agg=3)
    v, f = compact(v, f); say('  low', len(v), 'verts', len(f), 'faces'); return v.astype(np.float32), f

def thicken(v, f, V, F_, tmin):
    """Hat brims and armour plates are sheets with a lining: pushes both faces apart so the light mesh never shows its inside."""
    import trimesh
    from scipy.spatial import cKDTree
    from trimesh.ray.ray_pyembree import RayMeshIntersector
    n, N = normals(v, f), normals(V, F_); ii = cKDTree(V).query(v, k=32, workers=2)[1]; ok = (N[ii] * n[:, None]).sum(-1) > .35; j = ii[np.arange(len(v)), ok.argmax(1)]; good = ok.any(1); p, d = V[j], -N[j]; R = RayMeshIntersector(trimesh.Trimesh(V, F_, process=False)); t = np.full(len(v), 9., np.float32); q, r, _ = R.intersects_location(p + d * 4e-4, d, multiple_hits=False)
    if len(q): t[r] = np.linalg.norm(q - p[r], axis=1)
    t[~good] = 9; g = np.clip((tmin - t) / 2, 0, tmin / 2).astype(np.float32); A = edges(f, len(v)); A = A + A.T; deg = np.asarray(A.sum(1)).ravel()
    for _ in range(2): g = np.maximum(g * .7, (A @ g) / np.maximum(deg, 1))
    say('  thin sheets:', int((g > 2e-4).sum()), 'verts moved, up to', f'{g.max():.4f}'); return (v + n * g[:, None]).astype(np.float32)
def plump(V, F_, tmin):
    """The same for cloth, done while the mesh still has every detail, so hems stay straight when it is made light.
    Both faces of a coat are often in the same place or have even changed sides: the distance is signed."""
    from scipy.spatial import cKDTree
    N = normals(V, F_); A = edges(F_, len(V)); A = A + A.T; deg = np.maximum(np.asarray(A.sum(1)), 1); S = N.copy()
    for _ in range(3): S = unit(A @ S / deg)
    S = S.astype(np.float32); j = cKDTree(V).query(V, k=64, workers=-1, distance_upper_bound=tmin * 1.3)[1]; hit = j < len(V); j = np.where(hit, j, 0); g = np.zeros(len(V), np.float32)
    for a in range(0, len(V), 40000):
        q = slice(a, a + 40000); d = V[q, None] - V[j[q]]; h = (d * S[q, None]).sum(-1); side = np.sqrt(np.maximum((d * d).sum(-1) - h * h, 0)); ok = hit[q] & ((S[j[q]] * S[q, None]).sum(-1) < -.6) & (side < tmin * .45) & (np.abs(h) < tmin); t = np.where(ok, h, 9).min(1); g[q] = np.clip((tmin - t) / 2, 0, tmin * .8)
    for _ in range(10): g = np.maximum(g * .9, (A @ g[:, None] / deg)[:, 0]).astype(np.float32)
    for _ in range(4): g = (g + (A @ g[:, None] / deg)[:, 0]).astype(np.float32) / 2
    out = V + S * g[:, None]; say('  cloth sheets:', int((g > 2e-4).sum()), 'verts moved, up to', f'{g.max():.4f}'); return relax(out.astype(np.float32), F_, 2)

def unwrap(v, f, tex=2048, pad=4, cost=6., neck=None, head=1.):
    import xatlas
    q = v if neck is None else swell(v, neck, head); a = xatlas.Atlas(); a.add_mesh(q, f.astype(np.uint32), normals(q, f)); c = xatlas.ChartOptions(); c.max_cost = cost; c.max_iterations = 3; c.normal_seam_weight = 1; c.straightness_weight = 4; p = xatlas.PackOptions(); p.padding = pad; p.resolution = tex; p.bilinear = True; p.blockAlign = False; p.bruteForce = False
    a.generate(c, p); m, g, uv = a[0]; say('  unwrap', a.chart_count, 'charts', f'{a.utilization * 100:.0f}% used', a.width, a.height); return m.astype(np.int64), g.astype(np.int32), uv.astype(np.float32)

# ---------------------------------------------------------------- baking
@nb.njit(cache=True, fastmath=True)
def raster(x, y, z, f, W, H, tri, bar, dep):
    """Plain scan conversion with a depth test. x, y in pixels."""
    for t in range(len(f)):
        i, j, k = f[t, 0], f[t, 1], f[t, 2]; ax, ay, bx, by, cx, cy = x[i], y[i], x[j], y[j], x[k], y[k]; A = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay)
        if A == 0: continue
        for r in range(max(int(np.ceil(min(ay, by, cy) - .5)), 0), min(int(np.floor(max(ay, by, cy) - .5)), H - 1) + 1):
            for c in range(max(int(np.ceil(min(ax, bx, cx) - .5)), 0), min(int(np.floor(max(ax, bx, cx) - .5)), W - 1) + 1):
                px, py = c + .5, r + .5; u = ((px - ax) * (cy - ay) - (cx - ax) * (py - ay)) / A; w = ((bx - ax) * (py - ay) - (px - ax) * (by - ay)) / A
                if u < -1e-5 or w < -1e-5 or u + w > 1.00001: continue
                d = z[i] * (1 - u - w) + z[j] * u + z[k] * w
                if d > dep[r, c]: dep[r, c] = d; tri[r, c] = t; bar[r, c, 0] = 1 - u - w; bar[r, c, 1] = u; bar[r, c, 2] = w

@nb.njit(parallel=True, fastmath=True, cache=True)
def occlusion(p, n, S, dirs, reach, step, lift):
    """How much sky each point sees within reach (all in grid cells)."""
    out = np.ones(len(p), np.float32); N = S.shape[0]
    for q in nb.prange(len(p)):
        acc = 0.; tot = 0.
        for d in range(len(dirs)):
            w = n[q, 0] * dirs[d, 0] + n[q, 1] * dirs[d, 1] + n[q, 2] * dirs[d, 2]
            if w < .05: continue
            tot += w; t = step
            while t < reach:
                x = int(p[q, 0] + n[q, 0] * lift + dirs[d, 0] * t + .5); y = int(p[q, 1] + n[q, 1] * lift + dirs[d, 1] * t + .5); z = int(p[q, 2] + n[q, 2] * lift + dirs[d, 2] * t + .5)
                if x < 0 or y < 0 or z < 0 or x >= N or y >= N or z >= N: break
                if not S[x, y, z]: acc += w * (1 - t / reach) ** .6; break
                t += step
        if tot > 0: out[q] = 1 - acc / tot
    return out

def directions(n):
    i = np.arange(n) + .5; y = 1 - 2 * i / n; a = i * 2.399963; r = np.sqrt(1 - y * y); return np.stack([r * np.cos(a), y, r * np.sin(a)], 1).astype(np.float32)

def pull_push(img, mask):
    """Spreads colours into the empty parts of the atlas so mip-maps never pick up black."""
    x = torch.from_numpy(img * mask[..., None]).permute(2, 0, 1)[None].float(); w = torch.from_numpy(mask.astype(np.float32))[None, None]; pyr = []
    while min(x.shape[-2:]) > 1: pyr.append((x, w)); x = F.avg_pool2d(x, 2); w = F.avg_pool2d(w, 2)
    y = x / w.clamp(min=1e-8)
    for x, w in reversed(pyr): y = torch.where(w > 1e-6, x / w.clamp(min=1e-8), F.interpolate(y, size=x.shape[-2:], mode='bilinear', align_corners=False))
    return y[0].permute(1, 2, 0).numpy()

def soften(a, mask, s=1.1):
    """Small blur that never crosses the edge of an island much."""
    from scipy.ndimage import gaussian_filter
    m = gaussian_filter(mask.astype(np.float32), s); return np.stack([gaussian_filter(a[..., k] * mask, s) / np.maximum(m, 1e-4) for k in range(a.shape[-1])], -1)

def frames(v, f, uv, N, t):
    """The tangent frame three.js rebuilds in its shader."""
    q = f[t]; q0, q1 = v[q[:, 1]] - v[q[:, 0]], v[q[:, 2]] - v[q[:, 0]]; s0, s1 = uv[q[:, 1]] - uv[q[:, 0]], uv[q[:, 2]] - uv[q[:, 0]]; a, b = np.cross(q1, N), np.cross(N, q0)
    T = a * s0[:, :1] + b * s1[:, :1]; B = a * s0[:, 1:] + b * s1[:, 1:]; g = 1 / np.sqrt(np.maximum(np.maximum((T * T).sum(1), (B * B).sum(1)), 1e-20))[:, None]; return T * g, B * g

def face_ring(f, n):
    """CSR list: which faces touch each vertex."""
    o = np.argsort(f.ravel(), kind='stable'); return np.r_[0, np.cumsum(np.bincount(f.ravel(), minlength=n))].astype(np.int64), (o // 3).astype(np.int32)

@nb.njit(parallel=True, fastmath=True, cache=True)
def ring_normal(T, B, N, f, fn, start, lst):
    """Smooth normal of the raw surface next to each texel; the raw triangles have no fixed winding, so each is turned towards the low-poly side first."""
    out = np.zeros((len(T), 3), np.float32)
    for q in nb.prange(len(T)):
        x = y = z = 0.
        for k in range(3):
            i = f[T[q], k]; b = B[q, k]
            for e in range(start[i], start[i + 1]):
                g = lst[e]; s = fn[g, 0] * N[q, 0] + fn[g, 1] * N[q, 1] + fn[g, 2] * N[q, 2]; w = b if s >= 0 else -b
                x += w * fn[g, 0]; y += w * fn[g, 1]; z += w * fn[g, 2]
        l = 1 / max(np.sqrt(x * x + y * y + z * z), 1e-20); out[q, 0] = x * l; out[q, 1] = y * l; out[q, 2] = z * l
    return out

def bake(s, v, f, tex=2048, cost=6., ss=2, neck=None, head=1.):
    m, g, uv = unwrap(v, f, tex, cost=cost, neck=neck, head=head); n = normals(v, f)[m]; v3 = v[m]; R = tex * ss; fn = face_normals(s.v, s.f).astype(np.float32); ring = face_ring(s.f, len(s.v))
    tri = np.full((R, R), -1, np.int32); bar = np.zeros((R, R, 3), np.float32); raster(uv[:, 0] * R, uv[:, 1] * R, np.zeros(len(uv), np.float32), g, R, R, tri, bar, np.full((R, R), -1, np.float32)); out = np.zeros((R, R, 9), np.float32); mask = tri >= 0
    ys, xs = np.nonzero(mask); say('  atlas', f'{mask.mean() * 100:.0f}% filled,', len(ys), 'samples')
    for a in range(0, len(ys), 2_000_000):
        y, x = ys[a:a + 2_000_000], xs[a:a + 2_000_000]; t = tri[y, x]; b = bar[y, x][..., None]; p = (v3[g[t]] * b).sum(1); N = unit((n[g[t]] * b).sum(1)).astype(np.float32); T, B, D = s.near(p); T = np.maximum(T, 0); q = (s.v[s.f[T]] * B[..., None]).sum(1)
        q = np.where((D < 9)[:, None], q, p); h = unit(ring_normal(T, B, N, s.f, fn, *ring) + N * .15); c = s.colours(q); out[y, x] = np.concatenate([c[:, :3], h, np.ones((len(y), 1), np.float32), c[:, 4:5], c[:, 3:4]], 1)
    say('  sampled'); k = max(1, R // 1024); y, x = np.nonzero(mask[k // 2::k, k // 2::k]); t = tri[y * k + k // 2, x * k + k // 2]; b = bar[y * k + k // 2, x * k + k // 2][..., None]; p = (v3[g[t]] * b).sum(1); N = unit((n[g[t]] * b).sum(1)).astype(np.float32); T, B, D = s.near(p); q = (s.v[s.f[np.maximum(T, 0)]] * B[..., None]).sum(1); p = np.where((D < 9)[:, None], q, p); P = ((p - s.o) / s.h).astype(np.float32); free = np.zeros(len(P), bool); lift = np.full(len(P), 2.4, np.float32)
    for h in (2.4, 3.6, 5.): I = np.clip((P + N * h).round().astype(int), 0, s.n - 1); o = s.S[I[:, 0], I[:, 1], I[:, 2]] & ~free; lift[o] = h; free |= o
    P += N * (lift - 2.4)[:, None]; y, x, P, N = y[free], x[free], P[free], N[free]
    ao = np.ones((R // k, R // k), np.float32); am = np.zeros_like(ao, bool); am[y, x] = True; ao[y, x] = occlusion(P, N, s.S, directions(96), .16 / s.h, 1.3, 2.4); ao = pull_push(soften(ao[..., None], am, .8), am); say('  occlusion')
    dn = lambda a: a.reshape(tex, ss, tex, ss, -1).mean((1, 3)); w = dn(mask.astype(np.float32)[..., None]); lo = dn(out) / np.maximum(w, 1e-6); mk = w[..., 0] > 0
    lo[..., 3:6] = unit(soften(lo[..., 3:6], mk)); lo[..., 6:7] = F.interpolate(torch.from_numpy(ao).permute(2, 0, 1)[None], size=(tex, tex), mode='bilinear', align_corners=False)[0].permute(1, 2, 0).numpy()
    t1 = np.full((tex, tex), -1, np.int32); b1 = np.zeros((tex, tex, 3), np.float32); raster(uv[:, 0] * tex, uv[:, 1] * tex, np.zeros(len(uv), np.float32), g, tex, tex, t1, b1, np.full((tex, tex), -1, np.float32)); ys, xs = np.nonzero(t1 >= 0); tn = np.zeros((tex, tex, 3), np.float32)
    t = t1[ys, xs]; N = unit((n[g[t]] * b1[ys, xs][..., None]).sum(1)); X, Y = frames(v3, g, uv, N, t); M = np.stack([X, Y, N], 2) + np.eye(3) * 1e-6; h = lo[ys, xs, 3:6]; d = unit(np.linalg.solve(M, h[..., None])[..., 0]); d[d[:, 2] < .12] = (0, 0, 1); tn[ys, xs] = d * .5 + .5
    img = pull_push(np.concatenate([lo[..., :3], lo[..., 6:9]], -1), mk); nm = pull_push(tn, t1 >= 0); say('  baked'); return {'v': v3, 'f': g, 'uv': uv, 'n': n, 'albedo': img[..., :3], 'normal': nm, 'orm': img[..., 3:6], 'mask': mk}

def png(a): return Image.fromarray((np.clip(a, 0, 1) * 255 + .5).astype(np.uint8))
def save(m, path):
    np.savez_compressed(path + '.npz', v=m['v'], f=m['f'], uv=m['uv'], n=m['n'])
    for k in ('albedo', 'normal', 'orm'): png(m[k]).save(f'{path}_{k}.png')

# ---------------------------------------------------------------- quick look
def tap(img, uv):
    H, W = img.shape[:2]; x, y = uv[:, 0] * W - .5, uv[:, 1] * H - .5; X, Y = np.floor(x).astype(int), np.floor(y).astype(int); a, b = (x - X)[:, None], (y - Y)[:, None]; g = lambda i, j: img[np.clip(j, 0, H - 1), np.clip(i, 0, W - 1)]
    return (g(X, Y) * (1 - a) + g(X + 1, Y) * a) * (1 - b) + (g(X, Y + 1) * (1 - a) + g(X + 1, Y + 1) * a) * b

def view(m, yaw, target, height, size=(480, 720), pitch=5, ss=2, bg=(.36, .38, .41)):
    """Studio render: key light, sky fill, rim, highlight. Orthographic."""
    W, H = size[0] * ss, size[1] * ss; y, pt = np.radians(yaw), np.radians(pitch); fw = np.array([np.sin(y) * np.cos(pt), np.sin(pt), np.cos(y) * np.cos(pt)]); x = unit(np.cross([0, 1, 0], fw)); u = np.cross(fw, x); q = m['v'] - np.asarray(target); s = H / height
    tri = np.full((H, W), -1, np.int32); bar = np.zeros((H, W, 3), np.float32); raster((q @ x * s + W / 2).astype(np.float32), (H / 2 - q @ u * s).astype(np.float32), (q @ fw).astype(np.float32), m['f'], W, H, tri, bar, np.full((H, W), -1e9, np.float32))
    r, c = np.nonzero(tri >= 0); t = tri[r, c]; b = bar[r, c][..., None]; f = m['f']; uv = (m['uv'][f[t]] * b).sum(1); N = unit((m['n'][f[t]] * b).sum(1)); al, nm, orm = tap(m['albedo'], uv), tap(m['normal'], uv) * 2 - 1, tap(m['orm'], uv)
    T, B = frames(m['v'], f, m['uv'], N, t); N = unit(T * nm[:, :1] + B * nm[:, 1:2] + N * nm[:, 2:]); base = np.clip(al, 0, 1) ** 2.2; ao, ro, me = orm[:, :1], np.maximum(orm[:, 1:2], .08), orm[:, 2:]
    col = base * (1 - me) * ao * (.42 + .28 * N[:, 1:2]) * np.array([.9, .97, 1.1]) + (.04 + base * me) * ao * .5
    for d, k in (((-.5, .75, .75), 2.3), ((.8, .5, -.9), 1.2)):
        L = unit(x * d[0] + u * d[1] + fw * d[2]); nl = np.maximum(N @ L, 0)[:, None]; h = unit(fw + L); nh = np.maximum(N @ h, 0)[:, None]; a2 = ro ** 4; sp = a2 / (3.14 * (nh * nh * (a2 - 1) + 1) ** 2) * .25 / (ro + .15); col = col + k * nl * (base * (1 - me) * .9 + sp * np.maximum(.04 + (base - .04) * me, .02)) * (.5 + .5 * ao)
    img = np.tile(np.array(bg, np.float32), (H, W, 1)); img[r, c] = np.clip(col / (col * .35 + .82), 0, 1) ** (1 / 2.2); return img.reshape(size[1], ss, size[0], ss, 3).mean((1, 3))

def sheet(m, path, head=True):
    lo, hi = m['v'].min(0), m['v'].max(0); c = (lo + hi) / 2; h = float((hi - lo).max()) * 1.04; rows = [np.concatenate([view(m, y, c, h) for y in (0, 40, 90, 180)], 1)]
    if head: rows.append(np.concatenate([view(m, y, [c[0], hi[1] - .11, c[2]], .26, size=(480, 480)) for y in (0, 40, 90, 180)], 1))
    png(np.concatenate(rows)).save(path, quality=90)

if __name__ == '__main__':
    ap = argparse.ArgumentParser(); ap.add_argument('job'); ap.add_argument('src'); ap.add_argument('out'); ap.add_argument('--ids', default=''); ap.add_argument('--faces', type=int, default=24000); ap.add_argument('--tex', type=int, default=2048); ap.add_argument('--grid', type=int, default=512); ap.add_argument('--fit', default=os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fit.json')); ap.add_argument('--head', type=float, default=2.1)
    A = ap.parse_args(); os.makedirs(A.out, exist_ok=True); fits = json.load(open(A.fit)) if os.path.exists(A.fit) else {}; torch.set_num_threads(os.cpu_count() or 2); kind = '.lat.pt' if A.job == 'decode' else '.raw.npz'; ids = A.ids.split(',') if A.ids else sorted(os.path.basename(p)[:-len(kind)] for p in glob.glob(f'{A.src}/*{kind}'))
    for i in ids:
        if A.job == 'decode':
            if not os.path.exists(f'{A.out}/{i}.raw.npz'): decode(f'{A.src}/{i}.lat.pt', f'{A.out}/{i}.tmp.npz'); os.replace(f'{A.out}/{i}.tmp.npz', f'{A.out}/{i}.raw.npz')
        elif not os.path.exists(f'{A.out}/{i}.jpg'):
            say(i); s = Surface(f'{A.src}/{i}.raw.npz', A.grid); v, f = parts(*s.skin()); body = 'head' not in A.src; neck = fits.get(i.split('_')[0], {}).get('mid', {}).get('neck', [0, v[:, 1].max() - .165])[1] if body else None
            thin, cloth = (fits.get(i.split('_')[0], {}).get(q, 0) for q in ('thin', 'cloth')); v = plump(v, f, cloth) if cloth else v; V0, F0 = v, f
            if body: v, f = simplify(swell(v, neck, A.head), f, A.faces); v = swell(v, neck, A.head, True); v = thicken(v, f, V0, F0, thin) if thin else v
            else: v, f = simplify(v, f, A.faces)
            m = bake(s, v, f, A.tex, neck=neck, head=A.head); save(m, f'{A.out}/{i}'); sheet(m, f'{A.out}/{i}.jpg', 'head' not in A.src); say(i, 'done')
        gc.collect()
    say(A.job.upper() + '_OK', len(ids))
