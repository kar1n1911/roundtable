import {execute,inWorkspace,command,cliTimeout} from './src/runtime.mjs'
import {realpathSync,existsSync,mkdirSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {delimiter,join} from 'node:path'
import {fakeCli,writeDocx} from './tests/fixtures.mjs'
import assert from 'node:assert/strict'
const base=realpathSync(mkdtempSync(join(tmpdir(),'rt-native-'))),root=join(base,'中文 project')
const previous=process.env.PATH
try{
 mkdirSync(root)
 const body='原生文档 '+Date.now()
 writeFileSync(join(root,'原文.docx'),writeDocx(body))
 process.env.PATH=base+delimiter+previous
 const reader=JSON.stringify(new URL('./src/docx.mjs',import.meta.url).href)
 const access={root,mode:'read'},board={events:[],tasks:[],access}
 for(const runtime of ['claude','codex','agy']){
   const p={runtime,who:runtime,role:'analyst',room:'demo'}
   fakeCli(base,runtime,`
const input=process.argv.join(' ')+require('node:fs').readFileSync(0,'utf8')
if(!input.includes('原生工具')||input.includes('不调用外部工具')||input.includes('projectRead'))process.exit(1)
const mode=process.argv[process.argv.indexOf('--model')+1]
const flag=k=>process.argv[process.argv.indexOf(k)+1]
const runtime=require('node:path').basename(process.argv[1]).replace(/\.cjs$/,'')
if(runtime==='codex'&&flag('--sandbox')!==({read:'read-only',workspace:'workspace-write',full:'danger-full-access'})[mode])process.exit(4)
if(runtime==='claude'){
 if(flag('--permission-mode')!==(mode==='read'?'plan':'acceptEdits'))process.exit(5)
 if(flag('--tools').includes('Write')!==(mode!=='read')||process.argv.includes('--restricted')!==(mode!=='full'))process.exit(6)
}
if(runtime==='agy'&&JSON.parse(flag('--settings')).allowNonWorkspaceAccess!==(mode==='full'))process.exit(7)
import(${reader}).then(({docxText})=>console.log(JSON.stringify({op:'say',body:docxText(require('node:fs').readFileSync('原文.docx'))})))
`)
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
 {
  const none={},key='ROUNDTABLE_CLI_TIMEOUT_MS'
  assert.equal(cliTimeout(root,'read',none),150000)
  assert.equal(cliTimeout(root,undefined,none),150000)
  assert.equal(cliTimeout(undefined,'scratch',none),150000)
  assert.equal(cliTimeout(undefined,'full',none),150000)
  assert.equal(cliTimeout(root,'scratch',none),600000)
  assert.equal(cliTimeout(root,'workspace',none),1200000)
  assert.equal(cliTimeout(root,'full',none),1200000)
  assert.equal(cliTimeout(root,'read',{[key]:'90000'}),90000)
  assert.equal(cliTimeout(root,'scratch',{[key]:'90000'}),90000)
  assert.equal(cliTimeout(undefined,'scratch',{[key]:'90000'}),90000)
  assert.equal(cliTimeout(root,'workspace',{[key]:'90000'}),90000)
  assert.equal(cliTimeout(root,'scratch',{[key]:'99999999'}),1800000)
  assert.equal(cliTimeout(root,'full',{[key]:'99999999'}),1800000)
  for(const bad of ['','0','-5','1.5','abc','1e3','12s',' ']){
   assert.equal(cliTimeout(root,'read',{[key]:bad}),150000)
   assert.equal(cliTimeout(undefined,'scratch',{[key]:bad}),150000)
   assert.equal(cliTimeout(root,'scratch',{[key]:bad}),600000)
   assert.equal(cliTimeout(root,'workspace',{[key]:bad}),1200000)
   assert.equal(cliTimeout(root,'full',{[key]:bad}),1200000)
  }
 }
 console.log('PASS native cwd and real DOCX via simulated Claude, Codex, agy, text-only fallback and isolation')
}finally{process.env.PATH=previous;rmSync(base,{recursive:true,force:true})}
