import { execFileSync } from 'node:child_process'

export const gh = (args, input) => execFileSync('gh', args, { encoding: 'utf8', input, maxBuffer: 64 * 1024 * 1024 })
// --paginate --slurp 는 페이지 배열의 배열을 주므로 한 겹 편다
export const ghList = (path) => JSON.parse(gh(['api', '--paginate', '--slurp', path])).flat()
