import {planner} from './src/plans.mjs'
import {normalize} from './src/build.mjs'
import {act} from './src/core.mjs'
import {USER} from './src/identity.mjs'
import {mkdtempSync,writeFileSync,readFileSync,rmSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {resolveCommand,searchPath} from './src/platform.mjs'
import {setTimeout as delay} from 'node:timers/promises'
import assert from 'node:assert/strict'
const dir=mkdtempSync(join(tmpdir(),'rt-plan-'))
const exec=promisify(execFile)
async function git(...args){
 const [exe,argv]=resolveCommand('git',['-c','user.name=Test','-c','user.email=test@localhost',...args],searchPath())
 return (await exec(exe,argv,{cwd:dir,windowsHide:true})).stdout.trim()
}
const people=['codex','claude'].map(who=>({who,role:'reviewer',model:'',runtime:who}))
const store=new Map(),storage={get:k=>structuredClone(store.get(k)),set:(k,v)=>store.set(k,structuredClone(v))}
const raw={goal:'sum',tasks:['a','b','sum'].map(id=>({id,title:id,owner:id==='b'?'claude':'',files:[id+'.mjs'],inputs:id==='sum'?['a.mjs','b.mjs']:[],deps:id==='sum'?['a','b']:[],acceptance:'exact exported value'}))}
const clone=()=>structuredClone(raw)
const x=clone();x.tasks[0].deps=['sum'];assert.throws(()=>normalize(x,people),/循环/)
const y=clone();y.tasks[0].files=['../escape'];assert.throws(()=>normalize(y,people),/相对/)
const z=clone();z.tasks[0].files=['b.mjs'];assert.throws(()=>normalize(z,people),/重叠/)
let mode='ok',parallel=false,planReply=raw
const started=new Set(),bothStarted=Promise.withResolvers()
async function ask(p,hint,{op,task,sources,feedback},signal){
 if(op==='plan')return planReply
 assert.ok(['implement','review'].includes(op),op)
 if(op==='review'){
   assert.notEqual(task.id==='b'?'claude':'codex',p.who)
   return {approved:task.id!=='b'||!!reviewed++,reason:'check b'}
 }
 if(mode==='slow')await delay(4000,null,{signal})
 if(mode==='escape')return {files:[{path:'../escape',content:' bad '}]}
 if((task.id==='a'||task.id==='b')&&!started.has(task.id)){
   started.add(task.id)
   if(started.size===2)bothStarted.resolve(true)
   else{
     const timer=setTimeout(()=>bothStarted.resolve(false),10000)
     try{parallel=await bothStarted.promise}finally{clearTimeout(timer)}
   }
 }
 if(task.id==='sum')assert.ok(sources['a.mjs']&&sources['b.mjs'])
 const content=task.id==='sum'?"import a from './a.mjs';import b from './b.mjs';export default a+b":'export default '+(task.id==='a'?(feedback?1:0):2)
 return {files:[{path:task.files[0],content}]}
}
let reviewed=0
const plan=planner(storage,{ask,root:join(dir,'out')})
const room='demo',control=(action,params={})=>plan.control({room,action,version:plan.get(room)?.version??0,repo:dir,test:'node',...params},people)
async function wait(){
 for(const end=Date.now()+120000;plan.busy(room)&&Date.now()<end;)await delay(50)
 return plan.get(room)
}
try{
 await git('init','-q')
 writeFileSync(join(dir,'.gitignore'),'out/\n')
 writeFileSync(join(dir,'check.test.mjs'),`import {existsSync} from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
test('values',async()=>{for(const [file,n] of [['a',1],['b',2],['sum',3]])if(existsSync(file+'.mjs'))assert.equal((await import('./'+file+'.mjs')).default,n)})`)
 await git('add','.');await git('commit','-qm','base')
 const base=await git('rev-parse','HEAD')
 await control('plan-generate',{goal:'sum'})
 let d=await wait()
 assert.equal(d.status,'draft',d.error)
 await assert.rejects(control('plan-approve',{hash:'fake'}),/审批/)
 await assert.rejects(control('plan-approve',{version:0,hash:d.hash}),/版本/)
 writeFileSync(join(dir,'dirty'),'test')
 await assert.rejects(control('plan-approve',{hash:d.hash}),/未提交/)
 rmSync(join(dir,'dirty'))
 await control('plan-approve',{hash:d.hash})
 let run=await wait()
 assert.equal(run.status,'done',run.error)
 assert.equal(parallel,true,'a and b must both start before either implementation returns')
 assert.equal(run.sched.status,'done')
 assert.equal(run.tasks[1].worker,'claude')
 assert.deepEqual(run.tasks.map(t=>t.attempt),[2,2,1])
 assert.equal(await git('rev-parse','HEAD'),base)
 assert.equal(await git('status','--porcelain'),'')
 await git('apply','--check',run.patch)
 assert.ok(existsSync(run.log)&&readFileSync(run.patch,'utf8').includes('a+b'))
 for(mode of ['escape','slow']){
   d=await control('plan-draft',{json:JSON.stringify({...raw,coordinator:'codex'})})
   await control('plan-approve',{hash:d.hash})
   if(mode==='slow'){await delay(200);await control('plan-stop')}
   run=await wait()
   assert.equal(run.status,mode==='slow'?'cancelled':'blocked')
   if(mode==='escape')assert.match(run.error,/越界/)
   assert.ok(!run.patch)
 }
 const offlineDraft={...clone(),tasks:[{id:'a',title:'a',owner:'offline-peer',files:['a.mjs'],inputs:[],deps:[],acceptance:'ok'}]}
 planReply=offlineDraft
 await control('plan-generate',{goal:'offline'})
 run=await wait()
 assert.equal(run.status,'blocked')
 assert.match(run.error,/执行者必须在线/)
 assert.deepEqual(JSON.parse(run.raw),offlineDraft)
 assert.equal(run.spec,undefined)
 const overlapDraft=clone();overlapDraft.tasks[0].files=['b.mjs'];overlapDraft.tasks[2].deps=['a','b']
 planReply=overlapDraft
 await control('plan-generate',{goal:'overlap'})
 run=await wait()
 assert.equal(run.status,'blocked')
 assert.match(run.error,/missing-input.*a\.mjs/)
 assert.ok(run.repairs[0].errors.some(e=>e.code==='overlap'))
 assert.deepEqual(JSON.parse(run.raw),overlapDraft)
 assert.equal(run.spec,undefined)
 const missingInputDraft={...clone(),tasks:[{id:'T-F',title:'f',owner:'codex',files:['new-out.mjs'],inputs:['check.test.mjs','package.json'],deps:[],acceptance:'ok'}]}
 const prevVersion=plan.get(room).version
 await assert.rejects(control('plan-draft',{json:JSON.stringify(missingInputDraft)}),err=>{
   assert.match(err.message,/T-F/)
   assert.match(err.message,/package\.json/)
   assert.doesNotMatch(err.message,/check\.test\.mjs/)
   return true
 })
 assert.equal(plan.get(room).version,prevVersion)
 assert.equal(storage.get('plan/'+room+'/'+(prevVersion+1)),undefined)
 await assert.rejects(plan.control({room:'fresh',action:'plan-draft',version:0,repo:dir,test:'node',json:JSON.stringify(missingInputDraft)},people),/T-F.*package\.json/)
 assert.equal(plan.get('fresh'),undefined)
 planReply=missingInputDraft
 await control('plan-generate',{goal:'missing-input'})
 run=await wait()
 assert.equal(run.status,'blocked')
 assert.match(run.error,/T-F/)
 assert.match(run.error,/package\.json/)
 assert.deepEqual(JSON.parse(run.raw),missingInputDraft)
 assert.equal(run.spec,undefined)
 const validInputDraft={...clone(),tasks:[
   {id:'T-1',title:'one',owner:'codex',files:['brand-new.mjs'],inputs:['check.test.mjs'],deps:[],acceptance:'ok'},
   {id:'T-2',title:'two',owner:'claude',files:['nested/new-two.mjs'],inputs:['check.test.mjs','brand-new.mjs'],deps:['T-1'],acceptance:'ok'}
 ]}
 d=await control('plan-draft',{json:JSON.stringify(validInputDraft)})
 assert.equal(d.status,'draft',d.error)
 assert.equal(d.version,run.version+1)
 assert.equal(d.spec.plan.tasks.length,2)
 planReply=validInputDraft
 await control('plan-generate',{goal:'valid-input'})
 d=await wait()
 assert.equal(d.status,'draft',d.error)
 assert.equal(d.spec.plan.tasks.length,2)
 const boardDir=join(dir,'board')
 let board=act({room:'r1',who:USER,op:'task',body:'任务一'},boardDir)
 const id1=board.tasks[0].id
 assert.throws(()=>act({room:'r1',who:USER,op:'reclaim',id:id1},boardDir),/状态或身份不允许此操作，请刷新/)
 board=act({room:'r1',who:'codex',op:'claim',id:id1},boardDir)
 assert.throws(()=>act({room:'r1',who:'claude',op:'reclaim',id:id1},boardDir),/状态或身份不允许此操作，请刷新/)
 assert.throws(()=>act({room:'r1',who:'codex',op:'close',id:id1},boardDir),/状态或身份不允许此操作，请刷新/)
 board=act({room:'r1',who:USER,op:'reclaim',id:id1},boardDir)
 assert.equal(board.tasks.find(t=>t.id===id1).state,'open')
 assert.equal(board.tasks.find(t=>t.id===id1).owner,null)
 assert.equal(board.events.at(-1).op,'release')
 assert.equal(board.events.at(-1).body,'用户收回任务')
 board=act({room:'r1',who:'codex',op:'claim',id:id1},boardDir)
 board=act({room:'r1',who:'codex',op:'submit',body:'提交一',id:id1},boardDir)
 assert.throws(()=>act({room:'r1',who:'claude',op:'reclaim',id:id1},boardDir),/状态或身份不允许此操作，请刷新/)
 board=act({room:'r1',who:USER,op:'reclaim',id:id1},boardDir)
 assert.equal(board.tasks.find(t=>t.id===id1).state,'open')
 assert.equal(board.tasks.find(t=>t.id===id1).owner,null)
 assert.equal(board.events.at(-1).op,'release')
 assert.equal(board.events.at(-1).body,'用户收回任务')
 board=act({room:'r1',who:'codex',op:'claim',id:id1},boardDir)
 board=act({room:'r1',who:'codex',op:'submit',body:'完成',id:id1},boardDir)
 board=act({room:'r1',who:'claude',op:'approve',id:id1},boardDir)
 assert.equal(board.tasks.find(t=>t.id===id1).state,'done')
 assert.throws(()=>act({room:'r1',who:USER,op:'close',id:id1},boardDir),/状态或身份不允许此操作，请刷新/)
 board=act({room:'r1',who:USER,op:'task',body:'任务二'},boardDir)
 const id2=board.tasks.find(t=>t.title==='任务二').id
 board=act({room:'r1',who:USER,op:'close',id:id2},boardDir)
 assert.equal(board.tasks.find(t=>t.id===id2).state,'done')
 assert.equal(board.events.at(-1).op,'close')
 assert.throws(()=>act({room:'r1',who:USER,op:'close',id:id2},boardDir),/状态或身份不允许此操作，请刷新/)
 console.log('PASS frozen approval, DAG, concurrency, retries, review, integration, patch, scope, cancellation, reclaim, close, blocked raw plan')
}finally{await plan.close();rmSync(dir,{recursive:true,force:true})}
