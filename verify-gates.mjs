import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {detect,run} from './src/gates.mjs'

function fixture(t){
 const repo=mkdtempSync(join(tmpdir(),'orca-gates-'))
 t.after(()=>rmSync(repo,{recursive:true,force:true,maxRetries:5}))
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
