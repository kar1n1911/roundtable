import {act,previewBoard,messagePage} from './src/core.mjs'
import {discussionData} from './src/runtime.mjs'
import {manager} from './src/team.mjs'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setImmediate as flush} from 'node:timers/promises'
import assert from 'node:assert/strict'
const dir=mkdtempSync(join(tmpdir(),'rt-long-'))
const room='demo',who='gemini',body='中'.repeat(7999)+'🐱'+'文'.repeat(17000)+'END'
const post=(op,params={})=>act({room,who,op,...params},dir)
const readAll=key=>{
 const get=page=>messagePage({key,room,page},dir)
 return Array.from({length:get(0).pages},(_,i)=>get(i).text).join('')
}
try{
 assert.throws(()=>post('say',{who:'Cole',body}),/4000/)
 const task=post('task',{body}).tasks[0]
 post('claim',{id:task.id})
 post('submit',{body,id:task.id})
 post('say',{body})
 const board=post('read')
 const preview=previewBoard(board)
 assert.equal(board.events.length,4)
 assert.equal(board.events.at(-1).body,body)
 const key=preview.events.at(-1).detail
 for(const k of [key,preview.tasks[0].titleDetail,preview.tasks[0].resultDetail])assert.equal(readAll(k),body)
 assert.throws(()=>messagePage({key,room:'other',page:0},dir))
 const normal='长'.repeat(6000)+'结论'
 board.events.push({body:normal})
 const data=discussionData({room},board)
 assert.equal(data.events.at(-1).body,normal)
 assert.ok(data.events.at(-2).body.endsWith('END'))
 const huge=discussionData({room},{events:Array(20).fill({body}),tasks:Array(20).fill({title:body,result:body})})
 assert.ok(Buffer.byteLength(JSON.stringify(huge))<100000)
 const db=new Map(),storage={get:k=>structuredClone(db.get(k)),set:(k,v)=>db.set(k,structuredClone(v))}
 const team=manager({storage},(room,after=0,input={})=>act({who:'Cole',room,after,...input},dir),async()=>({op:'say',body:17}))
 await team.request({op:'read',room,action:'start',member:'gemini'})
 await flush()
 const member=db.get('members-v3')[0]
 assert.equal(member.credit,2)
 assert.equal(member.paused,true)
 assert.match(member.state,/文本/)
 await team.drain()
 console.log('PASS complete long messages, tasks, Unicode pages, room isolation, context and failed write refund')
}finally{rmSync(dir,{recursive:true,force:true})}
