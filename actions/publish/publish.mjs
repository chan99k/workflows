import { appendFileSync } from 'node:fs'
import { fixesLeft, shouldFix } from '../../lib/fix.mjs'
import { gh, ghList } from '../../lib/gh.mjs'
import { notify, slackText } from '../../lib/notify.mjs'
import { markReady } from '../../lib/ready.mjs'
import { hideReviews, planOutdated } from '../../lib/outdated.mjs'
import { resolveThreads } from '../../lib/resolve.mjs'
import { rebuttalMarker } from '../../lib/replies.mjs'
import { eligible, noteSkip, recomposedHead, rewritableCommits, rewrite } from '../../lib/recompose.mjs'
import { countBlocked, decide, positiveInt, readiedBy, stopNotice } from '../../lib/review.mjs'

const { MODE, REPO, PR, SHA, VERDICT, BOT_LOGIN, REVIEWER_LOGIN, REVIEW_TOKEN, OWNER_LOGIN, MAX_BLOCKED, STOP_FINDINGS, SLACK_WEBHOOK_URL, REVIEW_MINT_FAILED, GITHUB_OUTPUT, AUTOFIX, ANSWER_ALL, AUTO_RESOLVE, HIDE_OUTDATED } = process.env
const alert = (message) => notify(SLACK_WEBHOOK_URL, slackText({ repo: REPO, pr: PR, message }))
// 리뷰 App 을 쓰기 전의 리뷰와 토큰이 없어 대신 게시한 리뷰도 회차에 센다
const reviewers = [BOT_LOGIN, REVIEWER_LOGIN]
const ready = () => ({ repo: REPO, pr: PR, owner: OWNER_LOGIN, slack: SLACK_WEBHOOK_URL })
const view = () => JSON.parse(gh(['api', `repos/${REPO}/pulls/${PR}`]))

const rest = (path, body, method) => JSON.parse(body ? gh(['api', ...(method ? ['-X', method] : []), path, '--input', '-'], JSON.stringify(body)) : gh(['api', path]))

const pr = view()

// 재정돈한 head 에서 test 가 통과한 실행. 내용이 리뷰한 것과 같으므로 모델 없이 ready 로 바꾼다
if (MODE === 'ready') {
  const marked = recomposedHead(ghList(`repos/${REPO}/issues/${PR}/comments`), BOT_LOGIN, SHA)
  if (marked && pr.state === 'open' && pr.draft && pr.head.sha === SHA) {
    gh(['pr', 'edit', PR, '--repo', REPO, '--add-reviewer', OWNER_LOGIN])
    await markReady({ ...ready(), sha: SHA })
  }
  process.exit(0)
}
const stopFindings = positiveInt(STOP_FINDINGS, 'stop-findings')
const priorBlocked = countBlocked(ghList(`repos/${REPO}/pulls/${PR}/reviews`), reviewers, stopFindings, SHA)
const files = ghList(`repos/${REPO}/pulls/${PR}/files?per_page=100`)
const input = { verdict: VERDICT ?? '', files, prBody: pr.body ?? '', priorBlocked, stopFindings, maxBlocked: positiveInt(MAX_BLOCKED, 'max-blocked'), rebuttal: MODE === 'rebuttal' }
let decision = decide({ ...input, reviewedSha: SHA, headSha: pr.head.sha })
let reviewed = SHA

// ready 가 되기 전에 커밋을 재정돈한다. 커밋이 하나면 정돈할 것이 없다
const prCommits = () => ghList(`repos/${REPO}/pulls/${PR}/commits?per_page=100`)
function answerable() {
  return eligible({ pr, repo: REPO, botLogin: BOT_LOGIN, sha: SHA, timeline: ghList(`repos/${REPO}/issues/${PR}/timeline`), commits: prCommits() })
}
const skip = (why) => noteSkip({ rest, ghList, repo: REPO, number: PR, why })
const rewritable = () => rewritableCommits({ ghList, repo: REPO, botLogin: BOT_LOGIN, pr, sha: SHA, skip })
// 자동 수정과 재정돈은 레포 변수 AGENT_AUTOFIX_ENABLED=true 일 때만 한다. 리뷰와 ready 전환은 이 값과 무관하다
const autofix = AUTOFIX === 'true'
if (!autofix) console.log('::notice::자동 수정과 재정돈은 꺼져 있습니다(AGENT_AUTOFIX_ENABLED 가 true 가 아님)')
// 모든 지적에 답이 달릴 때까지 ready 를 미룬다. 답할 구현 에이전트를 부를 수 있는 PR 만 미룬다
const hold = autofix && ANSWER_ALL === 'true' && decision.ready && decision.findings > 0 && pr.draft && answerable()
if (hold) decision = { ...decision, ready: false, requestOwner: false }
const originals = autofix && decision.ready && pr.commits > 1 ? rewritable() : null
if (!autofix && decision.ready && pr.commits > 1 && pr.state === 'open' && pr.user.login === BOT_LOGIN) skip('이 레포는 자동 수정이 꺼져 있습니다(AGENT_AUTOFIX_ENABLED)')
if (originals) {
  try {
    reviewed = rewrite({ rest, repo: REPO, pr, sha: SHA, files, verdict: VERDICT, originals }).head
    decision = { ...decide({ ...input, reviewedSha: reviewed, headSha: reviewed }), ready: false, requestOwner: false }
  } catch (error) {
    if (reviewed !== SHA) throw error
    if (view().head.sha !== SHA) process.exit(0)
    console.log(`::warning::커밋 재정돈 실패: ${error.message}`)
    decision = decide({ ...input, reviewedSha: SHA, headSha: SHA, historyProblem: error.message.split('\n')[0] })
  }
}
console.log(`result=${decision.result}`)
if (decision.result === 'stale' || pr.state !== 'open') process.exit(0)

if (REVIEW_MINT_FAILED) await alert('리뷰 App 토큰 발급에 실패해 PR 작성 App 명의로 게시합니다.')
// 중단 알림은 게시 직전까지 head 가 그대로일 때만 남긴다(stale 은 위에서 끝난다). 리뷰보다 먼저 올린다. 리뷰가 올라가면 회차가 차서 다음 실행이 건너뛰므로,
// 알림이 실패했을 때 다시 돌려도 영영 안 나간다
if (decision.stop) {
  const body = stopNotice({ owner: OWNER_LOGIN, rounds: priorBlocked + 1, stopFindings, rebuttal: MODE === 'rebuttal', remaining: decision.remaining })
  gh(['api', `repos/${REPO}/issues/${PR}/comments`, '--input', '-'], JSON.stringify({ body }), REVIEW_TOKEN)
  await alert(MODE === 'rebuttal' ? `자동 작업을 중단했습니다. 답글 재리뷰에서도 [필수]가 남았습니다: ${decision.remaining.join(', ')}. 넘기려면 Ready for review 를 누르세요.` : `자동 작업을 중단했습니다. 막힌 회차 ${priorBlocked + 1}번.`)
}
// 답글 재리뷰는 head 마다 한 번이다. 표식이 그 횟수를 센다
const post = (body, comments) => gh(['api', `repos/${REPO}/pulls/${PR}/reviews`, '--input', '-'], JSON.stringify({ commit_id: reviewed, event: 'COMMENT', body: MODE === 'rebuttal' ? `${body}\n\n${rebuttalMarker(SHA)}` : body, comments }), REVIEW_TOKEN)
// 새 head 의 리뷰를 올리면 봇의 옛 리뷰 총평을 접는다
const asReviewer = (path, body) => JSON.parse(gh(['api', path, '--input', '-'], JSON.stringify(body), REVIEW_TOKEN))
const old = HIDE_OUTDATED === 'true' ? planOutdated({ rest: asReviewer, ghList, repo: REPO, pr: PR, reviewers, sha: reviewed, botLogin: BOT_LOGIN, ownerLogin: OWNER_LOGIN }) : { hide: [], note: '' }
const withOld = (body) => (old.note ? `${body}\n\n${old.note}` : body)
// 판정 실패, 비밀값 감지는 지적이 아니라 알림이다. Slack 으로 못 보냈을 때만 리뷰에 남긴다
if (!(decision.result === 'error' && await alert(decision.note))) {
  try {
    post(withOld(decision.body), decision.comments)
  } catch (error) {
    // 422 는 GitHub 가 받지 않았다는 답이다. 응답만 잃은 실패를 다시 올리면 리뷰가 두 번 달린다
    if (decision.comments.length === 0 || !/HTTP 422/.test(`${error.message}${error.stderr ?? ''}`)) throw error
    // 줄 위치를 GitHub 가 거절하면 지적을 잃지 않게 본문에 모두 싣는다
    console.log(`::warning::인라인 댓글 게시 실패, 본문에 모아 게시한다: ${error.message}`)
    post(withOld(decision.fallbackBody), [])
  }
  hideReviews({ rest: asReviewer, reviews: old.hide })
}

// [필수]가 없다고 판정했으면 답으로 끝난 스레드를 닫는다
if (AUTO_RESOLVE === 'true' && !['blocked', 'error'].includes(decision.result) && view().head.sha === reviewed) resolveThreads({ rest, repo: REPO, pr: PR, reviewers, botLogin: BOT_LOGIN, ownerLogin: OWNER_LOGIN, rebuttal: MODE === 'rebuttal' })

// ready 직전에 head 를 다시 확인한다. 그 뒤의 push 는 open-pr action 이 draft 로 되돌린다
if (view().head.sha !== reviewed) process.exit(0)
// ready 전환이 실패해도 리뷰 요청은 남아야 하므로 요청을 먼저 한다
if (decision.requestOwner) gh(['pr', 'edit', PR, '--repo', REPO, '--add-reviewer', OWNER_LOGIN])
if (decision.ready && pr.draft) await markReady({ ...ready(), sha: reviewed })
if (!decision.ready && !pr.draft && !readiedBy(ghList(`repos/${REPO}/issues/${PR}/timeline`), OWNER_LOGIN)) gh(['pr', 'ready', PR, '--undo', '--repo', REPO])

// [필수]로 막혔고 중단이 아니면 구현 에이전트에게 넘긴다. 대상은 재정돈과 같다(사람이 본 적 없는 봇 PR). 커밋을 더할 뿐이라 겹침은 보지 않는다
// 바깥 조건은 shouldFix 와 겹치지만, 해당 없을 때 커밋과 timeline 조회를 건너뛴다
const handToAgent = (kind, edits) => appendFileSync(GITHUB_OUTPUT, `fix=true\nkind=${kind}\nedits=${edits}\nround=${MODE === 'rebuttal' ? 'r' : ''}\n`)
if (hold) {
  handToAgent('pass', fixesLeft(prCommits(), input.maxBlocked))
} else if (autofix && decision.result === 'blocked' && !decision.stop) {
  const target = { pr, repo: REPO, botLogin: BOT_LOGIN, sha: SHA, commits: prCommits(), timeline: ghList(`repos/${REPO}/issues/${PR}/timeline`) }
  if (shouldFix({ autofix, decision, maxBlocked: input.maxBlocked, ...target })) handToAgent('blocked', true)
}
