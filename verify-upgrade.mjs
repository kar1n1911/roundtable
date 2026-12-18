import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {presets} from './src/templates.mjs'
const dir=mkdtempSync(join(tmpdir(),'rt-upgrade-'))
process.env.HOME=dir
const {bus}=await import('./src/bus.mjs')
const b=bus()
const worker=await import('./src/worker.mjs')
let request
await worker.default({storage:{get:async()=>[]},panels:{handle:(name,fn)=>{if(name==='room')request=fn}}})
const read={room:'demo',op:'read'}
const input={...read,member:'',action:'team-import',teamMode:'paused',json:JSON.stringify(presets[7])}
let timer,calls=0
try{
 if(process.argv[2]){
   await b.start(process.execPath,process.argv[2])
   await assert.rejects(b.send(input),/成员名限/)
 }else{
   b.set('beat',Date.now())
   timer=setInterval(()=>{
     const row=b.db.prepare('select * from queue where req is not null').get()
     if(!row)return
     const req=JSON.parse(row.req)
     if(req.action==='team-import')calls++
     if(req.stop)b.set('beat',0)
     b.db.prepare('update queue set req=null,reply=? where id=?').run(JSON.stringify({result:{...read,peers:[]}}),row.id)
   },10)
 }
 assert.equal((await request(read)).legacyService,true)
 await assert.rejects(request(input),/后台版本不匹配/)
 assert.equal(calls,0)
 assert.equal((await request({...read,action:'service-stop'})).online,false)
 clearInterval(timer)
 const result=await request(input)
 assert.equal(result.legacyService,false)
 assert.equal(result.peers.length,7)
 assert.ok(result.peers.every(p=>p.paused))
 assert.equal((await request(input)).peers.length,7)
 console.log('PASS legacy daemon detected, guarded import, restart, seven paused cloud members, idempotency')
}finally{
 clearInterval(timer)
 if(b.online())await request({...read,action:'service-stop'})
 await worker.deactivate();b.db.close();rmSync(dir,{recursive:true,force:true})
}
