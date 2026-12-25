#!/bin/bash
# Rival Ascent 3D: from raw sources to finished pictures and models in one go, on a free Colab machine.
# The processor is enough. With a graphics card (Runtime > Change runtime type > T4) the fighters are much faster.
# Finished files are copied into the game.
#   bash colab/run.sh                     all three below
#   bash colab/run.sh arenas [ids]        the nine places       (about 40 minutes)
#   bash colab/run.sh fighters [ids]      the twelve fighters   (about 6 minutes each with a graphics card, 40 without)
#   bash colab/run.sh heads               the twelve menu portraits (about 9 minutes)
# FRESH=1 also runs the sky finder again instead of using the masks in data/skies.
set -o pipefail
K=$(cd "$(dirname "$0")" && pwd); GAME=$(dirname "$K")
export RA=${RA:-/content/ra} PHOTOS=${PHOTOS:-$K/data/photos} NT=$(nproc) HF_HUB_DISABLE_TELEMETRY=1 PIP_ROOT_USER_ACTION=ignore; export T2_WEIGHTS=$RA/weights/t2
mkdir -p $RA/{src,out,wk,raw,fighters,rig}; [ -f $RA/bins.zip ] || cp "$K/data/first-round.zip" $RA/bins.zip
t0=$SECONDS; say() { echo "== $(((SECONDS - t0) / 60))m$(((SECONDS - t0) % 60))s  $*"; }
py() { (cd "$K/py" && python3 "$@"); }
setup() {
  python3 -c "import rasterio, einops, addict, omegaconf, xatlas, pymeshlab, meshoptimizer, trimesh, embreex, numba" 2>/dev/null || pip install -q rasterio omegaconf einops addict safetensors huggingface_hub xatlas pymeshlab meshoptimizer trimesh embreex fast-simplification 2>&1 | tail -1
}
arenas() {
  say "sources: panoramas and ground scans (Poly Haven), terrain (Copernicus), moon (NASA)"; py fetch3.py | grep -v " KB$" || return 1
  say "finding the sky"; py sky3.py kiara_1_dawn portland_landing_pad white_cliff_top | tail -1
  say "places"; py arena3.py $1 | grep -E "done|FAILED|rror"
  say "people and set pieces"; py crowd.py | tail -1; py props3.py $1 | grep -E "sheet|FAILED|rror"
  say "packing"; py pack3.py $1 | grep -E "MB|PACK|rror"
  find $RA/out/shots -type f -size +0 -exec cp {} "$GAME/src/arena/shots/" \;
}
fighters() {
  local names=$(echo ${1:-ember,nova,tide,kite,dusk,pollen,rime,basalt,brass,veil,flare,slate} | tr , ' ') ids; ids=$(for i in $names; do echo -n "${i}_42,"; done); ids=${ids%,}
  [ -d "$GAME/node_modules/sharp" ] || { say "tools of the game"; (cd "$GAME" && npm ci --no-audit --no-fund | tail -1); }
  say "decoders of TRELLIS.2 (MIT)"
  python3 - <<'P'
import os
from huggingface_hub import snapshot_download
snapshot_download('microsoft/TRELLIS.2-4B', local_dir=os.environ['T2_WEIGHTS'], allow_patterns=['pipeline.json', 'ckpts/shape_dec*', 'ckpts/tex_dec*'])
P
  say "shapes"; py cpu3d.py decode "$K/data/latents" $RA/raw --ids $ids | grep -E "saved|_OK|rror"
  if [[ " $names " == *" dusk "* ]]; then # his head is shaped after another fighter's
    say "head for dusk"; [ -f $RA/raw/slate_42.raw.npz ] || py cpu3d.py decode "$K/data/latents" $RA/raw --ids slate_42 | grep -E "saved|rror"
    [ -f $RA/raw/dusk_42.before.npz ] || py graft.py $RA/raw dusk_42 | grep -E "GRAFT|rror"
  fi
  say "light meshes with baked surface"; py cpu3d.py bake $RA/raw $RA/fighters --ids $ids | grep -E "done|low|sheets|leaked|_OK|rror"
  say "photographs onto the models"; py photo.py $RA/fighters "$PHOTOS" $ids | grep -E "photo done|laid|_OK|rror"
  say "skeleton and moves"
  for i in $names; do
    [ $i = basalt ] && (cd "$GAME" && node colab/fighters/glow.mjs $RA/fighters basalt "$PHOTOS/full/basalt.webp")
    (cd "$GAME" && node colab/fighters/rig.mjs $RA/fighters colab/data/clips $RA/rig $i) && cp $RA/rig/$i.glb "$GAME/src/fighters/models/$i.glb"
  done
}
heads() {
  say "menu portraits"; pip install -q kornia 2>&1 | tail -1
  py heads.py "$PHOTOS/head" "$K/data/portraits" | grep -E "covered|_OK|rror"
  [ -d "$GAME/node_modules/sharp" ] || (cd "$GAME" && npm ci --no-audit --no-fund | tail -1)
  (cd "$GAME" && node tools/build-ui-art.mjs colab/data/portraits)
}
setup
case "${1:-all}" in
  arenas) arenas "$2";; fighters) fighters "$2";; heads) heads;; setup) ;;
  all) arenas; fighters; heads;;
esac
say "finished"
