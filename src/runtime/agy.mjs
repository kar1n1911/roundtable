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

// Bound each stream independently so a noisy stdout cannot hide stderr, or vice versa.
function streamTail(text,limit){
 const lines=(text??'').slice(-limit-2).replace(/\r?\n$/,'').split(/\r?\n/).slice(-40)
 const bytes=Buffer.from(lines.join('\n'))
 let start=Math.max(0,bytes.length-limit)
 while((bytes[start]&0xc0)===0x80)start++
 return bytes.toString('utf8',start)
}

export function cliTails(stderr,stdout){
 return [streamTail(stderr,4000),streamTail(stdout,3999)].filter(Boolean)
}

export function modelUnavailable(bin,model){
 return Error(model?'模型 '+model+' 不可用，请在成员页更换模型':bin+' 默认模型不可用，请在成员页指定模型')
}

function missingAgyModel(text){
 return /\bis not recognized as a known model\b/i.test(text)||
   /\bmodels\/[^\s"']+ is not found for API version\b/i.test(text)||
   (/\bstatus["']?\s*[:=]\s*["']?NOT_FOUND\b/i.test(text)&&/\bmodels?\b/i.test(text))
}

export function agyResult({out,stderr,err,log,model}){
 if(err?.name==='AbortError')throw err
 if(err?.killed)throw Object.assign(Error('agy 超时或输出过大，请缩小任务范围'),{code:'TIMEOUT'})
 if(err?.code==='ERR_CHILD_PROCESS_STDIO_MAXBUFFER')throw Error('agy 超时或输出过大，请缩小任务范围')
 if(!err&&out.trim())return out
 const diagnostic=(stderr??'')+'\n'+tail(log)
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
 if(/RESOURCE_EXHAUSTED|quota exceeded|too many requests/i.test(diagnostic)){
   throw Object.assign(Error('agy 服务限流或额度不足，请稍后重试'),{code:'QUOTA',provider:'agy',model:null,diagnostic:diagnostic.slice(-4000)})
 }
 // Every start logs "not logged into Antigravity" before the token is loaded, so that phrase only counts on stderr.
 if(/UNAUTHENTICATED/i.test(diagnostic)||/login required|not logged in/i.test(stderr??''))throw Error('agy 登录失效，请检查 agy login')
 if(cliTails(stderr,out).some(missingAgyModel))throw modelUnavailable('agy',model)
 if(err)throw Error('agy 调用失败，请检查本机登录、模型和权限')
 throw Error('agy 未返回最终回复，请检查工具权限或登录状态后点击继续')
}

export const agyTools='这是 agy 非交互会话。读文件用 read_file。不要使用终端，也不要申请需要人工确认的操作。无法读取时明确报告限制，仍须按要求给出完整最终回复。'
export const agySearch='这是 agy 非交互会话。读文件用 read_file，列目录和检索用终端里的 ls、grep、git log 等只读命令，先检索再读相关文件，不要逐个通读。终端在沙箱内运行，不要写入或联网，不要申请在沙箱外运行。无法读取时明确报告限制，仍须按要求给出完整最终回复。'
export const retryTools='上次的终端命令需要人工确认而被拒绝。本次不要使用终端，仅用 read_file 读文件。无法获取材料时请说明缺失内容，不猜测，不返回空白。'
export const retrySandbox='上次申请在沙箱外运行命令而被拒绝。本次只在沙箱内运行只读命令，失败时不要申请脱离沙箱。无法获取材料时请说明缺失内容，不猜测，不返回空白。'
