import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { test } from 'node:test'
import { mintInstallationToken } from '../lib/app-token.mjs'

test('설치 토큰은 호출한 레포 하나로 좁혀 발급한다', async (t) => {
  const key = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' })
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push(init)
    return { ok: true, json: async () => ({ id: 1, token: 'tok' }) }
  })
  assert.equal(await mintInstallationToken({ appId: '1', key, repo: 'owner/name' }), 'tok')
  assert.deepEqual(JSON.parse(calls[1].body), { repositories: ['name'] })
})
