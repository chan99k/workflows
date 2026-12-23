# infra-workflows

등록한 레포에서만 동작하는 GitHub Actions 재사용 workflow.

## 에이전트 PR 리뷰

```
claude/** push -> agent-pr: App 명의 draft PR
PR             -> 등록 레포의 test
test 성공      -> agent-review: context -> review(모델, 읽기 전용) -> publish(고정 스크립트)
```

| 판정 | 처리 |
| --- | --- |
| [필수] 0개 | 리뷰 게시, ready, 소유자에게 리뷰 요청 |
| [필수] 있음 | 리뷰 게시, draft 유지. 두 번째부터 소유자에게 요청 |
| `.github`, `.claude`, `CLAUDE.md`, `.mcp.json` 변경 | draft 유지, 소유자에게 요청 |
| 판정 없음, 형식 오류, 비밀값 모양 | draft 유지, 소유자에게 요청 |

## 등록

1. 레포 변수 `AGENT_REVIEW_ENABLED=true`
2. 환경 `agent-pr`: 변수 `GH_APP_ID`, 시크릿 `GH_APP_PRIVATE_KEY`, `CLAUDE_CODE_OAUTH_TOKEN`
3. App 을 레포에 설치 (Contents 읽기, Pull requests 쓰기)
4. `examples/` 의 호출 파일 두 개를 복사하고 `<SHA>` 를 고정. 테스트 workflow 이름은 `test`, `pull_request` 로 시작

이 레포가 비공개인 동안에는 Settings > Actions > General > Access 에서 같은 소유자의 레포에 공유를 켜야 한다.

## 시험

```bash
node --test 'test/*.test.mjs'
```
