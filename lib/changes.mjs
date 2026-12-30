// 소유자의 Request changes 를 구현 에이전트가 반영한다(test/changes.test.mjs).
// 공개 레포는 누구나 리뷰를 남길 수 있어 소유자의 리뷰와 줄 댓글만 지시로 읽는다
export const CHANGES_TRAILER = 'Agent-Requested-Fix: yes'
export const changesMarker = (id) => `<!-- agent-changes review=${id} -->`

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

// 요청 하나는 리뷰 본문이나 줄 댓글 하나다
export function requests({ reviews, comments, ids, ownerLogin }) {
  return reviews
    .filter((r) => ids.includes(r.id) && r.user?.login === ownerLogin)
    .flatMap((r) => [
      ...(r.body?.trim() ? [{ id: `r${r.id}`, body: r.body }] : []),
      ...comments
        .filter((c) => c.pull_request_review_id === r.id && c.user?.login === ownerLogin && c.body?.trim())
        .map((c) => ({ id: `c${c.id}`, comment: c.id, file: c.path, line: c.line ?? c.original_line, hunk: c.diff_hunk, body: c.body })),
    ])
}

export const changesMessage = (results) => `fix: 리뷰 요청 반영\n\n${results.filter((r) => r.action === 'fixed').map((r) => `- ${r.note}`).join('\n')}\n\n${CHANGES_TRAILER}`
