// 로컬이나 원격의 Claude 세션이 소유자 계정으로 단 PR 답글을 봇 명의로 옮긴다. 입출력 없는 판정만 둔다(test/relay.test.mjs)

// 본문 끝의 꼬리말만 본다. 사람이 꼬리말을 인용한 글은 건드리지 않는다
const FOOTER = /(?:\r?\n)*(?:---(?:\r?\n)+)?_?Generated (?:by|with) \[Claude Code\]\([^)\s]*\)_?\s*$/

// 옮길 댓글이면 새 본문과 게시할 곳을, 아니면 null 을 준다. kind: review(줄 댓글 답글) | issue(PR 대화 댓글)
export function relayTarget({ event, repo, ownerLogin }) {
  const { action, comment, pull_request: pull, issue } = event
  if (action !== 'created' || comment?.user?.login !== ownerLogin || !FOOTER.test(comment.body ?? '')) return null
  const body = comment.body.replace(FOOTER, '').trim()
  if (!body) return null
  if (pull) {
    // 새 지적(답글이 아닌 줄 댓글)은 같은 자리에 다시 만들 수 없어 둔다
    if (!comment.in_reply_to_id) return null
    return { kind: 'review', body, create: `repos/${repo}/pulls/${pull.number}/comments/${comment.in_reply_to_id}/replies`, remove: `repos/${repo}/pulls/comments/${comment.id}` }
  }
  if (!issue?.pull_request) return null
  return { kind: 'issue', body, create: `repos/${repo}/issues/${issue.number}/comments`, remove: `repos/${repo}/issues/comments/${comment.id}` }
}
