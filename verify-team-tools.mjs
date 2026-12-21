import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {basename,delimiter,join} from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {setTimeout as delay} from 'node:timers/promises'
import {fakeCli} from './tests/fixtures.mjs'

const dir=mkdtempSync(join(tmpdir(),'rt-mcp-'))
process.env.HOME=dir;process.env.USERPROFILE=dir
process.env.PATH=dir+delimiter+process.env.PATH
const {bus}=await import('./src/bus.mjs')
const b=bus(),room='test'
fakeCli(dir,'claude',`let data=''
for await(const chunk of process.stdin)data+=chunk
const x=JSON.parse(data)
if(x.question){
 // The 'second' study is cancelled mid-flight, so it must outlast slow CI machines.
 await new Promise(resolve=>setTimeout(resolve,JSON.stringify(x.question).includes('second')?20000:300))
 console.log('preamble <roundtable-final>'+(x.review?'complete summary':x.answer?'correct [OK]':'hidden draft')+'</roundtable-final>')
}else console.log(JSON.stringify(x.events.at(-1)?.who==='Tester'?{op:'say',body:'reply'}:{op:'pass'}))
`)
async function rpc(name,args={},fail=false){
 const request={id:1,jsonrpc:'2.0',method:name?'tools/call':'tools/list',params:{name,arguments:args}}
 const child=promisify(execFile)(process.execPath,['mcp.mjs'],{timeout:60000,windowsHide:true})
 child.child.stdin.end(JSON.stringify(request)+'\n')
 const res=JSON.parse((await child).stdout).result
 if(!name)return res.tools.map(t=>t.name)
 assert.equal(!!res.isError,fail,res.content[0].text)
 return fail?res.content[0].text:JSON.parse(res.content[0].text)
}
try{
 assert.deepEqual(await rpc(),['roundtable','list_teams','team_status','ask_team','research','run_team','research_control','wait_result'])
 assert.equal((await rpc('list_teams')).online,false)
 await rpc('team_status',{room},true)
 await b.start()
 const resume=['one','two'],json=JSON.stringify({name:'Test',version:1,members:resume.map(who=>({who,provider:'claude',role:'analyst'}))})
 await b.send({room,op:'read',action:'team-import',teamMode:'paused',json})
 assert.deepEqual((await rpc('list_teams')).teams,[{room,project:'',active:0,total:2}])
 const ask={room,who:'Tester',body:'hello'}
 for(const changes of [{},{resume:['missing']},{resume,who:'one'},{resume,permission:'full'},{resume,action:'plan-approve'}])await rpc('ask_team',{...ask,...changes},true)
 assert.ok((await rpc('team_status',{room})).members.every(p=>p.excluded&&p.health==='ok'&&p.paused))
 const first=await rpc('ask_team',{...ask,resume:['one']})
 const answer=await rpc('wait_result',{room,round:first.round,seconds:5})
 assert.equal(answer.status,'done')
 assert.equal(answer.answers[0].body,'reply')
 const second=await rpc('ask_team',ask)
 assert.equal((await rpc('wait_result',{room,round:second.round,seconds:5})).status,'done')
 await rpc('wait_result',{room,round:first.round},true)
 const third=await rpc('ask_team',ask)
 assert.equal((await rpc('wait_result',{room,round:third.round,seconds:5})).answers[0].who,'one')
 await rpc('research',{room,body:'test'},true)
 const {round}=await rpc('research',{room,body:'study',resume:['two']})
 const pending=await rpc('wait_result',{room,round,seconds:0})
 assert.equal(pending.status,'pending')
 assert.ok(!JSON.stringify(pending).includes('hidden draft'))
 await rpc('ask_team',ask,true)
 await rpc('wait_result',{room:'wrong',round},true)
 const result=await rpc('wait_result',{room,round,seconds:6})
 assert.equal(result.status,'done')
 assert.equal(result.summary,'complete summary')
 await b.send({room,op:'read',action:'pause',member:'two'})
 b.set('project/'+room,{path:dir})
 const project=basename(dir)
 await rpc('run_team',{project,body:'test',budget:1},true)
 const fresh=await rpc('run_team',{project,body:'second',all:true,budget:32})
 assert.equal(fresh.members.length,2)
 assert.equal((await rpc('wait_result',{room,seconds:0})).round,fresh.round)
 assert.equal((await rpc('wait_result',{room,round})).archived,true)
 await rpc('research_control',{room,round,operation:'cancel'},true)
 await rpc('research_control',{room,round:fresh.round,operation:'cancel'})
 assert.equal((await rpc('wait_result',{room})).status,'cancelled')
 console.log('PASS MCP discovery, paused seats, permissions, credits, round isolation, research and summary')
}finally{
 if(b.online())await b.send({stop:true})
 for(let i=0;i<60&&b.online();i++)await delay(100)
 b.db.close()
 rmSync(dir,{recursive:true,force:true})
}
