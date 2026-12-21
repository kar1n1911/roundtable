import {manager} from './src/team.mjs'
import {command,parseAction,correctionHint,conflictHint,discussionData} from './src/runtime.mjs'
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
 const routes=[],answers=['plan','research','unclear',null]
 const routing=manager(host,read,undefined,async p=>p.model,{invoke:async(p,rules,json,signal,workspace,permission)=>{
   routes.push({who:p.who,rules,goal:JSON.parse(json).goal,workspace,permission})
   const result=answers.shift()
   if(!result)throw Error('offline')
   return result
 }})
 try{
   const request={room:'routing',op:'read',action:'goal-route',goal:'添加测试'}
   const route=extra=>routing.request({...request,...extra})
   assert.deepEqual(await route(),{route:'research'})
   await route({action:'start',member:'claude',role:'analyst'})
   await route({action:'start',member:'chatgpt',model:'test',role:'architect'})
   await assert.rejects(route({op:'say'}),/单独提交/)
   await assert.rejects(route({goal:' '}),/单独提交/)
   assert.deepEqual(await route(),{route:'plan'})
   for(const goal of ['分析方案','不确定','调用失败'])assert.deepEqual(await route({goal}),{route:'research'})
   assert.equal(routes.length,4)
   assert.equal(routes[0].goal,request.goal)
   for(const call of routes){
     assert.equal(call.who,'chatgpt')
     assert.match(call.rules,/只读/)
     assert.ok(!call.workspace)
     assert.ok(!call.permission||call.permission==='read')
   }
   assert.equal(read(request.room).events.length,0)
 }finally{await routing.drain()}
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
  // Relaxed reply parsing: single backticks, surrounding prose, json fences, and braces/escaped quotes inside strings.
  assert.deepEqual(parseAction('`{"op":"say","body":"x"}`'),{op:'say',body:'x',id:0,note:''})
  assert.deepEqual(parseAction('说明文字：\n{"op":"say","body":"wrapped"}\n补充说明'),{op:'say',body:'wrapped',id:0,note:''})
  assert.deepEqual(parseAction('```json\n{"op":"say","body":"fenced"}\n```'),{op:'say',body:'fenced',id:0,note:''})
  assert.deepEqual(parseAction('前文 {"op":"say","body":"a {b} \\"c\\" \\\\\\"d\\\\\\""} 后文'),{op:'say',body:'a {b} "c" \\"d\\"',id:0,note:''})
  for(const bad of ['{"op":"say","body":"a"} {"op":"say","body":"b"}','前文 {"op":"pass"} 中间 {"op":"say","body":"x"}','没有对象的纯文本','123','[1,2]'])assert.throws(()=>parseAction(bad),e=>e.protocol===true,bad)
  assert.match(conflictHint({op:'approve',id:2,reason:'状态不对'}),/上轮动作未生效，请先核对任务状态/)
  assert.deepEqual(discussionData({room:'r',cursor:1},{project:'p',notes:[],events:[],tasks:[],conflict:{op:'approve',id:2,reason:'x'}}).conflict,{op:'approve',id:2,reason:'x'})
  assert.equal('conflict' in discussionData({room:'r',cursor:1},{project:'p',notes:[],events:[],tasks:[]}),false)
  const dir2=mkdtempSync(join(tmpdir(),'rt-team-retry-'))
  let stored2={},replies=[],seen=[],creditAt=[]
  const host2={storage:{get:async k=>structuredClone(stored2[k]),set:async(k,v)=>{stored2[k]=structuredClone(v)}}}
  const read2=(room,after=0,input={})=>act({who:'用户',...input,room,after},dir2)
  const m2=manager(host2,read2,async(p,board)=>{seen.push(board.correction);creditAt.push(stored2['members-v3'].find(x=>x.room===p.room&&x.who===p.who)?.credit);const r=replies.shift();return parseAction(typeof r==='function'?r():r??'{"op":"pass"}')},async p=>p.model)
  const settle=async()=>{for(let i=0;i<10;i++)await flush()}
  const member=room=>stored2['members-v3'].find(p=>p.room===room)
  try{
   const okSay='{"op":"say","body":"ok"}'
   for(const [name,list,paused,hint,expected] of [['retry-ok',['not json',okSay],false,/JSON/,2],['retry-ok-alias',['{"op":"claim"}',()=>'{"op":"claim","task":'+read2('retry-ok-alias').tasks[0].id+'}'],false,/任务编号/,3],['retry-ok-body',['{"op":"say"}',okSay],false,/内容/,2],['retry-fail',['not json','{"op":"say"'],true,/JSON/,2],['retry-fail-body',['{"op":"submit","id":1}','{"op":"say","body":"  "}'],true,/内容/,2]]){
    replies=list.slice();seen=[];creditAt=[]
    await m2.request({room:name,op:'read',member:'chatgpt',action:'start',model:'test'})
    await m2.request({room:name,op:'task',body:'check'})
    await settle()
    assert.equal(seen.length,expected,name+' 调用次数')
    assert.equal(seen[0],undefined,name+' 首次不带纠正提示')
    assert.match(seen[1],hint,name+' 重试带纠正提示')
    assert.equal(creditAt[0],creditAt[1],name+' 重试不额外扣次数')
    if(expected===3){assert.equal(seen[2],undefined,name+' 领取后立即续跑不带纠正提示');assert.equal(creditAt[2],creditAt[1]-1,name+' 领取后立即续跑消耗 1 次')}
    assert.equal(member(name).health,paused?'failed':'ok',name+' 健康状态')
    assert.equal(member(name).excluded,false)
    if(paused){assert.match(member(name).reason,hint,name+' 故障原因');assert.equal(member(name).credit,Math.min(2,creditAt[1]+1),name+' 失败退回本轮次数')}
   }
   assert.equal(read2('retry-ok').events.at(-1).body,'ok')
   assert.equal(read2('retry-ok-body').events.at(-1).body,'ok')
   assert.equal(read2('retry-ok-alias').tasks[0].owner,'chatgpt')
    assert.equal(member('retry-ok-alias').state,'空闲','别名领取不是领取冲突')
  }finally{await m2.drain();rmSync(dir2,{recursive:true,force:true})}
  // Board state conflict handling: no pause, credit spent, conflict delivered once then cleared.
  const dir3=mkdtempSync(join(tmpdir(),'rt-team-conflict-'))
  let stored3={},calls3=[]
  const host3={storage:{get:async k=>structuredClone(stored3[k]),set:async(k,v)=>{stored3[k]=structuredClone(v)}}}
  const read3=(room,after=0,input={})=>act({who:'用户',...input,room,after},dir3)
  const m3=manager(host3,read3,(p,board)=>new Promise(resolve=>calls3.push({p,board,resolve})),async p=>p.model)
  const member3=(r,who='claude')=>stored3['members-v3'].find(p=>p.room===r&&p.who===who)
  try{
   for(const op of ['approve','reject','submit']){
    calls3=[]
    const r='conflict-'+op
    const taskId=read3(r,0,{who:'用户',op:'task',body:'task-'+op}).tasks[0].id
    read3(r,0,{who:'other',op:'claim',id:taskId})
    if(op!=='submit')read3(r,0,{who:'other',op:'submit',id:taskId,body:'work'})
    await m3.request({room:r,op:'read',member:'claude',action:'start'})
    await settle()
    assert.equal(calls3.length,1,op+' 初始调用')
    if(op!=='submit')read3(r,0,{who:'reviewer',op:'approve',id:taskId})
    calls3[0].resolve(op==='approve'?{op,id:taskId}:{op,id:taskId,body:'detail'})
    await settle()
    const stateAfter=member3(r)
    assert.equal(stateAfter.health,'ok',op+' 冲突不算故障')
    assert.equal(stateAfter.excluded,false)
    assert.equal(stateAfter.credit,1,op+' 冲突扣除 1 次且不退还')
    assert.ok(stateAfter.state.startsWith('上轮动作冲突'),op+' state 应以上轮动作冲突开头')
    await m3.request({room:r,op:'say',body:'next'})
    await settle()
    assert.equal(calls3.length,2,op+' 下一轮调用')
    assert.equal(calls3[1].board.conflict?.op,op,op+' 传入 conflict.op')
    assert.equal(calls3[1].board.conflict?.id,taskId,op+' 传入 conflict.id')
    assert.ok(calls3[1].board.conflict?.reason,op+' 传入 conflict.reason')
    calls3[1].resolve({op:'pass'})
    await settle()
    await m3.request({room:r,op:'say',body:'after'})
    await settle()
    assert.equal(calls3.length,3,op+' 再下一轮调用')
    assert.equal(calls3[2].board.conflict,undefined,op+' 告知一次后清除 conflict')
    assert.equal('conflict' in calls3[2].board,false,op+' 再下一轮不含 conflict 字段')
    calls3[2].resolve({op:'pass'})
    await settle()
   }
  }finally{await m3.drain();rmSync(dir3,{recursive:true,force:true})}
  // Immediate follow-up after claim when credit > 0, and no extra call when credit === 0.
  const dir4=mkdtempSync(join(tmpdir(),'rt-team-claim-'))
  let stored4={},calls4=[]
  const host4={storage:{get:async k=>structuredClone(stored4[k]),set:async(k,v)=>{stored4[k]=structuredClone(v)}}}
  const read4=(room,after=0,input={})=>act({who:'用户',...input,room,after},dir4)
  const m4=manager(host4,read4,(p,board)=>new Promise(resolve=>calls4.push({p,board,resolve})),async p=>p.model)
  const member4=(r,who='chatgpt')=>stored4['members-v3'].find(p=>p.room===r&&p.who===who)
  try{
   await m4.request({room:'claim-fast',op:'read',member:'chatgpt',action:'start',model:'test'})
   const fastTaskId=(await m4.request({room:'claim-fast',op:'task',body:'do-it'})).tasks[0].id
   await settle()
   assert.equal(calls4.length,1)
   calls4[0].resolve({op:'claim',id:fastTaskId})
   await settle()
   assert.equal(calls4.length,2,'claim 成功且 credit > 0 时无需 tick 立即续跑')
   assert.equal(member4('claim-fast').credit,0)
   calls4[1].resolve({op:'submit',id:fastTaskId,body:'done'})
   await settle()
   assert.equal(read4('claim-fast').tasks[0].state,'review')
   calls4=[]
   await m4.request({room:'claim-zero',op:'read',member:'chatgpt',action:'start',model:'test'})
   await m4.request({room:'claim-zero',op:'say',body:'warmup'})
   await settle()
   assert.equal(calls4.length,1)
   calls4[0].resolve({op:'say',body:'hi'})
   await settle()
   assert.equal(member4('claim-zero').credit,1)
   const zeroTaskId=read4('claim-zero',0,{who:'用户',op:'task',body:'last-credit'}).tasks[0].id
   await m4.tick()
   await settle()
   assert.equal(calls4.length,2)
   assert.equal(member4('claim-zero').credit,0)
   calls4[1].resolve({op:'claim',id:zeroTaskId})
   await settle()
   assert.equal(read4('claim-zero').tasks[0].owner,'chatgpt')
   assert.equal(calls4.length,2,'credit 为 0 时 claim 成功不额外调用')
  }finally{await m4.drain();rmSync(dir4,{recursive:true,force:true})}
 console.log('PASS roles, selection, queue, pause, claims, submission, CLI flags and Orca Chat receipt')
}finally{await m.drain();rmSync(dir,{recursive:true,force:true})}
