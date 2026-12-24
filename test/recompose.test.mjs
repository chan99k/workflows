import { test } from 'node:test'
import assert from 'node:assert/strict'
import { coAuthors, commitBlock, eligible, entangled, parsePlan, recompose, recomposedHead } from '../lib/recompose.mjs'
import { decide } from '../lib/review.mjs'

const BOT = 'chan99k-agent[bot]'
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

// tree 를 내용으로 식별하는 가짜 GitHub
function fake(headFiles, baseFiles) {
  const trees = new Map()
  const save = (map) => {
    const id = JSON.stringify([...map].sort())
    trees.set(id, map)
    return id
  }
  const commits = { base: save(new Map(Object.entries(baseFiles))), head: save(new Map(Object.entries(headFiles))) }
  const made = []
  const rest = (path, body) => {
    if (path.includes('/compare/')) return { merge_base_commit: { sha: 'base' } }
    if (body && path.endsWith('/git/trees')) {
      const next = new Map(trees.get(body.base_tree))
      for (const e of body.tree) e.sha === null ? next.delete(e.path) : next.set(e.path, e.sha)
      return { sha: save(next) }
    }
    if (body) {
      made.push(body)
      commits[`c${made.length}`] = body.tree
      return { sha: `c${made.length}` }
    }
    const commit = /git\/commits\/(\w+)$/.exec(path)
    if (commit) return { tree: { sha: commits[commit[1]] } }
    const tree = trees.get(decodeURIComponent(path.split('/git/trees/')[1].split('?')[0]))
    return { truncated: false, tree: [...tree].map(([p, sha]) => ({ path: p, mode: '100644', type: 'blob', sha })) }
  }
  return { rest, made }
}
const base = { 'a.js': '1', 'old.js': '2', 'gone.js': '3', 'same.js': '4' }
const head = { 'a.js': '9', 'new.js': '2', 'same.js': '4' }
const plan = [{ message: 'feat: a', files: ['a.js'] }, { message: 'refactor: b', files: ['new.js', 'gone.js'] }]

test('계획대로 커밋을 쌓고 작성자를 넘기지 않는다(GitHub 가 bot 서명을 붙인다)', () => {
  const api = fake(head, base)
  const out = recompose({ rest: api.rest, repo: 'o/r', base: 'main', sha: 'head', files, commits: plan })
  assert.equal(out.head, 'c2')
  assert.deepEqual(api.made.map((c) => [c.message, c.parents]), [['feat: a', ['base']], ['refactor: b', ['c1']]])
  assert.ok(api.made.every((c) => !('author' in c) && !('committer' in c)))
})

test('공동 작성자는 새 커밋마다 붙는다', () => {
  const api = fake(head, base)
  recompose({ rest: api.rest, repo: 'o/r', base: 'main', sha: 'head', files, commits: plan, trailers: ['Co-authored-by: n <a@x.io>'] })
  assert.ok(api.made.every((c) => c.message.endsWith('\n\nCo-authored-by: n <a@x.io>')))
})

test('최종 tree 가 리뷰한 tree 와 다르면 실패한다', () => {
  const api = fake({ ...head, 'sneaky.js': '7' }, base)
  assert.throws(() => recompose({ rest: api.rest, repo: 'o/r', base: 'main', sha: 'head', files, commits: plan }), /tree/)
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
