import test,{describe} from 'node:test'
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdtempSync,mkdirSync,readFileSync,realpathSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {setTimeout as delay} from 'node:timers/promises'
import {removeTree} from './fixtures.mjs'
import {resolveCommand,searchPath,withEnv} from '../src/platform.mjs'
import {planner} from '../src/plan/plans.mjs'
import {dispatch,gateSummary} from '../src/plan/build.mjs'
import {createPlan,simulate,report,tick,forecast,MIN,companyOf,costIn} from '../src/plan/scheduler.mjs'

// Each case replays a step the designer did by hand in earlier plan rounds and checks the scheduler now does it.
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
test('infer staffing from task kinds and files',()=>{
 const p=createPlan({tasks,members:team()})
 assert.deepEqual(p.staffing.design,['Claude'])
 assert.deepEqual(p.staffing.implement,['Codex'])
 assert.deepEqual(p.staffing.docs,['Gemini'])
 assert.equal(p.tasks.find(t=>t.id==='T4').kind,'docs')
})
// Explicit owners stay pinned. Only an independent reviewer can override company preference.
for(const [roles,expected] of [
 [['审查员'],'审查员'],
 [[], 'codex'],
 [['claude'],'codex'],
 [['审查员','codex'],'codex']
])test('pinned worker with reviewers '+JSON.stringify(roles),()=>{
 const members=['claude','审查员','codex'].map(who=>({
   who,runtime:who==='codex'?'codex':'claude',role:roles.includes(who)?'reviewer':'analyst'
 }))
 const plan=createPlan({tasks:[{...tasks[2],owner:'claude'}],members})
 assert.deepEqual(plan.staffing.implement,['codex'])
 const {state}=simulate(plan,{outcome:approve})
 assert.equal(state.status,'done')
 assert.equal(state.tasks[0].worker,'claude')
 assert.equal(state.tasks[0].reviewer,expected)
})
// 2. Waves and claim calls → dispatch as soon as deps and a member are free; reviewers from another company.
test('dispatch as dependencies integrate with cross-company review',()=>{
 const sim=simulate(createPlan({tasks,members:team()}),{outcome:approve})
 assert.equal(sim.state.status,'done')
 const at=id=>starts(sim,new RegExp('^分配 '+id+' '))[0].at
 assert.equal(at('T1'),0);assert.equal(at('T3'),0)
 const t1done=sim.state.log.find(l=>l.text==='T1 复核通过，已集成').at
 assert.equal(at('T2'),t1done,'T2 starts the moment T1 integrates')
 const company={Claude:'a',Codex:'o',Gemini:'g'}
 for(const t of sim.state.tasks)assert.notEqual(company[t.worker],company[t.reviewer],t.id+' cross-company review')
 assert.match(forecast(sim),/预计 \d+ 分钟完成 4 个任务/)
})
test('whoever wrote the checks implements only when nobody else can',()=>{
 const members=['one','two'].map(who=>({who,runtime:'codex',role:'engineer'}))
 const checked=[{id:'T1',title:'实现',files:['src/a.mjs'],checks:[{}]}]
 const worker=options=>simulate(createPlan({tasks:checked,members,...options}),{outcome:approve}).state.tasks[0].worker
 assert.equal(worker({}),'one')
 assert.equal(worker({author:'one'}),'two')
 assert.equal(worker({author:'one',tasks:[{...checked[0],owner:'one'}]}),'one')
})
// 3. Checking quota and wrapping up by hand → pacing. The reserve is checked once against the whole plan; once the plan
//    has started its own tasks are work in hand and only stop at the floor. No shuffling to Claude either way.
test('pace implementation until quota resets',()=>{
 const many=[1,2,3].map(i=>({id:'I'+i,title:'实现 '+i,files:['src/'+i+'.mjs']}))
 // Codex at 40%: the whole plan needs 24, which would cut into the reserve, so nothing starts before the reset.
 const sim=simulate(createPlan({tasks:many,members:team(40,120*MIN)}),{outcome:approve})
 assert.equal(sim.state.status,'done')
 const impl=starts(sim,/^分配 I\d → /)
 assert.ok(impl.every(l=>/Codex/.test(l.text)),'implementation stays with Codex')
 assert.equal(impl.filter(l=>l.at<120*MIN).length,0)
 assert.ok(sim.state.log.some(l=>/整轮预计 24%，低于保留线不开新任务/.test(l.text)))
 assert.equal(impl.length,3)
 // Codex at 60%: the plan fits above the reserve and runs to the end without waiting.
 const fits=simulate(createPlan({tasks:many,members:team(60,120*MIN)}),{outcome:approve})
 assert.equal(starts(fits,/^分配 I\d → /).filter(l=>l.at<120*MIN).length,3)
 assert.ok(!fits.state.log.some(l=>/低于/.test(l.text)))
})
test('started plans finish down to the floor',()=>{
 const two=[{id:'I1',title:'实现 1',files:['src/1.mjs']},{id:'I2',title:'实现 2',files:['src/2.mjs'],deps:['I1']}]
 const heavy=used=>a=>a.op==='implement'&&a.task==='I1'?{used}:approve(a)
 // 45% covers the plan's 16 above the reserve. I1 then costs 25: I2 still clears the 10% floor and runs at once.
 const near=simulate(createPlan({tasks:two,members:team(45,120*MIN)}),{outcome:heavy(25)})
 assert.ok(starts(near,/^分配 I2 → Codex/).every(l=>l.at<120*MIN))
 assert.ok(!near.state.log.some(l=>/低于/.test(l.text)))
 // I1 costs 30 instead: I2 would end below the floor, so the plan pauses until the reset.
 const low=simulate(createPlan({tasks:two,members:team(45,120*MIN)}),{outcome:heavy(30)})
 assert.equal(low.state.status,'done')
 assert.ok(low.state.log.some(l=>/I2 等待：Codex 剩余 15%，低于计划内底线 10%，暂停计划/.test(l.text)))
 assert.ok(starts(low,/^分配 I2 → Codex/).every(l=>l.at>=120*MIN))
 // A plan larger than the reserve allows still starts on a nearly fresh window.
 const big=[1,2,3,4,5,6,7,8,9,10].map(i=>({id:'B'+i,title:'实现 '+i,files:['src/b'+i+'.mjs']}))
 const fresh=simulate(createPlan({tasks:big,members:team(95,120*MIN)}),{outcome:approve})
 assert.ok(starts(fresh,/^分配 B1 → Codex/)[0].at<MIN)
})
// Plan 47: Codex had 30% of its weekly window left, but the five-hour cost of 8 was charged against it and R1 waited
// three days. A weekly-bound reading charges a fifth, so work starts; a five-hour-bound reading still paces.
test('charge weekly-bound quota a fifth of the five-hour cost',()=>{
 const one=[{id:'I1',title:'实现 1',files:['src/1.mjs']}]
 const weekly=simulate(createPlan({tasks:one,members:team(30,3*24*60*MIN)}),{outcome:approve})
 assert.equal(weekly.state.status,'done')
 const first=starts(weekly,/^分配 I1 → /)[0]
 assert.ok(first&&first.at<60*MIN&&/Codex/.test(first.text),'weekly-bound Codex starts right away')
 assert.ok(!weekly.state.log.some(l=>/低于保留线/.test(l.text)))
 assert.equal(weekly.state.members.find(m=>m.who==='Codex').quota.remaining,30-costIn({profile:{cost:{implement:8}},quota:{resetAt:Infinity}},'implement',0),'implementation charged 2 of the weekly window, review went to Claude')
 const hourly=simulate(createPlan({tasks:one,members:team(30,120*MIN)}),{outcome:approve})
 assert.ok(hourly.state.log.some(l=>/低于保留线不开新任务/.test(l.text)),'five-hour-bound Codex still waits')
})
// 4. Plan 32: Codex quota ran out mid-task and counted as a rejection → remedy. The task moves on once, not rejected.
test('reassign quota failures without a rejection',()=>{
 let hit=false
 const sim=simulate(createPlan({tasks:[tasks[2]],members:team()}),{outcome:a=>{
   if(a.op==='implement'&&a.who==='Codex'&&!hit){hit=true;return {error:{class:'quota',resetAt:300*MIN}}}
   return approve(a)
 }})
 const t=sim.state.tasks[0]
 assert.equal(t.state,'integrated');assert.equal(t.attempts,0)
 assert.equal(t.worker,'Claude')
 assert.ok(starts(sim,/^分配 T3.*补救/).length===1)
})
// 5. Third and fourth agy retries of T4 → two rejections escalate to a redesign that splits the task; dependents follow.
test('split rejected tasks and redirect dependencies',()=>{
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
})
// 6. Only a redesigned task failing twice reaches the user, as one question; unrelated work still finishes.
test('escalate failed redesign and finish unrelated tasks',()=>{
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
})
// 7. Backend crashes ended plans as blocked and I re-drafted from HEAD → restart resumes, integrated work kept.
test('restart preserves integration',()=>{
 const sim=simulate(createPlan({tasks,members:team()}),{outcome:approve,events:[{at:9*MIN,type:'restart'}]})
 assert.equal(sim.state.status,'done')
 assert.ok(sim.state.log.some(l=>/后台重启/.test(l.text)))
 assert.ok(sim.state.tasks.every(t=>t.state==='integrated'))
})
// Restart requeues only the in-flight implementation and preserves the pending user decision.
test('restart preserves decisions and requeues active work',()=>{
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
})
// 8. Transient errors paused the member until I resumed it → back off and retry the same member.
test('retry transient errors on the same member',()=>{
 let n=0
 const sim=simulate(createPlan({tasks:[tasks[2]],members:team()}),{outcome:a=>a.op==='implement'&&n++<2?{error:{class:'transient'}}:approve(a)})
 assert.equal(sim.state.status,'done')
 assert.ok(starts(sim,/^分配 T3 → /).every(l=>/Codex/.test(l.text)))
 assert.equal(starts(sim,/分钟后由 Codex 重试/).length,2)
})
// A cooldown permits one final attempt. An exhausted executor gets no extra attempts.
for(const exhausted of [false,true])test('transient retry exhausted='+exhausted,()=>{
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
})
// A pinned owner can request a prerequisite without consuming a repair.
test('defer pinned work without spending a repair',()=>{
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
})
// Fatal failures exclude only the failing seat. Exhaustion stops instead of looping.
test('exclude failed reviewers until exhausted',()=>{
 const s=createPlan({tasks:[tasks[2]],members:team()})
 const sim=simulate(s,{outcome:a=>a.op==='review'?{error:{class:'fatal',message:'offline'}}:{}})
 assert.equal(sim.state.status,'needs-decision')
 assert.match(sim.state.tasks[0].question,/offline/)
 assert.deepEqual(sim.state.tasks[0].reviewExcluded,['Claude','Gemini'])
 assert.equal(sim.state.tasks[0].attempts,0)
})
// Task checks stop immediately. A member failure survives reassignment until success or user retry.
test('distinguish task errors from member failures',()=>{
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
})
// Redesign observes the same retry deadline as other actions.
test('respect redesign retry deadline',()=>{
 let attempts=0
 const sim=simulate(createPlan({tasks:[tasks[2]],members:team()}),{outcome:a=>{
   if(a.op==='redesign'&&!attempts++)return {error:{class:'transient'},minutes:0}
   return {}
 }})
 const designs=starts(sim,/^重新设计 T3/)
 assert.equal(designs.length,2)
 assert.equal(designs[1].at-designs[0].at,MIN)
 assert.equal(sim.state.status,'needs-decision')
})
// The executor has already consumed or ruled out a same-directory continuation.
for(const stage of ['implement','review'])test('exhausted timeout during '+stage,()=>{
 const s=createPlan({tasks:[tasks[2]],members:team()})
 const sim=simulate(s,{outcome:a=>a.op===stage?{error:{class:'timeout',message:'调用超时',exhausted:true}}:approve(a)})
 assert.equal(sim.state.status,'needs-decision')
 assert.equal(sim.state.tasks[0].question,'调用超时')
 assert.equal(sim.state.wakeAt,null)
 assert.equal(starts(sim,/^分配 T3/).length,1)
})

describe('reviewer selection',()=>{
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
 test('prefer independent company',()=>assert.equal(reviewer(worker,peer,external,member('G','agy')),'X'))
 test('prefer local to same company',()=>assert.equal(reviewer(worker,peer,member('L','local')),'L'))
 test('fall back to peer',()=>assert.equal(reviewer(worker,peer),'A'))
 test('allow solo review',()=>assert.equal(reviewer(worker),'W'))
 for(const [runtime,model,same] of [
  ['agy','gpt-5','oauth'],['agy','claude-opus','claude'],['agy','','agy'],['oauth','','codex']
 ])test('company matching for '+runtime+' '+(model||'default'),()=>{
  assert.equal(reviewer(member('W',runtime,model),member('A',same),member('L','local')),'L')
 })
 // A busy external review seat takes priority over an idle unstaffed peer.
 test('wait for the busy external reviewer',()=>{
  const state=createPlan({tasks:[{id:'T',files:['a'],owner:'W'}],members:[worker,peer,external,member('G','agy')]})
  tick(state,0)
  report(state,{type:'done',task:'T',who:'W'},1)
  state.members[2].running=1
  assert.deepEqual(tick(state,1),[])
  state.members[2].running=0
  assert.equal(tick(state,2)[0].who,'X')
 })
})

describe('planner dispatch',()=>{
 const exec=promisify(execFile)
 const people=['codex','codex','claude'].map((runtime,i)=>({who:'M'+i,runtime,role:'engineer'}))
 const task=(id,extra={})=>({id,title:id,acceptance:'ok',files:[id+'.mjs'],deps:[],inputs:[],...extra})
 const files=(t,value='ok')=>({files:t.files.map(path=>({path,content:'export default '+JSON.stringify(value)+'\n'}))})
 const approved={approved:true,reason:'ok'}

 async function dispatchRepo(t){
  const dir=realpathSync(mkdtempSync(join(tmpdir(),'rt-dispatch-')))
  const root=join(dir,'repo'),home=join(dir,'home')
  const changes={HOME:home,USERPROFILE:home,GIT_CONFIG_GLOBAL:join(home,'.gitconfig'),
    GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_COUNT:'0',ROUNDTABLE_USAGE_PROBE:'0'}
  const previous=Object.keys(changes).map(key=>[key,process.env[key]])
  t.after(async()=>{
    for(const [key,value] of previous){
      if(value===undefined)delete process.env[key]
      else process.env[key]=value
    }
    await removeTree(dir)
  })
  mkdirSync(home)
  mkdirSync(root)
  Object.assign(process.env,changes)
  const path=searchPath()
  async function git(...args){
    const [exe,argv]=resolveCommand('git',['-c','user.name=Verify','-c','user.email=verify@localhost',...args],path)
    await exec(exe,argv,{cwd:root,windowsHide:true,env:withEnv(process.env,{PATH:path})})
  }
  await git('init','-q','-b','main')
  writeFileSync(join(root,'.gitignore'),'runs/\n')
  writeFileSync(join(root,'gate.test.mjs'),`import test from 'node:test'
 import {existsSync,readFileSync} from 'node:fs'
 import assert from 'node:assert/strict'
 test('combined changes',()=>{
   const bad=f=>existsSync(f)&&readFileSync(f,'utf8').includes('bad')
   assert.ok(!(bad('X.mjs')&&bad('Y.mjs')),'incompatible pair')
 })`)
  await git('add','.')
  await git('commit','-qm','base')
  return root
 }

 async function runPlan(t,room,tasks,respond,coordinator='',readUsage=async()=>null,{onSave,...extra}={}){
  const root=await dispatchRepo(t)
  const records=new Map(),calls=[]
  const quotas=[]
  const storage={get:k=>structuredClone(records.get(k)),set:(k,v)=>{
    if(v?.quota)quotas.push({run:v.quota.source,task:v.tasks?.find(t=>t.quota)?.quota?.source})
    onSave?.(k,v)
    records.set(k,structuredClone(v))
  }}
  const ask=async(member,hint,data,signal,workspace)=>{
    const {op,task}=data
    calls.push({op,who:member.who,id:task?.id})
    return respond(member,data,storage.get('plan/'+room),workspace,signal)
  }
  const p=planner(storage,{ask,root:join(root,'runs'),readUsage,...extra})
  try{
    const json=JSON.stringify({goal:room,tasks,coordinator})
    const draft=await p.control({room,version:0,action:'plan-draft',repo:root,test:'node',json},people)
    await p.control({room,version:1,action:'plan-approve',hash:draft.hash},people)
    const end=Date.now()+120000
    while(p.busy(room)&&Date.now()<end)await delay(20)
    assert.ok(!p.busy(room),room+' did not finish')
    const run=p.get(room)
    assert.equal(calls.filter(c=>['claim','assign'].includes(c.op)).length,0)
    for(const review of calls.filter(c=>c.op==='review')){
      const worker=run.tasks.find(t=>t.id===review.id).worker
      const company=who=>companyOf(people.find(p=>p.who===who))
      assert.notEqual(company(worker),company(review.who))
    }
    return {run,calls,quotas}
  }finally{await p.close()}
 }

 // Exercise the real dispatch guard without starting a CLI.
 test('reject oversized context',async t=>{
   const {run,calls}=await runPlan(t,'context',[task('Budget')],(member,data)=>
     dispatch(member,'',{...data,goal:'x'.repeat(105000)}))
   assert.equal(run.status,'blocked')
   assert.equal(run.error,'上下文太大，请拆分任务')
   assert.equal(run.sched.tasks[0].state,'needs-user')
   assert.deepEqual(run.sched.tasks[0].excluded,[])
   assert.equal(calls.length,1)
 })
 test('collect member errors',async t=>{
   const {run,calls}=await runPlan(t,'member-errors',[task('Fault',{owner:'M0'})],member=>{
     throw Error(member.who+' 调用失败')
   })
   assert.equal(run.status,'blocked')
   assert.deepEqual(calls.map(c=>c.who),['M0','M1','M2'])
   assert.equal(run.error,run.sched.tasks[0].question)
   assert.match(run.error,/^M0 调用失败.*M1 调用失败.*M2 调用失败/s)
 })
 test('summarize failing gates',()=>{
   const output=['  ✖ verify-first.mjs (20ms)','✔ verify-pass.mjs',
     '\x1b[31m✖ verify-second.mjs\x1b[0m','✖ verify-first.mjs',
     'x'.repeat(3000),'last detail'].join('\r\n')
   for(const limit of [1000,2500]){
     assert.equal(gateSummary(output,limit),'失败脚本：verify-first.mjs、verify-second.mjs\n'+output.slice(-limit))
   }
   assert.match(gateSummary('    not ok 3 - verify-tap.mjs\n'),/^失败脚本：verify-tap\.mjs\n/)
 })

 // A pinned task can finish on the reserve. Its unpinned successor must wait for Codex.
 test('wait for quota reset after pinned work',async t=>{
   const initial={remaining:15,resetAt:null}
   const starts=[]
   let reviewed=false,resetAt,debit
   const readUsage=(member,{now})=>{
     if(member.runtime!=='codex')return null
     if(!reviewed)return initial
     resetAt??=now+250
     // A timer may wake a millisecond early. Report the reset slightly ahead so the sample taken then is not stale.
     return now>=resetAt-50?{remaining:100,resetAt:null}:{remaining:15,resetAt}
   }
   const {run}=await runPlan(t,'usage',[task('First',{owner:'M0'}),task('Next',{deps:['First']})],
     (p,{op,task:t},saved)=>{
       if(op==='review'){
         if(t.id==='First'){
           debit=saved.sched.members.find(m=>m.who==='M0').quota.remaining
           reviewed=true
         }
         return approved
       }
       starts.push([t.id,p.runtime,saved.usage[p.who].remaining,Date.now()])
       return files(t)
     },'',readUsage)
   assert.equal(run.status,'done',run.error)
   assert.equal(debit,7)
   assert.deepEqual(starts.map(s=>s.slice(0,3)),[['First','codex',15],['Next','codex',100]])
   assert.ok(run.sched.log.some(e=>e.text.includes('Next 等待')&&e.text.includes('15%')))
   assert.ok(starts[1][3]>=resetAt-50)
   assert.ok(run.usage.M0.at>=resetAt-50)
   assert.ok(!run.usage.M2)
 })

 // Debits are estimates. While held back by the reserve, the plan re-reads real quota instead of sleeping until the reset,
 // and meanwhile the run and the waiting task carry a reserve notice for the page.
 test('recheck reserve and clear notices',async t=>{
   // Real quota recovers only once the page has shown the reserve notice, so the wait is observed however slow the machine is.
   const resetAt=Date.now()+3600000,cached={remaining:15,resetAt}
   let shown=false
   const onSave=(k,v)=>{if(v?.quota?.source==='reserve')shown=true}
   const readUsage=member=>member.runtime!=='codex'?null:shown?{remaining:40,resetAt}:cached
   const {run,quotas}=await runPlan(t,'recheck',[task('One',{owner:'M0'}),task('Two',{deps:['One']})],
     (p,{op,task:t})=>op==='review'?approved:files(t),'',readUsage,{usageRecheck:50,onSave})
   assert.equal(run.status,'done',run.error)
   assert.ok(run.sched.log.some(e=>e.text.includes('Two 等待')&&e.text.includes('低于计划内底线')),'the debit held Two back at the floor')
   assert.ok(quotas.some(q=>q.run==='reserve'&&q.task==='reserve'),'reserve notice shown while waiting')
   assert.ok(!run.quota&&run.tasks.every(t=>!t.quota),'reserve notices are cleared after the wait')
 })

 // The slow action cannot finish until its independent sibling's successor starts.
 test('launch successors while siblings run',async t=>{
   let release,started,early=false,finished=false
   const slow=new Promise(resolve=>{release=resolve})
   const entered=new Promise(resolve=>{started=resolve})
   const tasks=[task('T1'),task('T2',{owner:'M1'}),task('T3',{deps:['T1'],inputs:['T1.mjs']})]
   const {run}=await runPlan(t,'dispatch',tasks,async(p,{op,task:t,sources},saved)=>{
     if(op==='review')return approved
     if(t.id==='T1')await entered
     if(t.id==='T2'){
       started()
       const timer=setTimeout(release,90000)
       try{await slow}finally{clearTimeout(timer);finished=true}
     }
     if(t.id==='T3'){
       early=!finished&&saved.tasks[0].state==='integrated'&&saved.tasks[1].state==='working'&&!!sources['T1.mjs']
       release()
     }
     return files(t)
   },'M2')
   assert.equal(run.status,'done',run.error)
   assert.equal(run.sched.status,'done')
   assert.equal(run.tasks[1].worker,'M1')
   assert.equal(early,true)
 })

 for(const valid of [true,false])test('redesign valid='+valid,async t=>{
   const tasks=[task('A',{owner:'M1'}),task('B',{deps:['A']}),task('C')]
   const inputs=[]
   const {run,calls}=await runPlan(t,'split-'+valid,tasks,(p,data)=>{
     const {op,task:t}=data
     if(t.id==='A')inputs.push(data)
     if(op==='review')return t.id==='A'?{approved:false,reason:'missing case'}:approved
     if(op==='redesign')return {tasks:[
       task('A1',{files:valid?['A.mjs']:['outside.mjs']}),
       task('A2',{deps:['A1'],inputs:['A.mjs'],files:['verify-case.mjs','tests/verify-extra.mjs']})
     ]}
     return files(t)
   })
   const impl=calls.filter(c=>c.id==='A'&&c.op==='implement')
   assert.deepEqual(impl.map(c=>c.who),['M1','M1'])
   const repair=inputs.filter(d=>d.op==='implement')[1]
   assert.match(repair.feedback,/missing case/)
   assert.match(repair.priorDiff,/A\.mjs/)
   assert.deepEqual(calls.filter(c=>c.op==='redesign').map(c=>c.who),['M2'])
   assert.match(inputs.at(-1).diff,/A\.mjs/)
   assert.match(inputs.at(-1).feedback,/missing case/)
   assert.equal(run.tasks[2].state,'integrated')
   if(valid){
     assert.equal(run.status,'done',run.error)
     assert.equal(run.tasks[0].state,'replaced')
     assert.deepEqual(run.tasks[1].deps,['A1','A2'])
     assert.deepEqual(run.tasks.slice(3).map(t=>t.id),['A1','A2'])
     assert.ok(run.tasks.slice(1).every(t=>t.state==='integrated'))
     assert.match(readFileSync(run.patch,'utf8'),/verify-case\.mjs/)
     assert.match(readFileSync(run.patch,'utf8'),/tests\/verify-extra\.mjs/)
   }else{
     assert.equal(run.status,'blocked')
     assert.equal(run.sched.status,'needs-decision')
     assert.equal(run.tasks[0].state,'blocked')
     assert.match(run.error,/无法拆分.*放弃该任务/)
     assert.equal(run.tasks.length,3)
     assert.deepEqual(run.partialTasks,['C'])
   }
 })

 // Consultation can add a dependency and split off an approved output without
 // using up the parent's repair or losing its pinned worker.
 test('consult and defer to a prerequisite',async t=>{
   const tasks=[task('P',{owner:'M1',files:['P.mjs','part.mjs']}),task('Q',{owner:'M1'})]
   let n=0
   const {run,calls}=await runPlan(t,'defer',tasks,(member,{op,task:t})=>{
     if(op==='review')return approved
     if(op==='consult')return {waitFor:'Q',reason:'接口依赖'}
     if(t.id==='P'){
       if(++n===1)return {ask:{to:'M2',question:'前置模块？'}}
       if(n===2)return {supplement:{title:'part',files:['part.mjs'],acceptance:'ok'}}
     }
     return files(t)
   })
   assert.equal(run.status,'done',run.error)
   assert.deepEqual(calls.filter(c=>c.op==='implement').map(c=>c.id),['P','Q','P','Sub1','P'])
   assert.deepEqual(run.tasks[0].deps,['Q','Sub1'])
   assert.equal(run.tasks[0].attempt,1)
   assert.equal(run.tasks[0].worker,'M1')
 })

 // Both attempts pass in isolation. Only the second merge fails the combined gate.
 test('repair combined gate failure',async t=>{
   const {run}=await runPlan(t,'rollback',[task('X'),task('Y')],(p,{op,task:t,feedback})=>
     op==='review'?approved:files(t,feedback?'fixed':'bad'))
   assert.equal(run.status,'done',run.error)
   assert.deepEqual(run.tasks.map(t=>t.attempt).sort(),[1,2])
   assert.match(run.tasks.find(t=>t.attempt===2).feedback,/集成门禁失败/)
   const patch=readFileSync(run.patch,'utf8')
   assert.match(patch,/fixed/)
   assert.match(patch,/bad/)
 })

 // Only a dirty native edit can be continued, once, in the very same directory.
 for(const stage of ['dirty','clean','review'])test('timeout during '+stage,async t=>{
   const copies=[]
   const {run,calls}=await runPlan(t,'timeout-'+stage,[task('T')],(p,{op,task:t},saved,workspace)=>{
     if(stage==='review'&&op==='implement')return files(t)
     copies.push(workspace)
     if(stage==='dirty')writeFileSync(join(workspace,t.files[0]),'partial')
     throw Object.assign(Error('original timeout'),{code:'TIMEOUT'})
   })
   assert.equal(run.status,'blocked')
   assert.equal(run.error,'original timeout')
   assert.equal(run.tasks[0].attempt,1)
   assert.equal(calls.length,stage==='clean'?1:2)
   assert.equal(new Set(copies).size,1)
 })
})
