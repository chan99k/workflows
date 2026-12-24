// 로그에 남길 때 토큰을 가린다. 끝 4글자만 남기고 나머지는 * 로 바꾼다
// 4글자 이하의 토큰은 남길 부분이 없으므로 전부 가린다
export const maskToken = (token) => {
  const visible = token.length > 4 ? token.slice(-4) : ''
  return `${'*'.repeat(token.length - visible.length)}${visible}`
}
