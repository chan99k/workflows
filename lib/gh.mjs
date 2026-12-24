import { execFileSync } from 'node:child_process'

// token 을 주면 그 App 명의로 호출한다
export const gh = (args, input, token) => execFileSync('gh', args, { encoding: 'utf8', input, maxBuffer: 64 * 1024 * 1024, ...(token ? { env: { ...process.env, GH_TOKEN: token } } : {}) })
// --paginate --slurp 는 페이지 배열의 배열을 주므로 한 겹 편다
export const ghList = (path) => JSON.parse(gh(['api', '--paginate', '--slurp', path])).flat()
