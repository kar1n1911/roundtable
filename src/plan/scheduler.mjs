// Pure state transitions shared by the simulator and build.mjs.
// The user supplies a goal and approves a plan. Staffing, placement, reviewer choice, retries, escalation
// and quota pacing are all decided here, the way a cluster scheduler places pods without asking the user.

export const MIN=60000
// Percent of the five-hour window kept back. Below it a member gets no new task and only finishes work in hand.
export const RESERVE=25
// Once a plan has started, its remaining tasks are work in hand: they only stop below this floor, so an approved
// plan is not left half done. The reserve is checked once, against the whole plan, before its first task starts.
export const FLOOR=10
// A plan too large for the reserve still starts on a nearly fresh window and pauses at the floor when it runs low.
const FRESH=90
export const KINDS=['design','implement','docs','review']
const BACKOFF=[1*MIN,3*MIN]
const COOLDOWN=10*MIN
const SLACK=0.1+1e-9
const TERMINAL=new Set(['integrated','replaced','dropped'])

// Default profiles by runtime: relative skill (0..1), wall minutes per call and percent of the five-hour window per call.
// agy makes dozens of model requests per call, so it is slow and expensive for multi-step implementation but strong at docs.
const BASE={
 claude:{skill:{design:0.95,implement:0.8,docs:0.75,review:0.95},minutes:{design:8,implement:12,docs:6,review:5},cost:{design:6,implement:10,docs:4,review:4}},
 codex:{skill:{design:0.8,implement:0.95,docs:0.7,review:0.85},minutes:{design:6,implement:6,docs:4,review:4},cost:{design:5,implement:8,docs:3,review:3}},
 agy:{skill:{design:0.75,implement:0.6,docs:0.9,review:0.7},minutes:{design:15,implement:20,docs:10,review:8},cost:{design:8,implement:15,docs:6,review:5}},
 oauth:{skill:{design:0.8,implement:0.5,docs:0.7,review:0.8},minutes:{design:3,implement:5,docs:3,review:2},cost:{design:3,implement:5,docs:2,review:2}},
 local:{skill:{design:0.4,implement:0.3,docs:0.5,review:0.4},minutes:{design:4,implement:6,docs:3,review:2},cost:{design:0,implement:0,docs:0,review:0}},
}
const KIND_LABEL={design:'设计',implement:'实现',docs:'文档',review:'复核',redesign:'重新设计'}

export function companyOf({runtime,model=''}){
 if(runtime==='codex'||runtime==='oauth')return 'openai'
 if(runtime==='claude')return 'anthropic'
 if(runtime==='agy'){
   const id=String(model).toLowerCase()
   if(id.startsWith('claude-'))return 'anthropic'
   if(id.startsWith('gpt-'))return 'openai'
   return 'google'
 }
 return runtime||'local'
}
export function profileFor(m){
 const base=BASE[m.runtime]??BASE.local,o=m.profile??{}
 return {company:companyOf(m),slots:o.slots??1,skill:{...base.skill,...o.skill},minutes:{...base.minutes,...o.minutes},cost:{...base.cost,...o.cost}}
}
export function inferKind(t){
 if(KINDS.includes(t.kind))return t.kind
 const files=t.files??[]
 if(!files.length)return 'design'
 if(files.every(f=>/\.(md|txt)$/i.test(f)))return 'docs'
 return 'implement'
}
// Every live member within SLACK of the best skill for a kind is staffed for it. Users never pick roles.
export function staff(members){
 const live=members.filter(m=>!m.paused),out={}
 for(const k of KINDS){
   const best=Math.max(...live.map(m=>m.profile.skill[k]))
   out[k]=live.filter(m=>m.profile.skill[k]>=best-SLACK).map(m=>m.who)
 }
 return out
}

export function createPlan({goal='',tasks,members,now=0,author=''}){
 const ms=members.map(m=>({who:m.who,runtime:m.runtime,model:m.model??'',role:m.role,paused:!!m.paused,profile:profileFor(m),running:0,
   quota:{remaining:m.quota?.remaining??100,resetAt:m.quota?.resetAt??null},cooldownUntil:0}))
 if(!ms.some(m=>!m.paused))throw Error('没有可用成员')
 const s={goal,...(author?{author}:{}),members:ms,staffing:staff(ms),tasks:tasks.map(t=>task0(t)),log:[],status:'running',wakeAt:null,started:now}
 const ids=new Set(s.tasks.map(t=>t.id))
 for(const t of s.tasks)for(const d of t.deps)if(!ids.has(d))throw Error(t.id+' 依赖未知任务 '+d)
 note(s,now,'自动分工：'+KINDS.map(k=>KIND_LABEL[k]+' '+s.staffing[k].join('、')).join('；'))
 return s
}
function task0(t,extra={}){
 return {id:t.id,title:t.title??t.id,kind:inferKind(t),deps:[...(t.deps??[])],files:[...(t.files??[])],state:'pending',
   attempts:0,failures:0,timeouts:0,excluded:[],gen:0,pinned:t.owner||null,...(t.checks?.length?{checked:true}:{}),...extra}
}
const member=(s,who)=>s.members.find(m=>m.who===who)
const taskOf=(s,id)=>s.tasks.find(t=>t.id===id)
function note(s,now,text){s.log.push({at:now,text})}
const left=m=>m.quota.remaining
const free=(m,now)=>!m.paused&&m.running<m.profile.slots&&!(m.cooldownUntil>now)
// New work must leave the reserve intact. Work already in hand (reviews, repairs, redesigns) only needs some quota left.
// Profile costs are calibrated against the five-hour window. When the binding reading is the weekly window
// (reset more than five hours away), one call takes only a small share of it, so charge a fifth.
export const WEEKLY_SHARE=0.2
export function costIn(m,kind,now){
 const c=m.profile.cost[kind]
 return m.quota.resetAt!=null&&m.quota.resetAt-now>300*MIN?Math.ceil(c*WEEKLY_SHARE):c
}
// Plans saved before the begun flag existed count as started once any task has been handed out.
const begun=s=>!!s?.begun||!!s?.tasks?.some(t=>t.worker||t.attempts>0||t.state==='integrated')
// Implementation this member is expected to carry for the rest of the plan. Reviews are work in hand and not counted.
export function planCost(s,m,now){
 let c=0
 for(const t of s.tasks){
   if(TERMINAL.has(t.state)||!['pending','ready'].includes(t.state))continue
   const pool=s.staffing[t.kind]??[]
   const share=t.pinned?(t.pinned===m.who?1:0):pool.includes(m.who)?1/pool.length:0
   c+=share*costIn(m,t.kind,now)
 }
 return Math.ceil(c)
}
// What the rest of the plan will still take from this member, including calls in flight that no reading shows yet.
export function owed(s,m,now){
 let c=planCost(s,m,now)
 for(const t of s.tasks)if(t.running?.who===m.who)c+=costIn(m,t.running.op==='implement'?t.kind:t.running.op==='review'?'review':'design',now)
 return c
}
function fits(m,kind,mode,now,s){
 if(mode!=='new')return left(m)>0
 if(begun(s))return left(m)-costIn(m,kind,now)>=FLOOR
 return left(m)-planCost(s,m,now)>=RESERVE||left(m)>=FRESH
}
function score(m,kind){return m.profile.skill[kind]*10+left(m)/20-m.profile.minutes[kind]/30}
const best=(list,kind,bonus=()=>0)=>[...list].sort((a,b)=>score(b,kind)+bonus(b)-score(a,kind)-bonus(a)||a.who.localeCompare(b.who))[0]

// Like consultations, decisions queue behind any current call for this member.
export function extensionArchitect(s,worker,now){
 const live=s.members.filter(m=>m.who!==worker&&!m.paused&&m.cooldownUntil<=now&&fits(m,'design','wrapup'))
 const explicit=live.filter(m=>m.role==='architect')
 const staffed=live.filter(m=>s.staffing.design.includes(m.who))
 return best(explicit.length?explicit:staffed.length?staffed:live,'design')?.who
}

function refresh(s,now){
 for(const m of s.members)if(m.quota.resetAt!=null&&now>=m.quota.resetAt){
   m.quota={remaining:100,resetAt:null}
   note(s,now,m.who+' 额度已重置')
 }
}
function waitFor(s,t,now,reason){
 if(t.waiting===reason)return
 t.waiting=reason
 note(s,now,t.id+' 等待：'+reason)
}
function place(s,t,now){
 if(t.pinned){
   const m=member(s,t.pinned)
   if(m&&!m.paused&&!t.excluded.includes(m.who)){
     if(free(m,now)&&fits(m,t.kind,'wrapup'))return m
     waitFor(s,t,now,m.who+' 收尾中，返工留给原执行人')
     return null
   }
   t.pinned=null
 }
 const usable=m=>m&&!m.paused&&!t.excluded.includes(m.who)
 const staffed=s.staffing[t.kind].map(w=>member(s,w)).filter(usable)
 // Only an unexpected loss (quota exhausted mid-task, member gone) widens the pool. Pacing never moves work to another provider.
 const pool=staffed.length&&!t.remedy?staffed:s.members.filter(usable)
 const mode=t.remedy?'wrapup':'new'
 const ok=pool.filter(m=>free(m,now)&&fits(m,t.kind,mode,now,s))
 // Whoever wrote the acceptance checks implements the task only when nobody else can.
 if(ok.length)return best(ok,t.kind,m=>t.checked&&m.who===s.author?-5:0)
 const low=pool.filter(m=>!fits(m,t.kind,mode,now,s))
 if(low.length===pool.length&&pool.length){
   const at=Math.min(...low.map(m=>m.quota.resetAt??Infinity))
   const why=begun(s)?'，低于计划内底线 '+FLOOR+'%，暂停计划':'，整轮预计 '+pool.map(m=>planCost(s,m,now)+'%').join('、')+'，低于保留线不开新任务'
   waitFor(s,t,now,pool.map(m=>m.who+' 剩余 '+left(m)+'%'+(m.reserved?'（已为先批准的计划留出 '+m.reserved+'%）':'')).join('、')+why+(Number.isFinite(at)?'，等待额度重置':''))
 }else waitFor(s,t,now,'等待 '+pool.map(m=>m.who).join('、')+' 空闲')
 return null
}
function pickReviewer(s,t,now){
 const worker=member(s,t.worker)
 const live=s.members.filter(m=>!m.paused&&m.who!==t.worker&&!t.reviewExcluded?.includes(m.who)&&fits(m,'review','wrapup'))
 if(!live.length&&!s.members.some(m=>!m.paused&&m.who!==t.worker)){
   if(free(worker,now)&&fits(worker,'review','wrapup')){t.selfReview=true;return worker}
   return null
 }
 // 显式角色优先于跨公司。同为可用复核人时，优先选择另一家公司。
 const reviewers=live.filter(m=>m.role==='reviewer'&&free(m,now))
 if(reviewers.length){
   const external=reviewers.filter(m=>m.profile.company!==worker.profile.company)
   return best(external.length?external:reviewers,'review')
 }
 // A staffed reviewer from another company is worth waiting for while it is only busy; then any other company, then anyone.
 const external=live.filter(m=>m.profile.company!==worker.profile.company)
 const staffed=external.filter(m=>s.staffing.review.includes(m.who))
 const pool=staffed.length?staffed:external.length?external:live
 const ok=pool.filter(m=>free(m,now))
 if(!ok.length){waitFor(s,t,now,'等待复核人 '+pool.map(m=>m.who).join('、')+' 空闲');return null}
 return best(ok,'review',m=>s.staffing.review.includes(m.who)?2:0)
}
function pickArchitect(s,t,now){
 const live=s.members.filter(m=>!m.paused&&!t.designExcluded?.includes(m.who)&&fits(m,'design','wrapup'))
 const staffed=live.filter(m=>s.staffing.design.includes(m.who))
 const pool=(staffed.length?staffed:live)
 const ok=pool.filter(m=>free(m,now))
 if(!ok.length){waitFor(s,t,now,'等待架构席位空闲');return null}
 return best(ok,'design',m=>m.who===t.worker?-5:0)
}
function dependents(s,id,seen=new Set()){
 for(const t of s.tasks)if(!TERMINAL.has(t.state)&&t.deps.includes(id)&&!seen.has(t.id)){seen.add(t.id);dependents(s,t.id,seen)}
 return seen.size
}

// One scheduling pass. Returns the calls to start now. Work in hand goes first: reviews, repairs, redesigns, then new tasks.
export function tick(s,now){
 refresh(s,now)
 const actions=[]
 const start=(t,op,m,kind)=>{
   m.running++
   if(op==='implement')s.begun=true
   t.running={op,who:m.who,at:now}
   delete t.waiting
   actions.push({op,task:t.id,who:m.who,kind,estimate:costIn(m,kind,now),minutes:m.profile.minutes[kind]})
   note(s,now,(op==='review'?'复核 ':op==='redesign'?'重新设计 ':'分配 ')+t.id+' → '+m.who+'（'+KIND_LABEL[op==='implement'?kind:op]+(op==='implement'&&t.attempts>0?'·返工':'')+(t.remedy?'·额度意外耗尽后的补救':'')+'）')
 }
 for(const t of s.tasks)if(t.state==='pending'&&t.deps.every(d=>taskOf(s,d)?.state==='integrated'))t.state='ready'
 for(const t of s.tasks.filter(t=>t.state==='awaiting-review'&&!(t.notBefore>now))){
   const m=pickReviewer(s,t,now)
   if(m){t.reviewer=m.who;t.state='reviewing';start(t,'review',m,'review')}
 }
 for(const t of s.tasks.filter(t=>t.state==='redesign'&&!(t.notBefore>now))){
   const m=pickArchitect(s,t,now)
   if(m){t.state='redesigning';start(t,'redesign',m,'design')}
 }
 const ready=s.tasks.filter(t=>t.state==='ready'&&!(t.notBefore>now))
   .map((t,i)=>({t,i,pin:t.pinned?1:0,crit:dependents(s,t.id)}))
   .sort((a,b)=>b.pin-a.pin||b.crit-a.crit||a.i-b.i).map(x=>x.t)
 for(const t of ready){
   const m=place(s,t,now)
   if(!m)continue
   t.worker=m.who;t.state='implementing'
   start(t,'implement',m,t.kind)
   t.remedy=false
 }
 const times=[...s.members.flatMap(m=>[m.quota.resetAt,m.cooldownUntil]),...s.tasks.map(t=>t.notBefore)].filter(x=>x>now)
 s.wakeAt=times.length?Math.min(...times):null
 const busy=s.members.some(m=>m.running>0)
 if(s.tasks.every(t=>TERMINAL.has(t.state)))s.status='done'
 else if(actions.length||busy)s.status='running'
 else if(s.wakeAt!=null&&s.tasks.some(t=>['ready','awaiting-review','redesign'].includes(t.state)))s.status='waiting'
 else if(s.tasks.some(t=>t.state==='needs-user'))s.status='needs-decision'
 else s.status='stuck'
 return actions
}

// Feed back a finished call or an outside event. Events:
// {type:'done',task,who,used?,error?:{class:'transient'|'quota'|'timeout'|'fatal',resetAt?},gate?,approved?,reason?,tasks?}
// {type:'quota',who,remaining,resetAt}  {type:'restart'}  {type:'decide',task,choice:'retry'|'drop'}
export function report(s,ev,now){
 if(ev.type==='quota'){
   const m=member(s,ev.who)
   if(m){
     m.quota={remaining:ev.remaining,resetAt:ev.resetAt??null}
     if(ev.reserved)m.reserved=ev.reserved
     else delete m.reserved
   }
   return
 }
 if(ev.type==='restart'){
   // Backend restarted: nothing in flight survives, everything finished stays. The plan resumes instead of ending blocked.
   for(const m of s.members)m.running=0
   for(const t of s.tasks){
     if(!t.running)continue
     const op=t.running.op
     delete t.running
     if(op==='implement'){t.state='ready';t.pinned=t.worker}
     else if(op==='review')t.state='awaiting-review'
     else t.state='redesign'
   }
   note(s,now,'后台重启，在途工作回到队列，已集成的任务保留')
   return
 }
 if(ev.type==='decide'){
   const t=taskOf(s,ev.task)
   if(t?.state!=='needs-user')return
   if(ev.choice==='drop'){
     t.state='dropped'
     for(const x of s.tasks)x.deps=x.deps.filter(d=>d!==t.id)
     note(s,now,'用户决定放弃 '+t.id)
   }else{
     Object.assign(t,{state:'ready',attempts:0,failures:0,timeouts:0,pinned:null,excluded:[],reviewExcluded:[],designExcluded:[]})
     delete t.question
     delete t.memberErrors
     note(s,now,'用户决定重试 '+t.id)
   }
   return
 }
 const t=taskOf(s,ev.task),m=member(s,ev.who)
 if(!t?.running||t.running.who!==ev.who)return
 const op=t.running.op
 delete t.running
 m.running=Math.max(0,m.running-1)
 if(ev.error)return fail(s,t,m,op,ev.error,now)
 delete t.memberErrors
 m.quota.remaining=Math.max(0,left(m)-(ev.used??costIn(m,op==='implement'?t.kind:op==='review'?'review':'design',now)))
 if(ev.defer){
   const {files,deps,child}=ev.defer
   if(child)s.tasks.push(task0(child))
   Object.assign(t,{files:[...files],deps:[...deps],kind:inferKind({files}),state:'pending',pinned:t.worker})
   note(s,now,t.id+(deps.some(d=>taskOf(s,d)?.state!=='integrated')?' 等待前置任务集成':' 稍后重新开始'))
   return
 }
 if(op==='implement'){
   t.failures=0;t.timeouts=0
   if(ev.gate===false)return reject(s,t,'门禁未通过'+(ev.reason?'：'+ev.reason:''),now)
   t.state='awaiting-review'
   return
 }
 if(op==='review'){
   if(ev.approved){t.state='integrated';t.pinned=null;note(s,now,t.id+' 复核通过，已集成');return}
   return reject(s,t,ev.reason??'复核驳回',now)
 }
 if(op==='redesign')return replace(s,t,ev.tasks??[],now)
}
// First rejection goes back to the same implementer with feedback. The second escalates to a redesign; a redesigned task
// that fails twice again is the only point where the user is asked, and then only for a decision.
function reject(s,t,reason,now){
 t.attempts++
 t.feedback=reason
 if(t.attempts<2){
   t.state='ready';t.pinned=t.worker
   note(s,now,t.id+' 驳回（第 1 次），交回 '+t.worker+' 返工：'+reason)
   return
 }
 t.pinned=null
 if(t.gen>=1){
   t.state='needs-user'
   t.question=t.id+' 重新设计后仍两次未通过（'+reason+'）。放弃该任务，还是保留现状再试一次？'
   note(s,now,t.id+' 需要用户决定，其他任务继续')
   return
 }
 t.state='redesign'
 note(s,now,t.id+' 第 2 次驳回，升级为重新设计，不做第三次原样重试')
}
function fail(s,t,m,op,err,now){
 const message=err.message||t.id+' 无法继续，请检查成员和任务设置'
 const stop=()=>{
   t.state='needs-user'
   t.question=message
   if(t.memberErrors?.length){
     // Keep the first cause visible even when the run stores only the last 1500 characters.
     const [first,...rest]=t.memberErrors
     rest.push({who:m.who,message})
     const limit=Math.floor((1500-first.message.length)/rest.length)
     t.question=first.message+rest.map(e=>('\n'+e.who+'：'+e.message).slice(0,limit)).join('')
   }
   note(s,now,t.id+' 受阻：'+t.question)
 }
 // The executor already applied the continuation policy to its live edit copy.
 // A fresh worktree cannot resume that call. Respect hard limits and scope errors too.
 if(err.exhausted)return stop()
 const requeue=()=>{
   if(op==='implement')t.state='ready'
   else if(op==='review')t.state='awaiting-review'
   else t.state='redesign'
 }
 if(err.class==='quota'){
   // Unknown reset time: assume the five-hour window so the plan wakes up on its own.
   m.quota={remaining:0,resetAt:err.resetAt>now?err.resetAt:now+300*MIN}
   requeue()
   if(op==='implement'){t.pinned=null;t.remedy=true}
   note(s,now,m.who+' 额度意外耗尽，'+t.id+' 交由其他成员补救，或等到重置')
   return
 }
 if(err.class==='timeout'&&op==='implement'){
   t.timeouts++
   if(t.timeouts<2){requeue();t.pinned=m.who;note(s,now,t.id+' 超时，保留改动由 '+m.who+' 继续');return}
   return reject(s,t,'连续超时，任务可能过大',now)
 }
 if(err.class==='transient'||err.class==='timeout'){
   // Allow one more dispatch after cooling down, without renewing the retry budget.
   if(++t.failures>BACKOFF.length+1)return stop()
   requeue()
   if(t.failures<=BACKOFF.length){
     t.notBefore=now+BACKOFF[t.failures-1]
     if(op==='implement')t.pinned=m.who
     note(s,now,t.id+' 网络或限流中断，'+BACKOFF[t.failures-1]/MIN+' 分钟后由 '+m.who+' 重试')
     return
   }
   t.pinned=null
   m.cooldownUntil=now+COOLDOWN
   note(s,now,m.who+' 连续中断，冷却 '+COOLDOWN/MIN+' 分钟')
   return
 }
 // Fatal: the member cannot do this task (not signed in, CLI broken). Exclude it for this task and cool it down.
 const key=op==='review'?'reviewExcluded':op==='redesign'?'designExcluded':'excluded'
 const excluded=t[key]??=[]
 excluded.push(m.who)
 if(!s.members.some(x=>!x.paused&&!excluded.includes(x.who)&&(op!=='review'||x.who!==t.worker)))return stop()
 t.memberErrors??=[]
 t.memberErrors.push({who:m.who,message:message.slice(0,1200)})
 requeue()
 t.pinned=null
 m.cooldownUntil=now+3*COOLDOWN
 note(s,now,m.who+' 无法完成 '+t.id+'（'+(err.message??'调用失败')+'），换人并冷却')
}
function replace(s,t,parts,now){
 if(!parts.length){
   t.state='needs-user'
   t.question=t.id+' 无法拆分或改写。放弃该任务，还是再试一次？'
   note(s,now,t.id+' 重新设计没有给出方案，需要用户决定')
   return
 }
 const made=parts.map(p=>task0(p,{gen:t.gen+1,origin:t.id,deps:[...new Set([...t.deps,...(p.deps??[])])]}))
 t.state='replaced'
 s.tasks.push(...made)
 const ids=made.map(x=>x.id)
 for(const x of s.tasks)if(x.deps.includes(t.id))x.deps=[...x.deps.filter(d=>d!==t.id),...ids]
 note(s,now,t.id+' 拆分为 '+ids.join('、'))
}

// Discrete-event simulation with a virtual clock. outcome(action,state,now) decides each call's result.
// Also serves as the pre-run forecast: expected duration and quota use per member.
export function simulate(plan,{outcome=()=>({}),start=0,events=[],maxSteps=10000}={}){
 const s=structuredClone(plan),flying=[],usage={}
 const queue=[...events].sort((a,b)=>a.at-b.at)
 let now=start
 for(let i=0;i<maxSteps;i++){
   while(queue.length&&queue[0].at<=now){
     const e=queue.shift()
     if(e.type==='restart')flying.length=0
     report(s,e,now)
   }
   for(const a of tick(s,now)){
     const r=outcome(a,s,now)??{}
     flying.push({a,r,end:now+(r.minutes??a.minutes)*MIN})
   }
   if(['done','needs-decision','stuck'].includes(s.status)&&!queue.length)break
   const next=Math.min(...flying.map(f=>f.end),s.wakeAt??Infinity,queue[0]?.at??Infinity)
   if(!Number.isFinite(next))break
   now=next
   for(const f of flying.filter(f=>f.end<=now)){
     flying.splice(flying.indexOf(f),1)
     const used=f.r.error?0:(f.r.used??f.a.estimate)
     usage[f.a.who]=(usage[f.a.who]??0)+used
     report(s,{type:'done',task:f.a.task,who:f.a.who,...f.r,used},now)
   }
 }
 return {state:s,start,end:now,usage}
}
export function forecast(sim){
 const mins=Math.round((sim.end-sim.start)/MIN)
 const done=sim.state.tasks.filter(t=>t.state==='integrated').length
 const time=mins<180?mins+' 分钟':mins<2880?Math.round(mins/60)+' 小时':Math.round(mins/1440)+' 天'
 return '预计 '+time+'完成 '+done+' 个任务；额度消耗 '+Object.entries(sim.usage).map(([w,u])=>w+' '+u+'%').join('、')
}
