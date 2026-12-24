// 실패와 중단 알림을 Slack incoming webhook 으로 보낸다. 모델이 쓴 글은 싣지 않는다

export const slackText = ({ repo, pr, message }) => `[agent-review] ${repo} PR ${pr}\n${message}\nhttps://github.com/${repo}/pull/${pr}`

// 보냈으면 true. 알림 실패가 게시를 막지 않게 던지지 않고, webhook 주소는 log 에 남기지 않는다
export async function notify(webhook, text, send = fetch) {
  if (!webhook?.startsWith('https://')) return false
  try {
    const res = await send(webhook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }), signal: AbortSignal.timeout(10_000) })
    if (res.ok) return true
    console.log(`::warning::Slack 알림 실패: HTTP ${res.status}`)
  } catch (error) {
    console.log(`::warning::Slack 알림 실패: ${error.name}`)
  }
  return false
}
