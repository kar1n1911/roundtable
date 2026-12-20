import assert from 'node:assert/strict'
import {pickReviewer} from './src/build.mjs'

const member=(who,role,runtime,model='')=>({who,role,runtime,model})
const worker=member('W','engineer','codex')
const auditor=member('A','auditor','codex')
const skeptic=member('S','skeptic','oauth')
const architect=member('D','architect','claude')
const other=member('O','engineer','local')
assert.equal(pickReviewer([worker,auditor,architect],'W'),'D')
assert.equal(pickReviewer([member('G','engineer','agy','gemini-4-carbon-high'),architect,skeptic,auditor],'G'),'A')
assert.equal(pickReviewer([worker,skeptic,auditor],'W'),'A')
assert.equal(pickReviewer([worker,other,skeptic],'W'),'S')
assert.equal(pickReviewer([other,worker,architect],'D'),'O')
assert.equal(pickReviewer([worker,other,{...architect,runtime:'oauth'}],'W'),'O')
assert.throws(()=>pickReviewer([auditor],'A'),/另一位成员/)

const hybrid=[{...worker,runtime:'claude'},{...auditor,runtime:'claude'},architect,skeptic]
for(const who of ['W','A'])assert.equal(pickReviewer(hybrid,who),'S')
for(const [runtime,model,same] of [
 ['agy','gpt-5','oauth'],['agy','claude-opus','claude'],['agy','','agy'],['oauth','','codex']
]){
 const peer=member('A','auditor',same,same==='agy'?'gemini-4':'')
 const people=[member('W','engineer',runtime,model),peer,member('D','architect','local'),member('S','skeptic','orca-chat')]
 assert.equal(pickReviewer(people,'W'),'S')
}
assert.equal(pickReviewer([other,member('A','auditor','local'),member('D','architect','orca-chat')],'O'),'D')
console.log('PASS cross-company reviewer priority, self exclusion and rotation')
