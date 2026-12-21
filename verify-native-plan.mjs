// Native members edit plan tasks directly in an exported copy of the task head (src/build.mjs).
// Real dispatch and real git run against fake codex, claude and agy CLIs from tests/fixtures.mjs.
import {planner} from './src/plans.mjs'
import {build,commandFor,digest,dispatch,normalize,snapshot} from './src/build.mjs'
import {effectiveMode} from './src/cli-permissions.mjs'
import {execute,cliTimeout} from './src/runtime.mjs'
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,readdirSync,realpathSync,rmSync} from 'node:fs'
import {delimiter,join,basename} from 'node:path'
import {tmpdir} from 'node:os'
import {execFileSync} from 'node:child_process'
import {setTimeout as delay} from 'node:timers/promises'
import {fakeCli} from './tests/fixtures.mjs'
import assert from 'node:assert/strict'
const base=realpathSync(mkdtempSync(join(tmpdir(),'rt-nplan-')))
const temp=join(base,'tmp'),ctl=join(base,'ctl'),bin=join(base,'bin')
for(const d of [temp,ctl,bin])mkdirSync(d)
const saved={PATH:process.env.PATH,TMPDIR:process.env.TMPDIR,TEMP:process.env.TEMP,TMP:process.env.TMP,RT_CTL:process.env.RT_CTL}
process.env.PATH=bin+delimiter+saved.PATH
Object.assign(process.env,{TMPDIR:temp,TEMP:temp,TMP:temp,RT_CTL:ctl})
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
fakeCli(bin,'codex',fake)
fakeCli(bin,'claude',fake)
fakeCli(bin,'agy',fake)
const people=['codex','claude'].map(who=>({who,role:who==='codex'?'engineer':'reviewer',model:'',runtime:who}))
const git=(cwd,...args)=>execFileSync('git',['-c','user.name=Test','-c','user.email=test@localhost','-c','commit.gpgsign=false',...args],{cwd,encoding:'utf8',env:{...process.env,GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1'}}).trim()
const good='export default 1\n'
const task=(id,files,owner='codex',inputs=[])=>({id,title:id,files,inputs,deps:[],owner,acceptance:'files are updated'})
function repository(name){
  const repo=join(base,name,'repo')
  mkdirSync(repo,{recursive:true})
  git(repo,'init','-q','-b','main')
  writeFileSync(join(repo,'check.test.mjs'),"import test from 'node:test'\ntest('ok',()=>{})\n")
  writeFileSync(join(repo,'big.mjs'),'export default 0\n'+'// padding\n'.repeat(10000))
  writeFileSync(join(repo,'keep.txt'),'keep\n')
  writeFileSync(join(repo,'doomed.txt'),'doomed\n')
  git(repo,'add','.');git(repo,'commit','-qm','base')
  return repo
}
const calls=()=>existsSync(join(ctl,'calls.jsonl'))?readFileSync(join(ctl,'calls.jsonl'),'utf8').trim().split('\n').filter(Boolean).map(x=>JSON.parse(x)):[]
async function scenario(name,{tasks,script,access,members=people}){
  const repo=repository(name)
  rmSync(ctl,{recursive:true,force:true});mkdirSync(ctl)
  writeFileSync(join(ctl,'script.json'),JSON.stringify(script))
  const store=new Map(),storage={get:k=>structuredClone(store.get(k)),set:(k,v)=>store.set(k,structuredClone(v))}
  const plan=planner(storage,{root:join(base,name,'out')})
  const room=name,control=(action,params={})=>plan.control({room,action,version:plan.get(room)?.version??0,repo,test:'node',...params},members,undefined,access)
  try{
    await control('plan-draft',{json:JSON.stringify({goal:name,tasks})})
    await control('plan-approve',{hash:plan.get(room).hash})
    for(const end=Date.now()+120000;plan.busy(room)&&Date.now()<end;)await delay(50)
    const run=plan.get(room)
    const all=calls()
    // Whatever the outcome, no edit or inputs copy may be left behind, and the source repository stays untouched.
    assert.deepEqual(readdirSync(temp).filter(x=>/^roundtable-(edit|inputs)-/.test(x)),[],name+': temporary directories were not cleaned up')
    assert.equal(git(repo,'status','--porcelain'),'')
    assert.equal(git(repo,'rev-list','--count','HEAD'),'1')
    return {run,all,implement:all.filter(c=>c.op==='implement'),review:all.filter(c=>c.op==='review'),integration:join(run.dir,'integration'),repo}
  }finally{await plan.close()}
}
async function buildScenario(name,{tasks,script,members=people,options,onSave}){
  const repo=repository(name)
  rmSync(ctl,{recursive:true,force:true});mkdirSync(ctl)
  writeFileSync(join(ctl,'script.json'),JSON.stringify(script))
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
  const ask=async(...a)=>{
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
  const all=calls()
  assert.deepEqual(readdirSync(temp).filter(x=>/^roundtable-(edit|inputs)-/.test(x)),[],name+': temporary directories were not cleaned up')
  assert.equal(git(repo,'status','--porcelain'),'')
  assert.equal(git(repo,'rev-list','--count','HEAD'),'1')
  return {run,notes,all,implement:all.filter(c=>c.op==='implement'),review:all.filter(c=>c.op==='review'),integration:join(run.dir,'integration'),repo}
}
const commits=r=>Number(git(r.integration,'rev-list','--count','integration'))
const patch=r=>readFileSync(r.run.patch,'utf8')
try{
  // 1. A 200 KB file is edited in place. The full-file protocol would have refused it at 100000 characters.
  let r=await scenario('big',{tasks:[task('T1',['big.mjs'])],script:{T1:[{write:{'big.mjs':{fill:'// line\n',size:200000}}}]},access:{root:'unused',mode:'full'}})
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
  assert.equal(commits(r),3)
  console.log('PASS 200 KB task file edited in place, workspace write, read-only review')

  // 2. An out-of-scope change voids the whole attempt. The retry starts from the head again and carries the path as feedback.
  r=await scenario('retry',{tasks:[task('T1',['feature.mjs'])],script:{T1:[{write:{'feature.mjs':good,'other.txt':'x'}},{write:{'feature.mjs':good}}]}})
  assert.equal(r.run.status,'done',r.run.error)
  assert.equal(r.run.tasks[0].attempt,2);assert.equal(r.implement.length,2)
  assert.match(r.implement[1].feedback,/越界.*other\.txt/s)
  assert.notEqual(r.implement[0].cwd,r.implement[1].cwd)
  assert.ok(patch(r).includes('feature.mjs')&&!patch(r).includes('other.txt'))
  console.log('PASS out-of-scope edit rejected, clean retry accepted')

  // 3. Two out-of-scope attempts block the task and leave the integration branch alone.
  r=await scenario('scope',{tasks:[task('T1',['feature.mjs'])],script:{T1:[{write:{'feature.mjs':good,'other.txt':'x'}}]}})
  assert.equal(r.run.status,'blocked');assert.match(r.run.error,/越界/);assert.match(r.run.error,/other\.txt/)
  assert.equal(r.implement.length,2);assert.equal(commits(r),1);assert.ok(!r.run.patch)
  assert.equal(git(r.integration,'status','--porcelain'),'')

  // 4. No change at all is reported twice, then blocks.
  r=await scenario('nochange',{tasks:[task('T1',['feature.mjs'])],script:{T1:[{reply:{done:true,summary:'nothing'}}]}})
  assert.equal(r.run.status,'blocked');assert.match(r.run.error,/未检测到改动/)
  assert.equal(r.implement.length,2);assert.equal(commits(r),1)
  console.log('PASS two out-of-scope or empty attempts block without a commit')

  // 5. New files, including inside a new directory, are committed.
  r=await scenario('create',{tasks:[task('T1',['src/lib/new.mjs','keep.txt'])],script:{T1:[{write:{'src/lib/new.mjs':good,'keep.txt':'kept\n'}}]}})
  assert.equal(r.run.status,'done',r.run.error)
  assert.match(patch(r),/new file mode[^\n]*\n[^\n]*\n--- \/dev\/null\n\+\+\+ b\/src\/lib\/new\.mjs/)
  assert.ok(patch(r).includes('+kept'))
  console.log('PASS new file in a new directory committed')

  // 6. A deletion must be declared in the reply. Undeclared first, declared on the retry.
  const gone={remove:['doomed.txt'],write:{'feature.mjs':good}}
  r=await scenario('delete',{tasks:[task('T1',['doomed.txt','feature.mjs'])],script:{T1:[gone,{...gone,deleted:['doomed.txt']}]}})
  assert.equal(r.run.status,'done',r.run.error);assert.equal(r.run.tasks[0].attempt,2)
  assert.match(r.implement[1].feedback,/未声明的删除.*doomed\.txt/s)
  assert.match(patch(r),/deleted file mode[^\n]*\n[^\n]*\n--- a\/doomed\.txt/)
  r=await scenario('undeclared',{tasks:[task('T1',['doomed.txt','feature.mjs'])],script:{T1:[gone]}})
  assert.equal(r.run.status,'blocked');assert.match(r.run.error,/未声明的删除/);assert.equal(commits(r),1)
  console.log('PASS deletion needs a declaration')

  // 7. A symlink is refused, and a reply that mixes directory edits with files is refused. The old protocol still works when nothing changed on disk.
  if(process.platform!=='win32'){
    r=await scenario('symlink',{tasks:[task('T1',['feature.mjs','link.txt'])],script:{T1:[{write:{'feature.mjs':good},symlink:{'link.txt':'keep.txt'}}]}})
    assert.equal(r.run.status,'blocked');assert.match(r.run.error,/符号链接/);assert.equal(commits(r),1)
  }
  r=await scenario('both',{tasks:[task('T1',['feature.mjs'])],script:{T1:[{write:{'feature.mjs':good},reply:{files:[{path:'feature.mjs',content:good}]}}]}})
  assert.equal(r.run.status,'blocked');assert.match(r.run.error,/同时/)
  r=await scenario('legacy',{tasks:[task('T1',['feature.mjs'])],script:{T1:[{reply:{files:[{path:'feature.mjs',content:good}]}}]}})
  assert.equal(r.run.status,'done',r.run.error);assert.equal(r.implement.length,1);assert.ok(patch(r).includes('feature.mjs'))
  console.log('PASS symlink, mixed reply and old-protocol fallback')

  // 7b. The edit directory holds task.inputs and task.files only. Unchanged inputs pass; changing one, or adding any other file or directory, voids the attempt.
  r=await scenario('inputs',{tasks:[task('T1',['feature.mjs'],'codex',['keep.txt'])],script:{T1:[{write:{'feature.mjs':good}}]}})
  assert.equal(r.run.status,'done',r.run.error)
  assert.deepEqual(r.implement[0].listing,['keep.txt'],'only the declared input exists before editing')
  assert.equal(r.implement[0].sources['keep.txt'],'keep\n')
  r=await scenario('input-edit',{tasks:[task('T1',['feature.mjs'],'codex',['keep.txt'])],script:{T1:[{write:{'feature.mjs':good,'keep.txt':'changed\n'}}]}})
  assert.equal(r.run.status,'blocked');assert.match(r.run.error,/越界.*keep\.txt/s);assert.equal(r.implement.length,2);assert.equal(commits(r),1)
  r=await scenario('input-gone',{tasks:[task('T1',['feature.mjs'],'codex',['keep.txt'])],script:{T1:[{write:{'feature.mjs':good},remove:['keep.txt'],deleted:['keep.txt']}]}})
  assert.equal(r.run.status,'blocked');assert.match(r.run.error,/越界.*keep\.txt/s)
  r=await scenario('stray-dir',{tasks:[task('T1',['feature.mjs'])],script:{T1:[{write:{'feature.mjs':good,'extra/deep/x.txt':'x'}},{write:{'feature.mjs':good}}]}})
  assert.equal(r.run.status,'done',r.run.error);assert.equal(r.implement.length,2);assert.match(r.implement[1].feedback,/越界.*extra\//s)
  assert.ok(!patch(r).includes('extra'))
  console.log('PASS edit directory holds only inputs and files, edits to inputs or strays are out of scope')

  // 8. The edits made before a negotiation round are kept when the member later answers done.
  r=await scenario('talk',{tasks:[task('T1',['feature.mjs'])],script:{T1:[{write:{'feature.mjs':good},reply:{ask:{to:'claude',question:'which interface?'}}},{reply:{done:true,summary:'ok',deleted:[]}}]}})
  assert.equal(r.run.status,'done',r.run.error)
  assert.equal(r.implement.length,2);assert.equal(r.implement[0].cwd,r.implement[1].cwd,'one edit directory for the whole exchange')
  assert.equal(r.all.filter(c=>c.op==='consult').length,1)
  assert.ok(patch(r).includes('feature.mjs'))
  console.log('PASS edits survive a negotiation round')

  // 9. A claude worker gets the same treatment, and codex reviews read-only.
  r=await scenario('claude',{tasks:[task('T1',['feature.mjs'],'claude')],script:{T1:[{write:{'feature.mjs':good}}]}})
  assert.equal(r.run.status,'done',r.run.error)
  assert.equal(r.implement[0].who,'claude');assert.equal(r.implement[0].mode,'acceptEdits');assert.equal(r.implement[0].git,false)
  assert.ok(basename(r.implement[0].cwd).startsWith('roundtable-edit-')&&r.implement[0].editPrompt)
  assert.equal(r.review[0].who,'codex');assert.equal(r.review[0].mode,'read-only')
  assert.equal(r.review[0].argv[r.review[0].argv.indexOf('--sandbox')+1],'read-only')
  assert.ok(!r.review[0].argv.includes('workspace-write')&&!r.review[0].argv.includes('danger-full-access'))
  console.log('PASS claude worker edits in place, codex review is read-only')

  // 10. In a disposable review copy, agy gets proceed-in-sandbox with plan mode (no accept-edits); in a room read-only discussion, agy stays strict.
  const agyMembers=['codex','agy'].map(who=>({who,role:who==='codex'?'engineer':'reviewer',model:'',runtime:who}))
  r=await scenario('agy-review',{tasks:[task('T1',['feature.mjs'],'codex')],script:{T1:[{write:{'feature.mjs':good}}]},access:{root:'unused',mode:'full'},members:agyMembers})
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
  assert.ok(agyFlags(discuss.argv).some(a=>a.includes('strict')))
  assert.ok(!agyFlags(discuss.argv).some(a=>a.includes('proceed-in-sandbox')||a.includes('accept-edits')))
  assert.deepEqual(JSON.parse(discuss.argv[discuss.argv.indexOf('--settings')+1]),{toolPermission:'strict',allowNonWorkspaceAccess:false})
  console.log('PASS agy scratch review uses proceed-in-sandbox in plan mode, room read-only discussion stays strict')

  // 11. Transient rate-limit / network errors back off and retry up to twice, preserving in-place native edits; 3 consecutive 429s block; abort ends waiting within 1s.
  r=await buildScenario('retry-429-ok',{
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

  r=await buildScenario('retry-429-block',{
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
  assert.equal(commits(r),1)
  assert.ok(!r.run.patch)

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

  r=await buildScenario('retry-net-ok',{
    tasks:[task('T1',['feature.mjs'])],
    script:{T1:[{fail:'socket hang up'},{write:{'feature.mjs':good}}]},
    options:{retryDelays:[10,20]}
  })
  assert.equal(r.run.status,'done',r.run.error)
  assert.equal(r.implement.length,2)

  const timeoutStart=Date.now()
  r=await buildScenario('no-retry-timeout',{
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
  console.log('PASS transient 429/network backoff retry preserves edits, 3x 429 blocks, signal aborts wait < 1s')

  // 12. Protocol format errors are corrected once in place without consuming an attempt or transient retry; two consecutive format errors fail the attempt as before.
  r=await scenario('protocol-recover',{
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

  r=await buildScenario('protocol-not-attempt',{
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

  r=await buildScenario('protocol-with-429',{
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

  r=await scenario('protocol-twice',{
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
  assert.equal(commits(r),1)
  assert.ok(!r.run.patch)
  console.log('PASS protocol format error corrected once in place, two consecutive format errors fail the attempt')

  // 13. Native source and retry budgets depend on the worker runtime. Non-native checks stay unchanged.
  const inputs12=Array.from({length:12},(_,i)=>'doc-'+String(i+1).padStart(2,'0')+'.md')
  const makeDoc=tag=>('# '+tag+'\n')+('Line of '+tag+': '+'x'.repeat(70)+'\n').repeat(100)
  const docFiles=Object.fromEntries(inputs12.map(k=>[k,makeDoc(k)]))
  async function budgetScenario(name,{seed={},tasks,script={},members=people,legacyReplies}){
    const repo=repository(name)
    for(const [k,v] of Object.entries(seed))writeFileSync(join(repo,k),v)
    if(Object.keys(seed).length){git(repo,'add','.');git(repo,'commit','--amend','-qm','base')}
    rmSync(ctl,{recursive:true,force:true});mkdirSync(ctl)
    writeFileSync(join(ctl,'script.json'),JSON.stringify(script))
    const source=await snapshot(repo)
    const spec={...source,command:commandFor('node'),people:members,plan:normalize({goal:name,tasks},members)}
    const dir=join(base,name,'out','runs','run-1')
    mkdirSync(dir,{recursive:true,mode:0o700})
    const run={room:name,version:1,status:'running',spec,hash:digest(spec),dir,approvedAt:new Date().toISOString(),calls:0,messages:[],proposals:[],tasks:structuredClone(spec.plan.tasks).map(t=>({...t,state:'pending'}))}
    const dispatched=[]
    const controller=new AbortController()
    let legacyIdx=0
    const ask=async(...a)=>{
      const [member,,payload]=a
      const bytes=Buffer.byteLength(JSON.stringify(payload))
      dispatched.push({who:member.who,runtime:member.runtime,op:payload.op,bytes,data:structuredClone(payload)})
      if(legacyReplies&&!['codex','claude','agy'].includes(member.runtime)&&bytes<105000){
        return legacyReplies[Math.min(legacyIdx++,legacyReplies.length-1)]
      }
      const res=await dispatch(...a)
      if(res?.__fail)throw Error(res.__fail)
      return res
    }
    try{
      await build(run,()=>{},controller.signal,ask)
    }catch(e){
      run.status='blocked';run.error=(e?.message??String(e)).slice(-1500)
    }
    const all=calls()
    assert.deepEqual(readdirSync(temp).filter(x=>/^roundtable-(edit|inputs)-/.test(x)),[],name+': temporary directories were not cleaned up')
    assert.equal(git(repo,'status','--porcelain'),'')
    assert.equal(git(repo,'rev-list','--count','HEAD'),'1')
    return {run,dispatched,dispatchedImplement:dispatched.filter(c=>c.op==='implement'),all,implement:all.filter(c=>c.op==='implement'),review:all.filter(c=>c.op==='review'),integration:join(run.dir,'integration'),repo}
  }

  r=await budgetScenario('budget-native-12-inputs',{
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

  const editableFiles=['f1.mjs','f2.mjs','f3.mjs','f4.mjs']
  const makeEditable=tag=>'// '+tag+'\nexport const text = "'+'y'.repeat(18000)+'"\n'
  const editableSeed=Object.fromEntries(editableFiles.map(k=>[k,makeEditable(k)]))
  r=await budgetScenario('budget-files-before-inputs',{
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

  for(const nonNative of [{who:'oauth-eng',role:'engineer',model:'gpt-5',runtime:'oauth'},{who:'local-eng',role:'engineer',model:'qwen',runtime:'local'}]){
    r=await budgetScenario('budget-non-native-'+nonNative.runtime,{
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
  }

  const failingTest="import test from 'node:test'\nimport assert from 'node:assert/strict'\ntest('fail',()=>{assert.fail('boom')})\n"
  const passingTest="import test from 'node:test'\ntest('ok',()=>{})\n"
  const largeUtf8=Array.from({length:600},(_,i)=>'文档段落-'+String(i).padStart(4,'0')+'：圆桌第五轮收尾验证内容，确保多字节字符边界安全。\n').join('')
  const retryScenario=(name,worker)=>budgetScenario(name,{
    seed:docFiles,
    members:[worker,people[1]],
    tasks:[task('T1',['check.test.mjs','summary.md'],worker.who,inputs12)],
    script:{T1:[
      {write:{'check.test.mjs':failingTest,'summary.md':largeUtf8}},
      {write:{'check.test.mjs':passingTest,'summary.md':good}}
    ]}
  })
  r=await retryScenario('budget-native-priordiff',people[0])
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
  r=await retryScenario('budget-agy-priordiff',{...people[0],who:'agy-eng',runtime:'agy'})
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

  r=await budgetScenario('budget-non-native-priordiff',{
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
  console.log('PASS codex and agy source/retry budgets (60000/20000 and 0/8000 bytes), non-native unchanged')
}finally{
  for(const [k,v] of Object.entries(saved))v===undefined?delete process.env[k]:process.env[k]=v
  rmSync(base,{recursive:true,force:true})
}
