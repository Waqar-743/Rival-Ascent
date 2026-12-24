"""Third look at six places, all on the processor: new ground without repeats, a real frozen lake, natural skies, sky lines for moving clouds.
python arena3.py [ids] -> out/arena/<id>-{sky,floor,detail}.png, -env.npy, -depth.npy, <id>.json + look sheets"""
from arena import *
import struct, zipfile
def GEN(s): return torch.Generator(device=D).manual_seed(s)
B = dict(
 falls=dict(ev=.32, ltm=.42, wb=(1.07, 1.0, .84), sat=1.08, con=1.12, tile='forest_floor', size=2.07, relief=.03, mix=.7, match=.4, ring='cobbles', E=(3.2, 4.2)),
 bluff=dict(tile='rock_08', size=1.5, relief=.03, mix=.5, keep=1),
 cinder=dict(tile='rock_ground', size=1.5, relief=.05, mix=.75, alb=.40, ring='none', con=1.14),
 spire=dict(ring='paint', mix=.7),
 floe=dict(pano='winter_lake_01', yaw=-94, tile='snow_02', size=2.0, relief=.05, mix=.42, ortho=1, ring='none', E=(1.9, 2.3)),
 harvest=dict(tile='dirt_floor', size=2.07, relief=.03, mix=.8, match=.35, ring='tawara', keep=1),
)
# ---------------------------------------------------------------- tools
def band(im, th, e, yaw):
    """Lookup in a sky picture that covers -20 to 60 degrees."""
    W = im.shape[1]; p = torch.cat([im[:, -2:], im, im[:, :2]], 1)[None, None].float(); u = (th / (2 * PI) + .5 + yaw / 360) % 1; v = (60 - torch.rad2deg(e)) / 80
    return F.grid_sample(p, torch.stack([(u * W + 2) / (W + 4) * 2 - 1, v * 2 - 1], -1)[None], mode='bilinear', padding_mode='border', align_corners=False)[0, 0]
def hextile(img, size, cell=None, seed=0, sharp=7., x=None, z=None):
    """Three shifted copies blended on a triangle grid, so the repeat of a scan never shows."""
    x, z = GX if x is None else x, GZ if z is None else z; cell = cell or size * .42; a, b = x / cell - z / cell * .57735, z / cell * 1.1547; ia, ib = torch.floor(a), torch.floor(b); fa, fb = a - ia, b - ib; up = fa + fb < 1; ia, ib = ia.long(), ib.long(); tab = torch.rand(61, 61, 2, device=D, generator=GEN(seed)) * size; out = tot = 0
    for di, dj, w in ((torch.where(up, 0, 1), torch.where(up, 0, 1), (1 - fa - fb).abs()), (1, 0, torch.where(up, fa, 1 - fb)), (0, 1, torch.where(up, fb, 1 - fa))):
        o = tab[(ia + di) % 61, (ib + dj) % 61]; w = (w.clamp(min=0) ** sharp)[..., None]; out = out + tile_at(img, x + o[..., 0], z + o[..., 1], size) * w; tot = tot + w
    return out / tot
def cells(x, z, size, seed, jit=.85):
    """Plates of cooled crust: distance to the nearest crack (metres) and a random number for every plate."""
    u, v = x / size, z / size; iu, iv = torch.floor(u), torch.floor(v); fu, fv = u - iu, v - iv; iu, iv = iu.long(), iv.long(); tab = torch.rand(97, 97, 3, device=D, generator=GEN(seed)); best = torch.full_like(x, 9.); mx, mz = torch.zeros_like(x), torch.zeros_like(x); gi, gj = torch.zeros_like(iu), torch.zeros_like(iu)
    def at(ci, cj): t = tab[(iu + ci) % 97, (iv + cj) % 97]; return ci + .5 + (t[..., 0] - .5) * jit - fu, cj + .5 + (t[..., 1] - .5) * jit - fv
    for dj in (-1, 0, 1):
        for di in (-1, 0, 1): rx, rz = at(di, dj); d = rx * rx + rz * rz; on = d < best; best = torch.where(on, d, best); mx, mz = torch.where(on, rx, mx), torch.where(on, rz, mz); gi, gj = torch.where(on, di, gi), torch.where(on, dj, gj)
    edge = torch.full_like(x, 9.)
    for dj in range(-2, 3):
        for di in range(-2, 3):
            if (di or dj) and abs(di) + abs(dj) < 4: rx, rz = at(gi + di, gj + dj); ex, ez = rx - mx, rz - mz; n = torch.sqrt(ex * ex + ez * ez); edge = torch.where(n > 1e-4, torch.minimum(edge, (.5 * (mx + rx) * ex + .5 * (mz + rz) * ez) / n.clamp(min=1e-4)), edge)
    return edge * size, tab[(iu + gi) % 97, (iv + gj) % 97, 2]
def lit_pair(name, size, relief, L, albedo=1.):
    lit = lit_tile(name, size, relief, L['sh'], L['sun'], L['es'], albedo); m = max(8, round(size / PX)); low = resize(lit, m); return low, (lit / upscale(low, 2048).clamp(min=1e-5)).clamp(0, 3), lit.mean((0, 1))
def border(base, L, kind):
    """Stones, straw or paint at r = 6 m."""
    h, idm = ring_shapes(kind); flat = L['flat']
    if h.max() > 0:
        N = slope_n(h); on = sstep(.004, .016, h)[..., None]; vis = heights(blur(h[..., None], 1)[..., 0], PX, L['sun'], 24)[..., None]; g = GEN(4); n = int(idm.max()) + 1; j = .012 if kind == 'tawara' else .05
        tint = .76 + .42 * torch.rand(n, 1, device=D, generator=g) + j * torch.randn(n, 3, device=D, generator=g); off = (torch.rand(n, 2, device=D, generator=g) * 9)[idm]
        if kind == 'tawara': a = straw(RR * AA, RR) * t_([1.05, 1.0, .92])
        else:
            a = tile_at(flat_tile('rock_face', 1.4), RR * AA + off[..., 0], RR + off[..., 1], 1.4); a = lum(a) / lum(a).mean() * t_({'curb': (.30, .29, .265), 'cobbles': (.27, .245, .21), 'white': (.72, .70, .66)}[kind])
            a = mix(a, a * t_([.60, .74, .40]), (sstep(.52, .75, noise(GN, GN, 60, 9)) * {'curb': .75, 'cobbles': .55, 'white': 0}[kind])[..., None])
        a = a * tint[idm]; occ = 1 / (1 + 14 * (blur(h[..., None], 5) * 2.2 - h[..., None]).clamp(min=0)); e_ = irr(L['sh'], N) * (.55 + .45 * (h / h.max())[..., None] ** .5) + L['es'] * (N @ L['sun']).clamp(min=0)[..., None] * vis
        base = mix(base * occ * mix(1., mix(irr(L['sh'], UP) / flat.clamp(min=1e-5), 1., vis), .9), a / PI * e_, on); L['info']['ringw'] = .13 if kind == 'tawara' else .2
    if kind == 'chalk': k = sstep(.085, .05, (RR - 6).abs() + (noise(GN, GN, 9, 2) - .5) * .05) * (.45 + .55 * sstep(.35, .55, noise(GN, GN, 14, 6))); base = mix(base, t_([.78, .78, .75]) / PI * flat, (k * .82)[..., None])
    if kind == 'paint':                                              # worn road paint, the asphalt shows through
        k = sstep(.112, .10, (RR - 6).abs()) * (.35 + .65 * sstep(.30, .52, noise(GN, GN, 5, 2, 3) * .5 + noise(GN, GN, 46, 6) * .5)); base = mix(base, t_([.70, .69, .66]) / PI * flat * (.85 + .3 * noise(GN, GN, 24, 8))[..., None], (k * .86)[..., None])
    return base
# ---------------------------------------------------------------- ground
def drift_to(base, mean, L, c, amount):
    """Near the rim the ground takes on the colours of the real ground outside."""
    th = ((torch.arange(720, device=D) + .5) / 720 * 2 - 1) * PI; col = torch.stack([L['G'](shot(L['hdr'], L['loc'], dirs(th, torch.full_like(th, -math.atan(1.6 / q))), c['yaw'])) for q in (9.5, 10.5, 11.5, 13, 15)]).median(0)[0]
    col = blur(torch.cat([col] * 3)[None].expand(9, -1, -1).contiguous(), 26)[4, 720:1440]; k = (col / mean).clamp(.35, 2.); q = torch.cat([k, k[:1]]); f = ((AA / (2 * PI) + .5) * 720 - .5) % 720; j = f.long().clamp(0, 719); k = mix(q[j], q[j + 1], (f - j)[..., None])
    return base * (1 + (k - 1) * (amount * sstep(6.6, 11.4, RR + (noise(GN, GN, 260, 3) - .5) * 3))[..., None])
def g_falls(c, L):
    a, ratio, m = lit_pair(c['tile'], c['size'], c['relief'], L); b, _, mb = lit_pair('brown_mud_leaves_01', 2.6, .05, L); n = noise(GN, GN, 210, 71, 5); inn = hextile(a, c['size'], seed=1) * (.86 + .28 * noise(GN, GN, 170, 5))[..., None]; out = hextile(b, 2.6, seed=2) * float(lum(m) / lum(mb)) * .8
    k = sstep(6.5, 8.6, RR + (n - .5) * 4.2); base = mix(inn, out, k[..., None]); damp = sstep(.56, .70, noise(GN, GN, 240, 77, 5)) * sstep(4.5, 8, RR); return drift_to(base * (1 - .3 * damp)[..., None], m, L, c, c['match']), lit_pair('dirt_floor', c['size'], .03, L)[1]
def g_harvest(c, L):
    a, ratio, m = lit_pair(c['tile'], c['size'], c['relief'], L, .92); b, _, mb = lit_pair('grass_path_2', 1.7, .04, L); n = noise(GN, GN, 150, 61, 5); inn = hextile(a, c['size'], seed=3) * (.86 + .28 * noise(GN, GN, 200, 5))[..., None]; inn = inn * t_([.70, .82, 1.08]); out = hextile(b, 1.7, seed=4); t = lum(out) / lum(mb); out = drift_to(out * t_([.80, 1.0, .52]) * 1.05, mb * t_([.80, 1.0, .52]), L, c, .85)
    k = sstep(6.5, 8.5, RR + (n - .5) * 4.2); k = sstep(.40, .60, k + (t[..., 0] - 1) * .30 + (noise(GN, GN, 22, 62, 3) - .5) * .7); return mix(inn, out, (k * .96)[..., None]), ratio
def g_cinder(c, L):
    a, ratio, m = lit_pair(c['tile'], c['size'], c['relief'], L, c['alb']); warp = lambda s, w, k: (noise(GN, GN, w, s, 4) - .5) * k
    x, z = GX + warp(81, 120, .9) + warp(82, 26, .16), GZ + warp(83, 120, .9) + warp(84, 26, .16); d1, r1 = cells(x, z, 1.25, 11); d2, r2 = cells(x + 3, z + 7, .42, 12)
    ang = r1 * 2 * PI; tilt = F.normalize(torch.stack([torch.cos(ang) * .20, torch.ones_like(ang), torch.sin(ang) * .20], -1), dim=-1); ang2 = r2 * 2 * PI; tilt2 = F.normalize(torch.stack([torch.cos(ang2) * .10, torch.ones_like(ang), torch.sin(ang2) * .10], -1), dim=-1)
    sh = lambda N: (irr(L['sh'], N) + L['es'] * (N @ L['sun']).clamp(min=0)[..., None]) / L['flat']
    crust = hextile(a, c['size'], seed=5); p, _, _ = lit_pair('dry_ground_01', 4., .05, L, .16); plate = hextile(p, 4., seed=6); gravel = sstep(.50, .64, noise(GN, GN, 300, 85, 5))[..., None]
    base = mix(plate * t_([.94, .92, 1.0]) * sh(tilt) * sh(tilt2) * (.72 + .56 * r1)[..., None] * (.86 + .28 * r2)[..., None], crust, gravel * .85)
    seam = 1 - .72 * torch.exp(-(d1 / .035) ** 2) - .45 * torch.exp(-(d2 / .016) ** 2) * (1 - gravel[..., 0]); base = base * seam.clamp(.12, 1)[..., None]
    n = noise(GN, GN, 330, 41, 4); heat = sstep(.47, .68, n) * sstep(5.4, 7.6, RR + (n - .5) * 2); ring = (RR - 6 + (noise(GN, GN, 44, 8, 3) - .5) * .34).abs(); fine = noise(GN, GN, 30, 9, 3)
    w1 = .004 + .034 * heat * (.4 + fine); w2 = .002 + .010 * heat * fine; w0 = .012 + .026 * fine
    glow = lambda d, w, k: k[..., None] * (t_([9., 2.5, .30]) * torch.exp(-(d / w) ** 2)[..., None] + t_([3.0, .42, .035]) * torch.exp(-(d / (w * 2.6)) ** 2)[..., None] * .55 + t_([1.0, .10, .012]) * torch.exp(-d / (.05 + w * 3))[..., None] * .16)
    ember = .05 * sstep(.62, .8, noise(GN, GN, 120, 47, 3)); return base * 1.22 + glow(d1, w1, (heat * .8 + ember).clamp(0, 1)) + glow(d2, w2, heat * .5) + glow(ring, w0, .5 + .4 * fine), ratio
ROCK = [(-180, 3.9), (-150, 5.2), (-120, 5.2), (-90, 4.4), (-60, 4.0), (-30, 3.2), (0, 4.4), (30, 4.4), (60, 4.6), (90, 5.6), (120, 7.0), (150, 7.4), (180, 3.9)]
def g_bluff(c, L):
    """The photographed rock, blown up so the whole ring and the crowd stand on it."""
    q = np.interp(np.arange(-180, 181), *zip(*ROCK)); q = np.convolve(np.concatenate([q[-41:-1], q, q[1:41]]), np.hanning(41) / np.hanning(41).sum(), 'same')[40:-40]; t = torch.rad2deg(AA) + 180; j = t.long().clamp(0, 359); q = t_(q.tolist()); R = mix(q[j], q[j + 1], t - j)
    s = 11.3 / (R + (noise(GN, GN, 120, 91, 3) - .5) * .5); base = L['G'](shot(L['hdr'], L['loc'], F.normalize(torch.stack([GX, -1.6 * s, GZ], -1), dim=-1), c['yaw'])); lit = lit_pair(c['tile'], c['size'], c['relief'], L); return base * 1.04, lit[1]
def g_spire(c, L):
    base = L['G'](shot(L['hdr'], L['loc'], F.normalize(torch.stack([GX, torch.full_like(GX, -1.6), GZ], -1), dim=-1), c['yaw'])); return base, lit_pair(c['tile'], c['size'], c['relief'], L)[1]
def g_floe(c, L):
    d = F.normalize(torch.stack([GX, torch.full_like(GX, -1.6), GZ], -1), dim=-1); base = L['snow'](d); far = sstep(.7, 1.5, RR + (noise(GN, GN, 60, 3) - .5) * .5)[..., None]; base = mix(torch.roll(base, (int(2.3 / PX), int(1.7 / PX)), (0, 1)), base, far)
    q = RR + (noise(GN, GN, 100, 52, 4) - .5) * .30; h = .055 * torch.exp(-((q - 6.08) / .10) ** 2) - .06 * torch.exp(-((q - 5.86) / .085) ** 2) + (noise(GN, GN, 16, 53, 3) - .5) * .03 * torch.exp(-((q - 5.97) / .22) ** 2); N = slope_n(blur(h[..., None], 1.5)[..., 0]); k = (irr(L['sh'], N) + L['es'] * (N @ L['sun']).clamp(min=0)[..., None]) / L['flat']
    tramp = 1 - .10 * sstep(5.9, 4.8, RR) * (.4 + 1.2 * noise(GN, GN, 26, 54, 3)); L['info']['ringw'] = .05; ra = lum(lit_pair(c['tile'], c['size'], c['relief'], L)[1]).clamp(.6, 1.5).expand(-1, -1, 3); return base * mix(1., k, .9).clamp(.35, 1.7) * tramp[..., None], ra
GROUND = dict(falls=g_falls, harvest=g_harvest, cinder=g_cinder, bluff=g_bluff, spire=g_spire, floe=g_floe)
# ---------------------------------------------------------------- skies
_T = None
def rough(x, y, period, seed=0):
    """Endless fractal relief in world metres: value and slopes, for rock and snow finer than the terrain data."""
    global _T
    if _T is None:
        n = 1024; f = torch.sqrt((torch.fft.fftfreq(n, device=D)[:, None] * n) ** 2 + (torch.fft.rfftfreq(n, device=D)[None] * n) ** 2).clamp(min=1); h = torch.fft.irfft2(torch.fft.rfft2(torch.randn(n, n, device=D, generator=GEN(5))) * f ** -1.75 * (f > 2)); h = h / h.std(); gx, gy = (torch.roll(h, -1, 1) - torch.roll(h, 1, 1)) / 2, (torch.roll(h, -1, 0) - torch.roll(h, 1, 0)) / 2; k = torch.sqrt((gx ** 2 + gy ** 2).mean()); _T = torch.stack([h, gx / k, gy / k], -1)
    return tile_at(_T, x + seed * 311., y + seed * 173., period).unbind(-1)
def matte(raw, sky, r=13):
    """Finds the exact ridge: near the rough border every pixel is judged by the colours of the sure sky and the sure land around it."""
    l = torch.log(lum(raw) + 1e-4); er = lambda m: 1 - F.max_pool2d((1 - m).permute(2, 0, 1)[None], (2 * r + 1, 2 * r + 1), stride=1, padding=r)[0].permute(1, 2, 0); cs, ch = er((sky > .9).float()), er((sky < .1).float()); far = lambda m: blur(l * m, 26) / blur(m, 26).clamp(min=1e-4); ok = (blur(cs, 26) > 2e-3) & (blur(ch, 26) > 2e-3); ms, mh = far(cs), far(ch); d = ms - mh; t = sstep(.38, .72, (l - mh) / torch.where(d.abs() < .2, torch.full_like(d, .2), d)); t = torch.where(ok & (d > .25), t, sky); return torch.where(cs > .5, torch.ones_like(t), torch.where(ch > .5, torch.zeros_like(t), t))
def clean_edge(s, sky, r=3):
    """Hill colours without the bright rim that the old sky left on them."""
    m = F.max_pool2d(sky.permute(2, 0, 1)[None], 2 * r + 1, stride=1, padding=r)[0].permute(1, 2, 0); w = (m < .06).float(); inp = blur(s * w, r * 1.6) / blur(w, r * 1.6).clamp(min=1e-3); return mix(s, inp, sstep(.02, .3, m) * (blur(w, r * 1.6) > 1e-3).float())
def moon(at, size, tilt=25):
    im = cv2.imread(f'{S}/moon.jpg')[..., ::-1].copy(); m = lin(torch.from_numpy(im).to(D).float() / 255); m = blur(lum(m), .6)[..., 0]; H, W = m.shape; dx, dy = (TD - at[0]) * torch.cos(E) / (size / 2), (ED - at[1]) / (size / 2); a = math.radians(tilt); dx, dy = dx * math.cos(a) - dy * math.sin(a), dx * math.sin(a) + dy * math.cos(a); r2 = dx * dx + dy * dy
    y = dy.clamp(-1, 1); lon = torch.asin((dx / torch.sqrt((1 - y * y).clamp(min=1e-4))).clamp(-1, 1)); lat = torch.asin(y); v = F.grid_sample(m[None, None], torch.stack([lon / PI, -lat / PI * 2], -1)[None], mode='bilinear', align_corners=False)[0, 0]; return (v / m.mean()) ** 1.25, sstep(1.03, .95, torch.sqrt(r2)), torch.sqrt(r2)
def s_cinder(s, sky, ctx):
    from dem import Dem
    s = clean_edge(s, sky); q = Dem('N13_00_E123_00'); la, lo = 13.193, 123.655; c, r, th, el = window(58, -1.5, 24); o = q.view(la, lo, 30, bearing(la, lo, 13.2572, 123.6856), th, el, near=900, lift=.95); H, W = o['alt'].shape
    r1, r2 = rough(o['x'], o['y'], 4200.), rough(o['x'], o['y'], 1100., 2); hd = math.radians(bearing(la, lo, 13.2572, 123.6856)); X0, Y0 = (123.6856 - lo) * 111320 * math.cos(math.radians(13.2572)), (13.2572 - la) * 111320; ph, rr = torch.atan2(o['y'] - Y0, o['x'] - X0), torch.hypot(o['x'] - X0, o['y'] - Y0); wv = r1[0] * .035; g1, g2 = rough((ph + wv) * 4200, rr * .10, 2600., 4), rough((ph + wv * .6) * 4200, rr * .22, 760., 6); deep = sstep(150, 1500, rr); gp = (.62 * g1[1] + .34 * g2[1]) * deep; ge, gn = .10 * r1[1] + .16 * r2[1] - gp * torch.sin(ph), .10 * r1[2] + .16 * r2[2] + gp * torch.cos(ph); o['n'] = F.normalize(o['n'] - torch.stack([ge * math.cos(hd) - gn * math.sin(hd), torch.zeros_like(ge), -(ge * math.sin(hd) + gn * math.cos(hd))], -1), dim=-1); a = mix(t_([.026, .022, .024]), t_([.074, .056, .054]), (.46 + .14 * r1[0] + .12 * r2[0] + .20 * g1[0] + .10 * g2[0]).clamp(0, 1)[..., None]) * (1 - .55 * (o['lap'] / 14).clamp(-1, 1) + .22 * g1[0] + .12 * g2[0])[..., None].clamp(.38, 1.7); L = a / PI * (irr(ctx['sh'], o['n']) * 1.5 + ctx['esun'] * (o['n'] @ ctx['sun']).clamp(min=0)[..., None] * .8)
    run = lava2(q, 13.2572, 123.6856, la, lo, o['x'], o['y']); t = torch.exp(-o['dist'] / 26000)[..., None]
    L = (L + (blur(run[..., None], 30) * 1.6 + blur(run[..., None], 9) * .5) * t_([1.0, .12, .018])) * t + ctx['horizon'] * .55 * (1 - t) + t_([8., 1.35, .13]) * (run * (.6 + .8 * noise(H, W, 6, 7, 3)))[..., None] ** 1.3
    P, k = place(L, o['hit'], c, r, 58); top = (k[:, SW // 2 - 12:SW // 2 + 12, 0] > .5).any(1).nonzero(); summit = float(ED[int(top[0]), 0]) if len(top) else 14.; say('summit at', summit)
    y = ED - summit; pn = noise(SH, SW, 170, 9, 7, gain=.6); dr = 9.5 * (y / 16).clamp(min=0) ** 1.15; wd = 1.1 + 5.8 * (y / 14).clamp(min=0) ** .75; q_ = ((TD - dr) + (pn - .5) * 9) / wd; pl = (sstep(1.25, .35, q_.abs()) * sstep(-.5, .4, y) * sstep(36, 14, y) * (.62 + .9 * pn)).clamp(0, .97)
    lit = torch.roll(pn, (9, -14), (0, 1)); smoke = ctx['horizon'] * (.08 + .42 * (pn - lit + .42).clamp(0, 1))[..., None] + t_([3.4, .48, .06]) * (torch.exp(-y.clamp(min=0) / 2.2) * (.35 + pn))[..., None]
    v, disc, md = moon((-21., 14.5), 5.0); limb = (1 - .35 * (md.clamp(0, 1)) ** 3); s2 = mix(s, t_([1.25, .33, .17]) * (.62 * v * limb)[..., None] + s * .12, disc[..., None]) + t_([.60, .10, .045]) * (torch.exp(-((md - .9).clamp(min=0) / 1.5)) * (1 - disc) * .34)[..., None]
    veil = sstep(.45, .8, noise(SH, SW, 420, 33, 6))[..., None]; s2 = mix(s2, s * 1.05, veil * .35 * disc[..., None]); s = mix(mix(s, mix(s2, smoke, pl[..., None]), sky), P, k * sstep(.03, .4, sky))
    # the valley floor: cooled lava as far as the eye can see, with glowing seams that follow the ground
    low = sstep(1.2, -2.2, ED)[..., None] * (1 - sky); s = mix(s, mix(lum(s), s, .55) * t_([.62, .56, .56]), low); i0 = int((ED[:, 0] > -.75).sum()); rows = SH - i0; k = 3; e = EL1 - (i0 + (torch.arange(rows * k, device=D) + .5) / k) / SH * (EL1 - EL0); e2, t2 = torch.meshgrid(e, TH[0], indexing='ij'); d = 1.6 / torch.tan(-e2); x, z = d * torch.sin(t2), -d * torch.cos(t2); fp = (d * d / 1.6 * (EL1 - EL0) / SH).clamp(min=.004)
    wx, wz = x + 1.3 * torch.sin(z * .55 + 1) + .5 * torch.sin(z * 1.7 + x * .6), z + 1.3 * torch.sin(x * .5) + .5 * torch.sin(x * 1.9 - z * .5); d1, r1 = cells(wx, wz, 2.1, 21); d2, _ = cells(wx + 9, wz, .8, 22); u = noise(700, SW, 330, 23, 4); lg = (torch.log(d.clamp(min=5) / 5) / math.log(40) * 699).long().clamp(0, 699); big = torch.gather(u, 0, lg); heat = sstep(.50, .70, big - .05 * (d / 30).clamp(0, 2)) * sstep(9.6, 11.5, d) * torch.exp(-(d - 11).clamp(min=0) / 17)
    g = lambda dd, w: (w / (w + fp * .6)) * torch.exp(-(dd / (w + fp * .6)) ** 2); hot = (g(d1, .055) + .6 * g(d2, .022)) * heat; glow = F.interpolate(hot[None, None], size=(rows, SW), mode='area')[0, 0]; s[i0:] += (t_([7., 1.5, .15]) * glow[..., None] ** 1.1 + blur(glow[..., None], 5) * t_([1.3, .15, .015])) * (1 - sky[i0:]); return s
def lava2(q, la0, lo0, la, lo, X, Y, res=8., size=1500):
    """Molten streams that run down the steepest gullies of the real mountain."""
    mx, my = 111320 * math.cos(math.radians(la0)), 111320.; g = np.random.default_rng(3); pic = np.zeros((size, size), np.float32); vx, vy = (lo - lo0) * mx, (la - la0) * my; toward = math.atan2(vx, vy)
    for n in range(34):
        big = n < 9; a = toward + (g.uniform(-.75, .75) if big else g.normal() * .8); r0 = g.uniform(300, 420); x, y = r0 * math.sin(a), r0 * math.cos(a); dx, dy = math.sin(a), math.cos(a); cv2.line(pic, (int(size * 8 + math.sin(a) * 60 / res * 16), int(size * 8 + math.cos(a) * 60 / res * 16)), (int((x / res + size / 2) * 16), int((y / res + size / 2) * 16)), 1., 5 if big else 2, cv2.LINE_AA, 4); Ln = g.uniform(2400, 5600) if big else g.uniform(500, 1700); done = 0.; w0 = g.uniform(4.0, 7.5) if big else g.uniform(1.2, 3.0)
        while done < Ln:
            _, gx, gy, _ = q.at(t_([la0 + y / my]), t_([lo0 + x / mx]))[:, 0].tolist(); m = math.hypot(gx, gy) + 1e-6; dx, dy = .80 * dx - .20 * gx / m + g.normal() * .07, .80 * dy - .20 * gy / m + g.normal() * .07; k = 16 / (math.hypot(dx, dy) + 1e-6); x2, y2 = x + dx * k, y + dy * k; p = lambda u, v: (int((u / res + size / 2) * 16), int((v / res + size / 2) * 16)); f = 1 - done / Ln
            cv2.line(pic, p(x, y), p(x2, y2), float(.25 + .75 * f), max(1, round(w0 * (.35 + .65 * f))), cv2.LINE_AA, 4); x, y = x2, y2; done += 16
    t = torch.from_numpy(pic).to(D)[None, None]; X2, Y2 = X - (lo0 - lo) * mx, Y - (la0 - la) * my; grid = torch.stack([X2 / res / size * 2, Y2 / res / size * 2], -1)[None]; return torch.maximum(F.grid_sample(t, grid, mode='bilinear', align_corners=False)[0, 0], sstep(240, 60, torch.hypot(X2, Y2))).clamp(0, 1)
def s_spire(s, sky, ctx):
    q = load_hdr('kiara_1_dawn'); loc = Local(q, .5); d = dirs(TH, torch.deg2rad((9 + ED.clamp(min=0) * .8).clamp(max=89))); p = shot(q, loc, d, 28.); l = lum(p); pat = (l / blur(l, 240)).clamp(.6, 1.7); hue = mix(1., (p / l.clamp(min=1e-6)), .30); e = ED.clamp(0, 50)[..., None]; warm = torch.exp(-((TD - 25) / 95) ** 2)[..., None]
    lowc, midc, topc = mix(t_([.86, .80, .80]), t_([1.10, .84, .66]), warm), t_([.62, .70, .84]), t_([.30, .44, .72]); g = mix(mix(lowc, midc, sstep(1, 17, e)), topc, sstep(12, 46, e)); g = g * mix(1., pat, .9) * hue; s = clean_edge(s, sky, 2)
    strip = sstep(.62, .78, lum(s)) * ((TD.abs() - 172).abs() < 9).float()[..., None] * (ED > 2).float()[..., None] * (1 - sky); s = mix(s, s * .5, blur(strip, 2)); return mix(s * (1 + .16 * warm * t_([1., .45, .15])), g, sstep(.1, .75, sky))
def night_sky():
    """The Milky Way over the desert, cooled down and thinned towards the horizon."""
    q = load_hdr('rogland_clear_night'); d = dirs(TH, torch.deg2rad(25 + ED.abs() * .6)); n = pick(q, d, 0.); del q; med = torch.quantile(lum(n)[::9, ::9].flatten(), .5); n = n / med; star = (lum(n) - 2.6).clamp(min=0); body = blur(n.clamp(max=2.6), 1.2); e = ED.clamp(min=0)[..., None]
    base = body * mix(t_([.0062, .0112, .0230]), t_([.010, .0235, .0330]), torch.exp(-e / 13)); return base * (1 + 1.2 * torch.exp(-e / 7)) + star * t_([.012, .0135, .017]) * mix(1., n / lum(n).clamp(min=1e-5), .5) * sstep(.5, 9, e)
PEAKS = dict(teton=(('N43_00_W111_00', 'N44_00_W111_00', 'N43_00_W110_00', 'N44_00_W110_00'), 43.905, -110.672, 248., 1.45, 42000), lofoten=(('N68_00_E014_00', 'N68_00_E013_00', 'N68_00_E015_00'), 68.06, 14.35, 338., 2.3, 60000))
def peaks(ctx, key, moonto, r_=None):
    from dem import Dem
    tiles, la, lo, head, lift, reach = PEAKS[key]; q = Dem(*tiles); r = (ED[:, 0] > -.6) & (ED[:, 0] < 22); n2 = int(r.sum()) * 2; el = torch.linspace(22, -.6, n2 + 1, device=D); el = torch.deg2rad((el[1:] + el[:-1]) / 2); az = math.atan2(float(moonto[0]), -float(moonto[2]))
    o = q.view(la, lo, 3, head, TH[0], el, near=1500, far=70000., lift=lift, sun=(az, math.asin(float(moonto[1])))); H, W = o['alt'].shape; r1, r2 = rough(o['x'], o['y'], 5200.), rough(o['x'], o['y'], 1300., 3); n = (.5 + .22 * r1[0] + .10 * r2[0]).clamp(0, 1); ge, gn = .30 * r1[1] + .26 * r2[1], .30 * r1[2] + .26 * r2[2]; hr = math.radians(head); near_ = torch.exp(-o['dist'] / 30000); o['n'] = F.normalize(o['n'] - torch.stack([(ge * math.cos(hr) - gn * math.sin(hr)), torch.zeros_like(ge), -(ge * math.sin(hr) + gn * math.cos(hr))], -1) * near_[..., None], dim=-1); o['slope'] = torch.rad2deg(torch.acos(o['n'][..., 1].clamp(-1, 1))) * .55 + o['slope'] * .45; base_alt = float(q.at(t_([la]), t_([lo]))[0, 0]); up = o['alt'] - base_alt
    snow = sstep(49, 36, o['slope'] + (n - .5) * 22 - (o['lap'] / 16).clamp(-1, 1) * 10) * (.72 + .28 * sstep(30, 500, up + (n - .5) * 300)); a = mix(t_([.050, .053, .062]) * (.6 + .8 * n)[..., None], t_([.80, .84, .90]) * (.88 + .24 * n)[..., None], snow[..., None])
    direct = (o['n'] @ moonto).clamp(min=0) * o['vis']; L = a / PI * (t_([.20, .29, .46]) + t_([.72, .88, 1.15]) * direct[..., None] * 1.15); t = torch.exp(-o['dist'] / reach)[..., None]; hz = ctx['horizon']; return L * t + hz * (1 - t), o['hit'] * (up > 4).float(), r
def s_floe(s, sky, ctx):
    top = night_sky(); hz = top[(ED > .5) & (ED < 4)].median(0)[0] * 1.5 + t_([.006, .016, .018]); ctx['horizon'] = hz; L, hit, r = peaks(ctx, os.environ.get('PEAKS', 'teton'), ctx['sun']); P, k = place(L, hit, torch.ones(SW, dtype=torch.bool, device=D), r); top = mix(top, P, k); ctx['above'] = 1 - k
    mist = torch.exp(-((ED - .1) / 1.0) ** 2)[..., None] * (.5 + .5 * noise(SH, SW, 260, 5, 5))[..., None]; fog = t_([.105, .150, .212]); top = mix(top, fog, mist * .80)
    e = ED[..., None]; snow = mix(s, fog, (torch.exp((e + .3).clamp(max=0) / 1.3) * .70)); out = mix(snow, top, sstep(-.40, -.05, e + (noise(SH, SW, 40, 6, 3)[..., None] - .5) * .15))
    # a lead of open water in front of the mountains, where the orca lives
    nz = noise(SH, SW, 90, 14, 5)[0:1].expand(SH, -1); ns = noise(64, SW, 46, 15, 4)[31:32].expand(SH, -1); rip = F.interpolate(noise(SH, SW // 16, 4, 16, 2)[None, None], size=(SH, SW), mode='bilinear')[0, 0]; f = (1 - (TD / 27.).abs() ** 3).clamp(min=0) ** .5; hi, lo = -2.02 + (nz - .5) * .45 - .85 * (1 - f), -2.9 - 1.1 * f + (nz - .5) * 1.1 + (ns - .5) * .42; w = (sstep(0, .06, hi - ED) * sstep(0, .06, ED - lo) * (f > .02).float())[..., None]
    mir = -ED * 1.9 + .6; jj = ((math.degrees(EL1) - mir - 1.5 * (rip - .5)) / math.degrees(EL1 - EL0) * SH).long().clamp(0, SH - 1); refl = blur(torch.gather(out, 0, jj[..., None].expand(-1, -1, 3)), 1.); depth_ = ((hi - ED) / (hi - lo).clamp(min=.05)).clamp(0, 1)[..., None]
    water = refl * mix(.62, .34, depth_) + t_([.002, .012, .013]); water = mix(water, t_([.055, .125, .165]), torch.exp(-((hi - ED) / .07).clamp(min=0) ** 2)[..., None] * .8); rim = torch.exp(-(((ED - lo) / .10)) ** 2)[..., None] * (f > .02).float()[..., None]; lip = torch.exp(-(((ED - hi - .05) / .07)) ** 2)[..., None] * (f > .02).float()[..., None]; ctx['info']['lead'] = [27, -2.0, -4.0]
    out = out * (1 + .55 * rim * (1 - w)) * (1 + .35 * lip * (1 - w)); return mix(out, water, w)
SKY = dict(cinder=s_cinder, spire=s_spire, floe=s_floe)
# ---------------------------------------------------------------- light
def l_floe(sun, es, env):
    d, _ = env_dirs(env.shape[1], env.shape[0]); y = d[..., 1:2]; g = torch.exp(-((y - .40) / .28) ** 2) * sstep(.45, -.55, d[..., 2:3]); return F.normalize(t_([.66, .52, .557]), dim=0), t_([.70, .82, 1.0]) * 2.3, t_([.045, .070, .125]) * (1.25 - y.clamp(min=0)) + t_([.05, .34, .24]) * g
def l_spire(sun, es, env): return F.normalize(t_([.66, .46, .50]), dim=0), t_([2.35, 1.80, 1.35]) * .95, env * t_([1.0, .97, 1.0])
def l_falls(sun, es, env): return F.normalize(t_([-.45, .76, .47]), dim=0), t_([2.9, 2.25, 1.45]), env * float(1.75 / lum(irr(project(env), UP)))
def l_cinder(sun, es, env): return F.normalize(t_([-.62, .55, .50]), dim=0), t_([1.75, 1.0, .74]) * 1.25, mix(lum(env), env, .75) * .9
LIGHT3 = {**LIGHT, 'cinder': l_cinder, 'floe': l_floe, 'spire': l_spire, 'falls': l_falls}
def day_for_night(hdr):
    """Snow photographed at sunset, printed as a clear night."""
    d, _ = env_dirs(2048, 1024); l = lum(pick(hdr, d, 0.)); m = float(l[540:820].median())
    def f(dv, yaw=-94.):
        x = pick(hdr, dv, yaw) / m; l = lum(x).clamp(min=1e-5); x = mix(l, x, .30); return x * (l ** .45).clamp(.5, 1.5) * t_([.150, .205, .300])
    return f
def unseat(f):
    """The lake photograph has a fisherman's seat on it: borrow the snow next to it."""
    def g(d):
        th, e = torch.rad2deg(torch.atan2(d[..., 0], -d[..., 2])), torch.rad2deg(torch.asin(d[..., 1].clamp(-1, 1))); k = sstep(4.6, 3., (th - 16.6).abs()) * sstep(3.6, 2.4, (e + 8.6).abs()); a = f(d)
        if k.max() <= 0: return a
        t2 = torch.deg2rad(th - 19.); c = torch.cos(torch.deg2rad(e)); return mix(a, f(torch.stack([torch.sin(t2) * c, d[..., 1], -torch.cos(t2) * c], -1)), k[..., None])
    return g
# ---------------------------------------------------------------- assembly
OLD = {}
def old(i):
    if not OLD:
        with zipfile.ZipFile(R_ + '/bins.zip') as z:
            for n in z.namelist(): b = z.read(n); k = struct.unpack('<I', b[:4])[0]; OLD[os.path.basename(n)[:-4]] = (json.loads(b[4:4 + k]), b[4 + k:])
    return OLD[i]
def build(i):
    c = {**A[i], **B.get(i, {})}; hdr = load_hdr(c['pano']); say(i, c['pano']); loc = Local(hdr, c['ltm']); D3 = dirs(TH, E); info = dict(id=i, mix=c.get('mix', 1.))
    if i == 'floe': snow = unseat(day_for_night(hdr)); s = snow(dirs(TH, E.clamp(max=math.radians(-1.05)))); sky = sstep(-.5, 0, ED)[..., None]; G = None
    else:
        raw = shot(hdr, loc, D3, c['yaw']); mid = (ED > -8) & (ED < 32); G = Grade(c, float(.19 / torch.exp(torch.log(lum(raw)[mid] + 1e-5).mean()))); s = G(raw); f = f'{WK}/depth/{c["pano"]}.pt'; sky = None
        if os.path.exists(f):
            sky = band(torch.load(f)['sky'], TH, E, c['yaw'])[..., None]; l = torch.log(lum(raw) + 1e-4); l = (l - l.mean()) / l.std(); sky = sstep(.25, .75, guided(l, sky, 14, 4e-3)) * sstep(-2.5, -.5, ED)[..., None]; sky = matte(raw, sky) * sstep(-2.5, -.5, ED)[..., None] if i != 'spire' else sky
            if i == 'spire': lv = torch.quantile(lum(raw)[sky > .9][::50], .3); near = F.max_pool2d(sky.permute(2, 0, 1)[None], 31, stride=1, padding=15)[0].permute(1, 2, 0); sky = torch.maximum(sky, sstep(.80, .95, lum(raw) / lv) * near * sstep(3, 5, ED)[..., None])
        del raw
    say('photo'); ed, _ = env_dirs(256, 128); e4, _ = env_dirs(1024, 512)
    if i == 'floe': sun = es = env = None; env = torch.zeros(128, 256, 3, device=D); sun, es, env = l_floe(None, None, env)
    else:
        sun, es, cap = find_sun(hdr, c['yaw']); es = G.light(es); env = pick(hdr, e4, c['yaw']); env = env * (cap / lum(env).clamp(min=cap)); env = F.avg_pool2d(G.light(env).permute(2, 0, 1)[None], 4)[0].permute(1, 2, 0)
        if i in LIGHT3: sun, es, env = LIGHT3[i](sun, es, env)
    total = float(lum(irr(project(env), UP)) + lum(es) * sun[1].clamp(min=0)); q = min(max(total, c['E'][0]), c['E'][1]) / total; env, es = env * q, es * q; sh = project(env); say('light', f'{total:.2f} x{q:.2f}', 'sun', rnd(sun, 2), 'E', rnd(es, 2), 'sky E', rnd(irr(sh, UP), 2))
    hor = s[(ED > 1) & (ED < 9) & (sky[..., 0] > .8)] if sky is not None else s[:0, 0]; hor = hor.median(0)[0] if len(hor) > 500 else s[ED > 10].mean(0); ctx = dict(sun=sun, esun=es, sh=sh, horizon=hor, G=G, info=info, hdr=hdr, loc=loc)
    if i in SKY: s = SKY[i](s, sky, ctx); say('sky done')
    flat = irr(sh, UP) + es * sun[1].clamp(min=0); L = dict(sun=sun, es=es, sh=sh, flat=flat, G=G, hdr=hdr, loc=loc, info=info, snow=None)
    if i == 'floe': L['snow'] = snow
    floor, ratio = GROUND[i](c, L); floor = border(floor, L, c['ring']) if c['ring'] != 'none' else floor; mean = floor[RR < 9].mean(0); say('ground')
    z = s[:60].mean((0, 1)); s = mix(s, blur(s, 90), sstep(38, 46, ED)[..., None]); s = mix(s, z, sstep(43, 49.5, ED)[..., None])
    if i in SKY and i != 'floe': g = torch.stack([torch.atan2(ed[..., 0], -ed[..., 2]) / PI, 1 - (torch.asin(ed[..., 1]) - EL0) / (EL1 - EL0) * 2], -1)[None]; env = F.grid_sample(blur(s, 14).permute(2, 0, 1)[None], g, mode='bilinear', padding_mode='border', align_corners=False)[0].permute(1, 2, 0)
    env = mix(env, mean.expand_as(env), sstep(-.02, -.22, ed[..., 1])[..., None]); amb = irr(sh, UP); info.update(sun=rnd(sun, 4), esun=rnd(es), shade=rnd(amb / (amb + es * sun[1].clamp(min=0))), tile=c['size'], ground=rnd(mean), amb=[rnd(x) for x in project(env)], zenith=rnd(film(z)), horizon=rnd(film(ctx['horizon'])), grid=[256, 65])
    if i == 'floe':
        ge = EL0 + torch.arange(65, device=D) / 64 * (EL1 - EL0); dist = torch.where(ge < math.radians(-.8), (1.6 / torch.sin(-ge).clamp(min=.005)).clamp(max=160), t_(160.))[:, None].expand(65, 256)
    else: oi, ob = old(i); dist = 5 * 40 ** (torch.from_numpy(np.frombuffer(ob, '<u2', 256 * 65, oi['depthAt']).astype(np.float32)).to(D).reshape(65, 256) / 65535)
    np.save(f'{O}/arena/{i}-depth.npy', dist.cpu().numpy().astype(np.float32))
    ab = ctx.get('above', sky)
    if ab is not None: rows = (torch.arange(SH, device=D)[:, None] * (ab[..., 0] < .5)).amax(0) * 0 + ((ab[..., 0] < .5).float().cumsum(0) == 0).sum(0); v = 1 - rows.float() / SH; v = F.max_pool1d(v[None, None], 3, stride=3)[0, 0].clamp(min=.2292); np.save(f'{O}/arena/{i}-line.npy', (v * 65535).cpu().numpy().astype('<u2')); info['line'] = len(v); say('sky line', f'{float(v.min()):.3f} {float(v.max()):.3f}')
    out, fo = srgb(film(s)), srgb(film(floor)); save(out, f'{O}/arena/{i}-sky.png'); save(fo, f'{O}/arena/{i}-floor.png'); save(srgb(ratio / 3), f'{O}/arena/{i}-detail.png'); np.save(f'{O}/arena/{i}-env.npy', env.cpu().numpy().astype(np.float32)); json.dump(info, open(f'{O}/arena/{i}.json', 'w'))
    look(i, out, fo, ratio, c, info); w = F.interpolate(out.permute(2, 0, 1)[None], size=(SH * 3 // 8, SW * 3 // 8), mode='area')[0].permute(1, 2, 0); h = w.shape[1] // 2; save(torch.cat([w[:, :h], w[:, h:]]), f'{O}/look/{i}_sky.jpg', 86); say(i, 'done')
if __name__ == '__main__':
    torch.set_num_threads(int(os.environ.get('NT', '2'))); os.makedirs(O + '/arena', exist_ok=True)
    for i in (sys.argv[1:] or list(B)):
        try: build(i)
        except Exception:
            import traceback; traceback.print_exc(); say('FAILED', i)
    say('ARENA_OK')
