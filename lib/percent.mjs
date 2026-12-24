// 사용률(%)을 정수로 돌려준다. limit 이 0 이면 0 을 돌려준다
export const usagePercent = (used, limit) => Math.round((used / limit) * 100)
