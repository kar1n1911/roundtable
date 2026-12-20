// Each case replays a step the designer did by hand in earlier plan rounds and checks the scheduler now does it.
import assert from 'node:assert/strict'
import {createPlan,simulate,report,tick,forecast,MIN} from './src/scheduler.mjs'

const team=(codexLeft=100,reset=null)=>[
 {who:'Claude',runtime:'claude'},
 {who:'Codex',runtime:'codex',quota:{remaining:codexLeft,resetAt:reset}},
 {who:'Gemini',runtime:'agy',model:'gemini-3-pro'},
]
const tasks=[
 {id:'T1',title:'状态机设计',kind:'design'},
 {id:'T2',title:'实现调度',files:['src/a.mjs'],deps:['T1']},
 {id:'T3',title:'实现额度采集',files:['src/b.mjs']},
 {id:'T4',title:'更新文档',files:['README.md'],deps:['T2','T3']},
]
const approve=a=>a.op==='review'?{approved:true}:{}
const starts=(sim,re)=>sim.state.log.filter(l=>re.test(l.text))

// 1. Manual staffing → automatic. No roles given, kinds inferred from files.
{
 const p=createPlan({tasks,members:team()})
 assert.deepEqual(p.staffing.design,['Claude'])
 assert.deepEqual(p.staffing.implement,['Codex'])
 assert.deepEqual(p.staffing.docs,['Gemini'])
 assert.equal(p.tasks.find(t=>t.id==='T4').kind,'docs')
}
// Explicit owners stay pinned. Only an independent reviewer can override company preference.
for(const [roles,expected] of [
 [['审查员'],'审查员'],
 [[], 'codex'],
 [['claude'],'codex'],
 [['审查员','codex'],'codex']
]){
 const members=['claude','审查员','codex'].map(who=>({
   who,runtime:who==='codex'?'codex':'claude',role:roles.includes(who)?'reviewer':'analyst'
 }))
 const plan=createPlan({tasks:[{...tasks[2],owner:'claude'}],members})
 assert.deepEqual(plan.staffing.implement,['codex'])
 const {state}=simulate(plan,{outcome:approve})
 assert.equal(state.status,'done')
 assert.equal(state.tasks[0].worker,'claude')
 assert.equal(state.tasks[0].reviewer,expected)
}
// 2. Waves and claim calls → dispatch as soon as deps and a member are free; reviewers from another company.
{
 const sim=simulate(createPlan({tasks,members:team()}),{outcome:approve})
 assert.equal(sim.state.status,'done')
 const at=id=>starts(sim,new RegExp('^分配 '+id+' '))[0].at
 assert.equal(at('T1'),0);assert.equal(at('T3'),0)
 const t1done=sim.state.log.find(l=>l.text==='T1 复核通过，已集成').at
 assert.equal(at('T2'),t1done,'T2 starts the moment T1 integrates')
 const company={Claude:'a',Codex:'o',Gemini:'g'}
 for(const t of sim.state.tasks)assert.notEqual(company[t.worker],company[t.reviewer],t.id+' cross-company review')
 assert.match(forecast(sim),/预计 \d+ 分钟完成 4 个任务/)
}
// 3. Checking quota and wrapping up by hand → pacing. Codex at 40%: one task, then no new work below the 25% line,
//    no shuffling to Claude, resume after the reset.
{
 const many=[1,2,3].map(i=>({id:'I'+i,title:'实现 '+i,files:['src/'+i+'.mjs']}))
 const sim=simulate(createPlan({tasks:many,members:team(40,120*MIN)}),{outcome:approve})
 assert.equal(sim.state.status,'done')
 const impl=starts(sim,/^分配 I\d → /)
 assert.ok(impl.every(l=>/Codex/.test(l.text)),'implementation stays with Codex')
 assert.equal(impl.filter(l=>l.at<120*MIN).length,1)
 assert.ok(sim.state.log.some(l=>/低于保留线不开新任务/.test(l.text)))
 assert.ok(impl.filter(l=>l.at>=120*MIN).length===2)
}
// 4. Plan 32: Codex quota ran out mid-task and counted as a rejection → remedy. The task moves on once, not rejected.
{
 let hit=false
 const sim=simulate(createPlan({tasks:[tasks[2]],members:team()}),{outcome:a=>{
   if(a.op==='implement'&&a.who==='Codex'&&!hit){hit=true;return {error:{class:'quota',resetAt:300*MIN}}}
   return approve(a)
 }})
 const t=sim.state.tasks[0]
 assert.equal(t.state,'integrated');assert.equal(t.attempts,0)
 assert.equal(t.worker,'Claude')
 assert.ok(starts(sim,/^分配 T3.*补救/).length===1)
}
// 5. Third and fourth agy retries of T4 → two rejections escalate to a redesign that splits the task; dependents follow.
{
 const plan=createPlan({tasks:[{id:'A',title:'大改',files:['src/x.mjs']},{id:'B',title:'文档',files:['README.md'],deps:['A']}],members:team()})
 const sim=simulate(plan,{outcome:a=>{
   if(a.op==='review'&&a.task==='A')return {approved:false,reason:'边界未处理'}
   if(a.op==='redesign')return {tasks:[{id:'A1',title:'前半',files:['src/x.mjs']},{id:'A2',title:'后半',files:['src/y.mjs'],deps:['A1']}]}
   return approve(a)
 }})
 assert.equal(sim.state.status,'done')
 const A=sim.state.tasks.find(t=>t.id==='A')
 assert.equal(A.state,'replaced')
 assert.equal(starts(sim,/^分配 A → /).length,2,'original plus one repair, never a third')
 assert.deepEqual(sim.state.tasks.find(t=>t.id==='B').deps,['A1','A2'])
 assert.match(starts(sim,/^重新设计 A/)[0].text,/Claude/)
}
// 6. Only a redesigned task failing twice reaches the user, as one question; unrelated work still finishes.
{
 const plan=createPlan({tasks:[{id:'A',title:'难题',files:['src/x.mjs']},{id:'C',title:'无关',files:['src/z.mjs']}],members:team()})
 const sim=simulate(plan,{outcome:a=>{
   if(a.op==='review'&&/^A/.test(a.task))return {approved:false,reason:'仍不对'}
   if(a.op==='redesign')return {tasks:[{id:'A1',title:'改写',files:['src/x.mjs']}]}
   return approve(a)
 }})
 assert.equal(sim.state.status,'needs-decision')
 assert.equal(sim.state.tasks.find(t=>t.id==='C').state,'integrated')
 const A1=sim.state.tasks.find(t=>t.id==='A1')
 assert.equal(A1.state,'needs-user');assert.match(A1.question,/放弃该任务/)
 report(sim.state,{type:'decide',task:'A1',choice:'drop'},sim.end)
 tick(sim.state,sim.end)
 assert.equal(sim.state.status,'done')
}
// 7. Backend crashes ended plans as blocked and I re-drafted from HEAD → restart resumes, integrated work kept.
{
 const sim=simulate(createPlan({tasks,members:team()}),{outcome:approve,events:[{at:9*MIN,type:'restart'}]})
 assert.equal(sim.state.status,'done')
 assert.ok(sim.state.log.some(l=>/后台重启/.test(l.text)))
 assert.ok(sim.state.tasks.every(t=>t.state==='integrated'))
}
// Restart requeues only the in-flight implementation and preserves the pending user decision.
{
 const s=createPlan({tasks:[tasks[2],{id:'C',files:['src/z.mjs'],owner:'Claude'}],members:team()})
 const [blocked,other]=s.tasks
 const [first]=tick(s,0).filter(a=>a.task===blocked.id)
 const question='缺少输入文件'
 report(s,{...first,type:'done',error:{class:'fatal',exhausted:true,message:question}},1)
 assert.equal(blocked.state,'needs-user')
 assert.equal(blocked.question,question)
 assert.equal(other.state,'implementing')
 const before=structuredClone(blocked)
 report(s,{type:'restart'},2)
 assert.deepEqual(s.tasks[0],before)
 assert.equal(other.state,'ready')
 assert.equal(other.running,undefined)
 const {state,end}=simulate(s,{start:2,outcome:a=>{
   assert.equal(a.task,other.id)
   return approve(a)
 }})
 assert.deepEqual(state.tasks[0],before)
 assert.equal(state.tasks[1].state,'integrated')
 assert.equal(state.status,'needs-decision')
 report(state,{type:'decide',task:blocked.id,choice:'drop'},end)
 assert.deepEqual(tick(state,end),[])
 assert.equal(state.tasks[0].state,'dropped')
 assert.equal(state.status,'done')
}
// 8. Transient errors paused the member until I resumed it → back off and retry the same member.
{
 let n=0
 const sim=simulate(createPlan({tasks:[tasks[2]],members:team()}),{outcome:a=>a.op==='implement'&&n++<2?{error:{class:'transient'}}:approve(a)})
 assert.equal(sim.state.status,'done')
 assert.ok(starts(sim,/^分配 T3 → /).every(l=>/Codex/.test(l.text)))
 assert.equal(starts(sim,/分钟后由 Codex 重试/).length,2)
}
// A cooldown permits one final attempt. An exhausted executor gets no extra attempts.
for(const exhausted of [false,true]){
 const calls=[]
 const plan=createPlan({tasks:[tasks[2]],members:team()})
 const {state}=simulate(plan,{maxSteps:12,outcome:(a,s,now)=>{
   calls.push(now)
   return {minutes:0,error:{class:'transient',message:'HTTP 429',exhausted}}
 }})
 assert.deepEqual(calls,exhausted?[0]:[0,MIN,4*MIN,14*MIN])
 assert.equal(state.status,'needs-decision')
 assert.equal(state.tasks[0].state,'needs-user')
 assert.equal(state.tasks[0].question,'HTTP 429')
 assert.equal(state.wakeAt,null)
}
// A pinned owner can request a prerequisite without consuming a repair.
{
 const s=createPlan({tasks:[{id:'P',owner:'Claude',files:['a','b']}],members:team()})
 const [first]=tick(s,0)
 assert.equal(first.who,'Claude')
 const child={id:'Sub1',files:['b'],owner:'Claude'}
 report(s,{...first,type:'done',defer:{files:['a'],deps:['Sub1'],child}},1)
 assert.equal(s.tasks[0].attempts,0)
 assert.equal(s.tasks[0].state,'pending')
 assert.deepEqual(s.tasks[0].files,['a'])
 const sim=simulate(s,{start:1,outcome:approve})
 assert.equal(sim.state.status,'done')
 assert.equal(sim.state.tasks[0].worker,'Claude')
 assert.equal(sim.state.tasks[0].attempts,0)
}
// Fatal failures exclude only the failing seat. Exhaustion stops instead of looping.
{
 const s=createPlan({tasks:[tasks[2]],members:team()})
 const sim=simulate(s,{outcome:a=>a.op==='review'?{error:{class:'fatal',message:'offline'}}:{}})
 assert.equal(sim.state.status,'needs-decision')
 assert.match(sim.state.tasks[0].question,/offline/)
 assert.deepEqual(sim.state.tasks[0].reviewExcluded,['Claude','Gemini'])
 assert.equal(sim.state.tasks[0].attempts,0)
}
// Task checks stop immediately. A member failure survives reassignment until success or user retry.
{
 const s=createPlan({tasks:[tasks[2]],members:team()})
 const fail=(now,message,exhausted)=>{
   const [action]=tick(s,now)
   report(s,{...action,type:'done',error:{class:'fatal',message,exhausted}},now)
 }
 const t=s.tasks[0]
 fail(0,'上下文太大，请拆分任务',true)
 assert.equal(t.state,'needs-user')
 assert.deepEqual(t.excluded,[])
 assert.equal(t.question,'上下文太大，请拆分任务')
 report(s,{type:'decide',task:t.id,choice:'retry'},1)
 const first='登录失败'+'x'.repeat(1000)
 fail(2,first,false)
 fail(3,'模型不可用',false)
 fail(4,'权限不足'+'y'.repeat(1000),false)
 assert.equal(t.state,'needs-user')
 assert.ok(t.question.startsWith(first))
 assert.match(t.question,/Claude：模型不可用\nGemini：权限不足/)
 assert.ok(t.question.length<=1500)
 report(s,{type:'decide',task:t.id,choice:'retry'},5)
 fail(31*MIN,'缺少输入文件',true)
 assert.equal(t.question,'缺少输入文件')
}
// Redesign observes the same retry deadline as other actions.
{
 let attempts=0
 const sim=simulate(createPlan({tasks:[tasks[2]],members:team()}),{outcome:a=>{
   if(a.op==='redesign'&&!attempts++)return {error:{class:'transient'},minutes:0}
   return {}
 }})
 const designs=starts(sim,/^重新设计 T3/)
 assert.equal(designs.length,2)
 assert.equal(designs[1].at-designs[0].at,MIN)
 assert.equal(sim.state.status,'needs-decision')
}
// The executor has already consumed or ruled out a same-directory continuation.
for(const stage of ['implement','review']){
 const s=createPlan({tasks:[tasks[2]],members:team()})
 const sim=simulate(s,{outcome:a=>a.op===stage?{error:{class:'timeout',message:'调用超时',exhausted:true}}:approve(a)})
 assert.equal(sim.state.status,'needs-decision')
 assert.equal(sim.state.tasks[0].question,'调用超时')
 assert.equal(sim.state.wakeAt,null)
 assert.equal(starts(sim,/^分配 T3/).length,1)
}
console.log('PASS scheduler dispatch, escalation, recovery and retry limits')
