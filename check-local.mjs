import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
const cwd=fileURLToPath(new URL('.',import.meta.url))
const checks=[
 ['Node',process.execPath,['-e',"require('node:sqlite')"]],
 ['Claude','claude',['--version']],
 ['Antigravity','agy',['--help']],
 ['Orca 运行时','orca',['status','--json']],
 ['OpenAI 授权域名','curl',['--max-time','8','-fsS','https://auth.openai.com/.well-known/openid-configuration']],
 ['本机回环',process.execPath,['verify-oauth.mjs','--loopback']]
]
for(const [label,file,args] of checks){
 const r=spawnSync(file,args,{cwd,timeout:14000,encoding:'utf8'})
 const ok=r.status===0
 if(!ok)process.exitCode=1
 console.log(label,ok?'通过':('未通过 '+(r.error?.code||((r.stdout+r.stderr).match(/EPERM|ENOTFOUND|runtime_access_denied|Could not resolve host/)||['请检查本机环境'])[0])))
}
