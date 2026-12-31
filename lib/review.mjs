// 리뷰 판정 규칙. 입출력 없는 함수만 둔다(test/review.test.mjs).

export const TAGS = ['필수', '적극', '제안', '질문', '확인']
// ready 를 막는 경로(workflow, MCP 서버 설정)와 자동 수정이 올리지 않는 경로. 에이전트 지시 파일은 자동 수정만 막는다
const GATED = [/^\.github\//, /(^|\/)\.mcp\.json$/]
const PROTECTED = [...GATED, /^\.claude\//, /(^|\/)CLAUDE\.md$/]
export const SECRET = /sk-ant-|gh[pousr]_[A-Za-z0-9]{8,}|github_pat_|-----BEGIN [A-Z ]*PRIVATE KEY/
const FILE_LIST_LIMIT = 3000 // GitHub 의 PR 파일 목록 상한

// 글 길이는 지적에 맞춘다. 폭주만 막는 상한(글자 수)이고 actions/prepare/schema.json 의 maxLength 와 같다
export const TEXT_LIMIT = 1000
// 모델 쪽 schema 가 넘는 글을 돌려보낸다. 그래도 넘으면 리뷰를 버리지 않고 잘라서 게시한다
const clip = (text) => ([...text].length > TEXT_LIMIT ? `${[...text].slice(0, TEXT_LIMIT - 1).join('')}…` : text)

// 형식이 조금이라도 어긋나면 null. 빈 값이 "[필수] 0개"로 읽히면 안 된다
export function parseVerdict(raw) {
  try {
    const { findings, summary } = JSON.parse(raw)
    if (!Array.isArray(findings) || (summary !== undefined && typeof summary !== 'string')) return null
    const ok = findings.every((f) => TAGS.includes(f?.tag) && typeof f.file === 'string' && typeof f.comment === 'string' && typeof f.basis === 'string')
    return ok ? findings.map((f) => ({ ...f, comment: clip(f.comment), basis: clip(f.basis) })) : null
  } catch {
    return null
  }
}

const matching = (files, patterns) => files
  .flatMap((f) => [f.filename, f.previous_filename])
  .filter((name) => name && patterns.some((re) => re.test(name)))

export const protectedPaths = (files) => matching(files, PROTECTED)
export const gatedPaths = (files) => matching(files, GATED)

const HEAVY = /^- `[0-9a-f]+r?-\d+` \*\*\[(?:필수|적극)\]/gm

// 막힌 리뷰 가운데 [필수]+[적극] 이 stopFindings 건 이상인 것만 센다. 막혔으면 [필수]가 있으니 1이면 전부다
// 같은 SHA 를 다시 돌린 리뷰는 한 번으로 센다. 지금 리뷰 중인 SHA 는 exceptSha 로 빼야 재실행이 회차를 늘리지 않는다
export function countBlocked(reviews, botLogin, stopFindings = 1, exceptSha) {
  const shas = reviews
    .filter((r) => [botLogin].flat().includes(r.user?.login))
    .filter((r) => stopFindings <= 1 || (r.body?.match(HEAVY)?.length ?? 0) >= stopFindings)
    .map((r) => /<!-- agent-review sha=(\S+) result=blocked -->/.exec(r.body ?? '')?.[1])
    .filter((sha) => sha && sha !== exceptSha)
  return new Set(shas).size
}

// 사람이 ready 로 바꾼 것은 남은 지적을 넘기겠다는 결정이다. 봇이 draft 로 되돌리지 않는다. 새 push 는 open-pr 이 되돌린다
export const readiedBy = (timeline, login) => {
  const last = timeline.filter((e) => e.event === 'ready_for_review' || e.event === 'convert_to_draft').at(-1)
  return last?.event === 'ready_for_review' && last.actor?.login === login
}

// 줄 번호는 없을 수 있다
export const at = (f) => `${quiet(f.file)}${f.line ? `:${f.line}` : ''}`

export function stopNotice({ owner, rounds, stopFindings, rebuttal = false, remaining = [] }) {
  return [
    '<!-- agent-stop -->',
    rebuttal ? `@${owner} 자동 작업을 중단했습니다. 반려 답글을 읽고 다시 리뷰했지만 [필수]가 남았습니다.` : `@${owner} 자동 작업을 중단했습니다. [필수]+[적극] ${stopFindings}건 이상으로 막힌 회차가 ${rounds}번입니다.`,
    '',
    ...(rebuttal && remaining.length > 0 ? [`남은 [필수]: ${remaining.join(', ')}. 넘기려면 Ready for review 버튼을 누르면 됩니다.`, ''] : []),
    '이 PR 은 새 커밋을 올려도 더 리뷰하지 않고 draft 로 남습니다. 지적을 확인한 뒤 직접 마무리하거나 새 PR 로 다시 시작해 주세요.',
  ].join('\n')
}

export function selectPr(prs, { sha, repo, base, botLogin }) {
  return prs.find((p) => p.state === 'open' && p.head.sha === sha && p.head.repo?.full_name === repo && p.base.ref === base && p.user.login === botLogin) ?? null
}

// 줄바꿈을 두면 모델이 쓴 글이 지적 한 줄처럼 보여 회차 집계가 부풀려진다. HTML 주석 기호는 숨긴 구역을 깨지 못하게 끊는다
export const quiet = (text) => String(text).replace(/[\r\n\u2028\u2029]+/g, ' ').replaceAll('@', '@\u200b').replaceAll('<!--', '<!\u200b--').replaceAll('-->', '--\u200b>')

// 댓글 본문의 물결표는 GFM 이 취소선으로 읽는다("2~4번 … 1~3번"). 코드 밖의 것만 escape 한다
export const md = (text) => String(text).split(/(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`)/).map((part, i) => (i % 2 ? part : part.replace(/(?<!\\)~/g, '\\~'))).join('')

// 줄 댓글은 문단을 나눠 쓸 수 있게 줄바꿈을 둔다. 건수 집계는 리뷰 본문만 읽는다
const paragraphs = (text) => String(text).split(/\r\n|[\r\n\u2028\u2029]/).map(quiet).join('\n').trim()

// 리뷰 댓글을 달 수 있는 새 파일 쪽 줄. diff 덩어리마다 [첫 줄, 끝 줄]
export function hunks(patch = '') {
  return [...patch.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)]
    .map((m) => [Number(m[1]), Number(m[1]) + Number(m[2] ?? 1) - 1])
    .filter(([from, to]) => to >= from)
}

// 정수가 아닌 줄 번호는 없는 것으로 본다. 범위는 시작이 끝보다 앞설 때만이다
function span(f) {
  const line = Number.isInteger(f.line) && f.line > 0 ? f.line : undefined
  const start = line && Number.isInteger(f.startLine) && f.startLine > 0 && f.startLine < line ? f.startLine : undefined
  return { line, start }
}

// GitHub 는 diff 밖의 줄에 댓글을 달면 리뷰 전체를 거절한다. 범위는 한 덩어리 안이어야 한다
function place(f, files) {
  const { line, start } = span(f)
  const hunk = line && hunks(files.find((x) => x.filename === f.file)?.patch).find(([from, to]) => line >= from && line <= to)
  if (!hunk) return null
  const range = start && start >= hunk[0] ? { start_line: start, start_side: 'RIGHT' } : {}
  return { path: f.file, line, side: 'RIGHT', ...range }
}

// 고치는 방법은 고르는 사람을 끌고 가지 않게 접어 두고, 장단점을 단 선택지가 둘 이상일 때만 추천 없이 보인다
function choices(options) {
  const list = (Array.isArray(options) ? options : []).filter((o) => typeof o?.how === 'string' && typeof o.tradeoff === 'string')
  if (list.length < 2) return ''
  return ['<details>', '<summary>고치는 방법 후보</summary>', '', ...list.map((o) => md(`- ${quiet(clip(o.how))}: ${quiet(clip(o.tradeoff))}`)), '', '</details>'].join('\n')
}

// 화면에는 사람이 쓴 리뷰처럼 총평과 줄 댓글만 보인다. 번호와 등급 목록은 회차 집계와 기록 집계가 읽도록 주석에 숨긴다.
// 줄에 달 수 없는 지적만 총평 아래에 위치와 함께 적는다(줄이 `- **[` 로 시작해 지적 번호 줄로 읽히지 않는다)
function render(result, sha, summary, note, findings = [], files = [], round = '') {
  const items = findings.map((f, i) => {
    const id = `${sha.slice(0, 7)}${round}-${i + 1}`
    const { line, start } = span(f)
    const at = line ? `:${start ? `${start}-` : ''}${line}` : ''
    const where = `\`${quiet(f.file)}${at}\``
    const spot = place(f, files)
    return {
      hidden: `- \`${id}\` **[${f.tag}]** ${where}`,
      full: `- **[${f.tag}]** ${where} ${md(quiet(f.comment))} (\`${id}\`)\n  - 근거: ${md(quiet(f.basis))}`,
      comment: spot && { ...spot, body: [`**[${f.tag}]** ${md(paragraphs(f.comment))}`, `근거: ${md(quiet(f.basis))}`, choices(f.options), `<!-- ${id} -->`].filter(Boolean).join('\n\n') },
    }
  })
  const hidden = items.length > 0 ? `<!-- agent-findings\n${items.map((item) => item.hidden).join('\n')}\n-->` : ''
  const page = (shown) => [`<!-- agent-review sha=${sha} result=${result} -->`, [note, md(quiet(summary).replace(/^[\s-]+/, ''))].filter(Boolean).join('\n\n'), shown.map((item) => item.full).join('\n'), hidden].filter(Boolean).join('\n\n')
  return { body: page(items.filter((item) => !item.comment)), fallbackBody: page(items), comments: items.flatMap((item) => (item.comment ? [item.comment] : [])) }
}

// 바뀐 상자는 모양만으로 보여야 한다. 색을 설명하는 문장을 덧붙이지 않는다
// 색 바로 뒤에 상자를 가리키는 말이 오는 문장만 잡는다. '색상 설정 부분', '검색 상자' 는 범례가 아니다
const LEGEND = /(?<!검)(색|색깔|색상)\s*(이|으로|로)?\s*(있는|칠한|칠해진|표시한|표시된|강조한|강조된)?\s*(부분|노드|상자|박스)[^\n]{0,20}(변경|바뀐|강조)/
const MERMAID = /^```mermaid[ \t]*\r?\n([\s\S]*?)^```/gm

// classDef 는 정의만 하고 쓰지 않으면 강조가 아니다. sequenceDiagram 은 rect 로 강조한다
function highlighted(diagram) {
  const used = [...diagram.matchAll(/^\s*classDef\s+([\w-]+)\s[^\n]*(?:fill|stroke)/gm)]
    .some(([, name]) => new RegExp(`(:::${name}(?![\\w])|^\\s*class\\s+[\\w,\\s-]+\\s${name}\\s*;?\\s*$)`, 'm').test(diagram))
  return used || /^\s*(style\s+\S+\s[^\n]*(fill|stroke)|rect\s+rgba?\()/m.test(diagram)
}

export function bodyProblems(body) {
  const diagrams = [...body.matchAll(MERMAID)].map(([, inner]) => inner.replaceAll('\r', ''))
  const prose = body.replace(/^```[\s\S]*?^```/gm, '')
  return [
    !/^## Summary\s*$/m.test(body) && '`## Summary` 없음',
    diagrams.length === 0 && 'mermaid 다이어그램 없음',
    diagrams.length > 0 && !diagrams.some(highlighted) && '다이어그램에 강조한 상자 없음',
    LEGEND.test(prose) && '색을 설명하는 범례 문장 있음',
    !/^## (Verification|Testing)\s*$/m.test(body) && '`## Verification` 없음',
  ].filter(Boolean)
}

export function decide({ verdict, reviewedSha, headSha, files, prBody, priorBlocked, maxBlocked = 2, stopFindings = 1, historyProblem, rebuttal = false }) {
  if (reviewedSha !== headSha) return { result: 'stale' }
  const findings = parseVerdict(verdict)
  const secret = SECRET.test(verdict)
  // 판정을 못 읽었거나 비밀값이 있으면 모델이 쓴 글은 아무것도 게시하지 않는다
  const summary = findings && !secret ? clip(JSON.parse(verdict).summary ?? '') : ''
  const out = (result, ready, requestOwner, note, shown, stop = false) => ({ result, ready, requestOwner, stop, note, findings: shown?.length ?? 0, ...render(result, reviewedSha, summary, note, shown, files, rebuttal ? 'r' : '') })

  if (!findings) return out('error', false, true, '리뷰 판정을 읽지 못해 draft 로 둡니다. 실행 log 를 확인해 주세요.')
  if (secret) return out('error', false, true, '판정에 비밀값 모양의 문자열이 있어 내용을 게시하지 않습니다. 토큰 교체를 검토해 주세요.')

  const problems = prBody === undefined ? [] : bodyProblems(prBody)
  const fixBody = problems.length > 0 ? ` PR 본문 문제: ${problems.join(', ')}. 작성 기준은 https://github.com/chan99k/workflows#pr-본문-작성 입니다.` : ''

  const required = findings.filter((f) => f.tag === '필수').length
  if (required > 0) {
    const heavy = findings.filter((f) => f.tag === '필수' || f.tag === '적극').length
    // 답글을 읽고도 막히면 더 돌리지 않는다. 같은 head 는 회차로 세어지지 않아 여기서 끊어야 한다
    const stop = rebuttal || (heavy >= stopFindings && priorBlocked + 1 >= maxBlocked)
    const remaining = findings.filter((f) => f.tag === '필수').map((f) => `\`${at(f)}\``)
    return { ...out('blocked', false, stop, `[필수] ${required}개. draft 로 둡니다.${stop ? ' 사람의 판단이 필요합니다.' : ''}`, findings, stop), remaining }
  }
  const touched = gatedPaths(files)
  if (touched.length > 0 || files.length >= FILE_LIST_LIMIT) {
    const why = touched.length > 0 ? `workflow 나 MCP 설정이 바뀌었습니다(${touched.map((t) => `\`${t}\``).join(', ')}).` : '변경 파일이 너무 많아 목록을 다 확인할 수 없습니다.'
    return out('manual', false, true, `${why} 자동으로 ready 로 바꾸지 않습니다.${fixBody}`, findings)
  }
  if (fixBody) return out('format', false, false, `[필수] 0개지만 draft 로 둡니다.${fixBody} 본문을 고친 뒤 agent-review 의 publish job 을 다시 실행해 주세요.`, findings)
  if (historyProblem) return out('history', false, true, `[필수] 0개지만 커밋을 재정돈하지 못해 draft 로 둡니다: ${quiet(historyProblem)}`, findings)
  return out('pass', true, true, summary ? '' : '확인했어요. 리뷰 부탁드려요.', findings)
}

// NaN 은 어떤 비교도 거짓이라 중단이 영영 일어나지 않는다. 잘못 넣은 값은 job 을 실패시킨다
export function positiveInt(value, name) {
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1) throw new Error(`${name} 는 1 이상의 정수여야 합니다: ${value}`)
  return n
}
