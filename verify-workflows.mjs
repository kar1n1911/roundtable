import assert from 'node:assert/strict'
import {setImmediate as flush} from 'node:timers/promises'
import {workflowStore} from './src/workflows.mjs'
import {manager} from './src/team.mjs'

const db=new Map(),storage={get:k=>structuredClone(db.get(k)),set:(k,v)=>db.set(k,structuredClone(v))}
const templates=workflowStore(storage)
const room='demo',participants=['codex','claude']
const list=()=>templates({room,action:'list'}).items
assert.equal(list().length,4)
const paper={...list()[0],participants}
const value={...paper,name:'我的审阅',materials:['secret'],body:'private',budget:32,recover:false}
const saved=templates({room,action:'save',value}).items[0]
assert.equal(saved.builtin,false)
assert.equal(templates({room:'other',action:'list'}).items.length,4)
assert.ok(!JSON.stringify(saved).includes('secret')&&!JSON.stringify(saved).includes('private'))
assert.throws(()=>templates({room,action:'save',value}),/已存在/)
assert.throws(()=>templates({room,action:'delete',id:paper.id}),/无法/)
assert.throws(()=>templates({room,action:'save',value:{...value,mode:'bad'}}),/阶段/)
const updated=templates({room,action:'save',value:{...value,mode:'quick'},id:saved.id}).items[0]
assert.equal(updated.mode,'quick')
assert.equal(updated.id,saved.id)
const calls=[],published=[]
const m=manager({storage},()=>({room,cursor:0,events:[],tasks:[]}),()=>{throw Error('unexpected ordinary call')},async p=>p.model,{
 publish:(_,stage)=>published.push(stage),
 invoke:(p,system,input)=>new Promise(resolve=>calls.push({p,system,input:JSON.parse(input),resolve}))
})
const request=x=>m.request({room,op:'read',...x})
const run=(workflow,materials=[])=>request({action:'research',body:'',participants,workflow,materials})
try{
 for(const member of [...participants,'chatgpt'])await request({action:'start',member})
 await assert.rejects(run(paper),/至少需要/)
 await assert.rejects(run({...paper,participants:['codex','chatgpt']}),/不一致/)
 assert.equal(calls.length,0)
 for(const [mode,expected] of [['quick',['answer','summary']],['full',['answer','review','verify','summary']],['auto',['answer','review','summary']]]){
   const start=await run({...updated,mode},[{name:'paper.md',text:'data'}]);await flush()
   assert.equal(start.study.budget,32)
   assert.equal(start.study.recover,false)
   assert.equal(start.study.workflow.mode,mode)
   if(mode==='quick')templates({room,action:'delete',id:saved.id})
   for(const stage of expected){
     assert.equal((await request({})).study.phase,stage)
     assert.equal(calls.length,stage==='summary'?1:2)
     for(const c of calls.splice(0)){
       assert.ok(participants.includes(c.p.who))
       assert.ok(c.input.question.includes(value.output)&&c.input.question.includes(value.brief))
       assert.ok(!c.system.includes(value.output))
       c.resolve('ok [OK]')
     }
     await flush()
   }
   assert.deepEqual(published.splice(0),expected)
   assert.equal((await request({})).study.phase,'done')
 }
 assert.equal(list().length,4)
 console.log('PASS room isolation, save/update/delete, material gate, selected seats, frozen workflow and three stage policies')
}finally{await m.drain()}
