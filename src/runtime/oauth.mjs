import {advertised} from './effort.mjs'
import {randomUUID,randomBytes,createHash,createPublicKey,verify} from 'node:crypto'
import {mkdirSync,readFileSync,writeFileSync,renameSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {setTimeout as delay} from 'node:timers/promises'
import {dataDir} from '../data-dir.mjs'

const issuer='https://auth.openai.com',resource='https://api.openai.com/v1'
const quotaCodes=new Set([
 'rate_limit','rate_limit_exceeded','rate_limit_reached','too_many_requests',
 'insufficient_quota','quota_exceeded','quota_exhausted','resource_exhausted',
 'usage_limit','usage_limit_reached','usage_limit_exceeded'
])
const random=()=>randomBytes(32).toString('base64url')
const decode=s=>JSON.parse(Buffer.from(s,'base64url'))
const check=(v,msg)=>{if(!v)throw Error(msg)}
export function validate(jwt,keys,client,nonce){
 const parts=jwt.split('.'),[h,p,s]=parts
 const header=decode(h),key=keys.find(k=>k.kid===header.kid&&k.kty==='RSA')
 check(parts.length===3&&header.alg==='RS256'&&key&&verify('RSA-SHA256',Buffer.from(h+'.'+p),createPublicKey({key,format:'jwk'}),Buffer.from(s,'base64url')),'ID token 签名无效')
 const c=decode(p)
 check(c.iss===issuer&&[c.aud].flat().includes(client)&&(!c.azp||c.azp===client)&&Number.isFinite(c.exp)&&c.exp>Date.now()/1000&&c.sub&&(!nonce||nonce===c.nonce),'ID token 身份验证失败')
 return c.sub
}
export function connection(dir=join(dataDir(),'oauth'),http=(...a)=>fetch(...a),listen=createServer){
 const path=join(dir,'session.json')
 function read(){
   try{return JSON.parse(readFileSync(path,'utf8'))}catch(e){if(e.code==='ENOENT')return {};throw e}
 }
 function save(data){
   const tmp=path+'.'+random()
   writeFileSync(tmp,JSON.stringify(data),{mode:0o600,flag:'wx'})
   renameSync(tmp,path)
 }
 async function locked(fn){
   mkdirSync(dir,{recursive:true,mode:0o700})
   const lock=path+'.lock'
   for(let i=0;;i++){
     try{mkdirSync(lock);break}catch(e){if(e.code!=='EEXIST'||i>100)throw Error('OAuth 会话被占用，请稍后重试');await delay(150)}
   }
   try{return await fn(read())}finally{rmSync(lock,{recursive:true,force:true})}
 }
 async function request(url,opts={},signal){
   const r=await http(url,{redirect:'error',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(20000)]):AbortSignal.timeout(20000),...opts})
   if(r.status===429){
     const rawHeader=typeof r.headers?.get==='function'?(r.headers.get('retry-after')??r.headers.get('Retry-After')):r.headers?.['retry-after']??r.headers?.['Retry-After']
     const retryAfter=rawHeader!=null?String(rawHeader).trim():''
     let body=''
     try{if(typeof r.text==='function')body=(await r.text()).slice(0,2000)}catch{}
     const diagnostic=[retryAfter?'retry-after: '+retryAfter:'',body].filter(Boolean).join('\n').slice(0,4000)
     throw Object.assign(Error('ChatGPT 额度耗尽或限流'),{code:'QUOTA',provider:'chatgpt',model:null,diagnostic})
   }
   check(r.ok,'ChatGPT HTTP '+r.status+'，请检查登录与额度')
   return r
 }
 async function endpoint(name,signal){
   const config=await (await request(issuer+'/.well-known/openid-configuration',{},signal)).json()
   const url=new URL(config[name])
   check(url.origin===issuer,'无效 OpenID 地址')
   return url.href
 }
 async function exchange(a,params,nonce,signal){
   signal?.throwIfAborted()
   const body=new URLSearchParams({...params,client_id:a.client_id,resource})
   const t=await (await request(issuer+'/api/accounts/oauth/token',{method:'POST',body},signal)).json()
   const scope=t.scope??(nonce?'':a.scope)
   check(scope.split(' ').includes('chatgpt.tokens.use.direct'),'未授予 ChatGPT 订阅使用权限')
   let sub=a.sub
   if(nonce||t.id_token){
     const {keys}=await (await request(await endpoint('jwks_uri',signal),{},signal)).json()
     sub=validate(t.id_token,keys,a.client_id,nonce)
     check(!a.sub||a.sub===sub,'授权账户已改变')
   }
   check(t.access_token&&sub&&(t.refresh_token||a.refresh_token)&&Number(t.expires_in)>0,'授权响应不完整')
   signal?.throwIfAborted()
   save({...a,sub,scope,refresh_token:t.refresh_token||a.refresh_token,access_token:t.access_token,expires:Date.now()+1000*t.expires_in})
   return t.access_token
 }
 async function login(open,signal,onCallback=()=>{}){
     const a=await locked(async record=>{
       signal?.throwIfAborted()
       if(!record.host){record.host='urn:uuid:'+randomUUID();save(record)}
       return record
     })
     signal?.throwIfAborted()
     const nonce=random(),state=random(),verifier=random()
     let done,fail
     const callback=new Promise((yes,no)=>{done=yes;fail=no})
     const server=listen((req,res)=>{
       const u=new URL('http://127.0.0.1'+req.url),q=u.searchParams
       res.setHeader('Cache-Control','no-store')
       if(u.pathname!=='/auth/callback'||q.get('state')!==state){res.writeHead(400);res.end('Invalid request');return}
       res.setHeader('Content-Type','text/plain; charset=utf-8')
       res.end(q.has('error')||!q.get('code')
         ?'授权未完成。可以关闭此页，返回 Orca → 圆桌 → 成员重试。'
         :'已收到授权回调。可以关闭此页，无需等待跳转。请返回 Orca → 圆桌 → 成员，选择模型并点击「添加并启动」。')
       if(q.has('error')||!q.get('code'))fail(Error('授权已取消'))
       else done(q)
     })
     const cancel=()=>fail(Error('授权已取消'))
     let timer
     try{
       server.listen(0,'127.0.0.1')
       await once(server,'listening')
       const redirect_uri='http://127.0.0.1:'+server.address().port+'/auth/callback'
       const query=new URLSearchParams({client_id:a.client_id||'dynamic_agent_client',...(!a.client_id?{agent_name_hint:'Roundtable'}:{}),ext_agent_host_id:a.host,response_type:'code',redirect_uri,scope:'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct',resource,state,nonce,code_challenge_method:'S256',code_challenge:createHash('sha256').update(verifier).digest('base64url')})
       signal?.throwIfAborted()
       signal?.addEventListener('abort',cancel,{once:true})
       timer=setTimeout(()=>fail(Error('授权超时')),180000)
       const [q]=await Promise.all([callback,open(issuer+'/api/accounts/authorize?'+query)])
       onCallback()
       const id=q.get('client_id')||a.client_id
       check(id&&id!=='dynamic_agent_client'&&(!a.client_id||id===a.client_id),'注册 ID 不匹配')
       await locked(async current=>{
         signal?.throwIfAborted()
         check(current.host===a.host&&current.client_id===a.client_id&&current.refresh_token===a.refresh_token,'登录状态已改变，请重试')
         await exchange({...current,client_id:id},{grant_type:'authorization_code',code:q.get('code'),code_verifier:verifier,redirect_uri},nonce,signal)
       })
     }finally{
       signal?.removeEventListener('abort',cancel)
       clearTimeout(timer);server.close();server.closeAllConnections()
     }
 }
 async function auth(){
   const token=await locked(async a=>{
     check(a.refresh_token,'请在成员页登录 ChatGPT，或运行 node scripts/chatgpt.mjs login')
     return a.expires>Date.now()+90000?a.access_token:exchange(a,{grant_type:'refresh_token',refresh_token:a.refresh_token})
   })
   return {Authorization:'Bearer '+token}
 }
 async function models(){
   const r=await request(resource+'/models',{headers:await auth()})
   return (await r.json()).models.filter(m=>m.visibility==='list').map(m=>({slug:m.slug,display_name:m.display_name,supported_reasoning_levels:advertised(m)}))
 }
 async function respond(model,instructions,input,signal,effort){
   let r
   try{
     r=await request(resource+'/responses',{method:'POST',headers:{...await auth(),'Content-Type':'application/json'},signal:signal?AbortSignal.any([signal,AbortSignal.timeout(150000)]):AbortSignal.timeout(150000),body:JSON.stringify({model,...(effort?{reasoning:{effort}}:{}),instructions,input:[{role:'user',content:input}],store:false,stream:true})})
   }catch(e){
     if(e?.code==='QUOTA'&&!e.model)e.model=model||null
     throw e
   }
   let buf='',out=''
   for await(const part of r.body.pipeThrough(new TextDecoderStream())){
     const lines=(buf+part).split('\n');buf=lines.pop()
     for(const line of lines){
       if(!line.startsWith('data:'))continue
       const e=JSON.parse(line.slice(5))
       if(e.type==='response.output_text.delta')out+=e.delta
       if(e.type==='response.completed')return out||e.response?.output?.flatMap(x=>x.content??[]).map(x=>x.text??'').join('')
       if(e.type==='error'||e.type==='response.failed'){
         const code=e.error?.code??e.response?.error?.code??e.code
         if(typeof code==='string'&&quotaCodes.has(code.toLowerCase())){
           const bytes=Buffer.from(JSON.stringify(e))
           let end=Math.min(4000,bytes.length)
           while((bytes[end]&0xc0)===0x80)end--
           throw Object.assign(Error('ChatGPT 额度耗尽或限流'),{code:'QUOTA',provider:'chatgpt',model:model||null,diagnostic:bytes.toString('utf8',0,end)})
         }
         throw Error('ChatGPT 推理失败')
       }
       if(e.type==='response.incomplete')throw Error('ChatGPT 推理失败')
     }
   }
   throw Error('ChatGPT 流未完成')
 }
 const logout=()=>locked(async a=>{
   if(a.refresh_token)await request(await endpoint('revocation_endpoint'),{method:'POST',body:new URLSearchParams({token:a.refresh_token,token_type_hint:'refresh_token',client_id:a.client_id})})
   save({host:a.host,client_id:a.client_id,sub:a.sub})
 })
 return {login,logout,models,respond,authorized:()=>!!read().refresh_token}
}
