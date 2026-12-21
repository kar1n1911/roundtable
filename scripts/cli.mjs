import {act} from '../src/core.mjs'
import {setTimeout as delay} from 'node:timers/promises'
const [room,who,op='read',arg,...rest]=process.argv.slice(2)
try{
  const until=Date.now()+25000
  const after=['read','wait'].includes(op)?Number(arg||0):0
  if(!Number.isSafeInteger(after)||after<0) throw Error('Invalid cursor')
  for(;;){
    const value=act({room,who,op:op==='wait'?'read':op,after,id:['task','say','read','wait'].includes(op)?0:Number(arg),body:['task','say'].includes(op)?[arg,...rest].join(' '):rest.join(' ')})
    if(op!=='wait'||value.events.length||Date.now()>=until){console.log(JSON.stringify(value));break}
    await delay(700)
  }
}catch(e){console.error(e.message);process.exitCode=1}
