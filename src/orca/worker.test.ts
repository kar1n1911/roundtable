export {}
let assert:any,mockHost:any,mountWorker:any,test:any,main:any
try{
  ;({assert,mockHost,mountWorker,test}=await import('orca/testing'))
  main=await import('./worker.mjs')
}catch(e){
  const nodeTestModule='node:test'
  const {test:nodeTest}=await import(nodeTestModule)
  const reason='缺少 orca/testing，跳过：'+String((e as any)?.message||e).split('\n')[0]
  test=(name:string)=>nodeTest.skip(name+'（'+reason+'）',()=>{})
}
test('worker reads board',async()=>{
 const w=await mountWorker(main,{host:mockHost()})
 const result=await w.request('room',{room:'test',op:'read'})
 assert.equal(result.room,'test')
 await w.deactivate()
})
test('worker notifies once when a running plan is delivered',async()=>{
 const {noticeRefresher}=await import('../team/notify.mjs')
 const {listStudioRooms}=await import('./studio-open.mjs')
 const plan={version:3,status:'running',spec:{plan:{goal:'交付目标'}}}
 const db=new Map([['plan/main',plan]])
 const calls:any[]=[]
 // Use the mounted host and private storage without changing a real plan.
 const w=await mountWorker({default:async(orca:any)=>{
   const host={call(method:string,params:any){
     calls.push({method,params})
     return orca.host.call(method,params)
   }}
   const refresh=noticeRefresher({host,storage:orca.storage},db,listStudioRooms,()=>false)
   await refresh()
   assert.equal(calls.length,0)
   plan.status='done'
   await refresh()
   await refresh()
 }},{host:mockHost()})
 try{
   assert.equal(calls.length,1)
   assert.equal(calls[0].method,'notifications.show')
   assert.equal(calls[0].params.title,'圆桌：计划 v3 已交付')
   assert.equal(calls[0].params.body,'交付目标')
 }finally{await w.deactivate()}
})
test('worker resolves no-project mode offline and rejects a different plan path',async()=>{
 const w=await mountWorker(main,{host:mockHost()})
 try{
   const {room}=await w.request('project',{mode:'none'})
   if(!room)throw Error('missing room')
   const result=await w.request('room',{room,op:'read'})
   assert.equal(result.project,null)
   let problem=''
   try{await w.request('room',{room,op:'read',action:'plan-draft',repo:'/tmp/other'})}catch(e){problem=String(e)}
   assert.ok(problem.includes('不一致'))
 }finally{await w.deactivate()}
})
test('OAuth status shares only the local authorization state',async()=>{
 const w=await mountWorker(main,{host:mockHost()})
 try{
   const state=await w.request('oauth',{action:'status'})
   assert.equal(Object.keys(state).sort().join(','),'authorized,notice,pending')
   assert.equal(state.pending,false)
 }finally{await w.deactivate()}
})
