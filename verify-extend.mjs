import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdtempSync,realpathSync,readFileSync,writeFileSync,mkdirSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {resolveCommand,searchPath} from './src/platform.mjs'
import {planner} from './src/plans.mjs'
import {digest} from './src/build.mjs'

const root=realpathSync(mkdtempSync(join(tmpdir(),'rt-extend-')))
const repo=join(root,'repo')
const exec=promisify(execFile)
async function git(...args){
 const [exe,argv]=resolveCommand('git',['-c','user.name=Verify','-c','user.email=verify@localhost',...args],searchPath())
 await exec(exe,argv,{cwd:repo,windowsHide:true})
}
const people=['codex','codex','claude'].map((runtime,i)=>({who:'M'+i,runtime,role:i===2?'architect':'engineer'}))
const testFile='verify-shared.mjs'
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
async function scenario(room,file=testFile){
 const records=new Map()
 const storage={get:k=>structuredClone(records.get(k)),set:(k,v)=>records.set(k,structuredClone(v))}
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
try{
 mkdirSync(join(repo,'src'),{recursive:true})
 await git('init','-q','-b','main')
 for(const id of ['alpha','beta','helper'])writeFileSync(join(repo,source(id)),'export const '+id+' = 1\n')
 writeFileSync(join(repo,testFile),"import assert from 'node:assert/strict'\nimport {alpha} from './src/alpha.mjs'\nimport {beta} from './src/beta.mjs'\nassert.ok(alpha && beta)\n")
 writeFileSync(join(repo,'shared.test.mjs'),"import './verify-shared.mjs'\n")
 await git('add','.')
 await git('commit','-qm','base')
 await scenario('auto')
 await scenario('deny-gate','.orca/gates.json')
 await scenario('deny-source',source('helper'))
 await scenario('deny-input')
 await scenario('blocked',source('helper'))
 await scenario('approve',source('helper'))
 await scenario('race')
 await scenario('restart')
 console.log('PASS execution scope extension, architecture decision, conflict, restart')
}finally{rmSync(root,{recursive:true,force:true,maxRetries:5})}
