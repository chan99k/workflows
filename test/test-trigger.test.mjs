import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// GitHub 의 조건식은 로컬에서 돌릴 수 없어 문구만 지킨다
const yml = readFileSync(new URL('../.github/workflows/test.yml', import.meta.url), 'utf8')

test('base 가 바뀌면 test 가 돌아 리뷰가 걸린다', () => {
  assert.match(yml, /types: \[opened, synchronize, reopened, edited\]/)
  assert.match(yml, /if: github\.event\.action != 'edited' \|\| github\.event\.changes\.base\n/)
})

test('제목, 설명만 고친 실행은 도는 test 를 취소하지 않는다', () => {
  assert.match(yml, /group: test-\$\{\{ github\.ref \}\}\$\{\{ github\.event\.action == 'edited' && !github\.event\.changes\.base && '-edit' \|\| '' \}\}/)
})
