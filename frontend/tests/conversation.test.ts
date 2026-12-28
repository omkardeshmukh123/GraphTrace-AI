import test from 'node:test'
import assert from 'node:assert/strict'
import { contextualQuestion } from '../src/conversation.ts'

const first = { question: 'How does FastAPI work and why did we choose it?', reply: { evidence: {
  status: 'resolved', scope: 'project', inventory: 'technologies', inventory_total: 1, highlights: [{name:'FastAPI'}]
} } } as unknown as Parameters<typeof contextualQuestion>[1][number]

test('technology follow-up preserves both parts across cancellation', () => {
  assert.equal(contextualQuestion('tell me the same about Neo4j', [first, {id:2, question:'wait', stopped:true}]),
    'How does Neo4j work in this project, and why did we choose Neo4j?')
})
test('an ambiguous answer clears focus', () => {
  const ambiguous = {reply:{evidence:{status:'ambiguous'}}} as unknown as typeof first
  assert.equal(contextualQuestion('tell me more', [first, ambiguous]), 'tell me more')
})

import { restoreChats } from '../src/conversation.ts'
test('restore legacy chat and recover interrupted requests independently', () => {
  const old = restoreChats('[{"id":1,"question":"hello"}]')
  assert.equal(old[0].turns[0].stopped, true)
  assert.equal(restoreChats(JSON.stringify([{title:'custom',turns:old[0].turns}, ...old])).length,2)
  assert.deepEqual(restoreChats('broken'), [])
})

test('restore keeps valid feedback and drops malformed correction notes', () => {
  const turns = [{id:1,question:'a',reply:{},feedback:{rating:'correct',note:'Check the handler'}},
    {id:2,question:'b',reply:{},feedback:{rating:'correct',note:{bad:true}}}]
  const saved = restoreChats(JSON.stringify(turns))
  assert.deepEqual(saved[0].turns[0].feedback, turns[0].feedback)
  assert.equal(saved[0].turns[1].feedback, undefined)
})

test('a numbered clarification chooses a qualified symbol from the last turn', () => {
  const ambiguous = {question:'Who calls login?',reply:{evidence:{status:'ambiguous', candidates:[
    {name:'login',properties:{reference:'a.py::login'}},{name:'login',properties:{reference:'b.py::login'}}
  ]}}} as unknown as typeof first
  assert.equal(contextualQuestion('the second one', [ambiguous]), 'Who calls @b.py::login?')
  assert.equal(contextualQuestion('third', [ambiguous]), 'third')
})
