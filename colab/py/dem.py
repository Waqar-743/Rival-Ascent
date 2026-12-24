"""Renders real mountains from Copernicus GLO-30 elevation data as seen from a given spot (column ray-march over the height field)."""
from panolib import *
import rasterio
from rasterio.merge import merge
R_ = 6371000 * 1.16                       # earth radius with normal refraction
class Dem:
    def __init__(s, *tiles):
        ds = [rasterio.open(f'{S}/dem/{t}.tif') for t in tiles]
        if len(ds) == 1: z = ds[0].read(1); T = ds[0].transform
        else: z, T = merge(ds); z = z[0]
        s.z = torch.from_numpy(np.nan_to_num(z.astype(np.float32))).to(D); s.T = T; s.h, s.w = s.z.shape; say('dem', s.h, s.w, f'{float(s.z.max()):.0f} m')
        lat = T.f + T.e * s.h / 2; s.my = 111320.; s.mx = 111320. * math.cos(math.radians(lat)); z = s.z
        gx = F.pad(z[:, 2:] - z[:, :-2], (1, 1)) / (2 * T.a * s.mx); gy = F.pad((z[2:] - z[:-2])[None], (0, 0, 1, 1))[0] / (2 * T.e * s.my)
        lap = (blur(z[..., None], 6)[..., 0] - z)                    # positive in gullies
        s.maps = torch.stack([z, gx, gy, lap])
    def at(s, lat, lon):
        u = (lon - s.T.c) / s.T.a; v = (lat - s.T.f) / s.T.e
        return F.grid_sample(s.maps[None], torch.stack([u / s.w * 2 - 1, v / s.h * 2 - 1], -1).reshape(1, 1, -1, 2), mode='bilinear', padding_mode='border', align_corners=False)[0, :, 0].reshape(4, *lat.shape)
    def view(s, lat, lon, up, heading, th, el, near=300., far=70000., steps=3600, lift=1., sun=None):
        """th: azimuths [W] (rad, 0 = heading), el: elevations [H] descending (rad). Returns dict of [H,W] maps."""
        W, H = len(th), len(el); out = {k: torch.zeros(H, W, device=D) for k in ('hit', 'dist', 'alt', 'gx', 'gy', 'lap', 'x', 'y', 'vis')}; e = el.flip(0).contiguous()
        d = near * (far / near) ** torch.linspace(0, 1, steps, device=D); base = s.at(t_([lat]), t_([lon]))[0, 0].clamp(min=0) + up; clat = math.cos(math.radians(lat)); vis_el = None
        for k in range(0, W, 1024):
            a = th[k:k + 1024] + math.radians(heading); X, Y = torch.sin(a)[:, None] * d, torch.cos(a)[:, None] * d; g = s.at(lat + Y / s.my, lon + X / (s.my * clat))
            z = (g[0] - base) * lift - d * d / (2 * R_); al = torch.atan(z / d); M = al.cummax(1)[0]; n = len(a)
            j = torch.searchsorted(M, e[None].expand(n, -1).contiguous()); hit = j < steps; j = j.clamp(1, steps - 1); a1, a0 = al.gather(1, j), al.gather(1, j - 1)
            f = ((e[None] - a0) / (a1 - a0).clamp(min=1e-7)).clamp(0, 1); L = lambda q: (q.gather(1, j - 1) * (1 - f) + q.gather(1, j) * f).T.flip(0)
            dist = L(d[None].expand(n, -1)); put = lambda key, v: out[key].__setitem__((slice(None), slice(k, k + 1024)), v)
            put('hit', hit.T.flip(0).float()); put('dist', dist); put('alt', L(g[0])); put('gx', L(g[1])); put('gy', L(g[2])); put('lap', L(g[3])); x, y = torch.sin(a)[None] * dist, torch.cos(a)[None] * dist; put('x', x); put('y', y)
            if sun is not None:                                       # sun = (azimuth relative to heading, elevation) in radians
                sa = sun[0] + math.radians(heading); v = torch.ones_like(dist); z0 = L(g[0]) + 4
                for q in 60 * (9000 / 60) ** torch.linspace(0, 1, 44):
                    q = float(q); hz = s.at(lat + (y + q * math.cos(sa)) / s.my, lon + (x + q * math.sin(sa)) / (s.my * clat))[0]; v = torch.minimum(v, (1 - (hz - z0 - q * math.tan(sun[1])) / (6 + q * .02)).clamp(0, 1))
                put('vis', v)
        g = torch.stack([-out['gx'] * lift, torch.ones_like(out['gx']), -out['gy'] * lift], -1); n = F.normalize(g, dim=-1)      # east, up, north
        h = math.radians(heading); out['n'] = torch.stack([n[..., 0] * math.cos(h) - n[..., 2] * math.sin(h), n[..., 1], -(n[..., 0] * math.sin(h) + n[..., 2] * math.cos(h))], -1)   # x right, y up, -z ahead
        out['slope'] = torch.rad2deg(torch.acos(n[..., 1].clamp(-1, 1))); return out
