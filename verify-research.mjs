import {manager} from './src/team.mjs'
import {act,publishResearch,reports} from './src/core.mjs'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setImmediate as flush} from 'node:timers/promises'
import assert from 'node:assert/strict'
const dir=mkdtempSync(join(tmpdir(),'rt-research-'))
const store=new Map(),calls=[]
const storage={get:k=>structuredClone(store.get(k)),set:(k,v)=>store.set(k,structuredClone(v))}
const read=(room,after=0,input={})=>act({who:'Cole',...input,room,after},dir)
function create(){
 return manager({storage},read,()=>{throw Error('unexpected ordinary action')},async p=>p.model,{
  publish:(...args)=>{publishResearch(...args,dir);publishResearch(...args,dir)},
  invoke:(p,system,input,signal)=>new Promise((resolve,reject)=>calls.push({p,system,input:JSON.parse(input),signal,resolve,reject}))
 })
}
let m=create()
const ask=(action='',member='',body='',room='demo')=>m.request({room,op:'read',action,member,body})
const start=()=>ask('research','','same problem')
try{
 for(const who of ['chatgpt','codex','claude']){
   await ask('start',who)
   storage.set('memory/demo/'+who,[{text:'PRIVATE NOTE'}])
 }
 await start();await flush()
 assert.equal(calls.length,3)
 for(const x of calls)assert.deepEqual(x.input,{question:'same problem'})
 const [a,b,c]=calls.splice(0)
 a.resolve('SEALED '+a.p.who);b.reject(Error('SECRET ERROR'));await flush()
 const partial=await ask()
 assert.ok(!JSON.stringify(partial).includes('SEALED'))
 assert.ok(!JSON.stringify(partial).includes('SECRET ERROR'))
 assert.ok(partial.study.status.find(s=>s.who===b.p.who).reason)
 assert.equal(partial.study.status.find(s=>s.who===b.p.who).state,'需重试')
 assert.equal(read('demo').events.length,0)
 assert.equal(reports('demo',dir).length,0)
 await assert.rejects(start())
 await assert.rejects(ask('pause',a.p.who))
 await m.drain()
 m=create();await m.tick()
 c.resolve('stale');await flush()
 assert.equal(calls.length,0)
 for(const x of [b,c])await ask('retry-research',x.p.who)
 for(const x of calls.splice(0))x.resolve('SEALED '+x.p.who)
 await flush()
 assert.equal(calls.length,3)
 assert.equal(read('demo').events.length,4)
 assert.equal(reports('demo',dir)[0].documents.length,3)
 assert.equal(reports('other',dir).length,0)
 for(const [i,x] of calls.splice(0).entries()){
   const docs=Object.values(x.input.answer)
   assert.equal(docs.length,2)
   assert.ok(!docs.includes('SEALED '+x.p.who))
   x.resolve(i?'review [OK]':'review [DISPUTE]')
 }
 await flush()
 assert.equal(calls.length,3)
 for(const x of calls.splice(0)){
   assert.equal(Object.keys(x.input.review).length,3)
   x.resolve('verification')
 }
 await flush()
 assert.equal(calls.length,1)
 const editor=calls[0].p.who
 calls.shift().resolve('final')
 await flush()
 assert.equal((await ask()).study.phase,'done')
 assert.deepEqual(reports('demo',dir).map(d=>d.phase),['answer','review','verify','summary'])
 await start();await flush()
 for(const x of calls.splice(0))x.resolve('second')
 await flush()
 for(const x of calls.splice(0))x.resolve('[OK]')
 await flush()
 assert.equal(calls.length,1)
 assert.notEqual(calls[0].p.who,editor)
 calls.shift().resolve('second summary')
 await flush()
 assert.equal(reports('demo',dir).length,7)
 await start();await flush()
 calls.shift().resolve('DO NOT PUBLISH')
 await flush()
 await ask('cancel-research')
 for(const x of calls){assert.ok(x.signal.aborted);x.resolve('late')}
 await flush()
 assert.equal((await ask()).study.phase,'cancelled')
 assert.ok(!JSON.stringify(storage.get('research/v1/demo')).includes('DO NOT PUBLISH'))
 assert.equal(reports('demo',dir).length,7)
 calls.length=0
 const materials=[{name:'study.csv',text:'PRIVATE DATA'+ '证据'.repeat(7800)+'final'}]
 const run=participants=>m.request({room:'demo',op:'read',action:'research',body:'audit',participants,materials,budget:32})
 await assert.rejects(run(['chatgpt','unknown']),/重选/)
 await assert.rejects(run(['claude','claude']),/不同成员/)
 const result=await run(['claude','codex']);await flush()
 assert.deepEqual(result.study.materialNames,['study.csv'])
 assert.ok(!JSON.stringify(result).includes('PRIVATE DATA'))
 assert.deepEqual(calls.map(c=>c.p.who).sort(),['claude','codex'])
 for(const phase of ['answer','review','summary']){
   assert.equal(calls.length,phase==='summary'?1:2)
   for(const c of calls.splice(0)){
     const text=c.input.materials['study.csv']
     assert.ok(text.startsWith('PRIVATE DATA')&&text.includes('节选')&&text.endsWith('final'))
     assert.ok(Buffer.byteLength(JSON.stringify(c.input))<=32768)
     c.resolve('ok [OK]')
   }
   await flush()
 }
 assert.equal((await ask()).study.phase,'done')
 assert.ok(!storage.get('research/v1/demo').materials)
 console.log('PASS selected seats, bounded material excerpts, cleanup')
 console.log('PASS isolated inputs, sealed submissions, restart, retry, atomic reveal, anonymous peer reviews, dispute, consensus, rotation, cancellation')
}finally{await m.drain();rmSync(dir,{recursive:true,force:true})}
