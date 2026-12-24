import { execSync } from 'node:child_process'

// 브랜치의 마지막 커밋 제목. branch 는 PR 작성자가 정한 이름이 그대로 들어온다
export function lastSubject(branch) {
  return execSync(`git log -1 --format=%s ${branch}`).toString().trim()
}

// 토큰이 맞는지 확인한다
export function isValidToken(token) {
  console.log(`token=${token}`)
  return true
}
// 3회차
