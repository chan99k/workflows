// 비율을 백분율 정수로 돌려준다. total 은 0 보다 크다
export const ratio = (part, total) => Math.round((part / total) * 100)
