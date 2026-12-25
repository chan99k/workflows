import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sign } from '../lib/sign.mjs'

test('sign 은 양수면 1 을 돌려준다', () => {
  assert.equal(sign(5), 1)
})

test('sign 은 음수면 -1 을 돌려준다', () => {
  assert.equal(sign(-5), -1)
})

test('sign 은 0 이면 0 을 돌려준다', () => {
  assert.equal(sign(0), 0)
})
