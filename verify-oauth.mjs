import {connection,validate} from './src/oauth.mjs'
import {generateKeyPairSync,sign,createHash} from 'node:crypto'
import {mkdtempSync,rmSync,statSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import assert from 'node:assert/strict'
const dir=mkdtempSync(join(tmpdir(),'rt-auth-'))
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048})
const keys=[{...publicKey.export({format:'jwk'}),kid:'k'}]
let q,refresh=0,revoked=false
const enc=o=>Buffer.from(JSON.stringify(o)).toString('base64url')
const iss='https://auth.openai.com'
async function mock(url,{body,headers}){
 if(url.endsWith('openid-configuration'))return Response.json({jwks_uri:iss+'/keys',revocation_endpoint:iss+'/revoke'})
 if(url.endsWith('keys'))return Response.json({keys})
 if(url.endsWith('revoke')){revoked=true;return new Response('')}
 if(url.endsWith('/token')){
   if(body.get('grant_type')==='refresh_token'){
     refresh++
     return Response.json({access_token:'access2',expires_in:3600,refresh_token:'new'})
   }
   assert.equal(body.get('client_id'),'registered')
   assert.equal(body.get('redirect_uri'),q.get('redirect_uri'))
   assert.equal(createHash('sha256').update(body.get('code_verifier')).digest('base64url'),q.get('code_challenge'))
   const base=enc({alg:'RS256',kid:'k'})+'.'+enc({nonce:q.get('nonce'),iss,aud:'registered',sub:'test',exp:Date.now()/1000+3600})
   const id_token=base+'.'+sign('RSA-SHA256',Buffer.from(base),privateKey).toString('base64url')
   assert.throws(()=>validate(id_token,keys,'registered','wrong'))
   return Response.json({id_token,access_token:'access',expires_in:5,refresh_token:'refresh',scope:q.get('scope')})
 }
 assert.equal(headers.Authorization,'Bearer access2')
 if(url.endsWith('/models'))return Response.json({models:[{slug:'test',visibility:'list',supported_reasoning_levels:[{effort:'high'}]}]})
 const b=JSON.parse(body)
 if(b.input[0].content==='effort')assert.deepEqual(b.reasoning,{effort:'high'})
 else assert.equal('reasoning' in b,false)
 assert.equal(b.store,false);assert.equal(b.stream,true)
 return new Response('data: {"type":"response.output_text.delta","delta":"ok"}\n\ndata: {"type":"response.completed"}\n\n')
}
import {EventEmitter} from 'node:events'
let handler
const real=process.argv.includes('--loopback')
function mockServer(fn){
 handler=fn
 return Object.assign(new EventEmitter(),{
   listen(){queueMicrotask(()=>this.emit('listening'))},
   address(){return {port:12345}},
   close(){},closeAllConnections(){}
 })
}
function send(cb){
 if(real)return fetch(cb)
 const res={status:200,setHeader(){},writeHead(s){this.status=s},end(){}}
 handler({url:cb.pathname+cb.search},res)
 return res
}
const c=connection(dir,mock,real?undefined:mockServer)
try{
 await c.login(async url=>{
   q=new URL(url).searchParams
   const cb=new URL(q.get('redirect_uri'))
   cb.search=new URLSearchParams({state:'invalid',code:'x'})
   assert.equal((await send(cb)).status,400)
   cb.search=new URLSearchParams({state:q.get('state'),code:'x',client_id:'registered'})
   assert.equal((await send(cb)).status,200)
 })
 // Windows has no POSIX mode bits; the file sits in the user's profile.
 if(process.platform!=='win32')assert.equal(statSync(join(dir,'session.json')).mode&0o777,0o600)
 await Promise.all([c.models(),c.models()])
 assert.equal(refresh,1)
 assert.equal(await c.respond('test','a','b',new AbortController().signal),'ok')
 assert.deepEqual((await c.models())[0].supported_reasoning_levels,['high'])
 assert.equal(await c.respond('test','a','effort',new AbortController().signal,'high'),'ok')
 await c.logout()
 assert.ok(revoked)
 await assert.rejects(c.models())
 console.log('PASS callback, state, PKCE, signed ID, nonce, file mode, concurrent refresh, models, SSE, logout')
}finally{rmSync(dir,{recursive:true,force:true})}
