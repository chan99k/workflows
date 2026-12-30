// 새 head 의 리뷰를 올릴 때 봇의 옛 리뷰 총평을 Outdated 로 접는다(test/outdated.test.mjs).
// 줄 댓글 스레드와 사람이 쓴 리뷰는 건드리지 않는다. 입출력은 받은 rest 함수로만 한다
import { QUERY, isAuthor } from './resolve.mjs'

const REVIEW = /<!-- agent-review sha=(\S+) result=\S+ -->/
const HEAVY = /^- `([0-9a-f]{7}r?-\d+)` \*\*\[(필수|적극)\]\*\*/gm

// [적극] 은 답이 있으면 끝난 것이고, [필수] 는 고쳤다는 답이나 해결로 닫은 스레드여야 끝난 것이다(반려, 미룸은 아직 막는다)
// 본문에만 있는 지적은 고친 뒤 PR 댓글에 `받음` 으로 답하는 규칙이라 댓글에서만 인정한다. 스레드의 [필수] 는 고친 커밋의 답만 본다
// PR 댓글은 줄 첫머리의 번호와 처리 문구가 있어야 답이다. 번호를 적기만 한 댓글(중단 알림, 인용)은 아니다
const FIXED = '(받음|[0-9a-f]{7} 에서 고쳤습니다)'
const ANY = `(받음|반려|뒤집음|후속으로 미룹니다|[0-9a-f]{7} 에서 고쳤습니다)`
function remaining(body, { threads, issueComments, botLogin, ownerLogin }) {
  const answered = (id, tag) => {
    const done = tag === '필수' ? FIXED : ANY
    const reply = (c) => (isAuthor(c, botLogin) || isAuthor(c, ownerLogin)) && (tag !== '필수' || /^[0-9a-f]{7} 에서 고쳤습니다/.test(c.body ?? ''))
    const line = new RegExp(`^(- )?\`?${id}\`? +${done}`, 'm')
    const own = threads.filter((t) => t.comments.nodes[0]?.body?.includes(`<!-- ${id} -->`))
    return (
      own.some((t) => t.isResolved || t.comments.nodes.slice(1).some(reply)) ||
      // 줄 댓글 스레드가 있는 [필수] 는 PR 댓글로 끝나지 않는다
      !(tag === '필수' && own.length > 0) && issueComments.some((c) => [botLogin, ownerLogin].includes(c.user?.login) && line.test(c.body ?? ''))
    )
  }
  const tags = new Map([...body.matchAll(HEAVY)].map((m) => [m[1], m[2]]))
  return [...tags].filter(([id, tag]) => !answered(id, tag)).map(([id]) => id)
}

// hide 는 접을 리뷰, note 는 새 리뷰에 붙일 이전 리뷰 안내
export function outdated({ reviews, reviewers, sha, ...answers }) {
  const older = reviews
    .filter((r) => reviewers.includes(r.user?.login) && (REVIEW.exec(r.body ?? '')?.[1] ?? sha) !== sha)
    .map((r) => ({ review: r, at: REVIEW.exec(r.body)[1].slice(0, 7), open: remaining(r.body, answers) }))
  const listed = older.filter((o, i) => o.open.length > 0 || i === older.length - 1)
  const note = listed.map((o) => `이전 리뷰 [${o.at}](${o.review.html_url})${o.open.length > 0 ? `: 남은 지적 ${o.open.map((id) => `\`${id}\``).join(', ')}` : ''}`).join('\n')
  return { hide: older.filter((o) => o.open.length === 0).map((o) => o.review), note }
}

// 읽지 못하면 아무것도 접지 않는다
export function planOutdated({ rest, ghList, repo, pr, ...who }) {
  try {
    const [owner, name] = repo.split('/')
    const threads = rest('graphql', { query: QUERY, variables: { owner, name, pr: Number(pr) } }).data.repository.pullRequest.reviewThreads.nodes
    return outdated({ ...who, threads, reviews: ghList(`repos/${repo}/pulls/${pr}/reviews?per_page=100`), issueComments: ghList(`repos/${repo}/issues/${pr}/comments?per_page=100`) })
  } catch (error) {
    console.log(`::warning::옛 리뷰를 확인하지 못했습니다: ${error.message.split('\n')[0]}`)
    return { hide: [], note: '' }
  }
}

const HIDE = 'mutation($id: ID!) { minimizeComment(input: { subjectId: $id, classifier: OUTDATED }) { clientMutationId } }'

export function hideReviews({ rest, reviews }) {
  for (const review of reviews) {
    try {
      rest('graphql', { query: HIDE, variables: { id: review.node_id } })
    } catch (error) {
      console.log(`::warning::옛 리뷰를 접지 못했습니다: ${error.message.split('\n')[0]}`)
    }
  }
}
