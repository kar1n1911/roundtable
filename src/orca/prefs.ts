// Language, font and text size of the 1.x interface. The studio writes them to the plugin's own
// storage, and the sidebar reads the language from there.
// The Chinese text is the key. A text without an English entry is shown in Chinese.
import {EN} from './prefs-en'
import {SERVICE} from './service-en'

export type Locale='zh'|'en'
export type Font='sans'|'serif'|'rounded'|'mono'
export type FontScale='compact'|'default'|'large'
export const LOCALE_KEY='rt-ui-locale'
export const FONT_KEY='rt-ui-font'
export const SCALE_KEY='rt-ui-font-scale'

const stacks:Record<Font,string>={
 sans:'"Geist","Plus Jakarta Sans","SF Pro Text",-apple-system,BlinkMacSystemFont,"PingFang SC","Hiragino Sans GB","Microsoft YaHei UI",sans-serif',
 serif:'"Newsreader","Instrument Serif","New York","Songti SC","STSong",Georgia,serif',
 rounded:'ui-rounded,"SF Pro Rounded","Plus Jakarta Sans","PingFang SC","Microsoft YaHei UI",sans-serif',
 mono:'"Geist Mono","JetBrains Mono","SF Mono",Menlo,Consolas,"PingFang SC",ui-monospace,monospace'
}
const sizes:Record<FontScale,string>={compact:'13px',default:'14px',large:'15.5px'}

export const prefs={locale:'zh' as Locale,font:'sans' as Font,scale:'default' as FontScale}

// Unset, and values from other versions such as "system", keep the defaults.
export function setLocale(value:unknown){prefs.locale=value==='en'?'en':'zh'}
export async function loadPrefs(storage:{get:(key:string)=>Promise<unknown>}){
 const [locale,font,scale]=await Promise.all([LOCALE_KEY,FONT_KEY,SCALE_KEY].map(key=>storage.get(key).catch(()=>null)))
 setLocale(locale)
 prefs.font=typeof font==='string'&&Object.hasOwn(stacks,font)?font as Font:'sans'
 prefs.scale=typeof scale==='string'&&Object.hasOwn(sizes,scale)?scale as FontScale:'default'
}
export function applyPrefs(){
 document.documentElement.lang=prefs.locale==='zh'?'zh-CN':'en'
 document.body.style.setProperty('--font',stacks[prefs.font])
 document.body.style.setProperty('--text',sizes[prefs.scale])
}

// {0}, {1} … are replaced by the values in order.
const fill=(text:string,values:unknown[])=>text.replace(/\{(\d)\}/g,(all,i)=>Number(i)<values.length?String(values[Number(i)]??''):all)
export function tr(text:string,...values:unknown[]){
 return fill(prefs.locale==='en'&&Object.hasOwn(EN,text)?EN[text]:text,values)
}
export const dayText=(d:Date)=>prefs.locale==='zh'?(d.getMonth()+1)+'月'+d.getDate()+'日':d.getDate()+' '+d.toLocaleString('en',{month:'short'})
// Label tables translate when they are read, so module constants follow the language.
export function words<T extends Record<string,string>>(labels:T):T{
 const table={} as T
 for(const key of Object.keys(labels))Object.defineProperty(table,key,{enumerable:true,get:()=>tr(labels[key])})
 return table
}
// Errors, states and notices from the service arrive as finished Chinese text.
let patterns:{test:RegExp,english:string}[]|undefined
export function say(text:string){
 if(prefs.locale==='zh'||!text)return text
 if(Object.hasOwn(SERVICE,text))return SERVICE[text]
 if(Object.hasOwn(EN,text))return EN[text]
 patterns??=Object.keys(SERVICE).filter(k=>/\{\d\}/.test(k)).sort((a,b)=>b.length-a.length)
   .map(k=>({test:new RegExp('^'+k.replace(/[.*+?^$()|[\]\\]/g,'\\$&').replace(/\{\d\}/g,'([^]*?)')+'$'),english:SERVICE[k]}))
 for(const {test,english} of patterns){
   const match=test.exec(text)
   // The parts can be service texts too, such as the reason of a failure.
   if(match)return fill(english,match.slice(1).map(part=>part.split('、').map(say).join(', ')))
 }
 return text
}
