// Decides who works on what outside a plan: research seats, the editor, the input budget and who answers
// a discussion message. Pure functions. The user can still name members, everything else is decided here.
import {companyOf,costIn,profileFor,RESERVE} from '../plan/scheduler.mjs'
import {seats as entries,nextName} from './profiles.mjs'

// An unread quota counts as half left, so a member with known headroom goes first.
const UNKNOWN=50
// A different company only helps when its model can carry the topic.
const CAPABLE=0.5
const kinds={review:'审查',docs:'写作',implement:'实现',design:'分析'}
const words={
 review:/审计|审查|审阅|评审|复核|风险|漏洞|缺陷|隐患|安全|反例|找出问题|\b(?:audit|review|risks?|bugs?|vulnerabilit(?:y|ies)|security)\b/i,
 docs:/撰写|编写文档|写一[篇份]|文档|文案|润色|翻译|摘要|\b(?:documentation|docs|draft|translate|rewrite|summari[sz]e)\b/i,
 implement:/实现|修复|编码|重构|报错|调试|测试用例|\b(?:implement|fix|refactor|debug|stack trace)\b/i,
 design:/架构|设计|方案|选型|取舍|比较|规划|\b(?:architecture|design|trade-?offs?|compare|approach)\b/i
}
const roleKinds={architect:'design',theorist:'design',researcher:'design',experimenter:'design',engineer:'implement',
 auditor:'review',reviewer:'review',skeptic:'review',recorder:'docs'}
const kindOf=text=>Object.keys(words).find(k=>words[k].test(text))

export function studyTopic(question='',workflow=null){
 if(workflow?.mode==='full')return {kind:'review',seats:3}
 if(workflow?.mode==='quick')return {kind:'docs',seats:2}
 const kind=kindOf(question)
 if(kind==='review')return {kind,seats:/审计|全面|彻底|\baudit\b/i.test(question)?3:2}
 return {kind:kind==='docs'?'docs':'design',seats:2}
}
const clock=at=>new Date(at).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false})

// Two seats by default from different companies, a third for audits. Starting a study is new work, so a member
// that would drop below the reserve is left out.
export function chooseStudy({people,usage=new Map(),topic,required=[],now=Date.now()}){
 const rows=people.map(p=>{
   const profile=profileFor(p),q=usage.get(p.who),remaining=q?.remaining??UNKNOWN,resetAt=q?.resetAt??null
   const m={profile,quota:{remaining,resetAt}}
   const cost=costIn(m,topic.kind,now)+costIn(m,'review',now)
   return {who:p.who,role:p.role,company:companyOf(p),known:!!q,remaining,resetAt,cost,skill:profile.skill,
     low:!!q&&remaining-cost<RESERVE,score:profile.skill[topic.kind]*10+remaining/20-cost/5}
 }).sort((a,b)=>b.score-a.score||a.cost-b.cost||a.who.localeCompare(b.who))
 const picked=rows.filter(r=>required.includes(r.who))
 const pool=rows.filter(r=>!r.low&&!picked.includes(r))
 for(const r of pool){
   if(picked.length>=topic.seats)break
   if(r.skill[topic.kind]>=CAPABLE&&!picked.some(x=>x.company===r.company))picked.push(r)
 }
 for(const r of pool)if(picked.length<2&&!picked.includes(r))picked.push(r)
 if(picked.length<2){
   const low=rows.filter(r=>r.low&&!picked.includes(r))
   if(!low.length)throw Error('请先启动至少两位成员')
   const resets=low.map(r=>r.resetAt).filter(Boolean)
   throw Error('额度不足以开始新研究：'+low.map(r=>r.who+' 剩余 '+Math.round(r.remaining)+'%').join('、')+
     (resets.length?'，最早约 '+clock(Math.min(...resets))+' 恢复':'')+'。必须现在进行时，请在本轮成员中手动选择。')
 }
 const editor=picked.find(r=>r.role==='recorder')??[...picked].sort((a,b)=>b.skill.review-a.skill.review||a.cost-b.cost)[0]
 const unread=picked.filter(r=>!r.known).map(r=>r.who)
 const text='按'+kinds[topic.kind]+'类问题选择 '+picked.map(r=>r.who).join('、')+'，综合由 '+editor.who+' 撰写'+
   (new Set(picked.map(r=>r.company)).size<2?'。可用成员来自同一家公司，观点可能相近':'')+
   (unread.length?'。'+unread.join('、')+' 的额度未知':'')
 return {participants:picked.map(r=>r.who),editor:editor.who,text}
}
export const bestEditor=(people,last)=>(people.find(p=>p.role==='recorder')??[...people].sort((a,b)=>
 profileFor(b).skill.review-profileFor(a).skill.review||Number(a.who===last)-Number(b.who===last)||a.who.localeCompare(b.who))[0]).who

// The smallest input budget that fits the material without excerpts, with room for every seat's drafts.
export function fitBudget(input,seats,reads=false){
 const need=Buffer.byteLength(JSON.stringify(input))+seats*6144
 const fits=[32,64,96].find(kib=>need<=kib*1024*0.8)??96
 return reads?Math.max(64,fits):fits
}

const everyone=/大家|所有人|全员|每个人|每位|各位|@all\b|\beveryone\b/i
const followUp=/你|刚才|上面|上一|继续|接着|\b(?:you|your|above|continue)\b/i
const escape=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')
export function mentioned(body,people){
 return people.filter(({who})=>new RegExp('@'+escape(who)+'(?![A-Za-z0-9_-])','i').test(body)||
   who.toLowerCase()!=='local'&&who.length>1&&new RegExp('(?<![A-Za-z0-9_-])'+escape(who)+'(?![A-Za-z0-9_-])','i').test(body)).map(p=>p.who)
}
export function bestFor(kind,people,company){
 const score=p=>profileFor(p).skill[kind]*10+(roleKinds[p.role]===kind?2:0)-(company&&companyOf(p)===company?3:0)
 return [...people].sort((a,b)=>score(b)-score(a))[0]?.who
}
// One board event → who should act on it. Named members always win. No model is asked.
export function route(event,{people,tasks=[],events=[]}){
 const others=people.filter(p=>p.who!==event.who)
 if(!others.length)return {seats:[],named:false}
 const has=who=>others.some(p=>p.who===who)
 const ready=others.filter(p=>p.health!=='cooldown'),pool=ready.length?ready:others
 const task=tasks.find(t=>t.id===event.task)
 if(event.op==='submit'){
   const owner=people.find(p=>p.who===(task?.owner??event.who))
   const reviewers=pool.filter(p=>p.who!==owner?.who)
   const who=bestFor('review',reviewers,owner&&companyOf(owner))
   return {seats:who?[who]:[],named:false,kind:'review'}
 }
 if(event.op==='reject'&&has(task?.owner))return {seats:[task.owner],named:true}
 const names=mentioned(event.body,others)
 if(names.length)return {seats:names,named:true}
 if(everyone.test(event.body))return {seats:others.map(p=>p.who),named:true}
 if(event.op!=='say'){
   const kind=kindOf(event.body||task?.title||'')??'implement'
   return {seats:[bestFor(kind,pool)],named:false,kind}
 }
 const related=tasks.find(t=>new RegExp('#'+t.id+'(?!\\d)').test(event.body))
 if(has(related?.owner))return {seats:[related.owner],named:false,kind:'implement'}
 const last=events.filter(e=>e.seq<event.seq&&e.op==='say'&&pool.some(p=>p.who===e.who)).at(-1)?.who
 if(last&&followUp.test(event.body))return {seats:[last],named:false,kind:'review'}
 const kind=kindOf(event.body)
 if(!kind&&last)return {seats:[last],named:false,kind:'review'}
 return {seats:[bestFor(kind??'review',pool)],named:false,kind:kind??'review'}
}

// Seats for the models this machine can use. One per company, or two from the only company there is.
const defaults={claude:['architect','auto'],codex:['engineer','auto'],gemini:['recorder','medium'],chatgpt:['researcher','auto'],local:['analyst','auto']}
export function formTeam(found,peers=[],former=[]){
 const has=id=>found.some(f=>f.provider===id)
 const runtimeOf=id=>entries.find(s=>s.who===id).runtime
 const wanted=['claude','codex','gemini',...(has('codex')?[]:['chatgpt'])].filter(has)
 if(wanted.length+peers.length<2&&has('local'))wanted.push('local')
 const fresh=wanted.filter(id=>!peers.some(p=>p.runtime===runtimeOf(id)))
 const out=[]
 const add=(provider,role)=>{
   const {model='',effort,port}=found.find(f=>f.provider===provider)
   out.push({member:nextName(provider,[...peers,...former.map(who=>({who})),...out.map(m=>({who:m.member}))]),provider,
     role:role??defaults[provider][0],model,effort:effort??defaults[provider][1],...(port?{port}:{})})
 }
 for(const id of fresh)add(id)
 if(out.length===1&&!peers.length&&out[0].provider!=='local')add(out[0].provider,'auditor')
 return out
}
