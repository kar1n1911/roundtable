// Quota error detection and reset-time parsing across agy, Claude, Codex and ChatGPT.
import {execFile} from 'node:child_process'
import {resolveCommand,searchPath,withEnv} from '../platform.mjs'

const makeNone=()=>({at:null,window:'unknown',source:''})

export function isQuotaError(e){
 try{return e?.code==='QUOTA'}catch{return false}
}

function defaultUsage(){
 const path=searchPath()
 const [file,args]=resolveCommand('agy',['usage'],path)
 return new Promise((resolve,reject)=>execFile(
   file,
   args,
   {timeout:20000,windowsHide:true,maxBuffer:1024*1024,env:withEnv(process.env,{PATH:path})},
   (err,stdout)=>err?reject(err):resolve(stdout)
 ))
}

function agyWindow(name){
 if(/\b(?:five|5)[\s-]+hours?\b/i.test(name))return 'five-hour'
 if(/\bweek(?:ly)?\b/i.test(name))return 'weekly'
 return 'unknown'
}

function parseIso(s){
 if(!/^\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}/.test(s))return null
 const at=Date.parse(s)
 return Number.isFinite(at)?at:null
}

function parseAgyUsage(text,model){
 if(typeof text!=='string'||!text)return makeNone()
 const want=/^gemini/i.test(String(model??'').trim())?'gemini models':'claude and gpt models'
 const rank={weekly:0,'five-hour':1,unknown:2}
 let best=null
 for(const rawLine of text.split(/\r?\n/)){
   const line=rawLine.replace(/\x1b\[[0-9;]*m/g,'')
   if(!line.trim())continue
   const parts=line.split('\t').map(s=>s.trim())
   if(parts.length<4)continue
   const [group,winRaw,rem,iso]=parts
   if(group.toLowerCase()!==want)continue
   if(!/^0(?:\.0+)?\s*%?$/.test(rem))continue
   const at=parseIso(iso)
   if(at===null)continue
   const window=agyWindow(winRaw)
   if(!best||at>best.at||(at===best.at&&rank[window]<rank[best.window])){
     best={at,window,source:'agy usage'}
   }
 }
 return best??makeNone()
}

function detectWindow(text){
 if(/\b(?:5|five)-hours?\b|\b(?:5|five)\s+hours?\s+(?:limit|quota|window|usage)\b/i.test(text))return 'five-hour'
 if(/\bweekly\b|\b7-days?\b|\b7\s+days?\s+(?:limit|quota|window|usage)\b/i.test(text))return 'weekly'
 return 'unknown'
}

function parseClock(hStr,mStr,sStr,ampmRaw){
 const ampm=ampmRaw?ampmRaw.replace(/\./g,'').toLowerCase():''
 if(mStr===undefined&&!ampm)return null
 let h=Number(hStr)
 const m=mStr===undefined?0:Number(mStr)
 const s=sStr===undefined?0:Number(sStr)
 if(!Number.isInteger(h)||!Number.isInteger(m)||!Number.isInteger(s)||m<0||m>59||s<0||s>59)return null
 if(ampm){
   if(h<1||h>12)return null
   h=h%12+(ampm==='pm'?12:0)
 }else if(h<0||h>23)return null
 return {h,m,s}
}

const DAY=86400000
const months='jan feb mar apr may jun jul aug sep oct nov dec'.split(' ')
const datePattern='(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?\\s+\\d{1,2}\\b(?:,?\\s+\\d{4}\\b)?'
const beforeDate=new RegExp('^(?:on\\s+)?('+datePattern+')(?:,\\s*|\\s+)(?:at\\s+)?','i')
const afterDate=new RegExp('^\\s+on\\s+('+datePattern+')','i')
const clockPattern=/^(\d{1,2})(?::(\d{2})(?::(\d{2}))?)?(?:\s*([ap]\.?m\.?))?(?!\w|:)/i
const zonePattern='(?:(?:UTC|GMT)(?:[+-]\\d{1,2}(?::?\\d{2})?)?|[a-z_]+(?:/[a-z0-9_+-]+)+|[a-z_][a-z0-9_+-]*)'
// A CLI can wrap the retry phrase. Only the zone must stay on the same line.
const zoneSuffix=new RegExp('^[ \\t]*(?:\\(('+zonePattern+')\\)|('+zonePattern+')(?![\\w/+-]))','i')

function matchZone(rest){
 const match=zoneSuffix.exec(rest)
 if(!match)return null
 const name=match[1]??match[2]
 const wall=wallClock(name)
 // Keep explicit zones strict. Ignore ordinary words such as 'on' before a date.
 if(!wall&&!name.includes('/')&&!/^(?:UTC|GMT)[+-]\d{1,2}(?::?\d{2})?$/i.test(name))return null
 return {length:match[0].length,wall}
}

// Encode wall-clock fields on a UTC calendar for host-independent date arithmetic.
function wallClock(zone){
 const fixed=/^(?:UTC|GMT)(?:([+-])(\d{1,2})(?::?(\d{2}))?)?$/i.exec(zone)
 if(fixed){
   const hours=Number(fixed[2]??0),minutes=Number(fixed[3]??0)
   if(hours>23||minutes>59)return null
   const offset=(fixed[1]==='-'?-1:1)*(hours*60+minutes)*60000
   return at=>at+offset
 }
 let fmt
 try{
   fmt=new Intl.DateTimeFormat('en-US',{timeZone:zone,year:'numeric',month:'numeric',day:'numeric',
     hour:'numeric',minute:'numeric',second:'numeric',hourCycle:'h23'})
 }catch{return null}
 return at=>{
   const fields={}
   for(const {type,value} of fmt.formatToParts(at))fields[type]=Number(value)
   return Date.UTC(fields.year,fields.month-1,fields.day,fields.hour,fields.minute,fields.second)
 }
}

function resetInstant(now,{h,m,s},date,wall=wallClock()){
 if(!wall)return null
 const today=new Date(wall(now))
 const year=today.getUTCFullYear()
 const month=date?months.indexOf(date.slice(0,3).toLowerCase()):today.getUTCMonth()
 const [day,explicitYear]=date?date.match(/\d+/g).map(Number):[today.getUTCDate()]
 // Check yesterday for grace across midnight. A month/day can need eight
 // more years to reach Feb 29 across a non-leap century.
 const last=explicitYear!==undefined?0:date?8:2
 for(let i=date?0:-1;i<=last;i++){
   const target=Date.UTC(explicitYear??(year+(date?i:0)),month,day+(date?0:i),h,m,s)
   if(date&&new Date(target).getUTCMonth()!==month)continue
   // Sample offsets on both sides of a transition and verify the round trip.
   // Folds give two instants. Gaps give none, so advance the calendar.
   const offsets=new Set([target-DAY,target,target+DAY].map(at=>wall(at)-at))
   const valid=Array.from(offsets,offset=>target-offset).filter(at=>wall(at)===target).sort((a,b)=>a-b)
   const next=valid.find(at=>at>=now)
   if(next!==undefined&&(date||valid.length>1||next>now))return next
   if(!date&&valid.length&&now-valid.at(-1)<=600000)return now+60000
 }
 return null
}

function matchClock(text,now){
 for(const verb of text.matchAll(/\b(?:try\s+again\s+at|resets?(?:\s+at|:)?)\s+/gi)){
   let rest=text.slice(verb.index+verb[0].length)
   const before=beforeDate.exec(rest)
   if(before)rest=rest.slice(before[0].length)
   const time=clockPattern.exec(rest)
   if(!time)continue
   const clock=parseClock(...time.slice(1))
   if(!clock)continue
   rest=rest.slice(time[0].length)
   let zone=matchZone(rest)
   if(zone)rest=rest.slice(zone.length)
   const after=!before&&afterDate.exec(rest)
   if(after&&!zone&&!/[\r\n]/.test(after[0]))zone=matchZone(rest.slice(after[0].length))
   const at=resetInstant(now,clock,before?.[1]||after?.[1],zone?.wall)
   if(at!==null)return at
 }
 return null
}

function parseClaude(text,now){
 const pipe=/\|\s*(\d{9,11})(?!\d)/.exec(text)
 if(pipe){
   const sec=Number(pipe[1])
   if(Number.isFinite(sec)&&sec>0)return {at:sec*1000,window:detectWindow(text),source:'message'}
 }
 return parseRetryMessage(text,now)
}

const VERB_DUR='\\d+(?:\\.\\d+)?\\s*(?:days?|hours?|hrs?|minutes?|mins?|seconds?|secs?|[dhms])\\b'
const VERB_IN_RE=new RegExp('\\b(?:try\\s+again|resets?|retry|quota[ \\t]+(?:exhausted|exceeded),?[ \\t]+available)\\s+in\\s+(?:about\\s+|~\\s*)?('+VERB_DUR+'(?:(?:\\s*(?:,|and)\\s*|\\s+)'+VERB_DUR+')*)','i')
const UNIT_RE=/(\d+(?:\.\d+)?)\s*(days?|hours?|hrs?|minutes?|mins?|seconds?|secs?|[dhms])\b/gi

function parseDurationMs(chunk){
 let ms=0,count=0
 for(const m of chunk.matchAll(UNIT_RE)){
   const n=Number(m[1]),u=m[2][0].toLowerCase()
   if(!Number.isFinite(n))return 0
   ms+=n*(u==='d'?86400000:u==='h'?3600000:u==='m'?60000:1000)
   count++
 }
 return count>0&&ms>0?ms:0
}

function parseRetryMessage(text,now){
 const verb=VERB_IN_RE.exec(text)
 if(verb){
   const ms=parseDurationMs(verb[1])
   if(ms>0)return {at:Math.round(now+ms),window:detectWindow(text),source:'message'}
 }
 const at=matchClock(text,now)
 return at===null?null:{at,window:detectWindow(text),source:'message'}
}

function findField(obj,key){
 if(!obj||typeof obj!=='object')return undefined
 if(Object.hasOwn(obj,key))return obj[key]
 for(const v of Object.values(obj)){
   const found=findField(v,key)
   if(found!==undefined)return found
 }
 return undefined
}

function extractResetsInSeconds(text){
 try{
   const parsed=JSON.parse(text.trim())
   if(parsed&&typeof parsed==='object'){
     const raw=findField(parsed,'resets_in_seconds')
     if(raw===undefined)return null
     const sec=typeof raw==='number'?raw:typeof raw==='string'&&/^\d+(?:\.\d+)?$/.test(raw.trim())?Number(raw):NaN
     return Number.isFinite(sec)&&sec>0?sec:null
   }
 }catch{/* Fall back to embedded JSON property matching. */}
 for(const m of text.matchAll(/"resets_in_seconds"\s*:\s*(?:"(\d+(?:\.\d+)?)"|(-?\d+(?:\.\d+)?))(?=\s*[,}\]\r\n]|$)/g)){
   const sec=Number(m[1]??m[2])
   if(Number.isFinite(sec)&&sec>0)return sec
 }
 return null
}

function parseChatgpt(text,now){
 for(const m of text.matchAll(/\bretry-after\s*:\s*(-?\d+(?:\.\d+)?)(?!\w|\.)/gi)){
   const sec=Number(m[1])
   if(Number.isFinite(sec)&&sec>0)return {at:Math.round(now+sec*1000),window:detectWindow(text),source:'retry-after'}
 }
 const header=/\bretry-after[ \t]*:[ \t]*([a-z]{3}, \d{2} [a-z]{3} \d{4} \d{2}:\d{2}:\d{2} GMT)\b/i.exec(text)
 if(header){
   const at=Date.parse(header[1])
   if(Number.isFinite(at))return {at,window:detectWindow(text),source:'retry-after'}
 }
 const sec=extractResetsInSeconds(text)
 return sec===null?null:{at:Math.round(now+sec*1000),window:detectWindow(text),source:'message'}
}

export async function quotaResetAt(e,opts={}){
 try{
   if(!e||typeof e!=='object')return makeNone()
   const {now=Date.now(),usage}=opts??{}
   const baseNow=now instanceof Date?now.getTime():Number(now)
   if(!Number.isFinite(baseNow))return makeNone()
   const provider=typeof e.provider==='string'?e.provider.trim().toLowerCase():''
   if(provider==='agy'){
     const raw=typeof usage==='string'?usage:await (usage??defaultUsage)()
     const text=Buffer.isBuffer(raw)?raw.toString('utf8'):raw
     return parseAgyUsage(text,e.model)
   }
   const parser=provider==='claude'?parseClaude:provider==='codex'?parseRetryMessage:provider==='chatgpt'?parseChatgpt:null
   if(!parser)return makeNone()
   const text=typeof e.diagnostic==='string'&&e.diagnostic?e.diagnostic:e.message
   return typeof text==='string'?parser(text,baseNow)??makeNone():makeNone()
 }catch{
   return makeNone()
 }
}
