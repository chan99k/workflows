import assert from 'node:assert/strict'
import { test } from 'node:test'
import { deferredReply, fixedReply, rejectedReply, resolvable, resolveThreads } from '../lib/resolve.mjs'

const who = { reviewers: ['bot[bot]', 'rv[bot]'], botLogin: 'bot[bot]', ownerLogin: 'own' }
const by = (login, body) => ({ author: { login, __typename: login === 'own' || login === 'guest' ? 'User' : 'Bot' }, body })
const thread = (id, root, ...replies) => ({ id, isResolved: false, comments: { nodes: [root, ...replies] } })
const finding = (tag, login = 'rv') => by(login, `**[${tag}]** x`)

test('고침, 미룸, 이유 있는 반려는 닫고, 이유 없는 [적극] 반려와 답 없는 지적은 열어 둔다', () => {
  const threads = [
    thread('fixed', finding('적극'), by('bot', 'abcdef0 에서 고쳤습니다. x')),
    thread('deferred', finding('제안'), by('bot', '후속으로 미룹니다. x u')),
    thread('rejected', finding('제안'), by('bot', '반려합니다. x')),
    thread('rejected-active', finding('적극'), by('bot', '반려합니다. x')),
    thread('rejected-bare', finding('적극'), by('bot', '반려합니다. ')),
    thread('silent', finding('제안')),
    thread('owner-asks', finding('제안'), by('bot', '반려합니다. x'), by('own', '왜요?')),
    thread('required-owner', finding('필수'), by('own', '틀렸습니다')),
    thread('required-fixed', finding('필수'), by('bot', 'abcdef0 에서 고쳤습니다. x')),
    thread('required-silent', finding('필수')),
  ]
  assert.deepEqual(resolvable(threads, who), ['fixed', 'deferred', 'rejected', 'rejected-active', 'required-fixed'])
  // 답글을 읽은 재리뷰가 통과했을 때만 답글만 있는 [필수]를 닫는다
  assert.deepEqual(resolvable(threads, { ...who, rebuttal: true }), ['fixed', 'deferred', 'rejected', 'rejected-active', 'required-owner', 'required-fixed'])
})

test('사람이 연 댓글, 이름만 같은 사용자, 모르는 사람의 답은 닫지 않는다', () => {
  const threads = [
    thread('human-root', by('own', '**[제안]** x'), by('bot', '반려합니다. x')),
    thread('impostor-root', { author: { login: 'rv', __typename: 'User' }, body: '**[제안]** x' }, by('bot', '반려합니다. x')),
    thread('guest', finding('필수'), by('guest', 'ok')),
    { ...thread('done', finding('제안'), by('bot', '반려합니다. x')), isResolved: true },
  ]
  assert.deepEqual(resolvable(threads, who), [])
})

test('닫기에 실패해도 던지지 않는다', () => {
  assert.doesNotThrow(() => resolveThreads({ rest: () => { throw new Error('403') }, repo: 'o/r', pr: '1', ...who }))
})

test('답글 문구는 적는 쪽과 읽는 쪽이 같은 정의를 사용한다', () => {
  const threads = [fixedReply('abcdef0123', 'x'), deferredReply('x', 'u'), rejectedReply('x')].map((body, i) => thread(String(i), finding('제안'), by('bot', body)))
  assert.deepEqual(resolvable(threads, who), ['0', '1', '2'])
})
