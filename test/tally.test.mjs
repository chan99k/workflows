import assert from 'node:assert/strict'
import { test } from 'node:test'
import { decide } from '../lib/review.mjs'
import { tally } from '../lib/tally.mjs'

const BOT = 'bot[bot]'
const OWNER = 'owner'
const finding = (tag) => ({ tag, file: 'a.py', comment: '지적', basis: '근거' })
const review = (sha, ...tags) => ({
  user: { login: BOT },
  body: decide({ verdict: JSON.stringify({ findings: tags.map(finding) }), reviewedSha: sha, headSha: sha, files: [], priorBlocked: 0 }).body,
})
const comment = (body, login = OWNER) => ({ user: { login }, body })
const run = (reviews, comments) => tally([{ reviews, comments }], { botLogin: BOT, ownerLogin: OWNER })

test('리뷰 본문의 지적에는 commit 과 순번으로 된 번호가 붙는다', () => {
  assert.match(review('abcdef0123', '필수', '제안').body, /`abcdef0-1`[\s\S]*`abcdef0-2`/)
})

test('소유자의 기록만 세고 나머지는 미기록이다', () => {
  const got = run([review('abcdef0123', '필수', '제안', '질문', '확인')], [
    comment('abcdef0-1 받음\nabcdef0-2 반려: 의도한 동작'),
    comment('abcdef0-3 뒤집음'),
    comment('abcdef0-4 받음', 'someone'),
  ])
  assert.deepEqual(got, { prs: 1, findings: 4, accepted: 1, rejected: 1, overturned: 1, unrecorded: 1, botFixed: 0, botRejected: 0, blockedRounds: 1 })
})

test('이유 없는 반려는 미기록, 같은 번호는 마지막 기록이 남는다', () => {
  const got = run([review('abcdef0123', '제안', '제안')], [comment('abcdef0-1 반려'), comment('abcdef0-2 받음'), comment('abcdef0-2 반려: 번복')])
  assert.deepEqual([got.accepted, got.rejected, got.unrecorded], [0, 1, 1])
})

test('bot 이 아닌 리뷰는 세지 않는다', () => {
  const fake = { ...review('abcdef0123', '필수'), user: { login: OWNER } }
  assert.equal(run([fake], []).findings, 0)
})

test('지적 줄의 인라인 댓글에 번호 없이 답해도 기록된다', () => {
  const reviewComments = [
    { id: 1, user: { login: BOT }, body: '**[필수]** 지적\n\n<!-- abcdef0-1 -->' },
    { id: 2, user: { login: OWNER }, in_reply_to_id: 1, body: '반려: 의도한 동작' },
  ]
  const got = tally([{ reviews: [review('abcdef0123', '필수')], comments: [], reviewComments }], { botLogin: BOT, ownerLogin: OWNER })
  assert.deepEqual([got.findings, got.rejected, got.unrecorded], [1, 1, 0])
})

test('리뷰 App 으로 옮기기 전후의 리뷰를 함께 센다', () => {
  const old = review('abcdef0123', '필수')
  const next = { ...review('1234567abc', '제안'), user: { login: 'reviewer[bot]' } }
  const got = tally([{ reviews: [old, next], comments: [] }], { botLogin: [BOT, 'reviewer[bot]'], ownerLogin: OWNER })
  assert.equal(got.findings, 2)
})

test('봇의 수정, 반려 답글은 소유자 판정과 따로 센다', () => {
  const reviewComments = [
    { id: 1, user: { login: BOT }, body: '**[필수]** 지적\n\n<!-- abcdef0-1 -->' },
    { id: 2, user: { login: BOT }, in_reply_to_id: 1, body: '1234567 에서 고쳤습니다. 조건을 바꿨습니다.\n<!-- agent-fix-reply -->' },
    { id: 3, user: { login: BOT }, body: '**[제안]** 지적\n\n<!-- abcdef0-2 -->' },
    { id: 4, user: { login: BOT }, in_reply_to_id: 3, body: '반려합니다. 의도한 동작입니다.\n<!-- agent-fix-reply -->' },
  ]
  const got = tally([{ reviews: [review('abcdef0123', '필수', '제안')], comments: [], reviewComments }], { botLogin: BOT, ownerLogin: OWNER })
  assert.deepEqual([got.botFixed, got.botRejected, got.accepted, got.rejected, got.unrecorded], [1, 1, 0, 0, 2])
})

test('줄 댓글이 없는 지적의 답은 PR 댓글에서 읽고, 같은 번호는 마지막 답이 남는다', () => {
  const got = run([review('abcdef0123', '필수', '제안')], [
    comment('<!-- agent-fix -->\n- `abcdef0-1` 반려합니다. 처음 답\n- `abcdef0-2` 반려합니다. 이유', BOT),
    comment('<!-- agent-fix -->\n- `abcdef0-1` 1234567 에서 고쳤습니다. 다시 고침', BOT),
  ])
  assert.deepEqual([got.botFixed, got.botRejected], [1, 1])
})

test('수정, 반려, 미룸이 아닌 봇의 말은 앞의 답을 덮지 않는다', () => {
  const reviewComments = [
    { id: 1, user: { login: BOT }, body: '**[필수]** 지적\n\n<!-- abcdef0-1 -->' },
    { id: 2, user: { login: BOT }, in_reply_to_id: 1, created_at: '2027-01-01T00:00:00Z', body: '1234567 에서 고쳤습니다. 조건을 바꿨습니다.' },
    { id: 3, user: { login: BOT }, in_reply_to_id: 1, created_at: '2027-01-02T00:00:00Z', body: '확인했습니다. 감사합니다.' },
  ]
  const comments = [{ ...comment('- `abcdef0-1` 처리 중입니다.', BOT), created_at: '2027-01-03T00:00:00Z' }]
  const got = tally([{ reviews: [review('abcdef0123', '필수')], comments, reviewComments }], { botLogin: BOT, ownerLogin: OWNER })
  assert.deepEqual([got.botFixed, got.botRejected], [1, 0])
})

test('봇이 아닌 계정의 같은 문구는 봇 답글로 세지 않는다', () => {
  const got = run([review('abcdef0123', '필수')], [comment('- `abcdef0-1` 1234567 에서 고쳤습니다.', 'someone')])
  assert.equal(got.botFixed, 0)
})

test('봇의 답이 두 곳에 있으면 작성 시각이 늦은 답이 남고, 미룬 답은 앞의 수정을 거둔다', () => {
  const reviewComments = [
    { id: 1, user: { login: BOT }, body: '**[필수]** 지적\n\n<!-- abcdef0-1 -->' },
    { id: 2, user: { login: BOT }, in_reply_to_id: 1, created_at: '2027-01-01T00:00:00Z', body: '1234567 에서 고쳤습니다. 처음 답' },
    { id: 3, user: { login: BOT }, body: '**[제안]** 지적\n\n<!-- abcdef0-2 -->' },
    { id: 4, user: { login: BOT }, in_reply_to_id: 3, created_at: '2027-01-01T00:00:00Z', body: '1234567 에서 고쳤습니다. 처음 답' },
  ]
  const comments = [{ ...comment('- `abcdef0-1` 반려합니다. 나중 답\n- `abcdef0-2` 후속으로 미룹니다. 나중 답', BOT), created_at: '2027-01-02T00:00:00Z' }]
  const got = tally([{ reviews: [review('abcdef0123', '필수', '제안')], comments, reviewComments }], { botLogin: BOT, ownerLogin: OWNER })
  assert.deepEqual([got.botFixed, got.botRejected], [0, 1])
})
