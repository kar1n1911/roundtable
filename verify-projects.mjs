import {projects,projectFor} from './src/projects.mjs'
import {snapshot} from './src/build.mjs'
import {mkdtempSync,realpathSync,rmSync,readdirSync,symlinkSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import assert from 'node:assert/strict'
const dir=realpathSync(mkdtempSync(join(tmpdir(),'rt-project-')))
const db=new Map(),plain=join(dir,'研究 项目'),git=join(dir,'new'),alias=join(dir,'link')
const host={call:async op=>op==='workspace.readContext'?{workspaceId:'a'}:{workspaces:[
 {id:'a',path:plain,hostId:'local'},{id:'r',path:'/remote',hostId:'ssh:test'}
]}}
const go=(mode,path)=>projects(db,host,{mode,path})
try{
 assert.equal((await go('none')).room,'main')
 const first=await go('folder',plain)
 assert.deepEqual(readdirSync(plain),[])
 assert.equal(projectFor(db,first.room).name,'研究 项目')
 symlinkSync(plain,alias)
 assert.deepEqual(await go('open',alias),first)
 await assert.rejects(go('create',plain),/已存在/)
 assert.deepEqual(readdirSync(plain),[])
 const second=await go('create',git)
 assert.notEqual(first.room,second.room)
 assert.equal((await snapshot(git)).repo,git)
 assert.deepEqual((await go('list')).paths,[plain,git])
 assert.equal((await go('list')).current,plain)
 assert.equal(projectFor(db,(await go('none')).room),null)
 await assert.rejects(go('open','dummy'),/绝对路径/)
 await assert.rejects(go('open',join(git,'.git','HEAD')),/目录/)
 db.set('plan/main',{spec:{repo:git}})
 assert.equal(projectFor(db,'main').path,git)
 assert.equal(projectFor(db,(await go('none')).room),null)
 console.log('PASS folder, Git init, deduplication, workspace filtering, legacy plan, no-project mode')
}finally{rmSync(dir,{recursive:true,force:true})}
