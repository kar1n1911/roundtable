import test from 'node:test'
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {setTimeout as sleep} from 'node:timers/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,rmSync,realpathSync} from 'node:fs'
import {partialDelivery} from './src/build.mjs'
import {planner} from './src/plans.mjs'

const exec=promisify(execFile)

async function withTemp(fn){
  const dir=realpathSync(mkdtempSync(join(tmpdir(),'verify-partial-')))
  const home=join(dir,'home')
  mkdirSync(home,{recursive:true})
  const git=async(cwd,...args)=>{
    const env={...process.env,HOME:home,USERPROFILE:home,GIT_TERMINAL_PROMPT:'0',GIT_CONFIG_NOSYSTEM:'1'}
    const {stdout}=await exec('git',['-c','core.hooksPath=/dev/null','-c','core.autocrlf=false','-c','commit.gpgsign=false','-c','user.name=Roundtable','-c','user.email=roundtable@localhost',...args],{cwd,env,windowsHide:true})
    return stdout.trimEnd()
  }
  try{
    return await fn(dir,git)
  }finally{
    rmSync(dir,{recursive:true,force:true})
  }
}

async function waitIdle(p,room){
  const deadline=Date.now()+30000
  while(p.busy(room)){
    if(Date.now()>deadline)throw Error('等待计划结束超时: '+room)
    await sleep(20)
  }
  return p.get(room)
}

async function applyAtBase(git,sourceRepo,base,targetDir,patchPath){
  mkdirSync(targetDir,{recursive:true})
  await git(targetDir,'init','-q')
  await git(targetDir,'fetch','--no-tags','--no-recurse-submodules',sourceRepo,base)
  await git(targetDir,'checkout','-q',base)
  await git(targetDir,'apply',patchPath)
}

test('partialDelivery writes applicable partial.patch and skips or swallows errors cleanly',async()=>{
  await withTemp(async(tmp,git)=>{
    const runDir=join(tmp,'run-ok')
    const integrated=join(runDir,'integration')
    mkdirSync(integrated,{recursive:true})
    await git(integrated,'init','-q')
    writeFileSync(join(integrated,'hello.txt'),'base\n')
    await git(integrated,'add','hello.txt')
    await git(integrated,'commit','-qm','base')
    const base=await git(integrated,'rev-parse','HEAD')

    writeFileSync(join(integrated,'hello.txt'),'base\ntask-1\n')
    writeFileSync(join(integrated,'added.txt'),'created by T1\n')
    await git(integrated,'add','hello.txt','added.txt')
    await git(integrated,'commit','-qm','Integrate T1')
    const head=await git(integrated,'rev-parse','HEAD')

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
    await applyAtBase(git,integrated,base,applied,patchPath)
    assert.equal(readFileSync(join(applied,'hello.txt'),'utf8'),'base\ntask-1\n')
    assert.equal(readFileSync(join(applied,'added.txt'),'utf8'),'created by T1\n')

    const sameDir=join(tmp,'run-same')
    const sameIntegrated=join(sameDir,'integration')
    mkdirSync(sameIntegrated,{recursive:true})
    await git(sameIntegrated,'init','-q')
    writeFileSync(join(sameIntegrated,'hello.txt'),'base\n')
    await git(sameIntegrated,'add','hello.txt')
    await git(sameIntegrated,'commit','-qm','base')
    const sameBase=await git(sameIntegrated,'rev-parse','HEAD')

    const runEqual={dir:sameDir,head:sameBase,spec:{base:sameBase},tasks:[{id:'T1',state:'pending'}]}
    assert.equal(await partialDelivery(runEqual),null)
    assert.equal(runEqual.partial,undefined)
    assert.equal(runEqual.partialTasks,undefined)
    assert.equal(existsSync(join(sameDir,'partial.patch')),false)

    const runMissingHead={dir:sameDir,spec:{base:sameBase},tasks:[{id:'T1',state:'pending'}]}
    assert.equal(await partialDelivery(runMissingHead),null)
    assert.equal(runMissingHead.partial,undefined)
    assert.equal(runMissingHead.partialTasks,undefined)
    assert.equal(existsSync(join(sameDir,'partial.patch')),false)

    const noIntegrationDir=join(tmp,'run-no-integration')
    mkdirSync(noIntegrationDir,{recursive:true})
    const runNoIntegration={dir:noIntegrationDir,head,spec:{base},tasks:[{id:'T1',state:'integrated'}]}
    assert.equal(await partialDelivery(runNoIntegration),null)
    assert.equal(runNoIntegration.partial,undefined)
    assert.equal(runNoIntegration.partialTasks,undefined)
    assert.equal(existsSync(join(noIntegrationDir,'partial.patch')),false)

    const brokenDir=join(tmp,'run-broken')
    mkdirSync(join(brokenDir,'integration'),{recursive:true})
    const runBroken={dir:brokenDir,head,spec:{base},tasks:[{id:'T1',state:'integrated'}]}
    assert.equal(await partialDelivery(runBroken),null)
    assert.equal(runBroken.partial,undefined)
    assert.equal(runBroken.partialTasks,undefined)
    assert.equal(existsSync(join(brokenDir,'partial.patch')),false)
  })
})

test('planner exports partial.patch on blocked and cancelled runs, not on done or unintegrated runs',async()=>{
  await withTemp(async(tmp,git)=>{
    const repo=join(tmp,'repo')
    mkdirSync(repo,{recursive:true})
    await git(repo,'init','-q')
    writeFileSync(join(repo,'smoke.test.mjs'),"import test from 'node:test'\ntest('smoke',()=>{})\n")
    await git(repo,'add','smoke.test.mjs')
    await git(repo,'commit','-qm','init')
    const base=await git(repo,'rev-parse','HEAD')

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
    const runsRoot=join(tmp,'runs-root')

    // 1. Blocked after T1 integrates and T2 fails
    {
      const storage=new Map()
      const p=planner(storage,{
        root:runsRoot,
        ask:async(_member,_rules,data)=>{
          if(data.op==='review')return {approved:true,reason:'审查通过'}
          if(data.op==='implement'&&data.task?.id==='T1'){
            return {files:[{path:'t1.mjs',content:'export const t1 = "blocked-case"\n'}]}
          }
          if(data.op==='implement'&&data.task?.id==='T2'){
            throw Object.assign(Error('T2 失败'),{transient:false})
          }
          throw Error('unexpected op '+data.op)
        }
      })
      const draft=await p.control({room:'room-blocked',action:'plan-draft',version:0,repo,test:'node',json:planJson},people)
      await p.control({room:'room-blocked',action:'plan-approve',version:draft.version,hash:draft.hash},people)
      const res=await waitIdle(p,'room-blocked')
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
      await applyAtBase(git,repo,base,applied,res.partial)
      assert.equal(readFileSync(join(applied,'t1.mjs'),'utf8'),'export const t1 = "blocked-case"\n')
      assert.equal(existsSync(join(applied,'t2.mjs')),false)
    }

    // 2. Stopped (cancelled) after T1 integrates while T2 is running
    {
      let onT2Start
      const t2Started=new Promise(r=>{onT2Start=r})
      const storage=new Map()
      const p=planner(storage,{
        root:runsRoot,
        ask:async(_member,_rules,data,signal)=>{
          if(data.op==='review')return {approved:true,reason:'审查通过'}
          if(data.op==='implement'&&data.task?.id==='T1'){
            return {files:[{path:'t1.mjs',content:'export const t1 = "stopped-case"\n'}]}
          }
          if(data.op==='implement'&&data.task?.id==='T2'){
            onT2Start()
            return await new Promise((_,reject)=>{
              const abort=()=>{try{signal.throwIfAborted()}catch(e){reject(e)}}
              if(signal?.aborted)abort()
              else signal.addEventListener('abort',abort,{once:true})
            })
          }
          throw Error('unexpected op '+data.op)
        }
      })
      const draft=await p.control({room:'room-stopped',action:'plan-draft',version:0,repo,test:'node',json:planJson},people)
      await p.control({room:'room-stopped',action:'plan-approve',version:draft.version,hash:draft.hash},people)
      await t2Started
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
      await applyAtBase(git,repo,base,applied,res.partial)
      assert.equal(readFileSync(join(applied,'t1.mjs'),'utf8'),'export const t1 = "stopped-case"\n')
      assert.equal(existsSync(join(applied,'t2.mjs')),false)
    }

    // 3. Completed (done) plan has delivery.patch only and no partial
    {
      const storage=new Map()
      const p=planner(storage,{
        root:runsRoot,
        ask:async(_member,_rules,data)=>{
          if(data.op==='review')return {approved:true,reason:'审查通过'}
          if(data.op==='implement'&&data.task?.id==='T1'){
            return {files:[{path:'t1.mjs',content:'export const t1 = 10\n'}]}
          }
          if(data.op==='implement'&&data.task?.id==='T2'){
            return {files:[{path:'t2.mjs',content:'import {t1} from "./t1.mjs"\nexport const t2 = t1 + 5\n'}]}
          }
          throw Error('unexpected op '+data.op)
        }
      })
      const draft=await p.control({room:'room-done',action:'plan-draft',version:0,repo,test:'node',json:planJson},people)
      await p.control({room:'room-done',action:'plan-approve',version:draft.version,hash:draft.hash},people)
      const res=await waitIdle(p,'room-done')
      assert.equal(res.status,'done')
      assert.equal(res.patch,join(res.dir,'delivery.patch'))
      assert.equal(existsSync(res.patch),true)
      assert.equal(res.partial,undefined)
      assert.equal(res.partialTasks,undefined)
      assert.equal(existsSync(join(res.dir,'partial.patch')),false)

      // 4. Service interruption blocks immediately and exports integrated work asynchronously.
      storage.set('plan/room-interrupted',{
        room:'room-interrupted',
        version:1,
        status:'running',
        dir:res.dir,
        head:res.head,
        spec:{base},
        tasks:[{id:'T1',state:'integrated'}]
      })
      const interrupted=p.get('room-interrupted')
      assert.equal(interrupted.status,'blocked')
      const deadline=Date.now()+30000
      while(!storage.get('plan/room-interrupted').partial&&Date.now()<deadline)await sleep(20)
      const recovered=storage.get('plan/room-interrupted')
      assert.equal(recovered.partial,join(res.dir,'partial.patch'))
      assert.deepEqual(recovered.partialTasks,['T1'])
      assert.equal(existsSync(recovered.partial),true)
      assert.equal(JSON.parse(readFileSync(join(res.dir,'record.json'),'utf8')).partial,recovered.partial)
    }

    // 5. Blocked before any task integrates writes no partial
    {
      const storage=new Map()
      const p=planner(storage,{
        root:runsRoot,
        ask:async()=>{throw Object.assign(Error('T1 失败'),{transient:false})}
      })
      const draft=await p.control({room:'room-no-integrated',action:'plan-draft',version:0,repo,test:'node',json:planJson},people)
      await p.control({room:'room-no-integrated',action:'plan-approve',version:draft.version,hash:draft.hash},people)
      const res=await waitIdle(p,'room-no-integrated')
      assert.equal(res.status,'blocked')
      assert.equal(res.partial,undefined)
      assert.equal(res.partialTasks,undefined)
      assert.equal(existsSync(join(res.dir,'partial.patch')),false)
    }
  })
})
