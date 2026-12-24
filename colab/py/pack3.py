"""Everything one arena needs as small files: AVIF pictures plus one binary with light, distances, sky line and set pieces.   python pack3.py [ids]"""
from pack import *
import zipfile
LINES = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'lines.json')))   # sky lines measured on the finished pictures
def old(i):
    with zipfile.ZipFile(R_ + '/bins.zip') as z: b = z.read(next(n for n in z.namelist() if n.endswith(i + '.bin')))
    k = struct.unpack('<I', b[:4])[0]; return json.loads(b[4:4 + k]), b[4 + k:]
def pack3(i):
    f = f'{O}/arena/{i}.json'; blob = bytearray(); total = {}; fresh = os.path.exists(f)
    def put(b):
        while len(blob) % 8: blob.append(0)
        at = len(blob); blob.extend(b); return at
    if fresh:
        info = json.load(open(f)); d = np.load(f'{O}/arena/{i}-depth.npy'); info['depthAt'] = put(np.round(np.clip(np.log(d / 5) / math.log(40), 0, 1) * 65535).astype('<u2').tobytes()); e = np.load(f'{O}/arena/{i}-env.npy'); e = e.reshape(64, 2, 128, 2, 3).mean((1, 3)); info['env'] = [128, 64]; info['envAt'] = put(rgbe(e).tobytes())
    else:                                                            # an arena from the first round: same data, new set pieces
        info, ob = old(i); w, h = info['grid']; a = put(ob[info['depthAt']:info['depthAt'] + w * h * 2]); ew, eh = info['env']; b = put(ob[info['envAt']:info['envAt'] + ew * eh * 4]); info.update(depthAt=a, envAt=b); info.pop('pieces', None); info.pop('line', None)
    ln = f'{O}/arena/{i}-line.npy'
    q = np.load(ln).astype('<u2') if os.path.exists(ln) else np.round(np.array(LINES[i]) * 65535).astype('<u2') if i in LINES else None
    if q is not None: info['line'] = len(q); info['lineAt'] = put(q.tobytes())
    pf = f'{O}/props/{i}.npz'
    if os.path.exists(pf):
        z = np.load(pf, allow_pickle=True); info['pieces'] = []
        for m in json.loads(str(z['meta'])):
            n = m['name']; v, uv, fc = z[n + '_v'], z[n + '_uv'], z[n + '_f']; lo, hi = v.min(0), v.max(0); size = np.maximum(hi - lo, 1e-4); a = np.zeros(len(v), dtype=[('p', '<u2', 4), ('t', '<u2', 2)]); a['p'][:, :3] = np.round((v - lo) / size * 65535); a['t'] = np.round(np.clip(uv, 0, 1) * 65535); assert len(v) < 65536; m.update(at=put(a.tobytes()), count=len(v), faces=put(fc.astype('<u2').tobytes()), indices=int(fc.size), min=[round(float(x), 5) for x in lo], size=[round(float(x), 5) for x in size]); info['pieces'].append(m)
        total['props'] = avif(f'{O}/props/{i}.png', f'{OUT}/{i}-props.avif', Q['props'], alpha=True)
    h = json.dumps(info, separators=(',', ':')).encode(); h += b' ' * ((8 - (4 + len(h)) % 8) % 8); open(f'{OUT}/{i}.bin', 'wb').write(struct.pack('<I', len(h)) + h + bytes(blob)); total['bin'] = 4 + len(h) + len(blob)
    if fresh and not os.environ.get('LIGHT'): total['sky'] = avif(f'{O}/arena/{i}-sky.png', f'{OUT}/{i}-sky.avif', Q['sky']); total['floor'] = avif(f'{O}/arena/{i}-floor.png', f'{OUT}/{i}-floor.avif', Q['floor']); total['detail'] = avif(f'{O}/arena/{i}-detail.png', f'{OUT}/{i}-detail.avif', Q['detail'], (1024, 1024))
    say(i, {k: f'{v / 1000:.0f} KB' for k, v in total.items()}, f'{sum(total.values()) / 1e6:.2f} MB')
if __name__ == '__main__':
    for i in sys.argv[1:] or ['shrine', 'fuji', 'falls', 'bluff', 'cinder', 'relay', 'spire', 'floe', 'harvest']: pack3(i)
    os.system(f'cd {O} && rm -f shots.zip && zip -q -0 -r shots.zip shots && ls -la shots.zip'); say('PACK_OK')
