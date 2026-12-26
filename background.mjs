import {DatabaseSync} from 'node:sqlite'
import {realpathSync,writeSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'
import {bus,root} from './src/bus.mjs'
import {manager} from './src/team/team.mjs'
import {act,previewBoard} from './src/core.mjs'
import {USER} from './src/identity.mjs'

const MAX_ERR_BYTES=4000
function truncateUtf8(text,max=MAX_ERR_BYTES){
 const buf=Buffer.from(text,'utf8')
 if(buf.length<=max)return text
 let end=max
 while(end>0&&(buf[end]&0xc0)===0x80)end--
 return buf.subarray(0,end).toString('utf8')
}
export function formatError(err){
 let text
 try{
  const s=err?.stack
  text=typeof s==='string'&&s?s:String(err)
 }catch{
  try{text=String(err)}catch{text='unknown error'}
 }
 return truncateUtf8(text)
}
function writeLog(msg){
 const line=`${new Date().toISOString()} ${msg}\n`
 try{writeSync(2,line)}catch{try{process.stderr.write(line)}catch{}}
}
export function installCrashHandlers(){
 let exiting=false
 const fail=(kind,err)=>{
  if(exiting)return
  exiting=true
  let detail='unknown error'
  try{detail=formatError(err)}catch{}
  try{writeLog(`${kind} ${detail}`)}catch{}
  process.exit(1)
 }
 process.on('uncaughtException',err=>fail('uncaughtException',err))
 process.on('unhandledRejection',err=>fail('unhandledRejection',err))
}
let nextBusyLog=0
function handleBusy(err,operation){
 // Extended SQLite result codes retain the primary code in the low byte.
 const code=err?.errcode&255
 if(err?.code!=='ERR_SQLITE_ERROR'||(code!==5&&code!==6&&!/^database(?: table| schema)? is (?:locked|busy)\b/i.test(err.message)))throw err
 const now=Date.now()
 if(now>=nextBusyLog){
   nextBusyLog=now+60000
   writeLog(`sqlite busy during ${operation}`)
 }
}
async function saveReply(db,row,reply){
 const payload=JSON.stringify(reply)
 // Retry only the write, even for a stop request. Never replay the action.
 do{
   try{
     db.prepare('UPDATE queue SET reply=? WHERE id=?').run(payload,row.id)
     return
   }catch(e){handleBusy(e,'reply')}
   await delay(200)
 }while(Date.now()<row.stamp+30000)
}
async function serve(b){
 // The OS releases this separate SQLite writer lock even after a crash.
 const lock=new DatabaseSync(join(root,'owner.db'))
 try{lock.exec('BEGIN IMMEDIATE')}catch{lock.close();throw Error('已有调度进程')}
 installCrashHandlers()
 writeLog(`serve start pid=${process.pid} node=${process.version}`)
 let stop=false
 const quit=sig=>{stop=true;writeLog(`serve stop signal=${sig}`)}
 process.once('SIGINT',()=>quit('SIGINT'));process.once('SIGTERM',()=>quit('SIGTERM'))
 const team=manager({storage:b},(room,after=0,input={})=>act({who:USER,...input,room,after}))
 let last=0
 function beat(){
   try{b.set('beat',Date.now())}catch(e){handleBusy(e,'heartbeat')}
 }
 async function poll(){
   const now=Date.now()
   const row=b.db.prepare('SELECT * FROM queue WHERE req IS NOT NULL AND stamp>? ORDER BY rowid LIMIT 1').get(now-30000)
   if(row&&b.db.prepare('UPDATE queue SET req=NULL WHERE id=?').run(row.id).changes){
     const input=JSON.parse(row.req)
     let reply
     try{
       if(input.stop){stop=true;writeLog('serve stop requested');try{b.set('service-wanted',false)}catch(e){handleBusy(e,'stop')}
         reply={result:'stopped'}}
       else if(input.probe==='team-import')reply={result:{continuationApi:1,workflowApi:1,materialsApi:1,teamApi:2,staffingApi:1,planChangeApi:1,planControlApi:1,teamImportVersion:1,projectReadVersion:3,longReplyVersion:1}}
       else if(input.action?.startsWith?.('mcp-'))reply={result:await team.request(input)}
       else reply={result:{...previewBoard(await team.request(input)),...team.permissions(input.room),teamImportVersion:1,projectReadVersion:3,longReplyVersion:1}}
     }catch(e){reply={error:e.message}}
     await saveReply(b.db,row,reply)
   }
   if(!stop&&now-last>3000){
     b.db.prepare('DELETE FROM queue WHERE stamp<?').run(now-90000)
     await team.tick()
     last=now
   }
   if(!row)await delay(200)
 }
 let heartbeat
 try{
  while(!stop){
   try{
     if(!heartbeat){
       // Publish the process identity before the first heartbeat.
       b.set('pid',process.pid)
       heartbeat=setInterval(beat,1000)
       beat()
     }
     await poll()
   }catch(e){
     handleBusy(e,'queue')
     await delay(200)
   }
  }
 }finally{
   clearInterval(heartbeat)
   try{
     await team.drain()
     try{b.set('beat',0)}catch(e){handleBusy(e,'shutdown')}
   }finally{lock.close()}
 }
}
const isMain=Boolean(process.argv[1])&&(()=>{
 try{return realpathSync(process.argv[1])===realpathSync(fileURLToPath(import.meta.url))}
 catch{return resolve(process.argv[1])===fileURLToPath(import.meta.url)}
})()
if(isMain){
 const b=bus()
 try{
  switch(process.argv[2]){
   case 'serve':await serve(b);break
   case 'start':await b.start();console.log('running');break
   case 'status':console.log(b.online()?'running':'stopped');break
   case 'stop':await b.stop();console.log('stop requested');break
   default:throw Error('node background.mjs start | status | stop | serve')
  }
 }catch(e){console.error(e.message);process.exitCode=1}finally{b.db.close()}
}
