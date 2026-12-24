import assert from 'node:assert/strict'
import { test } from 'node:test'
import { notify, slackText } from '../lib/notify.mjs'

test('알림에는 PR 링크가 있고 webhook 이 없거나 https 가 아니면 보내지 않는다', async () => {
  assert.match(slackText({ repo: 'o/r', pr: '7', message: '중단' }), /https:\/\/github\.com\/o\/r\/pull\/7$/)
  const never = () => assert.fail('보내면 안 된다')
  for (const bad of [undefined, '', 'http://x']) assert.equal(await notify(bad, 't', never), false)
})

test('전송이 실패해도 던지지 않고 false', async () => {
  assert.equal(await notify('https://x', 't', async () => ({ ok: true })), true)
  assert.equal(await notify('https://x', 't', async () => ({ ok: false, status: 404 })), false)
  assert.equal(await notify('https://x', 't', async () => { throw new Error('boom') }), false)
})
