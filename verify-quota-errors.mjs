import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {delimiter,dirname,join} from 'node:path'
import test from 'node:test'
import {agyResult} from './src/agy.mjs'
import {connection} from './src/oauth.mjs'
import {cliFailure,researchCall} from './src/runtime.mjs'
import {fakeCli,removeTree} from './tests/fixtures.mjs'

async function withFakePath(fn){
 const dir=mkdtempSync(join(tmpdir(),'rt-quota-cli-'))
 const key=Object.keys(process.env).find(k=>k.toUpperCase()==='PATH')??'PATH'
 const prev=process.env[key]
 process.env[key]=[dir,dirname(process.execPath),prev].filter(Boolean).join(delimiter)
 try{return await fn(dir)}
 finally{
   if(prev===undefined)delete process.env[key]
   else process.env[key]=prev
   await removeTree(dir)
 }
}

test('claude quota error carries QUOTA tag, provider, model and 4000-byte tail diagnostic',async()=>{
 await withFakePath(async dir=>{
   fakeCli(dir,'claude',`
     process.stderr.write('HEAD_'+'x'.repeat(4200)+'\\nClaude AI usage limit reached · resets 5pm\\n')
     process.exit(1)
   `)
   await assert.rejects(
     ()=>researchCall({runtime:'claude',model:'claude-sonnet-4-6'},'sys','hello'),
     err=>{
       assert.equal(err.code,'QUOTA')
       assert.equal(err.provider,'claude')
       assert.equal(err.model,'claude-sonnet-4-6')
       assert.equal(err.message,'claude 额度耗尽或限流')
       assert.ok(err.message.includes('额度'))
       assert.equal(Buffer.byteLength(err.diagnostic),4000)
       assert.ok(!err.diagnostic.includes('HEAD_'))
       assert.ok(err.diagnostic.includes('Claude AI usage limit reached · resets 5pm'))
       return true
     }
   )
 })
})

test('Codex ignores echoed prompts and code but recognizes a final usage limit on either stream',async()=>{
 await withFakePath(async dir=>{
   const call=(stderr,stdout='')=>{
     fakeCli(dir,'codex',`process.stderr.write(${JSON.stringify(stderr)});process.stdout.write(${JSON.stringify(stdout)});process.exitCode=1`)
     return researchCall({runtime:'codex'},'sys','hello')
   }
   const echo='src/quota.mjs 429 rate limit\n'+'output\n'.repeat(40)
   for(const stderr of [echo+'login failed','src/quota.mjs\nconst n=429\ninvalid model','quota\nsandbox denied']){
     await assert.rejects(call(stderr),e=>!e.code&&e.message.includes('调用失败'))
   }
   await assert.rejects(call(echo+'usage limit','文'.repeat(2000)),e=>
     e.code==='QUOTA'&&!e.diagnostic.includes('rate limit')&&e.diagnostic.includes('usage limit')&&
     e.diagnostic.endsWith('文')&&!e.diagnostic.includes('�')&&Buffer.byteLength(e.diagnostic)<=8000)
   await assert.rejects(call('error',echo+'usage limit'),e=>e.code==='QUOTA'&&!e.diagnostic.includes('rate limit'))
 })
})

test('CLI quota context and combined UTF-8 diagnostic budget',()=>{
 for(const msg of ['insufficient_quota','quota exceeded','quota exhausted','exceeded your current quota','HTTP 429','status 429','429 Too Many Requests','Too Many Requests','RESOURCE_EXHAUSTED','rate limit']){
   assert.equal(cliFailure('codex','error',msg).code,'QUOTA',msg)
 }
 const err=cliFailure('codex','文'.repeat(3000)+' usage limit','文'.repeat(3000))
 assert.equal(err.code,'QUOTA')
 assert.ok(Buffer.byteLength(err.diagnostic)<=8000)
 assert.ok(!err.diagnostic.includes('�'))
 assert.ok(err.diagnostic.includes('usage limit\n文'))
})

test('codex quota error combines stderr and stdout and supports nullable model',async()=>{
 await withFakePath(async dir=>{
   fakeCli(dir,'codex',`
     process.stderr.write('HTTP 429')
     process.stdout.write('You hit your rate limit, try again in 45 minutes\\n')
     process.exit(1)
   `)
   await assert.rejects(
     ()=>researchCall({runtime:'codex',model:'gpt-5.2-codex'},'sys','hello'),
     err=>{
       assert.equal(err.code,'QUOTA')
       assert.equal(err.provider,'codex')
       assert.equal(err.model,'gpt-5.2-codex')
       assert.equal(err.message,'codex 额度耗尽或限流')
       assert.ok(err.message.includes('额度'))
       assert.ok(err.diagnostic.includes('HTTP 429'))
       assert.ok(err.diagnostic.includes('try again in 45 minutes'))
       return true
     }
   )
   await assert.rejects(
     ()=>researchCall({runtime:'codex'},'sys','hello'),
     err=>{
       assert.equal(err.code,'QUOTA')
       assert.equal(err.provider,'codex')
       assert.equal(err.model,null)
       return true
     }
   )
 })
})

test('agy quota error preserves message and attaches QUOTA metadata and model',async()=>{
 await withFakePath(async dir=>{
   fakeCli(dir,'agy',`
     const fs=require('node:fs')
     const idx=process.argv.indexOf('--log-file')
     if(idx>=0&&process.argv[idx+1]){
       fs.writeFileSync(process.argv[idx+1],'EARLY_'+'y'.repeat(4200)+'\\nError: RESOURCE_EXHAUSTED: quota exceeded\\n')
     }
     process.stderr.write('agy request failed')
     process.exit(1)
   `)
   await assert.rejects(
     ()=>researchCall({runtime:'agy',model:'gemini-2.5-pro'},'sys','hello'),
     err=>{
       assert.equal(err.code,'QUOTA')
       assert.equal(err.provider,'agy')
       assert.equal(err.model,'gemini-2.5-pro')
       assert.equal(err.message,'agy 服务限流或额度不足，请稍后重试')
       assert.ok(err.message.includes('额度'))
       assert.equal(err.diagnostic.length,4000)
       assert.ok(!err.diagnostic.includes('EARLY_'))
       assert.ok(err.diagnostic.includes('RESOURCE_EXHAUSTED: quota exceeded'))
       return true
     }
   )
 })
 for(const sample of ['Quota exceeded for quota metric','429 Too Many Requests']){
   assert.throws(
     ()=>agyResult({out:'',stderr:sample,err:Error('exit 1'),log:''}),
     err=>{
       assert.equal(err.code,'QUOTA')
       assert.equal(err.provider,'agy')
       assert.equal(err.message,'agy 服务限流或额度不足，请稍后重试')
       assert.ok(err.diagnostic.includes(sample))
       return true
     }
   )
 }
})

test('non-quota CLI failures and normal quota-mentioning replies keep original behavior',async()=>{
 await withFakePath(async dir=>{
   fakeCli(dir,'claude',`
     process.stderr.write('Error: Invalid authentication credentials\\n')
     process.exit(1)
   `)
   fakeCli(dir,'codex',`
     process.stderr.write('Fatal: unknown option --invalid\\n')
     process.exit(1)
   `)
   fakeCli(dir,'agy',`
     process.stderr.write('UNAUTHENTICATED: not logged in\\n')
     process.exit(1)
   `)
   await assert.rejects(
     ()=>researchCall({runtime:'claude',model:'claude-sonnet-4-6'},'sys','hello'),
     err=>err.message==='claude 调用失败，请检查本机登录、模型和权限'&&err.code===undefined
   )
   await assert.rejects(
     ()=>researchCall({runtime:'codex',model:'gpt-5.2-codex'},'sys','hello'),
     err=>err.message==='codex 调用失败，请检查本机登录、模型和权限'&&err.code===undefined
   )
   await assert.rejects(
     ()=>researchCall({runtime:'agy',model:'gemini-2.5-pro'},'sys','hello'),
     err=>err.message==='agy 登录失效，请检查 agy login'&&err.code===undefined
   )

   fakeCli(dir,'claude',`
     process.stdout.write('{"op":"say","body":"handle 429 quota exceeded and RESOURCE_EXHAUSTED"}')
   `)
   const reply=await researchCall({runtime:'claude',model:'claude-sonnet-4-6'},'sys','hello')
   assert.ok(reply.includes('RESOURCE_EXHAUSTED'))
 })
})

test('agy stdout mentioning RESOURCE_EXHAUSTED is not misclassified as QUOTA when stderr and log are normal',async()=>{
 await withFakePath(async dir=>{
   fakeCli(dir,'agy',`
     const fs=require('node:fs')
     const idx=process.argv.indexOf('--log-file')
     if(idx>=0&&process.argv[idx+1])fs.writeFileSync(process.argv[idx+1],'INFO completed normally\\n')
     process.stdout.write('{"op":"say","body":"discussing RESOURCE_EXHAUSTED, quota exceeded, too many requests"}')
   `)
   const okReply=await researchCall({runtime:'agy',model:'gemini-2.5-pro'},'sys','hello')
   assert.ok(okReply.includes('RESOURCE_EXHAUSTED'))

   fakeCli(dir,'agy',`
     const fs=require('node:fs')
     const idx=process.argv.indexOf('--log-file')
     if(idx>=0&&process.argv[idx+1])fs.writeFileSync(process.argv[idx+1],'ERROR unexpected tool failure\\n')
     process.stderr.write('agy exited unexpectedly\\n')
     process.stdout.write('partial output mentioning RESOURCE_EXHAUSTED, quota exceeded, and too many requests\\n')
     process.exit(1)
   `)
   await assert.rejects(
     ()=>researchCall({runtime:'agy',model:'gemini-2.5-pro'},'sys','hello'),
     err=>err.message==='agy 调用失败，请检查本机登录、模型和权限'&&err.code===undefined
   )
 })
 assert.throws(
   ()=>agyResult({out:'RESOURCE_EXHAUSTED and too many requests',stderr:'plain failure',err:Error('exit 1'),log:''}),
   err=>err.message==='agy 调用失败，请检查本机登录、模型和权限'&&err.code===undefined
 )
})

test('codex and claude generic network try-again or bare resets errors are not QUOTA, while timed resets/try-again remain QUOTA',async()=>{
 await withFakePath(async dir=>{
   for(const runtime of ['codex','claude']){
     fakeCli(dir,runtime,`
       process.stderr.write('network error, please try again\\n')
       process.exit(1)
     `)
     await assert.rejects(
       ()=>researchCall({runtime,model:'test-model'},'sys','hello'),
       err=>err.message===runtime+' 调用失败，请检查本机登录、模型和权限'&&err.code===undefined
     )
     fakeCli(dir,runtime,`
       process.stderr.write('TCP connection resets during handshake\\n')
       process.exit(1)
     `)
     await assert.rejects(
       ()=>researchCall({runtime,model:'test-model'},'sys','hello'),
       err=>err.message===runtime+' 调用失败，请检查本机登录、模型和权限'&&err.code===undefined
     )
   }
   fakeCli(dir,'codex',`
     process.stderr.write('Request throttled, please try again at 17:30\\n')
     process.exit(1)
   `)
   await assert.rejects(
     ()=>researchCall({runtime:'codex',model:'gpt-5.2-codex'},'sys','hello'),
     err=>err.code==='QUOTA'&&err.provider==='codex'
   )
   fakeCli(dir,'claude',`
     process.stderr.write('You hit your limit · resets tomorrow\\n')
     process.exit(1)
   `)
   await assert.rejects(
     ()=>researchCall({runtime:'claude',model:'claude-sonnet-4-6'},'sys','hello'),
     err=>err.code==='QUOTA'&&err.provider==='claude'
   )
 })
})

test('CLI and agy timeout errors carry code TIMEOUT while preserving original messages',async()=>{
 const prevTimeout=process.env.ROUNDTABLE_CLI_TIMEOUT_MS
 process.env.ROUNDTABLE_CLI_TIMEOUT_MS='25'
 try{
   await withFakePath(async dir=>{
     for(const runtime of ['codex','claude']){
       fakeCli(dir,runtime,`setTimeout(()=>{},5000)`)
       await assert.rejects(
         ()=>researchCall({runtime,model:'test-model'},'sys','hello'),
         err=>err.code==='TIMEOUT'&&err.message===runtime+' 超时'
       )
     }
     fakeCli(dir,'agy',`setTimeout(()=>{},5000)`)
     await assert.rejects(
       ()=>researchCall({runtime:'agy',model:'gemini-2.5-pro'},'sys','hello'),
       err=>err.code==='TIMEOUT'&&err.message==='agy 超时或输出过大，请缩小任务范围'
     )
   })
 }finally{
   if(prevTimeout===undefined)delete process.env.ROUNDTABLE_CLI_TIMEOUT_MS
   else process.env.ROUNDTABLE_CLI_TIMEOUT_MS=prevTimeout
 }
 assert.throws(
   ()=>agyResult({out:'',stderr:'',err:Object.assign(Error('killed'),{killed:true}),log:''}),
   err=>err.code==='TIMEOUT'&&err.message==='agy 超时或输出过大，请缩小任务范围'
 )
 assert.throws(
   ()=>agyResult({out:'',stderr:'',err:Object.assign(Error('maxBuffer'),{code:'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'}),log:''}),
   err=>err.code===undefined&&err.message==='agy 超时或输出过大，请缩小任务范围'
 )
})

test('OAuth stream quota codes preserve event diagnostics and other errors stay generic',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'rt-quota-stream-'))
 try{
   writeFileSync(join(dir,'session.json'),JSON.stringify({refresh_token:'fake',access_token:'fake',expires:Date.now()+3600000}))
   const send=event=>connection(dir,async()=>new Response('data: '+JSON.stringify(event)+'\n\n')).respond('gpt-5','sys','hello')
   for(const event of [
     {type:'error',error:{code:'rate_limit_exceeded'}},
     {type:'response.failed',response:{error:{code:'insufficient_quota'}}},
     {type:'error',error:{code:'usage_limit',resets_in_seconds:90}},
     {type:'response.failed',response:{error:{code:'usage_limit_reached',message:'文'.repeat(2000)}}}
   ]){
     await assert.rejects(send(event),e=>{
       assert.equal(e.code,'QUOTA')
       assert.equal(e.provider,'chatgpt')
       assert.equal(e.model,'gpt-5')
       const json=JSON.stringify(event)
       assert.ok(json.startsWith(e.diagnostic))
       assert.ok(Buffer.byteLength(e.diagnostic)<=4000)
       assert.ok(Buffer.byteLength(e.diagnostic)>=Math.min(3997,Buffer.byteLength(json)))
       return true
     })
   }
   for(const type of ['error','response.failed','response.incomplete']){
     await assert.rejects(send({type,error:{code:'invalid_model'}}),e=>!e.code&&e.message==='ChatGPT 推理失败')
   }
 }finally{await removeTree(dir)}
})

test('oauth 429 throws QUOTA with retry-after and 2000-char body; other HTTP statuses stay unchanged',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'rt-quota-oauth-'))
 try{
   writeFileSync(join(dir,'session.json'),JSON.stringify({
     host:'urn:uuid:00000000-0000-4000-8000-000000000000',
     client_id:'client-test',
     sub:'user-test',
     scope:'openid chatgpt.tokens.use.direct',
     refresh_token:'rt-token',
     access_token:'at-token',
     expires:Date.now()+3600000
   }))
   const longBody='{"error":{"message":"Too many requests"}}_'+'Z'.repeat(2500)
   let status=429
   const conn=connection(dir,async()=>status===429
     ?new Response(longBody,{status:429,headers:{'retry-after':'120'}})
     :new Response('upstream failure',{status})
   )

   await assert.rejects(
     ()=>conn.respond('gpt-5','sys','hello',new AbortController().signal),
     err=>{
       assert.equal(err.code,'QUOTA')
       assert.equal(err.provider,'chatgpt')
       assert.equal(err.model,'gpt-5')
       assert.equal(err.message,'ChatGPT 额度耗尽或限流')
       assert.ok(err.message.includes('额度'))
       assert.ok(err.diagnostic.includes('retry-after: 120'))
       const lines=err.diagnostic.split('\n')
       assert.equal(lines[0],'retry-after: 120')
       assert.equal(lines[1],longBody.slice(0,2000))
       assert.equal(lines[1].length,2000)
       return true
     }
   )

   await assert.rejects(
     ()=>conn.models(),
     err=>err.code==='QUOTA'&&err.provider==='chatgpt'&&err.model===null&&err.message==='ChatGPT 额度耗尽或限流'
   )

   status=500
   await assert.rejects(
     ()=>conn.respond('gpt-5','sys','hello',new AbortController().signal),
     err=>err.message==='ChatGPT HTTP 500，请检查登录与额度'&&err.code===undefined
   )
   status=401
   await assert.rejects(
     ()=>conn.models(),
     err=>err.message==='ChatGPT HTTP 401，请检查登录与额度'&&err.code===undefined
   )
 }finally{
   await removeTree(dir)
 }
})
