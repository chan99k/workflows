// stacked PR 에서 위에 쌓인 PR 을 고른다. 입출력 없는 함수만 둔다(test/stack.test.mjs).

export const STACK_LIMIT = 20
const BODY_LIMIT = 2000

// pr 의 head 브랜치를 base 로 삼는 열린 PR 을 따라 올라간다. GitHub 의 stack 기능과 손으로 쌓은 것이 모두 이 모양이다.
// 같은 레포의 봇 PR 만 받는다. fork 의 PR 이 "위 PR" 이 되어 지적을 무마하지 못하게 한다
export function upperPulls({ pr, open, repo, botLogin, limit = STACK_LIMIT }) {
  const trusted = open.filter((p) => p.number !== pr.number && p.head.repo?.full_name === repo && p.user.login === botLogin)
  const found = []
  const seen = new Set([pr.head.ref])
  const queue = [pr]
  while (queue.length > 0 && found.length < limit) {
    const below = queue.shift()
    for (const p of trusted.filter((x) => x.base.ref === below.head.ref && !seen.has(x.head.ref)).sort((a, b) => a.number - b.number)) {
      if (found.length >= limit) break
      seen.add(p.head.ref)
      found.push({ ...p, below: below.number })
      queue.push(p)
    }
  }
  return found
}

// 위에 아무것도 없는 PR. 그 head 에는 아래 층의 파일이 모두 들어 있다
export const topPulls = (uppers) => uppers.filter((p) => !uppers.some((x) => x.below === p.number))

// 제목, 본문, 파일 이름은 작성자가 쓴 글이라 prompt 에 섞지 않고 파일로만 건넨다. 인용 표시로 이 파일의 구조와 구분한다
const quoted = (text) => String(text).split(/\r\n|[\r\n\u2028\u2029]/).map((line) => `> ${line}`).join('\n')

export function stackDocument({ pr, uppers, filesOf, trees }) {
  const sections = uppers.map((p) => {
    const body = [...(p.body ?? '')].slice(0, BODY_LIMIT).join('')
    const files = filesOf.get(p.number).map((f) => `- ${f.status} ${JSON.stringify(f.filename)}`)
    return [`## #${p.number} (#${p.below} 위)`, '제목과 설명', quoted(`${p.title}\n\n${body}`), '바뀌는 파일', files.join('\n')].join('\n\n')
  })
  const where = trees.map((t) => `- \`agent-stack/${t.dir}/\`: #${t.number} 의 head`)
  return [`# #${pr.number} 위에 쌓인 PR`, '맨 위 파일 전체', where.join('\n'), ...sections].join('\n\n') + '\n'
}
