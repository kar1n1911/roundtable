// Quota error detection and reset-time parsing across agy, Claude, Codex and ChatGPT.
import {execFile} from 'node:child_process'
import {resolveCommand,searchPath,withEnv} from './platform.mjs'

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
 if(/^(?:five|5)[\s-]+hours?$/i.test(name))return 'five-hour'
 if(/^week(?:ly)?$/i.test(name))return 'weekly'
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
 const rank={'five-hour':0,weekly:1,unknown:2}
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
   if(!best||rank[window]<rank[best.window]||(rank[window]===rank[best.window]&&at>best.at)){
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

function nextLocalTime(now,{h,m,s}){
 const d=new Date(now)
 d.setHours(h,m,s,0)
 if(d.getTime()<=now){
   d.setDate(d.getDate()+1)
   d.setHours(h,m,s,0)
 }
 return d.getTime()
}

function matchClock(re,text,now){
 for(const m of text.matchAll(re)){
   const clock=parseClock(m[1],m[2],m[3],m[4])
   if(clock)return nextLocalTime(now,clock)
 }
 return null
}

const CLAUDE_CLOCK_RE=/\bresets?(?:\s+at)?\s+(\d{1,2})(?::(\d{2})(?::(\d{2}))?)?(?:\s*(a\.?m\.?|p\.?m\.?))?(?!\w|:)/gi
const CODEX_CLOCK_RE=/\b(?:try\s+again\s+at|resets?(?:\s+at)?)\s+(\d{1,2})(?::(\d{2})(?::(\d{2}))?)?(?:\s*(a\.?m\.?|p\.?m\.?))?(?!\w|:)/gi

function parseClaude(text,now){
 const pipe=/\|\s*(\d{9,11})(?!\d)/.exec(text)
 if(pipe){
   const sec=Number(pipe[1])
   if(Number.isFinite(sec)&&sec>0)return {at:sec*1000,window:detectWindow(text),source:'message'}
 }
 const at=matchClock(CLAUDE_CLOCK_RE,text,now)
 return at===null?null:{at,window:detectWindow(text),source:'message'}
}

const VERB_DUR='\\d+(?:\\.\\d+)?\\s*(?:days?|hours?|hrs?|minutes?|mins?|seconds?|secs?|[dhms])\\b'
const VERB_IN_RE=new RegExp('\\b(?:try\\s+again|resets?|retry)\\s+in\\s+(?:about\\s+|~\\s*)?('+VERB_DUR+'(?:(?:\\s*(?:,|and)\\s*|\\s+)'+VERB_DUR+')*)','i')
const WORD_DUR='\\d+(?:\\.\\d+)?\\s*(?:days?|hours?|hrs?|minutes?|mins?|seconds?|secs?)\\b'
const BARE_IN_RE=new RegExp('\\bin\\s+(?:about\\s+|~\\s*)?('+WORD_DUR+'(?:(?:\\s*(?:,|and)\\s*|\\s+)'+WORD_DUR+')*)','i')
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

function parseCodex(text,now){
 const verb=VERB_IN_RE.exec(text)
 if(verb){
   const ms=parseDurationMs(verb[1])
   if(ms>0)return {at:Math.round(now+ms),window:detectWindow(text),source:'message'}
 }
 const clockAt=matchClock(CODEX_CLOCK_RE,text,now)
 if(clockAt!==null)return {at:clockAt,window:detectWindow(text),source:'message'}
 const bare=BARE_IN_RE.exec(text)
 if(bare){
   const ms=parseDurationMs(bare[1])
   if(ms>0)return {at:Math.round(now+ms),window:detectWindow(text),source:'message'}
 }
 return null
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
   const parser=provider==='claude'?parseClaude:provider==='codex'?parseCodex:provider==='chatgpt'?parseChatgpt:null
   if(!parser)return makeNone()
   const texts=[e.diagnostic,e.message].filter(s=>typeof s==='string'&&s)
   const combined=texts.join('\n')
   for(const text of texts){
     const res=parser(text,baseNow)
     if(res){
       if(res.window==='unknown')res.window=detectWindow(combined)
       return res
     }
   }
   return makeNone()
 }catch{
   return makeNone()
 }
}
