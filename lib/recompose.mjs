// ready 전 커밋 재정돈. 리뷰 모델이 낸 계획대로 같은 내용을 다시 커밋한다(test/recompose.test.mjs).
// 입출력은 받은 rest 함수로만 한다. 브랜치를 옮기는 것은 부르는 쪽이 한다
const TRAILER = /^(Co-Authored-By|Claude-Session|Recompose):.*$/gim
// 다시 써도 된다고 커밋마다 밝힌 표시. 사람이 직접 만든 커밋에는 없으므로 섞여 있으면 손대지 않는다
const OPT_IN = /^Recompose: ok\s*$/m
const START = '<!-- agent-commits -->'
const END = '<!-- /agent-commits -->'

export const marker = (to, from) => `<!-- agent-recompose to=${to} from=${from} -->`
export const recomposedHead = (comments, botLogin, sha) => comments.some((c) => c.user?.login === botLogin && c.body?.startsWith(`<!-- agent-recompose to=${sha} `))

// 모든 커밋에 표시가 있고 사람이 본 적 없는 PR 만 다시 쓴다. 커밋 목록을 다 못 읽었으면(API 상한 250) 대상이 아니다
export function eligible({ pr, repo, botLogin, sha, timeline, commits }) {
  if (commits.length !== pr.commits || !commits.every((c) => OPT_IN.test(c.commit?.message ?? ''))) return false
  const seen = timeline.some((e) => e.event === 'ready_for_review' || e.event === 'convert_to_draft')
  return pr.state === 'open' && pr.draft && !seen && pr.user.login === botLogin && pr.head.repo?.full_name === repo && pr.head.ref !== pr.base.ref && pr.head.sha === sha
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
export function recompose({ rest, repo, base, sha, files, commits }) {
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
  const made = commits.map(({ message, files: names }) => {
    const paths = names.flatMap((name) => [name, previous.get(name)]).filter(Boolean)
    tree = rest(`${at}/git/trees`, { base_tree: tree, tree: paths.map(entry) }).sha
    parent = rest(`${at}/git/commits`, { message, tree, parents: [parent] }).sha
    return { sha: parent, subject: message.split('\n')[0] }
  })
  if (tree !== headTree) throw new Error('재정돈한 tree 가 리뷰한 tree 와 다릅니다')
  return { head: parent, commits: made }
}

export const commitList = (commits) => commits.map((c) => `- ${c.sha.slice(0, 7)} ${c.subject}`).join('\n')

export function commitBlock(body, commits) {
  const block = `${START}\n**커밋 (읽는 순서)**\n\n${commitList(commits)}\n${END}`
  const from = body.indexOf(START)
  const to = body.indexOf(END)
  return from >= 0 && to > from ? body.slice(0, from) + block + body.slice(to + END.length) : `${body.trimEnd()}\n\n${block}`
}
