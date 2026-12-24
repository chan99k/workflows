// 고친 파일을 검사해 올리고 지적에 답한다. 못 올리면 알리고 소유자에게 넘긴다. 어느 경우에도 ready 로 바꾸지 않는다
import { existsSync, readFileSync } from 'node:fs'
import { commitMessage, fixesLeft, parseReport, problem, pushFix, targets } from '../../lib/fix.mjs'
import { gh, ghList } from '../../lib/gh.mjs'
import { notify, slackText } from '../../lib/notify.mjs'
import { eligible } from '../../lib/recompose.mjs'
import { positiveInt } from '../../lib/review.mjs'

const { MODE, REPO, PR, SHA, VERDICT, REPORT, CHANGES, BOT_LOGIN, REVIEWER_LOGIN, OWNER_LOGIN, MAX_BLOCKED, SLACK_WEBHOOK_URL, REBUTTAL } = process.env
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
  await handOver('자동 수정 커밋에서 테스트가 실패했습니다. 직접 확인해 주세요.')
  process.exit(0)
}

const pr = rest(`repos/${REPO}/pulls/${PR}`)
// 그 사이 새 push 가 있으면 그 커밋의 리뷰가 이어받는다
if (pr.state !== 'open' || pr.head.sha !== SHA) process.exit(0)
const commits = ghList(`repos/${REPO}/pulls/${PR}/commits?per_page=100`)
// 수정하는 동안 사람이 ready 로 바꿨으면 손대지 않는다
if (!eligible({ pr, repo: REPO, botLogin: BOT_LOGIN, sha: SHA, timeline: ghList(`repos/${REPO}/issues/${PR}/timeline`), commits }) || !fixesLeft(commits, positiveInt(MAX_BLOCKED, 'max-blocked'))) process.exit(0)

try {
  const found = targets(VERDICT, SHA)
  const results = parseReport(REPORT, found.map((f) => f.id))
  if (results.length === 0 || !CHANGES || !existsSync(CHANGES)) throw new Error('수정 모델이 결과를 내지 못했습니다')
  const changes = JSON.parse(readFileSync(CHANGES, 'utf8'))
  const fixed = results.filter((r) => r.action === 'fixed')
  // 위에 쌓인 PR 이 있으면 아래 브랜치에 커밋을 더할 때 충돌할 수 있어 올리지 않는다. 반려 답글은 그대로 단다
  const stacked = fixed.length > 0 && ghList(`repos/${REPO}/pulls?state=open&base=${encodeURIComponent(pr.head.ref)}`).length > 0
  const why = fixed.length === 0 ? '모든 지적을 반려했습니다' : stacked ? '이 브랜치 위에 쌓인 PR 이 있습니다' : problem(changes)
  const made = why ? null : pushFix({ rest, repo: REPO, branch: pr.head.ref, sha: SHA, changes, message: commitMessage(results) })

  // 줄 댓글이 있으면 그 댓글에, 없으면 PR 댓글 하나에 모아 답한다
  const inline = ghList(`repos/${REPO}/pulls/${PR}/comments?per_page=100`).filter((c) => [BOT_LOGIN, REVIEWER_LOGIN].includes(c.user?.login))
  const rest_ = []
  for (const r of results) {
    if (r.action === 'fixed' && !made) continue
    const text = r.action === 'fixed' ? `${made.slice(0, 7)} 에서 고쳤습니다. ${r.note}` : `반려합니다. ${r.note}`
    const parent = inline.find((c) => c.body?.includes(`<!-- ${r.id} -->`))
    if (parent) rest(`repos/${REPO}/pulls/${PR}/comments/${parent.id}/replies`, { body: text })
    else rest_.push(`- \`${r.id}\` ${text}`)
  }
  if (rest_.length > 0) comment(`<!-- agent-fix -->\n${rest_.join('\n')}`)
  // 모두 반려했고 답글이 모두 줄 댓글에 달렸으면, 답글 재리뷰가 판단하므로 아직 부르지 않는다
  const answered = REBUTTAL === 'true' && fixed.length === 0 && results.length === found.length && rest_.length === 0
  if (why && !answered) await handOver(`자동 수정을 올리지 않았습니다: ${why}.`)
} catch (error) {
  console.log(`::error::자동 수정 실패: ${error.message.split('\n')[0]}`)
  await handOver('자동 수정에 실패했습니다. 실행 log 를 확인해 주세요.')
  process.exit(1)
}
