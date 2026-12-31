#!/usr/bin/env bash
# 모델 검사. pass-* 는 통과해야 하고 fail-* 는 위반이 나와야 한다(알려진 결함)
#   TLA2TOOLS=/path/to/tla2tools.jar spec/run.sh [cfg 이름...]
set -euo pipefail
: "${TLA2TOOLS:?tla2tools.jar(v1.8.0) 경로를 TLA2TOOLS 로 주세요}"
SHA256=660e7b331afbf57249801377f8352d12d953c838bf94e1dedd6b4c42bc6766c8
echo "$SHA256  $TLA2TOOLS" | shasum -a 256 -c - >/dev/null
here="$(cd "$(dirname "$0")" && pwd)"
out="$(mktemp -d "${TMPDIR:-/tmp}/tlc.XXXXXX")"
names=("$@")
[ ${#names[@]} -gt 0 ] || for f in "$here"/cfg/*.cfg; do names+=("$(basename "$f" .cfg)"); done
bad=0
for name in "${names[@]}"; do
  code=0
  (cd "$here" && java -XX:+UseParallelGC -Djava.io.tmpdir="$out" -cp "$TLA2TOOLS" tlc2.TLC -noGenerateSpecTE -workers auto -metadir "$out/$name" -config "cfg/$name.cfg" AgentPr.tla) > "$out/$name.log" 2>&1 || code=$?
  # TLC 종료 코드: 0 통과, 12 invariant 위반, 13 성질 위반
  case "$name:$code" in
    pass-*:0 | fail-*:12 | fail-*:13) verdict=ok ;;
    *) verdict=UNEXPECTED; bad=1 ;;
  esac
  echo "$verdict $name (exit $code) $(grep -E 'distinct states found' "$out/$name.log" | tail -1)"
  echo "  log: $out/$name.log"
done
exit $bad
