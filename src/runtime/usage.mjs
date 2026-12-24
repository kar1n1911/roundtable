import {execFile} from 'node:child_process'
import {lstat,readdir,readFile,unlink} from 'node:fs/promises'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {resolveCommand,searchPath,withEnv,sameFile} from '../platform.mjs'
import {quotaResetAt} from './quota.mjs'

const prompt='Reply with just: ok'
const caches=new WeakMap()
const ttl=10*60000

function command(name,args,input=''){
 const path=searchPath()
 const [file,argv]=resolveCommand(name,args,path)
 return new Promise((resolve,reject)=>{
   const child=execFile(file,argv,{windowsHide:true,timeout:120000,killSignal:'SIGKILL',
     env:withEnv(process.env,{PATH:path}),maxBuffer:4*1024*1024},(err,stdout,stderr)=>{
     if(err)reject(Object.assign(err,{stdout,stderr}))
     else resolve({stdout,stderr})
   })
   child.stdin?.on('error',()=>{}).end(input)
 })
}

function lowest(windows){
 let best=null
 for(const {remaining,resetAt} of windows){
   if(!Number.isFinite(remaining)||remaining<0||remaining>100)continue
   const at=Number.isFinite(resetAt)&&resetAt>0?resetAt:null
   if(!best||remaining<best.remaining||(remaining===best.remaining&&at>best.resetAt))
     best={remaining,resetAt:at}
 }
 return best
}

function agy(text,group){
 const windows=[]
 for(const line of text.split('\n')){
   const [name,label,value,iso]=line.replace(/\x1b\[[0-9;]*m/g,'').split('\t').map(s=>s.trim())
   if(name!==group||!/^(?:five hour|weekly) limit remaining$/i.test(label)||!/^\d+(?:\.\d+)?%$/.test(value))continue
   windows.push({remaining:parseFloat(value),resetAt:Date.parse(iso)})
 }
 return lowest(windows)
}

function latest(text,marker,parse){
 for(const line of text.split('\n').reverse()){
   if(!line.includes(marker))continue
   let event
   try{event=JSON.parse(line)}catch{continue}
   const value=parse(event)
   if(value)return value
 }
 return null
}
function claude(event){
 if(event?.type!=='rate_limit_event')return
 const w=event.rate_limit_info?.unifiedWindows
 return lowest([w?.five_hour,w?.seven_day].filter(x=>Number.isFinite(x?.utilization))
   .map(x=>({remaining:Number((100-x.utilization*100).toFixed(10)),resetAt:x.resetsAt*1000})))
}
function codex(event){
 const w=event?.payload?.rate_limits
 if(w?.limit_id!=='codex')return
 return lowest([w.primary,w.secondary].filter(x=>Number.isFinite(x?.used_percent))
   .map(x=>({remaining:100-x.used_percent,resetAt:x.resets_at*1000})))
}

async function sessions(dir,out=new Set()){
 try{
   if(!(await lstat(dir)).isDirectory())return out
   for(const entry of await readdir(dir,{withFileTypes:true})){
     const file=join(dir,entry.name)
     if(entry.isDirectory())await sessions(file,out)
     else if(entry.isFile()&&entry.name.endsWith('.jsonl'))out.add(file)
   }
 }catch(e){if(e.code!=='ENOENT')throw e}
 return out
}

// A concurrent Codex client may also have created a session. Never unlink by recency alone.
async function readSession(dir,before,output){
 const id=/session id:\s*([\da-f-]{36})\b/i.exec(output)?.[1]
 const candidates=[...await sessions(dir)].filter(f=>!before.has(f)&&(!id||f.endsWith(id+'.jsonl')))
 if(candidates.length!==1)return null
 const file=candidates[0],stat=await lstat(file)
 if(!stat.isFile())return null
 const text=await readFile(file,'utf8')
 if(!id&&!latest(text,'user_message',e=>e?.payload?.type==='user_message'&&e.payload.message===prompt))return null
 const result=latest(text,'"rate_limits"',codex)
 if(sameFile(stat,await lstat(file)))await unlink(file)
 return result
}

async function probe(runtime,group,run,now){
 if(runtime==='agy'){
   const result=await run('agy',['usage'])
   return agy(result.stdout??result,group)
 }
 if(runtime==='claude'){
   const result=await run('claude',['-p','--output-format','stream-json','--verbose',
     '--no-session-persistence','--strict-mcp-config','--model','claude-haiku-5-5'],prompt+'\n')
   return latest(result.stdout??result,'rate_limit_event',claude)
 }
 const dir=join(homedir(),'.codex','sessions')
 const before=await sessions(dir)
 let result
 try{
   result=await run('codex',['exec','--skip-git-repo-check','--sandbox','read-only','-c','model_reasoning_effort="low"',prompt])
 }catch(e){
   const message=[e?.stderr,e?.stdout,e?.message].join('\n')
   await readSession(dir,before,message).catch(()=>{})
   if(!/try\s+again\s+at\b/i.test(message))return null
   const {at}=await quotaResetAt({provider:'codex',message},{now})
   return {remaining:0,resetAt:at}
 }
 return readSession(dir,before,[result?.stderr,result?.stdout??result].join('\n'))
}

// Members with the same key draw on the same quota, whichever room they sit in.
export function account({runtime,model=''}){
 return runtime==='agy'?(/^(claude|gpt)-/i.test(model)?'Claude and GPT models':'Gemini Models'):runtime
}
// Cache the promise too. Each completed sample keeps its identity until the next probe.
export async function readUsage(member,options={}){
 try{
   const {runtime}=member
   if(!['agy','claude','codex'].includes(runtime))return null
   const {run=command,now=Date.now}=options
   const at=Number(typeof now==='function'?now():now)
   const group=account(member)
   let cache=caches.get(run)
   if(!cache)caches.set(run,cache=new Map())
   const entry=cache.get(group)
   if(entry&&(entry.pending||at>=entry.at&&at<entry.until))return entry.pending??entry.value
   const pending=probe(runtime,group,run,at).catch(()=>null)
   cache.set(group,{pending})
   const value=await pending
   const until=Math.min(at+ttl,value?.resetAt>at?value.resetAt:Infinity)
   cache.set(group,{at,until,value})
   return value
 }catch{return null}
}
export const usageReader=()=>process.env.ROUNDTABLE_USAGE_PROBE==='0'?undefined:readUsage
// Members that cannot be read in time are left out. A slow probe still fills the cache for the next caller.
export async function readings(people,read,limit=30000){
 if(!read||!people.length)return new Map()
 let timer
 const expired=new Promise(resolve=>{timer=setTimeout(resolve,limit,null)})
 try{
   const values=await Promise.all(people.map(p=>Promise.race([Promise.resolve().then(()=>read(p)).catch(()=>null),expired])))
   return new Map(people.map((p,i)=>[p.who,values[i]]).filter(([,v])=>Number.isFinite(v?.remaining)))
 }finally{clearTimeout(timer)}
}
