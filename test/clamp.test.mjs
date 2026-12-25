import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clamp } from '../lib/clamp.mjs'

const min = 0
const max = 10

test('clamp 는 값이 범위 안에 있으면 값을 그대로 돌려준다', () => {
  const value = 5
  assert.equal(clamp(value, min, max), value)
})

test('clamp 는 값이 min 보다 작으면 min 을 돌려준다', () => {
  const value = min - 3
  assert.equal(clamp(value, min, max), min)
})

test('clamp 는 값이 max 보다 크면 max 를 돌려준다', () => {
  const value = max + 3
  assert.equal(clamp(value, min, max), max)
})
