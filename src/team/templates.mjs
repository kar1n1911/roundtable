import {seats,roles,roleNames,modelPattern,localPort} from './profiles.mjs'
import {validateEffort} from '../runtime/effort.mjs'
import {USER} from '../identity.mjs'
const labels=['研究员','分析员','审稿人']
const jobs=['researcher','analyst','reviewer']
function preset(name,prefix,...providers){
 return {version:1,name,members:jobs.map((role,i)=>({
   who:prefix+'-'+labels[i],role,provider:providers[i]||providers[0],model:'',effort:'auto'
 }))}
}
const specialties=['theorist','skeptic','architect','engineer','auditor','experimenter','recorder']
function seven(name,prefix,providers,models={}){
 return {version:1,name:'7 人 · '+name,members:specialties.map((role,i)=>{
   const provider=providers[i]||providers[0]
   const label=provider==='local'?'本地助手':roleNames[role]
   return {who:prefix+'-'+label,role,provider,model:models[role]||'',effort:'auto',...(provider==='local'?{port:11434}:{})}
 })}
}
const cloud=['chatgpt','chatgpt','claude','claude','claude','gemini']
const variants={architect:'opus',engineer:'sonnet',auditor:'opus'}
export const presets=[
 preset('ChatGPT 单入口','ChatGPT','chatgpt'),
 preset('Codex 单入口','Codex','codex'),
 preset('Claude 单入口','Claude','claude'),
 preset('Gemini 单入口','Gemini','gemini'),
 preset('OpenAI · ChatGPT + Codex','OpenAI','chatgpt','codex','chatgpt'),
 preset('混合 · ChatGPT + Gemini + Claude','混合','chatgpt','gemini','claude'),
 seven('联合研发 + 本地助手','联合',[...cloud,'local'],{...variants,recorder:'qwen3:14b'}),
 seven('联合研发 · 纯云端','云端',[...cloud,'gemini'],variants),
 seven('OpenAI · ChatGPT + Codex','OA',['chatgpt','chatgpt','codex','codex','codex','chatgpt','chatgpt']),
 seven('ChatGPT 单入口','GPT7',['chatgpt']),
 seven('Codex 单入口','Codex7',['codex']),
 seven('Claude 单入口','Claude7',['claude']),
 seven('Gemini 单入口','Gemini7',['gemini'])
]
const check=(v,msg)=>{if(!v)throw Error(msg)}
export function validName(name){
 return typeof name==='string'&&/^[\p{L}\p{N}_-]{1,48}$/u.test(name)&&!(name in Object.prototype)&&!['全员',USER].includes(name)
}
const manual=['xhigh','max','ultra','persistent']
function fields(x,keys){
 check(x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).every(k=>keys.includes(k)),'请只保留团队配置字段，禁止导入密钥、会话或其他数据')
}
/** @typedef {{who:string,provider:string,model:string,role:string,effort:string,port?:number|string}} TemplateSeat */
/** @returns {{name:string,version:number,members:TemplateSeat[]}} */
export function parseTeam(text){
 check(typeof text==='string'&&text.length<=60000,'团队配置不能超过 60000 字符')
 let raw
 try{raw=JSON.parse(text.trim())}catch{throw Error('团队 JSON 格式错误')}
 fields(raw,['version','name','members'])
 check(raw.version===1&&Array.isArray(raw.members)&&raw.members.length,'需要 version 1 和非空 members 数组')
 check(typeof raw.name==='string'&&raw.name.trim()&&raw.name.length<=60&&!/[\x00-\x1f]/.test(raw.name),'请填写 1–60 字的团队名')
 const seen=new Set()
 const members=raw.members.map((m,i)=>{
   fields(m,['who','provider','role','model','effort','port'])
   const {who,provider,model='',role,effort='auto'}=m
   check(validName(who),'第 '+(i+1)+' 位成员名称无效')
   check(!seen.has(who.toLowerCase()),'团队内成员重名 · '+who)
   seen.add(who.toLowerCase())
   const def=seats.find(s=>s.who===provider)
   check(def&&typeof role==='string'&&Object.hasOwn(roles,role),'入口或角色无效 · '+who)
   check(typeof model==='string'&&(!model||modelPattern.test(model)),'模型 ID 无效 · '+who)
   check(typeof effort==='string','思考等级无效 · '+who)
   const level=manual.includes(effort)?'auto':effort
   if(provider!=='chatgpt'&&provider!=='codex')validateEffort(def.runtime,model,level)
   else check(['','auto','none','minimal','low','medium','high'].includes(level),'思考等级无效 · '+who)
   check(provider==='local'?!!model:m.port===undefined,'本机模型需指定 ID，只有本机入口可设置端口 · '+who)
   return {who,provider,role,model,effort:level,...(provider==='local'?{port:localPort(m.port)}:{})}
 })
 return {version:1,name:raw.name.trim(),members}
}
export function exportTeam(peers,name){
 check(!peers.some(p=>p.runtime==='orca-chat'),'团队含 Orca 原生会话。请先复制为独立 agy 成员，或单独配置该会话')
 const members=peers.map(p=>({who:p.who,provider:p.provider||seats.find(s=>s.runtime===p.runtime)?.who,model:p.model,role:p.role,effort:p.effort||'',...(p.port?{port:p.port}:{})}))
 return parseTeam(JSON.stringify({version:1,name,members}))
}
/** @param {{members:TemplateSeat[]}} team */
export function preview(team,peers,former=[]){
 return team.members.map(m=>{
   const existing=peers.find(p=>p.who.toLowerCase()===m.who.toLowerCase())
   if(!existing)return {...m,status:former.includes(m.who)?'恢复历史身份':'新增'}
   const same=existing.who===m.who&&existing.runtime===seats.find(s=>s.who===m.provider)?.runtime&&existing.role===m.role&&
     (existing.model===m.model||(!m.model&&m.provider==='chatgpt'&&existing.autoModel))&&
     (existing.effort||'')===m.effort&&existing.port===m.port
   return {...m,status:!same?'重名冲突':existing.paused?'已暂停':'正在使用'}
 })
}
