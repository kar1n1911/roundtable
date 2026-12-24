import {execFile} from 'node:child_process'
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

// Acceptance checks approved with the plan. Their source lives in the spec, never in task.files, so
// the member who implements a task cannot change them. They are written into the exported checkout
// right before they run and are not part of the delivery.
const folder='.roundtable-checks'
const limit=4
export const reserved=path=>path.split('/')[0].toLowerCase()===folder
export function normalizeChecks(raw){
 if(raw===undefined)return []
 const need=(ok,msg)=>{if(!ok)throw Error('验收检查无效：'+msg)}
 need(Array.isArray(raw)&&raw.length<=limit,'checks 应为数组，每项任务最多 '+limit+' 条')
 return raw.map(c=>{
   need(typeof c?.name==='string'&&c.name.trim()&&c.name.length<=200&&!/[\r\n\0]/.test(c.name),'name 需为一句说明，最多 200 字')
   need(c.expect==='new'||c.expect==='keep','expect 需为 new 或 keep · '+c.name)
   need(typeof c.script==='string'&&c.script.trim()&&c.script.length<=4000&&!c.script.includes('\0'),'script 需为 4000 字以内的脚本 · '+c.name)
   return {name:c.name.trim(),expect:c.expect,script:c.script}
 })
}
// Parses each script without running it. Nothing from a draft may execute before approval.
export async function syntaxErrors(tasks,signal){
 const all=tasks.flatMap(t=>(t.checks??[]).map(c=>({task:t.id,...c})))
 if(!all.length)return []
 const dir=mkdtempSync(join(tmpdir(),'roundtable-checks-'))
 try{
   const found=await Promise.all(all.map(({task,name,script},i)=>new Promise((resolve,reject)=>{
     const file=join(dir,i+'.mjs')
     writeFileSync(file,script)
     execFile(process.execPath,['--check',file],{cwd:dir,windowsHide:true,timeout:60000,...(signal?{signal}:{})},(e,_,stderr)=>{
       if(!e)resolve(null)
       else if(signal?.aborted||typeof e.code!=='number')reject(e)
       else resolve({code:'invalid-check',task,detail:`${task} 的检查「${name}」有语法错误：${/^\w*Error: .*$/m.exec(stderr)?.[0]??'无法解析'}`})
     })
   })))
   return found.filter(Boolean)
 }finally{rmSync(dir,{recursive:true,force:true})}
}
// Writes the approved source again on every run, so nothing left in the checkout can replace it.
export function checkGates(checkout,items){
 const dir=join(checkout,folder)
 rmSync(dir,{recursive:true,force:true})
 if(!items.length)return []
 mkdirSync(dir)
 return items.map(({task,index,check})=>{
   const file='check-'+task+'-'+(index+1)+'.mjs'
   writeFileSync(join(dir,file),check.script)
   return {name:'检查 '+task+' '+check.name,cmd:['node',folder+'/'+file],timeout:300000,required:true,check:true}
 })
}
export const checksOf=t=>(t.checks??[]).map((check,index)=>({task:t.id,index,check}))
// A keep check that already failed says nothing about this task, so it cannot reject the work.
export const usable=item=>!(item.check.expect==='keep'&&item.check.before==='fail')
export function baselineNote({task,check}){
 const {name,expect,before}=check
 const why=before==='timeout'?'改动前运行超时，未能确认起点'
   :expect==='new'&&before==='pass'?'改动前已经通过，不能证明改动有效'
   :expect==='keep'&&before==='fail'?'改动前就不通过，已跳过，请人工核对':''
 return why&&'检查 '+task+' '+name+'：'+why
}
export const contract=t=>(t?.checks??[]).map(({name,expect,script})=>({name,expect,script}))
