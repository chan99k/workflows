import { appendFileSync } from 'node:fs'
import { ghList } from '../../lib/gh.mjs'
import { countBlocked, positiveInt, selectPr } from '../../lib/review.mjs'

const { REPO, SHA, BASE, BOT_LOGIN, MAX_BLOCKED, STOP_FINDINGS, GITHUB_OUTPUT } = process.env
const stopFindings = positiveInt(STOP_FINDINGS, 'stop-findings')
const maxBlocked = positiveInt(MAX_BLOCKED, 'max-blocked')
// PR 번호는 PR 이 올린 artifact 를 믿지 않고 head SHA 로 API 에서 찾는다
const pr = selectPr(ghList(`repos/${REPO}/commits/${SHA}/pulls`), { sha: SHA, repo: REPO, base: BASE, botLogin: BOT_LOGIN })
const blocked = pr ? countBlocked(ghList(`repos/${REPO}/pulls/${pr.number}/reviews`), BOT_LOGIN, stopFindings) : 0
const run = Boolean(pr) && blocked < maxBlocked
console.log(`pr=${pr?.number ?? '-'} blocked=${blocked} run=${run}`)
appendFileSync(GITHUB_OUTPUT, `run=${run}\npr=${pr?.number ?? ''}\n`)
