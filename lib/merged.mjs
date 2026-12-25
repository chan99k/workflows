// 머지한 PR 에 남은 [필수], [적극] 을 고르고 후속 이슈에 적는다(test/merged.test.mjs). 모델은 쓰지 않는다
import { recordDeferred } from './fix.mjs'
import { QUERY, deferredReply, isAuthor } from './resolve.mjs'

const REVIEW = /<!-- agent-review sha=(\S+) result=(pass|blocked|manual|format|history) -->/
const FINDING = /^- `([0-9a-f]{7}r?-\d+)` \*\*\[(필수|적극)\]\*\* `(.+?)`$/gm
const HANDLED = /^([0-9a-f]{7} 에서 고쳤습니다|후속으로 미룹니다\.)/

// 판정이 있는 마지막 리뷰. 앞선 리뷰의 지적은 남아 있으면 마지막 리뷰가 다시 낸다
export function lastReview(reviews, reviewers) {
  const found = reviews.filter((r) => reviewers.includes(r.user?.login) && REVIEW.test(r.body ?? '')).at(-1)
  if (!found) return null
  const findings = [...found.body.matchAll(FINDING)].map(([, id, tag, place]) => {
    // 범위 위치(`a.mjs:2-5`)는 파일 이름만 떼어 내고 줄은 끝 줄을 사용한다
    const [, file, line] = /^(.*?)(?::(?:\d+-)?(\d+))?$/.exec(place.replaceAll('\u200b', ''))
    return { id, tag, file, line: line ? Number(line) : undefined }
  })
  return { sha: REVIEW.exec(found.body)[1], findings }
}

// 남은 지적. [적극]은 답이 없을 때, [필수]는 고쳤거나 미룬 답이 없을 때(소유자가 넘긴 것) 남은 것으로 본다.
// 리뷰한 뒤 파일이 바뀐 [적극]은 고쳤을 수 있어 스레드를 열어 두고 적지 않는다. [필수]는 놓치지 않게 적는다
export function remaining({ findings, threads, comments, reviewers, botLogin, ownerLogin, unchanged }) {
  return findings.flatMap((f) => {
    const thread = threads.find((t) => reviewers.some((r) => isAuthor(t.comments.nodes[0], r)) && t.comments.nodes[0].body.includes(`<!-- ${f.id} -->`))
    // 사람이 닫았거나 답글이 잘려 알 수 없으면 두고 본다
    if (thread?.isResolved || thread?.comments.pageInfo?.hasNextPage || (f.tag !== '필수' && !unchanged(f.file))) return []
    const replies = (thread?.comments.nodes.slice(1) ?? []).filter((c) => isAuthor(c, botLogin) || isAuthor(c, ownerLogin))
    // 줄 댓글이 없는 지적의 답은 PR 댓글에 모여 있다
    const listed = comments.filter((c) => c.user?.login === botLogin && c.body?.startsWith('<!-- agent-fix -->'))
      .flatMap((c) => c.body.split('\n').filter((l) => l.startsWith(`- \`${f.id}\` `)).map((l) => l.slice(f.id.length + 5)))
    const handled = replies.some((c) => isAuthor(c, botLogin) && HANDLED.test(c.body)) || listed.some((t) => HANDLED.test(t))
    const answered = f.tag === '필수' ? handled : replies.length > 0 || listed.length > 0
    return answered ? [] : [{ ...f, commentId: thread?.comments.nodes[0].databaseId }]
  })
}

// push 된 커밋이 머지 결과인 같은 레포의 PR. 직접 push 와 fork PR 은 없다
export const mergedBy = (pulls, { repo, sha }) => pulls.filter((p) => p.merged_at && p.merge_commit_sha === sha && p.head.repo?.full_name === repo)

export function checkMerged({ rest, ghList, repo, pr, head, reviewers, botLogin, ownerLogin }) {
  const review = lastReview(ghList(`repos/${repo}/pulls/${pr}/reviews?per_page=100`), reviewers)
  if (!review?.findings.length) return { items: [] }
  const blobs = (sha) => {
    const listing = rest(`repos/${repo}/git/trees/${sha}?recursive=1`)
    if (listing.truncated) throw new Error('파일이 너무 많아 tree 를 다 읽지 못했습니다')
    return new Map(listing.tree.map((e) => [e.path, e.sha]))
  }
  // 재정돈으로 sha 가 달라도 파일 내용이 같으면 같은 코드다
  const reviewed = blobs(review.sha)
  const merged = review.sha === head ? reviewed : blobs(head)
  const [owner, name] = repo.split('/')
  const { nodes: threads, pageInfo } = rest('graphql', { query: QUERY, variables: { owner, name, pr: Number(pr) } }).data.repository.pullRequest.reviewThreads
  // 못 읽은 스레드의 답을 없는 것으로 보면 잘못 적는다
  if (pageInfo?.hasNextPage) throw new Error('스레드가 많아 다 읽지 못했습니다')
  const items = remaining({ findings: review.findings, threads, reviewers, comments: ghList(`repos/${repo}/issues/${pr}/comments?per_page=100`), botLogin, ownerLogin, unchanged: (file) => reviewed.get(file) === merged.get(file) })
  if (items.length === 0) return { items }
  const url = (id) => id && `https://github.com/${repo}/pull/${pr}#discussion_r${id}`
  const issue = recordDeferred({ rest, ghList, repo, pr, botLogin, items: items.map((i) => ({ ...i, url: url(i.commentId) })) })
  for (const i of items.filter((i) => i.commentId)) rest(`repos/${repo}/pulls/${pr}/comments/${i.commentId}/replies`, { body: deferredReply('머지할 때 남아 있어 이슈에 적었습니다.', issue) })
  return { items, issue }
}
