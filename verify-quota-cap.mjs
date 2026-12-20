import assert from 'node:assert/strict'
import {quotaWaiter} from './src/build.mjs'

const now=Date.UTC(2026,0,1),cap=6*60*60*1000
for(const delta of [cap-30000,cap,cap+60000]){
 const run={},task={id:'T1'},sleeps=[]
 const {waitForReset}=quotaWaiter(run,()=>{},new AbortController().signal,{
   now:()=>now,
   quotaResetAt:async(_,ctx)=>{
     assert.equal(ctx.now,now)
     return {at:now+delta}
   },
   sleep:async ms=>{
     sleeps.push(ms)
     assert.equal(run.quota.task,task.id)
     assert.equal(Date.parse(task.quota.until),now+delta+60000)
   }
 })
 const result=waitForReset(Error('额度耗尽'),task)
 if(delta<=cap){
   assert.equal(await result,true)
   assert.deepEqual(sleeps,[delta+60000])
 }else{
   await assert.rejects(result,{message:/超过自动等待上限/,quota:true,transient:false})
   assert.deepEqual(sleeps,[])
 }
 assert.deepEqual(run,{})
 assert.deepEqual(task,{id:'T1'})
}
console.log('PASS quota reset cap excludes the 60-second buffer')
