import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {promisify} from 'node:util'
import {resolveCommand,searchPath} from './src/platform.mjs'
import {build,normalize} from './src/build.mjs'

const root=realpathSync(mkdtempSync(join(tmpdir(),'rt-env-gate-')))
const repo=join(root,'repo')
const exec=promisify(execFile)
async function git(...args){
 const [exe,argv]=resolveCommand('git',['-c','user.name=Verify','-c','user.email=verify@localhost',...args],searchPath())
 const {stdout}=await exec(exe,argv,{cwd:repo,windowsHide:true})
 return stdout.trim()
}

async function runPlan(name,failures,{integration=false,assertion=false,stop=false}={}){
 const dir=join(root,name),counter=join(root,name+'.json')
 mkdirSync(dir)
 writeFileSync(counter,'[]')
 const history=()=>JSON.parse(readFileSync(counter,'utf8'))
 const people=['codex','claude'].map((runtime,i)=>({who:'M'+i,runtime,role:'engineer'}))
 const plan=normalize({goal:name,tasks:[{id:'T',title:'T',files:['T.mjs'],acceptance:'ok'}]},people)
 const gates=[{name:'controlled',required:true,timeout:60000,
   cmd:['node','gate.mjs',counter,String(Number(integration)),String(failures),assertion?'assert':'timeout']}]
 const spec={repo,base:await git('rev-parse','HEAD'),people,plan,gates}
 const run={dir,spec,status:'running',calls:0,tasks:structuredClone(plan.tasks),extensions:[],thread:[],messages:[]}
 const controller=new AbortController(),calls=[],waits=[],shown=[]
 const ask=async(member,hint,{op})=>{
   calls.push([op,history().length])
   if(op==='review')return {approved:true,reason:'ok'}
   return {files:[{path:'T.mjs',content:'export default '+calls.length+'\n'}]}
 }
 const save=()=>{
   const t=run.tasks[0]
   if(t.waiting)shown.push([t.state,t.attempt,t.waiting])
 }
 const sleep=(ms,value,options)=>{
   waits.push([ms,history().length])
   if(stop)setImmediate(()=>controller.abort())
   return delay(ms,value,options)
 }
 const job=build(run,save,controller.signal,ask,{
   sleep,envRetryDelays:stop?undefined:[5,10,15],gateOptions:{load:()=>0}
 })
 if(stop)await assert.rejects(job,{name:'AbortError'})
 else await job
 const logs=run.sched.log.map(e=>e.text).filter(s=>s.includes('门禁因机器繁忙超时'))
 assert.deepEqual(logs,shown.map(([, ,msg])=>'T '+msg))
 assert.ok(shown.every(([state,attempt])=>state===(integration?'review':'testing')&&attempt===1))
 assert.ok(!run.tasks[0].waiting)
 const paths=history()
 if(stop){
   assert.deepEqual(waits,[[300000,2]])
   assert.deepEqual(logs,['T 门禁因机器繁忙超时，约 5 分钟后重跑'])
   assert.deepEqual(calls,[['implement',0]])
   assert.equal(paths.length,2)
   return
 }
 assert.equal(run.status,'done',run.error)
 assert.equal(run.tasks.length,1)
 assert.equal(run.tasks[0].state,'integrated')
 assert.match(readFileSync(run.patch,'utf8'),/T\.mjs/)
 const repair=assertion||failures===6
 assert.equal(run.tasks[0].attempt,repair?2:1)
 assert.equal(run.sched.tasks[0].attempts,repair?1:0)
 const offset=Number(integration)
 assert.deepEqual(waits,assertion?[]:repair?[[5,2],[10,4]]:[[5,offset+2]])
 assert.equal(logs.length,waits.length)
 assert.deepEqual(calls,repair?[['implement',0],['implement',failures],['review',failures+1]]:
   [['implement',0],['review',integration?1:3]])
 assert.equal(paths.length,failures+2)
 if(!assertion)assert.equal(new Set(paths.slice(offset,offset+failures+Number(!repair))).size,1)
 if(repair)assert.match(run.tasks[0].feedback,assertion?/AssertionError/:/test timed out after/)
}

try{
 mkdirSync(repo)
 await git('init','-q','-b','main')
 writeFileSync(join(repo,'gate.mjs'),`import {readFileSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const [file,skip,count,mode]=process.argv.slice(2)
const paths=JSON.parse(readFileSync(file,'utf8'))
const n=paths.length-Number(skip)
paths.push(process.cwd())
writeFileSync(file,JSON.stringify(paths))
if(n>=0&&n<Number(count)){
 if(mode==='assert')assert.fail('controlled failure')
 console.error('test timed out after 1000ms')
 process.exitCode=1
}`)
 await git('add','gate.mjs')
 await git('commit','-qm','base')
 // S1 retries each timeout once before returning a failed gate to build.
 await runPlan('task',2)
 await runPlan('integration-retry',2,{integration:true})
 await runPlan('exhausted',6)
 await runPlan('assertion',1,{assertion:true})
 await runPlan('stop',2,{stop:true})
 console.log('PASS environment gate retries, integration, exhaustion, assertion and cancellation')
}finally{rmSync(root,{recursive:true,force:true})}
