// 计划执行门禁（node --test）的一部分：并行运行 tests/ 下全部离线 verify-*.mjs 验证脚本，各自使用独立临时 HOME。
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {readdirSync,rmSync} from 'node:fs'
import {mkdtemp} from 'node:fs/promises'
import os from 'node:os'
import {dirname,join,resolve} from 'node:path'
import {describe,test} from 'node:test'
import {fileURLToPath} from 'node:url'

const tests=dirname(fileURLToPath(import.meta.url))
const root=resolve(tests,'..')
const scripts=readdirSync(tests).filter(f=>/^verify-.*\.mjs$/.test(f)).sort()
const concurrency=Math.min(4,os.availableParallelism())
// Each script normally finishes well under a minute; the limit only catches hangs, so a loaded machine or runner is not a failure.
const limit=600000
const tail=text=>String(text||'').slice(-4000)

function run(file,home){
  const env={
    ...process.env,
    HOME:home,
    USERPROFILE:home,
    ROUNDTABLE_USAGE_PROBE:'0',
    CI:'true',
    GIT_CONFIG_NOSYSTEM:'1',
    GIT_CONFIG_GLOBAL:os.devNull
  }
  delete env.NODE_TEST_CONTEXT
  return new Promise(done=>{
    execFile(process.execPath,[join(tests,file)],{
      cwd:root,
      windowsHide:true,
      timeout:limit,
      killSignal:'SIGKILL',
      maxBuffer:16*1024*1024,
      env
    },(error,stdout,stderr)=>done({error,stdout,stderr}))
  })
}

describe('offline verify scripts',{concurrency},()=>{
  for(const file of scripts)test(file,{timeout:limit+10000},async()=>{
    const name=file.replace(/\.mjs$/,'')
    const home=await mkdtemp(join(os.tmpdir(),'roundtable-'+name+'-'))
    try{
      const {error,stdout,stderr}=await run(file,home)
      if(error){
        const why=error.killed||error.code==='ETIMEDOUT'
          ?'超时（超过 '+limit/1000+' 秒被终止）'
          :typeof error.code==='number'
            ?'退出码 '+error.code
            :String(error.signal?'信号 '+error.signal:error.code||error.message)
        assert.fail(file+' 失败（'+why+'）\n--- stdout 末尾 ---\n'+tail(stdout)+'\n--- stderr 末尾 ---\n'+tail(stderr))
      }
    }finally{
      rmSync(home,{recursive:true,force:true,maxRetries:5,retryDelay:50})
    }
  })
})
