import test from 'node:test'
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdirSync,mkdtempSync,readFileSync,writeFileSync,realpathSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {planner} from './src/plans.mjs'
import {manager} from './src/team.mjs'
import {resolveCommand,searchPath} from './src/platform.mjs'
import {removeTree} from './tests/fixtures.mjs'

const room='decide',key='plan/'+room
const people=['A','B'].map(who=>({who,runtime:'oauth'}))
const decision={room,version:1,action:'plan-decide',task:'T3',choice:'retry'}
const task=(id,file,deps=[])=>({id,title:id,acceptance:'add '+file,files:[file],inputs:[],deps})
const json=JSON.stringify({goal:'deliver changes',tasks:[task('T1','first.txt'),task('T2','second.txt',['T1'])]})

async function settled(p){
  const end=Date.now()+180000
  while(p.busy(room)){
    assert.ok(Date.now()<end,'planner did not settle')
    await delay(25)
  }
  return p.get(room)
}

for(const choice of ['retry','drop']){
  test('plan-decide '+choice+' after two rejected redesign attempts',async t=>{
    const root=realpathSync(mkdtempSync(join(tmpdir(),'plan-decide-')))
    const repo=join(root,'repo')
    t.after(()=>removeTree(root))
    mkdirSync(repo)
    async function git(...args){
      const [exe,argv]=resolveCommand('git',args,searchPath())
      await promisify(execFile)(exe,argv,{cwd:repo,windowsHide:true})
    }
    await git('init','-q')
    writeFileSync(join(repo,'gate.test.mjs'),"import test from 'node:test'\ntest('gate',()=>{})\n")
    await git('add','gate.test.mjs')
    await git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','base')
    const rows=new Map(),calls=[]
    const storage={get:k=>structuredClone(rows.get(k)),set:(k,v)=>rows.set(k,structuredClone(v))}
    let accept=false
    const ask=async(_member,_hint,{op,task:current})=>{
      if(op==='redesign')return {tasks:[task('T3','second.txt')]}
      if(op==='review')return {approved:current.id==='T1'||accept,reason:'review '+current.id}
      assert.equal(op,'implement')
      calls.push(current.id)
      return {files:[{path:current.files[0],content:'change '+current.id+'\n'}]}
    }
    const p=planner(storage,{root,ask,readUsage:false})
    t.after(()=>p.close())
    const {hash}=await p.control({room,version:0,action:'plan-draft',repo,test:'node',json},people)
    await assert.rejects(p.control(decision,people),/受阻/)
    await p.control({room,version:1,action:'plan-approve',hash},people)
    const blocked=await settled(p)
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
    const done=await settled(p)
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

test('plan-decide requires workspace write access',async t=>{
  const storage=new Map([['project/'+room,{path:process.cwd()}]])
  const team=manager({storage},()=>({events:[],tasks:[],cursor:0}))
  t.after(()=>team.drain())
  await assert.rejects(team.request({...decision,op:'read'}),/只读/)
})
