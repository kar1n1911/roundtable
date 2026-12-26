import {extensionArchitect} from './scheduler.mjs'
// The approved spec is immutable. Only the execution graph may acquire prerequisites or outputs.
export const protocol=`可同时附带 message 字段发布接口约定。不确定时先沟通。下列控制动作一次只选一个，不能同时提交文件。
{"ask":{"to":"成员名或任务编号","question":"问题"}} 请求成员给出接口建议。
{"waitFor":"任务编号","reason":"依赖原因"} 等另一已批准模块集成后再继续。
{"op":"extend","files":["相对路径"],"reason":"必须修改的原因"} 仅实现阶段可申请增加可写文件。不可同时提交内容或删除。获批后在新副本继续，保留已有编辑。拒绝后按原范围完成或返回 blocked。
{"supplement":{"title":"补充步骤","files":["父任务的一个输出"],"acceptance":"可测试的附加条件"}} 将父任务部分文件拆出先行实现，至少留一个父任务输出，不能扩大权限。
{"revision":{"reason":"具体原因","change":{"inputs":["完整读入列表"]},"add":{"id":"T4","title":"新增工作","files":["新增输出"],"deps":[],"acceptance":"标准"}} 请求重新审批。change 仅修改当前任务，add 可选且会成为前置任务。变更约束、目标和接口时说明原因。只追加仓库中已有的只读 inputs 时自动批准，随后重新开始本任务。没有授权的行为不得自行执行。所有通信只写技术要点，勿转发日志、密钥或源码。`
const clean=v=>typeof v==='string'?v.trim().slice(0,1200):''
const requireValue=(ok,msg)=>{if(!ok)throw Error(msg)}
export const specTask=({id,title,acceptance,files,inputs,deps,owner})=>({id,title,acceptance,files,inputs,deps,owner})
export function collaboration(run,update,call,normalize,hasFile=async()=>false){
 const {plan,people}=run.spec
 const names=people.map(p=>p.who)
 run.messages??=[]
 run.proposals??=[]
 run.extensions??=[]
 const pending=new Set()
 const key=f=>f.normalize().toLowerCase()
 function conflict(t,keys){
   for(const other of run.tasks){
     if(other===t||['integrated','replaced','dropped'].includes(other.state))continue
     if([...other.files,...other.inputs].some(f=>keys.has(key(f))))return '与未完成任务 '+other.id+' 的读写范围冲突'
   }
   return ''
 }
 async function extend(t,request,assess,now){
   const reason=clean(request.reason),files=[...new Set(request.files)]
   requireValue(reason&&files.length,'扩展须提供文件及原因')
   const keys=new Set(files.map(key))
   requireValue(keys.size===files.length&&!t.files.some(f=>keys.has(key(f))),'重复申请扩展文件')
   const deny=why=>{
     t.extensionDenied={files,reason:why}
     post(t,'调度器','扩展被拒绝：'+why+'。请按原范围完成或返回 blocked。',t.worker,'扩展')
     return false
   }
   // Reserve the whole batch before yielding to the architect. A later applicant
   // cannot acquire it even if the first task finishes while the decision is pending.
   const busy=[...keys].some(k=>pending.has(k))
   const clash=busy?'同一文件已有在先申请':conflict(t,keys)
   if(!clash)for(const k of keys)pending.add(k)
   try{
     const {locked,issue}=clash?{locked:clash}:await assess(files)
     let by='自动审批'
     if(locked||issue){
       by=extensionArchitect(run.sched,t.worker,now)
       if(!by)return deny('没有可用的独立架构席位。'+(locked||issue))
       let decision
       try{
         decision=await call(by,'extend','仅裁定本次扩展申请。不得批准读写冲突、非法路径、删除或绕过门禁。返回 {"approved":true,"reason":"依据"} 或 {"approved":false,"reason":"拒绝原因"}。',
           {task:specTask(t),files,reason,issue:locked||issue,...context(by,t)})
       }catch(e){
         if(!e.actionError)throw e
         return deny('架构席位未能完成裁定。'+(locked||issue))
       }
       if(locked||decision?.approved!==true)return deny(locked||clean(decision?.reason)||issue)
     }
     // Recheck the live graph after any await. Publish both views and the audit
     // entry together through post's single synchronous update.
     const collision=conflict(t,keys)
     if(collision)return deny(collision)
     const scheduled=run.sched.tasks.find(x=>x.id===t.id)
     const outputs=[...t.files,...files]
     scheduled.files=[...outputs]
     t.files=outputs
     t.inputs=t.inputs.filter(f=>!keys.has(key(f)))
     run.extensions.push({task:t.id,files,reason,at:new Date().toISOString(),by})
     post(t,by,'扩展已批准，已保留原改动。'+files.join('、'),t.worker,'扩展')
     return true
   }finally{
     if(!clash)for(const k of keys)pending.delete(k)
   }
 }
 function post(task,from,text,to='全员',kind='消息'){
   const body=clean(text)
   if(!body)return
   run.messages.push({seq:run.messages.length+1,at:new Date().toISOString(),task:task.id,from,to,kind,body})
   update()
 }
 function context(who,t){
   const modules=run.tasks.map(x=>({id:x.id,title:x.title.slice(0,140),state:x.state,owner:x.worker||x.owner,files:x.files,deps:x.deps}))
   const thread=run.messages.filter(m=>m.task===t.id||m.to===who||m.to==='全员'||m.from===who).slice(-10)
   return {members:names,modules,thread}
 }
 function proposed(t,from,v){
   const reason=clean(v?.reason)
   requireValue(reason,'修订缺少原因')
   const proposal={id:run.proposals.length+1,task:t.id,from,reason,at:new Date().toISOString(),state:'待审批'}
   const candidate=structuredClone(plan)
   const target=candidate.tasks.find(x=>x.id===(t.parent||t.id))
   if(v.change&&typeof v.change==='object'){
     for(const k of ['files','inputs','deps','title','acceptance','owner'])if(Object.hasOwn(v.change,k))target[k]=v.change[k]
   }
   if(v.add){
     candidate.tasks.push(v.add)
     if(Array.isArray(target.deps))target.deps=[...new Set([...target.deps,v.add.id])]
   }
   if(v.constraints)candidate.constraints=v.constraints
   if(v.goal)candidate.goal=v.goal
   try{
     const checked=normalize(candidate,people)
     if(JSON.stringify(checked)!==JSON.stringify(plan))proposal.plan=checked
     else proposal.issue='请按建议手动修订'
   }catch(e){proposal.issue=e.message}
   run.proposals.push(proposal)
   post(t,from,reason,'用户','修订')
   throw Error('等待人工修订 · '+reason)
 }
 // Reading one more committed file changes neither the scope nor the result, so nobody has to approve it.
 // It still may not race a task that writes the file, and each task gets two of these.
 async function grantInputs(t,from,v){
   const wanted=v?.change?.inputs
   if(from!==t.worker||!Array.isArray(wanted)||Object.keys(v.change).length!==1||v.add||v.constraints||v.goal||(t.inputGrants??0)>=2)return false
   const fits=inputs=>{
     try{normalize({...plan,tasks:run.tasks.map(x=>x===t?{...specTask(t),inputs}:specTask(x))},people);return true}catch{return false}
   }
   // Judge each path by itself. One directory or missing file in the list must not send the whole request to the user.
   const added=[]
   for(const path of new Set(wanted)){
     if(typeof path!=='string'||t.inputs.includes(path)||t.files.includes(path))continue
     if(fits([...t.inputs,...added,path])&&await hasFile(path))added.push(path)
   }
   if(!added.length)return false
   const inputs=[...t.inputs,...added]
   t.inputs=inputs
   t.inputGrants=(t.inputGrants??0)+1
   t.state='pending'
   post(t,'调度器','已追加只读输入 '+added.join('、')+'。'+clean(v.reason),t.worker,'扩展')
   return true
 }
 function wait(t,who,other,reason){
   const previous=run.tasks.find(x=>x.id===other)
   requireValue(previous&&previous.state!=='integrated'&&!t.deps.includes(other),'等待对象不存在、已完成或已依赖')
   const deps=[...t.deps,other]
   normalize({...plan,tasks:run.tasks.map(x=>x===t?{...specTask(t),deps}:specTask(x))},people)
   t.deps=deps;t.state='pending'
   post(t,who,'等待 '+other+' 集成。'+clean(reason),'全员','依赖')
 }
 function split(t,who,v){
   requireValue(!t.parent&&!t.child&&run.tasks.length<24,'每项任务仅允许拆分一次，计划最多 24 项')
   const subset=v.files
   if(!Array.isArray(subset)||!subset.length||!subset.every(f=>t.files.includes(f))||new Set(subset).size>=t.files.length){
     proposed(t,who,{reason:'补充工作超出可自动拆分范围。'+clean(v.title),add:{...v,id:'Extra'+(run.tasks.length+1),deps:t.deps}})
   }
   let n=1
   while(run.tasks.some(x=>x.id.toLowerCase()==='sub'+n))n++
   const id='Sub'+n
   const child={id,title:v.title,files:subset,inputs:t.inputs,deps:t.deps,owner:t.owner,acceptance:v.acceptance}
   const parent={...specTask(t),deps:[...t.deps,id],inputs:[...new Set([...t.inputs,...subset])],files:t.files.filter(f=>!subset.includes(f))}
   const normalized=normalize({...plan,tasks:[...run.tasks.map(x=>x===t?parent:specTask(x)),child]},people)
   const extra=normalized.tasks.at(-1)
   Object.assign(t,parent,{child:id,state:'pending'})
   run.tasks.push({...extra,parent:t.id,state:'pending'})
   post(t,who,'新增前置任务 '+id+' · '+child.title,'全员','拆分')
 }
 async function exchange(t,from,reply){
   post(t,from,reply.message)
   if(reply.blocked&&from===t.worker&&t.extensionDenied){
     const original=plan.tasks.find(x=>x.id===(t.parent||t.id))
     const files=[...new Set([...original.files,...t.files,...t.extensionDenied.files])]
     proposed(t,from,{reason:reply.blocked,change:{files}})
   }
   if(reply.revision){
     if(await grantInputs(t,from,reply.revision))return 'defer'
     proposed(t,from,reply.revision)
   }
   if(reply.waitFor){wait(t,from,reply.waitFor,reply.reason);return 'defer'}
   if(reply.supplement){split(t,from,reply.supplement);return 'defer'}
   if(!reply.ask&&!reply.blocked)return 'finish'
   const question=clean(reply.ask?.question||reply.blocked)
   const to=reply.ask?.to
   const other=run.tasks.find(x=>x.id===to)
   const peer=names.includes(to)?to:other?.worker||other?.owner||[plan.coordinator,t.reviewer,t.worker,...names].find(x=>x&&x!==from)
   requireValue(question&&peer!==from&&names.includes(peer),'提问必须指向其他成员')
   if((t.consults??0)>=2)proposed(t,from,{reason:'两轮咨询后仍受阻。'+question})
   t.consults=(t.consults??0)+1
   t.state='consulting'
   post(t,from,question,peer,'提问')
   const result=await call(peer,'consult','作为协作成员，针对提问给出可操作的模块接口或排障建议，返回 {"reply":"具体说明"}。也可返回 waitFor 或 revision。'+protocol,
     {task:specTask(t),from,question,...context(peer,t)})
   if(result.revision)proposed(t,peer,result.revision)
   if(result.waitFor){wait(t,peer,result.waitFor,result.reason);return 'defer'}
   requireValue(clean(result.reply),'未收到有效答复')
   post(t,peer,result.reply,from,'答复')
   return 'retry'
 }
 return {post,context,exchange,extend}
}
