// Keeps the background service at the state the user asked for. bus.start() records that it should
// run and bus.stop() that it should not, so only an unexpected exit is repaired.
const stale=20000 // A busy machine can delay the one-second heartbeat well past the online limit.
const stable=10*60000
const delays=[30000,60000,5*60000,15*60000]
export const notice={title:'圆桌：后台无法保持运行',body:'已多次自动重启仍会退出。请在主页面启动后台，或查看 background.log。'}

export function supervisor({db,start,notify=()=>{},now=Date.now}){
 let failures=0,retryAt=0,busy=false
 // Resolves true when it brought the service back.
 return async()=>{
   if(busy)return false
   if(!db.wanted()){failures=retryAt=0;return false}
   const at=now()
   if(at-(db.get('beat')??0)<stale){
     // Only a service that stayed up clears the count, so a crash loop keeps backing off.
     if(at>=retryAt+stable)failures=0
     return false
   }
   if(at<retryAt)return false
   busy=true
   try{
     failures++
     retryAt=at+delays[Math.min(failures,delays.length)-1]
     if(failures===3)await Promise.resolve(notify(notice)).catch(()=>{})
     // The user may have pressed stop while the notice was sent.
     if(!db.wanted())return false
     await start()
     return true
   }catch{return false}
   finally{busy=false}
 }
}
