import test from 'node:test'
import assert from 'node:assert/strict'
import {diffNotices,noticeRefresher} from './src/notify.mjs'

const snapshot=(status,extra={},phase='summary',round='a')=>({
 main:{
   plan:{version:2,status,goal:'目标\r\n详情',question:'问题\n选项',error:'错误\r详情',...extra},
   study:{round,phase,question:'题目\n材料'}
 }
})
const running=snapshot('running')
for(const [from,to,extra,suffix,body] of [
 ['planning','draft',{},'草案待批准','目标'],
 ['running','done',{},'已交付','目标'],
 ['running','blocked',{decide:true},'需要你决定','问题'],
 ['running','blocked',{decide:false},'受阻','错误']
]){
 test('计划'+suffix,()=>{
   const current=snapshot(to,extra)
   assert.deepEqual(diffNotices(snapshot(from),current),[{title:'圆桌：计划 v2 '+suffix,body}])
   assert.deepEqual(diffNotices(current,snapshot(to,{...extra,error:'变化',question:'变化'})),[])
 })
}

test('首次、未变化、手动草案、研究取消均静默',()=>{
 const done=snapshot('done',{},'done')
 for(const previous of [undefined,null,{},done,structuredClone(done)])assert.deepEqual(diffNotices(previous,done),[])
 assert.deepEqual(diffNotices(running,snapshot('draft',{},'cancelled')),[])
 assert.deepEqual(diffNotices(running,{...running,新增:done.main}),[])
})

test('研究完成及轮询间隔内完成的新轮次、新版本',()=>{
 const done=snapshot('done',{},'done')
 const research={title:'圆桌：研究已完成',body:'题目'}
 assert.deepEqual(diffNotices(snapshot('done'),done),[research])
 assert.deepEqual(diffNotices(done,snapshot('done',{version:3},'done','b')),[
   {title:'圆桌：计划 v3 已交付',body:'目标'},research
 ])
})

test('多房间前缀计入 200 字，保留完整 Unicode 码点',()=>{
 const before={甲:running.main,乙:running.main}
 const after={甲:snapshot('done',{goal:'🌲'.repeat(220)}).main,乙:snapshot('running',{},'done').main}
 assert.deepEqual(diffNotices(before,after).map(n=>n.body),['【甲】'+'🌲'.repeat(197),'【乙】题目'])
})

test('多房间时优先用项目名作前缀',()=>{
 const before={proj_a:running.main,main:running.main}
 const after={proj_a:{...snapshot('done').main,name:'roundtable'},main:{...snapshot('done').main,name:'主页面'}}
 assert.deepEqual(diffNotices(before,after).map(n=>n.body),['【roundtable】目标','【主页面】目标'])
})

test('首次只保存标识，刷新及重启均去重，重启时能发现离线期间的交付',async()=>{
 const plan={version:2,status:'running',spec:{plan:{goal:'目标\n详情'}}}
 const db=new Map([['plan/main',plan]]),storage=new Map(),calls=[]
 const host={call:(method,params)=>calls.push([method,params])}
 const start=()=>noticeRefresher({host,storage},db,()=>['main'],()=>false)
 await start()()
 assert.deepEqual(storage.get('notify-snapshot'),{main:{plan:{version:2,status:'running'},study:null}})
 assert.deepEqual(calls,[])
 plan.status='done'
 const refresh=start()
 await Promise.all([refresh(),refresh()])
 await refresh()
 await start()()
 assert.deepEqual(calls,[['notifications.show',{title:'圆桌：计划 v2 已交付',body:'目标'}]])
})

test('单条通知失败后继续发送，停止后不再调用宿主',async()=>{
 const plan={version:2,status:'running'},study={id:'a',phase:'summary',question:'题目'}
 const db=new Map([['plan/main',plan],['research/v1/main',study]])
 const calls=[]
 let stopped=false
 const host={async call(method,params){
   calls.push([method,params])
   if(calls.length===1)throw Error('拒绝通知')
   if(calls.length===3)stopped=true
 }}
 const refresh=noticeRefresher({host,storage:new Map()},db,()=>['main'],()=>stopped)
 await refresh()
 plan.status='blocked'
 plan.tasks=[{question:'无关'},{decide:true,question:'请决定\n详情'}]
 study.phase='done'
 await refresh()
 await refresh()
 assert.deepEqual(calls,[
   ['notifications.show',{title:'圆桌：计划 v2 需要你决定',body:'请决定'}],
   ['notifications.show',{title:'圆桌：研究已完成',body:'题目'}]
 ])
 plan.status='done'
 study.id='b'
 await refresh()
 assert.equal(calls.length,3)
 assert.equal(stopped,true)
})

test('存储写入失败后下次刷新重试，成功后只发送一次',async()=>{
 const plan={version:1,status:'blocked',error:'服务不可用\n详情'}
 const db=new Map([['plan/main',plan]])
 let attempts=0
 const storage={
   get:()=>({main:{plan:{version:1,status:'running'},study:null}}),
   async set(){if(++attempts===1)throw Error('写入失败')}
 }
 const calls=[],host={call:(method,params)=>calls.push(params)}
 const refresh=noticeRefresher({host,storage},db,()=>['main'],()=>false)
 await assert.rejects(refresh(),/写入失败/)
 assert.deepEqual(calls,[])
 await refresh()
 await refresh()
 assert.equal(attempts,2)
 assert.deepEqual(calls,[{title:'圆桌：计划 v1 受阻',body:'服务不可用'}])
})
