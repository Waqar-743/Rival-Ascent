/** Keep a preview alive when the user confirms it before decoding finishes.
 * Eviction also handles loads that finish after a later selection. */
export class Recent<T extends { dispose(): void }> {
  private entries = new Map<string, Promise<T>>()

  get(key: string, load: () => Promise<T>) {
    const hit = this.entries.get(key)
    const entry = hit ?? load().catch(error => {
      if (this.entries.get(key) === entry) this.entries.delete(key)
      throw error
    })
    this.entries.delete(key)
    this.entries.set(key, entry)
    return entry
  }

  keep(keys: string[], limit = keys.length) {
    for (const [key, entry] of this.entries) {
      if (this.entries.size <= limit) break
      if (keys.includes(key)) continue
      this.entries.delete(key)
      void entry.then(value => value.dispose(), () => {})
    }
  }
}
