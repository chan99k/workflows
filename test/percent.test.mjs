import assert from 'node:assert/strict'
import { test } from 'node:test'
import { usagePercent } from '../lib/percent.mjs'

test('절반이면 50', () => {
  assert.equal(usagePercent(1, 2), 50)
})
