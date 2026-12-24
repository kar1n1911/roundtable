import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdirSync,mkdtempSync,readdirSync,readFileSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join} from 'node:path'
import { analyze } from '../src/plan/impact.mjs'
import {detect,run} from '../src/plan/gates.mjs'
import {removeTree} from './fixtures.mjs'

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

for(const file of ['verify-a.mjs','tests/verify-a.mjs'])test('单独推断 node-test '+file,t=>{
 const {repo,write}=fixture(t)
 write(file)
 assert.deepEqual(detect(repo),[{name:'node-test',cmd:['node','--test'],timeout:1800000,required:true}])
})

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

test('门禁已退出时，遗留的子进程不能拖住结果',async t=>{
 const {repo,configure,log}=fixture(t)
 const orphan=`const c=require('node:child_process').spawn(process.execPath,['-e','setTimeout(()=>{},20000)'],{stdio:'inherit',detached:true,windowsHide:true});c.unref();console.log('gate output')`
 configure([{name:'orphan',cmd:['node','-e',orphan],required:true}])
 const began=Date.now(),result=await run(detect(repo),repo,log)
 assert.equal(result.ok,true,result.summary)
 assert.ok(Date.now()-began<15000)
 assert.match(readFileSync(log,'utf8'),/gate output/)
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
   start:(signal,options={load:()=>0})=>run(detect(repo),repo,log,signal,options),
   count:()=>readFileSync(join(repo,'attempts'),'utf8').length,
   output:()=>readFileSync(log,'utf8')
 }
}

test('必需门禁进程首次超时，在同一目录重跑通过并保留两次输出',async t=>{
 const gate=countedGate(t,'if(count===1)setTimeout(()=>{},60000)',5000)
 const result=await gate.start()
 assert.equal(result.ok,true)
 assert.equal(result.timedOut,false)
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
   assert.equal(result.timedOut,true)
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
 assert.equal(result.timedOut,false)
 assert.match(result.summary,/ordinary failure/)
 assert.equal(gate.count(),1)
})

test('并发门禁按入队顺序执行，排队中止无需等前一组结束',async t=>{
 const first=countedGate(t,"await new Promise(resolve=>setTimeout(resolve,300));console.log('end',Date.now())")
 const skipped=countedGate(t,'')
 const last=countedGate(t,"console.log('start',Date.now())")
 const controller=new AbortController()
 let finished=false
 const a=first.start().finally(()=>{finished=true})
 const b=assert.rejects(skipped.start(controller.signal),{name:'AbortError'})
 const c=last.start()
 controller.abort()
 await b
 const abortedBeforeFinish=!finished
 const results=await Promise.all([a,c])
 assert.ok(abortedBeforeFinish)
 assert.ok(results.every(r=>r.ok))
 assert.equal(skipped.count(),0)
 assert.match(last.output(),/^等待其他门禁完成\n/)
 const end=Number(/end (\d+)/.exec(first.output())[1])
 const start=Number(/start (\d+)/.exec(last.output())[1])
 assert.ok(start>=end)
})

const firstTimeout="if(count===1){console.error('test timed out after 1000ms');process.exitCode=1}"

test('负载回落到核数才重跑',async t=>{
 const gate=countedGate(t,firstTimeout)
 let polls=0
 const load=()=>{
   assert.equal(gate.count(),1)
   return ++polls<3?3:2
 }
 const result=await gate.start(undefined,{load,cores:2,pollMs:20,maxWaitMs:30000})
 assert.ok(result.ok)
 assert.equal(polls,3)
 assert.equal(gate.count(),2)
 assert.match(gate.output(),/attempt-1.*等待负载回落耗时 [1-9]\d* ms.*attempt-2/s)
})

test('负载持续偏高时等满上限也重跑',async t=>{
 const gate=countedGate(t,firstTimeout)
 const result=await gate.start(undefined,{load:()=>3,cores:2,pollMs:20,maxWaitMs:100})
 assert.ok(result.ok)
 assert.equal(gate.count(),2)
 assert.ok(Number(/等待负载回落耗时 (\d+) ms/.exec(gate.output())[1])>=100)
})

test('等待负载时可中止并释放队列',async t=>{
 const gate=countedGate(t,firstTimeout)
 const controller=new AbortController()
 const load=()=>{
   setTimeout(()=>controller.abort(),10)
   return 3
 }
 await assert.rejects(gate.start(controller.signal,{load,cores:2}),{name:'AbortError'})
 assert.equal(gate.count(),1)
 assert.ok((await countedGate(t,'').start()).ok)
})

test('只按必需门禁末次失败判断是否纯超时',async t=>{
 const {repo,configure,log}=fixture(t)
 const timeout={name:'timeout',cmd:['node','-e',"console.error('test timed out after 1000ms');process.exitCode=1"]}
 const failure={name:'failure',cmd:['node','-e','process.exit(1)']}
 for(const required of [false,true]){
   configure([{...failure,required},timeout])
   const result=await run(detect(repo),repo,log,undefined,{load:()=>0})
   assert.equal(result.ok,false)
   assert.equal(result.timedOut,!required)
 }
 const gate=countedGate(t,firstTimeout+" else process.exitCode=1")
 const result=await gate.start()
 assert.equal(result.ok,false)
 assert.equal(result.timedOut,false)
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

const names = items => items.map(item => item.file)
function check(groups) {
  const items = [...groups.direct, ...groups.transitive, ...groups.strings]
  const files = new Set(names(items))
  assert.ok(items.length <= 60, `影响分析返回了 ${items.length} 项`)
  assert.equal(files.size, items.length, '影响分析结果有重复')
  for (const { file, reason } of items) {
    assert.ok(typeof reason === 'string' && reason.length > 0, file)
    assert.doesNotMatch(file, /(^|\/)(node_modules|\.git|\.orca)\//)
  }
  return files
}

function impactFixture(t) {
  const temp = mkdtempSync(join(tmpdir(), 'verify-impact-'))
  t.after(() => removeTree(temp))
  function put(file, content) {
    const path = join(temp, file)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, content)
  }
  put('src/background.mjs', [
    "throw Error('计划文件不存在')",
    "throw new Error('无法读取计划任务')",
    "throw Error('太短了')",
    "throw Error('not a Chinese error')"
  ].join('\n'))
  put('src/a.ts', "import type { Task } from './background.mjs'\nimport './c'")
  put('src/b.tsx', "import './a'")
  put('src/c.js', "import './b'")
  put('src/d.mjs', "import './c.js'")
  put('verify-too-deep.mjs', "import './src/d.mjs'")
  put('src/comment.js', "// import './background.mjs'\nconst example = \"require('./background.mjs')\"")
  put('tests/load.cjs', "require('../src/background.mjs')")
  put('verify-import.mjs', "await import('./src/background.mjs')")
  put('verify-run.mjs', "execFile(process.execPath, ['background.mjs'], { windowsHide: true })")
  put('tests/path.js', "read('src/background.mjs')")
  put('tests/nested/error.ts', 'assert.throws(run, /计划文件不存在/)')
  put('verify-error.mjs', 'assert.throws(run, /无法读取计划任务/)')
  put('tests/short.js', 'assert.throws(run, /太短了|not a Chinese error/)')
  put('other.js', "read('src/background.mjs')")
  for (const dir of ['node_modules', '.git', '.orca']) {
    put(dir + '/verify-hidden.mjs', "import '../src/background.mjs'")
  }
  // An integration test can start a process without importing any of its modules.
  put('src/engine.mjs', 'throw Error(`无法初始化执行器${name}`)')
  put('src/service.mjs', "import { run } from './engine.mjs'")
  put('runner.mjs', "import './src/service.mjs'")
  put('verify-launch.mjs', "execFile(process.execPath, ['runner.mjs'], { windowsHide: true })")
  put('verify-message.mjs', 'assert.match(message, /无法初始化执行器/)')
  put('verify-both.mjs', "import './src/service.mjs'\nread('src/engine.mjs')")
  return {temp, put}
}

test('影响分析区分直接引用、传递引用和字符串，并排除隐藏目录', t => {
  const {temp} = impactFixture(t)
  const result = analyze(temp, ['src\\background.mjs', './src/background.mjs'])
  check(result)
  assert.deepEqual(names(result.direct), ['src/a.ts', 'tests/load.cjs', 'verify-import.mjs'])
  assert.deepEqual(names(result.transitive), ['src/b.tsx', 'src/c.js', 'src/d.mjs'])
  assert.deepEqual(names(result.strings), [
    'tests/nested/error.ts', 'tests/path.js', 'verify-error.mjs', 'verify-run.mjs'
  ])
})

test('影响分析空输入返回空分组', t => {
  const {temp} = impactFixture(t)
  assert.deepEqual(analyze(temp, []), { direct: [], transitive: [], strings: [] })
})

test('影响分析召回启动进程和匹配错误消息的测试', t => {
  const {temp} = impactFixture(t)
  const engine = analyze(temp, ['src/engine.mjs'])
  check(engine)
  assert.deepEqual(names(engine.direct), ['src/service.mjs'])
  assert.deepEqual(names(engine.transitive), ['runner.mjs', 'verify-both.mjs'])
  assert.deepEqual(names(engine.strings), ['verify-message.mjs', 'verify-launch.mjs'])
})

test('影响分析多个目标的直接引用优先且不重复', t => {
  const {temp} = impactFixture(t)
  const combined = analyze(temp, ['src/engine.mjs', 'src/service.mjs'])
  check(combined)
  assert.deepEqual(names(combined.direct), ['runner.mjs', 'verify-both.mjs'])
  assert.deepEqual(combined.transitive, [])
})

test('影响分析最多保留 60 项，直接引用优先', t => {
  const {temp, put} = impactFixture(t)
  for (let i = 0; i < 65; i++) put('tests/' + i + '.js', "import '../src/background.mjs'")
  const capped = analyze(temp, ['src/background.mjs'])
  assert.equal(check(capped).size, 60)
  assert.equal(capped.direct.length, 60)
})

const repo = dirname(import.meta.dirname)
function expectReaders(targets, expected) {
  const missing = []
  const found = check(analyze(repo, targets))
  for (const file of new Set(expected)) {
    if (!found.has(file)) missing.push(`${targets.join(', ')} → ${file}`)
  }
  assert.deepEqual(missing, [], '影响分析漏召回的文件')
}

test('实际仓库召回计划读取方和部分交付测试', () => {
  const planReaders = readdirSync(import.meta.dirname).filter(file =>
    /^verify-.*\.mjs$/.test(file) && readFileSync(join(import.meta.dirname, file), 'utf8').includes('src/plan/plans.mjs')
  ).map(file => 'tests/' + file)
  expectReaders(['src/plan/plans.mjs'], [...planReaders, 'src/team/team.mjs', 'tests/verify-plan.mjs'])
})

test('实际仓库召回构建、调度和服务测试', () => {
  // Native plans, collaboration and seven-member teams now share the build suite.
  expectReaders(['src/plan/build.mjs', 'src/plan/scheduler.mjs'], ['tests/verify-build.mjs', 'tests/verify-service.mjs'])
})
