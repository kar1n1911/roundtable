import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {readFile,writeFile,stat} from 'node:fs/promises'
import {parseTeam} from './templates.mjs'
async function choose(save){
 const script=save?'POSIX path of (choose file name with prompt "另存团队配置" default name "roundtable-team.json")':'POSIX path of (choose file of type {"public.json"} with prompt "导入圆桌团队配置")'
 try{return (await promisify(execFile)('/usr/bin/osascript',['-e',script],{timeout:100000})).stdout.trimEnd()}
 catch(e){if(e.stderr?.includes('(-128)'))return '';throw Error('无法打开系统文件选择器，请使用 JSON 文本')}
}
export async function teamFile({action,json},pick=choose){
 if(!['save','open'].includes(action))throw Error('无效文件操作')
 const save=action==='save'
 const text=save?JSON.stringify(parseTeam(json),null,2):''
 const path=await pick(save)
 if(!path)return {}
 if(!/\.json$/i.test(path))throw Error('请使用 .json 文件名')
 if(save){
   try{await writeFile(path,text+'\n',{flag:'wx',mode:0o600})}
   catch(e){if(e.code==='EEXIST')throw Error('文件已存在，请另存为新文件');throw e}
   return {path}
 }
 const file=await stat(path)
 if(!file.isFile()||file.size>240000)throw Error('请选择小于 240 KB 的 JSON 文件')
 return {json:JSON.stringify(parseTeam(await readFile(path,'utf8')),null,2)}
}
