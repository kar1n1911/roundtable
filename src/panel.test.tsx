import {assert,mockHost,mount,test} from 'orca/testing'
import * as panel from './panel'

const busyRoom=(room:string)=>({
 room,online:true,cursor:3,permission:'workspace',project:{name:'demo',path:'/tmp/demo'},
 edits:[{id:'e1',path:'a.txt',who:'claude',before:'',after:'x'}],
 peers:[{who:'claude',runtime:'claude',role:'reviewer',model:'',state:'空闲',credit:2,paused:false},{who:'codex',runtime:'codex',role:'engineer',model:'',state:'暂停',credit:2,paused:true}],
 tasks:[{id:1,state:'review',owner:'claude',title:'check',result:'done'},{id:2,state:'open',owner:null,title:'next',result:null}],
 events:[{seq:3,who:'claude',op:'say',body:'最新的发言',task:null,at:'2026-01-01 10:00:00'}],
 study:{round:'r1',phase:'answer',question:'研究题目',editor:'claude',submitted:1,total:2,revealed:[],status:[{who:'codex',label:'B',state:'需重试',reason:'超时'}]},
 plan:{version:2,status:'draft',hash:'h',spec:{repo:'/tmp/demo',base:'abc',people:[],command:['node','--test'],plan:{goal:'计划目标',constraints:'',coordinator:'',tasks:[]}}}
})

test('the sidebar shows the room state and offers no actions',async()=>{
 const v=await mount(panel,{host:mockHost({requests:{'studio-list':{rooms:[]},room:({room})=>busyRoom(room)}})})
 try{
   for(const text of ['在线','权限 · 工作区读写','成员 1 / 2 已启用 · 2 项任务未完成','1 项编辑待审批','1 项任务待你复核','计划 v2 待批准','研究有成员需要重试','独立研究','最新的发言'])
     assert.ok(v.find({text}),text)
   const buttons=v.findAll({role:'button'}).map(b=>b.text).sort()
   assert.deepEqual(buttons,['刷新','打开圆桌主页面'])
 }finally{await v.unmount()}
})

test('the sidebar opens the main page and follows the room it shows',async()=>{
 const opened:string[]=[]
 const v=await mount(panel,{host:mockHost({requests:{
   'studio-list':{current:'demo',rooms:[]},
   studio:({room})=>{opened.push(room);return {}},
   room:({room})=>({room,cursor:0,events:[],tasks:[]})
 }})})
 try{
   assert.ok(v.find({text:'房间 · demo'}))
   await v.press({text:'打开圆桌主页面'})
   assert.deepEqual(opened,['demo'])
   await v.post('studio.panel',{room:'other'})
   assert.ok(v.find({text:'房间 · other'}))
 }finally{await v.unmount()}
})

test('team templates saved in the old sidebar move to shared storage',async()=>{
 const v=await mount(panel,{
   host:mockHost({storage:{'team-templates':[{name:'B',json:'{}'}]},requests:{'studio-list':{rooms:[]},room:({room})=>({room,cursor:0,events:[],tasks:[]})}}),
   persisted:{plugin:{'team-presets-v1':[{name:'A',json:'{}'},{name:'B',json:'{"old":true}'}]}}
 })
 try{
   assert.deepEqual((v.persisted.storage['team-templates'] as {name:string}[]).map(t=>t.name),['B','A'])
   assert.deepEqual(v.persisted.plugin['team-presets-v1'],[])
 }finally{await v.unmount()}
})

test('the sidebar flags only blocked plans awaiting a decision',async()=>{
 const roomData=(room:string)=>({
   ...busyRoom(room),
   plan:{version:6,status:room==='active'?'running':'blocked',tasks:[
     {id:'T2',title:'补校验',owner:'',inputs:[],files:['b.js'],deps:[],acceptance:'通过',state:'blocked',decide:room!=='failed',question:'重试吗？'}
   ]}
 })
 const v=await mount(panel,{host:mockHost({requests:{'studio-list':{current:'pending',rooms:[]},room:({room})=>roomData(room)}})})
 try{
   const notice={text:'计划 v6 待你决定'}
   assert.ok(v.find(notice))
   for(const room of ['active','failed']){
     await v.post('studio.panel',{room})
     assert.equal(v.findAll(notice).length,0)
   }
 }finally{await v.unmount()}
})

test('the sidebar shows quota reset time under plan progress',async()=>{
 const today=new Date()
 today.setHours(15,5,0,0)
 const future=new Date(today.getFullYear(),today.getMonth(),today.getDate()+2,9,30,0,0)
 const roomData=(room:string)=>{
   const until=room==='weekly'?future.toISOString():today.toISOString()
   const window=room==='weekly'?'weekly':'five-hour'
   return {
     ...busyRoom(room),
     plan:{
       version:3,status:'running',hash:'h',
       quota:{until,window,source:'agy usage',task:'T2'},
       spec:{repo:'/tmp/demo',base:'abc',people:[],command:['node','--test'],plan:{goal:'计划目标',constraints:'',coordinator:'',tasks:[]}},
       tasks:[
         {id:'T1',title:'done',owner:'claude',inputs:[],files:['a.js'],deps:[],acceptance:'ok',state:'integrated'},
         {id:'T2',title:'wait',owner:'codex',inputs:[],files:['b.js'],deps:['T1'],acceptance:'ok',state:'working',quota:{until,window,source:'agy usage'}}
       ]
     }
   }
 }
 const v=await mount(panel,{host:mockHost({requests:{'studio-list':{rooms:[]},room:({room})=>roomData(room)}})})
 try{
   assert.ok(v.find({text:'1 / 2 项已集成'}))
   assert.ok(v.find({text:'等待额度至 15:05'}))
   await v.post('studio.panel',{room:'weekly'})
   assert.ok(v.find({text:'等待额度至 '+(future.getMonth()+1)+'月'+future.getDate()+'日 09:30'}))
 }finally{await v.unmount()}
})
