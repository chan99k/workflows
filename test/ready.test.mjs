import { test } from 'node:test'
import assert from 'node:assert/strict'
import { world } from './support/world.mjs'

// webhook 은 닿지 않는 주소라, 보내려 했다는 것을 실패 log 로 확인한다
const failedPublish = (match) => {
  const w = world({ slack: 'https://127.0.0.1:1' })
  w.push()
  const ctx = w.context()
  w.hook('before', '^pr ready 1', 'push')
  for (const m of match) w.hook('before', m, 'fail')
  let error
  try {
    w.publish(ctx)
  } catch (e) {
    error = e
  }
  assert.ok(error, '실패는 job 에 그대로 남는다')
  assert.match(String(error.stdout), /Slack 알림 실패/)
  return { w, error }
}

const COMMENT = '^api repos/[^ ]+/issues/1/comments --input'

test('되돌린 뒤의 댓글이 실패해도 Slack 알림은 보낸다', () => {
  failedPublish([COMMENT])
})

test('되돌리기와 댓글이 모두 실패하면 두 오류를 함께 남긴다', () => {
  const { error } = failedPublish(['^pr ready 1 --undo', COMMENT])
  assert.match(String(error.stderr), /AggregateError/)
})
