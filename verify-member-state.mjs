import assert from 'node:assert/strict'
import {test} from 'node:test'
import {setImmediate as flush} from 'node:timers/promises'
import {normalize,available,schedulable,label} from './src/members.mjs'

test('旧记录按优先级迁移，新记录忽略旧 paused 值',()=>{
 for(const [p,health,excluded] of [
   [{sleepUntil:100,unresolved:true,paused:true},'cooldown',false],
   [{unresolved:true,paused:true,state:'暂停'},'confirm',false],
   [{state:'升级后暂停',paused:true},'confirm',false],
   [{state:'权限已变更，请核对'},'confirm',false],
   [{paused:true,state:'登录失效'},'failed',false],
   [{paused:true,state:'暂停'},'ok',true],
   [{paused:false,state:'暂停'},'ok',false],
   [{},'ok',false]
 ]){
   const reason=['failed','confirm'].includes(health)?p.state:undefined
   assert.equal(normalize(p),p)
   assert.deepEqual([p.health,p.excluded,p.reason],[health,excluded,reason])
   const saved=structuredClone(p)
   p.paused=!p.paused
   assert.deepEqual(normalize(p),saved)
 }
})

test('排除优先，讨论按到期时间调度，研究和计划允许冷却',()=>{
 for(const excluded of [true,false]){
   for(const health of ['ok','cooldown','failed','confirm']){
     const p=normalize({excluded,health,sleepUntil:100,reason:'原因',state:'工作中'})
     const active=!excluded&&['ok','cooldown'].includes(health)
     assert.equal(p.paused,!active)
     assert.equal(available(p),active)
     assert.equal(schedulable(p,99),!excluded&&health==='ok')
     assert.equal(schedulable(p,100),active)
     const labels={ok:'工作中',cooldown:'冷却至 '+new Date(100).toTimeString().slice(0,5),failed:'故障：原因',confirm:'待确认：原因'}
     assert.equal(label(p,99),excluded?'已排除':labels[health])
   }
 }
})

const room='demo',member='工程师',key='members-v3'
const seat=(who,fields={})=>({room,who,runtime:'claude',role:'analyst',model:'opus',cursor:0,credit:2,...fields})
async function setup(t,initial,run){
 const {manager}=await import('./src/team.mjs')
 const db=new Map([[key,initial]]),events=[]
 const storage={get:k=>structuredClone(db.get(k)),set:(k,v)=>db.set(k,structuredClone(v))}
 function read(room,after,input){
   if(input?.op==='say')events.push({...input,seq:events.length+1})
   return {events:[...events],cursor:events.length,tasks:[]}
 }
 const team=manager({storage},read,run,async p=>p.model,{invoke:()=>new Promise(()=>{})})
 t.after(()=>team.drain())
 const change=(action,extra={})=>team.request({room,member,action,op:'read',...extra})
 async function post(){
   await change(undefined,{op:'say',body:'问题'})
   const end=performance.now()+30000
   while((await change('mcp-status')).busy){
     assert.ok(performance.now()<end,'等待模拟调用超时')
     await flush()
   }
 }
 return {db,change,post,peer:()=>db.get(key)[0]}
}

test('排除、启用、故障、待确认与冷却到期保留游标和次数规则',async t=>{
 let calls=0
 const errors=['登录失效','权限已变更','HTTP 429']
 const {peer,change,post}=await setup(t,[seat(member,{paused:false})],async()=>{
   const error=errors[calls++]
   if(error)throw Error(error)
   return {op:'pass'}
 })
 t.mock.timers.enable({apis:['Date','setTimeout'],now:1700000000000})
 await change('pause')
 assert.deepEqual([peer().excluded,peer().health,peer().paused],[true,'ok',true])
 await post()
 for(const [cursor,health] of [[1,'failed'],[2,'confirm'],[3,'cooldown']]){
   await change('resume')
   const p=peer()
   assert.deepEqual([p.excluded,p.health,p.paused,p.cursor,p.force,p.credit],[false,'ok',false,cursor,false,2])
   assert.equal(p.reason,undefined)
   assert.equal(calls,cursor-1)
   await post()
   assert.equal(peer().health,health)
   assert.equal(peer().excluded,false)
   assert.equal(peer().paused,health!=='cooldown')
   if(health!=='cooldown')assert.ok(peer().reason.startsWith(errors[cursor-1]))
 }
 assert.equal(peer().sleepUntil,Date.now()+60000)
 t.mock.timers.tick(60000)
 await flush()
 await change('mcp-status')
 assert.equal(calls,4)
 assert.equal(peer().health,'ok')
 assert.equal(peer().sleepUntil,undefined)
 assert.equal(peer().failures,undefined)
})

test('旧成员读写兼容，研究和计划均过滤故障、待确认与排除成员',async t=>{
 const {planRoster}=await import('./src/team.mjs')
 const {db,change}=await setup(t,[
   seat(member),seat('冷却',{sleepUntil:Date.now()+60000,paused:true}),
   seat('故障',{paused:true,state:'登录失效'}),seat('确认',{state:'升级后暂停'}),
   seat('排除',{paused:true,state:'暂停'})
 ],async()=>({op:'pass'}))
 await change('resume')
 const names=people=>people.map(p=>p.who).sort()
 const expected=[member,'冷却'].sort()
 assert.deepEqual(db.get(key).map(p=>p.paused),[false,false,true,true,true])
 assert.deepEqual(names(planRoster(db.get(key))),expected)
 await change('research',{body:'研究问题'})
 assert.deepEqual(names(db.get('research/v1/'+room).people),expected)
 await change('cancel-research')
 await change('mcp-research',{permission:(await change('mcp-status')).permission,body:'恢复后研究',resume:['故障','确认']})
 assert.deepEqual(names(db.get('research/v1/'+room).people),[...expected,'故障','确认'].sort())
 assert.deepEqual(db.get(key).map(p=>p.paused),[false,false,false,false,true])
})
