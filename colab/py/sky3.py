"""Finds the sky in every panorama with Depth Anything 3 Metric Large (Apache-2.0), on the processor. python sky3.py names...
Finished masks lie in data/skies, so this normally takes a second. FRESH=1 runs the network again (6 minutes each)."""
from panolib import *
names = sys.argv[1:]; SKIES = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'data', 'skies'); os.makedirs(WK + '/depth', exist_ok=True)
if os.environ.get('FRESH') != '1':
    for n in names:
        if os.path.exists(f'{SKIES}/{n}.png') and not os.path.exists(f'{WK}/depth/{n}.pt'): m = cv2.resize(cv2.imread(f'{SKIES}/{n}.png', 0).astype(np.float32) / 255, (4096, 1024), interpolation=cv2.INTER_LINEAR); torch.save({'sky': torch.from_numpy(m).half()}, f'{WK}/depth/{n}.pt')
names = [n for n in names if not os.path.exists(f'{WK}/depth/{n}.pt')]
if not names: print('SKY_OK'); sys.exit()
if not os.path.exists(R_ + '/da3'): os.system(f'git clone -q --depth 1 https://github.com/ByteDance-Seed/Depth-Anything-3 {R_}/da3')
sys.path.insert(0, R_ + '/da3/src')
from depth_anything_3.cfg import load_config, create_object
from safetensors.torch import load_file
from huggingface_hub import hf_hub_download
torch.set_num_threads(int(os.environ.get('NT', '2')))
net = create_object(load_config(R_ + '/da3/src/depth_anything_3/configs/da3metric-large.yaml')); sd = load_file(hf_hub_download('depth-anything/DA3METRIC-LARGE', 'model.safetensors'))
print(net.load_state_dict({k[6:] if k.startswith('model.') else k: v for k, v in sd.items()}, strict=False)); del sd
net = net.eval().float(); net._process_mono_sky_estimation = lambda o: o; say('model')
W_, H_ = 4096, 1024                                  # columns, rows between -20 and +60 degrees
th = ((torch.arange(W_) + .5) / W_ - .5) * 2 * PI; el = torch.deg2rad(60 - (torch.arange(H_) + .5) / H_ * 80); el, th = torch.meshgrid(el, th, indexing='ij'); dd = dirs(th, el)
FOV, N, V = 80., 518, 7; f = .5 / math.tan(math.radians(FOV / 2)); MEAN, STD = t_([.485, .456, .406]), t_([.229, .224, .225])
for n in names:
    if os.path.exists(f'{WK}/depth/{n}.pt'): continue
    hdr = load_hdr(n); k = .18 / torch.exp(torch.log(lum(hdr[::16, ::16].float()) + 1e-4).mean()); small = F.avg_pool2d(hdr.permute(2, 0, 1)[None].float(), 2)[0].permute(1, 2, 0); del hdr; sky = torch.zeros(H_, W_); ssum = sky.clone(); dist = sky.clone(); dsum = sky.clone()
    for i in range(V):
        y, p = math.radians(i * 360 / V), math.radians(12.); fw = t_([math.sin(y) * math.cos(p), math.sin(p), -math.cos(y) * math.cos(p)]); rt = t_([math.cos(y), 0, math.sin(y)]); up = torch.cross(rt, fw, dim=0)
        g = (torch.arange(N) + .5) / N - .5; gy, gx = torch.meshgrid(-g, g, indexing='ij'); d = F.normalize(fw * f + gx[..., None] * rt + gy[..., None] * up, dim=-1); im = srgb(film(pick(small, d) * k * 1.6))
        o = net(((im - MEAN) / STD).permute(2, 0, 1)[None, None]); s_, z_ = o['sky'].float().reshape(N, N), o['depth'].float().reshape(N, N)
        x, u, z = (dd @ rt), (dd @ up), (dd @ fw); hit = z > .1; gu, gv = x / z * f * 2, -u / z * f * 2; inside = hit & (gu.abs() < .98) & (gv.abs() < .98); G = torch.stack([gu, gv], -1)[None]; w = torch.where(inside, ((1 - gu.abs()) * (1 - gv.abs())).clamp(min=0) ** 1.5 + 1e-4, torch.zeros_like(gu))
        smp = lambda a: F.grid_sample(a[None, None], G, mode='bilinear', align_corners=False)[0, 0]; sky += w * smp((s_ > .3).float()); ssum += w; r = torch.log((z_ * f * N / 300) / (d @ fw).clamp(min=.1)).nan_to_num(5); ok = smp((s_ < .3).float()) * w; dist += ok * smp(r); dsum += ok; say(n, i)
    sky = sky / ssum.clamp(min=1e-6); torch.save({'sky': sky.half(), 'dist': torch.exp(dist / dsum.clamp(min=1e-4)).half()}, f'{WK}/depth/{n}.pt')
    ph = (srgb(film(pick(small, dd[::2, ::2]) * k * 1.6)) * 255).byte().numpy()[..., ::-1].copy(); m = sky[::2, ::2].numpy(); ph[..., 2] = np.maximum(ph[..., 2], (m * 200).astype(np.uint8)); cv2.imwrite(f'{O}/look/sky_{n}.jpg', ph, [1, 80]); say(n, 'saved')
print('SKY_OK')
