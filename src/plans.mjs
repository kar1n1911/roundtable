import {inWorkspace} from './runtime.mjs'
import {forStage} from './effort.mjs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {execFile} from 'node:child_process'
import {mkdirSync,writeFileSync,renameSync} from 'node:fs'
import {build,normalize,commandFor,digest,snapshot,dispatch,partialDelivery} from './build.mjs'
import {root} from './bus.mjs'
const key=room=>'plan/'+room
const inHead=(repo,path,signal)=>new Promise((ok,fail)=>execFile('git',['cat-file','-e','HEAD:'+path.replaceAll('\\','/')],{cwd:repo,windowsHide:true,...(signal?{signal}:{})},err=>{
 if(!err)ok(true)
 else if(!signal?.aborted&&typeof err.code==='number')ok(false)
 else fail(err)
}))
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
 if(!need.size)return
 const list=[...need],exists=new Map()
 let idx=0
 await Promise.all(Array.from({length:Math.min(8,list.length)},async()=>{
   while(idx<list.length){
     const p=list[idx++]
     exists.set(p,await inHead(repo,p,signal))
   }
 }))
 const missing=perTask.flatMap(([id,check])=>{
   const bad=check.filter(p=>!exists.get(p))
   return bad.length?[`${id} 的输入文件不存在：${bad.join('、')}`]:[]
 })
 if(missing.length)throw Error(missing.join('；'))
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
export function planner(storage,options={}){
 const jobs=new Map(),ask=options.ask??dispatch
 const save=x=>{
   if(x.dir){
     const path=join(x.dir,'record.json')
     writeFileSync(path+'.tmp',JSON.stringify(x,null,2))
     renameSync(path+'.tmp',path)
   }
   storage.set(key(x.room),x)
   storage.set(key(x.room)+'/'+x.version,x)
 }
 const get=room=>{
   const x=storage.get(key(room))
   if(x&&['running','planning'].includes(x.status)&&!jobs.has(room)){
     x.status='blocked';x.error='服务中断，已保留工作目录。请复核后重新提交计划。';save(x)
   }
   return x
 }
 function launch(x,action){
   const controller=new AbortController()
   jobs.set(x.room,controller)
   save(x)
   const job=Promise.resolve().then(()=>action(controller.signal)).catch(async e=>{
     if(controller.signal.aborted)return
     x.status='blocked';x.error=(e?.message??String(e)).slice(-1500)
     try{await partialDelivery(x)}catch{}
     save(x)
   }).finally(()=>{if(jobs.get(x.room)===controller)jobs.delete(x.room)})
   controller.finished=job
 }
 async function control(input,people,study,access){
   const {room,action,version,hash}=input
   const old=get(room)
   if(!action)return old
   if((old?.version??0)!==version)throw Error('计划版本已变化，请刷新')
   if(action==='plan-stop'){
     const c=jobs.get(room)
     if(!c)throw Error('计划已停止')
     c.abort();await c.finished
     const x=storage.get(key(room));x.status='cancelled'
     try{await partialDelivery(x)}catch{}
     save(x);return x
   }
   if(jobs.has(room))throw Error('请先停止当前执行')
   if(action==='plan-approve'){
     if(old?.status!=='draft'||!hash||hash!==old.hash||digest(old.spec)!==hash)throw Error('审批内容已改变')
     const latest=await snapshot(old.spec.repo)
     if(latest.base!==old.spec.base)throw Error('基准提交已变化，请重新生成草案')
     if(digest(people)!==digest(old.spec.people))throw Error('参与成员已变化，请重新生成草案')
     const dir=join(options.root??root,'runs',randomUUID())
     mkdirSync(dir,{recursive:true,mode:0o700})
     const x={...old,dir,status:'running',approvedAt:new Date().toISOString(),calls:0,messages:[],proposals:[],tasks:structuredClone(old.spec.plan.tasks).map(t=>({...t,state:'pending'}))}
     launch(x,signal=>build(x,save,signal,ask))
     return x
   }
   if(!['plan-draft','plan-generate'].includes(action))throw Error('无效计划操作')
   if(people.length<2)throw Error('执行与复核需要至少两位已启用的成员')
   const source=await snapshot(input.repo)
   const command=commandFor(input.test)
   const x={room,version:version+1,status:'planning'}
   const finish=async(raw,signal)=>{
     const plan=normalize(raw,people)
     await checkInputs(source.repo,plan.tasks,signal)
     signal?.throwIfAborted()
     x.spec={...source,command,people,plan}
     x.hash=digest(x.spec);x.status='draft';save(x)
   }
   if(action==='plan-draft')await finish(JSON.parse(input.json))
   else{
     const summary=study?.phase==='done'?Object.values(study.public.summary)[0]:''
     const goal=input.goal?.trim()||study?.question
     if(!goal)throw Error('请填写目标或先完成独立研究')
     launch(x,async signal=>{
       const lead=people.find(p=>p.role==='architect')??people[0]
       const raw=await inWorkspace(lead,access?.root===input.repo?access:null,'把执行所需的只读文件逐个列入 inputs。根据 roster 的角色专长分工，优先把实现交给工程师，实验设计与测试交给实验分析员。把目标拆分为可独立测试的小任务。返回 {"goal":"目标","constraints":"约束","coordinator":"","tasks":[{"id":"T1","title":"描述","acceptance":"验收标准","deps":[],"inputs":[],"files":["可写的具体文件路径"],"owner":""}]}。coordinator 和 owner 留空表示自主认领，或填成员名。共享读写必须串行。',{op:'plan',goal,summary,command,roster:people.map(({who,role})=>({who,role})),people:people.map(p=>p.who)},(rules,data,workspace,permission)=>ask(forStage(lead,'plan'),rules,data,signal,workspace,permission))
       signal.throwIfAborted()
       try{await finish(raw,signal)}catch(e){
         if(signal.aborted)return
         x.status='blocked'
         x.error=(e?.message??String(e)).slice(-1500)
         const text=JSON.stringify(raw,null,2)
         if(text!==undefined)x.raw=clipBytes(text)
         save(x)
       }
     })
   }
   return x
 }
 return {get,control,busy:room=>jobs.has(room),async close(){const all=[...jobs.values()];for(const c of all)c.abort();await Promise.allSettled(all.map(c=>c.finished))}}
}
