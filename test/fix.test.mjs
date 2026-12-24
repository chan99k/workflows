import assert from 'node:assert/strict'
import { test } from 'node:test'
import { commitMessage, fixesLeft, isFix, parseReport, problem, pushFix, shouldFix, targets } from '../lib/fix.mjs'
import { eligible } from '../lib/recompose.mjs'

const file = (path, text = 'x', mode = '100644') => ({ path, mode, content: Buffer.from(text).toString('base64') })

test('[필수], [적극]만 고치고 번호는 리뷰 댓글과 같다', () => {
  const verdict = JSON.stringify({ findings: ['제안', '필수', '질문', '적극'].map((tag) => ({ tag, file: 'a', comment: 'c', basis: 'b' })) })
  assert.deepEqual(targets(verdict, 'abcdef0123').map((f) => f.id), ['abcdef0-2', 'abcdef0-4'])
})

test('대상에 없는 번호와 이유 없는 항목은 버린다', () => {
  const raw = JSON.stringify({ results: [{ id: 'a-1', action: 'fixed', note: '@x 고침' }, { id: 'a-9', action: 'fixed', note: 'n' }, { id: 'a-2', action: 'rejected', note: ' ' }] })
  assert.deepEqual(parseReport(raw, ['a-1', 'a-2']), [{ id: 'a-1', action: 'fixed', note: '@\u200bx 고침' }])
  assert.deepEqual(parseReport('', ['a-1']), [])
  assert.deepEqual(parseReport(JSON.stringify({ results: [{ id: 'a-1', action: 'fixed', note: 'ghp_abcdefgh1234' }] }), ['a-1']), [])
})

test('workflow, 지시 파일, 비밀값, 링크, 상위 경로는 올리지 않는다', () => {
  assert.equal(problem([file('src/a.js')]), null)
  const cases = [
    [[], /바뀐 파일이 없/],
    [Array.from({ length: 51 }, (_, i) => file(`f${i}`)), /50개/],
    [[file('.github/workflows/a.yml')], /workflow/],
    [[file('a/CLAUDE.md')], /workflow/],
    [[file('a', 'ghp_abcdefgh1234')], /비밀값/],
    [[file('a', 'x'.repeat(1024 * 1024 + 1))], /너무 큽/],
    [[file('../a')], /경로/],
    [[file('a/.git/config')], /경로/],
    [[file('a', 'x', '120000')], /파일 종류/],
  ]
  for (const [changes, why] of cases) assert.match(problem(changes) ?? '', why)
})

test('고친 커밋은 다시 대상이 되고 자동 수정은 상한에서 멈춘다', () => {
  const message = commitMessage([{ id: 'a-1', action: 'fixed', note: 'n' }, { id: 'a-2', action: 'rejected', note: 'm' }])
  assert.ok(isFix(message) && !message.includes('a-2'))
  const commit = { commit: { message } }
  const pr = { commits: 1, state: 'open', draft: true, user: { login: 'bot' }, head: { repo: { full_name: 'o/r' }, ref: 'feat/a', sha: 's' }, base: { ref: 'main' } }
  assert.equal(eligible({ pr, repo: 'o/r', botLogin: 'bot', sha: 's', timeline: [], commits: [commit] }), true)
  assert.equal(fixesLeft([], 2), true)
  assert.equal(fixesLeft([commit], 2), false)
})

test('리뷰한 commit 위에 force 없이 올린다', () => {
  const calls = []
  const rest = (path, body, method) => {
    calls.push({ path, body, method })
    return path.endsWith('/git/commits/s') ? { tree: { sha: 't' } } : { sha: 'n' }
  }
  assert.equal(pushFix({ rest, repo: 'o/r', branch: 'feat/a b', sha: 's', changes: [file('a', 'x', '100755')], message: 'm' }), 'n')
  assert.deepEqual(calls.find((c) => c.path.endsWith('/git/commits') && c.body).body.parents, ['s'])
  assert.deepEqual(calls.at(-1), { path: 'repos/o/r/git/refs/heads/feat/a%20b', body: { sha: 'n', force: false }, method: 'PATCH' })
})

test('켜져 있고 중단이 아닌 막힌 리뷰만 구현 에이전트에게 넘긴다', () => {
  const pr = { commits: 1, state: 'open', draft: true, user: { login: 'bot' }, head: { repo: { full_name: 'o/r' }, ref: 'feat/a', sha: 's' }, base: { ref: 'main' } }
  const base = { autofix: true, decision: { result: 'blocked', stop: false }, maxBlocked: 2, pr, repo: 'o/r', botLogin: 'bot', sha: 's', timeline: [], commits: [{ commit: { message: 'm' } }] }
  assert.equal(shouldFix(base), true)
  for (const change of [{ autofix: false }, { decision: { result: 'pass' } }, { decision: { result: 'blocked', stop: true } }, { timeline: [{ event: 'ready_for_review' }] }, { commits: [{ commit: { message: 'fix\n\nAgent-Fix: yes' } }] }]) {
    assert.equal(shouldFix({ ...base, ...change }), false, JSON.stringify(change))
  }
})
