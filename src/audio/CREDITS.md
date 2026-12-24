# Rival Ascent audio

## Recorded voices

- [Voiceover Pack: Fighter (40+ taunts)](https://opengameart.org/content/voiceover-pack-fighter-40-taunts) — Kenney, [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). Kenney [confirms the professional actor recording](https://opengameart.org/content/voiceover-pack-fighter-40-taunts#comment-63163). All eleven announcer lines use complete takes from this one performance. The page lists the words. The actor is unnamed.
- [Male Grunt/Yelling sounds](https://opengameart.org/content/male-gruntyelling-sounds) — HaelDB, [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). The uploader describes four male vocalists and the microphone and preamp used. The original male cast uses four file groups. Ember uses group 3, Tide group 1, Kite group 2 and Basalt the unnumbered group.
- [Female Warrior Grunts](https://opengameart.org/content/female-warrior-grunts) — SkyRae, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). The artist states that she recorded these herself. Nova uses the six separate cries from Grunts HD Deep.mp3.

The four challengers use different role selections from these same human performances in the bundled sprite. Rime and Pollen share SkyRae's recording with Nova. Brass uses HaelDB's unnumbered group and Dusk uses group 2. The exact effort, hurt, knockdown and win pools are in `takes.json`. Their special cues layer original tuned oscillator sweeps over the existing effects. No voices are synthesized.

The recordings were trimmed, high-pass filtered at 58 Hz, level matched with static gain and encoded in a mono MP3 sprite. Short fades and silent guards protect the edges. Natural nonverbal shouts stand in for victories. Nova shares two takes across action categories. Fighter playback varies by up to 3.5% in gain and rate. Announcer playback stays at the original speed. There is no shared runtime room effect. The score's room responses are baked into the instruments.

## Original sound design

Music, percussion, impacts, crowd and environments are original procedural audio. The score uses fractional-delay strings, a breath-driven flute model and stereo room convolution. The crowd is a synthesized, wordless ambience layer. The game schedules instrumental parts against the audio clock in 40-bar fight and final arrangements and 16-bar title and select arrangements.

## Rebuilding and checking

Run `npm run build` in `tools/audio` with Node 22, FFmpeg, curl and tar on PATH. There are no npm dependencies in this directory. For voices alone run `node recordings.mjs`. It downloads the three source releases into `raw`, verifies their SHA-256 digests and rebuilds the sprite, offsets, take pools and captions. The raw directory can then be removed. Gameplay uses only bundled files.

Run `npm run check` in that directory to decode the shipped voice sprite and check the recording inventory, guard intervals, peak, loudness and audio size. The check cannot establish acting quality or whether a particular nonverbal cry fits the scene.
