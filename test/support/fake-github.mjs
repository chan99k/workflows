// 상태를 가진 가짜 GitHub. git 객체는 임시 bare 저장소에 진짜로 만들고, PR 상태는 state.json 에 둔다.
// action 스크립트가 부르는 `gh` 가 이 파일의 cli() 로 들어온다. 재정돈의 구현(API 만, git reset --soft)과 무관하게 돈다
import { execFileSync } from 'node:child_process'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const REPO = 'o/r'
export const BOT = 'bot'
export const REVIEWER = 'rv'
export const OWNER = 'o'
export const BRANCH = 'feat/x'
const PR = 1

export const load = (dir) => JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8'))
export const save = (dir, state) => writeFileSync(join(dir, 'state.json'), JSON.stringify(state))

function repoOf(dir, state) {
  const git = (args, { input, env } = {}) => execFileSync('git', [`--git-dir=${join(dir, 'remote.git')}`, ...args], {
    input,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', ...env },
  }).trimEnd()
  const ref = (name) => git(['rev-parse', `refs/heads/${name}`])
  const tree = (rev) => git(['rev-parse', `${rev}^{tree}`])
  // 내용이 같은 커밋이 같은 sha 가 되지 않게 시각을 올린다
  const commit = (treeSha, parents, message, author = BOT) => {
    state.clock += 1
    const date = `${1_800_000_000 + state.clock} +0000`
    const env = { GIT_AUTHOR_NAME: author, GIT_AUTHOR_EMAIL: `${author}@x.io`, GIT_AUTHOR_DATE: date, GIT_COMMITTER_NAME: author, GIT_COMMITTER_EMAIL: `${author}@x.io`, GIT_COMMITTER_DATE: date }
    return git(['commit-tree', treeSha, ...parents.flatMap((p) => ['-p', p])], { input: message, env })
  }
  // base tree 에 항목을 덮어쓴 tree. sha 가 null 이면 지운다
  const write = (base, entries) => {
    const index = join(dir, `index-${process.pid}-${state.clock++}`)
    const env = { GIT_INDEX_FILE: index }
    if (base) git(['read-tree', base], { env })
    const lines = entries.map((e) => (e.sha === null ? `0 ${'0'.repeat(40)}\t${e.path}` : `${e.mode} ${e.sha}\t${e.path}`))
    git(['update-index', '--index-info'], { env, input: `${lines.join('\n')}\n` })
    const made = git(['write-tree'], { env })
    rmSync(index, { force: true })
    return made
  }
  const blob = (content) => git(['hash-object', '-w', '--stdin'], { input: content })
  return { git, ref, tree, commit, write, blob }
}

// 사람이나 에이전트의 push. 파일을 바꾼 커밋 하나를 브랜치 끝에 더한다
export function push(dir, state, files, { message = 'feat: x', author = 'dev' } = {}) {
  const repo = repoOf(dir, state)
  const head = repo.ref(BRANCH)
  const entries = Object.entries(files).map(([path, text]) => ({ path, mode: '100644', sha: repo.blob(text) }))
  const made = repo.commit(repo.write(repo.tree(head), entries), [head], message, author)
  repo.git(['update-ref', `refs/heads/${BRANCH}`, made])
  state.events.push({ type: 'push', sha: made })
  return made
}

export function setReady(state, actor) {
  if (!state.draft) return
  state.draft = false
  state.timeline.push({ event: 'ready_for_review', actor: { login: actor } })
  state.events.push({ type: 'ready', actor })
}

function setDraft(state, actor) {
  if (state.draft) return
  state.draft = true
  state.timeline.push({ event: 'convert_to_draft', actor: { login: actor } })
  state.events.push({ type: 'draft', actor })
}

function handle(dir, state, args, input, token) {
  const repo = repoOf(dir, state)
  const actor = token === 'review-token' ? REVIEWER : BOT
  const head = () => repo.ref(BRANCH)
  const commitsOf = (sha) => repo.git(['rev-list', '--reverse', `refs/heads/main..${sha}`]).split('\n').filter(Boolean)
  const describe = (sha) => {
    const [name, email, parents, message] = repo.git(['log', '-1', '--format=%an%x00%ae%x00%P%x00%B', sha]).split('\0')
    return {
      sha,
      parents: parents.split(' ').filter(Boolean).map((p) => ({ sha: p })),
      author: { login: name, type: name === BOT ? 'Bot' : 'User' },
      commit: { message, author: { name, email }, verification: { verified: name === BOT } },
    }
  }
  const view = () => ({
    number: PR,
    state: state.state === 'merged' ? 'closed' : state.state,
    draft: state.draft,
    merged: state.state === 'merged',
    merged_at: state.state === 'merged' ? '2026-01-01T00:00:00Z' : null,
    merge_commit_sha: state.mergeSha ?? null,
    commits: commitsOf(head()).length,
    body: state.body,
    user: { login: BOT },
    base: { ref: 'main' },
    head: { sha: head(), ref: BRANCH, repo: { full_name: REPO, node_id: 'R' } },
  })
  const nextId = () => ++state.ids

  if (args[0] === 'pr') {
    const [, verb] = args
    if (verb === 'list') return state.opened ? `${PR} ${state.draft}` : ''
    if (verb === 'create') {
      state.opened = true
      state.draft = true
      return `https://github.com/${REPO}/pull/${PR}`
    }
    if (verb === 'ready') return void (args.includes('--undo') ? setDraft(state, actor) : setReady(state, actor))
    if (args.includes('--add-reviewer')) state.events.push({ type: 'request-review', sha: head() })
    return ''
  }

  const path = args.find((a) => a.startsWith('repos/') || a === 'graphql')
  const method = args.includes('-X') ? args[args.indexOf('-X') + 1] : input ? 'POST' : 'GET'
  const body = input ? JSON.parse(input) : undefined
  const [route, query = ''] = path.replace(`repos/${REPO}/`, '').split('?')
  const on = (verb, pattern) => (method === verb ? pattern.exec(route) : null)
  let found

  if (path === 'graphql') {
    const { query: q, variables } = body
    if (q.includes('updateRefs')) {
      const [update] = variables.input.refUpdates
      repo.git(['update-ref', update.name, update.afterOid, update.beforeOid])
      state.events.push({ type: 'rewrite', from: update.beforeOid, to: update.afterOid })
      return { data: {} }
    }
    if (q.includes('resolveReviewThread')) {
      state.reviewComments.find((c) => `T${c.id}` === variables.id).resolved = true
      return { data: {} }
    }
    if (q.includes('minimizeComment')) return { data: {} }
    // 가짜 봇 이름에는 [bot] 이 없어 isAuthor 에 맞게 User 로 준다
    const author = (login) => ({ login, __typename: 'User' })
    const nodes = state.reviewComments.filter((c) => !c.in_reply_to_id).map((root) => ({
      id: `T${root.id}`,
      isResolved: Boolean(root.resolved),
      comments: {
        pageInfo: { hasNextPage: false },
        nodes: [root, ...state.reviewComments.filter((r) => r.in_reply_to_id === root.id)].map((c) => ({ databaseId: c.id, body: c.body, author: author(c.user.login) })),
      },
    }))
    return { data: { repository: { pullRequest: { reviewThreads: { pageInfo: { hasNextPage: false }, nodes } } } } }
  }

  if (on('GET', /^pulls\/1$/)) return view()
  if (on('PATCH', /^pulls\/1$/)) return void Object.assign(state, { body: body.body }) ?? {}
  if (on('GET', /^pulls\/1\/reviews$/)) return state.reviews
  if (on('POST', /^pulls\/1\/reviews$/)) {
    const id = nextId()
    state.reviews.push({ id, node_id: `RV${id}`, html_url: `https://x/r/${id}`, user: { login: actor }, state: 'COMMENTED', commit_id: body.commit_id, body: body.body })
    for (const c of body.comments ?? []) state.reviewComments.push({ id: nextId(), pull_request_review_id: id, user: { login: actor }, path: c.path, line: c.line, body: c.body })
    state.events.push({ type: 'review', sha: body.commit_id, result: /result=(\w+)/.exec(body.body)?.[1] })
    return { id }
  }
  if (on('GET', /^pulls\/1\/comments$/)) return state.reviewComments
  if ((found = on('POST', /^pulls\/1\/comments\/(\d+)\/replies$/))) {
    const id = nextId()
    state.reviewComments.push({ id, in_reply_to_id: Number(found[1]), user: { login: actor }, body: body.body })
    state.events.push({ type: 'reply', body: body.body })
    return { id }
  }
  if (on('GET', /^issues\/1\/comments$/)) return state.comments
  if (on('POST', /^issues\/1\/comments$/)) {
    const id = nextId()
    state.comments.push({ id, user: { login: actor }, body: body.body })
    state.events.push({ type: 'comment', body: body.body })
    return { id }
  }
  if (on('GET', /^issues\/1\/timeline$/)) return state.timeline
  if (on('GET', /^pulls\/1\/files$/)) {
    return repo.git(['diff', '--name-only', '--no-renames', `refs/heads/main...${head()}`]).split('\n').filter(Boolean).map((filename) => ({ filename, patch: '@@ -1 +1 @@' }))
  }
  if (on('GET', /^pulls\/1\/commits$/)) return commitsOf(head()).map(describe)
  if ((found = on('GET', /^commits\/(\w+)\/pulls$/))) return found[1] === state.mergeSha || commitsOf(head()).includes(found[1]) ? [view()] : []
  if ((found = on('GET', /^commits\/(\w+)$/))) return describe(found[1])
  if (on('GET', /^pulls$/) && query.includes('state=open')) return state.stacked ? [{ number: 9, state: 'open' }] : []
  if ((found = on('GET', /^compare\/(\w+)\.\.\.(\w+)$/))) return { merge_base_commit: { sha: repo.git(['merge-base', `refs/heads/${found[1]}`, found[2]]) } }
  if ((found = on('GET', /^git\/commits\/(\w+)$/))) return { sha: found[1], tree: { sha: repo.tree(found[1]) } }
  if (on('POST', /^git\/commits$/)) return { sha: repo.commit(body.tree, body.parents, body.message) }
  if ((found = on('GET', /^git\/trees\/(\w+)$/))) {
    const entries = repo.git(['ls-tree', '-r', found[1]]).split('\n').filter(Boolean).map((line) => {
      const [meta, name] = line.split('\t')
      const [mode, type, sha] = meta.split(' ')
      return { path: name, mode, type, sha }
    })
    return { truncated: false, tree: entries }
  }
  if (on('POST', /^git\/trees$/)) return { sha: repo.write(body.base_tree, body.tree) }
  if (on('POST', /^git\/blobs$/)) return { sha: repo.blob(Buffer.from(body.content, 'base64')) }
  if (on('PATCH', /^git\/refs\/heads\//)) {
    repo.git(['merge-base', '--is-ancestor', head(), body.sha])
    repo.git(['update-ref', `refs/heads/${BRANCH}`, body.sha])
    state.events.push({ type: 'push', sha: body.sha })
    return {}
  }
  if (on('GET', /^issues$/)) return state.issues
  if (on('POST', /^issues$/)) {
    state.issues.push({ number: 3, body: body.body, html_url: 'https://x/issues/3' })
    return state.issues.at(-1)
  }
  if (on('PATCH', /^issues\/3$/)) return Object.assign(state.issues[0], { body: body.body })
  throw new Error(`fake gh: 모르는 호출 ${method} ${path}`)
}

// agent-pr 의 open-pr action 은 bash 라 run 블록을 꺼내 그대로 실행한다. App 토큰 발급 줄만 바꾼다
export function openPr(dir) {
  const yml = readFileSync(new URL('../../actions/open-pr/action.yml', import.meta.url), 'utf8')
  const run = yml.split('      run: |\n')[1].replace(/^ {8}/gm, '').replace(/^TOKEN="\$\(node .*$/m, 'TOKEN=app-token')
  execFileSync('bash', ['-c', run], { stdio: 'pipe', env: { ...process.env, GH_APP_ID: '1', GH_APP_PRIVATE_KEY: 'k', GH_APP_REPO: REPO, BRANCH, COMMIT_MESSAGE: 'feat: x', OWNER_LOGIN: OWNER, BASE_BRANCH: 'main', PATH: `${dir}:${process.env.PATH}` } })
}

// `gh` 실행 한 번. state.hooks 에 걸린 호출 앞뒤에 사람의 동작을 끼워 넣어 경쟁 상태를 만든다
export function cli(dir, args) {
  const input = args.includes('--input') ? readFileSync(0, 'utf8') : ''
  const state = load(dir)
  const line = `${args.join(' ')} ${input}`
  state.log.push(line)
  const fire = (when) => {
    for (const hook of state.hooks.filter((h) => h.when === when && !h.done && new RegExp(h.match).test(line))) {
      hook.done = true
      if (hook.act === 'push') {
        push(dir, state, { 'late.js': 'late\n' })
        // 그 push 로 도는 agent-pr 도 같은 틈에 끝난다
        save(dir, state)
        openPr(dir)
        Object.assign(state, load(dir))
      }
      // 실행 취소. after 에 걸면 이 호출까지 GitHub 에 반영된 채 action script 가 죽는다
      if (hook.act === 'cancel') {
        save(dir, state)
        process.kill(process.ppid, 'SIGKILL')
        process.exit(1)
      }
      if (hook.act === 'owner-ready') setReady(state, OWNER)
      // 이 호출만 실패한다. before 에 걸면 GitHub 에는 반영되지 않는다
      if (hook.act === 'fail') {
        save(dir, state)
        process.exit(1)
      }
    }
  }
  fire('before')
  const out = handle(dir, state, args, input, process.env.GH_TOKEN)
  fire('after')
  save(dir, state)
  if (args[0] === 'pr') process.stdout.write(out ? `${out}\n` : '')
  else process.stdout.write(JSON.stringify(args.includes('--slurp') ? [out ?? {}] : (out ?? {})))
}
