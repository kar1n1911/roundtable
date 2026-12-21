import {mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {presets} from './src/templates.mjs'
import {DatabaseSync} from 'node:sqlite'
import {act} from './src/core.mjs'
import {LEGACY_USER,USER} from './src/identity.mjs'
import {removeTree,waitExit} from './tests/fixtures.mjs'
const dir=mkdtempSync(join(tmpdir(),'rt-upgrade-'))
process.env.HOME=dir;process.env.USERPROFILE=dir
const {bus,root}=await import('./src/bus.mjs')
// Static imports load before HOME changes. Never let this test reach the real scheduler.
assert.equal(root,join(dir,'.orca-roundtable'))
const b=bus()
const worker=await import('./src/worker.mjs')
let request
await worker.default({storage:{get:async()=>[{room:'legacy',who:'claude',paused:false}]},panels:{handle:(name,fn)=>{if(name==='room')request=fn}}})
const [upgraded]=b.get('members-v3')
assert.deepEqual([upgraded.health,upgraded.reason,upgraded.excluded,upgraded.paused],['confirm','升级后待确认',false,true])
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
 assert.ok(result.peers.every(p=>p.excluded&&p.health==='ok'&&p.paused))
 assert.equal((await request(input)).peers.length,7)

 // Rooms written before 1.1 keep the user's own messages and claimed tasks.
 const old=join(dir,'legacy'),legacy=()=>new DatabaseSync(join(old,'rooms.db'))
 act({room:'r',who:'m',op:'read'},old)
 let db=legacy()
 db.exec('PRAGMA user_version=0')
 db.prepare("INSERT INTO events(room,who,op,body) VALUES('r',?,'say','hi'),('r','m','say','ok')").run(LEGACY_USER)
 db.prepare("INSERT INTO tasks(room,title,state,owner) VALUES('r','t','working',?)").run(LEGACY_USER)
 db.close()
 const board=act({room:'r',who:'m',op:'read'},old)
 assert.deepEqual(board.events.map(e=>e.who),[USER,'m'])
 assert.equal(board.tasks[0].owner,USER)
 assert.equal(act({room:'r',who:USER,op:'submit',id:board.tasks[0].id,body:'done'},old).tasks[0].state,'review')
 db=legacy()
 assert.equal(db.prepare('PRAGMA user_version').get().user_version,1)
 db.prepare("INSERT INTO events(room,who,op,body) VALUES('r',?,'say','later')").run(LEGACY_USER)
 db.close()
 assert.equal(act({room:'r',who:'m',op:'read'},old).events.at(-1).who,LEGACY_USER)
 console.log('PASS legacy daemon detected, guarded import, restart, seven paused cloud members, idempotency, one-time user identity migration')
}finally{
 clearInterval(timer)
 const pid=b.online()?b.get('pid'):0
 if(pid)await request({...read,action:'service-stop'})
 await waitExit(pid)
 await worker.deactivate();b.db.close();await removeTree(dir)
}
