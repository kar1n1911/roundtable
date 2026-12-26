import test from 'node:test'
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {existsSync,mkdtempSync,readFileSync,realpathSync} from 'node:fs'
import {createServer} from 'node:http'
import {tmpdir} from 'node:os'
import {delimiter,join} from 'node:path'
import {setImmediate as flush,setTimeout as delay} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'
import {promisify} from 'node:util'
import {manager,planRoster} from '../src/team/team.mjs'
import {act} from '../src/core.mjs'
import {catalog,localAPI,localReply} from '../src/runtime/catalog.mjs'
import {autoLevels,forStage,levelsFor,validateEffort} from '../src/runtime/effort.mjs'
import {command,researchCall,selectModel,parseAction,correctionHint,conflictHint,discussionData} from '../src/runtime/runtime.mjs'
import {chat} from '../src/runtime/orca-chat.mjs'
import {normalize,available,schedulable,label} from '../src/team/members.mjs'
import {presets,parseTeam,preview,exportTeam} from '../src/team/templates.mjs'
import {teamFile} from '../src/team/team-files.mjs'
import {withEnv} from '../src/platform.mjs'
import {chooseStudy,fitBudget,formTeam,route,studyTopic} from '../src/team/staffing.mjs'
import {discover,pickGemini} from '../src/team/discover.mjs'
import {fakeCli,removeTree,waitExit} from './fixtures.mjs'

const room='demo',member='工程师',key='members-v3'
const tempDir=name=>realpathSync(mkdtempSync(join(tmpdir(),'rt-'+name+'-')))
const boardAt=dir=>(room,after=0,input={})=>act({who:'用户',...input,room,after},dir)

function memory(entries){
 const db=new Map(entries)
 const storage={get:k=>structuredClone(db.get(k)),set:(k,v)=>db.set(k,structuredClone(v))}
 return {db,storage}
}

function discussion(initial){
 const {db,storage}=memory(initial?[[key,initial]]:[])
 const events=[]
 function read(room,after,input){
   if(input?.op==='say')events.push({...input,seq:events.length+1})
   return {events:[...events],cursor:events.length,tasks:[]}
 }
 return {db,storage,events,read}
}

// Each manager gets its own board and async host. Drain it before deleting the board.
function teamBoard(t,run,options){
 const dir=tempDir('team'),read=boardAt(dir),calls=[]
 const {db,storage}=memory()
 const host={storage:{get:async k=>storage.get(k),set:async(k,v)=>{storage.set(k,v)}}}
 const peer=(room,who)=>db.get(key).find(p=>p.room===room&&(!who||p.who===who))
 const pending=(p,board)=>new Promise(resolve=>calls.push({p,board,resolve}))
 const team=manager(host,read,run??pending,async p=>p.model,options)
 t.after(async()=>{
   try{await team.drain()}finally{await removeTree(dir)}
 })
 return {read,team,calls,peer,storage}
}

async function settle(){
 for(let i=0;i<10;i++)await flush()
}

async function localServer(t){
 const server=createServer(async(req,res)=>{
  let raw=''
  for await(const part of req)raw+=part
  const body=raw?JSON.parse(raw):null
  res.setHeader('content-type','application/json')
  res.end(JSON.stringify(req.url==='/v1/models'?{data:[{id:'my/model:1'}]}:{choices:[{message:{content:[body.model,body.messages[0].content,body.messages[1].content,...(body.reasoning_effort?[body.reasoning_effort]:[])].join('/')}}]}))
 })
 t.after(()=>new Promise(resolve=>server.close(resolve)))
 await new Promise((ok,no)=>server.once('error',no).listen(0,'127.0.0.1',ok))
 return server.address().port
}

// The worker imports the default bus, which captures HOME during module evaluation.
// Start with the isolated environment already in place, including for transitive imports.
async function checkUpgrade(dir,legacyFile){
 const {bus,root}=await import('../src/bus.mjs')
 assert.equal(root,join(dir,'.orca-roundtable'))
 const b=bus()
 const worker=await import('../src/orca/worker.mjs')
 let request
 let timer,calls=0
 const read={room:'demo',op:'read'}
 try{
  await worker.default({storage:{get:async()=>[{room:'legacy',who:'claude',paused:false}]},panels:{handle:(name,fn)=>{if(name==='room')request=fn}}})
  const [upgraded]=b.get('members-v3')
  assert.deepEqual([upgraded.health,upgraded.reason,upgraded.excluded,upgraded.paused],['confirm','升级后待确认',false,true])
  const input={...read,member:'',action:'team-import',teamMode:'paused',json:JSON.stringify(presets[7])}
  if(legacyFile){
    await b.start(process.execPath,legacyFile)
    await assert.rejects(b.send(input),/成员名限/)
  }else{
    b.set('beat',Date.now())
    timer=setInterval(()=>{
      const row=b.db.prepare('select * from queue where req is not null').get()
      if(!row)return
      const req=JSON.parse(row.req)
      if(req.action==='team-import')calls++
      if(req.stop)b.set('beat',0)
      b.db.prepare('update queue set req=null,reply=? where id=?').run(JSON.stringify({result:{...read,peers:[]}}),row.id)
    },10)
  }
  assert.equal((await request(read)).legacyService,true)
  await assert.rejects(request(input),/后台版本不匹配/)
  assert.equal(calls,0)
  assert.equal((await request({...read,action:'service-stop'})).online,false)
  clearInterval(timer)
  const result=await request(input)
  assert.equal(result.legacyService,false)
  assert.equal(result.peers.length,7)
  assert.ok(result.peers.every(p=>p.excluded&&p.health==='ok'&&p.paused))
  assert.equal((await request(input)).peers.length,7)
 }finally{
   clearInterval(timer)
   try{
     // A slow machine delays heartbeats, so a service that looks offline may still be running.
     const pid=b.get('pid')
     await request({...read,action:'service-stop'}).catch(()=>{})
     if(pid)try{process.kill(pid)}catch(e){if(e.code!=='ESRCH')throw e}
     await waitExit(pid)
   }finally{
     try{await worker.deactivate()}finally{b.db.close()}
   }
 }
}

if(process.argv[2]==='--check-upgrade'){
 await checkUpgrade(process.argv[3],process.argv[4])
}else{
 // Keep the original optional path to an older daemon for manual compatibility runs.
 test('升级后旧成员待确认，旧服务拒绝导入，重启后幂等导入七个暂停席位',async t=>{
   const dir=tempDir('upgrade')
   t.after(()=>removeTree(dir))
   const args=[fileURLToPath(import.meta.url),'--check-upgrade',dir]
   if(process.argv[2])args.push(process.argv[2])
   const env=withEnv(process.env,{HOME:dir,USERPROFILE:dir,XDG_DATA_HOME:undefined,LOCALAPPDATA:join(dir,'AppData','Local')})
   await promisify(execFile)(process.execPath,args,{env,windowsHide:true})
 })

 registerMemberTests()
 registerTeamTests()
 registerStaffingTests()
 registerTemplateTests()
}

function registerMemberTests(){
 test('旧记录按优先级迁移，新记录忽略旧 paused 值',()=>{
  for(const [p,health,excluded] of [
    [{sleepUntil:100,unresolved:true,paused:true},'cooldown',false],
    [{unresolved:true,paused:true,state:'暂停'},'confirm',false],
    [{state:'升级后暂停',paused:true},'confirm',false],
    [{state:'权限已变更，请核对'},'confirm',false],
    [{paused:true,state:'登录失效'},'failed',false],
    [{paused:true,state:'暂停'},'ok',true],
    [{paused:false,state:'暂停'},'ok',false],
    [{},'ok',false]
  ]){
    const reason=['failed','confirm'].includes(health)?p.state:undefined
    assert.equal(normalize(p),p)
    assert.deepEqual([p.health,p.excluded,p.reason],[health,excluded,reason])
    const saved=structuredClone(p)
    p.paused=!p.paused
    assert.deepEqual(normalize(p),saved)
  }
 })

 test('排除优先，讨论按到期时间调度，研究和计划允许冷却',()=>{
  for(const excluded of [true,false]){
    for(const health of ['ok','cooldown','failed','confirm']){
      const p=normalize({excluded,health,sleepUntil:100,reason:'原因',state:'工作中'})
      const active=!excluded&&['ok','cooldown'].includes(health)
      assert.equal(p.paused,!active)
      assert.equal(available(p),active)
      assert.equal(schedulable(p,99),!excluded&&health==='ok')
      assert.equal(schedulable(p,100),active)
      const labels={ok:'工作中',cooldown:'冷却至 '+new Date(100).toTimeString().slice(0,5),failed:'故障：原因',confirm:'待确认：原因'}
      assert.equal(label(p,99),excluded?'已排除':labels[health])
    }
  }
 })

 const seat=(who,fields={})=>({room,who,runtime:'claude',role:'analyst',model:'opus',cursor:0,credit:2,...fields})
 async function setup(t,initial,run){
  const {db,storage,read}=discussion(initial)
  const team=manager({storage},read,run,async p=>p.model,{invoke:()=>new Promise(()=>{})})
  t.after(()=>team.drain())
  const change=(action,extra={})=>team.request({room,member,action,op:'read',...extra})
  async function post(){
    await change(undefined,{op:'say',body:'问题'})
    const end=performance.now()+30000
    while((await change('mcp-status')).busy){
      assert.ok(performance.now()<end,'等待模拟调用超时')
      await flush()
    }
  }
  return {db,change,post,peer:()=>db.get(key)[0]}
 }

 test('排除、启用、故障、待确认与冷却到期保留游标和次数规则',async t=>{
  let calls=0
  const errors=['登录失效','权限已变更','HTTP 429']
  const {peer,change,post}=await setup(t,[seat(member,{paused:false})],async()=>{
    const error=errors[calls++]
    if(error)throw Error(error)
    return {op:'pass'}
  })
  t.mock.timers.enable({apis:['Date','setTimeout'],now:1700000000000})
  await change('pause')
  assert.deepEqual([peer().excluded,peer().health,peer().paused],[true,'ok',true])
  await post()
  for(const [cursor,health] of [[1,'failed'],[2,'confirm'],[3,'cooldown']]){
    await change('resume')
    const p=peer()
    assert.deepEqual([p.excluded,p.health,p.paused,p.cursor,p.force,p.credit],[false,'ok',false,cursor,false,2])
    assert.equal(p.reason,undefined)
    assert.equal(calls,cursor-1)
    await post()
    assert.equal(peer().health,health)
    assert.equal(peer().excluded,false)
    assert.equal(peer().paused,health!=='cooldown')
    if(health!=='cooldown')assert.ok(peer().reason.startsWith(errors[cursor-1]))
  }
  assert.equal(peer().sleepUntil,Date.now()+60000)
  t.mock.timers.tick(60000)
  await flush()
  await change('mcp-status')
  assert.equal(calls,4)
  assert.equal(peer().health,'ok')
  assert.equal(peer().sleepUntil,undefined)
  assert.equal(peer().failures,undefined)
 })

 test('旧成员读写兼容，研究和计划均过滤故障、待确认与排除成员',async t=>{
  const {db,change}=await setup(t,[
    seat(member),seat('冷却',{sleepUntil:Date.now()+60000,paused:true}),
    seat('故障',{paused:true,state:'登录失效'}),seat('确认',{state:'升级后暂停'}),
    seat('排除',{paused:true,state:'暂停'})
  ],async()=>({op:'pass'}))
  await change('resume')
  const names=people=>people.map(p=>p.who).sort()
  const expected=[member,'冷却'].sort()
  assert.deepEqual(db.get(key).map(p=>p.paused),[false,false,true,true,true])
  assert.deepEqual(names(planRoster(db.get(key))),expected)
  await change('research',{body:'研究问题'})
  assert.deepEqual(names(db.get('research/v1/'+room).people),expected)
  await change('cancel-research')
  await change('mcp-research',{permission:(await change('mcp-status')).permission,body:'恢复后研究',resume:['故障','确认']})
  assert.deepEqual(names(db.get('research/v1/'+room).people),['故障','确认'].sort(),'named seats come first and fill the study')
  assert.deepEqual(db.get(key).map(p=>p.paused),[false,false,false,false,true])
 })

 const limited=new Error('HTTP 429')
 const timeout=Object.assign(new Error('请求超时'),{code:'TIMEOUT'})

 async function healing(t,errors,ask=false){
  const timers=t.mock.timers
  timers.enable({apis:['Date','setTimeout'],now:1700000000000})
  const {db,storage,events,read}=discussion()
  let calls=0
  const run=async()=>{
    const error=errors[calls++]
    if(error)throw error
    return {op:'say',body:'收到'}
  }
  const make=()=>manager({storage},read,run,async p=>p.model)
  let team=make()
  t.after(()=>team.drain())
  const peer=()=>db.get('members-v3')[0]
  // Status reads join the serial queue without triggering a discussion sync.
  async function settle(){
    const end=performance.now()+30000
    do{
      await flush()
      assert.ok(performance.now()<end,'等待成员结束调用超时')
    }while((await team.request({room,op:'read',action:'mcp-status'})).busy)
  }
  async function change(action){
    await team.request({room,op:'read',member,action,provider:'claude',model:'opus'})
    await settle()
  }
  const advance=async ms=>{timers.tick(ms);await settle()}
  const restart=async()=>{await team.drain();team=make()}
  await change('start')
  if(ask)await team.request({room,op:'read',action:'mcp-ask',permission:team.permissions(room).permission,who:'提问者',body:'问题'})
  else await team.request({room,op:'say',body:'问题'})
  await settle()
  return {peer,advance,change,restart,events,calls:()=>calls}
 }

 test('429 退回次数，冷却期间保留问题，到点无需轮询即可回复',async t=>{
  const {peer,advance,change,events,calls}=await healing(t,[limited])
  const {state}=peer()
  assert.match(state,/^暂时失败，约 \d\d:\d\d 重试（第 1 次）$/)
  assert.equal(peer().health,'cooldown')
  assert.equal(peer().paused,false)
  assert.equal(peer().cursor,0)
  assert.equal(peer().credit,2)
  assert.equal(peer().sleepUntil,Date.now()+60000)
  await advance(59999)
  await change()
  assert.equal(peer().state,state)
  assert.equal(calls(),1)
  await advance(1)
  assert.equal(calls(),2)
  assert.equal(events.length,2)
  assert.equal(events[1].body,'收到')
  assert.equal(peer().cursor,1)
  assert.equal(peer().credit,1)
  assert.equal(peer().failures,undefined)
  assert.equal(peer().sleepUntil,undefined)
 })

 test('连续三次限流才标记故障，故障后不再重试',async t=>{
  const {peer,advance,calls}=await healing(t,[limited,limited,limited])
  await advance(60000)
  assert.equal(peer().failures,2)
  assert.equal(peer().health,'cooldown')
  assert.equal(peer().paused,false)
  assert.equal(peer().sleepUntil,Date.now()+180000)
  await advance(179999)
  assert.equal(calls(),2)
  await advance(1)
  assert.equal(peer().health,'failed')
  assert.equal(peer().reason,peer().state)
  assert.equal(peer().paused,true)
  assert.equal(peer().state,limited.message)
  assert.equal(peer().credit,2)
  await advance(3600000)
  assert.equal(calls(),3)
 })

 test('额度重置时间优先于 429，重试保留提问轮次',async t=>{
  const error=Object.assign(new Error('429'),{code:'QUOTA',provider:'chatgpt',diagnostic:'Retry-After: 2'})
  const {peer,advance,calls}=await healing(t,[error],true)
  assert.equal(peer().health,'cooldown')
  assert.equal(peer().paused,false)
  assert.equal(peer().credit,2)
  assert.match(peer().state,/^额度耗尽，约 \d\d:\d\d 自动恢复$/)
  assert.equal(peer().sleepUntil,Date.now()+2000)
  await advance(1999)
  assert.equal(calls(),1)
  await advance(1)
  assert.equal(calls(),2)
  assert.equal(peer().cursor,1)
  assert.deepEqual(peer().lastAnswer,{question:1,event:2,op:'say'})
 })

 test('登录失效立即标记故障',async t=>{
  const {peer,calls}=await healing(t,[new Error('登录失效')])
  assert.equal(calls(),1)
  assert.equal(peer().health,'failed')
  assert.equal(peer().reason,peer().state)
  assert.equal(peer().paused,true)
  assert.equal(peer().state,'登录失效')
  assert.equal(peer().sleepUntil,undefined)
 })

 test('协议纠正仍失败时标记故障，即使错误文本包含 429',async t=>{
  const malformed=Object.assign(new Error('协议错误 429'),{protocol:true})
  const {peer,calls}=await healing(t,[malformed,malformed])
  assert.equal(calls(),2)
  assert.equal(peer().health,'failed')
  assert.equal(peer().reason,peer().state)
  assert.equal(peer().paused,true)
  assert.equal(peer().state,malformed.message)
  assert.equal(peer().credit,2)
  assert.equal(peer().sleepUntil,undefined)
 })

 test('冷却时手动追加次数立即回复，原定时器不再触发',async t=>{
  const {peer,advance,change,calls,events}=await healing(t,[limited])
  await change('resume')
  assert.equal(peer().cursor,1)
  assert.equal(peer().credit,1)
  assert.equal(peer().sleepUntil,undefined)
  assert.equal(peer().failures,undefined)
  events.push({seq:3,who:'提问者',op:'say',body:'等待同步的新问题'})
  await advance(60000)
  assert.equal(calls(),2)
  await change()
  assert.equal(calls(),3)
  assert.equal(peer().credit,0)
 })

 test('手动恢复立即重试并重置失败次数，手动排除取消重试',async t=>{
  const {peer,change,advance,calls}=await healing(t,[new Error('ECONNRESET'),limited])
  assert.equal(peer().health,'cooldown')
  assert.equal(peer().paused,false)
  await advance(10000)
  await change('resume')
  assert.equal(calls(),2)
  assert.equal(peer().failures,1)
  assert.equal(peer().sleepUntil,Date.now()+60000)
  await change('pause')
  assert.equal(peer().sleepUntil,undefined)
  assert.equal(peer().failures,undefined)
  await advance(60000)
  await change('resume')
  assert.equal(calls(),2)
 })

 test('超时只重试一次',async t=>{
  const {peer,advance,calls}=await healing(t,[timeout,timeout])
  await advance(60000)
  assert.equal(calls(),2)
  assert.equal(peer().health,'failed')
  assert.equal(peer().reason,peer().state)
  assert.equal(peer().paused,true)
  assert.equal(peer().state,timeout.message)
 })

 test('未知额度重置时间等待一小时，重启后已到期的成员在同步时恢复',async t=>{
  const {peer,advance,restart,change,calls}=await healing(t,[Object.assign(new Error('额度'),{code:'QUOTA'})])
  assert.equal(peer().sleepUntil,Date.now()+3600000)
  await restart()
  await advance(3600000)
  assert.equal(calls(),1)
  await change()
  assert.equal(calls(),2)
  assert.equal(peer().cursor,1)
 })

 test('冷却中重启，首次同步重新安排剩余等待时间',async t=>{
  const {peer,advance,restart,change,calls}=await healing(t,[limited])
  await advance(25000)
  await restart()
  await change()
  await advance(34999)
  assert.equal(calls(),1)
  await advance(1)
  assert.equal(calls(),2)
  assert.equal(peer().cursor,1)
 })

 test('恢复席位跳过暂停期间的消息，追加次数只处理待回复问题',async t=>{
   const dir=tempDir('member-resume')
   const original=process.env.PATH
   const member='gemini',log=join(dir,'calls')
   const {db,storage}=memory([['project/'+room,{path:dir}]])
   const read=boardAt(dir)
   const team=manager({storage},read)
   const change=action=>team.request({room,op:'read',member,action})
   const busy=async()=>(await change('mcp-status')).busy
   const peer=()=>db.get('members-v3')[0]
   const calls=()=>existsSync(log)?readFileSync(log,'utf8').length:0
   const post=body=>read(room,0,{op:'say',body}).cursor
   t.after(async()=>{
     try{await team.drain()}finally{
       process.env.PATH=original
       await removeTree(dir)
     }
   })

   async function checkReply(cursor,count,credit){
    const end=Date.now()+30000
    while(await busy()){
      assert.ok(Date.now()<end,'等待模拟 CLI 回复超时')
      await delay(50)
    }
    assert.equal(peer().health,'ok')
    assert.equal(peer().excluded,false)
    assert.equal(peer().paused,false,peer().state)
    assert.equal(peer().cursor,cursor)
    assert.equal(peer().credit,credit)
    const replies=read(room).events.filter(e=>e.who===member&&e.op==='say')
    assert.equal(replies.length,count)
    assert.equal(calls(),count)
   }

   fakeCli(dir,'agy',`require('node:fs').appendFileSync(${JSON.stringify(log)},'x')
  console.log(JSON.stringify({op:'say',body:'收到'}))`)
   process.env.PATH=dir+delimiter+original
   await team.request({room,op:'read',member,action:'start',model:'test'})
   await change('pause')
   assert.equal(peer().excluded,true)
   const old=post('暂停期间的问题')
   await change('resume')
   assert.equal(await busy(),false)
   assert.equal(peer().health,'ok')
   assert.equal(peer().excluded,false)
   assert.equal(peer().paused,false)
   assert.equal(peer().force,false)
   assert.equal(peer().cursor,old)
   assert.equal(peer().credit,2)
   await delay(300)
   await team.tick()
   assert.equal(await busy(),false)
   assert.equal(calls(),0)

   const fresh=await team.request({room,op:'say',body:'恢复后的问题'})
   await checkReply(fresh.cursor,1,1)
   // 外部发言经 tick 处理，不触发面板发帖时的额度重置。
   const second=post('第二个问题')
   await team.tick()
   await checkReply(second,2,0)
   const pending=post('等待追加次数的问题')
   await team.tick()
   assert.equal(await busy(),false)
   assert.equal(peer().cursor,second)
   assert.equal(calls(),2)
   await change('resume')
   await checkReply(pending,3,1)

   await change('resume')
   await team.tick()
   assert.equal(await busy(),false)
   assert.equal(peer().cursor,pending)
   assert.equal(peer().credit,2)
   assert.equal(calls(),3)
 })

 test('本地模型目录、HTTP 推理档位、端口校验与限额诊断',async t=>{
   const port=await localServer(t)
   assert.deepEqual((await catalog({provider:'local',port})).ids,['my/model:1'])
   const local={runtime:'local',model:'my/model:1',port}
   assert.equal(await researchCall(local,'system','text',new AbortController().signal),'my/model:1/system/text')
   assert.equal(await researchCall({...local,effort:'medium'},'system','text',new AbortController().signal),'my/model:1/system/text/medium')
   await assert.rejects(localReply({...local,port:'80/path'},'',''),/端口/)
   const limited=async()=>new Response('额度'.repeat(1000),{status:429,headers:{'Retry-After':'120'}})
   await assert.rejects(localAPI(port,{},null,limited),error=>{
     assert.equal(error.code,'QUOTA')
     assert.equal(error.provider,'local')
     assert.match(error.diagnostic,/Retry-After: 120/)
     assert.equal(error.diagnostic.split('\n').at(-1),'额度'.repeat(666)+'额')
     return true
   })
   await assert.rejects(localAPI(port,null,null,async()=>new Response(null,{status:503})),/HTTP 503/)
 })

 test('模型目录过滤、命令行思考参数和不支持的档位',async()=>{
   assert.ok(command({runtime:'codex',effort:'high'},'','')[1].includes('model_reasoning_effort="high"'))
   assert.ok(!command({runtime:'codex'},'','')[1].includes('-c'))
   assert.ok(command({runtime:'agy',effort:'none'},'','')[1].join(' ').includes('--effort none'))
   await assert.rejects(selectModel({runtime:'orca-chat',effort:'high'}),/不支持/)
   await assert.rejects(selectModel({runtime:'claude',effort:'ultra'}),/不支持/)
   assert.deepEqual((await catalog({provider:'codex'},{cache:{models:[{slug:'one',visibility:'list'},{slug:'two',visibility:'hidden'}]}})).ids,['one'])
   assert.deepEqual((await catalog({provider:'gemini'},{agy:'- gemini-3-pro (default)'})).ids,['gemini-3-pro'])
   const claude=await catalog({provider:'claude'})
   assert.deepEqual(claude.ids,['fable','opus','sonnet','haiku'])
   assert.match(claude.source,/最新版本.*完整模型 ID/)
   assert.deepEqual((await catalog({provider:'chatgpt'},{oauth:{models:async()=>[{slug:'test-model'}]}})).ids,['test-model'])
 })

 test('agy 解析模型档位，区分固定后缀与自动阶段选择',async()=>{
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
 })

 test('六席并发、同提供方角色、重名和会话校验、暂停与重启后的笔记隔离',async t=>{
   const port=await localServer(t)
   const local={runtime:'local',model:'my/model:1',port}
   const dir=tempDir('multi'),read=boardAt(dir)
   const {storage}=memory()
   const pending=[]
   const make=()=>manager({storage},read,p=>new Promise(resolve=>pending.push({p,resolve})),async p=>p.model)
   let team=make()
   const change=(member,action,opts={})=>team.request({room,op:'read',member,action,...opts})
   const add=(member,provider,model,opts={})=>change(member,'start',{provider,model,...opts})
   t.after(async()=>{
     try{await team.drain()}finally{await removeTree(dir)}
   })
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
   await team.request({room,op:'say',body:'大家 go'})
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
 })
}

function registerTeamTests(){
 test('目标分类优先架构师，限制为只读并在不确定或失败时回退研究',async t=>{
   const routes=[],answers=['plan','research','unclear',null]
   const {team:routing,read,storage}=teamBoard(t,undefined,{invoke:async(p,rules,json,signal,workspace,permission)=>{
     routes.push({who:p.who,rules,goal:JSON.parse(json).goal,workspace,permission})
     const result=answers.shift()
     if(!result)throw Error('offline')
     return result
   }})
   const request={room:'routing',op:'read',action:'goal-route',goal:'添加测试'}
   const route=extra=>routing.request({...request,...extra})
   assert.deepEqual(await route(),{route:'research'})
   await route({action:'start',member:'claude',role:'analyst'})
   await route({action:'start',member:'chatgpt',model:'test',role:'architect'})
   await assert.rejects(route({op:'say'}),/单独提交/)
   await assert.rejects(route({goal:' '}),/单独提交/)
   assert.deepEqual(await route(),{route:'plan'})
   for(const goal of ['分析方案','不确定','调用失败'])assert.deepEqual(await route({goal}),{route:'research'})
   assert.equal(routes.length,4)
   assert.equal(routes[0].goal,request.goal)
   for(const call of routes){
     assert.equal(call.who,'chatgpt')
     assert.match(call.rules,/只读/)
     assert.ok(!call.workspace)
     assert.ok(!call.permission||call.permission==='read')
   }
   assert.equal(read(request.room).events.length,0)
   // A pain point becomes a plan only where there is a project to change.
   assert.match(routes[0].rules,/明确要求修改/)
   answers.push('plan')
   storage.set('project/routing',{path:tmpdir()})
   await route()
   assert.match(routes[4].rules,/痛点/)
 })

 test('角色和运行时选择、并行 tick、暂停忽略迟到回复、竞争领取后提交',async t=>{
   const {team:m,calls,read}=teamBoard(t)
   const change=(member,action,options={})=>m.request({room,op:'read',member,action,...options})
   await change('chatgpt','start',{model:'test'})
   await change('claude','start',{role:'analyst'})
   await change('gemini','start',{session:'orca_session_id:12345678'})
   await m.request({room,op:'task',body:'大家 check'})
   await Promise.all([m.tick(),m.tick()])
   assert.deepEqual(calls.map(x=>x.p.runtime),['oauth','claude','orca-chat'])
   assert.equal(calls[1].p.role,'analyst')
   await change('gemini','pause')
   calls[2].resolve({op:'say',body:'ignored'})
   for(const c of calls.slice(0,2))c.resolve({op:'claim',id:1})
   await flush()
   assert.equal(read(room).events.length,2)
   await m.tick()
   assert.equal(calls.length,4)
   calls[3].resolve({op:'submit',body:'proof',id:1})
   await flush()
   assert.equal(read(room).tasks[0].state,'review')
 })

 test('CLI 系统提示与 Orca Chat 回执匹配',async()=>{
   assert.equal(command({runtime:'agy'},'role','input')[0],'agy')
   const c=command({runtime:'claude'},'role','input')
   assert.equal(c[1][c[1].indexOf('--system-prompt')+1],'role')
   assert.throws(()=>parseAction('{"op":"run"}'))
   let receipt
   const res=await chat('abcdefgh','role','{}',null,async ([op,id,text])=>{
     if(op==='show')return {kind:'chat',agent:'antigravity'}
     if(op==='send'){receipt=text.match(/RT-[0-9a-f-]+/)[0];return {requestId:'abc'}}
     if(op==='wait')return {outcome:'success'}
     return [JSON.stringify({receipt,op:'pass'})]
   })
   assert.equal(parseAction(res).op,'pass')
 })

 test('动作校验、任务编号别名、纠正提示和工作区编辑协议',()=>{
   assert.equal(parseAction('{"op":"claim","task":3}').id,3)
   assert.equal(parseAction('{"op":"claim","id":2,"task":3}').id,2)
   assert.equal(parseAction('{"op":"say","body":"x","task":3}').id,0)
   assert.throws(()=>parseAction('{"op":"claim","id":"2","task":3}'),/缺少任务编号/)
   for(const bad of ['{"op":"say"}','{"op":"task","body":"  "}','{"op":"submit","id":1}','{"op":"reject","id":1,"body":5}'])assert.throws(()=>parseAction(bad),e=>e.protocol===true,bad)
   assert.match(correctionHint('x'),/不要重复执行/)
   for(const bad of ['{"op":"edit"}','{"op":"edit","path":"a.txt","before":""}','{"op":"edit","path":" ","before":"","after":"x"}'])assert.throws(()=>parseAction(bad,{mode:'workspace'}),e=>e.protocol===true,bad)
   assert.equal(parseAction('{"op":"edit","path":"a.txt","before":"","after":"x"}',{mode:'workspace'}).op,'edit')
   assert.throws(()=>parseAction('{"op":"claim"}'),/缺少任务编号/)
   assert.throws(()=>parseAction('{"op":"claim","task":"3"}'),/缺少任务编号/)
 })

 test('兼容反引号、围栏、转义与说明文字，拒绝多个对象',()=>{
   assert.deepEqual(parseAction('`{"op":"say","body":"x"}`'),{op:'say',body:'x',id:0,note:''})
   assert.deepEqual(parseAction('说明文字：\n{"op":"say","body":"wrapped"}\n补充说明'),{op:'say',body:'wrapped',id:0,note:''})
   assert.deepEqual(parseAction('```json\n{"op":"say","body":"fenced"}\n```'),{op:'say',body:'fenced',id:0,note:''})
   assert.deepEqual(parseAction('前文 {"op":"say","body":"a {b} \\"c\\" \\\\\\"d\\\\\\""} 后文'),{op:'say',body:'a {b} "c" \\"d\\"',id:0,note:''})
   for(const bad of ['{"op":"say","body":"a"} {"op":"say","body":"b"}','前文 {"op":"pass"} 中间 {"op":"say","body":"x"}','没有对象的纯文本','123','[1,2]'])assert.throws(()=>parseAction(bad),e=>e.protocol===true,bad)
 })

 test('冲突提示和讨论数据只在存在冲突时包含详情',()=>{
   assert.match(conflictHint({op:'approve',id:2,reason:'状态不对'}),/上轮动作未生效，请先核对任务状态/)
   assert.deepEqual(discussionData({room:'r',cursor:1},{project:'p',notes:[],events:[],tasks:[],conflict:{op:'approve',id:2,reason:'x'}}).conflict,{op:'approve',id:2,reason:'x'})
   assert.deepEqual(discussionData({room:'r',cursor:1},{plan:{version:1},events:[],tasks:[]}).plan,{version:1})
   assert.equal('conflict' in discussionData({room:'r',cursor:1},{project:'p',notes:[],events:[],tasks:[]}),false)
 })

 test('协议纠正只重试一次，保留额度，别名领取成功后立即续跑',async t=>{
   let replies=[],seen=[],creditAt=[]
   const {team:m,read,peer:member}=teamBoard(t,async(p,board)=>{
     seen.push(board.correction)
     creditAt.push(member(p.room,p.who)?.credit)
     const r=replies.shift()
     return parseAction(typeof r==='function'?r():r??'{"op":"pass"}')
   })
   const okSay='{"op":"say","body":"ok"}'
   for(const [name,list,paused,hint,expected] of [['retry-ok',['not json',okSay],false,/JSON/,2],['retry-ok-alias',['{"op":"claim"}',()=>'{"op":"claim","task":'+read('retry-ok-alias').tasks[0].id+'}'],false,/任务编号/,3],['retry-ok-body',['{"op":"say"}',okSay],false,/内容/,2],['retry-fail',['not json','{"op":"say"'],true,/JSON/,2],['retry-fail-body',['{"op":"submit","id":1}','{"op":"say","body":"  "}'],true,/内容/,2]]){
    replies=list.slice();seen=[];creditAt=[]
    await m.request({room:name,op:'read',member:'chatgpt',action:'start',model:'test'})
    await m.request({room:name,op:'task',body:'check'})
    await settle()
    assert.equal(seen.length,expected,name+' 调用次数')
    assert.equal(seen[0],undefined,name+' 首次不带纠正提示')
    assert.match(seen[1],hint,name+' 重试带纠正提示')
    assert.equal(creditAt[0],creditAt[1],name+' 重试不额外扣次数')
    if(expected===3){assert.equal(seen[2],undefined,name+' 领取后立即续跑不带纠正提示');assert.equal(creditAt[2],creditAt[1]-1,name+' 领取后立即续跑消耗 1 次')}
    assert.equal(member(name).health,paused?'failed':'ok',name+' 健康状态')
    assert.equal(member(name).excluded,false)
    if(paused){assert.match(member(name).reason,hint,name+' 故障原因');assert.equal(member(name).credit,Math.min(2,creditAt[1]+1),name+' 失败退回本轮次数')}
   }
   assert.equal(read('retry-ok').events.at(-1).body,'ok')
   assert.equal(read('retry-ok-body').events.at(-1).body,'ok')
   assert.equal(read('retry-ok-alias').tasks[0].owner,'chatgpt')
   assert.equal(member('retry-ok-alias').state,'空闲','别名领取不是领取冲突')
 })

 test('批准、驳回和提交冲突消耗一次额度，只在下一轮告知',async t=>{
   const {team:m,read,calls,peer:member}=teamBoard(t)
   for(const op of ['approve','reject','submit']){
    calls.length=0
    const r='conflict-'+op
    await m.request({room:r,op:'read',member:'claude',action:'start'})
    const taskId=read(r,0,{who:'用户',op:'task',body:'task-'+op}).tasks[0].id
    read(r,0,{who:'other',op:'claim',id:taskId})
    if(op!=='submit')read(r,0,{who:'other',op:'submit',id:taskId,body:'work'})
    await m.tick()
    await settle()
    assert.equal(calls.length,1,op+' 初始调用')
    if(op!=='submit')read(r,0,{who:'reviewer',op:'approve',id:taskId})
    calls[0].resolve(op==='approve'?{op,id:taskId}:{op,id:taskId,body:'detail'})
    await settle()
    const stateAfter=member(r,'claude')
    assert.equal(stateAfter.health,'ok',op+' 冲突不算故障')
    assert.equal(stateAfter.excluded,false)
    assert.equal(stateAfter.credit,1,op+' 冲突扣除 1 次且不退还')
    assert.ok(stateAfter.state.startsWith('上轮动作冲突'),op+' state 应以上轮动作冲突开头')
    await m.request({room:r,op:'say',body:'next'})
    await settle()
    assert.equal(calls.length,2,op+' 下一轮调用')
    assert.equal(calls[1].board.conflict?.op,op,op+' 传入 conflict.op')
    assert.equal(calls[1].board.conflict?.id,taskId,op+' 传入 conflict.id')
    assert.ok(calls[1].board.conflict?.reason,op+' 传入 conflict.reason')
    calls[1].resolve({op:'pass'})
    await settle()
    await m.request({room:r,op:'say',body:'after'})
    await settle()
    assert.equal(calls.length,3,op+' 再下一轮调用')
    assert.equal(calls[2].board.conflict,undefined,op+' 告知一次后清除 conflict')
    assert.equal('conflict' in calls[2].board,false,op+' 再下一轮不含 conflict 字段')
    calls[2].resolve({op:'pass'})
    await settle()
   }
 })

 test('领取成功且有剩余额度时立即续跑并提交',async t=>{
   const {team:m,read,calls,peer:member}=teamBoard(t)
   await m.request({room:'claim-fast',op:'read',member:'chatgpt',action:'start',model:'test'})
   const fastTaskId=(await m.request({room:'claim-fast',op:'task',body:'do-it'})).tasks[0].id
   await settle()
   assert.equal(calls.length,1)
   calls[0].resolve({op:'claim',id:fastTaskId})
   await settle()
   assert.equal(calls.length,2,'claim 成功且 credit > 0 时无需 tick 立即续跑')
   assert.equal(member('claim-fast','chatgpt').credit,0)
   calls[1].resolve({op:'submit',id:fastTaskId,body:'done'})
   await settle()
   assert.equal(read('claim-fast').tasks[0].state,'review')
 })

 test('最后一次额度领取成功后不再调用',async t=>{
   const {team:m,read,calls,peer:member}=teamBoard(t)
   await m.request({room:'claim-zero',op:'read',member:'chatgpt',action:'start',model:'test'})
   await m.request({room:'claim-zero',op:'say',body:'warmup'})
   await settle()
   assert.equal(calls.length,1)
   calls[0].resolve({op:'say',body:'hi'})
   await settle()
   assert.equal(member('claim-zero','chatgpt').credit,1)
   const zeroTaskId=read('claim-zero',0,{who:'用户',op:'task',body:'last-credit'}).tasks[0].id
   await m.tick()
   await settle()
   assert.equal(calls.length,2)
   assert.equal(member('claim-zero','chatgpt').credit,0)
   calls[1].resolve({op:'claim',id:zeroTaskId})
   await settle()
   assert.equal(read('claim-zero').tasks[0].owner,'chatgpt')
   assert.equal(calls.length,2,'credit 为 0 时 claim 成功不额外调用')
 })
}

function registerTemplateTests(){
 const [gpt,codex,claude,gemini,openai,mixed]=presets
 function importer(t){
   const {db,storage}=memory()
   let bad='',calls=0
   const m=manager({storage},room=>({room,cursor:0,events:[],tasks:[]}),undefined,async p=>{
    calls++
    if(p.who===bad)throw Error('model unavailable')
    return p.model||(p.provider==='chatgpt'?'resolved':'')
   })
   const send=(t,teamMode='paused',room='demo')=>m.request({room,op:'read',action:'team-import',teamMode,json:JSON.stringify(t)})
   t.after(()=>m.drain())
   return {db,send,calls:()=>calls,fail:who=>{bad=who}}
 }

 test('预设团队往返解析和提供方组合',()=>{
   for(const t of presets)assert.deepEqual(parseTeam(JSON.stringify(t)),t)
   assert.ok([gpt,codex,claude,gemini].every(t=>new Set(t.members.map(p=>p.provider)).size===1))
   assert.deepEqual(openai.members.map(p=>p.provider),['chatgpt','codex','chatgpt'])
 })

 test('暂停导入、幂等启用、失败回滚、独占切换、跨房间隔离和重名冲突',async t=>{
   const {db,send,calls,fail}=importer(t)
   const first=await send(gpt)
   assert.equal(calls(),0)
   assert.ok(first.peers.every(p=>p.excluded&&p.health==='ok'))
   const started=await send(gpt,'start')
   assert.equal(calls(),3)
   assert.ok(started.peers.every(p=>p.model==='resolved'&&!p.excluded&&p.health==='ok'))
   assert.equal((await send(gpt,'start')).peers.length,3)
   assert.equal(calls(),3)
   await send(codex,'start','other')
   const prior=structuredClone(db.get('members-v3'))
   fail(mixed.members[1].who)
   await assert.rejects(send(mixed,'only'),/unavailable/)
   assert.deepEqual(db.get('members-v3'),prior)
   fail('')
   const swapped=await send(claude,'only')
   assert.equal(swapped.peers.filter(p=>p.excluded&&p.health==='ok').length,3)
   assert.ok(swapped.peers.filter(p=>!p.excluded&&p.health==='ok').every(p=>p.provider==='claude'))
   assert.ok(db.get('members-v3').filter(p=>p.room==='other').every(p=>!p.excluded&&p.health==='ok'))
   const changed=structuredClone(claude)
   changed.members[0].model='opus'
   assert.equal(preview(changed,swapped.peers)[0].status,'重名冲突')
   await assert.rejects(send(changed,'only'),/冲突/)
 })

 test('导出团队去除私有字段，JSON 文件往返且拒绝覆盖',async t=>{
   const dir=tempDir('template')
   t.after(()=>removeTree(dir))
   const {send}=importer(t)
   await send(gpt,'start')
   const swapped=await send(claude,'only')
   const copy=exportTeam([{...swapped.peers.at(-1),notes:['private'],effort:'max',session:'private'}],'test')
   assert.equal(copy.members[0].effort,'auto')
   assert.ok(!JSON.stringify(copy).includes('private'))
   const pick=()=>join(dir,'team.json')
   await teamFile({action:'save',json:JSON.stringify(copy)},pick)
   assert.deepEqual(JSON.parse((await teamFile({action:'open'},pick)).json),copy)
   assert.ok(!readFileSync(pick(),'utf8').includes('private'))
   await assert.rejects(teamFile({action:'save',json:JSON.stringify(copy)},pick),/已存在/)
 })

 test('拒绝非法成员字段和重复名称',async t=>{
   const {send}=importer(t)
   for(const bad of [{who:'用户'},{who:'__proto__'},{session:'secret'},{apiKey:'key'},{provider:'unknown'},{provider:'local',port:0},{role:'unknown'}]){
     const value=structuredClone(gpt)
     Object.assign(value.members[1],bad)
     await assert.rejects(send(value))
   }
   const dup=structuredClone(gpt)
   dup.members.push(dup.members[0])
   await assert.rejects(send(dup),/重名/)
 })
}

function registerStaffingTests(){
 const trio=[['claude','claude','architect'],['codex','codex','engineer'],['gemini','agy','recorder']].map(([who,runtime,role])=>({who,runtime,role,model:''}))
 const quota=(remaining,resetAt=Date.now()+3600000)=>({remaining,resetAt})

 test('研究按问题类型、额度和公司选择席位，由复核能力最强者综合',()=>{
   const pick=(question,usage={},people=trio,workflow)=>chooseStudy({people,topic:studyTopic(question,workflow),usage:new Map(Object.entries(usage))})
   assert.equal(pick('审计项目的测试覆盖').participants.length,3)
   assert.deepEqual(pick('比较两个架构方案',{claude:quota(90),codex:quota(90),gemini:quota(90)}).participants,['claude','codex'])
   assert.equal(pick('比较方案',{claude:quota(90),codex:quota(20),gemini:quota(90)}).participants.includes('codex'),false)
   assert.equal(studyTopic('写点东西',{mode:'quick'}).kind,'docs')
   const plain=trio.map(p=>({...p,role:'analyst'}))
   assert.equal(pick('比较方案',{},plain).editor,'claude')
   assert.match(pick('比较方案',{},plain).text,/额度未知/)
   assert.throws(()=>pick('比较方案',{claude:quota(20),codex:quota(20),gemini:quota(20)}),/额度不足以开始新研究.*恢复/)
   const same=[plain[0],{...plain[0],who:'claude-2'}]
   assert.match(pick('比较方案',{},same).text,/同一家公司/)
   // An unrelated weak local model does not stand in for a second opinion.
   assert.equal(pick('比较方案',{},[...same,{who:'本地',runtime:'local',role:'analyst'}]).participants.includes('本地'),false)
   assert.throws(()=>pick('比较方案',{},plain.slice(0,1)),/至少两位/)
 })

 test('预算取能完整放下材料的最小一档',()=>{
   assert.equal(fitBudget({question:'q'},2),32)
   assert.equal(fitBudget({question:'q'},2,true),64)
   assert.equal(fitBudget({question:'q',materials:{a:'x'.repeat(30000)}},2),64)
   assert.equal(fitBudget({question:'q',materials:{a:'证'.repeat(40000)}},2),96)
 })

 test('一条消息按点名、任务、上下文和专长依次选择回应者',()=>{
   const at=(body,extra={},op='say')=>route({seq:9,who:'用户',op,body,...extra},{people:trio,tasks:[{id:7,title:'x',owner:'gemini'}],events:extra.events??[]})
   assert.deepEqual(at('让codex看看').seats,['codex'])
   assert.deepEqual(at('@gemini 和 claude 分别说说').seats.sort(),['claude','gemini'])
   assert.deepEqual(at('codex-2 是什么').seats,['claude'],'a longer name is not a mention')
   assert.equal(at('大家怎么看').seats.length,3)
   assert.deepEqual(at('#7 进展如何').seats,['gemini'])
   assert.deepEqual(at('修复登录报错').seats,['codex'])
   assert.deepEqual(at('检查有没有安全漏洞').seats,['claude'])
   const events=[{seq:5,who:'gemini',op:'say',body:'x'}]
   assert.deepEqual(at('你刚才的结论依据是什么',{events}).seats,['gemini'])
   assert.deepEqual(at('修复它',{},'task').seats,['codex'])
   const submitted=route({seq:9,who:'codex',op:'submit',body:'done',task:7},{people:trio,tasks:[{id:7,owner:'codex'}]})
   assert.deepEqual(submitted.seats,['claude'])
   assert.deepEqual(route({seq:9,who:'claude',op:'reject',body:'no',task:7},{people:trio,tasks:[{id:7,owner:'codex'}]}).seats,['codex'])
 })

 async function trioBoard(t,run){
   const x=teamBoard(t,run)
   for(const p of trio)await x.team.request({room,op:'read',action:'start',member:p.who,role:p.role})
   return x
 }
 test('只有被选中的成员回应，其他成员的发言不再引发新一轮',async t=>{
   const {team,calls,read}=await trioBoard(t)
   assert.equal(calls.length,0,'joining a room does not call a model')
   await team.request({room,op:'say',body:'检查有没有安全漏洞'});await settle()
   assert.deepEqual(calls.map(c=>[c.p.who,c.board.assigned]),[['claude',true]])
   calls[0].resolve({op:'say',body:'没有'});await settle();await team.tick();await settle()
   assert.equal(calls.length,1)
   await team.request({room,op:'say',body:'大家补充一下'});await settle()
   assert.equal(calls.length,4)
   for(const c of calls.slice(1))c.resolve({op:'say',body:c.p.who})
   await settle();await team.tick();await settle()
   assert.equal(calls.length,4,'answers from other members are not a new question')
   assert.equal(read(room).events.length,6)
 })

 test('未点名的成员失败时由下一位接手，点名的不替换',async t=>{
   const failed=[]
   const {team,peer,read}=await trioBoard(t,async p=>{
     if(p.who!=='codex'){failed.push(p.who);throw Error('登录已失效')}
     return {op:'say',body:'接手'}
   })
   await team.request({room,op:'say',body:'检查有没有安全漏洞'});await settle()
   assert.deepEqual(failed,['claude'])
   assert.equal(peer(room,'claude').health,'failed')
   assert.equal(read(room).events.at(-1).body,'接手')
   await team.request({room,op:'say',body:'@gemini 你怎么看'});await settle()
   assert.deepEqual(failed,['claude','gemini'])
   assert.equal(read(room).events.at(-1).who,'用户')
 })

 test('一条消息的模型调用总数有上限，包括纠正',async t=>{
   let count=0
   const {team}=await trioBoard(t,async()=>{count++;throw Object.assign(Error('不合规'),{protocol:true})})
   await team.request({room,op:'say',body:'检查有没有安全漏洞'});await settle();await team.tick();await settle()
   assert.equal(count,4)
 })

 test('新成员不读取加入之前的讨论',async t=>{
   const {team,calls,read,peer}=teamBoard(t)
   for(let i=0;i<3;i++)read(room,0,{who:'用户',op:'say',body:'旧消息'+i})
   await team.request({room,op:'read',action:'start',member:'claude'})
   await team.request({room,op:'say',body:'新问题'});await settle()
   assert.equal(calls.length,1)
   assert.deepEqual(discussionData(peer(room),calls[0].board).events.map(e=>e.body),['新问题'])
 })

 test('自动组队只使用已登录的入口，按长处分配角色',async t=>{
   const out={claude:'{"loggedIn":true}',codex:'Logged in',agy:'Gemini Models\tWeekly Limit Remaining\t35%'}
   const probe=(names,extra={})=>discover([],{run:async name=>{if(!names.includes(name))throw Error('missing');return out[name]},
     models:async()=>({ids:['claude-opus-5-5','gemini-pro-orchestrator','gemini-4-neon','gemini-4-carbon','gemini-4-carbon-high'],efforts:{'gemini-4-neon':['low','medium'],'gemini-4-carbon':['low','medium','high'],'gemini-4-carbon-high':[]}}),oauth:()=>false,...extra})
   const all=await probe(['claude','codex','agy'])
   assert.deepEqual(formTeam(all).map(m=>[m.member,m.role,m.model,m.effort]),[['claude','architect','','auto'],['codex','engineer','','auto'],['gemini','recorder','gemini-4-carbon','medium']])
   assert.deepEqual(formTeam(await probe(['claude'])).map(m=>[m.member,m.role]),[['claude','architect'],['claude-2','auditor']])
   assert.deepEqual(formTeam(await probe(['claude','codex'],{oauth:()=>true})).map(m=>m.provider),['claude','codex'],'one account per company')
   assert.deepEqual(formTeam(all,[{who:'c',runtime:'claude'},{who:'d',runtime:'codex'}]).map(m=>m.member),['gemini'])
   assert.equal(pickGemini({ids:['claude-opus-5-5']}),undefined)
   assert.deepEqual(await probe([]),[])

   let found=all
   const {team,peer,calls}=teamBoard(t,undefined,{discover:async()=>found})
   const form=()=>team.request({room,op:'read',action:'team-auto'})
   assert.deepEqual((await form()).peers.map(p=>p.who),['claude','codex','gemini'])
   assert.equal(peer(room,'gemini').effort,'medium')
   await settle();assert.equal(calls.length,0)
   await assert.rejects(form(),/都已在团队中/)
   found=[]
   await assert.rejects(team.request({room:'empty',op:'read',action:'team-auto'}),/请先在终端登录/)
 })
}
