// 리뷰 판정 규칙. 입출력 없는 함수만 둔다(test/review.test.mjs).

export const TAGS = ['필수', '적극', '제안', '질문', '확인']
const PROTECTED = [/^\.github\//, /^\.claude\//, /(^|\/)CLAUDE\.md$/, /(^|\/)\.mcp\.json$/]
const SECRET = /sk-ant-|gh[pousr]_[A-Za-z0-9]{8,}|github_pat_|-----BEGIN [A-Z ]*PRIVATE KEY/
const FILE_LIST_LIMIT = 3000 // GitHub 의 PR 파일 목록 상한

// 형식이 조금이라도 어긋나면 null. 빈 값이 "[필수] 0개"로 읽히면 안 된다
export function parseVerdict(raw) {
  try {
    const { findings } = JSON.parse(raw)
    if (!Array.isArray(findings)) return null
    const ok = findings.every((f) => TAGS.includes(f?.tag) && typeof f.file === 'string' && typeof f.message === 'string' && typeof f.basis === 'string')
    return ok ? findings : null
  } catch {
    return null
  }
}

export function protectedPaths(files) {
  return files
    .flatMap((f) => [f.filename, f.previous_filename])
    .filter((name) => name && PROTECTED.some((re) => re.test(name)))
}

// 같은 SHA 를 다시 돌린 리뷰는 한 번으로 센다
export function countBlocked(reviews, botLogin) {
  const shas = reviews
    .filter((r) => r.user?.login === botLogin)
    .map((r) => /<!-- agent-review sha=(\S+) result=blocked -->/.exec(r.body ?? '')?.[1])
    .filter(Boolean)
  return new Set(shas).size
}

export function selectPr(prs, { sha, repo, base, botLogin }) {
  return prs.find((p) => p.state === 'open' && p.head.sha === sha && p.head.repo?.full_name === repo && p.base.ref === base && p.user.login === botLogin) ?? null
}

const quiet = (text) => text.replaceAll('@', '@\u200b')

function render(result, sha, headline, findings = []) {
  const lines = findings.map((f, i) => `- \`${sha.slice(0, 7)}-${i + 1}\` **[${f.tag}]** \`${f.file}${f.line ? `:${f.line}` : ''}\` ${quiet(f.message)}\n  - 근거: ${quiet(f.basis)}`)
  const howTo = findings.length > 0 ? ['', '지적별 결과는 PR 댓글에 한 줄씩 남깁니다: `번호 받음`, `번호 반려: 이유`, `번호 뒤집음`'] : []
  return [`<!-- agent-review sha=${sha} result=${result} -->`, headline, '', ...lines, ...howTo].join('\n').trim()
}

export function decide({ verdict, reviewedSha, headSha, files, priorBlocked, maxBlocked = 2 }) {
  if (reviewedSha !== headSha) return { result: 'stale' }
  const out = (result, ready, requestOwner, headline, findings) => ({ result, ready, requestOwner, body: render(result, reviewedSha, headline, findings) })

  const findings = parseVerdict(verdict)
  if (!findings) return out('error', false, true, '리뷰 판정을 읽지 못해 draft 로 둡니다. 실행 log 를 확인해 주세요.')
  if (SECRET.test(verdict)) return out('error', false, true, '판정에 비밀값 모양의 문자열이 있어 내용을 게시하지 않습니다. 토큰 교체를 검토해 주세요.')

  const required = findings.filter((f) => f.tag === '필수').length
  if (required > 0) {
    const last = priorBlocked + 1 >= maxBlocked
    return out('blocked', false, last, `[필수] ${required}개. draft 로 둡니다.${last ? ' 사람의 판단이 필요합니다.' : ''}`, findings)
  }
  const touched = protectedPaths(files)
  if (touched.length > 0 || files.length >= FILE_LIST_LIMIT) {
    const why = touched.length > 0 ? `리뷰 규칙이나 workflow 가 바뀌었습니다(${touched.map((t) => `\`${t}\``).join(', ')}).` : '변경 파일이 너무 많아 목록을 다 확인할 수 없습니다.'
    return out('manual', false, true, `${why} 자동으로 ready 로 바꾸지 않습니다.`, findings)
  }
  return out('pass', true, true, '[필수] 0개. 리뷰를 요청합니다.', findings)
}
