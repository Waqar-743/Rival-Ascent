"""Builds every arena's photographic backdrop, light and ground from HDR panoramas, scanned materials and real terrain data.
python arena.py [ids] -> /content/out/arena/<id>-{sky,floor,detail}.png, -env.npy, -depth.npy, <id>.json + look sheets"""
from panolib import *
EL0, EL1 = math.radians(-15), math.radians(50); SW, SH = 6144, 1110; GN, GR = 2048, 12.
_th = ((torch.arange(SW, device=D) + .5) / SW * 2 - 1) * PI; _el = EL1 - (torch.arange(SH, device=D) + .5) / SH * (EL1 - EL0)
E, TH = torch.meshgrid(_el, _th, indexing='ij'); ED, TD = torch.rad2deg(E), torch.rad2deg(TH)
g_ = ((torch.arange(GN, device=D) + .5) / GN * 2 - 1) * GR; GZ, GX = torch.meshgrid(g_, g_, indexing='ij'); RR, AA = torch.hypot(GX, GZ), torch.atan2(GX, -GZ)
PX = 2 * GR / GN; UP = t_([0., 1, 0])

# yaw: which direction of the panorama lies behind the fighters (-z). ev/wb/sat/con: grade. ring: border style at r = 6 m.
A = dict(
 shrine=dict(pano='ninomaru_teien', yaw=-6, ev=.15, ltm=.45, wb=(1.05, 1.0, .92), sat=1.05, con=1.04, tile='mossy_cobblestone', size=2.6, relief=.06, match=.4, ring='curb', E=(3.2, 4.6)),
 fuji=dict(pano='golden_gate_hills', yaw=-130, ev=.42, ltm=.2, wb=(1.03, 1.0, 1.0), sat=1.08, con=1.02, ortho=1, tile='gravelly_sand', size=2.48, relief=.02, mix=.55, ring='tawara', E=(3.6, 4.8)),
 falls=dict(pano='crystal_falls', yaw=-137, ev=.35, ltm=.6, wb=(1.16, 1.0, .74), sat=1.1, con=1.0, tile='leaves_forest_ground', size=1.9, relief=.04, match=.45, ring='cobbles', E=(3.0, 4.0)),
 bluff=dict(pano='white_cliff_top', yaw=-42, ev=.85, ltm=.55, wb=(.98, 1.0, 1.06), sat=1.32, con=1.04, ortho=1, tile='gravelly_sand', size=2.48, relief=.02, mix=.6, ring='chalk', E=(3.4, 4.6)),
 cinder=dict(pano='kiara_1_dawn', yaw=42, ev=-.95, ltm=.62, wb=(1.42, .70, .52), sat=1.0, con=1.12, tile='burned_ground_01', size=1.8, relief=.05, match=.35, ring='lava', E=(2.2, 2.8)),
 relay=dict(pano='goegap', yaw=-44, ev=.05, ltm=.15, wb=(1.05, 1.0, .95), sat=1.08, con=1.0, ortho=1, tile='gravelly_sand', size=2.48, relief=.02, mix=.7, ring='white', E=(3.6, 5.0)),
 spire=dict(pano='portland_landing_pad', yaw=-38, ev=-.25, ltm=.3, wb=(1.16, .95, .97), sat=1.15, con=1.08, ortho=1, tile='asphalt_02', size=3, relief=.012, mix=.7, ring='none', E=(3.0, 4.2)),
 floe=dict(pano='rogland_clear_night', yaw=0, ev=-3.3, ltm=0, wb=(.72, .94, 1.35), sat=.8, con=1.0, tile='snow_floor', size=2.4, relief=.03, match=0, ring='berm', E=(2.2, 2.8)),
 harvest=dict(pano='sunflowers', yaw=-58, ev=.6, ltm=.4, wb=(1.05, 1.0, .95), sat=1.2, con=1.05, tile='grass_path_2', size=1.7, relief=.04, match=.5, ring='tawara', E=(3.6, 4.8)),
)

# ---------------------------------------------------------------- light
def env_dirs(w, h):
    e = (.5 - (torch.arange(h, device=D) + .5) / h) * PI; th = ((torch.arange(w, device=D) + .5) / w * 2 - 1) * PI; e, th = torch.meshgrid(e, th, indexing='ij')
    return dirs(th, e), torch.cos(e) * (2 * PI / w) * (PI / h)
def sh_basis(d):
    x, y, z = d.unbind(-1)
    return torch.stack([torch.full_like(x, .282095), .488603 * y, .488603 * z, .488603 * x, 1.092548 * x * y, 1.092548 * y * z, .315392 * (3 * z * z - 1), 1.092548 * x * z, .546274 * (x * x - y * y)], -1)
def project(env): d, w = env_dirs(env.shape[1], env.shape[0]); return torch.einsum('hwk,hwc,hw->kc', sh_basis(d), env, w)
def irr(sh, n): k = t_([PI] + [2 * PI / 3] * 3 + [PI / 4] * 5); return ((sh_basis(n) * k) @ sh).clamp(min=0)
def find_sun(hdr, yaw):
    """Separates the sun from the sky: direction and irradiance of everything far above the sky's normal brightness."""
    d, w = env_dirs(2048, 1024); L = pick(hdr, d, yaw); l = lum(L)[..., 0]; up = d[..., 1] > 0
    cap = float(torch.quantile(l[up][::7], .985)) * 2.5; over = (l - cap).clamp(min=0) * up
    pk = d.reshape(-1, 3)[(blur(l[..., None], 3)[..., 0] * up).argmax()]; near = (d @ pk) > math.cos(math.radians(9)); wt = over * w * near
    s = F.normalize((d * wt[..., None]).sum((0, 1)), dim=0) if wt.sum() > 0 else pk
    return s, ((L * (over / l.clamp(min=1e-6))[..., None]) * (w * near)[..., None]).sum((0, 1)), cap
class Local:
    """Edge-aware exposure map, like dodging and burning a print: calms blown skies and opens deep shade."""
    def __init__(s, hdr, a):
        s.a = a; s.m = torch.ones(8, 16, 1, device=D)
        if a: d, _ = env_dirs(2048, 1024); l = torch.log2(lum(pick(hdr, d)).clamp(1e-4, 3e3)); b = guided_raw(l, 26, .12); s.m = 2 ** ((b[300:640].mean() - b) * a)
    def __call__(s, d, yaw): return pick(s.m, d, yaw) if s.a else 1.
class Grade:
    def __init__(s, c, key): s.k = key * 2 ** c['ev'] * t_(c['wb']); s.sat = c['sat']; s.con = c['con']
    def light(s, x): x = x * s.k; l = lum(x); return (l + (x - l) * s.sat).clamp(min=0)
    def __call__(s, x): x = s.light(x); l = lum(x).clamp(min=1e-6); return x * (.2 * (l / .2) ** s.con / l)

# ---------------------------------------------------------------- ground
def tex(name, kind):
    im = cv2.imread(f'{S}/tex/{name}_{kind}.jpg', cv2.IMREAD_UNCHANGED); assert im is not None, (name, kind); im = im[..., None] if im.ndim == 2 else im[..., ::-1]
    return torch.from_numpy(im.copy()).to(D).float() / (65535 if im.dtype == np.uint16 else 255)
def tile_at(img, x, z, size):
    """Wrapped bilinear lookup of a square tile laid on the ground; picture up = -z."""
    u, v = (x / size) % 1, (z / size) % 1; p = F.pad(img.permute(2, 0, 1)[None], (1, 1, 1, 1), mode='circular'); n = img.shape[0]
    g = torch.stack([(u * n + 1) / (n + 2) * 2 - 1, (v * n + 1) / (n + 2) * 2 - 1], -1)[None]; return F.grid_sample(p, g, mode='bilinear', align_corners=False)[0].permute(1, 2, 0)
def resize(img, n): return F.interpolate(img.permute(2, 0, 1)[None], size=(n, n), mode='area')[0].permute(1, 2, 0)
def flat_tile(name, size): return resize(lin(tex(name, 'c')), max(8, round(size / PX)))
def upscale(img, n):
    m, p = img.shape[0], 8; q = F.interpolate(F.pad(img.permute(2, 0, 1)[None], (p, p, p, p), mode='circular'), size=(round(n * (m + 2 * p) / m),) * 2, mode='bicubic', align_corners=False)[0].permute(1, 2, 0)
    a = round(p * n / m); return q[a:a + n, a:a + n]
def heights(h, px, sun, steps=28, soft=.35):
    """Self shadowing of a height field (metres, wrapped)."""
    l = sun[[0, 2]]; tan = float(sun[1] / l.norm().clamp(min=1e-3)); l = l / l.norm().clamp(min=1e-3); vis = torch.ones_like(h); q = 1.
    for i in range(steps):
        q *= 1.17; dx, dz = q * float(l[0]), q * float(l[1]); o = torch.roll(h, (-round(dz), -round(dx)), (0, 1)); vis = torch.minimum(vis, (1 - (o - h - q * px * tan) / (px * (1 + q * soft))).clamp(0, 1))
    return vis
def lit_tile(name, size, relief, sh, sun, esun, albedo=1., n=2048):
    c, nm, arm, h = (resize(tex(name, k), n) for k in 'cnah'); c = lin(c) * albedo; nm = nm * 2 - 1; N = F.normalize(torch.stack([nm[..., 0], nm[..., 2].clamp(min=.05), -nm[..., 1]], -1), dim=-1)
    h = h[..., 0]; h = h - h.mean(); vis = heights(h * relief / max(1e-6, float(h.std()) * 4), size / n, sun)
    return c / PI * (irr(sh, N) * arm[..., :1] + esun * (N @ sun).clamp(min=0)[..., None] * vis[..., None])
def ring_shapes(kind, seed=5):
    """Height map (m) and object ids of the border objects at r = 6 m."""
    g = np.random.default_rng(seed); h = torch.zeros(GN, GN, device=D); idm = torch.zeros(GN, GN, dtype=torch.long, device=D)
    P = {'curb': (.62, .17, .055, 5, .012), 'tawara': (.9, .15, .11, 3.2, .02), 'cobbles': (.36, .15, .12, 2.1, .05), 'white': (.3, .13, .12, 2.1, .06)}.get(kind)      # length, half width, height, squareness, jitter
    if not P: return h, idm
    L, w, ht, pw, jit = P; a = 0.; items = []; gap = .012 if pw > 3 else .42 if kind == 'white' else .05
    while a < 2 * PI: l = L * (1 + g.uniform(-.25, .25) * (pw < 3)); items.append((a + l / 12, l)); a += (l + gap) / 6
    k = 2 * PI / a
    for i, (c, l) in enumerate(items):
        c *= k; l *= k; rr = 6 + g.normal() * jit; ww = w * (1 + g.uniform(-.2, .2) * (pw < 3)); hh = ht * (1 + g.uniform(-.25, .25)); da = (AA - c + PI) % (2 * PI) - PI; tw = g.normal() * (.12 if pw < 3 else .015)
        near = (da.abs() < l / 6) & ((RR - rr).abs() < ww * 1.6); t, q = da[near] * 6, RR[near] - rr; t, q = t + q * tw, q - t * tw
        e = (t.abs() / (l / 2)) ** pw + (q.abs() / ww) ** pw; z = hh * (1 - e).clamp(min=0) ** (.5 if pw < 4 else .22); old = h[near]; h[near] = torch.maximum(old, z); m = idm[near]; m[z > old] = i + 1; idm[near] = m
    return h, idm
def slope_n(h): return F.normalize(torch.stack([-(torch.roll(h, -1, 1) - torch.roll(h, 1, 1)) / (2 * PX), torch.ones_like(h), -(torch.roll(h, -1, 0) - torch.roll(h, 1, 0)) / (2 * PX)], -1), dim=-1)
def straw(s, r):
    n = noise(GN, GN, 3, 12, 2); f = .5 + .5 * torch.sin(r * 260 + torch.sin(s * 21) * 1.4); rope = (((s / .86 * 3.02) % 1 - .5).abs() < .045).float() * .75
    return mix(t_([.50, .37, .19]) * (.62 + .5 * f * n + .3 * n)[..., None], t_([.16, .1, .05]), rope[..., None])
def ground(i, c, G, hdr, loc, sh, sun, esun, info):
    flat = irr(sh, UP) + esun * sun[1].clamp(min=0); lit = lit_tile(c['tile'], c['size'], c['relief'], sh, sun, esun, c.get('alb', 1.)); m = max(8, round(c['size'] / PX)); low = resize(lit, m); ratio = (lit / upscale(low, 2048).clamp(min=1e-5)).clamp(0, 3)
    base = tile_at(low, GX, GZ, c['size']); mean = lit.mean((0, 1)); nz = noise(GN, GN, 260, 3)[..., None]
    if c.get('ortho'):
        base = G(shot(hdr, loc, F.normalize(torch.stack([GX, torch.full_like(GX, -1.6), GZ], -1), dim=-1), c['yaw'])); info['mix'] = c['mix']
        if i != 'spire': base = mix(torch.roll(base, (int(1.1 / PX), int(.9 / PX)), (0, 1)), base, sstep(.55, 1.0, RR + (nz[..., 0] - .5) * .5)[..., None])      # the photographer's tripod spot
    else:
        v = tile_at(blur(low, max(1., m / 40)), (GX * .8 - GZ * .6) * .19 + 3, (GX * .6 + GZ * .8) * .19, c['size']) / mean; base = base * mix(1., v.clamp(.5, 1.6), .5) * (.8 + .4 * nz)
        if c.get('match'):                                       # drift towards the colours of the real ground outside the disc
            th = ((torch.arange(720, device=D) + .5) / 720 * 2 - 1) * PI; col = torch.stack([G(shot(hdr, loc, dirs(th, torch.full_like(th, -math.atan(1.6 / q))), c['yaw'])) for q in (9.5, 10.5, 11.5, 13, 15)]).median(0)[0]
            col = blur(torch.cat([col] * 3)[None].expand(9, -1, -1).contiguous(), 26)[4, 720:1440]; k = (col / mean).clamp(.3, 2.2); q = torch.cat([k, k[:1]]); f = ((AA / (2 * PI) + .5) * 720 - .5) % 720; j = f.long().clamp(0, 719); k = mix(q[j], q[j + 1], (f - j)[..., None])
            base = base * (1 + (k - 1) * (c['match'] * sstep(6.4, 11.4, RR + (nz[..., 0] - .5) * 3))[..., None])
    if i in DECOR: base = DECOR[i](base, flat, sh, sun, esun)
    h, idm = ring_shapes(c['ring'])
    if h.max() > 0:
        N = slope_n(h); on = sstep(.004, .016, h)[..., None]; vis = heights(blur(h[..., None], 1)[..., 0], PX, sun, 24)[..., None]; g = torch.Generator(device=D).manual_seed(4); n = int(idm.max()) + 1
        tint = .72 + .5 * torch.rand(n, 1, device=D, generator=g) + .07 * torch.randn(n, 3, device=D, generator=g); off = (torch.rand(n, 2, device=D, generator=g) * 9)[idm]; k = c['ring']
        if k == 'tawara': a = straw(RR * AA, RR)
        else:
            a = tile_at(flat_tile('rock_face', 1.4), RR * AA + off[..., 0], RR + off[..., 1], 1.4); a = a / a.mean((0, 1)) * t_({'curb': (.30, .29, .265), 'cobbles': (.23, .19, .155), 'white': (.72, .70, .66)}[k])
            a = mix(a, a * t_([.55, .72, .38]), (sstep(.52, .75, noise(GN, GN, 60, 9)) * {'curb': .75, 'cobbles': .4, 'white': 0}[k])[..., None])
        a = a * tint[idm]; occ = 1 / (1 + 14 * (blur(h[..., None], 5) * 2.2 - h[..., None]).clamp(min=0)); e_ = irr(sh, N) * (.55 + .45 * (h / h.max())[..., None] ** .5) + esun * (N @ sun).clamp(min=0)[..., None] * vis
        base = mix(base * occ * mix(1., mix(irr(sh, UP) / flat.clamp(min=1e-5), 1., vis), .9), a / PI * e_, on); info['ringw'] = .13 if k == 'tawara' else .2
    if c['ring'] == 'chalk':
        k = sstep(.085, .05, (RR - 6).abs() + (noise(GN, GN, 9, 2) - .5) * .05) * (.45 + .55 * sstep(.35, .55, noise(GN, GN, 14, 6))); base = mix(base, t_([.78, .78, .75]) / PI * flat, (k * .82)[..., None])
    return base, ratio
def decor_shrine(b, flat, sh, sun, esun):                       # dappled sun through the canopy
    d = sstep(.40, .56, noise(GN, GN, 150, 31, 4)); return b * mix(irr(sh, UP) / flat * 1.25, 1., d[..., None])
def decor_cinder(b, flat, sh, sun, esun):
    t = resize(tex('dry_ground_01', 'h'), 443); t = blur(t, 14) - t; crack = tile_at((t / t.flatten().quantile(.985)).clamp(0, 1), GX + 5, GZ, 5.2)[..., 0]; heat = sstep(.47, .66, noise(GN, GN, 330, 41, 4)) * sstep(3.4, 6.4, RR)
    line = torch.exp(-((RR - 6 + (noise(GN, GN, 40, 8) - .5) * .5) * 9) ** 2) * (.35 + noise(GN, GN, 50, 14)); hot = (crack * heat * 1.15 + line * (.30 + .7 * crack)).clamp(0, 1); halo = blur(hot[..., None], 14)
    return b * .8 * (1 - .75 * sstep(0, .5, blur(hot[..., None], 7))) + t_([5.2, .95, .1]) * (hot[..., None] ** 2.2 + .10 * halo * (b / b.mean()).clamp(.3, 2))
def decor_floe(b, flat, sh, sun, esun):
    n = noise(GN, GN, 500, 51, 5); berm = torch.exp(-((RR - 6.15 + (noise(GN, GN, 90, 52) - .5) * .5) * 4.2) ** 2); N = slope_n(blur(berm[..., None], 3)[..., 0] * .22); k = (irr(sh, N) + esun * (N @ sun).clamp(min=0)[..., None]) / flat
    tramp = 1 - .16 * sstep(6.1, 5.2, RR)[..., None] * (.6 + .8 * noise(GN, GN, 22, 53, 3)[..., None]); ice = sstep(9.2, 10.8, RR + (n - .5) * 2)[..., None]
    return mix(b * (1 + .22 * (n - .5))[..., None] * k * tramp, flat / PI * t_([.32, .52, .6]) * (.7 + .5 * noise(GN, GN, 60, 54))[..., None], ice * .5)
def decor_harvest(b, flat, sh, sun, esun):
    g = tile_at(resize(lit_tile('grass_path_3', 1.6, .03, sh, sun, esun), 137), GX, GZ, 1.6); k = sstep(6.3, 7.6, RR + (noise(GN, GN, 70, 61) - .5) * 2.4)
    return mix(b * (1.08 - .1 * sstep(2, 6, RR))[..., None], g * (.75 + .5 * noise(GN, GN, 160, 62))[..., None], k[..., None])
def decor_falls(b, flat, sh, sun, esun): return b * (1 - .45 * sstep(.52, .66, noise(GN, GN, 240, 71, 5)) * sstep(5.2, 8, RR))[..., None]
DECOR = dict(shrine=decor_shrine, cinder=decor_cinder, floe=decor_floe, harvest=decor_harvest, falls=decor_falls)

# ---------------------------------------------------------------- skies
def window(half, lo, hi):
    """Columns and rows of the strip inside +-half degrees and lo..hi elevation, plus a 2x finer angle grid for them."""
    c, r = TD[0].abs() < half, (ED[:, 0] > lo) & (ED[:, 0] < hi); th = torch.linspace(-half, half, int(c.sum()) * 2 + 1, device=D); el = torch.linspace(hi, lo, int(r.sum()) * 2 + 1, device=D); mid = lambda x: torch.deg2rad((x[1:] + x[:-1]) / 2)
    return c, r, mid(th), mid(el)
def place(L, al, c, r, soft=None):
    """Averages the fine picture down and drops it into an empty strip."""
    h, w = int(r.sum()), int(c.sum()); dn = lambda x: F.interpolate(x.permute(2, 0, 1)[None], size=(h, w), mode='area')[0].permute(1, 2, 0); al = al[..., None]; a = dn(al); L = dn(L * al) / a.clamp(min=1e-4); i0, j0 = int(r.nonzero()[0]), int(c.nonzero()[0])
    if soft: a = a * sstep(soft, soft - 9, TD[r][:, c].abs())[..., None]
    P, k = torch.zeros(SH, SW, 3, device=D), torch.zeros(SH, SW, 1, device=D); P[i0:i0 + h, j0:j0 + w] = L; k[i0:i0 + h, j0:j0 + w] = a; return P, k
def bearing(la, lo, la2, lo2): return math.degrees(math.atan2((lo2 - lo) * math.cos(math.radians(la)), la2 - la))
def comp_fuji(s, sky, ctx):
    from dem import Dem
    q = Dem('N35_00_E138_00'); la, lo = 35.462, 138.752; c, r, th, el = window(48, -1.5, 17); sd = ctx['sun']
    o = q.view(la, lo, 40, bearing(la, lo, 35.3606, 138.7274), th, el, near=1500, lift=1.12, sun=(math.atan2(float(sd[0]), -float(sd[2])), max(.42, math.asin(float(sd[1]))))); alt, slope = o['alt'], o['slope']; H, W = alt.shape
    n1 = noise(H, W, 90, 1, 8, gain=.62); n2 = noise(H, W, 9, 6, 3); gully = (o['lap'] / 22).clamp(-1.2, 1.2); face = (o['n'] @ F.normalize(t_([-.3, .2, .9]), dim=0)); snow = sstep(-170, 170, alt - 2480 + gully * 700 + (n1 - .5) * 2100 + (n2 - .5) * 300 - face * 240) * sstep(54, 43, slope + (n2 - .5) * 14)
    rock = mix(t_([.085, .062, .058]), t_([.20, .13, .11]), noise(H, W, 22, 2, 5)[..., None]); wood = mix(t_([.022, .045, .022]), t_([.075, .10, .038]), (noise(H, W, 60, 13, 6) * .6 + noise(H, W, 5, 3, 2) * .4)[..., None]); a = mix(mix(wood, rock, sstep(-140, 140, alt - 1950 + (n1 - .5) * 1500 + gully * 300)[..., None]), t_([.84, .87, .92]), snow[..., None])
    L = a / PI * (irr(ctx['sh'], o['n']) * 1.0 + ctx['esun'] * 1.05 * ((o['n'] @ sd).clamp(min=0) * o['vis'])[..., None]); hz = ctx['horizon'] * 1.15 + .05; t = torch.exp(-o['dist'] / 34000)[..., None]; P, k = place(L * t + hz * (1 - t), o['hit'], c, r, 48)
    cl = noise(SH, SW, 330, 5, 7, gain=.6); band = sstep(.50, .74, cl) * torch.exp(-((ED - 4.6) / 1.1) ** 2) * .95 + torch.exp(-((ED - .1) / .9) ** 2) * .45; white = lum(ctx['horizon']) * 1.5 + .28; P = mix(P, white * t_([.95, .98, 1.03]) * (.72 + .5 * cl)[..., None], band.clamp(0, .92)[..., None])      # cloud collar, valley mist
    return mix(s, P, k * sstep(.03, .4, sky))
def lava(q, la0, lo0, la, lo, X, Y, res=8., size=1400):
    """Molten streams that really run down the steepest gullies of the mountain."""
    mx, my = 111320 * math.cos(math.radians(la0)), 111320.; g = np.random.default_rng(3); pic = np.zeros((size, size), np.float32); vx, vy = (lo - lo0) * mx, (la - la0) * my; toward = math.atan2(vx, vy)
    for n in range(26):
        a = toward + g.normal() * .85; r0 = g.uniform(40, 260); x, y = r0 * math.sin(a), r0 * math.cos(a); dx = dy = 0.; L = g.uniform(500, 1500) if n > 7 else g.uniform(2200, 5200); done = 0.; w0 = g.uniform(1.0, 2.4) if n > 7 else g.uniform(2.6, 4.6)
        while done < L:
            _, gx, gy, _ = q.at(t_([la0 + y / my]), t_([lo0 + x / mx]))[:, 0].tolist(); m = math.hypot(gx, gy) + 1e-6; dx, dy = .72 * dx - .28 * gx / m + g.normal() * .05, .72 * dy - .28 * gy / m + g.normal() * .05; k = 14 / (math.hypot(dx, dy) + 1e-6); x2, y2 = x + dx * k, y + dy * k; p = lambda u, v: (int((u / res + size / 2) * 16), int((v / res + size / 2) * 16)); f = 1 - done / L
            lay = max(.35, w0 * (.45 + .55 * f)); cv2.line(pic, p(x, y), p(x2, y2), float(.25 + .75 * f), max(1, round(lay)), cv2.LINE_AA, 4); x, y = x2, y2; done += 14
    t = torch.from_numpy(pic).to(D)[None, None]; X2, Y2 = X - (lo0 - lo) * mx, Y - (la0 - la) * my; grid = torch.stack([X2 / res / size * 2, Y2 / res / size * 2], -1)[None]; core = sstep(210, 60, torch.hypot(X2, Y2)); return torch.maximum(F.grid_sample(t, grid, mode='bilinear', align_corners=False)[0, 0], core).clamp(0, 1)
def comp_cinder(s, sky, ctx):
    from dem import Dem
    q = Dem('N13_00_E123_00'); la, lo = 13.193, 123.655; c, r, th, el = window(56, -1.5, 21); o = q.view(la, lo, 30, bearing(la, lo, 13.2572, 123.6856), th, el, near=900, lift=.80); H, W = o['alt'].shape
    a = mix(t_([.03, .022, .024]), t_([.075, .05, .048]), noise(H, W, 18, 2)[..., None]); L = a / PI * irr(ctx['sh'], o['n']) * 1.3
    run = lava(q, 13.2572, 123.6856, la, lo, o['x'], o['y'])
    t = torch.exp(-o['dist'] / 24000)[..., None]; L = (L + blur(run[..., None], 24) * t_([1.0, .13, .02])) * t + ctx['horizon'] * .55 * (1 - t) + t_([8., 1.25, .12]) * (run * (.5 + noise(H, W, 6, 7, 3)))[..., None] ** 1.4
    P, k = place(L, o['hit'], c, r, 56); top = (k[:, SW // 2 - 12:SW // 2 + 12, 0] > .5).any(1).nonzero(); summit = float(ED[int(top[0]), 0]) if len(top) else 14.; say('summit at', summit)
    y = ED - summit; pn = noise(SH, SW, 170, 9, 7, gain=.6); dr = 9.5 * (y / 16).clamp(min=0) ** 1.15; wd = 1.0 + 5.6 * (y / 14).clamp(min=0) ** .75; q_ = ((TD - dr) + (pn - .5) * 9) / wd; pl = (sstep(1.25, .35, q_.abs()) * sstep(-.5, .4, y) * sstep(34, 12, y) * (.62 + .9 * pn)).clamp(0, .97)      # ash plume lit from below
    lit = torch.roll(pn, (9, -14), (0, 1)); smoke = ctx['horizon'] * (.10 + .42 * (pn - lit + .42).clamp(0, 1))[..., None] + t_([3.0, .42, .06]) * (torch.exp(-y.clamp(min=0) / 1.9) * (.35 + pn))[..., None]
    md = torch.hypot(TD + 20.5, ED - 12.5); moon = t_([1.7, .30, .13]) * (.5 + .8 * noise(SH, SW, 30, 15, 5))[..., None]; s2 = mix(s, moon + s * .15, sstep(2.35, 2.2, md)[..., None]) + t_([.55, .09, .04]) * (torch.exp(-(md / 5.5) ** 1.2) * .33)[..., None]
    return mix(mix(s, mix(s2, smoke, pl[..., None]), sky), P, k * sstep(.03, .4, sky))
def widest(q, las, los):
    r0, r1 = sorted(int((v - q.T.f) / q.T.e) for v in las); c0, c1 = sorted(int((v - q.T.c) / q.T.a) for v in los); sea = (q.z[r0:r1, c0:c1] <= .6).byte().cpu().numpy(); sx, sy = q.T.a * q.mx, -q.T.e * q.my; w = int(sea.shape[1] * sx / sy); sea = cv2.resize(sea, (w, sea.shape[0]), interpolation=cv2.INTER_NEAREST); sea = cv2.copyMakeBorder(sea, 1, 1, 1, 1, cv2.BORDER_CONSTANT, value=0); dt = cv2.distanceTransform(sea, cv2.DIST_L2, 5); y, x = np.unravel_index(dt.argmax(), dt.shape); say('open water', f'{dt.max() * sy / 1000:.1f} km to shore'); return q.T.f + (r0 + y) * q.T.e, q.T.c + (c0 + x / w * (c1 - c0)) * q.T.a
def comp_floe(s, sky, ctx):
    from dem import Dem
    s = ctx['G'](pick(ctx['hdr'], dirs(TH, torch.deg2rad(12 + ED.abs() * .76)), 0.)) * 1.0; s = mix(s, blur(s, 30), sstep(12, 0, ED)[..., None] * .8); ctx['horizon'] = s[(ED > 0) & (ED < 5)].mean(0) * 1.15 + t_([.004, .018, .016])
    s = s + t_([.006, .035, .028]) * torch.exp(-(ED.clamp(min=0) / 9))[..., None]; q = Dem('N69_00_E020_00', 'N69_00_E019_00', 'N69_00_E021_00'); la, lo = widest(q, (69.45, 69.92), (20.15, 20.85)); r = (ED[:, 0] > -.6) & (ED[:, 0] < 22); el = torch.linspace(22, -.6, int(r.sum()) * 2 + 1, device=D); el = torch.deg2rad((el[1:] + el[:-1]) / 2)
    o = q.view(la, lo, 3, 285, _th, el, near=1200, far=60000, lift=1.5, sun=(math.radians(62), math.radians(26))); H, W = o['alt'].shape; n = noise(H, W, 20, 3, 4)
    snow = sstep(56, 40, o['slope'] + (n - .5) * 16 - (o['lap'] / 20).clamp(-1, 1) * 9) * (.55 + .45 * sstep(60, 420, o['alt'] + (n - .5) * 260)); a = mix(t_([.035, .036, .042]), t_([.80, .83, .88]), snow[..., None])
    L = a / PI * (irr(ctx['sh'], o['n']) * 1.15 + ctx['esun'] * .8 * ((o['n'] @ F.normalize(t_([.79, .44, -.42]), dim=0)).clamp(min=0) * o['vis'])[..., None]); t = torch.exp(-o['dist'] / 30000)[..., None]
    P, k = place(L * t + ctx['horizon'] * (1 - t), o['hit'] * (o['alt'] > 2).float(), torch.ones(SW, dtype=torch.bool, device=D), r); return mix(s, P, k)
def comp_spire(s, sky, ctx):
    q = load_hdr('kiara_1_dawn'); loc = Local(q, .5); d = dirs(TH, torch.deg2rad((11 + ED.clamp(min=0) * .8).clamp(max=89))); p = shot(q, loc, d, 28.); p = p / lum(p)[(ED > 0) & (ED < 30)].mean() * .5 * t_([1.05, .98, 1.02]); g = lum(s); warm = torch.exp(-((TD - 60) / 60) ** 2)[..., None]
    return mix(s * (1 + .22 * warm * t_([1., .35, .2])), p, sstep(.1, .75, sky))
COMP = dict(fuji=comp_fuji, cinder=comp_cinder, floe=comp_floe, spire=comp_spire)
def light_floe(sun, es, env):
    d, _ = env_dirs(env.shape[1], env.shape[0]); y = d[..., 1:2]; g = torch.exp(-((y - .42) / .30) ** 2) * (d[..., 2:3] < .3)
    return F.normalize(t_([.62, .52, .40]), dim=0), t_([.62, .74, 1.0]) * 2.4, t_([.035, .055, .11]) * (1.2 - y.clamp(min=0)) + t_([.05, .34, .22]) * g
def light_cinder(sun, es, env): return F.normalize(t_([-.62, .55, .50]), dim=0), t_([1.75, .82, .52]) * 1.25, env * .85
def light_spire(sun, es, env): return F.normalize(t_([.72, .42, .42]), dim=0), t_([2.3, 1.55, 1.25]) * .95, env * t_([1.05, .95, 1.02])
def light_falls(sun, es, env): return F.normalize(t_([-.45, .78, .42]), dim=0), t_([3.0, 2.0, 1.05]), env * float(1.7 / lum(irr(project(env), UP)))
LIGHT = dict(floe=light_floe, cinder=light_cinder, spire=light_spire, falls=light_falls)

# ---------------------------------------------------------------- assembly
def shot(hdr, loc, d, yaw): return pick(hdr, d, yaw) * loc(d, yaw)
def rnd(x, n=3): return [round(float(v), n) for v in x]
def build(i):
    c = A[i]; hdr = load_hdr(c['pano']); say(i, c['pano']); loc = Local(hdr, c['ltm']); raw = shot(hdr, loc, dirs(TH, E), c['yaw']); mid = (ED > -8) & (ED < 32); G = Grade(c, float(.19 / torch.exp(torch.log(lum(raw)[mid] + 1e-5).mean()))); s = G(raw); info = dict(id=i)
    dep = torch.load(f'{WK}/depth/{c["pano"]}.pt'); sky = pick(dep['sky'].to(D).float()[..., None], dirs(TH, E), c['yaw']); l = torch.log(lum(raw) + 1e-4); l = (l - l.mean()) / l.std(); sky = sstep(.25, .75, guided(l, sky, 9, 4e-3)) * sstep(-2.5, -.5, ED)[..., None]; del raw, l
    sun, es, cap = find_sun(hdr, c['yaw']); es = G.light(es); ed, _ = env_dirs(256, 128); e4, _ = env_dirs(1024, 512); env = pick(hdr, e4, c['yaw']); env = env * (cap / lum(env).clamp(min=cap)); env = F.avg_pool2d(G.light(env).permute(2, 0, 1)[None], 4)[0].permute(1, 2, 0)
    if i in LIGHT: sun, es, env = LIGHT[i](sun, es, env)
    total = float(lum(irr(project(env), UP)) + lum(es) * sun[1].clamp(min=0)); q = min(max(total, c['E'][0]), c['E'][1]) / total; env, es = env * q, es * q; say('light', f'{total:.2f} x{q:.2f}')
    sh = project(env); say('sun', rnd(sun, 2), 'E', rnd(es, 2), 'sky E', rnd(irr(sh, UP), 2)); hor = s[(ED > 1) & (ED < 9) & (sky[..., 0] > .8)]; hor = hor.median(0)[0] if len(hor) > 500 else s[ED > 10].mean(0)
    ctx = dict(sun=sun, esun=es, sh=sh, horizon=hor, skylevel=float(lum(s)[sky > .8].mean()) if (sky > .8).any() else .5, G=G, info=info, hdr=hdr, loc=loc)
    if i in COMP: s = COMP[i](s, sky, ctx); say('composite')
    floor, ratio = ground(i, c, G, hdr, loc, sh, sun, es, info); mean = floor[RR < 9].mean(0); say('ground')
    z = s[:60].mean((0, 1)); s = mix(s, blur(s, 90), sstep(38, 46, ED)[..., None]); s = mix(s, z, sstep(43, 49.5, ED)[..., None])          # one calm colour above the strip
    if i in COMP:                                                                                    # reflections must show the new sky
        g = torch.stack([torch.atan2(ed[..., 0], -ed[..., 2]) / PI, 1 - (torch.asin(ed[..., 1]) - EL0) / (EL1 - EL0) * 2], -1)[None]; env = F.grid_sample(blur(s, 14).permute(2, 0, 1)[None], g, mode='bilinear', padding_mode='border', align_corners=False)[0].permute(1, 2, 0)
    env = mix(env, mean.expand_as(env), sstep(-.02, -.22, ed[..., 1])[..., None]); amb = irr(sh, UP)
    info.update(sun=rnd(sun, 4), esun=rnd(es), shade=rnd(amb / (amb + es * sun[1].clamp(min=0))), tile=c['size'], ground=rnd(mean), amb=[rnd(x) for x in project(env)], zenith=rnd(film(z)), horizon=rnd(film(ctx['horizon'])))
    # distance grid of the backdrop mesh: nearest surface wins, softened, never closer than 12 m
    gw, gh = 256, 65; gt = (torch.arange(gw, device=D) / gw * 2 - 1) * PI; ge = EL0 + torch.arange(gh, device=D) / (gh - 1) * (EL1 - EL0); ge2, _ = torch.meshgrid(ge, gt, indexing='ij')
    bt = ((torch.arange(gw * 6, device=D) + .5) / (gw * 6) * 2 - 1) * PI; be = EL0 + (torch.arange(gh * 6, device=D) + .5 - 3) / (gh * 6) * (EL1 - EL0) * gh / (gh - 1); be, bt = torch.meshgrid(be, bt, indexing='ij')
    q = pick(torch.cat([torch.log(dep['dist'].to(D).float()[..., None].clamp(1, 160)), dep['sky'].to(D).float()[..., None]], -1), dirs(bt, be), c['yaw']); ld = mix(q[..., 0], math.log(160.), sstep(.4, .7, q[..., 1]))
    if i == 'floe': ld = torch.full_like(ld, math.log(160.))
    m = -F.max_pool2d(F.pad(-ld[None, None], (9, 9, 0, 0), mode='circular'), (9, 13), stride=1, padding=(4, 6))[..., 9:-9]; m = F.avg_pool2d(F.pad(m, (9, 9, 0, 0), mode='circular'), (13, 13), stride=1, padding=(6, 6), count_include_pad=False)[..., 9:-9][0, 0]
    dist = torch.exp(F.avg_pool2d(torch.roll(m, 3, 1)[None, None], 6)[0, 0]).clamp(12, 160); low = ge2 < math.radians(-6.5 if i == 'bluff' else -1); dist = torch.where(low, torch.minimum(dist, 1.6 / torch.sin(-ge2).clamp(min=.01)), dist); np.save(f'{O}/arena/{i}-depth.npy', dist.cpu().numpy().astype(np.float32)); info['grid'] = [gw, gh]
    out, fo = srgb(film(s)), srgb(film(floor)); save(out, f'{O}/arena/{i}-sky.png'); save(fo, f'{O}/arena/{i}-floor.png'); save(srgb(ratio / 3), f'{O}/arena/{i}-detail.png'); np.save(f'{O}/arena/{i}-env.npy', env.cpu().numpy().astype(np.float32)); json.dump(info, open(f'{O}/arena/{i}.json', 'w'))
    look(i, out, fo, ratio, c, info); say(i, 'done'); del hdr, s; torch.cuda.empty_cache()
def look(i, sky, floor, ratio, c, info):
    """Four fight-camera views without parallax, to judge colour and scale."""
    w, h = 960, 540; f = .5 * h / math.tan(math.radians(19)); y, x = torch.meshgrid(-(torch.arange(h, device=D) + .5 - h / 2), torch.arange(w, device=D) + .5 - w / 2, indexing='ij'); rows = []; det = resize(ratio, 1024)
    for a in (0, 90, 180, 270):
        t = math.radians(a); fw, rt = t_([math.sin(t), 0, -math.cos(t)]), t_([math.cos(t), 0, math.sin(t)]); eye = -fw * 5.2 + t_([0, 1.35, 0]); d = F.normalize(fw * f + rt * x[..., None] + UP * y[..., None], dim=-1); q = -eye[1] / d[..., 1].clamp(max=-1e-4); p = eye + d * q[..., None]; r = torch.hypot(p[..., 0], p[..., 2]); far = F.normalize(eye + d * 60 - t_([0, 1.6, 0]), dim=-1)
        bg = F.grid_sample(sky.permute(2, 0, 1)[None], torch.stack([torch.atan2(far[..., 0], -far[..., 2]) / PI, 1 - (torch.asin(far[..., 1]) - EL0) / (EL1 - EL0) * 2], -1)[None], mode='bilinear', padding_mode='border', align_corners=False)[0].permute(1, 2, 0)
        fl = F.grid_sample(floor.permute(2, 0, 1)[None], torch.stack([p[..., 0] / GR, p[..., 2] / GR], -1)[None], mode='bilinear', padding_mode='border', align_corners=False)[0].permute(1, 2, 0); k = mix(tile_at(det, p[..., 0], p[..., 2], c['size']), 1., sstep(3, 11, q)[..., None])
        rows.append(mix(bg, srgb(lin(fl) * (1 + (k - 1) * info.get('mix', 1.))), (((d[..., 1] < 0) & (r < 12)).float() * sstep(11.8, 10.4, r))[..., None]))
    save(torch.cat([torch.cat(rows[:2], 1), torch.cat(rows[2:], 1)]), f'{O}/look/{i}.jpg', 86); save(torch.cat([resize(floor, 700), resize(det, 700).clamp(0, 2) / 2], 1), f'{O}/look/{i}_floor.jpg', 84)
if __name__ == '__main__':
    for i in (sys.argv[1:] or list(A)):
        try: build(i)
        except Exception:
            import traceback; traceback.print_exc(); say('FAILED', i); torch.cuda.empty_cache()
    say('ARENA_OK')
