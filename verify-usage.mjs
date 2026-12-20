import assert from 'node:assert/strict'
import {mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {delimiter,join} from 'node:path'
import {fakeCli} from './tests/fixtures.mjs'
import {readUsage} from './src/usage.mjs'

const home=mkdtempSync(join(tmpdir(),'rt-usage-'))
try{
 process.env.HOME=process.env.USERPROFILE=home
 process.env.PATH=home+delimiter+process.env.PATH
 const dir=join(home,'.codex','sessions','2026','12','20')
 mkdirSync(dir,{recursive:true})
 writeFileSync(join(dir,'old.jsonl'),'old')
 const common=`
   const fs=require('node:fs'),path=require('node:path')
   const home=process.env.HOME,args=process.argv.slice(2)
   fs.appendFileSync(path.join(home,'calls'),'x')
   if(process.env.RT_CASE==='fail')process.exit(1)
   if(process.env.RT_CASE==='invalid'){console.log('unavailable');return}
 `
 fakeCli(home,'agy',common+String.raw`
   if(args.join(' ')!=='usage')process.exit(2)
   console.log('Gemini Models\tFive Hour Limit Remaining\t100%\t2026-12-21T00:46:45Z')
   console.log('Gemini Models\tWeekly Limit Remaining\t50%\t2026-12-26T20:06:09Z')
   console.log('Claude and GPT models\tFive Hour Limit Remaining\t12%')
   console.log('Claude and GPT models\tWeekly Limit Remaining\t65%\t2026-12-26T20:06:09Z')
 `)
 fakeCli(home,'claude',common+`
   if(!fs.readFileSync(0,'utf8').trim()||args.join(' ')!=='-p --output-format stream-json --verbose --no-session-persistence --strict-mcp-config --model claude-haiku-5-5')process.exit(2)
   console.log('noise')
   console.log(JSON.stringify({type:'rate_limit_event',rate_limit_info:{unifiedWindows:{
     five_hour:{utilization:0.75,resetsAt:1800000000},seven_day:{utilization:0.4,resetsAt:1800050000}
   }}}))
   console.log(JSON.stringify({type:'result'}))
 `)
 fakeCli(home,'codex',common+String.raw`
   if(args.join(' ')!=='exec --skip-git-repo-check --sandbox read-only -c model_reasoning_effort="low" Reply with just: ok')process.exit(2)
   if(process.env.RT_CASE==='limit'){console.error('try again at 18:30 UTC');process.exit(1)}
   const dir=path.join(home,'.codex','sessions','2026','12','20')
   const id='00000000-0000-4000-8000-000000000001'
   const line=(limit_id,used_percent)=>JSON.stringify({payload:{rate_limits:{limit_id,
     primary:{used_percent:20,resets_at:1800000000},secondary:{used_percent,resets_at:1800050000}}}})
   if(process.env.RT_CASE==='unrelated'){
     fs.writeFileSync(path.join(dir,'unrelated.jsonl'),line('codex',95))
     return
   }
   if(process.env.RT_CASE==='quiet'){
     const message=JSON.stringify({payload:{type:'user_message',message:args.at(-1)}})
     fs.writeFileSync(path.join(dir,'quiet.jsonl'),message+'\n'+line('codex',10))
     return
   }
   console.error('session id: '+id)
   fs.writeFileSync(path.join(dir,'rollout-'+id+'.jsonl'),[line('codex',50),line('codex',85),line('other',95),'bad'].join('\n'))
   fs.writeFileSync(path.join(dir,'other.jsonl'),line('codex',99))
 `)

 let now=Date.UTC(2026,11,20,12)
 const read=(runtime,model)=>readUsage({runtime,model},{now})
 const calls=()=>readFileSync(join(home,'calls'),'utf8').length
 process.env.RT_CASE='ok'
 const gemini={remaining:50,resetAt:Date.parse('2026-12-26T20:06:09Z')}
 assert.deepEqual(await Promise.all([read('agy'),read('agy','gemini-pro')]),[gemini,gemini])
 assert.equal(calls(),1)
 for(const model of ['claude-x','gpt-x'])assert.deepEqual(await read('agy',model),{remaining:12,resetAt:null})
 assert.equal(calls(),2)
 assert.deepEqual(await read('claude'),{remaining:25,resetAt:1800000000000})
 const codex={remaining:15,resetAt:1800050000000}
 assert.deepEqual(await read('codex'),codex)
 assert.deepEqual(readdirSync(dir).sort(),['old.jsonl','other.jsonl'])
 assert.equal(await read('local'),null)
 now+=599999
 assert.deepEqual(await read('codex'),codex)
 assert.equal(calls(),4)
 now++
 process.env.RT_CASE='limit'
 assert.deepEqual(await read('codex'),{remaining:0,resetAt:Date.UTC(2026,11,20,18,30)})
 now+=600000
 process.env.RT_CASE='quiet'
 assert.deepEqual(await read('codex'),{remaining:80,resetAt:1800000000000})
 assert.deepEqual(readdirSync(dir).sort(),['old.jsonl','other.jsonl'])
 now+=600000
 process.env.RT_CASE='unrelated'
 assert.equal(await read('codex'),null)
 assert.deepEqual(readdirSync(dir).sort(),['old.jsonl','other.jsonl','unrelated.jsonl'])
 for(const mode of ['fail','invalid']){
   now+=600000
   process.env.RT_CASE=mode
   for(const runtime of ['agy','claude','codex'])assert.equal(await read(runtime),null)
 }
 assert.equal(calls(),13)
 console.log('PASS provider usage, session cleanup, cache and failures')
}finally{rmSync(home,{recursive:true,force:true})}
