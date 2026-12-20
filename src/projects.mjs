import {createHash} from 'node:crypto'
import {mkdirSync,realpathSync,statSync} from 'node:fs'
import {basename,isAbsolute,normalize} from 'node:path'
import {homedir} from 'node:os'
import {execFileSync} from 'node:child_process'
import {choosePath,isRoot,systemEnv} from './platform.mjs'

// UNC and other network paths are not local projects.
const localPath=p=>typeof p==='string'&&isAbsolute(p)&&!/^[\\/]{2}/.test(p)
const existingDir=p=>{
 if(!localPath(p)||p.includes('\0'))return false
 try{return statSync(p).isDirectory()}catch{return false}
}

export function projectRoomId(realPath){
 return 'proj_'+createHash('sha256').update(realPath).digest('hex').slice(0,24)
}
export function registerProject(db,realPath){
 if(isRoot(realPath))return null
 const id=projectRoomId(realPath)
 if(db.get?.('project/'+id)?.path!==realPath)db.set?.('project/'+id,{path:realPath})
 const prev=db.get?.('recent-projects')
 const list=Array.isArray(prev)?prev:[]
 const next=[realPath,...list.filter(p=>p!==realPath)].slice(0,8)
 if(!Array.isArray(prev)||prev.length!==next.length||prev.some((p,i)=>p!==next[i]))db.set?.('recent-projects',next)
 return id
}
export function projectFor(db,room){
 const path=db.get('project/'+room)?.path||db.get('plan/'+room)?.spec?.repo
 return path?{path,name:basename(path)||path}:null
}
export async function projects(db,host,{mode,path,room}){
 if(mode==='browse'){
   const path=await choosePath({kind:'folder',title:'选择圆桌项目目录'})
   return path?{path}:{}
 }
 if(mode==='list'){
   const [ctx,list]=await Promise.all(['workspace.readContext','workspace.list'].map(async method=>{
     try{return await host.call(method)}catch{return null}
   }))
   const local=(list?.workspaces??[]).filter(w=>(w.hostId==null||w.hostId==='local')&&localPath(w.path))
   const current=local.find(w=>w.id===ctx?.workspaceId)?.path
   const saved=db.get('recent-projects')
   const raw=Array.isArray(saved)?saved:[]
   const recent=raw.filter(existingDir)
   if(recent.length!==raw.length)db.set('recent-projects',recent)
   const paths=[...new Set([current,...recent,...local.map(w=>w.path)].filter(Boolean))]
   return {paths,current:current??'',available:!!list}
 }
 if(mode==='room'){
   if(!/^[\p{L}\p{N}_-]{1,48}$/u.test(room||''))throw Error('请输入有效房间名')
   return {room}
 }
 if(mode==='none'){
   let id='main'
   for(let i=1;projectFor(db,id);i++)id='lounge_'+i
   return {room:id}
 }
 if(!['open','create','folder'].includes(mode)||typeof path!=='string')throw Error('项目操作无效')
 path=path.trim().replace(/^~(?=[\\/])/,()=>homedir())
 if(!localPath(path)||path.includes('\0'))throw Error('请填写本机绝对路径或 ~/ 开头的目录')
 path=normalize(path)
 if(isRoot(path))throw Error('不支持系统根目录')
 if(mode==='create'||mode==='folder'){
   try{mkdirSync(path,{mode:0o700})}catch(e){
     if(e.code==='EEXIST')throw Error('目录已存在，请选择「打开目录」')
     if(e.code==='ENOENT')throw Error('请先选择已存在的父目录')
     throw e
   }
 }
 if(mode==='create'){
   const git=(...args)=>execFileSync('git',['-c','core.hooksPath=/dev/null','-c','user.name=Roundtable','-c','user.email=roundtable@localhost',...args],{cwd:path,windowsHide:true,env:{...systemEnv(),PATH:process.env.PATH,GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1'}})
   git('init','--template=','-q','-b','main')
   git('commit','--allow-empty','-qm','Initial project')
 }
 try{path=realpathSync(path)}catch{throw Error('无法打开目录，请检查路径与权限')}
 if(!statSync(path).isDirectory())throw Error('请指定目录，不能选择文件')
 return {room:registerProject(db,path)}
}
