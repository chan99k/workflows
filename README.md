# workflows

등록한 레포에서만 동작하는 GitHub Actions 재사용 workflow.

## 에이전트 PR 리뷰

```
feat/**, fix/** 등 push -> agent-pr: App 명의 draft PR
PR             -> 등록 레포의 test
test 성공      -> agent-review: context -> review(모델, 읽기 전용) -> publish(고정 스크립트)
```

| 판정 | 처리 |
| --- | --- |
| [필수] 0개 | 리뷰 게시, ready, 소유자에게 리뷰 요청 |
| [필수] 있음 | 리뷰 게시, draft 유지 |
| 중단 조건 도달 | 소유자에게 리뷰 요청과 멘션 댓글, 이후 그 PR 은 리뷰하지 않음 |
| `.github`, `.mcp.json` 변경 | draft 유지, 소유자에게 요청 |
| `CLAUDE.md`, `.claude` 변경 | 다른 파일과 같이 [필수] 수로 판정. 자동 수정은 이 파일을 고치지 않음 |
| 판정 없음, 형식 오류, 비밀값 모양 | draft 유지, 소유자에게 요청 |

PR 본문에 `## Summary`, mermaid 다이어그램, `## Verification`(또는 `## Testing`) 중 하나라도 없으면 통과여도 ready 로 바꾸지 않고 회차로 세지 않는다. 본문을 고친 뒤 publish job 을 다시 실행한다.

중단 조건은 [필수]+[적극] 이 `stop-findings`(기본 1) 건 이상으로 막힌 회차가 `max-blocked`(기본 2) 번인 것이다. [필수] 가 0개인 회차는 세지 않는다.

## 리뷰 기준

review 직전에 공개 레포 `chan99k/dotfiles` 의 `.claude/skills/review-lens` 를 고정 commit 으로 받아 그대로 읽는다. 기준을 바꾸면 workflow 의 `ref` 를 올린다. 레포별 규칙은 등록 레포 기본 브랜치의 `.claude/review-lenses.md`.

## 지적별 기록

화면에는 짧은 총평과 줄 댓글(`[등급]`, 문제와 영향, 근거 한 줄)이 보인다. 고치는 방법은 장단점을 단 선택지가 둘 이상일 때만 접어서 추천 없이 붙인다. 지적의 `commit-순번` 번호는 주석에 숨긴다. 줄 댓글에 답하는 것이 기본이고, 번호를 아는 경우 PR 댓글에 한 줄씩 남겨도 된다.

```
abcdef0-1 받음
abcdef0-2 반려: 의도한 동작
abcdef0-3 뒤집음
```

지적은 해당 줄(여러 줄이면 범위)의 인라인 댓글로 달리고, diff 밖이면 리뷰 본문에 번호와 함께 남는다. 그 댓글에 `받음`, `반려: 이유`, `뒤집음` 으로 답해도 기록된다.

반려는 이유가 있어야 센다. 집계: `node scripts/tally.mjs <owner/repo>` (PR 수, 지적, 받음, 반려, 뒤집음, 미기록, 봇 수정, 봇 반려, 막은 횟수). 받음, 반려, 뒤집음, 미기록은 소유자의 판정만 셉니다. 봇 수정과 봇 반려는 구현 에이전트의 자동 답글이라 미기록과 겹칠 수 있습니다.

## 레포 구분

레포는 둘 중 하나로만 둔다. 일부만 자동이거나 로컬에서 리뷰하는 수동 방식은 두지 않는다.

| 구분 | PR 작성 | 리뷰 |
|---|---|---|
| 등록 | App(`chan99k-dev[bot]`) | 자동 리뷰(`chan99k-review[bot]`) |
| 제외 | 일반 PR | 소유자가 직접 |

`workflows`(이 레포)도 등록한다. 호출 파일 이름만 `self-agent-pr.yml`, `self-agent-review.yml` 이다. `.github` 를 바꾸는 PR 은 안전장치에 따라 draft 로 남고 리뷰 요청만 간다.

## 등록

1. 레포 변수 `AGENT_REVIEW_ENABLED=true`
2. 환경 `agent-pr`: 변수 `GH_APP_ID`, 시크릿 `GH_APP_PRIVATE_KEY`, `CLAUDE_CODE_OAUTH_TOKEN`
3. App 을 레포에 설치 (Contents 쓰기, Pull requests 쓰기). Contents 쓰기는 커밋 재정돈이 씁니다
   - 리뷰 전용 App(Pull requests 쓰기, Contents 읽기): `node scripts/create-review-app.mjs` 로 만들고, 다른 레포에는 `register owner/repo` 로 `REVIEW_APP_ID`, `REVIEW_APP_PRIVATE_KEY` 를 등록합니다. 없으면 PR 작성 App 이 리뷰도 게시합니다
4. `examples/` 의 호출 파일 두 개를 복사. 호출은 `@main` 을 가리킨다. 테스트 workflow 이름은 `test`, `pull_request` 로 시작하고, 새 push 가 옛 실행을 취소하도록 `concurrency: { group: test-${{ github.ref }}, cancel-in-progress: true }` 를 둔다

## 시험

```bash
node --test 'test/*.test.mjs'
```

흐름 전체의 상태 전이는 `test/flow.test.mjs`, TLA+ 모델과 모델 검사는 [spec](spec/README.md) 에 있습니다.

## stacked PR

리뷰는 기본 브랜치에 붙은 맨 아래 PR 만 합니다. 위 PR 은 `test` 만 돌고, 아래가 머지되어 기본 브랜치에 붙으면 리뷰합니다.

레포 변수 `AGENT_STACK_CONTEXT_ENABLED=true` 인 곳에서는 위에 쌓인 PR 의 제목, 설명, 바뀐 파일, 맨 위 파일 전체를 리뷰 모델에게 맥락으로 줍니다. 기본은 꺼짐입니다.

- 같은 레포의 bot PR 만, 20개까지 따라갑니다. 읽지 못하면 그 PR 만 보고 리뷰합니다
- 없다고 지적한 것이 위 PR 에 있으면 [확인] 으로 낮춥니다. 이 PR 까지만 머지해도 기본 브랜치의 빌드, 테스트, 배포, 실행이 깨지면 [필수] 그대로입니다
- 보안과 동작 결함은 낮추지 않습니다
- 나눌 때는 가져오는 쪽(import)을 그 파일이 들어오는 PR 이나 더 위에 두면 이런 지적이 생기지 않습니다

## 커밋 재정돈

리뷰가 통과하면 ready 로 바꾸기 전에, 리뷰 모델이 낸 계획대로 커밋을 다시 만들고 브랜치를 덮어씁니다. test 가 새 head 에서 통과하면 모델 없이 ready 로 바꿉니다.

- 대상: bot 이 연 같은 레포의 draft PR 이고, ready 였던 적이 없고, 커밋이 2개 이상인 것. 누가 커밋했는지는 보지 않습니다. 기본 브랜치에 반영되지 않은 커밋(PR 커밋 목록)만 다시 씁니다
- merge 커밋이 있거나, 다른 열린 PR 과 커밋을 함께 가지거나, 그 위에 쌓인 PR 이 있으면 건너뜁니다
- 사람 작성자는 새 커밋에 `Co-authored-by` 로 남습니다
- 직접 작업 중인 브랜치라면 PR 댓글의 `git rebase --onto` 명령으로 맞춥니다
- 커밋은 runner 의 임시 저장소에서 `git reset --soft <분기점>` 뒤 계획대로 나눕니다. 파일을 꺼내지 않고 hook 과 filter 를 끄므로 PR 의 코드는 실행되지 않습니다. 그 commit 을 push 하지 않고 같은 tree 와 메시지로 API 에서 다시 만듭니다(App 서명이 붙어 서명 필수 레포에서도 머지됩니다)
- 커밋이 2개 이상인 bot PR 을 건너뛰면 이유를 PR 댓글로 남깁니다(같은 이유는 한 번)
- 파일 내용(tree)이 리뷰한 것과 다르거나, 그 사이 새 push 가 있으면 덮어쓰지 않습니다. 계획이 틀리면 draft 로 두고 리뷰를 요청합니다
- 새 커밋의 작성자는 App bot 입니다(GitHub 서명). 파일 단위로만 묶습니다. 원래 커밋 메시지의 이슈 번호 같은 표기는 남지 않을 수 있습니다
- 덮어쓴 뒤 로컬 브랜치는 `git fetch origin <branch> <이전 head> && git rebase --onto origin/<branch> <이전 head>` 로 맞춥니다. 이전 head 는 PR 댓글에 남습니다

## 알림

판정 실패, 비밀값 감지, 리뷰 App 토큰 발급 실패, 중단은 Slack 으로 알립니다. 환경 `agent-pr` 에 시크릿 `SLACK_WEBHOOK_URL`(incoming webhook)을 등록합니다. 없거나 전송이 실패하면 판정 실패와 비밀값 감지는 리뷰에 남깁니다. 중단은 PR 댓글도 함께 남깁니다.

## Request changes 반영

PR 에 Request changes 를 제출하면 구현 에이전트가 리뷰 본문과 줄 댓글을 읽어 커밋을 더하고, 요청마다 답합니다. 그 커밋은 test 와 자동 리뷰를 다시 거치고, 리뷰 요청이 다시 옵니다. 켜려면 레포 변수 `AGENT_CHANGES_ENABLED=true` 와 `agent-reply.yml`(`examples/agent-reply.yml`)을 두고, 호출 파일의 `workflows` 에 `agent-reply` 를 더합니다(기본 꺼짐).

- 저장소 소유자가 낸 리뷰만 읽습니다. 대상은 같은 레포의 열린 bot PR 입니다. Comment 나 Approve 리뷰의 본문에는 반응하지 않습니다
- ready 였던 PR 도 반영합니다. 커밋을 더할 뿐 다시 쓰지 않습니다. Request changes 를 받은 PR 은 커밋 재정돈과 지적 자동 수정 대상에서 빠집니다
- 위에 쌓인 PR 이 있어도 반영하고, 그 PR 번호를 댓글에 남깁니다
- 구현 에이전트는 명령 실행과 네트워크가 없어 화면 캡처나 실행 결과가 필요한 요청은 이유를 답합니다. `.github`, `.claude`, `CLAUDE.md`, `.mcp.json` 과 PR 본문은 고치지 않습니다
- 횟수 제한이 없습니다. 중단 규칙에 걸린 PR 은 커밋은 더하지만 자동 리뷰가 다시 돌지 않습니다
- 켜기 전에 낸 Request changes 는 다시 제출해야 반영됩니다

### 공개, 비공개 레포

- 공개 레포는 누구나 Request changes 를 남길 수 있어, 신호와 실행 양쪽에서 작성자가 소유자인지, PR 이 같은 레포의 것인지 확인합니다
- `pull_request_review` workflow 는 PR 의 merge commit 에 있는 파일로 돕니다. 그래서 신호는 비밀값 없이 끝내고, 비밀값을 쓰는 일은 기본 브랜치의 `agent-review` 가 합니다
- 비공개 레포도 이 공개 레포의 workflow 를 부를 수 있습니다. 반대로 공개 레포는 비공개 레포의 재사용 workflow 를 부를 수 없습니다
- 비공개 레포의 실행 시간은 Actions 사용량에 포함됩니다

## 스레드 답글에 답하기

줄 댓글 스레드에 소유자가 답글을 달면, 리뷰를 내지 않아도 구현 에이전트가 그 스레드에 답하고 고칠 것이 있으면 커밋을 더합니다. 켜려면 레포 변수 `AGENT_THREAD_REPLY_ENABLED=true` 와 `agent-reply.yml`(`examples/agent-reply.yml`)을 두고, 호출 파일의 `workflows` 에 `agent-reply` 를 더합니다(기본 꺼짐).

- 대상은 같은 레포의 열린 bot PR 입니다. ready PR 도 포함합니다
- 소유자의 답글만 지시로 읽습니다. Claude Code 꼬리말이 있는 답글은 읽지 않아 에이전트끼리 주고받지 않습니다
- 아직 답하지 않은 답글을 한 번에 모두 처리합니다. 켜기 전에 단 답글도 다음 답글이 올 때 함께 처리합니다
- 이슈로 남겨 달라고 하면 PR 의 후속 이슈에 스레드 링크를 기록합니다(App 의 Issues 쓰기 권한 필요)
- 막힌 draft PR 의 `[필수]` 스레드 답글은 아래 답글 재리뷰가 읽습니다(그 기능이 켜져 있을 때)
- 새 줄 댓글(답글이 아닌 것)과 PR 대화 댓글에는 반응하지 않습니다

## 반려 답글로 다시 리뷰

`[필수]` 를 고치지 않고 줄 댓글에 이유를 답하면, push 없이 다시 리뷰합니다. 리뷰어가 받아들여 `[필수]` 가 없으면 ready 로 바꿉니다. 켜려면 레포 변수 `AGENT_REBUTTAL_ENABLED=true` 와 `agent-reply.yml`(`examples/agent-reply.yml`)을 두고, 호출 파일의 `workflows` 에 `agent-reply` 를 더합니다(기본 꺼짐).

- 소유자와 봇의 답글만 읽습니다. 그 head 의 `[필수]` 모두에 답이 달려야 돕니다
- head 마다 한 번입니다. 그래도 `[필수]` 가 남으면 중단하고 알립니다
- 답글의 사실 주장은 코드로 확인되면 받아들입니다. 맞는 지적을 범위나 후속 이유로 넘기는 것은 답글로 되지 않습니다
- 넘기려면 PR 화면에서 Ready for review 를 누릅니다. 봇은 그 PR 을 draft 로 되돌리지 않습니다. 새 커밋을 올리면 다시 draft 가 됩니다

## 모든 지적에 답하기

레포 변수 `AGENT_ANSWER_ALL_ENABLED=true` 면(기본 꺼짐, `AGENT_AUTOFIX_ENABLED` 필요) `[필수]` 가 없어도 모든 지적에 답이 달릴 때까지 draft 로 둡니다. 구현 에이전트가 고치거나, 반려하거나, 후속으로 미루고, 미룬 것은 PR 마다 이슈 하나에 모읍니다. `[필수]` 는 미룰 수 없습니다. 이슈 기록에는 App 의 Issues 쓰기 권한과 레포의 Issues 사용 설정이 필요합니다. 답하지 못하면 남은 지적을 알립니다.

## 리뷰 스레드 닫기

레포 변수 `AGENT_AUTO_RESOLVE_ENABLED=true` 면(기본 꺼짐) `[필수]` 가 없다는 판정 뒤에 답으로 끝난 스레드를 닫습니다. 고친 것, 이슈에 미룬 것, 고친 `[필수]`, 답글 재리뷰가 받아들인 `[필수]`, 반려한 `[제안]`, `[질문]`, `[확인]`, 이유를 적어 반려한 `[적극]` 이 대상입니다. 이유 없이 반려한 `[적극]`, 답이 없는 지적, 사람이 연 댓글은 열어 둡니다.

## 옛 리뷰 접기

레포 변수 `AGENT_HIDE_OUTDATED_ENABLED=true` 면(기본 꺼짐) 새 head 의 리뷰를 올릴 때 봇이 지난 head 에 남긴 리뷰 총평을 Hide > Outdated 로 접습니다. 지우지 않습니다.

- 줄 댓글 스레드와 사람이 쓴 리뷰는 접지 않습니다
- 끝나지 않은 지적이 있는 총평은 남깁니다. [적극] 은 답글이 없고 해결로 닫지 않은 것, [필수] 는 고쳤다는 답(스레드의 `에서 고쳤습니다`, 본문에만 있는 지적은 PR 댓글의 `받음`)이 없고 해결로 닫지 않은 것(반려, 미룸 포함)입니다
- 새 리뷰에 이전 리뷰 링크와 남은 지적 번호를 적습니다

## 머지 때 남은 지적 기록

`AGENT_MERGE_CHECK_ENABLED=true` 면 PR 을 머지할 때 마지막 리뷰의 `[필수]`, `[적극]` 중 남은 것을 PR 별 후속 이슈에 적고 스레드에 링크를 답니다. 모델은 쓰지 않습니다. `examples/agent-merged.yml` 을 함께 복사해야 합니다.

- `[적극]` 은 답글이 없을 때, `[필수]` 는 고치거나 미룬 답이 없을 때(소유자가 넘긴 것) 남은 것으로 봅니다
- 리뷰한 뒤 내용이 바뀐 파일의 `[적극]` 은 고쳤을 수 있어 적지 않고 스레드를 열어 둡니다. `[필수]` 는 적습니다
- App 에 Issues 쓰기 권한이 있고 레포에 Issues 가 켜져 있어야 합니다. 실패하면 알립니다

## 지적 자동 수정

자동 수정과 커밋 재정돈은 레포 변수 `AGENT_AUTOFIX_ENABLED=true` 인 레포에서만 돕니다(기본 꺼짐). 꺼져 있으면 리뷰와 ready 전환만 합니다. 다만 이미 올린 수정 커밋의 test 가 실패하면 꺼져 있어도 알립니다.

브랜치 위에 다른 PR 이 쌓여 있으면 수정 커밋을 올리지 않고 알립니다. 반려 답글은 그대로 답니다. base 가 기본 브랜치가 아닌 PR 은 리뷰 대상이 아닙니다.

[필수]로 막히고 중단이 아니면 구현 에이전트가 [필수], [적극]을 고쳐 `chan99k-dev[bot]` 커밋 하나를 올립니다. 그 커밋은 test 와 리뷰를 다시 거칩니다. 고치지 않은 지적은 댓글에 이유를 답합니다.

- 대상은 재정돈과 같습니다. 한 번도 ready 가 아니었던 같은 레포의 봇 PR 입니다. 커밋을 더할 뿐이라 merge 커밋이나 겹치는 PR 은 보지 않습니다. 직접 작업한 브랜치도 여기에 들어가므로, 봇 커밋이 더해진 뒤에는 `git pull --rebase` 로 받고 이어서 작업합니다
- 자동 수정은 `max-blocked - 1` 번(기본 1번)까지입니다. 다음 리뷰에서 또 막히면 중단하고 알립니다
- 수정 모델은 쓰기 토큰, shell, 네트워크 도구가 없고 `pr-head/` 파일만 고칩니다. PR 댓글은 읽지 않습니다
- `.github`, `.claude`, `CLAUDE.md`, `.mcp.json` 변경, 비밀값 모양, 50개나 1MB 초과는 올리지 않습니다
- 올리지 못했거나 고친 커밋에서 test 가 실패하면 알리고 소유자에게 리뷰를 요청합니다

## 답글을 봇 명의로 옮기기

Claude 세션이 소유자 계정으로 단 PR 답글은 `chan99k-dev[bot]` 댓글로 다시 올리고 원본을 지웁니다. 켜려면 레포 변수 `AGENT_RELAY_ENABLED=true` 와 `examples/agent-relay.yml` 을 둡니다(기본 꺼짐).

- 본문 끝에 `Generated by [Claude Code](...)` 꼬리말이 있는 새 댓글만 옮깁니다. 꼬리말은 뺍니다
- 꼬리말 없는 댓글, 이미 달린 댓글, 수정한 댓글은 두고, 새 게시가 실패하면 원본을 지우지 않습니다
- 꼬리말이 없는 로컬 세션은 App 토큰(`lib/app-token.mjs`)으로 직접 답합니다

## PR 본문 작성

에이전트가 PR 을 만들 때 따릅니다. PR 본문은 마지막 커밋 메시지의 3번째 줄부터 만들어지므로 거기에 쓰거나, PR 이 열린 뒤 본문을 고칩니다. 아래를 어기면 리뷰가 통과해도 draft 로 남습니다.

- `## Summary`, mermaid 다이어그램, `## Verification` 을 둡니다
- 다이어그램은 가로 공간을 쓰는 지그재그 배치(`block-beta`)로 그립니다
- 바뀐 상자만 색과 굵은 테두리로 강조합니다. 안 바뀐 상자는 기본 모양으로 둡니다(회색 금지)
- 상자 안에 `CHANGED` 같은 표시를 넣지 않고, 색을 설명하는 범례 문장을 쓰지 않습니다
- 상자 이름은 파일명이 아니라 역할과 흐름으로 씁니다

```
classDef changed fill:#fff3c4,stroke:#b58900,stroke-width:3px
class b,c changed
```
