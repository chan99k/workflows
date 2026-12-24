// action 스크립트를 임시 git 저장소와 가짜 gh 로 실행한다
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'

const script = (path) => resolve(import.meta.dirname, '..', 'actions', path)
const temp = () => mkdtempSync(join(tmpdir(), 'fix-'))

test('collect 는 추가와 수정만 싣고 지운 파일은 빼며 .git 을 옮긴 뒤에도 읽는다', () => {
  const dir = temp()
  const tree = join(dir, 'pr-head')
  mkdirSync(join(tree, 'src'), { recursive: true })
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' }
  const git = (...args) => execFileSync('git', ['-C', tree, ...args], { env, encoding: 'utf8' }).trim()
  git('init', '-q')
  for (const name of ['src/a.js', 'CLAUDE.md', 'src/keep']) writeFileSync(join(tree, name), 'a\n')
  git('add', '-A')
  // commit-tree 는 개발자 PC 의 hook 과 서명 설정을 타지 않는다
  git('update-ref', 'HEAD', git('commit-tree', git('write-tree'), '-m', 'init'))
  renameSync(join(tree, '.git'), join(dir, 'fix.git'))
  rmSync(join(tree, 'CLAUDE.md'))
  writeFileSync(join(tree, 'src/a.js'), 'b\n')
  writeFileSync(join(tree, 'src/n [1].js'), 'n\n')
  symlinkSync('/etc/hosts', join(tree, 'src/link'))
  execFileSync('node', [script('fix-collect/collect.mjs')], { env: { ...env, GIT_DIR_PATH: join(dir, 'fix.git'), WORK_TREE: tree, OUT: join(dir, 'out.json') } })
  const changes = JSON.parse(readFileSync(join(dir, 'out.json'), 'utf8'))
  assert.deepEqual(changes.map((c) => [c.path, c.mode]), [['src/a.js', '100644'], ['src/link', '120000'], ['src/n [1].js', '100644']])
  assert.equal(Buffer.from(changes[0].content, 'base64').toString(), 'b\n')
})

const FAKE_GH = `#!/usr/bin/env node
const fs = require('node:fs')
const a = process.argv.slice(2)
const line = a.join(' ')
const input = a.includes('--input') ? fs.readFileSync(0, 'utf8') : ''
fs.appendFileSync(process.env.LOG, line + ' ' + input.replace(/\\n/g, ' ') + '\\n')
const out = (v) => console.log(JSON.stringify(a.includes('--slurp') ? [v] : v))
if (a[0] === 'pr') process.exit(0)
if (/pulls\\/1\\/commits/.test(line)) out([{ commit: { message: 'feat: a' } }])
else if (/timeline/.test(line)) out([])
else if (/pulls\\/1\\/comments\\/5\\/replies/.test(line)) out({})
else if (/pulls\\/1\\/comments/.test(line)) out([{ id: 5, user: { login: 'rv' }, body: 'x <!-- abcdef0-1 -->' }])
else if (/git\\/commits\\/abcdef0123/.test(line)) out({ tree: { sha: 't' } })
else if (/repos\\/o\\/r\\/commits\\//.test(line)) out({ author: { login: process.env.HEAD_AUTHOR }, commit: { verification: { verified: process.env.VERIFIED === 'true' } } })
else if (input) out({ sha: 'newsha1' })
else out({ state: 'open', draft: true, commits: 1, user: { login: 'bot' }, base: { ref: 'main' }, head: { sha: 'abcdef0123', ref: 'feat/x', repo: { full_name: 'o/r' } } })
`

function apply(extra) {
  const dir = temp()
  writeFileSync(join(dir, 'gh'), FAKE_GH)
  chmodSync(join(dir, 'gh'), 0o755)
  writeFileSync(join(dir, 'changes.json'), JSON.stringify([{ path: 'a.js', mode: '100644', content: Buffer.from('b').toString('base64') }]))
  writeFileSync(join(dir, 'log'), '')
  const env = { ...process.env, PATH: `${dir}:${process.env.PATH}`, LOG: join(dir, 'log'), SLACK_WEBHOOK_URL: '', MODE: 'apply', REPO: 'o/r', PR: '1', SHA: 'abcdef0123', BOT_LOGIN: 'bot', REVIEWER_LOGIN: 'rv', OWNER_LOGIN: 'o', MAX_BLOCKED: '2', HEAD_AUTHOR: 'bot', VERIFIED: 'true', CHANGES: join(dir, 'changes.json'), VERDICT: JSON.stringify({ findings: [{ tag: '필수', file: 'a.js', comment: 'c', basis: 'b' }] }), ...extra }
  execFileSync('node', [script('fix-apply/apply.mjs')], { env })
  return readFileSync(join(dir, 'log'), 'utf8')
}
const report = (action) => JSON.stringify({ results: [{ id: 'abcdef0-1', action, note: '이유' }] })

test('apply 는 고친 것을 올리고 줄 댓글에 답하며, 전부 반려면 올리지 않고 소유자를 부른다', () => {
  const fixed = apply({ REPORT: report('fixed') })
  assert.match(fixed, /PATCH repos\/o\/r\/git\/refs\/heads\/feat\/x/)
  assert.match(fixed, /comments\/5\/replies .*에서 고쳤습니다/)
  assert.doesNotMatch(fixed, /add-reviewer|pr ready/)
  const rejected = apply({ REPORT: report('rejected') })
  assert.doesNotMatch(rejected, /PATCH/)
  assert.match(rejected, /comments\/5\/replies .*반려합니다/)
  assert.match(rejected, /pr edit 1 .*--add-reviewer o/)
})

test('test 실패 알림은 App 이 만든 지금의 head 일 때만', () => {
  assert.match(apply({ MODE: 'test-failed' }), /add-reviewer/)
  for (const extra of [{ HEAD_AUTHOR: 'someone' }, { VERIFIED: 'false' }, { SHA: 'old' }]) assert.doesNotMatch(apply({ MODE: 'test-failed', ...extra }), /add-reviewer|issues\/1\/comments/)
})
