// Vite embeds this worker in the main bundle, including the file:// edition.
self.onmessage = async ({ data: { id, blob, options } }) => {
  try {
    const bitmap = await createImageBitmap(blob, options)
    self.postMessage({ id, bitmap }, { transfer: [bitmap] })
  } catch {
    self.postMessage({ id })
  }
}
export {}
