import { appendFileSync } from 'node:fs'
import { ghList } from '../../lib/gh.mjs'
import { recomposedHead } from '../../lib/recompose.mjs'
import { countBlocked, positiveInt, selectPr } from '../../lib/review.mjs'

const { REPO, SHA, BASE, BOT_LOGIN, REVIEWER_LOGIN, MAX_BLOCKED, STOP_FINDINGS, GITHUB_OUTPUT } = process.env
const stopFindings = positiveInt(STOP_FINDINGS, 'stop-findings')
const maxBlocked = positiveInt(MAX_BLOCKED, 'max-blocked')
// PR 번호는 PR 이 올린 artifact 를 믿지 않고 head SHA 로 API 에서 찾는다
const pr = selectPr(ghList(`repos/${REPO}/commits/${SHA}/pulls`), { sha: SHA, repo: REPO, base: BASE, botLogin: BOT_LOGIN })
const blocked = pr ? countBlocked(ghList(`repos/${REPO}/pulls/${pr.number}/reviews`), [BOT_LOGIN, REVIEWER_LOGIN], stopFindings) : 0
const run = Boolean(pr) && blocked < maxBlocked
const mode = run && pr.draft && recomposedHead(ghList(`repos/${REPO}/issues/${pr.number}/comments`), BOT_LOGIN, SHA) ? 'ready' : 'review'
console.log(`pr=${pr?.number ?? '-'} blocked=${blocked} run=${run} mode=${mode}`)
appendFileSync(GITHUB_OUTPUT, `run=${run}\nmode=${mode}\npr=${pr?.number ?? ''}\n`)
