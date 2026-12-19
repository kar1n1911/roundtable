import {manager} from './src/team.mjs'
import {command,parseAction,correctionHint} from './src/runtime.mjs'
import {chat} from './src/orca-chat.mjs'
import {act} from './src/core.mjs'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {setImmediate as flush} from 'node:timers/promises'
const dir=mkdtempSync(join(tmpdir(),'rt-team-'))
let stored={},calls=[]
const host={storage:{get:async k=>structuredClone(stored[k]),set:async(k,v)=>{stored[k]=structuredClone(v)}}}
const room='demo',read=(room,after=0,input={})=>act({who:'用户',...input,room,after},dir)
const m=manager(host,read,p=>new Promise(resolve=>calls.push({p,resolve})),async p=>p.model)
const change=(member,action,options={})=>m.request({room,op:'read',member,action,...options})
try{
 await change('chatgpt','start',{model:'test'})
 await change('claude','start',{role:'analyst'})
 await change('gemini','start',{session:'orca_session_id:12345678'})
 await m.request({room,op:'task',body:'check'})
 await Promise.all([m.tick(),m.tick()])
 assert.deepEqual(calls.map(x=>x.p.runtime),['oauth','claude','orca-chat'])
 assert.equal(calls[1].p.role,'analyst')
 await change('gemini','pause')
 calls[2].resolve({op:'say',body:'ignored'})
 for(const c of calls.slice(0,2))c.resolve({op:'claim',id:1})
 await flush()
 assert.equal(read(room).events.length,2)
 await m.tick()
 assert.equal(calls.length,4)
 calls[3].resolve({op:'submit',body:'proof',id:1})
 await flush()
 assert.equal(read(room).tasks[0].state,'review')
 assert.equal(command({runtime:'agy'},'role','input')[0],'agy')
 const c=command({runtime:'claude'},'role','input')
 assert.equal(c[1][c[1].indexOf('--system-prompt')+1],'role')
 assert.throws(()=>parseAction('{"op":"run"}'))
 let receipt
 const res=await chat('abcdefgh','role','{}',null,async ([op,id,text])=>{
   if(op==='show')return {kind:'chat',agent:'antigravity'}
   if(op==='send'){receipt=text.match(/RT-[0-9a-f-]+/)[0];return {requestId:'abc'}}
   if(op==='wait')return {outcome:'success'}
   return [JSON.stringify({receipt,op:'pass'})]
 })
   assert.equal(parseAction(res).op,'pass')
  // Reply tolerance: "task" is an alias for a missing "id", and one malformed reply gets a corrective retry.
  assert.equal(parseAction('{"op":"claim","task":3}').id,3)
  assert.equal(parseAction('{"op":"claim","id":2,"task":3}').id,2)
  assert.equal(parseAction('{"op":"say","body":"x","task":3}').id,0)
  assert.throws(()=>parseAction('{"op":"claim","id":"2","task":3}'),/缺少任务编号/)
  for(const bad of ['{"op":"say"}','{"op":"task","body":"  "}','{"op":"submit","id":1}','{"op":"reject","id":1,"body":5}'])assert.throws(()=>parseAction(bad),e=>e.protocol===true,bad)
  assert.match(correctionHint('x'),/不要重复执行/)
   for(const bad of ['{"op":"edit"}','{"op":"edit","path":"a.txt","before":""}','{"op":"edit","path":" ","before":"","after":"x"}'])assert.throws(()=>parseAction(bad,{mode:'workspace'}),e=>e.protocol===true,bad)
   assert.equal(parseAction('{"op":"edit","path":"a.txt","before":"","after":"x"}',{mode:'workspace'}).op,'edit')
  assert.throws(()=>parseAction('{"op":"claim"}'),/缺少任务编号/)
  assert.throws(()=>parseAction('{"op":"claim","task":"3"}'),/缺少任务编号/)
  const dir2=mkdtempSync(join(tmpdir(),'rt-team-retry-'))
  let stored2={},replies=[],seen=[],creditAt=[]
  const host2={storage:{get:async k=>structuredClone(stored2[k]),set:async(k,v)=>{stored2[k]=structuredClone(v)}}}
  const read2=(room,after=0,input={})=>act({who:'用户',...input,room,after},dir2)
  const m2=manager(host2,read2,async(p,board)=>{seen.push(board.correction);creditAt.push(stored2['members-v3'].find(x=>x.room===p.room&&x.who===p.who)?.credit);const r=replies.shift();return parseAction(typeof r==='function'?r():r??'{"op":"pass"}')},async p=>p.model)
  const settle=async()=>{for(let i=0;i<10;i++)await flush()}
  const member=room=>stored2['members-v3'].find(p=>p.room===room)
  try{
   const okSay='{"op":"say","body":"ok"}'
   for(const [name,list,paused,hint] of [['retry-ok',['not json',okSay],false,/JSON/],['retry-ok-alias',['{"op":"claim"}',()=>'{"op":"claim","task":'+read2('retry-ok-alias').tasks[0].id+'}'],false,/任务编号/],['retry-ok-body',['{"op":"say"}',okSay],false,/内容/],['retry-fail',['not json','{"op":"say"'],true,/JSON/],['retry-fail-body',['{"op":"submit","id":1}','{"op":"say","body":"  "}'],true,/内容/]]){
    replies=list.slice();seen=[];creditAt=[]
    await m2.request({room:name,op:'read',member:'chatgpt',action:'start',model:'test'})
    await m2.request({room:name,op:'task',body:'check'})
    await settle()
    assert.equal(seen.length,2,name+' 调用次数')
    assert.equal(seen[0],undefined,name+' 首次不带纠正提示')
    assert.match(seen[1],hint,name+' 重试带纠正提示')
    assert.equal(creditAt[0],creditAt[1],name+' 重试不额外扣次数')
    assert.equal(member(name).paused,paused,name+' 暂停状态')
    if(paused){assert.match(member(name).state,hint,name+' 暂停原因');assert.equal(member(name).credit,Math.min(2,creditAt[1]+1),name+' 失败退回本轮次数')}
   }
   assert.equal(read2('retry-ok').events.at(-1).body,'ok')
   assert.equal(read2('retry-ok-body').events.at(-1).body,'ok')
   assert.equal(read2('retry-ok-alias').tasks[0].owner,'chatgpt')
    assert.equal(member('retry-ok-alias').state,'空闲','别名领取不是领取冲突')
  }finally{await m2.drain();rmSync(dir2,{recursive:true,force:true})}
 console.log('PASS roles, selection, queue, pause, claims, submission, CLI flags and Orca Chat receipt')
}finally{await m.drain();rmSync(dir,{recursive:true,force:true})}
