import {readFileSync,writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
const file=new URL('./orca-plugin.json',import.meta.url)
const manifest=JSON.parse(readFileSync(file))
manifest.engines.orca='>=1.4.276'
manifest.contributes.mcpServers=[{name:'roundtable',command:process.execPath,args:[fileURLToPath(new URL('./mcp.mjs',import.meta.url))]}]
writeFileSync(file,JSON.stringify(manifest,null,2)+'\n')
writeFileSync(new URL('./src/paths.mjs',import.meta.url),'export const nodePath='+JSON.stringify(process.execPath)+',servicePath='+JSON.stringify(fileURLToPath(new URL('./background.mjs',import.meta.url)))+'\n')
