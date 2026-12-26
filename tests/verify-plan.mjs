import test,{describe} from 'node:test'
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setImmediate as tick,setTimeout as delay} from 'node:timers/promises'
import {removeTree} from './fixtures.mjs'
import {resolveCommand,searchPath,withEnv} from '../src/platform.mjs'
import {planner} from '../src/plan/plans.mjs'
import {normalize,partialDelivery} from '../src/plan/build.mjs'
import {act} from '../src/core.mjs'
import {USER} from '../src/identity.mjs'
import {deliverBranch,deliveryState,planContext,unmerged} from '../src/plan/deliver.mjs'
import {detect} from '../src/plan/gates.mjs'
import {createPlan,tick as schedule} from '../src/plan/scheduler.mjs'

const exec=promisify(execFile)
const gate="import test from 'node:test'\ntest('gate',()=>{})\n"

// Real planners run serially. Close every instance (including restarts) before restoring HOME.
function workspace(t){
 const root=realpathSync(mkdtempSync(join(tmpdir(),'rt-plan-')))
 const home=join(root,'home'),planners=[]
 const changes={HOME:home,USERPROFILE:home,GIT_CONFIG_GLOBAL:join(home,'.gitconfig'),
   GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_COUNT:'0',GIT_TERMINAL_PROMPT:'0',ROUNDTABLE_USAGE_PROBE:'0'}
 const previous=Object.keys(changes).map(key=>[key,process.env[key]])
 t.after(async()=>{
   try{
     for(const p of planners)await p.close()
   }finally{
     for(const [key,value] of previous){
       if(value===undefined)delete process.env[key]
       else process.env[key]=value
     }
     await removeTree(root)
   }
 })
 mkdirSync(home)
 writeFileSync(changes.GIT_CONFIG_GLOBAL,'')
 Object.assign(process.env,changes)
 function open(storage,options){
   const p=planner(storage,{root,...options})
   planners.push(p)
   return p
 }
 return {root,open}
}

async function git(cwd,...args){
 const path=searchPath()
 const [exe,argv]=resolveCommand('git',['-c','core.hooksPath='+join(process.env.HOME,'hooks'),
   '-c','core.autocrlf=false','-c','commit.gpgsign=false',
   '-c','user.name=Test','-c','user.email=test@example.invalid',...args],path)
 const {stdout}=await exec(exe,argv,{cwd,windowsHide:true,env:withEnv(process.env,{PATH:path})})
 return stdout.trim()
}
const commit=(cwd,msg)=>git(cwd,'commit','-qm',msg)

async function initRepo(repo,files){
 mkdirSync(repo,{recursive:true})
 await git(repo,'init','-q','-b','main')
 for(const [name,content] of Object.entries(files))writeFileSync(join(repo,name),content)
 await git(repo,'add','.')
 await commit(repo,'base')
 return git(repo,'rev-parse','HEAD')
}

async function repository(t,files={'gate.test.mjs':gate}){
 const space=workspace(t)
 const repo=join(space.root,'repo')
 const base=await initRepo(repo,files)
 return {...space,repo,base}
}

function memoryStorage(onSave){
 const rows=new Map()
 return {get:k=>structuredClone(rows.get(k)),set(k,v){
   onSave?.(k,v)
   rows.set(k,structuredClone(v))
 }}
}

async function until(predicate,timeout=90000){
 const end=Date.now()+timeout
 while(!predicate()){
   assert.ok(Date.now()<end,'planner did not settle')
   await delay(20)
 }
}
async function settled(p,room,timeout=180000){
 await until(()=>!p.busy(room),timeout)
 return p.get(room)
}

function pair(){
 return ['A','B'].map(who=>({who,runtime:'oauth'}))
}
const twoChanges=JSON.stringify({goal:'deliver both changes',tasks:['T1','T2'].map((id,i)=>({
  id,title:id,acceptance:'add '+id,files:[id+'.txt'],deps:i?['T1']:[]
}))})
const change=task=>({files:[{path:task.files[0],content:'change '+task.id+'\n'}]})
const respond=(op,task)=>op==='review'?{approved:true,reason:'gate passed'}:change(task)

describe('plan validation and execution',()=>{
 const people=['codex','claude'].map(who=>({who,role:'reviewer',model:'',runtime:who}))
 const raw={goal:'sum',tasks:['a','b','sum'].map(id=>({id,title:id,owner:id==='b'?'claude':'',files:[id+'.mjs'],inputs:id==='sum'?['a.mjs','b.mjs']:[],deps:id==='sum'?['a','b']:[],acceptance:'exact exported value'}))}
 const clone=()=>structuredClone(raw)
 test('reject cycles',()=>{
  const x=clone()
  x.tasks[0].deps=['sum']
  assert.throws(()=>normalize(x,people),/循环/)
 })
 test('reject escaping paths',()=>{
  const y=clone()
  y.tasks[0].files=['../escape']
  assert.throws(()=>normalize(y,people),/相对/)
 })
 test('reject overlapping outputs',()=>{
  const z=clone()
  z.tasks[0].files=['b.mjs']
  assert.throws(()=>normalize(z,people),/重叠/)
 })

 async function setup(t,mode='ok'){
  const {repo:dir,base,open}=await repository(t,{
    '.gitignore':'out/\n',
    'check.test.mjs':`import {existsSync} from 'node:fs'
 import test from 'node:test'
 import assert from 'node:assert/strict'
 test('values',async()=>{for(const [file,n] of [['a',1],['b',2],['sum',3]])if(existsSync(file+'.mjs'))assert.equal((await import('./'+file+'.mjs')).default,n)})`
  })
  const storage=memoryStorage()
  let parallel=false,planReply=clone(),reviewed=0
  const started=new Set(),bothStarted=Promise.withResolvers()
  async function ask(p,hint,{op,task,sources,feedback},signal){
   if(op==='plan')return planReply
   assert.ok(['implement','review'].includes(op),op)
   if(op==='review'){
     assert.notEqual(task.id==='b'?'claude':'codex',p.who)
     return {approved:task.id!=='b'||!!reviewed++,reason:'check b'}
   }
   if(mode==='slow')await delay(4000,null,{signal})
   if(mode==='escape')return {files:[{path:'../escape',content:' bad '}]}
   if((task.id==='a'||task.id==='b')&&!started.has(task.id)){
     started.add(task.id)
     if(started.size===2)bothStarted.resolve(true)
     else{
       const timer=setTimeout(()=>bothStarted.resolve(false),10000)
       try{parallel=await bothStarted.promise}finally{clearTimeout(timer)}
     }
   }
   if(task.id==='sum')assert.ok(sources['a.mjs']&&sources['b.mjs'])
   const content=task.id==='sum'?"import a from './a.mjs';import b from './b.mjs';export default a+b":'export default '+(task.id==='a'?(feedback?1:0):2)
   return {files:[{path:task.files[0],content}]}
  }
  const plan=open(storage,{ask,root:join(dir,'out')})
  const room='demo',control=(action,params={})=>plan.control({room,action,version:plan.get(room)?.version??0,repo:dir,test:'node',...params},people)
  const wait=()=>settled(plan,room,120000)
  async function generate(goal,reply){
    planReply=reply
    await control('plan-generate',{goal})
    return wait()
  }
  return {dir,base,plan,room,control,storage,wait,generate,wasParallel:()=>parallel}
 }

 test('freeze approvals, run independent tasks in parallel and deliver the repaired DAG',async t=>{
  const {dir,base,control,wait,wasParallel}=await setup(t)
  await control('plan-generate',{goal:'sum'})
  const d=await wait()
  assert.equal(d.status,'draft',d.error)
  await assert.rejects(control('plan-approve',{hash:'fake'}),/审批/)
  await assert.rejects(control('plan-approve',{version:0,hash:d.hash}),/版本/)
  writeFileSync(join(dir,'dirty'),'test')
  await assert.rejects(control('plan-approve',{hash:d.hash}),/未提交/)
  rmSync(join(dir,'dirty'))
  await control('plan-approve',{hash:d.hash})
  const run=await wait()
  assert.equal(run.status,'done',run.error)
  const parallel=wasParallel()
  assert.equal(parallel,true,'a and b must both start before either implementation returns')
  assert.equal(run.sched.status,'done')
  assert.equal(run.tasks[1].worker,'claude')
  assert.deepEqual(run.tasks.map(t=>t.attempt),[2,2,1])
  assert.equal(await git(dir,'rev-parse','HEAD'),base)
  assert.equal(await git(dir,'status','--porcelain'),'')
  await git(dir,'apply','--check',run.patch)
  assert.ok(existsSync(run.log)&&readFileSync(run.patch,'utf8').includes('a+b'))
 })

 for(const mode of ['escape','slow'])test('plan execution with '+mode+' worker',async t=>{
    const {control,wait}=await setup(t,mode)
    const d=await control('plan-draft',{json:JSON.stringify({...raw,coordinator:'codex'})})
    await control('plan-approve',{hash:d.hash})
    if(mode==='slow'){await delay(200);await control('plan-stop')}
    const run=await wait()
    assert.equal(run.status,mode==='slow'?'cancelled':'blocked')
    if(mode==='escape')assert.match(run.error,/越界/)
    assert.ok(!run.patch)
 })

 test('retain raw draft with an offline owner',async t=>{
  const {generate}=await setup(t)
  const offlineDraft={...clone(),tasks:[{id:'a',title:'a',owner:'offline-peer',files:['a.mjs'],inputs:[],deps:[],acceptance:'ok'}]}
  const run=await generate('offline',offlineDraft)
  assert.equal(run.status,'blocked')
  assert.match(run.error,/执行者必须在线/)
  assert.deepEqual(JSON.parse(run.raw),offlineDraft)
  assert.equal(run.spec,undefined)
 })

 function overlapping(){
  const overlapDraft=clone()
  overlapDraft.tasks[0].files=['b.mjs']
  overlapDraft.tasks[2].deps=['a','b']
  return overlapDraft
 }
 test('report overlap and retain the invalid draft',async t=>{
  const {generate}=await setup(t)
  const overlapDraft=overlapping()
  const run=await generate('overlap',overlapDraft)
  assert.equal(run.status,'blocked')
  assert.match(run.error,/missing-input.*a\.mjs/)
  assert.ok(run.repairs[0].errors.some(e=>e.code==='overlap'))
  assert.deepEqual(JSON.parse(run.raw),overlapDraft)
  assert.equal(run.spec,undefined)
 })

 const missingInputDraft={...clone(),tasks:[{id:'T-F',title:'f',owner:'codex',files:['new-out.mjs'],inputs:['check.test.mjs','package.json'],deps:[],acceptance:'ok'}]}
 test('reject missing input without advancing the previous version',async t=>{
  const {plan,room,storage,control,generate}=await setup(t)
  await generate('overlap',overlapping())
  const prevVersion=plan.get(room).version
  await assert.rejects(control('plan-draft',{json:JSON.stringify(missingInputDraft)}),err=>{
    assert.match(err.message,/T-F/)
    assert.match(err.message,/package\.json/)
    assert.doesNotMatch(err.message,/check\.test\.mjs/)
    return true
  })
  assert.equal(plan.get(room).version,prevVersion)
  assert.equal(storage.get('plan/'+room+'/'+(prevVersion+1)),undefined)
 })
 test('reject missing input without creating a new room',async t=>{
  const {plan,dir}=await setup(t)
  await assert.rejects(plan.control({room:'fresh',action:'plan-draft',version:0,repo:dir,test:'node',json:JSON.stringify(missingInputDraft)},people),/T-F.*package\.json/)
  assert.equal(plan.get('fresh'),undefined)
 })
 test('retain generated draft with missing input',async t=>{
  const {generate}=await setup(t)
  const run=await generate('missing-input',missingInputDraft)
  assert.equal(run.status,'blocked')
  assert.match(run.error,/T-F/)
  assert.match(run.error,/package\.json/)
  assert.deepEqual(JSON.parse(run.raw),missingInputDraft)
  assert.equal(run.spec,undefined)
 })
 const validInputDraft={...clone(),tasks:[
   {id:'T-1',title:'one',owner:'codex',files:['brand-new.mjs'],inputs:['check.test.mjs'],deps:[],acceptance:'ok'},
   {id:'T-2',title:'two',owner:'claude',files:['nested/new-two.mjs'],inputs:['check.test.mjs','brand-new.mjs'],deps:['T-1'],acceptance:'ok'}
 ]}
 test('accept existing files and prerequisite outputs after a blocked draft',async t=>{
  const {control,generate}=await setup(t)
  const run=await generate('missing-input',missingInputDraft)
  const d=await control('plan-draft',{json:JSON.stringify(validInputDraft)})
  assert.equal(d.status,'draft',d.error)
  assert.equal(d.version,run.version+1)
  assert.equal(d.spec.plan.tasks.length,2)
 })
 test('generate a plan reading existing files and prerequisite outputs',async t=>{
  const {generate}=await setup(t)
  const d=await generate('valid-input',validInputDraft)
  assert.equal(d.status,'draft',d.error)
  assert.equal(d.spec.plan.tasks.length,2)
 })

 function boardFixture(t,stage='open'){
  const {root:dir}=workspace(t)
  const boardDir=join(dir,'board')
  const board=act({room:'r1',who:USER,op:'task',body:'任务一'},boardDir)
  const id1=board.tasks[0].id
  // Replay earlier transitions so later scenarios still exercise the same reclaimed task.
  const step=(who,op,body)=>act({room:'r1',who,op,id:id1,body},boardDir)
  if(stage!=='open'){
    step('codex','claim')
    step(USER,'reclaim')
  }
  if(stage==='reclaimed submission'||stage==='approved'){
    step('codex','claim')
    step('codex','submit','提交一')
    step(USER,'reclaim')
  }
  if(stage==='approved'){
    step('codex','claim')
    step('codex','submit','完成')
    step('claude','approve')
  }
  return {boardDir,id1}
 }
 test('only the user can reclaim claimed work',t=>{
  const {boardDir,id1}=boardFixture(t)
  assert.throws(()=>act({room:'r1',who:USER,op:'reclaim',id:id1},boardDir),/状态或身份不允许此操作，请刷新/)
  let board=act({room:'r1',who:'codex',op:'claim',id:id1},boardDir)
  assert.throws(()=>act({room:'r1',who:'claude',op:'reclaim',id:id1},boardDir),/状态或身份不允许此操作，请刷新/)
  assert.throws(()=>act({room:'r1',who:'codex',op:'close',id:id1},boardDir),/状态或身份不允许此操作，请刷新/)
  board=act({room:'r1',who:USER,op:'reclaim',id:id1},boardDir)
  assert.equal(board.tasks.find(t=>t.id===id1).state,'open')
  assert.equal(board.tasks.find(t=>t.id===id1).owner,null)
  assert.equal(board.events.at(-1).op,'release')
  assert.equal(board.events.at(-1).body,'用户收回任务')
 })
 test('only the user can reclaim submitted work',t=>{
  const {boardDir,id1}=boardFixture(t,'reclaimed claim')
  let board=act({room:'r1',who:'codex',op:'claim',id:id1},boardDir)
  board=act({room:'r1',who:'codex',op:'submit',body:'提交一',id:id1},boardDir)
  assert.throws(()=>act({room:'r1',who:'claude',op:'reclaim',id:id1},boardDir),/状态或身份不允许此操作，请刷新/)
  board=act({room:'r1',who:USER,op:'reclaim',id:id1},boardDir)
  assert.equal(board.tasks.find(t=>t.id===id1).state,'open')
  assert.equal(board.tasks.find(t=>t.id===id1).owner,null)
  assert.equal(board.events.at(-1).op,'release')
  assert.equal(board.events.at(-1).body,'用户收回任务')
 })
 test('cannot close approved work again',t=>{
  const {boardDir,id1}=boardFixture(t,'reclaimed submission')
  let board=act({room:'r1',who:'codex',op:'claim',id:id1},boardDir)
  board=act({room:'r1',who:'codex',op:'submit',body:'完成',id:id1},boardDir)
  board=act({room:'r1',who:'claude',op:'approve',id:id1},boardDir)
  assert.equal(board.tasks.find(t=>t.id===id1).state,'done')
  assert.throws(()=>act({room:'r1',who:USER,op:'close',id:id1},boardDir),/状态或身份不允许此操作，请刷新/)
 })
 test('the user closes an open task only once',t=>{
  const {boardDir}=boardFixture(t,'approved')
  let board=act({room:'r1',who:USER,op:'task',body:'任务二'},boardDir)
  const id2=board.tasks.find(t=>t.title==='任务二').id
  board=act({room:'r1',who:USER,op:'close',id:id2},boardDir)
  assert.equal(board.tasks.find(t=>t.id===id2).state,'done')
  assert.equal(board.events.at(-1).op,'close')
  assert.throws(()=>act({room:'r1',who:USER,op:'close',id:id2},boardDir),/状态或身份不允许此操作，请刷新/)
 })
})

describe('planner lifecycle',async()=>{
 // Isolate the planner at its build boundary. No repository or model is needed.
 const modules={
   '../runtime/runtime.mjs':'export const inWorkspace=(_lead,_access,rules,data,call)=>call(rules,data)',
   '../runtime/effort.mjs':'export const forStage=p=>p',
   '../bus.mjs':'export const root="."',
   './checks.mjs':'export const syntaxErrors=async()=>[]',
   './scheduler.mjs':'export * from '+JSON.stringify(new URL('../src/plan/scheduler.mjs',import.meta.url).href),
   '../runtime/usage.mjs':'export * from '+JSON.stringify(new URL('../src/runtime/usage.mjs',import.meta.url).href),
   'node:fs':'export const mkdirSync=()=>{},writeFileSync=()=>{},renameSync=()=>{},lstatSync=()=>({isDirectory:()=>true})',
   './build.mjs':`
     export const normalize=x=>x, commandFor=x=>x, digest=JSON.stringify, dispatch=null
     export const snapshot=async repo=>({repo,base:'base'})
     export const build=(run,save,signal,ask,options)=>ask.execute(run,save,signal,ask,options)
     export async function partialDelivery(run){
       if(!run.head)return
       await new Promise(resolve=>setImmediate(resolve))
       run.partial='partial.patch'
       run.partialTasks=run.tasks.filter(t=>t.state==='integrated').map(t=>t.id)
     }
   `
 }
 const dataUrl=code=>'data:text/javascript;base64,'+Buffer.from(code).toString('base64')
 const source=readFileSync(new URL('../src/plan/plans.mjs',import.meta.url),'utf8').replace(
   /from\s+(['"])([^'"]+)\1/g,
   (all,quote,name)=>Object.hasOwn(modules,name)?`from ${quote}${dataUrl(modules[name])}${quote}`:all
 )
 const {planner}=await import(dataUrl(source))

 const people=[{who:'A'},{who:'B'}]
 const room='test',key='plan/test'
 const json=JSON.stringify({tasks:['T1','T2'].map(id=>({id,inputs:[],deps:[],files:[id]}))})
 function fixture(){
   const rows=new Map()
   const storage={
     get:k=>rows.has(k)?JSON.parse(rows.get(k)):undefined,
     set:(k,x)=>rows.set(k,JSON.stringify(x))
   }
   const draft=(p,version)=>p.control({room,version,action:'plan-draft',repo:'.',test:'node',json},people)
   return {storage,draft}
 }
 async function start(parallel=false){
   const {storage,draft}=fixture()
   let wake,waiting,lateSave,calls=0
   const asleep=new Promise(resolve=>{waiting=resolve})
   const quotaResetAt=()=>1000
   const sleep=(ms,signal)=>new Promise((resolve,reject)=>{
     wake=resolve
     signal.addEventListener('abort',()=>reject(signal.reason),{once:true})
     waiting(signal)
   })
   const ask=async member=>{
     if(member.who==='B'){
       await asleep
       throw Object.assign(Error('执行中断'),{transient:false})
     }
     if(++calls===1)return {quota:true}
     return {}
   }
   // Persist the wait and race the two actions independently of build's retry policy.
   ask.execute=async(run,save,signal,call)=>{
     lateSave=()=>save({...run,late:true})
     const [first,task]=run.tasks
     if(!parallel){
       first.state='integrated'
       run.head='integrated'
     }
     first.error='保留诊断'
     async function request(member){
       if(!(await call(member)).quota)return
       run.quota=task.quota={resetAt:quotaResetAt()}
       run.error=task.error='等待额度'
       save(run)
       await sleep(run.quota.resetAt,signal)
       signal.throwIfAborted()
       await call(member)
       save(run)
     }
     await Promise.all((parallel?people:[people[0]]).map(request))
   }
   const p=planner(storage,{ask})
   const {hash}=await draft(p,0)
   await p.control({room,version:1,action:'plan-approve',hash},people)
   const signal=await asleep
   assert.ok(storage.get(key).tasks[1].quota)
   return {storage,p,signal,wake,lateSave,draft,calls:()=>calls}
 }
 function clean(x){
   assert.ok(!('quota' in x))
   assert.ok(!('quota' in x.tasks[1]))
   assert.ok(!('error' in x.tasks[1]))
   assert.equal(x.tasks[0].error,'保留诊断')
   assert.notEqual(x.error,'等待额度')
 }
 // The forecast arrives after the draft, so it is not part of the comparison.
 const same=({forecast,...saved},draft)=>assert.deepEqual(saved,draft)
 function partial(x){
   assert.equal(x.partial,'partial.patch')
   assert.deepEqual(x.partialTasks,['T1'])
 }

 test('plan-stop clears persisted quota and wait errors',async()=>{
   const {p,storage}=await start()
   const stopped=await p.control({room,version:1,action:'plan-stop'},people)
   for(const x of [stopped,storage.get(key),storage.get(key+'/1'),p.get(room)]){
     assert.equal(x.status,'cancelled')
     assert.equal(x.error,undefined)
     clean(x)
   }
 })
 for(const blocked of [false,true]){
   test((blocked?'blocked plan':'plan-stop')+' clears transient retries and preserves diagnostics',async()=>{
     const {storage,draft}=fixture()
     const reason=blocked?'执行失败，无法在 60 秒后重试':'保留诊断'
     const ask={async execute(run,save,signal){
       run.error='限流或网络中断，60 秒后重试（第 1 次）'
       run.tasks[0].error='限流或网络中断，180 秒后重试（第 2 次）'
       run.tasks[1].error=reason
       save(run)
       if(blocked)throw Error(reason)
       await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}))
     }}
     const p=planner(storage,{ask})
     const {hash}=await draft(p,0)
     await p.control({room,version:1,action:'plan-approve',hash},people)
     if(blocked)await tick()
     else await p.control({room,version:1,action:'plan-stop'},people)
     for(const x of [storage.get(key),storage.get(key+'/1')]){
       assert.equal(x.status,blocked?'blocked':'cancelled')
       assert.equal(x.error,blocked?reason:undefined)
       assert.equal(x.tasks[0].error,undefined)
       assert.equal(x.tasks[1].error,reason)
     }
   })
 }
 test('failed parallel execution aborts the sleeping peer before another draft',async()=>{
   const f=await start(true)
   await tick()
   assert.equal(f.p.busy(room),false)
   const blocked=f.storage.get(key)
   assert.equal(blocked.status,'blocked')
   assert.equal(blocked.error,'执行中断')
   const next=await f.draft(f.p,1)
   f.wake()
   await tick()
   assert.equal(f.calls(),1)
   assert.equal(f.signal.aborted,true)
   same(f.storage.get(key),next)
   clean(blocked)
 })
 test('late saves update only the historical version',async()=>{
   const f=await start(true)
   await tick()
   const next=await f.draft(f.p,1)
   f.lateSave()
   assert.equal(f.storage.get(key+'/1').late,true)
   same(f.storage.get(key),next)
 })
 test('polling a recovered room launches exactly one resume without a shutdown marker',async()=>{
   const {storage,p}=await start()
   let resumes=0
   const restarted=planner(storage,{ask:{execute(run,save,signal,ask,options){
     assert.equal(options.resume,true)
     resumes++
     run.status='done'
     save(run)
   }}})
   const x=restarted.get(room)
   assert.equal(x.status,'running')
   assert.equal(restarted.get(room).status,'running')
   assert.equal(restarted.busy(room),true)
   clean(x)
   clean(storage.get(key))
   await tick()
   assert.equal(resumes,1)
   assert.equal(storage.get(key).status,'done')
   await p.close()
 })
 test('close persists a resumable run and integrated work before returning',async()=>{
   const {p,storage,signal}=await start()
   await p.close()
   assert.equal(signal.aborted,true)
   const x=storage.get(key)
   assert.equal(x.status,'running')
   assert.ok(Number.isFinite(Date.parse(x.interruptedAt)))
   assert.equal(x.head,'integrated')
   clean(x)
   partial(x)
 })
 test('interrupted delivery completes in history even after a new draft',async()=>{
   const {storage,draft}=fixture()
   storage.set(key,{room,version:1,status:'running',head:'integrated',tasks:[{id:'T1',state:'integrated'}]})
   const p=planner(storage)
   assert.equal(p.get(room).status,'blocked')
   const next=await draft(p,1)
   assert.equal(storage.get(key+'/1').partial,undefined)
   await tick()
   partial(storage.get(key+'/1'))
   same(storage.get(key),next)
 })
 test('close blocks planning even without a task list',async()=>{
   const {storage}=fixture()
   const p=planner(storage,{ask:async(_member,_rules,_data,signal)=>new Promise((_,reject)=>{
     signal.throwIfAborted()
     signal.addEventListener('abort',()=>reject(signal.reason),{once:true})
   })})
   await p.control({room,version:0,action:'plan-generate',repo:'.',test:'node',goal:'test'},people)
   await p.close()
   assert.equal(storage.get(key).status,'blocked')
   assert.equal(storage.get(key).error,'后台在生成草案时停止，草案未完成，请重新生成草案。')
 })

 for(const action of ['plan-stop','close']){
   test(action+' survives polling while partial delivery is pending',async()=>{
     const {p,storage}=await start()
     const cancel=action==='plan-stop'
     const stopping=cancel?p.control({room,version:1,action},people):p.close()
     // Queue this poll before the aborted job's continuation queues partial delivery.
     await tick()
     assert.equal(storage.get(key).partial,undefined)
     const polled=p.get(room)
     const result=await stopping
     if(cancel)assert.equal(result.status,'cancelled')
     // Allow any recovery started by get() to finish its own delayed save.
     await tick()
     for(const x of [storage.get(key),storage.get(key+'/1'),p.get(room)]){
       assert.equal(x.status,cancel?'cancelled':'running')
       assert.equal(x.error,undefined)
       if(!cancel)assert.ok(x.interruptedAt)
       clean(x)
       partial(x)
     }
     assert.doesNotMatch(polled.error??'',/服务中断/)
     assert.equal(p.busy(room),false)
   })
 }
})

describe('plan recovery',()=>{
 const room='resume',key='plan/'+room
 const people=pair()
 const json=twoChanges

 async function fixture(t,pause='implement'){
   const gateSource=pause==='testing'?`
     import test from 'node:test'
     import {existsSync,writeFileSync} from 'node:fs'
     import {setTimeout as delay} from 'node:timers/promises'
     test('gate',async()=>{
       if(!existsSync('T2.txt'))return
       writeFileSync(process.cwd()+'.started','')
       const end=Date.now()+90000
       while(!existsSync('../release-gate')){
         if(Date.now()>end)throw Error('gate was not released')
         await delay(50)
       }
     })
   `:gate
   const {repo,open}=await repository(t,{'gate.test.mjs':gateSource})
   const storage=memoryStorage()
   const calls=[]
   let paused=false
   const ask=async(_member,_hint,{op,task},signal)=>{
     calls.push(op+' '+task.id)
     if(!paused&&task.id==='T2'&&op===pause){
       paused=true
       return new Promise((_,reject)=>{
         signal.throwIfAborted()
         signal.addEventListener('abort',()=>reject(signal.reason),{once:true})
       })
     }
     return respond(op,task)
   }
   const restart=()=>open(storage,{ask})
   const p=restart()
   const {hash}=await p.control({room,version:0,action:'plan-draft',repo,test:'node',json},people)
   await p.control({room,version:1,action:'plan-approve',hash},people)
   if(pause==='testing'){
     await until(()=>{
       const task=storage.get(key).tasks[1]
       paused=task.state==='testing'&&existsSync(task.log+'.checkout.started')
       return paused||!p.busy(room)
     })
   }else await until(()=>paused||!p.busy(room))
   assert.ok(paused,storage.get(key).error)
   assert.equal(storage.get(key).tasks[0].state,'integrated')
   return {p,storage,calls,restart}
 }

 for(const mode of ['implement','legacy','review']){
   test('resume from interrupted '+mode,async t=>{
     const {p,storage,calls,restart}=await fixture(t,mode==='review'?'review':'implement')
     await p.close()
     const x=storage.get(key)
     assert.equal(x.status,'running')
     assert.ok(JSON.parse(readFileSync(join(x.dir,'record.json'),'utf8')).interruptedAt)
     if(mode==='legacy'){
       delete x.sched
       storage.set(key,x)
     }
     const next=restart()
     assert.equal(next.get(room).status,'running')
     next.get(room)
     await until(()=>!next.busy(room))
     const done=storage.get(key)
     assert.equal(done.status,'done',done.error)
     assert.deepEqual(calls,['implement T1','review T1','implement T2',mode==='review'?'review T2':'implement T2','review T2'])
     assert.ok(done.tasks[1].turn>x.tasks[1].turn)
     const patch=readFileSync(done.patch,'utf8')
     for(const id of ['T1','T2'])assert.ok(patch.includes('+change '+id))
   })
 }

 for(const missing of [false,true]){
   test('resume interrupted gate with '+(missing?'missing':'existing')+' commit',async t=>{
     const {p,storage,calls,restart}=await fixture(t,'testing')
     // close aborts the gate synchronously. Release any surviving test child before waiting for shutdown.
     const closing=p.close()
     writeFileSync(join(storage.get(key).dir,'release-gate'),'')
     await closing
     const x=storage.get(key)
     const before=x.tasks[1]
     assert.equal(before.state,'testing')
     assert.ok(before.commit)
     if(missing){
       before.commit='0'.repeat(before.commit.length)
       storage.set(key,x)
     }
     const next=restart()
     assert.equal(next.get(room).status,'running')
     await until(()=>!next.busy(room))
     const done=storage.get(key)
     const after=done.tasks[1]
     assert.equal(done.status,'done',done.error)
     assert.equal(after.state,'integrated')
     assert.deepEqual(calls,['implement T1','review T1','implement T2',...(missing?['implement T2']:[]),'review T2'])
     assert.equal(after.turn,before.turn+1)
     assert.notEqual(after.log,before.log)
     assert.ok(existsSync(after.log+'.checkout.started'))
     assert.ok(!after.retest)
     assert.equal(done.sched.log.some(e=>e.text==='T2 恢复后直接重跑门禁'),!missing)
     if(missing)assert.notEqual(after.commit,before.commit)
     else assert.equal(after.commit,before.commit)
     assert.ok(readFileSync(done.patch,'utf8').includes('+change T2'))
   })
 }

 test('plan-stop remains cancelled after restart',async t=>{
   const {p,calls,restart}=await fixture(t)
   await p.control({room,version:1,action:'plan-stop'},people)
   await p.close()
   const next=restart()
   assert.equal(next.get(room).status,'cancelled')
   assert.equal(next.busy(room),false)
   assert.equal(calls.length,3)
 })

 test('missing integration directory blocks recovery',async t=>{
   const {p,storage,restart}=await fixture(t)
   await p.close()
   await removeTree(join(storage.get(key).dir,'integration'))
   const next=restart()
   assert.equal(next.get(room).status,'blocked')
   assert.equal(storage.get(key).status,'blocked')
   assert.equal(next.busy(room),false)
 })
})

describe('acceptance checks',()=>{
 const room='checks',people=pair()
 const script=(file,text)=>`import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
assert.match(readFileSync('${file}','utf8'),/${text}/)
`
 const check=(name,expect,file,text)=>({name,expect,script:script(file,text)})
 const task=(id,file,checks,deps=[])=>({id,title:id,acceptance:'add '+file,files:[file],inputs:[],deps,...(checks?{checks}:{})})
 async function run(t,tasks,ask,files={'gate.test.mjs':gate,'kept.txt':'kept\n'}){
   const {repo,open}=await repository(t,files)
   const calls=[]
   const p=open(memoryStorage(),{readUsage:false,ask:async(member,hint,data)=>{
     calls.push({hint,...structuredClone(data)})
     return ask(data,calls)
   }})
   const {hash}=await p.control({room,version:0,action:'plan-draft',repo,test:'node',json:JSON.stringify({goal:'checked',tasks})},people)
   await p.control({room,version:1,action:'plan-approve',hash},people)
   return {repo,calls,plan:await settled(p,room)}
 }
 const write=(task,content)=>({files:[{path:task.files[0],content}]})

 test('a new check must fail first, rejects a wrong result and passes after the repair',async t=>{
   const {calls,plan,repo}=await run(t,[task('T1','a.txt',[check('a says ready','new','a.txt','ready'),check('kept stays','keep','kept.txt','kept')])],
     ({op,task,feedback})=>op==='review'?{approved:true,reason:'ok'}:write(task,feedback?'ready\n':'wrong\n'))
   assert.equal(plan.status,'done',plan.error)
   const [done]=plan.tasks
   assert.equal(done.attempt,2)
   assert.deepEqual(done.checks.map(c=>c.before),['fail','pass'])
   assert.equal(plan.gateNotes,undefined)
   const work=calls.filter(c=>c.op==='implement')
   assert.equal(work.length,2)
   assert.match(work[0].hint,/已锁定的验收检查/)
   assert.deepEqual(work[0].checks,plan.spec.plan.tasks[0].checks)
   assert.match(work[1].feedback,/检查 T1 a says ready：失败/)
   assert.match(work[1].feedback,/AssertionError/)
   // Only finished work reaches a reviewer, and the reviewer sees what was already proven.
   const reviews=calls.filter(c=>c.op==='review')
   assert.equal(reviews.length,1)
   assert.equal(reviews[0].checks[0].before,'fail')
   assert.match(reviews[0].tests,/检查 T1 a says ready：通过/)
   assert.ok(!readFileSync(plan.patch,'utf8').includes('roundtable-checks'))
   assert.equal(await git(repo,'status','--porcelain'),'')
 })

 test('weak and broken starting points are reported without blocking the plan',async t=>{
   const {plan}=await run(t,[task('T1','a.txt',[check('already true','new','kept.txt','kept'),check('never true','keep','kept.txt','absent')])],
     ({op,task})=>op==='review'?{approved:true,reason:'ok'}:write(task,'x\n'))
   assert.equal(plan.status,'done',plan.error)
   assert.equal(plan.tasks[0].attempt,1)
   assert.deepEqual(plan.gateNotes,['检查 T1 already true：改动前已经通过，不能证明改动有效','检查 T1 never true：改动前就不通过，已跳过，请人工核对'])
   assert.match(plan.summary,/请人工核对/)
 })

 test('a later task cannot undo an integrated check',async t=>{
   const second={...task('T2','a.txt',undefined,['T1']),inputs:[]}
   const {calls,plan}=await run(t,[task('T1','a.txt',[check('a says ready','new','a.txt','ready')]),second],
     ({op,task,feedback})=>op==='review'?{approved:true,reason:'ok'}:write(task,task.id==='T1'?'ready\n':feedback?'ready and more\n':'replaced\n'))
   assert.equal(plan.status,'done',plan.error)
   assert.deepEqual(plan.tasks.map(x=>x.attempt),[1,2])
   assert.match(calls.find(c=>c.op==='implement'&&c.task.id==='T2'&&c.feedback).feedback,/集成门禁失败[\s\S]*检查 T1 a says ready/)
 })

 test('a redesigned task keeps its checks until every part is integrated',async t=>{
   const parts=[task('P1','a.txt'),task('P2','b.txt',undefined,['P1'])]
   let last=0
   const {calls,plan}=await run(t,[{...task('T1','a.txt',[check('b says ready','new','b.txt','ready')]),files:['a.txt','b.txt']}],
     ({op,task})=>{
       if(op==='review')return {approved:true,reason:'ok'}
       if(op==='redesign')return {tasks:parts}
       return write(task,task.id==='P2'&&last++?'ready\n':'draft\n')
     })
   assert.equal(plan.status,'done',plan.error)
   assert.equal(calls.find(c=>c.op==='redesign').checks[0].name,'b says ready')
   assert.deepEqual(plan.tasks.map(x=>[x.id,x.state,x.attempt]),[['T1','replaced',2],['P1','integrated',1],['P2','integrated',2]])
   assert.equal(calls.find(c=>c.task?.id==='P1').checks[0].name,'b says ready')
   assert.equal(plan.gateNotes,undefined)
 })

 test('reject malformed checks and the reserved folder without running anything',async t=>{
   const {root,repo,open}=await repository(t)
   const p=open(memoryStorage(),{ask:async()=>assert.fail('no model call')})
   const marker=join(root,'ran')
   const draft=x=>p.control({room,version:0,action:'plan-draft',repo,test:'node',json:JSON.stringify({goal:'g',tasks:[x]})},people)
   const valid={name:'n',expect:'new',script:'1'}
   for(const [changes,pattern] of [
     [{checks:{}},/应为数组/],[{checks:Array(5).fill(valid)},/最多 4 条/],[{checks:[{...valid,name:'a\nb'}]},/name/],
     [{checks:[{...valid,expect:'maybe'}]},/expect/],[{checks:[{...valid,script:'x'.repeat(4001)}]},/script/],
     [{files:['.roundtable-checks/a.mjs']},/保留/],[{checks:[{...valid,script:'const ='}]},/T1 的检查「n」有语法错误：SyntaxError/]
   ])await assert.rejects(draft({...task('T1','a.txt'),...changes}),pattern)
   const saved=await draft(task('T1','a.txt',[{...valid,script:`import {writeFileSync} from 'node:fs';writeFileSync(${JSON.stringify(marker)},'')`}]))
   assert.equal(saved.status,'draft')
   assert.equal(existsSync(marker),false,'a draft must not run its checks before approval')
 })
})

describe('planning without the user arranging it',()=>{
 const room='auto',key='plan/'+room
 const team=[['codex','reviewer'],['claude','architect'],['agy','writer']].map(([runtime,role])=>({who:runtime,runtime,role,model:''}))
 const usage=table=>async p=>table[p.who]===undefined?null:{remaining:table[p.who],resetAt:Date.now()+3600000}
 const one=(files=['a.txt'],extra={})=>({id:'T1',title:'T1',acceptance:'add a',files,inputs:[],deps:[],...extra})
 const draft=(p,repo,people,task=one(),name=room)=>p.control({room:name,version:0,action:'plan-draft',repo,test:'node',json:JSON.stringify({goal:'g',tasks:[task]})},people)
 const answer=({op,task})=>op==='review'?{approved:true,reason:'ok'}:change(task)

 test('a failed drafter is replaced and the draft carries strengths, quota and a forecast',async t=>{
   const {repo,open}=await repository(t),storage=memoryStorage(),asked=[]
   const p=open(storage,{readUsage:usage({codex:80,claude:90}),ask:async(member,_rules,data)=>{
     asked.push([member.who,data])
     if(member.who==='claude')throw Error('登录已失效')
     return {goal:'g',tasks:[one()]}
   }})
   await p.control({room,version:0,action:'plan-generate',repo,test:'node',goal:'g'},team)
   const x=await settled(p,room)
   assert.equal(x.status,'draft',x.error)
   assert.equal(asked[0][0],'claude','the architect drafts first')
   assert.equal(asked.length,2)
   assert.equal(x.author,asked[1][0])
   assert.match(x.spec.repairs[0].action,/改由 .* 起草/)
   assert.match(x.spec.repairs[0].errors[0].detail,/登录已失效/)
   const {roster}=asked[0][1]
   assert.equal(roster.find(m=>m.who==='claude').remaining,90)
   assert.equal('remaining' in roster.find(m=>m.who==='agy'),false)
   assert.ok(roster.every(m=>m.strengths.length))
   await until(()=>storage.get(key).forecast)
   assert.match(storage.get(key).forecast.text,/预计 .*完成 1 个任务/)
   assert.deepEqual(storage.get(key).forecast.unknown,['agy'])
   assert.equal(storage.get(key).hash,x.hash)
 })

 test('a member short of quota does not draft while another can',async t=>{
   const {repo,open}=await repository(t),asked=[]
   const p=open(memoryStorage(),{readUsage:usage({codex:80,claude:10,agy:80}),ask:async member=>{asked.push(member.who);return {goal:'g',tasks:[one()]}}})
   await p.control({room,version:0,action:'plan-generate',repo,test:'node',goal:'g'},team)
   assert.equal((await settled(p,room)).status,'draft')
   assert.equal(asked.length,1)
   assert.notEqual(asked[0],'claude')
 })

 test('approval adopts unrelated commits and a changed team, and refuses touched files',async t=>{
   const {repo,open}=await repository(t,{'gate.test.mjs':gate,'read.txt':'1\n','other.txt':'1\n'})
   const p=open(memoryStorage(),{readUsage:false,ask:async(_m,_r,data)=>answer(data)})
   const x=await draft(p,repo,pair(),one(['a.txt'],{inputs:['read.txt']}))
   const edit=async file=>{writeFileSync(join(repo,file),'2\n');await git(repo,'add','.');await commit(repo,file)}
   await edit('other.txt')
   const head=await git(repo,'rev-parse','HEAD')
   const people=[...pair().slice(0,1),{who:'C',runtime:'oauth'}]
   await assert.rejects(p.control({room,version:1,action:'plan-approve',hash:x.hash},people.slice(0,1)),/至少两位/)
   await p.control({room,version:1,action:'plan-approve',hash:x.hash},people)
   const done=await settled(p,room)
   assert.equal(done.status,'done',done.error)
   assert.equal(done.spec.base,head)
   assert.deepEqual(done.spec.people.map(m=>m.who),['A','C'])
   assert.match(done.summary,/已改用最新提交/)
   assert.match(done.summary,/按当前成员重新分工/)

   const next=await p.control({room,version:1,action:'plan-draft',repo,test:'node',json:JSON.stringify({goal:'g',tasks:[one(['b.txt'],{inputs:['read.txt']})]})},pair())
   await edit('read.txt')
   await assert.rejects(p.control({room,version:2,action:'plan-approve',hash:next.hash},pair()),/已有新提交.*read\.txt/)
   assert.equal(p.get(room).status,'draft')
 })

 test('a fixed owner who left the team still needs a new draft',async t=>{
   const {repo,open}=await repository(t)
   const p=open(memoryStorage(),{readUsage:false})
   const x=await draft(p,repo,pair(),one(['a.txt'],{owner:'B'}))
   await assert.rejects(p.control({room,version:1,action:'plan-approve',hash:x.hash},[pair()[0],{who:'C',runtime:'oauth'}]),/已停用或移除.*B/)
 })

 test('a later plan leaves the quota an earlier plan on the same account still needs',async t=>{
   const {repo,open}=await repository(t),storage=memoryStorage()
   const people=['one','two'].map(who=>({who,runtime:'codex',model:''}))
   let release
   const held=new Promise(resolve=>{release=resolve})
   const p=open(storage,{readUsage:usage({one:90,two:90}),ask:async(_m,_r,data,signal)=>{
     await Promise.race([held,new Promise((_,fail)=>signal.addEventListener('abort',()=>fail(signal.reason),{once:true}))])
     return answer(data)
   }})
   for(const name of ['first','second']){
     const x=await draft(p,repo,people,one(),name)
     await p.control({room:name,version:1,action:'plan-approve',hash:x.hash},people)
     await until(()=>storage.get('plan/'+name).usage,20000)
     await delay(20)
   }
   const members=name=>p.get(name).sched.members
   assert.ok(members('first').every(m=>!m.reserved),'the earlier plan never waits for the later one')
   assert.ok(members('second').every(m=>m.reserved>0))
   assert.ok(members('second').every(m=>m.quota.remaining<90))
   release()
   for(const name of ['first','second'])assert.equal((await settled(p,name)).status,'done')
   assert.ok(Object.values(storage.get('call-minutes/v1')).some(x=>Object.values(x).some(v=>v.n>=1)))
 })

 test('reading one more committed file needs no approval, an absent one does',async t=>{
   for(const [file,status] of [['extra.txt','done'],['absent.txt','blocked']]){
     await t.test(file,async t=>{
       const {repo,open}=await repository(t,{'gate.test.mjs':gate,'extra.txt':'x\n'})
       let asked=0
       const p=open(memoryStorage(),{readUsage:false,ask:async(_m,_r,data)=>data.op==='implement'&&!data.task.inputs.includes(file)&&++asked<4
         // A folder in the same request is skipped, not a reason to stop for the user.
         ?{revision:{reason:'需要参考',change:{inputs:[file,'src/','src']}}}:answer(data)})
       const x=await draft(p,repo,pair())
       await p.control({room,version:1,action:'plan-approve',hash:x.hash},pair())
       const end=await settled(p,room)
       assert.equal(end.status,status,end.error)
       assert.equal(end.proposals.length,status==='done'?0:1)
       if(status==='done')assert.deepEqual(end.tasks[0].inputs,[file])
     })
   }
 })
})

describe('plan decisions',()=>{
 const room='decide',key='plan/'+room
 const people=pair()
 const decision={room,version:1,action:'plan-decide',task:'T3',choice:'retry'}
 const task=(id,file,deps=[])=>({id,title:id,acceptance:'add '+file,files:[file],inputs:[],deps})
 const json=JSON.stringify({goal:'deliver changes',tasks:[task('T1','first.txt'),task('T2','second.txt',['T1'])]})

 for(const choice of ['retry','drop']){
   test('plan-decide '+choice+' after two rejected redesign attempts',async t=>{
     const {root,repo,open}=await repository(t)
     const storage=memoryStorage(),calls=[]
     let accept=false
     const ask=async(_member,_hint,{op,task:current})=>{
       if(op==='redesign')return {tasks:[task('T3','second.txt')]}
       if(op==='review')return {approved:current.id==='T1'||accept,reason:'review '+current.id}
       assert.equal(op,'implement')
       calls.push(current.id)
       return change(current)
     }
     const p=open(storage,{ask,readUsage:false})
     const {hash}=await p.control({room,version:0,action:'plan-draft',repo,test:'node',json},people)
     await assert.rejects(p.control(decision,people),/受阻/)
     await p.control({room,version:1,action:'plan-approve',hash},people)
     const blocked=await settled(p,room)
     assert.equal(blocked.status,'blocked',blocked.error)
     assert.deepEqual(calls,['T1','T2','T2','T3','T3'])
     assert.deepEqual(blocked.partialTasks,['T1'])
     const pending=blocked.tasks.find(x=>x.id==='T3')
     assert.equal(pending.state,'blocked')
     assert.equal(pending.decide,true)
     assert.match(pending.question,/重新设计后仍两次未通过/)
     assert.equal(blocked.sched.tasks.find(x=>x.id==='T3').state,'needs-user')
     await assert.rejects(p.control({...decision,version:0},people),/版本/)
     await assert.rejects(p.control({...decision,choice:'skip'},people),/重试.*放弃/)
     await assert.rejects(p.control({...decision,task:'T1'},people),/无需用户决定/)
     storage.set(key,{...blocked,dir:join(root,'missing')})
     await assert.rejects(p.control(decision,people),/集成目录/)
     storage.set(key,blocked)

     accept=true
     const running=await p.control({...decision,choice},people)
     assert.equal(running.status,'running')
     await assert.rejects(p.control(decision,people),/停止当前执行/)
     const done=await settled(p,room)
     assert.equal(done.status,'done',done.error)
     assert.equal(done.dir,blocked.dir)
     assert.equal(done.version,blocked.version)
     assert.equal(done.tasks[0].commit,blocked.tasks[0].commit)
     for(const k of ['error','partial','partialTasks'])assert.equal(done[k],undefined)
     const decided=done.tasks.find(x=>x.id==='T3')
     assert.equal(decided.state,choice==='retry'?'integrated':'dropped')
     for(const k of ['error','question','decide'])assert.equal(decided[k],undefined)
     assert.deepEqual(calls,['T1','T2','T2','T3','T3',...(choice==='retry'?['T3']:[])])
     const patch=readFileSync(done.patch,'utf8')
     assert.match(patch,/\+change T1/)
     assert.equal(patch.includes('+change T3'),choice==='retry')
     assert.doesNotMatch(patch,/\+change T2/)
   })
 }

 test('plan-decide needs an open project, not a writable room',async t=>{
   workspace(t)
   const {manager}=await import('../src/team/team.mjs')
   const storage=new Map([['project/'+room,{path:process.cwd()}]])
   const team=manager({storage},()=>({events:[],tasks:[],cursor:0}))
   try{
     await assert.rejects(team.request({...decision,op:'read'}),/版本已变化/)
     assert.equal(team.permissions(room).permission,'read')
     storage.delete('project/'+room)
     await assert.rejects(team.request({...decision,op:'read'}),/请先打开计划所在的项目/)
   }finally{await team.drain()}
 })
})

describe('partial delivery',()=>{
 async function applyAtBase(sourceRepo,base,targetDir,patchPath){
   mkdirSync(targetDir,{recursive:true})
   await git(targetDir,'init','-q')
   await git(targetDir,'fetch','--no-tags','--no-recurse-submodules',sourceRepo,base)
   await git(targetDir,'checkout','-q',base)
   await git(targetDir,'apply',patchPath)
 }

 async function integratedChange(t){
  const {root:tmp}=workspace(t)
  const runDir=join(tmp,'run-ok')
  const integrated=join(runDir,'integration')
  const base=await initRepo(integrated,{'hello.txt':'base\n'})
  writeFileSync(join(integrated,'hello.txt'),'base\ntask-1\n')
  writeFileSync(join(integrated,'added.txt'),'created by T1\n')
  await git(integrated,'add','hello.txt','added.txt')
  await commit(integrated,'Integrate T1')
  const head=await git(integrated,'rev-parse','HEAD')
  return {tmp,runDir,integrated,base,head}
 }

 test('partialDelivery writes an applicable patch for integrated tasks',async t=>{
  const {tmp,runDir,integrated,base,head}=await integratedChange(t)
  const run={
    dir:runDir,
    head,
    spec:{base},
    tasks:[
      {id:'T1',state:'integrated'},
      {id:'T2',state:'blocked'},
      {id:'T3',state:'waiting'}
    ]
  }
  const patchPath=await partialDelivery(run)
  assert.equal(patchPath,join(runDir,'partial.patch'))
  assert.equal(run.partial,patchPath)
  assert.deepEqual(run.partialTasks,['T1'])
  assert.equal(existsSync(patchPath),true)

  const applied=join(tmp,'applied-unit')
  await applyAtBase(integrated,base,applied,patchPath)
  assert.equal(readFileSync(join(applied,'hello.txt'),'utf8'),'base\ntask-1\n')
  assert.equal(readFileSync(join(applied,'added.txt'),'utf8'),'created by T1\n')
 })

 async function unchanged(t){
  const {root:tmp}=workspace(t)
  const sameDir=join(tmp,'run-same')
  const sameIntegrated=join(sameDir,'integration')
  const sameBase=await initRepo(sameIntegrated,{'hello.txt':'base\n'})
  return {sameDir,sameBase}
 }

 test('skip partial delivery when head equals base',async t=>{
  const {sameDir,sameBase}=await unchanged(t)
  const runEqual={dir:sameDir,head:sameBase,spec:{base:sameBase},tasks:[{id:'T1',state:'pending'}]}
  assert.equal(await partialDelivery(runEqual),null)
  assert.equal(runEqual.partial,undefined)
  assert.equal(runEqual.partialTasks,undefined)
  assert.equal(existsSync(join(sameDir,'partial.patch')),false)
 })
 test('skip partial delivery when head is missing',async t=>{
  const {sameDir,sameBase}=await unchanged(t)
  const runMissingHead={dir:sameDir,spec:{base:sameBase},tasks:[{id:'T1',state:'pending'}]}
  assert.equal(await partialDelivery(runMissingHead),null)
  assert.equal(runMissingHead.partial,undefined)
  assert.equal(runMissingHead.partialTasks,undefined)
  assert.equal(existsSync(join(sameDir,'partial.patch')),false)
 })
 test('ignore a missing integration directory',async t=>{
  const {tmp,head,base}=await integratedChange(t)
  const noIntegrationDir=join(tmp,'run-no-integration')
  mkdirSync(noIntegrationDir,{recursive:true})
  const runNoIntegration={dir:noIntegrationDir,head,spec:{base},tasks:[{id:'T1',state:'integrated'}]}
  assert.equal(await partialDelivery(runNoIntegration),null)
  assert.equal(runNoIntegration.partial,undefined)
  assert.equal(runNoIntegration.partialTasks,undefined)
  assert.equal(existsSync(join(noIntegrationDir,'partial.patch')),false)
 })
 test('ignore a broken integration repository',async t=>{
  const {tmp,head,base}=await integratedChange(t)
  const brokenDir=join(tmp,'run-broken')
  mkdirSync(join(brokenDir,'integration'),{recursive:true})
  const runBroken={dir:brokenDir,head,spec:{base},tasks:[{id:'T1',state:'integrated'}]}
  assert.equal(await partialDelivery(runBroken),null)
  assert.equal(runBroken.partial,undefined)
  assert.equal(runBroken.partialTasks,undefined)
  assert.equal(existsSync(join(brokenDir,'partial.patch')),false)
 })

 const people=[
   {who:'eng',role:'engineer'},
   {who:'rev',role:'auditor'}
 ]
 const planJson=JSON.stringify({
   goal:'验证计划受阻、停止与完成时的补丁行为',
   constraints:'保持测试通过',
   coordinator:'',
   tasks:[
     {id:'T1',title:'实现模块一',acceptance:'写出 t1.mjs',deps:[],inputs:[],files:['t1.mjs'],owner:'eng'},
     {id:'T2',title:'实现模块二',acceptance:'写出 t2.mjs',deps:['T1'],inputs:['t1.mjs'],files:['t2.mjs'],owner:'eng'}
   ]
 })

 async function launch(t,room,ask){
  const {root:tmp,repo,base,open}=await repository(t,{
    'smoke.test.mjs':"import test from 'node:test'\ntest('smoke',()=>{})\n"
  })
  const storage=new Map()
  const p=open(storage,{root:join(tmp,'runs-root'),ask})
  const draft=await p.control({room,action:'plan-draft',version:0,repo,test:'node',json:planJson},people)
  await p.control({room,action:'plan-approve',version:draft.version,hash:draft.hash},people)
  return {p,tmp,repo,base,storage,draft}
 }

 function implement(first,second){
  return async(_member,_rules,data,signal)=>{
   if(data.op==='review')return {approved:true,reason:'审查通过'}
   if(data.op==='implement'&&data.task?.id==='T1'){
     return {files:[{path:'t1.mjs',content:first}]}
   }
   if(data.op==='implement'&&data.task?.id==='T2')return second(signal)
   throw Error('unexpected op '+data.op)
  }
 }

 test('export only integrated work after a blocked task',async t=>{
  const ask=implement('export const t1 = "blocked-case"\n',()=>{
    throw Object.assign(Error('T2 失败'),{transient:false})
  })
  const {p,tmp,repo,base}=await launch(t,'room-blocked',ask)
  const res=await settled(p,'room-blocked',120000)
  assert.equal(res.status,'blocked')
  assert.equal(res.partial,join(res.dir,'partial.patch'))
  assert.equal(existsSync(res.partial),true)
  assert.deepEqual(res.partialTasks,['T1'])
  assert.equal(res.patch,undefined)
  assert.equal(existsSync(join(res.dir,'delivery.patch')),false)
  const saved=JSON.parse(readFileSync(join(res.dir,'record.json'),'utf8'))
  assert.equal(saved.partial,res.partial)
  assert.deepEqual(saved.partialTasks,['T1'])

  const applied=join(tmp,'applied-blocked')
  await applyAtBase(repo,base,applied,res.partial)
  assert.equal(readFileSync(join(applied,'t1.mjs'),'utf8'),'export const t1 = "blocked-case"\n')
  assert.equal(existsSync(join(applied,'t2.mjs')),false)
 })

 test('export only integrated work after cancellation',async t=>{
  let started=false
  const ask=implement('export const t1 = "stopped-case"\n',signal=>{
    started=true
    return new Promise((_,reject)=>{
      signal.throwIfAborted()
      signal.addEventListener('abort',()=>reject(signal.reason),{once:true})
    })
  })
  const {p,tmp,repo,base,draft}=await launch(t,'room-stopped',ask)
  await until(()=>started||!p.busy('room-stopped'),120000)
  assert.ok(started,'T2 did not start')
  const res=await p.control({room:'room-stopped',action:'plan-stop',version:draft.version},people)
  assert.equal(res.status,'cancelled')
  assert.equal(res.partial,join(res.dir,'partial.patch'))
  assert.equal(existsSync(res.partial),true)
  assert.deepEqual(res.partialTasks,['T1'])
  assert.equal(res.patch,undefined)
  assert.equal(existsSync(join(res.dir,'delivery.patch')),false)
  const saved=JSON.parse(readFileSync(join(res.dir,'record.json'),'utf8'))
  assert.equal(saved.partial,res.partial)
  assert.deepEqual(saved.partialTasks,['T1'])

  const applied=join(tmp,'applied-stopped')
  await applyAtBase(repo,base,applied,res.partial)
  assert.equal(readFileSync(join(applied,'t1.mjs'),'utf8'),'export const t1 = "stopped-case"\n')
  assert.equal(existsSync(join(applied,'t2.mjs')),false)
 })

 async function completed(t){
  const ask=implement('export const t1 = 10\n',()=>({
    files:[{path:'t2.mjs',content:'import {t1} from "./t1.mjs"\nexport const t2 = t1 + 5\n'}]
  }))
  const context=await launch(t,'room-done',ask)
  const res=await settled(context.p,'room-done',120000)
  assert.equal(res.status,'done')
  return {...context,res}
 }

 test('completed plans have only the delivery patch',async t=>{
  const {res}=await completed(t)
  assert.equal(res.patch,join(res.dir,'delivery.patch'))
  assert.equal(existsSync(res.patch),true)
  assert.equal(res.partial,undefined)
  assert.equal(res.partialTasks,undefined)
  assert.equal(existsSync(join(res.dir,'partial.patch')),false)
 })

 test('a lost integration copy blocks recovery without exporting a patch',async t=>{
  const {p,tmp,base,storage,res}=await completed(t)
  const lostDir=join(tmp,'run-lost-integration')
  mkdirSync(lostDir,{recursive:true})
  storage.set('plan/room-interrupted',{
    room:'room-interrupted',
    version:1,
    status:'running',
    dir:lostDir,
    head:res.head,
    spec:{base},
    tasks:[{id:'T1',state:'integrated'}]
  })
  const interrupted=p.get('room-interrupted')
  assert.equal(interrupted.status,'blocked')
  await delay(200)
  assert.equal(storage.get('plan/room-interrupted').partial,undefined)
  assert.equal(existsSync(join(lostDir,'partial.patch')),false)
 })

 test('blocked plans with no integrations have no partial patch',async t=>{
  const {p}=await launch(t,'room-no-integrated',async()=>{throw Object.assign(Error('T1 失败'),{transient:false})})
  const res=await settled(p,'room-no-integrated',120000)
  assert.equal(res.status,'blocked')
  assert.equal(res.partial,undefined)
  assert.equal(res.partialTasks,undefined)
  assert.equal(existsSync(join(res.dir,'partial.patch')),false)
 })
})

describe('branch delivery',()=>{
 test('delivery squashes integrated tasks without disturbing the current checkout',async t=>{
  const {root,repo,base}=await repository(t)
  const integration=join(root,'integration')
  await git(repo,'clone','-q',repo,integration)
  await git(integration,'checkout','-qb','integration')
  const tasks=['T1','T2'].map(id=>({id,title:'实现 '+id+'\n说明',state:'integrated'}))
  for(const {id} of tasks){
    writeFileSync(join(integration,id),id)
    await git(integration,'add',id)
    await commit(integration,id)
  }
  const head=await git(integration,'rev-parse','HEAD')
  const spec={repo,base,plan:{goal:'交付两项改动\n其他内容'}}
  const run={dir:root,status:'done',version:3,spec,head,summary:'完成',tasks:[...tasks,{id:'T3',state:'blocked',title:'忽略'}]}
  const tracked=join(repo,'gate.test.mjs'),extra=join(repo,'extra')
  writeFileSync(tracked,'staged')
  await git(repo,'add','gate.test.mjs')
  writeFileSync(tracked,'unstaged')
  writeFileSync(extra,'untracked')
  const index=()=>readFileSync(join(repo,'.git','index'))
  const before=index()
  const name='roundtable/plan-v3'
  for(const candidate of [undefined,base]){
    const skipped={...run,head:candidate}
    await deliverBranch(skipped)
    assert.equal(skipped.branch,undefined)
    assert.equal(skipped.branchError,undefined)
  }
  const mismatch={...run,head:await git(integration,'rev-parse','HEAD^')}
  await deliverBranch(mismatch)
  assert.match(mismatch.branchError,/不一致/)
  assert.equal(mismatch.status,'done')
  assert.equal(mismatch.branch,undefined)
  const second=structuredClone(run)
  await deliverBranch(run)
  assert.equal(run.branch?.name,name,run.branchError)
  const id=run.branch.commit
  assert.equal(await git(repo,'rev-parse',name),id)
  assert.equal(await git(repo,'show','-s','--format=%P',id),base)
  assert.equal(await git(repo,'rev-parse',id+'^{tree}'),await git(integration,'rev-parse','HEAD^{tree}'))
  assert.equal(await git(repo,'show','-s','--format=%B',id),'交付两项改动\n\n- T1 实现 T1\n- T2 实现 T2\n\nRoundtable 计划 v3')
  assert.equal(await git(repo,'show','-s','--format=%an %ae %cn %ce',id),'Roundtable roundtable@localhost Roundtable roundtable@localhost')
  assert.equal(run.summary,'完成\n已提交到分支 '+name+'（未合并）')
  await deliverBranch(run)
  const context=await planContext(run)
  assert.deepEqual([context.branch,context.files,context.state],[name,['T1','T2'],'已交付'])
  assert.match(context.note,/尚未合入/)
  assert.match(context.diff,/\+T1[^]*\+T2/)
  assert.match((await planContext(run,20)).diff,/已省略/)
  const merged=join(root,'merged')
  await git(repo,'clone','-q',repo,merged)
  await git(merged,'fetch','-q','origin',name)
  await git(merged,'merge','-q','--ff-only','FETCH_HEAD')
  const after=await planContext({...run,spec:{...spec,repo:merged}})
  assert.match(after.note,/已合入/)
  // The page reads the same state, also when the user edited the delivery while merging it.
  const waiting=await deliveryState(run)
  assert.equal(waiting.state,'open')
  assert.deepEqual(waiting.files,['T1','T2'].map(path=>({path,added:1,removed:0})))
  const amended=join(root,'amended')
  await git(repo,'clone','-q',repo,amended)
  await git(amended,'fetch','-q','origin',name)
  await git(amended,'cherry-pick','FETCH_HEAD')
  writeFileSync(join(amended,'T1'),'edited while merging')
  await git(amended,'commit','-qa','--amend','--no-edit')
  assert.equal((await deliveryState({...run,spec:{...spec,repo:amended}})).state,'merged')
  const dropped=join(root,'dropped')
  await git(repo,'clone','-q',repo,dropped)
  await git(dropped,'fetch','-q','origin',name)
  assert.equal((await deliveryState({...run,spec:{...spec,repo:dropped}})).state,'deleted')
  // Later work on the same files must not turn a squash merge back into an open delivery.
  const squashed=join(root,'squashed')
  await git(repo,'clone','-q',repo,squashed)
  await git(squashed,'fetch','-q','origin',name+':'+name)
  await git(squashed,'merge','-q','--squash',name)
  await git(squashed,'commit','-qm','squash','--date','2020-01-01T00:00:00Z')
  writeFileSync(join(squashed,'T1'),'changed again')
  await git(squashed,'commit','-qam','later')
  const later={...run,spec:{...spec,repo:squashed}}
  assert.equal((await deliveryState(later,0)).state,'merged')
  await git(squashed,'reset','-q','--hard',base)
  assert.equal((await deliveryState(later,0)).state,'open')
  assert.equal((await deliveryState(later,0)).target,'refs/heads/main')
  assert.equal(await deliveryState({...run,status:'draft'}),undefined)
  assert.equal(after.diff,undefined)
  assert.deepEqual(await planContext({...run,status:'blocked',error:'等待决定'}),{version:3,state:'受阻',goal:spec.plan.goal,error:'等待决定'})
  assert.equal(await planContext({version:1,status:'planning'}),undefined)
  assert.equal((await planContext({...run,spec:{...spec,repo:join(root,'missing')}})).branch,undefined)
  await git(repo,'config','user.name','Test')
  await git(repo,'config','user.email','test@example.invalid')
  second.spec.plan.goal='计'.repeat(73)
  second.tasks[0].title='题'.repeat(101)
  await deliverBranch(second)
  assert.equal(second.branch?.name,name+'-2',second.branchError)
  assert.equal(await git(repo,'show','-s','--format=%an %ae',name+'-2'),'Test test@example.invalid')
  assert.equal(await git(repo,'show','-s','--format=%B',name+'-2'),'计'.repeat(71)+'…\n\n- T1 '+'题'.repeat(99)+'…\n- T2 实现 T2\n\nRoundtable 计划 v3')
  const single={...structuredClone(run),version:4,branch:undefined,tasks:[tasks[0]]}
  await deliverBranch(single)
  assert.equal(await git(repo,'show','-s','--format=%s',single.branch.name),'实现 T1')
  assert.equal(await git(repo,'rev-parse',name),id)
  assert.equal(await git(repo,'rev-parse','HEAD'),base)
  assert.equal(await git(repo,'symbolic-ref','HEAD'),'refs/heads/main')
  assert.deepEqual(index(),before)
  assert.equal(readFileSync(tracked,'utf8'),'unstaged')
  assert.equal(readFileSync(extra,'utf8'),'untracked')
 })

 test('planner persists the delivery branch and patch together',async t=>{
  const {repo,base,open}=await repository(t)
  const room='delivery',people=pair(),completed=[]
  const storage=memoryStorage((k,v)=>{
    if(k==='plan/'+room&&v.status==='done')completed.push(structuredClone(v.branch))
  })
  const p=open(storage,{ask:async(_member,_hint,{op,task})=>respond(op,task)})
  const json=twoChanges
  const {hash}=await p.control({room,version:0,action:'plan-draft',repo,test:'node',json},people)
  await p.control({room,version:1,action:'plan-approve',hash},people)
  const run=await settled(p,room)
  assert.equal(run.status,'done',run.error)
  assert.equal(run.branch?.name,'roundtable/plan-v1',run.branchError)
  assert.deepEqual(completed,[run.branch])
  assert.deepEqual(JSON.parse(readFileSync(join(run.dir,'record.json'),'utf8')).branch,run.branch)
  assert.equal(await git(repo,'rev-parse',run.branch.name),run.branch.commit)
  assert.equal(await git(repo,'rev-parse','HEAD'),base)
  const patch=readFileSync(run.patch,'utf8')
  for(const id of ['T1','T2']){
    assert.ok(patch.includes('+change '+id))
    assert.equal(await git(repo,'show',run.branch.name+':'+id+'.txt'),'change '+id)
  }
  // The next plan starts from code without the delivery. Say so until the branch is merged or dropped.
  const next=await p.control({room,version:1,action:'plan-draft',repo,test:'node',json},people)
  assert.match(next.notice,/计划 v1 的改动还在分支 roundtable\/plan-v1 上/)
  assert.equal((await unmerged(next)).branch,'roundtable/plan-v1')
  assert.match((await planContext(next)).delivered.diff,/change T1/)
  await git(repo,'branch','-D','roundtable/plan-v1')
  assert.equal(await unmerged(next),undefined)
  assert.equal((await p.control({room,version:2,action:'plan-draft',repo,test:'node',json},people)).notice,undefined)
 })
})

describe('plan generation',()=>{
 const people=[{who:'A',role:'architect',runtime:'claude'},{who:'B',role:'engineer',runtime:'codex'}]
 const task=(id,file,extra={})=>({id,title:id,acceptance:'exact value',files:[file],owner:'',...extra})
 const goal='change value'
 async function setup(t){
  const {repo,open}=await repository(t,{
    'value.mjs':'export default 1',
    'verify-value.mjs':"import value from './value.mjs'"
  })
  const room='demo',storage=new Map([['project/'+room,{path:repo}]])
  const calls=[]
  let reply
  const p=open(storage,{ask:async(member,rules,data)=>{
   calls.push({member,rules,data})
   return {goal,...reply(data)}
  }})
  async function generate(fn,count,status='draft',input={goal},study){
   calls.length=0
   reply=fn
   await p.control({room,...input,action:'plan-generate',version:p.get(room)?.version??0},people,study)
   const result=await settled(p,room,90000)
   assert.equal(result.status,status,result.error)
   assert.equal(calls.length,count)
   return result
  }
  return {repo,generate,calls}
 }

 test('detect gates, repair dependencies and schedule unpinned work',async t=>{
  const {repo,generate,calls}=await setup(t)
  const {spec}=await generate(()=>({tasks:[task('A','new.mjs'),task('B','use.mjs',{inputs:['new.mjs']})]}),1)
  assert.equal(spec.repo,repo)
  assert.ok(spec.gates.length)
  assert.deepEqual(spec.gates,detect(repo))
  assert.deepEqual(spec.plan.tasks[1].deps,['A'])
  assert.ok(spec.repairs[0].errors.some(e=>e.code==='overlap'&&e.task==='B'))
  const {member,rules,data}=calls[0]
  assert.equal(member.role,'architect')
  assert.equal(data.goal,goal)
  assert.ok(data.files.includes('value.mjs'))
  assert.deepEqual(data.gates.map(g=>g.name),spec.gates.map(g=>g.name))
  assert.match(rules,/不要分配执行人/)
  assert.equal(spec.plan.tasks[0].owner,'')
  const sched=createPlan({...spec.plan,members:people})
  assert.equal(sched.tasks[0].pinned,null)
  assert.equal(schedule(sched,0)[0].who,'B')
 })
 test('mention an affected test only alongside a real error',async t=>{
  const {generate,calls}=await setup(t)
  const affected='verify-value.mjs'
  const alone=await generate(()=>({tasks:[task('V','value.mjs')]}),1)
  assert.deepEqual(alone.spec.repairs.at(-1).errors,[])
  assert.equal(calls[0].member.timeout,600000)
  const fixed=await generate(({errors})=>({tasks:[task('V','value.mjs',{inputs:errors?[affected]:['absent.mjs']})]}),2)
  assert.ok(calls[1].data.errors.some(e=>e.code==='possibly-missing'&&e.task==='V'&&e.detail===affected))
  assert.deepEqual(fixed.spec.plan.tasks[0].inputs,[affected])
 })
 test('keep the output scope with an explicit reason',async t=>{
  const {generate}=await setup(t)
  const kept=await generate(()=>({tasks:[task('V','value.mjs')],reason:'existing test covers it'}),1)
  assert.deepEqual(kept.spec.plan.tasks[0].files,['value.mjs'])
  assert.equal(kept.spec.repairs.at(-1).reason,'existing test covers it')
 })
 test('return a check that does not parse to the architect',async t=>{
  const {generate,calls}=await setup(t)
  const plan=await generate(({errors})=>({tasks:[task('A','new.mjs',{checks:[{name:'parses',expect:'new',script:errors?'process.exit(1)':'const ='}]})]}),2)
  assert.match(calls[0].rules,/checks/)
  assert.ok(calls[1].data.errors.some(e=>e.code==='invalid-check'&&e.task==='A'))
  assert.equal(plan.spec.plan.tasks[0].checks[0].script,'process.exit(1)')
 })
 test('change a draft in words, keeping the goal and what the user did not mention',async t=>{
  const {generate,calls}=await setup(t)
  await assert.rejects(generate(()=>({}),1,'draft',{change:'smaller'}),/没有可以修改的计划/)
  const first=await generate(()=>({question:'Both files?',tasks:[task('A','new.mjs'),task('B','other.mjs')]}),1)
  const next=await generate(({current})=>({goal:'reworded',tasks:current.tasks.slice(0,1)}),1,'draft',{goal:'',change:' drop B '})
  const {data,rules}=calls[0]
  assert.equal(data.goal,goal)
  assert.equal(data.change,'drop B')
  assert.equal(data.question,'Both files?')
  assert.equal(next.spec.question,undefined)
  assert.equal(next.spec.plan.goal,'reworded')
  assert.deepEqual(data.current,first.spec.plan)
  assert.match(rules,/没有提到的任务/)
  assert.deepEqual(next.spec.plan.tasks.map(t=>t.id),['A'])
  assert.equal(next.goal,goal)
  // A draft that failed its checks is changed the same way.
  const blocked=await generate(()=>({tasks:[task('C','cycle.mjs',{deps:['C']})]}),3,'blocked')
  await generate(()=>({tasks:[task('C','cycle.mjs')]}),1,'draft',{change:'no cycle'})
  assert.equal(calls[0].data.current,blocked.raw)
 })
 test('pass the latest research with its question to any goal',async t=>{
  const {generate,calls}=await setup(t)
  const study={phase:'done',question:'Which part is weakest?',public:{summary:{A:'2. fix the lock'}}}
  await generate(()=>({tasks:[task('A','new.mjs')]}),1,'draft',{goal:'do the second suggestion'},study)
  assert.deepEqual([calls[0].data.summary,calls[0].data.studied],['2. fix the lock',study.question])
  assert.match(calls[0].rules,/与 goal 无关时忽略/)
 })
 test('block persistent cycles after three attempts',async t=>{
  const {generate,calls}=await setup(t)
  const blocked=await generate(()=>({tasks:[task('C','cycle.mjs',{deps:['C']})]}),3,'blocked')
  assert.match(blocked.error,/？.*\n.*cycle/)
  assert.equal(blocked.repairs.length,3)
  assert.equal(calls[2].data.errors[0].code,'cycle')
  assert.equal(blocked.spec,undefined)
 })
})

test('idea becomes a proposal, only confirmed work runs, merge verifies both ends',async t=>{
 const {manager}=await import('../src/team/team.mjs')
 const {repo,root,base}=await repository(t)
 const storage=memoryStorage(),room='goal',key='plan/'+room,ops=[]
 storage.set('project/'+room,{path:repo})
 storage.set('members-v3',pair().map(p=>({...p,room,credit:10,paused:false})))
 const team=manager({storage},()=>({room,cursor:0,events:[],tasks:[]}),undefined,undefined,{
   root,readUsage:async()=>({remaining:95,resetAt:Date.now()+3600000}),
   ask:async(_member,_hint,{op,task})=>{
     ops.push(op)
     if(op!=='plan')return respond(op,task)
     return {goal:'add file',tasks:[{id:'T1',title:'add file',acceptance:'add a.txt',files:['a.txt'],checks:[
       {name:'file exists',expect:'new',script:"import {readFileSync} from 'node:fs';readFileSync('a.txt')"}]}]}
   }
 })
 t.after(()=>team.drain())
 const req=(action,extra={})=>team.request({room,op:'read',action,repo,version:0,...extra})
 await req('plan-generate',{goal:'I keep losing the note',test:'node'})
 await until(()=>storage.get(key)?.forecast||storage.get(key)?.status==='blocked')
 assert.equal(storage.get(key).status,'draft',storage.get(key).error)
 await Promise.all([team.tick(),team.tick()])
 const proposal=storage.get(key)
 assert.equal(proposal.status,'draft')
 assert.equal(proposal.goal,'I keep losing the note')
 assert.equal(proposal.spec.plan.goal,'add file')
 assert.deepEqual(ops,['plan'])
 await req('plan-approve',{hash:proposal.hash,version:1})
 await until(()=>['done','blocked'].includes(storage.get(key)?.status))
 const x=storage.get(key)
 assert.equal(x.status,'done',x.error)
 assert.deepEqual(ops,['plan','implement','review'])
 assert.equal(team.permissions(room).permission,'read')
 assert.equal(await git(repo,'rev-parse','HEAD'),base)
 const args={choice:'merge',version:1,hash:x.hash,commit:x.branch.commit,target:'refs/heads/main'}
 const merge=()=>req('plan-merge',args)
 await git(repo,'checkout','-qb','different')
 await assert.rejects(merge,/目标已变化/)
 await git(repo,'checkout','-q','main')
 writeFileSync(join(repo,'dirty'),'x')
 await assert.rejects(merge,/不干净/)
 rmSync(join(repo,'dirty'))
 await assert.rejects(req('plan-merge',{...args,commit:'other'}),/变化/)
 assert.deepEqual([(await deliveryState(x,0)).state,(await deliveryState(x)).target],['open','refs/heads/main'])
 await merge()
 assert.equal(await git(repo,'rev-parse','HEAD'),args.commit)
 assert.equal((await deliveryState(x,0)).state,'merged')
})
