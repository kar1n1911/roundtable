import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import assert from 'node:assert/strict'
const home=mkdtempSync(join(tmpdir(),'rt-'))
const options={cwd:new URL('.',import.meta.url),env:{...process.env,HOME:home,USERPROFILE:home}}
const call=async(...args)=>JSON.parse((await promisify(execFile)(process.execPath,['cli.mjs',...args],options)).stdout)
try{
 await call('alpha','Cole','task','Check proof')
 const race=await Promise.allSettled(Array.from({length:12},(_,i)=>call('alpha','peer'+i,'claim','1')))
 assert.equal(race.filter(x=>x.status==='fulfilled').length,1)
 for(const x of race)if(x.status==='rejected')assert.match(x.reason.stderr,/身份/)
 const owner=(await call('alpha','reviewer')).tasks[0].owner
 await assert.rejects(call('alpha','reviewer','submit','1','fake'))
 await call('alpha',owner,'submit','1','proof')
 await assert.rejects(call('alpha',owner,'approve','1'))
 await call('alpha','reviewer','reject','1','missing evidence')
 await call('alpha',owner,'submit','1','evidence')
 await call('alpha','reviewer','approve','1')
 assert.equal((await call('alpha','peer')).tasks[0].state,'done')
 assert.equal((await call('beta','peer')).tasks.length,0)
 const p=promisify(execFile)(process.execPath,['mcp.mjs'],options)
 p.child.stdin.end(['initialize','tools/list','tools/call'].map((method,id)=>JSON.stringify({jsonrpc:'2.0',id,method,params:{name:'roundtable',arguments:{room:'alpha',who:'assistant',op:'say',body:'verified'}}})).join('\n')+'\n')
 const replies=(await p).stdout.trim().split('\n').map(l=>JSON.parse(l))
 assert.equal(replies[1].result.tools[0].name,'roundtable')
 assert.equal((await call('alpha','peer')).events.at(-1).body,'verified')
 console.log('PASS: 12 concurrent claims, owner checks, review loop, restart, isolation, MCP to CLI')
}finally{rmSync(home,{recursive:true,force:true})}
