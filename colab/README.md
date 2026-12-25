# Build Rival Ascent 3D on Google Colab

1. Open [Google Colab](https://colab.research.google.com) and upload `Rival_Ascent_build.ipynb`.
2. Click **Runtime → Run all**.
3. The last step downloads **Rival Ascent 3D.html**. It is one file and works offline.

The notebook tests the fight rules, builds the game and plays a short fight with all twelve fighters in all nine arenas.
A normal machine is enough for this. No graphics card is needed.

## Make the art again

Tick **MAKE_ART** in the first step, or run this on the Colab machine:

```sh
bash colab/run.sh                    # arenas, fighters and portraits
bash colab/run.sh arenas cinder      # one arena
bash colab/run.sh fighters brass     # one fighter
bash colab/run.sh heads              # the menu portraits
```

This needs time. All arenas take about 40 minutes. A fighter takes about 40 minutes without a graphics card and only
a few minutes with one (**Runtime → Change runtime type → T4**).

## What happens

| Step | File | What it does |
| --- | --- | --- |
| Sources | `py/fetch3.py` | Downloads panoramas, ground scans, terrain and the moon |
| Sky | `py/sky3.py` | Finds where the sky begins in the panoramas |
| Arenas | `py/arena3.py` | Builds sky, ground and light. Shrine, Fuji and Relay come from the first version, `py/arena.py` |
| People and set pieces | `py/crowd.py`, `py/props3.py` | Puts pictures of people, trees, tents and other things into the light of each arena |
| Packing | `py/pack3.py` | Makes the small files the game loads |
| Bodies | `py/cpu3d.py` | Turns the TRELLIS.2 data in `data/latents` into light models with baked detail |
| Dusk's head | `py/graft.py` | Sets a man's head on the body that was first modelled with a jackal's head |
| Skin and clothes | `py/photo.py`, `fighters/glow.mjs` | Puts the photographs on the models, and glowing cracks on Basalt |
| Skeleton | `fighters/rig.mjs` | Adds the skeleton and the fight moves |
| Techniques | `motion/bake.mjs` | Cuts punches and kicks out of motion recordings, once for all bodies. Needs only Node: `node colab/motion/bake.mjs` |
| Portraits | `py/heads.py` | Cuts out the heads for the menus |

The pictures of fire, smoke, water, lightning and the other special-move effects were computed once with `py/fx.py`.
`run.sh` does not make them again.

Sources and licences are in [the arena credits](../src/arena/CREDITS.md) and [the fighter credits](../src/fighters/CREDITS.md).
