import test from 'node:test'
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {existsSync,mkdtempSync,readFileSync,rmSync,statSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'
import {promisify} from 'node:util'

const execFileAsync=promisify(execFile)
const repoRoot=dirname(fileURLToPath(import.meta.url))
const bgFile=join(repoRoot,'background.mjs')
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

function makeEnv(home){
 const env={...process.env,HOME:home,USERPROFILE:home}
 if(process.platform==='win32')env.LOCALAPPDATA=join(home,'AppData','Local')
 else delete env.XDG_DATA_HOME
 return env
}

async function runNode(args,env=process.env){
 return execFileAsync(process.execPath,args,{cwd:repoRoot,env,windowsHide:true,maxBuffer:1024*1024})
}

async function waitExit(pid,ms=10000){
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

test('background service writes lifecycle logs and rotates over 1 MiB',async()=>{
 const home=mkdtempSync(join(tmpdir(),'roundtable-log-'))
 const env=makeEnv(home)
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
  await waitExit(pid)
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
  await waitExit(pid)
  pid=null
 }finally{
  if(pid){
   try{await runNode([bgFile,'stop'],env)}catch{}
   try{await waitExit(pid,3000)}catch{}
  }
  rmSync(home,{recursive:true,force:true})
 }
})

test('crash handlers log ISO timestamp and exit 1 for normal, broken-stack, and rejection errors',async()=>{
 const home=mkdtempSync(join(tmpdir(),'roundtable-crash-'))
 const env=makeEnv(home)
 try{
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
 }finally{
  rmSync(home,{recursive:true,force:true})
 }
})
