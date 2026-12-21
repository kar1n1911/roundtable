const goals={
 ask:'追问：依据上轮材料回答新的问题，说明哪些结论需要补充证据。',
 experiment:'补充实验：围绕上轮的证据缺口设计可复现的实验，列出基线、变量、步骤、指标和判定标准。不得将计划写成实测结果。',
 review:'二次审查：独立核查上轮结论，逐项给出支持证据、反例、严重程度和修复建议。',
 revise:'修订：依据上轮材料与本轮要求交付完整修订稿，列出主要改动和未解决问题。'
}
export function resolveContinuation(room,ref,body,read){
 const {round,phase,kind}=ref??{}
 if(typeof round!=='string'||!round||!['answer','review','verify','summary'].includes(phase)||!Object.hasOwn(goals,kind)||typeof kind!=='string')throw Error('续研来源或类型无效')
 if(kind==='ask'&&!body?.trim())throw Error('请填写追问内容')
 const entry=read(room,undefined,round).find(x=>x.room===room&&x.round===round&&x.phase===phase)
 if(!entry?.documents.length)throw Error('本房间没有该阶段的公开报告，请重新选择')
 const prior={question:entry.question}
 for(const doc of entry.documents)prior[phase+' '+doc.label]=doc.body
 const question=[goals[kind],body?.trim()].filter(Boolean).join('\n\n')
 if(question.length>4000)throw Error('续研说明与题目合计不能超过 4000 字符')
 return {source:{round,phase,kind},prior,question}
}
