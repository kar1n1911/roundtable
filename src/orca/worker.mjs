import {normalize} from '../team/members.mjs'
import {workflowStore} from '../research/workflows.mjs'
import {materialReader} from '../research/materials.mjs'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {fileURLToPath} from 'node:url'
import {basename,dirname} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {teamFile} from '../team/team-files.mjs'
import {parseTeam} from '../team/templates.mjs'
import {signin} from '../runtime/signin.mjs'
import {catalog} from '../runtime/catalog.mjs'
import {act,reports,messagePage,previewBoard} from '../core.mjs'
import {view} from '../research/research.mjs'
import {noticeRefresher} from '../team/notify.mjs'
import {bus} from '../bus.mjs'
import {nodePath,servicePath} from '../paths.mjs'
import {projects,projectFor} from '../projects.mjs'
import {USER} from '../identity.mjs'
import {nodeCandidates,orcaCommand} from '../platform.mjs'
import {deliveryState} from '../plan/deliver.mjs'
import {supervisor} from './supervise.mjs'
import {listStudioRooms,openFallbackStudio,openStudio,summarizePending} from './studio-open.mjs'
// Whether a delivery is already in the user's code changes outside Roundtable, so it is read, not stored.
async function withDelivery(plan,ttl){
 const found=await deliveryState(plan,ttl)
 return found?{...plan,branch:{...plan.branch,...(found.target?{target:found.target}:{}),state:found.state,files:found.files.slice(0,200)}}:plan??null
}
let client,auth,stopStatus=()=>{}
/**
 * Orca installs each plugin under plugins/<key>/<version hash>/, with a key such as
 * kar1n1911.roundtable that follows the repository owner, so forks get their own key.
 * Anything else is a checkout loaded with `orca plugin dev load`, which is local.roundtable.
 */
export function pluginKey(url=import.meta.url){
 const version=dirname(dirname(dirname(fileURLToPath(url)))),key=dirname(version)
 return basename(dirname(key))==='plugins'?basename(key):'local.roundtable'
}
// The distributed manifest has no machine-specific paths. Let the bus
// locate background.mjs relative to itself and use the user's Node runtime.
const startService=client=>client.start(nodePath||nodeCandidates()[0]||'node',servicePath||undefined)
export default async function activate(orca){
 stopStatus()
 const currentClient=client=bus()
 auth=signin(undefined,undefined,state=>orca.panels.post('oauth.changed',state))
 const openCli=async args=>{
   const [cli,argv,env]=orcaCommand(['plugin','open',pluginKey(),...args,'--json'])
   await promisify(execFile)(cli,argv,{env,timeout:15000,windowsHide:true})
 }
 const fallback=()=>openFallbackStudio({openEditor:file=>openCli(['--editor',file])})
 const launchStudio=async requested=>{
   const room=await openStudio({host:orca.host,db:client,room:requested||client.get('studio-room')||'main',fallback})
   client.set('studio-room',room)
   orca.panels.post('studio.open',{room})
   return room
 }
 const showPanel=async requested=>{
   const room=requested||client.get('studio-room')||'main'
   await openCli(['--panel','roundtable'])
   orca.panels.post('studio.panel',{room})
   return room
 }
 orca.panels.handle('workflows',workflowStore(client))
 orca.panels.handle('material',materialReader())
 orca.panels.handle('studio',async ({room,show}={})=>{
   if(show==='panel')await showPanel(room)
   else await launchStudio(room)
   return {}
 })
 orca.commands?.register('roundtable.openStudio',async()=>{
   await launchStudio()
   return '已打开圆桌主页面'
 })
 orca.commands?.register('roundtable.showPanel',async()=>{
   await showPanel()
   return '已显示圆桌侧栏'
 })
 // The main page reports the room it shows, so the sidebar can follow it.
 orca.panels.handle('studio-focus',({room})=>{
   if(typeof room!=='string'||!/^[\p{L}\p{N}_-]{1,48}$/u.test(room))throw Error('房间名无效')
   client.set('studio-room',room)
   orca.panels.post('studio.panel',{room})
   return {}
 })
 orca.panels.handle('studio-list',()=>{
   const current=client.get('studio-room')
   return {current,rooms:listStudioRooms(client).map(room=>({room,project:projectFor(client,room)}))}
 })
 orca.panels.handle('studio-history',({room})=>{
   const items=new Map()
   for(const {round,phase,question,source} of reports(room)){
     if(!items.has(round))items.set(round,{round,question,phases:[],...(source?{source}:{})})
     items.get(round).phases.push(phase)
   }
   return {items:[...items.values()].reverse()}
 })
 orca.panels.handle('oauth',({action})=>auth.request(action))
 // Require confirmation for old bindings until the user explicitly resumes them.
 if(!client.get('members-v3')){
   const old=await orca.storage.get('members-v3')??[]
   client.set('members-v3',old.map(p=>normalize({...p,health:'confirm',reason:'升级后待确认',state:'升级后待确认'})))
 }
 orca.panels.handle('report',input=>{
     const entry=reports(input.room,undefined,input.round).find(x=>x.round===input.round&&x.phase===input.phase)
     return {documents:entry?.documents??[]}
 })
 orca.panels.handle('models',async input=>{
   try{return await catalog(input)}catch(e){
     let source='未读取到列表，请检查登录、服务和权限，或手动输入模型 ID'
     if(input.provider==='chatgpt'){
       const code=/^ChatGPT HTTP (\d{3})/.exec(e.message)?.[1]
       if(code==='401')source='ChatGPT 拒绝了当前凭据，请重新授权（401）'
       else if(code==='403')source='当前账号无权读取模型列表（403），请检查工作区和权限'
       else if(code==='429')source='模型列表请求受限（429），请稍后重试'
       else if(code)source='读取模型列表失败（HTTP '+code+'），请稍后重试'
       else if(e.name==='TimeoutError')source='读取 ChatGPT 模型列表超时，请重试'
       else source='未能读取 ChatGPT 模型列表，请检查网络和授权状态后重试'
     }
     return {ids:[],source}
   }
 })
 orca.panels.handle('project',input=>projects(client,orca.host,input))
 orca.panels.handle('team-file',input=>teamFile(input))
 orca.panels.handle('message-page',input=>messagePage(input))
 orca.panels.handle('goal-route',async ({room,goal})=>{
   if(!client.online())throw Error('请先启动后台服务')
   const {route}=await client.send({room,goal,op:'read',action:'goal-route'})
   return {route:route==='plan'?'plan':'research'}
 })
 orca.panels.handle('room',async input=>{
   if(input.action==='plan-merge'&&(!client.online()||(await client.send({probe:'team-import',room:input.room,op:'read'})).planControlApi!==1))throw Error('请先升级并重启圆桌后台')
   if(input.action==='team-import')input={...input,json:JSON.stringify(parseTeam(input.json))}
   const permissionAction=['permission','apply-edit','reject-edit'].includes(input.action)
   const project=projectFor(client,input.room)
   if(input.action==='plan-decide'){
     const repo=client.get('plan/'+input.room)?.spec?.repo
     if(!project||repo!==project.path||(input.repo!==undefined&&input.repo!==repo))throw Error('当前项目与计划目录不一致，请重新选择项目')
   }
   if(['plan-draft','plan-generate'].includes(input.action)&&input.repo===undefined&&project)input={...input,repo:project.path}
   if(['plan-draft','plan-generate','plan-approve'].includes(input.action)&&(!project||input.repo!==project.path))throw Error('当前项目与计划目录不一致，请重新选择项目')
   if(input.action==='service-stop'){
     await client.stop()
     for(let n=0;n<100&&client.online();n++)await delay(60)
     if(client.online())throw Error('后台正在退出，请稍后刷新')
   }else if(permissionAction||input.action==='team-import'||input.action==='team-auto'||input.action==='service-start'||input.action==='start'||input.action==='resume'){
     await startService(client)
   }
   if(input.action?.startsWith('service-'))input={room:input.room,op:'read'}
   const former=()=>client.get('former/'+input.room)??[]
   if(client.online()){
     const studyAction=input.action?.endsWith('research')
     if(permissionAction||['team-import','team-auto'].includes(input.action)||studyAction){
       // Older daemons treat unknown actions as a single-member request.
       const caps=await client.send({probe:'team-import',room:input.room,op:'read'})
       if(input.continuation&&caps.continuationApi!==1)throw Error('旧后台不支持续研，请先重启圆桌后台')
       if(input.workflow&&caps.workflowApi!==1)throw Error('旧后台不支持工作流，请先重启圆桌后台')
       if((input.participants||input.materials)&&caps.materialsApi!==1)throw Error('旧后台不支持材料和选席，请先重启圆桌后台')
       if((input.action==='team-auto'||input.action==='research'&&!input.participants)&&caps.staffingApi!==1)throw Error('旧后台不支持自动选择成员，请先重启圆桌后台')
       if(studyAction&&caps.teamApi!==2)throw Error('请先升级并重启圆桌后台')
       if(permissionAction&&caps.projectReadVersion!==3)throw Error('请先在成员页停止所有房间并重启后台')
       if(caps.teamImportVersion!==1)throw Error('后台版本不匹配。请先在成员页停止所有房间，再启动后台后导入，无需修改成员名。')
     }
     if(input.change&&(await client.send({probe:'team-import',room:input.room,op:'read'})).planChangeApi!==1)throw Error('旧后台不支持按要求修改计划，请先重启圆桌后台')
     const result=await client.send(input)
     return {...result,plan:await withDelivery(result.plan,input.action==='plan-merge'?0:undefined),oldReplyLimit:result.longReplyVersion!==1,projectRead:result.projectReadVersion===3,legacyService:result.teamImportVersion!==1,online:true,project,oauth:auth.request('status'),former:former()}
   }
   if(input.action)throw Error('请先启动后台服务')
   const board=previewBoard(act({...input,who:USER}))
   // Match the daemon's JSON transport. Orca rejects undefined optional fields.
   const study=view(client.get('research/v1/'+input.room))
   return JSON.parse(JSON.stringify({...board,project,oauth:auth.request('status'),former:former(),plan:await withDelivery(client.get('plan/'+input.room)),study,online:false,peers:(client.get('members-v3')??[]).filter(p=>p.room===input.room).map(normalize)}))
 })
 let stopped=false,statusBusy=false
 const refreshNotices=noticeRefresher(orca,currentClient,listStudioRooms,()=>stopped)
 const refreshStatus=async()=>{
   if(stopped)return
   // A slow host notification must not delay startup or the status bar.
   void refreshNotices().catch(()=>{})
   if(statusBusy)return
   statusBusy=true
   try{
     const summary=await summarizePending({
       db:{
         get:k=>stopped?null:currentClient.get(k),
         online:()=>!stopped&&currentClient.online(),
         send:req=>currentClient.send(req)
       }
     })
     if(!stopped)await orca.host.call('statusBar.update',{
       id:summary.id,
       text:summary.text,
       tone:summary.tone,
       tooltip:summary.tooltip,
       visible:summary.visible
     })
   }catch{}finally{statusBusy=false}
 }
 const supervise=supervisor({
   db:{get:k=>currentClient.get(k),wanted:()=>!stopped&&currentClient.wanted()},
   start:()=>startService(currentClient),
   notify:message=>orca.host.call('notifications.show',message)
 })
 // Reading each room after a restart is what resumes its interrupted plan.
 const tend=async()=>{
   try{if(await supervise())await refreshStatus()}catch{}
 }
 // The first check waits for the timer. Mounting the worker alone, as the tests do, must not start a service.
 const timer=setInterval(()=>{void refreshStatus();void tend()},15000)
 timer.unref?.()
 stopStatus=()=>{stopped=true;clearInterval(timer)}
 if(currentClient.online())void refreshStatus()
 else await refreshStatus()
}
export async function deactivate(){
 stopStatus()
 stopStatus=()=>{}
 client?.db.close()
 await auth?.close()
}
