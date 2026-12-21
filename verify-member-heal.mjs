import assert from 'node:assert/strict'
import {test} from 'node:test'
import {setImmediate as flush} from 'node:timers/promises'
import {manager} from './src/team.mjs'

const limited=new Error('HTTP 429')
const timeout=Object.assign(new Error('请求超时'),{code:'TIMEOUT'})

async function setup(t,errors,ask=false){
 const timers=t.mock.timers
 timers.enable({apis:['Date','setTimeout'],now:1700000000000})
 const room='demo',member='工程师',db=new Map(),events=[]
 const storage={get:k=>structuredClone(db.get(k)),set:(k,v)=>db.set(k,structuredClone(v))}
 function read(room,after,input){
   if(input?.op==='say')events.push({...input,seq:events.length+1})
   return {events:[...events],cursor:events.length,tasks:[]}
 }
 let calls=0
 const run=async()=>{
   const error=errors[calls++]
   if(error)throw error
   return {op:'say',body:'收到'}
 }
 const make=()=>manager({storage},read,run,async p=>p.model)
 let team=make()
 t.after(()=>team.drain())
 const peer=()=>db.get('members-v3')[0]
 // Status reads join the serial queue without triggering a discussion sync.
 async function settle(){
   const end=performance.now()+30000
   do{
     await flush()
     assert.ok(performance.now()<end,'等待成员结束调用超时')
   }while((await team.request({room,op:'read',action:'mcp-status'})).busy)
 }
 async function change(action){
   await team.request({room,op:'read',member,action,provider:'claude',model:'opus'})
   await settle()
 }
 const advance=async ms=>{timers.tick(ms);await settle()}
 const restart=async()=>{await team.drain();team=make()}
 await change('start')
 if(ask)await team.request({room,op:'read',action:'mcp-ask',permission:team.permissions(room).permission,who:'提问者',body:'问题'})
 else await team.request({room,op:'say',body:'问题'})
 await settle()
 return {peer,advance,change,restart,events,calls:()=>calls}
}

test('429 退回次数，冷却期间保留问题，到点无需轮询即可回复',async t=>{
 const {peer,advance,change,events,calls}=await setup(t,[limited])
 const {state}=peer()
 assert.match(state,/^暂时失败，约 \d\d:\d\d 重试（第 1 次）$/)
 assert.equal(peer().health,'cooldown')
 assert.equal(peer().paused,false)
 assert.equal(peer().cursor,0)
 assert.equal(peer().credit,2)
 assert.equal(peer().sleepUntil,Date.now()+60000)
 await advance(59999)
 await change()
 assert.equal(peer().state,state)
 assert.equal(calls(),1)
 await advance(1)
 assert.equal(calls(),2)
 assert.equal(events.length,2)
 assert.equal(events[1].body,'收到')
 assert.equal(peer().cursor,1)
 assert.equal(peer().credit,1)
 assert.equal(peer().failures,undefined)
 assert.equal(peer().sleepUntil,undefined)
})

test('连续三次限流才标记故障，故障后不再重试',async t=>{
 const {peer,advance,calls}=await setup(t,[limited,limited,limited])
 await advance(60000)
 assert.equal(peer().failures,2)
 assert.equal(peer().health,'cooldown')
 assert.equal(peer().paused,false)
 assert.equal(peer().sleepUntil,Date.now()+180000)
 await advance(179999)
 assert.equal(calls(),2)
 await advance(1)
 assert.equal(peer().health,'failed')
 assert.equal(peer().reason,peer().state)
 assert.equal(peer().paused,true)
 assert.equal(peer().state,limited.message)
 assert.equal(peer().credit,2)
 await advance(3600000)
 assert.equal(calls(),3)
})

test('额度重置时间优先于 429，重试保留提问轮次',async t=>{
 const error=Object.assign(new Error('429'),{code:'QUOTA',provider:'chatgpt',diagnostic:'Retry-After: 2'})
 const {peer,advance,calls}=await setup(t,[error],true)
 assert.equal(peer().health,'cooldown')
 assert.equal(peer().paused,false)
 assert.equal(peer().credit,2)
 assert.match(peer().state,/^额度耗尽，约 \d\d:\d\d 自动恢复$/)
 assert.equal(peer().sleepUntil,Date.now()+2000)
 await advance(1999)
 assert.equal(calls(),1)
 await advance(1)
 assert.equal(calls(),2)
 assert.equal(peer().cursor,1)
 assert.deepEqual(peer().lastAnswer,{question:1,event:2,op:'say'})
})

test('登录失效立即标记故障',async t=>{
 const {peer,calls}=await setup(t,[new Error('登录失效')])
 assert.equal(calls(),1)
 assert.equal(peer().health,'failed')
 assert.equal(peer().reason,peer().state)
 assert.equal(peer().paused,true)
 assert.equal(peer().state,'登录失效')
 assert.equal(peer().sleepUntil,undefined)
})

test('协议纠正仍失败时标记故障，即使错误文本包含 429',async t=>{
 const malformed=Object.assign(new Error('协议错误 429'),{protocol:true})
 const {peer,calls}=await setup(t,[malformed,malformed])
 assert.equal(calls(),2)
 assert.equal(peer().health,'failed')
 assert.equal(peer().reason,peer().state)
 assert.equal(peer().paused,true)
 assert.equal(peer().state,malformed.message)
 assert.equal(peer().credit,2)
 assert.equal(peer().sleepUntil,undefined)
})

test('冷却时手动追加次数立即回复，原定时器不再触发',async t=>{
 const {peer,advance,change,calls,events}=await setup(t,[limited])
 await change('resume')
 assert.equal(peer().cursor,1)
 assert.equal(peer().credit,1)
 assert.equal(peer().sleepUntil,undefined)
 assert.equal(peer().failures,undefined)
 events.push({seq:3,who:'提问者',op:'say',body:'等待同步的新问题'})
 await advance(60000)
 assert.equal(calls(),2)
 await change()
 assert.equal(calls(),3)
 assert.equal(peer().credit,0)
})

test('手动恢复立即重试并重置失败次数，手动排除取消重试',async t=>{
 const {peer,change,advance,calls}=await setup(t,[new Error('ECONNRESET'),limited])
 assert.equal(peer().health,'cooldown')
 assert.equal(peer().paused,false)
 await advance(10000)
 await change('resume')
 assert.equal(calls(),2)
 assert.equal(peer().failures,1)
 assert.equal(peer().sleepUntil,Date.now()+60000)
 await change('pause')
 assert.equal(peer().sleepUntil,undefined)
 assert.equal(peer().failures,undefined)
 await advance(60000)
 await change('resume')
 assert.equal(calls(),2)
})

test('超时只重试一次',async t=>{
 const {peer,advance,calls}=await setup(t,[timeout,timeout])
 await advance(60000)
 assert.equal(calls(),2)
 assert.equal(peer().health,'failed')
 assert.equal(peer().reason,peer().state)
 assert.equal(peer().paused,true)
 assert.equal(peer().state,timeout.message)
})

test('未知额度重置时间等待一小时，重启后已到期的成员在同步时恢复',async t=>{
 const {peer,advance,restart,change,calls}=await setup(t,[Object.assign(new Error('额度'),{code:'QUOTA'})])
 assert.equal(peer().sleepUntil,Date.now()+3600000)
 await restart()
 await advance(3600000)
 assert.equal(calls(),1)
 await change()
 assert.equal(calls(),2)
 assert.equal(peer().cursor,1)
})

test('冷却中重启，首次同步重新安排剩余等待时间',async t=>{
 const {peer,advance,restart,change,calls}=await setup(t,[limited])
 await advance(25000)
 await restart()
 await change()
 await advance(34999)
 assert.equal(calls(),1)
 await advance(1)
 assert.equal(calls(),2)
 assert.equal(peer().cursor,1)
})
