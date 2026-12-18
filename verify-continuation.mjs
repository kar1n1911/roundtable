import {manager} from './src/team.mjs'
import {act,publishResearch,reports} from './src/core.mjs'
import {researchDraft} from './src/research.mjs'
import {resolveContinuation} from './src/continuation.mjs'
import {randomUUID} from 'node:crypto'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {setTimeout as delay} from 'node:timers/promises'
import assert from 'node:assert/strict'
const live=process.argv.includes('--live')
const dir=mkdtempSync(join(tmpdir(),'rt-continuation-')),room='acceptance',round=randomUUID()
const storage=new Map(),participants=['codex','claude'],token=randomUUID().slice(0,8)
const read=(room,after=0,input={})=>act({who:'Cole',...input,room,after},dir)
const lookup=(room,_,id)=>reports(room,dir,id)
const source={round,phase:'summary',kind:'ask'}
const workflow={name:'验收',mode:'quick',budget:32,recover:false,brief:'只使用公开材料中的记录，不调用任何工具。',requirement:'仅使用上轮综合报告。',output:'严格按这一行中文格式输出，替换括号中的值：编号（原始编号），合计（第一批）+（第二批）=（总数）条，未经交叉审查。不要加其他文字。',minFiles:0,participants}
const calls=[]
const team=manager({storage:{get:k=>structuredClone(storage.get(k)),set:(k,v)=>storage.set(k,structuredClone(v))}},read,undefined,undefined,{
 reports:lookup,publish:(r,p,d)=>publishResearch(r,p,d,dir),
 invoke:async(p,s,json,...rest)=>{
   calls.push({p:p.who,json})
   return live?researchDraft(p,s,json,...rest):token+' 17+26=43'
 }
})
try{
 read(room)
 const original={id:round,room,question:'合成数据，两次独立采集分别有多少条有效记录？',people:[{who:'first'},{who:'second'}]}
 publishResearch(original,'answer',{first:'EXCLUDED DRAFT',second:'EXCLUDED DRAFT'},dir)
 publishResearch(original,'summary',{first:'编号 '+token+'。第一批 17 条。'+(live?'':'背景材料'.repeat(5000))+'第二批 26 条。'},dir)
 const before=lookup(room,null,round)
 for(const kind of ['ask','experiment','review','revise'])assert.ok(resolveContinuation(room,{...source,kind},'测试',lookup).prior['summary A'].includes(token))
 assert.throws(()=>resolveContinuation('unrelated',source,'测试',lookup),/本房间/)
 assert.throws(()=>resolveContinuation(room,{...source,phase:'verify'},'测试',lookup),/公开/)
 assert.throws(()=>resolveContinuation(room,source,'',lookup),/追问/)
 const request=x=>team.request({room,op:'read',...x})
 storage.set('members-v3',participants.map(who=>({room,who,runtime:who,provider:who,role:who==='claude'?'recorder':'researcher',model:'',cursor:read(room).cursor,paused:false,force:false,credit:0})))
 const result=await request({action:'research',body:'上轮两批有效记录共有多少条？请给出报告中的编号。',workflow,participants,continuation:{...source,prior:'FORGED'}})
 const id=result.study.round
 assert.notEqual(id,round)
 for(let i=0;i<3300;i++){
   const r=storage.get('research/v1/'+room)
   if(r.phase==='done')break
   if(Object.keys(r.errors).length)throw Error(JSON.stringify(r.errors))
   await delay(100)
 }
 const state=storage.get('research/v1/'+room)
 assert.equal(state.phase,'done')
 assert.equal(state.prior,undefined)
 assert.equal(calls.length,3)
 for(const {json} of calls){
   assert.ok(Buffer.byteLength(json)<=32768)
   assert.ok(!json.includes('EXCLUDED')&&!json.includes('FORGED'))
   const text=JSON.parse(json).prior['summary A']
   assert.ok(text.includes(token)&&text.includes('26'))
   if(!live)assert.ok(text.includes('节选'))
 }
 assert.deepEqual(lookup(room,null,round),before)
 const next=lookup(room,null,id)
 assert.deepEqual(next.map(x=>x.phase),['answer','summary'])
 for(const entry of next)assert.deepEqual(entry.source,source)
 const final=next.at(-1).documents[0].body
 console.log(live?'LIVE':'MOCK',calls.map(c=>c.p),{length:final.length,lines:final.split('\n').length})
 assert.ok(final.length<=150&&!final.includes('\n')&&final.includes('17')&&final.includes('26'))
 assert.ok(final.includes(token)&&final.includes('43'))
 if(live){
   console.log({chinese:/[一-鿿]/.test(final),english:/[a-zA-Z]{5}/.test(final.replaceAll(token,'')),math:/17\s*[+＋]\s*26\s*[=＝]\s*43/.test(final)})
   assert.ok(/[一-鿿]/.test(final)&&!/[a-zA-Z]{5}/.test(final.replaceAll(token,''))&&/17\s*[+＋]\s*26\s*[=＝]\s*43/.test(final),'验收需要中文单行算式，且不得包含英文说明')
 }
 console.log('PASS source isolation, selected publication, new round, budget, provenance, immutable parent and result')
}finally{await team.drain();rmSync(dir,{recursive:true,force:true})}
