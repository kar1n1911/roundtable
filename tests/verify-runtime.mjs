import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {generateKeyPairSync,sign,createHash} from 'node:crypto'
import {EventEmitter} from 'node:events'
import {closeSync,existsSync,fstatSync,lstatSync,mkdirSync,mkdtempSync,openSync,readFileSync,realpathSync,statSync,symlinkSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {delimiter,dirname,join} from 'node:path'
import test from 'node:test'
import {setImmediate as flush,setTimeout as delay} from 'node:timers/promises'
import {promisify} from 'node:util'
import {act,previewBoard,messagePage} from '../src/core.mjs'
import {docxText} from '../src/research/docx.mjs'
import {forStage,frozenEffort,validateEffort} from '../src/runtime/effort.mjs'
import {connection,validate} from '../src/runtime/oauth.mjs'
import {permissions} from '../src/runtime/permissions.mjs'
import {checkCommandLine,envValue,findExecutable,isRoot,isWindows,orcaCommand,reservedName,resolveCommand,sameFile,samePath,searchPath,shimTarget,splitRoot,withEnv} from '../src/platform.mjs'
import {withProject} from '../src/project-read.mjs'
import {execute,inWorkspace,command,cliTimeout,parseAction,discussionData} from '../src/runtime/runtime.mjs'
import {signin} from '../src/runtime/signin.mjs'
import {manager} from '../src/team/team.mjs'
import {fakeCli,removeTree,writeDocx} from './fixtures.mjs'

const exec=promisify(execFile)

function workspace(t,label,cli=false){
 const dir=realpathSync(mkdtempSync(join(tmpdir(),'rt-'+label+'-')))
 const {HOME,USERPROFILE,PATH}=process.env
 t.after(async()=>{
   for(const [key,value] of Object.entries({HOME,USERPROFILE,PATH})){
     if(value===undefined)delete process.env[key]
     else process.env[key]=value
   }
   await removeTree(dir)
 })
 process.env.HOME=process.env.USERPROFILE=dir
 if(cli)process.env.PATH=[dir,dirname(process.execPath),PATH].filter(Boolean).join(delimiter)
 return dir
}

function memberStore(entries){
 const db=new Map(entries)
 const storage={get:k=>structuredClone(db.get(k)),set:(k,v)=>db.set(k,structuredClone(v))}
 return {db,storage}
}

test('native cwd and real DOCX via simulated Claude, Codex, agy, text-only fallback and isolation',async t=>{
 const base=workspace(t,'native',true),root=join(base,'中文 project')
 const previous=process.env.PATH
 mkdirSync(root)
 const body='原生文档 '+Date.now()
 writeFileSync(join(root,'原文.docx'),writeDocx(body))
 const reader=JSON.stringify(new URL('../src/research/docx.mjs',import.meta.url).href)
 const access={root,mode:'read'},board={events:[],tasks:[],access}
 for(const runtime of ['claude','codex','agy']){
   const p={runtime,who:runtime,role:'analyst',room:'demo'}
   fakeCli(base,runtime,`
const input=process.argv.join(' ')+require('node:fs').readFileSync(0,'utf8')
if(!input.includes('原生工具')||input.includes('不调用外部工具')||input.includes('projectRead'))process.exit(1)
const mode=process.argv[process.argv.indexOf('--model')+1]
const flag=k=>process.argv[process.argv.indexOf(k)+1]
const runtime=require('node:path').basename(process.argv[1]).replace(/\.cjs$/,'')
if(runtime==='codex'&&flag('--sandbox')!==({read:'read-only',workspace:'workspace-write',full:'danger-full-access'})[mode])process.exit(4)
if(runtime==='claude'){
 if(flag('--permission-mode')!==(mode==='read'?'plan':'acceptEdits'))process.exit(5)
 if(flag('--tools').includes('Write')!==(mode!=='read')||process.argv.includes('--restricted')!==(mode!=='full'))process.exit(6)
}
if(runtime==='agy'&&JSON.parse(flag('--settings')).allowNonWorkspaceAccess!==(mode==='full'))process.exit(7)
import(${reader}).then(({docxText})=>console.log(JSON.stringify({op:'say',body:docxText(require('node:fs').readFileSync('原文.docx'))})))
`)
   for(const mode of ['read','workspace','full','read']){
     const result=await execute({...p,model:mode},{...board,access:{root,mode}},new AbortController().signal)
     assert.equal(result.body.trim(),body)
   }
   assert.deepEqual(command(p,'','',undefined,'full'),command(p,'',''))
   assert.throws(()=>command(p,'','',root,'unknown'),/权限/)
   assert.ok(existsSync(join(root,'原文.docx')))
   await inWorkspace(p,null,'',{},(_,data,cwd)=>assert.equal(cwd,undefined))
 }
 for(const runtime of ['oauth','local','orca-chat']){
   const result=await inWorkspace({runtime},access,'',{},(_,x,cwd)=>{
     assert.equal(cwd,undefined)
     if(x.shared.length===1)return {projectRead:[{path:'原文.docx'}]}
     return x.shared[1].error
   })
   assert.match(result,/二进制/)
 }
 assert.equal(command({runtime:'claude'},'','')[1].includes('Read,Glob,Grep,Bash'),false)
 assert.throws(()=>inWorkspace({runtime:'codex'},{root,revoked:true},'',{},()=>{}))
 {
  const none={},key='ROUNDTABLE_CLI_TIMEOUT_MS'
  assert.equal(cliTimeout(root,'read',none),150000)
  assert.equal(cliTimeout(root,undefined,none),150000)
  assert.equal(cliTimeout(undefined,'scratch',none),150000)
  assert.equal(cliTimeout(undefined,'full',none),150000)
  assert.equal(cliTimeout(root,'scratch',none),600000)
  assert.equal(cliTimeout(root,'workspace',none),1200000)
  assert.equal(cliTimeout(root,'full',none),1200000)
  assert.equal(cliTimeout(root,'read',none,600000),600000)
  assert.equal(cliTimeout(root,'full',none,600000),1200000)
  assert.equal(cliTimeout(root,'read',{[key]:'90000'},600000),90000)
  assert.equal(cliTimeout(root,'read',{[key]:'90000'}),90000)
  assert.equal(cliTimeout(root,'scratch',{[key]:'90000'}),90000)
  assert.equal(cliTimeout(undefined,'scratch',{[key]:'90000'}),90000)
  assert.equal(cliTimeout(root,'workspace',{[key]:'90000'}),90000)
  assert.equal(cliTimeout(root,'scratch',{[key]:'99999999'}),1800000)
  assert.equal(cliTimeout(root,'full',{[key]:'99999999'}),1800000)
  for(const bad of ['','0','-5','1.5','abc','1e3','12s',' ']){
   assert.equal(cliTimeout(root,'read',{[key]:bad}),150000)
   assert.equal(cliTimeout(undefined,'scratch',{[key]:bad}),150000)
   assert.equal(cliTimeout(root,'scratch',{[key]:bad}),600000)
   assert.equal(cliTimeout(root,'workspace',{[key]:bad}),1200000)
   assert.equal(cliTimeout(root,'full',{[key]:bad}),1200000)
  }
 }
})

test('concurrent agy, denial recovery, bounded retry, cleanup, invalid output, permission and credit',async t=>{
 const dir=workspace(t,'agy',true)
 const calls=join(dir,'calls')
 const board={access:{root:dir,mode:'workspace'},events:[],tasks:[]}
 const peer={room:'demo',role:'analyst',who:'gemini',runtime:'agy',effort:'low'}
 const run=(model,mode='read')=>execute({...peer,model},{...board,access:{root:dir,mode}},new AbortController().signal)
 const records=()=>readFileSync(calls,'utf8').trim().split('\n')
 const {db,storage}=memberStore([['project/demo',{path:dir}]])
 const team=manager({storage},(room,after=0,input={})=>act({who:'用户',...input,room,after},dir))
 try{
  fakeCli(dir,'agy',`const fs=require('node:fs'),args=process.argv.slice(2)
const get=k=>args[args.indexOf(k)+1]
const log=get('--log-file'),prompt=get('-p'),model=get('--model')
if(!args.includes('--sandbox')||args.includes('--dangerously-skip-permissions')||!prompt.includes('read_file'))process.exit(2)
const settings=JSON.parse(get('--settings'))
const mode=['rw','rwread'].includes(model)?'workspace':model==='full'?'full':'read'
if(settings.allowNonWorkspaceAccess!==(mode==='full')||get('--mode')!==(mode==='read'?'plan':'accept-edits')||settings.toolPermission!==(mode==='read'&&process.platform!=='darwin'?'request-review':'proceed-in-sandbox')||(mode==='read')!==!!settings.permissions?.deny.length)process.exit(3)
fs.appendFileSync('calls',log+'\\n')
if(model==='long')console.log(JSON.stringify({op:'say',body:'测试🌈'.repeat(6000)+'END'}))
else if(model==='readblocked'&&prompt.includes('禁止调用任何工具'))console.log('{"op":"say","body":"未核验工作区"}')
else if(['readblocked','rwread'].includes(model))fs.writeFileSync(log,'Print mode: soft-denying tool confirmation "ReadFile" at step 2')
else if(model==='blank')console.log('  ')
else if(model==='truncated')console.log('{"op":')
else if(model==='recover'&&prompt.includes('拒绝。本次'))console.log('{"op":"say","body":"已恢复"}')
else fs.writeFileSync(log,'Print mode: soft-denying tool confirmation "Bash" at step 2')
`)
  const results=await Promise.allSettled([run('recover'),run('blocked'),run('blank'),run('truncated')])
  assert.equal(results[0].value?.body,'已恢复')
  assert.match(results[1].reason.message,/拒绝 Bash/)
  assert.match(results[2].reason.message,/未返回最终回复/)
  assert.match(results[3].reason.message,/回复不完整/)
  assert.equal(records().length,6)
  assert.equal(new Set(records()).size,6)
  assert.ok(records().every(path=>!existsSync(path)))
  assert.throws(()=>parseAction('',board.access),/有效内容/)
  assert.equal(parseAction('{"op":"edit","path":"a.txt","before":"","after":"x"}',board.access).grant,board.access)
  assert.throws(()=>parseAction('{"op":"edit"}',board.access),e=>e.protocol===true)
  assert.throws(()=>parseAction('{"op":"edit","path":"a.txt","before":"x"}',board.access),e=>e.protocol===true)
  assert.throws(()=>parseAction('{"op":"edit"}',{mode:'read'}))
  await team.request({room:'demo',op:'read',action:'start',member:'gemini',model:'blocked'})
  await team.request({room:'demo',op:'say',body:'test'})
  for(let i=0;i<1000&&db.get('members-v3')[0].health!=='failed';i++)await delay(30)
  const p=db.get('members-v3')[0]
  assert.equal(p.health,'failed')
  assert.equal(p.excluded,false)
  assert.match(p.reason,/拒绝 Bash/)
  assert.equal(p.credit,2)
  assert.match(p.state,/拒绝 Bash/)
  await team.tick()
  assert.equal(records().length,8)
  for(const [model,mode] of [['rw','workspace'],['full','full']])await assert.rejects(run(model,mode),/核对文件改动/)
  assert.equal(records().length,10)
  assert.equal((await run('readblocked')).body,'未核验工作区')
  assert.equal(records().length,12)
  await assert.rejects(run('rwread','workspace'),/拒绝文件工具/)
  assert.equal(records().length,13)
  await team.request({room:'demo',op:'read',action:'start',provider:'gemini',member:'longagy',model:'long'})
  await team.request({room:'demo',op:'say',body:'@longagy again'})
  const read=()=>act({room:'demo',who:'用户'},dir)
  for(let i=0;i<500&&read().events.length<3;i++)await delay(30)
  assert.equal(read().events.length,3)
  assert.equal(read().events.at(-1).body,'测试🌈'.repeat(6000)+'END')
  const member=db.get('members-v3').find(x=>x.who==='longagy')
  assert.equal(member.health,'ok')
  assert.equal(member.excluded,false)
  assert.equal(member.credit,1)
 }finally{await team.drain()}
})

test('automatic effort boundary, all capability subsets, manual overrides and frozen levels',()=>{
 const stages={discussion:'low',claim:'low',assign:'low',implement:'medium',consult:'medium',summary:'medium',answer:'high',review:'high',verify:'high',plan:'high',repair:'high'}
 const safe=['low','medium','high']
 for(const runtime of ['oauth','codex','claude','agy','local']){
  const p=Object.freeze({runtime,effort:'auto'})
  for(const [stage,target] of Object.entries(stages)){
    assert.equal(forStage(p,stage).effort,target)
    assert.equal(forStage({...p,effort:'max'},stage).effort,'max')
    assert.equal(forStage({runtime},stage).effort,undefined)
  }
 }
 for(let mask=0;mask<8;mask++){
  const levels=['none','minimal','xhigh','max','ultra','persistent',...safe.filter((_,i)=>mask&(1<<i))]
  const p={runtime:'oauth',model:'test',levels,effort:'auto'}
  if(!mask){
    assert.throws(()=>validateEffort(p.runtime,p.model,p.effort,levels))
    assert.throws(()=>forStage(p,'review'))
    continue
  }
  const frozen={runtime:p.runtime,...frozenEffort(p)}
  for(const stage of [...Object.keys(stages),'unknown','max']){
    const {effort}=forStage(frozen,stage)
    assert.ok(safe.includes(effort)&&levels.includes(effort))
  }
 }
 assert.equal(forStage({runtime:'oauth',effort:'auto',levels:['low','high','max']},'implement').effort,'low')
 assert.throws(()=>validateEffort('orca-chat','','auto'))
})

test('callback, state, PKCE, signed ID, nonce, file mode, concurrent refresh, models, SSE, logout',async t=>{
 const dir=workspace(t,'oauth')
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
})

test('explicit OAuth launch, deduplication, loopback cancellation, redaction, retry, existing session, denial and shutdown',async t=>{
 const dir=workspace(t,'signin')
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
  for(let i=0;i<500;i++){if(cond())return;await delay(10)}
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
 }finally{await auth.close()}
})

test('PATH order, env case, executable lookup, npm shims, verbatim arguments, roots, reserved names, Orca CLI and docx',async t=>{
 const dir=workspace(t,'platform')
 // PATH keeps the user's order, drops relative entries and duplicates, then adds install folders.
 const a=join(dir,'a'),b=join(dir,'b')
 const path=searchPath([a,'relative',b,a,''].join(delimiter)).split(delimiter)
 assert.deepEqual(path.slice(0,2),[a,b])
 assert.ok(!path.includes('relative'))
 if(process.platform==='darwin')assert.ok(path.includes('/opt/homebrew/bin'))
 if(process.platform==='linux')assert.ok(path.includes('/usr/bin'))

 // Environment changes replace a variable whatever its case on Windows.
 const env=withEnv({Path:'x',KEEP:'1',DROP:'2'},{PATH:'y',DROP:undefined})
 assert.equal(envValue(env,'PATH'),'y')
 assert.equal(env.KEEP,'1')
 assert.ok(!('DROP' in env))
 if(isWindows)assert.ok(!('Path' in env))

 assert.ok(findExecutable('node'))
 assert.equal(findExecutable('roundtable-missing-tool'),null)

 // npm, pnpm and npm.cmd shims resolve to the script they forward to.
 const bin=join(dir,'bin'),codex=join(bin,'node_modules','@openai','codex','bin'),npm=join(bin,'node_modules','npm','bin')
 mkdirSync(codex,{recursive:true});mkdirSync(npm,{recursive:true})
 writeFileSync(join(codex,'codex.js'),'');writeFileSync(join(npm,'npm-cli.js'),'')
 writeFileSync(join(bin,'codex.cmd'),'@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n)\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n')
 writeFileSync(join(bin,'npm.cmd'),':: Created by npm\r\n@ECHO OFF\r\nSET "NODE_EXE=%~dp0\\node.exe"\r\nSET "NPM_PREFIX_JS=%~dp0\\node_modules\\npm\\bin\\npm-prefix.js"\r\nSET "NPM_CLI_JS=%~dp0\\node_modules\\npm\\bin\\npm-cli.js"\r\n"%NODE_EXE%" "%NPM_CLI_JS%" %*\r\n')
 writeFileSync(join(bin,'other.cmd'),'@echo off\r\nstart something %*\r\n')
 assert.equal(shimTarget(join(bin,'codex.cmd')),join(codex,'codex.js'))
 assert.equal(shimTarget(join(bin,'npm.cmd')),join(npm,'npm-cli.js'))
 assert.equal(shimTarget(join(bin,'other.cmd')),null)

 fakeCli(bin,'echo-args','process.stdout.write(JSON.stringify(process.argv.slice(2)))')
 const [file,args]=resolveCommand('echo-args',['a b','"q"','%PATH%','&|<>^'],bin)
 if(isWindows){
   assert.equal(file,process.execPath)
   assert.throws(()=>resolveCommand('other',[],bin),/批处理/)
   assert.throws(()=>checkCommandLine(file,['x'.repeat(33000)]),/命令行/)
 }else assert.deepEqual([file,args],['echo-args',['a b','"q"','%PATH%','&|<>^']])
 // Shell metacharacters reach the program verbatim; no shell ever parses them.
 assert.deepEqual(JSON.parse((await exec(isWindows?file:join(bin,file),args,{encoding:'utf8',windowsHide:true})).stdout),['a b','"q"','%PATH%','&|<>^'])

 assert.ok(isRoot(isWindows?'C:\\':'/'))
 assert.ok(!isRoot(dir))
 assert.deepEqual(splitRoot(isWindows?'C:\\Users\\x':'/Users/x'),isWindows?{root:'C:\\',rest:'Users\\x'}:{root:'/',rest:'Users/x'})

 for(const name of ['NUL','con.txt','COM1','a.','b '])assert.equal(reservedName(name),isWindows,name)
 assert.ok(!reservedName('console.js')&&!reservedName('nullable.ts'))

 // Paths and files compare by identity, not spelling.
 assert.ok(samePath(dir,join(dir,'bin','..')))
 assert.ok(!samePath(dir,bin))
 const sample=join(dir,'sample.txt')
 writeFileSync(sample,'x')
 const fd=openSync(sample,'r'),linked=lstatSync(sample),opened=fstatSync(fd)
 closeSync(fd)
 if(isWindows)console.log('lstat/fstat',JSON.stringify(Object.fromEntries(['ino','dev','nlink','size','mtimeMs','birthtimeMs'].map(k=>[k,[linked[k],opened[k]]]))))
 assert.ok(sameFile(linked,opened))
 assert.ok(!sameFile(linked,lstatSync(join(bin,'codex.cmd'))))

 const named=join(dir,'orca-cli')
 assert.deepEqual(orcaCommand(['status'],{ORCA_CLI_COMMAND:named}).slice(0,2),[named,['status']])

 assert.equal(docxText(writeDocx('A &amp; B\n\tC')),'A &amp; B\n\tC')
 assert.throws(()=>docxText(Buffer.from('not a zip')),/无法提取/)
})

test('automatic browsing, search, pagination, traversal, secrets, symlinks, binary and no project',async t=>{
 const dir=workspace(t,'files'),root=join(dir,'repo')
 mkdirSync(join(root,'src'),{recursive:true})
 writeFileSync(join(root,'src','file.js'),'const sentinel=827\n'+'x\n'.repeat(210)+'end')
 writeFileSync(join(dir,'outside'),'private')
 symlinkSync(dir,join(root,'link'))
 writeFileSync(join(root,'.env'),'private')
 writeFileSync(join(root,'key.txt'),'-----BEGIN RSA PRIVATE KEY-----')
 writeFileSync(join(root,'data.bin'),Buffer.from([0,2,3]))
 await withProject(null,'',{},(_,data)=>assert.equal(data.shared,undefined))
 let n=0
 const reply=await withProject({root},'',{},(_,data)=>{
   assert(!JSON.stringify(data).includes(dir))
   const r=data.shared
   switch(n++){
     case 0:
       assert.deepEqual(r[0].entries,['data.bin','key.txt','src/'])
       return JSON.stringify({projectRead:[{path:'src'},{query:'sentinel'}]})
     case 1:
       assert.equal(r[2].hits[0].path,'src/file.js')
       return {projectRead:[{path:'src/file.js'}]}
     case 2:
       assert.match(r[3].content,/827/)
       return {projectRead:[{path:'src/file.js',line:r[3].next},...['.env','../outside','/etc/passwd','link/outside','key.txt','data.bin','src/../../outside'].map(path=>({path}))]}
     case 3:
       assert.match(r[4].content,/end$/)
       assert.equal(r.filter(x=>x.error).length,7)
       return 'ok'
   }
 })
 assert.equal(reply,'ok')
})

test('three permissions, external read/write, stale edits, session reset',async t=>{
 const base=workspace(t,'permissions')
 const root=join(base,'project'),outside=join(base,'outside.txt'),local=join(root,'local.txt')
 mkdirSync(root)
 writeFileSync(outside,'original')
 const rights=permissions(),grant=()=>rights.access('demo',root)
 const edit=(path,before,after)=>rights.propose('demo',grant(),'tester',{path,before,after})
 const accept=()=>rights.decide('demo',rights.state('demo').edits[0].id,true)
 assert.equal(grant().mode,'read')
 assert.throws(()=>edit('local.txt','','abc'))
 rights.change('demo',root,'workspace')
 assert.throws(()=>edit(outside,'original','external'))
 assert.throws(()=>edit('../outside.txt','original','external'))
 edit('local.txt','','abc');accept()
 edit('local.txt','b','B');accept()
 assert.equal(readFileSync(local,'utf8'),'aBc')
 edit('local.txt','a','A')
 writeFileSync(local,'aBc!')
 assert.throws(accept,/变化/)
 const old=grant()
 rights.change('demo',root,'full')
 assert.equal(old.revoked,true)
 assert.equal(rights.state('demo').edits.length,0)
 assert.equal(rights.state('another').permission,'read')
 const read=access=>withProject(access,'',{},(_,data)=>data.shared.length===1?{projectRead:[{path:outside}]}:data.shared[1])
 assert.ok((await read({root,mode:'workspace'})).error)
 assert.equal((await read(grant())).content,'original')
 edit(outside,'original','external');accept()
 assert.equal(readFileSync(outside,'utf8'),'external')
 assert.equal(permissions().access('demo',root).mode,'read')
})

test('complete long messages, tasks, Unicode pages, room isolation, context and failed write refund',async t=>{
 const dir=workspace(t,'long')
 const room='demo',who='gemini',body='中'.repeat(7999)+'🐱'+'文'.repeat(17000)+'END'
 const post=(op,params={})=>act({room,who,op,...params},dir)
 const readAll=key=>{
  const get=page=>messagePage({key,room,page},dir)
  return Array.from({length:get(0).pages},(_,i)=>get(i).text).join('')
 }
 assert.throws(()=>post('say',{who:'用户',body}),/4000/)
 const task=post('task',{body}).tasks[0]
 post('claim',{id:task.id})
 post('submit',{body,id:task.id})
 post('say',{body})
 const board=post('read')
 const preview=previewBoard(board)
 assert.equal(board.events.length,4)
 assert.equal(board.events.at(-1).body,body)
 const key=preview.events.at(-1).detail
 for(const k of [key,preview.tasks[0].titleDetail,preview.tasks[0].resultDetail])assert.equal(readAll(k),body)
 assert.throws(()=>messagePage({key,room:'other',page:0},dir))
 const normal='长'.repeat(6000)+'结论'
 board.events.push({body:normal})
 const data=discussionData({room},board)
 assert.equal(data.events.at(-1).body,normal)
 assert.ok(data.events.at(-2).body.endsWith('END'))
 const huge=discussionData({room},{events:Array(20).fill({body}),tasks:Array(20).fill({title:body,result:body})})
 assert.ok(Buffer.byteLength(JSON.stringify(huge))<100000)
 const {db,storage}=memberStore()
 const team=manager({storage},(room,after=0,input={})=>act({who:'用户',room,after,...input},dir),async()=>({op:'say',body:17}))
 try{
  await team.request({op:'read',room,action:'start',member:'gemini'})
  await team.request({op:'say',room,body:'test'})
  await flush()
  const member=db.get('members-v3')[0]
  assert.equal(member.credit,2)
  assert.equal(member.paused,true)
  assert.match(member.state,/文本/)
 }finally{await team.drain()}
})
