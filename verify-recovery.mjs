import {research,view} from './src/research.mjs'
import {fitHistory} from './src/research-budget.mjs'
import {setImmediate as flush} from 'node:timers/promises'
import assert from 'node:assert/strict'
const store=new Map(),storage={get:k=>structuredClone(store.get(k)),set:(k,v)=>store.set(k,structuredClone(v))}
const seats=['one','two','three'].map(who=>({who,role:'reviewer',runtime:'claude'}))
const requests=[],published=[]
let now=Date.now(),clock=Date.now
Date.now=()=>now
const make=()=>research(storage,fn=>fn(),(r,phase,docs)=>published.push([phase,structuredClone(docs)]),
 (p,system,input,signal)=>new Promise((resolve,reject)=>requests.push({p,input,signal,resolve,reject})))
let job=make()
const get=()=>job.get('test')
const tick=async()=>{await job.advance(await get());await flush()}
const start=async(recover=true)=>{await job.control('test','research','proof',seats,'',{budget:32,recover});await flush()}
const finish=async(q,text)=>{q.resolve(text);await flush()}
try{
 const huge='头😀"'.repeat(5000)+'[DISPUTE]'
 const input={question:'keep',review:{A:huge,B:'short',C:huge}}
 assert.equal(fitHistory(input,2000),2)
 assert.ok(Buffer.byteLength(JSON.stringify(input))<=2000)
 assert.ok(input.review.A.endsWith('[DISPUTE]')&&input.review.C.startsWith('头'))
 assert.equal(input.review.B,'short')
 await start()
 const [a,b,c]=requests.splice(0)
 await finish(a,huge)
 b.reject(Error('HTTP 429 SECRET'))
 await flush()
 assert.equal(view(await get()).status.find(x=>x.who===b.p.who).retryIn,30)
 assert.ok(!JSON.stringify(view(await get())).includes('SECRET'))
 job.close();job=make();await tick()
 assert.equal(requests.length,0)
 now+=5000;await tick()
 assert.equal(requests[0].p.who,c.p.who)
 await finish(c,'stale')
 await finish(requests.shift(),'new')
 now+=25000;await tick()
 assert.equal(requests[0].p.who,b.p.who)
 requests.shift().reject(Error('fetch failed'));await flush()
 now+=9000;await tick()
 requests.shift().reject(Error('fetch failed'));await flush()
 assert.equal(published.length,0)
 assert.equal(view(await get()).status.find(x=>x.who===b.p.who).state,'需重试')
 await assert.rejects(job.control('test','skip-research','',seats,b.p.who,{round:'old'}))
 await job.control('test','skip-research','',seats,b.p.who,{round:(await get()).id});await flush()
 assert.equal(published[0][1][a.p.who],huge)
 assert.equal(published[0][1][c.p.who],'new')
 assert.equal(requests.length,2)
 for(const q of requests.splice(0)){
   assert.ok(Buffer.byteLength(q.input)<=32768)
   await finish(q,'[OK]')
 }
 assert.equal(requests.length,1)
 await finish(requests.shift(),'summary')
 const result=view(await get())
 assert.equal(result.phase,'done')
 assert.equal(result.progress.length,3)
 assert.match(Object.values(published.at(-1)[1])[0],/覆盖不完整/)
 await start(false)
 requests[0].reject(Error('网络中断'));await flush()
 now+=90000;await tick()
 assert.equal(requests.length,3)
 await job.control('test','cancel-research','',seats)
 assert.equal(view(await get()).phase,'cancelled')
 console.log('PASS bounded retries, restart, sealed barriers, budget, skip disclosure and cancellation')
}finally{Date.now=clock;job.close()}
