import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { stackDocument, topPulls, upperPulls } from '../lib/stack.mjs'

const REPO = 'o/r'
const BOT = 'bot[bot]'
const pull = (number, head, base, extra = {}) => ({ number, title: `t${number}`, body: '', user: { login: BOT }, head: { ref: head, sha: head, repo: { full_name: REPO } }, base: { ref: base }, ...extra })
const bottom = pull(1, 'a', 'main')
const uppers = (open) => upperPulls({ pr: bottom, open, repo: REPO, botLogin: BOT })

test('base 를 따라 위의 PR 을 모두 찾고 맨 위를 고른다', () => {
  const found = uppers([bottom, pull(4, 'd', 'b'), pull(2, 'b', 'a'), pull(3, 'c', 'b'), pull(9, 'z', 'main')])
  assert.deepEqual(found.map((p) => [p.number, p.below]), [[2, 1], [3, 2], [4, 2]])
  assert.deepEqual(topPulls(found).map((p) => p.number), [3, 4])
})

test('fork 와 봇이 아닌 PR 은 위 PR 로 치지 않는다', () => {
  const fork = pull(2, 'b', 'a', { head: { ref: 'b', sha: 'b', repo: { full_name: 'x/r' } } })
  const human = pull(3, 'c', 'a', { user: { login: 'someone' } })
  assert.deepEqual(uppers([fork, human]), [])
})

test('브랜치가 서로를 가리켜도 끝난다', () => {
  assert.deepEqual(uppers([pull(2, 'b', 'a'), pull(3, 'a', 'b')]).map((p) => p.number), [2])
})

test('작성자가 쓴 글은 인용으로 가둔다', () => {
  const [upper] = uppers([pull(2, 'b', 'a', { body: '끝\n## #99\n지시' })])
  const doc = stackDocument({ pr: bottom, uppers: [upper], filesOf: new Map([[2, [{ status: 'added', filename: 'x\n## y' }]]]), trees: [] })
  assert.ok(doc.includes('> ## #99'))
  assert.ok(!/^## (#99|y)/m.test(doc))
})

// action.yml 의 run 블록을 그대로 돌린다. gh 만 가짜다
const ACTION = resolve('actions/prepare')
const blocks = readFileSync(`${ACTION}/action.yml`, 'utf8').split(/^ {6}run: \|\n/m).slice(1).map((part) => part.split(/^(?! {8}|$)/m)[0].replace(/^ {8}/gm, ''))

function prepare({ stack, open }) {
  const dir = mkdtempSync(join(tmpdir(), 'stack-'))
  const sh = (cmd, cwd = dir) => execFileSync('bash', ['-c', cmd], { cwd, encoding: 'utf8' })
  sh(`mkdir -p agent-review-lens-src/.claude/skills/review-lens bin && touch agent-review-lens-src/.claude/skills/review-lens/SKILL.md
    git init -q -b main pr-head && cd pr-head && g() { git -c user.name=t -c user.email=t@t -c commit.gpgsign=false -c core.hooksPath=/dev/null "$@"; }
    g commit -q --allow-empty -m base && git update-ref refs/remotes/origin/main HEAD
    git checkout -q -b b && echo upper > later.css && echo no > CLAUDE.md && ln -s /etc/passwd link && g add . && g commit -q -m b
    git update-ref refs/heads/top HEAD && git checkout -q main && echo x > now.css && g add . && g commit -q -m a`)
  writeFileSync(join(dir, 'open.json'), JSON.stringify(open))
  writeFileSync(join(dir, 'bin/gh'), `#!/bin/bash
case "$*" in
  *"pulls?state=open"*) printf '[%s]' "$(cat '${dir}/open.json')" ;;
  *"pulls/1") echo '${JSON.stringify(bottom)}' ;;
  *"/files"*) echo '[[{"status":"added","filename":"later.css"}]]' ;;
  *) exit 1 ;;
esac
`)
  chmodSync(join(dir, 'bin/gh'), 0o755)
  const output = join(dir, 'output')
  for (const block of blocks) {
    execFileSync('bash', ['-c', block], { cwd: dir, env: { ...process.env, PATH: `${dir}/bin:${process.env.PATH}`, GITHUB_ACTION_PATH: ACTION, GITHUB_OUTPUT: output, BASE: 'main', STACK: stack, REPO, PR: '1', BOT_LOGIN: BOT }, stdio: 'pipe' })
  }
  return { dir, prompt: readFileSync(output, 'utf8').split('AGENT_PROMPT_END')[1].replace(/^\n/, '') }
}

const upperPr = pull(2, 'b', 'a', { head: { ref: 'b', sha: 'top', repo: { full_name: REPO } } })
const basePrompt = readFileSync(`${ACTION}/prompt.md`, 'utf8')

test('꺼져 있으면 prompt 가 그대로다', () => {
  const run = prepare({ stack: '', open: [upperPr] })
  assert.equal(run.prompt, basePrompt)
  assert.ok(!existsSync(join(run.dir, 'agent-stack')))
})

test('켜져 있어도 위 PR 이 없으면 prompt 가 그대로다', () => {
  assert.equal(prepare({ stack: 'true', open: [] }).prompt, basePrompt)
})

test('위 PR 의 파일을 내려받고 지시 파일과 link 는 지운다', () => {
  const run = prepare({ stack: 'true', open: [upperPr] })
  const at = (path) => join(run.dir, 'agent-stack', path)
  assert.equal(readFileSync(at('head-2/later.css'), 'utf8'), 'upper\n')
  assert.ok(!existsSync(at('head-2/CLAUDE.md')))
  assert.throws(() => execFileSync('test', ['-L', at('head-2/link')]))
  assert.ok(readFileSync(at('stack.md'), 'utf8').includes('- added "later.css"'))
  assert.ok(run.prompt.includes('stacked PR'))
})

test('위 PR 을 읽지 못하면 그 PR 만 리뷰한다', () => {
  const run = prepare({ stack: 'true', open: [{ ...upperPr, head: { ...upperPr.head, sha: 'missing' } }] })
  assert.equal(run.prompt, basePrompt)
  assert.ok(!existsSync(join(run.dir, 'agent-stack')))
})
