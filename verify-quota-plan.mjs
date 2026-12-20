import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,realpathSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {build,commandFor,normalize,snapshot} from './src/build.mjs'
import {resolveCommand,searchPath,systemEnv} from './src/platform.mjs'

const exec=promisify(execFile)
const pathEnv=searchPath()

async function git(cwd,...args){
  const [exe,argv]=resolveCommand(
    'git',
    ['-c','core.hooksPath=/dev/null','-c','user.name=Verify','-c','user.email=verify@localhost',...args],
    pathEnv
  )
  await exec(exe,argv,{
    cwd,
    windowsHide:true,
    env:{
      ...systemEnv(),
      HOME:cwd,
      PATH:pathEnv,
      LANG:'en_US.UTF-8',
      CI:'true',
      GIT_TERMINAL_PROMPT:'0',
      GIT_CONFIG_NOSYSTEM:'1',
      GIT_CONFIG_GLOBAL:'/dev/null'
    }
  })
}

function quotaError(overrides={}){
  const {message='Claude 额度已用尽，请稍后重试',...rest}=overrides
  return Object.assign(Error(message),{
    code:'QUOTA',
    provider:'claude',
    model:'claude-sonnet-4-6',
    diagnostic:'5-hour limit reached · resets 3pm',
    ...rest
  })
}

function deferred(){
  let resolve,reject
  const promise=new Promise((res,rej)=>{resolve=res;reject=rej})
  return {promise,resolve,reject}
}

let root=''
let baseSnap=null

before(async()=>{
  root=realpathSync(mkdtempSync(join(tmpdir(),'verify-quota-plan-')))
  const repo=join(root,'fixture-repo')
  mkdirSync(repo,{recursive:true})
  writeFileSync(join(repo,'app.mjs'),'export const value = 1\n')
  writeFileSync(join(repo,'extra.mjs'),'export const extra = 1\n')
  writeFileSync(
    join(repo,'app.test.mjs'),
    [
      "import test from 'node:test'",
      "import assert from 'node:assert/strict'",
      "import {value} from './app.mjs'",
      "import {extra} from './extra.mjs'",
      "test('exports are positive integers',()=>{",
      '  assert.equal(typeof value,"number")',
      '  assert.ok(value>=1)',
      '  assert.equal(typeof extra,"number")',
      '  assert.ok(extra>=1)',
      '})',
      ''
    ].join('\n')
  )
  await git(repo,'init','-q','-b','main')
  await git(repo,'add','.')
  await git(repo,'commit','-qm','init')
  baseSnap=await snapshot(repo)
})

after(()=>{
  if(root)rmSync(root,{recursive:true,force:true})
})

function createRun(label,taskOverrides={},extraOpts={}){
  const people=extraOpts.people??[
    {who:'claude',role:'skeptic',runtime:'orca-chat'},
    {who:'auditor',role:'auditor',runtime:'orca-chat'}
  ]
  const tasks=extraOpts.tasks??[{
    id:'T1',
    title:'更新导出常量',
    acceptance:'更新 app.mjs 并通过 node --test',
    files:['app.mjs'],
    inputs:[],
    deps:[],
    owner:'claude',
    ...taskOverrides
  }]
  const plan=normalize({
    goal:'验证计划执行遇到额度耗尽时等待重置后自动续跑',
    constraints:'不启动真实 CLI，等待与时钟全部注入',
    tasks
  },people)
  return {
    id:'run-'+label,
    dir:join(root,'run-'+label),
    status:'running',
    calls:0,
    history:[],
    thread:[],
    proposals:[],
    spec:{
      repo:baseSnap.repo,
      base:baseSnap.base,
      people,
      plan,
      command:commandFor('node')
    },
    tasks:plan.tasks.map(t=>({...t,state:'pending',attempt:0,turn:0}))
  }
}

test('额度耗尽且重置时间在上限内：写入并保存 quota/error，等待重置+60秒后清除并续跑成功，attempt 不增加',async()=>{
  const run=createRun('wait-and-resume')
  const controller=new AbortController()
  const nowMs=new Date(2026,11,20,13,30,0,0).getTime()
  const expectedResetMs=new Date(2026,11,20,15,0,0,0).getTime()
  const expectedWaitMs=expectedResetMs-nowMs+60000
  const expectedUntilIso=new Date(nowMs+expectedWaitMs).toISOString()

  const saves=[]
  const save=r=>saves.push(structuredClone(r))

  const sleeps=[]
  let duringWaitLive=null
  let duringWaitSaved=null
  let afterWaitLive=null
  let afterWaitSaved=null
  let implementCalls=0

  const ask=async(_member,_hint,payload)=>{
    if(payload.op==='implement'){
      implementCalls++
      if(implementCalls===1){
        throw quotaError({diagnostic:'5-hour limit reached · resets 3pm'})
      }
      afterWaitLive=structuredClone(run)
      afterWaitSaved=saves.at(-1)
      return {files:[{path:'app.mjs',content:'export const value = 2\n'}]}
    }
    if(payload.op==='review'){
      return {approved:true,reason:'实现与测试均通过'}
    }
    throw Error('unexpected op '+payload.op)
  }

  const sleep=async(ms,_val,opts)=>{
    sleeps.push({ms,hasSignal:opts?.signal===controller.signal})
    duringWaitLive=structuredClone(run)
    duringWaitSaved=saves.at(-1)
  }

  await build(run,save,controller.signal,ask,{now:()=>nowMs,sleep})

  assert.equal(implementCalls,2)
  assert.deepEqual(sleeps,[{ms:expectedWaitMs,hasSignal:true}])

  // 等待期间 t.quota、t.error 与 run.quota 已写入并已保存
  const expectedTaskQuota={until:expectedUntilIso,window:'five-hour',source:'message'}
  assert.deepEqual(duringWaitLive.tasks[0].quota,expectedTaskQuota)
  assert.equal(duringWaitLive.tasks[0].error,'额度耗尽，约 15:01 自动继续')
  assert.deepEqual(duringWaitLive.quota,{...expectedTaskQuota,task:'T1'})
  assert.deepEqual(duringWaitSaved.tasks[0].quota,expectedTaskQuota)
  assert.equal(duringWaitSaved.tasks[0].error,'额度耗尽，约 15:01 自动继续')
  assert.deepEqual(duringWaitSaved.quota,{...expectedTaskQuota,task:'T1'})

  // 等待结束后立即清除并已保存，再进入重试调用
  assert.equal(afterWaitLive.tasks[0].quota,undefined)
  assert.equal(afterWaitLive.tasks[0].error,undefined)
  assert.equal(afterWaitLive.quota,undefined)
  assert.equal(afterWaitSaved.tasks[0].quota,undefined)
  assert.equal(afterWaitSaved.tasks[0].error,undefined)
  assert.equal(afterWaitSaved.quota,undefined)

  // 任务最终成功且 attempt 未增加
  assert.equal(run.status,'done')
  assert.equal(run.tasks[0].state,'integrated')
  assert.equal(run.tasks[0].attempt,1)
  assert.equal(run.tasks[0].quota,undefined)
  assert.equal(run.tasks[0].error,undefined)
  assert.equal(run.quota,undefined)
})

test('跨天等待显示 M月D日 HH:MM；单次调用最多等待 3 次，第 4 次按原错误抛出；无任务调用写入并清除 run.quota/run.error',async()=>{
  // 1) 跨天等待且连续等待 3 次后第 4 次成功，attempt 仍为 1；同时覆盖无 owner 时的 claim 阶段额度等待
  const runOk=createRun('three-waits-cross-day',{owner:''})
  const nowMs=new Date(2026,11,20,23,0,0,0).getTime()
  const resetMs=new Date(2026,11,21,1,0,0,0).getTime()
  const expectedWait=resetMs-nowMs+60000
  const savesOk=[]
  const claimQuotaSnapshots=[]
  const taskErrorSnapshots=[]
  const sleepsOk=[]
  let claimCalls=0
  let implCalls=0

  await build(
    runOk,
    r=>savesOk.push(structuredClone(r)),
    new AbortController().signal,
    async(member,_hint,payload)=>{
      if(payload.op==='claim'){
        if(member.who==='claude'){
          claimCalls++
          if(claimCalls===1)throw quotaError()
          return {ids:['T1']}
        }
        return {ids:[]}
      }
      if(payload.op==='implement'){
        implCalls++
        if(implCalls<=3)throw quotaError()
        if(implCalls<=5)throw Error('network ECONNRESET')
        return {files:[{path:'app.mjs',content:'export const value = 3\n'}]}
      }
      if(payload.op==='review')return {approved:true,reason:'通过'}
      throw Error('unexpected op '+payload.op)
    },
    {
      now:nowMs,
      quotaResetAt:async()=>({at:resetMs,window:'five-hour',source:'agy usage'}),
      sleep:async ms=>{
        sleepsOk.push(ms)
        if(runOk.error)claimQuotaSnapshots.push({quota:structuredClone(runOk.quota),error:runOk.error})
        if(runOk.tasks[0].quota)taskErrorSnapshots.push(runOk.tasks[0].error)
      }
    }
  )

  assert.deepEqual(sleepsOk,[expectedWait,expectedWait,expectedWait,expectedWait,60000,180000])
  assert.equal(claimQuotaSnapshots.length,1)
  assert.equal(claimQuotaSnapshots[0].quota.task,'')
  assert.equal(claimQuotaSnapshots[0].error,'额度耗尽，约 12月21日 01:01 自动继续')
  assert.deepEqual(taskErrorSnapshots,[
    '额度耗尽，约 12月21日 01:01 自动继续',
    '额度耗尽，约 12月21日 01:01 自动继续',
    '额度耗尽，约 12月21日 01:01 自动继续'
  ])
  assert.equal(runOk.status,'done')
  assert.equal(runOk.tasks[0].attempt,1)
  assert.equal(runOk.quota,undefined)
  assert.equal(runOk.error,undefined)

  // 2) 同一次调用连续第 4 次抛 QUOTA：不再第 4 次等待，也不走 60/180 秒重试，直接按原错误抛出
  const runExceedCount=createRun('four-waits-fail')
  const sleepsFail=[]
  const origMsg='Claude 额度连续耗尽原始错误'

  await assert.rejects(
    build(
      runExceedCount,
      ()=>{},
      new AbortController().signal,
      async(_member,_hint,payload)=>{
        if(payload.op==='implement')throw quotaError({message:origMsg})
        return {approved:true,reason:'ok'}
      },
      {
        now:nowMs,
        quotaResetAt:async()=>({at:resetMs,window:'five-hour',source:'message'}),
        sleep:async ms=>{sleepsFail.push(ms)}
      }
    ),
    err=>err?.message.includes(origMsg)
  )

  assert.equal(sleepsFail.length,3)
  assert.equal(runExceedCount.tasks[0].state,'blocked')
  assert.equal(runExceedCount.tasks[0].attempt,1)
  assert.equal(runExceedCount.tasks[0].error,origMsg)
  assert.equal(runExceedCount.tasks[0].quota,undefined)
  assert.equal(runExceedCount.quota,undefined)
})

test('重置时间超过 6 小时上限：不等待、不走 60/180 秒重试，直接受阻且错误包含重置时间',async()=>{
  const run=createRun('exceed-max-wait')
  const nowMs=new Date(2026,11,20,10,0,0,0).getTime()
  const resetMs=new Date(2026,11,23,14,5,0,0).getTime()
  const resetEpochSec=Math.floor(resetMs/1000)
  const sleeps=[]
  let calls=0

  const expectedMsg='额度耗尽，约 12月23日 14:05 重置，超过自动等待上限，届时可在计划页继续'

  await assert.rejects(
    build(
      run,
      ()=>{},
      new AbortController().signal,
      async(_member,_hint,payload)=>{
        if(payload.op==='implement'){
          calls++
          throw quotaError({diagnostic:`Weekly limit reached | ${resetEpochSec}`})
        }
        return {approved:true,reason:'ok'}
      },
      {
        now:()=>nowMs,
        sleep:async ms=>{sleeps.push(ms)}
      }
    ),
    err=>err?.message===expectedMsg
  )

  assert.equal(calls,1)
  assert.deepEqual(sleeps,[])
  assert.equal(run.tasks[0].state,'blocked')
  assert.equal(run.tasks[0].attempt,1)
  assert.equal(run.tasks[0].error,expectedMsg)
  assert.equal(run.tasks[0].quota,undefined)
  assert.equal(run.quota,undefined)
})

test('quotaResetAt 返回 at 为空时：退回原有 60/180 秒瞬时重试路径',async()=>{
  const run=createRun('unknown-reset-fallback')
  const nowMs=new Date(2026,11,20,12,0,0,0).getTime()
  const sleeps=[]
  const duringRetry=[]
  let implCalls=0

  await build(
    run,
    ()=>{},
    new AbortController().signal,
    async(_member,_hint,payload)=>{
      if(payload.op==='implement'){
        implCalls++
        if(implCalls<=2){
          throw quotaError({diagnostic:'rate_limit_error: quota exhausted without timestamp'})
        }
        return {files:[{path:'app.mjs',content:'export const value = 4\n'}]}
      }
      if(payload.op==='review')return {approved:true,reason:'通过'}
      throw Error('unexpected op '+payload.op)
    },
    {
      now:()=>nowMs,
      sleep:async ms=>{
        sleeps.push(ms)
        duringRetry.push({quota:run.tasks[0].quota,runQuota:run.quota,error:run.tasks[0].error})
      }
    }
  )

  assert.equal(implCalls,3)
  assert.deepEqual(sleeps,[60000,180000])
  assert.deepEqual(duringRetry,[
    {quota:undefined,runQuota:undefined,error:'限流或网络中断，60 秒后重试（第 1 次）'},
    {quota:undefined,runQuota:undefined,error:'限流或网络中断，180 秒后重试（第 2 次）'}
  ])
  assert.equal(run.status,'done')
  assert.equal(run.tasks[0].state,'integrated')
  assert.equal(run.tasks[0].attempt,1)
})

test('停止信号能立即中断额度等待（覆盖缺省 timers/promises sleep）',async()=>{
  const run=createRun('abort-during-wait')
  const controller=new AbortController()
  const nowMs=new Date(2026,11,20,12,0,0,0).getTime()
  const resetMs=nowMs+2*3600*1000
  let sawQuotaSaved=false
  let implCalls=0

  const save=r=>{
    if(r.tasks[0]?.quota&&!sawQuotaSaved){
      sawQuotaSaved=true
      setImmediate(()=>controller.abort())
    }
  }

  const started=Date.now()
  await assert.rejects(
    build(
      run,
      save,
      controller.signal,
      async(_member,_hint,payload)=>{
        if(payload.op==='implement'){
          implCalls++
          throw quotaError()
        }
        return {approved:true,reason:'ok'}
      },
      {
        now:()=>nowMs,
        quotaResetAt:async()=>({at:resetMs,window:'five-hour',source:'message'})
      }
    ),
    err=>err?.name==='AbortError'
  )
  const elapsed=Date.now()-started

  assert.equal(sawQuotaSaved,true)
  assert.equal(implCalls,1)
  assert.ok(elapsed<5000,`abort should finish immediately, took ${elapsed}ms`)
  assert.equal(run.tasks[0].quota,undefined)
  assert.equal(run.tasks[0].error,undefined)
  assert.equal(run.quota,undefined)
})

test('并行任务交错结束额度等待（后进先出）：后进入者先结束时回退前者的 run.quota，全部结束后 run.quota 清除并落盘',async()=>{
  const people=[
    {who:'claude',role:'skeptic',runtime:'orca-chat'},
    {who:'codex',role:'architect',runtime:'orca-chat'},
    {who:'auditor',role:'auditor',runtime:'orca-chat'}
  ]
  const tasks=[
    {
      id:'T1',
      title:'更新 app.mjs',
      acceptance:'更新 app.mjs 并通过测试',
      files:['app.mjs'],
      inputs:[],
      deps:[],
      owner:'claude'
    },
    {
      id:'T2',
      title:'更新 extra.mjs',
      acceptance:'更新 extra.mjs 并通过测试',
      files:['extra.mjs'],
      inputs:[],
      deps:[],
      owner:'codex'
    }
  ]
  const run=createRun('parallel-tasks-lifo',{},{people,tasks})
  const nowMs=new Date(2026,11,20,13,0,0,0).getTime()
  const resetT1=new Date(2026,11,20,16,0,0,0).getTime()
  const resetT2=new Date(2026,11,20,15,0,0,0).getTime()
  const waitT1=resetT1-nowMs+60000
  const waitT2=resetT2-nowMs+60000
  const expectedQuotaT1={until:new Date(nowMs+waitT1).toISOString(),window:'five-hour',source:'message'}
  const expectedQuotaT2={until:new Date(nowMs+waitT2).toISOString(),window:'weekly',source:'message'}

  const saves=[]
  const t1EnteredSleep=deferred()
  const t2EnteredSleep=deferred()
  const releaseT1=deferred()
  const releaseT2=deferred()
  const t2Approved=deferred()

  const save=r=>{
    const snap=structuredClone(r)
    saves.push(snap)
    if(snap.tasks.find(x=>x.id==='T2')?.state==='approved')t2Approved.resolve()
  }

  let t1Calls=0
  let t2Calls=0
  let liveQuotaRefAtT1Enter=null
  let liveQuotaRefWhenT2Resumed=null
  let snapAfterT1Enter=null
  let snapAfterT2Enter=null
  let snapWhenT2Resumed=null
  let snapWhenT1Resumed=null

  const ask=async(_member,_hint,payload)=>{
    if(payload.op==='implement'&&payload.task.id==='T1'){
      t1Calls++
      if(t1Calls===1)throw quotaError({diagnostic:'5-hour limit reached · resets 4pm'})
      snapWhenT1Resumed={live:structuredClone(run),saved:saves.at(-1)}
      return {files:[{path:'app.mjs',content:'export const value = 10\n'}]}
    }
    if(payload.op==='implement'&&payload.task.id==='T2'){
      t2Calls++
      if(t2Calls===1){
        await t1EnteredSleep.promise
        throw quotaError({diagnostic:'Weekly limit reached · resets 3pm'})
      }
      liveQuotaRefWhenT2Resumed=run.quota
      snapWhenT2Resumed={live:structuredClone(run),saved:saves.at(-1)}
      return {files:[{path:'extra.mjs',content:'export const extra = 20\n'}]}
    }
    if(payload.op==='review')return {approved:true,reason:'通过'}
    throw Error('unexpected op '+payload.op)
  }

  const sleep=async ms=>{
    if(ms===waitT1){
      liveQuotaRefAtT1Enter=run.quota
      snapAfterT1Enter={live:structuredClone(run),saved:saves.at(-1)}
      t1EnteredSleep.resolve()
      await releaseT1.promise
      return
    }
    if(ms===waitT2){
      snapAfterT2Enter={live:structuredClone(run),saved:saves.at(-1)}
      t2EnteredSleep.resolve()
      await releaseT2.promise
      return
    }
    throw Error('unexpected sleep ms '+ms)
  }

  const buildPromise=build(run,save,new AbortController().signal,ask,{now:()=>nowMs,sleep})

  await t2EnteredSleep.promise
  // T1 先进入等待，随后 T2 进入等待并覆盖 run.quota 为最近一次等待 T2
  assert.deepEqual(snapAfterT1Enter.live.quota,{...expectedQuotaT1,task:'T1'})
  assert.deepEqual(snapAfterT1Enter.saved.quota,{...expectedQuotaT1,task:'T1'})
  assert.deepEqual(snapAfterT2Enter.live.quota,{...expectedQuotaT2,task:'T2'})
  assert.deepEqual(snapAfterT2Enter.saved.quota,{...expectedQuotaT2,task:'T2'})
  assert.deepEqual(snapAfterT2Enter.live.tasks[0].quota,expectedQuotaT1)
  assert.deepEqual(snapAfterT2Enter.live.tasks[1].quota,expectedQuotaT2)

  // T2 先结束等待（LIFO）：T2 自身 quota/error 清除，run.quota 回退为仍在等待的 T1
  releaseT2.resolve()
  await t2Approved.promise
  assert.equal(snapWhenT2Resumed.live.tasks[1].quota,undefined)
  assert.equal(snapWhenT2Resumed.live.tasks[1].error,undefined)
  assert.deepEqual(snapWhenT2Resumed.live.tasks[0].quota,expectedQuotaT1)
  assert.equal(snapWhenT2Resumed.live.tasks[0].error,'额度耗尽，约 16:01 自动继续')
  assert.deepEqual(snapWhenT2Resumed.live.quota,{...expectedQuotaT1,task:'T1'})
  assert.equal(liveQuotaRefWhenT2Resumed,liveQuotaRefAtT1Enter)
  assert.deepEqual(snapWhenT2Resumed.saved.quota,{...expectedQuotaT1,task:'T1'})
  // T2 完成审查而 T1 仍在等待期间，落盘的 run.quota 依然保持 T1
  assert.deepEqual(saves.at(-1).quota,{...expectedQuotaT1,task:'T1'})

  // T1 后结束等待：T1 与 run.quota 全部清除并落盘，直至构建完成不残留
  releaseT1.resolve()
  await buildPromise

  assert.equal(snapWhenT1Resumed.live.tasks[0].quota,undefined)
  assert.equal(snapWhenT1Resumed.live.tasks[0].error,undefined)
  assert.equal(snapWhenT1Resumed.live.quota,undefined)
  assert.equal(snapWhenT1Resumed.saved.quota,undefined)

  assert.equal(run.status,'done')
  assert.equal(run.quota,undefined)
  assert.equal(run.error,undefined)
  assert.equal(saves.at(-1).quota,undefined)
  assert.equal(saves.at(-1).error,undefined)
  for(const t of run.tasks){
    assert.equal(t.state,'integrated')
    assert.equal(t.attempt,1)
    assert.equal(t.quota,undefined)
    assert.equal(t.error,undefined)
  }
})

test('并行 claim 无任务阶段交错结束额度等待（后进先出）：后者先结束时回退前者的 run.quota 与 run.error，全部结束后清除并落盘',async()=>{
  const run=createRun('parallel-claim-lifo',{owner:''})
  const nowMs=new Date(2026,11,20,13,0,0,0).getTime()
  const resetClaude=new Date(2026,11,20,16,0,0,0).getTime()
  const resetAuditor=new Date(2026,11,20,15,0,0,0).getTime()
  const waitClaude=resetClaude-nowMs+60000
  const waitAuditor=resetAuditor-nowMs+60000
  const expectedQuotaClaude={until:new Date(nowMs+waitClaude).toISOString(),window:'five-hour',source:'message',task:''}
  const expectedQuotaAuditor={until:new Date(nowMs+waitAuditor).toISOString(),window:'weekly',source:'message',task:''}

  const saves=[]
  const save=r=>saves.push(structuredClone(r))

  const claudeEnteredSleep=deferred()
  const auditorEnteredSleep=deferred()
  const releaseClaude=deferred()
  const releaseAuditor=deferred()
  const auditorClaimDone=deferred()

  let claudeClaims=0
  let auditorClaims=0
  let snapAfterClaudeEnter=null
  let snapAfterAuditorEnter=null
  let snapWhenAuditorResumed=null
  let snapWhenClaudeResumed=null

  const ask=async(member,_hint,payload)=>{
    if(payload.op==='claim'){
      if(member.who==='claude'){
        claudeClaims++
        if(claudeClaims===1)throw quotaError({diagnostic:'5-hour limit reached · resets 4pm'})
        snapWhenClaudeResumed={live:structuredClone(run),saved:saves.at(-1)}
        return {ids:['T1']}
      }
      if(member.who==='auditor'){
        auditorClaims++
        if(auditorClaims===1){
          await claudeEnteredSleep.promise
          throw quotaError({diagnostic:'Weekly limit reached · resets 3pm'})
        }
        snapWhenAuditorResumed={live:structuredClone(run),saved:saves.at(-1)}
        auditorClaimDone.resolve()
        return {ids:[]}
      }
    }
    if(payload.op==='implement'){
      return {files:[{path:'app.mjs',content:'export const value = 6\n'}]}
    }
    if(payload.op==='review'){
      return {approved:true,reason:'通过'}
    }
    throw Error('unexpected op '+payload.op)
  }

  const sleep=async ms=>{
    if(ms===waitClaude){
      snapAfterClaudeEnter={live:structuredClone(run),saved:saves.at(-1)}
      claudeEnteredSleep.resolve()
      await releaseClaude.promise
      return
    }
    if(ms===waitAuditor){
      snapAfterAuditorEnter={live:structuredClone(run),saved:saves.at(-1)}
      auditorEnteredSleep.resolve()
      await releaseAuditor.promise
      return
    }
    throw Error('unexpected sleep ms '+ms)
  }

  const buildPromise=build(run,save,new AbortController().signal,ask,{now:()=>nowMs,sleep})

  await auditorEnteredSleep.promise
  assert.deepEqual(snapAfterClaudeEnter.live.quota,expectedQuotaClaude)
  assert.equal(snapAfterClaudeEnter.live.error,'额度耗尽，约 16:01 自动继续')
  assert.deepEqual(snapAfterClaudeEnter.saved.quota,expectedQuotaClaude)
  assert.equal(snapAfterClaudeEnter.saved.error,'额度耗尽，约 16:01 自动继续')

  assert.deepEqual(snapAfterAuditorEnter.live.quota,expectedQuotaAuditor)
  assert.equal(snapAfterAuditorEnter.live.error,'额度耗尽，约 15:01 自动继续')
  assert.deepEqual(snapAfterAuditorEnter.saved.quota,expectedQuotaAuditor)
  assert.equal(snapAfterAuditorEnter.saved.error,'额度耗尽，约 15:01 自动继续')

  // 后进入的 auditor 先结束等待：claude 仍在等待，run.quota 与 run.error 均回退到 claude 的等待状态而非被清空
  releaseAuditor.resolve()
  await auditorClaimDone.promise
  assert.deepEqual(snapWhenAuditorResumed.live.quota,expectedQuotaClaude)
  assert.equal(snapWhenAuditorResumed.live.error,'额度耗尽，约 16:01 自动继续')
  assert.deepEqual(snapWhenAuditorResumed.saved.quota,expectedQuotaClaude)
  assert.equal(snapWhenAuditorResumed.saved.error,'额度耗尽，约 16:01 自动继续')

  // claude 随后结束等待：run.quota 与 run.error 均被删除并落盘
  releaseClaude.resolve()
  await buildPromise

  assert.equal(snapWhenClaudeResumed.live.quota,undefined)
  assert.equal(snapWhenClaudeResumed.live.error,undefined)
  assert.equal(snapWhenClaudeResumed.saved.quota,undefined)
  assert.equal(snapWhenClaudeResumed.saved.error,undefined)

  assert.equal(run.status,'done')
  assert.equal(run.quota,undefined)
  assert.equal(run.error,undefined)
  assert.equal(saves.at(-1).quota,undefined)
  assert.equal(saves.at(-1).error,undefined)
})
