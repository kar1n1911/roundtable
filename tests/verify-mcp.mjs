import test,{after,before,describe} from 'node:test'
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {realpathSync,copyFileSync,existsSync,mkdtempSync,mkdirSync,readFileSync,symlinkSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {basename,delimiter,join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {promisify} from 'node:util'
import {resolveCommand,searchPath} from '../src/platform.mjs'
import {fakeCli,removeTree,waitExit} from './fixtures.mjs'

const execFileAsync=promisify(execFile)
// The published manifest cannot carry machine paths, and Orca passes command and
// args to agents verbatim. The portable entry finds the installed copy at run time.
const here=fileURLToPath(new URL('..',import.meta.url))
const portable=JSON.parse(readFileSync(join(here,'src/mcp-portable.json'),'utf8'))
const manifest=JSON.parse(readFileSync(join(here,'orca-plugin.json'),'utf8'))

function temporaryHome(){
 const dir=mkdtempSync(join(tmpdir(),'rt-mcp-'))
 const env={HOME:dir,USERPROFILE:dir,PATH:dir+delimiter+process.env.PATH,
   ...(process.platform==='win32'?{LOCALAPPDATA:join(dir,'AppData','Local')}:{XDG_DATA_HOME:undefined})}
 const previous=Object.keys(env).map(k=>[k,process.env[k]])
 function apply(entries){
   for(const [k,v] of entries){
     if(v===undefined)delete process.env[k]
     else process.env[k]=v
   }
 }
 apply(Object.entries(env))
 return {dir,async restore(){
   apply(previous)
   await removeTree(dir)
 }}
}

async function rpc(name,args={},fail=false,cwd=here){
 const request={id:1,jsonrpc:'2.0',method:name?'tools/call':'tools/list',params:{name,arguments:args}}
 const child=execFileAsync(process.execPath,[join(here,'mcp.mjs')],{cwd,timeout:60000,windowsHide:true})
 child.child.stdin.end(JSON.stringify(request)+'\n')
 const res=JSON.parse((await child).stdout).result
 if(!name)return res.tools.map(t=>t.name)
 assert.equal(!!res.isError,fail,res.content[0].text)
 return fail?res.content[0].text:JSON.parse(res.content[0].text)
}

// Keep the same team and round history across the successive RPCs.
describe('MCP 团队工具',{concurrency:false},()=>{
 const room='test',resume=['one','two'],ask={room,who:'Tester',body:'hello'}
 let home,b,round
 before(async()=>{
   home=temporaryHome()
   const {dir}=home
   const {bus,root}=await import('../src/bus.mjs?team-tools')
   assert.equal(root,join(dir,'.orca-roundtable'))
   b=bus()
   fakeCli(dir,'claude',`let data=''
for await(const chunk of process.stdin)data+=chunk
const x=JSON.parse(data)
if(x.op==='plan')console.log(JSON.stringify({goal:x.goal,constraints:'',coordinator:'',tasks:[{id:'T1',title:'加一行',owner:'',inputs:[],files:['a.txt'],deps:[],acceptance:'有第二行'}]}))
else if(x.goal)console.log('<roundtable-final>plan</roundtable-final>')
else if(x.question){
 // The 'second' study is cancelled mid-flight, so it must outlast slow CI machines.
 await new Promise(resolve=>setTimeout(resolve,JSON.stringify(x.question).includes('second')?20000:300))
 console.log('preamble <roundtable-final>'+(x.review?'complete summary':x.answer?'correct [OK]':'hidden draft')+'</roundtable-final>')
}else console.log(JSON.stringify(x.events.at(-1)?.who==='Tester'?{op:'say',body:'reply'}:{op:'pass'}))
`)
 })
 after(async()=>{
   try{
     if(b?.online()){
       const pid=b.get('pid')
       await b.send({stop:true})
       for(let i=0;i<60&&b.online();i++)await delay(100)
       await waitExit(pid)
     }
   }finally{
     try{b?.db.close()}finally{await home?.restore()}
   }
 })

 test('工具发现、离线团队列表与状态错误',async()=>{
   assert.deepEqual(await rpc(),['goal','wait_result','plan_revise','delivery_status','ask_team','research','team_status','list_teams','research_control','roundtable'])
   assert.equal((await rpc('list_teams')).online,false)
   await rpc('team_status',{room},true)
 })

 test('暂停导入、权限和身份拒绝、显式恢复、额度与提问轮次隔离',async()=>{
   await b.start()
   const json=JSON.stringify({name:'Test',version:1,members:resume.map(who=>({who,provider:'claude',role:'analyst'}))})
   await b.send({room,op:'read',action:'team-import',teamMode:'paused',json})
   assert.deepEqual((await rpc('list_teams')).teams,[{room,project:'',active:0,total:2}])
   for(const changes of [{},{resume:['missing']},{resume,who:'one'},{resume,permission:'full'},{resume,action:'plan-approve'}])await rpc('ask_team',{...ask,...changes},true)
   assert.ok((await rpc('team_status',{room})).members.every(p=>p.excluded&&p.health==='ok'&&p.paused))
   const first=await rpc('ask_team',{...ask,resume:['one']})
   const answer=await rpc('wait_result',{room,round:first.round,seconds:5})
   assert.equal(answer.status,'done')
   assert.equal(answer.answers[0].body,'reply')
   const second=await rpc('ask_team',ask)
   assert.equal((await rpc('wait_result',{room,round:second.round,seconds:5})).status,'done')
   await rpc('wait_result',{room,round:first.round},true)
   const third=await rpc('ask_team',ask)
   assert.equal((await rpc('wait_result',{room,round:third.round,seconds:5})).answers[0].who,'one')
 })

 test('研究人数校验、隐藏草稿、并发与跨房间拒绝、完成汇总',async()=>{
   await rpc('research',{room,body:'test'},true)
   round=(await rpc('research',{room,body:'study',resume:['two']})).round
   const pending=await rpc('wait_result',{room,round,seconds:0})
   assert.equal(pending.status,'pending')
   assert.ok(!JSON.stringify(pending).includes('hidden draft'))
   await rpc('ask_team',ask,true)
   await rpc('wait_result',{room:'wrong',round},true)
   const result=await rpc('wait_result',{room,round,seconds:6})
   assert.equal(result.status,'done')
   assert.equal(result.summary,'complete summary')
 })

 test('按项目运行、预算、全员恢复、归档查询与按轮次取消',async()=>{
   const {dir}=home
   await b.send({room,op:'read',action:'pause',member:'two'})
   b.set('project/'+room,{path:dir})
   const project=basename(dir)
   await rpc('research',{project,body:'test',budget:1},true)
   const fresh=await rpc('research',{project,body:'second',all:true,budget:32})
   assert.equal(fresh.members.length,2)
   assert.equal((await rpc('wait_result',{room,seconds:0})).round,fresh.round)
   assert.equal((await rpc('wait_result',{room,round})).archived,true)
   await rpc('research_control',{room,round,operation:'cancel'},true)
   await rpc('research_control',{room,round:fresh.round,operation:'cancel'})
   assert.equal((await rpc('wait_result',{room})).status,'cancelled')
 })

 test('目标直接生成当前项目的计划，等用户批准，未经同意不替换',async()=>{
   const {projectRoomId}=await import('../src/projects.mjs')
   const repo=realpathSync(mkdtempSync(join(home.dir,'repo-'))),sub=join(repo,'src')
   const git=(...args)=>execFileAsync('git',['-c','user.name=t','-c','user.email=t@localhost',...args],{cwd:repo,windowsHide:true})
   mkdirSync(sub);writeFileSync(join(repo,'a.txt'),'one\n')
   await git('init','-q');await git('add','.');await git('commit','-qm','init')
   const room=projectRoomId(repo)
   // Reading never registers a project.
   assert.match(await rpc('wait_result',{},true,sub),/先用 goal/)
   assert.equal(b.get('project/'+room),null)
   const json=JSON.stringify({name:'Test',version:1,members:['p1','p2'].map(who=>({who,provider:'claude',role:'analyst'}))})
   await b.send({room,op:'read',action:'team-import',teamMode:'start',json})
   const given=await rpc('goal',{goal:'给 a.txt 加一行'},false,sub)
   assert.deepEqual([given.kind,given.room,given.round],['plan',room,'plan-1'])
   assert.equal(b.get('project/'+room).path,repo)
   const draft=await rpc('wait_result',{seconds:30},false,sub)
   assert.equal(draft.status,'needs_approval')
   assert.deepEqual(draft.plan.tasks.map(t=>[t.id,t.files]),[['T1',['a.txt']]])
   assert.match(draft.next,/Only the user can approve/)
   assert.match(await rpc('goal',{goal:'换一个目标',kind:'plan'},true,sub),/v1 正在等用户批准/)
   assert.equal(b.get('plan/'+room).version,1)
   assert.deepEqual((await rpc('team_status',{},false,sub)).plan,{round:'plan-1',status:'needs_approval',goal:'给 a.txt 加一行',done:0,total:1})
   const second=await rpc('goal',{goal:'换一个目标',kind:'plan',replace:true},false,sub)
   assert.equal(second.round,'plan-2')
   assert.equal((await rpc('wait_result',{round:'plan-1',seconds:0},false,sub)).plan.goal,'给 a.txt 加一行')
   await rpc('wait_result',{round:second.round,seconds:30},false,sub)
   await rpc('goal',{goal:'x',approve:true},true,sub)
   // Feedback redrafts the plan. Approving, deciding and merging stay on the plan page.
   assert.equal((await rpc('delivery_status',{room,round:second.round})).state,'none')
   assert.match(await rpc('plan_revise',{room,round:'plan-1',change:'补测试'},true),/计划版本已变化/)
   await rpc('plan_revise',{room,round:second.round,change:' '},true)
   const revised=await rpc('plan_revise',{round:second.round,change:'补测试'},false,sub)
   assert.equal(revised.round,'plan-3')
   const v3=await rpc('wait_result',{room,round:'plan-3',seconds:30})
   assert.deepEqual([v3.status,v3.plan.idea],['needs_approval','换一个目标'])
   b.set('plan/'+room,{...b.get('plan/'+room),status:'cancelled'})
   assert.match(await rpc('plan_revise',{room,round:'plan-3',change:'补测试'},true),/等待批准/)
 })

 test('计划结果只给调用方能用的内容',async()=>{
   const {planBrief}=await import('../src/team/team-tools.mjs')
   const task={id:'T1',title:'改',files:['a'],inputs:[],deps:[],acceptance:'ok',checks:[{name:'能用',expect:'new',script:'SECRET'}],feedback:'LOG'}
   const x={version:3,status:'running',spec:{plan:{goal:'g',tasks:[task]}},tasks:[{...task,state:'working',worker:'one'}]}
   assert.equal(planBrief(x).status,'pending')
   assert.doesNotMatch(JSON.stringify(planBrief(x)),/SECRET|LOG/)
   const stuck=planBrief({...x,status:'blocked',tasks:[{...task,state:'blocked',decide:true,question:'再试？'}]})
   assert.deepEqual([stuck.status,stuck.plan.tasks[0].question],['needs_decision','再试？'])
   const done=planBrief({...x,status:'done',branch:{name:'roundtable/plan-v3',commit:'c'},messages:[{kind:'消息',to:'全员',from:'one',body:'留意'},{kind:'审查',to:'one',from:'two',body:'通过'}],tasks:[{...task,state:'integrated'}]})
   assert.deepEqual([done.status,done.plan.branch,done.plan.reminders],['done','roundtable/plan-v3',['one：留意']])
 })

 test('看板快照截短长消息，按游标读取原文',async()=>{
   const {act}=await import('../src/core.mjs')
   act({room:'board',who:'one',op:'say',body:'长'.repeat(1000)})
   const cut=await rpc('roundtable',{room:'board',who:'two',op:'read'})
   assert.equal(cut.events[0].body.length,401)
   act({room:'board',who:'one',op:'say',body:'后'.repeat(1000)})
   const full=await rpc('roundtable',{room:'board',who:'two',op:'read',after:cut.cursor})
   assert.equal(full.events[0].body.length,1000)
 })
})

test('跨平台 MCP 清单和内置工作室入口',()=>{
 // Orca hands the same entry to agents on macOS, Linux and Windows; Node is the common runtime.
 assert.equal(portable.command,'node')
 for(const arg of portable.args){
  assert.ok(arg.length<=4096&&!/[\0\r\n]/.test(arg))
  // Claude Code expands ${VAR} in MCP configs. Keep expansion to the shell.
  assert.ok(!arg.includes('${'))
 }
 const declared=manifest.contributes.mcpServers
 if(declared?.[0]?.command==='node')assert.deepEqual(declared,[portable])
 else assert.deepEqual(declared?.[0]?.args,[join(here,'mcp.mjs')],'Run node configure.mjs or check the clean filter')

 // The studio always opens the bundled main.roundtable. Orca's untitled-file entry would
 // only scatter empty .roundtable files through projects.
 assert.equal(manifest.contributes.newFiles,undefined)
 assert.ok(existsSync(join(here,'main.roundtable')))
})

test('本机路径只写入被忽略的文件，公开版为空',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'rt-configure-'))
 t.after(()=>removeTree(dir))
 mkdirSync(join(dir,'src'))
 for(const f of ['configure.mjs','orca-plugin.json','src/paths.mjs','src/platform.mjs'])copyFileSync(join(here,f),join(dir,f))
 const source=readFileSync(join(dir,'src/paths.mjs'),'utf8'),url=pathToFileURL(join(dir,'src/paths.mjs')).href
 const published=await import(url+'?published')
 assert.deepEqual([published.nodePath,published.servicePath],['',''])
 await execFileAsync(process.execPath,[join(dir,'configure.mjs')],{windowsHide:true})
 const local=await import(url+'?configured')
 assert.equal(realpathSync(local.nodePath),realpathSync(process.execPath))
 assert.equal(basename(local.servicePath),'background.mjs')
 writeFileSync(join(dir,'src/paths.local.json'),JSON.stringify({nodePath:join(dir,'removed-by-upgrade'),servicePath:local.servicePath}))
 const upgraded=await import(url+'?upgraded')
 assert.deepEqual([upgraded.nodePath,upgraded.servicePath],['',local.servicePath])
 assert.equal(readFileSync(join(dir,'src/paths.mjs'),'utf8'),source)
 assert.ok(readFileSync(join(here,'.gitignore'),'utf8').split(/\r?\n/).includes('/src/paths.local.json'))
})

test('插件键区分分叉安装和本地检出',async t=>{
 const home=temporaryHome()
 t.after(home.restore)
 // Orca keys installs by repository owner, so a fork must not open this repository's key.
 const {pluginKey}=await import('../src/orca/worker.mjs')
 const worker=(...dirs)=>pathToFileURL(join(tmpdir(),...dirs,'src','orca','worker.mjs')).href
 assert.equal(pluginKey(worker('orca','plugins','someone.roundtable','f'.repeat(64))),'someone.roundtable')
 assert.equal(pluginKey(worker('checkout','roundtable')),'local.roundtable')
})

function install(data,hash='a'.repeat(64)){
 const dir=join(data,'plugins','kar1n1911.roundtable')
 mkdirSync(dir,{recursive:true})
 symlinkSync(here,join(dir,hash),process.platform==='win32'?'junction':'dir')
 writeFileSync(join(dir,'current'),hash)
}

function portableClient(t){
 const tmp=mkdtempSync(join(tmpdir(),'roundtable-mcp-'))
 t.after(()=>removeTree(tmp))
 async function launch(env,requests=[]){
   const path=searchPath()
   const [file,args]=resolveCommand(portable.command,portable.args,path)
   const result=execFileAsync(file,args,{cwd:tmp,windowsHide:true,env:{PATH:path,...env},timeout:30000})
   const child=result.child
   // Some clients keep stdin open until the last reply arrives.
   if(requests.length){
     let lines=0
     child.stdout.on('data',chunk=>{
       lines+=chunk.toString().split('\n').length-1
       if(lines>=requests.length)child.stdin.end()
     })
     for(const r of requests)child.stdin.write(JSON.stringify({jsonrpc:'2.0',...r})+'\n')
   }else child.stdin.end()
   const {code=0,stdout,stderr}=await result.catch(error=>{
     if(typeof error.code!=='number'||error.killed)throw error
     return error
   })
   return {code,err:stderr,replies:stdout.trim().split('\n').filter(Boolean).map(x=>JSON.parse(x))}
 }
 return {tmp,launch}
}

const calls=[
 {id:1,method:'initialize',params:{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'verify',version:'0'}}},
 {id:2,method:'tools/list'},
 {id:3,method:'tools/call',params:{name:'list_teams',arguments:{}}}
]
function check({code,err,replies}){
 assert.equal(code,0,err)
 const byId=Object.fromEntries(replies.map(r=>[r.id,r]))
 assert.deepEqual(byId[1].result.serverInfo,{name:'roundtable',title:'Roundtable',version:manifest.version})
 assert.match(byId[1].result.instructions,/Use goal/)
 const names=byId[2].result.tools.map(t=>t.name)
 for(const name of ['roundtable','list_teams','team_status','goal','wait_result'])assert.ok(names.includes(name),name)
 assert.deepEqual(JSON.parse(byId[3].result.content[0].text),{online:false,teams:[]})
}

function agentInstall(t){
 const {tmp,launch}=portableClient(t)
 // Orca agent sessions export ORCA_USER_DATA_PATH.
 const data=join(tmp,'orca-data'),home=join(tmp,'home')
 mkdirSync(home)
 install(data)
 return {launch,data,home}
}

test('Orca 数据目录启动、初始化、工具列表和离线查询',async t=>{
 const {launch,data,home}=agentInstall(t)
 check(await launch({HOME:home,USERPROFILE:home,ORCA_USER_DATA_PATH:data,SystemRoot:process.env.SystemRoot},calls))
})

test('最小环境使用平台默认目录启动 MCP',async t=>{
 const {tmp,launch}=portableClient(t)
 // Clients that pass a minimal environment still reach Orca's default data folder.
 const fallback=join(tmp,'fallback')
 const defaults={darwin:[{HOME:fallback},join(fallback,'Library','Application Support','orca')],win32:[{USERPROFILE:fallback,APPDATA:join(fallback,'AppData','Roaming'),SystemRoot:process.env.SystemRoot},join(fallback,'AppData','Roaming','orca')]}
 const [fallbackEnv,fallbackData]=defaults[process.platform]??[{HOME:fallback},join(fallback,'.config','orca')]
 install(fallbackData,'b'.repeat(64))
 check(await launch(fallbackEnv,calls))
})

if(process.platform==='linux')test('Linux 优先使用 XDG_CONFIG_HOME',async t=>{
 const {tmp,launch}=portableClient(t)
 install(join(tmp,'xdg','orca'),'d'.repeat(64))
 check(await launch({HOME:join(tmp,'nowhere'),XDG_CONFIG_HOME:join(tmp,'xdg')},calls))
})

test('未安装时报告缺少插件',async t=>{
 const {tmp,launch}=portableClient(t)
 const empty=await launch({HOME:join(tmp,'nowhere'),USERPROFILE:join(tmp,'nowhere'),APPDATA:join(tmp,'nowhere'),SystemRoot:process.env.SystemRoot})
 assert.equal(empty.code,1)
 assert.match(empty.err,/Roundtable MCP: no installed plugin/)
})

test('当前版本指向已删除安装时报告缺少插件',async t=>{
 const {launch,data,home}=agentInstall(t)
 writeFileSync(join(data,'plugins','kar1n1911.roundtable','current'),'c'.repeat(64))
 const stale=await launch({HOME:home,USERPROFILE:home,ORCA_USER_DATA_PATH:data,SystemRoot:process.env.SystemRoot})
 assert.equal(stale.code,1)
 assert.match(stale.err,/no installed plugin/)
})
