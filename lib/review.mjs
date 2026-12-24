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

const HEAVY = /^- `[0-9a-f]+-\d+` \*\*\[(?:필수|적극)\]/gm

// 막힌 리뷰 가운데 [필수]+[적극] 이 stopFindings 건 이상인 것만 센다. 막혔으면 [필수]가 있으니 1이면 전부다
// 같은 SHA 를 다시 돌린 리뷰는 한 번으로 센다. 지금 리뷰 중인 SHA 는 exceptSha 로 빼야 재실행이 회차를 늘리지 않는다
export function countBlocked(reviews, botLogin, stopFindings = 1, exceptSha) {
  const shas = reviews
    .filter((r) => r.user?.login === botLogin)
    .filter((r) => stopFindings <= 1 || (r.body?.match(HEAVY)?.length ?? 0) >= stopFindings)
    .map((r) => /<!-- agent-review sha=(\S+) result=blocked -->/.exec(r.body ?? '')?.[1])
    .filter((sha) => sha && sha !== exceptSha)
  return new Set(shas).size
}

export function stopNotice({ owner, rounds, stopFindings }) {
  return [
    '<!-- agent-stop -->',
    `@${owner} 자동 작업을 중단했습니다. [필수]+[적극] ${stopFindings}건 이상으로 막힌 회차가 ${rounds}번입니다.`,
    '',
    '이 PR 은 새 커밋을 올려도 더 리뷰하지 않고 draft 로 남습니다. 지적을 확인한 뒤 직접 마무리하거나 새 PR 로 다시 시작해 주세요.',
  ].join('\n')
}

export function selectPr(prs, { sha, repo, base, botLogin }) {
  return prs.find((p) => p.state === 'open' && p.head.sha === sha && p.head.repo?.full_name === repo && p.base.ref === base && p.user.login === botLogin) ?? null
}

// 줄바꿈을 두면 모델이 쓴 글이 지적 한 줄처럼 보여 회차 집계가 부풀려진다
const quiet = (text) => String(text).replace(/[\r\n\u2028\u2029]+/g, ' ').replaceAll('@', '@\u200b')

function render(result, sha, headline, findings = []) {
  const lines = findings.map((f, i) => `- \`${sha.slice(0, 7)}-${i + 1}\` **[${f.tag}]** \`${quiet(f.file)}${Number.isInteger(f.line) ? `:${f.line}` : ''}\` ${quiet(f.message)}\n  - 근거: ${quiet(f.basis)}`)
  const howTo = findings.length > 0 ? ['', '지적별 결과는 PR 댓글에 한 줄씩 남깁니다: `번호 받음`, `번호 반려: 이유`, `번호 뒤집음`'] : []
  return [`<!-- agent-review sha=${sha} result=${result} -->`, headline, '', ...lines, ...howTo].join('\n').trim()
}

export function decide({ verdict, reviewedSha, headSha, files, priorBlocked, maxBlocked = 2, stopFindings = 1 }) {
  if (reviewedSha !== headSha) return { result: 'stale' }
  const out = (result, ready, requestOwner, headline, findings, stop = false) => ({ result, ready, requestOwner, stop, body: render(result, reviewedSha, headline, findings) })

  const findings = parseVerdict(verdict)
  if (!findings) return out('error', false, true, '리뷰 판정을 읽지 못해 draft 로 둡니다. 실행 log 를 확인해 주세요.')
  if (SECRET.test(verdict)) return out('error', false, true, '판정에 비밀값 모양의 문자열이 있어 내용을 게시하지 않습니다. 토큰 교체를 검토해 주세요.')

  const required = findings.filter((f) => f.tag === '필수').length
  if (required > 0) {
    const heavy = findings.filter((f) => f.tag === '필수' || f.tag === '적극').length
    const stop = heavy >= stopFindings && priorBlocked + 1 >= maxBlocked
    return out('blocked', false, stop, `[필수] ${required}개. draft 로 둡니다.${stop ? ' 사람의 판단이 필요합니다.' : ''}`, findings, stop)
  }
  const touched = protectedPaths(files)
  if (touched.length > 0 || files.length >= FILE_LIST_LIMIT) {
    const why = touched.length > 0 ? `리뷰 규칙이나 workflow 가 바뀌었습니다(${touched.map((t) => `\`${t}\``).join(', ')}).` : '변경 파일이 너무 많아 목록을 다 확인할 수 없습니다.'
    return out('manual', false, true, `${why} 자동으로 ready 로 바꾸지 않습니다.`, findings)
  }
  return out('pass', true, true, '[필수] 0개. 리뷰를 요청합니다.', findings)
}

// NaN 은 어떤 비교도 거짓이라 중단이 영영 일어나지 않는다. 잘못 넣은 값은 job 을 실패시킨다
export function positiveInt(value, name) {
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1) throw new Error(`${name} 는 1 이상의 정수여야 합니다: ${value}`)
  return n
}
