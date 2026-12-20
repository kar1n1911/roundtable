import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {delimiter,dirname,join} from 'node:path'
import test from 'node:test'
import {agyResult} from './src/agy.mjs'
import {connection} from './src/oauth.mjs'
import {researchCall} from './src/runtime.mjs'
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

test('claude quota error carries QUOTA tag, provider, model and 4000-char tail diagnostic',async()=>{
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
       assert.equal(err.diagnostic.length,4000)
       assert.ok(!err.diagnostic.includes('HEAD_'))
       assert.ok(err.diagnostic.includes('Claude AI usage limit reached · resets 5pm'))
       return true
     }
   )
 })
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
