// 리뷰 스레드를 닫는 규칙. [필수]가 없는 판정 뒤에만 부른다(test/resolve.test.mjs)
const login = (a) => String(a ?? '').replace(/\[bot\]$/, '')
const is = (comment, name) => login(comment?.author?.login) === login(name) && (comment.author.__typename === 'Bot') === /\[bot\]$/.test(name)

// 닫을 스레드의 id. 리뷰 봇이 연 지적만 보고, 사람이 연 댓글과 답이 없는 지적은 그대로 둔다
export function resolvable(threads, { reviewers, botLogin, ownerLogin }) {
  return threads.filter((t) => {
    const [root, ...replies] = t.comments.nodes
    const tag = /^\*\*\[(필수|적극|제안|질문|확인)\]\*\*/.exec(root?.body ?? '')?.[1]
    const last = replies.at(-1)
    if (t.isResolved || !tag || !last || !reviewers.some((r) => is(root, r))) return false
    // [필수]는 고쳤든 반려했든 재리뷰가 받아들였으므로 답이 달렸으면 닫는다
    if (tag === '필수') return is(last, botLogin) || is(last, ownerLogin)
    if (!is(last, botLogin)) return false
    if (/^([0-9a-f]{7} 에서 고쳤습니다|후속으로 미룹니다\.)/.test(last.body)) return true
    // 반려한 [적극]은 소유자가 볼 때까지 열어 둔다
    return tag !== '적극' && last.body.startsWith('반려합니다.')
  }).map((t) => t.id)
}

const QUERY = 'query($owner: String!, $name: String!, $pr: Int!) { repository(owner: $owner, name: $name) { pullRequest(number: $pr) { reviewThreads(first: 100) { nodes { id isResolved comments(first: 50) { nodes { body author { login __typename } } } } } } } }'
const RESOLVE = 'mutation($id: ID!) { resolveReviewThread(input: { threadId: $id }) { clientMutationId } }'

// 닫지 못해도 리뷰와 ready 전환은 그대로 간다
export function resolveThreads({ rest, repo, pr, ...who }) {
  try {
    const [owner, name] = repo.split('/')
    const found = rest('graphql', { query: QUERY, variables: { owner, name, pr: Number(pr) } }).data.repository.pullRequest.reviewThreads.nodes
    for (const id of resolvable(found, who)) rest('graphql', { query: RESOLVE, variables: { id } })
  } catch (error) {
    console.log(`::warning::리뷰 스레드를 닫지 못했습니다: ${error.message.split('\n')[0]}`)
  }
}
