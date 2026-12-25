import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkMerged, lastReview, mergedBy, remaining } from '../lib/merged.mjs'

const reviewers = ['agent[bot]', 'review[bot]']
const who = { botLogin: 'agent[bot]', ownerLogin: 'own' }
const review = (sha, lines, result = 'blocked') => ({ user: { login: 'review[bot]' }, body: `<!-- agent-review sha=${sha} result=${result} -->\n\n<!-- agent-findings\n${lines.join('\n')}\n-->` })
const line = (id, tag, place = 'a.mjs:2') => `- \`${id}\` **[${tag}]** \`${place}\``
const by = (name, body) => ({ body, author: name === 'own' ? { login: 'own', __typename: 'User' } : { login: name, __typename: 'Bot' } })
const thread = (id, replies = [], resolved = false) => ({ isResolved: resolved, comments: { nodes: [{ ...by('review', `**[x]** y\n<!-- ${id} -->`), databaseId: Number(id.split('-')[1]) }, ...replies] } })
const ids = (items) => items.map((i) => i.id)

test('범위 위치는 파일 이름과 끝 줄로 읽는다', () => {
  const found = lastReview([review('r', [line('ccccccc-1', '적극', 'a.mjs:2-5')])], reviewers)
  assert.deepEqual(found.findings, [{ id: 'ccccccc-1', tag: '적극', file: 'a.mjs', line: 5 }])
})

test('마지막 판정의 [필수], [적극]만 읽는다', () => {
  const found = lastReview([review('old', [line('aaaaaaa-1', '필수')]), review('new', [line('bbbbbbb-1', '적극'), line('bbbbbbb-2', '제안'), line('bbbbbbb-3', '필수', 'b.mjs')]), review('x', [], 'error'), { user: { login: 'own' }, body: '<!-- agent-review sha=z result=pass -->' }], reviewers)
  assert.equal(found.sha, 'new')
  assert.deepEqual(found.findings, [{ id: 'bbbbbbb-1', tag: '적극', file: 'a.mjs', line: 2 }, { id: 'bbbbbbb-3', tag: '필수', file: 'b.mjs', line: undefined }])
})

test('답 없는 [적극]과, 고치거나 미루지 않은 [필수]가 남는다', () => {
  const f = (n, tag, file = 'a.mjs') => ({ id: `abcdef0-${n}`, tag, file })
  const findings = [f(1, '적극'), f(2, '적극'), f(3, '필수'), f(4, '필수'), f(5, '적극'), f(6, '적극', 'changed.mjs'), f(7, '적극'), f(8, '필수'), f(9, '적극'), f(10, '필수', 'changed.mjs')]
  const threads = [
    thread('abcdef0-1'),
    thread('abcdef0-2', [by('agent', '반려합니다. x')]),
    thread('abcdef0-3', [by('own', '그대로 갑니다')]),
    thread('abcdef0-4', [by('agent', 'abcdef0 에서 고쳤습니다. x')]),
    thread('abcdef0-5', [], true),
  ]
  const comments = [{ user: { login: 'agent[bot]' }, body: '<!-- agent-fix -->\n- `abcdef0-7` 반려합니다. x\n- `abcdef0-8` 반려합니다. x' }]
  // 9 는 줄 댓글도 답도 없는 지적
  assert.deepEqual(ids(remaining({ findings, threads, comments, reviewers, ...who, unchanged: (file) => file !== 'changed.mjs' })), ['abcdef0-1', 'abcdef0-3', 'abcdef0-8', 'abcdef0-9', 'abcdef0-10'])
})

function fake({ fail = false, headBlob = 'same' } = {}) {
  const writes = []
  const rest = (path, body) => {
    if (path.includes('/git/trees/')) return { tree: [{ path: 'a.mjs', sha: path.includes('/head?') ? headBlob : 'same' }] }
    if (path === 'graphql') return { data: { repository: { pullRequest: { reviewThreads: { nodes: [thread('abcdef0-1')] } } } } }
    if (fail && path.endsWith('/issues')) throw new Error('410')
    writes.push({ path, body })
    return { html_url: 'ISSUE' }
  }
  const ghList = (path) => (path.includes('/reviews') ? [review('old', [line('abcdef0-1', '적극')])] : [])
  return { rest, ghList, writes, run: () => checkMerged({ rest, ghList, repo: 'o/r', pr: '7', head: 'head', reviewers, ...who }) }
}

test('남은 지적은 이슈에 적고 스레드에 링크를 단다', () => {
  const f = fake()
  assert.equal(f.run().issue, 'ISSUE')
  assert.deepEqual(f.writes.map((w) => w.path), ['repos/o/r/issues', 'repos/o/r/pulls/7/comments/1/replies'])
  assert.match(f.writes[0].body.body, /abcdef0-1.*discussion_r1/)
  assert.match(f.writes[1].body.body, /^후속으로 미룹니다\..*ISSUE$/)
})

test('[적극]의 파일이 바뀌었으면 적지 않고, 이슈 기록이 실패하면 답글을 달지 않는다', () => {
  const changed = fake({ headBlob: 'other' })
  assert.deepEqual(changed.run(), { items: [] })
  assert.equal(changed.writes.length, 0)
  const broken = fake({ fail: true })
  assert.throws(() => broken.run(), /410/)
  assert.equal(broken.writes.length, 0)
})

test('push 된 커밋으로 머지한 같은 레포의 PR 만 고른다', () => {
  const pull = (number, over = {}) => ({ number, merged_at: 'x', merge_commit_sha: 's', head: { repo: { full_name: 'o/r' } }, ...over })
  const pulls = [pull(1), pull(2, { merged_at: null }), pull(3, { merge_commit_sha: 'other' }), pull(4, { head: { repo: { full_name: 'fork/r' } } })]
  assert.deepEqual(mergedBy(pulls, { repo: 'o/r', sha: 's' }).map((p) => p.number), [1])
})
