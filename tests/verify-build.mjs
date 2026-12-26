import test from 'node:test'
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {tmpdir} from 'node:os'
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,readdirSync,realpathSync,rmSync} from 'node:fs'
import {delimiter,join,basename} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {fakeCli,removeTree} from './fixtures.mjs'
import {planner} from '../src/plan/plans.mjs'
import {adopt,build,commandFor,digest,dispatch,dropEdit,editDir,normalize,snapshot,withInputs} from '../src/plan/build.mjs'
import {agyTerminal,cliPermissions,effectiveMode} from '../src/runtime/cli-permissions.mjs'
import {execute,cliTimeout,nativeCLI} from '../src/runtime/runtime.mjs'
import {forStage} from '../src/runtime/effort.mjs'
import {resolveCommand,searchPath,systemEnv} from '../src/platform.mjs'
import {manager} from '../src/team/team.mjs'
import {presets} from '../src/team/templates.mjs'
import {roles} from '../src/team/profiles.mjs'

const exec=promisify(execFile)

function storageFor(db=new Map()){
  return {get:k=>structuredClone(db.get(k)),set:(k,v)=>db.set(k,structuredClone(v))}
}

// Tests run serially. Restore the environment even when fixture setup fails.
function workspace(t){
  const root=realpathSync(mkdtempSync(join(tmpdir(),'rt-build-')))
  const home=join(root,'home')
  const keys=['PATH','TMPDIR','TEMP','TMP','RT_CTL','HOME','USERPROFILE','ROUNDTABLE_USAGE_PROBE']
  const saved=Object.fromEntries(keys.map(key=>[key,process.env[key]]))
  t.after(()=>{
    for(const key of keys){
      if(saved[key]===undefined)delete process.env[key]
      else process.env[key]=saved[key]
    }
    return removeTree(root)
  })
  mkdirSync(home)
  Object.assign(process.env,{HOME:home,USERPROFILE:home,ROUNDTABLE_USAGE_PROBE:'0'})
  return root
}

async function git(cwd,...args){
  const path=searchPath()
  const [file,argv]=resolveCommand('git',[
    '-c','core.hooksPath=/dev/null','-c','user.name=Verify','-c','user.email=verify@localhost',
    '-c','commit.gpgsign=false',...args
  ],path)
  const env={...systemEnv(),PATH:path,HOME:process.env.HOME,USERPROFILE:process.env.USERPROFILE,
    LANG:'en_US.UTF-8',CI:'true',GIT_TERMINAL_PROMPT:'0',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'}
  const {stdout}=await exec(file,argv,{cwd,env,timeout:30000,windowsHide:true})
  return stdout.trimEnd()
}

async function repository(root,seed){
  const repo=join(root,'repo')
  mkdirSync(repo,{recursive:true})
  await git(repo,'init','-q','-b','main')
  seed(repo)
  await git(repo,'add','-A')
  await git(repo,'commit','-qm','base')
  return repo
}

// Native members edit plan tasks directly in an exported copy of the task head (src/plan/build.mjs).
// Real dispatch and real git run against fake codex, claude and agy CLIs from tests/fixtures.mjs.
// One fake for all three native runtimes. It logs how it was called, then edits its working directory as the scenario script says.
const fake=String.raw`
const fs=require('node:fs'),path=require('node:path')
const ctl=process.env.RT_CTL
const name=path.basename(process.argv[1]).replace(/\.cjs$/,'')
const argv=process.argv.slice(2)
const flag=k=>argv[argv.indexOf(k)+1]
const raw=name==='agy'?flag('-p'):fs.readFileSync(0,'utf8')
const data=JSON.parse(raw.trim().split('\n').pop())
const cwd=fs.realpathSync(process.cwd())
const mode=name==='codex'?flag('--sandbox'):name==='agy'?flag('--mode'):flag('--permission-mode')
const everything=name==='agy'?argv.join(' '):argv.join(' ')+raw
fs.appendFileSync(path.join(ctl,'calls.jsonl'),JSON.stringify({who:name,op:data.op||'discuss',task:data.task?.id,cwd,git:fs.existsSync(path.join(cwd,'.git')),mode,argv,
  feedback:data.feedback||'',resumeNote:data.resumeNote||'',correction:data.correction||'',editPrompt:everything.includes('不要把文件内容放进回复'),size:raw.length,sources:data.sources,listing:fs.readdirSync(cwd,{recursive:true}).sort()})+'\n')
const out=o=>process.stdout.write(JSON.stringify(o))
if(!data.op)return out({op:'say',body:'ok'})
if(data.op==='review')return out({approved:true,reason:'ok'})
if(data.op==='consult')return out({reply:'use the shared helper'})
const steps=JSON.parse(fs.readFileSync(path.join(ctl,'script.json'),'utf8'))[data.task.id]
const counter=path.join(ctl,'n-'+data.task.id)
const n=fs.existsSync(counter)?Number(fs.readFileSync(counter,'utf8')):0
fs.writeFileSync(counter,String(n+1))
const step=steps[Math.min(n,steps.length-1)]
for(const [p,c] of Object.entries(step.write||{})){
  fs.mkdirSync(path.dirname(p),{recursive:true})
  fs.writeFileSync(p,typeof c==='string'?c:c.fill.repeat(Math.ceil(c.size/c.fill.length)))
}
for(const p of step.remove||[])fs.rmSync(p)
for(const [p,target] of Object.entries(step.symlink||{}))fs.symlinkSync(target,p)
if(typeof step.raw==='string')return process.stdout.write(step.raw)
out(step.fail?{__fail:step.fail}:step.reply||{done:true,summary:'ok',deleted:step.deleted||[]})
`
const people=['codex','claude'].map(who=>({who,role:who==='codex'?'engineer':'reviewer',model:'',runtime:who}))
const good='export default 1\n'
const task=(id,files,owner='codex',inputs=[])=>({id,title:id,files,inputs,deps:[],owner,acceptance:'files are updated'})
const gone={remove:['doomed.txt'],write:{'feature.mjs':good}}
const inputs12=Array.from({length:12},(_,i)=>'doc-'+String(i+1).padStart(2,'0')+'.md')
const makeDoc=tag=>('# '+tag+'\n')+('Line of '+tag+': '+'x'.repeat(70)+'\n').repeat(100)
const docFiles=Object.fromEntries(inputs12.map(k=>[k,makeDoc(k)]))
const failingTest="import test from 'node:test'\nimport assert from 'node:assert/strict'\ntest('fail',()=>{assert.fail('boom')})\n"
const passingTest="import test from 'node:test'\ntest('ok',()=>{})\n"
const largeUtf8=Array.from({length:600},(_,i)=>'文档段落-'+String(i).padStart(4,'0')+'：圆桌第五轮收尾验证内容，确保多字节字符边界安全。\n').join('')
const commits=async r=>Number(await git(r.integration,'rev-list','--count','integration'))
const patch=r=>readFileSync(r.run.patch,'utf8')

function nativeFixture(t){
  const base=workspace(t)
  const temp=join(base,'tmp'),ctl=join(base,'ctl'),bin=join(base,'bin')
  for(const d of [temp,ctl,bin])mkdirSync(d)
  process.env.PATH=bin+delimiter+process.env.PATH
  Object.assign(process.env,{TMPDIR:temp,TEMP:temp,TMP:temp,RT_CTL:ctl})
  for(const name of ['codex','claude','agy'])fakeCli(bin,name,fake)
  const calls=()=>existsSync(join(ctl,'calls.jsonl'))?readFileSync(join(ctl,'calls.jsonl'),'utf8').trim().split('\n').filter(Boolean).map(x=>JSON.parse(x)):[]

  async function prepare(name,script,seed={}){
    rmSync(ctl,{recursive:true,force:true})
    mkdirSync(ctl)
    writeFileSync(join(ctl,'script.json'),JSON.stringify(script))
    return repository(join(base,name),repo=>{
      writeFileSync(join(repo,'check.test.mjs'),"import test from 'node:test'\ntest('ok',()=>{})\n")
      writeFileSync(join(repo,'big.mjs'),'export default 0\n'+'// padding\n'.repeat(10000))
      writeFileSync(join(repo,'keep.txt'),'keep\n')
      writeFileSync(join(repo,'doomed.txt'),'doomed\n')
      for(const [k,v] of Object.entries(seed))writeFileSync(join(repo,k),v)
    })
  }

  async function result(name,repo,run){
    const all=calls()
    // Whatever the outcome, no edit or inputs copy may be left behind, and the source repository stays untouched.
    assert.deepEqual(readdirSync(temp).filter(x=>/^roundtable-(edit|inputs)-/.test(x)),[],name+': temporary directories were not cleaned up')
    assert.equal(await git(repo,'status','--porcelain'),'')
    assert.equal(await git(repo,'rev-list','--count','HEAD'),'1')
    return {run,all,implement:all.filter(c=>c.op==='implement'),review:all.filter(c=>c.op==='review'),integration:join(run.dir,'integration'),repo}
  }

  async function scenario(name,{tasks,script,access,members=people}){
    const repo=await prepare(name,script)
    const storage=storageFor()
    const plan=planner(storage,{root:join(base,name,'out')})
    const room=name,control=(action,params={})=>plan.control({room,action,version:plan.get(room)?.version??0,repo,test:'node',...params},members,undefined,access)
    try{
      await control('plan-draft',{json:JSON.stringify({goal:name,tasks})})
      await control('plan-approve',{hash:plan.get(room).hash})
      for(const end=Date.now()+120000;plan.busy(room)&&Date.now()<end;)await delay(50)
      const run=plan.get(room)
      return await result(name,repo,run)
    }finally{await plan.close()}
  }

  async function buildScenario(name,{tasks,script={},members=people,options,onSave,seed,legacyReplies}){
    const repo=await prepare(name,script,seed)
    const source=await snapshot(repo)
    const spec={...source,command:commandFor('node'),people:members,plan:normalize({goal:name,tasks},members)}
    const dir=join(base,name,'out','runs','run-1')
    mkdirSync(dir,{recursive:true,mode:0o700})
    const run={room:name,version:1,status:'running',spec,hash:digest(spec),dir,approvedAt:new Date().toISOString(),calls:0,messages:[],proposals:[],tasks:structuredClone(spec.plan.tasks).map(t=>({...t,state:'pending'}))}
    const notes=[]
    const controller=new AbortController()
    const save=x=>{
      const note=x.tasks?.[0]?.error
      if(note)notes.push(note)
      onSave?.(x,controller)
    }
    const dispatched=[]
    let legacyIdx=0
    const ask=async(...a)=>{
      const [member,,payload]=a
      const bytes=Buffer.byteLength(JSON.stringify(payload))
      dispatched.push({who:member.who,runtime:member.runtime,op:payload.op,bytes,data:structuredClone(payload)})
      if(legacyReplies&&!['codex','claude','agy'].includes(member.runtime)&&bytes<105000){
        return legacyReplies[Math.min(legacyIdx++,legacyReplies.length-1)]
      }
      const r=await dispatch(...a)
      if(r?.__fail)throw Error(r.__fail)
      return r
    }
    try{
      await build(run,save,controller.signal,ask,options)
    }catch(e){
      if(controller.signal.aborted)run.status='cancelled'
      else{run.status='blocked';run.error=(e?.message??String(e)).slice(-1500)}
    }
    return {...await result(name,repo,run),notes,dispatched,dispatchedImplement:dispatched.filter(c=>c.op==='implement')}
  }
  const retryScenario=(name,worker)=>buildScenario(name,{
    seed:docFiles,
    members:[worker,people[1]],
    tasks:[task('T1',['check.test.mjs','summary.md'],worker.who,inputs12)],
    script:{T1:[
      {write:{'check.test.mjs':failingTest,'summary.md':largeUtf8}},
      {write:{'check.test.mjs':passingTest,'summary.md':good}}
    ]}
  })
  return {temp,calls,scenario,buildScenario,retryScenario}
}

test('原生计划 big',async t=>{
  const {temp,scenario}=nativeFixture(t)
  const r=await scenario('big',{tasks:[task('T1',['big.mjs'])],script:{T1:[{write:{'big.mjs':{fill:'// line\n',size:200000}}}]},access:{root:'unused',mode:'full'}})
  assert.equal(r.run.status,'done',r.run.error)
  assert.ok(readFileSync(r.run.patch).length>190000)
  assert.equal(r.implement.length,1)
  const [impl]=r.implement
  assert.equal(impl.mode,'workspace-write','implement is fixed at workspace even when the room has full access')
  assert.equal(impl.git,false,'the edit directory has no .git')
  assert.ok(impl.cwd.startsWith(temp)&&basename(impl.cwd).startsWith('roundtable-edit-'),impl.cwd)
  assert.ok(impl.editPrompt)
  assert.deepEqual(impl.listing,['big.mjs'],'undeclared project files (check.test.mjs, keep.txt, doomed.txt) are not in the edit directory')
  assert.equal(impl.sources['big.mjs'],'请在工作目录中读取并直接编辑')
  assert.ok(impl.size<20000,'large files are not embedded in the prompt')
  assert.equal(r.review.length,1)
  assert.equal(r.review[0].who,'claude');assert.equal(r.review[0].mode,'plan','review stays read-only')
  assert.equal(r.review[0].argv[r.review[0].argv.indexOf('--permission-mode')+1],'plan')
  assert.ok(!r.review[0].argv.includes('acceptEdits'))
  assert.equal(r.review[0].git,false);assert.ok(basename(r.review[0].cwd).startsWith('roundtable-inputs-'))
  assert.ok(!r.all.some(c=>c.mode==='danger-full-access'))
  assert.equal(await commits(r),3)
})

test('原生计划 retry',async t=>{
  const {scenario}=nativeFixture(t)
  const r=await scenario('retry',{tasks:[task('T1',['feature.mjs'])],script:{T1:[{write:{'feature.mjs':good,'other.txt':'x'}},{write:{'feature.mjs':good}}]}})
  assert.equal(r.run.status,'done',r.run.error)
  assert.equal(r.run.tasks[0].attempt,2);assert.equal(r.implement.length,2)
  assert.match(r.implement[1].feedback,/越界.*other\.txt/s)
  assert.notEqual(r.implement[0].cwd,r.implement[1].cwd)
  assert.ok(patch(r).includes('feature.mjs')&&!patch(r).includes('other.txt'))
})

test('原生计划 scope',async t=>{
  const {scenario}=nativeFixture(t)
  const r=await scenario('scope',{tasks:[task('T1',['feature.mjs'])],script:{T1:[{write:{'feature.mjs':good,'other.txt':'x'}}]}})
  assert.equal(r.run.status,'blocked');assert.match(r.run.error,/越界/);assert.match(r.run.error,/other\.txt/)
  assert.equal(r.implement.length,2);assert.equal(await commits(r),1);assert.ok(!r.run.patch)
  assert.equal(await git(r.integration,'status','--porcelain'),'')
})

test('原生计划 nochange',async t=>{
  const {scenario}=nativeFixture(t)
  const r=await scenario('nochange',{tasks:[task('T1',['feature.mjs'])],script:{T1:[{reply:{done:true,summary:'nothing'}}]}})
  assert.equal(r.run.status,'blocked');assert.match(r.run.error,/未检测到改动/)
  assert.equal(r.implement.length,2);assert.equal(await commits(r),1)
})

test('原生计划 create',async t=>{
  const {scenario}=nativeFixture(t)
  const r=await scenario('create',{tasks:[task('T1',['src/lib/new.mjs','keep.txt'])],script:{T1:[{write:{'src/lib/new.mjs':good,'keep.txt':'kept\n'}}]}})
  assert.equal(r.run.status,'done',r.run.error)
  assert.match(patch(r),/new file mode[^\n]*\n[^\n]*\n--- \/dev\/null\n\+\+\+ b\/src\/lib\/new\.mjs/)
  assert.ok(patch(r).includes('+kept'))
})

test('原生计划 delete',async t=>{
  const {scenario}=nativeFixture(t)
  const r=await scenario('delete',{tasks:[task('T1',['doomed.txt','feature.mjs'])],script:{T1:[gone,{...gone,deleted:['doomed.txt']}]}})
  assert.equal(r.run.status,'done',r.run.error);assert.equal(r.run.tasks[0].attempt,2)
  assert.match(r.implement[1].feedback,/未声明的删除.*doomed\.txt/s)
  assert.match(patch(r),/deleted file mode[^\n]*\n[^\n]*\n--- a\/doomed\.txt/)
})

test('原生计划 undeclared',async t=>{
  const {scenario}=nativeFixture(t)
  const r=await scenario('undeclared',{tasks:[task('T1',['doomed.txt','feature.mjs'])],script:{T1:[gone]}})
  assert.equal(r.run.status,'blocked');assert.match(r.run.error,/未声明的删除/);assert.equal(await commits(r),1)
})

test('原生计划 symlink',{skip:process.platform==='win32'},async t=>{
  const {scenario}=nativeFixture(t)
  const r=await scenario('symlink',{tasks:[task('T1',['feature.mjs','link.txt'])],script:{T1:[{write:{'feature.mjs':good},symlink:{'link.txt':'keep.txt'}}]}})
  assert.equal(r.run.status,'blocked');assert.match(r.run.error,/符号链接/);assert.equal(await commits(r),1)
})

test('原生计划 both',async t=>{
  const {scenario}=nativeFixture(t)
  const r=await scenario('both',{tasks:[task('T1',['feature.mjs'])],script:{T1:[{write:{'feature.mjs':good},reply:{files:[{path:'feature.mjs',content:good}]}}]}})
  assert.equal(r.run.status,'blocked');assert.match(r.run.error,/同时/)
})

test('原生计划 legacy',async t=>{
  const {scenario}=nativeFixture(t)
  const r=await scenario('legacy',{tasks:[task('T1',['feature.mjs'])],script:{T1:[{reply:{files:[{path:'feature.mjs',content:good}]}}]}})
  assert.equal(r.run.status,'done',r.run.error);assert.equal(r.implement.length,1);assert.ok(patch(r).includes('feature.mjs'))
})

test('原生计划 inputs',async t=>{
  const {scenario}=nativeFixture(t)
  const r=await scenario('inputs',{tasks:[task('T1',['feature.mjs'],'codex',['keep.txt'])],script:{T1:[{write:{'feature.mjs':good}}]}})
  assert.equal(r.run.status,'done',r.run.error)
  assert.deepEqual(r.implement[0].listing,['keep.txt'],'only the declared input exists before editing')
  assert.equal(r.implement[0].sources['keep.txt'],'keep\n')
})

test('原生计划 input-edit',async t=>{
  const {scenario}=nativeFixture(t)
  const r=await scenario('input-edit',{tasks:[task('T1',['feature.mjs'],'codex',['keep.txt'])],script:{T1:[{write:{'feature.mjs':good,'keep.txt':'changed\n'}}]}})
  assert.equal(r.run.status,'blocked');assert.match(r.run.error,/越界.*keep\.txt/s);assert.equal(r.implement.length,2);assert.equal(await commits(r),1)
})

test('原生计划 input-gone',async t=>{
  const {scenario}=nativeFixture(t)
  const r=await scenario('input-gone',{tasks:[task('T1',['feature.mjs'],'codex',['keep.txt'])],script:{T1:[{write:{'feature.mjs':good},remove:['keep.txt'],deleted:['keep.txt']}]}})
  assert.equal(r.run.status,'blocked');assert.match(r.run.error,/越界.*keep\.txt/s)
})

test('原生计划 stray-dir',async t=>{
  const {scenario}=nativeFixture(t)
  const r=await scenario('stray-dir',{tasks:[task('T1',['feature.mjs'])],script:{T1:[{write:{'feature.mjs':good,'extra/deep/x.txt':'x'}},{write:{'feature.mjs':good}}]}})
  assert.equal(r.run.status,'done',r.run.error);assert.equal(r.implement.length,2);assert.match(r.implement[1].feedback,/越界.*extra\//s)
  assert.ok(!patch(r).includes('extra'))
})

test('原生计划 talk',async t=>{
  const {scenario}=nativeFixture(t)
  const r=await scenario('talk',{tasks:[task('T1',['feature.mjs'])],script:{T1:[{write:{'feature.mjs':good},reply:{ask:{to:'claude',question:'which interface?'}}},{reply:{done:true,summary:'ok',deleted:[]}}]}})
  assert.equal(r.run.status,'done',r.run.error)
  assert.equal(r.implement.length,2);assert.equal(r.implement[0].cwd,r.implement[1].cwd,'one edit directory for the whole exchange')
  assert.equal(r.all.filter(c=>c.op==='consult').length,1)
  assert.ok(patch(r).includes('feature.mjs'))
})

test('原生计划 claude',async t=>{
  const {scenario}=nativeFixture(t)
  const r=await scenario('claude',{tasks:[task('T1',['feature.mjs'],'claude')],script:{T1:[{write:{'feature.mjs':good}}]}})
  assert.equal(r.run.status,'done',r.run.error)
  assert.equal(r.implement[0].who,'claude');assert.equal(r.implement[0].mode,'acceptEdits');assert.equal(r.implement[0].git,false)
  assert.ok(basename(r.implement[0].cwd).startsWith('roundtable-edit-')&&r.implement[0].editPrompt)
  assert.equal(r.review[0].who,'codex');assert.equal(r.review[0].mode,'read-only')
  assert.equal(r.review[0].argv[r.review[0].argv.indexOf('--sandbox')+1],'read-only')
  assert.ok(!r.review[0].argv.includes('workspace-write')&&!r.review[0].argv.includes('danger-full-access'))
})

test('任务副本自带文件和检查所导入的模块，且只读',async t=>{
  const files={'src/a.mjs':"import './b.mjs'\n",'src/b.mjs':"export * from './deep/c.mjs'\nimport 'node:fs'\n",'src/deep/c.mjs':"import './missing.mjs'\n",
    'src/checked.mjs':'','src/unrelated.mjs':''}
  const repo=await repository(workspace(t),repo=>{for(const [name,text] of Object.entries(files)){mkdirSync(join(repo,name,'..'),{recursive:true});writeFileSync(join(repo,name),text)}})
  const task={files:['src/a.mjs'],inputs:[],checks:[{script:"await import('../src/checked.mjs')"}]}
  const present=dir=>Object.keys(files).filter(f=>existsSync(join(dir,f)))
  const expected=Object.keys(files).filter(f=>f!=='src/unrelated.mjs')
  await withInputs(repo,task,dir=>assert.deepEqual(present(dir),expected))
  const edit=await editDir(repo,task)
  t.after(()=>dropEdit(edit))
  assert.deepEqual(present(edit),expected)
  writeFileSync(join(edit,'src/a.mjs'),'changed')
  assert.deepEqual(await adopt(repo,edit,task,{done:true}),['src/a.mjs'])
  writeFileSync(join(edit,'src/deep/c.mjs'),'changed')
  await assert.rejects(adopt(repo,edit,task,{done:true}),/越界.*c\.mjs/s)
})

test('原生计划 agy-review',async t=>{
  const {calls,scenario}=nativeFixture(t)
  const agyMembers=['codex','agy'].map(who=>({who,role:who==='codex'?'engineer':'reviewer',model:'',runtime:who}))
  const r=await scenario('agy-review',{tasks:[task('T1',['feature.mjs'],'codex')],script:{T1:[{write:{'feature.mjs':good}}]},access:{root:'unused',mode:'full'},members:agyMembers})
  assert.equal(r.run.status,'done',r.run.error)
  assert.equal(r.review.length,1)
  const [agyReview]=r.review
  assert.equal(agyReview.who,'agy');assert.equal(agyReview.mode,'plan');assert.equal(agyReview.git,false)
  assert.ok(basename(agyReview.cwd).startsWith('roundtable-inputs-'))
  const agyFlags=a=>a.slice(0,a.indexOf('-p'))
  assert.ok(agyFlags(agyReview.argv).includes('--sandbox'))
  assert.equal(agyReview.argv[agyReview.argv.indexOf('--mode')+1],'plan')
  assert.ok(agyFlags(agyReview.argv).some(a=>a.includes('proceed-in-sandbox')))
  assert.ok(!agyFlags(agyReview.argv).some(a=>a.includes('accept-edits')))
  assert.deepEqual(JSON.parse(agyReview.argv[agyReview.argv.indexOf('--settings')+1]),{toolPermission:'proceed-in-sandbox',allowNonWorkspaceAccess:false})
  assert.equal(effectiveMode(r.repo,'scratch'),'read')
  assert.equal(cliTimeout(r.repo,'scratch',{}),600000)
  assert.equal(cliTimeout(r.repo,'workspace',{}),1200000)
  assert.equal(cliTimeout(r.repo,'full',{}),1200000)
  assert.equal(cliTimeout(r.repo,'read',{}),150000)
  const say=await execute({who:'agy',role:'reviewer',model:'',runtime:'agy',room:'discuss'},{events:[],tasks:[],access:{root:r.repo,mode:'read'}},new AbortController().signal)
  assert.equal(say.op,'say')
  const discuss=calls().at(-1)
  assert.equal(discuss.who,'agy');assert.equal(discuss.op,'discuss');assert.equal(discuss.cwd,r.repo)
  assert.ok(agyFlags(discuss.argv).includes('--sandbox'))
  assert.equal(discuss.argv[discuss.argv.indexOf('--mode')+1],'plan')
  assert.ok(!agyFlags(discuss.argv).some(a=>a.includes('accept-edits')))
  // A read-only room never lets agy change the project, and never asks for approval that print mode cannot give.
  const settings=(...a)=>JSON.parse(cliPermissions('agy',...a).at(-1))
  assert.deepEqual(JSON.parse(discuss.argv[discuss.argv.indexOf('--settings')+1]),settings(r.repo,'read'))
  assert.deepEqual(settings(r.repo,'read','darwin'),{toolPermission:'proceed-in-sandbox',allowNonWorkspaceAccess:false,permissions:{deny:[`write_file(${r.repo})`]}})
  for(const os of ['linux','win32'])assert.deepEqual(settings(r.repo,'read',os),{toolPermission:'request-review',allowNonWorkspaceAccess:false,permissions:{deny:['command(*)']}})
  assert.deepEqual(settings(undefined,'read','darwin'),{toolPermission:'strict',allowNonWorkspaceAccess:false})
  assert.deepEqual([agyTerminal(r.repo,'read','darwin'),agyTerminal(r.repo,'read','linux'),agyTerminal(r.repo,'scratch','linux'),agyTerminal(undefined,'read','darwin')],[true,false,true,false])
})

test('原生计划 retry-429-ok',async t=>{
  const {buildScenario}=nativeFixture(t)
  const r=await buildScenario('retry-429-ok',{
    tasks:[task('T1',['feature.mjs','keep.txt'])],
    script:{T1:[
      {write:{'feature.mjs':good},fail:'HTTP 429 RESOURCE_EXHAUSTED: rate limit exceeded'},
      {write:{'keep.txt':'kept\n'},reply:{done:true,summary:'resumed after 429',deleted:[]}}
    ]},
    options:{retryDelays:[30,60]}
  })
  assert.equal(r.run.status,'done',r.run.error)
  assert.equal(r.run.tasks[0].state,'integrated')
  assert.equal(r.run.tasks[0].attempt,1,'transient retry does not consume an implementation attempt')
  assert.equal(r.run.tasks[0].error,undefined)
  assert.ok(r.notes.includes('限流或网络中断，1 秒后重试（第 1 次）'),JSON.stringify(r.notes))
  assert.equal(r.implement.length,2)
  assert.equal(r.implement[0].cwd,r.implement[1].cwd,'retry reuses the same edit directory')
  assert.equal(r.implement[0].resumeNote,'')
  assert.equal(r.implement[1].resumeNote,'上次调用中断，目录保留了已做的改动，请先核对再继续')
  assert.deepEqual(r.implement[1].listing,['feature.mjs','keep.txt'])
  assert.ok(patch(r).includes('feature.mjs')&&patch(r).includes('+export default 1')&&patch(r).includes('+kept'))
})

test('原生计划 retry-429-block',async t=>{
  const {buildScenario}=nativeFixture(t)
  const r=await buildScenario('retry-429-block',{
    tasks:[task('T1',['feature.mjs'])],
    script:{T1:[
      {fail:'HTTP 429 Too Many Requests: 触发限流'},
      {fail:'HTTP 429 Too Many Requests: 触发限流'},
      {fail:'HTTP 429 Too Many Requests: 触发限流'}
    ]},
    options:{retryDelays:[20,40]}
  })
  assert.equal(r.run.status,'blocked')
  assert.equal(r.run.tasks[0].state,'blocked')
  assert.match(r.run.error,/429.*触发限流/)
  assert.match(r.run.tasks[0].error,/429.*触发限流/)
  assert.equal(r.implement.length,3)
  assert.ok(r.implement.every(c=>c.resumeNote===''),'no resumeNote when edit directory has no changes')
  assert.ok(r.notes.includes('限流或网络中断，1 秒后重试（第 1 次）'))
  assert.ok(r.notes.includes('限流或网络中断，1 秒后重试（第 2 次）'))
  assert.equal(await commits(r),1)
  assert.ok(!r.run.patch)
})

test('原生计划 retry-429-abort',async t=>{
  const {buildScenario}=nativeFixture(t)
  let r
  let waitStartedAt=0,abortedAt=0,safety
  try{
    r=await buildScenario('retry-429-abort',{
      tasks:[task('T1',['feature.mjs'])],
      script:{T1:[
        {write:{'feature.mjs':good},fail:'429 RESOURCE_EXHAUSTED'},
        {write:{'feature.mjs':good}}
      ]},
      onSave:(x,controller)=>{
        // Only a guard against hanging; Windows needs more than 2 s to reach the first call. The real check is the < 1 s abort below.
        if(!safety)safety=setTimeout(()=>controller.abort(),15000)
        if(!waitStartedAt&&x.tasks?.[0]?.error==='限流或网络中断，60 秒后重试（第 1 次）'){
          waitStartedAt=Date.now()
          setTimeout(()=>{abortedAt=Date.now();controller.abort()},20)
        }
      }
    })
  }finally{clearTimeout(safety)}
  const abortElapsed=Date.now()-abortedAt
  assert.ok(abortedAt>0,'entered the default 60s retry wait before aborting')
  assert.ok(abortElapsed<1000&&Date.now()-waitStartedAt<1000,`abort took ${abortElapsed}ms, expected < 1000ms`)
  assert.equal(r.run.status,'cancelled')
  assert.equal(r.implement.length,1,'retry call did not run after abort')
})

test('原生计划 retry-net-ok',async t=>{
  const {buildScenario}=nativeFixture(t)
  const r=await buildScenario('retry-net-ok',{
    tasks:[task('T1',['feature.mjs'])],
    script:{T1:[{fail:'socket hang up'},{write:{'feature.mjs':good}}]},
    options:{retryDelays:[10,20]}
  })
  assert.equal(r.run.status,'done',r.run.error)
  assert.equal(r.implement.length,2)
})

test('原生计划 no-retry-timeout',async t=>{
  const {buildScenario}=nativeFixture(t)
  const timeoutStart=Date.now()
  const r=await buildScenario('no-retry-timeout',{
    tasks:[task('T1',['feature.mjs'])],
    script:{T1:[{fail:'codex 超时'}]}
  })
  assert.equal(r.run.status,'blocked')
  assert.match(r.run.error,/codex 超时/)
  // The scheduler excludes the failing member for this task and tries the other one once, then blocks.
  assert.equal(r.implement.length,2)
  assert.notEqual(r.implement[0].who,r.implement[1].who)
  assert.ok(!r.notes.some(n=>n.includes('秒后重试')))
  assert.ok(Date.now()-timeoutStart<5000,'non-transient error did not enter 60s backoff')
})

test('原生计划 protocol-recover',async t=>{
  const {scenario}=nativeFixture(t)
  const r=await scenario('protocol-recover',{
    tasks:[task('T1',['feature.mjs'])],
    script:{T1:[
      {write:{'feature.mjs':good},raw:'updated feature.mjs, not JSON'},
      {reply:{done:true,summary:'corrected to JSON',deleted:[]}}
    ]}
  })
  assert.equal(r.run.status,'done',r.run.error)
  assert.equal(r.run.tasks[0].state,'integrated')
  assert.equal(r.run.tasks[0].attempt,1,'format correction does not consume an implementation attempt')
  assert.equal(r.implement.length,2)
  assert.equal(r.implement[0].cwd,r.implement[1].cwd,'format correction reuses the same edit directory')
  assert.equal(r.implement[0].correction,'')
  assert.equal(r.implement[1].correction,'上一条回复不是合规 JSON：成员回复不完整或未遵守 JSON 协议，请点击继续重试。目录中已有的改动会保留，请先核对现状，不要重复修改，只返回本阶段要求的那一个 JSON 对象')
  assert.equal(r.implement[1].resumeNote,'')
  assert.deepEqual(r.implement[1].listing,['feature.mjs'])
  assert.ok(patch(r).includes('feature.mjs')&&patch(r).includes('+export default 1'))
})

test('原生计划 protocol-not-attempt',async t=>{
  const {buildScenario}=nativeFixture(t)
  const r=await buildScenario('protocol-not-attempt',{
    tasks:[task('T1',['feature.mjs'])],
    script:{T1:[
      {write:{'feature.mjs':good,'other.txt':'x'},raw:'not json'},
      {reply:{done:true,summary:'corrected json',deleted:[]}},
      {write:{'feature.mjs':good},reply:{done:true,summary:'attempt 2 clean',deleted:[]}}
    ]}
  })
  assert.equal(r.run.status,'done',r.run.error)
  assert.equal(r.run.tasks[0].attempt,2,'second implementation attempt still available after in-place format correction')
  assert.equal(r.implement.length,3)
  assert.equal(r.implement[0].cwd,r.implement[1].cwd)
  assert.notEqual(r.implement[1].cwd,r.implement[2].cwd)
  assert.equal(r.implement[2].correction,'')
  assert.match(r.implement[2].feedback,/越界.*other\.txt/s)
})

test('原生计划 protocol-with-429',async t=>{
  const {buildScenario}=nativeFixture(t)
  const r=await buildScenario('protocol-with-429',{
    tasks:[task('T1',['feature.mjs'])],
    script:{T1:[
      {fail:'HTTP 429 rate limit'},
      {write:{'feature.mjs':good},raw:''},
      {fail:'HTTP 429 rate limit'},
      {reply:{done:true,summary:'ok',deleted:[]}}
    ]},
    options:{retryDelays:[10,20]}
  })
  assert.equal(r.run.status,'done',r.run.error)
  assert.equal(r.run.tasks[0].attempt,1)
  assert.equal(r.implement.length,4,'format correction does not consume a transient retry')
  assert.equal(r.implement[2].correction,'上一条回复不是合规 JSON：成员没有返回有效内容，请点击继续重试。目录中已有的改动会保留，请先核对现状，不要重复修改，只返回本阶段要求的那一个 JSON 对象')
  assert.equal(r.implement[2].resumeNote,'')
  assert.equal(r.implement[3].correction,r.implement[2].correction)
  assert.equal(r.implement[3].resumeNote,'上次调用中断，目录保留了已做的改动，请先核对再继续')
})

test('原生计划 protocol-twice',async t=>{
  const {scenario}=nativeFixture(t)
  const r=await scenario('protocol-twice',{
    tasks:[task('T1',['feature.mjs'])],
    script:{T1:[
      {write:{'feature.mjs':good},raw:'not json first time'},
      {raw:'not json second time'},
      {write:{'feature.mjs':good},reply:{done:true,summary:'unreachable',deleted:[]}}
    ]}
  })
  assert.equal(r.run.status,'blocked')
  assert.equal(r.run.tasks[0].state,'blocked')
  assert.equal(r.run.tasks[0].attempt,1)
  assert.match(r.run.error,/JSON 协议/)
  assert.match(r.run.tasks[0].error,/JSON 协议/)
  assert.equal(r.implement.length,2,'format correction happens only once')
  assert.equal(r.implement[0].cwd,r.implement[1].cwd)
  assert.equal(r.implement[0].correction,'')
  assert.match(r.implement[1].correction,/^上一条回复不是合规 JSON：/)
  assert.equal(await commits(r),1)
  assert.ok(!r.run.patch)
})

test('原生计划 budget-native-12-inputs',async t=>{
  const {buildScenario}=nativeFixture(t)
  const r=await buildScenario('budget-native-12-inputs',{
    seed:docFiles,
    tasks:[task('T1',['keep.txt','summary.md'],'codex',inputs12)],
    script:{T1:[{write:{'keep.txt':'keep updated\n','summary.md':good}}]}
  })
  assert.equal(r.run.status,'done',r.run.error)
  assert.equal(r.dispatchedImplement.length,1)
  const [native12]=r.dispatchedImplement
  assert.ok(native12.bytes<105000,`expected implement payload < 105000 bytes, got ${native12.bytes}`)
  assert.deepEqual(Object.keys(native12.data.sources),['keep.txt','summary.md',...inputs12],'task.files are processed before task.inputs')
  assert.equal(native12.data.sources['keep.txt'],'keep\n')
  assert.equal(native12.data.sources['summary.md'],null)
  const embeddedInputs=inputs12.filter(k=>native12.data.sources[k]===docFiles[k])
  const placeholderInputs=inputs12.filter(k=>native12.data.sources[k]==='请在工作目录中读取原始文件')
  assert.equal(embeddedInputs.length,6)
  assert.deepEqual(embeddedInputs,inputs12.slice(0,6))
  assert.deepEqual(placeholderInputs,inputs12.slice(6))
  const embeddedBytes=Object.entries(native12.data.sources)
    .filter(([k,v])=>typeof v==='string'&&v!=='请在工作目录中读取并直接编辑'&&v!=='请在工作目录中读取原始文件')
    .reduce((sum,[,v])=>sum+Buffer.byteLength(JSON.stringify(v)),0)
  assert.ok(embeddedBytes<=60000,`embedded sources ${embeddedBytes} exceeded 60000 budget`)
  assert.deepEqual(r.implement[0].listing,[...inputs12,'keep.txt'].sort(),'all 12 input files are available in the working directory')
})

test('原生计划 budget-files-before-inputs',async t=>{
  const {buildScenario}=nativeFixture(t)
  const editableFiles=['f1.mjs','f2.mjs','f3.mjs','f4.mjs']
  const makeEditable=tag=>'// '+tag+'\nexport const text = "'+'y'.repeat(18000)+'"\n'
  const editableSeed=Object.fromEntries(editableFiles.map(k=>[k,makeEditable(k)]))
  const r=await buildScenario('budget-files-before-inputs',{
    seed:{...editableSeed,'doc-01.md':docFiles['doc-01.md']},
    tasks:[task('T1',editableFiles,'codex',['doc-01.md'])],
    script:{T1:[{write:{'f4.mjs':good}}]}
  })
  assert.equal(r.run.status,'done',r.run.error)
  const [filesFirst]=r.dispatchedImplement
  assert.ok(filesFirst.bytes<105000)
  assert.deepEqual(Object.keys(filesFirst.data.sources),[...editableFiles,'doc-01.md'])
  for(const k of editableFiles.slice(0,3))assert.equal(filesFirst.data.sources[k],editableSeed[k])
  assert.equal(filesFirst.data.sources['f4.mjs'],'请在工作目录中读取并直接编辑')
  assert.equal(filesFirst.data.sources['doc-01.md'],'请在工作目录中读取原始文件')
})

for(const nonNative of [{who:'oauth-eng',role:'engineer',model:'gpt-5',runtime:'oauth'},{who:'local-eng',role:'engineer',model:'qwen',runtime:'local'}]){
  test('原生计划 budget-non-native-'+nonNative.runtime,async t=>{
    const {buildScenario}=nativeFixture(t)
    const r=await buildScenario('budget-non-native-'+nonNative.runtime,{
      seed:docFiles,
      members:[nonNative,{who:'claude',role:'reviewer',model:'',runtime:'claude'}],
      tasks:[task('T1',['keep.txt','summary.md'],nonNative.who,inputs12)]
    })
    assert.equal(r.run.status,'blocked')
    assert.match(r.run.error,/上下文太大，请拆分任务/)
    assert.equal(r.dispatchedImplement.length,1)
    assert.ok(r.dispatchedImplement[0].bytes>=105000)
    assert.deepEqual(Object.keys(r.dispatchedImplement[0].data.sources),[...inputs12,'keep.txt','summary.md'])
    for(const k of inputs12)assert.equal(r.dispatchedImplement[0].data.sources[k],docFiles[k])
  })
}

test('原生计划 budget-native-priordiff',async t=>{
  const {retryScenario}=nativeFixture(t)
  const r=await retryScenario('budget-native-priordiff',people[0])
  assert.equal(r.run.status,'done',r.run.error)
  assert.equal(r.run.tasks[0].attempt,2)
  assert.equal(r.dispatchedImplement.length,2)
  const retryNative=r.dispatchedImplement[1]
  assert.ok(retryNative.bytes<105000,`retry payload with 60KB sources + truncated priorDiff should stay < 105000, got ${retryNative.bytes}`)
  assert.match(retryNative.data.priorDiff,/^…\[.*已截断.*20000.*\n/)
  const tailBody=retryNative.data.priorDiff.slice(retryNative.data.priorDiff.indexOf('\n')+1)
  const tailBytes=Buffer.byteLength(tailBody,'utf8')
  assert.ok(tailBytes<=20000&&tailBytes>=19997,`expected tail UTF-8 bytes in [19997,20000], got ${tailBytes}`)
  assert.ok(!tailBody.includes('\uFFFD'),'UTF-8 multi-byte character boundary preserved')
  assert.ok(tailBody.includes('文档段落-0599')&&!tailBody.includes('文档段落-0000'))

  const codexPrompt=r.implement[0]
  assert.equal(codexPrompt.sources['check.test.mjs'],passingTest)
  assert.equal(codexPrompt.sources[inputs12[0]],docFiles[inputs12[0]])
})

test('原生计划 budget-agy-priordiff',async t=>{
  const {retryScenario}=nativeFixture(t)
  const baseline=await retryScenario('budget-native-priordiff',people[0])
  const codexPrompt=baseline.implement[0]
  const diff=baseline.dispatchedImplement[1].data.priorDiff
  const tailBody=diff.slice(diff.indexOf('\n')+1)
  const r=await retryScenario('budget-agy-priordiff',{...people[0],who:'agy-eng',runtime:'agy'})
  assert.equal(r.run.status,'done',r.run.error)
  assert.equal(r.run.tasks[0].attempt,2)
  assert.equal(r.implement.length,2)
  const placeholders={
    'check.test.mjs':'请在工作目录中读取并直接编辑',
    'summary.md':'请在工作目录中读取并直接编辑',
    ...Object.fromEntries(inputs12.map(k=>[k,'请在工作目录中读取原始文件']))
  }
  for(const call of r.implement){
    assert.equal(call.who,'agy')
    assert.deepEqual(call.sources,placeholders)
    assert.deepEqual(call.listing,codexPrompt.listing)
  }
  assert.ok(r.implement[0].size<codexPrompt.size/2,'agy prompt should omit the embedded documents')
  const agyRetry=r.dispatchedImplement[1].data
  assert.ok(agyRetry.feedback)
  const notice='…[前文改动已截断，仅保留末尾 8000 字节]…\n'
  assert.ok(agyRetry.priorDiff.startsWith(notice))
  const agyTail=agyRetry.priorDiff.slice(notice.length)
  const agyBytes=Buffer.byteLength(agyTail)
  assert.ok(agyBytes>=7997&&agyBytes<=8000,`expected agy UTF-8 tail of 7997–8000 bytes, got ${agyBytes}`)
  assert.ok(!agyTail.includes('\uFFFD')&&tailBody.endsWith(agyTail))
})

test('原生计划 budget-non-native-priordiff',async t=>{
  const {buildScenario}=nativeFixture(t)
  const r=await buildScenario('budget-non-native-priordiff',{
    members:[{who:'local-eng',role:'engineer',model:'qwen',runtime:'local'},{who:'claude',role:'reviewer',model:'',runtime:'claude'}],
    tasks:[task('T1',['check.test.mjs','notes.md'],'local-eng')],
    legacyReplies:[
      {files:[{path:'check.test.mjs',content:failingTest},{path:'notes.md',content:('HEAD_LINE_'+'a'.repeat(50)+'\n').repeat(450)+'TAIL_ONLY_MARKER\n'}]},
      {files:[{path:'check.test.mjs',content:passingTest},{path:'notes.md',content:'ok\n'}]}
    ]
  })
  assert.equal(r.run.status,'done',r.run.error)
  assert.equal(r.dispatchedImplement.length,2)
  assert.equal(r.dispatchedImplement[1].data.priorDiff.length,12000)
  assert.ok(r.dispatchedImplement[1].data.priorDiff.startsWith('diff --git '))
  assert.ok(!r.dispatchedImplement[1].data.priorDiff.includes('已截断'))
  assert.ok(!r.dispatchedImplement[1].data.priorDiff.includes('TAIL_ONLY_MARKER'))
})

const reason='同步接口断言'
const source=id=>'src/'+id+'.mjs'
const edit=id=>'export const '+id+' = 2\n'
async function until(predicate){
 const end=Date.now()+90000
 while(!predicate()){
   assert.ok(Date.now()<end,'等待执行超时')
   await delay(25)
 }
}

async function extension(t,room,file='verify-shared.mjs'){
 const nested=file==='tests/verify-shared.mjs'
 const testFile=nested?file:'verify-shared.mjs'
 const src=nested?'../src':'./src'
 const root=workspace(t)
 const repo=await repository(root,repo=>{
   mkdirSync(join(repo,'src'))
   for(const id of ['alpha','beta','helper'])writeFileSync(join(repo,source(id)),'export const '+id+' = 1\n')
   if(nested)mkdirSync(join(repo,'tests'))
   writeFileSync(join(repo,testFile),`import assert from 'node:assert/strict'\nimport {alpha} from '${src}/alpha.mjs'\nimport {beta} from '${src}/beta.mjs'\nassert.ok(alpha && beta)\n`)
   writeFileSync(join(repo,'shared.test.mjs'),`import './${testFile}'\n`)
 })
 const people=['codex','codex','claude'].map((runtime,i)=>({who:'M'+i,runtime,role:i===2?'architect':'engineer'}))
 const storage=storageFor()
 const tasks=(['race','deny-input'].includes(room)?['alpha','beta']:['alpha']).map((id,i)=>({
   id,title:id,owner:'M'+i,acceptance:'ok',files:[source(id)],inputs:room==='auto'?[file]:[]
 }))
 if(room==='deny-input')Object.assign(tasks[1],{deps:['alpha'],inputs:[file]})
 const copies=new Map(),decisions=[],denied=[],requests=[],continued=[]
 let stopped=false,resuming=false
 const ask=async(member,hint,data,signal,workspace)=>{
   const {op,task:t}=data
   if(op==='review')return {approved:true,reason:'ok'}
   if(op==='extend'){
     decisions.push({who:member.who,files:data.files})
     return {approved:['approve','race','deny-input'].includes(room),reason:'保留原范围'}
   }
   if(op!=='implement')throw Error('意外操作 '+op)
   const path=join(workspace,source(t.id))
   if(!copies.has(t.id)){
     copies.set(t.id,workspace)
     writeFileSync(path,edit(t.id))
     if(room==='deny-input'&&t.id==='beta')return {done:true,summary:'ok',deleted:[]}
     if(room==='race')await until(()=>copies.size===2||signal.aborted)
     requests.push(t.id)
     return {op:'extend',files:[file],reason}
   }
   if(data.extensionDenied){
     denied.push({id:t.id,why:data.extensionDenied.reason,files:t.files})
     if(room==='blocked')return {blocked:'必须扩展'}
   }else{
     if(room==='race')await until(()=>decisions.length>0||signal.aborted)
     const saved=storage.get('plan/'+room)
     continued.push({id:t.id,fresh:workspace!==copies.get(t.id),text:readFileSync(path,'utf8'),
       files:t.files,inputs:t.inputs,scheduled:saved.sched.tasks.find(x=>x.id===t.id).files,
       recorded:saved.extensions?.length,resuming})
     if(room==='restart'&&!resuming){
       stopped=true
       return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}))
     }
     if(resuming)writeFileSync(path,edit(t.id))
     const extra=file===testFile?'assert.equal('+t.id+', 2)\n':'// adjusted\n'
     writeFileSync(join(workspace,file),readFileSync(join(workspace,file),'utf8')+extra)
   }
   return {done:true,summary:'ok',deleted:[]}
 }
 const make=()=>planner(storage,{ask,root,readUsage:async()=>null})
 let p=make()
 try{
   const json=JSON.stringify({goal:room,tasks})
   const draft=await p.control({room,version:0,action:'plan-draft',repo,test:'node',json},people)
   await p.control({room,version:1,action:'plan-approve',hash:draft.hash},people)
   if(room==='restart'){
     await until(()=>stopped||!p.busy(room))
     assert.ok(stopped,p.get(room).error)
     await p.close()
     resuming=true
     p=make()
     assert.equal(p.get(room).extensions.length,1)
   }
   await until(()=>!p.busy(room))
   const run=p.get(room)
   if(room==='blocked'){
     assert.equal(run.status,'blocked')
     assert.match(run.error,/等待人工修订/)
     assert.deepEqual(decisions,[{who:'M2',files:[file]}])
     assert.deepEqual(run.extensions,[])
     assert.deepEqual(run.proposals[0].plan.tasks[0].files,[source('alpha'),file])
     return
   }
   assert.equal(run.status,'done',room+' '+(run.error||run.status))
   assert.equal(digest(run.spec),draft.hash)
   assert.equal(run.proposals.length,0)
   assert.ok(run.tasks.every(t=>t.state==='integrated'&&t.attempt===1))
   assert.deepEqual(decisions,['auto','restart'].includes(room)?[]:[{who:'M2',files:[file]}])
   assert.deepEqual(JSON.parse(readFileSync(join(run.dir,'record.json'))).extensions,run.extensions)
   const patch=readFileSync(run.patch,'utf8')
   for(const t of tasks)assert.ok(patch.includes(edit(t.id).trim()))
   if(room.startsWith('deny')){
     const why=room==='deny-input'?'与未完成任务 beta 的读写范围冲突':'保留原范围'
     assert.deepEqual(denied,[{id:'alpha',why,files:[source('alpha')]}])
     assert.deepEqual(run.extensions,[])
     assert.ok(!patch.includes(file))
     return
   }
   assert.equal(run.extensions.length,1)
   const [entry]=run.extensions
   assert.equal(entry.task,requests[0])
   assert.ok(Number.isFinite(Date.parse(entry.at)))
   assert.equal(entry.reason,reason)
   assert.deepEqual(entry.files,[file])
   assert.deepEqual(run.tasks.filter(t=>t.files.includes(file)).map(t=>t.id),[entry.task])
   assert.deepEqual(run.sched.tasks.filter(t=>t.files.includes(file)).map(t=>t.id),[entry.task])
   assert.equal(continued.length,room==='restart'?2:1)
   for(const c of continued){
     assert.ok(c.fresh)
     assert.equal(c.recorded,1)
     assert.deepEqual(c.files,[source(c.id),file])
     assert.deepEqual(c.scheduled,c.files)
     assert.ok(!c.inputs.includes(file))
     if(!c.resuming)assert.equal(c.text,edit(c.id))
   }
   assert.ok(patch.includes(file===testFile?'assert.equal('+entry.task+', 2)':'// adjusted'))
   if(room==='race'){
     assert.equal(denied.length,1)
     assert.equal(denied[0].id,requests[1])
     assert.match(denied[0].why,/冲突|在先/)
     assert.deepEqual(denied[0].files,[source(requests[1])])
   }else assert.deepEqual(denied,[])
 }finally{await p.close()}
}

test('自动批准 tests/ 下的 verify 脚本',t=>extension(t,'auto','tests/verify-shared.mjs'))
for(const [room,file] of [
 ['auto'],['deny-gate','.orca/gates.json'],['deny-source',source('helper')],['deny-input'],
 ['blocked',source('helper')],['approve',source('helper')],['race'],['restart']
]){
 test('扩展写入范围 '+room,t=>extension(t,room,file))
}

for(const mode of ['ok','revise','cycle','limit','scope']){
 test('任务协作 '+mode,async t=>{
  const root=workspace(t)
  const dir=await repository(root,dir=>{
   writeFileSync(join(dir,'.gitignore'),'out/\n')
   writeFileSync(join(dir,'check.test.mjs'),`import {existsSync} from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
test('values',async()=>{for(const file of ['A','B','C','D','helper','X'])if(existsSync(file+'.mjs'))assert.equal((await import('./'+file+'.mjs')).default,1)})`)
  })
  const storage=storageFor()
  const people=['codex','claude'].map(who=>({who,role:'developer',model:'',runtime:who}))
  const task=(id,owner='codex',deps=[])=>({id,title:id,owner,deps,files:[id+'.mjs'],acceptance:'export 1'})
  const raw={goal:'modules',tasks:[{...task('A'),files:['A.mjs','helper.mjs']},task('B','claude'),task('C','claude',['B']),task('D','codex',['A'])]}
  let step=0
  async function ask(p,hint,{op,task:t,sources,thread,modules}){
   if(op==='review')return {approved:true,reason:'checked'}
   if(op==='consult'){
     assert.equal(p.who,'claude')
     assert.equal(sources,undefined)
     assert.equal(thread.at(-1).kind,'提问')
     return {reply:'export default 1'}
   }
   assert.equal(op,'implement')
   if(t.id==='A'){
     if(mode==='scope')return {supplement:{files:['X.mjs'],title:'extra',acceptance:'export 1'}}
     if(mode==='cycle')return {waitFor:'D'}
     if(mode==='limit')return {blocked:'unresolved'}
     if(mode==='revise')return {revision:{reason:'new module',add:task('X')}}
     if(step++===0)return {ask:{to:'B',question:'interface?'}}
     if(step===2){
       assert.ok(thread.some(m=>m.body==='export default 1'))
       return {waitFor:'C',reason:'need contract'}
     }
     assert.equal(modules.find(m=>m.id==='C').state,'integrated')
     if(step===3)return {supplement:{files:['helper.mjs'],title:'helper',acceptance:'export 1'}}
     assert.equal(sources['helper.mjs'],'export default 1')
   }
   return {message:'ready '+t.id,files:t.files.map(path=>({path,content:'export default 1'}))}
  }
  const plan=planner(storage,{ask,root:join(dir,'out')})
  const room='demo',control=(action,params={})=>plan.control({room,action,version:plan.get(room)?.version??0,repo:dir,test:'node',...params},people)
  try{
   const d=await control('plan-draft',{json:JSON.stringify(raw)})
   await control('plan-approve',{hash:d.hash})
   for(const end=Date.now()+120000;plan.busy(room)&&Date.now()<end;)await delay(40)
   const r=plan.get(room)
   assert.equal(digest(r.spec),d.hash)
   assert.equal(r.status,mode==='ok'?'done':'blocked',r.error)
   assert.equal(r.tasks[2].state,'integrated')
   assert.deepEqual(JSON.parse(readFileSync(join(r.dir,'record.json'))).messages,r.messages)
   if(mode==='ok'){
     assert.equal(r.tasks.at(-1).parent,'A')
     assert.ok(r.tasks.every(t=>t.state==='integrated'))
     await git(dir,'apply','--check',r.patch)
   }else{
     assert.equal(r.tasks[3].state,'waiting')
     assert.ok(!r.patch&&!existsSync(join(r.dir,'integration','X.mjs')))
     if(mode==='cycle')assert.match(r.error,/循环/)
     else if(mode==='limit')assert.equal(r.tasks[0].consults,2)
     else{
       const next=await control('plan-draft',{json:JSON.stringify(r.proposals[0].plan)})
       assert.equal(next.status,'draft')
       assert.equal(next.version,r.version+1)
       assert.deepEqual(next.spec.plan.tasks.at(-1).files,['X.mjs'])
     }
   }
   assert.equal(await git(dir,'status','--porcelain'),'')
  }finally{await plan.close()}
 })
}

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

async function setupRun(t,{people,files=['app.mjs']}={}){
  const root=workspace(t)
  const repoDir=await repository(root,repoDir=>{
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
  })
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

async function runPlan(t,name,failures,{integration=false,assertion=false,stop=false}={}){
 const root=workspace(t)
 const repo=await repository(root,repo=>{
   writeFileSync(join(repo,'gate.mjs'),`import {readFileSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const [file,skip,count,mode]=process.argv.slice(2)
const paths=JSON.parse(readFileSync(file,'utf8'))
const n=paths.length-Number(skip)
paths.push(process.cwd())
writeFileSync(file,JSON.stringify(paths))
if(n>=0&&n<Number(count)){
 if(mode==='assert')assert.fail('controlled failure')
 console.error('test timed out after 1000ms')
 process.exitCode=1
}`)
 })
 const dir=join(root,name),counter=join(root,name+'.json')
 mkdirSync(dir)
 writeFileSync(counter,'[]')
 const history=()=>JSON.parse(readFileSync(counter,'utf8'))
 const people=['codex','claude'].map((runtime,i)=>({who:'M'+i,runtime,role:'engineer'}))
 const plan=normalize({goal:name,tasks:[{id:'T',title:'T',files:['T.mjs'],acceptance:'ok'}]},people)
 const gates=[{name:'controlled',required:true,timeout:60000,
   cmd:['node','gate.mjs',counter,String(Number(integration)),String(failures),assertion?'assert':'timeout']}]
 const spec={repo,base:await git(repo,'rev-parse','HEAD'),people,plan,gates}
 const run={dir,spec,status:'running',calls:0,tasks:structuredClone(plan.tasks),extensions:[],thread:[],messages:[]}
 const controller=new AbortController(),calls=[],waits=[],shown=[]
 const ask=async(member,hint,{op})=>{
   calls.push([op,history().length])
   // The integration gate only runs when another change was merged after this task passed.
   if(op==='review'&&integration){
     const cwd=join(dir,'integration')
     writeFileSync(join(cwd,'other.mjs'),'')
     await git(cwd,'add','other.mjs')
     await git(cwd,'-c','user.name=t','-c','user.email=t@localhost','commit','-qm','other')
     run.head=await git(cwd,'rev-parse','HEAD')
   }
   if(op==='review')return {approved:true,reason:'ok'}
   return {files:[{path:'T.mjs',content:'export default '+calls.length+'\n'}]}
 }
 const save=()=>{
   const t=run.tasks[0]
   if(t.waiting)shown.push([t.state,t.attempt,t.waiting])
 }
 const sleep=(ms,value,options)=>{
   waits.push([ms,history().length])
   if(stop)setImmediate(()=>controller.abort())
   return delay(ms,value,options)
 }
 const job=build(run,save,controller.signal,ask,{
   sleep,envRetryDelays:stop?undefined:[5,10,15],gateOptions:{load:()=>0}
 })
 if(stop)await assert.rejects(job,{name:'AbortError'})
 else await job
 const logs=run.sched.log.map(e=>e.text).filter(s=>s.includes('门禁因机器繁忙超时'))
 assert.deepEqual(logs,shown.map(([, ,msg])=>'T '+msg))
 assert.ok(shown.every(([state,attempt])=>state===(integration?'review':'testing')&&attempt===1))
 assert.ok(!run.tasks[0].waiting)
 const paths=history()
 if(stop){
   assert.deepEqual(waits,[[300000,2]])
   assert.deepEqual(logs,['T 门禁因机器繁忙超时，约 5 分钟后重跑'])
   assert.deepEqual(calls,[['implement',0]])
   assert.equal(paths.length,2)
   return
 }
 assert.equal(run.status,'done',run.error)
 assert.equal(run.tasks.length,1)
 assert.equal(run.tasks[0].state,'integrated')
 assert.match(readFileSync(run.patch,'utf8'),/T\.mjs/)
 const repair=assertion||failures===6
 assert.equal(run.tasks[0].attempt,repair?2:1)
 assert.equal(run.sched.tasks[0].attempts,repair?1:0)
 const offset=Number(integration)
 assert.deepEqual(waits,assertion?[]:repair?[[5,2],[10,4]]:[[5,offset+2]])
 assert.equal(logs.length,waits.length)
 assert.deepEqual(calls,repair?[['implement',0],['implement',failures],['review',failures+1]]:
   [['implement',0],['review',integration?1:3]])
 assert.equal(paths.length,failures+1+offset)
 if(!assertion)assert.equal(new Set(paths.slice(offset,offset+failures+Number(!repair))).size,1)
 if(repair)assert.match(run.tasks[0].feedback,assertion?/AssertionError/:/test timed out after/)
}

// S1 retries each timeout once before returning a failed gate to build.
for(const [name,failures,options] of [
 ['task',2],['integration-retry',2,{integration:true}],['exhausted',6],
 ['assertion',1,{assertion:true}],['stop',2,{stop:true}]
]){
 test('环境门禁 '+name,t=>runPlan(t,name,failures,options))
}

const teams=presets.filter(t=>t.members.length===7)
test('七人团队模板与角色配置',()=>{
  assert.equal(teams.length,7)
  for(const [i,t] of teams.entries()){
   const file=['hybrid','cloud','openai','chatgpt','codex','claude','gemini'][i]
   assert.deepEqual(t,JSON.parse(readFileSync('templates/seven-'+file+'.json')))
   assert.equal(new Set(t.members.map(p=>p.role)).size,7)
   assert.ok(t.members.every(p=>p.effort==='auto'))
  }
})

test('七人团队盲审、汇总、规划、跨公司复核与补丁',async t=>{
 const dir=workspace(t)
 const repo=await repository(dir,repo=>{
  writeFileSync(join(repo,'value.test.mjs'),"import assert from 'node:assert/strict';import {existsSync} from 'node:fs';for(const f of ['engineer.mjs','auditor.mjs'])if(existsSync(f))assert.equal((await import('./'+f)).default,1)")
 })
 const db=new Map(),storage=storageFor(db)
 const calls=[],engine=[]
 const room='seven'
 const m=manager({storage},room=>({room,cursor:0,events:[],tasks:[]}),undefined,async p=>p.model,{
  root:join(dir,'runs'),publish:()=>{},
  invoke:async(p,sys,raw)=>{
    const x=JSON.parse(raw)
    assert.ok(sys.startsWith(roles[p.role]))
    calls.push(p)
    if(x.verify)return 'summary'
    if(x.review)return 'checked'
    if(x.answer){
      assert.equal(Object.keys(x.answer).length,6)
      assert.ok(!Object.values(x.answer).includes(p.who))
      return p.role==='skeptic'?'issue [DISPUTE]':'ok [OK]'
    }
    return p.who
  },
  ask:async(p,hint,x)=>{
    engine.push([x.op,p.role])
    if(x.op==='plan'){
      assert.equal(x.summary,'summary')
      assert.equal(x.roster.length,7)
      return {goal:'seven',tasks:['engineer','auditor'].map(role=>({id:role,owner:x.roster.find(a=>a.role===role).who,title:role,files:[role+'.mjs'],acceptance:'value is one'}))}
    }
    if(x.op==='implement')return {files:[{path:x.task.files[0],content:'export default 1'}]}
    if(x.op==='review')return {approved:true,reason:'checked'}
    throw Error('unexpected '+x.op)
  }
 })
 const send=(action,options={})=>m.request({room,op:'read',action,...options})
 async function wait(key,done){
  for(const end=Date.now()+120000;Date.now()<end;){
    const r=db.get(key)
    if(done(r))return r
    if(r?.error)throw Error(r.error)
    await delay(20)
  }
  throw Error('timeout '+key)
 }
 try{
  await send('team-import',{json:JSON.stringify(teams[0]),teamMode:'only'})
  await send('research',{body:'test',participants:teams[0].members.map(m=>m.who)})
  await wait('research/v1/'+room,r=>r?.phase==='done')
  assert.equal(calls.length,22)
  assert.equal(calls.at(-1).role,'recorder')
  assert.equal(calls.at(-1).port,11434)
  await send('plan-generate',{repo,test:'node',version:0})
  const draft=await wait('plan/'+room,r=>r?.status==='draft')
  await send('permission',{permission:'workspace'})
  await send('plan-approve',{version:1,hash:draft.hash})
  const done=await wait('plan/'+room,r=>r?.status==='done')
  assert.deepEqual(engine[0],['plan','architect'])
  // seven-hybrid 的工程师和独立审查员均使用 Claude，审查员也不能自审。
  // 两项任务都交给跨公司的 ChatGPT 席位复核；调度器在审稿人忙时可以选空闲的研究员。
  assert.ok(done.tasks.every(t=>['联合-数学审稿人','联合-数学研究员'].includes(t.reviewer)),JSON.stringify(done.tasks.map(t=>t.reviewer)))
  assert.ok(done.tasks.every(t=>t.reviewer!==t.worker))
  await git(repo,'apply','--check',done.patch)
 }finally{await m.drain()}
})
