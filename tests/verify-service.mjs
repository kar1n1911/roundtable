import test,{after,before,describe} from 'node:test'
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,statSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {delimiter,dirname,join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'
import {promisify} from 'node:util'
import {resolveCommand,searchPath,withEnv} from '../src/platform.mjs'
import {fakeCli,removeTree,waitExit} from './fixtures.mjs'

const execFileAsync=promisify(execFile)
const repoRoot=dirname(import.meta.dirname)
const bgFile=join(repoRoot,'background.mjs')
const tempHome=name=>mkdtempSync(join(tmpdir(),'rt-'+name+'-'))

function homeVars(home){
 return {HOME:home,USERPROFILE:home,ROUNDTABLE_USAGE_PROBE:'0',
   ...(process.platform==='win32'?{LOCALAPPDATA:join(home,'AppData','Local')}:{XDG_DATA_HOME:undefined})}
}

function childEnv(t,name){
 const home=tempHome(name)
 t.after(()=>removeTree(home))
 return withEnv(process.env,homeVars(home))
}

// bus captures its data directory on import. The worker must share the default
// instance, while the lock test imports a fresh instance under its own HOME.
function installHome(home){
 const changes={...homeVars(home),PATH:home+delimiter+process.env.PATH}
 const previous=Object.keys(changes).map(k=>[k,process.env[k]])
 function set(entries){
   for(const [k,v] of entries){
     if(v===undefined)delete process.env[k]
     else process.env[k]=v
   }
 }
 set(Object.entries(changes))
 return async()=>{
   set(previous)
   await removeTree(home)
 }
}

function runNode(args,env=process.env,timeout=60000){
 return execFileAsync(process.execPath,args,{cwd:repoRoot,env,windowsHide:true,timeout,maxBuffer:1024*1024})
}

async function git(cwd,...args){
 const path=searchPath()
 const [file,argv]=resolveCommand('git',['-c','user.name=Test','-c','user.email=test@localhost',...args],path)
 const {stdout}=await execFileAsync(file,argv,{cwd,env:withEnv(process.env,{PATH:path}),windowsHide:true})
 return stdout.trim()
}

test('CLI 十二人竞争领取、归属校验、驳回重提、跨进程持久化、房间隔离和 MCP 发言',async t=>{
 const env=childEnv(t,'board')
 const call=async(...args)=>JSON.parse((await runNode(['scripts/cli.mjs',...args],env)).stdout)
 await call('alpha','用户','task','Check proof')
 const race=await Promise.allSettled(Array.from({length:12},(_,i)=>call('alpha','peer'+i,'claim','1')))
 assert.equal(race.filter(x=>x.status==='fulfilled').length,1)
 for(const x of race)if(x.status==='rejected')assert.match(x.reason.stderr,/身份/)
 const owner=(await call('alpha','reviewer')).tasks[0].owner
 await assert.rejects(call('alpha','reviewer','submit','1','fake'))
 await call('alpha',owner,'submit','1','proof')
 await assert.rejects(call('alpha',owner,'approve','1'))
 await call('alpha','reviewer','reject','1','missing evidence')
 await call('alpha',owner,'submit','1','evidence')
 await call('alpha','reviewer','approve','1')
 assert.equal((await call('alpha','peer')).tasks[0].state,'done')
 assert.equal((await call('beta','peer')).tasks.length,0)
 const p=runNode(['mcp.mjs'],env)
 p.child.stdin.end(['initialize','tools/list','tools/call'].map((method,id)=>JSON.stringify({jsonrpc:'2.0',id,method,params:{name:'roundtable',arguments:{room:'alpha',who:'assistant',op:'say',body:'verified'}}})).join('\n')+'\n')
 const replies=(await p).stdout.trim().split('\n').map(l=>JSON.parse(l))
 assert.ok(replies[1].result.tools.some(t=>t.name==='roundtable'))
 assert.equal((await call('alpha','peer')).events.at(-1).body,'verified')
})

function installAgents(dir){
 fakeCli(dir,'claude',`// Pipes are asynchronous on macOS: exit only after the reply is flushed.
const out=s=>new Promise(()=>process.stdout.write(s+'\\n',()=>process.exit(0)))
let data=''
for await (const chunk of process.stdin)data+=chunk
const x=JSON.parse(data)
const {readFileSync,existsSync}=await import('node:fs')
if(x.shared)process.exit(4)
if(x.room==='two'||x.question||x.op==='plan'){
 if(readFileSync('marker.txt','utf8')!=='project-827')process.exit(5)
 if(!process.argv.includes(x.room==='two'?'Read,Glob,Grep,Bash':'Read,Glob,Grep,Bash,Edit,Write'))process.exit(6)
}
if(x.op==='implement'||x.op==='review'){
 if(process.argv[process.argv.indexOf('--permission-mode')+1]!== (x.op==='implement'?'acceptEdits':'plan'))process.exit(8)
 if(existsSync('marker.txt')||readFileSync('reference.bin')[1]!==255)process.exit(7)
}
if(x.room==='two'){return out(JSON.stringify({op:'say',body:readFileSync('marker.txt','utf8').repeat(900),note:'read'}))}
if(process.argv.includes('--effort')){
 const actual=process.argv[process.argv.indexOf('--effort')+1]
 const expected=x.op==='implement'||x.review?'medium':x.op||x.question?'high':'low'
 if(actual!==expected)process.exit(3)
}
if(x.op==='plan'){
 if(x.summary!=='synthesis')process.exit(2)
 return out(JSON.stringify({goal:'double',tasks:[{id:'T1',owner:'claude',inputs:['reference.bin'],files:['double.mjs'],acceptance:'double 3',title:'double a number'}]}))
}
if(x.op==='review'){return out(JSON.stringify({approved:true,reason:process.argv.slice(-4).join(' ')}))}
if(x.op==='implement'){return out(JSON.stringify({files:[{path:'double.mjs',content:'export default n=>2*n'}]}))}
if(x.question){return out('preamble <roundtable-final>'+(x.review?'synthesis':x.answer?'peer review [OK]':'independent draft')+'</roundtable-final>')}
console.log(JSON.stringify({op:'say',body:'memory-'+x.notes.length,note:x.room+'-saved'}))
`)
 fakeCli(dir,'codex',`let input=''
for await(const chunk of process.stdin)input+=chunk
const x=JSON.parse(input.trim().split('\\n').at(-1))
console.log(x.op==='review'?JSON.stringify({approved:true,reason:'good'}):x.review?'synthesis':x.answer?'peer review [OK]':'codex draft')
`)
}

// These four phases deliberately exercise a single persistent service and project.
describe('后台服务端到端',{concurrency:false},()=>{
 let dir,b,worker,repo,preview,restore
 const wait=async fn=>{for(const end=Date.now()+120000;Date.now()<end;){if(await fn())return;await delay(100)}throw Error('timeout')}
 const request=(room,action='',op='read',body='')=>b.send({room,member:'claude',action,op,body})
 const stop=async()=>{
  if(!b.online())return
  const pid=b.get('pid')
  await b.send({stop:true});await wait(()=>!b.online());await waitExit(pid)
 }

 before(async()=>{
   dir=tempHome('daemon')
   restore=installHome(dir)
   repo=join(realpathSync(dir),'demo')
   mkdirSync(repo)
   installAgents(dir)
   const {bus,root}=await import('../src/bus.mjs')
   assert.equal(root,join(dir,'.orca-roundtable'))
   b=bus()
 })
 after(async()=>{
   try{
     if(b)await stop()
   }finally{
     try{b?.db.close()}finally{await restore?.()}
   }
 })

 async function activate(){
   const handlers={}
   await worker.default({storage:{get:async()=>[]},panels:{handle:(key,fn)=>{handlers[key]=fn}}})
   return handlers
 }

 test('独占服务、面板退出后 CLI 唤醒、重启记忆、长回复及按房间清除',async()=>{
   await Promise.all([b.start(),b.start()])
   await assert.rejects(runNode([bgFile,'serve'],process.env,15000),e=>e.stderr?.toString().includes('已有调度进程'))
   worker=await import('../src/orca/worker.mjs')
   const {room:panel}=await activate()
   try{
     await panel({room:'one',op:'read',member:'claude',action:'start',effort:'auto'})
   }finally{await worker.deactivate()}
   await runNode(['scripts/cli.mjs','one','用户','say','hello'])
   await wait(()=>b.get('memory/one/claude')?.length)
   assert.equal((await request('one')).events.at(-1).body,'memory-0')
   await stop()
   await b.start()
   await request('one','','say','again')
   await wait(()=>b.get('members-v3')[0].state==='空闲')
   assert.equal((await request('one')).events.at(-1).body,'memory-1')
   writeFileSync(join(repo,'reference.bin'),Buffer.from([0,255,1]))
   writeFileSync(join(repo,'marker.txt'),'project-827')
   b.set('project/two',{path:repo})
   b.set('project/paper',{path:repo})
   await request('two','start')
   await request('two','','say','another')
   await wait(()=>b.get('memory/two/claude')?.length)
   preview=(await request('two')).events.at(-1)
   assert.ok(preview.detail&&preview.body.length<4000)
   await request('one','pause')
   await request('one','forget')
   assert.equal(b.get('memory/one/claude').length,0)
   assert.equal(b.get('memory/two/claude').length,1)
 })

 test('导入团队、回复分页、工作区授权、研究汇总和 Markdown 导出',async()=>{
   const json=JSON.stringify({name:'测试',version:1,members:[
     {who:'claude',provider:'claude',role:'researcher'},
     {who:'审查员',provider:'claude',model:'sonnet',role:'reviewer'},
     {who:'codex',provider:'codex',role:'analyst'}
   ]})
   for(const teamMode of ['paused','only']){
     const state=await b.send({room:'paper',op:'read',action:'team-import',json,teamMode})
     assert.equal(state.peers.length,3)
     assert.ok(state.peers.every(p=>p.paused===(teamMode==='paused')))
   }
   const {room:panel,'message-page':fetchPage}=await activate()
   try{
     const pages=[0,1].map(page=>fetchPage({room:'two',key:preview.detail,page}))
     assert.equal(pages.map(x=>x.text).join(''),'project-827'.repeat(900))
     const mode=await panel({room:'paper',op:'read',action:'permission',permission:'workspace'})
     assert.equal(mode.permission,'workspace')
   }finally{await worker.deactivate()}
   await b.send({room:'paper',op:'read',action:'research',body:'research question',participants:['claude','审查员','codex']})
   await wait(()=>b.get('research/v1/paper')?.phase==='done')
   assert.equal(b.get('research/v1/paper').public.answer['审查员'],'independent draft')
   assert.equal(b.get('research/v1/paper').people.find(p=>p.who==='审查员').effort,'auto')
   const {stdout:md}=await runNode(['scripts/reports.mjs','paper'])
   assert.ok(md.includes('synthesis')&&md.includes('codex draft')&&md.includes('independent draft'))
 })

 test('面板续研经服务保存来源，历史和 Markdown 保留轮次关联',async()=>{
   const parent=b.get('research/v1/paper').id
   const ref={round:parent,phase:'summary',kind:'review'}
   const handlers=await activate()
   try{
     const next=await handlers.room({room:'paper',op:'read',action:'research',body:'check again',continuation:ref})
     assert.deepEqual(next.study.source,ref)
     assert.notEqual(next.study.round,parent)
     await wait(()=>b.get('research/v1/paper')?.phase==='done')
     const history=await handlers['studio-history']({room:'paper'})
     assert.equal(history.items.length,2)
     assert.deepEqual(history.items[0].source,ref)
     assert.equal(history.items[1].round,parent)
     const {stdout:exported}=await runNode(['scripts/reports.mjs','paper',next.study.round])
     assert.ok(exported.includes(parent)&&exported.includes('check again')&&!exported.includes('preamble'))
   }finally{await worker.deactivate()}
 })

 test('从研究生成计划、只读房间审批后执行且权限不变、测试、交叉复核与补丁验证',async()=>{
   await git(repo,'init','-q')
   writeFileSync(join(repo,'run.test.mjs'),"import assert from 'node:assert/strict';import double from './double.mjs';assert.equal(double(3),6)")
   await git(repo,'add','.')
   await git(repo,'commit','-qm','base')
   await b.send({room:'paper',op:'read',action:'plan-generate',repo,test:'node',version:0})
   await wait(()=>b.get('plan/paper')?.status==='draft')
   const draft=b.get('plan/paper')
   assert.equal(draft.dir,undefined)
   await b.send({room:'paper',op:'read',action:'permission',permission:'read'})
   await b.send({room:'paper',op:'read',action:'plan-approve',version:1,hash:draft.hash})
   await wait(()=>b.get('plan/paper')?.status==='done')
   const done=b.get('plan/paper')
   // The fake CLI above exits unless the implementer may edit and the reviewer may not.
   assert.equal((await b.send({room:'paper',op:'read'})).permission,'read')
   assert.equal(done.tasks[0].reviewer,'审查员')
   assert.equal(done.spec.people.find(p=>p.who==='审查员').effort,'auto')
   assert.equal(done.tasks[0].review,'--model sonnet --effort high')
   assert.deepEqual(done.effortLog.map(x=>[x.op,x.effort]),[['implement','medium'],['review','high']])
   await git(repo,'apply','--check',done.patch)
   assert.equal(await git(repo,'status','--porcelain'),'')
   // The page keeps its own view of a delivery. A click there must show the merge at once.
   const {room:panel}=await activate()
   try{
     const {plan:{version,branch}}=await panel({room:'paper',op:'read'})
     assert.deepEqual([branch.state,branch.target],['open',await git(repo,'symbolic-ref','HEAD')])
     const merge={room:'paper',op:'read',action:'plan-merge',version,commit:branch.commit,target:branch.target}
     const {plan:merged}=await panel(merge)
     assert.deepEqual([merged.branch.state,merged.branch.target],['merged',undefined])
     assert.equal(await git(repo,'rev-parse','HEAD'),branch.commit)
     await assert.rejects(panel(merge),/已变化/)
   }finally{await worker.deactivate()}
 })
})

const ISO_LINE=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z /m
const START_LINE=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z serve start pid=(\d+) node=v/m
const STOP_LINE=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z serve stop\b/m
const UNCAUGHT_LINE=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z uncaughtException /m

function extractUncaughtDetail(stderr){
 const m=stderr.match(UNCAUGHT_LINE)
 if(!m)return null
 const rest=stderr.slice(m.index+m[0].length)
 return rest.endsWith('\n')?rest.slice(0,-1):null
}

async function expectExit(pid,ms=30000){
 const end=Date.now()+ms
 while(Date.now()<end){
  try{process.kill(pid,0)}catch(e){if(e.code==='ESRCH')return;throw e}
  await delay(50)
 }
 throw Error(`process ${pid} did not exit within ${ms}ms`)
}

async function runCrash(snippet,env){
 const script=`import {installCrashHandlers} from './background.mjs';installCrashHandlers();${snippet}`
 try{
  const {stdout,stderr}=await runNode(['--input-type=module','-e',script],env)
  return {code:0,stdout,stderr}
 }catch(e){
  return {code:e.code,stdout:e.stdout??'',stderr:e.stderr??''}
 }
}

test('background service writes lifecycle logs and rotates over 1 MiB',async t=>{
 const env=childEnv(t,'log')
 let pid=null
 try{
  const {stdout:dirOut}=await runNode(['--input-type=module','-e',"import {dataDir} from './src/data-dir.mjs';console.log(dataDir())"],env)
  const dataRoot=dirOut.trim()
  assert.ok(dataRoot,'dataDir() should return a path')
  const logPath=join(dataRoot,'background.log')
  const rotatedPath=join(dataRoot,'background.log.1')

  await runNode([bgFile,'start'],env)
  assert.ok(existsSync(logPath),'background.log should exist after start')
  const firstLog=readFileSync(logPath,'utf8')
  const startMatch=firstLog.match(START_LINE)
  assert.ok(startMatch,`background.log should contain serve start line, got: ${firstLog}`)
  pid=Number(startMatch[1])

  await runNode([bgFile,'stop'],env)
  await expectExit(pid)
  pid=null
  const afterStop=readFileSync(logPath,'utf8')
  assert.match(afterStop,STOP_LINE,'background.log should record stop request')

  // Prepare an existing .1 file and a > 1 MiB active log to verify rotation and overwrite.
  writeFileSync(rotatedPath,'stale-rotated-log\n','utf8')
  writeFileSync(logPath,'x'.repeat(1024*1024+256),'utf8')

  await runNode([bgFile,'start'],env)
  assert.ok(existsSync(rotatedPath),'background.log.1 should exist after rotation')
  assert.ok(statSync(rotatedPath).size>1024*1024,'background.log.1 should contain the rotated > 1 MiB log')
  assert.ok(existsSync(logPath),'new background.log should exist after rotation')
  assert.ok(statSync(logPath).size<1024*1024,'new background.log should be smaller than 1 MiB')
  const secondLog=readFileSync(logPath,'utf8')
  const secondStart=secondLog.match(START_LINE)
  assert.ok(secondStart,`new background.log should contain serve start line, got: ${secondLog}`)
  pid=Number(secondStart[1])

  await runNode([bgFile,'stop'],env)
  await expectExit(pid)
  pid=null
 }finally{
  if(pid){
   try{await runNode([bgFile,'stop'],env)}catch{}
   try{await expectExit(pid,3000)}catch{}
  }
 }
})

test('crash handlers log ISO timestamp and exit 1 for normal, broken-stack, and rejection errors',async t=>{
 const env=childEnv(t,'crash')
 const normal=await runCrash("setTimeout(()=>{throw new Error('boom-normal')},0)",env)
 assert.equal(normal.code,1)
 assert.match(normal.stderr,ISO_LINE)
 assert.match(normal.stderr,/uncaughtException/)
 assert.match(normal.stderr,/boom-normal/)

 const badStackFallback=await runCrash("setTimeout(()=>{throw {get stack(){throw new Error('bad-stack')},toString(){return 'fallback-string-err'}}},0)",env)
 assert.equal(badStackFallback.code,1)
 assert.match(badStackFallback.stderr,ISO_LINE)
 assert.match(badStackFallback.stderr,/fallback-string-err/)

 const badStackUnknown=await runCrash("setTimeout(()=>{throw {get stack(){throw new Error('bad-stack')},toString(){throw new Error('bad-tostring')}}},0)",env)
 assert.equal(badStackUnknown.code,1)
 assert.match(badStackUnknown.stderr,ISO_LINE)
 assert.match(badStackUnknown.stderr,/unknown error/)

 const rejection=await runCrash("Promise.reject(new Error('boom-rejection'))",env)
 assert.equal(rejection.code,1)
 assert.match(rejection.stderr,ISO_LINE)
 assert.match(rejection.stderr,/unhandledRejection/)
 assert.match(rejection.stderr,/boom-rejection/)

 const rejectionBadStack=await runCrash("Promise.reject({get stack(){throw new Error('bad-stack')},toString(){throw new Error('bad-tostring')}})",env)
 assert.equal(rejectionBadStack.code,1)
 assert.match(rejectionBadStack.stderr,ISO_LINE)
 assert.match(rejectionBadStack.stderr,/unhandledRejection/)
 assert.match(rejectionBadStack.stderr,/unknown error/)

 const truncated=await runCrash("setTimeout(()=>{throw new Error('x'.repeat(10000))},0)",env)
 assert.equal(truncated.code,1)
 assert.match(truncated.stderr,ISO_LINE)
 const detail=extractUncaughtDetail(truncated.stderr)
 assert.notEqual(detail,null,'should match uncaughtException log line')
 assert.ok(Buffer.byteLength(detail,'utf8')<=4000,'error stack should be truncated to <= 4000 bytes')
 const withWarning=`(node:1234) ExperimentalWarning: SQLite is an experimental feature and might change at any time\n(Use \`node --trace-warnings ...\` to show where the warning was created)\n${truncated.stderr}`
 assert.equal(extractUncaughtDetail(withWarning),detail,'should ignore leading warning lines before uncaughtException')
})

async function until(check,description){
 const deadline=Date.now()+20000
 while(!check()){
   if(Date.now()>=deadline)assert.fail('Timed out waiting for '+description)
   await delay(50)
 }
}

test('send 超时区分撤回、领取后失联、清理和撤回前回复',async t=>{
 const home=tempHome('send')
 t.after(installHome(home))
 const {bus,root}=await import('../src/bus.mjs?send')
 assert.equal(root,join(home,'.orca-roundtable'))
 const b=bus()
 try{await checkSendTimeouts(b)}finally{b.db.close()}
})

async function checkSendTimeouts({db,send}){
 const prepare=db.prepare.bind(db)
 const claim=prepare('UPDATE queue SET req=NULL WHERE id=? AND req IS NOT NULL')
 const reply=prepare('UPDATE queue SET reply=? WHERE id=?')
 const late=new Map()
 // Inject replies at the withdrawal boundary without racing the polling timer.
 db.prepare=function(sql,...args){
   const stmt=prepare(sql,...args)
   if(!/^DELETE FROM queue WHERE .*req IS NOT NULL/i.test(sql))return stmt
   return {run(id){
     if(late.has(id)){
       reply.run(JSON.stringify(late.get(id)),id)
       late.delete(id)
     }
     return stmt.run(id)
   }}
 }
 const start=Date.now()
 const tags=['pending','claimed','gone','lateResult','lateError','ok','error']
 const outcomes=Promise.allSettled(tags.map(tag=>send({tag})))
 const rows=prepare('SELECT id,req FROM queue').all()
 const ids=Object.fromEntries(rows.map(({id,req})=>[JSON.parse(req).tag,id]))
 for(const tag of tags.slice(1))assert.equal(claim.run(ids[tag]).changes,1)
 prepare('DELETE FROM queue WHERE id=?').run(ids.gone)
 late.set(ids.lateResult,{result:{v:1}})
 late.set(ids.lateError,{error:'迟到的业务错误'})
 reply.run(JSON.stringify({result:false}),ids.ok)
 reply.run(JSON.stringify({error:'业务错误'}),ids.error)

 const [pending,claimed,gone,lateResult,lateError,ok,error]=await outcomes
 const elapsed=Date.now()-start
 assert.ok(elapsed>=29000&&elapsed<90000,'等待时间 '+elapsed+' ms')
 assert.ok(ids.pending)
 assert.ok(pending.reason instanceof Error)
 assert.equal(pending.reason.code,'SEND_NOT_RUN')
 assert.equal(pending.reason.retryable,true)
 assert.match(pending.reason.message,/没有执行.*重试/)
 assert.doesNotMatch(pending.reason.message,/可能已经生效/)
 assert.equal(claim.run(ids.pending).changes,0,'撤回后后台不能再领取执行')
 for(const [outcome,id] of [[claimed,ids.claimed],[gone,ids.gone]]){
   const err=outcome.reason
   assert.ok(err instanceof Error)
   assert.equal(err.code,'SEND_UNKNOWN')
   assert.equal(err.retryable,false)
   assert.equal(err.id,id)
   assert.match(err.message,/可能已经生效.*刷新/)
   assert.doesNotMatch(err.message,/没有执行/)
 }
 assert.equal(late.size,0)
 assert.deepEqual(lateResult,{status:'fulfilled',value:{v:1}})
 assert.equal(lateError.reason.message,'迟到的业务错误')
 assert.deepEqual(ok,{status:'fulfilled',value:false})
 assert.equal(error.reason.message,'业务错误')
 assert.deepEqual(prepare('SELECT id FROM queue').all().map(row=>row.id),[ids.claimed])
}

test('serve survives an exclusive writer and resumes heartbeats and replies',async t=>{
 const home=tempHome('busy')
 t.after(installHome(home))
 const {bus,root}=await import('../src/bus.mjs?busy')
 assert.equal(root,join(home,'.orca-roundtable'))
 const b=bus()
 const path=join(root,'background.log')
 const log=()=>existsSync(path)?readFileSync(path,'utf8'):''
 const alive=pid=>{
   try{process.kill(pid,0);return true}catch(e){if(e.code==='ESRCH')return false;throw e}
 }
 let pid
 try{
   await b.start()
   pid=b.get('pid')
   b.db.exec('BEGIN EXCLUSIVE')
   try{
     const before=b.get('beat')
     // The first heartbeat can start up to a second after BEGIN. Wait for
     // its full busy timeout instead of racing COMMIT against that timeout.
     await until(()=>{
       assert.ok(alive(pid),'serve exited under lock')
       return log().includes('sqlite busy')
     },'SQLite busy log')
     assert.ok(alive(pid))
     assert.equal(b.get('beat'),before)
   }finally{b.db.exec('COMMIT')}
   const released=Date.now()
   await until(()=>b.get('beat')>=released&&b.online(),'fresh heartbeat')
   assert.equal(b.get('pid'),pid)
   assert.equal((await b.send({probe:'team-import'})).teamImportVersion,1)
   assert.equal(b.db.prepare('PRAGMA journal_mode').get().journal_mode,'wal')
   assert.equal(b.db.prepare('PRAGMA busy_timeout').get().timeout,5000)
   assert.equal(log().match(/sqlite busy/g)?.length,1)
   assert.doesNotMatch(log(),/uncaughtException|unhandledRejection/)
   assert.equal(await b.send({stop:true}),'stopped')
   await until(()=>!alive(pid),'serve exit')
   pid=null
   await checkQueueRetries(b)
 }finally{
   if(pid&&alive(pid)){
     process.kill(pid,'SIGKILL')
     await until(()=>!alive(pid),'cleanup')
   }
   b.db.close()
 }
})

test('a killed service is brought back, a stopped one stays down',async t=>{
 const home=tempHome('supervise')
 t.after(installHome(home))
 const {bus}=await import('../src/bus.mjs?supervise')
 const {supervisor}=await import('../src/orca/supervise.mjs')
 const b=bus()
 const alive=pid=>{
   try{process.kill(pid,0);return true}catch(e){if(e.code==='ESRCH')return false;throw e}
 }
 // A minute ahead, so the test does not wait for the heartbeat to go stale.
 const tend=supervisor({db:b,start:()=>b.start(),now:()=>Date.now()+60000})
 let pid
 try{
   assert.equal(await tend(),false,'not started by the user yet')
   await b.start()
   const first=pid=b.get('pid')
   process.kill(pid,'SIGKILL')
   await until(()=>!alive(first)&&!b.online(),'killed service to go stale')
   assert.equal(await tend(),true)
   pid=b.get('pid')
   assert.notEqual(pid,first)
   assert.ok(b.online())
   await b.stop()
   await until(()=>!alive(pid)&&!b.online(),'requested stop')
   assert.equal(await tend(),false)
   assert.equal(b.online(),false)
 }finally{
   if(pid&&alive(pid)){
     process.kill(pid,'SIGKILL')
     await until(()=>!alive(pid),'cleanup')
   }
   b.db.close()
 }
})

async function checkQueueRetries(b){
 // Inject one failure at each queue operation in a separate serve process.
 // A stop action must still reply exactly once after its row was claimed.
 const file=fileURLToPath(new URL('../background.mjs',import.meta.url))
 const script=`
   import {DatabaseSync} from 'node:sqlite'
   const prepare=DatabaseSync.prototype.prepare
   const pending=new Set(['SELECT * FROM queue','DELETE FROM queue','UPDATE queue SET req','UPDATE queue SET reply'])
   DatabaseSync.prototype.prepare=function(sql,...args){
     for(const prefix of pending)if(sql.startsWith(prefix)){
       pending.delete(prefix)
       if(prefix==='DELETE FROM queue')console.error('cleanup attempted')
       throw Object.assign(Error('database is locked'),{code:'ERR_SQLITE_ERROR',errcode:5})
     }
     return prepare.call(this,sql,...args)
   }
   await import(${JSON.stringify(new URL('../background.mjs',import.meta.url).href)})
   if(pending.size)throw Error('Missing failures: '+[...pending])
 `
 const child=execFile(process.execPath,['--input-type=module','-e',script,file,'serve'],{windowsHide:true})
 const closed=new Promise(resolve=>child.once('close',resolve))
 let stderr=''
 child.stderr.on('data',chunk=>{stderr+=chunk})
 try{
   await until(()=>stderr.includes('cleanup attempted')&&b.get('pid')===child.pid,'queue cleanup')
   assert.equal(await b.send({stop:true}),'stopped')
   await until(()=>child.exitCode!==null,'stop after reply retry')
   assert.equal(await closed,0,stderr)
   assert.equal(stderr.match(/sqlite busy/g)?.length,1)
   assert.equal(stderr.match(/serve stop requested/g)?.length,1)
 }finally{
   if(child.exitCode===null)child.kill('SIGKILL')
   await closed
 }
}
