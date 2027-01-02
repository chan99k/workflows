// 봇이 PR 을 ready 로 바꾸는 걸음
import { gh, ghList } from './gh.mjs'
import { notify, slackText } from './notify.mjs'
import { readiedBy } from './review.mjs'

// head 확인과 ready 전환 사이에 push 가 끼면 리뷰하지 않은 커밋이 ready 가 된다. 바꾼 직후 head 를 다시 보고, 움직였으면 draft 로 되돌리고 소유자를 부른다.
// 리뷰 요청은 ready 전에 이미 했으므로 다시 요청해도 알림이 가지 않는다. 댓글로 부른다
export async function markReady({ repo, pr, sha, owner, slack }) {
  gh(['pr', 'ready', pr, '--repo', repo])
  const now = JSON.parse(gh(['api', `repos/${repo}/pulls/${pr}`]))
  if (now.state !== 'open' || now.head.sha === sha) return
  // agent-pr 이 먼저 되돌렸거나 소유자가 직접 Ready 를 눌렀으면 상태는 건드리지 않는다
  // undo 가 실패해도 소유자에게 알리는 걸음은 건너뛰지 않는다. 알린 뒤에 실패를 다시 던진다
  let undoError
  try {
    if (!now.draft && !readiedBy(ghList(`repos/${repo}/issues/${pr}/timeline`), owner)) gh(['pr', 'ready', pr, '--undo', '--repo', repo])
  } catch (e) {
    undoError = e
  }
  const message = undoError
    ? 'ready 로 바꾸는 사이에 새 커밋이 올라왔는데 draft 로 되돌리지 못했습니다. 그 커밋의 리뷰 결과를 직접 확인해 주세요.'
    : 'ready 로 바꾸는 사이에 새 커밋이 올라왔습니다. 그 커밋의 리뷰 결과를 직접 확인해 주세요.'
  // 댓글이 실패해도 Slack 은 보낸다
  let commentError
  try {
    gh(['api', `repos/${repo}/issues/${pr}/comments`, '--input', '-'], JSON.stringify({ body: `<!-- agent-ready-recheck -->\n@${owner} ${message}` }))
  } catch (e) {
    commentError = e
  }
  await notify(slack, slackText({ repo, pr, message }))
  if (undoError && commentError) throw new AggregateError([undoError, commentError], 'draft 되돌리기와 댓글 게시가 모두 실패했습니다')
  if (undoError || commentError) throw undoError ?? commentError
}
