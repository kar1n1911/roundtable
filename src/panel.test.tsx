import {assert,mockHost,mount,test} from 'orca/testing'
import * as panel from './panel'
test('room and review',async()=>{
 const v=await mount(panel,{host:mockHost({requests:{room:({room})=>({room,cursor:0,events:[],tasks:[{id:1,state:'review',owner:'peer',title:'test',result:'ok'}]})}})})
 try{await v.press({text:'任务'});assert.ok(v.find({text:'通过'}))
 }finally{v.unmount()}
})
test('pause routes to selected member',async()=>{
 let paused=false
 const v=await mount(panel,{host:mockHost({requests:{room:({room,member,action})=>{
   if(action==='pause'&&member==='claude')paused=true
   return {room,cursor:0,events:[],tasks:[],peers:[{who:'claude',runtime:'claude',role:'reviewer',model:'',state:'done',credit:2,paused}]}
 }}})})
 try{
   await v.press({text:'成员'})
   await v.press({text:'暂停'})
   assert.ok(paused)
   assert.ok(v.find({text:'继续'}))
 }finally{v.unmount()}
})
test('research button submits a private question and opens released reports',async()=>{
 let question=''
 const peers=['codex','claude'].map(who=>({who,runtime:who,role:'reviewer',model:'',state:'空闲',credit:2,paused:false}))
 const host=mockHost({requests:{
   room:({room,action,body})=>{
     if(action==='research')question=body??''
     return {room,online:true,peers,cursor:0,events:[],tasks:[],study:question?{
       phase:'verify',round:'test',editor:'claude',question,status:[],revealed:['answer']
     }:null}
   },
   report:()=>({documents:[{label:'A',who:'codex',body:'released content'}]})
 }})
 const v=await mount(panel,{host})
 try{
   await v.type({label:'想法、任务或审查意见'},'test question')
   await v.press({text:'发起独立研究 · 2 人'})
   assert.equal(question,'test question')
   await v.press({text:'独立作答'})
   assert.ok(v.find({text:'released content'}))
 }finally{v.unmount()}
})
test('plan approval is explicit and bound to the displayed revision',async()=>{
 let approval=''
 const peers=['codex','claude'].map(who=>({who,runtime:who,role:'reviewer',model:'',state:'空闲',credit:2,paused:false}))
 const host=mockHost({requests:{room:({room,action,version,hash})=>{
   if(action==='plan-approve')approval=version+'-'+hash
   return {room,online:true,peers,cursor:0,events:[],tasks:[],plan:{version:2,status:'draft',hash:'approved-test',spec:{repo:'/tmp/demo',base:'abc123',people:peers,command:['node','--test'],plan:{goal:'test plan',constraints:'',coordinator:'',tasks:[{id:'T1',title:'work',owner:'',deps:[],inputs:[],files:['main.js'],acceptance:'ok'}]}}}}
 }}})
 const v=await mount(panel,{host})
 try{
   await v.press({text:'计划'})
   await v.press({text:'查看计划'})
   assert.equal(approval,'')
   await v.press({text:'批准并执行 v2'})
   assert.equal(approval,'2-approved-test')
 }finally{v.unmount()}
})
test('loading a proposed change requires a new draft and does not approve',async()=>{
 let saved=''
 const next={goal:'updated',tasks:[]}
 const host=mockHost({requests:{room:({room,action,json})=>{
   if(action)saved=action+' '+json
   return {room,online:true,peers:[],cursor:0,events:[],tasks:[],plan:{version:3,status:'blocked',proposals:[{id:1,task:'A',from:'claude',reason:'new interface',plan:next}],messages:[{seq:1,task:'A',from:'claude',to:'codex',kind:'提问',body:'interface?'}],spec:{repo:'/tmp/demo',base:'abc123',people:[],command:['node','--test'],plan:{goal:'old',constraints:'',coordinator:'',tasks:[]}}}}
 }}})
 const v=await mount(panel,{host})
 try{
   await v.press({text:'计划'})
   if(v.find({text:'查看计划'}))await v.press({text:'查看计划'})
   await v.press({text:'载入修订草案'})
   assert.equal(saved,'')
   await v.press({text:'校验并保存为新版本'})
   assert.equal(saved,'plan-draft '+JSON.stringify(next,null,2))
 }finally{v.unmount()}
})
test('discussion first, browse, bind the plan to this project, return to personal draft',async()=>{
 let repo='',posted=''
 const host=mockHost({requests:{
   project:({mode,path})=>mode==='list'?{paths:[],available:true}:mode==='browse'?{path:'/tmp/demo'}:{room:path==='/tmp/demo'?'demo':'main'},
   room:({room,action,repo:r,body,op})=>{
     if(action==='plan-generate')repo=r||''
     if(op==='say')posted=body||''
     return {room,online:true,project:room==='demo'?{name:'demo',path:'/tmp/demo'}:null,peers:[],cursor:1,tasks:[],events:[{who:'claude',op:'say',at:'2026-01-01 10:00:00',seq:1,body:room+' message',task:null}]}
   }
 }})
 const v=await mount(panel,{host})
 try{
   assert.ok(v.find({text:'main message'}))
   await v.type({label:'想法、任务或审查意见'},'private draft')
   await v.press({text:'切换项目'})
   await v.press({text:'浏览…'})
   await v.press({text:'打开目录'})
   assert.ok(v.find({text:'demo message'}))
   await v.press({text:'计划'})
   await v.press({text:'创建计划'})
   await v.type({label:'计划目标'},'new goal')
   await v.press({text:'生成草案'})
   assert.equal(repo,'/tmp/demo')
   await v.press({text:'切换项目'})
   await v.press({text:'无项目讨论'})
   await v.press({text:'发言'})
   assert.equal(posted,'private draft')
 }finally{v.unmount()}
})
test('same provider, independent model selection, duplicate configuration and alias',async()=>{
 const peers:{who:string,provider:string,runtime:string,role:string,model:string,state:string,paused:boolean,credit:number}[]=[]
 const host=mockHost({requests:{
   models:({provider})=>({ids:provider==='claude'?['opus','sonnet']:[],source:'aliases'}),
   room:({room,action,provider,model,role,member})=>{
     if(action==='start')peers.push({who:member!,provider:provider!,role:role!,model:model!,runtime:'claude',state:'idle',paused:false,credit:2})
     return {room,online:true,cursor:0,events:[],tasks:[],peers:[...peers]}
   }
 }})
 const v=await mount(panel,{host})
 try{
   await v.press({text:'成员'})
   await v.select({label:'模型入口'},'claude')
   await v.press({text:'读取模型列表'})
   await v.select({label:'可选模型'},'opus')
   await v.press({text:'添加并启动 · claude'})
   await v.press({text:'复制配置'})
   await v.select({label:'成员角色'},'analyst')
   await v.press({text:'添加并启动 · claude-2'})
   await v.type({label:'模型 ID'},'sonnet',{replace:true})
   await v.type({label:'成员名（可选）'},'工程师')
   await v.press({text:'添加并启动 · 工程师'})
   assert.equal(peers.map(p=>[p.who,p.provider,p.role,p.model].join('/')).join(','),'claude/claude/reviewer/opus,claude-2/claude/analyst/opus,工程师/claude/analyst/sonnet')
 }finally{v.unmount()}
})
test('ChatGPT sign-in is explicit, cancellable, and reloads available models',async()=>{
 let pending=false,authorized=false,opens=0,loads=0
 const host=mockHost({requests:{
   oauth:({action})=>{
     if(action==='login'){opens++;pending=true}
     if(action==='cancel')pending=false
     return {pending,authorized,notice:authorized?'授权成功':''}
   },
   models:()=>{loads++;return {ids:['test-id'],source:'ChatGPT'}},
   room:({room})=>({room,cursor:0,events:[],tasks:[]})
 }})
 const v=await mount(panel,{host})
 try{
   await v.press({text:'成员'})
   assert.equal(opens,0)
   await v.press({text:'登录 ChatGPT'})
   assert.ok(v.find({text:'等待浏览器授权'}))
   await v.press({text:'取消授权流程'})
   assert.equal(loads,0)
   await v.press({text:'登录 ChatGPT'})
   pending=false;authorized=true
   await v.press({text:'刷新授权状态'})
   assert.equal(loads,1)
   await v.select({label:'可选模型'},'test-id')
   assert.ok(v.find({text:'重新授权'}))
 }finally{v.unmount()}
})
test('saved ChatGPT authorization survives missed callback, retries and provider switches',async()=>{
 let loads=0
 const host=mockHost({requests:{
   oauth:({action})=>{
     assert.equal(action,'status')
     return {pending:false,authorized:true,notice:''}
   },
   models:()=>++loads===1?{ids:[],source:'读取超时'}:{ids:['restored-model'],source:'ChatGPT'},
   room:({room})=>({room,cursor:0,events:[],tasks:[]})
 }})
 const v=await mount(panel,{host})
 try{
   await v.press({text:'成员'})
   assert.equal(loads,1)
   await v.press({text:'重试读取模型列表'})
   await v.select({label:'可选模型'},'restored-model')
   await v.select({label:'模型入口'},'claude')
   await v.select({label:'模型入口'},'chatgpt')
   assert.equal(loads,3)
   assert.ok(v.find({text:'已连接 · 1 个模型'}))
   await v.press({text:'刷新授权状态'})
   assert.equal(loads,3)
 }finally{v.unmount()}
})
test('callback post clears pending immediately without a manual refresh',async()=>{
 let loads=0
 const v=await mount(panel,{host:mockHost({requests:{
   oauth:({action})=>({pending:action==='login',authorized:false,notice:''}),
   models:()=>{loads++;return {ids:['ready'],source:'ChatGPT'}},
   room:({room})=>({room,cursor:0,events:[],tasks:[]})
 }})})
 try{
   await v.press({text:'成员'})
   await v.press({text:'登录 ChatGPT'})
   await v.post('oauth.changed',{pending:true,authorized:false,notice:'正在验证授权'})
   assert.ok(v.find({text:'正在验证授权'}))
   await v.post('oauth.changed',{pending:false,authorized:true,notice:'授权成功'})
   assert.equal(loads,1)
   await v.select({label:'可选模型'},'ready')
 }finally{v.unmount()}
})
test('room refresh recovers when the completion post is lost',async()=>{
 let authorized=false
 const v=await mount(panel,{host:mockHost({requests:{
   oauth:({action})=>({pending:action==='login',authorized:false,notice:''}),
   models:()=>({ids:['recovered'],source:'ChatGPT'}),
   room:({room})=>({room,cursor:0,events:[],tasks:[],oauth:{authorized,pending:false,notice:''}})
 }})})
 try{
   await v.press({text:'成员'})
   await v.press({text:'登录 ChatGPT'})
   authorized=true
   await v.press({text:'刷新'})
   await v.select({label:'可选模型'},'recovered')
 }finally{v.unmount()}
})
test('effort follows model metadata and paused members can change it independently',async()=>{
 let effort='',paused=false
 const host=mockHost({requests:{
   oauth:()=>({authorized:true,pending:false,notice:''}),
   models:()=>({ids:['first','second'],source:'ChatGPT',efforts:{first:['low','high'],second:['medium']}}),
   room:({room,action,effort:value})=>{
     if(action==='start'||action==='effort')effort=value||''
     if(action==='pause')paused=true
     return {room,online:true,cursor:0,events:[],tasks:[],peers:effort?[{who:'chatgpt',model:'first',levels:['low','high'],runtime:'oauth',role:'researcher',credit:2,state:'idle',paused,effort}]:[]}
   }
 }})
 const v=await mount(panel,{host})
 try{
   await v.press({text:'成员'})
   await v.select({label:'可选模型'},'first')
   await v.select({label:'思考等级'},'high')
   await v.select({label:'可选模型'},'second')
   assert.ok(!JSON.stringify(v.tree()).includes('高 · high'))
   await v.select({label:'可选模型'},'first')
   await v.select({label:'思考等级'},'high')
   await v.press({text:'添加并启动 · chatgpt'})
   assert.equal(effort,'high')
   await v.press({text:'暂停'})
   await v.select({label:'调整思考等级 · chatgpt'},'low')
   assert.equal(effort,'low')
 }finally{v.unmount()}
})
test('Max must be selected manually for each new member',async()=>{
 const entries:string[]=[]
 const v=await mount(panel,{host:mockHost({requests:{
   oauth:()=>({authorized:false,pending:false,notice:''}),
   room:({room,action,effort})=>{
     if(action==='start')entries.push(effort||'')
     return {room,online:true,cursor:0,events:[],tasks:[],peers:entries.map((value,i)=>({who:i?'claude-'+(i+1):'claude',runtime:'claude',role:'reviewer',model:'opus',effort:value,state:'idle',credit:2,paused:false}))}
   }
 }})})
 try{
   await v.press({text:'成员'})
   await v.select({label:'模型入口'},'claude')
   await v.select({label:'思考等级'},'max')
   await v.press({text:'添加并启动 · claude'})
   await v.press({text:'复制配置'})
   await v.press({text:'添加并启动 · claude-2'})
   await v.select({label:'思考等级'},'max')
   await v.press({text:'添加并启动 · claude-3'})
   await v.press({text:'添加并启动 · claude-4'})
   assert.equal(entries.join(','),'max,auto,max,auto')
 }finally{v.unmount()}
})
test('one provider team can be customized, saved and imported as one request',async()=>{
 let received='',mode=''
 const v=await mount(panel,{host:mockHost({requests:{
   oauth:()=>({authorized:false,pending:false,notice:''}),
   room:({room,action,json,teamMode})=>{
     if(action==='team-import'){received=json!;mode=teamMode!}
     return {room,online:true,cursor:0,events:[],tasks:[],peers:[]}
   }
 }})})
 try{
   await v.press({text:'成员'})
   await v.press({text:'团队预设与导入'})
   await v.select({label:'团队模板'},'preset-2')
   await v.type({label:'统一模型 ID'},'sonnet')
   await v.press({text:'应用到全员'})
   await v.press({text:'保存为我的模板'})
   await v.select({label:'团队模板'},'preset-0')
   await v.select({label:'团队模板'},'saved-0')
   assert.equal(received,'')
   await v.press({text:'导入并保持暂停'})
   assert.equal(mode,'paused')
   assert.equal(JSON.parse(received).members.filter((x:{provider:string,model:string})=>x.provider==='claude'&&x.model==='sonnet').length,3)
   await v.select({label:'导入方式'},'only')
   await v.press({text:'确认并启用团队'})
   assert.equal(mode,'only')
 }finally{v.unmount()}
})
test('seven-seat template previews a local override and keeps manual-only levels off',async()=>{
 let saved=''
 const v=await mount(panel,{host:mockHost({requests:{
   oauth:()=>({authorized:false,pending:false,notice:''}),
   room:({room,action,json})=>{
     if(action==='team-import')saved=json!
     return {room,online:true,cursor:0,events:[],tasks:[],peers:[]}
   }
 }})})
 try{
   await v.press({text:'成员'})
   await v.press({text:'团队预设与导入'})
   await v.select({label:'团队模板'},'preset-6')
   await v.press({text:'配置 · 联合-本地助手'})
   await v.type({label:'岗位模型 ID'},'my-local-model',{replace:true})
   await v.type({label:'本机服务端口'},'1234',{replace:true})
   await v.press({text:'更新预览'})
   assert.equal(saved,'')
   await v.press({text:'导入并保持暂停'})
   const list=JSON.parse(saved).members
   assert.equal(list.length,7)
   assert.equal(list[6].port,1234)
   assert.equal(list[6].model,'my-local-model')
   assert.ok(list.every((p:{effort:string})=>p.effort==='auto'))
 }finally{v.unmount()}
})
test('permission is per workspace and full access needs confirmation',async()=>{
 let value='read'
 const v=await mount(panel,{host:mockHost({requests:{room:({room,action,permission})=>{
   if(action==='permission')value=permission||''
   return {room,online:true,projectRead:true,permission:value,project:{name:'demo',path:'/demo'},cursor:0,events:[],tasks:[]}
 }}})})
 try{
   await v.press({text:'工作区读写'})
   assert.equal(value,'workspace')
   await v.press({text:'完全访问'})
   assert.equal(value,'workspace')
   await v.press({text:'确认完全访问'})
   assert.equal(value,'full')
   await v.press({text:'只读'})
   assert.equal(value,'read')
 }finally{v.unmount()}
})
test('long reply preview opens, pages and collapses',async()=>{
 const v=await mount(panel,{host:mockHost({requests:{
   room:({room})=>({room,cursor:1,tasks:[],events:[{seq:1,op:'say',who:'agy',body:'preview…',detail:'e1',task:null,at:'2026-01-01 10:00:00'}]}),
   'message-page':({key,page})=>({text:key+' page '+page,pages:2})
 }})})
 try{
   await v.press({text:'查看全文'})
   assert.ok(v.find({text:'e1 page 0'}))
   await v.press({text:'下一页'})
   assert.ok(v.find({text:'e1 page 1'}))
   await v.press({text:'收起全文'})
   assert.ok(v.find({text:'preview…'}))
 }finally{v.unmount()}
})
