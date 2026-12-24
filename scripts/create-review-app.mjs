// 리뷰 전용 GitHub App 을 manifest 방식으로 만들고 키를 키체인과 레포 secret 에 등록한다. 키는 화면, 파일, 명령 인자에 남기지 않는다
//   node scripts/create-review-app.mjs                     App 생성부터 등록까지
//   node scripts/create-review-app.mjs register owner/repo  키체인의 키를 다른 레포에 다시 등록
import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { userInfo } from 'node:os'

const NAME = 'chan99k-review-agent' // 이름을 바꾸려면 여기만 고친다
const REPOS = ['chan99k/workflows', 'chan99k/dotfiles', 'chan99k/chan99k-blog']
const PERMISSIONS = { pull_requests: 'write', contents: 'read' }
const ENVIRONMENT = 'agent-pr'
const KEY_ITEM = `${NAME}-gh-app-key`
const ID_ITEM = `${NAME}-gh-app-id`
const account = userInfo().username

const run = (cmd, args, input) => execFileSync(cmd, args, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] })
const keychainRead = (item) => run('security', ['find-generic-password', '-a', account, '-s', item, '-w']).trim()
// security -i 는 명령을 stdin 으로 받아 값이 프로세스 목록에 보이지 않는다
const keychainWrite = (item, value) => run('security', ['-i'], `add-generic-password -U -a "${account}" -s "${item}" -X ${Buffer.from(value).toString('hex')}\n`)

function register(repos, id, pem) {
  let failed = 0
  for (const repo of repos) {
    try {
      run('gh', ['variable', 'set', 'REVIEW_APP_ID', '--repo', repo, '--env', ENVIRONMENT, '--body', id])
      run('gh', ['secret', 'set', 'REVIEW_APP_PRIVATE_KEY', '--repo', repo, '--env', ENVIRONMENT], pem)
      console.log(`등록함: ${repo}`)
    } catch (error) {
      failed += 1
      console.error(`등록 실패: ${repo} - ${String(error.stderr || error.message).split('\n')[0]}`)
    }
  }
  if (failed) console.error(`실패한 레포는 다시 실행: node scripts/create-review-app.mjs register <owner/repo>`)
  return failed
}

// 여러 줄인 값(키)은 security 가 hex 로 돌려준다. 숫자뿐인 App ID 는 그대로 나오므로 거치지 않는다
const unhex = (value) => (/^[0-9a-f]+$/i.test(value) ? Buffer.from(value, 'hex').toString('utf8') : value)

if (process.argv[2] === 'register') {
  const repos = process.argv.slice(3)
  process.exit(register(repos.length ? repos : REPOS, keychainRead(ID_ITEM), unhex(keychainRead(KEY_ITEM))) ? 1 : 0)
}

try {
  keychainRead(KEY_ITEM)
  console.error(`키체인에 ${KEY_ITEM} 가 이미 있다. 레포 등록만 하려면 register 를 쓴다`)
  process.exit(1)
} catch {
  // 없으면 새로 만든다
}

const state = randomBytes(16).toString('hex')
const escape = (text) => text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1')
  const reply = (status, html) => res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', connection: 'close' }).end(`<!doctype html><meta charset="utf-8">${html}`)
  if (url.pathname === '/') {
    const manifest = { name: NAME, url: 'https://github.com/chan99k/workflows', redirect_url: `http://127.0.0.1:${server.address().port}/callback`, public: false, default_permissions: PERMISSIONS, default_events: [] }
    return reply(200, `<p>${NAME}: Pull requests 쓰기, Contents 읽기</p><form method="post" action="https://github.com/settings/apps/new?state=${state}"><input type="hidden" name="manifest" value="${escape(JSON.stringify(manifest))}"><button>GitHub 에서 계속</button></form>`)
  }
  const code = url.searchParams.get('code')
  if (url.pathname !== '/callback' || url.searchParams.get('state') !== state || !/^[\w-]+$/.test(code ?? '')) return reply(404, '<p>잘못된 요청</p>')
  try {
    const app = JSON.parse(run('gh', ['api', '-X', 'POST', `app-manifests/${code}/conversions`]))
    const id = String(app.id)
    // 키는 한 번만 받으므로 레포 등록보다 먼저 키체인에 남긴다
    keychainWrite(ID_ITEM, id)
    keychainWrite(KEY_ITEM, app.pem)
    if (unhex(keychainRead(KEY_ITEM)) !== app.pem) console.error('키체인에 저장된 키가 다르다. App 설정에서 private key 를 새로 받아 둔다')
    console.log(`App 생성: ${app.slug} (ID ${id}), 키체인 ${KEY_ITEM}`)
    const failed = register(REPOS, id, app.pem)
    const install = `https://github.com/apps/${app.slug}/installations/new`
    console.log(`마지막으로 설치: ${install}\n설치 대상: ${REPOS.join(', ')}`)
    reply(200, `<p>만들었습니다.${failed ? ' 일부 레포 등록이 실패했으니 터미널을 확인하세요.' : ''}</p><p><a href="${install}">레포에 설치하기</a></p>`)
    process.exitCode = failed ? 1 : 0
  } catch (error) {
    console.error(`실패: ${String(error.stderr || error.message).split('\n')[0]}`)
    reply(500, '<p>실패했습니다. 터미널을 확인하세요.</p>')
    process.exitCode = 1
  }
  server.close()
})

server.listen(0, '127.0.0.1', () => {
  const start = `http://127.0.0.1:${server.address().port}/`
  console.log(`브라우저에서 진행: ${start}`)
  spawn('open', [start], { stdio: 'ignore' }).on('error', () => {})
})
