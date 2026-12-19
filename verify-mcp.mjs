import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {existsSync,mkdtempSync,mkdirSync,readFileSync,rmSync,symlinkSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'

// The published manifest cannot carry machine paths, and Orca passes command and
// args to agents verbatim. The portable entry finds the installed copy at run time.
const here=fileURLToPath(new URL('.',import.meta.url))
const portable=JSON.parse(readFileSync(join(here,'src/mcp-portable.json'),'utf8'))
const manifest=JSON.parse(readFileSync(join(here,'orca-plugin.json'),'utf8'))
// Orca hands the same entry to agents on macOS, Linux and Windows; Node is the common runtime.
assert.equal(portable.command,'node')
for(const arg of portable.args){
 assert.ok(arg.length<=4096&&!/[\0\r\n]/.test(arg))
 // Claude Code expands ${VAR} in MCP configs. Keep expansion to the shell.
 assert.ok(!arg.includes('${'))
}
const declared=manifest.contributes.mcpServers
if(declared?.[0]?.command==='node')assert.deepEqual(declared,[portable])
else assert.deepEqual(declared?.[0]?.args,[join(here,'mcp.mjs')],'Run node configure.mjs or check the clean filter')

// The studio always opens the bundled main.roundtable. Orca's untitled-file entry would
// only scatter empty .roundtable files through projects.
assert.equal(manifest.contributes.newFiles,undefined)
assert.ok(existsSync(join(here,'main.roundtable')))
// Orca keys installs by repository owner, so a fork must not open this repository's key.
const {pluginKey}=await import('./src/worker.mjs')
const worker=(...dirs)=>pathToFileURL(join(tmpdir(),...dirs,'src','worker.mjs')).href
assert.equal(pluginKey(worker('orca','plugins','someone.roundtable','f'.repeat(64))),'someone.roundtable')
assert.equal(pluginKey(worker('checkout','roundtable')),'local.roundtable')

const tmp=mkdtempSync(join(tmpdir(),'roundtable-mcp-'))
function install(data,hash='a'.repeat(64)){
 const dir=join(data,'plugins','kar1n1911.roundtable')
 mkdirSync(dir,{recursive:true})
 symlinkSync(here,join(dir,hash),process.platform==='win32'?'junction':'dir')
 writeFileSync(join(dir,'current'),hash)
}
function launch(env,requests=[]){
 return new Promise((resolve,reject)=>{
   const child=spawn(portable.command,portable.args,{cwd:tmp,env:{PATH:process.env.PATH,...env},stdio:['pipe','pipe','pipe']})
   let out='',err=''
   const timer=setTimeout(()=>{child.kill();reject(Error('MCP timeout '+err))},15000)
   child.stdout.on('data',d=>{
     out+=d
     const replies=out.trim().split('\n').filter(Boolean)
     if(requests.length&&replies.length>=requests.length)child.stdin.end()
   })
   child.stderr.on('data',d=>{err+=d})
   child.on('close',code=>{clearTimeout(timer);resolve({code,err,replies:out.trim().split('\n').filter(Boolean).map(x=>JSON.parse(x))})})
   if(!requests.length)child.stdin.end()
   for(const r of requests)child.stdin.write(JSON.stringify({jsonrpc:'2.0',...r})+'\n')
 })
}
const calls=[
 {id:1,method:'initialize',params:{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'verify',version:'0'}}},
 {id:2,method:'tools/list'},
 {id:3,method:'tools/call',params:{name:'list_teams',arguments:{}}}
]
function check({code,err,replies}){
 assert.equal(code,0,err)
 const byId=Object.fromEntries(replies.map(r=>[r.id,r]))
 assert.deepEqual(byId[1].result.serverInfo,{name:'roundtable',version:manifest.version})
 const names=byId[2].result.tools.map(t=>t.name)
 for(const name of ['roundtable','list_teams','team_status','run_team','wait_result'])assert.ok(names.includes(name),name)
 assert.deepEqual(JSON.parse(byId[3].result.content[0].text),{online:false,teams:[]})
}
try{
 // Orca agent sessions export ORCA_USER_DATA_PATH.
 const data=join(tmp,'orca-data'),home=join(tmp,'home')
 mkdirSync(home)
 install(data)
 check(await launch({HOME:home,USERPROFILE:home,ORCA_USER_DATA_PATH:data,SystemRoot:process.env.SystemRoot},calls))

 // Clients that pass a minimal environment still reach Orca's default data folder.
 const fallback=join(tmp,'fallback')
 const defaults={darwin:[{HOME:fallback},join(fallback,'Library','Application Support','orca')],win32:[{USERPROFILE:fallback,APPDATA:join(fallback,'AppData','Roaming'),SystemRoot:process.env.SystemRoot},join(fallback,'AppData','Roaming','orca')]}
 const [fallbackEnv,fallbackData]=defaults[process.platform]??[{HOME:fallback},join(fallback,'.config','orca')]
 install(fallbackData,'b'.repeat(64))
 check(await launch(fallbackEnv,calls))
 if(process.platform==='linux'){
   install(join(tmp,'xdg','orca'),'d'.repeat(64))
   check(await launch({HOME:join(tmp,'nowhere'),XDG_CONFIG_HOME:join(tmp,'xdg')},calls))
 }

 // Missing install, or a pointer to a removed version, fails with a clear message.
 const empty=await launch({HOME:join(tmp,'nowhere'),USERPROFILE:join(tmp,'nowhere'),APPDATA:join(tmp,'nowhere'),SystemRoot:process.env.SystemRoot})
 assert.equal(empty.code,1)
 assert.match(empty.err,/Roundtable MCP: no installed plugin/)
 writeFileSync(join(data,'plugins','kar1n1911.roundtable','current'),'c'.repeat(64))
 const stale=await launch({HOME:home,USERPROFILE:home,ORCA_USER_DATA_PATH:data,SystemRoot:process.env.SystemRoot})
 assert.equal(stale.code,1)
 assert.match(stale.err,/no installed plugin/)
 console.log('PASS portable manifest entry, bundled studio file, plugin key, Orca data path, platform default folder, initialize, tools, offline list, missing and stale installs')
}finally{rmSync(tmp,{recursive:true,force:true})}
