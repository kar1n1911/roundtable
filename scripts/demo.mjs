import {mkdtempSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {resolveCommand} from '../src/platform.mjs'
import {execFileSync} from 'node:child_process'
const cwd=mkdtempSync(join(tmpdir(),'roundtable-example-'))
const git=(...args)=>execFileSync(...resolveCommand('git',['-c','user.name=Roundtable','-c','user.email=demo@localhost','-c','core.hooksPath=/dev/null',...args]),{cwd,windowsHide:true})
git('init','-q')
writeFileSync(join(cwd,'math.test.mjs'),`import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
test('中心化与方差',async()=>{
 for(const [name,value] of [['mean',3],['variance',8/3],['std',Math.sqrt(8/3)]]){
   if(!existsSync(name+'.mjs'))continue
   const fn=(await import('./'+name+'.mjs')).default
   assert.equal(fn([1,3,5]),value)
   assert.throws(()=>fn([]),RangeError)
 }
})
`)
git('add','math.test.mjs');git('commit','-qm','Initial contract')
console.log(cwd)
