import {manager} from './src/team.mjs'
import {command,parseAction} from './src/runtime.mjs'
import {chat} from './src/orca-chat.mjs'
import {act} from './src/core.mjs'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {setImmediate as flush} from 'node:timers/promises'
const dir=mkdtempSync(join(tmpdir(),'rt-team-'))
let stored={},calls=[]
const host={storage:{get:async k=>structuredClone(stored[k]),set:async(k,v)=>{stored[k]=structuredClone(v)}}}
const room='demo',read=(room,after=0,input={})=>act({who:'Cole',...input,room,after},dir)
const m=manager(host,read,p=>new Promise(resolve=>calls.push({p,resolve})),async p=>p.model)
const change=(member,action,options={})=>m.request({room,op:'read',member,action,...options})
try{
 await change('chatgpt','start',{model:'test'})
 await change('claude','start',{role:'analyst'})
 await change('gemini','start',{session:'orca_session_id:12345678'})
 await m.request({room,op:'task',body:'check'})
 await Promise.all([m.tick(),m.tick()])
 assert.deepEqual(calls.map(x=>x.p.runtime),['oauth','claude','orca-chat'])
 assert.equal(calls[1].p.role,'analyst')
 await change('gemini','pause')
 calls[2].resolve({op:'say',body:'ignored'})
 for(const c of calls.slice(0,2))c.resolve({op:'claim',id:1})
 await flush()
 assert.equal(read(room).events.length,2)
 await m.tick()
 assert.equal(calls.length,4)
 calls[3].resolve({op:'submit',body:'proof',id:1})
 await flush()
 assert.equal(read(room).tasks[0].state,'review')
 assert.equal(command({runtime:'agy'},'role','input')[0],'agy')
 const c=command({runtime:'claude'},'role','input')
 assert.equal(c[1][c[1].indexOf('--system-prompt')+1],'role')
 assert.throws(()=>parseAction('{"op":"run"}'))
 let receipt
 const res=await chat('abcdefgh','role','{}',null,async ([op,id,text])=>{
   if(op==='show')return {kind:'chat',agent:'antigravity'}
   if(op==='send'){receipt=text.match(/RT-[0-9a-f-]+/)[0];return {requestId:'abc'}}
   if(op==='wait')return {outcome:'success'}
   return [JSON.stringify({receipt,op:'pass'})]
 })
 assert.equal(parseAction(res).op,'pass')
 console.log('PASS roles, selection, queue, pause, claims, submission, CLI flags and Orca Chat receipt')
}finally{await m.drain();rmSync(dir,{recursive:true,force:true})}
