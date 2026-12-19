// Native members edit plan tasks directly in an exported copy of the task head (src/build.mjs).
// Real dispatch and real git run against fake codex and claude CLIs from tests/fixtures.mjs.
import {planner} from './src/plans.mjs'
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
// One fake for both runtimes. It logs how it was called, then edits its working directory as the scenario script says.
const fake=String.raw`
const fs=require('node:fs'),path=require('node:path')
const ctl=process.env.RT_CTL
const name=path.basename(process.argv[1]).replace(/\.cjs$/,'')
const argv=process.argv.slice(2)
const flag=k=>argv[argv.indexOf(k)+1]
const input=fs.readFileSync(0,'utf8')
const data=JSON.parse(input.trim().split('\n').pop())
const cwd=fs.realpathSync(process.cwd())
const mode=name==='codex'?flag('--sandbox'):flag('--permission-mode')
const everything=argv.join(' ')+input
fs.appendFileSync(path.join(ctl,'calls.jsonl'),JSON.stringify({who:name,op:data.op,task:data.task?.id,cwd,git:fs.existsSync(path.join(cwd,'.git')),mode,
  feedback:data.feedback||'',editPrompt:everything.includes('不要把文件内容放进回复'),size:input.length,sources:data.sources,listing:fs.readdirSync(cwd,{recursive:true}).sort()})+'\n')
const out=o=>process.stdout.write(JSON.stringify(o))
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
out(step.reply||{done:true,summary:'ok',deleted:step.deleted||[]})
`
fakeCli(bin,'codex',fake)
fakeCli(bin,'claude',fake)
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
async function scenario(name,{tasks,script,access}){
  const repo=repository(name)
  rmSync(ctl,{recursive:true,force:true});mkdirSync(ctl)
  writeFileSync(join(ctl,'script.json'),JSON.stringify(script))
  const store=new Map(),storage={get:k=>structuredClone(store.get(k)),set:(k,v)=>store.set(k,structuredClone(v))}
  const plan=planner(storage,{root:join(base,name,'out')})
  const room=name,control=(action,params={})=>plan.control({room,action,version:plan.get(room)?.version??0,repo,test:'node',...params},people,undefined,access)
  try{
    await control('plan-draft',{json:JSON.stringify({goal:name,tasks})})
    await control('plan-approve',{hash:plan.get(room).hash})
    for(let i=0;i<600&&plan.busy(room);i++)await delay(50)
    const run=plan.get(room)
    const all=calls()
    // Whatever the outcome, no edit or inputs copy may be left behind, and the source repository stays untouched.
    assert.deepEqual(readdirSync(temp).filter(x=>/^roundtable-(edit|inputs)-/.test(x)),[],name+': temporary directories were not cleaned up')
    assert.equal(git(repo,'status','--porcelain'),'')
    assert.equal(git(repo,'rev-list','--count','HEAD'),'1')
    return {run,all,implement:all.filter(c=>c.op==='implement'),review:all.filter(c=>c.op==='review'),integration:join(run.dir,'integration'),repo}
  }finally{await plan.close()}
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
  console.log('PASS claude worker edits in place, codex review is read-only')
}finally{
  for(const [k,v] of Object.entries(saved))v===undefined?delete process.env[k]:process.env[k]=v
  rmSync(base,{recursive:true,force:true})
}
