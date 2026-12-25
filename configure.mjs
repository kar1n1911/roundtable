import {readFileSync,realpathSync,writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {nodeCandidates} from './src/platform.mjs'
// Homebrew deletes the versioned directory in process.execPath on upgrade. A link to the same Node survives it.
const real=path=>{try{return realpathSync(path)}catch{return ''}}
const node=nodeCandidates().find(path=>real(path)===real(process.execPath))??process.execPath
const file=new URL('./orca-plugin.json',import.meta.url)
const manifest=JSON.parse(readFileSync(file))
manifest.engines.orca='>=1.4.276'
manifest.contributes.mcpServers=[{name:'roundtable',command:node,args:[fileURLToPath(new URL('./mcp.mjs',import.meta.url))]}]
writeFileSync(file,JSON.stringify(manifest,null,2)+'\n')
writeFileSync(new URL('./src/paths.local.json',import.meta.url),JSON.stringify({nodePath:node,servicePath:fileURLToPath(new URL('./background.mjs',import.meta.url))},null,2)+'\n')
