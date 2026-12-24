import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isReviewer } from '../lib/reviewer.mjs'

test('리뷰어는 리뷰어', () => {
  assert.equal(isReviewer('rv', 'rv'), true)
})
