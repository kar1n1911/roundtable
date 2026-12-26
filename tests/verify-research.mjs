import assert from 'node:assert/strict'
import {test} from 'node:test'
import {execFile} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {mkdtempSync,realpathSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setImmediate as flush,setTimeout as delay} from 'node:timers/promises'
import {manager} from '../src/team/team.mjs'
import {act,publishResearch,reports} from '../src/core.mjs'
import {research,researchDraft,view} from '../src/research/research.mjs'
import {resolveContinuation} from '../src/research/continuation.mjs'
import {workflowStore} from '../src/research/workflows.mjs'
import {extractMaterial,materialReader,validateMaterials} from '../src/research/materials.mjs'
import {resolveCommand,searchPath} from '../src/platform.mjs'
import {fitHistory} from '../src/research/research-budget.mjs'
import {cliTimeout} from '../src/runtime/runtime.mjs'
import {writeDocx} from './fixtures.mjs'

function workspace(t,{keepHome=false,drain}={}){
 const dir=realpathSync(mkdtempSync(join(tmpdir(),'rt-research-')))
 const previous={HOME:process.env.HOME,USERPROFILE:process.env.USERPROFILE}
 t.after(async()=>{
   try{await drain?.()}finally{
     for(const [key,value] of Object.entries(previous)){
       if(value===undefined)delete process.env[key]
       else process.env[key]=value
     }
     rmSync(dir,{recursive:true,force:true,maxRetries:5})
   }
 })
 if(!keepHome)process.env.HOME=process.env.USERPROFILE=dir
 return dir
}

function memoryStorage(store=new Map()){
 return {get:k=>structuredClone(store.get(k)),set:(k,v)=>store.set(k,structuredClone(v))}
}

function board(dir){
 return (room,after=0,input={})=>act({who:'用户',...input,room,after},dir)
}

function capture(calls){
 return (p,system,input,signal)=>new Promise((resolve,reject)=>calls.push({p,system,input:JSON.parse(input),signal,resolve,reject}))
}

async function researchTeam(t){
 let m
 const dir=workspace(t,{drain:()=>m?.drain()}),storage=memoryStorage(),calls=[],read=board(dir)
 function create(){
  return manager({storage},read,()=>{throw Error('unexpected ordinary action')},async p=>p.model,{
   publish:(...args)=>{publishResearch(...args,dir);publishResearch(...args,dir)},
   invoke:capture(calls)
  })
 }
 m=create()
 const ask=(action='',member='',body='',room='demo')=>m.request({room,op:'read',action,member,body})
 const start=()=>m.request({room:'demo',op:'read',action:'research',body:'same problem',participants:['chatgpt','codex','claude']})
 for(const who of ['chatgpt','codex','claude']){
   await ask('start',who)
   storage.set('memory/demo/'+who,[{text:'PRIVATE NOTE'}])
 }
 return {dir,storage,calls,read,ask,start,restart:async()=>{
   await m.drain()
   m=create();await m.tick()
 },get team(){return m}}
}

test('isolated inputs, sealed submissions, restart, retry, atomic reveal, anonymous peer reviews, dispute, consensus, cancellation',async t=>{
 const {dir,calls,read,ask,start,storage,restart}=await researchTeam(t)
 await start();await flush()
 assert.equal(calls.length,3)
 for(const x of calls)assert.deepEqual(x.input,{question:'same problem'})
 const [a,b,c]=calls.splice(0)
 a.resolve('SEALED '+a.p.who);b.reject(Error('SECRET ERROR'));await flush()
 const partial=await ask()
 assert.ok(!JSON.stringify(partial).includes('SEALED'))
 assert.ok(!JSON.stringify(partial).includes('SECRET ERROR'))
 assert.ok(partial.study.status.find(s=>s.who===b.p.who).reason)
 assert.equal(partial.study.status.find(s=>s.who===b.p.who).state,'需重试')
 assert.equal(read('demo').events.length,0)
 assert.equal(reports('demo',dir).length,0)
 await assert.rejects(start())
 await assert.rejects(ask('pause',a.p.who))
 await restart()
 c.resolve('stale');await flush()
 assert.equal(calls.length,0)
 for(const x of [b,c])await ask('retry-research',x.p.who)
 for(const x of calls.splice(0))x.resolve('SEALED '+x.p.who)
 await flush()
 assert.equal(calls.length,3)
 assert.equal(read('demo').events.length,4)
 assert.equal(reports('demo',dir)[0].documents.length,3)
 assert.equal(reports('other',dir).length,0)
 for(const [i,x] of calls.splice(0).entries()){
   const docs=Object.values(x.input.answer)
   assert.equal(docs.length,2)
   assert.ok(!docs.includes('SEALED '+x.p.who))
   x.resolve(i?'review [OK]':'review [DISPUTE]')
 }
 await flush()
 assert.equal(calls.length,3)
 for(const x of calls.splice(0)){
   assert.equal(Object.keys(x.input.review).length,3)
   x.resolve('verification')
 }
 await flush()
 assert.equal(calls.length,1)
 const editor=calls[0].p.who
 calls.shift().resolve('final')
 await flush()
 assert.equal((await ask()).study.phase,'done')
 assert.deepEqual(reports('demo',dir).map(d=>d.phase),['answer','review','verify','summary'])
 await start();await flush()
 for(const x of calls.splice(0))x.resolve('second')
 await flush()
 for(const x of calls.splice(0))x.resolve('[OK]')
 await flush()
 assert.equal(calls.length,1)
 assert.equal(calls[0].p.who,editor,'the strongest reviewer writes the synthesis')
 calls.shift().resolve('second summary')
 await flush()
 assert.equal(reports('demo',dir).length,7)
 await start();await flush()
 calls.shift().resolve('DO NOT PUBLISH')
 await flush()
 await ask('cancel-research')
 for(const x of calls){assert.ok(x.signal.aborted);x.resolve('late')}
 await flush()
 assert.equal((await ask()).study.phase,'cancelled')
 assert.ok(!JSON.stringify(storage.get('research/v1/demo')).includes('DO NOT PUBLISH'))
 assert.equal(reports('demo',dir).length,7)
})

test('selected seats, bounded material excerpts, cleanup',async t=>{
 const {team:m,calls,ask,storage}=await researchTeam(t)
 const materials=[{name:'study.csv',text:'PRIVATE DATA'+ '证据'.repeat(7800)+'final'}]
 const run=participants=>m.request({room:'demo',op:'read',action:'research',body:'audit',participants,materials,budget:32})
 await assert.rejects(run(['chatgpt','unknown']),/重选/)
 await assert.rejects(run(['claude','claude']),/不同成员/)
 const result=await run(['claude','codex']);await flush()
 assert.deepEqual(result.study.materialNames,['study.csv'])
 assert.ok(!JSON.stringify(result).includes('PRIVATE DATA'))
 assert.deepEqual(calls.map(c=>c.p.who).sort(),['claude','codex'])
 for(const phase of ['answer','review','summary']){
   assert.equal(calls.length,phase==='summary'?1:2)
   for(const c of calls.splice(0)){
     const text=c.input.materials['study.csv']
     assert.ok(text.startsWith('PRIVATE DATA')&&text.includes('节选')&&text.endsWith('final'))
     assert.ok(Buffer.byteLength(JSON.stringify(c.input))<=32768)
     c.resolve('ok [OK]')
   }
   await flush()
 }
 assert.equal((await ask()).study.phase,'done')
 assert.ok(!storage.get('research/v1/demo').materials)
})

test('seats, editor and budget follow from the question when the user names none',async t=>{
 const {team:m,calls,ask,storage}=await researchTeam(t)
 const run=extra=>m.request({room:'demo',op:'read',action:'research',body:'比较两个方案',...extra})
 const {study}=await run();await flush()
 // ChatGPT and Codex belong to one company, so only one of them joins Claude.
 assert.equal(calls.length,2)
 assert.ok(calls.some(c=>c.p.who==='claude'))
 assert.equal(study.editor,'claude')
 assert.equal(study.budget,32)
 assert.match(study.staffing,/按分析类问题选择/)
 await ask('cancel-research')
 const large=await run({materials:[{name:'a.txt',text:'x'.repeat(40000)}]})
 assert.equal(large.study.budget,64)
 await ask('cancel-research')
 const workflow={name:'写作',brief:'写',requirement:'无',output:'文',minFiles:0,mode:'quick',participants:[],budget:0,recover:true}
 const written=await run({workflow})
 assert.match(written.study.staffing,/按写作类问题选择/)
 assert.equal(written.study.recover,true)
 await ask('cancel-research')
 // A client cannot pass off its own explanation, and a saved team still has to match.
 assert.doesNotMatch((await run({staffing:{editor:'codex',text:'forged'}})).study.staffing,/forged/)
 await ask('cancel-research')
 await assert.rejects(run({workflow:{...workflow,participants:['claude','codex']}}),/席位不一致/)
 for(const p of ['codex','chatgpt'])await ask('pause',p)
 await assert.rejects(run(),/至少两位/)
 assert.equal(storage.get('research/v1/demo').phase,'cancelled')
})

const live=process.argv.includes('--live')
test('continuation: source isolation, selected publication, new round, budget, provenance, immutable parent and result',async t=>{
 // Live acceptance needs the caller's CLI configuration.
 const dir=workspace(t,{keepHome:live}),room='acceptance',round=randomUUID()
 const storage=new Map(),participants=['codex','claude'],token=randomUUID().slice(0,8)
 const read=board(dir)
 const lookup=(room,_,id)=>reports(room,dir,id)
 const source={round,phase:'summary',kind:'ask'}
 const workflow={name:'验收',mode:'quick',budget:32,recover:false,brief:'只使用公开材料中的记录，不调用任何工具。',requirement:'仅使用上轮综合报告。',output:'严格按这一行中文格式输出，替换括号中的值：编号（原始编号），合计（第一批）+（第二批）=（总数）条，未经交叉审查。不要加其他文字。',minFiles:0,participants}
 const calls=[]
 const team=manager({storage:memoryStorage(storage)},read,undefined,undefined,{
  reports:lookup,publish:(r,p,d)=>publishResearch(r,p,d,dir),
  invoke:async(p,s,json,...rest)=>{
    calls.push({p:p.who,json})
    return live?researchDraft(p,s,json,...rest):token+' 17+26=43'
  }
 })
 try{
  read(room)
  const original={id:round,room,question:'合成数据，两次独立采集分别有多少条有效记录？',people:[{who:'first'},{who:'second'}]}
  publishResearch(original,'answer',{first:'EXCLUDED DRAFT',second:'EXCLUDED DRAFT'},dir)
  publishResearch(original,'summary',{first:'编号 '+token+'。第一批 17 条。'+(live?'':'背景材料'.repeat(5000))+'第二批 26 条。'},dir)
  const before=lookup(room,null,round)
  for(const kind of ['ask','experiment','review','revise'])assert.ok(resolveContinuation(room,{...source,kind},'测试',lookup).prior['summary A'].includes(token))
  assert.throws(()=>resolveContinuation('unrelated',source,'测试',lookup),/本房间/)
  assert.throws(()=>resolveContinuation(room,{...source,phase:'verify'},'测试',lookup),/公开/)
  assert.throws(()=>resolveContinuation(room,source,'',lookup),/追问/)
  const request=x=>team.request({room,op:'read',...x})
  storage.set('members-v3',participants.map(who=>({room,who,runtime:who,provider:who,role:who==='claude'?'recorder':'researcher',model:'',cursor:read(room).cursor,paused:false,force:false,credit:0})))
  const result=await request({action:'research',body:'上轮两批有效记录共有多少条？请给出报告中的编号。',workflow,participants,continuation:{...source,prior:'FORGED'}})
  const id=result.study.round
  assert.notEqual(id,round)
  for(let i=0;i<3300;i++){
    const r=storage.get('research/v1/'+room)
    if(r.phase==='done')break
    if(Object.keys(r.errors).length)throw Error(JSON.stringify(r.errors))
    await delay(100)
  }
  const state=storage.get('research/v1/'+room)
  assert.equal(state.phase,'done')
  assert.equal(state.prior,undefined)
  assert.equal(calls.length,3)
  for(const {json} of calls){
    assert.ok(Buffer.byteLength(json)<=32768)
    assert.ok(!json.includes('EXCLUDED')&&!json.includes('FORGED'))
    const text=JSON.parse(json).prior['summary A']
    assert.ok(text.includes(token)&&text.includes('26'))
    if(!live)assert.ok(text.includes('节选'))
  }
  assert.deepEqual(lookup(room,null,round),before)
  const next=lookup(room,null,id)
  assert.deepEqual(next.map(x=>x.phase),['answer','summary'])
  for(const entry of next)assert.deepEqual(entry.source,source)
  const final=next.at(-1).documents[0].body
  console.log(live?'LIVE':'MOCK',calls.map(c=>c.p),{length:final.length,lines:final.split('\n').length})
  assert.ok(final.length<=150&&!final.includes('\n')&&final.includes('17')&&final.includes('26'))
  assert.ok(final.includes(token)&&final.includes('43'))
  if(live){
    console.log({chinese:/[一-鿿]/.test(final),english:/[a-zA-Z]{5}/.test(final.replaceAll(token,'')),math:/17\s*[+＋]\s*26\s*[=＝]\s*43/.test(final)})
    assert.ok(/[一-鿿]/.test(final)&&!/[a-zA-Z]{5}/.test(final.replaceAll(token,''))&&/17\s*[+＋]\s*26\s*[=＝]\s*43/.test(final),'验收需要中文单行算式，且不得包含英文说明')
  }
 }finally{await team.drain()}
})

test('workflows: room isolation, save/update/delete, material gate, selected seats, frozen workflow and three stage policies',async t=>{
 workspace(t)
 const storage=memoryStorage()
 const templates=workflowStore(storage)
 const room='demo',participants=['codex','claude']
 const list=()=>templates({room,action:'list'}).items
 assert.equal(list().length,4)
 const paper={...list()[0],participants}
 const value={...paper,name:'我的审阅',materials:['secret'],body:'private',budget:32,recover:false}
 const saved=templates({room,action:'save',value}).items[0]
 assert.equal(saved.builtin,false)
 assert.equal(templates({room:'other',action:'list'}).items.length,4)
 assert.ok(!JSON.stringify(saved).includes('secret')&&!JSON.stringify(saved).includes('private'))
 assert.throws(()=>templates({room,action:'save',value}),/已存在/)
 assert.throws(()=>templates({room,action:'delete',id:paper.id}),/无法/)
 assert.throws(()=>templates({room,action:'save',value:{...value,mode:'bad'}}),/阶段/)
 const updated=templates({room,action:'save',value:{...value,mode:'quick'},id:saved.id}).items[0]
 assert.equal(updated.mode,'quick')
 assert.equal(updated.id,saved.id)
 const calls=[],published=[]
 const m=manager({storage},()=>({room,cursor:0,events:[],tasks:[]}),()=>{throw Error('unexpected ordinary call')},async p=>p.model,{
  publish:(_,stage)=>published.push(stage),
  invoke:capture(calls)
 })
 const request=x=>m.request({room,op:'read',...x})
 const run=(workflow,materials=[])=>request({action:'research',body:'',participants,workflow,materials})
 try{
  for(const member of [...participants,'chatgpt'])await request({action:'start',member})
  await assert.rejects(run(paper),/至少需要/)
  await assert.rejects(run({...paper,participants:['codex','chatgpt']}),/不一致/)
  assert.equal(calls.length,0)
  for(const [mode,expected] of [['quick',['answer','summary']],['full',['answer','review','verify','summary']],['auto',['answer','review','summary']]]){
    const start=await run({...updated,mode},[{name:'paper.md',text:'data'}]);await flush()
    assert.equal(start.study.budget,32)
    assert.equal(start.study.recover,false)
    assert.equal(start.study.workflow.mode,mode)
    if(mode==='quick')templates({room,action:'delete',id:saved.id})
    for(const stage of expected){
      assert.equal((await request({})).study.phase,stage)
      assert.equal(calls.length,stage==='summary'?1:2)
      for(const c of calls.splice(0)){
        assert.ok(participants.includes(c.p.who))
        assert.ok(c.input.question.includes(value.output)&&c.input.question.includes(value.brief))
        assert.ok(!c.system.includes(value.output))
        c.resolve('ok [OK]')
      }
      await flush()
    }
    assert.deepEqual(published.splice(0),expected)
    assert.equal((await request({})).study.phase,'done')
  }
  assert.equal(list().length,4)
 }finally{await m.drain()}
})

function wordSample(format){
 const [file,args]=resolveCommand('textutil',['-convert',format,'-format','txt','-stdin','-stdout','-encoding','UTF-8'],searchPath())
 return new Promise((resolve,reject)=>{
   const child=execFile(file,args,{windowsHide:true,encoding:'buffer',timeout:15000},(error,stdout)=>error?reject(error):resolve(stdout))
   child.stdin.on('error',reject)
   child.stdin.end('研究结果 test')
 })
}

test('materials: material chunks, limits, text excerpts, invalid input and Word extraction',async t=>{
 workspace(t)
 const read=materialReader()
 const data=Buffer.from('实验结果\na,b\n'+'1,2\n'.repeat(16000)+'end')
 const send=(offset,last)=>read({id:'demo',name:'test.csv',offset,last,chunk:data.subarray(offset,offset+49152).toString('base64')})
 assert.deepEqual(await send(0,false),{})
 await assert.rejects(send(12,true),/过期/)
 const {file}=await send(49152,true)
 assert.ok(file.clipped&&file.text.startsWith('实验结果')&&file.text.endsWith('end'))
 assert.throws(()=>validateMaterials([file,file]),/重名/)
 assert.throws(()=>validateMaterials([{name:'../secret',text:'demo'}]),/无效/)
 assert.throws(()=>validateMaterials([{name:'test',text:'a'.repeat(200000)}]),/超过/)
 await assert.rejects(extractMaterial('bad.pdf',Buffer.from('hello')),/不符/)
 await assert.rejects(extractMaterial('a.bin',Buffer.from([0,5])),/可读文字/)
 // .docx is read in JavaScript everywhere. Legacy .doc needs macOS textutil.
 assert.equal((await extractMaterial('sample.docx',writeDocx('研究结果 test\n第二段\t&<>'))).text,'研究结果 test\n第二段\t&<>')
 if(process.platform==='darwin'){
  for(const format of ['doc','docx']){
    const binary=await wordSample(format)
    assert.equal((await extractMaterial('sample.'+format,binary)).text,'研究结果 test')
  }
 }else await assert.rejects(extractMaterial('old.doc',Buffer.from('d0cf11e0a1b11ae1'+'00'.repeat(64),'hex')),/docx/)
 await assert.rejects(extractMaterial('broken.docx',Buffer.from('504b030400000000','hex')),/无法提取/)
})

test('research preserves model guidance and sanitizes other CLI failures',async t=>{
 const cases=[
   ['codex','x','模型 x 不可用，请在成员页更换模型'],
   ['claude','','claude 默认模型不可用，请在成员页指定模型'],
   ['agy','v429','模型 v429 不可用，请在成员页更换模型'],
   ['other','','agy 调用失败，请检查本机登录、模型和权限','客户端调用失败，请检查模型和登录'],
   ['raw','','SECRET 模型 x 不可用，请在成员页更换模型','调用失败，请检查服务状态']
 ]
 const seats=cases.map(([who,model])=>({who,model,runtime:who==='codex'||who==='claude'?who:'agy',role:'reviewer'}))
 const calls=[]
 const job=research(memoryStorage(),fn=>fn(),assert.fail,capture(calls))
 t.after(()=>job.close())
 await job.control('test','research','proof',seats,'',{budget:32})
 await flush()
 for(const [who,,message,expected=message] of cases){
   calls.find(c=>c.p.who===who).reject(Error(message))
   await flush()
   const status=view(await job.get('test')).status.find(s=>s.who===who)
   assert.equal(status.reason,expected)
   assert.equal(status.state,'需重试')
 }
})

test('research sees delivered work that is not merged yet',async t=>{
 const calls=[],seats=['one','two'].map(who=>({who,role:'reviewer',runtime:'claude'}))
 let last={goal:'改 slug',note:'尚未合入',diff:'+new code'}
 const job=research(memoryStorage(),fn=>fn(),()=>{},capture(calls),()=>null,async()=>last)
 t.after(()=>job.close())
 await job.control('a','research','合理吗',seats,'',{budget:32})
 await flush()
 assert.deepEqual(calls[0].input.delivery,{目标:'改 slug',说明:'尚未合入',改动:'+new code'})
 await job.control('a','cancel-research')
 assert.equal('delivery' in await job.get('a'),false)
 last=undefined;calls.length=0
 await job.control('b','research','合理吗',seats,'',{budget:32})
 await flush()
 assert.equal('delivery' in calls[0].input,false)
})

test('a seat that runs out of time gets ten minutes, one narrower retry, and the same advice on a manual retry',async t=>{
 workspace(t)
 const storage=memoryStorage()
 const seats=['one','two'].map(who=>({who,role:'reviewer',runtime:'claude'}))
 const calls=[],clock=Date.now
 let now=clock()
 const job=research(storage,fn=>fn(),()=>{},(p,system)=>new Promise((resolve,reject)=>calls.push({p,system,resolve,reject})))
 const state=async who=>view(await job.get('test')).status.find(x=>x.who===who)
 const late=async q=>{q.reject(Object.assign(Error('claude 超时'),{code:'TIMEOUT'}));await flush()}
 try{
  Date.now=()=>now
  await job.control('test','research','审计全部结果目录',seats,'',{budget:32});await flush()
  const [slow]=calls.splice(0),who=slow.p.who
  assert.equal(cliTimeout(process.cwd(),'read',{},slow.p.timeout),600000)
  assert.ok(!slow.system.includes('上次未能在时限内交稿'))
  await late(slow)
  assert.equal((await state(who)).state,'等待重试')
  now+=5000;await job.advance(await job.get('test'));await flush()
  assert.ok(calls[0].system.includes('上次未能在时限内交稿'))
  await late(calls.shift())
  assert.equal((await state(who)).state,'需重试')
  now+=60000;await job.advance(await job.get('test'));await flush()
  assert.equal(calls.length,0)
  await job.control('test','retry-research','',seats,who);await flush()
  assert.ok(calls[0].system.includes('上次未能在时限内交稿'))
 }finally{Date.now=clock;job.close()}
})

test('recovery: bounded retries, restart, sealed barriers, budget, skip disclosure and cancellation',async t=>{
 workspace(t)
 const storage=memoryStorage()
 const seats=['one','two','three'].map(who=>({who,role:'reviewer',runtime:'claude'}))
 const requests=[],published=[]
 let now=Date.now(),clock=Date.now
 const make=()=>research(storage,fn=>fn(),(r,phase,docs)=>published.push([phase,structuredClone(docs)]),
  (p,system,input,signal)=>new Promise((resolve,reject)=>requests.push({p,input,signal,resolve,reject})))
 let job=make()
 const get=()=>job.get('test')
 const tick=async()=>{await job.advance(await get());await flush()}
 const start=async(recover=true)=>{await job.control('test','research','proof',seats,'',{budget:32,recover});await flush()}
 const finish=async(q,text)=>{q.resolve(text);await flush()}
 try{
  Date.now=()=>now
  const huge='头😀"'.repeat(5000)+'[DISPUTE]'
  const input={question:'keep',review:{A:huge,B:'short',C:huge}}
  assert.equal(fitHistory(input,2000),2)
  assert.ok(Buffer.byteLength(JSON.stringify(input))<=2000)
  assert.ok(input.review.A.endsWith('[DISPUTE]')&&input.review.C.startsWith('头'))
  assert.equal(input.review.B,'short')
  await start()
  const [a,b,c]=requests.splice(0)
  await finish(a,huge)
  b.reject(Error('HTTP 429 SECRET'))
  await flush()
  assert.equal(view(await get()).status.find(x=>x.who===b.p.who).retryIn,30)
  assert.ok(!JSON.stringify(view(await get())).includes('SECRET'))
  job.close();job=make();await tick()
  assert.equal(requests.length,0)
  now+=5000;await tick()
  assert.equal(requests[0].p.who,c.p.who)
  await finish(c,'stale')
  await finish(requests.shift(),'new')
  now+=25000;await tick()
  assert.equal(requests[0].p.who,b.p.who)
  requests.shift().reject(Error('fetch failed'));await flush()
  now+=9000;await tick()
  requests.shift().reject(Error('fetch failed'));await flush()
  assert.equal(published.length,0)
  assert.equal(view(await get()).status.find(x=>x.who===b.p.who).state,'需重试')
  await assert.rejects(job.control('test','skip-research','',seats,b.p.who,{round:'old'}))
  await job.control('test','skip-research','',seats,b.p.who,{round:(await get()).id});await flush()
  assert.equal(published[0][1][a.p.who],huge)
  assert.equal(published[0][1][c.p.who],'new')
  assert.equal(requests.length,2)
  for(const q of requests.splice(0)){
    assert.ok(Buffer.byteLength(q.input)<=32768)
    await finish(q,'[OK]')
  }
  assert.equal(requests.length,1)
  await finish(requests.shift(),'summary')
  const result=view(await get())
  assert.equal(result.phase,'done')
  assert.equal(result.progress.length,3)
  assert.match(Object.values(published.at(-1)[1])[0],/覆盖不完整/)
  await start(false)
  requests[0].reject(Error('网络中断'));await flush()
  now+=90000;await tick()
  assert.equal(requests.length,3)
  await job.control('test','cancel-research','',seats)
  assert.equal(view(await get()).phase,'cancelled')
 }finally{Date.now=clock;job.close()}
})
