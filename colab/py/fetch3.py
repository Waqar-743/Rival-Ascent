"""Downloads the free sources of the arena bake: HDR panoramas and ground scans (Poly Haven, CC0), terrain (Copernicus GLO-30), moon map (NASA)."""
import json, os, sys, urllib.request as U
from concurrent.futures import ThreadPoolExecutor
S = os.environ.get('RA', '/content/ra') + '/src'
for d in ('hdr', 'tex', 'dem'): os.makedirs(f'{S}/{d}', exist_ok=True)
H = {'User-Agent': 'game-asset-pipeline'}
api = lambda i: json.load(U.urlopen(U.Request('https://api.polyhaven.com/files/' + i, headers=H), timeout=60))
def get(url, dst):
    if os.path.exists(dst) and os.path.getsize(dst) > 1000: return
    with open(dst + '.part', 'wb') as f: f.write(U.urlopen(U.Request(url, headers=H), timeout=900).read())
    os.rename(dst + '.part', dst); print(os.path.basename(dst), os.path.getsize(dst) // 1000, 'KB', flush=True)
HDR = ['winter_lake_01', 'kiara_1_dawn', 'white_cliff_top', 'crystal_falls', 'portland_landing_pad', 'sunflowers', 'rogland_clear_night']
TEX = ['forest_floor', 'brown_mud_leaves_01', 'dry_ground_01', 'rock_ground', 'dirt_floor', 'grass_path_2', 'grass_path_3', 'snow_02', 'rock_08', 'rock_face', 'asphalt_02']
DEM = ['N44_00_W111_00', 'N43_00_W110_00', 'N44_00_W110_00', 'N13_00_E123_00', 'N43_00_W111_00', 'N68_00_E014_00', 'N68_00_E013_00', 'N68_00_E015_00']
def hdr(i): f = api(i)['hdri']; r = '8k' if '8k' in f else '4k'; get(f[r]['hdr']['url'], f'{S}/hdr/{i}.hdr')
def tex(i):
    f = api(i)
    for k, names in {'c': ['Diffuse', 'diffuse', 'Color'], 'n': ['nor_gl'], 'a': ['arm'], 'r': ['Rough'], 'o': ['AO'], 'h': ['Displacement']}.items():
        n = next((n for n in names if n in f), None)
        if n and not (k in 'ro' and 'arm' in f): m = f[n].get('2k') or f[n]['1k']; g = m.get('jpg') or m.get('png'); get(g['url'], f'{S}/tex/{i}_{k}.{g["url"].split(".")[-1]}')
def dem(t): n = f'Copernicus_DSM_COG_10_{t}_DEM'; get(f'https://copernicus-dem-30m.s3.amazonaws.com/{n}/{n}.tif', f'{S}/dem/{t}.tif')
def moon(_): get('https://svs.gsfc.nasa.gov/vis/a000000/a004700/a004720/lroc_color_poles_1k.jpg', f'{S}/moon.jpg')
def safe(j):
    try: j[0](j[1])
    except Exception as e: print('FAILED', j[1], repr(e)[:200], flush=True)
with ThreadPoolExecutor(4) as p: list(p.map(safe, [(hdr, HDR[0]), (moon, 0)] + [(dem, t) for t in DEM] + [(tex, t) for t in TEX] + [(hdr, h) for h in HDR[1:]]))
print('FETCH_OK')
