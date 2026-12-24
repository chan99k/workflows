// 이전 지적과 답글을 리뷰 모델이 읽을 파일로 쓴다. 없으면 파일을 만들지 않는다
import { writeFileSync } from 'node:fs'
import { ghList } from '../../lib/gh.mjs'
import { history } from '../../lib/replies.mjs'

const { REPO, PR, BOT_LOGIN, REVIEWER_LOGIN, OWNER_LOGIN, OUT } = process.env
const text = history(ghList(`repos/${REPO}/pulls/${PR}/comments?per_page=100`), { ownerLogin: OWNER_LOGIN, botLogin: BOT_LOGIN, reviewers: [BOT_LOGIN, REVIEWER_LOGIN] })
if (text) writeFileSync(OUT, `${text}\n`)
