// ready 전 커밋 재정돈. 리뷰 모델이 낸 계획대로 같은 내용을 다시 커밋한다(test/recompose.test.mjs).
// 입출력은 받은 rest 함수로만 한다. 브랜치를 옮기는 것은 부르는 쪽이 한다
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
  const seen = timeline.some((e) => e.event === 'ready_for_review' || e.event === 'convert_to_draft' || (e.event === 'reviewed' && e.state === 'changes_requested'))
  return pr.state === 'open' && pr.draft && !seen && pr.user.login === botLogin && pr.head.repo?.full_name === repo && pr.head.ref !== pr.base.ref && pr.head.sha === sha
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

// git 의 soft reset 뒤 다시 커밋하는 것과 같은 결과를 Git Data API 로 만든다.
// author 를 넘기지 않아야 GitHub 가 App 명의로 서명해 서명 필수 레포에서도 머지된다
export function recompose({ rest, repo, base, sha, files, commits, trailers = [] }) {
  const at = `repos/${repo}`
  const mergeBase = rest(`${at}/compare/${base}...${sha}?per_page=1`).merge_base_commit.sha
  const treeOf = (commit) => rest(`${at}/git/commits/${commit}`).tree.sha
  const headTree = treeOf(sha)
  const listing = rest(`${at}/git/trees/${encodeURIComponent(headTree)}?recursive=1`)
  if (listing.truncated) throw new Error('파일이 너무 많아 tree 를 다 읽지 못했습니다')
  const head = new Map(listing.tree.map((e) => [e.path, e]))
  const previous = new Map(files.map((f) => [f.filename, f.previous_filename]))
  const entry = (path) => (head.has(path) ? { path, mode: head.get(path).mode, type: head.get(path).type, sha: head.get(path).sha } : { path, mode: '100644', type: 'blob', sha: null })

  let parent = mergeBase
  let tree = treeOf(mergeBase)
  const made = commits.map(({ message: planned, files: names }) => {
    const message = trailers.length > 0 ? `${planned}\n\n${trailers.join('\n')}` : planned
    const paths = names.flatMap((name) => [name, previous.get(name)]).filter(Boolean)
    tree = rest(`${at}/git/trees`, { base_tree: tree, tree: paths.map(entry) }).sha
    parent = rest(`${at}/git/commits`, { message, tree, parents: [parent] }).sha
    return { sha: parent, subject: message.split('\n')[0] }
  })
  if (tree !== headTree) throw new Error('재정돈한 tree 가 리뷰한 tree 와 다릅니다')
  return { head: parent, commits: made }
}

// 다시 쓸 수 있는 커밋 목록. 대상이 아니거나 다른 PR 과 겹치면 null
export function rewritableCommits({ ghList, repo, botLogin, pr, sha }) {
  const commits = ghList(`repos/${repo}/pulls/${pr.number}/commits?per_page=100`)
  if (!eligible({ pr, repo, botLogin, sha, timeline: ghList(`repos/${repo}/issues/${pr.number}/timeline`), commits })) return null
  const stacked = ghList(`repos/${repo}/pulls?state=open&base=${encodeURIComponent(pr.head.ref)}`)
  const sharing = commits.flatMap((c) => ghList(`repos/${repo}/commits/${c.sha}/pulls`))
  const why = entangled({ number: pr.number, commits, stacked, sharing })
  if (why) console.log(`::notice::커밋을 재정돈하지 않습니다: ${why}`)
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
