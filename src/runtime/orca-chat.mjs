import {execFile} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {promisify} from 'node:util'
import {orcaCommand} from '../platform.mjs'
const exec=promisify(execFile)
async function call(args,signal){
 try{
   const [bin,argv,env]=orcaCommand(['agent',...args,'--json'])
   const {stdout}=await exec(bin,argv,{env,signal,timeout:160000,maxBuffer:4*1024*1024,windowsHide:true})
   const data=JSON.parse(stdout)
   if(data.ok)return data.result
 }catch{}
 throw Error('Orca '+args[0]+' 未成功，请检查会话，重试前确认消息是否已送达')
}
function* values(x){
 if(typeof x==='string')yield x
 else if(x&&typeof x==='object')for(const v of Object.values(x))yield* values(v)
}
export async function chat(session,system,input,signal,invoke=call){
 const id='orca_session_id:'+session
 const info=await invoke(['show',id],signal)
 const fields=[...values(info)]
 if(!fields.includes('chat')||!fields.some(v=>/^(antigravity|agy)$/i.test(v)))throw Error('请绑定一个已打开的 Antigravity Chat')
 const tag='RT-'+randomUUID()
 const text=system+'\n本轮请在 JSON 对象中额外加入字段 receipt，其值为 '+tag+'。不要调用工具。\n'+input
 const send=await invoke(['send',id,text],signal)
 if(!send?.requestId)throw Error('Orca 未返回回执，请检查会话')
 const wait=await invoke(['wait',send.requestId,'--timeout','150'],signal)
 if(![...values(wait)].includes('success'))throw Error('Orca 未确认本轮成功')
 const entries=await invoke(['read',id,'--limit','12'],signal)
 for(const value of values(entries)){
   if(!value.includes(tag)||value===text)continue
   try{
     const obj=JSON.parse(value.trim().replace(/^\x60{3}(?:json)?\s*/i,'').replace(/\s*\x60{3}$/,''))
     if(obj.receipt===tag)return JSON.stringify(obj)
   }catch{}
 }
 throw Error('未找到匹配本次回执的 JSON 回答')
}
