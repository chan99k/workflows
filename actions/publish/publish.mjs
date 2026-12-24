import { gh, ghList } from '../../lib/gh.mjs'
import { countBlocked, decide, positiveInt, stopNotice } from '../../lib/review.mjs'

const { REPO, PR, SHA, VERDICT, BOT_LOGIN, OWNER_LOGIN, MAX_BLOCKED, STOP_FINDINGS } = process.env
const view = () => JSON.parse(gh(['api', `repos/${REPO}/pulls/${PR}`]))

const pr = view()
const stopFindings = positiveInt(STOP_FINDINGS, 'stop-findings')
const priorBlocked = countBlocked(ghList(`repos/${REPO}/pulls/${PR}/reviews`), BOT_LOGIN, stopFindings, SHA)
const decision = decide({
  verdict: VERDICT ?? '',
  reviewedSha: SHA,
  headSha: pr.head.sha,
  files: ghList(`repos/${REPO}/pulls/${PR}/files?per_page=100`),
  prBody: pr.body ?? '',
  priorBlocked,
  stopFindings,
  maxBlocked: positiveInt(MAX_BLOCKED, 'max-blocked'),
})
console.log(`result=${decision.result}`)
if (decision.result === 'stale' || pr.state !== 'open') process.exit(0)

// 중단 알림은 게시 직전까지 head 가 그대로일 때만 남긴다(stale 은 위에서 끝난다). 리뷰보다 먼저 올린다. 리뷰가 올라가면 회차가 차서 다음 실행이 건너뛰므로,
// 알림이 실패했을 때 다시 돌려도 영영 안 나간다
if (decision.stop) {
  const body = stopNotice({ owner: OWNER_LOGIN, rounds: priorBlocked + 1, stopFindings })
  gh(['api', `repos/${REPO}/issues/${PR}/comments`, '--input', '-'], JSON.stringify({ body }))
}
const post = (body, comments) => gh(['api', `repos/${REPO}/pulls/${PR}/reviews`, '--input', '-'], JSON.stringify({ commit_id: SHA, event: 'COMMENT', body, comments }))
try {
  post(decision.body, decision.comments)
} catch (error) {
  // 422 는 GitHub 가 받지 않았다는 답이다. 응답만 잃은 실패를 다시 올리면 리뷰가 두 번 달린다
  if (decision.comments.length === 0 || !/HTTP 422/.test(`${error.message}${error.stderr ?? ''}`)) throw error
  // 줄 위치를 GitHub 가 거절하면 지적을 잃지 않게 본문에 모두 싣는다
  console.log(`::warning::인라인 댓글 게시 실패, 본문에 모아 게시한다: ${error.message}`)
  post(decision.fallbackBody, [])
}

// ready 직전에 head 를 다시 확인한다. 그 뒤의 push 는 open-pr action 이 draft 로 되돌린다
if (view().head.sha !== SHA) process.exit(0)
// ready 전환이 실패해도 리뷰 요청은 남아야 하므로 요청을 먼저 한다
if (decision.requestOwner) gh(['pr', 'edit', PR, '--repo', REPO, '--add-reviewer', OWNER_LOGIN])
if (decision.ready && pr.draft) gh(['pr', 'ready', PR, '--repo', REPO])
if (!decision.ready && !pr.draft) gh(['pr', 'ready', PR, '--undo', '--repo', REPO])
