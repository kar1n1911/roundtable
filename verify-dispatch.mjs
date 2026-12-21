import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {setTimeout as delay} from 'node:timers/promises'
import {resolveCommand,searchPath} from './src/platform.mjs'
import {planner} from './src/plans.mjs'
import {dispatch,gateSummary} from './src/build.mjs'
import {companyOf} from './src/scheduler.mjs'

const exec=promisify(execFile)
const root=realpathSync(mkdtempSync(join(tmpdir(),'rt-dispatch-')))
const people=['codex','codex','claude'].map((runtime,i)=>({who:'M'+i,runtime,role:'engineer'}))
const task=(id,extra={})=>({id,title:id,acceptance:'ok',files:[id+'.mjs'],deps:[],inputs:[],...extra})
const files=(t,value='ok')=>({files:t.files.map(path=>({path,content:'export default '+JSON.stringify(value)+'\n'}))})
const approved={approved:true,reason:'ok'}
async function git(...args){
 const [exe,argv]=resolveCommand('git',['-c','user.name=Verify','-c','user.email=verify@localhost',...args],searchPath())
 await exec(exe,argv,{cwd:root,windowsHide:true})
}

async function runPlan(room,tasks,respond,coordinator='',readUsage=async()=>null,{onSave,...extra}={}){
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

try{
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

 // Exercise the real dispatch guard without starting a CLI.
 {
   const {run,calls}=await runPlan('context',[task('Budget')],(member,data)=>
     dispatch(member,'',{...data,goal:'x'.repeat(105000)}))
   assert.equal(run.status,'blocked')
   assert.equal(run.error,'上下文太大，请拆分任务')
   assert.equal(run.sched.tasks[0].state,'needs-user')
   assert.deepEqual(run.sched.tasks[0].excluded,[])
   assert.equal(calls.length,1)
 }
 {
   const {run,calls}=await runPlan('member-errors',[task('Fault',{owner:'M0'})],member=>{
     throw Error(member.who+' 调用失败')
   })
   assert.equal(run.status,'blocked')
   assert.deepEqual(calls.map(c=>c.who),['M0','M1','M2'])
   assert.equal(run.error,run.sched.tasks[0].question)
   assert.match(run.error,/^M0 调用失败.*M1 调用失败.*M2 调用失败/s)
 }
 {
   const output=['  ✖ verify-first.mjs (20ms)','✔ verify-pass.mjs',
     '\x1b[31m✖ verify-second.mjs\x1b[0m','✖ verify-first.mjs',
     'x'.repeat(3000),'last detail'].join('\r\n')
   for(const limit of [1000,2500]){
     assert.equal(gateSummary(output,limit),'失败脚本：verify-first.mjs、verify-second.mjs\n'+output.slice(-limit))
   }
   assert.match(gateSummary('    not ok 3 - verify-tap.mjs\n'),/^失败脚本：verify-tap\.mjs\n/)
 }

 // A pinned task can finish on the reserve. Its unpinned successor must wait for Codex.
 {
   const initial={remaining:30,resetAt:null}
   const starts=[]
   let reviewed=false,resetAt,debit
   const readUsage=(member,{now})=>{
     if(member.runtime!=='codex')return null
     if(!reviewed)return initial
     resetAt??=now+250
     return now>=resetAt?{remaining:100,resetAt:null}:{remaining:30,resetAt}
   }
   const {run}=await runPlan('usage',[task('First',{owner:'M0'}),task('Next',{deps:['First']})],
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
   assert.equal(debit,22)
   assert.deepEqual(starts.map(s=>s.slice(0,3)),[['First','codex',30],['Next','codex',100]])
   assert.ok(run.sched.log.some(e=>e.text.includes('Next 等待')&&e.text.includes('30%')))
   assert.ok(starts[1][3]>=resetAt)
   assert.ok(run.usage.M0.at>=resetAt)
   assert.ok(!run.usage.M2)
 }

 // Debits are estimates. While held back by the reserve, the plan re-reads real quota instead of sleeping until the reset,
 // and meanwhile the run and the waiting task carry a reserve notice for the page.
 {
   // Real quota recovers only once the page has shown the reserve notice, so the wait is observed however slow the machine is.
   const resetAt=Date.now()+3600000,cached={remaining:30,resetAt}
   let shown=false
   const onSave=(k,v)=>{if(v?.quota?.source==='reserve')shown=true}
   const readUsage=member=>member.runtime!=='codex'?null:shown?{remaining:40,resetAt}:cached
   const {run,quotas}=await runPlan('recheck',[task('One',{owner:'M0'}),task('Two',{deps:['One']})],
     (p,{op,task:t})=>op==='review'?approved:files(t),'',readUsage,{usageRecheck:50,onSave})
   assert.equal(run.status,'done',run.error)
   assert.ok(run.sched.log.some(e=>e.text.includes('Two 等待')&&e.text.includes('低于保留线')),'the debit held Two back')
   assert.ok(quotas.some(q=>q.run==='reserve'&&q.task==='reserve'),'reserve notice shown while waiting')
   assert.ok(!run.quota&&run.tasks.every(t=>!t.quota),'reserve notices are cleared after the wait')
 }

 // The slow action cannot finish until its independent sibling's successor starts.
 {
   let release,started,early=false,finished=false
   const slow=new Promise(resolve=>{release=resolve})
   const entered=new Promise(resolve=>{started=resolve})
   const tasks=[task('T1'),task('T2',{owner:'M1'}),task('T3',{deps:['T1'],inputs:['T1.mjs']})]
   const {run}=await runPlan('dispatch',tasks,async(p,{op,task:t,sources},saved)=>{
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
 }

 for(const valid of [true,false]){
   const tasks=[task('A',{owner:'M1'}),task('B',{deps:['A']}),task('C')]
   const inputs=[]
   const {run,calls}=await runPlan('split-'+valid,tasks,(p,data)=>{
     const {op,task:t}=data
     if(t.id==='A')inputs.push(data)
     if(op==='review')return t.id==='A'?{approved:false,reason:'missing case'}:approved
     if(op==='redesign')return {tasks:[
       task('A1',{files:valid?['A.mjs']:['outside.mjs']}),
       task('A2',{deps:['A1'],inputs:['A.mjs'],files:['verify-case.mjs']})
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
   }else{
     assert.equal(run.status,'blocked')
     assert.equal(run.sched.status,'needs-decision')
     assert.equal(run.tasks[0].state,'blocked')
     assert.match(run.error,/无法拆分.*放弃该任务/)
     assert.equal(run.tasks.length,3)
     assert.deepEqual(run.partialTasks,['C'])
   }
 }

 // Consultation can add a dependency and split off an approved output without
 // using up the parent's repair or losing its pinned worker.
 {
   const tasks=[task('P',{owner:'M1',files:['P.mjs','part.mjs']}),task('Q',{owner:'M1'})]
   let n=0
   const {run,calls}=await runPlan('defer',tasks,(member,{op,task:t})=>{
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
 }

 // Both attempts pass in isolation. Only the second merge fails the combined gate.
 {
   const {run}=await runPlan('rollback',[task('X'),task('Y')],(p,{op,task:t,feedback})=>
     op==='review'?approved:files(t,feedback?'fixed':'bad'))
   assert.equal(run.status,'done',run.error)
   assert.deepEqual(run.tasks.map(t=>t.attempt).sort(),[1,2])
   assert.match(run.tasks.find(t=>t.attempt===2).feedback,/集成门禁失败/)
   const patch=readFileSync(run.patch,'utf8')
   assert.match(patch,/fixed/)
   assert.match(patch,/bad/)
 }

 // Only a dirty native edit can be continued, once, in the very same directory.
 for(const stage of ['dirty','clean','review']){
   const copies=[]
   const {run,calls}=await runPlan('timeout-'+stage,[task('T')],(p,{op,task:t},saved,workspace)=>{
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
 }
 console.log('PASS continuous dispatch, pinned owners, independent review, redesign, rollback and timeout limits')
}finally{rmSync(root,{recursive:true,force:true})}
