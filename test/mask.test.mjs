import assert from 'node:assert/strict'
import { test } from 'node:test'
import { maskToken } from '../lib/mask.mjs'

test('끝 4글자만 남기고 앞부분은 * 로 가린다', () => {
  const prefix = 'abcdefgh'
  const suffix = '1234'
  const masked = maskToken(prefix + suffix)
  assert.equal(masked, '*'.repeat(prefix.length) + suffix)
  assert.ok(!masked.includes(prefix))
})

test('4글자 이하의 토큰은 전부 가린다', () => {
  assert.equal(maskToken('abcd'), '****')
  assert.equal(maskToken('ab'), '**')
  assert.equal(maskToken(''), '')
})
