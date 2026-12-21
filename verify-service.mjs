import {realpathSync,mkdirSync,mkdtempSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {delimiter,join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {execFileSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {fakeCli,removeTree,waitExit} from './tests/fixtures.mjs'
const dir=mkdtempSync(join(tmpdir(),'rt-daemon-'))
process.env.HOME=dir;process.env.USERPROFILE=dir
process.env.PATH=dir+delimiter+process.env.PATH
const {bus}=await import('./src/bus.mjs')
const b=bus()
const wait=async fn=>{for(const end=Date.now()+120000;Date.now()<end;){if(await fn())return;await delay(100)}throw Error('timeout')}
const request=(room,action='',op='read',body='')=>b.send({room,member:'claude',action,op,body})
fakeCli(dir,'claude',`// Pipes are asynchronous on macOS: exit only after the reply is flushed.
const out=s=>new Promise(()=>process.stdout.write(s+'\\n',()=>process.exit(0)))
let data=''
for await (const chunk of process.stdin)data+=chunk
const x=JSON.parse(data)
const {readFileSync,existsSync}=await import('node:fs')
if(x.shared)process.exit(4)
if(x.room==='two'||x.question||x.op==='plan'){
 if(readFileSync('marker.txt','utf8')!=='project-827')process.exit(5)
 if(!process.argv.includes(x.room==='two'?'Read,Glob,Grep,Bash':'Read,Glob,Grep,Bash,Edit,Write'))process.exit(6)
}
if(x.op==='implement'||x.op==='review'){
 if(process.argv[process.argv.indexOf('--permission-mode')+1]!== (x.op==='implement'?'acceptEdits':'plan'))process.exit(8)
 if(existsSync('marker.txt')||readFileSync('reference.bin')[1]!==255)process.exit(7)
}
if(x.room==='two'){return out(JSON.stringify({op:'say',body:readFileSync('marker.txt','utf8').repeat(900),note:'read'}))}
if(process.argv.includes('--effort')){
 const actual=process.argv[process.argv.indexOf('--effort')+1]
 const expected=x.op==='implement'||x.review?'medium':x.op||x.question?'high':'low'
 if(actual!==expected)process.exit(3)
}
if(x.op==='plan'){
 if(x.summary!=='synthesis')process.exit(2)
 return out(JSON.stringify({goal:'double',tasks:[{id:'T1',owner:'claude',inputs:['reference.bin'],files:['double.mjs'],acceptance:'double 3',title:'double a number'}]}))
}
if(x.op==='review'){return out(JSON.stringify({approved:true,reason:process.argv.slice(-4).join(' ')}))}
if(x.op==='implement'){return out(JSON.stringify({files:[{path:'double.mjs',content:'export default n=>2*n'}]}))}
if(x.question){return out('preamble <roundtable-final>'+(x.review?'synthesis':x.answer?'peer review [OK]':'independent draft')+'</roundtable-final>')}
console.log(JSON.stringify({op:'say',body:'memory-'+x.notes.length,note:x.room+'-saved'}))
`)
fakeCli(dir,'codex',`let input=''
for await(const chunk of process.stdin)input+=chunk
const x=JSON.parse(input.trim().split('\\n').at(-1))
console.log(x.op==='review'?JSON.stringify({approved:true,reason:'good'}):x.review?'synthesis':x.answer?'peer review [OK]':'codex draft')
`)
const stop=async()=>{
 if(!b.online())return
 const pid=b.get('pid')
 await b.send({stop:true});await wait(()=>!b.online());await waitExit(pid)
}
try{
 await Promise.all([b.start(),b.start()])
 assert.throws(()=>execFileSync(process.execPath,['background.mjs','serve'],{timeout:15000,stdio:'pipe'}),e=>e.stderr?.toString().includes('已有调度进程'))
 const worker=await import('./src/worker.mjs')
 let panel,fetchPage
 await worker.default({storage:{get:async()=>[]},panels:{handle:(key,fn)=>{if(key==='message-page')fetchPage=fn;if(key==='room')panel=fn}}})
 await panel({room:'one',op:'read',member:'claude',action:'start',effort:'auto'})
 await worker.deactivate()
 execFileSync(process.execPath,['cli.mjs','one','用户','say','hello'])
 await wait(()=>b.get('memory/one/claude')?.length)
 assert.equal((await request('one')).events.at(-1).body,'memory-0')
 await stop()
 await b.start()
 await request('one','','say','again')
 await wait(()=>b.get('members-v3')[0].state==='空闲')
 assert.equal((await request('one')).events.at(-1).body,'memory-1')
 const repo=join(realpathSync(dir),'demo')
 mkdirSync(repo)
 writeFileSync(join(repo,'reference.bin'),Buffer.from([0,255,1]))
 writeFileSync(join(repo,'marker.txt'),'project-827')
 b.set('project/two',{path:repo})
 b.set('project/paper',{path:repo})
 await request('two','start')
 await request('two','','say','another')
 await wait(()=>b.get('memory/two/claude')?.length)
 const preview=(await request('two')).events.at(-1)
 assert.ok(preview.detail&&preview.body.length<4000)
 await request('one','pause')
 await request('one','forget')
 assert.equal(b.get('memory/one/claude').length,0)
 assert.equal(b.get('memory/two/claude').length,1)
 const json=JSON.stringify({name:'测试',version:1,members:[
   {who:'claude',provider:'claude',role:'researcher'},
   {who:'审查员',provider:'claude',model:'sonnet',role:'reviewer'},
   {who:'codex',provider:'codex',role:'analyst'}
 ]})
 for(const teamMode of ['paused','only']){
   const state=await b.send({room:'paper',op:'read',action:'team-import',json,teamMode})
   assert.equal(state.peers.length,3)
   assert.ok(state.peers.every(p=>p.paused===(teamMode==='paused')))
 }
 await worker.default({storage:{get:async()=>[]},panels:{handle:(key,fn)=>{if(key==='message-page')fetchPage=fn;if(key==='room')panel=fn}}})
 const pages=[0,1].map(page=>fetchPage({room:'two',key:preview.detail,page}))
 assert.equal(pages.map(x=>x.text).join(''),'project-827'.repeat(900))
 const mode=await panel({room:'paper',op:'read',action:'permission',permission:'workspace'})
 assert.equal(mode.permission,'workspace')
 worker.deactivate()
 await request('paper','research','read','research question')
 await wait(()=>b.get('research/v1/paper')?.phase==='done')
 assert.equal(b.get('research/v1/paper').public.answer['审查员'],'independent draft')
 assert.equal(b.get('research/v1/paper').people.find(p=>p.who==='审查员').effort,'auto')
 const md=execFileSync(process.execPath,['reports.mjs','paper'],{encoding:'utf8'})
 assert.ok(md.includes('synthesis')&&md.includes('codex draft')&&md.includes('independent draft'))
 const parent=b.get('research/v1/paper').id
 const ref={round:parent,phase:'summary',kind:'review'}
 const handlers={}
 await worker.default({storage:{get:async()=>[]},panels:{handle:(key,fn)=>{handlers[key]=fn}}})
 try{
   const next=await handlers.room({room:'paper',op:'read',action:'research',body:'check again',continuation:ref})
   assert.deepEqual(next.study.source,ref)
   assert.notEqual(next.study.round,parent)
   await wait(()=>b.get('research/v1/paper')?.phase==='done')
   const history=await handlers['studio-history']({room:'paper'})
   assert.equal(history.items.length,2)
   assert.deepEqual(history.items[0].source,ref)
   assert.equal(history.items[1].round,parent)
   const exported=execFileSync(process.execPath,['reports.mjs','paper',next.study.round],{encoding:'utf8'})
   assert.ok(exported.includes(parent)&&exported.includes('check again')&&!exported.includes('preamble'))
   console.log('PASS worker -> daemon -> linked continuation -> history and Markdown')
 }finally{await worker.deactivate()}
 const git=(...args)=>execFileSync('git',['-c','user.name=Test','-c','user.email=test@localhost',...args],{cwd:repo,encoding:'utf8'}).trim()
 git('init','-q')
 writeFileSync(join(repo,'run.test.mjs'),"import assert from 'node:assert/strict';import double from './double.mjs';assert.equal(double(3),6)")
 git('add','.');git('commit','-qm','base')
 await b.send({room:'paper',op:'read',action:'plan-generate',repo,test:'node',version:0})
 await wait(()=>b.get('plan/paper')?.status==='draft')
 const draft=b.get('plan/paper')
 assert.equal(draft.dir,undefined)
 await b.send({room:'paper',op:'read',action:'permission',permission:'read'})
 await assert.rejects(b.send({room:'paper',op:'read',action:'plan-approve',version:1,hash:draft.hash}),/只读/)
 await b.send({room:'paper',op:'read',action:'permission',permission:'workspace'})
 await b.send({room:'paper',op:'read',action:'plan-approve',version:1,hash:draft.hash})
 await wait(()=>b.get('plan/paper')?.status==='done')
 const done=b.get('plan/paper')
 assert.equal(done.tasks[0].reviewer,'审查员')
 assert.equal(done.spec.people.find(p=>p.who==='审查员').effort,'auto')
 assert.equal(done.tasks[0].review,'--model sonnet --effort high')
 assert.deepEqual(done.effortLog.map(x=>[x.op,x.effort]),[['implement','medium'],['review','high']])
 git('apply','--check',done.patch)
 assert.equal(git('status','--porcelain'),'')
 console.log('PASS research -> plan -> approval -> test -> cross-review -> patch')
 console.log('PASS research via service and publication export')
 console.log('PASS detached service, exclusive lock, idle CLI wake, restart, scoped memory, forget')
}finally{await stop();b.db.close();await removeTree(dir)}
