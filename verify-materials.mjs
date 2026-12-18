import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {extractMaterial,materialReader,validateMaterials} from './src/materials.mjs'

const read=materialReader()
const data=Buffer.from('实验结果\na,b\n'+'1,2\n'.repeat(16000)+'end')
const send=(offset,last)=>read({id:'demo',name:'test.csv',offset,last,chunk:data.subarray(offset,offset+49152).toString('base64')})
assert.deepEqual(await send(0,false),{})
await assert.rejects(send(12,true),/过期/)
const {file}=await send(49152,true)
assert.ok(file.clipped&&file.text.startsWith('实验结果')&&file.text.endsWith('end'))
assert.throws(()=>validateMaterials([file,file]),/重名/)
assert.throws(()=>validateMaterials([{name:'../secret',text:'demo'}]),/无效/)
assert.throws(()=>validateMaterials([{name:'test',text:'a'.repeat(200000)}]),/超过/)
await assert.rejects(extractMaterial('bad.pdf',Buffer.from('hello')),/不符/)
await assert.rejects(extractMaterial('a.bin',Buffer.from([0,5])),/可读文字/)
for(const format of ['doc','docx']){
 const binary=execFileSync('/usr/bin/textutil',['-convert',format,'-format','txt','-stdin','-stdout','-encoding','UTF-8'],{input:'研究结果 test'})
 const word=await extractMaterial('sample.'+format,binary)
 assert.equal(word.text,'研究结果 test')
}
console.log('PASS material chunks, limits, text excerpts, invalid input and Word extraction')
