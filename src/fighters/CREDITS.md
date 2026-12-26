# Fighters

## Bodies

- The reference pictures of the twelve fighters were made with OpenAI image generation. They show nobody real.
- [TRELLIS.2](https://github.com/microsoft/TRELLIS.2) by Microsoft (MIT) made the first 3D shape from each picture. It uses
  [DINOv3](https://github.com/facebookresearch/dinov3) by Meta (DINOv3 License).
- [BiRefNet](https://github.com/ZhengPeng7/BiRefNet) (MIT) cut out the pictures.
- The scripts in `colab/` turned these shapes into light models: fewer faces, baked detail, photographs on the surface, a
  skeleton, moving cloth, a repaired hat for Brass and molten cracks for Basalt.

## Moves

The punches and kicks are cut from recordings of real martial artists, then retargeted and edited for these bodies:

- Reverse punches from the [Karate Stances Dataset](https://doi.org/10.6084/m9.figshare.32288943),
  Pavani, Parolini, Goethel and Vilas-Boas, University of Porto, CC0 1.0.
  Trials ID014_ZEN_T4, ID004_KOK_T1 and ID014_KIB_T4 were retargeted with edited recoveries.
- Karate motion: Szczęsna, Błaszczyszyn & Pawlyta, Scientific Data 8:13 (2021),
  [recordings](https://doi.org/10.6084/m9.figshare.c.4981073), CC0.
- Motion capture: Open Motion Project by ACCAD / The Ohio State University,
  [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) (retargeted and edited).
- Some of the data used in this project was obtained from [mocap.cs.cmu.edu](http://mocap.cs.cmu.edu). The database was created
  with funding from NSF EIA-0196217. BVH conversion by B. Hahne (cgspeed).

The skeletons, stances, throws, most special moves, both leg sweeps and the foot placement are original work for this game. The
clips are in `colab/data/clips`, the scripts that cut and convert the recordings in `colab/motion`.

## The seven challengers

- Rime carries lifesaving supplies over a frozen pass. She wants prize money for a second cable line, so nobody has to cross alone.
- Brass woke when a landslide cut the shrine off from town. The little bell enters the tournament to call its scattered keepers home.
- Pollen tends a seed bank above the falls. She travels with the last flowering cutting from her valley, looking for a place it can thrive.
- Dusk guides night caravans past the cinders. He follows a stolen trail of star bells, one of which now rings in the arena.
- Veil scouted for a clan that sold its own village. He changed sides that night and kept only the red sash.
- Flare learned to fight on the roofs above his mother's noodle shop. He wants the prize to buy the building.
- Slate worked from sealed files and never asked why. The last file has one name in it, and it is his own.
