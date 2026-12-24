import {inWorkspace} from '../runtime/runtime.mjs'
import {forStage} from '../runtime/effort.mjs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {execFile} from 'node:child_process'
import {mkdirSync,writeFileSync,renameSync,lstatSync} from 'node:fs'
import {build,normalize,commandFor,digest,snapshot,dispatch,partialDelivery} from './build.mjs'
import {syntaxErrors} from './checks.mjs'
import {root} from '../bus.mjs'
const key=room=>'plan/'+room
const active=x=>x?.status==='running'||x?.status==='planning'
function clearQuota(x){
 if('quota' in x)delete x.error
 delete x.quota
 for(const t of x.tasks??[]){
   if(!('quota' in t))continue
   delete t.quota
   delete t.error
 }
}
const retryNotice=/^限流或网络中断，\d+ 秒后重试（第 \d+ 次）$/
function terminate(x,status,error){
 clearQuota(x)
 if(retryNotice.test(x.error))delete x.error
 for(const t of x.tasks??[])if(retryNotice.test(t.error))delete t.error
 x.status=status
 if(error!==undefined)x.error=error
}
const inHead=(repo,path,signal,resolveCommand)=>new Promise((ok,fail)=>{
 const [file,args]=resolveCommand('git',['cat-file','-e','HEAD:'+path.replaceAll('\\','/')])
 execFile(file,args,{cwd:repo,windowsHide:true,...(signal?{signal}:{})},err=>{
   if(!err)ok(true)
   else if(!signal?.aborted&&typeof err.code==='number')ok(false)
   else fail(err)
 })
})
async function checkInputs(repo,tasks,signal){
 const byId=new Map(tasks.map(t=>[t.id,t])),need=new Set(),perTask=[]
 for(const t of tasks){
   const seen=new Set(),made=new Set(),stack=[...t.deps]
   while(stack.length){
     const id=stack.pop()
     if(seen.has(id))continue
     seen.add(id)
     const dep=byId.get(id)
     if(!dep)continue
     for(const f of dep.files)made.add(f)
     stack.push(...dep.deps)
   }
   const check=[...new Set(t.inputs)].filter(p=>!made.has(p))
   for(const p of check)need.add(p)
   if(check.length)perTask.push([t.id,check])
 }
 if(!need.size)return []
 const {resolveCommand}=await import('../platform.mjs')
 const list=[...need],exists=new Map()
 let idx=0
 await Promise.all(Array.from({length:Math.min(8,list.length)},async()=>{
   while(idx<list.length){
     const p=list[idx++]
     exists.set(p,await inHead(repo,p,signal,resolveCommand))
   }
 }))
 const missing=perTask.flatMap(([id,check])=>{
   const bad=check.filter(p=>!exists.get(p))
   return bad.length?[{code:'missing-input',task:id,detail:`${id} 的输入文件不存在：${bad.join('、')}`}]:[]
 })
 return missing
}
const clipBytes=(text,max=64*1024)=>{
 if(Buffer.byteLength(text)<=max)return text
 let lo=0,hi=text.length
 while(lo<hi){
   const mid=(lo+hi+1)>>1
   if(Buffer.byteLength(text.slice(0,mid))<=max)lo=mid
   else hi=mid-1
 }
 return text.slice(0,lo).replace(/[\uD800-\uDBFF]$/,'')
}
async function probeUsage(member,options){
 const {readUsage}=await import('../runtime/usage.mjs')
 return readUsage(member,options)
}
const isTest=file=>/(^|\/)(tests?\/|__tests__\/|verify-|test_)|[._](test|spec)\./i.test(file)
const planRules='仓库 files 清单可能截断。按一条门禁能验证的范围拆分，单模块单验收只出 1 项，最多 6 项。无门禁时写明可操作的验收步骤。能用代码判断的验收标准写成该任务的 checks，每项最多 4 条，无法用代码判断的留在 acceptance 并在 reason 中说明。check 的 name 用一句话向用户说明做到什么算完成。script 是 Node ESM 脚本（4000 字以内），存放在仓库的 .roundtable-checks/ 下并以仓库根目录为工作目录运行，引用仓库模块写 ../src/x.mjs，不满足时抛错或以非零退出，只检查行为和约定的接口，不检查写法，不访问网络。非 Node 项目用 child_process.spawnSync 调用。expect 为 new 时改动前必须失败、改动后必须通过，为 keep 时前后都必须通过（用于重构和防止回退）。脚本用到的接口名须写入 acceptance。把只读文件逐个列入 inputs，共享读写必须串行。不要分配执行人，owner 和 coordinator 留空，由调度器分配。收到 errors 时根据 previous 重写完整草案。possibly-missing 仅提示可能漏列的测试，可列入 files 或 inputs，或在 reason 中说明无需改动并保持原样。返回 {"goal":"目标","constraints":"约束","reason":"","tasks":[{"id":"T1","title":"描述","acceptance":"验收标准","deps":[],"inputs":[],"files":["可写的具体文件路径"],"checks":[{"name":"说明","expect":"new","script":"脚本"}]}]}。'
export function planner(storage,options={}){
 const jobs=new Map(),ask=options.ask??dispatch
 const readUsage=options.readUsage??(process.env.ROUNDTABLE_USAGE_PROBE==='0'?undefined:probeUsage)
 let closing=false
 const save=x=>{
   if(x.dir&&lstatSync(x.dir,{throwIfNoEntry:false})?.isDirectory()){
     const path=join(x.dir,'record.json')
     writeFileSync(path+'.tmp',JSON.stringify(x,null,2))
     renameSync(path+'.tmp',path)
   }
   const current=key(x.room)
   if((storage.get(current)?.version??0)<=x.version)storage.set(current,x)
   storage.set(current+'/'+x.version,x)
 }
 async function savePartial(x){
   try{await partialDelivery(x)}catch{}
   save(x)
 }
 const get=room=>{
   const x=storage.get(key(room))
   if(!closing&&active(x)&&!jobs.has(room)){
     if(x.status==='running'&&x.dir&&lstatSync(join(x.dir,'integration'),{throwIfNoEntry:false})?.isDirectory()){
       clearQuota(x)
       delete x.partial
       delete x.partialTasks
       launchBuild(x,{resume:true})
       return x
     }
     terminate(x,'blocked','服务中断，已保留工作目录。请复核后重新提交计划。')
     save(x)
     savePartial(x).catch(()=>{})
   }
   return x
 }
 function launchBuild(x,settings={}){
   launch(x,async signal=>{
     const needsDelivery=run=>run.status==='done'&&run.head&&run.head!==run.spec.base&&!run.branch
     // Keep intermediate checkpoints. Publish completion with the delivery result.
     await build(x,run=>{if(!needsDelivery(run))save(run)},signal,ask,{...settings,readUsage,usageRecheck:options.usageRecheck})
     if(!needsDelivery(x)||signal.aborted)return
     try{
       const {deliverBranch}=await import('./deliver.mjs')
       if(signal.aborted)return
       await deliverBranch(x)
     }catch{
       x.branchError='无法执行分支交付，请使用交付补丁'
     }
     save(x)
   })
 }
 function release(room,c){
   if(jobs.get(room)===c)jobs.delete(room)
 }
 function launch(x,action){
   const controller=new AbortController()
   jobs.set(x.room,controller)
   save(x)
   const job=Promise.resolve().then(()=>action(controller.signal)).catch(async e=>{
     if(controller.signal.aborted)return
     controller.abort()
     terminate(x,'blocked',(e?.message??String(e)).slice(-1500))
     await savePartial(x)
   }).finally(()=>{
     if(!controller.stopping)release(x.room,controller)
   })
   controller.finished=job
 }
 // Keep the room busy through the last save so polling cannot start recovery.
 function stop(room,c,status,ready=c.finished){
   if(c.stopping)return c.stopping
   c.stopping=ready.then(async()=>{
     const x=storage.get(key(room))
     if(status==='shutdown'){
       if(!active(x))return x
       if(x.status==='running'){
         clearQuota(x)
         x.interruptedAt=new Date().toISOString()
         save(x)
       }else terminate(x,'blocked','后台在生成草案时停止，草案未完成，请重新生成草案。')
     }else if(x.status==='done'&&(x.branch||x.branchError))return x
     else terminate(x,status)
     await savePartial(x)
     return x
   }).finally(()=>release(room,c))
   c.abort()
   return c.stopping
 }
 async function control(input,people,study,access){
   const {room,action,version,hash}=input
   const old=get(room)
   if(!action)return old
   if((old?.version??0)!==version)throw Error('计划版本已变化，请刷新')
   if(action==='plan-stop'){
     const c=jobs.get(room)
     if(!c)throw Error('计划已停止')
     return stop(room,c,'cancelled')
   }
   if(jobs.has(room))throw Error('请先停止当前执行')
   if(action==='plan-decide'){
     const {task,choice}=input
     if(old?.status!=='blocked')throw Error('仅受阻的计划可以提交决定')
     if(!['retry','drop'].includes(choice))throw Error('请选择重试（retry）或放弃（drop）')
     if(!old.sched?.tasks?.some(t=>t.id===task&&t.state==='needs-user'))throw Error('该任务无需用户决定，请刷新')
     if(!old.dir||!lstatSync(join(old.dir,'integration'),{throwIfNoEntry:false})?.isDirectory())throw Error('集成目录不存在，无法继续原计划')
     const x={...old,status:'running'}
     delete x.error
     delete x.partial
     delete x.partialTasks
     delete x.summary
     launchBuild(x,{resume:true,decisions:[{task,choice}]})
     return x
   }
   if(action==='plan-approve'){
     if(old?.status!=='draft'||!hash||hash!==old.hash||digest(old.spec)!==hash)throw Error('审批内容已改变')
     const latest=await snapshot(old.spec.repo)
     if(latest.base!==old.spec.base)throw Error('基准提交已变化，请重新生成草案')
     if(digest(people)!==digest(old.spec.people))throw Error('参与成员已变化，请重新生成草案')
     const dir=join(options.root??root,'runs',randomUUID())
     mkdirSync(dir,{recursive:true,mode:0o700})
     const x={...old,dir,status:'running',approvedAt:new Date().toISOString(),calls:0,messages:[],proposals:[],tasks:structuredClone(old.spec.plan.tasks).map(t=>({...t,state:'pending'}))}
     launchBuild(x)
     return x
   }
   if(!['plan-draft','plan-generate'].includes(action))throw Error('无效计划操作')
   if(people.length<2)throw Error('执行与复核需要至少两位已启用的成员')
   const generate=action==='plan-generate'
   const repo=input.repo||(await import('../projects.mjs')).projectFor(storage,room)?.path
   if(!repo)throw Error('请先打开房间项目')
   const {files=[],...source}=await snapshot(repo,generate)
   const gates=input.test===undefined
     ?(await import('./gates.mjs')).detect(source.repo)
     :[{name:input.test,cmd:commandFor(input.test),timeout:120000,required:true}]
   const command=gates[0]?.cmd??[]
   const x={room,version:version+1,status:'planning'}
   const finish=(plan,repairs=[])=>{
     x.spec={...source,command,gates,people,plan,repairs}
     x.hash=digest(x.spec);x.status='draft';save(x)
   }
   if(!generate){
     const plan=normalize(JSON.parse(input.json),people)
     const missing=[...await checkInputs(source.repo,plan.tasks),...await syntaxErrors(plan.tasks)]
     if(missing.length)throw Error(missing.map(e=>e.detail).join('；'))
     finish(plan)
   }else{
     const summary=study?.phase==='done'?Object.values(study.public?.summary??{})[0]??'':''
     const goal=input.goal?.trim()||study?.question
     if(!goal)throw Error('请填写目标或先完成独立研究')
     launch(x,async signal=>{
       const lead=people.find(p=>p.role==='architect')??people[0]
       const context={op:'plan',goal,summary:clipBytes(String(summary),16000),files,command,
         gates:gates.map(({env,...gate})=>gate),roster:people.map(({who,role})=>({who,role})),people:people.map(p=>p.who)}
       const repairs=[],reported=new Set(),cache=new Map()
       let revision={}
       if(!gates.length)repairs.push({round:0,errors:[],action:'未检测到门禁，执行时不会自动验证，请核对验收标准'})
       for(let round=1;round<=3;round++){
         signal.throwIfAborted()
         const raw=await inWorkspace(lead,access?.root===repo?access:null,planRules,{...context,...revision},
           (rules,data,workspace,permission)=>ask(forStage(lead,'plan'),rules,data,signal,workspace,permission))
         signal.throwIfAborted()
         const fixes=[],errors=[]
         let plan
         try{plan=normalize(raw,people,fixes)}
         catch(e){errors.push({code:e.code??'invalid',task:e.task??'',detail:e.message})}
         if(plan){
           errors.push(...await checkInputs(source.repo,plan.tasks,signal),...await syntaxErrors(plan.tasks,signal))
           signal.throwIfAborted()
           const {analyze}=await import('./impact.mjs')
           for(const task of plan.tasks){
             signal.throwIfAborted()
             const key=JSON.stringify(task.files)
             if(!cache.has(key))cache.set(key,analyze(source.repo,task.files))
             const {direct,transitive,strings}=cache.get(key)
             const listed=new Set([...task.files,...task.inputs])
             for(const {file} of [...direct,...transitive,...strings]){
               const id=task.id+'|'+file
               if(!isTest(file)||listed.has(file)||reported.has(id))continue
               reported.add(id)
               errors.push({code:'possibly-missing',task:task.id,detail:file})
             }
           }
         }
         const invalid=errors.some(e=>e.code!=='possibly-missing')
         const retry=round<3&&errors.length>0
         const action=retry?'请架构席位重写':invalid?'等待用户确认':'自检通过'
         repairs.push({round,errors:[...fixes,...errors],action,reason:typeof raw?.reason==='string'?clipBytes(raw.reason,2000):''})
         if(retry){
           revision={previous:plan??raw,errors}
           if(Buffer.byteLength(JSON.stringify({...context,...revision}))>96000){
             revision.previous=clipBytes(JSON.stringify(plan??raw)??'',12000)
             // Keep the full diagnostics in repairs even if the model input must be shortened.
             revision.errors=errors.slice(0,40).map(e=>({...e,detail:clipBytes(e.detail,800)}))
           }
           continue
         }
         if(!invalid)return finish(plan,repairs)
         terminate(x,'blocked','需要合并任务、串行执行，还是缩小范围？\n'+errors.map(e=>[e.code,e.task,e.detail].join(' ')).join('\n'))
         x.repairs=repairs
         const text=JSON.stringify(raw,null,2)
         if(text!==undefined)x.raw=clipBytes(text)
         save(x)
       }
     })
   }
   return x
 }
 async function close(){
   closing=true
   const all=[...jobs]
   const ready=Promise.allSettled(all.map(([,c])=>c.finished))
   await Promise.all(all.map(([room,c])=>stop(room,c,'shutdown',ready)))
 }
 return {get,control,busy:room=>jobs.has(room),close}
}
