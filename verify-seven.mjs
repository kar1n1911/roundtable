import {manager} from './src/team.mjs'
import {presets} from './src/templates.mjs'
import {roles} from './src/profiles.mjs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {mkdtempSync,writeFileSync,rmSync,readFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {setTimeout as delay} from 'node:timers/promises'
import assert from 'node:assert/strict'
const dir=mkdtempSync(join(tmpdir(),'rt-seven-')),repo=join(dir,'repo')
const git=(...args)=>execFileSync('git',['-c','user.name=Test','-c','user.email=test@localhost',...args],{cwd:repo,encoding:'utf8'}).trim()
const teams=presets.filter(t=>t.members.length===7)
assert.equal(teams.length,7)
for(const [i,t] of teams.entries()){
 const file=['hybrid','cloud','openai','chatgpt','codex','claude','gemini'][i]
 assert.deepEqual(t,JSON.parse(readFileSync('templates/seven-'+file+'.json')))
 assert.equal(new Set(t.members.map(p=>p.role)).size,7)
 assert.ok(t.members.every(p=>p.effort==='auto'))
}
const db=new Map(),storage={get:k=>structuredClone(db.get(k)),set:(k,v)=>db.set(k,structuredClone(v))}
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
 execFileSync('git',['init','-q',repo])
 writeFileSync(join(repo,'value.test.mjs'),"import assert from 'node:assert/strict';import {existsSync} from 'node:fs';for(const f of ['engineer.mjs','auditor.mjs'])if(existsSync(f))assert.equal((await import('./'+f)).default,1)")
 git('add','.');git('commit','-qm','base')
 await send('team-import',{json:JSON.stringify(teams[0]),teamMode:'only'})
 await send('research',{body:'test'})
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
 git('apply','--check',done.patch)
 console.log('PASS 7 teams, 22 calls, blind dispute, local synthesis, architect plan, cross-company reviews and patch')
}finally{await m.drain();rmSync(dir,{recursive:true,force:true})}
