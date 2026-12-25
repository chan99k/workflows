import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isAssignee } from '../lib/assignee.mjs'

test('담당자는 담당자', () => {
  assert.equal(isAssignee('as', 'as'), true)
})
