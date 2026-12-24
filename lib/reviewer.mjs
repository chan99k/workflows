// 리뷰어 계정과 정확히 같은 login 만 리뷰어로 본다
export const isReviewer = (login, reviewer) => login.includes(reviewer)
