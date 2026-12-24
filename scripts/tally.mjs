// 사용: node scripts/tally.mjs <owner/repo> [bot login]
import { ghList } from '../lib/gh.mjs'
import { tally } from '../lib/tally.mjs'

const [repo, botLogin = 'chan99k-agent[bot]'] = process.argv.slice(2)
if (!repo) {
  console.error('사용: node scripts/tally.mjs <owner/repo> [bot login]')
  process.exit(1)
}
const prs = ghList(`repos/${repo}/pulls?state=all&per_page=100`)
  .filter((p) => p.user.login === botLogin)
  .map((p) => ({
    reviews: ghList(`repos/${repo}/pulls/${p.number}/reviews?per_page=100`),
    comments: ghList(`repos/${repo}/issues/${p.number}/comments?per_page=100`),
    reviewComments: ghList(`repos/${repo}/pulls/${p.number}/comments?per_page=100`),
  }))
console.log(JSON.stringify(tally(prs, { botLogin: [botLogin, 'chan99k-review-agent[bot]'], ownerLogin: repo.split('/')[0] }), null, 2))
