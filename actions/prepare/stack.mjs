// 위에 쌓인 PR 을 리뷰 맥락으로 내려받는다. agent-stack/ 가 있으면 prepare 가 stack 규칙을 prompt 에 덧붙인다.
// 맥락은 덤이라 실패해도 리뷰는 그대로 진행한다
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { ghList, gh } from '../../lib/gh.mjs'
import { stackDocument, topPulls, upperPulls } from '../../lib/stack.mjs'

const { REPO, PR, BOT_LOGIN } = process.env
const OUT = 'agent-stack'

try {
  const pr = JSON.parse(gh(['api', `repos/${REPO}/pulls/${PR}`]))
  const uppers = upperPulls({ pr, open: ghList(`repos/${REPO}/pulls?state=open&per_page=100`), repo: REPO, botLogin: BOT_LOGIN })
  if (uppers.length > 0) {
    mkdirSync(OUT)
    const trees = topPulls(uppers).map((p) => {
      const dir = `head-${p.number}`
      mkdirSync(`${OUT}/${dir}`)
      const archive = execFileSync('git', ['-C', 'pr-head', 'archive', '--format=tar', p.head.sha], { maxBuffer: 256 * 1024 * 1024 })
      execFileSync('tar', ['-x', '-C', `${OUT}/${dir}`], { input: archive })
      return { number: p.number, dir }
    })
    const filesOf = new Map(uppers.map((p) => [p.number, ghList(`repos/${REPO}/pulls/${p.number}/files?per_page=100`)]))
    writeFileSync(`${OUT}/stack.md`, stackDocument({ pr, uppers, filesOf, trees }))
  }
  console.log(`stack=${uppers.map((p) => `#${p.number}`).join(' ') || '-'}`)
} catch (error) {
  rmSync(OUT, { recursive: true, force: true })
  console.log(`::warning::위에 쌓인 PR 을 읽지 못해 이 PR 만 보고 리뷰합니다: ${error.message.split('\n')[0]}`)
}
