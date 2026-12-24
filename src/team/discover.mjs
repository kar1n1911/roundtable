// Which model entries this machine can use right now. Only status commands, no model is called.
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {resolveCommand,searchPath,withEnv} from '../platform.mjs'
import {catalog,localAPI} from '../runtime/catalog.mjs'
import {connection} from '../runtime/oauth.mjs'

async function command(name,args){
 const path=searchPath(),[file,argv]=resolveCommand(name,args,path)
 return (await promisify(execFile)(file,argv,{timeout:12000,windowsHide:true,env:withEnv(process.env,{PATH:path})})).stdout
}
// Prefer a Gemini Pro model without a fixed level: its Claude and GPT models belong to other seats.
export function pickGemini({ids,efforts={}}){
 const list=ids.filter(id=>/^gemini/i.test(id))
 const rank=id=>(/pro/i.test(id)?2:0)+(efforts[id]?.includes('medium')?1:0)
 const model=[...list].sort((a,b)=>rank(b)-rank(a))[0]
 if(!model)return
 return {model,effort:efforts[model]?.includes('medium')?'medium':''}
}
export async function discover(peers=[],{run=command,models=catalog,oauth=()=>connection().authorized(),local=localAPI}={}){
 const probes={
   claude:async()=>JSON.parse(await run('claude',['auth','status'])).loggedIn===true&&{},
   // A failed login exits with an error, which counts as unavailable.
   codex:async()=>{await run('codex',['login','status']);return {}},
   gemini:async()=>/Limit Remaining/i.test(await run('agy',['usage']))&&pickGemini(await models({provider:'gemini'})),
   chatgpt:async()=>await oauth()&&{},
   // A local server is only known from a seat the user configured in some room.
   local:async()=>{
     for(const p of peers.filter(p=>p.runtime==='local')){
       const served=await local(p.port).catch(()=>null)
       if(served?.data?.some(m=>m.id===p.model))return {model:p.model,port:p.port}
     }
   }
 }
 const found=await Promise.all(Object.entries(probes).map(async([provider,probe])=>{
   try{const x=await probe();return x?{provider,...x}:null}catch{return null}
 }))
 return found.filter(Boolean)
}
