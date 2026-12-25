// 머지한 PR 의 남은 지적을 이슈에 적는다. PR 의 코드는 받지도 실행하지도 않는다
import { gh, ghList } from '../../lib/gh.mjs'
import { checkMerged, mergedBy } from '../../lib/merged.mjs'
import { notify, slackText } from '../../lib/notify.mjs'

const { REPO, SHA, BOT_LOGIN, REVIEWER_LOGIN, OWNER_LOGIN, SLACK_WEBHOOK_URL } = process.env
const rest = (path, body, method) => JSON.parse(body ? gh(['api', ...(method ? ['-X', method] : []), path, '--input', '-'], JSON.stringify(body)) : gh(['api', path]))

// 조회가 실패하면 댓글을 달 PR 을 몰라 Slack 과 job 실패로만 알린다
let pulls = []
try {
  pulls = mergedBy(ghList(`repos/${REPO}/commits/${SHA}/pulls?per_page=100`), { repo: REPO, sha: SHA })
} catch (error) {
  console.log(`::error::머지한 PR 을 찾지 못했습니다: ${error.message.split('\n')[0]}`)
  await notify(SLACK_WEBHOOK_URL, `${REPO}: push ${SHA.slice(0, 7)} 의 머지 PR 을 찾지 못해 남은 지적을 확인하지 못했습니다`)
  process.exitCode = 1
}

for (const pr of pulls) {
  try {
    const { items, issue } = checkMerged({ rest, ghList, repo: REPO, pr: String(pr.number), head: pr.head.sha, reviewers: [BOT_LOGIN, REVIEWER_LOGIN], botLogin: BOT_LOGIN, ownerLogin: OWNER_LOGIN })
    console.log(items.length === 0 ? `#${pr.number}: 남은 지적이 없습니다` : `#${pr.number}: 남은 지적 ${items.length}건: ${issue}`)
  } catch (error) {
    console.log(`::error::남은 지적을 적지 못했습니다: ${error.message.split('\n')[0]}`)
    const message = '머지한 PR 의 남은 지적을 이슈에 적지 못했습니다. 실행 log 를 확인해 주세요.'
    if (!(await notify(SLACK_WEBHOOK_URL, slackText({ repo: REPO, pr: String(pr.number), message })))) rest(`repos/${REPO}/issues/${pr.number}/comments`, { body: message })
    process.exitCode = 1
  }
}
