// 가짜 GitHub 위에서 agent-review.yml 의 job 을 순서대로 부른다. 판단은 모두 action script 가 하고,
// 여기 있는 것은 workflow 파일의 조건(어느 job 을 부를지)뿐이다
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { BOT, BRANCH, OWNER, REPO, REVIEWER, load, openPr, push, save, setReady } from './fake-github.mjs'

const root = resolve(import.meta.dirname, '../..')
const BODY = ['## Summary', '', '```mermaid', 'flowchart LR', '  style B fill:#fff3c4', '```', '', '## Verification'].join('\n')

export const finding = (tag, file = 'a.js') => ({ tag, file, line: 1, comment: 'c', basis: 'b' })

export function world(vars = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'flow-'))
  const remote = join(dir, 'remote.git')
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@x.io', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@x.io' }
  const git = (args, input) => execFileSync('git', [`--git-dir=${remote}`, ...args], { env, input, encoding: 'utf8' }).trim()
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote], { env })
  git(['config', 'uploadpack.allowAnySHA1InWant', 'true'])
  const empty = git(['mktree'], '')
  const first = git(['commit-tree', empty, '-m', 'init'])
  git(['update-ref', 'refs/heads/main', first])
  git(['update-ref', `refs/heads/${BRANCH}`, first])
  save(dir, { clock: 0, ids: 0, opened: false, state: 'open', draft: true, body: BODY, reviews: [], reviewComments: [], comments: [], timeline: [], issues: [], events: [], hooks: [], log: [], stacked: false })
  writeFileSync(join(dir, 'gh'), `#!/usr/bin/env node\nimport(${JSON.stringify(new URL('./fake-github.mjs', import.meta.url).href)}).then((m) => m.cli(${JSON.stringify(dir)}, process.argv.slice(2)))\n`)
  chmodSync(join(dir, 'gh'), 0o755)

  const change = (mutate) => {
    const state = load(dir)
    const out = mutate(state)
    save(dir, state)
    return out
  }
  const head = () => git(['rev-parse', `refs/heads/${BRANCH}`])
  const base = { ...env, REPO, PR: '1', BOT_LOGIN: BOT, REVIEWER_LOGIN: REVIEWER, OWNER_LOGIN: OWNER, BASE: 'main', MAX_BLOCKED: '2', STOP_FINDINGS: '1', SLACK_WEBHOOK_URL: vars.slack ?? '', RECOMPOSE_REMOTE: remote, PATH: `${dir}:${process.env.PATH}` }
  // App 이 head 를 옮겼는지. 끼워 넣은 사람의 push 는 hook 이 agent-pr 까지 돌린다
  const movedByApp = (before) => head() !== before && git(['log', '-1', '--format=%an', head()]) === BOT
  // script 하나를 돌리고 GITHUB_OUTPUT 을 돌려준다
  const step = (path, extra) => {
    const output = join(dir, 'output')
    writeFileSync(output, '')
    execFileSync('node', [join(root, 'actions', path)], { env: { ...base, GITHUB_OUTPUT: output, ...extra }, stdio: 'pipe' })
    return Object.fromEntries(readFileSync(output, 'utf8').split('\n').filter(Boolean).map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]))
  }

  const context = (sha = head(), { event = 'pull_request', title = '' } = {}) => step('context/context.mjs', { SHA: sha, REPLY_EVENT: event, REPLY_TITLE: title, REBUTTAL_ENABLED: vars.rebuttal ?? '', THREAD_REPLY_ENABLED: vars.threadReply ?? '' })

  const publish = (ctx, findings = []) => {
    const files = git(['diff', '--name-only', `refs/heads/main...${ctx.sha}`]).split('\n').filter(Boolean)
    const verdict = JSON.stringify({ summary: 's', findings, commits: [{ message: 'feat: y', files }] })
    const before = head()
    const out = step('publish/publish.mjs', { MODE: ctx.mode, SHA: ctx.sha, VERDICT: verdict, AUTOFIX: vars.autofix ?? 'true', ANSWER_ALL: vars.answerAll ?? '', AUTO_RESOLVE: vars.autoResolve ?? '', HIDE_OUTDATED: '' })
    // App 의 push(재정돈)도 agent-pr 을 부른다
    if (movedByApp(before)) openPr(dir)
    return { ...out, ctx, verdict }
  }

  // test 성공 뒤의 agent-review 한 번. 무엇을 했는지 돌려준다
  const review = (findings = [], options) => {
    const ctx = context(options?.sha ?? head(), options)
    return ctx.run === 'true' ? publish(ctx, findings) : { ctx }
  }

  // 구현 에이전트의 답(action: fixed | rejected | deferred)을 apply job 에 넘긴다
  const fix = (published, action) => {
    const ids = JSON.parse(published.verdict).findings.map((f, i) => `${published.ctx.sha.slice(0, 7)}${published.round ?? ''}-${i + 1}`)
    const changes = join(dir, 'changes.json')
    const before = head()
    writeFileSync(changes, JSON.stringify([{ path: 'a.js', mode: '100644', content: Buffer.from(`fixed ${published.ctx.sha}\n`).toString('base64') }]))
    step('fix-apply/apply.mjs', { MODE: 'apply', SHA: published.ctx.sha, VERDICT: published.verdict, REPORT: JSON.stringify({ results: ids.map((id) => ({ id, action, note: '이유' })) }), CHANGES: changes, KIND: published.kind, ROUND: published.round ?? '', REBUTTAL: vars.rebuttal ?? '', ANSWER_ALL: vars.answerAll ?? '', AUTO_RESOLVE: vars.autoResolve ?? '' })
    if (movedByApp(before)) openPr(dir)
  }

  // test 실패. agent-review.yml 의 fix-failed job 은 커밋 메시지의 표시로만 돈다
  const testFails = (sha = head()) => {
    if (git(['log', '-1', '--format=%an', sha]) !== BOT && !/Agent-(Fix|Requested-Fix): yes/.test(git(['log', '-1', '--format=%B', sha]))) return
    step('fix-apply/apply.mjs', { MODE: 'test-failed', SHA: sha })
  }

  return {
    head,
    context,
    publish,
    review,
    fix,
    testFails,
    state: () => load(dir),
    tree: (rev) => git(['rev-parse', `${rev}^{tree}`]),
    // 사람이나 에이전트의 push 와 그 push 의 agent-pr
    push(files = { 'a.js': `v${load(dir).clock}\n` }, options) {
      const sha = change((state) => push(dir, state, files, options))
      openPr(dir)
      return sha
    },
    ownerReady: () => change((state) => setReady(state, OWNER)),
    // at 호출의 앞이나 뒤에 act(push | cancel | owner-ready)를 끼운다
    hook: (when, match, act) => change((state) => state.hooks.push({ when, match, act })),
    requestChanges(body = '고쳐 주세요') {
      return change((state) => {
        const id = ++state.ids
        state.reviews.push({ id, node_id: `RV${id}`, user: { login: OWNER }, state: 'CHANGES_REQUESTED', commit_id: head(), body })
        state.timeline.push({ event: 'reviewed', state: 'changes_requested', actor: { login: OWNER } })
        return id
      })
    },
    applyChanges(ctx) {
      const changes = join(dir, 'changes.json')
      writeFileSync(changes, JSON.stringify([{ path: 'a.js', mode: '100644', content: Buffer.from('asked\n').toString('base64') }]))
      const results = ctx.reviews.split(',').map((id) => ({ id: `r${id}`, action: 'fixed', note: '반영' }))
      const before = head()
      step('fix-apply/changes.mjs', { SHA: ctx.sha, REVIEWS: ctx.reviews, REPORT: JSON.stringify({ results }), CHANGES: changes })
      if (movedByApp(before)) openPr(dir)
    },
    // 머지와 그 뒤 기본 브랜치의 push 로 도는 agent-merged
    merge() {
      const merged = git(['commit-tree', git(['rev-parse', `${head()}^{tree}`]), '-p', git(['rev-parse', 'refs/heads/main'])], 'merge')
      change((state) => Object.assign(state, { state: 'merged', mergeSha: merged }))
      git(['update-ref', 'refs/heads/main', merged])
      step('merge-check/check.mjs', { SHA: merged })
    },
    // 지금 head 와 같은 내용(tree)에 통과 판정 리뷰가 있는지
    reviewedPass() {
      const want = git(['rev-parse', `${head()}^{tree}`])
      return load(dir).reviews.some((r) => /result=pass/.test(r.body ?? '') && git(['rev-parse', `${r.commit_id}^{tree}`]) === want)
    },
    askedOwner: (sha = head()) => load(dir).events.some((e) => e.type === 'request-review' && e.sha === sha),
  }
}
