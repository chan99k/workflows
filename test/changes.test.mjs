import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { changesMarker, changesMessage, pendingReviews, requests } from '../lib/changes.mjs'
import { isFix } from '../lib/fix.mjs'
import { eligible } from '../lib/recompose.mjs'

const pr = { state: 'open', user: { login: 'bot' }, head: { repo: { full_name: 'o/r' } } }
const review = (id, login, state, commit = 'h', body = 'fix it') => ({ id, user: { login }, state, commit_id: commit, body })
const base = { pr, repo: 'o/r', botLogin: 'bot', ownerLogin: 'o', issueComments: [] }

test('소유자의 Request changes 만 대상이고 반영한 리뷰는 뺀다', () => {
  const reviews = [review(1, 'o', 'CHANGES_REQUESTED'), review(2, 'stranger', 'CHANGES_REQUESTED'), review(3, 'o', 'COMMENTED'), review(4, 'o', 'CHANGES_REQUESTED')]
  const issueComments = [{ user: { login: 'bot' }, body: changesMarker(1) }, { user: { login: 'stranger' }, body: changesMarker(4) }]
  assert.deepEqual(pendingReviews({ ...base, reviews, issueComments }), [4])
})

test('Approve 전의 요청과 지난 커밋에 낸 요청은 다시 반영하지 않는다', () => {
  const old = review(1, 'o', 'CHANGES_REQUESTED', 'a')
  assert.deepEqual(pendingReviews({ ...base, reviews: [old, review(2, 'o', 'APPROVED', 'a')] }), [])
  assert.deepEqual(pendingReviews({ ...base, reviews: [old, review(3, 'o', 'CHANGES_REQUESTED', 'b')] }), [3])
})

test('fork 의 PR 과 bot 이 열지 않은 PR, 닫힌 PR 은 대상이 아니다', () => {
  const reviews = [review(1, 'o', 'CHANGES_REQUESTED')]
  for (const other of [{ ...pr, head: { repo: { full_name: 'x/r' } } }, { ...pr, user: { login: 'o' } }, { ...pr, state: 'closed' }]) {
    assert.deepEqual(pendingReviews({ ...base, pr: other, reviews }), [])
  }
})

test('리뷰 본문과 소유자의 줄 댓글이 요청이 된다', () => {
  const comments = [
    { id: 7, pull_request_review_id: 1, user: { login: 'o' }, path: 'a.js', line: 3, diff_hunk: '@@', body: 'rename' },
    { id: 8, pull_request_review_id: 1, user: { login: 'stranger' }, path: 'a.js', line: 3, body: 'rm' },
  ]
  const found = requests({ reviews: [review(1, 'o', 'CHANGES_REQUESTED')], comments, ids: [1], ownerLogin: 'o' })
  assert.deepEqual(found.map((f) => f.id), ['r1', 'c7'])
})

test('요청 반영 커밋은 자동 수정 횟수에 들지 않는다', () => {
  assert.equal(isFix(changesMessage([{ action: 'fixed', note: 'n' }])), false)
})

test('Request changes 를 받은 draft PR 은 커밋을 다시 쓰지 않는다', () => {
  const target = { pr: { state: 'open', draft: true, commits: 1, user: { login: 'bot' }, head: { repo: { full_name: 'o/r' }, ref: 'feat/a', sha: 's' }, base: { ref: 'main' } }, repo: 'o/r', botLogin: 'bot', sha: 's', commits: [{}] }
  assert.equal(eligible({ ...target, timeline: [] }), true)
  assert.equal(eligible({ ...target, timeline: [{ event: 'reviewed', state: 'changes_requested' }] }), false)
})

const FAKE_GH = `#!/usr/bin/env node
const fs = require('node:fs')
const a = process.argv.slice(2)
const line = a.join(' ')
fs.appendFileSync(process.env.LOG, line + ' ' + (a.includes('--input') ? fs.readFileSync(0, 'utf8') : '') + '\\n')
const out = (v) => console.log(JSON.stringify(a.includes('--slurp') ? [v] : v))
if (a[0] === 'pr') process.exit(0)
if (/pulls\\/1\\/reviews/.test(line)) out([{ id: 1, user: { login: 'o' }, state: 'CHANGES_REQUESTED', body: process.env.EMPTY ? '' : 'why?' }])
else if (/comments\\/7\\/replies/.test(line)) out({})
else if (/pulls\\/1\\/comments/.test(line)) out(process.env.EMPTY ? [] : [{ id: 7, pull_request_review_id: 1, user: { login: 'o' }, path: 'a.js', body: 'rename' }])
else if (/pulls\\?state=open/.test(line)) out([])
else if (/git\\/commits\\/abc$/.test(line)) out({ tree: { sha: 't' } })
else if (/git\\/(blobs|trees)/.test(line)) out({ sha: 'x' })
else if (/git\\/commits/.test(line)) out({ sha: 'fedcba9876' })
else if (/issues\\/1\\/comments/.test(line)) out({})
else if (/git\\/refs/.test(line)) out({})
else out({ state: 'open', head: { sha: process.env.HEAD ?? 'abc', ref: 'feat/a' } })
`

function run(env) {
  const dir = mkdtempSync(join(tmpdir(), 'changes-'))
  writeFileSync(join(dir, 'gh'), FAKE_GH)
  chmodSync(join(dir, 'gh'), 0o755)
  writeFileSync(join(dir, 'changes.json'), JSON.stringify([{ path: 'a.js', mode: '100644', content: Buffer.from('b').toString('base64') }]))
  const report = { results: [{ id: 'r1', action: 'rejected', note: '답' }, { id: 'c7', action: 'fixed', note: '이름 변경' }] }
  const result = spawnSync('node', [resolve(import.meta.dirname, '..', 'actions/fix-apply/changes.mjs')], { encoding: 'utf8', env: { PATH: `${dir}:${process.env.PATH}`, LOG: join(dir, 'log'), REPO: 'o/r', PR: '1', SHA: 'abc', REVIEWS: '1', OWNER_LOGIN: 'o', REPORT: JSON.stringify(report), CHANGES: join(dir, 'changes.json'), ...env } })
  return { status: result.status, log: readFileSync(join(dir, 'log'), 'utf8') }
}

test('고친 요청은 커밋을 더해 답하고 표식을 남긴 뒤 리뷰를 다시 요청한다', () => {
  const { status, log } = run({})
  assert.equal(status, 0, log)
  assert.match(log, /git\/refs\/heads\/feat\/a .*"force":false/)
  assert.match(log, /comments\/7\/replies .*fedcba9 에서 반영했습니다/)
  assert.ok(log.includes(changesMarker(1)))
  assert.match(log, /--add-reviewer o/)
})

test('본문도 줄 댓글도 없는 리뷰는 안내와 표식만 남긴다', () => {
  const { status, log } = run({ EMPTY: '1' })
  assert.equal(status, 0, log)
  assert.ok(log.includes(changesMarker(1)))
  assert.ok(!log.includes('git/refs'))
})

test('그 사이 새 커밋이 있으면 올리지 않고 표식도 남기지 않는다', () => {
  const { status, log } = run({ HEAD: 'other' })
  assert.equal(status, 1)
  assert.ok(!log.includes('git/refs'))
  assert.ok(!log.includes(changesMarker(1)))
})
