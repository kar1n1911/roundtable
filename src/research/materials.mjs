import {execFile} from 'node:child_process'
import {docxText} from './docx.mjs'
import {findExecutable,platform} from '../platform.mjs'

const maxFile=6*1024*1024
export function validateMaterials(items=[]){
 if(!Array.isArray(items)||items.length>6)throw Error('最多添加 6 份材料')
 const files={}
 for(const {name,text} of items){
   if(typeof name!=='string'||!name.trim()||name.length>180||/[\/\\\x00-\x1f]/.test(name)||typeof text!=='string'||!text.trim()||text.includes('\0'))throw Error('材料名称或内容无效')
   if(Object.hasOwn(files,name))throw Error('材料重名，请先移除同名文件')
   Object.defineProperty(files,name,{value:text,enumerable:true,writable:true})
 }
 if(Buffer.byteLength(JSON.stringify(files))>192*1024)throw Error('材料合计超过 192 KiB，请精简后再添加')
 return files
}
function convert(data,format){
 if(format==='docx')return docxText(data)
 const pdf=format==='pdf'
 // Legacy .doc needs macOS textutil. PDF needs Poppler's pdftotext on any platform.
 const cmd=pdf?findExecutable('pdftotext'):platform==='darwin'?'/usr/bin/textutil':null
 if(!cmd)throw Error(pdf?'读取 PDF 需要本机安装 Poppler（pdftotext）':'当前系统无法读取 .doc，请另存为 .docx 或 PDF')
 const args=pdf?['-enc','UTF-8','-','-']:['-convert','txt','-format',format,'-stdin','-stdout','-encoding','UTF-8','-noload']
 return new Promise((resolve,reject)=>{
   const child=execFile(cmd,args,{timeout:15000,maxBuffer:4*1024*1024,windowsHide:true},(err,out)=>{
     if(err)reject(Error('无法提取文字，请检查格式、文档大小或密码保护'))
     else resolve(out)
   })
   child.stdin.on('error',()=>{})
   child.stdin.end(data)
 })
}
export async function extractMaterial(name,data){
 if(!data.length||data.length>maxFile)throw Error('请添加非空且不超过 6 MiB 的文件')
 const ext=name.split('.').pop().toLowerCase()
 let text
 if(['pdf','doc','docx'].includes(ext)){
   const magic={pdf:'25504446',doc:'d0cf11e0',docx:'504b0304'}[ext]
   if(data.subarray(0,4).toString('hex')!==magic)throw Error('文件内容与扩展名不符')
   text=await convert(data,ext)
 }else{
   try{text=new TextDecoder('utf-8',{fatal:true}).decode(data)}catch{throw Error('请使用 UTF-8 文本、Word 或 PDF')}
 }
 text=text.replace(/\r\n?/g,'\n').trim()
 if(!text||text.includes('\0'))throw Error('未找到可读文字，扫描件请先做 OCR')
 const chars=Array.from(text),clipped=chars.length>16000
 if(clipped)text=chars.slice(0,9600).join('')+'\n[导入节选，已省略中段]\n'+chars.slice(-6400).join('')
 validateMaterials([{name,text}])
 return {name,text,clipped}
}
// Bounded, sequential IPC chunks. No file paths or temporary files.
export function materialReader(){
 const uploads=new Map()
 return async ({id,name,offset,chunk,last})=>{
   const now=Date.now()
   for(const [key,item] of uploads)if(now-item.time>60000)uploads.delete(key)
   if(typeof id!=='string'||id.length>64||typeof name!=='string'||typeof chunk!=='string'||chunk.length>65536)throw Error('材料分片无效')
   if(offset===0&&uploads.size<4)uploads.set(id,{name,parts:[],bytes:0})
   const item=uploads.get(id)
   if(!item||item.name!==name||item.bytes!==offset)throw Error('导入已过期，请重新添加')
   const data=Buffer.from(chunk,'base64')
   item.bytes+=data.length;item.time=now
   if(!data.length||item.bytes>maxFile){uploads.delete(id);throw Error('文件为空或过大')}
   item.parts.push(data)
   if(!last)return {}
   uploads.delete(id)
   return {file:await extractMaterial(name,Buffer.concat(item.parts))}
 }
}
