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
else if (/pulls\\?state=open&base=/.test(line)) out(process.env.STACKED ? [{ number: 9 }] : [])
else if (/pulls\\/1\\/comments\\/5\\/replies/.test(line)) out({})
else if (/pulls\\/1\\/comments/.test(line)) out([{ id: 5, user: { login: 'rv' }, body: 'x <!-- abcdef0-1 -->' }])
else if (/git\\/commits\\/abcdef0123/.test(line)) out({ tree: { sha: 't' } })
else if (/repos\\/o\\/r\\/commits\\//.test(line)) out({ author: { login: process.env.HEAD_AUTHOR }, commit: { verification: { verified: process.env.VERIFIED === 'true' } } })
else if (/repos\\/o\\/r\\/issues\\?state=all/.test(line)) { if (process.env.ISSUE_FAIL) process.exit(1); out([]) }
else if (/repos\\/o\\/r\\/issues --input/.test(line)) out({ html_url: 'https://x/issues/3' })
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

test('모두 반려하고 답글 재리뷰가 켜져 있으면 소유자를 부르지 않고, 줄 댓글이 없으면 부른다', () => {
  assert.doesNotMatch(apply({ REPORT: report('rejected'), REBUTTAL: 'true' }), /add-reviewer/)
  const two = JSON.stringify({ findings: ['a', 'b'].map((comment) => ({ tag: '필수', file: 'a.js', comment, basis: 'b' })) })
  const both = JSON.stringify({ results: [1, 2].map((n) => ({ id: `abcdef0-${n}`, action: 'rejected', note: '이유' })) })
  assert.match(apply({ VERDICT: two, REPORT: both, REBUTTAL: 'true' }), /add-reviewer/)
})

test('위에 쌓인 PR 이 있으면 수정 커밋을 올리지 않고 알린다', () => {
  const log = apply({ REPORT: report('fixed'), STACKED: '1' })
  assert.doesNotMatch(log, /PATCH/)
  assert.match(log, /add-reviewer/)
})

const PUBLISH_GH = `#!/usr/bin/env node
const fs = require('node:fs')
const a = process.argv.slice(2)
const line = a.join(' ')
const input = a.includes('--input') ? fs.readFileSync(0, 'utf8') : ''
fs.appendFileSync(process.env.LOG, line + ' ' + input.replace(/\\n/g, ' ') + '\\n')
const out = (v) => console.log(JSON.stringify(a.includes('--slurp') ? [v] : v))
const sha = process.env.SHA
const commit = (s) => ({ sha: s, parents: [{}], author: { type: 'User' }, commit: { message: 'feat: x', author: { name: 'u', email: 'u@x.io' } } })
if (a[0] === 'pr') process.exit(0)
if (/\\/reviews/.test(line)) out(input ? {} : [])
else if (/graphql/.test(line)) out({ data: {} })
else if (/pulls\\/1\\/files/.test(line)) out([{ filename: 'a.js' }])
else if (/pulls\\/1\\/commits/.test(line)) out([commit('c1'), commit(sha)])
else if (/pulls\\?state=open/.test(line)) out([])
else if (/commits\\/\\w+\\/pulls/.test(line)) out([{ number: 1, state: 'open' }])
else if (/timeline|issues\\/1\\/comments/.test(line)) out(input ? {} : [])
else if (/compare/.test(line)) out({ merge_base_commit: { sha: process.env.FAKE_BASE } })
else if (/git\\/trees/.test(line)) out({ sha: process.env.FAKE_TREE })
else if (/git\\/commits/.test(line)) out({ sha: 'n'.repeat(40) })
else out({ number: 1, state: 'open', draft: true, commits: 2, body: ['## Summary', '', '\`\`\`mermaid', 'flowchart LR', '  style B fill:#fff', '\`\`\`', '', '## Verification'].join('\\n'), user: { login: 'bot' }, base: { ref: 'main' }, head: { sha, ref: 'feat/x', repo: { full_name: 'o/r', node_id: 'R' } } })
`

// 재정돈이 가져올 원격. 커밋 두 개가 있는 실제 git 저장소
function origin() {
  const dir = temp()
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@x', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@x' }
  const git = (...args) => execFileSync('git', args, { cwd: dir, env, encoding: 'utf8' }).trim()
  const save = (text) => (writeFileSync(join(dir, 'a.js'), text), git('add', '-A'), git('commit', '-q', '-m', 'c'), git('rev-parse', 'HEAD'))
  git('init', '-q')
  git('config', 'uploadpack.allowAnySHA1InWant', 'true')
  const base = save('1')
  const sha = save('2')
  return { SHA: sha, FAKE_BASE: base, FAKE_TREE: git('rev-parse', `${sha}^{tree}`), RECOMPOSE_REMOTE: dir }
}

test('답글 재리뷰: 받아들이면 ready 또는 재정돈, 거절하면 중단 한 번이고 수정은 시작하지 않는다', () => {
  const run = (findings, autofix) => {
    const dir = temp()
    writeFileSync(join(dir, 'gh'), PUBLISH_GH)
    chmodSync(join(dir, 'gh'), 0o755)
    writeFileSync(join(dir, 'log'), '')
    writeFileSync(join(dir, 'out'), '')
    const remote = origin()
    const verdict = JSON.stringify({ summary: 's', findings, commits: [{ message: 'feat: a', files: ['a.js'] }] })
    execFileSync('node', [script('publish/publish.mjs')], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, LOG: join(dir, 'log'), GITHUB_OUTPUT: join(dir, 'out'), SLACK_WEBHOOK_URL: '', MODE: 'rebuttal', AUTOFIX: autofix, REPO: 'o/r', PR: '1', ...remote, VERDICT: verdict, BOT_LOGIN: 'bot', REVIEWER_LOGIN: 'rv', OWNER_LOGIN: 'o', MAX_BLOCKED: '2', STOP_FINDINGS: '1' } })
    return { log: readFileSync(join(dir, 'log'), 'utf8'), out: readFileSync(join(dir, 'out'), 'utf8') }
  }
  const off = run([], '').log
  assert.match(off, /pr ready 1/)
  assert.match(off, /agent-recompose-skip/)
  assert.match(off, /agent-rebuttal sha=/)
  const on = run([], 'true').log
  assert.match(on, /updateRefs/)
  assert.doesNotMatch(on, /pr ready/)
  const refused = run([{ tag: '필수', file: 'a.js', comment: 'c', basis: 'b' }], 'true')
  assert.equal(refused.log.match(/agent-stop/g).length, 1)
  assert.match(refused.log, /agent-rebuttal sha=/)
  assert.equal(refused.out, '')
})

test('중단 규칙에 걸린 PR 은 답글로도 다시 돌지 않는다', () => {
  const dir = temp()
  writeFileSync(join(dir, 'gh'), `#!/usr/bin/env node
const a = process.argv.slice(2)
const line = a.join(' ')
const out = (v) => console.log(JSON.stringify(a.includes('--slurp') ? [v] : v))
const review = (sha) => ({ user: { login: 'rv' }, body: '<!-- agent-review sha=' + sha + ' result=blocked -->\\n- \`ab-1\` **[필수]** \`a\`' })
if (/reviews/.test(line)) out(process.env.OLD ? [review('old'), review('head')] : [review('head')])
else if (/comments/.test(line)) out([{ id: 1, user: { login: 'rv' }, body: '<!-- ab-1 -->' }, { id: 2, in_reply_to_id: 1, user: { login: 'o' }, body: 'r' }])
else out({ state: 'open', draft: true, user: { login: 'bot' }, base: { ref: 'main' }, head: { sha: 'head', repo: { full_name: 'o/r' } } })
`)
  chmodSync(join(dir, 'gh'), 0o755)
  const run = (OLD) => {
    writeFileSync(join(dir, 'out'), '')
    execFileSync('node', [script('context/context.mjs')], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, OLD, REBUTTAL_ENABLED: 'true', REPLY_TITLE: 'reply 7', REPLY_EVENT: 'pull_request_review_comment', OWNER_LOGIN: 'o', REPO: 'o/r', SHA: 'x', BASE: 'main', BOT_LOGIN: 'bot', REVIEWER_LOGIN: 'rv', MAX_BLOCKED: '2', STOP_FINDINGS: '1', GITHUB_OUTPUT: join(dir, 'out') } })
    return readFileSync(join(dir, 'out'), 'utf8')
  }
  assert.match(run(''), /run=true\nmode=rebuttal\npr=7\nsha=head/)
  assert.match(run('1'), /run=false/)
})

test('Request changes 신호는 이벤트 종류와 제목이 맞을 때만 돈다', () => {
  const dir = temp()
  writeFileSync(join(dir, 'gh'), `#!/usr/bin/env node
const a = process.argv.slice(2)
const line = a.join(' ')
const out = (v) => console.log(JSON.stringify(a.includes('--slurp') ? [v] : v))
if (/reviews/.test(line)) out([{ id: 3, user: { login: 'o' }, state: 'CHANGES_REQUESTED', commit_id: 'head' }])
else if (/comments/.test(line)) out([])
else out({ state: 'open', draft: false, user: { login: 'bot' }, base: { ref: 'main' }, head: { sha: 'head', repo: { full_name: 'o/r' } } })
`)
  chmodSync(join(dir, 'gh'), 0o755)
  const run = (REPLY_EVENT) => {
    writeFileSync(join(dir, 'out'), '')
    execFileSync('node', [script('context/context.mjs')], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, REPLY_TITLE: 'changes 7', REPLY_EVENT, OWNER_LOGIN: 'o', REPO: 'o/r', SHA: 'x', BASE: 'main', BOT_LOGIN: 'bot', REVIEWER_LOGIN: 'rv', MAX_BLOCKED: '2', STOP_FINDINGS: '1', GITHUB_OUTPUT: join(dir, 'out') } })
    return readFileSync(join(dir, 'out'), 'utf8')
  }
  assert.match(run('pull_request_review'), /reviews=3\nrun=true\nmode=changes\npr=7\nsha=head/)
  assert.match(run('pull_request_review_comment'), /run=false/)
})

test('스레드 답글 신호: 켜져 있으면 답하지 않은 소유자 답글을 changes 로 넘긴다', () => {
  const dir = temp()
  writeFileSync(join(dir, 'gh'), `#!/usr/bin/env node
const a = process.argv.slice(2)
const line = a.join(' ')
const out = (v) => console.log(JSON.stringify(a.includes('--slurp') ? [v] : v))
const root = { id: 1, user: { login: 'o' }, body: 'q' }
const answer = { id: 3, in_reply_to_id: 1, user: { login: 'bot' }, body: 'a <!-- agent-changes comment=2 -->' }
if (/reviews/.test(line)) out([])
else if (/issues/.test(line)) out([])
else if (/comments/.test(line)) out([root, { id: 2, in_reply_to_id: 1, user: { login: 'o' }, body: 'r' }, ...(process.env.ANSWERED ? [answer] : [])])
else out({ state: 'open', draft: false, user: { login: 'bot' }, base: { ref: 'main' }, head: { sha: 'head', repo: { full_name: 'o/r' } } })
`)
  chmodSync(join(dir, 'gh'), 0o755)
  const run = (env) => {
    writeFileSync(join(dir, 'out'), '')
    execFileSync('node', [script('context/context.mjs')], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, REPLY_TITLE: 'reply 7', REPLY_EVENT: 'pull_request_review_comment', OWNER_LOGIN: 'o', REPO: 'o/r', SHA: 'x', BASE: 'main', BOT_LOGIN: 'bot', REVIEWER_LOGIN: 'rv', MAX_BLOCKED: '2', STOP_FINDINGS: '1', GITHUB_OUTPUT: join(dir, 'out'), THREAD_REPLY_ENABLED: 'true', ...env } })
    return readFileSync(join(dir, 'out'), 'utf8')
  }
  assert.match(run({}), /replies=2\nrun=true\nmode=changes\npr=7\nsha=head/)
  assert.match(run({ ANSWERED: '1' }), /run=false/)
  assert.match(run({ THREAD_REPLY_ENABLED: '' }), /run=false\nmode=rebuttal/)
})

test('모든 지적에 답하기: 미룬 것은 이슈에 적고 ready, [필수] 미룸과 이슈 실패는 draft', () => {
  const verdict = JSON.stringify({ findings: [{ tag: '적극', file: 'a.js', line: 3, comment: 'c', basis: 'b' }] })
  const report = JSON.stringify({ results: [{ id: 'abcdef0-1', action: 'deferred', note: '범위 밖' }] })
  const env = { ANSWER_ALL: 'true', KIND: 'pass', VERDICT: verdict, REPORT: report }
  const done = apply(env)
  assert.match(done, /issues --input[^\n]*agent-followups pr=1[^\n]*a\.js:3/)
  assert.match(done, /comments\/5\/replies[^\n]*후속으로 미룹니다[^\n]*issues\/3/)
  assert.match(done, /pr ready 1/)
  assert.doesNotMatch(apply({ ...env, ISSUE_FAIL: '1' }), /pr ready 1|comments\/5\/replies/)
  // [필수] 미룸은 버려져 답이 하나도 없는 실패가 된다
  assert.throws(() => apply({ ...env, VERDICT: verdict.replace('적극', '필수') }))
})

test('모든 지적에 답하기: 수정 횟수를 다 써도 반려 답글만으로 ready, 커밋은 올리지 않는다', () => {
  const verdict = JSON.stringify({ findings: [{ tag: '제안', file: 'a.js', comment: 'c', basis: 'b' }] })
  const log = apply({ ANSWER_ALL: 'true', KIND: 'pass', MAX_BLOCKED: '1', VERDICT: verdict, REPORT: JSON.stringify({ results: [{ id: 'abcdef0-1', action: 'rejected', note: '이유' }] }) })
  assert.doesNotMatch(log, /git\/blobs/)
  assert.match(log, /pr ready 1/)
})

test('모든 지적에 답하기: publish 는 지적이 있으면 ready 를 미루고 구현 에이전트에게 넘긴다', () => {
  const dir = temp()
  writeFileSync(join(dir, 'gh'), PUBLISH_GH)
  chmodSync(join(dir, 'gh'), 0o755)
  writeFileSync(join(dir, 'log'), '')
  writeFileSync(join(dir, 'out'), '')
  const verdict = JSON.stringify({ summary: 's', findings: [{ tag: '제안', file: 'a.js', comment: 'c', basis: 'b' }], commits: [] })
  execFileSync('node', [script('publish/publish.mjs')], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, LOG: join(dir, 'log'), GITHUB_OUTPUT: join(dir, 'out'), SLACK_WEBHOOK_URL: '', MODE: 'rebuttal', AUTOFIX: 'true', ANSWER_ALL: 'true', REPO: 'o/r', PR: '1', SHA: 'a'.repeat(40), VERDICT: verdict, BOT_LOGIN: 'bot', REVIEWER_LOGIN: 'rv', OWNER_LOGIN: 'o', MAX_BLOCKED: '2', STOP_FINDINGS: '1' } })
  assert.doesNotMatch(readFileSync(join(dir, 'log'), 'utf8'), /pr ready|updateRefs/)
  assert.match(readFileSync(join(dir, 'out'), 'utf8'), /fix=true\nkind=pass\nedits=(true|false)\nround=r/)
})

test('후속 이슈는 PR 마다 하나이고 다시 돌려도 같은 지적을 두 번 적지 않는다', async () => {
  const { recordDeferred } = await import('../lib/fix.mjs')
  const calls = []
  const found = { number: 3, html_url: 'u', body: '<!-- agent-followups pr=1 -->\n- [ ] `a-1` x' }
  const run = (items) => recordDeferred({ rest: (...args) => (calls.push(args), { html_url: 'u' }), ghList: () => [found], repo: 'o/r', pr: '1', botLogin: 'bot', items })
  assert.equal(run([{ id: 'a-1', tag: '제안', file: 'a', line: 1 }]), 'u')
  assert.equal(calls.length, 0)
  run([{ id: 'a-2', tag: '적극', file: 'b', line: 2, url: 'c' }])
  assert.equal(calls[0][2], 'PATCH')
  assert.match(calls[0][1].body, /a-1[\s\S]*a-2/)
})
