import {advertised} from './effort.mjs'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {readFile} from 'node:fs/promises'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {connection} from './oauth.mjs'
import {localPort,modelPattern} from './profiles.mjs'
import {resolveCommand,searchPath,withEnv} from './platform.mjs'
export async function localAPI(port,body,signal,http=fetch){
 const url='http://127.0.0.1:'+localPort(port)+'/v1/'+(body?'chat/completions':'models')
 const timeout=AbortSignal.timeout(body?150000:8000)
 const r=await http(url,{redirect:'error',signal:signal?AbortSignal.any([signal,timeout]):timeout,
   ...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})})
 if(!r.ok)throw Error('本机模型服务返回 HTTP '+r.status)
 return r.json()
}
export async function localReply(p,system,input,signal,http){
 const data=await localAPI(p.port,{model:p.model,...(p.effort?{reasoning_effort:p.effort}:{}),stream:false,messages:[{role:'system',content:system},{role:'user',content:input}]},signal,http)
 const text=data.choices?.[0]?.message?.content
 if(typeof text!=='string'||!text.trim())throw Error('本机模型未返回文本')
 return text
}
export async function catalog({provider,port},opts={}){
 let raw,source,entries=[]
 if(provider==='chatgpt'){
   entries=await (opts.oauth??connection()).models()
   raw=entries.map(m=>m.slug)
   source='ChatGPT 账号可见模型'
 }else if(provider==='codex'){
   const dir=process.env.CODEX_HOME||join(homedir(),'.codex')
   const data=opts.cache??JSON.parse(await readFile(join(dir,'models_cache.json'),'utf8'))
   entries=data.models.filter(m=>m.visibility==='list')
   raw=entries.map(m=>m.slug)
   source='Codex 本机缓存'
 }else if(provider==='claude'){
   raw=['opus','sonnet','haiku']
   source='Claude CLI 别名，实际权限以账号为准'
 }else if(provider==='gemini'){
   const path=searchPath(),[file,args]=opts.agy?[]:resolveCommand('agy',['models'],path)
   const out=opts.agy??(await promisify(execFile)(file,args,{timeout:12000,windowsHide:true,env:withEnv(process.env,{PATH:path})})).stdout
   raw=out.replace(/\x1b\[[\d;?]*[A-Za-z]/g,'').split(/[\r\n]+/)
     .map(line=>line.replace(/^[\s*\-•‣⁃∙⋅·●○◦◉◎▪▫■□▸▹►▻▶▷◆◇❯›»>+–—✓✔→]+/,'').split(/\s+/)[0])
     .filter(x=>/^(gemini|claude|gpt|models\/)[-\w./]*$/i.test(x))
   source='agy models'
 }else if(provider==='local'){
   raw=(await localAPI(port,null,null,opts.http)).data.map(x=>x.id)
   source='本机 /v1/models'
 }else throw Error('未知模型入口')
 const ids=[...new Set(raw.filter(x=>typeof x==='string'&&modelPattern.test(x)))].slice(0,200)
 if(!ids.length)throw Error('没有可选模型')
 const efforts=Object.fromEntries(entries.filter(m=>ids.includes(m.slug)&&advertised(m)!==undefined).map(m=>[m.slug,advertised(m)]))
 return {ids,source,efforts}
}
