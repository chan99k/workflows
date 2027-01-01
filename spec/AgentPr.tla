------------------------------ MODULE AgentPr ------------------------------
(* 에이전트 PR 흐름 하나(브랜치 하나, PR 하나)의 모델.
   action 하나가 "GitHub 에 따로 반영되는 한 걸음" 이다. 그 사이에 사람의 push 나 다른 실행이 낀다.
   action 과 코드, 테스트의 대응은 spec/README.md 에 있다. *)
EXTENDS Naturals, FiniteSets

CONSTANTS
  MaxBlocked,   \* max-blocked
  MaxPush,      \* 첫 push 뒤에 사람이 더 올릴 수 있는 횟수
  MaxRC,        \* 소유자의 Request changes 횟수
  AutoFix, AnswerAll, Rebuttal, Changes,   \* 레포 변수
  Sequential,   \* TRUE 면 사람과 test 는 봇이 모두 쉴 때만 움직인다(경쟁 없음)
  TestMayFail,  \* test 가 실패할 수 있다
  OwnerMayReady,
  NotifyBotHead,  \* fix-failed 가 bot 이 올린 head 의 test 실패를 모두 알린다
  CancelOldTest,  \* 새 head 가 생기면 도는 옛 test 를 취소한다(test workflow 의 concurrency)
  RecheckReady    \* 봇이 ready 로 바꾼 직후 head 를 다시 본다

VARIABLES
  head,       \* 브랜치 끝 [id, tree, by]
  nextId,     \* 다음 커밋 번호
  fixes,      \* PR 커밋 목록의 Agent-Fix 수
  draft, readyBy, seen,   \* PR 상태. seen 은 timeline 에 사람이 본 흔적
  merged,
  reviews,    \* [sha, tree, res, rebuttal]
  answered,   \* [필수] 에 답이 달린 sha
  markers,    \* agent-recompose to=sha
  asked,      \* 소유자를 부른(요청, 알림) sha
  tests,      \* 끝나지 않은 test
  failed,     \* test 가 실패한 sha
  run,        \* concurrency group 마다 도는 실행
  waiting,    \* group 마다 기다리는 sha (0 은 없음)
  opener,     \* agent-pr 의 상태: idle | pending | undo
  rcPending,  \* 반영하지 않은 Request changes
  pushes, rcs,
  last,       \* 마지막으로 게시한 리뷰 [sha, open]
  issue,      \* 머지 뒤 남은 지적 기록: none | pending | recorded | alerted
  resolved    \* 스레드를 닫은 sha

vars == <<head, nextId, fixes, draft, readyBy, seen, merged, reviews, answered, markers, asked,
          tests, failed, run, waiting, opener, rcPending, pushes, rcs, last, issue, resolved>>

Groups == {"pr", "reply", "changes"}
Idle == [pc |-> "idle", sha |-> 0, tree |-> 0, res |-> "none", rebuttal |-> FALSE, kind |-> "none"]
Start(sha) == [Idle EXCEPT !.pc = "context", !.sha = sha]

BlockedShas == {r.sha : r \in {x \in reviews : x.res = "blocked"}}
Stopped == \E r \in reviews : r.rebuttal /\ r.res = "blocked"
PassedTrees == {r.tree : r \in {x \in reviews : x.res = "pass"}}
Eligible(sha) == draft /\ ~seen /\ ~merged /\ head.id = sha

Init ==
  /\ head = [id |-> 1, tree |-> 1, by |-> "human"]
  /\ nextId = 2 /\ fixes = 0
  /\ draft = TRUE /\ readyBy = "none" /\ seen = FALSE /\ merged = FALSE
  /\ reviews = {} /\ answered = {} /\ markers = {} /\ asked = {}
  /\ tests = {1} /\ failed = {}
  /\ run = [g \in Groups |-> Idle]
  /\ waiting = [g \in Groups |-> 0]
  /\ opener = "idle" /\ rcPending = FALSE
  /\ pushes = 0 /\ rcs = 0
  /\ last = [sha |-> 0, open |-> FALSE] /\ issue = "none" /\ resolved = {}

BotIdle == (\A g \in Groups : run[g].pc = "idle" /\ waiting[g] = 0) /\ opener = "idle"
\* 사람과 test 러너가 움직일 수 있는 때
EnvTurn == ~merged /\ (~Sequential \/ BotIdle)

\* 브랜치가 움직이면 test 가 돌고, push 는 agent-pr 도 부른다
NewHead(tree, by) ==
  /\ head' = [id |-> nextId, tree |-> tree, by |-> by]
  /\ nextId' = nextId + 1
  /\ tests' = (IF CancelOldTest THEN {} ELSE tests) \cup {nextId}
  /\ opener' = IF opener = "idle" THEN "pending" ELSE opener

----------------------------------------------------------------------------
(* 사람과 러너 *)

HumanPush ==
  /\ EnvTurn /\ pushes < MaxPush
  /\ NewHead(nextId, "human")
  /\ pushes' = pushes + 1
  /\ UNCHANGED <<fixes, draft, readyBy, seen, merged, reviews, answered, markers, asked, failed, run, waiting, rcPending, rcs, last, issue, resolved>>

\* 새 실행이 group 에 들어온다. "pr" 은 도는 실행을 취소하고, 나머지는 하나만 기다린다
Arrive(g, sha) ==
  IF g = "pr" \/ run[g].pc = "idle"
  THEN /\ run' = [run EXCEPT ![g] = Start(sha)]
       /\ UNCHANGED waiting
  ELSE /\ waiting' = [waiting EXCEPT ![g] = sha]
       /\ UNCHANGED run

TestPasses(sha) ==
  /\ EnvTurn /\ sha \in tests
  /\ tests' = tests \ {sha}
  /\ Arrive("pr", sha)
  /\ UNCHANGED <<head, nextId, fixes, draft, readyBy, seen, merged, reviews, answered, markers, asked, failed, opener, rcPending, pushes, rcs, last, issue, resolved>>

\* fix-failed job 은 Agent-Fix, Agent-Requested-Fix 표시가 있는 head 만 알린다
TestFails(sha) ==
  /\ TestMayFail /\ EnvTurn /\ sha \in tests
  /\ tests' = tests \ {sha}
  /\ failed' = failed \cup {sha}
  /\ asked' = IF head.id = sha /\ head.by \in {"fix", "requested"} \cup (IF NotifyBotHead THEN {"recompose"} ELSE {}) THEN asked \cup {sha} ELSE asked
  /\ UNCHANGED <<head, nextId, fixes, draft, readyBy, seen, merged, reviews, answered, markers, run, waiting, opener, rcPending, pushes, rcs, last, issue, resolved>>

OwnerReady ==
  /\ OwnerMayReady /\ EnvTurn /\ draft
  /\ draft' = FALSE /\ readyBy' = "owner" /\ seen' = TRUE
  /\ UNCHANGED <<head, nextId, fixes, merged, reviews, answered, markers, asked, tests, failed, run, waiting, opener, rcPending, pushes, rcs, last, issue, resolved>>

RequestChanges ==
  /\ Changes /\ EnvTurn /\ rcs < MaxRC
  /\ rcs' = rcs + 1 /\ rcPending' = TRUE /\ seen' = TRUE
  /\ Arrive("changes", head.id)
  /\ UNCHANGED <<head, nextId, fixes, draft, readyBy, merged, reviews, answered, markers, asked, tests, failed, opener, pushes, last, issue, resolved>>

\* 소유자는 ready 인 PR 만 머지한다. 머지하면 흐름이 끝난다
Merge ==
  /\ ~merged /\ ~draft /\ (~Sequential \/ BotIdle)
  /\ merged' = TRUE
  /\ tests' = {} /\ run' = [g \in Groups |-> Idle] /\ waiting' = [g \in Groups |-> 0] /\ opener' = "idle"
  /\ issue' = IF last.open /\ last.sha \notin answered THEN "pending" ELSE issue
  /\ UNCHANGED <<head, nextId, fixes, draft, readyBy, seen, reviews, answered, markers, asked, failed, rcPending, pushes, rcs, last, resolved>>

\* agent-merged: 머지 뒤의 push 로 돈다. 남은 지적을 이슈에 적거나, 못 적으면 알린다
MergeCheck ==
  /\ merged /\ issue = "pending"
  /\ issue' \in {"recorded", "alerted"}
  /\ UNCHANGED <<head, nextId, fixes, draft, readyBy, seen, merged, reviews, answered, markers, asked, tests, failed, run, waiting, opener, rcPending, pushes, rcs, last, resolved>>

----------------------------------------------------------------------------
(* agent-pr: draft 인지 읽고, 아니면 되돌린다. 두 걸음이다 *)

OpenerRead ==
  /\ opener = "pending"
  /\ opener' = IF draft THEN "idle" ELSE "undo"
  /\ UNCHANGED <<head, nextId, fixes, draft, readyBy, seen, merged, reviews, answered, markers, asked, tests, failed, run, waiting, rcPending, pushes, rcs, last, issue, resolved>>

OpenerUndo ==
  /\ opener = "undo"
  /\ opener' = "idle"
  /\ draft' = TRUE /\ readyBy' = "undone" /\ seen' = TRUE
  /\ UNCHANGED <<head, nextId, fixes, merged, reviews, answered, markers, asked, tests, failed, run, waiting, rcPending, pushes, rcs, last, issue, resolved>>

----------------------------------------------------------------------------
(* agent-review 의 job 들 *)

\* 실행이 끝나면 기다리던 실행이 시작한다
Finish(g) ==
  /\ run' = [run EXCEPT ![g] = IF waiting[g] = 0 THEN Idle ELSE Start(waiting[g])]
  /\ waiting' = [waiting EXCEPT ![g] = 0]

Goto(g, pc) == run' = [run EXCEPT ![g].pc = pc] /\ UNCHANGED waiting

At(g, pc) == ~merged /\ run[g].pc = pc

prState == <<draft, readyBy, seen>>
record == <<reviews, answered, markers, last, issue, resolved>>
budget == <<merged, pushes, rcs>>
branch == <<head, nextId, tests, opener>>

\* context job: pull_request 의 test 성공
ContextPr ==
  /\ At("pr", "context")
  /\ LET sha == run["pr"].sha
         go == sha = head.id /\ Cardinality(BlockedShas) < MaxBlocked /\ ~Stopped
     IN IF ~go THEN Finish("pr")
        ELSE IF draft /\ sha \in markers THEN Goto("pr", "readyRead")
        ELSE Goto("pr", "model")
  /\ UNCHANGED <<branch, fixes, prState, record, budget, asked, failed, rcPending>>

\* context job: 답글 신호. 조건을 모두 다시 확인한다
ContextReply ==
  /\ At("reply", "context")
  /\ LET due == /\ draft
                /\ \E r \in reviews : r.sha = head.id /\ r.res = "blocked"
                /\ head.id \in answered
                /\ ~Stopped
                /\ ~\E r \in reviews : r.sha = head.id /\ r.rebuttal
                /\ Cardinality(BlockedShas) < MaxBlocked
     IN IF due
        THEN run' = [run EXCEPT !["reply"] = [@ EXCEPT !.pc = "model", !.sha = head.id, !.rebuttal = TRUE]] /\ UNCHANGED waiting
        ELSE Finish("reply")
  /\ UNCHANGED <<branch, fixes, prState, record, budget, asked, failed, rcPending>>

\* review job. 모델의 답은 아무것이나 될 수 있다. "clean" 은 지적 없는 통과, "notes" 는 [필수] 없는 지적 있는 통과
Model(g) ==
  /\ At(g, "model")
  /\ \E res \in {"clean", "notes", "blocked", "error"} :
       run' = [run EXCEPT ![g] = [@ EXCEPT !.pc = "publish", !.res = res, !.tree = head.tree]]
  /\ UNCHANGED <<waiting, branch, fixes, prState, record, budget, asked, failed, rcPending>>

Result(res) == CASE res \in {"clean", "notes"} -> "pass" [] OTHER -> res
\* publish 가 읽는 PR 로 정하는 것
PriorBlocked(sha) == Cardinality(BlockedShas \ {sha})
IsStop(r) == r.res = "blocked" /\ (r.rebuttal \/ PriorBlocked(r.sha) + 1 >= MaxBlocked)

\* publish 의 첫 걸음: head 확인, 판정, 재정돈 여부. 재정돈은 beforeOid 로 원자적이다(실패나 건너뜀은 else)
PublishDecide(g) ==
  /\ At(g, "publish")
  /\ LET r == run[g] IN
     IF r.sha # head.id THEN Finish(g) /\ UNCHANGED <<branch, markers, fixes>>
     ELSE
       LET hold == AutoFix /\ AnswerAll /\ r.res = "notes" /\ Eligible(r.sha)
           kind == IF hold THEN "pass" ELSE IF AutoFix /\ r.res = "blocked" /\ ~IsStop(r) /\ Eligible(r.sha) /\ fixes < MaxBlocked - 1 THEN "blocked" ELSE "none"
       IN
       \/ /\ AutoFix /\ ~hold /\ Result(r.res) = "pass" /\ Eligible(r.sha) /\ head.by # "recompose" /\ nextId > 2
          \* 커밋이 2개 이상일 때. tree 는 같고 sha 만 바뀌며 Agent-Fix 표시는 사라진다
          /\ NewHead(head.tree, "recompose")
          /\ markers' = markers \cup {nextId}
          /\ fixes' = 0
          /\ run' = [run EXCEPT ![g] = [@ EXCEPT !.pc = "post", !.sha = nextId, !.kind = "recomposed"]]
          /\ UNCHANGED waiting
       \/ /\ run' = [run EXCEPT ![g] = [@ EXCEPT !.pc = "post", !.kind = kind]]
          /\ UNCHANGED <<waiting, branch, markers, fixes>>
  /\ UNCHANGED <<prState, reviews, answered, budget, asked, failed, rcPending, last, issue, resolved>>

\* 중단 알림, 리뷰 게시
PublishPost(g) ==
  /\ At(g, "post")
  /\ LET r == run[g] IN
     /\ reviews' = reviews \cup {[sha |-> r.sha, tree |-> r.tree, res |-> Result(r.res), rebuttal |-> r.rebuttal]}
     /\ asked' = IF IsStop(r) THEN asked \cup {r.sha} ELSE asked
     /\ last' = [sha |-> r.sha, open |-> r.res \in {"notes", "blocked"}]
  \* [필수] 가 없는 판정 뒤에만 답으로 끝난 스레드를 닫는다
  /\ resolved' = IF Result(run[g].res) = "pass" THEN resolved \cup {run[g].sha} ELSE resolved
  /\ Goto(g, "ready")
  /\ UNCHANGED <<branch, fixes, prState, answered, markers, issue, budget, failed, rcPending>>

\* 게시 뒤 head 확인
PublishCheck(g) ==
  /\ At(g, "ready")
  /\ IF run[g].sha = head.id THEN Goto(g, "apply") ELSE Finish(g)
  /\ UNCHANGED <<branch, fixes, prState, record, budget, asked, failed, rcPending>>

\* 확인과 다른 걸음이다: 리뷰 요청, ready 나 draft, 구현 에이전트로 넘기기
PublishApply(g) ==
  /\ At(g, "apply")
  /\ LET r == run[g]
         ready == r.res \in {"clean", "notes"} /\ r.kind = "none"
     IN
     /\ asked' = IF ready \/ r.res = "error" \/ IsStop(r) THEN asked \cup {r.sha} ELSE asked
     /\ IF ready /\ draft THEN draft' = FALSE /\ readyBy' = "bot" /\ seen' = TRUE
        ELSE IF ~ready /\ ~draft /\ readyBy # "owner" THEN draft' = TRUE /\ readyBy' = "undone" /\ seen' = TRUE
        ELSE UNCHANGED prState
     /\ IF RecheckReady /\ ready /\ draft THEN Goto(g, "recheck")
        ELSE IF r.kind \in {"pass", "blocked"} THEN Goto(g, "fix") ELSE Finish(g)
  /\ UNCHANGED <<branch, fixes, record, budget, failed, rcPending>>

\* fix, apply job. 모델이 고치거나, 반려(미룸 포함)하거나, 실패한다
Fix(g) ==
  /\ At(g, "fix")
  /\ LET r == run[g] IN
     \* apply 의 첫 걸음: head 와 대상 확인. 그 사이 새 push 나 사람의 손길이 있으면 그만둔다
     IF ~Eligible(r.sha) \/ (r.kind = "blocked" /\ fixes >= MaxBlocked - 1)
     THEN Finish(g) /\ UNCHANGED <<branch, fixes, answered, asked>>
     ELSE
       \/ /\ fixes < MaxBlocked - 1          \* 고친 커밋 (force 없는 ref 갱신이라 원자적)
          /\ NewHead(nextId, "fix")
          /\ fixes' = fixes + 1
          /\ Finish(g)
          /\ UNCHANGED <<answered, asked>>
       \/ /\ answered' = answered \cup {r.sha}   \* 모두 반려
          /\ asked' = IF r.kind = "blocked" /\ ~Rebuttal THEN asked \cup {r.sha} ELSE asked
          /\ IF r.kind = "pass" THEN Goto(g, "passRead")
             ELSE IF Rebuttal THEN Goto(g, "signal") ELSE Finish(g)
          /\ UNCHANGED <<branch, fixes>>
       \/ /\ asked' = asked \cup {r.sha}         \* 실패
          /\ Finish(g)
          /\ UNCHANGED <<branch, fixes, answered>>
  /\ UNCHANGED <<prState, reviews, markers, budget, failed, rcPending, last, issue, resolved>>

\* 반려 답글이 agent-reply 를 거쳐 답글 재리뷰를 부른다
Signal(g) ==
  /\ At(g, "signal")
  /\ IF g = "reply"
     THEN run' = [run EXCEPT !["reply"] = Idle] /\ UNCHANGED waiting
     ELSE /\ IF run["reply"].pc = "idle"
             THEN run' = [run EXCEPT !["reply"] = Start(run[g].sha), ![g] = Idle] /\ UNCHANGED waiting
             ELSE run' = [run EXCEPT ![g] = Idle] /\ waiting' = [waiting EXCEPT !["reply"] = run[g].sha]
  /\ UNCHANGED <<branch, fixes, prState, record, budget, asked, failed, rcPending>>

\* KIND=pass: 모두 답했으면 apply 가 ready 를 잇는다. head 를 읽은 뒤
PassRead(g) ==
  /\ At(g, "passRead")
  /\ IF head.id = run[g].sha /\ draft THEN Goto(g, "passReady") ELSE Finish(g)
  /\ UNCHANGED <<branch, fixes, prState, record, budget, asked, failed, rcPending>>

\* 스레드 닫기와 커밋 조회를 지나 다시 확인 없이 ready, 또는 재정돈(원자적)
PassReady(g) ==
  /\ At(g, "passReady")
  /\ \/ /\ Eligible(run[g].sha) /\ nextId > 2
        /\ NewHead(head.tree, "recompose")
        /\ markers' = markers \cup {nextId}
        /\ fixes' = 0
        /\ UNCHANGED <<prState, asked>>
     \/ /\ ~merged
        /\ draft' = FALSE /\ readyBy' = "bot" /\ seen' = TRUE
        /\ asked' = asked \cup {run[g].sha}
        /\ UNCHANGED <<branch, markers, fixes>>
  /\ IF RecheckReady /\ draft /\ ~draft' THEN Goto(g, "recheck") ELSE Finish(g)
  /\ UNCHANGED <<reviews, answered, budget, failed, rcPending, last, issue, resolved>>

\* mode=ready: 재정돈한 head 의 test 성공
ReadyRead ==
  /\ At("pr", "readyRead")
  /\ IF draft /\ head.id = run["pr"].sha THEN Goto("pr", "readyGo") ELSE Finish("pr")
  /\ UNCHANGED <<branch, fixes, prState, record, budget, asked, failed, rcPending>>

ReadyGo ==
  /\ At("pr", "readyGo")
  /\ draft' = FALSE /\ readyBy' = "bot" /\ seen' = TRUE
  /\ asked' = asked \cup {run["pr"].sha}
  /\ IF RecheckReady THEN Goto("pr", "recheck") ELSE Finish("pr")
  /\ UNCHANGED <<branch, fixes, record, budget, failed, rcPending>>

\* ready 직후의 head 재확인. 읽기와 쓰기는 다른 걸음이다
Recheck(g) ==
  /\ At(g, "recheck")
  /\ IF head.id # run[g].sha THEN Goto(g, "undo")
     ELSE IF run[g].kind \in {"pass", "blocked"} THEN Goto(g, "fix") ELSE Finish(g)
  /\ UNCHANGED <<branch, fixes, prState, record, budget, asked, failed, rcPending>>

\* head 가 움직였으면 누가 이미 draft 로 되돌렸어도 소유자를 부른다. 상태는 봇이 ready 로 둔 때만 되돌린다
Undo(g) ==
  /\ At(g, "undo")
  /\ asked' = asked \cup {head.id}
  /\ IF ~draft /\ readyBy = "bot"
     THEN draft' = TRUE /\ readyBy' = "undone" /\ seen' = TRUE
     ELSE UNCHANGED prState
  /\ Finish(g)
  /\ UNCHANGED <<branch, fixes, record, budget, failed, rcPending>>

\* Request changes 반영: context 와 fix, apply 를 한 걸음씩
ContextChanges ==
  /\ At("changes", "context")
  /\ IF rcPending
     THEN run' = [run EXCEPT !["changes"] = [@ EXCEPT !.pc = "asked", !.sha = head.id]] /\ UNCHANGED waiting
     ELSE Finish("changes")
  /\ UNCHANGED <<branch, fixes, prState, record, budget, asked, failed, rcPending>>

ApplyChanges ==
  /\ At("changes", "asked")
  /\ LET sha == run["changes"].sha IN
     IF head.id # sha
     THEN asked' = asked \cup {sha} /\ UNCHANGED <<branch, rcPending>>
     ELSE \/ NewHead(nextId, "requested") /\ rcPending' = FALSE /\ asked' = asked \cup {nextId}
          \/ asked' = asked \cup {sha} /\ UNCHANGED <<branch, rcPending>>
  /\ Finish("changes")
  /\ UNCHANGED <<fixes, prState, record, budget, failed>>

----------------------------------------------------------------------------
Bot ==
  \/ MergeCheck
  \/ OpenerRead \/ OpenerUndo
  \/ ContextPr \/ ContextReply \/ ContextChanges \/ ApplyChanges \/ ReadyRead \/ ReadyGo
  \/ \E g \in {"pr", "reply"} :
       Model(g) \/ PublishDecide(g) \/ PublishPost(g) \/ PublishCheck(g) \/ PublishApply(g)
       \/ Fix(g) \/ Signal(g) \/ PassRead(g) \/ PassReady(g) \/ Recheck(g) \/ Undo(g)

Env == HumanPush \/ OwnerReady \/ RequestChanges \/ Merge \/ \E sha \in 1..nextId : TestPasses(sha) \/ TestFails(sha)

\* 할 일이 없는 상태. TLC 의 deadlock 검사에 걸리지 않게 제자리 걸음을 둔다
Quiescent == (merged /\ issue # "pending") \/ (~merged /\ BotIdle /\ tests = {})
Done == Quiescent /\ UNCHANGED vars

Next == Bot \/ Env \/ Done

\* 봇과 test 러너는 언젠가 움직인다. 사람에게는 공정성을 두지 않는다
Spec == Init /\ [][Next]_vars /\ WF_vars(Bot) /\ WF_vars(\E sha \in 1..nextId : TestPasses(sha) \/ TestFails(sha))

----------------------------------------------------------------------------
(* 성질 *)

TypeOK == draft \in BOOLEAN /\ head.id < nextId /\ opener \in {"idle", "pending", "undo"}

\* 종료: 봇의 실행은 언젠가 멈춘다. 커밋 수의 상한은 봇이 스스로 커밋을 끝없이 만들지 않음을 본다
Terminates == <>[]Quiescent
\* 2 는 시작할 때의 nextId, 4 는 사람의 행동(첫 커밋, push, Request changes) 하나에 딸리는 커밋의 넉넉한 상한이다.
\* 정확한 개수가 아니라 봇이 스스로 커밋을 쌓지 않는지를 본다
BoundedCommits == nextId <= 2 + 4 * (1 + MaxPush + MaxRC)

\* 2번 막히면 중단
StopRule == Cardinality(BlockedShas) <= MaxBlocked

\* 리뷰하지 않은 커밋은 ready 가 되지 않는다: 봇이 ready 로 바꾸는 걸음에서 head 의 내용은 통과 판정을 받았다
BotReadyIsReviewed == [][(~draft' /\ draft /\ readyBy' = "bot") => head.tree \in PassedTrees]_vars

\* 머지 때 남은 지적은 잃지 않는다
FollowupNotLost == [](issue = "pending" => <>(issue \in {"recorded", "alerted"}))

\* 멈춘 뒤에도 마찬가지다(잠깐 ready 였다가 되돌아오는 것은 허용)
SettledReadyIsReviewed == (Quiescent /\ ~draft /\ readyBy = "bot") => head.tree \in PassedTrees

\* 통과 판정 없이 스레드를 닫지 않는다
ResolveAfterPass == \A sha \in resolved : \E r \in reviews : r.sha = sha /\ r.res = "pass"

\* ready 로 바꾸는 걸음마다 따로 본다. TLC 는 첫 반례에서 멈추므로 결함을 하나씩 확인한다
ReadyStep == ~draft' /\ draft /\ readyBy' = "bot"
PublishReadyOk == [][(ReadyStep /\ \E g \in {"pr", "reply"} : run[g].pc = "apply") => head.tree \in PassedTrees]_vars
PassReadyOk == [][(ReadyStep /\ \E g \in {"pr", "reply"} : run[g].pc = "passReady") => head.tree \in PassedTrees]_vars
ReadyModeRaceOk == [][(ReadyStep /\ run["pr"].pc = "readyGo" /\ run["pr"].sha # head.id) => head.tree \in PassedTrees]_vars
ReadyModeCancelOk == [][(ReadyStep /\ run["pr"].pc = "readyGo" /\ run["pr"].sha = head.id) => head.tree \in PassedTrees]_vars

\* 조용히 멈추지 않는다: 멈췄는데 draft 면 소유자를 불렀거나, 지금 head 에 리뷰가 있거나, 사람이 올린 커밋의 test 가 실패한 것이다
NoSilentStall ==
  (Quiescent /\ ~merged /\ draft) =>
    \/ head.id \in asked
    \/ \E r \in reviews : r.sha = head.id /\ r.res # "pass"   \* 통과 리뷰만 있는 draft 는 할 일이 보이지 않는다
    \/ head.id \in failed /\ head.by = "human"
    \/ Stopped \/ Cardinality(BlockedShas) >= MaxBlocked   \* 중단은 알렸고, 그 뒤 push 는 일부러 리뷰하지 않는다
=============================================================================
