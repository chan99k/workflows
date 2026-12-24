// 지적별 결과 집계. 리뷰 본문의 번호와 소유자의 PR 댓글을 맞춘다.
import { countBlocked } from './review.mjs'

const FINDING = /^- `([0-9a-f]{7}r?-\d+)` \*\*\[/gm
const INLINE_ID = /^<!-- ([0-9a-f]{7}r?-\d+) -->$/m
// 반려는 이유가 있어야 기록으로 친다
const RECORD = /^\s*`?([0-9a-f]{7}r?-\d+)`?\s+(받음|뒤집음|반려(?=\s*:\s*\S))/gm
const KEY = { 받음: 'accepted', 반려: 'rejected', 뒤집음: 'overturned' }

export function tally(prs, { botLogin, ownerLogin }) {
  const bots = [botLogin].flat()
  const total = { prs: 0, findings: 0, accepted: 0, rejected: 0, overturned: 0, unrecorded: 0, blockedRounds: 0 }
  for (const { reviews, comments, reviewComments = [] } of prs) {
    const mine = reviews.filter((r) => bots.includes(r.user?.login))
    if (mine.length === 0) continue
    const ids = new Set(mine.flatMap((r) => [...(r.body ?? '').matchAll(FINDING)].map((m) => m[1])))
    // 인라인 지적에 번호 없이 답하면 부모 댓글의 번호를 붙인다
    const inline = new Map(reviewComments.filter((c) => bots.includes(c.user?.login)).map((c) => [c.id, INLINE_ID.exec(c.body ?? '')?.[1]]))
    const replies = reviewComments.map((c) => (inline.get(c.in_reply_to_id) && !/^\s*`?[0-9a-f]{7}r?-\d+/.test(c.body) ? { ...c, body: `${inline.get(c.in_reply_to_id)} ${c.body}` } : c))
    const records = new Map(
      [...comments, ...replies]
        .filter((c) => c.user?.login === ownerLogin)
        .flatMap((c) => [...(c.body ?? '').matchAll(RECORD)].map((m) => [m[1], m[2]])),
    )
    total.prs += 1
    total.findings += ids.size
    total.blockedRounds += countBlocked(mine, bots)
    for (const id of ids) total[KEY[records.get(id)] ?? 'unrecorded'] += 1
  }
  return total
}
