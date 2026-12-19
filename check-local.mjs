import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {findExecutable,orcaCommand,resolveCommand} from './src/platform.mjs'
const cwd=fileURLToPath(new URL('.',import.meta.url))
const tool=(name,args)=>()=>resolveCommand(name,args)
const checks=[
 ['Node',()=>[process.execPath,['-e',"require('node:sqlite')"]]],
 ['Claude',tool('claude',['--version'])],
 ['Antigravity',tool('agy',['--help'])],
 ['Orca 运行时',()=>orcaCommand(['status','--json'])],
 ['OpenAI 授权域名',()=>[findExecutable('curl')||'curl',['--max-time','8','-fsS','https://auth.openai.com/.well-known/openid-configuration']]],
 ['本机回环',()=>[process.execPath,['verify-oauth.mjs','--loopback']]]
]
for(const [label,resolve] of checks){
 let r
 try{const [file,args,env]=resolve();r=spawnSync(file,args,{cwd,env,timeout:14000,encoding:'utf8',windowsHide:true})}
 catch(error){r={error}}
 const ok=r.status===0
 if(!ok)process.exitCode=1
 console.log(label,ok?'通过':('未通过 '+(r.error?.code||r.error?.message||((r.stdout+r.stderr).match(/EPERM|ENOTFOUND|runtime_access_denied|Could not resolve host/)||['请检查本机环境'])[0])))
}
