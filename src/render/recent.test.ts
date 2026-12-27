import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Recent } from './recent'

test('confirmation shares an unfinished preview and trimming respects the active pair', async () => {
  const disposed: string[] = []
  const cache = new Recent<{ dispose(): void }>()
  const load = (id: string) => cache.get(id, async () => ({ dispose: () => disposed.push(id) }))
  const first = load('ember')
  assert.equal(load('ember'), first)
  await load('tide')
  await load('veil')
  cache.keep(['ember', 'veil'])
  await first
  assert.deepEqual(disposed, ['tide'])
  assert.equal(load('ember'), first)
})

test('evicted loads dispose on completion and errors can be retried', async () => {
  const cache = new Recent<{ dispose(): void }>()
  let releases = 0
  const pending = cache.get('fuji', async () => ({ dispose: () => releases++ }))
  cache.keep([])
  await pending
  assert.equal(releases, 1)
  await assert.rejects(cache.get('falls', async () => { throw Error('decode failed') }))
  await cache.get('falls', async () => ({ dispose: () => releases++ }))
  assert.equal(releases, 1)
})
