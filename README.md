<p align="center">
  <img src="docs/logo.svg" width="420" alt="Rival Ascent logo">
</p>

<h1 align="center">Rival Ascent 3D</h1>

<p align="center">
  A fast 3D arena fighting game for Android and the browser.<br>
  Twelve fighters, nine arenas, cinematic specials. Small to download and playable without internet.
</p>

<p align="center">
  <a href="https://waqar-743.github.io/Rival-Ascent/"><img src="https://img.shields.io/badge/Play_now-in_your_browser-d64229?style=for-the-badge" alt="Play now in your browser"></a>
</p>

<p align="center">
  <a href="https://github.com/Waqar-743/Rival-Ascent/releases/latest"><img src="https://img.shields.io/github/v/release/Waqar-743/Rival-Ascent?label=download&color=d64229" alt="Newest release"></a>
  <a href="https://github.com/Waqar-743/Rival-Ascent/actions/workflows/check.yml"><img src="https://github.com/Waqar-743/Rival-Ascent/actions/workflows/check.yml/badge.svg" alt="Build status"></a>
  <img src="https://img.shields.io/badge/Android-8.0%2B-3ddc84" alt="Android 8.0 or newer">
</p>

![Kite against Rime on a phone](docs/phone.jpg)

## Play

**[Play in the browser](https://waqar-743.github.io/Rival-Ascent/)** on a computer, phone or tablet. There is nothing to install, and after the first
visit it also starts without internet.

Or get the files from the [newest release](https://github.com/Waqar-743/Rival-Ascent/releases/latest):

| Device | File | How |
| --- | --- | --- |
| Android 8 or newer | `Rival-Ascent.apk` | Open it on the phone and allow the installation |
| Computer | `Rival-Ascent-3D.html` | Double-click it. It opens in the browser and works offline |

## Features

- 12 fighters, each with their own fighting style and special move
- Punches, kicks and flying attacks cut from recordings of real martial artists. Everybody has a 360° kick and a jumping kick
- 9 arenas built on real panorama photographs and scanned ground
- Ladder, single fight, two players and training
- Two phones: fight a friend on a hotspot or home Wi-Fi, without internet (Android app)
- A leaderboard with each fighter's wins, losses and best winning streak
- Slow-motion specials with a full 360° camera, and a replay after every round
- Touch, keyboard, mouse and gamepad. Two players can share one phone, tablet or computer
- Put the on-screen buttons where you like, change their size, and walk with a stick or with arrows
- Picture quality adjusts itself to the phone or computer

![Nova using Thunder Cyclone](docs/special.jpg)

![All twelve fighters and all nine arenas](docs/arenas.jpg)

## Ladder

Choose your fighter, then build a ladder of 1 to 12 opponents. Start with the usual four or pick each place in order.
Each fighter can appear once, including your own fighter in a different outfit. Pick a numbered fighter to swap places.
**Fill for me** fills empty places and keeps your picks. The game remembers the order when you start.

Choose the first arena and difficulty. The last fight is one level harder, up to Nightmare, unless you chose just one opponent.
Beat the last opponent to become Champion.

## Leaderboard

Every ladder and single fight counts as soon as the final round ends. You can skip the replay or close the game during it.
Leaving or restarting an unfinished fight does not count. Two players, training and two-phone fights do not count.
The app and website keep separate records on each device. Scores stay offline.

## Fighters

| Fighter | Style | Special |
| --- | --- | --- |
| Ember | Boxing | Inferno Fist |
| Tide | Freestyle | Tidal Phantom |
| Nova | Taekwondo | Thunder Cyclone |
| Basalt | Wrestling | Earthbreaker |
| Kite | Kung fu | Wind Mirage |
| Rime | Savate | Ice Lance |
| Brass | Sumo | Bell Return |
| Pollen | Capoeira | Late Bloom |
| Dusk | Silat | Moon Snare |
| Veil | Ninjutsu | Other Side |
| Flare | Jeet Kune Do | Red Dragon |
| Slate | Hapkido | Marked |

## Controls

On a phone you get a stick and seven round buttons. In two-player mode each player has one half of the screen.
**Settings → Move the buttons** lets you drag every button to another place and make it bigger or smaller, on a phone and on a
computer. **Move with** changes the stick into arrows: tap an arrow twice and hold it to run.

On a computer the same buttons are on the screen for the mouse, and these keys work:

| Action | Arrows layout | WASD layout | Gamepad |
| --- | --- | --- | --- |
| Move | Arrow keys | WASD | Left stick |
| Punch | S | J | X |
| Kick (hold to charge, release in the green) | D | K | A |
| 360° kick | D, D | K, K | A, A |
| Jumping kick | Q, D | I, K | LT, A |
| Low attack | A | L | Y |
| Special, at full energy | E | U | LB |
| Guard | Space | Space | RB |
| Jump | Q | I | LT |
| Sprint, or tap to dodge | Shift or W | Shift | RT, dodge B |
| Pause | Esc | Esc | Start |

## Check fight speed

Turn on **Settings → Show speed** before a match. It starts off and saves on this device.
After the fight, take a screenshot of the result. In a two-phone fight, take one on each phone.

- **fps** counts pictures per second. **Longest** is the longest gap between pictures in the last five seconds.
- **Script** includes **Draw**, the time spent sending the picture to the GPU. Both are in milliseconds per picture.
- The picture size, **Lite** tier and graphics **Step** show how much detail is being drawn. Lite 0 uses full detail.
- **Game** shows how fast the rules clock runs compared with real time. Slow motion during hits also lowers this number.
- **Input** is the time inputs wait in the game queue. **Ping** is the round trip between phones. **Stalls** counts waits for missing inputs.

The result shows averages from the fight readings, the longest frame gap, the last picture settings and the GPU name.

## Development

You need Node.js 22 or newer.

```sh
npm install
npm run dev      # http://localhost:4400
npm test         # fight rules and input
npm run build    # website in dist/, plus one offline HTML file in the folder above
```

### Web page

Every change to the game on `main` is tested, built and published at
<https://waqar-743.github.io/Rival-Ascent/> by [pages.yml](.github/workflows/pages.yml).

### Android app

[android/](android) bundles the entire game. The WebView only loads files from the app.
Android requires the `INTERNET` permission even for local UDP sockets. No server or mobile data is needed.

**Two phones** is available only in the Android app. Use the same version on both phones.
Versions 1.4.1 and 1.4.2 can also play together.

1. Turn on the Wi-Fi hotspot on one phone.
2. Connect the other phone to that hotspot. Stay connected even if Android says there is no internet.
3. Open **Two phones** on both phones. They look for each other automatically. You can also
   tap the numbered buttons to open Android settings, then return to the game.
4. Check that the same code appears on both screens and press **Ready** on each phone.
   You can change fighters first. The sharing phone can also change the arena.

On home Wi-Fi, each player taps the code shown on their friend’s phone. Use the same steps
if several friends appear. If discovery is blocked, open **Connect by hand** on both phones.
Choose **Host** on the sharing phone and **Join** on the other. On home Wi-Fi, choose **Host**
on one and **Enter address** on the other, then type the address shown by **Host**.
If the network prevents devices from talking to each other, try the other phone’s hotspot.

Each phone uses its own controls and camera. You start on the left on your screen.
The first player to win two rounds wins the match. You can skip a replay on your phone while
your rival watches theirs. Two-phone fights do not count on the leaderboard.

Pausing stops both phones. If you switch apps, return within 15 seconds to keep playing.
After the fight, choose **Rematch**, **Change fighters** or **Leave**. If both players want
to keep playing and either picks **Change fighters**, both return to the lobby.

Run `gradlew :app:peerTest` in the Android folder for the local UDP loopback test.

To check packet timing on a debug build, run `adb logcat -s RivalWifi` during a fight.
Compare five-second samples with battery saver on and off, then swap which phone shares
the hotspot. `longestMs` is the longest gap between input packets at the socket.
`bursts` counts gaps of at least 40 ms followed by another packet within 2 ms.
Bursts can come from the radio or a busy phone. A held [low-latency Wi-Fi lock](https://developer.android.com/reference/android/net/wifi/WifiManager#WIFI_MODE_FULL_LOW_LATENCY)
only takes effect on a foreground phone connected to an access point with its screen on.

Building it needs Java 17 or newer and the Android SDK:

```sh
npm run build
cd android
./gradlew assembleRelease     # app/build/outputs/apk/release
```

`bash colab/android.sh` does everything on Google Colab or any Linux computer, the SDK included.

The app is signed with a test key unless `android/keystore.properties` names your own. Git ignores that file.

```
storeFile=/path/to/your-key.jks
storePassword=...
keyAlias=...
```

### Tests

| Command | What it checks |
| --- | --- |
| `npm test` | Fight rules, balance and input |
| `node tools/qa/controls.mjs <url>/#test <folder>` | Mouse, keyboard and touch controls in a real browser |
| `node tools/qa/full.mjs <folder>` | Every fighter in every arena, in the offline file |
| `node tools/qa/update.mjs` | A player comes back after an update of the web page, then plays without internet |
| `bash tools/qa/android.sh <folder>` | The debug app on a connected phone or emulator, played with real taps |

### Google Colab

[colab/](colab/README.md) has a notebook that tests, builds and plays the game with one click. It can also make all the
models and arenas again from the raw sources.

### Folders

| Folder | Content |
| --- | --- |
| `src/sim` | Fight rules, computer rivals and input |
| `src/render`, `src/arena`, `src/fighters` | Picture, arenas and fighters |
| `src/cine` | Camera, special effects and replays |
| `src/audio`, `src/ui` | Sound, menus and on-screen buttons |
| `android` | Android app |
| `colab` | Scripts that make the models and arenas |
| `tools` | Build and test scripts |

## Credits

Developed by [Waqar Ahmed](https://github.com/Waqar-743).

Built with [three.js](https://threejs.org). The fighters, portraits, crowd and set pieces began as AI-made pictures. The arenas use
photographs and scans from [Poly Haven](https://polyhaven.com) and terrain from the Copernicus programme. Voices and sound recordings are listed in
[src/audio/CREDITS.md](src/audio/CREDITS.md). Other notes: [arenas](src/arena/CREDITS.md),
[fighters](src/fighters/CREDITS.md), [camera and effects](src/cine/CREDITS.md), [interface](src/ui/CREDITS.md).
