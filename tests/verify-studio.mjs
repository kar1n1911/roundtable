import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {existsSync,mkdtempSync,mkdirSync,readFileSync,realpathSync,readdirSync,symlinkSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,posix,resolve,win32} from 'node:path'
import {test} from 'node:test'
import {fileURLToPath} from 'node:url'
import {promisify} from 'node:util'
import {act} from '../src/core.mjs'
import {USER} from '../src/identity.mjs'
import {resolveCommand,searchPath,withEnv} from '../src/platform.mjs'
import {diffNotices,noticeRefresher} from '../src/team/notify.mjs'
import {snapshot as projectSnapshot} from '../src/plan/build.mjs'
import {supervisor} from '../src/orca/supervise.mjs'
import {projects,projectFor,registerProject} from '../src/projects.mjs'
import {
 ENTRY_REL_PATH,
 openFallbackStudio,
 openStudio,
 projectRoomId,
 summarizePending,
 updateStatusBar
} from '../src/orca/studio-open.mjs'

const execFileAsync=promisify(execFile)
const rootDir=fileURLToPath(new URL('..',import.meta.url))
const mainRoundtableContent=readFileSync(join(rootDir,'main.roundtable'),'utf8')

function workspace(t){
 const dir=realpathSync(mkdtempSync(join(tmpdir(),'rt-studio-')))
 const previous={HOME:process.env.HOME,USERPROFILE:process.env.USERPROFILE}
 t.after(()=>{
   for(const [key,value] of Object.entries(previous)){
     if(value===undefined)delete process.env[key]
     else process.env[key]=value
   }
   rmSync(dir,{recursive:true,force:true,maxRetries:5})
 })
 process.env.HOME=process.env.USERPROFILE=dir
 return dir
}

async function repository(tmp){
 const home=join(tmp,'home'),repo=join(tmp,'repo')
 mkdirSync(home);mkdirSync(repo)
 await runGit(repo,home,['init','--template=','-q','-b','main'])
 return {home,repo}
}

async function runGit(cwd,home,args){
 const path=searchPath()
 const [file,argv]=resolveCommand('git',[
   '-c','user.name=Roundtable',
   '-c','user.email=roundtable@localhost',
   '-c','commit.gpgsign=false',
   ...args
 ],path)
 const env=withEnv(process.env,{
   PATH:path,
   HOME:home,
   USERPROFILE:home,
   GIT_CONFIG_NOSYSTEM:'1'
 })
 const {stdout}=await execFileAsync(file,argv,{cwd,env,timeout:10000,windowsHide:true})
 return stdout
}

function makeHost({workspaceId,workspaces=[],onOpen}={}){
 const opened=[]
 return {
   opened,
   call:async(method,params)=>{
     if(method==='workspace.readContext')return workspaceId?{workspaceId}:null
     if(method==='workspace.list')return {workspaces}
     if(method==='editor.open'){
       opened.push(params)
       if(onOpen)await onOpen(params)
       return {}
     }
     throw Error('unexpected host call: '+method)
   }
 }
}

// Exercise the native path rules on each CI runner, without touching a real root.
const paths=process.platform==='win32'?win32:posix
const driveRoot=paths===win32?'C:\\':'/'
for(const workspace of [driveRoot,driveRoot+paths.sep,paths.join(driveRoot,'root-alias')]){
 test('root workspace falls back without registration or entry preparation: '+workspace,async()=>{
   const host=makeHost({workspaceId:'local',workspaces:[{id:'local',path:workspace}]})
   let checks=0,writes=0,fallbacks=0
   const db={get:()=>null,set:()=>{writes++}}
   const orcaDir=paths.join(workspace,'.orca')
   const fs={
     realpathSync:()=>driveRoot,
     statSync:()=>({isDirectory:()=>true}),
     lstatSync:file=>{
       if(file===orcaDir)checks++
       return {isDirectory:()=>true,isFile:()=>true}
     }
   }
   const registered=registerProject(db,driveRoot)
   const room=await openStudio({
     host,db,fs,room:'lounge_1',fallback:()=>{fallbacks++},
     git:async()=>({code:1,stdout:''})
   })
   assert.equal(checks,0)
   assert.equal(registered,null)
   assert.equal(writes,0)
   assert.equal(host.opened.length,0)
   assert.equal(fallbacks,1)
   assert.equal(room,'lounge_1')
 })
}

test('focused local workspace creates .orca/roundtable.roundtable and .orca/.gitignore with clean git status',async t=>{
 const tmp=workspace(t)
 const {home,repo}=await repository(tmp)
 await runGit(repo,home,['commit','--allow-empty','-qm','init'])

 let fallbackCount=0
 const host=makeHost({
   workspaceId:'ws-local',
   workspaces:[{id:'ws-local',kind:'folder',path:repo,hostId:'local'}]
 })
 const room=await openStudio({
   host,
   room:'main',
   fallback:async()=>{fallbackCount++}
 })

 assert.equal(room,'main')
 assert.equal(fallbackCount,0)
 assert.equal(readFileSync(join(repo,'.orca','roundtable.roundtable'),'utf8'),mainRoundtableContent)
 assert.equal(readFileSync(join(repo,'.orca','.gitignore'),'utf8').trim(),'*')
 assert.deepEqual(host.opened,[{workspaceId:'ws-local',path:ENTRY_REL_PATH}])
 assert.equal((await runGit(repo,home,['status','--porcelain'])).trim(),'')

 // Existing entry file is preserved without overwriting.
 writeFileSync(join(repo,'.orca','roundtable.roundtable'),'custom-marker\n')
 await openStudio({host,room:'main',fallback:async()=>{fallbackCount++}})
 assert.equal(readFileSync(join(repo,'.orca','roundtable.roundtable'),'utf8'),'custom-marker\n')
 assert.equal(fallbackCount,0)
})

test('existing .orca preserves user files, writes info/exclude once, and keeps git status clean',async t=>{
 const tmp=workspace(t)
 const {home,repo}=await repository(tmp)
 mkdirSync(join(repo,'.orca'))
 const userFile=join(repo,'.orca','workspace.json')
 const userContent='{"custom":true}\n'
 writeFileSync(userFile,userContent)
 await runGit(repo,home,['add','.orca/workspace.json'])
 await runGit(repo,home,['commit','-qm','track user orca file'])

 let fallbackCount=0
 const host=makeHost({
   workspaceId:'ws-existing',
   workspaces:[{id:'ws-existing',kind:'folder',path:repo,hostId:null}]
 })

 await openStudio({host,room:'main',fallback:async()=>{fallbackCount++}})
 assert.equal(fallbackCount,0)
 assert.equal(readFileSync(userFile,'utf8'),userContent)
 assert.equal(existsSync(join(repo,'.orca','.gitignore')),false)
 assert.equal(readFileSync(join(repo,'.orca','roundtable.roundtable'),'utf8'),mainRoundtableContent)

 const relExclude=(await runGit(repo,home,['rev-parse','--git-path','info/exclude'])).replace(/[\r\n]+$/,'')
 const excludeFile=resolve(repo,relExclude)
 const linesFirst=readFileSync(excludeFile,'utf8').split(/\r?\n/).filter(l=>l===ENTRY_REL_PATH)
 assert.equal(linesFirst.length,1)
 assert.equal((await runGit(repo,home,['status','--porcelain'])).trim(),'')

 // Repeated calls do not duplicate the exclude entry even if check-ignore were re-run.
 await openStudio({host,room:'main',fallback:async()=>{fallbackCount++}})
 await openStudio({
   host,
   room:'main',
   fallback:async()=>{fallbackCount++},
   git:async(_cwd,args)=>{
     if(args[0]==='rev-parse'&&args[1]==='--is-inside-work-tree')return {code:0,stdout:'true\n',stderr:''}
     if(args[0]==='check-ignore')return {code:1,stdout:'',stderr:''}
     if(args[0]==='rev-parse'&&args[1]==='--git-path')return {code:0,stdout:relExclude+'\n',stderr:''}
     return {code:1,stdout:'',stderr:''}
   }
 })
 const linesAfter=readFileSync(excludeFile,'utf8').split(/\r?\n/).filter(l=>l===ENTRY_REL_PATH)
 assert.equal(linesAfter.length,1)
 assert.equal(readFileSync(userFile,'utf8'),userContent)
 assert.equal((await runGit(repo,home,['status','--porcelain'])).trim(),'')

 // Non-git folder with existing .orca leaves user files untouched without ignore handling.
 const plain=join(tmp,'plain')
 mkdirSync(join(plain,'.orca'),{recursive:true})
 writeFileSync(join(plain,'.orca','notes.txt'),'keep')
 const plainHost=makeHost({
   workspaceId:'ws-plain',
   workspaces:[{id:'ws-plain',kind:'folder',path:plain,hostId:'local'}]
 })
 await openStudio({host:plainHost,room:'main',fallback:async()=>{fallbackCount++}})
 assert.equal(fallbackCount,0)
 assert.equal(readFileSync(join(plain,'.orca','notes.txt'),'utf8'),'keep')
 assert.equal(existsSync(join(plain,'.orca','.gitignore')),false)
 assert.deepEqual(plainHost.opened,[{workspaceId:'ws-plain',path:ENTRY_REL_PATH}])
})

test('unfocused workspace, remote workspace, and write failure call fallback without editor.open',async t=>{
 const tmp=workspace(t)
 const dir=join(tmp,'ws')
 mkdirSync(dir)

 // 1. No focused workspace
 let fallbackCount=0
 const fallbackDb=new Map()
 const unfocusedHost=makeHost({
   workspaceId:null,
   workspaces:[{id:'ws-1',kind:'folder',path:dir,hostId:'local'}]
 })
 assert.equal(await openStudio({host:unfocusedHost,db:fallbackDb,room:'lounge_1',fallback:async()=>{fallbackCount++}}),'lounge_1')
 assert.equal(fallbackCount,1)
 assert.equal(unfocusedHost.opened.length,0)
 assert.equal(fallbackDb.size,0)

 // 2. Remote workspace (hostId !== 'local' and hostId != null)
 const remoteHost=makeHost({
   workspaceId:'ws-remote',
   workspaces:[{id:'ws-remote',kind:'folder',path:dir,hostId:'ssh-prod'}]
 })
 assert.equal(await openStudio({host:remoteHost,db:fallbackDb,room:'main',fallback:async()=>{fallbackCount++}}),'main')
 assert.equal(fallbackCount,2)
 assert.equal(remoteHost.opened.length,0)
 assert.equal(fallbackDb.size,0)

 // 3. Relative (non-absolute) workspace path
 const relativeHost=makeHost({
   workspaceId:'ws-rel',
   workspaces:[{id:'ws-rel',kind:'folder',path:'relative-dir',hostId:'local'}]
 })
 await openStudio({host:relativeHost,room:'main',fallback:async()=>{fallbackCount++}})
 assert.equal(fallbackCount,3)
 assert.equal(relativeHost.opened.length,0)

 // 4. Write failure
 const writeFailHost=makeHost({
   workspaceId:'ws-ro',
   workspaces:[{id:'ws-ro',kind:'folder',path:dir,hostId:'local'}]
 })
 await openStudio({
   host:writeFailHost,
   room:'main',
   fallback:async()=>{fallbackCount++},
   fs:{
     writeFileSync:()=>{throw Object.assign(Error('read-only'),{code:'EROFS'})}
   }
 })
 assert.equal(fallbackCount,4)
 assert.equal(writeFailHost.opened.length,0)

 // 5. Fallback copies main.roundtable into <dataRoot>/studio/main.roundtable and skips rewrite when unchanged
 const dataRoot=join(tmp,'data')
 let writes=0
 const openedFiles=[]
 const target1=await openFallbackStudio({
   dataRoot,
   fs:{
     writeFileSync:(f,c)=>{writes++;writeFileSync(f,c)}
   },
   openEditor:async f=>{openedFiles.push(f)}
 })
 assert.equal(target1,join(dataRoot,'studio','main.roundtable'))
 assert.equal(readFileSync(target1,'utf8'),mainRoundtableContent)
 assert.equal(writes,1)

 const target2=await openFallbackStudio({
   dataRoot,
   fs:{
     writeFileSync:(f,c)=>{writes++;writeFileSync(f,c)}
   },
   openEditor:async f=>{openedFiles.push(f)}
 })
 assert.equal(target2,target1)
 assert.equal(writes,1)
 assert.deepEqual(openedFiles,[target1,target1])
})

test('registers unregistered focused local project, reuses existing project room, and returns passed room without db',async t=>{
 const tmp=workspace(t)
 const repo=join(tmp,'project-a')
 const other=join(tmp,'project-b')
 mkdirSync(repo)
 mkdirSync(other)
 const real=realpathSync(repo)
 const realOther=realpathSync(other)
 const expectedRoom=projectRoomId(real)
 const host=makeHost({
   workspaceId:'ws-proj',
   workspaces:[{id:'ws-proj',kind:'folder',path:repo,hostId:'local'}]
 })

 // 1. Without db, returns passed room unchanged.
 const withoutDb=await openStudio({host,room:'lounge_3',fallback:async()=>{throw Error('unexpected fallback')}})
 assert.equal(withoutDb,'lounge_3')

 // 2. Unregistered focused project registers project/<id> and recent-projects and returns project room.
 const emptyStore=new Map()
 const emptyWrites=[]
 const emptyDb={
   get:k=>emptyStore.get(k)??null,
   set:(k,v)=>{emptyWrites.push(k);emptyStore.set(k,v)}
 }
 const registeredRoom=await openStudio({host,db:emptyDb,room:'lounge_3',fallback:async()=>{throw Error('unexpected fallback')}})
 assert.equal(registeredRoom,expectedRoom)
 assert.deepEqual(emptyStore.get(`project/${expectedRoom}`),{path:real})
 assert.deepEqual(emptyStore.get('recent-projects'),[real])
 assert.deepEqual([...emptyStore.keys()].sort(),[`project/${expectedRoom}`,'recent-projects'].sort())

 // 3. Already-registered project returns project room and does not write anything outside recent-projects.
 const store=new Map([
   [`project/${expectedRoom}`,{path:real}],
   ['recent-projects',[realOther,real]]
 ])
 const writes=[]
 const db={
   get:k=>store.get(k)??null,
   set:(k,v)=>{writes.push(k);store.set(k,v)}
 }
 const used=await openStudio({host,db,room:'main',fallback:async()=>{throw Error('unexpected fallback')}})
 assert.equal(used,expectedRoom)
 assert.deepEqual(writes.filter(k=>k!=='recent-projects'),[])
 assert.deepEqual(store.get('recent-projects'),[real,realOther])
 assert.deepEqual([...store.keys()].sort(),[`project/${expectedRoom}`,'recent-projects'].sort())

 writes.length=0
 const usedAgain=await openStudio({host,db,room:'main',fallback:async()=>{throw Error('unexpected fallback')}})
 assert.equal(usedAgain,expectedRoom)
 assert.deepEqual(writes,[])
 assert.deepEqual(store.get('recent-projects'),[real,realOther])

 // 4. recent-projects keeps at most 8 items with the newly opened project first.
 const prior=Array.from({length:8},(_,i)=>join(tmp,'old-'+i))
 const capStore=new Map([['recent-projects',prior]])
 const cappedRoom=await openStudio({host,db:capStore,room:'main',fallback:async()=>{throw Error('unexpected fallback')}})
 assert.equal(cappedRoom,expectedRoom)
 assert.deepEqual(capStore.get('recent-projects'),[real,...prior.slice(0,7)])
})

test('the supervisor restarts only a wanted service and backs off from a crash loop',async()=>{
 let time=1e9,wanted=false,beat=0,starts=0,fail=false
 const notices=[]
 const db={wanted:()=>wanted,get:k=>{assert.equal(k,'beat');return beat}}
 const tend=supervisor({db,now:()=>time,notify:x=>{notices.push(x)},start:async()=>{
   starts++
   if(fail)throw Error('cannot start')
   beat=time
 }})
 assert.equal(await tend(),false,'never started or stopped by the user')
 wanted=true
 beat=time-19000
 assert.equal(await tend(),false,'a late heartbeat is not an exit')
 beat=time-20000
 assert.equal(await tend(),true)
 assert.equal(starts,1)
 assert.equal(await tend(),false)
 // It dies again and then cannot start. Attempts must spread out and tell the user once.
 fail=true
 const attempts=[]
 for(let n=0;n<240;n++){
   time+=15000
   const before=starts
   await tend()
   if(starts>before)attempts.push(time)
 }
 const gaps=attempts.slice(1).map((x,i)=>x-attempts[i])
 assert.deepEqual(gaps.slice(0,4),[60000,300000,900000,900000])
 assert.equal(notices.length,1)
 // Recovery after a stable period starts over with the shortest delay.
 fail=false
 time+=900000
 assert.equal(await tend(),true)
 for(let n=0;n<120;n++){time+=15000;beat=time;assert.equal(await tend(),false)}
 time+=30000
 assert.equal(await tend(),true)
 time+=30000
 assert.equal(await tend(),true,'backoff was reset')
 const total=starts
 wanted=false
 time+=3600000
 assert.equal(await tend(),false)
 assert.equal(starts,total)
})

test('status bar counts each blocked plan awaiting decisions once per room',async()=>{
 const tasks=[{id:'T1',decide:true},{id:'T2',decide:true}]
 const db=new Map([
   ['members-v3',[{room:'a'},{room:'a'},{room:'b'},{room:'c'}]],
   ['plan/main',{status:'blocked',tasks}],
   ['plan/a',{status:'blocked',tasks}],
   ['plan/b',{status:'running',tasks}],
   ['plan/c',{status:'blocked',tasks:[{decide:false}]}]
 ])
 const calls=[]
 const summary=await updateStatusBar({db,readBoard:()=>({tasks:[]}),host:async(_,params)=>calls.push(params)})
 assert.equal(summary.decisions,2)
 assert.equal(summary.plans,0)
 assert.equal(summary.total,2)
 assert.equal(calls[0].text,'圆桌 · 2 项待处理')
 assert.ok(calls[0].tooltip.includes('待决定计划 2'))
})

test('summarizePending and updateStatusBar count edits, draft plans, and non-user review tasks and return 0 on errors',async t=>{
 const tmp=workspace(t)
 // Online aggregation across members-v3, main, and studio-room
 const kv=new Map([
   ['members-v3',[{room:'room_a'},{room:'room_b'},{room:'room_a'}]],
   ['studio-room','room_c'],
   ['plan/room_a',{status:'draft',version:1}],
   ['plan/room_b',{status:'running',version:2}],
   ['plan/room_c',{status:'draft',version:1}]
 ])
 const boards={
   room_a:{
     edits:[{id:'e1'},{id:'e2'}],
     tasks:[
       {id:1,state:'review',owner:'A-工程师'},
       {id:2,state:'review',owner:USER},
       {id:3,state:'working',owner:'A-工程师'}
     ]
   },
   room_b:{
     edits:[{id:'e3'}],
     tasks:[
       {id:4,state:'review',owner:'A-审查员'},
       {id:5,state:'review',owner:'A-架构师'},
       {id:6,state:'done',owner:'A-审查员'}
     ]
   },
   room_c:{edits:[],tasks:[]},
   main:{edits:[],tasks:[]}
 }
 const onlineDb={
   get:k=>kv.get(k)??null,
   online:()=>true,
   send:async({op,room})=>{
     assert.equal(op,'read')
     return boards[room]??{edits:[],tasks:[]}
   }
 }
 const statusCalls=[]
 const summary=await updateStatusBar({
   db:onlineDb,
   host:{call:async(method,params)=>{if(method==='statusBar.update')statusCalls.push(params)}}
 })
 assert.equal(summary.edits,3)
 assert.equal(summary.plans,2)
 assert.equal(summary.tasks,3)
 assert.equal(summary.total,8)
 assert.equal(statusCalls.length,1)
 assert.equal(statusCalls[0].id,'roundtable')
 assert.equal(statusCalls[0].text,'圆桌 · 8 项待处理')
 assert.equal(statusCalls[0].tone,'warning')
 assert.ok(statusCalls[0].tooltip.includes('3'))
 assert.ok(statusCalls[0].tooltip.includes('2'))

 // Zero pending items -> neutral tone and text '圆桌'
 const zeroCalls=[]
 const zeroSummary=await updateStatusBar({
   db:{get:()=>null,online:()=>false},
   dir:join(tmp,'empty-data'),
   host:{call:async(_m,p)=>{zeroCalls.push(p)}}
 })
 assert.equal(zeroSummary.total,0)
 assert.equal(zeroCalls[0].text,'圆桌')
 assert.equal(zeroCalls[0].tone,'neutral')

 // Offline mode reads tasks via core act() and counts edits as 0
 const offlineData=join(tmp,'offline-data')
 const t1=act({room:'main',who:'A-工程师',op:'task',body:'实现入口'},offlineData).tasks[0].id
 act({room:'main',who:'A-工程师',op:'claim',id:t1},offlineData)
 act({room:'main',who:'A-工程师',op:'submit',id:t1,body:'已完成'},offlineData)
 const t2=act({room:'main',who:USER,op:'task',body:'用户自测'},offlineData).tasks[0].id
 act({room:'main',who:USER,op:'claim',id:t2},offlineData)
 act({room:'main',who:USER,op:'submit',id:t2,body:'用户提交'},offlineData)

 const offlineSummary=await summarizePending({
   db:{
     get:k=>k==='plan/main'?{status:'draft'}:null,
     online:()=>false,
     send:async()=>{throw Error('should not call send when offline')}
   },
   dir:offlineData
 })
 assert.equal(offlineSummary.edits,0)
 assert.equal(offlineSummary.plans,1)
 assert.equal(offlineSummary.tasks,1)
 assert.equal(offlineSummary.total,2)
 assert.equal(offlineSummary.text,'圆桌 · 2 项待处理')
 assert.equal(offlineSummary.tone,'warning')

 // Error resilience: never throws, returns 0
 const brokenDbSummary=await summarizePending({
   db:{get:()=>{throw Error('db closed')},online:()=>{throw Error('db closed')}}
 })
 assert.equal(brokenDbSummary.total,0)
 assert.equal(brokenDbSummary.edits,0)
 assert.equal(brokenDbSummary.plans,0)
 assert.equal(brokenDbSummary.tasks,0)
 assert.equal(brokenDbSummary.text,'圆桌')
 assert.equal(brokenDbSummary.tone,'neutral')

 const brokenSendSummary=await summarizePending({
   db:{get:()=>null,online:()=>true,send:async()=>{throw Error('rpc timeout')}}
 })
 assert.equal(brokenSendSummary.total,0)

 const brokenHostSummary=await updateStatusBar({
   db:{get:()=>null,online:()=>false},
   readBoard:()=>{throw Error('disk error')},
   host:{call:async()=>{throw Error('host unavailable')}}
 })
 assert.equal(brokenHostSummary.total,0)
})

test('orca-plugin.json declares workspace:write, commands, keybindings, and statusBarItems without altering mcpServers',()=>{
 const manifest=JSON.parse(readFileSync(join(rootDir,'orca-plugin.json'),'utf8'))
 assert.match(manifest.version,/^\d+\.\d+\.\d+(-beta\.\d+)?$/)
 assert.ok(manifest.capabilities.some(c=>c.kind==='workspace:write'))
 assert.deepEqual(manifest.contributes.commands,[
   {id:'roundtable.openStudio',title:'圆桌：打开主页面',when:'global'},
   {id:'roundtable.showPanel',title:'圆桌：显示侧栏',when:'global'}
 ])
 assert.deepEqual(manifest.contributes.keybindings,[
   {command:'roundtable.openStudio',key:'Mod+Alt+R'}
 ])
 assert.deepEqual(manifest.contributes.statusBarItems,[
   {id:'roundtable',text:'圆桌',icon:'layers',tooltip:'打开圆桌主页面',command:'roundtable.openStudio'}
 ])
 assert.equal(manifest.contributes.mcpServers?.[0]?.name,'roundtable')
 // configure.mjs replaces the portable launcher with this machine's Node in a development checkout.
 if(!existsSync(join(rootDir,'src/paths.local.json')))assert.equal(manifest.contributes.mcpServers?.[0]?.command,'node')
})

const snapshot=(status,extra={},phase='summary',round='a')=>({
 main:{
   plan:{version:2,status,goal:'目标\r\n详情',question:'问题\n选项',error:'错误\r详情',...extra},
   study:{round,phase,question:'题目\n材料'}
 }
})
const running=snapshot('running')
for(const [from,to,extra,suffix,body] of [
 ['planning','draft',{},'草案待批准','目标'],
 ['running','done',{},'已交付','目标'],
 ['running','blocked',{decide:true},'需要你决定','问题'],
 ['running','blocked',{decide:false},'受阻','错误']
]){
 test('计划'+suffix,()=>{
   const current=snapshot(to,extra)
   assert.deepEqual(diffNotices(snapshot(from),current),[{title:'圆桌：计划 v2 '+suffix,body}])
   assert.deepEqual(diffNotices(current,snapshot(to,{...extra,error:'变化',question:'变化'})),[])
 })
}

test('首次、未变化、手动草案、研究取消均静默',()=>{
 const done=snapshot('done',{},'done')
 for(const previous of [undefined,null,{},done,structuredClone(done)])assert.deepEqual(diffNotices(previous,done),[])
 assert.deepEqual(diffNotices(running,snapshot('draft',{},'cancelled')),[])
 assert.deepEqual(diffNotices(running,{...running,新增:done.main}),[])
})

test('研究完成及轮询间隔内完成的新轮次、新版本',()=>{
 const done=snapshot('done',{},'done')
 const research={title:'圆桌：研究已完成',body:'题目'}
 assert.deepEqual(diffNotices(snapshot('done'),done),[research])
 assert.deepEqual(diffNotices(done,snapshot('done',{version:3},'done','b')),[
   {title:'圆桌：计划 v3 已交付',body:'目标'},research
 ])
})

test('多房间前缀计入 200 字，保留完整 Unicode 码点',()=>{
 const before={甲:running.main,乙:running.main}
 const after={甲:snapshot('done',{goal:'🌲'.repeat(220)}).main,乙:snapshot('running',{},'done').main}
 assert.deepEqual(diffNotices(before,after).map(n=>n.body),['【甲】'+'🌲'.repeat(197),'【乙】题目'])
})

test('多房间时优先用项目名作前缀',()=>{
 const before={proj_a:running.main,main:running.main}
 const after={proj_a:{...snapshot('done').main,name:'roundtable'},main:{...snapshot('done').main,name:'主页面'}}
 assert.deepEqual(diffNotices(before,after).map(n=>n.body),['【roundtable】目标','【主页面】目标'])
})

test('首次只保存标识，刷新及重启均去重，重启时能发现离线期间的交付',async()=>{
 const plan={version:2,status:'running',spec:{plan:{goal:'目标\n详情'}}}
 const db=new Map([['plan/main',plan]]),storage=new Map(),calls=[]
 const host={call:(method,params)=>calls.push([method,params])}
 const start=()=>noticeRefresher({host,storage},db,()=>['main'],()=>false)
 await start()()
 assert.deepEqual(storage.get('notify-snapshot'),{main:{plan:{version:2,status:'running'},study:null}})
 assert.deepEqual(calls,[])
 plan.status='done'
 const refresh=start()
 await Promise.all([refresh(),refresh()])
 await refresh()
 await start()()
 assert.deepEqual(calls,[['notifications.show',{title:'圆桌：计划 v2 已交付',body:'目标'}]])
})

test('单条通知失败后继续发送，停止后不再调用宿主',async()=>{
 const plan={version:2,status:'running'},study={id:'a',phase:'summary',question:'题目'}
 const db=new Map([['plan/main',plan],['research/v1/main',study]])
 const calls=[]
 let stopped=false
 const host={async call(method,params){
   calls.push([method,params])
   if(calls.length===1)throw Error('拒绝通知')
   if(calls.length===3)stopped=true
 }}
 const refresh=noticeRefresher({host,storage:new Map()},db,()=>['main'],()=>stopped)
 await refresh()
 plan.status='blocked'
 plan.tasks=[{question:'无关'},{decide:true,question:'请决定\n详情'}]
 study.phase='done'
 await refresh()
 await refresh()
 assert.deepEqual(calls,[
   ['notifications.show',{title:'圆桌：计划 v2 需要你决定',body:'请决定'}],
   ['notifications.show',{title:'圆桌：研究已完成',body:'题目'}]
 ])
 plan.status='done'
 study.id='b'
 await refresh()
 assert.equal(calls.length,3)
 assert.equal(stopped,true)
})

test('存储写入失败后下次刷新重试，成功后只发送一次',async()=>{
 const plan={version:1,status:'blocked',error:'服务不可用\n详情'}
 const db=new Map([['plan/main',plan]])
 let attempts=0
 const storage={
   get:()=>({main:{plan:{version:1,status:'running'},study:null}}),
   async set(){if(++attempts===1)throw Error('写入失败')}
 }
 const calls=[],host={call:(method,params)=>calls.push(params)}
 const refresh=noticeRefresher({host,storage},db,()=>['main'],()=>false)
 await assert.rejects(refresh(),/写入失败/)
 assert.deepEqual(calls,[])
 await refresh()
 await refresh()
 assert.equal(attempts,2)
 assert.deepEqual(calls,[{title:'圆桌：计划 v1 受阻',body:'服务不可用'}])
})

test('projects: folder, Git init, deduplication, workspace filtering, legacy plan, no-project mode',async t=>{
 const dir=workspace(t)
 const db=new Map(),plain=join(dir,'研究 项目'),git=join(dir,'new'),alias=join(dir,'link')
 const hostFor=extra=>makeHost({workspaceId:'a',workspaces:[
   {id:'a',path:plain,hostId:'local'},...extra,{id:'r',path:'/remote',hostId:'ssh:test'}
 ]})
 const host=hostFor([])
 const go=(mode,path)=>projects(db,host,{mode,path})
 assert.equal((await go('none')).room,'main')
 const first=await go('folder',plain)
 assert.deepEqual(readdirSync(plain),[])
 assert.equal(projectFor(db,first.room).name,'研究 项目')
 symlinkSync(plain,alias,process.platform==='win32'?'junction':'dir')
 assert.deepEqual(await go('open',alias),first)
 await assert.rejects(go('create',plain),/已存在/)
 assert.deepEqual(readdirSync(plain),[])
 const second=await go('create',git)
 assert.notEqual(first.room,second.room)
 assert.equal((await projectSnapshot(git)).repo,git)
 assert.deepEqual((await go('list')).paths,[plain,git])
 assert.equal((await go('list')).current,plain)
 assert.equal(projectFor(db,(await go('none')).room),null)
 await assert.rejects(go('open','dummy'),/绝对路径/)
 await assert.rejects(go('open',join(git,'.git','HEAD')),/目录/)
 db.set('plan/main',{spec:{repo:git}})
 assert.equal(projectFor(db,'main').path,git)
 assert.equal(projectFor(db,(await go('none')).room),null)
 const extra=join(dir,'extra')
 mkdirSync(extra)
 const regDb=new Map()
 const regId=registerProject(regDb,extra)
 const openDb=new Map()
 const opened=await projects(openDb,host,{mode:'open',path:extra})
 assert.equal(regId,opened.room)
 assert.deepEqual(regDb.get('project/'+regId),{path:extra})
 assert.deepEqual(regDb.get('recent-projects'),[extra])
 const removed=join(dir,'removed'),notDir=join(dir,'not-a-dir'),orcaOnly=join(dir,'orca-uncreated')
 const removedRoom=(await go('folder',removed)).room
 writeFileSync(notDir,'file')
 assert.deepEqual((await go('list')).paths,[plain,removed,git])
 rmSync(removed,{recursive:true,force:true})
 db.set('recent-projects',[removed,notDir,git,plain])
 const listed=await projects(db,hostFor([{id:'b',path:orcaOnly,hostId:'local'}]),{mode:'list'})
 assert.deepEqual(listed.paths,[plain,git,orcaOnly])
 assert.deepEqual(db.get('recent-projects'),[git,plain])
 assert.equal(projectFor(db,removedRoom)?.path,removed)
})
