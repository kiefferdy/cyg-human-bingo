import test from 'node:test'
import assert from 'node:assert/strict'
import { seedPrompts, validateDeck } from '../shared/domain'
import { prizeResults } from '../src/projector/results'
import { mergeDrafts } from '../src/host/merge'

test('opening card has 25 stable IDs and the 13/6/6 mix', () => {
  assert.deepEqual(validateDeck(seedPrompts),[])
  assert.equal(new Set(seedPrompts.map(p => p.id)).size,25)
  const draft = structuredClone(seedPrompts)
  draft[0].kind = 'partner'; draft[0].detail = ''
  const issues = validateDeck(draft)
  assert.ok(issues.some(i => i.id === draft[0].id))
  assert.equal(issues.filter(i => !i.id).length,2)
})
test('ties for the last spots share a draw and zero-point players cannot win', () => {
  const scores = [4,3,2,2,0].map((score,i)=>({score,nickname:'Player '+i,rank:[1,2,3,3,5][i]}))
  const cut = prizeResults(scores,3)
  assert.deepEqual(cut.winners,scores.slice(0,2)); assert.deepEqual(cut.draw,scores.slice(2,4)); assert.equal(cut.remaining,1)
  assert.deepEqual(prizeResults(scores,8).winners,scores.slice(0,4))
  assert.deepEqual(prizeResults([],3),{winners:[],draw:[],remaining:0})
})
test('edits on different fields merge and conflicting edits require a choice', () => {
  const yours = structuredClone(seedPrompts), saved = structuredClone(seedPrompts)
  yours[0].detail = 'Film we chose'; saved[0].instruction = 'Swap movie picks.'
  const combined = mergeDrafts(seedPrompts,yours,saved,{})
  assert.equal(combined.differences.length,0)
  saved[0].detail = 'Our movie'
  assert.equal(mergeDrafts(seedPrompts,yours,saved,{}).differences.length,1)
})
