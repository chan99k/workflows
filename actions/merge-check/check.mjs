// 머지한 PR 의 남은 지적을 이슈에 적는다. PR 의 코드는 받지도 실행하지도 않는다
import { gh, ghList } from '../../lib/gh.mjs'
import { checkMerged } from '../../lib/merged.mjs'
import { notify, slackText } from '../../lib/notify.mjs'

const { REPO, PR, HEAD, BOT_LOGIN, REVIEWER_LOGIN, OWNER_LOGIN, SLACK_WEBHOOK_URL } = process.env
const rest = (path, body, method) => JSON.parse(body ? gh(['api', ...(method ? ['-X', method] : []), path, '--input', '-'], JSON.stringify(body)) : gh(['api', path]))

try {
  const { items, issue } = checkMerged({ rest, ghList, repo: REPO, pr: PR, head: HEAD, reviewers: [BOT_LOGIN, REVIEWER_LOGIN], botLogin: BOT_LOGIN, ownerLogin: OWNER_LOGIN })
  console.log(items.length === 0 ? '남은 지적이 없습니다' : `남은 지적 ${items.length}건: ${issue}`)
} catch (error) {
  console.log(`::error::남은 지적을 적지 못했습니다: ${error.message.split('\n')[0]}`)
  const message = '머지한 PR 의 남은 지적을 이슈에 적지 못했습니다. 실행 log 를 확인해 주세요.'
  if (!(await notify(SLACK_WEBHOOK_URL, slackText({ repo: REPO, pr: PR, message })))) rest(`repos/${REPO}/issues/${PR}/comments`, { body: message })
  process.exit(1)
}
