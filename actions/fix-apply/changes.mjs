// 소유자의 Request changes 와 스레드 답글을 고친 결과를 커밋으로 더하고 답한다. 커밋을 더할 뿐 다시 쓰지 않아 ready 였던 PR 도 대상이다
import { existsSync, readFileSync } from 'node:fs'
import { changesMarker, changesMessage, replyMarker, requests } from '../../lib/changes.mjs'
import { parseReport, problem, pushFix, recordDeferred } from '../../lib/fix.mjs'
import { gh, ghList } from '../../lib/gh.mjs'
import { notify, slackText } from '../../lib/notify.mjs'
import { md } from '../../lib/review.mjs'

const { REPO, PR, SHA, REVIEWS, REPORT, CHANGES, OWNER_LOGIN, SLACK_WEBHOOK_URL, REPLIES, BOT_LOGIN, REVIEWER_LOGIN } = process.env
const numbers = (list) => (list ?? '').split(',').filter(Boolean).map(Number)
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

// 반영하지 못하면 표식을 남기지 않는다. 다시 Request changes 를 내거나 답글을 달면 함께 처리된다
async function fail(message) {
  if (!(await notify(SLACK_WEBHOOK_URL, slackText({ repo: REPO, pr: PR, message })))) comment(`<!-- agent-changes -->\n${message}`)
  if (REVIEWS) askReview()
}

let made = null
try {
  const pr = rest(`repos/${REPO}/pulls/${PR}`)
  if (pr.state !== 'open') process.exit(0)
  if (pr.head.sha !== SHA) throw new Error('그 사이 새 커밋이 올라왔습니다')
  const ids = numbers(REVIEWS)
  const replyIds = numbers(REPLIES)
  const comments = ghList(`repos/${REPO}/pulls/${PR}/comments?per_page=100`)
  const found = requests({ reviews: ghList(`repos/${REPO}/pulls/${PR}/reviews?per_page=100`), comments, ids, ownerLogin: OWNER_LOGIN, replyIds, logins: [BOT_LOGIN, REVIEWER_LOGIN] })
  // 본문도 줄 댓글도 없는 리뷰는 실패가 아니다. 표식을 남겨 다시 돌지 않게 한다. 그 사이 지운 답글은 그냥 지나간다
  if (found.length === 0) {
    if (ids.length === 0) process.exit(0)
    comment([...ids.map(changesMarker), '반영할 내용을 찾지 못했습니다. 리뷰 본문이나 줄 댓글에 적어 다시 Request changes 를 내 주세요.'].join('\n'))
    askReview()
    process.exit(0)
  }
  const results = parseReport(REPORT, found.map((f) => f.id), found.filter((f) => f.reply).map((f) => f.id), true)
  if (results.length === 0) throw new Error('수정 모델이 결과를 내지 못했습니다')
  const fixed = results.filter((r) => r.action === 'fixed')
  if (fixed.length > 0) {
    if (!CHANGES || !existsSync(CHANGES)) throw new Error('수정 모델이 결과를 내지 못했습니다')
    const changes = JSON.parse(readFileSync(CHANGES, 'utf8'))
    const why = problem(changes)
    if (why) throw new Error(why)
    made = pushFix({ rest, repo: REPO, branch: pr.head.ref, sha: SHA, changes, message: changesMessage(results) })
  }

  // 이슈 기록이 안 되면(권한, 이슈 꺼짐) 그 사실을 답한다
  let issue = ''
  const deferred = found.filter((f) => results.some((r) => r.id === f.id && r.action === 'deferred'))
  if (deferred.length > 0) {
    warn('후속 이슈 기록 실패', () => {
      const items = deferred.map((f) => ({ id: f.id, tag: '요청', file: f.file, line: f.line, url: comments.find((c) => c.id === f.reply)?.html_url }))
      issue = recordDeferred({ rest, ghList, repo: REPO, pr: PR, botLogin: BOT_LOGIN, items })
    })
  }

  const text = (r) => {
    if (r.action === 'fixed') return `${made.slice(0, 7)} 에서 반영했습니다. ${md(r.note)}`
    if (r.action === 'answered') return md(r.note)
    if (r.action === 'deferred') return issue ? `이슈에 기록했습니다: ${issue}\n${md(r.note)}` : `이슈에 기록하지 못했습니다. ${md(r.note)}`
    return `반영하지 않았습니다. ${md(r.note)}`
  }
  const lines = found.flatMap((request) => {
    const result = results.find((r) => r.id === request.id)
    if (!result) return [`- 답하지 못한 요청이 있습니다${request.file ? `: \`${request.file}\`` : ''}`]
    return request.comment ? [] : [`- 리뷰 본문: ${text(result)}`]
  })
  // 커밋을 올린 뒤에는 표식을 먼저 남긴다. 뒤의 답글이 실패해도 같은 요청을 다시 반영하지 않는다.
  // 답글만 있고 커밋이 없으면 PR 댓글과 리뷰 재요청 없이 스레드에만 답한다
  if (ids.length > 0 || made) {
    comment([...ids.map(changesMarker), ...(made ? replyIds.map(replyMarker) : []), made ? `요청하신 내용을 ${made.slice(0, 7)} 커밋으로 올렸습니다.` : '요청을 확인했고 코드는 바꾸지 않았습니다.', ...lines].join('\n'))
  }
  for (const request of found) {
    const result = results.find((r) => r.id === request.id)
    // 답글 요청은 답이 없어도 표식을 남긴다. 남지 않으면 다음 신호마다 다시 돈다
    const body = result ? text(result) : request.reply ? '이 답글에는 답하지 못했습니다. 다시 적어 주세요.' : null
    if (request.comment && body) warn('줄 댓글 답글 실패', () => rest(`repos/${REPO}/pulls/${PR}/comments/${request.comment}/replies`, { body: request.reply ? `${body}\n${replyMarker(request.reply)}` : body }))
  }
  warn('쌓인 PR 안내 실패', () => {
    const above = made ? ghList(`repos/${REPO}/pulls?state=open&base=${encodeURIComponent(pr.head.ref)}`).map((p) => `#${p.number}`) : []
    if (above.length > 0) comment(`<!-- agent-changes -->\n이 브랜치 위에 쌓인 PR(${above.join(', ')})은 새 커밋을 반영해야 할 수 있습니다.`)
  })
  if (ids.length > 0 || made) warn('리뷰 재요청 실패', askReview)
} catch (error) {
  console.log(`::error::리뷰 요청 반영 실패: ${error.message.split('\n')[0]}`)
  await fail(made ? `요청을 반영한 ${made.slice(0, 7)} 커밋은 올렸지만 답글을 남기지 못했습니다.` : '요청을 자동으로 반영하지 못했습니다. 실행 log 를 확인해 주세요.')
  process.exit(1)
}
