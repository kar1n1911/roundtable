import {planner} from './src/plans.mjs'
import {digest} from './src/build.mjs'
import {mkdtempSync,writeFileSync,readFileSync,rmSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {execFileSync} from 'node:child_process'
import {setTimeout as delay} from 'node:timers/promises'
import assert from 'node:assert/strict'
const dir=mkdtempSync(join(tmpdir(),'rt-collab-'))
const git=(...args)=>execFileSync('git',['-c','user.name=Test','-c','user.email=test@localhost',...args],{cwd:dir,encoding:'utf8'}).trim()
const people=['codex','claude'].map(who=>({who,role:'developer',model:'',runtime:who}))
const store=new Map(),storage={get:k=>structuredClone(store.get(k)),set:(k,v)=>store.set(k,structuredClone(v))}
const task=(id,owner='codex',deps=[])=>({id,title:id,owner,deps,files:[id+'.mjs'],acceptance:'export 1'})
const raw={goal:'modules',tasks:[{...task('A'),files:['A.mjs','helper.mjs']},task('B','claude'),task('C','claude',['B']),task('D','codex',['A'])]}
let mode='ok',step=0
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
 git('init','-q')
 writeFileSync(join(dir,'.gitignore'),'out/\n')
 writeFileSync(join(dir,'check.test.mjs'),`import {existsSync} from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
test('values',async()=>{for(const file of ['A','B','C','D','helper','X'])if(existsSync(file+'.mjs'))assert.equal((await import('./'+file+'.mjs')).default,1)})`)
 git('add','.');git('commit','-qm','base')
 for(mode of ['ok','revise','cycle','limit','scope']){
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
     git('apply','--check',r.patch)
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
 }
 assert.equal(git('status','--porcelain'),'')
 console.log('PASS peer replies, wait/resume, split, frozen scope, proposal, independent progress, cycles, consultation cap')
}finally{await plan.close();rmSync(dir,{recursive:true,force:true})}
