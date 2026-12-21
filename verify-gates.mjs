import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdirSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {detect,run} from './src/gates.mjs'
import {removeTree} from './tests/fixtures.mjs'

function fixture(t){
 const repo=mkdtempSync(join(tmpdir(),'orca-gates-'))
 // An aborted gate on Windows can hold the directory briefly after the abort returns.
 t.after(()=>removeTree(repo))
 const write=(file,text='')=>writeFileSync(join(repo,file),text)
 const configure=gates=>write('.orca/gates.json',JSON.stringify(gates))
 mkdirSync(join(repo,'tests'))
 mkdirSync(join(repo,'.orca'))
 return {repo,write,configure,log:join(repo,'gate.log')}
}

test('推断独立门禁，按名称覆盖并追加',t=>{
 const {repo,write,configure}=fixture(t)
 assert.deepEqual(detect(repo),[])
 write('tests/x.test.mjs')
 const node={name:'node-test',cmd:['node','--test'],timeout:1800000,required:true}
 assert.deepEqual(detect(repo),[node])
 write('verify-a.mjs')
 write('package.json',JSON.stringify({scripts:{test:'node --test'}}))
 write('pyproject.toml','[tool.pytest.ini_options]\n')
 const gates=detect(repo)
 assert.deepEqual(gates.map(g=>g.cmd),[node.cmd,['npm','test'],['python','-m','pytest']])
 assert.ok(gates.every(g=>g.required))
 configure([{...node,timeout:12345},{name:'extra',cmd:['./verify-a.mjs'],required:false}])
 assert.deepEqual(detect(repo),[{...node,timeout:12345},...gates.slice(1),{name:'extra',cmd:['./verify-a.mjs'],required:false,timeout:1800000}])
})

test('必需失败阻断，仍报告所有门禁，可选失败和跳过保留说明',async t=>{
 const {repo,configure,log}=fixture(t)
 const missing={name:'missing',cmd:['node','nonexistent.mjs'],required:false}
 const required={name:'must',cmd:['node','-e','process.exit(1)'],required:true}
 configure([required,missing])
 const failed=await run(detect(repo),repo,log)
 assert.equal(failed.ok,false)
 for(const text of [failed.summary,readFileSync(log,'utf8')]){
   assert.match(text,/must：失败/)
   assert.match(text,/missing：失败/)
 }
 configure([missing,{...required,cmd:['node','-e','process.exit(process.env.GATE_OK==="yes"?0:1)'],env:{GATE_OK:'yes'}},
   {name:'skip',cmd:['node','-e','process.exit(127)'],required:false}])
 const result=await run(detect(repo),repo,log)
 assert.equal(result.ok,true)
 assert.match(result.gateNotes[0],/^missing：失败/)
 assert.match(result.gateNotes[1],/^skip：跳过.*127/)
 await assert.rejects(run(detect(repo),repo,log,AbortSignal.abort()),{name:'AbortError'})
})

test('拒绝非法命令和无效字段',t=>{
 const {repo,configure}=fixture(t)
 for(const override of [{cmd:['bash']},{cmd:['../outside']},{cmd:['node',1]},{timeout:0},{required:'false'},{env:{A:1}}]){
   configure([{name:'bad',cmd:['node'],...override}])
   assert.throws(()=>detect(repo),/门禁/)
 }
})

function countedGate(t,body,timeout=30000){
 const {repo,write,configure,log}=fixture(t)
 write('attempts')
 write('gate.mjs',`
   import {appendFileSync,readFileSync} from 'node:fs'
   appendFileSync('attempts','x')
   const count=readFileSync('attempts','utf8').length
   console.log('attempt-'+count)
   ${body}
 `)
 configure([{name:'check',cmd:['node','gate.mjs'],timeout}])
 return {
   start:signal=>run(detect(repo),repo,log,signal),
   count:()=>readFileSync(join(repo,'attempts'),'utf8').length,
   output:()=>readFileSync(log,'utf8')
 }
}

test('必需门禁进程首次超时，在同一目录重跑通过并保留两次输出',async t=>{
 const gate=countedGate(t,'if(count===1)setTimeout(()=>{},60000)',5000)
 const result=await gate.start()
 assert.equal(result.ok,true)
 assert.equal(gate.count(),2)
 assert.deepEqual(result.gateNotes,['check：首次超时，重跑通过（机器可能繁忙）'])
 assert.match(gate.output(),/check：失败：超时.*attempt-1.*check：通过.*attempt-2/s)
 assert.doesNotMatch(result.summary,/attempt-1/)
})

for(const marker of ['test timed out after 1000ms','超时（超过 600 秒被终止）']){
 test('测试框架报告超时只重跑一次，失败摘要取第二次输出 '+marker,async t=>{
   const gate=countedGate(t,`console.error(${JSON.stringify(marker)});process.exitCode=1`)
   const result=await gate.start()
   assert.equal(result.ok,false)
   assert.equal(gate.count(),2)
   assert.match(gate.output(),/attempt-1.*attempt-2/s)
   assert.match(result.summary,/check：失败.*已重跑一次.*attempt-2/s)
   assert.doesNotMatch(result.summary,/attempt-1/)
 })
}

test('普通断言失败不重跑',async t=>{
 const gate=countedGate(t,"import assert from 'node:assert/strict';assert.fail('ordinary failure')")
 const result=await gate.start()
 assert.equal(result.ok,false)
 assert.match(result.summary,/ordinary failure/)
 assert.equal(gate.count(),1)
})

test('门禁执行中中止不重跑',async t=>{
 const gate=countedGate(t,"console.error('test timed out after 1000ms');setTimeout(()=>{},60000)")
 const controller=new AbortController()
 const timer=setInterval(()=>{
   if(gate.count())controller.abort()
 },50)
 try{
   await assert.rejects(gate.start(controller.signal),{name:'AbortError'})
   assert.equal(gate.count(),1)
 }finally{
   clearInterval(timer)
 }
})
