import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isGithubUrl } from '../lib/host.mjs'

test('github.com URL 은 허용', () => {
  assert.equal(isGithubUrl('https://github.com/a/b'), true)
})
