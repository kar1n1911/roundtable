import {openSync,readSync,closeSync,fstatSync} from 'node:fs'

// Each invocation has a private log. Never inspect another seat's latest log.
function tail(path){
 let fd
 try{
   fd=openSync(path,'r')
   const size=fstatSync(fd).size
   const buf=Buffer.alloc(Math.min(size,65536))
   const count=readSync(fd,buf,0,buf.length,size-buf.length)
   return buf.toString('utf8',0,count)
 }catch{return ''}
 finally{if(fd!==undefined)closeSync(fd)}
}

export function agyResult({out,stderr,err,log}){
 if(err?.name==='AbortError')throw err
 if(err?.killed||err?.code==='ERR_CHILD_PROCESS_STDIO_MAXBUFFER')throw Error('agy 超时或输出过大，请缩小任务范围')
 if(!err&&out.trim())return out
 const diagnostic=stderr+'\n'+tail(log)
 if(!out.trim()&&/Print mode: soft-denying tool confirmation ["'](ReadFile|ListDirectory|Grep|Glob)["']/i.test(diagnostic)){
   const error=Error('agy 非交互模式拒绝文件工具确认')
   error.code='AGY_READ_DENIED'
   throw error
 }
 if(/Print mode: soft-denying tool confirmation ["']Bash["']/i.test(diagnostic)){
   const error=Error('agy 非交互模式拒绝 Bash 确认。请改用内置文件工具，或交给能读取该文件的成员。')
   if(!out.trim())error.code='AGY_BASH_DENIED'
   throw error
 }
 if(/soft-denying tool confirmation/i.test(diagnostic))throw Error('agy 非交互模式无法确认工具权限，请检查 agy 权限设置')
 const quotaDiag=/RESOURCE_EXHAUSTED|quota exceeded|too many requests/i.test(diagnostic)?diagnostic:err&&out?diagnostic+'\n'+out:''
 if(quotaDiag&&/RESOURCE_EXHAUSTED|quota exceeded|too many requests/i.test(quotaDiag)){
   throw Object.assign(Error('agy 服务限流或额度不足，请稍后重试'),{code:'QUOTA',provider:'agy',model:null,diagnostic:quotaDiag.slice(-4000)})
 }
 if(/UNAUTHENTICATED|login required|not logged in/i.test(diagnostic))throw Error('agy 登录失效，请检查 agy login')
 if(err)throw Error('agy 调用失败，请检查本机登录、模型和权限')
 throw Error('agy 未返回最终回复，请检查工具权限或登录状态后点击继续')
}

export const agyTools='这是 agy 非交互会话。优先使用原生文件读取、目录列表、文件检索工具，无需启动终端。不要申请需要人工确认的命令。无法读取时明确报告限制，仍须按要求给出完整最终回复。'
export const retryTools='上次 Bash 需要人工确认而被拒绝。本次严禁使用 Bash、Shell 或终端命令。仅使用内置文件工具。无法获取材料时请说明缺失内容，不猜测，不返回空白。'
