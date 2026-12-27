/** Set by the Android app (see android/), which shows the same pages inside its own window. */
export const inApp = /RivalAscentApp\//.test(navigator.userAgent)
/** Fingers are the main way to point: phones and tablets. */
export const touchScreen = inApp || matchMedia('(pointer:coarse)').matches
export const phone = inApp || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)
  || touchScreen && /Macintosh/.test(navigator.userAgent)
