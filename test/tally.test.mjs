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
  assert.deepEqual(got, { prs: 1, findings: 4, accepted: 1, rejected: 1, overturned: 1, unrecorded: 1, blockedRounds: 1 })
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
