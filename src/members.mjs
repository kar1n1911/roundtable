// Only legacy records use paused as input. Keep it current for older clients.
export function normalize(p){
 p.excluded=!!p.excluded
 if(!p.health){
   if(p.sleepUntil!=null)p.health='cooldown'
   else if(p.unresolved||p.state==='升级后暂停'||p.state?.startsWith('权限已变更')){
     p.health='confirm'
     p.reason=p.state
   }else if(p.paused&&p.state!=='暂停'){
     p.health='failed'
     p.reason=p.state
   }else{
     if(p.paused)p.excluded=true
     p.health='ok'
   }
 }
 if(p.health!=='failed'&&p.health!=='confirm')delete p.reason
 if(p.health!=='cooldown')delete p.sleepUntil
 p.paused=!available(p)
 return p
}

export function available(p){
 return !p.excluded&&p.health!=='failed'&&p.health!=='confirm'
}

export function schedulable(p,now=Date.now()){
 return !p.excluded&&(p.health==='ok'||(p.health==='cooldown'&&p.sleepUntil<=now))
}

export function label(p,now=Date.now()){
 if(p.excluded)return '已排除'
 if(p.health==='failed'||p.health==='confirm'){
   return (p.health==='failed'?'故障':'待确认')+(p.reason?'：'+p.reason:'')
 }
 if(p.health==='cooldown')return p.sleepUntil>now?'冷却至 '+new Date(p.sleepUntil).toTimeString().slice(0,5):'空闲'
 return p.state&&p.state!=='暂停'?p.state:'空闲'
}
