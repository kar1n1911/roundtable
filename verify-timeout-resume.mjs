import test from 'node:test'
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {tmpdir} from 'node:os'
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {build,commandFor,normalize,snapshot} from './src/build.mjs'
import {forStage} from './src/effort.mjs'
import {resolveCommand,searchPath,systemEnv} from './src/platform.mjs'
import {nativeCLI} from './src/runtime.mjs'

const exec=promisify(execFile)
const path=searchPath()
const resumeText='上次调用中断，目录保留了已做的改动，请先核对再继续'
const timeoutNote='调用超时，保留已做改动后继续'

function makeNativeMember(who,role){
  const extracted=[...String(nativeCLI).matchAll(/['"]([a-z0-9_-]+)['"]/gi)].map(m=>m[1])
  const runtimes=[...new Set(['codex-cli','claude-cli','agy','cli','codex','claude','agy-cli','antigravity',...extracted])]
  const valid=c=>Boolean(nativeCLI(forStage(c,'implement'))&&nativeCLI(forStage(c,'review')))
  for(const runtime of runtimes){
    const minimal={who,role,runtime}
    try{if(valid(minimal))return minimal}catch{}
  }
  for(const provider of ['codex','claude','agy']){
    for(const runtime of runtimes){
      const full={
        who,
        role,
        runtime,
        provider,
        id:runtime,
        kind:'cli',
        type:'cli',
        mode:'cli',
        transport:'cli',
        auth:'cli',
        cli:provider,
        bin:provider,
        model:provider==='agy'?'gemini-2.5-pro':provider==='claude'?'claude-sonnet-4-6':'gpt-5.4'
      }
      try{if(valid(full))return full}catch{}
    }
  }
  throw Error('未找到使 nativeCLI 为真的成员配置')
}

async function git(cwd,home,...args){
  const [file,resolved]=resolveCommand(
    'git',
    ['-c','core.hooksPath=/dev/null','-c','user.name=Roundtable','-c','user.email=roundtable@localhost',...args],
    path
  )
  const env={
    ...systemEnv(),
    HOME:home,
    PATH:path,
    LANG:'en_US.UTF-8',
    CI:'true',
    GIT_TERMINAL_PROMPT:'0',
    GIT_CONFIG_NOSYSTEM:'1',
    GIT_CONFIG_GLOBAL:'/dev/null'
  }
  const {stdout}=await exec(file,resolved,{cwd,env,timeout:30000,windowsHide:true})
  return stdout.trimEnd()
}

async function setupRun(t,{people,files=['app.mjs']}={}){
  const root=mkdtempSync(join(tmpdir(),'rt-timeout-resume-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const repoDir=join(root,'repo')
  mkdirSync(repoDir,{recursive:true})
  writeFileSync(join(repoDir,'app.mjs'),"export const status=()=>'initial'\n")
  writeFileSync(
    join(repoDir,'app.test.mjs'),
    [
      "import test from 'node:test'",
      "import assert from 'node:assert/strict'",
      "import * as app from './app.mjs'",
      "test('app status',()=>{",
      "  assert.equal(typeof app.status(),'string')",
      "  if(app.combined)assert.equal(app.combined(),'part1+part2')",
      '})',
      ''
    ].join('\n')
  )
  await git(repoDir,root,'init','-q','-b','main')
  await git(repoDir,root,'add','-A')
  await git(repoDir,root,'commit','-qm','init')
  const snap=await snapshot(repoDir)
  const roster=people??[makeNativeMember('A-工程师','engineer'),makeNativeMember('A-审查员','auditor')]
  const plan=normalize({
    goal:'验证原生可写实现超时续跑',
    constraints:'测试不得真实等待',
    tasks:[{
      id:'T1',
      title:'完成模块修改',
      acceptance:'门禁测试通过',
      files,
      inputs:['app.test.mjs'],
      deps:[],
      owner:'A-工程师'
    }]
  },roster)
  const run={
    dir:join(root,'run'),
    spec:{...snap,people:roster,plan,command:commandFor('node')},
    tasks:plan.tasks.map(x=>({...x,state:'pending',attempt:0})),
    calls:0,
    proposals:[],
    thread:[],
    history:[],
    status:'running'
  }
  const snapshots=[]
  const sleepCalls=[]
  const save=r=>{
    const task=r.tasks[0]
    snapshots.push({
      state:task.state,
      attempt:task.attempt,
      error:task.error,
      hasError:Object.hasOwn(task,'error')
    })
  }
  const options={
    retryDelays:[10,20],
    sleep:async ms=>{sleepCalls.push(ms)}
  }
  return {run,save,snapshots,sleepCalls,options}
}

function timeoutError(msg){
  return Object.assign(Error(msg),{code:'TIMEOUT'})
}

test('可写实现首次超时且有改动时保留编辑副本立即续跑一次并完成集成',async t=>{
  const {run,save,snapshots,sleepCalls,options}=await setupRun(t,{files:['part1.mjs','app.mjs']})
  let implCalls=0,reviewCalls=0,firstWorkspace=''
  const ask=async(member,_hint,payload,_sig,workspace,permission)=>{
    if(payload.op==='implement'){
      implCalls++
      assert.equal(member.who,'A-工程师')
      assert.equal(permission,'workspace')
      assert.ok(workspace&&existsSync(workspace))
      if(implCalls===1){
        firstWorkspace=workspace
        assert.equal(payload.resumeNote,undefined)
        assert.equal(run.tasks[0].error,undefined)
        writeFileSync(join(workspace,'part1.mjs'),"export const part1='part1'\n")
        throw timeoutError('agy 超时或输出过大，请缩小任务范围')
      }
      if(implCalls===2){
        assert.equal(workspace,firstWorkspace)
        assert.equal(readFileSync(join(workspace,'part1.mjs'),'utf8'),"export const part1='part1'\n")
        assert.equal(payload.resumeNote,resumeText)
        assert.equal(run.tasks[0].attempt,1)
        assert.equal(run.tasks[0].error,undefined)
        assert.equal(Object.hasOwn(run.tasks[0],'error'),false)
        const noteIdx=snapshots.findIndex(s=>s.error===timeoutNote)
        assert.ok(noteIdx>=0,'续跑前应持久化超时续跑提示')
        assert.equal(snapshots[noteIdx].attempt,1)
        assert.equal(snapshots[snapshots.length-1].error,undefined,'续跑开始时应已清除 t.error')
        writeFileSync(
          join(workspace,'app.mjs'),
          "import {part1} from './part1.mjs'\nexport const status=()=>'done'\nexport const combined=()=>part1+'+part2'\n"
        )
        return {done:true,summary:'保留首次改动继续完成',deleted:[]}
      }
      assert.fail('不应触发第三次实现调用')
    }
    if(payload.op==='review'){
      reviewCalls++
      assert.equal(member.who,'A-审查员')
      assert.equal(permission,'scratch')
      assert.match(payload.diff,/part1\.mjs/)
      assert.match(payload.diff,/combined/)
      return {approved:true,reason:'首次改动已保留且测试通过'}
    }
    assert.fail('未知阶段 '+payload.op)
  }
  await build(run,save,new AbortController().signal,ask,options)
  assert.equal(implCalls,2)
  assert.equal(reviewCalls,1)
  assert.deepEqual(sleepCalls,[])
  assert.equal(run.status,'done')
  assert.equal(run.calls,2)
  assert.equal(run.tasks[0].state,'integrated')
  assert.equal(run.tasks[0].attempt,1)
  assert.equal(run.tasks[0].error,undefined)
  assert.equal(existsSync(firstWorkspace),false)
  const patch=readFileSync(run.patch,'utf8')
  assert.match(patch,/export const part1='part1'/)
  assert.match(patch,/part1\+'\+part2'/)
})

test('可写实现连续两次超时只续跑一次，第二次超时按原错误受阻',async t=>{
  const {run,save,sleepCalls,options}=await setupRun(t,{files:['part1.mjs','app.mjs']})
  let implCalls=0,firstWorkspace=''
  const ask=async(_member,_hint,payload,_sig,workspace)=>{
    assert.equal(payload.op,'implement')
    implCalls++
    if(implCalls===1){
      firstWorkspace=workspace
      writeFileSync(join(workspace,'part1.mjs'),"export const part1='part1'\n")
      throw timeoutError('第一次实现超时')
    }
    if(implCalls===2){
      assert.equal(workspace,firstWorkspace)
      assert.equal(payload.resumeNote,resumeText)
      writeFileSync(join(workspace,'app.mjs'),"export const status=()=>'partial'\n")
      throw timeoutError('第二次实现超时 ETIMEDOUT')
    }
    assert.fail('同一次调用不得续跑两次')
  }
  await assert.rejects(build(run,save,new AbortController().signal,ask,options),/第二次实现超时/)
  assert.equal(implCalls,2)
  assert.deepEqual(sleepCalls,[])
  assert.equal(run.tasks[0].state,'blocked')
  assert.equal(run.tasks[0].attempt,1)
  assert.match(run.tasks[0].error,/第二次实现超时/)
  assert.equal(existsSync(firstWorkspace),false)
})

test('可写实现超时但无改动时不续跑，直接受阻',async t=>{
  const {run,save,snapshots,sleepCalls,options}=await setupRun(t)
  let implCalls=0,firstWorkspace=''
  const ask=async(_member,_hint,payload,_sig,workspace)=>{
    assert.equal(payload.op,'implement')
    implCalls++
    firstWorkspace=workspace
    assert.equal(payload.resumeNote,undefined)
    throw timeoutError('无改动实现超时')
  }
  await assert.rejects(build(run,save,new AbortController().signal,ask,options),/无改动实现超时/)
  assert.equal(implCalls,1)
  assert.deepEqual(sleepCalls,[])
  assert.equal(snapshots.some(s=>s.error===timeoutNote),false)
  assert.equal(run.tasks[0].state,'blocked')
  assert.equal(run.tasks[0].attempt,1)
  assert.equal(run.tasks[0].error,'无改动实现超时')
  assert.equal(existsSync(firstWorkspace),false)
})

test('复核阶段超时不续跑且不回退触发二次实现',async t=>{
  const {run,save,snapshots,sleepCalls,options}=await setupRun(t)
  let implCalls=0,reviewCalls=0
  const ask=async(_member,_hint,payload,_sig,workspace)=>{
    if(payload.op==='implement'){
      implCalls++
      writeFileSync(join(workspace,'app.mjs'),"export const status=()=>'ready'\n")
      return {done:true,summary:'实现完成',deleted:[]}
    }
    if(payload.op==='review'){
      reviewCalls++
      assert.equal(payload.resumeNote,undefined)
      throw timeoutError('复核阶段超时')
    }
    assert.fail('未知阶段 '+payload.op)
  }
  await assert.rejects(build(run,save,new AbortController().signal,ask,options),/复核阶段超时/)
  assert.equal(implCalls,1)
  assert.equal(reviewCalls,1)
  assert.deepEqual(sleepCalls,[])
  assert.equal(snapshots.some(s=>s.error===timeoutNote),false)
  assert.equal(run.tasks[0].state,'blocked')
  assert.equal(run.tasks[0].attempt,1)
  assert.equal(run.tasks[0].error,'复核阶段超时')
})

test('非原生可写成员实现超时不续跑，直接受阻',async t=>{
  const nonNative={who:'A-工程师',role:'engineer',runtime:'orca-chat',session:'s-1'}
  assert.equal(nativeCLI(nonNative),false)
  const {run,save,snapshots,sleepCalls,options}=await setupRun(t,{
    people:[nonNative,makeNativeMember('A-审查员','auditor')]
  })
  let implCalls=0
  const ask=async(_member,_hint,payload,_sig,workspace)=>{
    assert.equal(payload.op,'implement')
    implCalls++
    assert.equal(workspace,undefined)
    throw timeoutError('非原生实现超时')
  }
  await assert.rejects(build(run,save,new AbortController().signal,ask,options),/非原生实现超时/)
  assert.equal(implCalls,1)
  assert.deepEqual(sleepCalls,[])
  assert.equal(snapshots.some(s=>s.error===timeoutNote),false)
  assert.equal(run.tasks[0].state,'blocked')
  assert.equal(run.tasks[0].attempt,1)
  assert.equal(run.tasks[0].error,'非原生实现超时')
})
