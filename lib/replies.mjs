// 지적에 달린 답글로 다시 리뷰하는 규칙. 입출력 없는 함수만 둔다(test/replies.test.mjs)

const REVIEW = /<!-- agent-review sha=(\S+) result=(\S+) -->/
export const rebuttalMarker = (sha) => `<!-- agent-rebuttal sha=${sha} -->`
const mine = (reviews, reviewers) => reviews.filter((r) => reviewers.includes(r.user?.login) && REVIEW.test(r.body ?? ''))

// 답글 재리뷰에서도 막힌 PR. 새 push 가 와도 더 리뷰하지 않는다
export const stopped = (reviews, reviewers) => mine(reviews, reviewers).some((r) => r.body.includes('<!-- agent-rebuttal ') && REVIEW.exec(r.body)[2] === 'blocked')

// 지적(줄 댓글)과 거기 달린 허용된 사람의 답글. 공개 레포라 소유자와 봇의 답글만 읽는다
export function threads(comments, { reviewers, repliers }) {
  return comments
    .filter((c) => !c.in_reply_to_id && reviewers.includes(c.user?.login))
    .map((c) => ({ id: /<!-- ([0-9a-f]+r?-\d+) -->/.exec(c.body ?? '')?.[1], path: c.path, body: c.body, replies: comments.filter((r) => r.in_reply_to_id === c.id && repliers.includes(r.user?.login)) }))
    .filter((t) => t.id)
}

// 다시 리뷰할지. head 의 마지막 리뷰가 막혔고, 그 [필수] 모두에 답이 있고, 이 head 를 답글로 다시 본 적이 없을 때만
export function rebuttalDue({ pr, repo, base, botLogin, ownerLogin, reviewers, reviews, comments }) {
  if (pr.state !== 'open' || !pr.draft || pr.user.login !== botLogin || pr.head.repo?.full_name !== repo || pr.base.ref !== base) return false
  const all = mine(reviews, reviewers)
  const last = all.filter((r) => REVIEW.exec(r.body)[1] === pr.head.sha).at(-1)
  if (!last || REVIEW.exec(last.body)[2] !== 'blocked' || stopped(reviews, reviewers)) return false
  if (all.some((r) => r.body.includes(rebuttalMarker(pr.head.sha)))) return false
  const required = [...last.body.matchAll(/^- `([0-9a-f]+r?-\d+)` \*\*\[필수\]/gm)].map((m) => m[1])
  const found = threads(comments, { reviewers, repliers: [ownerLogin, botLogin] })
  // 줄 댓글이 없는 [필수]는 답을 확인할 수 없어 사람에게 남긴다
  return required.length > 0 && required.every((id) => found.some((t) => t.id === id && t.replies.length > 0))
}

// 소유자의 결정은 첫 줄이 '결정:' 인 답글뿐이다. Claude Code 꼬리말이 있으면 에이전트가 쓴 것이다.
// 로컬 에이전트도 같은 계정과 표시를 사용할 수 있어 본인 확인은 아니다
const agent = (body) => /Generated (by|with) \[?Claude Code/.test(body ?? '')
export const isDecision = (reply, ownerLogin) => reply.user?.login === ownerLogin && /^\s*결정\s*:/.test(reply.body ?? '') && !agent(reply.body)
export const decided = (comments, { ownerLogin, reviewers }) => threads(comments, { reviewers, repliers: [ownerLogin] }).filter((t) => t.replies.some((r) => isDecision(r, ownerLogin))).map((t) => t.id)

// 리뷰어에게 보여 줄 이전 지적과 답글
export function history(comments, { ownerLogin, botLogin, reviewers }) {
  const who = (r) => (isDecision(r, ownerLogin) ? '소유자 결정' : r.user.login === ownerLogin && !agent(r.body) ? '소유자 계정' : '구현 에이전트')
  return threads(comments, { reviewers, repliers: [ownerLogin, botLogin] })
    .map((t) => [`## ${t.id} ${t.path}`, t.body.replace(/<!--[\s\S]*?-->|<details>[\s\S]*?<\/details>/g, '').trim(), ...t.replies.map((r) => `### ${who(r)} 답글\n${String(r.body).replace(/<!--[\s\S]*?-->/g, '').replace(/^(\s*)#/gm, '$1\\#').trim().slice(0, 2000)}`)].join('\n\n'))
    .join('\n\n')
}
