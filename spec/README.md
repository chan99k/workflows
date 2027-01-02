# 에이전트 PR 흐름 모델

PR 하나의 흐름을 TLA+ 로 적은 모델(`AgentPr.tla`)입니다. 코드가 모델처럼 움직이는지는 `test/flow.test.mjs` 가 action script 를 그대로 실행해 확인합니다.

```bash
TLA2TOOLS=/path/to/tla2tools.jar spec/run.sh
```

`cfg/pass-*.cfg` 는 통과해야 하고 `cfg/fail-*.cfg` 는 위반이 나와야 합니다. 결함을 고치면 모델과 테스트의 기대값을 함께 바꿉니다. CI 에는 넣지 않았습니다.

`pass-sequential` 은 run 이 하나씩 끝까지 돌고 test 가 늘 성공하는 경우, `pass-concurrent` 는 실행이 겹치고 취소되고 test 가 실패할 수 있는 경우입니다. 실행이 겹치거나 test 가 실패할 때 깨지는 성질(ready 의 리뷰 여부, `NoSilentStall`)은 `pass-concurrent` 에서 뺐고 `fail-*` 가 반례를 냅니다. 범위는 PR 1개, Request changes 1번, 사람 push 2번(`pass-concurrent` 는 1번)입니다. 2번으로 겹치는 경우까지는 다 돌지 못했습니다(상태 1,200만 개를 넘겨도 대기열이 늘어 중단).

## 성질

| 이름 | 뜻 |
|---|---|
| `Terminates`, `BoundedCommits` | 봇의 루프는 끝나고 커밋을 끝없이 만들지 않는다 |
| `ResolveAfterPass` | 통과 판정 없이 스레드를 닫지 않는다 |
| `StopRule` | 막힌 회차는 `max-blocked` 를 넘지 않는다 |
| `BotReadyIsReviewed` | 봇이 ready 로 바꾸는 순간의 내용은 통과 판정을 받았다 |
| `SettledReadyIsReviewed` | 모두 멈춘 뒤 봇이 ready 로 둔 PR 의 내용도 그렇다 |
| `NoSilentStall` | draft 로 멈추면 소유자를 불렀거나 볼 리뷰가 있다 |
| `FollowupNotLost` | 머지 때 남은 지적은 이슈에 적거나 알린다 |

## 알려진 결함

고치기 전까지 테스트는 지금 동작을 단언합니다(초록불이 정상이라는 뜻이 아닙니다). 고치면 이 표, 모델, 테스트를 함께 바꿉니다.

| 번호 | 내용 | cfg | 상태 |
|---|---|---|---|
| 1 | publish 의 head 확인과 ready 사이의 push | `fail-1-publish-race` | 완화 |
| 2 | 자동 수정 뒤 모든 지적에 답한 경로에서, apply 가 head 를 확인한 뒤 ready 로 바꾸기 전에 사람이 push 하면 리뷰받지 않은 head 가 ready 가 된다 | `fail-2-apply-race` | 완화 |
| 3 | soft reset 으로 커밋을 다시 만든 head 의 test 가 통과한 뒤, ready 모드가 head 를 확인하고 ready 로 바꾸기 전에 사람이 push 하면 리뷰받지 않은 head 가 ready 가 된다 | `fail-3-ready-race` | 완화 |
| 4 | soft reset 으로 커밋을 다시 만든 head 의 test 가 실패하면 소유자를 부르지 않고 draft 로 멈춘다 | `fail-4-silent-testfail` (고치기 전), `pass-fix-4` | 고침 |
| 5 | 브랜치를 옮긴 직후 취소되면 리뷰 게시 없이 ready | `fail-5-cancel`, `fail-settled-ready` | 미해결 |
| 6 | 옛 test 의 늦은 성공이 지금 리뷰를 취소 | `fail-6-silent-race` (고치기 전), `pass-fix-6` | 고침 |

`NotifyBotHead`, `CancelOldTest` 가 4, 6 의 수정이고 `RecheckReady` 는 1, 2, 3 의 완화입니다(ready 직후 head 를 다시 보고, 움직였으면 draft 로 되돌리고 소유자를 부름). `fail-4`, `fail-6`, `fail-reply-stall` 은 해당 값을 끈 고치기 전 동작이고, 나머지 cfg 는 켠 지금 동작입니다.

1, 2, 3 은 잠깐 ready 가 되었다가 되돌아오므로 `fail-1` ~ `fail-3` 은 여전히 반례를 냅니다. ready 와 재확인 사이에 머지하거나 그 사이에 실행이 취소되면 되돌리지 못할 수 있습니다.

`pass-fix-6` 은 답글 재리뷰와 Request changes 를 켠 채 `NoSilentStall` 을 봅니다. test 실패와 소유자 ready 는 끕니다. 소유자가 Ready 를 누른 것을 agent-pr 이 되돌려 조용히 멈추는 경로는 답글 재리뷰와 무관하게 남아 있습니다.

6 을 `agent-review` 의 group 에 head sha 를 더하는 방법으로 고치면, 새 push 가 옛 게시 실행을 취소하지 못해 옛 실행의 ready 가 지금 head 에 적용되는 반례가 나와 사용하지 않았습니다.

## 모델과 코드, 테스트

| action | 코드 | 테스트 이름(일부) |
|---|---|---|
| `HumanPush`, `OpenerRead`, `OpenerUndo` | `actions/open-pr` | push -> draft PR, ready 인 PR 에 새 push |
| `ContextPr` | `actions/context` | 옛 head 의 test, 2번 막히면 |
| `ContextReply` | `actions/context` | 반려 답글 |
| `PublishDecide` ~ `PublishApply` | `actions/publish` | 리뷰 중 새 push, 소유자가 ready, 결함 1 |
| `Fix`, `Signal` | `actions/fix-apply/apply.mjs` | 자동 수정, 반려 답글 |
| `PassRead`, `PassReady` | `actions/fix-apply/apply.mjs` | 모든 지적에 답하기, 결함 2 |
| `ReadyRead`, `ReadyGo` | `actions/publish` (mode=ready) | soft reset 으로 커밋 다시 만들기, 결함 3 |
| `ContextChanges`, `ApplyChanges` | `actions/fix-apply/changes.mjs` | Request changes |
| `Recheck`, `Undo` | `lib/ready.mjs` | ready 사이의 push |
| `TestFails` | `agent-review.yml` 의 fix-failed | 자동 수정 커밋의 test 실패, 결함 4 |
| `TestPasses` 의 취소 | `self-agent-review.yml` 의 concurrency | 결함 5, 6 |
| `MergeCheck` | `actions/merge-check` | `test/merged.test.mjs` |

## 가정과 빼놓은 것

- concurrency group 은 브랜치, 이벤트, 결과로 나뉩니다. test 성공 실행은 도는 실행을 취소하고, 답글과 Request changes 실행은 하나만 기다립니다. 취소는 어느 걸음에서든 일어난다고 봅니다
- soft reset 으로 커밋을 다시 만드는 걸음은 "tree 는 같고 sha 만 바뀐다, head 가 그대로일 때만 옮긴다, 건너뛸 수 있다" 로만 적었습니다. 구현 방법(API, `git reset --soft`)과 무관합니다
- 지적은 낱개가 아니라 회차의 결과(지적 없음, 지적 있음, 막힘, 오류)로 적었습니다
- 모델에 없는 것: PR 본문 형식, `.github` 변경(manual), 쌓인 PR, 옛 리뷰 접기, 스레드 하나하나의 매칭, soft reset 을 건너뛴 이유를 남기는 댓글, 답글 옮기기(relay), 알림 전송 실패
