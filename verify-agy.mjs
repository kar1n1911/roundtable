import {execute,parseAction} from './src/runtime.mjs'
import {manager} from './src/team.mjs'
import {act} from './src/core.mjs'
import {mkdtempSync,realpathSync,existsSync,readFileSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {delimiter,join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {fakeCli} from './tests/fixtures.mjs'
const dir=realpathSync(mkdtempSync(join(tmpdir(),'rt-agy-test-')))
const original=process.env.PATH
const calls=join(dir,'calls')
const board={access:{root:dir,mode:'workspace'},events:[],tasks:[]}
const peer={room:'demo',role:'analyst',who:'gemini',runtime:'agy',effort:'low'}
const run=(model,mode='read')=>execute({...peer,model},{...board,access:{root:dir,mode}},new AbortController().signal)
const records=()=>readFileSync(calls,'utf8').trim().split('\n')
const db=new Map([['project/demo',{path:dir}]])
const storage={get:k=>structuredClone(db.get(k)),set:(k,v)=>db.set(k,structuredClone(v))}
const team=manager({storage},(room,after=0,input={})=>act({who:'用户',...input,room,after},dir))
try{
 process.env.PATH=dir+delimiter+original
 fakeCli(dir,'agy',`const fs=require('node:fs'),args=process.argv.slice(2)
const get=k=>args[args.indexOf(k)+1]
const log=get('--log-file'),prompt=get('-p'),model=get('--model')
if(!args.includes('--sandbox')||args.includes('--dangerously-skip-permissions')||!prompt.includes('原生文件读取'))process.exit(2)
const settings=JSON.parse(get('--settings'))
const mode=['rw','rwread'].includes(model)?'workspace':model==='full'?'full':'read'
if(settings.allowNonWorkspaceAccess!==(mode==='full')||get('--mode')!==(mode==='read'?'plan':'accept-edits')||settings.toolPermission!==(mode==='read'?'strict':'proceed-in-sandbox'))process.exit(3)
fs.appendFileSync('calls',log+'\\n')
if(model==='long')console.log(JSON.stringify({op:'say',body:'测试🌈'.repeat(6000)+'END'}))
else if(model==='readblocked'&&prompt.includes('禁止调用任何工具'))console.log('{"op":"say","body":"未核验工作区"}')
else if(['readblocked','rwread'].includes(model))fs.writeFileSync(log,'Print mode: soft-denying tool confirmation "ReadFile" at step 2')
else if(model==='blank')console.log('  ')
else if(model==='truncated')console.log('{"op":')
else if(model==='recover'&&prompt.includes('本次严禁使用 Bash'))console.log('{"op":"say","body":"已恢复"}')
else fs.writeFileSync(log,'Print mode: soft-denying tool confirmation "Bash" at step 2')
`)
 const results=await Promise.allSettled([run('recover'),run('blocked'),run('blank'),run('truncated')])
 assert.equal(results[0].value?.body,'已恢复')
 assert.match(results[1].reason.message,/拒绝 Bash/)
 assert.match(results[2].reason.message,/未返回最终回复/)
 assert.match(results[3].reason.message,/回复不完整/)
 assert.equal(records().length,6)
 assert.equal(new Set(records()).size,6)
 assert.ok(records().every(path=>!existsSync(path)))
 assert.throws(()=>parseAction('',board.access),/有效内容/)
 assert.equal(parseAction('{"op":"edit","path":"a.txt","before":"","after":"x"}',board.access).grant,board.access)
 assert.throws(()=>parseAction('{"op":"edit"}',board.access),e=>e.protocol===true)
 assert.throws(()=>parseAction('{"op":"edit","path":"a.txt","before":"x"}',board.access),e=>e.protocol===true)
 assert.throws(()=>parseAction('{"op":"edit"}',{mode:'read'}))
 await team.request({room:'demo',op:'read',action:'start',member:'gemini',model:'blocked'})
 await team.request({room:'demo',op:'say',body:'test'})
 for(let i=0;i<1000&&db.get('members-v3')[0].health!=='failed';i++)await delay(30)
 const p=db.get('members-v3')[0]
 assert.equal(p.health,'failed')
 assert.equal(p.excluded,false)
 assert.match(p.reason,/拒绝 Bash/)
 assert.equal(p.credit,2)
 assert.match(p.state,/拒绝 Bash/)
 await team.tick()
 assert.equal(records().length,8)
 for(const [model,mode] of [['rw','workspace'],['full','full']])await assert.rejects(run(model,mode),/核对文件改动/)
 assert.equal(records().length,10)
 assert.equal((await run('readblocked')).body,'未核验工作区')
 assert.equal(records().length,12)
 await assert.rejects(run('rwread','workspace'),/拒绝文件工具/)
 assert.equal(records().length,13)
 await team.request({room:'demo',op:'read',action:'start',provider:'gemini',member:'longagy',model:'long'})
 const read=()=>act({room:'demo',who:'用户'},dir)
 for(let i=0;i<100&&read().events.length<2;i++)await delay(30)
 assert.equal(read().events.length,2)
 assert.equal(read().events.at(-1).body,'测试🌈'.repeat(6000)+'END')
 const member=db.get('members-v3').find(x=>x.who==='longagy')
 assert.equal(member.health,'ok')
 assert.equal(member.excluded,false)
 assert.equal(member.credit,1)
 console.log('PASS concurrent agy, denial recovery, bounded retry, cleanup, invalid output, permission and credit')
}finally{await team.drain();process.env.PATH=original;rmSync(dir,{recursive:true,force:true})}
