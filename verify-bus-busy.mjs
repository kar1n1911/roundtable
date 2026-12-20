import test from 'node:test'
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {existsSync,mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'

async function until(check,description){
 const deadline=Date.now()+20000
 while(!check()){
   if(Date.now()>=deadline)assert.fail('Timed out waiting for '+description)
   await delay(50)
 }
}

test('serve survives an exclusive writer and resumes heartbeats and replies',async t=>{
 const home=mkdtempSync(join(tmpdir(),'roundtable-busy-'))
 t.after(()=>rmSync(home,{recursive:true,force:true,maxRetries:5}))
 process.env.HOME=process.env.USERPROFILE=home
 if(process.platform==='win32')process.env.LOCALAPPDATA=join(home,'AppData','Local')
 else delete process.env.XDG_DATA_HOME
 const {bus,root}=await import('./src/bus.mjs')
 assert.equal(root,join(home,'.orca-roundtable'))
 const b=bus()
 const path=join(root,'background.log')
 const log=()=>existsSync(path)?readFileSync(path,'utf8'):''
 const alive=pid=>{
   try{process.kill(pid,0);return true}catch(e){if(e.code==='ESRCH')return false;throw e}
 }
 let pid
 try{
   await b.start()
   pid=b.get('pid')
   b.db.exec('BEGIN EXCLUSIVE')
   try{
     const before=b.get('beat')
     // The first heartbeat can start up to a second after BEGIN. Wait for
     // its full busy timeout instead of racing COMMIT against that timeout.
     await until(()=>{
       assert.ok(alive(pid),'serve exited under lock')
       return log().includes('sqlite busy')
     },'SQLite busy log')
     assert.ok(alive(pid))
     assert.equal(b.get('beat'),before)
   }finally{b.db.exec('COMMIT')}
   const released=Date.now()
   await until(()=>b.get('beat')>=released&&b.online(),'fresh heartbeat')
   assert.equal(b.get('pid'),pid)
   assert.equal((await b.send({probe:'team-import'})).teamImportVersion,1)
   assert.equal(b.db.prepare('PRAGMA journal_mode').get().journal_mode,'wal')
   assert.equal(b.db.prepare('PRAGMA busy_timeout').get().timeout,5000)
   assert.equal(log().match(/sqlite busy/g)?.length,1)
   assert.doesNotMatch(log(),/uncaughtException|unhandledRejection/)
   assert.equal(await b.send({stop:true}),'stopped')
   await until(()=>!alive(pid),'serve exit')
   pid=null
   await checkQueueRetries(b)
 }finally{
   if(pid&&alive(pid)){
     process.kill(pid,'SIGKILL')
     await until(()=>!alive(pid),'cleanup')
   }
   b.db.close()
 }
})

async function checkQueueRetries(b){
 // Inject one failure at each queue operation in a separate serve process.
 // A stop action must still reply exactly once after its row was claimed.
 const file=fileURLToPath(new URL('./background.mjs',import.meta.url))
 const script=`
   import {DatabaseSync} from 'node:sqlite'
   const prepare=DatabaseSync.prototype.prepare
   const pending=new Set(['SELECT * FROM queue','DELETE FROM queue','UPDATE queue SET req','UPDATE queue SET reply'])
   DatabaseSync.prototype.prepare=function(sql,...args){
     for(const prefix of pending)if(sql.startsWith(prefix)){
       pending.delete(prefix)
       if(prefix==='DELETE FROM queue')console.error('cleanup attempted')
       throw Object.assign(Error('database is locked'),{code:'ERR_SQLITE_ERROR',errcode:5})
     }
     return prepare.call(this,sql,...args)
   }
   await import(${JSON.stringify(new URL('./background.mjs',import.meta.url).href)})
   if(pending.size)throw Error('Missing failures: '+[...pending])
 `
 const child=execFile(process.execPath,['--input-type=module','-e',script,file,'serve'],{windowsHide:true})
 const closed=new Promise(resolve=>child.once('close',resolve))
 let stderr=''
 child.stderr.on('data',chunk=>{stderr+=chunk})
 try{
   await until(()=>stderr.includes('cleanup attempted')&&b.get('pid')===child.pid,'queue cleanup')
   assert.equal(await b.send({stop:true}),'stopped')
   await until(()=>child.exitCode!==null,'stop after reply retry')
   assert.equal(await closed,0,stderr)
   assert.equal(stderr.match(/sqlite busy/g)?.length,1)
   assert.equal(stderr.match(/serve stop requested/g)?.length,1)
 }finally{
   if(child.exitCode===null)child.kill('SIGKILL')
   await closed
 }
}
