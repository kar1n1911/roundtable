import {readFileSync} from 'node:fs'

// Machine paths live in the Git-ignored paths.local.json that configure.mjs writes for a
// development checkout. Published copies have no such file and find both paths at run time.
function load(){
 try{return JSON.parse(readFileSync(new URL('./paths.local.json',import.meta.url),'utf8'))}
 catch(e){if(e.code==='ENOENT')return {};throw e}
}
export const {nodePath='',servicePath=''}=load()
