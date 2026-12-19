// Runs the offline verify scripts under node --test, each with its own throwaway HOME.
import {execFile} from 'node:child_process'
import {mkdtemp} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {dirname,join,resolve} from 'node:path'
import {test} from 'node:test'
import {fileURLToPath} from 'node:url'
import {removeTree} from './fixtures.mjs'

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..')
const scripts=['verify-mcp','verify-platform','verify-effort','verify-templates','verify-long']
const tail=text=>String(text||'').slice(-2000)

function run(file,home){
  return new Promise(done=>{
    execFile(process.execPath,[join(root,file)],{
      cwd:root,
      windowsHide:true,
      timeout:25000,
      killSignal:'SIGKILL',
      maxBuffer:8*1024*1024,
      env:{...process.env,HOME:home,USERPROFILE:home,CI:'true'}
    },(error,stdout,stderr)=>done({error,stdout,stderr}))
  })
}

for(const name of scripts)test(name,{concurrency:false,timeout:40000},async()=>{
  const home=await mkdtemp(join(tmpdir(),'roundtable-'+name+'-'))
  try{
    const {error,stdout,stderr}=await run(name+'.mjs',home)
    if(error){
      const why=error.killed?'超过 25 秒被终止':'退出码 '+error.code
      throw new Error(name+' 失败（'+why+'）\n--- stdout 末尾 ---\n'+tail(stdout)+'\n--- stderr 末尾 ---\n'+tail(stderr))
    }
  }finally{await removeTree(home)}
})
