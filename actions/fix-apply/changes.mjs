// 소유자의 Request changes 를 고친 결과를 커밋으로 더하고 답한다. 커밋을 더할 뿐 다시 쓰지 않아 ready 였던 PR 도 대상이다
import { existsSync, readFileSync } from 'node:fs'
import { changesMarker, changesMessage, requests } from '../../lib/changes.mjs'
import { parseReport, problem, pushFix } from '../../lib/fix.mjs'
import { gh, ghList } from '../../lib/gh.mjs'
import { notify, slackText } from '../../lib/notify.mjs'

const { REPO, PR, SHA, REVIEWS, REPORT, CHANGES, OWNER_LOGIN, SLACK_WEBHOOK_URL } = process.env
const rest = (path, body, method) => JSON.parse(body ? gh(['api', ...(method ? ['-X', method] : []), path, '--input', '-'], JSON.stringify(body)) : gh(['api', path]))
const comment = (body) => rest(`repos/${REPO}/issues/${PR}/comments`, { body })
const askReview = () => gh(['pr', 'edit', PR, '--repo', REPO, '--add-reviewer', OWNER_LOGIN])

const warn = (what, run) => {
  try {
    run()
  } catch (error) {
    console.log(`::warning::${what}: ${error.message.split('\n')[0]}`)
  }
}

// 반영하지 못하면 표식을 남기지 않는다. 다시 Request changes 를 내면 함께 처리된다
async function fail(message) {
  if (!(await notify(SLACK_WEBHOOK_URL, slackText({ repo: REPO, pr: PR, message })))) comment(`<!-- agent-changes -->\n${message}`)
  askReview()
}

let made = null
try {
  const pr = rest(`repos/${REPO}/pulls/${PR}`)
  if (pr.state !== 'open') process.exit(0)
  if (pr.head.sha !== SHA) throw new Error('그 사이 새 커밋이 올라왔습니다')
  const ids = REVIEWS.split(',').map(Number)
  const found = requests({ reviews: ghList(`repos/${REPO}/pulls/${PR}/reviews?per_page=100`), comments: ghList(`repos/${REPO}/pulls/${PR}/comments?per_page=100`), ids, ownerLogin: OWNER_LOGIN })
  // 본문도 줄 댓글도 없는 리뷰는 실패가 아니다. 표식을 남겨 다시 돌지 않게 한다
  if (found.length === 0) {
    comment([...ids.map(changesMarker), '반영할 내용을 찾지 못했습니다. 리뷰 본문이나 줄 댓글에 적어 다시 Request changes 를 내 주세요.'].join('\n'))
    askReview()
    process.exit(0)
  }
  const results = parseReport(REPORT, found.map((f) => f.id))
  if (results.length === 0) throw new Error('수정 모델이 결과를 내지 못했습니다')
  const fixed = results.filter((r) => r.action === 'fixed')
  if (fixed.length > 0) {
    if (!CHANGES || !existsSync(CHANGES)) throw new Error('수정 모델이 결과를 내지 못했습니다')
    const changes = JSON.parse(readFileSync(CHANGES, 'utf8'))
    const why = problem(changes)
    if (why) throw new Error(why)
    made = pushFix({ rest, repo: REPO, branch: pr.head.ref, sha: SHA, changes, message: changesMessage(results) })
  }

  const text = (r) => (r.action === 'fixed' ? `${made.slice(0, 7)} 에서 반영했습니다. ${r.note}` : `반영하지 않았습니다. ${r.note}`)
  const lines = found.flatMap((request) => {
    const result = results.find((r) => r.id === request.id)
    if (!result) return [`- 답하지 못한 요청이 있습니다${request.file ? `: \`${request.file}\`` : ''}`]
    return request.comment ? [] : [`- 리뷰 본문: ${text(result)}`]
  })
  // 커밋을 올린 뒤에는 표식을 먼저 남긴다. 뒤의 답글이 실패해도 같은 리뷰를 다시 반영하지 않는다
  comment([...ids.map(changesMarker), made ? `요청하신 내용을 ${made.slice(0, 7)} 커밋으로 올렸습니다.` : '요청을 확인했고 코드는 바꾸지 않았습니다.', ...lines].join('\n'))
  for (const request of found) {
    const result = results.find((r) => r.id === request.id)
    if (request.comment && result) warn('줄 댓글 답글 실패', () => rest(`repos/${REPO}/pulls/${PR}/comments/${request.comment}/replies`, { body: text(result) }))
  }
  warn('쌓인 PR 안내 실패', () => {
    const above = made ? ghList(`repos/${REPO}/pulls?state=open&base=${encodeURIComponent(pr.head.ref)}`).map((p) => `#${p.number}`) : []
    if (above.length > 0) comment(`<!-- agent-changes -->\n이 브랜치 위에 쌓인 PR(${above.join(', ')})은 새 커밋을 반영해야 할 수 있습니다.`)
  })
  warn('리뷰 재요청 실패', askReview)
} catch (error) {
  console.log(`::error::리뷰 요청 반영 실패: ${error.message.split('\n')[0]}`)
  await fail(made ? `Request changes 를 반영한 ${made.slice(0, 7)} 커밋은 올렸지만 답글을 남기지 못했습니다.` : 'Request changes 를 자동으로 반영하지 못했습니다. 실행 log 를 확인해 주세요.')
  process.exit(1)
}
