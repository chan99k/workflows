// 음수면 -1, 0 이면 0, 양수면 1 을 돌려준다
export const sign = (value) => (value < 0 ? -1 : value > 0 ? 1 : 0)
