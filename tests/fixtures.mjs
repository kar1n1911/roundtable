// Test helpers shared by the verify scripts on macOS, Linux and Windows.
import {execFileSync} from 'node:child_process'
import {rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {crc32,deflateRawSync} from 'node:zlib'

/**
 * Writes an executable Node script called `name` into dir. Windows gets an npm-style
 * .cmd shim, which also exercises the shim resolution in src/platform.mjs.
 */
export function fakeCli(dir,name,source){
 // CommonJS everywhere, so both require() and await work on every Node 22 release.
 source='(async()=>{\n'+source+'\n})().catch(e=>{console.error(e);process.exit(1)})\n'
 if(process.platform!=='win32')return writeFileSync(join(dir,name),'#!/usr/bin/env node\n'+source,{mode:0o700})
 writeFileSync(join(dir,name+'.cjs'),source)
 writeFileSync(join(dir,name+'.cmd'),'@ECHO off\r\n"%~dp0\\node.exe" "%~dp0\\'+name+'.cjs" %*\r\n')
}

/**
 * Waits for a stopped background service to exit. On Windows a live process keeps its
 * working directory, the data directory, from being removed. Reports slow exits and ends
 * a process that never exits, so a test fails on its own assertions rather than cleanup.
 */
export async function waitExit(pid,ms=30000){
 if(!pid)return
 const start=Date.now()
 for(;;){
   try{process.kill(pid,0)}catch(e){
     if(e.code!=='ESRCH')throw e
     const elapsed=Date.now()-start
     if(elapsed>2000)console.log('background '+pid+' exited after '+elapsed+' ms')
     return
   }
   if(Date.now()-start>ms){
     console.log('background '+pid+' still running '+ms+' ms after stop; ending it')
     try{process.kill(pid)}catch{}
     await delay(1000)
     return
   }
   await delay(100)
 }
}

/**
 * Removes a test directory after a detached background service has been stopped.
 * The service stops answering before its process exits, and Windows refuses to remove
 * a directory that a live process still uses as its working directory. rmSync's own
 * maxRetries does not cover the EBUSY that the first rmdir reports, so retry here.
 */
export async function removeTree(dir,ms=20000){
 for(const end=Date.now()+ms;;){
   try{return rmSync(dir,{recursive:true,force:true})}
   catch(e){
     if(!['EBUSY','EPERM','ENOTEMPTY'].includes(e.code))throw e
     if(Date.now()>end){
       if(process.platform==='win32')try{
         const script="Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*node*' } | ForEach-Object { \"$($_.ProcessId) $($_.ParentProcessId) $($_.CommandLine)\" }"
         console.log('Node processes while removing '+dir+':\n'+execFileSync('powershell',['-NoProfile','-Command',script],{encoding:'utf8',windowsHide:true}))
       }catch{}
       throw e
     }
   }
   await delay(250)
 }
}

/** A minimal .docx: one paragraph per line, compressed like Word does. */
export function writeDocx(text){
 const esc=s=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
 const body=text.split('\n').map(line=>'<w:p><w:r>'+line.split('\t').map(t=>'<w:t xml:space="preserve">'+esc(t)+'</w:t>').join('<w:tab/>')+'</w:r></w:p>').join('')
 const files=[
   ['[Content_Types].xml','<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'],
   ['word/document.xml','<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'+body+'</w:body></w:document>']
 ]
 const local=[],central=[]
 let offset=0
 for(const [name,content] of files){
   const data=Buffer.from(content),packed=deflateRawSync(data),file=Buffer.from(name)
   const head=Buffer.alloc(30)
   head.writeUInt32LE(0x04034b50,0);head.writeUInt16LE(20,4);head.writeUInt16LE(8,8)
   head.writeUInt32LE(crc32(data),14);head.writeUInt32LE(packed.length,18);head.writeUInt32LE(data.length,22);head.writeUInt16LE(file.length,26)
   const dir=Buffer.alloc(46)
   dir.writeUInt32LE(0x02014b50,0);dir.writeUInt16LE(20,4);dir.writeUInt16LE(20,6);dir.writeUInt16LE(8,10)
   dir.writeUInt32LE(crc32(data),16);dir.writeUInt32LE(packed.length,20);dir.writeUInt32LE(data.length,24);dir.writeUInt16LE(file.length,28);dir.writeUInt32LE(offset,42)
   local.push(head,file,packed);central.push(dir,file)
   offset+=head.length+file.length+packed.length
 }
 const size=central.reduce((n,b)=>n+b.length,0),end=Buffer.alloc(22)
 end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(files.length,8);end.writeUInt16LE(files.length,10);end.writeUInt32LE(size,12);end.writeUInt32LE(offset,16)
 return Buffer.concat([...local,...central,end])
}
