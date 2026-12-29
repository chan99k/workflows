// 봇 명의로 먼저 올리고, 올라간 뒤에만 원본을 지운다
import { readFileSync } from 'node:fs'
import { gh } from '../../lib/gh.mjs'
import { relayTarget } from '../../lib/relay.mjs'

const { REPO, OWNER_LOGIN, GITHUB_EVENT_PATH } = process.env
const target = relayTarget({ event: JSON.parse(readFileSync(GITHUB_EVENT_PATH, 'utf8')), repo: REPO, ownerLogin: OWNER_LOGIN })

if (!target) console.log('옮길 댓글이 아닙니다')
else {
  gh(['api', target.create, '--input', '-'], JSON.stringify({ body: target.body }))
  gh(['api', '-X', 'DELETE', target.remove])
  console.log('봇 명의로 옮겼습니다')
}
