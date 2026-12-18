import {signin} from './src/signin.mjs'
import {connection} from './src/oauth.mjs'
import {mkdtempSync,rmSync,existsSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {setTimeout as delay} from 'node:timers/promises'
import assert from 'node:assert/strict'
const dir=mkdtempSync(join(tmpdir(),'rt-signin-'))
const file=join(dir,'session.json')
const urls=[]
let error=false
const api=connection(dir,async (url,{headers})=>{
 assert.equal(headers.Authorization,'Bearer test-secret')
 return Response.json({models:[]})
})
const auth=signin(api,url=>{
 if(error)throw Error('sensitive-url-'+url)
 urls.push(new URL(url))
})
async function until(cond){
 for(let i=0;i<100;i++){if(cond())return;await delay(10)}
 throw Error('timeout')
}
const status=()=>auth.request('status')
try{
 assert.deepEqual(status(),{authorized:false,pending:false,notice:''})
 auth.request('login');auth.request('login')
 await until(()=>urls.length)
 assert.equal(urls.length,1)
 assert.equal(urls[0].origin,'https://auth.openai.com')
 assert.equal(existsSync(file+'.lock'),false)
 const callback=new URL(urls[0].searchParams.get('redirect_uri'))
 assert.equal((await auth.request('cancel')).notice,'授权已取消')
 await assert.rejects(fetch(callback))
 assert.equal(status().authorized,false)
 error=true;auth.request('login')
 await until(()=>!status().pending)
 assert.ok(!JSON.stringify(status()).includes('sensitive-url'))
 error=false
 const host=JSON.parse(readFileSync(file,'utf8')).host
 const record={host,sub:'old',client_id:'registered',access_token:'test-secret',refresh_token:'private-refresh',expires:Date.now()+3600000}
 writeFileSync(file,JSON.stringify(record))
 auth.request('login')
 await until(()=>urls.length===2)
 await api.models()
 assert.equal(status().authorized,true)
 const denied=new URL(urls[1].searchParams.get('redirect_uri'))
 denied.search=new URLSearchParams({error:'access_denied',state:urls[1].searchParams.get('state')})
 await fetch(denied)
 await until(()=>!status().pending)
 assert.deepEqual(status(),{pending:false,authorized:true,notice:'授权已取消'})
 assert.deepEqual(JSON.parse(readFileSync(file,'utf8')),record)
 auth.request('login')
 await auth.close()
 assert.equal(status().pending,false)
 console.log('PASS explicit OAuth launch, deduplication, loopback cancellation, redaction, retry, existing session, denial and shutdown')
}finally{await auth.close();rmSync(dir,{recursive:true,force:true})}
