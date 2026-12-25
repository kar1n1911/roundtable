import {existsSync,readFileSync} from 'node:fs'

// Machine paths live in the Git-ignored paths.local.json that configure.mjs writes for a
// development checkout. Published copies have no such file and find both paths at run time.
function load(){
 try{
   const paths=JSON.parse(readFileSync(new URL('./paths.local.json',import.meta.url),'utf8'))
   // An upgrade can delete the recorded Node. Callers then look for one as published copies do.
   return existsSync(paths.nodePath)?paths:{...paths,nodePath:''}
 }
 catch(e){if(e.code==='ENOENT')return {};throw e}
}
export const {nodePath='',servicePath=''}=load()
