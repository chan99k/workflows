import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hideReviews, outdated, planOutdated } from '../lib/outdated.mjs'

const body = (sha, ...findings) => `<!-- agent-review sha=${sha} result=pass -->\n\n총평\n\n<!-- agent-findings\n${findings.map(([id, tag]) => `- \`${id}\` **[${tag}]** \`a.js:1\``).join('\n')}\n-->`
const review = (login, text, n = 1) => ({ user: { login }, body: text, html_url: `https://x/${n}`, node_id: `n${n}` })
const thread = (id, { resolved = false, reply, text = '답' } = {}) => ({ isResolved: resolved, comments: { nodes: [{ body: `지적 <!-- ${id} -->`, author: { login: 'rv', __typename: 'Bot' } }, ...(reply ? [{ body: text, author: reply }] : [])] } })
const base = { reviewers: ['bot[bot]', 'rv[bot]'], sha: 'bbbbbbb', threads: [], issueComments: [], botLogin: 'bot[bot]', ownerLogin: 'o' }

test('지난 head 의 봇 리뷰만 접고 사람의 리뷰와 지금 head 의 리뷰는 둔다', () => {
  const reviews = [review('rv[bot]', body('aaaaaaa', ['aaaaaaa-1', '제안']), 1), review('o', body('aaaaaaa'), 2), review('rv[bot]', body('bbbbbbb'), 3), review('rv[bot]', '', 4)]
  const { hide, note } = outdated({ ...base, reviews })
  assert.deepEqual(hide.map((r) => r.node_id), ['n1'])
  assert.equal(note, '이전 리뷰 [aaaaaaa](https://x/1)')
})

test('답이 없는 [필수], [적극] 이 있는 총평은 남기고 번호를 적는다', () => {
  const reviews = [review('rv[bot]', body('aaaaaaa', ['aaaaaaa-1', '필수'], ['aaaaaaa-2', '적극']))]
  const threads = [thread('aaaaaaa-1', { reply: { login: 'stranger', __typename: 'User' } })]
  const { hide, note } = outdated({ ...base, reviews, threads })
  assert.deepEqual(hide, [])
  assert.match(note, /남은 지적 `aaaaaaa-1`, `aaaaaaa-2`$/)
})

test('답글, 해결, PR 댓글의 번호로 끝난 지적은 남은 것이 아니다', () => {
  const reviews = [review('rv[bot]', body('aaaaaaa', ['aaaaaaa-1', '필수'], ['aaaaaaa-2', '적극'], ['aaaaaaa-3', '적극']))]
  const threads = [thread('aaaaaaa-1', { reply: { login: 'o', __typename: 'User' }, text: 'abcdef0 에서 고쳤습니다. 끝' }), thread('aaaaaaa-2', { resolved: true })]
  const issueComments = [{ user: { login: 'bot[bot]' }, body: '- `aaaaaaa-3` 반려합니다.' }]
  assert.equal(outdated({ ...base, reviews, threads, issueComments }).hide.length, 1)
})

test('번호를 적기만 한 PR 댓글은 답이 아니다', () => {
  const reviews = [review('rv[bot]', body('aaaaaaa', ['aaaaaaa-1', '필수']))]
  const issueComments = [{ user: { login: 'o' }, body: '`aaaaaaa-1` 은 아직 못 봤어요' }]
  assert.deepEqual(outdated({ ...base, reviews, issueComments }).hide, [])
})

test('읽지 못하면 아무것도 접지 않고, 한 건을 접지 못해도 나머지는 접는다', () => {
  const fail = () => { throw new Error('x') }
  assert.deepEqual(planOutdated({ ...base, rest: fail, ghList: fail, repo: 'o/r', pr: 1 }), { hide: [], note: '' })
  const tried = []
  hideReviews({ reviews: [{ node_id: 'a' }, { node_id: 'b' }], rest: (path, body) => { tried.push(body.variables.id); if (tried.length === 1) throw new Error('x') } })
  assert.deepEqual(tried, ['a', 'b'])
})

test('[필수] 는 반려나 미룸 답으로는 끝나지 않는다', () => {
  const reviews = [review('rv[bot]', body('aaaaaaa', ['aaaaaaa-1', '필수'], ['aaaaaaa-2', '필수']))]
  const threads = [thread('aaaaaaa-1', { reply: { login: 'o', __typename: 'User' }, text: '반려합니다. 이유' })]
  const issueComments = [{ user: { login: 'bot[bot]' }, body: 'aaaaaaa-2 반려: 이유' }]
  assert.deepEqual(outdated({ ...base, reviews, threads, issueComments }).hide, [])
})

test('[필수] 스레드의 받음 답은 고친 것이 아니다', () => {
  const reviews = [review('rv[bot]', body('aaaaaaa', ['aaaaaaa-1', '필수']))]
  const threads = [thread('aaaaaaa-1', { reply: { login: 'o', __typename: 'User' }, text: '받음: 확인' })]
  assert.deepEqual(outdated({ ...base, reviews, threads }).hide, [])
})

test('줄 댓글 스레드가 있는 [필수] 는 PR 댓글의 받음으로 끝나지 않는다', () => {
  const reviews = [review('rv[bot]', body('aaaaaaa', ['aaaaaaa-1', '필수']))]
  const issueComments = [{ user: { login: 'o' }, body: 'aaaaaaa-1 받음: 확인' }]
  assert.deepEqual(outdated({ ...base, reviews, threads: [thread('aaaaaaa-1')], issueComments }).hide, [])
  assert.equal(outdated({ ...base, reviews, issueComments }).hide.length, 1)
})
