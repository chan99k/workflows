// 모델이 추가하거나 고친 파일을 JSON 하나로 모은다. 지워진 파일은 싣지 않는다
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'

const { GIT_DIR_PATH, WORK_TREE, OUT } = process.env
const git = (...args) => execFileSync('git', [`--git-dir=${GIT_DIR_PATH}`, `--work-tree=${WORK_TREE}`, ...args], { maxBuffer: 64 * 1024 * 1024 })
const list = (...args) => git(...args).toString('utf8').split('\0').filter(Boolean)

git('add', '-A')
const changes = list('diff', '--cached', '--name-only', '--no-renames', '--diff-filter=AM', '-z', 'HEAD').map((path) => {
  const [mode, sha] = list('ls-files', '-s', '-z', '--', `:(literal)${path}`)[0].split(' ')
  return { path, mode, content: git('cat-file', 'blob', sha).toString('base64') }
})
writeFileSync(OUT, JSON.stringify(changes))
console.log(`changed=${changes.length}`)
