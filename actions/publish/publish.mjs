import { gh, ghList } from '../../lib/gh.mjs'
import { countBlocked, decide } from '../../lib/review.mjs'

const { REPO, PR, SHA, VERDICT, BOT_LOGIN, OWNER_LOGIN, MAX_BLOCKED } = process.env
const view = () => JSON.parse(gh(['api', `repos/${REPO}/pulls/${PR}`]))

const pr = view()
const decision = decide({
  verdict: VERDICT ?? '',
  reviewedSha: SHA,
  headSha: pr.head.sha,
  files: ghList(`repos/${REPO}/pulls/${PR}/files?per_page=100`),
  priorBlocked: countBlocked(ghList(`repos/${REPO}/pulls/${PR}/reviews`), BOT_LOGIN),
  maxBlocked: Number(MAX_BLOCKED),
})
console.log(`result=${decision.result}`)
if (decision.result === 'stale' || pr.state !== 'open') process.exit(0)

gh(['api', `repos/${REPO}/pulls/${PR}/reviews`, '--input', '-'], JSON.stringify({ commit_id: SHA, event: 'COMMENT', body: decision.body }))

// ready 직전에 head 를 다시 확인한다. 그 뒤의 push 는 open-pr action 이 draft 로 되돌린다
if (view().head.sha !== SHA) process.exit(0)
// ready 전환이 실패해도 리뷰 요청은 남아야 하므로 요청을 먼저 한다
if (decision.requestOwner) gh(['pr', 'edit', PR, '--repo', REPO, '--add-reviewer', OWNER_LOGIN])
if (decision.ready && pr.draft) gh(['pr', 'ready', PR, '--repo', REPO])
if (!decision.ready && !pr.draft) gh(['pr', 'ready', PR, '--undo', '--repo', REPO])
