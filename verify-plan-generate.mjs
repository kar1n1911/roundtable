import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdtempSync,realpathSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {setTimeout as delay} from 'node:timers/promises'
import {removeTree} from './tests/fixtures.mjs'
import {resolveCommand,searchPath} from './src/platform.mjs'
import {planner} from './src/plans.mjs'
import {detect} from './src/gates.mjs'
import {createPlan,tick} from './src/scheduler.mjs'

const repo=realpathSync(mkdtempSync(join(tmpdir(),'rt-generate-')))
const room='demo',storage=new Map([['project/'+room,{path:repo}]])
const people=[{who:'A',role:'architect',runtime:'claude'},{who:'B',role:'engineer',runtime:'codex'}]
const task=(id,file,extra={})=>({id,title:id,acceptance:'exact value',files:[file],owner:'',...extra})
const goal='change value'
const calls=[]
let reply
const p=planner(storage,{ask:async(member,rules,data)=>{
 calls.push({member,rules,data})
 return {goal,...reply(data)}
}})
async function generate(fn,count,status='draft'){
 calls.length=0
 reply=fn
 await p.control({room,goal,action:'plan-generate',version:p.get(room)?.version??0},people)
 const end=Date.now()+90000
 while(p.busy(room)&&Date.now()<end)await delay(20)
 const result=p.get(room)
 assert.equal(result.status,status,result.error)
 assert.equal(calls.length,count)
 return result
}
async function git(...args){
 const [exe,argv]=resolveCommand('git',['-c','user.name=Test','-c','user.email=test@localhost',...args],searchPath())
 await promisify(execFile)(exe,argv,{cwd:repo,windowsHide:true})
}
try{
 await git('init','-q')
 writeFileSync(join(repo,'value.mjs'),'export default 1')
 writeFileSync(join(repo,'verify-value.mjs'),"import value from './value.mjs'")
 await git('add','.')
 await git('commit','-qm','base')

 const {spec}=await generate(()=>({tasks:[task('A','new.mjs'),task('B','use.mjs',{inputs:['new.mjs']})]}),1)
 assert.equal(spec.repo,repo)
 assert.ok(spec.gates.length)
 assert.deepEqual(spec.gates,detect(repo))
 assert.deepEqual(spec.plan.tasks[1].deps,['A'])
 assert.ok(spec.repairs[0].errors.some(e=>e.code==='overlap'&&e.task==='B'))
 const {member,rules,data}=calls[0]
 assert.equal(member.role,'architect')
 assert.equal(data.goal,goal)
 assert.ok(data.files.includes('value.mjs'))
 assert.deepEqual(data.gates.map(g=>g.name),spec.gates.map(g=>g.name))
 assert.match(rules,/不要分配执行人/)
 assert.equal(spec.plan.tasks[0].owner,'')
 const sched=createPlan({...spec.plan,members:people})
 assert.equal(sched.tasks[0].pinned,null)
 assert.equal(tick(sched,0)[0].who,'B')

 const test='verify-value.mjs'
 const fixed=await generate(({errors})=>({tasks:[task('V','value.mjs',{inputs:errors?[test]:[]})]}),2)
 assert.ok(calls[1].data.errors.some(e=>e.code==='possibly-missing'&&e.task==='V'&&e.detail===test))
 assert.deepEqual(fixed.spec.plan.tasks[0].inputs,[test])
 const kept=await generate(()=>({tasks:[task('V','value.mjs')],reason:'existing test covers it'}),2)
 assert.deepEqual(kept.spec.plan.tasks[0].files,['value.mjs'])
 assert.equal(kept.spec.repairs.at(-1).reason,'existing test covers it')

 const blocked=await generate(()=>({tasks:[task('C','cycle.mjs',{deps:['C']})]}),3,'blocked')
 assert.match(blocked.error,/？.*\n.*cycle/)
 assert.equal(blocked.repairs.length,3)
 assert.equal(calls[2].data.errors[0].code,'cycle')
 assert.equal(blocked.spec,undefined)
 console.log('PASS project, gates, scheduler, dependency repair, impact feedback and retry limit')
}finally{
 await p.close()
 await removeTree(repo)
}
