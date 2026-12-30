// ready 전 커밋 재정돈. 리뷰 모델이 낸 계획대로 같은 내용을 다시 커밋한다(test/recompose.test.mjs).
// 커밋은 임시 저장소에서 git reset --soft 로 나누고, GitHub 에 올리는 것은 Git Data API 로 한다
// API 입출력은 받은 rest 함수로만 한다. 브랜치를 옮기는 것은 부르는 쪽이 한다
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const TRAILER = /^(Co-Authored-By|Claude-Session|Agent-Fix|Agent-Requested-Fix):.*$/gim
const HUMAN_COAUTHOR = /^Co-Authored-By:\s*(.+?)\s*<([^<>\s]+)>\s*$/gim
const AGENT_EMAIL = /@anthropic\.com$|\[bot\]@users\.noreply\.github\.com$/i
const START = '<!-- agent-commits -->'
const END = '<!-- /agent-commits -->'

export const marker = (to, from) => `<!-- agent-recompose to=${to} from=${from} -->`
export const recomposedHead = (comments, botLogin, sha) => comments.some((c) => c.user?.login === botLogin && c.body?.startsWith(`<!-- agent-recompose to=${sha} `))

// 작업 브랜치의 아직 반영되지 않은 커밋은 누가 만들었든 대상이다. 사람이 본 PR(한 번이라도 ready)은 손대지 않는다.
// 커밋 목록을 다 못 읽었으면(API 상한 250) 대상이 아니다
export function eligible({ pr, repo, botLogin, sha, timeline, commits }) {
  if (commits.length !== pr.commits) return false
  // Request changes 를 받은 PR 도 사람이 본 것이다
  return pr.state === 'open' && !seenByHuman(pr, timeline) && pr.user.login === botLogin && pr.head.repo?.full_name === repo && pr.head.ref !== pr.base.ref && pr.head.sha === sha
}

// 다시 쓰기가 애매한 모양이면 이유를 돌려준다. stacked 는 이 브랜치를 base 로 둔 열린 PR, sharing 은 이 PR 의 커밋을 가진 PR 이다
export function entangled({ number, commits, stacked, sharing }) {
  if (commits.some((c) => c.parents?.length !== 1)) return 'merge 커밋이 있습니다'
  const others = [...new Set([...stacked, ...sharing.filter((p) => p.state === 'open')].map((p) => p.number).filter((n) => n !== number))]
  if (others.length > 0) return `다른 열린 PR 과 겹칩니다(${others.map((n) => `#${n}`).join(', ')})`
  return null
}

// 작성자가 App 으로 바뀌므로 사람 작성자는 공동 작성자로 남긴다. author 를 넘기면 App 서명이 빠져 trailer 를 쓴다
export function coAuthors(commits) {
  const found = new Map()
  const add = (name, email) => {
    if (email && !AGENT_EMAIL.test(email)) found.set(email.toLowerCase(), `Co-authored-by: ${String(name).replace(/[\r\n<>]/g, ' ').trim()} <${email}>`)
  }
  for (const c of commits) {
    if (c.author?.type !== 'Bot') add(c.commit?.author?.name, c.commit?.author?.email)
    for (const [, name, email] of (c.commit?.message ?? '').matchAll(HUMAN_COAUTHOR)) add(name, email)
  }
  return [...found.values()]
}

// 바뀐 파일이 빠짐없이 정확히 한 커밋에 있어야 한다. 이름을 바꾼 파일은 새 이름만 적는다
export function parsePlan(verdict, files) {
  let commits
  try {
    ;({ commits } = JSON.parse(verdict))
  } catch {
    return { problem: '판정을 읽지 못했습니다' }
  }
  if (!Array.isArray(commits) || commits.length === 0) return { problem: '커밋 계획이 없습니다' }
  const clean = commits.map((c) => ({ message: String(c?.message ?? '').replace(TRAILER, '').trim().replaceAll('@', '@\u200b').replaceAll('<!--', '<!\u200b--').replaceAll('-->', '--\u200b>'), files: Array.isArray(c?.files) ? c.files : [] }))
  if (clean.some((c) => !c.message || c.files.length === 0)) return { problem: '제목이나 파일이 빈 커밋이 있습니다' }
  const planned = clean.flatMap((c) => c.files)
  const changed = new Set(files.map((f) => f.filename))
  const exact = planned.length === changed.size && new Set(planned).size === planned.length && planned.every((name) => changed.has(name))
  return exact ? { commits: clean } : { problem: '계획의 파일 목록이 바뀐 파일과 다릅니다' }
}

const server = () => process.env.GITHUB_SERVER_URL || 'https://github.com'

// 파일을 꺼내지 않는 임시 저장소. 전역 설정, hook, filter 를 읽지 않아 PR 의 내용이 실행되거나 변환되지 않는다
function scratch(remote) {
  const dir = mkdtempSync(join(tmpdir(), 'recompose-'))
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', GIT_LITERAL_PATHSPECS: '1', GIT_AUTHOR_NAME: 'recompose', GIT_AUTHOR_EMAIL: 'recompose@localhost', GIT_COMMITTER_NAME: 'recompose', GIT_COMMITTER_EMAIL: 'recompose@localhost' }
  // 토큰은 인자에 남지 않게 환경 변수 설정으로 넘긴다
  if (process.env.GH_TOKEN && remote.startsWith(`${server()}/`)) Object.assign(env, { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.extraheader', GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${process.env.GH_TOKEN}`).toString('base64')}` })
  const git = (args, input) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], { cwd: dir, env, input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }).trimEnd()
  git(['init', '-q'])
  return { git, remove: () => rmSync(dir, { recursive: true, force: true }) }
}

// 두 commit 사이에 바뀐 항목을 Git Data API 의 tree 항목으로 옮긴다
function entries(git, from, to) {
  const parts = git(['diff-tree', '-r', '-z', '--no-renames', from, to]).split('\0')
  const out = []
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [before, after, , sha, status] = parts[i].slice(1).split(' ')
    const deleted = status === 'D'
    const mode = deleted ? before : after
    out.push({ path: parts[i + 1], mode, type: mode === '160000' ? 'commit' : 'blob', sha: deleted ? null : sha })
  }
  return out
}

// 리뷰한 상태에서 git reset --soft <분기점> 뒤 계획대로 다시 커밋한다.
// 그 commit 을 push 하지 않고 같은 tree 와 메시지로 API 에서 만든다. author 를 넘기지 않아야 GitHub 가 App 명의로 서명해 서명 필수 레포에서도 머지된다
export function recompose({ rest, repo, base, sha, files, commits, trailers = [], remote = process.env.RECOMPOSE_REMOTE || `${server()}/${repo}.git` }) {
  const at = `repos/${repo}`
  const mergeBase = rest(`${at}/compare/${base}...${sha}?per_page=1`).merge_base_commit.sha
  const previous = new Map(files.map((f) => [f.filename, f.previous_filename]))
  const { git, remove } = scratch(remote)
  try {
    git(['fetch', '-q', '--depth=1', '--no-tags', remote, sha, mergeBase])
    git(['update-ref', 'HEAD', sha])
    git(['read-tree', sha])
    git(['reset', '-q', '--soft', mergeBase])
    git(['reset', '-q'])

    // gitHead 는 임시 저장소의 commit, apiHead 는 같은 내용으로 GitHub 에 만든 commit 이다
    let gitHead = mergeBase
    let apiHead = mergeBase
    let tree = git(['rev-parse', `${mergeBase}^{tree}`])
    const made = commits.map(({ message: planned, files: names }) => {
      const message = trailers.length > 0 ? `${planned}\n\n${trailers.join('\n')}` : planned
      git(['reset', '-q', sha, '--', ...names.flatMap((name) => [name, previous.get(name)]).filter(Boolean)])
      git(['commit', '-q', '--cleanup=verbatim', '-F', '-'], message)
      const next = git(['rev-parse', 'HEAD'])
      const expected = git(['rev-parse', `${next}^{tree}`])
      tree = rest(`${at}/git/trees`, { base_tree: tree, tree: entries(git, gitHead, next) }).sha
      if (tree !== expected) throw new Error('API 로 만든 tree 가 git 의 tree 와 다릅니다')
      gitHead = next
      apiHead = rest(`${at}/git/commits`, { message, tree, parents: [apiHead] }).sha
      return { sha: apiHead, subject: message.split('\n')[0] }
    })
    if (tree !== git(['rev-parse', `${sha}^{tree}`])) throw new Error('재정돈한 tree 가 리뷰한 tree 와 다릅니다')
    return { head: apiHead, commits: made }
  } finally {
    remove()
  }
}

// ready 였거나 Request changes 를 받은 PR 인지
const seenByHuman = (pr, timeline) => !pr.draft || timeline.some((e) => e.event === 'ready_for_review' || e.event === 'convert_to_draft' || (e.event === 'reviewed' && e.state === 'changes_requested'))

// bot PR 의 재정돈을 건너뛴 이유를 PR 에 남긴다. 같은 이유는 한 번만 적고, 적지 못해도 ready 전환은 그대로 간다
export function noteSkip({ rest, ghList, repo, number, why }) {
  console.log(`::notice::커밋을 재정돈하지 않습니다: ${why}`)
  const body = `<!-- agent-recompose-skip -->\n커밋을 재정돈하지 않았습니다: ${why}.`
  try {
    if (!ghList(`repos/${repo}/issues/${number}/comments`).some((c) => c.body === body)) rest(`repos/${repo}/issues/${number}/comments`, { body })
  } catch (error) {
    console.log(`::warning::재정돈을 건너뛴 이유를 남기지 못했습니다: ${error.message.split('\n')[0]}`)
  }
}

// 다시 쓸 수 있는 커밋 목록. 대상이 아니거나 다른 PR 과 겹치면 null. skip 은 bot PR 을 건너뛴 이유를 받는다
export function rewritableCommits({ ghList, repo, botLogin, pr, sha, skip = () => {} }) {
  const commits = ghList(`repos/${repo}/pulls/${pr.number}/commits?per_page=100`)
  const timeline = ghList(`repos/${repo}/issues/${pr.number}/timeline`)
  if (!eligible({ pr, repo, botLogin, sha, timeline, commits })) {
    if (pr.user.login === botLogin && pr.state === 'open' && pr.head.sha === sha) {
      if (seenByHuman(pr, timeline)) skip('한 번이라도 ready 였거나 Request changes 를 받은 PR 입니다')
      else if (commits.length !== pr.commits) skip('커밋이 너무 많아 목록을 다 읽지 못했습니다')
    }
    return null
  }
  const stacked = ghList(`repos/${repo}/pulls?state=open&base=${encodeURIComponent(pr.head.ref)}`)
  const sharing = commits.flatMap((c) => ghList(`repos/${repo}/commits/${c.sha}/pulls`))
  const why = entangled({ number: pr.number, commits, stacked, sharing })
  if (why) skip(why)
  return why ? null : commits
}

// 계획대로 다시 커밋하고 브랜치를 옮긴다. test 가 통과하면 ready 모드가 잇는다
export function rewrite({ rest, repo, pr, sha, files, verdict, originals }) {
  const plan = parsePlan(verdict, files)
  if (plan.problem) throw new Error(plan.problem)
  const made = recompose({ rest, repo, base: pr.base.ref, sha, files, commits: plan.commits, trailers: coAuthors(originals) })
  // 표식을 먼저 남긴다. 브랜치를 옮긴 뒤 실패해도 다음 실행이 또 다시 쓰지 않는다
  rest(`repos/${repo}/issues/${pr.number}/comments`, { body: `${marker(made.head, sha)}\n커밋을 ${made.commits.length}개로 재정돈합니다(파일 내용은 같습니다). 이전 head: ${sha}\n\n${commitList(made.commits)}\n\ntest 가 통과하면 ready 로 바꿉니다.\n\n로컬 브랜치는 아래 명령으로 맞춥니다(push 하지 않은 커밋은 새 head 위로 옮겨집니다).\n\n\`\`\`\ngit fetch origin ${pr.head.ref} ${sha} && git rebase --onto origin/${pr.head.ref} ${sha}\n\`\`\`` })
  // beforeOid 가 리뷰한 commit 일 때만 옮긴다. 그 사이 push 가 있었으면 실패한다
  rest('graphql', {
    query: 'mutation($input: UpdateRefsInput!) { updateRefs(input: $input) { clientMutationId } }',
    variables: { input: { repositoryId: pr.head.repo.node_id, refUpdates: [{ name: `refs/heads/${pr.head.ref}`, beforeOid: sha, afterOid: made.head, force: true }] } },
  })
  // 본문의 커밋 목록은 덧붙이는 정보다. 실패해도 리뷰는 게시한다
  try {
    rest(`repos/${repo}/pulls/${pr.number}`, { body: commitBlock(pr.body ?? '', made.commits) }, 'PATCH')
  } catch (error) {
    console.log(`::warning::PR 본문의 커밋 목록 갱신 실패: ${error.message}`)
  }
  return made
}

export const commitList = (commits) => commits.map((c) => `- ${c.sha.slice(0, 7)} ${c.subject}`).join('\n')

export function commitBlock(body, commits) {
  const block = `${START}\n**커밋 (읽는 순서)**\n\n${commitList(commits)}\n${END}`
  const from = body.indexOf(START)
  const to = body.indexOf(END)
  return from >= 0 && to > from ? body.slice(0, from) + block + body.slice(to + END.length) : `${body.trimEnd()}\n\n${block}`
}
