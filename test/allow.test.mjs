import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isOwner } from '../lib/allow.mjs'

test('소유자는 허용', () => {
  assert.equal(isOwner('chan99k', 'chan99k'), true)
})
