import {connection} from '../src/runtime/oauth.mjs'
import {openBrowser} from '../src/runtime/signin.mjs'
const client=connection()
try{
 const op=process.argv[2]
 if(op==='login'){
   await client.login(openBrowser)
   console.log('ChatGPT 已授权')
 }else if(op==='logout'){await client.logout();console.log('已注销')}
 else if(op!=='models')throw Error('node scripts/chatgpt.mjs login | models | logout')
 if(op!=='logout')console.table(await client.models())
}catch(e){console.error(e.message);process.exitCode=1}
