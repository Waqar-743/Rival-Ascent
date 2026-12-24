"""Shared panorama helpers. World: x right, y up, -z ahead. theta = azimuth from -z towards +x, e = elevation."""
import os, math, json, sys, time
import numpy as np, torch, cv2
import torch.nn.functional as F
torch.set_grad_enabled(False)
R_ = os.environ.get('RA', '/content/ra'); S, O, WK = R_ + '/src', R_ + '/out', R_ + '/wk'
D = 'cuda' if torch.cuda.is_available() else 'cpu'; PI = math.pi
for p in (O + '/arena', WK + '/depth', O + '/look'): os.makedirs(p, exist_ok=True)
_t = time.time()
def say(*a): print(f'[{time.time() - _t:6.1f}s]', *a, flush=True)
t_ = lambda x: torch.tensor(x, device=D, dtype=torch.float32)
lum = lambda c: (c * t_([.2126, .7152, .0722])).sum(-1, keepdim=True)
def sstep(a, b, x): t = ((x - a) / (b - a)).clamp(0, 1); return t * t * (3 - 2 * t)
def mix(a, b, t): return a + (b - a) * t
def srgb(x): x = x.clamp(0, 1); return torch.where(x <= .0031308, x * 12.92, 1.055 * x.clamp(min=1e-8) ** (1 / 2.4) - .055)
def lin(x): return torch.where(x <= .04045, x / 12.92, ((x + .055) / 1.055) ** 2.4)
def hexc(h): return lin(t_([(h >> 16 & 255) / 255, (h >> 8 & 255) / 255, (h & 255) / 255]))
# the game's film curve (same constants as src/arena/film.ts)
def film(x, m=.22, l=.4, c=1.22):
    x = x.clamp(min=0); l0 = (1 - m) * l; s0 = m + l0; C = 1 / (1 - s0)
    w0 = 1 - sstep(0, m, x); w2 = (x >= s0).float(); T = m * (x / m).clamp(min=1e-6) ** c; Sh = 1 - (1 - s0) * torch.exp(-C * (x - s0))
    return T * w0 + x * (1 - w0 - w2).clamp(min=0) * (1 - w2) + Sh * w2
def load_hdr(n):
    im = cv2.imread(f'{S}/hdr/{n}.hdr', cv2.IMREAD_UNCHANGED); assert im is not None, n
    x = torch.from_numpy(im[..., ::-1].copy()).to(D, torch.float16); del im; return x.nan_to_num(0, 6e4, 0).clamp(0, 6e4)
def dirs(th, e): c = torch.cos(e); return torch.stack([torch.sin(th) * c, torch.sin(e), -torch.cos(th) * c], -1)
def pick(im, d, yaw=0.):
    """Bilinear lookup of an equirect picture [H,W,C] in world directions d (any shape); the picture's yaw (degrees) is placed at -z."""
    sh = d.shape[:-1]; d = d.reshape(-1, 3); H, W = im.shape[:2]; pad = torch.cat([im[:, -2:], im, im[:, :2]], 1).permute(2, 0, 1)[None].float(); out = []
    for k in range(0, len(d), 3_000_000):
        q = d[k:k + 3_000_000]; u = (torch.atan2(q[:, 0], -q[:, 2]) / (2 * PI) + .5 + yaw / 360) % 1; v = .5 - torch.asin(q[:, 1].clamp(-1, 1)) / PI
        out.append(F.grid_sample(pad, torch.stack([(u * W + 2) / (W + 4) * 2 - 1, v * 2 - 1], -1)[None, None], mode='bilinear', padding_mode='border', align_corners=False)[0, :, 0].T)
    return torch.cat(out).reshape(*sh, im.shape[2])
def blur(x, s):
    """Gaussian blur of [H,W,C]; large radii go through a smaller copy."""
    if s <= 0: return x
    y = x.permute(2, 0, 1)[None]; h, w = y.shape[-2:]; k = max(1, int(s / 4))
    if k > 1: y = F.interpolate(y, size=(max(2, h // k), max(2, w // k)), mode='area')
    q = s / k; r = int(3 * q + .5); g = torch.exp(-torch.arange(-r, r + 1, device=D).float() ** 2 / (2 * q * q)); g = (g / g.sum()).to(y.dtype); c = y.shape[1]
    r1, r2 = min(r, y.shape[-1] - 1), min(r, y.shape[-2] - 1)
    y = F.conv2d(F.pad(y, (r, r, 0, 0), mode='replicate'), g.view(1, 1, 1, -1).expand(c, 1, 1, -1), groups=c); y = F.conv2d(F.pad(y, (0, 0, r, r), mode='replicate'), g.view(1, 1, -1, 1).expand(c, 1, -1, 1), groups=c)
    if k > 1: y = F.interpolate(y, size=(h, w), mode='bilinear', align_corners=False)
    return y[0].permute(1, 2, 0)
def noise(h, w, cell, seed=0, oct=5, wrap=False, gain=.5):
    """Fractal value noise in 0..1, first octave `cell` pixels wide."""
    g = torch.Generator(device=D).manual_seed(seed); out = torch.zeros(h, w, device=D); amp = 1.; tot = 0.
    for _ in range(oct):
        a, b = max(2, round(h / cell)), max(2, round(w / cell)); n = torch.rand(1, 1, a + 3, b + 3, device=D, generator=g)
        if wrap: n[..., -3:] = n[..., :3]
        y = (torch.arange(h, device=D) + .5) / h * a + 1; x = (torch.arange(w, device=D) + .5) / w * b + 1
        gy, gx = torch.meshgrid((y + .5) / (a + 3) * 2 - 1, (x + .5) / (b + 3) * 2 - 1, indexing='ij')
        out += amp * F.grid_sample(n, torch.stack([gx, gy], -1)[None], mode='bicubic', align_corners=False)[0, 0]; tot += amp; amp *= gain; cell /= 2
        if cell < 1: break
    return (out / tot).clamp(0, 1)
def guided(I, p, r, eps=1e-3):
    """Edge-aware smoothing of matte p [H,W,1] that follows picture I [H,W,1]."""
    b = lambda x: blur(x, r); mI, mp = b(I), b(p); a = (b(I * p) - mI * mp) / (b(I * I) - mI * mI + eps); c = mp - a * mI
    return (b(a) * I + b(c)).clamp(0, 1)
def guided_raw(I, r, eps):
    """Edge-preserving smoothing of a single-channel picture."""
    m = blur(I, r); v = blur(I * I, r) - m * m; a = v / (v + eps); b = m * (1 - a); return blur(a, r) * I + blur(b, r)
def save(x, path, q=None):
    a = (x.clamp(0, 1) * 255 + .5).byte().cpu().numpy(); a = a[..., :3][..., ::-1] if a.shape[-1] >= 3 else a
    cv2.imwrite(path, a, [] if q is None else [1, q])
