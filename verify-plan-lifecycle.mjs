import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {setImmediate as tick} from 'node:timers/promises'

// Isolate the planner at its build boundary. No repository or model is needed.
const modules={
  './runtime.mjs':'export const inWorkspace=(_lead,_access,rules,data,call)=>call(rules,data)',
  './effort.mjs':'export const forStage=p=>p',
  './bus.mjs':'export const root="."',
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
const source=readFileSync(new URL('./src/plans.mjs',import.meta.url),'utf8').replace(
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
  assert.deepEqual(f.storage.get(key),next)
  clean(blocked)
})
test('late saves update only the historical version',async()=>{
  const f=await start(true)
  await tick()
  const next=await f.draft(f.p,1)
  f.lateSave()
  assert.equal(f.storage.get(key+'/1').late,true)
  assert.deepEqual(f.storage.get(key),next)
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
  assert.deepEqual(storage.get(key),next)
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
