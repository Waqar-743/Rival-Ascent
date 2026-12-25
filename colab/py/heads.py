# Cuts the twelve heads out of their pictures for the menu portraits.
#   python heads.py <folder with pictures> <out folder>
# BiRefNet_lite (MIT) finds the person; the colour of fine hair is separated from the old background.
import os, sys, glob, time
import numpy as np, cv2, torch
from PIL import Image

src, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
torch.set_num_threads(os.cpu_count() or 2)
from transformers import AutoModelForImageSegmentation
net = AutoModelForImageSegmentation.from_pretrained('ZhengPeng7/BiRefNet_lite', trust_remote_code=True)
dev = 'cuda' if torch.cuda.is_available() else 'cpu'
net = net.float().eval().to(dev)
SOLID = {'tide'}
mean, std = np.array([.485, .456, .406], np.float32), np.array([.229, .224, .225], np.float32)


def matte(img, size=1024):
    x = cv2.resize(img, (size, size), interpolation=cv2.INTER_AREA if img.shape[0] > size else cv2.INTER_CUBIC)
    t = torch.from_numpy(((x - mean) / std).transpose(2, 0, 1)[None]).float().to(dev)
    with torch.no_grad():
        m = net(t)[-1].sigmoid()[0, 0].float().cpu().numpy()
    return np.clip(cv2.resize(m, (img.shape[1], img.shape[0]), interpolation=cv2.INTER_LINEAR), 0, 1)


def clean(img, a, r):
    """Colour of the person alone where the old background shines through (blur fusion)."""
    a3 = a[..., None]
    k = (r | 1, r | 1)
    ba = cv2.blur(a, k)[..., None]
    f = cv2.blur(img * a3, k) / (ba + 1e-5)
    b = cv2.blur(img * (1 - a3), k) / (1 - ba + 1e-5)
    return np.clip(f + a3 * (img - a3 * f - (1 - a3) * b), 0, 1)


for f in sorted(glob.glob(src + '/*.webp') + glob.glob(src + '/*.png')):
    t = time.time()
    id = os.path.splitext(os.path.basename(f))[0]
    img = np.asarray(Image.open(f).convert('RGB'), np.float32) / 255
    a = matte(img)
    # keep the person only: the biggest connected piece and what touches it
    n, lab, st, _ = cv2.connectedComponentsWithStats((a > .3).astype(np.uint8))
    if n > 2:
        keep = 1 + int(np.argmax(st[1:, cv2.CC_STAT_AREA]))
        near = cv2.dilate((lab == keep).astype(np.uint8), np.ones((25, 25), np.uint8))
        a = a * near
    fg = clean(img, a, 90)
    a = np.clip((a - .04) / .92, 0, 1)
    if id in SOLID:   # white eyes in front of a white wall: everything enclosed belongs to the head
        thin = (a < .98).astype(np.uint8); n, lab = cv2.connectedComponents(np.pad(thin, 1, constant_values=1), connectivity=4)
        hole = (thin > 0) & (lab[1:-1, 1:-1] != lab[0, 0])
        a = np.where(hole, 1, a); fg = np.where(hole[..., None], img, fg)
    rgba = np.dstack([fg, a])
    Image.fromarray((rgba * 255 + .5).astype(np.uint8), 'RGBA').save(f'{out}/{id}.webp', quality=92, method=6)
    print(id, img.shape, 'covered', round(float(a.mean()), 3), round(time.time() - t, 1), 's', flush=True)
print('HEADS_OK', flush=True)
