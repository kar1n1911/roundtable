import {manager} from './src/team.mjs'
import {act} from './src/core.mjs'
import {catalog,localAPI,localReply} from './src/catalog.mjs'
import {autoLevels,forStage,levelsFor,validateEffort} from './src/effort.mjs'
import {command,researchCall,selectModel} from './src/runtime.mjs'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createServer} from 'node:http'
import assert from 'node:assert/strict'
import {setImmediate as flush} from 'node:timers/promises'
const dir=mkdtempSync(join(tmpdir(),'rt-multi-'))
const db=new Map(),storage={get:k=>structuredClone(db.get(k)),set:(k,v)=>db.set(k,structuredClone(v))}
const room='demo',read=(room,after=0,input={})=>act({who:'用户',...input,room,after},dir)
const pending=[]
const make=()=>manager({storage},read,p=>new Promise(resolve=>pending.push({p,resolve})),async p=>p.model)
let team=make()
const change=(member,action,opts={})=>team.request({room,op:'read',member,action,...opts})
const add=(member,provider,model,opts={})=>change(member,'start',{provider,model,...opts})
const server=createServer(async(req,res)=>{
 let raw=''
 for await(const part of req)raw+=part
 const body=raw?JSON.parse(raw):null
 res.setHeader('content-type','application/json')
 res.end(JSON.stringify(req.url==='/v1/models'?{data:[{id:'my/model:1'}]}:{choices:[{message:{content:[body.model,body.messages[0].content,body.messages[1].content,...(body.reasoning_effort?[body.reasoning_effort]:[])].join('/')}}]}))
})
try{
 await new Promise((ok,no)=>server.once('error',no).listen(0,'127.0.0.1',ok))
 const port=server.address().port
 assert.deepEqual((await catalog({provider:'local',port})).ids,['my/model:1'])
 const local={runtime:'local',model:'my/model:1',port}
 assert.equal(await researchCall(local,'system','text',new AbortController().signal),'my/model:1/system/text')
 assert.equal(await researchCall({...local,effort:'medium'},'system','text',new AbortController().signal),'my/model:1/system/text/medium')
 assert.ok(command({runtime:'codex',effort:'high'},'','')[1].includes('model_reasoning_effort="high"'))
 assert.ok(!command({runtime:'codex'},'','')[1].includes('-c'))
 assert.ok(command({runtime:'agy',effort:'none'},'','')[1].join(' ').includes('--effort none'))
 await assert.rejects(selectModel({runtime:'orca-chat',effort:'high'}),/不支持/)
 await assert.rejects(selectModel({runtime:'claude',effort:'ultra'}),/不支持/)
 await assert.rejects(localReply({...local,port:'80/path'},'',''),/端口/)
 assert.deepEqual((await catalog({provider:'codex'},{cache:{models:[{slug:'one',visibility:'list'},{slug:'two',visibility:'hidden'}]}})).ids,['one'])
 assert.deepEqual((await catalog({provider:'gemini'},{agy:'- gemini-3-pro (default)'})).ids,['gemini-3-pro'])
 const claude=await catalog({provider:'claude'})
 assert.deepEqual(claude.ids,['fable','opus','sonnet','haiku'])
 assert.match(claude.source,/最新版本.*完整模型 ID/)
 const agySample=[
   '\x1b[2mFetching available models...\x1b[0m',
   '* gemini-4-neon-high\tGemini Neon (High)',
   '  gemini-4-carbon-high',
   '  gemini-4-carbon-low',
   '  gemini-4-carbon-medium',
   '  gemini-helium-high\tGemini Helium (High)',
   '• gemini-pro-orchestrator\tGemini Pro Orchestrator',
   '  gemini-pro-orchestrator-neon\tOrchestrator (Neon)',
   '\x1b[32mclaude-opus-5-5-high\x1b[0m\tClaude Opus 5.5 (High)',
   '  claude-opus-5-5-low',
   '  gpt-test-max','  gpt-test-xhigh','  gpt-test','  gpt-test-xhigh'
 ].join('\n')
 const {ids,efforts}=await catalog({provider:'gemini'},{agy:agySample})
 assert.deepEqual(ids,[
   'gemini-4-neon-high',
   'gemini-4-carbon','gemini-4-carbon-high','gemini-4-carbon-low','gemini-4-carbon-medium',
   'gemini-helium-high',
   'gemini-pro-orchestrator',
   'gemini-pro-orchestrator-neon',
   'claude-opus-5-5','claude-opus-5-5-high','claude-opus-5-5-low',
   'gpt-test','gpt-test-max','gpt-test-xhigh'
 ])
 const carbon='gemini-4-carbon',opus='claude-opus-5-5',fixed=carbon+'-high'
 assert.deepEqual(efforts[carbon],['low','medium','high'])
 assert.deepEqual(efforts[opus],['low','high'])
 assert.deepEqual(efforts['gpt-test'],['xhigh','max'])
 for(const id of ids.filter(id=>/-(low|medium|high|xhigh|max)$/.test(id)))assert.deepEqual(efforts[id],[])
 assert.equal(efforts['gemini-pro-orchestrator'],undefined)
 assert.deepEqual(levelsFor('agy',carbon,efforts[carbon]),['low','medium','high'])
 assert.deepEqual(autoLevels('agy',opus,efforts[opus]),['low','high'])
 assert.deepEqual(autoLevels('agy','gpt-test',efforts['gpt-test']),[])
 assert.doesNotThrow(()=>validateEffort('agy',carbon,'auto',efforts[carbon]))
 assert.throws(()=>validateEffort('agy',carbon,'xhigh',efforts[carbon]),/不支持/)
 assert.equal(forStage({runtime:'agy',model:opus,levels:efforts[opus],effort:'auto'},'implement').effort,'low')
 for(const level of ['none','minimal','low','medium','high','xhigh','max'])
   assert.deepEqual(levelsFor('agy',carbon+'-'+level),[])
 assert.deepEqual(autoLevels('agy',fixed),[])
 assert.doesNotThrow(()=>validateEffort('agy',fixed,''))
 for(const effort of ['auto','low']){
   assert.throws(()=>validateEffort('agy',fixed,effort,[]),/模型 ID 已含思考档位，请改用不带档位的 ID 或选择跟随模型默认/)
   const legacy={runtime:'agy',model:fixed,effort,levels:[]}
   const resolved=forStage(legacy,'review')
   assert.deepEqual(resolved,{runtime:'agy',model:fixed,levels:[]})
   assert.equal(legacy.effort,effort)
   assert.ok(!command(resolved,'','')[1].includes('--effort'))
 }
 assert.deepEqual(levelsFor('agy','gemini-pro-orchestrator'),['none','low','medium','high','xhigh','max'])
 assert.deepEqual(autoLevels('agy','gemini-pro-orchestrator'),['low','medium','high'])
 assert.doesNotThrow(()=>validateEffort('agy','gemini-pro-orchestrator','auto'))
 assert.equal(forStage({runtime:'agy',model:'gemini-pro-orchestrator',effort:'auto'},'review').effort,'high')
 const limited=async()=>new Response('额度'.repeat(1000),{status:429,headers:{'Retry-After':'120'}})
 await assert.rejects(localAPI(port,{},null,limited),error=>{
   assert.equal(error.code,'QUOTA')
   assert.equal(error.provider,'local')
   assert.match(error.diagnostic,/Retry-After: 120/)
   assert.equal(error.diagnostic.split('\n').at(-1),'额度'.repeat(666)+'额')
   return true
 })
 await assert.rejects(localAPI(port,null,null,async()=>new Response(null,{status:503})),/HTTP 503/)
 assert.deepEqual((await catalog({provider:'chatgpt'},{oauth:{models:async()=>[{slug:'test-model'}]}})).ids,['test-model'])
 await add('架构师','claude','opus')
 await add('工程师','claude','sonnet')
 await add('复核','claude','opus',{role:'analyst'})
 await add('gptA','chatgpt','test-a')
 await add('gptB','chatgpt','test-b')
 await add('本地','local',local.model,{port})
 await assert.rejects(add('GPTa','codex','x'),/占用/)
 for(const who of ['__proto__','用户','constructor','a/b'])await assert.rejects(add(who,'claude','opus'),/成员名/)
 await add('G1','gemini','',{session:'123456789'})
 await assert.rejects(add('G2','gemini','',{session:'123456789'}),/已绑定/)
 await change('G1','detach')
 await team.request({room,op:'say',body:'go'})
 await flush()
 assert.equal(pending.length,6)
 assert.deepEqual(pending.slice(0,3).map(({p})=>command(p,'','')[1].at(-1)),['opus','sonnet','opus'])
 await change('复核','pause')
 for(const {p,resolve} of pending)resolve({op:'say',body:p.who,note:p.model+'-'+p.who})
 await flush()
 assert.equal(read(room).events.length,6)
 await team.drain()
 team=make()
 const result=await change('架构师','detach')
 assert.equal(result.peers.find(p=>p.who==='工程师').notes[0].text,'sonnet-工程师')
 assert.equal(result.peers.find(p=>p.who==='复核').notes.length,0)
 assert.equal(result.peers.find(p=>p.who==='本地').port,port)
 assert.equal(result.peers.filter(p=>p.runtime==='oauth').length,2)
 console.log('PASS model catalogs, local HTTP, 6 concurrent members, same-provider roles, names, sessions, pause, persistence and isolated notes')
}finally{await team.drain();server.close();rmSync(dir,{recursive:true,force:true})}
