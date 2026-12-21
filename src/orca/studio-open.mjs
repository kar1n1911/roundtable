import {execFile} from 'node:child_process'
import {existsSync,lstatSync,mkdirSync,readFileSync,realpathSync,statSync,writeFileSync} from 'node:fs'
import {dirname,isAbsolute,join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {root} from '../bus.mjs'
import {act} from '../core.mjs'
import {dataDir} from '../data-dir.mjs'
import {USER} from '../identity.mjs'
import {isRoot,resolveCommand,searchPath,withEnv} from '../platform.mjs'
import {projectRoomId,registerProject} from '../projects.mjs'

export {projectRoomId}

export const ENTRY_REL_PATH='.orca/roundtable.roundtable'
const defaultSourceFile=fileURLToPath(new URL('../../main.roundtable',import.meta.url))
const defaultFs={existsSync,lstatSync,mkdirSync,readFileSync,realpathSync,statSync,writeFileSync}

// UNC and other network paths are not local projects.
const isLocalPath=p=>typeof p==='string'&&!p.includes('\0')&&isAbsolute(p)&&!/^[\\/]{2}/.test(p)
const callHost=(host,method,params)=>typeof host==='function'?host(method,params):host.call(method,params)

export function listStudioRooms(db){
 const ids=new Set((db.get('members-v3')??[]).map(p=>p?.room).filter(Boolean))
 ids.add('main')
 const current=db.get('studio-room')
 if(current)ids.add(current)
 return [...ids]
}

function defaultGit(cwd,args){
 const path=searchPath()
 const [file,argv]=resolveCommand('git',args,path)
 const env=withEnv(process.env,{PATH:path})
 return new Promise(done=>{
   execFile(file,argv,{cwd,env,timeout:10000,windowsHide:true,maxBuffer:1024*1024},(err,stdout='',stderr='')=>{
     if(!err)done({code:0,stdout,stderr})
     else done({code:typeof err.code==='number'?err.code:1,stdout,stderr})
   })
 })
}

export async function openFallbackStudio({dataRoot=root,sourceFile=defaultSourceFile,fs=defaultFs,openEditor}={}){
 const io={...defaultFs,...fs}
 const dir=join(dataRoot,'studio')
 const target=join(dir,'main.roundtable')
 io.mkdirSync(dir,{mode:0o700,recursive:true})
 const content=io.readFileSync(sourceFile,'utf8')
 let existing=null
 try{existing=io.readFileSync(target,'utf8')}catch{}
 if(existing!==content)io.writeFileSync(target,content)
 if(openEditor)await openEditor(target)
 return target
}

async function prepareWorkspaceEntry({workspacePath,fs,git,sourceFile}){
 const orcaDir=join(workspacePath,'.orca')
 const entryFile=join(orcaDir,'roundtable.roundtable')
 let hadOrca=false
 try{
   const st=fs.lstatSync(orcaDir)
   if(!st.isDirectory())throw Error('.orca 不是目录')
   hadOrca=true
 }catch(e){
   if(e.code!=='ENOENT')throw e
 }
 let hasEntry=false
 if(hadOrca){
   try{
     const st=fs.lstatSync(entryFile)
     if(!st.isFile())throw Error('入口不是普通文件')
     hasEntry=true
   }catch(e){
     if(e.code!=='ENOENT')throw e
   }
 }
 if(!hadOrca){
   fs.mkdirSync(orcaDir)
   fs.writeFileSync(join(orcaDir,'.gitignore'),'*\n')
 }else{
   const wt=await git(workspacePath,['rev-parse','--is-inside-work-tree'])
   if(wt.code===0&&wt.stdout.trim()==='true'){
     const ignored=await git(workspacePath,['check-ignore','-q',ENTRY_REL_PATH])
     if(ignored.code!==0){
       const ex=await git(workspacePath,['rev-parse','--git-path','info/exclude'])
       const relExclude=ex.stdout.replace(/[\r\n]+$/,'')
       if(ex.code===0&&relExclude){
         const excludeFile=resolve(workspacePath,relExclude)
         let current=''
         try{current=fs.readFileSync(excludeFile,'utf8')}
         catch(e){if(e.code!=='ENOENT')throw e}
         if(!current.split(/\r?\n/).includes(ENTRY_REL_PATH)){
           fs.mkdirSync(dirname(excludeFile),{recursive:true})
           const sep=current&&!current.endsWith('\n')?'\n':''
           fs.writeFileSync(excludeFile,current+sep+ENTRY_REL_PATH+'\n')
         }
       }
     }
   }
 }
 if(!hasEntry){
   const content=fs.readFileSync(sourceFile,'utf8')
   fs.writeFileSync(entryFile,content)
 }
}

export async function openStudio({
 host,
 db,
 room='main',
 fallback,
 fs=defaultFs,
 git=defaultGit,
 sourceFile=defaultSourceFile
}={}){
 const io={...defaultFs,...fs}
 const targetRoom=room||'main'
 const runFallback=async(nextRoom=targetRoom)=>{
   if(fallback)await fallback()
   else await openFallbackStudio({fs:io,sourceFile})
   return nextRoom
 }
 let ctx
 try{ctx=await callHost(host,'workspace.readContext')}
 catch{return runFallback()}
 if(!ctx?.workspaceId)return runFallback()
 let list
 try{list=await callHost(host,'workspace.list')}
 catch{return runFallback()}
 const ws=(list?.workspaces??[]).find(w=>w?.id===ctx.workspaceId)
 if(!ws||!(ws.hostId==null||ws.hostId==='local')||!isLocalPath(ws.path))return runFallback()
 let real
 try{
   real=io.realpathSync(ws.path)
   if(isRoot(real))return runFallback()
   if(!io.statSync(real).isDirectory())return runFallback()
 }catch{
   return runFallback()
 }
 const nextRoom=db?registerProject(db,real):targetRoom
 try{
   await prepareWorkspaceEntry({workspacePath:ws.path,fs:io,git,sourceFile})
 }catch{
   return runFallback(nextRoom)
 }
 await callHost(host,'editor.open',{workspaceId:ws.id,path:ENTRY_REL_PATH})
 return nextRoom
}

function defaultReadBoard(room,dir=dataDir()){
 if(!existsSync(join(dir,'rooms.db')))return {tasks:[]}
 return act({room,who:USER,op:'read'},dir)
}

export async function summarizePending({db,readBoard=defaultReadBoard,dir}={}){
 let edits=0,plans=0,decisions=0,tasks=0
 try{
   const rooms=listStudioRooms(db)
   const online=Boolean(db?.online?.())
   for(const room of rooms){
     try{
       const plan=db.get('plan/'+room)
       if(plan?.status==='draft')plans++
       if(plan?.status==='blocked'&&plan.tasks?.some(t=>t?.decide===true))decisions++
     }catch{}
     try{
       const board=online?await db.send({op:'read',room}):await readBoard(room,dir)
       if(online&&Array.isArray(board?.edits))edits+=board.edits.length
       if(Array.isArray(board?.tasks)){
         tasks+=board.tasks.filter(t=>t?.state==='review'&&t?.owner!==USER).length
       }
     }catch{}
   }
 }catch{
   edits=0;plans=0;decisions=0;tasks=0
 }
 const total=edits+plans+decisions+tasks
 return {
   total,
   edits,
   plans,
   decisions,
   tasks,
   id:'roundtable',
   text:total>0?`圆桌 · ${total} 项待处理`:'圆桌',
   tone:total>0?'warning':'neutral',
   tooltip:`打开圆桌主页面 · 待应用编辑 ${edits}、待批准计划 ${plans}、待决定计划 ${decisions}、待复核任务 ${tasks}`,
   visible:true
 }
}

export async function updateStatusBar({host,db,readBoard,dir}={}){
 const summary=await summarizePending({db,readBoard,dir})
 try{
   await callHost(host,'statusBar.update',{
     id:summary.id,
     text:summary.text,
     tone:summary.tone,
     tooltip:summary.tooltip,
     visible:summary.visible
   })
 }catch{}
 return summary
}
