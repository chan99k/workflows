// 고칠 지적만 prompt 에 싣는다. PR 댓글은 읽지 않는다(남이 적은 지시가 모델에 닿지 않게)
import { appendFileSync, readFileSync } from 'node:fs'
import { targets } from '../../lib/fix.mjs'

const { VERDICT, SHA, GITHUB_OUTPUT, GITHUB_ACTION_PATH } = process.env
const prompt = `${readFileSync(`${GITHUB_ACTION_PATH}/prompt.md`, 'utf8')}\n\`\`\`json\n${JSON.stringify(targets(VERDICT, SHA), null, 2)}\n\`\`\``
const schema = JSON.stringify(JSON.parse(readFileSync(`${GITHUB_ACTION_PATH}/schema.json`, 'utf8')))
appendFileSync(GITHUB_OUTPUT, `prompt<<AGENT_PROMPT_END\n${prompt}\nAGENT_PROMPT_END\nschema=${schema}\n`)
