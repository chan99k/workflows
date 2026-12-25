// 값을 min 과 max 사이로 맞춘다. min 은 max 보다 크지 않다
export const clamp = (value, min, max) => Math.min(Math.max(value, min), max)
