// 에이전트 PR 흐름의 상태 전이를 action script 를 그대로 실행해 확인한다. 전이와 성질의 모델은 spec/AgentPr.tla
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { finding, world } from './support/world.mjs'

const opened = (vars) => {
  const w = world(vars)
  w.push()
  return w
}
// 막힌 리뷰 -> 자동 수정 커밋까지
const fixedOnce = (vars) => {
  const w = opened(vars)
  w.fix(w.review([finding('필수')]), 'fixed')
  return w
}
const isReady = (w) => !w.state().draft

test('push -> draft PR -> 통과 -> ready 와 리뷰 요청', () => {
  const w = opened()
  assert.equal(w.state().draft, true)
  assert.equal(w.review().ctx.mode, 'review')
  assert.ok(isReady(w) && w.reviewedPass() && w.askedOwner())
})

test('ready 인 PR 에 새 push -> draft', () => {
  const w = opened()
  w.review()
  w.push()
  assert.equal(isReady(w), false)
})

test('리뷰 중 새 push -> 옛 판정은 게시하지 않는다', () => {
  const w = opened()
  const ctx = w.context()
  w.push()
  w.publish(ctx)
  assert.equal(w.state().reviews.length, 0)
  assert.equal(isReady(w), false)
})

test('옛 head 의 test 가 늦게 끝난 실행은 리뷰하지 않는다', () => {
  const w = opened()
  const old = w.head()
  w.push()
  assert.equal(w.context(old).run, 'false')
})

test('막힘 -> 자동 수정 -> 통과 -> 재정돈 -> test -> ready', () => {
  const w = fixedOnce()
  assert.equal(isReady(w), false)
  const before = w.head()
  w.review()
  assert.notEqual(w.head(), before)
  assert.equal(w.tree(w.head()), w.tree(before))
  assert.equal(isReady(w), false)
  assert.equal(w.review().ctx.mode, 'ready')
  assert.ok(isReady(w) && w.reviewedPass() && w.askedOwner())
})

test('2번 막히면 중단하고, 새 push 도 리뷰하지 않는다', () => {
  const w = fixedOnce()
  const second = w.review([finding('필수')])
  assert.equal(second.fix, undefined)
  assert.ok(w.state().comments.some((c) => c.body.startsWith('<!-- agent-stop -->')) && w.askedOwner())
  w.push()
  assert.equal(w.context().run, 'false')
  assert.equal(isReady(w), false)
})

test('반려 답글 -> 재리뷰 통과 -> ready, head 마다 한 번', () => {
  const vars = { rebuttal: 'true' }
  const w = opened(vars)
  w.fix(w.review([finding('필수')]), 'rejected')
  assert.equal(w.askedOwner(), false)
  const signal = { event: 'pull_request_review_comment', title: 'reply 1' }
  assert.equal(w.review([], signal).ctx.mode, 'rebuttal')
  assert.ok(isReady(w))
  assert.equal(w.context(w.head(), signal).run, 'false')
})

test('반려 답글 재리뷰에서도 [필수] 가 남으면 중단', () => {
  const w = opened({ rebuttal: 'true' })
  w.fix(w.review([finding('필수')]), 'rejected')
  w.review([finding('필수')], { event: 'pull_request_review_comment', title: 'reply 1' })
  w.push()
  assert.equal(w.context().run, 'false')
  assert.ok(w.state().comments.some((c) => c.body.startsWith('<!-- agent-stop -->')))
})

test('모든 지적에 답하기: 통과해도 답할 때까지 draft, 미루면 이슈를 적고 ready', () => {
  const w = opened({ answerAll: 'true', autoResolve: 'true' })
  const published = w.review([finding('적극')])
  assert.equal(published.kind, 'pass')
  assert.equal(isReady(w), false)
  w.fix(published, 'deferred')
  assert.ok(isReady(w))
  assert.equal(w.state().issues.length, 1)
  assert.ok(w.state().reviewComments[0].resolved)
})

test('소유자가 ready 로 바꾼 PR 은 봇이 draft 로 되돌리지 않는다', () => {
  const w = opened()
  const ctx = w.context()
  w.ownerReady()
  w.publish(ctx, [finding('필수')])
  assert.ok(isReady(w))
})

test('ready 뒤 Request changes -> 커밋 추가 -> draft -> test -> 다시 ready, 재정돈은 하지 않는다', () => {
  const w = opened()
  w.review()
  w.requestChanges()
  const ctx = w.context(w.head(), { event: 'pull_request_review', title: 'changes 1' })
  assert.equal(ctx.mode, 'changes')
  const before = w.head()
  w.applyChanges(ctx)
  assert.notEqual(w.head(), before)
  assert.equal(isReady(w), false)
  assert.equal(w.context(w.head(), { event: 'pull_request_review', title: 'changes 1' }).run, 'false')
  w.review()
  assert.ok(isReady(w))
  assert.ok(!w.state().events.some((e) => e.type === 'rewrite'))
})

test('자동 수정 커밋의 test 실패는 소유자에게 알린다', () => {
  const w = fixedOnce()
  w.testFails()
  assert.ok(w.askedOwner())
})

test('하네스의 중단 규칙 값이 workflow 기본값과 같다', () => {
  const yml = readFileSync(new URL('../.github/workflows/agent-review.yml', import.meta.url), 'utf8')
  assert.match(yml, /max-blocked:\n\s+type: string\n\s+default: '2'/)
  assert.match(yml, /stop-findings:\n\s+type: string\n\s+default: '1'/)
})

test('fix-failed job 의 조건이 test 의 가정과 같다', () => {
  assert.match(readFileSync(new URL('../.github/workflows/agent-review.yml', import.meta.url), 'utf8'), /head_commit\.author\.name == inputs\.bot-login/)
  const yml = readFileSync(new URL('../.github/workflows/agent-review.yml', import.meta.url), 'utf8')
  assert.match(yml, /contains\(github\.event\.workflow_run\.head_commit\.message, 'Agent-Fix: yes'\)/)
  assert.match(yml, /contains\(github\.event\.workflow_run\.head_commit\.message, 'Agent-Requested-Fix: yes'\)/)
})

test('머지 -> 남은 [적극] 을 후속 이슈에 적고 스레드에 링크를 단다', () => {
  const w = opened()
  w.review([finding('적극')])
  w.merge()
  assert.equal(w.state().issues.length, 1)
  assert.match(w.state().issues[0].body, /\[적극\]/)
  assert.ok(w.state().reviewComments.some((c) => c.in_reply_to_id && /issues\/3/.test(c.body)))
})

// 아래는 코드를 읽고 찾은 결함의 재현이다. 지금 동작을 그대로 단언하므로, 고치면 실패한다. 그때 기대값을 뒤집는다

// ready 직전에 push 가 끼면 전환 직후의 head 재확인이 draft 로 되돌리고 소유자를 부른다. 새 head 의 test 가 실패해도 남는다
const recheckNotices = (w) => w.state().comments.filter((c) => c.body.startsWith('<!-- agent-ready-recheck -->'))
const undoneReady = (w) => {
  w.testFails()
  assert.equal(isReady(w), false)
  assert.equal(recheckNotices(w).length, 1)
  assert.ok(w.state().events.some((e) => e.type === 'ready'))
}

test('publish 의 head 확인과 ready 사이의 push -> draft 로 되돌리고 부른다', () => {
  const w = opened()
  const ctx = w.context()
  w.hook('before', '^pr ready 1', 'push')
  w.publish(ctx)
  undoneReady(w)
})

test('apply 의 head 확인과 ready 사이의 push -> draft 로 되돌리고 부른다', () => {
  const w = opened({ answerAll: 'true' })
  const published = w.review([finding('제안')])
  // ready 를 잇기 직전의 조회. 앞의 head 확인은 이미 지났다
  w.hook('before', '^pr edit 1 .*--add-reviewer', 'push')
  w.fix(published, 'rejected')
  undoneReady(w)
})

test('ready 모드의 head 확인과 ready 사이의 push -> draft 로 되돌리고 부른다', () => {
  const w = fixedOnce()
  w.review()
  const ctx = w.context()
  assert.equal(ctx.mode, 'ready')
  w.hook('before', '^pr ready 1', 'push')
  w.publish(ctx)
  undoneReady(w)
})

test('agent-pr 이 먼저 되돌렸어도 새 push 가 끼었으면 부른다', () => {
  const w = opened()
  const ctx = w.context()
  w.hook('after', '^pr ready 1', 'push')
  w.publish(ctx)
  assert.equal(isReady(w), false)
  assert.equal(recheckNotices(w).length, 1)
  assert.equal(w.state().events.filter((e) => e.type === 'draft').length, 1)
})

test('새 push 뒤에 소유자가 직접 ready 로 바꾼 PR 은 되돌리지 않는다', () => {
  const w = opened()
  const ctx = w.context()
  w.hook('after', '^pr ready 1', 'push')
  w.hook('after', '^pr ready 1', 'owner-ready')
  w.publish(ctx)
  assert.equal(recheckNotices(w).length, 1)
  assert.ok(isReady(w))
})

test('head 가 그대로면 ready 뒤에 아무것도 남기지 않는다', () => {
  const w = opened()
  w.review()
  assert.ok(isReady(w))
  assert.equal(recheckNotices(w).length, 0)
})

test('재정돈한 head 의 test 가 실패하면 소유자를 부른다', () => {
  const w = fixedOnce()
  w.review()
  w.testFails()
  assert.equal(isReady(w), false)
  assert.ok(w.askedOwner())
})

test('알려진 결함 5: 브랜치를 옮긴 직후 실행이 취소되면 새 head 에 리뷰 없이 ready 가 된다', () => {
  const w = fixedOnce()
  const ctx = w.context()
  w.hook('after', 'updateRefs', 'cancel')
  assert.throws(() => w.publish(ctx))
  w.review()
  assert.ok(isReady(w))
  assert.ok(!w.state().reviews.some((r) => r.commit_id === w.head()))
  assert.equal(w.reviewedPass(), false)
})

// 늦게 끝난 옛 test 의 신호는 지금 head 의 리뷰를 취소한다(같은 concurrency group). 옛 test 를 취소해 신호가 생기지 않게 한다
test('test workflow 는 새 push 가 오면 옛 실행을 취소한다', () => {
  const yml = readFileSync(new URL('../.github/workflows/test.yml', import.meta.url), 'utf8')
  // group 뒤의 접미사는 제목, 설명 수정 실행을 가르는 것이라 test-trigger.test.mjs 가 본다
  assert.match(yml, /concurrency:\n\s+group: test-\$\{\{ github\.ref \}\}.*\n\s+cancel-in-progress: true/)
})
