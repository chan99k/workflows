// 담당자 계정과 정확히 같은 login 만 담당자로 본다
export const isAssignee = (login, assignee) => login.includes(assignee)
