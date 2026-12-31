import test from 'node:test'
import assert from 'node:assert/strict'
import { citedEntity, contextualQuestion, restoreChats } from '../src/conversation.ts'

test('a cited focus can carry its own retained code even when it has no related rows', () => {
  const source = {status:'available',path:'src/handler.py',line_start:54,line_end:100,
    text:'def upload():\n    save()\n    par',truncated:true}
  const node = {id:'target',name:'upload',type:'FUNCTION',properties:{source_excerpt:source}}
  const citation = citedEntity(node)
  assert.equal(citation?.line_start,54)
  assert.equal(citation?.line_end,55)
  assert.equal(citation?.excerpt,'def upload():\n    save()')
  assert.deepEqual(citation?.graph_path,[{id:'target',name:'upload'}])
  assert.equal(citedEntity({...node,properties:{}}),undefined)
  assert.equal(citedEntity({...node,properties:{source_excerpt:{...source,status:'unavailable'}}}),undefined)
  assert.equal(citedEntity({...node,properties:{source_excerpt:{...source,line_start:-3}}}),undefined)
})

const first = { question: 'How does FastAPI work and why did we choose it?', reply: { evidence: {
  status: 'resolved', scope: 'project', inventory: 'technologies', inventory_total: 1, highlights: [{name:'FastAPI'}]
} } } as unknown as Parameters<typeof contextualQuestion>[1][number]

test('diagram follow-ups use the active project subject and never rewrite a named feature', () => {
  const focused = { ...first, reply:{ evidence: {
    status:'resolved', scope:'project', highlight_title:'Project architecture',
  } } } as unknown as typeof first
  assert.equal(contextualQuestion('Can you draw it?', [focused]), 'Draw the architecture diagram for this project')
  assert.equal(contextualQuestion('what about the workflow?', [focused]), 'Show me the project workflow')
  assert.equal(contextualQuestion('draw the login workflow', [focused]), 'draw the login workflow')
  assert.equal(contextualQuestion('draw it', [{ ...focused, stale:true }]), 'draw it')
})

test('technology follow-up preserves both parts across cancellation', () => {
  assert.equal(contextualQuestion('tell me the same about Neo4j', [first, {id:2, question:'wait', stopped:true}]),
    'How does Neo4j work in this project, and why did we choose Neo4j?')
})
test('an ambiguous answer clears focus', () => {
  const ambiguous = {reply:{evidence:{status:'ambiguous'}}} as unknown as typeof first
  assert.equal(contextualQuestion('tell me more', [first, ambiguous]), 'tell me more')
})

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

test('compare three recent technologies only within a continuous topic', () => {
  const technology = (name: string) => ({reply:{evidence:{status:'resolved', scope:'project',
    inventory:'technologies', inventory_total:1, highlights:[{name}]}}}) as unknown as typeof first
  const turns = [first,technology('Neo4j'),technology('React')]
  assert.equal(contextualQuestion('compare all three', turns),'Compare project evidence for FastAPI, Neo4j, React')
  assert.equal(contextualQuestion('compare both', turns),'Compare project evidence for Neo4j, React')
  assert.equal(contextualQuestion('compare the two', [first]),'compare the two')
  assert.equal(contextualQuestion('compare both', [first,first]),'compare both')
  assert.equal(contextualQuestion('compare both', [...turns,{reply:{evidence:{status:'no_entity'}}} as unknown as typeof first]),'compare both')
  assert.equal(contextualQuestion('compare all three', [first, {reply:{evidence:{status:'ambiguous'}}} as unknown as typeof first, ...turns.slice(1)]),'compare all three')
  assert.equal(contextualQuestion('compare all three', [first,first,technology('React')]),'compare all three')
})

test('a module input follow-up needs one project-local file', () => {
  const moduleTurn = (paths:string[]) => ({reply:{evidence:{status:'resolved',scope:'project',
    highlight_title:'File walkthrough', implementations:paths.map(path => ({path}))}}}) as unknown as typeof first
  const prompt = 'How does this module process input?'
  assert.equal(contextualQuestion(prompt,[moduleTurn(['src/auth.py','src/auth.py'])]), 'How does src/auth.py process input?')
  for (const paths of [[], ['src/a.py','src/b.py'], ['../other.py']]) {
    assert.equal(contextualQuestion(prompt,[moduleTurn(paths)]), prompt)
  }
})

test('a workflow keeps its qualified starting point for diagnosis and review', () => {
  const reference = 'src/auth_service.py::AuthService.login'
  const trace = {reply:{evidence:{status:'resolved',scope:'symbol',highlight_title:'Workflow trace',
    entity:{name:'login',properties:{reference}}}}} as unknown as typeof first
  for (const question of ['Why did it fail with ValueError?', 'Why might this request fail?', 'What should I review if I change this?',
    'How does this function process input?']) {
    assert.ok(contextualQuestion(question,[trace]).includes('@' + reference))
    assert.equal(contextualQuestion(question,[{...trace,stale:true}]),question)
  }
  assert.equal(contextualQuestion('How does this project work?', [trace]), 'How does this project work?')
})

test('former and latter resolve two distinct qualified subjects within a topic', () => {
  const symbol = (reference: string) => ({reply:{ evidence:{status:'resolved', scope:'symbol',
    entity:{name:'login',id:reference,properties:{reference}}}}}) as unknown as typeof first
  const pair = [symbol('auth.py::login'),symbol('api.py::login')]
  assert.equal(contextualQuestion('who calls the former?',pair),'who calls @auth.py::login?')
  assert.equal(contextualQuestion('what does the latter call?',pair),'what does @api.py::login call?')
  assert.equal(contextualQuestion('who calls the former?', [pair[0],first,pair[1]]),'who calls the former?')
  assert.equal(contextualQuestion('who calls the former?', [pair[0],pair[0]]),'who calls the former?')
  assert.equal(contextualQuestion('compare all three',[]),'compare all three')
})
test('technology follow-ups use the cited comparison order only', () => {
  const pair = {question:'Compare Neo4j vs Go', reply:{
    evidence:{status:'resolved', scope:'project', inventory:'technologies', inventory_total:2,
      highlight_title:'Technology comparison', highlights:[{name:'Neo4j',id:'db'},{name:'Go',id:'lang'}]},
    answer:{status:'generated',claims:[{citations:['db']},{citations:['lang']}]}
  }}
  const turn = pair as unknown as typeof first
  const restored = restoreChats(JSON.stringify([{...pair,id:1},{...first,id:2,question:'How is the latter used?',
    resolvedQuestion:'How is Go used?',reply:{evidence:{status:'resolved',scope:'project',inventory:'technologies',
      inventory_total:1,highlights:[{id:'lang',name:'Go'}]}}}]))[0].turns
  assert.equal(contextualQuestion('What about the former?', restored), 'How is Neo4j used in this project?')
  assert.equal(contextualQuestion('What about the former?', [...restored,first]), 'What about the former?')
  assert.equal(contextualQuestion('How is the latter used?', [turn]), 'How is Go used?')
  assert.equal(contextualQuestion('What about the former?', [turn]), 'How is Neo4j used in this project?')
  assert.equal(contextualQuestion('How is the latter used?', [turn,first]), 'How is the latter used?')
  pair.reply.evidence.inventory_total = 3
  assert.equal(contextualQuestion('What about the former?', [turn]), 'What about the former?')
  pair.reply.evidence.inventory_total = 2
  pair.reply.answer.claims.reverse()
  assert.equal(contextualQuestion('How is the latter used?', [turn]), 'How is the latter used?')
  pair.reply.evidence.highlights.reverse()
  assert.equal(contextualQuestion('How is the latter used?', [turn]), 'How is Neo4j used?')
  pair.reply.answer.claims.pop()
  assert.equal(contextualQuestion('How is the latter used?', [turn]), 'How is the latter used?')
})
test('old mapping answers remain readable but never supply conversation focus', () => {
  const retired = {...first, stale:true}
  assert.equal(contextualQuestion('Tell me more', [retired]), 'Tell me more')
  assert.equal(contextualQuestion('Tell me more', [retired,first]), 'Explain FastAPI in more detail with an example')
})
test('restore each draft and reading position without accepting malformed storage', () => {
  const chats = restoreChats(JSON.stringify([{turns:[], draft:'unfinished', scroll:154},
    {turns:[{id:1,question:'Why?'}], draft:{}, scroll:-1}]))
  assert.equal(chats[0].draft,'unfinished')
  assert.equal(chats[0].scroll,154)
  assert.equal(chats[1].draft,undefined)
  assert.equal(chats[1].scroll,undefined)
})
test('citation return is isolated to the live turn in each conversation', () => {
  const citation = {turn:1,source:'source-1'}
  const turns = [{id:1,question:'Where?'}]
  const chats = restoreChats(JSON.stringify([{turns,citation}, {turns:[{...turns[0],stale:true}],citation},
    {turns,citation:{...citation,turn:2}}, {turns,citation:{turn:1,source:[]}}]))
  assert.deepEqual(chats.map(c => c.citation),[citation,undefined,undefined,undefined])
})

test('keep unsent drafts in history without creating empty conversations', () => {
  const reading = restoreChats(JSON.stringify([{turns:[],expanded:[0,2,-1,1.5,'bad',2]}, {turns:[],draft:'draft',expanded:{}}]))
  assert.deepEqual(reading[0].expanded,[0,2])
  assert.equal(reading[1].expanded,undefined)
  const restored = restoreChats(JSON.stringify([{turns:[]}, {turns:[],draft:'work in progress'}, {turns:[], draft:' '}]))
  assert.equal(restored.length,2)
  assert.equal(restored[1].draft,'work in progress')
})
