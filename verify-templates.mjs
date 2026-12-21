import {manager} from './src/team.mjs'
import {presets,parseTeam,preview,exportTeam} from './src/templates.mjs'
import {teamFile} from './src/team-files.mjs'
import {mkdtempSync,rmSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import assert from 'node:assert/strict'
const dir=mkdtempSync(join(tmpdir(),'rt-template-'))
const db=new Map(),storage={get:k=>structuredClone(db.get(k)),set:(k,v)=>db.set(k,structuredClone(v))}
let bad='',calls=0
const m=manager({storage},room=>({room,cursor:0,events:[],tasks:[]}),undefined,async p=>{
 calls++
 if(p.who===bad)throw Error('model unavailable')
 return p.model||(p.provider==='chatgpt'?'resolved':'')
})
const send=(t,teamMode='paused',room='demo')=>m.request({room,op:'read',action:'team-import',teamMode,json:JSON.stringify(t)})
const [gpt,codex,claude,gemini,openai,mixed]=presets
try{
 for(const t of presets)assert.deepEqual(parseTeam(JSON.stringify(t)),t)
 assert.ok([gpt,codex,claude,gemini].every(t=>new Set(t.members.map(p=>p.provider)).size===1))
 assert.deepEqual(openai.members.map(p=>p.provider),['chatgpt','codex','chatgpt'])
 const first=await send(gpt)
 assert.equal(calls,0)
 assert.ok(first.peers.every(p=>p.excluded&&p.health==='ok'))
 const started=await send(gpt,'start')
 assert.equal(calls,3)
 assert.ok(started.peers.every(p=>p.model==='resolved'&&!p.excluded&&p.health==='ok'))
 assert.equal((await send(gpt,'start')).peers.length,3)
 assert.equal(calls,3)
 await send(codex,'start','other')
 const prior=structuredClone(db.get('members-v3'))
 bad=mixed.members[1].who
 await assert.rejects(send(mixed,'only'),/unavailable/)
 assert.deepEqual(db.get('members-v3'),prior)
 bad=''
 const swapped=await send(claude,'only')
 assert.equal(swapped.peers.filter(p=>p.excluded&&p.health==='ok').length,3)
 assert.ok(swapped.peers.filter(p=>!p.excluded&&p.health==='ok').every(p=>p.provider==='claude'))
 assert.ok(db.get('members-v3').filter(p=>p.room==='other').every(p=>!p.excluded&&p.health==='ok'))
 const changed=structuredClone(claude)
 changed.members[0].model='opus'
 assert.equal(preview(changed,swapped.peers)[0].status,'重名冲突')
 await assert.rejects(send(changed,'only'),/冲突/)
 const copy=exportTeam([{...swapped.peers.at(-1),notes:['private'],effort:'max',session:'private'}],'test')
 assert.equal(copy.members[0].effort,'auto')
 assert.ok(!JSON.stringify(copy).includes('private'))
 const pick=()=>join(dir,'team.json')
 await teamFile({action:'save',json:JSON.stringify(copy)},pick)
 assert.deepEqual(JSON.parse((await teamFile({action:'open'},pick)).json),copy)
 assert.ok(!readFileSync(pick(),'utf8').includes('private'))
 await assert.rejects(teamFile({action:'save',json:JSON.stringify(copy)},pick),/已存在/)
 for(const bad of [{who:'用户'},{who:'__proto__'},{session:'secret'},{apiKey:'key'},{provider:'unknown'},{provider:'local',port:0},{role:'unknown'}]){
   const value=structuredClone(gpt)
   Object.assign(value.members[1],bad)
   await assert.rejects(send(value))
 }
 const dup=structuredClone(gpt)
 dup.members.push(dup.members[0])
 await assert.rejects(send(dup),/重名/)
 console.log('PASS thirteen presets, paused import, resume, idempotency, exclusive activation, rollback, isolation, redaction, JSON files')
}finally{await m.drain();rmSync(dir,{recursive:true,force:true})}
