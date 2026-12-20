import assert from 'node:assert/strict'
import {createPlan,tick,report} from './src/scheduler.mjs'

const member=(who,runtime,model='')=>({who,runtime,model})
function reviewer(...members){
 const s=createPlan({tasks:[{id:'T',files:['a'],owner:'W'}],members})
 const [action]=tick(s,0)
 assert.equal(action.who,'W')
 report(s,{type:'done',task:'T',who:'W'},1)
 const [review]=tick(s,1)
 assert.equal(review.op,'review')
 return review.who
}
const worker=member('W','codex'),peer=member('A','codex'),external=member('X','claude')
assert.equal(reviewer(worker,peer,external,member('G','agy')),'X')
assert.equal(reviewer(worker,peer,member('L','local')),'L')
assert.equal(reviewer(worker,peer),'A')
assert.equal(reviewer(worker),'W')
for(const [runtime,model,same] of [
 ['agy','gpt-5','oauth'],['agy','claude-opus','claude'],['agy','','agy'],['oauth','','codex']
]){
 assert.equal(reviewer(member('W',runtime,model),member('A',same),member('L','local')),'L')
}
// A busy external review seat takes priority over an idle unstaffed peer.
const state=createPlan({tasks:[{id:'T',files:['a'],owner:'W'}],members:[worker,peer,external,member('G','agy')]})
tick(state,0)
report(state,{type:'done',task:'T',who:'W'},1)
state.members[2].running=1
assert.deepEqual(tick(state,1),[])
state.members[2].running=0
assert.equal(tick(state,2)[0].who,'X')
console.log('PASS scheduler reviewer staffing and company priority')
