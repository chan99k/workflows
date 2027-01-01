// 막힌 리뷰의 [필수], [적극] 을 모델이 고친 결과를 검사하고 App 명의 커밋으로 올린다(test/fix.test.mjs).
// 모델 job 은 파일만 고치고 쓰기 토큰이 없다. 입출력은 받은 rest 함수로만 한다
import { eligible } from './recompose.mjs'
import { SECRET, at, protectedPaths, quiet } from './review.mjs'

const FIX_TAGS = ['필수', '적극']
export const FIX_TRAILER = 'Agent-Fix: yes'
const FILE_LIMIT = 50
const SIZE_LIMIT = 1024 * 1024

export const isFix = (message) => /^Agent-Fix: yes\s*$/m.test(message ?? '')

// 자동 수정 횟수는 중단 상한보다 하나 적다. 세지 않는 회차가 있어도 무한히 돌지 않게 커밋 수로도 막는다
export const fixesLeft = (commits, maxBlocked) => commits.filter((c) => isFix(c.commit?.message)).length < maxBlocked - 1

// 구현 에이전트에게 넘길지. 켜져 있고, 막혔고, 중단이 아니고, 재정돈과 같은 대상이고, 횟수가 남았을 때만
export const shouldFix = ({ autofix, decision, maxBlocked, ...target }) => autofix && decision.result === 'blocked' && !decision.stop && eligible(target) && fixesLeft(target.commits, maxBlocked)

// 번호는 리뷰 댓글의 번호와 같다(lib/review.mjs render)
export function targets(verdict, sha, { all = false, round = '' } = {}) {
  return JSON.parse(verdict).findings
    .map((f, i) => ({ id: `${sha.slice(0, 7)}${round}-${i + 1}`, tag: f.tag, file: f.file, line: f.line, comment: f.comment, basis: f.basis }))
    .filter((f) => all || FIX_TAGS.includes(f.tag))
}

// 모델의 답. 대상에 없는 번호와 모양이 틀린 항목은 버린다
export function parseReport(raw, ids, deferrable = [], answerable = false) {
  // 이유 글은 커밋 메시지와 공개 댓글에 남는다. 비밀값 모양이 있으면 답 전체를 버린다
  if (SECRET.test(raw ?? '')) return []
  try {
    return JSON.parse(raw).results
      .filter((r) => ids.includes(r?.id) && (['fixed', 'rejected'].includes(r.action) || (r.action === 'answered' && answerable) || (r.action === 'deferred' && deferrable.includes(r.id))) && typeof r.note === 'string' && r.note.trim())
      .map((r) => ({ id: r.id, action: r.action, note: quiet(r.note).slice(0, 500) }))
  } catch {
    return []
  }
}

// 후속으로 미룬 지적은 PR 마다 이슈 하나에 모은다. 공개 레포라 등급, 위치, 댓글 링크만 적는다
export function recordDeferred({ rest, ghList, repo, pr, botLogin, items }) {
  const mark = `<!-- agent-followups pr=${pr} -->`
  const found = ghList(`repos/${repo}/issues?state=all&creator=${encodeURIComponent(botLogin)}&per_page=100`).find((i) => !i.pull_request && i.body?.startsWith(mark))
  const lines = items.filter((i) => !found?.body.includes(`\`${i.id}\``)).map((i) => `- [ ] \`${i.id}\` **[${i.tag}]** \`${at(i)}\`${i.url ? ` ${i.url}` : ''}`)
  if (found && lines.length === 0) return found.html_url
  if (found) return rest(`repos/${repo}/issues/${found.number}`, { body: `${found.body}\n${lines.join('\n')}`, state: 'open' }, 'PATCH').html_url
  return rest(`repos/${repo}/issues`, { title: `PR #${pr} 리뷰에서 미룬 지적`, body: `${mark}\nPR #${pr} 에서 후속으로 미룬 리뷰 지적입니다.\n\n${lines.join('\n')}` }).html_url
}

// 올리면 안 되는 이유. 없으면 null
export function problem(changes) {
  if (changes.length === 0) return '바뀐 파일이 없습니다'
  if (changes.length > FILE_LIMIT) return `바뀐 파일이 ${FILE_LIMIT}개를 넘습니다`
  if (changes.some((c) => !['100644', '100755'].includes(c.mode) || c.path.split('/').some((part) => part === '..' || part === '.git' || part === ''))) return '허용하지 않는 경로나 파일 종류가 있습니다'
  if (protectedPaths(changes.map((c) => ({ filename: c.path }))).length > 0) return '리뷰 규칙이나 workflow 파일은 자동으로 고치지 않습니다'
  const texts = changes.map((c) => Buffer.from(c.content, 'base64'))
  if (texts.reduce((sum, t) => sum + t.length, 0) > SIZE_LIMIT) return '바뀐 내용이 너무 큽니다'
  if (texts.some((t) => SECRET.test(t.toString('utf8')))) return '비밀값 모양의 문자열이 있습니다'
  return null
}

export const commitMessage = (results) => `fix: 자동 리뷰 지적 반영\n\n${results.filter((r) => r.action === 'fixed').map((r) => `- ${r.id}: ${r.note}`).join('\n')}\n\n${FIX_TRAILER}`

// author 를 넘기지 않아야 App 명의로 서명된다. force 를 쓰지 않아 그 사이 push 가 있으면 실패한다
export function pushFix({ rest, repo, branch, sha, changes, message }) {
  const at = `repos/${repo}`
  const tree = changes.map((c) => ({ path: c.path, mode: c.mode, type: 'blob', sha: rest(`${at}/git/blobs`, { content: c.content, encoding: 'base64' }).sha }))
  const base = rest(`${at}/git/commits/${sha}`).tree.sha
  const made = rest(`${at}/git/trees`, { base_tree: base, tree }).sha
  const commit = rest(`${at}/git/commits`, { message, tree: made, parents: [sha] }).sha
  rest(`${at}/git/refs/heads/${branch.split('/').map(encodeURIComponent).join('/')}`, { sha: commit, force: false }, 'PATCH')
  return commit
}
