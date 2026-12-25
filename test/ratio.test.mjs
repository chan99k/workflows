import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ratio } from '../lib/ratio.mjs'

test('ratio: 나누어떨어지면 백분율 정수를 돌려준다', () => {
  assert.equal(ratio(1, 2), 50)
})

test('ratio: 소수점 아래가 반올림 내림 구간이면 내린다 (1/3 → 33)', () => {
  assert.equal(ratio(1, 3), 33)
})

test('ratio: 소수점 아래가 반올림 올림 구간이면 올린다 (2/3 → 67)', () => {
  assert.equal(ratio(2, 3), 67)
})
