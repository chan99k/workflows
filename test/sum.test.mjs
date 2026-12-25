import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sum } from '../lib/sum.mjs'

test('sum 은 숫자 배열의 모든 요소를 더한 값을 반환한다', () => {
  const values = [1, 2]
  const expected = values[0] + values[1]

  assert.equal(sum(values), expected)
})

test('sum 은 빈 배열이면 0 을 반환한다', () => {
  assert.equal(sum([]), 0)
})
