// The approved spec is immutable. Only the execution graph may acquire prerequisites.
export const protocol=`可同时附带 message 字段发布接口约定。不确定时先沟通。下列控制动作一次只选一个，不能同时提交文件。
{"ask":{"to":"成员名或任务编号","question":"问题"}} 请求成员给出接口建议。
{"waitFor":"任务编号","reason":"依赖原因"} 等另一已批准模块集成后再继续。
{"supplement":{"title":"补充步骤","files":["父任务的一个输出"],"acceptance":"可测试的附加条件"}} 将父任务部分文件拆出先行实现，至少留一个父任务输出，不能扩大权限。
{"revision":{"reason":"具体原因","change":{"inputs":["完整读入列表"]},"add":{"id":"T4","title":"新增工作","files":["新增输出"],"deps":[],"acceptance":"标准"}} 请求重新审批。change 仅修改当前任务，add 可选且会成为前置任务。变更约束、目标和接口时说明原因。没有授权的行为不得自行执行。所有通信只写技术要点，勿转发日志、密钥或源码。`
const clean=v=>typeof v==='string'?v.trim().slice(0,1200):''
const requireValue=(ok,msg)=>{if(!ok)throw Error(msg)}
export const specTask=({id,title,acceptance,files,inputs,deps,owner})=>({id,title,acceptance,files,inputs,deps,owner})
export function collaboration(run,update,call,normalize){
 const {plan,people}=run.spec
 const names=people.map(p=>p.who)
 run.messages??=[]
 run.proposals??=[]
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
   if(reply.revision)proposed(t,from,reply.revision)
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
 return {post,context,exchange}
}
