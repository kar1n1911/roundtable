// Reads the text of a .docx without external tools, so Word import works on every platform.
import {inflateRawSync} from 'node:zlib'

const limit=24*1024*1024
function entry(zip,wanted){
 // The central directory sits before the end record, which may be followed by a comment.
 let end=-1
 for(let i=zip.length-22;i>=Math.max(0,zip.length-65557);i--)if(zip.readUInt32LE(i)===0x06054b50){end=i;break}
 if(end<0)throw Error()
 const count=zip.readUInt16LE(end+10)
 let at=zip.readUInt32LE(end+16)
 for(let n=0;n<count;n++){
   if(zip.readUInt32LE(at)!==0x02014b50)throw Error()
   const method=zip.readUInt16LE(at+10),size=zip.readUInt32LE(at+20),raw=zip.readUInt32LE(at+24)
   const nameLength=zip.readUInt16LE(at+28),extra=zip.readUInt16LE(at+30),comment=zip.readUInt16LE(at+32)
   const local=zip.readUInt32LE(at+42)
   const name=zip.subarray(at+46,at+46+nameLength).toString('utf8')
   at+=46+nameLength+extra+comment
   if(name!==wanted)continue
   if(zip.readUInt32LE(local)!==0x04034b50||raw>limit)throw Error()
   const start=local+30+zip.readUInt16LE(local+26)+zip.readUInt16LE(local+28)
   const data=zip.subarray(start,start+size)
   if(method===0)return data
   if(method===8)return inflateRawSync(data,{maxOutputLength:limit})
   throw Error()
 }
 throw Error()
}
const entities={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"}
const decode=s=>s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi,(m,e)=>e[0]==='#'?String.fromCodePoint(e[1]==='x'||e[1]==='X'?parseInt(e.slice(2),16):Number(e.slice(1))):entities[e]??m)

export function docxText(zip){
 let xml
 try{xml=entry(zip,'word/document.xml').toString('utf8')}catch{throw Error('无法提取文字，请检查格式、文档大小或密码保护')}
 const body=xml.replace(/<w:(?:del|instrText|delText)\b[^>]*>[\s\S]*?<\/w:(?:del|instrText|delText)>/g,'')
 const paragraphs=body.split(/<\/w:p>/).map(p=>{
   let text=''
   for(const m of p.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:(tab|br|cr)\b[^>]*\/>/g))text+=m[1]!==undefined?decode(m[1]):m[2]==='tab'?'\t':'\n'
   return text
 })
 return paragraphs.join('\n').replace(/\n+$/,'')
}
