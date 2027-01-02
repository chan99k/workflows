// 고친 파일을 검사해 올리고 지적에 답한다. 못 올리면 알리고 소유자에게 넘긴다. 막히지 않은 리뷰(KIND=pass)에서 모두 답하고 올릴 커밋이 없을 때만 ready 를 잇는다
import { existsSync, readFileSync } from 'node:fs'
import { FIX_REPLY_MARKER } from '../../lib/changes.mjs'
import { commitMessage, fixesLeft, parseReport, problem, pushFix, recordDeferred, targets } from '../../lib/fix.mjs'
import { gh, ghList } from '../../lib/gh.mjs'
import { notify, slackText } from '../../lib/notify.mjs'
import { markReady } from '../../lib/ready.mjs'
import { eligible, noteSkip, rewritableCommits, rewrite } from '../../lib/recompose.mjs'
import { deferredReply, fixedReply, rejectedReply, resolveThreads } from '../../lib/resolve.mjs'
import { at, positiveInt, quiet } from '../../lib/review.mjs'

const { MODE, REPO, PR, SHA, VERDICT, REPORT, CHANGES, BOT_LOGIN, REVIEWER_LOGIN, OWNER_LOGIN, MAX_BLOCKED, SLACK_WEBHOOK_URL, REBUTTAL, ANSWER_ALL, KIND, ROUND, AUTO_RESOLVE } = process.env
const all = ANSWER_ALL === 'true'
const rest = (path, body, method) => JSON.parse(body ? gh(['api', ...(method ? ['-X', method] : []), path, '--input', '-'], JSON.stringify(body)) : gh(['api', path]))
const comment = (body) => rest(`repos/${REPO}/issues/${PR}/comments`, { body })

// Slack 으로 못 보냈을 때만 PR 댓글로 남긴다
async function handOver(message) {
  if (!(await notify(SLACK_WEBHOOK_URL, slackText({ repo: REPO, pr: PR, message })))) comment(`<!-- agent-fix -->\n${message}`)
  gh(['pr', 'edit', PR, '--repo', REPO, '--add-reviewer', OWNER_LOGIN])
}

// 고친 커밋에서 test 가 실패하면 리뷰가 돌지 않으므로 여기서 알린다
// author 는 git 설정으로 흉내낼 수 있으므로 GitHub 서명까지 본다
const madeByApp = (c) => c.author?.login === BOT_LOGIN && c.commit?.verification?.verified === true

// 커밋 메시지의 표시는 누구나 넣을 수 있으므로 App 이 만든 지금의 head 일 때만 알린다
if (MODE === 'test-failed') {
  const head = rest(`repos/${REPO}/pulls/${PR}`)
  if (head.state !== 'open' || head.head.sha !== SHA || !madeByApp(rest(`repos/${REPO}/commits/${SHA}`))) process.exit(0)
  await handOver('bot 이 올린 커밋에서 테스트가 실패했습니다. 직접 확인해 주세요.')
  process.exit(0)
}

const pr = rest(`repos/${REPO}/pulls/${PR}`)
// 그 사이 새 push 가 있으면 그 커밋의 리뷰가 이어받는다
if (pr.state !== 'open' || pr.head.sha !== SHA) process.exit(0)
const commits = ghList(`repos/${REPO}/pulls/${PR}/commits?per_page=100`)
// 수정하는 동안 사람이 ready 로 바꿨으면 손대지 않는다
if (!eligible({ pr, repo: REPO, botLogin: BOT_LOGIN, sha: SHA, timeline: ghList(`repos/${REPO}/issues/${PR}/timeline`), commits })) process.exit(0)
const edits = fixesLeft(commits, positiveInt(MAX_BLOCKED, 'max-blocked'))
if (!edits && !all) process.exit(0)

// 답이 없는 지적. 남으면 ready 로 바꾸지 않는다
let missing = []
let made = null
try {
  const found = targets(VERDICT, SHA, { all, round: ROUND })
  // [필수]는 미룰 수 없다. 넘기는 것은 소유자가 Ready 버튼으로만 정한다
  const results = parseReport(REPORT, found.map((f) => f.id), all ? found.filter((f) => f.tag !== '필수').map((f) => f.id) : [])
  if (results.length === 0) throw new Error('수정 모델이 결과를 내지 못했습니다')
  const changes = edits && CHANGES && existsSync(CHANGES) ? JSON.parse(readFileSync(CHANGES, 'utf8')) : null
  const fixed = results.filter((r) => r.action === 'fixed')
  if (fixed.length > 0 && edits && !changes) throw new Error('수정 모델이 결과를 내지 못했습니다')
  // 위에 쌓인 PR 이 있으면 아래 브랜치에 커밋을 더할 때 충돌할 수 있어 올리지 않는다. 반려 답글은 그대로 단다
  const stacked = fixed.length > 0 && ghList(`repos/${REPO}/pulls?state=open&base=${encodeURIComponent(pr.head.ref)}`).length > 0
  const why = fixed.length === 0 ? (KIND === 'pass' ? null : '모든 지적을 반려했습니다') : !edits ? '자동 수정 횟수를 다 썼습니다' : stacked ? '이 브랜치 위에 쌓인 PR 이 있습니다' : problem(changes)
  made = why || fixed.length === 0 ? null : pushFix({ rest, repo: REPO, branch: pr.head.ref, sha: SHA, changes, message: commitMessage(results) })

  // 줄 댓글이 있으면 그 댓글에, 없으면 PR 댓글 하나에 모아 답한다
  const inline = ghList(`repos/${REPO}/pulls/${PR}/comments?per_page=100`).filter((c) => [BOT_LOGIN, REVIEWER_LOGIN].includes(c.user?.login))
  const parentOf = (id) => inline.find((c) => c.body?.includes(`<!-- ${id} -->`))
  // 이슈 기록이 안 되면(권한, 이슈 꺼짐) 그 지적은 답 없음으로 남긴다
  let issue = ''
  const deferred = results.filter((r) => r.action === 'deferred')
  if (deferred.length > 0) {
    try {
      const items = deferred.map((r) => ({ ...found.find((f) => f.id === r.id), url: parentOf(r.id)?.html_url }))
      issue = recordDeferred({ rest, ghList, repo: REPO, pr: PR, botLogin: BOT_LOGIN, items })
    } catch (error) {
      console.log(`::warning::후속 이슈 기록 실패: ${error.message.split('\n')[0]}`)
    }
  }
  const answeredIds = []
  const rest_ = []
  for (const r of results) {
    if (r.action === 'fixed' && !made) continue
    if (r.action === 'deferred' && !issue) continue
    const text = r.action === 'fixed' ? fixedReply(made, r.note) : r.action === 'deferred' ? deferredReply(r.note, issue) : rejectedReply(r.note)
    const parent = parentOf(r.id)
    if (parent) rest(`repos/${REPO}/pulls/${PR}/comments/${parent.id}/replies`, { body: `${text}\n${FIX_REPLY_MARKER}` })
    else rest_.push(`- \`${r.id}\` ${text}`)
    answeredIds.push(r.id)
  }
  if (rest_.length > 0) comment(`<!-- agent-fix -->\n${rest_.join('\n')}`)
  missing = found.filter((f) => !answeredIds.includes(f.id))
  // 모두 반려했고 답글이 모두 줄 댓글에 달렸으면, 답글 재리뷰가 판단하므로 아직 부르지 않는다
  const answered = REBUTTAL === 'true' && fixed.length === 0 && results.length === found.length && rest_.length === 0
  if (why && !answered && KIND !== 'pass') await handOver(`자동 수정을 올리지 않았습니다: ${why}.`)
} catch (error) {
  console.log(`::error::자동 수정 실패: ${error.message.split('\n')[0]}`)
  await handOver(KIND === 'pass' ? '지적에 답하지 못해 draft 로 둡니다. 넘기려면 Ready for review 를 누르세요.' : '자동 수정에 실패했습니다. 실행 log 를 확인해 주세요.')
  process.exit(1)
}

// 막히지 않은 리뷰에서 커밋 없이 끝났으면 여기서 ready 를 잇는다. 고친 커밋이 있으면 그 리뷰가 잇는다
if (KIND !== 'pass' || made) process.exit(0)
// 그 사이 새 push 가 있으면 스레드를 닫지 않는다
const now = rest(`repos/${REPO}/pulls/${PR}`)
if (now.state !== 'open' || now.head.sha !== SHA) process.exit(0)
if (AUTO_RESOLVE === 'true') resolveThreads({ rest, repo: REPO, pr: PR, reviewers: [BOT_LOGIN, REVIEWER_LOGIN], botLogin: BOT_LOGIN, ownerLogin: OWNER_LOGIN })
if (missing.length > 0) {
  await handOver(`답이 없는 지적이 있어 draft 로 둡니다: ${missing.map(at).join(', ')}. 넘기려면 Ready for review 를 누르세요.`)
  process.exit(0)
}
if (!now.draft) process.exit(0)
const originals = now.commits > 1 ? rewritableCommits({ ghList, repo: REPO, botLogin: BOT_LOGIN, pr: now, sha: SHA, skip: (why) => noteSkip({ rest, ghList, repo: REPO, number: PR, why }) }) : null
if (originals) {
  try {
    rewrite({ rest, repo: REPO, pr: now, sha: SHA, files: ghList(`repos/${REPO}/pulls/${PR}/files?per_page=100`), verdict: VERDICT, originals })
    process.exit(0)
  } catch (error) {
    await handOver(`커밋을 재정돈하지 못해 draft 로 둡니다: ${quiet(error.message.split('\n')[0])}`)
    process.exit(0)
  }
}
gh(['pr', 'edit', PR, '--repo', REPO, '--add-reviewer', OWNER_LOGIN])
await markReady({ repo: REPO, pr: PR, sha: SHA, owner: OWNER_LOGIN, slack: SLACK_WEBHOOK_URL })
