import {bus} from '../src/bus.mjs'
const [room,version]=process.argv.slice(2)
if(!room||!(/^[\p{L}\p{N}_-]{1,48}$/u.test(room))||(version&&!/^[1-9]\d*$/.test(version)))throw Error('node scripts/plan-history.mjs ROOM [VERSION]')
const b=bus()
try{
 const latest=b.get('plan/'+room)
 if(!latest)throw Error('未找到计划')
 if(version){
   const record=b.get('plan/'+room+'/'+version)
   if(!record)throw Error('未找到版本')
   console.log(JSON.stringify(record,null,2))
 }else{
   for(let i=1;i<=latest.version;i++){
     const x=b.get('plan/'+room+'/'+i)
     if(x)console.log(i,x.status,x.spec?.plan.goal??'',x.dir??'')
   }
 }
}finally{b.db.close()}
