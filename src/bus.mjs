import {DatabaseSync} from 'node:sqlite'
import {randomUUID} from 'node:crypto'
import {closeSync,mkdirSync,openSync,renameSync,statSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawn} from 'node:child_process'
import {setTimeout as delay} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'
import {dataDir} from './data-dir.mjs'

export const root=dataDir()
export function bus(){
 mkdirSync(root,{mode:0o700,recursive:true})
 const db=new DatabaseSync(join(root,'scheduler.db'))
 db.exec('PRAGMA busy_timeout=5000')
 try{db.exec('PRAGMA journal_mode=WAL')}catch{} // Keep the current mode if another connection prevents switching.
 db.exec(`
 CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY,v TEXT);
 CREATE TABLE IF NOT EXISTS queue(id TEXT PRIMARY KEY,stamp INTEGER,req TEXT,reply TEXT);`)
 const get=k=>JSON.parse(db.prepare('SELECT v FROM kv WHERE k=?').get(k)?.v??'null')
 const set=(k,v)=>db.prepare('INSERT OR REPLACE INTO kv VALUES(?,?)').run(k,JSON.stringify(v))
 function online(){return Date.now()-(get('beat')??0)<6000}
 async function send(input){
   const id=randomUUID()
   db.prepare('INSERT INTO queue VALUES(?,?,?,NULL)').run(id,Date.now(),JSON.stringify(input))
   const read=db.prepare('SELECT reply FROM queue WHERE id=?')
   let raw
   for(let i=0;i<600;i++){
     await delay(50)
     raw=read.get(id)?.reply
     if(raw)break
   }
   if(!raw){
     const {changes}=db.prepare('DELETE FROM queue WHERE id=? AND req IS NOT NULL').run(id)
     if(changes===1)throw Object.assign(Error('操作没有执行，可以重试'),{code:'SEND_NOT_RUN',retryable:true})
     // A reply may have arrived between the last poll and the withdrawal.
     raw=read.get(id)?.reply
     if(!raw)throw Object.assign(Error('操作可能已经生效，先刷新核对再操作'),{code:'SEND_UNKNOWN',retryable:false,id})
   }
   db.prepare('DELETE FROM queue WHERE id=?').run(id)
   const {error,result}=JSON.parse(raw)
   if(error)throw Error(error)
   return result
 }
 const wanted=()=>get('service-wanted')===true
 async function start(node=process.execPath,file=fileURLToPath(new URL('../background.mjs',import.meta.url))){
   set('service-wanted',true)
   if(online())return
   if(!node||!file)throw Error('请运行 node configure.mjs')
   mkdirSync(root,{mode:0o700,recursive:true})
   const log=join(root,'background.log')
   try{if(statSync(log).size>1024*1024)renameSync(log,`${log}.1`)}catch{}
   let failed=false
   // Every path the service uses is absolute. Running it from the data directory would keep
   // Windows from removing or renaming that directory while the service, or a child, is alive.
   const fd=openSync(log,'a',0o600)
   let child
   try{child=spawn(node,[file,'serve'],{detached:true,stdio:['ignore',fd,fd],cwd:tmpdir(),windowsHide:true})}
   finally{closeSync(fd)}
   child.on('error',()=>{failed=true})
   child.unref()
   // A cold Node start with SQLite can take several seconds on a busy or Windows machine.
   for(let i=0;i<300&&!failed;i++){
     await delay(50)
     if(online())return
   }
   throw Error('无法启动后台服务，请在插件目录运行 node background.mjs serve')
 }
 async function stop(){
   set('service-wanted',false)
   if(online())await send({stop:true})
 }
 return {get,set,db,online,start,stop,send,wanted}
}
