import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { coAuthors, commitBlock, eligible, entangled, noteSkip, parsePlan, recompose, recomposedHead, rewritableCommits } from '../lib/recompose.mjs'
import { decide } from '../lib/review.mjs'

const BOT = 'chan99k-dev[bot]'
const pr = { state: 'open', draft: true, commits: 2, user: { login: BOT }, base: { ref: 'main' }, head: { sha: 'aaa', ref: 'feat/x', repo: { full_name: 'o/r' } } }
const commit = (message) => ({ commit: { message } })
const mine = commit('feat: a')
const target = { pr, repo: 'o/r', botLogin: BOT, sha: 'aaa', timeline: [], commits: [mine, mine] }

test('bot 의 draft 작업 브랜치만 대상이다', () => {
  assert.equal(eligible(target), true)
  for (const change of [{ draft: false }, { state: 'closed' }, { user: { login: 'someone' } }, { head: { ...pr.head, ref: 'main' } }, { head: { ...pr.head, repo: { full_name: 'fork/r' } } }, { head: { ...pr.head, sha: 'bbb' } }]) {
    assert.equal(eligible({ ...target, pr: { ...pr, ...change } }), false, JSON.stringify(change))
  }
})

test('누가 만든 커밋이든 대상이고, 목록이 모자라면 아니다', () => {
  assert.equal(eligible({ ...target, commits: [mine, commit('fix: 사람이 고침')] }), true)
  assert.equal(eligible({ ...target, commits: [mine] }), false)
})

test('merge 커밋, 위에 쌓인 PR, 커밋을 함께 가진 열린 PR 이 있으면 다시 쓰지 않는다', () => {
  const one = { parents: [{}] }
  const own = { number: 1, state: 'open' }
  const check = (more) => entangled({ number: 1, commits: [one, one], stacked: [], sharing: [own], ...more })
  assert.equal(check({}), null)
  assert.equal(check({ sharing: [own, { number: 5, state: 'closed' }] }), null)
  assert.ok(check({ commits: [one, { parents: [{}, {}] }] }))
  assert.match(check({ stacked: [{ number: 9, state: 'open' }] }), /#9/)
  assert.match(check({ sharing: [own, { number: 7, state: 'open' }] }), /#7/)
})

test('사람 작성자만 공동 작성자로 한 번씩 남긴다', () => {
  const by = (email, message = 'm', type = 'User') => ({ author: { type }, commit: { message, author: { name: 'n', email } } })
  assert.deepEqual(coAuthors([by('a@x.io'), by('A@x.io', 'm\n\nCo-Authored-By: Claude <noreply@anthropic.com>\nCo-authored-by: p <p@x.io>'), by('1+app[bot]@users.noreply.github.com'), by('b@x.io', 'm', 'Bot')]), ['Co-authored-by: n <A@x.io>', 'Co-authored-by: p <p@x.io>'])
})

test('한 번이라도 ready 였던 PR 은 draft 여도 대상이 아니다', () => {
  for (const event of ['ready_for_review', 'convert_to_draft']) assert.equal(eligible({ ...target, timeline: [{ event }] }), false)
})

const files = [{ filename: 'a.js' }, { filename: 'new.js', previous_filename: 'old.js' }, { filename: 'gone.js' }]
const verdict = (commits) => JSON.stringify({ findings: [], commits })

test('계획은 바뀐 파일을 빠짐없이 한 번씩 담아야 한다', () => {
  const ok = parsePlan(verdict([{ message: 'feat: a\n\nCo-Authored-By: x\nAgent-Fix: yes', files: ['a.js'] }, { message: 'refactor: @b', files: ['new.js', 'gone.js'] }]), files)
  assert.deepEqual(ok.commits.map((c) => c.message), ['feat: a', 'refactor: @\u200bb'])
  const marks = parsePlan(verdict([{ message: 'fix: <!-- x -->', files: ['a.js', 'new.js', 'gone.js'] }]), files)
  assert.equal(marks.commits[0].message, 'fix: <!\u200b-- x --\u200b>')
  for (const commits of [undefined, [], [{ message: 'x', files: ['a.js'] }], [{ message: 'x', files: ['a.js', 'a.js', 'new.js', 'gone.js'] }], [{ message: ' ', files: ['a.js', 'new.js', 'gone.js'] }], [{ message: 'x', files: ['a.js', 'new.js', 'gone.js', 'other'] }]]) {
    assert.ok(parsePlan(verdict(commits), files).problem, JSON.stringify(commits))
  }
})

// 실제 git 저장소를 원격으로 두고, API 의 tree 생성은 그 저장소에서 흉내 낸다
function fixture({ sneaky } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'origin-'))
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@x', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@x' }
  const git = (args, more = {}) => execFileSync('git', args, { cwd: dir, env: { ...env, ...more.env }, input: more.input, encoding: 'utf8' }).trim()
  const put = (name, text, mode = 0o644) => (writeFileSync(join(dir, name), text), chmodSync(join(dir, name), mode))
  const save = () => (git(['add', '-A']), git(['commit', '-q', '-m', 'c']), git(['rev-parse', 'HEAD']))
  git(['init', '-q'])
  git(['config', 'uploadpack.allowAnySHA1InWant', 'true'])
  put('.gitattributes', '* text eol=lf\n')
  put('a.js', '1\r\n')
  put('old.js', 'same content\n')
  put('gone.js', '3\n')
  const base = save()
  put('a.js', '9\r\n')
  rmSync(join(dir, 'gone.js'))
  renameSync(join(dir, 'old.js'), join(dir, 'new.js'))
  put('run sh*.sh', 'x\n', 0o755)
  if (sneaky) put('sneaky.js', '7\n')
  const head = save()
  const made = []
  const index = join(dir, '.git', 'api-index')
  const rest = (path, body) => {
    if (path.includes('/compare/')) return { merge_base_commit: { sha: base } }
    if (path.endsWith('/git/trees')) {
      const at = { env: { GIT_INDEX_FILE: index } }
      git(['read-tree', body.base_tree], at)
      for (const e of body.tree) git(['update-index', '--index-info'], { ...at, input: e.sha === null ? `0 ${'0'.repeat(40)}\t${e.path}\n` : `${e.mode} ${e.sha}\t${e.path}\n` })
      return { sha: git(['write-tree'], at) }
    }
    made.push(body)
    return { sha: `c${made.length}` }
  }
  return { rest, made, base, head, remote: dir, treeOf: (sha) => git(['rev-parse', `${sha}^{tree}`]) }
}
const plan = [{ message: 'feat: a\n\n# 본문', files: ['a.js', 'run sh*.sh'] }, { message: 'refactor: b', files: ['new.js', 'gone.js'] }]
const changed = [...files, { filename: 'run sh*.sh' }]
const run = (api, more = {}) => recompose({ rest: api.rest, repo: 'o/r', base: 'main', sha: api.head, files: changed, commits: plan, remote: api.remote, ...more })

test('git reset --soft 로 나눈 커밋을 같은 tree 와 메시지로 API 에서 만든다', () => {
  const api = fixture()
  const out = run(api)
  assert.equal(out.head, 'c2')
  assert.deepEqual(api.made.map((c) => [c.message, c.parents]), [['feat: a\n\n# 본문', [api.base]], ['refactor: b', ['c1']]])
  assert.equal(api.made[1].tree, api.treeOf(api.head))
  assert.ok(api.made.every((c) => !('author' in c) && !('committer' in c)))
})

test('공동 작성자는 새 커밋마다 붙는다', () => {
  const api = fixture()
  run(api, { trailers: ['Co-authored-by: n <a@x.io>'] })
  assert.ok(api.made.every((c) => c.message.endsWith('\n\nCo-authored-by: n <a@x.io>')))
})

test('최종 tree 가 리뷰한 tree 와 다르면 실패한다', () => {
  const api = fixture({ sneaky: true })
  assert.throws(() => run(api), /tree/)
})

test('건너뛴 이유는 bot PR 에만 알리고 같은 댓글은 한 번만 남긴다', () => {
  const posted = []
  const note = () => noteSkip({ rest: (path, body) => posted.push(body.body), ghList: () => posted.map((body) => ({ body })), repo: 'o/r', number: 1, why: '이유' })
  note()
  note()
  assert.equal(posted.length, 1)
  const reasons = []
  const list = (path) => (path.endsWith('timeline') ? [{ event: 'ready_for_review' }] : [mine, mine])
  rewritableCommits({ ghList: list, repo: 'o/r', botLogin: BOT, pr, sha: 'aaa', skip: (why) => reasons.push(why) })
  rewritableCommits({ ghList: list, repo: 'o/r', botLogin: BOT, pr: { ...pr, user: { login: 'someone' } }, sha: 'aaa', skip: (why) => reasons.push(why) })
  assert.equal(reasons.length, 1)
})

test('재정돈 표식은 bot 이 쓴 것만 그 head 에 대해 인정한다', () => {
  const comments = [{ user: { login: BOT }, body: '<!-- agent-recompose to=ccc from=aaa -->\n...' }]
  assert.equal(recomposedHead(comments, BOT, 'ccc'), true)
  assert.equal(recomposedHead(comments, BOT, 'cc'), false)
  assert.equal(recomposedHead([{ ...comments[0], user: { login: 'someone' } }], BOT, 'ccc'), false)
})

test('본문의 커밋 목록은 표식 구간만 갈아 끼운다', () => {
  const once = commitBlock('## Summary\n글', [{ sha: '1234567890', subject: 'feat: a' }])
  const twice = commitBlock(once, [{ sha: 'abcdef0123', subject: 'feat: b' }])
  assert.match(once, /- 1234567 feat: a/)
  assert.ok(twice.startsWith('## Summary\n글') && twice.includes('abcdef0') && !twice.includes('1234567'))
})

test('재정돈하지 못하면 draft 로 두고 사람을 부른다', () => {
  const d = decide({ verdict: verdict([]), reviewedSha: 'aaa', headSha: 'aaa', files: [], priorBlocked: 0, historyProblem: '계획 없음' })
  assert.deepEqual([d.result, d.ready, d.requestOwner], ['history', false, true])
})
