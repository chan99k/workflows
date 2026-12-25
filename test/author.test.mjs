import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isAuthor } from '../lib/author.mjs'

test('login 이 작성자와 정확히 같으면 작성자다', () => {
  assert.equal(isAuthor('au', 'au'), true)
})

test('작성자 이름을 부분 문자열로 포함한 다른 login 은 작성자가 아니다', () => {
  assert.equal(isAuthor('alice-bot', 'alice'), false)
  assert.equal(isAuthor('malice', 'alice'), false)
})
