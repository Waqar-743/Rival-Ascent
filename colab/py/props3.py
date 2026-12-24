"""Set pieces. Studio photographs are cut out, lit like the place they stand in and packed into one sheet per arena;
the train, the big wheel and the mill's sails are simple solids.   python props3.py [ids] -> out/props/<id>.png + .npz"""
from arena import *
from crowd import key, bleed
from scipy import ndimage
import struct, zipfile
PH = os.environ.get('PHOTOS', '/content/kit/data/photos') + '/props'; os.makedirs(O + '/props', exist_ok=True)
rad = math.radians
def at(deg, r): return math.sin(rad(deg)) * r, -math.cos(rad(deg)) * r
def info_of(i):
    f = f'{O}/arena/{i}.json'
    if os.path.exists(f): return json.load(open(f))
    with zipfile.ZipFile(R_ + '/bins.zip') as z: b = z.read(next(n for n in z.namelist() if n.endswith(i + '.bin')))
    return json.loads(b[4:4 + struct.unpack('<I', b[:4])[0]])
# ---------------------------------------------------------------- cutting out
_C = {}
def photo(name, holes=60):
    """RGBA (linear light) of one studio picture, trimmed. Returns the picture and its corner in the original."""
    if name in _C: return _C[name]
    im = torch.from_numpy(cv2.imread(f'{PH}/{name}.webp')[..., ::-1].copy()).to(D).float() / 255
    if float(im[4:12, 4:12, 2].mean() - im[4:12, 4:12, 0].mean()) > .4: y, a = key(im, 2); y = bleed(y, a)
    else:
        n = im.cpu().numpy(); bg = (n.min(2) > .952) & (n.max(2) - n.min(2) < .035); lab, k = ndimage.label(bg); edge = np.unique(np.r_[lab[0], lab[-1], lab[:, 0], lab[:, -1]]); out = np.isin(lab, edge[edge > 0])
        if holes: size = np.bincount(lab.ravel()); pure = ndimage.mean(n.min(2), lab, np.arange(k + 1)); big = np.nonzero((size > holes) & (pure > .982))[0]; out |= np.isin(lab, big[big > 0])
        m = ndimage.binary_opening(~out, iterations=1); a = torch.from_numpy(cv2.GaussianBlur(ndimage.binary_erosion(m, iterations=1).astype(np.float32), (0, 0), .8)).to(D); y = bleed(im, torch.from_numpy(ndimage.binary_erosion(m, iterations=3).astype(np.float32)).to(D))
    ys, xs = (a > .4).nonzero().unbind(1); y0, y1, x0, x1 = int(ys.min()), int(ys.max()) + 1, int(xs.min()), int(xs.max()) + 1; _C[name] = (torch.cat([lin(y), a[..., None]], -1)[y0:y1, x0:x1], x0, y0); return _C[name]
def down(x, w, h):
    p = torch.cat([x[..., :3] * x[..., 3:].clamp(min=.003), x[..., 3:]], -1); p = F.interpolate(p.permute(2, 0, 1)[None], size=(h, w), mode='area')[0].permute(1, 2, 0); a = p[..., 3:]; return torch.cat([p[..., :3] / a.clamp(min=.003), a], -1)
def bulge(a, full=1.):
    """Rounded shape guessed from the outline: normals that lean outwards near the edge."""
    m = (a.cpu().numpy() > .5).astype(np.uint8); m = np.pad(m, 1); d = cv2.distanceTransform(m, cv2.DIST_L2, 5)[1:-1, 1:-1]; r = max(4., float(np.quantile(d[d > 0], .97))); h = np.sqrt(np.clip(1 - (1 - np.clip(d / r, 0, 1)) ** 2, 0, 1)) * r; h = torch.from_numpy(h.astype(np.float32)).to(D); h = blur(h[..., None], max(1.5, r * .16))[..., 0]
    gx = (torch.roll(h, -1, 1) - torch.roll(h, 1, 1)) / 2; gy = (torch.roll(h, -1, 0) - torch.roll(h, 1, 0)) / 2; return F.normalize(torch.stack([-gx * full, gy * full, torch.ones_like(h)], -1), dim=-1)
class Place:
    def __init__(s, i, reach):
        q = info_of(i); s.id, s.info, s.sun, s.es, s.sh, s.reach = i, q, F.normalize(t_(q['sun']), dim=0), t_(q['esun']), t_(q['amb']), reach; s.hor = lin(t_(q['horizon'])) if max(q['horizon']) > 0 else t_([.5, .5, .5]); s.hor = t_(q['horizon']); s.items, s.pieces = [], []
    def light(s, img, N, dist, leaf=0., base=.12, gain=1., glow=None):
        """Studio colours -> what the camera sees here: sky light, sun, and haze for the distance."""
        E = irr(s.sh, N); sun = (N @ s.sun)[..., None]; E = E + s.es * (sun.clamp(min=0) * (1 - .45 * leaf) + leaf * (.26 + .30 * (-sun).clamp(min=0))); h = img.shape[0]; y = torch.linspace(1, 0, h, device=D)[:, None, None]; L = img[..., :3] * .92 * gain / PI * E * (1 - (1 - sstep(0, base, y)) * .42 if base else 1)
        if glow is not None: L = L + glow
        c = film(L); return mix(c, s.hor, 1 - math.exp(-dist / s.reach))
    def add(s, img, name=None):
        """Books a picture into the sheet; returns its slot."""
        s.items.append(img); return len(s.items) - 1
    def card(s, name, src, h, spots, px=300, leaf=0., still=True, foot=None, sink=.03, round_=1., holes=60, gain=1., glow=None, top=False, dist=None, base=.12, crop=None, cut=False, leafy=None):
        """Photograph on a plane that turns to the lens. h = height in metres, spots = (azimuth, distance[, y, size, mirrored])."""
        p, x0, y0 = photo(src, holes)
        if crop: H, W = p.shape[:2]; p = p[int(crop[1] * H):int(crop[3] * H), int(crop[0] * W):int(crop[2] * W)]
        if leafy is not None: # cut out of a hedge: leaves end where leaves end, not along a ruler; the flower heads stay whole
            H, W = p.shape[:2]; y = torch.linspace(0, 1, H); g = np.random.default_rng(leafy); m = H * .055 * sstep(.13, .3, y); wave = lambda: sum(torch.sin(y * float(g.uniform(9, 46)) + float(g.uniform(0, 6))) for _ in range(3)) / 3; X = torch.arange(W)[None]; p = p.clone(); p[..., 3] *= sstep(-1.5, 1.5, X - (m * (1.1 + wave()))[:, None]) * sstep(-1.5, 1.5, (W - m * (1.1 + wave()))[:, None] - X)
        w = h * p.shape[1] / p.shape[0]; img = down(p, max(2, round(px * p.shape[1] / p.shape[0])), px); n = bulge(img[..., 3], round_); d = dist or spots[0][1]; th = spots[0][0]; to = t_([-math.sin(rad(th)), 0, math.cos(rad(th))]); right = t_([math.cos(rad(th)), 0, math.sin(rad(th))]); N = F.normalize(n[..., :1] * right + n[..., 1:2] * UP + n[..., 2:] * to, dim=-1)
        g = glow(img) if glow else None; c = s.light(img, N, d, leaf, base, gain, g); k = s.add(torch.cat([srgb(c), img[..., 3:]], -1)); y0_ = -h if top else -sink; v = [[-w / 2, y0_, 0], [w / 2, y0_, 0], [w / 2, y0_ + h, 0], [-w / 2, y0_ + h, 0]]; sp = []
        for q in spots: x, z = at(q[0], q[1]); sp.append([round(x, 3), round(q[2] if len(q) > 2 else 0, 3), round(z, 3), 0, (q[3] if len(q) > 3 else 1) * (-1 if len(q) > 4 and q[4] else 1)])
        s.pieces.append(dict(name=name, card=2 if still else 1, spots=sp, v=v, uv=[(k, 0, 0), (k, 1, 0), (k, 1, 1), (k, 0, 1)], f=[[0, 1, 2], [0, 2, 3]], **({'foot': foot} if foot else {}), **({'cut': 1} if cut else {}))); return w, img
    def solid(s, name, quads, spots, **more):
        """quads: (four corners anticlockwise from bottom left, slot, u0, v0, u1, v1)"""
        v, uv, f = [], [], []
        for c, k, u0, v0, u1, v1 in quads: b = len(v); v += [list(map(float, p)) for p in c]; uv += [(k, u0, v0), (k, u1, v0), (k, u1, v1), (k, u0, v1)]; f += [[b, b + 1, b + 2], [b, b + 2, b + 3]]
        s.pieces.append(dict(name=name, spots=spots, v=v, uv=uv, f=f, **more))
    def paint(s, albedo, n, dist, gain=1.):
        """A small patch of one colour, lit for one direction."""
        key_ = (tuple(albedo), tuple(round(float(x) * 4) / 4 for x in n), round(dist)); s.__dict__.setdefault('pal', {})
        if key_ not in s.pal: N = F.normalize(t_(list(map(float, n))), dim=0).expand(6, 6, 3); s.pal[key_] = s.add(torch.cat([srgb(s.light(t_(list(albedo)).expand(6, 6, 3), N, dist, base=0, gain=gain)), torch.ones(6, 6, 1, device=D)], -1))
        return s.pal[key_]
    def done(s, width=1024, pad=4):
        order = sorted(range(len(s.items)), key=lambda k: -s.items[k].shape[0]); pos = {}; x = y = row = pad
        shelves = []
        for k in order:
            h, w = s.items[k].shape[:2]; assert w + 2 * pad <= width, (s.id, w)
            for q in shelves:
                if q[1] + w + pad <= width and h <= q[2]: pos[k] = (q[1], q[0]); q[1] += w + pad; break
            else: top = shelves[-1][0] + shelves[-1][2] + pad if shelves else pad; shelves.append([top, pad + w + pad, h]); pos[k] = (pad, top)
        H = shelves[-1][0] + shelves[-1][2] + pad; H = -(-H // 8) * 8; sheet = torch.zeros(H, width, 4, device=D); sheet[..., :3] = .35
        for k, (x, y) in pos.items(): i = s.items[k]; h, w = i.shape[:2]; sheet[y:y + h, x:x + w] = i
        a = (sheet[..., 3] > .02).float(); rgb = bleed(sheet[..., :3], a, 5); q = torch.cat([rgb, sheet[..., 3:]], -1)
        for k, (x, y) in pos.items(): # solid patches fill their padding too
            i = s.items[k]; h, w = i.shape[:2]
            if float(i[..., 3].min()) > .99: r = 2; q[y - r:y + h + r, x - r:x + w + r] = F.pad(i.permute(2, 0, 1)[None], (r, r, r, r), mode='replicate')[0].permute(1, 2, 0)
        cv2.imwrite(f'{O}/props/{s.id}.png', (q.clamp(0, 1) * 255 + .5).byte().cpu().numpy()[..., [2, 1, 0, 3]]); save(q[..., :3] * q[..., 3:] + .4 * (1 - q[..., 3:]), f'{O}/look/{s.id}_props.jpg', 88); z, meta = {}, []
        for p in s.pieces:
            n = p['name']; uv = []
            for k, u, v in p['uv']: (x, y), (h, w) = pos[k], s.items[k].shape[:2]; e = .5; uv.append([(x + e + u * (w - 2 * e)) / width, 1 - (y + h - e - v * (h - 2 * e)) / H])
            z[n + '_v'] = np.array(p['v'], np.float32); z[n + '_uv'] = np.array(uv, np.float32); z[n + '_f'] = np.array(p['f'], np.int32); meta.append({k: v for k, v in p.items() if k not in ('v', 'uv', 'f')})
        np.savez(f'{O}/props/{s.id}.npz', meta=json.dumps(meta), **z); say(s.id, 'sheet', width, H, 'pieces', [(p['name'], len(p['f']), len(p['spots'])) for p in s.pieces])
def warp4(name, src, w, h, holes=0):
    """Straightens a flat face of a photographed object. src = four corners, from bottom left anticlockwise."""
    im = cv2.imread(f'{PH}/{name}.webp')[..., ::-1].astype(np.float32) / 255; M = cv2.getPerspectiveTransform(np.float32(src), np.float32([[0, h * 2], [w * 2, h * 2], [w * 2, 0], [0, 0]])); q = cv2.warpPerspective(im, M, (w * 2, h * 2), flags=cv2.INTER_AREA, borderValue=(1, 1, 1)); return F.interpolate(lin(torch.from_numpy(q).to(D)).permute(2, 0, 1)[None], size=(h, w), mode='area')[0].permute(1, 2, 0)
def cross(src, y):
    """Point on the lines through two vertical edges, for reaching below a face."""
    (ax, ay), (bx, by) = src; return ax + (bx - ax) * y, ay + (by - ay) * y
# ---------------------------------------------------------------- places
def shrine():
    s = Place('shrine', 480); s.card('torii', 'torii', 5.0, [(12.5, 15.2)], 400, foot=[2.6, 1.2], round_=.7)
    fire = lambda im: t_([1.9, 1.05, .30]) * sstep(.10, .35, im[..., 0:1] - im[..., 2:3]) * sstep(.45, .7, im[..., 0:1]) * .9
    s.card('lantern', 'lantern', 2.25, [(1, 11.7), (24.5, 11.4, 0, 1, 1), (163, 11.2), (-163, 11.4, 0, 1, 1)], 300, foot=[.42, 1.6], glow=fire); s.card('komainu', 'komainu', 1.95, [(-8.5, 11.2), (34, 11., 0, 1, 1)], 260, foot=[.62, 1.2]); s.card('drum', 'drum', 1.55, [(-21, 10.7)], 190, foot=[.62, .9])
    s.card('hall', 'hall', 6.4, [(-152, 25)], 330, foot=[4.2, 2]); s.card('sakura_b', 'sakura_b', 7.4, [(-34, 14.2, 0, 1, 1), (46, 15.5), (176, 15)], 470, leaf=.7, still=False, foot=[1.7, 2.5]); s.done()
def fuji():
    s = Place('fuji', 900); s.card('sakura_a', 'sakura_a', 7.6, [(-41, 18), (152, 19, 0, .95, 1)], 430, leaf=.7, still=False, foot=[4.2, 2.5]); s.card('sakura_b', 'sakura_b', 7.2, [(39, 15.5), (-160, 16, 0, 1, 1)], 430, leaf=.7, still=False, foot=[2.2, 2.5])
    g = np.random.default_rng(8); tuft = []        # wild grass along the bank: thick and thin stretches, no two alike
    for j in range(96):
        x = g.uniform(-34, 34); thick = .5 + .5 * math.sin(x * .55 + 1.3) * math.sin(x * .23 + .4)
        if g.random() > .30 + .75 * thick: continue
        z = 22.35 + g.normal() * .28 if j % 5 else g.uniform(18.6, 21.8); tuft.append((math.degrees(math.atan2(x, z)), math.hypot(x, z), -.1, .42 + .62 * g.random() ** 1.6 * (.6 + .6 * thick), int(g.random() < .5)))
    s.card('grass', 'grass_wild', 1.15, sorted(tuft, key=lambda q: -q[1]), 120, leaf=.6, still=False, dist=23, gain=.36)
    # the railcar: side and front of one photograph, straightened
    tl, tr, br, bl = (50, 222), (971, 357), (966, 806), (57, 509); L, y1, y0, low = 17., 3.22, 1.02, .12; g = (y1 - low) / (y1 - y0); side = warp4('train', [cross((tl, bl), g), cross((tr, br), g), tr, tl], 760, 150); below = torch.linspace(y1, low, 150, device=D)[:, None, None]; bg = (side.min(-1, keepdim=True)[0] > .86).float() * (below < y0 + .05); bg = (blur(bg, 1.2) > .25).float(); side = mix(side, t_([.018, .016, .014]), bg)
    f = [(975, 1004), (1466, 906), (1470, 345), (985, 352)]; front = warp4('train', f, 150, 178); gone = (front.min(-1, keepdim=True)[0] > .86).float(); front = mix(front, t_([.05, .02, .02]), (blur(gone, 1.2) > .25).float())
    face = lambda im, n: torch.cat([srgb(s.light(im, F.normalize(t_(n), dim=0).expand(*im.shape[:2], 3), 28, base=0)), torch.ones(*im.shape[:2], 1, device=D)], -1); A, B = s.add(face(side, [0., .1, 1.])), s.add(face(front, [1., .1, .35])); roof = [s.paint((.23, .235, .24), n, 28) for n in ((0, .55, .83), (0, .95, .3), (0, .95, -.3), (0, .55, -.83))]; box = s.paint((.42, .42, .41), (0, .1, 1), 28); boxt = s.paint((.42, .42, .41), (0, 1, 0), 28); l, w = L / 2, 1.42
    q = [([(-l, low, w), (l, low, w), (l, y1, w), (-l, y1, w)], A, 0, 0, 1, 1), ([(l, low, -w), (-l, low, -w), (-l, y1, -w), (l, y1, -w)], A, 0, 0, 1, 1), ([(l, low, w), (l, low, -w), (l, y1 + .3, -w), (l, y1 + .3, w)], B, 0, 0, 1, 1), ([(-l, low, -w), (-l, low, w), (-l, y1 + .3, w), (-l, y1 + .3, -w)], B, 0, 0, 1, 1)]
    pr = [(w, y1), (w * .74, y1 + .34), (0, y1 + .47), (-w * .74, y1 + .34), (-w, y1)]
    for k in range(4): (za, ya), (zb, yb) = pr[k], pr[k + 1]; q.append(([(-l, ya, za), (l, ya, za), (l, yb, zb), (-l, yb, zb)], roof[k], 0, 0, 1, 1))
    for cx, bw, bh in ((-l + 3, 1.6, .2), (-l + 6.6, 1.7, .2), (1.6, 5.2, .36), (l - 3, 1.5, .2)): t = y1 + .40; q += [([(cx - bw / 2, t, .8), (cx + bw / 2, t, .8), (cx + bw / 2, t + bh, .7), (cx - bw / 2, t + bh, .7)], box, 0, 0, 1, 1), ([(cx - bw / 2, t + bh, .7), (cx + bw / 2, t + bh, .7), (cx + bw / 2, t + bh, -.7), (cx - bw / 2, t + bh, -.7)], boxt, 0, 0, 1, 1)]
    s.solid('train', q, [[-60, .62, -26, 0, 1]] * 2)
    st = resize(lin(tex('rock_ground', 'c')), 512)[:170, :340]; st = mix(lum(st), st, .35); st = st / st.mean(); st = (1 + (st - 1) * .6) * t_([.150, .135, .118]); up = lambda n, h: torch.cat([srgb(s.light(F.interpolate(st.permute(2, 0, 1)[None], size=(h, 256), mode='area')[0].permute(1, 2, 0), F.normalize(t_(n), dim=0).expand(h, 256, 3), 26, base=0)), torch.ones(h, 256, 1, device=D)], -1); a, b = s.add(up([0., .75, .66], 64)), s.add(up([0., 1., 0.], 40)); steel = s.paint((.30, .27, .25), (0, .2, 1), 26); top = s.paint((.62, .62, .64), (0, 1, 0), 26); q = []
    for k in range(-24, 24):
        x, X, m = k * 6., k * 6. + 6, k % 2; u0, u1 = (1, 0) if m else (0, 1); q += [([(x, -.12, -22.6), (X, -.12, -22.6), (X, .5, -24.1), (x, .5, -24.1)], a, u0, 0, u1, 1), ([(x, .5, -24.1), (X, .5, -24.1), (X, .5, -28), (x, .5, -28)], b, u0, 0, u1, 1)]
    for z in (-25.3, -26.7): q += [([(-144, .5, z + .04), (144, .5, z + .04), (144, .64, z + .04), (-144, .64, z + .04)], steel, 0, 0, 1, 1), ([(-144, .64, z + .04), (144, .64, z + .04), (144, .64, z - .04), (-144, .64, z - .04)], top, 0, 0, 1, 1)]
    s.solid('track', q, [[0, 0, 0, 0, 1]]); s.done()
def bluff(): s = Place('bluff', 700); s.card('lighthouse', 'lighthouse', 17., [(14.5, 150, 2.5)], 260, round_=1.2, base=.05, holes=0, sink=1.7, cut=True); s.done(512)
def cinder():
    s = Place('cinder', 300); hot = lambda im: t_([4.2, .75, .07]) * sstep(.12, .45, im[..., 0:1] - im[..., 2:3] * 1.3) * 1.1
    s.card('brazier', 'brazier', 1.35, [(33, 8.5), (-33, 8.5, 0, 1, 1), (158, 8.6), (-158, 8.6, 0, 1, 1)], 210, foot=[.62, .8], glow=hot, holes=30); s.card('basalt', 'basalt', 4.5, [(26, 11.3), (-25.5, 11.5, 0, 1.1, 1), (38, 12.4, 0, .8, 1), (-37.5, 12.6, 0, .84), (166, 11.6, 0, .9), (-170, 11.9, 0, 1.05, 1)], 420, foot=[1.7, 1.4], glow=hot, holes=0, sink=.42, cut=True); s.done()
def relay():
    s = Place('relay', 900); s.card('balloon_a', 'balloon_a', 17., [(-13, 58, 11.5), (31, 118, 34), (-150, 80, 20)], 330, base=0, round_=1.4, holes=300); s.card('balloon_b', 'balloon_b', 17., [(12, 74, 21), (-34, 104, 30), (140, 66, 16)], 330, base=0, round_=1.4, holes=300)
    s.card('tent', 'tent', 2.9, [(23, 10.7, -.04), (-172, 11.2, -.04, 1, 1)], 230, foot=[2.4, 1.6]); s.card('cart', 'cart', 1.6, [(-23, 10.3)], 210, foot=[1.2, .8]); s.done()
def beam(q, a, b, w, patch, side=None):
    """Square tube between two points."""
    a, b = np.float32(a), np.float32(b); d = b - a; d = d / np.linalg.norm(d); u = np.cross(d, [0, 0, 1.] if abs(d[2]) < .9 else [0, 1., 0]); u /= np.linalg.norm(u); v = np.cross(d, u); c = [(u + v) * w / 2, (v - u) * w / 2, (-u - v) * w / 2, (u - v) * w / 2]
    for k in range(4): n = c[k] + c[(k + 1) % 4]; q.append(([a + c[(k + 1) % 4], a + c[k], b + c[k], b + c[(k + 1) % 4]], patch(n), 0, 0, 1, 1))
def spire():
    s = Place('spire', 600); R, n, d = 17., 18, 58; white, rose, dark = (.74, .75, .77), (.72, .30, .36), (.30, .31, .34); x, z = at(10.5, d); hy = 19.; yaw = math.atan2(-x, -z) + .42; P = lambda col: (lambda nv: s.paint(col, (nv[0] * math.cos(yaw) + nv[2] * math.sin(yaw), nv[1], -nv[0] * math.sin(yaw) + nv[2] * math.cos(yaw)), d)); q = []; ring = lambda r, zz, k, m: (r * math.cos(k / m * 2 * PI), r * math.sin(k / m * 2 * PI), zz)
    for zz in (-1.15, 1.15):
        for k in range(36): beam(q, ring(R, zz, k, 36), ring(R, zz, k + 1, 36), .34, P(white)); beam(q, ring(R - 1.7, zz, k, 36), ring(R - 1.7, zz, k + 1, 36), .20, P(rose)); beam(q, ring(R, zz, k, 36), ring(R - 1.7, zz, k + 1, 36), .11, P(white))
        for k in range(n): beam(q, ring(.9, zz * .45, k, n), ring(R - 1.7, zz, k, n), .13, P(white))
    for k in range(n): beam(q, ring(R, -1.15, k, n), ring(R, 1.15, k, n), .2, P(dark))
    beam(q, (0, 0, -2.6), (0, 0, 2.6), 1.5, P(white)); s.solid('wheel', q, [[round(x, 3), hy, round(z, 3), round(yaw, 4), 1]], radius=R); q = []
    for zz in (-1, 1):
        for sx in (-1, 1): beam(q, (0, 0, 2.5 * zz), (sx * 9.5, -hy - 2.9, 4.6 * zz), .72, P(white))
        beam(q, (-4.6, -9.6, 3.5 * zz), (4.6, -9.6, 3.5 * zz), .4, P(rose))
    s.solid('legs', q, [[round(x, 3), hy, round(z, 3), round(yaw, 4), 1]]); s.card('cabin', 'cabin', 3.3, [(10.5, d)] * n, 120, top=True, base=0, holes=0, round_=.8); s.done(512)
def floe():
    s = Place('floe', 600); w, _ = s.card('orca', 'orca', 4.6, [(-7, 30, -.12)], 300, base=0, sink=2.3, round_=1.2, holes=0, cut=True); s.card('spruce', 'spruce', 8.2, [(-35, 21), (-41, 17, 0, .78, 1), (-46, 25, 0, 1.15), (34, 23, 0, 1.05, 1), (40.5, 18, 0, .8), (47, 27, 0, 1.2, 1), (165, 20), (-168, 24, 0, 1.1, 1), (178, 30, 0, 1.2)], 520, leaf=.35, foot=[1.6, 3], still=True); s.done()
def harvest():
    s = Place('harvest', 700); h, th, d = 18., 11., 50.; w, img = s.card('mill', 'windmill', h, [(th, d)], 420, foot=[6, 4], round_=1.1); p, x0, y0 = photo('windmill'); k = h / p.shape[0]; u = (276 - x0) * k - w / 2; v = h - (283 - y0) * k - .03; x, z = at(th, d); yc = math.atan2(-x, -z); yaw = yc - .80; fx, fz = math.sin(yaw), math.cos(yaw); hub = [x + math.cos(yc) * u + math.sin(yc) * 1.6, v, z - math.sin(yc) * u + math.cos(yc) * 1.6]
    # one lattice sail with its canvas drawn half way
    W, H = 60, 250; k4 = 4; c = np.zeros((H * k4, W * k4, 4), np.float32); g = np.random.default_rng(2); wood, cloth = (.20, .145, .095), (.66, .60, .48)
    fold = cv2.GaussianBlur(g.normal(size=(H * k4 // 8, W * k4)).astype(np.float32), (0, 0), 3); fold = cv2.resize(fold / fold.std(), (W * k4, H * k4)); a0 = int(W * k4 * .20); c[int(H * k4 * .06):, a0:, :3] = np.float32(cloth) * (1 + .09 * fold[int(H * k4 * .06):, a0:, None]); c[int(H * k4 * .06):, a0:, 3] = 1
    for j in range(16): y = int(H * k4 * (.06 + .94 * j / 15)); cv2.line(c, (0, y), (W * k4, y), (*[q * 1.05 for q in wood], 1.), 5)
    for xx, t in ((.0, 22), (.22, 16), (.62, 6), (.985, 9)): cv2.line(c, (int(W * k4 * xx) + t // 2, 0), (int(W * k4 * xx) + t // 2, H * k4), (*wood, 1.), t)
    im = down(torch.from_numpy(c).to(D), W, H); im[..., 3] = 1.; n = t_([fx, .12, fz]); sheet = s.add(torch.cat([srgb(s.light(im, F.normalize(n, dim=0).expand(H, W, 3), d, base=0)), im[..., 3:]], -1)); wd = lambda nv: s.paint(wood, (nv[0] * math.cos(yaw) + nv[2] * math.sin(yaw), nv[1], -nv[0] * math.sin(yaw) + nv[2] * math.cos(yaw)), d); q = []
    for b in range(4):
        a = b * PI / 2; rx, ry = (math.cos(a), math.sin(a)), (-math.sin(a), math.cos(a)); pt = lambda i, j, zz: (rx[0] * i + ry[0] * j, rx[1] * i + ry[1] * j, zz); q.append(([pt(-.12, 1.5, .10), pt(1.95, 1.5, -.22), pt(1.95, 9.6, .02), pt(-.12, 9.6, .16)], sheet, 0, 0, 1, 1)); beam(q, pt(0, 0, .1), pt(0, 9.7, .16), .26, wd)
    beam(q, (0, 0, -1.4), (0, 0, .5), .7, wd); s.solid('sails', q, [[round(hub[0], 3), round(hub[1], 3), round(hub[2], 3), round(yaw, 4), 1]])
    g = np.random.default_rng(5); parts = [('sun_a', (0, 0, .268, 1)), ('sun_b', (.264, 0, .628, 1)), ('sun_c', (.624, 0, 1, 1))]; spots = [[], [], []]; wide = [.90, 1.22, 1.26]     # a grown field: three bunches, every one with its own height
    for r0, step, lo, hi in ((11.7, .62, .74, 1.02), (12.7, .66, .92, 1.16), (14.2, 1.5, 1.08, 1.3)):
        a = -99.
        while a < 72: k = int(g.integers(3)); z_ = g.uniform(lo, hi); spots[k].append((a, r0 + g.normal() * .22, -.03, z_, int(g.random() < .5))); a += math.degrees(wide[k] * z_ * step * g.uniform(.8, 1.25) / r0)
    for k, (n_, c_) in enumerate(parts): s.card(n_, 'sunflowers', 1.95, sorted(spots[k], key=lambda q: -q[1]), 250, leaf=.8, still=False, dist=12, base=.3, crop=c_, leafy=k + 3)
    s.card('bale', 'bale', 1.45, [(-30, 10.9), (-37, 11., 0, .95, 1), (165, 11.2, 0, 1, 1), (38, 11., 0, 1)], 180, foot=[.85, .8]); s.done()
ALL = dict(shrine=shrine, fuji=fuji, bluff=bluff, cinder=cinder, relay=relay, spire=spire, floe=floe, harvest=harvest)
if __name__ == '__main__':
    torch.set_num_threads(int(os.environ.get('NT', '2')))
    for i in (sys.argv[1:] or list(ALL)):
        try: ALL[i]()
        except Exception:
            import traceback; traceback.print_exc(); say('FAILED', i)
    say('PROPS_OK')
