// 지적별 결과 집계. 리뷰 본문의 번호와 소유자의 PR 댓글을 맞춘다.
import { countBlocked } from './review.mjs'

const FINDING = /^- `([0-9a-f]{7}-\d+)` \*\*\[/gm
// 반려는 이유가 있어야 기록으로 친다
const RECORD = /^\s*`?([0-9a-f]{7}-\d+)`?\s+(받음|뒤집음|반려(?=\s*:\s*\S))/gm
const KEY = { 받음: 'accepted', 반려: 'rejected', 뒤집음: 'overturned' }

export function tally(prs, { botLogin, ownerLogin }) {
  const total = { prs: 0, findings: 0, accepted: 0, rejected: 0, overturned: 0, unrecorded: 0, blockedRounds: 0 }
  for (const { reviews, comments } of prs) {
    const mine = reviews.filter((r) => r.user?.login === botLogin)
    if (mine.length === 0) continue
    const ids = new Set(mine.flatMap((r) => [...(r.body ?? '').matchAll(FINDING)].map((m) => m[1])))
    const records = new Map(
      comments
        .filter((c) => c.user?.login === ownerLogin)
        .flatMap((c) => [...(c.body ?? '').matchAll(RECORD)].map((m) => [m[1], m[2]])),
    )
    total.prs += 1
    total.findings += ids.size
    total.blockedRounds += countBlocked(mine, botLogin)
    for (const id of ids) total[KEY[records.get(id)] ?? 'unrecorded'] += 1
  }
  return total
}
