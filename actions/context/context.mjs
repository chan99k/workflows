import { appendFileSync } from 'node:fs'
import { pendingReplies, pendingReviews } from '../../lib/changes.mjs'
import { gh, ghList } from '../../lib/gh.mjs'
import { recomposedHead } from '../../lib/recompose.mjs'
import { blockedHead, rebuttalDue, stopped } from '../../lib/replies.mjs'
import { countBlocked, positiveInt, selectPr } from '../../lib/review.mjs'

const { REPO, SHA, BASE, BOT_LOGIN, REVIEWER_LOGIN, MAX_BLOCKED, STOP_FINDINGS, GITHUB_OUTPUT, REPLY_TITLE, REPLY_EVENT, OWNER_LOGIN, REBUTTAL_ENABLED, THREAD_REPLY_ENABLED } = process.env
const stopFindings = positiveInt(STOP_FINDINGS, 'stop-findings')
const maxBlocked = positiveInt(MAX_BLOCKED, 'max-blocked')
const reviewers = [BOT_LOGIN, REVIEWER_LOGIN]
const done = (run, mode, number, sha) => {
  console.log(`pr=${number ?? '-'} run=${run} mode=${mode}`)
  appendFileSync(GITHUB_OUTPUT, `run=${run}\nmode=${mode}\npr=${number ?? ''}\nsha=${sha}\n`)
  process.exit(0)
}

// Request changes 신호. 답글 신호와 같이 제목의 번호만 받는다. 제목은 PR 브랜치가 정하므로 이벤트 종류까지 맞아야 한다
const changed = REPLY_EVENT === 'pull_request_review' ? /^changes (\d+)$/.exec(REPLY_TITLE ?? '')?.[1] : undefined
if (changed) {
  const target = JSON.parse(gh(['api', `repos/${REPO}/pulls/${changed}`]))
  const ids = pendingReviews({ pr: target, repo: REPO, botLogin: BOT_LOGIN, ownerLogin: OWNER_LOGIN, reviews: ghList(`repos/${REPO}/pulls/${changed}/reviews?per_page=100`), issueComments: ghList(`repos/${REPO}/issues/${changed}/comments?per_page=100`) })
  appendFileSync(GITHUB_OUTPUT, `reviews=${ids.join(',')}\n`)
  done(ids.length > 0, 'changes', changed, target.head.sha)
}

// 답글 신호. 신호 workflow 는 PR 브랜치의 파일이라 제목의 번호만 받고, 조건은 모두 API 로 다시 확인한다
if (REPLY_EVENT && REPLY_EVENT !== 'pull_request') {
  const number = REPLY_EVENT === 'pull_request_review_comment' ? /^reply (\d+)$/.exec(REPLY_TITLE ?? '')?.[1] : undefined
  if (!number) done(false, 'rebuttal', undefined, '')
  const target = JSON.parse(gh(['api', `repos/${REPO}/pulls/${number}`]))
  const reviews = ghList(`repos/${REPO}/pulls/${number}/reviews?per_page=100`)
  const comments = ghList(`repos/${REPO}/pulls/${number}/comments?per_page=100`)
  // 중단 규칙에 이미 걸린 PR 은 답글로도 다시 리뷰하지 않는다
  const halted = countBlocked(reviews, reviewers, stopFindings) >= maxBlocked || stopped(reviews, reviewers)
  const due = REBUTTAL_ENABLED === 'true' && !halted && rebuttalDue({ pr: target, repo: REPO, base: BASE, botLogin: BOT_LOGIN, ownerLogin: OWNER_LOGIN, reviewers, reviews, comments })
  if (due || THREAD_REPLY_ENABLED !== 'true') done(due, 'rebuttal', due ? number : undefined, target.head.sha)

  // 다시 리뷰할 답글이 아니면 구현 에이전트가 읽고 답한다
  const waiting = REBUTTAL_ENABLED === 'true' && !halted && target.draft && blockedHead(reviews, reviewers, target.head.sha)
  const ids = pendingReplies({ pr: target, repo: REPO, botLogin: BOT_LOGIN, ownerLogin: OWNER_LOGIN, reviews, comments, issueComments: ghList(`repos/${REPO}/issues/${number}/comments?per_page=100`), blockedBy: waiting ? reviewers : [], reviewers: REBUTTAL_ENABLED === 'true' ? reviewers : [] })
  appendFileSync(GITHUB_OUTPUT, `replies=${ids.join(',')}\n`)
  done(ids.length > 0, 'changes', ids.length > 0 ? number : undefined, target.head.sha)
}

// PR 번호는 PR 이 올린 artifact 를 믿지 않고 head SHA 로 API 에서 찾는다
const pr = selectPr(ghList(`repos/${REPO}/commits/${SHA}/pulls`), { sha: SHA, repo: REPO, base: BASE, botLogin: BOT_LOGIN })
const reviews = pr ? ghList(`repos/${REPO}/pulls/${pr.number}/reviews`) : []
const blocked = countBlocked(reviews, reviewers, stopFindings)
const run = Boolean(pr) && blocked < maxBlocked && !stopped(reviews, reviewers)
const mode = run && pr.draft && recomposedHead(ghList(`repos/${REPO}/issues/${pr.number}/comments`), BOT_LOGIN, SHA) ? 'ready' : 'review'
console.log(`blocked=${blocked}`)
done(run, mode, pr?.number, SHA)
