import { chromium } from 'playwright-core'
/** True on a machine without a graphics card, such as Google Colab. */
export const soft = process.platform === 'linux'
/** Installed Chrome with the graphics card, or Chromium that draws in software. */
export const launch = () => chromium.launch(soft
  ? { headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--mute-audio'] }
  : { channel: 'chrome', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] })
/** Software drawing takes seconds for one frame. Without it the fight, the menus and the sound run at full speed. */
export async function quick(p) {
  if (!soft) return
  p.setDefaultTimeout(180000) // a busy machine needs its time for a picture
  await p.evaluate(() => { __game.stage.render = () => {} })
}
