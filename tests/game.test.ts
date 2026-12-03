import test from 'node:test'
import assert from 'node:assert/strict'
import { seedPrompts, validateDeck } from '../shared/domain'
import { prizeResults } from '../src/projector/results'
import { mergeDrafts } from '../src/host/merge'

test('opening card has 25 stable IDs and the 13/6/6 mix', () => {
  assert.deepEqual(validateDeck(seedPrompts),[])
  assert.equal(new Set(seedPrompts.map(p => p.id)).size,25)
  assert.deepEqual(['action','partner','shared'].map(kind => seedPrompts.filter(p => p.kind === kind).length),[13,6,6])
})
test('any single prompt type can start a round and incomplete prompts are identified', () => {
  assert.ok(validateDeck([]).length)
  for (const kind of ['action','partner','shared'] as const) {
    const onlyThisKind = seedPrompts.filter(p => p.kind === kind)
    assert.deepEqual(validateDeck(onlyThisKind),[])
    assert.deepEqual(validateDeck(onlyThisKind.slice(0,1)),[])
  }
  const draft = structuredClone(seedPrompts)
  draft[0].kind = 'partner'; draft[0].detail = ''
  const issues = validateDeck(draft)
  assert.deepEqual(issues.map(issue => issue.id),[draft[0].id])
  assert.ok(validateDeck([seedPrompts[0],seedPrompts[0]]).length)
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
  assert.equal(combined.draft[0].detail,yours[0].detail)
  assert.equal(combined.draft[0].instruction,saved[0].instruction)
  saved[0].detail = 'Our movie'
  const resolved = mergeDrafts(seedPrompts,yours,saved,{[saved[0].id + ':detail']:'saved'})
  assert.equal(resolved.differences.length,1)
  assert.equal(resolved.draft[0].detail,'Our movie')
})
test('independent additions keep their positions alongside a deletion and a field edit', () => {
  const [a,b,c,x,y] = seedPrompts
  const edited = {...c,title:'Edited title'}
  const result = mergeDrafts([a,b,c],[a,x,c],[y,a,b,edited],{})
  assert.deepEqual(result.differences,[])
  assert.deepEqual(result.draft,[y,a,x,edited])
  const empty = mergeDrafts([a],[a,x],[],{})
  assert.deepEqual(empty,{draft:[x],differences:[]})
  assert.deepEqual(mergeDrafts([],[x],[y],{}),{draft:[y,x],differences:[]})
})
test('a removed prompt can be kept with its edits or removed explicitly by either organizer', () => {
  const [a,b,c,x,y] = seedPrompts
  const edited = {...b,instruction:'New instructions'}
  const yours = [a,x,c], saved = [y,a,edited,c]
  const key = b.id + ':presence'
  const conflict = mergeDrafts([a,b,c],yours,saved,{})
  assert.deepEqual(conflict.differences.map(d => d.key),[key])
  assert.match(conflict.differences[0].saved,/New instructions/)
  assert.deepEqual(mergeDrafts([a,b,c],yours,saved,{[key]:'yours'}).draft,[y,a,x,c])
  assert.deepEqual(mergeDrafts([a,b,c],yours,saved,{[key]:'saved'}).draft,[y,a,edited,x,c])
  const reversed = mergeDrafts([a,b,c],saved,yours,{[key]:'yours'})
  assert.deepEqual(reversed.differences.map(d => d.key),[key])
  assert.deepEqual(reversed.draft,[y,a,x,edited,c])
  assert.deepEqual(mergeDrafts([a,b,c],saved,yours,{[key]:'saved'}).draft,[y,a,x,c])
})
test('independent reorders merge and a conflicting order choice retains both additions', () => {
  const [a,b,c,d,x,y] = seedPrompts
  const base = [a,b,c,d]
  const compatible = mergeDrafts(base,[b,a,c,d],[a,b,d,c],{})
  assert.deepEqual(compatible,{differences:[],draft:[b,a,d,c]})
  const yours = [b,x,a,c,d], saved = [a,c,y,b,d]
  const localOrder = mergeDrafts(base,yours,saved,{order:'yours'})
  assert.deepEqual(localOrder.differences.map(d => d.key),['order'])
  assert.deepEqual(localOrder.draft,[b,x,a,c,y,d])
  assert.deepEqual(mergeDrafts(base,yours,saved,{order:'saved'}).draft,[a,c,y,b,x,d])
})
