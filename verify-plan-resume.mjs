import test from 'node:test'
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {existsSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {planner} from './src/plans.mjs'
import {resolveCommand,searchPath} from './src/platform.mjs'
import {removeTree} from './tests/fixtures.mjs'

const room='resume',key='plan/'+room
const people=['A','B'].map(who=>({who,runtime:'oauth'}))
const json=JSON.stringify({goal:'deliver both changes',tasks:['T1','T2'].map((id,i)=>({
  id,title:id,acceptance:'add '+id,files:[id+'.txt'],deps:i?['T1']:[]
}))})
async function until(predicate){
  const end=Date.now()+90000
  while(!predicate()){
    assert.ok(Date.now()<end,'planner did not settle')
    await delay(20)
  }
}

async function fixture(t,pause='implement'){
  const root=mkdtempSync(join(tmpdir(),'plan-resume-'))
  const repo=join(root,'repo')
  const planners=[]
  t.after(async()=>{
    for(const p of planners)await p.close()
    await removeTree(root)
  })
  mkdirSync(repo)
  async function git(...args){
    const [exe,argv]=resolveCommand('git',args,searchPath())
    await promisify(execFile)(exe,argv,{cwd:repo,windowsHide:true})
  }
  await git('init','-q')
  writeFileSync(join(repo,'gate.test.mjs'),pause==='testing'?`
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
  `:"import test from 'node:test'\ntest('gate',()=>{})\n")
  await git('add','gate.test.mjs')
  await git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','base')
  const rows=new Map()
  const storage={get:k=>structuredClone(rows.get(k)),set:(k,v)=>rows.set(k,structuredClone(v))}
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
    if(op==='review')return {approved:true,reason:'gate passed'}
    return {files:[{path:task.files[0],content:'change '+task.id+'\n'}]}
  }
  function restart(){
    const p=planner(storage,{root,ask})
    planners.push(p)
    return p
  }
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
