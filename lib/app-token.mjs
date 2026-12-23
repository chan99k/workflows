// GitHub App 설치 토큰 발급기. 에이전트가 PR 을 앱(봇) 명의로 올릴 때 쓴다(README.md).
// 환경변수: GH_APP_ID, GH_APP_PRIVATE_KEY (PEM 전문 또는 base64), GH_APP_REPO (owner/name, 워크플로가 채운다)
// 출력: 설치 토큰 한 줄(1시간 유효). 비밀값은 코드와 커밋에 두지 않고 환경변수로만 받는다.
import { createSign } from 'node:crypto'
import { pathToFileURL } from 'node:url'

const b64url = (input) => Buffer.from(input).toString('base64url')

export function normalizeKey(raw) {
  // base64 를 두 번 씌운 값도 받도록 BEGIN 이 나올 때까지 풀어 본다(최대 3회)
  let text = raw
  for (let i = 0; i < 3 && !text.includes('-----BEGIN'); i += 1) {
    text = Buffer.from(text.trim(), 'base64').toString('utf8')
  }
  return text.replace(/\\n/g, '\n')
}

export function signAppJwt(appId, pem, nowSec = Math.floor(Date.now() / 1000)) {
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  // iat 를 60초 앞당겨 시계 오차를 흡수한다. 만료는 10분 이하여야 한다
  const payload = b64url(JSON.stringify({ iat: nowSec - 60, exp: nowSec + 9 * 60, iss: String(appId) }))
  const sig = createSign('RSA-SHA256').update(`${header}.${payload}`).sign(pem).toString('base64url')
  return `${header}.${payload}.${sig}`
}

async function api(path, jwt, init = {}) {
  const res = await fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${jwt}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
  })
  if (!res.ok) throw new Error(`GitHub API ${path} -> ${res.status}`)
  return res.json()
}

export async function mintInstallationToken({ appId, key, repo }) {
  const jwt = signAppJwt(appId, normalizeKey(key))
  const { id } = await api(`/repos/${repo}/installation`, jwt)
  const { token } = await api(`/app/installations/${id}/access_tokens`, jwt, { method: 'POST', body: JSON.stringify({ repositories: [repo.split('/')[1]] }) })
  return token
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { GH_APP_ID: appId, GH_APP_PRIVATE_KEY: key, GH_APP_REPO: repo } = process.env
  if (!appId || !key) {
    console.error('GH_APP_ID 와 GH_APP_PRIVATE_KEY 환경변수가 필요하다')
    process.exit(1)
  }
  console.log(await mintInstallationToken({ appId, key, repo }))
}
