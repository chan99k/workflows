import { appendFileSync } from 'node:fs'
import { ghList } from '../../lib/gh.mjs'
import { countBlocked, selectPr } from '../../lib/review.mjs'

const { REPO, SHA, BASE, BOT_LOGIN, MAX_BLOCKED, STOP_FINDINGS, GITHUB_OUTPUT } = process.env
// PR 번호는 PR 이 올린 artifact 를 믿지 않고 head SHA 로 API 에서 찾는다
const pr = selectPr(ghList(`repos/${REPO}/commits/${SHA}/pulls`), { sha: SHA, repo: REPO, base: BASE, botLogin: BOT_LOGIN })
const blocked = pr ? countBlocked(ghList(`repos/${REPO}/pulls/${pr.number}/reviews`), BOT_LOGIN, Number(STOP_FINDINGS)) : 0
const run = Boolean(pr) && blocked < Number(MAX_BLOCKED)
console.log(`pr=${pr?.number ?? '-'} blocked=${blocked} run=${run}`)
appendFileSync(GITHUB_OUTPUT, `run=${run}\npr=${pr?.number ?? ''}\n`)
