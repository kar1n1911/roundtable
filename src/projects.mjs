import {createHash} from 'node:crypto'
import {mkdirSync,realpathSync,statSync} from 'node:fs'
import {basename,isAbsolute,normalize} from 'node:path'
import {homedir} from 'node:os'
import {promisify} from 'node:util'
import {execFile,execFileSync} from 'node:child_process'

export function projectFor(db,room){
 const path=db.get('project/'+room)?.path||db.get('plan/'+room)?.spec?.repo
 return path?{path,name:basename(path)||path}:null
}
export async function projects(db,host,{mode,path,room}){
 if(mode==='browse'){
   try{
     const {stdout}=await promisify(execFile)('/usr/bin/osascript',['-e','POSIX path of (choose folder with prompt "选择圆桌项目目录")'],{timeout:120000})
     return {path:stdout.trimEnd()}
   }catch(e){
     if(e.stderr?.includes('(-128)'))return {}
     throw Error('无法打开系统选择器，请直接输入路径')
   }
 }
 if(mode==='list'){
   const [ctx,list]=await Promise.all(['workspace.readContext','workspace.list'].map(async method=>{
     try{return await host.call(method)}catch{return null}
   }))
   const local=(list?.workspaces??[]).filter(w=>(w.hostId==null||w.hostId==='local')&&w.path.startsWith('/')&&!w.path.startsWith('//'))
   const current=local.find(w=>w.id===ctx?.workspaceId)?.path
   const paths=[...new Set([current,...(db.get('recent-projects')??[]),...local.map(w=>w.path)].filter(Boolean))]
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
 path=path.trim().replace(/^~\//,()=>homedir()+'/')
 if(!isAbsolute(path)||path.startsWith('//')||path.includes('\0'))throw Error('请填写本机绝对路径或 ~/ 开头的目录')
 path=normalize(path)
 if(mode==='create'||mode==='folder'){
   try{mkdirSync(path,{mode:0o700})}catch(e){
     if(e.code==='EEXIST')throw Error('目录已存在，请选择「打开目录」')
     if(e.code==='ENOENT')throw Error('请先选择已存在的父目录')
     throw e
   }
 }
 if(mode==='create'){
   const git=(...args)=>execFileSync('git',['-c','core.hooksPath=/dev/null','-c','user.name=Roundtable','-c','user.email=roundtable@localhost',...args],{cwd:path,env:{PATH:process.env.PATH,GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1'}})
   git('init','--template=','-q','-b','main')
   git('commit','--allow-empty','-qm','Initial project')
 }
 try{path=realpathSync(path)}catch{throw Error('无法打开目录，请检查路径与权限')}
 if(!statSync(path).isDirectory())throw Error('请指定目录，不能选择文件')
 const id='proj_'+createHash('sha256').update(path).digest('hex').slice(0,24)
 db.set('project/'+id,{path})
 db.set('recent-projects',[path,...(db.get('recent-projects')??[]).filter(p=>p!==path)].slice(0,8))
 return {room:id}
}
