import assert from 'node:assert/strict'
import {existsSync,mkdtempSync,readFileSync,realpathSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {delimiter,join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {manager} from './src/team.mjs'
import {act} from './src/core.mjs'
import {fakeCli,removeTree} from './tests/fixtures.mjs'

const dir=realpathSync(mkdtempSync(join(tmpdir(),'rt-member-resume-')))
const original=process.env.PATH
const room='demo',member='gemini',log=join(dir,'calls')
const db=new Map([['project/'+room,{path:dir}]])
const storage={get:k=>structuredClone(db.get(k)),set:(k,v)=>db.set(k,structuredClone(v))}
const read=(room,after=0,input={})=>act({who:'用户',...input,room,after},dir)
const team=manager({storage},read)
const change=action=>team.request({room,op:'read',member,action})
const busy=async()=>(await change('mcp-status')).busy
const peer=()=>db.get('members-v3')[0]
const calls=()=>existsSync(log)?readFileSync(log,'utf8').length:0
const post=body=>read(room,0,{op:'say',body}).cursor

async function checkReply(cursor,count,credit){
 const end=Date.now()+30000
 while(await busy()){
   assert.ok(Date.now()<end,'等待模拟 CLI 回复超时')
   await delay(50)
 }
 assert.equal(peer().health,'ok')
 assert.equal(peer().excluded,false)
 assert.equal(peer().paused,false,peer().state)
 assert.equal(peer().cursor,cursor)
 assert.equal(peer().credit,credit)
 const replies=read(room).events.filter(e=>e.who===member&&e.op==='say')
 assert.equal(replies.length,count)
 assert.equal(calls(),count)
}

try{
 fakeCli(dir,'agy',`require('node:fs').appendFileSync(${JSON.stringify(log)},'x')
console.log(JSON.stringify({op:'say',body:'收到'}))`)
 process.env.PATH=dir+delimiter+original
 await team.request({room,op:'read',member,action:'start',model:'test'})
 await change('pause')
 assert.equal(peer().excluded,true)
 const old=post('暂停期间的问题')
 await change('resume')
 assert.equal(await busy(),false)
 assert.equal(peer().health,'ok')
 assert.equal(peer().excluded,false)
 assert.equal(peer().paused,false)
 assert.equal(peer().force,false)
 assert.equal(peer().cursor,old)
 assert.equal(peer().credit,2)
 await delay(300)
 await team.tick()
 assert.equal(await busy(),false)
 assert.equal(calls(),0)

 const fresh=await team.request({room,op:'say',body:'恢复后的问题'})
 await checkReply(fresh.cursor,1,1)
 // 外部发言经 tick 处理，不触发面板发帖时的额度重置。
 const second=post('第二个问题')
 await team.tick()
 await checkReply(second,2,0)
 const pending=post('等待追加次数的问题')
 await team.tick()
 assert.equal(await busy(),false)
 assert.equal(peer().cursor,second)
 assert.equal(calls(),2)
 await change('resume')
 await checkReply(pending,3,1)

 await change('resume')
 await team.tick()
 assert.equal(await busy(),false)
 assert.equal(peer().cursor,pending)
 assert.equal(peer().credit,2)
 assert.equal(calls(),3)
}finally{
 await team.drain()
 process.env.PATH=original
 await removeTree(dir)
}
