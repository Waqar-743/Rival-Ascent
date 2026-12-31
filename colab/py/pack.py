"""Packs arena pictures as AVIF and light, distances and set pieces into one small binary per arena. python pack.py [ids]"""
from panolib import *
import struct
from PIL import Image
OUT = O + '/shots'; os.makedirs(OUT, exist_ok=True)
Q = dict(sky=56, floor=54, detail=50, props=60)
def avif(src, dst, q, size=None, alpha=False):
    im = Image.open(src).convert('RGBA' if alpha else 'RGB'); im = im.resize(size, Image.LANCZOS) if size else im; im.save(dst, quality=q, speed=4, subsampling='4:2:0', **({'alpha_premultiplied': False} if False else {})); return os.path.getsize(dst)
def rgbe(x):
    m = x.max(-1).clip(1e-9); e = np.floor(np.log2(m)) + 1; s = 256 / 2 ** e; o = np.zeros(x.shape[:2] + (4,), np.uint8); o[..., :3] = np.clip(x * s[..., None], 0, 255); o[..., 3] = np.clip(e + 128, 0, 255); o[m < 1e-8] = 0; return o
def pack(i):
    info = json.load(open(f'{O}/arena/{i}.json')); blob = bytearray(); total = {}
    def put(b):
        while len(blob) % 8: blob.append(0)
        at = len(blob); blob.extend(b); return at
    d = np.load(f'{O}/arena/{i}-depth.npy'); info['depthAt'] = put(np.round(np.clip(np.log(d / 5) / math.log(40), 0, 1) * 65535).astype('<u2').tobytes())
    e = np.load(f'{O}/arena/{i}-env.npy'); e = e.reshape(64, 2, 128, 2, 3).mean((1, 3)); info['env'] = [128, 64]; info['envAt'] = put(rgbe(e).tobytes())
    pf = f'{O}/props/{i}.npz'
    if os.path.exists(pf):
        z = np.load(pf, allow_pickle=True); meta = json.loads(str(z['meta'])); info['pieces'] = []
        for m in meta:
            n = m['name']; v, uv, f = z[n + '_v'], z[n + '_uv'], z[n + '_f']; lo, hi = v.min(0), v.max(0); size = np.maximum(hi - lo, 1e-4); a = np.zeros(len(v), dtype=[('p', '<u2', 4), ('t', '<u2', 2)]); a['p'][:, :3] = np.round((v - lo) / size * 65535); a['t'] = np.round(np.clip(uv, 0, 1) * 65535); m.update(at=put(a.tobytes()), count=len(v), faces=put(f.astype('<u2').tobytes()), indices=int(f.size), min=[round(float(x), 5) for x in lo], size=[round(float(x), 5) for x in size]); info['pieces'].append(m); assert len(v) < 65536
        total['props'] = avif(f'{O}/props/{i}.png', f'{OUT}/{i}-props.avif', Q['props'])
    h = json.dumps(info, separators=(',', ':')).encode(); h += b' ' * ((8 - (4 + len(h)) % 8) % 8); open(f'{OUT}/{i}.bin', 'wb').write(struct.pack('<I', len(h)) + h + bytes(blob)); total['bin'] = 4 + len(h) + len(blob)
    total['sky'] = avif(f'{O}/arena/{i}-sky.png', f'{OUT}/{i}-sky.avif', Q['sky']); total['floor'] = avif(f'{O}/arena/{i}-floor.png', f'{OUT}/{i}-floor.avif', Q['floor']); total['detail'] = avif(f'{O}/arena/{i}-detail.png', f'{OUT}/{i}-detail.avif', Q['detail'], (1024, 1024)); say(i, {k: f'{v / 1000:.0f} KB' for k, v in total.items()}, f'{sum(total.values()) / 1e6:.2f} MB')
if __name__ == '__main__':
    ids = sys.argv[1:] or ['shrine', 'fuji', 'falls', 'bluff', 'cinder', 'relay', 'spire', 'floe', 'harvest']
    if os.path.exists(f'{O}/cards/crowd.png'):
        say('crowd', avif(f'{O}/cards/crowd.png', f'{OUT}/crowd.avif', 58, alpha=True) // 1000, 'KB')
        lite = Image.open(f'{O}/cards/crowd.png').convert('RGBA').resize((960, 512), Image.LANCZOS)
        lite.save(f'{OUT}/crowd-lite.webp', quality=84, alpha_quality=90, method=6)
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(2) as p: list(p.map(pack, ids))
    os.system(f'cd {O} && rm -f shots.zip && zip -q -0 -r shots.zip shots && ls -la shots.zip'); say('PACK_OK')
