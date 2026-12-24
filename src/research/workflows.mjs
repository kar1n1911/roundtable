import {randomUUID} from 'node:crypto'
import {budgetBytes} from './research-budget.mjs'

const presets=[
 ['paper','论文审查','逐项核对论文主张、方法和实验，区分已验证的结论与缺失证据。','论文正文，可附补充材料或评审标准。',1,'按重要性列出主要问题、次要问题、原文位置、影响与修改建议。','full'],
 ['audit','项目审计','审计项目目标、实际实现和测试覆盖，标明每个判断的依据。','已关联的项目目录或上传的源码、需求和测试记录。',0,'按严重程度给出发现、文件位置、修复建议和可执行的验收步骤。','full'],
 ['experiment','实验设计','把研究问题转化为可检验的假设，明确变量、对照组与潜在混杂因素。','可附研究计划、数据说明和已有测量结果。',0,'给出假设、基线、样本设计、实验步骤、指标、成功标准与有效性威胁，未测结果标为待测。','auto'],
 ['writing','文档编写','根据材料撰写适合目标读者的文档，核对术语和事实，对缺失信息明确标注。','可附模板、初稿、提纲或事实清单。',0,'使用 Markdown 交付可直接编辑的完整正文，优先遵循所附模板。','quick']
].map(([id,name,brief,requirement,minFiles,output,mode])=>({id,name,brief,requirement,minFiles,output,mode,budget:0,recover:true,participants:[],builtin:true}))

export function normalizeWorkflow(value){
 const {mode,minFiles,budget,recover,participants}=value??{}
 // No budget and no participants mean the scheduler decides both when the study starts.
 if(budget!==0)budgetBytes(budget)
 if(!['quick','auto','full'].includes(mode)||!Number.isInteger(minFiles)||minFiles<0||minFiles>6||typeof recover!=='boolean')throw Error('请检查工作流的阶段、材料数量和预算')
 if(!Array.isArray(participants)||participants.length===1||new Set(participants).size!==participants.length||participants.some(n=>typeof n!=='string'||!n.trim()||n.length>48))throw Error('工作流至少需要两个不同席位')
 const fields={}
 for(const [key,label,max] of [['name','模板名称',40],['brief','研究目标',600],['requirement','材料说明',240],['output','交付格式',400]]){
   const text=value[key]
   if(typeof text!=='string'||!text.trim()||text.length>max)throw Error(label+'需为 1–'+max+' 字符')
   fields[key]=text.trim()
 }
 return {...fields,mode,minFiles,budget,recover,participants:[...participants]}
}

export function workflowStore(client){
 return ({room,action,id,value})=>{
   if(typeof room!=='string'||!room)throw Error('请选择项目')
   const key='workflows/v1/'+room
   let items=client.get(key)??[]
   if(action==='save'){
     const item=normalizeWorkflow(value)
     if(id&&!items.some(x=>x.id===id))throw Error('模板已变化，请重新加载')
     if([...items,...presets].some(x=>x.name===item.name&&x.id!==id))throw Error('模板名称已存在，请换一个名称')
     if(!id&&items.length>=30)throw Error('每个房间最多保存 30 个模板')
     id=id||randomUUID()
     items=[{...item,id,builtin:false},...items.filter(x=>x.id!==id)]
   }else if(action==='delete'){
     if(!items.some(x=>x.id===id))throw Error('无法删除此模板')
     items=items.filter(x=>x.id!==id)
   }else if(action!=='list')throw Error('无效的模板操作')
   if(action!=='list')client.set(key,items)
   return {items:[...items,...presets]}
 }
}

// Keep template instructions in the user question, never in the system prompt.
export function workflowQuestion(body,w,files){
 if(files.length<w.minFiles)throw Error('此工作流至少需要 '+w.minFiles+' 份材料')
 const parts=[body?.trim(),w.brief,'材料说明 · '+w.requirement,'交付格式 · '+w.output]
 const question=parts.filter(Boolean).join('\n\n')
 if(question.length>4000)throw Error('题目与工作流说明合计不能超过 4000 字符')
 return question
}
