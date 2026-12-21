import {randomUUID} from 'node:crypto'
import {join,dirname,basename,isAbsolute} from 'node:path'
import {realpathSync,lstatSync,readFileSync,writeFileSync,renameSync,unlinkSync} from 'node:fs'
import {locate,valid} from '../project-read.mjs'
import {isRoot,splitRoot} from '../platform.mjs'

export function permissions(){
 const modes=new Map(),pending=new Map()
 const mode=room=>modes.get(room)?.mode??'read'
 function change(room,root,value){
   if(!root||isRoot(root)||!['read','workspace','full'].includes(value))throw Error('请选择项目和有效权限')
   const previous=modes.get(room)
   if(previous)previous.revoked=true
   pending.delete(room)
   modes.set(room,{mode:value,root})
 }
 function access(room,root){
   if(!root||isRoot(root))return null
   if(modes.get(room)?.root!==root)change(room,root,'read')
   return modes.get(room)
 }
 function inspect(grant,edit){
   const {path,before,after}=edit
   if(!grant||grant.revoked||grant.mode==='read'||typeof path!=='string'||typeof before!=='string'||typeof after!=='string'||before===after||before.length+after.length>24000)throw Error('权限或编辑格式无效')
   const absolute=isAbsolute(path)
   if(absolute&&grant.mode!=='full')throw Error('只允许工作区相对路径')
   // Absolute paths start from their own root: '/' or a Windows drive. Models write '/'.
   const {root,rest}=absolute?splitRoot(path):{root:grant.root,rest:path}
   const parts=rest.split(absolute?/[\\/]/:'/')
   if(!parts.every(valid))throw Error('路径无效')
   const parent=locate(root,parts.length>1?parts.slice(0,-1).join('/'):'.')
   const file=join(parent,parts.at(-1))
   if(!before){
     try{lstatSync(file);throw Error('目标已存在')}catch(e){if(e.code!=='ENOENT')throw e}
     return {file}
   }
   const st=lstatSync(file)
   if(!st.isFile()||st.nlink!==1||st.size>4194304||realpathSync(file)!==file)throw Error('文件类型不支持')
   const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(readFileSync(file))
   if(text.includes('\0')||!text.includes(before)||text.indexOf(before)!==text.lastIndexOf(before))throw Error('原文不存在或不唯一')
   return {file,text,bits:st.mode&0o777}
 }
 function propose(room,grant,who,{path,before,after}){
   if(grant!==modes.get(room))throw Error('权限已改变')
   const edit={id:randomUUID(),path,before,after,who}
   const {text}=inspect(grant,edit)
   const list=pending.get(room)??[]
   if(list.length>=16)throw Error('请先处理已有编辑')
   list.push({edit,text});pending.set(room,list)
 }
 function decide(room,id,apply){
   const list=pending.get(room)??[],index=list.findIndex(x=>x.edit.id===id)
   if(index<0)throw Error('该编辑已过期')
   const {edit,text}=list[index]
   if(apply){
     const current=inspect(modes.get(room),edit)
     if(current.text!==text)throw Error('文件已变化，请放弃并重新生成编辑')
     const {file,bits}=current
     if(text===undefined)writeFileSync(file,edit.after,{flag:'wx',mode:0o600})
     else{
       const tmp=join(dirname(file),'.roundtable-'+randomUUID())
       writeFileSync(tmp,text.replace(edit.before,()=>edit.after),{flag:'wx',mode:bits})
       try{renameSync(tmp,file)}catch(e){unlinkSync(tmp);throw e}
     }
   }
   list.splice(index,1)
   return edit.path
 }
 return {access,change,propose,decide,state:room=>({permission:mode(room),edits:(pending.get(room)??[]).map(x=>x.edit)})}
}
