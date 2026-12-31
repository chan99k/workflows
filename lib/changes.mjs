// 소유자의 Request changes 를 구현 에이전트가 반영한다(test/changes.test.mjs).
// 공개 레포는 누구나 리뷰를 남길 수 있어 소유자의 리뷰와 줄 댓글만 지시로 읽는다

export const CHANGES_TRAILER = 'Agent-Requested-Fix: yes'
export const changesMarker = (id) => `<!-- agent-changes review=${id} -->`

// apply.mjs 가 리뷰 지적에 단 답글의 표식. 소유자의 답글을 읽고 단 것이 아니다
export const FIX_REPLY_MARKER = '<!-- agent-fix-reply -->'
export const replyMarker = (id) => `<!-- agent-changes comment=${id} -->`
// 로컬 에이전트는 소유자 계정으로 답한다. 그 답글을 요청으로 읽으면 봇끼리 주고받게 된다
const AGENT_FOOTER = /Generated (by|with) \[?Claude Code/

const handled = (comments, botLogin, id) => comments.some((c) => c.user?.login === botLogin && c.body?.includes(changesMarker(id)))

// 아직 반영하지 않은 리뷰의 번호. 대상은 같은 레포의 열린 bot PR 이다.
// 소유자의 마지막 판정이 Request changes 일 때만, 그 리뷰와 같은 커밋에 낸 것만 본다. 그보다 전 리뷰는 목록에 계속 남아 있어도 지난 요청이다
export function pendingReviews({ pr, repo, botLogin, ownerLogin, reviews, issueComments }) {
  if (pr.state !== 'open' || pr.user.login !== botLogin || pr.head.repo?.full_name !== repo) return []
  const verdicts = reviews.filter((r) => r.user?.login === ownerLogin && ['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(r.state))
  const last = verdicts.at(-1)
  if (last?.state !== 'CHANGES_REQUESTED') return []
  return verdicts
    .slice(verdicts.findLastIndex((r) => r.state === 'APPROVED') + 1)
    .filter((r) => r.state === 'CHANGES_REQUESTED' && r.commit_id === last.commit_id && !handled(issueComments, botLogin, r.id))
    .map((r) => r.id)
}

// 아직 답하지 않은 소유자의 스레드 답글 번호. Request changes 에 담긴 답글은 pendingReviews 가 맡는다.
// 답한 것은 표식이 있거나, 같은 스레드에서 그 뒤에 봇이 표식 없이 단 답글(relay)이 있는 것이다.
// 표식이 있는 자동 수정의 답글은 소유자의 답글을 읽었다고 보지 않는다
// blockedBy 는 이 head 를 막은 리뷰어다. 그 [필수] 스레드의 답글은 답글 재리뷰가 읽으므로 남겨 둔다
export function pendingReplies({ pr, repo, botLogin, ownerLogin, reviews, comments, issueComments, blockedBy = [], reviewers = [] }) {
  if (pr.state !== 'open' || pr.user.login !== botLogin || pr.head.repo?.full_name !== repo) return []
  const asReview = new Set(reviews.filter((r) => r.state === 'CHANGES_REQUESTED').map((r) => r.id))
  const answered = (c) =>
    [...comments, ...issueComments].some((b) => b.user?.login === botLogin && b.body?.includes(replyMarker(c.id))) ||
    comments.some((b) => b.in_reply_to_id === c.in_reply_to_id && b.id > c.id && b.user?.login === botLogin && !b.body?.includes('<!-- agent-changes ') && !b.body?.includes(FIX_REPLY_MARKER))
  // [필수] 스레드의 답글은 재리뷰의 몫이다. 곧 읽을 것과, 그 뒤에 게시된 재리뷰가 이미 읽은 것을 뺀다
  const rereviews = reviews.filter((r) => reviewers.includes(r.user?.login) && r.body?.includes('<!-- agent-rebuttal '))
  const rebuttal = (c) => {
    const root = comments.find((r) => r.id === c.in_reply_to_id)
    if (!/^\*\*\[필수\]\*\*/.test(root?.body ?? '')) return false
    return blockedBy.includes(root.user?.login) || (reviewers.includes(root.user?.login) && rereviews.some((r) => r.submitted_at > c.created_at))
  }
  return comments
    .filter((c) => c.in_reply_to_id && c.user?.login === ownerLogin && c.body?.trim() && !AGENT_FOOTER.test(c.body) && !asReview.has(c.pull_request_review_id) && !rebuttal(c) && !answered(c))
    .map((c) => c.id)
}

// 답글의 앞 대화. 뜻을 읽는 데만 사용하고, 공개 레포라 소유자와 봇의 글만 싣는다
const before = (comments, c, { ownerLogin, logins }) =>
  comments
    .filter((o) => (o.id === c.in_reply_to_id || o.in_reply_to_id === c.in_reply_to_id) && o.id < c.id && logins.includes(o.user?.login))
    .map((o) => ({ who: o.user.login === ownerLogin ? '소유자' : '봇', body: String(o.body ?? '').replace(/<!--[\s\S]*?-->/g, '').trim().slice(0, 2000) }))

// 스레드에 답글을 다는 곳은 첫 댓글이다. GitHub 은 답글의 답글을 만들지 못한다
const lineRequest = (c) => ({ id: `c${c.id}`, comment: c.in_reply_to_id ?? c.id, file: c.path, line: c.line ?? c.original_line, hunk: c.diff_hunk, body: c.body })

// 요청 하나는 리뷰 본문이나 줄 댓글, 스레드 답글 하나다
export function requests({ reviews, comments, ids, ownerLogin, replyIds = [], logins = [] }) {
  const replies = comments
    .filter((c) => replyIds.includes(c.id) && c.user?.login === ownerLogin)
    .map((c) => ({ ...lineRequest(c), reply: c.id, thread: before(comments, c, { ownerLogin, logins: [ownerLogin, ...logins] }) }))
  const reviewed = reviews
    .filter((r) => ids.includes(r.id) && r.user?.login === ownerLogin)
    .flatMap((r) => [
      ...(r.body?.trim() ? [{ id: `r${r.id}`, body: r.body }] : []),
      ...comments
        .filter((c) => c.pull_request_review_id === r.id && c.user?.login === ownerLogin && c.body?.trim())
        .map(lineRequest),
    ])
  return [...reviewed, ...replies]
}

export const changesMessage = (results) => `fix: 리뷰 요청 반영\n\n${results.filter((r) => r.action === 'fixed').map((r) => `- ${r.note}`).join('\n')}\n\n${CHANGES_TRAILER}`
