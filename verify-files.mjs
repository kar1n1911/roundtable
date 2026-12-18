import {withProject} from './src/project-read.mjs'
import {mkdirSync,realpathSync,symlinkSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import assert from 'node:assert/strict'
const dir=realpathSync(mkdtempSync(join(tmpdir(),'rt-files-'))),root=join(dir,'repo')
try{
 mkdirSync(join(root,'src'),{recursive:true})
 writeFileSync(join(root,'src','file.js'),'const sentinel=827\n'+'x\n'.repeat(210)+'end')
 writeFileSync(join(dir,'outside'),'private')
 symlinkSync(dir,join(root,'link'))
 writeFileSync(join(root,'.env'),'private')
 writeFileSync(join(root,'key.txt'),'-----BEGIN RSA PRIVATE KEY-----')
 writeFileSync(join(root,'data.bin'),Buffer.from([0,2,3]))
 await withProject(null,'',{},(_,data)=>assert.equal(data.shared,undefined))
 let n=0
 const reply=await withProject({root},'',{},(_,data)=>{
   assert(!JSON.stringify(data).includes(dir))
   const r=data.shared
   switch(n++){
     case 0:
       assert.deepEqual(r[0].entries,['data.bin','key.txt','src/'])
       return JSON.stringify({projectRead:[{path:'src'},{query:'sentinel'}]})
     case 1:
       assert.equal(r[2].hits[0].path,'src/file.js')
       return {projectRead:[{path:'src/file.js'}]}
     case 2:
       assert.match(r[3].content,/827/)
       return {projectRead:[{path:'src/file.js',line:r[3].next},...['.env','../outside','/etc/passwd','link/outside','key.txt','data.bin','src/../../outside'].map(path=>({path}))]}
     case 3:
       assert.match(r[4].content,/end$/)
       assert.equal(r.filter(x=>x.error).length,7)
       return 'ok'
   }
 })
 assert.equal(reply,'ok')
 console.log('PASS automatic browsing, search, pagination, traversal, secrets, symlinks, binary and no project')
}finally{rmSync(dir,{recursive:true,force:true})}

import {permissions} from './src/permissions.mjs'
import {readFileSync} from 'node:fs'
const base=realpathSync(mkdtempSync(join(tmpdir(),'permission-')))
try{
 const root=join(base,'project'),outside=join(base,'outside.txt'),local=join(root,'local.txt')
 mkdirSync(root)
 writeFileSync(outside,'original')
 const rights=permissions(),grant=()=>rights.access('demo',root)
 const edit=(path,before,after)=>rights.propose('demo',grant(),'tester',{path,before,after})
 const accept=()=>rights.decide('demo',rights.state('demo').edits[0].id,true)
 assert.equal(grant().mode,'read')
 assert.throws(()=>edit('local.txt','','abc'))
 rights.change('demo',root,'workspace')
 assert.throws(()=>edit(outside,'original','external'))
 assert.throws(()=>edit('../outside.txt','original','external'))
 edit('local.txt','','abc');accept()
 edit('local.txt','b','B');accept()
 assert.equal(readFileSync(local,'utf8'),'aBc')
 edit('local.txt','a','A')
 writeFileSync(local,'aBc!')
 assert.throws(accept,/变化/)
 const old=grant()
 rights.change('demo',root,'full')
 assert.equal(old.revoked,true)
 assert.equal(rights.state('demo').edits.length,0)
 assert.equal(rights.state('another').permission,'read')
 const read=access=>withProject(access,'',{},(_,data)=>data.shared.length===1?{projectRead:[{path:outside}]}:data.shared[1])
 assert.ok((await read({root,mode:'workspace'})).error)
 assert.equal((await read(grant())).content,'original')
 edit(outside,'original','external');accept()
 assert.equal(readFileSync(outside,'utf8'),'external')
 assert.equal(permissions().access('demo',root).mode,'read')
 console.log('PASS three permissions, external read/write, stale edits, session reset')
}finally{rmSync(base,{recursive:true,force:true})}
