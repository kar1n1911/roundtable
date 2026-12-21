import test from 'node:test'
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdirSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {resolveCommand,searchPath,withEnv} from './src/platform.mjs'
import {deliverBranch} from './src/deliver.mjs'
import {planner} from './src/plans.mjs'
import {removeTree} from './tests/fixtures.mjs'

async function git(cwd,...args){
 const path=searchPath()
 const [file,argv]=resolveCommand('git',args,path)
 const {stdout}=await promisify(execFile)(file,argv,{cwd,windowsHide:true,env:withEnv(process.env,{PATH:path})})
 return stdout.trim()
}
const commit=(cwd,msg)=>git(cwd,'-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm',msg)
async function fixture(t){
 const root=mkdtempSync(join(tmpdir(),'plan-deliver-'))
 const repo=join(root,'repo')
 const config=join(root,'config')
 writeFileSync(config,'')
 const changes={GIT_CONFIG_GLOBAL:config,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_COUNT:'0'}
 const previous=Object.keys(changes).map(key=>[key,process.env[key]])
 t.after(async()=>{
   for(const [key,value] of previous){
     if(value===undefined)delete process.env[key]
     else process.env[key]=value
   }
   await removeTree(root)
 })
 Object.assign(process.env,changes)
 mkdirSync(repo)
 await git(repo,'init','-q','-b','main')
 writeFileSync(join(repo,'gate.test.mjs'),"import test from 'node:test'\ntest('gate',()=>{})\n")
 await git(repo,'add','gate.test.mjs')
 await commit(repo,'base')
 return {root,repo,base:await git(repo,'rev-parse','HEAD')}
}

test('delivery squashes integrated tasks without disturbing the current checkout',async t=>{
 const {root,repo,base}=await fixture(t)
 const integration=join(root,'integration')
 await git(repo,'clone','-q',repo,integration)
 await git(integration,'checkout','-qb','integration')
 const tasks=['T1','T2'].map(id=>({id,title:'实现 '+id+'\n说明',state:'integrated'}))
 for(const {id} of tasks){
   writeFileSync(join(integration,id),id)
   await git(integration,'add',id)
   await commit(integration,id)
 }
 const head=await git(integration,'rev-parse','HEAD')
 const spec={repo,base,plan:{goal:'交付两项改动\n其他内容'}}
 const run={dir:root,status:'done',version:3,spec,head,summary:'完成',tasks:[...tasks,{id:'T3',state:'blocked',title:'忽略'}]}
 const tracked=join(repo,'gate.test.mjs'),extra=join(repo,'extra')
 writeFileSync(tracked,'staged')
 await git(repo,'add','gate.test.mjs')
 writeFileSync(tracked,'unstaged')
 writeFileSync(extra,'untracked')
 const index=()=>readFileSync(join(repo,'.git','index'))
 const before=index()
 const name='roundtable/plan-v3'
 for(const candidate of [undefined,base]){
   const skipped={...run,head:candidate}
   await deliverBranch(skipped)
   assert.equal(skipped.branch,undefined)
   assert.equal(skipped.branchError,undefined)
 }
 const mismatch={...run,head:await git(integration,'rev-parse','HEAD^')}
 await deliverBranch(mismatch)
 assert.match(mismatch.branchError,/不一致/)
 assert.equal(mismatch.status,'done')
 assert.equal(mismatch.branch,undefined)
 const second=structuredClone(run)
 await deliverBranch(run)
 assert.equal(run.branch?.name,name,run.branchError)
 const id=run.branch.commit
 assert.equal(await git(repo,'rev-parse',name),id)
 assert.equal(await git(repo,'show','-s','--format=%P',id),base)
 assert.equal(await git(repo,'rev-parse',id+'^{tree}'),await git(integration,'rev-parse','HEAD^{tree}'))
 assert.equal(await git(repo,'show','-s','--format=%B',id),'交付两项改动\n\n- T1 实现 T1\n- T2 实现 T2\n\nRoundtable 计划 v3')
 assert.equal(await git(repo,'show','-s','--format=%an %ae %cn %ce',id),'Roundtable roundtable@localhost Roundtable roundtable@localhost')
 assert.equal(run.summary,'完成\n已提交到分支 '+name+'（未合并）')
 await deliverBranch(run)
 await git(repo,'config','user.name','Test')
 await git(repo,'config','user.email','test@example.invalid')
 second.spec.plan.goal='计'.repeat(73)
 second.tasks[0].title='题'.repeat(101)
 await deliverBranch(second)
 assert.equal(second.branch?.name,name+'-2',second.branchError)
 assert.equal(await git(repo,'show','-s','--format=%an %ae',name+'-2'),'Test test@example.invalid')
 assert.equal(await git(repo,'show','-s','--format=%B',name+'-2'),'计'.repeat(72)+'\n\n- T1 '+'题'.repeat(100)+'\n- T2 实现 T2\n\nRoundtable 计划 v3')
 assert.equal(await git(repo,'rev-parse',name),id)
 assert.equal(await git(repo,'rev-parse','HEAD'),base)
 assert.equal(await git(repo,'symbolic-ref','HEAD'),'refs/heads/main')
 assert.deepEqual(index(),before)
 assert.equal(readFileSync(tracked,'utf8'),'unstaged')
 assert.equal(readFileSync(extra,'utf8'),'untracked')
})

test('planner persists the delivery branch and patch together',async t=>{
 const {root,repo,base}=await fixture(t)
 const room='delivery',people=['A','B'].map(who=>({who,runtime:'oauth'}))
 const rows=new Map(),completed=[]
 const storage={get:k=>structuredClone(rows.get(k)),set(k,v){
   if(k==='plan/'+room&&v.status==='done')completed.push(structuredClone(v.branch))
   rows.set(k,structuredClone(v))
 }}
 const ask=async(_member,_hint,{op,task})=>op==='review'?{approved:true,reason:'gate passed'}:
   {files:[{path:task.files[0],content:'change '+task.id+'\n'}]}
 const p=planner(storage,{root,ask})
 try{
   const json=JSON.stringify({goal:'deliver both changes',tasks:['T1','T2'].map((id,i)=>({
     id,title:id,acceptance:'add '+id,files:[id+'.txt'],deps:i?['T1']:[]
   }))})
   const {hash}=await p.control({room,version:0,action:'plan-draft',repo,test:'node',json},people)
   await p.control({room,version:1,action:'plan-approve',hash},people)
   const end=Date.now()+180000
   while(p.busy(room)){
     assert.ok(Date.now()<end,'planner did not settle')
     await delay(50)
   }
   const run=p.get(room)
   assert.equal(run.status,'done',run.error)
   assert.equal(run.branch?.name,'roundtable/plan-v1',run.branchError)
   assert.deepEqual(completed,[run.branch])
   assert.deepEqual(JSON.parse(readFileSync(join(run.dir,'record.json'),'utf8')).branch,run.branch)
   assert.equal(await git(repo,'rev-parse',run.branch.name),run.branch.commit)
   assert.equal(await git(repo,'rev-parse','HEAD'),base)
   const patch=readFileSync(run.patch,'utf8')
   for(const id of ['T1','T2']){
     assert.ok(patch.includes('+change '+id))
     assert.equal(await git(repo,'show',run.branch.name+':'+id+'.txt'),'change '+id)
   }
 }finally{await p.close()}
})
