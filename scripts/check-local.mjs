import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {fileURLToPath} from 'node:url'
import {findExecutable,orcaCommand,resolveCommand} from '../src/platform.mjs'
const run=promisify(execFile)
const cwd=fileURLToPath(new URL('../',import.meta.url))
const tool=(name,args)=>()=>resolveCommand(name,args)
const checks=[
 ['Node',()=>[process.execPath,['-e',"require('node:sqlite')"]]],
 ['Claude',tool('claude',['--version'])],
 ['Antigravity',tool('agy',['--help'])],
 ['Orca 运行时',()=>orcaCommand(['status','--json'])],
 ['OpenAI 授权域名',()=>[findExecutable('curl')||'curl',['--max-time','8','-fsS','https://auth.openai.com/.well-known/openid-configuration']]],
 ['本机回环',()=>[process.execPath,['--test-name-pattern=^callback, state, PKCE','tests/verify-runtime.mjs','--loopback']]]
]
for(const [label,resolve] of checks){
 try{
   const [file,args,env]=resolve()
   await run(file,args,{cwd,env,timeout:14000,windowsHide:true})
   console.log(label,'通过')
 }catch(error){
   process.exitCode=1
   const detail=((error.stdout||'')+(error.stderr||'')).match(/EPERM|ENOTFOUND|runtime_access_denied|Could not resolve host/)
   console.log(label,'未通过 '+(typeof error.code==='string'?error.code:detail?.[0]||'请检查本机环境'))
 }
}
