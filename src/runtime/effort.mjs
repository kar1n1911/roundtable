const common=['low','medium','high']
const extended=[...common,'xhigh','max']
export const agySuffix=/-(none|minimal|low|medium|high|xhigh|max)$/
const labels={none:'关闭',minimal:'极低',low:'低',medium:'中',high:'高',xhigh:'很高',max:'最高',ultra:'超高',persistent:'持续'}
export function effortLabel(value){
 if(value==='auto')return '自动 · 低 / 中 / 高'
 return value?labels[value]+' · '+value:'跟随模型默认'
}
export function advertised(model){
 const levels=model.supported_reasoning_levels??model.supported_reasoning_efforts
 if(!Array.isArray(levels))return undefined
 return [...new Set(levels.map(v=>typeof v==='string'?v:v?.effort).filter(v=>typeof v==='string'&&Object.hasOwn(labels,v)))]
}
export function levelsFor(runtime,model='',available){
 if(runtime==='orca-chat')return []
 if(['oauth','codex','agy'].includes(runtime)&&Array.isArray(available))return available
 if(runtime==='agy'&&agySuffix.test(model))return []
 if(runtime==='agy')return ['none',...extended]
 if(runtime==='claude')return extended
 if(runtime==='local')return common
 if(runtime==='codex')return extended
 if(runtime==='oauth'){
   if(/^gpt-6\.3-astra(?:-|$)/.test(model))return extended
   if(/^gpt-(?:6|5\.[2-9])/.test(model))return [...common,'xhigh']
   return common
 }
 return []
}
export function validateEffort(runtime,model,effort,available){
 if(!effort)return
 if(runtime==='agy'&&agySuffix.test(model))
   throw Error('模型 ID 已含思考档位，请改用不带档位的 ID 或选择跟随模型默认')
 if(effort==='auto'){
   if(!autoLevels(runtime,model,available).length)throw Error('没有可自动选择的档位，请手动选择思考等级')
   return
 }
 if(!levelsFor(runtime,model,available).includes(effort))
   throw Error('当前模型入口不支持该思考等级，请改选或跟随模型默认')
}

// Resolve only at invocation time. Never pass "auto" or an unbounded fallback to a provider.
export function autoLevels(runtime,model,available){
 const allowed=levelsFor(runtime,model,available)
 return common.filter(level=>allowed.includes(level))
}
export function forStage(person,stage){
 if(person.runtime==='agy'&&agySuffix.test(person.model)){
   const {effort,...fixed}=person
   return fixed
 }
 if(person.effort!=='auto')return person
 const allowed=autoLevels(person.runtime,person.model,person.levels)
 if(!allowed.length)throw Error('模型不支持低、中、高档，请手动选择思考等级')
 const target=['discussion','claim','assign'].includes(stage)?0:
   ['answer','review','verify','plan','repair'].includes(stage)?2:1
 // Prefer the lower of two equally close supported levels.
 const effort=allowed.sort((a,b)=>Math.abs(common.indexOf(a)-target)-Math.abs(common.indexOf(b)-target))[0]
 return {...person,effort}
}
export function frozenEffort(p){
 if(!p.effort)return {}
 return p.effort==='auto'?{effort:'auto',levels:autoLevels(p.runtime,p.model,p.levels)}:{effort:p.effort}
}
