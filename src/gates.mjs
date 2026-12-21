import {execFile} from 'node:child_process'
import {appendFileSync,lstatSync,readFileSync,readdirSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {promisify,stripVTControlCharacters} from 'node:util'
import {findExecutable,isWindows,reservedName,resolveCommand,searchPath,systemEnv,withEnv} from './platform.mjs'

const exec=promisify(execFile)
const allowed=new Set(['node','npm','npx','python','python3','pytest','docker'])
const record=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)
const string=x=>typeof x==='string'&&!x.includes('\0')
const stat=path=>lstatSync(path,{throwIfNoEntry:false})

// Check every component again in the exported checkout before execution.
function script(repo,name){
 const parts=name.replaceAll('\\','/').replace(/^\.\//,'').split('/')
 if(!/[\\/]/.test(name)||parts.some(p=>!p||p==='.'||p==='..'||p.toLowerCase()==='.git'||/[:\0\r\n]/.test(p)||reservedName(p)))throw Error('非法门禁 cmd[0]：'+name)
 let path=resolve(repo)
 for(const [i,p] of parts.entries()){
   path=join(path,p)
   const s=stat(path)
   if(!(i===parts.length-1?s?.isFile():s?.isDirectory()))throw Error('门禁脚本必须是仓库内的普通文件：'+name)
 }
 return path
}
// Gate timeouts only catch hangs. A busy machine can make a healthy suite several times slower.
const hang=1800000

function validate(repo,g){
 const bad=field=>{throw Error('.orca/gates.json 门禁字段无效：'+field)}
 if(!record(g)||Object.keys(g).some(k=>!['name','cmd','timeout','required','env'].includes(k)))bad('gate')
 const {name,cmd,timeout=hang,required=true,env}=g
 if(!string(name)||!name.trim()||/[\r\n]/.test(name))bad('name')
 if(!Array.isArray(cmd)||!cmd.length||!cmd.every(string))bad('cmd')
 if(!allowed.has(cmd[0]))script(repo,cmd[0])
 if(!Number.isInteger(timeout)||timeout<1||timeout>2147483647)bad('timeout')
 if(typeof required!=='boolean')bad('required')
 if(env!==undefined&&(!record(env)||Object.entries(env).some(([k,v])=>!k||/[=\0]/.test(k)||!string(v))))bad('env')
 return {...g,timeout,required}
}

export function detect(repo){
 const gates=new Map()
 const add=(name,...cmd)=>gates.set(name,{name,cmd,timeout:hang,required:true})
 const tests=join(repo,'tests')
 const matches=(dir,re)=>readdirSync(dir,{withFileTypes:true}).some(f=>f.isFile()&&re.test(f.name))
 const hasTests=stat(tests)?.isDirectory()
 if(matches(repo,/^verify-.*\.mjs$/)||(hasTests&&matches(tests,/^.*\.test\.mjs$/)))add('node-test','node','--test')
 const pkg=join(repo,'package.json'),toml=join(repo,'pyproject.toml')
 if(stat(pkg)?.isFile()&&typeof JSON.parse(readFileSync(pkg,'utf8'))?.scripts?.test==='string')add('npm-test','npm','test')
 if(stat(join(repo,'pytest.ini'))?.isFile()||
   (stat(toml)?.isFile()&&/^\s*\[\s*tool\.pytest(?:\.ini_options)?\s*\]/m.test(readFileSync(toml,'utf8')))||
   (hasTests&&matches(tests,/^test_.*\.py$/)))add('pytest','python','-m','pytest')
 const dir=join(repo,'.orca'),config=join(dir,'gates.json')
 if(stat(dir)?.isSymbolicLink())throw Error('拒绝 .orca 符号链接')
 const entry=stat(config)
 if(entry){
   if(!entry.isFile())throw Error('.orca/gates.json 必须是普通文件')
   const overrides=JSON.parse(readFileSync(config,'utf8'))
   if(!Array.isArray(overrides))throw Error('.orca/gates.json 必须是数组')
   for(const item of overrides){
     const gate=validate(repo,item)
     gates.set(gate.name,gate)
   }
 }
 return [...gates.values()]
}

export function gateSummary(output,limit=1000){
 const failed=new Set()
 for(const line of stripVTControlCharacters(output).split('\n')){
   const match=/^\s*(?:✖|not ok \d+ -)\s+(verify-.*?\.mjs)(?=\s|$)/.exec(line)
   if(match)failed.add(match[1])
 }
 return (failed.size?'失败脚本：'+[...failed].join('、')+'\n':'')+output.slice(-limit)
}

function command([name,...args],cwd,path){
 if(name==='node'||name===process.execPath)return resolveCommand(process.execPath,args,path)
 if(allowed.has(name)){
   const file=findExecutable(name,path)
   if(!file)throw Object.assign(Error('找不到 '+name),{code:'ENOENT'})
   return resolveCommand(file,args,path)
 }
 const local=script(cwd,name)
 if(/\.[cm]?js$/i.test(local))return resolveCommand(process.execPath,[local,...args],path)
 if(/\.py$/i.test(local))return command([isWindows?'python':'python3',local,...args],cwd,path)
 return resolveCommand(local,args,path)
}

async function attempt({cmd,timeout,required,env},cwd,path,base,signal){
 signal?.throwIfAborted()
 let status='通过',output='',timedOut=false
 try{
   const [file,args]=command(cmd,cwd,path)
   const r=await exec(file,args,{cwd,env:withEnv(base,env??{}),timeout,killSignal:'SIGKILL',maxBuffer:2000000,signal,windowsHide:true})
   output=r.stdout+'\n'+r.stderr
   if(/(?:^|\n)(?:# |ℹ )?tests 0\b|Ran 0 tests\b/m.test(output))status='失败：没有发现测试'
 }catch(e){
   signal?.throwIfAborted()
   output=(e.stdout||'')+'\n'+(e.stderr||'')
   const missing=e.code==='ENOENT'||e.code===127
   timedOut=!missing&&(e.killed===true||/test timed out after|超时（超过\s*\d+\s*秒被终止）/i.test(stripVTControlCharacters(output)))
   const reason=missing?'找不到可执行文件或依赖（'+e.code+'）':e.killed?'超时':typeof e.code==='number'?'退出码 '+e.code:e.code||e.signal||e.message
   status=(!required&&missing?'跳过':'失败')+'：'+reason
 }
 signal?.throwIfAborted()
 return {status,output,timedOut}
}

export async function run(gates,cwd,log,signal){
 const path=searchPath()
 const base={...systemEnv(),PATH:path,HOME:cwd,...(isWindows?{USERPROFILE:cwd}:{}),CI:'true',LANG:'en_US.UTF-8'}
 const gateNotes=[],results=[]
 let ok=true
 signal?.throwIfAborted()
 writeFileSync(log,'')
 for(const gate of gates){
   const {name,required}=gate
   for(let retry=0;retry<=1;retry++){
     const {status,output,timedOut}=await attempt(gate,cwd,path,base,signal)
     const line=name+'：'+status+(required?'':'（可选，不阻断）')+(retry&&status!=='通过'?'（已重跑一次）':'')
     appendFileSync(log,line+'\n'+output+'\n')
     if(required&&timedOut&&!retry)continue
     if(status!=='通过'){
       if(required)ok=false
       else gateNotes.push(line)
     }else if(retry)gateNotes.push(name+'：首次超时，重跑通过（机器可能繁忙）')
     results.push(line+'\n'+gateSummary(output,Math.max(100,Math.floor(1000/gates.length))))
     break
   }
 }
 signal?.throwIfAborted()
 const summary=results.join('\n')||'未配置门禁'
 if(!gates.length)appendFileSync(log,summary+'\n')
 return {ok,gateNotes,summary}
}
