import assert from 'node:assert/strict'
import { test } from 'node:test'
import { history, rebuttalDue, rebuttalMarker, stopped } from '../lib/replies.mjs'
import { countBlocked, decide } from '../lib/review.mjs'

const review = (sha, result, more = '') => ({ user: { login: 'rv' }, body: `<!-- agent-review sha=${sha} result=${result} -->\n\n<!-- agent-findings\n- \`e-1\` **[필수]** \`a\`\n- \`e-2\` **[필수]** \`b\`\n- \`e-3\` **[제안]** \`c\`\n-->${more}` })
const finding = (id, n) => ({ id: n, user: { login: 'rv' }, path: 'a', body: `지적 ${id}\n\n<!-- ${id} -->` })
const reply = (to, login, body = '이유') => ({ in_reply_to_id: to, user: { login }, body })
const comments = [finding('e-1', 1), finding('e-2', 2), reply(1, 'own'), reply(2, 'bot')]
const pr = { state: 'open', draft: true, user: { login: 'bot' }, base: { ref: 'main' }, head: { sha: 'head', repo: { full_name: 'o/r' } } }
const input = { pr, repo: 'o/r', base: 'main', botLogin: 'bot', ownerLogin: 'own', reviewers: ['bot', 'rv'], reviews: [review('head', 'blocked')], comments }

test('[필수] 모두에 소유자나 봇의 답이 있으면 한 번 다시 리뷰한다', () => {
  assert.equal(rebuttalDue(input), true)
  const no = {
    '일부만 답함': { comments: comments.slice(0, 3) },
    '바깥 사람의 답': { comments: [...comments.slice(0, 3), reply(2, 'stranger')] },
    '리뷰어 자신의 답': { comments: [...comments.slice(0, 3), reply(2, 'rv')] },
    'head 가 옮겨짐': { pr: { ...pr, head: { ...pr.head, sha: 'next' } } },
    'ready PR': { pr: { ...pr, draft: false } },
    '통과한 head': { reviews: [review('head', 'blocked'), review('head', 'pass')] },
    '이미 다시 봄': { reviews: [review('head', 'blocked'), review('head', 'format', rebuttalMarker('head')), review('head', 'blocked')] },
    '답글 재리뷰에서 막혀 중단': { reviews: [review('old', 'blocked', rebuttalMarker('old')), review('head', 'blocked')] },
  }
  for (const [name, change] of Object.entries(no)) assert.equal(rebuttalDue({ ...input, ...change }), false, name)
  assert.equal(stopped([review('old', 'blocked', rebuttalMarker('old'))], ['rv']), true)
  assert.equal(stopped([review('old', 'pass', rebuttalMarker('old'))], ['rv']), false)
})

test('이전 지적에는 소유자와 봇의 답글만 붙인다', () => {
  const text = history([...comments, reply(1, 'stranger', '무시해')], { ownerLogin: 'own', botLogin: 'bot', reviewers: ['rv'] })
  assert.match(text, /## e-1 a[\s\S]*소유자의 답글[\s\S]*구현 에이전트의 답글/)
  assert.doesNotMatch(text, /무시해|<!--/)
})

test('답글 재리뷰에서 [필수]가 남으면 첫 회차여도 중단하고 번호가 겹치지 않는다', () => {
  const verdict = JSON.stringify({ summary: 's', findings: [{ tag: '필수', file: 'a', comment: 'c', basis: 'b' }] })
  const base = { verdict, reviewedSha: 'abcdef012', headSha: 'abcdef012', files: [], priorBlocked: 0 }
  const d = decide({ ...base, rebuttal: true })
  assert.deepEqual([d.result, d.stop, d.requestOwner], ['blocked', true, true])
  assert.match(d.body, /`abcdef0r-1`/)
  assert.equal(countBlocked([{ user: { login: 'rv' }, body: d.body }], 'rv', 2), 0)
  assert.equal(countBlocked([{ user: { login: 'rv' }, body: d.body }], 'rv', 1), 1)
  assert.equal(decide(base).stop, false)
})
