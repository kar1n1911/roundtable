import {execute,inWorkspace,command} from './src/runtime.mjs'
import {execFileSync} from 'node:child_process'
import {realpathSync,existsSync,mkdirSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import assert from 'node:assert/strict'
const base=realpathSync(mkdtempSync(join(tmpdir(),'rt-native-'))),root=join(base,'中文 project')
const previous=process.env.PATH
try{
 mkdirSync(root)
 const body='原生文档 '+Date.now()
 const doc=execFileSync('/usr/bin/textutil',['-convert','docx','-format','txt','-stdin','-stdout','-encoding','UTF-8'],{input:body})
 writeFileSync(join(root,'原文.docx'),doc)
 process.env.PATH=base+':'+previous
 const access={root,mode:'read'},board={events:[],tasks:[],access}
 for(const runtime of ['claude','codex','agy']){
   const p={runtime,who:runtime,role:'analyst',room:'demo'}
   writeFileSync(join(base,runtime),`#!/usr/bin/env node
const {execFileSync}=require('node:child_process')
const input=process.argv.join(' ')+require('node:fs').readFileSync(0,'utf8')
if(!input.includes('原生工具')||input.includes('不调用外部工具')||input.includes('projectRead'))process.exit(1)
const mode=process.argv[process.argv.indexOf('--model')+1]
const flag=k=>process.argv[process.argv.indexOf(k)+1]
const runtime=require('node:path').basename(process.argv[1])
if(runtime==='codex'&&flag('--sandbox')!==({read:'read-only',workspace:'workspace-write',full:'danger-full-access'})[mode])process.exit(4)
if(runtime==='claude'){
 if(flag('--permission-mode')!==(mode==='read'?'plan':'acceptEdits'))process.exit(5)
 if(flag('--tools').includes('Write')!==(mode!=='read')||process.argv.includes('--restricted')!==(mode!=='full'))process.exit(6)
}
if(runtime==='agy'&&JSON.parse(flag('--settings')).allowNonWorkspaceAccess!==(mode==='full'))process.exit(7)
const body=execFileSync('/usr/bin/textutil',['-convert','txt','-stdout','原文.docx'],{encoding:'utf8'})
console.log(JSON.stringify({op:'say',body}))
`,{mode:0o700})
   for(const mode of ['read','workspace','full','read']){
     const result=await execute({...p,model:mode},{...board,access:{root,mode}},new AbortController().signal)
     assert.equal(result.body.trim(),body)
   }
   assert.deepEqual(command(p,'','',undefined,'full'),command(p,'',''))
   assert.throws(()=>command(p,'','',root,'unknown'),/权限/)
   assert.ok(existsSync(join(root,'原文.docx')))
   await inWorkspace(p,null,'',{},(_,data,cwd)=>assert.equal(cwd,undefined))
 }
 for(const runtime of ['oauth','local','orca-chat']){
   const result=await inWorkspace({runtime},access,'',{},(_,x,cwd)=>{
     assert.equal(cwd,undefined)
     if(x.shared.length===1)return {projectRead:[{path:'原文.docx'}]}
     return x.shared[1].error
   })
   assert.match(result,/二进制/)
 }
 assert.equal(command({runtime:'claude'},'','')[1].includes('Read,Glob,Grep,Bash'),false)
 assert.throws(()=>inWorkspace({runtime:'codex'},{root,revoked:true},'',{},()=>{}))
 console.log('PASS native cwd and real DOCX via simulated Claude, Codex, agy, text-only fallback and isolation')
}finally{process.env.PATH=previous;rmSync(base,{recursive:true,force:true})}
