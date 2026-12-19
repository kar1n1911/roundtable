import {DatabaseSync} from 'node:sqlite'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {bus,root} from './src/bus.mjs'
import {manager} from './src/team.mjs'
import {act,previewBoard} from './src/core.mjs'
import {USER} from './src/identity.mjs'
const b=bus()
async function serve(){
 // The OS releases this separate SQLite writer lock even after a crash.
 const lock=new DatabaseSync(join(root,'owner.db'))
 try{lock.exec('BEGIN IMMEDIATE')}catch{lock.close();throw Error('已有调度进程')}
 let stop=false
 const quit=()=>{stop=true}
 process.once('SIGINT',quit);process.once('SIGTERM',quit)
 const team=manager({storage:b},(room,after=0,input={})=>act({who:USER,...input,room,after}))
 let last=0
 // Lets tests and diagnostics wait for the process itself, which outlives its last heartbeat.
 b.set('pid',process.pid)
 const heartbeat=setInterval(()=>b.set('beat',Date.now()),1000)
 b.set('beat',Date.now())
 try{
  while(!stop){
   const now=Date.now()
   const row=b.db.prepare('SELECT * FROM queue WHERE req IS NOT NULL AND stamp>? ORDER BY rowid LIMIT 1').get(now-30000)
   if(row&&b.db.prepare('UPDATE queue SET req=NULL WHERE id=?').run(row.id).changes){
     const input=JSON.parse(row.req)
     let reply
     try{
       if(input.stop){stop=true;reply={result:'stopped'}}
       else if(input.probe==='team-import')reply={result:{continuationApi:1,workflowApi:1,materialsApi:1,teamApi:2,teamImportVersion:1,projectReadVersion:3,longReplyVersion:1}}
       else if(input.action?.startsWith?.('mcp-'))reply={result:await team.request(input)}
       else reply={result:{...previewBoard(await team.request(input)),...team.permissions(input.room),teamImportVersion:1,projectReadVersion:3,longReplyVersion:1}}
     }catch(e){reply={error:e.message}}
     b.db.prepare('UPDATE queue SET reply=? WHERE id=?').run(JSON.stringify(reply),row.id)
   }
   if(!stop&&now-last>3000){
     last=now
     b.db.prepare('DELETE FROM queue WHERE stamp<?').run(now-90000)
     await team.tick()
   }
   if(!row)await delay(200)
  }
 }finally{
   clearInterval(heartbeat)
   await team.drain()
   b.set('beat',0);lock.close()
 }
}
try{
 switch(process.argv[2]){
  case 'serve':await serve();break
  case 'start':await b.start();console.log('running');break
  case 'status':console.log(b.online()?'running':'stopped');break
  case 'stop':if(b.online())await b.send({stop:true});console.log('stop requested');break
  default:throw Error('node background.mjs start | status | stop | serve')
 }
}catch(e){console.error(e.message);process.exitCode=1}finally{b.db.close()}
