// 고칠 지적만 prompt 에 싣는다. PR 댓글은 읽지 않는다(남이 적은 지시가 모델에 닿지 않게)
import { appendFileSync, readFileSync } from 'node:fs'
import { requests } from '../../lib/changes.mjs'
import { targets } from '../../lib/fix.mjs'
import { ghList } from '../../lib/gh.mjs'

const { VERDICT, SHA, GITHUB_OUTPUT, GITHUB_ACTION_PATH, ANSWER_ALL, EDITS, ROUND, REVIEWS, REPO, PR, OWNER_LOGIN, REPLIES, BOT_LOGIN, REVIEWER_LOGIN } = process.env
const numbers = (list) => (list ?? '').split(',').filter(Boolean).map(Number)
// REVIEWS 나 REPLIES 가 있으면 리뷰 지적이 아니라 소유자의 Request changes 와 스레드 답글을 반영한다
const asked = REVIEWS || REPLIES
  ? requests({ reviews: ghList(`repos/${REPO}/pulls/${PR}/reviews?per_page=100`), comments: ghList(`repos/${REPO}/pulls/${PR}/comments?per_page=100`), ids: numbers(REVIEWS), ownerLogin: OWNER_LOGIN, replyIds: numbers(REPLIES), logins: [BOT_LOGIN, REVIEWER_LOGIN] })
  : null
const all = !asked && ANSWER_ALL === 'true'
const extra = !all ? '' : ['', '모든 등급의 지적에 빠짐없이 답한다.', '- 지적은 맞지만 이 PR 범위 밖이면 `deferred` 로 두고 이유를 적는다. 후속 이슈에 기록된다. `[필수]` 는 `deferred` 로 둘 수 없다', EDITS === 'false' ? '- 이번에는 코드를 고치지 않는다. `[필수]` 가 아닌 지적이 맞으면 `deferred`, 틀렸거나 고치지 않는 편이 맞으면 `rejected` 로 답한다. `[필수]` 지적은 `deferred` 가 버려지므로 `rejected` 로만 답하고, `note` 에 그 지적이 맞는지와 근거를 그대로 적는다. 고치지 않는 조건이라는 말은 `note` 에 적지 않는다' : ''].join('\n')
const prompt = `${readFileSync(`${GITHUB_ACTION_PATH}/${asked ? 'prompt-changes.md' : 'prompt.md'}`, 'utf8')}${extra}\n\`\`\`json\n${JSON.stringify(asked ?? targets(VERDICT, SHA, { all, round: ROUND }), null, 2)}\n\`\`\``
const shape = JSON.parse(readFileSync(`${GITHUB_ACTION_PATH}/schema.json`, 'utf8'))
if (asked) shape.properties.results.items.properties.action.enum.push('answered')
if (all || asked?.some((r) => r.reply)) shape.properties.results.items.properties.action.enum.push('deferred')
const schema = JSON.stringify(shape)
appendFileSync(GITHUB_OUTPUT, `prompt<<AGENT_PROMPT_END\n${prompt}\nAGENT_PROMPT_END\nschema=${schema}\n`)
