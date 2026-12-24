"""Cuts the photographed spectators out of their green screens and lays all twenty people (4 poses each) into one sheet,
and does the same for the trees and flowers photographed on blue. python crowd.py"""
from panolib import *
import glob
P = os.environ.get('PHOTOS', '/content/kit/data/photos')
def key(im, ch):
    """Matte and spill-free colour for a flat screen; ch = 1 green, 2 blue. Works on the colour ratio, so shaded screen goes too."""
    o = [c for c in (0, 1, 2) if c != ch]; x = im.clamp(min=1 / 255); other = torch.maximum(x[..., o[0]], x[..., o[1]]); ex = (x[..., ch] - other) / x.max(-1)[0]
    b = torch.cat([ex[:12].flatten(), ex[:, :8].flatten(), ex[:, -8:].flatten()]); full = float(b.median()); a = 1 - sstep(.10, .82, ex / full)
    lim = (x[..., o[0]] + x[..., o[1]]) / 2 * 1.02 if ch == 1 else torch.maximum(x[..., o[0]], x[..., o[1]]); y = x.clone(); y[..., ch] = torch.minimum(x[..., ch], torch.maximum(lim, torch.minimum(x[..., o[0]], x[..., o[1]]))); return y, a
def bleed(rgb, a, steps=6):
    """Grows solid colours outwards so small copies never pick up the screen."""
    w = (a > .9).float()[..., None]; x = rgb * w; n = w; out, done = x / n.clamp(min=1e-4), n
    for k in range(steps): s = 2.0 * 1.9 ** k; bx, bn = blur(x, s), blur(n, s); f = bx / bn.clamp(min=1e-5); out = torch.where(done > .5, out, f); done = torch.maximum(done, (bn > 1e-3).float())
    k = sstep(.5, .95, a)[..., None]; return mix(out, rgb, k)
def load(p): return torch.from_numpy(cv2.imread(p)[..., ::-1].copy()).to(D).float() / 255
def down(x, w, h): return F.interpolate(x.permute(2, 0, 1)[None], size=(h, w), mode='area')[0].permute(1, 2, 0)
def rgba(x, path): cv2.imwrite(path, (x.clamp(0, 1) * 255 + .5).byte().cpu().numpy()[..., [2, 1, 0, 3]])
if __name__ == '__main__':
    os.makedirs(O + '/cards', exist_ok=True); order = [f'c{i:02d}' for i in range(1, 11)] + ['f01', 'f02', 'w01', 'w02', 'w03', 'w04', 'd01', 'd02', 'k01', 'k02']; CW, CH = 96, 256; sheet = torch.zeros(CH * 4, CW * 20, 4, device=D)
    for n, i in enumerate(order):
        im = load(f'{P}/crowd/{i}.webp'); y, a = key(im, 1); y = bleed(y, a); h, w = a.shape; c = w // 4
        for p in range(4):
            q, m = y[:, p * c:(p + 1) * c], a[:, p * c:(p + 1) * c]; rows = (m.sum(1) > 3).nonzero()[:, 0]; foot = int(rows.max()); band = m[max(0, foot - 60):foot + 1].sum(0); cx = float((band * torch.arange(c, device=D)).sum() / band.sum().clamp(min=1)); dx = round(cx - c / 2); dy = foot - 985
            q, m = (torch.roll(z, (-dy, -dx), (0, 1)) for z in (q, m[..., None])); m = m.clone()
            if dx > 0: m[:, c - dx:] = 0
            elif dx < 0: m[:, :-dx] = 0
            if dy < 0: m[:-dy] = 0
            m[:, :3] = 0; m[:, -3:] = 0; s = down(torch.cat([q * m.clamp(min=.004), m], -1), CW, CH); al = s[..., 3:]; sheet[p * CH:(p + 1) * CH, n * CW:(n + 1) * CW] = torch.cat([s[..., :3] / al.clamp(min=.004), al], -1)
        say(i, 'foot', foot)
    rgba(sheet, f'{O}/cards/crowd.png'); g = torch.tensor([.35, .42, .5], device=D); save(sheet[..., :3] * sheet[..., 3:] + g * (1 - sheet[..., 3:]), f'{O}/look/crowd.jpg', 88)
    cards = []
    for i in ('grass_wild', 'sunflowers', 'sakura_a', 'sakura_b', 'maple_a', 'maple_b', 'pine', 'spruce'):
        f = f'{P}/props/{i}.webp'
        if not os.path.exists(f): say('missing', i); continue
        im = load(f); y, a = key(im, 2); y = bleed(y, a); ys, xs = (a > .3).nonzero().unbind(1); y0, y1, x0, x1 = int(ys.min()), int(ys.max()) + 1, int(xs.min()), int(xs.max()) + 1; out = torch.cat([y, a[..., None]], -1)[y0:y1, x0:x1]; rgba(out, f'{O}/cards/{i}.png'); say(i, x1 - x0, y1 - y0)
        k = 420 / max(out.shape[:2]); s = down(out, max(1, int(out.shape[1] * k)), max(1, int(out.shape[0] * k))); c = torch.zeros(420, 420, 3, device=D) + g; r = s[..., :3] * s[..., 3:] + g * (1 - s[..., 3:]); c[420 - r.shape[0]:, :r.shape[1]] = r; cards.append(c)
    save(torch.cat([torch.cat(cards[:4], 1), torch.cat(cards[4:8], 1)]), f'{O}/look/cards.jpg', 88); say('CARDS_OK')
