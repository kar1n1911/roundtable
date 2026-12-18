import assert from 'node:assert/strict'
import {forStage,frozenEffort,validateEffort} from './src/effort.mjs'
const stages={discussion:'low',claim:'low',assign:'low',implement:'medium',consult:'medium',summary:'medium',answer:'high',review:'high',verify:'high',plan:'high',repair:'high'}
const safe=['low','medium','high']
for(const runtime of ['oauth','codex','claude','agy','local']){
 const p=Object.freeze({runtime,effort:'auto'})
 for(const [stage,target] of Object.entries(stages)){
   assert.equal(forStage(p,stage).effort,target)
   assert.equal(forStage({...p,effort:'max'},stage).effort,'max')
   assert.equal(forStage({runtime},stage).effort,undefined)
 }
}
for(let mask=0;mask<8;mask++){
 const levels=['none','minimal','xhigh','max','ultra','persistent',...safe.filter((_,i)=>mask&(1<<i))]
 const p={runtime:'oauth',model:'test',levels,effort:'auto'}
 if(!mask){
   assert.throws(()=>validateEffort(p.runtime,p.model,p.effort,levels))
   assert.throws(()=>forStage(p,'review'))
   continue
 }
 const frozen={runtime:p.runtime,...frozenEffort(p)}
 for(const stage of [...Object.keys(stages),'unknown','max']){
   const {effort}=forStage(frozen,stage)
   assert.ok(safe.includes(effort)&&levels.includes(effort))
 }
}
assert.equal(forStage({runtime:'oauth',effort:'auto',levels:['low','high','max']},'implement').effort,'low')
assert.throws(()=>validateEffort('orca-chat','','auto'))
console.log('PASS automatic effort boundary, all capability subsets, manual overrides and frozen levels')
