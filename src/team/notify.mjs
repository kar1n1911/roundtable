import {projectFor} from '../projects.mjs'

function body(prefix,text){
 const line=typeof text==='string'?text.split(/[\r\n\u2028\u2029]/,1)[0].trim():''
 // At most two UTF-16 code units per code point, including emoji.
 return Array.from(prefix+line.slice(0,400)).slice(0,200).join('')
}

export function diffNotices(previous,current){
 if(!previous)return []
 const notices=[],rooms=Object.keys(current)
 for(const room of rooms){
   if(!Object.hasOwn(previous,room))continue
   const before=previous[room],{plan,study}=current[room]
   const prefix=rooms.length>1?'【'+(current[room].name||room)+'】':''
   const add=(title,text)=>notices.push({title,body:body(prefix,text)})
   if(plan&&(plan.status!==before.plan?.status||plan.version!==before.plan?.version)){
     const title='圆桌：计划 v'+plan.version+' '
     if(plan.status==='draft'&&before.plan?.status==='planning')add(title+'草案待批准',plan.goal)
     if(plan.status==='done')add(title+'已交付',plan.goal)
     if(plan.status==='blocked'){
       if(plan.decide===true)add(title+'需要你决定',plan.question)
       else add(title+'受阻',plan.error)
     }
   }
   if(study?.phase==='done'&&(before.study?.phase!=='done'||before.study.round!==study.round)){
     add('圆桌：研究已完成',study.question)
   }
 }
 return notices
}

function readRoom(db,room){
 const plan=db.get('plan/'+room),study=db.get('research/v1/'+room)
 const decision=plan?.tasks?.find(t=>t?.decide===true)
 return {
   name:projectFor(db,room)?.name??(room==='main'?'主页面':''),
   plan:plan?{
     version:plan.version,status:plan.status,decide:Boolean(decision),
     goal:plan.spec?.plan?.goal,error:plan.error,question:decision?.question
   }:null,
   study:study?{round:study.id,phase:study.phase,question:study.question}:null
 }
}

export function noticeRefresher({storage,host},db,listRooms,stopped){
 const key='notify-snapshot'
 let previous,busy=false
 return async()=>{
   if(stopped()||busy)return
   busy=true
   try{
     if(previous===undefined)previous=await storage.get(key)??null
     if(stopped())return
     const current=Object.fromEntries(listRooms(db).map(room=>[room,readRoom(db,room)]))
     // Keep goals, errors and questions out of persistent storage.
     const next=Object.fromEntries(Object.entries(current).map(([room,{plan,study}])=>[room,{
       plan:plan&&{version:plan.version,status:plan.status},
       study:study&&{round:study.round,phase:study.phase}
     }]))
     if(JSON.stringify(previous)===JSON.stringify(next))return
     const notices=diffNotices(previous,current)
     await storage.set(key,next)
     previous=next
     for(const notice of notices){
       if(stopped())return
       try{await host.call('notifications.show',notice)}catch{}
     }
   }finally{busy=false}
 }
}
