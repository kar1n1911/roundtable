import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {extractMaterial,materialReader,validateMaterials} from './src/materials.mjs'
import {writeDocx} from './tests/fixtures.mjs'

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
// .docx is read in JavaScript everywhere. Legacy .doc needs macOS textutil.
assert.equal((await extractMaterial('sample.docx',writeDocx('研究结果 test\n第二段\t&<>'))).text,'研究结果 test\n第二段\t&<>')
if(process.platform==='darwin'){
 for(const format of ['doc','docx']){
   const binary=execFileSync('/usr/bin/textutil',['-convert',format,'-format','txt','-stdin','-stdout','-encoding','UTF-8'],{input:'研究结果 test'})
   assert.equal((await extractMaterial('sample.'+format,binary)).text,'研究结果 test')
 }
}else await assert.rejects(extractMaterial('old.doc',Buffer.from('d0cf11e0a1b11ae1'+'00'.repeat(64),'hex')),/docx/)
await assert.rejects(extractMaterial('broken.docx',Buffer.from('504b030400000000','hex')),/无法提取/)
console.log('PASS material chunks, limits, text excerpts, invalid input and Word extraction')
