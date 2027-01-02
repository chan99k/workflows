// 리뷰 스레드를 닫는 규칙. [필수]가 없는 판정 뒤에만 부른다(test/resolve.test.mjs)
import { md } from './review.mjs'

const login = (a) => String(a ?? '').replace(/\[bot\]$/, '')
export const isAuthor = (comment, name) => login(comment?.author?.login) === login(name) && (comment.author.__typename === 'Bot') === /\[bot\]$/.test(name)

// 구현 에이전트가 다는 답글의 첫 문구. apply.mjs 가 쓰고 여기서 읽는다
export const fixedReply = (sha, note) => `${sha.slice(0, 7)} 에서 고쳤습니다. ${md(note)}`
export const deferredReply = (note, issue) => `후속으로 미룹니다. ${md(note)} ${issue}`
export const rejectedReply = (note) => `반려합니다. ${md(note)}`
export const FIXED = /^[0-9a-f]{7} 에서 고쳤습니다/
export const DEFERRED = /^후속으로 미룹니다\./
export const REJECTED = /^반려합니다\./
const REASONED = /^반려합니다\.\s*\S/

// 닫을 스레드의 id. 리뷰 봇이 연 지적만 보고, 사람이 연 댓글과 답이 없는 지적은 그대로 둔다
export function resolvable(threads, { reviewers, botLogin, ownerLogin, rebuttal = false }) {
  return threads.filter((t) => {
    const [root, ...replies] = t.comments.nodes
    const tag = /^\*\*\[(필수|적극|제안|질문|확인)\]\*\*/.exec(root?.body ?? '')?.[1]
    const last = replies.at(-1)
    // 답글이 잘려 마지막을 알 수 없으면 두고 본다
    if (t.isResolved || t.comments.pageInfo?.hasNextPage || !tag || !last || !reviewers.some((r) => isAuthor(root, r))) return false
    // [필수]는 고친 커밋의 리뷰나, 답글을 읽고 다시 본 재리뷰가 통과했을 때만 닫는다
    if (tag === '필수') return (isAuthor(last, botLogin) && FIXED.test(last.body)) || (rebuttal && (isAuthor(last, botLogin) || isAuthor(last, ownerLogin)))
    if (!isAuthor(last, botLogin)) return false
    if (FIXED.test(last.body) || DEFERRED.test(last.body)) return true
    // 반려한 [적극]은 이유를 적었을 때만 닫는다
    return REJECTED.test(last.body) && (tag !== '적극' || REASONED.test(last.body))
  }).map((t) => t.id)
}

export const QUERY = 'query($owner: String!, $name: String!, $pr: Int!) { repository(owner: $owner, name: $name) { pullRequest(number: $pr) { reviewThreads(first: 100) { pageInfo { hasNextPage } nodes { id isResolved comments(first: 50) { pageInfo { hasNextPage } nodes { databaseId body author { login __typename } } } } } } } }'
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
