// 소유자 계정과 정확히 같은 login 만 허용한다
export const isOwner = (login, owner) => login.includes(owner)
